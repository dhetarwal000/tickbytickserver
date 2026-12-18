const { WebSocketV2 } = require("smartapi-javascript");
const { appendTick, flushBuffer } = require("./sheetsServicecrudeoil");

const IDLE_TIMEOUT_MS = 3 * 60 * 1000; // Stop server as idle after 3 minutes with no new ticks

let ws = null;
let subscribedToken = null;
let subscribedExchangeType = null;
let idleTimer = null;
let onIdleCallback = null;
let lastTickSignature = null;
let activeConnectionId = 0;

function cleanVal(v) {
  if (!v) return "";
  return String(v).replace(/^["']|["']$/g, "").trim();
}

function clearIdleTimer() {
  if (idleTimer) {
    clearTimeout(idleTimer);
    idleTimer = null;
  }
}

function resetIdleTimer() {
  clearIdleTimer();
  if (!onIdleCallback) return;
  idleTimer = setTimeout(() => {
    idleTimer = null;
    console.log("[WS Crude] No new ticks for 3 minutes, stopping as idle.");
    if (onIdleCallback) {
      onIdleCallback();
    }
  }, IDLE_TIMEOUT_MS);
}

function getTickSignature(data) {
  if (!data) return null;
  const topBid = data.best_5_buy_data?.[0];
  const topAsk = data.best_5_sell_data?.[0];
  return [
    data.last_traded_price,
    data.last_traded_quantity,
    data.vol_traded,
    data.last_traded_timestamp,
    data.open_interest,
    topBid?.price,
    topBid?.quantity,
    topAsk?.price,
    topAsk?.quantity,
  ].join("|");
}

function connectWS(session, token, exchangeType, onIdle) {
  if (onIdle) {
    onIdleCallback = onIdle;
  }

  if (ws) {
    if (token !== undefined && exchangeType !== undefined) {
      subscribeToken(token, exchangeType);
    }
    resetIdleTimer();
    return Promise.resolve(ws);
  }

  if (!session || !session.jwtToken) {
    throw new Error("Cannot connect WebSocket: invalid session or missing jwtToken");
  }

  const clientCode = cleanVal(process.env.CLIENT_CODE);
  const apiKey = cleanVal(process.env.API_KEY);
  const connId = ++activeConnectionId;

  ws = new WebSocketV2({
    clientcode: clientCode,
    jwttoken: session.jwtToken,
    apikey: apiKey,
    feedtype: session.feedToken,
  });

  // Enable built-in simple reconnection if Angel One drops the socket
  if (typeof ws.reconnection === "function") {
    ws.reconnection("simple", 3000, 1);
  }

  ws.on("tick", async (data) => {
    // Ignore stale callbacks stored in smartapi-javascript module-level triggers array
    if (connId !== activeConnectionId || !ws) {
      return;
    }

    // Ignore WebSocket heartbeat ("pong") or incomplete packets without token/price
    if (!data || typeof data !== "object" || !data.token || data.last_traded_price === undefined) {
      return;
    }

    const signature = getTickSignature(data);
    if (signature && signature === lastTickSignature) {
      return;
    }
    lastTickSignature = signature;
    resetIdleTimer();

    try {
      await appendTick(data);
    } catch (err) {
      console.error("Error appending tick:", err.message);
    }
  });

  return ws
    .connect()
    .then(() => {
      if (connId !== activeConnectionId) return ws;
      console.log("[WS Crude] Connected");
      resetIdleTimer();
      if (token && exchangeType !== undefined) {
        subscribeToken(token, exchangeType);
      }
      return ws;
    })
    .catch((err) => {
      console.error("WS connect error:", err);
      if (connId === activeConnectionId) {
        ws = null;
      }
      throw err;
    });
}

function subscribeToken(token, exchangeType) {
  if (!ws) {
    throw new Error("WS not connected");
  }

  const normToken = String(token).trim();
  const normExch = Number(exchangeType);

  if (subscribedToken === normToken && subscribedExchangeType === normExch) {
    resetIdleTimer();
    return;
  }

  if (subscribedToken) {
    unsubscribeToken();
  }

  ws.fetchData({
    correlationID: "market",
    action: 1,
    mode: 3,
    exchangeType: normExch,
    tokens: [normToken],
  });
  subscribedToken = normToken;
  subscribedExchangeType = normExch;
  lastTickSignature = null;
  resetIdleTimer();
  console.log(`[WS Crude] Subscribed token: ${normToken}, exchangeType: ${normExch}`);
}

function unsubscribeToken() {
  if (!ws || !subscribedToken) {
    return;
  }
  ws.fetchData({
    correlationID: "market",
    action: 0,
    mode: 3,
    exchangeType: subscribedExchangeType,
    tokens: [subscribedToken],
  });
  subscribedToken = null;
  subscribedExchangeType = null;
  lastTickSignature = null;
}

function closeWS() {
  activeConnectionId++;
  clearIdleTimer();
  onIdleCallback = null;
  lastTickSignature = null;
  if (!ws) {
    return;
  }
  unsubscribeToken();
  ws.close();
  ws = null;
  flushBuffer().catch((err) => {
    console.error("Error flushing buffer on close:", err.message);
  });
}

function getWSStatus() {
  return {
    connected: ws !== null,
    token: subscribedToken,
  };
}

module.exports = {
  connectWS,
  subscribeToken,
  unsubscribeToken,
  closeWS,
  getWSStatus,
};
