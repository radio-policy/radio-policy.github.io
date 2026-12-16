# -*- coding: utf-8 -*-
"""회의록 서버 접속 — 직접, 막히면 예비 프록시 + 전부 실패 알림 (#349) 시험. 네트워크·DB 없음."""
import io
import os
import re
import sys
import unittest
from contextlib import redirect_stdout
from unittest import mock

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

import requests  # noqa: E402

import assembly_minutes as am  # noqa: E402

URL = am.VIEWER_URL % '57864'
PROXY = 'http://proxy.example:9090'


class FakeResp:
    def __init__(self, status=200):
        self.status_code = status


class RouteCase(unittest.TestCase):
    """plan = {'direct': 결과, 'proxy': 결과} — 결과가 예외면 던지고 아니면 그 상태 코드로 응답."""

    def setUp(self):
        self.calls = []
        self.plan = {'direct': 200, 'proxy': 200}
        am._record_state.update(proxy_first=False, ok=0, fail=0, proxy_ok=0)
        self.addCleanup(lambda: am._record_state.update(proxy_first=False, ok=0, fail=0, proxy_ok=0))

        def fake(url, **kw):
            route = 'proxy' if kw.get('proxies') else 'direct'
            self.calls.append((route, url, kw))
            out = self.plan[route]
            if isinstance(out, Exception):
                raise out
            return FakeResp(out)
        self.fake = fake
        p = mock.patch.object(am.requests, 'get', side_effect=fake)
        p.start()
        self.addCleanup(p.stop)

    def go(self, proxy=PROXY, url=URL, **kw):
        env = {am.RECORD_PROXY_ENV: proxy} if proxy is not None else {}
        with mock.patch.dict(os.environ, env):
            if proxy is None:
                os.environ.pop(am.RECORD_PROXY_ENV, None)
            with redirect_stdout(io.StringIO()):
                return am._record_request('get', url, headers=am.HEADERS, **kw)

    def routes(self):
        return [c[0] for c in self.calls]

    def test_no_proxy_is_exactly_the_old_call(self):
        self.go(proxy=None, timeout=60)
        self.assertEqual(self.calls, [('direct', URL, {'headers': am.HEADERS, 'timeout': 60})])

    def test_no_proxy_keeps_raising(self):
        self.plan['direct'] = requests.exceptions.ConnectTimeout('막힘')
        with self.assertRaises(requests.exceptions.ConnectTimeout):
            self.go(proxy=None)
        self.assertEqual(self.routes(), ['direct'])
        self.assertEqual((am._record_state['ok'], am._record_state['fail']), (0, 1))

    def test_direct_works_never_touches_proxy(self):
        self.go(timeout=120)
        self.assertEqual(self.routes(), ['direct'])
        self.assertEqual(self.calls[0][2]['timeout'], (am.RECORD_CONNECT_TIMEOUT, 120))
        self.assertEqual(am._record_state['proxy_ok'], 0)

    def test_blocked_direct_goes_to_proxy_and_stays_there(self):
        self.plan['direct'] = requests.exceptions.ConnectTimeout('막힘')
        self.assertEqual(self.go().status_code, 200)
        self.go()
        self.assertEqual(self.routes(), ['direct', 'proxy', 'proxy'])
        self.assertEqual(self.calls[1][2]['proxies'], {'http': PROXY, 'https': PROXY})
        self.assertEqual(am._record_state, {'proxy_first': True, 'ok': 2, 'fail': 0, 'proxy_ok': 2})

    def test_proxy_dies_later_falls_back_to_direct(self):
        am._record_state['proxy_first'] = True
        self.plan['proxy'] = requests.exceptions.ProxyError('꺼짐')
        self.assertEqual(self.go().status_code, 200)
        self.assertEqual(self.routes(), ['proxy', 'direct'])
        self.assertFalse(am._record_state['proxy_first'])

    def test_both_fail_raises_the_direct_error(self):
        self.plan = {'direct': requests.exceptions.ConnectTimeout('직접'),
                     'proxy': requests.exceptions.ProxyError('프록시')}
        with self.assertRaises(requests.exceptions.ConnectTimeout):
            self.go()
        self.assertEqual((am._record_state['ok'], am._record_state['fail']), (0, 1))

    def test_ssl_error_and_slow_answer_do_not_detour(self):
        for exc in (requests.exceptions.SSLError('인증서'), requests.exceptions.ReadTimeout('느림')):
            self.calls.clear()
            self.plan['direct'] = exc
            with self.assertRaises(type(exc)):
                self.go()
            self.assertEqual(self.routes(), ['direct'])

    def test_other_hosts_never_use_the_proxy(self):
        self.plan['direct'] = requests.exceptions.ConnectTimeout('막힘')
        for url in ('https://open.assembly.go.kr/portal/openapi/x', 'https://record.assembly.go.kr.evil.example/x'):
            self.calls.clear()
            with self.assertRaises(requests.exceptions.ConnectTimeout):
                self.go(url=url)
            self.assertEqual(self.routes(), ['direct'])
        self.assertEqual(am._record_state['fail'], 0)

    def test_session_calls_go_through_the_session(self):
        sess = mock.Mock()
        sess.post.return_value = FakeResp(200)
        am._record_request('post', am.AUDIT_SEARCH_API, sess=sess, data={'a': 1}, timeout=60)
        sess.post.assert_called_once()
        self.assertEqual(self.calls, [])

    def test_http_error_is_not_counted_as_reached(self):
        self.plan['direct'] = 503
        self.go()
        self.assertEqual((am._record_state['ok'], am._record_state['fail']), (0, 1))


class BlockedReason(unittest.TestCase):
    def test_unreachable_server(self):
        self.assertIn('접속하지 못했습니다', am.minutes_blocked_reason([{'tried': 0, 'fail': 0}], {'ok': 0, 'fail': 2}))

    def test_reached_but_every_meeting_failed(self):
        self.assertIn('11건', am.minutes_blocked_reason([{'tried': 11, 'fail': 11}], {'ok': 5, 'fail': 0}))

    def test_quiet_cases(self):
        ok = {'ok': 9, 'fail': 1}
        for runs in ([{'tried': 11, 'fail': 10}], [{'tried': 2, 'fail': 2}], [{'tried': 0, 'fail': 0}], []):
            self.assertEqual(am.minutes_blocked_reason(runs, ok), '')
        self.assertEqual(am.minutes_blocked_reason([], {'ok': 0, 'fail': 0}), '')      # 한 번도 안 부른 실행

    def test_two_years_are_summed(self):
        runs = [{'tried': 2, 'fail': 2}, {'tried': 5, 'fail': 1}]
        self.assertEqual(am.minutes_blocked_reason(runs, {'ok': 3, 'fail': 0}), '')


class Structure(unittest.TestCase):
    SRC = open(os.path.join(os.path.dirname(os.path.abspath(am.__file__)), 'assembly_minutes.py'),
               encoding='utf-8').read()

    def test_only_open_api_calls_requests_directly(self):
        # 회의록 서버로 가는 새 요청을 requests 로 바로 부르면 원격접속 중에 조용히 빠진다
        self.assertEqual(re.findall(r'\b(?:requests|sess)\.(?:get|post)\([^\n]*', self.SRC),
                         ['requests.get(url, params=params, timeout=20)'])

    def test_no_proxy_address_in_code(self):
        self.assertIsNone(re.search(r'https?://\d{1,3}(?:\.\d{1,3}){3}', self.SRC))


if __name__ == '__main__':
    unittest.main()
