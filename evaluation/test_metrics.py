from metrics import mrr, ndcg_at_k, summarize


def test_perfect_ranking_returns_one():
    rows = [
        {"human_relevance_label": "2", "score": "0.9"},
        {"human_relevance_label": "1", "score": "0.7"},
        {"human_relevance_label": "0", "score": "0.1"},
    ]
    assert ndcg_at_k(rows, "score") == 1.0
    assert mrr(rows, "score") == 1.0


def test_relevant_item_at_second_position_reduces_reciprocal_rank():
    rows = [
        {"human_relevance_label": "0", "score": "0.9"},
        {"human_relevance_label": "2", "score": "0.7"},
    ]
    assert mrr(rows, "score") == 0.5


def test_unreviewed_dataset_skips_ranking_metrics(tmp_path, capsys):
    path = tmp_path / "pairs.csv"
    path.write_text(
        "job_id,human_relevance_label,rule_based_score,semantic_score\njob-a,,,\njob-a,,,\n",
        encoding="utf-8",
    )
    summarize(path)
    assert "Ranking metrics skipped" in capsys.readouterr().out
