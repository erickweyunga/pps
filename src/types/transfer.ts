import type { WalletBalance } from './wallet';

/**
 * Transfer status
 */
export type TransferStatus =
    | 'pending'
    | 'processing'
    | 'completed'
    | 'failed'
    | 'cancelled'
    | 'reversed';

/**
 * Transfer type classification
 */
export type TransferType =
    | 'p2p'           // Person to person
    | 'wallet_to_wallet' // Internal wallet transfer
    | 'topup'         // Add funds to wallet
    | 'payout'        // Withdraw funds from wallet
    | 'fee'           // Fee collection
    | 'refund'        // Refund processing
    | 'adjustment'    // Manual adjustment
    | 'settlement';   // Settlement between providers

/**
 * Transfer priority level
 */
export type TransferPriority = 'standard' | 'express' | 'urgent';

/**
 * Transfer request parameters
 */
export interface TransferRequest {
    fromWalletId: string;
    toWalletId: string;
    amount: bigint; // Amount in minor units
    currency: string;
    description?: string;
    idempotencyKey?: string;
    priority?: TransferPriority;
    metadata?: Record<string, any>;
}

/**
 * Transfer result after processing
 */
export interface TransferResult {
    transferId: string;
    status: TransferStatus;
    amount: bigint;
    currency: string;
    fee: bigint;
    fromWallet: {
        id: string;
        newBalance: WalletBalance;
    };
    toWallet: {
        id: string;
        newBalance: WalletBalance;
    };
    processedAt: Date;
    idempotencyKey?: string;
}

/**
 * Processed transfer with full details
 */
export interface ProcessedTransfer {
    id: string;
    type: TransferType;
    status: TransferStatus;
    amount: bigint;
    currency: string;
    fee: bigint;
    description?: string;
    fromWalletId: string;
    toWalletId: string;
    processedAt: Date;
    metadata: Record<string, any>;
}

/**
 * Transfer validation result
 */
export interface TransferValidationResult {
    isValid: boolean;
    errors: TransferValidationError[];
    warnings: string[];
    estimatedFee: bigint;
    processingTime?: string; // Estimated processing time
}

/**
 * Transfer validation error
 */
export interface TransferValidationError {
    code: string;
    message: string;
    field?: string;
    severity: 'error' | 'warning';
}

/**
 * Transfer fee breakdown
 */
export interface TransferFeeBreakdown {
    baseFee: bigint;
    percentageFee: bigint;
    crossBorderFee?: bigint;
    expressFee?: bigint;
    complianceFee?: bigint;
    totalFee: bigint;
    currency: string;
    feeRate: number; // Effective percentage rate
}

/**
 * Transfer limits check result
 */
export interface TransferLimitsCheck {
    allowed: boolean;
    limits: {
        daily: {
            limit: bigint;
            used: bigint;
            remaining: bigint;
        };
        monthly: {
            limit: bigint;
            used: bigint;
            remaining: bigint;
        };
        transaction: {
            limit: bigint;
        };
        velocity: {
            hourlyCount: number;
            dailyCount: number;
        };
    };
    violations: string[];
}

/**
 * Transfer batch request
 */
export interface TransferBatchRequest {
    batchId?: string;
    transfers: TransferRequest[];
    executionMode: 'parallel' | 'sequential';
    stopOnFirstFailure?: boolean;
    metadata?: Record<string, any>;
}

/**
 * Transfer batch result
 */
export interface TransferBatchResult {
    batchId: string;
    totalTransfers: number;
    successful: TransferResult[];
    failed: {
        request: TransferRequest;
        error: string;
        errorCode: string;
    }[];
    processingTimeMs: number;
    metadata: Record<string, any>;
}

/**
 * Transfer search filters
 */
export interface TransferSearchFilter {
    orgId: string;
    fromWalletIds?: string[];
    toWalletIds?: string[];
    customerIds?: string[];
    status?: TransferStatus[];
    types?: TransferType[];
    currencies?: string[];
    minAmount?: bigint;
    maxAmount?: bigint;
    dateFrom?: Date;
    dateTo?: Date;
    description?: string; // Partial match
    idempotencyKey?: string;
    metadata?: Record<string, any>;
}

/**
 * Transfer search result
 */
export interface TransferSearchResult {
    transfers: (ProcessedTransfer & {
        fromWallet: {
            id: string;
            currency: string;
            customerId: string;
        };
        toWallet: {
            id: string;
            currency: string;
            customerId: string;
        };
    })[];
    totalCount: number;
    hasMore: boolean;
    nextCursor?: string;
}

/**
 * Transfer statistics
 */
export interface TransferStatistics {
    orgId: string;
    period: {
        start: Date;
        end: Date;
    };
    totals: {
        count: number;
        volume: Record<string, bigint>; // By currency
        fees: Record<string, bigint>;   // By currency
    };
    byStatus: Record<TransferStatus, number>;
    byType: Record<TransferType, number>;
    byCurrency: Record<string, {
        count: number;
        volume: bigint;
        averageAmount: bigint;
        fees: bigint;
    }>;
    performance: {
        averageProcessingTimeMs: number;
        successRate: number;
        failureReasons: Record<string, number>;
    };
    generatedAt: Date;
}

/**
 * Transfer compliance check
 */
export interface TransferComplianceCheck {
    transferId?: string;
    fromWalletId: string;
    toWalletId: string;
    amount: bigint;
    currency: string;
    riskScore: number;
    flags: ComplianceFlag[];
    requiresReview: boolean;
    autoApproved: boolean;
    reviewReason?: string;
    checkedAt: Date;
}

/**
 * Compliance flag
 */
export interface ComplianceFlag {
    type: 'AML' | 'SANCTIONS' | 'PEP' | 'HIGH_RISK_COUNTRY' | 'VELOCITY' | 'AMOUNT' | 'PATTERN';
    severity: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';
    description: string;
    details?: Record<string, any>;
}

/**
 * Transfer route information
 */
export interface TransferRoute {
    fromCountry: string;
    toCountry: string;
    fromProvider?: string;
    toProvider?: string;
    intermediaryProviders?: string[];
    estimatedTimeMinutes: number;
    feeStructure: TransferFeeBreakdown;
    isAvailable: boolean;
    restrictions?: string[];
}

/**
 * Transfer webhook payload
 */
export interface TransferWebhookPayload {
    type: 'transfer.created' | 'transfer.completed' | 'transfer.failed' | 'transfer.reversed';
    transfer: {
        id: string;
        type: TransferType;
        status: TransferStatus;
        amount: bigint;
        currency: string;
        fee: bigint;
        fromWalletId: string;
        toWalletId: string;
        processedAt: Date;
        metadata: Record<string, any>;
    };
    timestamp: Date;
    orgId: string;
}

/**
 * Transfer reversal request
 */
export interface TransferReversalRequest {
    transferId: string;
    reason: string;
    reversalType: 'FULL' | 'PARTIAL';
    partialAmount?: bigint; // Required if reversalType is PARTIAL
    metadata?: Record<string, any>;
}

/**
 * Transfer reversal result
 */
export interface TransferReversalResult {
    originalTransferId: string;
    reversalTransferId: string;
    reversalType: 'FULL' | 'PARTIAL';
    reversedAmount: bigint;
    reason: string;
    processedAt: Date;
    fromWallet: {
        id: string;
        newBalance: WalletBalance;
    };
    toWallet: {
        id: string;
        newBalance: WalletBalance;
    };
}

/**
 * Transfer schedule for recurring transfers
 */
export interface TransferSchedule {
    id: string;
    orgId: string;
    fromWalletId: string;
    toWalletId: string;
    amount: bigint;
    currency: string;
    description?: string;
    schedule: {
        frequency: 'DAILY' | 'WEEKLY' | 'MONTHLY' | 'QUARTERLY' | 'YEARLY';
        interval: number; // Every N periods
        dayOfWeek?: number; // For weekly (0-6, Sunday=0)
        dayOfMonth?: number; // For monthly (1-31)
        startDate: Date;
        endDate?: Date;
        maxExecutions?: number;
    };
    status: 'ACTIVE' | 'PAUSED' | 'COMPLETED' | 'CANCELLED';
    nextExecutionAt?: Date;
    executedCount: number;
    lastExecutedAt?: Date;
    metadata: Record<string, any>;
    createdAt: Date;
    updatedAt: Date;
}

/**
 * Transfer template for common transfers
 */
export interface TransferTemplate {
    id: string;
    orgId: string;
    name: string;
    description?: string;
    fromWalletId?: string; // Can be null for flexible templates
    toWalletId?: string;   // Can be null for flexible templates
    amount?: bigint;       // Can be null for variable amounts
    currency: string;
    category: string; // "PAYROLL", "VENDOR", "CUSTOMER_REFUND", etc.
    requiresApproval: boolean;
    approvalWorkflow?: string;
    metadata: Record<string, any>;
    usageCount: number;
    lastUsedAt?: Date;
    createdAt: Date;
    updatedAt: Date;
}

/**
 * Transfer approval request
 */
export interface TransferApprovalRequest {
    transferId?: string;
    transferRequest?: TransferRequest;
    requiredApprovers: string[];
    approvalPolicy: {
        requiresAll: boolean; // All approvers vs any approver
        minimumApprovals: number;
        allowSelfApproval: boolean;
    };
    reason: string;
    expiresAt?: Date;
    metadata?: Record<string, any>;
}

/**
 * Transfer approval status
 */
export interface TransferApprovalStatus {
    id: string;
    transferId?: string;
    status: 'PENDING' | 'APPROVED' | 'REJECTED' | 'EXPIRED';
    requiredApprovals: number;
    currentApprovals: number;
    approvals: {
        approverId: string;
        approverName: string;
        approvedAt: Date;
        comment?: string;
    }[];
    rejections: {
        rejectedBy: string;
        rejectedAt: Date;
        reason: string;
    }[];
    expiresAt?: Date;
    metadata: Record<string, any>;
    createdAt: Date;
    updatedAt: Date;
}

/**
 * Transfer rate limiting
 */
export interface TransferRateLimit {
    walletId?: string;
    customerId?: string;
    orgId: string;
    period: 'MINUTE' | 'HOUR' | 'DAY';
    limit: number;
    current: number;
    resetAt: Date;
    lastTransferAt?: Date;
}

/**
 * Transfer audit trail
 */
export interface TransferAuditEntry {
    id: string;
    transferId: string;
    action: string; // "created", "validated", "processed", "completed", "failed", etc.
    actor: string; // API key ID, user ID, or "system"
    actorType: 'API_KEY' | 'USER' | 'SYSTEM';
    details: Record<string, any>;
    timestamp: Date;
    ipAddress?: string;
    userAgent?: string;
}

/**
 * Transfer performance metrics
 */
export interface TransferPerformanceMetrics {
    orgId: string;
    period: {
        start: Date;
        end: Date;
    };
    metrics: {
        totalTransfers: number;
        successfulTransfers: number;
        failedTransfers: number;
        averageProcessingTimeMs: number;
        p95ProcessingTimeMs: number;
        p99ProcessingTimeMs: number;
        throughputTPS: number; // Transactions per second
        errorRate: number;
        retryRate: number;
    };
    breakdown: {
        byHour: Record<string, number>;
        byType: Record<TransferType, number>;
        byCurrency: Record<string, number>;
        byFailureReason: Record<string, number>;
    };
    generatedAt: Date;
}