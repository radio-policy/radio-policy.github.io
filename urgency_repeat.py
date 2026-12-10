# -*- coding: utf-8 -*-
"""「새 소식」 둘째 물음(R2) · 대표–장차관 만남 묶기(M) · 재보도 내림 스위치 — 2026-12-10 운영자 결정
(설계 local_docs/긴급도_임팩트기준_261210/초안_임팩트기준_261210.md §3-1~§3-3 — Fable 재검토).

긴급 = 「회사에 임팩트가 있는 **새 소식**」. 임팩트는 1차 판정기(기준문)가 가르고, 「새 소식인가」는 알림 단계가 가른다.
  · R1 — 이미 알린 사건의 재보도(억제 기록이 있는 기사)는 news_feed.urgency·importance를 '보통'으로 저장(AI 0, crawler.save_repeat_lowering)
  · R2 — ①·①-2(#263 매처, 불변)를 지난 긴급 기사에 **기사별로** 「이미 알린 기사를 읽은 사람이 회사에 관해 새로 알게 되는 것이
         있는가」를 묻는다(이 파일의 judge_new). repeat → 알림 없음 + 머리표 「[새소식아님]」 + R1
  · M  — v2가 basis 「대표–장차관 만남」으로 긴급 판정한 기사는 같은 만남의 대표가 있으면 묻지 않고 묶는다(머리표 「[만남]」)
전부 꺼진 채로 들어간다: app_config.urgency_repeat = {"lower": off|on, "judge": off|shadow|on} — **행 없음·읽기 실패·모르는 값 = off**.
켜는 것은 측정(tools_urgency_replay.py)·그림자 뒤 운영자 결정.

이 파일의 판정 글(judge_new_v0.2.txt)·도구·입력 꼴·팔은 지문으로 잠근다(tests/test_urgency_repeat.py) — 고치면 측정부터 다시.
#263 매처(news_dedup.match_prior_reports)의 지시문·도구는 여기서 쓰지도 고치지도 않는다.
"""
import hashlib
import json
import os
import re
import time

import anthropic

import api_usage

api_usage.install()

# ── 스위치 ────────────────────────────────────────────────────────────────────────────────────────
SWITCH_KEY = 'urgency_repeat'
LOWER_VALUES = ('off', 'on')
JUDGE_VALUES = ('off', 'shadow', 'on')
SWITCH_OFF = {'lower': 'off', 'judge': 'off'}

MARK_REPEAT = '[새소식아님]'       # alert_suppress_log·subscriber_alert_log shared_keywords 머리표 — 억제 행(나가지 않은 기사)
MARK_MEET = '[만남]'               # 같은 만남의 대표가 이미 나갔다 — 억제 행
LOWERED_BY = 'repeat'              # news_feed.urgency_lowered_by 새 값(urgency_rules.LOWERED_REPEAT와 같은 글자)


def parse_switch(value) -> dict:
    """app_config 값(json 글 또는 dict) → {'lower', 'judge'}. 모르는 꼴·모르는 값은 그 칸만 off(다른 칸은 읽은 대로).
    **judge 'on'은 lower 'on'일 때만**(재검토 F2, 2026-12-11) — 아니면 'shadow'로 낮추고 한 줄 남긴다. lower가 꺼진 채 R2·M이
    기사를 묻으면 그 기사는 긴급으로 남아 화면에서 「긴급으로 올리기」가 안 되고(같은 값은 저장하지 않는다), 복원 조회와 사슬
    끊기는 lower on일 때만 재보도 내림을 본다 — 운영자 봇의 「긴급으로 올리면 다음 수집에 나갑니다」가 거짓이 된다."""
    out = dict(SWITCH_OFF)
    try:
        v = json.loads(value) if isinstance(value, str) else value
    except Exception:
        return out
    if not isinstance(v, dict):
        return out
    if v.get('lower') in LOWER_VALUES:
        out['lower'] = v['lower']
    if v.get('judge') in JUDGE_VALUES:
        out['judge'] = v['judge']
    if out['judge'] == 'on' and out['lower'] != 'on':
        out['judge'] = 'shadow'
        print('[재보도] 스위치 judge on은 lower on일 때만 — lower가 꺼져 있어 이번 실행은 shadow(기록만)로 낮춤')
    return out


def load_switch(sb) -> dict:
    """app_config.urgency_repeat → 스위치. 행 없음·읽기 실패 = 전부 off(마지막 값을 기억하지 않는다 — 꺼지는 쪽이 안전)."""
    try:
        rows = sb.table('app_config').select('value').eq('key', SWITCH_KEY).limit(1).execute().data or []
    except Exception as e:
        print(f'[재보도] 스위치 읽기 실패 — 이번 실행은 끔: {str(e)[:80]}')
        return dict(SWITCH_OFF)
    if not rows:
        return dict(SWITCH_OFF)
    return parse_switch(rows[0].get('value'))


# ── R2 판정 글(저장소 밖 파일 + 지문 잠금 — v2 기준문과 같은 꼴) ──────────────────────────────────────────
# 파일은 이 PC의 local_docs에만 있다(git 무시). Actions에는 없으므로 JUDGE_TEXT 상수로 옮기기 전에는 R2가 돌지 않는다
# (judge_text() None → 묻지 않고 알림). 켤 때 배포 창이 측정으로 고른 글을 상수로 옮기고 지문을 맞춘다.
JUDGE_FILE = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'local_docs', '긴급도_임팩트기준_261210',
                          'judge_new_v0.2.txt')
JUDGE_SHA256 = '3827b119e3527f974251df6cddb9598dd05ccaaa9bcc74b4e7d25dfdb282267e'
JUDGE_TEXT = None
JUDGE_HEAD_PREFIX = '[새 소식 판정'     # 파일 첫 줄(초안 표지) — 모델에는 보내지 않는다(문서 표지, 판정 문장 아님)
_JUDGE_CACHE = [None]


def judge_system(text: str) -> str:
    """파일 글 → 시스템 지시문. 첫 줄이 초안 표지(「[새 소식 판정 …]」)면 그 한 줄만 뗀다. 나머지는 글자 그대로."""
    lines = text.split('\n')
    if lines and lines[0].startswith(JUDGE_HEAD_PREFIX):
        lines = lines[1:]
    return '\n'.join(lines).strip('\n') + '\n'


def judge_text():
    """잠금과 지문이 같은 판정 글(시스템 지시문) 또는 None. 상수 > 파일. 지문이 다르면 쓰지 않는다."""
    if _JUDGE_CACHE[0] is not None:
        return _JUDGE_CACHE[0] or None
    txt = JUDGE_TEXT
    if txt is None:
        try:
            with open(JUDGE_FILE, encoding='utf-8') as f:
                txt = f.read()
        except Exception:
            _JUDGE_CACHE[0] = ''
            return None
    if hashlib.sha256(txt.encode('utf-8')).hexdigest() != JUDGE_SHA256:
        print('[재보도] 새 소식 판정 글의 지문이 잠금과 다르다 — 이번 실행은 묻지 않는다')
        _JUDGE_CACHE[0] = ''
        return None
    _JUDGE_CACHE[0] = judge_system(txt)
    return _JUDGE_CACHE[0]


# ── R2 요청(도구 강제) ───────────────────────────────────────────────────────────────────────────────
JUDGE_TOOL = {
    'name': 'record_new',
    'description': '이 기사가 이미 알린 기사에 견줘 새 소식인지 기록한다.',
    'input_schema': {
        'type': 'object',
        'properties': {
            'verdict': {'type': 'string', 'enum': ['new', 'repeat']},
            'same_as': {'type': 'integer', 'description': 'repeat이면 가장 가까운 「이미 알린 기사」의 번호, 아니면 0'},
            'what': {'type': 'string', 'description': 'new이면 무엇이 새로운지, repeat이면 왜 재보도인지(30자 이내)'},
        },
        'required': ['verdict', 'same_as', 'what'],
        'additionalProperties': False,
    },
}
# 팔 — 모델은 측정으로 고른다(설계 §3-2.5). 기본 팔은 온도 인자가 없는 것으로 둔다: 온도 인자는 지금 두 자리뿐이고
# (crawler._urgency_call_kw · news_dedup.match_prior_reports), 'H45T0'을 운영 팔로 고르면 「세 번째 자리」가 된다 — 운영자 결정 사항.
JUDGE_ARMS = {
    'H55': {'model': 'claude-haiku-5-5', 'thinking': {'type': 'disabled'}},
    'S5': {'model': 'claude-sonnet-5', 'thinking': {'type': 'disabled'}},
    'H45T0': {'model': 'claude-haiku-4-5-20251001', 'sampling': {'temperature': 0}},
}
JUDGE_ARM = 'H55'
JUDGE_MAX_TOKENS = 300
JUDGE_TIMEOUT_S = 25
JUDGE_MAX_FAIL = 2                 # 한 실행에 실패가 이만큼이면 그 실행은 더 묻지 않는다(crawler 쪽이 센다)
ARTICLE_BODY_MAX = 420             # 기사 = 제목 + 본문(없으면 검색 요약) 앞 420자 — 눈가림 시험 조건
CAND_SNIP_MAX = 160                # 후보 = 번호 · 시각 · 제목 + 앞 160자
CAND_MAX = 5
WHAT_MAX = 30
JUDGE_SITE = 'urgency_repeat.py:judge_new'


def _one_line(s) -> str:
    return re.sub(r'\s+', ' ', str(s or '')).strip()


def _when(at) -> str:
    """ISO 시각 → 'MM-DD HH:MM'(KST). 못 읽으면 ''."""
    from datetime import datetime, timedelta, timezone
    try:
        t = datetime.fromisoformat(str(at).replace('Z', '+00:00'))
        if t.tzinfo is None:
            t = t.replace(tzinfo=timezone.utc)
        return t.astimezone(timezone(timedelta(hours=9))).strftime('%m-%d %H:%M')
    except Exception:
        return ''


def judge_user_msg(article: dict, cands: list) -> str:
    """판정 입력 — article {'title', 'body'}, cands [{'title', 'at', 'snip'}](번호 = 순서 + 1)."""
    lines = ['[기사]', '제목: ' + _one_line(article.get('title'))]
    body = _one_line(article.get('body'))[:ARTICLE_BODY_MAX]
    if body:
        lines.append(body)
    lines += ['', '[이미 알린 기사]']
    for i, c in enumerate(cands, 1):
        head = f'{i}. ' + (f'({_when(c.get("at"))}) ' if _when(c.get('at')) else '') + _one_line(c.get('title'))
        snip = _one_line(c.get('snip'))[:CAND_SNIP_MAX]
        lines.append(head + (f' — {snip}' if snip else ''))
    return '\n'.join(lines)


def judge_request(user_msg: str, system: str, arm: str = None) -> dict:
    """R2 요청 한 벌 — 운영(judge_new)과 측정(tools_urgency_replay)이 같은 것을 만든다."""
    a = JUDGE_ARMS[arm or JUDGE_ARM]
    req = dict(model=a['model'], max_tokens=JUDGE_MAX_TOKENS,
               system=[{'type': 'text', 'text': system}],
               tools=[JUDGE_TOOL], tool_choice={'type': 'tool', 'name': JUDGE_TOOL['name']},
               messages=[{'role': 'user', 'content': user_msg}])
    if a.get('thinking'):
        req['thinking'] = dict(a['thinking'])
    req.update(a.get('sampling') or {})
    return req


def parse_judge(resp, n_cands: int) -> dict:
    """응답 → {'ok', 'verdict'(new|repeat), 'same_as'(0부터 인덱스 | None), 'what'}. 못 읽으면 ok False · verdict new.
    repeat인데 same_as가 0이거나 범위 밖이면 new로 친다(매처와 같은 규칙 — 설계 §3-2.6)."""
    try:
        blk = next(b for b in (getattr(resp, 'content', None) or []) if getattr(b, 'type', '') == 'tool_use')
        d = blk.input if isinstance(blk.input, dict) else {}
    except StopIteration:
        return {'ok': False, 'verdict': 'new', 'same_as': None, 'what': '', 'why': 'parse'}
    v, s, w = d.get('verdict'), d.get('same_as'), _one_line(d.get('what'))[:WHAT_MAX]
    if v not in ('new', 'repeat'):
        return {'ok': False, 'verdict': 'new', 'same_as': None, 'what': w, 'why': 'schema'}
    if v == 'repeat':
        if isinstance(s, bool) or not isinstance(s, int) or not (1 <= s <= n_cands):
            return {'ok': True, 'verdict': 'new', 'same_as': None, 'what': w, 'why': 'range'}
        return {'ok': True, 'verdict': 'repeat', 'same_as': s - 1, 'what': w}
    return {'ok': True, 'verdict': 'new', 'same_as': None, 'what': w}


def judge_new(article: dict, cands: list, api_key: str, arm: str = None, timeout: float = JUDGE_TIMEOUT_S) -> dict:
    """기사 하나를 후보(이미 알린 기사, 최대 CAND_MAX)와 견줘 새 소식인지 — 기사당 1호출. 애매·실패·시간 초과 = new(fail-open).
    후보가 없거나 판정 글이 없으면(파일 없음·지문 다름) 묻지 않는다."""
    cands = list(cands or [])[:CAND_MAX]
    system = judge_text()
    if not api_key or not cands or not system:
        return {'ok': False, 'verdict': 'new', 'same_as': None, 'what': '',
                'why': 'nokey' if not api_key else ('nocand' if not cands else 'unavailable')}
    t0 = time.time()
    try:
        client = anthropic.Anthropic(api_key=api_key, timeout=timeout, max_retries=0)
        resp = client.messages.create(**judge_request(judge_user_msg(article, cands), system, arm))
    except Exception as e:
        return {'ok': False, 'verdict': 'new', 'same_as': None, 'what': '', 'why': 'error', 'err': str(e)[:80],
                'ms': int((time.time() - t0) * 1000)}
    out = parse_judge(resp, len(cands))
    out['ms'] = int((time.time() - t0) * 1000)
    return out


# ── R2 후보 고르기(AI 0) ──────────────────────────────────────────────────────────────────────────────
def pick_candidates(title: str, pool: list, must_titles=(), common=(), max_n: int = CAND_MAX, tokens=None) -> list:
    """이 기사와 견줄 「이미 알린 기사」 — pool [{'title', 'at', 'snip', …}]에서 제목 낱말(공통 낱말 빼고)이 1개 이상 겹치는 것만,
    겹침 많은 순 → 최근 순, 최대 max_n. must_titles(①이 넘긴 사건의 대표)는 겹침과 무관하게 맨 앞. 겹치는 후보가 없으면 [] —
    그 기사는 묻지 않고 알림(시험 조건: 겹침 없는 후보까지 채우는 꼴은 잰 적이 없다).
    tokens = 제목 → 낱말 집합 함수. **common과 같은 낱말 꼴이어야 한다** — 수집기는 crawler._fb_tokens(소문자·「sk텔레콤」 한 낱말)와
    crawler._FB_COMMON을 짝으로 넘긴다. 기본값 news_dedup.extract_keywords는 영문을 대문자로 쪼개(「SK」·「텔레콤」) 그 표와 안 맞는다."""
    if tokens is None:
        from news_dedup import extract_keywords as tokens
    common = set(common or ())
    kw = set(tokens(title or '')) - common
    must = set(must_titles or ())
    front, rest, seen = [], [], set()
    for order, c in enumerate(pool or []):
        t = c.get('title') or ''
        if not t or t in seen or t == (title or ''):
            continue
        seen.add(t)
        n = len(kw & (set(tokens(t)) - common))
        if t in must:
            front.append((order, c))
        elif n >= 1:
            rest.append((-n, _neg_time(c.get('at')), order, c))
    rest.sort(key=lambda x: (x[0], x[1], x[2]))
    return ([c for _o, c in front] + [c for *_k, c in rest])[:max_n]


def _neg_time(at) -> float:
    from datetime import datetime, timezone
    try:
        t = datetime.fromisoformat(str(at).replace('Z', '+00:00'))
        if t.tzinfo is None:
            t = t.replace(tzinfo=timezone.utc)
        return -t.timestamp()
    except Exception:
        return 0.0


# ── M: 대표–장차관 만남(AI 0) ─────────────────────────────────────────────────────────────────────────
MEET_WINDOW_H = 72                 # 대표가 실린 시각·마지막 「[만남]」 기록 중 늦은 쪽이 이 안이면 같은 만남으로 묶는다
MEET_MAX_DAYS = 7                  # 대표부터 최대 7일
MEET_TEXT_MAX = 300                # 기관 이름은 제목 + 앞 300자에서 뽑는다
# 기관 이명 표 — 정부 쪽 상대(기준문 [지정 사건]의 범위). 한 글자짜리·흔한 낱말은 넣지 않는다(「총리」는 「국무총리·부총리」로만).
MEET_AGENCIES = {
    '대통령': ('대통령',),
    '국무총리': ('국무총리', '국무조정실'),
    '부총리': ('부총리',),
    '과기정통부': ('과학기술정보통신부', '과기정통부', '과기부'),
    '방미통위': ('방송미디어통신위원회', '방미통위', '방송통신위원회', '방통위'),
    '개인정보위': ('개인정보보호위원회', '개인정보위', '개보위'),
    '공정위': ('공정거래위원회', '공정위'),
    '금융위': ('금융위원회', '금융위'),
    '행안부': ('행정안전부', '행안부'),
    '산업부': ('산업통상자원부', '산업통상부', '산업부'),
    '국방부': ('국방부',),
    '기재부': ('기획재정부', '기재부'),
    '중기부': ('중소벤처기업부', '중기부'),
    '국토부': ('국토교통부', '국토부'),
    '교육부': ('교육부',),
    '복지부': ('보건복지부', '복지부'),
    '고용부': ('고용노동부', '고용부', '노동부'),
    '문체부': ('문화체육관광부', '문체부'),
    '외교부': ('외교부',),
    '법무부': ('법무부',),
}


def meet_agencies(title: str, body: str = '') -> set:
    """제목 + 본문 앞 MEET_TEXT_MAX자에 나온 정부 기관(대표 이름) 집합."""
    text = _one_line(title) + ' ' + _one_line(body)[:MEET_TEXT_MAX]
    return {name for name, aliases in MEET_AGENCIES.items() if any(a in text for a in aliases)}


def meet_differs(a: set, b: set) -> bool:
    """다른 만남인가 — **둘 다 기관이 있고 하나도 안 겹칠 때만** True(한쪽이라도 못 뽑으면 같은 만남으로 본다, 설계 §3-3.4)."""
    return bool(a) and bool(b) and not (a & b)


def pick_meet_rep(items: list) -> int:
    """같은 실행의 만남 기사 여러 건 중 대표 인덱스 — 본문 있는 기사 → 이른 시각 순(설계 §3-3.5). 비면 -1."""
    best = -1
    for i, it in enumerate(items or []):
        key = (0 if (it.get('content') or '').strip() else 1, str(it.get('published_at') or it.get('created_at') or '~'), i)
        if best < 0 or key < best_key:
            best, best_key = i, key
    return best


def lock_text() -> str:
    """도구·팔·입력 꼴·상한의 지문 재료(시험이 sha256으로 잠근다)."""
    sample = judge_user_msg({'title': '기사 제목', 'body': '본문 ' * 200},
                            [{'title': '알린 기사', 'at': '2026-12-01T00:30:00+00:00', 'snip': '요약 ' * 100},
                             {'title': '시각 없는 기사', 'at': None, 'snip': ''}])
    return json.dumps({'tool': JUDGE_TOOL, 'arms': JUDGE_ARMS, 'arm': JUDGE_ARM,
                       'limits': [JUDGE_MAX_TOKENS, JUDGE_TIMEOUT_S, JUDGE_MAX_FAIL, ARTICLE_BODY_MAX, CAND_SNIP_MAX, CAND_MAX,
                                  WHAT_MAX, MEET_WINDOW_H, MEET_MAX_DAYS, MEET_TEXT_MAX],
                       'marks': [MARK_REPEAT, MARK_MEET, LOWERED_BY], 'head': JUDGE_HEAD_PREFIX, 'sample': sample,
                       'agencies': MEET_AGENCIES}, ensure_ascii=False, sort_keys=True)
