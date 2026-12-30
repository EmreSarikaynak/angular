-- BKNY: yapay zekâ açık onayı, kullanım koşulları kabulü, engelleme, şikâyet ve moderasyon.
--
-- Geriye uyumludur: yalnızca yeni tablo, sütun, dizin, işlev ve tetikleyici ekler. Var olan sütun, veri ya da
-- politika değişmez; önceki uygulama sürümü bu şemayla sorunsuz çalışmaya devam eder. Yeniden çalıştırılabilir.
-- Uygulama sırası: ÖNCE bu dosya, SONRA yeni uygulama sürümü.

begin;

-- ---------------------------------------------------------------------------
-- Yapay zekâ (Google Gemini) açık onayı. Her onay ayrı satırdır; geri alınınca revoked_at dolar, geçmiş korunur.
-- Yalnızca sunucu yazar. Kullanıcı kendi onay geçmişini okuyabilir (veri indirme hakkı).
-- ---------------------------------------------------------------------------
create table if not exists public.ai_consents (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  -- Onaylanan metnin sürümü (src/lib/consent.ts). Metin değişince sürüm artar ve onay yeniden istenir.
  version text not null check (char_length(version) between 1 and 40),
  language text not null default 'tr' check (language in ('tr', 'en')),
  created_at timestamptz not null default now(),
  revoked_at timestamptz
);
create unique index if not exists ai_consents_active_idx on public.ai_consents (user_id) where revoked_at is null;
create index if not exists ai_consents_user_idx on public.ai_consents (user_id);

-- ---------------------------------------------------------------------------
-- Kullanım koşullarının kabulü (sürüm başına tek satır).
-- ---------------------------------------------------------------------------
create table if not exists public.terms_acceptances (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  version text not null check (char_length(version) between 1 and 40),
  created_at timestamptz not null default now(),
  unique (user_id, version)
);

-- ---------------------------------------------------------------------------
-- Kullanıcı engelleme. İki taraf da birbirinin içeriğini görmez.
-- ---------------------------------------------------------------------------
create table if not exists public.user_blocks (
  id uuid primary key default gen_random_uuid(),
  blocker_id uuid not null references auth.users (id) on delete cascade,
  blocked_id uuid not null references auth.users (id) on delete cascade,
  -- Engellenenler listesinde gösterilen ad (engelleme anındaki görünen ad).
  label text check (label is null or char_length(label) <= 170),
  created_at timestamptz not null default now(),
  unique (blocker_id, blocked_id),
  check (blocker_id <> blocked_id)
);
create index if not exists user_blocks_blocked_idx on public.user_blocks (blocked_id);

-- ---------------------------------------------------------------------------
-- İçerik şikâyetleri. Şikâyet edilen hesap silinirse şikâyet de silinir; şikâyet eden hesap silinirse
-- kaydın kimlikle ilişkisi kesilir ve yazdığı açıklama temizlenir.
-- ---------------------------------------------------------------------------
create table if not exists public.content_reports (
  id uuid primary key default gen_random_uuid(),
  -- Boş: paylaşım bağlantısını oturum açmadan görüntüleyen kişi ya da hesabı silinmiş kullanıcı.
  reporter_id uuid references auth.users (id) on delete set null,
  reported_user_id uuid not null references auth.users (id) on delete cascade,
  content_type text not null check (content_type in ('challenge_title', 'challenge_member', 'dietitian_profile', 'dietitian_note', 'dietitian_client', 'shared_report')),
  content_id uuid not null,
  -- Şikâyet anındaki içerik (yalnızca şikâyet edilen metin).
  snapshot text not null default '' check (char_length(snapshot) <= 2000),
  reason text not null check (reason in ('offensive', 'harassment', 'spam', 'impersonation', 'other')),
  details text check (details is null or char_length(details) <= 500),
  status text not null default 'open' check (status in ('open', 'removed', 'banned', 'dismissed')),
  resolved_at timestamptz,
  resolved_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now()
);
create unique index if not exists content_reports_open_once_idx on public.content_reports (reporter_id, content_type, content_id) where status = 'open' and reporter_id is not null;
create index if not exists content_reports_status_idx on public.content_reports (status, created_at desc);
create index if not exists content_reports_reported_idx on public.content_reports (reported_user_id);
create index if not exists content_reports_reporter_idx on public.content_reports (reporter_id, created_at desc);
create index if not exists content_reports_resolved_by_idx on public.content_reports (resolved_by);

create or replace function public.content_reports_anonymize()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if old.reporter_id is not null and new.reporter_id is null then
    new.details := null;
  end if;
  return new;
end;
$$;
revoke all on function public.content_reports_anonymize() from public, anon, authenticated;

create or replace trigger content_reports_anonymize before update on public.content_reports
for each row execute function public.content_reports_anonymize();

-- ---------------------------------------------------------------------------
-- Yönetici kararıyla paylaşım özelliklerinden çıkarma (meydan okuma, diyetisyen, paylaşım bağlantısı).
-- user_limits.blocked yalnızca yapay zekâyı kapatır; bu alan ondan bağımsızdır. Boş = engelli değil.
-- ---------------------------------------------------------------------------
alter table public.user_limits add column if not exists social_banned_at timestamptz;

-- Meydan okuma üyeliğinin dışarıya verilen kimliği: kullanıcı kimliği (user_id) istemciye hiç gönderilmez.
alter table public.challenge_members add column if not exists id uuid not null default gen_random_uuid();
create unique index if not exists challenge_members_id_idx on public.challenge_members (id);

-- ---------------------------------------------------------------------------
-- Erişim: RLS açık. Engelleme ve şikâyet tarayıcıya tamamen kapalı; onay ve kabul yalnızca okunur (kendi satırları).
-- ---------------------------------------------------------------------------
alter table public.ai_consents enable row level security;
alter table public.terms_acceptances enable row level security;
alter table public.user_blocks enable row level security;
alter table public.content_reports enable row level security;

revoke all on public.ai_consents, public.terms_acceptances, public.user_blocks, public.content_reports from anon, authenticated;
grant select on public.ai_consents, public.terms_acceptances to authenticated;
grant select, insert, update, delete on public.ai_consents, public.terms_acceptances, public.user_blocks, public.content_reports to service_role;

drop policy if exists ai_consents_select_own on public.ai_consents;
create policy ai_consents_select_own on public.ai_consents for select to authenticated using ((select auth.uid()) = user_id);
drop policy if exists terms_acceptances_select_own on public.terms_acceptances;
create policy terms_acceptances_select_own on public.terms_acceptances for select to authenticated using ((select auth.uid()) = user_id);

commit;
