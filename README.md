# sprkl

Small moments, bright circles.

sprkl is a media-first social network for the people you actually keep up with. It runs as a web app, an Android app, and an unsigned iOS build for Sideloadly, all against the same public server at [sprkl.site](https://sprkl.site).

> Social media, done for people by people.

## Why sprkl exists

The playbook for short-form media, reach, and community has been gatekept by a handful of large platforms. The tools that decide what gets seen, how a circle is moderated, and how a feed is built are treated as private property, then rented back to the people who make the culture.

Well i think that is backwards.

sprkl is an attempt to hand those tools back. A real short-form video and photo feed. Circles for close friends. Messages, group chats, and calls. Moderation with receipts. Personalisation that is yours. A public server anyone can join, and a path to running your own node.

No invented metrics. No rented reach. No black box. You can share the lens that shapes your feed, or switch ranking off entirely.

## Live

- **Website:** https://sprkl.site
- **Web app:** https://sprkl.site/app
- **Wiki:** https://sprkl.site/help
- **Copyright / DMCA:** https://sprkl.site/dmca

## Downloads

Current builds are attached to [Releases](../../releases) and served from the site:

- Android: `sprkl-android-v<version>.apk`
- iOS: `sprkl-ios-v<version>.ipa` (unsigned; Sideloadly or a paid Apple Developer account required for device install)

Android updates can also arrive through the project's own F-Droid compatible
repository, `https://sprkl.site/fdroid/repo`. Add it once in F-Droid or
Droid-ify and new builds install like any other app.

The iOS build is not an App Store build. TestFlight needs a paid Apple Developer Program account.

## What is in it

- **Pulse:** a short-video and photo feed with Discover and Following-only modes.
- **Circles:** 24-hour posts for close friends, custom audiences, and viewer analytics.
- **Feedprint:** a shareable feed lens built from the topics you actually engage with.
- **Messages:** one-to-one chats, group chats, message requests, online status, and calls.
- **Group calls:** small peer-to-peer voice and video calls from a group thread.
- **Passport and stamps:** collectible profile stamps and community artwork.
- **Events:** casual and business listings with RSVPs.
- **Moderation:** reports, appeals, roles, suspensions, reputation, AI-assisted content scanning, and an owner console.
- **Personalisation:** themes, font pairs, avatar frames, banners, Spotify anthems, and haptics.
- **Self-hosting:** a private node can run the same API, web app, Postgres, and Caddy stack.

## Transparency is a feature, not a policy page

- **Share your algorithm.** A feedprint is a shareable lens built from the topics you actually engage with. Send the link, and someone can browse your lens or try the code. It is not a black box.
- **Turn it off.** Chronological is the default and is never hidden. Following-only removes discovery entirely. The ranked For you mode is marked coming soon instead of being silently shipped.
- **Filter before delivery.** Muted topics are removed before the feed is built, not hidden after the fact.
- **Hide the scoreboard.** Like, comment, and share counts can be turned off.
- **Moderation with receipts.** Reports, appeals, suspensions, and resolutions require a written decision note. You can read why content was removed and appeal it.
- **Take your data.** Export a JSON copy of everything or delete the account.

## Screenshots

<p align="center">
  <img src="docs/screenshots/landing-hero.png" alt="sprkl public homepage with the editorial hero and real product screenshots" width="100%">
</p>
<p align="center">
  <img src="docs/screenshots/landing-features.png" alt="sprkl homepage feature section with the editorial type system" width="49%">
  <img src="docs/screenshots/landing-host.png" alt="sprkl homepage self-host panel and waitlist" width="49%">
</p>
<p align="center">
  <img src="docs/screenshots/fyp-mobile.png" alt="sprkl For You feed on mobile" width="48%">
  <img src="docs/screenshots/transparency.png" alt="sprkl feed order, following-only, hide counts, and muted topics controls" width="48%">
</p>
<p align="center">
  <img src="docs/screenshots/profile.png" alt="sprkl profile page with photo grid" width="48%">
  <img src="docs/screenshots/app-mobile.png" alt="sprkl mobile messages with Chats, Groups, Requests, and Calls" width="48%">
</p>
<p align="center">
  <img src="docs/screenshots/fyp-desktop.png" alt="sprkl desktop For You feed" width="100%">
</p>
<p align="center"><em>Demo data, captured from the running app.</em></p>

## Security

The public server negotiates hybrid post-quantum TLS (`X25519MLKEM768`) on TLS 1.3. Details and the exact verification command are in [QUANTUM.md](QUANTUM.md).

## Development

Requirements: Node 22+, Postgres 16, npm.

```bash
cp .env.example .env
npm install
npx prisma migrate deploy
npm run server      # API on :3001
npm run dev         # web on :5173
```

Production builds:

```bash
npm run build
npx tsc -p server/tsconfig.json --noEmit
```

Deployment notes live in the repository docs and are intentionally kept separate from this public overview.

## Self-hosting

The one-command self-host installer is not public yet. The network plan, including media edges, read replicas, and repeaters, is in [NODES.md](NODES.md). The roadmap is in [ROADMAP.md](ROADMAP.md).

## Copyright

If you believe content on the public server infringes your copyright, read the [DMCA page](https://sprkl.site/dmca). The designated contact for the public server is `admin@sprkl.site`.

## License

See [LICENSE](LICENSE).
