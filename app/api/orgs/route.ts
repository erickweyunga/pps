import { NextRequest, NextResponse } from 'next/server';
import { PrismaClient } from '@prisma/client';
import { validateApiKey } from '@/src/lib/auth/api-keys';
import { z } from 'zod';
import {
    ValidationError,
    createErrorResponse,
    getStatusCode,
} from '@/src/types/errors';

const prisma = new PrismaClient();

const createOrgSchema = z.object({
    name: z.string().min(1).max(100),
    slug: z.string().min(1).max(50).regex(/^[a-z0-9-]+$/),
    timezone: z.string().optional().default('UTC'),
    currency: z.string().length(3).optional().default('USD'),
    kycRequired: z.boolean().optional().default(true),
    metadata: z.record(z.any(), z.any()).optional().default({})
});

export async function POST(request: NextRequest) {
    try {
        const body = await request.json();
        const validatedData = createOrgSchema.parse(body);

        const existingOrg = await prisma.organization.findUnique({
            where: { slug: validatedData.slug }
        });

        if (existingOrg) {
            throw new ValidationError('Organization slug already exists', 'slug');
        }

        const organization = await prisma.organization.create({
            data: {
                name: validatedData.name,
                slug: validatedData.slug,
                timezone: validatedData.timezone,
                currency: validatedData.currency,
                kycRequired: validatedData.kycRequired,
                status: 'ACTIVE',
                metadata: validatedData.metadata
            }
        });

        await createSystemAccounts(organization.id);

        return NextResponse.json({
            organization: {
                id: organization.id,
                name: organization.name,
                slug: organization.slug,
                status: organization.status,
                timezone: organization.timezone,
                currency: organization.currency,
                kycRequired: organization.kycRequired,
                createdAt: organization.createdAt
            }
        }, { status: 201 });

    } catch (error) {
        console.error('Error creating organization:', error);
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

        const authResult = await validateApiKey(prisma, apiKey, ['admin']);

        const { searchParams } = new URL(request.url);
        const limit = parseInt(searchParams.get('limit') || '20');
        const offset = parseInt(searchParams.get('offset') || '0');
        const status = searchParams.get('status');

        const whereClause: any = {};
        if (status && ['ACTIVE', 'SUSPENDED', 'CLOSED'].includes(status)) {
            whereClause.status = status;
        }

        const [organizations, total] = await Promise.all([
            prisma.organization.findMany({
                where: whereClause,
                select: {
                    id: true,
                    name: true,
                    slug: true,
                    status: true,
                    timezone: true,
                    currency: true,
                    kycRequired: true,
                    createdAt: true,
                    updatedAt: true,
                    _count: {
                        select: {
                            customers: true,
                            wallets: true,
                            apiKeys: true
                        }
                    }
                },
                orderBy: { createdAt: 'desc' },
                take: Math.min(limit, 100),
                skip: offset
            }),
            prisma.organization.count({ where: whereClause })
        ]);

        return NextResponse.json({
            organizations,
            pagination: {
                total,
                limit,
                offset,
                hasMore: offset + limit < total
            }
        });

    } catch (error) {
        console.error('Error listing organizations:', error);
        const statusCode = getStatusCode(error as Error);
        const errorResponse = createErrorResponse(error as Error);
        return NextResponse.json(errorResponse, { status: statusCode });
    }
}

/**
 * Create system accounts for a new organization
 */
async function createSystemAccounts(orgId: string): Promise<void> {
    const currencies = ['TZS'];

    const systemAccountTemplates = [
        { code: '1010:SAF', name: 'Safeguarding Account', type: 'ASSET' as const },
        { code: '1020:FLOAT', name: 'Float Account', type: 'ASSET' as const },
        { code: '4000:FEES', name: 'Transaction Fees', type: 'INCOME' as const },
        { code: '5000:COSTS', name: 'Transaction Costs', type: 'EXPENSE' as const }
    ];

    const accounts = [];

    for (const currency of currencies) {
        for (const template of systemAccountTemplates) {
            accounts.push({
                orgId,
                code: `${template.code}:${currency}`,
                name: `${template.name} (${currency})`,
                type: template.type,
                currency,
                status: 'ACTIVE' as const,
                metadata: {
                    isSystemAccount: true,
                    template: template.code
                }
            });
        }
    }

    await prisma.ledgerAccount.createMany({
        data: accounts,
        skipDuplicates: true
    });
}