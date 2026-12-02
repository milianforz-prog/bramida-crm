/**
 * Server-side multi-symbol whale + position watcher.
 * Sends iPhone pushes via ntfy when NTFY_TOPIC (or runtime topic) is set.
 */
import https from "node:https";
import crypto from "node:crypto";

const DEFAULT_SYMBOLS = ["PIEVERSE-USDT-SWAP", "MMT-USDT", "BTC-USDT"];

/** @type {{
 *  symbols: string[],
 *  whaleUsd: number,
 *  clusterSec: number,
 *  clusterUsd: number,
 *  ntfyTopic: string,
 *  ntfyServer: string,
 *  positionPollSec: number,
 * }} */
let settings = {
  symbols: [...DEFAULT_SYMBOLS],
  whaleUsd: 200,
  clusterSec: 60,
  clusterUsd: 800,
  ntfyTopic: (process.env.NTFY_TOPIC || "").trim(),
  ntfyServer: (process.env.NTFY_SERVER || "https://ntfy.sh").replace(/\/$/, ""),
  positionPollSec: 20,
};

/** @type {Map<string, {ts:number, side:string, px:number, sz:number, usd:number, tradeId:string, instId:string}>[]} */
const whalesByInst = new Map();
/** @type {Map<string, number>} */
const lastTradeTs = new Map();
/** @type {Map<string, string>} */
const alertCooldown = new Map();
/** @type {Map<string, {pos:string, avgPx:string, upl:string}>} */
const lastPositions = new Map();
/** @type {Array<object>} */
const recentEvents = [];

let tradeTimer = null;
let posTimer = null;
let started = false;

function hasOkxCreds() {
  return Boolean(
    process.env.OKX_API_KEY &&
      process.env.OKX_SECRET_KEY &&
      process.env.OKX_PASSPHRASE
  );
}

function httpsJson(url, headers = {}, method = "GET", body = null) {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    const req = https.request(
      {
        hostname: u.hostname,
        path: u.pathname + u.search,
        method,
        headers: {
          "User-Agent": "WhaleBuyMonitor/1.3",
          Accept: "application/json",
          ...headers,
        },
      },
      (res) => {
        let raw = "";
        res.on("data", (c) => (raw += c));
        res.on("end", () => {
          try {
            resolve({ status: res.statusCode || 0, json: raw ? JSON.parse(raw) : null, raw });
          } catch (e) {
            reject(e);
          }
        });
      }
    );
    req.on("error", reject);
    req.setTimeout(12000, () => {
      req.destroy();
      reject(new Error("timeout"));
    });
    if (body) req.write(body);
    req.end();
  });
}

async function ntfy(title, message, tags = "warning") {
  const topic = settings.ntfyTopic;
  if (!topic) return { sent: false, reason: "no_topic" };
  const url = `${settings.ntfyServer}/${encodeURIComponent(topic)}`;
  try {
    await httpsJson(
      url,
      {
        Title: title,
        Priority: "high",
        Tags: tags,
        "Content-Type": "text/plain; charset=utf-8",
      },
      "POST",
      message
    );
    return { sent: true };
  } catch (e) {
    return { sent: false, reason: String(e && e.message ? e.message : e) };
  }
}

function pushEvent(ev) {
  recentEvents.unshift({ ...ev, at: Date.now() });
  if (recentEvents.length > 80) recentEvents.pop();
}

function cooldownOk(key, ms) {
  const now = Date.now();
  const until = Number(alertCooldown.get(key) || 0);
  if (now < until) return false;
  alertCooldown.set(key, now + ms);
  return true;
}

async function emitAlert(kind, title, detail, instId) {
  pushEvent({ kind, title, detail, instId });
  const tag = kind.includes("sell") ? "red_circle" : kind.includes("buy") ? "green_circle" : "bell";
  await ntfy(title, detail, tag);
}

function money(n) {
  if (!Number.isFinite(n)) return "$0";
  const abs = Math.abs(n);
  const sign = n < 0 ? "-" : "";
  if (abs >= 1000) return `${sign}$${(abs / 1000).toFixed(2)}k`;
  return `${sign}$${abs.toFixed(0)}`;
}

async function pollTrades(instId) {
  const url = `https://www.okx.com/api/v5/market/trades?instId=${encodeURIComponent(instId)}&limit=50`;
  const { json } = await httpsJson(url);
  if (!json || json.code !== "0" || !Array.isArray(json.data)) return;
  const rows = [...json.data].reverse();
  const minTs = lastTradeTs.get(instId) || 0;
  let maxTs = minTs;
  if (!whalesByInst.has(instId)) whalesByInst.set(instId, []);
  const bucket = whalesByInst.get(instId);

  for (const t of rows) {
    const ts = Number(t.ts);
    if (!(ts > minTs)) continue;
    maxTs = Math.max(maxTs, ts);
    const px = Number(t.px);
    const sz = Number(t.sz);
    const side = String(t.side || "").toLowerCase();
    if (!Number.isFinite(px) || !Number.isFinite(sz)) continue;
    const usd = px * sz;
    if (usd < settings.whaleUsd) continue;
    if (side !== "buy" && side !== "sell") continue;
    const trade = {
      ts,
      side,
      px,
      sz,
      usd,
      tradeId: String(t.tradeId || `${ts}-${px}-${sz}`),
      instId,
    };
    if (bucket.some((x) => x.tradeId === trade.tradeId)) continue;
    bucket.push(trade);
  }
  if (maxTs > minTs) lastTradeTs.set(instId, maxTs);

  const keepFrom = Date.now() - 5 * 60 * 1000;
  while (bucket.length && bucket[0].ts < keepFrom) bucket.shift();

  const windowFrom = Date.now() - settings.clusterSec * 1000;
  for (const side of ["buy", "sell"]) {
    const cluster = bucket.filter((x) => x.side === side && x.ts >= windowFrom);
    const sum = cluster.reduce((s, x) => s + x.usd, 0);
    if (sum >= settings.clusterUsd && cooldownOk(`${instId}:${side}:cluster`, 20000)) {
      const title = side === "buy" ? `Киты скупают ${instId}` : `Киты продают ${instId}`;
      const detail = `${money(sum)} за ${settings.clusterSec}с · ${cluster.length} сделок`;
      await emitAlert(`whale_${side}`, title, detail, instId);
    }
  }
}

async function okxPrivateGet(requestPath) {
  const timestamp = new Date().toISOString();
  const prehash = `${timestamp}GET${requestPath}`;
  const sign = crypto
    .createHmac("sha256", process.env.OKX_SECRET_KEY)
    .update(prehash)
    .digest("base64");
  const { json } = await httpsJson(`https://www.okx.com${requestPath}`, {
    "OK-ACCESS-KEY": process.env.OKX_API_KEY,
    "OK-ACCESS-SIGN": sign,
    "OK-ACCESS-TIMESTAMP": timestamp,
    "OK-ACCESS-PASSPHRASE": process.env.OKX_PASSPHRASE,
    "Content-Type": "application/json",
  });
  return json;
}

async function pollPositions() {
  if (!hasOkxCreds()) return;
  const json = await okxPrivateGet("/api/v5/account/positions?instType=SWAP");
  if (!json || json.code !== "0" || !Array.isArray(json.data)) return;
  for (const p of json.data) {
    const pos = Number(p.pos);
    if (!pos) {
      if (lastPositions.has(p.instId) && cooldownOk(`pos-close:${p.instId}`, 60000)) {
        await emitAlert("position_closed", `Позиция закрыта ${p.instId}`, "Размер стал 0", p.instId);
        lastPositions.delete(p.instId);
      }
      continue;
    }
    const prev = lastPositions.get(p.instId);
    const upl = Number(p.upl || 0);
    const avg = Number(p.avgPx || 0);
    lastPositions.set(p.instId, { pos: String(p.pos), avgPx: String(p.avgPx), upl: String(p.upl) });

    if (!prev && cooldownOk(`pos-open:${p.instId}`, 60000)) {
      await emitAlert(
        "position_open",
        `Позиция ${p.posSide || ""} ${p.instId}`,
        `${p.pos} @ ${p.avgPx} · ${p.lever || "?"}x`,
        p.instId
      );
    }

    // Rough “important PnL” nudge: ±3% of notional
    const notional = Math.abs(pos) * (avg || 0);
    if (notional > 0 && Math.abs(upl) / notional >= 0.03 && cooldownOk(`pnl:${p.instId}:${upl >= 0 ? "up" : "dn"}`, 120000)) {
      await emitAlert(
        upl >= 0 ? "position_pnl_up" : "position_pnl_down",
        `PnL ${upl >= 0 ? "+" : ""}${upl.toFixed(2)} USDT · ${p.instId}`,
        `${p.posSide || ""} ${p.pos} @ ${p.avgPx}`,
        p.instId
      );
    }
  }
}

async function tickTrades() {
  for (const sym of settings.symbols) {
    try {
      await pollTrades(sym);
    } catch (_) {
      /* ignore one symbol */
    }
  }
}

export function getWatchSettings() {
  return {
    ...settings,
    ntfyConfigured: Boolean(settings.ntfyTopic),
    watching: started,
    symbols: [...settings.symbols],
  };
}

export function getRecentEvents() {
  return recentEvents.slice(0, 40);
}

export function updateWatchSettings(patch = {}) {
  if (Array.isArray(patch.symbols)) {
    settings.symbols = patch.symbols
      .map((s) => String(s || "").trim().toUpperCase())
      .filter(Boolean)
      .slice(0, 12);
  }
  if (patch.whaleUsd != null) settings.whaleUsd = Math.max(20, Number(patch.whaleUsd) || settings.whaleUsd);
  if (patch.clusterSec != null) settings.clusterSec = Math.max(5, Number(patch.clusterSec) || settings.clusterSec);
  if (patch.clusterUsd != null) settings.clusterUsd = Math.max(50, Number(patch.clusterUsd) || settings.clusterUsd);
  if (typeof patch.ntfyTopic === "string") {
    // Allow UI to set topic only if env secret is empty (env wins).
    if (!(process.env.NTFY_TOPIC || "").trim()) {
      settings.ntfyTopic = patch.ntfyTopic.trim();
    }
  }
  return getWatchSettings();
}

export function startWatchEngine() {
  if (started) return;
  started = true;
  // Seed env topic
  if ((process.env.NTFY_TOPIC || "").trim()) {
    settings.ntfyTopic = process.env.NTFY_TOPIC.trim();
  }
  tickTrades();
  pollPositions().catch(() => {});
  tradeTimer = setInterval(() => {
    tickTrades().catch(() => {});
  }, 4000);
  posTimer = setInterval(() => {
    pollPositions().catch(() => {});
  }, Math.max(10, settings.positionPollSec) * 1000);
}

export async function sendTestPush() {
  return ntfy("Whale Monitor", "Тестовый пуш: мониторинг подключен", "white_check_mark");
}
