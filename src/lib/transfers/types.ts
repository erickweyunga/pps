/**
 * Fee calculation result
 */
export interface FeeCalculation {
    totalFee: bigint;
    breakdown: FeeBreakdown[];
    currency: string;
    effectiveRate: number; // Percentage as decimal (0.025 = 2.5%)
}

/**
 * Individual fee component
 */
export interface FeeBreakdown {
    type: FeeType;
    name: string;
    amount: bigint;
    rate?: number; // Percentage rate if applicable
    description: string;
}

/**
 * Fee types
 */
export enum FeeType {
    BASE_FEE = 'base_fee',
    PERCENTAGE_FEE = 'percentage_fee',
    CURRENCY_CONVERSION = 'currency_conversion',
    CROSS_BORDER = 'cross_border',
    EXPRESS_PROCESSING = 'express_processing',
    COMPLIANCE_FEE = 'compliance_fee',
    NETWORK_FEE = 'network_fee',
    MINIMUM_FEE = 'minimum_fee'
}

export interface FeeConfig {
    baseFees: Record<string, bigint>;
    domesticRate: number;
    crossBorderRate: number;
    expressRate: number;
    minimumFees: Record<string, bigint>;
    maximumFees: Record<string, bigint>;
    volumeTiers: readonly { threshold: bigint; rate: number }[];
    complianceFeeRate: number;
}

export interface TransferType {
    isSameCustomer: boolean;
    isCrossBorder: boolean;
    fromCountry: string;
    toCountry: string;
    fromKycLevel: number;
    toKycLevel: number;
}

export interface FeeSchedule {
    currency: string;
    baseFee: bigint;
    domesticRate: number;
    crossBorderRate: number;
    minimumFee: bigint;
    maximumFee: bigint;
    volumeTiers: Array<{
        threshold: bigint;
        rate: number;
        description: string;
    }>;
}