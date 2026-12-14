import { describe, expect, it } from "vitest";
import {
  decouperJournee, etatDeLaSalle, heureAlger, instantAlger, jourAlger, joursDeLaSemaine, libelleDuree, libelleEtat,
  lireCreneauSaisi, lireReglesSalle, messageConflit, refusDuCreneau, REGLES_SALLE_PAR_DEFAUT, seChevauchent,
  type ReservationLue,
} from "./planning";

/** La réservation de la salle de réunion (14/12/2026) — les règles pures, sans base. */

const R = REGLES_SALLE_PAR_DEFAUT;
// Jeudi 17 décembre 2026, 09:00 à Alger (08:00 UTC).
const MAINTENANT = new Date("2026-12-17T08:00:00Z");
const c = (jour: string, debut: string, fin: string) => lireCreneauSaisi(`${jour}T${debut}`, fin)!;
const resa = (id: string, jour: string, debut: string, fin: string, parNom = "Imene B.", objet = "Comité"): ReservationLue => ({
  id, ...c(jour, debut, fin), objet, participants: null, reserveParId: `u-${id}`, parNom,
});

describe("salle de réunion — l'heure d'Algérie (Africa/Algiers)", () => {
  it("lit et écrit l'heure locale comme le fuseau Africa/Algiers, hiver comme été (pas d'heure d'été)", () => {
    for (const iso of ["2026-12-17T08:00:00Z", "2027-07-15T08:00:00Z", "2027-03-28T23:30:00Z"]) {
      const d = new Date(iso);
      const intl = new Intl.DateTimeFormat("en-GB", { timeZone: "Africa/Algiers", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(d);
      const jour = new Intl.DateTimeFormat("sv-SE", { timeZone: "Africa/Algiers" }).format(d);
      expect(heureAlger(d)).toBe(intl);
      expect(jourAlger(d)).toBe(jour);
    }
    expect(instantAlger("2026-12-17", 10 * 60)!.toISOString()).toBe("2026-12-17T09:00:00.000Z");
    expect(instantAlger("2026-02-31")).toBeNull();
  });

  it("une saisie « 10:00 → 11:00 » est l'heure d'Alger ; une date qui n'existe pas est illisible", () => {
    const x = c("2026-12-20", "10:00", "11:00");
    expect(x.debut.toISOString()).toBe("2026-12-20T09:00:00.000Z");
    expect(x.fin.toISOString()).toBe("2026-12-20T10:00:00.000Z");
    expect(lireCreneauSaisi("2026-02-31T10:00", "11:00")).toBeNull();
    expect(lireCreneauSaisi("demain", "11:00")).toBeNull();
  });

  it("la semaine va du dimanche au samedi", () => {
    expect(joursDeLaSemaine("2026-12-17")).toEqual(["2026-12-13", "2026-12-14", "2026-12-15", "2026-12-16", "2026-12-17", "2026-12-18", "2026-12-19"]);
  });
});

describe("salle de réunion — les règles d'un créneau", () => {
  it("un créneau dans les heures, à venir, de durée raisonnable passe", () => {
    expect(refusDuCreneau(c("2026-12-17", "10:00", "11:00"), R, MAINTENANT)).toBeNull();
  });

  it("refuse la fin avant le début et la durée nulle", () => {
    expect(refusDuCreneau(c("2026-12-17", "11:00", "10:00"), R, MAINTENANT)).toMatch(/fin \(10:00\) précède l'heure de début \(11:00\)/);
    expect(refusDuCreneau(c("2026-12-17", "10:00", "10:00"), R, MAINTENANT)).toMatch(/durée est nulle/);
  });

  it("refuse une réservation dans le passé, même de quelques minutes", () => {
    expect(refusDuCreneau(c("2026-12-17", "08:55", "10:00"), R, MAINTENANT)).toMatch(/dans le passé/);
    expect(refusDuCreneau(c("2026-12-16", "10:00", "11:00"), R, MAINTENANT)).toMatch(/dans le passé/);
  });

  it("refuse hors des heures et des jours d'ouverture (vendredi, samedi par défaut)", () => {
    expect(refusDuCreneau(c("2026-12-17", "17:30", "18:30"), R, MAINTENANT)).toMatch(/de 08:00 à 18:00/);
    expect(refusDuCreneau(c("2026-12-20", "07:30", "09:00"), R, MAINTENANT)).toMatch(/en sort/);
    expect(refusDuCreneau(c("2026-12-18", "10:00", "11:00"), R, MAINTENANT)).toMatch(/pas le vendredi/);
    expect(refusDuCreneau(c("2026-12-19", "10:00", "11:00"), R, MAINTENANT)).toMatch(/pas le samedi/);
    // Jusqu'à la fermeture pile : permis.
    expect(refusDuCreneau(c("2026-12-17", "17:00", "18:00"), R, MAINTENANT)).toBeNull();
  });

  it("refuse une durée hors bornes et un horizon trop lointain", () => {
    expect(refusDuCreneau(c("2026-12-17", "10:00", "14:30"), R, MAINTENANT)).toMatch(/au plus 4 h \(demandé : 4 h 30\)/);
    expect(refusDuCreneau(c("2026-12-17", "10:00", "14:00"), R, MAINTENANT)).toBeNull();
    expect(refusDuCreneau(c("2026-12-17", "10:00", "10:10"), R, MAINTENANT)).toMatch(/au moins 15 min/);
    expect(refusDuCreneau(c("2028-01-09", "10:00", "11:00"), R, MAINTENANT)).toMatch(/365 jours à l'avance/);
  });

  it("les règles se règlent par l'environnement ; une valeur illisible garde le défaut", () => {
    const r = lireReglesSalle({ SALLES_HEURE_OUVERTURE: "07:30", SALLES_HEURE_FERMETURE: "20:00", SALLES_DUREE_MAX_MINUTES: "120", SALLES_JOURS_OUVERTS: "0,1,2,3,4,6" });
    expect(r).toMatchObject({ ouverture: 450, fermeture: 1200, dureeMaxMinutes: 120, joursOuverts: [0, 1, 2, 3, 4, 6] });
    expect(refusDuCreneau(c("2026-12-19", "07:30", "09:00"), r, MAINTENANT)).toBeNull();
    expect(refusDuCreneau(c("2026-12-17", "10:00", "12:30"), r, MAINTENANT)).toMatch(/au plus 2 h/);
    expect(lireReglesSalle({ SALLES_HEURE_OUVERTURE: "19:00", SALLES_HEURE_FERMETURE: "08:00", SALLES_JOURS_OUVERTS: "lundi", SALLES_DUREE_MAX_MINUTES: "abc" }))
      .toEqual(R);
  });
});

describe("salle de réunion — chevauchement, état, journée", () => {
  it("bout à bout ne chevauche pas ; une minute de trop, si", () => {
    expect(seChevauchent(c("2026-12-17", "10:00", "11:00"), c("2026-12-17", "11:00", "12:00"))).toBe(false);
    expect(seChevauchent(c("2026-12-17", "10:00", "11:01"), c("2026-12-17", "11:00", "12:00"))).toBe(true);
    expect(seChevauchent(c("2026-12-17", "10:00", "12:00"), c("2026-12-17", "10:30", "11:00"))).toBe(true);
  });

  it("le refus dit quel créneau est pris et par qui", () => {
    expect(messageConflit("Salle de réunion", [resa("a", "2026-12-17", "10:00", "11:00", "Imene B.", "Comité")]))
      .toBe("Salle de réunion est déjà prise sur ce créneau : jeudi 17 décembre, 10:00–11:00, réservée par Imene B. (« Comité »). Choisissez un autre horaire.");
  });

  it("« Occupée jusqu'à » suit les réservations bout à bout ; « Libre jusqu'à » la prochaine, sinon la fermeture", () => {
    const jour = "2026-12-17";
    const toutes = [resa("a", jour, "08:30", "09:30"), resa("b", jour, "09:30", "10:15"), resa("c", jour, "14:00", "15:00")];
    const occ = etatDeLaSalle(toutes, MAINTENANT, R);
    expect(libelleEtat(occ, MAINTENANT)).toBe("Occupée jusqu'à 10:15");
    const a11 = new Date("2026-12-17T10:00:00Z"); // 11:00 à Alger
    expect(libelleEtat(etatDeLaSalle(toutes, a11, R), a11)).toBe("Libre jusqu'à 14:00");
    const a16 = new Date("2026-12-17T15:00:00Z"); // 16:00
    expect(libelleEtat(etatDeLaSalle(toutes, a16, R), a16)).toBe("Libre jusqu'à la fermeture (18:00)");
    const soir = new Date("2026-12-17T18:30:00Z"); // jeudi 19:30 → dimanche 08:00
    expect(libelleEtat(etatDeLaSalle(toutes, soir, R), soir)).toBe("Fermée — ouvre dimanche à 08:00");
    // Une réservation annulée n'est pas lue (l'appelant ne passe que les confirmées) : la salle est libre.
    expect(etatDeLaSalle([], MAINTENANT, R).genre).toBe("libre");
  });

  it("la journée découpée : occupé, libre, rien de passé, rien sous la durée minimale", () => {
    const jour = "2026-12-17";
    const s = decouperJournee(jour, [resa("a", jour, "10:00", "11:00"), resa("b", jour, "11:00", "11:50"), resa("c", jour, "12:00", "13:00")], R, MAINTENANT);
    expect(s.map((x) => `${x.genre} ${heureAlger(x.debut)}-${heureAlger(x.fin)}`)).toEqual([
      "libre 09:00-10:00", "occupe 10:00-11:00", "occupe 11:00-11:50", "occupe 12:00-13:00", "libre 13:00-18:00",
    ]);
    expect(decouperJournee("2026-12-18", [], R, MAINTENANT)).toEqual([]);
    expect(libelleDuree(90)).toBe("1 h 30");
  });
});
