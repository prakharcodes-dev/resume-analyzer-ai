# Manual semantic matching evaluation

The CSV contains 12 synthetic examples across four jobs, covering strong, partial, and irrelevant matches, different skill combinations, experience and education requirements, and similar wording with different meanings. Labels and scores are intentionally blank: no independent human review or real-model evaluation has been performed. Do not commit names, contact details, original resume files, or other personal data. Assign a stable pair ID. The `rule_based_score` should be copied from the existing Java API's `resumeMatchPercentage`; `semantic_score` comes from `semanticMatch.semantic_similarity_score`.

## Human labels

Two reviewers should independently read the resume and job description before viewing either system's score. Label relevance as:

- `2`: strong evidence of alignment with the core responsibilities and most essential requirements.
- `1`: partial alignment; some relevant evidence, but meaningful requirements are absent or unclear.
- `0`: little relevant evidence for the role.

Judge evidence in the supplied text only. Do not infer qualifications from names, age, location, or other protected or unrelated characteristics. Record brief evidence-based notes, resolve disagreements together, and retain both original labels when consensus is not reached. Avoid using a single broad “good candidate” judgment.

## Compare the systems

For each resume/job pair, call the authenticated existing Java `POST /api/resumes/{id}/match` endpoint with that job description and record its `resumeMatchPercentage` and `semanticMatch.semantic_similarity_score`. The Java score is the current 50% skill, 30% experience, and 20% education heuristic. The semantic service score is a cosine-similarity-derived display index and must not be treated as a probability. For a fully repeatable evaluation, use fixed resume IDs and job-description text, record the model revision, and retain only de-identified or synthetic text.

After filling scores and labels, run `python metrics.py semantic-matching-template.csv` from this directory. The script reports macro NDCG@5 and MRR per job for both score columns. It requires at least two labeled resumes per job and a score for every pair; MRR treats label `2` as relevant. Agree on a different binary relevance threshold before changing that convention.

Group pairs by the same job description to measure ranking. Report per-job and macro-averaged NDCG@5 and MRR, using human relevance labels as gains/relevance. For binary relevance, also report Precision@K/Recall@K when a clear relevant threshold is agreed in advance. State the number of jobs, resumes per job, labels, missing values, and tie handling. Do not calculate ranking metrics on a single pair or across unrelated job descriptions. Compare the paired rankings and inspect disagreements rather than claiming an improvement from a higher raw score.

## Runtime and memory

Run `python runtime_smoke.py` from this directory in the FastAPI environment to download the model once, start the existing FastAPI lifespan, verify real embeddings and endpoint authorization, compare a synthetic relevant/irrelevant pair, and report download/load/inference times, process memory, CPU, and CUDA availability. The service also returns `processing_time_ms` and `process_memory_mb` per inference. The BGE model card warns that absolute thresholds must be selected for the specific task; the service's initial 0.85/0.75 requirement cues are provisional until evaluated on labeled examples. Do not report model measurements until this script has actually completed with the real model.
