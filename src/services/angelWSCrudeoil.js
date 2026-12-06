const { WebSocketV2 } = require("smartapi-javascript");
const { appendTick, flushBuffer } = require("./sheetsServicecrudeoil");

const IDLE_TIMEOUT_MS = 3 * 60 * 1000; // Stop server as idle after 3 minutes with no new ticks

let ws = null;
let subscribedToken = null;
let subscribedExchangeType = null;
let idleTimer = null;
let onIdleCallback = null;
let lastTickSignature = null;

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
    if (token && token !== subscribedToken) {
      subscribeToken(token, exchangeType);
    }
    resetIdleTimer();
    return ws;
  }

  if (!session || !session.jwtToken) {
    throw new Error("Cannot connect WebSocket: invalid session or missing jwtToken");
  }

  const clientCode = cleanVal(process.env.CLIENT_CODE);
  const apiKey = cleanVal(process.env.API_KEY);

  ws = new WebSocketV2({
    clientcode: clientCode,
    jwttoken: session.jwtToken,
    apikey: apiKey,
    feedtype: session.feedToken,
  });

  ws.on("tick", async (data) => {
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

  ws.on("error", (err) => {
    console.error("WS ERROR:", err);
  });

  ws.on("close", () => {
    clearIdleTimer();
    ws = null;
    subscribedToken = null;
    subscribedExchangeType = null;
    lastTickSignature = null;
  });

  ws.connect()
    .then(() => {
      resetIdleTimer();
      if (token && exchangeType !== undefined) {
        subscribeToken(token, exchangeType);
      }
    })
    .catch((err) => {
      console.error("WS connect error:", err);
    });

  return ws;
}

function subscribeToken(token, exchangeType) {
  if (!ws) {
    throw new Error("WS not connected");
  }
  if (subscribedToken) {
    unsubscribeToken();
  }
  ws.fetchData({
    correlationID: "market",
    action: 1,
    mode: 3,
    exchangeType: exchangeType,
    tokens: [token],
  });
  subscribedToken = token;
  subscribedExchangeType = exchangeType;
  lastTickSignature = null;
  resetIdleTimer();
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
