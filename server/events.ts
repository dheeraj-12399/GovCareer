import type { Response } from 'express';

export type LiveEventType =
  | 'connected'
  | 'opportunities_changed'
  | 'opportunity_expired'
  | 'sources_changed'
  | 'notification_created'
  | 'exams_changed'
  | 'scheduler_status'
  | 'releases_changed';

export interface LiveEventPayload {
  type: LiveEventType;
  data?: Record<string, unknown>;
  timestamp: string;
}

interface SseClient {
  id: number;
  res: Response;
  userId?: string;
}

const clients = new Map<number, SseClient>();
let nextId = 1;

export function addSseClient(res: Response, userId?: string): () => void {
  const id = nextId++;
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders?.();

  clients.set(id, { id, res, userId });

  const hello: LiveEventPayload = {
    type: 'connected',
    data: { clientId: id, activeConnections: clients.size },
    timestamp: new Date().toISOString(),
  };
  res.write(`event: ${hello.type}\ndata: ${JSON.stringify(hello)}\n\n`);

  const heartbeat = setInterval(() => {
    try {
      res.write(`: ping ${Date.now()}\n\n`);
    } catch {
      cleanup();
    }
  }, 25_000);

  const cleanup = () => {
    clearInterval(heartbeat);
    clients.delete(id);
  };

  return cleanup;
}

export function broadcastEvent(
  type: LiveEventType,
  data: Record<string, unknown> = {},
  targetUserId?: string
): void {
  const payload: LiveEventPayload = {
    type,
    data,
    timestamp: new Date().toISOString(),
  };
  const message = `event: ${type}\ndata: ${JSON.stringify(payload)}\n\n`;

  for (const [id, client] of clients) {
    if (targetUserId && targetUserId !== 'ALL' && client.userId !== targetUserId) {
      continue;
    }
    try {
      client.res.write(message);
    } catch {
      clients.delete(id);
    }
  }
}

export function getActiveSseCount(): number {
  return clients.size;
}
