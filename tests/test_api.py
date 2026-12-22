import os
import tempfile
import unittest
from unittest.mock import patch

from fastapi.testclient import TestClient

temp = tempfile.TemporaryDirectory()
os.environ["SILICA_DATABASE"] = temp.name + "/test.db"
from backend.main import app, engine


def tearDownModule():
    engine.dispose()
    temp.cleanup()


from backend.engine import OPS, Config, execute
from backend.runner import probe, run


class Integration(unittest.TestCase):
    @patch.dict(os.environ, SILICA_AUTH="0")
    def test_usb_board(self):
        client = TestClient(app, headers={"x-silica": "1"})
        project = client.get("/api/state").json()["project"]
        enrollment = client.post(f"/api/{project}/enroll", json={}).json()
        client.headers["Authorization"] = "Bearer " + enrollment["token"]
        profile = dict(
            kind="serial", name="Fixture", precisions=["float32"], target="usb-serial"
        )
        self.assertEqual(
            client.post("/api/runner/claim", json=profile).status_code, 200
        )
        cfg = dict(device=enrollment["id"], metrics=["accuracy"], dimensions=3)
        self.assertEqual(client.post(f"/api/{project}/jobs", json=cfg).status_code, 422)
        cfg["dimensions"] = 2
        job = client.post(f"/api/{project}/jobs", json=cfg).json()
        claimed = client.post("/api/runner/claim", json=profile).json()
        self.assertEqual(claimed["id"], job["id"])
        self.assertEqual(len(claimed["cases"][0]["expected_output"]), 2)
        client.post("/api/revoke/" + enrollment["id"], json={})
        self.assertEqual(
            client.post("/api/runner/claim", json=profile).status_code, 401
        )

    @patch.dict(os.environ, SILICA_AUTH="0")
    def test_guest(self):
        import io, zipfile

        client = TestClient(app, headers={"x-silica": "1"})
        archive = zipfile.ZipFile(io.BytesIO(client.get("/api/runner.zip").content))
        self.assertIn("backend/desktop.py", archive.namelist())
        self.assertNotIn(".env", archive.namelist())
        self.assertIsNone(archive.testzip())
        state = client.get("/api/state").json()
        self.assertIsNone(state["email"])
        self.assertTrue(state["project"])
        self.assertEqual(
            client.post("/api/projects", json={"name": "Guest"}).status_code, 200
        )
        self.assertEqual(client.post("/api/runner/claim", json={}).status_code, 401)
        self.assertEqual(client.post("/api/auth/register", json={}).status_code, 403)
        for kind in ("openvino", "cuda", "coral", "tpu", "fpga", "custom"):
            token = client.post("/api/" + state["project"] + "/enroll", json={}).json()[
                "token"
            ]
            headers = {"Authorization": "Bearer " + token}
            info = dict(
                kind=kind,
                target=kind + ":0",
                name="fixture",
                operations=["relu"],
                precisions=["float32"],
            )
            self.assertEqual(
                client.post(
                    "/api/runner/claim", json=info, headers=headers
                ).status_code,
                200,
            )
            info["target"] = kind + ":1"
            self.assertEqual(
                client.post(
                    "/api/runner/claim", json=info, headers=headers
                ).status_code,
                409,
            )

    @patch.dict(os.environ, SILICA_AUTH="1")
    def test_workflow(self):
        c = TestClient(app, headers={"x-silica": "1"})

        def post(path, data={}):
            r = c.post("/api/" + path, json=data)
            self.assertEqual(r.status_code, 200, r.text)
            return r.json()

        self.assertEqual(c.get("/api/state").status_code, 401)
        post("auth/register", dict(email="a@test", password="testing12345"))
        p = post("projects", dict(name="QA"))["id"]
        c.headers["authorization"] = "Bearer " + post(p + "/enroll")["token"]
        device, sample = probe("cpu")
        post("runner/claim", device)
        d = c.get("/api/state?project=" + p).json()["devices"][0]["id"]
        cfg = dict(
            device=d,
            metrics=["performance", "accuracy", "telemetry"],
            dimensions=16,
            iterations=2,
        )
        j = post(p + "/jobs", cfg)
        post("cancel/" + j["id"])
        self.assertEqual(post("runner/claim", device), {})
        self.assertEqual(c.get("/api/job/" + j["id"]).json()["state"], "cancelled")
        j = post(p + "/jobs", cfg)
        job = post("runner/claim", device)
        run(job, "cpu", lambda a, b: post("runner/" + a, b), sample)
        result = c.get("/api/job/" + j["id"]).json()
        self.assertEqual(result["state"], "passed", result)
        with c.websocket_connect("/api/live/" + j["id"]) as ws:
            self.assertEqual(ws.receive_json()["state"], "passed")
        self.assertIn("tolerances", result["analysis"][0])
        self.assertEqual(c.get("/api/report/" + j["id"] + "/pdf").status_code, 403)
        for fmt in ("json", "csv"):
            self.assertEqual(
                c.get("/api/report/" + j["id"] + "/" + fmt).status_code, 200
            )
        ds = post(
            p + "/datasets",
            dict(
                name="bad",
                format="json",
                raw='{"test_id":"a","operation":"matmul","inputs":{"A":[[1,2],[3,4]],"B":[[1,2],[3,4]]},"expected_output":[[0,0],[0,0]]}',
            ),
        )
        j = post(p + "/jobs", dict(cfg, dataset=ds["id"]))
        run(
            post("runner/claim", device),
            "cpu",
            lambda a, b: post("runner/" + a, b),
            sample,
        )
        self.assertEqual(c.get("/api/job/" + j["id"]).json()["state"], "failed")
        post("auth/register", dict(email="b@test", password="testing12345"))
        self.assertEqual(c.get("/api/job/" + j["id"]).status_code, 404)

    @patch.dict(
        os.environ, SILICA_AUTH="1", STRIPE_SECRET_KEY="", STRIPE_WEBHOOK_SECRET=""
    )
    def test_limits(self):
        client = TestClient(app, headers={"x-silica": "1"})
        creds = {"email": "limits@test", "password": "testPassword99"}
        self.assertEqual(client.post("/api/auth/register", json=creds).status_code, 200)
        self.assertEqual(
            client.post("/api/billing/checkout", json={"plan": "Business"}).status_code,
            503,
        )
        self.assertEqual(
            client.post("/api/projects", json={"name": "two"}).status_code, 200
        )
        self.assertEqual(
            client.post("/api/projects", json={"name": "three"}).status_code, 403
        )
        self.assertEqual(client.post("/api/team/invite", json={}).status_code, 403)
        client.post("/api/auth/logout", json={})
        self.assertEqual(client.get("/api/state").status_code, 401)
        self.assertEqual(client.post("/api/auth/login", json=creds).status_code, 200)

    @patch.dict(
        os.environ,
        SILICA_AUTH="1",
        STRIPE_SECRET_KEY="fake",
        STRIPE_WEBHOOK_SECRET="test-secret",
    )
    def test_stripe(self):
        import time, json, hashlib, hmac
        from backend import billing

        client = TestClient(app, headers={"x-silica": "1"})
        client.post(
            "/api/auth/register",
            json={"email": "buyer@test", "password": "testPassword99"},
        )
        subscriptions = []
        price = dict(
            id="price_test",
            lookup_key=billing.lookup("Business"),
            unit_amount=29900,
            currency="usd",
            recurring={"interval": "month"},
        )

        def stripe(path, data=None, key=None):
            if path == "customers":
                return {"id": "cus_test"}
            if path.startswith("prices?"):
                return {"data": [price]}
            if path.startswith("subscriptions?"):
                return {"data": subscriptions}
            if path == "checkout/sessions":
                self.assertEqual(data["line_items[0][price]"], price["id"])
                self.assertEqual(data["customer"], "cus_test")
                return dict(
                    id="cs_test",
                    url="https://checkout.stripe.com/test",
                    expires_at=time.time() + 900,
                )
            if path == "billing_portal/sessions":
                return {"url": "https://billing.stripe.com/test"}
            self.fail(path)

        def event(id):
            body = json.dumps(
                {
                    "id": id,
                    "type": "customer.subscription.updated",
                    "data": {"object": {"customer": "cus_test"}},
                }
            ).encode()
            t = str(int(time.time()))
            sig = hmac.new(
                b"test-secret", t.encode() + b"." + body, hashlib.sha256
            ).hexdigest()
            return client.post(
                "/api/billing/webhook",
                content=body,
                headers={"stripe-signature": f"t={t},v1={sig}"},
            )

        with patch.object(billing, "stripe", side_effect=stripe):
            self.assertEqual(
                client.post(
                    "/api/billing/checkout", json={"plan": "Enterprise"}
                ).status_code,
                422,
            )
            self.assertEqual(
                client.post(
                    "/api/billing/checkout", json={"plan": "Business", "amount": 1}
                ).status_code,
                200,
            )
            self.assertEqual(
                client.post("/api/billing/webhook", json={}).status_code, 400
            )
            self.assertEqual(client.get("/api/state").json()["plan"], "Free")
            subscriptions.append(
                dict(
                    id="sub_test",
                    status="active",
                    items={
                        "data": [
                            {"price": price, "current_period_end": time.time() + 86400}
                        ]
                    },
                )
            )
            self.assertEqual(event("evt_1").status_code, 200)
            self.assertEqual(client.get("/api/state").json()["plan"], "Business")
            self.assertEqual(
                client.post("/api/billing/portal", json={}).status_code, 200
            )
            ci = client.post("/api/team/automation", json={}).json()["token"]
            robot = TestClient(app, headers={"Authorization": "Bearer " + ci})
            self.assertEqual(robot.get("/api/state").status_code, 200)
            self.assertEqual(
                robot.post("/api/billing/portal", json={}).status_code, 403
            )
            code = client.post("/api/team/invite", json={}).json()["invite"]
            second = TestClient(app, headers={"x-silica": "1"})
            self.assertEqual(
                second.post(
                    "/api/auth/register",
                    json=dict(
                        email="member@test", password="testPassword99", invite=code
                    ),
                ).status_code,
                200,
            )
            self.assertEqual(second.get("/api/state").json()["plan"], "Business")
            self.assertEqual(
                second.post("/api/billing/portal", json={}).status_code, 403
            )
            subscriptions.clear()
            self.assertEqual(event("evt_1").status_code, 200)
            self.assertEqual(client.get("/api/state").json()["plan"], "Business")
            self.assertEqual(event("evt_2").status_code, 200)
            self.assertEqual(client.get("/api/state").json()["plan"], "Free")
            self.assertEqual(second.get("/api/state").status_code, 401)
            self.assertEqual(robot.get("/api/state").status_code, 403)

    def test_operations(self):
        device, sample = probe("cpu")
        for op in OPS:
            if op == "stress":
                continue
            c = Config(
                device="cpu",
                metrics=["accuracy"],
                dimensions=4,
                operation=op,
                iterations=1,
                precision="float16" if op == "mixed_precision" else "float64",
            )
            r = execute(
                dict(config=c.model_dump(), cases=[]), device, sample, lambda s: True
            )
            self.assertEqual(len(r["tests"]), 1)
