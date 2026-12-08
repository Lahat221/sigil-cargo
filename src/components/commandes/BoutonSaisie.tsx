"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import {
  corrigerPaysClient,
  fusionnerClients,
  marquerWhatsApp,
} from "@/app/(dashboard)/suivi-saisie/actions";

type Action =
  | { type: "pays"; clientId: string; indicatif: string }
  | { type: "whatsapp"; clientId: string; valeur: "oui" | "non" | null }
  | { type: "fusion"; garderId: string; supprimerIds: string[] };

const STYLES = {
  neutre: "border border-slate-300 text-slate-700 hover:bg-slate-50",
  vert: "border border-green-300 text-green-700 hover:bg-green-50",
  rouge: "border border-red-300 text-red-700 hover:bg-red-50",
  bleu: "bg-navy text-white hover:bg-navy-2",
} as const;

async function fusionner(garderId: string, supprimerIds: string[]) {
  for (const id of supprimerIds) {
    const res = await fusionnerClients(garderId, id);
    if ("error" in res) return res;
  }
  return { success: true } as const;
}

/** Bouton qui exécute une correction de saisie, avec confirmation facultative, puis rafraîchit la page. */
export function BoutonSaisie({
  action,
  label,
  confirmation,
  style = "neutre",
}: {
  action: Action;
  label: string;
  confirmation?: string;
  style?: keyof typeof STYLES;
}) {
  const router = useRouter();
  const [erreur, setErreur] = useState<string | null>(null);
  const [enCours, demarrer] = useTransition();

  function lancer() {
    if (confirmation && !window.confirm(confirmation)) return;
    setErreur(null);
    demarrer(async () => {
      const res =
        action.type === "pays"
          ? await corrigerPaysClient(action.clientId, action.indicatif)
          : action.type === "whatsapp"
            ? await marquerWhatsApp(action.clientId, action.valeur)
            : await fusionner(action.garderId, action.supprimerIds);
      if ("error" in res) setErreur(res.error);
      else router.refresh();
    });
  }

  return (
    <span className="inline-flex flex-col items-start gap-0.5">
      <button
        type="button"
        onClick={lancer}
        disabled={enCours}
        className={`rounded-md px-2.5 py-1 text-xs font-medium disabled:opacity-50 ${STYLES[style]}`}
      >
        {enCours ? "…" : label}
      </button>
      {erreur && <span className="max-w-xs text-xs text-red-600">{erreur}</span>}
    </span>
  );
}
