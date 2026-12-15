// Génère les icônes PNG (PWA, iPhone) à partir de public/img/logo.svg, avec un vrai navigateur.
// Lancer : node scripts/build-png-icons.mjs (Playwright + Chromium nécessaires).
import fs from 'node:fs/promises';
import { chromium } from '@playwright/test';

const svg = await fs.readFile('public/img/logo.svg', 'utf8');
const dataUrl = `data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`;
const ICONS = [
  { file: 'icon-192.png', size: 192, bg: null, pad: 0.06 },
  { file: 'icon-512.png', size: 512, bg: null, pad: 0.06 },
  { file: 'icon-maskable-512.png', size: 512, bg: '#17151c', pad: 0.2 },
  { file: 'apple-touch-icon.png', size: 180, bg: '#17151c', pad: 0.14 },
];
const browser = await chromium.launch();
const page = await browser.newPage();
for (const ic of ICONS) {
  await page.setViewportSize({ width: ic.size, height: ic.size });
  const inner = Math.round(ic.size * (1 - ic.pad * 2));
  await page.setContent(`<html><body style="margin:0;width:${ic.size}px;height:${ic.size}px;display:grid;place-items:center;background:${ic.bg || 'transparent'}">
    <img src="${dataUrl}" style="width:${inner}px;height:${inner}px"></body></html>`);
  await page.screenshot({ path: `public/img/${ic.file}`, omitBackground: !ic.bg });
  console.log('écrit', ic.file);
}
await browser.close();
