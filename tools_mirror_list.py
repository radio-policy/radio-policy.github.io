# -*- coding: utf-8 -*-
"""mirror 내림 목록 재연·미리 보기(#346-보론, 2026-12-13 — 설계 local_docs/긴급도_임팩트기준_261210/초안_임팩트기준_261210.md
14-11 F-2 「재연 도구」). **보내지 않고 도장도 찍지 않는다** — DB 쓰기 0 · Anthropic 0 · 텔레그램 0.

  py -3.12 tools_mirror_list.py                       # 측정 덤프(mirror/fold_m50_inputs.json)로 접기 재연 — DB 0.
                                                      #   measure/m50_rev.py ㉡(chain 0)의 결과(줄 366 · 알림에 45 · 외 170 · late 34)와
                                                      #   줄·접힘이 하나라도 다르면 종료 코드 1
  py -3.12 tools_mirror_list.py --fold-file <json>    # 다른 덤프(같은 꼴: cands · pool · expect)
  py -3.12 tools_mirror_list.py --live [--max 40]     # 실DB(읽기만): 운영과 같은 후보 조회(_mirror_list_candidates)·비교군
                                                      #   (_mirror_fold_pool) → 접기 → 운영자 봇에 갈 글을 통마다 화면에만.
                                                      #   새 칸 셋 마이그레이션 전이면 조회가 실패한다(그대로 알린다).

접기·글은 crawler.py의 같은 함수(mirror_fold · _mirror_list_blocks · _button_chunks)를 부른다 — 잰 것 = 돌리는 것.
켜는 날(14-11 D3) 첫 수집 뒤 「첫 표지 행이 목록에 왔는지」를 볼 때와, 접기 규칙을 바꾸기 전후 덤프 대조에 쓴다.
"""
import argparse
import json
import os
import sys
from datetime import datetime, timezone

ROOT = os.path.dirname(os.path.abspath(__file__))
DEFAULT_FOLD = os.path.join(ROOT, 'local_docs', '긴급도_임팩트기준_261210', 'mirror', 'fold_m50_inputs.json')


def _crawler(live: bool = False):
    if not live:                         # 덤프 재연은 DB를 부르지 않는다(가져오기만). --live는 .env 값을 써야 하므로 채우지 않는다
        os.environ.setdefault('SUPABASE_URL', 'http://localhost')     # (load_dotenv는 이미 있는 값을 덮지 않는다)
        os.environ.setdefault('SUPABASE_SERVICE_KEY', 'unused-for-fold')
    sys.path.insert(0, ROOT)
    import crawler
    # 안전장치 — 이 도구 안에서는 어떤 경로로도 보내거나 쓰지 않는다
    def _no(*_a, **_k):
        raise RuntimeError('tools_mirror_list는 보내거나 쓰지 않는다')
    crawler.notify.send_telegram = _no
    crawler._mirror_stamp = _no
    return crawler


def run_fold(path: str) -> int:
    c = _crawler()
    with open(path, encoding='utf-8') as f:
        d = json.load(f)
    lines, to_alert, to_prior = c.mirror_fold(d['cands'], d['pool'], d.get('prior') or [])
    got = {'lines': len(lines), 'to_alert': len(to_alert), 'kids': sum(len(x['kids']) for x in lines),
           'late': sum(bool(x['late']) for x in lines), 'to_prior': len(to_prior)}
    print(f"[재연] 후보 {len(d['cands'])} · 비교군(알림) {len(d['pool'])} → 줄 {got['lines']} · 알림에 접힘 {got['to_alert']}"
          f" · 같은 실행 줄에 접힘(외) {got['kids']} · 18시간 넘어 다시 줄 {got['late']} · 앞 줄에 접힘 {got['to_prior']}")
    e = d.get('expect') or {}
    if not e:
        print('[재연] 덤프에 expect가 없다 — 대조 없이 끝')
        return 0
    bad = [k for k in ('lines', 'to_alert', 'kids', 'late') if got[k] != e.get(k)]
    if [x['item']['id'] for x in lines] != e.get('line_ids'):
        bad.append('line_ids')
    if {x['item']['id']: [k['id'] for k in x['kids']] for x in lines if x['kids']} != e.get('kids_of'):
        bad.append('kids_of')
    if [a['id'] for a, _p in to_alert] != e.get('to_alert_ids'):
        bad.append('to_alert_ids')
    if bad:
        print(f"[재연] ❌ 측정과 다름: {', '.join(bad)} (측정 {json.dumps({k: e.get(k) for k in ('lines', 'to_alert', 'kids', 'late')}, ensure_ascii=False)})")
        return 1
    print('[재연] ✅ 측정(m50 ㉡ chain 0)과 줄·접힘이 같다')
    return 0


def run_live(max_lines: int) -> int:
    c = _crawler(live=True)
    now = datetime.now(timezone.utc)
    try:
        rows = c._mirror_list_candidates(now)
    except Exception as e:
        print(f'[미리 보기] 후보 조회 실패(새 칸 마이그레이션 전이면 정상): {str(e)[:160]}')
        return 1
    if rows is None:
        print('[미리 보기] 학습 기록 조회 실패 — 운영도 이번 실행은 보내지 않는다')
        return 1
    if not rows:
        print('[미리 보기] 후보 0건 — 보낼 목록 없음')
        return 0
    try:
        alerts, prior = c._mirror_fold_pool(now)
    except Exception as e:
        print(f'[미리 보기] 비교군 조회 실패 — 운영도 이번 실행은 보내지 않는다: {str(e)[:160]}')
        return 1
    cands = [{'id': r['id'], 'title': str(r.get('title') or ''), 't': c._v2_ts(r.get('created_at')).timestamp(),
              'now': now.timestamp(), 'row': r} for r in rows]
    lines, to_alert, to_prior = c.mirror_fold(cands, alerts, prior)
    print(f'[미리 보기] 후보 {len(cands)} · 알림 비교군 {len(alerts)} · 앞 목록 줄 {len(prior)} → 줄 {len(lines)}'
          f' (외 {sum(len(x["kids"]) for x in lines)}) · 알림에 접힘 {len(to_alert)} · 앞 줄에 접힘 {len(to_prior)}')
    for cand, a in to_alert[:10]:
        print(f'   ↳ 알림에 접힘: {cand["title"][:50]}  ←  {a.get("title", "")[:50]}')
    for cand, p in to_prior[:10]:
        print(f'   ↳ 앞 줄에 접힘: {cand["title"][:50]}  ←  {p.get("title", "")[:50]}')
    lines = lines[:max_lines]
    if not lines:
        return 0
    _bh, bp, ids = c._mirror_list_blocks(lines)
    total = len(lines)
    head = lambda part: f'🔽 새 기준이 내린 기사 {total}건{part} — 긴급이 맞으면 번호를 누르세요'   # noqa: E731
    sizes = [sum(len(x) + 1 for x in b) for b in bp]
    chunks = c._button_chunks(sizes, len(head(f' ({total}/{total})')) + 1)
    for n, idxs in enumerate(chunks, 1):
        part = f' ({n}/{len(chunks)})' if len(chunks) > 1 else ''
        print('\n' + '─' * 60)
        print('\n'.join([head(part)] + [x for j in idxs for x in bp[j]]))
        print('버튼: ' + ' '.join(f'[⬆ {j + 1}]' + ('' if ids[j] else '(id 없음)') for j in idxs))
    return 0


def main():
    ap = argparse.ArgumentParser(description='mirror 내림 목록 재연·미리 보기 — 보내지 않고 쓰지 않는다')
    ap.add_argument('--fold-file', default=None, help='접기 재연 덤프(기본: 측정 폴더의 fold_m50_inputs.json)')
    ap.add_argument('--live', action='store_true', help='실DB 읽기만 — 지금 운영이 보낼 목록을 화면에')
    ap.add_argument('--max', type=int, default=40, help='--live에서 보일 줄 상한')
    a = ap.parse_args()
    try:
        sys.stdout.reconfigure(encoding='utf-8')
    except Exception:
        pass
    if a.live:
        sys.exit(run_live(a.max))
    path = a.fold_file or DEFAULT_FOLD
    if not os.path.exists(path):
        print(f'[재연] 덤프 없음: {path}')
        sys.exit(2)
    sys.exit(run_fold(path))


if __name__ == '__main__':
    main()
