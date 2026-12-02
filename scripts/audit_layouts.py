"""Evaluate a frozen export on further unseen layout families without fitting any parameters."""

import argparse
import hashlib
import json
from pathlib import Path
import sys
import numpy as np
import torch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from world_model.train import (
    Model,
    Calibrated,
    evaluate,
    layers_for,
    previous_predictor,
)


def sha(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def audit(args):
    torch.set_num_threads(2)
    weights_path = args.run / "weights.json"
    weights = json.loads(weights_path.read_text())
    metrics = json.loads((args.run / "metrics.json").read_text())
    assert sha(args.development) == metrics["dataset_sha256"]
    known = {f for group in metrics["split_families"].values() for f in group}
    with args.development.open(encoding="utf8") as stream:
        prior_seeds = {json.loads(line)["random_seed"] for line in stream}
    groups = {}
    with args.dataset.open(encoding="utf8") as stream:
        for line in stream:
            row = json.loads(line)
            assert (
                row["layout_family"] not in known
                and row["random_seed"] not in prior_seeds
            )
            assert row["split_protocol"] == "external-audit" and row["split"] == "test"
            groups.setdefault(row["layout_family"], []).append(row)
    mean, std = (np.asarray(weights[k], np.float32) for k in ("mean", "std"))
    stats = tuple(
        np.asarray(weights["context"][k], np.float32) for k in ("mean", "std")
    )

    def load(name, blind=False):
        net = Model(name == "direct", len(stats[0]), blind)
        saved = torch.load(
            args.run / (name + ".pt"), map_location="cpu", weights_only=False
        )
        assert saved["dataset_sha256"] == metrics["dataset_sha256"]
        net.load_state_dict(saved["state"])
        return net.eval()

    graph, blind = load("jepa"), load("blind", True)
    assert layers_for(graph) == weights["layers"]
    assert layers_for(blind, trim_context=True) == weights["blend"]["state_layers"]
    blend = Calibrated(
        graph, blind, torch.tensor(weights["blend"]["weights"]), mean, std, stats, "cpu"
    )
    refs = {
        "jepa": blend,
        "layout_only": graph,
        "blind": blind,
        "blind_projected": Calibrated(
            blind, blind, torch.zeros_like(blend.alpha), mean, std, stats, "cpu"
        ),
        "direct": load("direct"),
        "physical_v2": previous_predictor(args.previous_weights, mean, std, "cpu"),
        "persistence": lambda h, x, a, c: (x, x),
    }

    def score(rows):
        answer = {}
        for name, net in refs.items():
            v = evaluate(net, rows, mean, std, "cpu", stats)
            answer[name] = {
                k: v[k]
                for k in (
                    "rmse",
                    "rollout_rmse",
                    "good_mae",
                    "energy_mae",
                    "wip_mae",
                    "blocked_mae",
                )
            }
        return answer

    cases = {}
    for family, rows in groups.items():
        episodes = {r["episode_id"] for r in rows}
        valid = {r["episode_id"] for r in rows if not r["layout_issues"]}
        delivered = {r["episode_id"] for r in rows if r["next_observation"][8] > 0}
        assert valid and valid <= delivered, family
        cases[family] = {
            "episodes": len(episodes),
            "samples": len(rows),
            "valid_layouts": len(valid),
            "scores": score(rows),
        }
    rows = sorted(
        [r for group in groups.values() for r in group],
        key=lambda r: (r["episode_id"], r["timestamp"]),
    )
    result = {
        "weights_sha256": sha(weights_path),
        "audit_sha256": sha(args.dataset),
        "development_sha256": metrics["dataset_sha256"],
        "families": cases,
        "samples": len(rows),
        "episodes": len({r["episode_id"] for r in rows}),
        "metrics": score(rows),
    }
    args.output.write_text(json.dumps(result, indent=2), encoding="utf8")
    print({name: round(s["rmse"], 5) for name, s in result["metrics"].items()})


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    for name in ("dataset", "development", "run", "previous_weights", "output"):
        parser.add_argument(name, type=Path)
    audit(parser.parse_args())
