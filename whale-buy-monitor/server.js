#!/usr/bin/env node
/**
 * Whale Buy Monitor server.
 * Static UI + OKX proxies + authenticated account APIs + background watch/push.
 */
import http from "node:http";
import https from "node:https";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { getIdentity } from "./cursor/identity.js";
import {
  startWatchEngine,
  getWatchSettings,
  updateWatchSettings,
  getRecentEvents,
  sendTestPush,
} from "./watch_engine.js";
import { hasOkxCreds, getAccountBundle, getPositions, getPendingOrders } from "./okx_api.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = __dirname;
const PORT = Number(process.env.PORT || 8765);
const HOST = process.env.HOST || "127.0.0.1";

function hasCreds() {
  return hasOkxCreds();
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
          "User-Agent": "WhaleBuyMonitor/1.3",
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

async function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let raw = "";
    req.on("data", (c) => {
      raw += c;
      if (raw.length > 200000) {
        reject(new Error("body too large"));
        req.destroy();
      }
    });
    req.on("end", () => {
      if (!raw) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch (e) {
        reject(e);
      }
    });
    req.on("error", reject);
  });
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
      ".webmanifest": "application/manifest+json",
      ".svg": "image/svg+xml",
      ".md": "text/markdown; charset=utf-8",
    }[ext] || "application/octet-stream"
  );
}

const server = http.createServer(async (req, res) => {
  try {
    const u = new URL(req.url || "/", `http://${HOST}:${PORT}`);
    const method = (req.method || "GET").toUpperCase();

    if (u.pathname === "/api/okx/status" && method === "GET") {
      if (!(await requireViewer(req, res))) return;
      sendJson(res, 200, {
        code: "0",
        connected: hasCreds(),
        mode: hasCreds() ? "live" : "sample",
        watch: getWatchSettings(),
      });
      return;
    }

    if (u.pathname === "/api/okx/account" && method === "GET") {
      if (!(await requireViewer(req, res))) return;
      const bundle = await getAccountBundle();
      sendJson(res, 200, bundle);
      return;
    }

    if (u.pathname === "/api/okx/positions" && method === "GET") {
      if (!(await requireViewer(req, res))) return;
      const data = await getPositions();
      sendJson(res, 200, data);
      return;
    }

    if (u.pathname === "/api/okx/orders" && method === "GET") {
      if (!(await requireViewer(req, res))) return;
      const data = await getPendingOrders();
      sendJson(res, 200, data);
      return;
    }

    if (u.pathname === "/api/watch/settings" && method === "GET") {
      if (!(await requireViewer(req, res))) return;
      sendJson(res, 200, { code: "0", data: getWatchSettings() });
      return;
    }

    if (u.pathname === "/api/watch/settings" && method === "POST") {
      if (!(await requireViewer(req, res))) return;
      const body = await readJsonBody(req);
      sendJson(res, 200, { code: "0", data: updateWatchSettings(body) });
      return;
    }

    if (u.pathname === "/api/watch/events" && method === "GET") {
      if (!(await requireViewer(req, res))) return;
      sendJson(res, 200, { code: "0", data: getRecentEvents() });
      return;
    }

    if (u.pathname === "/api/watch/test-push" && method === "POST") {
      if (!(await requireViewer(req, res))) return;
      const result = await sendTestPush();
      sendJson(res, 200, { code: "0", data: result });
      return;
    }

    if (u.pathname === "/api/okx/trades" && method === "GET") {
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

startWatchEngine();

server.listen(PORT, HOST, () => {
  console.log(`Whale Buy Monitor → http://${HOST}:${PORT}`);
  console.log(`OKX account mode: ${hasCreds() ? "live" : "sample fallback"}`);
  console.log(`Watch symbols: ${getWatchSettings().symbols.join(", ")}`);
});
