#!/usr/bin/env python3
"""Serve Whale Buy Monitor and proxy OKX REST (avoids browser CORS on history seed)."""

from __future__ import annotations

import json
import urllib.error
import urllib.parse
import urllib.request
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlparse

ROOT = Path(__file__).resolve().parent
OKX_TRADES = "https://www.okx.com/api/v5/market/trades"


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(ROOT), **kwargs)

    def log_message(self, fmt: str, *args) -> None:
        print("[%s] %s" % (self.log_date_time_string(), fmt % args))

    def do_GET(self):  # noqa: N802
        parsed = urlparse(self.path)
        if parsed.path == "/api/okx/trades":
            self._proxy_trades(parsed.query)
            return
        return super().do_GET()

    def _proxy_trades(self, query: str) -> None:
        qs = parse_qs(query)
        inst = (qs.get("instId") or ["MMT-USDT"])[0].upper()
        limit = (qs.get("limit") or ["100"])[0]
        url = (
            f"{OKX_TRADES}?instId={urllib.parse.quote(inst)}"
            f"&limit={urllib.parse.quote(limit)}"
        )
        try:
            req = urllib.request.Request(
                url,
                headers={
                    "User-Agent": "Mozilla/5.0 WhaleBuyMonitor/1.0",
                    "Accept": "application/json",
                },
            )
            with urllib.request.urlopen(req, timeout=8) as resp:
                body = resp.read()
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(body)
        except urllib.error.HTTPError as e:
            payload = json.dumps({"code": str(e.code), "msg": str(e.reason)}).encode()
            self.send_response(502)
            self.send_header("Content-Type", "application/json")
            self.end_headers()
            self.wfile.write(payload)
        except Exception as e:  # noqa: BLE001
            payload = json.dumps({"code": "1", "msg": str(e)}).encode()
            self.send_response(502)
            self.send_header("Content-Type", "application/json")
            self.end_headers()
            self.wfile.write(payload)


def main() -> None:
    import os

    # Default localhost. For same-Wi‑Fi phone access: HOST=0.0.0.0
    host = os.environ.get("HOST", "127.0.0.1")
    port = int(os.environ.get("PORT", "8765"))
    httpd = ThreadingHTTPServer((host, port), Handler)
    print(f"Whale Buy Monitor → http://{host}:{port}")
    if host == "0.0.0.0":
        print("LAN phone access: http://<PC-IP>:%s" % port)
    httpd.serve_forever()


if __name__ == "__main__":
    main()
