#!/usr/bin/env python3
"""OKX REST helper. Uses env secrets when set; otherwise sample/mock data."""

from __future__ import annotations

import base64
import hashlib
import hmac
import json
import os
import time
import urllib.error
import urllib.parse
import urllib.request
from typing import Any

OKX_BASE = "https://www.okx.com"


def _creds() -> tuple[str, str, str] | None:
    key = os.environ.get("OKX_API_KEY", "").strip()
    secret = os.environ.get("OKX_SECRET_KEY", "").strip()
    phrase = os.environ.get("OKX_PASSPHRASE", "").strip()
    if key and secret and phrase:
        return key, secret, phrase
    return None


def has_real_creds() -> bool:
    return _creds() is not None


def _sign(timestamp: str, method: str, path: str, body: str, secret: str) -> str:
    msg = f"{timestamp}{method}{path}{body}"
    dig = hmac.new(secret.encode(), msg.encode(), hashlib.sha256).digest()
    return base64.b64encode(dig).decode()


def private_get(path_with_query: str) -> dict[str, Any]:
    creds = _creds()
    if not creds:
        return sample_account()
    key, secret, phrase = creds
    timestamp = time.strftime("%Y-%m-%dT%H:%M:%S.000Z", time.gmtime())
    signature = _sign(timestamp, "GET", path_with_query, "", secret)
    req = urllib.request.Request(
        OKX_BASE + path_with_query,
        headers={
            "OK-ACCESS-KEY": key,
            "OK-ACCESS-SIGN": signature,
            "OK-ACCESS-TIMESTAMP": timestamp,
            "OK-ACCESS-PASSPHRASE": phrase,
            "Content-Type": "application/json",
            "User-Agent": "WhaleBuyMonitor/1.0",
        },
        method="GET",
    )
    try:
        with urllib.request.urlopen(req, timeout=10) as resp:
            return json.loads(resp.read().decode())
    except urllib.error.HTTPError as e:
        body = e.read().decode(errors="replace")
        try:
            return json.loads(body)
        except Exception:
            return {"code": str(e.code), "msg": body or e.reason, "data": []}
    except Exception as e:  # noqa: BLE001
        return {"code": "1", "msg": str(e), "data": []}


def sample_account() -> dict[str, Any]:
    return {
        "code": "0",
        "msg": "sample data — add OKX secrets for live account",
        "sample": True,
        "data": [
            {
                "instId": "PIEVERSE-USDT-SWAP",
                "posSide": "long",
                "pos": "524",
                "avgPx": "2.9607",
                "upl": "0",
                "lever": "3",
                "mgnMode": "isolated",
            }
        ],
    }


def positions() -> dict[str, Any]:
    if not has_real_creds():
        return sample_account()
    return private_get("/api/v5/account/positions?instType=SWAP")


def pending_orders() -> dict[str, Any]:
    if not has_real_creds():
        return {
            "code": "0",
            "sample": True,
            "msg": "sample data — add OKX secrets for live orders",
            "data": [],
        }
    return private_get("/api/v5/trade/orders-pending?instType=SWAP")
