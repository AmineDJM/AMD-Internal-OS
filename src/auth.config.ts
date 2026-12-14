import type { NextAuthConfig } from "next-auth";
import { decisionMode, pageApresConnexion } from "@/platform/app-mode";

/**
 * Edge-safe base config shared between the middleware (edge runtime) and the
 * full Node config in `auth.ts`. It must NOT import Prisma or bcrypt.
 */
export const authConfig = {
  pages: {
    signIn: "/login",
  },
  trustHost: true,
  session: { strategy: "jwt" },
  providers: [], // real providers are added in auth.ts (Node runtime)
  callbacks: {
    // Route protection. Runs in middleware on every matched request.
    authorized({ auth, request: { nextUrl } }) {
      const isLoggedIn = !!auth?.user;
      const isOnLogin = nextUrl.pathname.startsWith("/login");

      // ADVENTUM IA (décision 0027) : sur le service `adventum-ia` (APP_MODE), la racine ouvre l'app et toute route de
      // l'ERP est renvoyée vers l'ERP (ERP_URL) ou refusée. Sans APP_MODE : l'ERP, inchangé.
      const mode = decisionMode(process.env.APP_MODE, nextUrl.pathname, nextUrl.search, process.env.ERP_URL);
      if (mode.type === "refuser") return new Response("Introuvable.", { status: 404, headers: { "Content-Type": "text/plain; charset=utf-8" } });
      if (mode.type === "rediriger") return Response.redirect(new URL(mode.vers, nextUrl));
      // Le manifeste, les icônes et le service worker de l'app sont PUBLICS : le navigateur les lit sans cookie
      // (manifeste d'une app installée) — derrière la connexion, il recevait la page /login.
      if (nextUrl.pathname.startsWith("/adventum-ia/") || nextUrl.pathname === "/ia-sw.js") return true;

      // Le portail fournisseur est EXTERNE : il a sa propre authentification
      // (cookie de session SupplierUser, vérifié au niveau page via requireSupplier).
      // Il ne doit jamais être soumis à l'auth interne NextAuth.
      if (nextUrl.pathname.startsWith("/portail")) return true;

      // Page publique d'inscription aux événements (lien partageable, sans compte)
      // + image QR publique (jeton non devinable ; le check-in lui-même reste protégé).
      if (nextUrl.pathname.startsWith("/inscription")) return true;
      if (nextUrl.pathname.startsWith("/api/events/qr")) return true;

      // « Mot de passe oublié » : la demande et la page du lien à usage unique se font, par définition, sans session.
      if (nextUrl.pathname.startsWith("/mot-de-passe-oublie")) return true;
      if (nextUrl.pathname.startsWith("/reinitialiser/")) return true;

      // Sonde de santé de l'hébergeur (Render n'a pas de session) — ne révèle que « ok » / « 503 ».
      if (nextUrl.pathname === "/api/health") return true;

      // Lien de réunion EXTERNE partageable (Jitsi) : invité sans compte, jeton non
      // devinable. La salle est gérée par Jitsi ; aucune donnée interne n'est exposée.
      if (nextUrl.pathname.startsWith("/meet/")) return true;

      // LA VÉRIFICATION D'UN BC SIGNÉ EN LIGNE (15/11/2026) : l'agence qui scanne le QR du sceau n'a pas de compte. Jeton non
      // devinable (144 bits) ; la page ne montre que le numéro, l'émetteur, les signataires, les dates et l'empreinte.
      if (nextUrl.pathname.startsWith("/verifier-bc/")) return true;

      // LE SITE PUBLIC appelle l'ERP (§118.159) : les candidatures déposées sur adventumdz.com, et
      // la relecture de ses contenus quand il redémarre. Il n'a pas de session — ces routes
      // vérifient ELLES-MÊMES sa clé et la signature du corps (`site-web/entrant.ts`), et un
      // cliquet exige que chacune le fasse avant tout le reste. Le préfixe est exact, barre finale
      // comprise : `/api/site-web/candidatures/…` (le CV servi aux RH) reste derrière la session.
      if (nextUrl.pathname.startsWith("/api/site-web/v1/")) return true;

      // LE DOCUMENT SERVER (OnlyOffice) lit le fichier et rappelle l'enregistrement SERVEUR À
      // SERVEUR, sans session : derrière la connexion, il recevait la page /login et l'éditeur
      // disait « erreur de téléchargement ». Ces deux routes vérifient ELLES-MÊMES le jeton signé
      // (`readFileReadToken` / `readDocReadToken` ; `lireRappelOnlyoffice` pour le rappel) avant toute lecture. Chemins exacts : `/session`
      // (qui émet ces jetons) reste derrière la connexion.
      if (nextUrl.pathname === "/api/onlyoffice/file" || nextUrl.pathname === "/api/onlyoffice/callback") return true;

      // K6 (décision 0036) : LES WEBHOOKS DES PIÈCES ENVOYÉES À L'ASSISTANT — Meta (WhatsApp) et le fournisseur de courrier
      // n'ont pas de session. Chacune vérifie ELLE-MÊME sa signature (et refuse tout sans secret) avant de lire le corps.
      if (nextUrl.pathname === "/api/canaux/whatsapp" || nextUrl.pathname === "/api/canaux/relais" || nextUrl.pathname === "/api/mail/inbound") return true;

      // C2 (décision 0043) : LES WEBHOOKS DES CHANTIERS — GitHub et Render n'ont pas de session. La route vérifie ELLE-MÊME
      // la signature du corps brut (et refuse tout sans secret) avant de le lire. Chemins exacts.
      if (nextUrl.pathname === "/api/chantiers/webhooks/github" || nextUrl.pathname === "/api/chantiers/webhooks/render") return true;
      // Le relais Claude Code (service Render `claude-relais`) tire ses ordres avec SON jeton, vérifié par la route (503 sans jeton posé).
      if (nextUrl.pathname === "/api/dev/relais/ordres") return true;

      if (isOnLogin) {
        if (isLoggedIn) {
          return Response.redirect(new URL(pageApresConnexion(process.env.APP_MODE), nextUrl));
        }
        return true; // allow the login page for anonymous users
      }

      // Everything else requires authentication.
      return isLoggedIn;
    },
  },
} satisfies NextAuthConfig;
