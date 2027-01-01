import { validCredentials, validOrigin, record } from "../server/core.js";
import { createProvider, ProviderError } from "../server/daraja.js";
try {
  let input="";
  for await(const chunk of process.stdin) {
    input+=chunk;
    if (input.length>65536) throw new Error("Invalid configuration.");
  }
  const config=JSON.parse(input.replace(/^\uFEFF/,""));
  if(!record(config)||!validCredentials(config)||
    (config.callback_base && !validOrigin(config.callback_base))) throw new Error("Invalid configuration.");
  await createProvider(config).token();
  console.log("Sandbox OAuth credentials: VERIFIED");
} catch(error) {
  console.error(error instanceof ProviderError ? error.message : "OAuth or configuration verification failed.");
  process.exitCode=1;
}
