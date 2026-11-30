export interface IntuBidInfo {
  bank: string;
  country: string;
  notes: string;
}

export interface OfxTransaction {
  index: number;
  line: number;
  trnType: string | null;
  dtPosted: string | null;
  trnAmtRaw: string | null;
  amount: number;
  fitId: string | null;
  name: string | null;
  memo: string | null;
  checkNum: string | null;
  rawBlock: string;
}

export interface ValidationIssue {
  code: string;
  severity: 'error' | 'warning';
  line: number | null;
  field: string | null;
  message: string;
  fixHint: string;
}

export interface ValidationResult {
  valid: boolean;
  errorCount: number;
  warningCount: number;
  issues: ValidationIssue[];
  summary: {
    format: 'OFX_1_SGML' | 'OFX_2_XML';
    intuBid: string | null;
    intuBank: string | null;
    accountType: string | null;
    currency: string | null;
    transactionCount: number;
    totalCredits: number;
    totalDebits: number;
    netChange: number;
    ledgerBalance: number | null;
  };
  parsed: {
    format: 'OFX_1_SGML' | 'OFX_2_XML';
    hasOfxRoot: boolean;
    headers: Record<string, string>;
    account: {
      isCreditCard: boolean;
      acctType: string | null;
      bankId: string | null;
      acctId: string | null;
      currency: string | null;
      intuBid: string | null;
      intuBank: IntuBidInfo | null;
      ledgerBalance: number | null;
      dtAsOf: string | null;
    };
    transactions: OfxTransaction[];
  };
}

export interface RepairOptions {
  intuBid?: string;
  currency?: string;
  regenerateFitIds?: boolean;
}

export declare const COMMON_INTU_BIDS: Readonly<Record<string, IntuBidInfo>>;
export declare function lookupIntuBid(bid: string | number | null | undefined): IntuBidInfo | null;
export declare function fnv1aHex(input: string): string;
export declare function sanitizeSgmlText(value: string, maxLen?: number): string;
export declare function parseOfx(content: string): ValidationResult['parsed'];
export declare function validateOfxQbo(content: string): ValidationResult;
export declare function repairToQbo(content: string, options?: RepairOptions): string;
