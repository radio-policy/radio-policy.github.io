# -*- coding: utf-8 -*-
"""
팀 전용 수집 탐침(#342, 2026-12-07 — 설계 local_docs/마케팅전략팀_설계_261207.md §2-1 6·§8 V2, ⚠️ Fable 재검토 대상).

운영과 **같은 함수**로 T1~T4를 돌려 본다 — crawler._team_naver_search(T1) · team_only_candidates(T2) · _team_snippet /
team_gate_hits(T3) · news_known.known_or_full / title_matches(T4). 저장·판정 대기 행·알림은 없다(DB 쓰기 0).

  py -3.12 tools_team_collect_probe.py                       # 기본: 지금 관문 통과 목록(AI 0, 네이버 검색만)
  py -3.12 tools_team_collect_probe.py --check-terms         # ⓐ 검색어 등록 조건 표(최근 7일 17곳 기사 ≥1 ∧ 10분 최대 ≤30)
  py -3.12 tools_team_collect_probe.py --allow-api           # ⓑ 관문 통과분에 문장 판정까지(운영과 같은 입력 _sentence_input,
                                                             #    Haiku — 30건 안팎이면 $0.01 미만. 운영자에게 비용을 알린 뒤)

검색어·매체 번호·관문 규칙은 DB(team_news_settings·urgency_rules)에서 읽는다. 아직 등록 전이면 저장소 **밖** 파일로 준다:
  --terms-file <한 줄에 하나>  --oids 023,366,…  --rules-file <규칙 JSON 목록 — sentence 있는 팀 규칙>
팀 검색어·판정 낱말은 공개 저장소(문서·로그·이 파일)에 적지 않는다 — 결과를 남기려면 --save local_docs/…(git 무시).
"""
import argparse
import json
import os
import sys
import time
from datetime import datetime, timedelta

for _k in ('HTTP_PROXY', 'HTTPS_PROXY', 'http_proxy', 'https_proxy'):
    os.environ.pop(_k, None)          # 세션 셸의 사내 프록시가 네이버·언론사 SSL을 깨뜨린다(#19류) — 이 프로세스에서만 뺀다
try:
    sys.stdout.reconfigure(encoding='utf-8')
except Exception:
    pass

import api_usage  # noqa: E402
api_usage.install()
import crawler  # noqa: E402
import news_known  # noqa: E402
import urgency_rules  # noqa: E402

KST = crawler.KST
TERM_PAGE = 100                # 검색어 등록 조건 — 네이버는 start ≤ 1000
TERM_MAX_START = 901


def _lines(path):
    with open(path, encoding='utf-8') as f:
        return [x.strip() for x in f if x.strip() and not x.strip().startswith('#')]


def _setup(args):
    settings = crawler.load_team_news_settings().get(args.team) or {}
    terms = _lines(args.terms_file) if args.terms_file else list(settings.get('search_terms') or [])
    oids = [x.strip() for x in args.oids.split(',') if x.strip()] if args.oids else settings.get('source_oids')
    if args.rules_file:
        with open(args.rules_file, encoding='utf-8') as f:
            gates = [r for r in json.load(f) if urgency_rules.has_sentence(r)]
        errs = urgency_rules.validate_rules(gates)
        if errs:
            sys.exit(f'규칙 파일 형식 오류: {errs[:3]}')
    else:
        gates = crawler.team_gate_rules(args.team, settings)
    return settings, terms, oids, gates


def check_terms(terms, oids, days):
    """ⓐ 검색어별 — 최근 days일 결과를 넘겨 보며 17곳 기사 수와 10분 창 최대 건수(전 매체 — 최신 30건 창이 넘치는지)."""
    now = datetime.now(KST)
    lo = now - timedelta(days=days)
    print(f'\n[검색어 등록 조건] 최근 {days}일 · 17곳 기사 ≥1 ∧ 10분 최대 ≤30 (네이버 최대 1,000건까지만 넘겨 봄)')
    print('번호 | 받은 건수 | 7일 덮음 | 17곳(7일) | 10분 최대 | 조건')
    rows = []
    for i, t in enumerate(terms, 1):
        got, start, covered = [], 1, False
        while start <= TERM_MAX_START:
            try:
                page = crawler._team_naver_search(t, display=TERM_PAGE, start=start)
            except Exception as e:
                print(f'  {i}: 검색 실패 {str(e)[:60]}')
                break
            got += page
            times = [crawler._parse_ts(a.get('published_at')) for a in page]
            times = [x for x in times if x]
            if not page or (times and min(times) < lo):
                covered = True
                break
            start += TERM_PAGE
            time.sleep(0.2)
        ts = sorted(x for x in (crawler._parse_ts(a.get('published_at')) for a in got) if x and x >= lo)
        n17 = sum(1 for a in got if (crawler._parse_ts(a.get('published_at')) or lo) >= lo
                  and urgency_rules.source_allowed(a.get('url'), oids))
        mx, j = 0, 0
        for k in range(len(ts)):
            while ts[k] - ts[j] > timedelta(minutes=10):
                j += 1
            mx = max(mx, k - j + 1)
        ok = n17 >= 1 and mx <= 30
        rows.append({'n': i, 'got': len(got), 'covered': covered, 'n17': n17, 'max10': mx, 'ok': ok})
        print(f'{i:>4} | {len(got):>8} | {"예" if covered else "아니오(1,000건 넘음)":>6} | {n17:>8} | {mx:>8} | '
              f'{"충족" if ok else "미달"}')
    print('※ 검색어 글자는 찍지 않는다(번호 = --terms-file·설정 순서). 미달 검색어는 빼고 운영자에게 보고(설계 §2-1 6).')
    return rows


def probe_now(args, terms, oids, gates):
    """ⓑ 지금 결과로 T1~T4 — 관문 통과 목록과 저장될지(이미 있음·지운 제목·17곳 기존 행)."""
    t0 = time.monotonic()
    raw, fail = [], 0
    for t in terms:
        try:
            raw.append(crawler._team_naver_search(t))
        except Exception:
            fail += 1
        time.sleep(0.3)
    cands = crawler.team_only_candidates(raw, oids)
    for c in cands:
        c['snippet'] = crawler._team_snippet(c['snips'])
        c['hits'] = [g['id'] for g in crawler.team_gate_hits(gates, c['title'], c['snippet'])] if gates else []
    gated = [c for c in cands if c['hits']]
    ku, kt = news_known.known_or_full(crawler.sb, gated, include_deleted=True, label='탐침') if gated else (set(), set())
    same = sorted({c['title'] for c in gated if c['title'] in kt and c['url'] not in ku})
    live, deleted = news_known.title_matches(crawler.sb, same) if same else ({}, set())
    for c in gated:
        if c['url'] in ku:
            c['fate'] = '이미 있음(url)'
        elif c['title'] in deleted:
            c['fate'] = '지운 기사와 같은 제목'
        elif c['title'] in kt and any(urgency_rules.source_allowed(u, oids) for u in live.get(c['title'], [])):
            c['fate'] = '같은 제목 17곳 기존 행'
        else:
            c['fate'] = '저장 예정'
    now = datetime.now(KST)
    print(f'\n[지금] 검색어 {len(terms)}개(실패 {fail}) · 후보 {len(cands)} · 관문 통과 {len(gated)} · 저장 예정 '
          f'{sum(1 for c in gated if c["fate"] == "저장 예정")} · {time.monotonic() - t0:.1f}초')
    for c in gated:
        age = int((now - crawler._parse_ts(c['published_at'])).total_seconds() // 60)
        print(f'  - [{c["fate"]}] {age}분 전 · {c["oid"]} · {c["title"][:70]} · 규칙 {",".join(c["hits"])}')
    return cands, gated


def judge(gated, gates):
    """--allow-api — 저장 예정 기사에 운영과 같은 입력으로 문장 판정(규칙마다 SENTENCE_BATCH건씩)."""
    todo = [c for c in gated if c['fate'] == '저장 예정']
    if not todo:
        print('\n[판정] 저장 예정 기사 없음 — 호출 0')
        return []
    client = crawler.anthropic.Anthropic(api_key=crawler.ANTHROPIC_API_KEY, timeout=60, max_retries=1)
    for c in todo:
        try:
            full, _ = crawler.fetch_article_body(c['url'], c['source'])
        except Exception:
            full = ''
        body = (full or '')[:crawler.BODY_STORE_MAX]
        c['input'] = crawler._sentence_input({'title': c['title'], 'screen_text': c['snippet'], 'summary': None,
                                              'content': body if len(body.strip()) >= 100 else None})
    out, cost = [], 0.0
    by_id = {g['id']: g for g in gates}
    for rid, g in by_id.items():
        rows = [c for c in todo if rid in c['hits']]
        for i in range(0, len(rows), crawler.SENTENCE_BATCH):
            part = rows[i:i + crawler.SENTENCE_BATCH]
            got, cst = crawler._judge_sentence_batch(client, g['sentence'], [c['input'] for c in part])
            cost += cst or 0.0
            for k, c in enumerate(part, 1):
                v = (got or {}).get(k)
                out.append({'rule': rid, 'title': c['title'], 'url': c['url'], 'kind': c['input']['kind'],
                            'match': v[0] if v else None, 'reason': v[1] if v else ''})
    print(f'\n[판정] {len(out)}건 · 비용 ${cost:.4f} (참 = 팀 텔레그램에 「중요」로 갈 기사)')
    for r in out:
        mark = {True: '참', False: '거짓', None: '판정 못 함'}[r['match']]
        print(f'  - {mark} · {r["kind"]} · {r["title"][:70]} — {r["reason"]}')
    return out


def main():
    ap = argparse.ArgumentParser(description='팀 전용 수집 탐침(#342) — 기본 AI 0·DB 쓰기 0')
    ap.add_argument('--team', type=int, default=20)
    ap.add_argument('--terms-file')
    ap.add_argument('--oids', help='쉼표로 이은 네이버 언론사 번호(설정 행보다 먼저)')
    ap.add_argument('--rules-file', help='관문 규칙 JSON 목록(문장 조건 있는 팀 규칙)')
    ap.add_argument('--check-terms', action='store_true')
    ap.add_argument('--days', type=int, default=7)
    ap.add_argument('--allow-api', action='store_true', help='문장 판정 호출(운영자에게 비용 고지 뒤)')
    ap.add_argument('--dry-run', action='store_true', help='기본값(표시용) — AI 호출 없음')
    ap.add_argument('--save', help='결과 JSON 경로(local_docs/ 아래 — 검색어·낱말이 들어 있으니 저장소 밖)')
    args = ap.parse_args()
    if not (crawler.NAVER_CLIENT_ID and crawler.NAVER_CLIENT_SECRET):
        sys.exit('네이버 키 없음(.env NAVER_CLIENT_ID·NAVER_CLIENT_SECRET)')
    settings, terms, oids, gates = _setup(args)
    print(f'[탐침] 팀 {args.team} · 설정 행 {"있음" if settings else "없음"} · 검색어 {len(terms)}개 · 매체 조건 '
          f'{len(oids) if oids else "없음"} · 관문 규칙 {len(gates)}개 · ' + ('문장 판정 호출' if args.allow_api else 'AI 0'))
    if not terms:
        sys.exit('검색어가 없다 — 설정 행 search_terms 또는 --terms-file')
    res = {'team': args.team, 'at': datetime.now(KST).isoformat()}
    if args.check_terms:
        res['terms'] = check_terms(terms, oids, args.days)
    cands, gated = probe_now(args, terms, oids, gates)
    res['candidates'] = len(cands)
    res['gated'] = [{k: c.get(k) for k in ('title', 'url', 'oid', 'published_at', 'snippet', 'hits', 'fate')} for c in gated]
    if args.allow_api:
        if not gates:
            sys.exit('관문 규칙이 없다 — 판정할 문장이 없음')
        res['verdicts'] = judge(gated, gates)
    if args.save:
        with open(args.save, 'w', encoding='utf-8') as f:
            json.dump(res, f, ensure_ascii=False, indent=1)
        print(f'[저장] {args.save}')


if __name__ == '__main__':
    main()
