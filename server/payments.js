import { randomBytes } from "node:crypto";
import {
  InputError, normalizePhone, normalizeAmount, validId, validProviderId,
  callbackToken, validToken, resultCode, record, now
} from "./core.js";

export function createPayments(db, provider) {
  const find = id => db.prepare("SELECT * FROM payments WHERE id = ?").get(id);
  const safe = p => ({
    id: p.id, reference: p.reference, phone: p.phone.slice(0,5) + "****" + p.phone.slice(-3),
    amount: p.amount, status: p.status, message: p.message, createdAt: p.created_at,
    callbackCode: p.callback_code, callbackReceivedAt: p.callback_received_at,
    reportedReceipt: p.reported_receipt, lastQueriedAt: p.last_queried_at,
    canQuery: !!p.checkout_request_id && p.status !== "confirmed"
  });

  async function create(input) {
    if (!record(input) || !validId(input.requestId) ||
      Object.keys(input).some(k => !["requestId","phone","amount"].includes(k)))
      throw new InputError("Invalid payment request.");
    const id = input.requestId;
    const phone = normalizePhone(input.phone);
    const amount = normalizeAmount(input.amount);
    const inserted = db.prepare(`
      INSERT INTO payments(id,callback_token,reference,phone,amount,status,message,created_at)
      VALUES(?,?,?,?,?,'submitting','Submitting payment request.',?)
      ON CONFLICT(id) DO NOTHING
    `).run(id, callbackToken(), "WL" + randomBytes(5).toString("hex").toUpperCase(), phone, amount, now());
    if (!inserted.changes) {
      const existing = find(id);
      if (existing.phone !== phone || existing.amount !== amount)
        throw new InputError("Request identifier already belongs to a different payment.", 409);
      return { payment: safe(existing), created: false };
    }

    try {
      const response = await provider.initiate(find(id));
      if (resultCode(response.ResponseCode) !== 0 ||
        !validProviderId(response.MerchantRequestID) || !validProviderId(response.CheckoutRequestID))
        throw new Error("Uncertain acceptance");
      db.prepare(`
        UPDATE payments SET status='pending', merchant_request_id=?, checkout_request_id=?,
          message='STK request accepted. Awaiting confirmation.' WHERE id=?
      `).run(response.MerchantRequestID, response.CheckoutRequestID, id);
    } catch {
      db.prepare(`
        UPDATE payments SET status='unknown',
          message='Request outcome uncertain. Check Daraja before resubmitting.' WHERE id=?
      `).run(id);
    }
    return { payment: safe(find(id)), created: true };
  }

  async function query(id) {
    const p = find(id);
    if (!p) return null;
    if (p.status === "confirmed" || !p.checkout_request_id) return safe(p);
    try {
      const response = await provider.query(p.checkout_request_id);
      const matches = response.CheckoutRequestID === p.checkout_request_id &&
        (response.MerchantRequestID === undefined || response.MerchantRequestID === p.merchant_request_id);
      const code = matches ? resultCode(response.ResultCode) : null;
      const success = matches && code === 0 && resultCode(response.ResponseCode) === 0;
      db.prepare(`
        UPDATE payments SET status=?,query_result_code=?,last_queried_at=?,message=?
        WHERE id=? AND status<>'confirmed'
      `).run(success ? "confirmed" : p.status, code, now(),
        success ? "Payment confirmed by Daraja status query." :
          "Latest query has not confirmed payment.", id);
    } catch {
      db.prepare(`
        UPDATE payments SET last_queried_at=?,message='Status query unavailable. Check again later.'
        WHERE id=? AND status<>'confirmed'
      `).run(now(), id);
    }
    return safe(find(id));
  }

  function callback(token, payload) {
    if (!validToken(token)) return 404;
    const p = db.prepare("SELECT * FROM payments WHERE callback_token=?").get(token);
    if (!p) return 404;
    const event = payload?.Body?.stkCallback;
    if (!record(event)) return 400;
    const code = resultCode(event.ResultCode);
    if (code === null) return 400;
    if (!p.checkout_request_id) return 409;
    if (event.CheckoutRequestID !== p.checkout_request_id || event.MerchantRequestID !== p.merchant_request_id)
      return 400;
    let receipt = "";
    if (code === 0) {
      const items = event.CallbackMetadata?.Item;
      if (!Array.isArray(items)) return 400;
      const values = new Map();
      for (const item of items) {
        if (!record(item) || typeof item.Name !== "string" || values.has(item.Name)) return 400;
        values.set(item.Name, item.Value);
      }
      const phone = values.get("PhoneNumber");
      if (typeof values.get("Amount") !== "number" || values.get("Amount") !== p.amount ||
        !["number","string"].includes(typeof phone) || String(phone) !== p.phone) return 400;
      const candidate = values.get("MpesaReceiptNumber");
      if (typeof candidate === "string" && /^[a-zA-Z0-9]{1,40}$/.test(candidate)) receipt = candidate;
    }
    db.prepare(`
      UPDATE payments SET callback_code=?,callback_received_at=?,reported_receipt=?
      WHERE id=? AND callback_received_at IS NULL
    `).run(code,now(),receipt,p.id);
    return 200;
  }

  function state() {
    const stats = db.prepare(`
      SELECT COUNT(*) AS total,COALESCE(SUM(status='confirmed'),0) AS confirmed,
        COALESCE(SUM(CASE WHEN status='confirmed' THEN amount ELSE 0 END),0) AS confirmedAmount
      FROM payments
    `).get();
    return { stats, payments: db.prepare("SELECT * FROM payments ORDER BY created_at DESC LIMIT 100").all().map(safe) };
  }

  return { create, query, callback, state };
}
