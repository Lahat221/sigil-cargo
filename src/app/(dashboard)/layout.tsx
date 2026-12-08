import { createClient } from "@/lib/supabase/server";
import { Sidebar } from "@/components/layout/Sidebar";
import { PageTransition } from "@/components/layout/PageTransition";
import { RefreshButton } from "@/components/layout/RefreshButton";
import { IconLogout } from "@/components/ui/Icons";
import { signOut } from "./actions";
import { compterAlertesDouane } from "@/lib/douane/etapesDepart";
import { compterColisACompleter } from "@/lib/saisie/badge";

// Même précaution que le layout racine (voir src/app/layout.tsx) : garantit
// que le Sidebar (qui affiche BRAND.nom) est réévalué à chaque requête.
export const dynamic = "force-dynamic";

export default async function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const supabase = createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  let modulesAutorises: string[] | null = null;
  if (user) {
    const { data: profile } = await supabase
      .from("profiles")
      .select("role, modules_autorises")
      .eq("id", user.id)
      .maybeSingle();
    if (profile && profile.role !== "admin") {
      modulesAutorises = profile.modules_autorises;
    }
  }

  // Pastille « à traiter » du module douane — seulement si l'utilisateur y a accès.
  const accesDouane = modulesAutorises === null || modulesAutorises.includes("gestion-douaniere");
  const alertesDouane = user && accesDouane ? await compterAlertesDouane(supabase) : null;
  // Pastille « colis à compléter » — seulement si l'utilisateur a le module de suivi de saisie.
  const accesSaisie = modulesAutorises === null || modulesAutorises.includes("suivi-saisie");
  const colisACompleter = user && accesSaisie ? await compterColisACompleter(supabase) : 0;

  return (
    <div className="flex min-h-screen bg-page-gradient">
      <div className="print:hidden">
        <Sidebar
          modulesAutorises={modulesAutorises}
          badges={{ "gestion-douaniere": alertesDouane?.total ?? 0, "suivi-saisie": colisACompleter }}
        />
      </div>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="border-b border-line print:hidden">
          <div className="flex items-center justify-end px-4 py-3 sm:px-6">
            <div className="flex items-center gap-4">
              {user && (
                <span className="hidden text-sm text-ink-muted sm:inline">
                  {user.email}
                </span>
              )}
              <RefreshButton />
              <form action={signOut}>
                <button
                  type="submit"
                  className="flex items-center gap-1.5 rounded-md border border-ink-overlay px-3 py-1.5 text-sm text-ink-muted transition-colors hover:bg-ink-overlay"
                >
                  <IconLogout size={14} />
                  Déconnexion
                </button>
              </form>
            </div>
          </div>
        </header>
        <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-6 pb-[calc(4.5rem+env(safe-area-inset-bottom))] sm:px-6 md:pb-6 print:bg-white">
          <PageTransition>{children}</PageTransition>
        </main>
      </div>
    </div>
  );
}
