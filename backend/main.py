import asyncio
import base64
import csv
import hashlib
import io
import json
import os
import secrets
import time
from datetime import datetime, timezone
from dotenv import load_dotenv
from sqlalchemy import func
from . import billing
from pathlib import Path

import jwt
import numpy as np
import yaml
from fastapi import Depends, FastAPI, HTTPException, Request, Response, WebSocket
from fastapi.staticfiles import StaticFiles
from sqlalchemy import (
    JSON,
    Column,
    Float,
    String,
    create_engine,
    select,
    update,
)
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, declarative_base

from .engine import OPS, Config, golden, validate
from .adapters import KINDS

load_dotenv(Path(__file__).resolve().parents[1] / ".env")
url = os.getenv("SILICA_DATABASE", "silica.db")
engine = create_engine(url if "://" in url else "sqlite:///" + url)
Base = declarative_base()


class Record(Base):
    __tablename__ = "resources"
    id = Column(String, primary_key=True, default=lambda: secrets.token_hex(16))
    org = Column(String, nullable=False, index=True)
    project = Column(String, default="", index=True)
    kind = Column(String, index=True)
    key = Column(String, unique=True)
    state = Column(String, default="")
    stamp = Column(Float, default=time.time)
    body = Column(JSON, nullable=False)


Base.metadata.create_all(engine)
secret = os.getenv("SILICA_SECRET") or secrets.token_hex(48)
app = FastAPI(title="Silica • Hardware evaluations")
plans = billing.PLANS


def require(cond, msg="Not found", code=404):
    if not cond:
        raise HTTPException(code, msg)


def session():
    with Session(engine, expire_on_commit=False) as db:
        yield db


def digest(token):
    return hashlib.sha256(token.encode()).hexdigest()


def account(token, db):
    if os.getenv("SILICA_AUTH", "1") == "0":
        guest = db.get(Record, "local-guest")
        if guest is None:
            guest = Record(
                id="local-guest",
                org="local-guest",
                kind="guest",
                body={"email": None, "plan": "Free"},
            )
            db.add_all(
                [
                    guest,
                    Record(
                        org=guest.org, kind="project", body={"name": "First project"}
                    ),
                ]
            )
            try:
                db.commit()
            except IntegrityError:
                db.rollback()
                guest = db.get(Record, "local-guest")
                if guest is None:
                    raise
        return guest
    try:
        uid = jwt.decode(token, secret, algorithms=["HS256"])["sub"]
    except jwt.InvalidTokenError:
        raise HTTPException(401, "Sign in")
    u = db.get(Record, uid)
    require(u and u.kind == "user", "Sign in", 401)
    if u.body.get("owner"):
        owner = db.get(Record, u.body["owner"])
        require(
            owner and owner.org == u.org and tier(owner) in ("Business", "Enterprise"),
            "Sign in",
            401,
        )
        u.owner = owner
    return u


def tier(u):
    body = getattr(u, "owner", u).body
    if body.get("expires") and body["expires"] <= time.time():
        return "Free"
    return body["plan"]


def lock_owner(db, u):
    owner = getattr(u, "owner", u)
    # Serialize quota checks and billing changes for this organization.
    db.execute(update(Record).where(Record.id == owner.id).values(state=Record.state))
    db.refresh(owner)
    return owner


def usage(db, u):
    start = (
        datetime.now(timezone.utc)
        .replace(day=1, hour=0, minute=0, second=0, microsecond=0)
        .timestamp()
    )

    def count(kind, *filters):
        return db.scalar(
            select(func.count())
            .select_from(Record)
            .filter_by(org=u.org, kind=kind)
            .where(*filters)
        )

    return dict(
        devices=count("device", Record.state != "revoked"),
        projects=count("project"),
        datasets=count("dataset"),
        jobs=count("job", Record.stamp >= start),
        seats=count("user"),
    )


def quota(db, u, key):
    lock_owner(db, u)
    limit = plans[tier(u)][key]
    if u.kind != "guest" and limit is not None:
        require(
            usage(db, u)[key] < limit,
            f"{tier(u)} limit reached: {limit} {key}. See Pricing.",
            403,
        )


def cutoff(u):
    days = plans[tier(u)]["days"]
    return time.time() - 86400 * days if days else 0


def visible(db, u, id):
    j = find(db, u.org, "job", id)
    require(
        j.stamp >= cutoff(u) or j.state in ("queued", "running"),
        "Outside your plan history",
        403,
    )
    return j


def job_view(j, u):
    v = public(j)
    if tier(u) == "Free":
        if "metrics" in v:
            v["metrics"] = {
                k: x
                for k, x in v["metrics"].items()
                if k in ("mean_ms", "p50_ms", "items_s", "pass_pct", "failure_pct")
            }
        v.pop("latencies", None)
        v.pop("baseline", None)
    return v


def user(request: Request, db=Depends(session)):
    auth = request.headers.get("authorization", "")
    if auth.startswith("Bearer silica_ci_"):
        token = db.scalar(
            select(Record).filter_by(kind="automation", key=digest(auth[7:]))
        )
        require(
            token and token.stamp > time.time() - 90 * 86400,
            "Invalid automation token",
            401,
        )
        owner = find(db, token.org, "user", token.body["owner"])
        require(
            tier(owner) in ("Business", "Enterprise"),
            "Business subscription required",
            403,
        )
        route = request.scope["route"].path
        require(
            route
            in (
                "/api/state",
                "/api/{project}/jobs",
                "/api/job/{id}",
                "/api/cancel/{id}",
                "/api/report/{id}/{fmt}",
            ),
            "Token scope denied",
            403,
        )
        return owner
    if request.method != "GET":
        require(request.headers.get("x-silica") == "1", "Invalid request", 403)
    return account(request.cookies.get("session", ""), db)


def find(db, org, kind, id, project=None):
    r = db.get(Record, id)
    require(
        r
        and r.org == org
        and r.kind == kind
        and (project is None or r.project == project)
    )
    return r


def listing(db, org, kind, project=None):
    q = select(Record).filter_by(org=org, kind=kind)
    if project is not None:
        q = q.filter_by(project=project)
    return db.scalars(q.order_by(Record.stamp.desc()))


def public(r):
    return dict(**r.body, id=r.id, state=r.state, stamp=r.stamp)


def save(db, u, r):
    db.add(r)
    db.flush()
    db.add(
        Record(
            org=u.org,
            project=r.project,
            kind="audit",
            body=dict(actor=u.id, resource=r.id, action=r.kind + ":" + r.state),
        )
    )
    db.commit()
    return public(r)


@app.middleware("http")
async def limit(request: Request, call_next):
    if (
        request.method == "POST"
        and int(request.headers.get("content-length", 0)) > 8000000
    ):
        return Response("Payload too large", 413)
    return await call_next(request)


@app.post("/api/auth/{action}")
def auth(
    action: str, p: dict, response: Response, request: Request, db=Depends(session)
):
    require(os.getenv("SILICA_AUTH", "1") != "0", "Sign-in is disabled", 403)
    require(request.headers.get("x-silica") == "1", "Invalid request", 403)
    if action == "logout":
        response.delete_cookie("session")
        return {}
    email = str(p.get("email", "")).strip().lower()
    password = str(p.get("password", ""))
    require(
        "@" in email and len(email) < 255 and 10 <= len(password) <= 256,
        "Enter an email and a password of 10–256 characters",
        400,
    )
    u = db.scalar(select(Record).filter_by(key="user:" + email))
    salt = u.body["salt"] if u else secrets.token_hex(16)
    code = hashlib.scrypt(
        password.encode(), salt=salt.encode(), n=2**15, r=8, p=1, maxmem=67108864
    ).hex()
    if action == "register":
        require(not u, "Email already registered", 409)
        org = secrets.token_hex(16)
        u = Record(
            org=org,
            key="user:" + email,
            kind="user",
            body=dict(email=email, salt=salt, code=code, plan="Free"),
        )
        if p.get("invite"):
            invite = db.scalar(
                select(Record).filter_by(kind="invite", key=digest(p["invite"]))
            )
            require(
                invite and invite.stamp > time.time() - 86400,
                "Invalid or expired invitation",
                400,
            )
            owner = db.get(Record, invite.body["owner"])
            quota(db, owner, "seats")
            require(
                db.execute(
                    update(Record)
                    .where(Record.id == invite.id, Record.key == digest(p["invite"]))
                    .values(key=None)
                ).rowcount,
                "Invitation already used",
                409,
            )
            u.org = owner.org
            u.body = dict(u.body, owner=owner.id)
        else:
            db.add(Record(org=org, kind="project", body={"name": "First project"}))
        db.add(u)
        try:
            db.commit()
        except IntegrityError:
            raise HTTPException(409, "Email already registered")
    else:
        require(
            action == "login" and u and secrets.compare_digest(code, u.body["code"]),
            "Invalid credentials",
            401,
        )
    response.set_cookie(
        "session",
        jwt.encode(
            dict(sub=u.id, exp=int(time.time()) + 28800), secret, algorithm="HS256"
        ),
        httponly=True,
        samesite="strict",
        secure=request.url.scheme == "https" or os.getenv("SILICA_SECURE") == "1",
    )
    return {}


def expire(db, org):
    for j in db.scalars(select(Record).filter_by(org=org, kind="job", state="running")):
        if time.time() > min(
            j.stamp + j.body["config"]["timeout"] + 5,
            j.body.get("heartbeat", j.stamp) + 45,
        ):
            db.execute(
                update(Record)
                .where(Record.id == j.id, Record.state == "running")
                .values(state="timeout")
            )
    db.commit()


@app.get("/api/state")
def state(project: str = "", u=Depends(user), db=Depends(session)):
    projects = list(map(public, listing(db, u.org, "project")))
    project = project or projects[0]["id"]
    find(db, u.org, "project", project)
    expire(db, u.org)
    plan = tier(u)
    devices = []
    for d in listing(db, u.org, "device", project):
        v = public(d)
        if time.time() - d.stamp > 30 and d.state == "online":
            v["state"] = "offline"
        devices.append(v)
    jobs = []
    for j in db.scalars(
        select(Record)
        .filter_by(org=u.org, kind="job", project=project)
        .order_by(Record.stamp.desc())
        .where((Record.stamp >= cutoff(u)) | Record.state.in_(["queued", "running"]))
    ):
        v = job_view(j, u)
        for k in ("tests", "latencies", "samples"):
            v.pop(k, None)
        jobs.append(v)
    return dict(
        projects=projects,
        project=project,
        email=u.body["email"],
        plan=plan,
        usage=usage(db, u),
        plans=plans,
        owner=u.kind == "user" and not u.body.get("owner"),
        billing=dict(
            ready=billing.ready(),
            customer=bool(u.body.get("customer")),
            status=u.body.get("status"),
            expires=u.body.get("expires"),
            cancelling=u.body.get("cancelling"),
            sales=os.getenv("SILICA_SALES_EMAIL", ""),
        ),
        devices=devices,
        jobs=jobs,
        datasets=[
            dict(
                id=d.id,
                name=d.body["name"],
                version=d.body["version"],
                count=len(d.body["cases"]),
            )
            for d in listing(db, u.org, "dataset", project)
        ],
        ops=OPS if plan != "Free" else billing.BASIC_OPS,
    )


@app.post("/api/projects")
def project(p: dict, u=Depends(user), db=Depends(session)):
    quota(db, u, "projects")
    name = str(p.get("name", "")).strip()
    require(0 < len(name) <= 100, "Invalid name", 400)
    return save(db, u, Record(org=u.org, kind="project", body=dict(name=name)))


@app.post("/api/{project}/enroll")
def enroll(project: str, u=Depends(user), db=Depends(session)):
    find(db, u.org, "project", project)
    quota(db, u, "devices")
    if u.kind == "guest":
        require(usage(db, u)["devices"] < 32, "Device limit reached", 409)
    token = secrets.token_urlsafe(40)
    enrollment = save(
        db,
        u,
        Record(
            org=u.org,
            project=project,
            kind="device",
            key=digest(token),
            state="pending",
            body=dict(name="Awaiting runner"),
        ),
    )
    return {"token": token, "id": enrollment["id"]}


@app.post("/api/revoke/{id}")
def revoke(id: str, u=Depends(user), db=Depends(session)):
    d = find(db, u.org, "device", id)
    d.key = None
    d.state = "revoked"
    for j in listing(db, u.org, "job", d.project):
        if j.state in ("running", "queued") and j.body["config"]["device"] == id:
            j.state = "cancelled"
    return save(db, u, d)


@app.post("/api/{project}/datasets")
def dataset(project: str, p: dict, u=Depends(user), db=Depends(session)):
    find(db, u.org, "project", project)
    try:
        name = p["name"].strip()
        raw = p["raw"]
        if p["format"] == "csv":
            vectors = [
                {
                    k: json.loads(v) if k in ("inputs", "expected_output") else v
                    for k, v in row.items()
                    if v
                }
                for row in csv.DictReader(io.StringIO(raw))
            ]
        elif p["format"] == "npy":
            f = io.BytesIO(base64.b64decode(raw, validate=True))
            version = np.lib.format.read_magic(f)
            shape, _, dtype = np.lib.format.read_array_header_1_0(f)
            if (
                version != (1, 0)
                or len(shape) != 3
                or shape[0] not in (2, 3)
                or max(shape) > 256
                or dtype.kind not in "fiu"
            ):
                raise ValueError()
            f.seek(0)
            arr = np.load(f, allow_pickle=False)
            vectors = [
                dict(
                    test_id="tensor",
                    operation="matmul",
                    inputs=dict(A=arr[0], B=arr[1]),
                    **({"expected_output": arr[2]} if len(arr) == 3 else {}),
                )
            ]
        else:
            if p["format"] == "yaml":
                if any(
                    isinstance(t, (yaml.tokens.AnchorToken, yaml.tokens.AliasToken))
                    for t in yaml.scan(raw)
                ):
                    raise ValueError()
                vectors = yaml.safe_load(raw)
            else:
                vectors = json.loads(raw)
        if isinstance(vectors, dict):
            vectors = [vectors]
        if not 1 <= len(vectors) <= 100 or not 0 < len(name) <= 100:
            raise ValueError()
        cases = [golden(v) for v in vectors]
        if len(json.dumps(cases, allow_nan=False)) > 5000000:
            raise ValueError()
    except Exception as e:
        raise HTTPException(422, "Invalid vectors: " + str(e)[:160]) from e
    if p.get("preview"):
        return cases
    quota(db, u, "datasets")
    ver = 1 + sum(
        d.body["name"] == name for d in listing(db, u.org, "dataset", project)
    )
    return save(
        db,
        u,
        Record(
            org=u.org,
            project=project,
            kind="dataset",
            body=dict(name=name, version=ver, cases=cases),
        ),
    )


@app.get("/api/dataset/{id}")
def vectors(id: str, u=Depends(user), db=Depends(session)):
    return find(db, u.org, "dataset", id).body


@app.post("/api/{project}/jobs")
def queue(project: str, c: Config, u=Depends(user), db=Depends(session)):
    quota(db, u, "jobs")
    d = find(db, u.org, "device", c.device, project)
    require(d.state == "online" and time.time() - d.stamp < 30, "Runner offline", 409)
    cases = (
        find(db, u.org, "dataset", c.dataset, project).body["cases"]
        if c.dataset
        else []
    )
    try:
        if tier(u) == "Free":
            require(
                all(
                    v["operation"] in billing.BASIC_OPS
                    for v in cases or [{"operation": c.operation}]
                ),
                "Professional workload. See Pricing.",
                403,
            )
        limit = plans[tier(u)]["devices"]
        if limit and u.kind != "guest":
            allowed = db.scalars(
                select(Record.id)
                .filter_by(kind="device", org=u.org)
                .where(Record.state != "revoked")
                .order_by(Record.id)
                .limit(limit)
            )
            require(
                d.id in allowed,
                "Device outside plan limit. Disconnect unused devices.",
                403,
            )
        validate(c, cases, d.body)
    except ValueError as e:
        raise HTTPException(422, str(e))
    return save(
        db,
        u,
        Record(
            org=u.org,
            project=project,
            kind="job",
            state="queued",
            body=dict(config=c.model_dump(), hardware=d.body, samples=[], progress=0),
        ),
    )


@app.post("/api/cancel/{id}")
def cancel(id: str, u=Depends(user), db=Depends(session)):
    j = find(db, u.org, "job", id)
    require(j.state in ("queued", "running"), "Job already finished", 409)
    db.execute(
        update(Record)
        .where(Record.id == id, Record.state.in_(["queued", "running"]))
        .values(state="cancelled")
    )
    db.commit()
    return {}


@app.post("/api/runner/{action}")
def runner(action: str, p: dict, request: Request, db=Depends(session)):
    d = db.scalar(
        select(Record).filter_by(
            kind="device",
            key=digest(
                request.headers.get("authorization", "").removeprefix("Bearer ")
            ),
        )
    )
    require(d, "Invalid runner key", 401)
    now = time.time()
    if action == "claim":
        expire(db, d.org)
        require(
            isinstance(p.get("name"), str)
            and p.get("kind") in (*KINDS, "serial")
            and isinstance(p.get("target", ""), str)
            and isinstance(p.get("operations", OPS), list)
            and all(
                isinstance(op, str) and op in OPS for op in p.get("operations", OPS)
            )
            and isinstance(p.get("precisions"), list),
            "Invalid hardware profile",
            422,
        )
        require(
            (not d.body.get("kind") or d.body["kind"] == p["kind"])
            and (not d.body.get("target") or d.body["target"] == p.get("target")),
            "Enroll a separate runner for this device type",
            409,
        )
        if p["kind"] == "serial":
            p.update(fixed_size=2, operations=["matmul"], precisions=["float32"])
        d.body = {
            k: v
            for k, v in p.items()
            if k
            in (
                "name",
                "architecture",
                "cores",
                "memory_mb",
                "clock_mhz",
                "runtime",
                "driver",
                "precisions",
                "kind",
                "target",
                "operations",
                "fixed_size",
                "max_size",
                "temperature",
                "utilization",
                "manufacturer",
                "power",
            )
        }
        d.stamp = now
        d.state = "online"
        db.flush()
        jobs = list(
            db.scalars(
                select(Record)
                .filter_by(org=d.org, project=d.project, kind="job")
                .where(Record.state.in_(["running", "queued"]))
                .order_by(Record.stamp)
            )
        )
        jobs = [j for j in jobs if j.body["config"]["device"] == d.id]
        if jobs and not any(j.state == "running" for j in jobs):
            j = jobs[0]
            c = j.body["config"]
            if db.execute(
                update(Record)
                .where(Record.id == j.id, Record.state == "queued")
                .values(state="running", stamp=now)
            ).rowcount:
                cases = (
                    find(db, d.org, "dataset", c["dataset"], d.project).body["cases"]
                    if c["dataset"]
                    else []
                )
                if d.body["kind"] == "serial" and not cases:
                    a, b = np.random.default_rng(c["seed"]).uniform(-1, 1, (2, 2, 2))
                    cases = [
                        golden(
                            dict(
                                operation="matmul",
                                test_id="matmul",
                                inputs={"A": a, "B": b},
                            )
                        )
                    ]
                db.commit()
                return dict(id=j.id, config=c, cases=cases)
        db.commit()
        return {}
    j = find(db, d.org, "job", p["id"], d.project)
    require(j.body["config"]["device"] == d.id)
    if j.state != "running":
        return {"continue": False}
    body = dict(j.body, heartbeat=now)
    status = "running"
    if now - j.stamp > body["config"]["timeout"]:
        status = "timeout"
    elif action == "progress":
        s = p["sample"]
        body.update(samples=(body["samples"] + [s])[-600:], progress=s["progress"])
        d.body = {
            **d.body,
            **{k: s.get(k) for k in ("temperature", "power", "utilization")},
        }
    elif action == "finish":
        if "error" in p:
            status = "failed"
            body["error"] = str(p["error"])[:500]
        else:
            result = p["result"]
            body["analysis"] = result.get("analysis", [])
            body.update(
                {k: result[k] for k in ("metrics", "tests", "latencies", "duration_s")}
            )
            status = (
                "passed"
                if result["tests"] and all(t["passed"] for t in result["tests"])
                else "failed"
            )
    else:
        raise HTTPException(404)
    d.stamp = now
    changed = db.execute(
        update(Record)
        .where(Record.id == j.id, Record.state == "running")
        .values(body=body, state=status)
    ).rowcount
    db.commit()
    return {"continue": bool(changed and status == "running")}


@app.get("/api/job/{id}")
def detail(id: str, u=Depends(user), db=Depends(session)):
    return job_view(visible(db, u, id), u)


@app.websocket("/api/live/{id}")
async def live(ws: WebSocket, id: str):
    from urllib.parse import urlsplit

    if ws.headers.get("origin") and urlsplit(
        ws.headers["origin"]
    ).netloc != ws.headers.get("host"):
        await ws.close(code=1008)
        return
    await ws.accept()
    try:
        last = None
        while True:
            with Session(engine) as db:
                u = account(ws.cookies.get("session", ""), db)
                j = visible(db, u, id)
                v = job_view(j, u)
            if v != last:
                await ws.send_json(v)
            if j.state not in ("running", "queued"):
                break
            last = v
            await asyncio.sleep(0.5)
    except (HTTPException, OSError):
        pass
    await ws.close()


@app.post("/api/baseline/{id}")
def baseline(id: str, u=Depends(user), db=Depends(session)):
    j = visible(db, u, id)
    require(
        tier(u) != "Free" and "metrics" in j.body,
        "Professional plan and completed results required",
        403,
    )
    j.body = dict(j.body, baseline=not j.body.get("baseline"))
    return save(db, u, j)


@app.get("/api/report/{id}/{fmt}")
def report(id: str, fmt: str, u=Depends(user), db=Depends(session)):
    v = job_view(visible(db, u, id), u)
    require(fmt != "pdf" or tier(u) != "Free", "PDF reports require Professional", 403)
    require("metrics" in v or "error" in v, "Job not complete", 409)
    rows = [["metric", "value", "source"]] + [
        [
            k,
            x,
            "unsupported"
            if x is None
            else "estimated"
            if k.startswith("estimated")
            else "measured/derived",
        ]
        for k, x in v.get("metrics", {}).items()
    ]
    if fmt == "json":
        data = json.dumps(v, indent=2)
        mime = "application/json"
    elif fmt == "csv":
        f = io.StringIO()
        csv.writer(f).writerows(rows)
        data = f.getvalue()
        mime = "text/csv"
    elif fmt == "pdf":
        import textwrap

        from reportlab.pdfgen.canvas import Canvas

        f = io.BytesIO()
        pdf = Canvas(f)
        y = 790
        for line in (
            [
                "Silica / Evaluation " + id,
                v["hardware"]["name"],
                v["state"],
                v.get("error", ""),
                json.dumps(v["config"]),
            ]
            + ["   ".join(map(str, r)) for r in rows]
            + [json.dumps(t) for t in v.get("tests", [])]
        ):
            for part in textwrap.wrap(str(line), 85):
                if y < 50:
                    pdf.showPage()
                    y = 790
                pdf.setFont("Courier", 10)
                pdf.drawString(40, y, part)
                y -= 16
        pdf.save()
        data = f.getvalue()
        mime = "application/pdf"
    else:
        raise HTTPException(404)
    return Response(
        data,
        media_type=mime,
        headers={"Content-Disposition": f"attachment; filename=silica-{id}.{fmt}"},
    )


def billing_owner(db, u):
    require(
        u.kind == "user" and not u.body.get("owner"), "Workspace owner required", 403
    )
    return lock_owner(db, u)


@app.post("/api/team/automation")
def automation(p: dict, u=Depends(user), db=Depends(session)):
    billing_owner(db, u)
    require(tier(u) in ("Business", "Enterprise"), "Business plan required", 403)
    db.execute(update(Record).filter_by(org=u.org, kind="automation").values(key=None))
    token = None
    if not p.get("revoke"):
        token = "silica_ci_" + secrets.token_urlsafe(36)
        db.add(
            Record(
                org=u.org, kind="automation", key=digest(token), body={"owner": u.id}
            )
        )
    db.commit()
    return {"token": token}


@app.post("/api/billing/quote")
def request_quote(u=Depends(user), db=Depends(session)):
    billing_owner(db, u)
    if not db.scalar(
        select(Record.id).filter_by(kind="quote", org=u.org, state="requested")
    ):
        db.add(
            Record(
                org=u.org,
                kind="quote",
                state="requested",
                body={"email": u.body["email"]},
            )
        )
    db.commit()
    return {"requested": True}


def sync_subscription(db, u):
    snapshot = billing.current(u.body["customer"])
    u.body = dict(u.body, **snapshot)
    if snapshot["subscription"]:
        u.body.pop("checkout", None)


@app.post("/api/billing/checkout")
def checkout(p: dict, u=Depends(user), db=Depends(session)):
    plan = p.get("plan")
    require(plan in billing.SELF_SERVE, "Choose Professional or Business", 422)
    billing_owner(db, u)
    origin = billing.origin()
    if not u.body.get("customer"):
        customer = billing.stripe(
            "customers",
            {"email": u.body["email"], "metadata[silica_org]": u.org},
            "silica-customer-" + u.id,
        )["id"]
        u.body = dict(u.body, customer=customer)
        db.add(
            Record(
                org=u.org, kind="stripe", key="stripe:" + customer, body={"owner": u.id}
            )
        )
        db.commit()
        billing_owner(db, u)
    sync_subscription(db, u)
    if u.body.get("subscription"):
        db.commit()
        raise HTTPException(
            409, "Existing subscription. Use Manage billing to change plans."
        )
    pending = u.body.get("checkout")
    if pending and pending["expires_at"] > time.time():
        previous = billing.stripe("checkout/sessions/" + pending["id"])
        if previous["status"] == "open":
            if pending["plan"] == plan:
                return {"url": previous["url"]}
            billing.stripe("checkout/sessions/" + pending["id"] + "/expire", {})
        elif previous["status"] == "complete":
            raise HTTPException(409, "Payment processing. Refresh billing shortly.")
    price = billing.price_id(plan)
    checkout = billing.stripe(
        "checkout/sessions",
        {
            "mode": "subscription",
            "customer": u.body["customer"],
            "client_reference_id": u.org,
            "line_items[0][price]": price,
            "line_items[0][quantity]": 1,
            "success_url": origin + "/?billing=success",
            "cancel_url": origin + "/?billing=cancel",
            "subscription_data[metadata][silica_org]": u.org,
        },
        "silica-session-"
        + u.id
        + "-"
        + plan
        + "-"
        + (pending["id"] if pending else str(int(time.time() // 1800))),
    )
    u.body = dict(
        u.body,
        checkout=dict(plan=plan, id=checkout["id"], expires_at=checkout["expires_at"]),
    )
    db.commit()
    return {"url": checkout["url"]}


@app.post("/api/billing/portal")
def portal(u=Depends(user), db=Depends(session)):
    billing_owner(db, u)
    require(u.body.get("customer"), "No billing account", 409)
    return {
        "url": billing.stripe(
            "billing_portal/sessions",
            {
                "customer": u.body["customer"],
                "return_url": billing.origin() + "/?billing=return",
            },
        )["url"]
    }


@app.post("/api/billing/refresh")
def refresh_billing(u=Depends(user), db=Depends(session)):
    billing_owner(db, u)
    if u.body.get("customer"):
        sync_subscription(db, u)
        db.commit()
    return {"plan": tier(u)}


def process_event(event):
    if event.get("type") not in billing.EVENTS:
        return {"received": True}
    customer = event["data"]["object"].get("customer")
    if not isinstance(customer, str):
        return {"received": True}
    with Session(engine) as db:
        mapping = db.scalar(
            select(Record).filter_by(kind="stripe", key="stripe:" + customer)
        )
        if not mapping:
            return {"received": True}
        owner = find(db, mapping.org, "user", mapping.body["owner"])
        lock_owner(db, owner)
        key = "event:" + event["id"]
        if db.scalar(select(Record.id).filter_by(key=key)):
            return {"received": True}
        sync_subscription(db, owner)
        db.add(
            Record(
                org=owner.org,
                kind="billing_event",
                key=key,
                body={"event": event["type"], "plan": tier(owner)},
            )
        )
        db.commit()
    return {"received": True}


@app.post("/api/billing/webhook")
async def webhook(request: Request):
    from starlette.concurrency import run_in_threadpool

    event = billing.verify(
        await request.body(), request.headers.get("stripe-signature", "")
    )
    return await run_in_threadpool(process_event, event)


@app.post("/api/team/invite")
def invite_member(u=Depends(user), db=Depends(session)):
    billing_owner(db, u)
    quota(db, u, "seats")
    token = secrets.token_urlsafe(32)
    db.add(Record(org=u.org, kind="invite", key=digest(token), body={"owner": u.id}))
    db.commit()
    return {"invite": token}


@app.get("/api/team")
def members(u=Depends(user), db=Depends(session)):
    require(
        tier(u) in ("Business", "Enterprise") and not u.body.get("owner"),
        "Team owner required",
        403,
    )
    return [
        {"id": m.id, "email": m.body["email"]}
        for m in listing(db, u.org, "user")
        if m.id != u.id
    ]


@app.post("/api/team/remove/{id}")
def remove_member(id: str, u=Depends(user), db=Depends(session)):
    billing_owner(db, u)
    member = find(db, u.org, "user", id)
    require(member.body.get("owner") == u.id, "Invalid member", 403)
    member.org = secrets.token_hex(16)
    member.body = {k: v for k, v in member.body.items() if k != "owner"}
    db.add(Record(org=member.org, kind="project", body={"name": "First project"}))
    db.commit()
    return {}


@app.get("/api/runner.zip")
def runner_download(u=Depends(user)):
    from zipfile import ZipFile, ZIP_DEFLATED

    buf = io.BytesIO()
    with ZipFile(buf, "w", ZIP_DEFLATED) as z:
        for name in ("runner.py", "engine.py", "adapters.py", "desktop.py"):
            z.write(Path(__file__).with_name(name), "backend/" + name)
        z.writestr("backend/__init__.py", "")
        z.writestr(
            "requirements.txt", "numpy>=1.26\npsutil>=5.9\nhttpx>=0.27\npydantic>=2\n"
        )
        z.writestr(
            "Start Silica.cmd",
            '@echo off\r\ncd /d "%~dp0"\r\nif not exist .venv\\Scripts\\python.exe python -m venv .venv\r\n.venv\\Scripts\\python.exe -m pip install -r requirements.txt && .venv\\Scripts\\python.exe -m backend.runner\r\nif errorlevel 1 pause\r\n',
        )
        z.writestr(
            "README.txt",
            "Python 3.11+ with Tk required. Extract first. Windows: double-click Start Silica.cmd. Linux/macOS: create a venv, pip install -r requirements.txt, then python -m backend.runner. Install optional vendor runtimes in that same environment. Paste the dashboard URL and a separate enrollment key per target. Remote connections require HTTPS.",
        )
    return Response(
        buf.getvalue(),
        media_type="application/zip",
        headers={"Content-Disposition": "attachment; filename=silica-runner.zip"},
    )


dist = Path(__file__).resolve().parents[1] / "frontend" / "dist"
if dist.exists():
    app.mount("/", StaticFiles(directory=dist, html=True))
