"use strict";
const $ = id => document.getElementById(id);
const form = $("payment-form");
const send = $("send");
const refresh = $("refresh");
const transactions = $("transactions");
let state = {configured:false, csrf:"", payments:[]};
let busy = false;
// Keep the same ID if a network failure makes the submission outcome uncertain.
let requestId = crypto.randomUUID();

function showError(message) {
  $("alert").textContent = message || "";
  $("alert").hidden = !message;
}
function updateControls() {
  send.disabled = busy || !state.configured || !state.csrf;
  refresh.disabled = busy;
  transactions.querySelectorAll("[data-query]").forEach(button =>
    button.disabled = busy || !state.configured || !state.csrf);
}
async function api(path, payload) {
  const options = { credentials:"same-origin", cache:"no-store" };
  if (payload !== undefined) {
    options.method = "POST";
    options.headers = {"Content-Type":"application/json","X-CSRF-Token":state.csrf};
    options.body = JSON.stringify(payload);
  }
  const response = await fetch(path,options);
  const data = await response.json().catch(()=>({}));
  if (!response.ok) throw new Error(data.error || "Request failed ("+response.status+").");
  return data;
}
const badges = {
  confirmed:["Confirmed","bg-emerald-100 text-emerald-800"],
  pending:["Pending","bg-amber-100 text-amber-800"],
  submitting:["Submitting","bg-indigo-100 text-indigo-800"],
  unknown:["Uncertain","bg-slate-200 text-slate-700"]
};
function formatDate(value) {
  if (!value) return "";
  return new Intl.DateTimeFormat("en-KE",{dateStyle:"medium",timeStyle:"short",
    timeZone:"Africa/Nairobi"}).format(new Date(value));
}
function render() {
  const {stats,payments} = state;
  $("total").textContent = stats.total;
  $("confirmed").textContent = stats.confirmed;
  $("outstanding").textContent = stats.total-stats.confirmed;
  $("confirmed-amount").textContent = "KES "+stats.confirmedAmount.toLocaleString("en-KE");
  $("setup").hidden = state.configured;
  $("empty").hidden = payments.length > 0;
  $("table").hidden = payments.length === 0;
  $("empty-title").textContent = "No transactions yet";
  $("empty-message").textContent = "Payment requests and confirmation status will appear here.";
  const rows = payments.map(p => {
    const row = $("transaction-template").content.cloneNode(true);
    const set = (key,value) => {row.querySelector("[data-"+key+"]").textContent=value;};
    set("ref",p.reference); set("phone",p.phone); set("date",formatDate(p.createdAt));
    set("amount","KES "+p.amount.toLocaleString("en-KE"));
    set("callback",p.callbackReceivedAt ? "Callback received: "+p.callbackCode : "");
    set("receipt",p.reportedReceipt ? "Reported receipt: "+p.reportedReceipt : "");
    set("message",p.message);
    set("checked",p.lastQueriedAt ? "Checked "+formatDate(p.lastQueriedAt) : "");
    const badge = badges[p.status] || badges.unknown;
    const status = row.querySelector("[data-status]");
    status.textContent = badge[0];
    status.className += " "+badge[1];
    const button = row.querySelector("[data-query]");
    button.dataset.query = p.id;
    button.hidden = !p.canQuery;
    row.querySelector("[data-no-query]").hidden = p.canQuery;
    return row;
  });
  transactions.replaceChildren(...rows);
  updateControls();
}
async function load() {
  state = await api("/api/state");
  render();
}
async function withProgress(message,button,label,operation) {
  if (busy) return;
  busy = true;
  showError("");
  $("progress-message").textContent = message;
  $("progress").hidden = false;
  form.setAttribute("aria-busy","true");
  const children = button ? Array.from(button.childNodes) : [];
  if (button) {
    const spinner = document.createElement("span");
    spinner.className = "payment-spinner button-spinner";
    spinner.setAttribute("aria-hidden","true");
    button.replaceChildren(spinner,document.createTextNode(label));
  }
  updateControls();
  try { await operation(); }
  catch (error) {
    showError(error.message || "Unable to complete request.");
    if (!state.stats) {
      $("empty-title").textContent = "Unable to load transactions";
      $("empty-message").textContent = "Select Refresh to try again.";
    }
  }
  finally {
    if (button) button.replaceChildren(...children);
    form.removeAttribute("aria-busy");
    $("progress").hidden = true;
    busy = false;
    updateControls();
  }
}
form.addEventListener("submit",event=>{
  event.preventDefault();
  if (!state.configured || busy || !form.reportValidity()) return;
  const input={requestId,phone:$("phone").value,amount:Number($("amount").value)};
  void withProgress("Sending STK Push to Daraja...",send,"Sending...",async()=>{
    try {
      await api("/api/payments",input);
    } catch(error) {
      throw new Error(error.message+" Refresh the transaction list before resubmitting. The current request ID has been retained.");
    }
    requestId=crypto.randomUUID();
    form.reset();
    // Require a refreshed dashboard before starting another payment.
    state.configured=false;
    try { await load(); }
    catch { throw new Error("Payment request recorded. Refresh transactions before submitting another."); }
  });
});
refresh.addEventListener("click",()=>void withProgress("Refreshing transactions...",refresh,"Refreshing...",load));
transactions.addEventListener("click",event=>{
  const button=event.target.closest("[data-query]");
  if (!button || button.hidden || !state.configured) return;
  void withProgress("Checking payment status with Daraja...",button,"Checking...",async()=>{
    await api("/api/payments/"+encodeURIComponent(button.dataset.query)+"/query",{});
    await load();
  });
});
void withProgress("Loading payment workspace...",null,null,load);
