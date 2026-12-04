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
