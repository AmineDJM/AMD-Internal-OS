import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Webmail — Adventum Pharma",
  description: "La messagerie des adresses @pharmagenedz.com et @adventumdz.com.",
  robots: { index: false, follow: false },
};

/**
 * La coque du WEBMAIL AUTONOME — volontairement nue : ni barre latérale, ni en-tête, ni menu de la plateforme.
 * Le webmail a sa propre connexion et sa propre session (module `src/modules/webmail`) ; il vit hors du groupe `(app)`.
 */
export default function WebmailLayout({ children }: { children: React.ReactNode }) {
  return <div className="min-h-[100dvh] bg-background text-foreground">{children}</div>;
}
