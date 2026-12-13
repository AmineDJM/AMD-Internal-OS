import { cn } from "@/lib/utils";
import { ETAT_CONFORMITE_LABEL, type EtatConformite } from "@/lib/promo/conformite";

const TON: Record<EtatConformite, string> = {
  NON_SOUMIS: "border-border text-muted-foreground",
  EN_CONTROLE: "border-warning/40 text-warning",
  CONFORME: "border-success/40 text-success",
  NON_CONFORME: "border-destructive/40 text-destructive",
  EXPIREE: "border-destructive/40 text-destructive",
};

/** L'état de conformité d'un support (visa et BAT, 13/12/2026) — le stock et la file de l'information médicale. */
export function BadgeConformite({ etat }: { etat: EtatConformite }) {
  return <span className={cn("inline-flex shrink-0 rounded border px-1.5 text-[0.6875rem]", TON[etat])}>{ETAT_CONFORMITE_LABEL[etat]}</span>;
}
