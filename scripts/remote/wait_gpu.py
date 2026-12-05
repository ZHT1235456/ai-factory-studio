"""Use a free compute device and release it if a new external compute job appears."""

import argparse
import os
import signal
import subprocess
import time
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
    p.add_argument(
        "--gpu-index",
        type=int,
        help="restrict a single-card run to this nvidia-smi index",
    )
    p.add_argument(
        "--vehicle-width",
        type=int,
        help="train the EV assembly model at this latent width",
    )
    p.add_argument("--batch", type=int, help="EV assembly batch size")
    p.add_argument("--episodes", type=int, help="EV assembly episode limit")
    args = p.parse_args()
    if (
        args.gpu_index is not None or args.vehicle_width is not None
    ) and args.cards != 1:
        p.error("GPU pinning and EV training require --cards 1")
    if args.poll < 1 or args.cards < 1:
        p.error("poll interval and card count must be positive")
    if (args.out / "metrics.json").exists():
        print("Already complete")
        return
    previous = set()
    while True:
        cards, procs = inventory()
        current = {
            i
            for i, gpu, util in cards
            if not procs.get(gpu)
            and int(util) < 10
            and (args.gpu_index is None or int(i) == args.gpu_index)
        }
        ready = sorted(current & previous, key=int)[: args.cards]
        previous = current
        if len(ready) < args.cards:
            print("Waiting for idle compute devices", flush=True)
            time.sleep(args.poll)
            continue
        selected = [u for i in ready for index, u, _ in cards if index == i]
        env = {
            **os.environ,
            "CUDA_VISIBLE_DEVICES": ",".join(selected),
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
        if args.vehicle_width is not None:
            cmd += [
                "world_model/train_vehicles.py",
                args.dataset,
                str(args.out),
                "--latent",
                str(args.vehicle_width),
            ]
            if args.batch is not None:
                cmd += ["--batch", str(args.batch)]
            if args.episodes is not None:
                cmd += ["--episodes", str(args.episodes)]
        else:
            cmd += ["world_model/train.py", args.dataset, str(args.out), "--amp"]
        cmd += ["--device", "cuda", "--epochs", str(args.epochs), "--resume"]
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
                print("Releasing GPU", ready, "for another compute process", flush=True)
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
