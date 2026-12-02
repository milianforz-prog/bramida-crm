/**
 * Bind mutating watch/account controls to the app owner.
 * Owner is APP_OWNER_SUB if set, else the first verified person who hits a gated route.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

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

// Prefer explicit env; else a previously persisted owner. Never auto-claim from
// whichever viewer hits an owner route first on a shared/team deployment.
let ownerSub = (process.env.APP_OWNER_SUB || "").trim() || readStoredOwner();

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
  // Local simulated viewer is always the owner for development.
  if (identity.simulated) {
    if (!ownerSub && identity.sub) claimOwner(identity.sub);
    return true;
  }

  // Private single-owner apps: if no owner is configured yet, the first verified
  // person may claim once — only when app visibility is private (not team).
  const canAutoClaim =
    !ownerSub &&
    identity.kind === "person" &&
    identity.appVisibility === "private";

  if (identity.kind === "person") {
    if (canAutoClaim) {
      claimOwner(identity.sub);
      return true;
    }
    if (!ownerSub) return false;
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
