# -*- coding: utf-8 -*-
"""재보도 내림 R1 · 새 소식 판정 R2 · 대표–장차관 만남 M(2026-12-10 운영자 결정 「긴급 = 회사 임팩트 + 새 소식」 —
설계 local_docs/긴급도_임팩트기준_261210/초안_임팩트기준_261210.md §3, ⚠️ Fable 재검토 대상) — 네트워크 없이.

  · 스위치: app_config.urgency_repeat — 행 없음·읽기 실패·모르는 값 = off. 스위치를 안 읽은 프로세스 = off·새 조회 0번.
  · 잠금: 새 소식 판정의 도구·팔·입력 꼴·상한·기관 표(urgency_repeat.lock_text) — 고치면 측정(tools_urgency_replay)부터 다시.
    판정 글 파일(저장소 밖)의 지문, 머리표·값이 수집기와 같은 글자, temperature= 자리 수, api_usage 표지.
  · 「내리기 전 등급」 도우미: Python ≡ 공유 케이스 파일(JS 쪽은 tests/urgency_rules.test.js가 같은 파일로).
  · 핵심(_suppress_core): 갈고리 없음 ≡ 「아무것도 안 정하는」 갈고리 / R2 repeat → 「[새소식아님]」 억제 행 / 만남 대표·묶음 /
    🔁 리마인드는 R2가 묻지 않음 / 갈고리가 죽으면 알림(fail-open).
  · 공통 포장: off = 종전 조회 글자 그대로 / R1 켬·끔의 알림 목록·억제 기록이 같다(재보도를 보통으로 저장한 DB ≡ 긴급으로 둔 DB) /
    사람이 고친 기사는 저장값 / 그림자 = 기록만 / 켬 = 억제 + 받는 단위가 따를 결과 / 실패가 쌓이면 그 실행은 묻지 않음.
  · R1 쓰기(save_repeat_lowering): 대상·조건부 UPDATE·사람 수정·복원 제외·실패 재시도, importance_feedback에는 쓰지 않는다.
  · 복원: 재보도로 내린 기사는 사람이 올린 증거가 있을 때만, 단위 억제 행을 복원 행으로 바꿔 넣는다.
  · 받는 단위: R1 켬·끔의 단위 알림이 같다(자기 계산을 하는 단위). 발송 직전 재확인(Edge)은 tests/subscriber_hold.test.ts.
  · 재연 도구(tools_urgency_replay): 메모리 DB의 조건 해석, 작은 흐름에서 base ≡ R1.
"""
import contextlib
import hashlib
import inspect
import io
import json
import os
import sys
import unittest
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace
from unittest import mock

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
for _p in (ROOT, os.path.join(ROOT, 'tests')):
    if _p not in sys.path:
        sys.path.insert(0, _p)
os.environ.setdefault('SUPABASE_URL', 'http://localhost')
os.environ.setdefault('SUPABASE_SERVICE_KEY', 'test-service-key')

import crawler                       # noqa: E402
import news_dedup                    # noqa: E402
import subscriber_notify             # noqa: E402
import urgency_repeat as UR          # noqa: E402
import urgency_rules                 # noqa: E402
import test_audience_alerts as TA    # noqa: E402
import tools_urgency_replay as RP    # noqa: E402
from tools_urgency_replay import MemDb  # noqa: E402

KST = timezone(timedelta(hours=9))
ON = {'lower': 'on', 'judge': 'off'}
OFF = {'lower': 'off', 'judge': 'off'}
# 도구·팔·입력 꼴·상한·머리표·기관 표의 지문 — 바꾸면 이 값도 바뀐다(tools_urgency_replay로 다시 잰 뒤에만 고칠 것)
LOCK_REPEAT = '1066da67ec514510423cb048b4f2d7a0d4b28937531b04118bc78cc3e1c5fd80'


def _quiet(fn, *a, **k):
    out = io.StringIO()
    with contextlib.redirect_stdout(out):
        r = fn(*a, **k)
    return r, out.getvalue()


def _ago(hours: float) -> str:
    return (datetime.now(KST) - timedelta(hours=hours)).isoformat()


def _nf(nid, title, hours_ago, urgency='긴급', **kw):
    row = {'id': 'id-' + nid, 'url': 'https://n/' + nid, 'title': title, 'created_at': _ago(hours_ago), 'urgency': urgency,
           'importance': None, 'origin': None, 'source': '매체', 'tags': ['market'], 'published_at': _ago(hours_ago),
           'event': '', 'screen_text': '', 'content': '', 'urgency_lowered_by': None, 'urgency_check_restored_at': None,
           'urgency_check_capped': None, 'urgency_v2_basis': None, 'urgency_event_of': None}
    row.update(kw)
    return row


def _item(nid, title, **kw):
    it = {'title': title, 'url': 'https://n/' + nid, 'source': '매체', 'tags': ['market'], 'urgency': '긴급',
          'published_at': _ago(0.2)}
    it.update(kw)
    return it


def _tool_resp(inp):
    return SimpleNamespace(content=[SimpleNamespace(type='tool_use', input=inp)], stop_reason='tool_use', usage=None)


class _Patched(unittest.TestCase):
    """수집기 전역을 시험마다 깨끗이 — 스위치·판정 기록·메모."""
    MODE = None

    def setUp(self):
        self.tg = []                 # 시험 중 운영자 봇으로 나가려던 글 — 실제 발송은 어떤 시험에서도 하지 않는다(F6 줄 포함)
        ps = [mock.patch.object(crawler.notify, 'send_telegram', lambda t, **k: self.tg.append(t) or False),
              mock.patch.object(crawler, '_REPEAT_MODE', [dict(self.MODE) if self.MODE else None]),
              mock.patch.object(crawler, '_REPEAT_RESULTS', []),
              mock.patch.object(crawler, '_REPEAT_FAILS', [0]),
              mock.patch.object(crawler, '_REPEAT_COLS_OK', [True]),
              mock.patch.object(crawler, '_COMMON_ALERT', None),
              mock.patch.object(crawler, '_EVENT_LINKS', []),
              mock.patch.dict(crawler._GROUP_MEMO, {}, clear=True),
              mock.patch.dict(crawler._MATCH_MEMO, {}, clear=True),
              mock.patch.dict(crawler._INSERTED_IDS, {}, clear=True),
              mock.patch.object(crawler, 'ANTHROPIC_API_KEY', 'k'),
              mock.patch.object(news_dedup, 'group_same_event', TA.FakeGroup({})),
              mock.patch.object(news_dedup, 'match_prior_reports', TA.FakeMatch({}))]
        for p in ps:
            p.start()
            self.addCleanup(p.stop)

    def mode(self, **kw):
        crawler._REPEAT_MODE[0] = dict(OFF, **kw)

    def suppress(self, db, items):
        with mock.patch.object(crawler, 'sb', db):
            reps, out = _quiet(crawler.suppress_repeat_alerts, items)
        return reps, out


# ── 스위치 ───────────────────────────────────────────────────────────────────────────────────────
class TestSwitch(_Patched):
    def test_parse(self):
        f = UR.parse_switch
        self.assertEqual(f({'lower': 'on', 'judge': 'shadow'}), {'lower': 'on', 'judge': 'shadow'})
        self.assertEqual(f('{"lower": "on", "judge": "on"}'), {'lower': 'on', 'judge': 'on'})
        self.assertEqual(f({'lower': 'shadow', 'judge': 'yes'}), OFF, '모르는 값은 그 칸 off')
        self.assertEqual(f({'lower': True, 'judge': 'shadow'}), {'lower': 'off', 'judge': 'shadow'}, '다른 칸은 읽은 대로')
        for bad in (None, '', 'on', '[1]', '{', 3, ['on']):
            self.assertEqual(f(bad), OFF, repr(bad))

    def test_judge_on_needs_lower_on(self):
        """F2 — judge on은 lower on일 때만. lower가 꺼진 채 R2·M이 묻은 기사는 긴급으로 남아 「긴급으로 올리기」(복원 길)가 없다."""
        for v in ({'lower': 'off', 'judge': 'on'}, {'judge': 'on'}, '{"judge": "on"}', {'lower': True, 'judge': 'on'}):
            got, out = _quiet(UR.parse_switch, v)
            self.assertEqual(got, {'lower': 'off', 'judge': 'shadow'}, repr(v))
            self.assertEqual(out.count('\n'), 1, '낮췄다는 한 줄')
            self.assertIn('lower on일 때만', out)
        for v in ({'lower': 'on', 'judge': 'on'}, {'lower': 'off', 'judge': 'shadow'}, {'lower': 'on', 'judge': 'off'}, {}):
            got, out = _quiet(UR.parse_switch, v)
            self.assertEqual((got, out), (dict(OFF, **v), ''), repr(v))
        # 수집기가 읽는 길(load_switch → parse_switch)에서도 같다 — 스위치 행이 그 조합이어도 그 실행은 그림자
        db = MemDb({'app_config': [{'key': 'urgency_repeat', 'value': '{"lower": "off", "judge": "on"}'}]})
        with mock.patch.object(crawler, 'sb', db):
            got, out = _quiet(crawler.load_urgency_repeat_mode)
        self.assertEqual((got, crawler._repeat_mode()), ({'lower': 'off', 'judge': 'shadow'},) * 2)
        self.assertEqual(crawler._repeat_extra_cols(), '', '그림자는 받는 단위 조회를 바꾸지 않는다')

    def test_load(self):
        self.assertEqual(UR.load_switch(MemDb({'app_config': []})), OFF, '행 없음 = off')
        db = MemDb({'app_config': [{'key': 'urgency_repeat', 'value': '{"lower": "on", "judge": "shadow"}'},
                                   {'key': 'other', 'value': '{"lower": "off"}'}]})
        self.assertEqual(UR.load_switch(db), {'lower': 'on', 'judge': 'shadow'})
        db2 = MemDb({'app_config': [{'key': 'urgency_repeat', 'value': {'lower': 'on'}}]})     # jsonb로 저장된 꼴
        self.assertEqual(UR.load_switch(db2), {'lower': 'on', 'judge': 'off'})
        got, out = _quiet(UR.load_switch, MemDb(fail={'app_config'}))
        self.assertEqual(got, OFF, '읽기 실패 = off')
        self.assertIn('스위치 읽기 실패', out)

    def test_unread_process_is_off_and_main_reads_once(self):
        self.assertEqual(crawler._repeat_mode(), OFF, '스위치를 안 읽은 프로세스(시험·도구) = off')
        db = MemDb({'app_config': [{'key': 'urgency_repeat', 'value': '{"lower": "on", "judge": "on"}'}]})
        crawler._REPEAT_RESULTS.append({'x': 1})
        with mock.patch.object(crawler, 'sb', db):
            got, out = _quiet(crawler.load_urgency_repeat_mode)
        self.assertEqual((got, crawler._repeat_mode()), ({'lower': 'on', 'judge': 'on'},) * 2)
        self.assertEqual(crawler._REPEAT_RESULTS, [], '지난 실행의 판정 기록은 비운다')
        self.assertIn('보통 저장(R1) on · 새 소식 판정(R2·M) on', out)
        src = inspect.getsource(crawler.main)
        self.assertEqual(src.count('load_urgency_repeat_mode()'), 1, 'main이 실행마다 한 번 읽는다')
        self.assertLess(src.index('load_urgency_repeat_mode()'), src.index('suppress_repeat_alerts(urgent_items)'))
        for fn in ('send_repeat_notice()', 'save_repeat_records()', 'save_repeat_lowering()'):
            self.assertEqual(src.count(fn), 1, fn)
            self.assertGreater(src.index(fn), src.index('suppress_repeat_alerts(urgent_items)'), f'{fn}는 알림 판정 뒤')
        self.assertGreater(src.index('save_repeat_lowering()'), src.index('save_event_links()'), '보통 저장은 큐·즉시 배달·사건 연결 뒤')

    def test_off_everything_is_noop_without_queries(self):
        db = MemDb()
        with mock.patch.object(crawler, 'sb', db):
            self.assertEqual(_quiet(crawler.save_repeat_lowering)[0], 0)
            self.assertEqual(_quiet(crawler.save_repeat_records)[0], 0)
            self.assertFalse(_quiet(crawler.send_repeat_notice)[0])
        self.assertEqual(db.log, [], '꺼져 있으면 조회 0번')
        self.assertEqual(crawler._repeat_extra_cols(), '')


# ── 잠금 ─────────────────────────────────────────────────────────────────────────────────────────
class TestLocks(unittest.TestCase):
    def test_tool_arms_input_shape_locked(self):
        self.assertEqual(hashlib.sha256(UR.lock_text().encode('utf-8')).hexdigest(), LOCK_REPEAT,
                         '새 소식 판정의 도구·팔·입력 꼴·상한·기관 표가 바뀌었다 — 재연 도구로 다시 잰 뒤 잠금을 고칠 것')

    def test_judge_text_file_matches_lock_when_present(self):
        if UR.JUDGE_TEXT is None and not os.path.exists(UR.JUDGE_FILE):
            self.skipTest('판정 글 파일은 저장소 밖(local_docs) — 이 환경엔 없다')
        txt = UR.JUDGE_TEXT
        if txt is None:
            with open(UR.JUDGE_FILE, encoding='utf-8') as f:
                txt = f.read()
        self.assertEqual(hashlib.sha256(txt.encode('utf-8')).hexdigest(), UR.JUDGE_SHA256)
        sysm = UR.judge_system(txt)
        self.assertFalse(sysm.startswith(UR.JUDGE_HEAD_PREFIX), '초안 표지 줄은 모델에 보내지 않는다')
        self.assertTrue(txt.endswith(sysm.rstrip('\n')) or sysm.rstrip('\n') in txt, '표지 한 줄만 뗀다 — 나머지는 글자 그대로')

    def test_wrong_hash_means_no_judge(self):
        with mock.patch.object(UR, '_JUDGE_CACHE', [None]), mock.patch.object(UR, 'JUDGE_TEXT', '다른 글'):
            got, out = _quiet(UR.judge_text)
        self.assertIsNone(got)
        self.assertIn('지문이 잠금과 다르다', out)
        with mock.patch.object(UR, '_JUDGE_CACHE', [None]), mock.patch.object(UR, 'JUDGE_TEXT', None), \
                mock.patch.object(UR, 'JUDGE_FILE', os.path.join(ROOT, '없는_파일.txt')):
            self.assertIsNone(UR.judge_text(), '파일이 없으면(Actions) 묻지 않는다')

    def test_marks_and_values_same_letters(self):
        self.assertEqual((crawler.REPEAT_MARK_NEW, crawler.REPEAT_MARK_MEET), (UR.MARK_REPEAT, UR.MARK_MEET))
        self.assertEqual(urgency_rules.LOWERED_REPEAT, UR.LOWERED_BY)
        self.assertEqual(UR.SWITCH_KEY, 'urgency_repeat')
        for m in (UR.MARK_REPEAT, UR.MARK_MEET):
            self.assertFalse(m.startswith('[리마인드]'), '사슬·사내 다리가 「나간 기사」로 읽지 않는 머리표')
        self.assertEqual(crawler._sem_titles_from_log([{'article_title': 'a', 'shared_keywords': UR.MARK_REPEAT + ' 같은 발표'},
                                                       {'article_title': 'b', 'shared_keywords': UR.MARK_MEET},
                                                       {'article_title': 'c', 'shared_keywords': '가,나,다'}]), {'a', 'b'})

    def test_temperature_sites_unchanged(self):
        """온도 인자는 지금 두 자리(crawler._urgency_call_kw · news_dedup.match_prior_reports) — 새 모듈은 그 글자를 쓰지 않는다
        (H45T0 팔을 운영 팔로 고르면 「세 번째 자리」 = 운영자 결정 사항)."""
        with open(os.path.join(ROOT, 'urgency_repeat.py'), encoding='utf-8') as f:
            self.assertEqual(f.read().count('temperature='), 0)
        self.assertNotIn('sampling', UR.JUDGE_ARMS[UR.JUDGE_ARM], '기본 팔은 온도 인자가 없다')
        self.assertNotIn('temperature', UR.judge_request('u', 's'))
        self.assertEqual(UR.judge_request('u', 's', 'H45T0')['temperature'], 0)

    def test_api_usage_label_and_no_matcher_use(self):
        src = inspect.getsource(UR.judge_new)
        self.assertIn('client.messages.create(', src, 'api_usage 표지 = 부르는 함수 이름(urgency_repeat.py:judge_new)')
        self.assertEqual(UR.JUDGE_SITE, 'urgency_repeat.py:judge_new')
        with open(os.path.join(ROOT, 'urgency_repeat.py'), encoding='utf-8') as f:
            whole = f.read()
        self.assertIn('api_usage.install()', whole)
        self.assertNotIn('match_prior_reports(', whole, '#263 매처는 여기서 부르지 않는다')

    def test_no_machine_write_to_importance_feedback(self):
        import re
        with open(os.path.join(ROOT, 'crawler.py'), encoding='utf-8') as f:
            src = f.read()
        for m in re.finditer(r"table\('importance_feedback'\)", src):
            tail = src[m.end():m.end() + 200].split('.execute()')[0]
            self.assertFalse(re.search(r'\.(insert|upsert|update|delete)\(', tail), tail[:80])


# ── 판정 요청·해석·후보·만남(모듈) ───────────────────────────────────────────────────────────────
class TestJudgeModule(unittest.TestCase):
    CANDS = [{'title': '과기정통부 5G 품질평가 결과 발표', 'at': '2026-12-01T00:30:00+00:00', 'snip': '요약 ' * 80},
             {'title': '시각 없는 기사', 'at': None, 'snip': ''}]

    def test_request_shape(self):
        req = UR.judge_request('사용자 글', '시스템 글')
        self.assertEqual(req['model'], 'claude-haiku-5-5')
        self.assertEqual(req['thinking'], {'type': 'disabled'})
        self.assertEqual(req['tool_choice'], {'type': 'tool', 'name': 'record_new'})
        self.assertEqual(req['tools'], [UR.JUDGE_TOOL])
        self.assertEqual(req['system'], [{'type': 'text', 'text': '시스템 글'}])
        self.assertEqual(req['messages'], [{'role': 'user', 'content': '사용자 글'}])
        self.assertEqual(req['max_tokens'], UR.JUDGE_MAX_TOKENS)
        self.assertNotIn('thinking', UR.judge_request('u', 's', 'H45T0'))

    def test_user_msg(self):
        um = UR.judge_user_msg({'title': '  제목\n둘째 줄 ', 'body': '가' * 1000}, self.CANDS)
        lines = um.split('\n')
        self.assertEqual(lines[:2], ['[기사]', '제목: 제목 둘째 줄'])
        self.assertEqual(lines[2], '가' * UR.ARTICLE_BODY_MAX)
        self.assertEqual(lines[3:5], ['', '[이미 알린 기사]'])
        self.assertTrue(lines[5].startswith('1. (12-01 09:30) 과기정통부 5G 품질평가 결과 발표 — 요약 요약'), lines[5])
        self.assertLessEqual(len(lines[5].split(' — ', 1)[1]), UR.CAND_SNIP_MAX)
        self.assertEqual(lines[6], '2. 시각 없는 기사')
        self.assertEqual(UR.judge_user_msg({'title': '제목', 'body': ''}, self.CANDS).split('\n')[:3],
                         ['[기사]', '제목: 제목', ''], '본문이 없으면 본문 줄도 없다')

    def test_parse(self):
        p = UR.parse_judge
        self.assertEqual(p(_tool_resp({'verdict': 'repeat', 'same_as': 2, 'what': '같은 발표 ' * 20}), 2),
                         {'ok': True, 'verdict': 'repeat', 'same_as': 1, 'what': ('같은 발표 ' * 20).strip()[:UR.WHAT_MAX]})
        self.assertEqual(p(_tool_resp({'verdict': 'new', 'same_as': 0, 'what': '과징금 확정'}), 2)['verdict'], 'new')
        for bad in (0, 3, -1, '1', None, True):
            r = p(_tool_resp({'verdict': 'repeat', 'same_as': bad, 'what': ''}), 2)
            self.assertEqual((r['ok'], r['verdict'], r['same_as'], r.get('why')), (True, 'new', None, 'range'), repr(bad))
        r = p(_tool_resp({'verdict': '애매', 'same_as': 1, 'what': ''}), 2)
        self.assertEqual((r['ok'], r['verdict'], r['why']), (False, 'new', 'schema'))
        r = p(SimpleNamespace(content=[SimpleNamespace(type='text', text='repeat')]), 2)
        self.assertEqual((r['ok'], r['verdict'], r['why']), (False, 'new', 'parse'))

    def test_judge_new_fail_open_and_call(self):
        art = {'title': '기사', 'body': '본문'}
        with mock.patch.object(UR, 'judge_text', lambda: '판정 글'):
            self.assertEqual(UR.judge_new(art, self.CANDS, '')['why'], 'nokey')
            self.assertEqual(UR.judge_new(art, [], 'k')['why'], 'nocand')
            seen = {}

            class _Client:
                def __init__(self, **kw):
                    seen['client'] = kw
                    self.messages = self

                def create(self, **kw):
                    seen['req'] = kw
                    return _tool_resp({'verdict': 'repeat', 'same_as': 1, 'what': '같은 발표'})
            with mock.patch.object(UR.anthropic, 'Anthropic', _Client):
                got = UR.judge_new(art, self.CANDS * 4, 'k')
            self.assertEqual((got['ok'], got['verdict'], got['same_as']), (True, 'repeat', 0))
            self.assertEqual(seen['client'], {'api_key': 'k', 'timeout': UR.JUDGE_TIMEOUT_S, 'max_retries': 0})
            self.assertEqual(seen['req']['messages'][0]['content'].count('\n') - 4, UR.CAND_MAX, '후보는 최대 5건')

            def boom(**kw):
                raise RuntimeError('529 overloaded')
            with mock.patch.object(UR.anthropic, 'Anthropic', boom):
                got = UR.judge_new(art, self.CANDS, 'k')
            self.assertEqual((got['ok'], got['verdict'], got['why']), (False, 'new', 'error'), '실패 = 새 소식(알림이 나가는 쪽)')
        with mock.patch.object(UR, 'judge_text', lambda: None):
            self.assertEqual(UR.judge_new(art, self.CANDS, 'k')['why'], 'unavailable', '판정 글이 없으면 묻지 않는다')

    def test_pick_candidates(self):
        pool = [{'title': '방미통위 SK텔레콤 과징금 부과 의결', 'at': '2026-12-02T01:00:00+00:00'},
                {'title': 'SK텔레콤 과징금 부과 불복 소송 검토', 'at': '2026-12-03T01:00:00+00:00'},
                {'title': '주파수 경매 일정 발표', 'at': '2026-12-04T01:00:00+00:00'},
                {'title': '방미통위 SK텔레콤 과징금 부과 의결', 'at': '2026-12-01T01:00:00+00:00'}]
        got = UR.pick_candidates('SK텔레콤 과징금 부과 의결 후속', pool)
        self.assertEqual([c['title'] for c in got], ['방미통위 SK텔레콤 과징금 부과 의결', 'SK텔레콤 과징금 부과 불복 소송 검토'],
                         '겹침 많은 순, 같은 제목은 한 번, 겹침 없는 기사는 뺀다')
        got = UR.pick_candidates('SK텔레콤 과징금 부과 의결 후속', pool, must_titles=['주파수 경매 일정 발표'])
        self.assertEqual(got[0]['title'], '주파수 경매 일정 발표', '①이 넘긴 사건의 대표는 겹침과 무관하게 맨 앞')
        self.assertEqual(UR.pick_candidates('위성 통신 사업자 선정', pool), [], '겹치는 후보가 없으면 묻지 않는다')
        self.assertEqual(UR.pick_candidates('주파수 경매 일정 발표', pool), [], '자기 제목과 같은 기사는 후보가 아니다')
        many = [{'title': f'SK텔레콤 과징금 부과 속보 {k}', 'at': f'2026-12-0{k + 1}T01:00:00+00:00'} for k in range(8)]
        got = UR.pick_candidates('SK텔레콤 과징금 부과 의결', many)
        self.assertEqual(len(got), UR.CAND_MAX)
        self.assertEqual(got[0]['title'], 'SK텔레콤 과징금 부과 속보 7', '겹침이 같으면 최근 순')
        common = news_dedup.extract_keywords('SK텔레콤 과징금 부과')
        self.assertEqual(UR.pick_candidates('SK텔레콤 과징금 부과 의결', many, common=common), [], '공통 낱말만 겹치면 후보가 아니다')
        # 수집기는 낱말 꼴을 _fb_tokens(소문자·「sk텔레콤」 한 낱말)로 넘긴다 — _FB_COMMON이 그 꼴의 표다
        pool2 = [{'title': 'SK텔레콤 5G 요금제 개편', 'at': '2026-12-02T01:00:00+00:00'},
                 {'title': 'KT 해킹 사고 조사 결과', 'at': '2026-12-02T02:00:00+00:00'}]
        kw = dict(common=crawler._FB_COMMON, tokens=crawler._fb_tokens)
        self.assertEqual([c['title'] for c in UR.pick_candidates('SK텔레콤 해킹 과징금 의결', pool2, **kw)],
                         ['KT 해킹 사고 조사 결과'], '회사 이름만 겹치는 기사는 후보가 아니다')
        self.assertEqual(len(UR.pick_candidates('SK텔레콤 해킹 과징금 의결', pool2)), 2, '표와 꼴이 안 맞으면 회사 이름으로도 걸린다')
        src = inspect.getsource(crawler._repeat_hooks)
        self.assertIn('common=_FB_COMMON', src)
        self.assertIn('tokens=_fb_tokens', src)

    def test_meet(self):
        a = UR.meet_agencies('SK텔레콤 대표, 과기정통부 장관과 간담회', '방통위는 … ' + '가' * 400 + ' 공정거래위원회')
        self.assertEqual(a, {'과기정통부', '방미통위'}, '제목 + 본문 앞 300자')
        self.assertTrue(UR.meet_differs({'과기정통부'}, {'공정위'}))
        self.assertFalse(UR.meet_differs({'과기정통부'}, {'과기정통부', '공정위'}))
        self.assertFalse(UR.meet_differs(set(), {'공정위'}), '한쪽이라도 못 뽑으면 같은 만남으로 본다')
        self.assertFalse(UR.meet_differs(set(), set()))
        items = [{'content': '', 'published_at': '2026-12-09T01:00:00+00:00'},
                 {'content': '본문', 'published_at': '2026-12-09T03:00:00+00:00'},
                 {'content': '본문', 'published_at': '2026-12-09T02:00:00+00:00'}]
        self.assertEqual(UR.pick_meet_rep(items), 2, '본문 있는 기사 → 이른 시각')
        self.assertEqual(UR.pick_meet_rep([]), -1)


# ── 「내리기 전 등급」 도우미 ─────────────────────────────────────────────────────────────────────
class TestPreLowerHelper(unittest.TestCase):
    def test_python_matches_shared_cases(self):
        with open(os.path.join(ROOT, 'tests', 'fixtures', 'urgency_prelower_cases.json'), encoding='utf-8') as f:
            cases = json.load(f)
        cases = cases['cases'] if isinstance(cases, dict) else cases
        self.assertGreaterEqual(len(cases), 12)
        for c in cases:
            got = urgency_rules.pre_lower_level(c['level'], c.get('lowered_by'), c.get('human_edited', False))
            self.assertEqual(got, c['expect'], c.get('name') or c)

    def test_js_has_same_helper(self):
        with open(os.path.join(ROOT, 'supabase', 'functions', '_shared', 'urgency_rules.js'), encoding='utf-8') as f:
            js = f.read()
        self.assertIn('function preLowerLevel(', js)
        self.assertIn("LOWERED_REPEAT = 'repeat'", js.replace('"', "'"))


# ── 핵심(_suppress_core) ─────────────────────────────────────────────────────────────────────────
class TestCoreHooks(unittest.TestCase):
    def _prior(self, *rows):
        return crawler._prior_entries([{'title': t, 'url': 'https://p/' + str(k), 'created_at': _ago(h)}
                                       for k, (t, h) in enumerate(rows)], set())

    def _core(self, items, prior_rows=(), chain=None, **kw):
        prior, prior_at = self._prior(*prior_rows)
        return crawler._suppress_core(items, prior, prior_at, dict(chain or {}), None, **kw)

    def test_no_hook_equals_do_nothing_hook(self):
        pub = _ago(0.2)                                   # 세 번 만드는 사이 시각이 달라지지 않게 고정

        def mk():
            return [_item('a', '통신사 해킹 과징금 부과 결정 후속 보도', published_at=pub),
                    _item('b', '위성 통신 신규 사업자 선정 결과', published_at=pub),
                    _item('c', '위성 통신 신규 사업자 선정 결과 반응', published_at=pub)]
        pr = [('통신사 해킹 과징금 부과 결정', 2)]
        a = self._core(mk(), pr)
        b = self._core(mk(), pr, repeat={'meet': lambda items: {}, 'judge': lambda p, h: [None] * len(p)})
        c = self._core(mk(), pr, repeat={})
        self.assertEqual(a, b)
        self.assertEqual(a, c)
        self.assertEqual([r['title'] for r in a[0]], ['위성 통신 신규 사업자 선정 결과'])
        self.assertEqual([r['shared_keywords'] for r in a[1]][-1], '[실행내묶음]')

    def test_judge_repeat_becomes_suppress_row_before_run_grouping(self):
        items = [_item('a', '5G 품질평가 결과 통신 3사 순위'), _item('b', '알뜰폰 도매대가 인하 확정')]
        seen = {}

        def judge(passed, handed):
            seen['titles'] = [p['title'] for p in passed]
            return [{'matched_title': '과기정통부 5G 품질평가 발표', 'mark': '[새소식아님] 같은 발표'}, None]
        reps, sup, rem, merged = self._core(items, repeat={'judge': judge})
        self.assertEqual(seen['titles'], ['5G 품질평가 결과 통신 3사 순위', '알뜰폰 도매대가 인하 확정'], '기사별로, 묶기 전에')
        self.assertEqual([r['title'] for r in reps], ['알뜰폰 도매대가 인하 확정'])
        self.assertEqual(sup, [{'article_title': '5G 품질평가 결과 통신 3사 순위', 'article_url': 'https://n/a',
                                'matched_title': '과기정통부 5G 품질평가 발표', 'shared_keywords': '[새소식아님] 같은 발표'}])
        self.assertEqual((rem, merged), ([], 0))
        reps2, sup2, _, _ = self._core([_item('a', '5G 품질평가 결과')], repeat={'judge': lambda p, h: [{'matched_title': 'X'}]})
        self.assertEqual(sup2[0]['shared_keywords'], crawler.REPEAT_MARK_NEW, '머리표를 안 주면 기본 머리표')

    def test_judge_failure_is_fail_open(self):
        def boom(passed, handed):
            raise RuntimeError('죽음')
        lines = []
        items = [_item('a', '5G 품질평가 결과')]
        reps, sup, _, _ = self._core(items, repeat={'judge': boom}, log=lines.append)
        self.assertEqual(([r['title'] for r in reps], sup), (['5G 품질평가 결과'], []))
        self.assertTrue(any('새 소식 판정 실패' in x for x in lines))
        reps, sup, _, _ = self._core([_item('a', '5G 품질평가 결과')], repeat={'judge': lambda p, h: None})
        self.assertEqual(len(reps), 1, 'None = 묻지 않음')

    def test_remind_item_is_not_judged_away(self):
        """🔁 리마인드로 통과한 기사는 새 소식 판정이 재보도라 해도 나간다(#181 — 하루 1회 되살림은 그대로)."""
        items = [_item('a', '통신사 해킹 은폐 의혹 조사 확대')]
        prior, prior_at = self._prior(('통신사 해킹 은폐 의혹', 30))
        reps, sup, rem, _ = crawler._suppress_core(
            items, prior, prior_at, {}, None, match_fn=lambda new, old: [0],
            repeat={'judge': lambda p, h: [{'matched_title': '통신사 해킹 은폐 의혹'}]})
        self.assertEqual([r.get('_remind') for r in reps], ['2일째'])
        self.assertEqual((sup, len(rem)), ([], 1))

    def test_handed_rep_is_passed_to_judge(self):
        """①이 넘긴 기사(키워드 일치, 대표 18시간 초과)의 대표 제목이 판정 갈고리에 전달된다(후보 맨 앞에 넣으라는 표시)."""
        items = [_item('a', '통신사 해킹 과징금 부과 결정 후속 보도')]
        prior, prior_at = self._prior(('통신사 해킹 과징금 부과 결정', 20))
        got = {}

        def judge(passed, handed):
            got.update({'handed': dict(handed), 'ids': [id(p) for p in passed]})
            return [None]
        crawler._suppress_core(items, prior, prior_at, {}, None, repeat={'judge': judge})
        self.assertEqual(got['handed'], {got['ids'][0]: '통신사 해킹 과징금 부과 결정'})

    def test_meet_rep_and_bound(self):
        a = _item('a', 'SK텔레콤 대표 과기정통부 장관 간담회 개최')
        b = _item('b', 'SK텔레콤 대표 과기정통부 장관 간담회 개최 현장')
        c = _item('c', '주파수 경매 일정 발표')
        prior_rows = [('SK텔레콤 대표 과기정통부 장관 간담회 개최 예고', 1)]      # 18시간 안 — 낱말로는 a·b가 여기에 걸린다
        base = self._core([dict(a), dict(b), dict(c)], prior_rows)
        self.assertEqual([r['title'] for r in base[0]], ['주파수 경매 일정 발표'], '갈고리가 없으면 종전대로 낱말 억제')
        asked = []

        def meet(items):
            return {id(items[0]): ('rep', None), id(items[1]): ('bound', items[0]['title'])}

        def judge(passed, handed):
            asked.extend(p['title'] for p in passed)
            return [None] * len(passed)
        ia, ib, ic = dict(a), dict(b), dict(c)
        reps, sup, _, _ = self._core([ia, ib, ic], prior_rows, repeat={'meet': meet, 'judge': judge})
        self.assertEqual(asked, ['주파수 경매 일정 발표'], '만남 대표·묶음은 새 소식 판정에 묻지 않는다')
        self.assertEqual({r['title'] for r in reps}, {a['title'], c['title']}, '만남 대표는 ①·①-2를 따르지 않고 나간다')
        self.assertEqual(sup, [{'article_title': b['title'], 'article_url': b['url'], 'matched_title': a['title'],
                                'shared_keywords': '[만남]'}])
        # 받는 단위가 공통 R2 결과를 옮길 때는 머리표를 셋째 원소로 준다
        _, sup2, _, _ = self._core([dict(b)], repeat={'meet': lambda its: {id(its[0]): ('bound', 'X', '[새소식아님] 같은 발표')}})
        self.assertEqual(sup2[0]['shared_keywords'], '[새소식아님] 같은 발표')

        def dead(items):
            raise RuntimeError('조회 실패')
        lines = []
        reps3, _, _, _ = self._core([dict(c)], repeat={'meet': dead}, log=lines.append)
        self.assertEqual(len(reps3), 1)
        self.assertTrue(any('만남 묶기 실패' in x for x in lines), '갈고리가 죽으면 묶지 않고 진행')

    def test_meet_rep_stays_representative_in_run_grouping(self):
        """F4 — 만남 대표는 실행 안 묶음의 맨 앞이다. 낱말을 나누는 다른 기사와 묶여도 대표로 남아야 사슬 밖에 있고, 다음 실행의
        대표 조회에 잡혀 같은 만남의 후속 기사가 묶인다(뒤에 붙이면 [실행내묶음]으로 묻혀 같은 만남이 다시 나갔다)."""
        m = _item('m', 'SK텔레콤 대표 과기정통부 장관 간담회 개최')
        o = _item('o', 'SK텔레콤 대표 과기정통부 장관 간담회 개최 배경 분석')
        base, sup0, _, _ = self._core([dict(o), dict(m)])
        self.assertEqual(([r['title'] for r in base], [s['article_title'] for s in sup0]), ([o['title']], [m['title']]),
                         '갈고리가 없으면 종전대로 앞선 기사가 대표')

        def meet(items):
            return {id(it): ('rep', None) for it in items if it['url'] == m['url']}
        reps, sup, _, _ = self._core([dict(o), dict(m)], repeat={'meet': meet})
        self.assertEqual([r['title'] for r in reps], [m['title']], '만남 대표가 묶음의 대표로 남는다')
        self.assertEqual([(s['article_title'], s['matched_title'], s['shared_keywords']) for s in sup],
                         [(o['title'], m['title'], '[실행내묶음]')])
        self.assertNotIn(m['title'], {s['article_title'] for s in sup}, '대표는 억제 사슬에 들어가지 않는다')

    def test_kw_skip_keeps_meet_rep_out_of_keyword_pool_only(self):
        it = _item('a', 'SK텔레콤 대표 과기정통부 장관 간담회 뒤 요금 인하 발표')
        pr = [('SK텔레콤 대표 과기정통부 장관 간담회 개최', 1)]
        reps, sup, _, _ = self._core([dict(it)], pr)
        self.assertEqual((len(reps), len(sup)), (0, 1), '격리가 없으면 만남 대표에 낱말로 걸린다')
        seen = {}

        def match(new, old):
            seen['old'] = [o['title'] for o in old]
            return [None]
        prior, prior_at = self._prior(*pr)
        reps, sup, _, _ = crawler._suppress_core([dict(it)], prior, prior_at, {}, None, match_fn=match,
                                                 repeat={'kw_skip': {'SK텔레콤 대표 과기정통부 장관 간담회 개최'}})
        self.assertEqual((len(reps), sup), (1, []), '만남 대표는 ① 낱말 비교군에서만 뺀다')
        self.assertEqual(seen['old'], ['SK텔레콤 대표 과기정통부 장관 간담회 개최'], '①-2 후보로는 남는다')


# ── 공통 포장(suppress_repeat_alerts) ────────────────────────────────────────────────────────────
# 제목 낱말 겹침(news_dedup.extract_keywords): A–B 5 · B–C 3 · A–C 0 · E는 A·B와 1(「과징금」)
A = _nf('a', '방미통위 해킹 사고 과징금 부과 의결', 3)                            # 알림으로 나간 대표
B_TITLE = '해킹 사고 과징금 부과 의결 업계 파장 분석'                              # A의 재보도(낱말로 억제됐던 기사)
C_TITLE = '업계 파장 분석 전문가 진단 잇따라'                                      # B하고만 낱말 3개 이상 겹친다
E_TITLE = '과징금 의결서 공개 임박'                                               # 낱말로는 안 걸리고 A와 1개 겹친다(R2 후보)


def _log(title, matched, mark, hours_ago, url=None):
    return {'article_title': title, 'article_url': url, 'matched_title': matched, 'shared_keywords': mark,
            'created_at': _ago(hours_ago)}


class TestCommonWrapper(_Patched):
    def _tables(self, b_stored='긴급', b_lowered=None, feedback=()):
        b = _nf('b', B_TITLE, 2, urgency=b_stored, urgency_lowered_by=b_lowered)
        return {'news_feed': [dict(A), b, _nf('z', '무관한 보통 기사', 1, urgency='보통')],
                'alert_suppress_log': [_log(B_TITLE, A['title'], '과징금,부과,의결,해킹', 2, 'https://n/b')],
                'importance_feedback': list(feedback), 'subscriber_queue': []}

    def test_off_reads_exactly_as_before(self):
        db = MemDb(self._tables())
        reps, _ = self.suppress(db, [_item('c', C_TITLE)])
        self.assertEqual(reps, [], 'B(긴급)에 낱말로 걸려 억제')
        cols = [e['cols'] for e in db.calls('news_feed', 'select')]
        self.assertEqual(cols, ['title,url,created_at,event,screen_text', 'title,url,urgency,created_at'], '종전 조회 칸 그대로')
        self.assertEqual({e['table'] for e in db.log}, {'news_feed', 'alert_suppress_log'}, '새 표 조회 0번')
        self.assertNotIn('repeat', crawler._COMMON_ALERT)
        self.assertFalse(any(f[0] == 'or' for e in db.calls('news_feed') for f in e['filters']))

    def _alerts(self, mode, **tb):
        self.mode(**mode)
        db = MemDb(self._tables(**tb))
        items = [_item('c', C_TITLE), _item('d', '주파수 경매 일정 발표')]
        reps, out = self.suppress(db, items)
        rows = [x for e in db.calls('alert_suppress_log', 'insert') for x in e['rows']]
        return [r['title'] for r in reps], rows, db, out

    def test_r1_on_equals_off_alerts_and_log_rows(self):
        """ⓐ R1 켬/끔의 알림이 같다 — 재보도 B를 '보통 + repeat'로 저장한 DB(켬) ≡ 긴급으로 둔 DB(끔)."""
        off = self._alerts({}, b_stored='긴급')
        on = self._alerts({'lower': 'on'}, b_stored='보통', b_lowered='repeat')
        self.assertEqual(on[0], off[0])
        self.assertEqual(on[1], off[1])
        self.assertEqual(off[0], ['주파수 경매 일정 발표'])
        self.assertEqual(off[1][0]['matched_title'], B_TITLE, '재보도 B가 비교군에 있어야 C가 걸린다')
        # 도우미를 거치지 않으면 달라진다는 대조 — 켬 DB를 끔 코드로 읽으면 B가 비교군에서 빠져 C가 알림으로 나간다
        naive = self._alerts({}, b_stored='보통', b_lowered='repeat')
        self.assertEqual(naive[0], [C_TITLE, '주파수 경매 일정 발표'])

    def test_r1_on_query_and_human_edit(self):
        on = self._alerts({'lower': 'on'}, b_stored='보통', b_lowered='repeat')
        q = on[2].calls('news_feed', 'select')[0]
        self.assertIn(('or', 'urgency.eq.긴급,and(urgency.eq.보통,urgency_lowered_by.eq.repeat)'),
                      [(f[0], f[1]) for f in q['filters']])
        self.assertIn('urgency_lowered_by', q['cols'])
        # 사람이 그 뒤 공통 등급을 고친 기사는 저장값(보통) — 비교군에서 빠진다(끔에서 사람이 내린 것과 같다)
        fb = [{'news_id': 'id-b', 'team_id': None, 'ai_importance': '긴급', 'user_importance': '보통'}]
        edited_on = self._alerts({'lower': 'on'}, b_stored='보통', b_lowered='repeat', feedback=fb)
        edited_off = self._alerts({}, b_stored='보통')
        self.assertEqual(edited_on[0], edited_off[0])
        self.assertEqual(edited_on[0], [C_TITLE, '주파수 경매 일정 발표'])
        # 팀 수정 행(team_id 있음)은 공통 사람 수정이 아니다
        tfb = [{'news_id': 'id-b', 'team_id': 2, 'ai_importance': '긴급', 'user_importance': '보통'}]
        self.assertEqual(self._alerts({'lower': 'on'}, b_stored='보통', b_lowered='repeat', feedback=tfb)[0],
                         ['주파수 경매 일정 발표'])

    def test_r1_human_lookup_failure_reads_stored_value(self):
        self.mode(lower='on')
        db = MemDb(self._tables(b_stored='보통', b_lowered='repeat'), fail={'importance_feedback'})
        reps, out = self.suppress(db, [_item('c', C_TITLE)])
        self.assertEqual([r['title'] for r in reps], [C_TITLE], '사람 수정 조회 실패 = 저장값(알림이 나가는 쪽)')
        self.assertIn('사람 수정 기록 조회 실패', out)

    def test_restored_article_is_cut_from_chain_when_lower_on(self):
        """관리자가 다시 올린 재보도는 그때부터 대표 — 억제 사슬에서 끊는다(§3-2.9㉢). 끊지 않으면 대표 나이를 A로 센다."""
        self.mode(lower='on')
        tb = self._tables()
        tb['news_feed'][0]['created_at'] = _ago(30)          # 대표 A는 30시간 전
        tb['news_feed'][1]['urgency_check_restored_at'] = _ago(1)
        db = MemDb(tb)
        reps, _ = self.suppress(db, [_item('c', C_TITLE)])
        self.assertEqual(reps, [], 'B가 대표(2시간 전)가 되어 18시간 안 낱말 억제')
        self.mode()
        db2 = MemDb(tb)
        reps2, out2 = self.suppress(db2, [_item('c', C_TITLE)])
        self.assertEqual(len(reps2), 1, '끔: 종전대로 사슬 끝(A, 30시간)의 나이로 — ①-2로 넘겨 대조 뒤 알림')

    # ── R2 ──
    def _r2(self, judge_mode, verdicts, queue=True, fail=(), items=None, extra_news=(), queued=()):
        # judge on은 lower on과 함께만 정상 조합이다(F2) — 켠 흐름의 시험은 그 조합으로 돈다. 그림자는 lower 꺼진 채(가장 이른 단계)
        self.mode(judge=judge_mode, lower='on' if judge_mode == 'on' else 'off')
        tb = self._tables()
        tb['news_feed'] += [dict(r) for r in extra_news]
        if queue:
            tb['subscriber_queue'] = [{'id': 1, 'topic': 'urgent', 'news_url': A['url'], 'created_at': A['created_at']}]
        tb['subscriber_queue'] = list(tb['subscriber_queue']) + [
            {'id': 100 + k, 'topic': 'urgent', 'news_url': u, 'created_at': _ago(1)} for k, u in enumerate(queued)]
        db = MemDb(tb, fail=fail)
        calls = []

        def fake_judge(article, cands, api_key, arm=None, timeout=None):
            calls.append((article['title'], [c['title'] for c in cands]))
            v = verdicts.get(article['title'])
            if isinstance(v, Exception):
                return {'ok': False, 'verdict': 'new', 'same_as': None, 'what': '', 'why': 'error'}
            if v is None:
                return {'ok': True, 'verdict': 'new', 'same_as': None, 'what': '새 조치'}
            return {'ok': True, 'verdict': 'repeat', 'same_as': v, 'what': '같은 의결'}
        items = items or [_item('e', E_TITLE, content='본문'), _item('d', '주파수 경매 일정 발표')]
        with mock.patch.object(UR, 'judge_new', fake_judge), mock.patch.object(UR, 'judge_text', lambda: '판정 글'):
            reps, out = self.suppress(db, items)
        rows = [x for e in db.calls('alert_suppress_log', 'insert') for x in e['rows']]
        return [r['title'] for r in reps], rows, calls, db, out

    E = E_TITLE

    def test_shadow_records_only(self):
        reps, rows, calls, db, _ = self._r2('shadow', {self.E: 0})
        self.assertEqual(reps, [self.E, '주파수 경매 일정 발표'], '그림자는 알림을 바꾸지 않는다')
        self.assertEqual(rows, [], '억제 기록도 그대로')
        self.assertEqual(calls, [(self.E, [A['title']])], '겹치는 후보가 있는 기사만 묻는다(주파수 기사는 후보 없음)')
        self.assertEqual([(r['verdict'], r['of_title'], r['applied']) for r in crawler._REPEAT_RESULTS],
                         [('repeat', A['title'], False)])
        self.assertEqual(crawler._COMMON_ALERT.get('repeat'), {}, '받는 단위가 따를 적용 결과는 없다')

    def test_on_suppresses_and_shares_result(self):
        reps, rows, calls, db, out = self._r2('on', {self.E: 0})
        self.assertEqual(reps, ['주파수 경매 일정 발표'])
        self.assertEqual(rows, [{'article_title': self.E, 'article_url': 'https://n/e', 'matched_title': A['title'],
                                 'shared_keywords': '[새소식아님] 같은 의결'}])
        self.assertIn('새 소식 판정으로 재보도 1건', out)
        self.assertEqual(crawler._COMMON_ALERT['repeat'], {'https://n/e': ('bound', A['title'], '[새소식아님] 같은 의결')})
        self.assertEqual(crawler._EVENT_LINKS, [{'url': 'https://n/e', 'rep_title': A['title'], 'rep_url': A['url']}],
                         '사건 연결 칸도 그 대표로')

    def test_new_verdict_alerts_and_is_recorded(self):
        reps, rows, _, _, _ = self._r2('on', {})
        self.assertEqual((reps, rows), ([self.E, '주파수 경매 일정 발표'], []))
        self.assertEqual([(r['verdict'], r['what']) for r in crawler._REPEAT_RESULTS], [('new', '새 조치')])

    def test_pool_is_queued_articles_only(self):
        """후보의 정본은 큐 행 — 큐에 없던 긴급(알림으로 나가지 않은 기사)은 견주지 않는다. 억제된 B도 후보가 아니다."""
        reps, rows, calls, _, _ = self._r2('on', {self.E: 0}, queue=False)
        self.assertEqual((calls, rows), ([], []), '큐가 비면 후보 없음 → 묻지 않고 알림')
        self.assertEqual(reps, [self.E, '주파수 경매 일정 발표'])

    def test_queue_lookup_failure_falls_back_to_chain(self):
        reps, rows, calls, _, out = self._r2('on', {self.E: 0}, fail={'subscriber_queue'})
        self.assertIn('큐 조회 실패', out)
        self.assertEqual(calls, [(self.E, [A['title']])], '사슬 밖 긴급(A)으로 추론 — 억제된 B는 빠진다')
        self.assertEqual(reps, ['주파수 경매 일정 발표'])

    def test_failures_stop_asking_and_alert(self):
        titles = ['과징금 의결서 공개 임박', '과징금 납부 기한 연장 요청', '과징금 산정 기준 논란 재점화', '과징금 감경 사유 인정 여부']
        items = [_item(f'e{k}', t) for k, t in enumerate(titles)]
        v = {it['title']: RuntimeError('x') for it in items}
        reps, rows, calls, _, _ = self._r2('on', v, items=items)
        self.assertEqual(len(calls), UR.JUDGE_MAX_FAIL, '실패가 쌓이면 그 실행은 더 묻지 않는다')
        self.assertEqual((len(reps), rows, crawler._REPEAT_RESULTS), (4, [], []), '실패 = 알림, 기록도 남기지 않는다')

    def test_no_key_or_no_judge_text_means_meet_only(self):
        self.mode(judge='on', lower='on')
        db = MemDb(dict(self._tables(), app_config=[]))
        with mock.patch.object(crawler, 'ANTHROPIC_API_KEY', ''), mock.patch.object(crawler, 'sb', db):
            hooks = crawler._repeat_hooks('on', [], {}, True, set())
        self.assertEqual(set(hooks), {'meet'})
        self.assertEqual((db.log, self.tg), ([], []), '키가 없는 것은 판정 글 문제가 아니다 — 운영자 줄 없음')
        with mock.patch.object(UR, 'judge_text', lambda: None), mock.patch.object(crawler, 'sb', db):
            hooks, out = _quiet(crawler._repeat_hooks, 'on', [], {}, True, set())
        self.assertEqual(set(hooks), {'meet'})
        self.assertIn('판정 글이 없거나 지문이 잠금과 다름', out)

    def test_missing_judge_text_tells_operator_once_a_day(self):
        """F6 — judge가 꺼져 있지 않은데 판정 글을 못 읽으면 운영자 봇 하루 한 번(그림자 기간의 「기록 0건」을 「후보 0건」으로
        읽지 않게). 표시는 app_config에 날짜만, 보낸 뒤에만."""
        db = MemDb(dict(self._tables(), app_config=[]))
        sent = []
        today = datetime.now(KST).strftime('%Y-%m-%d')
        with mock.patch.object(UR, 'judge_text', lambda: None), mock.patch.object(crawler, 'sb', db), \
                mock.patch.object(crawler, 'TELEGRAM_CHAT_ID', 'op'), \
                mock.patch.object(crawler.notify, 'send_telegram', lambda t, **k: sent.append((t, k.get('chat_id'))) or True):
            for mode in ('shadow', 'on', 'shadow'):
                _quiet(crawler._repeat_hooks, mode, [], {}, True, set())
        self.assertEqual(len(sent), 1, '같은 날 두 번 보내지 않는다')
        self.assertIn('판정 글을 못 읽음', sent[0][0])
        self.assertIn('judge=shadow', sent[0][0])
        self.assertEqual(sent[0][1], 'op')
        self.assertEqual(db.rows('app_config', key=crawler.REPEAT_NOTEXT_MARK)[0]['value'], today, '표시에는 날짜만')
        # 발송이 실패하면 표시하지 않는다 → 다음 실행이 다시 보낸다
        db2 = MemDb(dict(self._tables(), app_config=[]))
        with mock.patch.object(UR, 'judge_text', lambda: None), mock.patch.object(crawler, 'sb', db2):
            _quiet(crawler._repeat_hooks, 'shadow', [], {}, True, set())
        self.assertEqual(len(self.tg), 1)
        self.assertEqual(db2.rows('app_config', key=crawler.REPEAT_NOTEXT_MARK), [])
        # 판정 글이 있으면 조회도 발송도 없다
        db3 = MemDb(dict(self._tables(), app_config=[]))
        with mock.patch.object(UR, 'judge_text', lambda: '판정 글'), mock.patch.object(crawler, 'sb', db3):
            hooks, _ = _quiet(crawler._repeat_hooks, 'shadow', [], {}, True, set())
        self.assertEqual((set(hooks), db3.log), ({'meet', 'judge'}, []))

    def test_fail_open_marks_results_not_applied(self):
        self.mode(judge='on', lower='on')
        crawler._REPEAT_RESULTS.append({'url': 'u', 'title': 't', 'verdict': 'repeat', 'of_title': 'x', 'applied': True})
        db = MemDb(self._tables(), fail={('news_feed', 'select')})
        reps, out = self.suppress(db, [_item('e', self.E)])
        self.assertEqual(len(reps), 1)
        self.assertIn('fail-open', out)
        self.assertFalse(crawler._REPEAT_RESULTS[0]['applied'], '전부 알림으로 나갔으면 「내림」이라 하지 않는다')

    # ── M ──
    def _meet_item(self, nid, title, **kw):
        return _item(nid, title, urgency_grader='v2', urgency_v2_basis=crawler.URGENCY_V2_MEET, **kw)

    def test_meet_binds_to_live_rep_and_new_meeting_goes_out(self):
        rep = _nf('m0', 'SK텔레콤 대표 과기정통부 장관 간담회', 5, urgency_v2_basis=crawler.URGENCY_V2_MEET,
                  urgency_grader='v2', content='과학기술정보통신부 장관과 만났다')
        items = [self._meet_item('m1', 'SK텔레콤 대표, 과기정통부 장관 만나 6G 논의', content='과기정통부 장관 간담회'),
                 self._meet_item('m2', 'SK텔레콤 대표 공정거래위원장 면담', content='공정거래위원회 위원장과 면담'),
                 self._meet_item('m3', '공정위원장 만난 SK텔레콤 대표', content='')]
        reps, rows, calls, db, _ = self._r2('on', {}, items=items, extra_news=[rep], queued=[rep['url']])
        self.assertEqual(reps, ['SK텔레콤 대표 공정거래위원장 면담'], '같은 만남은 묶고, 기관이 다른 새 만남은 대표 하나(본문 있는 기사)')
        self.assertEqual({(r['article_title'], r['matched_title'], r['shared_keywords']) for r in rows},
                         {('SK텔레콤 대표, 과기정통부 장관 만나 6G 논의', 'SK텔레콤 대표 과기정통부 장관 간담회', '[만남]'),
                          ('공정위원장 만난 SK텔레콤 대표', 'SK텔레콤 대표 공정거래위원장 면담', '[만남]')})
        self.assertEqual(calls, [], '만남 기사는 새 소식 판정에 묻지 않는다')
        self.assertEqual(crawler._COMMON_ALERT['repeat']['https://n/m2'], ('rep', None))
        self.assertEqual(crawler._COMMON_ALERT['repeat']['https://n/m1'],
                         ('bound', 'SK텔레콤 대표 과기정통부 장관 간담회', '[만남]'))

    def test_meet_window_and_shadow(self):
        old = _nf('m0', 'SK텔레콤 대표 과기정통부 장관 간담회', 80, urgency_v2_basis=crawler.URGENCY_V2_MEET, urgency_grader='v2')
        it = [self._meet_item('m1', 'SK텔레콤 대표 과기정통부 장관 간담회 뒷이야기')]
        reps, rows, _, _, _ = self._r2('on', {}, items=it, extra_news=[old], queued=[old['url']])
        self.assertEqual((len(reps), rows), (1, []), '대표가 72시간 창을 넘으면 새 대표로 나간다')
        self.assertEqual([(r['verdict'], r['of_title'], r['applied']) for r in crawler._REPEAT_RESULTS], [('meet', '', True)])
        crawler._REPEAT_RESULTS.clear()                   # 운영에서는 실행마다 load_urgency_repeat_mode가 비운다
        reps, rows, _, _, _ = self._r2('shadow', {},items=[self._meet_item('m1', 'SK텔레콤 대표 과기정통부 장관 간담회 후속')],
                                       extra_news=[dict(old, created_at=_ago(5))], queued=[old['url']])
        self.assertEqual([(r['article_title'], r['matched_title']) for r in rows],
                         [('SK텔레콤 대표 과기정통부 장관 간담회 후속', 'SK텔레콤 대표 과기정통부 장관 간담회')])
        self.assertFalse(rows[0]['shared_keywords'].startswith('['), '그림자는 종전 흐름(낱말 억제) 그대로')
        self.assertEqual(reps, [])
        self.assertEqual([(r['verdict'], r['applied']) for r in crawler._REPEAT_RESULTS], [('meet', False)])
        self.assertFalse(any(r['shared_keywords'].startswith('[만남]') for r in rows))

    def test_meet_rep_must_be_v2_and_actually_queued(self):
        """F3 — 살아 있는 대표는 「v2가 판정해 실제 알림 대상이 된(공통 긴급 큐에 실린) 기사」뿐. 근거 칸만 만남인 행(판정기 그림자
        기간의 v1 행 · 발행 24시간 초과 등으로 알림에 못 오른 행)에 묶이면 그 만남이 한 번도 안 나간다."""
        title = 'SK텔레콤 대표 과기정통부 장관 간담회'
        new = 'SK텔레콤 대표, 과기정통부 장관 만나 6G 논의'

        def run(rep_kw, queued):
            crawler._REPEAT_RESULTS.clear()
            rep = _nf('m0', title, 5, urgency_v2_basis=crawler.URGENCY_V2_MEET, content='과학기술정보통신부 장관과 만났다', **rep_kw)
            reps, rows, _, db, _ = self._r2('on', {}, items=[self._meet_item('m1', new, content='과기정통부 장관 간담회')],
                                            extra_news=[rep], queued=queued)
            return reps, [(r['matched_title'], r['shared_keywords']) for r in rows], db

        reps, rows, db = run({'urgency_grader': 'v2'}, ['https://n/m0'])
        self.assertEqual((reps, rows), ([], [(title, '[만남]')]), '기준: v2 판정 + 큐에 실린 대표에는 묶는다')
        q = [e for e in db.calls('news_feed', 'select') if ('eq', 'urgency_v2_basis', crawler.URGENCY_V2_MEET, False) in e['filters']]
        self.assertTrue(q and all(('eq', 'urgency_grader', 'v2', False) in e['filters'] for e in q), '대표 조회에 판정기 v2 조건')
        self.assertTrue(any(('eq', 'topic', 'urgent', False) in e['filters'] and any(f[1] == 'news_url' for f in e['filters'])
                            for e in db.calls('subscriber_queue', 'select')), '공통 긴급 큐로 실제 알림 대상이었는지 확인')
        for why, kw, queued in (('큐에 없던 기사(알림 대상이 된 적 없음)', {'urgency_grader': 'v2'}, []),
                                ('판정기 그림자 기간의 v1 행(근거 칸만 채워짐)', {'urgency_grader': 'v1'}, ['https://n/m0']),
                                ('판정기 칸이 빈 옛 행', {}, ['https://n/m0'])):
            reps, rows, _ = run(kw, queued)
            self.assertEqual((reps, rows), ([new], []), why + ' — 대표가 아니다 → 새 기사가 대표로 나간다')
        # 운영자가 대표의 등급을 내려도 대표로 남는다(Q9 — 그 만남은 끝). 등급으로는 거르지 않는다
        reps, rows, _ = run({'urgency_grader': 'v2', 'urgency': '보통'}, ['https://n/m0'])
        self.assertEqual((reps, rows), ([], [(title, '[만남]')]))
        # 큐 조회가 실패하면 묶지 않는다(알림이 나가는 쪽)
        crawler._REPEAT_RESULTS.clear()
        rep = _nf('m0', title, 5, urgency_v2_basis=crawler.URGENCY_V2_MEET, urgency_grader='v2')
        reps, rows, _, _, out = self._r2('on', {}, items=[self._meet_item('m1', new)], extra_news=[rep],
                                         queued=['https://n/m0'], fail={'subscriber_queue'})
        self.assertEqual(reps, [new])
        self.assertIn('만남 묶기 실패', out)

    def test_only_v2_meet_basis_counts(self):
        self.assertTrue(crawler._is_meet_item({'urgency_grader': 'v2', 'urgency_v2_basis': crawler.URGENCY_V2_MEET}))
        self.assertFalse(crawler._is_meet_item({'urgency_grader': 'v1', 'urgency_v2_basis': crawler.URGENCY_V2_MEET}))
        self.assertFalse(crawler._is_meet_item({'urgency_grader': 'v2', 'urgency_v2_basis': '없음'}))


# ── 기록 칸·운영자 줄 ────────────────────────────────────────────────────────────────────────────
class TestRecordsAndNotice(_Patched):
    RES = [{'url': 'https://n/e', 'title': '재보도 기사', 'verdict': 'repeat', 'of_title': A['title'], 'of_url': A['url'],
            'what': '같은 의결' * 20, 'applied': True},
           {'url': 'https://n/f', 'title': '새 기사', 'verdict': 'new', 'of_title': '', 'of_url': '', 'what': '확정', 'applied': False}]

    def test_records_written_after_save(self):
        crawler._REPEAT_RESULTS.extend(dict(r) for r in self.RES)
        db = MemDb({'news_feed': [dict(A), _nf('e', '재보도 기사', 0.1), _nf('f', '새 기사', 0.1)]})
        with mock.patch.object(crawler, 'sb', db):
            n, _ = _quiet(crawler.save_repeat_records)
        self.assertEqual(n, 2)
        e, f = db.rows('news_feed', id='id-e')[0], db.rows('news_feed', id='id-f')[0]
        self.assertEqual((e['urgency_repeat_verdict'], e['urgency_repeat_of'], len(e['urgency_repeat_what'])), ('repeat', 'id-a', 30))
        self.assertEqual((f['urgency_repeat_verdict'], f['urgency_repeat_of'], f['urgency_repeat_what']), ('new', None, '확정'))
        self.assertEqual(e['urgency'], '긴급', '기록 칸은 등급을 건드리지 않는다')
        self.assertTrue(all(set(u['rows']) == {'urgency_repeat_verdict', 'urgency_repeat_of', 'urgency_repeat_what', 'urgency_repeat_at'}
                            for u in db.calls('news_feed', 'update')))

    def test_missing_columns_fail_once_quietly(self):
        crawler._REPEAT_RESULTS.extend(dict(r) for r in self.RES)
        db = MemDb({'news_feed': [dict(A)]}, fail={('news_feed', 'update')})
        with mock.patch.object(crawler, 'sb', db):
            n, out = _quiet(crawler.save_repeat_records)
            n2, out2 = _quiet(crawler.save_repeat_records)
        self.assertEqual((n, n2, out2), (0, 0, ''))
        self.assertIn('기록 칸 쓰기 실패', out)

    def test_notice_text(self):
        sent = []
        crawler._REPEAT_RESULTS.extend(dict(r) for r in self.RES)
        with mock.patch.object(crawler, 'TELEGRAM_BOT_TOKEN', 't'), mock.patch.object(crawler, 'TELEGRAM_CHAT_ID', 'op'), \
                mock.patch.object(crawler.notify, 'send_telegram', lambda t, **k: sent.append((t, k)) or True):
            self.assertTrue(_quiet(crawler.send_repeat_notice)[0])
            crawler._REPEAT_RESULTS[0]['applied'] = False
            self.assertTrue(_quiet(crawler.send_repeat_notice)[0])
            crawler._REPEAT_RESULTS[:] = [dict(self.RES[1])]
            self.assertFalse(_quiet(crawler.send_repeat_notice)[0], 'new 판정뿐이면 보내지 않는다')
        self.assertEqual(len(sent), 2)
        self.assertTrue(sent[0][0].startswith('♻️ 재보도로 내림 1건\n· 「재보도 기사」 ← 「' + A['title']))
        self.assertIn('긴급으로 올리세요', sent[0][0])
        self.assertTrue(sent[1][0].startswith('♻️(그림자) 재보도 후보'))
        self.assertNotIn('올리세요', sent[1][0])
        self.assertEqual(sent[0][1].get('chat_id'), 'op')
        self.assertNotIn('🔁', sent[0][0] + sent[1][0], '리마인드의 🔁와 다른 그림')


# ── R1 쓰기 ──────────────────────────────────────────────────────────────────────────────────────
class TestLowering(_Patched):
    MODE = ON

    def _db(self, fail=(), extra_fb=()):
        news = [dict(A),
                _nf('k', '낱말로 억제된 재보도', 2), _nf('s', '의미 판정으로 억제된 재보도', 2),
                _nf('g', '실행 안에서 묶인 기사', 2), _nf('h', '리마인드 보류 기사', 2), _nf('n', '새 소식 아님 기사', 2),
                _nf('m', '만남 묶음 기사', 2),
                _nf('r', '리마인드로 나간 기사', 2),                                   # 나간 기사 — 그대로
                _nf('u', '사람이 고친 재보도', 2),                                     # 공통 사람 수정 기록 있음 — 그대로
                _nf('v', '관리자가 다시 올린 재보도', 2, urgency_check_restored_at=_ago(1)),
                _nf('w', '이미 보통인 기사', 2, urgency='보통'),
                _nf('i', '이슈맵 옛 기사', 2, origin='issuemap'),
                _nf('o', '4일 전 억제 기록 기사', 100)]
        log = [_log('낱말로 억제된 재보도', A['title'], '가,나,다', 2, 'https://n/k'),
               _log('의미 판정으로 억제된 재보도', '낱말로 억제된 재보도', '[의미판정] 가,나', 2, 'https://n/s'),
               _log('실행 안에서 묶인 기사', A['title'], '[실행내묶음]', 2, 'https://n/g'),
               _log('리마인드 보류 기사', A['title'], '[리마인드보류] 1/5', 2, 'https://n/h'),
               _log('새 소식 아님 기사', A['title'], '[새소식아님] 같은 발표', 2, 'https://n/n'),
               _log('만남 묶음 기사', A['title'], '[만남]', 2, 'https://n/m'),
               _log('리마인드로 나간 기사', A['title'], '[리마인드] 2일째', 2, 'https://n/r'),
               _log('사람이 고친 재보도', A['title'], '가,나,다', 2, 'https://n/u'),
               _log('관리자가 다시 올린 재보도', A['title'], '가,나,다', 2, 'https://n/v'),
               _log('이미 보통인 기사', A['title'], '가,나,다', 2, 'https://n/w'),
               _log('이슈맵 옛 기사', A['title'], '가,나,다', 2, 'https://n/i'),
               _log('4일 전 억제 기록 기사', A['title'], '가,나,다', 100, 'https://n/o')]
        fb = [{'news_id': 'id-u', 'team_id': None, 'ai_importance': '긴급', 'user_importance': '긴급'}] + list(extra_fb)
        return MemDb({'news_feed': news, 'alert_suppress_log': log, 'importance_feedback': fb}, fail=fail)

    def _lower(self, db):
        with mock.patch.object(crawler, 'sb', db):
            return _quiet(crawler.save_repeat_lowering)

    def test_targets_and_values(self):
        db = self._db()
        n, out = self._lower(db)
        self.assertEqual(n, 6)
        low = {r['id'] for r in db.tables['news_feed'] if r.get('urgency_lowered_by') == 'repeat'}
        self.assertEqual(low, {'id-k', 'id-s', 'id-g', 'id-h', 'id-n', 'id-m'})
        for r in db.tables['news_feed']:
            if r['id'] in low:
                self.assertEqual((r['urgency'], r['importance']), ('보통', '보통'))
            elif r['id'] == 'id-w':
                self.assertEqual((r['urgency'], r['urgency_lowered_by']), ('보통', None), '이미 보통인 기사에 표시를 붙이지 않는다')
            else:
                self.assertEqual((r['urgency'], r['urgency_lowered_by']), ('긴급', None), r['title'])
        self.assertIn('6건을 보통으로 저장 · 사람 수정 1건은 그대로', out)
        self.assertEqual(db.rows('news_feed', id='id-s')[0]['urgency_event_of'], 'id-a', '사건 연결 칸은 사슬 끝의 대표(빈 칸만)')
        up = [e for e in db.calls('news_feed', 'update') if 'urgency' in e['rows']]
        self.assertTrue(up and all(('eq', 'urgency', '긴급', False) in e['filters'] for e in up), '「지금 긴급」 조건부 UPDATE')
        self.assertTrue(all(set(e['rows']) == {'urgency', 'importance', 'urgency_lowered_by'} for e in up),
                        '판정기의 원래 등급·근거 칸은 건드리지 않는다')
        self.assertTrue(all(e['op'] == 'select' for e in db.calls('importance_feedback')), '기계는 importance_feedback에 쓰지 않는다')

    def test_retry_is_idempotent(self):
        db = self._db()
        self._lower(db)
        n2, out2 = self._lower(db)
        self.assertEqual((n2, out2), (0, ''), '다시 불러도 더 내릴 것이 없다(실패분만 다음 실행이 다시)')

    def test_raised_again_after_lowering_is_never_lowered_again(self):
        """F1 — 한 번 내린 기사를 누가 다시 긴급으로 올리면 다시 내리지 않는다. 화면은 등급만 고치고 urgency_lowered_by는 그대로
        둔다(app.js setNewsImportance). 「사람 수정 행」이 없어도 — 학습 기록이 실패했거나, 기록 없이 올렸거나(SQL·뉴스 수정 창),
        기록 insert 직전에 이 함수가 도는 경우 — 복원 길이 조용히 되돌려지지 않아야 한다."""
        db = self._db()
        self._lower(db)
        for nid in ('id-k', 'id-s'):
            row = db.rows('news_feed', id=nid)[0]
            row.update({'urgency': '긴급', 'importance': '긴급'})        # 올림 — 내림 표시는 남고, 사람 수정 행은 없다
            self.assertEqual(row['urgency_lowered_by'], 'repeat')
        self.assertFalse([f for f in db.tables['importance_feedback'] if f['news_id'] in ('id-k', 'id-s')])
        n_log = len(db.log)
        n, out = self._lower(db)
        self.assertEqual((n, out), (0, ''), '다음 실행(몇 번을 돌아도)에도 긴급으로 남는다')
        self.assertEqual({r['id']: r['urgency'] for r in db.tables['news_feed'] if r['id'] in ('id-k', 'id-s')},
                         {'id-k': '긴급', 'id-s': '긴급'})
        self.assertFalse([e for e in db.log[n_log:] if e['op'] == 'update' and 'urgency' in (e['rows'] or {})])
        # 조회·UPDATE 둘 다 「기계가 내린 적 없는 행」 조건을 건다(조회와 쓰기 사이에 내려간 행도 덮지 않는다)
        cond = ('is', 'urgency_lowered_by', 'null', False)
        sel = [e for e in db.calls('news_feed', 'select') if ('eq', 'urgency', '긴급', False) in e['filters']]
        upd = [e for e in db.calls('news_feed', 'update') if 'urgency' in e['rows']]
        self.assertTrue(sel and upd)
        self.assertTrue(all(cond in e['filters'] for e in sel + upd))

    def test_human_lookup_failure_lowers_nothing(self):
        db = self._db(fail={'importance_feedback'})
        n, out = self._lower(db)
        self.assertEqual(n, 0)
        self.assertIn('사람 수정 기록을 못 읽어', out)
        self.assertFalse(db.calls('news_feed', 'update'))

    def test_any_failure_is_swallowed(self):
        n, out = self._lower(self._db(fail={'alert_suppress_log'}))
        self.assertEqual(n, 0)
        self.assertIn('실패(무시', out)

    def test_prelower_helper_reads(self):
        db = self._db()
        self._lower(db)
        with mock.patch.object(crawler, 'sb', db):
            rows = [dict(r) for r in db.tables['news_feed']]
            n_before = len(db.log)
            got = crawler._prelower(rows)
            self.assertEqual({r['id'] for r in got if r['urgency'] == '긴급' and r.get('_stored_urgency') == '보통'},
                             {'id-k', 'id-s', 'id-g', 'id-h', 'id-n', 'id-m'})
            self.assertEqual(len(db.log) - n_before, 1, '사람 수정 조회 한 번')
            plain = [dict(A), _nf('w', '보통 기사', 1, urgency='보통')]
            n_before = len(db.log)
            self.assertEqual(crawler._prelower(plain), plain)
            self.assertEqual(len(db.log), n_before, '재보도로 내린 행이 없으면 조회 0번')


# ── 복원 ─────────────────────────────────────────────────────────────────────────────────────────
class TestRestore(_Patched):
    def _run(self, db, sent):
        with mock.patch.object(crawler, 'sb', db), mock.patch.object(crawler, 'TELEGRAM_CHAT_ID', 'op'), \
                mock.patch.object(crawler, '_URGENCY_RULES', [{'id': 'x'}]), \
                mock.patch.object(crawler, '_TEAM_RULES_ENABLED', {}), mock.patch.object(crawler, '_TEAM_URGENCY_RULES', {}), \
                mock.patch.dict(crawler._TEAM_NEWS, {'settings': {}, 'names': {}}, clear=True), \
                mock.patch.object(subscriber_notify, '_trigger_delivery', lambda: True), \
                mock.patch.object(crawler.notify, 'send_telegram', lambda t, **k: sent.append(t) or True):
            return _quiet(crawler.restore_raised_checks)

    def _db(self):
        news = [_nf('p', '사람이 다시 올린 재보도', 2, urgency_lowered_by='repeat'),          # 증거 있음 → 복원
                _nf('q', '도구가 올린 재보도', 2, urgency_lowered_by='repeat')]              # 증거 없음 → 건너뜀
        fb = [{'news_id': 'id-p', 'team_id': None, 'ai_importance': '긴급', 'user_importance': '긴급'},
              {'news_id': 'id-q', 'team_id': 3, 'ai_importance': '보통', 'user_importance': '긴급'}]     # 팀 수정은 증거가 아니다
        alog = [{'id': 1, 'audience': 't:2', 'channel': '긴급', 'news_id': 'id-p', 'article_title': '사람이 다시 올린 재보도',
                 'article_url': 'https://n/p', 'outcome': 'suppressed', 'matched_title': '대표', 'shared_keywords': '가,나,다',
                 'created_at': _ago(2)}]
        return MemDb({'news_feed': news, 'importance_feedback': fb, 'subscriber_alert_log': alog, 'subscriber_queue': [],
                      'telegram_subscribers': [TA._sub(2)], 'teams': TA.TEAMS, 'team_urgency': []})

    def test_off_ignores_repeat_lowered(self):
        db, sent = self._db(), []
        (n, _out) = self._run(db, sent)
        self.assertEqual((n, sent), (0, []))
        self.assertTrue(all(r['urgency_check_restored_at'] is None for r in db.tables['news_feed']))
        q = db.calls('news_feed', 'select')[0]
        self.assertIn(('eq', 'urgency_check_capped', True, False), q['filters'], '꺼져 있으면 #268 조회 그대로')

    def test_on_restores_only_with_human_evidence_and_swaps_unit_row(self):
        self.mode(lower='on')
        db, sent = self._db(), []
        (n, out) = self._run(db, sent)
        p, q = db.rows('news_feed', id='id-p')[0], db.rows('news_feed', id='id-q')[0]
        self.assertIsNotNone(p['urgency_check_restored_at'], '사람이 올린 증거(공통 importance_feedback 긴급)가 있는 기사만 복원')
        self.assertIsNone(q['urgency_check_restored_at'])
        self.assertEqual(sent, ['🔼 다시 긴급(재보도 내림 되돌림) — 구독자에게 보냄: 사람이 다시 올린 재보도'])
        row = db.rows('subscriber_alert_log', audience='t:2', news_id='id-p')[0]
        self.assertEqual((row['outcome'], row['matched_title'], row['shared_keywords']),
                         ('sent', None, crawler.REPEAT_RESTORE_MARK), '단위의 억제 행을 복원 행으로 바꿔 넣는다')
        topics = [(r['topic'], r.get('audience')) for r in db.tables['subscriber_queue']]
        self.assertEqual(sorted(topics, key=str), sorted([('urgent', None), ('news', 't:2')], key=str), topics)
        self.assertEqual(n, 2)
        # 두 번째 실행 — 이미 선점됐으므로 다시 가지 않는다
        (n2, _o) = self._run(db, sent)
        self.assertEqual((n2, len(sent)), (0, 1))

    def test_evidence_lookup_failure_skips_this_run(self):
        self.mode(lower='on')
        db, sent = self._db(), []
        db.fail = {'importance_feedback'}
        (n, _out) = self._run(db, sent)
        self.assertEqual((n, sent), (0, []), '증거를 못 읽으면 이번 실행은 건너뛴다(10분 늦는 쪽)')


# ── 받는 단위(팀·실) ─────────────────────────────────────────────────────────────────────────────
class TestUnits(TA._AudBase):
    """자기 계산을 하는 단위(팀 규칙이 등급을 올린 기사가 있다)의 긴급 알림이 R1 켬/끔에서 같다."""

    def _collect(self, mode, q_urgency, q_lowered, fb=()):
        q1 = dict(TA._nf('q1', B_TITLE, 2, urgency=q_urgency), urgency_lowered_by=q_lowered)
        items = [TA._item('s1', '위성 주파수 공급 계획 확정', urgency='보통'), TA._item('x1', C_TITLE, urgency='긴급')]
        rows = [{'news_id': 'id-s1', 'team_id': 2, 'urgency': '긴급', 'source': 'rule', 'rule_id': 't2_up'}]
        with mock.patch.object(TA, 'FakeDb', MemDb), mock.patch.object(crawler, '_REPEAT_MODE', [dict(OFF, **mode)]), \
                mock.patch.object(crawler, '_REPEAT_RESULTS', []):
            n, reps, out = self.collect(items, [TA._sub(2)], prior=[q1], team_rows=rows,
                                        extra={'importance_feedback': list(fb)})
        alog = sorted((r['article_title'], r['outcome'], r.get('matched_title')) for r in self.alog('t:2', '긴급'))
        queue = [r['news_url'] for r in self.queue('t:2', '긴급')]
        return n, [r['title'] for r in reps], alog, queue, out

    def test_unit_alerts_same_with_r1_on(self):
        off = self._collect({}, '긴급', None)
        on = self._collect({'lower': 'on'}, '보통', 'repeat')
        self.assertEqual(on[:4], off[:4])
        self.assertIn('(계산)', off[4])
        self.assertIn((C_TITLE, 'suppressed', B_TITLE), off[2], '재보도 q1이 그 단위의 비교군에 있어 x1이 억제된다')
        self.assertEqual(off[3], ['https://n/s1'])
        naive = self._collect({}, '보통', 'repeat')            # 도우미 없이 읽으면 q1이 빠져 x1이 나간다
        self.assertEqual(naive[3], ['https://n/s1', 'https://n/x1'])

    def test_unit_human_edited_prior_stays_lowered(self):
        fb = [{'news_id': 'id-q1', 'team_id': None, 'ai_importance': '긴급', 'user_importance': '보통'}]
        on = self._collect({'lower': 'on'}, '보통', 'repeat', fb)
        off = self._collect({}, '보통', None)
        self.assertEqual(on[:4], off[:4])
        self.assertEqual(on[3], ['https://n/s1', 'https://n/x1'])

    def test_extra_cols_and_common_map(self):
        with mock.patch.object(crawler, '_REPEAT_MODE', [{'lower': 'on', 'judge': 'on'}]):
            self.assertEqual(crawler._repeat_extra_cols(), ',urgency_lowered_by,urgency_v2_basis')
        with mock.patch.object(crawler, '_REPEAT_MODE', [{'lower': 'off', 'judge': 'shadow'}]):
            self.assertEqual(crawler._repeat_extra_cols(), '', '그림자는 단위 조회를 바꾸지 않는다')
        res = [{'url': 'u1', 'verdict': 'repeat', 'of_title': 'X', 'what': '같은 발표', 'applied': True},
               {'url': 'u2', 'verdict': 'meet', 'of_title': '', 'applied': True},
               {'url': 'u3', 'verdict': 'meet', 'of_title': 'M', 'applied': True},
               {'url': 'u4', 'verdict': 'repeat', 'of_title': 'X', 'applied': False},
               {'url': 'u5', 'verdict': 'new', 'of_title': '', 'applied': False}]
        self.assertEqual(crawler._common_repeat_map(res),
                         {'u1': ('bound', 'X', '[새소식아님] 같은 발표'), 'u2': ('rep', None), 'u3': ('bound', 'M', '[만남]')})

    def _judge_on(self, team_rows):
        """R2 켬(lower on과 함께 — F2) + 공통이 e1을 a0의 재보도로 판정. 팀 2는 s1을 팀 규칙으로 올려 자기 계산을 한다."""
        a0 = TA._nf('a0', A['title'], 3)
        items = [TA._item('s1', '위성 주파수 공급 계획 확정', urgency='보통'), TA._item('e1', TestCommonWrapper.E, urgency='긴급')]
        rows = [{'news_id': 'id-s1', 'team_id': 2, 'urgency': '긴급', 'source': 'rule', 'rule_id': 't2_up'}] + list(team_rows)

        def fake_judge(article, cands, api_key, arm=None, timeout=None):
            return {'ok': True, 'verdict': 'repeat', 'same_as': 0, 'what': '같은 의결'}
        q = [{'id': 1, 'topic': 'urgent', 'news_url': a0['url'], 'created_at': a0['created_at'], 'audience': None, 'level': None}]
        with mock.patch.object(TA, 'FakeDb', MemDb), mock.patch.object(crawler, '_REPEAT_MODE', [{'lower': 'on', 'judge': 'on'}]), \
                mock.patch.object(crawler, '_REPEAT_RESULTS', []), mock.patch.object(crawler, '_REPEAT_FAILS', [0]), \
                mock.patch.object(UR, 'judge_new', fake_judge), mock.patch.object(UR, 'judge_text', lambda: '판정 글'):
            n, reps, out = self.collect(items, [TA._sub(2)], prior=[a0], team_rows=rows,
                                        extra={'subscriber_queue': q, 'importance_feedback': []})
        got = {r['article_title']: (r['outcome'], r.get('matched_title'), r.get('shared_keywords')) for r in self.alog('t:2', '긴급')}
        return reps, got, [r['news_url'] for r in self.queue('t:2', '긴급')], out

    def test_unit_follows_common_judge_result_when_on(self):
        """R2 켬 — 자기 계산을 하는 단위도 공통이 재보도로 본 기사는 보내지 않는다(공통 결과 먼저 적용, §3-2.8). 견준 기사 a0가
        그 단위의 비교군에 있다(= 그 단위도 a0를 받았다)."""
        reps, got, queue, out = self._judge_on([])
        self.assertEqual(reps, [], '공통: 재보도로 내림')
        self.assertIn('(계산)', out)
        self.assertEqual(got[TestCommonWrapper.E], ('suppressed', A['title'], '[새소식아님] 같은 의결'))
        self.assertEqual(queue, ['https://n/s1'])

    def test_unit_does_not_follow_common_repeat_when_it_never_got_the_compared_article(self):
        """F5 — 견준 기사 a0가 그 단위에서는 긴급이 아니었다(팀의 사람 수정 — a0는 그 단위에 나간 적이 없다). 「공통이 이미 알렸다」가
        그 단위에는 성립하지 않으므로 공통 재보도 결과를 따르지 않고 그 단위의 ①·①-2에 맡긴다(#252) → 그 단위에는 e1이 나간다."""
        reps, got, queue, out = self._judge_on(
            [{'news_id': 'id-a0', 'team_id': 2, 'urgency': '보통', 'source': 'human', 'rule_id': None}])
        self.assertEqual(reps, [], '공통은 그대로 재보도로 내림')
        self.assertIn('(계산)', out)
        self.assertEqual(got[TestCommonWrapper.E][0], 'sent', '그 단위에는 사건을 통째로 잃지 않게 e1이 나간다')
        self.assertEqual(sorted(queue), ['https://n/e1', 'https://n/s1'])


# ── 읽는 곳(브리핑·소급 도구·이슈 제안·대시보드) ─────────────────────────────────────────────────
class TestReaders(unittest.TestCase):
    def _src(self, *path):
        with open(os.path.join(ROOT, *path), encoding='utf-8') as f:
            return f.read()

    def test_backfill_tool_skips_machine_lowered(self):
        src = self._src('tools_urgency_rules_backfill.py')
        self.assertIn('urgency_lowered_by', src, '소급 도구는 기계가 내린 기사를 규칙 등급으로 다시 올리지 않는다')

    def test_briefing_reads_prelower(self):
        import morning_briefing as MB
        rows = [{'id': 1, 'urgency': '보통', 'urgency_lowered_by': 'repeat'}, {'id': 2, 'urgency': '보통', 'urgency_lowered_by': None},
                {'id': 3, 'urgency': '보통', 'urgency_lowered_by': 'check'}]
        with mock.patch.object(MB, 'sb', MemDb({'importance_feedback': []}), create=True):
            got, _ = _quiet(MB._prelower_rows, [dict(r) for r in rows])
        self.assertEqual([r['urgency'] for r in got], ['긴급', '보통', '보통'])
        self.assertTrue(got[0].get('_repeat_lowered'))
        plain, _ = _quiet(MB._prelower_rows, [dict(rows[1])])
        self.assertEqual(plain, [rows[1]], '재보도로 내린 행이 없으면 그대로(조회 0번)')

    def test_issue_suggest_counts_prelower(self):
        import issue_suggest as IS
        self.assertTrue(IS._is_urgent({'urgency': '긴급'}))
        self.assertTrue(IS._is_urgent({'urgency': '보통', 'urgency_lowered_by': 'repeat'}))
        self.assertFalse(IS._is_urgent({'urgency': '보통', 'urgency_lowered_by': 'check'}))
        self.assertFalse(IS._is_urgent({'urgency': '보통'}))

    def test_edge_hold_and_dashboard_use_helper(self):
        hold = self._src('supabase', 'functions', '_shared', 'subscriber_hold.ts')
        self.assertIn('preLowerLevel', hold, '발송 직전 재확인은 내리기 전 등급으로(재보도 내림이 큐 행을 조용히 빼지 않게)')
        app = self._src('app.js')
        self.assertIn('preLowerLevel', app, '대시보드 수정의 ai_importance = 내리기 전 등급')
        self.assertIn('urgency_lowered_by', app)
        self.assertIn('news-filter-repeat', self._src('index.html'))


# ── 재연 도구 ────────────────────────────────────────────────────────────────────────────────────
class TestReplayTool(unittest.TestCase):
    def test_memdb_filters(self):
        db = MemDb({'t': [{'id': 1, 'u': '긴급', 'by': None, 'at': '2026-12-01T00:00:00+00:00', 'ok': True, 'k': '[만남] x'},
                          {'id': 2, 'u': '보통', 'by': 'repeat', 'at': '2026-12-02T09:00:00+09:00', 'ok': False, 'k': 'a,b'},
                          {'id': 3, 'u': '보통', 'by': 'check', 'at': None, 'ok': None, 'k': None}]})
        q = lambda: db.table('t').select('id')                                         # noqa: E731
        ids = lambda r: [x['id'] for x in r.execute().data]                            # noqa: E731
        self.assertEqual(ids(q().or_('u.eq.긴급,and(u.eq.보통,by.eq.repeat)')), [1, 2])
        self.assertEqual(ids(q().or_('ok.eq.true,by.eq.check')), [1, 3])
        self.assertEqual(ids(q().not_.is_('by', 'null')), [2, 3])
        self.assertEqual(ids(q().is_('by', 'null')), [1])
        self.assertEqual(ids(q().like('k', '[만남]%')), [1])
        self.assertEqual(ids(q().gte('at', '2026-12-01T09:00:00+09:00').order('at', desc=True)), [2, 1], '시각은 오프셋이 달라도 시각으로')
        self.assertEqual(ids(q().lt('at', '2026-12-02T00:00:00+00:00')), [1])
        self.assertEqual(ids(q().neq('u', '긴급')), [2, 3])
        self.assertEqual(ids(q().in_('id', [1, 3]).eq('ok', True)), [1])
        self.assertEqual(db.table('t').select('id,u').eq('id', 2).execute().data, [{'id': 2, 'u': '보통'}], '고른 칸만')
        got = db.table('t').update({'u': '참고'}).eq('u', '보통').eq('by', 'repeat').execute().data
        self.assertEqual([(r['id'], r['u']) for r in got], [(2, '참고')])
        with self.assertRaises(RuntimeError):
            MemDb(fail={('t', 'select')}).table('t').select('*').execute()

    def _snap(self):
        t0 = datetime(2026, 11, 10, 0, 0, tzinfo=KST)

        def at(h):
            return (t0 + timedelta(hours=h)).astimezone(timezone.utc).isoformat()

        def n(nid, title, h, urgency='긴급', **kw):
            r = {'id': nid, 'url': 'https://n/' + nid, 'title': title, 'source': '매체', 'created_at': at(h), 'published_at': at(h - 0.5),
                 'urgency': urgency, 'importance': None, 'origin': None, 'event': '', 'screen_text': '', 'content': '', 'summary': '',
                 'urgency_grader': None, 'urgency_v2_basis': None, 'urgency_lowered_by': None, 'urgency_check_capped': None,
                 'urgency_check_restored_at': None, 'urgency_event_of': None}
            r.update(kw)
            return r
        news = [n('a', A['title'], 1), n('b', B_TITLE, 2), n('c', C_TITLE, 3), n('x', '주파수 경매 일정 발표', 3),
                n('y', '무관한 보통 기사', 4, urgency='보통'), n('d', 'SK텔레콤 해킹 업계 파장 분석 전문가 진단 후속', 30),
                n('old', '발행이 이틀 전인 긴급', 5, published_at=at(-48))]
        fb = [{'news_id': 'c', 'ai_importance': '긴급', 'user_importance': '보통', 'created_at': at(3.5), 'updated_at': at(3.5)}]
        return {'v': 1, 'from': at(0), 'to': at(72), 'news': news, 'feedback': fb, 'suppress_log': [], 'queue': []}

    def test_flow_and_small_replay_base_equals_r1(self):
        snap = self._snap()
        flow = RP.build_flow(snap)
        self.assertEqual(flow['n_cand'], 5, '발행 24시간이 넘은 긴급은 후보가 아니다')
        self.assertEqual([len(r['ids']) for r in flow['runs']], [1, 1, 2, 1], '저장 시각이 붙은 후보는 한 실행')
        self.assertEqual(flow['op'], {'a': 'kept', 'b': 'kept', 'c': 'lowered', 'x': 'kept', 'd': 'kept'})
        rec = RP.recorded_verdicts(snap)
        args = SimpleNamespace(allow_api=False, ai='recorded', _api_key='', _judge_cache=RP._Cache(''))
        out = {}
        for name in ('base', 'R1'):
            st = {k: 0 for k in ('match_hit', 'match_miss', 'match_none', 'match_live', 'group_live')}
            out[name] = RP.run_arm(flow, snap, RP.parse_arm(name), rec, args, st)
        self.assertEqual(RP.alert_key(out['base']), RP.alert_key(out['R1']))
        self.assertEqual(RP.sup_key(out['base']), RP.sup_key(out['R1']))
        self.assertEqual([a['title'] for a in out['base']['alerts']], [A['title'], '주파수 경매 일정 발표',
                                                                        'SK텔레콤 해킹 업계 파장 분석 전문가 진단 후속'])
        self.assertEqual([s['title'] for s in out['base']['sup']], [B_TITLE, C_TITLE])
        self.assertEqual(out['base']['lowered'], [])
        self.assertEqual(out['R1']['lowered'], ['https://n/b', 'https://n/c'], 'R1은 억제된 재보도를 보통으로 저장한다')
        self.assertEqual(crawler._repeat_mode(), OFF, '재연이 끝나면 수집기 전역은 원래대로')
        self.assertIs(crawler.datetime, datetime)

    def test_arms_and_api_gate(self):
        self.assertEqual(RP.parse_arm('R1R2:S5'), {'name': 'R1R2:S5', 'lower': 'on', 'judge': 'on', 'jarm': 'S5'})
        self.assertEqual(RP.parse_arm('shadow')['jarm'], UR.JUDGE_ARM)
        for bad in ('R3', 'R2:XX', 'base:H55'):
            with self.assertRaises(SystemExit):
                RP.parse_arm(bad)
        src = inspect.getsource(RP)
        self.assertIn("if a.ai == 'live' and not a.allow_api", src, '실제 호출은 --allow-api로만')
        self.assertIn('anthropic.Anthropic = refuse', src, 'API 0 구간에서는 클라이언트 생성 자체를 막는다')


if __name__ == '__main__':
    unittest.main()
