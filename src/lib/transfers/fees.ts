import { TenantPrismaClient } from '@/src/lib/auth/tenant';
import { TransferRequest } from '@/src/types/transfer';
import { DEFAULT_FEE_STRUCTURE, VOLUME_TIERS } from './constants';
import { FeeCalculation, FeeBreakdown, FeeType, FeeConfig, TransferType, FeeSchedule } from './types';

/**
 * Calculate fees for a transfer
 */
export async function calculateTransferFee(
    tenantDb: TenantPrismaClient,
    request: TransferRequest
): Promise<FeeCalculation> {
    const { amount, currency, fromWalletId, toWalletId } = request;

    // Get organization fee configuration
    const feeConfig = await getOrganizationFeeConfig(tenantDb);

    // Get wallet information to determine transfer type
    const [fromWallet, toWallet] = await Promise.all([
        tenantDb.wallet.findUnique({
            where: { id: fromWalletId },
            include: {
                customer: {
                    select: {
                        country: true,
                        kycLevel: true
                    }
                }
            }
        }),
        tenantDb.wallet.findUnique({
            where: { id: toWalletId },
            include: {
                customer: {
                    select: {
                        country: true,
                        kycLevel: true
                    }
                }
            }
        })
    ]);

    if (!fromWallet || !toWallet) {
        throw new Error('Wallet not found for fee calculation');
    }

    // Determine transfer characteristics
    const transferType = determineTransferType(fromWallet, toWallet);
    const senderVolume = await getSenderVolume(tenantDb, fromWalletId);

    // Calculate fee components
    const breakdown: FeeBreakdown[] = [];

    // 1. Base fee
    const baseFee = calculateBaseFee(currency, feeConfig);
    if (baseFee > BigInt(0)) {
        breakdown.push({
            type: FeeType.BASE_FEE,
            name: 'Base Fee',
            amount: baseFee,
            description: 'Fixed base transaction fee'
        });
    }

    // 2. Percentage fee based on amount and volume tier
    const percentageFee = calculatePercentageFee(amount, transferType, senderVolume, feeConfig);
    if (percentageFee.amount > BigInt(0)) {
        breakdown.push(percentageFee);
    }

    // 3. Cross-border fee
    if (transferType.isCrossBorder) {
        const crossBorderFee = calculateCrossBorderFee(amount, currency, feeConfig);
        if (crossBorderFee > BigInt(0)) {
            breakdown.push({
                type: FeeType.CROSS_BORDER,
                name: 'Cross-border Fee',
                amount: crossBorderFee,
                rate: feeConfig.crossBorderRate,
                description: 'Additional fee for international transfers'
            });
        }
    }

    // 4. Express processing fee (if requested)
    if (request.metadata?.priority === 'express') {
        const expressFee = calculateExpressFee(amount, currency, feeConfig);
        if (expressFee > BigInt(0)) {
            breakdown.push({
                type: FeeType.EXPRESS_PROCESSING,
                name: 'Express Processing',
                amount: expressFee,
                rate: feeConfig.expressRate,
                description: 'Priority processing fee'
            });
        }
    }

    // 5. Compliance fee for high-risk transactions
    const riskScore = calculateRiskScore(fromWallet, toWallet, amount);
    if (riskScore >= 70) {
        const complianceFee = calculateComplianceFee(amount, currency, feeConfig);
        if (complianceFee > BigInt(0)) {
            breakdown.push({
                type: FeeType.COMPLIANCE_FEE,
                name: 'Enhanced Due Diligence',
                amount: complianceFee,
                description: 'Additional compliance review fee'
            });
        }
    }

    // Calculate total fee
    const totalFee = breakdown.reduce((sum, fee) => sum + fee.amount, BigInt(0));

    // Apply minimum and maximum limits
    const { finalFee, adjustments } = applyFeeLimits(totalFee, currency, feeConfig);
    breakdown.push(...adjustments);

    // Calculate effective rate
    const effectiveRate = amount > BigInt(0) ? Number(finalFee) / Number(amount) : 0;

    return {
        totalFee: finalFee,
        breakdown,
        currency,
        effectiveRate
    };
}

/**
 * Get organization-specific fee configuration
 */
async function getOrganizationFeeConfig(tenantDb: TenantPrismaClient): Promise<FeeConfig> {
    const org = await tenantDb.organization.findFirst({
        select: {
            metadata: true
        }
    });

    const orgMetadata = org?.metadata as Record<string, any> || {};
    const customFees = orgMetadata.feeStructure || {};

    // Merge custom configuration with defaults
    return {
        baseFees: { ...DEFAULT_FEE_STRUCTURE.base, ...customFees.baseFees },
        domesticRate: customFees.domesticRate || DEFAULT_FEE_STRUCTURE.percentage.domestic,
        crossBorderRate: customFees.crossBorderRate || DEFAULT_FEE_STRUCTURE.percentage.crossBorder,
        expressRate: customFees.expressRate || DEFAULT_FEE_STRUCTURE.percentage.express,
        minimumFees: { ...DEFAULT_FEE_STRUCTURE.minimum, ...customFees.minimumFees },
        maximumFees: { ...DEFAULT_FEE_STRUCTURE.maximum, ...customFees.maximumFees },
        volumeTiers: customFees.volumeTiers || VOLUME_TIERS,
        complianceFeeRate: customFees.complianceFeeRate || 0.001 // 0.1%
    };
}

/**
 * Determine transfer type and characteristics
 */
function determineTransferType(fromWallet: any, toWallet: any): TransferType {
    const isSameCustomer = fromWallet.customerId === toWallet.customerId;
    const isSameCountry = fromWallet.customer.country === toWallet.customer.country;
    const isCrossBorder = !isSameCountry && !isSameCustomer;

    return {
        isSameCustomer,
        isCrossBorder,
        fromCountry: fromWallet.customer.country,
        toCountry: toWallet.customer.country,
        fromKycLevel: fromWallet.customer.kycLevel,
        toKycLevel: toWallet.customer.kycLevel
    };
}

/**
 * Get sender's transaction volume for tier calculation
 */
async function getSenderVolume(
    tenantDb: TenantPrismaClient,
    walletId: string
): Promise<bigint> {
    const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);

    const volumeResult = await tenantDb.ledgerEntry.aggregate({
        where: {
            account: {
                walletId: walletId
            },
            amount: { gt: 0 }, // Only outgoing transfers
            transaction: {
                type: 'transfer',
                createdAt: { gte: thirtyDaysAgo }
            }
        },
        _sum: {
            amount: true
        }
    });

    return volumeResult._sum.amount || BigInt(0);
}

/**
 * Calculate base fee
 */
function calculateBaseFee(currency: string, feeConfig: FeeConfig): bigint {
    return feeConfig.baseFees[currency as keyof typeof feeConfig.baseFees] || BigInt(0);
}

/**
 * Calculate percentage-based fee with volume tiers
 */
function calculatePercentageFee(
    amount: bigint,
    transferType: TransferType,
    senderVolume: bigint,
    feeConfig: FeeConfig
): FeeBreakdown {
    // Determine base rate
    const baseRate = transferType.isCrossBorder ? feeConfig.crossBorderRate : feeConfig.domesticRate;

    // Apply volume tier discount
    const tierRate = getVolumeTierRate(senderVolume, feeConfig.volumeTiers);
    const effectiveRate = Math.min(baseRate, tierRate);

    const feeAmount = BigInt(Math.floor(Number(amount) * effectiveRate));

    return {
        type: FeeType.PERCENTAGE_FEE,
        name: transferType.isCrossBorder ? 'Cross-border Fee' : 'Transfer Fee',
        amount: feeAmount,
        rate: effectiveRate,
        description: `${(effectiveRate * 100).toFixed(2)}% of transfer amount`
    };
}

/**
 * Get volume tier rate
 */
function getVolumeTierRate(volume: bigint, tiers: readonly { threshold: bigint; rate: number }[]): number {
    for (let i = tiers.length - 1; i >= 0; i--) {
        if (volume >= tiers[i].threshold) {
            return tiers[i].rate;
        }
    }
    return tiers[0].rate;
}

/**
 * Calculate cross-border fee
 */
function calculateCrossBorderFee(
    amount: bigint,
    currency: string,
    feeConfig: FeeConfig
): bigint {
    const additionalRate = 0.005; // Additional 0.5% for cross-border
    return BigInt(Math.floor(Number(amount) * additionalRate));
}

/**
 * Calculate express processing fee
 */
function calculateExpressFee(
    amount: bigint,
    currency: string,
    feeConfig: FeeConfig
): bigint {
    return BigInt(Math.floor(Number(amount) * feeConfig.expressRate));
}

/**
 * Calculate compliance fee for high-risk transactions
 */
function calculateComplianceFee(
    amount: bigint,
    currency: string,
    feeConfig: FeeConfig
): bigint {
    return BigInt(Math.floor(Number(amount) * feeConfig.complianceFeeRate));
}

/**
 * Calculate risk score for compliance purposes
 */
function calculateRiskScore(fromWallet: any, toWallet: any, amount: bigint): number {
    let score = 0;

    // Large amount risk
    if (amount >= BigInt(1000000)) score += 30; // $10,000+
    if (amount >= BigInt(10000000)) score += 20; // $100,000+

    // Cross-border risk
    if (fromWallet.customer.country !== toWallet.customer.country) {
        score += 25;
    }

    // Low KYC level risk
    if (fromWallet.customer.kycLevel < 2) score += 15;
    if (toWallet.customer.kycLevel < 1) score += 10;

    // High-risk countries (would be configurable)
    const highRiskCountries = ['AF', 'IR', 'KP', 'SY']; // Example list
    if (highRiskCountries.includes(fromWallet.customer.country)) score += 40;
    if (highRiskCountries.includes(toWallet.customer.country)) score += 30;

    return score;
}

/**
 * Apply minimum and maximum fee limits
 */
function applyFeeLimits(
    totalFee: bigint,
    currency: string,
    feeConfig: FeeConfig
): { finalFee: bigint; adjustments: FeeBreakdown[] } {
    const adjustments: FeeBreakdown[] = [];
    let finalFee = totalFee;

    const minFee = feeConfig.minimumFees[currency as keyof typeof feeConfig.minimumFees] || BigInt(0);
    const maxFee = feeConfig.maximumFees[currency as keyof typeof feeConfig.maximumFees] || BigInt(Number.MAX_SAFE_INTEGER);

    // Apply minimum fee
    if (finalFee < minFee) {
        const adjustment = minFee - finalFee;
        adjustments.push({
            type: FeeType.MINIMUM_FEE,
            name: 'Minimum Fee Adjustment',
            amount: adjustment,
            description: `Minimum fee of ${minFee} applied`
        });
        finalFee = minFee;
    }

    // Apply maximum fee cap
    if (finalFee > maxFee) {
        const adjustment = maxFee - finalFee;
        adjustments.push({
            type: FeeType.NETWORK_FEE,
            name: 'Maximum Fee Cap',
            amount: adjustment, // This will be negative
            description: `Fee capped at maximum of ${maxFee}`
        });
        finalFee = maxFee;
    }

    return { finalFee, adjustments };
}

/**
 * Calculate fee estimate without database queries (for quick quotes)
 */
export function calculateQuickFeeEstimate(
    amount: bigint,
    currency: string,
    isCrossBorder: boolean = false
): FeeCalculation {
    const baseFee = DEFAULT_FEE_STRUCTURE.base[currency as keyof typeof DEFAULT_FEE_STRUCTURE.base] || BigInt(0);
    const rate = isCrossBorder ?
        DEFAULT_FEE_STRUCTURE.percentage.crossBorder :
        DEFAULT_FEE_STRUCTURE.percentage.domestic;

    const percentageFee = BigInt(Math.floor(Number(amount) * rate));
    const totalFee = baseFee + percentageFee;

    const breakdown: FeeBreakdown[] = [
        {
            type: FeeType.BASE_FEE,
            name: 'Base Fee',
            amount: baseFee,
            description: 'Fixed base transaction fee'
        },
        {
            type: FeeType.PERCENTAGE_FEE,
            name: isCrossBorder ? 'Cross-border Fee' : 'Transfer Fee',
            amount: percentageFee,
            rate,
            description: `${(rate * 100).toFixed(2)}% of transfer amount`
        }
    ];

    const effectiveRate = Number(totalFee) / Number(amount);

    return {
        totalFee,
        breakdown,
        currency,
        effectiveRate
    };
}

/**
 * Get fee schedule for display to customers
 */
export async function getFeeSchedule(
    tenantDb: TenantPrismaClient,
    currency: string
): Promise<FeeSchedule> {
    const feeConfig = await getOrganizationFeeConfig(tenantDb);

    return {
        currency,
        baseFee: feeConfig.baseFees[currency as keyof typeof feeConfig.baseFees] || BigInt(0),
        domesticRate: feeConfig.domesticRate,
        crossBorderRate: feeConfig.crossBorderRate,
        minimumFee: feeConfig.minimumFees[currency as keyof typeof feeConfig.minimumFees] || BigInt(0),
        maximumFee: feeConfig.maximumFees[currency as keyof typeof feeConfig.maximumFees] || BigInt(0),
        volumeTiers: feeConfig.volumeTiers.map(tier => ({
            threshold: tier.threshold,
            rate: tier.rate,
            description: `Volume over ${tier.threshold}: ${(tier.rate * 100).toFixed(2)}%`
        }))
    };
}