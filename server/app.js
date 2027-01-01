import express from "express";
import { join } from "node:path";
import { ROOT, configured, validId, callbackToken, validToken, validCsrf, InputError } from "./core.js";

const cookieName = "wambu_daraja_express_csrf";

function cookieToken(req) {
  const matches = (req.get("cookie") || "").split(";").map(x => x.trim())
    .filter(x => x.startsWith(cookieName + "="));
  if (matches.length !== 1) return null;
  const value = matches[0].slice(cookieName.length + 1);
  return validToken(value) ? value : null;
}

export function createApp({ payments, config, callbackOnly = false,
  allowedHosts = new Set(["127.0.0.1:8321","localhost:8321"]) }) {
  const app = express();
  app.disable("x-powered-by");
  app.enable("strict routing");
  app.use((req, res, next) => {
    res.set({
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      "X-Frame-Options": "DENY",
      "Referrer-Policy": callbackOnly ? "no-referrer" : "same-origin",
      "Content-Security-Policy": "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'"
    });
    if (!callbackOnly && !allowedHosts.has(req.get("host")))
      return res.status(404).json({error:"Not found."});
    next();
  });

  const parseJson = express.json({limit:"32kb", strict:true});
  const jsonRequired = (req,res,next) => req.is("application/json")
    ? next() : res.status(415).json({error:"JSON required."});

  if (callbackOnly) {
    app.post("/callbacks/stk/:token/", jsonRequired, parseJson, (req,res) => {
      const status = payments.callback(req.params.token, req.body);
      return res.status(status).json(status === 200
        ? {ResultCode:0, ResultDesc:"Accepted"} : {error:"Callback not accepted."});
    });
    app.all("/callbacks/stk/:token/", (req,res) =>
      res.set("Allow","POST").status(405).json({error:"Method not allowed."}));
  } else {
    app.get("/health/", (_req,res) => res.json({
      status:"ok", product:"daraja-api-express", environment:"sandbox"
    }));

    app.get("/api/state", (req,res) => {
      let csrf = cookieToken(req);
      if (!csrf) {
        csrf = callbackToken();
        res.cookie(cookieName, csrf, {httpOnly:true, sameSite:"strict", path:"/"});
      }
      res.json({ ...payments.state(), configured:configured(config), csrf });
    });

    const csrfRequired = (req,res,next) => {
      if (!validCsrf(cookieToken(req),req.get("x-csrf-token"),
        req.get("origin"),req.get("host"),req.get("sec-fetch-site")))
        return res.status(403).json({error:"CSRF verification failed."});
      next();
    };
    const ready = (_req,res,next) => configured(config)
      ? next() : res.status(503).json({error:"Configure sandbox credentials and callback origin."});

    app.post("/api/payments", csrfRequired, jsonRequired, parseJson, ready, async (req,res) => {
      const result = await payments.create(req.body);
      res.status(result.created ? 201 : 200).json(result);
    });
    app.post("/api/payments/:id/query", csrfRequired, jsonRequired, parseJson, ready, async (req,res) => {
      if (!validId(req.params.id)) return res.status(404).json({error:"Payment not found."});
      const payment = await payments.query(req.params.id);
      if (!payment) return res.status(404).json({error:"Payment not found."});
      res.json({payment});
    });
    app.use("/api", (_req,res)=> res.status(404).json({error:"Not found."}));
    for (const [route,file] of [
      ["/","index.html"], ["/app.js","app.js"], ["/assets/app.css","assets/app.css"],
      ["/assets/progress.css","assets/progress.css"], ["/assets/favicon.svg","assets/favicon.svg"]
    ]) app.get(route,(_req,res)=>res.sendFile(join(ROOT,"public",file),{cacheControl:false}));
  }

  app.use((_req,res)=>res.status(404).json({error:"Not found."}));

  app.use((error,_req,res,_next) => {
    if (error instanceof InputError) return res.status(error.status).json({error:error.message});
    if (error.type === "entity.parse.failed") return res.status(400).json({error:"Invalid JSON."});
    if (error.type === "entity.too.large") return res.status(413).json({error:"Request too large."});
    console.error("Application request failed:",error.name);
    res.status(500).json({error:"Unable to process request. Check transaction status before retrying."});
  });
  return app;
}
