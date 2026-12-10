-- Organisateur Maison — Schéma Supabase (PostgreSQL)
-- Copiez-collez tout ce script dans Supabase -> SQL Editor -> New query -> Run.
-- Ce script est sûr à ré-exécuter sur une base existante (ne supprime aucune donnée).

create extension if not exists pgcrypto;

-- 1. Catalogue et stock des produits
create table if not exists public.organisateur_produits (
  id uuid primary key default gen_random_uuid(),
  barcode text unique,
  name text not null,
  brand text not null default '',
  category text not null default 'Épicerie',
  image_url text not null default '',
  stock_qty integer not null default 0 check (stock_qty >= 0),
  min_stock integer not null default 1 check (min_stock >= 0),
  pack_size integer not null default 1 check (pack_size >= 1),
  unit text not null default 'pièce',
  expiry_date date,
  is_opened boolean not null default false,
  expiry_lots jsonb not null default '[]'::jsonb,
  notes text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Migration non-destructive si la table existait déjà
alter table public.organisateur_produits
  add column if not exists is_opened boolean not null default false;
alter table public.organisateur_produits
  add column if not exists expiry_lots jsonb not null default '[]'::jsonb;

-- 2. Liste de courses ('todo') et caddie en cours ('in_cart')
create table if not exists public.organisateur_courses (
  id uuid primary key default gen_random_uuid(),
  product_id uuid references public.organisateur_produits(id) on delete set null,
  barcode text,
  name text not null,
  brand text not null default '',
  category text not null default 'Épicerie',
  image_url text not null default '',
  qty integer not null default 1 check (qty >= 1),
  status text not null default 'todo' check (status in ('todo', 'in_cart')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- 3. Historique des mouvements de stock
create table if not exists public.organisateur_mouvements (
  id uuid primary key default gen_random_uuid(),
  product_id uuid references public.organisateur_produits(id) on delete set null,
  product_name text not null,
  delta integer not null,
  reason text not null default 'manual',
  created_at timestamptz not null default now()
);

-- Index pour les recherches et le tri
create index if not exists idx_organisateur_produits_barcode on public.organisateur_produits (barcode);
create index if not exists idx_organisateur_courses_status on public.organisateur_courses (status);
create index if not exists idx_organisateur_mouvements_created_at on public.organisateur_mouvements (created_at desc);

-- Trigger automatique pour updated_at
create or replace function public.organisateur_set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists trg_organisateur_produits_updated_at on public.organisateur_produits;
create trigger trg_organisateur_produits_updated_at
  before update on public.organisateur_produits
  for each row execute function public.organisateur_set_updated_at();

drop trigger if exists trg_organisateur_courses_updated_at on public.organisateur_courses;
create trigger trg_organisateur_courses_updated_at
  before update on public.organisateur_courses
  for each row execute function public.organisateur_set_updated_at();

-- Row Level Security (RLS)
-- Accès réservé aux utilisateurs connectés via Supabase Auth (votre compte foyer).
alter table public.organisateur_produits enable row level security;
alter table public.organisateur_courses enable row level security;
alter table public.organisateur_mouvements enable row level security;

drop policy if exists "Organisateur acces produits" on public.organisateur_produits;
create policy "Organisateur acces produits"
  on public.organisateur_produits
  for all
  using (auth.role() = 'authenticated')
  with check (auth.role() = 'authenticated');

drop policy if exists "Organisateur acces courses" on public.organisateur_courses;
create policy "Organisateur acces courses"
  on public.organisateur_courses
  for all
  using (auth.role() = 'authenticated')
  with check (auth.role() = 'authenticated');

drop policy if exists "Organisateur acces mouvements" on public.organisateur_mouvements;
create policy "Organisateur acces mouvements"
  on public.organisateur_mouvements
  for all
  using (auth.role() = 'authenticated')
  with check (auth.role() = 'authenticated');

-- Activation du temps réel (Realtime) entre smartphone et PC
do $$
begin
  if not exists (
    select 1
    from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'organisateur_produits'
  ) then
    alter publication supabase_realtime add table public.organisateur_produits;
  end if;

  if not exists (
    select 1
    from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'organisateur_courses'
  ) then
    alter publication supabase_realtime add table public.organisateur_courses;
  end if;
end $$;
