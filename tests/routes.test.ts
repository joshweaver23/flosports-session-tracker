import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import Fastify from 'fastify';
import { serializerCompiler, validatorCompiler } from 'fastify-type-provider-zod';
import sensible from '@fastify/sensible';
import type { FastifyInstance } from 'fastify';
import { eventsRoutes } from '../src/routes/events.js';
import { sessionsRoutes } from '../src/routes/sessions.js';
import { viewersRoutes } from '../src/routes/viewers.js';

async function buildApp(): Promise<FastifyInstance> {
  const app = Fastify({ logger: false });
  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);
  await app.register(sensible);
  await app.register(eventsRoutes);
  await app.register(sessionsRoutes);
  await app.register(viewersRoutes);
  await app.ready();
  return app;
}

let app: FastifyInstance;
let counter = 0;

function uid(prefix = 'id') {
  return `${prefix}-${++counter}`;
}

function makeBody(overrides: Record<string, unknown> = {}) {
  const now = new Date().toISOString();
  return {
    sessionId: uid('sess'),
    userId: uid('user'),
    eventType: 'start',
    eventId: uid('evt'),
    eventTimestamp: now,
    receivedAt: now,
    payload: { eventId: uid('sport') },
    ...overrides,
  };
}

beforeAll(async () => {
  app = await buildApp();
});

afterAll(async () => {
  await app.close();
});

describe('POST /events', () => {
  it('returns 201 with { status: "ok", sessionId } on valid event', async () => {
    const body = makeBody();
    const res = await app.inject({ method: 'POST', url: '/events', payload: body });
    expect(res.statusCode).toBe(201);
    const json = res.json();
    expect(json.status).toBe('ok');
    expect(json.sessionId).toBe(body.sessionId);
  });

  it('returns 400 on missing required fields', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/events',
      payload: { sessionId: 'only-this-field' },
    });
    expect(res.statusCode).toBe(400);
  });

  it('returns 400 on invalid eventType', async () => {
    const body = makeBody({ eventType: 'not_a_real_type' });
    const res = await app.inject({ method: 'POST', url: '/events', payload: body });
    expect(res.statusCode).toBe(400);
  });
});

describe('POST /events/batch', () => {
  it('returns 201 with { status: "ok", processed: N } for N valid events', async () => {
    const events = [makeBody(), makeBody(), makeBody()];
    const res = await app.inject({ method: 'POST', url: '/events/batch', payload: events });
    expect(res.statusCode).toBe(201);
    const json = res.json();
    expect(json.status).toBe('ok');
    expect(json.processed).toBe(3);
  });

  it('processes all events in the batch, not just the first', async () => {
    const sportId = uid('sport');
    const events = [
      makeBody({ payload: { eventId: sportId } }),
      makeBody({ payload: { eventId: sportId } }),
    ];
    await app.inject({ method: 'POST', url: '/events/batch', payload: events });
    const res = await app.inject({ method: 'GET', url: `/events/${sportId}/viewers` });
    expect(res.json().activeViewers).toBe(2);
  });
});

describe('GET /events/:eventId/viewers', () => {
  it('returns correct activeViewers count', async () => {
    const sportId = uid('sport');
    await app.inject({ method: 'POST', url: '/events', payload: makeBody({ payload: { eventId: sportId } }) });
    await app.inject({ method: 'POST', url: '/events', payload: makeBody({ payload: { eventId: sportId } }) });
    const res = await app.inject({ method: 'GET', url: `/events/${sportId}/viewers` });
    expect(res.statusCode).toBe(200);
    const json = res.json();
    expect(json.activeViewers).toBe(2);
    expect(json.eventId).toBe(sportId);
  });

  it('returns 0 for an eventId with no active sessions', async () => {
    const res = await app.inject({ method: 'GET', url: `/events/${uid('nobody')}/viewers` });
    expect(res.statusCode).toBe(200);
    expect(res.json().activeViewers).toBe(0);
  });
});

describe('GET /sessions/:sessionId', () => {
  it('returns correct session shape on valid sessionId', async () => {
    const t1 = new Date('2024-06-01T00:00:00.000Z').toISOString();
    const t2 = new Date('2024-06-01T00:01:00.000Z').toISOString(); // 60s later
    const sessId = uid('sess');
    const sportId = uid('sport');

    await app.inject({
      method: 'POST', url: '/events',
      payload: {
        sessionId: sessId, userId: 'user-1', eventType: 'start',
        eventId: uid('evt'), eventTimestamp: t1, receivedAt: t1,
        payload: { eventId: sportId },
      },
    });
    await app.inject({
      method: 'POST', url: '/events',
      payload: {
        sessionId: sessId, userId: 'user-1', eventType: 'heartbeat',
        eventId: uid('evt'), eventTimestamp: t2, receivedAt: t2,
        payload: { eventId: sportId },
      },
    });

    const res = await app.inject({ method: 'GET', url: `/sessions/${sessId}` });
    expect(res.statusCode).toBe(200);
    const json = res.json();
    expect(json.sessionId).toBe(sessId);
    expect(json.userId).toBe('user-1');
    expect(json.eventId).toBe(sportId);
    expect(json.state).toBe('playing');
    expect(json.eventCount).toBe(2);
    expect(json.durationSeconds).toBe(60);
  });

  it('returns 404 for unknown sessionId', async () => {
    const res = await app.inject({ method: 'GET', url: `/sessions/${uid('unknown')}` });
    expect(res.statusCode).toBe(404);
  });
});
