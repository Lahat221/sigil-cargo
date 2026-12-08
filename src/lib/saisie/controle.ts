/**
 * Contrôle de la saisie : colis à compléter, doublons, numéros de téléphone sans WhatsApp probable,
 * répartition par ville. Fonctions pures, SANS aucun montant : elles alimentent le tableau de bord
 * des personnes qui enregistrent les colis, qui n'ont pas accès aux chiffres financiers.
 */

import { PAYS_PAR_INDICATIF_LONG, paysParCode, type PaysTelephone } from "@/lib/telephone/pays";

export type ClientSaisie = {
  id: string;
  nom: string;
  telephone: string | null;
  telephone_pays: string | null;
  adresse: string | null;
  /** Résultat d'un essai WhatsApp, si la colonne existe (migration_suivi_saisie.sql). */
  whatsapp_statut?: "oui" | "non" | null;
};

export type ColisSaisie = {
  id: string;
  numero: number;
  statut: string;
  poids_kg: number | null;
  mode_fret: string | null;
  volume_m3: number | null;
  destination: string | null;
  description: string | null;
  nombre_paquets: number | null;
  contenu_verifie: boolean | null;
  video_urls: string[] | null;
  created_at: string;
  projet_id: string;
  client_id: string;
  /** Auteur de l'enregistrement, si la colonne existe (migration_suivi_saisie.sql). */
  created_by?: string | null;
  clients: ClientSaisie | null;
  projets: { nom: string } | null;
};

// ───────────────────────── Téléphones ─────────────────────────

export type StatutTelephone = "ok" | "absent" | "invalide" | "fixe";

export type AnalyseTelephone = {
  statut: StatutTelephone;
  /** Numéro national sans indicatif ni zéro initial (vide si absent). */
  national: string;
  /** Numéro complet sans « + », prêt pour wa.me (vide si absent ou invalide). */
  complet: string;
  /** Explication courte, en français. */
  raison: string;
  /** Pays qui semble correct quand celui qui est enregistré ne convient pas. */
  paysSuggere?: { code: string; nom: string };
};

function chiffres(texte: string | null | undefined): string {
  return (texte ?? "").replace(/\D/g, "");
}

/** Numéro national d'un pays : sans zéro initial, et sans l'indicatif s'il a été tapé dans le numéro. */
function nationalPour(pays: PaysTelephone, brut: string): string {
  const sansZero = (n: string) => (pays.zeroInitial && n.startsWith("0") ? n.slice(1) : n);
  const indicatif = pays.code.slice(1);
  const candidats = [brut];
  if (brut.startsWith(indicatif)) candidats.push(brut.slice(indicatif.length));
  for (const candidat of candidats) {
    const national = sansZero(candidat);
    if (pays.longueurs.includes(national.length)) return national;
  }
  return sansZero(brut);
}

function evaluerPour(pays: PaysTelephone, brut: string): AnalyseTelephone {
  const national = nationalPour(pays, brut);
  const complet = pays.code.slice(1) + national;
  const base = { national };
  if (!pays.longueurs.includes(national.length)) {
    const attendu = pays.longueurs.length === 1 ? `${pays.longueurs[0]} chiffres` : `${pays.longueurs[0]} à ${pays.longueurs[pays.longueurs.length - 1]} chiffres`;
    return { ...base, statut: "invalide", complet: "", raison: `${pays.nom} : ${attendu} attendus, ici ${national.length}` };
  }
  if (pays.special?.(national)) return { ...base, statut: "invalide", complet: "", raison: `Numéro spécial (${pays.nom}) : pas de WhatsApp` };
  if (pays.mobile(national)) return { ...base, statut: "ok", complet, raison: "Numéro mobile valide" };
  if (pays.fixe?.(national) || pays.autreEstFixe) {
    return { ...base, statut: "fixe", complet, raison: `Ligne fixe (${pays.nom}) : WhatsApp peu probable` };
  }
  return { ...base, statut: "invalide", complet: "", raison: `Préfixe ${national.slice(0, 2)} inconnu pour ${pays.nom}` };
}

/** Un autre pays convient-il mieux ? Seulement si l'indicatif de ce pays est tapé au début du numéro. */
function paysPlusProbable(brut: string, actuel: PaysTelephone | null): { code: string; nom: string } | undefined {
  for (const p of PAYS_PAR_INDICATIF_LONG) {
    if (p.code === actuel?.code || !brut.startsWith(p.code.slice(1))) continue;
    if (evaluerPour(p, brut).statut === "ok") return { code: p.code, nom: p.nom };
  }
  return undefined;
}

/**
 * Un numéro peut-il avoir WhatsApp ? Impossible de le savoir pour de bon sans l'API officielle de
 * WhatsApp : on détecte donc ce qui est SÛR (numéro absent, longueur ou préfixe impossibles pour le
 * pays) et ce qui est PROBABLE (ligne fixe). Quand le pays enregistré ne convient pas, on propose
 * celui qui convient (par exemple un numéro commençant par 221 enregistré avec +33).
 */
export function analyserTelephone(telephone: string | null | undefined, pays: string | null | undefined): AnalyseTelephone {
  let brut = chiffres(telephone);
  if (!brut) return { statut: "absent", national: "", complet: "", raison: "Aucun numéro enregistré" };
  if (brut.startsWith("00")) brut = brut.slice(2);

  const actuel = paysParCode(pays) ?? (chiffres(pays) ? null : paysParCode("+33"));
  if (!actuel) {
    // Pays hors liste : seule la longueur peut être vérifiée.
    const indicatif = chiffres(pays);
    const national = brut.startsWith(indicatif) && brut.length - indicatif.length >= 7 ? brut.slice(indicatif.length) : brut;
    if (national.length < 7 || national.length > 14) {
      return { statut: "invalide", national, complet: "", raison: `Longueur inhabituelle (${national.length} chiffres)` };
    }
    return { statut: "ok", national, complet: indicatif + national, raison: "Numéro de forme valide (pays non contrôlé)" };
  }

  const analyse = evaluerPour(actuel, brut);
  if (analyse.statut === "ok") return analyse;
  const suggere = paysPlusProbable(brut, actuel);
  return suggere ? { ...analyse, paysSuggere: suggere } : analyse;
}

/** Clé de comparaison de deux numéros : les 9 derniers chiffres du numéro national. */
export function cleTelephone(telephone: string | null | undefined, pays: string | null | undefined): string | null {
  const { national } = analyserTelephone(telephone, pays);
  return national.length >= 8 ? national.slice(-9) : null;
}

// ───────────────────────── Noms ─────────────────────────

/** Nom comparable : sans accents, casse, ponctuation ni ordre des mots (« Pouye Halima » = « halima pouye »). */
export function cleNom(nom: string | null | undefined): string | null {
  const mots = (nom ?? "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter(Boolean)
    .sort();
  const cle = mots.join(" ");
  return cle.length >= 4 ? cle : null;
}

// ───────────────────────── Doublons ─────────────────────────

export type GroupeDoublons<T> = { cle: string; motif: string; elements: T[] };

/** Clients qui partagent le même numéro, ou le même nom : fiches probablement créées deux fois. */
export function doublonsClients(clients: ClientSaisie[]): GroupeDoublons<ClientSaisie>[] {
  const groupes: GroupeDoublons<ClientSaisie>[] = [];
  const dejaVus = new Set<string>();

  function regrouper(motif: string, cleDe: (c: ClientSaisie) => string | null) {
    const parCle = new Map<string, ClientSaisie[]>();
    for (const c of clients) {
      const cle = cleDe(c);
      if (!cle) continue;
      parCle.set(cle, [...(parCle.get(cle) ?? []), c]);
    }
    for (const [cle, elements] of Array.from(parCle.entries())) {
      if (elements.length < 2) continue;
      // Un même groupe de fiches n'est signalé qu'une fois (numéro ET nom identiques).
      const signature = elements.map((e) => e.id).sort().join("|");
      if (dejaVus.has(signature)) continue;
      dejaVus.add(signature);
      groupes.push({ cle, motif, elements });
    }
  }

  regrouper("Même numéro de téléphone", (c) => cleTelephone(c.telephone, c.telephone_pays));
  regrouper("Même nom", (c) => cleNom(c.nom));
  return groupes;
}

function cleDescription(texte: string | null): string {
  return (texte ?? "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
}

/** Colis enregistrés deux fois : même client, même départ, même poids et même description. */
export function doublonsColis(colis: ColisSaisie[]): GroupeDoublons<ColisSaisie>[] {
  const parCle = new Map<string, ColisSaisie[]>();
  for (const c of colis) {
    if (c.statut === "annulee") continue;
    const description = cleDescription(c.description);
    if (description.length < 3) continue;
    const cle = [c.client_id, c.projet_id, c.poids_kg ?? c.volume_m3 ?? "", description].join("¦");
    parCle.set(cle, [...(parCle.get(cle) ?? []), c]);
  }
  return Array.from(parCle.entries())
    .filter(([, elements]) => elements.length > 1)
    .map(([cle, elements]) => ({
      cle,
      motif: "Même client, même départ, même poids et même contenu",
      elements: elements.sort((a, b) => a.numero - b.numero),
    }));
}

// ───────────────────────── Colis à compléter ─────────────────────────

export type ManqueColis = {
  /** À corriger : le colis ne peut pas partir proprement sans. */
  importants: string[];
  /** Utile mais pas bloquant. */
  conseilles: string[];
};

const HEURES_VERIFICATION = 48;

export function manquesDuColis(c: ColisSaisie, { destinationRequise }: { destinationRequise: boolean }): ManqueColis {
  const importants: string[] = [];
  const conseilles: string[] = [];

  if ((c.description ?? "").trim().length < 3) importants.push("Description");
  if (c.mode_fret === "conteneur") {
    if (!c.volume_m3) importants.push("Volume");
  } else if (!c.poids_kg || c.poids_kg <= 0) {
    importants.push("Poids");
  } else if (c.poids_kg > 100 || c.poids_kg < 0.2) {
    importants.push("Poids à contrôler");
  }
  if (destinationRequise && !(c.destination ?? "").trim()) importants.push("Destination");
  if (!c.nombre_paquets || c.nombre_paquets < 1) importants.push("Nombre de paquets");
  if (!c.clients) {
    importants.push("Client");
  } else if (!chiffres(c.clients.telephone)) {
    importants.push("Téléphone du client");
  }

  if (!c.video_urls || c.video_urls.length === 0) conseilles.push("Vidéo du colis");
  if (c.clients && !(c.clients.adresse ?? "").trim()) conseilles.push("Adresse du client");
  return { importants, conseilles };
}

/** Colis arrivé depuis plus de 48 h et dont le contenu n'est toujours pas vérifié. */
export function verificationEnRetard(c: ColisSaisie, maintenant: Date = new Date()): boolean {
  if (c.contenu_verifie || c.statut !== "recue") return false;
  return maintenant.getTime() - new Date(c.created_at).getTime() > HEURES_VERIFICATION * 3_600_000;
}

// ───────────────────────── Répartition ─────────────────────────

export type LigneVille = {
  ville: string;
  colis: number;
  poidsKg: number;
  aCompleter: number;
};

/** Colis, poids et colis à compléter par ville de destination (colis annulés exclus). */
export function repartitionParVille(
  colis: ColisSaisie[],
  estIncomplet: (c: ColisSaisie) => boolean
): LigneVille[] {
  const parVille = new Map<string, LigneVille>();
  for (const c of colis) {
    if (c.statut === "annulee") continue;
    const ville = (c.destination ?? "").trim() || "Non renseignée";
    const ligne = parVille.get(ville) ?? { ville, colis: 0, poidsKg: 0, aCompleter: 0 };
    ligne.colis += 1;
    ligne.poidsKg += c.poids_kg ?? 0;
    if (estIncomplet(c)) ligne.aCompleter += 1;
    parVille.set(ville, ligne);
  }
  return Array.from(parVille.values()).sort((a, b) => b.colis - a.colis);
}
