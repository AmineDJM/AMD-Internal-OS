/**
 * LES DOSSIERS D'UNE BOÎTE IMAP — leur rôle, leur nom en français, leur ordre.
 *
 * Infomaniak (Dovecot) annonce les dossiers spéciaux par l'attribut SPECIAL-USE (`\Sent`, `\Drafts`…) ; une boîte
 * ancienne ne le fait pas toujours, d'où le repli sur le nom usuel. L'ordre est celui de toutes les messageries :
 * Réception, Envoyés, Brouillons, Archives, Indésirables, Corbeille, puis les dossiers personnels.
 *
 * Module PUR.
 */

export type RoleDossier = "inbox" | "sent" | "drafts" | "archive" | "junk" | "trash";

export interface DossierImap {
  path: string;
  name: string;
  /** Rôle SPECIAL-USE sans la barre oblique (`Sent`, `Drafts`…), vide sinon. */
  role: string;
  unseen: number;
  total: number;
}

export interface DossierAffiche extends DossierImap {
  roleConnu: RoleDossier | null;
  libelle: string;
}

export const LIBELLE_ROLE: Record<RoleDossier, string> = {
  inbox: "Réception",
  sent: "Envoyés",
  drafts: "Brouillons",
  archive: "Archives",
  junk: "Indésirables",
  trash: "Corbeille",
};

const ORDRE: RoleDossier[] = ["inbox", "sent", "drafts", "archive", "junk", "trash"];

const PAR_SPECIAL_USE: Record<string, RoleDossier> = {
  sent: "sent", drafts: "drafts", archive: "archive", junk: "junk", trash: "trash",
};

const PAR_NOM: [RegExp, RoleDossier][] = [
  [/^inbox$/i, "inbox"],
  [/^(sent|sent items|sent messages|envoy[ée]s?|[ée]l[ée]ments envoy[ée]s)$/i, "sent"],
  [/^(drafts?|brouillons?)$/i, "drafts"],
  [/^(archives?)$/i, "archive"],
  [/^(junk|spam|ind[ée]sirables?|courrier ind[ée]sirable)$/i, "junk"],
  [/^(trash|deleted|deleted items|deleted messages|corbeille)$/i, "trash"],
];

/** Le rôle d'un dossier : SPECIAL-USE d'abord, `INBOX` toujours, puis le nom usuel. */
export function roleDuDossier(d: Pick<DossierImap, "path" | "name" | "role">): RoleDossier | null {
  if (d.path.toUpperCase() === "INBOX") return "inbox";
  const su = PAR_SPECIAL_USE[(d.role || "").toLowerCase()];
  if (su) return su;
  for (const [re, role] of PAR_NOM) if (re.test(d.name.trim())) return role;
  return null;
}

/** Les dossiers prêts à afficher : un rôle connu n'apparaît qu'une fois (le premier trouvé), le reste par nom. */
export function dossiersAffiches(liste: readonly DossierImap[]): DossierAffiche[] {
  const vus = new Set<RoleDossier>();
  const out: DossierAffiche[] = liste.map((d) => {
    let roleConnu = roleDuDossier(d);
    if (roleConnu && vus.has(roleConnu)) roleConnu = null;
    if (roleConnu) vus.add(roleConnu);
    return { ...d, roleConnu, libelle: roleConnu ? LIBELLE_ROLE[roleConnu] : d.name };
  });
  const collator = new Intl.Collator("fr", { numeric: true, sensitivity: "base" });
  const rang = (d: DossierAffiche) => (d.roleConnu ? ORDRE.indexOf(d.roleConnu) : ORDRE.length);
  return out.sort((a, b) => rang(a) - rang(b) || collator.compare(a.libelle, b.libelle));
}

/** Le compteur à côté d'un dossier : les non-lus, sauf Brouillons (le total). Rien pour Envoyés et Corbeille. */
export function badgeDossier(d: Pick<DossierAffiche, "roleConnu" | "unseen" | "total">): number {
  if (d.roleConnu === "drafts") return d.total;
  if (d.roleConnu === "sent" || d.roleConnu === "trash") return 0;
  return d.unseen;
}
