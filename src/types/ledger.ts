/**
 * Account types in the chart of accounts
 */
export type AccountType = 'ASSET' | 'LIABILITY' | 'INCOME' | 'EXPENSE';

/**
 * Account status
 */
export type AccountStatus = 'ACTIVE' | 'SUSPENDED' | 'CLOSED';

/**
 * Transaction status
 */
export type TransactionStatus = 'PENDING' | 'POSTED' | 'FAILED' | 'REVERSED';

/**
 * Ledger account definition
 */
export interface LedgerAccount {
    id: string;
    orgId: string;
    code: string; // e.g., "1010:SAF:USD", "2001:LIAB:wallet_123"
    name: string;
    type: AccountType;
    currency: string;
    walletId?: string; // For liability accounts linked to wallets
    status: AccountStatus;
    metadata: Record<string, any>;
    createdAt: Date;
    updatedAt: Date;
}

/**
 * Ledger transaction header
 */
export interface LedgerTransaction {
    id: string;
    orgId: string;
    type: string; // "topup", "transfer", "payout", "fee", etc.
    description?: string;
    uniqueKey?: string; // For idempotency
    status: TransactionStatus;
    referenceType?: string; // "transfer", "topup", "payout"
    referenceId?: string; // Related entity ID
    metadata: Record<string, any>;
    createdAt: Date;
    updatedAt: Date;
}

/**
 * Individual ledger entry (debit or credit)
 */
export interface LedgerEntry {
    id?: string;
    orgId?: string;
    transactionId?: string;
    accountId: string;
    amount: bigint; // Positive = Debit, Negative = Credit
    description?: string;
    metadata?: Record<string, any>;
    createdAt?: Date;
}

/**
 * Parameters for posting a ledger transaction
 */
export interface LedgerPostParams {
    type: string;
    description?: string;
    entries: LedgerEntry[];
    uniqueKey?: string;
    referenceType?: string;
    referenceId?: string;
    metadata?: Record<string, any>;
}

/**
 * Result of posting a ledger transaction
 */
export interface PostResult {
    transaction: LedgerTransaction;
    entries: (LedgerEntry & {
        account: {
            code: string;
            name: string;
            type: AccountType;
            currency: string;
        };
    })[];
    isIdempotent: boolean;
}

/**
 * Account balance information
 */
export interface AccountBalance {
    accountId: string;
    accountCode: string;
    accountName: string;
    accountType: AccountType;
    currency: string;
    balance: bigint;
    debitTotal: bigint;
    creditTotal: bigint;
    entryCount: number;
    lastTransactionAt?: Date;
}

/**
 * Balance sheet generation parameters
 */
export interface BalanceSheetParams {
    orgId: string;
    asOfDate?: Date;
    currency?: string;
    includeZeroBalances?: boolean;
    groupByType?: boolean;
}

/**
 * Balance sheet line item
 */
export interface BalanceSheetItem {
    accountCode: string;
    accountName: string;
    accountType: AccountType;
    currency: string;
    balance: bigint;
    normalizedBalance: bigint; // Adjusted for account type normal balance
}

/**
 * Complete balance sheet
 */
export interface BalanceSheet {
    orgId: string;
    asOfDate: Date;
    currency?: string;
    assets: BalanceSheetItem[];
    liabilities: BalanceSheetItem[];
    income: BalanceSheetItem[];
    expenses: BalanceSheetItem[];
    totals: {
        assets: bigint;
        liabilities: bigint;
        income: bigint;
        expenses: bigint;
        netPosition: bigint; // Should be 0 in balanced system
    };
    generatedAt: Date;
}

/**
 * Trial balance (all accounts with balances)
 */
export interface TrialBalance {
    orgId: string;
    asOfDate: Date;
    currency?: string;
    accounts: {
        accountCode: string;
        accountName: string;
        accountType: AccountType;
        currency: string;
        debitBalance: bigint;
        creditBalance: bigint;
    }[];
    totals: {
        totalDebits: bigint;
        totalCredits: bigint;
        difference: bigint; // Should be 0
    };
    isBalanced: boolean;
    generatedAt: Date;
}

/**
 * Ledger query filters
 */
export interface LedgerQueryFilter {
    orgId: string;
    accountIds?: string[];
    accountCodes?: string[];
    accountTypes?: AccountType[];
    transactionTypes?: string[];
    dateFrom?: Date;
    dateTo?: Date;
    currencies?: string[];
    referenceType?: string;
    referenceId?: string;
    minAmount?: bigint;
    maxAmount?: bigint;
    description?: string; // Partial match
    metadata?: Record<string, any>;
}

/**
 * Ledger query result
 */
export interface LedgerQueryResult {
    transactions: (LedgerTransaction & {
        entries: (LedgerEntry & {
            account: Pick<LedgerAccount, 'code' | 'name' | 'type' | 'currency'>;
        })[];
    })[];
    totalCount: number;
    hasMore: boolean;
    nextCursor?: string;
}

/**
 * Account creation parameters
 */
export interface CreateAccountParams {
    orgId: string;
    code: string;
    name: string;
    type: AccountType;
    currency: string;
    walletId?: string;
    description?: string;
    metadata?: Record<string, any>;
}

/**
 * System account template
 */
export interface SystemAccountTemplate {
    codeTemplate: string; // e.g., "1010:SAF:{currency}"
    nameTemplate: string; // e.g., "Safeguarding Account ({currency})"
    type: AccountType;
    description: string;
    isRequired: boolean;
    autoCreate: boolean;
}

/**
 * Chart of accounts structure
 */
export interface ChartOfAccounts {
    orgId: string;
    accounts: {
        assets: LedgerAccount[];
        liabilities: LedgerAccount[];
        income: LedgerAccount[];
        expenses: LedgerAccount[];
    };
    systemAccounts: LedgerAccount[];
    customerAccounts: LedgerAccount[];
    currencies: string[];
    generatedAt: Date;
}

/**
 * Transaction analysis
 */
export interface TransactionAnalysis {
    transactionId: string;
    type: string;
    amount: bigint;
    currency: string;
    isBalanced: boolean;
    entryCount: number;
    accountsAffected: string[];
    reversals?: {
        isReversed: boolean;
        reversalTransactionId?: string;
        reversalReason?: string;
        reversedAt?: Date;
    };
    relatedTransactions: string[];
    createdAt: Date;
}

/**
 * Ledger integrity check result
 */
export interface LedgerIntegrityCheck {
    orgId: string;
    checkedAt: Date;
    isHealthy: boolean;
    issues: {
        unbalancedTransactions: string[];
        orphanedEntries: string[];
        missingAccounts: string[];
        duplicateUniqueKeys: string[];
        balanceDiscrepancies: {
            accountId: string;
            calculatedBalance: bigint;
            cachedBalance?: bigint;
            difference: bigint;
        }[];
    };
    summary: {
        totalTransactions: number;
        totalEntries: number;
        totalAccounts: number;
        balanceSheetTotal: bigint;
        issueCount: number;
    };
}

/**
 * Reconciliation item
 */
export interface ReconciliationItem {
    id: string;
    orgId: string;
    provider: string;
    externalRef: string;
    amount: bigint;
    currency: string;
    date: Date;
    description?: string;
    matchedTransactionId?: string;
    matchedAt?: Date;
    matchedBy?: string;
    status: 'UNMATCHED' | 'MATCHED' | 'DISPUTED' | 'RESOLVED';
    metadata: Record<string, any>;
    createdAt: Date;
    updatedAt: Date;
}

/**
 * Reconciliation report
 */
export interface ReconciliationReport {
    orgId: string;
    provider: string;
    currency: string;
    date: Date;
    items: {
        total: number;
        matched: number;
        unmatched: number;
        disputed: number;
    };
    amounts: {
        totalExternal: bigint;
        totalMatched: bigint;
        totalUnmatched: bigint;
        difference: bigint;
    };
    unmatchedItems: ReconciliationItem[];
    generatedAt: Date;
}

/**
 * Period close parameters
 */
export interface PeriodCloseParams {
    orgId: string;
    periodEnd: Date;
    currency?: string;
    includeAccounts?: string[];
    excludeAccounts?: string[];
    validateBalance?: boolean;
}

/**
 * Period close result
 */
export interface PeriodCloseResult {
    orgId: string;
    periodEnd: Date;
    currency?: string;
    balanceSheet: BalanceSheet;
    trialBalance: TrialBalance;
    closingEntries?: LedgerTransaction[];
    isSuccessful: boolean;
    issues: string[];
    closedAt: Date;
}

/**
 * Ledger event types
 */
export type LedgerEventType =
    | 'transaction.posted'
    | 'transaction.reversed'
    | 'account.created'
    | 'account.updated'
    | 'balance.calculated'
    | 'reconciliation.completed'
    | 'period.closed';

/**
 * Ledger event payload
 */
export interface LedgerEvent {
    type: LedgerEventType;
    orgId: string;
    transactionId?: string;
    accountId?: string;
    data: Record<string, any>;
    timestamp: Date;
}

/**
 * Account hierarchy node
 */
export interface AccountHierarchyNode {
    account: LedgerAccount;
    children: AccountHierarchyNode[];
    balance: bigint;
    isParent: boolean;
    level: number;
}

/**
 * Ledger validation rule
 */
export interface LedgerValidationRule {
    id: string;
    name: string;
    description: string;
    type: 'BALANCE_CHECK' | 'ACCOUNT_TYPE' | 'CURRENCY_MATCH' | 'CUSTOM';
    isActive: boolean;
    severity: 'ERROR' | 'WARNING' | 'INFO';
    configuration: Record<string, any>;
}

/**
 * Validation result
 */
export interface ValidationResult {
    isValid: boolean;
    errors: {
        rule: string;
        message: string;
        severity: 'ERROR' | 'WARNING' | 'INFO';
        field?: string;
        value?: any;
    }[];
    warnings: string[];
}

/**
 * Ledger statistics
 */
export interface LedgerStatistics {
    orgId: string;
    period: {
        start: Date;
        end: Date;
    };
    transactions: {
        total: number;
        byType: Record<string, number>;
        totalAmount: Record<string, bigint>; // By currency
    };
    accounts: {
        total: number;
        byType: Record<AccountType, number>;
        active: number;
    };
    currencies: string[];
    lastTransactionAt?: Date;
    generatedAt: Date;
}