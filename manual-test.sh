#!/bin/bash
# manual-test.sh — quick smoke test against local dev server
# Usage: npm run dev (in another terminal), then bash manual-test.sh

# Note: durationSeconds reflects elapsed time between a session's first and last received event.
# It will show 0 for rapid successive events — this is correct behavior, not a bug.
# The pause/end checks later in this script demonstrate duration working correctly,
# as they run after a sleep that creates measurable elapsed time.

BASE_URL="http://localhost:3000"
SESSION_ID="test-session-$(date +%s)"
USER_ID="user-123"
SPORTING_EVENT_ID="event-2026-wrestling-finals"

echo "--- Starting a session ---"
curl -s -X POST $BASE_URL/events \
  -H "Content-Type: application/json" \
  -d "{
    \"sessionId\": \"$SESSION_ID\",
    \"userId\": \"$USER_ID\",
    \"eventType\": \"start\",
    \"eventId\": \"evt-001\",
    \"eventTimestamp\": \"$(date -u +%Y-%m-%dT%H:%M:%S.000Z)\",
    \"receivedAt\": \"$(date -u +%Y-%m-%dT%H:%M:%S.000Z)\",
    \"payload\": {
      \"eventId\": \"$SPORTING_EVENT_ID\",
      \"position\": 0,
      \"quality\": \"1080p\"
    }
  }" | jq .

echo ""
echo "--- Sending a heartbeat ---"
curl -s -X POST $BASE_URL/events \
  -H "Content-Type: application/json" \
  -d "{
    \"sessionId\": \"$SESSION_ID\",
    \"userId\": \"$USER_ID\",
    \"eventType\": \"heartbeat\",
    \"eventId\": \"evt-002\",
    \"eventTimestamp\": \"$(date -u +%Y-%m-%dT%H:%M:%S.000Z)\",
    \"receivedAt\": \"$(date -u +%Y-%m-%dT%H:%M:%S.000Z)\",
    \"payload\": {
      \"eventId\": \"$SPORTING_EVENT_ID\",
      \"position\": 30,
      \"quality\": \"1080p\"
    }
  }" | jq .

sleep 5

echo ""
echo "--- Check active viewers ---"
curl -s $BASE_URL/events/$SPORTING_EVENT_ID/viewers | jq .

echo ""
echo "--- Check session details ---"
curl -s $BASE_URL/sessions/$SESSION_ID | jq .

echo ""
echo "--- Send a pause event ---"
curl -s -X POST $BASE_URL/events \
  -H "Content-Type: application/json" \
  -d "{
    \"sessionId\": \"$SESSION_ID\",
    \"userId\": \"$USER_ID\",
    \"eventType\": \"pause\",
    \"eventId\": \"evt-003\",
    \"eventTimestamp\": \"$(date -u +%Y-%m-%dT%H:%M:%S.000Z)\",
    \"receivedAt\": \"$(date -u +%Y-%m-%dT%H:%M:%S.000Z)\",
    \"payload\": {
      \"eventId\": \"$SPORTING_EVENT_ID\",
      \"position\": 45,
      \"quality\": \"1080p\"
    }
  }" | jq .

echo ""
echo "--- Check session is now paused ---"
curl -s $BASE_URL/sessions/$SESSION_ID | jq .

echo ""
echo "--- Test batch ingestion ---"
curl -s -X POST $BASE_URL/events/batch \
  -H "Content-Type: application/json" \
  -d "[
    {
      \"sessionId\": \"batch-session-1\",
      \"userId\": \"user-456\",
      \"eventType\": \"start\",
      \"eventId\": \"evt-batch-001\",
      \"eventTimestamp\": \"$(date -u +%Y-%m-%dT%H:%M:%S.000Z)\",
      \"receivedAt\": \"$(date -u +%Y-%m-%dT%H:%M:%S.000Z)\",
      \"payload\": {
        \"eventId\": \"$SPORTING_EVENT_ID\",
        \"position\": 0,
        \"quality\": \"720p\"
      }
    },
    {
      \"sessionId\": \"batch-session-2\",
      \"userId\": \"user-789\",
      \"eventType\": \"start\",
      \"eventId\": \"evt-batch-002\",
      \"eventTimestamp\": \"$(date -u +%Y-%m-%dT%H:%M:%S.000Z)\",
      \"receivedAt\": \"$(date -u +%Y-%m-%dT%H:%M:%S.000Z)\",
      \"payload\": {
        \"eventId\": \"$SPORTING_EVENT_ID\",
        \"position\": 0,
        \"quality\": \"1080p\"
      }
    }
  ]" | jq .

echo ""
echo "--- Active viewers should now be 3 ---"
curl -s $BASE_URL/events/$SPORTING_EVENT_ID/viewers | jq .

echo ""
echo "--- End the original session ---"
curl -s -X POST $BASE_URL/events \
  -H "Content-Type: application/json" \
  -d "{
    \"sessionId\": \"$SESSION_ID\",
    \"userId\": \"$USER_ID\",
    \"eventType\": \"end\",
    \"eventId\": \"evt-004\",
    \"eventTimestamp\": \"$(date -u +%Y-%m-%dT%H:%M:%S.000Z)\",
    \"receivedAt\": \"$(date -u +%Y-%m-%dT%H:%M:%S.000Z)\",
    \"payload\": {
      \"eventId\": \"$SPORTING_EVENT_ID\",
      \"position\": 45,
      \"quality\": \"1080p\"
    }
  }" | jq .

echo ""
echo "--- Active viewers should now be 2 ---"
curl -s $BASE_URL/events/$SPORTING_EVENT_ID/viewers | jq .

echo ""
echo "--- Check ended session details ---"
curl -s $BASE_URL/sessions/$SESSION_ID | jq .

echo ""
echo "--- Test 404 for unknown session ---"
curl -s $BASE_URL/sessions/nonexistent-session | jq .