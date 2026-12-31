/** Shared JSON shapes returned by the wealth API and consumed by the React UI. */

export interface Profile {
  name: string;
  city: string;
  email: string;
  panMasked: string;
}

export interface SourceStatus {
  source: string;
  mode: string;
  detail: string;
  updated_at: string;
}

export interface AllocationSlice {
  key: string;
  label: string;
  value: number;
  pct: number;
}

export interface BankAccount {
  id: string;
  bank: string;
  accountType: string;
  maskedNumber: string;
  ifsc: string;
  balance: number;
  asOf: string;
  source: string;
}

export interface BanksResponse {
  accounts: BankAccount[];
}

export interface PfContribution {
  wageMonth: string;
  employeeShare: number;
  employerShare: number;
  pensionShare: number;
}

export interface PfResponse {
  uanMasked: string;
  memberName: string;
  establishment: string;
  employeeBalance: number;
  employerBalance: number;
  pensionBalance: number;
  asOf: string;
  source: string;
  total: number;
  contributions: PfContribution[];
}

export interface NpsAllocation {
  scheme: string;
  tier: string;
  value: number;
  pct: number;
}

export interface NpsResponse {
  pranMasked: string;
  cra: string;
  tier1Value: number;
  tier2Value: number;
  asOf: string;
  source: string;
  allocation: NpsAllocation[];
  total: number;
}

export interface StockHolding {
  id: string;
  symbol: string;
  exchange: string;
  isin: string;
  name: string;
  quantity: number;
  averagePrice: number;
  lastPrice: number;
  asOf: string;
  source: string;
  value: number;
  invested: number;
  pnl: number;
  dayChange: number;
}

export interface StocksResponse {
  holdings: StockHolding[];
}

export interface MutualFundHolding {
  folio: string;
  isin: string;
  scheme: string;
  schemeType: string;
  units: number;
  lastNav: number;
  navDate: string;
  invested: number;
  value: number;
  pnl: number;
  source: string;
}

export interface MutualFundTransaction {
  id: string;
  date: string;
  folio: string;
  isin: string;
  scheme: string;
  side: string;
  units: number;
  nav: number;
  amount: number;
  source: string;
}

export interface MutualFundsResponse {
  holdings: MutualFundHolding[];
  transactions: MutualFundTransaction[];
  transactionCount: number;
  value: number;
  invested: number;
}

export type TenureLotStatus = "already_eligible" | "becomes_eligible";

export interface TenureLot {
  lotId: string;
  folio: string;
  isin: string;
  scheme: string;
  schemeType: string;
  purchaseDate: string;
  units: number;
  nav: number;
  value: number;
  eligibleOn: string;
  status: TenureLotStatus;
  reason: string;
  holdingDaysAtEnd: number;
}

export interface TenureFund {
  folio: string;
  isin: string;
  scheme: string;
  schemeType: string;
  units: number;
  value: number;
  lots: TenureLot[];
  becomesEligible: number;
  alreadyEligible: number;
}

export interface TransactionSourceCount {
  source: string;
  n: number;
}

export interface TenureResponse {
  from: string;
  to: string;
  lotCount: number;
  fundCount: number;
  units: number;
  value: number;
  becomesEligibleValue: number;
  alreadyEligibleValue: number;
  funds: TenureFund[];
  lots: TenureLot[];
  transactionSources: TransactionSourceCount[];
  lotUniverse: number;
}

export interface KiteConnection {
  credentialsConfigured: boolean;
  connected: boolean;
  missing: string[];
  userName: string | null;
  userId: string | null;
  redirectPath: string;
  redirectUrl: string;
}

export interface AaProviderSummary {
  id: string;
  label: string;
  configured: boolean;
  missing: string[];
  sandbox: boolean;
}

export interface LatestConsent {
  id: string;
  vua: string;
  status: string;
  consent_url: string | null;
  fi_types: string;
  created_at: string;
  provider: string;
  consent_id: string | null;
}

export interface AccountAggregatorConnection {
  credentialsConfigured: boolean;
  missing: string[];
  provider: string;
  providerId: string;
  sandbox: boolean;
  providers: AaProviderSummary[];
  baseUrl: string | null;
  authMode: string | null;
  latestConsent: LatestConsent | null;
  fiTypes: string[];
  epfLive: boolean;
  redirectPath: string;
}

export interface ConnectionsResponse {
  kite: KiteConnection;
  accountAggregator: AccountAggregatorConnection;
  sources: SourceStatus[];
}

export interface OverviewResponse {
  profile: Profile;
  asOf: string;
  demo: boolean;
  mixed: boolean;
  total: number;
  totals: {
    banks: number;
    pf: number;
    nps: number;
    mutualFunds: number;
    stocks: number;
  };
  allocation: AllocationSlice[];
  sources: SourceStatus[];
  connections: ConnectionsResponse;
}

export interface KiteLoginResponse {
  url: string;
  redirectUrl: string;
}

export interface ConsentCreateResponse {
  consentId: string;
  status: string;
  url: string;
  provider: string;
}

export interface ConsentStatusResponse {
  consentId: string;
  status: string;
  url: string;
}

export interface ConsentFetchResponse {
  banks: number;
  nps: number;
  mutualFundTransactions: number;
  mutualFundHoldings: number;
  accountsSeen: number;
  rawStatus: string | null;
}

export interface ImportResponse {
  imported: number;
}

export interface KiteSyncResponse {
  stocks: number;
  mutualFunds: number;
  recentOrders: number;
}

export interface ApiErrorBody {
  error?: string;
}
