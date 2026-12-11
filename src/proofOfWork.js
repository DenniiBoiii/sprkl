// Signup proof of work, solved in the browser.
//
// The server sends a random challenge and a bit difficulty. We look for the
// smallest nonce whose SHA-256 hash starts with that many zero bits. The whole
// thing is local: no captcha network, no third-party script, no CDN, which is
// what keeps the F-Droid build self-contained.
//
// SHA-256 is implemented here rather than through crypto.subtle because
// subtle.digest is async per call, and a hundred thousand awaited promises
// costs far more than the hashing itself. Inputs are short (challenge plus a
// decimal nonce), so one padded block is enough.

const K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
])

const rotr = (x, n) => (x >>> n) | (x << (32 - n))

const block = new Uint8Array(64)
const words = new Uint32Array(64)

// Writes `len` bits of length and hashes the padded block. Returns the digest.
function hashBlock(len) {
  block[len] = 0x80
  block.fill(0, len + 1)
  const bits = len * 8
  block[62] = (bits >>> 8) & 0xff
  block[63] = bits & 0xff

  for (let i = 0; i < 16; i += 1) {
    const o = i * 4
    words[i] = (block[o] << 24) | (block[o + 1] << 16) | (block[o + 2] << 8) | block[o + 3]
  }
  for (let i = 16; i < 64; i += 1) {
    const x = words[i - 15]
    const y = words[i - 2]
    const s0 = rotr(x, 7) ^ rotr(x, 18) ^ (x >>> 3)
    const s1 = rotr(y, 17) ^ rotr(y, 19) ^ (y >>> 10)
    words[i] = (words[i - 16] + s0 + words[i - 7] + s1) | 0
  }

  let a = 0x6a09e667
  let b = 0xbb67ae85
  let c = 0x3c6ef372
  let d = 0xa54ff53a
  let e = 0x510e527f
  let f = 0x9b05688c
  let g = 0x1f83d9ab
  let h = 0x5be0cd19

  for (let i = 0; i < 64; i += 1) {
    const s1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)
    const ch = (e & f) ^ (~e & g)
    const t1 = (h + s1 + ch + K[i] + words[i]) | 0
    const s0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)
    const maj = (a & b) ^ (a & c) ^ (b & c)
    const t2 = (s0 + maj) | 0
    h = g
    g = f
    f = e
    e = (d + t1) | 0
    d = c
    c = b
    b = a
    a = (t1 + t2) | 0
  }

  // The digest is the working variables plus the initial hash values.
  const digest = new Uint8Array(32)
  const state = [
    (a + 0x6a09e667) | 0,
    (b + 0xbb67ae85) | 0,
    (c + 0x3c6ef372) | 0,
    (d + 0xa54ff53a) | 0,
    (e + 0x510e527f) | 0,
    (f + 0x9b05688c) | 0,
    (g + 0x1f83d9ab) | 0,
    (h + 0x5be0cd19) | 0,
  ]
  for (let i = 0; i < 8; i += 1) {
    const v = state[i]
    digest[i * 4] = (v >>> 24) & 0xff
    digest[i * 4 + 1] = (v >>> 16) & 0xff
    digest[i * 4 + 2] = (v >>> 8) & 0xff
    digest[i * 4 + 3] = v & 0xff
  }
  return digest
}

export function leadingZeroBits(bytes) {
  let bits = 0
  for (const byte of bytes) {
    if (byte === 0) {
      bits += 8
      continue
    }
    bits += Math.clz32(byte) - 24
    break
  }
  return bits
}

export function sha256Short(text) {
  if (text.length > 55) throw new Error("sha256Short only takes short inputs")
  for (let i = 0; i < text.length; i += 1) block[i] = text.charCodeAt(i) & 0xff
  const digest = hashBlock(text.length)
  return Array.from(digest, (b) => b.toString(16).padStart(2, "0")).join("")
}

// Returns the nonce as a string. Throws if the browser cannot find one in
// reasonable time, which only happens on a badly underpowered device.
export async function solveChallenge(challenge, { onProgress, timeoutMs = 45000 } = {}) {
  if (!challenge?.challenge || !challenge?.difficulty) throw new Error("captcha challenge is missing")

  const prefix = `${challenge.challenge}:`
  if (prefix.length > 48) throw new Error("captcha challenge is malformed")
  for (let i = 0; i < prefix.length; i += 1) block[i] = prefix.charCodeAt(i)

  const difficulty = challenge.difficulty
  const started = Date.now()
  let nonce = 0

  for (;;) {
    const digits = String(nonce)
    const len = prefix.length + digits.length
    for (let i = 0; i < digits.length; i += 1) block[prefix.length + i] = digits.charCodeAt(i)

    if (leadingZeroBits(hashBlock(len)) >= difficulty) return String(nonce)

    nonce += 1
    if ((nonce & 0x3fff) === 0) {
      onProgress?.(nonce)
      await new Promise((resolve) => setTimeout(resolve, 0))
      if (Date.now() - started > timeoutMs) throw new Error("captcha took too long on this device")
    }
  }
}
