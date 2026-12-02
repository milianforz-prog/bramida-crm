/**
 * Bind mutating watch/account controls to the app owner.
 * Owner is APP_OWNER_SUB if set, else the first verified person who hits a gated route.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import nodeProcess from "node:process";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const STORE = path.join(__dirname, ".owner-sub");

function readStoredOwner() {
  try {
    const raw = fs.readFileSync(STORE, "utf8").trim();
    return raw || null;
  } catch (_) {
    return null;
  }
}

function writeStoredOwner(sub) {
  try {
    fs.writeFileSync(STORE, `${sub}\n`, { mode: 0o600 });
  } catch (_) {
    /* ignore persistence failures; in-memory still applies */
  }
}

function hasPlatformAppId() {
  return Boolean(String(nodeProcess.env.CURSOR_APP_ID || "").trim());
}

// Prefer explicit env; else a previously persisted owner.
let ownerSub = (nodeProcess.env.APP_OWNER_SUB || "").trim() || readStoredOwner();

export function getOwnerSub() {
  return ownerSub;
}

function claimOwner(sub) {
  if (!sub) return;
  ownerSub = sub;
  writeStoredOwner(sub);
}

/**
 * @param {object} identity verified identity from getIdentity
 * @returns {boolean}
 */
export function isAppOwner(identity) {
  if (!identity || !identity.verified) return false;

  // Simulated viewer is ONLY for local Node (no CURSOR_APP_ID).
  // On a published host the platform sets CURSOR_APP_ID — never treat sim as owner.
  if (identity.simulated) {
    if (hasPlatformAppId()) return false;
    if (!ownerSub && identity.sub) claimOwner(identity.sub);
    return true;
  }

  if (identity.kind === "person") {
    if (!ownerSub) {
      if (identity.appVisibility === "private") {
        claimOwner(identity.sub);
        return true;
      }
      return false;
    }
    return identity.sub === ownerSub;
  }

  if (identity.kind === "key") {
    if (!ownerSub) return false;
    const m = /^user:(\d+)$/.exec(ownerSub);
    const ownerUserId = m ? Number(m[1]) : 0;
    if (!ownerUserId) return false;
    return Number(identity.ownerUserId || 0) === ownerUserId;
  }

  return false;
}
