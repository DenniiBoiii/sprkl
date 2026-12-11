import type { Request } from "express"

// Age assurance policy.
//
// The declared date of birth is the baseline and is enforced everywhere. Some
// regions ask for more than a declaration, so the server can challenge a new
// account and record how it was checked. Evidence is never stored: a provider
// returns a yes/no plus a reference, and that reference is all we keep.
//
// Modes:
//   off         no extra checks anywhere
//   declaration date of birth only (default, and the self-host default)
//   au          challenge Australian adults under 25 when a provider exists
//
// ID is the last resort by design. The public server should offer estimation,
// device signals and carrier checks first, and only show the ID option when
// the cheaper, less invasive routes are unavailable.

export type AgeMethodId = "DEVICE" | "ESTIMATION" | "CARRIER" | "ID"

export type AgeMethod = {
  id: AgeMethodId
  label: string
  description: string
  available: boolean
  lastResort: boolean
}

export type AgeCheckResult = {
  available: boolean
  verified?: boolean
  provider?: string
  reference?: string
  message?: string
}

export const AGE_METHOD_IDS: AgeMethodId[] = ["DEVICE", "ESTIMATION", "CARRIER", "ID"]

export function ageMode(): "off" | "declaration" | "au" {
  const raw = (process.env.AGE_ASSURANCE || "declaration").trim().toLowerCase()
  return raw === "off" || raw === "au" ? raw : "declaration"
}

export function providerName(): string {
  return (process.env.AGE_PROVIDER || "").trim().toLowerCase()
}

export function providerConfigured(): boolean {
  return providerName() !== ""
}

// Dev adapter is opt-in and refuses to run in production unless someone also
// sets AGE_ASSURANCE_ALLOW_DEV=1. It exists so the whole flow can be exercised
// before a real provider account is connected.
function devAdapter(): boolean {
  if (providerName() !== "dev") return false
  return process.env.NODE_ENV !== "production" || process.env.AGE_ASSURANCE_ALLOW_DEV === "1"
}

export function methods(): AgeMethod[] {
  const provider = providerConfigured()
  return [
    {
      id: "DEVICE",
      label: "Your phone's age signal",
      description: "Shared by the app store when you installed sprkl. Nothing else is read.",
      available: false,
      lastResort: false,
    },
    {
      id: "ESTIMATION",
      label: "A quick selfie estimate",
      description: "Estimates an age band and deletes the image. No account or document is created.",
      available: provider,
      lastResort: false,
    },
    {
      id: "CARRIER",
      label: "Your mobile account",
      description: "Your network confirms an adult line. Only a yes or no comes back.",
      available: false,
      lastResort: false,
    },
    {
      id: "ID",
      label: "Government ID",
      description: "Last resort. The document is checked by a provider and never stored by sprkl.",
      available: provider,
      lastResort: true,
    },
  ]
}

export function availableMethods(): AgeMethod[] {
  return methods().filter((method) => method.available)
}

// A challenge is only raised when there is a way to answer it, so turning on
// the AU policy without a provider cannot lock people out.
export function assuranceRequired(region: string, age: number): boolean {
  if (ageMode() !== "au") return false
  if (!providerConfigured()) return false
  if (region !== "AU") return false
  // Clear adults by declaration. 18 to 24 is the band where a fake date of
  // birth is most plausible, so that is where the challenge goes.
  return age >= 18 && age < 25
}

// Region for triggering only. A CDN country header wins; otherwise the client
// reports where it thinks it is. This can be spoofed, which is why it never
// grants access, it only decides whether to ask.
export function requestRegion(req: Request): string {
  const header =
    req.get("cf-ipcountry") ||
    req.get("x-vercel-ip-country") ||
    req.get("x-country-code") ||
    ""
  const body = typeof req.body?.region === "string" ? req.body.region : ""
  const raw = (header || body || "").trim().toUpperCase()
  return /^[A-Z]{2}$/.test(raw) ? raw : ""
}

export async function checkAge(method: AgeMethodId, payload: unknown): Promise<AgeCheckResult> {
  if (method === "DEVICE") {
    return { available: false, message: "device age signals are not available in this build yet" }
  }

  if (devAdapter()) {
    const answer = (payload as { check?: string } | null)?.check
    if (answer !== "adult" && answer !== "minor") {
      return { available: true, verified: false, provider: "dev", message: "dev adapter needs check=adult or check=minor" }
    }
    return {
      available: true,
      verified: answer === "adult",
      provider: "dev",
      reference: `dev:${method.toLowerCase()}`,
    }
  }

  // A real adapter plugs in here. Each provider gets a narrow function that
  // takes the method payload, calls its API, and returns only the result and a
  // reference. Nothing else from the response is persisted.
  return {
    available: false,
    message:
      method === "ID"
        ? "ID checks are not connected yet. They will always be the last option."
        : "this check is not connected yet",
  }
}
