import React from "react"
import { ArrowLeft, Database, Github, Mail, Server, ShieldCheck, Trash2 } from "lucide-react"
import glintLogo from "./assets/glint-logo.png"
import "./landing.css"
import "./wiki.css"
import "./dmca.css"

const CONTACT = "privacy@sprkl.site"

export default function PrivacyPage() {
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
          <a href="/privacy" aria-current="page">Privacy</a>
          <a href="/dmca">Copyright</a>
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
            <span className="lp-eyebrow"><ShieldCheck size={14} /> Privacy</span>
            <h1>What sprkl knows, and what it does not.</h1>
            <p>
              sprkl is a client for a server you choose. This page covers the public
              server at sprkl.site and the app itself. A self-hosted server is run by
              whoever operates it, and their policy applies to that server.
            </p>
            <p className="wiki-article__category">Last updated 27 December 2026</p>
          </div>

          <section className="wiki-article dmca-section">
            <p className="wiki-article__category">The short version</p>
            <h2>No ads, no tracking, no data sales.</h2>
            <div className="wiki-article__body">
              <p>
                sprkl has no advertising SDK, no third-party analytics, and no cross-site
                tracking. We do not sell personal data. The app ships with its fonts,
                icons and scripts inside the binary instead of loading them from a CDN.
              </p>
            </div>
          </section>

          <section className="wiki-article dmca-section">
            <p className="wiki-article__category">What is stored</p>
            <h2>Only what the product needs.</h2>
            <div className="wiki-article__body">
              <ul>
                <li><strong>Account:</strong> username, display name, password hash, optional email, optional 2FA secret, avatar and banner.</li>
                <li><strong>Content:</strong> pulses, photos, videos, circles, comments, messages, events and profile links you create.</li>
                <li><strong>Preferences:</strong> theme, fonts, feed order, hidden words, quiet mode, notification and privacy settings, and your chat folders.</li>
                <li><strong>Safety records:</strong> reports, blocks, mutes and moderation decisions, so the queue can be reviewed and appealed.</li>
                <li><strong>Technical:</strong> session records and server logs needed to keep the service running and to handle abuse. The owner console&rsquo;s security activity log stores counts per network prefix (a /24 for IPv4, a /48 for IPv6), never a full address, and keeps them for 90 days. Call and live media is peer-to-peer and is not recorded by the server.</li>
              </ul>
            </div>
          </section>

          <section className="wiki-article dmca-section">
            <p className="wiki-article__category">Who can use it</p>
            <h2>Adults only.</h2>
            <div className="wiki-article__body">
              <p>
                sprkl is an 18 and over platform. Signup asks for a date of birth once and
                the server refuses anyone younger, so the check cannot be skipped by
                changing the client. An account that turns out to be under 18 is removed
                and its owner can ask for the data to be exported first.
              </p>
              <p>
                A self-hosted server sets its own floor with <code>MIN_AGE_YEARS</code>;
                the public server at sprkl.site keeps 18. Self-hosted operators are
                responsible for the age rules that apply where they and their members live.
              </p>
              <p>
                <strong>In Australia,</strong> a signed-in 18 to 24 year old account can be
                asked to confirm adulthood. A date of birth far enough in the past is
                accepted silently, and anything else goes through the least invasive
                method available: a device age signal, a selfie estimate, a mobile account
                check, and only then a government ID. A provider returns a yes or no and a
                reference; sprkl never stores the document, the selfie or the provider
                payload. Until a check passes, the account stays read-only.
              </p>
            </div>
          </section>

          <section className="wiki-article dmca-section">
            <p className="wiki-article__category">AI and automated use</p>
            <h2>Your posts are not training data.</h2>
            <div className="wiki-article__body">
              <ul>
                <li><strong>No training:</strong> content posted here may not be used to train or evaluate machine learning models. The terms, <code>robots.txt</code> and the response headers say the same thing.</li>
                <li><strong>Crawler blocks:</strong> known model training agents are refused at the API, and media responses carry <code>noai, noimageai</code>.</li>
                <li><strong>No generative features:</strong> the composer does not generate images, video or captions from your posts, and nothing you write is sent to a model provider.</li>
                <li><strong>Existing checks:</strong> uploads are scanned for nudity and violence by a local model that runs on the server. That is detection of prohibited content, not analysis of your account for advertising.</li>
              </ul>
            </div>
          </section>

          <section className="wiki-article dmca-section">
            <p className="wiki-article__category">Where it lives</p>
            <h2>Your server, your operator.</h2>
            <div className="wiki-article__body">
              <p>
                On sprkl.site, data is stored on servers operated for this instance.
                On a self-hosted server, the person or team running that server controls
                the database and the media. The app can connect to either; you choose on
                the first screen and can change it later.
              </p>
              <p>
                Backups are encrypted when the operator sets <code>BACKUP_PASSPHRASE</code>.
                Circles expire after 24 hours. Deleting a post removes it from the feed;
                removing an account deletes its rows and media through the server’s
                cascade rules, subject to backup rotation.
              </p>
            </div>
          </section>

          <section className="wiki-article dmca-section">
            <p className="wiki-article__category">Third parties</p>
            <h2>Optional, and visible when used.</h2>
            <div className="wiki-article__body">
              <ul>
                <li><strong>GIPHY:</strong> if the server operator configures a GIPHY key, GIF and sticker search sends the query to GIPHY. Without a key, the feature is hidden.</li>
                <li><strong>Spotify:</strong> if a profile sets an anthem, the profile embeds Spotify’s player. Spotify may see the request and set its own cookies in that frame.</li>
                <li><strong>Email:</strong> verification, password reset and notification mail go through the operator’s mail provider.</li>
                <li><strong>Push:</strong> the F-Droid build contains no Firebase or Google Play Services and no native push registration.</li>
              </ul>
            </div>
          </section>

          <section className="wiki-article dmca-section">
            <p className="wiki-article__category">Your controls</p>
            <h2>Take it with you, or take it out.</h2>
            <div className="wiki-article__body">
              <ul>
                <li><strong>Export:</strong> Settings → Data exports every video and photo as a ZIP with a post manifest.</li>
                <li><strong>Delete:</strong> Settings → Delete account removes the account. Individual posts and messages can be deleted in place.</li>
                <li><strong>Privacy:</strong> private account, online-status visibility, last-seen granularity, blocked and muted lists, hidden words.</li>
                <li><strong>Report and appeal:</strong> the Care Centre shows the reports you filed, the decisions, and the appeal path.</li>
              </ul>
            </div>
          </section>

          <section className="wiki-article dmca-section">
            <p className="wiki-article__category">Contact</p>
            <h2>Questions or a request.</h2>
            <div className="wiki-article__body">
              <p>
                Write to <strong>{CONTACT}</strong> for access, deletion or correction
                requests, or to ask how a particular feature handles data. Include the
                username and the server (sprkl.site or your own domain).
              </p>
              <p>
                sprkl is not directed at children under 13. If you believe a child created
                an account, contact us and the account will be reviewed.
              </p>
            </div>
          </section>
        </div>

        <aside className="wiki-aside">
          <div className="wiki-aside__card">
            <p className="wiki-aside__label"><Database size={14} /> Data</p>
            <p>Account, content and preferences are the only categories stored. No ad or analytics profiles.</p>
          </div>
          <div className="wiki-aside__card">
            <p className="wiki-aside__label"><Server size={14} /> Hosting</p>
            <p>The public server is one instance. Self-hosting is supported by <code>deploy/selfhost.sh</code>.</p>
          </div>
          <div className="wiki-aside__card">
            <p className="wiki-aside__label"><Trash2 size={14} /> Deletion</p>
            <p>Export or delete from Settings. Circles expire on their own after a day.</p>
          </div>
          <div className="wiki-aside__card">
            <p className="wiki-aside__label"><Mail size={14} /> Contact</p>
            <p><a href={`mailto:${CONTACT}`}>{CONTACT}</a></p>
          </div>
        </aside>
      </main>

      <footer className="lp-footer">
        <div className="lp-footer__base">
          <p className="lp-footer__fine">© {new Date().getFullYear()} sprkl. Built for people, not metrics.</p>
          <div className="lp-footer__links">
            <a href="/help">Wiki</a>
            <a href="/privacy">Privacy</a>
            <a href="/dmca">Copyright</a>
            <a href="https://github.com/DenniiBoiii/sprkl">Source</a>
          </div>
        </div>
      </footer>
    </div>
  )
}
