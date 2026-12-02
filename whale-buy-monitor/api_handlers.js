/**
 * Shared HTTP handlers for local Node server and published web routes.
 */
import https from "node:https";
import { getIdentity } from "./cursor/identity.js";
import {
  startWatchEngine,
  getWatchSettings,
  updateWatchSettings,
  getRecentEvents,
  sendTestPush,
} from "./watch_engine.js";
import { hasOkxCreds, getAccountBundle, getPositions, getPendingOrders, okxEnvFlags } from "./okx_api.js";
import { isAppOwner } from "./owner_gate.js";
import { overridesFromRequest, withSecretOverridesAsync } from "./secrets.js";
import {
  setOwnerCreds,
  clearOwnerCreds,
  getOwnerCreds,
  getPrimaryCreds,
} from "./cred_store.js";

let watchStarted = false;
export function ensureWatchStarted() {
  if (!watchStarted) {
    startWatchEngine();
    watchStarted = true;
  }
}

function json(status, obj) {
  return Response.json(obj, {
    status,
    headers: { "Cache-Control": "private, no-store" },
  });
}

async function requireViewer(request) {
  const identity = await getIdentity(request);
  if (!identity.verified) {
    return {
      ok: false,
      response: json(401, {
        code: "401",
        msg: "unauthorized",
        reason: identity.reason || "missing_identity",
      }),
    };
  }
  return { ok: true, identity };
}

async function requireOwner(request) {
  const gate = await requireViewer(request);
  if (!gate.ok) return gate;
  if (!isAppOwner(gate.identity)) {
    return {
      ok: false,
      response: json(403, {
        code: "403",
        msg: "forbidden",
        reason: "owner_only",
      }),
    };
  }
  return gate;
}

function sameOriginOrPrivate(request) {
  const headers = request.headers;
  const get = (n) =>
    typeof headers.get === "function"
      ? String(headers.get(n) || "")
      : String(headers[n] || headers[n.toLowerCase()] || "");
  const origin = get("origin");
  const referer = get("referer");
  if (!origin && !referer) return true;
  try {
    const appHost = new URL(request.url).host;
    if (origin) return new URL(origin).host === appHost;
    return new URL(referer).host === appHost;
  } catch (_) {
    return false;
  }
}

async function readJsonBody(request, maxBytes = 32_000) {
  const raw = await request.text();
  if (raw.length > maxBytes) {
    throw new Error("body_too_large");
  }
  if (!raw) return {};
  return JSON.parse(raw);
}

function normalizeCreds(obj) {
  if (!obj || typeof obj !== "object") return null;
  const apiKey = String(obj.apiKey || obj.okxApiKey || "").trim();
  const secretKey = String(obj.secretKey || obj.okxSecretKey || "").trim();
  const passphrase = String(obj.passphrase || obj.okxPassphrase || "").trim();
  if (!apiKey || !secretKey || !passphrase) return null;
  return { apiKey, secretKey, passphrase };
}

function resolveOverrides(request, bodyCreds, identity) {
  const fromHeader = overridesFromRequest(request);
  if (fromHeader?.apiKey && fromHeader?.secretKey && fromHeader?.passphrase) {
    return fromHeader;
  }
  if (bodyCreds) return bodyCreds;
  const stored =
    getOwnerCreds(identity?.sub) ||
    (identity?.simulated ? getPrimaryCreds() : null) ||
    getPrimaryCreds();
  if (stored) {
    return {
      apiKey: stored.apiKey,
      secretKey: stored.secretKey,
      passphrase: stored.passphrase,
    };
  }
  return null;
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
          "User-Agent": "WhaleBuyMonitor/1.13",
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
    req.setTimeout(10000, () => {
      req.destroy();
      reject(new Error("okx_timeout"));
    });
    req.end();
  });
}

export async function handleOkxStatus(request) {
  ensureWatchStarted();
  const gate = await requireOwner(request);
  if (!gate.ok) return gate.response;
  const overrides = resolveOverrides(request, null, gate.identity);
  return withSecretOverridesAsync(overrides, async () =>
    json(200, {
      code: "0",
      connected: hasOkxCreds(),
      mode: hasOkxCreds() ? "live" : "sample",
      watch: getWatchSettings(),
      env: okxEnvFlags(),
    })
  );
}

export async function handleOkxAccount(request) {
  ensureWatchStarted();
  const gate = await requireOwner(request);
  if (!gate.ok) return gate.response;
  let bodyCreds = null;
  if ((request.method || "GET").toUpperCase() === "POST") {
    try {
      bodyCreds = normalizeCreds(await readJsonBody(request));
      if (bodyCreds && gate.identity?.sub) {
        setOwnerCreds(gate.identity.sub, bodyCreds);
      }
    } catch (e) {
      if (String(e.message) === "body_too_large") {
        return json(413, { code: "1", msg: "body_too_large" });
      }
      return json(400, { code: "1", msg: "bad_json" });
    }
  }
  const overrides = resolveOverrides(request, bodyCreds, gate.identity);
  return withSecretOverridesAsync(overrides, async () => json(200, await getAccountBundle()));
}

export async function handleOkxCredentials(request) {
  ensureWatchStarted();
  const gate = await requireOwner(request);
  if (!gate.ok) return gate.response;
  if (!sameOriginOrPrivate(request)) {
    return json(403, { code: "403", msg: "forbidden", reason: "bad_origin" });
  }
  const method = (request.method || "GET").toUpperCase();
  if (method === "DELETE") {
    clearOwnerCreds(gate.identity.sub);
    return json(200, { code: "0", cleared: true });
  }
  if (method !== "POST") {
    const stored = getOwnerCreds(gate.identity.sub) || getPrimaryCreds();
    return json(200, {
      code: "0",
      saved: Boolean(stored),
      env: okxEnvFlags(),
    });
  }
  let body = {};
  try {
    body = await readJsonBody(request);
  } catch (e) {
    if (String(e.message) === "body_too_large") {
      return json(413, { code: "1", msg: "body_too_large" });
    }
    return json(400, { code: "1", msg: "bad_json" });
  }
  const creds = normalizeCreds(body);
  if (!creds) {
    return json(400, { code: "1", msg: "need apiKey, secretKey, passphrase" });
  }
  setOwnerCreds(gate.identity.sub, creds);
  const bundle = await withSecretOverridesAsync(creds, async () => getAccountBundle());
  return json(200, { code: "0", saved: true, account: bundle });
}

export async function handleOkxPositions(request) {
  ensureWatchStarted();
  const gate = await requireOwner(request);
  if (!gate.ok) return gate.response;
  const overrides = resolveOverrides(request, null, gate.identity);
  return withSecretOverridesAsync(overrides, async () => json(200, await getPositions()));
}

export async function handleOkxOrders(request) {
  ensureWatchStarted();
  const gate = await requireOwner(request);
  if (!gate.ok) return gate.response;
  const overrides = resolveOverrides(request, null, gate.identity);
  return withSecretOverridesAsync(overrides, async () => json(200, await getPendingOrders()));
}

export async function handleOkxTrades(request) {
  ensureWatchStarted();
  const u = new URL(request.url);
  const instId = (u.searchParams.get("instId") || "MMT-USDT").toUpperCase();
  const limit = u.searchParams.get("limit") || "100";
  const raw = await proxyPublicTrades(instId, limit);
  return new Response(raw, {
    status: 200,
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
    },
  });
}

export async function handleWatchSettingsGet(request) {
  ensureWatchStarted();
  const gate = await requireOwner(request);
  if (!gate.ok) return gate.response;
  return json(200, { code: "0", data: getWatchSettings() });
}

export async function handleWatchSettingsPost(request) {
  ensureWatchStarted();
  const gate = await requireOwner(request);
  if (!gate.ok) return gate.response;
  if (!sameOriginOrPrivate(request)) {
    return json(403, { code: "403", msg: "forbidden", reason: "bad_origin" });
  }
  let body = {};
  try {
    body = await readJsonBody(request);
  } catch (_) {
    body = {};
  }
  return json(200, { code: "0", data: updateWatchSettings(body || {}) });
}

export async function handleWatchEvents(request) {
  ensureWatchStarted();
  const gate = await requireOwner(request);
  if (!gate.ok) return gate.response;
  return json(200, { code: "0", data: getRecentEvents() });
}

export async function handleWatchTestPush(request) {
  ensureWatchStarted();
  const gate = await requireOwner(request);
  if (!gate.ok) return gate.response;
  if (!sameOriginOrPrivate(request)) {
    return json(403, { code: "403", msg: "forbidden", reason: "bad_origin" });
  }
  const result = await sendTestPush();
  return json(200, { code: "0", data: result });
}

/** Dispatch for local Node adapter and catch-all web entry. */
export async function dispatchApi(request) {
  const u = new URL(request.url);
  const method = (request.method || "GET").toUpperCase();
  const p = u.pathname;

  if (p === "/api/okx/status" && method === "GET") return handleOkxStatus(request);
  if (p === "/api/okx/account" && (method === "GET" || method === "POST")) {
    return handleOkxAccount(request);
  }
  if (p === "/api/okx/credentials") return handleOkxCredentials(request);
  if (p === "/api/okx/positions" && method === "GET") return handleOkxPositions(request);
  if (p === "/api/okx/orders" && method === "GET") return handleOkxOrders(request);
  if (p === "/api/okx/trades" && method === "GET") return handleOkxTrades(request);
  if (p === "/api/watch/settings" && method === "GET") return handleWatchSettingsGet(request);
  if (p === "/api/watch/settings" && method === "POST") return handleWatchSettingsPost(request);
  if (p === "/api/watch/events" && method === "GET") return handleWatchEvents(request);
  if (p === "/api/watch/test-push" && method === "POST") return handleWatchTestPush(request);
  return json(404, { code: "1", msg: "not_found", path: p });
}
