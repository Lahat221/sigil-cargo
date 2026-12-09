"use client";

import { useState, useTransition } from "react";
import { chercherTerme } from "@/app/(dashboard)/gestion-douaniere/actions";

/** Lien vers la recherche que fait l'agent : « mot Sénégal » sur Google. */
export function lienGoogleSenegal(terme: string): string {
  return `https://www.google.com/search?q=${encodeURIComponent(`${terme.trim()} senegal`)}`;
}

/**
 * Aide à identifier un produit : lien Google « mot Sénégal » + bouton « Chercher » qui fait la même
 * recherche et propose le nom du produit (l'agent garde la main : il valide ou modifie).
 */
export function ChercherProduit({
  terme,
  onSuggestion,
}: {
  terme: string;
  onSuggestion: (nom: string) => void;
}) {
  const [isPending, startTransition] = useTransition();
  const [info, setInfo] = useState<{ texte: string; incertain: boolean } | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);
  const mot = terme.trim();

  function chercher() {
    setErreur(null);
    setInfo(null);
    startTransition(async () => {
      const r = await chercherTerme(mot);
      if ("error" in r) {
        setErreur(r.error);
        return;
      }
      onSuggestion(r.suggestion.nom);
      setInfo({
        texte: `${r.suggestion.explication}${r.suggestion.source === "modele" ? " (sans recherche internet)" : r.suggestion.source === "google" ? " (recherche Google)" : ""}`,
        incertain: !r.suggestion.certain,
      });
    });
  }

  return (
    <span className="inline-flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
      <button
        type="button"
        onClick={chercher}
        disabled={isPending || !mot}
        title="Cherche « mot Sénégal » et propose le nom du produit"
        className="font-medium text-navy underline hover:no-underline disabled:opacity-50"
      >
        {isPending ? "Recherche..." : "🔎 Chercher (Sénégal)"}
      </button>
      {mot && (
        <a href={lienGoogleSenegal(mot)} target="_blank" rel="noreferrer" className="text-slate-600 hover:underline">
          Voir sur Google ↗
        </a>
      )}
      {erreur && <span className="text-red-700">{erreur}</span>}
      {info && (
        <span className={`basis-full ${info.incertain ? "text-amber-900" : "text-emerald-800"}`}>
          {info.incertain ? "⚠ Résultat incertain, à vérifier : " : "Trouvé : "}
          {info.texte}
        </span>
      )}
    </span>
  );
}
