import type { WatchEvent, Session, SessionState } from '../types.js';

const DEFAULT_SESSION_TIMEOUT_MS = 45_000;
const SWEEP_INTERVAL_MS = 10_000;

export class SessionStore {
  private sessions = new Map<string, Session>();
  private sweepTimer: ReturnType<typeof setInterval>;

  constructor(
    private readonly sessionTimeoutMs = DEFAULT_SESSION_TIMEOUT_MS,
  ) {
    this.sweepTimer = setInterval(
      () => this.sweep(),
      SWEEP_INTERVAL_MS,
    );
    this.sweepTimer.unref();
  }

  processEvent(event: WatchEvent): void {
    const {
      sessionId,
      userId,
      eventType,
      eventId,
      receivedAt,
      payload,
    } = event;
    const sportingEventId = payload.eventId;

    let session = this.sessions.get(sessionId);

    if (!session) {
      session = {
        sessionId,
        userId,
        sportingEventId,
        state: 'playing',
        startTime: receivedAt,
        lastSeen: receivedAt,
        eventCount: 0,
        processedEventIds: new Set(),
      };
      this.sessions.set(sessionId, session);
    }

    // Don't process events for ended sessions
    if (session.state === 'ended') {
      return;
    }

    // Deduplicate on top-level eventId
    if (session.processedEventIds.has(eventId)) {
      return;
    }
    session.processedEventIds.add(eventId);

    session.lastSeen = receivedAt;
    session.eventCount++;
    session.state = this.nextState(session.state, eventType);
  }

  private nextState(
    current: SessionState,
    eventType: WatchEvent['eventType'],
  ): SessionState {
    switch (eventType) {
      case 'start':
      case 'resume':
        return 'playing';
      case 'seek':
      case 'quality_change':
      case 'heartbeat':
        return current; // preserve state — these confirm activity, do not change it
      case 'pause':
        return 'paused';
      case 'buffer_start':
        return 'buffering';
      case 'buffer_end':
        return 'playing';
      case 'end':
        return 'ended';
    }
  }

  getActiveViewerCount(sportingEventId: string): number {
    const now = Date.now();
    let count = 0;
    for (const session of this.sessions.values()) {
      if (
        session.sportingEventId === sportingEventId &&
        session.state !== 'ended' &&
        now - new Date(session.lastSeen).getTime() <
          this.sessionTimeoutMs
      ) {
        count++;
      }
    }
    return count;
  }

  getSession(sessionId: string): Session | undefined {
    return this.sessions.get(sessionId);
  }

  private sweep(): void {
    const now = Date.now();
    for (const [sessionId, session] of this.sessions) {
      const age = now - new Date(session.lastSeen).getTime();
      if (session.state === 'ended' || age >= this.sessionTimeoutMs) {
        this.sessions.delete(sessionId);
      }
    }
  }

  destroy(): void {
    clearInterval(this.sweepTimer);
  }
}
