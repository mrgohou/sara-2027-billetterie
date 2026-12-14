# Deux sites, deux applis de contrôle, badges exposants nominatifs

Date : 14 décembre 2026. Statut : à valider.

## 1. Intention

Le SARA 2027 accueille deux publics qui n'ont rien à faire ensemble sur le site :

- les **exposants** choisissent et paient un stand ;
- les **visiteurs** achètent leurs entrées et se promènent dans le salon en 3D.

À l'entrée du salon, l'organisateur veut savoir à tout moment qui est entré et où il est passé, et empêcher qu'un billet serve deux fois. Pour les exposants, il veut savoir **qui** porte chaque badge (photo, nom, entreprise), et non plus seulement combien de badges ont été émis.

## 2. Objectifs

1. **Deux liens** :
   - `/visiteurs` : entrées et visite 3D ;
   - `/exposants` : plan et stands.
2. **Billet visiteur** :
   - un QR par personne et par jour (modèle actuel conservé) ;
   - au contrôle, l'agent voit toutes les informations de la commande ;
   - une seule entrée principale par billet.
3. **Formulaire d'équipe exposant** : il produit un badge nominatif par membre (photo, braille SARA unique, entreprise).
4. **Deux applis de contrôle** : **Entrée principale** et **Entrée des espaces**.
5. **Traçabilité** : chaque scan est enregistré (billet ou badge, poste, agent, heure, résultat), et l'historique des passages s'affiche au scan.
6. **Code des badges exposants** : un « braille SARA » (grille de points entre 4 équerres), que seules les applis de contrôle savent lire ; elles affichent ensuite le vrai QR et les informations.

## 3. Hors champ

- Paiement en ligne, réservation de stand et commerciaux : inchangés.
- Gestion d'un nom de domaine propre à chaque site : les deux liens sont deux chemins du même serveur. Un domaine pourra venir plus tard.
- Contrôle hors connexion. Le scan interroge le serveur, comme aujourd'hui.

## 4. Échecs à éviter

- Un billet visiteur qui fait entrer deux personnes au contrôle principal.
- Des données personnelles (nom, téléphone, e-mail) lisibles par n'importe quel lecteur de QR.
- Un formulaire d'équipe qu'un inconnu peut ouvrir avec le nom d'un exposant.
- Des photos perdues au redémarrage du serveur.

## 5. Contraintes

- Hébergement Render gratuit : les fichiers du serveur sont effacés à chaque redémarrage. Tout ce qui doit durer va dans la base Supabase (offre gratuite, 500 Mo).
- Une seule base, un seul serveur (`scripts/serveur-en-ligne.mjs`). En local, la même chose avec Postgres embarqué (`scripts/serveur-local.mjs`).
- Les mails partent par la file existante (`mails`, `scripts/courrier.mjs`). Rien ne part tant que la messagerie n'est pas réglée.
- Le site actuel mélange stands et entrées dans une même commande. Les commandes déjà passées restent valides.

## 6. Choix retenus

| Sujet | Retenu | Écarté, et pourquoi |
|---|---|---|
| Deux sites | Deux chemins `/visiteurs` et `/exposants` servis par le même serveur, à partir du même code, avec un parcours forcé par l'adresse | Deux projets séparés : double maintenance, et le plan 3D est commun |
| Ouverture du formulaire d'équipe | Lien secret envoyé par mail ; sans lien, n° de réservation **et** e-mail ou téléphone de l'auteur de la réservation | Nom seul ou n° seul : n'importe qui pourrait voir la réservation et ajouter de faux membres |
| Photos | Réduites dans le navigateur (JPEG, environ 400×500 px, ≤ 40 Ko), rangées dans la base | Stockage de fichiers Supabase : clé secrète de plus, rien en local. Disque Render : effacé au redémarrage |
| Contenu du QR | Un code aléatoire sans signification ; les informations viennent du serveur au scan | Informations en clair dans le QR : lisibles par tout téléphone, falsifiables |

### Code des badges : le « braille SARA » (choix de l'organisateur après essai)

Les badges exposants ne portent **pas de QR code**. Ils portent un code propre au SARA, qu'aucune application du commerce ne sait lire : seules les applis de contrôle le décodent. Trois formes ont été essayées le 14 décembre 2026 : un QR stylisé, un code à points et le braille SARA. L'organisateur a retenu le braille SARA, qui a été lu 40 fois sur 40 sur des photos simulées, en biais, floues, bruitées et mal éclairées. Le code de l'essai sert de point de départ : `essais/codes/braille.js`, plus le détecteur de taches et l'homographie de `essais/codes/codes.js`. Il n'est pas versionné et sera repris dans le projet.

**Dessin**
- Une grille régulière de **25 × 25 points** entre **4 équerres d'angle** identiques. Aucun anneau ni repère distinct.
- La **taille** du point porte l'information : gros point = 1, petit point = 0. Les deux tailles sont proches (rayons 0,34 et 0,20 case), donc la grille paraît uniforme.
- La **forme** de chaque point (rond, carré, carré arrondi) est tirée à partir du code. Chaque badge a ainsi un dessin propre, à la manière du braille. La forme **ne sert pas à la lecture** : à cette densité, une caméra ne distingue pas un rond d'un carré. Les formes ont la même surface, pour ne pas fausser la mesure de taille.

**Contenu**
- 10 octets aléatoires (80 bits) et 28 octets de correction Reed-Solomon, soit 304 bits.
- Ces 304 bits sont écrits **deux fois** : la seconde copie est dispersée dans un ordre mélangé fixe. 608 cases sur 625 portent donc l'information ; les 17 dernières ont un motif fixe.
- Un masque fixe évite les zones uniformes.
- Une suite de 80 bits ne se devine pas. De plus, seul le serveur sait à qui elle correspond, et il ne répond qu'à un agent connecté.

**Lecture**
1. L'appli repère les 4 équerres : les 4 plus grosses taches de taille semblable, chacune mesurant environ 1/6 du carré qu'elles forment.
2. Elle redresse l'image (homographie) et essaie les 4 sens de lecture.
3. Elle mesure chaque point sur un petit cercle autour de son centre, avec un seuil à deux classes.
4. Elle décode d'abord en combinant les deux copies, puis chaque copie seule.

**Affichage après lecture**
- L'appli affiche le **vrai QR** du code, redessiné en modules noirs dans un cadre vert d'eau, ainsi que les informations tirées de la base de données.
- Ce QR n'est qu'un repère visuel pour l'agent ; il n'est jamais imprimé.

**Taille d'impression** : au moins 5 cm de côté sur le badge. Les points sont plus petits que ceux d'un QR, donc l'agent tient le badge à 15–30 cm de la caméra.

**Autres règles**
- Ni le code en clair ni un code-barres ne sont imprimés sur le badge.
- En secours, l'agent peut chercher l'exposant par son nom (voir 7.8).
- Les **billets visiteurs** gardent leur QR code et leur code-barres actuels.
- Les applis de contrôle essaient les deux lecteurs sur chaque image : le braille SARA, puis le QR et le code-barres.

## 7. Conception

### 7.1 Deux sites

- `/visiteurs` ouvre directement le parcours visiteur : onglet Entrées et visite 3D. L'onglet Stands est absent.
- `/exposants` ouvre directement le parcours exposant : plan et stands. L'onglet Entrées est absent.
- `/` affiche l'écran d'accueil actuel, dont les deux boutons mènent vers ces deux liens.
- Le choix vient de l'adresse et non plus d'un clic. Le dialogue « exposant ou visiteur » (`askRoute` dans `src/ui/ui.js`) ne s'affiche plus sur ces deux liens.
- Côté serveur, `create_order` refuse une commande qui mélange stands et entrées. Les commandes mixtes déjà enregistrées restent valides.
- En ligne, tant qu'il n'y a pas de domaine propre au site client, les deux chemins sont servis sur l'adresse actuelle du serveur. `serveur-en-ligne.mjs` sert `dist` pour `/`, `/visiteurs` et `/exposants`, et l'espace admin reste sur `/admin`. Un `SITE_URL` distinct continuera de fonctionner.

### 7.2 Billets visiteurs (inchangés à l'achat)

- Toujours un code `SARA-XXXX-XXXX-XXXX` par personne et par jour, en PDF joint au mail de paiement.
- Au scan, l'appli affiche :
  - nom, prénoms, téléphone et e-mail de l'acheteur ;
  - n° et date de la commande ;
  - catégorie (adulte ou enfant) ;
  - jour payé ;
  - n° du billet dans la commande (« billet 2 sur 4 »).

### 7.3 Badges exposants nominatifs

**Nombre de badges.** On garde la règle actuelle : 2 jusqu'à 9 m², puis 1 de plus par tranche de 9 m², 10 au plus. La somme porte sur les stands de la réservation. L'admin peut accorder des badges en plus à une réservation.

**Mail de réservation.**
- Dès qu'une réservation de stand est enregistrée (mail `booked`), le mail au client contient le reçu, comme aujourd'hui, et un bouton **« Inscrire mon équipe »**.
- Ce bouton ouvre `/exposants/equipe?t=<jeton secret>`.
- Les mails d'acompte et de solde le rappellent tant que l'équipe n'est pas inscrite.

**Formulaire d'équipe** (page `/exposants/equipe`).
- Avec le jeton, la réservation se charge directement.
- Sans le jeton, l'exposant saisit le n° de réservation et l'e-mail ou le téléphone de l'auteur de la réservation. Après 5 échecs en 15 minutes depuis la même adresse, une pause est imposée.
- Affichage en lecture seule :
  - entreprise et ses contacts ;
  - auteur de la réservation ;
  - stand(s), espace(s), surface ;
  - état de la réservation et nombre de badges disponibles.
- Un bloc par membre :
  - nom, prénoms, téléphone, rôle ou fonction ;
  - photo d'identité, prise avec le téléphone ou choisie dans la galerie, recadrée en portrait et réduite avant l'envoi.
- On ajoute un bloc avec « + Ajouter un membre », jusqu'au nombre de badges disponibles.
- On peut revenir modifier l'équipe plus tard avec le même lien. Un membre modifié ou retiré voit son ancien badge désactivé et un nouveau badge émis.

**Envoi des badges.**
- Les badges sont émis quand la réservation est **soldée** (statut `paid`) et que l'équipe est inscrite. Peu importe l'ordre : formulaire puis solde, ou solde puis formulaire.
- Un mail part alors avec un PDF contenant un badge par membre : photo, nom et prénoms, rôle, entreprise, stand et espace, braille SARA unique.
- Avant le solde, le formulaire indique : « Vos badges vous seront envoyés dès le solde de votre réservation. »
- Les badges anonymes actuels ne sont plus créés pour les nouvelles réservations. Ceux déjà émis restent valides.

### 7.4 Postes de contrôle

- Table `checkpoints` : id, nom, type (`main` ou `space`), actif.
- Créés au départ : « Entrée principale » (`main`) et les 8 espaces du plan (Hall International, Agrofournitures, Produits & Nature, Parc à bétail, Filières élevage, Expo Engins, SARA Village, SARA Market).
- Le superadmin peut ajouter, renommer ou désactiver des postes dans l'espace admin.

### 7.5 Les deux applis de contrôle

Ce sont deux applis installables sur téléphone, chacune avec son nom, son icône et son adresse. Elles partagent le même code de scan (caméra, douchette, saisie).

- **Contrôle — Entrée principale** (`/controle-entree.html`) : enregistre chaque scan sur le poste « Entrée principale ».
- **Contrôle — Espaces** (`/controle-espaces.html`) :
  - au premier lancement, l'agent choisit son espace dans la liste des postes `space` ;
  - le nom de l'espace reste affiché en grand en haut ;
  - on peut changer d'espace.

L'actuelle `/controle.html` redirige vers l'Entrée principale, pour que les téléphones où elle est déjà installée continuent de marcher.

**Verdicts — billet visiteur**

| Situation | Entrée principale | Espaces |
|---|---|---|
| Bon jour, jamais passé à l'entrée principale | **Vert — BILLET RECONNU** ; le billet est marqué utilisé | **Rouge — PAS ENCORE CONTRÔLÉ À L'ENTRÉE** |
| Bon jour, déjà passé à l'entrée principale | **Rouge — DÉJÀ UTILISÉ** (heure et agent du 1er passage) | **Orange — DÉJÀ SCANNÉ** + liste des passages |
| Jour du billet passé | **Rouge — BILLET EXPIRÉ** | **Rouge — BILLET EXPIRÉ** |
| Jour du billet pas encore arrivé | **Rouge — PAS VALABLE AUJOURD'HUI** (jour du billet) | idem |
| Commande annulée ou retirée | **Rouge — BILLET ANNULÉ** | idem |
| Code inconnu | **Rouge — BILLET INCONNU** | idem |

**Verdicts — badge exposant**

Un badge sert tous les jours du salon. On applique la même logique de passage, une fois par jour.

| Situation | Entrée principale | Espaces |
|---|---|---|
| Premier passage du jour à l'entrée principale | **Vert — BADGE RECONNU** | — |
| Déjà passé aujourd'hui à l'entrée principale | **Orange — DÉJÀ SCANNÉ** + passages | **Orange — DÉJÀ SCANNÉ** + passages |
| Pas encore passé aujourd'hui à l'entrée principale | — | **Rouge — PAS ENCORE CONTRÔLÉ À L'ENTRÉE** |
| Après le dernier jour du salon | **Rouge — BADGE EXPIRÉ** | idem |
| Avant le premier jour du salon | **Rouge — PAS ENCORE VALABLE** | idem |
| Badge remplacé (membre modifié ou retiré) | **Rouge — BADGE DÉSACTIVÉ** | idem |
| Réservation annulée ou retirée | **Rouge — RÉSERVATION ANNULÉE** | idem |

**Les espaces ne servent qu'au suivi** (décision de l'organisateur) :
- l'agent d'un espace ne filtre personne ;
- chaque scan y est enregistré comme un passage ;
- l'orange est le cas normal ;
- le rouge est une **alerte** (billet expiré, annulé, inconnu, ou jamais contrôlé à l'entrée principale) que l'agent peut signaler à la sécurité, sans pour autant refuser l'entrée ;
- les compteurs d'entrées ne comptent que l'entrée principale ; les espaces ont leur propre compteur de passages.

L'exposant peut ressortir et revenir dans la journée. C'est pourquoi un second passage à l'entrée principale est orange et non rouge, à la différence d'un billet visiteur.

**Écran du scan d'un badge.** Il montre :
- la photo en grand ;
- le nom, les prénoms, le téléphone et le rôle du membre ;
- l'entreprise et ses contacts ;
- l'auteur de la réservation (nom, téléphone, e-mail) ;
- la réservation : n°, stand(s), espace(s), prix, état (acompte ou soldée) ;
- l'historique des passages.

**Liste des passages.** Pour chaque passage : heure, poste et agent, du plus récent au plus ancien, sur le jour et les jours précédents.

Verdict, couleur, son et vibration : même présentation qu'aujourd'hui, avec un troisième état orange.

### 7.6 Traçabilité

- Table `scans` : id, billet ou badge, poste, agent, heure, résultat. Chaque scan y est enregistré, accepté ou refusé.
- Dans l'espace admin, une recherche par code de billet, n° de commande ou nom d'exposant montre tout le parcours.
- Les compteurs de la page de contrôle (entrées du jour, visiteurs, exposants) se calculent sur l'entrée principale.

### 7.7 Données (nouvelle migration)

- `checkpoints` (voir 7.4).
- `scans` (voir 7.6).
- `team_members` :
  - id, commande, nom, prénoms, téléphone, rôle ;
  - photo (bytea, JPEG) ;
  - code de badge (10 octets aléatoires, unique) ;
  - remplacé le (date de remplacement) ;
  - date de création.
- `orders` gagne :
  - `team_token` : jeton du formulaire, 32 octets aléatoires ;
  - `extra_badges` : badges ajoutés par l'admin.
- Les fonctions de scan deviennent une seule fonction `scan(code, poste, agent)`. Elle reconnaît un billet `SARA-…` ou un code de badge et applique les règles de 7.5. L'ancienne `scan_ticket` disparaît.
- RLS fermée sur toutes les nouvelles tables, aucun droit pour `anon` ni `authenticated`. Tout passe par le serveur.

### 7.8 Précisions (décisions de conception, à vérifier)

- **Réservations existantes.**
  - Elles reçoivent un jeton d'équipe. Rien n'est envoyé automatiquement.
  - Dans l'espace admin, un bouton « Envoyer le lien d'équipe » part sur demande.
  - Quand une équipe est inscrite pour une réservation qui avait des badges anonymes, ces badges anonymes sont désactivés. Le quota reste le même.
- **Badges anonymes encore valides** (réservations sans équipe inscrite) : ils suivent les nouvelles règles des badges, une fois par jour, orange au repassage. Ils ne gardent pas l'ancienne règle d'un seul passage pour tout le salon. La fonction `scan` reconnaît un code `SARA-…` de type `exhibitor` et le traite comme un badge.
- **Équipe inscrite.**
  - Une équipe est inscrite quand l'exposant clique sur « Valider mon équipe » avec au moins un membre.
  - La photo est obligatoire pour chaque membre.
  - Après une modification, le mail renvoie le PDF de **toute** l'équipe, avec les badges valides à jour.
- **Secours sans caméra.** Dans les deux applis, l'agent peut chercher un exposant par nom ou par n° de réservation. Il voit les photos de l'équipe et valide le passage du membre présent. Ce passage est enregistré comme un scan, marqué « saisie manuelle ».
- **Durée de vie du formulaire.**
  - Il est ouvert pour les réservations `new`, `contacted`, `confirmed`, `deposit` et `paid`, jusqu'au dernier jour du salon.
  - Il est fermé pour `withdrawn`, `expired` et `cancelled`.
  - À ce moment-là, les membres et leurs photos sont effacés.
- **Annuler un passage.**
  - Le superadmin garde la possibilité d'annuler une acceptation à l'entrée principale faite par erreur.
  - L'annulation ajoute une ligne « annulé » dans `scans` et rend le billet de nouveau utilisable. On n'efface rien.

## 8. Laissé au constructeur

- La mise en page exacte du badge PDF (format A6, comme les billets) et du formulaire.
- Les messages d'erreur précis du formulaire.
- Le découpage du code partagé entre les deux applis de contrôle.

## 9. Tests

À ajouter à la suite existante (`npm test`, `test:serveur`, `test:en-ligne`) :

- chaque ligne des deux tableaux de verdicts ;
- un billet scanné deux fois en même temps n'est accepté qu'une fois ;
- formulaire : refus sans jeton ni identifiants valides, limite du nombre de membres, photo trop lourde refusée ;
- badges émis une seule fois, ancien badge désactivé après une modification ;
- commande mixte refusée ;
- `/visiteurs` et `/exposants` servis en ligne.
