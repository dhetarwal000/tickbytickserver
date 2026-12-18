const { google } = require("googleapis");

const rawCreds = process.env.GOOGLE_SERVICE_ACCOUNT_JSON;

const auth = new google.auth.GoogleAuth({
  ...(rawCreds ? { credentials: JSON.parse(rawCreds) } : {}),
  scopes: ["https://www.googleapis.com/auth/spreadsheets"],
});

const sheets = google.sheets({
  version: "v4",
  auth,
});

const SPREADSHEET_ID = process.env.SPREADSHEET_ID_CRUDEOIL || process.env.SPREADSHEET_ID;
const buffer = [];
const MAX_ROWS = 100;
const FLUSH_INTERVAL_MS = 15000;

let isFlushing = false;

setInterval(() => {
  if (buffer.length > 0) {
    flushBuffer().catch((err) => {
      console.error("Scheduled flush error:", err.message);
    });
  }
}, FLUSH_INTERVAL_MS);

function getLocalISTTime() {
  return new Intl.DateTimeFormat("en-IN", {
    timeZone: "Asia/Kolkata",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  }).format(new Date());
}

/**
 * Appends incoming raw tick and order-book data to the buffer.
 * Flushes to Google Sheets only when buffer.length >= MAX_ROWS.
 */
async function appendTick(data) {
  if (!data || typeof data !== "object" || !data.token || data.last_traded_price === undefined) return;

  const ltp = Number(data.last_traded_price || 0) / 100;
  const ltq = Number(data.last_traded_quantity || 0);
  const avgPrice = Number(data.avg_traded_price || 0) / 100;
  const volume = Number(data.vol_traded || 0);
  const oi = Number(data.open_interest || 0);
  const oiChange = Number(data.open_interest_change || 0);
  const totalBuyQty = Number(data.total_buy_quantity || 0);
  const totalSellQty = Number(data.total_sell_quantity || 0);
  const token = String(data.token || "").replace(/"/g, "");

  const buyDepth = data.best_5_buy_data || [];
  const sellDepth = data.best_5_sell_data || [];

  const topBidPrice = buyDepth.length > 0 ? Number(buyDepth[0].price || 0) / 100 : ltp;
  const topBidQty = buyDepth.length > 0 ? Number(buyDepth[0].quantity || 0) : 0;
  const lowestBidPrice = buyDepth.length > 0 ? Number(buyDepth[buyDepth.length - 1].price || 0) / 100 : topBidPrice;
  const topAskPrice = sellDepth.length > 0 ? Number(sellDepth[0].price || 0) / 100 : ltp;
  const topAskQty = sellDepth.length > 0 ? Number(sellDepth[0].quantity || 0) : 0;
  const highestAskPrice = sellDepth.length > 0 ? Number(sellDepth[sellDepth.length - 1].price || 0) / 100 : topAskPrice;

  const horizontalSpread = Number((topAskPrice - topBidPrice).toFixed(2));
  const buyVerticalSpread = Number((topBidPrice - lowestBidPrice).toFixed(2));
  const sellVerticalSpread = Number((highestAskPrice - topAskPrice).toFixed(2));
  const spreadDifference = Number((buyVerticalSpread - sellVerticalSpread).toFixed(2));

  const rawBest5BuyQty = buyDepth.reduce((sum, level) => sum + Number(level.quantity || 0), 0);
  const rawBest5SellQty = sellDepth.reduce((sum, level) => sum + Number(level.quantity || 0), 0);
  const orderBookImbalance = rawBest5BuyQty - rawBest5SellQty;
  const best5BuyOrders = buyDepth.reduce((sum, level) => sum + Number(level.no_of_orders || 0), 0);
  const best5SellOrders = sellDepth.reduce((sum, level) => sum + Number(level.no_of_orders || 0), 0);

  // Columns A:W -> time, token, ltp, ltq, avgPrice, volume, oi, oiChange,
  // horizontalSpread, buyVerticalSpread, sellVerticalSpread, spreadDifference,
  // totalBuyQty, totalSellQty, rawBest5BuyQty, rawBest5SellQty,
  // orderBookImbalance, best5BuyOrders, best5SellOrders,
  // topBidPrice, topBidQty, topAskPrice, topAskQty
  buffer.push([
    getLocalISTTime(),
    token,
    ltp,
    ltq,
    avgPrice,
    volume,
    oi,
    oiChange,
    horizontalSpread,
    buyVerticalSpread,
    sellVerticalSpread,
    spreadDifference,
    totalBuyQty,
    totalSellQty,
    rawBest5BuyQty,
    rawBest5SellQty,
    orderBookImbalance,
    best5BuyOrders,
    best5SellOrders,
    topBidPrice,
    topBidQty,
    topAskPrice,
    topAskQty,
  ]);

  if (buffer.length >= MAX_ROWS) {
    await flushBuffer();
  }
}

/**
 * Atomically drains the buffer and appends to Google Sheets.
 */
async function flushBuffer() {
  if (isFlushing || !buffer.length) return;
  if (!SPREADSHEET_ID) {
    console.error("Error writing to Google Sheets: SPREADSHEET_ID_CRUDEOIL / SPREADSHEET_ID is not set");
    buffer.length = 0;
    return;
  }

  isFlushing = true;
  const values = buffer.splice(0, buffer.length);

  try {
    await sheets.spreadsheets.values.append({
      spreadsheetId: SPREADSHEET_ID,
      range: "Sheet1!A:W",
      valueInputOption: "RAW",
      insertDataOption: "INSERT_ROWS",
      requestBody: { values },
    });
    console.log(`[Sheets Crude] Flushed ${values.length} rows`);
  } catch (err) {
    console.error("Error writing to Google Sheets:", err.message);
    buffer.unshift(...values);
  } finally {
    isFlushing = false;
  }
}

module.exports = {
  appendTick,
  flushBuffer,
};
