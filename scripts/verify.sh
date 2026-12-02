#!/usr/bin/env bash
# The definition of "done". Nothing counts as finished until this exits 0.
#
#   scripts/verify.sh              everything: typecheck, lint, unit, secrets, ownership,
#                                  then a production build and every browser suite
#   scripts/verify.sh --quick      the fast part only (no build, no browser, no database)
#   scripts/verify.sh --e2e-only   build and browser suites only
#
# Only one run at a time (they share .next, a test database and a server port),
# so it takes a lock and waits its turn. The browser suites use their own database
# (patheo_test, recreated each run) and never touch the development database.
#
# Works with bash 3.2 (macOS default).
set -o pipefail
cd "$(dirname "$0")/.."
ROOT=$(pwd)

QUICK=0; E2E_ONLY=0
for arg in "$@"; do
  case "$arg" in
    --quick) QUICK=1 ;;
    --e2e-only) E2E_ONLY=1 ;;
    -h|--help) sed -n '2,13p' "$0"; exit 0 ;;
    *) echo "unknown option: $arg" >&2; exit 2 ;;
  esac
done

# --- node: use the PATH one if it works, else the user-level install ------------------
. "$ROOT/scripts/env.sh"
node -v >/dev/null 2>&1 || { echo "node not found" >&2; exit 2; }

TEST_DB=${TEST_DB:-patheo_test}
case "$TEST_DB" in patheo_test*) ;; *) echo "refusing: TEST_DB must start with patheo_test (got '$TEST_DB')" >&2; exit 2 ;; esac
TEST_DATABASE_URL=${TEST_DATABASE_URL:-postgres://$(whoami)@localhost:5432/$TEST_DB}
PORT=${E2E_PORT:-3100}
LOGS="$ROOT/test-results/logs"
mkdir -p "$LOGS" "$ROOT/.agent-lock"

# --- one run at a time -----------------------------------------------------------------
LOCK="$ROOT/.agent-lock/verify"
waited=0
until mkdir "$LOCK" 2>/dev/null; do
  holder=$(cat "$LOCK/pid" 2>/dev/null)
  if [ -n "$holder" ] && ! kill -0 "$holder" 2>/dev/null; then rm -rf "$LOCK"; continue; fi
  [ $waited -eq 0 ] && echo "another verify run is in progress (pid ${holder:-?}); waiting for it..."
  sleep 5; waited=$((waited + 5))
  [ $waited -ge 900 ] && { echo "gave up waiting for the lock after 15 minutes" >&2; exit 2; }
done
echo $$ > "$LOCK/pid"
SERVER_PID=""
cleanup() { [ -n "$SERVER_PID" ] && kill "$SERVER_PID" 2>/dev/null; rm -rf "$LOCK"; }
trap cleanup EXIT
trap 'exit 130' INT TERM

# --- step runner -------------------------------------------------------------------------
RESULTS=""; FAILED=0
record() { RESULTS="$RESULTS$1|$2|$3
"; [ "$2" = "FAIL" ] && FAILED=1; }
step() { # name, command...
  local name=$1; shift
  local log="$LOGS/$name.log" t0=$SECONDS
  printf '>> %s ... ' "$name"
  if "$@" >"$log" 2>&1; then
    echo "ok ($((SECONDS - t0))s)"; record "$name" PASS "$((SECONDS - t0))s"
  else
    echo "FAILED ($((SECONDS - t0))s)"; record "$name" FAIL "$((SECONDS - t0))s"
    echo "   --- last lines of $log"; tail -n 25 "$log" | sed 's/^/   | /'
  fi
}

unit_tests() {
  local rc=0 f
  for f in tests/unit/*.test.ts; do
    echo "### $f"
    npx tsx "$f" || rc=1
  done
  return $rc
}

secrets_scan() {
  # No real secrets in anything git could commit (tracked, or untracked and not ignored).
  local files bad=0 secret
  files=$(git ls-files -co --exclude-standard)
  if [ -n "$files" ] && echo "$files" | xargs grep -lE 'sk-ant-[A-Za-z0-9_-]{10,}' 2>/dev/null; then
    echo "an Anthropic-style API key is in the files above"; bad=1
  fi
  if [ -f .env.local ]; then
    secret=$(grep '^AUTH_SECRET=' .env.local | cut -d= -f2-)
    if [ -n "$secret" ] && [ -n "$files" ] && echo "$files" | xargs grep -lF -- "$secret" 2>/dev/null; then
      echo "AUTH_SECRET's value is in the files above"; bad=1
    fi
  fi
  return $bad
}

prepare_test_db() {
  pg_isready -q || { echo "PostgreSQL is not running"; return 1; }
  dropdb --if-exists "$TEST_DB" && createdb "$TEST_DB" || return 1
  DATABASE_URL="$TEST_DATABASE_URL" npm run db:migrate
}

build_app() { DATABASE_URL="$TEST_DATABASE_URL" npm run build; }

# Starts the production server (extra env as arguments), runs the given suites, stops it.
# Fails if a suite fails OR the server log shows an error or a prerender warning.
run_server_suites() { # "ENV=.. ENV=.." suite-cmd...
  local envs=$1; shift
  if lsof -nP -iTCP:"$PORT" -sTCP:LISTEN >/dev/null 2>&1; then
    echo "port $PORT is already in use; stop that process or set E2E_PORT"; return 1
  fi
  local slog="$LOGS/server-$PORT.log" rc=0 i
  : > "$slog"
  # shellcheck disable=SC2086
  env PORT="$PORT" AUTH_URL="http://localhost:$PORT" AUTH_TRUST_HOST=true DATABASE_URL="$TEST_DATABASE_URL" $envs \
    npm run start >"$slog" 2>&1 &
  SERVER_PID=$!
  for i in $(seq 1 60); do
    curl -s -o /dev/null -w '%{http_code}' "http://localhost:$PORT/login" 2>/dev/null | grep -q 200 && break
    sleep 1
  done
  curl -s -o /dev/null "http://localhost:$PORT/login" || { echo "server did not start"; tail -n 20 "$slog"; return 1; }

  local cmd
  for cmd in "$@"; do
    echo "### $cmd"
    BASE_URL="http://localhost:$PORT" TEST_DB="$TEST_DB" bash -c "$cmd" || rc=1
  done

  kill "$SERVER_PID" 2>/dev/null; wait "$SERVER_PID" 2>/dev/null; SERVER_PID=""
  local bad
  bad=$(grep -cE 'while prerendering|blocking-prerender|^(Error|⨯)|Unhandled|ERR_' "$slog")
  if [ "$bad" -gt 0 ]; then echo "server log has $bad error line(s):"; grep -E 'while prerendering|blocking-prerender|^(Error|⨯)|Unhandled|ERR_' "$slog" | head -5; rc=1; fi
  return $rc
}

e2e_default() {
  run_server_suites "" "node tests/e2e/profile.mjs" "node tests/e2e/tracker.mjs" "node tests/e2e/analysis.mjs keywords" "node tests/e2e/cv.mjs off" "node tests/e2e/account.mjs" "node tests/e2e/reminders.mjs" "node tests/e2e/skills.mjs" "node tests/e2e/timezone.mjs" "node tests/e2e/profile-duplicates.mjs" "node tests/e2e/dialogs.mjs"
}
e2e_fixture() {
  run_server_suites "ANALYZER_FIXTURE=1 AI_MONTHLY_LIMIT=3 GITHUB_FIXTURE=1" "node tests/e2e/analysis.mjs fixture" "node tests/e2e/cv.mjs fixture" "node tests/e2e/github.mjs"
}

# --- run ------------------------------------------------------------------------------------
echo "verify: $([ $QUICK -eq 1 ] && echo quick || ([ $E2E_ONLY -eq 1 ] && echo e2e-only || echo full)) | test db: $TEST_DB | port: $PORT"
if [ $E2E_ONLY -eq 0 ]; then
  step typecheck npm run typecheck
  step lint npm run lint
  step unit unit_tests
  step secrets secrets_scan
  step ownership node scripts/ownership.mjs unowned
fi
if [ $QUICK -eq 0 ]; then
  step test-database prepare_test_db
  step build build_app
  step e2e-default e2e_default
  step e2e-fixture e2e_fixture
fi

echo
echo "================ verify summary ================"
printf '%s' "$RESULTS" | while IFS='|' read -r name status secs; do
  [ -n "$name" ] && printf '  %-14s %-5s %s\n' "$name" "$status" "$secs"
done
if [ $FAILED -eq 0 ]; then echo "RESULT: PASS"; else echo "RESULT: FAIL (logs in test-results/logs/)"; fi
exit $FAILED
