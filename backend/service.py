"""Authenticated loopback-only experiment service. Run via scripts/remote/serve.sh."""

import asyncio, datetime, json, os, re, secrets, subprocess, sys, threading, time, uuid
from pathlib import Path
import numpy as np
from fastapi import (
    Depends,
    FastAPI,
    Header,
    HTTPException,
    WebSocket,
    WebSocketDisconnect,
)
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field

ROOT = Path(__file__).resolve().parents[1]
TOKEN = os.environ.get("FACTORY_TOKEN", "")
if len(TOKEN) < 24:
    raise RuntimeError("FACTORY_TOKEN must be configured")
NODE = os.environ.get("FACTORY_NODE", "node")
PY = os.environ.get("FACTORY_TRAIN_PYTHON", sys.executable)
GPU_PY = os.environ.get("FACTORY_GPU_PYTHON", PY)
DATA = ROOT / "datasets"
RUNS = ROOT / "experiments"
DATA.mkdir(exist_ok=True)
RUNS.mkdir(exist_ok=True)
app = FastAPI(title="AI Factory Studio", docs_url=None, redoc_url=None)
origins = [
    "http://tauri.localhost",
    "https://tauri.localhost",
    "tauri://localhost",
    "http://127.0.0.1:1420",
]
app.add_middleware(
    CORSMiddleware,
    allow_origins=origins,
    allow_methods=["GET", "POST"],
    allow_headers=["Authorization", "Content-Type"],
)
active = {}
lock = threading.RLock()


def authenticate(authorization: str = Header(default="")):
    if not secrets.compare_digest(authorization, "Bearer " + TOKEN):
        raise HTTPException(401, "凭据无效")


def name(s):
    if not re.fullmatch(r"[A-Za-z0-9_-]{1,80}", s):
        raise HTTPException(422, "无效编号")
    return s


def gpu_info():
    try:
        rows = subprocess.check_output(
            [
                "nvidia-smi",
                "--query-gpu=index,uuid,name,memory.used,memory.total,utilization.gpu",
                "--format=csv,noheader,nounits",
            ],
            text=True,
            timeout=3,
        ).splitlines()
        occupied = set(
            subprocess.check_output(
                [
                    "nvidia-smi",
                    "--query-compute-apps=gpu_uuid",
                    "--format=csv,noheader",
                ],
                text=True,
                timeout=3,
            ).splitlines()
        )
        return [
            dict(
                index=int(i),
                name=n,
                used=int(u),
                total=int(t),
                util=int(load),
                idle=k not in occupied and int(load) < 10,
            )
            for i, k, n, u, t, load in [
                [x.strip() for x in row.split(",")] for row in rows
            ]
        ]
    except (OSError, ValueError, subprocess.SubprocessError):
        return []


def list_runs():
    return sorted(
        [
            f.parent.name
            for f in RUNS.glob("*/weights.json")
            if (f.parent / "metrics.json").exists()
        ]
    )[-32:]


def status():
    with lock:
        jobs = [dict(x) for x in active.values()][-20:]
    for j in jobs:
        progress = RUNS / j["id"] / "progress.json"
        if progress.exists():
            try:
                j["progress"] = json.loads(progress.read_text())
            except ValueError:
                pass
    return {
        "server": os.uname().nodename
        if hasattr(os, "uname")
        else os.getenv("COMPUTERNAME"),
        "gpus": gpu_info(),
        "runs": list_runs(),
        "datasets": sorted(
            p.stem for p in DATA.glob("*.jsonl") if not p.name.startswith(".")
        ),
        "jobs": jobs,
    }


@app.get("/v1/status", dependencies=[Depends(authenticate)])
def status_api():
    return status()


@app.websocket("/v1/events")
async def events(ws: WebSocket):
    if ws.headers.get("origin") and ws.headers.get("origin") not in origins:
        await ws.close(code=1008)
        return
    await ws.accept()
    try:
        m = await asyncio.wait_for(ws.receive_json(), 5)
        if not secrets.compare_digest(str(m.get("token", "")), TOKEN):
            await ws.close(code=1008)
            return
        while True:
            await ws.send_json(await asyncio.to_thread(status))
            await asyncio.sleep(2)
    except (WebSocketDisconnect, RuntimeError, asyncio.TimeoutError):
        return


class Train(BaseModel):
    dataset: str = "topology-v3-609"
    epochs: int = Field(30, ge=1, le=300)
    seed: int = Field(609, ge=0, le=2**31 - 1)
    device: str = "cpu"
    cards: int = Field(1, ge=1, le=4)


class Generate(BaseModel):
    circulation: bool = False
    episodes: int = Field(120, ge=10, le=2000)
    steps: int = Field(64, ge=4, le=400)
    seed: int = Field(609, ge=0, le=2**31 - 1)


def job_id(kind):
    return (
        kind
        + "-"
        + datetime.datetime.now(datetime.timezone.utc).strftime("%Y%m%d%H%M%S")
        + "-"
        + uuid.uuid4().hex[:6]
    )


def launch(jid, command, env=None, produced=None):
    with lock:
        if any(v["state"] == "running" for v in active.values()):
            raise HTTPException(409, "本服务已有运行中的作业")
        rec = {"id": jid, "state": "running", "started": time.time()}
        active[jid] = rec
        folder = RUNS / jid
        folder.mkdir(exist_ok=False)
        log = (folder / "job.log").open("wb")
        try:
            proc = subprocess.Popen(
                command,
                stdout=log,
                stderr=subprocess.STDOUT,
                env={**os.environ, **(env or {})},
                cwd=ROOT,
            )
        except OSError as e:
            rec["state"] = "failed"
            log.close()
            raise HTTPException(500, str(e))

    def finish():
        code = proc.wait()
        log.close()
        if code == 0 and produced:
            os.replace(*produced)
        with lock:
            rec.update(state="complete" if code == 0 else "failed", returncode=code)

    threading.Thread(target=finish, daemon=True).start()
    return {"job": jid}


@app.post("/v1/datasets", dependencies=[Depends(authenticate)])
def generate(r: Generate):
    jid = job_id("data")
    final = DATA / (jid + ".jsonl")
    part = DATA / ("." + jid + ".partial")
    return launch(
        jid,
        [
            NODE,
            str(ROOT / "dist-headless/factory.cjs"),
            "generate-loops" if r.circulation else "generate",
            str(part),
            str(r.episodes),
            str(r.steps),
            str(r.seed),
        ],
        produced=(part, final),
    )


@app.post("/v1/train", dependencies=[Depends(authenticate)])
def train(r: Train):
    path = DATA / (name(r.dataset) + ".jsonl")
    if not path.is_file():
        raise HTTPException(404, "未找到训练集")
    if r.device not in ("cpu", "cuda"):
        raise HTTPException(422, "未知计算设备")
    jid = job_id("train")
    env = {"OMP_NUM_THREADS": "2"}
    proc = [PY]
    opts = []
    if r.device == "cuda":
        free = [str(g["index"]) for g in gpu_info() if g["idle"]]
        if len(free) < r.cards:
            raise HTTPException(409, "空闲 GPU 数量不足")
        proc = [GPU_PY]
        env["CUDA_VISIBLE_DEVICES"] = ",".join(free[: r.cards])
        opts = ["--amp"]
        if r.cards > 1:
            proc += [
                "-m",
                "torch.distributed.run",
                "--standalone",
                "--nproc_per_node",
                str(r.cards),
            ]
    return launch(
        jid,
        proc
        + [
            str(ROOT / "world_model/train.py"),
            str(path),
            str(RUNS / jid),
            "--epochs",
            str(r.epochs),
            "--seed",
            str(r.seed),
            "--device",
            r.device,
        ]
        + opts,
        env,
    )


class ForecastLimit(BaseModel):
    available: int = Field(ge=0)
    deliverable: int = Field(ge=0)
    pallets: int = Field(default=0, ge=0)
    settled: bool = False


class Predict(BaseModel):
    run: str = "topology-v3-cpu"
    history: list[float]
    observation: list[float]
    actions: list[list[float]]
    layout_context: list[float] | None = None
    limits: list[ForecastLimit] | None = None
    plan: bool = False
    seed: int = 609


@app.post("/v1/predict", dependencies=[Depends(authenticate)])
def predict(req: Predict):
    path = RUNS / name(req.run) / "weights.json"
    if not path.exists():
        raise HTTPException(404, "模型尚未就绪")
    w = json.loads(path.read_text())
    layers = {k: (np.array(v["w"]), np.array(v["b"])) for k, v in w["layers"].items()}
    h = np.array(req.history)
    x = np.array(req.observation)
    if any(len(action) != 3 for action in req.actions):
        raise HTTPException(422, "控制动作需要三个分量")
    a = np.array(req.actions)
    if (
        h.shape != (w["features"],)
        or x.shape != h.shape
        or a.ndim != 2
        or a.shape[1] != 3
        or not 1 <= len(a) <= 16
        or not np.isfinite(np.r_[h, x, a.ravel()]).all()
        or (a < 0).any()
        or (a > 1).any()
    ):
        raise HTTPException(422, "输入维度或范围无效")
    if req.limits is not None and (
        len(req.limits) != len(a) or any(v.deliverable > v.available for v in req.limits)
    ):
        raise HTTPException(422, "每个预测窗口都需要有效的工单可用量与可交付量")
    t = time.perf_counter()
    mean = np.array(w["mean"])
    std = np.array(w["std"])
    context = w.get("context")
    encoder_w, encoder_b = layers["encoder"]
    if context:
        raw = np.asarray(req.layout_context, dtype=float)
        if (
            context["schema"] != "directed-line-v1"
            or raw.shape != (len(context["mean"]),)
            or not np.isfinite(raw).all()
        ):
            raise HTTPException(422, "此检查点需要当前工程的完整布局特征")
        norm = np.clip(
            (raw - np.array(context["mean"])) / np.array(context["std"]), -6, 6
        )
        width = 2 * w["features"]
        encoder_b = encoder_b + encoder_w[:, width:] @ norm
        encoder_w = encoder_w[:, :width]

    layers["encoder"] = (encoder_w, encoder_b)
    blend = w.get("blend")
    if blend:
        if not context or blend["projection"] != "factory-observation-v1":
            raise HTTPException(422, "检查点观测约束版本无效")
        state_layers = {
            k: (np.array(v["w"]), np.array(v["b"]))
            for k, v in blend["state_layers"].items()
        }
        alpha = np.array(blend["weights"])
        required = {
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
        absent = [field for field, slot in required.items() if raw[slot] < 0.5]

    def delta(params, pair, act):
        def dense(k, v):
            return params[k][0] @ v + params[k][1]

        z = np.tanh(dense("encoder", pair))
        ac = np.tanh(dense("action", 2 * act - 1))
        return dense("head", np.tanh(z + dense("transition", np.r_[z, ac])))

    def roll(seq):
        hist = (h - mean) / std
        now = (x - mean) / std
        states = []
        delivered = 0.0
        for i, act in enumerate(seq):
            limit = req.limits[i] if req.limits is not None else None
            if limit and limit.settled:
                pred = (states[-1] if states else x).copy()
                pred[8:11] = 0
                states.append(pred)
                hist, now = now, (pred - mean) / std
                continue
            pair = np.r_[hist, now]
            change = delta(layers, pair, act)
            if blend:
                state = delta(state_layers, pair, act)
                change = state + alpha * (change - state)
            pred = (now + change) * std + mean
            if blend:
                pred[:19] = np.maximum(0, pred[:19])
                pred[21:] = np.maximum(0, pred[21:])
                pred[[13, 14, 18]] = np.minimum(1, pred[[13, 14, 18]])
                pred[absent] = 0
                pred[15:18] = now[15:18] * std[15:18] + mean[15:18]
                if w["features"] == 26:
                    outstanding = max(0, now[25] * std[25] + mean[25])
                    pred[8] = min(pred[8], outstanding)
                    pred[25] = outstanding - pred[8]
                    pred[0] = min(pred[0], pred[25])
                    pred[24] = min(pred[24], pred[0])
            if limit:
                pred[8] = min(max(0, pred[8]), max(0, limit.deliverable - delivered))
                if limit.available <= delivered:
                    pred[10] = 0
                remaining = max(0, limit.available - delivered - pred[8])
                pred[0] = min(max(0, pred[0]), remaining)
                if remaining == 0:
                    pred[21] = 0
                empty_trays = limit.pallets
                if w["features"] == 26:
                    pred[25] = max(0, now[25] * std[25] + mean[25] - pred[8])
                    pred[24] = min(pred[24], pred[0])
                    current = states[-1] if states else x
                    returning = min(empty_trays, max(0, pred[23]))
                    if limit.available == 0:
                        returning = min(returning, current[23])
                    at_source = empty_trays - returning
                    pred[22] = max(0, at_source - pred[0], min(at_source, pred[22]))
                    pred[23] = returning
                    empty_trays = returning
                occupied = np.maximum(0, pred[1:8])
                total = occupied.sum()
                capacity = pred[0] + empty_trays
                pred[1:8] = occupied * (capacity / total if total > capacity else 1)
            delivered += pred[8]
            states.append(pred)
            hist, now = now, (pred - mean) / std
        return np.array(states)

    if req.plan:
        rng = np.random.default_rng(req.seed)
        mu = np.full(a.shape, 0.5)
        sigma = np.full(a.shape, 0.33)
        high = -np.inf
        for k in range(4):
            pop = np.clip(rng.normal(mu, sigma, size=(36, *a.shape)), 0, 1)
            scores = []
            for cand in pop:
                v = roll(cand)
                score = np.sum(
                    (v[:, 8] - 2.4 * v[:, 9] - 0.028 * v[:, 0] - 0.25 * v[:, 10])
                    * 0.96 ** np.arange(len(cand))
                )
                scores.append(score)
                if score > high:
                    high = score
                    a = cand.copy()
            elite = pop[np.argsort(scores)[-7:]]
            mu = 0.8 * elite.mean(0) + 0.2 * mu
            sigma = np.maximum(0.055, 0.8 * elite.std(0) + 0.2 * sigma)
    obs = roll(a)
    return {
        "model": req.run,
        "pred": obs.tolist(),
        "actions": a.tolist(),
        "applied_limits": req.limits is not None,
        "uncertainty": w["uncertainty"],
        "latency_ms": (time.perf_counter() - t) * 1000,
    }


@app.get("/v1/models/{run}", dependencies=[Depends(authenticate)])
def model(run: str):
    directory = RUNS / name(run)
    if not (directory / "metrics.json").exists():
        raise HTTPException(404, "检查点未完成")
    return {
        "weights": json.loads((directory / "weights.json").read_text()),
        "metrics": json.loads((directory / "metrics.json").read_text()),
    }
