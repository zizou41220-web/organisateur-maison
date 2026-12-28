-- Organisateur Maison — Schéma Supabase (PostgreSQL)
-- Copiez-collez tout ce script dans Supabase -> SQL Editor -> New query -> Run.
-- Ce script est sûr à ré-exécuter sur une base existante (migration non destructive).

create extension if not exists pgcrypto;

-- 1. Catalogue et stock des produits
create table if not exists public.organisateur_produits (
  id uuid primary key default gen_random_uuid(),
  user_id uuid default auth.uid(),
  barcode text,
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
  opened_at timestamptz,
  location text not null default '',
  target_stock integer check (target_stock is null or target_stock >= 0),
  lookup_pending boolean not null default false,
  variable_weight_prefix text,
  expiry_lots jsonb not null default '[]'::jsonb,
  notes text not null default '',
  deleted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Migration non-destructive si la table existait déjà
alter table public.organisateur_produits
  add column if not exists user_id uuid default auth.uid();
alter table public.organisateur_produits
  add column if not exists is_opened boolean not null default false;
alter table public.organisateur_produits
  add column if not exists opened_at timestamptz;
alter table public.organisateur_produits
  add column if not exists location text not null default '';
alter table public.organisateur_produits
  add column if not exists target_stock integer check (target_stock is null or target_stock >= 0);
alter table public.organisateur_produits
  add column if not exists lookup_pending boolean not null default false;
alter table public.organisateur_produits
  add column if not exists variable_weight_prefix text;
alter table public.organisateur_produits
  add column if not exists expiry_lots jsonb not null default '[]'::jsonb;
alter table public.organisateur_produits
  add column if not exists deleted_at timestamptz;

alter table public.organisateur_produits
  drop constraint if exists organisateur_produits_barcode_key;

create unique index if not exists idx_organisateur_produits_barcode_active
  on public.organisateur_produits (user_id, barcode)
  where barcode is not null and deleted_at is null;

create index if not exists idx_organisateur_produits_vw_prefix
  on public.organisateur_produits (user_id, variable_weight_prefix)
  where variable_weight_prefix is not null and deleted_at is null;

-- 2. Liste de courses ('todo') et caddie en cours ('in_cart')
create table if not exists public.organisateur_courses (
  id uuid primary key default gen_random_uuid(),
  user_id uuid default auth.uid(),
  product_id uuid references public.organisateur_produits(id) on delete set null,
  barcode text,
  name text not null,
  brand text not null default '',
  category text not null default 'Épicerie',
  image_url text not null default '',
  qty integer not null default 1 check (qty >= 1),
  pack_size integer not null default 1 check (pack_size >= 1),
  expiry_date date,
  status text not null default 'todo' check (status in ('todo', 'in_cart')),
  deleted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.organisateur_courses
  add column if not exists user_id uuid default auth.uid();
alter table public.organisateur_courses
  add column if not exists pack_size integer not null default 1;
alter table public.organisateur_courses
  add column if not exists expiry_date date;
alter table public.organisateur_courses
  add column if not exists deleted_at timestamptz;

-- 3. Historique des mouvements de stock
create table if not exists public.organisateur_mouvements (
  id uuid primary key default gen_random_uuid(),
  user_id uuid default auth.uid(),
  product_id uuid references public.organisateur_produits(id) on delete set null,
  product_name text not null,
  delta integer not null,
  reason text not null default 'manual',
  created_at timestamptz not null default now()
);

alter table public.organisateur_mouvements
  add column if not exists user_id uuid default auth.uid();

-- Rattachement automatique des anciennes lignes sans user_id si vous avez un seul compte dans Supabase Auth.
-- Si vous créez votre compte APRÈS avoir exécuté ce script, ré-exécutez simplement ce script ensuite.
do $$
declare
  sole_user_id uuid;
begin
  if (select count(*) from auth.users) = 1 then
    select id into sole_user_id from auth.users limit 1;
    update public.organisateur_produits p
    set barcode = null
    where p.user_id is null
      and p.barcode is not null
      and p.deleted_at is null
      and exists (
        select 1
        from public.organisateur_produits existing
        where existing.user_id = sole_user_id
          and existing.barcode = p.barcode
          and existing.deleted_at is null
      );
    update public.organisateur_produits set user_id = sole_user_id where user_id is null;
    update public.organisateur_courses set user_id = sole_user_id where user_id is null;
    update public.organisateur_mouvements set user_id = sole_user_id where user_id is null;
  end if;
end $$;

-- Index pour les recherches et le tri
create index if not exists idx_organisateur_produits_barcode on public.organisateur_produits (barcode);
create index if not exists idx_organisateur_produits_user on public.organisateur_produits (user_id);
create index if not exists idx_organisateur_courses_status on public.organisateur_courses (status);
create index if not exists idx_organisateur_courses_user on public.organisateur_courses (user_id);
create index if not exists idx_organisateur_mouvements_created_at on public.organisateur_mouvements (created_at desc);
create index if not exists idx_organisateur_mouvements_user on public.organisateur_mouvements (user_id);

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

-- Fonction RPC atomique anti-écrasement multi-appareils pour ajuster le stock par delta
create or replace function public.organisateur_adjust_stock_delta(
  p_product_id uuid,
  p_delta integer
)
returns setof public.organisateur_produits
language plpgsql
security invoker
as $$
begin
  return query
  update public.organisateur_produits
  set stock_qty = greatest(0, stock_qty + p_delta),
      updated_at = now()
  where id = p_product_id
    and user_id = auth.uid()
    and deleted_at is null
  returning *;
end;
$$;

-- Fonction RPC sécurisée pour rattacher les anciennes lignes pré-Auth (user_id IS NULL) au compte connecté
create or replace function public.organisateur_claim_legacy_rows()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  uid uuid := auth.uid();
  claimed integer := 0;
  c integer := 0;
begin
  if uid is null then
    raise exception 'Authentication required';
  end if;

  -- Évite toute collision sur idx_organisateur_produits_barcode_active si un doublon actif existe déjà
  update public.organisateur_produits p
  set barcode = null
  where p.user_id is null
    and p.barcode is not null
    and p.deleted_at is null
    and exists (
      select 1
      from public.organisateur_produits existing
      where existing.user_id = uid
        and existing.barcode = p.barcode
        and existing.deleted_at is null
    );

  update public.organisateur_produits set user_id = uid where user_id is null;
  get diagnostics c = row_count;
  claimed := claimed + c;

  update public.organisateur_courses set user_id = uid where user_id is null;
  get diagnostics c = row_count;
  claimed := claimed + c;

  update public.organisateur_mouvements set user_id = uid where user_id is null;
  get diagnostics c = row_count;
  claimed := claimed + c;

  return claimed;
end;
$$;

revoke all on function public.organisateur_claim_legacy_rows() from public;
grant execute on function public.organisateur_claim_legacy_rows() to authenticated;

-- Row Level Security (RLS) strict par compte utilisateur (auth.uid())
-- Conseil : une fois votre compte foyer créé dans l'appli, désactivez "Allow new users to sign up"
-- dans Supabase -> Authentication -> Sign In / Providers pour bloquer toute inscription extérieure.
alter table public.organisateur_produits enable row level security;
alter table public.organisateur_courses enable row level security;
alter table public.organisateur_mouvements enable row level security;

drop policy if exists "Organisateur acces produits" on public.organisateur_produits;
create policy "Organisateur acces produits"
  on public.organisateur_produits
  for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop policy if exists "Organisateur acces courses" on public.organisateur_courses;
create policy "Organisateur acces courses"
  on public.organisateur_courses
  for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop policy if exists "Organisateur acces mouvements" on public.organisateur_mouvements;
create policy "Organisateur acces mouvements"
  on public.organisateur_mouvements
  for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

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
