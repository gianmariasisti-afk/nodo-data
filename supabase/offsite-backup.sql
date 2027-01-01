-- nodo backup outside Supabase (1 Jan 2027). Applied as migrations offsite_backup_token and offsite_backup.
-- backup.take() (backup.sql) copies the user tables inside this project every night. This sends the same night, encrypted,
-- to the Worker nodo-backup on Gianmaria's Cloudflare account, which keeps it 14 days in the D1 database nodo-backups
-- (EU jurisdiction). Code, key tool and restore tool: tools/backup/.
--
-- Encrypted here, with the public key in backup.offsite_settings. The private key is only on Gianmaria's Mac
-- (~/nodo-keys/nodo-backup-private.asc) and in his password manager. Neither Cloudflare nor this database can open a copy.
-- The Worker only accepts new copies; the token that lets this database add them is in the vault (nodo_backup_token).
--
-- Also sent: the migration history, so the whole project can be rebuilt from one file.
-- Look at it:  select * from backup.offsite_log order by at desc limit 5;
-- Run it now:  select backup.offsite(true);

create table if not exists backup.offsite_settings (id boolean primary key default true check (id), url text not null, public_key text not null);
create table if not exists backup.offsite_log (at timestamptz primary key default clock_timestamp(), taken_on date not null, ok boolean not null, bytes integer, sha256 text, note text);
revoke all on backup.offsite_settings, backup.offsite_log from public, anon, authenticated;
alter table backup.offsite_settings enable row level security;
alter table backup.offsite_log enable row level security;

create or replace function backup.offsite(p_force boolean default false)
returns text language plpgsql security definer set search_path = ''
as $$
declare s backup.offsite_settings; tok text; plain text; body text; sum text; r extensions.http_response; d date := current_date; msg text; good boolean := false;
begin
  if not p_force and exists (select 1 from backup.offsite_log l where l.taken_on = d and l.ok) then return 'already sent today'; end if;
  begin
    if not exists (select 1 from backup.snapshots x where x.taken_on = d) then perform backup.take(); end if;
    select * into strict s from backup.offsite_settings;
    select decrypted_secret into strict tok from vault.decrypted_secrets where name = 'nodo_backup_token';
    select jsonb_build_object('version', 1, 'taken_on', d,
      'tables', (select jsonb_object_agg(x.tbl, jsonb_build_object('n', x.n, 'rows', x.rows)) from backup.snapshots x where x.taken_on = d),
      'migrations', (select coalesce(jsonb_agg(jsonb_build_object('version', m.version, 'name', m.name, 'statements', m.statements) order by m.version), '[]'::jsonb) from supabase_migrations.schema_migrations m))::text into plain;
    body := extensions.armor(extensions.pgp_pub_encrypt(plain, extensions.dearmor(s.public_key), 'cipher-algo=aes256, compress-algo=2'));
    sum := encode(extensions.digest(body, 'sha256'), 'hex');
    perform extensions.http_set_curlopt('CURLOPT_TIMEOUT_MSEC', '30000');
    r := extensions.http(('POST', s.url, array[extensions.http_header('Authorization', 'Bearer ' || tok), extensions.http_header('X-Taken-On', d::text), extensions.http_header('X-Sha256', sum)], 'text/plain', body)::extensions.http_request);
    good := r.status = 200 and (r.content::jsonb ->> 'sha256') = sum;
    msg := 'HTTP ' || r.status || ' ' || left(r.content, 200);
  exception when others then msg := left(sqlerrm, 200); good := false;
  end;
  insert into backup.offsite_log (taken_on, ok, bytes, sha256, note) values (d, good, length(body), sum, msg);
  delete from backup.offsite_log where at < now() - interval '90 days';
  return case when good then 'sent, ' || length(body) || ' bytes' else 'FAILED: ' || msg end;
end;
$$;
revoke all on function backup.offsite(boolean) from public, anon, authenticated;

select cron.unschedule(jobid) from cron.job where jobname = 'nodo-backup-offsite';
-- 20 minutes after the nightly copy; the second run only works when the first one failed.
select cron.schedule('nodo-backup-offsite', '37 2,5 * * *', 'select backup.offsite()');
