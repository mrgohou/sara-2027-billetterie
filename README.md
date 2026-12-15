# SARA 2027 : billetterie 3D

Le visiteur parcourt le salon en 3D, réserve ses entrées et un ou plusieurs emplacements : stand exposant, stand de restauration ou place pour le bétail. Le plan vient de `A.01 Plan d'Ensemble Général (1).pdf` (470 emplacements).

Il ne paie rien en ligne : sa réservation arrive dans l'espace admin, et l'organisateur le recontacte.

## Lancer

```
npm install
npm run serveur
```

- Site client : http://localhost:5176
- Espace admin : http://localhost:5178

Pour montrer le site sans installation, double-cliquer sur `livrables/SARA_2027_Billetterie_hors_ligne.html`. Cette version est une démonstration : disponibilités simulées, rien n'est transmis.

| Commande | Effet |
|---|---|
| `npm run build` | version à mettre en ligne, dans `dist/` |
| `npm run build:offline` | refait le fichier hors ligne |
| `npm run serveur` | lance les réservations, le site client et l'espace admin |
| `npm run dev` | lance seulement le site client |
| `npm run test:serveur` | vérifie les réservations, l'espace admin et les mails (environ 20 s) |
| `npm test` | teste la réservation sur ordinateur, au clavier, sur téléphone et avec le serveur, l'espace admin et les applis de contrôle (environ 12 min, Edge requis) |
| `npm run test:braille` | lit le braille SARA sur des photos simulées (flou, bruit, angle) et vérifie les badges PDF |

`npm test -- mobile` lance un seul parcours (`desktop`, `sites`, `keyboard`, `mobile`, `online`, `cinetpay`, `admin` ou `controle`). Les captures vont dans `livrables/tests/`.

## L'espace admin

À la première visite, choisir un e-mail et un mot de passe. Ensuite :

- **Réservations** : coordonnées du client, détail, état (à contacter, contacté, confirmé, annulé) et note interne. Annuler remet les emplacements en vente.
- **Emplacements** : retirer un emplacement de la vente, ou l'y remettre.
- **Réglages** : messagerie, dates du salon, tarifs et mot de passe.

À chaque réservation, un mail part au client et un autre à l'administrateur. Il faut d'abord régler la messagerie. Avec Gmail, utiliser un mot de passe d'application. En attendant, les mails sont gardés et partent dès que la messagerie fonctionne.

Mot de passe oublié : arrêter le serveur, puis lancer `npm run serveur -- --nouveau-mot-de-passe`.

Les dates et tarifs de `src/config.js` ne servent qu'au premier démarrage et à la version hors ligne.

## Les modèles 3D

Les animaux, les visiteurs proches, les engins agricoles, les instruments de musique, les tentes, les jeux et le mobilier des stands viennent de Hyper3D. Les fichiers allégés sont dans `src/models/`. `src/scene/models.js` les place dans le salon. Le mobilier détaillé n'apparaît qu'autour du visiteur, pour garder le site fluide.

Dans `src/scene/models.js`, `EXPO` fixe l'engin exposé à chaque place de l'esplanade, `LIVERIES` les autres couleurs de carrosserie et `BAND` la place des instruments. La scène du Village (podium, écran LED, enceintes, projecteurs) est construite dans `src/scene/concert.js`.

Le décor reprend les photos de `ress_sara_gallery/` :

- `src/scene/venue.js` : palais des congrès, hall, chapiteaux, esplanade, parking, lagune et ville ;
- `src/scene/decor.js` : élevage, Village, SARA Park, drapeaux et mobilier ;
- `src/scene/life.js` : étals du marché et visiteurs.

Vus d'en haut, le hall et les chapiteaux sont ouverts pour laisser voir les stands. Ils retrouvent leur toit quand le visiteur est au sol.

Pour changer un modèle, remplacer son fichier `.glb` en gardant le même nom : devant vers +z, posé au sol, en mètres, compressé avec meshopt.

## Le serveur de réservation

Il garde un emplacement 10 minutes pour un seul client, avec 5 minutes de plus une fois. « Réserver maintenant » l'attribue au client. Deux personnes ne peuvent pas prendre le même emplacement. Le site client n'accède à aucune table : il appelle seulement quelques fonctions.

Sur cet ordinateur, les réservations sont conservées dans `%LOCALAPPDATA%\SARA_Billetterie`. Pour repartir de zéro, arrêter le serveur puis supprimer ce dossier. Seul cet ordinateur peut ouvrir le site et l'espace admin. Les mails partent tant que le serveur est lancé.

Pour le mettre en ligne : voir « Mise en ligne » plus bas.

Avant d'ouvrir les réservations :

- effacer les essais : `delete from orders;` (les emplacements redeviennent libres) ;
- ajouter une protection anti-robot : sans elle, un programme peut garder beaucoup d'emplacements ;
- prévoir les mentions légales et la durée de conservation des coordonnées.

## Les billets

Dès qu'une commande est entièrement payée, le client reçoit ses billets en PDF, joints au mail de paiement : une page par personne, avec un QR code et un code-barres portant le même code unique (`SARA-XXXX-XXXX-XXXX`, non devinable). Chaque billet vaut pour une seule personne et un seul passage.

- Visiteur : un billet par entrée achetée, au jour et au tarif choisis.
- Exposant : des badges nominatifs, un par membre de l'équipe (voir ci-dessous). Nombre de badges : 2 jusqu'à 9 m², puis 1 de plus par tranche de 9 m², 10 au plus par réservation (règle dans `exhibitor_badges`), plus les « badges en plus » accordés par le superadmin dans la fiche de la réservation (0 à 20). Les entrées achetées avec la réservation ont aussi leur billet.

### Équipe d'un exposant et badges nominatifs

Le mail de réservation (et ceux d'acompte et de solde) porte un bouton « Inscrire mon équipe » vers `/exposants/equipe?t=…`. L'exposant y inscrit chaque membre (nom, prénom, téléphone, fonction, photo prise au téléphone ou choisie), puis valide. La page retrouve aussi une réservation par son n° et l'e-mail ou le téléphone du client. Les photos sont réduites dans le navigateur (JPEG, 400 × 500 px, 60 Ko au plus).

Une fois l'équipe validée et la réservation soldée, le client reçoit « Vos badges exposant » : un PDF, une page A6 par membre (photo, nom, fonction, entreprise, stand) avec le code braille SARA de 55 mm de côté. **Imprimer à 100 %, sans « ajuster à la page »**, pour garder la taille du code. Modifier un membre désactive son ancien badge (BADGE DÉSACTIVÉ au contrôle) et renvoie les badges ; les autres restent valides.

Dans la fiche d'une réservation de stand, le bloc **Équipe** montre les badges inscrits sur le quota, la date de validation et les membres, avec « Envoyer le lien d'équipe », « Copier le lien » et, pour le superadmin, « Badges en plus ».

Les codes sont créés une seule fois (table `tickets`) : si le mail repart, ce sont les mêmes.

### Contrôle à l'entrée

Deux applis installables, ouvertes avec un compte de l'équipe (liens et QR codes dans « Contrôle des entrées › Applis mobiles » de l'espace admin) :

- **Entrée principale** (`http://localhost:5178/controle-entree.html`) : billets visiteurs (un passage) et badges exposants (un passage par jour). L'ancienne adresse `/controle.html` y renvoie.
- **Espaces** (`http://localhost:5178/controle-espaces.html`) : l'agent choisit son espace au premier lancement (choix gardé sur le téléphone, modifiable en haut de l'écran). Un billet ou badge déjà passé à l'entrée s'affiche en orange « DÉJÀ SCANNÉ » ; un code jamais contrôlé à l'entrée est refusé.

L'agent lit le billet (QR code, code-barres) ou le badge (braille SARA) à la caméra, depuis une photo, à la douchette USB ou au clavier. Le verdict s'affiche en grand (vert, orange, rouge) avec un son et une vibration, puis le détail : pour un badge, la photo du membre, l'entreprise, la réservation et le QR redessiné ; pour un billet, l'acheteur, la commande, la catégorie, le jour et « billet N sur M » ; enfin l'historique des passages. « Rechercher un exposant » retrouve un membre par son nom, son entreprise ou le n° de réservation, photo à l'appui, et enregistre un passage à la main. Le superadmin peut annuler un passage enregistré par erreur.

Dans l'espace admin, le menu « Contrôle des entrées » regroupe :
- **Scanner** : ouvre l'appli de l'Entrée principale dans un nouvel onglet ;
- **Passages** : entrées du jour et derniers billets scannés, avec l'heure et l'agent ; le superadmin peut annuler un passage ;
- **Billets émis** : billets visiteurs et badges exposants, entrées par jour, et recherche d'un billet par code, réservation ou nom ;
- **Parcours** : tous les passages d'un billet ou d'un badge (heure, poste, agent, résultat, mention « manuel »), cherché par code, n° de réservation ou nom ;
- **Postes** (superadmin) : l'entrée principale et les espaces ; ajouter, renommer, activer ou désactiver un espace (un poste désactivé disparaît de l'appli Espaces) ;
- **Applis mobiles** : liens et QR codes des deux applis, et marche à suivre pour les installer.

Les deux applis sont installables (manifestes `admin/public/controle-entree.webmanifest` et `controle-espaces.webmanifest`, service worker `admin/public/controle-sw.js`) : sur Android, « Installer l'application » ; sur iPhone, Partager puis « Sur l'écran d'accueil ». Les icônes se refont avec `node scripts/icones-controle.mjs`.

**Applis Android (APK).** `SARA-Entree.apk` et `SARA-Espaces.apk` ouvrent chacune son appli en ligne en plein écran (Trusted Web Activity, Android 7 et plus). Sur le téléphone : copier l'APK, l'ouvrir, autoriser l'installation depuis cette source, puis se connecter une fois avec son compte d'agent. Le serveur publie `/.well-known/assetlinks.json` (`admin/public/.well-known/`), qui relie les APK au site : sans lui, une barre d'adresse s'affiche en haut. Pour les reconstruire (nouvelle version : augmenter `appVersionCode`) : `scripts/android/construire-apk.mjs`, avec Java 17, le kit Android et la clé de signature rangés dans `~/.sara-android` (voir l'en-tête du script). **Sauvegardez `~/.sara-android/cle/`** : une mise à jour doit porter la même signature.

Tant que le serveur ne tourne que sur cet ordinateur, l'appli ne s'ouvre que sur lui (webcam ou douchette). Pour scanner avec les téléphones des agents, il faut mettre l'espace admin en ligne (en HTTPS, exigé par les téléphones pour la caméra et l'installation).

## Mise en ligne

Tout tient dans **un seul serveur Node** (`npm run en-ligne`, fichier `scripts/serveur-en-ligne.mjs`) : espace admin, appli de contrôle des entrées, site client, appels du site, paiement CinetPay et mails. C'est le même code que sur cet ordinateur (`scripts/serveur-coeur.mjs`). Seule la base change : le PostgreSQL d'un projet Supabase.

Hébergement prévu : **Render** (HTTPS automatique, fichier `render.yaml`) et **Supabase** pour la base. Tout hébergeur Node avec HTTPS convient aussi.

1. **Base** : créer un projet Supabase réservé au SARA, région Europe (Paris). Noter le mot de passe de la base. Dans Project Settings → Database → Connection string, copier l'adresse **Session pooler**.
2. **Code** : mettre le dossier du projet dans un dépôt GitHub **privé**. `.env.local` (clés CinetPay) n'est jamais envoyé : il est dans `.gitignore`.
3. **Serveur** : sur render.com, New → Blueprint, choisir le dépôt. Remplir les réglages demandés (liste commentée dans `.env.en-ligne.example`) :
   - `DATABASE_URL` : l'adresse Session pooler ;
   - `ADMIN_URL` : l'adresse du service, copiée depuis Render (`https://….onrender.com`, ou votre nom de domaine). Le site appelle tout seul l'adresse où il est ouvert ; ailleurs que chez Render, donner aussi cette adresse dans `VITE_SUPABASE_URL` ;
   - `SITE_URL` et `VITE_SITE_URL` : l'adresse du site client ; sans nom de domaine, la même que `ADMIN_URL` ;
   - `SUPERADMIN_PASSWORD` : le mot de passe du superadmin en ligne (12 caractères ou plus). Le mot de passe de cet ordinateur ne marche pas en ligne ;
   - `CINETPAY_API_KEY` et `CINETPAY_API_PASSWORD`.
4. Au premier démarrage, le serveur crée les tables, les emplacements et le superadmin. Il refuse de démarrer sans `SUPERADMIN_PASSWORD`.
5. **Adresses** : sur l'adresse du service, `/` accueille le visiteur (choix visiteur ou exposant), `/visiteurs` et `/exposants` sont les deux sites, `/exposants/equipe` le formulaire d'équipe des exposants, `/admin/` l'espace admin. Les applis de contrôle restent à la racine (`/controle-entree.html`, `/controle-espaces.html` ; `/controle.html` renvoie vers l'Entrée principale). **Noms de domaine** (facultatif) : brancher le nom du site (`SITE_URL`) sur le même service Render ; il n'affiche que le site.
6. **Ensuite** : se connecter à l'espace admin, régler la messagerie, créer les comptes des agents, puis installer l'appli de contrôle sur leurs téléphones (rubrique « Appli mobile »). Dans l'espace marchand CinetPay, ajouter l'adresse du serveur aux adresses autorisées.

**Offre gratuite de Render** (`plan: free`, réglage par défaut) : le service s'endort après 15 minutes sans visite et met une minute à se réveiller. Pour l'éviter, créer une tâche gratuite sur cron-job.org qui ouvre `https://<adresse du service>/sante` toutes les 10 minutes. Render bloque aussi l'envoi de mails sur les ports 25, 465 et 587 : dans l'espace admin, régler la messagerie sur le port **2525** (proposé par Brevo, SendGrid, Mailgun). Passer en `starter` (7 $/mois) supprime ces deux limites.

Vérification avant chaque mise en ligne : `npm run test:en-ligne` démarre le serveur en ligne sur une base neuve et contrôle pages, connexion, appels du site et sécurité.

Points de sécurité déjà réglés : cookie de session `Secure` en HTTPS, appels de l'espace admin acceptés seulement depuis `ADMIN_URL`, aucune page dans un cadre, caméra réservée à l'appli de contrôle, aucun fichier servi hors des dossiers construits, base chiffrée (SSL).

## Le paiement en ligne (CinetPay)

CinetPay sert uniquement aux entrées des visiteurs. Le visiteur choisit son moyen sur le site, puis paie sur la page de CinetPay : Orange Money, MTN MoMo et Moov Money ouvrent directement leur écran ; Wave et la carte ouvrent la page CinetPay, où le visiteur choisit Wave ou Visa / MasterCard (CinetPay refuse Wave en présélection). Le serveur crée le paiement avec le montant de la base, jamais celui du navigateur. Il ne le compte qu'après avoir redemandé son état à CinetPay, au retour du client sur le site ou à la notification de CinetPay.

Les exposants ne paient pas par CinetPay : leur lien de paiement propose Mobile Money en scannant le QR code PI-SPI, le virement ou le chèque, et le commercial enregistre chaque paiement reçu. Le serveur refuse tout paiement CinetPay pour une réservation d'emplacement.

**Sur cet ordinateur.** Copier `.env.local.example` en `.env.local` et y mettre la clé et le mot de passe de l'API, trouvés dans l'espace marchand CinetPay. Commencer par une clé `sk_test_…` (bac à sable, sans argent réel). Relancer `npm run serveur` : la fenêtre indique le mode de paiement. Sans clé, le site reste en mode test : entrées payées sans débit. CinetPay ne peut pas joindre cet ordinateur pour ses notifications : le paiement est vérifié quand le client revient sur le site.

**En ligne**, avec la fonction Supabase `supabase/functions/cinetpay` :

```
supabase secrets set CINETPAY_API_KEY=… CINETPAY_API_PASSWORD=… SITE_URL=https://adresse-du-site
supabase functions deploy cinetpay --no-verify-jwt
```

`--no-verify-jwt` est nécessaire : CinetPay appelle la notification sans clé Supabase. La notification est contrôlée par le jeton donné par CinetPay, puis l'état est redemandé à CinetPay. Les clés ne quittent jamais le serveur.

Un paiement reçu pour une réservation qui n'est plus payable (désistée entre-temps) n'est pas compté : l'historique de la réservation le signale, à rembourser ou à rattacher à la main.

## À confirmer par l'organisateur

- Les dates et l'année du salon.
- Les entrées (1 000 et 500 FCFA) : chiffres d'un article de presse de 2023.
- Les prix au m² (50 000, 40 000 et 15 000 FCFA) : valeurs inventées pour la démonstration.
- Les emplacements `SE` sont vendus aux exposants et les `ME` pour le bétail : c'est une supposition.
- Le logo : celui de 2025, redessiné avec « 2027 ».

## Ce qui manque

- la mise en ligne : tout est prêt (voir « Mise en ligne »), il reste à créer les comptes Supabase et Render ;
- les clés CinetPay (bac à sable, puis production) et un essai réel de bout en bout ;
- les billets d'entrée et leur contrôle à la porte.
