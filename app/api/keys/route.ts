import { NextRequest, NextResponse } from 'next/server';
import { PrismaClient } from '@prisma/client';
import { validateApiKey, createApiKey, listApiKeys } from '@/src/lib/auth/api-keys';
import { z } from 'zod';
import {
    ValidationError,
    createErrorResponse,
    getStatusCode
} from '@/src/types/errors';

const prisma = new PrismaClient();

const createKeySchema = z.object({
    name: z.string().min(1).max(100),
    scope: z.array(z.enum(['read', 'write', 'admin'])).min(1),
    environment: z.enum(['test', 'live']).optional().default('test'),
    expiresInDays: z.number().min(1).max(365).optional(),
    ipAllowlist: z.array(z.string()).optional().default([])
});

export async function POST(request: NextRequest) {
    try {
        const authHeader = request.headers.get('authorization');
        if (!authHeader) {
            throw new ValidationError('Authorization header required');
        }

        const currentApiKey = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : authHeader;

        const authResult = await validateApiKey(prisma, currentApiKey, ['admin']);

        const body = await request.json();
        const validatedData = createKeySchema.parse(body);

        const newApiKey = await createApiKey(prisma, {
            orgId: authResult.orgId,
            name: validatedData.name,
            scope: validatedData.scope,
            environment: validatedData.environment,
            expiresInDays: validatedData.expiresInDays,
            ipAllowlist: validatedData.ipAllowlist
        });

        return NextResponse.json({
            apiKey: {
                id: newApiKey.id,
                name: validatedData.name,
                key: newApiKey.key,
                prefix: newApiKey.prefix,
                scope: validatedData.scope,
                environment: validatedData.environment,
                ipAllowlist: validatedData.ipAllowlist,
                createdAt: new Date().toISOString()
            },
            warning: 'This is the only time the full API key will be shown. Please store it securely.'
        }, { status: 201 });

    } catch (error) {
        console.error('Error creating API key:', error);
        const statusCode = getStatusCode(error as Error);
        const errorResponse = createErrorResponse(error as Error);
        return NextResponse.json(errorResponse, { status: statusCode });
    }
}

export async function GET(request: NextRequest) {
    try {
        const authHeader = request.headers.get('authorization');
        if (!authHeader) {
            throw new ValidationError('Authorization header required');
        }

        const apiKey = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : authHeader;

        const authResult = await validateApiKey(prisma, apiKey, ['read']);

        const { searchParams } = new URL(request.url);
        const includeInactive = searchParams.get('include_inactive') === 'true';

        const apiKeys = await listApiKeys(prisma, authResult.orgId);

        const filteredKeys = includeInactive
            ? apiKeys
            : apiKeys.filter(key => key.status === 'ACTIVE');

        const keysWithStats = await Promise.all(
            filteredKeys.map(async (key) => {
                const last30Days = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);

                const usageCount = await prisma.auditLog.count({
                    where: {
                        actor: key.id,
                        actorType: 'api_key',
                        createdAt: { gte: last30Days }
                    }
                });

                return {
                    ...key,
                    usage: {
                        last30Days: usageCount,
                        lastUsedAt: key.lastUsedAt
                    }
                };
            })
        );

        return NextResponse.json({
            apiKeys: keysWithStats,
            total: keysWithStats.length
        });

    } catch (error) {
        console.error('Error listing API keys:', error);
        const statusCode = getStatusCode(error as Error);
        const errorResponse = createErrorResponse(error as Error);
        return NextResponse.json(errorResponse, { status: statusCode });
    }
}