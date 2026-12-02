import { readFileSync } from "node:fs";
import path from "node:path";
import Script from "next/script";
import { headers } from "next/headers";
import { connection } from "next/server";
import { getIdentity } from "../cursor/identity.js";
import { isAppOwner } from "../owner_gate.js";
import { getAccountBundle } from "../okx_api.js";
import { ensureWatchStarted } from "../api_handlers.js";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

function readIndexBody() {
  const file = path.join(process.cwd(), "public", "index.html");
  const raw = readFileSync(file, "utf8");
  const bodyMatch = raw.match(/<body[^>]*>([\s\S]*)<\/body>/i);
  const body = bodyMatch ? bodyMatch[1] : raw;
  return body.replace(/<script\b[\s\S]*?<\/script>/gi, "").trim();
}

async function loadBootAccount() {
  try {
    // Force request-time evaluation so runtime secrets are visible.
    await connection();
    ensureWatchStarted();
    const h = await headers();
    const headerObj = Object.fromEntries(h.entries());
    const identity = await getIdentity({ headers: headerObj });
    if (!identity.verified) {
      return {
        code: "401",
        msg: "unauthorized",
        reason: identity.reason || "missing_identity",
        connected: false,
        sample: false,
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
        positions: [],
        orders: [],
        fills: [],
      };
    }
    return await getAccountBundle();
  } catch (e) {
    return {
      code: "1",
      msg: String(e && e.message ? e.message : e),
      connected: false,
      sample: false,
      positions: [],
      orders: [],
      fills: [],
    };
  }
}

export default async function Page() {
  const bodyHtml = readIndexBody();
  const bootAccount = await loadBootAccount();
  const bootJson = JSON.stringify(bootAccount).replace(/</g, "\\u003c");

  return (
    <>
      <script
        id="boot-account"
        type="application/json"
        dangerouslySetInnerHTML={{ __html: bootJson }}
      />
      <div dangerouslySetInnerHTML={{ __html: bodyHtml }} />
      <Script src="/app.js?v=1.10" strategy="afterInteractive" />
    </>
  );
}
