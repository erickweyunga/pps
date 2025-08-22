import { ValidationError } from '@/types/errors';
import type { LedgerPostParams, LedgerEntry } from '@/types/ledger';

/**
 * Supported transaction types and their validation rules
 */
const TRANSACTION_TYPES = {
    // Money movement types
    topup: {
        description: 'Customer top-up from external source',
        requiredEntries: 2,
        validAccountTypes: ['ASSET', 'LIABILITY']
    },
    transfer: {
        description: 'Internal transfer between customer wallets',
        requiredEntries: 2,
        validAccountTypes: ['LIABILITY']
    },
    payout: {
        description: 'Payout to external destination',
        requiredEntries: 2,
        validAccountTypes: ['LIABILITY', 'ASSET']
    },

    // Fee types
    fee: {
        description: 'Transaction fee collection',
        requiredEntries: 2,
        validAccountTypes: ['LIABILITY', 'INCOME']
    },
    refund: {
        description: 'Fee or payment refund',
        requiredEntries: 2,
        validAccountTypes: ['LIABILITY', 'INCOME', 'EXPENSE']
    },

    // Administrative types
    adjustment: {
        description: 'Manual balance adjustment',
        requiredEntries: 2,
        validAccountTypes: ['ASSET', 'LIABILITY', 'INCOME', 'EXPENSE']
    },
    correction: {
        description: 'Error correction',
        requiredEntries: 2,
        validAccountTypes: ['ASSET', 'LIABILITY', 'INCOME', 'EXPENSE']
    },
    reversal: {
        description: 'Transaction reversal',
        requiredEntries: 2,
        validAccountTypes: ['ASSET', 'LIABILITY', 'INCOME', 'EXPENSE']
    },

    // Operational types
    settlement: {
        description: 'Settlement with external provider',
        requiredEntries: 2,
        validAccountTypes: ['ASSET', 'LIABILITY']
    },
    reconciliation: {
        description: 'Reconciliation adjustment',
        requiredEntries: 2,
        validAccountTypes: ['ASSET', 'LIABILITY', 'INCOME', 'EXPENSE']
    }
} as const;

/**
 * Account type rules for double-entry accounting
 */
const ACCOUNT_TYPE_RULES = {
    ASSET: {
        normalBalance: 'DEBIT', // Assets increase with debits
        description: 'Resources owned (cash, receivables, etc.)'
    },
    LIABILITY: {
        normalBalance: 'CREDIT', // Liabilities increase with credits
        description: 'Obligations owed (customer balances, payables)'
    },
    INCOME: {
        normalBalance: 'CREDIT', // Income increases with credits
        description: 'Revenue earned (fees, interest)'
    },
    EXPENSE: {
        normalBalance: 'DEBIT', // Expenses increase with debits
        description: 'Costs incurred (provider fees, operations)'
    }
} as const;

/**
 * Validate the overall transaction structure
 */
export function validateLedgerTransaction(params: LedgerPostParams): void {
    const { type, entries, uniqueKey, description } = params;

    // 1. Validate transaction type
    if (!type || typeof type !== 'string') {
        throw new ValidationError('Transaction type is required');
    }

    const typeConfig = TRANSACTION_TYPES[type as keyof typeof TRANSACTION_TYPES];
    if (!typeConfig) {
        const validTypes = Object.keys(TRANSACTION_TYPES).join(', ');
        throw new ValidationError(`Invalid transaction type: ${type}. Valid types: ${validTypes}`);
    }

    // 2. Validate entries array
    if (!Array.isArray(entries) || entries.length === 0) {
        throw new ValidationError('Entries array is required and cannot be empty');
    }

    // 3. Check minimum entries for transaction type
    if (entries.length < typeConfig.requiredEntries) {
        throw new ValidationError(
            `Transaction type '${type}' requires at least ${typeConfig.requiredEntries} entries`
        );
    }

    // 4. Validate uniqueKey format if provided
    if (uniqueKey) {
        if (typeof uniqueKey !== 'string' || uniqueKey.length === 0) {
            throw new ValidationError('Unique key must be a non-empty string');
        }

        if (uniqueKey.length > 255) {
            throw new ValidationError('Unique key must be 255 characters or less');
        }

        // Validate uniqueKey format (alphanumeric, hyphens, underscores)
        if (!/^[a-zA-Z0-9_-]+$/.test(uniqueKey)) {
            throw new ValidationError('Unique key can only contain alphanumeric characters, hyphens, and underscores');
        }
    }

    // 5. Validate description if provided
    if (description && typeof description !== 'string') {
        throw new ValidationError('Description must be a string');
    }

    if (description && description.length > 500) {
        throw new ValidationError('Description must be 500 characters or less');
    }
}

/**
 * Validate individual ledger entry
 */
export function validateLedgerEntry(entry: LedgerEntry): void {
    const { accountId, amount, description } = entry;

    // 1. Validate account ID
    if (!accountId || typeof accountId !== 'string') {
        throw new ValidationError('Account ID is required and must be a string');
    }

    // Validate UUID format for account ID
    const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
    if (!uuidRegex.test(accountId)) {
        throw new ValidationError(`Invalid account ID format: ${accountId}`);
    }

    // 2. Validate amount
    if (amount === undefined || amount === null) {
        throw new ValidationError('Amount is required');
    }

    // Convert to BigInt if it's a number or string
    let amountBigInt: bigint;
    try {
        amountBigInt = typeof amount === 'bigint' ? amount : BigInt(amount);
    } catch (error) {
        throw new ValidationError(`Invalid amount format: ${amount}`);
    }

    // Amount cannot be zero
    if (amountBigInt === BigInt(0)) {
        throw new ValidationError('Entry amount cannot be zero');
    }

    // Validate amount is within reasonable bounds
    const MAX_AMOUNT = BigInt('999999999999999999');
    if (amountBigInt > MAX_AMOUNT || amountBigInt < -MAX_AMOUNT) {
        throw new ValidationError('Amount exceeds maximum allowed value');
    }

    // 3. Validate description if provided
    if (description !== undefined) {
        if (typeof description !== 'string') {
            throw new ValidationError('Entry description must be a string');
        }

        if (description.length > 255) {
            throw new ValidationError('Entry description must be 255 characters or less');
        }
    }
}

/**
 * Validate specific transaction patterns
 */
export function validateTransactionPattern(
    type: string,
    entries: LedgerEntry[],
    accountTypes: Record<string, string>
): void {
    const typeConfig = TRANSACTION_TYPES[type as keyof typeof TRANSACTION_TYPES];
    if (!typeConfig) {
        return; // Already validated in validateLedgerTransaction
    }

    // Get account types for all entries
    const entryAccountTypes = entries.map(entry => ({
        ...entry,
        accountType: accountTypes[entry.accountId]
    }));

    // Check if all account types are valid for this transaction type
    const invalidAccountTypes = entryAccountTypes.filter(entry =>
        !typeConfig.validAccountTypes.includes(entry.accountType as any)
    );

    if (invalidAccountTypes.length > 0) {
        const invalidTypes = invalidAccountTypes.map(e => e.accountType).join(', ');
        throw new ValidationError(
            `Transaction type '${type}' cannot use account types: ${invalidTypes}. ` +
            `Valid types: ${typeConfig.validAccountTypes.join(', ')}`
        );
    }

    // Validate specific patterns based on transaction type
    switch (type) {
        case 'topup':
            validateTopupPattern(entryAccountTypes);
            break;
        case 'transfer':
            validateTransferPattern(entryAccountTypes);
            break;
        case 'payout':
            validatePayoutPattern(entryAccountTypes);
            break;
        case 'fee':
            validateFeePattern(entryAccountTypes);
            break;
    }
}

/**
 * Validate top-up transaction pattern
 * Must be: Debit ASSET (safeguarding), Credit LIABILITY (customer wallet)
 */
function validateTopupPattern(entries: Array<LedgerEntry & { accountType: string }>): void {
    if (entries.length !== 2) {
        throw new ValidationError('Top-up must have exactly 2 entries');
    }

    const assetEntry = entries.find(e => e.accountType === 'ASSET');
    const liabilityEntry = entries.find(e => e.accountType === 'LIABILITY');

    if (!assetEntry || !liabilityEntry) {
        throw new ValidationError('Top-up must have one ASSET entry and one LIABILITY entry');
    }

    // Asset should be debited (positive), liability should be credited (negative)
    if (assetEntry.amount <= 0) {
        throw new ValidationError('Top-up ASSET entry must be a debit (positive amount)');
    }

    if (liabilityEntry.amount >= 0) {
        throw new ValidationError('Top-up LIABILITY entry must be a credit (negative amount)');
    }

    // Amounts should be equal and opposite
    if (assetEntry.amount !== -liabilityEntry.amount) {
        throw new ValidationError('Top-up entry amounts must be equal and opposite');
    }
}

/**
 * Validate transfer transaction pattern
 * Must be: Debit LIABILITY (from wallet), Credit LIABILITY (to wallet)
 */
function validateTransferPattern(entries: Array<LedgerEntry & { accountType: string }>): void {
    if (entries.length !== 2) {
        throw new ValidationError('Transfer must have exactly 2 entries');
    }

    const allLiability = entries.every(e => e.accountType === 'LIABILITY');
    if (!allLiability) {
        throw new ValidationError('Transfer must only use LIABILITY accounts');
    }

    const debitEntry = entries.find(e => e.amount > 0);
    const creditEntry = entries.find(e => e.amount < 0);

    if (!debitEntry || !creditEntry) {
        throw new ValidationError('Transfer must have one debit and one credit entry');
    }

    // Amounts should be equal and opposite
    if (debitEntry.amount !== -creditEntry.amount) {
        throw new ValidationError('Transfer entry amounts must be equal and opposite');
    }
}

/**
 * Validate payout transaction pattern
 * Must be: Debit LIABILITY (customer wallet), Credit ASSET (safeguarding)
 */
function validatePayoutPattern(entries: Array<LedgerEntry & { accountType: string }>): void {
    if (entries.length !== 2) {
        throw new ValidationError('Payout must have exactly 2 entries');
    }

    const assetEntry = entries.find(e => e.accountType === 'ASSET');
    const liabilityEntry = entries.find(e => e.accountType === 'LIABILITY');

    if (!assetEntry || !liabilityEntry) {
        throw new ValidationError('Payout must have one ASSET entry and one LIABILITY entry');
    }

    // Liability should be debited (positive), asset should be credited (negative)
    if (liabilityEntry.amount <= 0) {
        throw new ValidationError('Payout LIABILITY entry must be a debit (positive amount)');
    }

    if (assetEntry.amount >= 0) {
        throw new ValidationError('Payout ASSET entry must be a credit (negative amount)');
    }

    // Amounts should be equal and opposite
    if (liabilityEntry.amount !== -assetEntry.amount) {
        throw new ValidationError('Payout entry amounts must be equal and opposite');
    }
}

/**
 * Validate fee transaction pattern
 * Must be: Debit LIABILITY (customer wallet), Credit INCOME (fee revenue)
 */
function validateFeePattern(entries: Array<LedgerEntry & { accountType: string }>): void {
    if (entries.length !== 2) {
        throw new ValidationError('Fee must have exactly 2 entries');
    }

    const liabilityEntry = entries.find(e => e.accountType === 'LIABILITY');
    const incomeEntry = entries.find(e => e.accountType === 'INCOME');

    if (!liabilityEntry || !incomeEntry) {
        throw new ValidationError('Fee must have one LIABILITY entry and one INCOME entry');
    }

    // Liability should be debited (positive), income should be credited (negative)
    if (liabilityEntry.amount <= 0) {
        throw new ValidationError('Fee LIABILITY entry must be a debit (positive amount)');
    }

    if (incomeEntry.amount >= 0) {
        throw new ValidationError('Fee INCOME entry must be a credit (negative amount)');
    }

    // Amounts should be equal and opposite
    if (liabilityEntry.amount !== -incomeEntry.amount) {
        throw new ValidationError('Fee entry amounts must be equal and opposite');
    }
}

/**
 * Validate currency consistency across entries
 */
export function validateCurrencyConsistency(
    entries: LedgerEntry[],
    accountCurrencies: Record<string, string>
): void {
    const currencies = entries.map(entry => accountCurrencies[entry.accountId]);
    const uniqueCurrencies = [...new Set(currencies)];

    // All entries must use the same currency
    if (uniqueCurrencies.length > 1) {
        throw new ValidationError(
            `All entries must use the same currency. Found: ${uniqueCurrencies.join(', ')}`
        );
    }

    // Check for unknown currencies
    if (uniqueCurrencies.some(currency => currency === undefined)) {
        const unknownAccounts = entries
            .filter(entry => !accountCurrencies[entry.accountId])
            .map(entry => entry.accountId);

        throw new ValidationError(`Unknown currency for accounts: ${unknownAccounts.join(', ')}`);
    }
}

/**
 * Validate transaction limits and business rules
 */
export function validateBusinessRules(
    type: string,
    entries: LedgerEntry[],
    metadata?: Record<string, any>
): void {
    // Calculate total transaction amount (sum of absolute values)
    const totalAmount = entries.reduce((sum, entry) => {
        return sum + (entry.amount > 0 ? entry.amount : -entry.amount);
    }, BigInt(0));

    // Maximum transaction amount (configurable per organization)
    const MAX_TRANSACTION_AMOUNT = BigInt('10000000000'); // $100M in cents
    if (totalAmount > MAX_TRANSACTION_AMOUNT) {
        throw new ValidationError(
            `Transaction amount ${totalAmount} exceeds maximum allowed ${MAX_TRANSACTION_AMOUNT}`
        );
    }

    // Minimum transaction amount  
    const MIN_TRANSACTION_AMOUNT = BigInt('1'); // 1 cent minimum
    if (totalAmount < MIN_TRANSACTION_AMOUNT) {
        throw new ValidationError(
            `Transaction amount ${totalAmount} below minimum ${MIN_TRANSACTION_AMOUNT}`
        );
    }

    // Additional business rules based on transaction type
    switch (type) {
        case 'adjustment':
        case 'correction':
            // Require additional metadata for audit trail
            if (!metadata?.reason) {
                throw new ValidationError(`${type} transactions require a reason in metadata`);
            }
            if (!metadata?.authorizedBy) {
                throw new ValidationError(`${type} transactions require authorizedBy in metadata`);
            }
            break;
    }
}

/**
 * Get validation summary for a transaction
 */
export function getValidationSummary(params: LedgerPostParams): {
    isValid: boolean;
    errors: string[];
    warnings: string[];
} {
    const errors: string[] = [];
    const warnings: string[] = [];

    try {
        validateLedgerTransaction(params);

        // Additional checks that don't throw but add warnings
        if (!params.description) {
            warnings.push('Transaction description is recommended for audit trail');
        }

        if (!params.uniqueKey) {
            warnings.push('Unique key is recommended for idempotency');
        }

        return {
            isValid: true,
            errors,
            warnings
        };
    } catch (error) {
        if (error instanceof ValidationError) {
            errors.push((error as Record<string, string>).message);
        } else {
            errors.push('Unknown validation error');
        }

        return {
            isValid: false,
            errors,
            warnings
        };
    }
}