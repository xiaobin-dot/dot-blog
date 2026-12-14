-- Play-statistics schema for the music player.
-- Run this once in the Supabase SQL editor BEFORE deploying the fixed site.
--
-- Security model:
--   * Row Level Security is enabled and the anon/authenticated roles have
--     NO direct access to the play_logs table.
--   * The anon key (used by the Cloudflare Pages Functions) may only
--     execute two narrow RPCs: increment_play and get_global_play_counts.
--   * increment_play is atomic and ignores repeat plays from the same
--     user+song within 30 seconds.
--
-- If play_logs already exists with different column types (for example
-- user_id as uuid instead of text), adjust the function parameter types
-- to match before running. Clean up duplicate (user_id, song_id) rows
-- first, or the unique index creation will fail.

create table if not exists public.play_logs (
  id bigint generated always as identity primary key,
  user_id text not null,
  song_id text not null,
  title text not null,
  plays integer not null default 0 check (plays >= 0),
  last_played timestamptz not null default now()
);

create unique index if not exists play_logs_user_song_unique
  on public.play_logs (user_id, song_id);

alter table public.play_logs enable row level security;

revoke all on table public.play_logs from anon, authenticated;

create or replace function public.increment_play(
  p_user_id text,
  p_song_id text,
  p_title text
)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  -- 資料庫層校驗（防灌水）：即使 anon key 外洩繞過網站 API，
  -- 也只能寫入合法格式的 user_id 和歌單內的 song_id
  if p_user_id !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    raise exception 'invalid user_id';
  end if;
  if p_song_id !~ '^s([0-9]|1[0-9]|2[0-3])$' then
    raise exception 'invalid song_id';
  end if;
  if length(p_title) > 200 then
    raise exception 'title too long';
  end if;
  insert into public.play_logs (user_id, song_id, title, plays, last_played)
  values (p_user_id, p_song_id, p_title, 1, now())
  on conflict (user_id, song_id) do update
    set plays = play_logs.plays + 1,
        title = excluded.title,
        last_played = now()
    where play_logs.last_played < now() - interval '30 seconds';
end;
$$;

create or replace function public.get_global_play_counts()
returns table (song_id text, total_plays bigint)
language sql
security definer
set search_path = public
stable
as $$
  select song_id, sum(plays)::bigint as total_plays
  from public.play_logs
  group by song_id;
$$;

revoke all on function public.increment_play(text, text, text) from public;
revoke all on function public.get_global_play_counts() from public;
grant execute on function public.increment_play(text, text, text) to anon;
grant execute on function public.get_global_play_counts() to anon;

-- 聯絡表單：留言表 + 受限寫入函數
-- anon 只能呼叫 submit_contact_message 寫入，無法讀取或修改任何留言
create table if not exists public.contact_messages (
  id bigint generated always as identity primary key,
  name text not null,
  email text not null,
  subject text not null default '',
  message text not null,
  created_at timestamptz not null default now()
);
alter table public.contact_messages enable row level security;
revoke all on public.contact_messages from anon, authenticated;

create or replace function public.submit_contact_message(
  p_name text, p_email text, p_subject text, p_message text
) returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  -- 資料庫層驗證：即使接口被繞過，也只能寫入合法留言
  if length(p_name) < 1 or length(p_name) > 100 then raise exception 'invalid name'; end if;
  if p_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' or length(p_email) > 200 then raise exception 'invalid email'; end if;
  if length(coalesce(p_subject,'')) > 200 then raise exception 'invalid subject'; end if;
  if length(p_message) < 1 or length(p_message) > 5000 then raise exception 'invalid message'; end if;
  insert into public.contact_messages (name, email, subject, message)
  values (p_name, p_email, coalesce(p_subject,''), p_message);
end;
$$;
revoke all on function public.submit_contact_message(text,text,text,text) from public;
grant execute on function public.submit_contact_message(text,text,text,text) to anon;


-- 資料庫層 IP 限流：同一 IP 雜湊每分鐘最多 10 次統計
-- 代碼層限流存在各實例記憶體，請求分散即被繞過；資料庫是共用計數器
create table if not exists public.rate_limit_hits (
  ip_hash text not null,
  hit_at timestamptz not null default now()
);
create index if not exists rate_limit_hits_idx on public.rate_limit_hits (ip_hash, hit_at);
alter table public.rate_limit_hits enable row level security;
revoke all on public.rate_limit_hits from anon, authenticated;

create or replace function public.increment_play(
  p_user_id text, p_song_id text, p_title text, p_ip_hash text default ''
) returns void language plpgsql security definer set search_path = public as $$
declare recent_count int;
begin
  if p_user_id !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    raise exception 'invalid user_id';
  end if;
  if p_song_id !~ '^s([0-9]|1[0-9]|2[0-3])$' then
    raise exception 'invalid song_id';
  end if;
  if length(p_title) > 200 then raise exception 'title too long'; end if;
  -- 限流檢查與計數在同一步完成，不多跑一趟
  if p_ip_hash <> '' then
    delete from public.rate_limit_hits where hit_at < now() - interval '2 minutes';
    select count(*) into recent_count from public.rate_limit_hits
      where ip_hash = p_ip_hash and hit_at > now() - interval '1 minute';
    if recent_count >= 10 then raise exception 'rate_limited'; end if;
    insert into public.rate_limit_hits (ip_hash) values (p_ip_hash);
  end if;
  insert into public.play_logs (user_id, song_id, title, plays, last_played)
  values (p_user_id, p_song_id, p_title, 1, now())
  on conflict (user_id, song_id) do update
    set plays = play_logs.plays + 1, title = excluded.title, last_played = now()
    where play_logs.last_played < now() - interval '30 seconds';
end;
$$;
revoke all on function public.increment_play(text,text,text,text) from public;
grant execute on function public.increment_play(text,text,text,text) to anon;
