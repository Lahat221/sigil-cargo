import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database.types";
import { BRAND } from "@/lib/brand";

/**
 * Pastille du menu « Suivi des enregistrements » : colis sans contenu, sans poids (fret aérien),
 * sans destination ou sans paquet. Une seule requête de comptage ; 0 en cas d'erreur.
 */
export async function compterColisACompleter(supabase: SupabaseClient<Database>): Promise<number> {
  try {
    const conditions = [
      "description.is.null",
      "description.eq.",
      "nombre_paquets.lt.1",
      "and(mode_fret.eq.aerien,poids_kg.is.null)",
      ...(BRAND.moduleFranceActif ? ["destination.is.null", "destination.eq."] : []),
    ];
    const { count } = await supabase
      .from("commandes")
      .select("id", { count: "exact", head: true })
      .neq("statut", "annulee")
      .or(conditions.join(","));
    return count ?? 0;
  } catch {
    return 0;
  }
}
