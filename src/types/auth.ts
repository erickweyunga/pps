/**
 * API Key validation result
 */
export interface ApiKeyValidationResult {
    valid: boolean;
    apiKeyId: string;
    orgId: string;
    organization: {
        id: string;
        name: string;
        slug: string;
        status: string;
        currency: string;
        timezone: string;
    };
    scope: string[];
    metadata: Record<string, any>;
}

/**
 * Parameters for creating a new API key
 */
export interface CreateApiKeyParams {
    orgId: string;
    name: string;
    scope?: string[];
    environment?: 'test' | 'live';
    expiresInDays?: number;
    ipAllowlist?: string[];
}

/**
 * Tenant context for requests
 */
export interface TenantContext {
    orgId: string;
    requestId: string;
    ipAddress: string;
    userAgent: string;
    timestamp: Date;
}

/**
 * Authentication context passed between middleware and API routes
 */
export interface AuthContext {
    apiKeyId: string;
    orgId: string;
    organizationName: string;
    scope: string[];
    metadata: Record<string, any>;
    requestId: string;
    ipAddress: string;
    userAgent: string;
}

/**
 * Session information for authenticated requests
 */
export interface SessionInfo {
    apiKeyId: string;
    orgId: string;
    scope: string[];
    createdAt: Date;
    expiresAt?: Date;
    lastUsedAt?: Date;
    ipAddress?: string;
    userAgent?: string;
}

/**
 * API key creation response
 */
export interface ApiKeyResponse {
    id: string;
    name: string;
    prefix: string;
    key: string; // Only returned during creation
    scope: string[];
    expiresAt?: Date;
    createdAt: Date;
}

/**
 * API key list item (without secret)
 */
export interface ApiKeyListItem {
    id: string;
    name: string;
    prefix: string;
    scope: string[];
    status: 'ACTIVE' | 'REVOKED' | 'EXPIRED';
    lastUsedAt?: Date;
    expiresAt?: Date;
    createdAt: Date;
}

/**
 * Role-based access control permissions
 */
export type Permission =
    | 'read:wallets'
    | 'write:wallets'
    | 'read:customers'
    | 'write:customers'
    | 'read:transactions'
    | 'write:transactions'
    | 'read:ledger'
    | 'write:ledger'
    | 'admin:system'
    | 'admin:organization';

/**
 * User role definitions
 */
export interface Role {
    id: string;
    name: string;
    description: string;
    permissions: Permission[];
    isSystemRole: boolean;
}

/**
 * Organization member with role
 */
export interface OrganizationMember {
    id: string;
    email: string;
    firstName?: string;
    lastName?: string;
    role: Role;
    status: 'ACTIVE' | 'INVITED' | 'SUSPENDED';
    invitedAt?: Date;
    joinedAt?: Date;
    lastActiveAt?: Date;
}

/**
 * Multi-tenant query filter
 */
export interface TenantFilter {
    orgId: string;
    [key: string]: any;
}

/**
 * Tenant-aware database operation context
 */
export interface TenantOperationContext {
    orgId: string;
    operationType: 'read' | 'write' | 'delete';
    resourceType: string;
    resourceId?: string;
    userId?: string;
    apiKeyId?: string;
    timestamp: Date;
}

/**
 * Organization settings and configuration
 */
export interface OrganizationSettings {
    general: {
        name: string;
        timezone: string;
        defaultCurrency: string;
        dateFormat: string;
        numberFormat: string;
    };
    payments: {
        enabledCurrencies: string[];
        feeStructure: Record<string, any>;
        limits: {
            dailyVolume?: bigint;
            monthlyVolume?: bigint;
            transactionLimit?: bigint;
        };
    };
    compliance: {
        kycRequired: boolean;
        sanctionsScreening: boolean;
        retentionPeriodDays: number;
        reportingCurrency: string;
    };
    api: {
        webhookRetries: number;
        rateLimits: Record<string, number>;
        ipWhitelist?: string[];
    };
    notifications: {
        email: {
            enabled: boolean;
            alerts: string[];
        };
        webhook: {
            enabled: boolean;
            events: string[];
        };
    };
}

/**
 * Authentication error types
 */
export class AuthenticationError extends Error {
    constructor(
        message: string,
        public readonly code: string = 'AUTHENTICATION_FAILED'
    ) {
        super(message);
        this.name = 'AuthenticationError';
    }
}

export class AuthorizationError extends Error {
    constructor(
        message: string,
        public readonly code: string = 'AUTHORIZATION_FAILED',
        public readonly requiredPermissions?: Permission[]
    ) {
        super(message);
        this.name = 'AuthorizationError';
    }
}

export class TenantError extends Error {
    constructor(
        message: string,
        public readonly code: string = 'TENANT_ACCESS_DENIED'
    ) {
        super(message);
        this.name = 'TenantError';
    }
}

/**
 * API key scopes
 */
export const API_KEY_SCOPES = {
    READ: 'read',
    WRITE: 'write',
    ADMIN: 'admin'
} as const;

export type ApiKeyScope = typeof API_KEY_SCOPES[keyof typeof API_KEY_SCOPES];

/**
 * Permission checking utilities
 */
export interface PermissionChecker {
    hasPermission(permission: Permission): boolean;
    hasAnyPermission(permissions: Permission[]): boolean;
    hasAllPermissions(permissions: Permission[]): boolean;
    canAccessResource(resourceType: string, action: 'read' | 'write' | 'delete'): boolean;
}

/**
 * Audit context for tracking changes
 */
export interface AuditContext {
    actor: string; // API key ID or user ID
    actorType: 'api_key' | 'user' | 'system';
    action: string;
    resourceType: string;
    resourceId?: string;
    orgId: string;
    ipAddress?: string;
    userAgent?: string;
    requestId?: string;
    timestamp: Date;
    metadata?: Record<string, any>;
}

/**
 * Rate limiting configuration
 */
export interface RateLimitConfig {
    windowMs: number;
    maxRequests: number;
    skipSuccessfulRequests?: boolean;
    skipFailedRequests?: boolean;
    keyGenerator?: (request: any) => string;
}

/**
 * Rate limit result
 */
export interface RateLimitResult {
    allowed: boolean;
    limit: number;
    current: number;
    remaining: number;
    resetTime: Date;
    retryAfter?: number;
}

/**
 * JWT token payload
 */
export interface JwtPayload {
    sub: string; // Subject (API key ID or user ID)
    org: string; // Organization ID
    scope: string[];
    iat: number; // Issued at
    exp: number; // Expires at
    aud: string; // Audience
    iss: string; // Issuer
}

/**
 * Organization invitation
 */
export interface OrganizationInvitation {
    id: string;
    orgId: string;
    email: string;
    role: string;
    invitedBy: string;
    invitedAt: Date;
    expiresAt: Date;
    acceptedAt?: Date;
    status: 'PENDING' | 'ACCEPTED' | 'EXPIRED' | 'REVOKED';
    token: string;
}

/**
 * Login attempt tracking
 */
export interface LoginAttempt {
    id: string;
    identifier: string; // Email or API key prefix
    ipAddress: string;
    userAgent: string;
    success: boolean;
    attemptedAt: Date;
    failureReason?: string;
}

/**
 * Security settings
 */
export interface SecuritySettings {
    passwordPolicy: {
        minLength: number;
        requireUppercase: boolean;
        requireLowercase: boolean;
        requireNumbers: boolean;
        requireSymbols: boolean;
        maxAge?: number; // Days before password expires
    };
    mfa: {
        required: boolean;
        allowedMethods: ('totp' | 'sms' | 'email')[];
    };
    session: {
        maxDurationMs: number;
        extendOnActivity: boolean;
        maxConcurrentSessions: number;
    };
    apiKeys: {
        maxPerOrganization: number;
        defaultExpiryDays: number;
        allowUnlimitedExpiry: boolean;
    };
}

/**
 * Two-factor authentication setup
 */
export interface MfaSetup {
    type: 'totp' | 'sms' | 'email';
    secret?: string; // For TOTP
    qrCode?: string; // For TOTP setup
    backupCodes: string[];
    verified: boolean;
    createdAt: Date;
}

/**
 * Tenant isolation middleware result
 */
export interface TenantIsolationResult {
    orgId: string;
    allowed: boolean;
    reason?: string;
}

/**
 * Cross-tenant operation request
 */
export interface CrossTenantOperation {
    sourceOrgId: string;
    targetOrgId: string;
    operation: string;
    data: Record<string, any>;
    requester: {
        type: 'api_key' | 'user' | 'system';
        id: string;
    };
    approvals?: {
        sourceOrg: boolean;
        targetOrg: boolean;
        system?: boolean;
    };
}