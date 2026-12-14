# Hermes Office 2.5D

**Tes agents Hermes, enfin visibles.** Un bureau virtuel en 3D, dans le navigateur, pour [Hermes Agent](https://hermes-agent.nousresearch.com) : chaque agent a son poste, tu le vois travailler, tu lui parles.

![Le bureau et ses agents](docs/images/bureau.jpg)

> Projet indépendant, non affilié à Nous Research. C'est un **prototype** : utile à essayer, pas encore un produit fini.

## Ce que tu peux faire

- **Recruter des agents** (développement, marketing, commercial, recherche, accueil…). Chacun devient un vrai profil Hermes avec sa personnalité.
- **Discuter avec chacun** : nouveau chat, historique, réponses en direct, outils utilisés, demandes d'autorisation, consigne pendant une tâche, arrêt.
- **Voir le travail en cours** : les agents tapent, réfléchissent, regardent leur interlocuteur ; les sous-agents apparaissent en secrétaires à leurs côtés.
- **Suivre l'activité venue d'ailleurs** (terminal, Telegram…) grâce au plugin fourni.
- **Te promener** dans le bureau à la première personne, ou le survoler en 2.5D (PC et tactile).
- **Régler chaque agent** : nom, rôle, modèle, personnalité. Le choix des modèles reste libre, avec ta propre clé.
- **Réunir l'équipe** en salle de réunion, l'envoyer se reposer.

Des agents de démonstration (simulés, sans coût) animent le bureau tant que tu n'as pas recruté les tiens.

**Pas encore disponible :** discussion de groupe, Kanban et tâches planifiées, gestion des fichiers, connecteurs (GitHub, HubSpot…), avatars réalistes, voix neuronales.

## Ce qu'il te faut

| Élément | Détail |
|---|---|
| Hermes Agent | 0.21 ou plus récent, **déjà configuré avec un modèle qui répond** (teste avec `hermes -z "bonjour"`) |
| Node.js | 22 ou plus récent |
| pnpm | 10 (installé par le script sur Linux) |
| uv | [installation](https://docs.astral.sh/uv/getting-started/installation/) (souvent déjà fourni avec Hermes) |

## Installation sur un serveur Linux (VPS)

Sur le serveur, où Hermes est installé :

```bash
git clone https://github.com/Adacy78/hermes-office-2.5d.git
```

```bash
bash hermes-office-2.5d/install.sh
```

Le script :

1. vérifie les outils ;
2. active l'API d'Hermes sur `127.0.0.1` avec une clé aléatoire (ton `.env` est sauvegardé avant) ;
3. permet au gateway de servir plusieurs agents et installe le plugin `hermes-office` ;
4. **redémarre le gateway** (Telegram et les autres canaux sont coupés quelques secondes) ;
5. crée un service qui relance le bureau tout seul (`--no-service` pour s'en passer, puis `bash start.sh`).

Le script te demande aussi un **identifiant et un mot de passe** pour le bureau (ou en génère un et l'affiche une seule fois). Garde-les : ils sont indispensables pour entrer.

Ensuite, **sur ton ordinateur**, ouvre un tunnel chiffré (remplace l'adresse) :

```bash
ssh -L 5173:127.0.0.1:5173 utilisateur@IP-DU-SERVEUR
```

Laisse-le ouvert et va sur **http://localhost:5173**. Aucun port n'est à ouvrir sur le serveur.

## Installation sur ton ordinateur (Windows)

Active d'abord l'API d'Hermes : ajoute ces deux lignes à `%LOCALAPPDATA%\hermes\.env`, avec une longue clé aléatoire.

```text
API_SERVER_ENABLED=true
API_SERVER_KEY=remplace-par-une-longue-cle-aleatoire
```

Puis, dans PowerShell :

```powershell
git clone https://github.com/Adacy78/hermes-office-2.5d.git
```

```powershell
cd hermes-office-2.5d
```

```powershell
pnpm install
```

```powershell
uv sync --project packages/bridge
```

```powershell
hermes config set gateway.multiplex_profiles true
```

```powershell
pnpm plugin:install
```

Crée le compte de connexion au bureau (identifiant `admin`, mot de passe de ton choix) :

```powershell
pnpm set-password
```

Si le gateway Hermes tournait déjà, redémarre-le. Ensuite, à chaque fois :

```powershell
pnpm start
```

Le navigateur s'ouvre sur http://127.0.0.1:5173.

## Premiers pas

Connecte-toi avec ton identifiant et ton mot de passe. La checklist « Premiers pas » te guide ensuite.

1. Ouvre la liste des agents (icône personnage) puis clique sur **Recruter**.
2. Choisis un agent en bas de l'écran et clique sur la bulle de discussion.
3. Appuie sur **C** pour entrer dans le bureau, **Échap** pour ressortir.

| Action | Clavier | Tactile |
|---|---|---|
| Se déplacer (Maj : courir) | Z Q S D ou W A S D | Joystick gauche |
| Regarder (vue à la première personne) | Souris | Glisser sur la moitié droite |
| Changer de vue | C | Bouton « Vue » |
| Choisir un agent | 1 à 9, ← → | Carrousel |
| Discuter / parler | Entrée / maintenir V | Boutons bulle / micro |
| Réunion / repos | R / N | ! / Zzz |

La voix utilise celle du navigateur ; la dictée fonctionne surtout dans Chrome et Edge.

## Dépannage

| Problème | Solution |
|---|---|
| « Mode démo » affiché en haut | L'API d'Hermes ne répond pas : vérifie les lignes du `.env` et redémarre le gateway |
| « Bridge hors ligne » | Relance `pnpm start` (ou le service : `systemctl --user restart hermes-office`) |
| Un agent répond par une erreur 404 ou 429 | Le modèle n'existe plus ou est saturé : change-le dans la fiche de l'agent |
| Un seul agent répond | `hermes config set gateway.multiplex_profiles true`, puis redémarre le gateway |
| Page de connexion : mot de passe oublié | Depuis le dossier du projet, sur la machine comme sur le VPS : `pnpm set-password` |
| Essayer sans Hermes | `pnpm bridge:sim`, puis `pnpm dev` |

Le script Linux a été testé dans un conteneur ; le service automatique reste à éprouver sur un vrai serveur. macOS n'a pas été testé.

## Sécurité

Le bureau **pilote des agents capables d'exécuter des commandes sur ta machine**.

- **Le bureau demande un identifiant et un mot de passe**, vérifiés par le serveur, y compris pour la connexion en temps réel. Après 5 échecs, la connexion est bloquée 5 minutes.
- **Choisis un mot de passe long et unique** : il donne accès à tes agents et à leurs outils.
- **N'expose jamais les ports 5173, 8650 ou 8642 sur Internet.** Passe par le tunnel SSH.
- Tout écoute sur `127.0.0.1`, et les pages web d'une autre origine sont refusées.
- Du `.env` d'Hermes, le bureau ne lit que les réglages `API_SERVER_*` ; aucune clé n'est envoyée au navigateur.
- Le plugin observe seulement : textes tronqués, secrets masqués, envoi local avec jeton.
- Les demandes d'autorisation d'Hermes restent actives.

## Comment c'est construit

| Dossier | Rôle |
|---|---|
| `apps/web` | Le bureau 3D (React, three.js) |
| `packages/bridge` | Petit service local entre le navigateur et Hermes, et plugin Hermes |
| `packages/assets-pipeline` | Préparation de la carte (postes, chemins de marche), avec `pnpm map:build` |
| `assets` | La carte et les décodeurs 3D |

## Droits

Code publié pour consultation et essai. Aucune licence open source n'est accordée : tous droits réservés. Le décodeur Draco (`assets/vendor/draco`) appartient à Google (Apache 2.0).
