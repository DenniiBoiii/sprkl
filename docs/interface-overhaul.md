# Glint — Interface & UX Overhaul

Date: 2026-11-17
Backup: `~/projectpi-backup-20261117-110737.tar.gz`

## Goal

Refresh Glint's UI/UX by studying how TikTok and Instagram approach mobile,
media-first interfaces, then applying an **original** "kinetic editorial"
variation — not a clone. No TikTok/Instagram source, decompiled code, assets or
branding were copied into the app.

## Method and evidence

1. Pulled the public Android packages with `d.apkpure.net`:
   - TikTok `com.zhiliaoapp.musically` — version 47.8.3 (code 2024708030)
   - Instagram `com.instagram.android` — version 455.0.0.51.72 (code 386113969)
2. Inspected them statically with **REA** (`morluto/rea` 6.9.0 + apktool 3.0.3):
   - `inspect-apk-signature` — both self-consistent; TikTok signed by
     `musical.ly Inc` (v1–v3), Instagram by the legacy `Instagram Inc` key with a
     Meta `v3.1` rotation lineage.
   - `decode-android-resources` — manifests, metadata and default string tables.
   Raw evidence is retained under `.research/evidence/`.
3. Pulled the public Play Store screenshots (`.research/screenshots/`) as
   interaction reference.
4. Reviewed the interface against the **jakubkrehel/skills** criteria:
   accessibility, layout, writing, typography, colour, UI polish
   (`better-interface` routes to all six domain skills).

Limitation: the apps' own UI logic is compiled/obfuscated; REA's resource pass
recovers manifest and string facts, not the interaction code. What follows are
high-level, original patterns inferred from the public screenshots and the app
structures, re-implemented in Glint's own idiom.

## Design language

- **Canvas**: graphite-green (`--void #080B0A`) rather than flat black.
- **Surfaces**: `--surface #111714`, with `--surface-2`/`--surface-3` steps.
- **Accent**: lime `--glint-1 #C2F277` → mint `--glint-2 #3FAE88`, a shared
  `--gradient`, and `--on-accent` for anything rendered on top of it.
- **Type**: Space Grotesk (display) + Inter (body) by default; the five
  user-selectable font pairs remain untouched.
- **Motion/glass**: `--glass`, `--nav-bg`, shadow scale, and reduced-motion
  handling were already present and are preserved.

## What changed

| Area | Before | After |
| --- | --- | --- |
| Tokens | flat green, low-contrast muted text, literals everywhere | semantic tokens, higher contrast, single source in `:root` |
| Header/search | floating search pill over the feed | `AppHeader` with brand mark, glass search, and a real Following/Discover switch on Pulse |
| Pulse rail | plain icons + text | author avatar, glass 46px media controls, tabular counts, sound orbit, audio chip |
| Circles | closed gradient rings, static list | open light-trail arcs, watched mute, tappable cards with thumbnail previews |
| Comments | full-screen panel | bottom sheet over media + quick sticker reactions |
| Bottom nav | flat, ~10px labels | frosted dock, 52px targets, active indicator, squircle Create |
| Accessibility | small text/targets, unnamed icons | 44px+ targets, labelled icons, unread counts in names, iOS 16px inputs |

## Functional changes (new behaviour)

- **Following / Discover** — the Pulse header switch reads and writes the real
  `feedMode` setting (`PATCH /me/settings`), reloading the feed on change. The
  label "Discover" (not "For You") is deliberate: the feed has no ranking
  algorithm yet, it is still `createdAt desc`.
- **Quick reactions** — a scrollable row of the existing sticker pack posts a
  `STICKER` comment immediately, like Instagram's reactions but with Glint's own
  stickers.

## Verification

- `npm run build` — clean.
- Throwaway harness `.research/screenshots/checks.mjs` (API-intercepted
  Playwright against the dev server) — 11/11:
  brand renders; switch persists `FOLLOWING_ONLY`; 4 nav items + create control;
  create ≥52px; nav item ≥52px tall; pulse rail mounts after a switch; comments
  open as a bottom sheet; 10 reactions render; a reaction posts a sticker
  comment; no horizontal overflow at 320px.
- Screenshots were captured but this agent model cannot view images; the
  DOM/computed-style checks are the reproducible evidence.

## Deferred

Settings sub-panels and auth sub-panels inherit the new tokens but were not
restyled screen-by-screen. No router was added and Profile stays an overlay.
These are follow-ups, not regressions.

## Camera & composer (third batch)

Camera top-bar controls, mode switch, clip-length pills, gallery escape and the
review actions were restyled with new `.cam-action`, `.cam-switch` and
`.cam-chip` classes; the composer header, speed/mirror controls, topics and
"choose a different video" moved onto `.seg-tabs`/`.chip`. All changes were
presentational — recorder lifecycle, transcode contract and effect maths were
left untouched. Verification now runs Chromium with fake media devices
(13/13 checks).


## Second batch (continued)

Search, Profile, Messages, Notifications and Events were brought onto the same
system: `.seg-tabs`/`.seg-tab`, `.chip`/`.chip--solid`, `.stat`, `.list-row`,
labelled 44px icon-button headers, larger avatars/type and tabular numbers.
`cursor:pointer` is now global for clickable elements.

The `nextlevelbuilder/ui-ux-pro-max-skill` engine was also applied. Its
generated "Vibrant & Block-based" social-media profile and pre-delivery
checklist are retained under `.research/design-system/glint/MASTER.md`; its
auto palette (rose/blue) was rejected in favour of Glint's green identity to
avoid a competitor look and the skill's own "no AI pink/purple gradients"
anti-pattern.


## Restoring the backup

```sh
tar -xzf ~/projectpi-backup-20261117-110737.tar.gz -C ~
# restores ~/projectpi (source + config + media; node_modules and dist were excluded)
```
