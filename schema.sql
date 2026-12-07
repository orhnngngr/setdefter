-- SetDefter veritabanı şeması (Supabase / PostgreSQL)
-- Supabase panelinde: SQL Editor > New query > bu dosyanın tamamını yapıştır > Run

-- 1) Kullanıcı profilleri: ad ve rol
create table if not exists public.profiles (
  id uuid primary key references auth.users on delete cascade,
  ad text,
  email text,
  rol text not null default 'beklemede'
    check (rol in ('yapim','reji','plato','muhasebe','beklemede')),
  created_at timestamptz not null default now()
);

-- 2) Tüm kayıtlar tek tabloda: tur = gider | personel | puantaj | cari | odeme | butce
create table if not exists public.kayitlar (
  id uuid primary key default gen_random_uuid(),
  tur text not null check (tur in ('gider','personel','puantaj','cari','odeme','butce')),
  sahip uuid not null default auth.uid() references auth.users on delete cascade,
  sahip_ad text,
  rol text,
  veri jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists kayitlar_sahip_idx on public.kayitlar (sahip);
create index if not exists kayitlar_tur_idx on public.kayitlar (tur);

-- 3) Yardımcı fonksiyonlar
create or replace function public.my_rol() returns text
language sql stable security definer set search_path = public as $$
  select coalesce((select rol from profiles where id = auth.uid()), 'beklemede')
$$;

create or replace function public.is_yapim() returns boolean
language sql stable security definer set search_path = public as $$
  select public.my_rol() = 'yapim'
$$;

-- Hangi rol hangi başlığa yazabilir
create or replace function public.rol_yazabilir(t text) returns boolean
language sql stable security definer set search_path = public as $$
  select case public.my_rol()
    when 'yapim'    then true
    when 'reji'     then t in ('gider')
    when 'plato'    then t in ('personel','puantaj')
    when 'muhasebe' then t in ('cari','odeme')
    else false end
$$;

-- 4) Yeni üye: ilk kayıt olan kişi Yapım olur, diğerleri onay bekler
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into profiles (id, email, ad, rol)
  values (new.id, new.email, coalesce(new.raw_user_meta_data->>'ad', new.email),
          case when (select count(*) from profiles) = 0 then 'yapim' else 'beklemede' end);
  return new;
end $$;
drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- 5) Erişim kuralları (Row Level Security)
alter table public.profiles enable row level security;
alter table public.kayitlar enable row level security;

drop policy if exists "profil_oku" on public.profiles;
create policy "profil_oku" on public.profiles for select
  using (id = auth.uid() or public.is_yapim());
drop policy if exists "profil_rol_degistir" on public.profiles;
create policy "profil_rol_degistir" on public.profiles for update
  using (public.is_yapim()) with check (public.is_yapim());

-- Herkes kendi girdiğini görür, Yapım hepsini
drop policy if exists "kayit_oku" on public.kayitlar;
create policy "kayit_oku" on public.kayitlar for select
  using (sahip = auth.uid() or public.is_yapim());
drop policy if exists "kayit_ekle" on public.kayitlar;
create policy "kayit_ekle" on public.kayitlar for insert
  with check (sahip = auth.uid() and public.rol_yazabilir(tur));
drop policy if exists "kayit_duzenle" on public.kayitlar;
create policy "kayit_duzenle" on public.kayitlar for update
  using (sahip = auth.uid() or public.is_yapim())
  with check ((sahip = auth.uid() and public.rol_yazabilir(tur)) or public.is_yapim());
drop policy if exists "kayit_sil" on public.kayitlar;
create policy "kayit_sil" on public.kayitlar for delete
  using (sahip = auth.uid() or public.is_yapim());

-- 6) Ortak seçenek listeleri (masraf kalemi, bölüm, cari, grup)
--    Biri listede olmayan yeni bir değer yazınca herkesin listesine eklenir.
create table if not exists public.secenekler (
  tur text not null check (tur in ('kat','bolum','cariad','grup')),
  deger text not null,
  ekleyen uuid default auth.uid() references auth.users on delete set null,
  created_at timestamptz not null default now(),
  primary key (tur, deger)
);
alter table public.secenekler enable row level security;
drop policy if exists "secenek_oku" on public.secenekler;
create policy "secenek_oku" on public.secenekler for select
  using (auth.uid() is not null and public.my_rol() <> 'beklemede');
drop policy if exists "secenek_ekle" on public.secenekler;
create policy "secenek_ekle" on public.secenekler for insert
  with check (auth.uid() is not null and public.my_rol() <> 'beklemede');
drop policy if exists "secenek_sil" on public.secenekler;
create policy "secenek_sil" on public.secenekler for delete
  using (public.is_yapim());
