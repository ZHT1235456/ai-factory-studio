"""Validate both published datasets, episode isolation, labels and time alignment."""

import hashlib, json
from pathlib import Path
import h5py, numpy as np

root = Path(__file__).resolve().parents[1]


def check_topologies():
    dataset = root / "datasets/topology-v3-609.jsonl"
    run = root / "experiments/topology-v3-cpu"
    metrics = json.loads((run / "metrics.json").read_text())
    audit = json.loads((run / "external-audit.json").read_text())
    digest = hashlib.sha256(dataset.read_bytes()).hexdigest()
    assert digest == metrics["dataset_sha256"] == audit["development_sha256"]
    assert (
        hashlib.sha256((run / "weights.json").read_bytes()).hexdigest()
        == audit["weights_sha256"]
    )
    assert (
        hashlib.sha256(
            (root / "datasets/topology-audit-19000017.jsonl").read_bytes()
        ).hexdigest()
        == audit["audit_sha256"]
    )
    families, seeds, layouts, last = {}, {}, {}, {}
    with (
        dataset.open(encoding="utf8") as stream,
        h5py.File(root / "datasets/topology-v3-609.h5") as h,
    ):
        assert h.attrs["schema"] == "ai-factory-transitions-v3"
        ctx, obs, nxt = (
            h["layout_context"][:],
            h["observation"][:],
            h["next_observation"][:],
        )
        split = h["split"].asstr()[:]
        for i, line in enumerate(stream):
            r = json.loads(line)
            tag, eid = r["split"], r["episode_id"]
            assert (
                r["dataset_version"] == 3 and r["split_protocol"] == "held-out-family"
            )
            assert (
                r["context_schema"] == "directed-line-v1"
                and len(r["layout_context"]) == 186
            )
            assert (
                families.setdefault(r["layout_family"], tag)
                == seeds.setdefault(r["random_seed"], tag)
                == layouts.setdefault(r["layout_id"], tag)
                == tag
                == split[i]
            )
            assert (
                np.array_equal(ctx[i], r["layout_context"])
                and np.array_equal(obs[i], r["observation"])
                and np.array_equal(nxt[i], r["next_observation"])
            )
            if eid in last:
                prev = last[eid]
                assert (
                    prev["next_observation"] == r["observation"]
                    and prev["observation"] == r["history"]
                )
                assert (
                    prev["layout_context"] == r["layout_context"]
                    and r["timestamp"] == prev["timestamp"] + 12
                )
            last[eid] = r
        assert (
            len(last) == len(seeds) == len(layouts) == 600
            and len(ctx) == i + 1 == 28800
        )
        assert all(r["terminated"] or r["truncated"] for r in last.values())
    assert not set(audit["families"]).intersection(families)
    return {
        "topology_v3_digest": digest,
        "topology_v3_rows": len(ctx),
        "topology_v3_split_families": metrics["split_families"],
        "frozen_external_audit_episodes": audit["episodes"],
    }


def main():
    original = root / "datasets/factory-v1.jsonl"
    identity = hashlib.sha256(original.read_bytes()).hexdigest()
    for run in ["cpu-609", "gpu-609"]:
        m = json.loads((root / "experiments" / run / "metrics.json").read_text())
        assert m["dataset_sha256"] == identity
    splits = {}
    seeds = {}
    last = {}
    n = 0
    with (
        original.open(encoding="utf8") as file,
        h5py.File(root / "datasets/factory-v1.h5") as packed,
    ):
        for line in file:
            r = json.loads(line)
            key = r["episode_id"]
            assert splits.setdefault(key, r["split"]) == r["split"]
            assert seeds.setdefault(r["random_seed"], r["split"]) == r["split"]
            if key in last:
                assert (
                    last[key]["next_observation"] == r["observation"]
                    and last[key]["timestamp"] + 12 == r["timestamp"]
                )
            last[key] = r
            assert np.allclose(packed["next_observation"][n], r["next_observation"])
            n += 1
        assert all(r["terminated"] or r["truncated"] for r in last.values())
        assert n == 12960
    counts = {}
    frame_count = 0
    with h5py.File(root / "datasets/factory-vision-v1.h5") as f:
        assert f.attrs["complete"]
        for ep in f.values():
            meta = json.loads(ep.attrs["metadata"])
            count = len(ep["timestamp"])
            frame_count += count
            assert len(ep["action"]) == count - 1 and np.all(
                np.diff(ep["timestamp"][:]) == 12
            )
            assert ep["rgb"].shape == (count, 80, 128, 3) and ep["depth"].shape == (
                count,
                80,
                128,
                4,
            )
            assert np.ptp(ep["rgb"][0]) > 50 and np.ptp(ep["depth"][0, :, :, 0]) > 0
            assert 0 < ep["semantic"][:].max() <= len(meta["classes"])
            assert 0 < ep["instance"][:].max() <= len(meta["project"]["devices"])
            assert ep["poses"].shape[2] == 16 and ep["joints"].shape[2] == 6
            counts[ep.attrs["split"]] = counts.get(ep.attrs["split"], 0) + 1
    current = root / "datasets/physical-v2-609.jsonl"
    new_digest = hashlib.sha256(current.read_bytes()).hexdigest()
    metrics = json.loads(
        (root / "experiments/physical-v2-cpu/metrics.json").read_text()
    )
    assert new_digest == metrics["dataset_sha256"]
    with (
        current.open(encoding="utf8") as stream,
        h5py.File(root / "datasets/physical-v2-609.h5") as h,
    ):
        assert h.attrs["schema"] == "ai-factory-transitions-v2"
        obs = h["observation"][:]
        next_obs = h["next_observation"][:]
        physical_splits = {}
        for i, line in enumerate(stream):
            transition = json.loads(line)
            assert (
                transition["dataset_version"] == 2
                and transition["simulator"] == "physical-cell-v2"
            )
            eid = transition["episode_id"]
            assert (
                physical_splits.setdefault(eid, transition["split"])
                == transition["split"]
            )
            assert np.array_equal(obs[i], transition["observation"])
            assert np.array_equal(next_obs[i], transition["next_observation"])
        assert len(physical_splits) == 180 and len(obs) == i + 1 == 12960
    report = {
        **check_topologies(),
        "physical_v2_rows": len(obs),
        "physical_v2_digest": new_digest,
        "data_sha256": identity,
        "structured_rows": n,
        "structured_episodes": len(splits),
        "visual_frames": frame_count,
        "visual_episode_splits": counts,
    }
    (root / "docs/verification/data-tests.json").write_text(
        json.dumps(report, indent=2)
    )
    print(report)


if __name__ == "__main__":
    main()
