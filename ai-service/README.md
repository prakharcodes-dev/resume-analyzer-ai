# Semantic matching service

Private FastAPI inference service for the existing Spring Boot application. It accepts extracted resume text and job-description text only; it never receives original files. The service supports the original `sentence-transformers` backend and a configurable local Ollama embedding backend. The Ollama model is warmed once during FastAPI startup and kept resident by Ollama.

## Local setup

1. Use Python 3.11 or 3.12 and create a virtual environment in this directory.
2. Install `requirements.txt` only if it is not already installed. Choose one backend:
   - BGE: `EMBEDDING_BACKEND=sentence-transformers` (default) and `EMBEDDING_MODEL=BAAI/bge-small-en-v1.5`. First startup downloads weights from Hugging Face.
   - Local Ollama: install/start Ollama separately, pull an embedding-only model such as `nomic-embed-text:v1.5`, then set `EMBEDDING_BACKEND=ollama`, `EMBEDDING_MODEL=nomic-embed-text:v1.5`, and optionally `OLLAMA_BASE_URL=http://127.0.0.1:11434`. Ollama's model cache is separate from this Python service. Do not use a generative Ollama model as an embedding model merely because its metadata lists a hidden-state dimension.
   Keep model caches outside source control.
3. Set the same high-entropy `AI_SERVICE_TOKEN` in both services using local environment variables or deployment secrets. The built-in `local-dev-only-change-me` value exists only for local development; never use it in a shared or deployed environment. Keep `.env` out of Git.
4. For Ollama in PowerShell, set the environment values before starting FastAPI: `$env:EMBEDDING_BACKEND='ollama'; $env:EMBEDDING_MODEL='nomic-embed-text:v1.5'; $env:OLLAMA_BASE_URL='http://127.0.0.1:11434'`. Start FastAPI bound to loopback: `python -m uvicorn app.main:app --host 127.0.0.1 --port 8001`.
5. In another terminal start Spring Boot with `AI_SERVICE_URL=http://127.0.0.1:8001` and the same `AI_SERVICE_TOKEN`, then run `mvnw.cmd spring-boot:run` from the project root.
6. Check `http://127.0.0.1:8001/health`. The Spring Boot `/health` endpoint does not expose the AI service.

The existing Java API remains the public entry point: authenticated `POST /api/resumes/{id}/match`. Java checks ownership before extracting text and making the internal request. FastAPI requires a shared token; do not expose its port publicly. Deployment networking and environment variables must be configured separately before deployment.

The requirement status thresholds (0.85 and 0.75 cosine similarity) are provisional review hints, not validated criteria. The model authors caution that absolute similarity thresholds must be selected on task-specific data. A low score is called a potential gap, not proof that a person lacks a qualification. The overall score is an embedding similarity index, not a probability. Scores from BGE and Nomic are not directly comparable; re-label the evaluation set and tune thresholds per selected model.

Each match request embeds the bounded resume passages and job requirements in one batch. This reduces model invocations from two to one per request; actual latency gains depend on the selected model backend and its inference workload.

Run Python service tests from this directory with `.venv\Scripts\python.exe -m pytest tests -q`.
