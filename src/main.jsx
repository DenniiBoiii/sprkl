import React from "react"
import ReactDOM from "react-dom/client"
import App from "./App.jsx"
import LandingPage from "./LandingPage.jsx"
import WikiPage from "./WikiPage.jsx"
import RepoPage from "./RepoPage.jsx"
import DmcaPage from "./DmcaPage.jsx"
import PrivacyPage from "./PrivacyPage.jsx"
import ChangelogPage from "./ChangelogPage.jsx"
import { applyPlatformAttributes, appDeepLink, isNativeApp } from "./device.js"
import "./fonts.css"
import "./index.css"

applyPlatformAttributes()

// One bundle, five surfaces:
//   /          → public website (downloads, host-your-own, network)
//   /app       → the actual product
//   /help      → the wiki and how-tos
//   /dmca      → copyright and takedown policy
//   /privacy   → privacy policy
//   /changelog → every release, newest first
// Native builds load the bundle from the device and always get the app.
const native = isNativeApp()
const pathname = window.location.pathname
const deepLink = native ? null : appDeepLink(pathname, window.location.search, window.location.hash)
const showApp = native || /^\/app(\/|$)/.test(pathname)
const showWiki = !showApp && /^\/(help|wiki)(\/|$)/.test(pathname)
const showDmca = !showApp && !showWiki && /^\/dmca(\/|$)/.test(pathname)
const showPrivacy = !showApp && !showWiki && !showDmca && /^\/privacy(\/|$)/.test(pathname)
const showRepo = !showApp && !showWiki && !showDmca && !showPrivacy && /^\/fdroid\/repo(\/|$)/.test(pathname)
const showChangelog = !showApp && !showWiki && !showDmca && !showPrivacy && !showRepo && /^\/changelog(\/|$)/.test(pathname)

if (deepLink) {
  window.location.replace(deepLink)
}

// The website is a light surface; the app keeps its dark graphite canvas.
// Matching the browser chrome and overscroll colour avoids a dark flash.
document.documentElement.dataset.surface = showApp ? "app" : "site"
const themeMeta = document.querySelector('meta[name="theme-color"]')
if (themeMeta) themeMeta.setAttribute("content", showApp ? "#080B0A" : "#fbfbf8")

document.title = showApp
  ? "sprkl: Pulse & Circles"
  : showWiki
    ? "sprkl wiki: how sprkl works"
    : showDmca
      ? "sprkl: copyright and DMCA"
      : showPrivacy
        ? "sprkl: privacy"
        : showChangelog
          ? "sprkl: changelog"
          : "sprkl: small moments, bright circles."

ReactDOM.createRoot(document.getElementById("root")).render(
  <React.StrictMode>
    {showApp ? <App /> : showWiki ? <WikiPage /> : showDmca ? <DmcaPage /> : showPrivacy ? <PrivacyPage /> : showRepo ? <RepoPage /> : showChangelog ? <ChangelogPage /> : <LandingPage />}
  </React.StrictMode>
)
