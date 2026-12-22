// Draws brand/logo.svg into koolgee/koolgee.ico (the app window, Start menu and installer icon).
// Run it after changing the logo, from ui-tests (which has Playwright installed):
//     cd ui-tests && node ../distribution/installer/make-icon.mjs
import { createRequire } from 'node:module';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(join(process.cwd(), 'noop.js'));
const { chromium } = require('playwright');

const distribution = join(dirname(fileURLToPath(import.meta.url)), '..');
const svg = readFileSync(join(distribution, 'brand', 'logo.svg'), 'utf-8');
const sizes = [16, 24, 32, 48, 64, 128, 256];

const browser = await chromium.launch();
const page = await browser.newPage();
const pngs = [];
for (const size of sizes) {
  await page.setViewportSize({ width: size, height: size });
  await page.setContent(
    `<style>html,body{margin:0;background:transparent}svg{display:block;width:${size}px;height:${size}px}</style>${svg}`
  );
  pngs.push(await page.locator('svg').screenshot({ omitBackground: true }));
}
await browser.close();

// An .ico is a small header, one 16-byte entry per size, then each image (PNG is allowed).
const header = Buffer.alloc(6 + 16 * sizes.length);
header.writeUInt16LE(0, 0);
header.writeUInt16LE(1, 2);
header.writeUInt16LE(sizes.length, 4);
let offset = header.length;
sizes.forEach((size, i) => {
  const entry = 6 + 16 * i;
  header.writeUInt8(size >= 256 ? 0 : size, entry);
  header.writeUInt8(size >= 256 ? 0 : size, entry + 1);
  header.writeUInt16LE(1, entry + 4); // colour planes
  header.writeUInt16LE(32, entry + 6); // bits per pixel
  header.writeUInt32LE(pngs[i].length, entry + 8);
  header.writeUInt32LE(offset, entry + 12);
  offset += pngs[i].length;
});
const out = join(distribution, 'koolgee', 'koolgee.ico');
writeFileSync(out, Buffer.concat([header, ...pngs]));
console.log(`Wrote ${out}`);
