import { NextRequest, NextResponse } from 'next/server';
import { PrismaClient } from '@prisma/client';
import { validateApiKey, revokeApiKey, rotateApiKey } from '@/src/lib/auth/api-keys';
import { z } from 'zod';
import {
    ValidationError,
    NotFoundError,
    createErrorResponse,
    getStatusCode
} from '@/src/types/errors';

const prisma = new PrismaClient();

const updateKeySchema = z.object({
    name: z.string().min(1).max(100).optional(),
    ipAllowlist: z.array(z.string()).optional()
});

interface RouteParams {
    params: { keyId: string };
}

export async function GET(
    request: NextRequest,
    { params }: RouteParams
) {
    try {
        const { keyId } = params;

        const authHeader = request.headers.get('authorization');
        if (!authHeader) {
            throw new ValidationError('Authorization header required');
        }

        const currentApiKey = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : authHeader;

        const authResult = await validateApiKey(prisma, currentApiKey, ['read']);

        const apiKey = await prisma.apiKey.findFirst({
            where: {
                id: keyId,
                orgId: authResult.orgId
            },
            select: {
                id: true,
                name: true,
                prefix: true,
                scope: true,
                status: true,
                ipAllowlist: true,
                lastUsedAt: true,
                expiresAt: true,
                createdAt: true,
                updatedAt: true,
                metadata: true
            }
        });

        if (!apiKey) {
            throw new NotFoundError('API Key', keyId);
        }

        const last30Days = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
        const last7Days = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);

        const [usage30Days, usage7Days, totalUsage] = await Promise.all([
            prisma.auditLog.count({
                where: {
                    actor: keyId,
                    actorType: 'api_key',
                    createdAt: { gte: last30Days }
                }
            }),
            prisma.auditLog.count({
                where: {
                    actor: keyId,
                    actorType: 'api_key',
                    createdAt: { gte: last7Days }
                }
            }),
            prisma.auditLog.count({
                where: {
                    actor: keyId,
                    actorType: 'api_key'
                }
            })
        ]);

        const recentActivity = await prisma.auditLog.findMany({
            where: {
                actor: keyId,
                actorType: 'api_key'
            },
            select: {
                action: true,
                resourceType: true,
                ipAddress: true,
                createdAt: true
            },
            orderBy: { createdAt: 'desc' },
            take: 10
        });

        return NextResponse.json({
            apiKey: {
                ...apiKey,
                usage: {
                    total: totalUsage,
                    last30Days: usage30Days,
                    last7Days: usage7Days
                },
                recentActivity
            }
        });

    } catch (error) {
        console.error('Error getting API key:', error);
        const statusCode = getStatusCode(error as Error);
        const errorResponse = createErrorResponse(error as Error);
        return NextResponse.json(errorResponse, { status: statusCode });
    }
}

export async function PATCH(
    request: NextRequest,
    { params }: RouteParams
) {
    try {
        const { keyId } = params;

        const authHeader = request.headers.get('authorization');
        if (!authHeader) {
            throw new ValidationError('Authorization header required');
        }

        const currentApiKey = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : authHeader;

        const authResult = await validateApiKey(prisma, currentApiKey, ['admin']);

        const body = await request.json();
        const validatedData = updateKeySchema.parse(body);

        const existingKey = await prisma.apiKey.findFirst({
            where: {
                id: keyId,
                orgId: authResult.orgId
            }
        });

        if (!existingKey) {
            throw new NotFoundError('API Key', keyId);
        }

        const updatedKey = await prisma.apiKey.update({
            where: { id: keyId },
            data: {
                ...(validatedData.name && { name: validatedData.name }),
                ...(validatedData.ipAllowlist !== undefined && { ipAllowlist: validatedData.ipAllowlist }),
                updatedAt: new Date()
            },
            select: {
                id: true,
                name: true,
                prefix: true,
                scope: true,
                status: true,
                ipAllowlist: true,
                updatedAt: true
            }
        });

        return NextResponse.json({
            apiKey: updatedKey
        });

    } catch (error) {
        console.error('Error updating API key:', error);
        const statusCode = getStatusCode(error as Error);
        const errorResponse = createErrorResponse(error as Error);
        return NextResponse.json(errorResponse, { status: statusCode });
    }
}

export async function DELETE(
    request: NextRequest,
    { params }: RouteParams
) {
    try {
        const { keyId } = params;

        const authHeader = request.headers.get('authorization');
        if (!authHeader) {
            throw new ValidationError('Authorization header required');
        }

        const currentApiKey = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : authHeader;

        const authResult = await validateApiKey(prisma, currentApiKey, ['admin']);

        const currentKeyRecord = await prisma.apiKey.findFirst({
            where: {
                keyHash: await import('argon2').then(argon2 => argon2.hash(currentApiKey))
            }
        });

        if (currentKeyRecord?.id === keyId) {
            throw new ValidationError('Cannot revoke the API key currently being used');
        }

        await revokeApiKey(prisma, authResult.orgId, keyId);

        return NextResponse.json({
            message: 'API key revoked successfully',
            apiKeyId: keyId
        });

    } catch (error) {
        console.error('Error revoking API key:', error);
        const statusCode = getStatusCode(error as Error);
        const errorResponse = createErrorResponse(error as Error);
        return NextResponse.json(errorResponse, { status: statusCode });
    }
}