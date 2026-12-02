"""Rebuild the experimental plots from recorded curves and paired policy rollouts."""

from pathlib import Path
import json
import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "docs/research"
OUT.mkdir(exist_ok=True)
run = ROOT / "experiments/gpu-609"
m = json.loads((run / "metrics.json").read_text())
ctrl = json.loads((run / "closed-loop.json").read_text())
fig, axes = plt.subplots(1, 3, figsize=(12, 3.5), layout="constrained")
for k, label, color in [("jepa", "JEPA", "#268b87"), ("direct", "Direct", "#c78238")]:
    v = m["metrics"][k]
    c = v["curve"]
    axes[0].plot(
        [x["epoch"] for x in c],
        [x["validation"] for x in c],
        color=color,
        label=label + " validation",
    )
    axes[0].plot(
        [x["epoch"] for x in c],
        [x["train"] for x in c],
        "--",
        color=color,
        alpha=0.65,
        label=label + " train",
    )
    axes[1].plot(range(1, 5), v["rollout_rmse"], "o-", color=color, label=label)
axes[0].set(
    xlabel="Epoch", ylabel="Training objective", title="Training and validation"
)
axes[0].legend(frameon=False, fontsize=8)
axes[1].set(
    xlabel="Horizon (12 s per step)",
    ylabel="Standardized RMSE",
    title="Held-out trajectories",
    xticks=[1, 2, 3, 4],
)
axes[1].legend(frameon=False, fontsize=8)
policies = ["fixed", "queue", "cem"]
axes[2].bar(
    policies,
    [ctrl["means"][p]["score"] for p in policies],
    color=["#708190", "#c78238", "#268b87"],
    alpha=0.55,
)
for seed in sorted({r["seed"] for r in ctrl["runs"]}):
    vals = [
        next(r["score"] for r in ctrl["runs"] if r["seed"] == seed and r["policy"] == p)
        for p in policies
    ]
    axes[2].plot(
        policies,
        vals,
        color="#3c4c5a",
        alpha=0.32,
        linewidth=0.7,
        marker=".",
        markersize=3,
    )
axes[2].set(title="Paired closed-loop evaluation", ylabel="384 s cumulative reward")
for ax in axes:
    ax.spines[["right", "top"]].set_visible(False)
    ax.grid(axis="y", alpha=0.14)
fig.savefig(OUT / "experiment-curves.png", dpi=180)
