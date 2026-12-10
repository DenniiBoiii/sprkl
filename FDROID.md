# F-Droid

**Status: submitted as MR !61454 (pipeline green) and waiting for review.** Submission is a
merge request against [fdroiddata](https://gitlab.com/fdroid/fdroiddata); it
needs a GitLab account, so it is the last manual step.

## What was changed for the listing

- **No Google Play Services.** Removed `@capacitor/push-notifications`, which
  pulled Firebase Messaging. Native push is gone; in-app notifications and the
  DM socket still work while the app is open. A self-hosted push transport
  (UnifiedPush) can replace it later.
- **No runtime code from a CDN.** The MediaPipe selfie-segmentation JS, WASM,
  model and binarypb are bundled in `public/mediapipe/`. The call effects load
  `/mediapipe/...` from the APK.
- **Fonts are self-hosted.** `src/fonts.css` and `public/fonts/` replace the
  Google Fonts request; `index.html` has no preconnect left.
- **No self-update in store builds.** `VITE_STORE_BUILD=1` compiles out the
  in-app update notice. The build recipe sets it. Sideload builds keep the
  update prompt.
- **Permissions trimmed.** Removed `READ/WRITE_EXTERNAL_STORAGE`; added
  optional camera/microphone features; `allowBackup=false`;
  `usesCleartextTraffic=false`. Custom servers must use HTTPS.
- **Privacy policy.** `https://sprkl.site/privacy` (new page) is referenced in
  the metadata.

## Metadata

- `fdroid/com.sprkl.app.yml` is the recipe to copy into `metadata/` in the
  fdroiddata merge request.
- `fastlane/metadata/android/en-US/` has the title, descriptions, changelog,
  512px icon and three phone screenshots.

## Build recipe

The recipe installs Node 22 (Capacitor CLI requires >=22), installs npm
dependencies, builds the web bundle with `VITE_STORE_BUILD=1`, syncs Capacitor
into `android/`, and runs the app module's `assembleRelease`. F-Droid signs the
unsigned APK with its own key.

Two details matter for the F-Droid builder:

- `subdir: android/app` points at the app module, which is where fdroidserver
  looks for `build/outputs/apk/release`. `gradle: - yes` maps to the default
  `assembleRelease`; writing `assembleRelease` there produces
  `assembleAssembleReleaseRelease`.
- `prebuild` runs inside `android/app`, so it uses `pushd ../..` to reach the
  repo root, then removes `public/downloads`, builds, syncs, and `popd`s back
  for Gradle. `cd ... &&` is rejected by `fdroid lint`.
- `scanignore` covers `node_modules`, `dist`, `public/mediapipe` and the synced
  `android/app/src/main/assets/public`, because the scanner treats native
  binaries and wasm as blobs.
- `Summary` lives in `metadata/com.sprkl.app/en-US/summary.txt`, not in the
  YAML; `make-summary-translatable.py` enforces that.

Test it locally:

```sh
VITE_STORE_BUILD=1 npm run build
npx cap sync android
cd android && ./gradlew assembleRelease
```

`app-release-unsigned.apk` should appear in
`android/app/build/outputs/apk/release/`.

## Submitting

1. Fork `fdroiddata` on GitLab.
2. Add `metadata/com.sprkl.app.yml` from `fdroid/com.sprkl.app.yml`.
3. Run `fdroid lint com.sprkl.app` and `fdroid readmeta`.
4. Open a merge request with the app name and the tag `v1.2.72`.
5. Answer review notes on the MR. The first build runs on F-Droid's build
   server; if it fails, the log is in the MR.

## Things a reviewer may raise

- **Signing key:** F-Droid signs with its own key. The F-Droid build cannot
  upgrade over the sideload APK; users must uninstall the sideload build once.
- **Optional non-free services:** GIF/sticker search uses GIPHY only when the
  server operator sets `VITE_GIPHY_API_KEY`; a profile anthem embeds Spotify
  only when the owner sets one. Neither is required. If F-Droid adds the
  *NonFreeNet* anti-feature for these, that is a fair note, not a build failure.
- **Build weight:** the root `package.json` also carries the server
  dependencies (`@prisma/client`, `tfjs-node`, `nsfwjs`). They are not in the
  APK, but `npm ci` installs them on the build server. A future split into
  `app/` and `server/` packages would make the F-Droid build faster.
- **Reproducibility:** the web bundle is generated in `prebuild`. F-Droid may
  ask for a second build to compare; the source is deterministic apart from
  dependency downloads.

## Our own repository

Android builds are also published from an F-Droid compatible repository that
we sign and host ourselves. Users add it once in F-Droid or Droid-ify:

- URL: <https://sprkl.site/fdroid/repo>
- Fingerprint: `E9:01:A4:0B:1E:41:16:35:42:79:C9:0A:99:7D:1A:46:99:E5:F6:81:1A:6E:3D:11:EF:F8:7B:AF:6E:20:6E:72`

The index is signed by a repository key that is separate from the APK signing
key, so rotating one does not invalidate the other.

How it is maintained:

- `/srv/sprkl-fdroid` holds `config.yml`, `repo/`, `metadata/` and the index key.
- `/usr/local/sbin/sprkl-fdroid-sync.sh` reads `/downloads/manifest.json`, refuses
  anything that is not `com.sprkl.app`, keeps the four newest APKs and reruns
  `fdroid update -q -c`.
- `/etc/cron.d/sprkl-fdroid` runs that script every six hours.
- The web container mounts `repo/` read-only at `/srv/fdroid/repo`, so Caddy
  serves it at the URL above with the same certificate as the site.

## Signing keys

Two keys matter:

- **APK key** at `~/.sprkl/sprkl-release.jks`, alias `sprkl`, described by
  `~/.sprkl/keystore.properties`. Gradle reads it through
  `SPRKL_KEYSTORE_PROPERTIES`; without that variable the release APK builds
  unsigned, which is what CI does.
- **Index key** at `/srv/sprkl-fdroid/repo-keystore.jks` on the server.

Back up the APK key offline, in two places. If it is lost, existing installs
can never update again and the package has to ship under a new identity. Losing
the index key only means users re-add the repository.

The APK key replaced the Android debug key in 1.2.76. Installs from 1.2.75 and
earlier cannot update over it; they need one uninstall and reinstall.
