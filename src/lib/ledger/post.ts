import { TenantPrismaClient } from '@/src/lib/auth/tenant';
import { validateLedgerTransaction, validateLedgerEntry } from './validation';
import { emitEvent } from '@/src/lib/events/emitter';
import { LedgerError, ValidationError } from '@/src/types/errors';
import type {
    LedgerPostParams,
    LedgerEntry,
    LedgerTransaction,
    PostResult
} from '@/src/types/ledger';

/**
 * Post a balanced transaction to the ledger with full validation
 * This is the core function that ensures double-entry integrity
 */
export async function postLedgerTransaction(
    tenantDb: TenantPrismaClient,
    params: LedgerPostParams
): Promise<PostResult> {
    const { type, description, entries, uniqueKey, metadata, referenceType, referenceId } = params;

    // 1. Validate the transaction structure
    validateLedgerTransaction(params);

    // 2. Validate each entry and ensure balance
    validateEntriesBalance(entries);

    // 3. Check for existing transaction (idempotency)
    if (uniqueKey) {
        const existing = await checkIdempotency(tenantDb, uniqueKey);
        if (existing) {
            return {
                transaction: existing.transaction,
                entries: existing.entries,
                isIdempotent: true
            };
        }
    }

    // 4. Validate all accounts exist and belong to organization
    await validateAccountsExist(tenantDb, entries);

    // 5. Post the transaction atomically
    try {
        const result = await tenantDb.$transaction(async (tx) => {
            // Create the transaction record
            const transaction = await tx.ledgerTransaction.create({
                data: {
                    type,
                    description: description || `${type} transaction`,
                    uniqueKey,
                    status: 'POSTED',
                    referenceType,
                    referenceId,
                    metadata: metadata || {}
                }
            });

            // Create all ledger entries
            const entryData = entries.map(entry => ({
                transactionId: transaction.id,
                accountId: entry.accountId,
                amount: entry.amount,
                description: entry.description || description
            }));

            await tx.ledgerEntry.createMany({
                data: entryData
            });

            // Fetch the created entries for the response
            const createdEntries = await tx.ledgerEntry.findMany({
                where: { transactionId: transaction.id },
                include: {
                    account: {
                        select: {
                            code: true,
                            name: true,
                            type: true,
                            currency: true
                        }
                    }
                }
            });

            return {
                transaction,
                entries: createdEntries
            };
        });

        // 6. Emit domain event (after successful commit)
        await emitEvent('ledger.transaction.posted', {
            orgId: tenantDb.getOrgId(),
            transactionId: result.transaction.id,
            type: result.transaction.type,
            amount: entries.reduce((sum, entry) => sum + Math.abs(Number(entry.amount)), 0),
            currency: await inferTransactionCurrency(tenantDb, entries),
            timestamp: result.transaction.createdAt,
            metadata: result.transaction.metadata
        });

        return {
            transaction: result.transaction,
            entries: result.entries,
            isIdempotent: false
        };

    } catch (error) {
        throw new LedgerError(`Failed to post transaction: ${error}`);
    }
}

/**
 * Validate that all entries balance to zero (double-entry rule)
 */
function validateEntriesBalance(entries: LedgerEntry[]): void {
    if (entries.length < 2) {
        throw new ValidationError('Transaction must have at least 2 entries');
    }

    const totalAmount = entries.reduce((sum, entry) => {
        validateLedgerEntry(entry);
        return sum + BigInt(entry.amount);
    }, 0n);

    if (totalAmount !== 0n) {
        throw new ValidationError(`Transaction is not balanced. Total: ${totalAmount} (must be 0)`);
    }
}

/**
 * Check if transaction already exists (idempotency protection)
 */
async function checkIdempotency(
    tenantDb: TenantPrismaClient,
    uniqueKey: string
): Promise<{ transaction: LedgerTransaction; entries: any[] } | null> {
    const existing = await tenantDb.ledgerTransaction.findUnique({
        where: {
            orgId_uniqueKey: {
                orgId: tenantDb.getOrgId(),
                uniqueKey
            }
        },
        include: {
            entries: {
                include: {
                    account: {
                        select: {
                            code: true,
                            name: true,
                            type: true,
                            currency: true
                        }
                    }
                }
            }
        }
    });

    if (existing) {
        return {
            transaction: existing,
            entries: existing.entries
        };
    }

    return null;
}

/**
 * Validate that all referenced accounts exist and belong to the organization
 */
async function validateAccountsExist(
    tenantDb: TenantPrismaClient,
    entries: LedgerEntry[]
): Promise<void> {
    const accountIds = entries.map(entry => entry.accountId);

    const accounts = await tenantDb.ledgerAccount.findMany({
        where: {
            id: { in: accountIds },
            status: 'ACTIVE'
        },
        select: { id: true, code: true, status: true }
    });

    if (accounts.length !== accountIds.length) {
        const foundIds = accounts.map(acc => acc.id);
        const missingIds = accountIds.filter(id => !foundIds.includes(id));
        throw new ValidationError(`Account(s) not found or inactive: ${missingIds.join(', ')}`);
    }
}

/**
 * Infer the primary currency of a transaction from its accounts
 */
async function inferTransactionCurrency(
    tenantDb: TenantPrismaClient,
    entries: LedgerEntry[]
): Promise<string> {
    const accountIds = entries.map(entry => entry.accountId);

    const accounts = await tenantDb.ledgerAccount.findMany({
        where: { id: { in: accountIds } },
        select: { currency: true }
    });

    const currencies = [...new Set(accounts.map(acc => acc.currency))];

    // Return the first currency if multiple currencies involved
    return currencies[0] || 'USD';
}

/**
 * Get account by code (helper for posting transactions)
 */
export async function getAccountByCode(
    tenantDb: TenantPrismaClient,
    accountCode: string
): Promise<{ id: string; code: string; name: string; type: string; currency: string } | null> {
    return await tenantDb.ledgerAccount.findUnique({
        where: {
            orgId_code: {
                orgId: tenantDb.getOrgId(),
                code: accountCode
            }
        },
        select: {
            id: true,
            code: true,
            name: true,
            type: true,
            currency: true
        }
    });
}

/**
 * Helper function to create entries by account codes instead of IDs
 */
export async function postTransactionByAccountCodes(
    tenantDb: TenantPrismaClient,
    params: Omit<LedgerPostParams, 'entries'> & {
        entries: Array<{
            accountCode: string;
            amount: bigint;
            description?: string;
        }>;
    }
): Promise<PostResult> {
    // Resolve account codes to account IDs
    const entriesWithIds = await Promise.all(
        params.entries.map(async (entry) => {
            const account = await getAccountByCode(tenantDb, entry.accountCode);
            if (!account) {
                throw new ValidationError(`Account not found: ${entry.accountCode}`);
            }

            return {
                accountId: account.id,
                amount: entry.amount,
                description: entry.description
            };
        })
    );

    return await postLedgerTransaction(tenantDb, {
        ...params,
        entries: entriesWithIds
    });
}

/**
 * Reverse a transaction (create offsetting entries)
 */
export async function reverseTransaction(
    tenantDb: TenantPrismaClient,
    transactionId: string,
    reason?: string
): Promise<PostResult> {
    // Get the original transaction and its entries
    const originalTransaction = await tenantDb.ledgerTransaction.findUnique({
        where: { id: transactionId },
        include: {
            entries: {
                include: {
                    account: true
                }
            }
        }
    });

    if (!originalTransaction) {
        throw new LedgerError(`Transaction not found: ${transactionId}`);
    }

    if (originalTransaction.status === 'REVERSED') {
        throw new LedgerError('Transaction is already reversed');
    }

    // Create reversing entries (flip the signs)
    const reversingEntries = originalTransaction.entries.map(entry => ({
        accountId: entry.accountId,
        amount: -entry.amount, // Flip the sign
        description: `Reversal of ${entry.description || 'entry'}`
    }));

    // Post the reversal transaction
    const reversalResult = await postLedgerTransaction(tenantDb, {
        type: 'reversal',
        description: reason || `Reversal of transaction ${transactionId}`,
        entries: reversingEntries,
        uniqueKey: `reversal_${transactionId}_${Date.now()}`,
        referenceType: 'reversal',
        referenceId: transactionId,
        metadata: {
            originalTransactionId: transactionId,
            reversalReason: reason
        }
    });

    // Mark original transaction as reversed
    await tenantDb.ledgerTransaction.update({
        where: { id: transactionId },
        data: {
            status: 'REVERSED',
            metadata: {
                ...originalTransaction.metadata as Record<string, any>,
                reversedAt: new Date().toISOString(),
                reversalTransactionId: reversalResult.transaction.id
            }
        }
    });

    return reversalResult;
}

/**
 * Get transaction history for debugging/audit
 */
export async function getTransactionHistory(
    tenantDb: TenantPrismaClient,
    transactionId: string
): Promise<{
    transaction: LedgerTransaction;
    entries: any[];
    reversals?: any[];
}> {
    const transaction = await tenantDb.ledgerTransaction.findUnique({
        where: { id: transactionId },
        include: {
            entries: {
                include: {
                    account: {
                        select: {
                            code: true,
                            name: true,
                            type: true,
                            currency: true
                        }
                    }
                }
            }
        }
    });

    if (!transaction) {
        throw new LedgerError(`Transaction not found: ${transactionId}`);
    }

    // Find any reversals
    const reversals = await tenantDb.ledgerTransaction.findMany({
        where: {
            referenceType: 'reversal',
            referenceId: transactionId
        },
        include: {
            entries: {
                include: {
                    account: {
                        select: {
                            code: true,
                            name: true,
                            type: true,
                            currency: true
                        }
                    }
                }
            }
        }
    });

    return {
        transaction,
        entries: transaction.entries,
        reversals: reversals.length > 0 ? reversals : undefined
    };
}