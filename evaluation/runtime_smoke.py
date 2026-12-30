"""Download BGE once, load it through FastAPI startup, and measure CPU inference."""

import json
import sys
import statistics
import threading
import time
from pathlib import Path

import psutil
import torch
from fastapi.testclient import TestClient
from huggingface_hub import snapshot_download

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "ai-service"))
from app.main import MODEL_NAME, SERVICE_TOKEN, app


PAIRS = [
    {
        "pair_id": "synthetic-relevant",
        "resume": "Software engineer. Built Python data pipelines and machine-learning models, then deployed model services with Docker. Bachelor of Computer Science.",
        "job": "Machine Learning Engineer. Build Python machine-learning models and production data pipelines. Deploy services with Docker. Bachelor degree preferred.",
    },
    {
        "pair_id": "synthetic-irrelevant",
        "resume": "Staff accountant. Managed ledgers, reconciliations, tax filings, and monthly financial statements. Bachelor of Accounting.",
        "job": "Machine Learning Engineer. Build Python machine-learning models and production data pipelines. Deploy services with Docker. Bachelor degree preferred.",
    },
    {
        "pair_id": "synthetic-partial",
        "resume": "Data analyst with two years using Python and SQL for reports and dashboards. Bachelor degree in Statistics.",
        "job": "Machine Learning Engineer. Build Python machine-learning models and production data pipelines. Deploy services with Docker. Five years and a Master's degree preferred.",
    },
    {
        "pair_id": "synthetic-similar-wording-different-meaning",
        "resume": "Accountant with eight years preparing ledgers, tax filings, and Excel financial forecast models. MBA in Accounting.",
        "job": "Machine Learning Engineer. Build Python machine-learning models and production data pipelines. Deploy services with Docker. Five years and a Master's degree preferred.",
    },
]


def cache_size(snapshot_path: Path) -> dict:
    files = [path for path in snapshot_path.rglob("*") if path.is_file()]
    return {
        "snapshot_bytes": sum(path.stat().st_size for path in files),
        "model_safetensors_bytes": sum(path.stat().st_size for path in files if path.name == "model.safetensors"),
    }


def main():
    process = psutil.Process()
    measurements = {"peak_rss_bytes": process.memory_info().rss, "peak_cpu_percent": 0.0}
    stop_monitor = threading.Event()

    def monitor():
        while not stop_monitor.wait(0.2):
            measurements["peak_rss_bytes"] = max(
                measurements["peak_rss_bytes"], process.memory_info().rss
            )
            measurements["peak_cpu_percent"] = max(
                measurements["peak_cpu_percent"], process.cpu_percent(interval=None)
            )

    rss_before_load = process.memory_info().rss
    download_started = time.perf_counter()
    snapshot_path = Path(snapshot_download(repo_id=MODEL_NAME))
    download_seconds = time.perf_counter() - download_started
    downloaded_size = cache_size(snapshot_path)
    rss_before_model_startup = process.memory_info().rss

    monitor_thread = threading.Thread(target=monitor, daemon=True)
    monitor_thread.start()
    results = []
    subsequent_runs_ms = []
    try:
        startup_started = time.perf_counter()
        with TestClient(app) as client:
            model_load_seconds = time.perf_counter() - startup_started
            health = client.get("/health").json()
            if health.get("status") != "ready":
                raise RuntimeError(f"FastAPI model readiness failed: {health}")
            rss_after_model_load = process.memory_info().rss

            unauthorized = client.post(
                "/v1/match",
                json={"resume_text": "x", "job_description": "y"},
            )
            if unauthorized.status_code != 401:
                raise AssertionError(f"Unauthenticated request returned {unauthorized.status_code}, expected 401")
            oversized = client.post(
                "/v1/match",
                headers={"X-AI-Service-Token": SERVICE_TOKEN},
                json={"resume_text": "x" * 60001, "job_description": "y"},
            )
            if oversized.status_code != 422:
                raise AssertionError(f"Oversized request returned {oversized.status_code}, expected 422")
            invalid = client.post(
                "/v1/match",
                headers={"X-AI-Service-Token": SERVICE_TOKEN},
                json={"resume_text": "   ", "job_description": "y"},
            )
            if invalid.status_code != 422:
                raise AssertionError(f"Whitespace-only request returned {invalid.status_code}, expected 422")

            for pair_index, pair in enumerate(PAIRS):
                request_started = time.perf_counter()
                cpu_before = process.cpu_times()
                response = client.post(
                    "/v1/match",
                    headers={"X-AI-Service-Token": SERVICE_TOKEN},
                    json={"resume_text": pair["resume"], "job_description": pair["job"]},
                )
                cpu_after = process.cpu_times()
                endpoint_wall_ms = (time.perf_counter() - request_started) * 1000
                if response.status_code != 200:
                    raise RuntimeError(f"Real BGE request failed: {response.status_code} {response.text}")
                payload = response.json()
                if payload.get("status") != "completed":
                    raise RuntimeError(f"Real BGE inference did not complete: {payload}")
                if payload.get("embedding_dimensions") != 384 or payload.get("finite_values") is not True:
                    raise AssertionError(f"Invalid embedding response: {payload}")
                if not (-1.0 <= payload["semantic_similarity"] <= 1.0):
                    raise AssertionError(f"Cosine similarity out of range: {payload['semantic_similarity']}")
                payload["pair_id"] = pair["pair_id"]
                payload["endpoint_wall_time_ms"] = round(endpoint_wall_ms, 2)
                payload["process_cpu_time_ms"] = round(
                    (cpu_after.user + cpu_after.system - cpu_before.user - cpu_before.system) * 1000, 2
                )
                results.append(payload)
                if pair_index == 0:
                    for _ in range(5):
                        started = time.perf_counter()
                        repeat = client.post(
                            "/v1/match",
                            headers={"X-AI-Service-Token": SERVICE_TOKEN},
                            json={"resume_text": pair["resume"], "job_description": pair["job"]},
                        )
                        repeat.raise_for_status()
                        subsequent_runs_ms.append(repeat.json()["processing_time_ms"])
            rss_after_inference = process.memory_info().rss
    finally:
        stop_monitor.set()
        monitor_thread.join(timeout=2)

    relevant = next(result for result in results if result["pair_id"] == "synthetic-relevant")
    irrelevant = next(result for result in results if result["pair_id"] == "synthetic-irrelevant")
    output = {
        "model": MODEL_NAME,
        "device_used": "cpu",
        "cuda_available_in_this_environment": torch.cuda.is_available(),
        "torch_cuda_version": torch.version.cuda,
        "model_download_seconds": round(download_seconds, 2),
        **downloaded_size,
        "model_load_seconds": round(model_load_seconds, 2),
        "process_rss_before_download_bytes": rss_before_load,
        "process_rss_before_model_startup_bytes": rss_before_model_startup,
        "process_rss_after_model_load_bytes": rss_after_model_load,
        "process_rss_after_inference_bytes": rss_after_inference,
        "process_peak_rss_observed_bytes": measurements["peak_rss_bytes"],
        "process_peak_cpu_percent_observed": round(measurements["peak_cpu_percent"], 1),
        "first_pair_inference_ms": relevant["processing_time_ms"],
        "subsequent_pair_inference_ms": subsequent_runs_ms,
        "subsequent_median_inference_ms": round(statistics.median(subsequent_runs_ms), 2),
        "valid_relevant_above_irrelevant": relevant["semantic_similarity"] > irrelevant["semantic_similarity"],
        "pairs": results,
    }
    print(json.dumps(output, indent=2))
    if not output["valid_relevant_above_irrelevant"]:
        raise AssertionError("BGE did not rank the synthetic relevant pair above the irrelevant pair.")


if __name__ == "__main__":
    main()
