/**
 * Owner OKX credentials kept in-process (+ best-effort local file).
 * Used when Cursor Apps does not inject OKX_* into process.env.
 * Never log values.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const FILE = path.join(__dirname, ".okx-owner-creds.json");

/** @type {Map<string, { apiKey: string, secretKey: string, passphrase: string, savedAt: number }>} */
const mem = new Map();

function loadFile() {
  try {
    const raw = fs.readFileSync(FILE, "utf8");
    const data = JSON.parse(raw);
    if (!data || typeof data !== "object") return;
    for (const [k, v] of Object.entries(data)) {
      if (!v || typeof v !== "object") continue;
      const apiKey = String(v.apiKey || "").trim();
      const secretKey = String(v.secretKey || "").trim();
      const passphrase = String(v.passphrase || "").trim();
      if (apiKey && secretKey && passphrase) {
        mem.set(k, { apiKey, secretKey, passphrase, savedAt: Number(v.savedAt || Date.now()) });
      }
    }
  } catch (_) {
    /* missing / unreadable */
  }
}

function saveFile() {
  try {
    const obj = Object.fromEntries(mem.entries());
    fs.writeFileSync(FILE, JSON.stringify(obj), { mode: 0o600 });
  } catch (_) {
    /* ignore */
  }
}

loadFile();

export function setOwnerCreds(ownerSub, creds) {
  if (!ownerSub) return false;
  const apiKey = String(creds?.apiKey || "").trim();
  const secretKey = String(creds?.secretKey || "").trim();
  const passphrase = String(creds?.passphrase || "").trim();
  if (!apiKey || !secretKey || !passphrase) return false;
  mem.set(ownerSub, { apiKey, secretKey, passphrase, savedAt: Date.now() });
  saveFile();
  return true;
}

export function clearOwnerCreds(ownerSub) {
  if (!ownerSub) return;
  mem.delete(ownerSub);
  saveFile();
}

export function getOwnerCreds(ownerSub) {
  if (!ownerSub) return null;
  return mem.get(ownerSub) || null;
}

export function anyOwnerCreds() {
  return mem.size > 0;
}

/** First stored creds — private single-owner apps. */
export function getPrimaryCreds() {
  for (const v of mem.values()) return v;
  return null;
}
