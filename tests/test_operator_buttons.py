# -*- coding: utf-8 -*-
"""운영자 긴급 알림의 내림 버튼 「⬇ N」(#346, 2026-12-12 — 설계 local_docs/긴급도_임팩트기준_261210/초안 14-10·14-11·14-12) — 네트워크 없이.

  · 스위치 app_config.operator_buttons가 끔(행 없음·읽기 실패·안 읽음 포함)이면 운영자 긴급 알림과 「🔼 다시 긴급」 복원 줄의
    글자·호출이 종전과 **바이트 같다**(아래 골든 글자는 #346 전 send_telegram이 만들던 그대로).
  · 켬: 같은 줄 꼴에 기사마다 「⬇ N」, 8건·3,500자마다 한 통, 기사 id 없는 줄은 버튼 없음, HTML → 평문(같은 버튼) → 버튼 없이.
  · 등급을 바꾸는 서버 쪽 길은 operator-webhook의 텔레그램 입구 → DB 함수 operator_set_urgency 하나뿐이다(저장소 훑기).
"""
import contextlib
import inspect
import io
import json
import os
import re
import sys
import unittest
from datetime import datetime, timezone
from unittest import mock

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)
os.environ.setdefault('SUPABASE_URL', 'http://localhost')
os.environ.setdefault('SUPABASE_SERVICE_KEY', 'test-service-key')

import crawler                      # noqa: E402

U1 = '0f8fad5b-d9cb-469f-a165-70867728950e'
U2 = '7c9e6679-7425-40de-944b-e07fc1f90ae7'


class _FixedDT(datetime):
    @classmethod
    def now(cls, tz=None):
        base = datetime(2026, 12, 12, 0, 5, tzinfo=timezone.utc)      # = 2026.12.12 09:05 KST
        return base.astimezone(tz) if tz else base.replace(tzinfo=None)


def _quiet(fn, *a, **k):
    with contextlib.redirect_stdout(io.StringIO()):
        return fn(*a, **k)


def _items():
    return [
        {'id': U1, 'title': 'A & <B>', 'source': '甲일보', 'url': 'https://x/1?a=1&b="2"', 'tags': ['zz'],
         '_related': 2, '_remind': '2일째'},
        {'title': 'C', 'source': '乙', 'url': '', 'tags': None},
    ]


# #346 전 send_telegram이 만들던 글자(그대로 — 끔 갈래가 이 바이트를 지킨다)
GOLDEN_HTML = (
    '🚨 <b>[전파정책 AI] 긴급 기사 2건</b> — 2026.12.12 09:05 KST\n'
    '\n'
    '<b>1. 🔁[2일째] A &amp; &lt;B&gt;</b> (관련 보도 2건)\n'
    '   출처: 甲일보\n'
    '   🏷 zz\n'
    '   🔗 <a href="https://x/1?a=1&amp;b=&quot;2&quot;">기사 보기</a>\n'
    '\n'
    '<b>2. C</b>\n'
    '   출처: 乙\n'
    '   🏷 미판정\n'
    '\n'
    '📊 <a href="https://radio-policy.github.io/?p=news">대시보드</a>'
)
GOLDEN_PLAIN = (
    '🚨 [전파정책 AI] 긴급 기사 2건 — 2026.12.12 09:05 KST\n'
    '\n'
    '1. 🔁[2일째] A & <B> (관련 보도 2건)\n'
    '   출처: 甲일보\n'
    '   🏷 zz\n'
    '   🔗 https://x/1?a=1&b="2"\n'
    '\n'
    '2. C\n'
    '   출처: 乙\n'
    '   🏷 미판정\n'
    '   🔗 \n'
    '\n'
    '📊 대시보드: https://radio-policy.github.io/?p=news'
)
KW_HTML = {'chat_id': 'op', 'parse_mode': 'HTML', 'disable_web_page_preview': True}
KW_PLAIN = {'chat_id': 'op', 'disable_web_page_preview': True}


class _Send:
    """notify.send_telegram 자리 — 호출(글, kwargs)을 적고 정해 둔 성공 여부를 차례로 돌려준다."""

    def __init__(self, results=None):
        self.calls, self.results = [], list(results or [])

    def __call__(self, text, **kw):
        self.calls.append((text, kw))
        return self.results.pop(0) if self.results else True


class _Base(unittest.TestCase):
    def _send(self, items, mode, results=None, inserted=None):
        s = _Send(results)
        with mock.patch.object(crawler, 'datetime', _FixedDT), \
                mock.patch.object(crawler, 'TELEGRAM_BOT_TOKEN', 't'), \
                mock.patch.object(crawler, 'TELEGRAM_CHAT_ID', 'op'), \
                mock.patch.object(crawler, '_OPERATOR_BUTTONS', [mode]), \
                mock.patch.object(crawler, '_INSERTED_IDS', dict(inserted or {})), \
                mock.patch.object(crawler.notify, 'send_telegram', s):
            _quiet(crawler.send_telegram, items)
        return s.calls


class TestOffIsByteIdentical(_Base):
    def test_unloaded_switch_is_off(self):
        calls = self._send(_items(), None)
        self.assertEqual(calls, [(GOLDEN_HTML, KW_HTML)])

    def test_explicit_off(self):
        self.assertEqual(self._send(_items(), {'down': 'off'}), [(GOLDEN_HTML, KW_HTML)])

    def test_off_html_fail_then_plain(self):
        calls = self._send(_items(), None, results=[False, True])
        self.assertEqual(calls, [(GOLDEN_HTML, KW_HTML), (GOLDEN_PLAIN, KW_PLAIN)])

    def test_off_ignores_inserted_ids(self):
        calls = self._send(_items(), {'down': 'off'}, inserted={'': U2})
        self.assertEqual(calls, [(GOLDEN_HTML, KW_HTML)])

    def test_off_many_items_one_message(self):
        items = [{'title': f't{i}', 'source': 's', 'url': f'https://x/{i}', 'tags': None, 'id': U1} for i in range(12)]
        calls = self._send(items, None)
        self.assertEqual(len(calls), 1, '끔이면 통을 나누지 않는다(종전 그대로 notify가 3,800자에서만 쪼갠다)')
        self.assertNotIn('reply_markup', calls[0][1])
        self.assertNotIn('⬇', calls[0][0])

    def test_restore_notice_off(self):
        items = [{'id': U1, 'title': 'x'}, {'id': U2, 'title': 'y', 'urgency_lowered_by': 'repeat'}]
        s = _Send()
        with mock.patch.object(crawler, 'TELEGRAM_CHAT_ID', 'op'), mock.patch.object(crawler, '_OPERATOR_BUTTONS', [None]), \
                mock.patch.object(crawler.notify, 'send_telegram', s):
            crawler._send_restore_notice(items, '')
            crawler._send_restore_notice(items, 'oops')
        want = '\n'.join(crawler._restore_line(i) for i in items)
        self.assertEqual(s.calls, [(want, KW_PLAIN), (want + '\n(팀·실 단위 일부 실패: oops)', KW_PLAIN)])
        self.assertEqual(want.split('\n')[0], '🔼 다시 긴급 — 구독자에게 보냄: x')


class TestOn(_Base):
    ON = {'down': 'on'}

    def test_same_text_plus_buttons(self):
        calls = self._send(_items(), self.ON)
        self.assertEqual(len(calls), 1)
        text, kw = calls[0]
        self.assertEqual(text, GOLDEN_HTML, '8건 이하면 글자는 끔과 같다 — 버튼만 붙는다')
        self.assertEqual(kw, dict(KW_HTML, reply_markup={'inline_keyboard': [[
            {'text': '⬇ 1', 'callback_data': f'urg|down|{U1}'}]]}), '기사 id가 없는 2번은 버튼 없음')

    def test_inserted_id_and_bad_id(self):
        items = [{'title': 'a', 'source': 's', 'url': 'https://x/a', 'tags': None},
                 {'id': 'not-a-uuid', 'title': 'b', 'source': 's', 'url': 'https://x/b', 'tags': None},
                 {'id': 123, 'title': 'c', 'source': 's', 'url': 'https://x/c', 'tags': None}]
        calls = self._send(items, self.ON, inserted={'https://x/a': U1.upper(), 'https://x/b': U2})
        btns = [b for row in calls[0][1]['reply_markup']['inline_keyboard'] for b in row]
        self.assertEqual(btns, [{'text': '⬇ 1', 'callback_data': f'urg|down|{U1}'},
                                {'text': '⬇ 2', 'callback_data': f'urg|down|{U2}'}])

    def test_no_ids_no_markup(self):
        items = [{'title': 'a', 'source': 's', 'url': 'https://x/a', 'tags': None}]
        calls = self._send(items, self.ON)
        self.assertNotIn('reply_markup', calls[0][1])

    def test_nine_items_two_messages(self):
        items = [{'id': U1 if i % 2 else U2, 'title': f'제목{i + 1}', 'source': 's', 'url': f'https://x/{i}', 'tags': None}
                 for i in range(9)]
        calls = self._send(items, self.ON)
        self.assertEqual(len(calls), 2)
        (t1, k1), (t2, k2) = calls
        self.assertTrue(t1.startswith('🚨 <b>[전파정책 AI] 긴급 기사 9건 (1/2)</b> — 2026.12.12 09:05 KST\n'))
        self.assertTrue(t2.startswith('🚨 <b>[전파정책 AI] 긴급 기사 9건 (2/2)</b> — 2026.12.12 09:05 KST\n'))
        self.assertIn('<b>8. 제목8</b>', t1)
        self.assertNotIn('<b>9. ', t1)
        self.assertIn('<b>9. 제목9</b>', t2)
        for t in (t1, t2):
            self.assertTrue(t.endswith('📊 <a href="https://radio-policy.github.io/?p=news">대시보드</a>'))
        b1 = [b['text'] for row in k1['reply_markup']['inline_keyboard'] for b in row]
        b2 = [b['text'] for row in k2['reply_markup']['inline_keyboard'] for b in row]
        self.assertEqual(b1, [f'⬇ {n}' for n in range(1, 9)])
        self.assertEqual(b2, ['⬇ 9'])
        self.assertEqual([len(r) for r in k1['reply_markup']['inline_keyboard']], [4, 4])

    def test_char_limit_splits_before_eight(self):
        items = [{'id': U1, 'title': '가' * 900, 'source': 's', 'url': 'https://x/' + 'p' * 200, 'tags': None}
                 for _ in range(5)]
        calls = self._send(items, self.ON)
        self.assertGreater(len(calls), 1)
        self.assertEqual(sum(t.count('<b>') - 1 for t, _ in calls), 5, '기사 다섯이 빠짐없이 한 번씩')
        for t, kw in calls:
            self.assertLessEqual(len(t), crawler.OPERATOR_BUTTONS_MAX_CHARS)
            self.assertLess(len(t), __import__('notify').SPLIT_LIMIT, 'notify가 통을 쪼개면 버튼이 마지막 조각에만 붙는다')
        nums = [b['text'] for _, kw in calls for row in kw['reply_markup']['inline_keyboard'] for b in row]
        self.assertEqual(nums, [f'⬇ {n}' for n in range(1, 6)], '번호는 메시지 전체 번호')

    def test_fallback_chain(self):
        calls = self._send(_items(), self.ON, results=[False, False, True])
        mk = {'inline_keyboard': [[{'text': '⬇ 1', 'callback_data': f'urg|down|{U1}'}]]}
        self.assertEqual(calls, [(GOLDEN_HTML, dict(KW_HTML, reply_markup=mk)),
                                 (GOLDEN_PLAIN, dict(KW_PLAIN, reply_markup=mk)),
                                 (GOLDEN_PLAIN, KW_PLAIN)])

    def test_plain_with_buttons_ok_stops(self):
        calls = self._send(_items(), self.ON, results=[False, True])
        self.assertEqual(len(calls), 2)
        self.assertIn('reply_markup', calls[1][1])

    def test_restore_notice_on(self):
        items = [{'id': U1 if k % 2 else U2, 'title': f'r{k + 1}'} for k in range(20)] + [{'title': 'noid'}]
        s = _Send()
        with mock.patch.object(crawler, 'TELEGRAM_CHAT_ID', 'op'), mock.patch.object(crawler, '_OPERATOR_BUTTONS', [self.ON]), \
                mock.patch.object(crawler.notify, 'send_telegram', s):
            crawler._send_restore_notice(items, 'oops')
        self.assertEqual(len(s.calls), 3)
        self.assertEqual(s.calls[0][0].split('\n')[0], '1. 🔼 다시 긴급 — 구독자에게 보냄: r1')
        self.assertEqual(s.calls[2][0].split('\n')[-2], '21. 🔼 다시 긴급 — 구독자에게 보냄: noid')
        self.assertTrue(s.calls[2][0].endswith('\n(팀·실 단위 일부 실패: oops)'))
        self.assertNotIn('일부 실패', s.calls[0][0])
        last = [b['text'] for row in s.calls[2][1]['reply_markup']['inline_keyboard'] for b in row]
        self.assertEqual(last, [f'⬇ {n}' for n in range(17, 21)], 'id 없는 21번은 버튼 없음')

    def test_restore_notice_on_retry_without_buttons(self):
        s = _Send([False, True])
        with mock.patch.object(crawler, 'TELEGRAM_CHAT_ID', 'op'), mock.patch.object(crawler, '_OPERATOR_BUTTONS', [self.ON]), \
                mock.patch.object(crawler.notify, 'send_telegram', s):
            crawler._send_restore_notice([{'id': U1, 'title': 'x'}], '')
        self.assertEqual(len(s.calls), 2)
        self.assertIn('reply_markup', s.calls[0][1])
        self.assertEqual(s.calls[1], ('1. 🔼 다시 긴급 — 구독자에게 보냄: x', KW_PLAIN))


class TestSwitch(unittest.TestCase):
    def test_parse(self):
        P = crawler.parse_operator_buttons
        self.assertEqual(P('{"down": "on"}'), {'down': 'on'})
        self.assertEqual(P({'down': 'on'}), {'down': 'on'})
        for v in ('{"down": "ON"}', '{"down": true}', '{"down": "off"}', '{}', '[]', 'junk', '', None, 1, '{"up": "on"}'):
            self.assertEqual(P(v), {'down': 'off'}, v)

    def _load(self, rows=None, exc=None):
        class Q:
            def __getattr__(self, n):
                return lambda *a, **k: self

            def execute(self):
                if exc:
                    raise exc
                return type('R', (), {'data': rows})()

        class SB:
            def table(self, name):
                assert name == 'app_config'
                return Q()
        box = [None]
        with mock.patch.object(crawler, 'sb', SB()), mock.patch.object(crawler, '_OPERATOR_BUTTONS', box):
            got = _quiet(crawler.load_operator_buttons)
            return got, crawler.down_buttons_on()

    def test_load(self):
        self.assertEqual(self._load([{'value': '{"down": "on"}'}]), ({'down': 'on'}, True))
        self.assertEqual(self._load([]), ({'down': 'off'}, False))
        self.assertEqual(self._load([{'value': 'x'}]), ({'down': 'off'}, False))
        self.assertEqual(self._load(exc=RuntimeError('down')), ({'down': 'off'}, False))

    def test_main_reads_switch_before_alert(self):
        src = inspect.getsource(crawler.main)
        self.assertLess(src.index('load_operator_buttons()'), src.index('send_telegram(urgent_items)'))
        self.assertIn('_OPERATOR_BUTTONS[0] = None', src)

    def test_restore_uses_helper(self):
        src = inspect.getsource(crawler.restore_raised_checks)
        self.assertIn('_send_restore_notice(items, unit_err)', src)
        self.assertNotIn('reply_markup', src)

    def test_no_buttons_on_other_notices(self):
        for fn in (crawler.send_check_capped_notice,):
            self.assertNotIn('urg|', inspect.getsource(fn))

    def test_callback_data_length(self):
        for verb in ('down', 'down!', 'up', 'up!', 'x'):
            self.assertLessEqual(len(f'urg|{verb}|{U1}'.encode('utf-8')), 64)
        mk = crawler._down_markup([(99, U1)])
        self.assertLessEqual(len(mk['inline_keyboard'][0][0]['callback_data'].encode('utf-8')), 64)


_SKIP = {'.git', 'tests', 'archive', 'local_docs', 'docs', 'node_modules', 'regulatory-kb'}


def _code_files():
    for dp, dns, fns in os.walk(ROOT):
        dns[:] = [d for d in dns if d not in _SKIP and not d.startswith('.')]
        for fn in fns:
            if fn.endswith(('.py', '.ts', '.js')):
                p = os.path.join(dp, fn)
                try:
                    with open(p, encoding='utf-8') as f:
                        yield os.path.relpath(p, ROOT).replace('\\', '/'), f.read()
                except (UnicodeDecodeError, OSError):
                    continue


def _chain(src: str, start: int) -> str:
    """table(…)/from(…) 뒤의 메서드 사슬 — 같은 줄과, 「.」으로 시작하는 이어진 줄까지."""
    lines = src[start:].split('\n')
    out = [lines[0]]
    for ln in lines[1:]:
        if not ln.lstrip().startswith('.'):
            break
        out.append(ln)
    return '\n'.join(out)


class TestOneEntrance(unittest.TestCase):
    """importance_feedback에 쓰는 길 = 대시보드(app.js, 사람 로그인) + 운영자 봇 버튼 → DB 함수 operator_set_urgency뿐."""

    def test_no_direct_feedback_writes_outside_dashboard(self):
        for rel, src in _code_files():
            if rel == 'app.js':
                continue
            for m in re.finditer(r"""(?:table|from)\(\s*['"]importance_feedback['"]\s*\)""", src):
                stmt = _chain(src, m.end())
                with self.subTest(rel):
                    self.assertNotRegex(stmt, r'\.(insert|upsert|update|delete)\(', stmt[:80])
            with self.subTest(rel + ' rest'):
                self.assertNotIn('/rest/v1/importance_feedback', src)

    def test_db_function_called_only_by_webhook_module(self):
        got = sorted(rel for rel, src in _code_files() if re.search(r"""['"]operator_set_urgency['"]""", src))
        self.assertEqual(got, ['supabase/functions/operator-webhook/urgency_buttons.ts'])
        with open(os.path.join(ROOT, 'supabase', 'functions', 'operator-webhook', 'urgency_buttons.ts'), encoding='utf-8') as f:
            self.assertEqual(f.read().count("deps.rpc('operator_set_urgency'"), 1)

    def test_webhook_telegram_entrance_only(self):
        with open(os.path.join(ROOT, 'supabase', 'functions', 'operator-webhook', 'index.ts'), encoding='utf-8') as f:
            src = f.read()
        tg = src.index('if (tgSecret) {')
        dash = src.index('// ── 입구 ②')
        call = src.index('await handleUrgencyCallback(')
        self.assertEqual(src.count('handleUrgencyCallback('), 1)
        self.assertTrue(tg < call < dash, '등급 버튼은 텔레그램 입구 ① 안에서만')
        self.assertLess(src.index("if (chatId !== env('OPERATOR_CHAT_ID'))"), call, '방 확인 뒤')
        self.assertLess(src.index("String(cb.from?.id ?? '') !== env('OPERATOR_CHAT_ID')"), call, '누른 사람 확인 뒤')
        for lst in re.findall(r"\[('approve'[^\]]*)\]", src[dash:]):
            self.assertNotIn('urg', lst)
        # 이슈맵 버튼(iss|…)은 그대로
        self.assertIn(r"String(cb.data || '').match(/^iss\|(approve|reject|resolve|keep)\|(\d+)$/)", src)
        self.assertIn("if (dupErr && !isUrgencyData(update.callback_query?.data)) return json(200, { ok: true, dup: true }, cors);",
                      src)


if __name__ == '__main__':
    unittest.main()
