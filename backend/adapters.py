"""Target-side discovery. Only local operators choose drivers, models and endpoints."""

import os
from importlib.util import find_spec
from pathlib import Path
import httpx
import numpy as np

GRAPH = ["matmul", "add", "relu", "softmax"]
KINDS = ("cpu", "cuda", "openvino", "tpu", "coral", "fpga", "custom")


def unsupported():
    return dict(temperature=None, power=None, utilization=None, memory_mb=None)


def bridge(path, payload=None):
    # Do not accept a host or URL from the control plane.
    port = int(os.environ.get("SILICA_BRIDGE_PORT", "8765"))
    with httpx.Client(
        base_url=f"http://127.0.0.1:{port}", trust_env=False, timeout=10
    ) as client:
        r = client.get(path) if payload is None else client.post(path, json=payload)
        return r.raise_for_status().json()


def discover():
    from .runner import probe

    devices, notes = [], []

    def add(target):
        try:
            info, _ = probe(target)
            devices.append(info)
        except Exception as exc:
            notes.append(f"{target}: {exc}")

    add("cpu")
    for module, title in [
        ("torch", "NVIDIA / AMD · PyTorch CUDA or ROCm"),
        ("openvino", "Intel GPU / NPU · OpenVINO"),
        ("jax", "Cloud TPU · JAX with libtpu"),
        ("pycoral", "Coral · PyCoral and Edge TPU runtime"),
    ]:
        if not find_spec(module):
            notes.append(title + " not installed")
            continue
        try:
            if module == "torch":
                import torch

                ids = [f"cuda:{i}" for i in range(torch.cuda.device_count())]
            elif module == "openvino":
                import openvino as ov

                ids = [
                    "openvino:" + d
                    for d in ov.Core().available_devices
                    if d.split(".")[0] in ("GPU", "NPU", "CPU")
                ]
            elif module == "jax":
                import jax

                ids = [
                    f"tpu:{i}" for i, _ in enumerate(jax.local_devices(backend="tpu"))
                ]
            else:
                from pycoral.utils.edgetpu import list_edge_tpus

                ids = [f"coral:{i}" for i, _ in enumerate(list_edge_tpus())]
            if not ids:
                notes.append(title + ": no compatible devices")
            for target in ids:
                add(target)
        except Exception as exc:
            notes.append(f"{title}: {exc}")
    try:
        for item in bridge("/devices"):
            if item["kind"] in ("custom", "fpga"):
                add(item["kind"] + ":" + item["id"])
    except Exception:
        notes.append("FPGA / custom: local vendor bridge not found")
    return devices, notes


def coral_model(index):
    from pycoral.utils.edgetpu import make_interpreter

    model = os.getenv("SILICA_CORAL_MODEL")
    if not model or not Path(model).is_file():
        raise ValueError(
            "Detected Edge TPU; set SILICA_CORAL_MODEL to a compiled INT8 ReLU model"
        )
    if b"edgetpu-custom-op" not in Path(model).read_bytes():
        raise ValueError("An Edge TPU compiled model is required")
    interpreter = make_interpreter(model, device=":" + str(index))
    interpreter.allocate_tensors()
    inputs, outputs = interpreter.get_input_details(), interpreter.get_output_details()
    if len(inputs) != 1 or len(outputs) != 1:
        raise ValueError("Expected one input and output")
    shape = tuple(map(int, inputs[0]["shape"]))
    if (
        len(shape) != 3
        or shape[0] != 1
        or shape[1] != shape[2]
        or not 2 <= shape[1] <= 2048
    ):
        raise ValueError("Expected a [1,N,N] model")
    for t in (inputs[0], outputs[0]):
        if (
            tuple(t["shape"]) != shape
            or t["dtype"] != np.int8
            or t["quantization"] != (1.0, 0)
        ):
            raise ValueError("Expected matching signed INT8 tensors, scale 1, offset 0")
    return interpreter, inputs[0]["index"], outputs[0]["index"], shape


def profile(target):
    kind, _, idx = target.partition(":")
    info = dict(kind=kind, target=target, operations=GRAPH, precisions=["float32"])
    if kind == "openvino":
        import openvino as ov

        core = ov.Core()
        if idx not in core.available_devices or idx.split(".")[0] not in (
            "CPU",
            "NPU",
            "GPU",
        ):
            raise ValueError("Select a physical OpenVINO device")
        info.update(
            name=core.get_property(idx, "FULL_DEVICE_NAME"),
            architecture=idx,
            runtime="OpenVINO " + ov.__version__,
            precisions=["float32", "float16"],
        )
    elif kind == "tpu":
        import jax

        dev = jax.local_devices(backend="tpu")[int(idx)]
        info.update(
            name=str(dev),
            architecture=dev.device_kind,
            runtime="JAX " + jax.__version__,
        )
    elif kind == "coral":
        from pycoral.utils.edgetpu import list_edge_tpus

        item = list_edge_tpus()[int(idx)]
        model, _, _, shape = coral_model(int(idx))
        info.update(
            name="Coral Edge TPU " + item["path"],
            architecture=item["type"],
            runtime="PyCoral",
            operations=["relu"],
            precisions=["int8"],
            fixed_size=shape[1],
        )
        del model
    elif kind in ("custom", "fpga"):
        if not idx or not idx.replace("-", "").replace("_", "").isalnum():
            raise ValueError("Invalid bridge device ID")
        item = next(
            d for d in bridge("/devices") if d["kind"] == kind and d["id"] == idx
        )
        ops = [o for o in GRAPH if o in item["operations"]]
        types = [
            p for p in ("float32", "float16", "float64") if p in item["precisions"]
        ]
        if not ops or not types:
            raise ValueError("No compatible operations or precisions")
        info.update(
            name=str(item["name"]),
            runtime=str(item["runtime"]),
            operations=ops,
            precisions=types,
            max_size=128,
        )

        def sample():
            s = bridge("/telemetry", {"id": idx, "kind": kind})
            return {k: s.get(k) for k in unsupported()}

        return info, sample if item.get("telemetry") else unsupported
    else:
        raise ValueError("Unknown adapter")
    return info, unsupported


def prepare(device, op, a, b):
    """Compile once per input shape. Each invocation returns a synchronized host tensor."""
    kind, idx = device["target"].split(":", 1)
    if kind == "openvino":
        import openvino as ov
        from openvino import opset13 as ops

        left, right = [ops.parameter(list(t.shape), t.dtype.type) for t in (a, b)]
        out = {
            "matmul": lambda: ops.matmul(left, right, False, False),
            "add": lambda: ops.add(left, right),
            "relu": lambda: ops.relu(left),
            "softmax": lambda: ops.softmax(left, -1),
        }[op]()
        binary = op in ("matmul", "add")
        options = (
            {"INFERENCE_PRECISION_HINT": "f32"}
            if idx == "CPU" and a.dtype == np.float32
            else {}
        )
        compiled = ov.Core().compile_model(
            ov.Model([out], [left, right] if binary else [left]), idx, options
        )
        return lambda: compiled([a, b] if binary else [a])[0]
    if kind == "tpu":
        import jax
        import jax.numpy as jnp

        dev = jax.local_devices(backend="tpu")[int(idx)]
        x, y = jax.device_put((a, b), dev)
        fn = (
            jax.jit(
                {
                    "matmul": jnp.matmul,
                    "add": jnp.add,
                    "relu": lambda u, v: jax.nn.relu(u),
                    "softmax": lambda u, v: jax.nn.softmax(u, axis=-1),
                }[op]
            )
            .lower(x, y)
            .compile()
        )
        return lambda: np.asarray(fn(x, y).block_until_ready())
    if kind == "coral":
        model, i, o, shape = coral_model(int(idx))

        def infer():
            model.set_tensor(i, a.reshape(shape))
            model.invoke()
            return model.get_tensor(o).reshape(a.shape)

        return infer
    if kind not in ("custom", "fpga"):
        raise ValueError("Unsupported adapter")
    payload = dict(
        kind=kind, id=idx, operation=op, dtype=str(a.dtype), A=a.tolist(), B=b.tolist()
    )

    def invoke():
        reply = bridge("/execute", payload)
        if reply.get("id") != idx or reply.get("kind") != kind:
            raise ValueError("Bridge returned a different target")
        return np.asarray(reply["output"], dtype=a.dtype)

    return invoke
