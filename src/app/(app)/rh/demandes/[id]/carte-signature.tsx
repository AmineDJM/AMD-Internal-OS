import Link from "next/link";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import type { CurrentUser } from "@/lib/session";
import { etatVisuels } from "@/lib/signature-en-ligne/visuels";
import { CHEMIN_MA_SIGNATURE } from "@/lib/signature-en-ligne/partage";
import { formatDateTime } from "@/lib/utils";
import { estSuperAdminRh, etatSignatureDemandeRh, peutSignerDocumentsRh, signatairesRhPossibles, societeDeLaDemandeRh } from "@/modules/rh/api";
import { estSigneEnLigne, PHRASE_AUCUN_SIGNATAIRE_RH } from "@/modules/rh/partage";
import { SignerDocumentRh } from "./signature-demande";

/**
 * LA CARTE « SIGNATURE » D'UNE DEMANDE RH (Direction, 20/12/2026) — ce que dit la fiche du document à signer :
 * « À signer par X » (et, pour X — ou le Super Admin, en suppléance —, de quoi signer), « Signé par X le … » une fois fait.
 * Sans personne qui tienne le droit, elle le dit et nomme où l'attribuer ; sans signature ou cachet déposés, elle mène à
 * Mon espace › Ma signature. Rien ne s'affiche pour une demande qui ne produit pas de document signé en ligne.
 */
export async function CarteSignature({ requestId, type, user }: { requestId: string; type: string; user: CurrentUser }) {
  const etat = await etatSignatureDemandeRh(requestId);
  if (!etat.attente && !etat.signee && !estSigneEnLigne(type)) return null;
  const aucunDesigne = !etat.signee && !(await signatairesRhPossibles(await societeDeLaDemandeRh(requestId))).some((s) => s.designe);
  const a = etat.attente;
  const superAdmin = estSuperAdminRh(user);
  const peutSignerIci = Boolean(a && peutSignerDocumentsRh(user) && (a.signataireId === user.id || superAdmin));
  const visuels = peutSignerIci ? await etatVisuels(user.id) : null;
  const visuelsManquants = visuels ? !visuels.SIGNATURE || !visuels.CACHET : false;

  return (
    <Card id="signature">
      <CardHeader><CardTitle className="text-base">Signature</CardTitle></CardHeader>
      <CardContent className="space-y-3 text-sm">
        {a ? (
          <>
            <p className="[overflow-wrap:anywhere]">
              <span className="font-medium">À signer par {a.signataireNom}</span>
              {a.signataireFonction ? <span className="text-muted-foreground"> — {a.signataireFonction}</span> : null}
              <span className="text-muted-foreground"> · depuis le {formatDateTime(a.depuis)}</span>
            </p>
            <p className="text-xs text-muted-foreground">Le salarié reçoit « {a.documentNom} » une fois signé et cacheté en ligne.</p>
            {peutSignerIci ? (
              visuelsManquants ? (
                <p className="text-sm text-warning [overflow-wrap:anywhere]">
                  Déposez d&apos;abord votre signature et votre cachet :{" "}
                  <Link href={CHEMIN_MA_SIGNATURE} className="font-medium text-primary hover:underline">Mon espace › Signature</Link>.
                </p>
              ) : (
                <SignerDocumentRh requestId={requestId} documentId={a.documentId} suppleanceDe={a.signataireId === user.id ? null : a.signataireNom} />
              )
            ) : (
              <p className="text-muted-foreground [overflow-wrap:anywhere]">
                Seul(e) {a.signataireNom} peut le signer — ou le Super Admin, en suppléance. Pour changer de signataire, régénérez le document.
              </p>
            )}
          </>
        ) : etat.signee ? (
          <p className="[overflow-wrap:anywhere]">
            <span className="font-medium">Signé par {etat.signee.signataireNom}</span>
            <span className="text-muted-foreground"> — {etat.signee.titre} · le {formatDateTime(etat.signee.le)} · empreinte {etat.signee.empreinte.slice(0, 8)}</span>
          </p>
        ) : (
          <p className="text-muted-foreground">Le document généré sera signé et cacheté en ligne avant d&apos;être remis au salarié.</p>
        )}
        {aucunDesigne && <p className="text-xs text-warning [overflow-wrap:anywhere]">{PHRASE_AUCUN_SIGNATAIRE_RH}</p>}
      </CardContent>
    </Card>
  );
}
