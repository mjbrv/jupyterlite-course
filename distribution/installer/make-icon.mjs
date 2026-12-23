// Draws brand/logo.svg into koolgee/koolgee.ico (the app window, Start menu and installer icon).
// Sizes up to 24 px use brand/logo-small.svg, a simpler drawing that stays clear when tiny.
// Run it after changing the logo, from ui-tests (which has Playwright installed):
//     cd ui-tests && node ../distribution/installer/make-icon.mjs
import { createRequire } from 'node:module';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(join(process.cwd(), 'noop.js'));
const { chromium } = require('playwright');

const distribution = join(dirname(fileURLToPath(import.meta.url)), '..');
const svgUrl = name =>
  'data:image/svg+xml;base64,' + readFileSync(join(distribution, 'brand', name)).toString('base64');
const logo = svgUrl('logo.svg');
const smallLogo = svgUrl('logo-small.svg');
const logoFor = size => (size <= 24 ? smallLogo : logo);
const sizes = [16, 24, 32, 48, 64, 128, 256];

const browser = await chromium.launch();
const page = await browser.newPage();

/** The logo drawn at `size` pixels, as RGBA bytes, top row first. */
async function rgba(size) {
  return Buffer.from(
    await page.evaluate(
      async ([url, n]) => {
        const img = new Image();
        img.src = url;
        await img.decode();
        const canvas = document.createElement('canvas');
        canvas.width = canvas.height = n;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0, n, n);
        return Array.from(ctx.getImageData(0, 0, n, n).data);
      },
      [logoFor(size), size]
    )
  );
}

/**
 * The 256 px image is PNG (allowed from Windows Vista on); smaller ones are classic
 * 32-bit bitmaps, which every icon reader accepts, Inno Setup's SetupIconFile included:
 * a BITMAPINFOHEADER with double height, BGRA rows bottom-up, then an all-clear AND mask.
 */
async function image(size) {
  if (size >= 256) {
    await page.setViewportSize({ width: size, height: size });
    await page.setContent(
      `<style>html,body{margin:0;background:transparent}img{display:block}</style><img src="${logoFor(size)}" width="${size}" height="${size}">`
    );
    return page.locator('img').screenshot({ omitBackground: true });
  }
  const pixels = await rgba(size);
  const maskRow = Math.ceil(size / 32) * 4;
  const dib = Buffer.alloc(40 + size * size * 4 + maskRow * size);
  dib.writeUInt32LE(40, 0);
  dib.writeInt32LE(size, 4);
  dib.writeInt32LE(size * 2, 8);
  dib.writeUInt16LE(1, 12);
  dib.writeUInt16LE(32, 14);
  dib.writeUInt32LE(size * size * 4 + maskRow * size, 20);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const from = ((size - 1 - y) * size + x) * 4;
      const to = 40 + (y * size + x) * 4;
      dib[to] = pixels[from + 2];
      dib[to + 1] = pixels[from + 1];
      dib[to + 2] = pixels[from];
      dib[to + 3] = pixels[from + 3];
    }
  }
  return dib;
}

const pngs = [];
for (const size of sizes) {
  pngs.push(await image(size));
}
await browser.close();

// An .ico is a small header, one 16-byte entry per size, then each image.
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
