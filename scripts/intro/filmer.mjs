// Filme le vol d'ouverture dans la vraie scène 3D : src/intro/*.mp4 et dernière image (*.webp).
// À refaire quand l'aspect du salon change vu d'ensemble.   node scripts/intro/filmer.mjs
import fs from 'node:fs';
import path from 'node:path';
import puppeteer from 'puppeteer-core';
import { createServer } from 'vite';

const ROOT = path.resolve(import.meta.dirname, '../..');
const OUT = path.join(ROOT, 'src/intro');
const EDGE = ['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Microsoft/Edge/Application/msedge.exe'].find((p) => fs.existsSync(p));
const FPS = 30;
const SECONDS = 1.5;
const FORMATS = [
  { name: 'paysage', width: 1280, height: 720, bitrate: 3_500_000 },
  { name: 'portrait', width: 576, height: 1152, bitrate: 2_800_000 },
];

process.env.VITE_SUPABASE_URL = '';
const server = await createServer({ root: ROOT, logLevel: 'error', server: { port: 5179 } });
await server.listen();
const browser = await puppeteer.launch({ executablePath: EDGE, headless: true, protocolTimeout: 180000, args: ['--use-angle=d3d11', '--ignore-gpu-blocklist', '--mute-audio'] });
try {
  for (const f of FORMATS) {
    const page = await browser.newPage();
    await page.setViewport({ width: f.width, height: f.height });
    await page.goto(`${server.resolvedUrls.local[0]}?quality=high`, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => window.__sara, { timeout: 90000 });
    const { film, still, frames } = await page.evaluate(async ({ FPS, SECONDS, width, height, bitrate }) => {
      const q = window.__sara;
      await q.modelsReady;
      for (const s of q.stands) s.status = 'free';
      q.system.refresh();
      await new Promise((r) => setTimeout(r, 3000)); // ombres et textures en place
      q.renderer.setPixelRatio(1);
      q.director.post.setSize(innerWidth, innerHeight);
      q.director.playIntro();
      const { tl } = q.director;
      tl.pause();
      const n = Math.round(FPS * SECONDS);
      const shots = [];
      for (let i = 0; i < n; i++) {
        tl.progress(Math.min(0.9999, i / (n - 1)));
        q.camera.clearViewOffset();
        q.camera.near = Math.min(30, Math.max(0.1, q.camera.position.y * 0.04));
        q.camera.updateProjectionMatrix();
        q.director.post.render(1 / FPS, i / FPS);
        shots.push(await createImageBitmap(q.renderer.domElement, { resizeWidth: width, resizeHeight: height, resizeQuality: 'high' }));
      }
      const cv = Object.assign(document.createElement('canvas'), { width, height });
      const g = cv.getContext('2d');
      const b64 = (blob) => new Promise((r) => Object.assign(new FileReader(), { onload: (e) => r(e.target.result.split(',')[1]) }).readAsDataURL(blob));
      const record = async () => {
        const stream = cv.captureStream(0);
        const rec = new MediaRecorder(stream, { mimeType: 'video/mp4;codecs=avc1.640028', videoBitsPerSecond: bitrate });
        const parts = [];
        rec.ondataavailable = (e) => parts.push(e.data);
        const stopped = new Promise((r) => (rec.onstop = r));
        g.drawImage(shots[0], 0, 0);
        rec.start();
        const t0 = performance.now();
        for (let i = 0; i < n; i++) {
          while (performance.now() - t0 < (i * 1000) / FPS) await new Promise((r) => setTimeout(r, 1));
          g.drawImage(shots[i], 0, 0);
          stream.getVideoTracks()[0].requestFrame();
        }
        await new Promise((r) => setTimeout(r, 60));
        rec.stop();
        await stopped;
        return new Blob(parts);
      };
      let film = await record(); // la première prise peut être vide, le temps que l'encodeur démarre
      for (let k = 0; k < 5; k++) film = await record();
      const still = await new Promise((r) => cv.toBlob(r, 'image/webp', 0.8));
      return { film: await b64(film), still: await b64(still), frames: n };
    }, { FPS, SECONDS, ...f });
    for (const [ext, data] of [['mp4', film], ['webp', still]]) {
      const file = path.join(OUT, `${f.name}.${ext}`);
      if (data.length < 20000) throw new Error(`${f.name}.${ext} : fichier vide, relancer`);
      fs.writeFileSync(file, Buffer.from(data, 'base64'));
      console.log(`${f.name}.${ext} : ${Math.round(fs.statSync(file).size / 1024)} ko${ext === 'mp4' ? `, ${frames} images` : ''}`);
    }
    await page.close();
  }
} finally {
  await browser.close();
  await server.close();
}
