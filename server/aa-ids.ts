export function assertMobileVua(vua: unknown): string {
  const value = String(vua || "").trim();
  if (!/^[0-9]{10}(@[a-z0-9.-]+)?$/i.test(value)) {
    throw new Error("Enter a 10-digit mobile number, optionally with an AA handle such as @onemoney.");
  }
  return value;
}

export function assertConsentId(consentId: unknown): string {
  const id = String(consentId || "");
  if (!/^[a-zA-Z0-9-]{8,80}$/.test(id)) throw new Error("Unknown consent.");
  return id;
}

export function assertFinvuCustId(custId: unknown): string {
  const value = String(custId || "").trim();
  if (!/^[a-z0-9._-]{2,40}@[a-z0-9.-]{2,40}$/i.test(value)) {
    throw new Error("Enter a Finvu sandbox handle such as customer1@finvu.");
  }
  return value;
}

export function mobileFromVua(vua: unknown): string {
  const value = String(vua || "").trim();
  const mobile = value.includes("@") ? value.slice(0, value.indexOf("@")) : value;
  if (!/^[0-9]{10}$/.test(mobile)) {
    throw new Error("Enter a 10-digit mobile number for OneMoney.");
  }
  return mobile;
}
