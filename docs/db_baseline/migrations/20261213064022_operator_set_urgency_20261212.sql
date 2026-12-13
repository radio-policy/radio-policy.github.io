-- 20261213064022 operator_set_urgency_20261212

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
begin
  if p_to is null or p_to not in ('보통', '긴급') then
    return jsonb_build_object('ok', false, 'reason', 'bad_target', 'to', p_to);
  end if;
  if p_to = '긴급' then
    -- 단계 1: 올림 없음 — 행을 읽지도 잠그지도 않는다(단계 2에서 이 갈래를 채운다)
    return jsonb_build_object('ok', false, 'reason', 'not_ready', 'to', p_to);
  end if;

  -- 행 잠금 — 같은 기사의 두 번째 호출은 첫 호출이 끝날 때까지 기다렸다가 바뀐 값으로 조건을 본다(두 번 쓰기 없음)
  select f.id, f.title, f.url, f.summary, f.urgency, f.origin, f.created_at, f.urgency_check_restored_at
    into n
    from public.news_feed f
   where f.id = p_news_id
   for update;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'not_found', 'id', p_news_id);
  end if;
  if n.origin is not null then                       -- 버튼은 수집 기사(origin null)의 알림에만 붙는다
    return jsonb_build_object('ok', false, 'reason', 'origin', 'id', n.id, 'title', n.title, 'origin', n.origin);
  end if;
  if n.urgency is distinct from '긴급' then           -- 내림 조건 ①: 지금 긴급
    return jsonb_build_object('ok', false, 'reason', 'not_urgent', 'id', n.id, 'title', n.title, 'now', n.urgency);
  end if;
  if n.created_at is null or n.created_at < now() - interval '7 days' then   -- 내림 조건 ②: 수집 7일 안
    return jsonb_build_object('ok', false, 'reason', 'too_old', 'id', n.id, 'title', n.title, 'created_at', n.created_at);
  end if;

  -- ① 학습 기록(공통 행) — app.js setNewsImportance와 같은 칸. ai_importance = 고치기 직전 공통값(지금 긴급 —
  --    재보도 내림 'repeat' 행은 저장 보통이라 위 조건에서 이미 거절되므로 preLowerLevel을 따로 부를 일이 없다)
  v_fb := case when exists (select 1 from public.importance_feedback x where x.news_id = n.id and x.team_id is null)
               then 'update' else 'insert' end;
  insert into public.importance_feedback (news_id, title, summary, ai_importance, user_importance, updated_at)
  values (n.id, coalesce(n.title, ''), left(coalesce(n.summary, ''), 300), n.urgency, p_to, now())
  on conflict on constraint importance_feedback_news_team_key do update
     set title = excluded.title,
         summary = excluded.summary,
         user_importance = excluded.user_importance,
         updated_at = excluded.updated_at;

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

  -- ④ 답 문구용(읽기만): 발송 보류가 켜져 있고 이 기사의 재확인 대상 큐 행(공통 urgent · 단위 news 긴급)이 전부 보류 분 안이면
  --    「발송 전」(before_send), 큐 행이 하나도 없으면 not_queued, 그 밖은 maybe_sent.
  --    보류 설정 읽기는 send-subscriber-briefing과 같다 — minutes > 0 ∧ until > 지금일 때만 켬, 못 읽으면 꺼짐으로.
  begin
    select c.value::jsonb into v_cfg from public.app_config c where c.key = 'subscriber_hold';
    if v_cfg is not null and coalesce((v_cfg ->> 'minutes')::numeric, 0) > 0
       and (v_cfg ->> 'until') is not null and (v_cfg ->> 'until')::timestamptz > now() then
      v_hold := (v_cfg ->> 'minutes')::numeric;
    end if;
  exception when others then
    v_hold := 0;
  end;
  if n.url is not null then
    select count(*) filter (where q.created_at > now() - make_interval(secs => v_hold * 60)),
           count(*) filter (where q.created_at <= now() - make_interval(secs => v_hold * 60))
      into v_young, v_old
      from public.subscriber_queue q
     where q.news_url = n.url
       and (q.topic = 'urgent' or (q.topic = 'news' and q.level = '긴급'))
       and q.created_at >= n.created_at - interval '1 hour';   -- 기사 저장 뒤의 큐 행만(7일 안 — created_at 색인으로 좁힌다)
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
  '운영자 봇 버튼(operator-webhook 「확정」 콜백)만 부른다 — 대시보드 setNewsImportance와 같은 세 쓰기(공통 importance_feedback · news_feed.urgency/importance · 당일 브리핑 🔴)를 한 트랜잭션으로. 단계 1(2026-12-12): 내림만(지금 긴급 ∧ 7일 안 ∧ origin null), 올림은 not_ready. service_role만 실행.';

revoke all on function public.operator_set_urgency(uuid, text) from public, anon, authenticated;
grant execute on function public.operator_set_urgency(uuid, text) to service_role;;
