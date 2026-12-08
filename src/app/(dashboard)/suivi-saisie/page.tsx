import Link from "next/link";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getUtilisateurAutorise } from "@/lib/auth/profil";
import { BRAND } from "@/lib/brand";
import { PIPELINE, STATUT_LABELS } from "@/lib/commandes/statuts";
import { KpiCard } from "@/components/dashboard/KpiCard";
import { BarChart } from "@/components/dashboard/BarChart";
import { CorrectionRapide } from "@/components/commandes/CorrectionRapide";
import { BoutonSaisie } from "@/components/commandes/BoutonSaisie";
import { FiltresSaisie } from "@/components/commandes/FiltresSaisie";
import {
  analyserTelephone,
  doublonsClients,
  doublonsColis,
  manquesDuColis,
  repartitionParVille,
  verificationEnRetard,
  type ClientSaisie,
  type ColisSaisie,
} from "@/lib/saisie/controle";
import type { StatutCommande } from "@/types/database.types";

export const dynamic = "force-dynamic";

// AUCUN montant sur cette page : elle est faite pour les personnes qui enregistrent les colis et
// n'ont pas accès aux chiffres financiers. Les requêtes ci-dessous ne demandent jamais de prix.
const colonnesColis = (auteur: boolean, whatsapp: boolean) =>
  `id, numero, statut, poids_kg, mode_fret, volume_m3, destination, description, nombre_paquets, contenu_verifie, video_urls, created_at, projet_id, client_id${auteur ? ", created_by" : ""}, clients(id, nom, telephone, telephone_pays, adresse${whatsapp ? ", whatsapp_statut" : ""}), projets(nom)`;

const FILTRES_MANQUE: { cle: string; label: string; motif: (m: string) => boolean }[] = [
  { cle: "description", label: "Sans contenu", motif: (m) => m === "Description" },
  { cle: "poids", label: "Poids", motif: (m) => m.startsWith("Poids") || m === "Volume" },
  { cle: "destination", label: "Destination", motif: (m) => m === "Destination" },
  { cle: "paquets", label: "Paquets", motif: (m) => m === "Nombre de paquets" },
  { cle: "telephone", label: "Téléphone", motif: (m) => m === "Téléphone du client" || m === "Client" },
  { cle: "video", label: "Vidéo", motif: (m) => m === "Vidéo du colis" },
];

const dateCourte = new Intl.DateTimeFormat("fr-FR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
const jourFormatter = new Intl.DateTimeFormat("fr-FR", { day: "2-digit", month: "2-digit" });
const poidsFormatter = new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 1 });

/** Lit une table par tranches de 1000 (limite de l'API) : jusqu'à 10 000 lignes. */
async function chargerTout<T>(
  lire: (de: number, a: number) => PromiseLike<{ data: unknown[] | null }>
): Promise<T[]> {
  const lignes: T[] = [];
  for (let page = 0; page < 10; page++) {
    const { data } = await lire(page * 1000, page * 1000 + 999);
    const morceau = (data ?? []) as T[];
    lignes.push(...morceau);
    if (morceau.length < 1000) break;
  }
  return lignes;
}

function Section({
  id,
  titre,
  sousTitre,
  children,
  alerte = false,
}: {
  id: string;
  titre: string;
  sousTitre?: string;
  children: React.ReactNode;
  alerte?: boolean;
}) {
  return (
    <section id={id} className="mb-6 scroll-mt-4 rounded-xl border border-slate-200/70 bg-white p-4 shadow-sm sm:p-5">
      <h2 className={`text-base font-semibold ${alerte ? "text-amber-700" : "text-ink"}`}>{titre}</h2>
      {sousTitre && <p className="mb-3 text-xs text-slate-500">{sousTitre}</p>}
      {!sousTitre && <div className="mb-3" />}
      {children}
    </section>
  );
}

function LienKpi({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <a href={href} className="block rounded-xl transition-transform hover:-translate-y-0.5" title="Cliquer pour voir le détail">
      {children}
    </a>
  );
}

function Vide({ texte }: { texte: string }) {
  return <p className="rounded-md bg-emerald-50 px-3 py-2 text-sm text-emerald-800">✓ {texte}</p>;
}

function Puce({ texte, ton }: { texte: string; ton: "rouge" | "gris" }) {
  return (
    <span
      className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${
        ton === "rouge" ? "bg-red-50 text-red-700" : "bg-slate-100 text-slate-600"
      }`}
    >
      {texte}
    </span>
  );
}

export default async function SuiviSaisiePage({
  searchParams,
}: {
  searchParams: { projet?: string; depuis?: string; manque?: string; ville?: string; etape?: string; tous?: string };
}) {
  const profil = await getUtilisateurAutorise("suivi-saisie");
  if (!profil) redirect("/commandes");

  const supabase = createClient();
  const { data: projets } = await supabase
    .from("projets")
    .select("id, nom")
    .order("created_at", { ascending: false });

  // Le fret affiché : celui du filtre ; sans choix, le plus récent (les anciens frets n'ont pas
  // tous les champs d'aujourd'hui et noyaient la liste). « Tous les frets » reste possible.
  const projetChoisi = searchParams.projet === "tous" ? "" : searchParams.projet || projets?.[0]?.id || "";
  const nomProjetChoisi = (projets ?? []).find((p) => p.id === projetChoisi)?.nom ?? null;
  const depuisJours = searchParams.depuis === "7" ? 7 : searchParams.depuis === "30" ? 30 : null;
  const depuis = depuisJours ? new Date(Date.now() - depuisJours * 86_400_000).toISOString() : null;

  // Deux colonnes facultatives (migration_suivi_saisie.sql) : on regarde si elles existent.
  const [sondeAuteur, sondeWhatsapp] = await Promise.all([
    supabase.from("commandes").select("created_by").limit(1),
    supabase.from("clients").select("whatsapp_statut").limit(1),
  ]);
  const auteurDispo = !sondeAuteur.error;
  const whatsappDispo = !sondeWhatsapp.error;

  const [colisBruts, clients] = await Promise.all([
    chargerTout<ColisSaisie>((de, a) => {
      let q = supabase.from("commandes").select(colonnesColis(auteurDispo, whatsappDispo)).order("created_at", { ascending: false });
      if (projetChoisi) q = q.eq("projet_id", projetChoisi);
      if (depuis) q = q.gte("created_at", depuis);
      return q.range(de, a);
    }),
    chargerTout<ClientSaisie>((de, a) =>
      supabase
        .from("clients")
        .select(`id, nom, telephone, telephone_pays, adresse${whatsappDispo ? ", whatsapp_statut" : ""}`)
        .order("nom")
        .range(de, a)
    ),
  ]);

  const maintenant = new Date();
  const actifs = colisBruts.filter((c) => c.statut !== "annulee");
  const destinationRequise = BRAND.moduleFranceActif;

  // ── À compléter ──
  const analyses = actifs.map((c) => ({ colis: c, manques: manquesDuColis(c, { destinationRequise }) }));
  const incomplets = analyses.filter((a) => a.manques.importants.length > 0);
  const incompletsParId = new Set(incomplets.map((a) => a.colis.id));
  const manquesParId = new Map(analyses.map((a) => [a.colis.id, a.manques]));
  const sansContenu = analyses.filter((a) => a.manques.importants.includes("Description"));

  const filtre = FILTRES_MANQUE.find((f) => f.cle === searchParams.manque);
  const listeCompleter = (filtre ? incomplets.filter((a) => a.manques.importants.some(filtre.motif) || a.manques.conseilles.some(filtre.motif)) : incomplets)
    .sort((a, b) => b.manques.importants.length - a.manques.importants.length || b.colis.numero - a.colis.numero);
  const sansVideo = filtre?.cle === "video" ? analyses.filter((a) => a.manques.conseilles.includes("Vidéo du colis")) : [];
  const listeAffichee = filtre?.cle === "video" ? sansVideo : listeCompleter;

  // ── Téléphones ──
  const clientsDuPerimetre = new Map<string, { client: ClientSaisie; colis: number }>();
  for (const c of actifs) {
    if (!c.clients) continue;
    const entree = clientsDuPerimetre.get(c.clients.id) ?? { client: c.clients, colis: 0 };
    entree.colis += 1;
    clientsDuPerimetre.set(c.clients.id, entree);
  }
  const ORDRE_TEL: Record<string, number> = { absent: 0, invalide: 1, fixe: 2, ok: 3 };
  const telephonesAProbleme = Array.from(clientsDuPerimetre.values())
    .map((e) => ({ ...e, analyse: analyserTelephone(e.client.telephone, e.client.telephone_pays) }))
    .filter((e) => e.client.whatsapp_statut !== "oui" && (e.analyse.statut !== "ok" || e.client.whatsapp_statut === "non"))
    .sort((a, b) => ORDRE_TEL[a.analyse.statut] - ORDRE_TEL[b.analyse.statut] || b.colis - a.colis);

  // ── Doublons ──
  // Avec un fret ou une période choisis, on ne montre que les doublons qui concernent ses colis.
  const filtreActif = Boolean(projetChoisi || depuis);
  const groupesClients = doublonsClients(clients).filter(
    (g) => !filtreActif || g.elements.some((e) => clientsDuPerimetre.has(e.id))
  );
  const groupesColis = doublonsColis(actifs);
  const colisParClient = new Map<string, number>();
  if (groupesClients.length > 0) {
    const liens = await chargerTout<{ client_id: string }>((de, a) => supabase.from("commandes").select("client_id").range(de, a));
    for (const l of liens) colisParClient.set(l.client_id, (colisParClient.get(l.client_id) ?? 0) + 1);
  }

  // ── Qui a saisi quoi (si la colonne created_by existe) ──
  const noms = new Map<string, string>();
  if (auteurDispo) {
    const { data: profils } = await supabase.from("profiles").select("id, nom, email");
    for (const pr of profils ?? []) noms.set(pr.id, pr.nom || pr.email);
  }
  const parAgent = new Map<string, { agent: string; colis: number; incomplets: number }>();
  if (auteurDispo) {
    for (const c of actifs) {
      const cle = c.created_by ?? "inconnu";
      const ligne = parAgent.get(cle) ?? {
        agent: c.created_by ? noms.get(c.created_by) ?? "Utilisateur supprimé" : "Auteur inconnu (avant le suivi)",
        colis: 0,
        incomplets: 0,
      };
      ligne.colis += 1;
      if (incompletsParId.has(c.id)) ligne.incomplets += 1;
      parAgent.set(cle, ligne);
    }
  }
  const lignesAgents = Array.from(parAgent.values()).sort((a, b) => b.colis - a.colis);

  // ── Vérification ──
  const enRetard = actifs.filter((c) => verificationEnRetard(c, maintenant));

  // ── Répartitions ──
  const villes = repartitionParVille(actifs, (c) => incompletsParId.has(c.id));
  const plusGrosseVille = Math.max(...villes.map((v) => v.colis), 1);
  const parStatut = PIPELINE.map((statut) => ({
    statut,
    nombre: actifs.filter((c) => c.statut === statut).length,
  }));
  const poidsTotal = actifs.reduce((somme, c) => somme + (c.poids_kg ?? 0), 0);

  const jours = Array.from({ length: 14 }, (_, i) => {
    const d = new Date(maintenant);
    d.setHours(0, 0, 0, 0);
    d.setDate(d.getDate() - (13 - i));
    return d;
  });
  const parJour = jours.map((jour) => {
    const fin = new Date(jour);
    fin.setDate(fin.getDate() + 1);
    return {
      label: jourFormatter.format(jour),
      value: actifs.filter((c) => {
        const t = new Date(c.created_at);
        return t >= jour && t < fin;
      }).length,
    };
  });

  const nbDoublons = groupesClients.length + groupesColis.length;
  const lienFiltre = (params: Record<string, string | undefined>) => {
    const q = new URLSearchParams();
    const fusion = { projet: searchParams.projet, depuis: searchParams.depuis, ...params };
    for (const [k, v] of Object.entries(fusion)) if (v) q.set(k, v);
    const texte = q.toString();
    return `/suivi-saisie${texte ? `?${texte}` : ""}`;
  };

  const detail = searchParams.ville
    ? { titre: `Colis pour ${searchParams.ville}`, colis: actifs.filter((c) => ((c.destination ?? "").trim() || "Non renseignée") === searchParams.ville) }
    : searchParams.etape
      ? { titre: `Colis : ${STATUT_LABELS[searchParams.etape as StatutCommande] ?? searchParams.etape}`, colis: actifs.filter((c) => c.statut === searchParams.etape) }
      : searchParams.tous === "1"
        ? { titre: `Tous les colis${nomProjetChoisi ? ` — ${nomProjetChoisi}` : ""}`, colis: actifs }
        : null;

  return (
    <div>
      <div className="mb-4">
        <h1 className="text-xl font-bold text-ink">Suivi des enregistrements</h1>
        <p className="text-sm text-slate-500">
          Ce qu&apos;il reste à compléter, les doublons et les numéros à vérifier. Aucun montant n&apos;est affiché ici.
        </p>
      </div>

      <FiltresSaisie projets={projets ?? []} projet={searchParams.projet === "tous" ? "tous" : projetChoisi} depuis={searchParams.depuis ?? ""} />

      <div className="mb-6 grid grid-cols-2 gap-3 lg:grid-cols-3 xl:grid-cols-6">
        <LienKpi href={lienFiltre({ tous: "1" }) + "#detail"}><KpiCard label="Colis enregistrés" valeur={actifs.length.toString()} sousTitre={`${poidsFormatter.format(poidsTotal)} kg au total`} couleur="bg-blue-50 text-blue-600" icone="#" /></LienKpi>
        <LienKpi href="#a-completer"><KpiCard label="À compléter" valeur={incomplets.length.toString()} sousTitre={`dont ${sansContenu.length} sans contenu`} couleur="bg-amber-50 text-amber-600" icone="!" /></LienKpi>
        <LienKpi href="#doublons"><KpiCard label="Doublons suspects" valeur={nbDoublons.toString()} sousTitre={`${groupesClients.length} client(s), ${groupesColis.length} colis`} couleur="bg-purple-50 text-purple-600" icone="2" /></LienKpi>
        <LienKpi href="#whatsapp"><KpiCard label="WhatsApp douteux" valeur={telephonesAProbleme.length.toString()} sousTitre="numéros absents, invalides ou fixes" couleur="bg-green-50 text-green-600" icone="✆" /></LienKpi>
        <LienKpi href="#verification"><KpiCard label="Vérification en retard" valeur={enRetard.length.toString()} sousTitre="reçus depuis plus de 48 h" couleur="bg-red-50 text-red-600" icone="⏱" /></LienKpi>
        <LienKpi href="#villes"><KpiCard label="Clients" valeur={clientsDuPerimetre.size.toString()} sousTitre={filtreActif ? "clients de ce fret" : "fiches enregistrées"} couleur="bg-slate-100 text-slate-600" icone="👤" /></LienKpi>
      </div>

      {/* ── Détail d'une ville, d'une étape, ou de tous les colis ── */}
      {detail && (
        <Section
          id="detail"
          titre={`${detail.titre} (${detail.colis.length})`}
          sousTitre="Cliquez sur un colis pour le voir, ou sur « Modifier » pour le corriger."
        >
          <div className="mb-2">
            <Link href={lienFiltre({})} className="text-xs font-medium text-navy hover:underline">
              ✕ Fermer le détail
            </Link>
          </div>
          {detail.colis.length === 0 ? (
            <p className="text-sm text-slate-500">Aucun colis.</p>
          ) : (
            <ul className="divide-y divide-slate-100">
              {detail.colis.slice(0, 100).map((c) => {
                const manques = manquesParId.get(c.id);
                return (
                  <li key={c.id} className="py-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="text-sm">
                        <Link href={`/commandes/${c.id}`} className="font-semibold text-navy hover:underline">
                          Colis #{c.numero}
                        </Link>
                        <span className="text-slate-600"> · {c.clients?.nom ?? "Client inconnu"}</span>
                        <span className="text-xs text-slate-400">
                          {" "}
                          · {c.destination ?? "—"} · {STATUT_LABELS[c.statut as StatutCommande]} · {c.poids_kg !== null ? `${poidsFormatter.format(c.poids_kg)} kg` : "poids ?"}
                        </span>
                      </div>
                      <span className="flex gap-1.5">
                        <Link href={`/commandes/${c.id}`} className="rounded-md border border-slate-300 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50">
                          Voir
                        </Link>
                        <Link href={`/commandes/${c.id}/modifier`} className="rounded-md bg-navy px-2.5 py-1 text-xs font-medium text-white hover:bg-navy-2">
                          Modifier
                        </Link>
                      </span>
                    </div>
                    {manques && (manques.importants.length > 0 || manques.conseilles.length > 0) && (
                      <div className="mt-1 flex flex-wrap gap-1">
                        {manques.importants.map((m) => (
                          <Puce key={m} texte={m} ton="rouge" />
                        ))}
                        {manques.conseilles.map((m) => (
                          <Puce key={m} texte={m} ton="gris" />
                        ))}
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
          {detail.colis.length > 100 && <p className="mt-2 text-xs text-slate-500">{detail.colis.length - 100} autre(s) : affinez avec le filtre de fret.</p>}
        </Section>
      )}

      {/* ── Colis sans contenu ── */}
      <Section
        id="sans-contenu"
        titre={`Colis sans contenu (${sansContenu.length})`}
        sousTitre="La description du contenu est vide ou trop courte : écrivez-la ici, elle est enregistrée tout de suite."
        alerte={sansContenu.length > 0}
      >
        {sansContenu.length === 0 ? (
          <Vide texte="Tous les colis ont une description." />
        ) : (
          <ul className="divide-y divide-slate-100">
            {sansContenu.slice(0, 40).map(({ colis: c }) => (
              <li key={c.id} className="grid gap-2 py-3 sm:grid-cols-[14rem_1fr] sm:items-start">
                <div className="text-sm">
                  <Link href={`/commandes/${c.id}`} className="font-semibold text-navy hover:underline">
                    Colis #{c.numero}
                  </Link>
                  <p className="text-slate-600">{c.clients?.nom ?? "Client inconnu"}</p>
                  <p className="text-xs text-slate-400">
                    {c.destination ?? "Destination ?"} · {c.poids_kg !== null ? `${poidsFormatter.format(c.poids_kg)} kg` : "poids ?"} ·{" "}
                    {dateCourte.format(new Date(c.created_at))}
                  </p>
                </div>
                <CorrectionRapide type="description" id={c.id} placeholder="Ex. 2 boîtes de thiakry, 1 boubou…" initial={c.description ?? ""} rows={2} />
              </li>
            ))}
          </ul>
        )}
        {sansContenu.length > 40 && (
          <p className="mt-2 text-xs text-slate-500">{sansContenu.length - 40} autre(s) : corrigez ceux-ci, la liste se met à jour.</p>
        )}
      </Section>

      {/* ── À compléter ── */}
      <Section
        id="a-completer"
        titre={`Colis à compléter${nomProjetChoisi ? ` — ${nomProjetChoisi}` : ""} (${incomplets.length})`}
        sousTitre="Chaque colis indique ce qui manque. Le poids et la destination se corrigent dans « Modifier » (le prix est recalculé)."
        alerte={incomplets.length > 0}
      >
        <div className="mb-3 flex flex-wrap gap-1.5">
          <Link href={lienFiltre({ manque: undefined })} className={`rounded-full px-3 py-1 text-xs font-medium ${!filtre ? "bg-navy text-white" : "bg-slate-100 text-slate-700 hover:bg-slate-200"}`}>
            Tous
          </Link>
          {FILTRES_MANQUE.map((f) => {
            const n =
              f.cle === "video"
                ? analyses.filter((a) => a.manques.conseilles.includes("Vidéo du colis")).length
                : incomplets.filter((a) => a.manques.importants.some(f.motif)).length;
            return (
              <Link
                key={f.cle}
                href={lienFiltre({ manque: f.cle })}
                className={`rounded-full px-3 py-1 text-xs font-medium ${filtre?.cle === f.cle ? "bg-navy text-white" : "bg-slate-100 text-slate-700 hover:bg-slate-200"}`}
              >
                {f.label} ({n})
              </Link>
            );
          })}
        </div>

        {listeAffichee.length === 0 ? (
          <Vide texte="Rien à compléter ici." />
        ) : (
          <ul className="divide-y divide-slate-100">
            {listeAffichee.slice(0, 50).map(({ colis: c, manques }) => (
              <li key={c.id} className="py-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-sm">
                    <Link href={`/commandes/${c.id}`} className="font-semibold text-navy hover:underline">
                      Colis #{c.numero}
                    </Link>
                    <span className="text-slate-600"> · {c.clients?.nom ?? "Client inconnu"}</span>
                    <span className="text-xs text-slate-400">
                      {" "}
                      · {c.destination ?? "—"}{nomProjetChoisi ? "" : ` · ${c.projets?.nom ?? "—"}`} · {dateCourte.format(new Date(c.created_at))}
                    </span>
                  </div>
                  <Link href={`/commandes/${c.id}/modifier`} className="rounded-md border border-slate-300 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50">
                    Modifier
                  </Link>
                </div>
                <div className="mt-1.5 flex flex-wrap gap-1">
                  {manques.importants.map((m) => (
                    <Puce key={m} texte={m} ton="rouge" />
                  ))}
                  {manques.conseilles.map((m) => (
                    <Puce key={m} texte={m} ton="gris" />
                  ))}
                </div>
                {manques.importants.includes("Nombre de paquets") && (
                  <div className="mt-2 max-w-xs">
                    <CorrectionRapide type="paquets" id={c.id} placeholder="Nombre de paquets" />
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
        {listeAffichee.length > 50 && <p className="mt-2 text-xs text-slate-500">{listeAffichee.length - 50} autre(s) : filtrez par départ ou par type de manque.</p>}
      </Section>

      {/* ── Numéros WhatsApp ── */}
      <Section
        id="whatsapp"
        titre={`Numéros à vérifier pour WhatsApp (${telephonesAProbleme.length})`}
        sousTitre={`On détecte les numéros absents, impossibles ou fixes. Seul un essai confirme qu'un mobile a WhatsApp : « Tester » ouvre la discussion${whatsappDispo ? ", puis notez le résultat avec les deux boutons." : "."}`}
        alerte={telephonesAProbleme.length > 0}
      >
        {telephonesAProbleme.length === 0 ? (
          <Vide texte="Tous les numéros ont une forme valide de mobile." />
        ) : (
          <ul className="divide-y divide-slate-100">
            {telephonesAProbleme.slice(0, 40).map(({ client, colis, analyse }) => (
              <li key={client.id} className="grid gap-2 py-3 sm:grid-cols-[14rem_1fr] sm:items-start">
                <div className="text-sm">
                  <Link href={`/clients/${client.id}/modifier`} className="font-semibold text-navy hover:underline">
                    {client.nom}
                  </Link>
                  <p className="text-slate-600">{client.telephone ? `${client.telephone_pays ?? "+33"} ${client.telephone}` : "Pas de numéro"}</p>
                  <p className={`text-xs ${analyse.statut === "fixe" && client.whatsapp_statut !== "non" ? "text-amber-700" : "text-red-600"}`}>
                    {client.whatsapp_statut === "non" ? "Essai fait : pas de WhatsApp" : analyse.raison} · {colis} colis
                  </p>
                </div>
                <div className="space-y-1.5">
                  <CorrectionRapide type="telephone" id={client.id} placeholder="Numéro corrigé" initial={client.telephone ?? ""} />
                  <div className="flex flex-wrap items-center gap-2">
                    {analyse.complet && (
                      <a href={`https://wa.me/${analyse.complet}`} target="_blank" rel="noreferrer" className="text-xs font-medium text-green-700 hover:underline">
                        Tester sur WhatsApp ↗
                      </a>
                    )}
                    {analyse.paysSuggere && (
                      <BoutonSaisie
                        action={{ type: "pays", clientId: client.id, indicatif: analyse.paysSuggere.code }}
                        label={`Passer en ${analyse.paysSuggere.nom} (${analyse.paysSuggere.code})`}
                        style="bleu"
                      />
                    )}
                    {whatsappDispo && (
                      <>
                        <BoutonSaisie action={{ type: "whatsapp", clientId: client.id, valeur: "oui" }} label="A WhatsApp ✓" style="vert" />
                        {client.whatsapp_statut !== "non" && (
                          <BoutonSaisie action={{ type: "whatsapp", clientId: client.id, valeur: "non" }} label="Pas de WhatsApp ✗" style="rouge" />
                        )}
                      </>
                    )}
                  </div>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Section>

      {/* ── Doublons ── */}
      <Section
        id="doublons"
        titre={`Doublons suspects (${nbDoublons})`}
        sousTitre="« Garder celle-ci » rattache tous les colis des autres fiches à celle-ci puis supprime les fiches en trop : aucun colis n'est supprimé."
        alerte={nbDoublons > 0}
      >
        {nbDoublons === 0 ? (
          <Vide texte="Aucun doublon détecté." />
        ) : (
          <div className="space-y-3">
            {groupesClients.slice(0, 30).map((g) => (
              <div key={g.motif + g.cle} className="rounded-lg border border-slate-200 p-3">
                <p className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-purple-700">Clients · {g.motif}</p>
                <ul className="space-y-1 text-sm">
                  {g.elements.map((c) => (
                    <li key={c.id} className="flex flex-wrap items-center justify-between gap-2">
                      <span>
                        <span className="font-medium text-slate-900">{c.nom}</span>
                        <span className="text-slate-500"> · {c.telephone ?? "sans numéro"} · {colisParClient.get(c.id) ?? 0} colis</span>
                      </span>
                      <span className="flex items-center gap-2">
                        <Link href={`/clients/${c.id}/modifier`} className="text-xs font-medium text-navy hover:underline">
                          Ouvrir la fiche
                        </Link>
                        <BoutonSaisie
                          action={{ type: "fusion", garderId: c.id, supprimerIds: g.elements.filter((e) => e.id !== c.id).map((e) => e.id) }}
                          label="Garder celle-ci"
                          style="bleu"
                          confirmation={`Garder la fiche « ${c.nom} » et y fusionner ${g.elements.length - 1} autre(s) fiche(s) ? Leurs colis seront rattachés à « ${c.nom} », puis les fiches en trop seront supprimées. Cette action est définitive.`}
                        />
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
            {groupesColis.slice(0, 30).map((g) => (
              <div key={g.cle} className="rounded-lg border border-slate-200 p-3">
                <p className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-purple-700">Colis · {g.motif}</p>
                <ul className="space-y-1 text-sm">
                  {g.elements.map((c) => (
                    <li key={c.id} className="flex flex-wrap items-center justify-between gap-2">
                      <span>
                        <span className="font-medium text-slate-900">Colis #{c.numero}</span>
                        <span className="text-slate-500">
                          {" "}
                          · {c.clients?.nom ?? "—"} · {c.description} · {dateCourte.format(new Date(c.created_at))}
                        </span>
                      </span>
                      <Link href={`/commandes/${c.id}`} className="text-xs font-medium text-navy hover:underline">
                        Ouvrir
                      </Link>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        )}
      </Section>

      {/* ── Colis par ville ── */}
      <Section id="villes" titre="Colis par ville" sousTitre="Nombre de colis, poids et colis encore à compléter pour chaque destination.">
        {villes.length === 0 ? (
          <p className="text-sm text-slate-500">Aucun colis.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-slate-200 text-left text-xs text-slate-500">
                  <th className="py-2 pr-3 font-medium">Ville</th>
                  <th className="py-2 pr-3 font-medium">Colis</th>
                  <th className="py-2 pr-3 font-medium">Poids</th>
                  <th className="py-2 font-medium">À compléter</th>
                </tr>
              </thead>
              <tbody>
                {villes.map((v) => (
                  <tr key={v.ville} className="border-b border-slate-100">
                    <td className="py-2 pr-3 font-medium">
                      <Link href={`${lienFiltre({ ville: v.ville })}#detail`} className="text-navy hover:underline" title="Voir les colis de cette ville">
                        {v.ville}
                      </Link>
                    </td>
                    <td className="py-2 pr-3">
                      <div className="flex items-center gap-2">
                        <span className="w-8 text-right tabular-nums">{v.colis}</span>
                        <div className="h-2 w-24 rounded-full bg-slate-100 sm:w-40">
                          <div className="h-2 rounded-full bg-navy" style={{ width: `${(v.colis / plusGrosseVille) * 100}%` }} />
                        </div>
                      </div>
                    </td>
                    <td className="py-2 pr-3 tabular-nums text-slate-700">{poidsFormatter.format(v.poidsKg)} kg</td>
                    <td className={`py-2 tabular-nums ${v.aCompleter > 0 ? "font-semibold text-amber-700" : "text-slate-400"}`}>{v.aCompleter}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Section>

      {/* ── Qualité de saisie par agent ── */}
      {auteurDispo ? (
        <Section id="agents" titre="Qualité de saisie par agent" sousTitre="Colis enregistrés et part de colis complets, pour chaque personne qui saisit.">
          {lignesAgents.length === 0 ? (
            <p className="text-sm text-slate-500">Aucun colis.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-slate-200 text-left text-xs text-slate-500">
                    <th className="py-2 pr-3 font-medium">Agent</th>
                    <th className="py-2 pr-3 font-medium">Colis saisis</th>
                    <th className="py-2 pr-3 font-medium">À compléter</th>
                    <th className="py-2 font-medium">Complets</th>
                  </tr>
                </thead>
                <tbody>
                  {lignesAgents.map((l) => {
                    const pct = Math.round(((l.colis - l.incomplets) / l.colis) * 100);
                    return (
                      <tr key={l.agent} className="border-b border-slate-100">
                        <td className="py-2 pr-3 font-medium text-slate-900">{l.agent}</td>
                        <td className="py-2 pr-3 tabular-nums">{l.colis}</td>
                        <td className={`py-2 pr-3 tabular-nums ${l.incomplets > 0 ? "font-semibold text-amber-700" : "text-slate-400"}`}>{l.incomplets}</td>
                        <td className="py-2 tabular-nums">{pct} %</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </Section>
      ) : (
        profil.role === "admin" && (
          <p className="mb-6 rounded-md bg-slate-50 px-3 py-2 text-xs text-slate-500">
            Pour voir qui a saisi chaque colis et noter les numéros sans WhatsApp, exécutez une fois « migration_suivi_saisie.sql » dans Supabase (SQL Editor).
          </p>
        )
      )}

      {/* ── Étapes + activité ── */}
      <div className="mb-6 grid gap-6 lg:grid-cols-2">
        <section className="rounded-xl border border-slate-200/70 bg-white p-4 shadow-sm sm:p-5">
          <h2 className="mb-3 text-base font-semibold text-ink">Colis par étape</h2>
          <ul className="space-y-1.5 text-sm">
            {parStatut.map((s) => (
              <li key={s.statut}>
                <Link
                  href={`${lienFiltre({ etape: s.statut })}#detail`}
                  className="flex items-center justify-between rounded px-1.5 py-0.5 hover:bg-slate-50"
                  title="Voir les colis de cette étape"
                >
                  <span className="text-slate-700">{STATUT_LABELS[s.statut as StatutCommande]}</span>
                  <span className="tabular-nums font-semibold text-slate-900">{s.nombre}</span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
        <section className="rounded-xl border border-slate-200/70 bg-white p-4 shadow-sm sm:p-5">
          <h2 className="mb-1 text-base font-semibold text-ink">Colis enregistrés par jour</h2>
          <p className="mb-3 text-xs text-slate-500">14 derniers jours</p>
          <BarChart data={parJour} color="#0A1A33" formatValue={(v) => `${v} colis`} />
        </section>
      </div>

      {/* ── Vérification en retard ── */}
      <Section
        id="verification"
        titre={`Contenu à vérifier depuis plus de 48 h (${enRetard.length})`}
        sousTitre="Colis reçus à Dakar dont le contenu n'a pas encore été contrôlé."
        alerte={enRetard.length > 0}
      >
        {enRetard.length === 0 ? (
          <Vide texte="Aucune vérification en retard." />
        ) : (
          <ul className="divide-y divide-slate-100 text-sm">
            {enRetard.slice(0, 30).map((c) => (
              <li key={c.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <span>
                  <span className="font-semibold text-slate-900">Colis #{c.numero}</span>
                  <span className="text-slate-500">
                    {" "}
                    · {c.clients?.nom ?? "—"} · reçu le {dateCourte.format(new Date(c.created_at))}
                  </span>
                </span>
                <Link href={`/commandes/${c.id}/accuse-reception`} className="text-xs font-medium text-navy hover:underline">
                  Accusé de réception
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Section>
    </div>
  );
}
