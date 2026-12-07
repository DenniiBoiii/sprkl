# Quantum cryptography: what sprkl can use today

*Research note, 2026-12-04. Written after the public site and the wiki gained a
security article. This is not a marketing claim; it records what is true, what
is not, and what to do next.*

## Short answer

- **"Quantum cryptography" (QKD) is not the right tool for sprkl.** It needs
  dedicated fiber or free-space hardware, trusted relays, and short distances.
  It does not fit a browser or a mobile app.
- **Post-quantum cryptography (PQC) is available today and sprkl already uses
  part of it.** The public site negotiates the hybrid `X25519MLKEM768` key
  exchange on TLS 1.3. Caddy 2.10+ and Go 1.24+ enable it by default.
- **Do not claim "quantum-proof".** The key exchange is hybrid and
  quantum-resistant. Authentication signatures are still classical, as they are
  on almost all of the web. Data at rest is protected by ordinary disk and
  database controls.
- **No code changes are required to keep the TLS win.** The only way to lose it
  is to pin a classical-only `curves` list in the Caddyfile, which this
  deployment does not do.

## Verified on production

```
$ openssl version
OpenSSL 4.1.0

$ openssl s_client -connect sprkl.site:443 -groups X25519MLKEM768 -brief
CONNECTION ESTABLISHED
Protocol version: TLSv1.3
Ciphersuite: TLS_AES_128_GCM_SHA256
Peer certificate: CN=sprkl.site
Negotiated TLS1.3 group: X25519MLKEM768
DONE
```

The `Negotiated TLS1.3 group` line is the proof. It means the browser and Caddy
agreed on a hybrid key exchange that combines X25519 with ML-KEM-768 (FIPS 203).
A future quantum computer cannot recover the session key from a recording of
that handshake without breaking both algorithms.

## The terms, precisely

| Term | What it means | Fit for sprkl |
| --- | --- | --- |
| **QKD** (quantum key distribution) | Physics-based key exchange over dedicated fiber/free-space links. Detects eavesdropping. Needs hardware and distance limits. | No |
| **PQC** (post-quantum cryptography) | New public-key algorithms that run on normal computers. NIST standardized ML-KEM, ML-DSA, SLH-DSA. | Yes |
| **Hybrid TLS** | PQC key exchange plus a classical one, so the session stays safe if either holds. | Yes, already on |
| **PQ signatures** | ML-DSA or SLH-DSA for certificates and long-lived identity keys. | Later |

NIST published the first three PQC standards in August 2024:

- **FIPS 203**: ML-KEM (key encapsulation, formerly Kyber).
- **FIPS 204**: ML-DSA (signatures, formerly Dilithium).
- **FIPS 205**: SLH-DSA (stateless hash-based signatures, formerly SPHINCS+).

In October 2026 NIST published IR 8547, the transition guidance. It treats TLS
1.3 with hybrid key establishment as the near-term path, and sets 2030 to 2035
as the deprecation window for quantum-vulnerable public-key cryptography. The
web is already moving: F5 measured 54% of the top million sites supporting PQC
key exchange in September 2026, and an ACM measurement study found every
observed PQ negotiation used `X25519MLKEM768`.

## What sprkl should do, in order

### 1. Keep hybrid TLS on (done)

- Caddy 2.10+ with Go 1.24+ defaults to `X25519MLKEM768`.
- Do not add `tls { curves x25519 secp256r1 }` to the Caddyfile. That single
  line silently removes the PQ group.
- Add a deploy check that runs the OpenSSL probe above and fails if the
  negotiated group is not `X25519MLKEM768`.
- Keep TLS 1.2 available only for old clients; modern browsers will use 1.3.

### 2. Treat symmetric crypto as already strong

AES-256 and SHA-256 are not broken by a quantum computer in the way RSA and
ECC are. Grover's algorithm gives at most a square-root speedup, so a 256-bit
key still has a large margin. The real exposure is the public-key exchange and
signatures, not the bulk cipher.

### 3. Plan for post-quantum signatures

TLS certificates today use ECDSA or RSA signatures. A future quantum computer
could forge them, but a recorded handshake cannot be decrypted from that alone
because the session key is protected by the hybrid exchange. The migration path:

- Watch for ML-DSA support in the CA/Browser Forum and the major CAs.
- Use hybrid certificates when Caddy and the CA ecosystem support them.
- Do not self-sign production certificates as a shortcut.

### 4. Long-lived secrets need a separate review

- **Passwords:** bcrypt is one-way. Quantum computers do not reverse it
  meaningfully; password length and rate limiting matter more.
- **Session tokens:** short-lived, rotated on login. Fine for now.
- **Backups and media at rest:** use full-disk encryption with a 256-bit key.
  Plan key rotation. A "harvest now, decrypt later" attacker who steals a disk
  is a bigger practical risk than a quantum computer.
- **Federation and node identity (future):** this is where ML-DSA matters.
  A node card should be signed with a PQ signature once the tooling is stable.

### 5. Do not build QKD

QKD needs:

- a dedicated dark-fiber or free-space link,
- trusted nodes every ~100 km without quantum repeaters,
- specialized hardware at both ends,
- a key management layer that the app does not have.

It solves a different problem (key distribution with eavesdropping detection)
and cannot protect a phone on Wi-Fi. It would add cost and fragility without
protecting the actual traffic.

## If the goal is "decentralised and quantum-resistant"

Those are separate goals and should not be bundled:

- **Decentralisation:** private nodes, read replicas, repeaters, and optional
  federation. See `NODES.md`.
- **Quantum resistance:** hybrid TLS now, PQ signatures when the CA ecosystem
  ships them, and a key-rotation plan for data at rest.

A private node inherits the same TLS defaults if it runs the same Caddy image.
That is a real benefit: every self-hosted node gets hybrid PQ key exchange
without its owner understanding the cryptography.

## Concrete checklist

- [x] Verify `X25519MLKEM768` on `sprkl.site`.
- [x] Document the exact probe in the wiki.
- [ ] Add the probe to the deploy script and fail closed if it regresses.
- [x] Add `Strict-Transport-Security` with a long max-age. The public edge
      sends `max-age=31536000` without `includeSubDomains`, because
      `mail.sprkl.site` is a separate service. Add `includeSubDomains` only
      after every subdomain is confirmed HTTPS-only.
- [x] Review backup encryption and key custody. `deploy/backup.sh` encrypts
      dumps and media with AES-256 when `BACKUP_PASSPHRASE` is set; the
      passphrase must live off the server. See `DEPLOY.md`.
- [ ] Track ML-DSA support in Caddy, the CA/Browser Forum, and the chosen CA.
- [ ] For node identity, design a signed node card with a PQ signature and a
      classical fallback during the transition.

## Sources

- NIST, FIPS 203/204/205 (August 2024).
- NIST, IR 8547, *Transition to Post-Quantum Cryptography Standards* (October
  2026).
- Caddy documentation, `tls` directive: `x25519mlkem768` curve.
- Caddy 2.10 release and the `X25519MLKEM768` commit (February 2025).
- F5 Labs, *2026 State of PQC on the Web* (September 2026).
- ACM, *Mind the Gap: Policy vs Reality in Post-Quantum TLS Deployment* (2026).
