import https from "node:https";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { ROOT, SANDBOX, configured, validCredentials, record } from "./core.js";

export class ProviderError extends Error {
  constructor(message, httpStatus = null) {
    super(message);
    this.httpStatus = httpStatus;
  }
}

export function requestJson(url, { body, basic, bearer } = {}) {
  return new Promise((resolve, reject) => {
    const endpoint = new URL(url);
    if (endpoint.origin !== SANDBOX || endpoint.username || endpoint.password)
      return reject(new ProviderError("Unexpected API endpoint."));
    const headers = { Accept: "application/json" };
    if (basic) headers.Authorization = "Basic " + Buffer.from(basic.join(":")).toString("base64");
    if (bearer) headers.Authorization = "Bearer " + bearer;
    const payload = body === undefined ? undefined : JSON.stringify(body);
    if (payload !== undefined) {
      headers["Content-Type"] = "application/json";
      headers["Content-Length"] = Buffer.byteLength(payload);
    }
    const caFile = join(ROOT, "config.local.ca.pem");
    const options = {
      method: payload === undefined ? "GET" : "POST",
      headers, rejectUnauthorized: true, signal: AbortSignal.timeout(30000)
    };
    if (existsSync(caFile)) options.ca = readFileSync(caFile);
    const req = https.request(endpoint, options, res => {
      if (res.statusCode < 200 || res.statusCode >= 300) {
        res.resume();
        return reject(new ProviderError("Daraja HTTP status: " + res.statusCode, res.statusCode));
      }
      const chunks = [];
      let bytes = 0;
      res.on("data", chunk => {
        bytes += chunk.length;
        if (bytes > 131072) {
          reject(new ProviderError("Provider response too large."));
          res.destroy();
          return;
        }
        chunks.push(chunk);
      });
      res.on("error", () => reject(new ProviderError("Provider response interrupted.")));
      res.on("end", () => {
        try {
          const value = JSON.parse(Buffer.concat(chunks).toString("utf8"));
          if (!record(value)) throw new Error();
          resolve(value);
        } catch { reject(new ProviderError("Invalid provider response.")); }
      });
    });
    req.on("error", error => {
      const code = typeof error.code === "string" && /^[A-Z0-9_]+$/.test(error.code)
        ? error.code : "UNKNOWN";
      reject(new ProviderError("HTTPS transport failed: " + code));
    });
    req.end(payload);
  });
}

export function createProvider(config, transport = requestJson) {
  async function token() {
    if (!validCredentials(config)) throw new ProviderError("Incomplete sandbox credentials.");
    const result = await transport(SANDBOX + "/oauth/v1/generate?grant_type=client_credentials",
      { basic: [config.consumer_key, config.consumer_secret] });
    if (typeof result.access_token !== "string" || !/^[!-~]+$/.test(result.access_token))
      throw new ProviderError("OAuth token not returned.");
    return result.access_token;
  }
  function signature() {
    const pieces = new Intl.DateTimeFormat("en-GB", {
      timeZone: "Africa/Nairobi", year: "numeric", month: "2-digit",
      day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23"
    }).formatToParts(new Date());
    const p = Object.fromEntries(pieces.map(({type, value}) => [type, value]));
    const timestamp = p.year + p.month + p.day + p.hour + p.minute + p.second;
    return { BusinessShortCode: config.shortcode, Timestamp: timestamp,
      Password: Buffer.from(config.shortcode + config.passkey + timestamp).toString("base64") };
  }
  async function post(path, body) {
    return transport(SANDBOX + path, { body, bearer: await token() });
  }
  return {
    token,
    async initiate(payment) {
      if (!configured(config)) throw new ProviderError("Incomplete sandbox configuration.");
      return post("/mpesa/stkpush/v1/processrequest", {
        ...signature(), TransactionType: "CustomerPayBillOnline", Amount: payment.amount,
        PartyA: payment.phone, PartyB: config.shortcode, PhoneNumber: payment.phone,
        CallBackURL: config.callback_base.replace(/\/$/, "") + "/callbacks/stk/" + payment.callback_token + "/",
        AccountReference: payment.reference, TransactionDesc: "WambuLabs payment"
      });
    },
    async query(checkoutId) {
      return post("/mpesa/stkpushquery/v1/query", { ...signature(), CheckoutRequestID: checkoutId });
    }
  };
}
