#!/usr/bin/env node
/**
 * Whale Buy Monitor server (local + Cursor long-running publish).
 * Published host may also invoke api/.../route.js web handlers.
 */
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { dispatchApi, ensureWatchStarted } from "./api_handlers.js";
import { hasOkxCreds } from "./okx_api.js";
import { getWatchSettings } from "./watch_engine.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = __dirname;
const PORT = Number(process.env.PORT || 8765);
const published = Boolean(process.env.CURSOR_APP_ID || process.env.VERCEL);
const HOST = process.env.HOST || (published || process.env.PORT ? "0.0.0.0" : "127.0.0.1");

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
      ".webp": "image/webp",
      ".png": "image/png",
    }[ext] || "application/octet-stream"
  );
}

function nodeRequestToWeb(req, bodyBuf) {
  const host = req.headers.host || `${HOST}:${PORT}`;
  const url = `http://${host}${req.url || "/"}`;
  const headers = new Headers();
  for (const [k, v] of Object.entries(req.headers)) {
    if (v == null) continue;
    if (Array.isArray(v)) v.forEach((x) => headers.append(k, x));
    else headers.set(k, String(v));
  }
  const method = (req.method || "GET").toUpperCase();
  const init = { method, headers };
  if (bodyBuf && bodyBuf.length && method !== "GET" && method !== "HEAD") {
    init.body = bodyBuf;
  }
  return new Request(url, init);
}

async function readBody(req) {
  const chunks = [];
  for await (const c of req) {
    chunks.push(c);
    if (chunks.reduce((n, x) => n + x.length, 0) > 200000) {
      throw new Error("body too large");
    }
  }
  return Buffer.concat(chunks);
}

async function sendWebResponse(res, webRes) {
  const status = webRes.status || 200;
  const headers = {};
  webRes.headers.forEach((v, k) => {
    headers[k] = v;
  });
  const buf = Buffer.from(await webRes.arrayBuffer());
  res.writeHead(status, headers);
  res.end(buf);
}

const server = http.createServer(async (req, res) => {
  try {
    const u = new URL(req.url || "/", `http://${HOST}:${PORT}`);
    if (u.pathname.startsWith("/api/")) {
      const bodyBuf = await readBody(req);
      const webReq = nodeRequestToWeb(req, bodyBuf);
      const webRes = await dispatchApi(webReq);
      await sendWebResponse(res, webRes);
      return;
    }

    let filePath = path.join(ROOT, u.pathname === "/" ? "index.html" : u.pathname);
    filePath = path.normalize(filePath);
    if (!filePath.startsWith(ROOT)) {
      res.writeHead(403);
      res.end("Forbidden");
      return;
    }
    // Never serve route modules / handlers as static files
    if (
      filePath.includes(`${path.sep}api${path.sep}`) ||
      filePath.endsWith("api_handlers.js") ||
      filePath.endsWith("okx_api.js") ||
      filePath.endsWith("watch_engine.js") ||
      filePath.endsWith("server.js")
    ) {
      res.writeHead(404);
      res.end("Not found");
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
    const body = JSON.stringify({ code: "1", msg: String(e && e.message ? e.message : e) });
    res.writeHead(500, { "Content-Type": "application/json", "Cache-Control": "private, no-store" });
    res.end(body);
  }
});

ensureWatchStarted();

server.listen(PORT, HOST, () => {
  console.log(`Whale Buy Monitor → http://${HOST}:${PORT}`);
  console.log(`OKX account mode: ${hasOkxCreds() ? "live" : "sample fallback"}`);
  console.log(`Published bind mode: ${published ? "yes" : "no"}`);
  console.log(`Watch symbols: ${getWatchSettings().symbols.join(", ")}`);
});
