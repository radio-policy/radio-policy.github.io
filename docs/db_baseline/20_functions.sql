-- functions — tools_db_baseline.py가 실DB에서 생성(손으로 고치지 말 것), 비밀 마스킹됨

set check_function_bodies = off;
select '[1,0]'::vector <=> '[0,1]'::vector;   -- vector 라이브러리 선로드
select extensions.word_similarity('a', 'a');   -- pg_trgm 라이브러리 선로드

CREATE OR REPLACE FUNCTION public.admin_delete_chat_log(p_id uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
DECLARE n integer;
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'AUTH_FAILED';
  END IF;
  DELETE FROM chat_logs WHERE id = p_id;
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END;
$function$
;

CREATE OR REPLACE FUNCTION public.admin_delete_chat_log_v2(p_id uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare n integer;
begin
  if not public.is_admin() then raise exception 'AUTH_FAILED'; end if;
  delete from public.chat_logs where id = p_id;
  get diagnostics n = row_count;
  return n;
end $function$
;

CREATE OR REPLACE FUNCTION public.admin_delete_custom_file(p_doc_name text)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
DECLARE n integer;
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'AUTH_FAILED';
  END IF;
  -- 카테고리 조건 필수 — 다른 카테고리의 동명 문서를 지우지 않기 위함
  DELETE FROM document_chunks
   WHERE doc_category = '추가지식' AND doc_name = p_doc_name;
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END;
$function$
;

CREATE OR REPLACE FUNCTION public.admin_delete_kb_document(p_doc_name text)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
DECLARE n integer;
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'AUTH_FAILED';
  END IF;
  DELETE FROM document_chunks WHERE doc_name = p_doc_name;
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END;
$function$
;

CREATE OR REPLACE FUNCTION public.admin_get_chat_log(p_id uuid)
 RETURNS TABLE(question text, answer text, category text, sources text, created_at timestamp with time zone)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
begin
  IF NOT public.is_admin() THEN
    raise exception 'AUTH_FAILED';
  end if;
  return query select c.question, c.answer, c.category, c.sources, c.created_at
               from chat_logs c where c.id = p_id;
end $function$
;

CREATE OR REPLACE FUNCTION public.admin_insert_kb_chunks(p_doc_id bigint, p_contents text[], p_embeddings text[])
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
DECLARE n integer; i integer;
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'AUTH_FAILED';
  END IF;
  IF array_length(p_contents, 1) IS DISTINCT FROM array_length(p_embeddings, 1) THEN
    RAISE EXCEPTION 'LENGTH_MISMATCH';
  END IF;
  n := coalesce(array_length(p_contents, 1), 0);
  FOR i IN 1..n LOOP
    INSERT INTO kb_chunks (doc_id, chunk_idx, content, embedding)
    VALUES (p_doc_id, i - 1, p_contents[i], p_embeddings[i]::vector);
  END LOOP;
  RETURN n;
END;
$function$
;

CREATE OR REPLACE FUNCTION public.admin_list_answer_feedback()
 RETURNS TABLE(fb_id bigint, channel text, rating smallint, reason text, fb_chat_id bigint, fb_created_at timestamp with time zone, fb_updated_at timestamp with time zone, log_id uuid, question text, answer text, category text, sources text, chunk_ids jsonb)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
begin
  IF NOT public.is_admin() THEN
    raise exception 'AUTH_FAILED';
  end if;
  return query select f.id, f.channel, f.rating, f.reason, f.chat_id, f.created_at, f.updated_at,
                      c.id, c.question, c.answer, c.category, c.sources, c.chunk_ids
               from answer_feedback f left join chat_logs c on c.id = f.log_id
               order by f.created_at desc limit 500;
end $function$
;

CREATE OR REPLACE FUNCTION public.admin_list_chat_logs(p_limit integer DEFAULT 100)
 RETURNS TABLE(id uuid, question text, category text, created_at timestamp with time zone)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
begin
  IF NOT public.is_admin() THEN
    raise exception 'AUTH_FAILED';
  end if;
  return query select c.id, c.question, c.category, c.created_at
               from chat_logs c
               where c.category is distinct from '텔레그램-조문조회'
               order by c.created_at desc
               limit least(greatest(p_limit, 1), 200);
end $function$
;

CREATE OR REPLACE FUNCTION public.admin_list_subscribers()
 RETURNS TABLE(chat_id bigint, first_name text, username text, active boolean, topic_urgent boolean, news_level text, team_id smallint, division text, created_at timestamp with time zone, dashboard_user_id uuid)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if not public.is_admin() then raise exception 'AUTH_FAILED'; end if;
  return query
    select s.chat_id, s.first_name, s.username, s.active, s.topic_urgent, s.news_level, s.team_id, s.division, s.created_at,
           s.dashboard_user_id
      from public.telegram_subscribers s
     order by s.created_at, s.chat_id;
end $function$
;

CREATE OR REPLACE FUNCTION public.admin_set_kb_approval(p_doc_name text, p_approved boolean)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
DECLARE n integer;
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'AUTH_FAILED';
  END IF;
  UPDATE document_chunks SET is_approved = p_approved WHERE doc_name = p_doc_name;
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END;
$function$
;

CREATE OR REPLACE FUNCTION public.admin_set_subscriber_account(p_chat_id bigint, p_user_id uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare n integer;
begin
  if not public.is_admin() then raise exception 'AUTH_FAILED'; end if;
  if not exists (select 1 from public.telegram_subscribers s where s.chat_id = p_chat_id) then
    raise exception 'NOT_FOUND';
  end if;
  if p_user_id is not null then
    if not exists (select 1 from public.profiles p where p.user_id = p_user_id) then raise exception 'UNKNOWN_ACCOUNT'; end if;
    if exists (select 1 from public.telegram_subscribers s where s.dashboard_user_id = p_user_id and s.chat_id <> p_chat_id) then
      raise exception 'ALREADY_LINKED';
    end if;
  end if;
  update public.telegram_subscribers s
     set dashboard_user_id = p_user_id, updated_at = now()
   where s.chat_id = p_chat_id
     and s.dashboard_user_id is distinct from p_user_id;
  get diagnostics n = row_count;
  return n;
end $function$
;

CREATE OR REPLACE FUNCTION public.admin_set_subscriber_team(p_chat_id bigint, p_team_id smallint, p_division text)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare n integer;
begin
  if not public.is_admin() then raise exception 'AUTH_FAILED'; end if;
  if p_team_id is not null and p_division is not null then raise exception 'TEAM_OR_DIVISION'; end if;
  if p_division is not null and not exists (select 1 from public.teams t where t.division = p_division) then
    raise exception 'UNKNOWN_DIVISION';
  end if;
  if not exists (select 1 from public.telegram_subscribers s where s.chat_id = p_chat_id) then
    raise exception 'NOT_FOUND';
  end if;
  update public.telegram_subscribers s
     set team_id = p_team_id, division = p_division,
         last_urgent_sent_at = least(now(), coalesce(s.last_urgent_sent_at, now()) + interval '5 minutes'),
         last_normal_sent_at = least(now(), coalesce(s.last_normal_sent_at, now()) + interval '5 minutes'),
         updated_at = now()
   where s.chat_id = p_chat_id
     and (s.team_id is distinct from p_team_id or s.division is distinct from p_division);
  get diagnostics n = row_count;
  return n;
end $function$
;

CREATE OR REPLACE FUNCTION public.admin_update_chunk_embeddings(p_ids bigint[], p_embeddings text[])
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
DECLARE n integer := 0; i integer;
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'AUTH_FAILED';
  END IF;
  IF array_length(p_ids, 1) IS DISTINCT FROM array_length(p_embeddings, 1) THEN
    RAISE EXCEPTION 'LENGTH_MISMATCH';
  END IF;
  FOR i IN 1..coalesce(array_length(p_ids, 1), 0) LOOP
    UPDATE document_chunks SET embedding = p_embeddings[i]::vector WHERE id = p_ids[i];
    n := n + 1;
  END LOOP;
  RETURN n;
END;
$function$
;

CREATE OR REPLACE FUNCTION public.admin_upsert_kb_document(p_dedup_key text, p_title text, p_concept_type text, p_family text, p_law_type text, p_law_number text, p_enforcement_date text, p_competent_authority text, p_path text, p_description text, p_body_md text)
 RETURNS bigint
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
DECLARE new_id bigint;
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'AUTH_FAILED';
  END IF;
  IF p_path IS NULL OR p_title IS NULL OR p_body_md IS NULL THEN
    RAISE EXCEPTION 'MISSING_FIELDS';
  END IF;
  -- 동일 path 재적재는 덮어쓰기(idempotent) — cascade로 kb_chunks도 정리
  DELETE FROM kb_documents WHERE path = p_path;
  -- add_law.py의 on_readd_rule과 동일: 같은 dedup_key의 기존 current(다른 법령번호)는 superseded 처리
  IF p_dedup_key IS NOT NULL AND p_dedup_key <> '' THEN
    UPDATE kb_documents
       SET status = 'superseded', superseded_by = p_law_number
     WHERE dedup_key = p_dedup_key AND status = 'current'
       AND law_number IS DISTINCT FROM p_law_number;
  END IF;
  INSERT INTO kb_documents
    (dedup_key, title, concept_type, family, law_type, law_number, enforcement_date,
     competent_authority, status, path, description, body_md)
  VALUES
    (nullif(p_dedup_key,''), p_title, nullif(p_concept_type,''), nullif(p_family,''),
     nullif(p_law_type,''), nullif(p_law_number,''), nullif(p_enforcement_date,''),
     nullif(p_competent_authority,''), 'current', p_path, nullif(p_description,''), p_body_md)
  RETURNING id INTO new_id;
  RETURN new_id;
END;
$function$
;

CREATE OR REPLACE FUNCTION public.annex_chunks_semantic(query_embedding vector, p_doc_name text, p_article_prefix text)
 RETURNS TABLE(id bigint, chunk_index integer, article_no text, content text, similarity double precision)
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select c.id, c.chunk_index, c.article_no, c.content,
         case when c.embedding is null or query_embedding is null then null
              else (1 - (c.embedding operator(public.<=>) query_embedding))::double precision end as similarity
  from public.document_chunks c
  where c.doc_name = p_doc_name
    and c.status = 'current'
    and starts_with(c.article_no, p_article_prefix)
  order by c.chunk_index;
$function$
;

CREATE OR REPLACE FUNCTION public.batch_update_embeddings(p_ids bigint[], p_embeddings text[])
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  i int;
BEGIN
  FOR i IN 1..array_length(p_ids, 1) LOOP
    UPDATE public.document_chunks
    SET embedding = p_embeddings[i]::public.vector(1024)
    WHERE id = p_ids[i];
  END LOOP;
END;
$function$
;

CREATE OR REPLACE FUNCTION public.biz_hours_between(p_from timestamp with time zone, p_to timestamp with time zone DEFAULT now())
 RETURNS numeric
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  select coalesce(sum(greatest(0, extract(epoch from (least(p_to, d.e) - greatest(p_from, d.s))))), 0)::numeric / 3600.0
  from (
    select ((g::date + time '09:30') at time zone 'Asia/Seoul') as s,
           ((g::date + time '18:00') at time zone 'Asia/Seoul') as e,
           g::date as day
    from generate_series((p_from at time zone 'Asia/Seoul')::date::timestamp,
                         (p_to   at time zone 'Asia/Seoul')::date::timestamp,
                         interval '1 day') g
  ) d
  where extract(isodow from d.day) < 6
$function$
;

CREATE OR REPLACE FUNCTION public.charge_ai_usage(p_user uuid, p_kind text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_day   date := (now() at time zone 'Asia/Seoul')::date;   -- KST 일자 = 리셋 기준
  v_hour  timestamptz := date_trunc('hour', now());
  v_prof  public.profiles%rowtype;
  v_team  public.teams%rowtype;
  v_used  int;
  v_hour_used int := 0;
  v_team_used int := 0;
  v_team_limit int := null;
begin
  if p_kind not in ('advisory','general') then
    return jsonb_build_object('ok', false, 'reason', 'bad_kind');
  end if;

  -- fail-closed: 승인·활성 상태가 아니면 어떤 호출도 통과시키지 않는다
  select * into v_prof from public.profiles
    where user_id = p_user and approved and active;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'not_approved');
  end if;

  -- 같은 팀의 동시 요청을 직렬화(팀 합산 한도가 경쟁으로 넘어가는 것 방지)
  perform pg_advisory_xact_lock(hashtext('aiq-' || coalesce(v_prof.team_id, 0)::text));

  insert into public.advisory_usage as u (user_id, day, kind, count)
  values (p_user, v_day, p_kind, 1)
  on conflict (user_id, day, kind) do update set count = u.count + 1
  returning u.count into v_used;

  if p_kind = 'general' then
    -- 경량 호출은 한도 대상이 아니고 남용 방지 백스톱만.
    -- #152(2026-09-10): 300→100/일 + 시간당 60. 관측된 정상 최대가 30/일이라 3배 여유.
    -- KB 대량 등록 등 정당한 대량 작업은 관리자 profile.unlimited로 우회한다(지침 참조).
    insert into public.ai_usage_hour as h (user_id, hour, count)
    values (p_user, v_hour, 1)
    on conflict (user_id, hour) do update set count = h.count + 1
    returning h.count into v_hour_used;

    if (v_used > 100 or v_hour_used > 60) and not v_prof.unlimited then
      update public.advisory_usage set count = count - 1
        where user_id = p_user and day = v_day and kind = p_kind;
      update public.ai_usage_hour set count = count - 1
        where user_id = p_user and hour = v_hour;
      return jsonb_build_object('ok', false,
        'reason', case when v_hour_used > 60 then 'hourly_backstop' else 'general_backstop' end,
        'used', v_used, 'hour_used', v_hour_used);
    end if;
    return jsonb_build_object('ok', true);
  end if;

  -- 개인 한도
  if not v_prof.unlimited and v_used > v_prof.daily_limit then
    update public.advisory_usage set count = count - 1
      where user_id = p_user and day = v_day and kind = p_kind;
    return jsonb_build_object('ok', false, 'reason', 'member_limit',
      'used', v_prof.daily_limit, 'limit', v_prof.daily_limit);
  end if;

  -- 팀 합산 한도 (개인 잔여가 있어도 팀이 소진되면 차단)
  if v_prof.team_id is not null then
    select * into v_team from public.teams where id = v_prof.team_id;
    if found and not v_team.unlimited then
      v_team_limit := v_team.daily_limit;
      select coalesce(sum(u.count), 0) into v_team_used
        from public.advisory_usage u
        join public.profiles p on p.user_id = u.user_id
       where p.team_id = v_prof.team_id and u.day = v_day and u.kind = 'advisory';
      if v_team_used > v_team.daily_limit then
        update public.advisory_usage set count = count - 1
          where user_id = p_user and day = v_day and kind = p_kind;
        return jsonb_build_object('ok', false, 'reason', 'team_limit',
          'team_used', v_team.daily_limit, 'team_limit', v_team.daily_limit,
          'team_name', v_team.name);
      end if;
    end if;
  end if;

  return jsonb_build_object('ok', true, 'used', v_used, 'limit', v_prof.daily_limit,
    'team_used', v_team_used, 'team_limit', v_team_limit, 'unlimited', v_prof.unlimited);
end $function$
;

CREATE OR REPLACE FUNCTION public.chat_logs_month_count()
 RETURNS integer
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
  select count(*)::int from chat_logs
  where created_at >= date_trunc('month', now() at time zone 'Asia/Seoul');
$function$
;

CREATE OR REPLACE FUNCTION public.check_ai_usage_burst()
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_day date := (now() at time zone 'Asia/Seoul')::date;
  v_general int; v_advisory int; v_prev text; tok text; msg text;
begin
  select coalesce(sum(count) filter (where kind='general'),0),
         coalesce(sum(count) filter (where kind='advisory'),0)
    into v_general, v_advisory
    from public.advisory_usage where day = v_day;
  if v_general <= 100 then return; end if;
  select note into v_prev from public.system_health where key = 'ai_burst_alert';
  if v_prev = v_day::text then return; end if;           -- 하루 1회
  select decrypted_secret into tok from vault.decrypted_secrets where name = 'telegram_bot_token';
  if tok is null then return; end if;
  msg := '⚠️ [AI 호출 폭주] 오늘 대시보드 일반(Haiku) 호출 ' || v_general || '회 (평소 5~30), 자문 ' || v_advisory ||
         '회. 화면 자동 호출 버그나 대량 등록이 의심됩니다 — 운영 상태 탭 확인. 대량 작업은 세션에서(비용 0).';
  perform net.http_post(
    url     := 'https://api.telegram.org/bot' || tok || '/sendMessage',
    body    := jsonb_build_object('chat_id', '<OPERATOR_CHAT_ID>', 'text', msg),
    headers := '{"Content-Type":"application/json"}'::jsonb);
  insert into public.system_health (key, updated_at, note) values ('ai_burst_alert', now(), v_day::text)
    on conflict (key) do update set updated_at = now(), note = v_day::text;
end $function$
;

CREATE OR REPLACE FUNCTION public.check_briefing_health()
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  today_kst date;
  b         record;
  msg       text;
  tok       text;
BEGIN
  today_kst := (NOW() AT TIME ZONE 'Asia/Seoul')::date;

  SELECT length(content) AS len,
         (content LIKE '%[저장 결과]%') AS has_tail
    INTO b
    FROM public.daily_briefings
   WHERE briefing_date = today_kst;

  IF b IS NULL THEN
    msg := '⚠️ [헬스체크] ' || today_kst::text || ' 모닝 브리핑이 10:00 KST까지 생성되지 않았습니다. GitHub Actions 확인 필요.';
  ELSIF b.len < 1500 THEN
    msg := '⚠️ [헬스체크] ' || today_kst::text || ' 브리핑이 너무 짧습니다(' || b.len || '자). 생성 실패나 간이 브리핑일 수 있습니다.';
  ELSIF NOT b.has_tail THEN
    msg := '⚠️ [헬스체크] ' || today_kst::text || ' 브리핑에 [저장 결과] 꼬리표가 없습니다 — 길이 제한에서 잘렸을 가능성이 큽니다(' || b.len || '자).';
  ELSE
    RETURN;
  END IF;

  SELECT decrypted_secret INTO tok FROM vault.decrypted_secrets WHERE name = 'telegram_bot_token';
  IF tok IS NULL THEN RETURN; END IF;

  PERFORM net.http_post(
    url     := 'https://api.telegram.org/bot' || tok || '/sendMessage',
    body    := jsonb_build_object('chat_id', '<OPERATOR_CHAT_ID>', 'text', msg),
    headers := '{"Content-Type": "application/json"}'::jsonb
  );
END;
$function$
;

CREATE OR REPLACE FUNCTION public.check_news_health()
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  last_news    timestamptz;
  last_crawl   timestamptz;
  hours_stale  numeric;
  crawl_stale  numeric;
  crawler_ok   boolean;
  tok          text;
  msg          text;
BEGIN
  -- 이슈맵 보강 기사(origin='issuemap', 옛 기사를 지금 넣음)는 '마지막 입력'에서 뺀다 — 크롤러 고장을 가리지 않게(#236)
  SELECT max(created_at) INTO last_news FROM public.news_feed WHERE origin IS NULL;
  hours_stale := EXTRACT(EPOCH FROM (now() - coalesce(last_news, 'epoch')))/3600;

  -- 크롤러 heartbeat: 최근 3시간 내 실행 기록이 있으면 '크롤러 정상'으로 간주
  SELECT updated_at INTO last_crawl FROM public.system_health WHERE key = 'last_crawl_run';
  crawl_stale := EXTRACT(EPOCH FROM (now() - coalesce(last_crawl, 'epoch')))/3600;
  crawler_ok  := (last_crawl IS NOT NULL AND crawl_stale < 3);

  -- 뉴스가 14h+ 멈췄을 때:
  --  · 크롤러도 안 돎 → 진짜 고장 → 경고
  --  · 크롤러는 도는데 새 뉴스만 없음 → 30h 전까지 침묵(주말 오경보 방지), 30h+면 조용한 실패 의심 → 경고
  IF last_news IS NULL
     OR (hours_stale >= 14 AND NOT crawler_ok)
     OR (hours_stale >= 30) THEN

    SELECT decrypted_secret INTO tok FROM vault.decrypted_secrets WHERE name = 'telegram_bot_token';
    IF tok IS NULL THEN RETURN; END IF;

    msg := '⚠️ [헬스체크] 뉴스 수집이 ' || round(hours_stale, 1) ||
           '시간째 멈춰 있습니다 (마지막 입력: ' ||
           coalesce(to_char(last_news AT TIME ZONE 'Asia/Seoul', 'MM-DD HH24:MI') || ' KST', '없음') || '). ' ||
           CASE WHEN crawler_ok
                THEN '크롤러는 정상 실행 중이나 새 기사가 없습니다 — NAVER 키·필터 점검 권장.'
                ELSE '크롤러도 미실행 — 크롤러/Supabase 트리거(crawl-trigger-hourly)·GitHub Actions 확인 필요.'
           END;

    PERFORM net.http_post(
      url     := 'https://api.telegram.org/bot' || tok || '/sendMessage',
      body    := jsonb_build_object('chat_id', '<OPERATOR_CHAT_ID>', 'text', msg),
      headers := '{"Content-Type":"application/json"}'::jsonb
    );
  END IF;
END;$function$
;

CREATE OR REPLACE FUNCTION public.dispatch_github_workflow(p_workflow text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
  PERFORM net.http_post(
    url := 'https://api.github.com/repos/radio-policy/radio-policy.github.io/actions/workflows/'||p_workflow||'/dispatches',
    body := jsonb_build_object('ref','main'),
    headers := jsonb_build_object(
      'Authorization','Bearer '||(SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name='github_pat'),
      'Accept','application/vnd.github+json',
      'User-Agent','supabase-pg-cron-radiopolicy',
      'X-GitHub-Api-Version','2022-11-28'
    )
  );
END;$function$
;

CREATE OR REPLACE FUNCTION public.doc_sections(p_doc text, p_ymd text)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  with f as (
    select string_agg(c.content, '' order by c.chunk_index) as t
    from document_chunks c
    where c.doc_name = p_doc
  )
  select coalesce(jsonb_agg(t.sec order by t.ord), '[]'::jsonb)
  from f cross join lateral regexp_split_to_table(f.t, '\n(?=## \d{6})') with ordinality as t(sec, ord)
  where p_ymd ~ '^\d{6}$'
    and left(t.sec, 9) = '## ' || p_ymd
$function$
;

CREATE OR REPLACE FUNCTION public.fetch_pending_articles(p_pairs jsonb, p_limit integer DEFAULT 16)
 RETURNS TABLE(law_name text, enf_date text, law_no text, pending_doc text, current_doc text, article_no text, content text)
 LANGUAGE sql
 STABLE
AS $function$
  WITH want AS (
    SELECT DISTINCT e->>'doc' AS doc, e->>'key' AS akey
    FROM jsonb_array_elements(p_pairs) e
    WHERE coalesce(e->>'doc','') <> '' AND coalesce(e->>'key','') <> ''
  ), art AS (
    SELECT p.law_name, p.enf_date, p.law_no, p.doc_name AS pending_doc,
           p.watch_doc_name AS current_doc, c.article_no, w.akey,
           string_agg(c.content, E'\n' ORDER BY c.chunk_index) AS content
    FROM want w
    JOIN law_pending p
      ON p.watch_doc_name = w.doc AND p.sync_state IN ('detected', 'loaded')
    JOIN document_chunks c
      ON c.doc_name = p.doc_name AND c.status = 'pending'
     AND public.norm_article_key(c.article_no) = w.akey
    GROUP BY 1,2,3,4,5,6,7
  ), dedup AS (
    SELECT art.*,
           lag(regexp_replace(content, '\s+', '', 'g'))
             OVER (PARTITION BY current_doc, akey ORDER BY enf_date, article_no) AS prev_norm
    FROM art
  )
  SELECT law_name, enf_date, law_no, pending_doc, current_doc, article_no, content
  FROM dedup
  WHERE content !~ '^제[0-9]+조(의[0-9]+)?\s*삭제'
    AND (prev_norm IS NULL OR prev_norm <> regexp_replace(content, '\s+', '', 'g'))
  ORDER BY enf_date, article_no
  LIMIT p_limit;
$function$
;

CREATE OR REPLACE FUNCTION public.get_my_quota()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_day date := (now() at time zone 'Asia/Seoul')::date;
  v_prof public.profiles%rowtype;
  v_team public.teams%rowtype;
  v_used int := 0; v_team_used int := 0;
begin
  select * into v_prof from public.profiles where user_id = auth.uid();
  if not found then return jsonb_build_object('ok', false, 'reason', 'no_profile'); end if;

  select coalesce(count, 0) into v_used from public.advisory_usage
   where user_id = auth.uid() and day = v_day and kind = 'advisory';

  if v_prof.team_id is not null then
    select * into v_team from public.teams where id = v_prof.team_id;
    select coalesce(sum(u.count), 0) into v_team_used
      from public.advisory_usage u join public.profiles p on p.user_id = u.user_id
     where p.team_id = v_prof.team_id and u.day = v_day and u.kind = 'advisory';
  end if;

  return jsonb_build_object(
    'ok', true, 'approved', v_prof.approved, 'active', v_prof.active, 'role', v_prof.role,
    'unlimited', v_prof.unlimited,
    'used', coalesce(v_used, 0), 'limit', v_prof.daily_limit,
    'team_name', v_team.name, 'team_used', coalesce(v_team_used, 0),
    'team_limit', v_team.daily_limit, 'team_unlimited', coalesce(v_team.unlimited, false));
end $function$
;

CREATE OR REPLACE FUNCTION public.gh_api_get(p_path text)
 RETURNS bigint
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare rid bigint;
begin
  select net.http_get(
    url := 'https://api.github.com' || p_path,
    headers := jsonb_build_object(
      'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'github_pat'),
      'Accept', 'application/vnd.github+json',
      'User-Agent', 'supabase-pg-cron-radiopolicy',
      'X-GitHub-Api-Version', '2022-11-28')
  ) into rid;
  return rid;
end;$function$
;

CREATE OR REPLACE FUNCTION public.grading_answer_open(p_set bigint)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select exists (select 1 from public.team_grading_sets s
                  where s.id = p_set and public.is_approved_user() and s.team_id = public.my_team()
                    and (s.status = 'open'
                         or (s.status = 'scored' and public.team_grader_uid(s.team_id) = auth.uid())))
$function$
;

CREATE OR REPLACE FUNCTION public.grading_branch(p_ans text, p_team text, p_common text, p_kind text, p_sentence boolean, p_source text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  -- 틀린 갈래(설계 §4-4, AI 0). ok_common = 정답 = 팀 = 공통 / ok = 정답 = 팀(공통과 다름)
  select case
    when p_ans is null or p_team is null then null
    when p_ans = p_team then case when p_ans = p_common then 'ok_common' else 'ok' end
    when p_common = '긴급' and p_team <> '긴급' and p_ans = '긴급' then 'common_urgent_lowered'
    when p_source = 'human' then 'human'
    when public.grading_level_rank(p_ans) > public.grading_level_rank(p_team) then
      case when p_kind = 'word_hit_false' then 'miss_sentence'
           when p_kind in ('rule_changed','rule_same') then 'rule_level'
           else 'miss_word' end
    else
      case when p_kind in ('rule_changed','rule_same') then
             case when p_sentence then 'wide_sentence' else 'wide_word' end
           else 'common_high' end
  end
$function$
;

CREATE OR REPLACE FUNCTION public.grading_level_rank(p text)
 RETURNS integer
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select case p when '긴급' then 2 when '보통' then 1 when '참고' then 0 end
$function$
;

CREATE OR REPLACE FUNCTION public.grading_set_team(p_set bigint)
 RETURNS smallint
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select team_id from public.team_grading_sets where id = p_set
$function$
;

CREATE OR REPLACE FUNCTION public.grading_team_visible(p_team smallint)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  -- 읽기 범위 = 관리자 · 그 팀 승인 계정 · 그 실의 실장(팀 없음·실 지정, 읽기만) — team_urgency_sel과 같은 꼴.
  -- coalesce: my_team()·my_division()이 NULL이면 식 전체가 NULL이 되어 PL/pgSQL `if not …`이 건너뛴다(채점화면 §5-1)
  select coalesce(
      public.is_admin()
      or (public.is_approved_user() and p_team = public.my_team())
      or (public.is_approved_user() and public.my_division() is not null
          and exists (select 1 from public.teams t where t.id = p_team and t.division = public.my_division())),
    false)
$function$
;

CREATE OR REPLACE FUNCTION public.grading_trial_item_ok(p_trial bigint, p_news uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  -- 쓰기 가능 = 우리 팀 승인 계정 · 그 시험이 trial이고 세트가 열림/채점 중 · 기사가 그 세트에 있음
  select exists (select 1 from public.team_grading_trials t
                   join public.team_grading_sets s on s.id = t.set_id
                   join public.team_grading_items i on i.set_id = s.id and i.news_id = p_news
                  where t.id = p_trial and t.kind = 'trial' and s.status in ('open','scored')
                    and public.is_approved_user() and t.team_id = public.my_team())
$function$
;

CREATE OR REPLACE FUNCTION public.grading_trial_team(p_trial bigint)
 RETURNS smallint
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select team_id from public.team_grading_trials where id = p_trial
$function$
;

CREATE OR REPLACE FUNCTION public.handle_new_user()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_name text := coalesce(new.raw_user_meta_data->>'name', '');
  v_req  text := new.raw_user_meta_data->>'team_req';
  v_team smallint;
  v_team_name text;
  tok text;
begin
  -- 신청 팀은 사용자가 보낸 값이라 숫자·실재 팀만 받는다. 이상한 값은 버리고 가입은 막지 않는다.
  begin
    if v_req ~ '^[0-9]{1,4}$' then
      select t.id, t.name into v_team, v_team_name from public.teams t where t.id = v_req::int;
    end if;
  exception when others then
    v_team := null; v_team_name := null;
  end;

  insert into public.profiles (user_id, name, requested_team_id)
  values (new.id, v_name, v_team)
  on conflict (user_id) do nothing;

  begin
    select decrypted_secret into tok from vault.decrypted_secrets where name = 'telegram_bot_token';
    if tok is not null then
      perform net.http_post(
        url     := 'https://api.telegram.org/bot' || tok || '/sendMessage',
        body    := jsonb_build_object(
          'chat_id', '<OPERATOR_CHAT_ID>',
          'text', '🆕 대시보드 가입 신청' || E'\n'
               || '이름: ' || coalesce(nullif(v_name, ''), '(미입력)') || E'\n'
               || '이메일: ' || coalesce(new.email, '?') || E'\n'
               || '신청 팀: ' || coalesce(v_team_name, '(고르지 않음)') || E'\n'
               || '→ 대시보드 설정 > 계정 관리에서 팀 확인·역할 지정 후 승인'
        ),
        headers := '{"Content-Type":"application/json"}'::jsonb,
        timeout_milliseconds := 10000
      );
    end if;
  exception when others then
    raise warning '[가입 알림 실패(가입은 정상)] %', sqlerrm;
  end;

  return new;
end $function$
;

CREATE OR REPLACE FUNCTION public.insert_kb_chunks(p_doc_id bigint, p_contents text[], p_embeddings text[])
 RETURNS integer
 LANGUAGE plpgsql
AS $function$
declare i int; n int;
begin
  n := coalesce(array_length(p_contents,1),0);
  for i in 1..n loop
    insert into public.kb_chunks(doc_id, chunk_idx, content, embedding)
    values (p_doc_id, i-1, p_contents[i], p_embeddings[i]::vector);
  end loop;
  return n;
end; $function$
;

CREATE OR REPLACE FUNCTION public.is_admin()
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select exists (select 1 from profiles
                 where user_id = auth.uid() and role = 'admin' and approved and active) $function$
;

CREATE OR REPLACE FUNCTION public.is_approved_user()
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select exists (select 1 from profiles
                 where user_id = auth.uid() and approved and active)
$function$
;

CREATE OR REPLACE FUNCTION public.is_issue_editor()
 RETURNS boolean
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select exists (
    select 1 from public.profiles p
    where p.user_id = auth.uid()
      and p.approved and p.active
      and (p.role = 'admin' or p.can_edit_issues)
  );
$function$
;

CREATE OR REPLACE FUNCTION public.is_leader()
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select exists (select 1 from profiles
                 where user_id = auth.uid() and role = 'leader' and approved and active) $function$
;

CREATE OR REPLACE FUNCTION public.kb_doc_names(p_status text DEFAULT NULL::text, p_category text DEFAULT NULL::text)
 RETURNS TABLE(doc_name text, doc_category text)
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_catalog'
AS $function$
  select c.doc_name, min(c.doc_category) as doc_category
  from public.document_chunks c
  where (p_status is null or c.status = p_status)
    and (p_category is null or c.doc_category = p_category)
  group by c.doc_name
  order by c.doc_name;
$function$
;

CREATE OR REPLACE FUNCTION public.law_track_recent(p_days integer DEFAULT 180, p_limit integer DEFAULT 25)
 RETURNS TABLE(law_nm text, law_type text, ann_type text, public_dt text, enf_dt text, summary text)
 LANGUAGE sql
 STABLE
AS $function$
  with latest as (
    select distinct on (case when a.law_type = 'lsAnc' then 'lsAnc::' || coalesce(a.law_nm, '') else coalesce(a.law_nm, '') end)
           a.law_nm, a.law_type, a.ann_type, a.public_dt, a.enf_dt, a.summary
    from law_amendments a
    order by case when a.law_type = 'lsAnc' then 'lsAnc::' || coalesce(a.law_nm, '') else coalesce(a.law_nm, '') end,
             regexp_replace(coalesce(a.public_dt, ''), '\D', '', 'g') desc
  )
  select l.law_nm, l.law_type, l.ann_type, l.public_dt, l.enf_dt, l.summary
  from latest l
  where l.law_type = 'lsAnc'
     or regexp_replace(coalesce(l.enf_dt, ''), '\D', '', 'g') >= to_char(now() at time zone 'Asia/Seoul', 'YYYYMMDD')
     or regexp_replace(coalesce(l.public_dt, ''), '\D', '', 'g') >= to_char((now() at time zone 'Asia/Seoul') - make_interval(days => p_days), 'YYYYMMDD')
  order by regexp_replace(coalesce(l.public_dt, ''), '\D', '', 'g') desc
  limit p_limit;
$function$
;

CREATE OR REPLACE FUNCTION public.lawmap_snapshot()
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  select jsonb_build_object(
    'nodes', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'id', id, 'name', name, 'node_type', node_type,
        'description', description, 'doc_name', doc_name, 'source', source
      ) order by id), '[]'::jsonb)
      from law_graph_nodes
    ),
    'edges', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'id', id, 'source_id', source_id, 'target_id', target_id,
        'relation_type', relation_type, 'description', description,
        'source', source, 'weight', weight
      ) order by id), '[]'::jsonb)
      from law_graph_edges
    )
  );
$function$
;

CREATE OR REPLACE FUNCTION public.limit_anon_lawmap_request()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  n_hour int;
  n_open int;
begin
  if new.origin is distinct from 'request' or new.created_by is not null then
    return new;
  end if;
  select count(*) into n_hour from lawmap_proposals
   where origin = 'request' and created_by is null and created_at > now() - interval '1 hour';
  if n_hour >= 10 then
    raise exception '관계도 추가 요청이 한 시간에 너무 많이 들어왔습니다. 잠시 후 다시 시도해 주세요.';
  end if;
  select count(*) into n_open from lawmap_proposals
   where origin = 'request' and created_by is null and status = 'pending';
  if n_open >= 20 then
    raise exception '미처리 요청이 많습니다. 운영자 검토 후 다시 시도해 주세요.';
  end if;
  return new;
end $function$
;

CREATE OR REPLACE FUNCTION public.list_kb_documents()
 RETURNS TABLE(doc_category text, doc_name text, chunks bigint, embedded bigint, approved boolean, status text)
 LANGUAGE sql
 STABLE
AS $function$
  SELECT min(doc_category) AS doc_category, doc_name, count(*) AS chunks,
         count(*) FILTER (WHERE embedding IS NOT NULL) AS embedded,
         bool_and(is_approved) AS approved,
         min(status) AS status
  FROM document_chunks
  WHERE doc_category IS DISTINCT FROM '보도자료'
  GROUP BY doc_name
  ORDER BY doc_name;
$function$
;

CREATE OR REPLACE FUNCTION public.list_kb_guide_docs()
 RETURNS TABLE(id bigint, title text, path text, description text, concept_type text, competent_authority text, chunks bigint, has_table boolean)
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  select d.id, d.title, d.path, d.description,
         d.concept_type, d.competent_authority,
         coalesce(c.n, 0) as chunks,
         (d.body_md ~ '\n\s*\|.*\|') as has_table
  from kb_documents d
  left join (select doc_id, count(*) n from kb_chunks group by doc_id) c on c.doc_id = d.id
  where d.status = 'current'
  order by d.path;
$function$
;

CREATE OR REPLACE FUNCTION public.match_chunks_semantic(query_embedding vector, match_threshold double precision DEFAULT 0.5, match_count integer DEFAULT 8, only_current boolean DEFAULT true)
 RETURNS TABLE(id bigint, doc_name text, doc_category text, chunk_index integer, content text, notice_no text, article_no text, effective_date text, similarity double precision)
 LANGUAGE sql
 STABLE
 SET "hnsw.ef_search" TO '100'
 SET search_path TO ''
AS $function$
  SELECT
    id, doc_name, doc_category, chunk_index, content,
    notice_no, article_no, effective_date,
    (1 - (embedding OPERATOR(public.<=>) query_embedding))::float AS similarity
  FROM public.document_chunks
  WHERE embedding IS NOT NULL
    AND is_approved
    AND (NOT only_current OR status = 'current')
    AND (1 - (embedding OPERATOR(public.<=>) query_embedding)) > match_threshold
  ORDER BY embedding OPERATOR(public.<=>) query_embedding
  LIMIT match_count;
$function$
;

CREATE OR REPLACE FUNCTION public.match_chunks_semantic_exact(query_embedding vector, match_threshold double precision DEFAULT 0.5, match_count integer DEFAULT 8, only_current boolean DEFAULT true)
 RETURNS TABLE(id bigint, doc_name text, doc_category text, chunk_index integer, content text, notice_no text, article_no text, effective_date text, similarity double precision)
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select
    id, doc_name, doc_category, chunk_index, content,
    notice_no, article_no, effective_date,
    (1 - (embedding OPERATOR(public.<=>) query_embedding))::float as similarity
  from public.document_chunks
  where embedding is not null
    and is_approved
    and (not only_current or status = 'current')
    and (1 - (embedding OPERATOR(public.<=>) query_embedding)) > match_threshold
  order by (embedding OPERATOR(public.<=>) query_embedding) + 0.0
  limit match_count;
$function$
;

CREATE OR REPLACE FUNCTION public.match_chunks_semantic_in_doc(query_embedding vector, p_doc_name text, match_count integer DEFAULT 12)
 RETURNS TABLE(id bigint, doc_name text, chunk_index integer, content text, article_no text, similarity double precision)
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  select id, doc_name, chunk_index, content, article_no,
         (1 - (embedding <=> query_embedding))::float as similarity
  from document_chunks
  where doc_name = p_doc_name
    and embedding is not null
  order by embedding <=> query_embedding
  limit match_count;
$function$
;

CREATE OR REPLACE FUNCTION public.match_kb_chunks_semantic(query_embedding vector, match_threshold double precision DEFAULT 0.35, match_count integer DEFAULT 6, only_current boolean DEFAULT true)
 RETURNS TABLE(doc_id bigint, title text, law_type text, law_number text, enforcement_date text, status text, concept_type text, path text, chunk_idx integer, content text, similarity double precision)
 LANGUAGE sql
 STABLE
 SET "hnsw.ef_search" TO '100'
AS $function$
  select d.id, d.title, d.law_type, d.law_number, d.enforcement_date,
         d.status, d.concept_type, d.path, c.chunk_idx, c.content,
         (1 - (c.embedding <=> query_embedding))::float as similarity
  from public.kb_chunks c
  join public.kb_documents d on d.id = c.doc_id
  where c.embedding is not null
    and (not only_current or d.status = 'current')
    and (1 - (c.embedding <=> query_embedding)) > match_threshold
  order by c.embedding <=> query_embedding
  limit match_count;
$function$
;

CREATE OR REPLACE FUNCTION public.match_law_articles_semantic(query_embedding vector, match_threshold double precision DEFAULT 0.0, match_count integer DEFAULT 8, only_current boolean DEFAULT true)
 RETURNS TABLE(id bigint, doc_name text, doc_category text, chunk_index integer, content text, notice_no text, article_no text, effective_date text, similarity double precision)
 LANGUAGE sql
 STABLE
 SET "hnsw.ef_search" TO '300'
 SET search_path TO ''
AS $function$
  select id, doc_name, doc_category, chunk_index, content,
         notice_no, article_no, effective_date,
         (1 - dist)::float as similarity
  from (
    select id, doc_name, doc_category, chunk_index, content, notice_no, article_no, effective_date,
           (embedding OPERATOR(public.<=>) query_embedding) as dist
    from public.document_chunks
    where embedding is not null
      and is_approved
      and (not only_current or status = 'current')
      and article_no is not null
    order by embedding OPERATOR(public.<=>) query_embedding
    limit greatest(match_count * 30, 300)
  ) c
  where (1 - dist) > match_threshold
  order by
    dist
    - (case when article_no ~ '^\d+조' then 0.08 else 0 end)
    + (case when article_no ~ '^(부칙|서식|별지)' then 0.05 else 0 end)
    + (case when doc_name ~* '\.(pdf|md|docx|hwp)$' then 0.10 else 0 end)
  limit match_count;
$function$
;

CREATE OR REPLACE FUNCTION public.match_news_semantic(query_embedding vector, match_count integer DEFAULT 8)
 RETURNS TABLE(id uuid, title text, published_at timestamp with time zone, url text, similarity double precision)
 LANGUAGE sql
 STABLE
AS $function$
  select n.id, n.title, n.published_at, n.url,
         1 - (ne.embedding <=> query_embedding) as similarity
  from news_embeddings ne join news_feed n on n.id = ne.news_id
  order by ne.embedding <=> query_embedding
  limit match_count;
$function$
;

CREATE OR REPLACE FUNCTION public.minutes_index()
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  with d as (
    select c.doc_name, string_agg(c.content, '' order by c.chunk_index) as full_text
    from document_chunks c
    where c.doc_category = '회의록'
    group by c.doc_name
  ), s as (
    select d.doc_name, t.sec, t.ord
    from d cross join lateral regexp_split_to_table(d.full_text, '\n(?=## \d{6} )') with ordinality as t(sec, ord)
  )
  select coalesce(jsonb_agg(jsonb_build_array(
           s.doc_name,
           substring(s.sec from '^## (\d{6}) '),
           substring(s.sec from '^## \d{6} ([^\r\n]+)'),
           substring(left(s.sec, 900) from '(?n)^요약:\s*(.+)$'),
           substring(s.sec from '\(원문:\s*(https?:[^\s)]+)\)'))
         order by s.doc_name, s.ord), '[]'::jsonb)
  from s
  where s.sec ~ '^## \d{6} [^\r\n]'
$function$
;

CREATE OR REPLACE FUNCTION public.my_division()
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select case when team_id is null then division end from profiles where user_id = auth.uid()
$function$
;

CREATE OR REPLACE FUNCTION public.my_team()
 RETURNS smallint
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select team_id from profiles where user_id = auth.uid() $function$
;

CREATE OR REPLACE FUNCTION public.news_feed_edit_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
begin
  -- 서버 쪽 경로(크롤러·PC 스크립트·마이그레이션)는 검사 대상이 아니다
  if current_user in ('service_role', 'postgres', 'supabase_admin', 'supabase_auth_admin') then
    return new;
  end if;

  if (new.importance is distinct from old.importance
      or new.urgency is distinct from old.urgency
      or new.locked  is distinct from old.locked)
     and not public.is_admin() then
    raise exception '뉴스 중요도·잠금 변경은 관리자만 가능합니다(팀별 중요도 기능 준비 중)'
      using errcode = '42501';
  end if;

  return new;
end $function$
;

CREATE OR REPLACE FUNCTION public.news_known_items(p_urls text[], p_titles text[], p_include_deleted boolean DEFAULT true)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
  select jsonb_build_object(
    'urls', coalesce((
      select jsonb_agg(u.url)
      from (select distinct x.url from unnest(coalesce(p_urls, '{}'::text[])) as x(url) where x.url <> '') u
      where u.url in (select n.url from public.news_feed n)
         or (p_include_deleted and u.url in (select d.url from public.deleted_news d))
    ), '[]'::jsonb),
    'titles', coalesce((
      select jsonb_agg(t.title)
      from (select distinct x.title from unnest(coalesce(p_titles, '{}'::text[])) as x(title) where x.title <> '') t
      where t.title in (select n.title from public.news_feed n)
         or (p_include_deleted and t.title in (select d.title from public.deleted_news d))
    ), '[]'::jsonb)
  );
$function$
;

CREATE OR REPLACE FUNCTION public.news_screen_cache_lookup(p_urls text[], p_criteria_hash text)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
  select coalesce(jsonb_object_agg(c.url, c.title_hash), '{}'::jsonb)
  from public.news_screen_cache c
  where c.url = any(coalesce(p_urls, '{}'::text[]))
    and c.criteria_hash = p_criteria_hash;
$function$
;

CREATE OR REPLACE FUNCTION public.norm_article_key(a text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
AS $function$
  SELECT (regexp_match(regexp_replace(coalesce(a, ''), '^제', ''),
                       '^([0-9]+조(?:의[0-9]+)?)'))[1];
$function$
;

CREATE OR REPLACE FUNCTION public.notify_lawmap_request()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  tok text;
  who text;
begin
  if new.origin is distinct from 'request' then
    return new;
  end if;
  if new.created_by is null then
    who := '비로그인 · ' || coalesce(nullif(new.requester, ''), '(이름 미입력)') || ' (자기 기재, 미확인)';
  else
    who := coalesce(nullif(new.requester, ''), '(미상)');
  end if;
  begin
    select decrypted_secret into tok from vault.decrypted_secrets where name = 'telegram_bot_token';
    if tok is not null then
      perform net.http_post(
        url     := 'https://api.telegram.org/bot' || tok || '/sendMessage',
        body    := jsonb_build_object(
          'chat_id', '<OPERATOR_CHAT_ID>',
          'text', '🗺️ 관계도 추가 요청' || E'\n'
               || '요청자: ' || who || E'\n'
               || '주제: ' || coalesce(nullif(new.topic, ''), '(미입력)') || E'\n'
               || coalesce(nullif(new.question, ''), '(사유 없음)') || E'\n'
               || '→ 대시보드 법령 관계도 > 검토 대기에서 처리'
        ),
        headers := '{"Content-Type":"application/json"}'::jsonb,
        timeout_milliseconds := 10000
      );
    end if;
  exception when others then
    raise warning '[관계도 요청 알림 실패(요청은 정상 저장)] %', sqlerrm;
  end;
  return new;
end $function$
;

CREATE OR REPLACE FUNCTION public.notify_new_telegram_subscriber()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  tok text;
  n int;
begin
  begin
    select count(*) into n from public.telegram_subscribers where active;
    select decrypted_secret into tok from vault.decrypted_secrets where name = 'telegram_bot_token';
    if tok is not null then
      perform net.http_post(
        url     := 'https://api.telegram.org/bot' || tok || '/sendMessage',
        body    := jsonb_build_object(
          'chat_id', '<OPERATOR_CHAT_ID>',
          'text', '🆕 텔레그램 구독 시작' || E'\n'
               || '이름: ' || coalesce(nullif(left(new.first_name, 64), ''), '(없음)') || E'\n'
               || '아이디: ' || coalesce('@' || nullif(new.username, ''), '(없음)') || E'\n'
               || 'chat_id: ' || new.chat_id::text || E'\n'
               || '지금 구독자 ' || n || '명' || E'\n'
               || '→ 팀·계정 연결은 대시보드 설정 > 텔레그램 구독자'
        ),
        headers := '{"Content-Type":"application/json"}'::jsonb,
        timeout_milliseconds := 10000
      );
    end if;
  exception when others then
    raise warning '[구독 시작 알림 실패(구독은 정상)] %', sqlerrm;
  end;
  return new;
end $function$
;

CREATE OR REPLACE FUNCTION public.operator_set_urgency(p_news_id uuid, p_to text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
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
$function$
;

CREATE OR REPLACE FUNCTION public.ops_ai_usage_today()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_day date := (now() at time zone 'Asia/Seoul')::date;
  v_from timestamptz := (v_day::timestamp at time zone 'Asia/Seoul');
  r jsonb;
begin
  if not public.is_admin() then return jsonb_build_object('ok', false, 'reason', 'not_admin'); end if;
  select jsonb_build_object('ok', true,
    'advisory', coalesce((select sum(count) from public.advisory_usage where day = v_day and kind='advisory'),0),
    'general',  coalesce((select sum(count) from public.advisory_usage where day = v_day and kind='general'),0),
    'general_yday', coalesce((select sum(count) from public.advisory_usage where day = v_day - 1 and kind='general'),0),
    'tokens', coalesce((select jsonb_agg(t) from (
        select host, count(*) calls, sum(input_tokens) input_tokens, sum(cache_read) cache_read,
               sum(cache_write) cache_write, sum(output_tokens) output_tokens
          from public.api_usage where ts >= v_from group by host order by host) t), '[]'::jsonb)
  ) into r;
  return r;
end $function$
;

CREATE OR REPLACE FUNCTION public.ops_system_prompt_hash()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
  select coalesce(
    (select jsonb_build_object('ok', true, 'len', length(value),
                               'sha256', encode(sha256(convert_to(value, 'UTF8')), 'hex'))
       from app_config where key = 'system_prompt'),
    jsonb_build_object('ok', false));
$function$
;

CREATE OR REPLACE FUNCTION public.pc_heartbeat_ages()
 RETURNS TABLE(key text, updated_at timestamp with time zone, thresh_h numeric, age_h numeric, label text)
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  select t.key, sh.updated_at, t.thresh_h,
         case when sh.updated_at is null then null
              else round(public.biz_hours_between(sh.updated_at, now()), 2) end as age_h,
         t.label
  from public.watchdog_targets t
  left join public.system_health sh on sh.key = t.key
  where t.active and t.clock = 'biz'
  order by t.key
$function$
;

CREATE OR REPLACE FUNCTION public.pending_versions_for_docs(p_docs text[])
 RETURNS TABLE(law_name text, current_doc text, law_no text, enf_date text, loaded boolean)
 LANGUAGE sql
 STABLE
AS $function$
  SELECT p.law_name, p.watch_doc_name, p.law_no, p.enf_date,
         (p.sync_state = 'loaded')
  FROM law_pending p
  WHERE p.sync_state IN ('detected', 'loaded')
    AND p.watch_doc_name = ANY(p_docs)
  ORDER BY p.law_name, p.enf_date;
$function$
;

CREATE OR REPLACE FUNCTION public.people_export(p_key text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
 SET row_security TO 'off'
AS $function$
declare
  v_secret text;
  v_cap constant int := 2000;
  v_n int;
  v_rows jsonb;
  v_h jsonb;
begin
  if coalesce(nullif(current_setting('request.method', true), ''), 'POST') <> 'POST' then
    raise exception 'people_export: POST only' using errcode = '22023';
  end if;
  select decrypted_secret into v_secret
    from vault.decrypted_secrets where name = 'bridge_team_urgency_key';
  -- 맞을 때만 통과: Vault 값이 없거나 짧거나, 인자가 null이거나 다르면 오류(null 비교가 통과로 새지 않게)
  if v_secret is null or length(v_secret) < 32 or p_key is null or p_key <> v_secret then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  -- 성공 호출 기록(#29x) — 실패는 raise가 되돌려 DB에 남길 수 없다. 기록 실패가 반출을 막지 않게 감싼다.
  begin
    v_h := nullif(current_setting('request.headers', true), '')::jsonb;
    insert into public.bridge_export_log (fn, ua, ip)
    values ('people_export', v_h ->> 'user-agent',
            nullif(btrim(coalesce(v_h ->> 'cf-connecting-ip', split_part(v_h ->> 'x-forwarded-for', ',', 1), v_h ->> 'x-real-ip')), ''));
  exception when others then null;
  end;
  -- 전 칸·전 행(REST select=*&order=id 와 같은 내용) — 칸 이름 순서만 jsonb 정렬을 따른다
  select (select count(*) from public.people),
         (select coalesce(jsonb_agg(to_jsonb(p) order by p.id), '[]'::jsonb) from public.people p)
    into v_n, v_rows;
  if v_n > v_cap then
    raise exception 'people_export: % rows > cap %', v_n, v_cap using errcode = '54000';
  end if;
  return jsonb_build_object('v', 1, 'generated_at', now(), 'total', v_n, 'rows', v_rows);
end $function$
;

CREATE OR REPLACE FUNCTION public.press_index()
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  select coalesce(jsonb_agg(jsonb_build_array(c.doc_name, l.line) order by c.id, l.ord), '[]'::jsonb)
  from document_chunks c
  cross join lateral regexp_split_to_table(c.content, E'\n') with ordinality as l(line, ord)
  where c.doc_category = '보도자료'
    and c.content ~ '## [0-9]{6}'
    and left(l.line, 2) = '##'
$function$
;

CREATE OR REPLACE FUNCTION public.refund_ai_usage(p_user uuid, p_kind text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_day date := (now() at time zone 'Asia/Seoul')::date;
begin
  update public.advisory_usage set count = count - 1
   where user_id = p_user and day = v_day and kind = p_kind and count > 0;
end $function$
;

CREATE OR REPLACE FUNCTION public.search_chunks_keywords(p_keywords text[], p_per_kw integer DEFAULT 4)
 RETURNS TABLE(kw_ord integer, id bigint, doc_name text, doc_category text, chunk_index integer, content text, notice_no text, article_no text, effective_date text)
 LANGUAGE sql
 STABLE
 SET enable_bitmapscan TO 'off'
AS $function$
with recursive kws as (
  select kw, ord::int as ord, (kw ~ '[A-Za-z]') as ci
  from unnest(p_keywords) with ordinality as k(kw, ord)
),
m as materialized (
  select c.id, c.article_no, (c.doc_name ~ '전파|통신|무선|주파수') as dom, kk.kw_ords, kk.t_ords
  from document_chunks c
  cross join lateral (
    select array_agg(x.ord order by x.ord) filter (where x.hit)  as kw_ords,
           array_agg(x.ord order by x.ord) filter (where x.thit) as t_ords
    from (
      select k.ord,
             case when k.ci then c.content ilike '%' || k.kw || '%' else strpos(c.content, k.kw) > 0 end as hit,
             case when k.ci then coalesce(c.article_no, '') ilike '%' || k.kw || '%' else strpos(coalesce(c.article_no, ''), k.kw) > 0 end as thit
      from kws k
    ) x
  ) kk
  where c.is_approved and c.status = 'current' and kk.kw_ords is not null
),
g(kord, picked, out_ids) as (
  select 0, '{}'::bigint[], '{}'::bigint[]
  union all
  select g.kord + 1, g.picked || s.ids, s.ids
  from g
  cross join lateral (
    select coalesce(array_agg(z.id order by z.rn), '{}') as ids
    from (
      select m.id,
             row_number() over (order by cardinality(m.kw_ords) desc,
                                         coalesce((g.kord + 1) = any(m.t_ords), false) desc,
                                         (m.article_no ~ '^\d+조') desc,
                                         m.dom desc,
                                         m.id) as rn
      from m
      where (g.kord + 1) = any(m.kw_ords) and not (m.id = any(g.picked))
    ) z
    where z.rn <= p_per_kw
  ) s
  where g.kord < (select count(*) from kws)
)
select g.kord, c.id, c.doc_name, c.doc_category, c.chunk_index, c.content, c.notice_no, c.article_no, c.effective_date
from g
cross join lateral unnest(g.out_ids) with ordinality as u(id, rn)
join document_chunks c on c.id = u.id
where g.kord > 0
order by g.kord, u.rn;
$function$
;

CREATE OR REPLACE FUNCTION public.search_chunks_trgm(query_text text, match_threshold double precision DEFAULT 0.12, match_count integer DEFAULT 8, only_current boolean DEFAULT true)
 RETURNS TABLE(id bigint, doc_name text, doc_category text, chunk_index integer, content text, notice_no text, article_no text, effective_date text, trgm_score double precision)
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  SELECT
    id, doc_name, doc_category, chunk_index, content,
    notice_no, article_no, effective_date,
    extensions.word_similarity(query_text, content)::float AS trgm_score
  FROM public.document_chunks
  WHERE is_approved
    AND (NOT only_current OR status = 'current')
    AND extensions.word_similarity(query_text, content) > match_threshold
  ORDER BY trgm_score DESC
  LIMIT match_count;
$function$
;

CREATE OR REPLACE FUNCTION public.search_documents_by_keywords(keywords text[], match_count integer DEFAULT 5)
 RETURNS TABLE(id bigint, doc_name text, doc_category text, content text, score integer)
 LANGUAGE plpgsql
 STABLE
AS $function$
declare
  kw text;
  cond_parts text[] := '{}';
  score_parts text[] := '{}';
  sql_str text;
begin
  foreach kw in array keywords loop
    cond_parts := array_append(cond_parts,
      format('lower(content) like %L', '%' || lower(kw) || '%'));
    score_parts := array_append(score_parts,
      format('(case when lower(content) like %L then 1 else 0 end)', '%' || lower(kw) || '%'));
  end loop;

  sql_str := format(
    'select id, doc_name, doc_category, content,
            (%s)::int as score
     from document_chunks
     where %s
     order by (%s) desc, length(content) asc
     limit %s',
    array_to_string(score_parts, ' + '),
    array_to_string(cond_parts, ' or '),
    array_to_string(score_parts, ' + '),
    match_count
  );

  return query execute sql_str;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.search_kb_chunks_trgm(query_text text, match_threshold double precision DEFAULT 0.10, match_count integer DEFAULT 6, only_current boolean DEFAULT true)
 RETURNS TABLE(doc_id bigint, title text, law_type text, law_number text, enforcement_date text, status text, concept_type text, path text, chunk_idx integer, content text, trgm_score double precision)
 LANGUAGE sql
 STABLE
AS $function$
  select d.id, d.title, d.law_type, d.law_number, d.enforcement_date,
         d.status, d.concept_type, d.path, c.chunk_idx, c.content,
         extensions.word_similarity(query_text, c.content)::float as trgm_score
  from public.kb_chunks c
  join public.kb_documents d on d.id = c.doc_id
  where (not only_current or d.status = 'current')
    and extensions.word_similarity(query_text, c.content) > match_threshold
  order by trgm_score desc
  limit match_count;
$function$
;

CREATE OR REPLACE FUNCTION public.search_law_articles_kw(p_keywords text[], p_title_limit integer DEFAULT 40, p_content_limit integer DEFAULT 10)
 RETURNS TABLE(kw_ord integer, hit_col text, id bigint, doc_name text, article_no text, content text)
 LANGUAGE sql
 STABLE
 SET enable_bitmapscan TO 'off'
AS $function$
with kws as (
  select kw, ord::int as ord, (kw ~ '[A-Za-z]') as ci
  from unnest(p_keywords) with ordinality as k(kw, ord)
),
m as materialized (
  select c.id, (c.doc_name ~ '전파|통신|무선|주파수') as dom, kk.t_ords, kk.c_ords
  from document_chunks c
  cross join lateral (
    select array_agg(x.ord order by x.ord) filter (where x.thit) as t_ords,
           array_agg(x.ord order by x.ord) filter (where x.hit)  as c_ords
    from (
      select k.ord,
             case when k.ci then c.content ilike '%' || k.kw || '%' else strpos(c.content, k.kw) > 0 end as hit,
             case when k.ci then c.article_no ilike '%' || k.kw || '%' else strpos(c.article_no, k.kw) > 0 end as thit
      from kws k
    ) x
  ) kk
  where c.is_approved and c.status = 'current' and c.article_no is not null
    and c.doc_name !~* '\.(pdf|md|docx|hwp)$'
    and (kk.t_ords is not null or kk.c_ords is not null)
),
pick as (
  select k.ord as kw_ord, t.hit_col, t.id, t.rn
  from kws k
  cross join lateral (
    (select 'title'::text as hit_col, m.id,
            row_number() over (order by cardinality(m.t_ords) desc, coalesce(cardinality(m.c_ords), 0) desc, m.dom desc, m.id) as rn
     from m where k.ord = any(m.t_ords)
     order by rn limit p_title_limit)
    union all
    (select 'content'::text, m.id,
            row_number() over (order by cardinality(m.c_ords) desc, coalesce(cardinality(m.t_ords), 0) desc, m.dom desc, m.id) as rn
     from m where k.ord = any(m.c_ords)
     order by rn limit p_content_limit)
  ) t
)
select p.kw_ord, p.hit_col, c.id, c.doc_name, c.article_no, c.content
from pick p
join document_chunks c on c.id = p.id
order by p.kw_ord, (p.hit_col = 'title') desc, p.rn;
$function$
;

CREATE OR REPLACE FUNCTION public.security_audit()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  c_anon_definer_ok constant text[] := array['people_export', 'team_alerts_export', 'team_rules_export', 'team_urgency_export'];
  v_viol jsonb := '[]'::jsonb;
  v_lines text[];
  v_hash text;
  v_prev_hash text;
  v_prev_lines jsonb;
  v_changed boolean;
  v_first boolean;
  v_added jsonb := '[]'::jsonb;
  v_removed jsonb := '[]'::jsonb;
  v_due jsonb := '[]'::jsonb;
  v_known jsonb;
  v_bridge jsonb;
  v_now_kst timestamp := (now() at time zone 'Asia/Seoul');
begin
  -- ㉡-1 anon 표 권한이 SELECT 밖(예외 lawmap_proposals INSERT)
  select v_viol || coalesce(jsonb_agg(jsonb_build_object('k', 'anon_table_priv', 'obj', c.relname, 'priv', pr.p) order by c.relname, pr.p), '[]'::jsonb)
    into v_viol
    from pg_catalog.pg_class c
    cross join lateral unnest(array['INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER','MAINTAIN']) as pr(p)
   where c.relnamespace = 'public'::regnamespace and c.relkind in ('r','p','v','m','f')
     and pg_catalog.has_table_privilege('anon', c.oid, pr.p)
     and not (c.relname = 'lawmap_proposals' and pr.p = 'INSERT');
  -- ㉡-2 anon 칸 단위 권한이 SELECT 밖
  select v_viol || coalesce(jsonb_agg(jsonb_build_object('k', 'anon_column_priv', 'obj', c.relname || '.' || a.attname, 'priv', x.privilege_type)), '[]'::jsonb)
    into v_viol
    from pg_catalog.pg_attribute a
    join pg_catalog.pg_class c on c.oid = a.attrelid
    cross join lateral pg_catalog.aclexplode(a.attacl) x
   where c.relnamespace = 'public'::regnamespace and a.attacl is not null
     and x.grantee = 'anon'::regrole and x.privilege_type <> 'SELECT';
  -- ㉡-3 anon 시퀀스 권한(예외 없음)
  select v_viol || coalesce(jsonb_agg(jsonb_build_object('k', 'anon_sequence_priv', 'obj', c.relname)), '[]'::jsonb)
    into v_viol
    from pg_catalog.pg_class c
   where c.relnamespace = 'public'::regnamespace and c.relkind = 'S'
     and (pg_catalog.has_sequence_privilege('anon', c.oid, 'USAGE') or pg_catalog.has_sequence_privilege('anon', c.oid, 'SELECT')
          or pg_catalog.has_sequence_privilege('anon', c.oid, 'UPDATE'));
  -- ㉡-4 anon·public 역할 정책 중 SELECT 아닌 것(예외 lawmap_proposals_ins_anon) — public·storage 스키마
  select v_viol || coalesce(jsonb_agg(jsonb_build_object('k', 'anon_write_policy', 'obj', p.schemaname || '.' || p.tablename || ':' || p.policyname, 'priv', p.cmd)), '[]'::jsonb)
    into v_viol
    from pg_catalog.pg_policies p
   where p.schemaname in ('public', 'storage') and ('anon' = any(p.roles) or 'public' = any(p.roles)) and p.cmd <> 'SELECT'
     and not (p.schemaname = 'public' and p.tablename = 'lawmap_proposals' and p.policyname = 'lawmap_proposals_ins_anon');
  -- ㉡-5 anon EXECUTE SECURITY DEFINER(예외 비밀값 RPC 3) · ㉡-6 PUBLIC EXECUTE SECURITY DEFINER(예외 없음)
  select v_viol || coalesce(jsonb_agg(jsonb_build_object('k', 'anon_exec_definer', 'obj', p.oid::regprocedure::text)), '[]'::jsonb)
    into v_viol
    from pg_catalog.pg_proc p
   where p.pronamespace = 'public'::regnamespace and p.prosecdef
     and pg_catalog.has_function_privilege('anon', p.oid, 'EXECUTE')
     and not (p.proname = any(c_anon_definer_ok));
  select v_viol || coalesce(jsonb_agg(jsonb_build_object('k', 'public_exec_definer', 'obj', p.oid::regprocedure::text)), '[]'::jsonb)
    into v_viol
    from pg_catalog.pg_proc p
   where p.pronamespace = 'public'::regnamespace and p.prosecdef
     and pg_catalog.has_function_privilege('public', p.oid, 'EXECUTE');
  -- ㉡-5b 반대 방향: 허용 목록 3개는 anon 실행권이 있어야 한다(drop & create로 잃으면 사내 다리가 401 — 사내 rp-smoke만 보던 것)
  select v_viol || coalesce(jsonb_agg(jsonb_build_object('k', 'anon_exec_missing', 'obj', ok.n)), '[]'::jsonb)
    into v_viol
    from unnest(c_anon_definer_ok) as ok(n)
   where not exists (select 1 from pg_catalog.pg_proc p
                      where p.pronamespace = 'public'::regnamespace and p.proname = ok.n and p.prosecdef
                        and pg_catalog.has_function_privilege('anon', p.oid, 'EXECUTE'));
  -- ㉡-7 기본 권한: postgres·public에 anon(표·시퀀스·함수) 또는 authenticated(함수), postgres 전역 함수 항목에 PUBLIC 또는 항목 없음
  select v_viol || coalesce(jsonb_agg(jsonb_build_object('k', 'default_acl', 'obj', 'postgres/public/' || d.defaclobjtype::text, 'priv', x.grantee::regrole::text)), '[]'::jsonb)
    into v_viol
    from pg_catalog.pg_default_acl d
    cross join lateral pg_catalog.aclexplode(d.defaclacl) x
   where d.defaclrole = 'postgres'::regrole and d.defaclnamespace = 'public'::regnamespace
     and x.grantee <> 0
     and (x.grantee = 'anon'::regrole or (d.defaclobjtype = 'f' and x.grantee = 'authenticated'::regrole));
  if not exists (select 1 from pg_catalog.pg_default_acl d
                  where d.defaclrole = 'postgres'::regrole and d.defaclnamespace = 0 and d.defaclobjtype = 'f'
                    and not exists (select 1 from pg_catalog.aclexplode(d.defaclacl) x where x.grantee = 0)) then
    v_viol := v_viol || jsonb_build_array(jsonb_build_object('k', 'default_acl', 'obj', 'postgres/(global)/f', 'priv', 'PUBLIC'));
  end if;
  -- ㉡-8 security_invoker 꺼진 public 뷰 · ㉡-9 RLS 꺼진 public 표
  select v_viol || coalesce(jsonb_agg(jsonb_build_object('k', 'view_not_invoker', 'obj', c.relname)), '[]'::jsonb)
    into v_viol
    from pg_catalog.pg_class c
   where c.relnamespace = 'public'::regnamespace and c.relkind = 'v'
     and not coalesce(c.reloptions && array['security_invoker=on','security_invoker=true','security_invoker=1','security_invoker=yes'], false);
  select v_viol || coalesce(jsonb_agg(jsonb_build_object('k', 'rls_off', 'obj', c.relname)), '[]'::jsonb)
    into v_viol
    from pg_catalog.pg_class c
   where c.relnamespace = 'public'::regnamespace and c.relkind in ('r','p') and not c.relrowsecurity;
  -- ㉡-10 anon SELECT 정책은 있는데 GRANT(표·칸)가 없음 / anon SELECT GRANT(표·칸)는 있는데 그 표에 정책이 하나도 없음
  with t as (
    select c.oid, c.relname,
           exists (select 1 from pg_catalog.pg_attribute a where a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped
                     and pg_catalog.has_column_privilege('anon', c.oid, a.attnum, 'SELECT')) as anon_sel,
           exists (select 1 from pg_catalog.pg_policies p where p.schemaname = 'public' and p.tablename = c.relname
                     and p.cmd in ('SELECT','ALL') and ('anon' = any(p.roles) or 'public' = any(p.roles))) as anon_pol,
           exists (select 1 from pg_catalog.pg_policy p where p.polrelid = c.oid) as any_pol
      from pg_catalog.pg_class c
     where c.relnamespace = 'public'::regnamespace and c.relkind in ('r','p'))
  select v_viol || coalesce(jsonb_agg(jsonb_build_object('k', case when anon_pol and not anon_sel then 'anon_policy_no_grant' else 'anon_grant_no_policy' end, 'obj', relname)), '[]'::jsonb)
    into v_viol
    from t
   where (anon_pol and not anon_sel) or (anon_sel and not any_pol);

  -- ㉠ 권한 지문: anon·authenticated·PUBLIC 표/칸/함수 권한, 정책, 기본 권한, RLS, 뷰 옵션
  select array_agg(l order by l) into v_lines from (
    select 'rel|' || c.relname || '|' || coalesce(nullif(x.grantee::regrole::text, '-'), 'PUBLIC') || '|' || x.privilege_type as l
      from pg_catalog.pg_class c cross join lateral pg_catalog.aclexplode(c.relacl) x
     where c.relnamespace = 'public'::regnamespace and c.relkind in ('r','p','v','m','S','f')
       and (x.grantee = 0 or x.grantee in ('anon'::regrole, 'authenticated'::regrole))
    union all
    select 'col|' || c.relname || '.' || a.attname || '|' || coalesce(nullif(x.grantee::regrole::text, '-'), 'PUBLIC') || '|' || x.privilege_type
      from pg_catalog.pg_attribute a join pg_catalog.pg_class c on c.oid = a.attrelid
      cross join lateral pg_catalog.aclexplode(a.attacl) x
     where c.relnamespace = 'public'::regnamespace and a.attacl is not null
       and (x.grantee = 0 or x.grantee in ('anon'::regrole, 'authenticated'::regrole))
    union all
    select 'fn|' || p.oid::regprocedure::text || '|' || r.rn || '|' || case when p.prosecdef then 'definer' else 'invoker' end
           || '|' || coalesce(array_to_string(p.proconfig, ','), '')
      from pg_catalog.pg_proc p
      cross join lateral unnest(array['anon','authenticated','public']) as r(rn)
     where p.pronamespace = 'public'::regnamespace and p.prokind in ('f','p')
       and pg_catalog.has_function_privilege(r.rn, p.oid, 'EXECUTE')
    union all
    select 'pol|' || p.schemaname || '.' || p.tablename || '|' || p.policyname || '|' || array_to_string(p.roles, ',') || '|' || p.cmd
           || '|' || coalesce(p.qual, '') || '|' || coalesce(p.with_check, '')
      from pg_catalog.pg_policies p where p.schemaname in ('public', 'storage')
    union all
    select 'dacl|' || d.defaclrole::regrole::text || '|'
           || case when d.defaclnamespace = 0 then '(global)' else d.defaclnamespace::regnamespace::text end || '|'
           || d.defaclobjtype::text || '|' || d.defaclacl::text
      from pg_catalog.pg_default_acl d
     where d.defaclrole in ('postgres'::regrole, 'supabase_admin'::regrole)
       and (d.defaclnamespace = 0 or d.defaclnamespace in ('public'::regnamespace, 'extensions'::regnamespace))
    union all
    -- 설정(출처 목록·만료일)은 값 대신 md5만 — 바뀌면 1회 알림, 알림 문구에 값이 실리지 않게
    select 'cfg|' || s.key || '|' || md5(s.value::text) from public.security_config s
    union all
    select 'rls|' || c.relname || '|' || c.relrowsecurity::text || '|' || c.relforcerowsecurity::text
      from pg_catalog.pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind in ('r','p')
    union all
    select 'view|' || c.relname || '|' || coalesce(array_to_string(c.reloptions, ','), '')
      from pg_catalog.pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind = 'v'
  ) s;
  v_hash := md5(array_to_string(v_lines, E'\n'));

  select l.hash, l.lines into v_prev_hash, v_prev_lines
    from public.security_audit_log l where l.lines is not null order by l.at desc, l.id desc limit 1;
  v_first := v_prev_hash is null;
  v_changed := v_first or v_prev_hash <> v_hash;
  if v_changed and not v_first then
    select coalesce(jsonb_agg(l order by l), '[]'::jsonb) into v_added
      from unnest(v_lines) l where not (v_prev_lines ? l);
    select coalesce(jsonb_agg(l order by l), '[]'::jsonb) into v_removed
      from jsonb_array_elements_text(v_prev_lines) l where not (l = any(v_lines));
  end if;
  insert into public.security_audit_log (hash, lines, violations, changed)
  values (v_hash, case when v_changed then to_jsonb(v_lines) end, v_viol, v_changed);

  -- 보존 90일(마지막 기준 행은 남김) · bridge_export_log 90일
  delete from public.security_audit_log l
   where l.at < now() - interval '90 days'
     and l.id <> (select l2.id from public.security_audit_log l2 where l2.lines is not null order by l2.at desc, l2.id desc limit 1);
  delete from public.bridge_export_log b where b.at < now() - interval '90 days';

  -- ㉣ 만료 30일 안(만료일 있는 것만 — 정기 교체 없음, 운영자 결정 10-10)
  select coalesce(jsonb_agg(jsonb_build_object('name', e.key, 'expires', e.value) order by e.value), '[]'::jsonb) into v_due
    from public.security_config s
    cross join lateral jsonb_each_text(s.value) e
   where s.key = 'secret_expiry'
     and e.value ~ '^\d{4}-\d{2}-\d{2}$'
     and e.value::date <= (v_now_kst::date + 30);

  -- 다리 출처(Q4): 지난 24시간 성공 호출·알려진 출처 밖·오늘(KST) 평일 10~18시 호출
  select s.value into v_known from public.security_config s where s.key = 'bridge_known_sources';
  with b as (
    select fn, ua, ip, at,
           (ua is null and ip is null) as no_hdr,
           (v_known is not null
            and exists (select 1 from jsonb_array_elements_text(v_known -> 'ua_prefixes') u where b0.ua like u || '%')
            and exists (select 1 from jsonb_array_elements_text(v_known -> 'ip_prefixes') i where b0.ip like i || '%')) as known
      from public.bridge_export_log b0
     where b0.at > now() - interval '24 hours')
  select jsonb_build_object(
           'calls_24h', (select count(*) from b),
           'by_fn', (select coalesce(jsonb_object_agg(fn, n), '{}'::jsonb) from (select fn, count(*) n from b group by fn) f),
           'unknown', (select coalesce(jsonb_agg(jsonb_build_object('ua', ua, 'ip16', split_part(ip, '.', 1) || '.' || split_part(ip, '.', 2), 'n', n)), '[]'::jsonb)
                         from (select ua, ip, count(*) n from b where not no_hdr and not known group by ua, ip) u),
           'known_config', v_known is not null,
           'weekday_today', extract(isodow from v_now_kst) between 1 and 5,
           'biz_calls_today', (select count(*) from public.bridge_export_log b1
                                where (b1.at at time zone 'Asia/Seoul')::date = v_now_kst::date
                                  and extract(hour from (b1.at at time zone 'Asia/Seoul')) >= 10
                                  and extract(hour from (b1.at at time zone 'Asia/Seoul')) < 18))
    into v_bridge;

  return jsonb_build_object(
    'v', 1, 'at', now(), 'violations', v_viol, 'changed', v_changed, 'first', v_first,
    'hash', v_hash, 'n_lines', coalesce(array_length(v_lines, 1), 0),
    'added', v_added, 'removed', v_removed, 'secrets_due', v_due, 'bridge', v_bridge);
end $function$
;

CREATE OR REPLACE FUNCTION public.speaker_index()
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  select coalesce(jsonb_agg(jsonb_build_array(s.speaker, s.n)), '[]'::jsonb)
  from (select speaker, count(*) as n
        from assembly_speeches
        where speaker is not null
        group by speaker) s
$function$
;

CREATE OR REPLACE FUNCTION public.submit_answer_feedback(p_log_id uuid, p_rating smallint, p_reason text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
declare v_channel text;
begin
  if p_rating not in (1,-1) then raise exception 'BAD_RATING'; end if;
  select channel into v_channel from chat_logs where id = p_log_id;
  if v_channel is null then raise exception 'LOG_NOT_FOUND'; end if;
  insert into answer_feedback (log_id, channel, rating, reason)
  values (p_log_id, v_channel, p_rating, p_reason)
  on conflict (log_id) do update
    set rating = excluded.rating,
        reason = coalesce(excluded.reason, answer_feedback.reason),
        updated_at = now();
end $function$
;

CREATE OR REPLACE FUNCTION public.team_alerts_export(p_key text, p_teams smallint[], p_since timestamp with time zone)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
 SET row_security TO 'off'
AS $function$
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
end $function$
;

CREATE OR REPLACE FUNCTION public.team_criteria_before()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  kw text[];
begin
  new.criteria := btrim(normalize(coalesce(new.criteria, ''), NFC));
  new.examples := btrim(normalize(coalesce(new.examples, ''), NFC));
  select coalesce(array_agg(w order by ord), '{}'::text[]) into kw
    from (select distinct on (w) w, ord
            from (select btrim(normalize(x, NFC)) as w, ord
                    from unnest(coalesce(new.keywords, '{}'::text[])) with ordinality as u(x, ord)) s
           where w <> ''
           order by w, ord) d;
  if exists (select 1 from unnest(kw) as k(w) where char_length(w) > 30) then
    raise exception 'TEAM_CRITERIA_KEYWORD_TOO_LONG' using errcode = '22001';
  end if;
  new.keywords := kw;
  if tg_op = 'INSERT' then
    new.rev := 1;
    new.updated_at := now();
    new.updated_by := auth.uid();
  elsif (new.criteria, new.keywords, new.examples) is distinct from (old.criteria, old.keywords, old.examples) then
    insert into public.team_criteria_history (team_id, rev, criteria, keywords, examples, updated_at, updated_by)
      values (old.team_id, old.rev, old.criteria, old.keywords, old.examples, old.updated_at, old.updated_by);
    new.team_id := old.team_id;
    new.rev := old.rev + 1;
    new.updated_at := now();
    new.updated_by := auth.uid();
  else
    new.team_id := old.team_id;
    new.rev := old.rev;
    new.updated_at := old.updated_at;
    new.updated_by := old.updated_by;
  end if;
  return new;
end
$function$
;

CREATE OR REPLACE FUNCTION public.team_grader_uid(p_team smallint)
 RETURNS uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  -- 그 팀의 채점 대표 — 지정됐고 그 팀의 승인·활성 계정일 때만(비활성·다른 팀으로 옮김·삭제 = 없음, 설계 §5-2·§11-10)
  select t.grader_user_id from public.teams t
    join public.profiles p on p.user_id = t.grader_user_id
   where t.id = p_team and p.team_id = t.id and p.approved and p.active
$function$
;

CREATE OR REPLACE FUNCTION public.team_grading_answers_touch()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  st text;
begin
  if tg_op = 'UPDATE' then            -- 열쇠는 못 바꾼다(upsert가 set_id·news_id를 함께 보내므로 칸 GRANT는 있다)
    new.set_id := old.set_id; new.news_id := old.news_id; new.user_id := old.user_id;
  elsif auth.uid() is not null then
    new.user_id := auth.uid();
  end if;
  select status into st from public.team_grading_sets where id = new.set_id;
  new.updated_at := now();
  new.changed_after_lock := (tg_op = 'UPDATE' and old.changed_after_lock) or coalesce(st = 'scored', false);
  return new;
end $function$
;

CREATE OR REPLACE FUNCTION public.team_grading_news(p_set bigint)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
 SET row_security TO 'off'
AS $function$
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
end $function$
;

CREATE OR REPLACE FUNCTION public.team_grading_score(p_set bigint, p_trial bigint DEFAULT NULL::bigint)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
 SET row_security TO 'off'
AS $function$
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
end $function$
;

CREATE OR REPLACE FUNCTION public.team_grading_sets_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  n int;
begin
  -- service_role(크롤러)·SQL, 또는 시험 트리거가 바꾸는 상태(open→scored, →applied: 트리거 깊이 2) — 제한 없음
  if auth.uid() is null or (tg_op = 'UPDATE' and pg_trigger_depth() > 1) then
    return new;
  end if;
  if tg_op = 'INSERT' then
    -- 요청만: 상태·만든 값은 서버가 정한다. 관리자가 아니면 팀당 월 2회(KST, 설계 §7-7)
    perform pg_advisory_xact_lock(hashtext('team_grading_sets'), new.team_id);
    if not public.is_admin() then
      select count(*) into n from public.team_grading_sets
       where team_id = new.team_id
         and created_at >= (date_trunc('month', now() at time zone 'Asia/Seoul') at time zone 'Asia/Seoul');
      if n >= 2 then
        raise exception 'TEAM_GRADING_MONTHLY_CAP' using errcode = '54000', hint = '새 채점 세트는 팀당 한 달에 2번까지입니다';
      end if;
    end if;
    new.status := 'requested'; new.requested_by := auth.uid(); new.created_at := now();
    new.built_at := null; new.pool_from := null; new.pool_to := null; new.pool_thin := false;
    new.noise_mismatch := null; new.noise_compared := null; new.seed := null; new.build_attempts := 0;
    new.note := ''; new.closed_at := null;
    return new;
  end if;
  -- UPDATE: 팀은 열림·채점 중 → 닫기만(설계 §5-1)
  if not (old.status in ('open','scored') and new.status = 'closed') then
    raise exception 'TEAM_GRADING_SET_TRANSITION' using errcode = '23514', hint = '열린 세트를 닫는 것만 할 수 있습니다';
  end if;
  new.closed_at := now();
  return new;
end $function$
;

CREATE OR REPLACE FUNCTION public.team_grading_trial_items_touch()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if tg_op = 'UPDATE' then
    new.trial_id := old.trial_id; new.news_id := old.news_id;
  end if;
  new.updated_at := now();
  return new;
end $function$
;

CREATE OR REPLACE FUNCTION public.team_grading_trials_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  s record;
  n int;
  c jsonb;
begin
  if auth.uid() is null then          -- service_role(크롤러: noise 시험·판정 결과) — 제한 없음
    return new;
  end if;
  if tg_op = 'INSERT' then
    select id, team_id, status into s from public.team_grading_sets where id = new.set_id;
    if not found or s.team_id <> new.team_id or s.status not in ('open','scored') then
      raise exception 'TEAM_GRADING_TRIAL_SET' using errcode = '23514', hint = '열린 우리 팀 세트에서만 다시 채점할 수 있습니다';
    end if;
    if jsonb_typeof(new.candidates) <> 'array' or jsonb_array_length(new.candidates) not between 1 and 5 then
      raise exception 'TEAM_GRADING_TRIAL_CANDIDATES' using errcode = '23514', hint = '한 번에 바꾸는 규칙은 1~5개입니다';
    end if;
    for c in select value from jsonb_array_elements(new.candidates) loop
      if jsonb_typeof(c) <> 'object' or char_length(coalesce(c->>'sentence', '')) > 200 then
        raise exception 'TEAM_GRADING_TRIAL_CANDIDATES' using errcode = '23514', hint = '규칙 후보 모양이 맞지 않습니다';
      end if;
    end loop;
    -- 하루 5회(KST, 설계 §3-4) — 한도 셈은 잠금 뒤에(#104: read-modify-write 경합 방지)
    perform pg_advisory_xact_lock(hashtext('team_grading_trials'), new.team_id);
    select count(*) into n from public.team_grading_trials
     where team_id = new.team_id and kind = 'trial'
       and created_at >= (date_trunc('day', now() at time zone 'Asia/Seoul') at time zone 'Asia/Seoul');
    if n >= 5 then
      raise exception 'TEAM_GRADING_TRIAL_DAILY_CAP' using errcode = '54000', hint = '다시 채점은 팀당 하루 5번까지입니다';
    end if;
    new.kind := 'trial'; new.status := 'pending'; new.applied_rev := null; new.cost_usd := 0; new.attempts := 0;
    new.created_by := auth.uid(); new.created_at := now(); new.judged_at := null; new.applied_at := null;
    new.copied_at := null; new.note := '';
    -- 첫 시험부터 답 잠금(설계 §4-1 — 정답을 AI 결과에 맞추는 길 차단, 대표만 회색지대 해소)
    update public.team_grading_sets set status = 'scored' where id = new.set_id and status = 'open';
    return new;
  end if;
  -- UPDATE: 판정 끝난 시험을 적용으로만(칸 GRANT = status·applied_rev). 적용 = 세트 끝(확인용 공개)
  if not (old.kind = 'trial' and old.status = 'judged' and new.status = 'applied'
          and new.applied_rev is not null and jsonb_typeof(new.applied_rev) = 'object') then
    raise exception 'TEAM_GRADING_TRIAL_TRANSITION' using errcode = '23514', hint = '판정이 끝난 다시 채점만 적용할 수 있습니다';
  end if;
  select id, status into s from public.team_grading_sets where id = old.set_id;
  if not found or s.status not in ('open','scored') then
    raise exception 'TEAM_GRADING_TRIAL_SET' using errcode = '23514', hint = '이미 끝난 세트입니다';
  end if;
  new.applied_at := now(); new.copied_at := null;
  update public.team_grading_sets set status = 'applied', closed_at = now() where id = old.set_id;
  return new;
end $function$
;

CREATE OR REPLACE FUNCTION public.team_rules_export(p_key text, p_since timestamp with time zone DEFAULT NULL::timestamp with time zone)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
 SET row_security TO 'off'
AS $function$
declare
  v_secret text;
  v_rcap constant int := 2000;
  v_vcap constant int := 20000;
  v_rn int;
  v_vn int;
  v_rules jsonb;
  v_verd jsonb;
  v_h jsonb;
begin
  if coalesce(nullif(current_setting('request.method', true), ''), 'POST') <> 'POST' then
    raise exception 'team_rules_export: POST only' using errcode = '22023';
  end if;
  select decrypted_secret into v_secret
    from vault.decrypted_secrets where name = 'bridge_team_urgency_key';
  -- 맞을 때만 통과: Vault 값이 없거나 짧거나, 인자가 null이거나 다르면 오류(null 비교가 통과로 새지 않게)
  if v_secret is null or length(v_secret) < 32 or p_key is null or p_key <> v_secret then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  -- 성공 호출 기록(#29x) — 실패는 raise가 되돌려 DB에 남길 수 없다. 기록 실패가 반출을 막지 않게 감싼다.
  begin
    v_h := nullif(current_setting('request.headers', true), '')::jsonb;
    insert into public.bridge_export_log (fn, ua, ip)
    values ('team_rules_export', v_h ->> 'user-agent',
            nullif(btrim(coalesce(v_h ->> 'cf-connecting-ip', split_part(v_h ->> 'x-forwarded-for', ',', 1), v_h ->> 'x-real-ip')), ''));
  exception when others then null;
  end;
  -- 팀 규칙 행 전부(꺼진 행 포함) — anon 13칸과 같은 칸, updated_by(계정 uuid) 없음
  with r as (select id, team_id, "position", mode, level, any_words, and_any, none_words, note, enabled,
                    updated_at, sentence, sentence_rev
               from public.urgency_rules where team_id is not null)
  select count(*), coalesce(jsonb_agg(to_jsonb(r) order by r.id), '[]'::jsonb) into v_rn, v_rules from r;
  if v_rn > v_rcap then
    raise exception 'team_rules_export: rules % > cap %', v_rn, v_rcap using errcode = '54000';
  end if;
  -- 판정 done 행 — anon 9칸과 같은 칸(requested_by·cost_usd 없음), p_since null = 전부
  with v as (select rule_id, sentence_rev, news_id, team_id, status, verdict, reason, input_kind, judged_at
               from public.urgency_rule_verdicts
              where status = 'done' and (p_since is null or judged_at >= p_since))
  select count(*), coalesce(jsonb_agg(to_jsonb(v) order by v.judged_at, v.rule_id, v.sentence_rev, v.news_id), '[]'::jsonb)
    into v_vn, v_verd from v;
  if v_vn > v_vcap then
    raise exception 'team_rules_export: verdicts % > cap %', v_vn, v_vcap using errcode = '54000';
  end if;
  return jsonb_build_object('v', 1, 'generated_at', now(), 'since', p_since,
                            'rules_total', v_rn, 'verdicts_total', v_vn, 'rules', v_rules, 'verdicts', v_verd);
end $function$
;

CREATE OR REPLACE FUNCTION public.team_urgency_export(p_key text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
 SET row_security TO 'off'
AS $function$
declare
  v_secret text;
  v_cap constant int := 5000;
  v_n int;
  v_rows jsonb;
  v_h jsonb;
begin
  if coalesce(nullif(current_setting('request.method', true), ''), 'POST') <> 'POST' then
    raise exception 'team_urgency_export: POST only' using errcode = '22023';
  end if;
  select decrypted_secret into v_secret
    from vault.decrypted_secrets where name = 'bridge_team_urgency_key';
  -- 맞을 때만 통과: Vault 값이 없거나 짧거나, 인자가 null이거나 다르면 오류(null 비교가 통과로 새지 않게)
  if v_secret is null or length(v_secret) < 32 or p_key is null or p_key <> v_secret then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  -- 성공 호출 기록(#29x) — 실패는 raise가 되돌려 DB에 남길 수 없다. 기록 실패가 반출을 막지 않게 감싼다.
  begin
    v_h := nullif(current_setting('request.headers', true), '')::jsonb;
    insert into public.bridge_export_log (fn, ua, ip)
    values ('team_urgency_export', v_h ->> 'user-agent',
            nullif(btrim(coalesce(v_h ->> 'cf-connecting-ip', split_part(v_h ->> 'x-forwarded-for', ',', 1), v_h ->> 'x-real-ip')), ''));
  exception when others then null;
  end;
  with h as (select news_id, team_id, urgency, source, updated_at
               from public.team_urgency where source = 'human')
  select (select count(*) from h),
         (select coalesce(jsonb_agg(to_jsonb(x) order by x.news_id, x.team_id), '[]'::jsonb) from h x)
    into v_n, v_rows;              -- 수와 행을 한 문장에서
  if v_n > v_cap then
    raise exception 'team_urgency_export: % rows > cap %', v_n, v_cap using errcode = '54000';
  end if;
  return jsonb_build_object('v', 1, 'generated_at', now(), 'total', v_n, 'rows', v_rows);
end $function$
;

CREATE OR REPLACE FUNCTION public.team_urgency_touch()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
begin
  new.updated_at := now();
  new.set_by := coalesce(auth.uid(), new.set_by);   -- 로그인 쓰기는 본인 id로 고정(위조 불가), 크롤러는 null
  return new;
end $function$
;

CREATE OR REPLACE FUNCTION public.teams_grader_check()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if new.grader_user_id is not null and new.grader_user_id is distinct from old.grader_user_id
     and not exists (select 1 from public.profiles p
                      where p.user_id = new.grader_user_id and p.team_id = new.id and p.approved and p.active) then
    raise exception 'TEAM_GRADER_NOT_MEMBER' using errcode = '23514',
      hint = '채점 대표는 그 팀의 승인·활성 계정만 지정할 수 있습니다';
  end if;
  return new;
end $function$
;

CREATE OR REPLACE FUNCTION public.trigger_admin_report()
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform net.http_post(
    url := 'https://zwkjedumfuhodckmtxxn.supabase.co/functions/v1/admin-daily-report',
    body := '{}'::jsonb,
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'admin_report_cron_secret')
    )
  );
end;
$function$
;

CREATE OR REPLACE FUNCTION public.trigger_briefing_if_missing()
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  today_kst date;
  briefing_exists boolean;
BEGIN
  today_kst := (NOW() AT TIME ZONE 'Asia/Seoul')::date;
  SELECT EXISTS (SELECT 1 FROM public.daily_briefings WHERE briefing_date = today_kst) INTO briefing_exists;
  IF NOT briefing_exists THEN
    PERFORM net.http_post(
      url := 'https://api.github.com/repos/radio-policy/radio-policy.github.io/actions/workflows/morning_briefing.yml/dispatches',
      body := jsonb_build_object('ref','main'),
      headers := jsonb_build_object(
        'Authorization', 'Bearer ' || (SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name='github_pat'),
        'Accept','application/vnd.github+json',
        'User-Agent','supabase-pg-cron-radiopolicy',
        'X-GitHub-Api-Version','2022-11-28'
      )
    );
  END IF;
END;
$function$
;

CREATE OR REPLACE FUNCTION public.trigger_subscriber_briefing()
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform net.http_post(
    url := 'https://zwkjedumfuhodckmtxxn.supabase.co/functions/v1/send-subscriber-briefing',
    body := '{}'::jsonb,
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'subscriber_cron_secret')
    )
  );
end;
$function$
;

CREATE OR REPLACE FUNCTION public.update_tech_terms_updated_at()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$function$
;

CREATE OR REPLACE FUNCTION public.urgency_rule_verdicts_requester()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
begin
  if auth.uid() is not null then
    new.requested_by := auth.uid();
  end if;
  return new;
end $function$
;

CREATE OR REPLACE FUNCTION public.urgency_rules_sentence_rev()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
begin
  new.sentence := btrim(regexp_replace(normalize(coalesce(new.sentence, ''), NFC),
                  '[\t\n\v\f\r    -     　﻿]+', ' ', 'g'));
  if tg_op = 'INSERT' then
    new.sentence_rev := 0;
  elsif new.sentence is distinct from old.sentence then
    new.sentence_rev := old.sentence_rev + 1;
  else
    new.sentence_rev := old.sentence_rev;          -- 클라이언트가 판 번호를 바꿀 수 없다
  end if;
  return new;
end $function$
;

CREATE OR REPLACE FUNCTION public.urgency_rules_touch()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
begin
  new.updated_at := now();
  new.updated_by := coalesce(auth.uid(), new.updated_by);
  return new;
end $function$
;

CREATE OR REPLACE FUNCTION public.watchdog_scan(p_dry_run boolean DEFAULT true)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  r         record;
  probs     text[] := '{}';
  keys      text[] := '{}';
  fail_n    text;
  cur_set   text;
  prev_set  text;
  prev_keys text[] := '{}';
  new_keys  text[] := '{}';
  lines     text[] := '{}';
  tok       text;
  msg       text;
  now_kst   text;
  i         int;
  out_n     int;
  out_names text[];
  sync_at   timestamptz;
begin
  now_kst := to_char(now() at time zone 'Asia/Seoul', 'MM-DD HH24:MI');

  for r in
    select t.key, t.thresh_h, t.label, t.clock,
           sh.updated_at, sh.note,
           case when t.clock = 'biz' then public.biz_hours_between(sh.updated_at, now())
                else extract(epoch from (now() - sh.updated_at))/3600 end as age_h
    from watchdog_targets t
    left join system_health sh on sh.key = t.key
    where t.active
    order by t.key
  loop
    if r.updated_at is null then
      probs := probs || (r.label || ': heartbeat 없음');
      keys  := keys  || (r.key || ':missing');
    elsif r.age_h >= r.thresh_h then
      probs := probs || (r.label || ' ' || round(r.age_h, 1) || 'h 무갱신(' ||
                         (case when r.clock = 'biz' then '근무시간 기준, ' else '' end) ||
                         '임계 ' || round(r.thresh_h) || 'h)' ||
                         (case when r.clock = 'biz' then ' — 회사 PC·lampmanH-pc 확인' else '' end));
      keys  := keys  || (r.key || ':late');
    end if;

    if r.note ~ '(fail|failed)=[1-9]' or r.note ~ '실패\s+[1-9]' then
      fail_n := coalesce(substring(r.note from '(?:fail|failed)=([0-9]+)'),
                         substring(r.note from '실패\s+([0-9]+)'), '?');
      probs := probs || (r.label || ' 실패 ' || fail_n || '건 (note: ' || r.note || ')');
      keys  := keys  || (r.key || ':fail');
    end if;

    -- #316: 구버전은 note 의 'outdated=N'(아침 점검 시점 값)이 아니라 law_watch 표의 지금 상태로 센다.
    if r.key = 'last_law_watch_run' then
      select updated_at into sync_at from system_health where key = 'last_law_sync_run';
      select count(*), (array_agg(w.law_name order by w.law_name))[1:3]
        into out_n, out_names
      from law_watch w
      where w.sync_status = 'outdated'
        and (w.updated_at < coalesce(sync_at, '-infinity'::timestamptz)   -- 표시 뒤 현행화가 돌았는데 남음
             or w.updated_at < now() - interval '3 hours')                -- 현행화가 안 돎
        and (exists (select 1 from document_chunks c
                     where c.doc_name = w.doc_name and c.status = 'current')
             or w.law_id is null
             or not exists (select 1 from document_chunks c                -- 유령 행(#183)은 law_sync가 지운다
                            where c.law_id = w.law_id and c.status = 'current'
                              and c.doc_name <> w.doc_name));
      if out_n > 0 then
        probs := probs || (r.label || ' — 자동 현행화 뒤에도 구버전인 법령 ' || out_n || '건: ' ||
                           array_to_string(out_names, ', ') ||
                           (case when out_n > 3 then ' 외 ' || (out_n - 3) || '건' else '' end) ||
                           ' (law_sync.py 로 현행화 필요)');
        keys  := keys  || (r.key || ':outdated');
      end if;
    end if;
  end loop;

  if array_length(probs, 1) is null then
    insert into system_health(key, note, updated_at)
      values ('watchdog_alert_state', 'ok', now())
      on conflict (key) do update set note = 'ok', updated_at = now();
    return 'ok: 이상 없음 (' || now_kst || ' KST)';
  end if;

  select string_agg(x, ',' order by x) into cur_set from unnest(keys) as x;
  select note into prev_set from system_health where key = 'watchdog_alert_state';
  if prev_set is null or prev_set = 'ok' then
    prev_keys := '{}';
  elsif prev_set ~ '^[0-9a-f]{32}$' then
    prev_keys := keys;                      -- 종전 md5 서명 — 이전 집합을 모르므로 전부 '계속'으로(전환 직후 재알림 억제)
  else
    prev_keys := string_to_array(prev_set, ',');
  end if;
  new_keys := array(select x from unnest(keys) as x where not (x = any(prev_keys)));

  insert into system_health(key, note, updated_at)
    values ('watchdog_alert_state', cur_set, now())
    on conflict (key) do update set note = excluded.note, updated_at = now();

  if array_length(new_keys, 1) is null then
    return 'suppressed(새 이상 항목 없음) | ' || array_to_string(probs, ' | ');
  end if;

  for i in 1..array_length(probs, 1) loop
    lines := lines || ((case when keys[i] = any(new_keys) then '🆕 ' else '(계속) ' end) || probs[i]);
  end loop;
  msg := '⚠️ [워치독] 파이프라인 이상 감지 (' || now_kst || ' KST):' || chr(10) ||
         '- ' || array_to_string(lines, chr(10) || '- ');
  if not p_dry_run then
    select decrypted_secret into tok from vault.decrypted_secrets where name = 'telegram_bot_token';
    if tok is not null then
      perform net.http_post(
        url     := 'https://api.telegram.org/bot' || tok || '/sendMessage',
        body    := jsonb_build_object('chat_id', '<OPERATOR_CHAT_ID>', 'text', msg),
        headers := '{"Content-Type": "application/json"}'::jsonb
      );
    end if;
  end if;
  return (case when p_dry_run then '[dry-run] 발송생략 ' else 'sent ' end) || array_to_string(lines, ' | ');
end;
$function$
;
