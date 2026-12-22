"""Server-owned USD monthly catalog and Stripe hosted billing."""

import hashlib
import hmac
import json
import os
import time
from urllib.parse import urlsplit

import httpx
from fastapi import HTTPException

PLANS = {
    "Free": dict(price=0, devices=1, projects=2, datasets=3, jobs=50, days=7, seats=1),
    "Professional": dict(
        price=29, devices=5, projects=20, datasets=100, jobs=1000, days=90, seats=1
    ),
    "Business": dict(
        price=299,
        devices=25,
        projects=None,
        datasets=None,
        jobs=10000,
        days=365,
        seats=10,
    ),
    "Enterprise": dict(
        price=2000,
        devices=None,
        projects=None,
        datasets=None,
        jobs=None,
        days=None,
        seats=None,
    ),
}
SELF_SERVE = ("Professional", "Business")
BASIC_OPS = ("matmul", "add", "relu", "softmax", "copy", "transfer")
EVENTS = {
    "checkout.session.completed",
    "customer.subscription.created",
    "customer.subscription.updated",
    "customer.subscription.deleted",
    "customer.subscription.paused",
    "customer.subscription.resumed",
    "invoice.paid",
    "invoice.payment_failed",
}


def origin():
    url = os.getenv("SILICA_PUBLIC_URL", "http://127.0.0.1:8000").rstrip("/")
    parsed = urlsplit(url)
    if (
        not parsed.hostname
        or parsed.path
        or parsed.query
        or parsed.fragment
        or parsed.username
        or not (
            parsed.scheme == "https"
            or (
                parsed.scheme == "http"
                and parsed.hostname in ("localhost", "127.0.0.1", "::1")
            )
        )
    ):
        raise HTTPException(
            503, "Configure SILICA_PUBLIC_URL with a secure application origin."
        )
    return url


def ready():
    return bool(os.getenv("STRIPE_SECRET_KEY") and os.getenv("STRIPE_WEBHOOK_SECRET"))


def stripe(path, data=None, key=None):
    if not ready():
        raise HTTPException(503, "Stripe billing is not configured yet.")
    headers = {"Authorization": "Bearer " + os.environ["STRIPE_SECRET_KEY"]}
    if key:
        headers["Idempotency-Key"] = key
    try:
        with httpx.Client(timeout=15, headers=headers) as client:
            url = "https://api.stripe.com/v1/" + path
            response = client.get(url) if data is None else client.post(url, data=data)
            response.raise_for_status()
            return response.json()
    except (httpx.HTTPError, ValueError):
        raise HTTPException(
            502, "Stripe request failed. Check payment settings or try again later."
        ) from None


def lookup(plan):
    return f"silica_{plan.lower()}_{PLANS[plan]['price']}_usd_monthly"


def price_id(plan):
    code = lookup(plan)
    prices = stripe("prices?active=true&lookup_keys[]=" + code)["data"]
    price = (
        prices[0]
        if prices
        else stripe(
            "prices",
            {
                "currency": "usd",
                "recurring[interval]": "month",
                "unit_amount": PLANS[plan]["price"] * 100,
                "product_data[name]": "Silica " + plan,
                "lookup_key": code,
            },
            "catalog-" + code,
        )
    )
    if identify(price) != plan:
        raise HTTPException(503, "Stripe catalog does not match the advertised price.")
    return price["id"]


def identify(price):
    enterprise = os.getenv("STRIPE_ENTERPRISE_PRICE_ID")
    if enterprise and price.get("id") == enterprise:
        return "Enterprise"
    for p in SELF_SERVE:
        recurring = price.get("recurring") or {}
        if (
            price.get("lookup_key") == lookup(p)
            and price.get("currency") == "usd"
            and price.get("unit_amount") == 100 * PLANS[p]["price"]
            and recurring.get("interval") == "month"
            and recurring.get("interval_count", 1) == 1
        ):
            return p


def current(customer):
    # Retrieve live state even for old/retried events. Never grant from browser data.
    subs = stripe("subscriptions?customer=" + customer + "&status=all&limit=100")[
        "data"
    ]
    for sub in subs:
        if sub["status"] in ("canceled", "incomplete_expired"):
            continue
        for item in sub["items"]["data"]:
            plan = identify(item["price"])
            if plan:
                expiry = item.get("current_period_end") or sub.get("current_period_end")
                active = (
                    sub["status"] in ("active", "trialing")
                    and expiry
                    and expiry > time.time()
                )
                return dict(
                    plan=plan if active else "Free",
                    subscription=sub["id"],
                    status=sub["status"],
                    expires=expiry,
                    cancelling=bool(
                        sub.get("cancel_at_period_end") or sub.get("cancel_at")
                    ),
                )
    return dict(
        plan="Free",
        subscription=None,
        status="inactive",
        expires=None,
        cancelling=False,
    )


def verify(raw, signature):
    secret = os.getenv("STRIPE_WEBHOOK_SECRET")
    if not secret:
        raise HTTPException(503, "Webhooks not configured")
    try:
        parts = [s.strip().split("=", 1) for s in signature.split(",")]
        stamp = next(v for k, v in parts if k == "t")
        if abs(time.time() - int(stamp)) > 300:
            raise ValueError()
        expected = hmac.new(
            secret.encode(), stamp.encode() + b"." + raw, hashlib.sha256
        ).hexdigest()
        if not any(hmac.compare_digest(expected, v) for k, v in parts if k == "v1"):
            raise ValueError()
        event = json.loads(raw)
        if not isinstance(event, dict) or not event.get("id"):
            raise ValueError()
        return event
    except (ValueError, StopIteration, TypeError):
        raise HTTPException(400, "Invalid webhook signature or payload") from None
