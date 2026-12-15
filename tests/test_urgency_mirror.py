# -*- coding: utf-8 -*-
"""긴급도 판정기 mirror(거꾸로 방식, #346-보론, 2026-12-13 — 설계 local_docs/긴급도_임팩트기준_261210/초안_임팩트기준_261210.md 14절,
14-11이 정본) — 네트워크·실DB·유료 API 없이.

  · 기준문 v0.5는 저장소 상수(urgency_v2_criteria.CRITERIA_V05) — 글자는 측정 글 그대로(sha256 잠금, D3 ㉮).
  · A1: mirror의 v2 요청 = 12-11 측정 요청(팔 H3 · impact 칸 · 예시 블록 ② 없음 · 기준문 v0.5 · 출력 2,048).
        측정 기록(measure/probe5/results.jsonl)의 요청 열쇠를 지금 상수로 다시 만들어 대조한다(이 PC에만 있는 파일 — 없으면 건너뜀).
  · A2: 기록용 v1 요청 = 운영 v1 요청(1차 classify_urgency · 2차 urgency_second_check)과 바이트 같고 라벨만 다르다.
  · grade_urgency mirror: 운영 값 = 'v2' 모드 값, 표지 impact(옛 기준 긴급 ∧ 새 기준 긴급 아님)·check(우선), 2차 확인이 내린 옛 기준
    ('긴급>보통')은 표지 없음, 기록 실패는 운영 값·2차 확인 집계에 닿지 않음, item에 새 키 없음(기록은 _MIRROR_V1).
  · 스위치: 행 없음·읽기 실패·모르는 값 = v1(꼬리 끔, 새 조회 0) · mirror인데 새 칸 없음 = v1 + 운영자 봇 한 줄 · 되돌림 꼬리 72시간.
  · 목록(B): 접기 = measure/m50_rev.py ㉡(chain 0) 규칙 그대로(측정 덤프와 줄·접힘이 같아야) · 통 나누기·버튼·소리 없이 · 도장은 발송 뒤.
  · 올림·복원(C): 새 기준 내림 행은 사람 증거(공통 feedback 긴급)가 있어야 나가고, 없으면 경고 + ⬆ · 표지 문구 · ⏱ 발행 줄 · C4.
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
sys.path.insert(0, ROOT)
os.environ.setdefault('SUPABASE_URL', 'http://localhost')
os.environ.setdefault('SUPABASE_SERVICE_KEY', 'test-service-key')

import api_usage                    # noqa: E402
import crawler                      # noqa: E402
import subscriber_notify            # noqa: E402
import urgency_v2_criteria as U     # noqa: E402

DOCS = os.path.join(ROOT, 'local_docs', '긴급도_임팩트기준_261210')
PROBE5 = os.path.join(DOCS, 'measure', 'probe5')
FOLD = os.path.join(DOCS, 'mirror', 'fold_m50_inputs.json')

# mirror v2 요청(고정 사용자 메시지 + 기준문 v0.5)의 지문 — 팔·스키마·기준문·빌더 중 하나라도 바뀌면 깨진다.
# 고치려면 측정(tools_urgency_probe --arm H3 --schema impact --v2-block2 off)부터 다시(14-11 A1).
MIRROR_REQ_LOCK = '072dd0c8b6e5763b208a66874b1b3d852c5b6860fb59d57f2e69ccb89494863f'
MIRROR_REQ_UM = '제목: 시험 기사\n본문: 본문 글'


def _quiet(fn, *a, **k):
    out = io.StringIO()
    with contextlib.redirect_stdout(out):
        r = fn(*a, **k)
    return r, out.getvalue()


def V(g, s='통신', b=None, r='이유', impact=None):
    b = b if b is not None else ('제도' if g == '긴급' else '없음')
    out = {'ok': True, 'grade': g, 'scope': s, 'basis': b, 'reason': r}
    if impact:
        out['impact'] = impact
    return out


class FakeQ:
    """postgrest 꼴 흉내 — 부른 메서드를 ops에 쌓고 execute에서 handler(table, ops)의 값(또는 예외)을 돌려준다."""

    def __init__(self, table, handler, log):
        self.table_name, self.ops, self._h, self._log = table, [], handler, log

    def __getattr__(self, name):
        if name == 'not_':
            self.ops.append(('not_',))
            return self

        def f(*a, **k):
            self.ops.append((name,) + a)
            return self
        return f

    def execute(self):
        self._log.append((self.table_name, list(self.ops)))
        got = self._h(self.table_name, self.ops)
        if isinstance(got, Exception):
            raise got
        return SimpleNamespace(data=got)


class FakeSB:
    def __init__(self, handler):
        self.log, self._h = [], handler

    def table(self, name):
        return FakeQ(name, self._h, self.log)


def _op(ops, name):
    return [o for o in ops if o[0] == name]


class _Reset(unittest.TestCase):
    def setUp(self):
        self._saved = (crawler._URGENCY_GRADER_LAST[0], crawler._URGENCY_GRADER_SINCE[0],
                       crawler._URGENCY_GRADER_RUN[0], crawler._MIRROR_TAIL[0], crawler._URGENCY_GRADER_NOSINCE[0])
        crawler._URGENCY_GRADER_LAST[0] = crawler._URGENCY_GRADER_SINCE[0] = None
        crawler._URGENCY_GRADER_RUN[0] = None
        crawler._MIRROR_TAIL[0] = False
        crawler._URGENCY_GRADER_NOSINCE[0] = False
        crawler._MIRROR_V1.clear()

    def tearDown(self):
        (crawler._URGENCY_GRADER_LAST[0], crawler._URGENCY_GRADER_SINCE[0],
         crawler._URGENCY_GRADER_RUN[0], crawler._MIRROR_TAIL[0], crawler._URGENCY_GRADER_NOSINCE[0]) = self._saved
        crawler._MIRROR_V1.clear()


# ── 기준문 상수(D3 ㉮) ──────────────────────────────────────────────────────────────────────────
class TestCriteriaConstant(unittest.TestCase):
    def test_sha_lock(self):
        h = hashlib.sha256(U.CRITERIA_V05.encode('utf-8')).hexdigest()
        self.assertEqual(h, U.CRITERIA_V05_SHA256, '기준문 글자가 한 자라도 바뀌었다 — 측정 글 그대로여야 한다')
        self.assertEqual(h, crawler.URGENCY_V2_CRITERIA_SHA256)
        self.assertIs(crawler.URGENCY_V2_CRITERIA_TEXT, U.CRITERIA_V05)
        self.assertTrue(U.CRITERIA_V05.endswith('\n'))

    @unittest.skipUnless(os.path.exists(crawler.URGENCY_V2_CRITERIA_FILE), '저장소 밖 기준문 파일 없음(이 PC만)')
    def test_equals_measured_file(self):
        with open(crawler.URGENCY_V2_CRITERIA_FILE, 'rb') as f:
            self.assertEqual(f.read().decode('utf-8'), U.CRITERIA_V05, '상수 = 측정 폴더의 v0.5 파일 바이트')

    def test_loader_prefers_constant(self):
        crawler._URGENCY_V2_CRIT_CACHE[0] = None
        try:
            with mock.patch.object(crawler, 'URGENCY_V2_CRITERIA_FILE', os.path.join(ROOT, 'no-such-file.txt')):
                self.assertEqual(_quiet(crawler.urgency_v2_criteria)[0], U.CRITERIA_V05, 'Actions(파일 없음)에서도 상수로')
        finally:
            crawler._URGENCY_V2_CRIT_CACHE[0] = None


# ── A1: mirror v2 요청 = 12-11 측정 요청 ───────────────────────────────────────────────────────
class TestMirrorRequest(unittest.TestCase):
    def test_arm_and_schema(self):
        self.assertEqual(crawler.URGENCY_MIRROR_ARM, 'H3')
        self.assertEqual(crawler.URGENCY_V2_ARMS['H3'], {'model': 'claude-haiku-5-5', 'thinking': {'type': 'adaptive'},
                                                         'effort': 'medium', 'max_tokens': 2048})
        self.assertEqual(crawler.URGENCY_V2_SCHEMA_NAME, 'impact', 'classify_urgency_v2는 운영 스키마로 묻는다 — mirror는 impact')

    def test_request_lock(self):
        req = crawler.urgency_v2_mirror_request(MIRROR_REQ_UM, U.CRITERIA_V05)
        self.assertEqual(len(req['system']), 1, '예시 블록 ② 없음')
        self.assertEqual(req['output_config']['format']['schema'], crawler.URGENCY_V2_SCHEMAS['impact'])
        h = hashlib.sha256(json.dumps(req, ensure_ascii=False, sort_keys=True).encode('utf-8')).hexdigest()
        self.assertEqual(h, MIRROR_REQ_LOCK)

    def test_judge_sends_exactly_the_mirror_request(self):
        calls, clients = [], []

        class C:
            def __init__(self, **kw):
                clients.append(kw)
                self.messages = SimpleNamespace(create=lambda **k: calls.append(k) or SimpleNamespace(
                    content=[SimpleNamespace(type='text', text=json.dumps(
                        {'scope': '통신', 'impact': '공통', 'grade': '보통', 'basis': '없음', 'reason': '공통 규제'},
                        ensure_ascii=False))], stop_reason='end_turn', usage=None))
        title, body, summ = '정부 주파수 재할당 대가 확정', '과기정통부가 … ' * 40, '요약 글'
        crawler._URGENCY_V2_CRIT_CACHE[0] = None
        try:
            with mock.patch.object(crawler, 'ANTHROPIC_API_KEY', 'k'), \
                    mock.patch.object(crawler, '_load_feedback_rows_v2', side_effect=AssertionError('블록 ②를 만들면 안 됨')), \
                    mock.patch.object(crawler.anthropic, 'Anthropic', C):
                got = crawler.urgency_v2_mirror_judge(title, body, summ)
        finally:
            crawler._URGENCY_V2_CRIT_CACHE[0] = None
        self.assertTrue(got['ok'])
        self.assertEqual((got['grade'], got['impact']), ('보통', '공통'))
        self.assertEqual(calls, [crawler.urgency_v2_mirror_request(crawler._urgency_user_msg(title, body, summ), U.CRITERIA_V05)])
        self.assertEqual(clients[0].get('timeout'), crawler.URGENCY_V2_TIMEOUT_S)

    def test_truncated_or_bad_answer_is_failure(self):
        for resp in (SimpleNamespace(content=[], stop_reason='max_tokens', usage=None),
                     SimpleNamespace(content=[SimpleNamespace(type='text', text='{')], stop_reason='end_turn', usage=None)):
            class C:
                def __init__(self, **kw):
                    self.messages = SimpleNamespace(create=lambda **k: resp)
            crawler._URGENCY_V2_CRIT_CACHE[0] = None
            with mock.patch.object(crawler, 'ANTHROPIC_API_KEY', 'k'), mock.patch.object(crawler.anthropic, 'Anthropic', C):
                got = crawler.urgency_v2_mirror_judge('t')
            crawler._URGENCY_V2_CRIT_CACHE[0] = None
            self.assertFalse(got['ok'], '잘린 답·해석 실패 = 실패 → 부르는 쪽이 v1-fallback')

    @unittest.skipUnless(os.path.exists(os.path.join(PROBE5, 'results.jsonl')) and os.path.exists(os.path.join(PROBE5, 'inputs.json')),
                         '측정 기록(local_docs) 없음 — 이 PC만')
    def test_keys_equal_measurement(self):
        """측정 기록의 요청 열쇠(탐침 call_v2 — 팔·스키마·기준문 지문·블록 ②·사용자 메시지)를 지금 상수로 다시 만들어 전부 같아야."""
        with open(os.path.join(PROBE5, 'inputs.json'), encoding='utf-8') as f:
            arts = json.load(f)['articles']
        arm = crawler.URGENCY_V2_ARMS[crawler.URGENCY_MIRROR_ARM]
        crit_sha = hashlib.sha256(U.CRITERIA_V05.encode('utf-8')).hexdigest()
        prefix = hashlib.sha1(('V2\x00' + arm['model'] + '\x00' + U.CRITERIA_V05).encode('utf-8')).hexdigest()[:12]
        seen, n = {}, 0
        with open(os.path.join(PROBE5, 'results.jsonl'), encoding='utf-8') as f:
            for line in f:
                r = json.loads(line)
                n += 1
                self.assertEqual((r['arm'], r['schema'], r['block2'], r['crit'], r['model'], r['effort']),
                                 ('H3', 'impact', 'off', crit_sha[:12], arm['model'], arm['effort']))
                self.assertEqual(r['prefix'], prefix)
                seen.setdefault(r['id'], r['key'])
                self.assertEqual(seen[r['id']], r['key'], '같은 기사는 같은 열쇠(되풀이)')
        self.assertGreater(len(seen), 100)
        bad = []
        for cid, key in seen.items():
            a = arts[cid]
            um = crawler._urgency_user_msg(a['title'], a.get('content') or '', a.get('screen_text') or '')
            got = hashlib.sha1('\x00'.join(['V2', json.dumps(arm, ensure_ascii=False, sort_keys=True),
                                            json.dumps(crawler.URGENCY_V2_SCHEMAS['impact'], ensure_ascii=False, sort_keys=True),
                                            crit_sha, '', um]).encode('utf-8')).hexdigest()
            if got != key:
                bad.append(cid)
        self.assertEqual(bad, [], f'측정 {len(seen)}기사({n}행) 가운데 요청이 다른 기사')


# ── A2: 기록용 v1 ────────────────────────────────────────────────────────────────────────────────
class TestMirrorV1Record(unittest.TestCase):
    FIXED, SIMILAR = '\n[고정 피드백]', ''

    def _run(self, fn, answers, similar=None, check_mode='on'):
        """fn을 가짜 클라이언트로 — answers = 1차 답 글자, 2차 도구 입력(dict) 또는 예외. (반환값, [(라벨, create kw)])."""
        seq = list(answers)
        calls = []

        class C:
            def __init__(self, **kw):
                def create(**k):
                    calls.append((getattr(api_usage._label, 'site', None), k))
                    a = seq.pop(0)
                    if isinstance(a, Exception):
                        raise a
                    if isinstance(a, dict):
                        return SimpleNamespace(content=[SimpleNamespace(type='tool_use', input=a)], stop_reason='tool_use')
                    if a is None:
                        return SimpleNamespace(content=[], stop_reason='end_turn')
                    return SimpleNamespace(content=[SimpleNamespace(type='text', text=a)], stop_reason='end_turn')
                self.messages = SimpleNamespace(create=create)
        with mock.patch.object(crawler, 'ANTHROPIC_API_KEY', 'k'), \
                mock.patch.object(crawler, '_feedback_fixed_block', lambda: self.FIXED), \
                mock.patch.object(crawler, '_feedback_similar_block', lambda t: self.SIMILAR if similar is None else similar), \
                mock.patch.object(crawler, 'URGENCY_CHECK_MODE', check_mode), \
                mock.patch.object(crawler.anthropic, 'Anthropic', C):
            got = _quiet(fn, '제목 X', '본문 ' * 200, '요약')[0]
        return got, calls

    def test_requests_equal_production_v1(self):
        tool_ok = {'scope': '통신', 'grade': '즉시대응', 'basis': '제도'}
        got, calls = self._run(crawler.mirror_v1_record, ['즉시대응', tool_ok])
        self.assertEqual(got, '긴급')
        _p1, prod1 = self._run(crawler.classify_urgency, ['즉시대응'])
        _p2, prod2 = self._run(crawler.urgency_second_check, [tool_ok])
        self.assertEqual(calls[0][1], prod1[0][1], '기록용 1차 = 운영 classify_urgency 요청 바이트')
        self.assertEqual(calls[1][1], prod2[0][1], '기록용 2차 = 운영 urgency_second_check 요청 바이트')
        self.assertEqual([c[0] for c in calls], [crawler.URGENCY_MIRROR_V1_SITE, crawler.URGENCY_MIRROR_V1_CHECK_SITE])
        self.assertEqual(crawler.URGENCY_MIRROR_V1_SITE, 'crawler.py:mirror_v1')
        self.assertIsNone(getattr(api_usage._label, 'site', None))
        self.assertNotIn('temperature', inspect.getsource(crawler.mirror_v1_record), '온도 인자는 _urgency_call_kw 한 곳')

    def test_watchdog_watches_first_call_only(self):
        """워치독 캐시 감시 대상(health_watchdog.py는 가져오면 바로 돌아 CACHED_SITES 줄만 읽는다) — 기록용 1차만, 2차는 표본이 적어 뺀다."""
        import ast
        with open(os.path.join(ROOT, 'health_watchdog.py'), encoding='utf-8') as f:
            tree = ast.parse(f.read())
        sites = next(ast.literal_eval(n.value) for n in tree.body
                     if isinstance(n, ast.Assign) and any(getattr(t, 'id', '') == 'CACHED_SITES' for t in n.targets))
        self.assertIn(crawler.URGENCY_MIRROR_V1_SITE, sites)
        self.assertNotIn(crawler.URGENCY_MIRROR_V1_CHECK_SITE, sites)

    def test_outcomes(self):
        cap = {'scope': '타영역', 'grade': '동향파악', 'basis': '없음'}
        self.assertEqual(self._run(crawler.mirror_v1_record, ['즉시대응', cap])[0], crawler.URGENCY_MIRROR_V1_CAPPED)
        got, calls = self._run(crawler.mirror_v1_record, ['금주검토'])
        self.assertEqual((got, len(calls)), ('보통', 1), '긴급 아니면 2차 없음')
        self.assertEqual(self._run(crawler.mirror_v1_record, ['??'])[0], '참고', '운영 1차와 같은 읽기(없으면 참고)')
        self.assertEqual(self._run(crawler.mirror_v1_record, [RuntimeError('529')])[0], '미판정', '1차 실패 = 미판정(낱말 폴백 아님)')
        self.assertEqual(self._run(crawler.mirror_v1_record, ['즉시대응', RuntimeError('529')])[0], '미판정')
        self.assertEqual(self._run(crawler.mirror_v1_record, ['즉시대응', None])[0], '미판정', '2차 해석 실패 = 미판정')
        got, calls = self._run(crawler.mirror_v1_record, ['즉시대응'], similar='\n- "같은 사건" → 즉시대응')
        self.assertEqual((got, len(calls)), ('긴급', 1), '사람 즉시대응 유사 사례 = 2차 건너뜀(운영과 같다)')
        got, calls = self._run(crawler.mirror_v1_record, ['즉시대응'], check_mode='shadow')
        self.assertEqual((got, len(calls)), ('긴급', 1), '2차 확인 그림자면 긴급 그대로(운영 v1과 같은 뜻)')
        with mock.patch.object(crawler, 'ANTHROPIC_API_KEY', ''):
            self.assertEqual(crawler.mirror_v1_record('t'), '미판정')

    def test_final_floor(self):
        f = crawler._mirror_v1_final
        mn_u, mn_n = {'mode': 'min', 'level': '긴급', 'id': 'a'}, {'mode': 'min', 'level': '보통', 'id': 'b'}
        self.assertEqual(f('참고', mn_u), '긴급')
        self.assertEqual(f('참고', mn_n), '보통')
        self.assertEqual(f('긴급>보통', mn_n), '긴급>보통', '하한이 올리지 않으면 2차 확인 표시 그대로')
        self.assertEqual(f('긴급>보통', mn_u), '긴급', '하한이 긴급으로 되돌리면 긴급')
        self.assertEqual(f('미판정', mn_u), '미판정')
        self.assertEqual(f('보통', None), '보통')

    def test_budget(self):
        with mock.patch.object(crawler, 'URGENCY_MIRROR_V1_BUDGET_S', -1):
            h = crawler._mirror_v1_start([(0, 't', '', '')], mock.Mock(side_effect=AssertionError('부르면 안 됨')))
            self.assertEqual(crawler._mirror_v1_collect(h), {0: '미판정'})


# ── grade_urgency mirror ──────────────────────────────────────────────────────────────────────────
class TestGradeMirror(_Reset):
    RULES = [{'id': 'r_min_urgent', 'mode': 'min', 'level': '긴급', 'any_words': ['국감증인']},
             {'id': 'r_min_normal', 'mode': 'min', 'level': '보통', 'any_words': ['SKT']},
             {'id': 'r_set', 'mode': 'set', 'level': '참고', 'any_words': ['부고']}]

    def setUp(self):
        super().setUp()
        self._p = [mock.patch.dict(crawler._URGENCY_SUMMARY, {}, clear=True), mock.patch.object(crawler, 'URGENCY_V2_WORKERS', 1),
                   mock.patch.object(crawler, 'URGENCY_CHECK_MODE', 'on')]
        for p in self._p:
            p.start()

    def tearDown(self):
        for p in self._p:
            p.stop()
        super().tearDown()

    def _grade(self, items, grader, v2res, v1rec=None, v1='긴급'):
        seen = {'v1': [], 'm1': [], 'check': []}

        def classify(t, c, s):
            seen['v1'].append(t)
            return v1
        chk = lambda t, c, s: seen['check'].append(t) or {'scope': '통신', 'grade': '긴급', 'basis': '제도'}   # noqa: E731

        def m1(t, c, s):
            seen['m1'].append(t)
            r = (v1rec or {}).get(t, '보통')
            if isinstance(r, Exception):
                raise r
            return r
        _r, log = _quiet(crawler.grade_urgency, items, self.RULES, classify=classify, check=chk,
                         v2=lambda t, c, s: v2res[t], grader=grader, mirror_v1=m1 if grader == 'mirror' else None)
        return seen, log

    ITEMS = ['고시 개정', '통신사 발표', '드론 배송', '공장 화재', '타사 해킹', '해킹 기사', '[부고] 누구', '국감증인 채택', '국감증인 해외']
    V2RES = {'고시 개정': V('긴급', impact='직접'),                     # 두 기준 긴급
             '통신사 발표': V('보통', impact='공통'),                    # 새 기준 보통 · 옛 기준 긴급 → impact
             '드론 배송': V('긴급', s='타영역', impact='번짐'),           # 영역 상한 → 보통 · check(옛 기준 긴급이어도 check 우선)
             '공장 화재': V('참고', s='타영역'),                          # 옛 기준이 2차 확인으로 내림 → 표지 없음(A5)
             '타사 해킹': V('참고'),                                     # 옛 기준 미판정 → 표지 없음
             '해킹 기사': {'ok': False, 'why': 'max_tokens'},             # 잘림 → v1-fallback
             '국감증인 채택': V('참고'),                                  # min 긴급 하한 → 긴급, 기록용 v1 안 부름
             '국감증인 해외': V('긴급', s='타영역', impact='번짐')}        # 상한 → 보통 → 하한 긴급: capped 아님(A-5)
    V1REC = {'고시 개정': '긴급', '통신사 발표': '긴급', '드론 배송': '긴급', '공장 화재': '긴급>보통', '타사 해킹': '미판정'}

    def _items(self):
        return [{'title': t, 'url': f'u{i}'} for i, t in enumerate(self.ITEMS)]

    def test_mirror_values_labels_and_records(self):
        items = self._items()
        seen, log = self._grade(items, 'mirror', self.V2RES, self.V1REC)
        self.assertEqual([i['urgency'] for i in items], ['긴급', '보통', '보통', '참고', '참고', '긴급', '참고', '긴급', '긴급'])
        self.assertEqual([i['urgency_grader'] for i in items], ['v2'] * 5 + ['v1-fallback', 'rule', 'v2', 'v2'])
        self.assertEqual([i['urgency_lowered_by'] for i in items],
                         [None, 'impact', 'check', None, None, None, None, None, None])
        self.assertEqual([i['urgency_check_capped'] for i in items],
                         [False, None, True, None, None, False, None, None, False], 'capped는 하한 뒤 — 하한이 긴급이면 False')
        # 기록용 v1은 AI 판정 기사 중 하한 긴급이 아닌 것 — v2와 나란히 걸므로 v2가 실패할 기사(해킹 기사)에도 불리지만, 그 기록은
        # 버리고 운영 v1 값이 기록이 된다(v1-fallback)
        self.assertEqual(sorted(seen['m1']), sorted(list(self.V1REC) + ['해킹 기사']))
        self.assertEqual(seen['v1'], ['해킹 기사'], '운영 v1 1차는 v2 실패 기사만')
        self.assertEqual(seen['check'], ['해킹 기사'], '운영 2차 확인도 v1-fallback 기사만')
        self.assertEqual(crawler._MIRROR_V1, {'u0': '긴급', 'u1': '긴급', 'u2': '긴급', 'u3': '긴급>보통', 'u4': '미판정',
                                              'u5': '긴급', 'u6': '참고', 'u7': '긴급', 'u8': '긴급'})
        for i in items:
            self.assertNotIn('urgency_v1_grade', i, '기록 칸은 upsert 행 키가 아니다(A3)')
        self.assertEqual(len({frozenset(i) for i in items}), 1, '벌크 upsert — 키 집합 같음')
        self.assertIn('[거울] 옛 기준 기록 9건', log)
        self.assertIn('새 기준이 내림 impact 1', log)

    def test_operating_value_equals_v2_mode(self):
        a, b = self._items(), self._items()
        self._grade(a, 'mirror', self.V2RES, self.V1REC)
        crawler._MIRROR_V1.clear()
        self._grade(b, 'v2', self.V2RES)
        self.assertEqual(crawler._MIRROR_V1, {}, "'v2' 모드는 기록을 남기지 않는다")
        for k in ('urgency', 'importance', 'urgency_grader', 'urgency_check_scope', 'urgency_check_grade', 'urgency_check_capped',
                  'urgency_v2_grade', 'urgency_v2_scope', 'urgency_v2_basis', 'urgency_reason', 'urgency_rule'):
            self.assertEqual([i[k] for i in a], [i[k] for i in b], k)
        self.assertEqual([i['urgency_lowered_by'] for i in a if i['urgency_lowered_by'] != 'impact'],
                         [i['urgency_lowered_by'] for i in b if i['url'] != 'u1'], 'impact 말고는 표지도 같다')

    def test_record_failure_touches_nothing(self):
        a, b = self._items(), self._items()
        boom = {t: RuntimeError('x') for t in self.V1REC}
        self._grade(a, 'mirror', self.V2RES, boom)
        ck_a = dict(crawler._URGENCY_CHECK_RUN)
        rec_a = dict(crawler._MIRROR_V1)
        self._grade(b, 'mirror', self.V2RES, self.V1REC)
        self.assertEqual([i['urgency'] for i in a], [i['urgency'] for i in b])
        self.assertEqual(ck_a, dict(crawler._URGENCY_CHECK_RUN), '2차 확인 집계 불변')
        self.assertEqual([rec_a[f'u{i}'] for i in range(5)], ['미판정'] * 5)
        self.assertNotIn('impact', [i['urgency_lowered_by'] for i in a])

    def test_injected_without_record_is_v1(self):
        items = [{'title': 'A', 'url': 'u1'}]
        _quiet(crawler.grade_urgency, items, [], classify=lambda t, c, s: '보통', v2=lambda t, c, s: V('긴급'), grader='mirror')
        self.assertEqual(items[0]['urgency_grader'], 'v1', '시험 주입 경로는 mirror_v1도 넘겨야 mirror')
        self.assertEqual(crawler._MIRROR_V1, {})

    def test_capped_notice_skips_mirror_v2_rows(self):
        items = [{'title': '드론', 'url': 'u1', 'urgency_check_capped': True, 'urgency_grader': 'v2'},
                 {'title': '해킹', 'url': 'u2', 'urgency_check_capped': True, 'urgency_grader': 'v1-fallback'}]
        sent = []
        with mock.patch.object(crawler, 'TELEGRAM_BOT_TOKEN', 't'), mock.patch.object(crawler, 'TELEGRAM_CHAT_ID', '1'), \
                mock.patch.object(crawler.notify, 'send_telegram', lambda text, **k: sent.append(text) or True):
            crawler._URGENCY_GRADER_RUN[0] = 'mirror'
            _quiet(crawler.send_check_capped_notice, items)
            self.assertEqual(len(sent), 1)
            self.assertNotIn('드론', sent[0])
            self.assertIn('해킹', sent[0])
            sent.clear()
            crawler._URGENCY_GRADER_RUN[0] = 'v2'
            _quiet(crawler.send_check_capped_notice, items)
            self.assertIn('드론', sent[0], "'v2' 모드는 종전 그대로")


# ── 스위치·꼬리(D1·A3) ───────────────────────────────────────────────────────────────────────────
class TestModeAndTail(_Reset):
    def _load(self, cfg, cols_ok=True, marks=None, send_ok=True):
        """marks = {app_config 표시 키: 값} — 하루 한 번 표시(보낸 날) 흉내. 표시 upsert는 self.upserts에 쌓는다."""
        sent, marks = [], dict(marks or {})
        self.upserts = []

        def h(table, ops):
            if table == 'app_config':
                if _op(ops, 'upsert'):
                    self.upserts.append(_op(ops, 'upsert')[0][1])
                    return []
                key = [o for o in ops if o[0] == 'eq'][0][2]
                if key == crawler.URGENCY_GRADER_KEY:
                    if isinstance(cfg, Exception):
                        return cfg
                    return [] if cfg is None else [{'value': cfg}]
                return [{'value': marks[key]}] if key in marks else []
            if table == 'news_feed':
                return [] if cols_ok else RuntimeError('column urgency_v1_grade does not exist')
            raise AssertionError(table)
        sb = FakeSB(h)
        with mock.patch.object(crawler, 'sb', sb), mock.patch.object(crawler, 'TELEGRAM_CHAT_ID', '1'), \
                mock.patch.object(crawler.notify, 'send_telegram', lambda text, **k: sent.append(text) or send_ok):
            mode = _quiet(crawler.load_urgency_grader_for_run)[0]
        return mode, crawler.mirror_tail_on(), sb.log, sent

    def test_off_paths_make_no_new_query(self):
        # 행 없음·읽기 실패(마지막 값 없음)·모르는 값·v2/shadow 행 = 꼬리 끔, 설정 조회 한 번뿐. 「행 있는 v1 ∧ since 없음」은 여기가
        # 아니다(14-17 H2 — 꼬리 켬, 아래 test_v1_without_since_keeps_tail).
        for cfg in (None, RuntimeError('db'), '{"mode": "켜"}', {'mode': 'v2'}, '{"mode": "shadow"}', {'mode': 'v2', 'since': None}):
            crawler._URGENCY_GRADER_LAST[0] = None
            crawler._URGENCY_GRADER_NOSINCE[0] = False
            mode, tail, log, sent = self._load(cfg)
            self.assertEqual(tail, False, cfg)
            self.assertEqual([t for t, _ in log], ['app_config'], f'{cfg} — 설정 한 번만, 새 칸 확인 없음')
            self.assertEqual(sent, [])
            self.assertFalse(crawler._URGENCY_GRADER_NOSINCE[0], cfg)
            self.assertEqual(mode, {"{'mode': 'v2'}": 'v2', '{"mode": "shadow"}': 'shadow',
                                    "{'mode': 'v2', 'since': None}": 'v2'}.get(str(cfg), 'v1'))

    def test_v1_without_since_keeps_tail(self):
        """14-17 H2 — 행이 있는 v1인데 since가 없거나(빈 값·null 포함) 못 읽으면 꼬리를 켠 채 돌고, 운영자 봇에 하루 한 줄."""
        today = datetime.now(crawler.KST).strftime('%Y-%m-%d')
        for cfg in ('{"mode": "v1"}', {'mode': 'v1'}, '{"mode": "v1", "since": ""}', '{"mode": "v1", "since": null}',
                    '{"mode": "v1", "since": "어제 오후쯤"}', '{"mode": "v1", "since": "2026-13-45T09:00:00+09:00"}'):
            mode, tail, log, sent = self._load(cfg)
            self.assertEqual((mode, tail, crawler.run_grader_mode()), ('v1', True, 'v1'), cfg)
            self.assertTrue(crawler._URGENCY_GRADER_NOSINCE[0], cfg)
            self.assertIsNone(crawler._URGENCY_GRADER_SINCE[0], cfg)
            self.assertEqual([t for t, _ in log], ['app_config', 'news_feed', 'app_config', 'app_config'],
                             f'{cfg} — 설정 · 새 칸 확인 · 표시 확인 · 표시 저장')
            self.assertEqual(len(sent), 1, cfg)
            self.assertEqual(sent[0], '⚠️ 긴급도 판정기 설정이 v1인데 되돌린 시각(since)이 없거나 읽을 수 없습니다 — ⬆ 올림 처리와 '
                             '남은 목록은 계속 돌립니다. 설정을 {"mode":"v1","since":"<되돌린 시각 ISO>"}로 고쳐 주세요'
                             '(그 시각에서 72시간 뒤 저절로 멈춥니다).')
            self.assertEqual(self.upserts, [{'key': crawler._GRADER_NOSINCE_MARK, 'value': today}], '보낸 뒤 오늘로 표시')
        # 같은 날 두 번째 실행 — 꼬리는 그대로, 보내지도 표시하지도 않는다
        mode, tail, log, sent = self._load('{"mode": "v1"}', marks={crawler._GRADER_NOSINCE_MARK: today})
        self.assertEqual((mode, tail, sent, self.upserts), ('v1', True, [], []))
        self.assertEqual([t for t, _ in log], ['app_config', 'news_feed', 'app_config'])
        # 어제 표시 = 오늘 다시 한 번
        yday = (datetime.now(crawler.KST) - timedelta(days=1)).strftime('%Y-%m-%d')
        _m, _t, _l, sent = self._load('{"mode": "v1"}', marks={crawler._GRADER_NOSINCE_MARK: yday})
        self.assertEqual(len(sent), 1)

    def test_v1_without_since_send_fail_and_no_columns(self):
        mode, tail, log, sent = self._load('{"mode": "v1"}', send_ok=False)
        self.assertEqual((mode, tail, len(sent), self.upserts), ('v1', True, 1, []), '보내기 실패 = 표시 안 함(다음 실행이 다시)')
        mode, tail, log, sent = self._load('{"mode": "v1"}', cols_ok=False)
        self.assertEqual((mode, tail, sent), ('v1', False, []),
                         '새 칸이 없으면 꼬리 끔(칸 확인은 종전 그대로) — 「계속 돌립니다」가 거짓이 되므로 since 알림도 없음')
        self.assertEqual([t for t, _ in log], ['app_config', 'news_feed'])
        with mock.patch.object(crawler, 'TELEGRAM_CHAT_ID', '1'), \
                mock.patch.object(crawler, 'sb', FakeSB(lambda t, o: RuntimeError('app_config down'))), \
                mock.patch.object(crawler.notify, 'send_telegram', lambda text, **k: self.fail('표시 조회 실패면 보내지 않음')):
            self.assertIsNone(_quiet(crawler._grader_nosince_notice)[0], '알림 실패는 삼킨다')

    def test_read_failure_keeps_last_since_state(self):
        """설정 읽기 실패 = 마지막 값 — mode·since·「since 없음」 셋 다(14-17 H2 ⓑ)."""
        today = datetime.now(crawler.KST).strftime('%Y-%m-%d')
        marks = {crawler._GRADER_NOSINCE_MARK: today}
        self._load('{"mode": "v1"}', marks=marks)
        mode, tail, log, sent = self._load(RuntimeError('db'), marks=marks)
        self.assertEqual((mode, tail, sent), ('v1', True, []), 'since 없음 상태도 마지막 값으로 유지')
        self.assertEqual([t for t, _ in log], ['app_config', 'news_feed', 'app_config'])
        recent = (datetime.now(timezone.utc) - timedelta(hours=10)).isoformat()
        self._load(json.dumps({'mode': 'v1', 'since': recent}))
        self.assertFalse(crawler._URGENCY_GRADER_NOSINCE[0])
        mode, tail, log, sent = self._load(RuntimeError('db'))
        self.assertEqual((mode, tail, sent), ('v1', True, []), '제대로 된 since도 마지막 값')
        self.assertEqual([t for t, _ in log], ['app_config', 'news_feed'])
        self._load(None)
        mode, tail, log, sent = self._load(RuntimeError('db'))
        self.assertEqual((mode, tail, sent), ('v1', False, []), '행 없음 뒤 실패 = 꼬리 끔, 새 조회 0')
        self.assertEqual([t for t, _ in log], ['app_config'])
        self._load('{"mode": "v1"}', marks=marks)
        self._load(json.dumps({'mode': 'v1', 'since': recent}))
        self.assertFalse(crawler._URGENCY_GRADER_NOSINCE[0], 'since를 넣으면 「since 없음」이 풀린다')
        mode, tail, _l, _s = self._load('{"mode": "mirror"}')
        self.assertEqual((mode, tail, crawler._URGENCY_GRADER_NOSINCE[0]), ('mirror', True, False), 'mirror는 종전 그대로')

    def test_mirror_with_and_without_columns(self):
        mode, tail, log, sent = self._load('{"mode": "mirror"}')
        self.assertEqual((mode, tail, crawler.run_grader_mode()), ('mirror', True, 'mirror'))
        self.assertEqual([t for t, _ in log], ['app_config', 'news_feed'])
        self.assertEqual(sent, [])
        mode, tail, log, sent = self._load('{"mode": "mirror"}', cols_ok=False)
        self.assertEqual((mode, tail, crawler.run_grader_mode()), ('v1', False, 'v1'), '칸이 없으면 그 실행은 v1')
        self.assertEqual(len(sent), 1)
        self.assertIn('확인하지 못해(칸이 없거나 조회 실패) 이번 실행은 v1로 돌았습니다', sent[0], '일시 조회 실패도 같은 길 — 사실대로')
        self.assertIn('마이그레이션', sent[0])

    def test_revert_tail(self):
        recent = (datetime.now(timezone.utc) - timedelta(hours=10)).isoformat()
        old = (datetime.now(timezone.utc) - timedelta(hours=80)).isoformat()
        mode, tail, log, sent = self._load(json.dumps({'mode': 'v1', 'since': recent}))
        self.assertEqual((mode, tail), ('v1', True), '되돌린 뒤 72시간 = 꼬리(올림 복원·남은 목록)')
        self.assertEqual(([t for t, _ in log], sent), (['app_config', 'news_feed'], []), 'since가 제대로면 since 알림 조회·발송 0')
        mode, tail, log, sent = self._load(json.dumps({'mode': 'v1', 'since': old}))
        self.assertEqual((mode, tail, sent), ('v1', False, []))
        self.assertEqual([t for t, _ in log], ['app_config'])
        mode, tail, log, sent = self._load(json.dumps({'mode': 'v1', 'since': recent}), cols_ok=False)
        self.assertEqual((mode, tail, sent), ('v1', False, []), '꼬리인데 칸 없음 = 꼬리 끔(알림 없음)')

    def test_run_mode_outside_main_reads_once(self):
        mode, _t, _l, _s = self._load('{"mode": "mirror"}')
        with mock.patch.object(crawler, 'sb', FakeSB(lambda t, o: AssertionError('다시 읽으면 안 됨'))):
            self.assertEqual(crawler.run_grader_mode(), 'mirror')

    def test_save_new_items_uses_run_mode(self):
        self.assertIn('grader=run_grader_mode()', inspect.getsource(crawler.save_new_items))
        self.assertIn('save_mirror_v1_grades(inserted)', inspect.getsource(crawler.save_new_items))
        src = inspect.getsource(crawler.main)
        self.assertLess(src.index('load_urgency_grader_for_run()'), src.index('save_new_items('), 'main 첫머리에 한 번')


# ── 기록 칸 저장(A3) ──────────────────────────────────────────────────────────────────────────────
class TestSaveMirrorGrades(_Reset):
    def test_grouped_updates(self):
        sb = FakeSB(lambda t, o: [])
        with mock.patch.object(crawler, 'sb', sb):
            self.assertEqual(_quiet(crawler.save_mirror_v1_grades, [{'id': 'i1', 'url': 'u1'}])[0], 0)
            self.assertEqual(sb.log, [], '기록이 없으면(=mirror 아님) 조회 0')
            crawler._MIRROR_V1.update({'u1': '긴급', 'u2': '긴급', 'u3': '보통', 'u9': '참고'})
            n = _quiet(crawler.save_mirror_v1_grades, [{'id': 'i1', 'url': 'u1'}, {'id': 'i2', 'url': 'u2'},
                                                         {'id': 'i3', 'url': 'u3'}, {'id': 'x', 'url': 'other'}])[0]
        self.assertEqual(n, 3)
        got = sorted((_op(ops, 'update')[0][1]['urgency_v1_grade'], tuple(_op(ops, 'in_')[0][2])) for _t, ops in sb.log)
        self.assertEqual(got, [('긴급', ('i1', 'i2')), ('보통', ('i3',))], '새로 저장된 행만, 값마다 한 번')

    def test_failure_is_logged_only(self):
        crawler._MIRROR_V1.update({'u1': '긴급'})
        with mock.patch.object(crawler, 'sb', FakeSB(lambda t, o: RuntimeError('column does not exist'))):
            n, log = _quiet(crawler.save_mirror_v1_grades, [{'id': 'i1', 'url': 'u1'}])
        self.assertEqual(n, 0)
        self.assertIn('저장 실패', log)


# ── 접기(B2) ─────────────────────────────────────────────────────────────────────────────────────
class TestFold(unittest.TestCase):
    H = 3600

    def test_rules(self):
        base = 1_800_000_000.0
        A = {'id': 'a1', 'title': '정부 통신 요금 인하 방안 발표', 't': base}
        cands = [
            {'id': 'c1', 'title': '정부 통신 요금 인하 방안 발표 반응', 't': base + 2 * self.H, 'now': base + 2 * self.H},     # 알림에 접힘
            {'id': 'c2', 'title': '주파수 경매 일정 공개 업계 촉각', 't': base + 3 * self.H, 'now': base + 3 * self.H},         # 새 줄
            {'id': 'c3', 'title': '주파수 경매 일정 공개 업계 분석', 't': base + 4 * self.H, 'now': base + 4 * self.H},         # c2 줄의 외
            {'id': 'c4', 'title': '정부 통신 요금 인하 방안 발표 뒷말', 't': base + 30 * self.H, 'now': base + 30 * self.H},  # 18h 넘음 → late
        ]
        lines, to_alert, to_prior = crawler.mirror_fold(cands, [A])
        self.assertEqual([L['item']['id'] for L in lines], ['c2', 'c4'])
        self.assertEqual([k['id'] for k in lines[0]['kids']], ['c3'])
        self.assertEqual([L['late'] for L in lines], [False, True])
        self.assertEqual([(c['id'], a['id']) for c, a in to_alert], [('c1', 'a1')])
        self.assertEqual(to_prior, [])

    def test_alert_after_candidate_and_prior_lines(self):
        base = 1_800_000_000.0
        late_alert = {'id': 'a9', 'title': '정부 통신 요금 인하 방안 발표', 't': base + 600}
        c = {'id': 'c1', 'title': '정부 통신 요금 인하 방안 발표 반응', 't': base, 'now': base + 900}
        lines, to_alert, _ = crawler.mirror_fold([c], [late_alert])
        self.assertEqual((len(lines), to_alert), (1, []), '후보 수집 120초 뒤에 나간 알림은 비교군 밖')
        prior = {'id': 'p1', 'title': '정부 통신 요금 인하 방안 발표', 't': base - self.H}
        lines, to_alert, to_prior = crawler.mirror_fold([c], [], [prior])
        self.assertEqual((lines, [(x['id'], p['id']) for x, p in to_prior]), ([], [('c1', 'p1')]), '앞 실행의 줄 → 그 줄에 붙임')

    @unittest.skipUnless(os.path.exists(FOLD), '측정 덤프(local_docs) 없음 — 이 PC만')
    def test_equals_measurement_m50(self):
        """measure/m50_rev.py ㉡(chain 0)과 같은 입력(덤프)에서 같은 줄·같은 접힘(줄 366 · 알림에 45 · 외 170 · late 34)."""
        with open(FOLD, encoding='utf-8') as f:
            d = json.load(f)
        lines, to_alert, to_prior = crawler.mirror_fold(d['cands'], d['pool'])
        e = d['expect']
        self.assertEqual(to_prior, [])
        self.assertEqual(len(lines), e['lines'])
        self.assertEqual(len(to_alert), e['to_alert'])
        self.assertEqual(sum(len(L['kids']) for L in lines), e['kids'])
        self.assertEqual(sum(L['late'] for L in lines), e['late'])
        self.assertEqual([L['item']['id'] for L in lines], e['line_ids'])
        self.assertEqual({L['item']['id']: [k['id'] for k in L['kids']] for L in lines if L['kids']}, e['kids_of'])
        self.assertEqual([c['id'] for c, _a in to_alert], e['to_alert_ids'])


# ── 목록 발송(B3) ────────────────────────────────────────────────────────────────────────────────
class TestSendList(_Reset):
    UUID = '0f8fad5b-d9cb-469f-a165-70867728950{}'

    WORDS = ['주파수', '요금', '해킹', '위성', '단말', '보조금', '로밍', '번호', '데이터', '전파', '광고', '약관']

    def _rows(self, n, t0):
        # 제목끼리 공유 낱말이 셋 미만이어야 서로 접히지 않는다(is_followup 문턱 3)
        return [{'id': self.UUID.format(i), 'title': f'{self.WORDS[i]} 소식 {i}',
                 'url': f'https://x/{i}', 'urgency_reason': '[공통] 이유 글', 'urgency_lowered_by': 'impact' if i % 2 else 'check',
                 'created_at': (t0 + timedelta(minutes=i)).isoformat(), 'published_at': (t0 + timedelta(minutes=i)).isoformat()}
                for i in range(n)]

    def _send(self, rows, alerts=(), ok=True):
        sent, stamps = [], []
        crawler._MIRROR_TAIL[0] = True

        def send(text, **k):
            sent.append((text, k))
            return ok(text, k) if callable(ok) else ok
        with mock.patch.object(crawler, '_mirror_list_candidates', lambda now: rows), \
                mock.patch.object(crawler, '_mirror_fold_pool', lambda now: (list(alerts), [])), \
                mock.patch.object(crawler, '_mirror_stamp', lambda ids, of, when: stamps.append((tuple(ids), of)) or len(ids)), \
                mock.patch.object(crawler, 'TELEGRAM_BOT_TOKEN', 't'), mock.patch.object(crawler, 'TELEGRAM_CHAT_ID', '1'), \
                mock.patch.object(crawler.notify, 'send_telegram', send):
            stat = _quiet(crawler.send_mirror_list)[0]
        return stat, sent, stamps

    def test_off_without_tail(self):
        with mock.patch.object(crawler, '_mirror_list_candidates', side_effect=AssertionError('조회하면 안 됨')):
            self.assertEqual(_quiet(crawler.send_mirror_list)[0]['cands'], 0)

    def test_one_message_buttons_silent_and_stamps(self):
        t0 = datetime.now(timezone.utc) - timedelta(hours=2)
        rows = self._rows(3, t0)
        stat, sent, stamps = self._send(rows)
        self.assertEqual(len(sent), 1)
        text, kw = sent[0]
        self.assertTrue(text.startswith('🔽 새 기준이 내린 기사 3건 — 긴급이 맞으면 번호를 누르세요'))
        self.assertEqual((kw['parse_mode'], kw['disable_notification']), ('HTML', True))
        btns = [b for row in kw['reply_markup']['inline_keyboard'] for b in row]
        self.assertEqual([b['text'] for b in btns], ['⬆ 1', '⬆ 2', '⬆ 3'])
        self.assertEqual(btns[0]['callback_data'], f'urg|up|{rows[0]["id"]}')
        self.assertIn('영역 상한 · [공통] 이유 글', text, 'check 줄은 이유 앞에 「영역 상한」')
        self.assertEqual(stamps, [x for r in rows for x in (((r['id'],), None), ((), r['id']))], '줄마다 제 도장 → 외(없으면 빈 목록)')
        self.assertEqual(stat['sent_lines'], 3)

    def test_chunks_and_failure(self):
        t0 = datetime.now(timezone.utc) - timedelta(hours=2)
        rows = self._rows(9, t0)
        stat, sent, stamps = self._send(rows, ok=lambda text, k: '(1/2)' in text)
        heads = [t.split('\n')[0] for t, _k in sent]
        self.assertTrue(heads[0].startswith('🔽 새 기준이 내린 기사 9건 (1/2)'))
        self.assertEqual(len(sent), 3, '둘째 통 HTML 실패 → 평문 재발송(같은 버튼)도 실패')
        self.assertEqual(sent[1][1]['reply_markup'], sent[2][1]['reply_markup'])
        self.assertNotIn('parse_mode', sent[2][1])
        self.assertEqual([s for s in stamps if s[1] is None], [((r['id'],), None) for r in rows[:8]], '실패한 통은 도장 없음')
        self.assertEqual((stat['sent_lines'], stat['failed_chunks']), (8, 1))

    def test_folded_to_alert_is_stamped_not_sent(self):
        t0 = datetime.now(timezone.utc) - timedelta(hours=2)
        rows = self._rows(1, t0)
        rows[0]['title'] = '정부 통신 요금 인하 방안 발표 반응'
        alert = {'id': 'a1', 'title': '정부 통신 요금 인하 방안 발표', 't': (t0 - timedelta(hours=1)).timestamp()}
        stat, sent, stamps = self._send(rows, alerts=[alert])
        self.assertEqual(sent, [])
        self.assertEqual(stamps, [((rows[0]['id'],), 'a1')])
        self.assertEqual(stat['to_alert'], 1)


# ── 다시 판정(A2) ────────────────────────────────────────────────────────────────────────────────
class TestRejudge(_Reset):
    def test_only_in_mirror(self):
        with mock.patch.object(crawler, 'sb', FakeSB(lambda t, o: AssertionError('조회하면 안 됨'))):
            crawler._URGENCY_GRADER_RUN[0] = 'v1'
            self.assertEqual(crawler.rejudge_mirror_pending(), 0)

    def test_fill_and_label(self):
        crawler._URGENCY_GRADER_RUN[0] = 'mirror'
        rows = [{'id': 'r1', 'title': 'A', 'content': '', 'screen_text': '', 'urgency': '보통', 'urgency_lowered_by': None},
                {'id': 'r2', 'title': 'B', 'content': '', 'screen_text': '', 'urgency': '참고', 'urgency_lowered_by': None},
                {'id': 'r3', 'title': 'C', 'content': '', 'screen_text': '', 'urgency': '보통', 'urgency_lowered_by': None}]
        writes = []

        def h(table, ops):
            if table == 'news_feed' and _op(ops, 'select'):
                return rows
            if table == 'news_feed' and _op(ops, 'update'):
                rid = [o for o in ops if o[0] == 'eq' and o[1] == 'id'][0][2]
                writes.append((rid, _op(ops, 'update')[0][1]))
                return [{'id': rid}]
            raise AssertionError((table, ops))
        rec = {'A': '즉시대응', 'B': '금주검토', 'C': '즉시대응'}
        with mock.patch.object(crawler, 'sb', FakeSB(h)), mock.patch.object(crawler, 'load_urgency_rules', lambda: []), \
                mock.patch.object(crawler, 'mirror_v1_record', lambda t, c, s: {'즉시대응': '긴급', '금주검토': '보통'}[rec[t]]), \
                mock.patch.object(crawler, '_repeat_human_ids', lambda ids, level=None: {'r3'}):
            n = _quiet(crawler.rejudge_mirror_pending)[0]
        self.assertEqual(n, 3)
        self.assertIn(('r1', {'urgency_lowered_by': 'impact'}), writes)
        self.assertNotIn(('r3', {'urgency_lowered_by': 'impact'}), writes, '사람이 이미 매긴 기사엔 표지를 붙이지 않는다')
        self.assertEqual(sorted(w for w in writes if 'urgency_v1_grade' in w[1]),
                         [('r1', {'urgency_v1_grade': '긴급'}), ('r2', {'urgency_v1_grade': '보통'}), ('r3', {'urgency_v1_grade': '긴급'})])

    def test_feedback_lookup_failure_skips_urgent_rows(self):
        crawler._URGENCY_GRADER_RUN[0] = 'mirror'
        rows = [{'id': 'r1', 'title': 'A', 'content': '', 'screen_text': '', 'urgency': '보통', 'urgency_lowered_by': None}]
        writes = []

        def h(table, ops):
            if _op(ops, 'select'):
                return rows
            writes.append(ops)
            return [{'id': 'r1'}]
        with mock.patch.object(crawler, 'sb', FakeSB(h)), mock.patch.object(crawler, 'load_urgency_rules', lambda: []), \
                mock.patch.object(crawler, 'mirror_v1_record', lambda t, c, s: '긴급'), \
                mock.patch.object(crawler, '_repeat_human_ids', lambda ids, level=None: None):
            self.assertEqual(_quiet(crawler.rejudge_mirror_pending)[0], 0)
        self.assertEqual(writes, [], '증거 조회 실패 — 미판정으로 두고 다음 실행에서 다시')


# ── 올림·복원(C) ─────────────────────────────────────────────────────────────────────────────────
class TestRestore(_Reset):
    def test_query_unchanged_when_tail_off(self):
        sb = FakeSB(lambda t, o: [])
        with mock.patch.object(crawler, 'sb', sb), mock.patch.object(crawler, 'PROPAGATE_MODE', 'shadow'), \
                mock.patch.object(crawler, '_repeat_mode', lambda: {'lower': 'off', 'judge': 'off'}):
            crawler._restore_lowered_query('x').execute()
            crawler._MIRROR_TAIL[0] = True
            crawler._restore_lowered_query('x').execute()
        off_ops, on_ops = sb.log[0][1], sb.log[1][1]
        self.assertEqual(off_ops, [('select', crawler._RESTORE_COLS), ('eq', 'urgency_check_capped', True)], '꺼짐 = #268 글자 그대로')
        self.assertEqual(on_ops[0], ('select', crawler._RESTORE_COLS_ON + ',urgency_grader,urgency_v1_grade'))
        self.assertEqual(on_ops[1], ('or_', 'urgency_check_capped.eq.true,urgency_lowered_by.eq.impact'))

    def test_filter_needs_human_evidence(self):
        rows = [{'id': 'a', 'urgency_grader': 'v2', 'urgency_lowered_by': 'impact', 'title': 'A'},
                {'id': 'b', 'urgency_grader': 'v2', 'urgency_lowered_by': 'check', 'title': 'B'},
                {'id': 'c', 'urgency_grader': 'v1', 'urgency_lowered_by': 'check', 'title': 'C'},
                {'id': 'd', 'urgency_grader': 'v1-fallback', 'urgency_lowered_by': 'check', 'title': 'D'}]
        warned = []
        with mock.patch.object(crawler, '_repeat_human_ids', lambda ids, level=None: {'a'}), \
                mock.patch.object(crawler, '_mirror_nofb_warn', lambda rs: warned.extend(r['id'] for r in rs)):
            got = crawler._mirror_restore_filter(rows)
        self.assertEqual([r['id'] for r in got], ['a', 'c', 'd'])
        self.assertEqual(warned, ['b'])
        with mock.patch.object(crawler, '_repeat_human_ids', lambda ids, level=None: None), \
                mock.patch.object(crawler, '_mirror_nofb_warn', side_effect=AssertionError('조회 실패면 경고 안 함')):
            got = crawler._mirror_restore_filter(rows)
        self.assertEqual([r['id'] for r in got], ['c', 'd'], '증거 조회 실패 — 새 기준 행은 이번 실행에서 뺀다')

    def test_marks_and_lines(self):
        r = {'urgency_grader': 'v2', 'urgency_lowered_by': 'impact', 'title': 'T'}
        self.assertEqual(crawler._restore_mark_of(r), '[복원] 새 기준 내림 되돌림')
        self.assertFalse(crawler._restore_mark_of(r).startswith('[리마인드'))
        self.assertEqual(crawler._restore_line(r), '🔼 다시 긴급(새 기준 내림 되돌림) — 구독자에게 보냄: T')
        old = {'urgency_lowered_by': 'check', 'title': 'T'}       # 꼬리 밖 조회(urgency_grader 칸 없음) = 종전 문구
        self.assertEqual(crawler._restore_mark_of(old), crawler._RESTORE_MARK)

    def test_raise_note(self):
        now = datetime.now(timezone.utc)
        items = [{'urgency_grader': 'v2', 'urgency_lowered_by': 'impact', 'published_at': (now - timedelta(hours=13)).isoformat()},
                 {'urgency_grader': 'v2', 'urgency_lowered_by': 'check', 'published_at': (now - timedelta(hours=2)).isoformat()},
                 {'urgency_grader': 'v1', 'urgency_lowered_by': 'check', 'published_at': (now - timedelta(hours=30)).isoformat()}]
        crawler._mirror_raise_notes(items)
        self.assertTrue(items[0]['_note'].startswith('⏱ 발행 '))
        self.assertNotIn('_note', items[1])
        self.assertNotIn('_note', items[2], '#268 복원 행은 종전 그대로')

    def test_format_note_line(self):
        it = {'title': '제목', 'url': 'https://x/1', 'source': '언론', 'tags': [], 'published_at': '2026-12-12T09:00:00+09:00'}
        plain = subscriber_notify.format_news_item(dict(it))
        self.assertEqual(subscriber_notify.format_news_item(dict(it, _note='')), plain, '빈 _note = 종전 바이트')
        got = subscriber_notify.format_news_item(dict(it, _note='⏱ 발행 12-12 09:00'))
        self.assertEqual(got, plain.replace('</i>', '</i>\n   ⏱ 발행 12-12 09:00', 1))

    def test_recent_restore_window_35(self):
        """14-17 H3 — 20분이면 수집이 한 번 빠질 때 올린 기사가 다음 정시 :25까지 밀린다(최근 3일 간격 20분 초과 6회) → 35분."""
        self.assertEqual(crawler.MIRROR_RECENT_RESTORE_MIN, 35)
        got = []

        def h(table, ops):
            got.append(_op(ops, 'gte')[0])
            return [{'id': 'n1'}]
        t0 = datetime.now(timezone.utc)
        with mock.patch.object(crawler, 'sb', FakeSB(h)):
            self.assertTrue(crawler._recent_restore_exists())
        col, since = got[0][1], datetime.fromisoformat(got[0][2])
        self.assertEqual(col, 'urgency_check_restored_at')
        self.assertLess(abs((t0 - since) - timedelta(minutes=35)), timedelta(seconds=5))

    def test_c4_in_main(self):
        src = inspect.getsource(crawler.main)
        self.assertIn('(mirror_tail_on() and _recent_restore_exists())', src, '꼬리일 때만 최근 복원 조회')
        self.assertLess(src.index('_deliver_now(bool(common_queued)'), src.index('send_mirror_list()'), '목록은 알림·배달 뒤')

    def test_restore_query_keeps_origin_guard(self):
        self.assertIn(".is_('origin', 'null')", inspect.getsource(crawler.restore_raised_checks))
        for fn in (crawler._mirror_list_candidates, crawler._recent_restore_exists, crawler.rejudge_mirror_pending,
                   crawler._mirror_daily_text):
            self.assertIn(".is_('origin', 'null')", inspect.getsource(fn), fn.__name__)


# ── 하루 줄(B4) ──────────────────────────────────────────────────────────────────────────────────
class TestDailyNotice(_Reset):
    def test_v1_without_tail_no_query(self):
        with mock.patch.object(crawler, 'sb', FakeSB(lambda t, o: AssertionError('조회하면 안 됨'))):
            self.assertFalse(crawler.urgency_v2_daily_notice('v1'))

    def test_mirror_label_and_extra(self):
        crawler._MIRROR_TAIL[0] = True
        yday = (datetime.now(crawler.KST) - timedelta(days=1)).strftime('%Y-%m-%d')
        stats = {yday: {'target': 10, 'mode': 'mirror', 'v2_urgent': 2, 'prod_urgent': 2, 'runs': 3}}
        sent = []

        def h(table, ops):
            key = [o for o in ops if o[0] == 'eq'][0][2] if _op(ops, 'eq') else None
            if _op(ops, 'upsert'):
                return []
            if key == crawler.URGENCY_V2_STATS_KEY:
                return [{'value': json.dumps(stats)}]
            return []
        now6 = datetime.now(crawler.KST).replace(hour=7)
        with mock.patch.object(crawler, 'sb', FakeSB(h)), mock.patch.object(crawler, 'TELEGRAM_CHAT_ID', '1'), \
                mock.patch.object(crawler, '_mirror_daily_text', lambda n: '🪞 거울 — 집계'), \
                mock.patch.object(crawler, 'datetime', wraps=datetime) as dt, \
                mock.patch.object(crawler.notify, 'send_telegram', lambda text, **k: sent.append(text) or True):
            dt.now.side_effect = lambda tz=None: now6 if tz is crawler.KST else datetime.now(tz)
            _quiet(crawler.urgency_v2_daily_notice, 'mirror')
        self.assertEqual(len(sent), 1)
        self.assertIn('v2 판정기 거울(운영 = 새 기준, 옛 기준은 기록)', sent[0])
        self.assertTrue(sent[0].endswith('🪞 거울 — 집계'))


if __name__ == '__main__':
    unittest.main()
