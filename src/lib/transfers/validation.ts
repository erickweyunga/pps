import { TenantPrismaClient } from '@/src/lib/auth/tenant';
import { ValidationError, TransferError } from '@/src/types/errors';
import type { TransferRequest } from '@/src/types/transfer';

/**
 * Transfer limits and restrictions
 */
const TRANSFER_LIMITS = {
    // Minimum transfer amount (in minor units)
    MIN_AMOUNT: BigInt(100), // TZS 1.00 or equivalent

    // Maximum single transfer amount (in minor units)
    MAX_AMOUNT: BigInt(1000000000), // TZS 10M or equivalent

    // Maximum transfers per day
    MAX_TRANSFERS_PER_DAY: 100,

    // Maximum daily volume per wallet
    MAX_DAILY_VOLUME: BigInt(10000000), // TZS 100K or equivalent

    // Supported currencies
    SUPPORTED_CURRENCIES: ['USD', 'EUR', 'GBP', 'TZS', 'KES', 'UGX'],

    // KYC level requirements
    KYC_LIMITS: {
        0: { maxAmount: BigInt(10000), maxDaily: BigInt(50000) },      // TZS 100 single, TZS 500 daily
        1: { maxAmount: BigInt(100000), maxDaily: BigInt(500000) },    // TZS 1K single, TZS 5K daily
        2: { maxAmount: BigInt(1000000), maxDaily: BigInt(5000000) },  // TZS 10K single, TZS 50K daily
        3: { maxAmount: BigInt(10000000), maxDaily: BigInt(50000000) } // TZS 100K single, TZS 500K daily
    }
} as const;

/**
 * Validate a transfer request against all business rules
 */
export async function validateTransferRequest(
    tenantDb: TenantPrismaClient,
    request: TransferRequest
): Promise<void> {
    // 1. Basic field validation
    validateBasicFields(request);

    // 2. Validate wallets exist and are active
    await validateWallets(tenantDb, request);

    // 3. Validate business rules
    await validateBusinessRules(tenantDb, request);

    // 4. Validate KYC requirements
    await validateKycRequirements(tenantDb, request);

    // 5. Validate velocity limits
    await validateVelocityLimits(tenantDb, request);
}

/**
 * Validate basic field requirements
 */
function validateBasicFields(request: TransferRequest): void {
    const { fromWalletId, toWalletId, amount, currency, description } = request;

    // Required fields
    if (!fromWalletId || typeof fromWalletId !== 'string') {
        throw new ValidationError('From wallet ID is required');
    }

    if (!toWalletId || typeof toWalletId !== 'string') {
        throw new ValidationError('To wallet ID is required');
    }

    if (!currency || typeof currency !== 'string') {
        throw new ValidationError('Currency is required');
    }

    // Self-transfer check
    if (fromWalletId === toWalletId) {
        throw new ValidationError('Cannot transfer to the same wallet');
    }

    // Amount validation
    if (!amount || amount <= BigInt(0)) {
        throw new ValidationError('Transfer amount must be positive');
    }

    if (amount < TRANSFER_LIMITS.MIN_AMOUNT) {
        throw new ValidationError(
            `Transfer amount ${amount} below minimum ${TRANSFER_LIMITS.MIN_AMOUNT}`
        );
    }

    if (amount > TRANSFER_LIMITS.MAX_AMOUNT) {
        throw new ValidationError(
            `Transfer amount ${amount} exceeds maximum ${TRANSFER_LIMITS.MAX_AMOUNT}`
        );
    }

    if (!TRANSFER_LIMITS.SUPPORTED_CURRENCIES.includes(currency as typeof TRANSFER_LIMITS.SUPPORTED_CURRENCIES[number])) {
        throw new ValidationError(
            `Unsupported currency: ${currency}. Supported: ${TRANSFER_LIMITS.SUPPORTED_CURRENCIES.join(', ')}`
        );
    }

    // Description validation
    if (description && typeof description !== 'string') {
        throw new ValidationError('Description must be a string');
    }

    if (description && description.length > 500) {
        throw new ValidationError('Description must be 500 characters or less');
    }

    // Idempotency key validation
    if (request.idempotencyKey) {
        if (typeof request.idempotencyKey !== 'string') {
            throw new ValidationError('Idempotency key must be a string');
        }

        if (request.idempotencyKey.length > 255) {
            throw new ValidationError('Idempotency key must be 255 characters or less');
        }

        if (!/^[a-zA-Z0-9_-]+$/.test(request.idempotencyKey)) {
            throw new ValidationError(
                'Idempotency key can only contain alphanumeric characters, hyphens, and underscores'
            );
        }
    }
}

/**
 * Validate that wallets exist, are active, and belong to organization
 */
async function validateWallets(
    tenantDb: TenantPrismaClient,
    request: TransferRequest
): Promise<void> {
    const { fromWalletId, toWalletId, currency } = request;

    // Get both wallets
    const [fromWallet, toWallet] = await Promise.all([
        tenantDb.wallet.findUnique({
            where: { id: fromWalletId },
            include: {
                customer: {
                    select: {
                        id: true,
                        status: true,
                        kycLevel: true,
                        kycStatus: true
                    }
                }
            }
        }),
        tenantDb.wallet.findUnique({
            where: { id: toWalletId },
            include: {
                customer: {
                    select: {
                        id: true,
                        status: true,
                        kycLevel: true,
                        kycStatus: true
                    }
                }
            }
        })
    ]);

    // Check wallet existence
    if (!fromWallet) {
        throw new ValidationError(`From wallet not found: ${fromWalletId}`);
    }

    if (!toWallet) {
        throw new ValidationError(`To wallet not found: ${toWalletId}`);
    }

    // Check wallet status
    if (fromWallet.status !== 'ACTIVE') {
        throw new TransferError(`From wallet is not active: ${fromWallet.status}`);
    }

    if (toWallet.status !== 'ACTIVE') {
        throw new TransferError(`To wallet is not active: ${toWallet.status}`);
    }

    // Check customer status
    if (fromWallet.customer.status !== 'ACTIVE') {
        throw new TransferError(`From wallet customer is not active: ${fromWallet.customer.status}`);
    }

    if (toWallet.customer.status !== 'ACTIVE') {
        throw new TransferError(`To wallet customer is not active: ${toWallet.customer.status}`);
    }

    // Check currency match
    if (fromWallet.currency !== currency) {
        throw new ValidationError(
            `From wallet currency ${fromWallet.currency} does not match transfer currency ${currency}`
        );
    }

    if (toWallet.currency !== currency) {
        throw new ValidationError(
            `To wallet currency ${toWallet.currency} does not match transfer currency ${currency}`
        );
    }

    const now = new Date();
    const suspensionCheck = await tenantDb.hold.findMany({
        where: {
            walletId: fromWalletId,
            status: 'ACTIVE',
            reason: { in: ['compliance_review', 'fraud_investigation', 'account_suspension'] },
            OR: [
                { expiresAt: null },
                { expiresAt: { gt: now } }
            ]
        }
    });

    if (suspensionCheck) {
        throw new TransferError(`From wallet is suspended due to: ${suspensionCheck.reason}`);
    }
}

/**
 * Validate business rules and organizational policies
 */
async function validateBusinessRules(
    tenantDb: TenantPrismaClient,
    request: TransferRequest
): Promise<void> {
    // Get organization settings
    const org = await tenantDb.organization.findFirst({
        select: {
            id: true,
            status: true,
            metadata: true
        }
    });

    if (!org) {
        throw new ValidationError('Organization not found');
    }

    if (org.status !== 'ACTIVE') {
        throw new TransferError('Organization is not active');
    }

    // Check organization-specific limits
    const orgMetadata = org.metadata as Record<string, any>;
    const orgLimits = orgMetadata?.transferLimits;

    if (orgLimits?.maxAmount && request.amount > BigInt(orgLimits.maxAmount)) {
        throw new ValidationError(
            `Transfer amount exceeds organization limit: ${orgLimits.maxAmount}`
        );
    }

    if (orgLimits?.minAmount && request.amount < BigInt(orgLimits.minAmount)) {
        throw new ValidationError(
            `Transfer amount below organization minimum: ${orgLimits.minAmount}`
        );
    }

    // Check if transfers are enabled
    if (orgMetadata?.transfersEnabled === false) {
        throw new TransferError('Transfers are currently disabled for this organization');
    }

    // Check maintenance mode
    if (orgMetadata?.maintenanceMode === true) {
        throw new TransferError('System is in maintenance mode. Transfers are temporarily disabled');
    }
}

/**
 * Validate KYC requirements for the transfer amount
 */
async function validateKycRequirements(
    tenantDb: TenantPrismaClient,
    request: TransferRequest
): Promise<void> {
    const { fromWalletId, amount } = request;

    // Get sender's KYC information
    const fromWallet = await tenantDb.wallet.findUnique({
        where: { id: fromWalletId },
        include: {
            customer: {
                select: {
                    kycLevel: true,
                    kycStatus: true
                }
            }
        }
    });

    if (!fromWallet) {
        throw new ValidationError('From wallet not found');
    }

    const { kycLevel, kycStatus } = fromWallet.customer;

    // Check if KYC is approved
    if (kycStatus !== 'APPROVED') {
        throw new TransferError(`KYC not approved for sender. Status: ${kycStatus}`);
    }

    // Get KYC limits for the current level
    const kycLimits = TRANSFER_LIMITS.KYC_LIMITS[kycLevel as keyof typeof TRANSFER_LIMITS.KYC_LIMITS];

    if (!kycLimits) {
        throw new ValidationError(`Invalid KYC level: ${kycLevel}`);
    }

    // Check single transaction limit
    if (amount > kycLimits.maxAmount) {
        throw new TransferError(
            `Transfer amount ${amount} exceeds KYC level ${kycLevel} limit: ${kycLimits.maxAmount}`
        );
    }

    // Check daily limit
    const todayStart = new Date();
    todayStart.setHours(0, 0, 0, 0);

    const dailyVolume = await getDailyTransferVolume(tenantDb, fromWalletId, todayStart);

    if (dailyVolume + amount > kycLimits.maxDaily) {
        throw new TransferError(
            `Daily transfer limit exceeded. Current: ${dailyVolume}, Limit: ${kycLimits.maxDaily}`
        );
    }
}

/**
 * Validate velocity limits (anti-fraud measures)
 */
async function validateVelocityLimits(
    tenantDb: TenantPrismaClient,
    request: TransferRequest
): Promise<void> {
    const { fromWalletId } = request;
    const now = new Date();

    // Check transfers in the last hour
    const hourAgo = new Date(now.getTime() - 60 * 60 * 1000);
    const hourlyTransfers = await tenantDb.ledgerTransaction.count({
        where: {
            type: 'transfer',
            createdAt: { gte: hourAgo },
            metadata: {
                path: ['fromWalletId'],
                equals: fromWalletId
            }
        }
    });

    if (hourlyTransfers >= 20) {
        throw new TransferError('Hourly transfer limit exceeded (20 transfers per hour)');
    }

    // Check transfers in the last day
    const dayAgo = new Date(now.getTime() - 24 * 60 * 60 * 1000);
    const dailyTransfers = await tenantDb.ledgerTransaction.count({
        where: {
            type: 'transfer',
            createdAt: { gte: dayAgo },
            metadata: {
                path: ['fromWalletId'],
                equals: fromWalletId
            }
        }
    });

    if (dailyTransfers >= TRANSFER_LIMITS.MAX_TRANSFERS_PER_DAY) {
        throw new TransferError(
            `Daily transfer count limit exceeded (${TRANSFER_LIMITS.MAX_TRANSFERS_PER_DAY} transfers per day)`
        );
    }

    // Check for rapid successive transfers (potential fraud)
    const lastMinute = new Date(now.getTime() - 60 * 1000);
    const recentTransfers = await tenantDb.ledgerTransaction.count({
        where: {
            type: 'transfer',
            createdAt: { gte: lastMinute },
            metadata: {
                path: ['fromWalletId'],
                equals: fromWalletId
            }
        }
    });

    if (recentTransfers >= 5) {
        throw new TransferError('Too many transfers in rapid succession. Please wait before trying again');
    }
}

/**
 * Validate transfer to specific recipient (relationship checks)
 */
export async function validateRecipient(
    tenantDb: TenantPrismaClient,
    fromWalletId: string,
    toWalletId: string
): Promise<void> {
    // Get customer information for both wallets
    const [fromWallet, toWallet] = await Promise.all([
        tenantDb.wallet.findUnique({
            where: { id: fromWalletId },
            include: {
                customer: {
                    select: {
                        id: true,
                        email: true,
                        phone: true
                    }
                }
            }
        }),
        tenantDb.wallet.findUnique({
            where: { id: toWalletId },
            include: {
                customer: {
                    select: {
                        id: true,
                        email: true,
                        phone: true
                    }
                }
            }
        })
    ]);

    if (!fromWallet || !toWallet) {
        throw new ValidationError('Wallet not found');
    }

    // Check for same customer (different currency wallets)
    if (fromWallet.customerId === toWallet.customerId) {
        // Allow transfers between same customer's wallets (currency conversion)
        return;
    }

    // Check for blocked recipients (would be implemented based on business rules)
    // This could include sanctions lists, internal blocklists, etc.

    // For now, allow all transfers between different customers
}

/**
 * Get daily transfer volume for a wallet
 */
async function getDailyTransferVolume(
    tenantDb: TenantPrismaClient,
    walletId: string,
    dayStart: Date
): Promise<bigint> {
    // Get all outgoing transfers for the day
    const dailyTransfers = await tenantDb.ledgerTransaction.findMany({
        where: {
            type: 'transfer',
            createdAt: { gte: dayStart },
            metadata: {
                path: ['fromWalletId'],
                equals: walletId
            }
        },
        include: {
            entries: {
                where: {
                    amount: { gt: 0 } // Only debit entries (outgoing amounts)
                }
            }
        }
    });

    return dailyTransfers.reduce((total: any, tx: { entries: any[]; }) => {
        const debitEntry = tx.entries.find(e => e.amount > 0);
        return total + (debitEntry?.amount || BigInt(0));
    }, BigInt(0));
}

/**
 * Validate transfer limits for a specific time period
 */
export async function validatePeriodLimits(
    tenantDb: TenantPrismaClient,
    walletId: string,
    amount: bigint,
    periodHours: number = 24
): Promise<{
    allowed: boolean;
    currentVolume: bigint;
    limit: bigint;
    remaining: bigint;
}> {
    const periodStart = new Date(Date.now() - periodHours * 60 * 60 * 1000);
    const currentVolume = await getDailyTransferVolume(tenantDb, walletId, periodStart);

    // Get wallet's daily limit
    const wallet = await tenantDb.wallet.findUnique({
        where: { id: walletId },
        select: { dailyLimit: true }
    });

    const limit = wallet?.dailyLimit || TRANSFER_LIMITS.MAX_DAILY_VOLUME;
    const remaining = limit - currentVolume;
    const allowed = amount <= remaining;

    return {
        allowed,
        currentVolume,
        limit,
        remaining
    };
}

/**
 * Check if a transfer would trigger additional compliance reviews
 */
export async function checkComplianceFlags(
    tenantDb: TenantPrismaClient,
    request: TransferRequest
): Promise<{
    requiresReview: boolean;
    flags: string[];
    riskScore: number;
}> {
    const flags: string[] = [];
    let riskScore = 0;

    // Large amount flag
    if (request.amount >= BigInt(1000000)) { // TZS 10,000+
        flags.push('large_amount');
        riskScore += 30;
    }

    // High velocity flag
    const recentVolume = await getDailyTransferVolume(
        tenantDb,
        request.fromWalletId,
        new Date(Date.now() - 24 * 60 * 60 * 1000)
    );

    if (recentVolume >= BigInt(500000)) { // TZS 5,000+ daily volume
        flags.push('high_velocity');
        riskScore += 20;
    }

    const requiresReview = riskScore >= 50 || flags.includes('large_amount');

    return {
        requiresReview,
        flags,
        riskScore
    };
}