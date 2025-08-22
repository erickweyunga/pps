export abstract class AppError extends Error {
    abstract readonly statusCode: number;
    abstract readonly errorCode: string;
    readonly isOperational: boolean = true;
    readonly timestamp: Date;
    readonly context?: Record<string, any>;

    constructor(
        message: string,
        context?: Record<string, any>
    ) {
        super(message);
        this.name = this.constructor.name;
        this.timestamp = new Date();
        this.context = context;

        if (Error.captureStackTrace) {
            Error.captureStackTrace(this, this.constructor);
        }
    }

    /**
     * Serialize error for API responses
     */
    toJSON(): ErrorResponse {
        return {
            error: {
                code: this.errorCode,
                message: this.message,
                timestamp: this.timestamp.toISOString(),
                ...(this.context && { context: this.context })
            }
        };
    }

    /**
     * Get error details for logging
     */
    getLogDetails(): ErrorLogDetails {
        return {
            name: this.name,
            message: this.message,
            code: this.errorCode,
            statusCode: this.statusCode,
            stack: this.stack,
            timestamp: this.timestamp,
            context: this.context
        };
    }
}

/**
 * Authentication & Authorization Errors (401, 403)
 */
export class AuthenticationError extends AppError {
    readonly statusCode = 401;
    readonly errorCode = 'AUTHENTICATION_FAILED';
}

export class AuthorizationError extends AppError {
    readonly statusCode = 403;
    readonly errorCode = 'AUTHORIZATION_FAILED';
}

export class TenantError extends AppError {
    readonly statusCode = 403;
    readonly errorCode = 'TENANT_ACCESS_DENIED';
}

/**
 * Validation Errors (400)
 */
export class ValidationError extends AppError {
    readonly statusCode = 400;
    readonly errorCode = 'VALIDATION_ERROR';

    constructor(
        message: string,
        public readonly field?: string,
        context?: Record<string, any>
    ) {
        super(message, { ...context, field });
    }
}

export class InvalidCurrencyError extends ValidationError {
    constructor(currency: string) {
        super(`Invalid currency: ${currency}`, 'currency', { currency });
        (this as any).errorCode = 'INVALID_CURRENCY';
    }
}

export class AmountValidationError extends ValidationError {
    constructor(amount: bigint | number, reason: string) {
        super(`Invalid amount: ${reason}`, 'amount', { amount: amount.toString(), reason });
        (this as any).errorCode = 'AMOUNT_VALIDATION_ERROR';
    }
}

/**
 * Resource Not Found Errors (404)
 */
export class NotFoundError extends AppError {
    readonly statusCode = 404;
    readonly errorCode = 'RESOURCE_NOT_FOUND';

    constructor(resource: string, id: string) {
        super(`${resource} not found: ${id}`, { resource, id });
    }
}

export class WalletNotFoundError extends NotFoundError {
    constructor(walletId: string) {
        super('Wallet', walletId);
        (this as any).errorCode = 'WALLET_NOT_FOUND';
    }
}

export class CustomerNotFoundError extends NotFoundError {
    constructor(customerId: string) {
        super('Customer', customerId);
        (this as any).errorCode = 'CUSTOMER_NOT_FOUND';
    }
}

export class TransactionNotFoundError extends NotFoundError {
    constructor(transactionId: string) {
        super('Transaction', transactionId);
        (this as any).errorCode = 'TRANSACTION_NOT_FOUND';
    }
}

/**
 * Business Logic Errors (422)
 */
export class BusinessRuleError extends AppError {
    readonly statusCode = 422;
    readonly errorCode = 'BUSINESS_RULE_VIOLATION';
}

export class InsufficientFundsError extends BusinessRuleError {
    constructor(available: bigint, required: bigint, currency: string) {
        super(
            `Insufficient funds. Available: ${available}, Required: ${required}`,
            { available: available.toString(), required: required.toString(), currency }
        );
        (this as any).errorCode = 'INSUFFICIENT_FUNDS';
    }
}

export class TransferLimitExceededError extends BusinessRuleError {
    constructor(
        limitType: 'daily' | 'monthly' | 'transaction' | 'velocity',
        current: bigint,
        limit: bigint
    ) {
        super(
            `${limitType} transfer limit exceeded. Current: ${current}, Limit: ${limit}`,
            { limitType, current: current.toString(), limit: limit.toString() }
        );
        (this as any).errorCode = `TRANSFER_LIMIT_EXCEEDED`;
    }
}

export class WalletStatusError extends BusinessRuleError {
    constructor(walletId: string, status: string, requiredStatus: string) {
        super(
            `Wallet ${walletId} has status ${status}, required: ${requiredStatus}`,
            { walletId, status, requiredStatus }
        );
        (this as any).errorCode = 'WALLET_STATUS_ERROR';
    }
}

export class KycRequirementError extends BusinessRuleError {
    constructor(requiredLevel: number, currentLevel: number) {
        super(
            `KYC level ${requiredLevel} required, current level: ${currentLevel}`,
            { requiredLevel, currentLevel }
        );
        (this as any).errorCode = 'KYC_REQUIREMENT_NOT_MET';
    }
}

/**
 * Ledger & Accounting Errors (422)
 */
export class LedgerError extends AppError {
    readonly statusCode = 422;
    errorCode = 'LEDGER_ERROR';
}

export class UnbalancedTransactionError extends LedgerError {
    readonly errorCode = 'UNBALANCED_TRANSACTION';

    constructor(totalAmount: bigint) {
        super(
            `Transaction entries do not balance. Total: ${totalAmount} (must be 0)`,
            { totalAmount: totalAmount.toString() }
        );
    }
}

export class DuplicateTransactionError extends LedgerError {
    readonly errorCode = 'DUPLICATE_TRANSACTION';

    constructor(uniqueKey: string) {
        super(
            `Transaction with unique key already exists: ${uniqueKey}`,
            { uniqueKey }
        );
    }
}

export class AccountNotFoundError extends LedgerError {
    errorCode = 'ACCOUNT_NOT_FOUND';

    constructor(accountId: string) {
        super(
            `Ledger account not found: ${accountId}`,
            { accountId }
        );
    }
}

/**
 * Transfer Processing Errors (422)
 */
export class TransferError extends AppError {
    readonly statusCode = 422;
    readonly errorCode = 'TRANSFER_ERROR';
}

export class SameWalletTransferError extends TransferError {
    constructor() {
        super('Cannot transfer to the same wallet');
        (this as any).errorCode = 'SAME_WALLET_TRANSFER';
    }
}

export class CurrencyMismatchError extends TransferError {
    constructor(fromCurrency: string, toCurrency: string) {
        super(
            `Currency mismatch: from ${fromCurrency}, to ${toCurrency}`,
            { fromCurrency, toCurrency }
        );
        (this as any).errorCode = 'CURRENCY_MISMATCH';
    }
}

export class TransferAlreadyProcessedError extends TransferError {
    constructor(idempotencyKey: string) {
        super(
            `Transfer already processed with idempotency key: ${idempotencyKey}`,
            { idempotencyKey }
        );
        (this as any).errorCode = 'TRANSFER_ALREADY_PROCESSED';
    }
}

/**
 * Wallet Management Errors (422)
 */
export class WalletError extends AppError {
    readonly statusCode = 422;
    errorCode = 'WALLET_ERROR';
}

export class WalletAlreadyExistsError extends WalletError {
    readonly errorCode = 'WALLET_ALREADY_EXISTS';

    constructor(customerId: string, currency: string) {
        super(
            `Wallet already exists for customer ${customerId} in currency ${currency}`,
            { customerId, currency }
        );
    }
}

export class HoldNotFoundError extends WalletError {
    readonly errorCode = 'HOLD_NOT_FOUND';

    constructor(holdId: string) {
        super(`Hold not found: ${holdId}`, { holdId });
    }
}

export class InvalidHoldStatusError extends WalletError {
    readonly errorCode = 'INVALID_HOLD_STATUS';

    constructor(holdId: string, status: string, requiredStatus: string) {
        super(
            `Hold ${holdId} has status ${status}, required: ${requiredStatus}`,
            { holdId, status, requiredStatus }
        );
    }
}

/**
 * Rate Limiting Errors (429)
 */
export class RateLimitError extends AppError {
    readonly statusCode = 429;
    readonly errorCode = 'RATE_LIMIT_EXCEEDED';

    constructor(
        limit: number,
        windowMs: number,
        retryAfterMs?: number
    ) {
        super(
            `Rate limit exceeded: ${limit} requests per ${windowMs}ms`,
            { limit, windowMs, retryAfterMs }
        );
    }
}

/**
 * Conflict Errors (409)
 */
export class ConflictError extends AppError {
    readonly statusCode = 409;
    errorCode = 'CONFLICT';
}

export class IdempotencyConflictError extends ConflictError {
    readonly errorCode = 'IDEMPOTENCY_CONFLICT';

    constructor(key: string, expectedHash: string, actualHash: string) {
        super(
            `Idempotency key conflict: key ${key} used with different request`,
            { key, expectedHash, actualHash }
        );
    }
}

/**
 * Internal Server Errors (500)
 */
export class InternalServerError extends AppError {
    readonly statusCode = 500;
    errorCode = 'INTERNAL_SERVER_ERROR';
    readonly isOperational = false; // These are programming errors

    constructor(message: string = 'Internal server error', context?: Record<string, any>) {
        super(message, context);
    }
}

export class DatabaseError extends InternalServerError {
    constructor(operation: string, originalError?: Error) {
        super(
            `Database operation failed: ${operation}`,
            {
                operation,
                originalMessage: originalError?.message,
                originalStack: originalError?.stack
            }
        );
        (this as any).errorCode = 'DATABASE_ERROR';
    }
}

export class ExternalServiceError extends InternalServerError {
    readonly errorCode = 'EXTERNAL_SERVICE_ERROR';

    constructor(service: string, originalError?: Error) {
        super(
            `External service error: ${service}`,
            {
                service,
                originalMessage: originalError?.message
            }
        );
    }
}

/**
 * Service Unavailable Errors (503)
 */
export class ServiceUnavailableError extends AppError {
    readonly statusCode = 503;
    errorCode = 'SERVICE_UNAVAILABLE';

    constructor(service?: string, retryAfterMs?: number) {
        super(
            service ? `Service unavailable: ${service}` : 'Service temporarily unavailable',
            { service, retryAfterMs }
        );
    }
}

export class MaintenanceModeError extends ServiceUnavailableError {
    errorCode = 'MAINTENANCE_MODE';

    constructor(estimatedDurationMs?: number) {
        super('System is in maintenance mode', estimatedDurationMs);
    }
}

/**
 * Error Handler Utility Functions
 */

/**
 * Check if an error is operational (expected business error)
 */
export function isOperationalError(error: Error): boolean {
    if (error instanceof AppError) {
        return error.isOperational;
    }
    return false;
}

/**
 * Extract error code from any error
 */
export function getErrorCode(error: Error): string {
    if (error instanceof AppError) {
        return error.errorCode;
    }
    return 'UNKNOWN_ERROR';
}

/**
 * Extract HTTP status code from any error
 */
export function getStatusCode(error: Error): number {
    if (error instanceof AppError) {
        return error.statusCode;
    }
    return 500;
}

/**
 * Create error response for API
 */
export function createErrorResponse(error: Error): ErrorResponse {
    if (error instanceof AppError) {
        return error.toJSON();
    }

    // For non-AppError instances, create a generic response
    return {
        error: {
            code: 'UNKNOWN_ERROR',
            message: isOperationalError(error) ? error.message : 'An unexpected error occurred',
            timestamp: new Date().toISOString()
        }
    };
}

/**
 * Validation error helper
 */
export function createValidationErrors(errors: ValidationErrorDetail[]): ValidationError {
    const message = errors.map(e => `${e.field}: ${e.message}`).join(', ');
    return new ValidationError(message, undefined, { errors });
}

/**
 * Chain multiple validation errors
 */
export class ValidationErrorChain {
    private errors: ValidationErrorDetail[] = [];

    add(field: string, message: string, value?: any): this {
        this.errors.push({ field, message, value });
        return this;
    }

    addIf(condition: boolean, field: string, message: string, value?: any): this {
        if (condition) {
            this.add(field, message, value);
        }
        return this;
    }

    hasErrors(): boolean {
        return this.errors.length > 0;
    }

    throw(): never {
        if (this.hasErrors()) {
            throw createValidationErrors(this.errors);
        }
        throw new Error('No validation errors to throw');
    }

    getErrors(): ValidationErrorDetail[] {
        return [...this.errors];
    }
}

// Supporting types
export interface ErrorResponse {
    error: {
        code: string;
        message: string;
        timestamp: string;
        context?: Record<string, any>;
    };
}

export interface ErrorLogDetails {
    name: string;
    message: string;
    code: string;
    statusCode: number;
    stack?: string;
    timestamp: Date;
    context?: Record<string, any>;
}

export interface ValidationErrorDetail {
    field: string;
    message: string;
    value?: any;
}

/**
 * Error factory functions for common scenarios
 */
export const ErrorFactory = {
    insufficientFunds: (available: bigint, required: bigint, currency: string) =>
        new InsufficientFundsError(available, required, currency),

    walletNotFound: (walletId: string) =>
        new WalletNotFoundError(walletId),

    invalidAmount: (amount: bigint | number, reason: string) =>
        new AmountValidationError(amount, reason),

    unbalancedTransaction: (total: bigint) =>
        new UnbalancedTransactionError(total),

    transferLimitExceeded: (type: 'daily' | 'monthly' | 'transaction' | 'velocity', current: bigint, limit: bigint) =>
        new TransferLimitExceededError(type, current, limit),

    kycRequired: (required: number, current: number) =>
        new KycRequirementError(required, current),

    rateLimitExceeded: (limit: number, windowMs: number, retryAfter?: number) =>
        new RateLimitError(limit, windowMs, retryAfter)
};

/**
 * Create validation chain for fluent validation
 */
export function validateChain(): ValidationErrorChain {
    return new ValidationErrorChain();
}