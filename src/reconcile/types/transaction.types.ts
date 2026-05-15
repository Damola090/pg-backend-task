export interface Transaction {
  transactionId: string;
  timestamp: string;
  amount: number;
  currency: string;
  status: string;
}

export type DiscrepancyType =
  | 'MISSING_IN_B'
  | 'MISSING_IN_A'
  | 'AMOUNT_MISMATCH'
  | 'STATUS_MISMATCH';

export interface Discrepancy {
  transactionId: string;
  type: DiscrepancyType;
  sourceA?: Transaction;
  sourceB?: Transaction;
  detail: string;
}

export interface ReconciliationSummary {
  totalInA: number;
  totalInB: number;
  matched: number;
  missingInB: number;
  missingInA: number;
  amountMismatches: number;
  statusMismatches: number;
  totalDiscrepancies: number;
  processedAt: string;
  processingTimeMs: number;
}

export interface PaginationMeta {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

export interface ReconciliationResult {
  summary: ReconciliationSummary;
  discrepancies: Discrepancy[];
  pagination: PaginationMeta;
}
