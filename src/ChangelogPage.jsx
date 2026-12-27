import React from "react"
import { ArrowLeft, ArrowUpRight, Github } from "lucide-react"
import glintLogo from "./assets/glint-logo.png"
import { CHANGELOG } from "./changelog.js"
import "./landing.css"

// The full release history, newest first. The homepage links here instead of
// carrying every entry beneath the fold.
export default function ChangelogPage() {
  return (
    <div className="lp changelog-page">
      <header className="lp-nav">
        <a className="lp-brand" href="/" aria-label="sprkl home">
          <img src={glintLogo} alt="" />
          <span>sprkl</span>
        </a>
        <nav className="lp-nav__links" aria-label="Main">
          <a href="/">Home</a>
          <a href="/app">Web app</a>
          <a href="/help">Wiki</a>
          <a href="/changelog" aria-current="page">Changelog</a>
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
          <a className="lp-btn lp-btn--solid lp-btn--sm" href="/app">Open sprkl <ArrowUpRight size={13} /></a>
        </div>
      </header>

      <main className="lp-section lp-changelog">
        <div className="lp-changelog__layout">
          <div className="lp-section__head lp-changelog__head">
            <span className="lp-eyebrow">Changelog</span>
            <h1>What shipped, newest first.</h1>
            <p>Concrete changes, not a marketing timeline. The app archives every build by platform and version.</p>
          </div>
          <div className="lp-changelog__list">
            {CHANGELOG.map((release) => (
              <article key={release.version} className="lp-release">
                <div className="lp-release__meta">
                  <span className="lp-release__version">v{release.version}</span>
                  <time dateTime={release.date}>{release.date}</time>
                </div>
                <h3>{release.title}</h3>
                <ul>
                  {release.items.map((item) => (
                    <li key={item}>{item}</li>
                  ))}
                </ul>
              </article>
            ))}
          </div>
        </div>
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
          <a href="/changelog">Changelog</a>
        </div>
        <p className="lp-footer__fine">© {new Date().getFullYear()} sprkl. Built for people, not metrics.</p>
      </footer>
    </div>
  )
}
