"use server";
/**
 * LES GESTES DU TABLEAU D'UNE PRISE EN CHARGE (Direction, 07/12/2026) — le contrat (champs, effets) est dans
 * `domaine/prise-en-charge/tableau.ts`.
 *
 * ÉBAUCHES : chaque geste répond « pas encore disponible » tant qu'il n'est pas écrit.
 */
import type { ActionResult } from "@/lib/actions/types";

const PAS_ENCORE: ActionResult = { ok: false, error: "Ce geste du tableau n'est pas encore disponible." };

export async function cocherCasePec(_prev: ActionResult | undefined, _formData: FormData): Promise<ActionResult> { return PAS_ENCORE; }
export async function modifierCasePec(_prev: ActionResult | undefined, _formData: FormData): Promise<ActionResult> { return PAS_ENCORE; }
export async function retirerCasePec(_prev: ActionResult | undefined, _formData: FormData): Promise<ActionResult> { return PAS_ENCORE; }
export async function validerCasesPec(_prev: ActionResult | undefined, _formData: FormData): Promise<ActionResult> { return PAS_ENCORE; }
export async function joindrePiecePec(_prev: ActionResult | undefined, _formData: FormData): Promise<ActionResult> { return PAS_ENCORE; }
export async function deciderPiecePec(_prev: ActionResult | undefined, _formData: FormData): Promise<ActionResult> { return PAS_ENCORE; }
export async function demanderDevisPec(_prev: ActionResult | undefined, _formData: FormData): Promise<ActionResult> { return PAS_ENCORE; }
export async function preparerBcPec(_prev: ActionResult | undefined, _formData: FormData): Promise<ActionResult> { return PAS_ENCORE; }
export async function demanderPaiementPiecePec(_prev: ActionResult | undefined, _formData: FormData): Promise<ActionResult> { return PAS_ENCORE; }
