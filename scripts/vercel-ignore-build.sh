#!/usr/bin/env bash
# Vercel's "ignored build step" (02/12/2026, Yehuda: "deploy plus once a night"; builds were most of the Vercel bill).
# Exit 0 skips the build, anything else builds. Every push still runs all the GitHub checks; the test site only
# rebuilds when:
#   - a commit since the last build says "[deploy]" (Yehuda said "deploy"), or
#   - it is the nightly build (00:xx or 01:xx UTC, 02:xx or 03:xx Johannesburg: /api/jobs/nightly calls the deploy hook
#     at 00:30 UTC, and a queued build can start after 01:00; review 03/12/2026),
# and only when something other than docs/ and the top-level Markdown notes changed since the last version Vercel
# built (VERCEL_GIT_PREVIOUS_SHA). The first build of a branch always builds; a redeploy of the same code builds
# outside the nightly hour (a person pressed Redeploy) and is skipped at night (nothing new to build).
set -u
prev="${VERCEL_GIT_PREVIOUS_SHA:-}"
hour="${IGNORE_BUILD_HOUR_UTC:-$(date -u +%H)}"
nightly=no; case "$hour" in 00|01) nightly=yes ;; esac
case "${VERCEL_GIT_COMMIT_MESSAGE:-}" in *"[deploy]"*) asked=yes ;; *) asked=no ;; esac

[ -n "$prev" ] || { echo "First build of this branch: building."; exit 1; }

# Vercel clones only recent history: fetch more if the last built commit isn't in it (the repository is public). From
# the repository's own address, which Vercel gives (its clone may have no "origin"); git's own message goes to the
# build log, and a failure is said (review 03/12/2026).
if ! git cat-file -e "${prev}^{commit}" 2>/dev/null; then
  src=origin
  if [ -n "${VERCEL_GIT_REPO_OWNER:-}" ] && [ -n "${VERCEL_GIT_REPO_SLUG:-}" ]; then src="https://github.com/${VERCEL_GIT_REPO_OWNER}/${VERCEL_GIT_REPO_SLUG}"; fi
  if ! git fetch --quiet --deepen=300 "$src" "${VERCEL_GIT_COMMIT_REF:-HEAD}"; then
    echo "Could not fetch more history from ${src}, so the last build's commit can't be compared."
  fi
fi
if ! git cat-file -e "${prev}^{commit}" 2>/dev/null; then
  if [ "$asked" = yes ] || [ "$nightly" = yes ]; then echo "Last build not found; asked for or nightly: building."; exit 1; fi
  echo "Last build not found and not asked for: waiting for the nightly build."; exit 0
fi

changed=$(git diff --name-only "$prev" HEAD) || { echo "Could not compare with the last build: building."; exit 1; }
if [ -z "$changed" ]; then
  # Nothing changed since the last build: the nightly deploy hook would rebuild the same code every night for nothing
  # (code review 02/12/2026). Outside the nightly hour it is a person pressing Redeploy: that builds.
  if [ "$nightly" = yes ]; then echo "Nightly build, but nothing changed since the last build: skipping."; exit 0; fi
  echo "Same code as the last build (a redeploy): building."; exit 1
fi
if ! printf '%s\n' "$changed" | grep -qvE '^docs/|^[^/]+\.md$'; then
  echo "Only docs/ or notes changed since the last build: skipping."; exit 0
fi
if git log --format=%B "$prev..HEAD" | grep -qF "[deploy]"; then asked=yes; fi
if [ "$asked" = yes ]; then echo "Asked for with [deploy]: building."; exit 1; fi
if [ "$nightly" = yes ]; then echo "Nightly build: building."; exit 1; fi
echo "Code changed but not asked for: it goes out with the nightly build (or push with [deploy])."
exit 0
