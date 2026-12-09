import { zodTextFormat } from "openai/helpers/zod";
import { z } from "zod";
import { getOpenAIClient, douaneModel, douaneReasoning } from "./openai";
import { glossaireWolof } from "./glossaire";

const SuggestionSchema = z.object({
  nom_produit: z.string(),
  explication: z.string(),
  certain: z.boolean(),
});

export type SuggestionTerme = {
  /** Nom du produit en français, court (ex. « pulpe de baobab en poudre »). */
  nom: string;
  explication: string;
  certain: boolean;
  /** « google » : Gemini avec la recherche Google ; « web » : recherche internet « terme + Sénégal » ; « modele » : connaissances de l'IA seules. */
  source: "google" | "web" | "modele";
};

const CONSIGNE = `Tu aides un agent d'une société de transport de colis Sénégal → France à comprendre un mot de la
description d'un colis (français, wolof ou autre langue locale, orthographe phonétique très variable).
Fais comme l'agent : cherche « <mot> Sénégal » sur internet et retiens ce que désigne le mot au Sénégal (produit,
aliment, plat, plante, vêtement, cosmétique…). Si le mot est mal écrit, trouve l'écriture courante.
Réponds par :
- "nom_produit" : le nom du produit en français, COURT et utilisable sur une déclaration (ex. « mil concassé »,
  « poudre de pulpe de baobab », « plat à base de mil, bissap et arachide » -> préfère « mélange pour plat à base de mil »).
  S'il s'agit d'un plat préparé, donne le nom du plat avec son ingrédient principal.
- "explication" : 1 à 2 phrases simples : ce que c'est, ce qu'il contient.
- "certain" : false si tu n'as rien trouvé de fiable ou si le mot est ambigu — dans ce cas ne devine pas.`;

/**
 * Gemini (Google) avec la recherche Google : le plus proche de « mot Sénégal » tapé sur Google.
 * Actif seulement si GEMINI_API_KEY est définie. Sortie JSON demandée dans le texte (Gemini ne
 * permet pas le format structuré avec l'outil de recherche).
 */
async function rechercherAvecGemini(mot: string): Promise<SuggestionTerme | null> {
  const cle = process.env.GEMINI_API_KEY;
  if (!cle) return null;
  const modele = process.env.GEMINI_MODEL || "gemini-2.5-flash";
  const reponse = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(modele)}:generateContent`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": cle },
      body: JSON.stringify({
        systemInstruction: {
          parts: [
            {
              text: `${CONSIGNE}

${glossaireWolof()}

Réponds UNIQUEMENT par un objet JSON, sans texte autour ni bloc de code : {"nom_produit": string, "explication": string, "certain": boolean}.`,
            },
          ],
        },
        contents: [{ role: "user", parts: [{ text: `Mot à identifier : « ${mot} ». Recherche : « ${mot} Sénégal ».` }] }],
        tools: [{ google_search: {} }],
      }),
      signal: AbortSignal.timeout(45_000),
    }
  );
  if (!reponse.ok) return null;
  const donnees = (await reponse.json()) as {
    candidates?: { content?: { parts?: { text?: string }[] } }[];
  };
  const texte = (donnees.candidates?.[0]?.content?.parts ?? []).map((p) => p.text ?? "").join("");
  const json = texte.match(/\{[\s\S]*\}/)?.[0];
  if (!json) return null;
  const r = SuggestionSchema.safeParse(JSON.parse(json));
  if (!r.success) return null;
  return {
    nom: r.data.nom_produit.trim(),
    explication: r.data.explication.trim(),
    certain: r.data.certain,
    source: "google",
  };
}

/** Cherche ce que désigne un terme (équivalent de « terme Sénégal » sur Google). Jamais bloquant : null si indisponible. */
export async function rechercherTerme(terme: string): Promise<SuggestionTerme | null> {
  const mot = terme.trim();
  if (!mot) return null;
  try {
    const g = await rechercherAvecGemini(mot);
    if (g) return g;
  } catch {
    // Gemini indisponible : on retombe sur OpenAI.
  }
  const client = getOpenAIClient();

  const appeler = async (avecWeb: boolean) => {
    const reponse = await client.responses.parse({
      model: douaneModel(),
      ...douaneReasoning(),
      ...(avecWeb ? { tools: [{ type: "web_search" as const }] } : {}),
      input: [
        { role: "system", content: `${CONSIGNE}\n\n${glossaireWolof()}` },
        { role: "user", content: `Mot à identifier : « ${mot} ». Recherche : « ${mot} Sénégal ».` },
      ],
      text: { format: zodTextFormat(SuggestionSchema, "suggestion_terme") },
    });
    return reponse.output_parsed;
  };

  try {
    const r = await appeler(true);
    if (r) return { nom: r.nom_produit.trim(), explication: r.explication.trim(), certain: r.certain, source: "web" };
  } catch {
    // Recherche web indisponible sur ce modèle / ce compte : on retombe sur les connaissances de l'IA.
  }
  try {
    const r = await appeler(false);
    if (r) return { nom: r.nom_produit.trim(), explication: r.explication.trim(), certain: r.certain, source: "modele" };
  } catch {
    // ignoré
  }
  return null;
}
