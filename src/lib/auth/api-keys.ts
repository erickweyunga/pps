import * as argon2 from 'argon2';
import { PrismaClient } from '@prisma/client';
import { AuthenticationError, AuthorizationError } from '@/src/types/auth';
import type { ApiKeyValidationResult, CreateApiKeyParams } from '@/src/types/auth';

/**
 * API Key configuration
 */
const API_KEY_CONFIG = {
    // Key format: sk_{env}_{random}_8chars
    prefixLength: 8,
    secretLength: 32,
    defaultExpiryDays: 365,

    hashOptions: {
        type: argon2.argon2id,
        memoryCost: 65536, // 64 MB
        timeCost: 3,       // 3 iterations
        parallelism: 4,    // 4 threads
    }
};

/**
 * Generate a new API key
 */
export function generateApiKey(environment: 'test' | 'live' = 'test'): {
    key: string;
    prefix: string;
} {
    const randomBytes = crypto.getRandomValues(new Uint8Array(API_KEY_CONFIG.secretLength));
    const secret = Array.from(randomBytes, byte =>
        byte.toString(16).padStart(2, '0')
    ).join('');

    const prefix = `sk_${environment}_${secret.substring(0, API_KEY_CONFIG.prefixLength)}`;

    const key = `sk_${environment}_${secret}`;

    return { key, prefix };
}

/**
 * Hash an API key for secure storage
 */
export async function hashApiKey(key: string): Promise<string> {
    try {
        return await argon2.hash(key, API_KEY_CONFIG.hashOptions);
    } catch (error) {
        throw new AuthenticationError(`Failed to hash API key: ${error}`);
    }
}

/**
 * Verify an API key against its hash
 */
export async function verifyApiKey(key: string, hash: string): Promise<boolean> {
    try {
        return await argon2.verify(hash, key);
    } catch (error) {
        return false;
    }
}

/**
 * Create a new API key in the database
 */
export async function createApiKey(
    prisma: PrismaClient,
    params: CreateApiKeyParams
): Promise<{ id: string; prefix: string; key: string }> {
    const { orgId, name, scope, expiresInDays, ipAllowlist } = params;

    const { key, prefix } = generateApiKey(params.environment);

    const keyHash = await hashApiKey(key);

    const expiresAt = expiresInDays ? new Date(
        Date.now() + (expiresInDays * 24 * 60 * 60 * 1000)
    ) : new Date(
        Date.now() + (API_KEY_CONFIG.defaultExpiryDays * 24 * 60 * 60 * 1000)
    );

    try {
        const apiKey = await prisma.apiKey.create({
            data: {
                orgId,
                name,
                keyHash,
                prefix,
                scope: scope || ['read'],
                ipAllowlist: ipAllowlist || [],
                expiresAt,
                status: 'ACTIVE',
                metadata: {
                    createdBy: 'system',
                    environment: params.environment || 'test'
                }
            }
        });

        return {
            id: apiKey.id,
            prefix: apiKey.prefix,
            key
        };
    } catch (error) {
        throw new AuthenticationError(`Failed to create API key: ${error}`);
    }
}

/**
 * Validate an API key and return organization context
 */
export async function validateApiKey(
    prisma: PrismaClient,
    key: string,
    requiredScope?: string[],
    clientIp?: string
): Promise<ApiKeyValidationResult> {
    if (!key) {
        throw new AuthenticationError('API key is required');
    }

    const keyParts = key.split('_');
    if (keyParts.length < 3 || !key.startsWith('sk_')) {
        throw new AuthenticationError('Invalid API key format');
    }

    const prefix = `${keyParts[0]}_${keyParts[1]}_${keyParts[2]}`;

    try {
        const apiKeyRecord = await prisma.apiKey.findFirst({
            where: {
                prefix,
                status: 'ACTIVE'
            },
            include: {
                organization: {
                    select: {
                        id: true,
                        name: true,
                        slug: true,
                        status: true,
                        currency: true,
                        timezone: true
                    }
                }
            }
        });

        if (!apiKeyRecord) {
            throw new AuthenticationError('Invalid API key');
        }

        if (apiKeyRecord.organization.status !== 'ACTIVE') {
            throw new AuthenticationError('Organization is not active');
        }

        if (apiKeyRecord.expiresAt && apiKeyRecord.expiresAt < new Date()) {
            throw new AuthenticationError('API key has expired');
        }

        const isValid = await verifyApiKey(key, apiKeyRecord.keyHash);
        if (!isValid) {
            throw new AuthenticationError('Invalid API key');
        }

        if (clientIp && apiKeyRecord.ipAllowlist.length > 0) {
            const isIpAllowed: boolean = apiKeyRecord.ipAllowlist.some((allowedIp: string): boolean => {
                // Support CIDR notation or exact match
                if (allowedIp.includes('/')) {
                    // TODO: Implement CIDR checking
                    return false;
                }
                return allowedIp === clientIp;
            });

            if (!isIpAllowed) {
                throw new AuthorizationError('IP address not allowed');
            }
        }

        if (requiredScope && requiredScope.length > 0) {
            const hasRequiredScope = requiredScope.every(scope =>
                apiKeyRecord.scope.includes(scope)
            );

            if (!hasRequiredScope) {
                throw new AuthorizationError('Insufficient permissions');
            }
        }

        prisma.apiKey.update({
            where: { id: apiKeyRecord.id },
            data: { lastUsedAt: new Date() }
        }).catch(() => { });

        return {
            valid: true,
            apiKeyId: apiKeyRecord.id,
            orgId: apiKeyRecord.orgId,
            organization: apiKeyRecord.organization,
            scope: apiKeyRecord.scope,
            metadata: apiKeyRecord.metadata as Record<string, any>
        };

    } catch (error) {
        if (error instanceof AuthenticationError || error instanceof AuthorizationError) {
            throw error;
        }

        throw new AuthenticationError('Authentication failed');
    }
}

/**
 * Revoke an API key
 */
export async function revokeApiKey(
    prisma: PrismaClient,
    orgId: string,
    keyId: string
): Promise<void> {
    try {
        await prisma.apiKey.update({
            where: {
                id: keyId,
                orgId
            },
            data: {
                status: 'REVOKED',
                updatedAt: new Date()
            }
        });
    } catch (error) {
        throw new AuthenticationError(`Failed to revoke API key: ${error}`);
    }
}

/**
 * List API keys for an organization
 */
export async function listApiKeys(
    prisma: PrismaClient,
    orgId: string
): Promise<Array<{
    id: string;
    name: string;
    prefix: string;
    scope: string[];
    status: string;
    lastUsedAt: Date | null;
    expiresAt: Date | null;
    createdAt: Date;
}>> {
    try {
        const apiKeys = await prisma.apiKey.findMany({
            where: { orgId },
            select: {
                id: true,
                name: true,
                prefix: true,
                scope: true,
                status: true,
                lastUsedAt: true,
                expiresAt: true,
                createdAt: true
            },
            orderBy: { createdAt: 'desc' }
        });

        return apiKeys;
    } catch (error) {
        throw new AuthenticationError(`Failed to list API keys: ${error}`);
    }
}

/**
 * Rotate an API key (create new one, revoke old one)
 */
export async function rotateApiKey(
    prisma: PrismaClient,
    orgId: string,
    keyId: string,
    newKeyParams?: Partial<CreateApiKeyParams>
): Promise<{ id: string; prefix: string; key: string }> {
    try {
        const currentKey = await prisma.apiKey.findFirst({
            where: { id: keyId, orgId }
        });

        if (!currentKey) {
            throw new AuthenticationError('API key not found');
        }

        return await prisma.$transaction(async (tx: { apiKey: { update: (arg0: { where: { id: string; }; data: { status: string; metadata: { rotatedAt: string; rotatedToKeyId: string; }; }; }) => any; }; }) => {
            const newKey = await createApiKey(tx as PrismaClient, {
                orgId,
                name: newKeyParams?.name || `${currentKey.name} (Rotated)`,
                scope: newKeyParams?.scope || currentKey.scope,
                environment: newKeyParams?.environment || 'test',
                expiresInDays: newKeyParams?.expiresInDays,
                ipAllowlist: newKeyParams?.ipAllowlist || currentKey.ipAllowlist
            });

            await tx.apiKey.update({
                where: { id: keyId },
                data: {
                    status: "REVOKED",
                    metadata: {
                        ...(currentKey.metadata as Record<string, any>),
                        rotatedAt: new Date().toISOString(),
                        rotatedToKeyId: newKey.id,
                    },
                },
            });

            return newKey;
        });
    } catch (error) {
        if (error instanceof AuthenticationError) {
            throw error;
        }
        throw new AuthenticationError(`Failed to rotate API key: ${error}`);
    }
}

/**
 * Check if an API key has a specific scope
 */
export function hasScope(apiKeyScope: string[], requiredScope: string): boolean {
    if (apiKeyScope.includes('admin')) {
        return true;
    }

    return apiKeyScope.includes(requiredScope);
}

/**
 * Get API key rate limit information
 */
export async function getApiKeyRateLimit(
    prisma: PrismaClient,
    apiKeyId: string
): Promise<{
    limit: number;
    windowMs: number;
    current: number;
}> {
    return {
        limit: 100,
        windowMs: 60000, // 1 minute
        current: 0
    };
}