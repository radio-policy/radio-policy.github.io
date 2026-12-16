# -*- coding: utf-8 -*-
"""
긴급 알림 흐름의 닫힌 고리 재연 — 재보도 내림 R1 켬/끔 비교 · 새 소식 판정 R2 팔 비교
(2026-12-10 운영자 결정 「긴급 = 회사 임팩트 + 새 소식」 — 설계 local_docs/긴급도_임팩트기준_261210/초안_임팩트기준_261210.md §3-4·§6)

무엇을 하나
  한 기간의 긴급 후보 기사를 **수집 실행 단위로, 시간순으로** 흘려 운영 코드 그대로(crawler.suppress_repeat_alerts →
  save_event_links → save_repeat_records → save_repeat_lowering)를 메모리 DB(MemDb) 위에서 돌린다. 앞 실행의 결과(알림으로 나간
  기사·억제 기록·보통으로 내린 저장값·운영자가 그 시각에 한 등급 수정)가 다음 실행의 비교군이 된다 = 닫힌 고리.
  팔(arm)마다 처음부터 다시 흘려 알림 목록을 견준다. **운영 DB에는 아무것도 쓰지 않는다**(--extract만 읽는다).

  팔  base          스위치 전부 off(지금 운영)
      R1            lower on(재보도는 보통으로 저장) — base와 알림 목록·억제 기록이 같아야 한다(설계 §3-4 ⓐ)
      shadow:<팔>   judge shadow — 흐름은 base 그대로, 새 소식 판정만 기록(열린 고리로 R2의 답을 본다)
      R2:<팔>       judge on  ·  R1R2:<팔> = lower on + judge on.   <팔> = urgency_repeat.JUDGE_ARMS(H55·S5·H45T0)

AI 자리(기본 --ai recorded = **API 0회**)
  · ①-2 재보도 대조(news_dedup.match_prior_reports)·② 실행 내 묶기(group_same_event)는 그 기간 운영 기록(alert_suppress_log의
    「[의미판정]·[리마인드]·[리마인드보류]」 / 「[실행내묶음]」 행)을 **되풀이**한다 — 그때 같다고 한 짝이 후보에 있으면 같음, 없으면
    다름. 운영에 기록이 없던 기사(--grades로 새로 긴급이 된 기사)는 「다름」으로 지나가고 그 수를 따로 센다.
    --ai live(--allow-api 필요)면 두 판정기를 실제로 부른다(결과는 out 폴더에 캐시 — 팔끼리·재실행 때 같은 답).
  · R2(urgency_repeat.judge_new)는 **--allow-api가 있을 때만** 실제로 묻는다. 없으면 물을 호출 수·어림 비용만 센다(흐름은 base와 같다).
    답은 out 폴더 judge_cache.jsonl에 쌓인다(같은 팔·같은 판정 글·같은 입력이면 다시 묻지 않는다).

쓰는 법
  py -3.12 tools_urgency_replay.py --extract                      # DB 읽기만 → out/snapshot.json (기본 2026-11-10 ~ 12-11 KST)
  py -3.12 tools_urgency_replay.py                                # = --dry-run. base·R1 재연(API 0) + R2 팔의 호출 수·어림 비용
  py -3.12 tools_urgency_replay.py --arms base,R1,shadow:H55      # 팔 고르기(R2 팔은 --allow-api 없으면 어림만)
  py -3.12 tools_urgency_replay.py --allow-api --arms base,R2:H55,R2:S5 --cap 3     # 실제 판정(운영자 고지 뒤)
  덧붙임: --grades <jsonl>  새 기준문 판정 결과(id·grade[·basis] — tools_urgency_probe V2의 results.jsonl 꼴)로 후보를 다시 고른다
          --meet-ids <파일> 「대표–장차관 만남」으로 볼 기사 id(규칙 M 재연 — 판정기 basis가 없는 옛 기간용)
          --inject <json>   손으로 넣는 기사(설계 §3-4 ⓖ 지정 사례) [{title, created_at, content?, screen_text?, basis?}]
          --from/--to       기간(KST 날짜) — 09-28 회동 같은 다른 기간은 --extract부터 다시(--out을 따로)

읽는 법·한계
  · 후보 = 그 시각의 등급이 긴급인 기사(운영자가 뒤에 고친 기사는 importance_feedback.ai_importance로 되돌려 읽는다) ∧ 발행 24시간 안.
    운영자의 등급 수정은 그 수정 시각에 메모리 DB에 반영한다(내린 기사는 그때부터 비교군에서 빠진다 — 운영과 같다).
  · 실행 = 저장 시각이 RUN_GAP_S초 안에 이어진 후보 묶음.
  · base 재연이 운영 기록과 얼마나 같은지 한 줄로 보여 준다(같지 않은 만큼은 그 뒤 코드가 바뀐 것·되풀이의 한계).
  · **받는 단위(팀·실)별 목록과 발송 직전 재확인(Edge)은 여기서 재연하지 않는다** — 구독자·팀 표를 파일로 뽑지 않으려는 것이고,
    그 둘의 R1 켬/끔 동일성은 시험(tests/test_urgency_repeat.py · tests/subscriber_hold.test.ts)이 본다.
  · --allow-api의 R2 호출은 api_usage에 운영과 같은 표지(urgency_repeat.py:judge_new)로 남는다(host는 이 PC).
"""
import argparse
import contextlib
import functools
import hashlib
import io
import json
import os
import re
import sys
from datetime import datetime, timedelta, timezone

ROOT = os.path.dirname(os.path.abspath(__file__))
OUT_DEFAULT = os.path.join(ROOT, 'local_docs', '긴급도_임팩트기준_261210', 'replay')
KST = timezone(timedelta(hours=9))
FROM_DEFAULT, TO_DEFAULT = '2026-11-10', '2026-12-11'      # KST 날짜(끝은 제외)
SEED_NEWS_DAYS = 8             # 기간 앞 며칠의 기사를 처음 상태로 넣는다(3일 비교군 + 사건 창 7일)
SEED_LOG_DAYS = 11             # 억제 기록(사슬 10일 + 사건 연결 제목 조회 11일)
KEEP_NEWS_DAYS = 13            # 메모리 DB에서 이보다 오래된 기사는 보관함으로 옮긴다(조회 창은 길어야 11일) — 속도용
RUN_GAP_S = 120                # 후보의 저장 시각이 이 초 안에 이어지면 같은 수집 실행
RUN_LAG_S = 5                  # 실행의 「지금」 = 그 실행 마지막 후보의 저장 시각 + 이 초
CONTENT_KEEP = 600             # 스냅숏에 남기는 본문 앞 글자 수(R2 입력 420 · 만남 기관 300)
TOK_PER_CHAR = 1.2             # 한글 어림(탐침 실측 5,564토큰 / 4,807자)
PRICES = (('haiku-5-5', (0.10, 0.50)), ('haiku', (1.0, 5.0)), ('sonnet', (2.0, 10.0)), ('opus', (5.0, 25.0)))   # health_watchdog.PRICES와 같은 값
NEWS_COLS = ('id,url,title,source,created_at,published_at,urgency,importance,origin,event,screen_text,content,summary,'
             'urgency_grader,urgency_v2_basis,urgency_lowered_by,urgency_check_capped,urgency_check_restored_at,urgency_event_of')


# ══════════════════════════════════════════════════════════════════════════════════════════════
#  메모리 DB — supabase-py 쿼리 사슬의 흉내(이 도구와 tests/test_urgency_repeat.py가 같이 쓴다)
# ══════════════════════════════════════════════════════════════════════════════════════════════
@functools.lru_cache(maxsize=400000)
def _ts_of(s: str):
    try:
        t = datetime.fromisoformat(s.replace('Z', '+00:00'))
        return (t if t.tzinfo else t.replace(tzinfo=timezone.utc)).timestamp()
    except ValueError:
        return None


def _key(v):
    """비교·정렬 열쇠 — ISO 시각은 시각으로(오프셋이 달라도), 나머지는 글자·수로. None은 맨 뒤."""
    if v is None:
        return (2, 0.0, '')
    if isinstance(v, str):
        t = _ts_of(v) if len(v) >= 10 and v[4:5] == '-' else None
        return (0, t, '') if t is not None else (1, 0.0, v)
    if isinstance(v, datetime):
        return (0, (v if v.tzinfo else v.replace(tzinfo=timezone.utc)).timestamp(), '')
    return (1, float(v) if isinstance(v, (int, float)) and not isinstance(v, bool) else 0.0, str(v))


def _split_top(expr: str) -> list:
    """쉼표로 나누되 괄호 안은 그대로."""
    out, depth, cur = [], 0, ''
    for ch in expr:
        if ch == '(':
            depth += 1
        elif ch == ')':
            depth -= 1
        if ch == ',' and depth == 0:
            out.append(cur)
            cur = ''
        else:
            cur += ch
    if cur:
        out.append(cur)
    return out


def _parse_cond(part: str) -> tuple:
    """'col.op.val' 또는 'col.not.op.val' → (col, op, val, neg). in은 'col.in.(a,b)'."""
    col, rest = part.split('.', 1)
    neg = rest.startswith('not.')
    if neg:
        rest = rest[4:]
    op, val = rest.split('.', 1)
    if op == 'in':
        val = [x.strip().strip('"') for x in val.strip('()').split(',') if x.strip()]
    return (col, op, val, neg)


def _parse_or(expr: str) -> list:
    """PostgREST or 글 → 대안 목록(대안 = 모두 참이어야 하는 조건들)."""
    alts = []
    for part in _split_top(expr):
        part = part.strip()
        if part.startswith('and(') and part.endswith(')'):
            alts.append([_parse_cond(p.strip()) for p in _split_top(part[4:-1])])
        elif part:
            alts.append([_parse_cond(part)])
    return alts


def _same(x, v) -> bool:
    if isinstance(v, str) and not isinstance(x, str):
        if isinstance(x, bool):
            return v.lower() == ('true' if x else 'false')
        return x is not None and str(x) == v
    return x == v


def _cond(row: dict, col: str, op: str, val) -> bool:
    x = row.get(col)
    if op == 'eq':
        return x is not None and _same(x, val)
    if op == 'neq':
        return x is not None and not _same(x, val)
    if op == 'is':
        if val is None or val == 'null':
            return x is None
        return x is (str(val).lower() == 'true') if isinstance(x, bool) else False
    if op == 'in':
        return x is not None and any(_same(x, v) for v in val)
    if op in ('gt', 'gte', 'lt', 'lte'):
        if x is None:
            return False
        a, b = _key(x), _key(val)
        return {'gt': a > b, 'gte': a >= b, 'lt': a < b, 'lte': a <= b}[op]
    if op in ('like', 'ilike'):
        if x is None:
            return False
        pat = '^' + '.*'.join(re.escape(p) for p in str(val).split('%')) + '$'
        return re.match(pat, str(x), re.S | (re.I if op == 'ilike' else 0)) is not None
    raise ValueError(f'MemDb: 모르는 조건 {op}')


class _Res:
    def __init__(self, data):
        self.data = data


class MemDb:
    """표별 행(dict 목록). select(eq·neq·gt·gte·lt·lte·in_·is_·like·ilike·not_·or_·order·limit·range — 요청당 MAX_ROWS행 상한,
    칸 고르기)·insert·upsert(PK 병합 / ignore_duplicates)·update·delete. 모든 호출을 log에 남긴다.
    clock() = 「지금」(aware datetime) — AUTO 표의 created_at 기본값. fail = {표 이름 | (표, 동작)} — 그 호출은 예외."""
    PK = {'app_config': ('key',), 'news_feed': ('url',), 'subscriber_alert_log': ('audience', 'channel', 'news_id'),
          'importance_feedback': ('news_id', 'team_id'), 'team_urgency': ('news_id', 'team_id')}
    AUTO = ('alert_suppress_log', 'subscriber_queue', 'subscriber_alert_log')
    MAX_ROWS = 1000

    def __init__(self, tables=None, clock=None, fail=()):
        self.tables = {k: [dict(r) for r in v] for k, v in (tables or {}).items()}
        self.clock = clock or (lambda: datetime.now(timezone.utc))
        self.fail = set(fail)
        self.log = []
        self.keep_log = True
        self.seq = 10 ** 6

    def table(self, name):
        return MemQ(self, name)

    def calls(self, name, op=None):
        return [e for e in self.log if e['table'] == name and (op is None or e['op'] == op)]

    def rows(self, name, **key):
        return [r for r in self.tables.get(name, []) if all(r.get(k) == v for k, v in key.items())]


class MemQ:
    def __init__(self, db, name):
        self.db, self.name = db, name
        self.op, self.payload, self.kw, self.cols = 'select', None, {}, '*'
        self.filters, self.orders, self.lim, self.rng, self._neg = [], [], None, None, False

    # ── 조건 ──
    def _add(self, op, col, val):
        self.filters.append((op, col, val, self._neg))
        self._neg = False
        return self

    @property
    def not_(self):
        self._neg = True
        return self

    def select(self, cols='*', **_k):
        self.cols = cols
        return self

    def eq(self, c, v):
        return self._add('eq', c, v)

    def neq(self, c, v):
        return self._add('neq', c, v)

    def gt(self, c, v):
        return self._add('gt', c, v)

    def gte(self, c, v):
        return self._add('gte', c, v)

    def lt(self, c, v):
        return self._add('lt', c, v)

    def lte(self, c, v):
        return self._add('lte', c, v)

    def in_(self, c, vs):
        return self._add('in', c, list(vs))

    def is_(self, c, v):
        return self._add('is', c, v)

    def like(self, c, v):
        return self._add('like', c, v)

    def ilike(self, c, v):
        return self._add('ilike', c, v)

    def or_(self, expr):
        self.filters.append(('or', expr, _parse_or(expr), False))
        return self

    def order(self, c, desc=False):
        self.orders.append((c, desc))
        return self

    def limit(self, n):
        self.lim = n
        return self

    def range(self, lo, hi):
        self.rng = (lo, hi)
        return self

    # ── 동작 ──
    def insert(self, rows):
        self.op, self.payload = 'insert', [dict(r) for r in (rows if isinstance(rows, list) else [rows])]
        return self

    def upsert(self, rows, **kw):
        self.op, self.payload, self.kw = 'upsert', [dict(r) for r in (rows if isinstance(rows, list) else [rows])], dict(kw)
        return self

    def update(self, vals):
        self.op, self.payload = 'update', dict(vals)
        return self

    def delete(self):
        self.op = 'delete'
        return self

    def _ok(self, r) -> bool:
        for op, col, val, neg in self.filters:
            if op == 'or':
                hit = any(all(_cond(r, c, o, v) != n for c, o, v, n in alt) for alt in val)
            else:
                hit = _cond(r, col, op, val)
            if hit == neg:
                return False
        return True

    def _new(self, r) -> dict:
        new = dict(r)
        if self.name in MemDb.AUTO:
            self.db.seq += 1
            new.setdefault('id', self.db.seq)
            new.setdefault('created_at', self.db.clock().astimezone(timezone.utc).isoformat())
        return new

    def execute(self):
        db = self.db
        if db.keep_log:
            db.log.append({'table': self.name, 'op': self.op, 'rows': self.payload, 'kw': self.kw, 'cols': self.cols,
                           'filters': list(self.filters), 'orders': list(self.orders), 'limit': self.lim, 'range': self.rng})
        if self.name in db.fail or (self.name, self.op) in db.fail:
            raise RuntimeError(f'{self.name} {self.op} down')
        rows = db.tables.setdefault(self.name, [])
        if self.op == 'insert':
            out = [self._new(r) for r in self.payload]
            rows.extend(out)
            return _Res([dict(r) for r in out])
        if self.op == 'upsert':
            pk = tuple(c.strip() for c in self.kw['on_conflict'].split(',')) if self.kw.get('on_conflict') \
                else MemDb.PK[self.name]
            out = []
            for r in self.payload:
                cur = next((x for x in rows if all(x.get(k) == r.get(k) for k in pk)), None)
                if cur is None:
                    new = self._new(r)
                    rows.append(new)
                    out.append(dict(new))
                elif not self.kw.get('ignore_duplicates'):
                    cur.update(r)
                    out.append(dict(cur))
            return _Res(out)
        if self.op == 'update':
            hit = [r for r in rows if self._ok(r)]
            for r in hit:
                r.update(self.payload)
            return _Res([dict(r) for r in hit])
        if self.op == 'delete':
            gone = [r for r in rows if self._ok(r)]
            db.tables[self.name] = [r for r in rows if not self._ok(r)]
            return _Res([dict(r) for r in gone])
        got = [r for r in rows if self._ok(r)]
        for c, desc in reversed(self.orders):
            got.sort(key=lambda r: _key(r.get(c)), reverse=desc)
        if self.rng:
            got = got[self.rng[0]:self.rng[1] + 1]
        if self.lim is not None:
            got = got[:self.lim]
        got = got[:MemDb.MAX_ROWS]
        if self.cols.strip() == '*':
            return _Res([dict(r) for r in got])
        cols = [c.strip() for c in self.cols.split(',') if c.strip()]
        return _Res([{c: r.get(c) for c in cols} for r in got])


# ══════════════════════════════════════════════════════════════════════════════════════════════
#  스냅숏 — DB 읽기만
# ══════════════════════════════════════════════════════════════════════════════════════════════
def _kst_day(s: str) -> datetime:
    return datetime.fromisoformat(s).replace(tzinfo=KST) if 'T' not in s else datetime.fromisoformat(s)


def _iso(t: datetime) -> str:
    return t.astimezone(timezone.utc).isoformat()


def _pages(make, page=1000) -> list:
    out, lo = [], 0
    while True:
        data = make().range(lo, lo + page - 1).execute().data or []
        out.extend(data)
        if len(data) < page:
            return out
        lo += page


def extract(a) -> str:
    """기간의 기사·사람 수정·억제 기록·공통 긴급 큐를 읽어 snapshot.json으로(읽기만, AI 0). 구독자·팀 표는 읽지 않는다."""
    import crawler
    sb = crawler.sb
    t0, t1 = _kst_day(a.from_), _kst_day(a.to)
    seed_news, seed_log = _iso(t0 - timedelta(days=SEED_NEWS_DAYS)), _iso(t0 - timedelta(days=SEED_LOG_DAYS))
    end = _iso(t1)
    news = _pages(lambda: sb.table('news_feed').select(NEWS_COLS).gte('created_at', seed_news).lt('created_at', end)
                  .is_('origin', 'null').order('created_at').order('id'))
    for r in news:
        r['content'] = (r.get('content') or '')[:CONTENT_KEEP]
        r['summary'] = (r.get('summary') or '')[:CONTENT_KEEP]
    ids = {r['id'] for r in news}
    fb = _pages(lambda: sb.table('importance_feedback').select('news_id,ai_importance,user_importance,created_at,updated_at')
                .is_('team_id', 'null').gte('created_at', seed_news).order('created_at').order('news_id'))
    fb = [r for r in fb if r.get('news_id') in ids]
    log = _pages(lambda: sb.table('alert_suppress_log')
                 .select('id,article_url,article_title,matched_title,shared_keywords,created_at')
                 .gte('created_at', seed_log).lt('created_at', end).order('created_at').order('id'))
    queue = _pages(lambda: sb.table('subscriber_queue').select('id,news_url,created_at').eq('topic', 'urgent')
                   .gte('created_at', seed_news).lt('created_at', end).order('created_at').order('id'))
    snap = {'v': 1, 'from': _iso(t0), 'to': end, 'extracted_at': _iso(datetime.now(timezone.utc)),
            'news': news, 'feedback': fb, 'suppress_log': log, 'queue': queue}
    os.makedirs(a.out, exist_ok=True)
    path = os.path.join(a.out, 'snapshot.json')
    with open(path, 'w', encoding='utf-8') as f:
        json.dump(snap, f, ensure_ascii=False)
    print(f'[스냅숏] 기사 {len(news)} · 사람 수정 {len(fb)} · 억제 기록 {len(log)} · 공통 긴급 큐 {len(queue)}행 → {path}')
    return path


def load_snapshot(a) -> dict:
    path = a.snapshot or os.path.join(a.out, 'snapshot.json')
    if not os.path.exists(path):
        raise SystemExit(f'스냅숏이 없다: {path}\n  먼저  py -3.12 tools_urgency_replay.py --extract  (DB 읽기만, AI 0)')
    with open(path, encoding='utf-8') as f:
        return json.load(f)


# ══════════════════════════════════════════════════════════════════════════════════════════════
#  흐름 만들기 — 그 시각의 등급 · 운영자 수정 · 실행
# ══════════════════════════════════════════════════════════════════════════════════════════════
def load_grades(path: str) -> dict:
    """--grades: {id: {'grade', 'basis'}} — jsonl(줄마다 id·grade[·basis]) 또는 json(목록·dict). 등급이 None인 줄(판정 실패)은 뺀다."""
    out = {}
    if not path:
        return out
    with open(path, encoding='utf-8') as f:
        text = f.read().strip()
    try:
        d = json.loads(text)
        if isinstance(d, list):
            rows = d
        elif 'id' in d:
            rows = [d]
        else:
            rows = [dict(v, id=k) for k, v in d.items() if isinstance(v, dict)]
    except ValueError:                                 # jsonl
        rows = [json.loads(ln) for ln in text.splitlines() if ln.strip()]
    for r in rows:
        if r.get('id') and r.get('grade') in ('긴급', '보통', '참고'):
            out[str(r['id'])] = {'grade': r['grade'], 'basis': r.get('basis')}
    return out


def build_flow(snap: dict, grades: dict = None, meet_ids=(), inject=()) -> dict:
    """스냅숏 → {'news': 저장 시각순 기사(g0·edits·cand 붙임), 'runs': [{'at', 'ids'}], 'op': {id: 'lowered'|'kept'}, …}."""
    import crawler
    grades, meet_ids = grades or {}, set(meet_ids or ())
    t_from, t_to = _key(snap['from'])[1], _key(snap['to'])[1]
    fb_by = {}
    for r in snap.get('feedback') or []:
        fb_by[r['news_id']] = r                       # 같은 기사에 여러 줄이면 마지막(created_at 오름차순으로 읽었다)
    news = [dict(r) for r in snap['news']]
    for k, r in enumerate(inject or []):
        news.append({'id': f'inject-{k}', 'url': f'replay://inject/{k}', 'title': r['title'], 'source': r.get('source') or '손으로 넣음',
                     'created_at': r['created_at'], 'published_at': r.get('published_at') or r['created_at'],
                     'urgency': r.get('urgency') or '긴급', 'importance': None, 'origin': None, 'event': r.get('event') or '',
                     'screen_text': r.get('screen_text') or '', 'content': r.get('content') or '', 'summary': '',
                     'urgency_grader': 'v2' if r.get('basis') else None, 'urgency_v2_basis': r.get('basis'),
                     'urgency_lowered_by': None, 'urgency_check_capped': None, 'urgency_check_restored_at': None,
                     'urgency_event_of': None, '_inject': True})
    by_id = {r['id']: r for r in news}
    op, unknown_event = {}, 0
    for r in news:
        stored, fb, edits = r.get('urgency'), fb_by.get(r['id']), []
        g0 = stored
        if fb:
            g0 = fb.get('ai_importance') or stored
            t = fb.get('updated_at') or fb.get('created_at')
            if fb.get('user_importance') and t:
                edits.append((t, fb['user_importance']))
            if fb.get('ai_importance') == '긴급' and fb.get('user_importance') in ('보통', '참고'):
                op[r['id']] = 'lowered'
        elif r.get('urgency_lowered_by') == 'operator-event' and stored in ('보통', '참고'):
            g0 = '긴급'                                # 운영자 「같은 사건 전부 내리기」 — 내린 시각은 원인 기사의 수정 시각으로 본다
            cause = fb_by.get(r.get('urgency_event_of'))
            t = cause and (cause.get('updated_at') or cause.get('created_at'))
            if t:
                edits.append((t, stored))
            else:
                unknown_event += 1
            op[r['id']] = 'lowered'
        elif r.get('urgency_lowered_by') == 'repeat' and stored == '보통':
            g0 = '긴급'                                # R1이 켜진 뒤에 뽑은 스냅숏 — 내리기 전 등급에서 시작
        g = grades.get(str(r['id']))
        if g:                                          # 새 기준문의 판정으로 바꿔 읽는다(운영자 수정은 그 시각에 그대로 반영)
            g0 = g['grade']
            if g.get('basis'):
                r['urgency_grader'], r['urgency_v2_basis'] = 'v2', g['basis']
        if r['id'] in meet_ids:
            r['urgency_grader'], r['urgency_v2_basis'] = 'v2', crawler.URGENCY_V2_MEET
        r['_g0'], r['_edits'], r['_t'] = g0, edits, _key(r['created_at'])[1]
        r['_cand'] = False
    news.sort(key=lambda r: (r['_t'], str(r['id'])))
    cands = []
    for r in news:
        if r['_g0'] != '긴급' or not (t_from <= r['_t'] < t_to):
            continue
        pub = _key(r.get('published_at'))[1] if r.get('published_at') else None
        if pub is None or pub < r['_t'] - 86400:      # 발행 24시간이 넘은 긴급은 알림 후보가 아니다(crawler.main)
            continue
        r['_cand'] = True
        cands.append(r)
        op.setdefault(r['id'], 'kept')
    runs = []
    for r in cands:
        if runs and r['_t'] - runs[-1]['last'] <= RUN_GAP_S:
            runs[-1]['ids'].append(r['id'])
            runs[-1]['last'] = r['_t']
        else:
            runs.append({'ids': [r['id']], 'last': r['_t']})
    # 같은 실행에 저장된 기사는 저장 시각이 같아 순서를 모른다 → 운영의 '[실행내묶음]' 기록에 남은 대표를 맨 앞에(나머지는 그대로).
    # 실행 안 순서가 대표를 정하므로(crawler.cluster_star) 이것이 없으면 대표가 뒤바뀌고 ①-2 되풀이가 짝을 놓친다(재검토 M1, 12-11).
    heads = recorded_verdicts(snap)['run']
    for run in runs:
        ts = {by_id[i].get('title') or '' for i in run['ids']}
        hs = {heads[t] for t in ts if t in heads}
        run['ids'].sort(key=lambda i: 0 if (by_id[i].get('title') or '') in hs else 1)
    for run in runs:
        run['at'] = datetime.fromtimestamp(run['last'] + RUN_LAG_S, timezone.utc)
    edits = sorted(((_key(t)[1], r['id'], g) for r in news for t, g in r['_edits'] if _key(t)[1] is not None))
    return {'news': news, 'by_id': by_id, 'runs': runs, 'edits': edits, 'op': {k: v for k, v in op.items() if by_id[k]['_cand']},
            't_from': t_from, 't_to': t_to, 'unknown_event': unknown_event, 'n_cand': len(cands)}


def recorded_verdicts(snap: dict) -> dict:
    """그 기간 운영 기록 → 되풀이할 판정. sem {기사 제목: {그때 같다고 한 기사 제목}}, run {묶인 기사 제목: 대표 제목},
    sup_urls = 알림으로 나가지 않은 기사 url(「[리마인드]」 = 나간 기사는 뺀다)."""
    t_from = _key(snap['from'])[1]
    sem, run, sup_urls = {}, {}, set()
    for r in snap.get('suppress_log') or []:
        if _key(r.get('created_at'))[1] is None or _key(r['created_at'])[1] < t_from:
            continue
        mark, t, m = str(r.get('shared_keywords') or ''), r.get('article_title') or '', r.get('matched_title') or ''
        if not mark.startswith('[리마인드]'):
            sup_urls.add(r.get('article_url'))
        if mark.startswith(('[의미판정]', '[리마인드]', '[리마인드보류]')) and t and m:
            sem.setdefault(t, set()).add(m)
        elif mark.startswith('[실행내묶음]') and t and m:
            run[t] = m
    return {'sem': sem, 'run': run, 'sup_urls': sup_urls}


# ══════════════════════════════════════════════════════════════════════════════════════════════
#  팔 하나 재연
# ══════════════════════════════════════════════════════════════════════════════════════════════
def parse_arm(name: str) -> dict:
    import urgency_repeat
    kind, _, jarm = name.partition(':')
    sw = {'base': ('off', 'off'), 'R1': ('on', 'off'), 'shadow': ('off', 'shadow'), 'R2': ('off', 'on'),
          'R1R2': ('on', 'on')}.get(kind)
    if sw is None:
        raise SystemExit(f'모르는 팔: {name} (base · R1 · shadow:<팔> · R2:<팔> · R1R2:<팔>)')
    if sw[1] != 'off':
        jarm = jarm or urgency_repeat.JUDGE_ARM
        if jarm not in urgency_repeat.JUDGE_ARMS:
            raise SystemExit(f'모르는 판정 팔: {jarm} ({", ".join(urgency_repeat.JUDGE_ARMS)})')
    elif jarm:
        raise SystemExit(f'{kind} 팔에는 판정 팔을 붙이지 않는다: {name}')
    return {'name': name, 'lower': sw[0], 'judge': sw[1], 'jarm': jarm or None}


def _price(model: str) -> tuple:
    return next((v for k, v in PRICES if k in model), PRICES[2][1])


class _Cache:
    """jsonl 캐시(열쇠 → 값). 같은 열쇠는 마지막 줄."""

    def __init__(self, path):
        self.path, self.d = path, {}
        if path and os.path.exists(path):
            with open(path, encoding='utf-8') as f:
                for ln in f:
                    if ln.strip():
                        r = json.loads(ln)
                        self.d[r['k']] = r['v']

    def get(self, k):
        return self.d.get(k)

    def has(self, k):
        return k in self.d

    def put(self, k, v):
        self.d[k] = v
        if self.path:
            with open(self.path, 'a', encoding='utf-8') as f:
                f.write(json.dumps({'k': k, 'v': v}, ensure_ascii=False) + '\n')


def run_arm(flow: dict, snap: dict, arm: dict, rec: dict, a, stats: dict) -> dict:
    """팔 하나를 처음부터 끝까지. 반환 {'alerts', 'sup', 'r2', 'lowered', 'calls', …}. 운영 DB·전화·API(dry)는 건드리지 않는다."""
    import anthropic
    import crawler
    import news_dedup
    import notify
    import urgency_repeat

    now = [datetime.fromtimestamp(flow['t_from'], timezone.utc)]

    class _Frozen(datetime):                         # 수집기의 「지금」을 그 실행 시각으로 — crawler.datetime만 이것으로 바꾼다
        @classmethod
        def now(cls, tz=None):
            return cls.fromtimestamp(now[0].timestamp(), tz) if tz else cls.fromtimestamp(now[0].timestamp())

    db = MemDb(clock=lambda: now[0])
    db.keep_log = False
    t_from = flow['t_from']
    db.tables['alert_suppress_log'] = [dict(r) for r in snap.get('suppress_log') or [] if (_key(r.get('created_at'))[1] or 0) < t_from]
    db.tables['subscriber_queue'] = [{'id': r.get('id'), 'topic': 'urgent', 'news_url': r.get('news_url'), 'created_at': r.get('created_at')}
                                     for r in snap.get('queue') or [] if (_key(r.get('created_at'))[1] or 0) < t_from]
    db.tables['news_feed'], db.tables['importance_feedback'] = [], []
    live = {}                                        # id → 메모리 DB의 그 행(같은 dict)
    archive, log_archive = [], []
    pos = {'news': 0, 'edit': 0}
    fb_by = {}
    for r in snap.get('feedback') or []:
        fb_by[r['news_id']] = r

    def feed(until: float):
        """그 시각까지의 기사 저장·운영자 수정을 메모리 DB에 반영."""
        news, edits = flow['news'], flow['edits']
        while pos['news'] < len(news) and news[pos['news']]['_t'] <= until:
            r = news[pos['news']]
            pos['news'] += 1
            row = {k: v for k, v in r.items() if not k.startswith('_')}
            row['urgency'] = r['_g0']
            row['importance'] = None
            if row.get('urgency_lowered_by') in ('operator-event', 'repeat'):
                row['urgency_lowered_by'] = None     # 그 내림은 흐름 안에서(운영자 수정·R1) 다시 일어난다
            row['urgency_event_of'] = None           # 사건 연결 칸은 재연이 다시 적는다
            row['urgency_check_restored_at'] = None
            db.tables['news_feed'].append(row)
            live[r['id']] = row
        while pos['edit'] < len(edits) and edits[pos['edit']][0] <= until:
            _t, nid, g = edits[pos['edit']]
            pos['edit'] += 1
            row = live.get(nid)
            if row is None:
                continue
            row['urgency'], row['importance'] = g, g
            f = fb_by.get(nid)
            db.tables['importance_feedback'].append({'news_id': nid, 'team_id': None, 'ai_importance': (f or {}).get('ai_importance'),
                                                     'user_importance': g, 'created_at': (f or {}).get('created_at')})
        cut = until - KEEP_NEWS_DAYS * 86400
        if db.tables['news_feed'] and _key(db.tables['news_feed'][0]['created_at'])[1] < cut - 86400:
            keep = [r for r in db.tables['news_feed'] if _key(r['created_at'])[1] >= cut]
            archive.extend(r for r in db.tables['news_feed'] if _key(r['created_at'])[1] < cut)
            db.tables['news_feed'] = keep
            log_archive.extend(r for r in db.tables['alert_suppress_log'] if _key(r['created_at'])[1] < cut)
            db.tables['alert_suppress_log'] = [r for r in db.tables['alert_suppress_log'] if _key(r['created_at'])[1] >= cut]
            db.tables['subscriber_queue'] = [r for r in db.tables['subscriber_queue'] if _key(r['created_at'])[1] >= cut]

    # ── AI 자리 ──
    def rec_match(new_items, prior_items, timeout=None, max_retries=None, counter=None):
        if not new_items or not prior_items:
            return None
        out = []
        for n in new_items:
            want = rec['sem'].get(n.get('title') or '')
            j = next((k for k, p in enumerate(prior_items) if want and p.get('title') in want), None)
            stats['match_hit' if j is not None else ('match_miss' if want else 'match_none')] += 1
            out.append(j)
        return out

    def rec_group(titles, timeout=None, max_retries=None, counter=None):
        if len(titles) < 2:
            return None
        root = list(range(len(titles)))

        def find(i):
            while root[i] != i:
                root[i] = root[root[i]]
                i = root[i]
            return i
        head = [rec['run'].get(t) for t in titles]
        for i in range(len(titles)):
            for j in range(i + 1, len(titles)):
                if head[i] == titles[j] or head[j] == titles[i] or (head[i] and head[i] == head[j]):
                    root[find(j)] = find(i)
        order, groups = [], {}
        for i in range(len(titles)):
            k = find(i)
            if k not in groups:
                groups[k] = []
                order.append(k)
            groups[k].append(i)
        return [groups[k] for k in order]

    jsys = urgency_repeat.judge_text() or ''
    jcache = a._judge_cache
    real_judge = urgency_repeat.judge_new
    calls = {'asked': 0, 'cached': 0, 'planned': 0, 'chars': 0}

    def judge(article, cands, api_key, arm_name=None, timeout=urgency_repeat.JUDGE_TIMEOUT_S):
        cands = list(cands or [])[:urgency_repeat.CAND_MAX]
        if not cands or not jsys:
            return {'ok': False, 'verdict': 'new', 'same_as': None, 'what': '', 'why': 'nocand' if not cands else 'unavailable'}
        um = urgency_repeat.judge_user_msg(article, cands)
        k = hashlib.sha1('\x00'.join([arm['jarm'], urgency_repeat.JUDGE_SHA256, um]).encode('utf-8')).hexdigest()
        if jcache.has(k):
            calls['cached'] += 1
            return dict(jcache.get(k))
        if not a.allow_api:
            calls['planned'] += 1
            calls['chars'] += len(jsys) + len(um) + 500
            return {'ok': False, 'verdict': 'new', 'same_as': None, 'what': '', 'why': 'dry'}
        calls['asked'] += 1
        res = real_judge(article, cands, a._api_key, arm=arm['jarm'], timeout=timeout)
        if res.get('ok'):
            jcache.put(k, {x: res.get(x) for x in ('ok', 'verdict', 'same_as', 'what')})
        return res

    def refuse(*_a, **_k):
        raise RuntimeError('재연(API 0 구간)에서 Anthropic 호출이 일어나려 했다 — 막음')

    out = {'arm': arm['name'], 'alerts': [], 'r2': [], 'runs': len(flow['runs'])}
    buf = io.StringIO()
    keep = {n: getattr(crawler, n) for n in ('sb', 'datetime', 'ANTHROPIC_API_KEY', '_match_prior_memo', '_group_same_event_memo')}
    keep_mode, keep_ins = crawler._REPEAT_MODE[0], dict(crawler._INSERTED_IDS)
    keep_judge, keep_client, keep_send = urgency_repeat.judge_new, anthropic.Anthropic, notify.send_telegram
    keep_nd = (news_dedup.match_prior_reports, news_dedup.group_same_event)
    live_ai = a.ai == 'live'
    try:
        crawler.sb, crawler.datetime = db, _Frozen
        crawler.ANTHROPIC_API_KEY = a._api_key if (a.allow_api and (live_ai or arm['judge'] != 'off')) else 'replay-dry'
        urgency_repeat.judge_new = judge
        notify.send_telegram = lambda *_a, **_k: True
        if live_ai:
            mcache, gcache = a._match_cache, a._group_cache

            def live_match(new_items, prior_items, api_key, *x, **kw):
                k = hashlib.sha1(json.dumps([[n.get('title'), n.get('event'), n.get('snip')] for n in new_items]
                                            + [[p.get('title'), p.get('event'), p.get('snip')] for p in prior_items],
                                            ensure_ascii=False).encode('utf-8')).hexdigest()
                if not mcache.has(k):
                    stats['match_live'] += 1
                    mcache.put(k, keep_nd[0](new_items, prior_items, a._api_key))
                return mcache.get(k)

            def live_group(titles, api_key, *x, **kw):
                k = hashlib.sha1(json.dumps(list(titles), ensure_ascii=False).encode('utf-8')).hexdigest()
                if not gcache.has(k):
                    stats['group_live'] += 1
                    gcache.put(k, keep_nd[1](titles, a._api_key))
                return gcache.get(k)
            news_dedup.match_prior_reports, news_dedup.group_same_event = live_match, live_group
        else:
            crawler._match_prior_memo, crawler._group_same_event_memo = rec_match, rec_group
            news_dedup.match_prior_reports, news_dedup.group_same_event = refuse, refuse
        if not a.allow_api:
            anthropic.Anthropic = refuse
        for k, run in enumerate(flow['runs']):
            now[0] = run['at']
            feed(run['at'].timestamp())
            items = []
            for nid in run['ids']:
                r = flow['by_id'][nid]
                items.append({'title': r.get('title') or '', 'url': r.get('url') or '', 'source': r.get('source') or '',
                              'urgency': '긴급', 'published_at': r.get('published_at'), 'event': r.get('event') or '',
                              'screen_text': r.get('screen_text') or '', 'content': r.get('content') or '',
                              'summary': r.get('summary') or '', 'urgency_grader': r.get('urgency_grader'),
                              'urgency_v2_basis': r.get('urgency_v2_basis')})
            crawler._REPEAT_MODE[0] = {'lower': arm['lower'], 'judge': arm['judge']}
            crawler._REPEAT_RESULTS.clear()
            crawler._REPEAT_FAILS[0] = 0
            crawler._REPEAT_COLS_OK[0] = True
            crawler._GROUP_MEMO.clear()
            crawler._MATCH_MEMO.clear()
            crawler._INSERTED_IDS.clear()
            crawler._INSERTED_IDS.update({flow['by_id'][nid]['url']: nid for nid in run['ids']})
            with contextlib.redirect_stdout(buf):
                reps = crawler.suppress_repeat_alerts(items)
                if reps:
                    db.table('subscriber_queue').insert([{'topic': 'urgent', 'news_url': r.get('url')} for r in reps]).execute()
                crawler.save_event_links()
                crawler.save_repeat_records()
                crawler.save_repeat_lowering()
            for r in reps:
                out['alerts'].append({'run': k, 'at': run['at'].isoformat(), 'url': r.get('url'), 'title': r.get('title'),
                                      'remind': r.get('_remind') or '', 'related': r.get('_related') or 0})
            for r in crawler._REPEAT_RESULTS:
                out['r2'].append(dict(r, run=k, at=run['at'].isoformat()))
    finally:
        for n, v in keep.items():
            setattr(crawler, n, v)
        crawler._REPEAT_MODE[0] = keep_mode
        crawler._REPEAT_RESULTS.clear()
        crawler._INSERTED_IDS.clear()
        crawler._INSERTED_IDS.update(keep_ins)
        urgency_repeat.judge_new, anthropic.Anthropic, notify.send_telegram = keep_judge, keep_client, keep_send
        news_dedup.match_prior_reports, news_dedup.group_same_event = keep_nd
    all_news = archive + db.tables['news_feed']
    out['sup'] = [{'url': r.get('article_url'), 'title': r.get('article_title'), 'matched': r.get('matched_title'),
                   'mark': r.get('shared_keywords')}
                  for r in sorted(log_archive + db.tables['alert_suppress_log'],
                                  key=lambda r: (_key(r['created_at']), r.get('id') or 0))
                  if (_key(r['created_at'])[1] or 0) >= t_from]
    out['lowered'] = sorted(r['url'] for r in all_news if r.get('urgency_lowered_by') == 'repeat')
    out['linked'] = sum(1 for r in all_news if r.get('urgency_event_of'))
    out['calls'] = calls
    out['log'] = buf.getvalue()
    return out


# ══════════════════════════════════════════════════════════════════════════════════════════════
#  견주기·보고
# ══════════════════════════════════════════════════════════════════════════════════════════════
def alert_key(res: dict) -> list:
    return [(x['run'], x['url'], x['remind'], x['related']) for x in res['alerts']]


def sup_key(res: dict) -> list:
    return [(x['url'], x['matched'], x['mark']) for x in res['sup']]


def diff_lists(a: list, b: list) -> tuple:
    """(a에만, b에만) — 순서 있는 목록의 다중집합 차."""
    from collections import Counter
    ca, cb = Counter(a), Counter(b)
    return list((ca - cb).elements()), list((cb - ca).elements())


def report(flow: dict, rec: dict, results: list, a) -> dict:
    by_url = {r['url']: r for r in flow['news']}
    op_url = {flow['by_id'][i]['url']: v for i, v in flow['op'].items()}
    n_low = sum(1 for v in op_url.values() if v == 'lowered')
    print(f"\n기간 {a.from_} ~ {a.to}(KST, 끝 제외) · 긴급 후보 {flow['n_cand']}건(운영자 내림 {n_low} · 남김 {flow['n_cand'] - n_low})"
          f" · 수집 실행 {len(flow['runs'])}번")
    if flow['unknown_event']:
        print(f"  ※ 운영자 묶음 내림 {flow['unknown_event']}건은 내린 시각을 몰라 끝까지 긴급으로 두었다")
    summary = {'n_cand': flow['n_cand'], 'n_lowered': n_low, 'runs': len(flow['runs']), 'arms': {}}
    base = next((r for r in results if r['arm'] == 'base'), None)
    if base:                                        # base 재연 대 운영 기록
        cand_urls = {flow['by_id'][i]['url'] for run in flow['runs'] for i in run['ids']}
        rsup = {x['url'] for x in base['sup'] if not str(x['mark']).startswith('[리마인드]')} & cand_urls
        psup = rec['sup_urls'] & cand_urls
        print(f"  base 재연 대 운영 기록 — 알림 안 나간 기사: 둘 다 {len(rsup & psup)} · 재연만 {len(rsup - psup)} · 운영만 {len(psup - rsup)}"
              f" (되풀이 판정: 짝 있음 {a._stats['match_hit']} · 짝이 후보 밖 {a._stats['match_miss']} · 기록 없음 {a._stats['match_none']})")
        summary['base_vs_prod'] = {'both': len(rsup & psup), 'replay_only': len(rsup - psup), 'prod_only': len(psup - rsup)}
    for res in results:
        al = res['alerts']
        low = sum(1 for x in al if op_url.get(x['url']) == 'lowered')
        line = (f"\n[{res['arm']}] 알림 {len(al)}건(🔁 {sum(1 for x in al if x['remind'])}) — 그중 운영자가 내린 기사 {low} · 남긴 기사 {len(al) - low}"
                f" · 억제 기록 {len(res['sup'])}행 · 보통으로 내려 저장 {len(res['lowered'])}건 · 사건 연결 {res['linked']}건")
        print(line)
        info = {'alerts': len(al), 'alerts_lowered': low, 'sup_rows': len(res['sup']), 'lowered': len(res['lowered'])}
        if base and res is not base:
            only_b, only_r = diff_lists(alert_key(base), alert_key(res))
            sb_, sr_ = diff_lists(sup_key(base), sup_key(res))
            same = not only_b and not only_r
            print(f"  base와 알림 목록 {'같음' if same else '다름'}"
                  + ('' if same else f' — base에만 {len(only_b)} · 이 팔에만 {len(only_r)}')
                  + f" · 억제 기록 {'같음' if not sb_ and not sr_ else f'다름(base에만 {len(sb_)} · 이 팔에만 {len(sr_)})'}")
            info.update(same_alerts=same, base_only=len(only_b), arm_only=len(only_r), same_sup=not sb_ and not sr_)
            for tag, lst in (('base에만', only_b), ('이 팔에만', only_r)):
                for run, url, remind, _rel in lst[:a.show]:
                    t = (by_url.get(url) or {}).get('title') or url
                    print(f"    {tag} · 실행 {run} · {'🔁 ' if remind else ''}{t[:70]} [{op_url.get(url, '-')}]")
        c = res['calls']
        if res['r2'] or c['planned'] or c['asked'] or c['cached']:
            rep = [x for x in res['r2'] if x['verdict'] == 'repeat']
            meet = [x for x in res['r2'] if x['verdict'] == 'meet' and x.get('of_title')]
            new = [x for x in res['r2'] if x['verdict'] == 'new']
            rl = sum(1 for x in rep if op_url.get(x['url']) == 'lowered')
            print(f"  새 소식 판정 — 물음 {c['asked']} · 캐시 {c['cached']} · (dry) 물을 호출 {c['planned']} → new {len(new)} · repeat {len(rep)}"
                  f"(운영자가 내린 기사 {rl} · 남긴 기사 {len(rep) - rl}) · 만남 묶음 {len(meet)}")
            info.update(asked=c['asked'], cached=c['cached'], planned=c['planned'], repeat=len(rep), repeat_lowered=rl,
                        new=len(new), meet=len(meet))
            if c['planned']:
                import urgency_repeat
                pin, pout = _price(urgency_repeat.JUDGE_ARMS[next(x for x in a._arms if x['name'] == res['arm'])['jarm']]['model'])
                est = (c['chars'] * TOK_PER_CHAR * pin + c['planned'] * 60 * pout) / 1e6
                print(f"  ※ --allow-api가 없어 묻지 않았다 — 어림 비용 ≈ ${est:.2f}(입력 {int(c['chars'] * TOK_PER_CHAR):,}토큰 · 호출 {c['planned']}). "
                      '켠 팔은 답에 따라 뒤 흐름이 달라져 호출 수가 조금 달라진다')
                info['est_usd'] = round(est, 3)
            for x in (rep + meet)[:a.show]:
                print(f"    ♻️ {x['title'][:60]} ← {x['of_title'][:50]} ({x.get('what') or x['verdict']}) [{op_url.get(x['url'], '-')}]")
        summary['arms'][res['arm']] = info
    return summary


def main() -> int:
    sys.stdout.reconfigure(encoding='utf-8')
    ap = argparse.ArgumentParser(description='긴급 알림 닫힌 고리 재연 — R1 켬/끔 · R2 팔 비교(기본 API 0회)')
    ap.add_argument('--dry-run', action='store_true', help='기본 — API 0회(R2 팔은 호출 수·어림 비용만)')
    ap.add_argument('--allow-api', action='store_true', help='R2 판정(·--ai live)을 실제로 부른다(비용 발생, 운영자 고지 뒤)')
    ap.add_argument('--extract', action='store_true', help='DB에서 스냅숏을 뽑는다(읽기만, AI 0)')
    ap.add_argument('--from', dest='from_', default='', help=f'기간 시작(KST 날짜, 포함) — 기본 {FROM_DEFAULT}(재연은 스냅숏의 기간)')
    ap.add_argument('--to', default='', help=f'기간 끝(KST 날짜, 제외) — 기본 {TO_DEFAULT}(재연은 스냅숏의 기간)')
    ap.add_argument('--out', default=OUT_DEFAULT)
    ap.add_argument('--snapshot', default='', help='스냅숏 파일(기본 out/snapshot.json)')
    ap.add_argument('--arms', default='base,R1,shadow:H55', help='쉼표로: base · R1 · shadow:<팔> · R2:<팔> · R1R2:<팔>')
    ap.add_argument('--ai', default='recorded', choices=['recorded', 'live'],
                    help='①-2 대조·② 묶기: recorded = 운영 기록 되풀이(API 0) / live = 실제 호출(--allow-api 필요, 캐시)')
    ap.add_argument('--grades', default='', help='새 기준문 판정 결과(jsonl·json — id·grade[·basis])로 후보를 다시 고른다')
    ap.add_argument('--meet-ids', default='', help='만남 기사 id 파일(쉼표·줄바꿈)')
    ap.add_argument('--inject', default='', help='손으로 넣는 기사 json 목록')
    ap.add_argument('--cap', type=float, default=5.0, help='--allow-api 한 번의 어림 비용 상한($)')
    ap.add_argument('--show', type=int, default=20, help='차이·재보도 판정을 몇 줄까지 보일지')
    ap.add_argument('--verbose', action='store_true', help='팔마다 수집기 로그 줄을 파일로 남긴다(out/log_<팔>.txt)')
    a = ap.parse_args()
    if a.dry_run and a.allow_api:
        raise SystemExit('--dry-run과 --allow-api를 함께 줄 수 없다')
    if a.ai == 'live' and not a.allow_api:
        raise SystemExit('--ai live는 실제 호출이다 — --allow-api가 있어야 한다(운영자 고지 뒤)')
    for k in ('HTTP_PROXY', 'HTTPS_PROXY', 'http_proxy', 'https_proxy'):     # 세션 셸의 사내 프록시 변수(SSL 실패)
        os.environ.pop(k, None)
    if a.extract:
        a.from_, a.to = a.from_ or FROM_DEFAULT, a.to or TO_DEFAULT
        extract(a)
        return 0
    snap = load_snapshot(a)
    # 기간 — 주지 않으면 스냅숏의 기간, 주면 그 안의 더 좁은 구간(스냅숏 밖은 기사가 없다)
    a.from_ = a.from_ or datetime.fromisoformat(snap['from']).astimezone(KST).date().isoformat()
    a.to = a.to or datetime.fromisoformat(snap['to']).astimezone(KST).date().isoformat()
    snap = dict(snap, **{'from': _iso(_kst_day(a.from_)), 'to': _iso(_kst_day(a.to))})
    import crawler
    import urgency_repeat
    meet_ids = []
    if a.meet_ids:
        with open(a.meet_ids, encoding='utf-8') as f:
            meet_ids = [x.strip() for x in re.split(r'[,\s]+', f.read()) if x.strip()]
    inject = []
    if a.inject:
        with open(a.inject, encoding='utf-8') as f:
            inject = json.load(f)
    flow = build_flow(snap, load_grades(a.grades), meet_ids, inject)
    rec = recorded_verdicts(snap)
    a._arms = [parse_arm(x.strip()) for x in a.arms.split(',') if x.strip()]
    if not any(x['name'] == 'base' for x in a._arms):
        a._arms.insert(0, parse_arm('base'))
    os.makedirs(a.out, exist_ok=True)
    a._api_key = crawler.ANTHROPIC_API_KEY if a.allow_api else ''
    if a.allow_api and not a._api_key:
        raise SystemExit('ANTHROPIC_API_KEY가 없다(.env)')
    a._judge_cache = _Cache(os.path.join(a.out, 'judge_cache.jsonl'))
    a._match_cache = _Cache(os.path.join(a.out, 'match_cache.jsonl') if a.ai == 'live' else '')
    a._group_cache = _Cache(os.path.join(a.out, 'group_cache.jsonl') if a.ai == 'live' else '')
    if any(x['judge'] != 'off' for x in a._arms) and not urgency_repeat.judge_text():
        print('⚠️ 새 소식 판정 글(judge_new_v0.2.txt)이 없거나 지문이 잠금과 다르다 — R2 팔은 묻지 않고 지나간다(만남 묶기만)')
    if a.allow_api:
        # 어림 — 먼저 API 0으로 한 번 흘려 호출 수를 세고 상한과 견준다(켠 팔은 답에 따라 조금 달라진다)
        keep, a.allow_api = a.allow_api, False
        est = 0.0
        for arm in a._arms:
            if arm['judge'] == 'off':
                continue
            st = {k: 0 for k in ('match_hit', 'match_miss', 'match_none', 'match_live', 'group_live')}
            keep_ai, a.ai = a.ai, 'recorded'
            c = run_arm(flow, snap, arm, rec, a, st)['calls']
            a.ai = keep_ai
            pin, pout = _price(urgency_repeat.JUDGE_ARMS[arm['jarm']]['model'])
            est += (c['chars'] * TOK_PER_CHAR * pin + c['planned'] * 60 * pout) / 1e6
        a.allow_api = keep
        print(f'[어림] 새 소식 판정 호출 비용 ≈ ${est:.2f} (상한 --cap ${a.cap:.2f})' + (' · --ai live의 대조·묶기 호출은 따로' if a.ai == 'live' else ''))
        if est > a.cap:
            raise SystemExit('어림 비용이 상한을 넘는다 — --cap을 올리거나 팔을 줄일 것')
    results = []
    a._stats = {k: 0 for k in ('match_hit', 'match_miss', 'match_none', 'match_live', 'group_live')}
    for arm in a._arms:
        st = a._stats if arm['name'] == 'base' else {k: 0 for k in a._stats}
        res = run_arm(flow, snap, arm, rec, a, st)
        results.append(res)
        if a.verbose:
            with open(os.path.join(a.out, f"log_{arm['name'].replace(':', '_')}.txt"), 'w', encoding='utf-8') as f:
                f.write(res['log'])
    summary = report(flow, rec, results, a)
    path = os.path.join(a.out, 'replay_result.json')
    with open(path, 'w', encoding='utf-8') as f:
        json.dump({'from': a.from_, 'to': a.to, 'ai': a.ai, 'allow_api': bool(a.allow_api), 'summary': summary,
                   'op': {flow['by_id'][i]['url']: v for i, v in flow['op'].items()},
                   'arms': [{k: v for k, v in r.items() if k != 'log'} for r in results]}, f, ensure_ascii=False, indent=1)
    print(f'\n결과 → {path}')
    return 0


if __name__ == '__main__':
    sys.exit(main())
