import { readConfig, openDatabase } from "./core.js";
import { createProvider } from "./daraja.js";
import { createPayments } from "./payments.js";
import { createApp } from "./app.js";

const callbackOnly = process.env.DARAJA_CALLBACK_ONLY === "1";
const config = readConfig();
const db = openDatabase();
const payments = createPayments(db, createProvider(config));
const port = callbackOnly ? 8322 : 8321;
const server = createApp({payments,config,callbackOnly}).listen(port,"127.0.0.1",() => {
  console.log("DARAJA API - EXPRESS | " + (callbackOnly ? "callback listener" : "dashboard"));
  console.log("Sandbox: http://127.0.0.1:" + port);
});
server.once("error",error => {
  console.error("Server failed:",error.code || "UNKNOWN");
  db.close();
  process.exitCode=1;
});
let stopping=false;
function stop() {
  if(stopping) return;
  stopping=true;
  server.close(()=>{db.close();process.exit(0);});
}
process.once("SIGINT",stop);
process.once("SIGTERM",stop);
