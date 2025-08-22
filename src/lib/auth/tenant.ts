import { PrismaClient } from '@prisma/client';
import { TenantContext, TenantError } from '@/src/types/auth';

/**
 * Tenant-aware Prisma client that automatically filters queries by orgId
 */
export class TenantPrismaClient {
    private prisma: PrismaClient;
    private orgId: string;

    constructor(prisma: PrismaClient, orgId: string) {
        this.prisma = prisma;
        this.orgId = orgId;
    }

    /**
     * Get organization with tenant isolation
     */
    get organization() {
        return {
            findFirst: (args: any = {}) => {
                return this.prisma.organization.findFirst({
                    ...args,
                    where: {
                        ...args.where,
                        id: this.orgId
                    }
                });
            },
            update: (args: any) => {
                return this.prisma.organization.update({
                    ...args,
                    where: {
                        id: this.orgId
                    }
                });
            }
        };
    }

    /**
     * Get customers with tenant isolation
     */
    get customer() {
        return {
            findMany: (args: any = {}) => {
                return this.prisma.customer.findMany({
                    ...args,
                    where: {
                        ...args.where,
                        orgId: this.orgId
                    }
                });
            },
            findFirst: (args: any = {}) => {
                return this.prisma.customer.findFirst({
                    ...args,
                    where: {
                        ...args.where,
                        orgId: this.orgId
                    }
                });
            },
            findUnique: (args: any) => {
                return this.prisma.customer.findFirst({
                    where: {
                        id: args.where.id,
                        orgId: this.orgId
                    },
                    ...args
                });
            },
            create: (args: any) => {
                return this.prisma.customer.create({
                    ...args,
                    data: {
                        ...args.data,
                        orgId: this.orgId
                    }
                });
            },
            update: (args: any) => {
                return this.prisma.customer.update({
                    ...args,
                    where: {
                        id: args.where.id,
                        orgId: this.orgId
                    }
                });
            },
            delete: (args: any) => {
                return this.prisma.customer.delete({
                    where: {
                        id: args.where.id,
                        orgId: this.orgId
                    }
                });
            },
            count: (args: any = {}) => {
                return this.prisma.customer.count({
                    ...args,
                    where: {
                        ...args.where,
                        orgId: this.orgId
                    }
                });
            }
        };
    }

    /**
     * Get wallets with tenant isolation
     */
    get wallet() {
        return {
            findMany: (args: any = {}) => {
                return this.prisma.wallet.findMany({
                    ...args,
                    where: {
                        ...args.where,
                        orgId: this.orgId
                    }
                });
            },
            findFirst: (args: any = {}) => {
                return this.prisma.wallet.findFirst({
                    ...args,
                    where: {
                        ...args.where,
                        orgId: this.orgId
                    }
                });
            },
            findUnique: (args: any) => {
                return this.prisma.wallet.findFirst({
                    where: {
                        id: args.where.id,
                        orgId: this.orgId
                    },
                    ...args
                });
            },
            create: (args: any) => {
                return this.prisma.wallet.create({
                    ...args,
                    data: {
                        ...args.data,
                        orgId: this.orgId
                    }
                });
            },
            update: (args: any) => {
                return this.prisma.wallet.update({
                    ...args,
                    where: {
                        id: args.where.id,
                        orgId: this.orgId
                    }
                });
            },
            count: (args: any = {}) => {
                return this.prisma.wallet.count({
                    ...args,
                    where: {
                        ...args.where,
                        orgId: this.orgId
                    }
                });
            }
        };
    }

    /**
     * Get ledger accounts with tenant isolation
     */
    get ledgerAccount() {
        return {
            findMany: (args: any = {}) => {
                return this.prisma.ledgerAccount.findMany({
                    ...args,
                    where: {
                        ...args.where,
                        orgId: this.orgId
                    }
                });
            },
            findFirst: (args: any = {}) => {
                return this.prisma.ledgerAccount.findFirst({
                    ...args,
                    where: {
                        ...args.where,
                        orgId: this.orgId
                    }
                });
            },
            findUnique: (args: any) => {
                if (args.where.orgId_code) {
                    return this.prisma.ledgerAccount.findUnique({
                        ...args,
                        where: {
                            orgId_code: {
                                orgId: this.orgId,
                                code: args.where.orgId_code.code
                            }
                        }
                    });
                }
                return this.prisma.ledgerAccount.findFirst({
                    where: {
                        id: args.where.id,
                        orgId: this.orgId
                    },
                    ...args
                });
            },
            create: (args: any) => {
                return this.prisma.ledgerAccount.create({
                    ...args,
                    data: {
                        ...args.data,
                        orgId: this.orgId
                    }
                });
            },
            update: (args: any) => {
                return this.prisma.ledgerAccount.update({
                    ...args,
                    where: {
                        id: args.where.id,
                        orgId: this.orgId
                    }
                });
            }
        };
    }

    /**
     * Get ledger transactions with tenant isolation
     */
    get ledgerTransaction() {
        return {
            findMany: (args: any = {}) => {
                return this.prisma.ledgerTransaction.findMany({
                    ...args,
                    where: {
                        ...args.where,
                        orgId: this.orgId
                    }
                });
            },
            findFirst: (args: any = {}) => {
                return this.prisma.ledgerTransaction.findFirst({
                    ...args,
                    where: {
                        ...args.where,
                        orgId: this.orgId
                    }
                });
            },
            findUnique: (args: any) => {
                if (args.where.orgId_uniqueKey) {
                    return this.prisma.ledgerTransaction.findUnique({
                        ...args,
                        where: {
                            orgId_uniqueKey: {
                                orgId: this.orgId,
                                uniqueKey: args.where.orgId_uniqueKey.uniqueKey
                            }
                        }
                    });
                }
                return this.prisma.ledgerTransaction.findFirst({
                    where: {
                        id: args.where.id,
                        orgId: this.orgId
                    },
                    ...args
                });
            },
            create: (args: any) => {
                return this.prisma.ledgerTransaction.create({
                    ...args,
                    data: {
                        ...args.data,
                        orgId: this.orgId
                    }
                });
            },
            count: (args: any = {}) => {
                return this.prisma.ledgerTransaction.count({
                    ...args,
                    where: {
                        ...args.where,
                        orgId: this.orgId
                    }
                });
            }
        };
    }

    /**
     * Get ledger entries with tenant isolation
     */
    get ledgerEntry() {
        return {
            findMany: (args: any = {}) => {
                return this.prisma.ledgerEntry.findMany({
                    ...args,
                    where: {
                        ...args.where,
                        orgId: this.orgId
                    }
                });
            },
            createMany: (args: any) => {
                return this.prisma.ledgerEntry.createMany({
                    ...args,
                    data: Array.isArray(args.data)
                        ? args.data.map((entry: any) => ({
                            ...entry,
                            orgId: this.orgId
                        }))
                        : {
                            ...args.data,
                            orgId: this.orgId
                        }
                });
            },
            aggregate: (args: any = {}) => {
                return this.prisma.ledgerEntry.aggregate({
                    ...args,
                    where: {
                        ...args.where,
                        orgId: this.orgId
                    }
                });
            }
        };
    }

    /**
     * Get holds with tenant isolation
     */
    get hold() {
        return {
            findMany: (args: any = {}) => {
                return this.prisma.hold.findMany({
                    ...args,
                    where: {
                        ...args.where,
                        orgId: this.orgId
                    }
                });
            },
            create: (args: any) => {
                return this.prisma.hold.create({
                    ...args,
                    data: {
                        ...args.data,
                        orgId: this.orgId
                    }
                });
            },
            update: (args: any) => {
                return this.prisma.hold.update({
                    ...args,
                    where: {
                        id: args.where.id,
                        orgId: this.orgId
                    }
                });
            },
            updateMany: (args: any) => {
                return this.prisma.hold.updateMany({
                    ...args,
                    where: {
                        ...args.where,
                        orgId: this.orgId
                    }
                });
            },
            aggregate: (args: any = {}) => {
                return this.prisma.hold.aggregate({
                    ...args,
                    where: {
                        ...args.where,
                        orgId: this.orgId
                    }
                });
            }
        };
    }

    /**
     * Get idempotency keys with tenant isolation
     */
    get idempotencyKey() {
        return {
            findFirst: (args: any = {}) => {
                return this.prisma.idempotencyKey.findFirst({
                    ...args,
                    where: {
                        ...args.where,
                        orgId: this.orgId
                    }
                });
            },
            findUnique: (args: any) => {
                return this.prisma.idempotencyKey.findUnique({
                    ...args,
                    where: {
                        orgId_key: {
                            orgId: this.orgId,
                            key: args.where.orgId_key.key
                        }
                    }
                });
            },
            create: (args: any) => {
                return this.prisma.idempotencyKey.create({
                    ...args,
                    data: {
                        ...args.data,
                        orgId: this.orgId
                    }
                });
            }
        };
    }

    /**
     * Get audit logs with tenant isolation
     */
    get auditLog() {
        return {
            create: (args: any) => {
                return this.prisma.auditLog.create({
                    ...args,
                    data: {
                        ...args.data,
                        orgId: this.orgId
                    }
                });
            }
        };
    }

    /**
     * Access to raw Prisma transaction method
     */
    get $transaction() {
        return this.prisma.$transaction.bind(this.prisma);
    }

    /**
     * Access to raw Prisma queryRaw method
     */
    get $queryRaw() {
        return this.prisma.$queryRaw.bind(this.prisma);
    }

    /**
     * Get the organization ID for this tenant
     */
    getOrgId(): string {
        return this.orgId;
    }
}

/**
 * Create a tenant-aware database client
 */
export function createTenantClient(prisma: PrismaClient, orgId: string): TenantPrismaClient {
    if (!orgId) {
        throw new TenantError('Organization ID is required for tenant isolation');
    }

    return new TenantPrismaClient(prisma, orgId);
}

/**
 * Validate that a resource belongs to the current tenant
 */
export async function validateTenantAccess(
    prisma: PrismaClient,
    orgId: string,
    resourceType: string,
    resourceId: string
): Promise<boolean> {
    try {
        switch (resourceType) {
            case 'customer': {
                const customer = await prisma.customer.findFirst({
                    where: { id: resourceId, orgId },
                    select: { id: true }
                });
                return !!customer;
            }

            case 'wallet': {
                const wallet = await prisma.wallet.findFirst({
                    where: { id: resourceId, orgId },
                    select: { id: true }
                });
                return !!wallet;
            }

            case 'ledger_transaction': {
                const transaction = await prisma.ledgerTransaction.findFirst({
                    where: { id: resourceId, orgId },
                    select: { id: true }
                });
                return !!transaction;
            }

            case 'ledger_account': {
                const account = await prisma.ledgerAccount.findFirst({
                    where: { id: resourceId, orgId },
                    select: { id: true }
                });
                return !!account;
            }

            default:
                throw new TenantError(`Unknown resource type: ${resourceType}`);
        }
    } catch (error) {
        if (error instanceof TenantError) {
            throw error;
        }
        throw new TenantError(`Failed to validate tenant access: ${error}`);
    }
}

/**
 * Extract organization context from request
 */
export function extractTenantContext(req: Request, orgId: string): TenantContext {
    const userAgent = req.headers.get('user-agent') || '';
    const ipAddress = req.headers.get('x-forwarded-for') ||
        req.headers.get('x-real-ip') ||
        'unknown';
    const requestId = req.headers.get('x-request-id') ||
        crypto.randomUUID();

    return {
        orgId,
        requestId,
        ipAddress,
        userAgent,
        timestamp: new Date()
    };
}