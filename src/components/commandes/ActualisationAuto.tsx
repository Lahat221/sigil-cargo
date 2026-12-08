"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";

const HEURE = new Intl.DateTimeFormat("fr-FR", { hour: "2-digit", minute: "2-digit", second: "2-digit" });

/** Recharge les chiffres toutes les 30 secondes (page ouverte et visible) : suivi en temps réel. */
export function ActualisationAuto({ secondes = 30 }: { secondes?: number }) {
  const router = useRouter();
  const [derniere, setDerniere] = useState<Date | null>(null);

  useEffect(() => {
    setDerniere(new Date());
    const minuteur = setInterval(() => {
      if (document.visibilityState === "visible") {
        router.refresh();
        setDerniere(new Date());
      }
    }, secondes * 1000);
    return () => clearInterval(minuteur);
  }, [router, secondes]);

  return (
    <p className="text-xs text-slate-500">
      <span className="mr-1 inline-block h-2 w-2 animate-pulse rounded-full bg-emerald-500" />
      En direct{derniere ? ` · mis à jour à ${HEURE.format(derniere)}` : ""}
    </p>
  );
}
