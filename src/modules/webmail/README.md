# Module « webmail » — la messagerie Infomaniak, en application à part (12/2026)

Le webmail des employés dont l'adresse se termine par `@pharmagenedz.com` ou `@adventumdz.com`, **même sans compte
sur la plateforme**. Même site, même déploiement, mais une connexion, une session et une interface séparées :

| | Plateforme | Webmail |
|---|---|---|
| Adresse | `/`, groupe `(app)` | `/webmail`, `/webmail/connexion` (hors `(app)` : ni barre latérale, ni en-tête) |
| Connexion | e-mail + mot de passe de la plateforme | adresse + mot de passe de la **boîte Infomaniak**, vérifiés par une vraie connexion IMAP |
| Session | Auth.js (JWT) + `UserSession` | cookie `amd_webmail` (chemin `/webmail`, httpOnly) + `WebmailSession` (empreinte du jeton, mot de passe chiffré) |
| Durée | 30 jours | 12 h au plus, 2 h sans activité |
| Verrou | `LoginAttempt` (clé = e-mail) | `LoginAttempt`, clés `webmail:<adresse>` (5 échecs) et `webmail-ip:<ip>` (30 échecs) |

Se déconnecter d'un côté ne touche pas l'autre.

| Porte | Contenu |
|---|---|
| `partage.ts` | règles pures : domaines admis, durée de session, verrouillage, dossiers IMAP, répondre / transférer |
| `api.ts` | serveur : `seConnecter`, `lireSession`, `seDeconnecter`, gestes sur la boîte, porte HTTP (cookie, anti-CSRF) |
| `ecrans/` | `connexion.tsx`, `boite.tsx` — rendus par `src/app/webmail/` |

**Table possédée** : `WebmailSession` (migration `20270250500000_webmail_sessions`, SQL écrit à la main dans
`infra/sessions.ts`). **Lit** `LoginAttempt` (clés préfixées), `User` (nom affiché, carnet d'adresses).

**IMAP / SMTP** : tout passe par `src/lib/mail.ts` (pool d'une connexion par boîte, verrou, disjoncteur, copie dans
« Envoyés ») — le webmail n'ouvre aucune connexion à lui. Le mot de passe n'est déchiffré qu'au moment de se connecter
au serveur, et n'est jamais renvoyé au navigateur.

**Routes** : `src/app/webmail/api/*` — chaque écriture exige l'en-tête `x-webmail: 1` et une `Origin` du site.
