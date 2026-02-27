import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { store } from '../services/store.js';

export async function sessionsRoutes(app: FastifyInstance): Promise<void> {
  const server = app.withTypeProvider<ZodTypeProvider>();

  server.get('/sessions/:sessionId', {
    schema: {
      params: z.object({ sessionId: z.string() }),
      response: {
        200: z.object({
          sessionId: z.string(),
          userId: z.string(),
          eventId: z.string(),
          state: z.enum(['playing', 'paused', 'buffering', 'ended']),
          startTime: z.string(),
          lastSeen: z.string(),
          durationSeconds: z.number(),
          eventCount: z.number(),
        }),
        404: z.object({ error: z.string() }),
      },
    },
  }, async (request, reply) => {
    const session = store.getSession(request.params.sessionId);
    if (!session) {
      return reply.code(404).send({ error: 'Session not found' });
    }
    const durationSeconds = Math.floor(
      (new Date(session.lastSeen).getTime() - new Date(session.startTime).getTime()) / 1000
    );
    return reply.send({
      sessionId: session.sessionId,
      userId: session.userId,
      eventId: session.sportingEventId,
      state: session.state,
      startTime: session.startTime,
      lastSeen: session.lastSeen,
      durationSeconds,
      eventCount: session.eventCount,
    });
  });
}
