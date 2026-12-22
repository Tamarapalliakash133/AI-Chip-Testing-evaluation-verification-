"""Sweep interrupted leases even when no browsers or runners are online."""

import os

from celery import Celery
from sqlalchemy import select

from .main import Record, Session, engine, expire

app = Celery("silica", broker=os.environ["SILICA_REDIS"])
app.conf.beat_schedule = {"runner-leases": {"task": "silica.sweep", "schedule": 10.0}}


@app.task(name="silica.sweep")
def sweep():
    with Session(engine) as db:
        for org in list(
            db.scalars(
                select(Record.org).filter_by(kind="job", state="running").distinct()
            )
        ):
            expire(db, org)
