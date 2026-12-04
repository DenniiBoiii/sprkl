# Polish plan

Reference: `github/awesome-copilot` → `skills/anti-ui-slop/reference/polish.md`
("refine an existing interface"). Rule from that playbook: polish improves what
exists. Keep the visual language (graphite canvas, lime/mint accent, Space
Grotesk + Inter, media-first) and reuse tokens and components. No redesign.

## Status

Done: §1 breakage; §2 header frame, sound orbit reduced to one ring, count
legibility (text shadow), logo resized (629 KB → 78 KB) and favicon added, shape
roles documented on the radius tokens, duplicate brand marks removed from Circles
and Events, Events "+" demoted to a glass secondary (the lime Create button is the
only solid primary); §3 dead event-card tap removed; §4 feed-switch targets raised
to 40px, "swipe for more" hint given a glass pill (it was unreadable on light
video).

Round 2: **repost is real** (see §8); **Events filters merged** into one chip
row (time, a divider, then kind); **"swipe for more" works with a mouse** (drag
the feed; release snaps to the nearest pulse); **sound-disc second ring restored**
(it was the one the user liked, and I'd cut it in error).

Later: **logo halo** (keep the brand glow or flatten it for the header).

Still open: real-device checks for scrolling, the square artifact, and performance.

## 8. Repost (built)

- Data: `Repost` join model (one per person per pulse), `Pulse.repostsCount`
  (migration `pulse_repost`). Mirrors likes.
- API: `PATCH /pulses/:id/repost` toggles it. Only active, non-circle pulses.
  A private author's pulse needs an accepted follower. Feed and profile payloads
  carry `repostedByMe` and `repostsCount`, and `GET /users/:id` returns `reposts`
  (gated by the same `canViewContent` rule as uploads).
- UI: the rail's share button is now a repost button (lime when active, shows the
  count). It opens a sheet with "Repost to your profile" / "Undo repost" and
  "Share", which opens the existing share sheet. Reposts appear as a Reposts tab
  on your own profile and on other profiles.
- Not built yet: notifying the original author when someone reposts (needs a new
  notification type), and reposts appearing in other people's feeds.

## 1. Observable breakage — fixed in this pass

- **Scrolling dead zone.** The bottom dock covered the feed and ate wheel and
  touch input, so a swipe over the video under it did nothing. The dock is now
  a pass-through layer; only its buttons are interactive. Regression check:
  "wheel over empty dock still scrolls the feed" (`checks.mjs`).
- **Round controls turning square.** The global `:focus-visible` rule forced
  `border-radius: 6px`, so a focused circular button became a rounded square.
  The rule no longer sets a radius; the outline follows the element. Verified:
  a keyboard-focused icon button keeps `999px`.
- **Nested blur on small round controls.** Each rail button, the search button,
  the audio chip and the feed switch carried its own `backdrop-filter`. That is a
  known source of rectangular artifacts (Safari, and Chromium with GPU
  compositing), and it adds per-frame work over playing video. Those controls now
  use a tint instead. The header, dock and panel headers keep their blur.
  *Not confirmed in headless Chromium, which doesn't reproduce the artifact.
  Please check whether the squares are gone on your browser.*
- **Report button placement.** Moved out of the action rail to a floating glass
  control under the brand mark.
- **Share icon.** Now a repost icon (`Repeat2`). See open item 7.

## 2. Hierarchy and consistency

- **Shape language.** Right now the Create control is a rounded square (18px),
  action buttons are circles, filters are pills, and cards use 16px. Define one
  role per shape: circles for single-icon actions, pills for segmented choices,
  rounded rectangles for content cards, and the Create control as the only
  rounded-square primary. Apply it through `index.css` tokens, not per component.
- **Header frame.** The liquid-glass top bar draws a thin light outline along all
  four edges, so it reads as a box border rather than glass. Keep the top
  highlight and drop the side/bottom edges.
- **Brand mark.** `glint-logo.png` is 629 KB and has a soft pink/orange halo that
  turns muddy at 30px. Export an optimised 2×/3× asset, and check whether the
  halo should stay at header size.
- **Action rail.** Three counts (likes, comments, shares) are white text on
  bright video with no text shadow. Add a subtle shadow or scrim behind the
  counts, and check legibility over light frames.
- **Sound orbit.** The dashed double ring is decorative noise in the rail. Reduce
  it to one ring or remove it. Keep the spinning disc only if it signals playing
  audio.

## 3. States

Each interactive element needs default, hover, focus-visible, active, disabled,
loading, empty, and error states. Known gaps:

- **Events.** Empty lists are copy-only. Card taps set `selectedEvent`, which
  nothing renders, so the card does nothing. Either build the detail view or
  remove the tap affordance.
- **Following feed empty.** Copy is clear; check the button to switch feed mode
  is reachable from it.
- **Suspended and pending states.** Covered for suspensions; check the appeal
  path once the suspension lifts.

## 4. Accessibility

- **Dock contrast** is measured against a white frame: icons 5.7:1, labels 7.9:1
  (`checks.mjs`). Extend the same check to the caption, the "swipe for more" hint,
  and the rail counts.
- **Touch targets.** Keep 44px minimum. The Create control is 58px. Rail buttons
  are 46px. Check the header search button and the feed switch options.
- **Reduce transparency** is handled (solid surfaces). **Reduce motion** is
  handled by the existing media query.
- **Focus.** Visible solid outline on every control. Verify on Events, Circles,
  and the panels.

## 5. Decorative noise and anti-slop checks

- Every element should earn its place. Candidates to cut: the sound-orbit rings,
  the animated drift background behind the video (only visible before the video
  loads), and the pulsing "swipe for more" hint once the user has scrolled.
- No generic AI gradients or purple/pink accents. Keep lime/mint only.
- Copy: short, specific, product-voiced. Empty states say what to do next.

## 6. Smaller items

- **Favicon.** The browser requests `/favicon.ico` and gets a 404. Add the Glint
  mark as the favicon.
- **Share vs repost (open item 7).** The button now shows a repost icon, but it
  still opens the share sheet (copy link, native share). A real repost (resurface
  a pulse on your profile) needs a backend action and a `Repost` model. Decide
  whether to build it or keep the icon as a share control.

## 7. Verification

- After each batch: `npm run build`, `npx tsc -p server/tsconfig.json --noEmit`,
  `node .research/screenshots/checks.mjs` (currently 21/21).
- Render once per changed surface at 390px and in the desktop frame. Fix anything
  clipped, overlapping, or inert before handing off.
- Open items that need your device: the square artifact on your browser, and
  real-device scrolling and performance (headless frame rates don't reflect your
  GPU).
