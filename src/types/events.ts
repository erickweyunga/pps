/**
 * Domain event types
 */
export type EventType =
    // Ledger events
    | 'ledger.transaction.posted'
    | 'ledger.transaction.reversed'
    | 'ledger.account.created'
    | 'ledger.balance.calculated'

    // Wallet events
    | 'wallet.created'
    | 'wallet.updated'
    | 'wallet.suspended'
    | 'wallet.closed'
    | 'wallet.balance.updated'
    | 'wallet.hold.placed'
    | 'wallet.hold.released'
    | 'wallet.hold.expired'
    | 'wallet.limit.updated'
    | 'wallet.limit.exceeded'

    // Transfer events
    | 'transfer.created'
    | 'transfer.validated'
    | 'transfer.processing'
    | 'transfer.completed'
    | 'transfer.failed'
    | 'transfer.cancelled'
    | 'transfer.reversed'

    // Customer events
    | 'customer.created'
    | 'customer.updated'
    | 'customer.kyc.updated'
    | 'customer.suspended'
    | 'customer.activated'

    // Compliance events
    | 'compliance.review.required'
    | 'compliance.review.completed'
    | 'compliance.alert.triggered'
    | 'compliance.sanctions.hit'

    // System events
    | 'system.maintenance.started'
    | 'system.maintenance.completed'
    | 'system.backup.completed'
    | 'system.reconciliation.completed';

/**
 * Base domain event structure
 */
export interface DomainEvent<T extends EventType = EventType> {
    id: string;
    type: T;
    data: EventDataMap[T];
    orgId: string;
    timestamp: Date;
    version: string;
}

/**
 * Event data mapping for type safety
 */
export interface EventDataMap {
    // Ledger events
    'ledger.transaction.posted': {
        orgId: string;
        transactionId: string;
        type: string;
        amount: number;
        currency: string;
        timestamp: Date;
        metadata: Record<string, any>;
    };

    'ledger.transaction.reversed': {
        orgId: string;
        originalTransactionId: string;
        reversalTransactionId: string;
        reason: string;
        timestamp: Date;
    };

    'ledger.account.created': {
        orgId: string;
        accountId: string;
        accountCode: string;
        accountType: string;
        currency: string;
        timestamp: Date;
    };

    'ledger.balance.calculated': {
        orgId: string;
        accountId: string;
        balance: string;
        currency: string;
        timestamp: Date;
    };

    // Wallet events
    'wallet.created': {
        orgId: string;
        walletId: string;
        customerId: string;
        currency: string;
        timestamp: Date;
    };

    'wallet.updated': {
        orgId: string;
        walletId: string;
        changes: Record<string, any>;
        timestamp: Date;
    };

    'wallet.suspended': {
        orgId: string;
        walletId: string;
        reason: string;
        timestamp: Date;
    };

    'wallet.closed': {
        orgId: string;
        walletId: string;
        reason: string;
        finalBalance: string;
        timestamp: Date;
    };

    'wallet.balance.updated': {
        orgId: string;
        walletId: string;
        currency: string;
        previousBalance: {
            available: string;
            pending: string;
        };
        newBalance: {
            available: string;
            pending: string;
        };
        timestamp: Date;
    };

    'wallet.hold.placed': {
        orgId: string;
        walletId: string;
        holdId: string;
        amount: string;
        reason: string;
        expiresAt?: Date;
        timestamp: Date;
    };

    'wallet.hold.released': {
        orgId: string;
        walletId: string;
        holdId: string;
        releasedAmount: string;
        reason?: string;
        timestamp: Date;
    };

    'wallet.hold.expired': {
        orgId: string;
        walletId: string;
        holdId: string;
        amount: string;
        originalReason: string;
        timestamp: Date;
    };

    'wallet.limit.updated': {
        orgId: string;
        walletId: string;
        limitType: 'daily' | 'monthly' | 'transaction';
        oldLimit?: string;
        newLimit: string;
        timestamp: Date;
    };

    'wallet.limit.exceeded': {
        orgId: string;
        walletId: string;
        limitType: 'daily' | 'monthly' | 'transaction';
        limit: string;
        attempted: string;
        timestamp: Date;
    };

    // Transfer events
    'transfer.created': {
        orgId: string;
        transferId: string;
        fromWalletId: string;
        toWalletId: string;
        amount: string;
        currency: string;
        timestamp: Date;
    };

    'transfer.validated': {
        orgId: string;
        transferId: string;
        validationResult: {
            isValid: boolean;
            errors: string[];
            warnings: string[];
        };
        timestamp: Date;
    };

    'transfer.processing': {
        orgId: string;
        transferId: string;
        stage: string;
        timestamp: Date;
    };

    'transfer.completed': {
        orgId: string;
        transferId: string;
        fromWalletId: string;
        toWalletId: string;
        amount: number;
        currency: string;
        fee: number;
        timestamp: Date;
    };

    'transfer.failed': {
        orgId: string;
        fromWalletId: string;
        toWalletId: string;
        amount: number;
        currency: string;
        error: string;
        timestamp: Date;
    };

    'transfer.cancelled': {
        orgId: string;
        transferId: string;
        reason: string;
        timestamp: Date;
    };

    'transfer.reversed': {
        orgId: string;
        originalTransferId: string;
        reversalTransferId: string;
        amount: string;
        reason: string;
        timestamp: Date;
    };

    // Customer events
    'customer.created': {
        orgId: string;
        customerId: string;
        email?: string;
        kycLevel: number;
        timestamp: Date;
    };

    'customer.updated': {
        orgId: string;
        customerId: string;
        changes: Record<string, any>;
        timestamp: Date;
    };

    'customer.kyc.updated': {
        orgId: string;
        customerId: string;
        oldLevel: number;
        newLevel: number;
        status: string;
        timestamp: Date;
    };

    'customer.suspended': {
        orgId: string;
        customerId: string;
        reason: string;
        timestamp: Date;
    };

    'customer.activated': {
        orgId: string;
        customerId: string;
        timestamp: Date;
    };

    // Compliance events
    'compliance.review.required': {
        orgId: string;
        entityType: 'transfer' | 'customer' | 'wallet';
        entityId: string;
        reason: string;
        riskScore: number;
        flags: string[];
        timestamp: Date;
    };

    'compliance.review.completed': {
        orgId: string;
        reviewId: string;
        entityType: string;
        entityId: string;
        decision: 'APPROVED' | 'REJECTED' | 'ESCALATED';
        reviewer: string;
        comments?: string;
        timestamp: Date;
    };

    'compliance.alert.triggered': {
        orgId: string;
        alertType: string;
        severity: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';
        description: string;
        entityType: string;
        entityId: string;
        metadata: Record<string, any>;
        timestamp: Date;
    };

    'compliance.sanctions.hit': {
        orgId: string;
        customerId: string;
        matchType: 'EXACT' | 'FUZZY' | 'PHONETIC';
        matchScore: number;
        listName: string;
        matchedName: string;
        timestamp: Date;
    };

    // System events
    'system.maintenance.started': {
        maintenanceId: string;
        type: string;
        estimatedDurationMs: number;
        affectedServices: string[];
        timestamp: Date;
    };

    'system.maintenance.completed': {
        maintenanceId: string;
        type: string;
        actualDurationMs: number;
        success: boolean;
        notes?: string;
        timestamp: Date;
    };

    'system.backup.completed': {
        backupId: string;
        type: 'FULL' | 'INCREMENTAL';
        sizeMB: number;
        durationMs: number;
        success: boolean;
        timestamp: Date;
    };

    'system.reconciliation.completed': {
        orgId: string;
        reconciliationId: string;
        provider: string;
        currency: string;
        date: Date;
        matched: number;
        unmatched: number;
        discrepancies: number;
        timestamp: Date;
    };
}

/**
 * Event handler function type
 */
export type EventHandler<T extends EventType = EventType> = (
    event: DomainEvent<T>
) => Promise<void>;

/**
 * Event subscription configuration
 */
export interface EventSubscription {
    id: string;
    orgId?: string;
    eventTypes: EventType[];
    handler: EventHandler;
    filter?: EventFilter;
    isActive: boolean;
    priority: number;
    createdAt: Date;
}

/**
 * Event filter for conditional processing
 */
export interface EventFilter {
    orgId?: string;
    eventTypes?: EventType[];
    dataFilter?: (eventData: any) => boolean;
    metadata?: Record<string, any>;
}

/**
 * Event storage entry
 */
export interface StoredEvent {
    id: string;
    type: EventType;
    orgId: string;
    data: Record<string, any>;
    version: string;
    timestamp: Date;
    processedAt?: Date;
    failureCount: number;
    lastFailureReason?: string;
    metadata: Record<string, any>;
}

/**
 * Event processing result
 */
export interface EventProcessingResult {
    eventId: string;
    success: boolean;
    processingTimeMs: number;
    handlersExecuted: number;
    handlerResults: {
        handlerId: string;
        success: boolean;
        error?: string;
        executionTimeMs: number;
    }[];
    timestamp: Date;
}

/**
 * Event stream configuration
 */
export interface EventStreamConfig {
    orgId?: string;
    eventTypes?: EventType[];
    bufferSize: number;
    maxConnections: number;
    heartbeatIntervalMs: number;
    connectionTimeoutMs: number;
}

/**
 * Event stream connection
 */
export interface EventStreamConnection {
    id: string;
    orgId: string;
    clientInfo: {
        ipAddress: string;
        userAgent: string;
        apiKeyId?: string;
    };
    subscribedEvents: EventType[];
    connectedAt: Date;
    lastHeartbeat: Date;
    isActive: boolean;
}

/**
 * Event metrics
 */
export interface EventMetrics {
    totalEvents: number;
    eventsByType: Record<EventType, number>;
    processingMetrics: {
        averageProcessingTimeMs: number;
        successRate: number;
        failureRate: number;
        retryRate: number;
    };
    subscriptionMetrics: {
        totalSubscriptions: number;
        activeSubscriptions: number;
        handlerFailures: number;
    };
    streamMetrics: {
        activeConnections: number;
        eventsStreamed: number;
        connectionErrors: number;
    };
    period: {
        start: Date;
        end: Date;
    };
    generatedAt: Date;
}

/**
 * Webhook endpoint configuration
 */
export interface WebhookEndpoint {
    id: string;
    orgId: string;
    url: string;
    secret: string;
    events: EventType[];
    status: 'ACTIVE' | 'PAUSED' | 'DISABLED';
    headers?: Record<string, string>;
    retryPolicy: {
        maxAttempts: number;
        backoffType: 'FIXED' | 'LINEAR' | 'EXPONENTIAL';
        baseDelayMs: number;
        maxDelayMs: number;
    };
    rateLimit?: {
        requestsPerMinute: number;
    };
    metadata: Record<string, any>;
    createdAt: Date;
    updatedAt: Date;
}

/**
 * Webhook delivery attempt
 */
export interface WebhookAttempt {
    id: string;
    orgId: string;
    endpointId: string;
    eventId: string;
    eventType: EventType;
    eventData: Record<string, any>;
    attemptNumber: number;
    httpStatus?: number;
    responseBody?: string;
    responseHeaders?: Record<string, string>;
    errorMessage?: string;
    status: 'PENDING' | 'SUCCEEDED' | 'FAILED' | 'ABANDONED';
    scheduledAt: Date;
    attemptedAt?: Date;
    succeededAt?: Date;
    durationMs?: number;
}

/**
 * Webhook delivery statistics
 */
export interface WebhookDeliveryStats {
    orgId: string;
    endpointId: string;
    period: {
        start: Date;
        end: Date;
    };
    totals: {
        attempts: number;
        successes: number;
        failures: number;
        abandoned: number;
    };
    performance: {
        averageResponseTimeMs: number;
        successRate: number;
        uptime: number; // Percentage
    };
    errors: {
        statusCode: Record<number, number>;
        errorTypes: Record<string, number>;
    };
    generatedAt: Date;
}

/**
 * Event replay configuration
 */
export interface EventReplayConfig {
    orgId: string;
    eventTypes?: EventType[];
    fromTimestamp: Date;
    toTimestamp: Date;
    maxEvents?: number;
    replaySpeed: 'REAL_TIME' | 'FAST' | 'IMMEDIATE';
    targetHandlers?: string[];
    dryRun: boolean;
}

/**
 * Event replay result
 */
export interface EventReplayResult {
    replayId: string;
    config: EventReplayConfig;
    status: 'RUNNING' | 'COMPLETED' | 'FAILED' | 'CANCELLED';
    progress: {
        totalEvents: number;
        processedEvents: number;
        failedEvents: number;
        currentEvent?: string;
    };
    startedAt: Date;
    completedAt?: Date;
    durationMs?: number;
    errors: string[];
}

/**
 * Event archival policy
 */
export interface EventArchivalPolicy {
    orgId: string;
    retentionPeriodDays: number;
    archiveLocation: 'S3' | 'GLACIER' | 'LOCAL';
    compressionEnabled: boolean;
    encryptionEnabled: boolean;
    eventTypes: EventType[];
    isActive: boolean;
    lastArchivedAt?: Date;
    createdAt: Date;
    updatedAt: Date;
}

/**
 * Event debugging information
 */
export interface EventDebugInfo {
    eventId: string;
    type: EventType;
    orgId: string;
    timeline: {
        emitted: Date;
        stored?: Date;
        firstProcessed?: Date;
        lastProcessed?: Date;
        archived?: Date;
    };
    processing: {
        attempts: number;
        successes: number;
        failures: number;
        lastError?: string;
        averageProcessingTimeMs: number;
    };
    handlers: {
        handlerId: string;
        status: 'SUCCESS' | 'FAILED' | 'SKIPPED';
        executionTimeMs?: number;
        error?: string;
        lastExecuted?: Date;
    }[];
    webhooks: {
        endpointId: string;
        attempts: number;
        lastStatus: string;
        lastAttempted?: Date;
    }[];
}