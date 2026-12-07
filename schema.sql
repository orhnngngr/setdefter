-- SetDefter veritabanı şeması (Supabase / PostgreSQL)
-- Supabase panelinde: SQL Editor > New query > bu dosyanın tamamını yapıştır > Run
--
-- Yapı:  filmler  >  üyeler (kişi + o filmdeki rolü)  >  kayıtlar (gider, ekip, puantaj, cari, ödeme, bütçe)
-- Genel rol (profiles.rol): yapim = tüm filmlerin yöneticisi | uye = filme eklenmiş kişi | beklemede = yeni kayıt
-- Film rolü (uyeler.rol):  yapim (o filmin yapımcısı, filmdeki her şeyi görür) | reji | plato | muhasebe

create table if not exists public.profiles (
  id uuid primary key references auth.users on delete cascade,
  ad text,
  email text,
  rol text not null default 'beklemede' check (rol in ('yapim','uye','beklemede')),
  created_at timestamptz not null default now()
);

create table if not exists public.filmler (
  id uuid primary key default gen_random_uuid(),
  ad text not null,
  tur text,
  baslangic date,
  bitis date,
  durum text not null default 'Çekimde',
  not_ text,
  created_at timestamptz not null default now()
);

create table if not exists public.uyeler (
  film_id uuid not null references public.filmler on delete cascade,
  user_id uuid not null references auth.users on delete cascade,
  rol text not null check (rol in ('yapim','reji','plato','muhasebe')),
  created_at timestamptz not null default now(),
  primary key (film_id, user_id)
);

create table if not exists public.kayitlar (
  id uuid primary key default gen_random_uuid(),
  film_id uuid not null references public.filmler on delete cascade,
  tur text not null check (tur in ('gider','personel','puantaj','cari','odeme','butce')),
  sahip uuid not null default auth.uid() references auth.users on delete cascade,
  sahip_ad text,
  rol text,
  veri jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists kayitlar_film_idx on public.kayitlar (film_id);
create index if not exists kayitlar_sahip_idx on public.kayitlar (sahip);

create table if not exists public.secenekler (
  tur text not null check (tur in ('kat','bolum','cariad','grup')),
  deger text not null,
  ekleyen uuid default auth.uid() references auth.users on delete set null,
  created_at timestamptz not null default now(),
  primary key (tur, deger)
);

-- Yardımcı fonksiyonlar
create or replace function public.my_rol() returns text
language sql stable security definer set search_path = public as $$
  select coalesce((select rol from profiles where id = auth.uid()), 'beklemede') $$;

create or replace function public.is_yapim() returns boolean
language sql stable security definer set search_path = public as $$
  select public.my_rol() = 'yapim' $$;

-- Bu kişinin bu filmdeki rolü (genel Yapım her filmde yapım sayılır)
create or replace function public.film_rol(f uuid) returns text
language sql stable security definer set search_path = public as $$
  select case when public.is_yapim() then 'yapim'
    else (select rol from uyeler where film_id = f and user_id = auth.uid()) end $$;

create or replace function public.rol_yazabilir(f uuid, t text) returns boolean
language sql stable security definer set search_path = public as $$
  select case public.film_rol(f)
    when 'yapim'    then true
    when 'reji'     then t in ('gider')
    when 'plato'    then t in ('personel','puantaj')
    when 'muhasebe' then t in ('cari','odeme')
    else false end $$;

-- İlk kayıt olan kişi genel Yapım olur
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

-- Filme eklenen kişi "beklemede" ise otomatik "uye" olur
create or replace function public.uye_eklenince() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  update profiles set rol = 'uye' where id = new.user_id and rol = 'beklemede';
  return new;
end $$;
drop trigger if exists on_uye_insert on public.uyeler;
create trigger on_uye_insert after insert on public.uyeler
  for each row execute function public.uye_eklenince();

-- Yardımcı fonksiyonlar sadece giriş yapmış kullanıcılara açık
revoke execute on function public.my_rol(), public.is_yapim(), public.film_rol(uuid), public.rol_yazabilir(uuid, text) from public, anon;
grant execute on function public.my_rol(), public.is_yapim(), public.film_rol(uuid), public.rol_yazabilir(uuid, text) to authenticated;
revoke execute on function public.handle_new_user(), public.uye_eklenince() from public, anon, authenticated;

-- Erişim kuralları
alter table public.profiles   enable row level security;
alter table public.filmler    enable row level security;
alter table public.uyeler     enable row level security;
alter table public.kayitlar   enable row level security;
alter table public.secenekler enable row level security;

drop policy if exists "profil_oku" on public.profiles;
create policy "profil_oku" on public.profiles for select using (id = auth.uid() or public.is_yapim());
drop policy if exists "profil_rol" on public.profiles;
create policy "profil_rol" on public.profiles for update using (public.is_yapim()) with check (public.is_yapim());

drop policy if exists "film_oku" on public.filmler;
create policy "film_oku" on public.filmler for select using (public.film_rol(id) is not null);
drop policy if exists "film_yonet" on public.filmler;
create policy "film_yonet" on public.filmler for all using (public.is_yapim()) with check (public.is_yapim());

drop policy if exists "uye_oku" on public.uyeler;
create policy "uye_oku" on public.uyeler for select using (user_id = auth.uid() or public.is_yapim());
drop policy if exists "uye_yonet" on public.uyeler;
create policy "uye_yonet" on public.uyeler for all using (public.is_yapim()) with check (public.is_yapim());

-- Kayıtlar: herkes o filmde kendi girdiğini görür; filmin yapımcısı ve genel Yapım hepsini
drop policy if exists "kayit_oku" on public.kayitlar;
create policy "kayit_oku" on public.kayitlar for select
  using ((sahip = auth.uid() and public.film_rol(film_id) is not null) or public.film_rol(film_id) = 'yapim');
drop policy if exists "kayit_ekle" on public.kayitlar;
create policy "kayit_ekle" on public.kayitlar for insert
  with check (sahip = auth.uid() and public.rol_yazabilir(film_id, tur));
drop policy if exists "kayit_duzenle" on public.kayitlar;
create policy "kayit_duzenle" on public.kayitlar for update
  using (sahip = auth.uid() or public.film_rol(film_id) = 'yapim')
  with check ((sahip = auth.uid() and public.rol_yazabilir(film_id, tur)) or public.film_rol(film_id) = 'yapim');
drop policy if exists "kayit_sil" on public.kayitlar;
create policy "kayit_sil" on public.kayitlar for delete
  using (sahip = auth.uid() or public.film_rol(film_id) = 'yapim');

drop policy if exists "secenek_oku" on public.secenekler;
create policy "secenek_oku" on public.secenekler for select using (public.my_rol() <> 'beklemede');
drop policy if exists "secenek_ekle" on public.secenekler;
create policy "secenek_ekle" on public.secenekler for insert with check (public.my_rol() <> 'beklemede');
drop policy if exists "secenek_sil" on public.secenekler;
create policy "secenek_sil" on public.secenekler for delete using (public.is_yapim());
