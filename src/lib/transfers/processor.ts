import { TenantPrismaClient } from '@/src/lib/auth/tenant';
import { postTransactionByAccountCodes } from '@/src/lib/ledger/post';
import { calculateWalletBalance, placeHold, releaseHold, checkWalletLimits } from '@/src/lib/wallets/balance';
import { calculateTransferFee } from '@/src/lib/transfers/fees';
import { validateTransferRequest } from './validation';
// import { emitEvent } from '@/src/lib/events/emitter';
import { TransferError, ValidationError } from '@/src/types/errors';
import type {
  TransferRequest,
  TransferResult,
  ProcessedTransfer,
  TransferStatus
} from '@/src/types/transfer';

/**
 * Process a transfer between two wallets
 * Handles validation, fees, limits, and atomic execution
 */
export async function processTransfer(
  tenantDb: TenantPrismaClient,
  request: TransferRequest
): Promise<TransferResult> {
  const {
    fromWalletId,
    toWalletId,
    amount,
    currency,
    description,
    idempotencyKey,
    metadata
  } = request;

  // 1. Validate the transfer request
  await validateTransferRequest(tenantDb, request);

  // 2. Check for existing transfer (idempotency)
  if (idempotencyKey) {
    const existing = await checkTransferIdempotency(tenantDb, idempotencyKey);
    if (existing) {
      return existing;
    }
  }

  // 3. Get wallet information and validate
  const [fromWallet, toWallet] = await Promise.all([
    getWalletWithAccount(tenantDb, fromWalletId),
    getWalletWithAccount(tenantDb, toWalletId)
  ]);

  // Validate currency match
  if (fromWallet.currency !== currency || toWallet.currency !== currency) {
    throw new ValidationError('Currency mismatch between wallets and transfer');
  }

  // 4. Calculate fees
  const feeCalculation = await calculateTransferFee(tenantDb, request);
  const totalDebitAmount = amount + feeCalculation.totalFee;

  // 5. Check wallet limits and balance
  const [limitCheck, balance] = await Promise.all([
    checkWalletLimits(tenantDb, fromWalletId, totalDebitAmount, 'debit'),
    calculateWalletBalance(tenantDb, fromWalletId)
  ]);

  if (!limitCheck.allowed) {
    throw new TransferError(`Transfer blocked: ${limitCheck.reason}`);
  }

  if (balance.available < totalDebitAmount) {
    throw new TransferError(
      `Insufficient funds. Available: ${balance.available}, Required: ${totalDebitAmount}`
    );
  }

  // 6. Execute the transfer atomically
  return await executeTransferAtomically(tenantDb, {
    request,
    fromWallet,
    toWallet,
    feeCalculation,
    totalDebitAmount
  });
}

/**
 * Execute transfer with holds and ledger postings
 */
async function executeTransferAtomically(
  tenantDb: TenantPrismaClient,
  params: {
    request: TransferRequest;
    fromWallet: WalletWithAccount;
    toWallet: WalletWithAccount;
    feeCalculation: any;
    totalDebitAmount: bigint;
  }
): Promise<TransferResult> {
  const { request, fromWallet, toWallet, feeCalculation, totalDebitAmount } = params;

  return await tenantDb.$transaction(async (tx: any) => {
    const tenantTx = tx as TenantPrismaClient;

    // 1. Place hold on sender's wallet
    const hold = await placeHold(tenantTx, {
      walletId: fromWallet.id,
      amount: totalDebitAmount,
      reason: 'transfer_processing',
      referenceType: 'transfer',
      referenceId: request.idempotencyKey || `transfer_${Date.now()}`,
      expiresAt: new Date(Date.now() + 5 * 60 * 1000) // 5 minute expiry
    });

    let transferId: string;

    try {
      // 2. Post the main transfer transaction
      const transferResult = await postTransactionByAccountCodes(tenantTx, {
        type: 'transfer',
        description: request.description || 'Wallet transfer',
        uniqueKey: request.idempotencyKey ? `transfer_${request.idempotencyKey}` : undefined,
        referenceType: 'transfer',
        entries: [
          {
            accountCode: fromWallet.ledgerAccount.code,
            amount: request.amount, // Debit from sender
            description: `Transfer to ${toWallet.id}`
          },
          {
            accountCode: toWallet.ledgerAccount.code,
            amount: -request.amount, // Credit to recipient
            description: `Transfer from ${fromWallet.id}`
          }
        ],
        metadata: {
          ...request.metadata,
          transferType: 'p2p',
          fromWalletId: fromWallet.id,
          toWalletId: toWallet.id
        }
      });

      transferId = transferResult.transaction.id;

      // 3. Post fee transactions if applicable
      if (feeCalculation.totalFee > BigInt(0)) {
        await postTransactionByAccountCodes(tenantTx, {
          type: 'fee',
          description: 'Transfer fee',
          uniqueKey: request.idempotencyKey ? `transfer_fee_${request.idempotencyKey}` : undefined,
          referenceType: 'transfer',
          referenceId: transferId,
          entries: [
            {
              accountCode: fromWallet.ledgerAccount.code,
              amount: feeCalculation.totalFee, // Debit fee from sender
              description: 'Transfer fee'
            },
            {
              accountCode: `4000:FEES:${request.currency}`,
              amount: -feeCalculation.totalFee, // Credit to fee income
              description: 'Transfer fee revenue'
            }
          ],
          metadata: {
            feeBreakdown: feeCalculation.breakdown,
            originalTransferId: transferId
          }
        });
      }

      // 4. Release the hold
      await releaseHold(tenantTx, hold.holdId, 'transfer_completed');

      // 5. Update cached balances
      await Promise.all([
        updateCachedBalance(tenantTx, fromWallet.id),
        updateCachedBalance(tenantTx, toWallet.id)
      ]);

      // 6. Get final balances
      const [finalFromBalance, finalToBalance] = await Promise.all([
        calculateWalletBalance(tenantTx, fromWallet.id),
        calculateWalletBalance(tenantTx, toWallet.id)
      ]);

      const result: TransferResult = {
        transferId,
        status: 'completed',
        amount: request.amount,
        currency: request.currency,
        fee: feeCalculation.totalFee,
        fromWallet: {
          id: fromWallet.id,
          newBalance: finalFromBalance
        },
        toWallet: {
          id: toWallet.id,
          newBalance: finalToBalance
        },
        processedAt: new Date(),
        idempotencyKey: request.idempotencyKey
      };

      return result;

    } catch (error) {
      // If anything fails, release the hold and re-throw
      try {
        await releaseHold(tenantTx, hold.holdId, 'transfer_failed');
      } catch (releaseError) {
        // Log but don't throw - we want the original error
        console.error('Failed to release hold after transfer failure:', releaseError);
      }
      throw error;
    }
  });
}

/**
 * Process a batch of transfers atomically
 */
export async function processBatchTransfers(
  tenantDb: TenantPrismaClient,
  transfers: TransferRequest[]
): Promise<{
  successful: TransferResult[];
  failed: Array<{ request: TransferRequest; error: string }>;
}> {
  const results = {
    successful: [] as TransferResult[],
    failed: [] as Array<{ request: TransferRequest; error: string }>
  };

  // Process each transfer individually to avoid one failure affecting others
  for (const transferRequest of transfers) {
    try {
      const result = await processTransfer(tenantDb, transferRequest);
      results.successful.push(result);

      // Emit success event
      // await emitEvent('transfer.completed', {
      //   orgId: tenantDb.getOrgId(),
      //   transferId: result.transferId,
      //   fromWalletId: transferRequest.fromWalletId,
      //   toWalletId: transferRequest.toWalletId,
      //   amount: result.amount,
      //   currency: result.currency,
      //   fee: result.fee,
      //   timestamp: result.processedAt
      // });

    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : 'Unknown error';
      results.failed.push({
        request: transferRequest,
        error: errorMessage
      });

      // Emit failure event
      // await emitEvent('transfer.failed', {
      //   orgId: tenantDb.getOrgId(),
      //   fromWalletId: transferRequest.fromWalletId,
      //   toWalletId: transferRequest.toWalletId,
      //   amount: transferRequest.amount,
      //   currency: transferRequest.currency,
      //   error: errorMessage,
      //   timestamp: new Date()
      // });
    }
  }

  return results;
}

/**
 * Cancel a pending transfer
 */
export async function cancelTransfer(
  tenantDb: TenantPrismaClient,
  transferId: string,
  reason: string
): Promise<void> {
  // Note: Once a transfer is completed and posted to the ledger,
  // it cannot be cancelled - only reversed
  throw new TransferError('Transfer cancellation not yet implemented');
}

/**
 * Reverse a completed transfer
 */
export async function reverseTransfer(
  tenantDb: TenantPrismaClient,
  transferId: string,
  reason: string
): Promise<TransferResult> {
  // Get the original transfer transaction
  const originalTx = await tenantDb.ledgerTransaction.findUnique({
    where: { id: transferId },
    include: {
      entries: {
        include: {
          account: {
            include: {
              wallet: true
            }
          }
        }
      }
    }
  });

  if (!originalTx) {
    throw new TransferError(`Transfer not found: ${transferId}`);
  }

  if (originalTx.type !== 'transfer') {
    throw new TransferError(`Transaction ${transferId} is not a transfer`);
  }

  if (originalTx.status === 'REVERSED') {
    throw new TransferError('Transfer is already reversed');
  }

  // Extract transfer details from the original transaction
  const metadata = originalTx.metadata as Record<string, any>;
  const fromWalletId = metadata.fromWalletId;
  const toWalletId = metadata.toWalletId;

  if (!fromWalletId || !toWalletId) {
    throw new TransferError('Original transfer missing wallet information');
  }

  // Calculate the amount from the entries
  const debitEntry = originalTx.entries.find((e: any) => e.amount > 0);
  const amount = debitEntry?.amount || BigInt(0);

  // Process the reversal as a new transfer in the opposite direction
  const reversalRequest: TransferRequest = {
    fromWalletId: toWalletId, // Reversed direction
    toWalletId: fromWalletId,
    amount,
    currency: debitEntry?.account.currency || 'USD',
    description: `Reversal: ${reason}`,
    idempotencyKey: `reversal_${transferId}_${Date.now()}`,
    metadata: {
      originalTransferId: transferId,
      reversalReason: reason,
      reversalType: 'transfer_reversal'
    }
  };

  const reversalResult = await processTransfer(tenantDb, reversalRequest);

  // Mark original transaction as reversed
  // await tenantDb.ledgerTransaction.update({
  //   where: { id: transferId },
  //   data: {
  //     status: 'REVERSED',
  //     metadata: {
  //       ...metadata,
  //       reversedAt: new Date().toISOString(),
  //       reversalTransferId: reversalResult.transferId,
  //       reversalReason: reason
  //     }
  //   }
  // });

  // Emit reversal event
  // await emitEvent('transfer.reversed', {
  //   orgId: tenantDb.getOrgId(),
  //   originalTransferId: transferId,
  //   reversalTransferId: reversalResult.transferId,
  //   amount,
  //   reason,
  //   timestamp: new Date()
  // });

  return reversalResult;
}

/**
 * Get transfer status and details
 */
export async function getTransferStatus(
  tenantDb: TenantPrismaClient,
  transferId: string
): Promise<ProcessedTransfer> {
  const transaction = await tenantDb.ledgerTransaction.findUnique({
    where: { id: transferId },
    include: {
      entries: {
        include: {
          account: {
            include: {
              wallet: {
                select: {
                  id: true,
                  currency: true,
                  customerId: true
                }
              }
            }
          }
        }
      }
    }
  });

  if (!transaction) {
    throw new TransferError(`Transfer not found: ${transferId}`);
  }

  const metadata = transaction.metadata as Record<string, any>;

  // Find associated fee transaction
  const feeTransaction = await tenantDb.ledgerTransaction.findFirst({
    where: {
      referenceType: 'transfer',
      referenceId: transferId,
      type: 'fee'
    },
    include: {
      entries: true
    }
  });

  const feeAmount = feeTransaction?.entries.find((e: any) => e.amount > 0)?.amount || BigInt(0);

  return {
    id: transferId,
    type: transaction.type as any,
    status: transaction.status as TransferStatus,
    amount: transaction.entries.find((e: any) => e.amount > 0)?.amount || BigInt(0),
    currency: transaction.entries[0]?.account.currency || 'USD',
    fee: feeAmount,
    description: transaction.description,
    fromWalletId: metadata.fromWalletId,
    toWalletId: metadata.toWalletId,
    processedAt: transaction.createdAt,
    metadata: metadata
  };
}

// Helper types and functions

type WalletWithAccount = {
  id: string;
  currency: string;
  customerId: string;
  ledgerAccount: {
    id: string;
    code: string;
    currency: string;
  };
};

async function getWalletWithAccount(
  tenantDb: TenantPrismaClient,
  walletId: string
): Promise<WalletWithAccount> {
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
    throw new ValidationError(`Wallet not found: ${walletId}`);
  }

  if (!wallet.ledgerAccount) {
    throw new ValidationError(`Wallet ${walletId} has no ledger account`);
  }

  if (wallet.status !== 'ACTIVE') {
    throw new ValidationError(`Wallet ${walletId} is not active`);
  }

  return wallet as WalletWithAccount;
}

async function checkTransferIdempotency(
  tenantDb: TenantPrismaClient,
  idempotencyKey: string
): Promise<TransferResult | null> {
  const existing = await tenantDb.ledgerTransaction.findUnique({
    where: {
      orgId_uniqueKey: {
        orgId: tenantDb.getOrgId(),
        uniqueKey: `transfer_${idempotencyKey}`
      }
    }
  });

  if (existing) {
    // Return the existing transfer result
    return await getTransferStatus(tenantDb, existing.id) as any;
  }

  return null;
}

async function updateCachedBalance(
  tenantDb: TenantPrismaClient,
  walletId: string
): Promise<void> {
  // Import this function - it would be imported from the balance module
  const { updateCachedBalance: updateBalance } = await import('@/src/lib/wallets/balance');
  await updateBalance(tenantDb, walletId);
}