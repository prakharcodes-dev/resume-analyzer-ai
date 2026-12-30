"""Private semantic matching service for the Resume Analyzer application."""

from __future__ import annotations

import logging
import os
import re
import time
from contextlib import asynccontextmanager
from typing import Literal

import numpy as np
import httpx
from fastapi import FastAPI, Header, HTTPException
from pydantic import BaseModel, ConfigDict, Field, field_validator

try:
    import psutil
except ImportError:  # Health and matching remain usable; resource metric becomes null.
    psutil = None

LOGGER = logging.getLogger("resume_ai")
EMBEDDING_BACKEND = os.getenv("EMBEDDING_BACKEND", "sentence-transformers").strip().lower()
MODEL_NAME = os.getenv(
    "EMBEDDING_MODEL",
    "nomic-embed-text:v1.5" if EMBEDDING_BACKEND == "ollama" else "BAAI/bge-small-en-v1.5",
)
OLLAMA_BASE_URL = os.getenv("OLLAMA_BASE_URL", "http://127.0.0.1:11434").rstrip("/")
OLLAMA_TIMEOUT_SECONDS = float(os.getenv("OLLAMA_TIMEOUT_SECONDS", "90"))
SERVICE_TOKEN = os.getenv("AI_SERVICE_TOKEN", "local-dev-only-change-me")
MAX_RESUME_CHARS = 60_000
MAX_JOB_CHARS = 30_000
QUERY_INSTRUCTION = "Represent this sentence for searching relevant passages: "
NOMIC_QUERY_INSTRUCTION = "search_query: "
NOMIC_DOCUMENT_INSTRUCTION = "search_document: "
OLLAMA_KEEP_ALIVE = "24h"
TERM_STOP_WORDS = {
    "a", "an", "and", "as", "at", "be", "by", "for", "from", "in", "into", "is",
    "of", "on", "or", "the", "to", "with", "years", "year", "degree", "required",
    "preferred", "plus", "ability", "experience", "build", "develop", "work", "using",
}


class MatchRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    resume_text: str = Field(min_length=1, max_length=MAX_RESUME_CHARS)
    job_description: str = Field(min_length=1, max_length=MAX_JOB_CHARS)

    @field_validator("resume_text", "job_description")
    @classmethod
    def reject_whitespace_only(cls, value: str) -> str:
        if not value.strip():
            raise ValueError("Text must contain at least one non-whitespace character.")
        return value


class RequirementMatch(BaseModel):
    requirement: str
    matched_excerpt: str | None
    cosine_similarity: float
    evidence_signal: Literal["strong_similarity", "moderate_similarity", "potential_gap"]
    exact_terms_found: list[str]
    terms_not_found_verbatim: list[str]


class MatchResponse(BaseModel):
    status: Literal["completed", "error"]
    semantic_similarity: float | None = None
    semantic_similarity_score: float | None = None
    score_scale: str = "cosine similarity; score is not a probability"
    embedding_dimensions: int | None = None
    finite_values: bool | None = None
    requirement_matches: list[RequirementMatch] = Field(default_factory=list)
    processing_time_ms: float | None = None
    process_memory_mb: float | None = None
    error: dict[str, str] | None = None


def split_passages(text: str, limit: int = 80, max_items: int = 120) -> list[str]:
    """Split extracted text into compact, auditable resume/JD passages."""
    passages: list[str] = []
    for line in re.split(r"[\r\n]+", text):
        line = re.sub(r"\s+", " ", line).strip(" \t-•*|")
        if not line:
            continue
        parts = re.split(r"(?<=[.!?;])\s+", line)
        for part in parts:
            part = part.strip()
            if not part:
                continue
            if len(part) <= limit:
                passages.append(part)
            else:
                passages.extend(part[i : i + limit].strip() for i in range(0, len(part), limit))
            if len(passages) >= max_items:
                return passages[:max_items]
    return passages


class OllamaEmbeddingModel:
    """Persistent HTTP adapter for a local Ollama embedding-only model."""

    def __init__(self, model_name: str, base_url: str, timeout_seconds: float):
        self.model_name = model_name
        self.client = httpx.Client(timeout=httpx.Timeout(timeout_seconds, connect=3.0))
        self.url = f"{base_url}/api/embed"

    def encode(self, texts, normalize_embeddings=True, convert_to_numpy=True):
        response = self.client.post(
            self.url,
            json={"model": self.model_name, "input": texts, "keep_alive": OLLAMA_KEEP_ALIVE},
        )
        response.raise_for_status()
        vectors = np.asarray(response.json().get("embeddings"), dtype=np.float32)
        if vectors.ndim != 2 or vectors.shape[0] != len(texts):
            raise RuntimeError("Ollama returned an invalid embedding batch.")
        if normalize_embeddings:
            norms = np.linalg.norm(vectors, axis=1, keepdims=True)
            if np.any(norms == 0):
                raise RuntimeError("Ollama returned a zero-length embedding.")
            vectors = vectors / norms
        return vectors

    def close(self):
        self.client.close()


def normalized_embeddings(model, texts: list[str]) -> np.ndarray:
    vectors = model.encode(texts, normalize_embeddings=True, convert_to_numpy=True)
    vectors = np.asarray(vectors, dtype=np.float32)
    if vectors.ndim != 2 or vectors.shape[0] != len(texts) or vectors.shape[1] < 1:
        raise RuntimeError(f"Embedding model returned an invalid vector shape: {vectors.shape}.")
    if not np.isfinite(vectors).all():
        raise RuntimeError("The embedding model returned NaN or infinite values.")
    return vectors


def extract_content_terms(text: str) -> set[str]:
    terms = re.findall(r"\b[a-z0-9][a-z0-9+#.-]*\b", text.casefold())
    return {term.strip(".-") for term in terms if len(term.strip(".-")) > 1 and term not in TERM_STOP_WORDS}


def build_match(model, resume_text: str, job_description: str) -> dict:
    started = time.perf_counter()
    resume_passages = split_passages(resume_text)
    requirements = split_passages(job_description, limit=260, max_items=80)
    if not resume_passages:
        raise ValueError("No usable resume text passages were found.")
    if not requirements:
        raise ValueError("No usable job-description requirements were found.")

    if getattr(model, "model_name", "").startswith("nomic-embed-text"):
        resume_inputs = [NOMIC_DOCUMENT_INSTRUCTION + passage for passage in resume_passages]
        requirement_inputs = [NOMIC_QUERY_INSTRUCTION + requirement for requirement in requirements]
    else:
        resume_inputs = resume_passages
        requirement_inputs = [QUERY_INSTRUCTION + requirement for requirement in requirements]
    # Encode both sides in one batch. This avoids a second model invocation
    # (and, for Ollama, a second HTTP round trip) without changing any vectors.
    all_vectors = normalized_embeddings(model, resume_inputs + requirement_inputs)
    resume_vectors = all_vectors[: len(resume_inputs)]
    requirement_vectors = all_vectors[len(resume_inputs) :]
    similarities = requirement_vectors @ resume_vectors.T
    if not np.isfinite(similarities).all():
        raise RuntimeError("Cosine similarity calculation returned NaN or infinite values.")
    best_indexes = np.argmax(similarities, axis=1)
    best_scores = similarities[np.arange(len(requirements)), best_indexes]

    matches = []
    resume_terms = extract_content_terms(resume_text)
    for requirement, index, score in zip(requirements, best_indexes, best_scores):
        similarity = float(np.clip(score, -1.0, 1.0))
        requirement_terms = extract_content_terms(requirement)
        if similarity >= 0.85:
            signal = "strong_similarity"
        elif similarity >= 0.75:
            signal = "moderate_similarity"
        else:
            signal = "potential_gap"
        matches.append(
            {
                "requirement": requirement,
                # Always return the nearest available evidence passage. The caller
                # must interpret it alongside the score/signal; it is not proof.
                "matched_excerpt": resume_passages[int(index)],
                "cosine_similarity": round(similarity, 4),
                "evidence_signal": signal,
                "exact_terms_found": sorted(requirement_terms & resume_terms),
                "terms_not_found_verbatim": sorted(requirement_terms - resume_terms),
            }
        )

    # JD-requirement-weighted index avoids long resumes dominating via length.
    overall_similarity = float(np.mean(best_scores))
    elapsed_ms = (time.perf_counter() - started) * 1000
    rss_mb = psutil.Process().memory_info().rss / (1024 * 1024) if psutil else None
    return {
        "status": "completed",
        "semantic_similarity": round(overall_similarity, 4),
        "semantic_similarity_score": round(float(np.clip(overall_similarity, 0.0, 1.0)) * 100, 1),
        "score_scale": "0-100 display index derived from cosine similarity; not a probability",
        "embedding_dimensions": int(resume_vectors.shape[1]),
        "finite_values": True,
        "requirement_matches": matches,
        "processing_time_ms": round(elapsed_ms, 2),
        "process_memory_mb": round(rss_mb, 2) if rss_mb is not None else None,
        "error": None,
    }


@asynccontextmanager
async def lifespan(application: FastAPI):
    application.state.model = None
    application.state.model_error = None
    application.state.model_load_time_ms = None
    try:
        load_started = time.perf_counter()
        if EMBEDDING_BACKEND == "ollama":
            LOGGER.info("Connecting to local Ollama embedding model %s at %s", MODEL_NAME, OLLAMA_BASE_URL)
            model = OllamaEmbeddingModel(MODEL_NAME, OLLAMA_BASE_URL, OLLAMA_TIMEOUT_SECONDS)
            # Warm up at startup. Ollama keeps the loaded model resident for 24 hours.
            warmup = model.encode(["semantic matching service startup"])
            if not np.isfinite(warmup).all():
                raise RuntimeError("Ollama warm-up returned non-finite embeddings.")
            application.state.model = model
        elif EMBEDDING_BACKEND == "sentence-transformers":
            from sentence_transformers import SentenceTransformer

            LOGGER.info("Loading embedding model %s on CPU", MODEL_NAME)
            application.state.model = SentenceTransformer(MODEL_NAME, device="cpu")
        else:
            raise RuntimeError(f"Unsupported EMBEDDING_BACKEND: {EMBEDDING_BACKEND}")
        application.state.model_load_time_ms = round((time.perf_counter() - load_started) * 1000, 2)
        LOGGER.info("Embedding model is ready in %.2f ms", application.state.model_load_time_ms)
    except Exception as exc:  # Keep health endpoint alive so readiness explains failure.
        application.state.model_error = str(exc)
        LOGGER.exception("Unable to load embedding model")
    yield
    if isinstance(application.state.model, OllamaEmbeddingModel):
        application.state.model.close()
    application.state.model = None


app = FastAPI(title="Resume Semantic Matching Service", version="1.0.0", lifespan=lifespan)


@app.get("/health")
def health():
    ready = app.state.model is not None
    return {
        "status": "ready" if ready else "not_ready",
        "backend": EMBEDDING_BACKEND,
        "model": MODEL_NAME,
        "model_load_time_ms": getattr(app.state, "model_load_time_ms", None),
        "error": app.state.model_error,
    }


@app.post("/v1/match", response_model=MatchResponse)
def match_resume(request: MatchRequest, x_ai_service_token: str | None = Header(default=None)):
    if not SERVICE_TOKEN or x_ai_service_token != SERVICE_TOKEN:
        raise HTTPException(status_code=401, detail="Valid internal service token required.")
    model = app.state.model
    if model is None:
        return MatchResponse(
            status="error",
            error={
                "code": "MODEL_NOT_READY",
                "message": "Embedding model is unavailable. Check service logs and model download access.",
            },
        )
    try:
        return build_match(model, request.resume_text, request.job_description)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    except Exception as exc:
        LOGGER.exception("Semantic matching failed")
        return MatchResponse(
            status="error",
            error={"code": "INFERENCE_FAILED", "message": "Semantic inference failed."},
        )
