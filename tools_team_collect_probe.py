# -*- coding: utf-8 -*-
"""
팀 전용 수집 탐침(#342, 2026-12-07 — 설계 local_docs/마케팅전략팀_설계_261207.md §2-1 6·§8 V2, ⚠️ Fable 재검토 대상).

운영과 **같은 함수**로 T1~T4를 돌려 본다 — crawler._team_naver_search(T1) · team_only_candidates(T2) · _team_snippet /
team_gate_hits(T3) · news_known.known_or_full / title_matches(T4). 저장·판정 대기 행·알림은 없다(DB 쓰기 0).

  py -3.12 tools_team_collect_probe.py                       # 기본: 지금 관문 통과 목록(AI 0, 네이버 검색만)
  py -3.12 tools_team_collect_probe.py --check-terms         # ⓐ 검색어 등록 조건 표(최근 7일 17곳 기사 ≥1 ∧ 10분 최대 ≤30)
  py -3.12 tools_team_collect_probe.py --allow-api           # ⓑ 관문 통과분에 문장 판정까지(운영과 같은 입력 _sentence_input,
                                                             #    Haiku — 30건 안팎이면 $0.01 미만. 운영자에게 비용을 알린 뒤)
  py -3.12 tools_team_collect_probe.py --list --days 7 --rules-file R --terms-file T --oids … --out local_docs/….csv
                                                             # 발송 없는 목록 시험(설계 §8 V2 ⓑ) — 지난 N일 동안 「중요로 갔을 것 /
                                                             #    보통으로 갔을 것 / 안 갔을 것」 목록 파일. 규칙은 DB에 넣지 않고 파일로
                                                             #    준다(등록하면 바로 발송이 켜진다). 기본은 판정 없이 건수·어림 비용만,
                                                             #    --allow-api면 문장 판정까지(기사당 ≈$0.0005)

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
            rules = json.load(f)
        errs = urgency_rules.validate_rules(rules)
        if errs:
            sys.exit(f'규칙 파일 형식 오류: {errs[:3]}')
        for r in rules:                       # DB 행과 같은 모양으로(로더가 하는 일 — 그 팀 것·켜짐·문장 판 정수)
            r.setdefault('team_id', args.team)
            r.setdefault('enabled', True)
            r.setdefault('sentence_rev', 1)
        rules = sorted((r for r in rules if r.get('enabled') and r.get('team_id') == args.team),
                       key=lambda r: (r.get('position', 0), r.get('id')))
        gates = [r for r in rules if urgency_rules.has_sentence(r)]
    else:
        rules = list(crawler.load_team_urgency_rules().get(args.team) or [])
        gates = crawler.team_gate_rules(args.team, settings)
    args.all_rules = rules
    return settings, terms, oids, gates


def _page_term(t, lo, label=''):
    """검색어 하나 — 최신순으로 넘겨 보며 lo보다 옛 기사가 나올 때까지(네이버 최대 1,000건) → (결과 전부, 덮음 여부)."""
    got, start, covered = [], 1, False
    while start <= TERM_MAX_START:
        try:
            page = crawler._team_naver_search(t, display=TERM_PAGE, start=start)
        except Exception as e:
            print(f'  {label}: 검색 실패 {str(e)[:60]}')
            break
        got += page
        times = [crawler._parse_ts(a.get('published_at')) for a in page]
        times = [x for x in times if x]
        if not page or (times and min(times) < lo):
            covered = True
            break
        start += TERM_PAGE
        time.sleep(0.2)
    return got, covered


def check_terms(terms, oids, days):
    """ⓐ 검색어별 — 최근 days일 결과를 넘겨 보며 17곳 기사 수와 10분 창 최대 건수(전 매체 — 최신 30건 창이 넘치는지)."""
    now = datetime.now(KST)
    lo = now - timedelta(days=days)
    print(f'\n[검색어 등록 조건] 최근 {days}일 · 17곳 기사 ≥1 ∧ 10분 최대 ≤30 (네이버 최대 1,000건까지만 넘겨 봄)')
    print('번호 | 받은 건수 | 7일 덮음 | 17곳(7일) | 10분 최대 | 조건')
    rows = []
    for i, t in enumerate(terms, 1):
        got, covered = _page_term(t, lo, str(i))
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


# ── 발송 없는 목록 시험(설계 §8 V2 ⓑ, 2026-12-07 운영자 결정 — 팀 기준 알림을 켜기 전에 「중요로 갔을 것 / 안 갔을 것」을
# 팀 담당자가 ○×로 본다). 규칙·설정 행을 DB에 넣으면 그 순간 실구독자에게 발송이 켜지므로, 규칙은 저장소 밖 파일로 주고
# 운영과 같은 함수(team_only_candidates·team_gate_hits·_sentence_input·_judge_sentence_batch·sentence_candidates·
# team_rule_decision_judged·alert_team_level_mode)로 지난 N일을 다시 계산한다. DB 쓰기 0·큐 0·텔레그램 0.
# 다른 점(목록에 적음): 운영은 10분마다 최신 30건을 보지만 여기서는 지난 N일을 한 번에 넘겨 본다(검색어당 최대 1,000건),
# 팀 전용 후보의 본문은 지금 받는다, 공통 수집 기사는 저장된 본문(1,500자)·검색 요약으로 판정한다.

OID_NAMES = {'023': '조선일보', '025': '중앙일보', '020': '동아일보', '001': '연합뉴스', '421': '뉴스1', '056': 'KBS',
             '055': 'SBS', '009': '매일경제', '015': '한국경제', '008': '머니투데이', '018': '이데일리', '030': '전자신문',
             '029': '디지털타임스', '092': '지디넷코리아', '293': '블로터', '366': '조선비즈', '057': 'MBN'}
EST_PER_ARTICLE = 0.0006       # 문장 판정 기사당 어림(실측 최근 60일 2,037건 평균 $0.000534)
OUTCOME = {'긴급': '중요로 감', '보통': '보통으로 감', '참고': '안 감'}


def _rule_label(r):
    return r.get('note') or r.get('id')


def _judge_items(items, rule, allow_api, max_judge, spent):
    """items[*]['input'] = _sentence_input 결과. 규칙 하나 × SENTENCE_BATCH건씩 → items[*]['verdict'] = (bool|None, 이유)."""
    todo = [c for c in items if 'verdict' not in c]
    if not allow_api or not todo:
        return
    client = crawler.anthropic.Anthropic(api_key=crawler.ANTHROPIC_API_KEY, timeout=60, max_retries=1)
    for i in range(0, len(todo), crawler.SENTENCE_BATCH):
        if spent['n'] >= max_judge:
            print(f'  [판정] 상한 {max_judge}건 — 나머지는 판정하지 않음')
            return
        part = todo[i:i + min(crawler.SENTENCE_BATCH, max_judge - spent['n'])]
        got, cost = crawler._judge_sentence_batch(client, rule['sentence'], [c['input'] for c in part])
        spent['n'] += len(part)
        spent['cost'] += cost or 0.0
        for k, c in enumerate(part, 1):
            v = (got or {}).get(k)
            c['verdict'] = (v[0], v[1]) if v else (None, '판정 못 함')


def list_mode(args, terms, oids, gates):
    rules = args.all_rules
    by_id = {r['id']: r for r in rules}
    gate_ids = {g['id'] for g in gates}
    now = datetime.now(KST)
    lo = now - timedelta(days=args.days)
    spent = {'n': 0, 'cost': 0.0}
    print(f'\n[목록 시험] 지난 {args.days}일 · 규칙 {len(rules)}개(관문 {len(gates)}) · '
          + ('문장 판정 호출' if args.allow_api else '판정 없이 건수·어림 비용만'))

    # A. 팀 전용 경로 — 검색어별로 지난 N일을 넘겨 본다
    raw, uncovered, reach = [], 0, []
    for i, t in enumerate(terms, 1):
        got, covered = _page_term(t, lo, str(i))
        raw.append(got)
        uncovered += not covered
        if not covered:
            ts = [x for x in (crawler._parse_ts(a.get('published_at')) for a in got) if x]
            reach.append(f'{i}번 {(now - min(ts)).total_seconds() / 86400:.1f}일' if ts else f'{i}번 0일')
    if reach:
        print(f'  ※ 1,000건 한도로 {args.days}일을 다 못 본 검색어(번호 = 검색어 파일 순서): ' + ' · '.join(reach))
    args.reach = reach
    cands = crawler.team_only_candidates(raw, oids, now=now, max_age_h=args.days * 24)
    for c in cands:
        c['snippet'] = crawler._team_snippet(c['snips'])
        c['hits'] = [g['id'] for g in crawler.team_gate_hits(gates, c['title'], c['snippet'])] if gates else []
    gated = [c for c in cands if c['hits']]
    ku, kt = news_known.known_or_full(crawler.sb, gated, include_deleted=True, label='목록') if gated else (set(), set())
    same = sorted({c['title'] for c in gated if c['title'] in kt and c['url'] not in ku})
    live, deleted = news_known.title_matches(crawler.sb, same) if same else ({}, set())
    team_only = []
    for c in gated:
        if c['url'] in ku or c['title'] in deleted or \
                (c['title'] in kt and any(urgency_rules.source_allowed(u, oids) for u in live.get(c['title'], []))):
            continue                                  # 공통 수집에 있는 기사는 B에서 센다 · 지운 기사는 저장 안 됨
        team_only.append(c)
    print(f'  A 팀 전용: 검색어 {len(terms)}개(1,000건 넘어 {args.days}일을 다 못 본 것 {uncovered}) · 후보 {len(cands)} · '
          f'관문 낱말 {len(gated)} · 저장됐을 것 {len(team_only)}')

    # B. 공통 수집 경로 — 지난 N일 뉴스 표(origin null)의 17곳 기사에 팀 규칙을 다시 돌린다
    rows, off = [], 0
    while True:
        page = crawler.sb.table('news_feed').select('id,title,url,source,published_at,urgency,screen_text,summary') \
            .is_('origin', 'null').gte('published_at', lo.isoformat()).order('published_at') \
            .range(off, off + 999).execute().data or []
        rows += page
        if not page:                                  # 서버 한 쪽 상한이 1,000보다 작을 수 있다 — 빈 쪽까지 넘긴다
            break
        off += len(page)
    n_all = len(rows)
    rows = [r for r in rows if urgency_rules.source_allowed(r.get('url'), oids)]
    common = []
    for r in rows:
        text = urgency_rules.rule_input_text(r.get('screen_text'), r.get('summary')) or ''
        r['text'] = text
        r['need'] = urgency_rules.sentence_candidates(rules, r['title'] or '', text, {})
        if r['need'] or urgency_rules.match_urgency_rules(rules, r['title'] or '', text) or r.get('urgency') == '긴급':
            common.append(r)
    need_ids = [r['id'] for r in common if r['need']]
    content = {}
    for i in range(0, len(need_ids), 200):
        for x in crawler.sb.table('news_feed').select('id,content').in_('id', need_ids[i:i + 200]).execute().data or []:
            content[x['id']] = x.get('content')
    print(f'  B 공통 수집: 지난 {args.days}일 {n_all} 중 17곳 기사 {len(rows)} · 팀 규칙에 걸리거나 공통 긴급 {len(common)} · 문장 판정 거리 {len(need_ids)}')

    n_judge = len(team_only) + len(need_ids)
    print(f'  문장 판정 거리 합 {n_judge}건 → 어림 ${n_judge * EST_PER_ARTICLE:.3f}(기사당 ≈${EST_PER_ARTICLE})')

    # 판정 입력(운영과 같은 _sentence_input) — 팀 전용은 본문을 지금 받는다
    for c in team_only:
        body = ''
        if args.allow_api:
            try:
                full, _ = crawler.fetch_article_body(c['url'], c['source'])
                body = (full or '')[:crawler.BODY_STORE_MAX]
            except Exception:
                body = ''
        c['input'] = crawler._sentence_input({'title': c['title'], 'screen_text': c['snippet'], 'summary': None,
                                              'content': body if len(body.strip()) >= 100 else None})
    for r in common:
        if r['need']:
            r['input'] = crawler._sentence_input({**r, 'content': content.get(r['id'])})
    for g in gates:
        _judge_items([c for c in team_only if g['id'] in c['hits']], g, args.allow_api, args.max_judge, spent)
        _judge_items([r for r in common if g['id'] in r['need']], g, args.allow_api, args.max_judge, spent)

    out = []
    for c in team_only:
        v = c.get('verdict')
        level = '긴급' if v and v[0] is True else '참고'          # 팀 전용 행은 관문 규칙의 참 판정으로만 생긴다(§4-2 ⑧)
        out.append({'경로': '팀 전용 검색', 'published_at': c['published_at'], 'oid': c['oid'], 'title': c['title'],
                    'url': c['url'], '규칙': ', '.join(_rule_label(by_id[h]) for h in c['hits'] if h in by_id),
                    '판정': v, '공통': '(공통에 없음)', '예상': OUTCOME[level] if v else '판정 전'})
    for r in common:
        verdicts, judged = {}, None
        if r['need']:
            v = r.get('verdict')
            judged = v
            if v and v[0] is not None:
                g = by_id[r['need'][0]]
                verdicts = {g['id']: {str(g.get('sentence_rev', 1)): v[0]}}
        dec = urgency_rules.team_rule_decision_judged(rules, r['title'] or '', r['text'], r.get('urgency'), verdicts)
        row = {'source': 'rule', 'rule_id': dec['rule_id'], 'team_id': args.team} if dec else None
        level = urgency_rules.alert_team_level_mode(r.get('urgency'), row, by_id, 'own')
        pending = bool(r['need']) and not (judged and judged[0] is not None)
        out.append({'경로': '공통 수집', 'published_at': r['published_at'], 'oid': urgency_rules.press_oid(r['url']),
                    'title': r['title'], 'url': r['url'],
                    '규칙': _rule_label(by_id[dec['rule_id']]) if dec else
                    (', '.join(_rule_label(by_id[x]) for x in r['need']) + '(판정 전)' if pending else '—'),
                    '판정': judged, '공통': r.get('urgency') or '',
                    '예상': '판정 전' if pending else OUTCOME.get(level, level)})
    order = {'중요로 감': 0, '판정 전': 1, '보통으로 감': 2, '안 감': 3}
    out.sort(key=lambda x: (order.get(x['예상'], 9), str(x['published_at'])), reverse=False)
    tally = {}
    for x in out:
        tally[x['예상']] = tally.get(x['예상'], 0) + 1
    print(f'  결과: ' + ' · '.join(f'{k} {v}' for k, v in sorted(tally.items(), key=lambda kv: order.get(kv[0], 9)))
          + (f' · 판정 {spent["n"]}건 ${spent["cost"]:.4f}' if args.allow_api else ''))
    if args.out:
        _write_list(args.out, out, args, uncovered)
    return out


def _write_list(path, out, args, uncovered):
    import csv
    with open(path, 'w', encoding='utf-8-sig', newline='') as f:     # 엑셀이 한글을 읽게 BOM
        w = csv.writer(f)
        w.writerow(['번호', '예상 결과', '담당자 ○×', '메모', '날짜', '매체', '제목', '걸린 규칙', 'AI 판정', 'AI 한 줄 이유',
                    '공통 등급', '경로', '주소'])
        for i, x in enumerate(out, 1):
            ts = crawler._parse_ts(x['published_at'])
            v = x['판정']
            w.writerow([i, x['예상'], '', '', ts.astimezone(KST).strftime('%m-%d %H:%M') if ts else '',
                        OID_NAMES.get(x['oid'], x['oid'] or ''), x['title'], x['규칙'],
                        {True: '해당', False: '해당 아님', None: '판정 못 함'}[v[0]] if v else '',
                        v[1] if v else '', x['공통'], x['경로'], x['url']])
    print(f'[목록] {path} — {len(out)}행 (검색어 {uncovered}개는 1,000건 넘어 {args.days}일을 다 못 봄)')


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
    ap.add_argument('--list', action='store_true', help='발송 없는 목록 시험 — 지난 --days일 「중요로 갔을 것 / 안 갔을 것」')
    ap.add_argument('--out', help='목록 CSV 경로(local_docs/ 아래)')
    ap.add_argument('--max-judge', type=int, default=300, help='목록 시험의 문장 판정 건수 상한')
    args = ap.parse_args()
    if not (crawler.NAVER_CLIENT_ID and crawler.NAVER_CLIENT_SECRET):
        sys.exit('네이버 키 없음(.env NAVER_CLIENT_ID·NAVER_CLIENT_SECRET)')
    settings, terms, oids, gates = _setup(args)
    print(f'[탐침] 팀 {args.team} · 설정 행 {"있음" if settings else "없음"} · 검색어 {len(terms)}개 · 매체 조건 '
          f'{len(oids) if oids else "없음"} · 관문 규칙 {len(gates)}개 · ' + ('문장 판정 호출' if args.allow_api else 'AI 0'))
    if not terms:
        sys.exit('검색어가 없다 — 설정 행 search_terms 또는 --terms-file')
    if args.list:
        if not oids:
            sys.exit('매체 조건이 없다 — --oids 또는 설정 행 source_oids')
        list_mode(args, terms, oids, gates)
        return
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
