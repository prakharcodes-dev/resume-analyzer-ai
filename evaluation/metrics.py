"""Calculate per-job ranking metrics from the filled evaluation CSV."""

import argparse
import csv
import math
from collections import defaultdict
from pathlib import Path


def ndcg_at_k(rows, score_field, k=5):
    ranked = sorted(rows, key=lambda row: float(row[score_field]), reverse=True)[:k]
    gains = [int(row["human_relevance_label"]) for row in rows]
    ideal = sorted(gains, reverse=True)[:k]
    dcg = sum((2**int(row["human_relevance_label"]) - 1) / math.log2(rank + 2)
              for rank, row in enumerate(ranked))
    idcg = sum((2**gain - 1) / math.log2(rank + 2) for rank, gain in enumerate(ideal))
    return dcg / idcg if idcg else 0.0


def mrr(rows, score_field, relevant_label=2):
    ranked = sorted(rows, key=lambda row: float(row[score_field]), reverse=True)
    for rank, row in enumerate(ranked, start=1):
        if int(row["human_relevance_label"]) >= relevant_label:
            return 1.0 / rank
    return 0.0


def summarize(path: Path):
    groups = defaultdict(list)
    with path.open(encoding="utf-8-sig", newline="") as handle:
        for row in csv.DictReader(handle):
            if row.get("job_id", "").strip():
                groups[row["job_id"]].append(row)
    eligible = {
        job: rows for job, rows in groups.items()
        if len(rows) >= 2 and all(row.get("human_relevance_label", "").strip() for row in rows)
    }
    if not eligible:
        if groups:
            print("Ranking metrics skipped: each scored job needs at least two human-labeled pairs.")
            return
        raise ValueError("No job groups with resume/job pairs were found in the CSV.")
    print(f"Eligible jobs: {len(eligible)}; labeled pairs: {sum(map(len, eligible.values()))}")
    print("MRR treats label 2 as relevant; change that threshold before running if your protocol differs.")
    for field, name in (("rule_based_score", "Rule-based"), ("semantic_score", "Semantic")):
        if any(not row.get(field, "").strip() for rows in eligible.values() for row in rows):
            print(f"{name}: not calculated (fill every eligible {field} cell first)")
            continue
        per_job_ndcg = [ndcg_at_k(rows, field, k=5) for rows in eligible.values()]
        per_job_mrr = [mrr(rows, field) for rows in eligible.values()]
        print(f"{name}: macro NDCG@5={sum(per_job_ndcg)/len(per_job_ndcg):.4f}; "
              f"macro MRR={sum(per_job_mrr)/len(per_job_mrr):.4f}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("csv_path", type=Path)
    args = parser.parse_args()
    summarize(args.csv_path)
