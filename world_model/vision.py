"""Episode-split RGB-D/semantic and device -> process -> line JEPA experiment."""

import argparse, json
from pathlib import Path
import numpy as np


def prepare(source, out):
    import h5py
    from PIL import Image

    arrays = {}
    episode_ids = []
    splits = []
    with h5py.File(source) as f:
        if not f.attrs.get("complete"):
            raise ValueError("incomplete visual dataset")
        nmax = max(ep["devices"].shape[1] for ep in f.values())
        for key in sorted(f, key=int):
            ep = f[key]
            meta = json.loads(ep.attrs["metadata"])
            num = len(ep["timestamp"])
            n = len(meta["project"]["devices"])
            d = np.zeros((num, nmax, 12), np.float32)
            d[:, :n] = ep["devices"][:]
            unit_groups = np.zeros((num, 4, nmax), np.float32)
            for j, unit in enumerate(meta["project"]["devices"]):
                group = {
                    "原料与输送": 0,
                    "柔性加工单元": 1,
                    "质量与出库": 2,
                    "厂房设施": 3,
                }[unit["group"]]
                unit_groups[:, group, j] = 1
            frames = []
            rgb = ep["rgb"][:]
            depth = ep["depth"][:].astype(np.float32) / 255
            semantic = ep["semantic"][:]
            # Three.js r180 uses R as the most significant packed depth channel.
            linear = depth @ np.array(
                [255 / 256, (255 / 256) / 256, (255 / 256) / 65536, 1 / 16777216],
                np.float32,
            )
            for i in range(num):
                rgb_small = (
                    np.asarray(
                        Image.fromarray(rgb[i]).resize(
                            (48, 32), Image.Resampling.BILINEAR
                        ),
                        np.float32,
                    )
                    / 255
                )
                dep = np.asarray(
                    Image.fromarray(linear[i]).resize(
                        (48, 32), Image.Resampling.NEAREST
                    )
                )
                seg = np.asarray(
                    Image.fromarray(semantic[i]).resize(
                        (48, 32), Image.Resampling.NEAREST
                    ),
                    np.float32,
                ) / len(meta["classes"])
                frames.append(
                    np.concatenate(
                        (rgb_small, dep[:, :, None], seg[:, :, None]), axis=2
                    ).transpose(2, 0, 1)
                )
            seq = {
                "vision": np.array(frames),
                "device": d,
                "groups": unit_groups,
                "obs": ep["sensor_observation"][:].astype(np.float32),
            }
            for k, v in seq.items():
                arrays.setdefault(k, []).append(v[:-1])
                arrays.setdefault("next_" + k, []).append(v[1:])
            arrays.setdefault("action", []).append(ep["action"][:].astype(np.float32))
            arrays.setdefault("truth", []).append(
                ep["observation"][1:].astype(np.float32)
            )
            episode_ids.extend([int(key)] * (num - 1))
            splits.extend(
                [{"train": 0, "validation": 1, "test": 2}[ep.attrs["split"]]]
                * (num - 1)
            )
    vals = {k: np.concatenate(v) for k, v in arrays.items()}
    vals.update(episode=np.array(episode_ids), split=np.array(splits))
    with out.open("xb") as file:
        np.savez_compressed(file, **vals)
    print("Prepared", len(splits), "transitions", flush=True)


def train(source, out, epochs, seed):
    import copy, torch
    from torch import nn
    from torch.nn import functional as F

    data = np.load(source)
    torch.set_num_threads(2)
    ids = [np.where(data["split"] == k)[0] for k in (0, 1, 2)]
    episode_sets = [set(data["episode"][i].tolist()) for i in ids]
    assert all(
        episode_sets[i].isdisjoint(episode_sets[j]) for i in range(3) for j in range(i)
    )
    mean = data["obs"][ids[0]].mean(0)
    std = np.maximum(0.02, data["obs"][ids[0]].std(0))
    values = {
        k: torch.tensor(
            (data[k] - mean) / std if k in ("obs", "next_obs", "truth") else data[k],
            dtype=torch.float32,
        )
        for k in data.files
        if k not in ("split", "episode")
    }

    class Encoder(nn.Module):
        def __init__(self, vision):
            super().__init__()
            self.vision = vision
            self.unit = nn.Sequential(nn.Linear(12, 16), nn.SiLU(), nn.Linear(16, 12))
            self.process = nn.Sequential(nn.Linear(12, 12), nn.SiLU())
            if vision:
                self.camera = nn.Sequential(
                    nn.Conv2d(5, 8, 3, stride=2),
                    nn.SiLU(),
                    nn.Conv2d(8, 12, 3, stride=2),
                    nn.SiLU(),
                    nn.AdaptiveAvgPool2d((2, 2)),
                    nn.Flatten(),
                )
            self.line = nn.Sequential(
                nn.Linear(4 * 12 + 22 + (48 if vision else 0), 48),
                nn.SiLU(),
                nn.Linear(48, 32),
                nn.Tanh(),
            )

        def forward(self, rgb, unit, group, obs):
            pooled = torch.bmm(group, self.unit(unit)) / group.sum(
                -1, keepdim=True
            ).clamp_min(1)
            inputs = [self.process(pooled).flatten(1), obs]
            if self.vision:
                inputs.append(self.camera(rgb))
            return self.line(torch.cat(inputs, -1))

    class Network(nn.Module):
        def __init__(self, vision):
            super().__init__()
            self.enc = Encoder(vision)
            self.target = copy.deepcopy(self.enc).requires_grad_(False)
            self.act = nn.Sequential(nn.Linear(3, 12), nn.SiLU())
            self.pred = nn.Sequential(
                nn.Linear(44, 48), nn.SiLU(), nn.Linear(48, 32), nn.Tanh()
            )
            self.head = nn.Linear(32, 22)

        def run(self, idx):
            def inp(prefix):
                return [
                    values[prefix + k][idx]
                    for k in ("vision", "device", "groups", "obs")
                ]

            z = self.enc(*inp(""))
            future = self.pred(torch.cat([z, self.act(values["action"][idx])], dim=-1))
            with torch.no_grad():
                tar = self.target(*inp("next_"))
            y = values["obs"][idx] + self.head(future)
            truth = values["truth"][idx]
            loss = (
                F.mse_loss(y, truth)
                + 0.35 * F.mse_loss(future, tar)
                + 0.08 * F.relu(0.22 - future.std(0, unbiased=False)).mean()
            )
            return loss, (y - truth).square()

    out.mkdir(parents=True, exist_ok=False)
    scores = {
        "seed": seed,
        "epochs": epochs,
        "hardware": "CPU",
        "split_episodes": [len(e) for e in episode_sets],
        "split_rows": [len(i) for i in ids],
        "channels": ["RGB", "depth", "semantic"],
        "resized": [48, 32],
        "node_features": 12,
        "process_groups": 4,
        "metrics": {},
    }
    for use_img in [False, True]:
        label = "fusion" if use_img else "structured"
        torch.manual_seed(seed)
        net = Network(use_img)
        opt = torch.optim.AdamW(net.parameters(), lr=0.003)
        best = float("inf")
        curve = []
        for ep in range(epochs):
            order = torch.tensor(ids[0])[
                torch.randperm(
                    len(ids[0]), generator=torch.Generator().manual_seed(seed + ep)
                )
            ]
            losses = []
            for idx in order.split(48):
                loss, _ = net.run(idx)
                opt.zero_grad()
                loss.backward()
                nn.utils.clip_grad_norm_(net.parameters(), 3)
                opt.step()
                with torch.no_grad():
                    for a, b in zip(net.target.parameters(), net.enc.parameters()):
                        a.lerp_(b, 0.025)
                losses.append(float(loss.detach()))
            with torch.no_grad():
                v = float(net.run(ids[1])[1].mean().sqrt())
            curve.append(
                {
                    "epoch": ep + 1,
                    "train_loss": float(np.mean(losses)),
                    "validation_rmse": v,
                }
            )
            if v < best:
                best = v
                torch.save(
                    {
                        "state": net.state_dict(),
                        "vision": use_img,
                        "mean": mean.tolist(),
                        "std": std.tolist(),
                        "seed": seed,
                        "epoch": ep + 1,
                    },
                    out / (label + ".pt"),
                )
        saved = torch.load(out / (label + ".pt"), map_location="cpu", weights_only=True)
        net.load_state_dict(saved["state"])
        with torch.no_grad():
            err = net.run(ids[2])[1]
            rmse = float(err.mean().sqrt())
        scores["metrics"][label] = {
            "test_rmse": rmse,
            "best_epoch": saved["epoch"],
            "curve": curve,
        }
    (out / "metrics.json").write_text(json.dumps(scores, indent=2))
    print({k: v["test_rmse"] for k, v in scores["metrics"].items()})


if __name__ == "__main__":
    a = argparse.ArgumentParser()
    a.add_argument("operation", choices=["prepare", "train"])
    a.add_argument("input", type=Path)
    a.add_argument("output", type=Path)
    a.add_argument("--epochs", type=int, default=30)
    a.add_argument("--seed", type=int, default=9421)
    v = a.parse_args()
    if v.operation == "prepare":
        prepare(v.input, v.output)
    else:
        train(v.input, v.output, v.epochs, v.seed)
