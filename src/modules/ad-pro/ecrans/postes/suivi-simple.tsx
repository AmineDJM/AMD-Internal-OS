"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Check, Clock, Loader2, Pencil, RotateCcw, Send } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DocumentUpload } from "@/components/documents/document-upload";
import { cn } from "@/lib/utils";
import { envoyerFiche, envoyerFichesPretes } from "@/lib/actions/reservation-fiche-actions";
import { creationAValider, libelleNature, type AdProParent } from "../../domaine/postes";
import { etapesDuPoste, faitsDuPoste } from "../../domaine/poste-etapes";
import { etapeAgence, friseAgence, LIBELLE_ETAPE_AGENCE } from "../../domaine/parcours-agence";
import { envoiALAssistante, envoiParFiches, fichesDeLEnvoi, PHRASE_ENVOI, PHRASE_SANS_FICHE } from "../../domaine/envoi-assistante";
import { nomComplet } from "../../domaine/voyageurs";
import { demanderPieceSecretariat, submitAdProItem } from "../../actions-postes";
import { demanderProspection } from "../../actions-postes-agence";
import { modifierHebergement, modifierVoyageur } from "../../actions-postes-voyageurs";
import { faitsAgenceDuPoste } from "./resume-poste";
import type { ItemRow } from "../items-panel";
import { FormulaireVoyageur } from "../voyageurs-bloc";
import { FormulaireHebergement } from "../hebergements-bloc";
import { DiscussionDuPoste } from "./discussion-poste";

/**
 * LE SUIVI SANS LES DÉTAILS (Direction, 15/11/2026) — ce que le délégué qui a signalé l'événement voit de ses postes : où en
 * est chacun, et l'étape en cours. Ni montants, ni devis, ni agences, ni pièces : il suit, il ne décide de rien. Il ÉCRIT,
 * en revanche, dans la discussion de chaque poste (Direction, 23/11/2026) — c'est là qu'il répond aux questions.
 *
 * IL AJOUTE SES POSTES ET LES ENVOIE À L'ASSISTANTE (Direction, 06/12/2026, redit le 07/12) : un poste qu'il ajoute attend la
 * validation de sa création par la Direction Marketing ; validé, il l'envoie à l'assistante (prospection d'agences, fiches de
 * voyage prêtes, ou demande de devis), qui commence à travailler dessus (`envoiALAssistante`). Toujours sans montant.
 */
export function SuiviSimple({ items, moiId, chemin, parent, canEdit = false, assistantes = [] }: {
  items: ItemRow[]; moiId?: string; chemin: string; parent?: AdProParent;
  /** Il décrit les postes de cette demande (la sienne) : il voit où en est leur envoi à l'assistante, et le fait. */
  canEdit?: boolean;
  /** Les assistantes de direction actives — celle qui prospecte, choisie s'il y en a plusieurs. */
  assistantes?: { id: string; name: string }[];
}) {
  if (items.length === 0) {
    return (
      <p className="text-sm text-muted-foreground">
        {canEdit
          ? "Aucun poste pour l'instant. Ajoutez-en un : la Direction Marketing valide sa création, puis vous l'envoyez à l'assistante."
          : "Les postes seront publiés par la Direction Marketing."}
      </p>
    );
  }
  return (
    <ul className="space-y-2">
      {items.map((it) => {
        const agence = faitsAgenceDuPoste(it);
        const etapes = agence
          ? friseAgence(agence).map((e) => ({ cle: e.cle, libelle: e.libelle, etat: e.etat }))
          : etapesDuPoste(faitsDuPoste(it)).map((e) => ({ cle: e.cle, libelle: e.libelle, etat: e.etat }));
        // LA CRÉATION ATTEND LA DIRECTION MARKETING (07/12/2026) : « En ce moment » le dit, au lieu de l'étape qui suivra.
        const enCours = creationAValider(it) ? "Validation de la création — chez la Direction Marketing"
          : agence ? LIBELLE_ETAPE_AGENCE[etapeAgence(agence)]
            : etapes.find((e) => e.etat === "EN_COURS")?.libelle ?? (etapes.every((e) => e.etat === "FAIT") ? "Terminé" : "À venir");
        return (
          <li key={it.id} className="space-y-1.5 rounded-xl border border-border bg-card p-3">
            <p className="font-medium">{it.label} <span className="text-xs font-normal text-muted-foreground">· {libelleNature(it.kind, parent, it.label)}</span></p>
            <ol className="flex flex-wrap gap-1.5" aria-label="Étapes">
              {etapes.map((e) => (
                <li key={e.cle} className={cn("inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px]",
                  e.etat === "FAIT" && "bg-success/10 text-success", e.etat === "EN_COURS" && "bg-primary text-primary-foreground",
                  e.etat === "REFUSE" && "bg-destructive/10 text-destructive", e.etat === "A_VENIR" && "bg-secondary text-muted-foreground")}>
                  {e.etat === "FAIT" && <Check className="h-3 w-3" />}{e.libelle}
                </li>
              ))}
            </ol>
            <p className="flex items-center gap-1.5 text-xs text-muted-foreground"><Clock className="h-3.5 w-3.5" /> En ce moment : {enCours}</p>
            {canEdit && <EnvoiDuPoste item={it} assistantes={assistantes} />}
            <div className="border-t border-border/70"><DiscussionDuPoste item={it} moiId={moiId} chemin={chemin} /></div>
          </li>
        );
      })}
    </ul>
  );
}

const fdDe = (o: Record<string, string>) => { const f = new FormData(); for (const [k, v] of Object.entries(o)) f.set(k, v); return f; };

/** L'envoi d'une fiche tel que le poste le porte (`EnvoiVue`). */
type EnvoiDeFiche = NonNullable<ItemRow["envois"]>[string];
/** Une fiche du poste (billet ou hôtel) telle que le délégué la suit : la personne, et son envoi. */
interface FicheSuivie { id: string; source: "VOYAGEUR" | "HEBERGEMENT"; nom: string; envoi: EnvoiDeFiche | undefined }

/** L'envoi d'un poste à l'assistante, depuis le suivi simple — la phrase de son état, et le geste quand il est à faire. */
function EnvoiDuPoste({ item, assistantes }: { item: ItemRow; assistantes: { id: string; name: string }[] }) {
  const router = useRouter();
  const [enCours, demarrer] = React.useTransition();
  const [ouvert, setOuvert] = React.useState(false);
  const [cahier, setCahier] = React.useState(item.agence?.cahierDesCharges ?? "");
  const [note, setNote] = React.useState("");
  const [assistanteId, setAssistanteId] = React.useState(assistantes.length === 1 ? assistantes[0]!.id : "");
  const [retour, setRetour] = React.useState<{ ok: boolean; texte: string } | null>(null);
  // LES FICHES (billetterie, hôtellerie — 07/12/2026) : une par personne ; ce qui part, ce qui manque.
  const fiches: FicheSuivie[] = envoiParFiches(item.kind) ? [
    ...item.voyageurs.map((v) => ({ id: v.id, source: "VOYAGEUR" as const, nom: nomComplet(v), envoi: item.envois?.[v.id] })),
    ...item.hebergements.map((h) => ({ id: h.id, source: "HEBERGEMENT" as const, nom: nomComplet(h), envoi: item.envois?.[h.id] })),
  ] : [];
  const resume = fichesDeLEnvoi(fiches.map((f) => ({
    nom: f.nom, etat: f.envoi?.etat ?? null, manques: f.envoi?.manques ?? [], motif: f.envoi?.etat === "MANQUE_SIGNALE" ? f.envoi.sousEtat : null,
  })));
  const envoi = envoiALAssistante({
    kind: item.kind, status: item.status, voie: item.voie, creationValideeLe: item.creationValideeLe ?? null,
    prospectionDemandee: Boolean(item.agence?.faits.prospectionDemandee),
    demandesOuvertes: item.demandes.filter((d) => d.status !== "DONE" && d.status !== "CANCELLED").map((d) => d.nature),
    fiches: envoiParFiches(item.kind) ? resume : undefined,
  });
  if (envoi.etat === "SANS_OBJET") return null;
  const phrase = retour ? (
    <p className={cn("text-xs", retour.ok ? "text-success" : "text-destructive")}>{retour.texte}</p>
  ) : null;
  const aCompleter = fiches.filter((f) => !f.envoi || f.envoi.manques.length > 0 || f.envoi.etat === "BROUILLON" || f.envoi.etat === "MANQUE_SIGNALE");
  const finir = (r: { ok: boolean; message?: string; error?: string }, okTexte: string) => {
    setRetour(r.ok ? { ok: true, texte: r.message ?? okTexte } : { ok: false, texte: r.error ?? "L'envoi n'a pas abouti." });
    if (r.ok) { setOuvert(false); router.refresh(); }
  };
  const listeFiches = aCompleter.length > 0 && (
    <FichesACompleter fiches={aCompleter} item={item} enCours={enCours} demarrer={demarrer} finir={finir} />
  );
  if (envoi.etat !== "A_ENVOYER") {
    return (
      <div className="space-y-1">
        <p className="text-xs text-muted-foreground">{envoi.etat === "A_COMPLETER" && resume.total === 0 ? PHRASE_SANS_FICHE : PHRASE_ENVOI[envoi.etat]}</p>
        {envoi.etat !== "A_VALIDER" && listeFiches}
        {phrase}
      </div>
    );
  }
  // LES FICHES PRÊTES PARTENT COMME « Envoyer les fiches prêtes » (la même action) ; un brouillon est soumis avec elles — la
  // Direction Marketing l'accordera sur le devis de l'agence, sans « Soumettre » à faire par personne (07/12/2026).
  if (envoi.geste === "FICHES") {
    const envoyerLesFiches = () => demarrer(async () => {
      const r = await envoyerFichesPretes(fdDe({ itemId: item.id }));
      if (r.ok && (item.status === "DRAFT" || item.status === "REVISION")) {
        const s = await submitAdProItem(undefined, fdDe({ id: item.id }));
        if (!s.ok) return finir({ ok: true, message: `${r.message ?? "Fiches envoyées."} Le poste n'a pas pu être soumis : ${s.error ?? "refusé"}.` }, "");
      }
      finir(r, "Fiches envoyées à l'assistante.");
    });
    return (
      <div className="space-y-2 rounded-lg bg-muted/40 p-2">
        <p className="text-xs text-muted-foreground">{PHRASE_ENVOI.A_ENVOYER}</p>
        <Button size="sm" className="h-10 w-full sm:h-8 sm:w-auto" onClick={() => { setRetour(null); envoyerLesFiches(); }} disabled={enCours}>
          {enCours ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />} Envoyer à l&apos;assistante ({resume.pretes} fiche{resume.pretes > 1 ? "s" : ""} prête{resume.pretes > 1 ? "s" : ""})
        </Button>
        {listeFiches}
        {phrase}
      </div>
    );
  }
  const prospection = envoi.geste === "PROSPECTION";
  const envoyer = () => demarrer(async () => {
    const fd = new FormData();
    fd.set("id", item.id);
    let r;
    if (prospection) {
      fd.set("assistanteId", assistanteId);
      fd.set("cahierDesCharges", cahier.trim());
      r = await demanderProspection(fd);
    } else {
      fd.set("nature", "DEVIS");
      if (note.trim()) fd.set("note", note.trim());
      r = await demanderPieceSecretariat(undefined, fd);
    }
    finir(r, "Envoyé à l'assistante.");
  });
  const champ = "w-full rounded-lg border border-border bg-background px-2.5 py-2 text-base outline-none focus:border-primary/60 sm:text-sm";
  return (
    <div className="space-y-2 rounded-lg bg-muted/40 p-2">
      <p className="text-xs text-muted-foreground">{PHRASE_ENVOI.A_ENVOYER}</p>
      {!ouvert ? (
        <Button size="sm" className="h-10 w-full sm:h-8 sm:w-auto" onClick={() => { setRetour(null); setOuvert(true); }}>
          <Send className="h-4 w-4" /> Envoyer à l&apos;assistante
        </Button>
      ) : (
        <div className="space-y-2">
          {prospection ? (
            <>
              <label className="block space-y-1 text-xs">
                <span className="font-medium">Ce qu&apos;il faut commander</span>
                <textarea rows={3} value={cahier} onChange={(e) => setCahier(e.target.value)} placeholder="Quantités, délais, lieu…" className={champ} />
              </label>
              {assistantes.length > 1 && (
                <label className="block space-y-1 text-xs">
                  <span className="font-medium">Assistante de direction</span>
                  <select value={assistanteId} onChange={(e) => setAssistanteId(e.target.value)} className={champ}>
                    <option value="">Choisir…</option>
                    {assistantes.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
                  </select>
                </label>
              )}
            </>
          ) : (
            <label className="block space-y-1 text-xs">
              <span className="font-medium">Message pour l&apos;assistante <span className="font-normal text-muted-foreground">(facultatif)</span></span>
              <textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Ce qu'il faut demander, pour quand…" className={champ} />
            </label>
          )}
          <div className="flex flex-col gap-2 sm:flex-row">
            <Button size="sm" onClick={envoyer} disabled={enCours || (prospection && (!cahier.trim() || !assistanteId))}>
              {enCours ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />} Envoyer
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setOuvert(false)} disabled={enCours}>Annuler</Button>
          </div>
        </div>
      )}
      {phrase}
    </div>
  );
}

/**
 * LES FICHES PAS ENCORE PRÊTES (07/12/2026) — laquelle, et ce qui manque ; le délégué la complète ici (ses propres fiches, sans
 * montant ni devis) — ou la Direction Marketing depuis le poste. Une fiche que l'assistante lui a renvoyée (« il manque… ») se
 * renvoie, une fois complétée.
 */
function FichesACompleter({ fiches, item, enCours, demarrer, finir }: {
  fiches: FicheSuivie[]; item: ItemRow; enCours: boolean; demarrer: React.TransitionStartFunction;
  finir: (r: { ok: boolean; message?: string; error?: string }, okTexte: string) => void;
}) {
  const [edition, setEdition] = React.useState<string | null>(null);
  const enregistrer = (f: FicheSuivie) => (fd: FormData) => demarrer(async () => {
    fd.set("id", f.id);
    const r = f.source === "VOYAGEUR" ? await modifierVoyageur(undefined, fd) : await modifierHebergement(undefined, fd);
    if (r.ok) setEdition(null);
    finir(r, "Fiche complétée.");
  });
  return (
    <ul className="space-y-1.5 text-xs" aria-label="Fiches à compléter">
      {fiches.map((f) => {
        const e = f.envoi;
        const manque = e?.etat === "MANQUE_SIGNALE" ? `l'assistante signale un manque${e.sousEtat ? ` — ${e.sousEtat}` : ""}` : e?.manques.length ? `il manque : ${e.manques.join(", ")}` : "à vérifier";
        const voyageur = f.source === "VOYAGEUR" ? item.voyageurs.find((v) => v.id === f.id) : undefined;
        const hebergement = f.source === "HEBERGEMENT" ? item.hebergements.find((h) => h.id === f.id) : undefined;
        return (
          <li key={f.id} className="space-y-1.5 rounded-md border border-warning/30 bg-warning/5 px-2 py-1.5">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <span className="min-w-0 [overflow-wrap:anywhere]"><span className="font-medium">Pas encore prête : {f.nom}</span> — {manque}.</span>
              <span className="ml-auto inline-flex gap-1">
                {e && e.etat === "MANQUE_SIGNALE" && e.manques.length === 0 && (
                  <Button size="sm" variant="outline" disabled={enCours}
                    onClick={() => demarrer(async () => finir(await envoyerFiche(fdDe({ source: e.source, id: e.ficheId })), "Fiche renvoyée à l'assistante."))}>
                    <RotateCcw className="h-3.5 w-3.5" /> Renvoyer
                  </Button>
                )}
                <Button size="sm" variant="outline" disabled={enCours} onClick={() => setEdition((x) => (x === f.id ? null : f.id))} aria-expanded={edition === f.id}>
                  <Pencil className="h-3.5 w-3.5" /> Compléter
                </Button>
              </span>
            </div>
            {edition === f.id && voyageur && (
              <div className="space-y-2 rounded-lg border border-border bg-background p-2">
                <FormulaireVoyageur suggestions={item.nomsSuggeres} defaut={voyageur} busy={enCours} libelle="Enregistrer" onSubmit={enregistrer(f)} onCancel={() => setEdition(null)} />
                {e?.manques.includes("passeport") && (
                  <DocumentUpload entityType="AD_PRO_ITEM" entityId={item.id} categories={["ID_DOCUMENT"]} stepKey={f.id} compact libelleEnvoi="Joindre le passeport" />
                )}
              </div>
            )}
            {edition === f.id && hebergement && (
              <div className="rounded-lg border border-border bg-background p-2">
                <FormulaireHebergement suggestions={item.nomsSuggeres} defaut={hebergement} busy={enCours} libelle="Enregistrer" onSubmit={enregistrer(f)} onCancel={() => setEdition(null)} />
              </div>
            )}
          </li>
        );
      })}
    </ul>
  );
}
