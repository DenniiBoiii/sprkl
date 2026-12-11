import React from "react"
import ReactDOM from "react-dom/client"
import App from "./App.jsx"
import LandingPage from "./LandingPage.jsx"
import WikiPage from "./WikiPage.jsx"
import RepoPage from "./RepoPage.jsx"
import DmcaPage from "./DmcaPage.jsx"
import PrivacyPage from "./PrivacyPage.jsx"
import { applyPlatformAttributes, appDeepLink, isNativeApp } from "./device.js"
import "./fonts.css"
import "./index.css"

applyPlatformAttributes()

// One bundle, four surfaces:
//   /       → public website (downloads, host-your-own, network)
//   /app    → the actual product
//   /help   → the wiki and how-tos
//   /dmca   → copyright and takedown policy
// Native builds load the bundle from the device and always get the app.
const native = isNativeApp()
const pathname = window.location.pathname
const deepLink = native ? null : appDeepLink(pathname, window.location.search, window.location.hash)
const showApp = native || /^\/app(\/|$)/.test(pathname)
const showWiki = !showApp && /^\/(help|wiki)(\/|$)/.test(pathname)
const showDmca = !showApp && !showWiki && /^\/dmca(\/|$)/.test(pathname)
const showPrivacy = !showApp && !showWiki && !showDmca && /^\/privacy(\/|$)/.test(pathname)
const showRepo = !showApp && !showWiki && !showDmca && !showPrivacy && /^\/fdroid\/repo(\/|$)/.test(pathname)

if (deepLink) {
  window.location.replace(deepLink)
}

document.title = showApp
  ? "sprkl: Pulse & Circles"
  : showWiki
    ? "sprkl wiki: how sprkl works"
    : showDmca
      ? "sprkl: copyright and DMCA"
      : showPrivacy
        ? "sprkl: privacy"
        : "sprkl: small moments, bright circles."

ReactDOM.createRoot(document.getElementById("root")).render(
  <React.StrictMode>
    {showApp ? <App /> : showWiki ? <WikiPage /> : showDmca ? <DmcaPage /> : showPrivacy ? <PrivacyPage /> : showRepo ? <RepoPage /> : <LandingPage />}
  </React.StrictMode>
)
