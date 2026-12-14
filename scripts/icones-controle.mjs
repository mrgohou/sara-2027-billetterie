// Icônes des applis de contrôle (PNG), dessinées avec les pétales du logo et photographiées par Edge.
// Entrée principale : bande verte « scan » ; Espaces : pastille « ESPACES ».
// npm : node scripts/icones-controle.mjs
import puppeteer from 'puppeteer-core';
import fs from 'node:fs';
import os from 'node:os';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
const root = path.resolve(import.meta.dirname, "..");
const { PETALS, petalPath } = await import(pathToFileURL(path.join(root, 'src/logo.js')).href);
const petals = PETALS.map((p) => `<path d="${petalPath(p).d}" fill="${p[5]}"/>`).join('');
// pétales : boîte ≈ x 520-1170, y 40-520 ; on les centre dans un carré, avec une bande verte « scan » en bas
const svg = (size, pad, spaces = false) => `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 512 512">
  <rect width="512" height="512" fill="#1f2b1b"/>
  <g transform="translate(256 ${spaces ? 214 : 236}) scale(${(spaces ? 0.54 : 0.62) * (1 - pad)}) translate(-845 -285)">${petals}</g>
  ${spaces
    ? `<rect x="${86 + pad * 110}" y="${372 - pad * 60}" width="${340 - pad * 220}" height="${84 - pad * 24}" rx="${42 - pad * 12}" fill="#009688"/>
  <text x="256" y="${428 - pad * 78}" text-anchor="middle" font-family="Dosis, Arial, sans-serif" font-weight="700" font-size="${56 - pad * 18}" letter-spacing="3" fill="#fff">ESPACES</text>`
    : `<rect x="${96 + pad * 120}" y="${404 - pad * 60}" width="${320 - pad * 240}" height="22" rx="11" fill="#68bc02"/>`}
</svg>`;
const EDGE = ['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Microsoft/Edge/Application/msedge.exe'].find((p) => fs.existsSync(p));
// Edge à part, profil jetable : ne touche jamais à l'Edge ouvert de l'utilisateur (comme les tests du parcours)
const PORT = 9333;
const edge = spawn(EDGE, ['--headless=new', `--remote-debugging-port=${PORT}`, `--user-data-dir=${fs.mkdtempSync(path.join(os.tmpdir(), 'sara-icones-'))}`, '--no-first-run', 'about:blank'], { stdio: 'ignore' });
let browser;
for (let i = 0; i < 50 && !browser; i++) {
  await new Promise((r) => setTimeout(r, 200));
  browser = await puppeteer.connect({ browserURL: `http://127.0.0.1:${PORT}` }).catch(() => null);
}
const page = await browser.newPage();
const font = `@font-face{font-family:Dosis;font-weight:700;src:url(data:font/woff;base64,${fs.readFileSync(path.join(root, 'node_modules/@fontsource/dosis/files/dosis-latin-700-normal.woff')).toString('base64')})}`;
for (const spaces of [false, true]) {
  const prefix = spaces ? 'controle-espaces' : 'controle';
  for (const [name, size, pad] of [['192.png', 192, 0], ['512.png', 512, 0], ['maskable-512.png', 512, 0.2], ['apple-180.png', 180, 0.08]]) {
    await page.setViewport({ width: size, height: size });
    await page.setContent(`<style>${font}html,body{margin:0}</style>${svg(size, pad, spaces)}`);
    await page.evaluate(() => document.fonts.ready);
    fs.writeFileSync(path.join(root, 'admin/public/icons', `${prefix}-${name}`), await page.screenshot({ type: 'png', omitBackground: false }));
  }
}
await browser.close();
edge.kill();
console.log('ok');
