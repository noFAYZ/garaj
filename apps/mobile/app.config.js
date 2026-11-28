const { withAndroidManifest, withMainActivity } = require('expo/config-plugins');

/**
 * The API a build talks to: `API_URL` from its EAS build profile (eas.json), else app.json's own
 * `extra.apiUrl` — so a test build can point at a tunnel without the address living in app.json.
 */
const withApiUrl = (config) => ({
  ...config,
  extra: { ...config.extra, ...(process.env.API_URL ? { apiUrl: process.env.API_URL } : {}) },
});

/**
 * Portrait on phones only. Play flags a manifest `screenOrientation` lock (Android 16 ignores it on
 * tablets/foldables anyway), so the manifest stays unlocked and MainActivity locks portrait at
 * runtime when the smallest width is under 600dp — the same line Android 16 draws. iOS keeps
 * app.json's `orientation: portrait`.
 * ponytail: checked once in onCreate (smallestScreenSize is in configChanges), so a pre-16 foldable
 * keeps whichever state it launched in until restarted; add onConfigurationChanged if that matters.
 */
const withPhonePortrait = (config) => {
  config = withAndroidManifest(config, (c) => {
    for (const a of c.modResults.manifest.application?.[0]?.activity ?? []) {
      delete a.$['android:screenOrientation'];
    }
    return c;
  });
  return withMainActivity(config, (c) => {
    const lock =
      'if (resources.configuration.smallestScreenWidthDp < 600) requestedOrientation = android.content.pm.ActivityInfo.SCREEN_ORIENTATION_PORTRAIT';
    if (!c.modResults.contents.includes(lock)) {
      c.modResults.contents = c.modResults.contents.replace(
        /super\.onCreate\([^)]*\)/,
        (m) => `${m}\n    ${lock}`,
      );
    }
    return c;
  });
};

module.exports = ({ config }) => withPhonePortrait(withApiUrl(config));
