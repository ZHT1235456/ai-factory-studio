"""Train a compact action-conditioned JEPA and a supervised dynamics baseline."""

import argparse
import copy
import json
import math
import os
import random
from pathlib import Path
import numpy as np
import torch
from torch import nn
from torch.nn import functional as F
from torch.nn.parallel import DistributedDataParallel as DDP

DIM = 22
LATENT = 40


class Model(nn.Module):
    def __init__(self, direct=False, context_dim=0, blind=False, features=DIM):
        super().__init__()
        self.direct = direct
        self.blind = blind
        latent = 64 if context_dim else LATENT
        self.encoder = nn.Linear(2 * features + context_dim, latent)
        if context_dim:
            with torch.no_grad():
                self.encoder.weight[:, 2 * features :].zero_()
        self.action = nn.Linear(3, 12)
        self.transition = nn.Linear(latent + 12, latent)
        self.head = nn.Linear(latent, features)
        self.target = copy.deepcopy(self.encoder).requires_grad_(False)

    def inputs(self, h, x, c):
        return torch.cat([h, x, torch.zeros_like(c) if self.blind else c], -1)

    def forward(self, h, x, a, c):
        z = self.encoder(self.inputs(h, x, c)).tanh()
        za = self.action(a * 2 - 1).tanh()
        future = (z + self.transition(torch.cat([z, za], -1))).tanh()
        return x + self.head(future), future

    def loss(self, data):
        h, x, a, y, c = data
        pred, z = self(h, x, a, c)
        return objective(self, pred, z, x, y, c)


def objective(net, pred, z, x, y, c):
    obs = F.mse_loss(pred, y)
    if net.direct:
        return obs
    with torch.no_grad():
        target = net.target(net.inputs(x, y, c)).tanh()
    latent = F.mse_loss(z, target)
    spread = F.relu(0.24 - z.std(0, unbiased=False)).mean()
    return obs + 0.35 * latent + 0.08 * spread


def load_rows(filename):
    import hashlib

    digest = hashlib.sha256()
    groups = {k: [] for k in ("train", "validation", "test")}
    owners = {}
    layouts = {}
    schemas = set()
    with open(filename, "rb") as f:
        for line in f:
            digest.update(line)
            r = json.loads(line)
            tag = r["split"]
            schemas.add(
                (
                    r.get("dataset_version", 1),
                    r.get("context_schema"),
                    r.get("split_protocol"),
                )
            )
            if r.get("dataset_version", 1) in (3, 4):
                if (
                    r["context_schema"] != "directed-line-v1"
                    or len(r["layout_context"]) != 186
                    or len(r["observation"])
                    != (26 if r["dataset_version"] == 4 else 22)
                ):
                    raise ValueError("Unknown layout context schema")
                signature = (r["layout_family"], tuple(r["layout_context"]), tag)
                if layouts.setdefault(r["layout_id"], signature) != signature:
                    raise ValueError("inconsistent layout within episode or split")
                if r["split_protocol"] == "held-out-family":
                    if owners.setdefault(("family", r["layout_family"]), tag) != tag:
                        raise ValueError("layout family leakage")
            for identity in (("episode", r["episode_id"]), ("seed", r["random_seed"])):
                if owners.setdefault(identity, tag) != tag:
                    raise ValueError("trajectory leakage")
            groups[tag].append(r)
    if len(schemas) != 1:
        raise ValueError("Mixed observation or layout schemas")
    if any(not rows for rows in groups.values()):
        raise ValueError("Each split needs a complete episode")
    return groups, digest.hexdigest()


def context_stats(rows):
    if "layout_context" not in rows[0]:
        return np.zeros(0, np.float32), np.ones(0, np.float32)
    layouts = {r["layout_id"]: r["layout_context"] for r in rows}
    raw = np.asarray(list(layouts.values()), np.float32)
    return raw.mean(0), np.maximum(raw.std(0), 0.25)


def arrays(rows, mean, std, device, stats):
    a = [
        np.asarray([r[k] for r in rows], np.float32)
        for k in ("history", "observation", "action", "next_observation")
    ]
    if any(not np.isfinite(v).all() for v in a):
        raise ValueError("non-finite transition")
    cm, cs = stats
    raw = np.asarray([r.get("layout_context", []) for r in rows], np.float32)
    if not np.isfinite(raw).all():
        raise ValueError("non-finite layout")
    context = torch.from_numpy(np.clip((raw - cm) / cs, -6, 6)).to(device)
    return tuple(
        torch.from_numpy(v if i == 2 else (v - mean) / std).to(device)
        for i, v in enumerate(a)
    ) + (context,)


@torch.no_grad()
def evaluate(net, rows, mean, std, device, stats, horizon=4):
    h, x, a, y, c = arrays(rows, mean, std, device, stats)
    pred, z = net(h, x, a, c)
    err = (pred - y).square()
    # Only contiguous windows entirely within the same held-out episode.
    indices = [
        i
        for i in range(len(rows) - horizon + 1)
        if rows[i]["episode_id"] == rows[i + horizon - 1]["episode_id"]
    ]
    idx = torch.tensor(indices, device=device, dtype=torch.long)
    hist, now = h[idx], x[idx]
    rollout = []
    for i in range(horizon if indices else 0):
        nxt, _ = net(hist, now, a[idx + i], c[idx])
        hist, now = now, nxt
        rollout.append(float((nxt - y[idx + i]).square().mean().sqrt()))
    residual = ((pred - y).abs() * torch.from_numpy(std).to(device)).cpu().numpy()
    return {
        "rmse": float(err.mean().sqrt()),
        "rollout_rmse": rollout,
        "good_mae": float(residual[:, 8].mean()),
        "energy_mae": float(residual[:, 9].mean()),
        "wip_mae": float(residual[:, 0].mean()),
        "blocked_mae": float(residual[:, 11].mean()),
        "p90_abs": np.quantile(residual, 0.90, axis=0).tolist(),
        "latent_std": float(z.std(0).mean()),
    }


def layers_for(net, trim_context=False):
    layers = {
        name: {
            "w": layer.weight.detach().cpu().tolist(),
            "b": layer.bias.detach().cpu().tolist(),
        }
        for name, layer in [
            ("encoder", net.encoder),
            ("action", net.action),
            ("transition", net.transition),
            ("head", net.head),
        ]
    }
    if trim_context:
        layers["encoder"]["w"] = [
            row[: 2 * net.head.out_features] for row in layers["encoder"]["w"]
        ]
    return layers


def export(net, mean, std, metrics, path, stats, blend=None):
    result = {
        "version": "factory-jepa-v1",
        "interval": 12,
        "features": len(mean),
        "mean": mean.tolist(),
        "std": std.tolist(),
        "layers": layers_for(net),
        "uncertainty": metrics["p90_abs"],
    }
    if len(stats[0]):
        result.update(
            version="factory-jepa-loop-v4"
            if len(mean) == 26
            else "factory-jepa-layout-v3",
            context={
                "schema": "directed-line-v1",
                "mean": stats[0].tolist(),
                "std": stats[1].tolist(),
            },
        )
    if blend is not None:
        result["blend"] = {
            "weights": blend.alpha.detach().cpu().tolist(),
            "state_layers": layers_for(blend.blind, trim_context=True),
            "projection": "factory-observation-v1",
        }
    atomic_text(path, json.dumps(result, separators=(",", ":")))


def atomic_text(path, text):
    temp = path.with_suffix(".tmp")
    temp.write_text(text, encoding="utf8")
    temp.replace(path)


@torch.no_grad()
def save_parity(net, rows, tensors, mean, std, out):
    h, x, a, _, c = [v[:1] for v in tensors]
    pred, _ = net(h, x, a, c)
    ref = rows[0]
    parity = {
        k: ref[k]
        for k in ("history", "observation", "action", "layout_context")
        if k in ref
    }
    parity["expected"] = (pred[0].cpu().numpy() * std + mean).tolist()
    atomic_text(out / "parity.json", json.dumps(parity))


def safe_save(obj, path):
    temp = path.with_suffix(".tmp")
    torch.save(obj, temp)
    os.replace(temp, path)


def previous_predictor(path, mean, std, device):
    """Run the frozen 0.2 checkpoint using its own training scales, score using this experiment's scales."""
    w = json.loads(path.read_text())
    if w["version"] != "factory-jepa-v1":
        raise ValueError("Expected historical state-only weights")
    frozen = Model().to(device)
    tensor = lambda v: torch.as_tensor(v, device=device, dtype=torch.float32)
    with torch.no_grad():
        for name, layer in w["layers"].items():
            mod = getattr(frozen, name)
            mod.weight.copy_(tensor(layer["w"]))
            mod.bias.copy_(tensor(layer["b"]))
    mu, sigma, old_mu, old_sigma = map(tensor, (mean, std, w["mean"], w["std"]))

    def predict(h, x, a, c):
        old = lambda v: (v * sigma + mu - old_mu) / old_sigma
        pred, z = frozen(old(h), old(x), a, c[:, :0])
        return (pred * old_sigma + old_mu - mu) / sigma, z

    return predict


class Calibrated:
    # Dynamic observations absent with each station type. Index is into the raw layout context.
    presence = {
        1: 0,
        2: 4,
        3: 8,
        4: 12,
        5: 20,
        6: 16,
        7: 24,
        8: 28,
        10: 20,
        14: 16,
        19: 16,
        20: 16,
    }

    def __init__(self, graph, blind, alpha, mean, std, stats, device):
        self.graph, self.blind, self.alpha = graph, blind, alpha
        self.mean, self.std, self.cm, self.cs = [
            torch.as_tensor(v, device=device) for v in (mean, std, *stats)
        ]

    def __call__(self, h, x, a, c):
        graph, z = self.graph(h, x, a, c)
        state, _ = self.blind(h, x, a, c)
        result = (state + self.alpha * (graph - state)) * self.std + self.mean
        result[:, :19] = result[:, :19].clamp(min=0)
        result[:, 21:] = result[:, 21:].clamp(min=0)
        result[:, [13, 14, 18]] = result[:, [13, 14, 18]].clamp(max=1)
        layout = c * self.cs + self.cm
        for field, slot in self.presence.items():
            result[:, field] = torch.where(layout[:, slot] < 0.5, 0.0, result[:, field])
        if result.shape[1] == 26:
            outstanding = (x[:, 25] * self.std[25] + self.mean[25]).clamp(min=0)
            result[:, 8] = torch.minimum(result[:, 8], outstanding)
            result[:, 25] = outstanding - result[:, 8]
            result[:, 0] = torch.minimum(result[:, 0], result[:, 25])
            result[:, 24] = torch.minimum(result[:, 24], result[:, 0])
        pred = (result - self.mean) / self.std
        pred[:, 15:18] = x[:, 15:18]
        return pred, z


@torch.no_grad()
def calibrate(graph, blind, rows, mean, std, stats, device):
    h, x, a, y, c = arrays(rows, mean, std, device, stats)
    conditioned, _ = graph(h, x, a, c)
    state, _ = blind(h, x, a, c)
    delta = conditioned - state
    # One convex weight per observation, estimated exclusively on validation layouts.
    alpha = (delta.mul(y - state).sum(0) / (delta.square().sum(0) + 1.0)).clamp(0, 1)
    return Calibrated(graph, blind, alpha, mean, std, stats, device)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("dataset", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("--epochs", type=int, default=45)
    parser.add_argument("--batch", type=int, default=256)
    parser.add_argument("--seed", type=int, default=609)
    parser.add_argument("--device", default="cpu")
    parser.add_argument("--resume", action="store_true")
    parser.add_argument("--amp", action="store_true")
    parser.add_argument("--previous-weights", type=Path)
    args = parser.parse_args()
    world = int(os.getenv("WORLD_SIZE", 1))
    rank = int(os.getenv("RANK", 0))
    local = int(os.getenv("LOCAL_RANK", 0))
    device = torch.device(f"cuda:{local}" if args.device.startswith("cuda") else "cpu")
    if device.type == "cuda":
        torch.cuda.set_device(device)
    if world > 1:
        torch.distributed.init_process_group(
            "nccl" if device.type == "cuda" else "gloo"
        )
    torch.set_num_threads(2)
    torch.manual_seed(args.seed)
    np.random.seed(args.seed)
    random.seed(args.seed)
    if device.type == "cuda":
        torch.backends.cudnn.benchmark = False
    out = args.output
    if rank == 0:
        out.mkdir(parents=True, exist_ok=True)
    if world > 1:
        torch.distributed.barrier()
    groups, digest = load_rows(args.dataset)
    train = np.asarray([r["observation"] for r in groups["train"]], np.float32)
    mean = train.mean(0)
    std = np.maximum(train.std(0), 0.015)
    stats = context_stats(groups["train"])
    context_dim = len(stats[0])
    sets = {k: arrays(v, mean, std, device, stats) for k, v in groups.items()}
    trainset = sets["train"]
    val = sets["validation"]
    meta = {
        "seed": args.seed,
        "dataset_sha256": digest,
        "split_counts": {k: len(v) for k, v in groups.items()},
        "split_episodes": {
            k: len({r["episode_id"] for r in v}) for k, v in groups.items()
        },
        "device": str(device),
        "hardware": torch.cuda.get_device_name(device)
        if device.type == "cuda"
        else "CPU",
        "torch": str(torch.__version__),
        "world_size": world,
        "epochs": args.epochs,
        "batch_per_rank": args.batch,
        "amp": bool(args.amp and device.type == "cuda"),
        "metrics": {},
    }
    models = ["jepa", "direct"]
    if context_dim:
        models.append("blind")
        meta.update(
            context_schema=groups["train"][0]["context_schema"],
            context_features=context_dim,
            split_protocol=groups["train"][0]["split_protocol"],
            split_families={
                k: sorted({r["layout_family"] for r in v}) for k, v in groups.items()
            },
        )
    test_families = {}
    if context_dim:
        for row in groups["test"]:
            test_families.setdefault(row["layout_family"], []).append(row)
        meta["by_family"] = {
            k: {
                "episodes": len({r["episode_id"] for r in rows}),
                "samples": len(rows),
                "scores": {},
            }
            for k, rows in test_families.items()
        }

    def test_scores(name, net):
        scores = evaluate(net, groups["test"], mean, std, device, stats)
        for family, rows in test_families.items():
            values = evaluate(net, rows, mean, std, device, stats)
            meta["by_family"][family]["scores"][name] = {
                k: v for k, v in values.items() if k not in ("p90_abs", "latent_std")
            }
        return scores

    for name in models:
        torch.manual_seed(args.seed)
        raw = Model(name == "direct", context_dim, name == "blind", len(mean)).to(
            device
        )
        net = (
            DDP(raw, device_ids=[local] if device.type == "cuda" else None)
            if world > 1
            else raw
        )
        optimizer = torch.optim.AdamW(raw.parameters(), lr=0.003, weight_decay=0.0002)
        scaler = torch.amp.GradScaler(
            "cuda", enabled=args.amp and device.type == "cuda"
        )
        start = 0
        curve = []
        best = math.inf
        last = out / (name + "-last.pt")
        bestpath = out / (name + ".pt")
        if args.resume and last.exists():
            saved = torch.load(last, map_location=device, weights_only=False)
            if saved["dataset_sha256"] != digest or saved["seed"] != args.seed:
                raise ValueError("checkpoint/dataset mismatch")
            raw.load_state_dict(saved["state"])
            optimizer.load_state_dict(saved["optimizer"])
            scaler.load_state_dict(saved["scaler"])
            start = saved["epoch"]
            curve = saved["curve"]
            best = saved["best"]
        elif last.exists() or bestpath.exists():
            raise FileExistsError("Choose a new run directory or --resume")
        for epoch in range(start, args.epochs):
            raw.train()
            rnd = torch.Generator().manual_seed(args.seed + epoch)
            perm = torch.randperm(len(train), generator=rnd)
            total = (len(perm) // world) * world
            indices = perm[:total].reshape(-1, world)[:, rank].to(device)
            loss_sum = torch.zeros(2, device=device)
            for idx in indices.split(args.batch):
                h, x, a, y, c = [v[idx] for v in trainset]
                optimizer.zero_grad(set_to_none=True)
                with torch.autocast(
                    device_type=device.type, enabled=scaler.is_enabled()
                ):
                    pred, z = net(h, x, a, c)
                    loss = objective(raw, pred, z, x, y, c)
                scaler.scale(loss).backward()
                scaler.unscale_(optimizer)
                nn.utils.clip_grad_norm_(raw.parameters(), 2)
                scaler.step(optimizer)
                scaler.update()
                with torch.no_grad():
                    for t, e in zip(raw.target.parameters(), raw.encoder.parameters()):
                        t.lerp_(e, 0.015)
                    loss_sum += torch.stack(
                        [loss.detach() * len(idx), loss.new_tensor(float(len(idx)))]
                    )
            if world > 1:
                torch.distributed.all_reduce(loss_sum)
            raw.eval()
            with torch.no_grad():
                v = float(raw.loss(val))
            curve.append(
                {
                    "epoch": epoch + 1,
                    "train": float(loss_sum[0] / loss_sum[1]),
                    "validation": v,
                }
            )
            if rank == 0:
                if v < best:
                    best = v
                    safe_save(
                        {
                            "state": raw.state_dict(),
                            "mean": mean.tolist(),
                            "std": std.tolist(),
                            "context_mean": stats[0].tolist(),
                            "context_std": stats[1].tolist(),
                            "context_schema": meta.get("context_schema"),
                            "dataset_sha256": digest,
                            "seed": args.seed,
                            "epoch": epoch + 1,
                        },
                        bestpath,
                    )
                safe_save(
                    {
                        "state": raw.state_dict(),
                        "optimizer": optimizer.state_dict(),
                        "scaler": scaler.state_dict(),
                        "epoch": epoch + 1,
                        "curve": curve,
                        "best": best,
                        "seed": args.seed,
                        "dataset_sha256": digest,
                    },
                    last,
                )
                progress = out / "progress.tmp"
                progress.write_text(
                    json.dumps({"model": name, "epochs": args.epochs, **curve[-1]})
                )
                progress.replace(out / "progress.json")
        if world > 1:
            torch.distributed.barrier()
        raw.load_state_dict(
            torch.load(bestpath, map_location=device, weights_only=False)["state"]
        )
        raw.eval()
        if rank == 0:
            scores = test_scores(name, raw)
            meta["metrics"][name] = {**scores, "curve": curve, "best_val": best}
            if name == "jepa" and not context_dim:
                calibrated = evaluate(
                    raw, groups["validation"], mean, std, device, stats
                )
                export(raw, mean, std, calibrated, out / "weights.json", stats)
                save_parity(raw, groups["test"], sets["test"], mean, std, out)
    if rank == 0:
        if context_dim:
            graph = Model(False, context_dim, features=len(mean)).to(device)
            graph.load_state_dict(
                torch.load(out / "jepa.pt", map_location=device, weights_only=False)[
                    "state"
                ]
            )
            blind = raw  # Last fitted variant. Its best validation checkpoint is already restored.
            validation_families = {}
            for r in groups["validation"]:
                validation_families.setdefault(r["layout_family"], {})[
                    r["episode_id"]
                ] = True
            fit_ids = {
                i
                for episodes in validation_families.values()
                for i in list(episodes)[::2]
            }
            fit = [r for r in groups["validation"] if r["episode_id"] in fit_ids]
            residuals = [
                r for r in groups["validation"] if r["episode_id"] not in fit_ids
            ] or fit
            calibrated = calibrate(graph, blind, fit, mean, std, stats, device)
            meta["metrics"]["layout_only"] = meta["metrics"].pop("jepa")
            for group in meta["by_family"].values():
                group["scores"]["layout_only"] = group["scores"].pop("jepa")
            held = test_scores("jepa", calibrated)
            meta["metrics"]["blind_projected"] = test_scores(
                "blind_projected",
                Calibrated(
                    blind,
                    blind,
                    torch.zeros_like(calibrated.alpha),
                    mean,
                    std,
                    stats,
                    device,
                ),
            )
            meta["metrics"]["jepa"] = {**meta["metrics"]["layout_only"], **held}
            meta["blend"] = {
                "validation_fit_episodes": len(fit_ids),
                "residual_episodes": len({r["episode_id"] for r in residuals}),
                "weights": calibrated.alpha.cpu().tolist(),
                "projection": "factory-observation-v1",
            }
            uncertainty = evaluate(calibrated, residuals, mean, std, device, stats)
            export(
                graph, mean, std, uncertainty, out / "weights.json", stats, calibrated
            )
            save_parity(calibrated, groups["test"], sets["test"], mean, std, out)
        meta["metrics"]["persistence"] = test_scores(
            "persistence", lambda h, x, a, c: (x, x)
        )
        if args.previous_weights:
            meta["metrics"]["physical_v2"] = test_scores(
                "physical_v2",
                previous_predictor(args.previous_weights, mean, std, device),
            )
        atomic_text(out / "metrics.json", json.dumps(meta, indent=2))
        print(
            json.dumps({name: v["rmse"] for name, v in meta["metrics"].items()}),
            flush=True,
        )
    if world > 1:
        torch.distributed.destroy_process_group()


if __name__ == "__main__":
    main()
