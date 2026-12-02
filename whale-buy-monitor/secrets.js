/**
 * Runtime secret reads. Always use dynamic key access so Next cannot
 * inline empty values at build time, and trim whitespace from dashboard pastes.
 */
function read(name) {
  try {
    const env = process.env;
    const raw = env[name] ?? env[String(name)] ?? "";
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
  const names = Object.keys(process.env || {})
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
    // Names only — never values — so we can see if the host injects anything.
    envNames: names,
  };
}
