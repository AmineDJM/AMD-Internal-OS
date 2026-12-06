/**
 * LES PAYS, EN MENU DÉROULANT (Direction, 06/12/2026) — « dans les champs où il y a un pays, une liste déroulante
 * qui montre les pays » (prise en charge internationale, événement, fournisseurs, produits…).
 *
 * Module PUR, sans aucun import : il est lu par des formulaires `"use client"` (frontière client / serveur, voir
 * `client-bundle-guard.test.ts`) comme par le serveur.
 *
 * Les noms sont ceux de l'usage français (ISO 3166-1 et quelques territoires courants en voyage), triés à la
 * française. Une valeur déjà enregistrée qui n'est PAS dans la liste (« USA », une faute de frappe, un territoire
 * oublié) n'est jamais perdue : `optionsPays(valeur)` la garde en tête du menu, sinon le menu afficherait son premier
 * choix et l'enregistrement suivant l'effacerait en silence.
 */

const NOMS = [
  "Afghanistan", "Afrique du Sud", "Albanie", "Algérie", "Allemagne", "Andorre", "Angola", "Antigua-et-Barbuda",
  "Arabie saoudite", "Argentine", "Arménie", "Australie", "Autriche", "Azerbaïdjan", "Bahamas", "Bahreïn",
  "Bangladesh", "Barbade", "Belgique", "Belize", "Bénin", "Bhoutan", "Biélorussie", "Birmanie", "Bolivie",
  "Bosnie-Herzégovine", "Botswana", "Brésil", "Brunei", "Bulgarie", "Burkina Faso", "Burundi", "Cambodge",
  "Cameroun", "Canada", "Cap-Vert", "Chili", "Chine", "Chypre", "Colombie", "Comores", "Congo", "Corée du Nord",
  "Corée du Sud", "Costa Rica", "Côte d'Ivoire", "Croatie", "Cuba", "Danemark", "Djibouti", "Dominique", "Égypte",
  "Émirats arabes unis", "Équateur", "Érythrée", "Espagne", "Estonie", "Eswatini", "États-Unis", "Éthiopie", "Fidji",
  "Finlande", "France", "Gabon", "Gambie", "Géorgie", "Ghana", "Grèce", "Grenade", "Guatemala", "Guinée",
  "Guinée équatoriale", "Guinée-Bissau", "Guyana", "Haïti", "Honduras", "Hong Kong", "Hongrie", "Îles Marshall",
  "Îles Salomon", "Inde", "Indonésie", "Irak", "Iran", "Irlande", "Islande", "Israël", "Italie", "Jamaïque", "Japon",
  "Jordanie", "Kazakhstan", "Kenya", "Kirghizistan", "Kiribati", "Kosovo", "Koweït", "Laos", "Lesotho", "Lettonie",
  "Liban", "Liberia", "Libye", "Liechtenstein", "Lituanie", "Luxembourg", "Macao", "Macédoine du Nord", "Madagascar",
  "Malaisie", "Malawi", "Maldives", "Mali", "Malte", "Maroc", "Maurice", "Mauritanie", "Mexique", "Micronésie",
  "Moldavie", "Monaco", "Mongolie", "Monténégro", "Mozambique", "Namibie", "Nauru", "Népal", "Nicaragua", "Niger",
  "Nigeria", "Norvège", "Nouvelle-Zélande", "Oman", "Ouganda", "Ouzbékistan", "Pakistan", "Palaos", "Palestine",
  "Panama", "Papouasie-Nouvelle-Guinée", "Paraguay", "Pays-Bas", "Pérou", "Philippines", "Pologne", "Porto Rico",
  "Portugal", "Qatar", "République centrafricaine", "République démocratique du Congo", "République dominicaine",
  "Roumanie", "Royaume-Uni", "Russie", "Rwanda", "Saint-Christophe-et-Niévès", "Saint-Marin", "Saint-Siège (Vatican)",
  "Saint-Vincent-et-les-Grenadines", "Sainte-Lucie", "Salvador", "Samoa", "Sao Tomé-et-Principe", "Sénégal", "Serbie",
  "Seychelles", "Sierra Leone", "Singapour", "Slovaquie", "Slovénie", "Somalie", "Soudan", "Soudan du Sud",
  "Sri Lanka", "Suède", "Suisse", "Suriname", "Syrie", "Tadjikistan", "Taïwan", "Tanzanie", "Tchad", "Tchéquie",
  "Thaïlande", "Timor oriental", "Togo", "Tonga", "Trinité-et-Tobago", "Tunisie", "Turkménistan", "Turquie", "Tuvalu",
  "Ukraine", "Uruguay", "Vanuatu", "Venezuela", "Viêt Nam", "Yémen", "Zambie", "Zimbabwe",
] as const;

/** Les pays, triés à la française (« Égypte » avec les E, « Îles Marshall » avec les I). */
export const PAYS: readonly string[] = [...NOMS].sort((a, b) => a.localeCompare(b, "fr"));

/** Clé de comparaison : sans accents, sans casse, sans ponctuation (« etats unis » = « États-Unis »). */
function cle(s: string): string {
  return s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z]/g, "");
}

/**
 * La forme officielle d'une saisie : « france » → « France », « algerie » → « Algérie ». Ce que la liste ne connaît
 * pas revient TEL QUEL (rogné) — jamais effacé ; une saisie vide donne `null`.
 */
export function paysCanonique(v: string | null | undefined): string | null {
  const t = (v ?? "").trim();
  if (!t) return null;
  const k = cle(t);
  return PAYS.find((p) => cle(p) === k) ?? t;
}

/**
 * Les choix du menu. Avec la valeur déjà enregistrée : si la liste ne la connaît pas, elle est gardée EN TÊTE, pour
 * que le menu puisse l'afficher et que l'enregistrement suivant ne l'efface pas.
 */
export function optionsPays(courant?: string | null): { value: string; label: string }[] {
  const c = paysCanonique(courant);
  const liste = c && !PAYS.includes(c) ? [c, ...PAYS] : PAYS;
  return liste.map((p) => ({ value: p, label: p }));
}
