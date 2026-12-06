require("dotenv").config();

const { SmartAPI } = require("smartapi-javascript");
const speakeasy = require("speakeasy");

function cleanVal(v) {
  if (!v) return "";
  return String(v).replace(/^["']|["']$/g, "").trim();
}

async function login() {
  const apiKey = cleanVal(process.env.API_KEY);
  const clientCode = cleanVal(process.env.CLIENT_CODE);
  const password = cleanVal(process.env.PASSWORD);
  const totpSecret = cleanVal(process.env.TOTP_SECRET);

  if (!apiKey || !clientCode || !password || !totpSecret) {
    const missing = [
      !apiKey && "API_KEY",
      !clientCode && "CLIENT_CODE",
      !password && "PASSWORD",
      !totpSecret && "TOTP_SECRET",
    ].filter(Boolean).join(", ");
    throw new Error(`Missing required credentials in environment: ${missing}`);
  }

  const smartApi = new SmartAPI({
    api_key: apiKey,
    timeout: 30000,
  });

  const totp = speakeasy.totp({
    secret: totpSecret,
    encoding: "base32",
  });

  const response = await smartApi.generateSession(
    clientCode,
    password,
    totp,
  );

  if (!response) {
    throw new Error("No response returned from smartApi.generateSession");
  }

  if (response.status === false || !response.data || !response.data.jwtToken) {
    const errorReason =
      response.message ||
      response.error ||
      response.data?.message ||
      `Login failed (status: ${response.status}, errorcode: ${response.errorcode || response.errorCode || "none"})`;
    throw new Error(errorReason);
  }

  return {
    smartApi,
    jwtToken: response.data.jwtToken,
    refreshToken: response.data.refreshToken,
    feedToken: response.data.feedToken,
  };
}

module.exports = login;
