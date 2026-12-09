"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import {
  corrigerAnomalieTerme,
  ignorerAnomalie,
  type ExplicationRelance,
} from "@/app/(dashboard)/gestion-douaniere/actions";
import { ChercherProduit } from "@/components/douane/ChercherProduit";
import { ExplicationRelanceCarte } from "@/components/douane/ExtractionTable";

function termeDe(anomalie: string): string | null {
  const m = anomalie.match(/^terme wolof non identifi[ée]e?\s*:\s*(.+)$/i);
  return m ? m[1].trim() : null;
}

function LigneAnomalie({
  commandeId,
  anomalie,
  onCorrige,
}: {
  commandeId: string;
  anomalie: string;
  onCorrige: (relance: ExplicationRelance | null, avertissement: string | null) => void;
}) {
  const router = useRouter();
  const terme = termeDe(anomalie);
  const [ouvert, setOuvert] = useState(false);
  const [nom, setNom] = useState("");
  const [erreur, setErreur] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  function corriger() {
    if (!terme) return;
    setErreur(null);
    startTransition(async () => {
      const r = await corrigerAnomalieTerme(commandeId, terme, nom);
      if ("error" in r) {
        setErreur(r.error);
        return;
      }
      onCorrige(r.relance ?? null, r.avertissement ?? null);
      router.refresh();
    });
  }

  function ignorer() {
    setErreur(null);
    startTransition(async () => {
      const r = await ignorerAnomalie(commandeId, anomalie);
      if ("error" in r) {
        setErreur(r.error);
        return;
      }
      router.refresh();
    });
  }

  return (
    <li>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span>{anomalie}</span>
        {terme && !ouvert && (
          <button
            type="button"
            onClick={() => setOuvert(true)}
            className="rounded-md border border-amber-400 bg-white px-2 py-0.5 text-xs font-medium text-amber-900 hover:bg-amber-100"
          >
            Corriger
          </button>
        )}
        {terme && !ouvert && (
          <button
            type="button"
            onClick={ignorer}
            disabled={isPending}
            title="Retirer cette alerte sans rien modifier"
            className="text-xs text-amber-700 underline hover:no-underline disabled:opacity-50"
          >
            Ignorer
          </button>
        )}
      </div>
      {terme && ouvert && (
        <div className="mt-1 flex flex-wrap items-center gap-2">
          <label className="text-xs">« {terme} » désigne :</label>
          <input
            autoFocus
            value={nom}
            onChange={(e) => setNom(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && !isPending && corriger()}
            placeholder="Ex. pulpe de baobab en poudre"
            className="min-w-[14rem] flex-1 rounded border border-amber-300 bg-white px-2 py-1 text-sm text-slate-800"
          />
          <button
            type="button"
            onClick={corriger}
            disabled={isPending || !nom.trim()}
            className="rounded-md bg-navy px-3 py-1 text-xs font-medium text-white hover:bg-navy-2 disabled:opacity-50"
          >
            {isPending ? "Correction..." : "Corriger ce produit"}
          </button>
          <button type="button" onClick={() => setOuvert(false)} className="text-xs text-amber-800 hover:underline">
            Annuler
          </button>
        </div>
      )}
      {terme && ouvert && (
        <div className="mt-1">
          <ChercherProduit terme={terme} onSuggestion={setNom} />
        </div>
      )}
      {erreur && <p className="mt-1 text-xs text-red-700">{erreur}</p>}
    </li>
  );
}

/**
 * Anomalies d'un colis. Pour « terme wolof non identifié : X », un bouton Corriger permet de dire ce
 * que désigne le terme : seule la ligne concernée est reclassée, sans relancer l'analyse du colis.
 */
export function AnomaliesDouane({ commandeId, anomalies }: { commandeId: string; anomalies: string[] }) {
  const [relance, setRelance] = useState<ExplicationRelance | null>(null);
  const [avertissement, setAvertissement] = useState<string | null>(null);

  return (
    <>
      {relance && <ExplicationRelanceCarte explication={relance} onFermer={() => setRelance(null)} />}
      {avertissement && (
        <p className="mb-4 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">{avertissement}</p>
      )}
      {anomalies.length > 0 && (
        <div className="mb-4 rounded-md border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
          <p className="mb-1 font-medium">Anomalies détectées</p>
          <ul className="list-inside list-disc space-y-1">
            {anomalies.map((a, i) => (
              <LigneAnomalie
                key={`${i}-${a}`}
                commandeId={commandeId}
                anomalie={a}
                onCorrige={(r, w) => {
                  setRelance(r);
                  setAvertissement(w);
                }}
              />
            ))}
          </ul>
        </div>
      )}
    </>
  );
}
