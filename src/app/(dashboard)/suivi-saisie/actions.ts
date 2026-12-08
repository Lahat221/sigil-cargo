"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { getUtilisateurAutorise } from "@/lib/auth/profil";

type Resultat = { error: string } | { success: true };

const MODULES = ["suivi-saisie", "commandes"] as const;

/**
 * Corrections rapides depuis le tableau de bord de saisie : uniquement ce qui n'a AUCUN effet sur
 * le prix (description, nombre de paquets, téléphone du client). Le poids et la destination se
 * corrigent dans la fiche « Modifier » du colis, qui recalcule le montant.
 */
export async function corrigerColis(
  commandeId: string,
  champs: { description?: string; nombrePaquets?: number }
): Promise<Resultat> {
  if (!(await getUtilisateurAutorise(...MODULES))) return { error: "Accès refusé." };

  const maj: { description?: string; nombre_paquets?: number } = {};
  if (champs.description !== undefined) {
    const description = champs.description.trim();
    if (description.length < 3) return { error: "Décrivez le contenu (3 caractères minimum)." };
    maj.description = description.slice(0, 2000);
  }
  if (champs.nombrePaquets !== undefined) {
    if (!Number.isInteger(champs.nombrePaquets) || champs.nombrePaquets < 1 || champs.nombrePaquets > 500) {
      return { error: "Nombre de paquets invalide." };
    }
    maj.nombre_paquets = champs.nombrePaquets;
  }
  if (Object.keys(maj).length === 0) return { error: "Rien à enregistrer." };

  const supabase = createClient();
  const { error } = await supabase.from("commandes").update(maj).eq("id", commandeId);
  if (error) return { error: error.message };

  revalidatePath("/suivi-saisie");
  revalidatePath("/commandes");
  return { success: true };
}

export async function corrigerTelephoneClient(clientId: string, telephone: string): Promise<Resultat> {
  if (!(await getUtilisateurAutorise(...MODULES))) return { error: "Accès refusé." };

  const numero = telephone.trim();
  if (numero.replace(/\D/g, "").length < 7) return { error: "Numéro trop court." };

  const supabase = createClient();
  const { error } = await supabase.from("clients").update({ telephone: numero }).eq("id", clientId);
  if (error) return { error: error.message };

  revalidatePath("/suivi-saisie");
  revalidatePath("/clients");
  return { success: true };
}
