# Submitting sprkl to F-Droid

**Done: https://gitlab.com/fdroid/fdroiddata/-/merge_requests/61454** open with a green pipeline. The steps below are the record of how the fork and MR were created.

The metadata is in `fdroid/com.sprkl.app.yml`; the live MR copy also has
`metadata/com.sprkl.app/en-US/summary.txt`.

## 1. Get a GitLab account

If you do not have one: https://gitlab.com/users/sign_up

Use any username; it becomes the fork URL (`gitlab.com/<username>/fdroiddata`).

## 2. Fork fdroiddata

Open https://gitlab.com/fdroid/fdroiddata and press **Fork** (top right).
Choose your account as the namespace. Keep the project name `fdroiddata`.

Wait for the fork to finish. It is a large repository; the web UI is enough,
you do not need to clone it.

## 3. Add the metadata file in the fork

1. In **your fork**, open the `metadata` folder.
2. Press **+** near the top right, then **New file**.
3. Name it exactly `com.sprkl.app.yml`.
4. Paste the contents of `fdroid/com.sprkl.app.yml` from this repository.
5. At the bottom, choose **Commit to a new branch** and name it
   `com.sprkl.app` (or commit to `master` and GitLab will offer the MR).
6. Commit message: `New app: com.sprkl.app`.

The YAML has already been checked: version `1.2.72`, version code `92`, and
the build recipe points at tag `v1.2.72`, which exists. It removes the
`public/downloads` folder before building, so the previous APKs in the repo
are not copied into the F-Droid build.

## 4. Open the merge request

After committing, GitLab shows a **Create merge request** button. Use:

- Source: `<your-username>/fdroiddata` branch `com.sprkl.app`
- Target: `fdroid/fdroiddata` branch `master`
- Title: `New app: sprkl (com.sprkl.app)`

Description:

```text
New app: sprkl (com.sprkl.app)

sprkl is an AGPL-3.0 media-first social network with a self-hostable server.
This MR adds the build metadata and a signed-release recipe for v1.2.72.

- Source: https://github.com/DenniiBoiii/sprkl
- License: AGPL-3.0-only
- Version: 1.2.72 (92)
- No Google Play Services or Firebase in the APK.
- Fonts and the MediaPipe call-background model are bundled; no CDN code.
- Store builds do not self-update (VITE_STORE_BUILD=1).
- Privacy policy: https://sprkl.site/privacy

The build runs npm ci, builds the web bundle, runs cap sync android, and
assembles the release APK. F-Droid signs it.
```

## 5. What happens next

F-Droid CI runs `fdroid lint`, then the build server compiles the tag. The
first build can take a while because the dependency tree is large. Reviewers
may ask for:

- Confirmation that no native push is expected (FCM was removed).
- A note on the optional GIPHY/Spotify services (NonFreeNet anti-feature).
- A second build for reproducibility.

If a build fails, the log is in the MR. The most likely failure points are the
Node 22 install and the server dependencies in the root `package.json`. The
recipe installs Node 22 through NodeSource before `npm ci`.

## Signing

F-Droid signs the APK with its own key. It cannot upgrade over the sideload
APK from GitHub; users switching must uninstall the sideload build once.
Future F-Droid updates are automatic through the store.

## Status

MR [!61454](https://gitlab.com/fdroid/fdroiddata/-/merge_requests/61454) was
closed on 2026-12-10 by `linsui` with two reasons:

- The merge request template was not followed.
- The app has not been developed in public for three months.

The inclusion policy allows an exception when an app is proven to have users
or when the author maintains other apps in F-Droid. Neither applies yet: at the
close, the public repo was six days old, with 154 release asset downloads and
12 accounts, all of them ours. Do not appeal on that basis.

Plan:

1. Keep the 1.x line shipping in public. The clock starts at 2026-12-04, so the
   earliest honest resubmission is **2027-03-04**.
2. Before resubmitting, fill in `.gitlab/merge_request_templates/Default.md`
   completely: the abstract, screenshots, every checklist item, and the title
   format `New app: sprkl`.
3. Point the recipe at a current tag at that time. It currently pins `v1.2.72`,
   which will be several releases behind by March.
4. Run `fdroid lint com.sprkl.app` and keep the fork public and the branch
   unprotected before opening the new MR.

In the meantime the APK ships from GitHub Releases and from the site, and the
app self-updates on sideload builds.
