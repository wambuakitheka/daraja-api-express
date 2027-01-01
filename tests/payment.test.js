import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { openDatabase, normalizePhone, normalizeAmount, validOrigin, validCsrf, SANDBOX, parseDotenv, configFromEnv } from "../server/core.js";
import { createPayments } from "../server/payments.js";
import { createProvider, ProviderError } from "../server/daraja.js";

const config={consumer_key:"test-key",consumer_secret:"test-secret",shortcode:"174379",
  passkey:"test-passkey",callback_base:"https://callback.example.test"};
const accepted={ResponseCode:"0",MerchantRequestID:"merchant-test",CheckoutRequestID:"checkout-test"};

function fixture(t) {
  const db=openDatabase(":memory:");
  t.after(()=>db.close());
  const mock={calls:0, response:accepted, result:{}, fail:false, failQuery:false,
    async initiate(){this.calls++;if(this.fail)throw new ProviderError("Mock timeout"); return this.response;},
    async query(){if(this.failQuery)throw new ProviderError("Mock timeout");return this.result;}};
  return {db,mock,service:createPayments(db,mock)};
}
const input=(extra={})=>({requestId:randomUUID(),phone:"0712345678",amount:10,...extra});
const callback=(extra={})=>({Body:{stkCallback:{...accepted,ResultCode:0,
  CallbackMetadata:{Item:[
    {Name:"Amount",Value:10},{Name:"PhoneNumber",Value:254712345678},{Name:"MpesaReceiptNumber",Value:"TEST123"}
  ]},...extra}}});

test("phone and whole-amount validation",()=>{
  assert.equal(normalizePhone("+254 712-345678"),"254712345678");
  assert.throws(()=>normalizePhone("123"));
  assert.throws(()=>normalizeAmount(0));
  assert.throws(()=>normalizeAmount(1.5));
  assert.throws(()=>normalizeAmount("10"));
  assert.throws(()=>normalizeAmount(1001));
});
test("configuration and CSRF fail closed",()=>{
  assert(validOrigin("https://callback.example.test"));
  for(const url of ["http://localhost:8322","https://127.0.0.1","https://a.b/path","https://a.b?x=1"])
    assert(!validOrigin(url));
  const token="a".repeat(64),host="127.0.0.1:8321",origin="http://"+host;
  assert(validCsrf(token,token,origin,host,"same-origin"));
  assert(!validCsrf(token,token,"null",host));
  assert(!validCsrf(token,"b".repeat(64),origin,host));
  assert(!validCsrf(token,token,origin,host,"cross-site"));
});
test("initiation, duplicate requests and safe projection",async t=>{
  const {service,mock}=fixture(t);
  const data=input();
  const result=await service.create(data);
  assert.equal(result.payment.status,"pending");
  assert.equal(result.payment.phone,"25471****678");
  assert(!("callback_token" in result.payment));
  const again=await service.create(data);
  assert(!again.created);
  assert.equal(mock.calls,1);
  await assert.rejects(()=>service.create({...data,amount:20}),{status:409});
  assert.equal(service.state().stats.total,1);
});
test("uncertain initiation preserved; no blind retry",async t=>{
  const {service,mock}=fixture(t);
  mock.fail=true;
  const data=input();
  const result=await service.create(data);
  assert.equal(result.payment.status,"unknown");
  await service.create(data);
  assert.equal(mock.calls,1);
});
test("invalid provider acceptance cannot be confirmed",async t=>{
  const {service,mock}=fixture(t);
  mock.response={ResponseCode:"0"};
  assert.equal((await service.create(input())).payment.status,"unknown");
});
test("callback validation, replay protection and query reconciliation",async t=>{
  const {db,service,mock}=fixture(t);
  const data=input();
  await service.create(data);
  const p=db.prepare("SELECT * FROM payments WHERE id=?").get(data.requestId);
  assert.equal(service.callback("a".repeat(64),callback()),404);
  assert.equal(service.callback(p.callback_token,callback({CheckoutRequestID:"wrong"})),400);
  const wrong=callback();wrong.Body.stkCallback.CallbackMetadata.Item[0].Value=20;
  assert.equal(service.callback(p.callback_token,wrong),400);
  const wrongPhone=callback();wrongPhone.Body.stkCallback.CallbackMetadata.Item[1].Value=254700000000;
  assert.equal(service.callback(p.callback_token,wrongPhone),400);
  assert.equal(service.callback(p.callback_token,callback()),200);
  assert.equal(service.state().payments[0].status,"pending");
  const replay=callback();replay.Body.stkCallback.CallbackMetadata.Item[2].Value="OTHER123";
  assert.equal(service.callback(p.callback_token,replay),200);
  assert.equal(service.state().payments[0].reportedReceipt,"TEST123");
  mock.result={...accepted, ResultCode:"1032"};
  assert.equal((await service.query(data.requestId)).status,"pending");
  mock.result={...accepted,CheckoutRequestID:"wrong",ResultCode:"0"};
  assert.equal((await service.query(data.requestId)).status,"pending");
  mock.result={...accepted,ResultCode:"0"};
  assert.equal((await service.query(data.requestId)).status,"confirmed");
  mock.result.ResultCode="1032";
  assert.equal((await service.query(data.requestId)).status,"confirmed");
  assert.equal(service.state().stats.confirmedAmount,10);
});
test("early callback is rejected safely",async t=>{
  const {db,service,mock}=fixture(t);
  mock.fail=true;
  const data=input();
  await service.create(data);
  const p=db.prepare("SELECT * FROM payments WHERE id=?").get(data.requestId);
  assert.equal(service.callback(p.callback_token,callback()),409);
});
test("failed query leaves payment pending",async t=>{
  const {service,mock}=fixture(t);
  const data=input();
  await service.create(data);
  mock.failQuery=true;
  assert.equal((await service.query(data.requestId)).status,"pending");
});
test("Daraja OAuth, STK and query request contracts",async()=>{
  const calls=[];
  const provider=createProvider(config,async(url,opts)=>{
    calls.push({url,...opts});
    return opts.basic?{access_token:"mock-token"}:accepted;
  });
  const payment={phone:"254712345678",amount:10,reference:"WL1234567890",callback_token:"b".repeat(64)};
  await provider.initiate(payment);
  assert.equal(calls[0].url,SANDBOX+"/oauth/v1/generate?grant_type=client_credentials");
  assert.deepEqual(calls[0].basic,["test-key","test-secret"]);
  assert.equal(calls[1].url,SANDBOX+"/mpesa/stkpush/v1/processrequest");
  assert.equal(calls[1].bearer,"mock-token");
  const p=calls[1].body;
  assert.match(p.Timestamp,/^[0-9]{14}$/);
  assert.equal(Buffer.from(p.Password,"base64").toString(),"174379test-passkey"+p.Timestamp);
  assert.equal(p.TransactionType,"CustomerPayBillOnline");
  assert.equal(p.PhoneNumber,payment.phone);
  assert.equal(p.Amount,10);
  assert.equal(p.CallBackURL,config.callback_base+"/callbacks/stk/"+payment.callback_token+"/");
  await provider.query("checkout-test");
  assert.equal(calls[3].url,SANDBOX+"/mpesa/stkpushquery/v1/query");
  assert.equal(calls[3].body.CheckoutRequestID,"checkout-test");
});

test("dotenv preserves quoted secrets, supports placeholders and rejects duplicate variables", () => {
  const secret = 'abc#= $ " \\ value';
  const text = [
    "# sandbox",
    "DARAJA_CONSUMER_KEY=test-key",
    "DARAJA_CONSUMER_SECRET=" + JSON.stringify(secret),
    "DARAJA_SHORTCODE=174379",
    "DARAJA_PASSKEY='literal#key'",
    "DARAJA_CALLBACK_BASE_URL="
  ].join("\n");
  const c = configFromEnv(parseDotenv(text));
  assert.equal(c.consumer_secret, secret);
  assert.equal(c.passkey, "literal#key");
  assert.equal(c.callback_base, "");
  assert.throws(() => parseDotenv("DARAJA_PASSKEY=a\nDARAJA_PASSKEY=b"));
  assert.throws(() => parseDotenv('DARAJA_PASSKEY="unterminated'));
});
