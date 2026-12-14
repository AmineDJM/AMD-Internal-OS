import { cookies } from "next/headers";
import { NextResponse, type NextRequest } from "next/server";
import { COOKIE_WEBMAIL, ENTETE_WEBMAIL, optionsCookieWebmail } from "../domaine/acces";
import { lireSession, type SessionWebmail } from "./connexion";
import { ErreurBoite } from "./boite";

/**
 * LA PORTE HTTP DU WEBMAIL — lire le cookie, refuser les requêtes d'un autre site, poser et effacer le cookie.
 *
 * Le cookie du webmail (`amd_webmail`, chemin `/webmail`) est le SEUL lu ici : la session de la plateforme
 * (Auth.js) n'ouvre pas le webmail, et le cookie du webmail n'ouvre pas la plateforme.
 */

/** L'adresse IP du client (premier saut de `x-forwarded-for`, posé par le proxy de Render). */
export function ipDuClient(headers: Headers): string | null {
  const xff = headers.get("x-forwarded-for");
  if (xff) return xff.split(",")[0]!.trim().slice(0, 64) || null;
  return headers.get("x-real-ip")?.slice(0, 64) ?? null;
}

/** HTTPS ? (derrière le proxy, le protocole d'origine est dans `x-forwarded-proto`.) */
export function estHttps(req: NextRequest): boolean {
  const proto = req.headers.get("x-forwarded-proto")?.split(",")[0]?.trim();
  return (proto ?? req.nextUrl.protocol.replace(":", "")) === "https";
}

/**
 * Une requête d'écriture vient-elle bien de l'écran du webmail ? Deux preuves :
 *   • l'en-tête `x-webmail: 1` — un formulaire d'un autre site ne sait pas le poser, et un `fetch` d'un autre site
 *     qui le pose déclenche une vérification CORS que nous ne validons jamais ;
 *   • l'`Origin`, quand le navigateur l'envoie, doit être celle du site.
 */
export function requeteDeConfiance(req: NextRequest): boolean {
  if (req.headers.get(ENTETE_WEBMAIL) !== "1") return false;
  const origine = req.headers.get("origin");
  if (!origine) return true;
  const hote = (req.headers.get("x-forwarded-host") ?? req.headers.get("host") ?? "").split(",")[0]!.trim().toLowerCase();
  try {
    return new URL(origine).host.toLowerCase() === hote;
  } catch {
    return false;
  }
}

/** La session du webmail d'une requête d'API. */
export async function sessionDeLaRequete(req: NextRequest): Promise<SessionWebmail | null> {
  return lireSession(req.cookies.get(COOKIE_WEBMAIL)?.value);
}

/** La session du webmail d'une page (composant serveur). */
export async function sessionDeLaPage(): Promise<SessionWebmail | null> {
  const jar = await cookies();
  return lireSession(jar.get(COOKIE_WEBMAIL)?.value);
}

export function poserCookie(res: NextResponse, jeton: string, https: boolean): void {
  res.cookies.set(COOKIE_WEBMAIL, jeton, optionsCookieWebmail(https));
}

export function effacerCookie(res: NextResponse, https: boolean): void {
  res.cookies.set(COOKIE_WEBMAIL, "", optionsCookieWebmail(https, 0));
}

const SANS_CACHE = { "Cache-Control": "no-store" };

export function json(data: unknown, status = 200): NextResponse {
  return NextResponse.json(data, { status, headers: SANS_CACHE });
}

/** 401 « reconnectez-vous » : l'écran renvoie alors vers la page de connexion du webmail. */
export function nonConnecte(): NextResponse {
  return json({ error: "Session expirée. Reconnectez-vous.", reconnexion: true }, 401);
}

export function requeteRefusee(): NextResponse {
  return json({ error: "Requête refusée." }, 403);
}

/** Réponse d'erreur d'un geste sur la boîte ; une session tombée efface aussi le cookie. */
export function reponseErreur(req: NextRequest, e: unknown, contexte: string): NextResponse {
  if (e instanceof ErreurBoite) {
    const res = json({ error: e.message, reconnexion: e.reconnexion || undefined }, e.statut);
    if (e.reconnexion) effacerCookie(res, estHttps(req));
    return res;
  }
  console.error(`[webmail] ${contexte}`, e);
  return json({ error: "Une erreur est survenue. Réessayez." }, 500);
}

/** L'uid d'un message : entier strictement positif, sinon `null`. */
export function uidValide(brut: unknown): number | null {
  const n = Number(brut);
  return Number.isInteger(n) && n > 0 && n < 2 ** 32 ? n : null;
}
