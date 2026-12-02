#!/usr/bin/env bash
# Vercel's "ignored build step" (02/12/2026, Yehuda: builds were most of the Vercel bill). Exit 0 skips the build,
# anything else builds. Skips only when nothing changed outside docs/ and the Markdown notes since the last version
# Vercel built (VERCEL_GIT_PREVIOUS_SHA), so a code commit pushed together with a later notes-only commit still builds.
# Any doubt (no earlier build, a commit missing from the shallow clone, a git error) builds.
set -u
prev="${VERCEL_GIT_PREVIOUS_SHA:-}"
[ -n "$prev" ] || exit 1
git cat-file -e "${prev}^{commit}" 2>/dev/null || exit 1
changed=$(git diff --name-only "$prev" HEAD 2>/dev/null) || exit 1
[ -n "$changed" ] || exit 1
if printf '%s\n' "$changed" | grep -qvE '^docs/|^[^/]+\.md$'; then
  echo "Code changed since the last build: building."
  exit 1
fi
echo "Only docs/ or notes changed since the last build: skipping the build."
exit 0
