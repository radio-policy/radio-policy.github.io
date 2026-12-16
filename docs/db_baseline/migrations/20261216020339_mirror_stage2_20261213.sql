-- 20261216020339 mirror_stage2_20261213

-- 단계 2(거꾸로 방식, mirror) — ① 새 칸 셋 ② operator_set_urgency 올림 갈래 ③ 승인 계정의 표지 두 칸 UPDATE 권한 회수 (2026-12-16 운영자 승인)
-- 판정기 스위치(app_config urgency_grader)는 이 마이그레이션이 켜지 않는다.

-- ① 새 칸 셋(news_feed) — 크롤러가 저장(upsert) 뒤 따로 UPDATE로 채운다
alter table public.news_feed
  add column if not exists urgency_v1_grade text,
  add column if not exists urgency_listed_at timestamp with time zone,
  add column if not exists urgency_list_of uuid;

-- 값 다섯 가지만(코드 상수 crawler.URGENCY_MIRROR_V1_VALUES와 같다). null = mirror로 판정하지 않은 행(종전 행 전부).
alter table public.news_feed
  add constraint news_feed_urgency_v1_grade_check
  check (urgency_v1_grade is null or urgency_v1_grade in ('긴급', '보통', '참고', '긴급>보통', '미판정'));

comment on column public.news_feed.urgency_v1_grade is
  'mirror(거꾸로 방식, 2026-12-13 #346-보론) — 옛 기준(v1: 1차 → 2차 확인 → 낱말 min 하한)의 최종값 기록. 운영 값(urgency)은 새 기준(v2). 긴급>보통 = v1 2차 확인이 내림(목록에 싣지 않음, A5) · 미판정 = 기록용 호출 실패(24시간 안 다음 실행들이 실행당 20건 다시 판정).';
comment on column public.news_feed.urgency_listed_at is
  'mirror 내림 목록(운영자 봇 「🔽 새 기준이 내린 기사」)에 실린 시각 — 발송 성공 뒤에만 찍는다. 접혀서 안 실린 기사도 그때 찍는다(urgency_list_of가 접힌 대상).';
comment on column public.news_feed.urgency_list_of is
  'mirror 내림 목록에서 접힌 대상의 news_feed.id — 앞 줄(목록 줄) 또는 이미 나간 알림 기사. 제 줄로 실린 기사는 null. 외래 키 없음(urgency_event_of와 같은 꼴, 지운 기사를 가리켜도 된다).';

-- ③ 승인 계정이 고칠 수 있던 표지 두 칸을 거둔다(대시보드는 두 칸을 읽기만 한다 — 쓰는 곳은 크롤러·Edge의 서비스 키뿐). 되돌리기 = 같은 칸을 다시 grant.
revoke update (urgency_lowered_by, urgency_event_of) on public.news_feed from authenticated;

-- ② operator_set_urgency — 단계 1(내림만) + 올림 갈래(p_to = '긴급')
create or replace function public.operator_set_urgency(p_news_id uuid, p_to text)
 returns jsonb
 language plpgsql
 volatile
 security invoker
 set search_path to ''
as $fn$
declare
  n record;
  v_fb text;
  v_brief text := 'none';
  v_today date := (now() at time zone 'Asia/Seoul')::date;
  v_tag text;
  v_content text;
  v_lines text[];
  v_changed boolean := false;
  v_cfg jsonb;
  v_hold numeric := 0;
  v_young int := 0;
  v_old int := 0;
  v_subs text;
  v_fb_only boolean := false;
begin
  if p_to is null or p_to not in ('보통', '긴급') then
    return jsonb_build_object('ok', false, 'reason', 'bad_target', 'to', p_to);
  end if;

  -- 행 잠금 — 같은 기사의 두 번째 호출은 첫 호출이 끝날 때까지 기다렸다가 바뀐 값으로 조건을 본다(두 번 쓰기 없음)
  select f.id, f.title, f.url, f.summary, f.urgency, f.origin, f.created_at, f.urgency_check_restored_at,
         f.urgency_lowered_by, f.urgency_grader, f.urgency_v1_grade, f.urgency_v2_grade
    into n
    from public.news_feed f
   where f.id = p_news_id
   for update;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'not_found', 'id', p_news_id);
  end if;
  if n.origin is not null then                       -- 버튼은 수집 기사(origin null)의 알림·목록에만 붙는다
    return jsonb_build_object('ok', false, 'reason', 'origin', 'id', n.id, 'title', n.title, 'origin', n.origin);
  end if;

  if p_to = '긴급' then
    -- ── 올림 조건 ──
    if n.urgency_lowered_by is null or n.urgency_lowered_by not in ('impact', 'check')
       or n.urgency_grader is distinct from 'v2'
       or (n.urgency_lowered_by = 'impact' and n.urgency_v1_grade is not null and n.urgency_v1_grade <> '긴급') then
      return jsonb_build_object('ok', false, 'reason', 'not_lowered', 'id', n.id, 'title', n.title, 'now', n.urgency);
    end if;
    if n.urgency_check_restored_at is not null then   -- 한 번 올려 보낸 기사 — 다시 올려도 구독자에게 다시 나가지 않는다
      return jsonb_build_object('ok', false, 'reason', 'already_restored', 'id', n.id, 'title', n.title, 'now', n.urgency);
    end if;
    if n.created_at is null or n.created_at < now() - interval '70 hours' then
      return jsonb_build_object('ok', false, 'reason', 'up_too_old', 'id', n.id, 'title', n.title, 'created_at', n.created_at);
    end if;
    if n.urgency = '긴급' then
      if exists (select 1 from public.importance_feedback x
                  where x.news_id = n.id and x.team_id is null and x.user_importance = '긴급') then
        return jsonb_build_object('ok', false, 'reason', 'already_urgent', 'id', n.id, 'title', n.title);
      end if;
      v_fb_only := true;                               -- 기계 경로가 긴급으로 바꾼 행 — 사람 증거(학습 행)만 채운다
    end if;
  else
    -- ── 내림 조건(단계 1 그대로) ──
    if n.urgency is distinct from '긴급' then          -- 내림 조건 ①: 지금 긴급
      return jsonb_build_object('ok', false, 'reason', 'not_urgent', 'id', n.id, 'title', n.title, 'now', n.urgency);
    end if;
    if n.created_at is null or n.created_at < now() - interval '7 days' then   -- 내림 조건 ②: 수집 7일 안
      return jsonb_build_object('ok', false, 'reason', 'too_old', 'id', n.id, 'title', n.title, 'created_at', n.created_at);
    end if;
  end if;

  -- ① 학습 기록(공통 행) — app.js setNewsImportance와 같은 칸(14-13 답 3: 있으면 title·summary·user_importance·updated_at, ai_importance 보존).
  --    ai_importance(새로 넣을 때만) = 고치기 직전 공통값. 올림의 「이미 긴급」 갈래는 urgency_v2_grade(14-11 C1 — 새 기준이 매긴 값).
  v_fb := case when exists (select 1 from public.importance_feedback x where x.news_id = n.id and x.team_id is null)
               then 'update' else 'insert' end;
  insert into public.importance_feedback (news_id, title, summary, ai_importance, user_importance, updated_at)
  values (n.id, coalesce(n.title, ''), left(coalesce(n.summary, ''), 300),
          case when v_fb_only then coalesce(n.urgency_v2_grade, n.urgency) else n.urgency end, p_to, now())
  on conflict on constraint importance_feedback_news_team_key do update
     set title = excluded.title,
         summary = excluded.summary,
         user_importance = excluded.user_importance,
         updated_at = excluded.updated_at;

  if not v_fb_only then
    -- ② 공통 등급
    update public.news_feed set urgency = p_to, importance = p_to where id = n.id;

    -- ③ 당일 브리핑 🔴 — app.js syncBriefingUrgency와 같은 규칙: 오늘(KST) 브리핑에 [ID:<id>]가 든 **첫 줄**만,
    --    긴급이면 머리 「•」 뒤에 🔴 붙이기, 긴급이 아니면 첫 🔴(와 뒤 공백) 빼기. 실패해도 ①②는 남는다(대시보드도 실패를 무시한다).
    begin
      v_tag := '[ID:' || n.id::text || ']';
      select b.content into v_content from public.daily_briefings b where b.briefing_date = v_today for update;
      if found and v_content is not null and strpos(v_content, v_tag) > 0 then
        v_lines := string_to_array(v_content, E'\n');
        for i in 1 .. coalesce(array_length(v_lines, 1), 0) loop
          if strpos(v_lines[i], v_tag) > 0 then
            if p_to = '긴급' and strpos(v_lines[i], '🔴') = 0 then
              v_lines[i] := regexp_replace(v_lines[i], '^(\s*•\s*)', '\1🔴 ');
              v_changed := true;
            elsif p_to <> '긴급' and strpos(v_lines[i], '🔴') > 0 then
              v_lines[i] := regexp_replace(v_lines[i], '🔴\s*', '');
              v_changed := true;
            end if;
            exit;
          end if;
        end loop;
        if v_changed then
          update public.daily_briefings set content = array_to_string(v_lines, E'\n') where briefing_date = v_today;
          v_brief := 'changed';
        end if;
      end if;
    exception when others then
      v_brief := 'error';
    end;
  end if;

  -- ④ 답 문구용(읽기만): 발송 보류 분(올림 답의 「10~20분」 / 내림 답의 「발송 전」 판정). 보류 설정 읽기는 send-subscriber-briefing과 같다.
  begin
    select c.value::jsonb into v_cfg from public.app_config c where c.key = 'subscriber_hold';
    if v_cfg is not null and coalesce((v_cfg ->> 'minutes')::numeric, 0) > 0
       and (v_cfg ->> 'until') is not null and (v_cfg ->> 'until')::timestamptz > now() then
      v_hold := (v_cfg ->> 'minutes')::numeric;
    end if;
  exception when others then
    v_hold := 0;
  end;

  if p_to = '긴급' then
    return jsonb_build_object(
      'ok', true, 'did', 'up', 'id', n.id, 'title', n.title,
      'before', n.urgency, 'after', p_to, 'fb_only', v_fb_only,
      'feedback', v_fb, 'briefing', v_brief, 'lowered_by', n.urgency_lowered_by, 'hold_min', v_hold);
  end if;

  -- 내림: 이 기사의 재확인 대상 큐 행(공통 urgent · 단위 news 긴급)이 전부 보류 분 안이면 「발송 전」(before_send),
  --       큐 행이 하나도 없으면 not_queued, 그 밖은 maybe_sent(단계 1 그대로).
  if n.url is not null then
    select count(*) filter (where q.created_at > now() - make_interval(secs => v_hold * 60)),
           count(*) filter (where q.created_at <= now() - make_interval(secs => v_hold * 60))
      into v_young, v_old
      from public.subscriber_queue q
     where q.news_url = n.url
       and (q.topic = 'urgent' or (q.topic = 'news' and q.level = '긴급'))
       and q.created_at >= n.created_at - interval '1 hour';
  end if;
  v_subs := case when v_young + v_old = 0 then 'not_queued'
                 when v_hold > 0 and v_old = 0 then 'before_send'
                 else 'maybe_sent' end;

  return jsonb_build_object(
    'ok', true, 'did', 'down', 'id', n.id, 'title', n.title,
    'before', n.urgency, 'after', p_to,
    'feedback', v_fb, 'briefing', v_brief,
    'restored', n.urgency_check_restored_at is not null,
    'subscribers', v_subs, 'hold_min', v_hold);
end
$fn$;

comment on function public.operator_set_urgency(uuid, text) is
  '운영자 봇 버튼(operator-webhook 「확정」 콜백)만 부른다 — 대시보드 setNewsImportance와 같은 세 쓰기(공통 importance_feedback · news_feed.urgency/importance · 당일 브리핑 🔴)를 한 트랜잭션으로. 내림(지금 긴급 ∧ 7일 안 ∧ origin null) · 올림(mirror 표지 impact/check ∧ v2 ∧ impact면 옛 기준 기록이 null 또는 긴급 ∧ 도장 없음 ∧ 70시간 안 — 2026-12-13 단계 2). service_role만 실행.';

revoke all on function public.operator_set_urgency(uuid, text) from public, anon, authenticated;
grant execute on function public.operator_set_urgency(uuid, text) to service_role;;
