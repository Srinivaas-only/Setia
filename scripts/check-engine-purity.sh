#!/usr/bin/env bash
# check-engine-purity.sh (B06, TECH §2)
# lib/engine must stay pure: no async, no fetch, no 'openai', no vertical
# strings ('av', 'catering', LED), outside __tests__/fixtures.
# Also checks lib/pipeline for vertical-specific strings outside fixtures.
set -euo pipefail

fail=0

# Forbidden patterns in lib/engine (excluding __tests__/fixtures)
ENGINE_FILES=$(find lib/engine -name '*.ts' -not -path '*__tests__*' 2>/dev/null || true)
if [ -z "$ENGINE_FILES" ]; then
  echo "purity: no engine files yet (scaffold stage)"
  exit 0
fi

for f in $ENGINE_FILES; do
  if grep -nE '\basync\b' "$f"; then
    echo "purity FAIL: async in $f"
    fail=1
  fi
  if grep -nE '\bfetch\s*\(' "$f"; then
    echo "purity FAIL: fetch in $f"
    fail=1
  fi
  if grep -nE "from ['\"]openai" "$f"; then
    echo "purity FAIL: openai import in $f"
    fail=1
  fi
  if grep -nE "'av'|'catering'" "$f"; then
    echo "purity FAIL: vertical string in $f"
    fail=1
  fi
  if grep -nE '\bLED\b' "$f"; then
    echo "purity FAIL: vertical string LED in $f"
    fail=1
  fi
  if grep -nE "from ['\"]@/lib/(ai|db|pipeline|telegram|pdf)" "$f"; then
    echo "purity FAIL: engine imports non-engine module in $f"
    fail=1
  fi
  if grep -nE "from ['\"]next" "$f"; then
    echo "purity FAIL: engine imports next in $f"
    fail=1
  fi
done

# Vertical strings forbidden in lib/pipeline outside fixtures
PIPELINE_FILES=$(find lib/pipeline -name '*.ts' -not -path '*fixtures*' 2>/dev/null || true)
for f in $PIPELINE_FILES; do
  if grep -nE "'av'|'catering'|\bLED\b" "$f"; then
    echo "purity FAIL: vertical string in $f"
    fail=1
  fi
done

if [ "$fail" -eq 1 ]; then
  echo "ENGINE PURITY: FAIL"
  exit 1
fi

echo "ENGINE PURITY: OK"
