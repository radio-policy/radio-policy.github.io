# -*- coding: utf-8 -*-
"""
팀 전용 수집·팀만 받기(own 모드)·매체 조건(#342, 2026-12-07 — 설계 local_docs/마케팅전략팀_설계_261207.md, ⚠️ Fable 재검토 대상).
표준 unittest, 네트워크 0.

  - 매처 함수 4개(urgency_rules.py ≡ _shared/urgency_rules.js — JS판은 node tests/urgency_rules.test.js가 같은 파일을 돈다):
    team_view_level_mode · alert_team_level_mode · press_oid · source_allowed.
    mode가 'own'이 아니면(없음·None·follow·모르는 값) 기존 effective_team_urgency·alert_team_level과 같은 값(V1의 매처 몫).
  - 소비처 허용 목록(설계 §3-2): news_feed를 service_role로 읽는 파일은 origin 'team' 행을 거르는지(ⓑ) 또는 거르지 않아도
    되는 까닭이 적힌 목록(ⓐ·ⓒ)에 있어야 한다 — 새 소비처가 생기면 이 테스트가 깨진다.
"""
import json
import os
import re
import sys
import unittest
from datetime import datetime, timedelta, timezone
from unittest import mock

_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if _ROOT not in sys.path:
    sys.path.insert(0, _ROOT)

import urgency_rules  # noqa: E402
_TESTS = os.path.dirname(os.path.abspath(__file__))
if _TESTS not in sys.path:
    sys.path.insert(0, _TESTS)
import test_audience_alerts as ta  # noqa: E402  (가짜 DB·기사·구독자 도우미 — 모듈만 가져온다, Test* 클래스는 이 파일에서 안 돈다)
crawler = ta.crawler


def _load():
    with open(os.path.join(_ROOT, 'tests', 'fixtures', 'urgency_team_cases.json'), encoding='utf-8') as f:
        return json.load(f)


class TestModeMatchers(unittest.TestCase):
    def setUp(self):
        self.t = _load()
        self.by_id = {r['id']: r for r in self.t['rules']}

    def test_mode_cases(self):
        for c in self.t['mode_cases']:
            with self.subTest(c['name']):
                self.assertEqual(urgency_rules.team_view_level_mode(c['common'], c['row'], self.by_id, c['mode']),
                                 c['expect_view'])
                self.assertEqual(urgency_rules.alert_team_level_mode(c['common'], c['row'], self.by_id, c['mode']),
                                 c['expect_alert'])

    def test_non_own_equals_existing(self):
        """own이 아니면 기존 함수와 같은 값 — 기존 케이스 전부(설정 행이 없는 팀은 결과가 바이트 단위로 같다, V1)."""
        for md in (None, 'follow', 'OWN', '', 'own '):
            for c in self.t['effective_cases']:
                with self.subTest(md=md, name=c['name']):
                    self.assertEqual(urgency_rules.team_view_level_mode(c['common'], c['row'], self.by_id, md),
                                     c['expect']['level'])
            for c in self.t['alert_cases']:
                with self.subTest(md=md, name=c['name']):
                    self.assertEqual(urgency_rules.alert_team_level_mode(c['common'], c['row'], self.by_id, md),
                                     c['expect'])

    def test_own_never_above_team_row(self):
        """own 모드는 팀 행이 있을 때 기존 값과 같고, 없을 때만 '참고' — 올리는 일은 없다."""
        rank = {'참고': 0, '보통': 1, '긴급': 2}
        for c in self.t['effective_cases']:
            with self.subTest(c['name']):
                got = urgency_rules.team_view_level_mode(c['common'], c['row'], self.by_id, 'own')
                self.assertLessEqual(rank[got], rank[c['expect']['level']])

    def test_press_oid(self):
        for c in self.t['press_oid_cases']:
            with self.subTest(c['url']):
                self.assertEqual(urgency_rules.press_oid(c['url']), c['expect'])

    def test_source_allowed(self):
        for c in self.t['source_allowed_cases']:
            with self.subTest(url=c['url'], oids=c['oids']):
                self.assertEqual(urgency_rules.source_allowed(c['url'], c['oids']), c['expect'])

    def test_js_has_same_names(self):
        with open(os.path.join(_ROOT, 'supabase', 'functions', '_shared', 'urgency_rules.js'), encoding='utf-8') as f:
            js = f.read()
        for name in ('teamViewLevelMode', 'alertTeamLevelMode', 'pressOid', 'sourceAllowed'):
            with self.subTest(name):
                self.assertRegex(js, r'function ' + name + r'\(')
                self.assertRegex(js, r'\b' + name + r'\s*:\s*' + name + r'\b')


# ══════════════════════════════════════════════════════════════════════════════════════════════
#  크롤러 쪽(설계 §4-2) — 네트워크 0(가짜 DB = test_audience_alerts.FakeDb)
# ══════════════════════════════════════════════════════════════════════════════════════════════
KST = ta.KST
OID_OK, OID_NO = '023', '005'
SET20 = {'id': 'm20_gate', 'team_id': 20, 'position': 10, 'mode': 'set', 'level': '긴급', 'any_words': ['관문낱말'],
         'and_any': [], 'none_words': [], 'enabled': True, 'sentence': '시험 문장 조건', 'sentence_rev': 1}
WORD20 = {'id': 'm20_word', 'team_id': 20, 'position': 5, 'mode': 'set', 'level': '보통', 'any_words': ['관문낱말', '요금'],
          'and_any': [], 'none_words': [], 'enabled': True}
TEAMS20 = [{'id': 20, 'division': 'MNO사업부', 'name': '마케팅전략팀', 'sort_order': 1},
           {'id': 2, 'division': 'X실', 'name': '팀2', 'sort_order': 2}]


def _setting20(**kw):
    s = {'team_id': 20, 'mode': 'own', 'source_oids': [OID_OK, '366'], 'search_terms': ['검색어가', '검색어나'],
         'gate_rule_ids': ['m20_gate'], 'ops_echo_until': (datetime.now(timezone.utc) + timedelta(days=7)).isoformat()}
    s.update(kw)
    return s


def _nurl(oid, n):
    return f'https://n.news.naver.com/mnews/article/{oid}/{n:010d}'


def _nid(url):
    return 'id-' + url.rsplit('/', 1)[-1]


class TestUnitLevelX(unittest.TestCase):
    """V1 ⓐ — 설정 행이 없으면 _unit_level_x = _unit_level(모든 단위·등급·행·url·alert 조합)."""
    RULES = dict(ta.RULES, m20_gate=SET20)

    def setUp(self):
        p = mock.patch.dict(crawler._TEAM_NEWS, {'settings': {}, 'names': {}}, clear=True)
        p.start()
        self.addCleanup(p.stop)

    def _combos(self):
        units = [{'kind': 't', 'team_ids': [2]}, {'kind': 't', 'team_ids': [20]}, {'kind': 'c', 'team_ids': []},
                 {'kind': 'd', 'team_ids': [2, 3, 20]}]
        rows_list = [None, {}, {2: {'team_id': 2, 'urgency': '긴급', 'source': 'rule', 'rule_id': 't2_up'}},
                     {20: {'team_id': 20, 'urgency': '긴급', 'source': 'rule', 'rule_id': 'm20_gate'},
                      3: {'team_id': 3, 'urgency': '참고', 'source': 'human', 'rule_id': None}},
                     {20: {'team_id': 20, 'urgency': '보통', 'source': 'human', 'rule_id': None}},
                     {20: {'team_id': 20, 'urgency': '긴급', 'source': 'rule', 'rule_id': '꺼진규칙'}}]
        for u in units:
            for common in ('긴급', '보통', '참고'):
                for rows in rows_list:
                    for url in (_nurl(OID_OK, 1), _nurl(OID_NO, 2), 'https://example.com/a', None):
                        for alert in (True, False):
                            yield u, common, rows, url, alert

    def test_no_settings_equals_unit_level(self):
        n = 0
        for u, common, rows, url, alert in self._combos():
            n += 1
            self.assertEqual(crawler._unit_level_x(u, common, rows, self.RULES, url, alert=alert),
                             crawler._unit_level(u, common, rows, self.RULES, alert=alert))
        self.assertGreater(n, 500)

    def test_settings_change_only_that_team_unit(self):
        crawler._TEAM_NEWS['settings'] = {20: {'mode': 'own', 'source_oids': [OID_OK], 'search_terms': [],
                                               'gate_rule_ids': ['m20_gate'], 'ops_echo_until': None}}
        for u, common, rows, url, alert in self._combos():
            got = crawler._unit_level_x(u, common, rows, self.RULES, url, alert=alert)
            old = crawler._unit_level(u, common, rows, self.RULES, alert=alert)
            if u['kind'] == 't' and u['team_ids'] == [20]:
                own_src = urgency_rules.effective_team_urgency(common, (rows or {}).get(20), self.RULES)['source']
                if not urgency_rules.source_allowed(url, [OID_OK]):
                    self.assertEqual(got, ('참고', [20]), '17곳 밖 → 참고')
                elif own_src == 'common':
                    self.assertEqual(got, ('참고', [20]), 'own — 그 팀 자신의 것이 없으면 참고(꺼진 규칙 행 포함)')
                else:
                    self.assertEqual(got, old)
            else:
                self.assertEqual(got, old, '다른 팀·실장·공통 단위는 그대로(실장 함수는 안 바꿈 — 설계 §4-1)')

    def test_settings_load_once_and_failure_is_empty(self):
        crawler._TEAM_NEWS['settings'] = None
        db = ta.FakeDb({'team_news_settings': [_setting20(mode='weird', source_oids=[], search_terms=[' a ', 'a', ''])]})
        with mock.patch.object(crawler, 'sb', db), \
                mock.patch.dict(crawler._AUD_STATS, {'units': 0, '긴급': 0, '보통': 0, '오류': 0, 'ai': 0}, clear=True), \
                mock.patch.object(crawler, 'SENTENCE_DB_RETRY_DELAY_S', 0):
            s, _ = ta._quiet(crawler.load_team_news_settings)
            crawler.load_team_news_settings()
            self.assertEqual(len(db.calls('team_news_settings')), 1, '실행당 한 번')
            self.assertEqual(s[20]['mode'], 'follow', "'own'만 뜻이 있다")
            self.assertIsNone(s[20]['source_oids'], '빈 목록 = 매체 조건 없음')
            self.assertEqual(s[20]['search_terms'], ['a'])
            crawler._TEAM_NEWS['settings'] = None
            db.fail.add('team_news_settings')
            s2, out = ta._quiet(crawler.load_team_news_settings)
            self.assertEqual((s2, crawler._AUD_STATS['오류']), ({}, 1))
        self.assertIn('[팀 설정] 조회 실패', out)


class TestOwnCollect(ta._AudBase):
    """'collect' — own 모드·매체 조건 팀(20)과 다른 단위의 불변(V1 ⓑ)."""
    RULES = dict(ta.RULES, m20_gate=SET20, m20_word=WORD20)

    def setUp(self):
        super().setUp()
        self.sent = []
        for p in (mock.patch.dict(crawler._TEAM_NEWS, {'settings': None, 'names': {}}, clear=True),
                  mock.patch.object(crawler.notify, 'send_telegram', lambda text, **kw: self.sent.append(text) or True)):
            p.start()
            self.addCleanup(p.stop)

    @staticmethod
    def _items():
        mk = lambda nid, oid, n, title, urg: dict(ta._item(nid, title, urgency=urg), url=_nurl(oid, n))
        return [mk('a', OID_OK, 1, '통신사 해킹 과징금 부과 결정 후속 보도', '긴급'),    # 공통 긴급·팀 행 없음 → own 팀 참고
                mk('b', OID_OK, 2, '이통사 관문낱말 개편 발표', '보통'),                 # 팀 20 규칙 긴급 → 보냄
                mk('c', OID_NO, 3, '이통사 관문낱말 혜택 확대', '보통'),                 # 팀 20 규칙 긴급이나 17곳 밖 → 참고
                mk('d', OID_OK, 4, 'AI 기본법 시행령 초안 공개', '긴급')]

    def _reset(self):
        for d in (crawler._AUD_CTX, crawler._GROUP_MEMO, crawler._MATCH_MEMO, crawler._INSERTED_IDS):
            d.clear()
        crawler._TEAM_NEWS['settings'] = None
        crawler._TEAM_NEWS['names'] = {}

    def _run(self, with20):
        self._reset()
        items = self._items()
        subs = [ta._sub(1), ta._sub(2), ta._sub(division='사업협력실')]
        prior = [ta.P1, ta.P2, ta.P3, ta.P5, ta.PQ, ta.P6]
        rows, extra = [], {}
        if with20:
            subs.append(ta._sub(20))
            extra['team_news_settings'] = [_setting20()]
            r = lambda u: {'news_id': _nid(u), 'team_id': 20, 'urgency': '긴급', 'source': 'rule', 'rule_id': 'm20_gate'}
            rows = [r(_nurl(OID_OK, 2)), r(_nurl(OID_NO, 3))]
            # 팀 전용 옛 기사(같은 사건) — 다른 단위의 비교군에는 들어가지 않는다
            t1 = dict(ta._nf('t1', '통신사 해킹 과징금 부과 결정 팀 전용', 2, urgency='참고', origin='team'), url=_nurl(OID_OK, 99))
            prior.append(t1)
            rows.append({'news_id': 'id-t1', 'team_id': 20, 'urgency': '긴급', 'source': 'rule', 'rule_id': 'm20_gate'})
        n, _reps, out = self.collect(items, subs, prior=prior, team_rows=rows, extra=extra)
        return n, out

    def _snap(self, aud):
        q = sorted((r['audience'], r['level'], r['news_url'], r['html']) for r in self.queue(aud))
        lg = sorted((r['audience'], r['channel'], r['news_id'], r['outcome'], str(r.get('matched_title')),
                     str(r.get('shared_keywords'))) for r in self.alog(aud))
        return q, lg

    def test_other_units_unchanged_and_team20_only_own(self):
        self._run(False)
        base = {a: self._snap(a) for a in ('t:1', 't:2', 'd:사업협력실')}
        self.assertTrue(any(base[a][0] for a in base), '비교할 알림이 있어야 한다')
        _, out = self._run(True)
        for a, v in base.items():
            self.assertEqual(self._snap(a), v, f'{a} — 팀 20 설정·팀 전용 행이 있어도 같다(V1 ⓑ)')
        self.assertEqual([r['news_url'] for r in self.queue('t:20')], [_nurl(OID_OK, 2)],
                         'own: 자신의 행이 있는 17곳 기사만 — 공통 긴급(a·d)·17곳 밖(c)은 안 감')
        self.assertTrue(self.queue('t:20')[0]['html'].endswith('🏷 우리 팀 기준</i>'))
        self.assertIn('[팀 알림] t:20 긴급 후보 1 → 보냄 1', out)
        self.assertIn('(계산)', [ln for ln in out.splitlines() if ' t:20 긴급 후보' in ln][0], 'own 팀은 복사 지름길을 안 쓴다')
        self.assertEqual(self.sent, [], '공통 경로 기사는 운영자 봇 줄 없음')

    def test_own_unit_no_fallback_copy(self):
        """팀 등급 조회가 실패하면 따르는 팀은 공통 결과 복사([대체]), own 팀은 건너뜀(설계 §4-2 ⑥)."""
        self._reset()
        items = self._items()
        news = []
        for it in items:
            news.append(dict(it, id=_nid(it['url']), created_at=ta._ts(0.01), origin=None))
            crawler._INSERTED_IDS[it['url']] = _nid(it['url'])
        self.db = ta.FakeDb({'news_feed': news, 'telegram_subscribers': [ta._sub(1), ta._sub(20)], 'teams': ta.TEAMS,
                             'team_urgency': [], 'subscriber_alert_log': [], 'alert_suppress_log': [],
                             'subscriber_queue': [], 'team_news_settings': [_setting20()]})
        with mock.patch.object(crawler, 'sb', self.db):
            ta._quiet(crawler.suppress_repeat_alerts, [i for i in items if i['urgency'] == '긴급'])
            self.db.fail.add(('team_urgency', 'select'))
            n, out = ta._quiet(crawler.run_audience_alerts, 'collect', new_items=items)
        self.assertTrue(self.queue('t:1', '긴급'), '따르는 팀은 [대체]')
        self.assertTrue(all(r['shared_keywords'].startswith('[대체]') for r in self.alog('t:1')))
        self.assertEqual(self.queue('t:20'), [], 'own 팀은 공통 결과로 대체하지 않는다')
        self.assertEqual(self.alog('t:20'), [])
        self.assertIn('[팀 알림] t:20 긴급 건너뜀 — 팀 등급 조회 실패', out)

    def test_source_only_team_no_copy_shortcut(self):
        """매체 조건만 있는 따르는 팀 — 공통 긴급 기사라도 17곳 밖은 참고, 복사 지름길 없이 계산."""
        self._reset()
        items = self._items()
        n, _reps, out = self.collect(items, [ta._sub(20)], prior=[ta.P1],
                                     extra={'team_news_settings': [_setting20(mode='follow', search_terms=[])]})
        self.assertEqual(sorted(r['news_url'] for r in self.queue('t:20')), [_nurl(OID_OK, 1), _nurl(OID_OK, 4)],
                         '따르는 팀 = 공통 긴급, 단 17곳 밖은 빠짐')
        self.assertIn('(계산)', [ln for ln in out.splitlines() if ' t:20 긴급 후보' in ln][0])


class TestLateTeamOnly(ta._AudBase):
    """팀 전용 기사(origin='team') — 다음 실행 판정 → 관문 규칙만으로 팀 행 → 'late'는 그 팀 't' 단위에만 + 운영자 봇 줄."""
    RULES = {'m20_gate': SET20, 'm20_word': WORD20}

    def setUp(self):
        super().setUp()
        self.sent = []
        for p in (mock.patch.object(crawler, '_TEAM_URGENCY_RULES', {20: [WORD20, SET20]}),
                  mock.patch.object(crawler, '_RULES_LOADED_AT', datetime.now(timezone.utc) - timedelta(hours=1)),
                  mock.patch.object(crawler.anthropic, 'Anthropic', lambda **kw: 'fake-client'),
                  mock.patch.object(crawler, '_judge_sentence_batch',
                                    lambda client, sentence, rows: ({k: (True, '판정') for k, _ in enumerate(rows, 1)}, 0.003)),
                  mock.patch.object(crawler, '_add_run_cost', lambda rows: None),
                  mock.patch.object(crawler.notify, 'send_telegram', lambda text, **kw: self.sent.append(text) or True),
                  mock.patch.dict(crawler._TEAM_NEWS, {'settings': None, 'names': {}}, clear=True),
                  mock.patch.dict(crawler._SENTENCE_RUN, {'judged': 0, 'nokey_logged': False, 'broken': False},
                                  clear=True)):
            p.start()
            self.addCleanup(p.stop)

    def _tables(self, setting):
        art = dict(ta._nf('x1', '이통사 관문낱말 개편 판촉 기사', 0.2, urgency='참고', origin='team'), url=_nurl(OID_OK, 7),
                   content=ta.BODY, screen_text='관문낱말 요금 혜택', summary=None)
        v = {'rule_id': 'm20_gate', 'sentence_rev': 1, 'news_id': 'id-x1', 'team_id': 20, 'status': 'pending',
             'verdict': None, 'reason': '', 'input_kind': '', 'model': '', 'cost_usd': 0, 'attempts': 0,
             'requested_by': None, 'created_at': (datetime.now(timezone.utc) - timedelta(hours=0.1)).isoformat(),
             'judged_at': None}
        return {'news_feed': [art], 'urgency_rule_verdicts': [v], 'team_urgency': [], 'team_news_settings': [setting],
                'telegram_subscribers': [ta._sub(20), ta._sub(division='MNO사업부'), ta._sub(2)], 'teams': TEAMS20,
                'subscriber_alert_log': [], 'subscriber_queue': []}

    def test_gate_only_row_and_late_only_team_unit(self):
        self.db = ta.FakeDb(self._tables(_setting20()))
        with mock.patch.object(crawler, 'sb', self.db):
            ta._quiet(crawler._process_open_sentence_rows)
            self.assertEqual([{k: r[k] for k in ('news_id', 'team_id', 'urgency', 'source', 'rule_id')}
                              for r in self.db.rows('team_urgency')],
                             [{'news_id': 'id-x1', 'team_id': 20, 'urgency': '긴급', 'source': 'rule',
                               'rule_id': 'm20_gate'}],
                             '팀 전용 기사는 관문 규칙만 — 위에 놓인 낱말 규칙(m20_word 보통)이 가리지 않는다')
            n, out = ta._quiet(crawler.run_audience_alerts, 'late')
        self.assertEqual([(r['audience'], r['level'], r['news_url']) for r in self.queue()],
                         [('t:20', '긴급', _nurl(OID_OK, 7))], '실장 단위(d:MNO사업부)에는 가지 않는다')
        self.assertEqual(n, 1)
        self.assertEqual(len(self.sent), 1)
        self.assertTrue(self.sent[0].startswith('📣 팀 전용 알림(마케팅전략팀): 이통사 관문낱말 개편 판촉 기사'))

    def test_echo_stops_after_until_and_no_gate_no_row(self):
        past = (datetime.now(timezone.utc) - timedelta(hours=1)).isoformat()
        self.db = ta.FakeDb(self._tables(_setting20(ops_echo_until=past)))
        with mock.patch.object(crawler, 'sb', self.db):
            ta._quiet(crawler._process_open_sentence_rows)
            ta._quiet(crawler.run_audience_alerts, 'late')
        self.assertEqual(len(self.queue('t:20')), 1)
        self.assertEqual(self.sent, [], 'ops_echo_until 지나면 운영자 봇 줄 없음')
        crawler._TEAM_NEWS['settings'] = None
        crawler._LATE_ALERT_PAIRS.clear()
        crawler._SENTENCE_RUN.update({'judged': 0, 'broken': False})
        self.db = ta.FakeDb(self._tables(_setting20(gate_rule_ids=[])))
        with mock.patch.object(crawler, 'sb', self.db):
            ta._quiet(crawler._process_open_sentence_rows)
        self.assertEqual(self.db.rows('team_urgency'), [], '관문 규칙이 없으면 팀 전용 기사에 팀 행을 만들지 않는다')


SET20N = dict(SET20, level='보통')      # 12-08 설계 §13 V1 — 관문 규칙을 보통으로 내림


class TestLateTeamOnlyNormal(ta._AudBase):
    """시험 4(12-08 채점화면 설계 §13): 관문 규칙이 **보통**일 때 팀 전용 기사(origin='team') → 'late'가 그 팀 't' 단위 보통 큐로,
    같은 사건의 앞선 팀 전용 기사가 그 단위에 이미 나갔으면(_aud_team_sent) 억제. 앞 시험(TestLateTeamOnly)은 관문 긴급 전제."""
    RULES = {'m20_gate': SET20N, 'm20_word': WORD20}

    def setUp(self):
        super().setUp()
        self.sent = []
        for p in (mock.patch.object(crawler, '_TEAM_URGENCY_RULES', {20: [WORD20, SET20N]}),
                  mock.patch.object(crawler, '_RULES_LOADED_AT', datetime.now(timezone.utc) - timedelta(hours=1)),
                  mock.patch.object(crawler.anthropic, 'Anthropic', lambda **kw: 'fake-client'),
                  mock.patch.object(crawler, '_judge_sentence_batch',
                                    lambda client, sentence, rows: ({k: (True, '판정') for k, _ in enumerate(rows, 1)}, 0.003)),
                  mock.patch.object(crawler, '_add_run_cost', lambda rows: None),
                  mock.patch.object(crawler.notify, 'send_telegram', lambda text, **kw: self.sent.append(text) or True),
                  mock.patch.dict(crawler._TEAM_NEWS, {'settings': None, 'names': {}}, clear=True),
                  mock.patch.dict(crawler._SENTENCE_RUN, {'judged': 0, 'nokey_logged': False, 'broken': False},
                                  clear=True)):
            p.start()
            self.addCleanup(p.stop)

    TITLE = '이통사 관문낱말 가족결합 개편 판촉 기사'

    def _tables(self, subs, prior=False):
        art = dict(ta._nf('x1', self.TITLE + ' 후속', 0.2, urgency='참고', origin='team'), url=_nurl(OID_OK, 7),
                   content=ta.BODY, screen_text='관문낱말 요금 혜택', summary=None)
        v = {'rule_id': 'm20_gate', 'sentence_rev': 1, 'news_id': 'id-x1', 'team_id': 20, 'status': 'pending',
             'verdict': None, 'reason': '', 'input_kind': '', 'model': '', 'cost_usd': 0, 'attempts': 0,
             'requested_by': None, 'created_at': (datetime.now(timezone.utc) - timedelta(hours=0.1)).isoformat(),
             'judged_at': None}
        t = {'news_feed': [art], 'urgency_rule_verdicts': [v], 'team_urgency': [], 'team_news_settings': [_setting20()],
             'telegram_subscribers': subs, 'teams': TEAMS20, 'subscriber_alert_log': [], 'subscriber_queue': []}
        if prior:                    # 2시간 전 같은 사건의 팀 전용 기사 — 그 팀에 보통으로 이미 나감
            p = dict(ta._nf('p0', self.TITLE, 2, urgency='참고', origin='team'), url=_nurl(OID_OK, 8),
                     content=ta.BODY, screen_text='관문낱말 요금 혜택', summary=None)
            t['news_feed'].append(p)
            t['team_urgency'].append({'news_id': 'id-p0', 'team_id': 20, 'urgency': '보통', 'source': 'rule',
                                      'rule_id': 'm20_gate'})
            t['subscriber_alert_log'].append({'audience': 't:20', 'channel': '보통', 'news_id': 'id-p0', 'outcome': 'sent',
                                              'created_at': (datetime.now(timezone.utc) - timedelta(hours=2)).isoformat(),
                                              'note': ''})
        return t

    def _run(self, subs, prior=False):
        self.db = ta.FakeDb(self._tables(subs, prior))
        with mock.patch.object(crawler, 'sb', self.db):
            ta._quiet(crawler._process_open_sentence_rows)
            n, out = ta._quiet(crawler.run_audience_alerts, 'late')
        return n, out

    def test_normal_gate_goes_to_team_normal_queue(self):
        n, out = self._run([ta._sub(20, level='normal'), ta._sub(division='MNO사업부', level='normal'), ta._sub(2)])
        self.assertEqual([{k: r[k] for k in ('news_id', 'team_id', 'urgency', 'source', 'rule_id')}
                          for r in self.db.rows('team_urgency')],
                         [{'news_id': 'id-x1', 'team_id': 20, 'urgency': '보통', 'source': 'rule', 'rule_id': 'm20_gate'}])
        self.assertEqual([(r['audience'], r['level'], r['news_url']) for r in self.queue()],
                         [('t:20', '보통', _nurl(OID_OK, 7))], '보통 채널, 실장 단위·다른 팀에는 가지 않는다\n' + out)
        self.assertEqual(n, 0, '반환은 긴급 행 수 — 보통은 즉시 배달을 부르지 않는다')

    def test_normal_gate_same_event_after_sent_is_held(self):
        n, out = self._run([ta._sub(20, level='normal')], prior=True)
        self.assertEqual(self.queue('t:20'), [], '같은 사건의 팀 전용 기사가 이미 나갔으면 억제(_aud_team_sent)\n' + out)
        self.assertEqual([(r['news_id'], r['channel'], r['outcome']) for r in self.alog('t:20') if r['news_id'] == 'id-x1'],
                         [('id-x1', '보통', 'suppressed')])
        self.assertEqual(n, 0)

    def test_normal_gate_prior_not_sent_is_not_held(self):
        """대조 — 같은 사건의 앞 기사가 있어도 그 단위에 나간 기록이 없으면(_aud_team_sent 비어 있음) 억제하지 않는다."""
        self.db = ta.FakeDb(self._tables([ta._sub(20, level='normal')], prior=True))
        self.db.tables['subscriber_alert_log'] = []
        with mock.patch.object(crawler, 'sb', self.db):
            ta._quiet(crawler._process_open_sentence_rows)
            _n, out = ta._quiet(crawler.run_audience_alerts, 'late')
        self.assertEqual([(r['audience'], r['level'], r['news_url']) for r in self.queue()],
                         [('t:20', '보통', _nurl(OID_OK, 7))], out)

    def test_normal_gate_two_same_event_in_run_grouped(self):
        """같은 회차에 같은 사건 팀 전용 기사 둘 → 보통 큐 한 줄(묶음)."""
        t = self._tables([ta._sub(20, level='normal')])
        a2 = dict(t['news_feed'][0], id='id-x2', url=_nurl(OID_OK, 9), title=self.TITLE + ' 추가 보도')
        t['news_feed'].append(a2)
        t['urgency_rule_verdicts'].append(dict(t['urgency_rule_verdicts'][0], news_id='id-x2'))
        self.db = ta.FakeDb(t)
        with mock.patch.object(crawler, 'sb', self.db):
            ta._quiet(crawler._process_open_sentence_rows)
            _n, out = ta._quiet(crawler.run_audience_alerts, 'late')
        self.assertEqual(len(self.queue('t:20', '보통')), 1, out)


class TestLateRelax(unittest.TestCase):
    def test_late_relax_only_for_own(self):
        ctx = {'late_ok': {(20, 'n'): {'m20_min'}},
               'trows': {'n': {20: {'team_id': 20, 'urgency': '긴급', 'source': 'rule', 'rule_id': 'm20_min'}}},
               'rules_by_id': {'m20_min': {'id': 'm20_min', 'mode': 'min', 'level': '보통'}}}
        self.assertFalse(crawler._aud_late_team_ok(ctx, 20, 'n', '긴급'), '따르는 팀 — min 등급 ≤ 공통이면 E5로 막음')
        self.assertTrue(crawler._aud_late_team_ok(ctx, 20, 'n', '긴급', own=True), 'own 팀 — 예외(설계 §4-2 ⑤)')
        self.assertFalse(crawler._aud_late_team_ok(dict(ctx, late_ok={}), 20, 'n', '긴급', own=True))


class TestCollectTeamOnly(unittest.TestCase):
    """collect_team_only — T1~T7(네이버·본문 = 가짜)."""

    def setUp(self):
        self.now = datetime.now(KST)
        self.sent = []
        for p in (mock.patch.dict(crawler._TEAM_NEWS, {'settings': None, 'names': {}}, clear=True),
                  mock.patch.dict(crawler._TEAMONLY_STATS, {}, clear=True),
                  mock.patch.dict(crawler._AUD_STATS, {'units': 0, '긴급': 0, '보통': 0, '오류': 0, 'ai': 0}, clear=True),
                  mock.patch.dict(crawler._FULL_BODIES, {}, clear=True),
                  mock.patch.object(crawler, '_URGENCY_RULES', []),
                  mock.patch.object(crawler, '_TEAM_URGENCY_RULES', {20: [WORD20, SET20]}),
                  mock.patch.object(crawler, '_TEAM_RULES_ENABLED', {'m20_gate': SET20, 'm20_word': WORD20}),
                  mock.patch.object(crawler, 'NAVER_CLIENT_ID', 'id'),
                  mock.patch.object(crawler, 'NAVER_CLIENT_SECRET', 's'),
                  mock.patch.object(crawler, 'SENTENCE_DB_RETRY_DELAY_S', 0),
                  mock.patch.object(crawler.time, 'sleep', lambda s: None),
                  mock.patch.object(crawler, '_team_cand_cleanup', lambda: None),
                  mock.patch.object(crawler, 'fetch_article_body', self._body),
                  mock.patch.object(crawler, '_team_naver_search', lambda term: self.results.get(term, [])),
                  mock.patch.object(crawler.notify, 'send_telegram', lambda text, **kw: self.sent.append(text) or True),
                  mock.patch.object(ta.FakeDb, 'AUTO', ta.FakeDb.AUTO + ('news_feed',)),
                  mock.patch.dict(ta.FakeDb.PK, {'team_candidate_log': ('team_id', 'url')})):
            p.start()
            self.addCleanup(p.stop)

    def _art(self, oid, n, title, mins_ago, snippet='관문낱말 혜택 소식'):
        return {'title': title, 'url': _nurl(oid, n), 'source': '조선일보',
                'published_at': (self.now - timedelta(minutes=mins_ago)).isoformat(), 'snippet': snippet}

    def _body(self, url, source):
        return ('본문 문장입니다. ' * 40 if url == _nurl(OID_OK, 1) else ''), ''

    def _db(self, **extra):
        t = {'team_news_settings': [_setting20()], 'news_feed': [], 'deleted_news': [], 'urgency_rule_verdicts': [],
             'team_candidate_log': [], 'app_config': []}
        t.update(extra)
        return ta.FakeDb(t)

    def test_t1_to_t7(self):
        a = self._art
        self.results = {
            '검색어가': [a(OID_OK, 1, '이통사 관문낱말 개편 발표 기사', 40),            # 저장(본문 있음 → pending)
                         a(OID_OK, 2, '이통사 관문낱말 혜택 확대 기사', 50),            # 저장(본문 없음 → wait_body)
                         a(OID_OK, 3, '너무 최근 관문낱말 기사입니다', 10),             # 30분 안 → 버림
                         a(OID_OK, 4, '하루 넘은 관문낱말 기사입니다', 60 * 25),        # 24시간 밖 → 버림
                         a(OID_NO, 5, '17곳 밖 매체 관문낱말 기사', 40),                # 매체 밖 → 버림
                         a(OID_OK, 6, '낱말 안 걸린 통신 기사 하나', 40, snippet='요금 인상'),  # 관문 밖 → 기록만
                         a(OID_OK, 7, '이미 있는 기사 관문낱말 소식', 40),             # url 있음 → 건너뜀
                         a(OID_OK, 8, '지운 기사와 같은 제목 관문낱말', 40),           # 지운 제목 → 건너뜀
                         a(OID_OK, 9, '다른 매체가 먼저 쓴 관문낱말 기사', 40),        # 같은 제목이 17곳 밖에만 → 저장
                         a(OID_OK, 10, '17곳이 먼저 쓴 관문낱말 기사', 40)],           # 같은 제목이 17곳 안에 → 건너뜀
            '검색어나': [a(OID_OK, 1, '이통사 관문낱말 개편 발표 기사', 40, snippet='두 번째 요약'),
                         a(OID_OK, 11, '이통사 관문낱말 개편 발표 기사', 40)]}         # 같은 제목 다른 url → 처음 것만
        db = self._db(news_feed=[{'id': 'e7', 'url': _nurl(OID_OK, 7), 'title': '다른 제목', 'origin': None},
                                 {'id': 'e9', 'url': 'https://other.example/9', 'title': '다른 매체가 먼저 쓴 관문낱말 기사',
                                  'origin': None},
                                 {'id': 'e10', 'url': _nurl('366', 77), 'title': '17곳이 먼저 쓴 관문낱말 기사',
                                  'origin': None}],
                      deleted_news=[{'url': 'https://gone', 'title': '지운 기사와 같은 제목 관문낱말'}])
        with mock.patch.object(crawler, 'sb', db):
            st, out = ta._quiet(crawler.collect_team_only)
        saved = [r for r in db.tables['news_feed'] if r.get('origin') == 'team']
        self.assertEqual(sorted(r['url'] for r in saved), [_nurl(OID_OK, 1), _nurl(OID_OK, 2), _nurl(OID_OK, 9)])
        r1 = next(r for r in saved if r['url'] == _nurl(OID_OK, 1))
        self.assertEqual((r1['urgency'], r1['screen_text']), ('참고', '관문낱말 혜택 소식 두 번째 요약'), '팀 요약 = 요약 모음')
        self.assertEqual(len({frozenset(r) for r in db.calls('news_feed', 'upsert')[0]['rows']}), 1, '키 집합 동일')
        ids = {r['url']: r['id'] for r in saved}
        self.assertEqual({(r['news_id'], r['status']) for r in db.tables['urgency_rule_verdicts']},
                         {(ids[_nurl(OID_OK, 1)], 'pending'), (ids[_nurl(OID_OK, 2)], 'wait_body'),
                          (ids[_nurl(OID_OK, 9)], 'wait_body')})
        self.assertTrue(all(r['rule_id'] == 'm20_gate' and r['team_id'] == 20 and r['sentence_rev'] == 1
                            for r in db.tables['urgency_rule_verdicts']), '관문 규칙만(낱말 규칙 m20_word 아님)')
        logged = {r['url']: (r['gate_hit'], r.get('saved', False)) for r in db.tables['team_candidate_log']}
        self.assertEqual(logged[_nurl(OID_OK, 6)], (False, False))
        self.assertEqual(logged[_nurl(OID_OK, 1)], (True, True))
        self.assertEqual(logged[_nurl(OID_OK, 7)], (True, False))
        for u in (_nurl(OID_OK, 3), _nurl(OID_NO, 5), _nurl(OID_OK, 11)):
            self.assertNotIn(u, logged)
        self.assertIn(_nurl(OID_OK, 1), crawler._FULL_BODIES)
        self.assertEqual((st['cand'], st['gate'], st['saved']), (7, 6, 3))
        self.assertEqual(crawler.teamonly_note(), ' teamonly=후보7/저장3')
        for secret in ('검색어가', '검색어나', '관문낱말', '이통사'):
            self.assertNotIn(secret, out, '로그에는 건수만(공개 Actions 로그)')
        self.assertEqual(self.sent, [])

    def test_t7_failure_deletes_rows(self):
        self.results = {'검색어가': [self._art(OID_OK, 1, '이통사 관문낱말 개편 발표 기사', 40)]}
        db = self._db()
        db.fail.add(('urgency_rule_verdicts', 'upsert'))
        with mock.patch.object(crawler, 'sb', db):
            st, _ = ta._quiet(crawler.collect_team_only)
        self.assertEqual([r for r in db.tables['news_feed'] if r.get('origin') == 'team'], [],
                         '판정 대기 행을 못 쓰면 이번에 넣은 기사 행을 지운다')
        self.assertEqual(db.tables['deleted_news'], [], 'deleted_news에는 남기지 않는다(다시 받아야 할 기사)')
        self.assertEqual(st['saved'], 0)

    def test_day_cap(self):
        self.results = {'검색어가': [self._art(OID_OK, 1, '이통사 관문낱말 개편 발표 기사', 40)]}
        seen = datetime.now(timezone.utc).isoformat()
        db = self._db(team_candidate_log=[{'team_id': 20, 'url': f'u{k}', 'title': 't', 'saved': True, 'seen_at': seen}
                                          for k in range(crawler.TEAM_ONLY_DAY_MAX)])
        with mock.patch.object(crawler, 'sb', db):
            st, _ = ta._quiet(crawler.collect_team_only)
            self.assertEqual((st['saved'], st['capped']), (0, 1))
            self.assertEqual(len(self.sent), 1, '상한 — 운영자 봇 하루 한 줄')
            self.assertEqual(db.rows('app_config', key=crawler._TEAM_ONLY_CAP_MARK)[0]['value'],
                             datetime.now(KST).strftime('%Y-%m-%d'))
            crawler._TEAM_NEWS['settings'] = None
            ta._quiet(crawler.collect_team_only)
        self.assertEqual(len(self.sent), 1, '같은 날 두 번째는 보내지 않는다')

    def test_no_settings_one_query(self):
        db = self._db(team_news_settings=[])
        with mock.patch.object(crawler, 'sb', db):
            st, out = ta._quiet(crawler.collect_team_only)
        self.assertEqual((st, out, crawler.teamonly_note()), ({}, '', ''))
        self.assertEqual([(e['table'], e['op']) for e in db.log], [('team_news_settings', 'select')])

    def test_candidates_filter_unit(self):
        now = datetime.now(KST)
        raw = [[{'title': '짧은제목', 'url': _nurl(OID_OK, 1), 'published_at': (now - timedelta(hours=1)).isoformat()},
                {'title': '발행 시각을 못 읽는 기사', 'url': _nurl(OID_OK, 2), 'published_at': 'x'},
                {'title': '번호를 못 읽는 주소의 기사', 'url': 'https://example.com/a',
                 'published_at': (now - timedelta(hours=1)).isoformat()},
                {'title': '정상적인 후보 기사입니다', 'url': _nurl(OID_OK, 3), 'source': 's', 'snippet': 'p',
                 'published_at': (now - timedelta(hours=1)).isoformat()}]]
        got = crawler.team_only_candidates(raw, [OID_OK])
        self.assertEqual([(c['url'], c['oid'], c['snips']) for c in got], [(_nurl(OID_OK, 3), OID_OK, ['p'])])
        self.assertEqual(len(crawler.team_only_candidates(raw, None)), 2, '매체 조건 없으면 번호 없는 주소도 받는다')

    def test_candidates_max_age_only_for_probe(self):
        """max_age_h는 탐침의 지난 N일 목록 시험만 넘긴다 — 운영 기본은 24시간 그대로, 30분 대기는 언제나."""
        now = datetime.now(KST)
        raw = [[{'title': '이틀 전에 나온 후보 기사', 'url': _nurl(OID_OK, 1), 'published_at': (now - timedelta(hours=40)).isoformat()},
                {'title': '방금 나온 후보 기사입니다', 'url': _nurl(OID_OK, 2), 'published_at': (now - timedelta(minutes=5)).isoformat()}]]
        self.assertEqual(crawler.team_only_candidates(raw, [OID_OK], now=now), [])
        got = crawler.team_only_candidates(raw, [OID_OK], now=now, max_age_h=7 * 24)
        self.assertEqual([c['url'] for c in got], [_nurl(OID_OK, 1)])
        import inspect
        self.assertNotIn('max_age_h', inspect.getsource(crawler.collect_team_only), '운영 경로는 기본값만')

    def test_snippet(self):
        self.assertEqual(crawler._team_snippet(['a  b', 'a b', '', 'c']), 'a b c')
        self.assertEqual(len(crawler._team_snippet(['가' * 500, '나' * 500])), crawler.TEAM_SNIPPET_MAX)


class TestOriginGuards(unittest.TestCase):
    """설계 §3-3 — 'collect' 후보·비교군 기본 창·복원은 origin null 그대로, 'late'만 'team' 허용(그 팀 't' 단위)."""

    def test_guards(self):
        import inspect
        src = {n: inspect.getsource(getattr(crawler, n)) for n in
               ('_audience_prepare', '_aud_window', '_aud_team_window', 'restore_raised_checks', '_aud_trip')}
        self.assertIn("and not it.get('origin') and is_within_24h(it, cut)", src['_audience_prepare'])
        self.assertIn("(not n.get('origin') or n.get('origin') == 'team')", src['_audience_prepare'])
        self.assertIn(".is_('origin', 'null')", src['_aud_window'])
        self.assertIn(".eq('origin', 'team')", src['_aud_team_window'])
        self.assertIn(".is_('origin', 'null')", src['restore_raised_checks'])
        self.assertIn("if it.get('origin') == 'team' and u['kind'] != 't':", src['_aud_trip'])

    def test_team_name_not_shadowed(self):
        """판정 비용 알림용 _team_name(id,name 조회)과 팀 전용 줄용 메모 함수는 이름이 다르다."""
        import inspect
        self.assertIn("select('id,name')", inspect.getsource(crawler._team_name))
        self.assertTrue(callable(crawler._team_name_memo))


# ── 소비처 허용 목록(설계 §3-2) ─────────────────────────────────────────────────────────────────────
# news_feed를 읽고 쓰는 자리 수(파일별). service_role은 RLS(news_feed_sel) 밖이라 팀 전용 행(origin='team')을 본다 —
# 자리가 늘면 이 시험이 깨진다: 새 자리가 ⓐ origin is null / ⓑ 'team' 거름 / ⓒ 팀 전용 행을 봐야 함 / ⓓ url로 기존 행을 찾아
# 잠그거나 잇는 쓰기(팀 전용이면 건너뜀) 중 무엇인지 정하고 아래 수를 고친다. 대시보드(app.js)는 브라우저 키라 RLS가 거른다.
NEWS_CONSUMERS = {
    'briefing_audit.py': 1,                 # ⓑ
    'briefing_offline.py': 1,               # ⓑ
    'crawler.py': 55,                       # ⓐ 공통 경로·비교군 / ⓒ 판정·팀 전용 저장·늦은 후보·요약 재사용(url·id 지정)·채점화면 표본 저장·팀 전용 풀·가로챔 url·제목(origin=team 지정, §12 F1) — tests TestOriginGuards. 2026-12-10 재보도 내림·새 소식 판정 12자리는 전부 ⓐ(origin is null 조건 또는 그 조회가 고른 id·공통 경로 url: save_repeat_lowering 4 · _repeat_pool 3 · _meet_reps 1 · save_repeat_records 2 · 공통 억제의 스위치 켬 조회 1 · 복원 조회 켬 갈래 1 — restore_raised_checks가 origin null을 붙인다). 2026-12-13 mirror(#346-보론) 15자리도 전부 ⓐ: _mirror_cols_ok 1(칸 확인 limit 1 — 행을 쓰지 않음) · save_mirror_v1_grades 1(이번 실행 upsert 응답 id) · rejudge_mirror_pending 3(origin null 조회 + 그 id 두 UPDATE) · _recent_restore_exists 1 · _mirror_list_candidates 1 · _mirror_fold_pool 2(공통 큐 'urgent' url · origin null 목록 줄) · _mirror_stamp 1(후보 id) · _mirror_daily_text 5(전부 origin null)
    'foreign_press.py': 1,                  # 해외 기사 쓰기(ignore_duplicates, 다른 url)
    'gov_notice_crawler.py': 1,             # 정부 공고 쓰기(〃)
    'health_watchdog.py': 2,                # ⓐ
    'issue_suggest.py': 2,                  # ⓑ 후보 조회 / 잠금은 그 후보 id만
    'kmcc_meeting.py': 3,                   # 출처(방미통위) 지정 — 팀 전용 행 없음
    'law_diff_gen.py': 1,                   # 출처(입법행정예고) 지정
    'morning_briefing.py': 8,               # ⓑ 6(2026-12-10 재보도로 내린 이월 후보 조회 1 추가) · ⓐ 해외 구역 · 요약 갱신(앞 조회가 고른 id)
    'news_known.py': 1,                     # ⓒ 중복 대조(제목 일치 — 팀 전용 경로 전용)
    'refetch_content.py': 9,                # ⓒ 본문 재수집·60일 정리(팀 전용 행도 대상)
    'regenerate_briefings.py': 1,           # ⓑ
    'supabase/functions/_shared/rag.ts': 3,                     # ⓑ /ask 뉴스 구역(NEWS_NOT_TEAM)
    'supabase/functions/news-archive-search/index.ts': 4,       # ⓓ 기존 행이 'team'이면 건너뜀
    'supabase/functions/operator-webhook/index.ts': 1,          # 이슈 연결 해제(그 이슈의 기사 id만)
    'supabase/functions/send-subscriber-briefing/index.ts': 1,  # ⓒ 보류 재확인(큐 url 지정)
    'supabase/functions/telegram-webhook/index.ts': 1,          # ⓐ
    'supabase/functions/verify-citations/index.ts': 1,          # 히스토리 리포트(작업 중 — 미커밋) id 지정 조회: 그 작업이 커밋 전 정할 것
    'term_extract.py': 1,                   # ⓐ
    'title_backfill.py': 2,                 # 정비 도구(제목 복구, 운영자 수동) — 팀 전용 행 제목도 고쳐도 무해
    'tools_news_summary_probe.py': 1,       # 측정 도구(url 지정)
    'tools_team_collect_probe.py': 2,       # 목록 시험(#342) — origin null만 읽음·쓰기 0
    'tools_urgency_audit.py': 1,            # ⓐ
    'tools_urgency_probe.py': 7,            # 측정 도구(ⓐ 또는 고정 세트 id 지정)
    'tools_urgency_rules_backfill.py': 3,   # ⓐ
    'tools_urgency_replay.py': 1,           # 재연 도구(2026-12-10) — --extract가 origin null만 읽음·쓰기 0(재연은 메모리 DB)
}
_NEWS_PAT = re.compile(r"""table\(\s*['"]news_feed['"]\s*\)|from\(\s*['"]news_feed['"]\s*\)|/rest/v1/news_feed""")
_SKIP_DIRS = {'.git', 'tests', 'archive', 'local_docs', 'docs', 'node_modules', 'regulatory-kb'}


class TestNewsConsumers(unittest.TestCase):
    def _scan(self):
        out = {}
        for dp, dns, fns in os.walk(_ROOT):
            dns[:] = [d for d in dns if d not in _SKIP_DIRS and not d.startswith('.')]
            for fn in fns:
                if not fn.endswith(('.py', '.ts', '.js')) or fn == 'app.js':
                    continue
                p = os.path.join(dp, fn)
                try:
                    with open(p, encoding='utf-8') as f:
                        n = len(_NEWS_PAT.findall(f.read()))
                except (UnicodeDecodeError, OSError):
                    continue
                if n:
                    out[os.path.relpath(p, _ROOT).replace('\\', '/')] = n
        return out

    def test_allowlist(self):
        got = self._scan()
        for f, n in sorted(got.items()):
            with self.subTest(f):
                self.assertIn(f, NEWS_CONSUMERS, '새 news_feed 소비처 — 팀 전용 행(origin=team)을 어떻게 다룰지 정하고 목록에 넣는다')
                self.assertLessEqual(n, NEWS_CONSUMERS[f], '자리가 늘었다 — 새 자리의 origin 처리를 정하고 수를 고친다')

    def test_filters_present(self):
        need = {'morning_briefing.py': 6, 'briefing_offline.py': 1, 'regenerate_briefings.py': 1, 'briefing_audit.py': 1,
                'issue_suggest.py': 1}
        for f, n in need.items():
            with open(os.path.join(_ROOT, f), encoding='utf-8') as fh:
                self.assertEqual(fh.read().count(".or_('origin.is.null,origin.neq.team')"), n, f)
        with open(os.path.join(_ROOT, 'supabase', 'functions', '_shared', 'rag.ts'), encoding='utf-8') as fh:
            rag = fh.read()
        self.assertIn("const NEWS_NOT_TEAM = 'origin.is.null,origin.neq.team'", rag)
        self.assertEqual(rag.count('.or(NEWS_NOT_TEAM)'), 3)
        with open(os.path.join(_ROOT, 'supabase', 'functions', 'news-archive-search', 'index.ts'), encoding='utf-8') as fh:
            nas = fh.read()
        self.assertIn("select('id,origin').eq('url', c.url)", nas)
        self.assertIn("if (exist?.origin === 'team') continue;", nas)


if __name__ == '__main__':
    unittest.main()
