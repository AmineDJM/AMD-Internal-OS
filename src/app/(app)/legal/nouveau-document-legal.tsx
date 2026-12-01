"use client";

import * as React from "react";
import { Plus, Loader2, Sparkles, UploadCloud, FolderSearch, FileText, AlertCircle, Lock } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Sheet } from "@/components/ui/sheet";
import { RecordForm, type FieldDef } from "@/components/shared/create-record-button";
import { DriveExplorerSheet, type DrivePickerValue } from "@/components/drive/drive-picker";
import { lireDocumentLegalPourSaisie, documentsLegauxDejaConnus } from "@/lib/actions/legal-lecture-actions";
import type { LectureDocumentLegal } from "@/lib/pieces-lues/document-legal";
import { phraseDocumentDejaConnu, phraseFichierDejaDansLegal, type DocumentDejaConnu } from "@/lib/legal/doublons-de-depot";
import { ACCEPT_PIECES, PAGES_MAX, TAILLE_MAX_OCTETS } from "@/lib/pieces-lues/formats";
import type { ActionResult } from "@/lib/actions/types";
import { champsPreremplis, marquesAffichees, type Gardes } from "./champs-preremplis";
import { cn } from "@/lib/utils";
import { retenirAnnonce } from "@/components/shared/annonce-de-creation";

/**
 * « NOUVEAU DOCUMENT » ET « NOUVELLE FACTURE » — LA PIÈCE D'ABORD, LE FORMULAIRE ENSUITE.
 *
 * On dépose le fichier (ou on le désigne dans le Drive) ; il est lu (`lireDocumentLegalPourSaisie`) ; le formulaire
 * s'ouvre avec ce que la pièce DIT, chaque champ rempli marqué et prouvé, le reste vide. Le fichier lu est déjà joint :
 * on ne le téléverse pas deux fois. Enregistrer reste le seul geste qui écrit — par `createLegalDocument`, inchangée,
 * avec toutes ses gardes.
 *
 * Trois choses se disent AVANT la lecture ou se gardent APRÈS :
 *   • « Document confidentiel » se coche avant de lire : ses lecteurs se choisissent dans le formulaire, qui s'ouvre
 *     après — et une pièce confidentielle ne doit rien envoyer à Luna, pas même le temps de la saisie ;
 *   • changer de pièce RELIT, et ne remplace que les champs que la personne n'a pas touchés.
 *
 * PLUSIEURS FICHIERS = PLUSIEURS DOCUMENTS (Direction, 30/11/2026) : chaque fichier déposé devient son propre document,
 * lu puis enregistré l'un après l'autre (« Document 2 sur 5 »). Les annexes d'un document se joignent dans son formulaire
 * (« Pièces jointes »). AVANT toute lecture, chaque fichier est comparé à ce que Legal contient déjà (empreinte SHA-256,
 * `documentsLegauxDejaConnus`) : un fichier déjà connu est dit — avec le document qui le porte — et ne part que si la
 * personne choisit « L'ajouter quand même ». Un même fichier déposé deux fois dans le lot ne part qu'une fois.
 */

type Etape = "fichier" | "verification" | "lecture" | "saisie";

/** Un fichier du dépôt, vérifié avant d'être déclaré. */
interface FichierVerifie {
  fichier: File;
  connus: DocumentDejaConnu[];
  /** Le même fichier figure plus haut dans le lot (son nom). */
  dejaDansLeLot: string | null;
  garder: boolean;
}

const fmtTaille = (n: number) => (n >= 1024 ** 2 ? `${(n / 1024 ** 2).toFixed(1)} Mo` : `${Math.max(1, Math.ceil(n / 1024))} Ko`);

/** L'empreinte SHA-256 du fichier, calculée ici : seule elle part pour la vérification. `null` si le navigateur ne sait pas. */
async function empreinteNavigateur(f: File): Promise<string | null> {
  try {
    const h = await crypto.subtle.digest("SHA-256", await f.arrayBuffer());
    return Array.from(new Uint8Array(h), (b) => b.toString(16).padStart(2, "0")).join("");
  } catch {
    return null;
  }
}

export function NouveauDocumentLegal({
  label, title, description, fields, action, redirectBase, facture,
}: {
  label: string;
  title: string;
  description?: string;
  fields: FieldDef[];
  action: (prev: ActionResult | undefined, formData: FormData) => Promise<ActionResult>;
  redirectBase?: string;
  /** Ouvert depuis « les factures » : la nature est donnée, pas lue. */
  facture: boolean;
}) {
  const [open, setOpen] = React.useState(false);
  const [etape, setEtape] = React.useState<Etape>("fichier");
  const [confidentiel, setConfidentiel] = React.useState(false);
  const [fichiers, setFichiers] = React.useState<File[]>([]);
  const [lu, setLu] = React.useState(0);
  const [drive, setDrive] = React.useState<DrivePickerValue | null>(null);
  const [explorer, setExplorer] = React.useState(false);
  const [lecture, setLecture] = React.useState<LectureDocumentLegal | null>(null);
  const [erreur, setErreur] = React.useState<string | null>(null);
  const [gardes, setGardes] = React.useState<Gardes>({});
  const [version, setVersion] = React.useState(0);
  const [survol, setSurvol] = React.useState(false);
  const [verifies, setVerifies] = React.useState<FichierVerifie[]>([]);
  const [verification, setVerification] = React.useState<{ enCours: boolean; erreur: string | null }>({ enCours: false, erreur: null });
  /** Les fichiers à déclarer, un document chacun, et le rang de celui qui est à l'écran. */
  const [lot, setLot] = React.useState<File[]>([]);
  const [rang, setRang] = React.useState(0);
  const [enregistres, setEnregistres] = React.useState(0);
  const formRef = React.useRef<HTMLFormElement>(null);
  const touches = React.useRef<Set<string>>(new Set());
  const enLot = lot.length > 1;

  const reinitialiser = () => {
    setEtape("fichier"); setConfidentiel(false); setFichiers([]); setLu(0); setDrive(null); setLecture(null);
    setErreur(null); setGardes({}); touches.current = new Set();
    setVerifies([]); setVerification({ enCours: false, erreur: null }); setLot([]); setRang(0); setEnregistres(0);
  };
  const fermer = () => { setOpen(false); reinitialiser(); };
  // CE QUE LA CRÉATION DIT (le fournisseur ajouté à l'annuaire, l'aiguillage d'un BC…) est retenu pour la fiche qu'elle
  // ouvre : sans cela, la phrase partait avec le formulaire (`annonce-de-creation.tsx`).
  const creer = React.useCallback(async (prev: ActionResult | undefined, fd: FormData): Promise<ActionResult> => {
    const r = await action(prev, fd);
    if (r.ok && r.id && r.message) retenirAnnonce(`legal:${r.id}`, r.message);
    return r;
  }, [action]);

  /**
   * Ce que la personne a touché, relevé dans le formulaire AVANT d'en changer la pièce. Les listes (parties, lecteurs)
   * se relèvent en entier ; les fichiers ne se relèvent pas — la nouvelle pièce les remplace.
   */
  const releverGardes = (): Gardes => {
    const form = formRef.current;
    if (!form) return gardes;
    const fd = new FormData(form);
    const out: Gardes = { ...gardes };
    for (const name of touches.current) {
      const f = fields.find((x) => x.type !== "hidden" && x.name === name);
      if (!f || f.type === "file" || f.type === "drivepicker") continue;
      out[name] = f.type === "parties" || f.type === "multiselect" ? fd.getAll(name).map(String) : String(fd.get(name) ?? "");
    }
    return out;
  };

  async function lire(source: { fichier: File } | { drive: DrivePickerValue }) {
    setEtape("lecture"); setErreur(null);
    const fd = new FormData();
    if ("fichier" in source) fd.set("fichier", source.fichier);
    else fd.set("driveNodeId", source.drive.id);
    if (confidentiel) fd.set("confidentiel", "1");
    if (facture) fd.set("nature", "INVOICE");
    let r: Awaited<ReturnType<typeof lireDocumentLegalPourSaisie>>;
    try {
      r = await lireDocumentLegalPourSaisie(fd);
    } catch {
      r = { ok: false, error: "La lecture n'a pas abouti (connexion ou serveur)." };
    }
    // UNE PIÈCE ILLISIBLE N'EMPÊCHE PAS DE SAISIR : le formulaire s'ouvre, vide, la pièce jointe, et la raison dite.
    setLecture(r.ok ? r.lecture : null);
    setErreur(r.ok ? null : r.error);
    setVersion((v) => v + 1);
    setEtape("saisie");
  }

  /** Déclarer ces fichiers, un document chacun : le premier se lit tout de suite. */
  function demarrer(aDeclarer: File[]) {
    if (aDeclarer.length === 0) return;
    if (aDeclarer.length > 1) { setGardes({}); touches.current = new Set(); }
    setLot(aDeclarer); setRang(0); setEnregistres(0);
    setFichiers([aDeclarer[0]]); setLu(0); setDrive(null);
    void lire({ fichier: aDeclarer[0] });
  }

  /** Le document suivant du lot — après un enregistrement, ou quand la personne passe ce fichier. */
  function suivant(enregistre: boolean) {
    if (enregistre) setEnregistres((n) => n + 1);
    const prochain = rang + 1;
    if (prochain >= lot.length) { fermer(); return; }
    setRang(prochain); setGardes({}); touches.current = new Set();
    setFichiers([lot[prochain]]); setLu(0);
    void lire({ fichier: lot[prochain] });
  }

  async function choisirFichiers(liste: FileList | File[] | null) {
    const tous = Array.from(liste ?? []).filter((f) => f.size > 0);
    if (tous.length === 0) return;
    // Un seul fichier qui REMPLACE la pièce : les champs touchés sont gardés. Un lot repart de zéro.
    setGardes(tous.length > 1 ? {} : releverGardes());
    setDrive(null);
    setVerifies(tous.map((fichier) => ({ fichier, connus: [], dejaDansLeLot: null, garder: true })));
    setVerification({ enCours: true, erreur: null });
    setEtape("verification");

    const empreintes = await Promise.all(tous.map(empreinteNavigateur));
    let connus: Record<string, DocumentDejaConnu[]> = {};
    let echec: string | null = null;
    try {
      const r = await documentsLegauxDejaConnus(empreintes.filter((e): e is string => Boolean(e)));
      if (r.ok) connus = r.connus; else echec = r.error;
    } catch {
      echec = "connexion ou serveur.";
    }
    const vus = new Map<string, string>();
    const items: FichierVerifie[] = tous.map((fichier, i) => {
      const e = empreintes[i];
      const deja = e ? connus[e] ?? [] : [];
      const dejaDansLeLot = e ? vus.get(e) ?? null : null;
      if (e && !vus.has(e)) vus.set(e, fichier.name);
      return { fichier, connus: deja, dejaDansLeLot, garder: deja.length === 0 && !dejaDansLeLot };
    });
    setVerifies(items);
    setVerification({ enCours: false, erreur: echec });
    // UN SEUL FICHIER, INCONNU, VÉRIFIÉ : rien à demander, on lit tout de suite (le geste d'avant, sans détour).
    if (items.length === 1 && items[0].garder && !echec) demarrer([items[0].fichier]);
  }

  const basculer = (i: number, garder: boolean) => setVerifies((v) => v.map((x, j) => (j === i ? { ...x, garder } : x)));
  const aDeclarer = verifies.filter((v) => v.garder).map((v) => v.fichier);

  function choisirDrive(v: DrivePickerValue) {
    setExplorer(false);
    setGardes(releverGardes());
    setDrive(v); setFichiers([]); setLu(0);
    if (v.isFolder) {
      // UN DOSSIER SE RÉFÉRENCE, il ne se lit pas : le formulaire s'ouvre, le lien posé.
      setLecture(null); setErreur(null); setVersion((x) => x + 1); setEtape("saisie");
      return;
    }
    void lire({ drive: v });
  }

  function changerDePiece() {
    setGardes(releverGardes());
    setEtape("fichier");
  }

  const sansFichier = () => { setLecture(null); setErreur(null); setFichiers([]); setDrive(null); setVersion((v) => v + 1); setEtape("saisie"); };

  const p = lecture?.prerempli ?? null;
  const champs = champsPreremplis(fields, p, gardes, confidentiel);
  const marques = marquesAffichees(p, gardes);
  const remplis = Object.keys(marques).length;
  const nomLu = drive && !drive.isFolder ? drive.name : fichiers[lu]?.name ?? null;

  const entete = etape === "saisie" && (nomLu || drive) ? (
    <div className={cn("mb-4 space-y-2 rounded-lg border p-3 text-sm", lecture ? "border-luna/30 bg-luna-soft" : "border-border bg-secondary/40")}>
      {enLot && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/60 pb-2">
          <span className="font-medium">
            Document {rang + 1} sur {lot.length}
            {enregistres > 0 && <span className="font-normal text-muted-foreground"> · {enregistres} déjà enregistré{enregistres > 1 ? "s" : ""}</span>}
          </span>
          <Button type="button" size="sm" variant="ghost" onClick={() => suivant(false)}>
            {rang + 1 < lot.length ? "Passer ce fichier" : "Passer et terminer"}
          </Button>
        </div>
      )}
      {lecture ? (
        <p className="flex items-start gap-1.5">
          <Sparkles className="mt-0.5 h-4 w-4 shrink-0 text-luna" />
          <span>
            <strong className="font-medium">{lecture.phrase}</strong>{" "}
            {remplis > 0
              ? `${remplis} champ${remplis > 1 ? "s" : ""} rempli${remplis > 1 ? "s" : ""} depuis la pièce — vérifiez-les avant d'enregistrer ; les autres sont à compléter.`
              : "Rien n'a pu être repris de la pièce : complétez le formulaire."}
          </span>
        </p>
      ) : erreur ? (
        <p className="flex items-start gap-1.5 text-foreground">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-warning" />
          <span>La pièce n&apos;a pas pu être lue : {erreur} Elle reste jointe ; complétez le formulaire.</span>
        </p>
      ) : drive?.isFolder ? (
        <p className="text-muted-foreground">Un dossier du Drive se référence, il ne se lit pas : complétez le formulaire.</p>
      ) : null}
      {p?.montantConflit && <p className="text-xs text-warning">{p.montantConflit}</p>}
      {lecture?.coupe && <p className="text-xs text-muted-foreground">{lecture.coupe}</p>}
      <div className="flex flex-wrap items-center gap-2">
        {fichiers.map((f, i) => (
          <span key={`${f.name}-${i}`} className="inline-flex max-w-full items-center gap-1.5 rounded-md border border-border bg-background px-2 py-1 text-xs">
            <FileText className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
            <span className="truncate">{f.name}</span>
            <span className="shrink-0 text-muted-foreground">· lue, jointe</span>
          </span>
        ))}
        {drive && (
          <span className="inline-flex max-w-full items-center gap-1.5 rounded-md border border-border bg-background px-2 py-1 text-xs">
            <FolderSearch className="h-3.5 w-3.5 shrink-0 text-muted-foreground" /><span className="truncate">{drive.name}</span>
            <span className="shrink-0 text-muted-foreground">· Drive, référencé</span>
          </span>
        )}
        {!enLot && <Button type="button" size="sm" variant="outline" onClick={changerDePiece}>Changer de pièce</Button>}
      </div>
    </div>
  ) : null;

  return (
    <>
      <Button onClick={() => setOpen(true)}>
        <Plus className="h-4 w-4" />
        {label}
      </Button>

      <Sheet open={open} onClose={() => etape !== "lecture" && fermer()} title={title} description={description} width="lg">
        {etape === "fichier" && (
          <div className="space-y-4">
            <label
              htmlFor="nouveau-doc-piece"
              onDragOver={(e) => { e.preventDefault(); setSurvol(true); }}
              onDragLeave={() => setSurvol(false)}
              onDrop={(e) => { e.preventDefault(); setSurvol(false); void choisirFichiers(e.dataTransfer.files); }}
              className={cn(
                "flex cursor-pointer flex-col items-center gap-2 rounded-xl border-2 border-dashed px-4 py-10 text-center transition-colors",
                survol ? "border-luna bg-luna-soft" : "border-luna/30 bg-luna-soft/60 hover:border-luna/60",
              )}
            >
              <UploadCloud className="h-7 w-7 text-luna" />
              <span className="text-sm font-medium">Déposez une ou plusieurs pièces ici, ou cliquez pour les choisir</span>
              <span className="text-xs text-muted-foreground">Le formulaire se remplira avec ce qu&apos;elle contient. Vous pourrez tout corriger.</span>
              <span className="text-xs text-muted-foreground">Plusieurs fichiers : un document chacun, déclarés l&apos;un après l&apos;autre. Un fichier déjà dans Legal vous est signalé avant.</span>
              <span className="text-xs text-muted-foreground">PDF, scan ou photo, Word, Excel · {fmtTaille(TAILLE_MAX_OCTETS)} et {PAGES_MAX} pages lues au plus</span>
              <input
                id="nouveau-doc-piece" type="file" multiple accept={ACCEPT_PIECES} className="sr-only"
                onChange={(e) => { void choisirFichiers(e.target.files); e.target.value = ""; }}
              />
            </label>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <Button type="button" variant="outline" onClick={() => setExplorer(true)}>
                <FolderSearch className="h-4 w-4" /> …ou un fichier du Drive
              </Button>
              <button type="button" onClick={sansFichier} className="text-sm text-primary underline-offset-2 hover:underline">
                Saisir sans fichier
              </button>
            </div>

            <label htmlFor="nouveau-doc-confidentiel" className="flex items-start gap-2.5 rounded-lg border border-border p-3 text-sm">
              <input
                id="nouveau-doc-confidentiel" type="checkbox" checked={confidentiel}
                onChange={(e) => setConfidentiel(e.target.checked)} className="mt-0.5 h-4 w-4 rounded border-input"
              />
              <span>
                <span className="flex items-center gap-1.5 font-medium"><Lock className="h-3.5 w-3.5" /> Document confidentiel</span>
                <span className="block text-xs text-muted-foreground">
                  Lecture locale seulement : rien n&apos;est envoyé à Luna. Vous choisirez ses lecteurs à l&apos;étape suivante.
                </span>
              </span>
            </label>

            {explorer && <DriveExplorerSheet onClose={() => setExplorer(false)} onPick={choisirDrive} />}
          </div>
        )}

        {etape === "verification" && (
          verification.enCours ? (
            <div className="flex flex-col items-center gap-3 py-12 text-center" role="status">
              <Loader2 className="h-6 w-6 animate-spin text-luna" />
              <p className="text-sm font-medium">
                Vérification de {verifies.length > 1 ? `${verifies.length} fichiers` : `« ${verifies[0]?.fichier.name ?? "la pièce"} »`}…
              </p>
              <p className="max-w-sm text-xs text-muted-foreground">Le fichier est-il déjà dans Legal ? Seule son empreinte est comparée : rien n&apos;est encore envoyé.</p>
            </div>
          ) : (
            <div className="space-y-4">
              <p className="text-sm">
                {verifies.length > 1
                  ? <>{verifies.length} fichiers : <strong className="font-medium">chacun deviendra son propre document</strong>, lu puis enregistré l&apos;un après l&apos;autre.</>
                  : "Vérifiez ce fichier avant de le déclarer."}
              </p>
              {verification.erreur && (
                <p className="flex items-start gap-1.5 rounded-lg border border-warning/40 bg-warning/10 p-2.5 text-xs">
                  <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-warning" />
                  <span>La recherche des fichiers déjà dans Legal n&apos;a pas abouti ({verification.erreur}) Vous pouvez continuer : vérifiez vous-même la liste.</span>
                </p>
              )}
              <ul className="space-y-2">
                {verifies.map((v, i) => {
                  const signale = v.connus.length > 0 || v.dejaDansLeLot;
                  return (
                    <li key={`${v.fichier.name}-${i}`} className={cn("space-y-2 rounded-lg border p-3 text-sm", signale ? "border-warning/50 bg-warning/5" : "border-border", !v.garder && "opacity-70")}>
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="flex min-w-0 items-center gap-1.5">
                          <FileText className="h-4 w-4 shrink-0 text-muted-foreground" />
                          <span className={cn("truncate font-medium", !v.garder && "line-through")}>{v.fichier.name}</span>
                          <span className="shrink-0 text-xs text-muted-foreground">· {fmtTaille(v.fichier.size)}</span>
                        </span>
                        {!signale && (
                          <button type="button" onClick={() => basculer(i, !v.garder)} className="text-xs text-primary underline-offset-2 hover:underline">
                            {v.garder ? "Retirer" : "Remettre"}
                          </button>
                        )}
                      </div>
                      {v.connus.length > 0 && (
                        <div className="space-y-1 text-xs">
                          <p className="flex items-start gap-1.5 font-medium">
                            <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-warning" /> {phraseFichierDejaDansLegal(v.connus)}
                          </p>
                          <ul className="space-y-0.5 pl-5">
                            {v.connus.map((d) => (
                              <li key={d.id}>
                                <a href={`/legal/${d.id}`} target="_blank" rel="noreferrer" className="text-primary underline-offset-2 hover:underline [overflow-wrap:anywhere]">
                                  {phraseDocumentDejaConnu(d)}
                                </a>
                              </li>
                            ))}
                          </ul>
                        </div>
                      )}
                      {v.dejaDansLeLot && (
                        <p className="flex items-start gap-1.5 text-xs font-medium">
                          <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-warning" /> Même fichier que « {v.dejaDansLeLot} », déjà dans ce dépôt.
                        </p>
                      )}
                      {signale && (
                        <div className="flex flex-wrap gap-2">
                          <Button type="button" size="sm" variant={v.garder ? "primary" : "outline"} onClick={() => basculer(i, true)}>L&apos;ajouter quand même</Button>
                          <Button type="button" size="sm" variant={v.garder ? "outline" : "secondary"} onClick={() => basculer(i, false)}>Ne pas l&apos;ajouter</Button>
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <Button type="button" variant="outline" onClick={() => setEtape("fichier")}>Choisir d&apos;autres fichiers</Button>
                <Button type="button" disabled={aDeclarer.length === 0} onClick={() => demarrer(aDeclarer)}>
                  {aDeclarer.length === 0 ? "Aucun fichier à déclarer" : aDeclarer.length === 1 ? "Déclarer ce document" : `Déclarer les ${aDeclarer.length} documents`}
                </Button>
              </div>
            </div>
          )
        )}

        {etape === "lecture" && (
          <div className="flex flex-col items-center gap-3 py-12 text-center" role="status">
            <Loader2 className="h-6 w-6 animate-spin text-luna" />
            <p className="text-sm font-medium">
              {enLot && <span className="block text-xs font-normal text-muted-foreground">Document {rang + 1} sur {lot.length}</span>}
              Lecture de « {nomLu ?? "la pièce"} »…
            </p>
            <p className="max-w-sm text-xs text-muted-foreground">
              {confidentiel
                ? "Lecture locale : texte, en-tête, montants et identifiants. Rien n'est envoyé à Luna."
                : "Texte, en-tête, montants et identifiants, puis nature, titre et résumé par Luna quand la lecture des pièces est ouverte. Une pièce déjà lue s'ouvre tout de suite."}
            </p>
          </div>
        )}

        {etape === "saisie" && (
          <RecordForm
            key={version}
            fields={champs}
            action={creer}
            // EN LOT, on reste dans le volet : le document enregistré, le suivant se lit (la liste se rafraîchit dessous).
            redirectBase={enLot ? undefined : redirectBase}
            marques={marques}
            // LA PIÈCE LUE EN PREMIER : la garde des factures en double compare la première pièce jointe.
            fichiersInitiaux={fichiers.length > 0 ? { attachment: [fichiers[lu], ...fichiers.filter((_, i) => i !== lu)] } : undefined}
            drivesInitiaux={drive ? { driveNodeId: drive } : undefined}
            entete={entete}
            formRef={formRef}
            onTouched={(name) => { touches.current.add(name); }}
            onDone={enLot ? () => suivant(true) : fermer}
            onCancel={fermer}
          />
        )}
      </Sheet>
    </>
  );
}
