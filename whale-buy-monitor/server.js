#!/usr/bin/env node
/**
 * Whale Buy Monitor server.
 * Serves static UI + OKX public trades proxy + authenticated read-only account endpoints.
 * Secrets (never in browser): OKX_API_KEY, OKX_SECRET_KEY, OKX_PASSPHRASE
 * Account routes require Cursor signed-in identity (private/team app gate).
 */
import http from "node:http";
import https from "node:https";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import { getIdentity } from "./cursor/identity.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = __dirname;
const PORT = Number(process.env.PORT || 8765);
const HOST = process.env.HOST || "127.0.0.1";

function hasCreds() {
  return Boolean(
    process.env.OKX_API_KEY &&
      process.env.OKX_SECRET_KEY &&
      process.env.OKX_PASSPHRASE
  );
}

function samplePositions() {
  return {
    code: "0",
    sample: true,
    msg: "sample data — OKX secrets not available in this runtime",
    data: [
      {
        instId: "PIEVERSE-USDT-SWAP",
        posSide: "long",
        pos: "524",
        avgPx: "2.9607",
        upl: "0",
        lever: "3",
        mgnMode: "isolated",
      },
    ],
  };
}

function okxPrivateGet(requestPath) {
  return new Promise((resolve, reject) => {
    if (!hasCreds()) {
      resolve(samplePositions());
      return;
    }
    const timestamp = new Date().toISOString();
    const prehash = `${timestamp}GET${requestPath}`;
    const sign = crypto
      .createHmac("sha256", process.env.OKX_SECRET_KEY)
      .update(prehash)
      .digest("base64");

    const req = https.request(
      {
        hostname: "www.okx.com",
        path: requestPath,
        method: "GET",
        headers: {
          "OK-ACCESS-KEY": process.env.OKX_API_KEY,
          "OK-ACCESS-SIGN": sign,
          "OK-ACCESS-TIMESTAMP": timestamp,
          "OK-ACCESS-PASSPHRASE": process.env.OKX_PASSPHRASE,
          "Content-Type": "application/json",
          "User-Agent": "WhaleBuyMonitor/1.2",
        },
      },
      (res) => {
        let raw = "";
        res.on("data", (c) => (raw += c));
        res.on("end", () => {
          try {
            resolve(JSON.parse(raw));
          } catch (e) {
            reject(e);
          }
        });
      }
    );
    req.on("error", reject);
    req.setTimeout(10000, () => {
      req.destroy();
      reject(new Error("OKX timeout"));
    });
    req.end();
  });
}

function proxyPublicTrades(instId, limit) {
  return new Promise((resolve, reject) => {
    const q = `/api/v5/market/trades?instId=${encodeURIComponent(instId)}&limit=${encodeURIComponent(limit)}`;
    const req = https.request(
      {
        hostname: "www.okx.com",
        path: q,
        method: "GET",
        headers: {
          "User-Agent": "WhaleBuyMonitor/1.2",
          Accept: "application/json",
        },
      },
      (res) => {
        let raw = "";
        res.on("data", (c) => (raw += c));
        res.on("end", () => resolve(raw));
      }
    );
    req.on("error", reject);
    req.end();
  });
}

function sendJson(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, {
    "Content-Type": "application/json",
    "Cache-Control": "private, no-store",
  });
  res.end(body);
}

async function requireViewer(req, res) {
  const identity = await getIdentity(req);
  if (!identity.verified) {
    sendJson(res, 401, {
      code: "401",
      msg: "unauthorized",
      reason: identity.reason || "missing_identity",
    });
    return null;
  }
  return identity;
}

function contentType(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  return (
    {
      ".html": "text/html; charset=utf-8",
      ".js": "application/javascript; charset=utf-8",
      ".css": "text/css; charset=utf-8",
      ".json": "application/json",
      ".md": "text/markdown; charset=utf-8",
    }[ext] || "application/octet-stream"
  );
}

const server = http.createServer(async (req, res) => {
  try {
    const u = new URL(req.url || "/", `http://${HOST}:${PORT}`);

    if (u.pathname === "/api/okx/status") {
      if (!(await requireViewer(req, res))) return;
      sendJson(res, 200, {
        code: "0",
        connected: hasCreds(),
        mode: hasCreds() ? "live" : "sample",
      });
      return;
    }

    if (u.pathname === "/api/okx/positions") {
      if (!(await requireViewer(req, res))) return;
      const data = await okxPrivateGet("/api/v5/account/positions?instType=SWAP");
      sendJson(res, 200, data);
      return;
    }

    if (u.pathname === "/api/okx/orders") {
      if (!(await requireViewer(req, res))) return;
      if (!hasCreds()) {
        sendJson(res, 200, {
          code: "0",
          sample: true,
          msg: "sample data — OKX secrets not available in this runtime",
          data: [],
        });
        return;
      }
      const data = await okxPrivateGet("/api/v5/trade/orders-pending?instType=SWAP");
      sendJson(res, 200, data);
      return;
    }

    if (u.pathname === "/api/okx/trades") {
      const instId = (u.searchParams.get("instId") || "MMT-USDT").toUpperCase();
      const limit = u.searchParams.get("limit") || "100";
      const raw = await proxyPublicTrades(instId, limit);
      res.writeHead(200, {
        "Content-Type": "application/json",
        "Cache-Control": "no-store",
      });
      res.end(raw);
      return;
    }

    let filePath = path.join(ROOT, u.pathname === "/" ? "index.html" : u.pathname);
    filePath = path.normalize(filePath);
    if (!filePath.startsWith(ROOT)) {
      res.writeHead(403);
      res.end("Forbidden");
      return;
    }
    if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
      res.writeHead(404);
      res.end("Not found");
      return;
    }
    res.writeHead(200, { "Content-Type": contentType(filePath) });
    fs.createReadStream(filePath).pipe(res);
  } catch (e) {
    sendJson(res, 500, { code: "1", msg: String(e && e.message ? e.message : e) });
  }
});

server.listen(PORT, HOST, () => {
  console.log(`Whale Buy Monitor → http://${HOST}:${PORT}`);
  console.log(`OKX account mode: ${hasCreds() ? "live" : "sample fallback"}`);
});
