// render.cjs — draws showcase.html with headless Chrome and cuts the strip into Play's 1080×1920
// screenshots, out/01…07. Usage, from anywhere: node apps/mobile/store/play/render.cjs
const { execFileSync } = require('node:child_process');
const { mkdtempSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

// sharp comes with the landing's Next (its own dependency); borrowed rather than added to the app.
const next = path.dirname(
  require.resolve('next/package.json', { paths: [path.join(__dirname, '../../../landing')] }),
);
const sharp = require(require.resolve('sharp', { paths: [next] }));
const CHROME = process.env.CHROME ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe';

const NAMES = ['garage', 'vin', 'specs', 'fill-up', 'reminders', 'cost', 'parts'];
const W = 1080;
const H = 1920;

const out = path.join(__dirname, 'out');
const strip = path.join(out, 'strip.png');
const profile = mkdtempSync(path.join(tmpdir(), 'garajj-store-'));
try {
  execFileSync(CHROME, [
    '--headless=new',
    '--disable-gpu',
    '--hide-scrollbars',
    '--force-device-scale-factor=1',
    `--window-size=${W * NAMES.length},${H}`,
    // Fonts load from disk beside the page; the serif comes from Google Fonts.
    '--allow-file-access-from-files',
    '--virtual-time-budget=10000',
    `--user-data-dir=${profile}`,
    `--screenshot=${strip}`,
    pathToFileURL(path.join(__dirname, 'showcase.html')).href,
  ]);
} finally {
  rmSync(profile, { recursive: true, force: true });
}

(async () => {
  for (const [index, name] of NAMES.entries()) {
    const file = path.join(out, `${String(index + 1).padStart(2, '0')}-${name}.png`);
    await sharp(strip).extract({ left: index * W, top: 0, width: W, height: H }).png().toFile(file);
    console.log(path.relative(process.cwd(), file));
  }
  // A small look at the whole set, side by side.
  await sharp(strip).resize(2520).jpeg({ quality: 88 }).toFile(path.join(out, 'preview.jpg'));
  rmSync(strip);
})();
