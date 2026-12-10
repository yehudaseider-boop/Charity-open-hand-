#!/usr/bin/env bash
# The end-to-end robot against a local build and the local database (10/12/2026), so it runs before every commit
# and not first at the night's 02:30 build. Builds the site and the phone app's web build, starts both, runs the
# robot, stops them. The app's two sign-in checks need an https database, so they run only on the nightly run.
# Never touches TEST or live: e2e/setup.ts refuses any database but TEST and this machine's own.
#
#   npm run test:e2e:local            build, then run
#   E2E_SKIP_BUILD=yes npm run ...    reuse the last builds
set -euo pipefail
cd "$(dirname "$0")/.."

PORT="${E2E_LOCAL_PORT:-3100}"
status="$(npx supabase status -o env 2>/dev/null || true)"
value() { printf '%s\n' "$status" | sed -n "s/^$1=\"\{0,1\}\([^\"]*\)\"\{0,1\}$/\1/p" | head -1; }
API_URL="$(value API_URL)"
PUBLISHABLE="$(value PUBLISHABLE_KEY)"; [ -n "$PUBLISHABLE" ] || PUBLISHABLE="$(value ANON_KEY)"
SECRET="$(value SECRET_KEY)"; [ -n "$SECRET" ] || SECRET="$(value SERVICE_ROLE_KEY)"
if [ -z "$API_URL" ] || [ -z "$PUBLISHABLE" ] || [ -z "$SECRET" ]; then
  echo "The local database isn't running. Start it with: bash scripts/local-db-up.sh" >&2
  exit 1
fi

APP_PORT="${E2E_LOCAL_APP_PORT:-8189}"
if [ "${E2E_SKIP_BUILD:-}" != "yes" ]; then
  npx next build
  (cd apps/mobile && EXPO_PUBLIC_SUPABASE_URL="$API_URL" EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY="$PUBLISHABLE" \
    EXPO_PUBLIC_SITE_URL="http://localhost:$PORT" npx expo export --platform web --output-dir dist-e2e)
fi

ALLOW_TEST_GATEWAY=yes npx next start -p "$PORT" >/tmp/e2e-local-site.log 2>&1 &
SITE_PID=$!
node e2e/serve-app.mjs apps/mobile/dist-e2e "$APP_PORT" >/dev/null 2>&1 &
APP_PID=$!
# Afterwards the local database is as it was: the robots' draft application and team places go, so the database
# tests (which count the seed charities) still pass. Their accounts stay, like on TEST.
DB_URL="$(value DB_URL)"
tidy() {
  kill "$SITE_PID" "$APP_PID" 2>/dev/null || true
  pkill -f "next-server.*$PORT" 2>/dev/null || true
  [ -n "$DB_URL" ] && psql "$DB_URL" -q -c "
    delete from charities where status = 'draft' and id in (select a.charity_id from charity_admins a join auth.users u on u.id = a.user_id where u.email like 'e2e-%@givezy.co.za');
    delete from charity_admins where user_id in (select id from auth.users where email like 'e2e-%@givezy.co.za');" >/dev/null || true
}
trap tidy EXIT
for _ in $(seq 1 60); do
  curl -s -o /dev/null "http://localhost:$PORT/api/health" && break
  sleep 1
done

E2E_SITE="http://localhost:$PORT" \
E2E_APP_URL="http://127.0.0.1:$APP_PORT" \
E2E_SIZE_CHARITY="${E2E_SIZE_CHARITY:-northcliff-meals-fund}" \
E2E_SUPABASE_URL="$API_URL" \
E2E_SUPABASE_PUBLISHABLE_KEY="$PUBLISHABLE" \
E2E_SUPABASE_SECRET_KEY="$SECRET" \
E2E_CHARITY="${E2E_CHARITY:-northcliff-meals-fund}" \
CHROMIUM_PATH="${CHROMIUM_PATH:-$(command -v chromium 2>/dev/null || { [ -x /opt/pw-browsers/chromium ] && echo /opt/pw-browsers/chromium; } || true)}" \
  npx vitest run --config vitest.e2e.config.ts "$@"
