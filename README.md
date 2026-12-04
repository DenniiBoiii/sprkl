# sprkl

Small moments, bright circles.

sprkl is a media-first social network for the people you actually keep up with. It runs as a web app, an Android app, and an unsigned iOS build for Sideloadly, all against the same public server at [sprkl.site](https://sprkl.site).

## Live

- **Website:** https://sprkl.site
- **Web app:** https://sprkl.site/app
- **Wiki:** https://sprkl.site/help
- **Copyright / DMCA:** https://sprkl.site/dmca

## Downloads

Current builds are attached to [Releases](../../releases) and served from the site:

- Android: `sprkl-android-v<version>.apk`
- iOS: `sprkl-ios-v<version>.ipa` (unsigned; Sideloadly or a paid Apple Developer account required for device install)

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
