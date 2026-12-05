-- Coffre : bases de données protégées par code, avec infos et fichiers.
-- À appliquer sur le projet Supabase « drive ». Tout est préfixé « coffre » pour ne pas toucher aux autres objets du projet.
-- Aucune table n'est accessible au public : seul le rôle service_role (fonction serveur « coffre ») y accède.
-- Le mot de passe administrateur n'est PAS dans ce fichier : il est enregistré à part, sous forme hachée (bcrypt),
-- dans coffre_config (clé admin_password_hash).

create table if not exists public.coffre_config (
  key text primary key,
  value text not null
);

create table if not exists public.coffre_bases (
  id uuid primary key default gen_random_uuid(),
  code text not null,
  name text not null,
  description text,
  category text,
  owner text,
  status text not null default 'actif' check (status in ('actif', 'verrouillé', 'archivé')),
  info jsonb not null default '[]'::jsonb,      -- infos complémentaires : liste de {label, value}
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint coffre_bases_code_len check (char_length(code) between 6 and 64),
  constraint coffre_bases_name_len check (char_length(name) between 1 and 120)
);
create unique index if not exists coffre_bases_code_key on public.coffre_bases (lower(code));

create table if not exists public.coffre_fichiers (
  id uuid primary key default gen_random_uuid(),
  base_id uuid not null references public.coffre_bases (id) on delete cascade,
  name text not null,
  path text not null unique,
  size bigint not null default 0,
  mime_type text,
  description text,
  created_at timestamptz not null default now()
);
create index if not exists coffre_fichiers_base_idx on public.coffre_fichiers (base_id);

-- Journal des modifications (équivalent des « documents de modification »)
create table if not exists public.coffre_journal (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  actor text not null,
  action text not null,
  base_id uuid,
  detail text
);
create index if not exists coffre_journal_base_idx on public.coffre_journal (base_id, at desc);

-- Tentatives de connexion (limitation des essais)
create table if not exists public.coffre_essais (
  id bigint generated always as identity primary key,
  key text not null,
  at timestamptz not null default now(),
  ok boolean not null
);
create index if not exists coffre_essais_key_idx on public.coffre_essais (key, at desc);

-- Sessions : seul le hachage du jeton est conservé
create table if not exists public.coffre_sessions (
  token_hash text primary key,
  role text not null check (role in ('admin', 'viewer')),
  base_id uuid references public.coffre_bases (id) on delete cascade,
  expires_at timestamptz not null
);

alter table public.coffre_config enable row level security;
alter table public.coffre_bases enable row level security;
alter table public.coffre_fichiers enable row level security;
alter table public.coffre_journal enable row level security;
alter table public.coffre_essais enable row level security;
alter table public.coffre_sessions enable row level security;

revoke all on public.coffre_config, public.coffre_bases, public.coffre_fichiers,
  public.coffre_journal, public.coffre_essais, public.coffre_sessions from anon, authenticated, public;

-- Connexion : le champ unique accepte soit le mot de passe administrateur, soit le code d'une base.
create or replace function public.coffre_login(p_input text, p_key text)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_input text := btrim(coalesce(p_input, ''));
  v_key text := coalesce(nullif(btrim(p_key), ''), 'inconnu');
  v_hash text;
  v_fail int;
  v_token text;
  v_base public.coffre_bases%rowtype;
begin
  delete from public.coffre_essais where at < now() - interval '1 day';
  delete from public.coffre_sessions where expires_at < now();

  -- Au plus 8 échecs par 15 minutes pour une même origine
  select count(*) into v_fail from public.coffre_essais
    where key = v_key and not ok and at > now() - interval '15 minutes';
  if v_fail >= 8 then
    return jsonb_build_object('ok', false, 'locked', true);
  end if;

  if v_input = '' or char_length(v_input) > 128 then
    insert into public.coffre_essais (key, ok) values (v_key, false);
    return jsonb_build_object('ok', false);
  end if;

  select value into v_hash from public.coffre_config where key = 'admin_password_hash';
  if v_hash is not null and crypt(v_input, v_hash) = v_hash then
    v_token := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
    insert into public.coffre_sessions (token_hash, role, base_id, expires_at)
      values (encode(sha256(convert_to(v_token, 'utf8')), 'hex'), 'admin', null, now() + interval '8 hours');
    insert into public.coffre_essais (key, ok) values (v_key, true);
    insert into public.coffre_journal (actor, action, detail) values ('admin', 'connexion', 'Connexion administrateur');
    return jsonb_build_object('ok', true, 'role', 'admin', 'token', v_token);
  end if;

  select * into v_base from public.coffre_bases where lower(code) = lower(v_input) and status <> 'verrouillé';
  if found then
    v_token := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
    insert into public.coffre_sessions (token_hash, role, base_id, expires_at)
      values (encode(sha256(convert_to(v_token, 'utf8')), 'hex'), 'viewer', v_base.id, now() + interval '2 hours');
    insert into public.coffre_essais (key, ok) values (v_key, true);
    insert into public.coffre_journal (actor, action, base_id, detail)
      values ('code', 'consultation', v_base.id, 'Ouverture de la base avec son code');
    return jsonb_build_object('ok', true, 'role', 'viewer', 'token', v_token, 'base_id', v_base.id);
  end if;

  insert into public.coffre_essais (key, ok) values (v_key, false);
  return jsonb_build_object('ok', false);
end;
$$;

create or replace function public.coffre_session(p_token text)
returns jsonb
language sql
security definer
set search_path = public
as $$
  select coalesce(
    (select jsonb_build_object('ok', true, 'role', s.role, 'base_id', s.base_id)
       from public.coffre_sessions s
      where s.token_hash = encode(sha256(convert_to(coalesce(p_token, ''), 'utf8')), 'hex')
        and s.expires_at > now()),
    jsonb_build_object('ok', false));
$$;

create or replace function public.coffre_logout(p_token text)
returns void
language sql
security definer
set search_path = public
as $$
  delete from public.coffre_sessions
   where token_hash = encode(sha256(convert_to(coalesce(p_token, ''), 'utf8')), 'hex');
$$;

-- Empêche qu'une base reçoive comme code le mot de passe administrateur (elle serait inaccessible)
create or replace function public.coffre_is_admin_password(p_input text)
returns boolean
language sql
security definer
set search_path = public, extensions
as $$
  select exists (
    select 1 from public.coffre_config c
     where c.key = 'admin_password_hash' and crypt(btrim(coalesce(p_input, '')), c.value) = c.value);
$$;

revoke all on function public.coffre_login(text, text), public.coffre_session(text),
  public.coffre_logout(text), public.coffre_is_admin_password(text) from public, anon, authenticated;
grant execute on function public.coffre_login(text, text), public.coffre_session(text),
  public.coffre_logout(text), public.coffre_is_admin_password(text) to service_role;

-- Stockage : bucket privé, sans aucune politique (seul le serveur, via service_role, y accède)
insert into storage.buckets (id, name, public, file_size_limit)
values ('coffre', 'coffre', false, 52428800)
on conflict (id) do nothing;

-- Sous-bases : une base peut avoir une base parente (supprimer une base impose de supprimer d'abord ses sous-bases)
alter table public.coffre_bases add column if not exists parent_id uuid references public.coffre_bases (id) on delete restrict;
create index if not exists coffre_bases_parent_idx on public.coffre_bases (parent_id);
