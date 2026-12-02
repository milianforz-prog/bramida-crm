/**
 * Browser-side OKX private WebSocket account feed.
 * Bypasses Cursor Apps server secrets entirely.
 */
(function (global) {
  const WS_URL = "wss://ws.okx.com:443/ws/v5/private";

  /** @type {WebSocket | null} */
  let socket = null;
  let pingTimer = null;
  let reconnectTimer = null;
  let creds = null;
  let onUpdate = null;
  let onStatus = null;

  const state = {
    connected: false,
    loggedIn: false,
    msg: "",
    positions: /** @type {any[]} */ ([]),
    orders: /** @type {any[]} */ ([]),
    fills: /** @type {any[]} */ ([]),
  };

  function setStatus(msg) {
    state.msg = msg || "";
    if (typeof onStatus === "function") onStatus(state.msg, state);
  }

  function emit() {
    if (typeof onUpdate === "function") onUpdate(snapshot());
  }

  function snapshot() {
    return {
      code: state.loggedIn ? "0" : "1",
      connected: state.loggedIn,
      sample: false,
      source: "browser-ws",
      msg: state.msg,
      env: {
        hasApiKey: Boolean(creds?.apiKey),
        hasSecretKey: Boolean(creds?.secretKey),
        hasPassphrase: Boolean(creds?.passphrase),
        source: "browser-ws",
      },
      positions: state.positions.filter((p) => Number(p.pos) !== 0),
      orders: state.orders.filter((o) => {
        const st = String(o.state || "").toLowerCase();
        return !st || st === "live" || st === "partially_filled" || st === "algo";
      }),
      fills: state.fills.slice(0, 40),
    };
  }

  function b64(buf) {
    const bytes = new Uint8Array(buf);
    let s = "";
    for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
    return btoa(s);
  }

  async function signLogin(secretKey, timestampSec) {
    const prehash = `${timestampSec}GET/users/self/verify`;
    const enc = new TextEncoder();
    const key = await crypto.subtle.importKey(
      "raw",
      enc.encode(secretKey),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["sign"]
    );
    const sig = await crypto.subtle.sign("HMAC", key, enc.encode(prehash));
    return b64(sig);
  }

  function upsertBy(list, row, keyFn) {
    const k = keyFn(row);
    const i = list.findIndex((x) => keyFn(x) === k);
    if (i >= 0) list[i] = row;
    else list.unshift(row);
  }

  function handleChannel(channel, data) {
    if (!Array.isArray(data)) return;
    if (channel === "positions") {
      // Snapshot / delta: replace matching keys; drop closed
      for (const p of data) {
        const key = `${p.instId}:${p.posSide || ""}:${p.mgnMode || ""}`;
        const idx = state.positions.findIndex(
          (x) => `${x.instId}:${x.posSide || ""}:${x.mgnMode || ""}` === key
        );
        if (Number(p.pos) === 0) {
          if (idx >= 0) state.positions.splice(idx, 1);
        } else if (idx >= 0) {
          state.positions[idx] = p;
        } else {
          state.positions.push(p);
        }
      }
    } else if (channel === "orders" || channel === "orders-algo") {
      for (const o of data) {
        const row = channel === "orders-algo" ? { ...o, _algo: true, state: o.state || "algo" } : o;
        const id = String(o.ordId || o.algoId || "");
        const st = String(o.state || "").toLowerCase();
        if (st === "filled" || st === "canceled" || st === "cancelled") {
          state.orders = state.orders.filter((x) => String(x.ordId || x.algoId || "") !== id);
          if (st === "filled" && (o.fillPx || o.avgPx)) {
            upsertBy(
              state.fills,
              {
                instId: o.instId,
                side: o.side,
                fillPx: o.fillPx || o.avgPx,
                fillSz: o.fillSz || o.accFillSz || o.sz,
                ts: o.uTime || o.cTime || Date.now(),
                fee: o.fee,
              },
              (f) => `${f.instId}:${f.ts}:${f.fillPx}:${f.fillSz}`
            );
          }
        } else {
          upsertBy(state.orders, row, (x) => String(x.ordId || x.algoId || JSON.stringify(x)));
        }
      }
    }
    emit();
  }

  function clearTimers() {
    if (pingTimer) clearInterval(pingTimer);
    pingTimer = null;
    if (reconnectTimer) clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }

  function scheduleReconnect() {
    clearTimers();
    if (!creds) return;
    reconnectTimer = setTimeout(() => connect(creds).catch(() => {}), 2500);
  }

  async function loginAndSubscribe(ws) {
    const ts = String(Math.floor(Date.now() / 1000));
    const sign = await signLogin(creds.secretKey, ts);
    ws.send(
      JSON.stringify({
        op: "login",
        args: [
          {
            apiKey: creds.apiKey,
            passphrase: creds.passphrase,
            timestamp: ts,
            sign,
          },
        ],
      })
    );
  }

  function subscribeAll(ws) {
    ws.send(
      JSON.stringify({
        op: "subscribe",
        args: [
          { channel: "positions", instType: "ANY" },
          { channel: "orders", instType: "ANY" },
          { channel: "orders-algo", instType: "ANY" },
        ],
      })
    );
  }

  function connect(nextCreds) {
    return new Promise((resolve, reject) => {
      creds = nextCreds;
      clearTimers();
      if (socket) {
        try {
          socket.onclose = null;
          socket.close();
        } catch (_) {}
        socket = null;
      }
      state.connected = false;
      state.loggedIn = false;
      state.positions = [];
      state.orders = [];
      state.fills = [];
      setStatus("Подключаюсь к OKX private WS…");

      let settled = false;
      const ws = new WebSocket(WS_URL);
      socket = ws;

      const fail = (err) => {
        if (settled) return;
        settled = true;
        state.loggedIn = false;
        setStatus(String(err && err.message ? err.message : err));
        reject(err instanceof Error ? err : new Error(String(err)));
        scheduleReconnect();
      };

      ws.onopen = () => {
        state.connected = true;
        loginAndSubscribe(ws).catch(fail);
      };

      ws.onerror = () => fail(new Error("OKX WS error"));

      ws.onclose = () => {
        state.connected = false;
        state.loggedIn = false;
        setStatus("OKX private WS закрыт — переподключение…");
        scheduleReconnect();
      };

      ws.onmessage = (ev) => {
        let msg;
        try {
          msg = JSON.parse(ev.data);
        } catch (_) {
          return;
        }
        if (msg.event === "login") {
          if (String(msg.code) === "0") {
            state.loggedIn = true;
            setStatus("OKX private: вход ок, жду позиции…");
            subscribeAll(ws);
            pingTimer = setInterval(() => {
              try {
                ws.send("ping");
              } catch (_) {}
            }, 15000);
            emit();
            if (!settled) {
              settled = true;
              resolve(snapshot());
            }
          } else {
            fail(new Error(`OKX login ${msg.code || ""}: ${msg.msg || "failed"}`));
          }
          return;
        }
        if (msg.event === "subscribe") {
          if (String(msg.code) && String(msg.code) !== "0") {
            setStatus(`subscribe: ${msg.msg || msg.code}`);
          }
          return;
        }
        if (msg.event === "error") {
          setStatus(`OKX: ${msg.msg || msg.code || "error"}`);
          return;
        }
        if (msg.arg && msg.data) {
          handleChannel(String(msg.arg.channel || ""), msg.data);
          if (state.loggedIn && state.msg.startsWith("OKX private")) {
            const n = state.positions.filter((p) => Number(p.pos) !== 0).length;
            setStatus(`WS live · позиций: ${n}`);
          }
        }
      };
    });
  }

  function disconnect() {
    creds = null;
    clearTimers();
    if (socket) {
      try {
        socket.onclose = null;
        socket.close();
      } catch (_) {}
      socket = null;
    }
    state.connected = false;
    state.loggedIn = false;
    state.positions = [];
    state.orders = [];
    state.fills = [];
    setStatus("Отключено");
    emit();
  }

  global.OkxAccountWS = {
    connect,
    disconnect,
    snapshot,
    onUpdate(fn) {
      onUpdate = fn;
    },
    onStatus(fn) {
      onStatus = fn;
    },
    isLive() {
      return state.loggedIn;
    },
  };
})(window);
