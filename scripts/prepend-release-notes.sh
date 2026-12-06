#!/bin/sh
# Prepends the notes of a GitHub release to CHANGELOG.md, unless it already has them. semantic-release writes the notes
# to the GitHub release only; the app bundles CHANGELOG.md for its changelog and What's new dialog.
# Needs the gh CLI with GH_TOKEN. Usage: scripts/prepend-release-notes.sh v1.2.3
set -eu
tag="$1"
grep -qF "## [${tag#v}](" CHANGELOG.md && exit 0
notes=$(gh release view "$tag" --json body --jq .body)
if [ -z "$notes" ]; then
  echo "No release notes found for $tag" >&2
  exit 0
fi
printf '%s\n\n' "$notes" | cat - CHANGELOG.md > CHANGELOG.md.new
mv CHANGELOG.md.new CHANGELOG.md
