#!/bin/bash
# Phase 7: send every synthetic candidate to the public intake API, one every 3 seconds,
# exactly as the careers page would. Prints the HTTP status and the API's answer for each.
#
# Fields starting with "_" in the JSON are notes for people (an id, what we expect, why the
# candidate exists). They are removed before sending.
#
# Usage: scripts/load_candidates.sh [file]
#   URL=...   another intake address (default: the live server)
#   PAUSE=... seconds between candidates (default: 3)
set -euo pipefail

URL="${URL:-https://talentflow.178-128-247-104.sslip.io/api/public/applications}"
FILE="${1:-$(dirname "$0")/../data/synthetic_candidates.json}"
PAUSE="${PAUSE:-3}"
command -v jq >/dev/null || { echo "This script needs jq (brew install jq)."; exit 1; }

total=$(jq length "$FILE")
echo "Sending $total applications to $URL"

for i in $(seq 0 $((total - 1))); do
  id=$(jq -r ".[$i]._id" "$FILE")
  expect=$(jq -r ".[$i]._expect" "$FILE" | cut -c1-14)
  body=$(jq -c ".[$i] | with_entries(select(.key | startswith(\"_\") | not))" "$FILE")

  # -w adds the status code on its own last line, so the answer and the code can be split.
  resp=$(curl -sS -m 30 -X POST -H 'Content-Type: application/json' --data-binary "$body" \
              -w '\n%{http_code}' "$URL" 2>&1) || resp=$'{"error":"request failed"}\n000'
  code=$(tail -n 1 <<<"$resp")
  answer=$(sed '$d' <<<"$resp")

  printf '%2d/%d  %-20s HTTP %s  expect %-14s  %s\n' $((i + 1)) "$total" "$id" "$code" "$expect" "$answer"
  if [ "$i" -lt $((total - 1)) ]; then sleep "$PAUSE"; fi
done

echo "Done. Scoring runs in the background; give it about a minute before checking scores."
