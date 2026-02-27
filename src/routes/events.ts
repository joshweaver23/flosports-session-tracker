import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { WatchEventSchema } from '../types.js';
import { store } from '../services/store.js';

export async function eventsRoutes(app: FastifyInstance): Promise<void> {
  const server = app.withTypeProvider<ZodTypeProvider>();

  server.post('/events', {
    schema: {
      body: WatchEventSchema,
      response: {
        201: z.object({ status: z.literal('ok'), sessionId: z.string() }),
      },
    },
  }, async (request, reply) => {
    store.processEvent(request.body);
    return reply.code(201).send({ status: 'ok', sessionId: request.body.sessionId });
  });

  server.post('/events/batch', {
    schema: {
      body: z.array(WatchEventSchema),
      response: {
        201: z.object({ status: z.literal('ok'), processed: z.number() }),
      },
    },
  }, async (request, reply) => {
    for (const event of request.body) {
      store.processEvent(event);
    }
    return reply.code(201).send({ status: 'ok', processed: request.body.length });
  });
}
