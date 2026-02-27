# FloSports Watch Session Tracker

A real-time watch session tracking service that ingests player events, maintains session state, and answers queries about active viewer counts for sporting events.

---

## Overview

Players emit events as they watch content — start, heartbeat, pause, resume, seek, quality changes, buffering, end. This service ingests those events, derives a session state machine for each viewer, and exposes two query surfaces:

- **How many people are actively watching a given sporting event right now?**
- **What is the current state of a specific watch session?**

Sessions expire automatically after 45 seconds of heartbeat silence (1.5x the expected 30s client heartbeat interval), or immediately when an `end` event arrives. Deduplication is handled at the event level via an `eventId` field, making the ingest endpoints safe to call multiple times for the same event.

---

## Getting Started

### Prerequisites

- Node.js 20+
- npm

### Installation

```bash
npm install
```

### Start the server

```bash
npm start
```

The server binds to `0.0.0.0:3000` by default. Set `PORT` to override:

```bash
PORT=8080 npm start
```

### Run tests

```bash
npm test
```

### Run the manual smoke test

Start the server in one terminal, then in another:

```bash
bash manual-test.sh
```

The script walks through a full lifecycle: start → heartbeat → pause → batch ingest → end → viewer count → session lookup → 404 check. Requires `curl` and `jq`.

---

## API Reference

All request and response bodies are JSON. Validation errors return `400` with Fastify's standard error shape.

---

### `POST /events`

Ingest a single watch event.

**Request body**

```json
{
  "sessionId": "string",
  "userId": "string",
  "eventType": "start | heartbeat | pause | resume | seek | quality_change | buffer_start | buffer_end | end",
  "eventId": "string",
  "eventTimestamp": "string (ISO 8601)",
  "receivedAt": "string (ISO 8601)",
  "payload": {
    "eventId": "string",
    "position": "number (optional)",
    "quality": "string (optional)"
  }
}
```

`payload.eventId` is the sporting event identifier — the thing multiple sessions are watching simultaneously. The top-level `eventId` uniquely identifies this individual event emission and is used for deduplication.

**Response `201`**

```json
{
  "status": "ok",
  "sessionId": "string"
}
```

---

### `POST /events/batch`

Ingest an array of events in a single request. The body is an array of the same shape as `POST /events`.

The entire batch is validated before any events are processed. If any event fails schema validation, the request returns `400` and nothing is written.

**Request body**: `WatchEvent[]`

**Response `201`**

```json
{
  "status": "ok",
  "processed": 3
}
```

---

### `GET /events/:eventId/viewers`

Returns the count of sessions currently active for a sporting event. A session is active if its state is not `ended` and its `lastSeen` timestamp is within the 45-second timeout window.

**Response `200`**

```json
{
  "eventId": "string",
  "activeViewers": 2
}
```

Returns `{ "activeViewers": 0 }` for unknown `eventId` values — not a 404.

---

### `GET /sessions/:sessionId`

Returns the current state and metadata for a specific watch session.

**Response `200`**

```json
{
  "sessionId": "string",
  "userId": "string",
  "eventId": "string",
  "state": "playing | paused | buffering | ended",
  "startTime": "string (ISO 8601)",
  "lastSeen": "string (ISO 8601)",
  "durationSeconds": 120,
  "eventCount": 7
}
```

**Response `404`**

```json
{ "error": "Session not found" }
```

Sessions are fully removed from memory after expiry, so a previously valid `sessionId` will 404 once the session has been swept.

---

## Architecture & Design

### Session storage

Sessions live in a `Map<string, Session>` inside a singleton `SessionStore` instance. There is no database. Each session holds:

- `sessionId`, `userId`, `sportingEventId` — identifiers
- `state` — current state machine position
- `startTime`, `lastSeen` — ISO timestamps derived from `receivedAt`
- `eventCount` — total deduplicated events processed
- `processedEventIds` — a `Set<string>` for deduplication

### Expiry mechanism

A background `setInterval` runs every 10 seconds and deletes any session where `lastSeen` is older than `SESSION_TIMEOUT_MS` (45,000ms) or where `state === 'ended'`. The timer is `.unref()`'d so it doesn't keep the Node.js process alive in tests.

The viewer count query (`getActiveViewerCount`) also checks the timeout inline, without waiting for the sweep, so it never returns a stale count for an expired session that hasn't been collected yet.

### Why in-memory for v1

The ask was a functional proof of concept. An in-memory `Map` eliminates infrastructure dependencies, makes the code trivially testable with short timeouts, and is sufficient for a single-process demonstration. The trade-offs are covered in the section below.

### State machine

Each incoming `eventType` drives a transition in `nextState()`:

| Event            | From any state | Result        |
| ---------------- | -------------- | ------------- |
| `start`          | —              | `playing`     |
| `resume`         | `paused`       | `playing`     |
| `buffer_end`     | `buffering`    | `playing`     |
| `pause`          | `playing`      | `paused`      |
| `buffer_start`   | `playing`      | `buffering`   |
| `end`            | any            | `ended`       |
| `heartbeat`      | any            | _(unchanged)_ |
| `seek`           | any            | _(unchanged)_ |
| `quality_change` | any            | _(unchanged)_ |

`ended` is terminal — subsequent events on the same `sessionId` are silently ignored, preventing a late-arriving heartbeat from resurrecting a closed session.

---

## Assumptions

### What "active" means (45-second window)

A session is active if it has received an event within the last 45 seconds. The client is expected to emit heartbeats every 30 seconds; 45 seconds is 1.5x that interval, giving one missed heartbeat before a session is considered dropped. This mirrors the convention used by most media player SDKs — tight enough to clean up genuinely dead sessions, loose enough to tolerate a single delayed delivery.

### `receivedAt` vs `eventTimestamp`

`receivedAt` is the server-assigned arrival time; `eventTimestamp` is what the client claims. Client clocks drift, and mobile clients can queue events while offline and emit them in bursts on reconnect. Using `receivedAt` for all timing decisions (session expiry, `startTime`, `lastSeen`) means the server's view of session liveness is based on actual ingestion time, not client-reported time. `eventTimestamp` is stored on the event schema and available for downstream analytics but not used by the session logic.

### `durationSeconds` calculation

`durationSeconds` is `floor((lastSeen - startTime) / 1000)`. It reflects elapsed wall-clock time between first and last received event for the session. It does **not** subtract paused or buffering intervals — it's a watch session duration, not a play-time metric. The distinction matters for analytics but not for the viewer count query this service is primarily serving.

### All-or-nothing batch validation

The batch endpoint validates all events against the schema before processing any of them. If one event in a batch of 100 is malformed, the entire batch is rejected with `400`. The alternative — partial processing — creates a partial-write problem: the caller can't tell which events succeeded, and retrying the batch would duplicate the ones that did. Reject-all forces the caller to fix the bad event and resubmit cleanly.

### `seek` and `quality_change` preserve state

A seek while paused should leave the session paused. A quality change during buffering should leave it buffering. These events confirm activity without implying a state change, so `nextState` returns `current` for both. The same logic applies to `heartbeat`.

### `end` immediately expires

When an `end` event is processed, `state` is set to `ended` immediately. The sweep timer will eventually remove the record from memory, but `getActiveViewerCount` excludes `ended` sessions inline, so the viewer count drops to zero without waiting for the next sweep cycle.

### Full removal on expiry

Expired and ended sessions are deleted from the `Map`, not marked inactive. This is a deliberate memory management choice — a long-running process serving millions of sessions would otherwise accumulate dead records indefinitely. The consequence is that `GET /sessions/:sessionId` returns `404` for expired sessions rather than returning a tombstone.

---

## Trade-offs & Known Limitations

### In-memory storage

The obvious problems:

- **Process restart** wipes all session state. Any sessions in flight are gone; viewer counts reset to zero.
- **Multi-instance deployment** means each process has its own isolated store. A load balancer distributing requests across two instances will produce incorrect viewer counts unless session affinity is enforced. Session affinity is operationally fragile and doesn't survive rolling deploys.
- **Memory growth**: `processedEventIds` per session is unbounded. A session that runs for hours with thousands of events accumulates a large `Set`. In practice this is bounded by session lifetime and event rate, but it's worth monitoring.

### No message queue

Events arrive directly over HTTP. If the service is overloaded, restarting, or deploying, events are dropped — there's no buffer. For a live sporting event with 50,000 concurrent viewers, a 10-second outage means 10 seconds of missed heartbeats. Sessions may appear to expire even though viewers are still watching.

### `durationSeconds` doesn't account for paused time

As noted above, `durationSeconds` is a wall-clock duration. A viewer who paused for 10 minutes in the middle of a match will show a higher `durationSeconds` than their actual engaged watch time. This is fine for session tracking but unsuitable as a billing or engagement metric without post-processing.

### Batch all-or-nothing

Described above under Assumptions. The trade-off: simpler server logic, stricter client contract. A producer library that pre-validates its events before batching makes this a non-issue in practice.

### No authentication

All four endpoints are open. Any process that can reach the server can ingest events or read viewer counts.

---

## What I Would Do In Production

### Persistence: DynamoDB with TTL

DynamoDB is the right call here for three specific reasons:

1. **Native TTL**: DynamoDB's item TTL maps directly to the 45-second session expiry concept. Set a `ttl` attribute on every write; DynamoDB handles cleanup automatically. No sweep timer, no memory leak.
2. **Scale**: Sessions are keyed by `sessionId`, which is a natural partition key. Reads and writes are O(1) and scale horizontally without coordination.
3. **Kinesis integration**: DynamoDB Streams can feed a Kinesis stream, enabling downstream consumers (analytics, alerting, billing) to react to state changes without polling the service. This is directly relevant to FloSports' data platform context.

Viewer count queries are trickier — counting active sessions per `sportingEventId` requires a GSI and a query rather than a point read. At high scale, a separate counter (e.g., an atomic increment in Redis or DynamoDB itself) is cleaner and avoids full GSI scans on hot events.

### A queue in front of ingestion: Kinesis

The single biggest operational risk in this design is synchronous HTTP ingest. Put Kinesis Data Streams in front:

- Producers write to Kinesis; this service consumes from it.
- Kinesis absorbs traffic spikes and provides a replay buffer.
- A service restart or deploy doesn't drop events — the shard iterator resumes from where it left off.
- Kinesis also gives you a natural fan-out: the same event stream can feed session tracking, raw event archiving (S3 via Firehose), and real-time analytics simultaneously.

This changes the ingest API from a synchronous acknowledgment model to an eventually-consistent one, which is the right trade-off for high-throughput event streams.

### Multi-instance state

With DynamoDB, shared state is solved by definition. Viewer count queries hit the database, not process memory. The in-memory `Map` disappears entirely. You'd add a caching layer (likely Redis) in front of viewer count reads if query volume on hot events becomes a bottleneck.

### Observability

Metrics I'd add on day one:

- `events_ingested_total` — counter by `eventType`, partitioned by success/failure
- `events_deduplicated_total` — counter; a spike here suggests a producer bug
- `active_sessions_gauge` — total sessions in the store; useful for memory/capacity planning
- `batch_size_histogram` — distribution of batch sizes
- `session_duration_seconds_histogram` — at session end, record duration

Alerts:

- Ingest error rate > 1% for 5 minutes
- Active session count growing without bound (suggests sweep is broken)
- p99 handler latency > 100ms

Structured logging is already in place via Fastify's Pino integration. In production I'd add `sportingEventId` to log context on ingest routes so sessions are traceable in CloudWatch or Datadog.

### Authentication

At minimum, mTLS or a shared secret header (`X-API-Key`) between the player SDK and this service. The viewer count endpoint could be public (it's not sensitive), but ingest must be authenticated to prevent event spoofing. In a production FloSports environment, this would integrate with whatever IAM model is already in use — likely Cognito or an internal token service.

---

## What I Would Ask the Product Team

A few decisions in this implementation rest on assumptions that should be validated before a production rollout:

1. **Acceptable staleness on viewer counts.** The current design gives a count that's accurate within 10 seconds (the sweep interval). If the viewer count is displayed live on-screen during a match, that might be fine or it might be too stale — depends on the use case. If it's powering a real-time dashboard where operators are watching for anomalies, 10 seconds is probably acceptable. If it's shown to end users and updated every second, the architecture needs a different approach (push vs. poll, or a tighter sweep).

2. **Do sessions need to survive a service restart?** Right now they don't. A deploy or crash during a live event drops all in-flight session state and viewer counts reset to zero. If that's an acceptable gap (counts recover within one heartbeat interval), in-memory is fine and the complexity of durable storage isn't justified yet. If operators or downstream systems react to a sudden viewer count drop, persistence becomes a day-one requirement rather than a v2 concern.

3. **Expected concurrent session volume and traffic shape.** "Real-time tracker" could mean 500 sessions for a niche event or 500,000 for a marquee event. The single-process in-memory design is fine at the low end; it becomes a problem at the high end, and the right architectural response (Kinesis, DynamoDB, horizontal scaling) depends on knowing which scenario we're actually building for. Peak traffic shape matters too — FloSports events have sharp ramp-ups at start time that a queue absorbs naturally but synchronous HTTP does not.

4. **Is `durationSeconds` the engagement metric, or is it an input to one?** If downstream billing or content licensing depends on accurate "time watched," then the current wall-clock calculation (which includes paused time) needs to be replaced with a proper play-time accumulator. If it's informational only, the current approach is fine. This determines whether the session model needs to track cumulative play intervals or whether `lastSeen - startTime` is close enough.

---

## Tools & Resources Used

- **Claude (claude.ai / Claude Code CLI)**: Used throughout — architecture discussion, tradeoff analysis, code generation via agentic editing. All generated code was read, understood, and verified against the behavior described in this README before being accepted. Nothing was blindly accepted.
- **Fastify documentation** (fastify.dev): Route registration, plugin system, type provider integration.
- **fastify-type-provider-zod README**: Wiring Zod schemas as Fastify validator/serializer compilers.
- **Zod documentation** (zod.dev): Schema composition, `z.enum`, `z.object`, `z.array`.
- **Vitest documentation** (vitest.dev): Test structure, `beforeEach`/`afterEach` lifecycle, `vi.advanceTimersByTime` patterns considered but not needed given the `receivedAt`-based timing approach.
- **Node.js `setInterval` / `unref()` docs**: Understanding timer behavior in test environments.
