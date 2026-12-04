#!/usr/bin/env bash
# Publish the current version's Android and iOS builds to GitHub Releases.
#
#   ./scripts/publish-release.sh
#
# Requires: gh (authenticated), git, node, and the archived builds in
# public/downloads/ (see `npm run downloads:sync`).

set -euo pipefail
cd "$(dirname "$0")/.."

VERSION="$(node -p "require('./package.json').version")"
TAG="v${VERSION}"
APK="public/downloads/sprkl-android-v${VERSION}.apk"
IPA="public/downloads/sprkl-ios-v${VERSION}.ipa"

if ! command -v gh >/dev/null 2>&1; then
  echo "gh is not installed. Install it with: brew install gh" >&2
  exit 1
fi

if ! gh auth status >/dev/null 2>&1; then
  echo "gh is not authenticated. Run: gh auth login" >&2
  exit 1
fi

for file in "$APK" "$IPA"; do
  if [ ! -f "$file" ]; then
    echo "Missing $file. Run npm run downloads:sync after archiving the build." >&2
    exit 1
  fi
done

if gh release view "$TAG" >/dev/null 2>&1; then
  echo "Release $TAG already exists. Uploading the current assets..."
  gh release upload "$TAG" "$APK" "$IPA" --clobber
else
  gh release create "$TAG" "$APK" "$IPA" \
    --title "sprkl ${TAG}" \
    --notes "Android APK and unsigned iOS IPA for sprkl ${VERSION}.

Android: install the APK directly.
iOS: use Sideloadly or a paid Apple Developer account. This is not an App Store build.

Full changelog: https://sprkl.site/#changelog"
fi

echo "Published $TAG"
