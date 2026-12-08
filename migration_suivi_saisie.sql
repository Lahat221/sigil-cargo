-- Suivi des enregistrements : deux colonnes facultatives (à exécuter une fois dans Supabase,
-- SQL Editor, sur chaque entreprise : SIGIL CARGO et M.N Logistics). Sans elles, le tableau
-- de bord « Suivi des enregistrements » fonctionne quand même, sans ces deux fonctions.

-- 1) Qui a enregistré chaque colis : les nouveaux colis reçoivent automatiquement l'utilisateur
--    connecté ; les colis déjà saisis restent « auteur inconnu ».
alter table commandes add column if not exists created_by uuid references auth.users(id) default auth.uid();

-- 2) Résultat d'un essai WhatsApp : 'oui' (le client a WhatsApp), 'non' (il n'en a pas), null (inconnu).
alter table clients add column if not exists whatsapp_statut text check (whatsapp_statut in ('oui', 'non'));
