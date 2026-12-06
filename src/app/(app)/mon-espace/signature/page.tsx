import { requireUser } from "@/lib/session";
import { PageHeader } from "@/components/shared/page-header";
import { BackLink } from "@/components/shared/back-link";
import { etatVisuels } from "@/lib/signature-en-ligne/visuels";
import { MaSignature } from "./ma-signature";

export const dynamic = "force-dynamic";
export const metadata = { title: "Ma signature — AMD Internal OS" };

/**
 * MA SIGNATURE (Direction, 15/11/2026) — ce que chaque signataire de bons de commande prépare UNE fois : l'image de sa
 * signature et celle de son cachet. Ensuite, signer un BC tient en un geste : relire, mot de passe (plus de code
 * d'application depuis le 06/12/2026).
 */
export default async function MaSignaturePage() {
  const user = await requireUser();
  const visuels = await etatVisuels(user.id);
  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <BackLink href="/mon-espace">Mon espace</BackLink>
      <PageHeader
        title="Ma signature"
        description="Pour signer et cacheter les bons de commande en ligne. Vous le préparez une fois ; au moment de signer, on vous redemandera votre mot de passe."
      />
      <MaSignature
        vueExacte={Boolean(user.impersonatedBy)}
        signature={visuels.SIGNATURE?.toISOString() ?? null}
        cachet={visuels.CACHET?.toISOString() ?? null}
      />
    </div>
  );
}
