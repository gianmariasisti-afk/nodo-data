-- nodo nightly backup of what users made (28 Nov 2026). Applied as migration nightly_user_backup.
-- The free Supabase plan keeps no backups. This copies the user tables every night at 02:17 UTC into the private
-- schema backup (not reachable from the app or the API) and keeps 14 nights.
-- It protects against a bad write, a wrong delete or a broken app release. It does not protect against losing the
-- whole project: since 1 Jan 2027 offsite-backup.sql sends each night, encrypted, to Cloudflare for that.
--
-- Copied: user_state (follows, lists, notes, profile), user_file_people, user_council_names, file_requests, waitlist,
-- push_devices, admins, and the auth.users fields needed to match rows to people (id, email, created_at).
--
-- Restore one person's state from a given night (replace the uuid and the date):
--   select r.body from backup.snapshots s, jsonb_to_recordset(s.rows) as r(user_id uuid, body jsonb)
--   where s.tbl = 'user_state' and s.taken_on = '2026-11-29' and r.user_id = '00000000-0000-0000-0000-000000000000';
--   update public.user_state set body = (that body) where user_id = '...';
-- Restore a whole table from a night: see backup.restore(tbl, night) below; it only prints the rows by default.

create schema if not exists backup;
revoke all on schema backup from public, anon, authenticated;

create table if not exists backup.snapshots (
  taken_on date not null,
  tbl text not null,
  n integer not null,
  rows jsonb not null,
  taken_at timestamptz not null default now(),
  primary key (taken_on, tbl)
);
revoke all on backup.snapshots from public, anon, authenticated;

create or replace function backup.take()
returns integer language plpgsql security definer set search_path = ''
as $$
declare t text; total integer := 0; cnt integer; j jsonb;
begin
  foreach t in array array['user_state', 'user_file_people', 'user_council_names', 'file_requests', 'waitlist', 'push_devices', 'admins'] loop
    if to_regclass('public.' || t) is null then continue; end if;
    execute format('select count(*)::int, coalesce(jsonb_agg(to_jsonb(x)), ''[]''::jsonb) from public.%I x', t) into cnt, j;
    insert into backup.snapshots (taken_on, tbl, n, rows) values (current_date, t, cnt, j)
    on conflict (taken_on, tbl) do update set n = excluded.n, rows = excluded.rows, taken_at = now();
    total := total + cnt;
  end loop;
  select count(*)::int, coalesce(jsonb_agg(jsonb_build_object('id', u.id, 'email', u.email, 'created_at', u.created_at)), '[]'::jsonb)
    into cnt, j from auth.users u;
  insert into backup.snapshots (taken_on, tbl, n, rows) values (current_date, 'auth.users', cnt, j)
  on conflict (taken_on, tbl) do update set n = excluded.n, rows = excluded.rows, taken_at = now();
  delete from backup.snapshots where taken_on < current_date - 13;
  return total + cnt;
end;
$$;
revoke all on function backup.take() from public, anon, authenticated;

-- Rows of one table on one night, as records of the live table. Read-only: insert them yourself after checking.
--   select * from backup.restore('user_state', '2026-11-29');
create or replace function backup.restore(p_tbl text, p_night date)
returns setof jsonb language sql security definer set search_path = ''
as $$
  select jsonb_array_elements(s.rows) from backup.snapshots s where s.tbl = p_tbl and s.taken_on = p_night;
$$;
revoke all on function backup.restore(text, date) from public, anon, authenticated;

select cron.unschedule(jobid) from cron.job where jobname = 'nodo-backup';
select cron.schedule('nodo-backup', '17 2 * * *', 'select backup.take()');
