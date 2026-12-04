// Copies the newest archived Android / iOS build into the public site and
// writes downloads/manifest.json so the landing page always advertises the
// real current version. Run after archiving a build:
//
//   node scripts/sync-downloads.mjs
//
// Source: ~/Downloads/sprkl-builds/sprkl-<platform>-v<version>.<apk|ipa>
// Output: public/downloads/ (shipped in the web image)

import fs from "node:fs"
import path from "node:path"
import os from "node:os"

const sourceDir = path.join(os.homedir(), "Downloads", "sprkl-builds")
const outDir = path.resolve("public", "downloads")

function versionParts(name) {
  return name.replace(/^v/, "").split(".").map((n) => Number.parseInt(n, 10) || 0)
}

function compareVersions(a, b) {
  const av = versionParts(a)
  const bv = versionParts(b)
  for (let i = 0; i < Math.max(av.length, bv.length); i += 1) {
    if ((av[i] || 0) !== (bv[i] || 0)) return (av[i] || 0) - (bv[i] || 0)
  }
  return 0
}

function newest(platform, ext) {
  if (!fs.existsSync(sourceDir)) return null
  const pattern = new RegExp(`^sprkl-${platform}-v([0-9.]+)\\.${ext}$`)
  const matches = fs.readdirSync(sourceDir)
    .map((file) => {
      const m = file.match(pattern)
      return m ? { file, version: m[1] } : null
    })
    .filter(Boolean)
    .sort((a, b) => compareVersions(a.version, b.version))
  return matches.at(-1) ?? null
}

const android = newest("android", "apk")
const ios = newest("ios", "ipa")

if (!android && !ios) {
  console.error(`No builds found in ${sourceDir}`)
  process.exit(1)
}

if (android?.version !== undefined && ios?.version !== undefined && android.version !== ios.version) {
  console.warn(`Warning: Android is v${android.version} but iOS is v${ios.version}`)
}

const version = android?.version || ios?.version
fs.mkdirSync(outDir, { recursive: true })

const manifest = {
  version,
  built: new Date().toISOString().slice(0, 10),
  android: null,
  ios: null,
}

for (const [platform, entry, ext] of [["android", android, "apk"], ["ios", ios, "ipa"]]) {
  if (!entry) continue
  const versioned = `sprkl-${platform}-v${entry.version}.${ext}`
  const latest = `sprkl-${platform}-latest.${ext}`
  const from = path.join(sourceDir, entry.file)
  fs.copyFileSync(from, path.join(outDir, versioned))
  fs.copyFileSync(from, path.join(outDir, latest))
  manifest[platform] = {
    file: versioned,
    latest,
    size: fs.statSync(from).size,
    version: entry.version,
  }
}

fs.writeFileSync(path.join(outDir, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`)
console.log(`Synced v${version} → ${outDir}`)
console.log(JSON.stringify(manifest, null, 2))
