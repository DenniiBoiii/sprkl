import React, { useMemo, useState } from "react"
import { ArrowLeft, Check, FileText, Github, Mail, Scale, ShieldAlert } from "lucide-react"
import glintLogo from "./assets/glint-logo.png"
import "./landing.css"
import "./wiki.css"
import "./dmca.css"

const CONTACT = "admin@sprkl.site"

export default function DmcaPage() {
  const [form, setForm] = useState({ name: "", email: "", owner: "", work: "", urls: "", signature: "" })
  const [goodFaith, setGoodFaith] = useState(false)
  const [accurate, setAccurate] = useState(false)

  const set = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.value }))
  const valid = form.name.trim() && form.email.trim() && form.work.trim() && form.urls.trim() && form.signature.trim() && goodFaith && accurate

  const mailto = useMemo(() => {
    const subject = `DMCA Takedown Request: ${form.work.trim() || "copyrighted work"}`
    const body = [
      "DMCA Takedown Request",
      "",
      `Name: ${form.name}`,
      `Email: ${form.email}`,
      `Copyright owner: ${form.owner || form.name}`,
      "",
      "Copyrighted work:",
      form.work,
      "",
      "Infringing material (URLs on sprkl.site):",
      form.urls,
      "",
      "Good faith statement: I have a good faith belief that the use of the material described above is not authorized by the copyright owner, its agent, or the law.",
      "Accuracy statement: I swear, under penalty of perjury, that the information in this notice is accurate and that I am the copyright owner or authorized to act on the copyright owner's behalf.",
      "",
      `Signature: ${form.signature}`,
      "",
      `Sent to ${CONTACT} from the sprkl DMCA page.`,
    ].join("\n")
    return `mailto:${CONTACT}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`
  }, [form])

  return (
    <div className="lp dmca">
      <header className="lp-nav">
        <a className="lp-brand" href="/" aria-label="sprkl home">
          <img src={glintLogo} alt="" />
          <span>sprkl</span>
        </a>
        <nav className="lp-nav__links" aria-label="Main">
          <a href="/">Home</a>
          <a href="/app">Web app</a>
          <a href="/help">Wiki</a>
          <a href="/dmca" aria-current="page">Copyright</a>
        </nav>
        <div className="lp-nav__actions">
          <a className="lp-btn lp-btn--soft lp-btn--sm" href="/">
            <ArrowLeft size={14} /> Site
          </a>
          <a
            className="lp-btn lp-btn--soft lp-btn--sm lp-icon-btn lp-nav__github"
            href="https://github.com/DenniiBoiii/sprkl"
            target="_blank"
            rel="noreferrer"
            aria-label="sprkl on GitHub"
            title="sprkl on GitHub"
          >
            <Github size={16} />
          </a>
          <a className="lp-btn lp-btn--solid lp-btn--sm" href="/app">Open sprkl</a>
        </div>
      </header>

      <main className="wiki-main dmca-main">
        <div className="wiki-content dmca-content">
          <div className="wiki-hero">
            <span className="lp-eyebrow"><Scale size={14} /> Copyright</span>
            <h1>DMCA takedown requests.</h1>
            <p>
              sprkl.site is a public server. People upload their own posts, photos, and videos.
              If you believe content on this server infringes your copyright, send a notice to
              <strong> {CONTACT}</strong> with the subject <strong>DMCA Takedown Request</strong>.
            </p>
          </div>

          <section className="wiki-article dmca-section">
            <p className="wiki-article__category">Before you send</p>
            <h2>What a valid notice needs</h2>
            <div className="wiki-article__body">
              <p>A notice must include all of the following. Incomplete notices may be returned so the missing information can be added.</p>
              <ol>
                <li>A physical or electronic signature of the copyright owner, or a person authorized to act on their behalf.</li>
                <li>Identification of the copyrighted work you say is infringed. If one notice covers several works, include a list.</li>
                <li>Identification of the material you say is infringing, with enough detail for us to find it. Include the full URL on sprkl.site.</li>
                <li>Your name, address, telephone number, and email address.</li>
                <li>A statement that you have a good faith belief the use is not authorized by the copyright owner, its agent, or the law.</li>
                <li>A statement, under penalty of perjury, that the information in the notice is accurate and that you are the copyright owner or authorized to act for them.</li>
              </ol>
              <p><strong>Do not send a notice for content you do not own or have authority to represent.</strong> Misrepresentations can create liability under 17 U.S.C. §512(f).</p>
            </div>
          </section>

          <section className="wiki-article dmca-section">
            <p className="wiki-article__category">Draft a notice</p>
            <h2>Build the email</h2>
            <div className="wiki-article__body">
              <p>Fill this in and press the button. It opens a pre-filled email draft in your mail app. Nothing is submitted to sprkl until you send that email.</p>
              <form className="dmca-form" onSubmit={(e) => e.preventDefault()}>
                <div className="dmca-form__row">
                  <label>
                    <span>Your name</span>
                    <input value={form.name} onChange={set("name")} required autoComplete="name" />
                  </label>
                  <label>
                    <span>Your email</span>
                    <input value={form.email} onChange={set("email")} type="email" required autoComplete="email" />
                  </label>
                </div>
                <label>
                  <span>Copyright owner (if different)</span>
                  <input value={form.owner} onChange={set("owner")} />
                </label>
                <label>
                  <span>Copyrighted work</span>
                  <input value={form.work} onChange={set("work")} required placeholder="Title, registration, or a short description" />
                </label>
                <label>
                  <span>Infringing URLs on sprkl.site</span>
                  <textarea
                    value={form.urls}
                    onChange={set("urls")}
                    required
                    rows={4}
                    placeholder={"https://sprkl.site/app#pulse-...\nhttps://sprkl.site/app#pulse-..."}
                  />
                </label>
                <label>
                  <span>Typed signature</span>
                  <input value={form.signature} onChange={set("signature")} required placeholder="Your full legal name" />
                </label>
                <label className="dmca-check">
                  <input type="checkbox" checked={goodFaith} onChange={(e) => setGoodFaith(e.target.checked)} />
                  <span>I have a good faith belief that the use is not authorized by the copyright owner, its agent, or the law.</span>
                </label>
                <label className="dmca-check">
                  <input type="checkbox" checked={accurate} onChange={(e) => setAccurate(e.target.checked)} />
                  <span>I swear, under penalty of perjury, that this notice is accurate and that I own the work or am authorized to act for the owner.</span>
                </label>
                <div className="dmca-form__actions">
                  <button
                    type="button"
                    className="lp-btn lp-btn--solid"
                    disabled={!valid}
                    onClick={() => { if (valid) window.location.href = mailto }}
                  >
                    <Mail size={16} /> Open email draft
                  </button>
                  <a className="lp-btn lp-btn--soft" href={`mailto:${CONTACT}`}>{CONTACT}</a>
                </div>
                {!valid && <p className="dmca-form__hint">Fill every field and both statements to enable the draft.</p>}
              </form>
            </div>
          </section>

          <section className="wiki-article dmca-section">
            <p className="wiki-article__category">After a notice</p>
            <h2>What happens next</h2>
            <div className="wiki-article__body">
              <ul>
                <li>We review the notice and may ask for missing information.</li>
                <li>If it is complete and valid, the identified content is removed or disabled while the claim is handled.</li>
                <li>The account that posted it is told what was removed and why, unless the law or a court order says otherwise.</li>
                <li>That account can send a counter-notice if it believes the removal was a mistake.</li>
                <li>Repeated valid notices against an account can lead to suspension or termination.</li>
              </ul>
              <h3>Counter-notice</h3>
              <p>A counter-notice should include your signature, identification of the removed material and where it appeared, a statement under penalty of perjury that you have a good faith belief it was removed by mistake or misidentification, and your name, address, and phone number, plus consent to the jurisdiction of the appropriate court.</p>
              <p>Send a counter-notice to <a href={`mailto:${CONTACT}?subject=DMCA%20Counter-Notice`}>{CONTACT}</a> with the subject <strong>DMCA Counter-Notice</strong>.</p>
            </div>
          </section>

          <section className="wiki-article dmca-section">
            <p className="wiki-article__category">Policy</p>
            <h2>Repeat infringers and bad notices</h2>
            <div className="wiki-article__body">
              <p>Accounts that receive repeated valid copyright notices may be suspended or terminated. We keep a record of notices and counter-notices so decisions are consistent.</p>
              <p>If you send a notice knowing that the material is not infringing, or that you are not authorized to act for the owner, you may be liable for damages, including costs and attorney fees, under 17 U.S.C. §512(f).</p>
              <p>This page is a practical policy summary, not legal advice. If you are unsure about your rights, speak to a lawyer.</p>
            </div>
          </section>
        </div>

        <aside className="wiki-side dmca-side">
          <div className="wiki-side__head">
            <FileText size={16} style={{ color: "var(--lp-lime)" }} />
            <span>Quick checklist</span>
          </div>
          <div className="dmca-side__card">
            <p><Check size={14} /> Signature</p>
            <p><Check size={14} /> The work you own</p>
            <p><Check size={14} /> The exact sprkl URLs</p>
            <p><Check size={14} /> Your contact details</p>
            <p><Check size={14} /> Good faith statement</p>
            <p><Check size={14} /> Accuracy under penalty of perjury</p>
          </div>
          <div className="dmca-side__card">
            <p className="dmca-side__title"><Mail size={14} /> Contact</p>
            <a href={`mailto:${CONTACT}`}>{CONTACT}</a>
            <p className="dmca-side__fine">Subject: DMCA Takedown Request</p>
          </div>
          <div className="dmca-side__card dmca-side__warn">
            <p className="dmca-side__title"><ShieldAlert size={14} /> Do not abuse this</p>
            <p className="dmca-side__fine">Only send a notice for content you own or are authorized to represent. False notices can create liability.</p>
          </div>
          <a className="dmca-side__link" href="/help#copyright">Read the copyright how-to</a>
        </aside>
      </main>

      <footer className="lp-footer">
        <div className="lp-footer__brand">
          <img src={glintLogo} alt="" />
          <div>
            <strong>sprkl</strong>
            <span>small moments, bright circles.</span>
          </div>
        </div>
        <div className="lp-footer__links">
          <a href="/">Home</a>
          <a href="/app">Web app</a>
          <a href="/help">Wiki</a>
          <a href="/dmca">Copyright</a>
        </div>
        <p className="lp-footer__fine">© {new Date().getFullYear()} sprkl. Built for people, not metrics.</p>
      </footer>
    </div>
  )
}
