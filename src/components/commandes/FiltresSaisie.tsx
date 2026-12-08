"use client";

import { useRef } from "react";

/** Filtres du suivi de saisie : le choix s'applique tout de suite, sans bouton. */
export function FiltresSaisie({
  projets,
  projet,
  depuis,
}: {
  projets: { id: string; nom: string }[];
  projet: string;
  depuis: string;
}) {
  const formulaire = useRef<HTMLFormElement>(null);
  const classes = "mt-0.5 block rounded-md border border-slate-300 px-2 py-1.5 text-sm text-slate-900";
  return (
    <form
      ref={formulaire}
      method="get"
      className="mb-5 flex flex-wrap items-end gap-3 rounded-xl border border-slate-200/70 bg-white p-3 shadow-sm"
    >
      <label className="text-xs text-slate-500">
        Fret (départ)
        <select name="projet" defaultValue={projet} onChange={() => formulaire.current?.requestSubmit()} className={classes}>
          {projets.map((p) => (
            <option key={p.id} value={p.id}>
              {p.nom}
            </option>
          ))}
          <option value="tous">Tous les frets</option>
        </select>
      </label>
      <label className="text-xs text-slate-500">
        Période
        <select name="depuis" defaultValue={depuis} onChange={() => formulaire.current?.requestSubmit()} className={classes}>
          <option value="">Depuis le début</option>
          <option value="30">30 derniers jours</option>
          <option value="7">7 derniers jours</option>
        </select>
      </label>
    </form>
  );
}
