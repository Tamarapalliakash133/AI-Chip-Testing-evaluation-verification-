"""Outbound-only single-device worker. One enrollment token per process."""

import getpass
import multiprocessing as mp
import os
import platform
import sys
import time
from urllib.parse import urlparse

import httpx
import numpy as np
import psutil

from .engine import execute


def probe(target):
    kind, _, index = target.partition(":")
    if kind not in ("cpu", "cuda"):
        from .adapters import profile

        return profile(target)
    if kind == "cpu":

        def sample():
            temps = getattr(psutil, "sensors_temperatures", lambda: {})()
            values = [
                t.current
                for k in ("coretemp", "k10temp", "cpu_thermal")
                for t in temps.get(k, [])
                if t.current is not None
            ]
            return dict(
                temperature=max(values, default=None),
                power=None,
                utilization=psutil.cpu_percent(),
                memory_mb=psutil.virtual_memory().used / 2**20,
            )

        freq = psutil.cpu_freq()
        name = platform.processor() or platform.machine()
        return dict(
            kind=kind,
            target="cpu",
            name=name,
            architecture=platform.machine(),
            cores=psutil.cpu_count(logical=False),
            memory_mb=psutil.virtual_memory().total // 2**20,
            clock_mhz=freq.max if freq else None,
            runtime="NumPy " + np.__version__,
            precisions=["float64", "float32", "float16", "int8"],
        ), sample
    import torch

    if not torch.cuda.is_available():
        raise RuntimeError("No CUDA/ROCm device")
    ordinal = int(index or 0)
    torch.cuda.set_device(ordinal)
    prop = torch.cuda.get_device_properties(ordinal)
    nv = None
    driver = None
    if not torch.version.hip:
        try:
            import pynvml as nv

            nv.nvmlInit()
            h = nv.nvmlDeviceGetHandleByUUID(
                "GPU-" + str(prop.uuid).removeprefix("GPU-")
            )
            driver = nv.nvmlSystemGetDriverVersion()
        except Exception:
            nv = None

    def sample():
        out = dict(temperature=None, power=None, utilization=None, memory_mb=None)
        if nv:
            for k, read in dict(
                temperature=lambda: nv.nvmlDeviceGetTemperature(h, 0),
                power=lambda: nv.nvmlDeviceGetPowerUsage(h) / 1000,
                utilization=lambda: nv.nvmlDeviceGetUtilizationRates(h).gpu,
                memory_mb=lambda: nv.nvmlDeviceGetMemoryInfo(h).used / 2**20,
            ).items():
                try:
                    out[k] = read()
                except nv.NVMLError:
                    pass
        return out

    return dict(
        kind=kind,
        target=f"cuda:{ordinal}",
        name=prop.name,
        architecture=getattr(prop, "gcnArchName", f"SM {prop.major}.{prop.minor}"),
        memory_mb=prop.total_memory // 2**20,
        runtime="Torch "
        + str(torch.__version__)
        + " / "
        + str(torch.version.hip or torch.version.cuda),
        driver=driver,
        precisions=["float64", "float32", "float16"]
        + (["bfloat16"] if torch.cuda.is_bf16_supported() else []),
    ), sample


def child(job, kind, pipe):
    try:
        device, sample = probe(kind)
        device["temperature"] = sample()["temperature"]

        def publish(s):
            pipe.send({"sample": s})
            return pipe.recv()

        pipe.send({"result": execute(job, device, sample, publish)})
    except Exception as e:
        pipe.send({"error": type(e).__name__ + ": " + str(e)[:400]})


def run(job, kind, post, sample):
    ctx = mp.get_context("spawn")
    parent, other = ctx.Pipe()
    proc = ctx.Process(target=child, args=(job, kind, other))
    proc.start()
    other.close()
    stop = time.monotonic() + job["config"]["timeout"]
    result = {"error": "Worker stopped unexpectedly"}
    try:
        while proc.is_alive() or parent.poll():
            if time.monotonic() > stop:
                result = {"error": "Execution timeout"}
                break
            if (sample()["temperature"] or 0) >= job["config"]["temperature"]:
                result = {"error": "Thermal shutdown"}
                break
            if not parent.poll(0.25):
                continue
            try:
                msg = parent.recv()
            except EOFError:
                break
            if "sample" not in msg:
                result = msg
                break
            if not post("progress", dict(id=job["id"], **msg))["continue"]:
                return
            parent.send(True)
    finally:
        if proc.is_alive():
            proc.terminate()
        proc.join(3)
        if proc.is_alive():
            proc.kill()
            proc.join()
        parent.close()
    post("finish", dict(id=job["id"], **result))


def connect(url, kind, token, status=print):
    parsed = urlparse(url)
    if parsed.scheme != "https" and not (
        parsed.scheme == "http" and parsed.hostname in ("localhost", "127.0.0.1", "::1")
    ):
        raise ValueError("Remote servers require HTTPS")
    device, sample = probe(kind)
    status("Connecting to " + device["name"])
    with httpx.Client(
        base_url=url.rstrip("/") + "/api/runner/",
        headers={"Authorization": "Bearer " + token},
        timeout=10,
    ) as client:

        def post(action, data):
            return client.post(action, json=data).raise_for_status().json()

        while True:
            try:
                s = sample()
                job = post(
                    "claim",
                    dict(device, **{k: v for k, v in s.items() if k != "memory_mb"}),
                )
                status(
                    "Running evaluation" if job else "Online · ready for evaluations"
                )
                if job:
                    run(job, kind, post, sample)
                else:
                    time.sleep(3)
            except httpx.HTTPStatusError as e:
                if e.response.status_code in (401, 409, 422):
                    raise ValueError(
                        e.response.json().get("detail", "Enrollment rejected")
                    ) from e
                status(str(e))
                time.sleep(5)
            except httpx.TransportError as e:
                status("Disconnected · retrying: " + str(e))
                time.sleep(5)


if __name__ == "__main__":
    if sys.argv[1:] == ["--scan"]:
        from .adapters import discover

        devices, notes = discover()
        for d in devices:
            print(d["target"], d["name"], d["runtime"])
        for note in notes:
            print(note)
    elif len(sys.argv) == 3:
        connect(
            sys.argv[1],
            sys.argv[2],
            os.environ.pop("SILICA_TOKEN", None)
            or getpass.getpass("Enrollment key: ").strip(),
        )
    else:
        from .desktop import launch

        launch()
