const { withAndroidManifest } = require('expo/config-plugins');

/**
 * The API a build talks to: `API_URL` from its EAS build profile (eas.json), else app.json's own
 * `extra.apiUrl` — so a test build can point at a tunnel without the address living in app.json.
 */
const withApiUrl = (config) => ({
  ...config,
  extra: { ...config.extra, ...(process.env.API_URL ? { apiUrl: process.env.API_URL } : {}) },
});

/**
 * No orientation lock on Android (Play, 2026-12: "remove resizability and orientation restrictions";
 * Android 16 ignores them on large screens). A manifest `screenOrientation` and a runtime
 * `setRequestedOrientation` in MainActivity were both flagged, so the activity is left free to
 * rotate. iOS keeps app.json's `orientation: portrait`.
 */
const withFreeOrientation = (config) =>
  withAndroidManifest(config, (c) => {
    for (const a of c.modResults.manifest.application?.[0]?.activity ?? []) {
      delete a.$['android:screenOrientation'];
      delete a.$['android:resizeableActivity'];
    }
    return c;
  });

module.exports = ({ config }) => withFreeOrientation(withApiUrl(config));
