-- File requests, second version (6 Dec 2026; approved by Gianmaria the same day, after the design-canvas mockups).
-- Applied as migration file_requests_v2. Builds on supabase/requests.sql.
--
-- What changes
--   1. Asking: the app calls ask_request() (kind, email choice) and gets the due date and how many others asked the
--      same thing. The old path (a 'request' usage event copied by events_to_requests) still works for older builds.
--   2. A third kind of answer: status 'covered', the request is answered by another file nodo follows (file_id), with a
--      one-line reason ("It's a Commission plan, with no law of its own. The law that came with it is in ...").
--      A decline keeps its reason and may name a file to look at instead (file_id).
--   3. Upgrades: when an automatic page becomes a full page (its procedure moves into files.json), answer_requests()
--      points the request at the full page and shows the answer again (seen_at cleared).
--   4. Admin: admin_request_queue() lists the waiting requests (grouped by what was asked) and the no-result searches
--      nobody turned into a request, ranked by people then searches; admin_decide_request() answers every open request
--      for the same words at once.
--   5. Email: email_ok records the person's choice ("Also email me the answer"); emailed_at stays empty until an email
--      sender exists (none yet: request_emails_due lists what would be sent).

-- 1. Columns and the new status.
alter table public.file_requests add column if not exists kind text
  check (kind in ('law', 'trade', 'plan', 'person', 'other'));
alter table public.file_requests add column if not exists email_ok boolean not null default false;
alter table public.file_requests add column if not exists emailed_at timestamptz;
alter table public.file_requests drop constraint if exists file_requests_status_check;
alter table public.file_requests add constraint file_requests_status_check
  check (status in ('open', 'full', 'auto', 'covered', 'declined'));
create index if not exists file_requests_q_idx on public.file_requests (public.req_fold(query));

-- 2. Asking from the app. One open request per person per wording; asking again updates the kind and email choice.
create or replace function public.ask_request(p_query text, p_kind text default null, p_email boolean default false)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  uid uuid := (select auth.uid());
  q text := btrim(coalesce(p_query, ''));
  k text := case when p_kind in ('law', 'trade', 'plan', 'person', 'other') then p_kind end;
  row_id bigint; due timestamptz; others int;
begin
  if uid is null then raise exception 'sign in first' using errcode = '42501'; end if;
  if char_length(q) < 2 or char_length(q) > 200 then raise exception 'bad query'; end if;
  select id, due_at into row_id, due from public.file_requests
    where user_id = uid and status = 'open' and public.req_fold(query) = public.req_fold(q)
    order by created_at limit 1;
  if row_id is null then
    insert into public.file_requests (user_id, query, due_at, kind, email_ok)
    values (uid, q, public.add_working_days(now(), 3), k, coalesce(p_email, false))
    returning id, due_at into row_id, due;
  else
    update public.file_requests set kind = coalesce(k, kind), email_ok = coalesce(p_email, email_ok) where id = row_id;
  end if;
  select count(distinct user_id) into others from public.file_requests
    where public.req_fold(query) = public.req_fold(q) and user_id <> uid;
  return jsonb_build_object('id', row_id, 'due', due, 'others', others);
end;
$$;
revoke execute on function public.ask_request(text, text, boolean) from public, anon;
grant execute on function public.ask_request(text, text, boolean) to authenticated;

-- How many other people asked for these words (any answer). A count only, never who.
create or replace function public.request_demand(p_query text)
returns integer language sql stable security definer set search_path = ''
as $$
  select count(distinct user_id)::int from public.file_requests
  where public.req_fold(query) = public.req_fold(p_query) and user_id <> (select auth.uid());
$$;
revoke execute on function public.request_demand(text) from public, anon;
grant execute on function public.request_demand(text) to authenticated;

-- The old event path: same one-open-request rule, now on the folded wording.
create or replace function public.events_to_requests()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  if new.name = 'request' and nullif(btrim(coalesce(new.query, new.item)), '') is not null then
    begin
      insert into public.file_requests (user_id, query, created_at, due_at, event_id)
      select new.user_id, btrim(coalesce(new.query, new.item)), new.created_at, public.add_working_days(new.created_at, 3), new.id
      where not exists (
        select 1 from public.file_requests r
        where r.user_id = new.user_id and r.status = 'open'
          and public.req_fold(r.query) = public.req_fold(btrim(coalesce(new.query, new.item))));
    exception when others then
      raise warning 'events_to_requests: %', sqlerrm;
    end;
  end if;
  return new;
end;
$$;

-- 3. Deciding by hand (SQL editor, the weekly Claude refresh) or from the admin console.
create or replace function public.decide_request(p_id bigint, p_status text, p_file_id text, p_reason text)
returns void language plpgsql security definer set search_path = ''
as $$
begin
  if p_status not in ('full', 'auto', 'covered', 'declined') then raise exception 'bad status'; end if;
  if p_status in ('full', 'auto', 'covered') and nullif(btrim(p_file_id), '') is null then raise exception 'this answer needs a file'; end if;
  if p_status in ('covered', 'declined') and nullif(btrim(p_reason), '') is null then raise exception 'this answer needs a reason'; end if;
  update public.file_requests
    set status = p_status, file_id = nullif(btrim(p_file_id), ''), reason = nullif(btrim(p_reason), ''),
        matched_by = 'hand', answered_at = now(), seen_at = null
    where id = p_id;
end;
$$;
revoke execute on function public.decide_request(bigint, text, text, text) from public, anon, authenticated;

-- Admin: answer one request and every other open request for the same words. Returns how many were answered.
create or replace function public.admin_decide_request(p_id bigint, p_status text, p_file_id text, p_reason text)
returns integer language plpgsql security definer set search_path = ''
as $$
declare q text; r record; n int := 0;
begin
  if not public.is_admin() then raise exception 'not allowed' using errcode = '42501'; end if;
  select public.req_fold(query) into q from public.file_requests where id = p_id;
  if q is null then raise exception 'no such request'; end if;
  for r in select id from public.file_requests where id = p_id or (status = 'open' and public.req_fold(query) = q) loop
    perform public.decide_request(r.id, p_status, p_file_id, p_reason);
    n := n + 1;
  end loop;
  return n;
end;
$$;
revoke execute on function public.admin_decide_request(bigint, text, text, text) from public, anon;
grant execute on function public.admin_decide_request(bigint, text, text, text) to authenticated;

-- Admin: the queue. Waiting requests grouped by wording, then searches with no result nobody asked for (60 days).
create or replace function public.admin_request_queue()
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
declare out jsonb;
begin
  if not public.is_admin() then raise exception 'not allowed' using errcode = '42501'; end if;
  with zero as (
    select public.req_fold(query) as q, user_id, created_at from public.events
    where name = 'search' and results = 0 and query is not null and char_length(btrim(query)) > 1
      and created_at > now() - interval '60 days' and coalesce(session_id, '') not like 'next-%'
  ),
  waiting as (
    select public.req_fold(r.query) as q,
           (array_agg(r.query order by r.created_at))[1] as label,
           (array_agg(r.id order by r.created_at))[1] as id,
           mode() within group (order by r.kind) as kind,
           count(distinct r.user_id) as people,
           min(r.created_at) as first, min(r.due_at) as due,
           array_agg(distinct coalesce(nullif(s.body -> 'profile' ->> 'name', ''), u.email)) as who
    from public.file_requests r
    join auth.users u on u.id = r.user_id
    left join public.user_state s on s.user_id = r.user_id
    where r.status = 'open'
    group by 1
  ),
  asked as (select distinct public.req_fold(query) as q from public.file_requests),
  unasked as (
    select z.q, count(distinct z.user_id) as people, count(*) as searches, max(z.created_at) as last
    from zero z where not exists (select 1 from asked a where a.q = z.q)
    group by 1
  )
  select jsonb_build_object(
    'generated', now(),
    'waiting', (select coalesce(jsonb_agg(jsonb_build_object(
        'id', w.id, 'q', w.label, 'kind', w.kind, 'people', w.people, 'first', w.first, 'due', w.due, 'who', to_jsonb(w.who),
        'searches', (select count(*) from zero z where z.q = w.q)) order by w.people desc, w.due), '[]'::jsonb) from waiting w),
    'unasked', (select coalesce(jsonb_agg(jsonb_build_object('q', x.q, 'people', x.people, 'searches', x.searches, 'last', x.last)
        order by x.people desc, x.searches desc, x.last desc), '[]'::jsonb)
      from (select * from unasked order by people desc, searches desc, last desc limit 15) x),
    'answered', (select coalesce(jsonb_agg(jsonb_build_object('q', a.query, 'status', a.status, 'file', a.file_id, 'at', a.answered_at, 'seen', a.seen_at is not null)
        order by a.answered_at desc), '[]'::jsonb)
      from (select * from public.file_requests where status <> 'open' order by answered_at desc nulls last limit 10) a)
  ) into out;
  return out;
end;
$$;
revoke execute on function public.admin_request_queue() from public, anon;
grant execute on function public.admin_request_queue() to authenticated;

-- 4. The daily matcher, now also moving answers from an automatic page to the full page that replaced it.
create or replace function public.answer_requests()
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  base text := 'https://gianmariasisti-afk.github.io/nodo-data/v1/';
  files jsonb; autos jsonb; terms jsonb;
  r record; hit record; n_full int := 0; n_auto int := 0; n_open int := 0; n_moved int := 0;
begin
  select content::jsonb into files from extensions.http_get(base || 'files.json');
  select content::jsonb into autos from extensions.http_get(base || 'auto-files.json');
  select content::jsonb into terms from extensions.http_get(base || 'search-terms.json');
  if files is null or jsonb_array_length(coalesce(files -> 'files', '[]')) < 10 then
    raise exception 'files.json could not be read';
  end if;

  create temp table if not exists _ix (id text, kind text, rank int, short text, title text, procs text[]) on commit drop;
  truncate _ix;
  insert into _ix
  select f ->> 'id', 'full', 1, public.req_fold(f ->> 'short'), public.req_fold(f ->> 'title'),
         array(select distinct upper(p) from (
           select f ->> 'procedure' as p
           union all select jsonb_array_elements_text(coalesce(f -> 'procedures', '[]'))
           union all select x ->> 'procedure' from jsonb_array_elements(coalesce(f -> 'parts', '[]')) x) q where p is not null)
  from jsonb_array_elements(files -> 'files') f;
  insert into _ix
  select f ->> 'id', 'auto', 2, public.req_fold(f ->> 'short'), public.req_fold(f ->> 'title'),
         array[upper(f ->> 'procedure')]
  from jsonb_array_elements(coalesce(autos -> 'files', '[]')) f
  where f ->> 'procedure' is not null;

  -- Upgrades: an answer pointing at an automatic page that is gone, whose procedure a full page now covers.
  -- Automatic page ids spell the procedure: auto-2025-0417-cod is 2025/0417(COD).
  for r in
    select q.id, i.id as file_id from public.file_requests q
    join lateral (
      select upper(regexp_replace(q.file_id, '^auto-(\d{4})-(\d{4}[a-z]?)-([a-z]{3})$', '\1/\2(\3)')) as proc) p on true
    join _ix i on i.kind = 'full' and p.proc = any(i.procs)
    where q.status = 'auto' and q.file_id like 'auto-%'
      and not exists (select 1 from _ix a where a.kind = 'auto' and a.id = q.file_id)
  loop
    update public.file_requests set status = 'full', file_id = r.file_id, answered_at = now(), seen_at = null where id = r.id;
    n_moved := n_moved + 1;
  end loop;

  create temp table if not exists _nick (aka text, procs text[]) on commit drop;
  truncate _nick;
  insert into _nick
  select public.req_fold(a), array(select upper(jsonb_array_elements_text(n -> 'procedures')))
  from jsonb_array_elements(coalesce(terms -> 'nicknames', '[]')) n, jsonb_array_elements_text(n -> 'aka') a;

  for r in select id, public.req_fold(query) as q from public.file_requests where status = 'open' loop
    hit := null;
    select i.id, i.kind, 'procedure'::text as how into hit
    from _ix i, regexp_matches(upper(r.q), '(\d{4}/\d{4}[A-Z]?)(\([A-Z]{3}\))?', 'g') m
    where exists (select 1 from unnest(i.procs) p where p = m[1] || coalesce(m[2], '') or split_part(p, '(', 1) = m[1])
    group by i.id, i.kind, i.rank order by i.rank limit 1;
    if hit is null then
      select i.id, i.kind, 'nickname'::text as how into hit
      from _nick k join _ix i on i.procs && k.procs
      where k.aka = r.q
      group by i.id, i.kind, i.rank order by i.rank, count(*) desc limit 1;
    end if;
    if hit is null then
      select x.id, x.kind, 'title'::text as how into hit from (
        select i.id, i.kind, i.rank, count(*) over (partition by i.rank) as c
        from _ix i
        where i.short = r.q or i.title = r.q
           or (char_length(r.q) >= 8 and (position(r.q in i.short) > 0 or position(r.q in i.title) > 0))
      ) x where x.c = 1 order by x.rank limit 1;
    end if;

    if hit is not null then
      update public.file_requests
        set status = hit.kind, file_id = hit.id, matched_by = hit.how, answered_at = now()
        where id = r.id;
      if hit.kind = 'full' then n_full := n_full + 1; else n_auto := n_auto + 1; end if;
    else
      n_open := n_open + 1;
    end if;
  end loop;
  return jsonb_build_object('full', n_full, 'auto', n_auto, 'open', n_open, 'moved', n_moved, 'at', now());
end;
$$;
revoke execute on function public.answer_requests() from public, anon, authenticated;

-- 5. What an email sender would send: answered, asked for email, not yet emailed. Service role only.
create or replace view public.request_emails_due with (security_invoker = true) as
  select r.id, u.email, coalesce(nullif(s.body -> 'profile' ->> 'name', ''), '') as name,
         r.query, r.status, r.file_id, r.reason, r.created_at, r.answered_at
  from public.file_requests r
  join auth.users u on u.id = r.user_id
  left join public.user_state s on s.user_id = r.user_id
  where r.status <> 'open' and r.email_ok and r.emailed_at is null;
revoke all on public.request_emails_due from public, anon, authenticated;

-- 6. Answer emails as Mail drafts (applied 6 Dec 2026 as migrations request_email_drafts, _fix, _capitalise).
--    A scheduled task on Gianmaria's Mac (weekdays) reads request_email_drafts(), saves each row as a draft in
--    Mail > Nodo (hello@getnodo.eu), then calls mark_request_emailed(ids). He sends the drafts himself.
--    request_email_drafts() returns id, to_email, subject, body for answered requests with email_ok and no emailed_at;
--    the body opens "Hi <First>," and names the file (short name and lede from files.json), the reason for covered
--    and declined answers, the App Store link, and signs "Gianmaria / nodo · Untangle the EU".
--    Both functions are service role only. Live definitions: select pg_get_functiondef('public.request_email_drafts()'::regprocedure);
