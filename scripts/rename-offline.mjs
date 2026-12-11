// Range le fichier unique produit par le build hors ligne sous un nom explicite.
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const dir = path.join(root, 'livrables', 'hors-ligne');
const out = path.join(root, 'livrables', 'SARA_2027_Billetterie_hors_ligne.html');
fs.renameSync(path.join(dir, 'index.html'), out);
fs.rmSync(dir, { recursive: true, force: true });
console.log(`→ ${path.relative(root, out)} (${(fs.statSync(out).size / 1024 / 1024).toFixed(2)} Mo)`);
