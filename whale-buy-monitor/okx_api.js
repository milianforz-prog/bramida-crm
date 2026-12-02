import https from "node:https";
import crypto from "node:crypto";

const OKX_HOST = (process.env.OKX_API_HOST || "www.okx.com").replace(/^https?:\/\//, "");
const SIMULATED = /^(1|true|yes)$/i.test(String(process.env.OKX_SIMULATED_TRADING || ""));
const REQ_TIMEOUT_MS = 8000;

export function hasOkxCreds() {
  return Boolean(
    process.env.OKX_API_KEY &&
      process.env.OKX_SECRET_KEY &&
      process.env.OKX_PASSPHRASE
  );
}

export function okxEnvFlags() {
  return {
    hasApiKey: Boolean(process.env.OKX_API_KEY),
    hasSecretKey: Boolean(process.env.OKX_SECRET_KEY),
    hasPassphrase: Boolean(process.env.OKX_PASSPHRASE),
    hasNtfy: Boolean(process.env.NTFY_TOPIC),
    simulated: SIMULATED,
    host: OKX_HOST,
  };
}

function request(method, requestPath, bodyObj = null) {
  return new Promise((resolve) => {
    if (!hasOkxCreds()) {
      resolve({
        code: "0",
        sample: true,
        msg: "OKX secrets missing in runtime",
        data: [],
      });
      return;
    }

    const body = bodyObj ? JSON.stringify(bodyObj) : "";
    const timestamp = new Date().toISOString();
    const prehash = `${timestamp}${method}${requestPath}${body}`;
    const sign = crypto
      .createHmac("sha256", process.env.OKX_SECRET_KEY)
      .update(prehash)
      .digest("base64");

    const headers = {
      "OK-ACCESS-KEY": process.env.OKX_API_KEY,
      "OK-ACCESS-SIGN": sign,
      "OK-ACCESS-TIMESTAMP": timestamp,
      "OK-ACCESS-PASSPHRASE": process.env.OKX_PASSPHRASE,
      Accept: "application/json",
      "User-Agent": "WhaleBuyMonitor/1.6",
    };
    if (SIMULATED) headers["x-simulated-trading"] = "1";
    if (body) {
      headers["Content-Type"] = "application/json";
      headers["Content-Length"] = Buffer.byteLength(body);
    }

    const req = https.request(
      {
        hostname: OKX_HOST,
        path: requestPath,
        method,
        headers,
      },
      (res) => {
        let raw = "";
        res.on("data", (c) => (raw += c));
        res.on("end", () => {
          try {
            const json = JSON.parse(raw || "{}");
            resolve({
              ...json,
              httpStatus: res.statusCode || 0,
              sample: false,
              path: requestPath,
            });
          } catch (e) {
            resolve({
              code: "1",
              msg: `bad_json_${res.statusCode}`,
              detail: String(raw).slice(0, 200),
              data: [],
              sample: false,
              path: requestPath,
            });
          }
        });
      }
    );
    req.on("error", (e) => {
      resolve({
        code: "1",
        msg: String(e.message || e),
        data: [],
        sample: false,
        path: requestPath,
      });
    });
    req.setTimeout(REQ_TIMEOUT_MS, () => {
      req.destroy();
      resolve({
        code: "1",
        msg: "okx_timeout",
        data: [],
        sample: false,
        path: requestPath,
      });
    });
    if (body) req.write(body);
    req.end();
  });
}

function explainOkx(code, msg) {
  const c = String(code || "");
  const hints = {
    50111: "Неверный API Key",
    50113: "Неверная подпись (Secret Key)",
    50114: "Неверный Passphrase",
    50110: "IP сервера приложения не в whitelist ключа OKX — уберите IP-ограничение или добавьте egress",
    50119: "API key не существует / удалён",
    50105: "Проблема с timestamp",
    50104: "Timestamp устарел",
    51010: "Нет права Read на этот эндпоинт",
  };
  const hint = hints[c];
  if (hint) return `${hint}${msg ? ` · ${msg}` : ""} (${c})`;
  if (msg) return `${msg}${c ? ` (${c})` : ""}`;
  return c ? `OKX error ${c}` : "";
}

function dedupeBy(rows, keyFn) {
  const seen = new Set();
  const out = [];
  for (const row of rows) {
    const k = keyFn(row);
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(row);
  }
  return out;
}

export async function probeAuth() {
  return request("GET", "/api/v5/account/balance");
}

export async function getPositions() {
  const all = await request("GET", "/api/v5/account/positions");
  if (String(all.code) === "0" && Array.isArray(all.data)) {
    const open = all.data.filter((p) => Number(p.pos) !== 0);
    return { ...all, data: open, count: open.length };
  }
  const swap = await request("GET", "/api/v5/account/positions?instType=SWAP");
  if (String(swap.code) === "0" && Array.isArray(swap.data)) {
    const open = swap.data.filter((p) => Number(p.pos) !== 0);
    return { ...swap, data: open, count: open.length };
  }
  return all;
}

export async function getPendingOrders() {
  const paths = [
    "/api/v5/trade/orders-pending",
    "/api/v5/trade/orders-pending?instType=SWAP",
    "/api/v5/trade/orders-algo-pending?ordType=conditional",
    "/api/v5/trade/orders-algo-pending?ordType=oco",
    "/api/v5/trade/orders-algo-pending?ordType=trigger",
  ];
  const results = await Promise.all(paths.map((p) => request("GET", p)));
  const lists = [];
  let lastErr = null;
  for (const res of results) {
    if (String(res.code) === "0" && Array.isArray(res.data)) {
      const mapped = res.data.map((o) =>
        String(res.path || "").includes("algo")
          ? {
              ...o,
              side: o.side || o.posSide || "",
              state: o.state || "algo",
              _algo: true,
              ordType: o.ordType || "algo",
            }
          : o
      );
      lists.push(...mapped);
    } else if (String(res.code) !== "0") {
      lastErr = res;
    }
  }
  const merged = dedupeBy(lists, (o) => String(o.ordId || o.algoId || JSON.stringify(o)));
  if (!merged.length && lastErr) return lastErr;
  return { code: "0", msg: "", sample: false, data: merged, count: merged.length };
}

export async function getRecentFills() {
  const paths = [
    "/api/v5/trade/fills?limit=50",
    "/api/v5/trade/fills?instType=SWAP&limit=40",
    "/api/v5/trade/fills-history?instType=SWAP&limit=30",
  ];
  const results = await Promise.all(paths.map((p) => request("GET", p)));
  const lists = [];
  let lastErr = null;
  for (const res of results) {
    if (String(res.code) === "0" && Array.isArray(res.data)) {
      lists.push(...res.data);
    } else if (String(res.code) !== "0") {
      lastErr = res;
    }
  }
  const merged = dedupeBy(
    lists,
    (f) => String(f.tradeId || f.fillId || `${f.instId}:${f.ts}:${f.fillPx}:${f.fillSz}`)
  );
  merged.sort((a, b) => Number(b.ts || 0) - Number(a.ts || 0));
  if (!merged.length && lastErr) return lastErr;
  return {
    code: "0",
    msg: "",
    sample: false,
    data: merged.slice(0, 40),
    count: merged.length,
  };
}

export async function getAccountBundle() {
  const env = okxEnvFlags();
  if (!hasOkxCreds()) {
    return {
      code: "0",
      sample: true,
      connected: false,
      msg: "OKX secrets missing",
      env,
      positions: [],
      orders: [],
      fills: [],
    };
  }

  const auth = await probeAuth();
  if (String(auth.code) !== "0") {
    return {
      code: "1",
      connected: true,
      sample: false,
      simulated: SIMULATED,
      msg: explainOkx(auth.code, auth.msg),
      env,
      positionsCode: auth.code,
      positionsMsg: auth.msg || "",
      ordersCode: auth.code,
      fillsCode: auth.code,
      fillsMsg: auth.msg || "",
      positions: [],
      orders: [],
      fills: [],
    };
  }

  const [positions, orders, fills] = await Promise.all([
    getPositions(),
    getPendingOrders(),
    getRecentFills(),
  ]);

  const errParts = [];
  if (String(positions.code) !== "0") errParts.push(`pos: ${explainOkx(positions.code, positions.msg)}`);
  if (String(orders.code) !== "0") errParts.push(`ord: ${explainOkx(orders.code, orders.msg)}`);
  if (String(fills.code) !== "0") errParts.push(`fills: ${explainOkx(fills.code, fills.msg)}`);

  return {
    code: errParts.length ? "1" : "0",
    connected: true,
    sample: false,
    simulated: SIMULATED,
    msg: errParts.join(" · "),
    env,
    positionsCode: positions.code,
    positionsMsg: positions.msg || "",
    ordersCode: orders.code,
    fillsCode: fills.code,
    fillsMsg: fills.msg || "",
    positions: Array.isArray(positions.data) ? positions.data : [],
    orders: Array.isArray(orders.data) ? orders.data : [],
    fills: Array.isArray(fills.data) ? fills.data : [],
  };
}
