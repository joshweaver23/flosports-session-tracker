# Project Context

Real-time watch session tracker for FloSports take-home. 2-hour time budget.

# Stack

- Fastify with fastify-type-provider-zod
- tsx for running TypeScript directly
- Vitest for testing
- No database — in-memory Map only

# Key Design Decisions

- Sessions expire after 45s of heartbeat silence (1.5x the 30s interval) — SESSION_TIMEOUT_MS constant
- Also expire explicitly on `end` event
- Deduplication on eventId using a Set per session
- Use receivedAt (not eventTimestamp) for timing calculations
- Batch ingestion endpoint at POST /events/batch wraps the single-event logic

# Session States

playing, paused, buffering, ended

# API Endpoints

POST /events — single event ingestion
POST /events/batch — array of events
GET /events/:eventId/viewers — current active session count
GET /sessions/:sessionId — session details

# Project Structure

src/
index.ts — Fastify server setup
routes/ — route handlers
services/ — SessionStore and business logic
types.ts — shared TypeScript types and Zod schemas

tests/
session.test.ts
routes.test.ts

# Testing Priorities

- Session expiry logic (use short timeout via env var or constructor arg)
- Deduplication on eventId
- State transitions (e.g. buffer_start/end, pause/resume)
- Concurrent viewer count accuracy
- NOT: exhaustive HTTP layer tests, type checking

# Implementation Order

1. types.ts — Zod schemas and TypeScript types first, everything else depends on these
2. services/SessionStore.ts — core logic, no HTTP dependency
3. routes/ — thin handlers that delegate to SessionStore
4. index.ts — wire everything together
5. tests — write as you go, not at the end

# What NOT to do

- Don't add a database
- Don't add a queue or message broker
- Don't over-engineer — this is a v1 proof of concept
