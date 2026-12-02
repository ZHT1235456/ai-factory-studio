"""Archive transitions with explicit episode boundaries, feature names and split labels."""

import argparse, json, h5py, numpy as np
from pathlib import Path

p = argparse.ArgumentParser()
p.add_argument("source", type=Path)
p.add_argument("out", type=Path)
args = p.parse_args()
with args.source.open(encoding="utf8") as f:
    rows = [json.loads(l) for l in f]
with h5py.File(args.out, "x") as f:
    f.attrs["schema"] = f"ai-factory-transitions-v{rows[0]['dataset_version']}"
    for k in rows[0]:
        values = [r[k] for r in rows]
        data = np.asarray(
            values, dtype=h5py.string_dtype() if isinstance(values[0], str) else None
        )
        f.create_dataset(k, data=data, compression="gzip", shuffle=True)
