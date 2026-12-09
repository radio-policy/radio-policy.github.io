-- 20261209032902 team_alerts_export_20261209

create or replace function public.team_alerts_export(p_key text, p_teams smallint[], p_since timestamptz)
 returns jsonb
 language plpgsql
 security definer
 set search_path to ''
 set row_security to 'off'
as $function$
declare
  v_secret text;
  v_cap constant int := 500;
  v_bad int;
  v_n int;
  v_rows jsonb;
  v_h jsonb;
begin
  if coalesce(nullif(current_setting('request.method', true), ''), 'POST') <> 'POST' then
    raise exception 'team_alerts_export: POST only' using errcode = '22023';
  end if;
  select decrypted_secret into v_secret
    from vault.decrypted_secrets where name = 'bridge_team_urgency_key';
  -- 맞을 때만 통과(null 비교가 통과로 새지 않게) — 틀린 열쇠는 빈 목록이 아니라 오류
  if v_secret is null or length(v_secret) < 32 or p_key is null or p_key <> v_secret then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  begin
    v_h := nullif(current_setting('request.headers', true), '')::jsonb;
    insert into public.bridge_export_log (fn, ua, ip)
    values ('team_alerts_export', v_h ->> 'user-agent',
            nullif(btrim(coalesce(v_h ->> 'cf-connecting-ip', split_part(v_h ->> 'x-forwarded-for', ',', 1), v_h ->> 'x-real-ip')), ''));
  exception when others then null;
  end;
  -- 인자: 있는 팀 id 1~10개(null 원소·없는 id = 22023), p_since 필수 ∧ 72시간 안
  if p_teams is null or cardinality(p_teams) < 1 or cardinality(p_teams) > 10 or array_position(p_teams, null) is not null then
    raise exception 'team_alerts_export: p_teams 1..10' using errcode = '22023';
  end if;
  select count(*) into v_bad from unnest(p_teams) t where not exists (select 1 from public.teams x where x.id = t);
  if v_bad > 0 then
    raise exception 'team_alerts_export: unknown team id' using errcode = '22023';
  end if;
  -- 72시간 + 여유 5분(호출측이 자기 시계로 「지금 − 72시간」을 보내도 닿을 때 넘지 않게, 설계 §15-7 ②)
  if p_since is null or p_since < now() - interval '72 hours 5 minutes' then
    raise exception 'team_alerts_export: p_since within 72h' using errcode = '22023';
  end if;
  -- 내주는 행 = 나간 큐 행(단위 't:<팀>', released_at ≥ p_since — send-subscriber-briefing이 찍음, #342-보론6)
  --            ⨝ 그 기록(같은 단위·등급·주소, sent·remind, 큐 행 시각 ±2분) ⨝ news_feed. 큐 행 하나에 기록 하나(가장 가까운 것).
  --            sent_at = released_at
  with q as (
    select q.id as qid, q.audience, q.level, q.news_url, q.created_at, q.released_at
      from public.subscriber_queue q
     where q.topic = 'news'
       and q.audience in (select 't:' || t from unnest(p_teams) t)
       and q.released_at is not null
       and q.released_at >= p_since),
  ql as (
    select distinct on (q.qid) q.*, l.id as log_id, l.channel, l.outcome, l.news_id, l.article_title, l.article_url,
           l.created_at as log_at
      from q
      join public.subscriber_alert_log l
        on l.audience = q.audience and l.channel = q.level and l.article_url = q.news_url
       and l.outcome in ('sent', 'remind')
       and l.created_at between q.created_at - interval '2 minutes' and q.created_at + interval '2 minutes'
     order by q.qid, abs(extract(epoch from (l.created_at - q.created_at))), l.id),
  r as (
    select ql.log_id,
           substring(ql.audience from 3)::smallint as team_id,
           ql.channel, ql.outcome, ql.news_id,
           n.title, n.url,
           ql.released_at as sent_at,
           n.source, n.published_at, n.ai_summary, n.origin,
           (select count(*) from public.subscriber_alert_log m
             where m.audience = ql.audience and m.channel = ql.channel and m.outcome = 'merged'
               and m.matched_title = ql.article_title and m.created_at = ql.log_at)::int as related_n
      from ql
      -- inner join(설계 §15-7 ①): 지운 기사는 내주지 않는다 — 팀 전용 기사는 운영자가 내릴 수 없어 지우기가 유일한 되돌림
      join public.news_feed n on n.id = ql.news_id)
  select count(*), coalesce(jsonb_agg(to_jsonb(r) order by r.sent_at, r.log_id), '[]'::jsonb) into v_n, v_rows from r;
  if v_n > v_cap then
    raise exception 'team_alerts_export: rows % > cap %', v_n, v_cap using errcode = '54000';
  end if;
  return jsonb_build_object('v', 1, 'generated_at', now(), 'since', p_since, 'teams', to_jsonb(p_teams),
                            'total', v_n, 'rows', v_rows);
end $function$;

revoke all on function public.team_alerts_export(text, smallint[], timestamptz) from public;
revoke all on function public.team_alerts_export(text, smallint[], timestamptz) from authenticated;
grant execute on function public.team_alerts_export(text, smallint[], timestamptz) to anon, service_role;

do $do$
declare
  d text;
  old_l constant text := $x$c_anon_definer_ok constant text[] := array['people_export', 'team_rules_export', 'team_urgency_export'];$x$;
  new_l constant text := $x$c_anon_definer_ok constant text[] := array['people_export', 'team_alerts_export', 'team_rules_export', 'team_urgency_export'];$x$;
begin
  d := pg_get_functiondef('public.security_audit()'::regprocedure);
  if (length(d) - length(replace(d, old_l, ''))) / length(old_l) <> 1 then
    raise exception 'security_audit: allowlist line not found exactly once';
  end if;
  execute replace(d, old_l, new_l);
end $do$;;
