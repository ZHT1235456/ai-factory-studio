"""Run on the authenticated loopback server; writes only unique CPU experiments."""

import argparse, asyncio, json, time, urllib.error, urllib.request
from pathlib import Path
import websockets


def main():
    p = argparse.ArgumentParser()
    p.add_argument("--port", type=int, required=True)
    p.add_argument("--root", type=Path, default=Path("."))
    p.add_argument("--output", type=Path, required=True)
    v = p.parse_args()
    token = (v.root / "runtime/service.token").read_text().strip()
    base = f"http://127.0.0.1:{v.port}"

    def req(path, data=None, auth=True):
        headers = {"Content-Type": "application/json"}
        if auth:
            headers["Authorization"] = "Bearer " + token
        r = urllib.request.Request(
            base + path,
            headers=headers,
            data=json.dumps(data).encode() if data is not None else None,
        )
        with urllib.request.urlopen(r, timeout=30) as response:
            return json.load(response)

    try:
        req("/v1/status", auth=False)
        raise AssertionError("Unauthenticated request accepted")
    except urllib.error.HTTPError as e:
        assert e.code == 401

    def wait(jid):
        for _ in range(150):
            jobs = req("/v1/status")["jobs"]
            job = next(j for j in jobs if j["id"] == jid)
            if job["state"] == "complete":
                return job
            if job["state"] == "failed":
                raise RuntimeError(jid + " failed")
            time.sleep(1)
        raise TimeoutError(jid)

    async def ws():
        async with websockets.connect(base.replace("http:", "ws:") + "/v1/events") as w:
            await w.send(json.dumps({"token": token}))
            s = json.loads(await asyncio.wait_for(w.recv(), 10))
            assert s["server"] == "dell"
            return len(s["gpus"])

    gpu_count = asyncio.run(ws())
    data = req("/v1/datasets", {"episodes": 10, "steps": 12, "seed": 219})["job"]
    wait(data)
    with (v.root / "datasets" / (data + ".jsonl")).open() as stream:
        row = json.loads(next(stream))
        assert row["dataset_version"] == 3 and len(row["layout_context"]) == 186
    train = req(
        "/v1/train", {"dataset": data, "device": "cpu", "epochs": 3, "seed": 219}
    )["job"]
    wait(train)
    checkpoint = req("/v1/models/" + train)
    assert checkpoint["metrics"]["epochs"] == 3
    target = "topology-v3-cpu"
    parity = json.loads((v.root / "experiments" / target / "parity.json").read_text())
    args = {
        "run": target,
        "history": parity["history"],
        "observation": parity["observation"],
        "actions": [parity["action"]],
        "layout_context": parity["layout_context"],
    }
    try:
        req("/v1/predict", {k: v for k, v in args.items() if k != "layout_context"})
        raise AssertionError("missing layout accepted")
    except urllib.error.HTTPError as e:
        assert e.code == 422
    raw = req("/v1/predict", args)
    err = max(abs(a - b) for a, b in zip(raw["pred"][0], parity["expected"]))
    assert err < 2e-4
    old = json.loads((v.root / "experiments/physical-v2-cpu/parity.json").read_text())
    legacy = req(
        "/v1/predict",
        {
            "run": "physical-v2-cpu",
            "history": old["history"],
            "observation": old["observation"],
            "actions": [old["action"]],
        },
    )
    legacy_err = max(abs(a - b) for a, b in zip(legacy["pred"][0], old["expected"]))
    assert legacy_err < 2e-4
    plan = req("/v1/predict", {**args, "actions": [parity["action"]] * 3, "plan": True})
    assert len(plan["pred"]) == 3 and len(plan["actions"]) == 3
    report = {
        "server": "dell",
        "unauthenticated_status": 401,
        "websocket_gpu_count": gpu_count,
        "new_dataset": data,
        "cpu_training_job": train,
        "cpu_epochs": 3,
        "checkpoint_loaded": target,
        "dataset_version": 3,
        "missing_layout_status": 422,
        "torch_numpy_max_difference": err,
        "legacy_max_difference": legacy_err,
        "planner_steps": 3,
    }
    with v.output.open("x", encoding="utf8") as f:
        json.dump(report, f, indent=2)
    print(json.dumps(report))


if __name__ == "__main__":
    main()
