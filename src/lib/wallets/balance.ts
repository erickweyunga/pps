// ============================================================================
// src/lib/wallets/balance.ts - Wallet Balance Management
// Handles real-time balance calculations, holds, and synchronization with ledger
// ============================================================================

import { TenantPrismaClient } from '@/lib/auth/tenant';
import { emitEvent } from '@/lib/events/emitter';
import { WalletError, ValidationError } from '@/types/errors';
import type { 
  WalletBalance, 
  BalanceUpdate, 
  HoldRequest,
  WalletSummary 
} from '@/types/wallet';

/**
 * Calculate the current balance for a wallet from the ledger
 * This is the source of truth for wallet balances
 */
export async function calculateWalletBalance(
  tenantDb: TenantPrismaClient,
  walletId: string
): Promise<WalletBalance> {
  // Get wallet information
  const wallet = await tenantDb.wallet.findUnique({
    where: { id: walletId },
    include: {
      ledgerAccount: {
        select: {
          id: true,
          code: true,
          currency: true
        }
      }
    }
  });
  
  if (!wallet) {
    throw new WalletError(`Wallet not found: ${walletId}`);
  }
  
  if (!wallet.ledgerAccount) {
    throw new WalletError(`Wallet ${walletId} has no associated ledger account`);
  }
  
  // Calculate balance from ledger entries
  const ledgerBalance = await tenantDb.ledgerEntry.aggregate({
    where: {
      accountId: wallet.ledgerAccount.id
    },
    _sum: {
      amount: true
    }
  });
  
  // In double-entry accounting, customer liability accounts have normal credit balance
  // So we flip the sign to get the positive wallet balance
  const actualBalance = -(ledgerBalance._sum.amount || 0n);
  
  // Calculate active holds
  const holdsSummary = await tenantDb.hold.aggregate({
    where: {
      walletId,
      status: 'ACTIVE',
      expiresAt: {
        gt: new Date() // Only active, non-expired holds
      }
    },
    _sum: {
      amount: true
    }
  });
  
  const totalHolds = holdsSummary._sum.amount || 0n;
  const availableBalance = actualBalance - totalHolds;
  
  return {
    walletId,
    currency: wallet.currency,
    total: actualBalance,
    available: availableBalance,
    held: totalHolds,
    lastUpdated: new Date()
  };
}

/**
 * Update the cached balance in the wallet record
 * This should be called after any ledger transaction affecting the wallet
 */
export async function updateCachedBalance(
  tenantDb: TenantPrismaClient,
  walletId: string
): Promise<BalanceUpdate> {
  const balance = await calculateWalletBalance(tenantDb, walletId);
  
  const updatedWallet = await tenantDb.wallet.update({
    where: { id: walletId },
    data: {
      available: balance.available,
      pending: balance.held,
      updatedAt: new Date()
    }
  });
  
  // Emit balance update event
  await emitEvent('wallet.balance.updated', {
    orgId: tenantDb.getOrgId(),
    walletId,
    currency: balance.currency,
    previousBalance: {
      available: updatedWallet.available,
      pending: updatedWallet.pending
    },
    newBalance: {
      available: balance.available,
      pending: balance.held
    },
    timestamp: balance.lastUpdated
  });
  
  return {
    walletId,
    previousBalance: {
      available: updatedWallet.available,
      pending: updatedWallet.pending
    },
    newBalance: {
      available: balance.available,
      pending: balance.held
    },
    lastUpdated: balance.lastUpdated
  };
}

/**
 * Place a hold on wallet funds
 * Used for pending transactions, compliance reviews, etc.
 */
export async function placeHold(
  tenantDb: TenantPrismaClient,
  request: HoldRequest
): Promise<{
  holdId: string;
  balance: WalletBalance;
}> {
  const { walletId, amount, reason, referenceType, referenceId, expiresAt } = request;
  
  // Validate the hold request
  if (amount <= 0n) {
    throw new ValidationError('Hold amount must be positive');
  }
  
  return await tenantDb.$transaction(async (tx) => {
    // Get current balance
    const currentBalance = await calculateWalletBalance(tx as TenantPrismaClient, walletId);
    
    // Check if sufficient funds available
    if (currentBalance.available < amount) {
      throw new WalletError(
        `Insufficient funds. Available: ${currentBalance.available}, Required: ${amount}`
      );
    }
    
    // Create the hold
    const hold = await tx.hold.create({
      data: {
        walletId,
        amount,
        reason,
        referenceType,
        referenceId,
        expiresAt,
        status: 'ACTIVE'
      }
    });
    
    // Update cached balance
    const updatedBalance = await updateCachedBalance(tx as TenantPrismaClient, walletId);
    
    // Emit hold placed event
    await emitEvent('wallet.hold.placed', {
      orgId: tenantDb.getOrgId(),
      walletId,
      holdId: hold.id,
      amount,
      reason,
      expiresAt,
      timestamp: new Date()
    });
    
    return {
      holdId: hold.id,
      balance: await calculateWalletBalance(tx as TenantPrismaClient, walletId)
    };
  });
}

/**
 * Release a hold on wallet funds
 */
export async function releaseHold(
  tenantDb: TenantPrismaClient,
  holdId: string,
  reason?: string
): Promise<{
  releasedAmount: bigint;
  balance: WalletBalance;
}> {
  return await tenantDb.$transaction(async (tx) => {
    // Get the hold
    const hold = await tx.hold.findUnique({
      where: { id: holdId }
    });
    
    if (!hold) {
      throw new WalletError(`Hold not found: ${holdId}`);
    }
    
    if (hold.status !== 'ACTIVE') {
      throw new WalletError(`Hold ${holdId} is not active (status: ${hold.status})`);
    }
    
    // Release the hold
    await tx.hold.update({
      where: { id: holdId },
      data: {
        status: 'RELEASED',
        metadata: {
          ...hold.metadata as Record<string, any>,
          releasedAt: new Date().toISOString(),
          releaseReason: reason
        }
      }
    });
    
    // Update cached balance
    await updateCachedBalance(tx as TenantPrismaClient, hold.walletId);
    
    // Emit hold released event
    await emitEvent('wallet.hold.released', {
      orgId: tenantDb.getOrgId(),
      walletId: hold.walletId,
      holdId,
      releasedAmount: hold.amount,
      reason,
      timestamp: new Date()
    });
    
    return {
      releasedAmount: hold.amount,
      balance: await calculateWalletBalance(tx as TenantPrismaClient, hold.walletId)
    };
  });
}

/**
 * Expire old holds automatically
 * Should be called periodically by a background job
 */
export async function expireOldHolds(
  tenantDb: TenantPrismaClient
): Promise<{
  expiredCount: number;
  totalAmount: bigint;
}> {
  const now = new Date();
  
  // Find expired holds
  const expiredHolds = await tenantDb.hold.findMany({
    where: {
      status: 'ACTIVE',
      expiresAt: {
        lt: now
      }
    }
  });
  
  if (expiredHolds.length === 0) {
    return { expiredCount: 0, totalAmount: 0n };
  }
  
  // Expire them in a transaction
  const result = await tenantDb.$transaction(async (tx) => {
    await tx.hold.updateMany({
      where: {
        id: { in: expiredHolds.map(h => h.id) }
      },
      data: {
        status: 'EXPIRED',
        updatedAt: now
      }
    });
    
    // Update cached balances for affected wallets
    const affectedWallets = [...new Set(expiredHolds.map(h => h.walletId))];
    await Promise.all(
      affectedWallets.map(walletId => 
        updateCachedBalance(tx as TenantPrismaClient, walletId)
      )
    );
    
    const totalAmount = expiredHolds.reduce((sum, hold) => sum + hold.amount, 0n);
    
    return {
      expiredCount: expiredHolds.length,
      totalAmount
    };
  });
  
  // Emit events for expired holds
  await Promise.all(
    expiredHolds.map(hold =>
      emitEvent('wallet.hold.expired', {
        orgId: tenantDb.getOrgId(),
        walletId: hold.walletId,
        holdId: hold.id,
        amount: hold.amount,
        originalReason: hold.reason,
        timestamp: now
      })
    )
  );
  
  return result;
}

/**
 * Get wallet summary with recent activity
 */
export async function getWalletSummary(
  tenantDb: TenantPrismaClient,
  walletId: string,
  includeHistory: boolean = false
): Promise<WalletSummary> {
  const wallet = await tenantDb.wallet.findUnique({
    where: { id: walletId },
    include: {
      customer: {
        select: {
          id: true,
          email: true,
          firstName: true,
          lastName: true,
          kycLevel: true,
          status: true
        }
      },
      ledgerAccount: {
        select: {
          id: true,
          code: true,
          name: true
        }
      }
    }
  });
  
  if (!wallet) {
    throw new WalletError(`Wallet not found: ${walletId}`);
  }
  
  // Get current balance
  const balance = await calculateWalletBalance(tenantDb, walletId);
  
  // Get active holds
  const activeHolds = await tenantDb.hold.findMany({
    where: {
      walletId,
      status: 'ACTIVE'
    },
    orderBy: { createdAt: 'desc' }
  });
  
  let recentTransactions = undefined;
  if (includeHistory && wallet.ledgerAccount) {
    // Get recent ledger entries
    recentTransactions = await tenantDb.ledgerEntry.findMany({
      where: {
        accountId: wallet.ledgerAccount.id
      },
      include: {
        transaction: {
          select: {
            id: true,
            type: true,
            description: true,
            createdAt: true,
            metadata: true
          }
        }
      },
      orderBy: { createdAt: 'desc' },
      take: 20
    });
  }
  
  return {
    wallet: {
      id: wallet.id,
      currency: wallet.currency,
      status: wallet.status,
      dailyLimit: wallet.dailyLimit,
      monthlyLimit: wallet.monthlyLimit,
      createdAt: wallet.createdAt
    },
    customer: wallet.customer,
    balance,
    holds: activeHolds,
    recentTransactions,
    ledgerAccount: wallet.ledgerAccount
  };
}

/**
 * Check wallet limits and restrictions
 */
export async function checkWalletLimits(
  tenantDb: TenantPrismaClient,
  walletId: string,
  transactionAmount: bigint,
  transactionType: 'debit' | 'credit'
): Promise<{
  allowed: boolean;
  reason?: string;
  dailyUsed?: bigint;
  monthlyUsed?: bigint;
}> {
  const wallet = await tenantDb.wallet.findUnique({
    where: { id: walletId }
  });
  
  if (!wallet) {
    throw new WalletError(`Wallet not found: ${walletId}`);
  }
  
  // Only check limits for debit transactions (outgoing)
  if (transactionType !== 'debit') {
    return { allowed: true };
  }
  
  const now = new Date();
  const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
  
  // Calculate daily usage if daily limit exists
  let dailyUsed = 0n;
  if (wallet.dailyLimit && wallet.ledgerAccount) {
    const dailyEntries = await tenantDb.ledgerEntry.aggregate({
      where: {
        accountId: wallet.ledgerAccount,
        amount: { gt: 0 }, // Only debit entries
        createdAt: { gte: todayStart }
      },
      _sum: { amount: true }
    });
    
    dailyUsed = dailyEntries._sum.amount || 0n;
    
    if (dailyUsed + transactionAmount > wallet.dailyLimit) {
      return {
        allowed: false,
        reason: `Daily limit exceeded. Used: ${dailyUsed}, Limit: ${wallet.dailyLimit}`,
        dailyUsed
      };
    }
  }
  
  // Calculate monthly usage if monthly limit exists
  let monthlyUsed = 0n;
  if (wallet.monthlyLimit && wallet.ledgerAccount) {
    const monthlyEntries = await tenantDb.ledgerEntry.aggregate({
      where: {
        accountId: wallet.ledgerAccount,
        amount: { gt: 0 }, // Only debit entries
        createdAt: { gte: monthStart }
      },
      _sum: { amount: true }
    });
    
    monthlyUsed = monthlyEntries._sum.amount || 0n;
    
    if (monthlyUsed + transactionAmount > wallet.monthlyLimit) {
      return {
        allowed: false,
        reason: `Monthly limit exceeded. Used: ${monthlyUsed}, Limit: ${wallet.monthlyLimit}`,
        dailyUsed,
        monthlyUsed
      };
    }
  }
  
  return {
    allowed: true,
    dailyUsed,
    monthlyUsed
  };
}

/**
 * Synchronize all wallet balances with ledger
 * Used for reconciliation and error recovery
 */
export async function synchronizeAllBalances(
  tenantDb: TenantPrismaClient
): Promise<{
  synchronized: number;
  errors: Array<{ walletId: string; error: string }>;
}> {
  const wallets = await tenantDb.wallet.findMany({
    where: { status: 'ACTIVE' },
    select: { id: true }
  });
  
  const results = {
    synchronized: 0,
    errors: [] as Array<{ walletId: string; error: string }>
  };
  
  for (const wallet of wallets) {
    try {
      await updateCachedBalance(tenantDb, wallet.id);
      results.synchronized++;
    } catch (error) {
      results.errors.push({
        walletId: wallet.id,
        error: error instanceof Error ? error.message : 'Unknown error'
      });
    }
  }
  
  return results;
}