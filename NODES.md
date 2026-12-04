# Nodes, repeaters, and a second home for sprkl

*Research + a concrete plan for running sprkl on more than one machine.
Written 2026-12-04, alongside the public website and the first self-host
waitlist.*

The short version: **yes, this is feasible**, but "repeater" hides three very
different problems. Solve them in this order — each step is useful on its own
and none of them require a rewrite.

1. Move media to a regional edge. (Days. Biggest win per hour.)
2. Add a read-only North American replica. (Weeks. Real latency win.)
3. Federate writes and identity between independent nodes. (Months. Only if
   people actually want separate servers.)

A cousin's spare machine in the US is a great fit for step 1 and step 2. It is
a poor fit for step 3 as the *first* move.

---

## What "node" and "repeater" should mean here

| Term | Meaning in sprkl | Writes? |
| --- | --- | --- |
| **Primary** | The canonical server: accounts, posts, messages, moderation. Today `sprkl.site`. | Yes |
| **Media edge** | Caches photos/video and serves `/media/*` close to viewers. | No |
| **Read replica** | A second API + Postgres read replica. Serves feeds, profiles, search. | No |
| **Repeater** | A read replica + media cache + TURN relay in one box. Advertises itself to the primary. | No |
| **Independent node** | A separate sprkl install with its own accounts. Optional federation later. | Yes, locally |

The important distinction is **read path vs write path**. Almost all traffic
is reads (feed, media, profiles). Writes are small and can always go home to
the primary. That is what makes a repeater practical.

---

## Where the current app makes this easy

- **One origin for API + web.** Caddy proxies `/api/*` to the API container and
  serves the built SPA. A node can reuse the exact same shape.
- **Media is already key-based.** The API returns keys like
  `avatars/abc.jpg`; the client turns them into URLs with `api.mediaUrl()`.
  Pointing that at a different host is a base-URL change, not a schema change.
- **`GET /api/node/info` exists.** It returns `name`, `role`, `region`,
  `version`, `primary`, `features`, and server time. Use it for health checks
  and for the landing page's node cards.
- **DM/WebSocket is one prefix.** `/api/ws` already multiplexes messages,
  calls, and group events, so a repeater can proxy it without new protocols.
- **Postgres is a single database.** Streaming replication is a configuration
  change, not an application change.

---

## Phase 1 — Media edge (recommended first)

**Goal:** a photo or video opens fast in the US without touching the EU API.

Options, cheapest first:

1. **Put Caddy in front of a US object-store mirror.**
   - The primary writes media to local disk as it does today.
   - A one-way sync (`rclone`, `rsync`, or S3 replication) copies new objects to
     the US box or to Cloudflare R2 / Backblaze B2.
   - DNS: `media.sprkl.site` → US edge with a cache; fall back to the primary on
     a miss.
   - The app needs one new setting: `MEDIA_BASE_URL`. `api.mediaUrl()` already
     centralizes URL construction, so this is a one-line client change plus a
     Caddy route.

2. **Cloudflare in front of the existing media.**
   - Zero new hardware, instant global cache, but it adds a third party and a
     cache-invalidation story. Good stopgap; not a "node".

3. **Full mirror on the cousin's machine.**
   - Caddy `file_server` with `Cache-Control: public, max-age=31536000,
     immutable` on `/media/*`.
   - A cron/`systemd` timer runs `rclone sync` from the primary every minute.
   - Because keys are content-addressed-ish (uuid filenames), stale-cache bugs
     are rare; deletions are the only thing to be careful about.

**Effort:** 1–2 days. **Risk:** low. **User-visible win:** large.

**What not to do:** don't mirror the whole `media/` directory with `rsync
--delete` if the primary is actively uploading. Use a write-ahead list or
`rclone sync` with a small delay, and keep the primary authoritative.

---

## Phase 2 — North American read replica + repeater

**Goal:** feeds, profiles, and search answer from Virginia/Oregon instead of
Europe; writes still go to the primary.

### Topology

```
                    ┌────────────────────────────┐
   writes  ───────▶ │  Primary (EU)              │
                    │  API + Postgres primary    │
                    │  media origin              │
                    └──────────┬─────────────────┘
                               │ streaming replication (TLS)
                               │ + media sync
                    ┌──────────▼─────────────────┐
   reads   ───────▶ │  Repeater (US)             │
                    │  API (read-only)           │
                    │  Postgres hot standby      │
                    │  Caddy media cache         │
                    │  coturn relay              │
                    └────────────────────────────┘
```

### Database

- Use Postgres **streaming replication** (`primary_conninfo`, replication
  slot). The replica is a hot standby: it accepts read queries and rejects
  writes. That is exactly the safety property we want.
- The API connects to the replica with a read-only role. Any accidental write
  fails loudly instead of diverging.
- Migrations run **only on the primary**, then replicate. The replica's
  container must not run `prisma migrate deploy`.
- Lag is typically < 1s on a decent link. Show "just now" content from the
  primary for the author's own writes, or route the first few seconds of a
  session's own reads to the primary.

### API routing

Two viable shapes:

1. **Edge chooses per request (recommended).**
   - `api.sprkl.site` resolves via GeoDNS to the nearest repeater.
   - The repeater serves `GET` requests from its replica and **proxies every
     non-GET** to the primary.
   - `/api/ws` proxies to the primary (or terminates at the repeater and
     forwards frames).
   - The client never changes; it still calls the same origin.

2. **Client chooses a server.**
   - The app already has a custom-server picker (`src/servers.js`). A repeater
     could be offered as a saved server.
   - Simpler to ship, worse UX: the picker becomes a latency decision the user
     shouldn't have to make.

Go with (1). Keep the custom-server path for real self-hosters.

### Caddy sketch

```caddy
# On the repeater
{$DOMAIN} {
  encode zstd gzip

  # Reads → local API, writes → primary.
  @read method GET HEAD
  handle @read {
    uri strip_prefix /api
    reverse_proxy api-read:3001
  }
  handle /api/* {
    uri strip_prefix /api
    reverse_proxy https://sprkl.site/api {
      header_up Host sprkl.site
    }
  }

  # WebSocket stays on the primary for now.
  handle /api/ws* {
    reverse_proxy https://sprkl.site/api
  }

  handle {
    root * /srv
    try_files {path} /index.html
    file_server
  }
}
```

### Calls

The public Metered TURN relay is fine for testing, not for a product. A
repeater is the natural place for **coturn**:

- `turn:turn-us.sprkl.site:3478` (UDP/TCP) and `turns:...:5349` (TLS).
- The client already builds an `iceServers` array in `CallSheet`; make it a
  config response so the app can pick the nearest relay.
- Media stays peer-to-peer when possible; TURN only relays when NAT demands it.
- coturn needs a public IP, a TLS cert, and a shared secret. Budget ~1 day.

This is probably the most immediately valuable part for the cousin's box: US
callers stop hairpinning through Europe.

### Operational requirements for the US box

- Static public IPv4 (or a tunnel with a stable endpoint).
- 4 vCPU / 8 GB RAM / 100 GB SSD is plenty for a read replica + media cache.
- Outbound access to the primary on 5432 (replication) and 443 (proxying).
- A UPS or at least clean shutdowns; a replica that loses power repeatedly is
  an ops tax.
- Monitoring: the primary should alert if replica lag > 30s or the repeater
  misses two heartbeats.
- Backups stay on the primary. A replica is not a backup.

---

## Phase 3 — Independent nodes and federation (only if wanted)

This is the hard one, and it is a product decision before it is a technical
one.

**What people mean by "host your own":**

- *A private circle on my own box* (no federation): easy. It is the current
  stack with a one-command installer. Accounts are local. This is the first
  self-host release.
- *My node talks to your node*: identity, handle collisions, follow graphs,
  moderation, media rights, and message delivery all become distributed
  systems problems. ActivityPub is the obvious reference, but sprkl's model
  (pulses, circles, feedprints, calls) is not a 1:1 fit.

**Recommended sequence:**

1. Ship a single-node self-host installer with local accounts. No federation.
2. Add a signed "node card" (`/api/node/info` + public key) so nodes can be
   listed and verified.
3. Add **follow-by-remote-handle** as the first federated primitive:
   `@mara@node.example`. Start with public pulses only.
4. Add remote media caching and a takedown/block list.
5. Only then consider remote DMs and calls.

Do not start with remote DMs. Message delivery, read receipts, and call
signalling across unreliable home connections will eat the roadmap.

---

## What I would do next (concrete)

**This week**

- [ ] Add `MEDIA_BASE_URL` support to the API/client and a US media cache on
      the cousin's box.
- [ ] Put `GET /api/node/info` behind a small health dashboard on the landing
      page (role, region, version, last seen).
- [ ] Move the TURN list into `GET /api/config` so relays are selectable.

**Next month**

- [ ] Stand up a Postgres hot standby on the US box and a read-only API.
- [ ] GeoDNS or a simple latency-based redirect for `api.sprkl.site`.
- [ ] coturn on the US box, advertised through `/api/config`.

**When the self-host installer ships**

- [ ] One-command Docker Compose bundle (already close).
- [ ] `sprkl node init` that writes `.env`, generates secrets, and prints the
      DNS records to create.
- [ ] A node registry page: name, region, version, public key, status.
- [ ] Then, and only then, discuss federated identity.

---

## Risks and honest trade-offs

- **Consistency.** A read replica will occasionally show a post a second late.
  Acceptable for a social feed; not acceptable for "did my message send?".
  Route the sender's own writes and DM reads to the primary.
- **Legal / abuse.** A US repeater is still your service. Keep moderation and
  takedown on the primary, and make the repeater unable to accept writes.
- **Home hardware.** Residential upload, CGNAT, and power cuts make a home box
  a bad *primary*. It is a fine cache/replica. Use a tunnel if there is no
  static IP.
- **Cost.** A US VPS is ~$12–24/mo; the cousin's hardware is cheaper but comes
  with a human on call. Budget for monitoring either way.
- **Security.** Replication traffic and the write proxy must be TLS-only.
  Restrict Postgres to the repeater's IP. Never expose the primary database
  publicly.
- **Split brain.** Never let a repeater accept writes "temporarily". If the
  primary is down, the repeater serves stale reads and says so.

---

## Bottom line

A US repeater is worth doing, and the cousin's machine can host the useful
half of it (media + reads + TURN) without any risky federation work. Start
with media, then the read replica, then calls. Treat "independent nodes with
federated identity" as a separate product bet, not a deployment detail.
