# Transparency and moderation

This page describes how the public Sprkl server (`sprkl.site`) handles reports,
removals, and appeals. It is intentionally in the public repository so anyone
can read it, diff it, and fork it with the code. The public server follows this
document. Other nodes may set stricter local rules, but they must publish them.

Last reviewed: 2026-12-05.

## Short version

- Reports go to a human queue. A report is a request for review, not a verdict.
- Report count does not remove content by itself.
- Every removal carries a written reason that the author can read.
- Every removal can be appealed once, and the appeal is reviewed by a different
  moderator.
- The public server does not quietly demote, shadow-ban, or "reduce reach" as a
  punishment. If a decision affects a person's content, they are told.

## What happens when you report something

1. Your report is stored with the reason you picked and any note you added.
   Only one report per person per item is accepted, so nobody can inflate a
   report count by tapping repeatedly.
2. The item enters the moderation queue, grouped by the content itself rather
   than by each report. One moderator resolves the content once.
3. A moderator reviews the content and the reports together. They choose
   **no action** or **removed**.
4. Removing content requires a written note. The author sees that note in
   **Settings → Reports & appeals**.
5. You can follow your own reports in **Settings → Care Centre → Your reports**.

## Removal reasons

These match the report reasons shown in the app:

| Reason | What it covers |
| --- | --- |
| Nudity or sexual content | Sexual content involving people who did not consent, minors, or content that is illegal in the server's jurisdiction. Nudity in art or health context is not automatically removed. |
| Harassment or bullying | Targeted abuse, dogpiling, threats, or repeated unwanted contact. |
| Hate speech | Attacks on people based on protected characteristics. |
| Violence | Graphic violence, credible threats, or incitement. |
| Spam | Bulk, deceptive, or automated promotion. |
| Misinformation | False claims that create a clear risk of harm, especially about health, elections, or safety. |
| Something else | Anything the other reasons don't fit; a moderator decides. |

## Appeals

If your content is removed:

- Open **Settings → Reports & appeals**.
- The removal shows the moderator's note.
- You can appeal once. Explain what you think was missed, and add context.
- A different moderator reviews the appeal. They can uphold the removal or
  overturn it. If it is overturned, the content is restored.
- The outcome and any decision note appear in the same screen. Appeals are
  never decided silently.

Appeals are for decisions about your own content. If you want to follow a
report you filed, use the Care Centre.

## What we do not do

- We do not auto-remove content because it hit a report count.
- We do not use reports as a voting system.
- We do not tell reporters who the author is beyond what the post already shows.
- We do not show a reporter the moderator's private note to the author.
- We do not sell report data or use it for advertising.

## First-party analytics and privacy

Creator analytics are first-party and deliberately small:

- A view is recorded once per signed-in person per pulse. Re-watching does not
  inflate it, and authors do not count their own views.
- Country comes from the viewer's own locale, not an IP lookup. The local hour
  is the hour on the viewer's device.
- Age and gender identity come only from optional profile fields. Gender is
  free text, and the analytics layer groups it inclusively (women, men,
  non-binary / other, not shared).
- Demographic charts are hidden below 5 distinct viewers, and any bucket under
  3 people is suppressed. A creator cannot use the charts to identify one
  person.
- No IP addresses, device identifiers, or cross-site trackers are stored for
  analytics.

## Support resources

The Care Centre lists emergency numbers and a small set of national support
lines. Those lists are reviewed periodically and are not exhaustive. Every
country card also links to [Find A Helpline](https://findahelpline.com/), run by
ThroughLine, which verifies local services directly and covers 175+ countries.

Sprkl is not a crisis service. If someone is in immediate danger, the right
first step is the local emergency number.

## Public server commitments

For `sprkl.site` specifically:

- This document and the community guidelines are public and versioned in this
  repository.
- The moderation model above is the model the public server runs.
- Changes to this policy are made in public commits, with the date updated at
  the top of this file.
- The AGPL-3.0 license applies to the server code, so the moderation and
  analytics code can be audited and self-hosted.

## Contact

- Moderation and appeals: use the in-app reports and appeals screens.
- Security issues: see [`SECURITY.md`](../SECURITY.md).
- Copyright: see the [DMCA page](https://sprkl.site/dmca).
