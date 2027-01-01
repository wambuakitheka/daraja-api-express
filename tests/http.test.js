import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { openDatabase } from "../server/core.js";
import { createPayments } from "../server/payments.js";
import { createApp } from "../server/app.js";

const config={consumer_key:"test-key",consumer_secret:"test-secret",shortcode:"174379",
  passkey:"test-passkey",callback_base:"https://callback.example.test"};
const accepted={ResponseCode:"0",MerchantRequestID:"merchant-test",CheckoutRequestID:"checkout-test"};

async function fixture(t,callbackOnly=false,settings=config) {
  const db=openDatabase(":memory:");
  const provider={calls:0,async initiate(){this.calls++;return accepted;},
    async query(){return {...accepted,ResultCode:"0"};}};
  const payments=createPayments(db,provider);
  const allowedHosts=new Set();
  const server=createApp({payments,config:settings,callbackOnly,allowedHosts}).listen(0,"127.0.0.1");
  if(!server.listening) await once(server,"listening");
  const host="127.0.0.1:"+server.address().port;
  allowedHosts.add(host);
  t.after(async()=>{
    await new Promise(resolve=>{server.close(resolve);server.closeAllConnections();});
    db.close();
  });
  return {origin:"http://"+host,db,payments,provider};
}
async function session(origin) {
  const response=await fetch(origin+"/api/state");
  assert.equal(response.status,200);
  const data=await response.json();
  const cookie=response.headers.get("set-cookie").split(";")[0];
  assert.match(response.headers.get("set-cookie"),/HttpOnly/i);
  assert.match(response.headers.get("set-cookie"),/SameSite=Strict/i);
  return {data,headers:{Cookie:cookie,Origin:origin,"X-CSRF-Token":data.csrf,"Content-Type":"application/json"}};
}
const submit=(origin,headers,body)=>fetch(origin+"/api/payments",{method:"POST",headers,body:JSON.stringify(body)});

test("dashboard, static script, health and payment API",async t=>{
  const {origin,provider}=await fixture(t);
  const page=await fetch(origin+"/");
  assert.equal(page.status,200);
  assert.equal(page.headers.get("referrer-policy"),"same-origin");
  assert.match(await page.text(),/DARAJA API - Express/);
  assert.equal((await fetch(origin+"/app.js")).status,200);
  assert.equal((await (await fetch(origin+"/health/")).json()).environment,"sandbox");
  const {headers,data}=await session(origin);
  assert(data.configured);
  const body={requestId:randomUUID(),phone:"0712345678",amount:1};
  assert.equal((await submit(origin,headers,body)).status,201);
  assert.equal((await submit(origin,headers,body)).status,200);
  assert.equal(provider.calls,1);
  const query=await fetch(origin+"/api/payments/"+body.requestId+"/query",
    {method:"POST",headers,body:"{}"});
  assert.equal((await query.json()).payment.status,"confirmed");
  const state=await (await fetch(origin+"/api/state",{headers:{Cookie:headers.Cookie}})).json();
  assert.equal(state.stats.confirmedAmount,1);
  assert(!("callback_token" in state.payments[0]));
});
test("CSRF, origin and JSON enforcement",async t=>{
  const {origin,provider}=await fixture(t);
  const {headers}=await session(origin);
  const body={requestId:randomUUID(),phone:"0712345678",amount:1};
  assert.equal((await submit(origin,{"Content-Type":"application/json"},body)).status,403);
  assert.equal((await submit(origin,{...headers,Origin:"https://evil.example"},body)).status,403);
  assert.equal((await submit(origin,{...headers,"X-CSRF-Token":"a".repeat(64)},body)).status,403);
  assert.equal((await fetch(origin+"/api/payments",{method:"POST",headers:{...headers,"Content-Type":"text/plain"},body:"{}"})).status,415);
  assert.equal((await fetch(origin+"/api/payments",{method:"POST",headers,body:"{"})).status,400);
  assert.equal((await submit(origin,headers,{...body,amount:0})).status,400);
  assert.equal(provider.calls,0);
});
test("unconfigured application cannot initiate",async t=>{
  const {origin,provider}=await fixture(t,false,{});
  const {headers,data}=await session(origin);
  assert(!data.configured);
  assert.equal((await submit(origin,headers,{requestId:randomUUID(),phone:"0712345678",amount:1})).status,503);
  assert.equal(provider.calls,0);
});
test("callback-only listener excludes dashboard and static assets",async t=>{
  const {origin,payments,db}=await fixture(t,true);
  for(const route of ["/","/health/","/api/state","/app.js","/assets/app.css"])
    assert.equal((await fetch(origin+route)).status,404);
  const id=randomUUID();
  await payments.create({requestId:id,phone:"0712345678",amount:10});
  const p=db.prepare("SELECT * FROM payments WHERE id=?").get(id);
  const url=origin+"/callbacks/stk/"+p.callback_token+"/";
  assert.equal((await fetch(url)).status,405);
  const response=await fetch(url,{method:"POST",headers:{"Content-Type":"application/json"},
    body:JSON.stringify({Body:{stkCallback:{...accepted,ResultCode:0,CallbackMetadata:{Item:[
      {Name:"Amount",Value:10},{Name:"PhoneNumber",Value:254712345678},{Name:"MpesaReceiptNumber",Value:"TEST123"}]}}}})});
  assert.equal(response.status,200);
  assert.equal(payments.state().payments[0].status,"pending");
});
