import { PrismaClient } from '@prisma/client';
import { enqueueJob } from '@/src/lib/queue/client';
import type { DomainEvent, EventType, EventHandler } from '@/src/types/events';

/**
 * In-memory event handlers registry
 */
const eventHandlers: Map<EventType, Set<EventHandler>> = new Map();

/**
 * Event emission statistics
 */
interface EventStats {
  totalEmitted: number;
  lastEmitted: Date | null;
  errors: number;
}

const eventStats: Map<EventType, EventStats> = new Map();

/**
 * Emit a domain event
 * This function persists the event and triggers all registered handlers
 */
export async function emitEvent<T extends EventType>(
  eventType: T,
  eventData: DomainEvent<T>['data'],
  options: {
    orgId?: string;
    persist?: boolean;
    async?: boolean;
    priority?: 'low' | 'normal' | 'high';
  } = {}
): Promise<void> {
  const {
    orgId,
    persist = true,
    async = true,
    priority = 'normal'
  } = options;
  
  const event: DomainEvent<T> = {
    id: crypto.randomUUID(),
    type: eventType,
    data: eventData,
    orgId: orgId || (eventData as any).orgId,
    timestamp: new Date(),
    version: '1.0'
  };
  
  try {
    // 1. Persist event if requested
    if (persist && event.orgId) {
      await persistEvent(event);
    }
    
    // 2. Process handlers
    if (async) {
      // Queue for background processing
      await enqueueJob('process-domain-event', {
        event,
        priority
      });
    } else {
      // Process synchronously
      await processEventHandlers(event);
    }
    
    // 3. Update statistics
    updateEventStats(eventType);
    
  } catch (error) {
    console.error(`Failed to emit event ${eventType}:`, error);
    
    // Update error statistics
    const stats = eventStats.get(eventType);
    if (stats) {
      stats.errors++;
    }
    
    // Don't throw - event emission should not break the main flow
  }
}

/**
 * Register an event handler
 */
export function registerEventHandler<T extends EventType>(
  eventType: T,
  handler: EventHandler<T>
): void {
  if (!eventHandlers.has(eventType)) {
    eventHandlers.set(eventType, new Set());
  }
  
  eventHandlers.get(eventType)!.add(handler as EventHandler);
}

/**
 * Unregister an event handler
 */
export function unregisterEventHandler<T extends EventType>(
  eventType: T,
  handler: EventHandler<T>
): void {
  const handlers = eventHandlers.get(eventType);
  if (handlers) {
    handlers.delete(handler as EventHandler);
  }
}

/**
 * Process all handlers for an event
 */
export async function processEventHandlers(event: DomainEvent): Promise<void> {
  const handlers = eventHandlers.get(event.type);
  if (!handlers || handlers.size === 0) {
    return;
  }
  
  // Process all handlers in parallel
  const promises = Array.from(handlers).map(async (handler) => {
    try {
      await handler(event);
    } catch (error) {
      console.error(`Handler failed for event ${event.type}:`, error);
      // Continue processing other handlers even if one fails
    }
  });
  
  await Promise.allSettled(promises);
}

/**
 * Persist event to database
 */
async function persistEvent(event: DomainEvent): Promise<void> {
  // This would typically use a separate event store
  // For now, we'll use a simple table in the main database
  
  const prisma = new PrismaClient();
  
  try {
    await prisma.auditLog.create({
      data: {
        orgId: event.orgId!,
        action: `event.${event.type}`,
        actor: 'system',
        actorType: 'system',
        resourceType: 'event',
        resourceId: event.id,
        newValues: {
          eventType: event.type,
          eventData: event.data,
          timestamp: event.timestamp,
          version: event.version
        },
        metadata: {
          eventId: event.id,
          isSystemEvent: true
        }
      }
    });
  } finally {
    await prisma.$disconnect();
  }
}

/**
 * Update event emission statistics
 */
function updateEventStats(eventType: EventType): void {
  const existing = eventStats.get(eventType) || {
    totalEmitted: 0,
    lastEmitted: null,
    errors: 0
  };
  
  existing.totalEmitted++;
  existing.lastEmitted = new Date();
  
  eventStats.set(eventType, existing);
}

/**
 * Get event emission statistics
 */
export function getEventStats(): Map<EventType, EventStats> {
  return new Map(eventStats);
}

/**
 * Built-in event handlers
 */

// Webhook fanout handler
registerEventHandler('ledger.transaction.posted', async (event) => {
  await enqueueJob('webhook-fanout', {
    eventType: event.type,
    eventData: event.data,
    orgId: event.orgId
  });
});

registerEventHandler('wallet.balance.updated', async (event) => {
  await enqueueJob('webhook-fanout', {
    eventType: event.type,
    eventData: event.data,
    orgId: event.orgId
  });
});

registerEventHandler('transfer.completed', async (event) => {
  await enqueueJob('webhook-fanout', {
    eventType: event.type,
    eventData: event.data,
    orgId: event.orgId
  });
});

registerEventHandler('transfer.failed', async (event) => {
  await enqueueJob('webhook-fanout', {
    eventType: event.type,
    eventData: event.data,
    orgId: event.orgId
  });
});

// Balance recalculation handler
registerEventHandler('ledger.transaction.posted', async (event) => {
  const { metadata } = event.data;
  
  // If this transaction affects wallets, trigger balance updates
  if (metadata?.fromWalletId) {
    await enqueueJob('update-wallet-balance', {
      walletId: metadata.fromWalletId,
      orgId: event.orgId
    });
  }
  
  if (metadata?.toWalletId) {
    await enqueueJob('update-wallet-balance', {
      walletId: metadata.toWalletId,
      orgId: event.orgId
    });
  }
});

// Compliance monitoring handler
registerEventHandler('transfer.completed', async (event) => {
  const { amount, currency } = event.data;
  
  // Flag large transactions for compliance review
  if (amount >= 1000000) { // $10,000+ equivalent
    await enqueueJob('compliance-review', {
      transferId: event.data.transferId,
      amount,
      currency,
      reason: 'large_amount',
      orgId: event.orgId
    });
  }
});

// Risk scoring handler
registerEventHandler('transfer.completed', async (event) => {
  await enqueueJob('update-risk-score', {
    fromWalletId: event.data.fromWalletId,
    toWalletId: event.data.toWalletId,
    amount: event.data.amount,
    orgId: event.orgId
  });
});

/**
 * Event replay functionality for debugging/recovery
 */
export async function replayEvents(
  orgId: string,
  fromTimestamp: Date,
  toTimestamp?: Date,
  eventTypes?: EventType[]
): Promise<number> {
  const prisma = new PrismaClient();
  
  try {
    const where: any = {
      orgId,
      action: {
        startsWith: 'event.'
      },
      createdAt: {
        gte: fromTimestamp
      }
    };
    
    if (toTimestamp) {
      where.createdAt.lte = toTimestamp;
    }
    
    if (eventTypes && eventTypes.length > 0) {
      where.action = {
        in: eventTypes.map(type => `event.${type}`)
      };
    }
    
    const events = await prisma.auditLog.findMany({
      where,
      orderBy: { createdAt: 'asc' }
    });
    
    let replayedCount = 0;
    
    for (const eventRecord of events) {
      try {
        const eventData = eventRecord.newValues as any;
        const event: DomainEvent = {
          id: eventRecord.metadata?.eventId || crypto.randomUUID(),
          type: eventData.eventType,
          data: eventData.eventData,
          orgId,
          timestamp: eventData.timestamp,
          version: eventData.version || '1.0'
        };
        
        // Process handlers for replayed event
        await processEventHandlers(event);
        replayedCount++;
        
      } catch (error) {
        console.error(`Failed to replay event ${eventRecord.id}:`, error);
      }
    }
    
    return replayedCount;
    
  } finally {
    await prisma.$disconnect();
  }
}

/**
 * Server-Sent Events (SSE) stream for real-time updates
 */
export class EventStream {
  private connections: Set<EventStreamConnection> = new Set();
  
  addConnection(connection: EventStreamConnection): void {
    this.connections.add(connection);
    
    // Clean up closed connections
    connection.onClose(() => {
      this.connections.delete(connection);
    });
  }
  
  broadcast(event: DomainEvent): void {
    const eventData = {
      id: event.id,
      type: event.type,
      data: event.data,
      timestamp: event.timestamp.toISOString()
    };
    
    // Filter connections by organization
    const orgConnections = Array.from(this.connections).filter(
      conn => conn.orgId === event.orgId
    );
    
    orgConnections.forEach(connection => {
      try {
        connection.send(eventData);
      } catch (error) {
        console.error('Failed to send SSE event:', error);
        this.connections.delete(connection);
      }
    });
  }
  
  getConnectionCount(orgId?: string): number {
    if (orgId) {
      return Array.from(this.connections).filter(conn => conn.orgId === orgId).length;
    }
    return this.connections.size;
  }
}

export interface EventStreamConnection {
  orgId: string;
  send(data: any): void;
  onClose(callback: () => void): void;
}

// Global event stream instance
export const globalEventStream = new EventStream();

// Register SSE broadcast handler
registerEventHandler('wallet.balance.updated', async (event) => {
  globalEventStream.broadcast(event);
});

registerEventHandler('transfer.completed', async (event) => {
  globalEventStream.broadcast(event);
});

registerEventHandler('transfer.failed', async (event) => {
  globalEventStream.broadcast(event);
});

/**
 * Event filtering and subscription management
 */
export class EventSubscription {
  private filters: EventFilter[] = [];
  
  constructor(
    private orgId: string,
    private handler: (event: DomainEvent) => void
  ) {}
  
  addFilter(filter: EventFilter): this {
    this.filters.push(filter);
    return this;
  }
  
  processEvent(event: DomainEvent): void {
    // Check if event matches all filters
    const matches = this.filters.every(filter => this.matchesFilter(event, filter));
    
    if (matches) {
      this.handler(event);
    }
  }
  
  private matchesFilter(event: DomainEvent, filter: EventFilter): boolean {
    if (filter.eventTypes && !filter.eventTypes.includes(event.type)) {
      return false;
    }
    
    if (filter.orgId && filter.orgId !== event.orgId) {
      return false;
    }
    
    if (filter.dataFilter) {
      return filter.dataFilter(event.data);
    }
    
    return true;
  }
}

export interface EventFilter {
  eventTypes?: EventType[];
  orgId?: string;
  dataFilter?: (data: any) => boolean;
}

/**
 * Event metrics and monitoring
 */
export function getEventMetrics(): {
  totalEvents: number;
  eventsByType: Record<string, number>;
  errorRate: number;
  lastHourEvents: number;
} {
  const stats = Array.from(eventStats.entries());
  const totalEvents = stats.reduce((sum, [, stat]) => sum + stat.totalEmitted, 0);
  const totalErrors = stats.reduce((sum, [, stat]) => sum + stat.errors, 0);
  
  const eventsByType: Record<string, number> = {};
  stats.forEach(([type, stat]) => {
    eventsByType[type] = stat.totalEmitted;
  });
  
  const oneHourAgo = new Date(Date.now() - 60 * 60 * 1000);
  const lastHourEvents = stats.reduce((count, [, stat]) => {
    return count + (stat.lastEmitted && stat.lastEmitted > oneHourAgo ? 1 : 0);
  }, 0);
  
  return {
    totalEvents,
    eventsByType,
    errorRate: totalEvents > 0 ? totalErrors / totalEvents : 0,
    lastHourEvents
  };
}