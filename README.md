# Asset Analyzer

India wealth tracker for one signed-in person. It totals bank balances, provident fund, NPS, mutual funds, and stocks, and it answers a mutual-fund question: given a date range, which lots can be sold in that range.

Without provider credentials the app runs in **demo mode** with sample data for Meera Iyer in Bengaluru. Demo figures are labeled in the app. They are not live balances.

## Run

```bash
npm install
npm test
npm run build
npm start
```

Open http://127.0.0.1:8787

For local UI work, run the API and Vite together:

```bash
npm run dev
```

Then open http://127.0.0.1:5173. Vite proxies `/api` to the server on port 8787.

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
2. Set the redirect URL to `http://127.0.0.1:8787/api/kite/callback` (or your deployed origin plus `/api/kite/callback`).
3. Set these environment variables on the machine that runs the server. The process reads them at startup, including from a local `.env` file, which is gitignored. Do not commit them.

- `KITE_API_KEY`
- `KITE_API_SECRET`
- `KITE_ACCESS_TOKEN` (optional; expires at 6:00 AM IST the next day)
- `APP_BASE_URL` (optional; defaults to `http://127.0.0.1:8787`. The Kite redirect URL must be this origin plus `/api/kite/callback`.)

4. Restart the server, open Connections, and choose Connect Zerodha. The secret stays on the server. The browser only receives the public login URL.

Kite login flow: the browser opens `https://kite.zerodha.com/connect/login`, Zerodha returns a `request_token`, and the server exchanges it for an `access_token` with a SHA-256 checksum of `api_key + request_token + api_secret`.

## Add Account Aggregator credentials

Bank balances and NPS need an FIU account. This app talks to Setu’s Account Aggregator APIs.

1. Register on Setu Bridge and create an Account Aggregator Data product.
2. Copy the client id, client secret, and product instance id.
3. Set these environment variables. The server reads them directly. Do not commit them.

- `SETU_CLIENT_ID`
- `SETU_CLIENT_SECRET`
- `SETU_PRODUCT_INSTANCE_ID`
- `SETU_BASE_URL` (optional; `https://fiu-sandbox.setu.co` or `https://fiu.setu.co`)
- `SETU_AUTH_MODE` (optional; `headers` or `oauth`)

Production uses `https://fiu.setu.co` and usually `SETU_AUTH_MODE=oauth`. Production access also needs FIU onboarding through Sahamati. Sandbox can be tested with Setu’s mock FIP. Register the return URL as this app’s origin plus `/connections?aa=return`.

4. On Connections, enter the member’s mobile number or AA handle and request consent for deposits, NPS, and mutual funds. The member approves on the Account Aggregator screen and returns to this app. The server then opens a data session and stores the returned balances and mutual-fund transactions. If the return does not finish the fetch, use Fetch consented data.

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
