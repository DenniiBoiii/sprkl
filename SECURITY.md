# Security policy

## Reporting a vulnerability

Send a private report to **admin@sprkl.site** with the subject **Security report**.

Please include:

- What you found and where it is.
- The impact you believe it has.
- Steps to reproduce, or a proof of concept.
- Whether the issue affects the public server, the web app, the Android build, or the iOS build.

Do **not** open a public GitHub issue for an exploitable bug before it has been fixed.

We aim to acknowledge a report within 72 hours. There is no paid bug bounty at this time. We will credit researchers who ask to be credited once a fix is shipped.

## Scope

- `sprkl.site` and its API.
- The Android and iOS builds distributed through Releases.
- The self-host bundle once it is public.

Out of scope: social engineering, denial-of-service testing against production, and findings that require a compromised device or account.

## Cryptography

The public server uses hybrid post-quantum TLS (`X25519MLKEM768`) on TLS 1.3. The verification command and the limits of that claim are in `QUANTUM.md`.

## How sprkl watches what it runs

The owner console has a Security centre that runs on a schedule (every six hours by default, set with `SECURITY_SCAN_HOURS`). It reads the app's npm lockfile and, on the Docker image, the Debian package list, checks them against OSV (`api.osv.dev`) and the CVE Program record service, and explains the impact of each open advisory on the app, the server and users.

The centre never patches the live server by itself. Drop-in fixes are prepared for the owner to review: a lockfile to download, or a pull request when `SECURITY_GITHUB_TOKEN` and `SECURITY_GITHUB_REPO` are set. Upgrades that cross a breaking version are flagged `MAJOR` and left to a person. New high-severity findings can be emailed to the owner (`SECURITY_ALERTS=off` turns this off).

## Activity records

The centre records break-in signals (failed sign-ins, failed 2FA codes, rejected tokens, failed signup puzzles, honeypot hits, throttled requests, AI-crawler refusals, attack-tool user agents, path probes and owner-console attempts) as counts per minute per source network prefix: a /24 for IPv4, a /48 for IPv6. A full address is never stored in these records. Entries are kept for 90 days, and owner-console actions carry a readable label as an audit trail.
