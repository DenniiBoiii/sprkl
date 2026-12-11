import React, { useState } from "react"
import { ArrowLeft, Check, Copy } from "lucide-react"
import glintLogo from "./assets/glint-logo.png"
import "./landing.css"

// The page behind https://sprkl.site/fdroid/repo. F-Droid clients request the
// index files directly, but anyone who taps the same link in a browser lands
// here instead of the site shell, so the address and fingerprint are copyable.

const REPO = "https://sprkl.site/fdroid/repo"
const FINGERPRINT =
  "E9:01:A4:0B:1E:41:16:35:42:79:C9:0A:99:7D:1A:46:99:E5:F6:81:1A:6E:3D:11:EF:F8:7B:AF:6E:20:6E:72"

function CopyField({ label, value, mono }) {
  const [copied, setCopied] = useState(false)

  async function copy() {
    try {
      await navigator.clipboard.writeText(value)
      setCopied(true)
      setTimeout(() => setCopied(false), 1800)
    } catch {
      setCopied(false)
    }
  }

  return (
    <div className="repo__field">
      <span className="repo__label">{label}</span>
      <div className="repo__value">
        <code className={mono ? "repo__code repo__code--mono" : "repo__code"}>{value}</code>
        <button type="button" className="repo__copy" onClick={copy} aria-label={`Copy ${label.toLowerCase()}`}>
          {copied ? <Check size={14} /> : <Copy size={14} />}
          {copied ? "Copied" : "Copy"}
        </button>
      </div>
    </div>
  )
}

export default function RepoPage() {
  return (
    <div className="lp repo">
      <header className="repo__bar">
        <a className="repo__back" href="/">
          <ArrowLeft size={16} /> sprkl.site
        </a>
        <img src={glintLogo} alt="" className="repo__mark" />
        <span className="repo__badge">App repository</span>
      </header>

      <main className="repo__main">
        <p className="lp-eyebrow">Android updates, no store account</p>
        <h1>Add sprkl to F-Droid.</h1>
        <p className="repo__lede">
          This address is a signed app repository, not a web page. Point F-Droid or Droid-ify at it once and
          new sprkl builds arrive as normal updates.
        </p>

        <ol className="repo__steps">
          <li>Open F-Droid or Droid-ify.</li>
          <li>Go to Settings, then Repositories, then Add repository.</li>
          <li>Paste the address and save. The name can be anything.</li>
          <li>Refresh the repository list. sprkl appears with the current build.</li>
        </ol>

        <CopyField label="Repository" value={REPO} />

        <CopyField label="Index fingerprint" value={FINGERPRINT} mono />

        <p className="repo__hint">
          The client checks that fingerprint on every refresh. If it does not match, the repository was not
          served by us.
        </p>

        <div className="repo__note">
          Builds before 1.2.76 used a different signing key. If Android refuses an update, uninstall the old
          app once. Your account and messages stay on the server.
        </div>

        <div className="repo__actions">
          <a className="lp-btn lp-btn--soft" href="/downloads/sprkl-android-latest.apk">
            Download the APK directly
          </a>
          <a className="lp-btn lp-btn--soft" href="/help#install">
            Read the install guide
          </a>
        </div>
      </main>

      <footer className="repo__footer">
        sprkl is AGPL-3.0. Source, changelog and the rest of the site live at{" "}
        <a href="/">sprkl.site</a>.
      </footer>
    </div>
  )
}
