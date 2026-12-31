function asArray(value) {
  if (!value) return [];
  return Array.isArray(value) ? value : [value];
}

function fiType(value) {
  return String(value || "").toLowerCase().replace(/[^a-z]/g, "");
}

/** Wrap a flat FinPro or Finvu FI object in the Setu/ReBIT envelope the parser already reads. */
export function accountsToPayload(accounts) {
  return {
    status: "COMPLETED",
    fips: asArray(accounts).map((account, index) => ({
      fipID: account.fipName || account.bank || account.fipId || account.fipID || "Account Aggregator",
      accounts: [
        {
          linkRefNumber: account.linkReferenceNumber || account.linkedAccRef || account.linkRefNumber || `acct-${index}`,
          maskedAccNumber: account.maskedAccountNumber || account.maskedAccNumber || account.maskedFolioNo || account.maskedPranId || "",
          status: "DELIVERED",
          data: {
            account: {
              ...account,
              type: fiType(account.type || account.fiType) || account.type,
            },
          },
        },
      ],
    })),
  };
}

export function onemoneyToPayload(json) {
  const rows = Array.isArray(json?.data) ? json.data : asArray(json?.data?.fiData || json?.fiData);
  return accountsToPayload(rows);
}

export function finvuToPayload(json) {
  const blocks = asArray(json?.body || json);
  const accounts = [];
  for (const block of blocks) {
    for (const obj of asArray(block?.fiObjects || block?.FI)) accounts.push(obj);
    if (block?.type || block?.Summary || block?.summary) accounts.push(block);
  }
  return accountsToPayload(accounts);
}
