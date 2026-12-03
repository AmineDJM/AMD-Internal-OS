/**
 * L'EXÉCUTION D'UN MATÉRIEL PROMOTIONNEL DU CIRCUIT 2 — quand chaque chantier est-il clos ? (§118.152)
 *
 * « Le bon de commande est généré par la plateforme elle-même — un ou plusieurs, selon ce qui a
 * été validé. Il faut uploader la facture pour demander un paiement, c'est obligatoire : la ou
 * les factures, associées chacune à son bon de commande. Et une fois qu'il y a un paiement, la
 * demande de visa publicitaire — ou la déclaration à l'ANPP — part chez l'information
 * médicale, associée à chaque fois. »
 *
 * Les trois chantiers du circuit s'y lisent tels quels :
 *   • BONS DE COMMANDE — chaque devis dont une ligne est retenue a SON bon de commande, et il est
 *     SIGNÉ par les Finances : un BC validé mais pas signé ne part pas chez le fournisseur (§118.149) ;
 *   • FACTURES ET PAIEMENTS — chaque BC porte au moins une facture, et chaque facture est RÉGLÉE :
 *     un paiement passe par le centre de paiement, puis les Finances (§118.148) ;
 *   • VISA OU DÉCLARATION — chaque paiement demandé a sa demande à l'information médicale, et elle
 *     est VALIDÉE (`visaObtenu`, recette 03/12/2026).
 *
 * Chaque verdict dit TOUT ce qui manque, nommé : « en exécution » tout seul ne dit pas quoi relancer.
 *
 * Module PUR — le chargeur (`queries/promo-execution.ts`) passe des faits déjà lus.
 */

import { LIBELLE_ETAPE_BC, type EtapeBC } from "@/lib/bons-de-commande/regle";
import { DECIDEUR_INFO_MED_LABEL } from "@/lib/medical-info/decideur";
import { nomCourt } from "@/lib/medical-info/parcours";

/** La demande de visa publicitaire (ou de déclaration à l'ANPP) partie avec un paiement. */
export interface DemandeDeVisa {
  reference: string;
  nature: string;
  formalite?: string | null;
  /** La déclaration est-elle VALIDÉE (visa obtenu / dépôt fait) ? */
  validee?: boolean;
  /** Son état à l'information médicale (`MedicalInfoStatus`) — il dit chez qui elle attend. */
  statut?: string | null;
  /** Le pharmacien responsable qui l'instruit (son nom), s'il est assigné. */
  pharmacien?: string | null;
}

/**
 * LE VISA D'UN PAIEMENT EST-IL OBTENU ? — la règle UNIQUE de la clôture (recette 03/12/2026, défaut n° 25).
 *
 * « Visé » veut dire VALIDÉ par l'information médicale (audit 10/2026), pas « demandé ». La clôture automatique le
 * lisait ainsi ; le geste « Clore le dossier » (`completePromoTrack` → `verdictVisas`) et la fiche se contentaient de la
 * DEMANDE : MP-2026-013 a été clos à la main, ses deux visas encore chez le pharmacien. Le geste, la fiche et la clôture
 * automatique lisent désormais cette fonction (§118.5).
 */
export function visaObtenu(demande: Pick<DemandeDeVisa, "validee"> | null | undefined): boolean {
  return demande?.validee === true;
}

/**
 * CHEZ QUI ATTEND une demande pas encore validée : le Directeur des Opérations à la validation finale ; avant, le pharmacien
 * qui l'instruit, nommé comme l'écrit l'information médicale (« Alla A. »), à défaut le service.
 */
export function chezQuiLeVisa(demande: Pick<DemandeDeVisa, "statut" | "pharmacien">): string {
  if (demande.statut === "AWAITING_DIRECTION") return `le ${DECIDEUR_INFO_MED_LABEL}`;
  const nom = nomCourt(demande.pharmacien);
  return nom ? `${nom} (information médicale)` : "l'information médicale";
}

/**
 * LES FAITS DU VISA D'UNE FACTURE — adressé, VALIDÉ (`visaObtenu`), et sinon lequel attend, et chez qui : ce que lisent la
 * fiche (frise, « Clore le dossier », pastille) et la clôture automatique, construits ici pour qu'aucun ne les relise autrement.
 */
export function faitsDuVisa(demande: DemandeDeVisa | null | undefined): {
  demandeIM: boolean; visaObtenu: boolean; visaAttendu: { reference: string; chez: string } | null;
} {
  const obtenu = visaObtenu(demande);
  return {
    demandeIM: Boolean(demande),
    visaObtenu: obtenu,
    visaAttendu: demande && !obtenu ? { reference: demande.reference, chez: chezQuiLeVisa(demande) } : null,
  };
}

export interface FactureDuBC {
  id: string;
  reference: string | null;
  montant: number | null;
  /** Le règlement est-il fait (ordre payé) ? */
  reglee: boolean;
  /** Où en est son règlement, en français — « au centre de paiement », « non envoyée »… */
  etatReglement: string;
  /** Un paiement a-t-il été DEMANDÉ pour elle (ordre de dépense créé) ? */
  paiementDemande: boolean;
  /** Sa demande de visa publicitaire ou de déclaration à l'ANPP, si elle existe. */
  demandeInfoMedicale: DemandeDeVisa | null;
  /**
   * Les lignes de la facture DÉTAILLÉE qui attendent encore leur réception (§118.165) — le paiement
   * les attend. 0 (ou absent) pour une facture d'avant le détail ligne à ligne.
   */
  receptionAttendue?: number;
}

export interface BCDuDevis {
  quoteId: string;
  fournisseur: string;
  lignesRetenues: number;
  bc: { id: string; reference: string | null; etape: EtapeBC; montant: number | null } | null;
  factures: FactureDuBC[];
}

export type Verdict = { ok: true } | { ok: false; raison: string };

const nomBC = (d: BCDuDevis) => `${d.bc?.reference ? `BC ${d.bc.reference}` : "BC"} (${d.fournisseur})`;
const nomFacture = (f: FactureDuBC) => `facture ${f.reference?.trim() || "sans numéro"}`;

/** Les devis qui engagent quelque chose : ceux dont au moins une ligne est retenue. */
export function devisEngages(devis: readonly BCDuDevis[]): BCDuDevis[] {
  return devis.filter((d) => d.lignesRetenues > 0);
}

/** LE CHANTIER « BONS DE COMMANDE » : un BC par devis retenu, et chacun SIGNÉ. */
export function verdictBonsDeCommande(devis: readonly BCDuDevis[]): Verdict {
  const engages = devisEngages(devis);
  if (engages.length === 0) return { ok: false, raison: "Aucune ligne de devis n'est retenue : il n'y a rien à commander." };
  const aGenerer = engages.filter((d) => !d.bc).map((d) => d.fournisseur);
  const nonSignes = engages.filter((d) => d.bc && d.bc.etape !== "SIGNE").map((d) => `${nomBC(d)} — ${LIBELLE_ETAPE_BC[d.bc!.etape].toLowerCase()}`);
  const manques = [
    ...(aGenerer.length ? [`bon de commande à générer pour ${aGenerer.join(", ")}`] : []),
    ...(nonSignes.length ? [`pas encore signé par les Finances : ${nonSignes.join(" ; ")}`] : []),
  ];
  return manques.length ? { ok: false, raison: `Chantier « bons de commande » ouvert — ${manques.join(" ; ")}.` } : { ok: true };
}

/** LE CHANTIER « FACTURES ET PAIEMENTS » : au moins une facture par BC, et toutes réglées. */
export function verdictPaiements(devis: readonly BCDuDevis[]): Verdict {
  const avecBC = devisEngages(devis).filter((d) => d.bc);
  if (avecBC.length === 0) return { ok: false, raison: "Aucun bon de commande n'est encore généré : les factures viennent après." };
  const sansFacture = avecBC.filter((d) => d.factures.length === 0).map(nomBC);
  const nonReglees = avecBC.flatMap((d) => d.factures.filter((f) => !f.reglee).map((f) => {
    // LA RÉCEPTION D'ABORD (§118.165) : « non envoyée » seul laisserait croire qu'il suffit de
    // demander le paiement, alors que le geste attendu est de cocher ce qui est arrivé.
    const attente = !f.paiementDemande && (f.receptionAttendue ?? 0) > 0
      ? `, ${f.receptionAttendue} ligne${(f.receptionAttendue ?? 0) > 1 ? "s" : ""} à réceptionner`
      : "";
    return `${nomFacture(f)} (${d.fournisseur}) — ${f.etatReglement}${attente}`;
  }));
  const manques = [
    ...(sansFacture.length ? [`facture obligatoire attendue pour ${sansFacture.join(", ")}`] : []),
    ...(nonReglees.length ? [`pas encore réglé : ${nonReglees.join(" ; ")}`] : []),
  ];
  return manques.length ? { ok: false, raison: `Chantier « factures et paiements » ouvert — ${manques.join(" ; ")}.` } : { ok: true };
}

/**
 * LE CHANTIER « VISA OU DÉCLARATION » : chaque paiement demandé a sa demande à l'information médicale, et elle est VALIDÉE
 * (`visaObtenu`, recette 03/12/2026) — la demande qui attend encore est nommée, avec qui la tient.
 */
export function verdictVisas(devis: readonly BCDuDevis[]): Verdict {
  const payees = devisEngages(devis).flatMap((d) => d.factures.filter((f) => f.paiementDemande).map((f) => ({ d, f })));
  if (payees.length === 0) return { ok: false, raison: "Aucun paiement n'est encore demandé : la demande de visa (ou de déclaration) part avec chaque paiement." };
  const sans = payees.filter(({ f }) => !f.demandeInfoMedicale).map(({ d, f }) => `${nomFacture(f)} (${d.fournisseur})`);
  const attendus = payees.flatMap(({ d, f }) => (f.demandeInfoMedicale && !visaObtenu(f.demandeInfoMedicale)
    ? [`${f.demandeInfoMedicale.reference} (${nomFacture(f)}, ${d.fournisseur}) chez ${chezQuiLeVisa(f.demandeInfoMedicale)}`]
    : []));
  const manques = [
    ...(sans.length ? [`demande à adresser à l'information médicale pour : ${sans.join(", ")}`] : []),
    ...(attendus.length ? [`en attente de validation : ${attendus.join(" ; ")}`] : []),
  ];
  return manques.length ? { ok: false, raison: `Chantier « visa ou déclaration » ouvert — ${manques.join(" ; ")}.` } : { ok: true };
}
