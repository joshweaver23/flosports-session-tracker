import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { store } from '../services/store.js';

export async function viewersRoutes(app: FastifyInstance): Promise<void> {
  const server = app.withTypeProvider<ZodTypeProvider>();

  server.get('/events/:eventId/viewers', {
    schema: {
      params: z.object({ eventId: z.string() }),
      response: {
        200: z.object({
          eventId: z.string(),
          activeViewers: z.number(),
        }),
      },
    },
  }, async (request, reply) => {
    const { eventId } = request.params;
    const activeViewers = store.getActiveViewerCount(eventId);
    return reply.send({ eventId, activeViewers });
  });
}
