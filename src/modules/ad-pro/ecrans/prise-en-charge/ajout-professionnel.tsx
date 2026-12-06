"use client";

import * as React from "react";
import { Loader2, UserPlus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { listBeneficiaryRefs } from "../../actions-congres-beneficiaires";
import { filtrerAnnuaire, PLAFOND_MENU } from "./filtrer-annuaire";

/** Un praticien de l'annuaire proposé au choix (`careDirectoryOptions`). */
export interface EntreeAnnuaire { id: string; name: string; specialty: string | null; institution: string | null }

const CHAMP = "mt-1 w-full min-w-0 rounded-lg border border-border bg-background px-2.5 py-1.5 text-base outline-none focus:border-primary/60 sm:text-sm";

/**
 * AJOUTER UN PROFESSIONNEL — depuis l'annuaire (menu AVEC RECHERCHE), en créant son profil de médecin, ou en profil
 * libre. Les trois écrivent la MÊME ligne (`addCareBeneficiary`) : un professionnel PROPOSÉ, que la Direction Marketing
 * accepte ou refuse. Le même formulaire sert la liste des professionnels de la fiche et le dossier détaillé d'avant.
 */
export function AddBeneficiaryForm({ scope, requestId, directory, busy, onCancel, onSubmit }: {
  scope: string; requestId: string; directory: EntreeAnnuaire[]; busy: boolean;
  onCancel: () => void; onSubmit: (f: FormData) => void;
}) {
  const [mode, setMode] = React.useState<"directory" | "new" | "free">("directory");
  const [q, setQ] = React.useState("");
  const [refs, setRefs] = React.useState<{ specialties: { id: string; name: string }[]; institutions: { id: string; name: string; wilaya: string | null }[] } | null>(null);
  React.useEffect(() => {
    if (mode !== "new" || refs) return;
    listBeneficiaryRefs().then((r) => setRefs({ specialties: r.specialties, institutions: r.institutions })).catch(() => setRefs({ specialties: [], institutions: [] }));
  }, [mode, refs]);
  const filtres = filtrerAnnuaire(directory, q);
  return (
    <form onSubmit={(e) => { e.preventDefault(); onSubmit(new FormData(e.currentTarget)); }} className="space-y-2">
      <input type="hidden" name="scope" value={scope} />
      <input type="hidden" name="requestId" value={requestId} />
      {mode === "new" && <input type="hidden" name="createDoctor" value="on" />}

      <div className="flex flex-wrap gap-2">
        {(["directory", "new", "free"] as const).map((m) => (
          <button
            key={m} type="button" onClick={() => setMode(m)}
            className={`min-h-9 rounded-lg border px-2.5 py-1 text-xs transition sm:min-h-0 ${mode === m ? "border-primary bg-primary/10 font-medium" : "border-border text-muted-foreground hover:bg-secondary"}`}
          >
            {m === "directory" ? "Depuis l'annuaire" : m === "new" ? "Nouveau médecin" : "Profil libre"}
          </button>
        ))}
      </div>

      {mode === "directory" && (
        <div className="space-y-1.5">
          <label className="block text-xs">
            Rechercher un praticien
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Nom, spécialité, établissement…" className={CHAMP} />
          </label>
          <label className="block text-xs">
            Praticien
            <select name="doctorId" required className={CHAMP}>
              <option value="">{filtres.length ? "Choisir…" : "Aucun praticien ne correspond"}</option>
              {filtres.map((d) => (
                <option key={d.id} value={d.id}>{d.name}{d.specialty ? ` — ${d.specialty}` : ""}{d.institution ? ` (${d.institution})` : ""}</option>
              ))}
            </select>
          </label>
          {filtres.length >= PLAFOND_MENU && <p className="text-[0.6875rem] text-muted-foreground">Les {PLAFOND_MENU} premiers résultats seulement — précisez la recherche.</p>}
        </div>
      )}
      {mode === "new" && (
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <label className="text-xs sm:col-span-2">Nom du médecin<input name="doctorName" required placeholder="Dr …" className={CHAMP} /></label>
          <label className="text-xs">Spécialité
            <select name="specialtyId" defaultValue="" className={CHAMP}><option value="">—</option>{(refs?.specialties ?? []).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select>
          </label>
          <label className="text-xs">Secteur
            <select name="sector" defaultValue="" className={CHAMP}><option value="">—</option><option value="HOSPITAL">Hospitalier</option><option value="LIBERAL">Libéral</option><option value="BOTH">Les deux</option></select>
          </label>
          <label className="text-xs sm:col-span-2">Établissement
            <select name="institutionId" defaultValue="" className={CHAMP}><option value="">—</option>{(refs?.institutions ?? []).map((x) => <option key={x.id} value={x.id}>{x.name}{x.wilaya ? ` · ${x.wilaya}` : ""}</option>)}</select>
          </label>
        </div>
      )}
      {mode === "free" && (
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <label className="text-xs">Prénom<input name="firstName" className={CHAMP} /></label>
          <label className="text-xs">Nom<input name="lastName" required className={CHAMP} /></label>
          <label className="text-xs sm:col-span-2">Établissement<input name="institution" placeholder="CHU Mustapha…" className={CHAMP} /></label>
        </div>
      )}
      <label className="block text-xs">Qualité<input name="jobTitle" placeholder="Orateur, invité, chef de service…" className={CHAMP} /></label>

      <div className="flex flex-col gap-2 sm:flex-row">
        <Button size="sm" type="submit" className="w-full sm:w-auto" disabled={busy}>
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <UserPlus className="h-4 w-4" />} {mode === "new" ? "Créer et ajouter" : "Ajouter"}
        </Button>
        <Button size="sm" type="button" variant="outline" className="w-full sm:w-auto" onClick={onCancel}>Annuler</Button>
      </div>
    </form>
  );
}
