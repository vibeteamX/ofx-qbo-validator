/**
 * Curated reference table of common US & international Intuit Financial Institution
 * Directory (INTU.BID) identifiers used by QuickBooks Web Connect (.QBO) imports.
 *
 * Note: Intuit periodically rotates BIDs in its FIDIR table. QuickBooks Desktop and
 * QuickBooks Online accept any active numeric INTU.BID (for example, 3000 for Wells
 * Fargo) when importing transactions into an existing chart-of-accounts register.
 */
export const COMMON_INTU_BIDS = Object.freeze({
  '3000': { bank: 'Wells Fargo Bank', country: 'US', notes: 'Widely accepted universal fallback BID for QuickBooks imports' },
  '10898': { bank: 'JPMorgan Chase Bank', country: 'US', notes: 'Chase Business & Personal Checking/Savings' },
  '5959': { bank: 'Bank of America', country: 'US', notes: 'BofA Checking, Savings & Business Advantage' },
  '2430': { bank: 'Citibank', country: 'US', notes: 'Citibank US & Citi Cards' },
  '3101': { bank: 'American Express', country: 'US', notes: 'American Express Credit Cards (CREDITCARDMSGSRSV1)' },
  '10098': { bank: 'Capital One', country: 'US', notes: 'Capital One 360 & Spark Business' },
  '1001': { bank: 'U.S. Bank', country: 'US', notes: 'U.S. Bank Personal & Business' },
  '10002': { bank: 'PNC Bank', country: 'US', notes: 'PNC Checking & Treasury' },
  '10397': { bank: 'TD Bank', country: 'US', notes: 'TD Bank US' },
  '2979': { bank: 'BMO Bank', country: 'US', notes: 'BMO Harris / BMO US' },
  '1600': { bank: 'Charles Schwab Bank', country: 'US', notes: 'Schwab Checking' },
  '6528': { bank: 'Royal Bank of Canada (RBC)', country: 'CA', notes: 'RBC Online Banking (CAD/USD)' },
  '2011': { bank: 'TD Canada Trust', country: 'CA', notes: 'TD Canada Trust Web Connect' },
  '2194': { bank: 'Barclays Bank', country: 'UK', notes: 'Barclays UK Business & Personal' },
});

/**
 * Look up human-readable bank metadata for an INTU.BID code.
 * @param {string | number | null | undefined} bid
 */
export function lookupIntuBid(bid) {
  if (bid === null || bid === undefined) return null;
  const key = String(bid).trim();
  return COMMON_INTU_BIDS[key] ?? null;
}
