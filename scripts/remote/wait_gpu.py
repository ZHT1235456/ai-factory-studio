"""Use a free compute device and release it if a new external compute job appears."""

import argparse, os, signal, subprocess, time
from pathlib import Path


def query(*args):
    return subprocess.check_output(
        ["nvidia-smi", *args, "--format=csv,noheader,nounits"], text=True, timeout=5
    ).splitlines()


def inventory():
    cards = [s.split(", ") for s in query("--query-gpu=index,uuid,utilization.gpu")]
    processes = {}
    for row in query("--query-compute-apps=gpu_uuid,pid"):
        gpu, pid = row.split(", ")
        processes.setdefault(gpu, set()).add(int(pid))
    return cards, processes


def main():
    p = argparse.ArgumentParser()
    p.add_argument("python")
    p.add_argument("dataset")
    p.add_argument("out", type=Path)
    p.add_argument("--epochs", type=int, default=50)
    p.add_argument("--poll", type=int, default=30)
    p.add_argument("--cards", type=int, default=1)
    args = p.parse_args()
    if (args.out / "metrics.json").exists():
        print("Already complete")
        return
    previous = set()
    while True:
        cards, procs = inventory()
        current = {i for i, gpu, util in cards if not procs.get(gpu) and int(util) < 10}
        ready = sorted(current & previous, key=int)[: args.cards]
        previous = current
        if len(ready) < args.cards:
            print("Waiting for idle compute devices", flush=True)
            time.sleep(args.poll)
            continue
        selected = {u for i, u, _ in cards if i in ready}
        env = {
            **os.environ,
            "CUDA_VISIBLE_DEVICES": ",".join(ready),
            "OMP_NUM_THREADS": "2",
        }
        cmd = [args.python]
        if args.cards > 1:
            cmd += [
                "-m",
                "torch.distributed.run",
                "--standalone",
                "--nproc_per_node",
                str(args.cards),
            ]
        cmd += [
            "world_model/train.py",
            args.dataset,
            str(args.out),
            "--device",
            "cuda",
            "--amp",
            "--epochs",
            str(args.epochs),
            "--resume",
        ]
        proc = subprocess.Popen(cmd, env=env, start_new_session=True)
        yielded = False
        print("Acquired GPU", ready, flush=True)
        while proc.poll() is None:
            time.sleep(min(args.poll, 4))
            _, used = inventory()
            foreign = []
            for gpu in selected:
                for pid in used.get(gpu, []):
                    try:
                        if os.getpgid(pid) != proc.pid:
                            foreign.append(pid)
                    except ProcessLookupError:
                        pass
            if foreign and proc.poll() is None:
                os.killpg(proc.pid, signal.SIGTERM)
                proc.wait()
                yielded = True
                previous = set()
                break
        if yielded:
            continue
        if proc.returncode:
            raise SystemExit(proc.returncode)
        print("Completed", args.out, flush=True)
        return


if __name__ == "__main__":
    main()
