import test from "node:test";
import assert from "node:assert/strict";
import { parseFiPayload } from "../server/aa-parse.js";

const payload = {
  status: "COMPLETED",
  fips: [
    {
      fipID: "ICICI-FIP",
      accounts: [
        {
          linkRefNumber: "link-dep-1",
          maskedAccNumber: "XXXXXX4821",
          status: "DELIVERED",
          data: {
            account: {
              type: "deposit",
              maskedAccNumber: "XXXXXX4821",
              summary: {
                currentBalance: "384210.45",
                ifscCode: "ICIC0000456",
                type: "SAVINGS",
                balanceDateTime: "2026-12-30T10:00:00+05:30",
              },
              profile: { holders: { holder: { name: "Real User" } } },
            },
          },
        },
      ],
    },
    {
      fipID: "PROTEAN",
      accounts: [
        {
          linkRefNumber: "link-nps-1",
          maskedAccNumber: "XXXXXXXX8841",
          status: "DELIVERED",
          data: {
            account: {
              type: "nps",
              maskedPranId: "XXXXXXXX8841",
              summary: {
                currentValue: "1100340",
                tier1NAVDate: "2026-12-30",
                holdings: {
                  tier1Holdings: {
                    currentValue: "976340",
                    tier1Holding: [
                      { schemeName: "E - Equity", allocationPercentage: "50", totalValueOfScheme: "488170" },
                    ],
                  },
                  tier2Holdings: {
                    currentValue: "124000",
                    tier2Holding: [
                      { schemeName: "G - Government securities", allocationPercentage: "40", totalValueOfScheme: "49600" },
                    ],
                  },
                },
              },
            },
          },
        },
      ],
    },
    {
      fipID: "CAMS",
      accounts: [
        {
          linkRefNumber: "link-mf-1",
          maskedAccNumber: "XXXX2291",
          status: "DELIVERED",
          data: {
            account: {
              type: "mutualfunds",
              maskedFolioNo: "XXXX2291",
              summary: {
                investment: {
                  holdings: {
                    holding: [
                      {
                        folioNo: "18442291",
                        isin: "INF879O01027",
                        isinDescription: "Parag Parikh Flexi Cap Fund Direct Growth",
                        closingUnits: "120.5",
                        nav: "91.84",
                        navDate: "2026-12-30",
                        schemeTypes: "EQUITY",
                      },
                    ],
                  },
                },
              },
              transactions: {
                transaction: [
                  {
                    txnId: "TX1",
                    transactionDate: "2024-02-05",
                    type: "BUY",
                    isin: "INF879O01027",
                    isinDescription: "Parag Parikh Flexi Cap Fund Direct Growth",
                    units: "120.5",
                    nav: "70.10",
                    amount: "8447.05",
                  },
                  {
                    txnId: "TX2",
                    transactionDate: "2025-09-16",
                    type: "SELL",
                    isin: "INF879O01027",
                    units: "10",
                    nav: "84.20",
                    amount: "842",
                  },
                ],
              },
            },
          },
        },
      ],
    },
  ],
};

test("parses Setu deposit, NPS, and mutual-fund FI payloads", () => {
  const parsed = parseFiPayload(payload);
  assert.equal(parsed.deposits.length, 1);
  assert.equal(parsed.deposits[0]?.balance, 384210.45);
  assert.equal(parsed.deposits[0]?.ifsc, "ICIC0000456");
  assert.equal(parsed.deposits[0]?.holderName, "Real User");
  assert.equal(parsed.nps.length, 1);
  assert.equal(parsed.nps[0]?.tier1Value, 976340);
  assert.equal(parsed.nps[0]?.tier2Value, 124000);
  assert.equal(parsed.nps[0]?.allocation.length, 2);
  assert.equal(parsed.mutualFunds[0]?.holdings[0]?.isin, "INF879O01027");
  assert.equal(parsed.mutualFunds[0]?.transactions.length, 2);
  assert.equal(parsed.mutualFunds[0]?.transactions[1]?.side, "SELL");
});

test("ignores accounts that were not delivered", () => {
  const parsed = parseFiPayload({
    fips: [{ fipID: "X", accounts: [{ status: "TIMEOUT", data: { account: { type: "deposit", summary: { currentBalance: "10" } } } }] }],
  });
  assert.equal(parsed.deposits.length, 0);
});
