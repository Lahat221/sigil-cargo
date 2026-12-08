"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { getUtilisateurAutorise } from "@/lib/auth/profil";
import { paysParCode } from "@/lib/telephone/pays";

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

export async function corrigerPaysClient(clientId: string, indicatif: string): Promise<Resultat> {
  if (!(await getUtilisateurAutorise(...MODULES))) return { error: "Accès refusé." };
  if (!paysParCode(indicatif)) return { error: "Pays inconnu." };

  const supabase = createClient();
  const { error } = await supabase.from("clients").update({ telephone_pays: indicatif }).eq("id", clientId);
  if (error) return { error: error.message };

  revalidatePath("/suivi-saisie");
  return { success: true };
}

/** Note le résultat d'un essai : le client a WhatsApp (« oui »), n'en a pas (« non »), ou on ne sait plus (null). */
export async function marquerWhatsApp(clientId: string, valeur: "oui" | "non" | null): Promise<Resultat> {
  if (!(await getUtilisateurAutorise(...MODULES))) return { error: "Accès refusé." };

  const supabase = createClient();
  const { error } = await supabase
    .from("clients")
    .update({ whatsapp_statut: valeur } as never)
    .eq("id", clientId);
  if (error) {
    return {
      error: error.message.includes("whatsapp_statut")
        ? "Colonne absente : exécutez d'abord migration_suivi_saisie.sql dans Supabase."
        : error.message,
    };
  }

  revalidatePath("/suivi-saisie");
  return { success: true };
}

/**
 * Fusionne deux fiches client : tous les colis (et les destinataires de campagnes, messages
 * WhatsApp) de la fiche en trop passent sur la fiche conservée, qui récupère l'adresse si elle
 * n'en avait pas ; la fiche en trop est ensuite supprimée. Les colis ne sont JAMAIS supprimés.
 */
export async function fusionnerClients(garderId: string, supprimerId: string): Promise<Resultat> {
  if (!(await getUtilisateurAutorise(...MODULES))) return { error: "Accès refusé." };
  if (garderId === supprimerId) return { error: "Choisissez deux fiches différentes." };

  const supabase = createClient();
  const { data: fiches } = await supabase
    .from("clients")
    .select("id, telephone, adresse")
    .in("id", [garderId, supprimerId]);
  const garder = fiches?.find((f) => f.id === garderId);
  const doublon = fiches?.find((f) => f.id === supprimerId);
  if (!garder || !doublon) return { error: "Une des deux fiches n'existe plus." };

  const { error: erreurColis } = await supabase.from("commandes").update({ client_id: garderId }).eq("client_id", supprimerId);
  if (erreurColis) return { error: "Colis non déplacés : " + erreurColis.message };

  // Tables liées facultatives (absentes chez certaines entreprises) : on ignore leur absence.
  await supabase.from("campagnes_whatsapp_destinataires").update({ client_id: garderId }).eq("client_id", supprimerId);
  await supabase.from("whatsapp_messages").update({ client_id: garderId }).eq("client_id", supprimerId);

  const complements: { adresse?: string; telephone?: string } = {};
  if (!(garder.adresse ?? "").trim() && (doublon.adresse ?? "").trim()) complements.adresse = doublon.adresse!;
  if (!(garder.telephone ?? "").trim() && (doublon.telephone ?? "").trim()) complements.telephone = doublon.telephone!;
  if (Object.keys(complements).length > 0) {
    await supabase.from("clients").update(complements).eq("id", garderId);
  }

  const { error: erreurSuppression } = await supabase.from("clients").delete().eq("id", supprimerId);
  if (erreurSuppression) {
    return {
      error:
        erreurSuppression.code === "23503"
          ? "Des éléments restent liés à la fiche en trop : ouvrez-la pour vérifier avant de la supprimer."
          : erreurSuppression.message,
    };
  }

  revalidatePath("/suivi-saisie");
  revalidatePath("/clients");
  revalidatePath("/commandes");
  return { success: true };
}
