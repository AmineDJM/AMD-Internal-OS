"use client";

import * as React from "react";
import { Check, Clock, X, Hand, Mail, Copy, Building2, FileSignature, Send, ShieldCheck, PackageCheck, Receipt, Search, ExternalLink, BadgeCheck, Plus, Pencil } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input, Label, Textarea } from "@/components/ui/input";
import { cn, formatDate } from "@/lib/utils";
import { FormulaireSignature } from "@/components/signature/formulaire-signature";
import type { SignaturePrete } from "@/lib/signature-en-ligne/partage";
import { friseAgence, laDirectionDeposeUnDevis, pasAgence, type FaitsPosteAgence, type GesteAgence, type RegardAgence } from "../../domaine/parcours-agence";
import { demanderProspection, transmettreDevisAgences, retenirLignesDesAgences, soumettreBcMarketing, validerSignerBcMarketing, signerBcMarketing } from "../../actions-postes-agence";
import { marquerBcEnvoye, envoyerBatConformite, deciderConformitePoste, signerReceptionPoste } from "../../actions-postes-execution";
import { preparerBrouillonPoste } from "../../actions-postes-lignes";
import { validerCreationPoste } from "../../actions-postes-decision";
import { lienFichierEmis } from "@/lib/lecteurs/fichiers-emis";
import { emailDeProspection } from "../../domaine/email-prospection";
import type { ItemRow, Run } from "../items-panel";
import { PanneauLignesDevis } from "../devis-bc-poste";
import { nomAgence } from "../../domaine/choix-agences";
import { ChoixLignesAgences } from "./choix-lignes-agences";
import { faitsAgenceDuPoste } from "./resume-poste";

/** Les gestes dont le formulaire vit AILLEURS sur la carte (la case des devis, le visa, la facture, le paiement) : la carte les ouvre. */
export type GesteDelegue = "DEVIS" | "VISER_BC" | "DEMANDER_PAIEMENT" | "BC" | "PAIEMENT";

const ICONE: Record<GesteAgence, React.ReactNode> = {
  VALIDER_CREATION: <ShieldCheck className="h-4 w-4" />,
  DEMANDER_PROSPECTION: <Search className="h-4 w-4" />, DEPOSER_DEVIS: <Building2 className="h-4 w-4" />, CHOISIR_AGENCE: <Hand className="h-4 w-4" />,
  PREPARER_BC: <FileSignature className="h-4 w-4" />, FINALISER_BC: <FileSignature className="h-4 w-4" />, VALIDER_SIGNER_BC: <ShieldCheck className="h-4 w-4" />,
  SIGNER_BC_MARKETING: <ShieldCheck className="h-4 w-4" />, VISER_BC: <BadgeCheck className="h-4 w-4" />, ENVOYER_BC: <Send className="h-4 w-4" />,
  ENVOYER_BAT: <Send className="h-4 w-4" />, CONTROLER_BAT: <ShieldCheck className="h-4 w-4" />, SIGNER_RECEPTION: <PackageCheck className="h-4 w-4" />,
  DEPOSER_FACTURE: <Receipt className="h-4 w-4" />, DEMANDER_PAIEMENT: <Receipt className="h-4 w-4" />,
};

// Les faits du parcours tels que la carte les lit vivent avec la ligne du tableau des postes (`resume-poste.ts`, sans React) :
// la page serveur les lit aussi, pour la carte « À vous ».

/** LA FRISE — sept étapes, l'étape en cours nommée en clair. */
function Frise({ faits }: { faits: FaitsPosteAgence }) {
  const etapes = friseAgence(faits);
  return (
    <ol className="flex w-full items-center gap-1 overflow-x-auto pb-1" aria-label="Étapes du poste">
      {etapes.map((e, i) => (
        <li
          key={e.cle} title={e.libelle} aria-current={e.etat === "EN_COURS" ? "step" : undefined}
          // L'étape EN COURS se lit en entier ; les autres se resserrent (libellé complet au survol).
          className={cn("flex items-center gap-1", e.etat === "EN_COURS" ? "flex-none" : "min-w-0 flex-1")}
        >
          <span className={cn(
            "flex h-6 w-6 shrink-0 items-center justify-center rounded-full border text-[11px] font-semibold",
            e.etat === "FAIT" && "border-success bg-success text-success-foreground",
            e.etat === "EN_COURS" && "border-primary bg-primary text-primary-foreground ring-2 ring-primary/25",
            e.etat === "REFUSE" && "border-destructive bg-destructive text-destructive-foreground",
            e.etat === "A_VENIR" && "border-border bg-card text-muted-foreground",
          )}>
            {e.etat === "FAIT" ? <Check className="h-3.5 w-3.5" /> : e.etat === "REFUSE" ? <X className="h-3.5 w-3.5" /> : i + 1}
          </span>
          <span className={cn("text-[11px]", e.etat === "EN_COURS" ? "whitespace-nowrap font-semibold text-foreground" : "truncate text-muted-foreground")}>{e.libelle}</span>
          {i < etapes.length - 1 && <span aria-hidden className={cn("h-px min-w-2 flex-1", e.etat === "FAIT" ? "bg-success" : "bg-border")} />}
        </li>
      ))}
    </ol>
  );
}

/** L'E-MAIL AUX AGENCES, prêt à copier : l'objet, le corps, ou les deux d'un coup (16/11/2026). */
function EmailAuxAgences({ email }: { email: { objet: string; corps: string } }) {
  const [copie, setCopie] = React.useState<string | null>(null);
  const copier = (cle: string, texte: string) => {
    void navigator.clipboard?.writeText(texte).then(() => { setCopie(cle); setTimeout(() => setCopie(null), 1500); }).catch(() => setCopie(null));
  };
  const bouton = (cle: string, libelle: string, texte: string) => (
    <Button type="button" size="sm" variant="ghost" className="h-7 text-xs" onClick={() => copier(cle, texte)}>
      {copie === cle ? <Check className="h-3.5 w-3.5 text-success" /> : <Copy className="h-3.5 w-3.5" />} {copie === cle ? "Copié" : libelle}
    </Button>
  );
  return (
    <div className="space-y-2 rounded-lg border bg-card p-2.5">
      <div className="flex items-center justify-between gap-2">
        <p className="min-w-0 truncate text-xs"><span className="text-muted-foreground">Objet :</span> <span className="font-medium">{email.objet}</span></p>
        {bouton("objet", "Copier l'objet", email.objet)}
      </div>
      <pre className="max-h-72 overflow-auto whitespace-pre-wrap rounded-md bg-muted/40 p-2.5 font-sans text-xs leading-relaxed">{email.corps}</pre>
      <div className="flex flex-wrap justify-end gap-1">
        {bouton("corps", "Copier le texte", email.corps)}
        {bouton("tout", "Tout copier", `Objet : ${email.objet}

${email.corps}`)}
      </div>
    </div>
  );
}

/** Le geste « transmettre » de l'assistante : où elle en est, ce qu'elle atteste, et UN bouton principal. */
function TransmettreLesDevis({ nombre, enCours, id, ajouter, transmettre }: {
  nombre: number; enCours: boolean; id: string; ajouter: () => void; transmettre: () => void;
}) {
  const [compare, setCompare] = React.useState(false);
  return (
    <div className="space-y-2.5 rounded-lg border border-primary/30 bg-primary/[0.03] p-3 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p>
          <span className="font-medium">{nombre} devis déposé{nombre > 1 ? "s" : ""}</span>
          <span className="text-muted-foreground">{nombre < 3 ? ` — 3 conseillés, il en manque ${3 - nombre}` : " — prêts à transmettre"}</span>
        </p>
        <Button size="sm" variant="outline" className="h-8" onClick={ajouter} disabled={enCours}><Plus className="h-3.5 w-3.5" /> Ajouter un devis</Button>
      </div>
      <label htmlFor={`agt-cmp-${id}`} className="flex items-start gap-2 text-sm">
        <input id={`agt-cmp-${id}`} type="checkbox" checked={compare} onChange={(e) => setCompare(e.target.checked)} className="mt-0.5 h-4 w-4 shrink-0" />
        <span>J&apos;ai comparé les lignes de chaque devis au papier <span className="text-muted-foreground">(« Voir les lignes » sous chaque devis, dans Pièces du poste)</span></span>
      </label>
      <Button size="sm" className="w-full sm:w-auto" onClick={transmettre} disabled={enCours || !compare}
        title={!compare ? "Cochez d'abord « J'ai comparé les lignes de chaque devis au papier »." : undefined}>
        <Send className="h-4 w-4" /> Transmettre à la Direction Marketing
      </Button>
    </div>
  );
}

export function ParcoursAgence({ item, regard, assistantes, signature, busy, run, ouvrir }: {
  item: ItemRow;
  regard: RegardAgence;
  assistantes: { id: string; name: string }[];
  signature: SignaturePrete;
  busy: string | null;
  run: Run;
  /** Ouvre un formulaire qui vit ailleurs sur la carte. */
  ouvrir: (g: GesteDelegue) => void;
}) {
  const faits = faitsAgenceDuPoste(item);
  const [ouvert, setOuvert] = React.useState<GesteAgence | null>(null);
  const [emailOuvert, setEmailOuvert] = React.useState(false);
  /** Les lignes ouvertes pour être corrigées : un devis (sa pièce), ou la liste des devis (« LISTE »). */
  const [lignes, setLignes] = React.useState<string | null>(null);
  if (!faits || !item.agence) return null;
  const a = item.agence;
  const pas = pasAgence(faits, regard);
  const enCours = busy !== null && busy.endsWith(`:${item.id}`);
  const fd = (extra: Record<string, string> = {}) => {
    const f = new FormData();
    f.set("id", item.id);
    for (const [k, v] of Object.entries(extra)) f.set(k, v);
    return f;
  };
  const fermer = () => setOuvert(null);
  const agir = (g: GesteAgence) => {
    if (g === "DEPOSER_DEVIS") return ouvrir("DEVIS");
    // LA CRÉATION D'UN POSTE AJOUTÉ PAR UN AUTRE (06/12/2026, redit le 07/12) : validée, c'est son auteur qui l'envoie à l'assistante.
    if (g === "VALIDER_CREATION") return void run(`agvc:${item.id}`, () => validerCreationPoste(undefined, fd()), "Création du poste validée — le demandeur l'envoie à l'assistante.");
    if (g === "VISER_BC") return ouvrir("VISER_BC");
    if (g === "DEPOSER_FACTURE") return ouvrir("DEMANDER_PAIEMENT");
    // La facture est là : la case « Paiement » porte la demande (et l'argumentation d'un écart avec le BC).
    if (g === "DEMANDER_PAIEMENT") return ouvrir("PAIEMENT");
    if (g === "PREPARER_BC") return void run(`agp:${item.id}`, () => preparerBrouillonPoste(fd()), "BC préparé.");
    if (g === "FINALISER_BC") ouvrir("BC");
    setOuvert((o) => (o === g ? null : g));
  };
  const devis = item.devisLignes.filter((d) => !d.annule);
  const pdfBc = a.bcId ? lienFichierEmis(a.bcId, "pdf") : null;
  // CORRIGER LES LIGNES APRÈS LA TRANSMISSION (07/12/2026) — la règle de l'action (`parcoursDeLaCorrection`) : l'assistante du
  // poste ou la Direction Marketing (ou le Super Admin), tant qu'aucun BC n'est émis — il l'est quand la Direction Marketing le
  // valide et le signe. La Direction Marketing qui compare les devis corrige depuis le choix des lignes.
  const peutCorriger = !regard.fige && (regard.marketing || regard.assistante);
  const choisie = faits.agence.agenceRetenue && faits.status === "APPROVED";
  const retenu = choisie ? devis.find((d) => d.pieceId === a.agenceDevisId) ?? null : null;
  const correction = peutCorriger && faits.agence.devisTransmis && !faits.bc && faits.status !== "REJECTED" && !faits.expenseOrderId
    && (choisie ? retenu !== null : !regard.marketing) ? { retenu } : null;

  return (
    <section className="space-y-2.5" aria-label="Parcours agence du poste">
      <Frise faits={faits} />

      {/* À VOUS — un seul bouton ; sinon CHEZ QUI en est le poste. */}
      {/* Le BC est prêt à soumettre : « Soumettre » (plus bas) est LE bouton principal ; celui-ci ne fait que l'ouvrir
          (recette du 21/11/2026 — « Finaliser » et « Soumettre » côte à côte, tous deux en bleu). */}
      {pas.geste && !(pas.geste.cle === "DEPOSER_DEVIS" && devis.length > 0) ? (
        pas.geste.cle === "FINALISER_BC" && faits.agence.brouillonBc && !faits.agence.bcSoumis ? (
          <Button size="sm" variant="outline" className="w-full sm:w-auto" onClick={() => agir(pas.geste!.cle)} disabled={enCours}>{ICONE[pas.geste.cle]} Vérifier le bon de commande</Button>
        ) : (
          <Button size="sm" className="w-full sm:w-auto" onClick={() => agir(pas.geste!.cle)} disabled={enCours}>{ICONE[pas.geste.cle]} {pas.geste.libelle}</Button>
        )
      ) : pas.attente ? (
        <p className="flex items-start gap-1.5 text-sm text-muted-foreground"><Clock className="mt-0.5 h-4 w-4 shrink-0" /> <span>{pas.attente}</span></p>
      ) : null}
      {/* LA DIRECTION MARKETING DÉPOSE ELLE-MÊME LE DEVIS D'UNE AGENCE (07/12/2026) : il est accepté — seul, retenu en entier ;
          plusieurs, elle les compare. Sans transmission. */}
      {laDirectionDeposeUnDevis(faits, regard) && (
        <Button size="sm" variant="outline" className="h-8 w-full sm:w-auto" onClick={() => ouvrir("DEVIS")} disabled={enCours}>
          <Building2 className="h-3.5 w-3.5" /> Déposer le devis d&apos;une agence
        </Button>
      )}

      {a.cahierDesCharges && (
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <p className="min-w-0 flex-1 text-xs text-muted-foreground"><span className="font-medium text-foreground">Cahier des charges :</span> {a.cahierDesCharges}</p>
            {!faits.agence.agenceRetenue && (
              <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => setEmailOuvert((o) => !o)}>
                <Mail className="h-3.5 w-3.5" /> {emailOuvert ? "Masquer l'e-mail" : "Générer l'e-mail"}
              </Button>
            )}
          </div>
          {emailOuvert && !faits.agence.agenceRetenue && (
            <EmailAuxAgences email={emailDeProspection({ poste: item.label, cahierDesCharges: a.cahierDesCharges, evenement: a.evenement ?? null, signataire: faits.agence.assistante })} />
          )}
        </div>
      )}
      {a.agenceNom && <p className="text-xs text-muted-foreground"><span className="font-medium text-foreground">Agence retenue :</span> {a.agenceNom}</p>}
      {a.conformiteNote && faits.agence.conformite === "NON_CONFORME" && <p className="rounded-md bg-warning/10 px-2.5 py-1.5 text-xs"><strong>Non conforme :</strong> {a.conformiteNote}</p>}

      {/* DEMANDER LA PROSPECTION */}
      {ouvert === "DEMANDER_PROSPECTION" && (
        <form className="space-y-2 rounded-lg border border-border bg-card p-3" onSubmit={(e) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget);
          f.set("id", item.id);
          void run(`agd:${item.id}`, () => demanderProspection(f), "Prospection demandée.").then(fermer);
        }}>
          <div className="space-y-1">
            <Label htmlFor={`agd-ass-${item.id}`}>Assistante de direction</Label>
            <select id={`agd-ass-${item.id}`} name="assistanteId" required className="w-full rounded-lg border border-border bg-background px-2 py-2 text-sm">
              <option value="">Choisir…</option>
              {assistantes.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </div>
          <div className="space-y-1">
            <Label htmlFor={`agd-cdc-${item.id}`}>Ce qu&apos;il faut commander</Label>
            {/* SAISI AVEC LE POSTE (23/11/2026) : le cahier des charges d'une partie prenante attend ici — il ne reste qu'à choisir l'assistante. */}
            <Textarea id={`agd-cdc-${item.id}`} name="cahierDesCharges" required rows={3} defaultValue={a.cahierDesCharges ?? ""} placeholder="Ex. : stand 9 m² avec comptoir, 4 kakémonos, livraison sur site le 11/12." />
          </div>
          <div className="flex gap-2"><Button size="sm" type="submit" disabled={enCours}>Envoyer à l&apos;assistante</Button><Button size="sm" type="button" variant="ghost" onClick={fermer}>Annuler</Button></div>
        </form>
      )}

      {/* L'ASSISTANTE TRANSMET LES DEVIS — dès qu'un devis est déposé, C'EST le geste du poste (recette, 19/11/2026) : un seul
          bouton principal, « Transmettre », qui s'allume quand la comparaison est attestée ; ajouter un devis reste à côté, en
          secondaire. Deux boutons bleus côte à côte (« Déposer » et « Transmettre ») ne disaient pas lequel faire. */}
      {pas.geste?.cle === "DEPOSER_DEVIS" && devis.length > 0 && (
        <TransmettreLesDevis
          nombre={devis.length} enCours={enCours} id={item.id}
          ajouter={() => agir("DEPOSER_DEVIS")}
          transmettre={() => void run(`agt:${item.id}`, () => transmettreDevisAgences(fd({ compare: "oui" })), "Devis transmis.")}
        />
      )}

      {/* LE COMPARATIF — la Direction Marketing coche les lignes qu'elle commande dans chaque devis (23/11/2026 ; le budget se
          choisit ensuite, en parallèle du BC — recette 24/11/2026) :
          un BC par agence ; plusieurs agences retenues, le poste est scindé, un poste par agence. */}
      {ouvert === "CHOISIR_AGENCE" && (
        <ChoixLignesAgences
          itemId={item.id} devis={devis} enCours={enCours} peutCorriger={peutCorriger} busy={busy} run={run}
          onAnnuler={fermer}
          onRetenir={(f) => void run(`agc:${item.id}`, () => retenirLignesDesAgences(f), "Lignes retenues.").then(fermer)}
        />
      )}

      {/* CORRIGER LES LIGNES APRÈS LA TRANSMISSION (Super Admin, 07/12/2026) — sans recréer le poste : l'assistante, pendant que la
          Direction Marketing compare ; l'une ou l'autre, l'agence choisie, tant que le BC n'est pas validé et signé. */}
      {correction && (
        <div className="space-y-2">
          <Button size="sm" variant="outline" className="h-8 w-full sm:w-auto" onClick={() => setLignes((x) => (x ? null : correction.retenu?.pieceId ?? "LISTE"))} disabled={enCours} aria-expanded={lignes !== null}>
            <Pencil className="h-3.5 w-3.5" /> {correction.retenu ? "Corriger les lignes du devis retenu" : "Corriger les lignes d'un devis"}
          </Button>
          {lignes === "LISTE" && (
            <ul className="space-y-1 rounded-lg border border-border bg-card p-2.5 text-sm">
              {devis.map((d) => (
                <li key={d.pieceId} className="flex flex-wrap items-center justify-between gap-2">
                  <span className="min-w-0 flex-1 break-words">{nomAgence(d)} <span className="text-xs text-muted-foreground">· {d.reference ?? d.titre} · {d.lignes.length} ligne{d.lignes.length > 1 ? "s" : ""}{d.lignes.some((l) => l.refusValidation && !l.valideeAilleurs) ? " — à compléter" : ""}</span></span>
                  <button type="button" onClick={() => setLignes(d.pieceId)} className="inline-flex min-h-9 items-center gap-1 text-xs font-medium text-primary hover:underline sm:min-h-0"><Pencil className="h-3 w-3" /> Corriger</button>
                </li>
              ))}
            </ul>
          )}
          {lignes && lignes !== "LISTE" && (() => {
            const d = devis.find((x) => x.pieceId === lignes);
            return d ? (
              <PanneauLignesDevis
                itemId={item.id} devis={d} peutEditer peutValider={Boolean(correction.retenu) && regard.marketing}
                comparer={!correction.retenu} enEdition={!correction.retenu} retenuesGardees={Boolean(correction.retenu)} busy={busy} run={run}
                onClose={() => setLignes(correction.retenu ? null : "LISTE")}
              />
            ) : null;
          })()}
        </div>
      )}

      {/* L'ASSISTANTE SOUMET LE BC FINALISÉ */}
      {pas.geste?.cle === "FINALISER_BC" && faits.agence.brouillonBc && !faits.agence.bcSoumis && (
        <div className="flex flex-wrap items-center gap-2 rounded-lg border border-border bg-card p-2.5 text-sm">
          <span>Corrigez le BC dans la case « Bon de commande » ci-dessous, puis :</span>
          <Button size="sm" onClick={() => void run(`ags:${item.id}`, () => soumettreBcMarketing(fd()), "BC soumis.")} disabled={enCours}><Send className="h-4 w-4" /> Soumettre à la Direction Marketing</Button>
        </div>
      )}

      {/* LA DIRECTION MARKETING VALIDE, SIGNE ET CACHETTE */}
      {(ouvert === "VALIDER_SIGNER_BC" || ouvert === "SIGNER_BC_MARKETING") && (
        <FormulaireSignature
          titre={ouvert === "VALIDER_SIGNER_BC" ? "Valider, signer et cacheter le bon de commande" : "Signer et cacheter le bon de commande"}
          bouton={ouvert === "VALIDER_SIGNER_BC" ? "Valider, signer et cacheter" : "Signer et cacheter"}
          pret={signature} apercu={pdfBc} busy={enCours} onCancel={fermer} qualite="DIRECTION_MARKETING"
          onSigner={(f) => {
            f.set("id", item.id);
            void run(`agv:${item.id}`, () => (ouvert === "VALIDER_SIGNER_BC" ? validerSignerBcMarketing(f) : signerBcMarketing(f)), "BC signé et cacheté.").then(fermer);
          }}
        />
      )}

      {ouvert === "ENVOYER_BC" && (
        <div className="flex flex-wrap items-center gap-2 rounded-lg border border-border bg-card p-2.5 text-sm">
          {pdfBc && <a href={lienFichierEmis(a.bcId!, "pdf", true)} className="font-medium text-primary hover:underline">Télécharger le BC signé</a>}
          <Button size="sm" onClick={() => void run(`age:${item.id}`, () => marquerBcEnvoye(fd()), "BC envoyé.").then(fermer)} disabled={enCours}><Send className="h-4 w-4" /> C&apos;est envoyé à l&apos;agence</Button>
        </div>
      )}

      {ouvert === "ENVOYER_BAT" && (
        <form className="space-y-2 rounded-lg border border-border bg-card p-3" onSubmit={(e) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget);
          f.set("id", item.id);
          void run(`agb:${item.id}`, () => envoyerBatConformite(f), "BAT transmis.").then(fermer);
        }}>
          <Label htmlFor={`agb-${item.id}`}>BAT de l&apos;agence (PDF ou image)</Label>
          <Input id={`agb-${item.id}`} name="bat" type="file" multiple accept=".pdf,image/*" required />
          <div className="flex gap-2"><Button size="sm" type="submit" disabled={enCours}>Transmettre à l&apos;information médicale</Button><Button size="sm" type="button" variant="ghost" onClick={fermer}>Annuler</Button></div>
        </form>
      )}

      {ouvert === "CONTROLER_BAT" && (
        <form className="space-y-2 rounded-lg border border-border bg-card p-3" onSubmit={(e) => e.preventDefault()}>
          {a.bat && <a href={`/api/documents/${a.bat.id}`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-sm font-medium text-primary hover:underline"><ExternalLink className="h-4 w-4" /> {a.bat.nom}</a>}
          <ul className="list-disc space-y-0.5 pl-5 text-xs text-muted-foreground">
            <li>Mentions légales et RCP conformes</li><li>N° de visa publicitaire présent</li><li>Aucune allégation hors AMM</li><li>Logo et dénomination conformes</li>
          </ul>
          <Label htmlFor={`agk-note-${item.id}`}>Ce qu&apos;il faut corriger (obligatoire si non conforme)</Label>
          <Textarea id={`agk-note-${item.id}`} name="note" rows={2} />
          <div className="flex flex-wrap gap-2">
            {(["CONFORME", "NON_CONFORME"] as const).map((d) => (
              <Button key={d} size="sm" variant={d === "CONFORME" ? "success" : "destructive"} disabled={enCours} onClick={(e) => {
                const note = ((e.currentTarget.form?.elements.namedItem("note") as HTMLTextAreaElement | null)?.value ?? "").trim();
                void run(`agk:${item.id}`, () => deciderConformitePoste(fd({ decision: d, ...(note ? { note } : {}) })), d === "CONFORME" ? "Conforme." : "Non conforme.").then(fermer);
              }}>{d === "CONFORME" ? "Conforme" : "Non conforme"}</Button>
            ))}
          </div>
        </form>
      )}

      {ouvert === "SIGNER_RECEPTION" && (
        <form className="space-y-2 rounded-lg border border-border bg-card p-3" onSubmit={(e) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget);
          f.set("id", item.id);
          f.set("reserve", (e.currentTarget.elements.namedItem("reserveCase") as HTMLInputElement).checked ? "oui" : "non");
          void run(`agr:${item.id}`, () => signerReceptionPoste(f), "Réception signée.").then(fermer);
        }}>
          <p className="text-sm font-semibold">PV de réception</p>
          <Label htmlFor={`agr-note-${item.id}`}>Ce qui a été reçu (facultatif)</Label>
          <Textarea id={`agr-note-${item.id}`} name="note" rows={2} placeholder="Ex. : stand monté le 11/12, 4 kakémonos, 2 000 brochures." />
          <label className="flex items-center gap-2 text-sm"><input id={`agr-res-${item.id}`} name="reserveCase" type="checkbox" className="h-4 w-4" /> Réception avec réserve (manque, article abîmé…)</label>
          <Label htmlFor={`agr-ph-${item.id}`}>Photos (facultatif)</Label>
          <Input id={`agr-ph-${item.id}`} name="photos" type="file" multiple accept="image/*,.pdf" />
          <div className="flex gap-2"><Button size="sm" type="submit" disabled={enCours}>Signer le PV de réception</Button><Button size="sm" type="button" variant="ghost" onClick={fermer}>Annuler</Button></div>
        </form>
      )}

      {/* LES SIGNATURES DU BC — qui, quand, et la page de vérification. */}
      {a.signatures.length > 0 && (
        <ul className="space-y-1 text-xs text-muted-foreground">
          {a.signatures.map((s) => (
            <li key={s.jeton} className="flex flex-wrap items-center gap-1.5">
              <ShieldCheck className="h-3.5 w-3.5 text-success" />
              {/* Le titre écrit à la signature : « Super Admin, en suppléance de … » ne se lit plus « Direction Marketing ». */}
              Signé et cacheté par <span className="font-medium text-foreground">{s.nom}</span> ({s.titre ?? (s.qualite === "FINANCES" ? "Finances" : "Direction Marketing")}) le {formatDate(s.le)}
              <a href={`/verifier-bc/${s.jeton}`} target="_blank" rel="noreferrer" className="text-primary hover:underline">Vérifier</a>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
