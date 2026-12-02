(() => {
  const WS_URL = "wss://ws.okx.com:443/ws/v5/public";
  const REST_TRADES_LOCAL = "/api/okx/trades";
  const REST_TRADES_DIRECT = "https://www.okx.com/api/v5/market/trades";
  const LS_SYMBOLS = "wbm_symbols_v1";
  const LS_NTFY = "wbm_ntfy_topic_v1";
  const SS_OKX = "wbm_okx_creds_v1";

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
    startBtnMobile: document.getElementById("startBtnMobile"),
    stopBtnMobile: document.getElementById("stopBtnMobile"),
    toast: document.getElementById("toast"),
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
    accountHint: document.getElementById("accountHint"),
    refreshAccountBtn: document.getElementById("refreshAccountBtn"),
    positionsList: document.getElementById("positionsList"),
    ordersList: document.getElementById("ordersList"),
    fillsList: document.getElementById("fillsList"),
    watchlist: document.getElementById("watchlist"),
    watchCount: document.getElementById("watchCount"),
    ntfyTopic: document.getElementById("ntfyTopic"),
    saveWatchBtn: document.getElementById("saveWatchBtn"),
    testPushBtn: document.getElementById("testPushBtn"),
    okxApiKey: document.getElementById("okxApiKey"),
    okxSecretKey: document.getElementById("okxSecretKey"),
    okxPassphrase: document.getElementById("okxPassphrase"),
    saveOkxCredBtn: document.getElementById("saveOkxCredBtn"),
    clearOkxCredBtn: document.getElementById("clearOkxCredBtn"),
  };

  function loadOkxCreds() {
    try {
      const raw = sessionStorage.getItem(SS_OKX);
      if (!raw) return null;
      const o = JSON.parse(raw);
      if (!o || typeof o !== "object") return null;
      const apiKey = String(o.apiKey || "").trim();
      const secretKey = String(o.secretKey || "").trim();
      const passphrase = String(o.passphrase || "").trim();
      if (!apiKey || !secretKey || !passphrase) return null;
      return { apiKey, secretKey, passphrase };
    } catch (_) {
      return null;
    }
  }

  function saveOkxCreds(creds) {
    if (!creds) {
      sessionStorage.removeItem(SS_OKX);
      return;
    }
    sessionStorage.setItem(SS_OKX, JSON.stringify(creds));
  }

  function okxAuthHeaders() {
    const c = loadOkxCreds();
    if (!c) return {};
    return {
      "x-okx-api-key": c.apiKey,
      "x-okx-secret-key": c.secretKey,
      "x-okx-passphrase": c.passphrase,
    };
  }

  function fillOkxCredInputs() {
    const c = loadOkxCreds();
    if (!c) return;
    if (els.okxApiKey) els.okxApiKey.value = c.apiKey;
    if (els.okxSecretKey) els.okxSecretKey.value = c.secretKey;
    if (els.okxPassphrase) els.okxPassphrase.value = c.passphrase;
  }

  let toastTimer = null;
  function toast(msg) {
    if (!els.toast) {
      window.alert(msg);
      return;
    }
    els.toast.hidden = false;
    els.toast.textContent = String(msg || "");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      els.toast.hidden = true;
    }, 3200);
  }

  function setRunning(running) {
    if (els.startBtn) els.startBtn.disabled = running;
    if (els.stopBtn) els.stopBtn.disabled = !running;
    if (els.startBtnMobile) els.startBtnMobile.disabled = running;
    if (els.stopBtnMobile) els.stopBtnMobile.disabled = !running;
  }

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
      const name = document.createElement("span");
      name.textContent = sym;
      const x = document.createElement("span");
      x.className = "x";
      x.textContent = "×";
      chip.append(name, x);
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
    const sideEl = document.createElement("span");
    sideEl.className = side === "buy" ? "side-buy" : "side-sell";
    sideEl.textContent = String(side || "").toUpperCase();
    const meta = document.createElement("span");
    meta.className = "meta";
    meta.textContent = `${fmtTime(Date.now())} · ${title} · ${detail}`;
    const usdEl = document.createElement("span");
    usdEl.className = "usd";
    usdEl.textContent = money(usd);
    li.append(sideEl, meta, usdEl);
    els.alertsList.prepend(li);
  }

  function pushTradeRow(trade) {
    const li = document.createElement("li");
    const sideEl = document.createElement("span");
    sideEl.className = trade.side === "buy" ? "side-buy" : "side-sell";
    sideEl.textContent = String(trade.side || "").toUpperCase();
    const meta = document.createElement("span");
    meta.className = "meta";
    meta.textContent = `${fmtTime(trade.ts)} · ${trade.instId} · ${trade.px} × ${trade.sz}`;
    const usdEl = document.createElement("span");
    usdEl.className = "usd";
    usdEl.textContent = money(trade.usd);
    li.append(sideEl, meta, usdEl);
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
    setRunning(true);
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
      setRunning(false);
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
      setRunning(false);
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

  function feedRow(sideText, sideClass, metaText, usdText, usdClass) {
    const li = document.createElement("li");
    const side = document.createElement("span");
    side.className = sideClass || "meta";
    side.textContent = sideText;
    const meta = document.createElement("span");
    meta.className = "meta";
    meta.textContent = metaText;
    const usd = document.createElement("span");
    usd.className = usdClass || "usd";
    usd.textContent = usdText;
    li.append(side, meta, usd);
    return li;
  }

  function readBootAccount() {
    const el = document.getElementById("boot-account");
    if (!el) return null;
    try {
      return JSON.parse(el.textContent || "");
    } catch (_) {
      return null;
    }
  }

  function renderAccount(acc) {
    if (!acc) {
      if (els.accountMode) els.accountMode.textContent = "error";
      if (els.accountHint) els.accountHint.textContent = "Нет данных аккаунта.";
      return;
    }
    if (String(acc.code) === "401") {
      if (els.accountMode) els.accountMode.textContent = "нужен вход";
      if (els.accountHint) els.accountHint.textContent = "Обновите страницу и войдите в Cursor.";
      return;
    }
    if (String(acc.code) === "403") {
      if (els.accountMode) els.accountMode.textContent = "forbidden";
      if (els.accountHint) els.accountHint.textContent = "Только владелец приложения видит сделки.";
      return;
    }

    const live = Boolean(acc.connected) && !acc.sample;
    if (els.accountMode) {
      els.accountMode.textContent = live
        ? acc.simulated
          ? "live · demo"
          : "live"
        : "sample";
    }
    if (els.accountHint) {
      const env = acc.env || {};
      const secretBits = `key:${env.hasApiKey ? "✓" : "✗"} sec:${env.hasSecretKey ? "✓" : "✗"} pass:${env.hasPassphrase ? "✓" : "✗"}`;
      if (!live) {
        els.accountHint.textContent =
          acc.msg ||
          `Вставьте OKX API Key / Secret / Passphrase и нажмите «Сохранить ключи» — сделки идут через OKX WebSocket с телефона (${secretBits}).`;
      } else if (acc.msg) {
        els.accountHint.textContent = acc.msg;
      } else {
        const nPos = (acc.positions || []).length;
        const nOrd = (acc.orders || []).length;
        const nFill = (acc.fills || []).length;
        els.accountHint.textContent =
          nPos + nOrd + nFill === 0
            ? `OKX WS live, но открытых позиций/ордеров нет.`
            : `Позиции: ${nPos} · Ордера: ${nOrd} · Сделки: ${nFill}`;
      }
    }

    if (els.positionsList) {
      els.positionsList.innerHTML = "";
      const rows = acc.positions || [];
      if (!rows.length) {
        els.positionsList.appendChild(feedRow("—", "meta", "Нет открытых позиций", "", "meta"));
      } else {
        for (const p of rows.slice(0, 30)) {
          const side = String(p.posSide || "").toLowerCase();
          const upl = Number(p.upl || 0);
          const sideClass = side === "short" || Number(p.pos) < 0 ? "side-sell" : "side-buy";
          els.positionsList.appendChild(
            feedRow(
              (side || "POS").toUpperCase(),
              sideClass,
              `${p.instId} · ${p.pos} @ ${p.avgPx} · ${p.lever || "?"}x`,
              `${upl >= 0 ? "+" : ""}${upl.toFixed(2)}`,
              `usd ${upl >= 0 ? "side-buy" : "side-sell"}`
            )
          );
        }
      }
    }

    if (els.ordersList) {
      els.ordersList.innerHTML = "";
      const rows = acc.orders || [];
      if (!rows.length) {
        els.ordersList.appendChild(feedRow("—", "meta", "Нет pending/algo ордеров", "", "meta"));
      } else {
        for (const o of rows.slice(0, 30)) {
          const side = String(o.side || o.posSide || "").toLowerCase();
          els.ordersList.appendChild(
            feedRow(
              (side || o.ordType || "ORD").toUpperCase(),
              side === "sell" || side === "short" ? "side-sell" : "side-buy",
              `${o.instId} · ${o.px || o.ordPx || o.triggerPx || "—"} · ${o.sz || o.actualSz || ""}`,
              String(o.state || (o._algo ? "algo" : "")),
              "usd"
            )
          );
        }
      }
    }

    if (els.fillsList) {
      els.fillsList.innerHTML = "";
      const rows = acc.fills || [];
      if (!rows.length) {
        els.fillsList.appendChild(feedRow("—", "meta", "Нет недавних fills", "", "meta"));
      } else {
        for (const f of rows.slice(0, 30)) {
          const side = String(f.side || "").toLowerCase();
          const ts = f.ts ? fmtTime(Number(f.ts)) : "";
          els.fillsList.appendChild(
            feedRow(
              (side || "FILL").toUpperCase(),
              side === "sell" ? "side-sell" : "side-buy",
              `${ts} · ${f.instId} · ${f.fillPx || f.px} × ${f.fillSz || f.sz}`,
              String(f.fee != null ? `fee ${f.fee}` : ""),
              "usd"
            )
          );
        }
      }
    }
  }

  async function fetchAccountViaPage() {
    // Prefer reloading account from SSR payload on `/` — works even when /api/* returns HTML.
    const res = await fetch(`/?_ts=${Date.now()}`, {
      cache: "no-store",
      credentials: "include",
      headers: { Accept: "text/html" },
    });
    const html = await res.text();
    const m = html.match(/id="boot-account"[^>]*>\s*(\{[\s\S]*?\})\s*</);
    if (!m) return null;
    try {
      return JSON.parse(m[1]);
    } catch (_) {
      return null;
    }
  }

  async function fetchAccountViaApi() {
    const creds = loadOkxCreds();
    // Prefer POST body — Cursor gate may strip custom x-okx-* headers.
    const res = await fetch("/api/okx/account", {
      method: creds ? "POST" : "GET",
      cache: "no-store",
      credentials: "include",
      headers: {
        Accept: "application/json",
        ...(creds ? { "Content-Type": "application/json" } : {}),
        ...okxAuthHeaders(),
      },
      body: creds ? JSON.stringify(creds) : undefined,
    });
    const ct = String(res.headers.get("content-type") || "");
    if (!ct.includes("application/json")) return null;
    return res.json().catch(() => null);
  }

  async function saveCredsToServer(creds) {
    const res = await fetch("/api/okx/credentials", {
      method: "POST",
      cache: "no-store",
      credentials: "include",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json",
      },
      body: JSON.stringify(creds),
    });
    const ct = String(res.headers.get("content-type") || "");
    if (!ct.includes("application/json")) {
      return { ok: false, reason: "html_gate", status: res.status };
    }
    const json = await res.json().catch(() => null);
    return { ok: res.ok && json && json.code === "0", json, status: res.status };
  }

  async function refreshAccountViaBrowserWs() {
    const creds = loadOkxCreds();
    if (!creds || !window.OkxAccountWS) return null;
    if (window.OkxAccountWS.isLive()) {
      return window.OkxAccountWS.snapshot();
    }
    try {
      return await window.OkxAccountWS.connect(creds);
    } catch (e) {
      return {
        code: "1",
        connected: false,
        sample: false,
        msg: String(e && e.message ? e.message : e),
        env: { hasApiKey: true, hasSecretKey: true, hasPassphrase: true, source: "browser-ws" },
        positions: [],
        orders: [],
        fills: [],
      };
    }
  }

  async function refreshAccount() {
    try {
      if (els.accountHint) els.accountHint.textContent = "Загрузка сделок…";

      // Primary path: browser → OKX private WS (no Cursor server secrets).
      const wsAcc = await refreshAccountViaBrowserWs();
      if (wsAcc && (wsAcc.connected || wsAcc.msg)) {
        renderAccount(wsAcc);
        if (wsAcc.connected) return;
      }

      if (!window.__accountBootUsed) {
        window.__accountBootUsed = true;
        const boot = readBootAccount();
        if (boot && !loadOkxCreds()) {
          renderAccount(boot);
        }
      }

      // Fallback only if no session keys yet.
      if (!loadOkxCreds()) {
        let acc = await fetchAccountViaApi();
        if (!acc) acc = await fetchAccountViaPage();
        if (acc) renderAccount(acc);
        else if (!wsAcc) {
          if (els.accountMode) els.accountMode.textContent = "нужны ключи";
          if (els.accountHint) {
            els.accountHint.textContent =
              "Вставьте OKX ключи ниже и нажмите «Сохранить ключи».";
          }
        }
      }
    } catch (_) {
      if (els.accountMode) els.accountMode.textContent = "unavailable";
      if (els.accountHint) els.accountHint.textContent = "Не удалось загрузить аккаунт.";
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

  if (els.refreshAccountBtn) {
    els.refreshAccountBtn.addEventListener("click", () => {
      refreshAccount();
      toast("Обновляю сделки…");
    });
  }

  if (window.OkxAccountWS) {
    window.OkxAccountWS.onUpdate((acc) => renderAccount(acc));
    window.OkxAccountWS.onStatus((msg) => {
      if (els.accountHint && msg) els.accountHint.textContent = msg;
    });
  }

  if (els.saveOkxCredBtn) {
    els.saveOkxCredBtn.addEventListener("click", async () => {
      const apiKey = String(els.okxApiKey?.value || "").trim();
      const secretKey = String(els.okxSecretKey?.value || "").trim();
      const passphrase = String(els.okxPassphrase?.value || "").trim();
      if (!apiKey || !secretKey || !passphrase) {
        toast("Заполните все три поля OKX");
        return;
      }
      const creds = { apiKey, secretKey, passphrase };
      saveOkxCreds(creds);
      toast("Логин в OKX с телефона…");
      window.__accountBootUsed = true;
      if (!window.OkxAccountWS) {
        toast("okx_account.js не загрузился — hard refresh");
        return;
      }
      try {
        const acc = await window.OkxAccountWS.connect(creds);
        renderAccount(acc);
        toast("OKX WS live");
      } catch (e) {
        renderAccount({
          code: "1",
          connected: false,
          sample: false,
          msg: String(e && e.message ? e.message : e),
          env: { hasApiKey: true, hasSecretKey: true, hasPassphrase: true, source: "browser-ws" },
          positions: [],
          orders: [],
          fills: [],
        });
        toast("Логин OKX не прошёл — проверь ключи/passphrase");
      }
      // Best-effort server store (may be blocked by gate — ignore).
      saveCredsToServer(creds).catch(() => {});
    });
  }

  if (els.clearOkxCredBtn) {
    els.clearOkxCredBtn.addEventListener("click", async () => {
      saveOkxCreds(null);
      if (els.okxApiKey) els.okxApiKey.value = "";
      if (els.okxSecretKey) els.okxSecretKey.value = "";
      if (els.okxPassphrase) els.okxPassphrase.value = "";
      if (window.OkxAccountWS) window.OkxAccountWS.disconnect();
      try {
        await fetch("/api/okx/credentials", {
          method: "DELETE",
          credentials: "include",
          headers: { Accept: "application/json" },
        });
      } catch (_) {}
      toast("Ключи очищены");
      if (els.accountMode) els.accountMode.textContent = "нужны ключи";
      if (els.accountHint) {
        els.accountHint.textContent = "Вставьте OKX ключи ниже и нажмите «Сохранить ключи».";
      }
    });
  }

  els.saveWatchBtn.addEventListener("click", async () => {
    localStorage.setItem(LS_NTFY, String(els.ntfyTopic.value || "").trim());
    await syncServerSettings();
    const hint = document.getElementById("pushHint");
    if (hint) hint.textContent = "Сохранено.";
    toast("Настройки сохранены");
  });

  els.testPushBtn.addEventListener("click", async () => {
    await syncServerSettings();
    try {
      const res = await fetch("/api/watch/test-push", { method: "POST" });
      const json = await res.json().catch(() => ({}));
      if (res.status === 401) {
        toast("Войдите в Cursor и обновите страницу");
        return;
      }
      const ok = json?.data?.sent;
      if (ok) {
        toast("Пуш отправлен — смотрите ntfy");
        return;
      }
      toast(`Пуш не ушёл: ${json?.data?.reason || json?.msg || res.status}`);
    } catch (e) {
      toast(`Ошибка пуша: ${e && e.message ? e.message : e}`);
    }
  });

  if (els.startBtn) els.startBtn.addEventListener("click", start);
  if (els.stopBtn) els.stopBtn.addEventListener("click", () => stop(true));
  if (els.startBtnMobile) els.startBtnMobile.addEventListener("click", start);
  if (els.stopBtnMobile) els.stopBtnMobile.addEventListener("click", () => stop(true));
  window.addEventListener("beforeunload", () => stop(false));
  setRunning(false);

  // init
  const savedTopic = localStorage.getItem(LS_NTFY) || "";
  if (savedTopic) els.ntfyTopic.value = savedTopic;
  fillOkxCredInputs();
  renderWatchlist();
  refreshAccount();
  setInterval(refreshAccount, 30_000);
  eventsTimer = setInterval(refreshServerEvents, 8_000);
  syncServerSettings();

  // Disable SW: on iPhone it often served HTML for API/account and broke "Мои сделки".
  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.getRegistrations().then((regs) => {
      regs.forEach((r) => r.unregister());
    }).catch(() => {});
    if (window.caches && caches.keys) {
      caches.keys().then((keys) => keys.forEach((k) => caches.delete(k))).catch(() => {});
    }
  }
})();
