-- FareFlow database: driver accounts, their records and vehicle photos.
-- Run this once in Supabase: Dashboard > SQL Editor > New query > paste > Run.
-- It is safe to run again; it only adds what is missing.

-- ---------- drivers (one row per registered user) ----------
create table if not exists public.profiles (
  id             uuid primary key references auth.users on delete cascade,
  full_name      text not null check (char_length(full_name) between 2 and 80),
  mobile         text not null unique check (mobile ~ '^\+[0-9]{7,15}$'),
  vehicle_number text not null check (char_length(vehicle_number) between 2 and 20),
  vehicle_model  text check (char_length(vehicle_model) <= 60),
  vehicle_color  text check (char_length(vehicle_color) <= 30),
  vehicle_photo  text,                       -- path in the vehicle-photos bucket
  is_admin       boolean not null default false,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  last_seen_at   timestamptz
);

-- ---------- fares, expenses and shifts (one row per item) ----------
create table if not exists public.records (
  user_id    uuid not null default auth.uid() references auth.users on delete cascade,
  id         text not null check (char_length(id) <= 40),
  kind       text not null check (kind in ('entry', 'shift')),
  data       jsonb not null,
  deleted    boolean not null default false,
  updated_at timestamptz not null default clock_timestamp(),
  primary key (user_id, id)
);
create index if not exists records_user_updated on public.records (user_id, updated_at);

-- ---------- trips from the Start and End buttons, waiting for a fare ----------
create table if not exists public.trips (
  user_id    uuid not null default auth.uid() references auth.users on delete cascade,
  id         text not null check (char_length(id) <= 40),
  data       jsonb not null,
  deleted    boolean not null default false,
  updated_at timestamptz not null default clock_timestamp(),
  primary key (user_id, id)
);
create index if not exists trips_user_updated on public.trips (user_id, updated_at);

-- ---------- per-driver settings (apps, routes, goals, theme, active shift) ----------
create table if not exists public.user_settings (
  user_id    uuid primary key default auth.uid() references auth.users on delete cascade,
  data       jsonb not null,
  updated_at timestamptz not null default clock_timestamp()
);

-- ---------- helpers ----------
create or replace function public.touch() returns trigger language plpgsql as $$
begin new.updated_at := clock_timestamp(); return new; end $$;

drop trigger if exists profiles_touch on public.profiles;
create trigger profiles_touch before update on public.profiles for each row execute function public.touch();
drop trigger if exists records_touch on public.records;
create trigger records_touch before insert or update on public.records for each row execute function public.touch();
drop trigger if exists trips_touch on public.trips;
create trigger trips_touch before insert or update on public.trips for each row execute function public.touch();
drop trigger if exists settings_touch on public.user_settings;
create trigger settings_touch before insert or update on public.user_settings for each row execute function public.touch();

create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select is_admin from public.profiles where id = auth.uid()), false)
$$;

-- Create the driver's profile from the details sent at sign-up.
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.raw_user_meta_data ? 'mobile' then
    insert into public.profiles (id, full_name, mobile, vehicle_number, vehicle_model, vehicle_color)
    values (
      new.id,
      trim(new.raw_user_meta_data ->> 'full_name'),
      new.raw_user_meta_data ->> 'mobile',
      upper(trim(new.raw_user_meta_data ->> 'vehicle_number')),
      nullif(trim(new.raw_user_meta_data ->> 'vehicle_model'), ''),
      nullif(trim(new.raw_user_meta_data ->> 'vehicle_color'), '')
    );
  end if;
  return new;
end $$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users for each row execute function public.handle_new_user();

-- ---------- row level security: each driver sees only their own data ----------
alter table public.profiles enable row level security;
alter table public.records enable row level security;
alter table public.trips enable row level security;
alter table public.user_settings enable row level security;

drop policy if exists "read own profile or admin" on public.profiles;
create policy "read own profile or admin" on public.profiles for select to authenticated
  using (id = auth.uid() or public.is_admin());
drop policy if exists "update own profile" on public.profiles;
create policy "update own profile" on public.profiles for update to authenticated
  using (id = auth.uid()) with check (id = auth.uid());

-- Drivers may change only these columns (not mobile, not is_admin).
revoke insert, update, delete on public.profiles from anon, authenticated;
grant select on public.profiles to authenticated;
grant update (full_name, vehicle_number, vehicle_model, vehicle_color, vehicle_photo, last_seen_at)
  on public.profiles to authenticated;

drop policy if exists "own records" on public.records;
create policy "own records" on public.records for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());
drop policy if exists "own trips" on public.trips;
create policy "own trips" on public.trips for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());
drop policy if exists "own settings" on public.user_settings;
create policy "own settings" on public.user_settings for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

revoke all on public.records, public.trips, public.user_settings from anon;
grant select, insert, update on public.records, public.trips, public.user_settings to authenticated;

-- ---------- vehicle photos (private bucket, folder per driver) ----------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('vehicle-photos', 'vehicle-photos', false, 3145728, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do nothing;

drop policy if exists "vehicle photos: upload own" on storage.objects;
create policy "vehicle photos: upload own" on storage.objects for insert to authenticated
  with check (bucket_id = 'vehicle-photos' and (storage.foldername(name))[1] = auth.uid()::text);
drop policy if exists "vehicle photos: replace own" on storage.objects;
create policy "vehicle photos: replace own" on storage.objects for update to authenticated
  using (bucket_id = 'vehicle-photos' and (storage.foldername(name))[1] = auth.uid()::text);
drop policy if exists "vehicle photos: view own or admin" on storage.objects;
create policy "vehicle photos: view own or admin" on storage.objects for select to authenticated
  using (bucket_id = 'vehicle-photos' and ((storage.foldername(name))[1] = auth.uid()::text or public.is_admin()));
drop policy if exists "vehicle photos: delete own" on storage.objects;
create policy "vehicle photos: delete own" on storage.objects for delete to authenticated
  using (bucket_id = 'vehicle-photos' and (storage.foldername(name))[1] = auth.uid()::text);

-- ---------- admin: reset a driver's password from the app ----------
create extension if not exists pgcrypto with schema extensions;
create or replace function public.admin_set_password(target uuid, new_password text) returns void
language plpgsql security definer set search_path = public, extensions as $$
begin
  if not public.is_admin() then
    raise exception 'Only admins can reset passwords' using errcode = '42501';
  end if;
  if char_length(new_password) < 6 then
    raise exception 'Password must be at least 6 characters';
  end if;
  update auth.users set encrypted_password = crypt(new_password, gen_salt('bf')), updated_at = now() where id = target;
  if not found then raise exception 'Driver not found'; end if;
end $$;
revoke all on function public.admin_set_password(uuid, text) from public, anon;
grant execute on function public.admin_set_password(uuid, text) to authenticated;

-- To make yourself admin (after registering in the app), run:
--   update public.profiles set is_admin = true where mobile = '+960XXXXXXX';
