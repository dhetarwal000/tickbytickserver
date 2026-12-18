const login = require("../services/angelLogin");
const {
  setSession,
  clearSession,
} = require("../services/session");
const {
  connectWS,
  closeWS,
  subscribeToken,
  unsubscribeToken,
  getWSStatus,
} = require("../services/angelWSCrudeoil");
const {
  scheduleStop,
} = require("../utils/markertScheduler");

let running = false;
let currentToken = null;

async function startMarketData(req, res) {
  try {
    if (running) {
      scheduleStop(internalStop);
      return res.json({
        success: true,
        message: "Already Running",
      });
    }

    const { token, exchangeType } = req.body;
    if (!token || exchangeType === undefined) {
      return res.status(400).json({
        success: false,
        message: "token and exchangeType are required",
      });
    }

    const session = await login();
    setSession(session);

    await connectWS(
      session,
      token,
      exchangeType,
      internalStop
    );

    running = true;
    currentToken = token;
    scheduleStop(internalStop);

    res.json({
      success: true,
      token,
      exchangeType,
    });
  } catch (err) {
    console.error("[startMarketData] ERROR:", err.message);
    res.status(500).json({
      success: false,
      message: err.message,
    });
  }
}

function internalStop() {
  try {
    closeWS();
  } catch (err) {
    console.error("[internalStop] Error closing WS:", err.message);
  }
  clearSession();
  running = false;
  currentToken = null;
}

function stopMarketData(req, res) {
  internalStop();
  res.json({
    success: true,
  });
}

function subscribe(req, res) {
  try {
    const { token, exchangeType } = req.body;
    if (!token || exchangeType === undefined) {
      return res.status(400).json({
        success: false,
        message: "token and exchangeType are required",
      });
    }
    subscribeToken(
      token,
      exchangeType
    );
    currentToken = String(token).trim();
    res.json({
      success: true,
      token: currentToken,
      exchangeType: Number(exchangeType),
    });
  } catch (err) {
    console.error("[subscribe] Error:", err.message);
    res.status(500).json({
      success: false,
      message: err.message,
    });
  }
}

function unsubscribe(req, res) {
  try {
    unsubscribeToken();
    currentToken = null;
    res.json({
      success: true,
    });
  } catch (err) {
    console.error("[unsubscribe] Error:", err.message);
    res.status(500).json({
      success: false,
      message: err.message,
    });
  }
}

function status(req, res) {
  const wsStatus = getWSStatus();
  res.json({
    running,
    currentToken,
    wsStatus,
  });
}

module.exports = {
  startMarketData,
  stopMarketData,
  subscribe,
  unsubscribe,
  status,
};
