"use client";

import * as React from "react";
import { ExternalLink, Loader2, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Retour } from "@/components/ui/retour";
import { Sheet } from "@/components/ui/sheet";
import { useKeyedAction } from "@/components/shared/use-action";
import { cn, formatCurrency } from "@/lib/utils";
import {
  LIBELLE_ETAT_CASE,
  LIBELLE_ETAT_PIECE,
  LIBELLE_TYPE_PIECE,
  PIECES_DE_LA_COLONNE,
  repasAffiches,
  type CaseVue,
  type DefinitionColonne,
  type LigneVue,
  type TableauPec,
} from "../../../domaine/prise-en-charge/tableau";
import { ACTEURS_SANS_NOM, etapeSuivanteDeLaCase } from "../../../domaine/prise-en-charge/prochaine-etape";
import { cocherCasePec, modifierCasePec, retirerCasePec } from "../../../actions-prise-en-charge-tableau";
import { BoutonAchatBc, type AchatOuvert } from "../achat-en-panneau";
import { PastilleEtat, PucesRepas } from "./cellule";
import { FormulaireCase } from "./formulaire-case";
import { PiecesDuProfessionnel } from "./pieces-professionnel";
import { ProchaineEtape } from "./prochaine-etape";
import { friseDeLaCase, PAIEMENT, sansMontants, STYLE_ETAT } from "./regles";

/**
 * LA FENÊTRE D'UNE CELLULE — ce qu'on sait de la case (sa frise, ses détails, son montant, son BC, ses pièces), et les
 * gestes que le serveur permet : la compléter (`modifierCasePec`), la retirer (`retirerCasePec`, après confirmation) ;
 * vide, la même fenêtre la coche (`cocherCasePec`, la ligne du groupe créée au besoin). Activités et Autres postes
 * listent leurs cases et en ajoutent une. En regard sans montants : ni montant, ni fournisseur, ni pièce.
 * FENÊTRES COMPLÈTES (07/12/2026) : le formulaire porte TOUT ce que la nature demande (`formulaire-case.tsx`), et la fenêtre
 * du billet et du visa montre les pièces du professionnel (passeport, lettre d'invitation), jointes tout de suite — en lecture
 * comme en saisie. Sur un téléphone, les champs vont sur une colonne ; le pied (Annuler, Enregistrer) reste visible.
 * TOUT LE MONDE CRÉE (08/12/2026) : la Direction Marketing « coche la case » (validée d'office) ; les autres la « demandent »
 * (à valider) — la fenêtre d'une case « À valider » dit qui l'a demandée.
 * LA PROCHAINE ÉTAPE (13/12/2026) : sous la frise, qui agit — nommé, « À vous » quand c'est la personne qui regarde — et quoi
 * faire, jusqu'à la facture finale et au paiement (`prochaine-etape.ts`) ; l'achat du BC s'ouvre d'ici, en panneau, pour qui
 * achète ; l'écran du service (centre, Finances) au bout d'un lien, pour qui peut l'ouvrir.
 */

const fd = (o: Record<string, string>, base = new FormData()) => { for (const [k, v] of Object.entries(o)) base.set(k, v); return base; };

function Ligne({ libelle, children }: { libelle: string; children: React.ReactNode }) {
  return (
    <>
      <dt className="text-muted-foreground">{libelle}</dt>
      <dd className="min-w-0 font-medium [overflow-wrap:anywhere]">{children}</dd>
    </>
  );
}

function VueDeLaCase({ t, c, ligne, colonne, hotel, achats, onAcheter }: {
  t: TableauPec; c: CaseVue; ligne: LigneVue; colonne: DefinitionColonne; hotel: CaseVue | null; achats: readonly AchatOuvert[];
  onAcheter?: (bcId: string) => void;
}) {
  const montants = !sansMontants(t);
  // DÉFENSIF : en regard sans montants, aucun détail chiffré ne passe, même si la donnée en portait un.
  const details = montants ? c.details : c.details.filter((d) => !/DZD/.test(d.valeur));
  const bc = c.bc ? t.bcs.find((b) => b.id === c.bc!.id) ?? null : null;
  const pieces = montants ? t.pieces.filter((p) => c.piecesIds.includes(p.id)) : [];
  const etape = etapeSuivanteDeLaCase(c, { ligne, pieces, acteurs: t.acteurs ?? ACTEURS_SANS_NOM, montants, prevalidee: t.prevalidee ?? true });
  // L'achat du BC de la case, quand la personne qui regarde l'achète (la fiche ne l'a lu que pour elle).
  const achat = c.bc && etape && (etape.geste === "ACHETER" || etape.geste === "FINIR_ACHATS" || etape.geste === "PAYER_BC")
    ? achats.find((a) => a.vue.bcId === c.bc!.id) ?? null : null;
  return (
    <div className="space-y-4 text-sm">
      <ol className="flex flex-wrap gap-1" aria-label="Où en est la case">
        {friseDeLaCase(c.etat, c.voie).map((e) => (
          <li key={e.etat} aria-current={e.ou === "en_cours" ? "step" : undefined}
            className={cn("rounded-full px-2 py-0.5 text-[11px]",
              e.ou === "en_cours" ? cn("font-semibold", STYLE_ETAT[e.etat]) : e.ou === "fait" ? "bg-success/10 text-success" : "bg-secondary text-muted-foreground")}>
            {LIBELLE_ETAT_CASE[e.etat]}
          </li>
        ))}
      </ol>
      {etape && <ProchaineEtape t={t} etape={etape}>{achat && <BoutonAchatBc achat={achat} variant="primary" onOuvrir={onAcheter ? () => onAcheter(achat.vue.bcId) : undefined} />}</ProchaineEtape>}
      {colonne.cle === "REPAS" && <PucesRepas repas={repasAffiches(c.repas, hotel?.repasCompris ?? [])} />}
      <dl className="grid grid-cols-1 gap-x-4 gap-y-1.5 sm:grid-cols-[10rem_1fr]">
        {colonne.plusieursParPersonne && c.libelle && <Ligne libelle="Libellé">{c.libelle}</Ligne>}
        {details.map((d, i) => <Ligne key={`${d.libelle}-${i}`} libelle={d.libelle}>{d.valeur}</Ligne>)}
        {montants && c.montantDzd !== null && <Ligne libelle="Montant">{formatCurrency(c.montantDzd)}</Ligne>}
        {montants && c.fournisseur && <Ligne libelle="Fournisseur">{c.fournisseur}</Ligne>}
        {montants && <Ligne libelle="Paiement">{PAIEMENT[c.voie]}</Ligne>}
        {c.etat === "A_VALIDER" && c.cocheePar && <Ligne libelle="Demandée par">{c.cocheePar}</Ligne>}
        {c.bc && (
          <Ligne libelle="Bon de commande">
            BC n°{c.bc.numero}
            {montants && bc && <span className="font-normal text-muted-foreground"> · {bc.fournisseur} · {bc.etat}</span>}
            {montants && bc?.pdfUrl && (
              <a href={bc.pdfUrl} target="_blank" rel="noreferrer" className="ml-2 inline-flex items-center gap-1 text-primary hover:underline">
                PDF <ExternalLink className="h-3 w-3" aria-hidden />
              </a>
            )}
          </Ligne>
        )}
      </dl>
      {pieces.length > 0 && (
        <div>
          <p className="mb-1 text-xs text-muted-foreground">Pièces de cette case</p>
          <ul className="space-y-1">
            {pieces.map((p) => (
              <li key={p.id} className="flex flex-wrap items-center gap-x-2 rounded-lg border border-border px-2.5 py-1.5 text-xs">
                <span className="font-semibold">{LIBELLE_TYPE_PIECE[p.type]}{p.reference ? ` ${p.reference}` : ""}</span>
                <span className="text-muted-foreground">{p.fournisseur} · {LIBELLE_ETAT_PIECE[p.etat]}{p.montantDzd !== null ? ` · ${formatCurrency(p.montantDzd)}` : ""}</span>
                {p.fichier && (
                  <a href={p.fichier.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-primary hover:underline">
                    Ouvrir <ExternalLink className="h-3 w-3" aria-hidden />
                  </a>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
      {!montants && (
        <p className="rounded-lg bg-secondary px-3 py-2 text-xs text-muted-foreground">
          Vous suivez l&apos;état de la case ; la Direction Marketing décide des montants.
        </p>
      )}
    </div>
  );
}

export function FenetreCase({ t, ligne, colonne, cases, caseInitiale, hotel, achats = [], onAcheter, onFermer }: {
  t: TableauPec;
  ligne: LigneVue;
  colonne: DefinitionColonne;
  /** Les cases de la cellule (plusieurs pour Activités et Autres postes). */
  cases: CaseVue[];
  /** La case ouverte ; null : une case nouvelle. */
  caseInitiale: string | null;
  hotel: CaseVue | null;
  /** Les achats de BC que la personne qui regarde fait depuis la fiche (`pageAchat`) — vide pour les autres. */
  achats?: readonly AchatOuvert[];
  /** Ouvrir l'achat d'un BC : le tableau referme la fenêtre et ouvre le panneau (jamais une feuille dans une feuille). */
  onAcheter?: (bcId: string) => void;
  onFermer: () => void;
}) {
  const { busy, error, setError, run } = useKeyedAction();
  const [choix, setChoix] = React.useState<string | null>(caseInitiale);
  const [edition, setEdition] = React.useState(caseInitiale === null);
  const formId = React.useId();
  const courante = choix ? cases.find((c) => c.id === choix) ?? null : null;

  // Après un geste, le tableau revient du serveur : une case retirée laisse place à la suivante (ou à rien).
  React.useEffect(() => {
    if (choix === null || courante) return;
    if (cases.length > 0) { setChoix(cases[0].id); setEdition(false); }
    else if (ligne.peut.cocher) { setChoix(null); setEdition(true); }
    else onFermer();
  }, [choix, courante, cases, ligne.peut.cocher, onFermer]);

  const delegue = sansMontants(t);
  // « Tout le monde crée, la Direction Marketing pré-valide » (08/12/2026) : ce qu'elle coche naît validé ; les autres demandent.
  const dirige = t.regard === "DIRECTION";
  const enAttente = !ligne.estGroupe && ligne.statut === "PROPOSED";
  const piecesDeLaColonne = PIECES_DE_LA_COLONNE[colonne.cle] ?? [];
  const repasAffiche = repasAffiches(courante?.repas ?? null, hotel?.repasCompris ?? []);
  const nom = `${colonne.libelle} — ${ligne.nom}`;
  const ajouter = colonne.cle === "ACTIVITES" ? "Ajouter une activité" : "Ajouter un poste";

  const envoyer = (form: FormData) => {
    if (courante) {
      void run("enregistrer", () => modifierCasePec(undefined, fd({ id: courante.id }, form)), { succes: "Case enregistrée." })
        .then((ok) => { if (ok) setEdition(false); });
      return;
    }
    void run("cocher", () => cocherCasePec(undefined, fd({
      entityType: t.entite.type, entityId: t.entite.id, beneficiaireId: ligne.beneficiaireId, colonne: colonne.cle,
    }, form)), {
      succes: !dirige ? "Case demandée : la Direction Marketing la valide."
        : enAttente ? "Case cochée et validée : elle attend l'acceptation du professionnel." : "Case cochée et validée.",
    })
      .then((ok) => { if (ok) onFermer(); });
  };
  const retirer = (c: CaseVue) => run("retirer", () => retirerCasePec(undefined, fd({ id: c.id })), {
    confirmer: { titre: `Retirer la case « ${colonne.libelle} » de ${ligne.nom} ?`, message: "Elle quitte le tableau ; on peut la cocher de nouveau.", confirmer: "Retirer" },
    succes: "Case retirée.",
  });
  const annulerEdition = () => {
    setError(null);
    if (courante) setEdition(false);
    else if (cases.length > 0) { setChoix(cases[0].id); setEdition(false); }
    else onFermer();
  };

  const pied = edition ? (
    <div className="flex flex-wrap justify-end gap-2">
      <Button type="button" variant="outline" size="sm" onClick={annulerEdition}>Annuler</Button>
      <Button type="submit" form={formId} size="sm" disabled={busy !== null}>
        {(busy === "enregistrer" || busy === "cocher") && <Loader2 className="h-4 w-4 animate-spin" />}
        {courante ? "Enregistrer" : dirige ? "Cocher la case" : "Demander"}
      </Button>
    </div>
  ) : (
    <div className="flex flex-wrap justify-end gap-2">
      {courante?.peut.retirer && (
        <Button type="button" variant="ghost" size="sm" className="mr-auto text-destructive" disabled={busy !== null} onClick={() => void retirer(courante)}>
          {busy === "retirer" && <Loader2 className="h-4 w-4 animate-spin" />} Retirer
        </Button>
      )}
      <Button type="button" variant="outline" size="sm" onClick={onFermer}>Fermer</Button>
      {courante?.peut.modifier && <Button type="button" size="sm" onClick={() => setEdition(true)}>Modifier</Button>}
    </div>
  );

  return (
    <Sheet open onClose={onFermer} title={nom} description={courante ? LIBELLE_ETAT_CASE[courante.etat] : "Nouvelle case"} width="lg" footer={pied}>
      <div className="space-y-4">
        <p className="text-xs text-muted-foreground">{colonne.aide}</p>

        {colonne.plusieursParPersonne && cases.length > 0 && (
          <div className="space-y-2">
            <ul className="space-y-1">
              {cases.map((c) => (
                <li key={c.id}>
                  <button type="button" aria-pressed={choix === c.id} onClick={() => { setChoix(c.id); setEdition(false); setError(null); }}
                    className={cn("flex w-full flex-wrap items-center gap-2 rounded-lg border px-2.5 py-1.5 text-left text-sm",
                      choix === c.id ? "border-primary bg-primary/5" : "border-border hover:bg-secondary")}>
                    <span className="min-w-0 flex-1 font-medium [overflow-wrap:anywhere]">{c.libelle || colonne.court}</span>
                    <PastilleEtat etat={c.etat} />
                    {!delegue && c.montantDzd !== null && <span className="text-xs tabular-nums text-muted-foreground">{formatCurrency(c.montantDzd)}</span>}
                  </button>
                </li>
              ))}
            </ul>
            {ligne.peut.cocher && (choix !== null || !edition) && (
              <Button type="button" variant="outline" size="sm" onClick={() => { setChoix(null); setEdition(true); setError(null); }}>
                <Plus className="h-4 w-4" /> {ajouter}
              </Button>
            )}
          </div>
        )}

        {courante && !edition && <VueDeLaCase t={t} c={courante} ligne={ligne} colonne={colonne} hotel={hotel} achats={achats} onAcheter={onAcheter} />}

        {edition && (
          <>
            {!courante && (
              <p className="rounded-lg bg-secondary px-3 py-2 text-xs text-muted-foreground">
                {dirige
                  ? `Cochée par la Direction Marketing, la case est validée d'office : elle part au chiffrage${enAttente ? " dès que le professionnel est accepté" : ""}.`
                  : delegue
                    ? "Votre demande part à la Direction Marketing ; vous ne voyez pas les montants."
                    : "Votre demande part à la Direction Marketing : elle la valide (avec les autres cases cochées) avant le chiffrage."}
              </p>
            )}
            <FormulaireCase
              key={courante?.id ?? "nouvelle"}
              id={formId} colonne={colonne} champs={courante?.champs ?? null}
              repasCompris={courante?.repasCompris ?? []} repas={repasAffiche} internationale={t.internationale}
              onEnvoyer={envoyer}
            />
          </>
        )}

        {piecesDeLaColonne.length > 0 && <PiecesDuProfessionnel ligne={ligne} cles={piecesDeLaColonne} />}

        <Retour ton="erreur" onFermer={() => setError(null)}>{error}</Retour>
      </div>
    </Sheet>
  );
}
