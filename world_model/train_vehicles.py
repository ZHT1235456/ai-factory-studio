"""Train a CPU action-conditioned JEPA for the electric vehicle final assembly line."""

import copy
import hashlib
import json
import sys
from pathlib import Path

import torch
from torch import nn
from torch.nn import functional as F


def main():
    source, output = map(Path, sys.argv[1:3])
    torch.manual_seed(609)
    torch.set_num_threads(4)
    meta = json.loads(Path(str(source) + ".meta.json").read_bytes())
    rows = [json.loads(line) for line in source.read_bytes().splitlines()]

    def tensor(name):
        return torch.tensor([r[name] for r in rows], dtype=torch.float32)

    x, future, actions, caps, y, base = map(
        tensor, ("x", "next", "a", "caps", "y", "baseline")
    )
    split = torch.tensor([r["split"] for r in rows])
    train, val, test = [(split == i).nonzero().flatten() for i in range(3)]
    mean, std = x[train].mean(0), x[train].std(0).clamp_min(0.05)
    x, future = [((v - mean) / std).clamp(-6, 6) for v in [x, future]]
    actions = 2 * actions - 1
    enc = nn.Linear(x.shape[1], 64)
    target = copy.deepcopy(enc).requires_grad_(False)
    transition = nn.Linear(67, 64)
    head = nn.Linear(64, 6)
    layers = nn.ModuleList([enc, transition, head])
    optim = torch.optim.AdamW(layers.parameters(), lr=0.002, weight_decay=0.0002)

    def predict(ids):
        z = enc(x[ids]).tanh()
        h = transition(torch.cat([z, actions[ids]], 1)).tanh()
        return head(h), h

    def metrics(ids):
        with torch.no_grad():
            raw, _ = predict(ids)
            total = torch.zeros(len(ids))
            for j in range(4):
                total += (
                    raw[:, j].clamp_min(0).minimum((caps[ids, j] - total).clamp_min(0))
                )
            wip = raw[:, 5].clamp_min(0).minimum(tensor_pending[ids])
            obs = torch.stack([y[ids, :4].sum(1), y[ids, 4], y[ids, 5]], 1)
            pred = torch.stack([total, raw[:, 4].clamp_min(0).minimum(wip), wip], 1)
            return (pred - obs).abs().mean(0)

    tensor_pending = tensor("pending")
    best = float("inf")
    curve = []
    for epoch in range(65):
        for ids in train[torch.randperm(len(train))].split(256):
            raw, h = predict(ids)
            with torch.no_grad():
                z_target = target(future[ids]).tanh()
            error = (raw - y[ids]).square()
            loss = (
                error[:, :4].mean()
                + 0.45 * (raw[:, :4].sum(1) - y[ids, :4].sum(1)).square().mean()
                + 0.35 * error[:, 4].mean()
                + 0.08 * error[:, 5].mean()
                + 0.25 * F.mse_loss(h, z_target)
            )
            optim.zero_grad()
            loss.backward()
            optim.step()
            with torch.no_grad():
                for a, b in zip(target.parameters(), enc.parameters()):
                    a.lerp_(b, 0.015)
        score = metrics(val)
        curve.append(score.tolist())
        rank = score[0] + score[1] * 0.3 + score[2] * 0.25
        if rank < best:
            best = float(rank)
            best_epoch = epoch + 1
            state = copy.deepcopy(layers.state_dict())
    layers.load_state_dict(state)
    packed = {
        name: {"w": m.weight.detach().tolist(), "b": m.bias.detach().tolist()}
        for name, m in [("encoder", enc), ("transition", transition), ("head", head)]
    }
    output.mkdir(parents=True, exist_ok=True)
    weights = output / "weights.json"
    weights.write_bytes(
        (
            json.dumps(
                {
                    "schema": "vehicle-assembly-jepa-v1",
                    "mean": mean.tolist(),
                    "std": std.tolist(),
                    **packed,
                },
                separators=(",", ":"),
            )
            + "\n"
        ).encode()
    )
    obs = torch.stack([y[test, :4].sum(1), y[test, 4], y[test, 5]], 1)
    baseline = base[test].clone()
    baseline[:, 0] = baseline[:, 0].minimum(caps[test, -1])
    k = next(int(i) for i in test if rows[int(i)]["caps"][-1] >= 1)
    r = rows[k]
    with torch.no_grad():
        raw = predict([k])[0][0].tolist()
    report = {
        **meta,
        "dataset_sha256": hashlib.sha256(source.read_bytes()).hexdigest(),
        "weights_sha256": hashlib.sha256(weights.read_bytes()).hexdigest(),
        "split_episodes": [
            len({r["e"] for r in rows if r["split"] == i}) for i in range(3)
        ],
        "seed": 609,
        "device": "cpu",
        "latent": 64,
        "best_epoch": best_epoch,
        "targets": ["48s deliveries", "mean kit-starved bodies", "mean body WIP"],
        "test_mae": metrics(test).tolist(),
        "persistence_mae": (baseline - obs).abs().mean(0).tolist(),
        "parity": {k: r[k] for k in ["x", "a", "caps", "pending"]} | {"raw": raw},
        "validation_curve": curve,
    }
    (output / "metrics.json").write_bytes(
        (json.dumps(report, indent=2) + "\n").encode()
    )
    print(
        report["split_episodes"],
        report["test_mae"],
        report["persistence_mae"],
        flush=True,
    )


if __name__ == "__main__":
    main()
