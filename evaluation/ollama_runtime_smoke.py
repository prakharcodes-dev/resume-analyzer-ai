"""Run real local Ollama embedding inference on synthetic matching examples."""

import json
import statistics
import sys
import time
import csv
from pathlib import Path

import psutil
from fastapi.testclient import TestClient

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "ai-service"))
from app.main import MODEL_NAME, SERVICE_TOKEN, app  # noqa: E402


DATASET = Path(__file__).with_name("semantic-matching-template.csv")


def load_pairs():
    with DATASET.open(encoding="utf-8-sig", newline="") as handle:
        return [{
            "pair_id": row["pair_id"],
            "job_id": row["job_id"],
            "resume": row["resume_text"],
            "job": row["job_description"],
            "human_relevance_label": row["human_relevance_label"],
            "rule_based_score": row["rule_based_score"],
        } for row in csv.DictReader(handle)]


def main():
    process = psutil.Process()
    rss_before = process.memory_info().rss
    request_times = []
    results = []
    startup_started = time.perf_counter()
    with TestClient(app) as client:
        startup_ms = round((time.perf_counter() - startup_started) * 1000, 2)
        health = client.get("/health").json()
        if health.get("status") != "ready":
            raise RuntimeError(f"FastAPI is not ready: {health}")
        if health.get("backend") != "ollama" or health.get("model") != MODEL_NAME:
            raise RuntimeError(f"Unexpected configured model/backend: {health}")

        pairs = load_pairs()
        for pair in pairs:
            started = time.perf_counter()
            response = client.post(
                "/v1/match",
                headers={"X-AI-Service-Token": SERVICE_TOKEN},
                json={"resume_text": pair["resume"], "job_description": pair["job"]},
            )
            wall_ms = round((time.perf_counter() - started) * 1000, 2)
            response.raise_for_status()
            payload = response.json()
            if payload.get("status") != "completed" or payload.get("embedding_dimensions") != 768:
                raise AssertionError(f"Unexpected real inference response: {payload}")
            payload["pair_id"] = pair["pair_id"]
            payload["request_wall_time_ms"] = wall_ms
            results.append(payload)
            request_times.append(payload["processing_time_ms"])

    by_id = {result["pair_id"]: result for result in results}
    if not (by_id["ml-strong"]["semantic_similarity"] >
            by_id["ml-irrelevant"]["semantic_similarity"]):
        raise AssertionError("The Machine Learning strong example did not rank above its irrelevant example.")

    summarized_pairs = [{
        "pair_id": item["pair_id"],
        "job_id": next(pair["job_id"] for pair in pairs if pair["pair_id"] == item["pair_id"]),
        "human_relevance_label": next(pair["human_relevance_label"] for pair in pairs if pair["pair_id"] == item["pair_id"]),
        "existing_rule_based_score": next(pair["rule_based_score"] for pair in pairs if pair["pair_id"] == item["pair_id"]),
        "semantic_similarity": item["semantic_similarity"],
        "semantic_similarity_score": item["semantic_similarity_score"],
        "processing_time_ms": item["processing_time_ms"],
        "request_wall_time_ms": item["request_wall_time_ms"],
        "requirements": [{
            "requirement": requirement["requirement"],
            "cosine_similarity": requirement["cosine_similarity"],
            "evidence_signal": requirement["evidence_signal"],
            "exact_terms_found": requirement["exact_terms_found"],
            "terms_not_found_verbatim": requirement["terms_not_found_verbatim"],
            "nearest_resume_excerpt": requirement["matched_excerpt"],
        } for requirement in item["requirement_matches"]] if item["pair_id"] in {"ml-strong", "ml-partial", "ml-irrelevant"} else [],
    } for item in results]
    print(json.dumps({
        "backend": "Ollama local API",
        "model": MODEL_NAME,
        "dimensions": results[0]["embedding_dimensions"],
        "model_load_time_ms": health.get("model_load_time_ms"),
        "fastapi_startup_wall_time_ms": startup_ms,
        "python_process_rss_before_bytes": rss_before,
        "python_process_rss_after_bytes": process.memory_info().rss,
        "fastapi_inference_median_ms": round(statistics.median(request_times), 2),
        "metrics_status": "not calculated: template has no human relevance labels",
        "pairs": summarized_pairs,
    }, indent=2))


if __name__ == "__main__":
    main()
