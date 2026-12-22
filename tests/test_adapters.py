import unittest
from unittest.mock import patch
from importlib.util import find_spec
import numpy as np
from backend.runner import probe
from backend.engine import Config, execute


def evaluate(info, sample, operation="matmul", precision="float32"):
    cfg = Config(
        device="test",
        metrics=["accuracy", "performance"],
        dimensions=4,
        iterations=2,
        precision=precision,
        operation=operation,
    )
    return execute(
        dict(config=cfg.model_dump(), cases=[]), info, sample, lambda _: True
    )


class Adapters(unittest.TestCase):
    def test_bridge(self):
        def local(path, payload=None):
            if path == "/devices":
                return [
                    dict(
                        kind="fpga",
                        id="board0",
                        name="Test fixture",
                        runtime="fixture",
                        operations=["matmul"],
                        precisions=["float32"],
                    )
                ]
            self.assertEqual(path, "/execute")
            return dict(
                kind="fpga",
                id="board0",
                output=np.matmul(payload["A"], payload["B"]).tolist(),
            )

        with patch("backend.adapters.bridge", side_effect=local):
            info, sample = probe("fpga:board0")
            self.assertTrue(evaluate(info, sample)["tests"][0]["passed"])
            with self.assertRaises(ValueError):
                evaluate(info, sample, "relu")
            with patch(
                "backend.adapters.bridge",
                return_value=dict(kind="fpga", id="board0", output=[0]),
            ):
                with self.assertRaisesRegex(ValueError, "shape"):
                    evaluate(info, sample)

    @unittest.skipUnless(find_spec("openvino"), "Optional OpenVINO runtime")
    def test_openvino_cpu(self):
        info, sample = probe("openvino:CPU")
        for op in info["operations"]:
            result = evaluate(info, sample, op)
            self.assertTrue(result["tests"][0]["passed"], result)
