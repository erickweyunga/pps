/**
 * Default fee structure
 */
export const DEFAULT_FEE_STRUCTURE = {
    // Base fees in minor units
    base: {
        TZS: BigInt(500), // 500 TZS
    },

    // Percentage fees (as decimal)
    percentage: {
        domestic: 0.015, // 1.5%
        crossBorder: 0.025, // 2.5%
        express: 0.005 // Additional 0.5% for express
    },

    // Minimum fees in minor units
    minimum: {
        TZS: BigInt(200), // 200 TZS
    },

    // Maximum fees in minor units
    maximum: {
        TZS: BigInt(200000), // 200,000 TZS
    }
} as const;

/**
 * Volume-based fee tiers
 */
export const VOLUME_TIERS = [
    { threshold: BigInt(0), rate: 0.025 },        // 0-100K TZS: 2.5%
    { threshold: BigInt(100000), rate: 0.020 },   // 100K-1M TZS: 2.0%
    { threshold: BigInt(1000000), rate: 0.015 },  // 1M-10M TZS: 1.5%
    { threshold: BigInt(10000000), rate: 0.010 }  // 10M+ TZS: 1.0%
] as const;