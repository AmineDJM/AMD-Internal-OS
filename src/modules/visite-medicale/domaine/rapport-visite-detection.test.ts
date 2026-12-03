import { describe, expect, it } from "vitest";
import { RETARD_TACHE_MS, diagnostiquerDetectionPv, phraseBandeauSuperviseur, type FaitsDetectionPv } from "./rapport-visite";

/**
 * LE DIAGNOSTIC DE LA DÉTECTION PV (lot 2 du plan CRM & délégués) — une cause par porte, dans l'ordre où la tâche
 * s'arrête elle-même, et RIEN à dire quand elle tourne.
 */
const MAINTENANT = new Date("2026-12-03T16:00:00Z");
const ilYA = (ms: number) => new Date(MAINTENANT.getTime() - ms);

const enService = (): FaitsDetectionPv => ({
  interrupteurCoupe: false, basculeActive: true, configuree: true,
  tache: { dernierFinA: ilYA(60_000), dernierStatut: "OK", dernierMessage: "0 examiné(s), 0 lu(s), 0 à signaler, 0 échec(s)", executeur: "web" },
  enAttente: 0, enEchec: 0, derniereAnalyse: null,
});

const cause = (f: FaitsDetectionPv) => {
  const e = diagnostiquerDetectionPv(f, MAINTENANT);
  return e.disponible ? null : e.cause;
};

describe("diagnostiquerDetectionPv", () => {
  it("en service : la tâche a tourné il y a une minute, rien d'échoué — même sans rapport à lire (la production du 03/12)", () => {
    expect(diagnostiquerDetectionPv(enService(), MAINTENANT)).toEqual({ disponible: true });
    // Des rapports qui ATTENDENT ne sont pas une panne : la tâche les lit dix par minute.
    expect(cause({ ...enService(), enAttente: 25 })).toBeNull();
  });

  it("chaque porte fermée a sa cause", () => {
    expect(cause({ ...enService(), interrupteurCoupe: true })).toBe("INTERRUPTEUR");
    expect(cause({ ...enService(), basculeActive: false })).toBe("BASCULE");
    expect(cause({ ...enService(), configuree: false })).toBe("CLE");
    expect(cause({ ...enService(), tache: null })).toBe("TACHE_ARRETEE");
    expect(cause({ ...enService(), tache: { ...enService().tache!, dernierFinA: ilYA(RETARD_TACHE_MS + 60_000) } })).toBe("TACHE_ARRETEE");
    expect(cause({ ...enService(), tache: { ...enService().tache!, dernierStatut: "IGNOREE", dernierMessage: "IA non configurée sur ce serveur", executeur: "worker" } })).toBe("TACHE_IGNOREE");
    expect(cause({ ...enService(), tache: { ...enService().tache!, dernierStatut: "ECHEC" } })).toBe("TACHE_EN_ECHEC");
    expect(cause({ ...enService(), enEchec: 2 })).toBe("LECTURES_EN_ECHEC");
  });

  it("la PREMIÈRE porte fermée l'emporte, comme dans la tâche", () => {
    expect(cause({ ...enService(), interrupteurCoupe: true, basculeActive: false, configuree: false, tache: null, enEchec: 3 })).toBe("INTERRUPTEUR");
    expect(cause({ ...enService(), basculeActive: false, configuree: false })).toBe("BASCULE");
    expect(cause({ ...enService(), configuree: false, tache: null })).toBe("CLE");
    expect(cause({ ...enService(), tache: null, enEchec: 1 })).toBe("TACHE_ARRETEE");
  });

  it("dix minutes sans passage tout juste : encore en service ; au-delà, arrêtée", () => {
    expect(cause({ ...enService(), tache: { ...enService().tache!, dernierFinA: ilYA(RETARD_TACHE_MS) } })).toBeNull();
    expect(cause({ ...enService(), tache: { ...enService().tache!, dernierFinA: ilYA(RETARD_TACHE_MS + 1) } })).toBe("TACHE_ARRETEE");
  });

  it("la raison dit ce qui manque, en clair — y compris le processus qui s'est abstenu (une clé absente du seul worker)", () => {
    const e = diagnostiquerDetectionPv(
      { ...enService(), tache: { ...enService().tache!, dernierStatut: "IGNOREE", dernierMessage: "IA non configurée sur ce serveur", executeur: "worker" } },
      MAINTENANT,
    );
    expect(e.disponible).toBe(false);
    if (e.disponible) return;
    expect(e.raison).toBe("la tâche s'est abstenue à son dernier passage (worker) : IA non configurée sur ce serveur");
    const arretee = diagnostiquerDetectionPv({ ...enService(), tache: { ...enService().tache!, dernierFinA: ilYA(3 * 3_600_000) } }, MAINTENANT);
    expect(arretee.disponible ? "" : arretee.raison).toBe("la tâche qui lit les comptes rendus n'a pas tourné depuis 3 h");
    const echecs = diagnostiquerDetectionPv({ ...enService(), enEchec: 1 }, MAINTENANT);
    expect(echecs.disponible ? "" : echecs.raison).toBe("1 compte rendu n'a pas pu être lu par l'IA (nouvel essai toutes les heures)");
  });

  it("le bandeau du superviseur dit la cause et ce qu'elle change pour lui", () => {
    const e = diagnostiquerDetectionPv({ ...enService(), basculeActive: false }, MAINTENANT);
    if (e.disponible) throw new Error("attendu indisponible");
    expect(phraseBandeauSuperviseur(e)).toBe(
      "Détection IA indisponible : la détection « Visite médicale — pharmacovigilance » est coupée dans Admin › IA. "
      + "Les possibles cas de pharmacovigilance ne sont pas relevés : lisez chaque compte rendu.",
    );
  });
});
