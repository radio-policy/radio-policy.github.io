-- 20261208014521 team_candidate_log_dup_source_20261208

-- #342-보론3 Fable 재검토 보완 F2·F4(채점화면 설계 §12) — Fable 재검토 대상
-- F2: 가로챔(공통 경로가 팀 전용 행 때문에 「이미 있음」으로 버림)을 처음 찾은 시각 — 같은 url은 다시 알리지 않는다
-- F4: 후보의 매체 이름(관문 행과 같은 표기) — 표본 저장이 출처로 쓴다
-- 서비스 전용 표(RLS 켬·정책 0) — 새 칸은 표 단위 권한을 따른다, grant 변화 없음
alter table public.team_candidate_log
  add column if not exists common_dup_at timestamptz,
  add column if not exists source text;;
