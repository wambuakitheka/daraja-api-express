# DARAJA API - Express

A standalone WambuLabs M-Pesa Express sandbox integration using
Express, native HTML, Tailwind CSS, vanilla JavaScript and SQLite.

The dashboard uses normal HTML and the browser Fetch API; it does not
require React, TypeScript, a template engine or a separate frontend server.

## Features

- Daraja OAuth, STK Push and STK Query.
- SQLite persistence via Node.js native node:sqlite.
- Responsive dashboard with loading indicators during retrieval, payment
  initiation, status checks and refresh.
- Input validation, same-origin CSRF checks and duplicate request protection.
- Separate callback-only listener, per-payment random callback tokens and
  identifier, phone and amount checks.
- Mocked service and HTTP regression tests.
- Hidden interactive credential entry in Windows PowerShell.
- Explicit sandbox-only configuration and production migration guidance.

## Requirements

Node.js 22.13 or newer with node:sqlite, npm, Git, a Daraja sandbox
application and an HTTPS tunnel for callback testing.

## Installation

    git clone https://github.com/wambuakitheka/daraja-api-express.git
    cd daraja-api-express
    npm ci
    npm run css:build
    node scripts/init-db.js
    npm test

The SQLite database at data/payments.sqlite3 is created automatically.
No external database, API server or generated frontend framework is required.

## Create a Daraja sandbox application

1. Visit https://developer.safaricom.co.ke/.
2. Sign in or create a developer account.
3. Create an application with M-Pesa Express Sandbox enabled.
4. Obtain the Consumer Key, Consumer Secret, test shortcode and
   M-Pesa Express Passkey from the portal's sandbox test data.
5. Use a test phone number provided by the sandbox.

The default shortcode is 174379. Confirm the correct test values
against the application in your Daraja account.

## Private configuration

Windows PowerShell:

    powershell.exe -NoProfile -ExecutionPolicy Bypass -File scripts/configure-sandbox.ps1

Enter the Consumer Key, Consumer Secret and Passkey at the hidden
prompts. Press Enter to retain existing values on subsequent runs.
Enter the assigned shortcode and public callback origin when prompted.

The script verifies the OAuth credentials before saving them atomically
to .env. It does not print or save the returned access token.
The passkey and shortcode are not verified by OAuth alone.

The callback origin may initially be left blank.

On other platforms copy .env.example to .env and
configure it privately. Never commit the real configuration.

| Key | Description |
| --- | --- |
| DARAJA_CONSUMER_KEY | Daraja sandbox application OAuth key |
| DARAJA_CONSUMER_SECRET | Daraja sandbox application OAuth secret |
| DARAJA_SHORTCODE | Assigned sandbox shortcode |
| DARAJA_PASSKEY | M-Pesa Express sandbox passkey |
| DARAJA_CALLBACK_BASE_URL | Public HTTPS origin for the callback-only listener |

The local configuration is plaintext. Restrict its permissions to
your own account and keep it out of shared logs and screenshots.

## HTTPS trust

Test the outbound TLS connection without credentials:

    node scripts/probe-tls.js

A verified HTTP 400 or 401 from an unauthenticated request means the
HTTPS connection succeeded; it does not mean OAuth succeeded.

Node uses its default trusted certificates unless an explicitly installed
trusted CA bundle is present at config.local.ca.pem. The optional file
is ignored by Git. Use a maintained, trusted CA bundle such as an approved
Mozilla-derived certificate bundle, not an arbitrary server certificate.

TLS certificate verification and hostname checking remain enabled.
Never disable TLS verification to make Daraja requests work.

## Environment file conventions

The tracked .env.example contains public sandbox defaults and blank
credential placeholders. The private .env is ignored by Git and loaded
by the application at startup (Express) or per request (PHP).

Use KEY=value entries. Values may be unquoted, single-quoted literal
strings, or double-quoted strings with JSON escaping. Values are never
interpolated or executed as shell commands. The private setup utility
writes the file atomically after OAuth verification.

The Daraja variable names match the WambuLabs Django integration.
The sandbox host remains fixed: changing environment values does not
enable production payments. The optional trusted CA certificate bundle
config.local.ca.pem is separate from the credentials and is also ignored.

For a new clone on any platform, copy .env.example to .env, then fill
the values privately or run the Windows configuration utility. Never
copy real credentials back into .env.example.

## Start the callback listener

Open a dedicated terminal in the repository.

Windows PowerShell:

    $env:DARAJA_CALLBACK_ONLY = "1"
    npm start

Linux or macOS:

    DARAJA_CALLBACK_ONLY=1 npm start

The callback listener binds to http://127.0.0.1:8322 and accepts only
the transaction callback route. Dashboard routes and static assets are
not available through this listener.

Keep the terminal running.

## Start the HTTPS callback tunnel

In another terminal:

    ngrok http http://127.0.0.1:8322

The explicit IPv4 address prevents localhost IPv6 resolution mismatches.
Do not tunnel dashboard port 8321.

Copy the new public HTTPS forwarding origin (without a path or query
string) and rerun the private configuration utility. Do not reuse a
tunnel connected to another application.

A request to the public root is expected to receive HTTP 404. A GET
to a syntactically valid callback route receives HTTP 405.
The complete callback URL is generated uniquely for each payment.

## Start the dashboard

In another Windows PowerShell window:

    Remove-Item Env:DARAJA_CALLBACK_ONLY -ErrorAction SilentlyContinue
    npm start

On Linux or macOS, run npm start with DARAJA_CALLBACK_ONLY unset.

Open http://127.0.0.1:8321.

The server loads the configuration at startup, so restart the dashboard
after changing credentials or callback origin. Keep the callback listener
and tunnel running during sandbox testing.

## Test a sandbox payment

1. Check that the sandbox setup warning has disappeared.
2. Enter the sandbox test phone number and a small test amount such as KES 1.
3. Select Send STK Push and wait for the processing indicator.
4. Complete the applicable sandbox simulation or authorization.
5. Refresh to inspect callback reports.
6. Use Check status to query the stored CheckoutRequestID.

Sandbox behavior can differ from real mobile handset STK delivery.
Never enter an M-Pesa PIN into the web application.

## Payment lifecycle

Submitting: The request is registered locally before contacting Daraja.

Pending: Daraja returned an accepted initiation with provider identifiers.
An accepted request does not mean the payment completed.

Uncertain: The transport or acceptance response did not establish the
outcome. Check Daraja before submitting again; never blindly retry.
Repeating the same request ID does not initiate another push.

Confirmed: A matching authenticated STK Query returned both successful
response and result codes. Confirmation cannot subsequently be downgraded
by a failed query.

Callbacks are processed as provider reports, not independent financial
proof. The callback must match its random token and stored provider IDs.
For a reported success, amount and phone number must also match. The
first valid callback is retained; replays cannot replace its receipt.

Early callbacks before initiation identifiers are saved return HTTP 409.
Use the status query to reconcile that request. A production extension
should durably persist and reconcile early callbacks.

A reported receipt is not independently verified settlement evidence.

The loading indicators represent active browser requests, not actual
payment completion percentages. The dashboard remains responsive and
prevents simultaneous button submissions. After a network failure the
current request ID persists until the page is reloaded or the API
responds successfully; inspect transaction history before retrying.

## Daraja API

Sandbox base URL:

    https://sandbox.safaricom.co.ke

| Operation | HTTP method | Path |
| --- | --- | --- |
| OAuth | GET | /oauth/v1/generate |
| STK Push | POST | /mpesa/stkpush/v1/processrequest |
| STK Query | POST | /mpesa/stkpushquery/v1/query |

OAuth uses HTTP Basic authentication with grant_type=client_credentials.
Each STK request uses a Bearer access token.

M-Pesa Express password:

    Base64(BusinessShortCode + Passkey + Timestamp)

The timestamp uses YYYYMMDDHHMMSS in Africa/Nairobi.
Base64 is encoding, not encryption. Never log generated passwords.

| STK Push field | Purpose |
| --- | --- |
| BusinessShortCode | Authorized business identifier |
| Password | Encoded shortcode, passkey and timestamp |
| Timestamp | Request timestamp |
| TransactionType | PayBill or Buy Goods operation |
| Amount | Payment amount in KES |
| PartyA | Customer number |
| PartyB | Receiving business identifier |
| PhoneNumber | Number receiving the prompt |
| CallBackURL | Public HTTPS callback with random token |
| AccountReference | Local payment reference |
| TransactionDesc | Description |

This example uses CustomerPayBillOnline and the assigned sandbox
shortcode for both BusinessShortCode and PartyB.

## Local HTTP API

| Method | Endpoint | Purpose |
| --- | --- | --- |
| GET | / | Local dashboard |
| GET | /health/ | Application health |
| GET | /api/state | Dashboard state and CSRF token |
| POST | /api/payments | Initiate a payment |
| POST | /api/payments/{id}/query | Reconcile payment status |
| POST | /callbacks/stk/{token}/ | Callback-only listener |

Mutation requests require application/json, a matching CSRF cookie
and token header, and a same-origin browser Origin header.
The local dashboard rejects unexpected Host headers. The callback-only
listener exposes no other application routes. No CORS policy allows
cross-origin access to private dashboard data.

The dashboard is not an authenticated multi-user payment service.

## Source structure

- server/core.js: configuration, validation and SQLite database.
- server/daraja.js: TLS-verified HTTP client and Daraja API contract.
- server/payments.js: payment service and reconciliation.
- server/app.js: Express routing and security.
- server/index.js: dashboard and callback server startup.
- public/index.html: standalone HTML dashboard.
- public/app.js: vanilla JavaScript and Fetch API client.
- assets/input.css and public/assets/progress.css: Tailwind and progress styles.
- scripts/: private configuration, TLS probe and database initialization.
- tests/: mocked service and HTTP integration tests.

## Tests

    npm test

The tests use simulated Daraja responses and in-memory SQLite. They do not
initiate real STK requests, use private credentials or transfer money.

## Troubleshooting

| Symptom | What to check |
| --- | --- |
| OAuth rejected | Use the correct sandbox Consumer Key and Secret |
| TLS connection fails | Test trusted CA configuration; never disable verification |
| STK rejected after OAuth | Verify shortcode, passkey and enabled product |
| No handset prompt | Check simulator behavior and test number eligibility |
| ERR_NGROK_8012 | Listener running on 8322 and explicit IPv4 upstream |
| Public root returns 404 | Expected on a callback-only listener |
| Callback missing | Check current HTTPS tunnel and listener |
| CSRF error | Reopen local dashboard and refresh; avoid a tunneled dashboard |
| Request remains pending | Query the existing transaction; do not initiate blindly |
| Styles not appearing | Run npm ci and npm run css:build |

## Moving from sandbox to production

This repository deliberately supports sandbox only. Live credentials
alone cannot enable production payments. The sandbox API host is fixed
in server/core.js and enforced by the HTTP client.

### 1. Obtain an authorized M-Pesa facility

Obtain an approved PayBill or Buy Goods facility with M-Pesa Express
enabled. Confirm your organization, payment identifiers and permissions
with Safaricom.

### 2. Complete Daraja Go Live

Use the developer portal's Go Live process. Provide the required
organization and merchant details and complete the necessary approval
and verification. Obtain the production Consumer Key, Consumer Secret,
authorized business identifier and M-Pesa Express production Passkey.
Follow the official current onboarding instructions.

### 3. Keep sandbox and production separate

| Configuration | Sandbox | Production |
| --- | --- | --- |
| API base | sandbox.safaricom.co.ke | api.safaricom.co.ke |
| OAuth credentials | Sandbox app credentials | Approved production app |
| Passkey | Sandbox passkey | Assigned live passkey |
| Merchant identifier | Test shortcode | Authorized business identifier |
| Callback | Temporary HTTPS tunnel | Stable HTTPS service |
| Database | Test records | Independent production records |

Add an explicit environment selector with a fixed API host allowlist.
Reject unknown environments. Implement separate production credential
configuration and automated contract tests. Do not merely replace the
base URL and begin charging customers.

### 4. Select the transaction type

Use CustomerPayBillOnline for an approved PayBill integration.

Use CustomerBuyGoodsOnline for an approved Buy Goods integration.
For Buy Goods, BusinessShortCode may be the authorized Head Office
or Store shortcode while PartyB is the receiving Till number.
Confirm the exact identifiers with Safaricom rather than assuming
they are identical. Support separate configuration values if required.

### 5. Harden the deployment

Before accepting customer payments, add:

- Secure production HTTPS hosting and reverse proxy.
- Authenticated and authorized payment initiation.
- Rate limiting and abuse prevention.
- Production secret storage and rotation.
- Durable early callback handling and reconciliation jobs.
- Secure callback routing and applicable provider validation.
- Independent transaction database, backups and audit trail.
- Redacted logs, monitoring, alerts and incident response procedures.

Do not expose the unauthenticated local dashboard publicly. Do not
treat this teaching application as production-ready.

### 6. Verify a controlled live payment

After production approval and deployment hardening, verify production
OAuth, merchant identifiers, transaction type and callback reachability.
Perform an authorized low-value real transaction. Compare the query
and reported receipt with authoritative M-Pesa merchant settlement
records. Test failures, cancellation, duplicate submissions and
uncertain responses.

Live payments involve real money. Never activate production without
controlled verification and an independent settlement workflow.

## Privacy

The configuration, optional local CA file, database, generated CSS
and dependencies are excluded from source control. Callback tokens
are private and can appear in local tunnel logs. Restrict log access.

## Official resources

- https://developer.safaricom.co.ke/
- https://developer.safaricom.co.ke/apis/MpesaExpressSimulate
- https://developer.safaricom.co.ke/apis/MpesaExpressQuery
- https://org.ke.m-pesa.com/
- https://nodejs.org/docs/latest/api/sqlite.html
- https://expressjs.com/

## License

MIT. Copyright 2027 WambuLabs / Wambua Kitheka.
