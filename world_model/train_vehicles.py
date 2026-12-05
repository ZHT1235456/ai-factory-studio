"""Train and export the action-conditioned JEPA for electric vehicle final assembly."""

import argparse
import copy
import hashlib
import json
import time
from pathlib import Path

import numpy as np
import torch
from torch import nn
from torch.nn import functional as F


def load_data(source, episodes):
    meta = json.loads(Path(str(source) + ".meta.json").read_bytes())
    if episodes is None:
        episodes = meta["episodes"]
    if not 10 <= episodes <= meta["episodes"]:
        raise ValueError("episode count must be between 10 and the size of the dataset")
    capacity = sum(meta["counts"])
    width = len(meta["features"])
    arrays = {
        name: np.empty((capacity, dim), dtype=np.float32)
        for name, dim in [
            ("x", width),
            ("next", width),
            ("a", 3),
            ("caps", 4),
            ("y", 6),
            ("baseline", 3),
        ]
    }
    arrays["pending"] = np.empty(capacity, dtype=np.float32)
    split = np.empty(capacity, dtype=np.int8)
    episode_splits = {}
    n = 0
    digest = hashlib.sha256()
    probe = None
    with source.open("rb") as f:
        for line in f:
            row = json.loads(line)
            e, s = row["e"], row["split"]
            if e >= episodes:
                break  # The generator writes whole episodes in order.
            if s not in (0, 1, 2) or episode_splits.setdefault(e, s) != s:
                raise ValueError(f"inconsistent split for episode {e}")
            for name, values in arrays.items():
                values[n] = row[name]
            split[n] = s
            if probe is None and s == 2 and row["caps"][-1] >= 1:
                probe = (n, {k: row[k] for k in ("x", "a", "caps", "pending")})
            digest.update(line)
            n += 1
    counts = np.bincount(split[:n], minlength=3).tolist()
    if set(episode_splits) != set(range(episodes)) or min(counts) == 0 or probe is None:
        raise ValueError("incomplete episodes, splits or parity sample")
    if episodes == meta["episodes"] and counts != meta["counts"]:
        raise ValueError("window counts disagree with the dataset metadata")
    meta.update(
        episodes=episodes,
        counts=counts,
        dataset_sha256=digest.hexdigest(),
        split_episodes=[sum(s == i for s in episode_splits.values()) for i in range(3)],
    )
    return (
        meta,
        {k: torch.from_numpy(v[:n]) for k, v in arrays.items()},
        torch.from_numpy(split[:n]),
        probe,
    )


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("source", type=Path)
    p.add_argument("output", type=Path)
    p.add_argument("--device", choices=("cpu", "cuda"), default="cpu")
    p.add_argument("--latent", type=int, default=64)
    p.add_argument("--batch", type=int, default=256)
    p.add_argument("--epochs", type=int, default=65)
    p.add_argument("--seed", type=int, default=609)
    p.add_argument("--episodes", type=int, help="use the first N complete episodes")
    p.add_argument("--resume", action="store_true", help="checkpoint every five epochs")
    args = p.parse_args()
    if min(args.latent, args.epochs, args.batch) < 1:
        p.error("latent width, epoch count and batch size must be positive")
    device = torch.device(args.device)
    torch.manual_seed(args.seed)
    torch.set_num_threads(4)
    output = args.output
    output.mkdir(parents=True, exist_ok=True)
    meta, data, split, (k, probe) = load_data(args.source, args.episodes)
    train, val, test = [(split == i).nonzero().flatten() for i in range(3)]
    x = data.pop("x")
    seen = x[train]
    mean, std = seen.mean(0), seen.std(0).clamp_min(0.05)
    del seen
    x, future = [
        ((v - mean) / std).clamp(-6, 6).to(device) for v in (x, data.pop("next"))
    ]
    actions = (2 * data.pop("a") - 1).to(device)
    caps, y, base, pending = [
        data.pop(key).to(device) for key in ("caps", "y", "baseline", "pending")
    ]
    train, val, test = [ids.to(device) for ids in (train, val, test)]
    enc = nn.Linear(x.shape[1], args.latent)
    target = copy.deepcopy(enc).requires_grad_(False)
    transition = nn.Linear(args.latent + actions.shape[1], args.latent)
    head = nn.Linear(args.latent, 6)
    layers = nn.ModuleList([enc, transition, head]).to(device)
    target.to(device)
    optim = torch.optim.AdamW(layers.parameters(), lr=0.002, weight_decay=0.0002)

    def predict(ids):
        z = enc(x[ids]).tanh()
        h = transition(torch.cat([z, actions[ids]], 1)).tanh()
        return head(h), h

    def metrics(ids):
        with torch.no_grad():
            raw, _ = predict(ids)
            total = torch.zeros(len(ids), device=device)
            for j in range(4):
                total += (
                    raw[:, j].clamp_min(0).minimum((caps[ids, j] - total).clamp_min(0))
                )
            wip = raw[:, 5].clamp_min(0).minimum(pending[ids])
            obs = torch.stack([y[ids, :4].sum(1), y[ids, 4], y[ids, 5]], 1)
            pred = torch.stack([total, raw[:, 4].clamp_min(0).minimum(wip), wip], 1)
            return (pred - obs).abs().mean(0)

    best = float("inf")
    curve = []
    elapsed = 0
    checkpoint = output / "last.pt"
    run = {
        "data": meta["dataset_sha256"],
        "latent": args.latent,
        "batch": args.batch,
        "epochs": args.epochs,
        "seed": args.seed,
        "device": args.device,
    }
    if args.resume and checkpoint.exists():
        saved = torch.load(checkpoint, map_location="cpu", weights_only=True)
        if saved["run"] != run:
            raise ValueError("checkpoint belongs to a different training run")
        layers.load_state_dict(saved["layers"])
        target.load_state_dict(saved["target"])
        optim.load_state_dict(saved["optimizer"])
        torch.set_rng_state(saved["rng"])
        curve, best, best_epoch, state, elapsed = [
            saved[key] for key in ("curve", "best", "best_epoch", "state", "elapsed")
        ]
        del saved
    start = time.monotonic()
    print(
        f"{args.device} width={args.latent} episodes={meta['episodes']} windows={meta['counts']} starting epoch={len(curve) + 1}",
        flush=True,
    )
    for epoch in range(len(curve), args.epochs):
        shuffled = train[torch.randperm(len(train)).to(device)]
        for ids in shuffled.split(args.batch):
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
        score = metrics(val).tolist()
        curve.append(score)
        rank = score[0] + score[1] * 0.3 + score[2] * 0.25
        if rank < best:
            best = float(rank)
            best_epoch = epoch + 1
            state = {
                key: v.detach().cpu().clone() for key, v in layers.state_dict().items()
            }
        if (epoch + 1) % 5 == 0 or epoch + 1 == args.epochs:
            print(f"epoch {epoch + 1}/{args.epochs} validation MAE {score}", flush=True)
            if args.resume:
                temp = checkpoint.with_suffix(".partial")
                torch.save(
                    {
                        "run": run,
                        "layers": layers.state_dict(),
                        "target": target.state_dict(),
                        "optimizer": optim.state_dict(),
                        "rng": torch.get_rng_state(),
                        "curve": curve,
                        "best": best,
                        "best_epoch": best_epoch,
                        "state": state,
                        "elapsed": elapsed + time.monotonic() - start,
                    },
                    temp,
                )
                temp.replace(checkpoint)
    train_seconds = elapsed + time.monotonic() - start
    layers.load_state_dict(state)
    packed = {
        name: {"w": m.weight.detach().tolist(), "b": m.bias.detach().tolist()}
        for name, m in [("encoder", enc), ("transition", transition), ("head", head)]
    }
    weights = output / "weights.json"
    weights_temp = weights.with_suffix(".partial")
    weights_temp.write_bytes(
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
    weights_temp.replace(weights)
    obs = torch.stack([y[test, :4].sum(1), y[test, 4], y[test, 5]], 1)
    baseline = base[test].clone()
    baseline[:, 0] = baseline[:, 0].minimum(caps[test, -1])
    with torch.no_grad():
        raw = predict([k])[0][0].tolist()
    report = {
        **meta,
        "weights_sha256": hashlib.sha256(weights.read_bytes()).hexdigest(),
        "seed": args.seed,
        "device": args.device,
        "device_name": torch.cuda.get_device_name(device)
        if device.type == "cuda"
        else "CPU",
        "torch_version": str(torch.__version__),
        "latent": args.latent,
        "batch": args.batch,
        "epochs": args.epochs,
        "parameters": sum(v.numel() for v in layers.parameters()),
        "training_seconds": train_seconds,
        "peak_tensor_memory_mib": torch.cuda.max_memory_allocated(device) / 2**20
        if device.type == "cuda"
        else None,
        "best_epoch": best_epoch,
        "targets": ["48s deliveries", "mean kit-starved bodies", "mean body WIP"],
        "test_mae": metrics(test).tolist(),
        "persistence_mae": (baseline - obs).abs().mean(0).tolist(),
        "parity": probe | {"raw": raw},
        "validation_curve": curve,
    }
    metrics_temp = output / "metrics.partial"
    metrics_temp.write_bytes((json.dumps(report, indent=2) + "\n").encode())
    metrics_temp.replace(output / "metrics.json")
    print(
        report["split_episodes"],
        report["test_mae"],
        report["persistence_mae"],
        flush=True,
    )


if __name__ == "__main__":
    main()
