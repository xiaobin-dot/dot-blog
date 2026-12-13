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
