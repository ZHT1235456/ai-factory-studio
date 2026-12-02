"""Gymnasium-style bridge to the exact desktop simulation rules."""

from pathlib import Path
import subprocess
import json


class FactoryEnv:
    def __init__(self, executable="node", core=None):
        core = (
            core
            or Path(__file__).resolve().parents[1] / "dist-headless" / "factory.cjs"
        )
        self.proc = subprocess.Popen(
            [executable, str(core), "env"],
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            text=True,
            encoding="utf-8",
        )

    def call(self, op, **kw):
        self.proc.stdin.write(json.dumps(dict(op=op, **kw)) + "\n")
        self.proc.stdin.flush()
        msg = json.loads(self.proc.stdout.readline())
        if "error" in msg:
            raise ValueError(msg["error"])
        return msg["result"]

    def reset(self, seed=609, project=None):
        return self.call("reset", seed=seed, project=project)

    def step(self, action):
        return self.call("step", action=action)

    def get_state(self):
        return self.call("get_state")

    def set_state(self, state):
        return self.call("set_state", state=state)

    def render(self):
        return self.call("render")

    def close(self):
        self.proc.stdin.close()
        self.proc.wait(timeout=5)

    def __enter__(self):
        return self

    def __exit__(self, *args):
        self.close()
