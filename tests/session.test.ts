import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { SessionStore } from '../src/services/SessionStore.js';
import type { WatchEvent } from '../src/types.js';

const SHORT_TIMEOUT = 200;

function makeEvent(overrides: Partial<WatchEvent> = {}): WatchEvent {
  const now = new Date().toISOString();
  return {
    sessionId: 'test-session',
    userId: 'user-1',
    eventType: 'start',
    eventId: 'evt-1',
    eventTimestamp: now,
    receivedAt: now,
    payload: { eventId: 'sporting-event-1' },
    ...overrides,
  };
}

describe('SessionStore', () => {
  let store: SessionStore;

  beforeEach(() => {
    store = new SessionStore(SHORT_TIMEOUT);
  });

  afterEach(() => {
    store.destroy();
  });

  describe('Session lifecycle', () => {
    it('creates a new session in playing state on start event', () => {
      store.processEvent(makeEvent());
      const session = store.getSession('test-session');
      expect(session).toBeDefined();
      expect(session!.state).toBe('playing');
    });

    it('marks session as ended on end event', () => {
      store.processEvent(makeEvent({ eventId: 'e1' }));
      store.processEvent(makeEvent({ eventType: 'end', eventId: 'e2' }));
      expect(store.getSession('test-session')!.state).toBe('ended');
    });

    it('expires session after timeout without heartbeat', () => {
      const pastTime = new Date(Date.now() - SHORT_TIMEOUT - 50).toISOString();
      store.processEvent(makeEvent({ receivedAt: pastTime }));
      expect(store.getActiveViewerCount('sporting-event-1')).toBe(0);
    });

    it('keeps session active while receiving heartbeats within timeout', () => {
      const pastTime = new Date(Date.now() - SHORT_TIMEOUT - 50).toISOString();
      store.processEvent(makeEvent({ eventId: 'e1', receivedAt: pastTime }));
      store.processEvent(makeEvent({ eventType: 'heartbeat', eventId: 'e2', receivedAt: new Date().toISOString() }));
      expect(store.getActiveViewerCount('sporting-event-1')).toBe(1);
    });

    it('does not resurrect ended session on heartbeat', () => {
      const now = new Date().toISOString();
      store.processEvent(makeEvent({ eventId: 'e1', receivedAt: now }));
      store.processEvent(makeEvent({ eventType: 'end', eventId: 'e2', receivedAt: now }));
      store.processEvent(makeEvent({ eventType: 'heartbeat', eventId: 'e3', receivedAt: now }));
      expect(store.getSession('test-session')!.state).toBe('ended');
    });
  });

  describe('State transitions', () => {
    beforeEach(() => {
      store.processEvent(makeEvent({ eventId: 'e-start' }));
    });

    it('pause → paused', () => {
      store.processEvent(makeEvent({ eventType: 'pause', eventId: 'e-pause' }));
      expect(store.getSession('test-session')!.state).toBe('paused');
    });

    it('resume → playing', () => {
      store.processEvent(makeEvent({ eventType: 'pause', eventId: 'e-pause' }));
      store.processEvent(makeEvent({ eventType: 'resume', eventId: 'e-resume' }));
      expect(store.getSession('test-session')!.state).toBe('playing');
    });

    it('buffer_start → buffering', () => {
      store.processEvent(makeEvent({ eventType: 'buffer_start', eventId: 'e-buf' }));
      expect(store.getSession('test-session')!.state).toBe('buffering');
    });

    it('buffer_end → playing', () => {
      store.processEvent(makeEvent({ eventType: 'buffer_start', eventId: 'e-buf' }));
      store.processEvent(makeEvent({ eventType: 'buffer_end', eventId: 'e-buf-end' }));
      expect(store.getSession('test-session')!.state).toBe('playing');
    });

    it('end → ended', () => {
      store.processEvent(makeEvent({ eventType: 'end', eventId: 'e-end' }));
      expect(store.getSession('test-session')!.state).toBe('ended');
    });
  });

  describe('Deduplication', () => {
    it('duplicate eventId does not change state or increment eventCount', () => {
      store.processEvent(makeEvent({ eventId: 'evt-dup' }));
      const countBefore = store.getSession('test-session')!.eventCount;
      store.processEvent(makeEvent({ eventType: 'pause', eventId: 'evt-dup' }));
      const session = store.getSession('test-session')!;
      expect(session.eventCount).toBe(countBefore);
      expect(session.state).toBe('playing'); // pause was deduplicated
    });

    it('two different eventIds on same session both process', () => {
      store.processEvent(makeEvent({ eventId: 'evt-1' }));
      store.processEvent(makeEvent({ eventType: 'pause', eventId: 'evt-2' }));
      const session = store.getSession('test-session')!;
      expect(session.eventCount).toBe(2);
      expect(session.state).toBe('paused');
    });
  });

  describe('Viewer count', () => {
    it('counts multiple sessions watching the same sporting event', () => {
      store.processEvent(makeEvent({ sessionId: 'sess-a', eventId: 'e1' }));
      store.processEvent(makeEvent({ sessionId: 'sess-b', eventId: 'e2' }));
      expect(store.getActiveViewerCount('sporting-event-1')).toBe(2);
    });

    it('session on a different eventId does not affect the count', () => {
      store.processEvent(makeEvent({ sessionId: 'sess-a', eventId: 'e1' }));
      store.processEvent(makeEvent({
        sessionId: 'sess-b',
        eventId: 'e2',
        payload: { eventId: 'sporting-event-OTHER' },
      }));
      expect(store.getActiveViewerCount('sporting-event-1')).toBe(1);
    });

    it('expired session is not counted', () => {
      const pastTime = new Date(Date.now() - SHORT_TIMEOUT - 50).toISOString();
      store.processEvent(makeEvent({ receivedAt: pastTime }));
      expect(store.getActiveViewerCount('sporting-event-1')).toBe(0);
    });

    it('ended session is not counted', () => {
      store.processEvent(makeEvent({ eventId: 'e1' }));
      store.processEvent(makeEvent({ eventType: 'end', eventId: 'e2' }));
      expect(store.getActiveViewerCount('sporting-event-1')).toBe(0);
    });
  });

  describe('getSession', () => {
    it('returns correct sessionId, userId, eventId, state, and eventCount', () => {
      store.processEvent(makeEvent({ eventId: 'e1' }));
      const session = store.getSession('test-session')!;
      expect(session.sessionId).toBe('test-session');
      expect(session.userId).toBe('user-1');
      expect(session.sportingEventId).toBe('sporting-event-1');
      expect(session.state).toBe('playing');
      expect(session.eventCount).toBe(1);
    });

    it('returns undefined for unknown sessionId', () => {
      expect(store.getSession('does-not-exist')).toBeUndefined();
    });

    it('durationSeconds reflects time between startTime and lastSeen', () => {
      const t1 = new Date('2024-01-01T00:00:00.000Z').toISOString();
      const t2 = new Date('2024-01-01T00:01:00.000Z').toISOString(); // 60s later
      store.processEvent(makeEvent({ eventId: 'e1', receivedAt: t1 }));
      store.processEvent(makeEvent({ eventType: 'heartbeat', eventId: 'e2', receivedAt: t2 }));
      const session = store.getSession('test-session')!;
      expect(session.startTime).toBe(t1);
      expect(session.lastSeen).toBe(t2);
      const durationSeconds = Math.floor(
        (new Date(session.lastSeen).getTime() - new Date(session.startTime).getTime()) / 1000
      );
      expect(durationSeconds).toBe(60);
    });
  });
});
