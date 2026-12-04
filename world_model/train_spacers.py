"""Train and export the 48-second, drawing-conditioned JEPA on complete factory episodes."""

import argparse
import copy
import hashlib
import json
from pathlib import Path

import numpy as np
import torch
from torch import nn
from torch.nn import functional as F


class SpacerJEPA(nn.Module):
    def __init__(self, inputs, actions, outputs):
        super().__init__()
        self.encoder = nn.Linear(inputs, 72)
        self.target = copy.deepcopy(self.encoder).requires_grad_(False)
        self.transition = nn.Linear(72 + actions, 72)
        self.head = nn.Linear(72, outputs)

    def forward(self, x, action):
        state = self.encoder(x).tanh()
        future = (state + self.transition(torch.cat([state, action], 1))).tanh()
        return self.head(future), future


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("data", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("--epochs", type=int, default=70)
    args = parser.parse_args()
    torch.set_num_threads(3)
    torch.manual_seed(609)
    manifest = json.loads(Path(str(args.data) + ".manifest.json").read_bytes())
    assert hashlib.sha256(args.data.read_bytes()).hexdigest() == manifest["sha256"]
    rows = [json.loads(line) for line in args.data.open(encoding="utf-8")]
    groups = {
        k: np.array([i for i, r in enumerate(rows) if r["split"] == k])
        for k in ("train", "validation", "test")
    }
    assert len({r["seed"] for r in rows}) == sum(
        len({rows[i]["seed"] for i in g}) for g in groups.values()
    )
    x, a, nxt, y, allowed, persist = [
        torch.tensor(np.asarray([r[k] for r in rows], dtype=np.float32))
        for k in ("x", "a", "next", "y", "allowed", "persistence")
    ]
    caps = torch.tensor(np.asarray([r["caps"] for r in rows], dtype=np.float32))
    pending = (
        x[
            :,
            [i for i, n in enumerate(manifest["features"]) if n.endswith(".remaining")],
        ].sum(1)
        > 0
    ).float()
    train = groups["train"]
    mean, std = x[train].mean(0), x[train].std(0).clamp_min(0.05)
    am, ast = a[train].mean(0), a[train].std(0).clamp_min(0.05)
    x, nxt, a = (
        ((x - mean) / std).clamp(-6, 6),
        ((nxt - mean) / std).clamp(-6, 6),
        ((a - am) / ast).clamp(-6, 6),
    )
    net = SpacerJEPA(x.shape[1], a.shape[1], y.shape[1])
    optim = torch.optim.AdamW(net.parameters(), lr=0.002, weight_decay=0.0002)
    args.output.mkdir(parents=True, exist_ok=True)

    def summed(values):
        return torch.cat([values[:, :8].reshape(-1, 4, 2).sum(1), values[:, 8:]], 1)

    def bounded(pred, indices):
        return torch.cat(
            [
                pred[:, :2].clamp_min(0).minimum(allowed[indices]),
                pred[:, 2:].clamp_min(0),
            ],
            1,
        )

    def evaluate(indices):
        expected = summed(y[indices])
        with torch.no_grad():
            raw = net(x[indices], a[indices])[0].clamp_min(0)
            total = torch.zeros_like(raw[:, :2])
            for j in range(4):
                total += raw[:, 2 * j : 2 * j + 2].minimum(
                    (caps[indices, j] - total).clamp_min(0)
                )
            pred = torch.cat([total, raw[:, 8:] * pending[indices, None]], 1)
            return (pred - expected).abs().mean(0)

    best, best_state, curve = float("inf"), None, []
    for epoch in range(args.epochs):
        for ix in torch.tensor(train)[torch.randperm(len(train))].split(256):
            pred, future = net(x[ix], a[ix])
            with torch.no_grad():
                target = net.target(nxt[ix]).tanh()
            loss = (
                F.mse_loss(pred, y[ix])
                + 0.55 * F.mse_loss(summed(pred), summed(y[ix]))
                + 0.25 * F.mse_loss(future, target)
                + 0.05 * F.relu(0.2 - future.std(0, unbiased=False)).mean()
            )
            optim.zero_grad()
            loss.backward()
            optim.step()
            with torch.no_grad():
                for q, k in zip(net.encoder.parameters(), net.target.parameters()):
                    k.lerp_(q, 0.015)
        val = evaluate(groups["validation"]).tolist()
        curve.append({"epoch": epoch + 1, "validation_mae": val})
        if sum(val) < best:
            best, best_state, best_epoch = (
                sum(val),
                copy.deepcopy(net.state_dict()),
                epoch + 1,
            )
    net.load_state_dict(best_state)
    test = groups["test"]
    target = summed(y[test])
    average = summed(y[train]).mean(0).expand(len(test), -1)
    table = {
        "jepa": evaluate(test).tolist(),
        "train_mean": (bounded(average, test) - target).abs().mean(0).tolist(),
        "persistence": (bounded(persist[test], test) - target).abs().mean(0).tolist(),
    }

    def dense(layer):
        return {"w": layer.weight.tolist(), "b": layer.bias.tolist()}

    weights = {
        **{k: manifest[k] for k in ("schema", "features", "actions")},
        "mean": mean.tolist(),
        "std": std.tolist(),
        "actionMean": am.tolist(),
        "actionStd": ast.tolist(),
        **{k: dense(getattr(net, k)) for k in ("encoder", "transition", "head")},
    }
    model_path = args.output / "weights.json"
    model_path.write_bytes(
        (json.dumps(weights, separators=(",", ":")) + "\n").encode("utf-8")
    )
    evidence = {
        **manifest,
        "seed": 609,
        "epochs": args.epochs,
        "best_epoch": best_epoch,
        "device": "cpu",
        "split_episodes": {
            k: len({rows[i]["episode"] for i in v}) for k, v in groups.items()
        },
        "weights_sha256": hashlib.sha256(model_path.read_bytes()).hexdigest(),
        "target_48s": [
            "GS-350 delivered",
            "GS-370 delivered",
            "A mean queue",
            "B mean queue",
        ],
        "test_mae": table,
        "curve": curve,
    }
    probe = int(next(i for i in test if min(rows[i]["allowed"]) > 0))
    i = [probe]
    with torch.no_grad():
        raw = net(x[i], a[i])[0].clamp_min(0)[0].tolist()
    evidence["parity_sample"] = {
        k: rows[probe][k] for k in ("x", "a", "allowed", "caps")
    }
    evidence["parity_sample"]["raw"] = raw
    (args.output / "metrics.json").write_text(
        json.dumps(evidence, indent=2) + "\n", encoding="utf-8"
    )
    print(json.dumps({"best_epoch": best_epoch, "test_mae": table}))


if __name__ == "__main__":
    main()
