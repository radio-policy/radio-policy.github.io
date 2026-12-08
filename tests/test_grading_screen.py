# -*- coding: utf-8 -*-
"""#342 채점화면(설계 local_docs/마케팅전략팀_채점화면_설계_261207.md §7) — 팀 전용 기사를 채점 세트·화면까지 넓힌 부분.

시험 번호는 설계 §7. 화면 쪽(_grEval·폴백·로그아웃)은 node tests/grading_eval.test.js가 같은 케이스 파일로 본다(시험 2·9·10·12·18).
DB·네이버·본문·텔레그램은 가짜(합성 낱말 — 팀 실제 검색어·판정 낱말 아님)."""
import json
import os
import sys
import unittest
from datetime import datetime, timedelta, timezone
from unittest import mock

_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, _ROOT)
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
os.environ.setdefault('SUPABASE_URL', 'https://example.supabase.co')
os.environ.setdefault('SUPABASE_KEY', 'test-key')

import crawler  # noqa: E402
import team_grading  # noqa: E402
import urgency_rules  # noqa: E402
import test_audience_alerts as ta  # noqa: E402
import test_team_news as tn  # noqa: E402  (모듈로 — 클래스를 이 이름공간에 두면 그 시험이 여기서 한 번 더 돈다)
from test_team_news import SET20, WORD20, OID_OK, _nurl, _setting20  # noqa: E402
TestCollectTeamOnly = None   # 이름만 비움(아래는 tn.TestCollectTeamOnly)

KST = crawler.KST
_CASES = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'fixtures', 'grading_eval_cases.json')


def _fold(kind):
    return 'other' if kind in ('near', 'unrelated') else kind


# ── 시험 2·10 — classify_article(py) ≡ _grEval(js) 공유 케이스(py 쪽) ────────────────────────────────
class TestClassifyParity(unittest.TestCase):
    def test_cases(self):
        with open(_CASES, encoding='utf-8') as f:
            cs = json.load(f)
        for i, c in enumerate(cs['cases']):
            with self.subTest(c['name']):
                rules = [dict(r) for r in cs['rules']]
                for cand in c.get('cands') or []:            # 후보를 넣은 규칙(기존 규칙 고치기만 — 케이스 파일 약속)
                    base = next(r for r in rules if r['id'] == cand['rule_id'])
                    base.update({k: v for k, v in cand.items() if k != 'rule_id'})
                rules.sort(key=lambda r: (r['position'], r['id']))
                # 관문 = 설정 id ∧ 그 팀 ∧ 켜짐 ∧ 문장 있음(crawler.team_gate_rules와 같은 정의)
                gate_ids = [r['id'] for r in rules if r['id'] in cs['gate_ids'] and urgency_rules.has_sentence(r)]
                n = {'id': f'n{i}', 'title': c['news']['title'], 'screen_text': '', 'summary': '',
                     'urgency': c['news']['urgency'], 'origin': 'team' if c['news'].get('team_only') else None}
                vrows = [dict(v, news_id=n['id'], status='done') for v in c.get('verdicts') or []]
                row = {'news_id': n['id'], 'team_id': cs['team_id'], 'source': 'human', 'urgency': c['human']} if c.get('human') else None
                got = team_grading.classify_article(n, rules, row, vrows, [], mode=c['mode'], gate_ids=gate_ids)
                e = c['expect']
                self.assertFalse(got.get('waiting'))
                self.assertEqual((got['team_level'], got['team_source'], got['rule_id']), (e['level'], e['source'], e['rule_id']))
                if 'kind' in e:
                    self.assertEqual(_fold(got['kind']), _fold(e['kind']))
                self.assertEqual(bool(got.get('team_only')), bool(c['news'].get('team_only')))

    def test_i4_defaults_byte_identical(self):
        """설정 없는 팀(mode·gate_ids 기본값) — 공통 기사 결과가 인자 없이 부른 것과 같다(I4)."""
        rules = [dict(SET20), dict(WORD20)]
        for title, urg in (('관문낱말 개편', '보통'), ('요금 인상', '긴급'), ('반도체', '참고')):
            n = {'id': 'x', 'title': title, 'urgency': urg}
            v = [{'rule_id': 'm20_gate', 'sentence_rev': 1, 'verdict': True}]
            self.assertEqual(team_grading.classify_article(n, rules, None, v, ['요금']),
                             team_grading.classify_article(n, rules, None, v, ['요금'], mode='follow', gate_ids=None))


# ── 시험 5 — 표본 고르기(순수) ──────────────────────────────────────────────────────────────────
class TestSampleCandidates(unittest.TestCase):
    def test_window_words_order(self):
        now = datetime.now(timezone.utc)
        mk = lambda u, h, **kw: dict({'url': u, 'title': '시험 표본낱말 기사', 'snippet': '', 'gate_hit': False, 'saved': False,
                                      'sample_tried_at': None, 'seen_at': (now - timedelta(hours=h)).isoformat()}, **kw)
        rows = [mk('u1', 30), mk('u2', 10), mk('u3', 80), mk('u4', 30, gate_hit=True), mk('u5', 30, saved=True),
                mk('u6', 30, sample_tried_at=now.isoformat()), mk('u7', 30, title='낱말 없는 기사'), mk('u8', 48)]
        got = crawler.team_sample_candidates(rows, ['표본낱말'], now)
        self.assertEqual(sorted(r['url'] for r in got), ['u1', 'u8'], '24~72시간·관문 밖·저장 안 됨·손대지 않음·낱말')
        self.assertEqual([r['url'] for r in got], [r['url'] for r in crawler.team_sample_candidates(list(reversed(rows)), ['표본낱말'], now)],
                         '해시 순서 — 입력 순서와 무관')
        self.assertEqual(crawler.team_sample_candidates(rows, [], now), [])
        self.assertEqual(len(crawler.team_sample_candidates(rows, ['표본낱말'], now, max_age_h=None)), 3, '백필: 상한 없음')


# ── 수집 경로(가짜 네이버·본문) — 표본·관문 0·가로챔·따라잡기 ───────────────────────────────────────────
def _lte(self, c, v):
    self.filters.append(('lte', c, v))
    return self


_ORIG_OK = ta.FakeQ._ok


def _ok_lte(self, r):
    lt = [f for f in self.filters if f[0] == 'lte']
    if not lt:
        return _ORIG_OK(self, r)
    saved, self.filters = self.filters, [f for f in self.filters if f[0] != 'lte']
    try:
        ok = _ORIG_OK(self, r)
    finally:
        self.filters = saved
    return ok and all(r.get(c) is not None and ta._tkey(r.get(c)) <= ta._tkey(v) for _, c, v in lt)


class _CollectBase(tn.TestCollectTeamOnly):
    def setUp(self):
        super().setUp()
        for p in (mock.patch.object(ta.FakeQ, 'lte', _lte, create=True),
                  mock.patch.object(ta.FakeQ, '_ok', _ok_lte),
                  mock.patch.dict(crawler._TEAM_NEWS, {'settings': None, 'names': {}, 'settings_failed': False,
                                                       'common_known': [], 'copied_teams': set()}, clear=True)):
            p.start()
            self.addCleanup(p.stop)

    def _body(self, url, source):
        return ('본문 문장입니다. ' * 40 if url != 'short' and not url.endswith('0000000002') else '짧다'), ''


# 이 파일은 상속한 시험(TestCollectTeamOnly의 test_*)을 다시 돌리지 않는다
for _n in [n for n in dir(tn.TestCollectTeamOnly) if n.startswith('test_')]:
    setattr(_CollectBase, _n, None)


class TestSampleSave(_CollectBase):
    def _log(self, n, hours, **kw):
        r = {'team_id': 20, 'url': _nurl(OID_OK, n), 'title': f'표본낱말 시험 기사 {n}번 소식', 'snippet': '', 'oid': OID_OK,
             'published_at': (datetime.now(timezone.utc) - timedelta(hours=hours)).isoformat(),
             'seen_at': (datetime.now(timezone.utc) - timedelta(hours=hours)).isoformat(),
             'gate_hit': False, 'saved': False, 'sample_tried_at': None}
        r.update(kw)
        return r

    def test_sample_rules(self):
        """시험 5 — 실행당 5건·본문 200자 미만은 저장 안 하고 표시만·24시간 안 된 것은 안 고름·판정 행 없음(I6)."""
        self.results = {}
        log = [self._log(k, 30) for k in range(1, 9)] + [self._log(20, 5)]
        db = self._db(team_news_settings=[_setting20(sample_words=['표본낱말'], sample_per_day=20)], team_candidate_log=log)
        with mock.patch.object(crawler, 'sb', db):
            st, out = ta._quiet(crawler.collect_team_only)
        saved = [r for r in db.tables['news_feed'] if r.get('origin') == 'team']
        self.assertEqual(len(saved), crawler.TEAM_SAMPLE_RUN_MAX, '실행당 5건')
        self.assertNotIn(_nurl(OID_OK, 2), [r['url'] for r in saved], '본문 짧음 → 저장 안 함')
        short = db.rows('team_candidate_log', url=_nurl(OID_OK, 2))[0]
        if short.get('sample_tried_at'):                  # 해시 순서상 이번 실행에 골랐다면 표시만 남는다
            self.assertFalse(short.get('saved'))
        self.assertIsNone(db.rows('team_candidate_log', url=_nurl(OID_OK, 20))[0]['sample_tried_at'], '24시간 안 → 안 고름')
        self.assertEqual(db.tables['urgency_rule_verdicts'], [], '표본은 판정 행 없음(I6)')
        self.assertEqual(st['sample'], 5)
        self.assertIn('/표본5', crawler.teamonly_note())
        self.assertNotIn('표본낱말', out)

    def test_day_cap_by_tried_at_crosses_midnight(self):
        """하루 상한은 sample_tried_at 오늘로 센다 — 어제 처음 본 후보도 오늘 몫."""
        self.results = {}
        today = datetime.now(timezone.utc).isoformat()
        log = [self._log(k, 30) for k in range(1, 6)]
        log += [self._log(30 + k, 40, saved=True, sample_tried_at=today) for k in range(3)]
        db = self._db(team_news_settings=[_setting20(sample_words=['표본낱말'], sample_per_day=4)], team_candidate_log=log)
        with mock.patch.object(crawler, 'sb', db):
            st, _ = ta._quiet(crawler.collect_team_only)
        self.assertEqual(st['sample'], 1, '오늘 이미 3건 → 1건만')

    def test_per_day_zero_is_342(self):
        self.results = {}
        db = self._db(team_candidate_log=[self._log(1, 30)])
        with mock.patch.object(crawler, 'sb', db):
            st, _ = ta._quiet(crawler.collect_team_only)
        self.assertEqual(st['sample'], 0)
        self.assertNotIn('표본', crawler.teamonly_note())

    def test_sample_source_from_log(self):
        """§12 F4 — 후보 기록의 매체 이름(source)이 있으면 표본 행의 출처로, 없으면(옛 행) 지금처럼 주소로."""
        self.results = {}
        log = [self._log(k, 30, source='조선일보') for k in (1, 3)] + [self._log(k, 30) for k in (4, 5)]
        db = self._db(team_news_settings=[_setting20(sample_words=['표본낱말'], sample_per_day=20)], team_candidate_log=log)
        with mock.patch.object(crawler, 'sb', db):
            ta._quiet(crawler.collect_team_only)
        src = {r['url']: r.get('source') for r in db.tables['news_feed'] if r.get('origin') == 'team'}
        self.assertEqual({src[_nurl(OID_OK, k)] for k in (1, 3)}, {'조선일보'})
        self.assertEqual({src[_nurl(OID_OK, k)] for k in (4, 5)}, {'네이버뉴스'}, '칸 없는 옛 행은 그대로')

    def test_candidate_log_keeps_source(self):
        """§12 F4 — 후보 기록에 매체 이름을 같이 넣는다."""
        self.results = {'검색어가': [self._art(OID_OK, 1, '이통사 관문낱말 개편 발표 기사', 40),
                                    self._art(OID_OK, 2, '이통사 다른 소식 기사', 40, snippet='다른 소식')]}
        db = self._db()
        with mock.patch.object(crawler, 'sb', db):
            ta._quiet(crawler.collect_team_only)
        self.assertEqual({r['url']: r.get('source') for r in db.tables['team_candidate_log']},
                         {_nurl(OID_OK, 1): '조선일보', _nurl(OID_OK, 2): '조선일보'})


class TestGate0AndDup(_CollectBase):
    def test_gate0_alert_once(self):
        """시험 10 — 관문 규칙이 문장 비움 → 저장 0 + gate0= + 운영자 봇 하루 한 줄."""
        self.results = {'검색어가': [self._art(OID_OK, 1, '이통사 관문낱말 개편 발표 기사', 40)]}
        bare = dict(SET20, sentence='')
        db = self._db(teams=[{'id': 20, 'name': '시험팀'}])
        with mock.patch.object(crawler, '_TEAM_URGENCY_RULES', {20: [WORD20, bare]}), \
                mock.patch.object(crawler, '_TEAM_RULES_ENABLED', {'m20_gate': bare, 'm20_word': WORD20}), \
                mock.patch.object(crawler, 'sb', db):
            st, out = ta._quiet(crawler.collect_team_only)
            self.assertEqual((st['saved'], st['gate0']), (0, 1))
            self.assertIn(' gate0=1', crawler.teamonly_note())
            self.assertEqual(len([s for s in self.sent if '관문 규칙 없음' in s]), 1)
            self.assertIn('시험팀', self.sent[0])
            crawler._TEAM_NEWS['settings'] = None
            ta._quiet(crawler.collect_team_only)
        self.assertEqual(len([s for s in self.sent if '관문 규칙 없음' in s]), 1, '같은 날 두 번째는 안 보낸다')
        self.assertTrue(db.rows('team_candidate_log', url=_nurl(OID_OK, 1)), '후보 기록은 계속(표본 재료)')

    def _dup_db(self, u, title='가로챈 기사 제목입니다'):
        return self._db(news_feed=[{'id': 't1', 'url': u, 'title': title, 'origin': 'team'}],
                        team_candidate_log=[{'team_id': 20, 'url': u, 'title': title, 'seen_at': datetime.now(timezone.utc).isoformat(),
                                             'gate_hit': True, 'saved': True, 'common_dup_at': None}])

    def test_teamdup_counts_only(self):
        """시험 13 — 공통 후보 url이 팀 전용 행과 같으면 teamdup=1, 로그엔 건수만, 후보 기록에 common_dup_at(§12 F2)."""
        self.results = {}
        u = _nurl(OID_OK, 5)
        db = self._dup_db(u)
        crawler._TEAM_NEWS['common_known'] = [u, 'https://x/other']
        with mock.patch.object(crawler, 'sb', db):
            st, out = ta._quiet(crawler.collect_team_only)
        self.assertEqual(st['dup'], 1)
        self.assertIn(' teamdup=1', crawler.teamonly_note())
        self.assertNotIn('가로챈 기사', out, 'Actions 로그엔 제목 없음')
        self.assertTrue(any('가로챈 기사' in s for s in self.sent), '제목은 운영자 봇')
        self.assertIsNotNone(db.rows('team_candidate_log', url=u)[0].get('common_dup_at'), '처음 찾은 시각을 남긴다')

    def test_teamdup_same_url_second_run_no_alert(self):
        """§12 F2 — 같은 url은 두 번째 실행에서 다시 알리지 않고 teamdup도 0(이번에 새로 찍힌 수). 하루 한 번 제한은 없다."""
        self.results = {}
        u, u2 = _nurl(OID_OK, 5), _nurl(OID_OK, 6)
        db = self._dup_db(u)
        db.tables['news_feed'].append({'id': 't2', 'url': u2, 'title': '둘째 가로챈 기사', 'origin': 'team'})
        db.tables['team_candidate_log'].append({'team_id': 20, 'url': u2, 'title': '둘째 가로챈 기사', 'gate_hit': True,
                                                'saved': True, 'seen_at': datetime.now(timezone.utc).isoformat()})
        with mock.patch.object(crawler, 'sb', db):
            crawler._TEAM_NEWS['common_known'] = [u]
            ta._quiet(crawler.collect_team_only)
            first = db.rows('team_candidate_log', url=u)[0]['common_dup_at']
            crawler._TEAM_NEWS.update(settings=None, common_known=[u])
            st, _ = ta._quiet(crawler.collect_team_only)
            self.assertEqual(st['dup'], 0, '이미 찍힌 url — 새로 찍힌 수 0')
            self.assertEqual(db.rows('team_candidate_log', url=u)[0]['common_dup_at'], first, '처음 시각 그대로')
            crawler._TEAM_NEWS.update(settings=None, common_known=[u, u2])
            st, _ = ta._quiet(crawler.collect_team_only)
            self.assertEqual(st['dup'], 1, '같은 날이라도 새 url은 센다')
        dup_msgs = [s for s in self.sent if '공통 후보와 겹침' in s]
        self.assertEqual(len(dup_msgs), 2, '첫 url 한 번 + 새 url 한 번')
        self.assertNotIn('가로챈 기사 제목입니다', dup_msgs[1], '둘째 알림엔 새로 찍힌 것만')
        self.assertIn('둘째 가로챈 기사', dup_msgs[1])

    def test_teamdup_title_match(self):
        """§12 F1 — url은 달라도 제목이 같아 공통 경로가 버린 후보(common_known_titles)도 센다."""
        self.results = {}
        u = _nurl(OID_OK, 5)
        db = self._dup_db(u, title='제목만 같은 가로챔 기사')
        crawler._TEAM_NEWS['common_known'] = []
        crawler._TEAM_NEWS['common_known_titles'] = ['제목만 같은 가로챔 기사', '상관없는 제목']
        with mock.patch.object(crawler, 'sb', db):
            st, out = ta._quiet(crawler.collect_team_only)
        self.assertEqual(st['dup'], 1)
        self.assertNotIn('제목만 같은', out, 'Actions 로그엔 제목 없음')
        self.assertIsNotNone(db.rows('team_candidate_log', url=u)[0].get('common_dup_at'))

    def test_teamdup_title_with_common_row_not_counted(self):
        """§12 F1′ — 같은 제목의 공통 행(또는 지운 기사)이 있으면 팀 전용 행이 없었어도 버려졌을 후보 → teamdup 0·찍힘 없음."""
        self.results = {}
        u = _nurl(OID_OK, 5)
        for extra in ({'news_feed': {'id': 'c1', 'url': 'https://other.example/a', 'title': '같은 제목 받아쓰기 기사', 'origin': None}},
                      {'deleted_news': {'url': 'https://gone.example/a', 'title': '같은 제목 받아쓰기 기사'}}):
            self.sent = []
            db = self._dup_db(u, title='같은 제목 받아쓰기 기사')
            for tbl, row in extra.items():
                db.tables.setdefault(tbl, []).append(row)
            crawler._TEAM_NEWS.update(settings=None, common_known=[], common_known_titles=['같은 제목 받아쓰기 기사'])
            with mock.patch.object(crawler, 'sb', db):
                st, _ = ta._quiet(crawler.collect_team_only)
            self.assertEqual(st['dup'], 0, list(extra))
            self.assertIsNone(db.rows('team_candidate_log', url=u)[0].get('common_dup_at'), list(extra))
            self.assertFalse([s for s in self.sent if '공통 후보와 겹침' in s], list(extra))

    def test_teamdup_title_lookup_only_when_title_hit(self):
        """§12 F1′ — 제목 확인 조회는 제목 일치가 나온 실행에만(url 갈래만 있을 때 deleted_news 조회 0)."""
        self.results = {}
        u = _nurl(OID_OK, 5)
        db = self._dup_db(u)
        crawler._TEAM_NEWS.update(settings=None, common_known=[u], common_known_titles=['상관없는 제목'])
        with mock.patch.object(crawler, 'sb', db):
            st, _ = ta._quiet(crawler.collect_team_only)
        self.assertEqual(st['dup'], 1)
        self.assertFalse([e for e in db.log if e['table'] == 'deleted_news' and any(f[1] == 'title' for f in e['filters'])
                          and '상관없는 제목' in str(e['filters'])])

    def test_main_remembers_title_dropped(self):
        """§12 F1 — main()이 제목으로 버린 후보의 제목을 기억한다(소스 고정)."""
        import inspect
        src = inspect.getsource(crawler.main)
        self.assertIn("_TEAM_NEWS['common_known_titles']", src)
        self.assertIn("it.get('title') in existing_titles", src)

    def test_no_settings_no_dup_query(self):
        db = self._db(team_news_settings=[])
        crawler._TEAM_NEWS['common_known'] = ['https://x/1']
        with mock.patch.object(crawler, 'sb', db):
            ta._quiet(crawler.collect_team_only)
        self.assertEqual([(e['table'], e['op']) for e in db.log], [('team_news_settings', 'select')], '설정 없는 실행 = 조회 1회(I4)')


class TestCatchup(_CollectBase):
    def test_catchup_requeue_only_gate_and_no_alert_marker(self):
        """§6 따라잡기 — 관문 낱말에 걸리는데 지금 판 판정 행이 없는 팀 전용 행에만 대기 행(requested_by = 다시 판정 표시)."""
        self.results = {}
        now = datetime.now(timezone.utc).isoformat()
        u1, u2 = _nurl(OID_OK, 41), _nurl(OID_OK, 42)
        news = [{'id': 'a', 'url': u1, 'title': '관문낱말 따라잡기 기사 하나', 'origin': 'team', 'created_at': now,
                 'screen_text': '', 'summary': '', 'urgency': '참고', 'content': '본문 문장입니다. ' * 40},
                {'id': 'b', 'url': u2, 'title': '요금 기사 따라잡기 대상 아님', 'origin': 'team', 'created_at': now,
                 'screen_text': '', 'summary': '', 'urgency': '참고', 'content': '본문 문장입니다. ' * 40}]
        log = [{'team_id': 20, 'url': u, 'title': 't', 'seen_at': now, 'gate_hit': False, 'saved': True} for u in (u1, u2)]
        db = self._db(news_feed=news, team_candidate_log=log)
        with mock.patch.object(crawler, 'sb', db):
            st, _ = ta._quiet(crawler.collect_team_only)
        rows = db.tables['urgency_rule_verdicts']
        self.assertEqual([(r['news_id'], r['rule_id'], r.get('requested_by')) for r in rows],
                         [('a', 'm20_gate', crawler.SENTENCE_REQUEUE_BY)])
        self.assertEqual(st['catchup'], 1)


# ── 시험 8 — 설정 읽기 실패 → 세트 'retry' ───────────────────────────────────────────────────────
class TestComposeSettingsFail(unittest.TestCase):
    def test_retry(self):
        with mock.patch.dict(crawler._TEAM_NEWS, {'settings': None, 'names': {}, 'settings_failed': False,
                                                 'common_known': [], 'copied_teams': set()}, clear=True), \
                mock.patch.object(crawler, 'sb', ta.FakeDb({}, fail=['team_news_settings'])), \
                mock.patch.object(crawler, 'SENTENCE_DB_RETRY_DELAY_S', 0), \
                mock.patch.object(crawler.time, 'sleep', lambda s: None):
            res, _ = ta._quiet(crawler.compose_grading_set, 20, 1)
        self.assertEqual(res['status'], 'retry')


# ── 시험 17 — G8 ──────────────────────────────────────────────────────────────────────────────
class TestG8(unittest.TestCase):
    def _run(self, subs, fail=()):
        db = ta.FakeDb({'telegram_subscribers': subs}, fail=fail)
        with mock.patch.object(crawler, 'sb', db):
            return ta._quiet(crawler._team_subscriber_count, 7)

    def test_counts(self):
        self.assertEqual(self._run([{'chat_id': 1, 'team_id': 7, 'active': True},
                                    {'chat_id': 2, 'team_id': 7, 'active': False}])[0], 1)
        self.assertEqual(self._run([])[0], 0)
        self.assertIsNone(self._run([], fail=['telegram_subscribers'])[0])

    def test_build_source_branches(self):
        """0명 → 운영자 줄만 / 조회 실패 → 둘 다 / 그 밖 → 큐만(소스 고정 — 동작 시험은 test_team_grading.TestBuild)."""
        import inspect
        src = inspect.getsource(crawler.build_grading_sets)
        self.assertIn('_team_subscriber_count(', src)
        self.assertIn('채점 세트 열림(팀 구독자 없음)', src)
        self.assertIn('구독자 조회 실패 — 큐에도 넣음', src)


# ── 시험 16 — origin 거름 문자열 ──────────────────────────────────────────────────────────────────
class TestOriginGuardsGrading(unittest.TestCase):
    def test_strings(self):
        import inspect
        g = lambda n: inspect.getsource(getattr(crawler, n))
        self.assertIn("sb.table('news_feed').select(_GRADING_POOL_COLS).eq('origin', 'team')", g('_team_only_pool'))
        self.assertIn(".eq('origin', 'team').in_('url', part)", g('_team_dup_check'))
        self.assertIn(".eq('origin', 'team').in_('title', part)", g('_team_dup_check'))
        self.assertIn('_team_only_pool(tid, since)', g('_team_only_catchup'))
        self.assertIn('_team_only_pool(team_id, pool_from)', g('compose_grading_set'))
        with open(os.path.join(_ROOT, 'tools_team_backfill.py'), encoding='utf-8') as f:
            bf = f.read()
        self.assertNotIn("table('news_feed')", bf, '백필 도구는 news_feed를 직접 읽지 않는다(크롤러 함수만)')
        self.assertIn('requested_by=crawler.SENTENCE_REQUEUE_BY', bf)


# ── §12 F3 — 지금 꺼진 관문 규칙을 되살리는 후보도 팀 전용 항목을 판정 계획에 넣는다 ──────────────────────
class TestTrialGateFromSettings(unittest.TestCase):
    def test_plan_includes_team_only_for_disabled_gate(self):
        news = {'a': {'id': 'a', 'title': '관문낱말 팀 전용 기사', 'origin': 'team', 'screen_text': '', 'summary': ''},
                'b': {'id': 'b', 'title': '관문낱말 공통 기사', 'origin': None, 'screen_text': '', 'summary': ''}}
        cand = {k: v for k, v in SET20.items() if k not in ('id', 'team_id', 'sentence_rev')}
        cand.update(rule_id='m20_gate', enabled=True)     # 후보는 rule_id로 기존 규칙을 가리킨다(화면이 지금 꺼진 관문을 되살림)
        t = {'id': 1, 'set_id': 9, 'team_id': 20, 'kind': 'trial', 'candidates': [cand]}
        with mock.patch.dict(crawler._TEAM_NEWS, {'settings': {20: _setting20()}, 'names': {}, 'settings_failed': False,
                                                 'common_known': [], 'common_known_titles': [], 'copied_teams': set()},
                             clear=True), \
                mock.patch.object(crawler, '_URGENCY_RULES', []), \
                mock.patch.object(crawler, '_TEAM_URGENCY_RULES', {20: [WORD20, dict(SET20, sentence='')]}), \
                mock.patch.object(crawler, '_TEAM_RULES_ENABLED', {'m20_word': WORD20}):   # 관문 규칙 문장을 비운 상태(gate0)
            self.assertEqual(crawler.team_gate_rules(20, _setting20()), [], '운영 관문은 비어 있다')
            gate_ids = list((crawler._team_setting(20) or {}).get('gate_rule_ids') or [])
            plan, err = crawler._trial_plan(t, news, ['a', 'b'], gate_ids)
        self.assertEqual(err, '')
        self.assertEqual([sorted(h) for _, _, h in plan], [['a', 'b']], '팀 전용 항목도 계획에 든다(화면 _grEval과 같다)')
        plan0, _ = crawler._trial_plan(t, news, ['a', 'b'], [])
        self.assertEqual([h for _, _, h in plan0], [['b']], '관문 id가 없으면 팀 전용 항목 빠짐(고치기 전 꼴)')

    def test_judge_uses_settings_gate_ids(self):
        import inspect
        src = inspect.getsource(crawler.judge_grading_trials)
        self.assertIn("get('gate_rule_ids')", src)
        self.assertNotIn('team_gate_rules(', src, '판정 계획은 지금 유효한 관문만 넘기지 않는다(§12 F3)')


# ── 시험 18 — 팀 전용 × 관문 아닌 규칙의 대기 행 → AI 0, 닫힘 ────────────────────────────────────────
class TestNonGateRowsClosed(unittest.TestCase):
    def test_source(self):
        import inspect
        src = inspect.getsource(crawler._process_open_sentence_rows)
        self.assertIn('_gate_ids_of(', src)
        self.assertIn('stale', src)


if __name__ == '__main__':
    unittest.main()
