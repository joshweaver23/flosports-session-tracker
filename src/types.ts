import { z } from 'zod';

export const EventTypeSchema = z.enum([
  'start', 'heartbeat', 'pause', 'resume', 'seek',
  'quality_change', 'buffer_start', 'buffer_end', 'end',
]);

export const EventPayloadSchema = z.object({
  eventId: z.string(),
  position: z.number().optional(),
  quality: z.string().optional(),
});

export const WatchEventSchema = z.object({
  sessionId: z.string(),
  userId: z.string(),
  eventType: EventTypeSchema,
  eventId: z.string(),
  eventTimestamp: z.string(),
  receivedAt: z.string(),
  payload: EventPayloadSchema,
});

export type EventType = z.infer<typeof EventTypeSchema>;
export type WatchEvent = z.infer<typeof WatchEventSchema>;

export type SessionState = 'playing' | 'paused' | 'buffering' | 'ended';

export interface Session {
  sessionId: string;
  userId: string;
  sportingEventId: string;
  state: SessionState;
  startTime: string;
  lastSeen: string;
  eventCount: number;
  processedEventIds: Set<string>;
}
