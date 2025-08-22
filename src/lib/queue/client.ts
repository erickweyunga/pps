import { Queue, Worker, Job, QueueEvents } from 'bullmq';
import { Redis } from 'ioredis';
import { processEventHandlers } from '@/src/lib/events/emitter';
import { updateCachedBalance } from '@/src/lib/wallets/balance';
import { deliverWebhook } from '@/src/lib/webhooks/delivery';
import { createTenantClient } from '@/src/lib/auth/tenant';
import { PrismaClient } from '@prisma/client';
import type { DomainEvent } from '@/src/types/events';

/**
 * Job types and their data interfaces
 */
export type JobType =
  | 'process-domain-event'
  | 'webhook-fanout'
  | 'update-wallet-balance'
  | 'compliance-review'
  | 'update-risk-score'
  | 'cleanup-expired-data'
  | 'reconciliation-check'
  | 'daily-settlement';

export interface JobData {
  'process-domain-event': {
    event: DomainEvent;
    priority: 'low' | 'normal' | 'high';
  };
  'webhook-fanout': {
    eventType: string;
    eventData: any;
    orgId: string;
  };
  'update-wallet-balance': {
    walletId: string;
    orgId: string;
  };
  'compliance-review': {
    transferId: string;
    amount: number;
    currency: string;
    reason: string;
    orgId: string;
  };
  'update-risk-score': {
    fromWalletId: string;
    toWalletId: string;
    amount: number;
    orgId: string;
  };
  'cleanup-expired-data': {
    tables: string[];
    cutoffDate: Date;
  };
  'reconciliation-check': {
    orgId: string;
    date: Date;
    provider?: string;
  };
  'daily-settlement': {
    orgId: string;
    date: Date;
    currencies: string[];
  };
}

/**
 * Job priority levels
 */
export const JOB_PRIORITIES = {
  low: 1,
  normal: 5,
  high: 10,
  critical: 20
} as const;

/**
 * Queue configuration
 */
const QUEUE_CONFIG = {
  defaultJobOptions: {
    removeOnComplete: 100, // Keep last 100 completed jobs
    removeOnFail: 50,      // Keep last 50 failed jobs
    attempts: 3,           // Retry failed jobs up to 3 times
    backoff: {
      type: 'exponential' as const,
      delay: 2000 // Start with 2 seconds, then 4, 8, etc.
    }
  },
  redis: {
    host: process.env.REDIS_HOST || 'localhost',
    port: parseInt(process.env.REDIS_PORT || '6379'),
    password: process.env.REDIS_PASSWORD,
    maxRetriesPerRequest: 3,
    retryDelayOnFailover: 100,
    lazyConnect: true
  }
} as const;

/**
 * Redis connection instance
 */
let redisConnection: Redis | null = null;

/**
 * Get Redis connection (singleton)
 */
function getRedisConnection(): Redis {
  if (!redisConnection) {
    redisConnection = new Redis(QUEUE_CONFIG.redis);

    redisConnection.on('error', (error) => {
      console.error('Redis connection error:', error);
    });

    redisConnection.on('connect', () => {
      console.log('Redis connected successfully');
    });
  }

  return redisConnection;
}

/**
 * Queue instances
 */
const queues = new Map<JobType, Queue>();

/**
 * Worker instances
 */
const workers = new Map<JobType, Worker>();

/**
 * Queue events for monitoring
 */
const queueEvents = new Map<JobType, QueueEvents>();

/**
 * Get or create queue for job type
 */
function getQueue(jobType: JobType): Queue {
  if (!queues.has(jobType)) {
    const queue = new Queue(jobType, {
      connection: getRedisConnection(),
      defaultJobOptions: QUEUE_CONFIG.defaultJobOptions
    });

    queues.set(jobType, queue);

    // Set up queue events for monitoring
    const events = new QueueEvents(jobType, {
      connection: getRedisConnection()
    });

    events.on('completed', ({ jobId }) => {
      console.log(`Job ${jobId} completed in queue ${jobType}`);
    });

    events.on('failed', ({ jobId, failedReason }) => {
      console.error(`Job ${jobId} failed in queue ${jobType}:`, failedReason);
    });

    queueEvents.set(jobType, events);
  }

  return queues.get(jobType)!;
}

/**
 * Enqueue a job for background processing
 */
export async function enqueueJob<T extends JobType>(
  jobType: T,
  data: JobData[T],
  options: {
    priority?: keyof typeof JOB_PRIORITIES;
    delay?: number;
    repeat?: {
      pattern: string; // Cron pattern
    };
    attempts?: number;
    removeOnComplete?: number;
    removeOnFail?: number;
  } = {}
): Promise<Job> {
  const queue = getQueue(jobType);

  const jobOptions = {
    priority: JOB_PRIORITIES[options.priority || 'normal'],
    delay: options.delay,
    repeat: options.repeat,
    attempts: options.attempts || QUEUE_CONFIG.defaultJobOptions.attempts,
    removeOnComplete: options.removeOnComplete || QUEUE_CONFIG.defaultJobOptions.removeOnComplete,
    removeOnFail: options.removeOnFail || QUEUE_CONFIG.defaultJobOptions.removeOnFail,
    backoff: QUEUE_CONFIG.defaultJobOptions.backoff
  };

  return await queue.add(jobType, data, jobOptions);
}

/**
 * Job processors for each job type
 */
const jobProcessors: Record<JobType, (job: Job<any>) => Promise<void>> = {
  'process-domain-event': async (job: Job<JobData['process-domain-event']>) => {
    const { event } = job.data;
    await processEventHandlers(event);
  },

  'webhook-fanout': async (job: Job<JobData['webhook-fanout']>) => {
    const { eventType, eventData, orgId } = job.data;

    const prisma = new PrismaClient();
    try {
      // Get all webhook endpoints for the organization that listen to this event type
      const endpoints = await prisma.webhookEndpoint.findMany({
        where: {
          orgId,
          status: 'ACTIVE',
          events: {
            has: eventType
          }
        }
      });

      // Deliver webhook to each endpoint
      await Promise.allSettled(
        endpoints.map((endpoint: any) =>
          deliverWebhook(endpoint, {
            type: eventType,
            data: eventData,
            timestamp: new Date().toISOString()
          })
        )
      );
    } finally {
      await prisma.$disconnect();
    }
  },

  'update-wallet-balance': async (job: Job<JobData['update-wallet-balance']>) => {
    const { walletId, orgId } = job.data;

    const prisma = new PrismaClient();
    try {
      const tenantDb = createTenantClient(prisma, orgId);
      await updateCachedBalance(tenantDb, walletId);
    } finally {
      await prisma.$disconnect();
    }
  },

  'compliance-review': async (job: Job<JobData['compliance-review']>) => {
    const { transferId, amount, currency, reason, orgId } = job.data;

    // Implement compliance review logic
    console.log(`Compliance review required for transfer ${transferId}: ${reason}`);

    // This would typically:
    // 1. Check against sanctions lists
    // 2. Verify customer KYC status
    // 3. Apply risk scoring models
    // 4. Create review tasks for compliance team
    // 5. Potentially hold funds pending review
  },

  'update-risk-score': async (job: Job<JobData['update-risk-score']>) => {
    const { fromWalletId, toWalletId, amount, orgId } = job.data;

    // Implement risk scoring update logic
    console.log(`Updating risk scores for wallets ${fromWalletId} -> ${toWalletId}`);

    // This would typically:
    // 1. Update velocity metrics
    // 2. Recalculate risk scores
    // 3. Apply new limits if needed
    // 4. Flag suspicious patterns
  },

  'cleanup-expired-data': async (job: Job<JobData['cleanup-expired-data']>) => {
    const { tables, cutoffDate } = job.data;

    const prisma = new PrismaClient();
    try {
      for (const table of tables) {
        switch (table) {
          case 'idempotency_keys':
            const expiredKeys = await prisma.idempotencyKey.deleteMany({
              where: {
                expiresAt: {
                  lt: cutoffDate
                }
              }
            });
            console.log(`Cleaned up ${expiredKeys.count} expired idempotency keys`);
            break;

          case 'webhook_attempts':
            const oldAttempts = await prisma.webhookAttempt.deleteMany({
              where: {
                createdAt: {
                  lt: cutoffDate
                },
                status: 'SUCCEEDED'
              }
            });
            console.log(`Cleaned up ${oldAttempts.count} old webhook attempts`);
            break;
        }
      }
    } finally {
      await prisma.$disconnect();
    }
  },

  'reconciliation-check': async (job: Job<JobData['reconciliation-check']>) => {
    const { orgId, date, provider } = job.data;

    console.log(`Running reconciliation check for org ${orgId} on ${date.toISOString()}`);

    // This would typically:
    // 1. Import external statements
    // 2. Match against internal transactions
    // 3. Identify discrepancies
    // 4. Generate reconciliation reports
    // 5. Alert on significant differences
  },

  'daily-settlement': async (job: Job<JobData['daily-settlement']>) => {
    const { orgId, date, currencies } = job.data;

    console.log(`Running daily settlement for org ${orgId} on ${date.toISOString()}`);

    const prisma = new PrismaClient();
    try {
      const tenantDb = createTenantClient(prisma, orgId);

      for (const currency of currencies) {
        // Calculate net position for each currency
        const netPosition = await calculateNetPosition(tenantDb, currency, date);

        // Create settlement entries if needed
        if (netPosition !== BigInt(0)) {
          await createSettlementEntry(tenantDb, currency, netPosition, date);
        }
      }
    } finally {
      await prisma.$disconnect();
    }
  }
};

/**
 * Start workers for all job types
 */
export function startWorkers(): void {
  for (const [jobType, processor] of Object.entries(jobProcessors)) {
    if (!workers.has(jobType as JobType)) {
      const worker = new Worker(
        jobType,
        async (job: Job) => {
          try {
            await processor(job);
          } catch (error) {
            console.error(`Job ${job.id} (${jobType}) failed:`, error);
            throw error; // Re-throw to trigger retry mechanism
          }
        },
        {
          connection: getRedisConnection(),
          concurrency: getConcurrency(jobType as JobType)
        }
      );

      worker.on('completed', (job) => {
        console.log(`Worker completed job ${job.id} (${jobType})`);
      });

      worker.on('failed', (job, err) => {
        console.error(`Worker failed job ${job?.id} (${jobType}):`, err);
      });

      workers.set(jobType as JobType, worker);
    }
  }

  console.log(`Started ${workers.size} workers`);
}

/**
 * Stop all workers
 */
export async function stopWorkers(): Promise<void> {
  const promises = Array.from(workers.values()).map(worker => worker.close());
  await Promise.all(promises);
  workers.clear();

  // Close queue event listeners
  const eventPromises = Array.from(queueEvents.values()).map(events => events.close());
  await Promise.all(eventPromises);
  queueEvents.clear();

  // Close Redis connection
  if (redisConnection) {
    await redisConnection.quit();
    redisConnection = null;
  }

  console.log('All workers stopped');
}

/**
 * Get concurrency level for job type
 */
function getConcurrency(jobType: JobType): number {
  const concurrencyMap: Record<JobType, number> = {
    'process-domain-event': 5,
    'webhook-fanout': 3,
    'update-wallet-balance': 10,
    'compliance-review': 2,
    'update-risk-score': 5,
    'cleanup-expired-data': 1,
    'reconciliation-check': 1,
    'daily-settlement': 1
  };

  return concurrencyMap[jobType] || 1;
}

/**
 * Get queue statistics
 */
export async function getQueueStats(jobType?: JobType): Promise<QueueStats[]> {
  const stats: QueueStats[] = [];

  const queueTypes = jobType ? [jobType] : Array.from(queues.keys());

  for (const type of queueTypes) {
    const queue = getQueue(type);

    const [waiting, active, completed, failed, delayed] = await Promise.all([
      queue.getWaiting(),
      queue.getActive(),
      queue.getCompleted(),
      queue.getFailed(),
      queue.getDelayed()
    ]);

    stats.push({
      jobType: type,
      waiting: waiting.length,
      active: active.length,
      completed: completed.length,
      failed: failed.length,
      delayed: delayed.length
    });
  }

  return stats;
}

/**
 * Retry failed jobs
 */
export async function retryFailedJobs(jobType: JobType, limit: number = 10): Promise<number> {
  const queue = getQueue(jobType);
  const failedJobs = await queue.getFailed(0, limit - 1);

  let retried = 0;
  for (const job of failedJobs) {
    try {
      await job.retry();
      retried++;
    } catch (error) {
      console.error(`Failed to retry job ${job.id}:`, error);
    }
  }

  return retried;
}

/**
 * Schedule recurring jobs
 */
export async function scheduleRecurringJobs(): Promise<void> {
  // Daily cleanup at 2 AM
  await enqueueJob('cleanup-expired-data', {
    tables: ['idempotency_keys', 'webhook_attempts'],
    cutoffDate: new Date(Date.now() - 7 * 24 * 60 * 60 * 1000) // 7 days ago
  }, {
    repeat: { pattern: '0 2 * * *' } // Daily at 2 AM
  });

  // Daily reconciliation at 6 AM
  await enqueueJob('reconciliation-check', {
    orgId: 'system', // This would be run for each org
    date: new Date(),
    provider: undefined
  }, {
    repeat: { pattern: '0 6 * * *' } // Daily at 6 AM
  });

  console.log('Recurring jobs scheduled');
}

// Helper functions

async function calculateNetPosition(
  tenantDb: any,
  currency: string,
  date: Date
): Promise<bigint> {
  // Calculate net position for settlement
  // This is a simplified version - real implementation would be more complex

  const dayStart = new Date(date);
  dayStart.setHours(0, 0, 0, 0);

  const dayEnd = new Date(date);
  dayEnd.setHours(23, 59, 59, 999);

  const result = await tenantDb.ledgerEntry.aggregate({
    where: {
      account: {
        currency,
        type: 'ASSET',
        code: {
          startsWith: '1010:SAF'
        }
      },
      createdAt: {
        gte: dayStart,
        lte: dayEnd
      }
    },
    _sum: {
      amount: true
    }
  });

  return result._sum.amount || BigInt(0);
}

async function createSettlementEntry(
  tenantDb: any,
  currency: string,
  netPosition: bigint,
  date: Date
): Promise<void> {
  // Create settlement ledger entries
  console.log(`Creating settlement entry: ${currency} ${netPosition} on ${date.toISOString()}`);

  // This would create appropriate ledger entries for settlement
  // Implementation depends on business requirements
}

// Types
export interface QueueStats {
  jobType: JobType;
  waiting: number;
  active: number;
  completed: number;
  failed: number;
  delayed: number;
}