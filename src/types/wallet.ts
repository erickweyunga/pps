/**
 * Wallet status
 */
export type WalletStatus = 'ACTIVE' | 'SUSPENDED' | 'CLOSED';

/**
 * Hold status
 */
export type HoldStatus = 'ACTIVE' | 'RELEASED' | 'EXPIRED';

/**
 * Wallet definition
 */
export interface Wallet {
    id: string;
    orgId: string;
    customerId: string;
    currency: string;
    available: bigint; // Available balance in minor units
    pending: bigint;   // Held/pending amounts in minor units
    dailyLimit?: bigint;
    monthlyLimit?: bigint;
    status: WalletStatus;
    metadata: Record<string, any>;
    createdAt: Date;
    updatedAt: Date;
}

/**
 * Current wallet balance information
 */
export interface WalletBalance {
    walletId: string;
    currency: string;
    total: bigint;     // Total balance (available + held)
    available: bigint; // Available for spending
    held: bigint;      // Amount currently held
    lastUpdated: Date;
}

/**
 * Balance update result
 */
export interface BalanceUpdate {
    walletId: string;
    previousBalance: {
        available: bigint;
        pending: bigint;
    };
    newBalance: {
        available: bigint;
        pending: bigint;
    };
    lastUpdated: Date;
}

/**
 * Hold on wallet funds
 */
export interface Hold {
    id: string;
    orgId: string;
    walletId: string;
    amount: bigint;
    reason: string; // "transfer", "payout", "compliance_review", etc.
    referenceType?: string;
    referenceId?: string;
    expiresAt?: Date;
    status: HoldStatus;
    metadata: Record<string, any>;
    createdAt: Date;
    updatedAt: Date;
}

/**
 * Request to place a hold on funds
 */
export interface HoldRequest {
    walletId: string;
    amount: bigint;
    reason: string;
    referenceType?: string;
    referenceId?: string;
    expiresAt?: Date;
    metadata?: Record<string, any>;
}

/**
 * Wallet creation parameters
 */
export interface CreateWalletParams {
    orgId: string;
    customerId: string;
    currency: string;
    initialBalance?: bigint;
    dailyLimit?: bigint;
    monthlyLimit?: bigint;
    metadata?: Record<string, any>;
}

/**
 * Wallet update parameters
 */
export interface UpdateWalletParams {
    dailyLimit?: bigint;
    monthlyLimit?: bigint;
    status?: WalletStatus;
    metadata?: Record<string, any>;
}

/**
 * Wallet summary with customer and account information
 */
export interface WalletSummary {
    wallet: {
        id: string;
        currency: string;
        status: WalletStatus;
        dailyLimit?: bigint;
        monthlyLimit?: bigint;
        createdAt: Date;
    };
    customer: {
        id: string;
        email?: string;
        firstName?: string;
        lastName?: string;
        kycLevel: number;
        status: string;
    };
    balance: WalletBalance;
    holds: Hold[];
    recentTransactions?: {
        id: string;
        amount: bigint;
        description?: string;
        createdAt: Date;
        transaction: {
            id: string;
            type: string;
            description?: string;
            createdAt: Date;
            metadata: Record<string, any>;
        };
    }[];
    ledgerAccount?: {
        id: string;
        code: string;
        name: string;
    };
}

/**
 * Wallet activity entry
 */
export interface WalletActivity {
    id: string;
    walletId: string;
    type: 'debit' | 'credit' | 'hold_placed' | 'hold_released' | 'limit_updated';
    amount?: bigint;
    description: string;
    relatedTransactionId?: string;
    relatedHoldId?: string;
    balanceAfter: {
        available: bigint;
        pending: bigint;
    };
    metadata: Record<string, any>;
    createdAt: Date;
}

/**
 * Wallet limits configuration
 */
export interface WalletLimits {
    walletId: string;
    currency: string;
    limits: {
        daily?: {
            amount: bigint;
            used: bigint;
            remaining: bigint;
            resetAt: Date;
        };
        monthly?: {
            amount: bigint;
            used: bigint;
            remaining: bigint;
            resetAt: Date;
        };
        transaction?: {
            single: bigint;
            perHour: bigint;
            perDay: bigint;
        };
    };
    kycBasedLimits: {
        level: number;
        maxSingle: bigint;
        maxDaily: bigint;
        maxMonthly: bigint;
    };
    lastUpdated: Date;
}

/**
 * Wallet query filters
 */
export interface WalletQueryFilter {
    orgId: string;
    customerIds?: string[];
    currencies?: string[];
    status?: WalletStatus[];
    minBalance?: bigint;
    maxBalance?: bigint;
    hasHolds?: boolean;
    createdAfter?: Date;
    createdBefore?: Date;
    lastActivityAfter?: Date;
    metadata?: Record<string, any>;
}

/**
 * Wallet query result
 */
export interface WalletQueryResult {
    wallets: (Wallet & {
        customer: {
            id: string;
            email?: string;
            firstName?: string;
            lastName?: string;
        };
        balance: WalletBalance;
        activeHolds: number;
    })[];
    totalCount: number;
    hasMore: boolean;
    nextCursor?: string;
}

/**
 * Bulk wallet operation
 */
export interface BulkWalletOperation {
    operationType: 'update_limits' | 'suspend' | 'activate' | 'close';
    walletIds: string[];
    parameters: Record<string, any>;
    metadata?: Record<string, any>;
}

/**
 * Bulk operation result
 */
export interface BulkOperationResult {
    operationId: string;
    operationType: string;
    totalWallets: number;
    successful: number;
    failed: number;
    errors: {
        walletId: string;
        error: string;
    }[];
    completedAt: Date;
}

/**
 * Balance sync result
 */
export interface BalanceSyncResult {
    walletId: string;
    ledgerBalance: bigint;
    cachedBalance: bigint;
    difference: bigint;
    wasOutOfSync: boolean;
    syncedAt: Date;
}

/**
 * Wallet snapshot for reporting
 */
export interface WalletSnapshot {
    walletId: string;
    orgId: string;
    customerId: string;
    currency: string;
    balances: {
        available: bigint;
        pending: bigint;
        total: bigint;
    };
    holds: {
        count: number;
        totalAmount: bigint;
    };
    limits: {
        daily?: bigint;
        monthly?: bigint;
    };
    status: WalletStatus;
    snapshotAt: Date;
}

/**
 * Wallet statistics
 */
export interface WalletStatistics {
    orgId: string;
    period: {
        start: Date;
        end: Date;
    };
    totals: {
        walletCount: number;
        activeWallets: number;
        totalBalance: Record<string, bigint>; // By currency
        totalHolds: Record<string, bigint>;   // By currency
    };
    byStatus: Record<WalletStatus, number>;
    byCurrency: Record<string, {
        count: number;
        totalBalance: bigint;
        averageBalance: bigint;
    }>;
    activity: {
        walletsCreated: number;
        walletsActivated: number;
        walletsSuspended: number;
        walletsClosed: number;
    };
    generatedAt: Date;
}

/**
 * Hold expiration job parameters
 */
export interface HoldExpirationJob {
    walletId?: string;
    orgId?: string;
    maxAge?: number; // Hours
    batchSize?: number;
}

/**
 * Wallet freeze request
 */
export interface WalletFreezeRequest {
    walletId: string;
    reason: string;
    freezeType: 'COMPLIANCE' | 'FRAUD' | 'CUSTOMER_REQUEST' | 'REGULATORY';
    expiresAt?: Date;
    metadata?: Record<string, any>;
}

/**
 * Wallet freeze information
 */
export interface WalletFreeze {
    id: string;
    walletId: string;
    reason: string;
    freezeType: string;
    status: 'ACTIVE' | 'LIFTED' | 'EXPIRED';
    expiresAt?: Date;
    liftedAt?: Date;
    liftedBy?: string;
    liftReason?: string;
    metadata: Record<string, any>;
    createdAt: Date;
    updatedAt: Date;
}

/**
 * Multi-currency wallet group
 */
export interface WalletGroup {
    customerId: string;
    wallets: {
        currency: string;
        wallet: Wallet;
        balance: WalletBalance;
    }[];
    totalValueUSD: bigint; // Converted to USD for comparison
    primaryCurrency: string;
    lastActivity: Date;
}

/**
 * Wallet health check result
 */
export interface WalletHealthCheck {
    walletId: string;
    isHealthy: boolean;
    issues: {
        type: 'BALANCE_MISMATCH' | 'ORPHANED_HOLDS' | 'INVALID_STATUS' | 'MISSING_ACCOUNT';
        severity: 'ERROR' | 'WARNING';
        description: string;
        suggestedAction?: string;
    }[];
    lastChecked: Date;
}

/**
 * Wallet event types
 */
export type WalletEventType =
    | 'wallet.created'
    | 'wallet.updated'
    | 'wallet.suspended'
    | 'wallet.closed'
    | 'balance.updated'
    | 'hold.placed'
    | 'hold.released'
    | 'hold.expired'
    | 'limit.updated'
    | 'limit.exceeded';

/**
 * Wallet event payload
 */
export interface WalletEvent {
    type: WalletEventType;
    walletId: string;
    orgId: string;
    data: Record<string, any>;
    timestamp: Date;
}

/**
 * Balance calculation mode
 */
export type BalanceCalculationMode = 'CACHED' | 'REAL_TIME' | 'FORCE_RECALCULATE';

/**
 * Balance calculation request
 */
export interface BalanceCalculationRequest {
    walletId: string;
    mode: BalanceCalculationMode;
    includeHolds?: boolean;
    asOfDate?: Date;
}

/**
 * Currency conversion result for multi-currency displays
 */
export interface CurrencyConversion {
    fromCurrency: string;
    toCurrency: string;
    amount: bigint;
    convertedAmount: bigint;
    exchangeRate: number;
    rateTimestamp: Date;
}