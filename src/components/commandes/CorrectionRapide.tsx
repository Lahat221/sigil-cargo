"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import {
  corrigerColis,
  corrigerTelephoneClient,
} from "@/app/(dashboard)/suivi-saisie/actions";

/** Petit formulaire en ligne : corrige une information sans quitter le tableau de bord. */
export function CorrectionRapide({
  type,
  id,
  placeholder,
  initial = "",
  rows = 1,
}: {
  type: "description" | "paquets" | "telephone";
  id: string;
  placeholder: string;
  initial?: string;
  rows?: number;
}) {
  const router = useRouter();
  const [valeur, setValeur] = useState(initial);
  const [erreur, setErreur] = useState<string | null>(null);
  const [fait, setFait] = useState(false);
  const [enCours, demarrer] = useTransition();

  function enregistrer() {
    setErreur(null);
    demarrer(async () => {
      const res =
        type === "description"
          ? await corrigerColis(id, { description: valeur })
          : type === "paquets"
            ? await corrigerColis(id, { nombrePaquets: Number(valeur) })
            : await corrigerTelephoneClient(id, valeur);
      if ("error" in res) {
        setErreur(res.error);
        return;
      }
      setFait(true);
      router.refresh();
    });
  }

  if (fait) return <p className="text-xs font-medium text-emerald-700">Enregistré ✓</p>;

  const classes =
    "min-w-0 flex-1 rounded-md border border-slate-300 px-2 py-1 text-sm text-slate-900 focus:border-navy focus:outline-none";
  return (
    <div className="space-y-1">
      <div className="flex items-start gap-1.5">
        {rows > 1 ? (
          <textarea
            value={valeur}
            onChange={(e) => setValeur(e.target.value)}
            placeholder={placeholder}
            rows={rows}
            className={classes}
          />
        ) : (
          <input
            value={valeur}
            onChange={(e) => setValeur(e.target.value)}
            placeholder={placeholder}
            inputMode={type === "description" ? "text" : "numeric"}
            className={classes}
          />
        )}
        <button
          type="button"
          onClick={enregistrer}
          disabled={enCours || !valeur.trim()}
          className="shrink-0 rounded-md bg-navy px-2.5 py-1 text-sm font-medium text-white hover:bg-navy-2 disabled:opacity-50"
        >
          {enCours ? "…" : "OK"}
        </button>
      </div>
      {erreur && <p className="text-xs text-red-600">{erreur}</p>}
    </div>
  );
}
