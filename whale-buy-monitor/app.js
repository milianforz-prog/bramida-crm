(() => {
  const WS_URL = "wss://ws.okx.com:443/ws/v5/public";
  // Prefer local proxy (server.py) to avoid browser CORS; fall back to OKX direct.
  const REST_TRADES_LOCAL = "/api/okx/trades";
  const REST_TRADES_DIRECT = "https://www.okx.com/api/v5/market/trades";

  const els = {
    symbol: document.getElementById("symbol"),
    whaleUsd: document.getElementById("whaleUsd"),
    clusterSec: document.getElementById("clusterSec"),
    clusterUsd: document.getElementById("clusterUsd"),
    soundOn: document.getElementById("soundOn"),
    startBtn: document.getElementById("startBtn"),
    stopBtn: document.getElementById("stopBtn"),
    connStatus: document.getElementById("connStatus"),
    connLabel: document.getElementById("connLabel"),
    lastPrice: document.getElementById("lastPrice"),
    buy5m: document.getElementById("buy5m"),
    sell5m: document.getElementById("sell5m"),
    net5m: document.getElementById("net5m"),
    clusterNow: document.getElementById("clusterNow"),
    clusterBar: document.getElementById("clusterBar"),
    alertBanner: document.getElementById("alertBanner"),
    alertTitle: document.getElementById("alertTitle"),
    alertDetail: document.getElementById("alertDetail"),
    alertsList: document.getElementById("alertsList"),
    tradesList: document.getElementById("tradesList"),
    alertCount: document.getElementById("alertCount"),
    tradeCount: document.getElementById("tradeCount"),
    accountMode: document.getElementById("accountMode"),
    positionsList: document.getElementById("positionsList"),
    ordersList: document.getElementById("ordersList"),
  };

  /** @type {WebSocket | null} */
  let ws = null;
  let pingTimer = null;
  let metricsTimer = null;
  let currentInst = "";
  let alertCooldownUntil = 0;

  /** @type {Array<{ts:number, side:string, px:number, sz:number, usd:number, tradeId:string}>} */
  const whaleTrades = [];
  /** @type {Array<{ts:number, usd:number, count:number, avgPx:number, instId:string}>} */
  const alerts = [];

  function money(n) {
    if (!Number.isFinite(n)) return "$0";
    const abs = Math.abs(n);
    const sign = n < 0 ? "-" : "";
    if (abs >= 1_000_000) return `${sign}$${(abs / 1_000_000).toFixed(2)}M`;
    if (abs >= 1_000) return `${sign}$${(abs / 1_000).toFixed(2)}k`;
    return `${sign}$${abs.toFixed(0)}`;
  }

  function fmtTime(ts) {
    return new Date(ts).toLocaleTimeString("ru-RU", {
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      timeZone: "Europe/Moscow",
    });
  }

  function setConn(state, label) {
    els.connStatus.dataset.state = state;
    els.connLabel.textContent = label;
  }

  function settings() {
    return {
      instId: String(els.symbol.value || "MMT-USDT").trim().toUpperCase(),
      whaleUsd: Math.max(50, Number(els.whaleUsd.value) || 1000),
      clusterSec: Math.max(5, Number(els.clusterSec.value) || 60),
      clusterUsd: Math.max(100, Number(els.clusterUsd.value) || 3000),
      sound: Boolean(els.soundOn.checked),
    };
  }

  function playBeep() {
    try {
      const ctx = new (window.AudioContext || window.webkitAudioContext)();
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.type = "triangle";
      o.frequency.value = 660;
      g.gain.value = 0.04;
      o.connect(g);
      g.connect(ctx.destination);
      o.start();
      setTimeout(() => {
        o.frequency.value = 880;
      }, 90);
      setTimeout(() => {
        o.stop();
        ctx.close();
      }, 220);
    } catch (_) {
      /* ignore */
    }
  }

  function prune(now) {
    const keepFrom = now - 5 * 60 * 1000;
    while (whaleTrades.length && whaleTrades[0].ts < keepFrom) whaleTrades.shift();
  }

  function renderMetrics() {
    const cfg = settings();
    const now = Date.now();
    prune(now);

    let buy = 0;
    let sell = 0;
    for (const t of whaleTrades) {
      if (t.side === "buy") buy += t.usd;
      else sell += t.usd;
    }
    const net = buy - sell;
    els.buy5m.textContent = money(buy);
    els.sell5m.textContent = money(sell);
    els.net5m.textContent = money(net);
    els.net5m.className = `m-value ${net >= 0 ? "buy" : "sell"}`;

    const windowFrom = now - cfg.clusterSec * 1000;
    const clusterBuys = whaleTrades.filter((t) => t.side === "buy" && t.ts >= windowFrom);
    const clusterUsd = clusterBuys.reduce((s, t) => s + t.usd, 0);
    els.clusterNow.textContent = money(clusterUsd);
    els.clusterNow.className = `m-value ${clusterUsd >= cfg.clusterUsd ? "hot" : "buy"}`;
    const pct = Math.min(100, (clusterUsd / cfg.clusterUsd) * 100);
    els.clusterBar.style.width = `${pct}%`;

    if (clusterUsd >= cfg.clusterUsd && now >= alertCooldownUntil) {
      fireClusterAlert(clusterBuys, clusterUsd, cfg);
    }
  }

  function fireClusterAlert(clusterBuys, clusterUsd, cfg) {
    const now = Date.now();
    alertCooldownUntil = now + Math.max(8_000, (cfg.clusterSec * 1000) / 3);
    const avgPx =
      clusterBuys.reduce((s, t) => s + t.px * t.usd, 0) /
      Math.max(1, clusterBuys.reduce((s, t) => s + t.usd, 0));
    const alert = {
      ts: now,
      usd: clusterUsd,
      count: clusterBuys.length,
      avgPx,
      instId: cfg.instId,
    };
    alerts.unshift(alert);
    if (alerts.length > 50) alerts.pop();
    els.alertCount.textContent = String(alerts.length);

    els.alertBanner.hidden = false;
    els.alertTitle.textContent = "Киты скупают";
    els.alertDetail.textContent = `${cfg.instId} · ${money(clusterUsd)} за ${cfg.clusterSec}с · ${clusterBuys.length} сделок · ср. ${avgPx.toPrecision(4)}`;

    const li = document.createElement("li");
    li.className = "cluster";
    li.innerHTML = `
      <span class="side-buy">BUY</span>
      <span class="meta">${fmtTime(now)} · ${clusterBuys.length} fills · avg ${avgPx.toPrecision(4)}</span>
      <span class="usd">${money(clusterUsd)}</span>
    `;
    els.alertsList.prepend(li);

    if (cfg.sound) playBeep();
  }

  function pushTradeRow(trade) {
    const li = document.createElement("li");
    li.innerHTML = `
      <span class="${trade.side === "buy" ? "side-buy" : "side-sell"}">${trade.side.toUpperCase()}</span>
      <span class="meta">${fmtTime(trade.ts)} · ${trade.px} × ${trade.sz}</span>
      <span class="usd">${money(trade.usd)}</span>
    `;
    els.tradesList.prepend(li);
    while (els.tradesList.children.length > 120) {
      els.tradesList.removeChild(els.tradesList.lastChild);
    }
    els.tradeCount.textContent = String(els.tradesList.children.length);
  }

  function ingestTrade(raw) {
    const cfg = settings();
    const px = Number(raw.px);
    const sz = Number(raw.sz);
    const ts = Number(raw.ts);
    const side = String(raw.side || "").toLowerCase();
    if (!Number.isFinite(px) || !Number.isFinite(sz) || !Number.isFinite(ts)) return;
    if (side !== "buy" && side !== "sell") return;

    els.lastPrice.textContent = px.toString();

    const usd = px * sz;
    if (usd < cfg.whaleUsd) return;

    const trade = {
      ts,
      side,
      px,
      sz,
      usd,
      tradeId: String(raw.tradeId || `${ts}-${px}-${sz}`),
    };

    if (whaleTrades.some((t) => t.tradeId === trade.tradeId)) return;
    whaleTrades.push(trade);
    whaleTrades.sort((a, b) => a.ts - b.ts);
    pushTradeRow(trade);
    renderMetrics();
  }

  function handleMessage(ev) {
    let msg;
    try {
      msg = JSON.parse(ev.data);
    } catch {
      return;
    }
    if (msg.event === "error") {
      setConn("error", msg.msg || "error");
      return;
    }
    if (msg.arg?.channel === "trades" && Array.isArray(msg.data)) {
      for (const t of msg.data) ingestTrade(t);
    }
  }

  async function seedHistory(instId) {
    const urls = [
      `${REST_TRADES_LOCAL}?instId=${encodeURIComponent(instId)}&limit=100`,
      `${REST_TRADES_DIRECT}?instId=${encodeURIComponent(instId)}&limit=100`,
    ];
    for (const url of urls) {
      try {
        const res = await fetch(url);
        const json = await res.json();
        if (json.code !== "0" || !Array.isArray(json.data)) continue;
        for (const t of [...json.data].reverse()) ingestTrade(t);
        return;
      } catch (_) {
        /* try next */
      }
    }
  }

  function subscribe(instId) {
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    ws.send(
      JSON.stringify({
        op: "subscribe",
        args: [{ channel: "trades", instId }],
      })
    );
  }

  function unsubscribe(instId) {
    if (!ws || ws.readyState !== WebSocket.OPEN || !instId) return;
    ws.send(
      JSON.stringify({
        op: "unsubscribe",
        args: [{ channel: "trades", instId }],
      })
    );
  }

  function clearUiLists() {
    els.tradesList.innerHTML = "";
    els.alertsList.innerHTML = "";
    els.tradeCount.textContent = "0";
    els.alertCount.textContent = "0";
    els.alertBanner.hidden = true;
    whaleTrades.length = 0;
    alerts.length = 0;
    alertCooldownUntil = 0;
  }

  function start() {
    stop(false);
    const cfg = settings();
    currentInst = cfg.instId;
    clearUiLists();
    els.startBtn.disabled = true;
    els.stopBtn.disabled = false;
    setConn("offline", "connecting");

    ws = new WebSocket(WS_URL);
    ws.addEventListener("open", () => {
      setConn("live", "live");
      subscribe(currentInst);
      seedHistory(currentInst);
      pingTimer = setInterval(() => {
        if (ws && ws.readyState === WebSocket.OPEN) ws.send("ping");
      }, 20_000);
      metricsTimer = setInterval(renderMetrics, 1000);
    });
    ws.addEventListener("message", handleMessage);
    ws.addEventListener("close", () => {
      setConn("offline", "offline");
      els.startBtn.disabled = false;
      els.stopBtn.disabled = true;
    });
    ws.addEventListener("error", () => setConn("error", "socket error"));
  }

  function stop(resetButtons = true) {
    if (pingTimer) clearInterval(pingTimer);
    if (metricsTimer) clearInterval(metricsTimer);
    pingTimer = null;
    metricsTimer = null;
    if (ws) {
      try {
        unsubscribe(currentInst);
        ws.close();
      } catch (_) {
        /* ignore */
      }
    }
    ws = null;
    if (resetButtons) {
      els.startBtn.disabled = false;
      els.stopBtn.disabled = true;
      setConn("offline", "offline");
    }
  }

  async function refreshAccount() {
    try {
      const [stRes, posRes, ordRes] = await Promise.all([
        fetch("/api/okx/status"),
        fetch("/api/okx/positions"),
        fetch("/api/okx/orders"),
      ]);
      if (stRes.status === 401 || posRes.status === 401 || ordRes.status === 401) {
        if (els.accountMode) els.accountMode.textContent = "sign-in required";
        return;
      }
      const st = await stRes.json().catch(() => null);
      const pos = await posRes.json().catch(() => null);
      const ord = await ordRes.json().catch(() => null);
      if (els.accountMode) {
        els.accountMode.textContent = st?.mode || (pos?.sample ? "sample" : "live");
      }
      if (els.positionsList && pos) {
        els.positionsList.innerHTML = "";
        const rows = (pos.data || []).filter((p) => Number(p.pos) !== 0);
        if (!rows.length) {
          const li = document.createElement("li");
          li.innerHTML = `<span class="meta">${pos.sample ? "sample · " : ""}нет открытых SWAP позиций</span><span></span><span></span>`;
          els.positionsList.appendChild(li);
        } else {
          for (const p of rows.slice(0, 20)) {
            const li = document.createElement("li");
            const side = String(p.posSide || "").toLowerCase();
            const upl = Number(p.upl || 0);
            li.innerHTML = `
              <span class="${side === "long" || side === "net" ? "side-buy" : "side-sell"}">${(side || "pos").toUpperCase()}</span>
              <span class="meta">${p.instId} · ${p.pos} @ ${p.avgPx} · ${p.lever || "?"}x</span>
              <span class="usd ${upl >= 0 ? "side-buy" : "side-sell"}">${upl >= 0 ? "+" : ""}${upl.toFixed(2)}</span>
            `;
            els.positionsList.appendChild(li);
          }
        }
      }
      if (els.ordersList && ord) {
        els.ordersList.innerHTML = "";
        const rows = ord.data || [];
        if (!rows.length) {
          const li = document.createElement("li");
          li.innerHTML = `<span class="meta">${ord.sample ? "sample · " : ""}нет pending ордеров</span><span></span><span></span>`;
          els.ordersList.appendChild(li);
        } else {
          for (const o of rows.slice(0, 20)) {
            const li = document.createElement("li");
            const side = String(o.side || "").toLowerCase();
            li.innerHTML = `
              <span class="${side === "buy" ? "side-buy" : "side-sell"}">${(side || o.ordType || "ORD").toUpperCase()}</span>
              <span class="meta">${o.instId} · ${o.px || o.ordPx || "—"} · ${o.sz || ""}</span>
              <span class="usd">${o.state || ""}</span>
            `;
            els.ordersList.appendChild(li);
          }
        }
      }
    } catch (_) {
      if (els.accountMode) els.accountMode.textContent = "unavailable";
    }
  }

  els.startBtn.addEventListener("click", start);
  els.stopBtn.addEventListener("click", () => stop(true));
  window.addEventListener("beforeunload", () => stop(false));
  refreshAccount();
  setInterval(refreshAccount, 30_000);
})();
