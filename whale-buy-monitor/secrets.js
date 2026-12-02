/**
 * Runtime secret reads via node:process so bundlers cannot empty them.
 */
import nodeProcess from "node:process";

function runtimeEnv() {
  return nodeProcess.env || {};
}

function read(name) {
  try {
    const env = runtimeEnv();
    const raw = env[name] ?? "";
    return typeof raw === "string" ? raw.trim() : "";
  } catch (_) {
    return "";
  }
}

export function getOkxApiKey() {
  return read("OKX_API_KEY");
}

export function getOkxSecretKey() {
  return read("OKX_SECRET_KEY");
}

export function getOkxPassphrase() {
  return read("OKX_PASSPHRASE");
}

export function getNtfyTopic() {
  return read("NTFY_TOPIC");
}

export function getOkxApiHost() {
  return (read("OKX_API_HOST") || "www.okx.com").replace(/^https?:\/\//, "");
}

export function isOkxSimulated() {
  return /^(1|true|yes)$/i.test(read("OKX_SIMULATED_TRADING"));
}

export function hasOkxCreds() {
  return Boolean(getOkxApiKey() && getOkxSecretKey() && getOkxPassphrase());
}

export function okxEnvFlags() {
  const names = Object.keys(runtimeEnv())
    .filter((k) => /^(OKX_|NTFY_|CURSOR_APP)/i.test(k))
    .sort();
  return {
    hasApiKey: Boolean(getOkxApiKey()),
    hasSecretKey: Boolean(getOkxSecretKey()),
    hasPassphrase: Boolean(getOkxPassphrase()),
    hasNtfy: Boolean(getNtfyTopic()),
    simulated: isOkxSimulated(),
    host: getOkxApiHost(),
    hasCursorAppId: Boolean(read("CURSOR_APP_ID")),
    envNames: names,
  };
}
