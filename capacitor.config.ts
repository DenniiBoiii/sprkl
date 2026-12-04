import type { CapacitorConfig } from "@capacitor/cli";

const config: CapacitorConfig = {
  appId: "com.sprkl.app",
  appName: "sprkl",
  webDir: "dist",
  // The app bundles its UI and talks to a plain-http API on the LAN. Capacitor's
  // default https://localhost origin made Chrome block every http image and
  // video as mixed content (API calls only warned). Serving the WebView over
  // http://localhost keeps the origin scheme-consistent with the API, and
  // localhost is still a secure context, so camera/mic keep working.
  server: {
    androidScheme: "http",
  },
  android: {
    allowMixedContent: true,
  },
};

export default config;
