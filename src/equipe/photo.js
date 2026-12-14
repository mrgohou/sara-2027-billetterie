// Photo d'identité d'un membre : recadrée au centre en portrait 4:5, 400 × 500, en JPEG de moins de 60 000 octets.
const W = 400;
const H = 500;
const MAX = 60000;

/** Taille en octets d'une data URL base64. */
const bytes = (url) => Math.floor(((url.length - url.indexOf(',') - 1) * 3) / 4);

/** Réduit une photo (fichier ou blob) en data URL JPEG prête à envoyer. */
export async function photoToJpeg(file) {
  const img = await createImageBitmap(file, { imageOrientation: 'from-image' });
  const scale = Math.max(W / img.width, H / img.height);
  const sw = W / scale;
  const sh = H / scale;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, W, H);
  ctx.drawImage(img, (img.width - sw) / 2, (img.height - sh) / 2, sw, sh, 0, 0, W, H);
  img.close?.();
  let url = '';
  for (let q = 0.85; q >= 0.4 - 1e-9; q -= 0.1) {
    url = canvas.toDataURL('image/jpeg', q);
    if (bytes(url) <= MAX) return url;
  }
  return url;
}
