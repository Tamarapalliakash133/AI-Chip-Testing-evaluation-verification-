"""Curated numeric operations shared by the reference builder and runner."""

import time
from typing import Literal

import numpy as np
from pydantic import BaseModel, ConfigDict, Field

OPS = [
    "matmul",
    "add",
    "softmax",
    "relu",
    "rms_norm",
    "layer_norm",
    "attention",
    "convolution",
    "copy",
    "stress",
    "transfer",
    "mixed_precision",
    "cnn",
    "transformer",
]


class Config(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)
    device: str
    dataset: str = ""
    operation: str = "matmul"
    precision: Literal["float64", "float32", "float16", "bfloat16", "int8"] = "float32"
    dimensions: int = Field(128, ge=2, le=2048)
    batch: int = Field(1, ge=1, le=32)
    iterations: int = Field(20, ge=1, le=10000)
    warmup: int = Field(2, ge=0, le=50)
    seed: int = Field(42, ge=0, le=2**32 - 1)
    timeout: int = Field(120, ge=1, le=3600)
    temperature: int = Field(85, ge=40, le=95)
    memory_mb: int = Field(512, ge=16, le=4096)
    atol: float = Field(1e-5, ge=0)
    rtol: float = Field(1e-4, ge=0)
    metrics: list[Literal["accuracy", "performance", "telemetry"]] = Field(
        min_length=1, max_length=3
    )


def operate(op, a, b, x):
    def soft(t):
        z = x.exp(
            t - t.amax(dim=-1, keepdim=True)
            if x is not np
            else t - t.max(axis=-1, keepdims=True)
        )
        return z / z.sum(-1, keepdims=True) if x is np else z / z.sum(-1, keepdim=True)

    def mean(t):
        return t.mean(-1, keepdims=True) if x is np else t.mean(-1, keepdim=True)

    if op in ("matmul", "stress"):
        return a @ b
    if op == "mixed_precision":
        return (
            a.astype(np.float32) @ b.astype(np.float32)
            if x is np and a.dtype != np.float64
            else (a @ b if x is np else a.float() @ b.float())
        )
    if op == "add":
        return a + b
    if op == "relu":
        return a.clip(0, None)
    if op == "softmax":
        return soft(a)
    if op in ("layer_norm", "rms_norm"):
        z = a - mean(a) if op == "layer_norm" else a
        return z / x.sqrt(mean(z * z) + 1e-5)
    if op in ("attention", "transformer"):
        z = soft((a @ b.swapaxes(-2, -1)) / a.shape[-1] ** 0.5) @ b
        return (
            z
            if op == "attention"
            else operate("layer_norm", a + (z @ b).clip(0, None), b, x)
        )
    if op in ("convolution", "cnn"):
        z = sum(
            x.roll(a, (i, j), (-2, -1)) * b[..., i : i + 1, j : j + 1]
            for i in range(2)
            for j in range(2)
        )
        return z if op == "convolution" else mean(z.clip(0, None))
    if op == "copy":
        return a.copy() if x is np else a.clone()
    if op == "transfer":
        return a.copy() if x is np else a.cpu().to(a.device)
    raise ValueError("Unsupported operation")


def golden(v):
    op = v["operation"]
    a, b = [np.asarray(v["inputs"][k], dtype=float) for k in "AB"]
    if (
        op not in OPS
        or a.ndim != 2
        or a.shape != b.shape
        or not 2 <= a.shape[0] == a.shape[1] <= 256
    ):
        raise ValueError("Use matching square A and B matrices (2–256)")
    if not np.isfinite([a, b]).all():
        raise ValueError("Nonfinite inputs")
    expected = (
        np.asarray(v["expected_output"], float)
        if "expected_output" in v
        else operate(op, a, b, np)
    )
    if (
        expected.shape != ((len(a), 1) if op == "cnn" else a.shape)
        or not np.isfinite(expected).all()
    ):
        raise ValueError("Invalid expected output")
    out = dict(
        test_id=str(v["test_id"])[:100],
        operation=op,
        inputs=dict(A=a.tolist(), B=b.tolist()),
        expected_output=expected.tolist(),
    )
    for k in ("atol", "rtol"):
        if k in v:
            t = float(v[k])
            if not 0 <= t <= 1e10:
                raise ValueError("Invalid tolerance")
            out[k] = t
    if "dtype" in v:
        out["dtype"] = v["dtype"]
    return out


def validate(c, cases, device):
    if c.operation not in OPS or c.precision not in device["precisions"]:
        raise ValueError("Unsupported configuration")
    if cases and c.batch != 1:
        raise ValueError("Datasets use batch 1")
    for v in cases or [{"operation": c.operation}]:
        if v["operation"] not in device.get("operations", OPS):
            raise ValueError("Operation not supported by this adapter")
        if v.get("dtype", c.precision) != c.precision:
            raise ValueError("Dataset dtype mismatch")
        if c.precision == "int8" and v["operation"] not in (
            "add",
            "relu",
            "copy",
            "transfer",
        ):
            raise ValueError("INT8 supports add, relu and copy/transfer")
        if v["operation"] == "mixed_precision" and c.precision not in (
            "float16",
            "bfloat16",
        ):
            raise ValueError("Mixed precision requires 16-bit inputs")
        if v["operation"] == "stress" and device.get("temperature") is None:
            raise ValueError("Stress requires a temperature sensor")
        n = len(v["inputs"]["A"]) if cases else c.dimensions
        if device.get("fixed_size") and (n != device["fixed_size"] or c.batch != 1):
            raise ValueError(
                f"Model requires dimensions {device['fixed_size']} and batch 1"
            )
        if n > device.get("max_size", 2048):
            raise ValueError("Dimensions exceed adapter limit")
        if n * n * c.batch * 160 > c.memory_mb * 1048576:
            raise ValueError("Working set exceeds memory budget")


def execute(job, device, sample, publish):
    c = Config(**job["config"])
    cases = job["cases"]
    validate(c, cases, device)
    gpu = device["kind"] == "cuda"
    x = np
    if gpu:
        import torch as x
    rng = np.random.default_rng(c.seed)
    times = []
    kernels = []
    tests = []
    data = []
    flops = 0
    moved = 0
    start = last = time.monotonic()
    count = len(cases) or 1

    def check(progress, force=False):
        nonlocal last
        t = time.monotonic()
        if t - start > c.timeout:
            raise TimeoutError("Execution deadline exceeded")
        if force or t - last >= 0.4:
            s = sample()
            temp = s.get("temperature")
            if temp is not None and temp >= c.temperature:
                raise RuntimeError("Thermal limit reached")
            if temp is None and any(
                v["operation"] == "stress"
                for v in cases or [{"operation": c.operation}]
            ):
                raise RuntimeError("Stress sensor unavailable")
            s.update(
                seconds=round(t - start, 3),
                progress=progress,
                latency=times[-1] if times else None,
                throughput=1000 * c.batch / times[-1] if times and times[-1] else None,
                passed=sum(v["passed"] for v in tests),
                failed=sum(not v["passed"] for v in tests),
            )
            data.append(s)
            if not publish(s):
                raise RuntimeError("Cancelled")
            last = time.monotonic()

    check(0, True)
    for idx, v in enumerate(cases or [{}]):
        op = v.get("operation", c.operation)
        if cases:
            a, b = [np.array(v["inputs"][k], float) for k in "AB"]
            ref = np.array(v["expected_output"])
        else:
            a, b = rng.uniform(-1, 1, (2, c.batch, c.dimensions, c.dimensions))
            if c.precision == "int8":
                a, b = np.rint(a * 10), np.rint(b * 10)
            ref = operate(op, a, b, np)
        n = a.shape[-1]
        if gpu:
            A, B = [
                x.as_tensor(t, device="cuda", dtype=getattr(x, c.precision))
                for t in (a, b)
            ]
            begin, end = (
                x.cuda.Event(enable_timing=True),
                x.cuda.Event(enable_timing=True),
            )
            x.cuda.synchronize()
        else:
            A, B = a.astype(c.precision), b.astype(c.precision)
        bad = 0
        absolute = relative = 0.0
        example = None
        nonfinite = False
        invoke = None
        if device["kind"] not in ("cpu", "cuda"):
            from .adapters import prepare

            invoke = prepare(device, op, A, B)
        for i in range(-c.warmup, c.iterations):
            check(int(100 * (idx + max(i, 0) / c.iterations) / count))
            tick = time.perf_counter_ns()
            if gpu:
                begin.record()
            result = invoke() if invoke else operate(op, A, B, x)
            if gpu:
                end.record()
                x.cuda.synchronize()
            elapsed = (time.perf_counter_ns() - tick) / 1e6
            if i < 0:
                continue
            times.append(elapsed)
            if gpu:
                kernels.append(begin.elapsed_time(end))
            if op in ("matmul", "stress", "mixed_precision"):
                flops += 2 * c.batch * n**3
            if op in ("transfer", "copy"):
                moved += 2 * A.nbytes
            actual = result.double().cpu().numpy() if gpu else result.astype(float)
            if actual.shape != ref.shape:
                raise ValueError("Device returned a tensor with the wrong shape")
            finite = np.isfinite(actual).all()
            nonfinite |= not bool(finite)
            ok = finite and np.allclose(
                actual, ref, atol=v.get("atol", c.atol), rtol=v.get("rtol", c.rtol)
            )
            if finite:
                diff = abs(actual - ref)
                absolute = max(absolute, float(diff.max()))
                relative = max(
                    relative, float((diff / np.maximum(abs(ref), 1e-12)).max())
                )
            if example is None or (not ok and not bad):
                example = [str(float(y)) for y in actual.flat[:16]]
            bad += int(not ok)
        tests.append(
            dict(
                id=v.get("test_id", op),
                passed=not bad,
                failures=bad,
                nonfinite=nonfinite,
                max_abs=None if nonfinite else absolute,
                max_rel=None if nonfinite else relative,
                expected=ref.flatten()[:16].tolist(),
                actual=example,
            )
        )
    check(100, True)
    m = {}
    if "performance" in c.metrics:
        m.update({f"p{k}_ms": float(np.percentile(times, k)) for k in (50, 95, 99)})
        m.update(
            mean_ms=float(np.mean(times)),
            items_s=1000 * c.batch * len(times) / sum(times),
            gpu_stream_ms=float(np.mean(kernels)) if kernels else None,
            GFLOPS=flops / sum(times) / 1e6
            if flops
            and all(
                v["operation"] in ("matmul", "stress", "mixed_precision") for v in cases
            )
            else None,
            GB_s=moved / sum(times) / 1e6
            if moved and all(v["operation"] in ("transfer", "copy") for v in cases)
            else None,
        )
    if "accuracy" in c.metrics:
        m.update(
            pass_pct=100 * sum(t["passed"] for t in tests) / count,
            failure_pct=100 * sum(t["failures"] for t in tests) / len(times),
        )
    if "telemetry" in c.metrics:
        for key in ("temperature", "power", "memory_mb", "utilization"):
            vals = [s[key] for s in data if s.get(key) != None]
            m["peak_" + key] = max(vals, default=None)
            m["mean_" + key] = float(np.mean(vals)) if vals else None
        m["estimated_energy_J"] = (
            sum(
                (a["power"] + b["power"]) * (b["seconds"] - a["seconds"]) / 2
                for a, b in zip(data, data[1:])
            )
            if all(s.get("power") is not None for s in data)
            else None
        )
    notes = []
    if any(t["nonfinite"] for t in tests):
        notes.append(
            "Nonfinite outputs detected. Check input magnitude and repeat at higher precision."
        )
    elif any(t["failures"] for t in tests):
        notes.append(
            "Finite values exceeded the configured tolerances. Check the supplied reference and repeat at higher precision before changing thresholds."
        )
    else:
        notes.append("Every measured iteration met its numerical tolerances.")
    if len(times) >= 20 and not cases:
        window = len(times) // 4
        first = float(np.median(times[:window]))
        last = float(np.median(times[-window:]))
        if first and last > first * 1.1:
            notes.append(
                f"Median operation latency rose from {first:.5g} to {last:.5g} ms between the first and last quarters. Repeat with more warm-up; this alone does not establish throttling."
            )
    if (
        m.get("peak_temperature") is not None
        and m["peak_temperature"] >= c.temperature - 5
    ):
        notes.append(
            "Temperature came within 5 °C of the stop threshold. Check cooling before sustained workloads."
        )
    if m.get("mean_power") and m.get("items_s"):
        m["estimated_items_per_watt"] = m["items_s"] / m["mean_power"]
    return dict(
        metrics=m,
        tests=tests,
        latencies=times[:10000],
        duration_s=time.monotonic() - start,
        analysis=notes,
    )
