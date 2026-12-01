import { callLuna, portesLunaOuvertes } from "@/lib/openai-luna";
import { sansBloquer } from "@/lib/journal";
import type { ChoisirEmplacement } from "./incruster";
import type { Rect } from "./placement";
import { indiceDuChoix } from "./espace-libre";
import { apercuAnnote } from "./apercu-candidats";

/**
 * LUNA CHOISIT OÙ SIGNER (Direction, 01/12/2026 : « que l'IA décide, selon la place disponible et l'endroit approprié »).
 *
 * Elle reçoit la page du BC rendue, les emplacements candidats dessinés et numérotés — TOUS libres, calculés sur l'encre
 * de la page (`espace-libre.ts`) — et désigne celui où un signataire apposerait naturellement sa signature et son cachet.
 * Elle ne peut donc ni recouvrir un texte, ni sortir de la page : au pire elle choisit une place libre moins heureuse.
 * Indisponible, coupée par l'administration, lente ou illisible : `null`, et la règle choisit (le premier candidat).
 *
 * Suit la bascule « conseil_pieces » (Luna conseille sur les pièces, allumée par défaut). Le coût est journalisé par
 * `callLuna`. Serveur seulement (sharp).
 */

const DELAI_MS = 20_000;

const LIBELLE: Record<string, string> = { DIRECTION_MARKETING: "la Direction Marketing", FINANCES: "les Finances" };

const CONSIGNE = `Tu poses la signature et le cachet d'un signataire sur la page d'un bon de commande.
Les cadres rouges numérotés sont des emplacements LIBRES : rien n'est imprimé dessous. Choisis celui où une personne apposerait naturellement sa signature et son cachet, comme sur un document papier :
- la Direction Marketing signe au plus près de la mention « Signature et cachet » et du nom imprimé au-dessus ;
- les Finances signent en regard, dans la même zone des signatures, à côté de la Direction Marketing — jamais par-dessus une signature déjà posée ;
- préfère la zone des signatures (après le montant en lettres) à un coin éloigné ; évite d'isoler la signature sous le pied de page s'il existe une place libre près de la mention.
Réponds uniquement en JSON.`;

const SCHEMA = {
  name: "choix_emplacement_signature",
  schema: {
    type: "object",
    additionalProperties: false,
    required: ["numero", "raison"],
    properties: {
      numero: { type: "integer", description: "Le numéro du cadre choisi." },
      raison: { type: "string", description: "Une phrase : pourquoi ce cadre." },
    },
  },
} as const;

export const choisirParLuna: ChoisirEmplacement = async ({ apercu, echelle, candidats, qualite }) => {
  if (candidats.length < 2) return null;
  if (!(await portesLunaOuvertes("conseil_pieces").catch(() => false))) return null;
  const image = await apercuAnnote(apercu, echelle, candidats);
  const appel = callLuna<{ numero: number; raison: string }>({
    system: CONSIGNE,
    user: `Signataire : ${LIBELLE[qualite] ?? qualite}. ${candidats.length} cadres libres, numérotés de 1 à ${candidats.length}. Lequel choisis-tu ?`,
    images: [{ buffer: image, mime: "image/png" }],
    jsonSchema: { name: SCHEMA.name, schema: SCHEMA.schema as unknown as Record<string, unknown> },
    maxOutputTokens: 200,
    temperature: 0,
  });
  const delai = new Promise<null>((ok) => setTimeout(() => ok(null), DELAI_MS));
  const r = await Promise.race([appel, delai]).catch(sansBloquer("signature.choix-ia", null));
  if (!r || !r.ok) return null;
  return indiceDuChoix(r.data, candidats.length);
};
