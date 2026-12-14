// Vérifie l'adresse de la base (DATABASE_URL) avant de la mettre chez l'hébergeur.
//   node scripts/verifier-base.mjs
// L'adresse est collée dans le terminal, sans s'afficher ; le mot de passe n'est jamais écrit ni enregistré.
import readline from 'node:readline';
import pg from 'pg';

const ask = (question) =>
  new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    process.stdout.write(question);
    rl._writeToOutput = () => {}; // rien n'est affiché pendant la saisie
    rl.question('', (answer) => {
      rl.close();
      process.stdout.write('\n');
      resolve(answer.trim());
    });
  });

const raw = await ask('Collez l’adresse Session pooler complète (avec le mot de passe), puis Entrée : ');
let url;
try {
  url = new URL(raw);
} catch {
  console.log('Ce n’est pas une adresse valide. Elle doit commencer par postgresql://');
  process.exit(1);
}
const password = decodeURIComponent(url.password);
console.log(`Utilisateur : ${decodeURIComponent(url.username)}`);
console.log(`Serveur     : ${url.hostname}:${url.port}`);
console.log(`Mot de passe : ${password.length} caractères${/[^A-Za-z0-9]/.test(password) ? ', dont des caractères spéciaux' : ', lettres et chiffres seulement'}`);
if (/\[|\]|YOUR-PASSWORD/i.test(raw)) console.log('Attention : l’adresse contient encore [YOUR-PASSWORD] ou des crochets.');
if (!decodeURIComponent(url.username).includes('.')) console.log('Attention : l’utilisateur devrait être postgres.<identifiant du projet> (adresse « Session pooler »).');

const client = new pg.Client({ connectionString: raw, ssl: { rejectUnauthorized: false }, connectionTimeoutMillis: 15000 });
try {
  await client.connect();
  const { rows } = await client.query('select current_user, now()');
  console.log(`\nConnexion réussie (${rows[0].current_user}). Cette adresse peut aller dans Render.`);
} catch (e) {
  console.log(`\nConnexion refusée : ${e.message}`);
} finally {
  await client.end().catch(() => {});
}
