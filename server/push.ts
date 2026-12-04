// Native push delivery (APNs for iOS, FCM HTTP v1 for Android).
//
// This module is intentionally credential-driven: if the matching env vars are
// absent it logs once and no-ops, so local development and CI don't need any
// Apple/Google secrets. In production set:
//
//   FCM_SERVICE_ACCOUNT        Firebase service-account JSON (raw or base64)
//   APNS_KEY_ID                Apple APNs auth key id
//   APNS_TEAM_ID               Apple developer team id
//   APNS_PRIVATE_KEY           contents of the .p8 key (newlines allowed)
//   APNS_BUNDLE_ID             iOS bundle id, e.g. com.sprkl.app
//   APNS_ENV                   "production" (default) or "sandbox"
//
// Tokens that Apple/Google report as unregistered are deleted from the DB so
// the table self-heals as devices are wiped or apps uninstalled.

import { createPrivateKey, createSign, sign as cryptoSign } from "node:crypto"
import http2 from "node:http2"
import type { PrismaClient } from "@prisma/client"

export type PushPayload = {
  title: string
  body: string
  data?: Record<string, string>
  badge?: number
  sound?: string
}

type ServiceAccount = {
  project_id: string
  client_email: string
  private_key: string
}

let warnedFcm = false
let warnedApns = false
let fcmCache: { token: string; expiresAt: number } | null = null
let apnsJwtCache: { jwt: string; expiresAt: number } | null = null

const b64url = (input: Buffer | string) =>
  Buffer.from(input)
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "")

function readServiceAccount(): ServiceAccount | null {
  const raw = process.env.FCM_SERVICE_ACCOUNT
  if (!raw) return null
  try {
    const text = raw.trim().startsWith("{") ? raw : Buffer.from(raw, "base64").toString("utf8")
    const parsed = JSON.parse(text) as ServiceAccount
    if (!parsed.project_id || !parsed.client_email || !parsed.private_key) return null
    return parsed
  } catch {
    return null
  }
}

async function fcmAccessToken(): Promise<string | null> {
  const now = Math.floor(Date.now() / 1000)
  if (fcmCache && fcmCache.expiresAt > now + 60) return fcmCache.token
  const sa = readServiceAccount()
  if (!sa) {
    if (!warnedFcm) {
      console.warn("[push] FCM_SERVICE_ACCOUNT not set — Android pushes are disabled")
      warnedFcm = true
    }
    return null
  }
  const header = { alg: "RS256", typ: "JWT" }
  const claims = {
    iss: sa.client_email,
    scope: "https://www.googleapis.com/auth/firebase.messaging",
    aud: "https://oauth2.googleapis.com/token",
    iat: now,
    exp: now + 3600,
  }
  const unsigned = `${b64url(JSON.stringify(header))}.${b64url(JSON.stringify(claims))}`
  const signer = createSign("RSA-SHA256")
  signer.update(unsigned)
  signer.end()
  const assertion = `${unsigned}.${b64url(signer.sign(sa.private_key))}`

  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion,
    }),
  })
  if (!res.ok) {
    console.error("[push] FCM token exchange failed", res.status, await res.text())
    return null
  }
  const body = (await res.json()) as { access_token?: string; expires_in?: number }
  if (!body.access_token) return null
  fcmCache = { token: body.access_token, expiresAt: now + (body.expires_in ?? 3600) }
  return body.access_token
}

async function sendFcm(prisma: PrismaClient, token: string, payload: PushPayload) {
  const sa = readServiceAccount()
  if (!sa) return
  const accessToken = await fcmAccessToken()
  if (!accessToken) return

  const res = await fetch(`https://fcm.googleapis.com/v1/projects/${sa.project_id}/messages:send`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      message: {
        token,
        notification: { title: payload.title, body: payload.body },
        data: payload.data ?? {},
        android: {
          priority: "high",
          notification: { sound: payload.sound ?? "default" },
        },
      },
    }),
  })

  if (res.ok) return
  const text = await res.text()
  // A dead token comes back 404 with UNREGISTERED / NOT_FOUND in the body.
  if (res.status === 404 || /UNREGISTERED|NOT_FOUND|INVALID_ARGUMENT/i.test(text)) {
    await prisma.pushToken.deleteMany({ where: { token } }).catch(() => {})
    return
  }
  console.error("[push] FCM send failed", res.status, text.slice(0, 300))
}

function apnsJwt(): string | null {
  const keyId = process.env.APNS_KEY_ID
  const teamId = process.env.APNS_TEAM_ID
  const privateKey = process.env.APNS_PRIVATE_KEY?.replace(/\\n/g, "\n")
  if (!keyId || !teamId || !privateKey) {
    if (!warnedApns) {
      console.warn("[push] APNS_KEY_ID/APNS_TEAM_ID/APNS_PRIVATE_KEY not set — iOS pushes are disabled")
      warnedApns = true
    }
    return null
  }
  const now = Math.floor(Date.now() / 1000)
  if (apnsJwtCache && apnsJwtCache.expiresAt > now + 60) return apnsJwtCache.jwt
  const header = b64url(JSON.stringify({ alg: "ES256", kid: keyId }))
  const claims = b64url(JSON.stringify({ iss: teamId, iat: now }))
  const unsigned = `${header}.${claims}`
  const signature = cryptoSign("sha256", Buffer.from(unsigned), {
    key: createPrivateKey(privateKey),
    dsaEncoding: "ieee-p1363",
  })
  const jwt = `${unsigned}.${b64url(signature)}`
  apnsJwtCache = { jwt, expiresAt: now + 50 * 60 }
  return jwt
}

async function sendApns(prisma: PrismaClient, token: string, payload: PushPayload) {
  const bundleId = process.env.APNS_BUNDLE_ID
  const jwt = apnsJwt()
  if (!bundleId || !jwt) return

  const host = process.env.APNS_ENV === "sandbox" ? "https://api.sandbox.push.apple.com" : "https://api.push.apple.com"
  const body = JSON.stringify({
    aps: {
      alert: { title: payload.title, body: payload.body },
      sound: payload.sound ?? "default",
      ...(payload.badge ? { badge: payload.badge } : {}),
    },
    ...(payload.data ?? {}),
  })

  await new Promise<void>((resolve) => {
    const client = http2.connect(host)
    const req = client.request({
      ":method": "POST",
      ":path": `/3/device/${token}`,
      authorization: `bearer ${jwt}`,
      "apns-topic": bundleId,
      "apns-push-type": "alert",
      "apns-priority": "10",
      "content-type": "application/json",
    })
    let responseBody = ""
    req.on("response", (headers) => {
      const status = Number(headers[":status"] ?? 0)
      if (status === 410) {
        prisma.pushToken.deleteMany({ where: { token } }).catch(() => {})
      }
    })
    req.on("data", (chunk) => { responseBody += chunk })
    req.on("end", () => {
      if (responseBody && /Unregistered|BadDeviceToken/i.test(responseBody)) {
        prisma.pushToken.deleteMany({ where: { token } }).catch(() => {})
      } else if (responseBody) {
        console.error("[push] APNs send failed", responseBody.slice(0, 300))
      }
      client.close()
      resolve()
    })
    req.on("error", (err) => {
      console.error("[push] APNs request error", err.message)
      client.close()
      resolve()
    })
    req.end(body)
  })
}

// Deliver one notification to every device the user has registered. Never
// throws: push is best-effort and must not fail the action that caused it.
export async function sendPushToUser(prisma: PrismaClient, userId: string, payload: PushPayload) {
  try {
    const tokens = await prisma.pushToken.findMany({
      where: { userId },
      select: { token: true, platform: true },
    })
    if (tokens.length === 0) return
    await Promise.all(
      tokens.map((row) =>
        (row.platform === "ios" ? sendApns(prisma, row.token, payload) : sendFcm(prisma, row.token, payload)).catch(
          (err) => console.error("[push] delivery failed", err?.message ?? err),
        ),
      ),
    )
  } catch (err) {
    console.error("[push] sendPushToUser failed", (err as Error).message)
  }
}
