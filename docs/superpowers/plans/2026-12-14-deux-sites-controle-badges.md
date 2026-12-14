# Deux sites, deux applis de contrôle, badges exposants — plan de réalisation

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Objectif :** livrer deux sites (`/visiteurs`, `/exposants`), le formulaire d'équipe exposant, des badges nominatifs codés en braille SARA, deux applis de contrôle (Entrée principale, Espaces) et la traçabilité de tous les passages.

**Architecture :**
- Toute la logique de contrôle est dans PostgreSQL, dans une nouvelle migration : une seule fonction `scan()` décide du verdict et l'enregistre.
- Le serveur Node actuel expose ce qui manque :
  - `/api/*` pour l'équipe connectée ;
  - `/equipe/api/*` pour le formulaire exposant, avec un jeton et sans connexion.
- Le braille SARA est un module JavaScript pur, partagé :
  - le serveur l'utilise pour dessiner les badges en PDF ;
  - les applis de contrôle l'utilisent pour lire les badges avec la caméra.

**Technologies :** Node 22, PostgreSQL (Supabase en ligne, Postgres embarqué en local), Vite 8, pdfkit, bwip-js, @zxing/library et @zxing/browser, puppeteer-core pour les tests de parcours.

**Conception :** `docs/superpowers/specs/2026-12-14-deux-sites-controle-badges-design.md`. Lisez-la avant chaque tâche : ce plan s'appuie dessus.

## Contraintes globales

- Toute la langue visible est en français, au ton du site actuel. Les libellés des verdicts sont repris **mot pour mot** de la conception :
  - BILLET RECONNU ;
  - BILLET EXPIRÉ ;
  - DÉJÀ UTILISÉ ;
  - DÉJÀ SCANNÉ ;
  - PAS ENCORE CONTRÔLÉ À L'ENTRÉE ;
  - PAS VALABLE AUJOURD'HUI ;
  - BILLET ANNULÉ ;
  - BILLET INCONNU ;
  - BADGE RECONNU ;
  - BADGE EXPIRÉ ;
  - PAS ENCORE VALABLE ;
  - BADGE DÉSACTIVÉ ;
  - RÉSERVATION ANNULÉE.
- Les jours se calculent à l'heure d'Abidjan : `(now() at time zone 'Africa/Abidjan')::date`. Jour du salon = `aujourd'hui − settings.start_date + 1`. Le salon dure `settings.days` jours.
- Droits sur les nouvelles tables et fonctions :
  - nouvelles tables : RLS activée, et `revoke all … from anon, authenticated` ;
  - nouvelles fonctions : `revoke all … from public, anon, authenticated` et `grant execute … to service_role` ;
  - le site n'appelle aucune nouvelle fonction directement.
- Nouvelle migration unique : `supabase/migrations/20261215090000_controle_espaces_badges.sql`. Elle est appliquée par `migrate()` (`scripts/serveur-coeur.mjs`) en local comme en ligne.
- Code de badge : 10 octets aléatoires, écrits en base32 sur 16 caractères avec l'alphabet `ABCDEFGHJKLMNPQRSTUVWXYZ23456789`. Il est stocké en texte dans `team_members.badge_code`.
- Photo d'identité :
  - JPEG d'environ 400 × 500 px, 60 000 octets au plus une fois décodée ;
  - envoyée en `data:image/jpeg;base64,…` ;
  - stockée dans une colonne `bytea`.
- Nombre de badges d'une réservation : `exhibitor_badges(surface totale) + orders.extra_badges`.
- Le braille sur le badge PDF mesure au moins 5 cm de côté.
- Ne jamais mettre de données personnelles dans un code imprimé.
- Pour un commit, indexez les fichiers puis lancez `git -c user.name="SARA 2027" -c user.email="sara2027@localhost" commit`. Le message se termine par `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Avant chaque commit, les tests existants restent verts : `npm test`, `npm run test:serveur`, `npm run test:en-ligne`.

## Points de vigilance

Ces cas ne sont pas dans les tableaux de la conception, mais toucheront de vrais utilisateurs. Chacun a son test dans la tâche indiquée.

1. **Deux agents scannent le même billet visiteur au même instant à l'entrée principale** : un seul voit vert, l'autre voit DÉJÀ UTILISÉ (tâche 2).
2. **Dates du salon pas encore fixées** (`start_date` vide) : aucun billet ni badge n'est refusé pour une question de jour. Le contrôle des jours ne s'applique qu'une fois la date connue (tâche 2).
3. **Photo trop lourde ou qui n'est pas un JPEG** (HEIC d'iPhone, PNG, photo de 4 Mo) : le navigateur la réduit avant l'envoi. Le serveur refuse tout le reste avec « Photo illisible : reprenez-la avec le bouton Photo. » (tâches 4 et 7).
4. **Équipe modifiée après l'envoi des badges** : l'ancien badge du membre modifié donne BADGE DÉSACTIVÉ ; les badges des autres membres restent valides (tâches 2 et 4).
5. **Badge mal cadré ou en contre-jour** : l'appli ne montre jamais un faux verdict. Tant que les 4 équerres et la correction d'erreurs ne valident pas un code, rien ne s'affiche (tâches 3 et 9).

---

### Tâche 1 : Données — postes, passages, membres, commandes

**Fichiers :**
- Créer : `supabase/migrations/20261215090000_controle_espaces_badges.sql`
- Modifier : `scripts/test-serveur.mjs` (nouvelle section « Équipes et postes »)

**Interfaces :**
- Produit, tables :
  - `checkpoints(id text pk, name text, kind text check in ('main','space'), active boolean default true, position int)`. Lignes de départ :
    - `main` : « Entrée principale » ;
    - `hall` : « Hall International » ;
    - `agro` : « Agrofournitures » ;
    - `produits` : « Produits & Nature » ;
    - `betail` : « Parc à bétail » ;
    - `filiere` : « Filières élevage » ;
    - `engins` : « Expo Engins » ;
    - `village` : « SARA Village » ;
    - `market` : « SARA Market ».
  - `team_members(id uuid pk default gen_random_uuid(), order_id uuid → orders on delete cascade, last_name text, first_name text, phone text, role text, photo bytea not null, badge_code text unique not null, created_at timestamptz default now(), replaced_at timestamptz)`.
  - `scans(id bigserial pk, at timestamptz default now(), checkpoint text → checkpoints, account text → accounts on delete set null, ticket_code text, member_id uuid → team_members on delete cascade, result text, manual boolean default false, cancelled_at timestamptz)`.
  - `orders` gagne `team_token text unique` (rempli pour chaque réservation qui a des stands), `extra_badges int not null default 0` et `team_at timestamptz` (date de validation de l'équipe).
- Produit, fonctions :
  - `badge_code() returns text` : 16 caractères base32, aléatoires (`gen_random_bytes(10)`).
  - `team_quota(p_order uuid) returns int`.
- Produit, règles :
  - `create_order` (dernière version, dans `20261210090000_suivi_commercial.sql`) est recréée : elle lève `mixed_order` si `p_stands` et `p_entries` sont tous les deux non vides ;
  - `issue_tickets` est recréée **sans** la boucle des badges exposants ; les codes déjà émis restent ;
  - quand `orders.status` passe à `withdrawn`, `expired` ou `cancelled`, un déclencheur supprime les `team_members` de la commande.
- Produit, mails : `mails_kind_check` accepte en plus `badges`.

- [ ] **Étape 1 : écrire les tests qui échouent**, dans `test-serveur.mjs` :
  - `check('postes : entrée principale et 8 espaces', …)` : `select count(*) … where kind='space'` = 8, et `main` existe ;
  - `refused('commande mixte stands + entrées refusée', order(c, ['H-130'], [{day:1,type:'adulte',qty:1}], total), 'mixed_order')` ;
  - une réservation de stand payée ne crée plus de billet `kind='exhibitor'` dans `issue_tickets` ;
  - `team_token` est rempli, fait au moins 32 caractères et est unique ;
  - `team_quota` vaut 2 pour 9 m², puis 2 + `extra_badges` ;
  - le passage en `cancelled` efface les `team_members` ;
  - `anon` ne peut lire ni `scans`, ni `team_members`, ni `checkpoints`. Ajoutez ces tables au contrôle « table fermée » existant.
- [ ] **Étape 2 : lancer `npm run test:serveur`.** Attendu : ces lignes sont « RATÉ ».
- [ ] **Étape 3 : écrire la migration.** Le jeton d'équipe se calcule ainsi : `encode(gen_random_bytes(32), 'hex')`, rempli par `create_order` et `direct_sale` pour les commandes qui ont des stands, et une fois pour les commandes déjà enregistrées. Vérifiez que l'extension `pgcrypto` est disponible ; sinon, utilisez `md5(gen_random_uuid()::text || clock_timestamp())` deux fois.
- [ ] **Étape 4 : relancer.** Attendu : la section passe, et `npm test` et `npm run test:en-ligne` restent verts.
- [ ] **Étape 5 : commit** « Données : postes de contrôle, passages, membres d'équipe ».

### Tâche 2 : La fonction `scan` et le parcours d'un billet ou d'un badge

**Fichiers :**
- Modifier : la migration de la tâche 1 (même fichier, tant qu'il n'est pas publié)
- Modifier : `scripts/test-serveur.mjs`

**Interfaces :**
- Produit : `scan(p_code text, p_checkpoint text, p_account text, p_manual boolean default false) returns json`. Elle remplace `scan_ticket`, qui est supprimée.
  - Le code est normalisé : majuscules, sans caractères non alphanumériques.
    - S'il correspond à `^SARA[0-9A-F]{12}$`, c'est un billet (`tickets`).
    - S'il fait 16 caractères de l'alphabet base32, c'est un badge (`team_members.badge_code`).
    - Sinon, `unknown`.
  - Un billet `tickets.kind='exhibitor'` suit les règles des badges. Il donne `replaced` si sa commande a des membres d'équipe non remplacés.
  - Renvoie :
    ```json
    { "result": "...", "tone": "green|orange|red", "label": "…", "kind": "visitor|exhibitor",
      "code": "…", "checkpoint": { "id": "...", "name": "...", "kind": "main|space" },
      "order": { "code","createdAt","status","first","last","email","phone","company","amount",
                 "stands":[{"id","sector","area","price"}] },
      "ticket": { "type","day","seq","count" },
      "member": { "id","first","last","phone","role" },
      "passages": [ { "at","checkpoint","agent","result","manual" } ],
      "usedAt": "…", "usedBy": "…" }
    ```
    `ticket` n'existe que pour un billet, `member` que pour un badge nominatif. `passages` est trié du plus récent au plus ancien, 50 au plus.
  - Valeurs de `result` : `ok`, `seen`, `used`, `not_checked`, `expired`, `not_yet`, `void`, `replaced`, `unknown`.
  - Tons : `ok` vert, `seen` orange, tous les autres rouges.
  - Libellés : ceux des deux tableaux de la conception, partie 7.5.
  - Chaque appel ajoute une ligne dans `scans`, y compris pour `unknown` (avec `ticket_code` = le code normalisé, tronqué à 40 caractères).
- Produit : `scan_cancel(p_code text, p_account text) returns boolean`. Elle remplace `unscan_ticket`. Elle marque `cancelled_at` sur la dernière ligne `ok` de l'entrée principale aujourd'hui, ajoute une ligne `result='cancelled'`, et remet `tickets.used_at` à vide pour un billet.
- Produit : `scan_stats()` renvoie `{ today, visitors, exhibitors, spaces: { "<checkpoint>": n } }`. Les trois premiers comptent les lignes `ok` non annulées de l'entrée principale aujourd'hui ; `spaces` compte les passages du jour par espace.
- Produit : `journey(p_query text) returns json`, une recherche sur le code de billet, le n° de commande ou le nom de l'entreprise ou du membre. Elle renvoie au plus 20 billets ou badges, chacun avec ses `passages`.
- Règles :
  - jour du salon `v_day` comme dans les contraintes globales ; si `start_date` est vide, aucune règle de jour ne s'applique ;
  - un badge est `expired` si `v_day > settings.days`, et `not_yet` si `v_day < 1` ;
  - un badge est « passé aujourd'hui » s'il existe une ligne `scans` `ok`, non annulée, à l'entrée principale, datée d'aujourd'hui ;
  - pour un billet visiteur, le verrou d'unicité est `update tickets set used_at … where used_at is null` (comme aujourd'hui) ;
  - une commande `withdrawn`, `expired` ou `cancelled` donne `void` : RÉSERVATION ANNULÉE pour un badge, BILLET ANNULÉ pour un billet. Les autres états sont acceptés. `order.status` est renvoyé, et l'écran affiche « acompte » ou « soldée » (conception, partie 7.5).

- [ ] **Étape 1 : écrire les tests qui échouent.** Ils couvrent une ligne par case des deux tableaux de la partie 7.5 de la conception, plus :
  - `check('scan simultané : un seul vert', …)` : 10 appels `scan` en parallèle sur le même billet à `main` → exactement 1 `ok` et 9 `used` ;
  - `check('sans date de salon : pas de refus de jour', …)` : avec `start_date = null`, un billet du jour 9 donne `ok` ;
  - `check('badge remplacé : BADGE DÉSACTIVÉ', …)` : `team_members.replaced_at` rempli → `result='replaced'` et `label='BADGE DÉSACTIVÉ'` ;
  - `check('chaque scan est tracé', …)` : le nombre de lignes de `scans` augmente de 1 à chaque appel, y compris pour un code inconnu ;
  - `check('annulation : le billet repasse', …)` : après `scan_cancel`, le billet redonne `ok` ;
  - `check('parcours : 3 passages dans l’ordre', …)` : un `scan` à `main` puis 2 à `hall`, et `journey` les rend du plus récent au plus ancien.

  Pour créer les badges, insérez directement une ligne `team_members` avec une photo `'\xffd8ffd9'::bytea`. Pour changer de jour, décalez `settings.start_date`, comme le fait déjà le test « wrong_day ».
- [ ] **Étape 2 : lancer `npm run test:serveur`.** Attendu : ces lignes sont RATÉ.
- [ ] **Étape 3 : écrire `scan`, `scan_cancel`, `scan_stats` et `journey`** dans la migration. Supprimez `scan_ticket` et `unscan_ticket`. Dans le test existant qui vérifie les fonctions internes, remplacez ces noms par les nouveaux.
- [ ] **Étape 4 : relancer.** Attendu : vert. Les anciens tests de `admin('scan')` échouent jusqu'à la tâche 8 : passez-les sur `scan({code, checkpoint:'main'})`, avec les nouveaux noms de résultat (`ok` reste `ok`, `wrong_day` devient `expired` ou `not_yet`).
- [ ] **Étape 5 : commit** « Contrôle : une seule fonction de scan, verdicts et traçabilité ».

### Tâche 3 : Le braille SARA, module partagé

**Fichiers :**
- Créer : `src/braille/vision.js` : `blobs`, `bilinear` et `homography`, repris de `essais/codes/codes.js`.
- Créer : `src/braille/braille.js` : `brailleShapes`, `brailleDecode`, `SIZE`, `toB32`, `fromB32`, repris de `essais/codes/braille.js`.
- Créer : `scripts/braille-simulation.mjs` : `simulate`, repris de `essais/codes/codes.js`, version avec index par case.
- Créer : `scripts/test-braille.mjs`
- Modifier : `package.json`, script `"test:braille": "node scripts/test-braille.mjs"`.

**Interfaces :**
- Produit :
  - `brailleShapes(payload: Uint8Array(10), opts?) → { size: number, shapes: Shape[] }`. Une `Shape` vaut `{t:'circle',x,y,r,c}` ou `{t:'rect',x,y,w,h,r,c}`, en unités de case, avec le fond blanc compris.
  - `brailleDecode(gray: Uint8Array, w: number, h: number) → { payload: Uint8Array(10), corners: [x,y][] } | null`.
  - `toB32(bytes) → string(16)` et `fromB32(string) → Uint8Array(10) | null`.
  - `qrMatrix(text) → boolean[][]`, repris de `essais/codes/codes.js`, pour le QR redessiné dans les applis de contrôle.
  - `drawShapes(ctx2d, model, scale, ox, oy)` dans `src/braille/braille.js`, pour les pages.
- Les valeurs sont celles de l'essai : grille 25, données 10 octets, correction 28 octets, deux copies, rayons 0,34 et 0,20, équerres `M=1.3`, `A=4.2`, `T=0.62`, marge `Q=1.6`. Ne pas les retoucher sans relancer le test.

- [ ] **Étape 1 : écrire `scripts/test-braille.mjs`.**
  - 4 cas de 10 essais chacun : `net` (côté 310 px), `flou` (300 px, flou 2), `petit` (220 px), `très flou` (300 px, flou 3, éclairage 0,5). Image de 480 × 480, angle aléatoire, biais de ±12 %.
  - Attendu : au moins 10/10 sur `net` et au moins 9/10 sur chacun des autres cas.
  - `fromB32(toB32(x))` redonne `x`.
  - Une image sans code (bruit seul) rend `null` sur 20 essais : pas de faux positif.
  - Un QR de billet simulé rend `null`.
  - Le test affiche « Tout est bon », ou sort avec le code 1.
- [ ] **Étape 2 : le lancer.** Attendu : échec à l'import, le module n'existe pas encore.
- [ ] **Étape 3 : reprendre le code de l'essai** dans les trois fichiers, sans changer l'algorithme. Retirez les commentaires « ESSAI JETABLE ». Ajoutez `fromB32`.
- [ ] **Étape 4 : `npm run test:braille`.** Attendu : « Tout est bon ».
- [ ] **Étape 5 : commit** « Braille SARA : dessin et lecture des badges exposants ».

### Tâche 4 : API du formulaire d'équipe

**Fichiers :**
- Créer : `scripts/equipe-api.mjs`
- Modifier : `scripts/serveur-coeur.mjs` : `handle` sert `/equipe/api/<action>` via `equipeApi`, avec un corps de requête de 1 500 000 octets au plus.
- Modifier : la migration : fonctions `team_save` et `team_info`.
- Modifier : `scripts/test-serveur.mjs`

**Interfaces :**
- Consomme : `team_quota`, `badge_code` (tâche 1).
- Produit :
  - `equipeApi(db, mailer) → async (req, res, action) => void`. Les actions sont en `POST` JSON :
    - `open({ token })` → `info` ;
    - `find({ order, contact })` → `{ token, info }`. `order` est le n° de réservation, `contact` l'e-mail ou le téléphone de l'auteur de la réservation, comparé sans casse ni espaces. Au-delà de 5 échecs en 15 minutes pour la même adresse IP (`x-forwarded-for`, sinon l'adresse du socket), la réponse est 429 « Trop d'essais. Réessayez dans 15 minutes. » ;
    - `save({ token, members: [{ id?, last, first, phone, role, photo }] , validate: boolean })` → `info`.
  - `info` : `{ order: { code, status, company, first, last, email, phone, stands:[{id,sector,area}] }, quota, members:[{ id, last, first, phone, role, photo (data URL), badgeSent:boolean }], teamAt, open:boolean }`.
  - `team_save(p_token text, p_members jsonb, p_validate boolean) returns json`, en SQL. Un membre envoyé avec un `id` existant et des champs **et** une photo identiques est conservé. Un membre modifié reçoit `replaced_at`, et une nouvelle ligne est créée avec un nouveau `badge_code`. Un membre absent de la liste reçoit `replaced_at`. Si `p_validate`, la fonction remplit `team_at` et, si la commande est `paid`, ajoute le mail `badges` (`queue_mails(order, 'badges', null)`).
  - Erreurs, levées en SQL et traduites en français par `equipe-api.mjs` :
    - `team_closed` : « Ce formulaire est fermé : réservation retirée, expirée ou annulée. » Le formulaire est aussi fermé après le dernier jour du salon ;
    - `too_many_members` : « Vous avez droit à N badges. » ;
    - `empty_team` : « Ajoutez au moins un membre. » ;
    - `bad_member` : « Nom, prénoms, téléphone (+225…) et fonction sont demandés pour chaque membre. ».
  - Photo vérifiée dans `equipe-api.mjs` : préfixe `data:image/jpeg;base64,`, 60 000 octets au plus une fois décodée, octets de début `FF D8`. Sinon : « Photo illisible : reprenez-la avec le bouton Photo. »

- [ ] **Étape 1 : écrire les tests qui échouent** (`fetch` sur le port local du cœur) :
  - un mauvais jeton donne 404 ;
  - `find` avec le bon n° et le bon e-mail donne le jeton ;
  - avec le bon n° et un mauvais e-mail : 5 refus, puis 429 ;
  - `save` avec 3 membres sur un quota de 2 → « Vous avez droit à 2 badges. » ;
  - une photo PNG ou de 70 000 octets est refusée ;
  - `save(validate)` sur une commande payée ajoute 1 mail `badges` ;
  - une nouvelle sauvegarde qui modifie 1 membre sur 2 laisse 2 badges actifs, dont 1 nouveau code, et 1 badge `replaced` ;
  - une commande annulée → `team_closed`.
- [ ] **Étape 2 : `npm run test:serveur`.** Attendu : RATÉ.
- [ ] **Étape 3 : écrire `team_save`, `team_info` et `equipe-api.mjs`**, puis la route dans `serveur-coeur.mjs`. Réponse 200 avec le JSON ; erreur 400, 404 ou 429 avec `{ message }`.
- [ ] **Étape 4 : relancer.** Attendu : vert.
- [ ] **Étape 5 : commit** « Formulaire d'équipe : API, quota, remplacement des badges ».

### Tâche 5 : Badges PDF

**Fichiers :**
- Créer : `scripts/badges.mjs`
- Modifier : `scripts/test-serveur.mjs`

**Interfaces :**
- Consomme : `brailleShapes`, `fromB32` (tâche 3).
- Produit : `badgesPdf(order, members) → Promise<Buffer>`.
  - `order` vaut `{ code, company, stands:[{id, sector}] }` ; `members` vaut `[{ first, last, role, photo: Buffer, badge_code }]`.
  - Une page A6 par membre, avec dans l'ordre :
    - le bandeau orange `#cf3800` « SARA 2027 · EXPOSANT » ;
    - la photo de 32 × 40 mm ;
    - NOM Prénoms et la fonction ;
    - l'entreprise ;
    - le stand et l'espace (nom court de l'espace, d'après `SECTORS` de `src/venue/site.js`) ;
    - le braille, carré de 55 mm, dessiné avec les primitives de pdfkit (`circle`, `rect`, `roundedRect`).
  - Polices : les mêmes que `scripts/billets.mjs`.
  - Aucun code en clair ni code-barres.

- [ ] **Étape 1 : tests qui échouent.**
  - `badgesPdf` avec 3 membres donne un PDF qui commence par `%PDF` et contient 3 pages (comptez `/Type /Page` hors `/Pages`).
  - Le badge ne contient pas le `badge_code` en texte (`!buffer.includes(code)`).
- [ ] **Étape 2 : lancer.** Attendu : RATÉ.
- [ ] **Étape 3 : écrire `badgesPdf`**, avec l'échelle `55 mm / SIZE` par unité.
- [ ] **Étape 4 : vérification de bout en bout du code imprimé.** Dans le test, rendez la page du badge en image :
  - utilisez `puppeteer-core`, déjà utilisé par `test-parcours.mjs` ;
  - ou, plus simple, appelez directement `brailleShapes` et `simulate` sur le même code : le lecteur doit le retrouver.

  Attendu : vert.
- [ ] **Étape 5 : commit** « Badges exposants en PDF avec braille SARA ».

### Tâche 6 : Mails

**Fichiers :**
- Modifier : `scripts/courrier.mjs`
- Modifier : `scripts/test-serveur.mjs`

**Interfaces :**
- Consomme : `badgesPdf` (tâche 5), `orders.team_token`, `orders.team_at`.
- Produit :
  - `compose(o, mail, { adminUrl, siteUrl, adminEmail })` :
    - pour `kind='booked'` à destination du client d'une réservation de stand, ajoute le bouton « Inscrire mon équipe » vers `${siteUrl}/exposants/equipe?t=${o.team_token}`. Il faut ajouter `team_token` et `team_at` à `ORDERS_SQL` ;
    - pour `deposit` et `balance`, si `team_at` est vide, ajoute le rappel « Pensez à inscrire votre équipe pour recevoir vos badges. » avec le même bouton ;
    - nouveau `kind='badges'` : sujet « Vos badges exposant — SARA 2027 » ; le texte liste les membres et rappelle que les badges se présentent à l'entrée, imprimés ou sur téléphone.
  - `startMailer` joint `badgesPdf` (nom de fichier `SARA_2027_badges_<code>.pdf`) aux mails client `badges`, ainsi qu'aux mails `balance` et `paid` quand `team_at` est rempli. Seuls les membres où `replaced_at` est vide sont joints.

- [ ] **Étape 1 : tests qui échouent.** Ils utilisent le récepteur de mails de test existant, `startSink` (`scripts/messagerie-essai.mjs`) :
  - le mail `booked` d'une réservation de stand contient `/exposants/equipe?t=` ;
  - le mail `booked` d'un achat d'entrées ne le contient pas ;
  - après `save(validate)` sur une réservation payée, un mail avec une pièce jointe `SARA_2027_badges_` est reçu.
- [ ] **Étape 2 : lancer.** Attendu : RATÉ.
- [ ] **Étape 3 : écrire le code.**
- [ ] **Étape 4 : relancer.** Attendu : vert.
- [ ] **Étape 5 : commit** « Mails : lien d'équipe, rappel et envoi des badges ».

### Tâche 7 : Page du formulaire d'équipe

**Fichiers :**
- Créer : `equipe.html`, `src/equipe/equipe.js`, `src/equipe/equipe.css`, `src/equipe/photo.js`
- Modifier : `vite.config.js`
  - ajouter l'entrée `equipe: 'equipe.html'` ;
  - ajouter un petit plugin qui sert `/exposants/equipe` comme `/equipe.html` en développement.
- Modifier : `scripts/test-parcours.mjs`

**Interfaces :**
- Consomme : `/equipe/api/open|find|save` (tâche 4), à l'adresse `import.meta.env.VITE_SUPABASE_URL` (le même serveur que les RPC).
- Produit : `photoToJpeg(file: File|Blob) → Promise<string>` dans `src/equipe/photo.js`.
  - Recadre au centre en portrait 4:5, redimensionne en 400 × 500 et encode en JPEG.
  - La qualité part de 0,85 et descend par pas de 0,1 jusqu'à passer sous 60 000 octets, sans descendre sous 0,4.
  - Renvoie une data URL.
- Écran :
  1. Sans `t` dans l'adresse : saisie du n° de réservation et de l'e-mail ou du téléphone.
  2. Récapitulatif en lecture seule : entreprise, auteur de la réservation, stands et espaces, état, badges disponibles.
  3. Un bloc par membre : nom, prénoms, téléphone, fonction, et la photo avec deux boutons (« Photo », pour l'appareil photo avec `capture="user"`, et « Choisir »). On ajoute un membre avec « + Ajouter un membre » ; le bouton disparaît quand le quota est atteint.
  4. Bouton « Valider mon équipe ».
  5. Avant le solde, le message de la conception : « Vos badges vous seront envoyés dès le solde de votre réservation. »
  6. Formulaire fermé : le message de `team_closed`, rien d'autre.

- [ ] **Étape 1 : test de parcours qui échoue** dans `test-parcours.mjs` :
  - ouvrir `/equipe.html?t=<jeton>` d'une réservation payée de 9 m² ;
  - remplir 2 membres ; pour la photo, utiliser `uploadFile` avec une image JPEG générée dans le test ;
  - valider ;
  - attendu : le message de confirmation s'affiche et 2 `team_members` existent en base.
  - Second cas : `/equipe.html` sans jeton, saisie du n° et de l'e-mail → le récapitulatif s'affiche.
- [ ] **Étape 2 : `npm test`.** Attendu : RATÉ.
- [ ] **Étape 3 : écrire la page.** Le style suit `src/pay.css`, couleurs et polices du site.
- [ ] **Étape 4 : `npm test`.** Attendu : vert.
- [ ] **Étape 5 : commit** « Formulaire d'équipe exposant ».

### Tâche 8 : Deux sites

**Fichiers :**
- Modifier : `src/main.js`, `src/ui/ui.js`, `index.html`
- Modifier : `scripts/serveur-en-ligne.mjs`, `scripts/serveur-local.mjs` (même découpage d'adresses en local). `vite.admin.config.js` garde `base: '/'` : les pages admin et de contrôle chargent `/assets/…` en absolu, et `/assets/*` est cherché dans `dist-admin` puis dans `dist`
- Modifier : `scripts/test-parcours.mjs`, `scripts/test-en-ligne.mjs`

**Interfaces :**
- Produit : `routeFromPath(pathname) → 'visit' | 'expo' | null` dans `src/ui/ui.js`.
  - `/visiteurs` et `/visiteurs/` donnent `visit` ; `/exposants` et `/exposants/` donnent `expo` ; le reste donne `null`.
  - Si la route n'est pas `null`, `main.js` appelle `ui.applyRoute(route, false)` au lieu de `ui.askRoute()`. L'onglet de l'autre parcours est **caché** (`hidden`), et pas seulement désactivé.
  - Si la route est `null` : le dialogue d'accueil reste, mais ses deux boutons deviennent des liens vers `/visiteurs` et `/exposants`.
- En ligne (`serveur-en-ligne.mjs`) :
  - Sur l'hôte de l'admin, quand le site n'a pas son propre domaine, `/visiteurs`, `/exposants` et leurs sous-chemins servent `dist/index.html`. `/exposants/equipe` sert `dist/equipe.html`, `/paiement.html` sert `dist/paiement.html`, et `/assets/*` est cherché dans `dist-admin` puis dans `dist`.
  - Comme le prévoit la conception (partie 7.1), `/` sert l'accueil du site (`dist/index.html`) et l'espace admin passe sur `/admin/` (`dist-admin/index.html`).
  - Les applis de contrôle restent à la racine : `/controle.html`, `/controle-entree.html`, `/controle-espaces.html`, leurs manifestes et `/controle-sw.js`, servis depuis `dist-admin`. L'appli déjà installée continue donc de marcher.
  - `/api` ne change pas.
  - `ADMIN_URL` devient l'adresse du serveur suivie de `/admin`. Les liens vers l'espace admin dans les mails et le README sont mis à jour.
  - Les liens de paiement, d'équipe et « Voir le site » utilisent `SITE_URL`. Tant qu'il n'y a pas de domaine, `SITE_URL` est l'adresse du serveur, et les mails pointent vers `/exposants/...` et `/paiement.html`.

- [ ] **Étape 1 : tests qui échouent.**
  - `test-parcours` : sur `/visiteurs`, aucun dialogue, onglet Stands absent, onglet Entrées présent ; sur `/exposants`, l'inverse.
  - `test-en-ligne` : `GET /`, `/visiteurs` et `/exposants` donnent 200 avec le HTML du site ; `GET /exposants/equipe` donne 200 avec le formulaire ; `GET /admin/` donne l'espace admin ; `GET /controle.html` donne toujours l'appli de contrôle.
  - `test-serveur` : `create_order` mixte est refusé (déjà fait en tâche 1, garder).
- [ ] **Étape 2 : lancer `npm test` et `npm run test:en-ligne`.** Attendu : RATÉ.
- [ ] **Étape 3 : écrire le code.**
- [ ] **Étape 4 : relancer les trois suites de tests.** Attendu : vert.
- [ ] **Étape 5 : commit** « Deux sites : /visiteurs et /exposants ».

### Tâche 9 : Les deux applis de contrôle

**Fichiers :**
- Créer : `admin/controle-entree.html`, `admin/controle-espaces.html`
- Créer : `admin/public/controle-entree.webmanifest`, `admin/public/controle-espaces.webmanifest`
- Modifier :
  - `admin/controle.js`, qui devient le code commun ; le mode est lu dans `document.body.dataset.mode = 'entree'|'espaces'` ;
  - `admin/controle.css` ;
  - `admin/controle.html`, qui redirige vers `/controle-entree.html` ;
  - `admin/public/controle-sw.js`, qui met en cache les deux pages ;
  - `scripts/icones-controle.mjs`, avec une variante d'icône pour Espaces (pastille « ESPACES ») ;
  - `vite.admin.config.js`, avec les deux nouvelles entrées ;
  - `scripts/admin-api.mjs`.
- Test : `scripts/test-serveur.mjs`, `scripts/test-parcours.mjs`

**Interfaces :**
- Consomme : `scan`, `scan_cancel`, `scan_stats` et `journey` (tâche 2), `brailleDecode`, `toB32` et `drawShapes` (tâche 3), `qrMatrix` (repris dans `src/braille/braille.js` depuis `essais/codes/codes.js`, pour le QR redessiné).
- Produit, actions de l'API admin :
  - `scan({ code, checkpoint })` : le `checkpoint` est obligatoire et doit être actif. Renvoie le JSON de `scan` et `stats`. Pour un badge nominatif, il ajoute `member.photo` en data URL.
  - `checkpoints()` → `[{ id, name, kind }]` des postes actifs.
  - `searchBadges({ q })` : au moins 2 caractères. Renvoie au plus 10 réservations, avec leurs membres actifs (photo comprise).
  - `manualPass({ member, checkpoint })` → `scan(badge_code, checkpoint, user, true)`.
  - `unscan({ code })` → `scan_cancel`. Réservé au superadmin, comme aujourd'hui.
  - `appLink()` → `{ entree: { url, qr }, espaces: { url, qr } }`.
- Écran de verdict :
  - fond vert, orange ou rouge selon `tone` ;
  - `label` en très grand ;
  - pour un badge : la photo en grand, le membre, l'entreprise, l'auteur de la réservation, la réservation (stand, espace, prix, état), puis l'historique des passages ;
  - pour un billet : l'acheteur et ses contacts, le n° et la date de commande, la catégorie, le jour, « billet N sur M », puis l'historique ;
  - quand un badge est lu, le **QR redessiné** (modules noirs, cadre `#009688`) à partir du `code`.
- Appli Espaces : au premier lancement, l'agent choisit un poste dans `checkpoints()` filtré sur `kind='space'`. Le choix est gardé dans `localStorage['sara-espace']`. Le nom de l'espace reste affiché en haut, avec un bouton « Changer d'espace ».
- Lecture caméra : à chaque image, `brailleDecode` d'abord, puis le lecteur zxing actuel (QR et code-barres). Le code lu est envoyé à `scan` : `toB32(payload)` pour un badge, le texte zxing pour un billet.
- `controle.js` expose `window.__lireImage(source: CanvasImageSource) → Promise<boolean>`, la même fonction que celle qui traite les images de la caméra. Elle sert aux tests et au bouton « Lire une photo ».
- Bouton « Rechercher un exposant » : saisie du nom ou du n°, puis liste des membres avec leurs photos. Un toucher sur un membre appelle `manualPass`.

- [ ] **Étape 1 : tests qui échouent.**
  - `test-serveur` :
    - `scan` sans `checkpoint` est refusé (« Choisissez votre poste. ») ;
    - `scan` à `hall` d'un billet passé à `main` donne `tone='orange'` ;
    - `searchBadges('Agro')` trouve l'équipe ;
    - `manualPass` est tracé avec `manual=true` ;
    - `appLink` renvoie les deux adresses ;
    - les deux manifestes ont `start_url` égal à leur page et des icônes qui existent.
  - `test-parcours` :
    - ouvrir `/controle-espaces.html` connecté, choisir « Hall International », saisir à la main le code d'un billet déjà passé à l'entrée → l'écran est orange avec « DÉJÀ SCANNÉ » ;
    - dans `/controle-entree.html`, injecter une image de badge braille (canvas du test passé à la fonction de lecture d'image exposée par `controle.js` : `window.__lireImage(canvas)`) → l'écran montre « BADGE RECONNU », la photo et le QR redessiné.
- [ ] **Étape 2 : lancer.** Attendu : RATÉ.
- [ ] **Étape 3 : écrire le code.** Garder le son et la vibration actuels, avec un 3e son pour l'orange : deux bips courts.
- [ ] **Étape 4 : relancer toutes les suites.** Attendu : vert.
- [ ] **Étape 5 : commit** « Applis de contrôle : Entrée principale et Espaces ».

### Tâche 10 : Espace admin — postes, équipes, parcours

**Fichiers :**
- Modifier : `admin/admin.js`, `admin/index.html`, `admin/admin.css`, `scripts/admin-api.mjs`
- Test : `scripts/test-serveur.mjs`, `scripts/test-parcours.mjs`

**Interfaces :**
- Produit, actions de l'API :
  - `saveCheckpoint({ id?, name, kind, active })`, réservé au superadmin. Un `id` nouveau est fabriqué à partir du nom (minuscules, sans accents, tirets). Le poste `main` ne peut être ni désactivé ni changé de type.
  - `journey({ q })` → `journey(q)`.
  - `sendTeamLink({ id })` : ajoute un mail `booked` pour le client de la réservation `id` ; il porte le lien d'équipe (tâche 6).
  - `extraBadges({ id, n })`, réservé au superadmin : `n` entre 0 et 20, enregistré dans `orders.extra_badges`.
  - `data()` ajoute à chaque réservation : `teamAt`, `quota`, `members` (nombre de membres actifs) et `teamToken` (pour le bouton « Copier le lien »).
- Écran :
  - Contrôle des entrées, sous-onglet « Postes » : liste, ajout, renommage et activation des postes ; sous-onglet « Parcours » : recherche, puis tableau des passages (heure, poste, agent, résultat coloré, mention « manuel »).
  - Fiche d'une réservation de stand, bloc « Équipe » : X/Y badges, date de validation, liste des membres, puis les boutons « Envoyer le lien d'équipe » et « Copier le lien », et « Badges en plus » pour le superadmin.
  - Le bloc « Appli mobile » montre les deux applis, chacune avec son QR.

- [ ] **Étape 1 : tests qui échouent.**
  - Un commercial ne peut pas `saveCheckpoint` (403).
  - Désactiver `main` est refusé.
  - Un poste désactivé n'apparaît plus dans `checkpoints()`.
  - `sendTeamLink` ajoute un mail.
  - `extraBadges` fait passer le quota de 2 à 4.
  - `test-parcours` : l'onglet Parcours trouve un billet et montre ses passages.
- [ ] **Étape 2 : lancer.** Attendu : RATÉ.
- [ ] **Étape 3 : écrire le code.**
- [ ] **Étape 4 : relancer toutes les suites.** Attendu : vert.
- [ ] **Étape 5 : commit** « Espace admin : postes, équipes et parcours des billets ».

### Tâche 11 : Mise en ligne

**Fichiers :**
- Modifier : `README.md` : nouvelles adresses, deux applis, formulaire d'équipe, taille d'impression des badges.
- Modifier : `render.yaml` si une variable change. Aucune n'est prévue.
- Supprimer : le dossier `essais/`, qui n'est pas versionné, après vérification que tout a été repris.

- [ ] **Étape 1 :** `npm run build && npm run build:admin`, puis `npm test`, `npm run test:serveur`, `npm run test:en-ligne` et `npm run test:braille`. Attendu : toutes vertes.
- [ ] **Étape 2 : commit** « Documentation : deux sites et contrôle des espaces ».
- [ ] **Étape 3 : demander à l'organisateur l'accord pour `git push`**, qui déclenche le déploiement sur Render. Après le déploiement :
  - `/sante` donne 200 ;
  - `/visiteurs`, `/exposants`, `/exposants/equipe`, `/controle-entree.html` et `/controle-espaces.html` donnent 200 ;
  - la base Supabase compte 9 postes, et aucune nouvelle table n'est accessible à `anon` : vérifier avec le connecteur Supabase en lecture.
