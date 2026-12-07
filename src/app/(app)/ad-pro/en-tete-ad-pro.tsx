import type * as React from "react";
import type { SessionUser } from "@/lib/rbac";
import { ModuleTabs } from "@/components/shared/module-tabs";
import { visibleTabs } from "@/lib/nav-tabs";
import { EVENTS_TABS } from "@/lib/labels";

/**
 * L'EN-TÊTE DES LISTES D'AD & PRO — « Toutes les demandes » et chacun de ses onglets le lisent, et lui seul.
 *
 * LE TABLEAU DOMINE (Super Admin, 07/12/2026 : « que ce tableau prenne plus de place, réduis le reste ») — le titre du pôle,
 * ses onglets aux libellés courts et le bouton de création de la page tiennent sur UNE ligne compacte ; la ligne d'outils et
 * le tableau prennent le reste de l'écran (`liste-compacte.tsx`). Recopié page par page, cet en-tête avait dérivé : l'onglet
 * Sponsoring gardait son grand titre, sa phrase et des onglets longs repliés sur deux lignes.
 *
 * La barre d'onglets reste là (`onglets-porte.test.ts`) : elle glisse au lieu de passer à la ligne. L'onglet allumé est celui
 * de la page (`ModuleTabs` le lit dans l'adresse).
 */
export async function EnTeteAdPro({ user, action }: {
  user: SessionUser;
  /** Le bouton de création de la page (« Nouvelle demande »), en petite taille. */
  action?: React.ReactNode;
}) {
  const tabs = await visibleTabs(user, EVENTS_TABS);
  return (
    <div className="flex flex-col gap-2 lg:flex-row lg:items-center lg:gap-4">
      <h1 className="shrink-0 text-lg font-semibold tracking-tight text-foreground">Ad &amp; Pro</h1>
      <div className="min-w-0 flex-1">
        {/* LA BARRE D'ONGLETS DU PÔLE — c'est ICI que mène le menu « Ad & Pro » ; le Stock et le Catalogue promotionnels
            n'ont pas d'autre porte (§118.169). */}
        <ModuleTabs tabs={tabs} compact />
      </div>
      {action && <div className="shrink-0">{action}</div>}
    </div>
  );
}
