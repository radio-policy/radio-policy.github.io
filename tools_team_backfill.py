# -*- coding: utf-8 -*-
"""
팀 전용 수집 백필(#342 채점화면 §6, 2026-12-08 — 설계 local_docs/마케팅전략팀_채점화면_설계_261207.md, ⚠️ Fable 재검토 대상).

설정(team_news_settings)이 있는 팀의 검색어로 **지난 D일** 후보를 모아 운영과 같은 함수로 T2~T7을 탄다 —
crawler.team_only_candidates(T2) → crawler._team_only_store(T3 관문 낱말 · T4 이미 있음 · T5 본문 · T6 저장 · T7 대기 행).
운영 경로(_team_only_one)와 다른 점 넷: 나이 상한 24시간 대신 D일 · 대기 행 requested_by = SENTENCE_REQUEUE_BY(알림 후보가
아님, I6) · 팀당 하루 상한 대신 --max(기본 60) · 60초 예산 없음(기사당 1초 쉼 — 끊기면 다시 돌려 이어 간다, 이미 있는 기사는
T4가 건너뛴다).

  py -3.12 tools_team_backfill.py --team N --days 7              # 기본 dry-run — 검색어별 닿은 가장 옛 날짜·후보·관문 낱말·표본 낱말 수
  py -3.12 tools_team_backfill.py --team N --days 7 --apply      # 저장(운영자 확인 뒤에만 — 설계 §1 순서)
  py -3.12 tools_team_backfill.py --team N --days 7 --apply --sample 5
      # 표본(§4)도 한 번: 「발행 24시간 지남 ∧ 이번 백필이 넣은 후보」 중 표본 낱말에 걸린 것, 해시 순서, 본문 200자, 판정 행 없음.
      # 설정의 sample_per_day(하루 상한)를 넘지 않는다.

AI 호출 0(이 도구) — 대기 행의 문장 판정은 다음 크롤들이 평소 경로로(Haiku 5.5, 수십 건 = $0.05 미만 — 운영자 고지 뒤).
네이버 검색은 검색어당 최대 1,000건(10쪽)까지만 넘긴다 — 건수 많은 검색어는 D일에 못 닿을 수 있다(dry-run 표로 보고 판단).
**팀 검색어·판정 낱말·기사 제목은 찍지 않는다**(검색어는 설정 순서 번호로만). 회사 PC에서 실행(프록시 변수는 이 프로세스에서 뺀다).
"""
import argparse
import os
import sys
from datetime import datetime, timedelta, timezone

for _k in ('HTTP_PROXY', 'HTTPS_PROXY', 'http_proxy', 'https_proxy'):
    os.environ.pop(_k, None)          # 세션 셸의 사내 프록시가 네이버·언론사 SSL을 깨뜨린다(#19류) — 이 프로세스에서만 뺀다
try:
    sys.stdout.reconfigure(encoding='utf-8')
except Exception:
    pass

import crawler  # noqa: E402
import urgency_rules  # noqa: E402
from tools_team_collect_probe import _page_term  # noqa: E402  — 탐침과 같은 페이지 넘김

KST = crawler.KST
DAYS_MAX = 30                 # team_candidate_log 보관(30일)·세트 풀(30일)과 같게
MAX_DEFAULT = 60
SAMPLE_MAX = 20


def _count_words(cands, words) -> int:
    ws = [w for w in (words or []) if isinstance(w, str) and w.strip()]
    if not ws:
        return 0
    import unicodedata
    ws = [unicodedata.normalize('NFC', w) for w in ws]
    return sum(1 for c in cands if any(w in urgency_rules.normalize_text(c['title'], crawler._team_snippet(c['snips'])) for w in ws))


def _gate_count(cands, gates) -> int:
    return sum(1 for c in cands if gates and crawler.team_gate_hits(gates, c['title'], crawler._team_snippet(c['snips'])))


def _backfill_log_rows(team_id, urls, since_iso) -> list:
    """이번 백필이 넣은 후보 기록 행(seen_at ≥ 백필 시작) — 표본 고르기 입력."""
    rows = []
    for part in crawler._chunks(sorted(set(urls)), 100):
        rows += crawler._db_retry(lambda: crawler.sb.table('team_candidate_log').select(crawler._TEAM_CAND_COLS)
                                  .eq('team_id', team_id).in_('url', part).gte('seen_at', since_iso).execute(),
                                  'team_candidate_log').data or []
    return rows


def main() -> int:
    ap = argparse.ArgumentParser(description='팀 전용 수집 백필(기본 dry-run)')
    ap.add_argument('--team', type=int, required=True, help='teams.id')
    ap.add_argument('--days', type=int, default=7, help=f'지난 D일(1~{DAYS_MAX})')
    ap.add_argument('--max', type=int, default=MAX_DEFAULT, help='저장 상한(관문 통과·T4 뒤)')
    ap.add_argument('--sample', type=int, default=0, help=f'표본 저장 수(0~{SAMPLE_MAX}, --apply와 함께)')
    ap.add_argument('--apply', action='store_true', help='저장한다(없으면 dry-run — 검색만, DB 쓰기 0)')
    a = ap.parse_args()
    if not 1 <= a.days <= DAYS_MAX:
        sys.exit(f'--days는 1~{DAYS_MAX}')
    if not 0 <= a.sample <= SAMPLE_MAX:
        sys.exit(f'--sample은 0~{SAMPLE_MAX}')
    if a.max < 0:
        sys.exit('--max는 0 이상')
    if not (crawler.NAVER_CLIENT_ID and crawler.NAVER_CLIENT_SECRET):
        sys.exit('네이버 키 없음(.env)')

    settings = crawler.load_team_news_settings()
    if crawler._TEAM_NEWS.get('settings_failed'):
        print('팀 설정 읽기 실패 — 멈춤(다시 실행)')
        return 1
    st = settings.get(a.team)
    if not st:
        print(f'팀 {a.team}: 설정 행 없음 — 백필할 것 없음')
        return 1
    terms = list(st.get('search_terms') or [])[:crawler.TEAM_ONLY_TERMS_PER_TEAM]
    if not terms:
        print(f'팀 {a.team}: 검색어 없음')
        return 1
    crawler.load_team_urgency_rules()
    gates = crawler.team_gate_rules(a.team, st)
    oids = st.get('source_oids')
    now = datetime.now(KST)
    lo = now - timedelta(days=a.days)
    t_start = datetime.now(timezone.utc).isoformat()

    print(f'[백필] 팀 {a.team} · 지난 {a.days}일 · 검색어 {len(terms)}개 · 관문 규칙 {len(gates)}개 · '
          f'{"저장(--apply)" if a.apply else "dry-run(DB 쓰기 0)"}')
    if not gates:
        print('  ⚠️ 관문 규칙 없음(꺼짐·문장 비움·설정 id 없음) — 저장 0, 후보 기록·표본만 가능')
    print('번호 | 받은 건수 | D일 덮음 | 닿은 가장 옛 날짜 | 후보(T2) | 관문 낱말 | 표본 낱말')
    raw = []
    for i, t in enumerate(terms, 1):
        got, covered = _page_term(t, lo, str(i))
        raw.append(got)
        ts = [x for x in (crawler._parse_ts(g.get('published_at')) for g in got) if x]
        oldest = min(ts).astimezone(KST).strftime('%m-%d %H:%M') if ts else '-'
        c1 = crawler.team_only_candidates([got], oids, now=now, max_age_h=a.days * 24)
        print(f'{i:>4} | {len(got):>8} | {"예" if covered else "아니오":>6} | {oldest:>14} | {len(c1):>7} | '
              f'{_gate_count(c1, gates):>8} | {_count_words(c1, st.get("sample_words")):>8}')
    cands = crawler.team_only_candidates(raw, oids, now=now, max_age_h=a.days * 24)
    n_gate = _gate_count(cands, gates)
    print(f'[합계] 후보 {len(cands)} · 관문 낱말 {n_gate} · 표본 낱말 {_count_words(cands, st.get("sample_words"))} '
          f'(검색어 사이 같은 url·같은 제목은 하나로)')
    print('※ 검색어 글자는 찍지 않는다(번호 = 설정 순서). 「아니오」 검색어는 네이버 1,000건 한계로 D일에 못 닿음.')
    if not a.apply:
        print(f'[dry-run] --apply면 관문 통과분 중 이미 있는 기사(T4)를 빼고 최대 {a.max}건 저장 + 대기 행(알림 후보 아님)'
              + (f' · 표본 최대 {a.sample}건' if a.sample else ''))
        return 0

    r = crawler._team_only_store(a.team, st, cands, room=a.max, t0=None,
                                 requested_by=crawler.SENTENCE_REQUEUE_BY, day_cap=False)
    print(f"[저장] 관문 {r['gate']} · 저장 {r['saved']}" + (f" · 상한으로 남김 {r['capped']}" if r['capped'] else ''))
    if a.sample:
        rows = _backfill_log_rows(a.team, [c['url'] for c in cands], t_start)
        sm = crawler._team_sample_one(a.team, st, room=a.sample, rows=rows, run_max=a.sample,
                                      ts_key='published_at', max_age_h=None, now=datetime.now(timezone.utc))
        print(f"[표본] 시도 {sm['tried']} · 저장 {sm['saved']} · 본문 짧음 {sm['short']} (하루 상한 sample_per_day 안에서)")
    print('[다음] 대기 행의 문장 판정은 다음 크롤들이 평소 경로로 — 알림은 나가지 않는다(requested_by = 다시 판정 표시).')
    return 0


if __name__ == '__main__':
    sys.exit(main())
