# Asset Analyzer

India wealth tracker for one signed-in person. It totals bank balances, provident fund, NPS, mutual funds, and stocks, and it answers a mutual-fund question: given a date range, which lots can be sold in that range.

Without provider credentials the app runs in **demo mode** with sample data for Meera Iyer in Bengaluru. Demo figures are labeled in the app. They are not live balances. On Overview, a source that is still demo is shown as 0 and is left out of total wealth. Banks, PF, NPS, mutual funds, stocks, and the sell window still show the labeled sample detail.

## Run

```bash
npm install
npm run typecheck
npm test
npm run build
npm start
```

Open http://localhost:8787

For local UI work, run the API and Vite together:

```bash
npm run dev
```

Then open http://localhost:5173. Vite proxies `/api` to the server on port 8787. For a Kite login, open the built app at http://localhost:8787 so the redirect matches the Kite app.

`npm run typecheck` runs `tsc` with no emit for the server, tests, and React client. `npm test` runs the TypeScript tests. `npm start` runs the TypeScript server with `tsx`.

The server stores data in `data/wealth.db` (SQLite). That folder is gitignored.

## What is live and what is demo

| Source | Live path | Without credentials |
| --- | --- | --- |
| Stocks | Zerodha Kite Connect `GET /portfolio/holdings` | Demo holdings |
| Mutual fund holdings | Kite Connect `GET /mf/holdings` | Demo holdings rebuilt from sample transactions |
| Mutual fund transaction history | Kite `GET /mf/orders` covers the last 7 days only. Older lots come from Account Aggregator `MUTUAL_FUNDS` transactions, or from a consolidated account statement you upload | Sample SIP and lump-sum history |
| Bank balances | Account Aggregator `DEPOSIT`, after the account holder approves consent | Demo balances |
| NPS | Account Aggregator `NPS`, shared by the CRA after consent | Demo Tier I and Tier II values |
| Provident fund | EPF is still **proposed** on Account Aggregator, not live. The closest legitimate path in this app is a passbook export the member downloads from the official EPFO portal and uploads | Demo passbook totals |

The app does not scrape bank sites, the EPFO website, or NPS portals. It does not accept a UAN password. Kuvera’s published terms describe fetching an EPF passbook with the member’s UAN and password from the EPFO website. That is not an official public API, so this tracker does not do it. Dezerv’s wealth view uses Account Aggregator for mutual funds, stocks, bank accounts, fixed deposits, and NPS. Public reviews still ask Dezerv for EPFO, which matches the current AA gap.

## Add Zerodha Kite credentials

1. Create a Kite Connect app at https://developers.kite.trade/.
2. Set the redirect URL to `http://localhost:8787/api/kite/callback` (or your deployed origin plus `/api/kite/callback`).
3. Set these environment variables on the machine that runs the server. The process reads them at startup, including from a local `.env` file, which is gitignored. Do not commit them.

- `KITE_API_KEY`
- `KITE_API_SECRET`
- `KITE_ACCESS_TOKEN` (optional; expires at 6:00 AM IST the next day)
- `APP_BASE_URL` (optional; defaults to `http://localhost:8787`. The Kite redirect URL must be this origin plus `/api/kite/callback`.)

4. Restart the server, open Connections, and choose Connect Zerodha. The secret stays on the server. The browser only receives the public login URL.

Kite login flow: the browser opens `https://kite.zerodha.com/connect/login`, Zerodha returns a `request_token`, and the server exchanges it for an `access_token` with a SHA-256 checksum of `api_key + request_token + api_secret`.

## Add Account Aggregator credentials

Bank balances, NPS, and mutual-fund transactions need a consent on the RBI Account Aggregator network. Production access is limited to a regulated Financial Information User onboarded with Sahamati. A personal app cannot get that production onboarding. The closest legitimate paths are public sandboxes. Sandbox data is test data. Demo mode stays labeled until a fetch replaces a source.

Set `AA_PROVIDER` to `onemoney`, `setu`, or `finvu`. If it is blank, the server uses the first configured provider in that order. The default path, when nothing is configured, is OneMoney, because its developer portal has a public signup.

### OneMoney sandbox (public developer signup)

1. Open https://developer.onemoney.in and sign up with a Google account. No credit card is listed on that page.
2. Choose the Moneyone / FinPro sandbox if the portal asks.
3. In Settings, generate App API keys and download the CSV. It contains Organization ID, Client ID, Client Secret, and Apps.
4. Create or copy a consent template whose FI types include deposit, NPS, and mutual funds. Put that template’s product id in `ONEMONEY_PRODUCT_ID`.
5. In Manage Test Data, use Preset Mode (mobile `1999999999`) or Personal Mode with your own mobile.
6. Set these environment variables. Do not commit them.

- `ONEMONEY_CLIENT_ID`
- `ONEMONEY_CLIENT_SECRET`
- `ONEMONEY_ORGANISATION_ID`
- `ONEMONEY_APP_IDENTIFIER`
- `ONEMONEY_PRODUCT_ID`
- `ONEMONEY_BASE_URL` (optional; must be `https://sandbox.moneyone.in/finpro_sandbox`)

7. On Connections, enter the sandbox mobile and request consent. Approve it at https://aa.sandbox.onemoney.in/. The public sandbox OTP documented by OneMoney is `021069`. Then use Fetch consented data. Production OneMoney access is a separate FIU onboarding and is not enabled in this app.

### Setu (still supported)

Setu remains a valid Account Aggregator technology provider. Bridge FIU setup asks for a company PAN and GSTIN, so a personal signup can fail. If you already have Setu credentials:

- `SETU_CLIENT_ID`
- `SETU_CLIENT_SECRET`
- `SETU_PRODUCT_INSTANCE_ID`
- `SETU_BASE_URL` (optional; `https://fiu-sandbox.setu.co` or `https://fiu.setu.co`)
- `SETU_AUTH_MODE` (optional; `headers` or `oauth`)

Set `AA_PROVIDER=setu`. Production uses `https://fiu.setu.co` and usually `SETU_AUTH_MODE=oauth`, and still needs Sahamati FIU onboarding. Register the return URL as this app’s origin plus `/connections?aa=return`.

### Finvu sandbox (token by email)

Finvu publishes an FIU sandbox, but the bearer token is issued by support rather than a self-serve form. Email `support@cookiejar.co.in` and ask for a Finvu FIU sandbox token. Do not use the expired sample tokens printed in the public docs.

- `FINVU_BEARER_TOKEN`
- `FINVU_BASE_URL` (optional; must be `https://finsense.finvu.in/ConnectHub/FIU/API/V1`)
- `FINVU_TEMPLATE` (optional; default `ONETIME_DEV_TEMPLATE`)

Set `AA_PROVIDER=finvu`. Enter a sandbox handle such as `customer1@finvu`. Approve the consent in the Finvu AA app or web screen, then fetch.

On Connections, request consent for deposits, NPS, and mutual funds. The account holder approves on the Account Aggregator screen. The server then fetches the returned balances and mutual-fund transactions. If the return does not finish the fetch, use Fetch consented data.

## Sell window

Mutual funds, open **Sell window**, and choose From and To.

The server:

1. Reads buy and sell transactions.
2. Applies FIFO, so a sale consumes the oldest units.
3. Marks each remaining lot with an eligibility date: ELSS lock-in of 3 years, or the scheme exit-load window stored with the fund (365 days for the demo equity funds, 90 for the short-term debt fund, 7 for the liquid fund).
4. Returns lots whose eligibility date is on or before the end date. A lot is “unlocks in range” when that date falls after the start date, and “already sellable” when it was already eligible on the start date.

These windows are tracking rules, not tax advice. Confirm the scheme information document before you redeem.

## Statement upload

Connections accepts CSV files the account holder exports or prepares.

PF columns: `uan_masked,member_name,establishment,employee_balance,employer_balance,pension_balance,as_of`

Mutual-fund columns: `date,folio,isin,scheme,scheme_type,side,units,nav,amount`

Samples are at `/samples/pf-passbook.csv` and `/samples/mf-transactions.csv`.

## Limits

- Kite does not publish a full mutual-fund transaction history. Tenure is only as complete as the lots on file.
- Joint accounts and some deposit types are weakly covered on Account Aggregator.
- EPF and PPF are not live AA data types as of the Sahamati FI-type list.
- A Kite access token expires at 6:00 AM IST the next day.
- Demo NAVs and prices are sample marks dated around 26 December 2026, not a market feed.
