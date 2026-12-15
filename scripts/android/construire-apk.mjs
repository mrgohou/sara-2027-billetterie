// Construit les deux APK des applis de contrôle SARA 2027 (Entrée principale, Espaces).
// Chaque APK est une « Trusted Web Activity » : il ouvre l'appli en ligne en plein écran.
// Outils hors du projet, dans ~/.sara-android : jdk/ (Java 17), sdk/ (kit Android 36), cle/ (clé de signature
// et son mot de passe, à sauvegarder : sans eux, pas de mise à jour des applis), outil/ (npm i @bubblewrap/core@1).
// Usage, depuis ~/.sara-android/outil où ce fichier est copié : node construire-apk.mjs <dossier de sortie> [entree,espaces]
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
process.env.PATH = `${path.join(os.homedir(), '.sara-android', 'jdk', 'bin')}${path.delimiter}${process.env.PATH}`;
import { AndroidSdkTools, Config, ConsoleLog, GradleWrapper, JdkHelper, KeyTool, TwaGenerator, TwaManifest } from '@bubblewrap/core';

const HOST = 'https://sara-2027-s7v0.onrender.com';
const ROOT = path.join(os.homedir(), '.sara-android');
const OUT = path.resolve(process.argv[2] ?? path.join(ROOT, 'apk'));
const KEY_DIR = path.join(ROOT, 'cle');
const KEYSTORE = path.join(KEY_DIR, 'sara2027.keystore');
const SECRET = path.join(KEY_DIR, 'mot-de-passe.txt');
const ALIAS = 'sara2027';
const APPS = [
  { id: 'entree', packageId: 'ci.sara2027.controle.entree', name: 'SARA 2027 · Entrée principale', launcher: 'SARA Entrée', file: 'SARA-Entree.apk' },
  { id: 'espaces', packageId: 'ci.sara2027.controle.espaces', name: 'SARA 2027 · Contrôle des espaces', launcher: 'SARA Espaces', file: 'SARA-Espaces.apk' },
];

const log = new ConsoleLog('sara');
const config = new Config(path.join(ROOT, 'jdk'), path.join(ROOT, 'sdk'));
const jdk = new JdkHelper(process, config);
const sdk = await AndroidSdkTools.create(process, config, jdk, log);
const keytool = new KeyTool(jdk, log);

// clé de signature : créée une seule fois, mot de passe aléatoire gardé à côté (jamais affiché)
fs.mkdirSync(KEY_DIR, { recursive: true });
if (!fs.existsSync(SECRET)) fs.writeFileSync(SECRET, crypto.randomBytes(24).toString('base64url'), { mode: 0o600 });
const password = fs.readFileSync(SECRET, 'utf8').trim();
// les erreurs de keytool et d'apksigner recopient la ligne de commande, mot de passe compris : on les masque
const hide = (e) => new Error(String(e?.message ?? e).split(password).join('***'));
let info;
try {
  if (!fs.existsSync(KEYSTORE)) {
    await keytool.createSigningKey({ path: KEYSTORE, alias: ALIAS, password, keypassword: password, fullName: 'SARA 2027', organizationalUnit: 'Billetterie', organization: 'SARA 2027', country: 'CI' });
  }
  info = await keytool.keyInfo({ path: KEYSTORE, alias: ALIAS, password, keypassword: password });
} catch (e) {
  throw hide(e);
}
const sha256 = info.fingerprints.get('SHA256');

fs.mkdirSync(OUT, { recursive: true });
const ONLY = process.argv[3]?.split(','); // ex. « espaces » : ne reconstruit que cette appli
for (const app of APPS) {
  if (ONLY && !ONLY.includes(app.id)) continue;
  const dir = path.join(ROOT, 'projets', app.id);
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  const m = await TwaManifest.fromWebManifest(`${HOST}/controle-${app.id}.webmanifest`);
  Object.assign(m, {
    packageId: app.packageId,
    name: app.name,
    launcherName: app.launcher,
    startUrl: `/controle-${app.id}.html`,
    fullScopeUrl: new URL(`/controle-${app.id}.html`, HOST),
    orientation: 'portrait',
    appVersionCode: 1,
    appVersionName: '1.0',
    signingKey: { path: KEYSTORE, alias: ALIAS },
    enableNotifications: false,
    fallbackType: 'customtabs',
  });
  await m.saveToFile(path.join(dir, 'twa-manifest.json'));
  await new TwaGenerator().createTwaProject(dir, m, log);
  const gradle = new GradleWrapper(process, sdk, dir);
  gradle.gradleCmd = path.join(dir, process.platform === 'win32' ? 'gradlew.bat' : 'gradlew'); // chemin complet : le dossier courant n'est pas toujours cherché
  await gradle.assembleRelease();
  const unsigned = path.join(dir, 'app', 'build', 'outputs', 'apk', 'release', 'app-release-unsigned.apk');
  const aligned = path.join(dir, 'app-aligned.apk');
  await sdk.zipalign(unsigned, aligned);
  await sdk.apksigner(KEYSTORE, password, ALIAS, password, aligned, path.join(OUT, app.file)).catch((e) => {
    throw hide(e);
  });
  log.info(`${app.file} prêt.`);
}

// preuve de lien entre les APK et le site, à publier sur /.well-known/assetlinks.json
const links = APPS.map((a) => ({
  relation: ['delegate_permission/common.handle_all_urls'],
  target: { namespace: 'android_app', package_name: a.packageId, sha256_cert_fingerprints: [sha256] },
}));
fs.writeFileSync(path.join(OUT, 'assetlinks.json'), `${JSON.stringify(links, null, 2)}\n`);
console.log(`Empreinte de la clé : ${sha256}`);
