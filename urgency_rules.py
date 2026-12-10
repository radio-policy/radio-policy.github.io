"""뉴스 긴급도 공통 낱말 규칙 매처 (#216, 2026-09-25) — 표준 라이브러리만.

규칙 표 `urgency_rules`(공통 = team_id null)의 행을 받아 기사 제목 + 네이버 요약에 돌린다.
같은 규칙을 `supabase/functions/_shared/urgency_rules.js`(대시보드 미리보기)가 그대로 구현하고,
두 구현은 `tests/fixtures/urgency_rules_cases.json` 한 파일을 함께 돈다. 사내판도 이 파일 둘과
케이스 파일을 그대로 복사해 쓴다 — **한쪽만 고치지 말 것.**

매처 계약(설계안 docs/뉴스중요도_공통팀별_설계안_260925.md §3):
  - 입력 텍스트 = NFC(제목 + ' ' + 요약). 부분 문자열, 대소문자 그대로. 본문은 보지 않는다.
  - 적중 = any 하나 이상 AND and_any 각 그룹마다 하나 이상(평면 배열은 그룹 하나) AND none 없음.
  - 목록 순서(= position 순)의 **첫 적중 규칙 하나가 정한다** — 첫 적중이 min이고 이미 그 이상이면
    값 그대로 두고 뒤 규칙으로 넘어가지 않는다.
  - min = 하한(올리기만), set = 지정(AI 값 무시). 적중 id는 값이 안 바뀌어도 돌려준다.
  - team_id·enabled·position은 매처가 보지 않는다 — 목록을 만드는 쪽(로더)이 거르고 정렬한다.

규칙 한 개는 표 행 모양(any_words/none_words/mode/level)과 JSON 모양(any/none/"min": 등급 또는
"set": 등급) 둘 다 받는다.

그 밖의 공용 함수(모두 JS판과 같은 규칙, 케이스 `tests/fixtures/urgency_team_cases.json`):
  - 팀 층(#250): max_level·rule_input_text·team_rule_decision·effective_team_urgency·division_urgency
  - 팀별 알림 등급(#252): min_level·alert_team_level·alert_division_level — 사람 수정은 min(사람값, 공통값)
  - 문장 조건(#251): has_sentence·sentence_verdict·sentence_candidates·sentence_filtered_rules·
    team_rule_decision_judged·verdict_map
기존 함수의 계약은 바꾸지 않고 함수 추가로만 넓힌다(사내판이 이 파일의 변경을 감시한다).
"""
import re
import unicodedata

LEVELS = ('참고', '보통', '긴급')          # 등급 순서 = 인덱스
_RANK = {lv: i for i, lv in enumerate(LEVELS)}
MODES = ('min', 'set')


def normalize_text(title, summary=''):
    """매처 입력 — NFC(제목 + ' ' + 요약)."""
    return unicodedata.normalize('NFC', f'{title or ""} {summary or ""}')


def _nfc(s):
    return unicodedata.normalize('NFC', s) if isinstance(s, str) else ''


def _rule_view(r):
    """표 행·JSON 두 모양을 (id, mode, level, any, groups, none)로 읽는다."""
    mode = r.get('mode')
    level = r.get('level')
    if not mode:
        for m in MODES:
            if r.get(m):
                mode, level = m, r.get(m)
                break
    any_w = r.get('any_words') if r.get('any_words') is not None else r.get('any')
    and_any = r.get('and_any') or []
    none_w = r.get('none_words') if r.get('none_words') is not None else r.get('none')
    if and_any and all(isinstance(x, str) for x in and_any):
        groups = [list(and_any)]                     # 평면 배열 = 그룹 하나(요청안 형식 호환)
    else:
        groups = [list(g) for g in and_any if isinstance(g, list)]
    return r.get('id'), mode, level, list(any_w or []), groups, list(none_w or [])


def _has_any(text, words):
    return any(w and _nfc(w) in text for w in words)


def match_urgency_rules(rules, title, summary=''):
    """position 순 첫 적중 규칙 → {'id', 'mode', 'level'}. 없으면 None."""
    text = normalize_text(title, summary)
    for r in rules or []:
        rid, mode, level, any_w, groups, none_w = _rule_view(r)
        if not any_w or not _has_any(text, any_w):
            continue
        if not all(_has_any(text, g) for g in groups):
            continue
        if none_w and _has_any(text, none_w):
            continue
        return {'id': rid, 'mode': mode, 'level': level}
    return None


def combine(hit, ai_level):
    """적중 결과와 AI 값을 합친다 → (등급, 규칙 id|None, 값 변경 여부)."""
    if not hit:
        return ai_level, None, False
    if hit['mode'] == 'set':
        level = hit['level']
    else:                                            # min — 하한만, AI가 더 높으면 AI 값
        level = hit['level'] if _RANK.get(hit['level'], -1) > _RANK.get(ai_level, -1) else ai_level
    return level, hit['id'], level != ai_level


def apply_urgency_rules(rules, title, summary, ai_level):
    """(등급, 규칙 id|None, 값 변경 여부). 미적중이면 (ai_level, None, False)."""
    return combine(match_urgency_rules(rules, title, summary), ai_level)


# ── 팀 층(#250, 2026-09-27, 설계안 §10 — Fable 재검토) ─────────────────────────────────────────
# 공통값(news_feed.urgency)은 그대로 두고 팀 값(표 team_urgency)을 읽을 때 덧씌운다. 아래 셋은 JS판
# (_shared/urgency_rules.js의 maxLevel·teamRuleDecision·effectiveTeamUrgency·divisionUrgency)과 **같은 규칙**이고
# tests/fixtures/urgency_team_cases.json 한 파일을 함께 돈다. 크롤러(수집 때 팀 규칙 저장)·대시보드(덧씌우기·
# 규칙 저장 즉시 재적용)·tools_urgency_audit.py(두 구현 전체 대조)가 쓴다. 한쪽만 고치지 말 것.

def max_level(a, b):
    """두 등급 중 높은 것(모르는 값은 가장 낮게 본다)."""
    return a if _RANK.get(a, -1) >= _RANK.get(b, -1) else b


def _blank(s):
    """빈 글 판정 — JS판 isBlank와 같은 문자 집합. Python strip()과 JS trim()은 U+001C~001F·U+0085·U+FEFF에서
    서로 다르게 본다(tools_urgency_audit.py 경계 탐침) → 둘의 합집합을 공백으로 친다."""
    return all(c.isspace() or c == '﻿' for c in (s or ''))


def rule_input_text(screen_text, summary):
    """규칙 입력의 요약 자리 — 수집 때 본 검색 요약(news_feed.screen_text)이 있으면 그것, 없으면 저장 요약.
    크롤러는 수집 시점의 검색 요약을 쓰므로 새 기사는 두 경로가 같은 글을 본다(결정 1(가))."""
    return screen_text if not _blank(screen_text) else (summary or '')


def team_rule_decision(team_rules, title, text, common_level):
    """팀 규칙 판정 → {'level', 'rule_id'} 또는 None(미적중 — 팀 행을 두지 않는다).
    team_rules = 그 팀의 켜진 규칙(position, id 순, 부르는 쪽이 거른다). 기준값은 공통값:
    set = 그 등급(공통 하한 아래로도 내릴 수 있음), min = max(공통값, 하한)."""
    hit = match_urgency_rules(team_rules, title, text)
    if not hit:
        return None
    level, _, _ = combine(hit, common_level)
    return {'level': level, 'rule_id': hit['id']}


def effective_team_urgency(common_level, team_row, rules_by_id):
    """한 팀이 보는 등급 → {'level', 'source'}. source = common | human | rule | ai.
    - 팀 행 없음 → 공통값.
    - human(팀원 수정) → 그 값(공통 하한도 뚫는다).
    - rule → **지금 규칙 정의로 다시 계산**: 규칙이 없거나 꺼졌거나 다른 팀 규칙이면 공통값(낡은 행 무시),
      set = 규칙 등급, min = max(지금 공통값, 하한). 저장된 urgency는 쓰지 않는다 — 관리자가 공통값을
      바꾸거나 규칙 등급을 고쳐도 화면이 저절로 맞는다.
    - ai(세션 C 몫) → 저장값.
    저장값이 등급 셋 밖이면 공통값."""
    if not team_row:
        return {'level': common_level, 'source': 'common'}
    src = team_row.get('source')
    if src == 'rule':
        r = (rules_by_id or {}).get(team_row.get('rule_id'))
        if not r or not r.get('enabled') or r.get('team_id') != team_row.get('team_id') \
                or r.get('level') not in _RANK or r.get('mode') not in MODES:
            return {'level': common_level, 'source': 'common'}
        if r['mode'] == 'set':
            return {'level': r['level'], 'source': 'rule'}
        return {'level': max_level(common_level, r['level']), 'source': 'rule'}
    if src in ('human', 'ai') and team_row.get('urgency') in _RANK:
        return {'level': team_row['urgency'], 'source': src}
    return {'level': common_level, 'source': 'common'}


def division_urgency(common_level, rows_by_team, rules_by_id, team_ids):
    """실장 화면(팀 없음, 실 지정)의 등급 = 그 실 팀들이 보는 등급 중 가장 높은 것(2026-09-27 운영자 결정 —
    「실 안 각 팀이 고른 중요 뉴스」, 기사당 한 줄이라 여러 팀이 골라도 한 번만). → {'level', 'teams'}
    teams = 그 최고 등급을 본 팀 id(team_ids 순서). team_ids가 비면 공통값·빈 목록."""
    if not team_ids:
        return {'level': common_level, 'teams': []}
    effs = [(t, effective_team_urgency(common_level, (rows_by_team or {}).get(t), rules_by_id)['level'])
            for t in team_ids]
    top = effs[0][1]                                   # 공통값은 넣지 않는다 — 모든 팀이 낮췄으면 낮춘 값이 맞다
    for _, lv in effs[1:]:
        top = max_level(top, lv)
    return {'level': top, 'teams': [t for t, lv in effs if lv == top]}


# ── 팀별 알림 등급(#252, 2026-09-27, 설계안 §10 E5·A2 — Fable 재검토) ─────────────────────────────────
# 구독자 봇의 팀·실장 알림(크롤러 run_audience_alerts)이 쓰는 등급. 화면 등급(effective_team_urgency·division_urgency)과
# 다른 점은 **사람 수정(human) 하나** — 팀원이 수집 뒤 올린 등급은 알림을 만들지 않고(공통값과 같은 원칙 E5), 내린 등급은
# 알림을 막는다 → 알림 등급 = min(사람값, 공통값). rule·ai 행은 화면 등급 그대로. 기존 함수 계약은 그대로(함수 추가만 —
# 사내판 감시 대상). JS판 minLevel·alertTeamLevel·alertDivisionLevel과 같은 규칙, 케이스 urgency_team_cases.json.

def min_level(a, b):
    """두 등급 중 낮은 것(모르는 값은 가장 낮게 본다 — max_level과 대칭, 같으면 a)."""
    return a if _RANK.get(a, -1) <= _RANK.get(b, -1) else b


def alert_team_level(common_level, team_row, rules_by_id):
    """한 팀의 **알림** 등급. 팀 행 없음 → 공통값 / human → min(사람값, 공통값) / rule·ai → effective_team_urgency 등급.
    사람값이 등급 셋 밖이면 effective_team_urgency가 공통값을 돌려주므로 결과도 공통값이다."""
    if not team_row:
        return common_level
    eff = effective_team_urgency(common_level, team_row, rules_by_id)['level']
    if team_row.get('source') == 'human':
        return min_level(eff, common_level)
    return eff


def alert_division_level(common_level, rows_by_team, rules_by_id, team_ids):
    """실장 알림 등급 = 그 실 팀들의 알림 등급(alert_team_level) 중 가장 높은 것 → {'level', 'teams'}.
    teams = 그 등급을 본 팀 id(team_ids 순서) — 알림 표시(🏷 팀 이름들)에 쓴다. team_ids가 비면 공통값·빈 목록.
    division_urgency와 같은 모양(공통값은 넣지 않는다 — 모든 팀이 낮췄으면 낮춘 값)."""
    if not team_ids:
        return {'level': common_level, 'teams': []}
    effs = [(t, alert_team_level(common_level, (rows_by_team or {}).get(t), rules_by_id)) for t in team_ids]
    top = effs[0][1]
    for _, lv in effs[1:]:
        top = max_level(top, lv)
    return {'level': top, 'teams': [t for t, lv in effs if lv == top]}


# ── 팀만 받기(own 모드)·매체 조건(#342, 2026-12-07, 설계 local_docs/마케팅전략팀_설계_261207.md §4-1 — Fable 재검토) ──
# 팀 설정 표 team_news_settings의 mode='own' = 「그 팀 자신의 것(사람 수정·유효한 규칙 행·ai 행)이 있는 기사만」.
# 자신의 것이 없으면(팀 행 없음·꺼지거나 지워진 규칙의 낡은 행·등급 밖 값 = effective_team_urgency의 source 'common')
# '참고'. mode가 'own'이 아니면(없음·None·모르는 값) 기존 함수와 같은 값 — 기존 함수는 그대로(함수 추가만, 사내판 감시 대상).
# 매체 조건 = 네이버 뉴스 url의 언론사 번호(oid) 목록. 번호를 못 읽는 url은 목록이 있으면 받지 않는다.
# JS판 teamViewLevelMode·alertTeamLevelMode·pressOid·sourceAllowed와 같은 규칙(케이스 urgency_team_cases.json).

def team_view_level_mode(common_level, team_row, rules_by_id, mode):
    """own 모드 팀이 보는 등급. 그 팀 자신의 것이 없으면 '참고'. own이 아니면 effective_team_urgency 등급."""
    eff = effective_team_urgency(common_level, team_row, rules_by_id)
    if mode == 'own' and eff['source'] == 'common':
        return '참고'
    return eff['level']


def alert_team_level_mode(common_level, team_row, rules_by_id, mode):
    """own 모드 팀의 알림 등급. 자신의 것이 없으면 '참고', 있으면 alert_team_level 그대로."""
    if mode == 'own' and effective_team_urgency(common_level, team_row, rules_by_id)['source'] == 'common':
        return '참고'
    return alert_team_level(common_level, team_row, rules_by_id)


# ── 재보도 내림의 「내리기 전 등급」(2026-12-10, 설계 local_docs/긴급도_임팩트기준_261210/초안_임팩트기준_261210.md §3-1·§3-6
#    — Fable 재검토) ────────────────────────────────────────────────────────────────────────────────
# 규칙 R1: 이미 알린 사건의 재보도는 news_feed.urgency·importance를 '보통'으로 **저장**하고 urgency_lowered_by = 'repeat'로
# 표시한다(끄개 app_config.urgency_repeat.lower — 꺼져 있으면 그런 행이 없다). 알림·묶음·발송 직전 재확인처럼 「이 기사가
# 원래 어떤 등급으로 판정됐나」를 물어야 하는 자리는 저장값 대신 이 함수의 값을 쓴다 — 그래야 R1을 켜도 알림 목록이 같다.
#   · 재보도로 내린 행(저장 '보통' ∧ lowered_by 'repeat') → '긴급'(R1은 긴급만 내린다)
#   · 사람이 그 뒤 공통 등급을 고친 행(human_edited — 공통 importance_feedback 행이 있다) → 저장값(사람 값이 먼저)
#   · 그 밖(check·propagate·operator-event·없음, 저장값이 보통이 아닌 행) → 저장값 그대로
# 호출 쪽이 human_edited를 구한다(재보도 표시 행이 없으면 조회할 것도 없다 → 끄면 지금과 같은 동작).
# JS판 preLowerLevel과 같은 규칙, 케이스 tests/fixtures/urgency_prelower_cases.json. 기존 함수 계약은 그대로(함수 추가만).

LOWERED_REPEAT = 'repeat'


def pre_lower_level(level, lowered_by, human_edited=False):
    """저장 등급 → 재보도 내림 전 등급. 재보도로 내린 '보통'만 '긴급'으로 되읽고, 나머지는 받은 값 그대로."""
    if level == '보통' and lowered_by == LOWERED_REPEAT and not human_edited:
        return '긴급'
    return level


# 네이버 뉴스 기사 주소: n.news.naver.com/mnews/article/<oid>/<aid>, m.entertain.naver.com/article/<oid>/<aid>
# (2026-12-07 최근 30일 수집분 실측 — 네이버 주소 6,388건이 이 두 꼴뿐), 옛 꼴 …naver.com/…?oid=<oid>&aid=…
_NAVER_ARTICLE_RE = re.compile(r'^https?://(?:[a-z0-9-]+\.)*naver\.com/(?:mnews/)?article/(\d{3})/\d+', re.I)
_NAVER_OID_Q_RE = re.compile(r'^https?://(?:[a-z0-9-]+\.)*naver\.com/[^#]*[?&]oid=(\d{3})(?:&|#|$)', re.I)


def press_oid(url):
    """네이버 뉴스 url의 언론사 번호(세 자리 글자) 또는 None."""
    if not isinstance(url, str):
        return None
    m = _NAVER_ARTICLE_RE.match(url) or _NAVER_OID_Q_RE.match(url)
    return m.group(1) if m else None


def source_allowed(url, oids):
    """oids가 비었으면(None·빈 목록) True. 아니면 press_oid(url)이 그 안에 있을 때만 True(번호를 못 읽으면 False)."""
    if not isinstance(oids, (list, tuple)) or not oids:
        return True
    o = press_oid(url)
    return o is not None and o in oids


# ── 문장 조건(#251, 2026-09-27, 설계안 §10-2 — Fable 재검토) ─────────────────────────────────────
# 팀 규칙에만 붙는 「조건 문장」(urgency_rules.sentence): 낱말이 걸린 기사만 크롤러가 Haiku로 「이 문장에
# 해당하나」를 한 번 묻고 결과를 표 urgency_rule_verdicts에 (규칙, 문장 판 sentence_rev, 기사)로 저장한다 —
# 다시 묻지 않는다. 아래 함수들은 그 판정을 규칙 목록에 반영할 뿐 판정 자체는 하지 않는다(AI 없음).
# **기존 함수(match_urgency_rules·combine·validate_rules·team_rule_decision …)는 그대로** — 사내판이 원본 변경을
# 감시하는 계약이라 함수 추가로만 넓혔다. JS판(hasSentence·sentenceVerdict·sentenceCandidates·
# sentenceFilteredRules·teamRuleDecisionJudged·verdictMap)과 같은 규칙, 케이스는 urgency_team_cases.json.
# verdicts = 그 기사 것만 {rule_id: {'<문장 판>': True/False}} — 판 번호는 문자열 열쇠(JSON 케이스와 같게).

def _sentence_rev(r):
    v = r.get('sentence_rev', 0) if isinstance(r, dict) else 0
    return v if isinstance(v, int) and not isinstance(v, bool) else 0


def has_sentence(r):
    """문장 조건 규칙인가 — sentence 칸이 빈 글(공백만 포함)이 아니면. 빈 문장 규칙은 낱말 규칙과 같다."""
    s = r.get('sentence') if isinstance(r, dict) else None
    return isinstance(s, str) and not _blank(s)


def sentence_verdict(verdicts, rule):
    """그 기사에서 이 규칙의 **지금 문장 판** 판정 → True/False, 없음·대기·옛 판이면 None."""
    rid = rule.get('id') if isinstance(rule, dict) else None
    per = verdicts.get(rid) if isinstance(verdicts, dict) and isinstance(rid, str) else None
    if not isinstance(per, dict):
        return None
    v = per.get(str(_sentence_rev(rule)))
    return v if isinstance(v, bool) else None


def sentence_candidates(team_rules, title, text, verdicts=None):
    """판정을 물어야 할 문장 규칙 id(목록 순서). 규칙을 순서대로 보며 낱말이 걸린 것만:
    낱말 규칙이 걸리면 거기서 멈춘다(그 규칙이 정한다), 문장 규칙은 지금 판 판정이 True면 멈추고
    False면 지나가고 없으면 후보에 넣고 지나간다(거짓으로 나오면 뒤 규칙이 정하므로)."""
    out = []
    for r in team_rules or []:
        if not match_urgency_rules([r], title, text):
            continue
        if not has_sentence(r):
            break
        v = sentence_verdict(verdicts, r)
        if v is True:
            break
        if v is None:
            out.append(r.get('id'))
    return out


def sentence_filtered_rules(team_rules, verdicts):
    """문장 규칙은 그 기사의 지금 판 판정이 True일 때만 남긴다(없음·대기·False·옛 판 = 뺀다 → 뒤 규칙이 정함)."""
    return [r for r in team_rules or [] if not has_sentence(r) or sentence_verdict(verdicts, r) is True]


def team_rule_decision_judged(team_rules, title, text, common_level, verdicts):
    """team_rule_decision에 문장 판정을 반영한 것. 문장 규칙이 없으면 team_rule_decision과 같다."""
    return team_rule_decision(sentence_filtered_rules(team_rules, verdicts), title, text, common_level)


def verdict_map(rows):
    """판정 기록 행들(한 기사 것) → {rule_id: {'<판>': bool}}. verdict가 참·거짓인 행만(대기·실패 행은 뺀다)."""
    out = {}
    for row in rows or []:
        if not isinstance(row, dict):
            continue
        v, rid, rev = row.get('verdict'), row.get('rule_id'), row.get('sentence_rev')
        if isinstance(v, bool) and isinstance(rid, str) and isinstance(rev, int) and not isinstance(rev, bool):
            out.setdefault(rid, {})[str(rev)] = v
    return out


def _is_word_list(v, allow_empty=True):
    return isinstance(v, list) and (allow_empty or len(v) > 0) and \
        all(isinstance(w, str) and w.strip() for w in v)


def validate_rules(rows):
    """형식 오류 문장 목록(빈 목록 = 정상)."""
    errs = []
    seen = set()
    for i, r in enumerate(rows or []):
        if not isinstance(r, dict):
            errs.append(f'{i + 1}번: 규칙이 객체가 아님')
            continue
        rid, mode, level, _, _, _ = _rule_view(r)
        tag = f'{i + 1}번({rid or "id 없음"})'
        if not isinstance(rid, str) or not rid.strip():
            errs.append(f'{tag}: id가 비어 있음')
        elif rid in seen:
            errs.append(f'{tag}: id 중복')
        else:
            seen.add(rid)
        if mode not in MODES:
            errs.append(f'{tag}: mode는 min 또는 set')
        if level not in LEVELS:
            errs.append(f'{tag}: level은 긴급·보통·참고 중 하나')
        any_w = r.get('any_words') if r.get('any_words') is not None else r.get('any')
        if not _is_word_list(any_w, allow_empty=False):
            errs.append(f'{tag}: any 낱말이 비어 있거나 형식 오류')
        and_any = r.get('and_any') or []
        if not isinstance(and_any, list):
            errs.append(f'{tag}: and_any는 배열')
        elif and_any and not (_is_word_list(and_any, allow_empty=False) or
                              all(_is_word_list(g, allow_empty=False) for g in and_any)):
            errs.append(f'{tag}: and_any는 낱말 배열 또는 비지 않은 낱말 배열들의 배열')
        none_w = r.get('none_words') if r.get('none_words') is not None else r.get('none')
        if none_w is not None and not _is_word_list(none_w):
            errs.append(f'{tag}: none 형식 오류')
    return errs


# ── 비상용 사본 — 표 조회 실패·형식 오류일 때만 쓴다(정본은 표 urgency_rules, #53과 같은 구조) ──
# 표는 자동으로 따라오지 않으므로 **표의 공통 규칙을 고치면 이 사본도 같이 고칠 것** — 사내판도 다리 반입이 실패하면
# 이 사본으로 돈다(2026-09-25 사내 공통 규칙 삭제 뒤). 규칙 id는 영구 불변 — 이름을 바꿔도 id 유지.
_MINISTRY = ['과기정통부', '과학기술정보통신부', '방통위', '방미통위', '방송통신위', '전파연구원', '중앙전파관리소']
_FIRE = ['소방본부', '소방서', '소방재난본부', '소방청', '소방학교']
URGENCY_RULES_FALLBACK = [
    {'id': 'obituary', 'position': 10, 'mode': 'min', 'level': '보통',
     'any_words': ['부고', '모친상', '부친상', '빙모상', '장인상', '조모상', '조부상'],
     'and_any': [], 'none_words': [],
     'note': '부고 — 부처·업계 인사 경조사는 최소 보통(기관명이 든 부고가 아래 규칙으로 가지 않게 맨 앞)'},
    {'id': 'skt_gukgam_witness', 'position': 20, 'mode': 'min', 'level': '긴급',
     'any_words': ['SK텔레콤', 'SKT', '통신3사', '이통3사', '통신 3사', '이통 3사', '이동통신 3사'],
     'and_any': [['국감', '국정감사'], ['증인', '참고인', '소환', '출석', '국감행', '국감장']],
     'none_words': [],
     'note': '국정감사 증인·참고인 채택·소환·출석(SKT·통신3사 일괄) — 전 팀 공통 최소 긴급'},
    {'id': 'ministry_personnel', 'position': 30, 'mode': 'min', 'level': '보통',
     'any_words': list(_MINISTRY),
     'and_any': [['인사', '인사이동', '인사 발령', '인사발령', '임명', '취임', '내정', '발탁', '승진', '전보', '보직']],
     'none_words': ['인사말', '인사이드'],   # 「인사말하는 장관」·「디시인사이드」 오탐 8건(60일 실측, 2026-09-25 사내 요청 + 운영자 결정)
     'note': '소관 부처·기관 인사 — 최소 보통'},
    {'id': 'assembly_law', 'position': 40, 'mode': 'min', 'level': '보통',
     'any_words': ['과방위', '국정감사', '전기통신사업법'],
     'and_any': [], 'none_words': [],
     'note': '과방위·국정감사·전기통신사업법 — 최소 보통'},
    {'id': 'ministry_telecom', 'position': 50, 'mode': 'min', 'level': '보통',
     'any_words': list(_MINISTRY),
     'and_any': [['이동통신', '통신사', '통신3사', '이통3사', 'SK텔레콤', 'SKT', 'LG유플러스', '5G', '6G',
                  '기지국', '주파수', '전파', '통신망', '전기통신', '알뜰폰', '요금제', '통신요금', '단말',
                  '로밍', '와이파이', '무선국', '방송통신', '위성통신']],
     'none_words': [],
     'note': '소관 부처·기관 + 통신 사안 — 최소 보통'},
    # 09-29 운영자가 대시보드에서 추가(긴급 과잉 재검토 — 창원소방본부 불시훈련 PS-LTE 긴급 오판), 사본은 09-30에 맞춤
    {'id': 'fire_drill_telecom', 'position': 55, 'mode': 'set', 'level': '보통',
     'any_words': list(_FIRE),
     'and_any': [['훈련'], ['통신사', '이통사', '이통3사', '통신3사', '통신 3사', '이동통신', 'SK텔레콤', 'SKT', 'KT',
                           'LG유플러스', 'LGU+', '유플러스', '재난안전통신망', '재난망', 'PS-LTE']],
     'none_words': ['장애', '먹통', '불통', '두절', '마비', 'KTX', 'KT&G'],
     'note': '소방 기관 훈련 중 통신사·재난안전통신망이 걸린 것 — 보통으로 지정(AI 생략), 사고 낱말이 있으면 AI 판정'},
    {'id': 'fire_drill', 'position': 60, 'mode': 'set', 'level': '참고',
     'any_words': list(_FIRE),
     'and_any': [['훈련']],
     'none_words': ['장애', '먹통', '불통', '두절', '마비', 'SK텔레콤', 'SKT'],
     'note': '소방 기관 훈련 기사(통신 무관) — 참고로 지정(AI 생략), 사고 낱말이나 SKT가 있으면 AI 판정'},
    # 09-30 운영자 지시 — SKT 대표 발언 기사가 참고로 떨어진 뒤. 맨 뒤라 국감 증인(긴급)·소방 훈련(지정)이 먼저 정한다
    {'id': 'skt_related', 'position': 70, 'mode': 'min', 'level': '보통',
     'any_words': ['SK텔레콤', 'SKT', '에스케이텔레콤'],
     'and_any': [], 'none_words': [],
     'note': 'SKT 관련 기사 — 최소 보통'},
]
