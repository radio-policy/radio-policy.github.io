-- 20261208005716 team_grading_news_20261208

-- #342-보론2 채점 화면 확장(설계 local_docs/마케팅전략팀_채점화면_설계_261207.md §4·§5-1·§5-3) — Fable 재검토 대상
-- ① 표본 저장 칸 셋(서비스 전용 표 — 새 칸은 기존 표 단위 권한을 따른다)
alter table public.team_news_settings
  add column if not exists sample_words text[],
  add column if not exists sample_per_day smallint not null default 0
    constraint team_news_settings_sample_per_day_check check (sample_per_day between 0 and 20);
alter table public.team_candidate_log
  add column if not exists sample_tried_at timestamptz;

-- ② grading_team_visible의 NULL 구멍 — 팀·실 없는 승인 계정·다른 실 실장에게 NULL이 아니라 false(RLS 결과는 그대로)
create or replace function public.grading_team_visible(p_team smallint)
 returns boolean
 language sql
 stable security definer
 set search_path to ''
as $fn$
  -- 읽기 범위 = 관리자 · 그 팀 승인 계정 · 그 실의 실장(팀 없음·실 지정, 읽기만) — team_urgency_sel과 같은 꼴.
  -- coalesce: my_team()·my_division()이 NULL이면 식 전체가 NULL이 되어 PL/pgSQL `if not …`이 건너뛴다(채점화면 §5-1)
  select coalesce(
      public.is_admin()
      or (public.is_approved_user() and p_team = public.my_team())
      or (public.is_approved_user() and public.my_division() is not null
          and exists (select 1 from public.teams t where t.id = p_team and t.division = public.my_division())),
    false)
$fn$;

-- ③ 채점 화면이 기사를 읽는 길 — 그 세트를 볼 수 있는 계정에게 그 세트 항목의 기사만(팀 전용 행 포함, 본문 없음)
create or replace function public.team_grading_news(p_set bigint) returns jsonb
language plpgsql stable security definer set search_path = '' set row_security = off as $fn$
declare tid smallint; st record;
begin
  select s.team_id into tid from public.team_grading_sets s where s.id = p_set;
  if tid is null or public.grading_team_visible(tid) is not true then
    raise exception 'GRADING_SET_NOT_VISIBLE' using errcode = '42501';
  end if;
  select t.mode, t.gate_rule_ids into st from public.team_news_settings t where t.team_id = tid;
  return jsonb_build_object(
    'v', 1,
    'mode', coalesce(st.mode, 'follow'),
    'gate_rule_ids', coalesce(to_jsonb(st.gate_rule_ids), '[]'::jsonb),
    'news', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', n.id, 'title', n.title, 'url', n.url, 'source', n.source,
        'published_at', n.published_at, 'created_at', n.created_at,
        'summary', n.summary, 'screen_text', n.screen_text, 'urgency', n.urgency,
        'team_only', coalesce(n.origin = 'team', false)))
      from public.team_grading_items i join public.news_feed n on n.id = i.news_id
      where i.set_id = p_set), '[]'::jsonb));
end $fn$;
revoke all on function public.team_grading_news(bigint) from public, anon;
grant execute on function public.team_grading_news(bigint) to authenticated, service_role;

-- ④ 점수 RPC — 가시성 is not true + own 팀 권고의 「내림」 조건 한 줄(반환 꼴 불변, create or replace = grant 유지)
CREATE OR REPLACE FUNCTION public.team_grading_score(p_set bigint, p_trial bigint DEFAULT NULL::bigint)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
 SET row_security TO 'off'
AS $fn$
declare
  s record;
  tr record;
  v_trial jsonb := null;
  v_admin boolean := public.is_admin();
  v_grader uuid;
  v_final boolean;
  v_tune jsonb;
  v_check jsonb;
  v_advice text := null;
  bc int; tc int; td int; tl int;
  v_own boolean;
begin
  select * into s from public.team_grading_sets where id = p_set;
  if not found then
    raise exception 'TEAM_GRADING_SET_NOT_FOUND' using errcode = 'P0002';
  end if;
  if public.grading_team_visible(s.team_id) is not true then   -- NULL(팀 없는 승인 계정·다른 실 실장)도 막는다(채점화면 §5-1)
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_trial is not null then
    select id, kind, status, judged_at, cost_usd into tr from public.team_grading_trials
     where id = p_trial and set_id = p_set;
    if not found then
      raise exception 'TEAM_GRADING_TRIAL_NOT_FOUND' using errcode = 'P0002';
    end if;
    v_trial := jsonb_build_object('id', tr.id, 'kind', tr.kind, 'status', tr.status, 'judged_at', tr.judged_at,
                                  'cost_usd', tr.cost_usd);
  end if;
  v_grader := public.team_grader_uid(s.team_id);
  v_final := s.status in ('applied','closed');
  -- own 팀(#342 채점화면 §5-3): 「공통 긴급 내림」 갈래는 「공통 긴급인데 우리 규칙에 안 걸림」 — 기준선보다 늘었을 때만 경고
  select t.mode = 'own' into v_own from public.team_news_settings t where t.team_id = s.team_id;
  v_own := coalesce(v_own, false);

  with it as (
    select i.*,
      (select array_agg(distinct a.answer order by a.answer) from public.team_grading_answers a
        where a.set_id = i.set_id and a.news_id = i.news_id and a.answer <> '모르겠음') as known,
      (select a.answer from public.team_grading_answers a
        where a.set_id = i.set_id and a.news_id = i.news_id and a.user_id = v_grader) as g_ans,
      (select count(*) from public.team_grading_answers a
        where a.set_id = i.set_id and a.news_id = i.news_id) as n_ans
    from public.team_grading_items i where i.set_id = p_set
  ), c as (
    select it.*,
      coalesce(cardinality(known), 0) >= 2 as gray,
      case when coalesce(cardinality(known), 0) >= 2 then null
           when g_ans is not null then nullif(g_ans, '모르겠음')
           when coalesce(cardinality(known), 0) = 1 then known[1]
           else null end as ans
    from it
  ), x as (
    select c.*, ti.level_pred, ti.source_pred, ti.rule_pred, ti.hit_kind_pred, ti.rule_sentence_pred,
      public.grading_branch(c.ans, c.team_level_at_build, c.common_level_at_build, c.hit_kind_at_build,
                            c.rule_sentence_at_build, c.team_source_at_build) as base_branch,
      case when p_trial is null or ti.level_pred is null then null
           else public.grading_branch(c.ans, ti.level_pred, c.common_level_at_build, ti.hit_kind_pred,
                                      ti.rule_sentence_pred, ti.source_pred) end as trial_branch
    from c left join public.team_grading_trial_items ti on ti.trial_id = p_trial and ti.news_id = c.news_id
  ), agg as (
    select x.slot,
      jsonb_build_object(
        'n', count(*),
        'denom', count(*) filter (where ans is not null),
        'gray', count(*) filter (where gray),
        'unknown', count(*) filter (where not gray and ans is null and n_ans > 0),
        'unanswered', count(*) filter (where n_ans = 0),
        'base_match', count(*) filter (where ans is not null and ans = team_level_at_build),
        'common_match', count(*) filter (where ans is not null and ans = common_level_at_build),
        'trial_match', case when p_trial is null then null
                            else count(*) filter (where ans is not null and ans = level_pred) end,
        'trial_missing', case when p_trial is null then null else count(*) filter (where level_pred is null) end,
        'base_lowered', count(*) filter (where base_branch = 'common_urgent_lowered'),
        'trial_lowered', case when p_trial is null then null
                              else count(*) filter (where trial_branch = 'common_urgent_lowered') end,
        'base_branches', coalesce((select jsonb_object_agg(b, k) from (select x2.base_branch b, count(*) k from x x2
                            where x2.slot = x.slot and x2.base_branch is not null group by 1) q), '{}'::jsonb),
        'trial_branches', case when p_trial is null then null
                          else coalesce((select jsonb_object_agg(b, k) from (select x2.trial_branch b, count(*) k from x x2
                            where x2.slot = x.slot and x2.trial_branch is not null group by 1) q), '{}'::jsonb) end,
        'items', case when x.slot = 'tune' or v_final or v_admin then
          jsonb_agg(jsonb_build_object(
            'news_id', news_id, 'seq', seq, 'hit_kind', hit_kind_at_build,
            'common_level', common_level_at_build, 'team_level', team_level_at_build,
            'team_source', team_source_at_build, 'rule_id', rule_id_at_build, 'rule_sentence', rule_sentence_at_build,
            'answer', ans, 'answers', n_ans, 'gray', gray, 'base_branch', base_branch,
            'trial_level', level_pred, 'trial_source', source_pred, 'trial_rule', rule_pred,
            'trial_branch', trial_branch) order by seq)
          else null end
      ) as j
    from x group by x.slot
  )
  select (select j from agg where slot = 'tune'), (select j from agg where slot = 'check') into v_tune, v_check;

  if p_trial is not null and v_check is not null then
    bc := (v_check->>'base_match')::int; tc := (v_check->>'trial_match')::int;
    td := (v_check->>'denom')::int; tl := (v_check->>'trial_lowered')::int;
    v_advice := case when td < 6 then 'too_few'
                     when (v_check->>'trial_missing')::int > 0 then 'incomplete'
                     when tl > (case when v_own then coalesce((v_check->>'base_lowered')::int, 0) else 0 end) then 'lowered'
                     when tc <= bc - 2 then 'worse'
                     when tc >= bc then 'recommend'
                     else 'neutral' end;
  end if;

  return jsonb_build_object(
    'v', 1,
    'set', jsonb_build_object('id', s.id, 'team_id', s.team_id, 'status', s.status, 'pool_thin', s.pool_thin,
                              'noise_mismatch', s.noise_mismatch, 'noise_compared', s.noise_compared,
                              'built_at', s.built_at, 'note', s.note),
    'trial', v_trial,
    'grader_set', v_grader is not null,
    'is_grader', v_grader is not null and v_grader = auth.uid(),
    'tune', coalesce(v_tune, '{}'::jsonb),
    'check', coalesce(v_check, '{}'::jsonb),
    'advice', v_advice);
end $fn$
;;
