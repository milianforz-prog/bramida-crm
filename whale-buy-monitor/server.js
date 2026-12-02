#!/usr/bin/env node
/**
 * Plain Node HTTP server for Cursor Apps hosting.
 * Secrets and CURSOR_APP_ID arrive as process.env on this process.
 * Account data is inlined into HTML so the phone never needs /api fetch.
 */
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { getIdentity } from "./cursor/identity.js";
import { isAppOwner } from "./owner_gate.js";
import { getAccountBundle } from "./okx_api.js";
import { dispatchApi, ensureWatchStarted } from "./api_handlers.js";
import { okxEnvFlags, withSecretOverridesAsync } from "./secrets.js";
import { getOwnerCreds, getPrimaryCreds } from "./cred_store.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC = path.join(__dirname, "public");
const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || "0.0.0.0";

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".json": "application/json",
  ".webmanifest": "application/manifest+json",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".map": "application/json",
};

ensureWatchStarted();

const bootFlags = okxEnvFlags();
console.log(
  JSON.stringify({
    msg: "whale-monitor-boot",
    host: HOST,
    port: PORT,
    secrets: {
      hasApiKey: bootFlags.hasApiKey,
      hasSecretKey: bootFlags.hasSecretKey,
      hasPassphrase: bootFlags.hasPassphrase,
      hasNtfy: bootFlags.hasNtfy,
      hasCursorAppId: bootFlags.hasCursorAppId,
      envNames: bootFlags.envNames,
    },
  })
);

function send(res, status, body, headers = {}) {
  const buf = Buffer.isBuffer(body) ? body : Buffer.from(String(body));
  res.writeHead(status, {
    "Content-Length": buf.length,
    "Cache-Control": "private, no-store",
    ...headers,
  });
  res.end(buf);
}

function nodeHeadersToObject(req) {
  const out = {};
  for (const [k, v] of Object.entries(req.headers || {})) {
    out[k] = Array.isArray(v) ? v.join(", ") : v;
  }
  return out;
}

async function toWebRequest(req) {
  const host = req.headers.host || `127.0.0.1:${PORT}`;
  const url = `http://${host}${req.url || "/"}`;
  const method = req.method || "GET";
  const headers = nodeHeadersToObject(req);
  if (method === "GET" || method === "HEAD") {
    return new Request(url, { method, headers });
  }
  const chunks = [];
  let total = 0;
  const MAX = 64_000;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > MAX) {
      const err = new Error("body_too_large");
      err.code = "body_too_large";
      throw err;
    }
    chunks.push(chunk);
  }
  const body = Buffer.concat(chunks);
  return new Request(url, {
    method,
    headers,
    body: body.length ? body : undefined,
  });
}

async function loadBootAccount(req) {
  try {
    const identity = await getIdentity({ headers: nodeHeadersToObject(req) });
    if (!identity.verified) {
      return {
        code: "401",
        msg: "unauthorized",
        reason: identity.reason || "missing_identity",
        connected: false,
        sample: false,
        env: okxEnvFlags(),
        positions: [],
        orders: [],
        fills: [],
      };
    }
    if (!isAppOwner(identity)) {
      return {
        code: "403",
        msg: "forbidden",
        reason: "owner_only",
        connected: false,
        sample: false,
        env: okxEnvFlags(),
        positions: [],
        orders: [],
        fills: [],
      };
    }
    const stored = getOwnerCreds(identity.sub) || getPrimaryCreds();
    if (stored) {
      return await withSecretOverridesAsync(
        {
          apiKey: stored.apiKey,
          secretKey: stored.secretKey,
          passphrase: stored.passphrase,
        },
        () => getAccountBundle()
      );
    }
    return await getAccountBundle();
  } catch (e) {
    return {
      code: "1",
      msg: String(e && e.message ? e.message : e),
      connected: false,
      sample: false,
      env: okxEnvFlags(),
      positions: [],
      orders: [],
      fills: [],
    };
  }
}

async function renderIndex(req) {
  const file = path.join(PUBLIC, "index.html");
  let html = fs.readFileSync(file, "utf8");
  const boot = await loadBootAccount(req);
  const bootJson = JSON.stringify(boot).replace(/</g, "\\u003c");
  const bootTag = `<script id="boot-account" type="application/json">${bootJson}</script>`;
  if (html.includes("</head>")) {
    html = html.replace("</head>", `${bootTag}\n</head>`);
  } else {
    html = bootTag + html;
  }
  // Cache-bust client script
  html = html.replace(/\/app\.js\?v=[^"]+/g, "/app.js?v=1.14");
  html = html.replace(/\/styles\.css\?v=[^"]+/g, "/styles.css?v=1.14");
  if (!html.includes("okx_account.js")) {
    html = html.replace(
      /<script src="\/app\.js/g,
      '<script src="/okx_account.js?v=1.14"></script>\n  <script src="/app.js'
    );
  }
  return html;
}

function safePublicPath(urlPath) {
  const clean = decodeURIComponent((urlPath || "/").split("?")[0]);
  const rel = clean === "/" ? "/index.html" : clean;
  const resolved = path.normalize(path.join(PUBLIC, rel));
  if (!resolved.startsWith(PUBLIC)) return null;
  return resolved;
}

async function handle(req, res) {
  const urlPath = (req.url || "/").split("?")[0];

  try {
    if (urlPath.startsWith("/api/")) {
      let webReq;
      try {
        webReq = await toWebRequest(req);
      } catch (e) {
        if (e && e.code === "body_too_large") {
          send(res, 413, JSON.stringify({ code: "1", msg: "body_too_large" }), {
            "Content-Type": "application/json",
          });
          return;
        }
        throw e;
      }
      const webRes = await dispatchApi(webReq);
      const buf = Buffer.from(await webRes.arrayBuffer());
      const headers = {};
      webRes.headers.forEach((v, k) => {
        headers[k] = v;
      });
      send(res, webRes.status, buf, headers);
      return;
    }

    if (urlPath === "/" || urlPath === "/index.html" || urlPath === "/home.html") {
      const html = await renderIndex(req);
      send(res, 200, html, { "Content-Type": "text/html; charset=utf-8" });
      return;
    }

    const filePath = safePublicPath(urlPath);
    if (!filePath || !fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
      send(res, 404, "not found", { "Content-Type": "text/plain; charset=utf-8" });
      return;
    }
    const ext = path.extname(filePath).toLowerCase();
    const body = fs.readFileSync(filePath);
    send(res, 200, body, {
      "Content-Type": MIME[ext] || "application/octet-stream",
      "Cache-Control": ext === ".html" ? "private, no-store" : "public, max-age=120",
    });
  } catch (e) {
    console.error("request error", e);
    send(res, 500, "internal error", { "Content-Type": "text/plain; charset=utf-8" });
  }
}

http.createServer((req, res) => {
  handle(req, res);
}).listen(PORT, HOST, () => {
  console.log(`Whale Buy Monitor → http://${HOST}:${PORT}`);
});
