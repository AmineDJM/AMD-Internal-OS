"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Check, Clock, Loader2, MoreHorizontal, Send, Upload, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { BoutonDecisif } from "@/components/ui/bouton-decisif";
import { useRafraichir } from "@/components/shared/use-rafraichir";
import { actionFailureMessage } from "@/lib/action-outcome";
import { MeetingControls } from "@/modules/rh/ecrans/hr-meeting-controls";
import { ExpenseClaimHrPanel } from "@/components/hr/expense-claim-hr-panel";
import { cn, formatDate, formatDateTime, formatMonth } from "@/lib/utils";
import { CATEGORIE_DU_DEPOT, type HrNature } from "@/modules/rh/partage";
import {
  ackExpenseOriginals, addHrRequestComment, decideExpenseReport, decideHrLeave, deleteHrRequest, processHrRequest,
} from "@/modules/rh/actions-documents";
import type { HrQueueItem } from "@/modules/rh/api";
import { OrdreMissionForm } from "../[id]/ordre-mission-form";
import { AttestationTravailForm } from "../[id]/attestation-travail-form";
import { DocumentCongeForm } from "../[id]/document-conge-form";
import { ConvocationForm } from "../[id]/convocation-form";
import { sansBloquer } from "@/lib/journal";

/**
 * LE TRAITEMENT D'UNE DEMANDE RH — les gestes des RH, sortis de la file (20/12/2026) pour vivre sur LA FICHE DE LA DEMANDE
 * (`/rh/demandes/<id>`). La file est redevenue une liste ; ce fichier porte ce que la ligne dépliait hier : les trois
 * étapes, le générateur (ordre de mission, attestation de travail), le dépôt du document qui rend la demande « prête »,
 * la décision d'une note de frais ou d'un congé, l'entrevue, « Refuser… » avec un motif, le fil, et « ⋯ » (note RH,
 * suppression). Mêmes actions serveur que la fiche du salarié : seul l'écran change.
 *
 * L'appelant ne monte ces gestes QUE pour qui a « Modifier » sur les demandes RH : une personne en lecture seule voit
 * la demande, pas des boutons qui lui répondraient « Non autorisé ».
 */

export const STATUTS_TERMINES = ["READY", "DELIVERED", "APPROVED", "REJECTED", "CANCELLED"];
/** Les statuts que `processHrRequest` accepte tels quels (une note s'enregistre sans changer l'état). */
const STATUTS_NOTE = ["PENDING", "IN_PROGRESS", "READY", "DELIVERED", "REJECTED"];

type Etape = { texte: string; etat: "fait" | "encours" | "avenir" | "refus" };

/** Ce qu'attend une demande dont la plateforme GÉNÈRE le document (Lot B, 20/12/2026 : titre, attestation de congé, convocation). */
export const A_GENERER: Readonly<Record<string, string>> = {
  MISSION_ORDER: "Ordre à générer — RH",
  WORK_CERTIFICATE: "Attestation à générer — RH",
  LEAVE_TITLE: "Titre à générer — RH",
  LEAVE_CERTIFICATE: "Attestation de congé à générer — RH",
  HR_INTERVIEW: "Convocation à générer — RH",
};

/**
 * LE DOCUMENT D'UNE DEMANDE OUVERTE, EN UNE PHRASE (file et frise) : « À signer — <nom> » une fois généré (il attend la
 * signature en ligne de cette personne), « … à générer — RH » tant qu'il n'existe pas, `null` sinon (déposé, ou sans objet).
 */
export function etapeDuDocument(r: Pick<HrQueueItem, "type" | "fulfilmentDocId" | "aSignerPar" | "meetingConfirmedAt">): string | null {
  if (r.aSignerPar) return `À signer — ${r.aSignerPar}`;
  if (r.fulfilmentDocId) return null;
  if (r.type === "HR_INTERVIEW" && !r.meetingConfirmedAt) return null;
  return A_GENERER[r.type] ?? null;
}

/** Les trois étapes d'une demande, selon sa nature : reçue, ce qu'elle attend (et de qui), la remise au salarié. */
export function frise(r: HrQueueItem, nature: HrNature): Etape[] {
  const recue: Etape = { texte: `Reçue le ${formatDate(r.createdAt, { day: "numeric", month: "short" })}`, etat: "fait" };
  const termine = STATUTS_TERMINES.includes(r.status);
  if (r.status === "REJECTED" || r.status === "CANCELLED") {
    return [recue, { texte: r.status === "REJECTED" ? "Refusée" : "Annulée par le salarié", etat: "refus" }, { texte: "Réponse au salarié", etat: "fait" }];
  }
  let milieu: Etape;
  if (r.managerGate === "PENDING") {
    milieu = { texte: "Chez le N+1", etat: "encours" };
  } else if (nature === "DOCUMENT") {
    const etape = termine ? null : etapeDuDocument(r);
    milieu = etape
      ? { texte: etape, etat: "encours" }
      : r.fulfilmentDocId || termine ? { texte: "Document joint", etat: "fait" } : { texte: "Document à joindre — RH", etat: "encours" };
  } else if (nature === "EXPENSE") {
    milieu = termine
      ? { texte: "Décision prise", etat: "fait" }
      : r.originalsAckAt
        ? { texte: "Décision à prendre — RH", etat: "encours" }
        : { texte: "Originaux attendus — RH", etat: "encours" };
  } else if (nature === "INTERVIEW") {
    // L'entrevue fixée, puis sa convocation (Lot B, 20/12/2026) : générée, signée en ligne, remise.
    milieu = r.aSignerPar
      ? { texte: `Entrevue fixée · convocation à signer — ${r.aSignerPar}`, etat: "encours" }
      : r.meetingConfirmedAt ? { texte: r.fulfilmentDocId ? "Entrevue fixée · convocation remise" : "Entrevue fixée", etat: "fait" } : { texte: "Date à fixer", etat: "encours" };
  } else {
    milieu = termine ? { texte: "Accordée", etat: "fait" } : { texte: "Décision à prendre — RH", etat: "encours" };
  }
  const fin: Etape = { texte: nature === "DOCUMENT" ? "Remise au salarié" : "Réponse au salarié", etat: termine ? "fait" : "avenir" };
  return [recue, milieu, fin];
}

/** La frise, lisible de tous (lecture seule comprise). */
export function FriseDemande({ r, nature }: { r: HrQueueItem; nature: HrNature }) {
  return (
    <ol className="grid grid-cols-3 gap-1.5">
      {frise(r, nature).map((e, i) => (
        <li
          key={i}
          className={cn(
            "border-t-[3px] pt-1 text-xs [overflow-wrap:anywhere]",
            e.etat === "fait" && "border-success text-success",
            e.etat === "encours" && "border-primary font-semibold text-primary",
            e.etat === "avenir" && "border-border text-muted-foreground",
            e.etat === "refus" && "border-destructive font-semibold text-destructive",
          )}
        >
          {e.etat === "fait" && <Check className="mr-0.5 inline h-3 w-3" />}
          {e.etat === "encours" && <Clock className="mr-0.5 inline h-3 w-3" />}
          {e.etat === "refus" && <X className="mr-0.5 inline h-3 w-3" />}
          {e.texte}
        </li>
      ))}
    </ol>
  );
}

/**
 * « ⋯ » — les gestes rares : la note RH, la fiche du salarié, l'archive, supprimer. Sur la fiche de la demande,
 * `retourApresSuppression` ramène à la file (la page supprimée n'a plus rien à montrer).
 */
export function MenuDemande({ r, lienFiche, retourApresSuppression }: { r: HrQueueItem; lienFiche: boolean; retourApresSuppression?: string }) {
  const router = useRouter();
  const { enCours, rafraichir } = useRafraichir();
  const [ouvert, setOuvert] = React.useState(false);
  const [note, setNote] = React.useState(r.hrNote ?? "");
  const [busy, setBusy] = React.useState(false);
  const [err, setErr] = React.useState<string | null>(null);
  const ref = React.useRef<HTMLDivElement>(null);

  React.useEffect(() => {
    if (!ouvert) return;
    const ailleurs = (e: MouseEvent | TouchEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) setOuvert(false); };
    const echap = (e: KeyboardEvent) => { if (e.key === "Escape") setOuvert(false); };
    document.addEventListener("mousedown", ailleurs);
    document.addEventListener("touchstart", ailleurs);
    document.addEventListener("keydown", echap);
    return () => {
      document.removeEventListener("mousedown", ailleurs);
      document.removeEventListener("touchstart", ailleurs);
      document.removeEventListener("keydown", echap);
    };
  }, [ouvert]);

  const enregistrerNote = async () => {
    setBusy(true); setErr(null);
    const fd = new FormData();
    fd.set("id", r.id); fd.set("status", r.status); fd.set("hrNote", note);
    try {
      const res = await processHrRequest(fd);
      if (!res.ok) setErr(res.error ?? "La note n'a pas été enregistrée.");
      else { setOuvert(false); rafraichir(); }
    } catch {
      setErr(actionFailureMessage("THROWN"));
    } finally {
      setBusy(false);
    }
  };
  const supprimer = async () => {
    setBusy(true); setErr(null);
    const fd = new FormData(); fd.set("id", r.id);
    try {
      const res = await deleteHrRequest(fd);
      if (!res.ok) setErr(res.error ?? "La demande n'a pas été supprimée.");
      else { setOuvert(false); if (retourApresSuppression) router.push(retourApresSuppression); else rafraichir(); }
    } catch {
      setErr(actionFailureMessage("THROWN"));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className={cn("relative", ouvert ? "z-30" : "z-10")} ref={ref}>
      <button
        type="button" onClick={() => setOuvert((o) => !o)} aria-haspopup="menu" aria-expanded={ouvert} aria-label="Autres actions"
        className="flex h-9 w-9 items-center justify-center rounded-lg border border-border bg-background text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground sm:h-8 sm:w-8"
      >
        <MoreHorizontal className="h-4 w-4" />
      </button>
      {ouvert && (
        <div role="menu" className="absolute right-0 z-50 mt-1 flex w-72 max-w-[calc(100vw-2rem)] flex-col items-stretch gap-2 rounded-lg border border-border bg-background p-2.5 text-sm shadow-lg">
          {STATUTS_NOTE.includes(r.status) && (
            <div className="space-y-1.5">
              <label htmlFor={`note-${r.id}`} className="text-xs font-medium text-muted-foreground">Note RH (vue par le salarié)</label>
              <Input id={`note-${r.id}`} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Note" />
              <Button size="sm" variant="outline" className="w-full" disabled={busy || enCours || note === (r.hrNote ?? "")} onClick={enregistrerNote}>
                {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : null} Enregistrer la note
              </Button>
            </div>
          )}
          {lienFiche && <a href={`/rh/${r.employeeId}`} className="rounded-md px-2 py-1.5 hover:bg-secondary">Fiche du salarié</a>}
          {r.archivedNodeId && <a href={`/drive/${r.archivedNodeId}`} className="rounded-md px-2 py-1.5 hover:bg-secondary">Dossier traité (Drive)</a>}
          <BoutonDecisif brut
            type="button" disabled={busy || enCours} onClick={supprimer}
            confirmation="Supprimer la demande"
            className="w-full rounded-md px-2 py-1.5 text-left text-destructive hover:bg-destructive/10 disabled:opacity-50"
          >
            Supprimer la demande
          </BoutonDecisif>
          {err && <p className="text-xs text-destructive">{err}</p>}
        </div>
      )}
    </div>
  );
}

/**
 * LES GESTES DU TRAITEMENT — le panneau d'hier, sous la ligne de la file ; désormais une section de la fiche.
 *
 * LA PRISE EN CHARGE SILENCIEUSE (20/12/2026) : cliquer « Traiter » dans la file passait une demande de DOCUMENT soumise
 * « en préparation » (l'action de statut existante, la note RH gardée, le salarié prévenu). Le geste est devenu
 * « ouvrir la fiche » : le passage se fait donc QUAND CE PANNEAU S'AFFICHE — une fois, pour une demande de document
 * soumise, et seulement pour qui a « Modifier » (le panneau n'est monté que pour lui). Un congé, une note de frais ou une
 * entrevue ont leur propre décision. Son échec n'empêche pas de lire la demande : ce n'est qu'un signal.
 */
export function PanneauTraitement({ r, nature, referenceOrdreMission, currentUserId }: {
  r: HrQueueItem; nature: HrNature; referenceOrdreMission: string; currentUserId: string;
}) {
  const { enCours, rafraichir } = useRafraichir();
  const prenom = r.employeeName.split(" ")[0] || r.employeeName;
  const termine = STATUTS_TERMINES.includes(r.status);
  const fileRef = React.useRef<HTMLInputElement>(null);
  const [depot, setDepot] = React.useState(false);
  const [survol, setSurvol] = React.useState(false);
  const [refus, setRefus] = React.useState(false);
  const [motif, setMotif] = React.useState("");
  const [decision, setDecision] = React.useState<string | null>(null);
  const [passage, setPassage] = React.useState(false);
  const [err, setErr] = React.useState<string | null>(null);
  const occupe = depot || decision !== null || passage || enCours;

  const priseEnCharge = React.useRef(false);
  React.useEffect(() => {
    if (priseEnCharge.current || r.status !== "PENDING" || nature !== "DOCUMENT") return;
    priseEnCharge.current = true;
    const fd = new FormData();
    fd.set("id", r.id); fd.set("status", "IN_PROGRESS");
    if (r.hrNote) fd.set("hrNote", r.hrNote);
    setPassage(true);
    processHrRequest(fd)
      .then((res) => { if (res.ok) rafraichir(); })
      .catch(sansBloquer("traitement-demande.priseEnCharge"))
      .finally(() => setPassage(false));
  }, [r.id, r.status, r.hrNote, nature, rafraichir]);

  // LE DÉPÔT DU DOCUMENT — l'ancien « Joindre le document & marquer prêt » : même route, même effet (la demande passe
  // « prête », le salarié est prévenu et retrouve la pièce dans son dossier).
  const deposer = async (file: File) => {
    setDepot(true); setErr(null);
    const fd = new FormData();
    fd.set("file", file); fd.set("employeeId", r.employeeId);
    fd.set("category", CATEGORIE_DU_DEPOT[r.type] ?? "OTHER");
    fd.set("visibleToEmployee", "1");
    fd.set("requestId", r.id);
    try {
      const res = await fetch("/api/rh/upload", { method: "POST", body: fd });
      const data = await res.json().catch(sansBloquer("traitement-demande.deposer.json", {}));
      if (!res.ok) setErr(data.error ?? "Échec de l'envoi.");
      else rafraichir();
    } catch { setErr("Échec de l'envoi."); }
    finally { setDepot(false); }
  };

  // NOTE DE FRAIS — « Originaux reçus » (24/11/2026) : l'accusé de réception se fait ici, par les RH ; il ouvre la décision.
  const accuserOriginaux = async () => {
    setDecision("ORIGINAUX"); setErr(null);
    const fd = new FormData(); fd.set("id", r.id);
    try {
      const res = await ackExpenseOriginals(fd);
      if (!res.ok) setErr(res.error ?? "L'accusé de réception n'a pas été enregistré."); else rafraichir();
    } catch {
      setErr(actionFailureMessage("THROWN"));
    } finally {
      setDecision(null);
    }
  };
  // Note de frais : valider pour le mois demandé ou le suivant.
  const decider = async (choix: "APPROVE" | "APPROVE_NEXT") => {
    setDecision(choix); setErr(null);
    const fd = new FormData(); fd.set("id", r.id); fd.set("decision", choix);
    try {
      const res = await decideExpenseReport(fd);
      if (!res.ok) setErr(res.error ?? "La décision n'a pas été enregistrée."); else rafraichir();
    } catch {
      setErr(actionFailureMessage("THROWN"));
    } finally {
      setDecision(null);
    }
  };
  // Congé / absence / sortie (nature APPROBATION) : accorder.
  const accorder = async () => {
    setDecision("APPROVE"); setErr(null);
    const fd = new FormData(); fd.set("id", r.id); fd.set("decision", "APPROVE");
    try {
      const res = await decideHrLeave(fd);
      if (!res.ok) setErr(res.error ?? "La décision n'a pas été enregistrée."); else rafraichir();
    } catch {
      setErr(actionFailureMessage("THROWN"));
    } finally {
      setDecision(null);
    }
  };
  // REFUSER, AVEC UN MOTIF — l'action de la nature de la demande ; le motif est la note que le salarié lit.
  const refuser = async () => {
    if (!motif.trim()) { setErr("Indiquez le motif du refus."); return; }
    setDecision("REJECT"); setErr(null);
    const fd = new FormData(); fd.set("id", r.id); fd.set("hrNote", motif.trim());
    try {
      let res;
      if (nature === "EXPENSE") { fd.set("decision", "REJECT"); res = await decideExpenseReport(fd); }
      else if (nature === "APPROVAL") { fd.set("decision", "REJECT"); res = await decideHrLeave(fd); }
      else { fd.set("status", "REJECTED"); res = await processHrRequest(fd); }
      if (!res.ok) setErr(res.error ?? "Le refus n'a pas été enregistré."); else { setRefus(false); rafraichir(); }
    } catch {
      setErr(actionFailureMessage("THROWN"));
    } finally {
      setDecision(null);
    }
  };

  const peutRefuser = !termine && !(nature === "EXPENSE" && !r.originalsAckAt);

  return (
    <div className="flex flex-col gap-3" aria-label={`Traitement de la demande de ${r.employeeName}`}>
      {passage && <p className="inline-flex items-center gap-1.5 text-xs text-muted-foreground"><Loader2 className="h-3 w-3 animate-spin" /> Prise en charge…</p>}

      {/* LE DOCUMENT : généré (ordre de mission, attestation de travail), ou déposé. */}
      {nature === "DOCUMENT" && (
        <>
          {r.type === "MISSION_ORDER" && !termine && (
            <div>
              <OrdreMissionForm requestId={r.id} employeeName={r.employeeName} employeePosition={r.employeePosition} details={r.details} referenceSuggeree={referenceOrdreMission} prefill={r.missionPrefill} />
            </div>
          )}
          {/* L'ATTESTATION DE TRAVAIL SE GÉNÈRE AUSSI (Direction, 10/2026) — et se RÉGÉNÈRE une fois prête : nouvelle version. */}
          {r.type === "WORK_CERTIFICATE" && r.status !== "REJECTED" && r.status !== "CANCELLED" && (
            <div>
              <AttestationTravailForm requestId={r.id} details={r.details} dejaGeneree={termine || Boolean(r.fulfilmentDocId)} />
            </div>
          )}
          {/* LE TITRE ET L'ATTESTATION DE CONGÉ SE GÉNÈRENT AUSSI (Lot B, 20/12/2026) — et se régénèrent : nouvelle version. */}
          {(r.type === "LEAVE_TITLE" || r.type === "LEAVE_CERTIFICATE") && r.status !== "REJECTED" && r.status !== "CANCELLED" && (
            <div>
              <DocumentCongeForm requestId={r.id} type={r.type} details={r.details} dejaGeneree={termine || Boolean(r.fulfilmentDocId)} />
            </div>
          )}
          {!termine && (
            <>
              <button
                type="button" disabled={occupe}
                onClick={() => fileRef.current?.click()}
                onDragOver={(e) => { e.preventDefault(); setSurvol(true); }}
                onDragLeave={() => setSurvol(false)}
                onDrop={(e) => { e.preventDefault(); setSurvol(false); const f = e.dataTransfer.files?.[0]; if (f) void deposer(f); }}
                className={cn(
                  "flex w-full flex-col items-center justify-center gap-1 rounded-lg border-[1.5px] border-dashed px-3 py-4 text-center text-sm text-muted-foreground transition-colors hover:border-primary/60 disabled:opacity-60 sm:flex-row sm:gap-2",
                  survol ? "border-primary bg-primary/5" : "border-border bg-background",
                )}
              >
                {depot ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4 text-primary" />}
                <span><span className="font-medium text-primary">Déposer le document</span> — remis à {prenom}, la demande passe « prête ».</span>
              </button>
              <input ref={fileRef} type="file" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) void deposer(f); e.target.value = ""; }} />
            </>
          )}
        </>
      )}

      {/* NOTE DE FRAIS : les originaux, la décision. */}
      {nature === "EXPENSE" && (
        <div className="space-y-2">
          <p className={cn("text-xs", r.originalsAckAt ? "text-success" : "text-warning-foreground")}>
            {r.originalsAckAt
              ? `Originaux reçus${r.originalsAckByName ? ` (${r.originalsAckByName})` : ""} le ${formatDate(r.originalsAckAt)}`
              : "Originaux attendus : vérifiez que vous les avez reçus, puis accusez-en réception."}
          </p>
          {!termine && !r.originalsAckAt && (
            <div className="flex flex-wrap gap-1.5">
              <BoutonDecisif size="sm" disabled={occupe} onClick={accuserOriginaux}>
                {decision === "ORIGINAUX" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />} Originaux reçus
              </BoutonDecisif>
            </div>
          )}
          {!termine && r.originalsAckAt && (
            <div className="flex flex-wrap gap-1.5">
              <BoutonDecisif size="sm" disabled={occupe} onClick={() => decider("APPROVE")}>
                {decision === "APPROVE" ? <Loader2 className="h-4 w-4 animate-spin" /> : null} Valider ({formatMonth(r.expenseMonth)})
              </BoutonDecisif>
              <BoutonDecisif size="sm" variant="outline" disabled={occupe} onClick={() => decider("APPROVE_NEXT")}>
                {decision === "APPROVE_NEXT" ? <Loader2 className="h-4 w-4 animate-spin" /> : null} Valider pour le mois suivant
              </BoutonDecisif>
            </div>
          )}
          <ExpenseClaimHrPanel requestId={r.id} employeeName={r.employeeName} unlocked={Boolean(r.editUnlockedAt)} decided={termine} />
        </div>
      )}

      {/* ENTREVUE : proposer ou accepter une date. */}
      {nature === "INTERVIEW" && !termine && (
        <MeetingControls
          requestId={r.id} meetingAt={r.meetingAt} proposedByMe={r.meetingProposedById === currentUserId}
          confirmed={Boolean(r.meetingConfirmedAt)} canPropose otherParty="l'employé"
        />
      )}
      {/* LA CONVOCATION (Lot B, 20/12/2026) : une fois la date confirmée par les deux parties, générée puis signée en ligne. */}
      {nature === "INTERVIEW" && r.meetingConfirmedAt && r.status !== "REJECTED" && r.status !== "CANCELLED" && (
        <ConvocationForm requestId={r.id} dejaGeneree={Boolean(r.fulfilmentDocId)} />
      )}

      {/* CONGÉ / ABSENCE / SORTIE : accorder (le refus passe par « Refuser… »). */}
      {nature === "APPROVAL" && !termine && (
        <div className="flex flex-wrap gap-1.5">
          <BoutonDecisif size="sm" disabled={occupe} onClick={accorder}>
            {decision === "APPROVE" ? <Loader2 className="h-4 w-4 animate-spin" /> : null} Accorder
          </BoutonDecisif>
        </div>
      )}

      {peutRefuser && (
        refus ? (
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <Input
              value={motif} onChange={(e) => setMotif(e.target.value)} autoFocus
              placeholder={`Motif du refus (lu par ${prenom})`} aria-label="Motif du refus" className="min-w-0 sm:flex-1"
            />
            <div className="flex gap-1.5">
              <BoutonDecisif size="sm" variant="outline" disabled={occupe || !motif.trim()} onClick={refuser} confirmation="Refuser la demande" className="text-destructive hover:bg-destructive/10">
                {decision === "REJECT" ? <Loader2 className="h-4 w-4 animate-spin" /> : null} Refuser
              </BoutonDecisif>
              <Button size="sm" variant="ghost" onClick={() => { setRefus(false); setMotif(""); }}>Annuler</Button>
            </div>
          </div>
        ) : (
          <div>
            <Button size="sm" variant="outline" className="text-destructive hover:bg-destructive/10" disabled={occupe} onClick={() => setRefus(true)}>
              Refuser…
            </Button>
          </div>
        )
      )}
      {/* Close et sans générateur à l'écran (une demande refusée ou annulée n'en montre aucun ; une entrevue, seulement confirmée). */}
      {termine && nature !== "EXPENSE" && (
        r.status === "REJECTED" || r.status === "CANCELLED"
        || (r.type === "HR_INTERVIEW" ? !r.meetingConfirmedAt : !["WORK_CERTIFICATE", "LEAVE_TITLE", "LEAVE_CERTIFICATE"].includes(r.type))
      ) && (
        <p className="text-xs text-muted-foreground">Demande close : plus rien à traiter.</p>
      )}
      {err && <p className="text-xs text-destructive">{err}</p>}
    </div>
  );
}

/** LES ÉCHANGES — le fil de la demande ; « Écrire à … » pour qui traite (le salarié est prévenu). */
export function EchangesDemande({ r, currentUserId, peutEcrire }: { r: HrQueueItem; currentUserId: string; peutEcrire: boolean }) {
  const { rafraichir } = useRafraichir();
  const prenom = r.employeeName.split(" ")[0] || r.employeeName;
  const [message, setMessage] = React.useState("");
  const [envoi, setEnvoi] = React.useState(false);
  const [err, setErr] = React.useState<string | null>(null);

  const envoyer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!message.trim()) return;
    setEnvoi(true); setErr(null);
    const fd = new FormData(); fd.set("requestId", r.id); fd.set("body", message.trim());
    try {
      const res = await addHrRequestComment(fd);
      if (!res.ok) setErr(res.error ?? "Échec de l'envoi.");
      else { setMessage(""); rafraichir(); }
    } catch {
      setErr(actionFailureMessage("THROWN"));
    } finally {
      setEnvoi(false);
    }
  };

  return (
    <div className="space-y-3">
      {r.comments.length === 0 ? (
        <p className="text-xs text-muted-foreground">Aucun échange.</p>
      ) : (
        <ul className="space-y-2">
          {r.comments.map((c) => (
            <li key={c.id} className="text-sm">
              <span className="font-medium">{c.authorId === currentUserId ? "Vous" : c.author}</span>{" "}
              <span className="text-xs text-muted-foreground">{formatDateTime(c.createdAt)}</span>
              <p className="whitespace-pre-wrap break-words text-foreground/90">{c.body}</p>
            </li>
          ))}
        </ul>
      )}
      {peutEcrire && (
        <form onSubmit={envoyer} className="flex gap-2">
          <Input
            value={message} onChange={(e) => setMessage(e.target.value)}
            placeholder={`Écrire à ${prenom}…`} aria-label={`Message à ${prenom}`} className="min-w-0 flex-1"
          />
          <Button type="submit" size="sm" variant="outline" disabled={envoi || !message.trim()}>
            {envoi ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />} Envoyer
          </Button>
        </form>
      )}
      {err && <p className="text-xs text-destructive">{err}</p>}
    </div>
  );
}
