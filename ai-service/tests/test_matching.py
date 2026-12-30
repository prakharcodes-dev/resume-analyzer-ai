import numpy as np
from fastapi.testclient import TestClient

from app.main import app, build_match, split_passages


class TinyDeterministicEncoder:
    """Test double for checking matching flow, not a substitute for BGE evaluation."""

    def encode(self, texts, normalize_embeddings=True, convert_to_numpy=True):
        vectors = []
        for text in texts:
            lower = text.lower()
            vector = [0.0] * 384
            if any(word in lower for word in ("python", "machine learning", "model")):
                vector[0] = 1.0
            elif any(word in lower for word in ("accounting", "ledger", "tax")):
                vector[1] = 1.0
            else:
                vector[2] = 1.0
            vectors.append(vector)
        return np.asarray(vectors, dtype=np.float32)


def test_split_passages_keeps_resume_evidence_bounded():
    passages = split_passages("- Built models with Python.\nWorked with databases", max_items=3)
    assert passages == ["Built models with Python.", "Worked with databases"]
    assert split_passages("Build pipelines with Python; five years preferred") == [
        "Build pipelines with Python;", "five years preferred"
    ]


def test_relevant_pair_ranks_above_irrelevant_pair():
    model = TinyDeterministicEncoder()
    jd = "Required: Python and machine learning models."
    relevant = build_match(model, "Built machine learning models using Python.", jd)
    irrelevant = build_match(model, "Managed accounting ledgers and tax filings.", jd)
    assert relevant["semantic_similarity"] > irrelevant["semantic_similarity"]
    assert relevant["embedding_dimensions"] == 384
    assert relevant["finite_values"] is True
    assert "python" in relevant["requirement_matches"][0]["exact_terms_found"]
    exact_terms = build_match(model, "Built services with Python.", "Required Python Docker services.")
    assert "python" in exact_terms["requirement_matches"][0]["exact_terms_found"]
    assert "docker" in exact_terms["requirement_matches"][0]["terms_not_found_verbatim"]
    assert relevant["requirement_matches"][0]["matched_excerpt"]
    assert irrelevant["requirement_matches"][0]["evidence_signal"] == "potential_gap"


def test_matching_encodes_resume_and_requirements_in_one_batch():
    class CountingEncoder(TinyDeterministicEncoder):
        def __init__(self):
            self.calls = []

        def encode(self, texts, normalize_embeddings=True, convert_to_numpy=True):
            self.calls.append(list(texts))
            return super().encode(texts, normalize_embeddings, convert_to_numpy)

    model = CountingEncoder()
    result = build_match(model, "Built machine learning models using Python.", "Python and models")

    assert len(model.calls) == 1
    assert len(model.calls[0]) == 2  # one resume passage and one requirement
    assert result["status"] == "completed"


def test_semantic_matching_accepts_non_bge_embedding_dimensions():
    class WideDimensionEncoder(TinyDeterministicEncoder):
        def encode(self, texts, normalize_embeddings=True, convert_to_numpy=True):
            base = super().encode(texts, normalize_embeddings, convert_to_numpy)
            return np.pad(base, ((0, 0), (0, 384)))

    result = build_match(WideDimensionEncoder(), "Built machine learning models using Python.", "Python and models")
    assert result["embedding_dimensions"] == 768


def test_internal_endpoint_requires_token_and_accepts_extracted_text_only():
    app.state.model = TinyDeterministicEncoder()
    client = TestClient(app)
    unauthorized = client.post("/v1/match", json={"resume_text": "Python", "job_description": "Python"})
    assert unauthorized.status_code == 401
    response = client.post(
        "/v1/match",
        headers={"X-AI-Service-Token": "local-dev-only-change-me"},
        json={"resume_text": "Built machine learning models using Python.", "job_description": "Python and models"},
    )
    assert response.status_code == 200
    payload = response.json()
    assert payload["status"] == "completed"
    assert isinstance(payload["semantic_similarity_score"], float)
    assert payload["processing_time_ms"] >= 0
    assert "process_memory_mb" in payload


def test_invalid_request_text_is_rejected():
    app.state.model = TinyDeterministicEncoder()
    client = TestClient(app)
    response = client.post(
        "/v1/match",
        headers={"X-AI-Service-Token": "local-dev-only-change-me"},
        json={"resume_text": " ", "job_description": "Python"},
    )
    assert response.status_code == 422


def test_oversized_request_is_rejected():
    app.state.model = TinyDeterministicEncoder()
    client = TestClient(app)
    response = client.post(
        "/v1/match",
        headers={"X-AI-Service-Token": "local-dev-only-change-me"},
        json={"resume_text": "x" * 60001, "job_description": "Python"},
    )
    assert response.status_code == 422


def test_model_unavailable_returns_structured_error_and_health_is_not_ready():
    app.state.model = None
    app.state.model_error = "test model-load failure"
    client = TestClient(app)
    health = client.get("/health")
    response = client.post(
        "/v1/match",
        headers={"X-AI-Service-Token": "local-dev-only-change-me"},
        json={"resume_text": "Python", "job_description": "Python"},
    )
    assert health.json()["status"] == "not_ready"
    assert response.status_code == 200
    assert response.json()["status"] == "error"
    assert response.json()["error"]["code"] == "MODEL_NOT_READY"
