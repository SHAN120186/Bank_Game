#!/usr/bin/env bash
# Builds the committed state and puts it on the gh-pages branch, which GitHub Pages serves:
# https://shan120186.github.io/Bank_Game/
# The branch only moves forward, so the previous versions stay in its history.
set -euo pipefail
cd "$(dirname "$0")/.."

if [ -n "$(git status --porcelain)" ]; then
  echo "Commit first: the build number on the title screen must name a real commit." >&2
  exit 1
fi
npm run build
git fetch --quiet origin gh-pages
parent=$(git rev-parse FETCH_HEAD)
page=$(git hash-object -w dist/index.html)
empty=$(git hash-object -w --stdin </dev/null)
tree=$(printf '100644 blob %s\t.nojekyll\n100644 blob %s\tindex.html\n' "$empty" "$page" | git mktree)
if [ "$tree" = "$(git rev-parse "$parent^{tree}")" ]; then
  echo "This build is already published."
  exit 0
fi
commit=$(git commit-tree "$tree" -p "$parent" -m "deploy: build of $(git rev-parse --short=7 HEAD)" ${PUBLISH_TRAILER:+-m "$PUBLISH_TRAILER"})
git push origin "$commit:refs/heads/gh-pages"
echo "Published. The page is updated in a minute or two; the build number is $(grep -oE '[0-9]{2}\.[0-9]{2}\.[0-9]{4} · [0-9a-f]{7}\+?' dist/index.html | head -1)"
