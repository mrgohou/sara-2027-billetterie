// Icônes de l’appli de contrôle (PNG), dessinées avec les pétales du logo et photographiées par Edge.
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
const svg = (size, pad) => `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 512 512">
  <rect width="512" height="512" fill="#1f2b1b"/>
  <g transform="translate(256 ${236}) scale(${0.62 * (1 - pad)}) translate(-845 -285)">${petals}</g>
  <rect x="${96 + pad * 120}" y="${404 - pad * 60}" width="${320 - pad * 240}" height="22" rx="11" fill="#68bc02"/>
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
for (const [name, size, pad] of [['controle-192.png', 192, 0], ['controle-512.png', 512, 0], ['controle-maskable-512.png', 512, 0.2], ['controle-apple-180.png', 180, 0.08]]) {
  await page.setViewport({ width: size, height: size });
  await page.setContent(`<style>html,body{margin:0}</style>${svg(size, pad)}`);
  fs.writeFileSync(path.join(root, 'admin/public/icons', name), await page.screenshot({ type: 'png', omitBackground: false }));
}
await browser.close();
edge.kill();
console.log('ok');
