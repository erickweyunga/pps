import crypto from 'crypto';
import { PrismaClient } from '@prisma/client';
import { createTenantClient } from '@/src/lib/auth/tenant';
import { enqueueJob } from '@/src/lib/queue/client';
import type { WebhookEndpoint, WebhookAttempt } from '@/src/types/events';

/**
 * Webhook payload structure
 */
export interface WebhookPayload {
    id?: string;
    type: string;
    data: Record<string, any>;
    timestamp: string;
    version?: string;
}

/**
 * Webhook delivery configuration
 */
interface DeliveryConfig {
    timeoutMs: number;
    maxRetries: number;
    retryDelays: number[]; // Exponential backoff delays in ms
    userAgent: string;
}

/**
 * Default delivery configuration
 */
const DEFAULT_CONFIG: DeliveryConfig = {
    timeoutMs: 30000, // 30 seconds
    maxRetries: 5,
    retryDelays: [1000, 2000, 4000, 8000, 16000], // 1s, 2s, 4s, 8s, 16s
    userAgent: 'PaymentCloud-Webhooks/1.0'
};

/**
 * Webhook delivery result
 */
export interface DeliveryResult {
    success: boolean;
    httpStatus?: number;
    responseBody?: string;
    responseHeaders?: Record<string, string>;
    errorMessage?: string;
    durationMs: number;
    attemptNumber: number;
}

/**
 * Deliver a webhook to a specific endpoint
 */
export async function deliverWebhook(
    endpoint: WebhookEndpoint,
    payload: WebhookPayload,
    attemptNumber: number = 1
): Promise<DeliveryResult> {
    const startTime = Date.now();

    try {
        // Generate webhook signature
        const signature = generateWebhookSignature(payload, endpoint.secret);

        // Prepare headers
        const headers = {
            'Content-Type': 'application/json',
            'User-Agent': DEFAULT_CONFIG.userAgent,
            'X-Webhook-Signature': signature,
            'X-Webhook-Timestamp': payload.timestamp,
            'X-Webhook-Delivery-ID': crypto.randomUUID(),
            'X-Webhook-Attempt': attemptNumber.toString(),
            ...endpoint.headers // Custom headers from endpoint configuration
        };

        // Make HTTP request
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), DEFAULT_CONFIG.timeoutMs);

        const response = await fetch(endpoint.url, {
            method: 'POST',
            headers,
            body: JSON.stringify(payload),
            signal: controller.signal
        });

        clearTimeout(timeoutId);

        const responseBody = await response.text();
        const responseHeaders = Object.fromEntries(response.headers.entries());
        const durationMs = Date.now() - startTime;

        // Consider 2xx responses as successful
        const success = response.status >= 200 && response.status < 300;

        return {
            success,
            httpStatus: response.status,
            responseBody: responseBody.substring(0, 1000), // Limit response body size
            responseHeaders,
            durationMs,
            attemptNumber
        };

    } catch (error) {
        const durationMs = Date.now() - startTime;

        let errorMessage = 'Unknown error';
        if (error instanceof Error) {
            errorMessage = error.message;
        } else if (typeof error === 'string') {
            errorMessage = error;
        }

        return {
            success: false,
            errorMessage,
            durationMs,
            attemptNumber
        };
    }
}

/**
 * Generate HMAC-SHA256 signature for webhook payload
 */
export function generateWebhookSignature(
    payload: WebhookPayload,
    secret: string
): string {
    const timestamp = payload.timestamp;
    const body = JSON.stringify(payload);
    const signaturePayload = `${timestamp}.${body}`;

    const signature = crypto
        .createHmac('sha256', secret)
        .update(signaturePayload, 'utf8')
        .digest('hex');

    return `t=${timestamp},v1=${signature}`;
}

/**
 * Verify webhook signature (for testing or webhook endpoint implementation)
 */
export function verifyWebhookSignature(
    payload: string,
    signature: string,
    secret: string,
    toleranceMs: number = 300000 // 5 minutes
): boolean {
    try {
        // Parse signature header
        const sigElements = signature.split(',');
        const timestampElement = sigElements.find(el => el.startsWith('t='));
        const signatureElement = sigElements.find(el => el.startsWith('v1='));

        if (!timestampElement || !signatureElement) {
            return false;
        }

        const timestamp = timestampElement.split('=')[1];
        const expectedSignature = signatureElement.split('=')[1];

        // Check timestamp tolerance
        const webhookTimestamp = parseInt(timestamp) * 1000; // Convert to milliseconds
        const now = Date.now();

        if (Math.abs(now - webhookTimestamp) > toleranceMs) {
            return false;
        }

        // Verify signature
        const signaturePayload = `${timestamp}.${payload}`;
        const computedSignature = crypto
            .createHmac('sha256', secret)
            .update(signaturePayload, 'utf8')
            .digest('hex');

        // Use timing-safe comparison
        return crypto.timingSafeEqual(
            Buffer.from(expectedSignature, 'hex'),
            Buffer.from(computedSignature, 'hex')
        );

    } catch (error) {
        return false;
    }
}

/**
 * Process webhook delivery with retry logic
 */
export async function processWebhookDelivery(
    orgId: string,
    endpointId: string,
    eventType: string,
    eventData: Record<string, any>
): Promise<void> {
    const prisma = new PrismaClient();

    try {
        const tenantDb = createTenantClient(prisma, orgId);

        // Get webhook endpoint
        const endpoint = await prisma.webhookEndpoint.findUnique({
            where: { id: endpointId }
        });

        if (!endpoint || endpoint.status !== 'ACTIVE') {
            console.log(`Webhook endpoint ${endpointId} not found or not active`);
            return;
        }

        // Check if endpoint subscribes to this event type
        if (!endpoint.events.includes(eventType as any)) {
            console.log(`Endpoint ${endpointId} does not subscribe to event ${eventType}`);
            return;
        }

        // Create webhook payload
        const payload: WebhookPayload = {
            id: crypto.randomUUID(),
            type: eventType,
            data: eventData,
            timestamp: Math.floor(Date.now() / 1000).toString(),
            version: '1.0'
        };

        // Create initial attempt record
        const attempt = await prisma.webhookAttempt.create({
            data: {
                orgId,
                endpointId,
                eventType: eventType as any,
                eventData,
                attemptNumber: 1,
                status: 'PENDING',
                scheduledAt: new Date()
            }
        });

        // Attempt delivery
        await attemptWebhookDelivery(orgId, attempt.id, endpoint, payload);

    } finally {
        await prisma.$disconnect();
    }
}

/**
 * Attempt webhook delivery and handle retries
 */
async function attemptWebhookDelivery(
    orgId: string,
    attemptId: string,
    endpoint: WebhookEndpoint,
    payload: WebhookPayload
): Promise<void> {
    const prisma = new PrismaClient();

    try {
        // Get current attempt
        const attempt = await prisma.webhookAttempt.findUnique({
            where: { id: attemptId }
        });

        if (!attempt) {
            console.error(`Webhook attempt ${attemptId} not found`);
            return;
        }

        // Update attempt as started
        await prisma.webhookAttempt.update({
            where: { id: attemptId },
            data: {
                status: 'PENDING',
                attemptedAt: new Date()
            }
        });

        // Perform delivery
        const result = await deliverWebhook(endpoint, payload, attempt.attemptNumber);

        if (result.success) {
            // Mark as successful
            await prisma.webhookAttempt.update({
                where: { id: attemptId },
                data: {
                    status: 'SUCCEEDED',
                    httpStatus: result.httpStatus,
                    responseBody: result.responseBody,
                    succeededAt: new Date(),
                    durationMs: result.durationMs
                }
            });

            console.log(`Webhook delivered successfully to ${endpoint.url}`);

        } else {
            // Handle failure
            await handleWebhookFailure(orgId, attemptId, endpoint, payload, result);
        }

    } finally {
        await prisma.$disconnect();
    }
}

/**
 * Handle webhook delivery failure and schedule retries
 */
async function handleWebhookFailure(
    orgId: string,
    attemptId: string,
    endpoint: WebhookEndpoint,
    payload: WebhookPayload,
    result: DeliveryResult
): Promise<void> {
    const prisma = new PrismaClient();

    try {
        const attempt = await prisma.webhookAttempt.findUnique({
            where: { id: attemptId }
        });

        if (!attempt) {
            return;
        }

        const maxRetries = endpoint.retryPolicy?.maxAttempts || DEFAULT_CONFIG.maxRetries;

        // Update current attempt as failed
        await prisma.webhookAttempt.update({
            where: { id: attemptId },
            data: {
                status: 'FAILED',
                httpStatus: result.httpStatus,
                responseBody: result.responseBody,
                errorMessage: result.errorMessage,
                durationMs: result.durationMs
            }
        });

        // Check if we should retry
        if (attempt.attemptNumber < maxRetries) {
            await scheduleWebhookRetry(orgId, endpoint, payload, attempt.attemptNumber + 1);
        } else {
            // Mark as abandoned after max retries
            await prisma.webhookAttempt.update({
                where: { id: attemptId },
                data: { status: 'ABANDONED' }
            });

            console.error(
                `Webhook delivery to ${endpoint.url} abandoned after ${maxRetries} attempts`
            );

            // Optionally disable endpoint after multiple failures
            await checkEndpointHealth(endpoint.id);
        }

    } finally {
        await prisma.$disconnect();
    }
}

/**
 * Schedule webhook retry with exponential backoff
 */
async function scheduleWebhookRetry(
    orgId: string,
    endpoint: WebhookEndpoint,
    payload: WebhookPayload,
    attemptNumber: number
): Promise<void> {
    const prisma = new PrismaClient();

    try {
        // Calculate delay based on retry policy
        const retryPolicy = endpoint.retryPolicy;
        let delayMs: number;

        if (retryPolicy?.backoffType === 'EXPONENTIAL') {
            const baseDelay = retryPolicy.baseDelayMs || 1000;
            const maxDelay = retryPolicy.maxDelayMs || 30000;
            delayMs = Math.min(baseDelay * Math.pow(2, attemptNumber - 2), maxDelay);
        } else if (retryPolicy?.backoffType === 'LINEAR') {
            const baseDelay = retryPolicy.baseDelayMs || 1000;
            delayMs = baseDelay * attemptNumber;
        } else {
            // Fixed delay or default
            delayMs = retryPolicy?.baseDelayMs || DEFAULT_CONFIG.retryDelays[attemptNumber - 2] || 5000;
        }

        // Create new attempt record
        const scheduledAt = new Date(Date.now() + delayMs);

        const newAttempt = await prisma.webhookAttempt.create({
            data: {
                orgId,
                endpointId: endpoint.id,
                eventType: payload.type as any,
                eventData: payload.data,
                attemptNumber,
                status: 'PENDING',
                scheduledAt
            }
        });

        console.log(
            `Scheduled webhook retry ${attemptNumber} for ${endpoint.url} in ${delayMs}ms`
        );

    } finally {
        await prisma.$disconnect();
    }
}

/**
 * Check endpoint health and potentially disable problematic endpoints
 */
async function checkEndpointHealth(endpointId: string): Promise<void> {
    const prisma = new PrismaClient();

    try {
        // Get recent attempts (last 24 hours)
        const recentAttempts = await prisma.webhookAttempt.findMany({
            where: {
                endpointId,
                createdAt: {
                    gte: new Date(Date.now() - 24 * 60 * 60 * 1000)
                }
            },
            orderBy: { createdAt: 'desc' },
            take: 50
        });

        if (recentAttempts.length === 0) {
            return;
        }

        const failureRate = recentAttempts.filter((a: any) => a.status === 'FAILED').length / recentAttempts.length;
        const abandonedRate = recentAttempts.filter((a: any) => a.status === 'ABANDONED').length / recentAttempts.length;

        // Disable endpoint if failure rate is too high
        if (failureRate > 0.8 || abandonedRate > 0.5) {
            await prisma.webhookEndpoint.update({
                where: { id: endpointId },
                data: {
                    status: 'PAUSED',
                    metadata: {
                        autoPausedAt: new Date().toISOString(),
                        reason: `High failure rate: ${(failureRate * 100).toFixed(1)}%`,
                        recentAttempts: recentAttempts.length
                    }
                }
            });

            console.warn(`Webhook endpoint ${endpointId} auto-paused due to high failure rate`);
        }

    } finally {
        await prisma.$disconnect();
    }
}

/**
 * Get webhook delivery statistics for an endpoint
 */
export async function getWebhookStats(
    orgId: string,
    endpointId: string,
    periodHours: number = 24
): Promise<{
    attempts: number;
    successes: number;
    failures: number;
    abandoned: number;
    successRate: number;
    averageResponseTimeMs: number;
    lastDeliveryAt?: Date;
}> {
    const prisma = new PrismaClient();

    try {
        const tenantDb = createTenantClient(prisma, orgId);

        const periodStart = new Date(Date.now() - periodHours * 60 * 60 * 1000);

        const attempts = await prisma.webhookAttempt.findMany({
            where: {
                orgId,
                endpointId,
                createdAt: { gte: periodStart }
            }
        });

        const successes = attempts.filter((a: any) => a.status === 'SUCCEEDED');
        const failures = attempts.filter((a: any) => a.status === 'FAILED');
        const abandoned = attempts.filter((a: any) => a.status === 'ABANDONED');

        const successRate = attempts.length > 0 ? successes.length / attempts.length : 0;

        const completedAttempts = attempts.filter((a: any) => a.durationMs !== null);
        const averageResponseTimeMs = completedAttempts.length > 0
            ? completedAttempts.reduce((sum: any, a: any) => sum + (a.durationMs || 0), 0) / completedAttempts.length
            : 0;

        const lastDeliveryAt = successes.length > 0
            ? successes.sort((a: any, b: any) => b.succeededAt!.getTime() - a.succeededAt!.getTime())[0]?.succeededAt
            : undefined;

        return {
            attempts: attempts.length,
            successes: successes.length,
            failures: failures.length,
            abandoned: abandoned.length,
            successRate,
            averageResponseTimeMs,
            lastDeliveryAt
        };

    } finally {
        await prisma.$disconnect();
    }
}

/**
 * Retry failed webhook delivery manually
 */
export async function retryWebhookDelivery(
    orgId: string,
    attemptId: string
): Promise<boolean> {
    const prisma = new PrismaClient();

    try {
        const attempt = await prisma.webhookAttempt.findUnique({
            where: { id: attemptId },
            include: {
                endpoint: true
            }
        });

        if (!attempt || !attempt.endpoint) {
            return false;
        }

        if (attempt.endpoint.status !== 'ACTIVE') {
            return false;
        }

        // Create payload from stored data
        const payload: WebhookPayload = {
            id: crypto.randomUUID(),
            type: attempt.eventType,
            data: attempt.eventData as Record<string, any>,
            timestamp: Math.floor(Date.now() / 1000).toString(),
            version: '1.0'
        };

        // Create new attempt
        const newAttempt = await prisma.webhookAttempt.create({
            data: {
                orgId,
                endpointId: attempt.endpointId,
                eventType: attempt.eventType,
                eventData: attempt.eventData,
                attemptNumber: 1, // Reset attempt number for manual retry
                status: 'PENDING',
                scheduledAt: new Date()
            }
        });

        // Attempt delivery
        await attemptWebhookDelivery(orgId, newAttempt.id, attempt.endpoint, payload);

        return true;

    } finally {
        await prisma.$disconnect();
    }
}

/**
 * Test webhook endpoint connectivity
 */
export async function testWebhookEndpoint(
    endpoint: WebhookEndpoint
): Promise<DeliveryResult> {
    const testPayload: WebhookPayload = {
        id: crypto.randomUUID(),
        type: 'webhook.test',
        data: {
            message: 'This is a test webhook delivery',
            timestamp: new Date().toISOString()
        },
        timestamp: Math.floor(Date.now() / 1000).toString(),
        version: '1.0'
    };

    return await deliverWebhook(endpoint, testPayload, 1);
}

/**
 * Bulk retry failed webhooks for an endpoint
 */
export async function bulkRetryFailedWebhooks(
    orgId: string,
    endpointId: string,
    maxAge: number = 24 // Hours
): Promise<{
    scheduled: number;
    skipped: number;
}> {
    const prisma = new PrismaClient();

    try {
        const cutoffDate = new Date(Date.now() - maxAge * 60 * 60 * 1000);

        const failedAttempts = await prisma.webhookAttempt.findMany({
            where: {
                orgId,
                endpointId,
                status: 'FAILED',
                createdAt: { gte: cutoffDate }
            },
            include: {
                endpoint: true
            },
            orderBy: { createdAt: 'desc' },
            take: 100 // Limit to prevent overwhelming
        });

        let scheduled = 0;
        let skipped = 0;

        for (const attempt of failedAttempts) {
            if (attempt.endpoint && attempt.endpoint.status === 'ACTIVE') {
                const success = await retryWebhookDelivery(orgId, attempt.id);
                if (success) {
                    scheduled++;
                } else {
                    skipped++;
                }
            } else {
                skipped++;
            }

            // Small delay to prevent overwhelming
            await new Promise(resolve => setTimeout(resolve, 100));
        }

        return { scheduled, skipped };

    } finally {
        await prisma.$disconnect();
    }
}