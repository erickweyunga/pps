import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { validateApiKey } from '@/src/lib/auth/api-keys';
import { PrismaClient } from '@prisma/client';
import {
    AuthenticationError,
    RateLimitError,
    createErrorResponse,
    getStatusCode
} from '@/src/types/errors';

/**
 * Rate limiting configuration
 */
const RATE_LIMITS = {
    // Requests per minute by scope
    read: 100,
    write: 60,
    admin: 30,

    // Global rate limit (requests per minute)
    global: 1000,

    // Window size in milliseconds
    windowMs: 60 * 1000 // 1 minute
} as const;

/**
 * In-memory rate limiting store (in production, use Redis)
 */
interface RateLimitEntry {
    count: number;
    resetTime: number;
}

const rateLimitStore = new Map<string, RateLimitEntry>();

/**
 * Paths that don't require authentication
 */
const PUBLIC_PATHS = [
    '/api/health',
    '/api/system/status',
    '/api/system/version'
];

/**
 * Paths that require specific scopes
 */
const SCOPE_REQUIREMENTS: Record<string, string[]> = {
    // Read operations
    'GET:/api/wallets': ['read'],
    'GET:/api/customers': ['read'],
    'GET:/api/ledger': ['read'],
    'GET:/api/transfers': ['read'],

    // Write operations
    'POST:/api/ledger/post': ['write'],
    'POST:/api/transfers': ['write'],
    'POST:/api/wallets': ['write'],
    'POST:/api/customers': ['write'],

    // Admin operations
    'POST:/api/admin': ['admin'],
    'POST:/api/system': ['admin'],
    'DELETE:/api': ['admin']
};

/**
 * Main middleware function
 */
export async function middleware(request: NextRequest) {
    const startTime = Date.now();

    try {
        // 1. Add security headers
        const response = NextResponse.next();
        addSecurityHeaders(response);

        // 2. Add request ID for tracing
        const requestId = crypto.randomUUID();
        response.headers.set('x-request-id', requestId);

        // 3. Handle CORS for API routes
        if (request.nextUrl.pathname.startsWith('/api/')) {
            handleCors(request, response);

            // Handle preflight requests
            if (request.method === 'OPTIONS') {
                return new Response(null, { status: 200, headers: response.headers });
            }
        }

        // 4. Skip middleware for public paths
        if (isPublicPath(request.nextUrl.pathname)) {
            return response;
        }

        // 5. Only process API routes
        if (!request.nextUrl.pathname.startsWith('/api/')) {
            return response;
        }

        // 6. Extract and validate API key
        const authResult = await authenticateRequest(request);

        // 7. Check rate limits
        await checkRateLimit(request, authResult);

        // 8. Add authentication context to headers for API routes
        response.headers.set('x-org-id', authResult.orgId);
        response.headers.set('x-api-key-id', authResult.apiKeyId);
        response.headers.set('x-user-scopes', JSON.stringify(authResult.scope));

        // 9. Check scope requirements
        checkScopeRequirements(request, authResult.scope);

        // 10. Add performance timing
        const processingTime = Date.now() - startTime;
        response.headers.set('x-processing-time', processingTime.toString());

        return response;

    } catch (error) {
        console.error('Middleware error:', error);

        // Create error response
        const statusCode = getStatusCode(error as Error);
        const errorResponse = createErrorResponse(error as Error);

        return NextResponse.json(errorResponse, {
            status: statusCode,
            headers: {
                'content-type': 'application/json',
                'x-request-id': crypto.randomUUID(),
                'x-processing-time': (Date.now() - startTime).toString()
            }
        });
    }
}

/**
 * Add security headers to response
 */
function addSecurityHeaders(response: NextResponse): void {
    // Prevent clickjacking
    response.headers.set('X-Frame-Options', 'DENY');

    // Prevent MIME type sniffing
    response.headers.set('X-Content-Type-Options', 'nosniff');

    // Enable XSS protection
    response.headers.set('X-XSS-Protection', '1; mode=block');

    // Referrer policy
    response.headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');

    // Content Security Policy (strict for API)
    response.headers.set(
        'Content-Security-Policy',
        "default-src 'none'; frame-ancestors 'none';"
    );

    // Remove server information
    response.headers.delete('Server');
    response.headers.delete('X-Powered-By');

    // Cache control for API responses
    response.headers.set('Cache-Control', 'no-store, no-cache, must-revalidate, private');
    response.headers.set('Pragma', 'no-cache');
    response.headers.set('Expires', '0');
}

/**
 * Handle CORS for API routes
 */
function handleCors(request: NextRequest, response: NextResponse): void {
    const origin = request.headers.get('origin');

    // Configure allowed origins (should be environment-specific)
    const allowedOrigins = [
        'http://localhost:3001', // Development dashboard
        'https://dashboard.paymentcloud.com', // Production dashboard
        'https://admin.paymentcloud.com' // Admin interface
    ];

    if (origin && allowedOrigins.includes(origin)) {
        response.headers.set('Access-Control-Allow-Origin', origin);
    }

    response.headers.set('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
    response.headers.set('Access-Control-Allow-Headers',
        'Content-Type, Authorization, X-Requested-With, X-Request-ID, Idempotency-Key'
    );
    response.headers.set('Access-Control-Expose-Headers',
        'X-Request-ID, X-Processing-Time, X-Rate-Limit-Remaining'
    );
    response.headers.set('Access-Control-Allow-Credentials', 'true');
    response.headers.set('Access-Control-Max-Age', '86400'); // 24 hours
}

/**
 * Check if path is public (doesn't require authentication)
 */
function isPublicPath(pathname: string): boolean {
    return PUBLIC_PATHS.some(path => pathname === path || pathname.startsWith(path + '/'));
}

/**
 * Authenticate API request
 */
async function authenticateRequest(request: NextRequest) {
    // Extract API key from Authorization header
    const authHeader = request.headers.get('authorization');

    if (!authHeader) {
        throw new AuthenticationError('Authorization header is required');
    }

    // Support both "Bearer" and "ApiKey" schemes
    const apiKey = authHeader.startsWith('Bearer ')
        ? authHeader.slice(7)
        : authHeader.startsWith('ApiKey ')
            ? authHeader.slice(7)
            : authHeader;

    if (!apiKey) {
        throw new AuthenticationError('API key is required');
    }

    // Get client IP for validation
    const clientIp = getClientIp(request);

    // Determine required scope based on request
    const requiredScope = getRequiredScope(request);

    // Validate API key
    const prisma = new PrismaClient();
    try {
        const authResult = await validateApiKey(
            prisma,
            apiKey,
            requiredScope,
            clientIp
        );

        return authResult;
    } finally {
        await prisma.$disconnect();
    }
}

/**
 * Get client IP address
 */
function getClientIp(request: NextRequest): string {
    // Check various headers for the real IP
    const xForwardedFor = request.headers.get('x-forwarded-for');
    const xRealIp = request.headers.get('x-real-ip');
    const cfConnectingIp = request.headers.get('cf-connecting-ip'); // Cloudflare

    if (xForwardedFor) {
        return xForwardedFor.split(',')[0]?.trim() || 'unknown';
    }

    if (xRealIp) {
        return xRealIp;
    }

    if (cfConnectingIp) {
        return cfConnectingIp;
    }

    return 'unknown';
}

/**
 * Get required scope for request
 */
function getRequiredScope(request: NextRequest): string[] {
    const method = request.method;
    const pathname = request.nextUrl.pathname;

    // Check exact path match
    const exactKey = `${method}:${pathname}`;
    if (SCOPE_REQUIREMENTS[exactKey]) {
        return SCOPE_REQUIREMENTS[exactKey];
    }

    // Check pattern matches
    for (const [pattern, scopes] of Object.entries(SCOPE_REQUIREMENTS)) {
        const [patternMethod, patternPath] = pattern.split(':');

        if (method === patternMethod && pathname.startsWith(patternPath)) {
            return scopes;
        }
    }

    // Default scope based on HTTP method
    switch (method) {
        case 'GET':
        case 'HEAD':
            return ['read'];
        case 'POST':
        case 'PUT':
        case 'PATCH':
            return ['write'];
        case 'DELETE':
            return ['admin'];
        default:
            return ['read'];
    }
}

/**
 * Check scope requirements
 */
function checkScopeRequirements(request: NextRequest, userScopes: string[]): void {
    const requiredScopes = getRequiredScope(request);

    // Check if user has admin scope (grants access to everything)
    if (userScopes.includes('admin')) {
        return;
    }

    // Check if user has all required scopes
    const hasRequiredScopes = requiredScopes.every(scope => userScopes.includes(scope));

    if (!hasRequiredScopes) {
        throw new AuthenticationError(
            `Insufficient permissions. Required: ${requiredScopes.join(', ')}, Available: ${userScopes.join(', ')}`
        );
    }
}

/**
 * Check rate limits
 */
async function checkRateLimit(
    request: NextRequest,
    authResult: { orgId: string; scope: string[] }
): Promise<void> {
    const now = Date.now();
    const windowStart = now - RATE_LIMITS.windowMs;

    // Determine rate limit based on highest scope
    let limit: number = RATE_LIMITS.read;
    if (authResult.scope.includes('admin')) {
        limit = RATE_LIMITS.admin;
    } else if (authResult.scope.includes('write')) {
        limit = RATE_LIMITS.write;
    }

    // Create rate limit key (per organization + client IP)
    const clientIp = getClientIp(request);
    const rateLimitKey = `${authResult.orgId}:${clientIp}`;

    // Get or create rate limit entry
    let entry = rateLimitStore.get(rateLimitKey);

    if (!entry || entry.resetTime < windowStart) {
        // Create new entry or reset expired entry
        entry = {
            count: 1,
            resetTime: now + RATE_LIMITS.windowMs
        };
        rateLimitStore.set(rateLimitKey, entry);
    } else {
        // Increment existing entry
        entry.count++;

        if (entry.count > limit) {
            const retryAfter = Math.ceil((entry.resetTime - now) / 1000);
            throw new RateLimitError(limit, RATE_LIMITS.windowMs, retryAfter * 1000);
        }
    }

    // Clean up expired entries periodically
    if (Math.random() < 0.01) { // 1% chance
        cleanupExpiredRateLimits(windowStart);
    }
}

/**
 * Clean up expired rate limit entries
 */
function cleanupExpiredRateLimits(windowStart: number): void {
    for (const [key, entry] of rateLimitStore.entries()) {
        if (entry.resetTime < windowStart) {
            rateLimitStore.delete(key);
        }
    }
}

/**
 * Validate idempotency key format
 */
function validateIdempotencyKey(key: string): boolean {
    // Must be 1-255 characters, alphanumeric with hyphens and underscores
    return /^[a-zA-Z0-9_-]{1,255}$/.test(key);
}

/**
 * Enhanced middleware with request size limits
 */
function checkRequestSize(request: NextRequest): void {
    const contentLength = request.headers.get('content-length');

    if (contentLength) {
        const size = parseInt(contentLength, 10);
        const maxSize = 10 * 1024 * 1024; // 10MB limit

        if (size > maxSize) {
            throw new Error('Request entity too large');
        }
    }
}

/**
 * Validate request content type for POST/PUT/PATCH
 */
function validateContentType(request: NextRequest): void {
    const method = request.method;

    if (['POST', 'PUT', 'PATCH'].includes(method)) {
        const contentType = request.headers.get('content-type');

        if (!contentType || !contentType.includes('application/json')) {
            throw new Error('Content-Type must be application/json');
        }
    }
}

/**
 * Configure which paths the middleware should run on
 */
export const config = {
    matcher: [
        /*
         * Match all request paths except for the ones starting with:
         * - _next/static (static files)
         * - _next/image (image optimization files)
         * - favicon.ico (favicon file)
         * - public folder (public assets)
         */
        '/((?!_next/static|_next/image|favicon.ico|public).*)',
    ],
};

/**
 * Extended middleware function with additional security measures
 */
export async function extendedMiddleware(request: NextRequest) {
    // Add request size validation
    checkRequestSize(request);

    // Add content type validation
    validateContentType(request);

    // Validate idempotency key if present
    const idempotencyKey = request.headers.get('idempotency-key');
    if (idempotencyKey && !validateIdempotencyKey(idempotencyKey)) {
        throw new Error('Invalid idempotency key format');
    }

    // Call main middleware
    return await middleware(request);
}

/**
 * Metrics collection for monitoring
 */
export interface MiddlewareMetrics {
    totalRequests: number;
    authenticatedRequests: number;
    rateLimitHits: number;
    errorRate: number;
    averageResponseTime: number;
}

const metrics: MiddlewareMetrics = {
    totalRequests: 0,
    authenticatedRequests: 0,
    rateLimitHits: 0,
    errorRate: 0,
    averageResponseTime: 0
};

export function getMiddlewareMetrics(): MiddlewareMetrics {
    return { ...metrics };
}

export function resetMiddlewareMetrics(): void {
    metrics.totalRequests = 0;
    metrics.authenticatedRequests = 0;
    metrics.rateLimitHits = 0;
    metrics.errorRate = 0;
    metrics.averageResponseTime = 0;
}