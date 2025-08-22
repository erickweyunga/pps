import { NextRequest, NextResponse } from 'next/server';
import { PrismaClient } from '@prisma/client';
import { validateApiKey } from '@/src/lib/auth/api-keys';
import { z } from 'zod';
import {
    ValidationError,
    NotFoundError,
    createErrorResponse,
    getStatusCode
} from '@/src/types/errors';

const prisma = new PrismaClient();

const updateOrgSchema = z.object({
    name: z.string().min(1).max(100).optional(),
    timezone: z.string().optional(),
    currency: z.string().length(3).optional(),
    kycRequired: z.boolean().optional(),
    maxDailyVolume: z.string().transform(val => val ? BigInt(val) : undefined).optional(),
    metadata: z.record(z.any(), z.any()).optional()
});

interface RouteParams {
    params: { orgId: string };
}

export async function GET(
    request: NextRequest,
    { params }: RouteParams
) {
    try {
        const { orgId } = params;

        const authHeader = request.headers.get('authorization');
        if (!authHeader) {
            throw new ValidationError('Authorization header required');
        }

        const apiKey = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : authHeader;

        const authResult = await validateApiKey(prisma, apiKey, ['read']);

        if (authResult.orgId !== orgId && !authResult.scope.includes('admin')) {
            throw new ValidationError('Access denied to this organization');
        }

        const organization = await prisma.organization.findUnique({
            where: { id: orgId },
            include: {
                _count: {
                    select: {
                        customers: true,
                        wallets: true,
                        apiKeys: { where: { status: 'ACTIVE' } },
                        ledgerTransactions: true
                    }
                }
            }
        });

        if (!organization) {
            throw new NotFoundError('Organization', orgId);
        }

        const last30Days = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);

        const [recentTransactions, totalVolume] = await Promise.all([
            prisma.ledgerTransaction.count({
                where: {
                    orgId,
                    createdAt: { gte: last30Days }
                }
            }),
            prisma.ledgerEntry.aggregate({
                where: {
                    orgId,
                    createdAt: { gte: last30Days },
                    amount: { gt: 0 }
                },
                _sum: { amount: true }
            })
        ]);

        return NextResponse.json({
            organization: {
                id: organization.id,
                name: organization.name,
                slug: organization.slug,
                status: organization.status,
                timezone: organization.timezone,
                currency: organization.currency,
                kycRequired: organization.kycRequired,
                maxDailyVolume: organization.maxDailyVolume?.toString(),
                metadata: organization.metadata,
                createdAt: organization.createdAt,
                updatedAt: organization.updatedAt,
                stats: {
                    customers: organization._count.customers,
                    wallets: organization._count.wallets,
                    activeApiKeys: organization._count.apiKeys,
                    totalTransactions: organization._count.ledgerTransactions,
                    recentTransactions,
                    monthlyVolume: totalVolume._sum.amount?.toString() || '0'
                }
            }
        });

    } catch (error) {
        console.error('Error getting organization:', error);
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
        const { orgId } = params;

        const authHeader = request.headers.get('authorization');
        if (!authHeader) {
            throw new ValidationError('Authorization header required');
        }

        const apiKey = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : authHeader;

        const authResult = await validateApiKey(prisma, apiKey, ['admin']);

        if (authResult.orgId !== orgId && !authResult.scope.includes('admin')) {
            throw new ValidationError('Access denied to this organization');
        }

        const body = await request.json();
        const validatedData = updateOrgSchema.parse(body);

        const existingOrg = await prisma.organization.findUnique({
            where: { id: orgId }
        });

        if (!existingOrg) {
            throw new NotFoundError('Organization', orgId);
        }

        const updatedOrg = await prisma.organization.update({
            where: { id: orgId },
            data: {
                ...(validatedData.name && { name: validatedData.name }),
                ...(validatedData.timezone && { timezone: validatedData.timezone }),
                ...(validatedData.currency && { currency: validatedData.currency }),
                ...(validatedData.kycRequired !== undefined && { kycRequired: validatedData.kycRequired }),
                ...(validatedData.maxDailyVolume !== undefined && { maxDailyVolume: validatedData.maxDailyVolume }),
                ...(validatedData.metadata && {
                    metadata: {
                        ...existingOrg.metadata as Record<string, any>,
                        ...validatedData.metadata
                    }
                }),
                updatedAt: new Date()
            }
        });

        return NextResponse.json({
            organization: {
                id: updatedOrg.id,
                name: updatedOrg.name,
                slug: updatedOrg.slug,
                status: updatedOrg.status,
                timezone: updatedOrg.timezone,
                currency: updatedOrg.currency,
                kycRequired: updatedOrg.kycRequired,
                maxDailyVolume: updatedOrg.maxDailyVolume?.toString(),
                metadata: updatedOrg.metadata,
                updatedAt: updatedOrg.updatedAt
            }
        });

    } catch (error) {
        console.error('Error updating organization:', error);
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
        const { orgId } = params;

        const authHeader = request.headers.get('authorization');
        if (!authHeader) {
            throw new ValidationError('Authorization header required');
        }

        const apiKey = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : authHeader;

        const authResult = await validateApiKey(prisma, apiKey, ['admin']);

        if (!authResult.scope.includes('admin')) {
            throw new ValidationError('Admin access required to delete organizations');
        }

        const existingOrg = await prisma.organization.findUnique({
            where: { id: orgId },
            include: {
                _count: {
                    select: {
                        customers: true,
                        wallets: true,
                        ledgerTransactions: true
                    }
                }
            }
        });

        if (!existingOrg) {
            throw new NotFoundError('Organization', orgId);
        }

        if (existingOrg._count.customers > 0 ||
            existingOrg._count.wallets > 0 ||
            existingOrg._count.ledgerTransactions > 0) {
            throw new ValidationError(
                'Cannot delete organization with existing customers, wallets, or transactions. ' +
                'Please migrate or remove all data first.'
            );
        }

        const deletedOrg = await prisma.organization.update({
            where: { id: orgId },
            data: {
                status: 'CLOSED',
                metadata: {
                    ...existingOrg.metadata as Record<string, any>,
                    deletedAt: new Date().toISOString(),
                    deletedBy: authResult.apiKeyId
                }
            }
        });

        return NextResponse.json({
            message: 'Organization deleted successfully',
            organization: {
                id: deletedOrg.id,
                status: deletedOrg.status
            }
        });

    } catch (error) {
        console.error('Error deleting organization:', error);
        const statusCode = getStatusCode(error as Error);
        const errorResponse = createErrorResponse(error as Error);
        return NextResponse.json(errorResponse, { status: statusCode });
    }
}