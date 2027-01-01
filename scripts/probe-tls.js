import { SANDBOX } from "../server/core.js";
import { requestJson, ProviderError } from "../server/daraja.js";
try {
  await requestJson(SANDBOX + "/oauth/v1/generate?grant_type=client_credentials");
  console.log("HTTPS connection: VERIFIED");
} catch (error) {
  if (error instanceof ProviderError && error.httpStatus) {
    console.log("HTTPS connection: VERIFIED (unauthenticated HTTP " + error.httpStatus + ")");
  } else {
    console.error(error instanceof ProviderError ? error.message : "HTTPS verification failed.");
    process.exitCode = 1;
  }
}
