/**
 * Runtime secret reads.
 * Priority: per-request overrides (owner-entered, session) → process.env (Cursor Apps secrets).
 */
import nodeProcess from "node:process";

/** @type {{ apiKey?: string, secretKey?: string, passphrase?: string, ntfyTopic?: string } | null} */
let requestOverrides = null;

function runtimeEnv() {
  return nodeProcess.env || {};
}

function readEnv(name) {
  try {
    const raw = runtimeEnv()[name] ?? "";
    return typeof raw === "string" ? raw.trim() : "";
  } catch (_) {
    return "";
  }
}

export function withSecretOverrides(overrides, fn) {
  const prev = requestOverrides;
  requestOverrides = overrides && typeof overrides === "object" ? overrides : null;
  try {
    return fn();
  } finally {
    requestOverrides = prev;
  }
}

export async function withSecretOverridesAsync(overrides, fn) {
  const prev = requestOverrides;
  requestOverrides = overrides && typeof overrides === "object" ? overrides : null;
  try {
    return await fn();
  } finally {
    requestOverrides = prev;
  }
}

export function getOkxApiKey() {
  return String(requestOverrides?.apiKey || readEnv("OKX_API_KEY") || "").trim();
}

export function getOkxSecretKey() {
  return String(requestOverrides?.secretKey || readEnv("OKX_SECRET_KEY") || "").trim();
}

export function getOkxPassphrase() {
  return String(requestOverrides?.passphrase || readEnv("OKX_PASSPHRASE") || "").trim();
}

export function getNtfyTopic() {
  return String(requestOverrides?.ntfyTopic || readEnv("NTFY_TOPIC") || "").trim();
}

export function getOkxApiHost() {
  return (readEnv("OKX_API_HOST") || "www.okx.com").replace(/^https?:\/\//, "");
}

export function isOkxSimulated() {
  return /^(1|true|yes)$/i.test(readEnv("OKX_SIMULATED_TRADING"));
}

export function hasOkxCreds() {
  return Boolean(getOkxApiKey() && getOkxSecretKey() && getOkxPassphrase());
}

export function okxEnvFlags() {
  const names = Object.keys(runtimeEnv())
    .filter((k) => /^(OKX_|NTFY_|CURSOR_APP|DATABASE_URL|PORT|VERCEL)/i.test(k))
    .sort();
  const fromSession = Boolean(
    requestOverrides?.apiKey && requestOverrides?.secretKey && requestOverrides?.passphrase
  );
  return {
    hasApiKey: Boolean(getOkxApiKey()),
    hasSecretKey: Boolean(getOkxSecretKey()),
    hasPassphrase: Boolean(getOkxPassphrase()),
    hasNtfy: Boolean(getNtfyTopic()),
    simulated: isOkxSimulated(),
    host: getOkxApiHost(),
    hasCursorAppId: Boolean(readEnv("CURSOR_APP_ID")),
    hasDatabaseUrl: Boolean(readEnv("DATABASE_URL")),
    envKeyCount: Object.keys(runtimeEnv()).length,
    source: fromSession ? "session" : hasOkxCreds() ? "env" : "none",
    envNames: names,
  };
}

/** Pull owner-supplied OKX headers (never log these). */
export function overridesFromRequest(request) {
  const h = request?.headers;
  if (!h) return null;
  const get = (name) => {
    if (typeof h.get === "function") return String(h.get(name) || "").trim();
    const key = Object.keys(h).find((k) => k.toLowerCase() === name.toLowerCase());
    return key ? String(h[key] || "").trim() : "";
  };
  const apiKey = get("x-okx-api-key");
  const secretKey = get("x-okx-secret-key");
  const passphrase = get("x-okx-passphrase");
  if (!apiKey && !secretKey && !passphrase) return null;
  return { apiKey, secretKey, passphrase };
}
