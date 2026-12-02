(() => {
  const WS_URL = "wss://ws.okx.com:443/ws/v5/public";
  const REST_TRADES_LOCAL = "/api/okx/trades";
  const REST_TRADES_DIRECT = "https://www.okx.com/api/v5/market/trades";
  const LS_SYMBOLS = "wbm_symbols_v1";
  const LS_NTFY = "wbm_ntfy_topic_v1";

  const els = {
    symbolInput: document.getElementById("symbolInput"),
    addSymbolBtn: document.getElementById("addSymbolBtn"),
    whaleUsd: document.getElementById("whaleUsd"),
    clusterSec: document.getElementById("clusterSec"),
    clusterUsd: document.getElementById("clusterUsd"),
    soundOn: document.getElementById("soundOn"),
    notifyOn: document.getElementById("notifyOn"),
    startBtn: document.getElementById("startBtn"),
    stopBtn: document.getElementById("stopBtn"),
    connStatus: document.getElementById("connStatus"),
    connLabel: document.getElementById("connLabel"),
    lastPrice: document.getElementById("lastPrice"),
    buy5m: document.getElementById("buy5m"),
    sell5m: document.getElementById("sell5m"),
    net5m: document.getElementById("net5m"),
    clusterBuy: document.getElementById("clusterBuy"),
    clusterSell: document.getElementById("clusterSell"),
    clusterBuyBar: document.getElementById("clusterBuyBar"),
    clusterSellBar: document.getElementById("clusterSellBar"),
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
    watchlist: document.getElementById("watchlist"),
    watchCount: document.getElementById("watchCount"),
    ntfyTopic: document.getElementById("ntfyTopic"),
    saveWatchBtn: document.getElementById("saveWatchBtn"),
    testPushBtn: document.getElementById("testPushBtn"),
    enableNotifBtn: document.getElementById("enableNotifBtn"),
  };

  /** @type {WebSocket | null} */
  let ws = null;
  let pingTimer = null;
  let metricsTimer = null;
  let eventsTimer = null;
  /** @type {string[]} */
  let symbols = loadSymbols();
  /** @type {Set<string>} */
  let subscribed = new Set();
  /** @type {Map<string, number>} */
  const lastPriceByInst = new Map();
  /** @type {Map<string, number>} */
  const alertCooldown = new Map();

  /** @type {Array<{ts:number, side:string, px:number, sz:number, usd:number, tradeId:string, instId:string}>} */
  const whaleTrades = [];
  let alertCount = 0;

  function loadSymbols() {
    try {
      const raw = localStorage.getItem(LS_SYMBOLS);
      if (raw) {
        const arr = JSON.parse(raw);
        if (Array.isArray(arr) && arr.length) return arr.map((s) => String(s).toUpperCase()).slice(0, 12);
      }
    } catch (_) {}
    return ["PIEVERSE-USDT-SWAP", "MMT-USDT", "BTC-USDT"];
  }

  function saveSymbols() {
    localStorage.setItem(LS_SYMBOLS, JSON.stringify(symbols));
  }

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
      whaleUsd: Math.max(20, Number(els.whaleUsd.value) || 200),
      clusterSec: Math.max(5, Number(els.clusterSec.value) || 60),
      clusterUsd: Math.max(50, Number(els.clusterUsd.value) || 800),
      sound: Boolean(els.soundOn.checked),
      notify: Boolean(els.notifyOn.checked),
    };
  }

  function renderWatchlist() {
    els.watchlist.innerHTML = "";
    els.watchCount.textContent = String(symbols.length);
    for (const sym of symbols) {
      const chip = document.createElement("button");
      chip.type = "button";
      chip.className = "chip";
      chip.innerHTML = `<span>${sym}</span><span class="x">×</span>`;
      chip.title = "Убрать";
      chip.addEventListener("click", () => {
        symbols = symbols.filter((s) => s !== sym);
        saveSymbols();
        renderWatchlist();
        if (ws && ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ op: "unsubscribe", args: [{ channel: "trades", instId: sym }] }));
          subscribed.delete(sym);
        }
        syncServerSettings();
      });
      els.watchlist.appendChild(chip);
    }
  }

  function playBeep(kind = "buy") {
    try {
      const ctx = new (window.AudioContext || window.webkitAudioContext)();
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.type = "triangle";
      o.frequency.value = kind === "sell" ? 420 : 660;
      g.gain.value = 0.04;
      o.connect(g);
      g.connect(ctx.destination);
      o.start();
      setTimeout(() => {
        o.frequency.value = kind === "sell" ? 320 : 880;
      }, 90);
      setTimeout(() => {
        o.stop();
        ctx.close();
      }, 220);
    } catch (_) {}
  }

  async function notifyUser(title, body, kind = "buy") {
    const cfg = settings();
    if (cfg.sound) playBeep(kind);
    if (!cfg.notify) return;

    els.alertBanner.hidden = false;
    els.alertTitle.textContent = title;
    els.alertDetail.textContent = body;

    if ("Notification" in window && Notification.permission === "granted") {
      try {
        const reg = await navigator.serviceWorker.getRegistration();
        if (reg && reg.showNotification) {
          await reg.showNotification(title, { body, icon: "/icon.svg", badge: "/icon.svg" });
        } else {
          new Notification(title, { body, icon: "/icon.svg" });
        }
      } catch (_) {
        try {
          new Notification(title, { body });
        } catch (_) {}
      }
    }
  }

  function cooldownOk(key, ms) {
    const now = Date.now();
    const until = Number(alertCooldown.get(key) || 0);
    if (now < until) return false;
    alertCooldown.set(key, now + ms);
    return true;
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
    const buyCluster = whaleTrades.filter((t) => t.side === "buy" && t.ts >= windowFrom);
    const sellCluster = whaleTrades.filter((t) => t.side === "sell" && t.ts >= windowFrom);
    const buyUsd = buyCluster.reduce((s, t) => s + t.usd, 0);
    const sellUsd = sellCluster.reduce((s, t) => s + t.usd, 0);
    els.clusterBuy.textContent = money(buyUsd);
    els.clusterSell.textContent = money(sellUsd);
    els.clusterBuyBar.style.width = `${Math.min(100, (buyUsd / cfg.clusterUsd) * 100)}%`;
    els.clusterSellBar.style.width = `${Math.min(100, (sellUsd / cfg.clusterUsd) * 100)}%`;

    // Per-symbol cluster alerts (client-side, complements server)
    for (const sym of symbols) {
      for (const side of ["buy", "sell"]) {
        const cluster = whaleTrades.filter((t) => t.instId === sym && t.side === side && t.ts >= windowFrom);
        const sum = cluster.reduce((s, t) => s + t.usd, 0);
        if (sum >= cfg.clusterUsd && cooldownOk(`ui:${sym}:${side}`, 20000)) {
          const title = side === "buy" ? `Киты скупают ${sym}` : `Киты продают ${sym}`;
          const detail = `${money(sum)} за ${cfg.clusterSec}с · ${cluster.length} сделок`;
          pushAlertRow(side, title, detail, sum);
          notifyUser(title, detail, side);
        }
      }
    }
  }

  function pushAlertRow(side, title, detail, usd) {
    alertCount += 1;
    els.alertCount.textContent = String(alertCount);
    const li = document.createElement("li");
    li.className = side === "buy" ? "cluster" : "cluster-sell";
    li.innerHTML = `
      <span class="${side === "buy" ? "side-buy" : "side-sell"}">${side.toUpperCase()}</span>
      <span class="meta">${fmtTime(Date.now())} · ${title} · ${detail}</span>
      <span class="usd">${money(usd)}</span>
    `;
    els.alertsList.prepend(li);
  }

  function pushTradeRow(trade) {
    const li = document.createElement("li");
    li.innerHTML = `
      <span class="${trade.side === "buy" ? "side-buy" : "side-sell"}">${trade.side.toUpperCase()}</span>
      <span class="meta">${fmtTime(trade.ts)} · ${trade.instId} · ${trade.px} × ${trade.sz}</span>
      <span class="usd">${money(trade.usd)}</span>
    `;
    els.tradesList.prepend(li);
    while (els.tradesList.children.length > 160) els.tradesList.removeChild(els.tradesList.lastChild);
    els.tradeCount.textContent = String(els.tradesList.children.length);
  }

  function ingestTrade(raw, instIdHint) {
    const cfg = settings();
    const px = Number(raw.px);
    const sz = Number(raw.sz);
    const ts = Number(raw.ts);
    const side = String(raw.side || "").toLowerCase();
    const instId = String(raw.instId || instIdHint || "").toUpperCase();
    if (!Number.isFinite(px) || !Number.isFinite(sz) || !Number.isFinite(ts)) return;
    if (side !== "buy" && side !== "sell") return;

    lastPriceByInst.set(instId, px);
    els.lastPrice.textContent = `${instId} ${px}`;

    const usd = px * sz;
    if (usd < cfg.whaleUsd) return;

    const trade = {
      ts,
      side,
      px,
      sz,
      usd,
      tradeId: String(raw.tradeId || `${instId}-${ts}-${px}-${sz}`),
      instId,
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
      const inst = msg.arg.instId;
      for (const t of msg.data) ingestTrade(t, inst);
    }
  }

  async function seedHistory(instId) {
    const urls = [
      `${REST_TRADES_LOCAL}?instId=${encodeURIComponent(instId)}&limit=80`,
      `${REST_TRADES_DIRECT}?instId=${encodeURIComponent(instId)}&limit=80`,
    ];
    for (const url of urls) {
      try {
        const res = await fetch(url);
        const json = await res.json();
        if (json.code !== "0" || !Array.isArray(json.data)) continue;
        for (const t of [...json.data].reverse()) ingestTrade(t, instId);
        return;
      } catch (_) {}
    }
  }

  function subscribeAll() {
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    const args = symbols
      .filter((s) => !subscribed.has(s))
      .map((instId) => ({ channel: "trades", instId }));
    if (!args.length) return;
    ws.send(JSON.stringify({ op: "subscribe", args }));
    for (const a of args) subscribed.add(a.instId);
  }

  function clearUiLists() {
    els.tradesList.innerHTML = "";
    els.alertsList.innerHTML = "";
    els.tradeCount.textContent = "0";
    els.alertCount.textContent = "0";
    els.alertBanner.hidden = true;
    whaleTrades.length = 0;
    alertCount = 0;
    alertCooldown.clear();
  }

  function start() {
    stop(false);
    clearUiLists();
    els.startBtn.disabled = true;
    els.stopBtn.disabled = false;
    setConn("offline", "connecting");
    subscribed = new Set();

    ws = new WebSocket(WS_URL);
    ws.addEventListener("open", () => {
      setConn("live", `live · ${symbols.length}`);
      subscribeAll();
      for (const s of symbols) seedHistory(s);
      pingTimer = setInterval(() => {
        if (ws && ws.readyState === WebSocket.OPEN) ws.send("ping");
      }, 20_000);
      metricsTimer = setInterval(renderMetrics, 1000);
      syncServerSettings();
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
        ws.close();
      } catch (_) {}
    }
    ws = null;
    subscribed = new Set();
    if (resetButtons) {
      els.startBtn.disabled = false;
      els.stopBtn.disabled = true;
      setConn("offline", "offline");
    }
  }

  async function syncServerSettings() {
    const cfg = settings();
    const topic = String(els.ntfyTopic.value || "").trim();
    try {
      await fetch("/api/watch/settings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          symbols,
          whaleUsd: cfg.whaleUsd,
          clusterSec: cfg.clusterSec,
          clusterUsd: cfg.clusterUsd,
          ntfyTopic: topic,
        }),
      });
    } catch (_) {}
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
        const mode = st?.mode || (pos?.sample ? "sample" : "live");
        const ntfy = st?.watch?.ntfyConfigured ? " · ntfy on" : "";
        els.accountMode.textContent = mode + ntfy;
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

  async function refreshServerEvents() {
    try {
      const res = await fetch("/api/watch/events");
      if (!res.ok) return;
      const json = await res.json();
      const rows = json.data || [];
      for (const ev of rows.slice(0, 8).reverse()) {
        const key = `srv:${ev.kind}:${ev.instId}:${ev.at}`;
        if (!cooldownOk(key, 3600000)) continue;
        const side = String(ev.kind || "").includes("sell") ? "sell" : "buy";
        pushAlertRow(side, ev.title || ev.kind, ev.detail || "", 0);
      }
    } catch (_) {}
  }

  els.addSymbolBtn.addEventListener("click", () => {
    const sym = String(els.symbolInput.value || "").trim().toUpperCase();
    if (!sym) return;
    if (!symbols.includes(sym)) {
      symbols.push(sym);
      symbols = symbols.slice(0, 12);
      saveSymbols();
      renderWatchlist();
      if (ws && ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ op: "subscribe", args: [{ channel: "trades", instId: sym }] }));
        subscribed.add(sym);
        seedHistory(sym);
      }
      syncServerSettings();
    }
  });

  els.saveWatchBtn.addEventListener("click", async () => {
    localStorage.setItem(LS_NTFY, String(els.ntfyTopic.value || "").trim());
    await syncServerSettings();
    els.pushHint && (document.getElementById("pushHint").textContent = "Настройки watchlist/ntfy сохранены.");
  });

  els.testPushBtn.addEventListener("click", async () => {
    await syncServerSettings();
    try {
      const res = await fetch("/api/watch/test-push", { method: "POST" });
      const json = await res.json();
      const ok = json?.data?.sent;
      alert(ok ? "Тестовый пуш отправлен в ntfy" : `Пуш не ушёл: ${json?.data?.reason || "нет topic"}`);
    } catch (e) {
      alert("Ошибка теста пуша");
    }
  });

  els.enableNotifBtn.addEventListener("click", async () => {
    if (!("Notification" in window)) {
      alert("Notification API недоступен в этом браузере");
      return;
    }
    const perm = await Notification.requestPermission();
    alert(perm === "granted" ? "Уведомления разрешены. Добавьте сайт на экран Домой." : `Статус: ${perm}`);
  });

  els.startBtn.addEventListener("click", start);
  els.stopBtn.addEventListener("click", () => stop(true));
  window.addEventListener("beforeunload", () => stop(false));

  // init
  const savedTopic = localStorage.getItem(LS_NTFY) || "";
  if (savedTopic) els.ntfyTopic.value = savedTopic;
  renderWatchlist();
  refreshAccount();
  setInterval(refreshAccount, 30_000);
  eventsTimer = setInterval(refreshServerEvents, 8_000);
  syncServerSettings();

  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("./sw.js").catch(() => {});
  }
})();
