import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { getProfilCourant } from "@/lib/auth/profil";
import { StatutBadge, STATUT_LABELS } from "@/components/commandes/StatutBadge";
import { DashboardFiltres } from "@/components/dashboard/DashboardFiltres";
import { BarChart } from "@/components/dashboard/BarChart";
import { KpiCard } from "@/components/dashboard/KpiCard";
import { resumePaiements } from "@/lib/paiements";
import { PIPELINE } from "@/lib/commandes/statuts";
import { repartirParDestination, type ColisRepartition } from "@/lib/commandes/repartition";
import { RepartitionDestinations } from "@/components/dashboard/RepartitionDestinations";
import { AnalyseActivite } from "@/components/dashboard/AnalyseActivite";
import { analyserActivite, evolutionParDepart } from "@/lib/commandes/analyse";
import { chargerParametresSite, reglesPrix } from "@/lib/parametres";
import { compterAlertesDouane } from "@/lib/douane/etapesDepart";
import { MontantsSensibles } from "@/components/dashboard/MontantsSensibles";
import type { StatutCommande } from "@/types/database.types";
import { BRAND } from "@/lib/brand"; // cache-bust: force recompile after BRAND fix

export const dynamic = "force-dynamic";

const montantFormatter = new Intl.NumberFormat("fr-FR", {
  style: "currency",
  currency: BRAND.devise,
});
const jourLabelFormatter = new Intl.DateTimeFormat("fr-FR", {
  day: "2-digit",
  month: "2-digit",
});

const STATUTS_PIPELINE: StatutCommande[] = PIPELINE;

function calculerPeriode(
  periode: string | undefined,
  debut: string | undefined,
  fin: string | undefined
): { debut: string | null; fin: string | null } {
  const maintenant = new Date();

  if (periode === "jour") {
    const d = new Date(maintenant);
    d.setHours(0, 0, 0, 0);
    return { debut: d.toISOString(), fin: null };
  }
  if (periode === "semaine") {
    const d = new Date(maintenant);
    const jour = d.getDay() === 0 ? 7 : d.getDay();
    d.setDate(d.getDate() - jour + 1);
    d.setHours(0, 0, 0, 0);
    return { debut: d.toISOString(), fin: null };
  }
  if (periode === "mois") {
    const d = new Date(maintenant.getFullYear(), maintenant.getMonth(), 1);
    return { debut: d.toISOString(), fin: null };
  }
  if (periode === "personnalise") {
    return {
      debut: debut ? new Date(debut).toISOString() : null,
      fin: fin ? new Date(fin + "T23:59:59").toISOString() : null,
    };
  }
  return { debut: null, fin: null };
}

function joursDeLaPeriode(debut: string | null, fin: string | null): Date[] {
  const finDate = fin ? new Date(fin) : new Date();
  let debutDate: Date;
  if (debut) {
    debutDate = new Date(debut);
  } else {
    debutDate = new Date(finDate);
    debutDate.setDate(debutDate.getDate() - 13);
  }
  const jours: Date[] = [];
  const cur = new Date(debutDate);
  cur.setHours(0, 0, 0, 0);
  const end = new Date(finDate);
  end.setHours(0, 0, 0, 0);
  while (cur <= end && jours.length < 60) {
    jours.push(new Date(cur));
    cur.setDate(cur.getDate() + 1);
  }
  return jours;
}

export default async function TableauDeBordPage({
  searchParams,
}: {
  searchParams: { projet?: string; periode?: string; debut?: string; fin?: string };
}) {
  const supabase = createClient();

  // Les chiffres financiers (CA, dépenses, bénéfice, prix, montants des colis) ne sont chargés QUE pour
  // un admin ou un utilisateur qui a le droit « montants ». Les autres voient volumes et répartition,
  // sans qu'aucun montant ne quitte le serveur (pas seulement masqué à l'écran).
  const profil = await getProfilCourant();
  const voirMontants = profil?.role === "admin" || (profil?.modules ?? []).includes("montants");

  const { data: projets } = await supabase
    .from("projets")
    .select("id, nom, date_depart, created_at, statut")
    .order("created_at", { ascending: false });

  const { debut, fin } = calculerPeriode(
    searchParams.periode,
    searchParams.debut,
    searchParams.fin
  );

  let query = supabase
    .from("commandes")
    .select(
      `id, numero, statut, poids_kg, ${voirMontants ? "montant_total, " : ""}created_at, clients(nom), projets(nom), produits(nom), destination, nombre_paquets, client_id, contenu_verifie${voirMontants ? ", paiements(montant_base)" : ""}`
    )
    .order("created_at", { ascending: false });

  if (searchParams.projet) query = query.eq("projet_id", searchParams.projet);
  if (debut) query = query.gte("created_at", debut);
  if (fin) query = query.lte("created_at", fin);

  const { data: commandesBrutes } = await query;
  type LigneDashboard = {
    id: string;
    numero: number;
    statut: StatutCommande;
    poids_kg: number | null;
    montant_total: number;
    created_at: string;
    clients: { nom: string } | null;
    projets: { nom: string } | null;
    produits: { nom: string } | null;
    destination: string | null;
    nombre_paquets: number | null;
    client_id: string | null;
    contenu_verifie: boolean | null;
    paiements: { montant_base: number }[];
  };
  // Sans le droit « montants », les montants valent 0 : rien de financier ne circule plus dans la page.
  const commandes: LigneDashboard[] = ((commandesBrutes ?? []) as unknown as Partial<LigneDashboard>[]).map(
    (c) => ({ ...(c as LigneDashboard), montant_total: c.montant_total ?? 0, paiements: c.paiements ?? [] })
  );
  const { count: nombreClients } = await supabase
    .from("clients")
    .select("id", { count: "exact", head: true });

  const { count: nbDevisNouveaux } = await supabase
    .from("demandes_devis")
    .select("id", { count: "exact", head: true })
    .eq("statut", "nouvelle");

  const alertesDouane = await compterAlertesDouane(supabase);

  let charges: { montant: number; date_charge: string }[] = [];
  if (voirMontants) {
    let chargesQuery = supabase.from("charges").select("montant, date_charge");
    if (searchParams.projet) chargesQuery = chargesQuery.eq("projet_id", searchParams.projet);
    if (debut) chargesQuery = chargesQuery.gte("date_charge", debut.slice(0, 10));
    if (fin) chargesQuery = chargesQuery.lte("date_charge", fin.slice(0, 10));
    charges = (await chargesQuery).data ?? [];
  }
  const totalDepenses = charges.reduce((sum, c) => sum + c.montant, 0);

  const toutes = commandes;
  const actives = toutes.filter((c) => c.statut !== "annulee");

  const chiffreAffaires = actives.reduce((sum, c) => sum + c.montant_total, 0);
  const benefice = chiffreAffaires - totalDepenses;
  // Encaissé / reste à encaisser (par colis, un trop-perçu n'efface pas le reste d'un autre).
  const resumes = actives.map((c) =>
    resumePaiements(c.montant_total, c.paiements as { montant_base: number }[] | null)
  );
  const encaisse = resumes.reduce((sum, r) => sum + r.paye, 0);
  const resteAEncaisser = resumes.reduce((sum, r) => sum + r.reste, 0);
  const nbAvecReste = resumes.filter((r) => r.reste > 0).length;
  const compteParStatut = STATUTS_PIPELINE.reduce<Record<string, number>>(
    (acc, s) => {
      acc[s] = toutes.filter((c) => c.statut === s).length;
      return acc;
    },
    {}
  );

  const poidsParProduit = new Map<string, number>();
  for (const c of actives) {
    const nom = c.produits?.nom ?? "—";
    poidsParProduit.set(nom, (poidsParProduit.get(nom) ?? 0) + (c.poids_kg ?? 0));
  }
  const meilleurProduit =
    Array.from(poidsParProduit.entries()).sort((a, b) => b[1] - a[1])[0]?.[0] ??
    "—";

  const poidsTotal = actives.reduce((sum, c) => sum + (c.poids_kg ?? 0), 0);

  // Indicateurs "par kg" du projet/de la période filtrée — permettent de
  // voir en un coup d'œil le revient, le prix de vente moyen et la marge
  // réelle par kilo, pas seulement les totaux bruts.
  const coutParKg = poidsTotal > 0 ? totalDepenses / poidsTotal : null;
  const prixVenteParKg = poidsTotal > 0 ? chiffreAffaires / poidsTotal : null;
  const margeParKg =
    coutParKg !== null && prixVenteParKg !== null
      ? prixVenteParKg - coutParKg
      : null;

  const jours = joursDeLaPeriode(debut, fin);
  const caParJourMap = new Map<string, number>();
  for (const c of actives) {
    const cle = c.created_at.slice(0, 10);
    caParJourMap.set(cle, (caParJourMap.get(cle) ?? 0) + c.montant_total);
  }
  const colisParJourMap = new Map<string, number>();
  for (const c of actives) {
    const cle = c.created_at.slice(0, 10);
    colisParJourMap.set(cle, (colisParJourMap.get(cle) ?? 0) + 1);
  }
  const colisParJour = jours.map((j) => ({
    label: jourLabelFormatter.format(j),
    value: colisParJourMap.get(j.toISOString().slice(0, 10)) ?? 0,
  }));
  const caParJour = jours.map((j) => {
    const cle = j.toISOString().slice(0, 10);
    return {
      label: jourLabelFormatter.format(j),
      value: caParJourMap.get(cle) ?? 0,
    };
  });

  const poidsParProjetMap = new Map<string, number>();
  for (const c of actives) {
    const nom = c.projets?.nom ?? "—";
    poidsParProjetMap.set(nom, (poidsParProjetMap.get(nom) ?? 0) + (c.poids_kg ?? 0));
  }
  const poidsParProjet = Array.from(poidsParProjetMap.entries())
    .map(([label, value]) => ({ label, value }))
    .sort((a, b) => b.value - a.value)
    .slice(0, 10);

  const repartition = repartirParDestination(actives as unknown as ColisRepartition[]);

  // Analyse de l'activité : la sélection filtrée (période / départ), et
  // l'évolution sur TOUS les départs pour voir la tendance.
  const seuilPetitColis = reglesPrix(await chargerParametresSite(supabase)).seuilPetitColisKg;
  const { data: toutesBrutes } = await supabase
    .from("commandes")
    .select(`projet_id, poids_kg, client_id${voirMontants ? ", montant_total" : ""}`)
    .neq("statut", "annulee");
  const toutesCommandes = ((toutesBrutes ?? []) as unknown as {
    projet_id: string;
    poids_kg: number | null;
    client_id: string | null;
    montant_total?: number;
  }[]).map((c) => ({ ...c, montant_total: c.montant_total ?? 0 }));
  const analyse = analyserActivite(
    actives as unknown as { poids_kg: number | null; montant_total: number; client_id: string | null }[],
    seuilPetitColis
  );
  const departsEvolution = evolutionParDepart(toutesCommandes, projets ?? [], seuilPetitColis);

  const recentes = toutes.slice(0, 8);

  return (
    <div>
      <h1 className="text-2xl font-bold text-ink">Tableau de bord</h1>
      <p className="mb-6 text-sm text-ink-muted">
        {BRAND.nom} · Vue d&apos;ensemble
      </p>

      {(nbDevisNouveaux ?? 0) > 0 && (
        <Link
          href="/devis?statut=nouvelle"
          className="mb-5 flex items-center justify-between gap-3 rounded-xl border border-gold-1/40 bg-gold-1/10 px-4 py-3 text-sm transition-colors hover:bg-gold-1/15"
        >
          <span className="font-medium text-ink">
            {nbDevisNouveaux} nouvelle{(nbDevisNouveaux ?? 0) > 1 ? "s" : ""} demande
            {(nbDevisNouveaux ?? 0) > 1 ? "s" : ""} de devis à traiter
          </span>
          <span className="font-semibold text-gold-1">Voir →</span>
        </Link>
      )}

      {alertesDouane.total > 0 && (
        <Link
          href="/gestion-douaniere"
          className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-300/50 bg-amber-50 px-4 py-3 text-sm transition-colors hover:bg-amber-100"
        >
          <span className="font-medium text-slate-800">
            Douane : {alertesDouane.total} point{alertesDouane.total > 1 ? "s" : ""} à traiter
            <span className="ml-2 font-normal text-slate-600">
              {[
                alertesDouane.colisEnErreur > 0 ? `${alertesDouane.colisEnErreur} colis en erreur` : null,
                alertesDouane.colisAVerifier > 0 ? `${alertesDouane.colisAVerifier} colis à vérifier` : null,
                alertesDouane.hsAVerifier > 0 ? `${alertesDouane.hsAVerifier} code(s) HS douteux` : null,
                alertesDouane.auditCritiques > 0 ? `${alertesDouane.auditCritiques} alerte(s) d'audit critique(s)` : null,
              ]
                .filter(Boolean)
                .join(" · ")}
            </span>
          </span>
          <span className="font-semibold text-amber-700">Voir →</span>
        </Link>
      )}

      <DashboardFiltres projets={projets ?? []} />

      <div className="mb-8 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <KpiCard
          label="Poids total"
          valeur={`${poidsTotal.toLocaleString("fr-FR")} kg`}
          sousTitre="colis actifs"
          couleur="bg-purple-50 text-purple-600"
          icone="kg"
        />
        <KpiCard
          label="Colis"
          valeur={toutes.length.toString()}
          sousTitre={`${nombreClients ?? 0} client(s) au total`}
          couleur="bg-blue-50 text-blue-600"
          icone="#"
        />
        <KpiCard
          label="Meilleur produit"
          valeur={meilleurProduit}
          sousTitre="par poids expédié"
          couleur="bg-amber-50 text-amber-600"
          icone="★"
          petit
        />
      </div>

      {voirMontants && (
      <MontantsSensibles
        cartes={[
          {
            label: "Chiffre d'affaires",
            valeur: montantFormatter.format(chiffreAffaires),
            sousTitre: `${actives.length} commande(s)`,
            couleur: "bg-green-50 text-green-600",
            icone: "€",
          },
          {
            label: "Encaissé",
            valeur: montantFormatter.format(encaisse),
            sousTitre: "acomptes et paiements reçus",
            couleur: "bg-green-50 text-green-600",
            icone: "✓",
          },
          {
            label: "Reste à encaisser",
            valeur: montantFormatter.format(resteAEncaisser),
            sousTitre: `${nbAvecReste} colis à solder`,
            couleur: "bg-amber-50 text-amber-600",
            icone: "⏳",
          },
          {
            label: "Dépenses",
            valeur: montantFormatter.format(totalDepenses),
            sousTitre: `${(charges ?? []).length} charge(s)`,
            couleur: "bg-red-50 text-red-600",
            icone: "−",
          },
          {
            label: "Bénéfice",
            valeur: montantFormatter.format(benefice),
            sousTitre: "CA − dépenses",
            couleur:
              benefice >= 0
                ? "bg-green-50 text-green-600"
                : "bg-red-50 text-red-600",
            icone: benefice >= 0 ? "↑" : "↓",
          },
          {
            label: "Revient / kg",
            valeur:
              coutParKg !== null ? `${montantFormatter.format(coutParKg)}/kg` : "—",
            sousTitre: "dépenses ÷ poids expédié",
            couleur: "bg-red-50 text-red-600",
            icone: "⌀",
          },
          {
            label: "Prix de vente moyen / kg",
            valeur:
              prixVenteParKg !== null
                ? `${montantFormatter.format(prixVenteParKg)}/kg`
                : "—",
            sousTitre: "CA ÷ poids expédié",
            couleur: "bg-blue-50 text-blue-600",
            icone: "⌀",
          },
          {
            label: "Marge / kg",
            valeur:
              margeParKg !== null ? `${montantFormatter.format(margeParKg)}/kg` : "—",
            sousTitre: "prix de vente − revient",
            couleur:
              margeParKg === null || margeParKg >= 0
                ? "bg-green-50 text-green-600"
                : "bg-red-50 text-red-600",
            icone: "⌀",
          },
        ]}
      />
      )}

      <div className="mb-8">
        <RepartitionDestinations
          lignes={repartition.lignes}
          total={repartition.total}
          sansMontants={!voirMontants}
          sousTitre="Selon le départ et la période choisis ci-dessus — pour décider de l'aéroport de dédouanement (Paris, Lyon ou Marseille)."
        />
      </div>

      <div className="mb-8">
        <AnalyseActivite
          resume={analyse.resume}
          tranches={analyse.tranches}
          departs={departsEvolution}
          seuilKg={seuilPetitColis}
          sansMontants={!voirMontants}
        />
      </div>

      <div className="mb-8 grid grid-cols-1 gap-4 lg:grid-cols-2">
        <div className="rounded-xl border border-slate-200/70 bg-white shadow-sm p-5">
          <h2 className="mb-1 text-sm font-medium text-slate-700">
            {voirMontants ? "Chiffre d'affaires par jour" : "Colis enregistrés par jour"}
          </h2>
          <p className="mb-4 text-xs text-slate-400">
            {debut ? "Période sélectionnée" : "14 derniers jours"}
          </p>
          <BarChart
            data={voirMontants ? caParJour : colisParJour}
            color="#D3A238"
            formatValue={(v) => (voirMontants ? montantFormatter.format(v) : `${v} colis`)}
          />
        </div>
        <div className="rounded-xl border border-slate-200/70 bg-white shadow-sm p-5">
          <h2 className="mb-1 text-sm font-medium text-slate-700">
            Poids par projet
          </h2>
          <p className="mb-4 text-xs text-slate-400">en kg, projets actifs</p>
          {poidsParProjet.length === 0 ? (
            <p className="py-8 text-center text-sm text-slate-400">
              Aucune donnée.
            </p>
          ) : (
            <BarChart
              data={poidsParProjet}
              color="#0A1A33"
              formatValue={(v) => `${v.toLocaleString("fr-FR")} kg`}
            />
          )}
        </div>
      </div>

      <div className="mb-8 rounded-xl border border-slate-200/70 bg-white shadow-sm p-5">
        <h2 className="mb-4 text-sm font-medium text-slate-700">
          Suivi de colis
        </h2>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
          {STATUTS_PIPELINE.map((s) => (
            <Link
              key={s}
              href={`/commandes?statut=${s}`}
              className="rounded-md bg-slate-50 p-3 text-center transition-colors hover:bg-slate-100"
            >
              <p className="text-xl font-bold text-navy">
                {compteParStatut[s]}
              </p>
              <p className="mt-1 text-xs text-slate-500">
                {STATUT_LABELS[s]}
              </p>
            </Link>
          ))}
        </div>
      </div>

      <div className="rounded-xl border border-slate-200/70 bg-white shadow-sm p-5">
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-sm font-medium text-slate-700">
            Colis récents
          </h2>
          <Link
            href="/commandes"
            className="text-sm text-gold-2 hover:underline"
          >
            Voir tout →
          </Link>
        </div>
        <div className="divide-y divide-slate-100">
          {recentes.length === 0 && (
            <p className="py-4 text-sm text-slate-400">Aucun colis.</p>
          )}
          {recentes.map((c) => (
            <Link
              key={c.id}
              href={`/commandes/${c.id}`}
              className="flex flex-col gap-2 py-3 text-sm hover:bg-slate-50 sm:flex-row sm:items-center sm:justify-between"
            >
              <div className="flex min-w-0 items-center gap-2 sm:gap-3">
                <span className="shrink-0 font-medium text-slate-900">
                  #{c.numero}
                </span>
                <span className="min-w-0 truncate text-slate-600">
                  {c.clients?.nom ?? "—"}
                </span>
                <span className="hidden shrink-0 truncate text-xs text-slate-400 sm:inline">
                  {c.projets?.nom ?? "—"}
                </span>
              </div>
              <div className="flex shrink-0 items-center gap-3">
                <StatutBadge statut={c.statut} />
                {voirMontants && (
                  <span className="font-medium text-slate-900">
                    {montantFormatter.format(c.montant_total)}
                  </span>
                )}
              </div>
            </Link>
          ))}
        </div>
      </div>
    </div>
  );
}
