"""Capture seeded RGB, packed depth, instance and class ID sequences through Three.js."""

import argparse, base64, io, json, os, subprocess, tempfile, threading, uuid
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import h5py, numpy as np
from PIL import Image
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]


def main():
    p = argparse.ArgumentParser()
    p.add_argument("out", type=Path)
    p.add_argument("--episodes", type=int, default=30)
    p.add_argument("--steps", type=int, default=14)
    p.add_argument("--seed", type=int, default=9421)
    args = p.parse_args()
    if args.out.exists():
        raise FileExistsError(args.out)
    web = tempfile.TemporaryDirectory(prefix="factory-vision-web-")
    webroot = Path(web.name)
    subprocess.run(
        ["node", str(ROOT / "scripts/bundle_visual.mjs"), str(webroot / "capture.js")],
        check=True,
        cwd=ROOT,
    )
    (webroot / "index.html").write_text(
        (ROOT / "scripts/vision.html")
        .read_text(encoding="utf8")
        .replace("/frontend/src/renderer/dataset.ts", "/capture.js"),
        encoding="utf8",
    )

    class Quiet(SimpleHTTPRequestHandler):
        def log_message(self, *args):
            pass

    server = ThreadingHTTPServer(
        ("127.0.0.1", 0), partial(Quiet, directory=str(webroot))
    )
    threading.Thread(target=server.serve_forever, daemon=True).start()
    pending = args.out.with_name(
        "." + args.out.name + "." + uuid.uuid4().hex + ".partial"
    )
    try:
        with sync_playwright() as pw, h5py.File(pending, "x") as f:
            f.attrs["schema"] = "factory-vision-v2"
            f.attrs["base_seed"] = args.seed
            f.attrs["steps"] = args.steps
            browser = pw.chromium.launch(
                channel="msedge",
                headless=True,
                args=["--enable-unsafe-swiftshader", "--use-angle=swiftshader"],
            )
            page = browser.new_page()
            page.on("pageerror", lambda e: print(e, flush=True))
            page.goto(
                f"http://127.0.0.1:{server.server_port}",
                wait_until="domcontentloaded",
                timeout=90000,
            )
            page.wait_for_function("!!window.factoryCapture", timeout=90000)
            for i in range(args.episodes):
                ep = f.create_group(str(i))
                seed = args.seed + i * 7919
                meta = page.evaluate("v=>factoryCapture.reset(v)", seed)
                ep.attrs["metadata"] = json.dumps(meta)
                ep.attrs["random_seed"] = seed
                ep.attrs["split"] = (
                    "test" if i % 10 == 9 else "validation" if i % 10 == 8 else "train"
                )
                features = {}
                offsets, work_ids, work_owners, work_xyz = [0], [], [], []
                device_index = {
                    d["id"]: j for j, d in enumerate(meta["project"]["devices"])
                }
                actions = []
                rewards = []
                term = []
                for n in range(args.steps + 1):
                    shot = page.evaluate("factoryCapture.frame()")
                    for part in shot.pop("workpieces"):
                        work_ids.append(part["id"])
                        work_owners.append(device_index[part["owner"]])
                        work_xyz.append(part["point"])
                    offsets.append(len(work_ids))
                    for k, v in shot.items():
                        if k in ("rgb", "depth", "semantic", "instance"):
                            arr = np.asarray(
                                Image.open(io.BytesIO(base64.b64decode(v))).convert(
                                    "RGBA"
                                )
                            )
                            if k == "rgb":
                                v = arr[:, :, :3]
                            elif k in ("semantic", "instance"):
                                channels = arr[:, :, :3].astype(np.uint32)
                                v = (
                                    (channels[:, :, 0] << 16)
                                    | (channels[:, :, 1] << 8)
                                    | channels[:, :, 2]
                                )
                            else:
                                v = arr
                        features.setdefault(k, []).append(v)
                    if n < args.steps:
                        tr = page.evaluate("factoryCapture.step()")
                        actions.append(tr["action"])
                        rewards.append(tr["reward"])
                        term.append(tr["terminated"])
                for k, v in {
                    **features,
                    "part_offsets": np.asarray(offsets, dtype=np.int64),
                    "part_ids": np.asarray(work_ids, dtype=np.int32),
                    "part_owner": np.asarray(work_owners, dtype=np.int32),
                    "part_xyz": np.asarray(work_xyz, dtype=np.float32).reshape(-1, 3),
                    "action": actions,
                    "reward": rewards,
                    "terminated": term,
                    "truncated": [False] * (args.steps - 1) + [not term[-1]],
                }.items():
                    ep.create_dataset(
                        k,
                        data=np.asarray(v),
                        compression="gzip",
                        compression_opts=2,
                        shuffle=True,
                    )
                f.flush()
            browser.close()
            f.attrs["complete"] = True
            print(
                "Rendered",
                len(f),
                "episodes and",
                len(f) * (args.steps + 1),
                "synchronized frames",
            )
        os.link(pending, args.out)
    finally:
        server.shutdown()
        web.cleanup()
        pending.unlink(missing_ok=True)


if __name__ == "__main__":
    main()
