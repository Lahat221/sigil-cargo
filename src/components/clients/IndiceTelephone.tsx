"use client";

import { analyserTelephone } from "@/lib/saisie/controle";

/** Aide à la saisie : prévient tout de suite si le numéro est impossible, fixe, ou d'un autre pays. */
export function IndiceTelephone({ telephone, pays }: { telephone: string; pays: string }) {
  if (telephone.replace(/\D/g, "").length < 3) return null;
  const analyse = analyserTelephone(telephone, pays);
  if (analyse.statut === "ok") {
    return <p className="mt-1 text-xs text-emerald-700">✓ Numéro mobile valide</p>;
  }
  return (
    <p className={`mt-1 text-xs ${analyse.statut === "fixe" ? "text-amber-700" : "text-red-600"}`}>
      {analyse.raison}
      {analyse.paysSuggere && ` — ce numéro ressemble à ${analyse.paysSuggere.nom} (${analyse.paysSuggere.code}) : changez le pays.`}
    </p>
  );
}
