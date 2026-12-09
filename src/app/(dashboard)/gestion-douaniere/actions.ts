"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { traiterColis } from "@/lib/douane/extraction";
import { reclassifierProduit } from "@/lib/douane/reclassifierProduit";
import { chargerVueEnsemble } from "@/lib/douane/vueEnsemble";
import { genererDeclarationBuffer } from "@/lib/douane/declarationXlsx";
import { apprendreDeCorrection, propagerCorrection, trouverLignesSimilaires } from "@/lib/douane/apprentissage";
import { CONFIANCE_CORRIGEE, recalculerStatutExtraction } from "@/lib/douane/confiance";
import { confidenceThreshold } from "@/lib/douane/openai";
import { cleSonore } from "@/lib/douane/phonetique";
import { rechercherTerme, type SuggestionTerme } from "@/lib/douane/rechercheTerme";
import type { HsCodeSource, HsStatus } from "@/types/database.types";

type ColisMinimal = {
  id: string;
  poids_kg: number | null;
  description: string | null;
  clients: { nom: string; telephone: string | null; telephone_pays: string | null } | null;
};

async function chargerColis(
  supabase: ReturnType<typeof createClient>,
  commandeId: string
): Promise<ColisMinimal | null> {
  const { data } = await supabase
    .from("commandes")
    .select("id, poids_kg, description, clients(nom, telephone, telephone_pays)")
    .eq("id", commandeId)
    .maybeSingle<ColisMinimal>();
  return data;
}

/**
 * Traite un lot de colis (appelé en boucle par le composant client, un petit
 * lot à la fois pour rester dans le temps d'exécution d'une Server Action —
 * voir le plan : pas de nouvelle queue, boucle pilotée côté client).
 */
export async function traiterLot(
  commandeIds: string[],
  options: { force?: boolean } = {}
): Promise<{ traites: number; erreurs: { commandeId: string; erreur: string }[] }> {
  const supabase = createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  const erreurs: { commandeId: string; erreur: string }[] = [];
  let traites = 0;

  for (const commandeId of commandeIds) {
    const colis = await chargerColis(supabase, commandeId);
    if (!colis) {
      erreurs.push({ commandeId, erreur: "Colis introuvable." });
      continue;
    }
    const resultat = await traiterColis(
      supabase,
      {
        commandeId: colis.id,
        rawDescription: colis.description ?? "",
        poidsKg: colis.poids_kg,
        clientNom: colis.clients?.nom ?? null,
        clientTelephone: colis.clients?.telephone ?? null,
      },
      { force: options.force, utilisateurId: user?.id ?? null }
    );
    if (resultat.ok) {
      traites += 1;
    } else {
      erreurs.push({ commandeId, erreur: resultat.erreur });
    }
  }

  revalidatePath("/gestion-douaniere");
  return { traites, erreurs };
}

/**
 * Corrige la description brute (saisie agent) directement depuis l'écran
 * douane — évite de repasser par la fiche colis juste pour fixer une faute
 * de saisie avant de relancer l'analyse IA.
 */
export async function corrigerDescriptionColis(
  commandeId: string,
  description: string
): Promise<{ error: string } | { success: true }> {
  const supabase = createClient();
  const { error } = await supabase
    .from("commandes")
    .update({ description: description.trim() || null })
    .eq("id", commandeId);

  if (error) return { error: error.message };

  revalidatePath("/gestion-douaniere");
  revalidatePath(`/gestion-douaniere/${commandeId}`);
  revalidatePath(`/commandes/${commandeId}`);
  return { success: true };
}

export async function reanalyserColis(
  commandeId: string
): Promise<{ error: string } | { success: true }> {
  const supabase = createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  const colis = await chargerColis(supabase, commandeId);
  if (!colis) return { error: "Colis introuvable." };

  const resultat = await traiterColis(
    supabase,
    {
      commandeId: colis.id,
      rawDescription: colis.description ?? "",
      poidsKg: colis.poids_kg,
      clientNom: colis.clients?.nom ?? null,
      clientTelephone: colis.clients?.telephone ?? null,
    },
    { force: true, utilisateurId: user?.id ?? null }
  );

  revalidatePath("/gestion-douaniere");
  revalidatePath(`/gestion-douaniere/${commandeId}`);
  if (!resultat.ok) return { error: resultat.erreur };
  return { success: true };
}

export async function validerExtraction(
  commandeId: string
): Promise<{ error: string } | { success: true }> {
  const supabase = createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  const { error } = await supabase
    .from("douane_extractions")
    .update({
      statut: "valide",
      valide_par: user?.id ?? null,
      valide_at: new Date().toISOString(),
    })
    .eq("commande_id", commandeId);

  if (error) return { error: error.message };

  revalidatePath("/gestion-douaniere");
  revalidatePath(`/gestion-douaniere/${commandeId}`);
  return { success: true };
}

/**
 * Valide en une fois toutes les extractions "traité"/"à vérifier" d'un
 * départ — évite d'ouvrir chaque colis un par un après un retraitement HS
 * en masse.
 */
export async function validerLot(
  commandeIds: string[]
): Promise<{ error: string } | { valides: number }> {
  if (commandeIds.length === 0) return { valides: 0 };

  const supabase = createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  const { error, count } = await supabase
    .from("douane_extractions")
    .update(
      {
        statut: "valide",
        valide_par: user?.id ?? null,
        valide_at: new Date().toISOString(),
      },
      { count: "exact" }
    )
    .in("commande_id", commandeIds)
    .neq("statut", "valide");

  if (error) return { error: error.message };

  revalidatePath("/gestion-douaniere");
  return { valides: count ?? 0 };
}

export async function genererDeclarationXlsx(
  projetId: string
): Promise<{ error: string } | { base64: string; filename: string }> {
  const supabase = createClient();

  const { data: projet } = await supabase
    .from("projets")
    .select("nom, date_depart")
    .eq("id", projetId)
    .maybeSingle();

  if (!projet) return { error: "Départ introuvable." };

  const lignes = await chargerVueEnsemble(supabase, projetId);
  if (lignes.every((l) => l.typeProduit === null)) {
    return { error: "Aucun produit traité pour ce départ — traitez d'abord les colis." };
  }

  const { data: valeursRows } = await supabase
    .from("douane_declaration_valeurs")
    .select("section, montant_fcfa")
    .eq("projet_id", projetId);

  const valeursParSection: Record<string, number | null> = {};
  for (const v of valeursRows ?? []) {
    valeursParSection[v.section] = v.montant_fcfa;
  }

  const buffer = await genererDeclarationBuffer(lignes, projet.date_depart, valeursParSection);
  const date = projet.date_depart ?? new Date().toISOString().slice(0, 10);

  return {
    base64: buffer.toString("base64"),
    filename: `declaration-${date}.xlsx`,
  };
}

export async function enregistrerValeurSection(
  projetId: string,
  section: string,
  montant: number | null
): Promise<{ error: string } | { success: true }> {
  const supabase = createClient();
  const { error } = await supabase.from("douane_declaration_valeurs").upsert(
    {
      projet_id: projetId,
      section,
      montant_fcfa: montant,
      updated_at: new Date().toISOString(),
    },
    { onConflict: "projet_id,section" }
  );

  if (error) return { error: error.message };

  // Toute modification d'une valeur invalide la déclaration si elle avait
  // déjà été validée — §2bis, éviter une validation obsolète après édition.
  await supabase
    .from("douane_expeditions_france")
    .update({ declaration_dakar_validee: false })
    .eq("projet_id", projetId);

  revalidatePath("/gestion-douaniere/declaration");
  return { success: true };
}

/**
 * Marque la déclaration Dakar comme validée pour ce départ — §2bis, un des
 * deux documents obligatoires avant l'audit/génération France. Simple
 * bouton de confirmation, pas de fichier (contrairement à la LTA).
 *
 * Utilise update() si la ligne existe déjà pour ne pas toucher nombre_colis,
 * et insert() avec nombre_colis: 1 sinon (évite la violation NOT NULL DEFAULT
 * sur un upsert sparse quand aucune ligne n'existe encore pour ce projet).
 */
export async function validerDeclarationDakar(
  projetId: string
): Promise<{ error: string } | { success: true }> {
  const supabase = createClient();

  const { data: existing } = await supabase
    .from("douane_expeditions_france")
    .select("id")
    .eq("projet_id", projetId)
    .maybeSingle();

  const { error } = existing
    ? await supabase
        .from("douane_expeditions_france")
        .update({ declaration_dakar_validee: true, updated_at: new Date().toISOString() })
        .eq("projet_id", projetId)
    : await supabase.from("douane_expeditions_france").insert({
        projet_id: projetId,
        declaration_dakar_validee: true,
        nombre_colis: 1,
        updated_at: new Date().toISOString(),
      });

  if (error) return { error: error.message };
  revalidatePath("/gestion-douaniere/declaration");
  revalidatePath("/gestion-douaniere/dedouanement-france");
  return { success: true };
}

type ChampsProduit = {
  type_produit?: string;
  description_douane?: string;
  hs_code?: string | null;
  description_produit?: string;
  quantite?: number;
  unite?: string;
};

export type ResultatMiseAJourProduit =
  | { error: string }
  | {
      success: true;
      /** Le référentiel a appris de cette correction (entrée créée ou mise à jour). */
      appris?: "cree" | "maj";
      nom?: string;
      hsCode?: string | null;
      /** Autres lignes au même nom et au code différent, pas encore validées. */
      similaires?: number;
      /** Autres lignes du même nom corrigées automatiquement (colis pas encore validés). */
      propagees?: number;
      /** Nom avant la correction, si l'agent l'a changé (ex. « ande »). */
      ancienNom?: string;
      /** Le nom a été corrigé sans toucher au classement : il a été recalculé automatiquement. */
      relance?: ExplicationRelance;
      /** Ce qui n'a pas pu être fait (l'enregistrement, lui, a réussi). */
      avertissement?: string;
    };

type AvantProduit = {
  type_produit: string;
  description_douane: string;
  hs_code: string | null;
  description_produit: string;
};

export async function mettreAJourProduit(
  produitId: string,
  champs: ChampsProduit
): Promise<ResultatMiseAJourProduit> {
  const nom = champs.description_produit?.trim();
  if (nom) {
    const supabase = createClient();
    const { data: avant } = await supabase
      .from("douane_produits")
      .select("description_produit, type_produit, description_douane, hs_code")
      .eq("id", produitId)
      .maybeSingle();

    const classementInchange =
      avant !== null &&
      (champs.type_produit === undefined || champs.type_produit.trim() === avant.type_produit.trim()) &&
      (champs.description_douane === undefined ||
        champs.description_douane.trim() === avant.description_douane.trim()) &&
      (champs.hs_code === undefined || (champs.hs_code ?? "") === (avant.hs_code ?? ""));

    // Le nom change mais pas la description douane ni le code : l'ancien classement ne correspond
    // plus au produit (ex. « Produit non identifié » devenu « vernis pour ongle »). On le recalcule.
    if (avant && nom !== avant.description_produit.trim() && classementInchange) {
      const reclasse = await reclasserProduit(supabase, produitId, nom, avant, {
        quantite: champs.quantite,
        unite: champs.unite,
      });
      if (!("error" in reclasse)) {
        return {
          success: true,
          nom: reclasse.explication.nom,
          hsCode: reclasse.hsCode,
          ancienNom: avant.description_produit,
          propagees: reclasse.explication.propagees,
          relance: reclasse.explication,
        };
      }
      // Classement impossible à recalculer (IA indisponible…) : le nom est quand même enregistré.
      const simple = await corrigerProduit(produitId, champs);
      if ("error" in simple) return simple;
      return {
        ...simple,
        avertissement: `Nom enregistré, mais la description douane n'a pas pu être recalculée (${reclasse.error}). Clique sur « Relancer » pour la corriger.`,
      };
    }
  }
  return corrigerProduit(produitId, champs);
}

/** Réglages d'une correction qui ne vient pas d'un agent qui a tapé la valeur (ex. relance par l'IA). */
type OptionsCorrection = {
  /** Confiance de la ligne (défaut : correction d'un agent, 99 %). */
  confiance?: number;
  hsCodeSource?: HsCodeSource;
  hsStatus?: HsStatus;
  /** false : ne pas enregistrer ce classement dans le référentiel (estimation de l'IA trop incertaine). */
  memoriser?: boolean;
};

async function corrigerProduit(
  produitId: string,
  champs: ChampsProduit,
  options: OptionsCorrection = {}
): Promise<ResultatMiseAJourProduit> {
  const supabase = createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  const { data: avant } = await supabase
    .from("douane_produits")
    .select("extraction_id, type_produit, description_douane, hs_code, description_produit, quantite, unite")
    .eq("id", produitId)
    .maybeSingle();

  if (!avant) return { error: "Produit introuvable." };

  const misAJour: ChampsProduit & { hs_status?: HsStatus; hs_code_source?: HsCodeSource; confiance?: number } = {
    ...champs,
  };
  if (champs.hs_code !== undefined) {
    misAJour.hs_status = champs.hs_code ? "confirme" : "a_verifier";
    misAJour.hs_code_source = options.hsCodeSource ?? "utilisateur";
    if (options.hsStatus && champs.hs_code) misAJour.hs_status = options.hsStatus;
  }

  // Classement corrigé par un agent : la ligne est validée par un humain, la confiance est
  // recalculée à la hausse. Un simple renommage ou une quantité ne changent pas la confiance :
  // le classement, lui, n'a pas été revu.
  const classementCorrige = (["type_produit", "description_douane", "hs_code"] as const).some(
    (c) => champs[c] !== undefined && String(champs[c] ?? "") !== String(avant[c] ?? "")
  );
  const classementOuNomCorrige =
    classementCorrige ||
    (champs.description_produit !== undefined &&
      champs.description_produit.trim() !== avant.description_produit.trim());
  if (classementCorrige) misAJour.confiance = options.confiance ?? CONFIANCE_CORRIGEE;

  const { error } = await supabase.from("douane_produits").update(misAJour).eq("id", produitId);
  if (error) return { error: error.message };
  if (classementOuNomCorrige) await recalculerStatutExtraction(supabase, avant.extraction_id);

  const historiqueEntries = (Object.keys(champs) as (keyof ChampsProduit)[])
    .filter((champ) => String(avant[champ] ?? "") !== String(champs[champ] ?? ""))
    .map((champ) => ({
      produit_id: produitId,
      extraction_id: avant.extraction_id,
      champ,
      ancienne_valeur: avant[champ] !== null && avant[champ] !== undefined ? String(avant[champ]) : null,
      nouvelle_valeur: champs[champ] !== null && champs[champ] !== undefined ? String(champs[champ]) : null,
      modifie_par: user?.id ?? null,
    }));

  if (historiqueEntries.length > 0) {
    await supabase.from("douane_historique").insert(historiqueEntries);
  }

  // Le référentiel apprend de la correction (jamais bloquant pour l'enregistrement).
  let appris: "cree" | "maj" | null = null;
  let similaires = 0;
  let propagees = 0;
  try {
    const apres = {
      type_produit: champs.type_produit ?? avant.type_produit,
      description_douane: champs.description_douane ?? avant.description_douane,
      hs_code: champs.hs_code !== undefined ? champs.hs_code : avant.hs_code,
      description_produit: champs.description_produit ?? avant.description_produit,
    };
    appris = options.memoriser === false ? null : await apprendreDeCorrection(supabase, {
      avant: {
        type_produit: avant.type_produit,
        description_douane: avant.description_douane,
        hs_code: avant.hs_code,
        description_produit: avant.description_produit,
      },
      apres,
    });
    // Les autres lignes du même nom reçoivent la même correction, sans clic.
    const classement: { type_produit?: string; description_douane?: string; hs_code?: string } = {};
    if (champs.type_produit !== undefined && champs.type_produit.trim() !== avant.type_produit.trim()) {
      classement.type_produit = champs.type_produit.trim();
    }
    if (
      champs.description_douane !== undefined &&
      champs.description_douane.trim() !== avant.description_douane.trim()
    ) {
      classement.description_douane = champs.description_douane.trim();
    }
    if (
      champs.hs_code &&
      champs.hs_code !== (avant.hs_code ?? "") &&
      /^\d{4}\.\d{2}\.\d{2}\.\d{2}$/.test(champs.hs_code)
    ) {
      classement.hs_code = champs.hs_code;
    }
    propagees = await propagerCorrection(supabase, {
      produitId,
      nomAvant: avant.description_produit,
      nomApres: apres.description_produit,
      classement,
      userId: user?.id ?? null,
      confiance: options.confiance,
      hsCodeSource: options.hsCodeSource,
      hsStatus: options.hsStatus,
    });
    if (appris && apres.hs_code) {
      similaires = (
        await trouverLignesSimilaires(supabase, {
          produitId,
          nom: apres.description_produit,
          hsCode: apres.hs_code,
        })
      ).length;
    }
    if (appris) revalidatePath("/gestion-douaniere/referentiel");
    if (propagees > 0) revalidatePath("/gestion-douaniere", "layout");
  } catch {
    // Colonnes d'apprentissage absentes (migration pas passée) : on n'apprend simplement pas.
  }

  revalidatePath("/gestion-douaniere");
  return {
    success: true,
    ...(appris || propagees > 0
      ? {
          ...(appris ? { appris } : {}),
          nom: champs.description_produit ?? avant.description_produit,
          hsCode: champs.hs_code !== undefined ? champs.hs_code : avant.hs_code,
          similaires,
          propagees,
          ...(champs.description_produit !== undefined &&
          champs.description_produit.trim() !== avant.description_produit.trim()
            ? { ancienNom: avant.description_produit }
            : {}),
        }
      : {}),
  };
}

/**
 * Applique la correction d'un produit à toutes les AUTRES lignes de même nom
 * (colis pas encore validés, jamais corrigés à la main) : même erreur, même
 * correction, en un clic. Chaque ligne modifiée est tracée dans l'historique.
 */
export async function appliquerCorrectionAuxSimilaires(
  produitId: string
): Promise<{ error: string } | { success: true; nbCorriges: number }> {
  const supabase = createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  const { data: source } = await supabase
    .from("douane_produits")
    .select("type_produit, description_douane, hs_code, description_produit")
    .eq("id", produitId)
    .maybeSingle();
  if (!source?.hs_code) return { error: "Produit introuvable ou sans code HS." };

  const lignes = await trouverLignesSimilaires(supabase, {
    produitId,
    nom: source.description_produit,
    hsCode: source.hs_code,
  });
  if (lignes.length === 0) return { success: true, nbCorriges: 0 };

  const { error } = await supabase
    .from("douane_produits")
    .update({
      type_produit: source.type_produit,
      description_douane: source.description_douane,
      hs_code: source.hs_code,
      hs_status: "propose",
      hs_code_source: "referentiel",
    })
    .in(
      "id",
      lignes.map((l) => l.id)
    );
  if (error) return { error: error.message };

  await supabase.from("douane_historique").insert(
    lignes.map((l) => ({
      produit_id: l.id,
      extraction_id: l.extraction_id,
      champ: "hs_code",
      ancienne_valeur: l.hs_code,
      nouvelle_valeur: source.hs_code,
      modifie_par: user?.id ?? null,
    }))
  );

  revalidatePath("/gestion-douaniere");
  return { success: true, nbCorriges: lignes.length };
}

function normaliserNomReferentiel(nom: string): string {
  return nom.trim().toLowerCase();
}

/**
 * Crée ou met à jour (par nom_normalise) une entrée du référentiel interne —
 * partagé par toute action qui doit "régler un produit pour toujours".
 */
async function upsertReferentiel(
  supabase: ReturnType<typeof createClient>,
  entree: { nomLocal: string; typeProduit: string; descriptionDouane: string; hsCode: string | null }
): Promise<{ error: string } | { success: true }> {
  const nomLocal = entree.nomLocal.trim();
  const nomNormalise = normaliserNomReferentiel(nomLocal);

  const { data: existant } = await supabase
    .from("douane_produits_referentiel")
    .select("id")
    .eq("nom_normalise", nomNormalise)
    .maybeSingle();

  const champs = {
    type_produit: entree.typeProduit.trim(),
    description_douane: entree.descriptionDouane.trim(),
    hs_code: entree.hsCode,
  };

  const { error } = existant
    ? await supabase
        .from("douane_produits_referentiel")
        .update({ ...champs, actif: true })
        .eq("id", existant.id)
    : await supabase.from("douane_produits_referentiel").insert({
        nom_local: nomLocal,
        nom_normalise: nomNormalise,
        synonymes: [],
        ...champs,
      });

  if (error) return { error: error.message };
  revalidatePath("/gestion-douaniere/referentiel");
  return { success: true };
}

/** Ce que « Relancer » (ou la correction d'un nom) a changé, en clair : affiché à l'agent. */
export type ExplicationRelance = {
  nom: string;
  /** Nom avant, s'il a changé (correction de l'agent ou synonyme du référentiel, ex. « ande »). */
  ancienNom: string | null;
  source: "referentiel" | "ia";
  /** Confiance de la ligne après le recalcul (0 à 1). */
  confiance: number;
  /** Raisonnement en français : pourquoi ce classement et cette description. */
  pourquoi: string;
  avant: { type_produit: string; description_douane: string; hs_code: string | null };
  apres: { type_produit: string; description_douane: string; hs_code: string };
  /** Autres lignes du même nom corrigées automatiquement (colis pas encore validés). */
  propagees: number;
  /** Classement enregistré dans le référentiel (faux si l'estimation de l'IA est trop incertaine). */
  memorise: boolean;
  /** Ce qui a déclenché le recalcul : le bouton « Relancer » ou la correction du nom. */
  declencheur: "relance" | "correction_nom";
};

type ResultatReclassement =
  | { error: string }
  | { success: true; hsCode: string; source: "referentiel" | "ia"; explication: ExplicationRelance };

/**
 * Reclasse un produit d'après son nom : met à jour la ligne (type, DESCRIPTION DOUANE, code HS,
 * confiance) et le référentiel, et prépare l'explication. Sert au bouton « Relancer » et à la
 * correction d'un nom (l'ancien classement n'ayant alors plus de sens).
 */
async function reclasserProduit(
  supabase: ReturnType<typeof createClient>,
  produitId: string,
  nom: string,
  avant: AvantProduit,
  champsBase: ChampsProduit = {}
): Promise<ResultatReclassement> {
  const resultat = await reclassifierProduit(supabase, nom);
  if ("error" in resultat) return resultat;

  // Une entrée du référentiel au nom d'un synonyme (« ande ») impose son nom.
  const nomFinal = resultat.nom_canonique ?? nom;

  // Classement validé par un humain (référentiel) : confiance haute. Estimation de l'IA : sa propre
  // confiance, « à vérifier » et pas mémorisée tant qu'elle est sous le seuil.
  const fiable = resultat.source === "referentiel" || resultat.confiance >= confidenceThreshold();
  const confiance = resultat.source === "referentiel" ? CONFIANCE_CORRIGEE : resultat.confiance;
  const declencheur = nom !== avant.description_produit.trim() ? "correction_nom" : "relance";

  const resultatProduit = await corrigerProduit(
    produitId,
    {
      ...champsBase,
      type_produit: resultat.type_produit,
      description_douane: resultat.description_douane,
      hs_code: resultat.hs_code,
      ...(nomFinal !== avant.description_produit.trim() ? { description_produit: nomFinal } : {}),
    },
    {
      confiance,
      hsCodeSource: resultat.source === "referentiel" ? "referentiel" : "ia",
      hsStatus: fiable ? "propose" : "a_verifier",
      memoriser: fiable,
    }
  );
  if ("error" in resultatProduit) return resultatProduit;

  if (fiable) {
    const resultatReferentiel = await upsertReferentiel(supabase, {
      nomLocal: nomFinal,
      typeProduit: resultat.type_produit,
      descriptionDouane: resultat.description_douane,
      hsCode: resultat.hs_code,
    });
    if ("error" in resultatReferentiel) {
      return { error: "HS code mis à jour, mais référentiel non enregistré : " + resultatReferentiel.error };
    }
  }

  revalidatePath("/gestion-douaniere");
  return {
    success: true,
    hsCode: resultat.hs_code,
    source: resultat.source,
    explication: {
      nom: nomFinal,
      ancienNom: avant.description_produit.trim() !== nomFinal.trim() ? avant.description_produit : null,
      source: resultat.source,
      confiance,
      pourquoi: resultat.explication,
      avant: {
        type_produit: avant.type_produit,
        description_douane: avant.description_douane,
        hs_code: avant.hs_code,
      },
      apres: {
        type_produit: resultat.type_produit,
        description_douane: resultat.description_douane,
        hs_code: resultat.hs_code,
      },
      propagees: resultatProduit.propagees ?? 0,
      memorise: fiable,
      declencheur,
    },
  };
}

/**
 * "Relancer" (ExtractionTable) : reclassifie ce produit à partir de son nom actuel — relance le
 * classement, pas de formulaire séparé. Met à jour la ligne (type, DESCRIPTION DOUANE, code HS,
 * confiance) et le référentiel interne, puis explique ce qui a changé et pourquoi.
 */
export async function relancerHsCode(produitId: string): Promise<ResultatReclassement> {
  const supabase = createClient();

  const { data: produit } = await supabase
    .from("douane_produits")
    .select("description_produit, type_produit, description_douane, hs_code")
    .eq("id", produitId)
    .maybeSingle();
  if (!produit) return { error: "Produit introuvable." };

  return reclasserProduit(supabase, produitId, produit.description_produit.trim(), produit);
}

/** Anomalie « terme wolof non identifié : X » → le terme X, sinon null. */
function termeDeLAnomalie(anomalie: string): string | null {
  const m = anomalie.match(/^terme wolof non identifi[ée]e?\s*:\s*(.+)$/i);
  return m ? m[1].trim() : null;
}

/**
 * Corrige UNE anomalie « terme wolof non identifié » sans relancer l'analyse du colis : retrouve la
 * ligne produit qui porte ce terme, la renomme avec le produit indiqué par l'agent (donc reclassée :
 * description douane, code HS, confiance — et le terme est mémorisé comme synonyme dans le
 * référentiel), puis retire l'anomalie de la liste. Les autres lignes du colis ne bougent pas.
 */
export async function corrigerAnomalieTerme(
  commandeId: string,
  terme: string,
  nouveauNom: string
): Promise<{ error: string } | { success: true; relance?: ExplicationRelance; avertissement?: string }> {
  const nom = nouveauNom.trim();
  if (!nom) return { error: "Indique ce que désigne ce terme (ex. « bouye en poudre »)." };

  const supabase = createClient();
  const { data: extraction } = await supabase
    .from("douane_extractions")
    .select("id, anomalies")
    .eq("commande_id", commandeId)
    .maybeSingle();
  if (!extraction) return { error: "Aucune extraction pour ce colis." };

  const { data: lignes } = await supabase
    .from("douane_produits")
    .select("id, description_produit, confiance, hs_status")
    .eq("extraction_id", extraction.id)
    .order("ordre");
  const produits = lignes ?? [];

  const cle = cleSonore(terme);
  // 1) la ligne dont le nom est ce terme (à la graphie près), 2) la ligne qui le contient.
  let cible =
    produits.find((p) => cleSonore(p.description_produit.trim()) === cle) ??
    produits.find((p) => cleSonore(p.description_produit).includes(cle));
  // 3) à défaut, l'unique ligne peu fiable du colis.
  if (!cible) {
    const douteuses = produits.filter((p) => p.hs_status === "a_verifier" || (p.confiance ?? 1) < 0.7);
    if (douteuses.length === 1) cible = douteuses[0];
  }
  if (!cible) {
    return {
      error: `Aucune ligne du colis ne porte « ${terme} ». Utilisez « Modifier » sur la ligne concernée, ou « Ignorer » pour retirer l'alerte.`,
    };
  }

  const resultat = await mettreAJourProduit(cible.id, { description_produit: nom });
  if ("error" in resultat) return resultat;

  const restantes = ((extraction.anomalies as string[] | null) ?? []).filter((a) => termeDeLAnomalie(a) !== terme);
  await supabase.from("douane_extractions").update({ anomalies: restantes }).eq("id", extraction.id);

  revalidatePath(`/gestion-douaniere/${commandeId}`);
  revalidatePath("/gestion-douaniere");
  return { success: true, relance: resultat.relance, avertissement: resultat.avertissement };
}

/** Retire une anomalie de la liste sans rien modifier d'autre (alerte jugée sans objet). */
export async function ignorerAnomalie(
  commandeId: string,
  anomalie: string
): Promise<{ error: string } | { success: true }> {
  const supabase = createClient();
  const { data: extraction } = await supabase
    .from("douane_extractions")
    .select("id, anomalies")
    .eq("commande_id", commandeId)
    .maybeSingle();
  if (!extraction) return { error: "Aucune extraction pour ce colis." };

  const restantes = ((extraction.anomalies as string[] | null) ?? []).filter((a) => a !== anomalie);
  const { error } = await supabase.from("douane_extractions").update({ anomalies: restantes }).eq("id", extraction.id);
  if (error) return { error: error.message };

  revalidatePath(`/gestion-douaniere/${commandeId}`);
  return { success: true };
}

/**
 * « Chercher » : ce que désigne un terme inconnu, comme la recherche « terme + Sénégal » que fait
 * l'agent sur Google. Ne modifie rien : le résultat pré-remplit un champ que l'agent valide.
 */
export async function chercherTerme(
  terme: string
): Promise<{ error: string } | { suggestion: SuggestionTerme }> {
  const suggestion = await rechercherTerme(terme).catch(() => null);
  if (!suggestion) return { error: "Recherche indisponible pour le moment. Utilisez le lien Google." };
  return { suggestion };
}
