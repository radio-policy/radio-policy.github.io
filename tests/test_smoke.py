# -*- coding: utf-8 -*-
"""
스모크 테스트 (개선⑪) — 표준 라이브러리 unittest만 사용, 네트워크·DB 접근 없음.

실행:
  C:\\Users\\SKTelecom\\AppData\\Local\\Programs\\Python\\Python312\\python.exe -m unittest discover -s tests -v

순수 로직만 검증한다. 무거운 모듈(crawler·morning_briefing·assembly_crawler 등)은
import 시 Supabase 클라이언트를 '생성'하지만 네트워크 호출은 없다 — 그래도 실 자격증명에
의존하지 않도록 아래에서 더미 환경변수를 선점한다(각 모듈의 load_dotenv는 기존 env를
덮어쓰지 않으므로 더미가 유지된다).
"""

import os
import re
import sys
import unittest

SKT_CHIP_TXT = 'SK텔레콤 언급'
from datetime import date, datetime, timedelta
from unittest import mock

# 저장소 루트를 import 경로에 추가 (tests/ 하위에서 discover 실행 대비)
_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if _ROOT not in sys.path:
    sys.path.insert(0, _ROOT)

# 실 DB·API 자격증명 없이도 import 가능하도록 더미 선점 (클라이언트 생성만 되고 접속 없음)
os.environ.setdefault('SUPABASE_URL', 'http://localhost')
os.environ.setdefault('SUPABASE_SERVICE_KEY', 'test-service-key')


class TestLawWatchNormName(unittest.TestCase):
    """① law_watch.norm_name — 가운뎃점 이형 통일 + 공백 정리"""

    def test_norm_name(self):
        import law_watch
        self.assertEqual(law_watch.norm_name('방송통신발전기금 운용ㆍ관리규정'),
                         '방송통신발전기금 운용·관리규정')
        self.assertEqual(law_watch.norm_name('전파법  시행령\t별표'), '전파법 시행령 별표')
        self.assertEqual(law_watch.norm_name('  운용‧관리•규정  '), '운용·관리·규정')


class TestLawWatchAbort(unittest.TestCase):
    """#238 법제처 연속 무응답 API_FAIL_ABORT건이면 감시를 멈추고 heartbeat에 'aborted=1' + 종료 코드 1,
    law_crawl.yml guard는 그 표시를 보면 예비 실행을 건너뛰지 않는다. 가짜 DB·API로 main()을 돌린다(네트워크 0)."""

    def _run(self, responder, n_docs=12):
        import contextlib, io
        import law_watch
        docs = {f'시험법{k:02d}(법률)(제1호)(20260101).pdf': '법률' for k in range(n_docs)}
        calls, notes = [], []

        def fake_search(query, target, ef=False):
            calls.append(query)
            return responder(query)

        class _Q:
            def __getattr__(self, _):
                return lambda *a, **k: self
            data = []

        fake_sb = mock.Mock()
        fake_sb.table.return_value = _Q()
        with mock.patch.object(law_watch, 'SB_URL', 'x'), mock.patch.object(law_watch, 'SB_KEY', 'x'), \
                mock.patch.object(law_watch, 'OC_KEY', 'x'), \
                mock.patch.object(law_watch.sb_client, 'make_client', lambda *a: fake_sb), \
                mock.patch.object(law_watch.sb_client, 'heartbeat', lambda sb, key, note: notes.append((key, note))), \
                mock.patch.object(law_watch, 'fetch_all_doc_rows', lambda sb: docs), \
                mock.patch.object(law_watch, 'load_detected_pending', lambda sb: {}), \
                mock.patch.object(law_watch, 'flush_watch', lambda sb, buf: buf.clear()), \
                mock.patch.object(law_watch, 'drf_law_search', fake_search), \
                mock.patch.object(law_watch.time, 'sleep', lambda s: None), \
                mock.patch.object(sys, 'argv', ['law_watch.py', '--no-notify']), \
                contextlib.redirect_stdout(io.StringIO()):
            code = 0
            try:
                law_watch.main()
            except SystemExit as e:
                code = e.code
        return calls, notes, code

    def test_consecutive_failures_abort(self):
        import law_watch
        calls, notes, code = self._run(lambda q: None)
        self.assertEqual(len(calls), law_watch.API_FAIL_ABORT)          # 5건째에서 멈춤
        self.assertEqual(code, 1)
        self.assertEqual(notes[0][0], 'last_law_watch_run')
        self.assertIn(f'apifail={law_watch.API_FAIL_ABORT} aborted=1 skipped={12 - law_watch.API_FAIL_ABORT}', notes[0][1])

    def test_response_resets_counter(self):
        # 4건마다 한 번 응답(결과 0건 = 응답은 옴)하면 연속이 5에 못 닿아 끝까지 돈다
        resp = {f'시험법{k:02d}' for k in range(0, 12, 4)}
        calls, notes, code = self._run(lambda q: [] if q in resp else None)
        self.assertEqual(len(calls), 12)
        self.assertIn(code, (0, None))
        self.assertIn('apifail=9', notes[0][1])
        self.assertNotIn('aborted', notes[0][1])

    def test_guard_reads_aborted_marker(self):
        with open(os.path.join(_ROOT, '.github', 'workflows', 'law_crawl.yml'), encoding='utf-8') as f:
            yml = f.read()
        guard = yml[yml.index('  guard:'):yml.index('  crawl:')]
        self.assertIn('select=updated_at,note', guard)
        self.assertIn('"aborted=" in', guard)


class TestLawWatchRenameById(unittest.TestCase):
    """#333 법제처가 법령 이름만 바꾸면(ID 그대로) 이름 대조가 실패해 '미매칭'으로 멈췄다(2026-10, 3건 한 달 넘게).
    이름으로 못 찾으면 등재 때 받은 법령ID로 찾고, 새 이름을 law_name으로 넘긴다. 새로 미매칭이 된 날은 알린다."""

    OLD = '전기통신금융사기 피해 방지 및 피해금 환급에 관한 특별법'
    NEW = '전기통신금융사기 피해 방지 및 피해자산 환급에 관한 특별법'

    def _row(self, name, law_id, no, enf):
        return {'법령명한글': name, '법령ID': law_id, '공포번호': no, '시행일자': enf, '법령일련번호': no + '0'}

    def test_pick_by_id(self):
        import law_watch
        rows = [self._row(self.NEW, '011359', '22047', '20261002'),
                self._row(self.NEW + ' 시행령', '011448', '36729', '20261001'),
                self._row(self.NEW, '011359', '22100', '20270101')]      # 시행예정본 — 현행이 아님
        self.assertIsNone(law_watch.pick_exact(rows, self.OLD))               # 이름으로는 못 찾는다
        hit = law_watch.pick_by_id(rows, '11359', today='20261101')           # 앞자리 0 무시
        self.assertEqual(hit['공포번호'], '22047')
        self.assertEqual(law_watch.pick_by_id(rows, '011448', today='20261101')['공포번호'], '36729')
        self.assertIsNone(law_watch.pick_by_id(rows, None))
        self.assertIsNone(law_watch.pick_by_id(rows, '999'))
        adm = [{'행정규칙명': '방송미디어통신위원회 재정 및 알선 등에 관한 고시', '행정규칙ID': '2067305',
                '발령번호': '2026-26', '시행일자': '20260910'}]
        self.assertEqual(law_watch.pick_by_id(adm, '2067305')['발령번호'], '2026-26')

    def _run(self, prev_row, responder):
        import contextlib, io
        import law_watch
        doc = prev_row['doc_name']
        written, sent = [], []

        class _Q:
            def __init__(self, data):
                self.data = data

            def __getattr__(self, _):
                return lambda *a, **k: self

        fake_sb = mock.Mock()
        fake_sb.table.side_effect = lambda name: _Q([prev_row] if name == 'law_watch' else [])
        with mock.patch.object(law_watch, 'SB_URL', 'x'), mock.patch.object(law_watch, 'SB_KEY', 'x'), \
                mock.patch.object(law_watch, 'OC_KEY', 'x'), \
                mock.patch.object(law_watch.sb_client, 'make_client', lambda *a: fake_sb), \
                mock.patch.object(law_watch.sb_client, 'heartbeat', lambda *a: None), \
                mock.patch.object(law_watch, 'fetch_all_doc_rows', lambda sb: {doc: '법령'}), \
                mock.patch.object(law_watch, 'load_detected_pending', lambda sb: {}), \
                mock.patch.object(law_watch, 'find_pending_rows', lambda *a, **k: []), \
                mock.patch.object(law_watch, 'retire_pending', lambda *a, **k: None), \
                mock.patch.object(law_watch, 'flush_watch', lambda sb, buf: (written.extend(buf), buf.clear())), \
                mock.patch.object(law_watch, 'drf_law_search', lambda q, t, ef=False: responder(q)), \
                mock.patch.object(law_watch, 'notify', lambda lines: sent.append('\n'.join(lines))), \
                mock.patch.object(law_watch.time, 'sleep', lambda s: None), \
                mock.patch.object(sys, 'argv', ['law_watch.py']), \
                contextlib.redirect_stdout(io.StringIO()):
            law_watch.main()
        return written, sent

    def test_main_renamed_goes_outdated_with_new_name(self):
        doc = f'{self.OLD}(법률)(제21909호)(20260908)'
        prev = {'doc_name': doc, 'law_id': '011359', 'watch_status': 'unmatched'}
        written, sent = self._run(prev, lambda q: [self._row(self.NEW, '011359', '22047', '20261002')])
        rec = [r for r in written if r['doc_name'] == doc][0]
        self.assertEqual(rec['law_name'], self.NEW)              # law_sync가 이 이름으로 새 판을 받는다
        self.assertEqual((rec['watch_status'], rec['sync_status']), ('watching', 'outdated'))
        self.assertIn('명칭 변경', rec['note'])                  # 옛 「못 찾음」 note를 덮어쓴다
        self.assertIn('법제처 명칭 변경 1건', sent[0])

    def test_main_new_unmatched_alerts_once(self):
        doc = '없는법(법률)(제1호)(20260101)'
        w1, s1 = self._run({'doc_name': doc, 'law_id': '1', 'watch_status': 'watching'}, lambda q: [])
        self.assertEqual(w1[0]['watch_status'], 'unmatched')
        self.assertIn('법제처에서 못 찾음 1건', s1[0])
        w2, s2 = self._run({'doc_name': doc, 'law_id': '1', 'watch_status': 'unmatched'}, lambda q: [])
        self.assertEqual(s2, [])                                  # 이미 미매칭이던 문서는 다시 알리지 않는다


class TestLawDiffArticles(unittest.TestCase):
    """② law_diff_gen.diff_articles — 조문 3분류(modified/added/deleted)"""

    def test_three_way_classification(self):
        import law_diff_gen
        base = {
            '1조': {'article_no': '제1조(목적)', 'text': '제1조(목적) 이 법은 전파의 이용을 정한다.'},
            '2조': {'article_no': '제2조(정의)', 'text': '제2조(정의) 기존 정의 문안.'},
            '3조': {'article_no': '제3조(적용)', 'text': '제3조(적용) 삭제될 조문.'},
            '4조': {'article_no': '제4조', 'text': '제4조 공백만  다른 조문.'},
        }
        new = {
            '1조': {'article_no': '제1조(목적)', 'text': '제1조(목적) 이 법은 전파의 이용을 정한다.'},
            '2조': {'article_no': '제2조(정의)', 'text': '제2조(정의) 개정된 정의 문안.'},
            '4조': {'article_no': '제4조', 'text': '제4조 공백만 다른  조문.'},   # 공백 차이 → 무변경
            '5조': {'article_no': '제5조(신설)', 'text': '제5조(신설) 새로 들어온 조문.'},
            '6조': {'article_no': '제6조', 'text': '제6조 삭제'},               # 새 판의 삭제 표식
        }
        changes = law_diff_gen.diff_articles(base, new)
        by_key = {c['key']: c for c in changes}
        self.assertEqual(set(by_key), {'2조', '3조', '5조', '6조'})
        self.assertEqual(by_key['2조']['change'], 'modified')
        self.assertEqual(by_key['3조']['change'], 'deleted')
        self.assertEqual(by_key['3조']['after'], '')
        self.assertEqual(by_key['5조']['change'], 'added')
        self.assertEqual(by_key['5조']['before'], '')
        self.assertEqual(by_key['6조']['change'], 'deleted')
        # 정렬(_key_sort)이 조번호 숫자순인지
        self.assertEqual([c['key'] for c in changes], ['2조', '3조', '5조', '6조'])


class TestPressChunking(unittest.TestCase):
    """③ press_ingest._chunk_text — 700자 무겹침 분할·이어붙임 복원 왕복"""

    def test_round_trip_no_overlap(self):
        from press_ingest import _chunk_text, CHUNK_SIZE
        self.assertEqual(CHUNK_SIZE, 700)
        lines = ['%03d번째 줄 — 보도자료 본문 테스트 %s' % (i, '가' * (i % 40)) for i in range(120)]
        text = '\n'.join(lines)
        chunks = _chunk_text(text)
        self.assertGreater(len(chunks), 1)
        for c in chunks:
            self.assertLessEqual(len(c), CHUNK_SIZE)
        # 무겹침·무손실: 이어붙이면 원문 복원 (대시보드가 청크를 이어붙여 원문 복원하는 전제)
        self.assertEqual(''.join(chunks), text)

    def test_short_text_single_chunk(self):
        from press_ingest import _chunk_text
        self.assertEqual(_chunk_text('짧은 본문'), ['짧은 본문'])

    def test_derive_chunk_dates(self):
        """③-2 발표일 유도(#155-보론2) — 헤더는 첫 조각에만, 뒤 조각은 이어받고, 프리앰블은 비움"""
        from press_ingest import derive_chunk_dates, ymd6_to_ymd8
        self.assertEqual(ymd6_to_ymd8('260324'), '20260324')
        self.assertEqual(ymd6_to_ymd8('2603'), '')
        chunks = [
            (0, '# 과기정통부 보도자료 2026\n프리앰블'),
            (1, '## 260310 첫 자료\n본문 1'),
            (2, '본문 1 이어짐\n\n(원문: http://a)\n\n## 260324 둘째 자료\n\n본문 2'),
            (3, '본문 2 이어짐'),
            (4, '본문 2 끝 (원문: http://b)'),
        ]
        self.assertEqual(derive_chunk_dates(chunks),
                         {1: '20260310', 2: '20260324', 3: '20260324', 4: '20260324'})
        # 순서가 섞여 들어와도 chunk_index 순으로 판단
        self.assertEqual(derive_chunk_dates(list(reversed(chunks)))[3], '20260324')


class TestCrawlerKeywordMatching(unittest.TestCase):
    """④ crawler 키워드 매칭 — '전파간섭' 매치, '이혼신고' 비매치 (지침: '혼신' 금지)"""

    def test_keyword_match(self):
        import crawler
        matched = any(k in '해상 전파간섭 신고 급증' for k in crawler.RADIO_KEYWORDS)
        self.assertTrue(matched)
        false_positive = any(k in '이혼신고 절차 간소화 추진' for k in crawler.RADIO_KEYWORDS)
        self.assertFalse(false_positive)
        # '이혼신고' 오탐의 원인이던 '혼신'은 키워드로 두지 않는다 (지침 가드레일)
        self.assertNotIn('혼신', crawler.RADIO_KEYWORDS)
        self.assertNotIn('혼신', crawler.NEWS_SEARCH_KEYWORDS)


class TestExcludeKeywordsFallbackOnly(unittest.TestCase):
    """#235 제외 낱말(EXCLUDE_KEYWORDS)은 AI 선별 앞에서 걸지 않고 키워드 폴백(AI가 죽었을 때)에서만.
    스포츠 오인 차단(is_sports_noise)은 수집 단계에 그대로. 네트워크 0 — requests.get을 가짜로 바꾼다."""

    def test_keyword_fallback_applies_exclude(self):
        import crawler
        kr = crawler._keyword_relevant
        self.assertTrue(kr({'title': '과기정통부, 5G 주파수 추가 할당 계획 발표'}))
        self.assertFalse(kr({'title': '김하성 5G 연속 안타 행진'}))      # RADIO + EXCLUDE('안타') → 폴백에서는 제외(종전과 같음)
        self.assertFalse(kr({'title': '추석 연휴 귀성길 교통 정보'}))     # RADIO 없음
        self.assertFalse(kr({'title': None}))

    def test_naver_path_passes_exclude_words_to_ai(self):
        import crawler

        class _Resp:
            def __init__(self, items):
                self._items = items

            def raise_for_status(self):
                pass

            def json(self):
                return {'items': self._items}

        pub = 'Mon, 21 Sep 2026 10:00:00 +0900'
        arts = [
            {'title': '국힘, 방미통위 상임위원에…또 후보 추천', 'link': 'https://n.news.naver.com/a/1',
             'originallink': 'https://example.com/1', 'description': '요약', 'pubDate': pub},
            {'title': '김하성, 6G 연속 무안타 침묵', 'link': 'https://n.news.naver.com/a/2',
             'originallink': 'https://example.com/2', 'description': '요약', 'pubDate': pub},
        ]
        with mock.patch.object(crawler, 'NAVER_CLIENT_ID', 'x'), \
                mock.patch.object(crawler, 'NAVER_CLIENT_SECRET', 'y'), \
                mock.patch.object(crawler, 'NEWS_SEARCH_KEYWORDS', ['방미통위']), \
                mock.patch.object(crawler.requests, 'get', lambda *a, **k: _Resp(arts)), \
                mock.patch.object(crawler.time, 'sleep', lambda s: None):
            items, fails = crawler.crawl_naver_news()
        titles = [i['title'] for i in items]
        self.assertIn('국힘, 방미통위 상임위원에…또 후보 추천', titles)   # '후보' — 이제 AI 판정으로 넘어간다
        self.assertNotIn('김하성, 6G 연속 무안타 침묵', titles)           # 3G/6G+기록어 — is_sports_noise가 계속 막는다
        self.assertEqual(fails, 0)

    def test_collect_functions_do_not_use_exclude(self):
        import inspect
        import crawler
        for fn in (crawler.crawl_naver_news, crawler.crawl_google_news_rss):
            code = '\n'.join(ln for ln in inspect.getsource(fn).splitlines() if not ln.strip().startswith('#'))
            self.assertNotIn('EXCLUDE_KEYWORDS', code, fn.__name__)

    def test_screen_judges_exclude_titles_and_logs_pass(self):
        """제외 낱말 제목도 AI 판정에 들어가고, 통과하면 '[선별] 제외 낱말 포함 통과' 로그가 남는다.
        AI가 죽은 배치(None)는 키워드 폴백 — 제외 낱말 제목은 종전처럼 떨어진다."""
        import io
        import contextlib
        import crawler
        seen = []

        def fake_batch(client, criteria, batch):
            seen.extend(it['title'] for it in batch)
            return {1: {'tags': [], 'event': '', 'urgency': ''}}     # 첫 기사만 관련

        items = [{'title': '국힘, 방미통위 상임위원에…또 후보 추천', 'url': 'u1', '_screen_text': '요약'},
                 {'title': '김하성 5G 연속 안타 행진', 'url': 'u2', '_screen_text': '요약'}]
        buf = io.StringIO()
        with mock.patch.object(crawler, 'ANTHROPIC_API_KEY', 'x'), \
                mock.patch.object(crawler, 'load_news_criteria', lambda: '기준'), \
                mock.patch.object(crawler.anthropic, 'Anthropic', lambda api_key=None: object()), \
                mock.patch.object(crawler, '_load_screen_cache', lambda h, urls: {}), \
                mock.patch.object(crawler, '_save_screen_cache', lambda rows: None), \
                mock.patch.object(crawler, '_screen_batch_haiku', fake_batch), \
                mock.patch.object(crawler, '_screen_shadow_until', lambda: None), \
                contextlib.redirect_stdout(buf):
            passed = crawler.screen_news_items([dict(i) for i in items])
        self.assertEqual(seen, [i['title'] for i in items])            # 둘 다 AI가 봤다
        self.assertEqual([p['title'] for p in passed], [items[0]['title']])
        self.assertIn('[선별] 제외 낱말 포함 통과 1건', buf.getvalue())
        # AI 배치 실패 → 키워드 폴백: RADIO('5G') + EXCLUDE('안타') 제목은 떨어진다(종전과 같음)
        with mock.patch.object(crawler, 'ANTHROPIC_API_KEY', 'x'), \
                mock.patch.object(crawler, 'load_news_criteria', lambda: '기준'), \
                mock.patch.object(crawler.anthropic, 'Anthropic', lambda api_key=None: object()), \
                mock.patch.object(crawler, '_load_screen_cache', lambda h, urls: {}), \
                mock.patch.object(crawler, '_save_screen_cache', lambda rows: None), \
                mock.patch.object(crawler, '_screen_batch_haiku', lambda c, cr, b: None), \
                mock.patch.object(crawler, '_screen_shadow_until', lambda: None), \
                contextlib.redirect_stdout(io.StringIO()):
            passed = crawler.screen_news_items([dict(i) for i in items])
        self.assertEqual(passed, [])


class TestIssuemapOriginMarker(unittest.TestCase):
    """#236 이슈맵 보강 옛 기사 표시(news_feed.origin='issuemap') — 넣는 곳은 표시를 채우고, created_at으로
    '새 기사'를 고르는 곳은 표시된 기사를 뺀다. 코드 문자열 검사(네트워크 0 — term_extract는 import 시 키를 요구)."""

    def _src(self, rel):
        with open(os.path.join(_ROOT, rel), encoding='utf-8') as f:
            return f.read()

    def test_insert_path_sets_origin_and_recent_guard(self):
        src = self._src('supabase/functions/news-archive-search/index.ts')
        self.assertIn("origin: 'issuemap'", src)
        self.assertIn('c.date > recentCut', src)       # 최근 3일 기사는 넣지 않는다(크롤러 몫)

    def test_dashboard_delete_records_news_id(self):
        """#239: 대시보드 삭제가 지운 기사 목록에 기사 id도 적는다 — 사내 반입이 url 대신 id로 사내 사본을 지운다."""
        src = self._src('app.js')
        i = src.index('async function deleteNewsItem')
        body = src[i:i + 1500]
        self.assertIn("from('deleted_news').insert({ url: n.url || null, title: n.title || null, news_id: n.id || null })", body)

    def test_deleted_list_is_paged(self):
        """#237: 지운 기사 목록을 페이지 없이 한 번에 받으면 1,000행에서 잘려 지운 기사가 이슈로 되살아난다."""
        src = self._src('supabase/functions/news-archive-search/index.ts')
        self.assertIn(".from('deleted_news').select('id,url').order('id').range(", src)
        self.assertNotIn(".from('deleted_news').select('url')", src)

    def test_created_at_consumers_exclude_marker(self):
        import inspect
        import crawler
        self.assertIn(".is_('origin', 'null')", inspect.getsource(crawler.suppress_repeat_alerts))
        self.assertIn(".is_('origin', 'null')", self._src('term_extract.py'))
        self.assertIn(".is_('origin', 'null')", self._src('tools_urgency_rules_backfill.py'))
        tw = self._src('supabase/functions/telegram-webhook/index.ts')
        i = tw.index('async function sendMoreNews')
        self.assertIn(".is('origin', null)", tw[i:i + 2500])
        hw = self._src('health_watchdog.py')
        self.assertIn('select=created_at&origin=is.null', hw)      # 수집 점검
        self.assertIn('UNMARKED_OLD_MIN', hw)                       # 표시 없는 옛 기사 유입 감시
        self.assertIn("sb.from('news_feed').select('created_at').is('origin', null)", self._src('app.js'))
        fn = self._src('docs/db_baseline/20_functions.sql')
        j = fn.index('FUNCTION public.check_news_health()')
        # #29x(10-10)부터 search_path '' — 표 이름이 public. 으로 한정된다
        self.assertRegex(fn[j:j + 1500], r'FROM (public\.)?news_feed WHERE origin IS NULL')
        # Fable 재검토(2026-09-27) 전수 조사에서 더 찾은 두 곳 — 브리핑 해외 동향(created_at 24h)·긴급도 감사 도구(30일 표본)
        mb = self._src('morning_briefing.py')
        i = mb.index('def fetch_overseas_items')
        self.assertIn(".is_('origin', 'null')", mb[i:i + 900])
        ua = self._src('tools_urgency_audit.py')
        i = ua.index('def load_all')
        self.assertIn(".is_('origin', 'null')", ua[i:i + 900])


class TestNotifySplit(unittest.TestCase):
    """⑤ notify 분할 로직 — 4096 초과 텍스트의 조각 수·무손실 + env 미설정 False"""

    def test_split_long_text(self):
        import notify
        text = '\n'.join('line %03d ' % i + 'x' * 90 for i in range(60))  # 약 6,000자
        self.assertGreater(len(text), 4096)
        chunks = notify.split_message(text)
        self.assertGreaterEqual(len(chunks), 2)
        for c in chunks:
            self.assertLessEqual(len(c), notify.SPLIT_LIMIT)
        self.assertEqual('\n'.join(chunks), text)   # 개행 경계 분할 → 무손실

    def test_split_short_and_empty(self):
        import notify
        self.assertEqual(notify.split_message('짧은 알림'), ['짧은 알림'])
        self.assertEqual(notify.split_message(''), [])

    def test_send_without_env_returns_false(self):
        import notify
        with mock.patch.dict(os.environ, {'TELEGRAM_BOT_TOKEN': '', 'TELEGRAM_CHAT_ID': ''}):
            self.assertFalse(notify.send_telegram('테스트'))   # 네트워크 접근 전에 False


class TestMorningBriefingAssemblySection(unittest.TestCase):
    """⑥ morning_briefing._format_assembly_section — 국회 법안 동향 섹션 포맷"""

    def test_format(self):
        import morning_briefing as mb
        today = datetime.now(mb.KST).date()
        nd = (today + timedelta(days=3)).strftime('%Y-%m-%d')
        items = {
            'new': [{'bill_name': '전파법 일부개정법률안', 'proposer': '홍길동의원 등 10인'}],
            'changed': [{'bill_name': '전기통신사업법 일부개정법률안',
                         'prev_proc_result': '접수', 'proc_result': '소관위 심사중'}],
            'deadline': [{'bill_name': '정보통신망법 일부개정법률안',
                          'notice_end_dt': nd, 'notice_url': 'https://pal.assembly.go.kr/x'}],
        }
        out = mb._format_assembly_section(items)
        lines = out.split('\n')
        self.assertEqual(lines[0], '🏛️ [국회 법안 동향]')
        self.assertIn('• [신규 발의] 전파법 일부개정법률안 — 홍길동의원 등 10인', lines)
        self.assertIn('• [처리 변경] 전기통신사업법 일부개정법률안: 접수 → 소관위 심사중', lines)
        self.assertIn('• [의견등록 ~%s (D-3)] 정보통신망법 일부개정법률안' % nd[5:], lines)
        self.assertIn('  🔗 https://pal.assembly.go.kr/x', lines)

    def test_changed_cap_and_noise_filter(self):
        # 2026-09-04 06:00 브리핑에 백필 442건이 쏟아진 사고(#122-보론): '소관위 회부' 전이는 빼고, 상한을 넘으면 접는다
        import morning_briefing as mb
        changed = [{'bill_name': f'법안{i}', 'prev_proc_result': '접수', 'proc_result': '소관위 심사중'} for i in range(30)]
        changed += [{'bill_name': '잡음', 'prev_proc_result': '접수', 'proc_result': '소관위 회부'}]
        out = mb._format_assembly_section({'new': [], 'changed': changed, 'deadline': []})
        lines = out.split('\n')
        shown = [l for l in lines if l.startswith('• [처리 변경]')]
        self.assertEqual(len(shown), mb.CHANGED_MAX_LINES)
        self.assertNotIn('• [처리 변경] 잡음: 접수 → 소관위 회부', lines)
        self.assertIn(f'  … 처리 변경 외 {30 - mb.CHANGED_MAX_LINES}건 (대시보드 국회 법안 탭)', lines)


class TestProposedLawName(unittest.TestCase):
    """⑦ law_diff_gen._proposed_law_name — 예고 제목에서 법령명 추출"""

    def test_extract(self):
        import law_diff_gen
        self.assertEqual(
            law_diff_gen._proposed_law_name(
                '(과기정통부 공고 제2026-780호) 전파법 시행규칙 일부개정령안 입법예고'),
            '전파법 시행규칙')
        self.assertEqual(
            law_diff_gen._proposed_law_name('전기통신사업법 일부개정법률안 입법예고'),
            '전기통신사업법')

    def test_no_match(self):
        import law_diff_gen
        self.assertIsNone(law_diff_gen._proposed_law_name('2026년 주파수 공급 계획 발표'))
        self.assertIsNone(law_diff_gen._proposed_law_name(''))
        self.assertIsNone(law_diff_gen._proposed_law_name(None))


class TestDaysToDeadline(unittest.TestCase):
    """⑧ assembly_crawler._days_to_deadline — 잔여 일수 계산·실패 시 None"""

    def test_days(self):
        from assembly_crawler import _days_to_deadline
        today = date(2026, 8, 2)
        self.assertEqual(_days_to_deadline('2026-08-05', today), 3)
        self.assertEqual(_days_to_deadline('2026-08-02', today), 0)
        self.assertEqual(_days_to_deadline('2026-07-30', today), -3)

    def test_invalid(self):
        from assembly_crawler import _days_to_deadline
        today = date(2026, 8, 2)
        self.assertIsNone(_days_to_deadline('20260805', today))
        self.assertIsNone(_days_to_deadline('', today))
        self.assertIsNone(_days_to_deadline(None, today))


class TestEmbedUtilValidation(unittest.TestCase):
    """⑨ embed_util 입력 검증 — 네트워크 없이 도달 가능한 부분만"""

    def test_empty_list_returns_empty(self):
        import embed_util
        self.assertEqual(embed_util.get_embeddings([]), [])   # 키 검사·네트워크 전에 반환

    def test_invalid_inputs_raise(self):
        import embed_util
        with self.assertRaises(ValueError):
            embed_util.get_embeddings('문자열 하나')            # 리스트가 아님
        with self.assertRaises(ValueError):
            embed_util.get_embeddings(None)
        with self.assertRaises(ValueError):
            embed_util.get_embeddings(['정상', 123])           # 비문자열 원소

    def test_missing_api_key_raises(self):
        import embed_util
        with mock.patch.dict(os.environ, {'VOYAGE_API_KEY': ''}):
            with self.assertRaises(RuntimeError):
                embed_util.get_embeddings(['텍스트'])          # 네트워크 접근 전에 실패


class TestSbClientHttp11(unittest.TestCase):
    """⑩ sb_client.make_client — HTTP/1.1 강제(HTTP/2 미사용) + 재시도 transport 확인"""

    def test_transport_forces_http11(self):
        import httpx
        import sb_client
        captured = {}

        def fake_create_client(url, key, options=None):
            captured['options'] = options
            return object()

        with mock.patch.object(sb_client, 'create_client', fake_create_client):
            sb_client.make_client('http://localhost', 'test-key')

        http_client = captured['options'].httpx_client
        self.assertIsInstance(http_client, httpx.Client)
        transport = http_client._transport
        # HTTPTransport 기본 http2=False → HTTP/1.1 (Server disconnected 버그 회피의 핵심)
        self.assertIsInstance(transport, httpx.HTTPTransport)
        pool = getattr(transport, '_pool', None)
        self.assertIsNotNone(pool)
        self.assertFalse(getattr(pool, '_http2', False))      # HTTP/2 미사용
        self.assertEqual(getattr(pool, '_retries', 3), 3)     # 재시도 3회


class TestSharedHeartbeatAndRetry(unittest.TestCase):
    """#217 — heartbeat·재시도 공용화(개선안 §4-2-12 단계 C). 복사본이 14개 파일 16곳까지 늘었던 것을
    구조로 막는다: system_health 쓰기는 sb_client.heartbeat 한 곳에서만."""

    def test_no_heartbeat_copies(self):
        pat = re.compile(r"""table\(\s*['"]system_health['"]\s*\)\s*\.\s*upsert""")
        offenders = []
        for name in sorted(os.listdir(_ROOT)):
            if not name.endswith('.py') or name == 'sb_client.py':
                continue
            with open(os.path.join(_ROOT, name), encoding='utf-8', errors='replace') as f:
                if pat.search(f.read()):
                    offenders.append(name)
        self.assertEqual(offenders, [],
                         'system_health 는 sb_client.heartbeat(sb, key, note)로만 쓴다 — 복사본 금지 (#217)')

    def test_heartbeat_fail_open(self):
        import sb_client

        class Boom:
            def table(self, *_a, **_k):
                raise RuntimeError('db down')
        sb_client.heartbeat(Boom(), 'last_x_run', 'n=1')   # 예외가 새어 나오면 실패

    def test_with_retry(self):
        import retry_util
        calls = []

        class Resp:
            def __init__(self, ok): self.ok = ok
            def raise_for_status(self):
                if not self.ok:
                    raise RuntimeError('503')

        seq = [Resp(False), Resp(True)]
        with mock.patch.object(retry_util.time, 'sleep', lambda s: calls.append(s)):
            r = retry_util.with_retry(lambda: seq.pop(0), retries=3, delay=5)
        self.assertTrue(r.ok)                 # raise_for_status 실패도 재시도 대상
        self.assertEqual(calls, [5])

        calls.clear()
        with mock.patch.object(retry_util.time, 'sleep', lambda s: calls.append(s)):
            with self.assertRaises(ValueError):
                retry_util.with_retry(lambda: (_ for _ in ()).throw(ValueError('x')), retries=3, delay=2)
        self.assertEqual(calls, [2, 2])       # 3회 시도, 사이 2번 대기, 마지막은 그대로 raise

        self.assertEqual(retry_util.with_retry(lambda: {'a': 1}), {'a': 1})   # 응답이 아닌 값은 그대로


class TestMinutesDigest(unittest.TestCase):
    """⑪ subscriber_notify.format_minutes_digest — 과방위 회의록 다이제스트 순수 포맷터

    검증 축: 이스케이프, 그룹 순서·줄 배분(10줄 상한), SKT 칩, 예산(3500 절단 회피·태그 무손상),
    발송 측 mergeQueueBlocks 오병합 방지(`N. ` 줄 금지).
    """

    URL = 'https://record.assembly.go.kr/assembly/viewer/minutes/xml.do?id=56569&type=view'
    TITLE = '제3차 (전기통신사업법 <개정> & 방송법)'
    SUMMARY = '주파수 공급 & 요금 인하를 놓고 여야 질의 집중'
    _RE_NAME_ONLY = re.compile(r'^· <b>[^<>]+</b>$')      # 직위 없는 발언자 줄

    @staticmethod
    def _rows():
        rows = []
        seq = 0
        # 주파수 6건 (그중 1건은 SKT 칩 동반), 요금 4건, AI 2건 — chunk_seq는 서로 섞어 넣는다
        spec = [('주파수', 6), ('요금', 4), ('AI', 2)]
        pools = {t: n for t, n in spec}
        while any(pools.values()):
            for t, _ in spec:
                if pools[t] <= 0:
                    continue
                seq += 1
                pools[t] -= 1
                topic = t
                speaker = f'{t}위원{seq}'
                if t == '주파수' and pools[t] == 3:      # 주파수 3번째 행에 칩 부착
                    topic = '주파수, SK텔레콤 언급'
                    speaker = '칩위원'
                rows.append({'speaker': speaker,
                             'position': '위원' if seq % 2 else None,
                             'topic': topic,
                             'summary': f'{t} 관련 발언 요지 {seq} & 근거 설명',
                             'chunk_seq': seq})
        # 요지 없는 행은 무시되어야 한다
        rows.append({'speaker': '무요지', 'position': None, 'topic': '주파수',
                     'summary': None, 'chunk_seq': 99})
        return rows

    def _digest(self, **kw):
        from subscriber_notify import format_minutes_digest
        args = dict(meeting_date='2026-04-28', title=self.TITLE, summary=self.SUMMARY,
                    sp_rows=self._rows(), url=self.URL)
        args.update(kw)
        return format_minutes_digest(**args)

    @staticmethod
    def _bullets(out):
        """발언자 줄(2026-09-22 개편: 발언자 줄과 요지 줄이 분리됐다)."""
        return [ln for ln in out.split('\n') if ln.startswith('· ')]

    @staticmethod
    def _bodies(out):
        lines = out.split('\n')
        return [lines[i + 1] for i, ln in enumerate(lines) if ln.startswith('· ')]

    @staticmethod
    def _headings(out):
        return [ln for ln in out.split('\n') if ln.startswith('🔹 ')]

    def test_header_and_escaping(self):
        out = self._digest()
        lines = out.split('\n')
        # 회의명과 안건은 서로 다른 줄 — 굵은 첫 줄이 길어지지 않게(2026-09-22)
        self.assertEqual(lines[0], '🏛️ <b>과방위 회의록 · 4/28 제3차</b>')
        self.assertEqual(lines[1], '<i>전기통신사업법 &lt;개정&gt; &amp; 방송법</i>')
        self.assertNotIn('<개정>', out)
        self.assertEqual(lines[2],
                         '<blockquote>주파수 공급 &amp; 요금 인하를 놓고 여야 질의 집중</blockquote>')

    def test_line_allocation_and_groups(self):
        from subscriber_notify import DASHBOARD_URL
        out = self._digest()
        bullets = self._bullets(out)
        self.assertEqual(len(bullets), 10)               # 기본 max_lines
        self.assertIn('… 외 2건', out)                    # 유효 12건 − 표시 10건
        heads = self._headings(out)
        # 최다 그룹이 먼저. 소제목에 그룹 전체 건수를 단다. 'AI'는 '인공지능'으로 합친다(_GROUP_ALIAS)
        self.assertEqual(heads, ['🔹 <b>주파수</b> <i>6건</i>', '🔹 <b>요금</b> <i>4건</i>',
                                 '🔹 <b>인공지능</b> <i>2건</i>'])
        # 그룹 안 정렬은 chunk_seq 순
        seqs = [int(ln.rsplit('요지 ', 1)[1].split(' ')[0]) for ln in self._bodies(out)[:6]]
        self.assertEqual(seqs, sorted(seqs))
        # 링크
        self.assertIn(f'<a href="{self.URL.replace("&", "&amp;")}">원문</a>', out)
        self.assertIn('&amp;type=view', out)
        self.assertIn(DASHBOARD_URL, out)
        # 발송 측 병합 규칙에 걸리는 `N. ` 줄이 없어야 한다
        for ln in out.split('\n'):
            self.assertNotRegex(ln, r'^\d+\.\s')
        self.assertLess(len(out), 2600)

    def test_skt_chip_row_and_flag(self):
        out = self._digest()
        chip_lines = [ln for ln in self._bullets(out) if '칩위원' in ln]
        self.assertEqual(len(chip_lines), 1)
        self.assertTrue(chip_lines[0].startswith('· 🔶 <b>칩위원</b>'))   # 표식이 줄머리에
        self.assertIn(SKT_CHIP_TXT, chip_lines[0])
        # 다른 줄엔 칩이 붙지 않는다
        others = [ln for ln in self._bullets(out) if '칩위원' not in ln]
        self.assertTrue(all(SKT_CHIP_TXT not in ln and '🔶' not in ln for ln in others))
        # 직위 None인 행은 이름만
        self.assertTrue(any(self._RE_NAME_ONLY.match(ln) for ln in others))

        flagged = self._digest(skt_flag=True)
        line3 = flagged.split('\n')[2]
        self.assertTrue(line3.endswith(f' ({SKT_CHIP_TXT})</blockquote>'))
        self.assertEqual(line3.count(SKT_CHIP_TXT), 1)
        # 요약이 이미 칩을 달고 있으면 중복 부착 없음
        already = self._digest(skt_flag=True, summary=self.SUMMARY + f' ({SKT_CHIP_TXT})')
        self.assertEqual(already.split('\n')[2].count(SKT_CHIP_TXT), 1)

    def test_max_lines_three(self):
        out = self._digest(max_lines=3)
        self.assertEqual(len(self._bullets(out)), 3)          # 그룹당 1줄씩
        self.assertIn('… 외 9건', out)
        self.assertEqual(self._headings(out), ['🔹 <b>주파수</b> <i>6건</i>',
                                               '🔹 <b>요금</b> <i>4건</i>',
                                               '🔹 <b>인공지능</b> <i>2건</i>'])

    def test_tiny_budget_keeps_footer_and_tags_intact(self):
        out = self._digest(budget=300)
        self.assertIsInstance(out, str)
        self.assertTrue(out.endswith('">대시보드</a>'))
        self.assertEqual(out.count('<a '), out.count('</a>'))
        self.assertEqual(out.count('<b>'), out.count('</b>'))
        self.assertIn('… 외 ', out)
        self.assertLess(len(self._bullets(out)), 10)
        # 빈 그룹 제목이 남아 있으면 안 된다 — 소제목 바로 다음 줄은 발언자 줄이어야 한다
        lines = out.split('\n')
        for i, ln in enumerate(lines):
            if ln.startswith('🔹 '):
                self.assertTrue(lines[i + 1].startswith('· '), f'빈 그룹 제목: {ln}')

    def test_long_summary_trimmed(self):
        from subscriber_notify import MINUTES_LINE_CHARS
        rows = [{'speaker': '장문', 'position': None, 'topic': '주파수',
                 'summary': '가' * (MINUTES_LINE_CHARS + 50), 'chunk_seq': 1}]
        out = self._digest(sp_rows=rows)
        self.assertEqual(self._bullets(out)[0], '· <b>장문</b>')
        self.assertEqual(self._bodies(out)[0],
                         '<blockquote>' + '가' * MINUTES_LINE_CHARS + '…</blockquote>')
        self.assertNotIn('… 외', out)                         # 전부 표시 → 외 N건 없음

    def test_date_fallback_and_no_topic(self):
        rows = [{'speaker': '무주제', 'position': '', 'topic': None,
                 'summary': '주제 없는 발언', 'chunk_seq': None}]
        out = self._digest(meeting_date='4월말', sp_rows=rows)
        self.assertTrue(out.startswith('🏛️ <b>과방위 회의록 · 4월말 '))
        self.assertIn('🔹 <b>기타</b> <i>1건</i>', out)
        self.assertIn('· <b>무주제</b>\n<blockquote>주제 없는 발언</blockquote>', out)

    def test_empty_returns_blank(self):
        self.assertEqual(self._digest(summary='', sp_rows=[]), '')
        self.assertEqual(self._digest(summary=None, sp_rows=None), '')
        # 요지 없는 행뿐이면 역시 ''
        self.assertEqual(self._digest(summary='', sp_rows=[{'speaker': 'x', 'summary': ''}]), '')


class TestBillStage(unittest.TestCase):
    """bill_stage — 진행단계 파생(2026-09-04, #122). PROC_RESULT가 빈 계류 법안을 회부·상정·
    위원회 의결·법사위로 구분한다. 자문 근거와는 무관(법안은 동향 전용)."""

    def test_ladder(self):
        import bill_stage as bs
        self.assertEqual(bs.derive_stage({}), '접수')
        self.assertEqual(bs.derive_stage({'COMMITTEE_DT': '2026-01-01'}), '소관위 회부')
        self.assertEqual(bs.derive_stage({'COMMITTEE_DT': '2026-01-01', 'CMT_PRESENT_DT': '2026-01-10'}), '소관위 심사중')
        self.assertEqual(bs.derive_stage({'CMT_PRESENT_DT': '2026-01-10', 'LAW_SUBMIT_DT': '2026-02-01'}), '법사위 회부')
        self.assertEqual(bs.derive_stage({'LAW_SUBMIT_DT': '2026-02-01', 'LAW_PRESENT_DT': '2026-02-10'}), '법사위 심사중')

    def test_committee_result_branches(self):
        import bill_stage as bs
        # 위원회 가결은 종결이 아니라 본회의 대기 — '위원회 의결'
        self.assertEqual(bs.derive_stage({'CMT_PRESENT_DT': '2026-01-10', 'CMT_PROC_RESULT_CD': '수정가결'}), '위원회 의결')
        # 위원회 단계 폐기는 그 값으로 종결
        self.assertEqual(bs.derive_stage({'CMT_PRESENT_DT': '2026-01-10', 'CMT_PROC_RESULT_CD': '대안반영폐기'}), '대안반영폐기')
        # 본회의 처리결과(PROC_RESULT)가 있으면 항상 우선
        self.assertEqual(bs.derive_stage({'PROC_RESULT': '원안가결', 'CMT_PROC_RESULT_CD': '수정가결'}), '원안가결')
        self.assertEqual(bs.derive_stage({'PROC_RESULT': ' 철회 ', 'LAW_PRESENT_DT': '2026-02-10'}), '철회')

    def test_terminal_whitelist_and_columns(self):
        import bill_stage as bs
        for alive in ('접수', '소관위 회부', '소관위 심사중', '위원회 의결', '법사위 회부', '법사위 심사중'):
            self.assertFalse(bs.is_terminal_label(alive), alive)
        for dead in ('수정가결', '원안가결', '대안반영폐기', '철회', '부결', '', None, '미래의결과코드'):
            self.assertTrue(bs.is_terminal_label(dead), dead)
        cols = bs.stage_columns({'COMMITTEE_DT': '2026-01-01', 'CMT_PRESENT_DT': '', 'LAW_SUBMIT_DT': None})
        self.assertEqual(cols['committee_dt'], '2026-01-01')
        self.assertIsNone(cols['cmt_present_dt']); self.assertIsNone(cols['law_submit_dt'])
        self.assertEqual(set(cols), set(bs.STAGE_FIELDS))


if __name__ == '__main__':
    unittest.main()


class TestLawmapEdgeCheck(unittest.TestCase):
    """lawmap_edge_check — 주제 엣지 설명의 근거 조문 판정(순수 함수, 네트워크 없음). 배경역사 #123"""

    def test_art_key_and_names(self):
        import lawmap_edge_check as m
        self.assertEqual(m.art_key('제19조(신고를 통한 무선국 개설 등)'), '19조')
        self.assertEqual(m.art_key('19조의2(무선국)'), '19조의2')
        self.assertEqual(m.base_of('전파법(법률)(제21553호)(20260421).pdf'), '전파법')
        self.assertEqual(m.base_of('(과학기술정보통신부) 방송통신발전기금 운용·관리규정(과학기술정보통신부고시)(제2022-2호).pdf'),
                         '방송통신발전기금운용관리규정')
        self.assertEqual(m.nrm('표시ㆍ광고의 공정화에 관한 법률'), m.nrm('표시·광고의 공정화에 관한 법률'))

    def test_own_articles_vs_cross_reference(self):
        import lawmap_edge_check as m
        own, cross = m.own_articles('청문(제22조①3호가)·사전 통지(제21조) — 선정취소(전파법 제15조의2)에 적용', '행정절차법')
        self.assertEqual(own, ['22조', '21조']); self.assertEqual(cross, 1)
        self.assertEqual(m.own_articles('전파법 제9조 주파수분배', '전파법'), (['9조'], 0))
        self.assertEqual(m.own_articles('법 제41조제2항 위임', '전기통신설비의 공동사용 등의 기준'), ([], 1))
        # 나열·범위 표기, 연결부호 상속, '위임' 후행
        self.assertEqual(m.own_articles('등록·양수합병 인가 (제6·18조)', '전기통신사업법'), (['6조', '18조'], 0))
        self.assertEqual(m.own_articles('전파사용료 부과 (제67~68조)', '전파법'), (['67조', '68조'], 0))
        self.assertEqual(m.own_articles('전파법 제37조·제45조·제47조 위임, 제1조', '무선설비규칙'), (['1조'], 3))
        self.assertEqual(m.own_articles('2년 주기 확인 등 제50조 위임 세부 (제61조~제62조의3)', '정보통신망법 시행령'),
                         (['61조', '62조의3'], 1))

    def test_judge_levels(self):
        import lawmap_edge_check as m
        self.assertEqual(m.judge('관련 조문', '전파법', True, {'9조'})[1], 'placeholder')
        self.assertEqual(m.judge('설명', '협정', False, None)[:2], ('WARN', 'doc_missing'))
        self.assertEqual(m.judge('설명 [원문 KB 미보유 — 법제처 미공개]', '협정', False, None)[0], 'OK')
        self.assertEqual(m.judge('주파수분배(제9조)', '전파법', True, {'9조', '10조'})[1], 'verified')
        self.assertEqual(m.judge('할당(제99조)', '전파법', True, {'9조'})[:2], ('ERR', 'art_missing'))
        self.assertEqual(m.judge('할당(제9조·제99조)', '전파법', True, {'9조'})[:2], ('WARN', 'art_partial'))
        self.assertEqual(m.judge('협정 전문', '협정', True, set())[1], 'no_article_scheme')
        self.assertEqual(m.judge('면허 종류 (제39조)', '지방세법 시행령', True, set())[0], 'OK')   # 조문 체계 없는 문서는 대조 불가
        self.assertEqual(m.judge('할당대금 기재 (서식 5의2)', '전파법 시행규칙', True, {'1조'})[1], 'annex_ref')
        self.assertEqual(m.judge('설명만 있음', '전파법', True, {'9조'})[:2], ('ERR', 'no_article'))

    def test_bare_annex(self):
        """번호 없는 별표(#257) — 대상 문서에 번호 없는 별표가 있을 때만 근거로 본다"""
        import lawmap_edge_check as m
        idc = '집적정보 통신시설 보호지침'
        self.assertEqual(m.judge('IDC 보호조치 세부기준(별표)', idc, True, {'8조'}, frozenset({'별표'}))[:2], ('OK', 'annex_ref'))
        self.assertEqual(m.judge('IDC 보호조치 세부기준(별표)', idc, True, {'8조'}, frozenset())[:2], ('ERR', 'no_article'))
        self.assertEqual(m.judge('IDC 보호조치 세부기준(별표)', idc, True, {'8조'})[:2], ('ERR', 'no_article'))
        self.assertEqual([bool(m.BARE_LABEL_RE.match(a)) for a in ('별표(집적정보통신시설 보호조치 세부기준(제8조관련))',
                          '별표 ?(규제심사 절차)', '별표', '별표 8(전파사용료)', '별지 제57호서식(신청서)')], [True, True, True, False, False])


class TestLawmapCurrentVersion(unittest.TestCase):
    """관계도 노드 doc_name 현행본 추종·현행 판 조문 대조(#271, 2026-10-03) — 네트워크 없음"""

    @staticmethod
    def _builder_funcs():
        # build_law_citation_graph는 import 때 DB 클라이언트를 만들므로 순수 함수 둘만 떼어 실행한다
        import ast, re
        path = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), 'build_law_citation_graph.py')
        tree = ast.parse(open(path, encoding='utf-8').read())
        fns = [n for n in tree.body if isinstance(n, ast.FunctionDef) and n.name in ('prefer_doc', 'doc_refresh_needed')]
        ns = {'re': re}
        exec(compile(ast.Module(body=fns, type_ignores=[]), path, 'exec'), ns)
        return ns['prefer_doc'], ns['doc_refresh_needed']

    def test_prefer_current(self):
        prefer, _ = self._builder_funcs()
        cur = {'망법 시행령(대통령령)(제36728호)(20261002)'}
        # 사전순으로는 구판(제36735호)이 크지만 현행본이 이긴다
        self.assertFalse(prefer('망법 시행령(대통령령)(제36735호)(20261001)', '망법 시행령(대통령령)(제36728호)(20261002)', cur))
        self.assertTrue(prefer('망법 시행령(대통령령)(제36728호)(20261002)', '망법 시행령(대통령령)(제36735호)(20261001)', cur))
        # 둘 다 현행이 아니면 종전처럼 사전순
        self.assertTrue(prefer('X(법률)(제2호)(20270701)', 'X(법률)(제1호)(20260911)', set()))

    def test_doc_refresh_needed(self):
        _, need = self._builder_funcs()
        cur = {'전파법(법률)(제2호)(20261001)', '전기안전 처리지침(국립전파연구원공고)(제1호)(20120701).pdf'}
        self.assertTrue(need('전파법(법률)(제1호)(20260102)', '전파법(법률)(제2호)(20261001)', cur))
        self.assertTrue(need('(과기부) 전파법(법률)(제1호).pdf', '전파법(법률)(제2호)(20261001)', cur))
        self.assertFalse(need('전파법(법률)(제2호)(20261001)', '전파법(법률)(제2호)(20261001)', cur))
        self.assertFalse(need('전파법(법률)(제1호)(20260102)', '전파법(법률)(제3호)(20270101)', cur))   # 새 쪽이 현행 아님
        self.assertFalse(need('전파법(법률)(제1호)(20260102)', '전파법(법률)(제2호)(20261001)', None))   # 현행 목록 조회 실패
        # KB 문서명 자체가 .pdf로 끝나는 현행본 — 그대로 둔다
        self.assertFalse(need('전기안전 처리지침(국립전파연구원공고)(제1호)(20120701).pdf', '다른 이름', cur))

    def test_not_current_articles_and_doc_date(self):
        import lawmap_edge_check as m
        d = '침해사고 신고의 시기·방법·절차(제58조의2) — 법 제48조의3제1항'
        self.assertEqual(m.not_current_articles(d, '정보통신망법 시행령', {'58조의8', '58조의3'}), ['58조의2'])
        self.assertEqual(m.not_current_articles(d, '정보통신망법 시행령', {'58조의2'}), [])
        self.assertEqual(m.not_current_articles(d, '정보통신망법 시행령', set()), [])   # 현행 판 조문 체계 없음 → 판정 안 함
        self.assertEqual(str(m.doc_date('전파법(법률)(제21065호)(20260102)')), '2026-01-02')
        self.assertEqual(str(m.doc_date('X(고시)(제1호)(20190108).pdf')), '2019-01-08')
        self.assertIsNone(m.doc_date('이동통신용 무선설비 예비전원설비 설치 가이드라인'))


class TestCitationNameResolver(unittest.TestCase):
    """인용망 빌더의 「법령명」 약칭·변형 이름 → 정식 문서 풀이(#285-보론, 2026-10-06) — 네트워크 없음"""

    @staticmethod
    def _resolver_ns():
        import ast, re
        from collections import defaultdict
        path = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), 'build_law_citation_graph.py')
        tree = ast.parse(open(path, encoding='utf-8').read())
        want_fn = {'load_law_aliases', 'norm_name', 'nrm_key', 'CiteNameResolver'}
        want_var = {'MID_DOT_CHARS', 'MID_DOT_TRANS', 'TABLE_RULE_CHARS', 'TABLE_RULE_RE', 'LAW_ALIAS_SRC', 'SUBDOC_RE', 'LAW_RENAMED'}
        body = [n for n in tree.body if isinstance(n, ast.Assign) and any(getattr(t, 'id', None) in want_var for t in n.targets)]
        body += [n for n in tree.body if isinstance(n, (ast.FunctionDef, ast.ClassDef)) and n.name in want_fn]
        ns = {'re': re, 'os': os, 'defaultdict': defaultdict, '__file__': path}
        exec(compile(ast.Module(body=body, type_ignores=[]), path, 'exec'), ns)
        return ns

    def test_aliases_read_from_cite_verify(self):
        al = self._resolver_ns()['load_law_aliases']()
        self.assertIn('정보통신망법', al)          # 약칭 표는 cite_verify.js 한 곳(규칙 두 벌 금지)
        self.assertIn('망법', al)

    def test_resolve(self):
        ns = self._resolver_ns()
        canon = '정보통신망 이용촉진 및 정보보호 등에 관한 법률'
        bases = [canon, canon + ' 시행령', '재난안전통신망법', '전기통신사업법', '전자문서 및 전자거래 기본법', '전자문서 및 전자거래 기본법 시행령',
                 '정보보호 및 개인정보보호 관리체계 인증 등에 관한 고시', '가나다 라마 기본법',
                 '가나다 및 B 등에 관한 고시', '가나다 및 B에 관한 고시']   # 끝 둘은 「등」만 다른 정식 문서 두 개(모호)
        r = ns['CiteNameResolver'](bases, ns['load_law_aliases']())
        self.assertEqual(r.resolve('정보통신망법'), (canon, 'alias'))
        self.assertEqual(r.resolve('망법'), (canon, 'alias'))                          # 끝 일치(재난안전통신망법)는 안 봄
        self.assertEqual(r.resolve('정보통신망법 시행령'), (canon + ' 시행령', 'alias'))
        self.assertEqual(r.resolve('정보통신망 이용촉진 및 정보보호에 관한 법률'), (canon, 'loose'))       # 「등」 빠짐
        self.assertEqual(r.resolve('정보통신망의 이용촉진 및 정보보호 등에 관한 법률'), (canon, 'loose'))  # 옛 이름
        self.assertEqual(r.resolve(canon), (None, ''))                                # 이미 정식
        self.assertEqual(r.resolve('정보통신망  이용촉진 및 정보보호 등에 관한 법률'), (None, ''))   # 공백만 다름 = 정식
        self.assertEqual(r.resolve('전파법'), (None, ''))
        self.assertEqual(r.resolve('라마 기본법'), (None, ''))                          # 이름 끝 일치는 적용 안 함(후보로만)
        self.assertEqual(r.suffix_candidates('라마 기본법'), ['가나다 라마 기본법'])
        # 옛 정식 이름(LAW_RENAMED 쌍만, 10-06 운영자 결정) — 시행령 꼬리는 같은 꼬리 문서로
        self.assertEqual(r.resolve('전자거래기본법'), ('전자문서 및 전자거래 기본법', 'renamed'))
        self.assertEqual(r.resolve('전자거래기본법 시행령'), ('전자문서 및 전자거래 기본법 시행령', 'renamed'))
        self.assertEqual(r.resolve('전자거래기본법 시행규칙'), (None, ''))               # 그 꼬리 정식 문서가 없으면 안 풂
        self.assertEqual(r.resolve('정보보호 관리체계 인증 등에 관한 고시'), ('정보보호 및 개인정보보호 관리체계 인증 등에 관한 고시', 'renamed'))
        self.assertEqual(r.resolve('가나다의 및 B에 관한 고시'), (None, ''))            # 「의」를 빼면 정식 문서 둘에 맞음 → 안 풂
        self.assertEqual(r.resolve('가나다의 및 B 등에 관한 고시'), (None, ''))


class TestLawmapPendingMark(unittest.TestCase):
    """관계도 설명의 시행 전 조문 표기(#273, 2026-10-03) — 「YYYY.M.D 시행」 판정, 네트워크 없음"""

    def test_effective_dates(self):
        import lawmap_edge_check as m
        from datetime import date
        self.assertEqual(m.effective_dates('갈음(제24조제2항 — 2026.4.21 신설, 2026.10.22 시행) · 수수료(제69조)'), [date(2026, 10, 22)])
        self.assertEqual(m.effective_dates('제3조·별표1 (제1조; 2026.11.6 시행)'), [date(2026, 11, 6)])
        self.assertEqual(m.effective_dates('(2025.1 제정·2026.1 시행)'), [])      # 시행 뒤 남기는 연·월 꼴은 표기가 아니다
        self.assertEqual(m.effective_dates('2026.3.31 신설 · 2023.4.18 신설'), [])
        self.assertEqual(m.effective_dates('2026.13.40 시행'), [])                 # 없는 날짜는 버린다
        self.assertEqual(m.effective_dates(None), [])

    def test_pending_mark(self):
        import lawmap_edge_check as m
        from datetime import date
        d = '거짓 제출 시 취소(제72조제2항제4의3호 — 2026.10.22 시행) ※ 시행예정판 기준'
        today = date(2026, 10, 3)
        self.assertEqual(m.pending_mark(d, today, {date(2026, 10, 22), date(2026, 1, 2)})[:2], ('OK', 'pending_cited'))
        self.assertEqual(m.pending_mark(d, today, {date(2026, 1, 2)})[:2], ('WARN', 'pending_unverified'))
        self.assertEqual(m.pending_mark(d, today, set())[:2], ('WARN', 'pending_unverified'))
        self.assertEqual(m.pending_mark(d, today, None)[:2], ('OK', 'pending_cited'))           # 주제 설명 — 판 대조 안 함
        self.assertEqual(m.pending_mark(d, date(2026, 10, 22), {date(2026, 10, 22)})[1], 'pending_cited')  # 시행일 당일은 아직
        self.assertEqual(m.pending_mark(d, date(2026, 10, 23), {date(2026, 10, 22)})[:2], ('WARN', 'pending_expired'))
        self.assertIsNone(m.pending_mark('주파수분배(제9조)', today, set()))


class TestLawmapCleanExpiredMarks(unittest.TestCase):
    """시행 표기 자동 정리(#275, 2026-10-04) — 실DB 문안 7개(10-04 기준) 그대로, 네트워크 없음"""

    def test_real_wordings(self):
        import lawmap_edge_check as m
        from datetime import date
        after = date(2027, 3, 11)   # 모든 시행일(2026.10.22·11.6·11.20·2027.3.10)이 지난 날
        cases = [
            ('휴대폰·태블릿·노트북 등 13종 유선충전 기자재(제2조)에 USB C형 리셉터클 커넥터 의무(제3조·별표1) (제1조, 방송통신발전기본법 제28조제9항 위임; 2026.11.6 시행)',
             '휴대폰·태블릿·노트북 등 13종 유선충전 기자재(제2조)에 USB C형 리셉터클 커넥터 의무(제3조·별표1) (제1조, 방송통신발전기본법 제28조제9항 위임; 2026.11 시행)'),
            ('USB C형 리셉터클 커넥터를 별표1 제7호다목25)나) 적합성평가 대상(자기적합확인, 기기부호 USBCR)으로 편입 — 충전 기술기준 고시 부칙 제2조로 개정(2026.11.6 시행)',
             'USB C형 리셉터클 커넥터를 별표1 제7호다목25)나) 적합성평가 대상(자기적합확인, 기기부호 USBCR)으로 편입 — 충전 기술기준 고시 부칙 제2조로 개정(2026.11 시행)'),
            ('무선국자기적합확인서 제출로 준공검사 갈음(제24조제2항 — 2026.4.21 신설, 2026.10.22 시행) · 수수료(제69조제1항제3의2호) · 거짓 제출 시 개설허가 취소·운용정지 등(제72조제2항제4의3호) · 과태료(제90조제2의2호) ※ 시행예정판(제21553호) 기준, 시행 전까지 현행판에는 없음',
             '무선국자기적합확인서 제출로 준공검사 갈음(제24조제2항 — 2026.4.21 신설, 2026.10 시행) · 수수료(제69조제1항제3의2호) · 거짓 제출 시 개설허가 취소·운용정지 등(제72조제2항제4의3호) · 과태료(제90조제2의2호)'),
            ('기간통신사업 등록(제6조)·양수·합병 인가(제18조) — 자본금 감소·다른 주주 보유주식 처분 등으로 최대주주가 된 자도 인가 대상(제18조제1항제4호 후단, 2026.11.20 시행 ※ 시행예정판(제21652호) 기준) · 공익성심사 — 15% 이상 취득',
             '기간통신사업 등록(제6조)·양수·합병 인가(제18조) — 자본금 감소·다른 주주 보유주식 처분 등으로 최대주주가 된 자도 인가 대상(제18조제1항제4호 후단, 2026.11 시행) · 공익성심사 — 15% 이상 취득'),
            ('주파수분배(제9조), 무선국자기적합확인서 제출로 준공검사 갈음(제24조제2항 — 2026.4.21 신설, 2026.10.22 시행 ※ 시행예정판(제21553호) 기준, 현행판 제24조제2항은 준공기한 연장) — 지하철 AP·중계기 준공 절차 근거',
             '주파수분배(제9조), 무선국자기적합확인서 제출로 준공검사 갈음(제24조제2항 — 2026.4.21 신설, 2026.10 시행) — 지하철 AP·중계기 준공 절차 근거'),
            ('[시행예정 — 2027.3.10 시행] AIDC 구축·운영 지원 — 통신시설 설치 우선 추진(제12조) · 신고와 지원·특례(제10조) · 신용보증 지원 ※ 시행예정판(제21759호) 기준 (제26조)',
             'AIDC 구축·운영 지원 — 통신시설 설치 우선 추진(제12조) · 신고와 지원·특례(제10조) · 신용보증 지원 (제26조)'),
            ('전파법 제24조제2항(2026.4.21 신설, 2026.10.22 시행) 무선국 준공검사 갈음 제도 및 시행령 위임 현황',
             '전파법 제24조제2항(2026.4.21 신설, 2026.10 시행) 무선국 준공검사 갈음 제도 및 시행령 위임 현황'),
        ]
        for old, want in cases:
            got = m.clean_expired_marks(old, after)
            self.assertEqual(got, want)
            self.assertEqual(m.effective_dates(got), [])             # 정리 뒤엔 시행 표기로 읽히지 않는다
            self.assertIsNone(m.pending_mark(got, after, set()))

    def test_not_cleaned(self):
        import lawmap_edge_check as m
        from datetime import date
        d = '갈음(제24조제2항 — 2026.10.22 시행)'
        self.assertIsNone(m.clean_expired_marks(d, date(2026, 10, 22)))     # 시행일 당일은 아직
        self.assertEqual(m.clean_expired_marks(d, date(2026, 10, 23)), '갈음(제24조제2항 — 2026.10 시행)')
        # 시행일이 하나라도 남았으면 통째로 손대지 않는다
        self.assertIsNone(m.clean_expired_marks('A(제1조 — 2026.10.22 시행) · B(제2조 — 2026.11.20 시행)', date(2026, 10, 23)))
        # 정리 뒤에도 뜻을 바꿔야 할 문구가 남으면 사람 몫
        self.assertIsNone(m.clean_expired_marks('준공 갈음(제24조, 2026.10.22 시행) — 현행판 시행령에 미반영', date(2026, 10, 23)))
        self.assertIsNone(m.clean_expired_marks('주파수분배(제9조)', date(2026, 10, 23)))
        self.assertIsNone(m.clean_expired_marks(None, date(2026, 10, 23)))

    def test_fix_block(self):
        import lawmap_edge_check as m
        from datetime import date
        on = date(2026, 10, 22)
        cur_new = ('전파법(법률)(제21553호)(20261022)',)
        cur_old = ('전파법(법률)(제21065호)(20260102)',)
        ok = ('OK', 'verified', '')
        self.assertIsNone(m.expired_fix_block('새 설명', cur_new, on, ok, []))
        self.assertIn('사람', m.expired_fix_block(None, cur_new, on, ok, []))
        self.assertIn('조회 실패', m.expired_fix_block('새 설명', None, on, ok, []))
        self.assertIn('승격 전', m.expired_fix_block('새 설명', cur_old, on, ok, []))        # 11:00 승격이 안 된 날
        self.assertIn('승격 전', m.expired_fix_block('새 설명', (), on, ok, []))
        self.assertIn('승격 전', m.expired_fix_block('새 설명', ('날짜 없는 문서',), on, ok, []))
        self.assertIn('대조 실패', m.expired_fix_block('새 설명', cur_new, on, ('ERR', 'art_missing', '원문에 없는 조문: 제99조'), []))
        self.assertIn('제24조', m.expired_fix_block('새 설명', cur_new, on, ok, ['24조']))


class TestAnnexLabelAndTextFix(unittest.TestCase):
    """번호 없는 별표 이름표·별표 본문 잃은 글자 복구(#257, 2026-09-29) — 네트워크 없음"""

    def test_table_label(self):
        import law_sync as L
        u = {'kind': '별표', 'no': '', 'br': '', 'title': '집적정보통신시설 보호조치 세부기준(제8조관련)'}
        self.assertEqual(L.table_label(u), '별표(집적정보통신시설 보호조치 세부기준(제8조관련))')
        self.assertEqual(L.table_label(u, legacy=True), '별표 ?(집적정보통신시설 보호조치 세부기준(제8조관련))')
        self.assertEqual(L.table_label({'kind': '별표', 'no': '11', 'br': '2', 'title': 'x'}), '별표 11의2(x)')
        self.assertEqual(L.table_label({'kind': '붙임', 'no': '', 'br': '', 'title': ''}), '붙임')

    def test_fix_lost_chars(self):
        import annex_textfix as F
        api = ('┃관리책임자    │? 집적정보통신시설내의 모든 보호조치를 계획, 감독, 통제한다.┃\n'
               '┃항공?해상?육상용 DGPS │몇도입니까?      ┃\n'
               '┃              │? 업무환경의 변화 등으로 인하여┃')
        pdf = ('관리책임자     ‧ 집적정보통신시설내의 모든 보호조치를 계획, 감독, 통제한다.\n'
               '항공‧해상‧육상용 DGPS   몇도입니까?\n'
               '시설보호계획 업무환경의 변화 등으로 인하여')     # 마지막 줄: PDF에서 글머리가 빠지고 옆 칸 글자가 붙음
        out, n, left, genuine = F.fix_lost_chars(api, pdf)
        self.assertIn('│‧ 집적정보', out)
        self.assertIn('항공‧해상‧육상용', out)
        self.assertIn('몇도입니까?', out)                # 진짜 물음표는 그대로
        self.assertIn('│? 업무환경', out)                 # 한쪽 문맥만으로 찾은 글자(「획」)는 받지 않는다
        self.assertEqual((n, left, genuine), (3, 1, 1))
        self.assertEqual(len(out), len(api))              # 한 글자 → 한 글자(조각 경계 불변)
        self.assertEqual(F.fix_lost_chars(api, ''), (api, 0, api.count('?'), 0))
        # PDF 글꼴이 가운뎃점을 「ž」로, 기호를 사용자 정의 영역 글자로 옮긴 것은 받지 않는다(KB 전수 미리보기 실측)
        bad = F.fix_lost_chars('│2) 전기냉장?냉동기류 │ 사이에 “?”을 삽입', '2) 전기냉장ž냉동기류  사이에 “”을 삽입')
        self.assertEqual((bad[0], bad[1]), ('│2) 전기냉장?냉동기류 │ 사이에 “?”을 삽입', 0))


class TestAnnexSectionHeads(unittest.TestCase):
    """별표 구간 머리 되붙이기(#287, 2026-10-06) — law_sync.chunk_articles 한 곳. 네트워크 없음"""

    LABEL = '별표 1(면허에 대한 등록면허세를 부과할 면허의 종류와 종별 구분(제39조 관련))'

    @staticmethod
    def _rows(lo, hi):
        return ''.join(f'{i}. 「전파법」 제19조에 따른 무선국의 개설 허가 및 신고 줄 {i}\n' for i in range(lo, hi))

    def _annex(self, heads=('제1종', '제2종', '제3종')):
        text = '■ 지방세법 시행령 [별표 1] <개정 2026. 6. 23.>\n면허의 종류와 종별 구분(제39조 관련)\n'
        for k, h in enumerate(heads):
            text += (f'<{h}>\n' if h else '') + self._rows(1 + 60 * k, 60 + 60 * k)
        return text

    @staticmethod
    def _strip(c):
        return c['content'].split('\n', 1)[1] if c['content'].startswith('〔') else c['content']

    def test_heads_prefix_without_moving_boundaries(self):
        import law_sync as L
        text = self._annex()
        got = L.chunk_articles([(self.LABEL, text)])
        plain = L.chunk_articles([('39조(면허의 구분)', text)])          # 조문에는 붙이지 않는다 — 옛 규칙 그대로의 기준
        self.assertTrue(all(not c['content'].startswith('〔') for c in plain))
        self.assertEqual([self._strip(c) for c in got], [c['content'] for c in plain])   # 경계·겹침·원문 글자 그대로
        self.assertGreater(len(got), 5)
        step = L.CHUNK_SIZE - L.CHUNK_OVERLAP
        pos = {h: text.index(f'<{h}>') for h in ('제1종', '제2종', '제3종')}
        for i, c in enumerate(got):
            start = i * step                                               # 이 시험 글은 조각마다 공백으로 시작하지 않는다
            want = None
            for h in ('제1종', '제2종', '제3종'):
                if pos[h] < start:
                    want = h
            if want:
                self.assertTrue(c['content'].startswith(f'〔{want}〕\n'), (i, want))
            else:
                self.assertFalse(c['content'].startswith('〔'), i)
        self.assertFalse(got[0]['content'].startswith('〔'))                # 첫 머리는 첫 조각 안(시작 뒤) — 붙일 것 없음

    def test_head_inside_piece_keeps_previous_section(self):
        import law_sync as L
        got = L.chunk_articles([(self.LABEL, self._annex())])
        mid = [c for c in got if '\n<제2종>\n' in c['content'] and not self._strip(c).startswith('<제2종>')]
        self.assertTrue(mid)
        self.assertTrue(all(c['content'].startswith('〔제1종〕\n') for c in mid))   # 조각 첫머리는 아직 제1종 구간
        nxt = got[got.index(mid[-1]) + 1]
        self.assertTrue(nxt['content'].startswith('〔제2종〕\n'))

    def test_piece_starting_with_head_line_gets_no_prefix(self):
        import law_sync as L
        step = L.CHUNK_SIZE - L.CHUNK_OVERLAP
        first = '<제1종>\n' + 'ㄱ' * (step - len('<제1종>\n') - 1) + '\n'     # 두 번째 조각이 정확히 <제2종> 줄에서 시작
        text = first + '<제2종>\n' + self._rows(1, 60)
        got = L.chunk_articles([(self.LABEL, text)])
        self.assertTrue(got[1]['content'].startswith('<제2종>\n'))
        self.assertTrue(got[2]['content'].startswith('〔제2종〕\n'))

    def test_one_or_no_head_and_table_titles_unchanged(self):
        import law_sync as L
        for heads in (('제1종', ''), ('', '')):
            got = L.chunk_articles([(self.LABEL, self._annex(heads))])
            self.assertTrue(len(got) > 1 and all(not c['content'].startswith('〔') for c in got), heads)
        # 표 제목·절 이름·개정 표지 홑 줄은 구간 머리가 아니다(해상업무용 기술기준 별표 1의 <일반 주석>/<특별 주석> 등)
        for heads in (('일반 주석', '특별 주석'), ('용어정리', '작성요령'), ('개정 2019. 2. 8.', '신설 2020. 12. 31.'), ('표 4.1', '표 4.2')):
            got = L.chunk_articles([(self.LABEL, self._annex(heads))])
            self.assertTrue(all(not c['content'].startswith('〔') for c in got), heads)
        self.assertEqual(L._annex_heads('별지 3(서식)', '<제1군>\n가\n< 제 2 군 >\n나'), [(0, '제1군'), (8, '제2군')])
        self.assertEqual(L._annex_heads('부칙 제1호', '<제1군>\n가\n<제2군>\n나'), [])
        short = '■ [별표 2]\n<제1종>\n가. 짧은 별표\n<제2종>\n나. 끝'
        self.assertEqual(L.chunk_articles([(self.LABEL, short)]), [{'article_no': self.LABEL, 'content': short}])


class TestAssemblyAlertBatch(unittest.TestCase):
    """assembly_crawler 알림 묶음(#140·#193) — 실행당 한 통, 구독자는 위원회 통과 이후만, 폐기류는 양쪽 제외, 그룹당 10건 + 외 N건"""

    def _bill(self, i, name='전기통신사업법 일부개정법률안'):
        return {'BILL_ID': f'PRC_{i}', 'BILL_NO': f'22{i:05d}', 'BILL_NAME': name, 'PROPOSER': '홍길동의원 등 10인',
                'CURR_COMMITTEE': '과학기술정보방송통신위원회', 'PROPOSE_DT': '2026-09-01'}

    def test_subscriber_filter_and_grouping(self):
        import assembly_crawler as ac
        changes = [(self._bill(i), '소관위 회부', '소관위 심사중', []) for i in range(57)]
        changes += [(self._bill(100), '소관위 심사중', '위원회 의결', []), (self._bill(101, '전파법 일부개정법률안'), '소관위 심사중', '대안반영폐기', []),
                    (self._bill(102), '법사위 심사중', '수정가결', [])]
        sub = ac.format_status_batch(changes, ac.SUBSCRIBER_STATUS)
        self.assertIn('[법안 상태 변경 2건]', sub)
        self.assertNotIn('소관위 심사중</b>', sub)          # 상정 전이는 구독자에게 안 감
        self.assertIn('소관위 심사중 → 위원회 의결</b> (1건)', sub)
        self.assertNotIn('대안반영폐기', sub)                # 폐기류는 구독자 제외(#193)
        self.assertLess(sub.index('수정가결</b>'), sub.index('위원회 의결</b>'))   # 의미 큰 순: 가결 먼저
        op = ac.format_status_batch(changes, ac.NOTABLE_STATUS)
        self.assertIn('[법안 상태 변경 59건]', op)
        self.assertIn('법사위 심사중 → 수정가결</b> (1건)', op)   # 본회의 가결이 운영자에게 간다(#193)
        self.assertNotIn('대안반영폐기', op)                 # 폐기류는 운영자도 제외
        self.assertIn('소관위 회부 → 소관위 심사중</b> (57건)', op)
        self.assertIn('… 외 47건', op)
        self.assertEqual(op.count('• <a href='), 12)         # 10 + 1 + 1
        self.assertLess(len(op), 3500)
        self.assertEqual(ac.format_status_batch(changes[:57], ac.SUBSCRIBER_STATUS), '')

    def test_new_bills_batch(self):
        import assembly_crawler as ac
        items = [(self._bill(i), ['전파']) for i in range(13)]
        m = ac.format_new_bills_batch(items)
        self.assertIn('[국회 신규 법안 13건]', m)
        self.assertEqual(m.count('• <a href='), 10)
        self.assertIn('… 외 3건', m)
        self.assertIn('대시보드', m)
        self.assertEqual(ac.format_new_bills_batch([]), '')

    def test_status_batch_char_cap(self):
        import assembly_crawler as ac
        changes = []
        for g in range(12):
            for i in range(10):
                changes.append((self._bill(g * 100 + i, '아주 긴 이름의 법률 제%d호 일부개정법률안' % g), f'단계{g}', '위원회 의결', []))
        m = ac.format_status_batch(changes, ac.SUBSCRIBER_STATUS, max_chars=1500)
        self.assertLess(len(m), 2200)
        self.assertIn('(대시보드에서 확인)', m)


class TestBillStageAlertTargets(unittest.TestCase):
    """#193: 실DB proc_result 8종 + 미지 코드의 알림 대상 판정."""

    def test_targets(self):
        import bill_stage as bs
        op = {'소관위 심사중': True, '위원회 의결': True, '수정가결': True, '원안가결': True, '공포': True,
              '대안반영폐기': False, '철회': False, '부결': False, '임기만료폐기': False,
              '소관위 회부': False, '접수': False, '': False, '새로운코드': True}
        for k, v in op.items():
            self.assertEqual(bs.notify_operator_stage(k), v, k)
        self.assertFalse(bs.notify_subscriber_stage('소관위 심사중'))
        self.assertTrue(bs.notify_subscriber_stage('원안가결'))
        self.assertTrue(bs.notify_subscriber_stage('위원회 의결'))
        self.assertFalse(bs.notify_subscriber_stage('대안반영폐기'))


class TestApiUsage(unittest.TestCase):
    """api_usage(#152): usage 기록 헬퍼 — 응답 반환 규약·fail-open·site 라벨 (네트워크 없음)."""

    def _resp(self):
        class U:  # anthropic Usage 흉내
            input_tokens = 1200; output_tokens = 15
            cache_read_input_tokens = 0; cache_creation_input_tokens = 0
        class R:
            usage = U(); model = 'claude-haiku-4-5-20251001'; content = []
        return R()

    def test_record_returns_response_and_never_raises(self):
        import api_usage
        captured = []
        api_usage._client = lambda: (_ for _ in ()).throw(RuntimeError('no db'))   # DB 없음 → 삼켜야 한다
        api_usage._fail_count = 0
        r = self._resp()
        self.assertIs(api_usage.record('t.py:f', r), r)
        api_usage.record_usage = lambda site, usage, model=None: captured.append((site, usage, model))
        api_usage.record('crawler.py:classify_urgency', r)
        self.assertEqual(captured[0][0], 'crawler.py:classify_urgency')
        self.assertEqual(captured[0][1].input_tokens, 1200)

    def test_usage_row_shape(self):
        import api_usage
        row = api_usage._usage_row('x.py:y', self._resp().usage, 'm')
        self.assertEqual(set(row), {'host', 'site', 'model', 'input_tokens', 'cache_read', 'cache_write', 'output_tokens', 'ts'})
        self.assertEqual(row['input_tokens'], 1200); self.assertEqual(row['cache_read'], 0)
        self.assertIsNone(api_usage._usage_row('x', None, 'm'))
        d = api_usage._usage_row('x', {'input_tokens': 3, 'cache_read_input_tokens': 2}, None)
        self.assertEqual((d['input_tokens'], d['cache_read'], d['output_tokens']), (3, 2, 0))

    def test_install_is_idempotent_and_wraps_create(self):
        import api_usage
        from anthropic.resources.messages import Messages
        api_usage._installed = False
        api_usage.install(); first = Messages.create
        api_usage.install(); self.assertIs(Messages.create, first)
        self.assertTrue(getattr(Messages, '_api_usage_wrapped', False))


class TestRefetchSummaryGate(unittest.TestCase):
    """#153: 요약 미리 생성은 정부 공고만 — 신규분 게이트와 백필 접두 목록이 같은 상수를 쓴다."""

    def test_gov_source_prefixes(self):
        import refetch_content as rc
        self.assertTrue(rc._is_gov_source('과학기술정보통신부 보도자료'))
        self.assertTrue(rc._is_gov_source('방송통신위원회 공지'))
        self.assertTrue(rc._is_gov_source('KISDI 보고서'))
        self.assertFalse(rc._is_gov_source('yna.co.kr'))
        self.assertFalse(rc._is_gov_source(''))
        self.assertFalse(rc._is_gov_source(None))
        for p in rc.GOV_SOURCE_PREFIXES:
            self.assertTrue(rc._is_gov_source(p + ' x'))

    def test_issue_suggest_hours(self):
        import crawler
        self.assertEqual(crawler.ISSUE_SUGGEST_HOURS, {5, 11, 15, 20})

    def test_issue_suggest_guard_fits_slots(self):
        """#194-보론: 재실행 가드가 가장 짧은 시각 간격 − 1 이하라야 모든 시각이 돈다(5로 두어 15시가 매일 빠졌다)."""
        import crawler
        hs = sorted(crawler.ISSUE_SUGGEST_HOURS)
        gaps = [(b - a) % 24 for a, b in zip(hs, hs[1:] + hs[:1])]
        g = crawler.ISSUE_SUGGEST_GUARD_HOURS
        self.assertGreaterEqual(g, 1)            # 한 시간대 안의 10분 크롤 6회 중 첫 회만
        self.assertLessEqual(g, min(gaps) - 1)   # 앞 시각 끝(:59)에 기록돼도 다음 시각 첫 크롤이 돈다


class TestKmccMeeting(unittest.TestCase):
    """방미통위 회의 의사일정·위원회 결과·공지 수집기 (#154) — 순수 함수만, 네트워크 0."""

    def setUp(self):
        import kmcc_meeting as km
        self.km = km

    def test_agenda_title(self):
        km = self.km
        m = km.parse_agenda_title('2026년 제34차 방송미디어통신위원회 회의(0909) 의사일정')
        self.assertEqual((m['year'], m['nth'], m['kind']), (2026, 34, '회의'))
        self.assertEqual(m['meeting_date'], date(2026, 9, 9))
        m = km.parse_agenda_title('2026년 제33차 방송미디어통신위원회 서면회의(0904) 의사일정')
        self.assertEqual(m['kind'], '서면회의')
        m = km.parse_agenda_title('2026년 제1차 방송미디어통신위원회 회의 의사일정')
        self.assertEqual(m['nth'], 1)
        self.assertIsNone(m['meeting_date'])
        self.assertIsNone(km.parse_agenda_title('2026년 제34차 위원회 결과'))
        r = km.parse_result_title('2026년 제34차 위원회 결과')
        self.assertEqual((r['year'], r['nth']), (2026, 34))
        self.assertIsNone(km.parse_result_title('12개 홈쇼핑 사업자 재승인 의결'))

    def test_canonical_url(self):
        km = self.km
        u = km.canonical_url('/user.do;jsessionid=ABC.servlet-x?mode=view&page=A02010100&dc=K02010100&boardId=1003&cp=1&nop=10&boardSeq=69432')
        self.assertEqual(u, 'https://www.kmcc.go.kr/user.do?mode=view&page=A02010100&dc=K02010100&boardId=1003&boardSeq=69432')

    def test_meeting_rows_pick_agenda_only(self):
        km = self.km
        html = '''<table><tbody>
        <tr><td>1061</td><td><a href="/user.do;jsessionid=X?mode=view&amp;page=A02010100&amp;dc=K02010100&amp;boardId=1003&amp;cp=1&amp;boardSeq=69300">2026년 제29차 방송미디어통신위원회 회의(0821) 의사일정</a></td>
        <td><a href="/download.do?fileSeq=71683"><img alt="제2026-29차 회의 의사일정(8.21.).pdf"> 의사일정</a>
            <a href="/download.do?fileSeq=71790"><img alt="회의록.md"> 회의록</a>
            <a href="/download.do?fileSeq=71791"><img alt="속기록.md"> 속기록</a></td>
        <td>1유형</td><td>2026-08-20</td><td>446</td></tr>
        <tr><td>1060</td><td><a href="/user.do?boardId=1003&amp;boardSeq=1">2026년 제28차 방송미디어통신위원회 회의(0814) 회의록만</a></td><td></td><td></td><td>2026-08-13</td><td>1</td></tr>
        </tbody></table>'''
        rows = km.parse_meeting_rows(html)
        self.assertEqual(len(rows), 1)
        r = rows[0]
        self.assertEqual(r['board_seq'], '69300')
        self.assertEqual(r['agenda']['file_seq'], '71683')
        self.assertIn('의사일정', r['agenda']['filename'])
        self.assertEqual(r['post_date'].date(), date(2026, 8, 20))
        self.assertNotIn('cp=', r['url'])

    def test_press_rows_split_result_and_press(self):
        km = self.km
        html = '''<table><tbody>
        <tr><td>5665</td><td><a href="/user.do?boardId=1113&amp;cp=1&amp;boardSeq=69437">2026년 제34차 위원회 결과</a></td>
        <td>정책홍보팀</td><td>1유형</td><td></td><td>2026-09-09</td><td>421</td></tr>
        <tr><td>5666</td><td><a href="/user.do?boardId=1113&amp;boardSeq=69440">불법스팸 ‘최대 6% 과징금’, 10월 시행</a></td>
        <td>디지털이용자기반과</td><td>1유형</td><td></td><td>2026-09-09</td><td>446</td></tr></tbody></table>'''
        rows = km.parse_press_rows(html)
        self.assertEqual([r['kind'] for r in rows], ['result', 'press'])
        self.assertEqual(rows[0]['meta']['nth'], 34)
        self.assertEqual(rows[0]['meta']['dept'], '정책홍보팀')
        self.assertEqual(rows[1]['meta']['dept'], '디지털이용자기반과')
        self.assertNotIn('cp=', rows[0]['url'])

    def test_parse_agenda_out(self):
        km = self.km
        p = km.parse_agenda_out('회의명: 2026년 제34차 회의\n일시: 2026. 9. 9.(수) 14:30\n장소: 4층\n'
                                '[의결사항 2건]\n가|A안|내용A|과A|공개\n나|B안|내용B|과B|비공개\n[보고사항 0건]')
        self.assertEqual(p['head']['일시'], '2026. 9. 9.(수) 14:30')
        self.assertEqual(len(p['sections']), 1)
        self.assertEqual(p['sections'][0][1][1][0], '나')
        self.assertEqual(km.parse_agenda_out('그냥 문장'), {})
        self.assertEqual(km.parse_agenda_out(''), {})

    def test_agenda_html_budget_and_rules(self):
        km = self.km
        meta = {'nth': 34, 'kind': '회의', 'meeting_date': date(2026, 9, 9)}
        items = [(chr(0xAC00 + i), '안건 & 제목 %d' % i, '주요내용 ' * 30, '담당과', '공개') for i in range(20)]
        html = km.format_agenda_html(meta, {'일시': '2026. 9. 9.(수) 14:30'}, [('의결사항', items)],
                                     'https://www.kmcc.go.kr/x?a=1&b=2', 'https://www.kmcc.go.kr/download.do?fileSeq=1')
        self.assertLessEqual(len(html), km.HTML_BUDGET)
        # 제목 줄은 회의명만, 날짜·시각·건수는 다음 줄(2026-09-22 개편)
        self.assertTrue(html.startswith('📋 <b>방미통위 제34차 회의 의사일정</b>\n'
                                        '<i>9/9(수) 14:30 · 의결사항 20건</i>'))
        self.assertIn('⚖️ <b>의결사항</b>', html)
        self.assertIn('<b>① 안건 &amp; 제목 0</b>', html)      # 원문자 번호 — 'N. '가 아니어야 한다
        self.assertNotRegex(html, r'(?m)^\d+\. ')
        self.assertEqual(html.count('<blockquote>'), html.count('</blockquote>'))
        self.assertIn('&amp; 제목', html)
        self.assertIn('… 외 ', html)
        self.assertIn('>원문</a>', html)
        self.assertIn('>PDF</a>', html)
        self.assertIn('>대시보드</a>', html)
        self.assertNotRegex(html.splitlines()[0], r'\d+건')

    def test_result_html(self):
        km = self.km
        lines = km.parse_result_lines('1. [의결] 첫째\n- 둘째 접두 없음\n\n[의견청취] 셋째 ' + 'x' * 200)
        self.assertEqual(lines[0], '[의결] 첫째')
        self.assertTrue(lines[1].startswith('[기타] 둘째'))
        self.assertLessEqual(len(lines[2]), km.RESULT_LINE_CHARS + 1)
        html = km.format_result_html({'nth': 34}, datetime(2026, 9, 9, tzinfo=km.KST), lines, 'https://www.kmcc.go.kr/y')
        self.assertTrue(html.startswith('🏛️ <b>방미통위 제34차 위원회 결과</b>\n<i>9/9</i>'))
        self.assertIn('\n\n<b>[의결]</b> 첫째', html)      # 말머리는 굵게, 줄 사이는 빈 줄
        self.assertIn('\n\n<b>[기타]</b> 둘째', html)
        self.assertLessEqual(len(html), km.HTML_BUDGET)

    def test_press_html(self):
        km = self.km
        it = {'title': '공고 & 안내', 'url': 'https://www.kmcc.go.kr/n', 'post_date': datetime(2026, 9, 11, tzinfo=km.KST),
              'meta': {'dept': '대전분소'}}
        html = km.format_press_html(it, '공고 & 안내\n' + '본문 ' * 300)
        self.assertLessEqual(len(html), km.HTML_BUDGET)
        # 날짜·담당부서는 머리줄 밑 기울임 한 줄로 묶는다(2026-09-23 개편)
        self.assertTrue(html.startswith('📰 <b>방미통위 보도자료</b>\n<i>9/11 · 대전분소</i>'))
        self.assertIn('<b>공고 &amp; 안내</b>', html)
        self.assertIn('<blockquote>본문 본문', html)      # 본문은 인용구로
        self.assertIn('…', html)
        self.assertEqual(html.count('<blockquote>'), html.count('</blockquote>'))

    def test_press_html_subtitle_and_sentence_cut(self):
        """부제('- … -')는 제목 밑 제 줄로, 본문은 문장 끝에서 자른다 (#184-보론3)."""
        km = self.km
        it = {'title': '제목', 'url': 'https://www.kmcc.go.kr/n', 'post_date': None, 'meta': {}}
        body = '제목\n- 부제 한 줄 -\n' + '이어지는 문장이다. ' * 120 + '여기는 잘린다'
        html = km.format_press_html(it, body)
        self.assertIn('<i>부제 한 줄</i>', html)
        self.assertNotIn('- 부제 한 줄 -', html)
        self.assertNotIn('여기는 잘린다', html)
        body_line = [ln for ln in html.split('\n') if ln.startswith('<blockquote>')][0]
        self.assertTrue(body_line.endswith('다. …</blockquote>'), body_line[-40:])
        # 문장 끝이 너무 앞에만 있으면 종전처럼 글자 수로 자른다
        long1 = km._snip('가' * 50 + '다.' + '나' * 400, 200)
        self.assertTrue(long1.endswith('…') and not long1.endswith('다. …'))

    def test_should_queue_window(self):
        km = self.km
        now = datetime(2026, 9, 11, 18, 0, tzinfo=km.KST)
        self.assertTrue(km.should_queue(datetime(2026, 9, 9, tzinfo=km.KST), now))
        self.assertFalse(km.should_queue(datetime(2026, 9, 8, tzinfo=km.KST), now))
        self.assertFalse(km.should_queue(None, now))

    def test_press_always_ingest(self):
        import press_ingest as pi
        self.assertTrue(pi.ALWAYS_INGEST_RE.search('2026년 제34차 위원회 결과'))
        self.assertFalse(pi.ALWAYS_INGEST_RE.search('불법스팸 최대 6% 과징금'))

    def test_subscriber_topics(self):
        import subscriber_notify as sn
        self.assertIn('kmcc', sn._VALID_TOPICS)
        self.assertIn('kmcc', sn._IMMEDIATE_TOPICS)
        self.assertNotIn('assembly', sn._IMMEDIATE_TOPICS)

    def test_gov_prefix_new_names(self):
        import refetch_content as rc
        self.assertTrue(rc._is_gov_source('방송미디어통신위원회 위원회 회의'))
        self.assertTrue(rc._is_gov_source('방미통위 공지'))

    def test_press_relevant_fallback(self):
        km = self.km
        kw = ['주파수', '5G']
        self.assertTrue(km.press_relevant(None, kw, '5G 특화망 주파수 공급', '')[0])
        self.assertFalse(km.press_relevant(None, kw, '드라마 제작 사례 공유', '주파수라는 낱말이 본문에만')[0])
        self.assertEqual(km.press_relevant(lambda t, b: (True, 'ai'), kw, 'x', 'y'), (True, 'ai'))
        # 제목 키워드 일치는 AI 판정보다 우선(안전망)
        self.assertTrue(km.press_relevant(lambda t, b: (False, 'ai-무관'), kw, '5G 지원금 안내', '')[0])


class TestUrgencyShadow(unittest.TestCase):
    """#162: 선별 등급 그림자 기록 — 통과분 전건에 urgency_screen 키가 있어야 벌크 upsert가 산다."""

    def test_setdefault_covers_every_passed_item(self):
        import crawler
        # 판정 경로를 안 탄 항목(인사 자동통과·키워드 폴백)에도 키가 생기는지 — 안전망 한 줄의 계약
        passed = [{'title': 'a'}, {'title': 'b', 'urgency_screen': '긴급'}]
        for it in passed:
            it.setdefault('tags', [])
            it.setdefault('event', '')
            it.setdefault('urgency_screen', '')
        keys = [set(i) for i in passed]
        self.assertEqual(keys[0], keys[1], 'PostgREST 벌크 upsert는 모든 행의 키 집합이 같아야 한다')
        self.assertEqual(passed[0]['urgency_screen'], '')
        self.assertEqual(passed[1]['urgency_screen'], '긴급')

    def test_screen_urgency_vocabulary_maps_to_db_values(self):
        import crawler
        self.assertEqual(crawler._AI_PRIORITY_MAP['즉시대응'], '긴급')
        self.assertEqual(crawler._AI_PRIORITY_MAP['금주검토'], '보통')
        self.assertEqual(crawler._AI_PRIORITY_MAP['동향파악'], '참고')
        self.assertEqual(crawler._AI_PRIORITY_MAP.get('알수없는값', ''), '')


class TestMinutesConferDedupe(unittest.TestCase):
    """#187: 국감 confer_num('audit-N')도 본문 링크의 'id=N'으로 중복 판정해야 한다."""

    @staticmethod
    def _fake_sb(hit_pattern):
        seen = []
        class _Q:
            def __init__(self): self.pat = None
            def select(self, *a): return self
            def eq(self, *a): return self
            def like(self, col, pat): self.pat = pat; seen.append(pat); return self
            def limit(self, *a): return self
            def execute(self):
                return mock.Mock(data=[{'id': 1}] if self.pat == hit_pattern else [])
        sb = mock.Mock()
        sb.table.side_effect = lambda name: _Q()
        return sb, seen

    def test_audit_prefix_stripped(self):
        import assembly_minutes as am
        sb, seen = self._fake_sb('%id=51996&%')
        self.assertTrue(am.section_exists_by_confer(sb, '과방위_회의록_2024.md', 'audit-51996'))
        self.assertFalse(any('audit-' in p for p in seen))

    def test_committee_number_unchanged(self):
        import assembly_minutes as am
        sb, seen = self._fake_sb('%id=43150)%')
        self.assertTrue(am.section_exists_by_confer(sb, '과방위_회의록_2025.md', '43150'))
        sb2, _ = self._fake_sb('%id=99999)%')
        self.assertFalse(am.section_exists_by_confer(sb2, '과방위_회의록_2025.md', '43150'))


class TestMinutesYearRollover(unittest.TestCase):
    """#189: 1~2월엔 전년도 회의록도 조회, --year 지정 시 그 해만."""

    def test_rollover(self):
        import assembly_minutes as am
        self.assertEqual(am.years_to_run(None, datetime(2027, 1, 5)), [2026, 2027])
        self.assertEqual(am.years_to_run(None, datetime(2027, 2, 28)), [2026, 2027])
        self.assertEqual(am.years_to_run(None, datetime(2027, 3, 1)), [2027])
        self.assertEqual(am.years_to_run(2019, datetime(2027, 1, 5)), [2019])


class TestMinutesSpeechCap(unittest.TestCase):
    """사내판 지적(2026-09-30): 발언 적재 상한이 자사 언급 블록을 자르면 안 된다 — 자사는 상한 밖."""

    def test_sk_outside_cap(self):
        import assembly_minutes as am
        blocks = [{'text': 'SKT 해킹 사고 질의 %d' % i} for i in range(5)] + \
                 [{'text': '주파수 재할당 대가 질의 %d' % i} for i in range(5)]
        idx = list(range(10))
        kw = ['주파수']
        # 자사 5 > 상한 3 → 자사 전부, 나머지 0
        self.assertEqual(am.cap_speech_indices(idx, blocks, 3, kw), [0, 1, 2, 3, 4])
        # 자사 5 < 상한 7 → cap_indices와 같다(자사 5 + 나머지 2)
        self.assertEqual(am.cap_speech_indices(idx, blocks, 7, kw), am.cap_indices(idx, blocks, 7, kw))
        # 자사 없음 → cap_indices와 같다
        self.assertEqual(am.cap_speech_indices(idx[5:], blocks, 3, kw), am.cap_indices(idx[5:], blocks, 3, kw))


class TestMinutesViewerVerify(unittest.TestCase):
    """뷰어 본문 ↔ PDF 대조(#120-보론·#248-보론·#248-보론2): 글자 빠진 PDF는 통과, 다른 회의 본문은 걸려야 한다."""

    T8 = '제22대 제418회 제8차 과학기술정보방송통신위원회 (2024년 10월 15일)'

    @staticmethod
    def _sent(i):
        # 문장마다 글자 조합이 다른 가짜 발언(시드 고정) — 같은 틀의 문장을 쓰면 조각이 회의끼리 겹쳐 대조 시험이 안 된다
        import random
        r = random.Random(i)
        return ''.join(chr(0xAC00 + r.randrange(0, 11172)) for _ in range(45))

    def _blocks(self, lo, hi, per=6):
        return [{'name': '갑', 'pos': '위원', 'text': ' '.join(self._sent(i) for i in range(k, min(hi, k + per)))}
                for k in range(lo, hi, per)]

    def test_opening_session_veto(self):
        import assembly_minutes as am
        opening = {'name': '장', 'pos': '위원장', 'text': '국정감사 중이지만 안건 처리를 위하여 잠시 전체회의를 개회하도록 하겠습니다. '
                   '제418회 국회(정기회) 과학기술정보방송통신위원회 제5차 전체회의를 개회합니다.'}
        self.assertEqual(am._opening_session([opening]), ('418', '5'))
        self.assertEqual(am._title_session(self.T8), ('418', '8'))
        # 읽히는데 다르면 PDF 가 없어도 불일치
        ok, why = am.verify_blocks_against_pdf([opening], None, pdf=('', 'PDF 다운로드 실패'), title=self.T8)
        self.assertIs(ok, False)
        self.assertIn('제5차', why)
        # 같으면 종전 흐름(PDF 없음 → 판정 불가), 제목을 안 주거나 개회 발언이 회수를 말하지 않으면 대조하지 않는다
        same = dict(opening, text=opening['text'].replace('제5차', '제8차'))
        self.assertIsNone(am.verify_blocks_against_pdf([same], None, pdf=('', 'PDF 다운로드 실패'), title=self.T8)[0])
        self.assertIsNone(am.verify_blocks_against_pdf([opening], None, pdf=('', 'PDF 다운로드 실패'))[0])
        self.assertIsNone(am._opening_session([{'text': '의석을 정돈하여 주시기 바랍니다. 제2차 법안심사소위원회를 개회하겠습니다.'}]))
        self.assertEqual(am._opening_session([{'text': '국회 제418회(정기회) 과학기술정보방송통신위원회 제10차 전체회의를 개회'}]), ('418', '10'))

    def test_garbled_pdf_same_meeting_passes(self):
        import assembly_minutes as am
        blocks = self._blocks(0, 120)
        # PDF 에서 블록 앞 30자가 깨진 경우 — 앞 30자 표본은 0/6 이지만 조각 겹침은 양방향 모두 높다
        pdf = ' '.join('깨진글자깨진글자깨진글자깨진글자깨진글자깨진글자' + b['text'][40:] for b in blocks)
        ok, why = am.verify_blocks_against_pdf(blocks, None, pdf=(pdf, ''))
        self.assertIs(ok, True, why)
        self.assertIn('역방향', why)

    def test_other_meeting_rejected_both_directions(self):
        import assembly_minutes as am
        pdf = ' '.join(b['text'] for b in self._blocks(0, 200))
        # 전혀 다른 회의
        ok, _ = am.verify_blocks_against_pdf(self._blocks(1000, 1120), None, pdf=(pdf, ''))
        self.assertIs(ok, False)
        # 짧은 진행 회의: 뷰어 문장은 거의 다 PDF 에 있지만(뷰어→PDF 높음) PDF 의 대부분은 뷰어에 없다(역방향 낮음) → 불일치.
        # 역방향을 안 보던 때에는 이런 본문이 같은 회의로 통과했다(22대 다른 회의 쌍의 3.9%).
        short = [{'name': '장', 'pos': '위원장', 'text': '앞머리는 다르게 적은 서른 글자짜리 진행 발언 머리말입니다 ' + self._sent(i) + ' ' + self._sent(i + 1)}
                 for i in (3, 50, 90)]
        hay = am._squash(pdf)
        self.assertGreaterEqual(am._ngram_coverage(short, hay), am.VERIFY_NGRAM_OK)
        self.assertLess(am._ngram_back_coverage(short, hay), am.VERIFY_NGRAM_BACK_OK)
        ok, why = am.verify_blocks_against_pdf(short, None, pdf=(pdf, ''))
        self.assertIs(ok, False, why)

    def test_opening_slip_needs_pdf_with_same_slip(self):
        """#248-보론4: 위원장이 차수를 잘못 말한 회의(57847) — 그 회의 PDF 도 같은 착오를 적고 본문이 양방향으로 겹칠 때만 통과."""
        import assembly_minutes as am
        slip = '성원이 되었으므로 제418회 국회(정기회) 제5차 과학기술정보방송통신위원회를 개회하겠습니다.'
        right = slip.replace('제5차', '제8차')
        body = self._blocks(0, 120)
        blocks = [{'name': '장', 'pos': '위원장', 'text': '의석을 정돈하여 주시기 바랍니다. ' + slip}] + body
        self.assertEqual(am._opening_session(blocks), ('418', '5'))

        def pdf(opening, head='제418회-과학기술정보방송통신제8차(2024년10월15일) 1', bl=body):
            # 2026-11 임시회의록 PDF 꼴: '◯' 가 한 줄에 홀로, 발언자 표지는 첫 문단 뒤
            return (head + '\r\n의사일정\r\n1. 안건\r\n(10시02분 개의)\r\n◯\r\n의석을 정돈하여 주시기 바랍니다.\r\n' + opening
                    + '\r\n위원장 장\r\n' + '\r\n'.join('◯갑 위원 ' + b['text'] for b in bl), '')

        ok, why = am.verify_blocks_against_pdf(blocks, None, pdf=pdf(slip), title=self.T8)
        self.assertIs(ok, True, why)
        self.assertIn('발언 착오', why)
        self.assertIn('제5차', why)
        # 쪽머리를 못 읽는 PDF(2024년 꼴)여도 통과 — 쪽머리는 읽히는데 다를 때만 쓴다
        self.assertIs(am.verify_blocks_against_pdf(blocks, None, pdf=pdf(slip, head='깨진 머리'), title=self.T8)[0], True)
        # 그 회의 PDF 의 개회 발언이 제목 쪽 회차 = 뷰어 본문이 다른 회의다 → 본문이 겹쳐도 불일치(종전과 같다)
        ok, why = am.verify_blocks_against_pdf(blocks, None, pdf=pdf(right), title=self.T8)
        self.assertIs(ok, False, why)
        self.assertIn('PDF 개회 발언은 제418회 제8차', why)
        # PDF 개회 발언을 못 읽음 / PDF 쪽머리가 다른 회의 / 본문이 다른 회의 / PDF 를 못 씀 → 모두 불일치
        ok, why = am.verify_blocks_against_pdf(blocks, None, pdf=pdf('제5차 회의를 개회하겠습니다.'), title=self.T8)
        self.assertIs(ok, False, why)
        self.assertIn('못 읽음', why)
        ok, why = am.verify_blocks_against_pdf(
            blocks, None, pdf=pdf(slip, head='제418회-과학기술정보방송통신제5차(2024년10월8일) 1'), title=self.T8)
        self.assertIs(ok, False, why)
        self.assertIn('쪽머리', why)
        ok, why = am.verify_blocks_against_pdf(blocks, None, pdf=pdf(slip, bl=self._blocks(1000, 1200)), title=self.T8)
        self.assertIs(ok, False, why)
        self.assertIn('PDF 개회 발언은 같으나', why)
        ok, why = am.verify_blocks_against_pdf(blocks, None, pdf=('짧다', ''), title=self.T8)
        self.assertIs(ok, False, why)
        self.assertIn('PDF로 확인 못 함', why)
        # 몇 블록짜리 본문 + 같은 착오 회차: 뷰어→PDF 는 높아도 역방향이 낮아 불일치(앞 30자 표본으로는 보지 않는다)
        tiny = [blocks[0]] + body[:1]
        ok, why = am.verify_blocks_against_pdf(tiny, None, pdf=pdf(slip), title=self.T8)
        self.assertIs(ok, False, why)
        # 제목을 안 주면(오프라인 경로) 회차를 보지 않는다 — 종전 흐름
        self.assertIs(am.verify_blocks_against_pdf(blocks, None, pdf=pdf(right))[0], True)
        # 읽는 함수
        self.assertEqual(am._pdf_opening_session(pdf(slip)[0]), ('418', '5'))
        self.assertEqual(am._pdf_head_session(pdf(slip)[0]), ('418', '8'))
        self.assertIsNone(am._pdf_head_session('깨진 머리\r\n제418회국회 과학기술정보방송통신위원회회의록 제 8 호'))
        self.assertIsNone(am._pdf_opening_session('표지만 있고 발언 표지가 없는 글'))

    def test_pdftotext_found_in_user_profile(self):
        """#248-보론4: SYSTEM 계정 예약 작업은 사용자 PATH 의 pdftotext 를 못 찾는다 → 저장소가 놓인 사용자 폴더의 WinGet Poppler."""
        import tempfile
        import press_ingest as pi
        self.assertEqual(pi._profile_local_appdata('C:\\Users\\someone\\Desktop\\repo\\press_ingest.py'),
                         'C:\\Users\\someone\\AppData\\Local')
        self.assertEqual(pi._profile_local_appdata('D:\\work\\repo\\press_ingest.py'), '')
        self.assertEqual(pi._profile_local_appdata('/home/runner/work/repo/press_ingest.py'), '')
        with tempfile.TemporaryDirectory() as root:
            made = []
            for ver in ('poppler-24.08.0', 'poppler-25.07.0'):
                d = os.path.join(root, 'Microsoft', 'WinGet', 'Packages', 'oschwartz10612.Poppler_Microsoft.Winget.Source_x',
                                 ver, 'Library', 'bin')
                os.makedirs(d)
                made.append(os.path.join(d, 'pdftotext.exe'))
                open(made[-1], 'wb').close()
            self.assertEqual(pi._winget_poppler('pdftotext.exe', roots=['', root]), made[-1])   # 빈 폴더는 건너뛰고 높은 판
            self.assertEqual(pi._winget_poppler('pdftoppm.exe', roots=[root]), '')
            self.assertEqual(pi._winget_poppler('pdftotext.exe', roots=[os.path.join(root, '없는폴더')]), '')


class TestKmccPdfWait(unittest.TestCase):
    """#307: 의사일정 PDF 를 못 읽으면 제목 한 줄을 바로 보내지 않고 2시간 동안 매 실행 다시 읽는다."""

    URL = 'https://www.kmcc.go.kr/user.do?mode=view&boardId=1003&boardSeq=69580'
    RAW = ('방송미디어통신위원회 의사일정\n□ 회 의 명 : 년 2026 제42차 회의\n□일  시 목 : 2026. 10. 15.( ) 15:30\n'
           '□ 의결사항(2건)\n구분 의안명 주요내용 담당과 공개\n가 이사 임명에 관한 건 …')
    OUT = ('회의명: 2026년 제42차 회의\n일시: 2026. 10. 15.(목) 15:30\n장소: 4층 전체회의장\n'
           '[의결사항 1건]\n가|이사 임명에 관한 건|임명 심의·의결|행정법무담당관|비공개')

    def setUp(self):
        import kmcc_meeting as km
        self.km = km

    def _item(self, now):
        return {'kind': 'agenda', 'title': '2026년 제42차 방송미디어통신위원회 회의(1015) 의사일정', 'url': self.URL,
                'board_seq': '69580', 'post_date': now,
                'meta': {'year': 2026, 'nth': 42, 'kind': '회의', 'meeting_date': date(2026, 10, 15)},
                'agenda': {'file_seq': '72407', 'filename': 'a.pdf', 'url': 'https://www.kmcc.go.kr/download.do?fileSeq=72407'}}

    def _run(self, old, raw):
        """run() 한 번 — 네트워크·DB·Haiku 는 가짜. 반환 (save_row 호출, update_row 호출, 큐 적재 html 목록)."""
        km = self.km
        now = datetime.now(km.KST)
        saves, updates, queued = [], [], []
        with mock.patch.object(km, 'list_items', side_effect=lambda b, p: [self._item(now)] if b == 'agenda' else []), \
             mock.patch.object(km, 'load_existing', return_value=({self.URL: old} if old else {})), \
             mock.patch.object(km, 'load_verdicts', return_value={}), \
             mock.patch.object(km.pi, 'load_press_keywords', return_value=[]), \
             mock.patch.object(km.pi, 'make_ai_judge', return_value=None), \
             mock.patch.object(km, 'fetch_agenda_text', return_value=raw), \
             mock.patch.object(km, 'haiku', return_value=self.OUT), \
             mock.patch.object(km, 'save_row', side_effect=lambda sb, row: saves.append(row) or True), \
             mock.patch.object(km, 'update_row', side_effect=lambda *a, **k: updates.append((a, k)) or True), \
             mock.patch.object(km.time, 'sleep'), \
             mock.patch('subscriber_notify.queue_for_subscribers', side_effect=lambda sb, t, h: queued.append(h) or True):
            km.run(mock.Mock())
        return saves, updates, queued

    def _old(self, minutes_ago, revised=False):
        km = self.km
        body = km.pdf_wait_content('의사일정 PDF: a.pdf (fileSeq 72407)\n제목\n%s\nurl' % km.PDF_FAIL_MARK, revised)
        ts = (datetime.now(km.KST) - timedelta(minutes=minutes_ago)).astimezone(km.timezone.utc).isoformat()
        return {'id': 'r1', 'url': self.URL, 'content': body, 'content_fetched_at': ts}

    def test_helpers(self):
        km = self.km
        c = km.pdf_wait_content('x\n%s\ny' % km.PDF_FAIL_MARK, True)
        self.assertNotIn(km.PDF_FAIL_MARK, c)
        self.assertEqual(km.pdf_wait_state(c), (True, True))
        self.assertEqual(km.pdf_wait_state(km.pdf_wait_content(km.PDF_FAIL_MARK, False)), (True, False))
        self.assertEqual(km.pdf_wait_state('표 복원 본문'), (False, False))
        now = datetime(2026, 10, 14, 18, 0, tzinfo=km.KST)
        self.assertTrue(km.pdf_hold(now - timedelta(minutes=119), now))
        self.assertFalse(km.pdf_hold(now - timedelta(minutes=121), now))
        self.assertFalse(km.pdf_hold(None, now))                       # 시각을 모르면 보낸다(무한 보류 금지)
        self.assertEqual(km._parse_ts('2026-10-14T08:51:47.34091+00:00'),
                         datetime(2026, 10, 14, 8, 51, 47, 340910, tzinfo=km.timezone.utc))
        self.assertIsNone(km._parse_ts(None))

    def test_unread_note(self):
        km = self.km
        meta = {'nth': 42, 'kind': '회의'}
        h = km.format_agenda_fallback_html(meta, '제목', 'https://u', 'https://p', unread=True)
        self.assertIn('PDF 글자를 읽지 못해', h)
        self.assertNotIn('표 복원에 실패', h)
        self.assertIn('표 복원에 실패', km.format_agenda_fallback_html(meta, '원문', 'https://u'))

    def test_first_failure_holds(self):
        saves, updates, queued = self._run(None, '')
        self.assertEqual(len(saves), 1)
        self.assertIn(self.km.PDF_WAIT_MARK, saves[0]['content'])
        self.assertEqual((updates, queued), ([], []))

    def test_still_unread_within_window_does_nothing(self):
        self.assertEqual(self._run(self._old(30), ''), ([], [], []))

    def test_read_later_sends_table_once(self):
        old = self._old(30)
        saves, updates, queued = self._run(old, self.RAW)
        self.assertEqual(saves, [])
        self.assertEqual(len(updates), 1)
        self.assertEqual(updates[0][1].get('expect_fetched_at'), old['content_fetched_at'])   # 두 실행이 함께 못 보내게
        self.assertEqual(len(queued), 1)
        self.assertIn('의결사항', queued[0])
        self.assertNotIn('(수정)', queued[0])
        self.assertIn('(수정)', self._run(self._old(30, revised=True), self.RAW)[2][0])

    def test_window_passed_sends_fallback(self):
        saves, updates, queued = self._run(self._old(150), '')
        self.assertEqual(len(updates), 1)
        self.assertIn(self.km.PDF_FAIL_MARK, updates[0][0][2])
        self.assertEqual(len(queued), 1)
        self.assertIn('PDF 글자를 읽지 못해', queued[0])


class TestKmccSubjectSplit(unittest.TestCase):
    """안건명 ' - 대상 -' 꼬리 분리 — 제목 안의 붙은 하이픈(2026-2027, SK-브로드밴드)은 자르지 않는다."""

    def test_split(self):
        import kmcc_meeting as km
        self.assertEqual(km._split_subject('2026-2027 방송평가 기본계획 수립에 관한 건 - 지상파방송사 -'),
                         ('2026-2027 방송평가 기본계획 수립에 관한 건', '지상파방송사'))
        self.assertEqual(km._split_subject('시정조치에 관한 건 - ㈜케이티, ㈜엘지유플러스 -'),
                         ('시정조치에 관한 건', '㈜케이티, ㈜엘지유플러스'))
        self.assertEqual(km._split_subject('시정조치에 관한 건 - SK-브로드밴드 -'), ('시정조치에 관한 건', 'SK-브로드밴드'))
        self.assertEqual(km._split_subject('2026-2027 방송평가 기본계획'), ('2026-2027 방송평가 기본계획', ''))


class TestPressWindow(unittest.TestCase):
    """#195: 보도자료 매일 수집 창 = 마지막 정상 완료 경과일(올림) + 3일, 최소 3·최대 15, 기록 없음·오류는 15."""

    @staticmethod
    def _sb(ts):
        sb = mock.Mock()
        q = sb.table.return_value.select.return_value.eq.return_value.maybe_single.return_value
        q.execute.return_value = None if ts is None else mock.Mock(data={'updated_at': ts})
        return sb

    def test_window(self):
        import press_ingest as pi
        from datetime import timezone as tz
        now = datetime.now(tz.utc)
        self.assertEqual(pi._press_window_days(self._sb(None)), 15)
        self.assertEqual(pi._press_window_days(self._sb((now - timedelta(hours=23)).isoformat())), 4)
        self.assertEqual(pi._press_window_days(self._sb((now - timedelta(days=5, hours=2)).isoformat())), 9)
        self.assertEqual(pi._press_window_days(self._sb((now - timedelta(days=30)).isoformat())), 15)
        bad = mock.Mock(); bad.table.side_effect = RuntimeError('down')
        self.assertEqual(pi._press_window_days(bad), 15)


class TestUrgencyTeamLayer(unittest.TestCase):
    """긴급도 팀 층(#250) — 팀 규칙 판정·팀 등급·실장 등급. JS판은 node tests/urgency_rules.test.js가 같은 파일을 돈다."""

    def setUp(self):
        import json
        import urgency_rules
        self.ur = urgency_rules
        with open(os.path.join(_ROOT, 'tests', 'fixtures', 'urgency_team_cases.json'), encoding='utf-8') as f:
            self.t = json.load(f)
        self.by_id = {r['id']: r for r in self.t['rules']}

    def _team_rules(self, team_id):
        return sorted((r for r in self.t['rules'] if r['team_id'] == team_id and r['enabled']),
                      key=lambda r: (r['position'], r['id']))

    def test_rules_valid(self):
        self.assertEqual(self.ur.validate_rules(self.t['rules']), [])

    def test_input_text(self):
        for c in self.t['input_text_cases']:
            with self.subTest(c['name']):
                self.assertEqual(self.ur.rule_input_text(c['screen_text'], c['summary']), c['expect'])

    def test_decision(self):
        for c in self.t['decision_cases']:
            with self.subTest(c['name']):
                got = self.ur.team_rule_decision(self._team_rules(c['team_id']), c['title'], c['text'], c['common'])
                self.assertEqual(got, c['expect'])

    def test_effective(self):
        for c in self.t['effective_cases']:
            with self.subTest(c['name']):
                self.assertEqual(self.ur.effective_team_urgency(c['common'], c['row'], self.by_id), c['expect'])

    def test_division(self):
        for c in self.t['division_cases']:
            with self.subTest(c['name']):
                rows = {int(k): v for k, v in c['rows_by_team'].items()}
                self.assertEqual(self.ur.division_urgency(c['common'], rows, self.by_id, c['team_ids']), c['expect'])

    # ── 팀별 알림 등급(#252) — JS판은 node tests/urgency_rules.test.js가 같은 파일을 돈다 ──
    def test_min_level(self):
        for c in self.t['min_level_cases']:
            with self.subTest(c['name']):
                self.assertEqual(self.ur.min_level(c['a'], c['b']), c['expect'])

    def test_alert_team_level(self):
        for c in self.t['alert_cases']:
            with self.subTest(c['name']):
                self.assertEqual(self.ur.alert_team_level(c['common'], c['row'], self.by_id), c['expect'])

    def test_alert_division_level(self):
        for c in self.t['alert_division_cases']:
            with self.subTest(c['name']):
                rows = {int(k): v for k, v in c['rows_by_team'].items()}
                self.assertEqual(self.ur.alert_division_level(c['common'], rows, self.by_id, c['team_ids']),
                                 c['expect'])

    def test_alert_equals_screen_without_human(self):
        """팀원 수정(human)이 없으면 알림 등급 = 화면 등급 — 다른 점은 사람 수정 하나뿐이다."""
        for c in self.t['effective_cases']:
            if c['row'] and c['row'].get('source') == 'human':
                continue
            with self.subTest(c['name']):
                self.assertEqual(self.ur.alert_team_level(c['common'], c['row'], self.by_id), c['expect']['level'])
        for c in self.t['division_cases']:
            if any(v.get('source') == 'human' for v in c['rows_by_team'].values()):
                continue
            with self.subTest(c['name']):
                rows = {int(k): v for k, v in c['rows_by_team'].items()}
                self.assertEqual(self.ur.alert_division_level(c['common'], rows, self.by_id, c['team_ids']),
                                 c['expect'])

    # ── 문장 조건(#251) — JS판은 node tests/urgency_rules.test.js가 같은 파일을 돈다 ──
    def _sentence_rules(self):
        return sorted((r for r in self.t['sentence_rules'] if r['enabled']), key=lambda r: (r['position'], r['id']))

    def test_judged_equals_plain_without_sentences(self):
        for c in self.t['decision_cases']:
            with self.subTest(c['name']):
                got = self.ur.team_rule_decision_judged(self._team_rules(c['team_id']), c['title'], c['text'],
                                                        c['common'], {})
                self.assertEqual(got, c['expect'])

    def test_sentence_cases(self):
        rules = self._sentence_rules()
        self.assertEqual(self.ur.validate_rules(self.t['sentence_rules']), [])
        for c in self.t['sentence_cases']:
            with self.subTest(c['name']):
                self.assertEqual(self.ur.sentence_candidates(rules, c['title'], c['text'], c['verdicts']),
                                 c['expect_candidates'])
                self.assertEqual(self.ur.team_rule_decision_judged(rules, c['title'], c['text'], c['common'],
                                                                   c['verdicts']), c['expect_decision'])

    def test_verdict_map(self):
        for c in self.t['verdict_map_cases']:
            with self.subTest(c['name']):
                self.assertEqual(self.ur.verdict_map(c['rows']), c['expect'])

    def test_has_sentence(self):
        for c in self.t['has_sentence_cases']:
            with self.subTest(c['name']):
                self.assertEqual(self.ur.has_sentence(c['rule']), c['expect'])


class TestUrgencyRules(unittest.TestCase):
    """긴급도 낱말 규칙 매처(#216) — 공용 케이스 파일 전건. JS판은 node tests/urgency_rules.test.js가 같은 파일을 돈다."""

    def setUp(self):
        import json
        import urgency_rules
        self.ur = urgency_rules
        with open(os.path.join(_ROOT, 'tests', 'fixtures', 'urgency_rules_cases.json'), encoding='utf-8') as f:
            self.cases = json.load(f)

    def test_cases(self):
        self.assertGreaterEqual(len(self.cases), 11)
        for c in self.cases:
            with self.subTest(c['name']):
                self.assertEqual(self.ur.validate_rules(c['rules']), [])
                got = self.ur.apply_urgency_rules(c['rules'], c['title'], c['summary'], c['ai'])
                e = c['expect']
                self.assertEqual(got, (e['level'], e['rule_id'], e['changed']))

    def test_nfd_case_is_really_nfd(self):
        import unicodedata
        self.assertTrue(any(not unicodedata.is_normalized('NFC', c['title'] + c['summary']) for c in self.cases),
                        '케이스 파일의 NFD 입력이 NFC로 바뀌었다 — 편집기 저장 탓, 생성 스크립트로 다시 만들 것')

    def test_fallback_valid(self):
        fb = self.ur.URGENCY_RULES_FALLBACK
        self.assertEqual(self.ur.validate_rules(fb), [])
        self.assertEqual([r['id'] for r in fb], ['obituary', 'skt_gukgam_witness', 'ministry_personnel',
                                                  'assembly_law', 'ministry_telecom', 'fire_drill_telecom',
                                                  'fire_drill', 'skt_related'])
        self.assertEqual([r['position'] for r in fb], sorted(r['position'] for r in fb))

    def test_crawler_grade_urgency(self):
        """크롤러 합성: set = AI 생략, min = AI 뒤 하한, 미적중 = AI 값, 모든 행에 urgency_rule 키."""
        import crawler
        rules = [{'id': 'set_x', 'mode': 'set', 'level': '참고', 'any_words': ['부고']},
                 {'id': 'min_x', 'mode': 'min', 'level': '긴급', 'any_words': ['SKT'], 'and_any': [['국감'], ['증인']]}]
        calls = []

        def fake(title, content, summary):
            calls.append(title)
            return '보통'
        items = [{'title': '[부고] 홍길동 부친상', 'url': 'u1'},
                 {'title': 'SKT 국감 증인 채택', 'url': 'u2'},
                 {'title': '기지국 소식', 'url': 'u3'}]
        stat = crawler.grade_urgency(items, rules, classify=fake)
        self.assertEqual([i['urgency'] for i in items], ['참고', '긴급', '보통'])
        self.assertEqual([i['importance'] for i in items], ['참고', '긴급', '보통'])
        self.assertEqual([i['urgency_rule'] for i in items], ['set_x', 'min_x', None])
        self.assertEqual(calls, ['SKT 국감 증인 채택', '기지국 소식'])   # set 적중은 AI 콜 생략
        self.assertEqual(stat, {'hits': {'set_x': 1, 'min_x': 1}, 'changed': 1, 'skipped_ai': 1, 'team_hits': {}})
        self.assertEqual(len({frozenset(i) for i in items}), 1, '벌크 upsert는 모든 행의 키 집합이 같아야 한다')

    def test_validate_catches(self):
        v = self.ur.validate_rules
        self.assertTrue(v([{'id': 'a', 'mode': 'max', 'level': '보통', 'any_words': ['x']}]))
        self.assertTrue(v([{'id': 'a', 'mode': 'min', 'level': '높음', 'any_words': ['x']}]))
        self.assertTrue(v([{'id': 'a', 'mode': 'min', 'level': '보통', 'any_words': []}]))
        self.assertTrue(v([{'id': 'a', 'mode': 'min', 'level': '보통', 'any_words': ['x'], 'and_any': [[]]}]))
        self.assertTrue(v([{'id': 'a', 'min': '보통', 'any': ['x']}, {'id': 'a', 'min': '보통', 'any': ['y']}]))
        self.assertEqual(v([{'id': 'a', 'min': '보통', 'any': ['x'], 'and_any': ['y', 'z']}]), [])


class _RecSb:
    """가짜 Supabase — 표별 호출(메서드·인자)을 기록하고 표 이름으로 응답한다. 네트워크 0."""

    def __init__(self, tables=None, inserted_urls=None, fail=()):
        self.tables = tables or {}                 # 표 → select 응답 행
        self.inserted_urls = inserted_urls         # news_feed upsert 응답에 돌려줄 url(None = 전부 새 행)
        self.fail = set(fail)                      # execute에서 예외를 낼 표
        self.queries = []

    def table(self, name):
        return _RecQ(self, name)


class _RecQ:
    def __init__(self, db, name):
        self.db, self.name, self.ops = db, name, []
        db.queries.append(self)

    def __getattr__(self, op):                     # select·is_·eq·order·limit·upsert… 전부 기록
        def rec(*a, **k):
            self.ops.append((op, a, k))
            return self
        return rec

    def op(self, name):
        return next((o for o in self.ops if o[0] == name), None)

    def execute(self):
        if self.name in self.db.fail:
            raise RuntimeError(f'{self.name} down')
        up = self.op('upsert')
        if up and self.name == 'news_feed':      # ON CONFLICT DO NOTHING + representation = 새 행만 돌아온다
            keep = self.db.inserted_urls
            return mock.Mock(data=[{'id': 'id-' + r['url'], 'url': r['url'], 'title': r.get('title')}
                                   for r in up[1][0] if keep is None or r['url'] in keep])
        if up:
            return mock.Mock(data=list(up[1][0]))
        return mock.Mock(data=list(self.db.tables.get(self.name, [])))


class TestUrgencyTeamLayerCrawler(unittest.TestCase):
    """#250 크롤러 팀 층 — 공통값·알림은 그대로, 팀 적중은 옆 dict → 새로 저장된 기사만 team_urgency(rule).
    news_feed 벌크 upsert 행은 키 집합이 모두 같고(screen_text 포함, #82·#222) 팀 키가 없어야 한다."""

    COMMON = [{'id': 'c_witness', 'mode': 'min', 'level': '긴급', 'any_words': ['SKT'], 'and_any': [['국감'], ['증인']]}]
    TEAM = {
        5: [{'id': 't5_down', 'team_id': 5, 'mode': 'set', 'level': '참고', 'any_words': ['증인']},
            {'id': 't5_floor', 'team_id': 5, 'mode': 'min', 'level': '보통', 'any_words': ['로밍']}],
        7: [{'id': 't7_up', 'team_id': 7, 'mode': 'min', 'level': '긴급', 'any_words': ['위성']}],
    }

    def setUp(self):
        import crawler
        self.c = crawler
        self._patches = [mock.patch.dict(crawler._TEAM_RULE_HITS, {}, clear=True),
                         mock.patch.dict(crawler._URGENCY_SUMMARY, {}, clear=True)]
        for p in self._patches:
            p.start()

    def tearDown(self):
        for p in reversed(self._patches):
            p.stop()

    def _grade(self, items, summaries=None, ai='보통', team=None):
        import io
        import contextlib
        self.c._URGENCY_SUMMARY.update(summaries or {})
        buf = io.StringIO()
        with contextlib.redirect_stdout(buf):
            stat = self.c.grade_urgency(items, self.COMMON, classify=lambda t, c, s: ai,
                                        team_rules=self.TEAM if team is None else team)
        return stat, buf.getvalue()

    def test_same_keys_screen_text_and_no_team_keys(self):
        items = [{'title': 'SKT 국감 증인 채택', 'url': 'u1'},
                 {'title': '로밍 요금 인하', 'url': 'u2'},
                 {'title': '기지국 소식', 'url': 'u3'}]
        stat, log = self._grade(items, {'u1': '국회 과방위 요약', 'u3': '위성 통신 요약'})
        self.assertEqual(len({frozenset(i) for i in items}), 1, '벌크 upsert는 모든 행의 키 집합이 같아야 한다')
        for k in ('urgency', 'importance', 'urgency_rule', 'screen_text'):
            self.assertIn(k, items[0])
        self.assertFalse([k for i in items for k in i if 'team' in k], '팀 판정은 item 키가 아니라 옆 dict에(#82)')
        self.assertEqual([i['screen_text'] for i in items], ['국회 과방위 요약', None, '위성 통신 요약'])
        self.assertIn('[팀 규칙] 적중 3건(2팀)', log)
        self.assertEqual(stat['team_hits'], {5: 2, 7: 1})

    def test_team_hits_use_common_final_value_as_base(self):
        items = [{'title': 'SKT 국감 증인 채택', 'url': 'u1'},       # 공통 min 긴급 → 팀5 set 참고로 내림
                 {'title': '로밍 요금 인하', 'url': 'u2'},            # 공통 AI 참고 → 팀5 min 보통 = max(참고, 보통)
                 {'title': '기지국 소식', 'url': 'u3'}]               # 팀7 '위성'은 요약에만 있다 → 요약도 본다
        self._grade(items, {'u3': '저궤도 위성 주파수'}, ai='참고')
        self.assertEqual([i['urgency'] for i in items], ['긴급', '참고', '참고'], '공통값은 팀 규칙으로 바뀌지 않는다')
        hits = self.c._TEAM_RULE_HITS
        self.assertEqual(hits['u1'], [{'team_id': 5, 'urgency': '참고', 'rule_id': 't5_down'}])
        self.assertEqual(hits['u2'], [{'team_id': 5, 'urgency': '보통', 'rule_id': 't5_floor'}])
        self.assertEqual(hits['u3'], [{'team_id': 7, 'urgency': '긴급', 'rule_id': 't7_up'}])
        # min의 기준은 AI 원값이 아니라 공통 **최종값**: 공통 규칙이 긴급으로 올린 기사에 팀 min 보통 → 긴급
        items2 = [{'title': 'SKT 국감 증인 로밍', 'url': 'u4'}]
        self._grade(items2, ai='참고', team={5: [self.TEAM[5][1]]})
        self.assertEqual(self.c._TEAM_RULE_HITS['u4'], [{'team_id': 5, 'urgency': '긴급', 'rule_id': 't5_floor'}])

    def test_no_team_rules_no_team_log(self):
        items = [{'title': 'SKT 국감 증인 채택', 'url': 'u1'}]
        stat, log = self._grade(items, team={})
        self.assertNotIn('[팀 규칙]', log)
        self.assertEqual(stat['team_hits'], {})
        self.assertEqual(self.c._TEAM_RULE_HITS, {})
        self.assertIsNone(items[0]['screen_text'])

    def test_team_rule_rows_only_for_inserted(self):
        self.c._TEAM_RULE_HITS.update({
            'u1': [{'team_id': 5, 'urgency': '참고', 'rule_id': 't5_down'},
                   {'team_id': 7, 'urgency': '긴급', 'rule_id': 't7_up'}],
            'u2': [{'team_id': 5, 'urgency': '보통', 'rule_id': 't5_floor'}]})   # u2 = 이미 있던 기사(응답에 없음)
        rows = self.c.team_rule_rows([{'id': 'n1', 'url': 'u1'}, {'id': 'n3', 'url': 'u3'}])
        self.assertEqual(rows, [
            {'news_id': 'n1', 'team_id': 5, 'urgency': '참고', 'source': 'rule', 'rule_id': 't5_down'},
            {'news_id': 'n1', 'team_id': 7, 'urgency': '긴급', 'source': 'rule', 'rule_id': 't7_up'}])
        self.assertEqual(len({frozenset(r) for r in rows}), 1)
        self.assertEqual(self.c.team_rule_rows(None), [])

    def test_save_team_rows_chunks_ignore_duplicates_and_fail_open(self):
        import io
        import contextlib
        self.c._TEAM_RULE_HITS.update({f'u{i}': [{'team_id': 5, 'urgency': '참고', 'rule_id': 't5_down'}]
                                       for i in range(3)})
        inserted = [{'id': f'n{i}', 'url': f'u{i}'} for i in range(3)]
        sb = _RecSb()
        buf = io.StringIO()
        with mock.patch.object(self.c, 'sb', sb), mock.patch.object(self.c, 'TEAM_URGENCY_CHUNK', 2), \
                contextlib.redirect_stdout(buf):
            n = self.c.save_team_rule_rows(inserted)
        self.assertEqual(n, 3)
        ups = [q.op('upsert') for q in sb.queries if q.name == 'team_urgency']
        self.assertEqual([len(u[1][0]) for u in ups], [2, 1])
        for u in ups:     # 기존 팀 행(사람 수정)을 절대 덮지 않는다
            self.assertEqual(u[2], {'on_conflict': 'news_id,team_id', 'ignore_duplicates': True})
        self.assertIn('[팀 규칙] 3건 저장(1팀)', buf.getvalue())
        # 표 장애 → 0, 예외 없이 로그만
        buf = io.StringIO()
        with mock.patch.object(self.c, 'sb', _RecSb(fail={'team_urgency'})), contextlib.redirect_stdout(buf):
            self.assertEqual(self.c.save_team_rule_rows(inserted), 0)
        self.assertIn('[팀 규칙] 저장 실패(무시)', buf.getvalue())
        # 적중은 있는데 새 행이 하나도 안 맞음 → 조용히 넘기지 않는다
        buf = io.StringIO()
        with mock.patch.object(self.c, 'sb', _RecSb()), contextlib.redirect_stdout(buf):
            self.assertEqual(self.c.save_team_rule_rows([]), 0)
        self.assertIn('[팀 규칙] 저장 0건', buf.getvalue())

    def test_save_new_items_end_to_end(self):
        """save_new_items: news_feed upsert 계약 유지 + 응답(새 행)에 있는 기사만 팀 행, 팀 표 장애는 수집을 막지 않는다."""
        import io
        import contextlib
        from datetime import timezone as tz
        pub = datetime.now(tz(timedelta(hours=9))).isoformat()
        items = [{'title': 'SKT 국감 증인 채택', 'url': 'u1', 'published_at': pub, 'content': None},
                 {'title': '위성 통신 정책', 'url': 'u2', 'published_at': pub, 'content': None},
                 {'title': '기지국 소식', 'url': 'u3', 'published_at': pub, 'content': None}]
        self.c._URGENCY_SUMMARY.update({'u1': '요약1', 'u2': '요약2'})

        def run(sb):
            buf = io.StringIO()
            with mock.patch.object(self.c, 'sb', sb), \
                    mock.patch.object(self.c, 'screen_news_items', lambda xs: xs), \
                    mock.patch.object(self.c, 'fetch_article_body', lambda url, src='': (None, None)), \
                    mock.patch.object(self.c.time, 'sleep', lambda s: None), \
                    mock.patch.object(self.c, 'classify_urgency', lambda t, c='', s='': '보통'), \
                    mock.patch.object(self.c, 'load_urgency_rules', lambda: self.COMMON), \
                    mock.patch.object(self.c, 'load_team_urgency_rules', lambda: self.TEAM), \
                    contextlib.redirect_stdout(buf):
                out = self.c.save_new_items([dict(i) for i in items], (set(), set()))
            return out, buf.getvalue()

        sb = _RecSb(inserted_urls={'u1'})              # u2는 동시 실행이 먼저 넣었다(응답에 없음)
        out, log = run(sb)
        self.assertEqual([i['url'] for i in out], ['u1', 'u2', 'u3'])
        nf = [q for q in sb.queries if q.name == 'news_feed']
        self.assertEqual(len(nf), 1)
        up = nf[0].op('upsert')
        self.assertEqual(up[2], {'on_conflict': 'url', 'ignore_duplicates': True})
        self.assertEqual(len({frozenset(r) for r in up[1][0]}), 1)
        self.assertIn('screen_text', up[1][0][0])
        self.assertEqual([r['screen_text'] for r in up[1][0]], ['요약1', '요약2', None])
        tu = [q.op('upsert')[1][0] for q in sb.queries if q.name == 'team_urgency']
        self.assertEqual(tu, [[{'news_id': 'id-u1', 'team_id': 5, 'urgency': '참고', 'source': 'rule',
                                'rule_id': 't5_down'}]])
        self.assertIn('[팀 규칙] 1건 저장(1팀)', log)
        # 팀 표 장애 — 수집 결과는 그대로
        self.c._TEAM_RULE_HITS.clear()
        out, log = run(_RecSb(fail={'team_urgency'}))
        self.assertEqual(len(out), 3)
        self.assertIn('[팀 규칙] 저장 실패(무시)', log)

    def test_feedback_reads_common_rows_only(self):
        sb = _RecSb(tables={'importance_feedback': [{'title': 't', 'user_importance': '긴급'}]})
        import io
        import contextlib
        with mock.patch.object(self.c, 'sb', sb), mock.patch.object(self.c, '_feedback_rows_cache', None), \
                contextlib.redirect_stdout(io.StringIO()):
            rows = self.c._load_feedback_rows()
        self.assertEqual(rows, [{'title': 't', 'user_importance': '긴급'}])
        q = next(q for q in sb.queries if q.name == 'importance_feedback')
        self.assertIn(('is_', ('team_id', 'null'), {}), q.ops, '공통 AI 학습은 공통 행만(E8) — 팀 행은 팀 관점')

    def _load_rules(self, sb):
        import io
        import contextlib
        buf = io.StringIO()
        with mock.patch.object(self.c, 'sb', sb), mock.patch.object(self.c, '_URGENCY_RULES', None), \
                mock.patch.object(self.c, '_TEAM_URGENCY_RULES', None), \
                mock.patch.object(self.c, '_TEAM_RULES_ENABLED', None), \
                mock.patch.object(self.c, '_RULES_LOADED_AT', None), contextlib.redirect_stdout(buf):
            # 로더가 채우는 전역(#251 _TEAM_RULES_ENABLED·_RULES_LOADED_AT)도 되돌린다 — 다른 테스트로 새지 않게
            common = self.c.load_urgency_rules()
            team = self.c.load_team_urgency_rules()
            again = self.c.load_team_urgency_rules()
        return common, team, again, buf.getvalue()

    def test_rule_loading_splits_one_query(self):
        rows = [dict(self.COMMON[0], team_id=None, position=10),
                dict(self.TEAM[5][0], position=10), dict(self.TEAM[7][0], position=20),
                dict(self.TEAM[5][1], position=30),
                {'id': 't9_bad', 'team_id': 9, 'mode': 'max', 'level': '보통', 'any_words': ['x'], 'position': 5}]
        sb = _RecSb(tables={'urgency_rules': rows})
        common, team, again, log = self._load_rules(sb)
        self.assertEqual([r['id'] for r in common], ['c_witness'])
        self.assertEqual({k: [r['id'] for r in v] for k, v in team.items()},
                         {5: ['t5_down', 't5_floor'], 7: ['t7_up']})       # 형식 오류 팀 9는 그 팀만 건너뜀
        self.assertIs(team, again)
        self.assertEqual(len([q for q in sb.queries if q.name == 'urgency_rules']), 1, '실행당 한 번 조회')
        q = sb.queries[0]
        self.assertIn(('eq', ('enabled', True), {}), q.ops)
        self.assertFalse(q.op('is_'), '공통·팀을 한 번에 읽고 나눈다')
        self.assertIn('[규칙] 1개 로드(db)', log)
        self.assertIn('[규칙] 팀 9 규칙 형식 오류', log)
        self.assertIn('[규칙] 팀 규칙 3개(2팀) · 형식 오류로 건너뜀 1팀', log)

    def test_rule_loading_no_team_and_failure(self):
        _, team, _, log = self._load_rules(_RecSb(tables={'urgency_rules': [dict(self.COMMON[0], team_id=None)]}))
        self.assertEqual(team, {})
        self.assertIn('[규칙] 팀 규칙 없음', log)
        common, team, _, log = self._load_rules(_RecSb(fail={'urgency_rules'}))
        self.assertIs(common, self.c.urgency_rules.URGENCY_RULES_FALLBACK)
        self.assertEqual(team, {})
        self.assertIn('[규칙] 8개 로드(fallback)', log)
        self.assertIn('[규칙] 팀 규칙 건너뜀 — 표 조회 실패', log)      # 실패를 '없음'과 섞지 않는다(#183)
        self.assertNotIn('팀 규칙 없음', log)


class TestDashboardCacheBuster(unittest.TestCase):
    """index.html 캐시 번호(?v=YYYYMMDD…)가 각 정적 파일의 마지막 수정일보다 이르면 실패 (2026-09-24).
    system_prompt.js 번호가 09-11에 멈춘 채 파일이 세 번 바뀌어, 캐시가 남은 브라우저는 옛 자문 지시문을 썼다.
    커밋 전 수정분(작업 트리·스테이징)은 번호가 오늘(KST)이어야 한다. git이 없거나 기록이 없으면 건너뛴다."""

    FILES = ('app.js', 'styles.css', 'system_prompt.js', 'supabase/functions/_shared/cite_verify.js',
             'supabase/functions/_shared/rag_core.js', 'supabase/functions/_shared/urgency_rules.js',
             'lawmap_positions.json')   # 관계도 좌표 파일(#255) — 주소는 index.html 머리 window.LAWMAP_POS_URL

    def _git(self, *args):
        import subprocess
        r = subprocess.run(['git', '-C', _ROOT] + list(args), capture_output=True, text=True, encoding='utf-8')
        return r.returncode, (r.stdout or '').strip()

    def test_buster_not_older_than_file(self):
        from datetime import timezone as tz
        try:
            rc, _ = self._git('rev-parse', '--git-dir')
        except Exception:
            self.skipTest('git 없음')
        if rc != 0:
            self.skipTest('git 저장소 아님')
        html = open(os.path.join(_ROOT, 'index.html'), encoding='utf-8').read()
        kst = tz(timedelta(hours=9))
        today = datetime.now(kst).strftime('%Y%m%d')
        for f in self.FILES:
            m = re.search(re.escape(f) + r'\?v=(\d{8})', html)
            self.assertIsNotNone(m, f'index.html에 {f}?v= 없음')
            buster = m.group(1)
            dirty = self._git('diff', '--quiet', 'HEAD', '--', f)[0] != 0
            if dirty:
                self.assertEqual(buster, today, f'{f}: 커밋 전 수정이 있는데 캐시 번호가 {buster} — 오늘({today})로 올릴 것')
                continue
            rc, ct = self._git('log', '-1', '--format=%ct', '--', f)
            if rc != 0 or not ct:
                continue
            last = datetime.fromtimestamp(int(ct), kst).strftime('%Y%m%d')
            self.assertGreaterEqual(buster, last, f'{f}: 마지막 수정 {last} > 캐시 번호 {buster} — index.html의 ?v=를 올릴 것')


class TestTextEncodingIntact(unittest.TestCase):
    """저장소 글 파일의 글자 깨짐 검사(2026-10-13 — 2439405에서 index.html 캐시 번호 한 줄을 PowerShell로 고치다
    파일 전체가 CP949로 읽혀 UTF-8(BOM)로 다시 저장됐고, 대시보드 제목·메뉴가 「?듭떊 ?뺤콉」으로 25분 깨졌다).
    작업 트리 파일을 읽으므로 커밋 전 수정분도 본다. 세 가지: ① UTF-8 BOM 없음 ② 엄격한 UTF-8로 읽힘
    ③ 한글 50자 이상인 파일에서 (KS X 1001 2,350자 밖 한글 + 한자) / 한글 ≤ 3 % — 깨진 판은 100 %(희귀 4,701 +
    한자 1,756 / 한글 6,417), 정상 856개 파일 중 최대 0.5 %."""

    EXTS = ('.html', '.js', '.css', '.json', '.ts', '.py', '.md', '.yml', '.yaml', '.sql', '.txt', '.toml', '.ps1')
    MAX_RATIO = 0.03

    def test_no_bom_and_no_mojibake(self):
        import subprocess
        try:
            r = subprocess.run(['git', '-C', _ROOT, '-c', 'core.quotepath=off', 'ls-files', '-z'], capture_output=True)
        except Exception:
            self.skipTest('git 없음')
        if r.returncode != 0:
            self.skipTest('git 저장소 아님')
        ksx = {bytes([a, b]).decode('cp949') for a in range(0xB0, 0xC9) for b in range(0xA1, 0xFF)}
        hangul_re, hanja_re = re.compile('[가-힣]'), re.compile('[一-鿿]')
        bad = []
        for f in r.stdout.decode('utf-8').split('\0'):
            path = os.path.join(_ROOT, f)
            if not f.endswith(self.EXTS) or not os.path.isfile(path):
                continue
            with open(path, 'rb') as fh:
                raw = fh.read()
            if raw[:3] == b'\xef\xbb\xbf':
                bad.append(f'{f}: UTF-8 BOM')
                continue
            try:
                text = raw.decode('utf-8')
            except UnicodeDecodeError as e:
                bad.append(f'{f}: UTF-8 아님 ({e})')
                continue
            hs = hangul_re.findall(text)
            if len(hs) < 50:
                continue
            odd = sum(1 for c in hs if c not in ksx) + len(hanja_re.findall(text))
            if odd / len(hs) > self.MAX_RATIO:
                bad.append(f'{f}: 깨진 글자로 보임 (희귀 한글+한자 {odd} / 한글 {len(hs)})')
        self.assertEqual(bad, [], '글자 깨짐 — PowerShell Get-Content/Set-Content로 고친 파일이면 git으로 되돌리고 '
                                  'Edit 도구로 다시 고칠 것:\n' + '\n'.join(bad))


class TestSecurityBlueprint(unittest.TestCase):
    """DB 설계도(docs/db_baseline) 권한 정적 시험(#29x, 2026-10-10 — 시스템 평가 보안 판정 Q7 ③, 네트워크 0).
    anon(공개 키)은 읽기만: 표·칸 GRANT는 SELECT만(예외 lawmap_proposals INSERT — 비로그인 관계도 요청),
    시퀀스 GRANT 없음, anon·PUBLIC이 실행하는 SECURITY DEFINER는 비밀값 RPC 4개뿐(team_alerts_export #342-보론6 12-09). 실DB는 security_audit()이
    매일 보고, 이 시험은 설계도를 재생성해 커밋하는 순간 같은 규칙을 본다. 허용 목록을 바꾸려면 두 곳을 함께."""

    ANON_DEFINER_OK = {'people_export', 'team_alerts_export', 'team_rules_export', 'team_urgency_export'}
    ANON_WRITE_OK = {('lawmap_proposals', 'INSERT')}

    def _read(self, name):
        return open(os.path.join(_ROOT, 'docs', 'db_baseline', name), encoding='utf-8').read()

    def test_anon_table_and_column_grants_select_only(self):
        bad = []
        for m in re.finditer(r'^grant (.+?) on (sequence |function )?public\.(\w+)(?:\(.*?\))? to anon;$',
                             self._read('60_grants.sql'), re.M):
            privs, kind, obj = m.group(1), m.group(2), m.group(3)
            if kind:
                if kind.strip() == 'sequence':
                    bad.append(f'sequence {obj}: {privs}')
                continue
            for p in re.findall(r'([A-Z]+)(?:\s*\([^)]*\))?', privs):
                if p != 'SELECT' and (obj, p) not in self.ANON_WRITE_OK:
                    bad.append(f'{obj}: {p}')
        self.assertEqual(bad, [], 'anon에 SELECT 밖 권한 — 회수하거나 허용 목록(security_audit()·이 시험)을 함께 고칠 것')

    def test_anon_public_definer_only_secret_rpcs(self):
        fns = self._read('20_functions.sql')
        definer = set()
        for blk in re.split(r'(?m)^CREATE OR REPLACE FUNCTION ', fns)[1:]:
            name = re.match(r'public\.(\w+)\(', blk)
            head = blk.split('AS $', 1)[0]
            if name and 'SECURITY DEFINER' in head:
                definer.add(name.group(1))
        self.assertGreater(len(definer), 10, '20_functions.sql에서 SECURITY DEFINER를 못 읽음 — 형식이 바뀌었나')
        grants = self._read('60_grants.sql')
        anon = set(re.findall(r'^grant EXECUTE on function public\.(\w+)\(.*\) to anon;$', grants, re.M))
        public = set(re.findall(r'^grant EXECUTE on function public\.(\w+)\(.*\) to public;$', grants, re.M))
        self.assertEqual(sorted(definer & anon), sorted(self.ANON_DEFINER_OK),
                         'anon이 실행하는 SECURITY DEFINER는 비밀값 RPC 3개뿐이어야 한다(#186·#29x)')
        self.assertEqual(sorted(definer & public), [], 'PUBLIC이 실행하는 SECURITY DEFINER가 있으면 anon도 실행한다')

    def test_default_privileges_closed(self):
        # 함수의 PUBLIC EXECUTE는 내장 기본값이라 전역 행으로만 빠진다(스키마 단위 revoke는 무동작) — 10-10 Fable 점검 Q-a
        path = os.path.join(_ROOT, 'docs', 'db_baseline', '62_default_privileges.sql')
        self.assertTrue(os.path.isfile(path), '62_default_privileges.sql 없음 — py -3.12 tools_db_baseline.py')
        src = open(path, encoding='utf-8').read()
        self.assertNotIn('전역 함수 기본 항목 없음', src, '새 함수가 PUBLIC EXECUTE를 받는 상태')
        self.assertIsNone(re.search(r'in schema public grant [^;]* to anon;', src), 'public 새 객체가 anon에 열림')
        self.assertIsNone(re.search(r'in schema public grant [^;]* on functions to (authenticated|public);', src),
                          'public 새 함수가 로그인 계정 전원에 열림(새 RPC는 마이그레이션에서 명시 grant)')
        self.assertRegex(src, r'for role postgres revoke all on functions from public')
        self.assertIsNone(re.search(r'for role postgres grant [^;]* on functions to public;', src))
        self.assertRegex(src, r'in schema extensions grant EXECUTE on functions to public;',
                         'extensions 스키마는 PUBLIC 유지(postgres 소유 확장 설치·갱신이 깨지지 않게)')

    def test_voyage_embed_gate(self):
        src = open(os.path.join(_ROOT, 'supabase', 'functions', 'voyage-embed', 'index.ts'), encoding='utf-8').read()
        for needle in ('auth.getUser', 'approved', 'MAX_QUERY_CHARS', 'recordApiUsage', 'corsHeaders('):
            self.assertIn(needle, src, f'voyage-embed 관문/상한/기록 요소 {needle} 가 없음(#29x)')


class TestAdvisoryStreamBlockJoin(unittest.TestCase):
    """자문 스트림 text 블록 잇기(#282, 2026-10-05) — app.js callClaude·rag.ts callSonnet 두 곳이 같은 규칙이어야 한다.
    웹검색 도구가 있으면 옮겨 적은 인용 구간이 citations:[] 달린 별도 text 블록으로 와서, 「text 블록 시작마다 빈 줄」이면
    문장 한가운데가 끊긴다(10-05 실측 67답에서 827곳 중 825곳). 빈 줄은 앞 text 블록 뒤에 비본문 블록이 끼었을 때만."""

    def _src(self, rel):
        return open(os.path.join(_ROOT, rel), encoding='utf-8').read()

    def test_blank_line_only_after_non_text_block(self):
        for rel, var in (('app.js', 'aiText'), ('supabase/functions/_shared/rag.ts', 'text')):
            src = self._src(rel)
            self.assertIn('if (afterNonText && ' + var + ' && !/\\n\\s*$/.test(' + var + ')) ' + var + " += '\\n\\n';", src, rel)
            self.assertIn('afterNonText = false;', src, rel)
            self.assertIn('} else afterNonText = true;', src, rel)
            # 옛 규칙(text 블록 시작마다 빈 줄)으로 되돌아가지 않았는지
            self.assertNotRegex(src, r"type === 'text' && " + var + r" && !/\\n\\s\*\$/\.test\(" + var + r"\)\) " + var + r" \+= '\\n\\n'", rel)


class TestSpeakerNormalize(unittest.TestCase):
    """#164: 호환 한자(U+F900~) 발언자명이 표준 한자로 모여야 인물 명부가 갈라지지 않는다."""

    def test_compat_hanja_collapses(self):
        import assembly_minutes as am
        self.assertEqual(am.normalize_speaker('\uf90a\u6210\u6cf0'), '\u91d1\u6210\u6cf0')  # 金成泰
        self.assertEqual(am.normalize_speaker('\uf9c9\u69ae\u590f'), '\u67f3\u69ae\u590f')  # 柳榮夏

    def test_title_strip_still_works(self):
        import assembly_minutes as am
        self.assertEqual(am.normalize_speaker('최민희 위원장'), '최민희')
        self.assertEqual(am.normalize_speaker('위원장 최민희'), '최민희')


class TestPeopleRegisterThreshold(unittest.TestCase):
    """#164: 의원·위원장은 1건, 통신사 임원은 무조건, 그 외 정부·참고인만 4건 이상."""

    def _decide(self, poss, n, name):
        import tools_people_refresh as tp
        is_member = bool(set(poss) & tp.MEMBER_POS)
        is_telco = (any(tp.TELCO_ORG.search(p) for p in poss)
                    or (name in tp.TELCO_NAMES
                        and any(w in p for p in poss for w in tp.WITNESS_POS)))
        return (is_member or is_telco or n >= 4), is_member

    def test_member_one_speech_registers(self):
        self.assertEqual(self._decide(['위원'], 1, '최혁진'), (True, True))
        self.assertEqual(self._decide(['의원'], 1, '이언주'), (True, True))

    def test_telco_ceo_registers_even_as_witness(self):
        # 회의록 직함이 '증인' 하나뿐인 실제 사례 — 이름 명단이 없으면 못 걸러진다
        self.assertEqual(self._decide(['증인'], 2, '김영섭'), (True, False))
        self.assertEqual(self._decide(['증인'], 1, '하현회'), (True, False))
        # 소속이 드러난 직함은 이름 명단 없이도 통과
        self.assertEqual(self._decide(['㈜LG유플러스부사장'], 3, '박형일'), (True, False))

    def test_other_witness_still_needs_four(self):
        self.assertEqual(self._decide(['증인'], 3, '홍길동'), (False, False))
        self.assertEqual(self._decide(['증인'], 4, '홍길동'), (True, False))

    def test_telco_name_alone_is_not_enough(self):
        # 동명이인 방어 — 증인·참고인 자격이 아니면 이름만으로는 등록하지 않는다
        self.assertEqual(self._decide(['한국인터넷진흥원장직무대행'], 1, '박정호'), (False, False))


class TestPersonRoleKind(unittest.TestCase):
    """#166: 자격이 바뀐 인물 — kind는 현재 자격(최신 발언 직함)으로 매번 다시 계산한다."""

    def _kind(self, latest_pos):
        import tools_people_refresh as tp
        return '의원' if latest_pos in tp.MEMBER_POS else '정부·참고인'

    def test_kind_follows_latest_position(self):
        # 이진숙: 방통위원장(15건) → 과방위원(1건). 현재 자격이 위원이므로 '의원'
        self.assertEqual(self._kind('위원'), '의원')
        # 김민석: 위원 → 국무총리. 현재 자격이 정부이므로 '정부·참고인'
        self.assertEqual(self._kind('국무총리'), '정부·참고인')

    def test_member_pos_covers_deputy_chair_titles(self):
        import tools_people_refresh as tp
        # 2026-09-13까지 빠져 있던 의원석 직함들
        for pos in ('소위원장대리', '소위원장직무대리', '위원장직무대리', '반장'):
            self.assertIn(pos, tp.MEMBER_POS, pos + ' 이 의원석 직함에 없다')


class TestPruneOrphanTerms(unittest.TestCase):
    """morning_briefing._prune_orphan_terms — 본문과 연결되지 않는 기술 용어 제거 (#161-보론13)

    독립 채점에서 세 날 연속 지적: '솔트 타이푼'이 용어로 올라 있는데 그 사건은 두 섹션 어디에도
    없었고, '저궤도 맨팩 안테나'는 출처 기사 자체가 실리지 않았다. 프롬프트로도 막지만
    모델이 어기는 날이 있어 코드에서 한 번 더 거른다.
    """

    def _sample(self, terms):
        body = ('[주요 뉴스]' + chr(10)
                + '- 솔트 타이푼 침해 정황 확인 [ID:x]' + chr(10)
                + '  -> AI-RAN 적용 사례도 함께 공개됐다' + chr(10) + chr(10))
        seg = chr(10).join('* ' + t for t in terms)
        return (body + '[새로 추가된 기술 용어]' + chr(10) + seg + chr(10) + chr(10)
                + '[저장 결과]' + chr(10) + '뉴스 21건 / 기술 용어 ' + str(len(terms)) + '건')

    def test_drops_terms_absent_from_body(self):
        import morning_briefing as mb
        t = self._sample(['솔트 타이푼: 중국 연계 해킹 조직',
                          '저궤도 맨팩 안테나: 이동식 위성 안테나',
                          'AI-RAN: 무선 접속망에 AI를 적용하는 구조'])
        out = mb._prune_orphan_terms(t.replace('* ', '\u2022' + ' '))
        self.assertIn('솔트 타이푼', out)
        self.assertIn('AI-RAN', out)
        self.assertNotIn('맨팩', out)

    def test_fixes_saved_count(self):
        import morning_briefing as mb
        t = self._sample(['솔트 타이푼: 중국 연계 해킹 조직',
                          '저궤도 맨팩 안테나: 이동식 위성 안테나'])
        out = mb._prune_orphan_terms(t.replace('* ', '\u2022' + ' '))
        self.assertIn('기술 용어 1건', out)

    def test_no_section_is_passthrough(self):
        import morning_briefing as mb
        t = '[주요 뉴스]' + chr(10) + '- 아무 기사 [ID:x]'
        self.assertEqual(mb._prune_orphan_terms(t), t)


class TestBriefingBodyAndTitleGuards(unittest.TestCase):
    """morning_briefing — 본문 미확보 판정·제목 복원·매체명 정규화 (#161-보론14)

    셋 다 독립 채점에서 반복 지적된 것을 코드로 막는 장치다.
    프롬프트로만 막으면 하루 3~4건씩 남는다는 것이 회차마다 확인됐다.
    """

    def test_menu_only_body_is_not_real(self):
        import morning_briefing as mb
        menu = ('최종편집 2026-09-13 16:38 (일) 로그인 회원가입 전체보기 산업 ICT·AI '
                '소재에너지 모빌리티 식품유통 게임콘텐츠 바이오헬스 경제 금융 증시 부동산 정치 국제 사회')
        self.assertFalse(mb._has_real_body({'content': menu}))

    def test_real_article_passes(self):
        import morning_briefing as mb
        art = ('과학기술정보통신부는 13일 이동통신 3사에 대한 실태점검 결과를 발표했다. '
               '점검 대상은 전년도 매출 1조원 이상 사업자이며 10월 1일부터 적용된다.')
        self.assertTrue(mb._has_real_body({'content': art}))

    def test_short_body_is_not_real(self):
        import morning_briefing as mb
        self.assertFalse(mb._has_real_body({'content': '짧은 안내문'}))

    def test_truncated_title_is_restored(self):
        import morning_briefing as mb
        full = '류신환 위원 "일률적 규제나 정부 개입은 지양해야"'
        uid = '11111111-2222-3333-4444-555555555555'
        line = ('•' + ' ' + '🟡' + ' 류신환 위원 "일률적 규제나... (관련 보도 3건) '
                + '— sbs [ID:' + uid + ']')
        out = mb._restore_titles(line, [{'id': uid, 'title': full}])
        self.assertIn(full, out)
        self.assertIn('(관련 보도 3건)', out)
        self.assertIn('[ID:' + uid + ']', out)

    def test_intact_title_is_untouched(self):
        import morning_briefing as mb
        uid = '11111111-2222-3333-4444-555555555555'
        line = '•' + ' ' + '🟡' + ' 멀쩡한 제목 — sbs [ID:' + uid + ']'
        self.assertEqual(mb._restore_titles(line, [{'id': uid, 'title': '다른 제목'}]), line)

    def test_source_slug_becomes_korean_name(self):
        import morning_briefing as mb
        self.assertEqual(mb._pretty_source('hellot'), '헬로티')
        self.assertEqual(mb._pretty_source('ggilbo'), '금강일보')
        # 매핑에 없으면 원래 값을 그대로 둔다(fail-soft)
        self.assertEqual(mb._pretty_source('연합뉴스'), '연합뉴스')
        self.assertEqual(mb._pretty_source('알수없는매체'), '알수없는매체')


class TestOkfDriftCheck(unittest.TestCase):
    """㉑ okf_drift_check — OKF 요약(kb_documents) ↔ 조문 현행본(law_watch) 판 대조 (#197)"""

    KB = [
        {'title': '개인정보 보호법 시행령', 'law_type': '대통령령', 'law_number': '제36121호',
         'enforcement_date': '2026-08-20', 'path': 'laws/privacy-act/enforcement_decree_36121.md'},
        {'title': '전파법 시행규칙', 'law_type': '과학기술정보통신부령', 'law_number': '제156호',
         'enforcement_date': '2025-10-01', 'path': 'laws/radio-act/enforcement_rule.md'},
        {'title': '방송통신기자재등의 적합성평가에 관한 고시 (과기정통부고시 제2026-10호)',
         'law_type': '과학기술정보통신부고시', 'law_number': '제2026-10호',
         'enforcement_date': '2026-02-10', 'path': 'laws/radio-act/ca/msit_2026_10.md'},
        {'title': '방송통신기자재등의 적합성평가에 관한 고시 (국립전파연구원고시 제2026-4호)',
         'law_type': '국립전파연구원고시', 'law_number': '제2026-4호',
         'enforcement_date': '2026-07-24', 'path': 'laws/radio-act/ca/rra_2026_4.md'},
        {'title': '방송통신기자재등의 적합성평가에 관한 고시 (과기정통부고시 제2025-56호) [시행예정 2026.11.6.]',
         'law_type': '과학기술정보통신부고시', 'law_number': '제2025-56호',
         'enforcement_date': '2026-11-06', 'path': 'laws/radio-act/ca/msit_2025_56.md'},
        {'title': '금지행위 위반에 대한 과징금 부과 세부기준', 'law_type': '방송통신위원회고시',
         'law_number': '제2026-11호', 'enforcement_date': '2026-05-18', 'path': 'laws/tba/penalty.md'},
        {'title': 'ITU-R 권고 M.1036', 'law_type': 'ITU-R 권고', 'law_number': 'M.1036-6',
         'enforcement_date': None, 'path': 'itu/m1036.md'},
    ]
    WATCH = [
        {'doc_name': '개인정보 보호법 시행령(대통령령)(제36671호)(20260911)'},
        {'doc_name': '전파법 시행규칙(과학기술정보통신부령)(제00156호)(20251001)'},
        {'doc_name': '방송통신기자재등의 적합성평가에 관한 고시(국립전파연구원고시)(제2026-4호)(20260724)'},
        {'doc_name': '금지행위 위반에 대한 과징금 부과 세부기준(방송미디어통신위원회고시)(제2026-11호)(20260518)'},
    ]

    def test_norm_no_ignores_leading_zeros_and_labels(self):
        import okf_drift_check as od
        self.assertEqual(od.norm_no('제00156호'), od.norm_no('제156호'))
        self.assertEqual(od.norm_no('제2026-4호'), '2026-4')
        self.assertNotEqual(od.norm_no('제2026-4호'), od.norm_no('제2026-10호'))

    def test_drift_only_for_real_version_mismatch(self):
        import okf_drift_check as od
        drift = od.find_drift(self.KB, self.WATCH, today='20260924')
        titles = [d['title'] for d in drift]
        # 진짜 어긋남: 요약 36121(8/20) vs 조문 36671(9/11)
        self.assertEqual(titles, ['개인정보 보호법 시행령'])
        self.assertEqual(drift[0]['cur_no'], '제36671호')
        self.assertEqual(drift[0]['kb_enf'], '20260820')

    def test_zero_padded_number_is_not_drift(self):
        import okf_drift_check as od
        self.assertEqual(od.find_drift([self.KB[1]], self.WATCH, today='20260924'), [])

    def test_same_title_other_agency_is_not_compared(self):
        """적합성평가 고시: kb 과기정통부판은 law_watch 전파연구원 행과 짝짓지 않는다(대조 불가 ≠ 어긋남)"""
        import okf_drift_check as od
        self.assertEqual(od.find_drift([self.KB[2], self.KB[3]], self.WATCH, today='20260924'), [])

    def test_future_enforcement_summary_is_skipped(self):
        import okf_drift_check as od
        watch = self.WATCH + [{'doc_name': '방송통신기자재등의 적합성평가에 관한 고시(과학기술정보통신부고시)(제2026-10호)(20260210)'}]
        self.assertEqual(od.find_drift([self.KB[4]], watch, today='20260924'), [])
        # 시행일이 도래하면 그때부터 대조 대상 — 같은 소관의 조문(2026-10호)과 다르므로 어긋남
        self.assertEqual(len(od.find_drift([self.KB[4]], watch, today='20261110')), 1)

    def test_agency_rename_alias_matches(self):
        """방송통신위원회 → 방송미디어통신위원회 개명: kb 옛 이름과 law_watch 새 이름을 같은 소관으로 본다"""
        import okf_drift_check as od
        self.assertEqual(od.find_drift([self.KB[5]], self.WATCH, today='20260924'), [])

    def test_rows_without_number_are_ignored(self):
        import okf_drift_check as od
        self.assertEqual(od.find_drift([self.KB[6]], self.WATCH, today='20260924'), [])

    def test_signature_changes_with_set(self):
        import okf_drift_check as od
        a = od.find_drift(self.KB, self.WATCH, today='20260924')
        self.assertNotEqual(od.drift_signature(a), od.drift_signature([]))
        self.assertEqual(od.drift_signature(a), od.drift_signature(list(a)))

    def test_message_has_resolution_and_instruction(self):
        import okf_drift_check as od
        drift = od.find_drift(self.KB, self.WATCH, today='20260924')
        msg = od.format_message(drift)
        self.assertIn('OKF 요약 갱신 필요 1건', msg)
        self.assertIn('제36671호', msg)
        self.assertIn('세션에서', msg)
        self.assertIn('해소', od.format_message([]))

    def test_renamed_law_pairs_through_replaced_history(self):
        """#333 법제처 명칭 변경 — 요약 제목은 옛 이름이라 이름 대조로는 짝이 없다. 교체 이력(law_pending
        replaced)의 구본→새 판 이름 짝으로 한 번 더 찾고, renamed_from/to를 달아 okf_refresh가 제목을 바꾼다."""
        import okf_drift_check as od
        old, new = '전기통신금융사기 피해 방지 및 피해금 환급에 관한 특별법', '전기통신금융사기 피해 방지 및 피해자산 환급에 관한 특별법'
        kb = [{'title': old, 'law_type': '법률', 'law_number': '제21909호', 'enforcement_date': '2026-09-08',
               'path': 'laws/telecom-fraud-act/x_21909.md'}]
        watch = [{'doc_name': f'{new}(법률)(제22047호)(20261002)'}]
        replaced = [{'watch_doc_name': f'{old}(법률)(제21909호)(20260908)', 'doc_name': watch[0]['doc_name']},
                    {'watch_doc_name': '전파법(법률)(제1호)(20260101)', 'doc_name': '전파법(법률)(제2호)(20260201)'}]
        ren = od.renames_from_replaced(replaced)
        self.assertEqual(list(ren.values()), [(old, new)])                    # 이름이 같은 교체는 짝에 안 넣는다
        self.assertEqual(od.find_drift(kb, watch, today='20261101'), [])       # 종전: 짝 없음 → 조용히 빠짐
        d = od.find_drift(kb, watch, today='20261101', renames=ren)
        self.assertEqual(len(d), 1)
        self.assertEqual((d[0]['cur_no'], d[0]['renamed_from'], d[0]['renamed_to']), ('제22047호', old, new))


class TestLawSyncReport(unittest.TestCase):
    """㉒ law_sync 교체 완료 통지 서식 (#197) — 청크 급변 경고·실패·OKF 어긋남"""

    def _report(self, old_count, new_count):
        return [{'law_name': '항공안전법', 'old_no': '제21268호', 'old_enf': '20260701',
                 'new_no': '제21822호', 'new_enf': '20260917',
                 'old_count': old_count, 'new_count': new_count, 'deleted': [], 'note': ''}]

    def test_normal_change_has_no_warning(self):
        import law_sync
        msg = law_sync.format_sync_report(self._report(73, 83), [], drift=[], keep_old=True, now='09/24 11:40')
        self.assertIn('법령 자동 현행화 완료 1건', msg)
        self.assertIn('제21268호(20260701) → <b>제21822호</b>(20260917) · 청크 73→83', msg)
        self.assertIn('구판 보존(--keep-old)', msg)
        self.assertNotIn('급변', msg)
        self.assertIn('OKF 요약은 모두 조문 판과 일치', msg)

    def test_default_now_path(self):
        """운영 호출(_notify_sync_result)은 now를 넘기지 않는다 — 그 경로의 timedelta 미import로
        교체한 날마다 완료 통지가 NameError로 죽고 있었다(#197~#219). 테스트가 now를 늘 넘겨 놓쳤다."""
        import law_sync
        msg = law_sync.format_sync_report(self._report(73, 83), [], drift=[], keep_old=True)
        self.assertRegex(msg, r'\(\d\d/\d\d \d\d:\d\d\)')

    def test_chunk_jump_is_flagged(self):
        """청크 300→12: 동명이법·취득 누락 의심 — 무인 교체가 조용히 지나가지 않게 표시"""
        import law_sync
        msg = law_sync.format_sync_report(self._report(300, 12), [], drift=[], now='09/24 11:40')
        self.assertIn('청크 수 급변', msg)
        msg2 = law_sync.format_sync_report(self._report(50, 120), [], drift=[], now='09/24 11:40')
        self.assertIn('청크 수 급변', msg2)

    def test_failures_and_drift_are_listed(self):
        import law_sync
        drift = [{'title': '항공안전법', 'kb_no': '제21268호', 'kb_enf': '20260701',
                  'cur_no': '제21822호', 'cur_enf': '20260917', 'path': 'x.md', 'doc_name': 'd'}]
        msg = law_sync.format_sync_report(self._report(73, 83), [('전파법', '법제처 미매칭')],
                                          drift=drift, now='09/24 11:40')
        self.assertIn('현행화 실패 1건', msg)
        self.assertIn('전파법: 법제처 미매칭', msg)
        self.assertIn('OKF 요약 갱신 필요 1건', msg)
        self.assertIn('세션에서', msg)

    def test_drift_check_failure_is_visible(self):
        import law_sync
        msg = law_sync.format_sync_report(self._report(73, 83), [], drift=None, now='09/24 11:40')
        self.assertIn('OKF 요약 대조 실패', msg)

    def test_reentry_note_is_shown(self):
        import law_sync
        rep = self._report(73, 83)
        rep[0]['note'] = '재진입 정리(current 구본 1건 강등)'
        msg = law_sync.format_sync_report(rep, [], drift=[], now='09/24 11:40')
        self.assertIn('재진입 정리', msg)


class TestOkfRefresh(unittest.TestCase):
    """㉓ okf_refresh — OKF 요약 자동 갱신의 순수 부품 (#198): path·호수·조문 차이·출력 검증·통지"""

    def test_kb_law_number_normalizes_api_style(self):
        import okf_refresh as orf
        self.assertEqual(orf.kb_law_number('제00160호'), '제160호')
        self.assertEqual(orf.kb_law_number('제2026-26호'), '제2026-26호')
        self.assertEqual(orf.ymd_dash('20260910'), '2026-09-10')

    def test_new_doc_path_replaces_version_tag(self):
        import okf_refresh as orf
        self.assertEqual(orf.new_doc_path('laws/privacy-act/enforcement_decree_36121.md', '제36671호'),
                         'laws/privacy-act/enforcement_decree_36671.md')
        self.assertEqual(orf.new_doc_path('laws/tba/notices/prohibited_conduct_handling.md', '제2026-26호'),
                         'laws/tba/notices/prohibited_conduct_handling_2026_26.md')
        self.assertEqual(orf.new_doc_path('laws/radio-act/ca/msit_2026_10.md', '제2026-12호'),
                         'laws/radio-act/ca/msit_2026_12.md')
        # 같은 호수로 다시 돌면 이름이 겹치지 않게
        self.assertNotEqual(orf.new_doc_path('laws/x/a_36671.md', '제36671호'), 'laws/x/a_36671.md')

    def test_retitle_only_when_number_in_title(self):
        import okf_refresh as orf
        self.assertEqual(orf.retitle('개인정보 보호법 시행령', '제36121호', '제36671호'), '개인정보 보호법 시행령')
        self.assertEqual(orf.retitle('적합성평가 고시 (과기정통부고시 제2026-10호)', '제2026-10호', '제2026-12호'),
                         '적합성평가 고시 (과기정통부고시 제2026-12호)')

    def test_article_diff_classifies_changes(self):
        import okf_refresh as orf
        old = [('제1조', '목적'), ('제2조', '정의 가'), ('제3조', '삭제될 조문'), ('', '부칙')]
        new = [('제1조', '목적'), ('제2조', '정의 나'), ('제4조', '신설'), ('', '부칙')]
        d = orf.article_diff(old, new)
        self.assertEqual(d['added'], ['제4조'])
        self.assertEqual(d['removed'], ['제3조'])
        self.assertEqual(d['changed'], ['제2조'])
        self.assertIn('개정된 제2조', d['text'])
        self.assertIn('정의 가', d['text'])          # 구판 원문이 실린다
        self.assertNotIn('정의 나', d['text'])       # 새 판은 전문 블록에 있으므로 중복 안 함

    def test_article_diff_ignores_whitespace_only(self):
        import okf_refresh as orf
        d = orf.article_diff([('제1조', '목적  이다')], [('제1조', '목적 이다')])
        self.assertEqual(d['changed'], [])

    def _md(self, body_len=1200, with_citations=True, fence=False, no=' 제2026-26호'):
        body = ('# 요약\n\n**제2026-26호(2026-09-10 시행) 개정 요지**: 제5조 개정.\n\n' + ('가' * body_len)
                + '\n\n# 실무 체크리스트\n\n- [ ] 확인\n' + ('\n# Citations\n\n[1] 문서\n' if with_citations else ''))
        md = ('---\ntype: Notice\ntitle: 규정\nlaw_number:' + no + '\nenforcement_date: 2026-09-10\nstatus: current\n---\n\n' + body)
        return ('```markdown\n' + md + '\n```') if fence else md

    def test_validate_output_accepts_normal_document(self):
        import okf_refresh as orf
        meta = {'new_no': '제2026-26호'}
        fm, body = orf.validate_output(self._md(), '나' * 1000, 'laws/x/y_2026_26.md', meta)
        self.assertEqual(fm.get('law_number'), '제2026-26호')
        self.assertTrue(body.startswith('# 요약'))
        # 코드펜스로 감싸 와도 벗겨서 통과
        fm2, _ = orf.validate_output(self._md(fence=True), '나' * 1000, 'laws/x/y.md', meta)
        self.assertEqual(fm2.get('status'), 'current')

    def test_validate_output_rejects_truncated_and_bloated(self):
        import okf_refresh as orf
        meta = {'new_no': '제2026-26호'}
        with self.assertRaises(ValueError):          # Citations 없음 = 끝까지 생성 안 됨
            orf.validate_output(self._md(with_citations=False), '나' * 1000, 'laws/x/y.md', meta)
        with self.assertRaises(ValueError):          # 분량 급변(구판 1만 자 → 1천 자)
            orf.validate_output(self._md(), '나' * 10000, 'laws/x/y.md', meta)
        with self.assertRaises(ValueError):          # 새 호수가 어디에도 없음
            orf.validate_output(self._md(no=' 제2026-11호').replace('제2026-26호', '제2026-11호'),
                                '나' * 1000, 'laws/x/y.md', meta)
        with self.assertRaises(ValueError):          # frontmatter 없음
            orf.validate_output('# 요약\n' + '가' * 1200 + '\n# Citations\n', '나' * 1000, 'laws/x/y.md', meta)

    def test_validate_output_fills_placeholder_number(self):
        """시험 실행 실측: 규칙문의 '제N호'를 제목에 그대로 베낀 문서 → 실제 호수로 바꿔 통과"""
        import okf_refresh as orf
        md = self._md().replace('**제2026-26호(2026-09-10 시행) 개정 요지**', '**제N호(2026-09-10 시행) 개정 요지**')
        _, body = orf.validate_output(md, '나' * 1000, 'laws/x/y.md', {'new_no': '제2026-26호'})
        self.assertIn('**제2026-26호(2026-09-10 시행) 개정 요지**', body)
        self.assertNotIn('제N호', body)

    def test_validate_output_rewrites_block_labels_but_rejects_whole_block(self):
        """첫 체인 실행 실측: '[새 판 전문]에 따르면' 같은 언급만으로 기각돼 $0.38이 버려짐 → 언급은 풀어 쓰고 통째 혼입만 기각"""
        import okf_refresh as orf
        meta = {'new_no': '제2026-26호'}
        md = self._md().replace('제5조 개정.', '제5조 개정([새 판 전문]에 따르면, [직전 판과의 조문 차이] 참조).')
        _, body = orf.validate_output(md, '나' * 1000, 'laws/x/y.md', meta)
        self.assertIn('새 판 조문에 따르면', body)
        self.assertNotIn('[새 판 전문]', body)
        self.assertNotIn('[직전 판과의 조문 차이]', body)
        md2 = self._md().replace('제5조 개정.', '제5조 개정.\n[메타]\ntitle=규정 / law_type=고시\n')
        with self.assertRaises(ValueError):
            orf.validate_output(md2, '나' * 1000, 'laws/x/y.md', meta)

    def test_report_lists_cost_diff_and_failures(self):
        import okf_refresh as orf
        done = [{'title': '업무처리규정', 'old_no': '제2026-11호', 'new_no': '제2026-26호', 'new_enf': '2026-09-10',
                 'old_len': 11910, 'new_len': 12300, 'chunks': 17, 'cost': 0.21,
                 'diff': {'added': ['제9조의2'], 'removed': [], 'changed': ['제5조']}}]
        msg = orf.format_refresh_report(done, [('전파법', '분량 급변')], [('지방세법 시행령', '입력 초과 — 세션 처리')],
                                        now='09/24 11:45')
        self.assertIn('OKF 요약 자동 갱신 1건', msg)
        self.assertIn('$0.21', msg)
        self.assertIn('신설 1·삭제 0·개정 1', msg)
        self.assertIn('자동 갱신 실패 1건', msg)
        self.assertIn('보류 1건', msg)
        self.assertIn('superseded로 보존', msg)


class TestIssueSuggestReg(unittest.TestCase):
    """#231 이슈맵 규제 계열(법안·DIFF) 제안 — 법령 이름표 대신 번호 동일성·요약 내용·경계 판정·주제형 제목.
    네트워크 0: 임베딩·판정·제목은 가짜로 바꾼다."""

    def setUp(self):
        import issue_suggest as isg
        self.isg = isg
        isg._proposed_this_run = 0

    def test_law_only_title(self):
        f = self.isg._is_law_only_title
        # 실제 기각·제안 제목(#27·#28·#158·#187)과 흔한 변형
        for t in ('정보통신망 이용촉진 및 정보보호 등에 관한 법률 일부개정법률안', '방송통신발전 기본법 일부개정법률안',
                  '전기통신사업법 일부개정법률안', '항공안전법 개정', '개인정보 보호법 시행령 개정',
                  '전파법 시행령 개정안', '정보통신망 이용촉진 및 정보보호 등에 관한 법률 개정', ''):
            self.assertTrue(f(t), t)
        self.assertTrue(f('정보통신망법', '정보통신망법'))
        # 주제형·'법령 — 주제'형 활성 제목과 헷갈리기 쉬운 제목은 통과해야 한다
        for t in ('고위험 IoT 기기 정보보호인증 의무화', '통신비밀보호법 개정 — 수사·기소 분리 후속 정비',
                  '전파법 시행령 개정 — 무선국 검사 자율화', 'AIDC 특별법 시행령 제정 — 인정 기준·전력 특례',
                  '대리점·판매점 부정계약 관리·감독 — 전기통신사업법 개정·시행령', '정부, 대한민국 AI 윤리원칙 제정',
                  'LGU+, 유선망 자율운영 글로벌 평가기준 제정', 'AI 데이터센터 특별법 내년 3월 시행',
                  '단통법 폐지 후속 — 지원금 규율·유통환경 시책', '침해사고 증거 임의 삭제 금지 의무화'):
            self.assertFalse(f(t), t)

    def test_reg_keys(self):
        law = {'75': {'id': 75, 'origin': 'assembly', 'new_doc': '2221546', 'law_name': '정보통신망법', 'law_no': None},
               '41': {'id': 41, 'origin': 'gov', 'new_doc': 'x', 'law_name': '개인정보 보호법', 'law_no': '21445'},
               '42': {'id': 42, 'origin': 'gov', 'new_doc': 'y', 'law_name': '개인정보  보호법', 'law_no': '21445'},
               '61': {'id': 61, 'origin': 'gov', 'new_doc': 'https://…', 'law_name': '전기통신사업법 시행령', 'law_no': None}}
        k = self.isg._reg_keys
        self.assertEqual(k('bill', '2221546', law), {'bill:2221546'})
        self.assertEqual(k('diff', 75, law), {'diff:75', 'bill:2221546'})      # 국회 개정안 조문 대비 ↔ 그 법안
        self.assertTrue(k('diff', 41, law) & k('diff', 42, law))              # 같은 공포 법령(시행일만 다른 판)
        self.assertEqual(k('diff', 61, law), {'diff:61'})                      # 정부 입법예고안은 번호가 없다

    def test_identity_prefers_active_and_remembers_rejected(self):
        isg = self.isg
        law = {'75': {'origin': 'assembly', 'new_doc': '2221546'}}
        issues = [{'id': 27, 'state': 'rejected', 'proposal_reason': {'bill_no': '2220743'}},
                  {'id': 198, 'state': 'active', 'proposal_reason': {'diff_id': 75}},
                  {'id': 5, 'state': 'rejected', 'proposal_reason': {'bill_no': '2221546'}}]
        keys = isg._issue_reg_keys(issues, [], law)
        st, iss = isg._reg_identity(issues, keys, {'bill:2221546'})
        self.assertEqual((st, iss['id']), ('active', 198))                     # 기각 짝보다 active 우선
        st, iss = isg._reg_identity(issues, keys, {'bill:2220743'})
        self.assertEqual((st, iss['id']), ('rejected', 27))                    # 링크가 지워져도 제안 사유로 기억
        self.assertIsNone(isg._reg_identity(issues, keys, {'bill:2220816'}))  # 같은 법 다른 법안은 남남

    def test_relate_batch_failure_is_not_unrelated(self):
        isg = self.isg
        iss = {'id': 1, 'title': 't', 'definition': 'd'}
        with mock.patch.object(isg, 'ANTHROPIC_API_KEY', ''):
            self.assertIsNone(isg._haiku_relate_batch([(0, 'x', iss)], None, kind='reg'))
            self.assertIsNone(isg._haiku_relate_batch([(0, 'x', iss)], [[{'title': 'x'}]]))   # 뉴스도 보류(#296-보론3)
        self.assertEqual(isg._haiku_relate_batch([], [], kind='news'), set())                 # 판정할 것이 없으면 빈 집합

    def _run(self, judge_result):
        import io, contextlib
        isg = self.isg
        e = lambda *v: list(v)
        issues = [
            {'id': 1, 'state': 'active', 'title': '이슈A', 'definition': '', 'embedding': e(1, 0, 0, 0)},
            {'id': 2, 'state': 'active', 'title': '이슈B', 'definition': '해당 없음: 다른 것', 'embedding': e(0, 1, 0, 0)},
            {'id': 3, 'state': 'rejected', 'title': '기각R', 'definition': '', 'embedding': e(0, 0, 1, 0),
             'proposal_reason': {'bill_no': 'B1'}},
        ]
        vec = {'s1': e(0.1, 0.1, 0.1, 1), 's2': e(1, 0.05, 0, 0), 's3': e(0, 0.6, 0.5, 0),
               's4': e(0.1, 0.1, 0.1, 1), 's5': e(0, 0, 1, 0.1)}

        def fake_embed(texts, input_type='query'):
            return [vec.get(t, e(0, 0, 0, 1)) for t in texts]

        def item(n):
            return {'label': f'bill B{n}', 'name': f'법{n} 일부개정법률안', 'summary': f's{n}',
                    'keys': {f'bill:B{n}'},
                    'link': {'item_type': 'bill', 'item_id': f'B{n}', 'item_date': None, 'title': f'법{n}'},
                    'reason': {'kind': 'assembly_notice', 'bill_no': f'B{n}', 'detail': f'국회 입법예고 · 법{n}'}}
        out = io.StringIO()
        with mock.patch.object(isg, '_embed', fake_embed), \
                mock.patch.object(isg, '_haiku_relate_batch', lambda pairs, groups, kind='news': judge_result(pairs)), \
                mock.patch.object(isg, '_reg_title', lambda name, summary: '주제형 제목 ' + summary), \
                contextlib.redirect_stdout(out):
            isg._reg_process(None, issues, [item(n) for n in (1, 2, 3, 4, 5)], {}, [], dry=True)
        return issues, out.getvalue()

    def test_reg_process_flow(self):
        issues, log = self._run(lambda pairs: {pairs[0][0]})
        self.assertIn('[건너뜀 — 같은 항목이 rejected 이슈에 있음] bill B1', log)   # ① 번호(기각 기억)
        self.assertIn('[기존 이슈 연결·내용] bill B2 → [1]', log)                   # ② 내용 ≥0.80
        self.assertIn('[기존 이슈 연결·관련판정] bill B3 → [2]', log)               # ③ 경계(배제 기준 이슈) → 판정
        self.assertIn('[건너뜀 — 내용 중복] bill B5', log)                          # ② 기각 내용 ≥0.72
        new = [i for i in issues if i['state'] == 'proposed']
        self.assertEqual([i['title'] for i in new], ['주제형 제목 s4'])              # ④ 주제형 제목으로 1건만
        self.assertEqual(new[0]['proposal_reason']['bill_no'], 'B4')

    def test_reg_process_judge_failure_holds(self):
        issues, log = self._run(lambda pairs: None)
        self.assertIn('[보류 — 관련 판정 실패] bill B3', log)
        self.assertEqual([i['title'] for i in issues if i['state'] == 'proposed'], ['주제형 제목 s4'])

    def test_reg_judge_no_then_merged_target(self):
        """Fable 재검토(2026-09-27, #231·#243): active 후보 판정에서 떨어진 항목이 합친 기각과 ≥0.72면 '내용 중복'으로
        빠지기 전에 합친 곳과 한 번 더 판정 — 종전엔 판정 대상 항목(sim ≥0.40)에는 합친 기각 대조가 없었다."""
        import io, contextlib
        isg = self.isg
        e = lambda *v: list(v)

        def run(verdicts):
            isg._proposed_this_run = 0
            issues = [{'id': 1, 'state': 'active', 'title': 'X', 'definition': '', 'embedding': e(1, 0, 0, 0)},
                      {'id': 2, 'state': 'active', 'title': 'Y 합친 곳', 'definition': '', 'embedding': e(0, 1, 0, 0)},
                      {'id': 3, 'state': 'rejected', 'title': 'R', 'definition': '', 'embedding': e(0, 0.3, 1, 0),
                       'proposal_reason': {'bill_no': 'B9', 'merged_into': 2}}]
            item = {'label': 'bill B1', 'name': '법1', 'summary': 's1', 'keys': {'bill:B1'},
                    'link': {'item_type': 'bill', 'item_id': 'B1', 'item_date': None, 'title': '법1'},
                    'reason': {'kind': 'assembly_notice', 'bill_no': 'B1', 'detail': ''}}
            calls, out = [], io.StringIO()

            def judge(pairs, groups, kind='news'):
                calls.append([(p[0], p[2]['id']) for p in pairs])
                v = verdicts[len(calls) - 1]
                return None if v is None else ({pairs[0][0]} if v else set())
            with mock.patch.object(isg, '_embed', lambda t, input_type='query': [e(0.5, 0.05, 0.85, 0)]), \
                    mock.patch.object(isg, '_haiku_relate_batch', judge), \
                    mock.patch.object(isg, '_reg_title', lambda n, s: '제목 ' + s), contextlib.redirect_stdout(out):
                isg._reg_process(None, issues, [item], {}, [], dry=True)
            return calls, out.getvalue(), [i for i in issues if i['state'] == 'proposed']
        # X(0.51) 판정 아니오 → 합친 기각 R(0.84) → 합친 곳 Y와 2차 판정 → 예면 Y에 연결
        calls, log, new = run([False, True])
        self.assertEqual(calls, [[(0, 1)], [(0, 2)]])
        self.assertIn('[기각 병합처→판정] bill B1 ≈ 기각 [3] → 합친 곳 [2]', log)
        self.assertIn('[기존 이슈 연결·관련판정] bill B1 → [2]', log)
        self.assertEqual(new, [])
        # 2차도 아니오면 종전대로 내용 중복 skip / 2차 실패는 보류(제안 없음)
        calls, log, new = run([False, False])
        self.assertIn('[건너뜀 — 내용 중복] bill B1', log)
        self.assertEqual(new, [])
        calls, log, new = run([False, None])
        self.assertIn('[보류 — 관련 판정 실패] bill B1 (후보 [2])', log)
        self.assertEqual(new, [])
        # 합친 기각이 없으면 2차 판정 없이 종전 흐름(제안)
        isg._proposed_this_run = 0
        issues = [{'id': 1, 'state': 'active', 'title': 'X', 'definition': '', 'embedding': e(1, 0, 0, 0)}]
        item = {'label': 'bill B1', 'name': '법1', 'summary': 's1', 'keys': {'bill:B1'},
                'link': {'item_type': 'bill', 'item_id': 'B1', 'item_date': None, 'title': '법1'},
                'reason': {'kind': 'assembly_notice', 'bill_no': 'B1', 'detail': ''}}
        calls, out = [], io.StringIO()
        with mock.patch.object(isg, '_embed', lambda t, input_type='query': [e(0.5, 0.05, 0.85, 0)]), \
                mock.patch.object(isg, '_haiku_relate_batch', lambda p, g, kind='news': calls.append(1) or set()), \
                mock.patch.object(isg, '_reg_title', lambda n, s: '제목 ' + s), contextlib.redirect_stdout(out):
            isg._reg_process(None, issues, [item], {}, [], dry=True)
        self.assertEqual((len(calls), [i['title'] for i in issues if i['state'] == 'proposed']), (1, ['제목 s1']))

    def test_reg_merged_rejection_goes_to_target(self):
        """#243 — 기각하며 합친 제안(merged_into)과 같은 번호면 합친 곳에 연결, 내용이 같으면(≥0.72) 합친 곳과 판정."""
        import io, contextlib
        isg = self.isg
        e = lambda *v: list(v)
        issues = [{'id': 1, 'state': 'active', 'title': '합친 곳', 'definition': '', 'embedding': e(1, 0, 0, 0)},
                  {'id': 3, 'state': 'rejected', 'title': '기각R', 'definition': '', 'embedding': e(0, 0, 1, 0),
                   'proposal_reason': {'bill_no': 'B1', 'merged_into': 1}}]
        vec = {'s1': e(0, 0, 1, 0), 's5': e(0, 0, 1, 0.1)}
        judged = []

        def judge(pairs, groups, kind='news'):
            judged.extend((p[0], p[2]['id']) for p in pairs)
            return {pairs[0][0]}

        items = [{'label': f'bill B{n}', 'name': f'법{n}', 'summary': f's{n}', 'keys': {f'bill:B{n}'},
                  'link': {'item_type': 'bill', 'item_id': f'B{n}', 'item_date': None, 'title': f'법{n}'},
                  'reason': {'kind': 'assembly_notice', 'bill_no': f'B{n}', 'detail': ''}} for n in (1, 5)]
        out = io.StringIO()
        with mock.patch.object(isg, '_embed', lambda texts, input_type='query': [vec[t] for t in texts]), \
                mock.patch.object(isg, '_haiku_relate_batch', judge), contextlib.redirect_stdout(out):
            isg._reg_process(None, issues, items, {}, [], dry=True)
        log = out.getvalue()
        self.assertIn('[기존 이슈 연결·같은 항목(합친 곳)] bill B1 → [1]', log)
        self.assertIn('[기각 병합처→판정] bill B5 ≈ 기각 [3] → 합친 곳 [1]', log)
        self.assertIn('[기존 이슈 연결·관련판정] bill B5 → [1]', log)
        self.assertEqual(judged, [(0, 1)])
        self.assertFalse([i for i in issues if i['state'] == 'proposed'])


class TestIssueSuggestOverlapMerged(unittest.TestCase):
    """#243 이슈맵 반복 제안 재발 방지 — A 과반 미달 겹침 판정, B 합친 기각(merged_into)의 후속을 합친 곳과 판정.
    네트워크 0: DB·클러스터·임베딩·판정·프로필을 가짜로 바꾼다."""

    class _Q:
        def __init__(self, data):
            self._data = data

        def __getattr__(self, name):
            return lambda *a, **k: self

        def execute(self):
            return type('R', (), {'data': self._data})()

    class _SB:
        def __init__(self, tables):
            self._t = tables

        def table(self, name):
            return TestIssueSuggestOverlapMerged._Q(self._t.get(name, []))

    def setUp(self):
        import issue_suggest as isg
        self.isg = isg
        isg._proposed_this_run = 0

    def _run(self, issues, linked_ids, judge_result, rep_vec, gen_vec=None):
        """묶음 1개(기사 10건, 대표 제목 '낚시형 대표 제목') — linked_ids 기사는 active 이슈 171에 이미 연결."""
        import io, contextlib
        isg = self.isg
        news = [{'id': f'n{k}', 'title': ('낚시형 대표 제목' if k == 0 else f'감면 사각지대 후속 {k}'),
                 'published_at': f'2026-09-2{k % 5}T00:00:00+00:00', 'urgency': '보통'} for k in range(10)]
        links = [{'item_id': f'n{k}', 'issue_id': 171} for k in linked_ids]
        sb = self._SB({'news_feed': news, 'issue_links': links})
        calls = {'judge': [], 'profile': 0}

        def judge(pairs, groups, kind='news'):
            calls['judge'].append([(p[1], p[2]['id']) for p in pairs])
            return judge_result(pairs)

        def profile(rep, members):
            calls['profile'] += 1
            return {'title': '취약계층 통신비 감면 사각지대', 'definition': '감면 미신청', 'category': '규제·CR'}

        def embed(texts, input_type='query'):
            return [rep_vec if t == '낚시형 대표 제목' else (gen_vec or [0, 0, 0, 1]) for t in texts]
        out = io.StringIO()
        with mock.patch.object(isg, 'cluster_star', lambda rows: [(rows[0], rows[1:])]), \
                mock.patch.object(isg, '_embed', embed), mock.patch.object(isg, '_haiku_relate_batch', judge), \
                mock.patch.object(isg, '_haiku_profile', profile), contextlib.redirect_stdout(out):
            isg._suggest_from_news(sb, issues, dry=True)
        return out.getvalue(), calls, [i for i in issues if i['state'] == 'proposed']

    @staticmethod
    def _issues(merged=None):
        iss = [{'id': 171, 'state': 'active', 'title': '취약계층 통신요금 감면 — 사각지대 해소·비용 부담 개편',
                'definition': '', 'embedding': [1, 0, 0, 0], 'norm_key': 'a'}]
        if merged is not None:
            iss.append({'id': 199, 'state': 'rejected', 'title': '취약계층 210만명 통신비 감면 사각지대',
                        'definition': '', 'embedding': [0, 0, 1, 0], 'norm_key': 'b',
                        'proposal_reason': {'kind': 'news_cluster', 'merged_into': merged}})
        return iss

    def test_overlap_below_majority_judges_instead_of_proposing(self):
        # #199 재현: 과반 미달(3/10)·대표 벡터 무관(0) — 종전엔 제안으로 샜다
        log, calls, new = self._run(self._issues(), [1, 2, 3], lambda pairs: set(), [0, 0, 0, 1])
        self.assertIn('[겹침→판정]', log)
        self.assertEqual(calls['judge'], [[('낚시형 대표 제목', 171)]])
        self.assertIn('[관련 판정 — 소속 아님]', log)
        self.assertEqual((calls['profile'], new), (0, []))            # 판정에서 떨어져도 제안하지 않는다
        log, calls, new = self._run(self._issues(), [1, 2, 3], lambda pairs: {pairs[0][0]}, [0, 0, 0, 1])
        self.assertIn('[연결·관련판정] "낚시형 대표 제목" → [171] (10건)', log)
        self.assertEqual(new, [])

    def test_overlap_two_keeps_old_path_and_majority_still_links(self):
        log, calls, new = self._run(self._issues(), [1, 2], lambda pairs: set(), [0, 0, 0, 1])
        self.assertNotIn('[겹침→판정]', log)
        self.assertEqual(calls['profile'], 1)
        self.assertEqual(len(new), 1)                                  # 2건 겹침은 종전대로 제안 경로
        log, calls, new = self._run(self._issues(), [1, 2, 3, 4, 5], lambda pairs: set(), [0, 0, 0, 1])
        self.assertIn('[연결·과반겹침]', log)                           # 과반은 판정 없이 연결(종전)
        self.assertEqual(calls['judge'], [[]])

    def test_merged_rejection_cluster_goes_to_target(self):
        # 합친 기각 #199와 대표 벡터가 같으면(≥0.72) 건너뛰지 않고 합친 곳 #171과 판정
        log, calls, new = self._run(self._issues(merged=171), [], lambda pairs: {pairs[0][0]}, [0, 0, 1, 0])
        self.assertIn('[기각 병합처→판정] "낚시형 대표 제목" ≈ 기각 [199] → 합친 곳 [171]', log)
        self.assertIn('[연결·관련판정] "낚시형 대표 제목" → [171]', log)
        self.assertEqual((calls['profile'], new), (0, []))

    def test_merged_into_non_active_keeps_skip(self):
        iss = self._issues(merged=5) + [{'id': 5, 'state': 'rejected', 'title': 'x', 'definition': '',
                                        'embedding': None, 'proposal_reason': {}}]
        log, calls, new = self._run(iss, [], lambda pairs: set(), [0, 0, 1, 0])
        self.assertNotIn('병합처', log)
        self.assertEqual((calls['judge'], calls['profile'], new), ([[]], 0, []))   # 종전대로 기각 대조에서 빠짐

    def test_propose_recheck_links_merged_target(self):
        # 대표 벡터로는 못 잡고(0) 생성 제목 벡터가 합친 기각 #199와 ≥0.80 → 즉석 판정 후 합친 곳에 연결
        log, calls, new = self._run(self._issues(merged=171), [], lambda pairs: {p[0] for p in pairs}, [0, 0, 0, 1],
                                    gen_vec=[0, 0, 1, 0])
        self.assertIn('[기각 병합처 연결] "취약계층 통신비 감면 사각지대" ≈ 기각 [199]', log)
        self.assertEqual(calls['judge'][-1], [('취약계층 통신비 감면 사각지대', 171)])
        self.assertEqual(new, [])
        log, calls, new = self._run(self._issues(merged=171), [], lambda pairs: set(), [0, 0, 0, 1],
                                    gen_vec=[0, 0, 1, 0])
        self.assertIn('[기각 재제안 — 건너뜀]', log)
        self.assertIn('합친 곳 [171] 판정 소속 아님', log)
        self.assertEqual(new, [])

    def test_propose_prefers_merged_twin(self):
        """Fable 재검토(2026-09-27, #243): 생성 제목 ≥0.80 쌍둥이 기각이 둘일 때 가장 가까운 것이 보통 기각이어도
        합친 기각이 있으면 그것을 골라 합친 곳과 판정 — 종전엔 최고 유사 기각만 봐서 합친 이슈의 후속이 막혔다."""
        import io, contextlib
        isg = self.isg
        e = lambda *v: list(v)
        issues = [{'id': 2, 'state': 'active', 'title': '합친 곳', 'definition': '', 'embedding': e(0, 1, 0, 0)},
                  {'id': 3, 'state': 'rejected', 'title': '보통 기각', 'definition': '', 'embedding': e(0, 0, 1, 0),
                   'proposal_reason': {}},
                  {'id': 4, 'state': 'rejected', 'title': '합친 기각', 'definition': '', 'embedding': e(0, 0.4, 0.9, 0),
                   'proposal_reason': {'merged_into': 2}}]
        for verdict, expect in ((True, '[기각 병합처 연결] "제목" ≈ 기각 [4]'),
                                (False, '[기각 재제안 — 건너뜀] 제목  (≈ [4] 합친 기각')):
            isg._proposed_this_run = 0
            judged, out = [], io.StringIO()

            def judge(pairs, groups, kind='news'):
                judged.append([(p[0], p[2]['id']) for p in pairs])
                return {pairs[0][0]} if verdict else set()
            with mock.patch.object(isg, '_embed', lambda t, input_type='query': [e(0, 0.1, 1, 0)]), \
                    mock.patch.object(isg, '_haiku_relate_batch', judge), contextlib.redirect_stdout(out):
                r = isg._propose(None, issues, '제목', '정의', '기타', 'nk', {'kind': 'news_cluster'}, True,
                                 news_rows=[{'id': 'n1', 'title': 't'}])
            self.assertFalse(r)
            self.assertEqual(judged, [[(0, 2)]])
            self.assertIn(expect, out.getvalue())
        # 합친 기각이 없으면 종전대로 최고 유사 기각으로 건너뜀(판정 0회)
        isg._proposed_this_run = 0
        judged, out = [], io.StringIO()
        with mock.patch.object(isg, '_embed', lambda t, input_type='query': [e(0, 0.1, 1, 0)]), \
                mock.patch.object(isg, '_haiku_relate_batch', lambda p, g, kind='news': judged.append(1) or set()), \
                contextlib.redirect_stdout(out):
            r = isg._propose(None, issues[:2], '제목', '정의', '기타', 'nk', {'kind': 'news_cluster'}, True)
        self.assertEqual((r, judged), (False, []))
        self.assertIn('[기각 재제안 — 건너뜀] 제목  (≈ [3] 보통 기각', out.getvalue())

    def test_propose_recheck_exclusion_issue_needs_judge(self):
        # #243 곁가지(운영자 결정 ①): 생성 제목 ≥0.80 active 병합이 배제 기준 이슈면 뉴스도 즉석 판정을 거친다
        excl = self._issues()
        excl[0]['definition'] = '해당: 감면 사각지대. 해당 없음: 명절 트래픽'
        log, calls, new = self._run(excl, [], lambda pairs: set(), [0, 0, 0, 1], gen_vec=[1, 0, 0, 0])
        self.assertEqual(calls['judge'][-1], [('취약계층 통신비 감면 사각지대', 171)])
        self.assertIn('배제 기준 이슈라 연결·제안 모두 보류(판정 소속 아님)', log)
        self.assertEqual(new, [])
        excl = self._issues()
        excl[0]['definition'] = '해당 없음: 명절 트래픽'
        log, calls, new = self._run(excl, [], lambda pairs: {p[0] for p in pairs}, [0, 0, 0, 1], gen_vec=[1, 0, 0, 0])
        self.assertIn('— 제안 대신 연결', log)
        self.assertEqual(new, [])
        # 배제 기준이 없는 이슈는 종전대로 판정 없이 연결(판정 호출은 ③ 일괄 1회뿐, 빈 목록)
        log, calls, new = self._run(self._issues(), [], lambda pairs: set(), [0, 0, 0, 1], gen_vec=[1, 0, 0, 0])
        self.assertIn('— 제안 대신 연결', log)
        self.assertEqual(calls['judge'], [[]])
        # 즉석 판정 실패·잘림(None)도 보류 — 로그가 '소속 아님'과 갈린다(#296-보론3)
        excl = self._issues()
        excl[0]['definition'] = '해당 없음: 명절 트래픽'
        log, calls, new = self._run(excl, [], lambda pairs: None if pairs else set(), [0, 0, 0, 1], gen_vec=[1, 0, 0, 0])
        self.assertIn('배제 기준 이슈라 연결·제안 모두 보류(판정 실패(보류))', log)
        self.assertEqual(new, [])

    def test_truncated_judge_holds_pre_proposal_cluster(self):
        """#296-보론3 — 발제 기준을 넘은 묶음이 active와 ≥0.35면 제안 전에 관련 판정을 받는데, 그 판정이 잘리거나(max_tokens)
        실패하면 '소속 아님'이 아니라 보류: 이 실행에서 연결도 제안도 하지 않는다. 10-12 20시 실행은 잘림을 빈 집합으로 읽어
        #245에서 정리로 뺀 갈래로 제안 #284~#286을 만들었다. 진짜 판정 함수를 가짜 Anthropic으로 돌린다(요청은 그대로)."""
        import io, contextlib
        import anthropic
        isg = self.isg

        def run(reply):
            isg._proposed_this_run = 0
            issues = self._issues()
            news = [{'id': f'n{k}', 'title': ('낚시형 대표 제목' if k == 0 else f'감면 사각지대 후속 {k}'),
                     'published_at': f'2026-09-2{k % 5}T00:00:00+00:00', 'urgency': '보통'} for k in range(10)]
            sb = self._SB({'news_feed': news, 'issue_links': []})
            calls = {'api': 0, 'profile': 0}

            class _Client:
                def __init__(self, *a, **k):
                    self.messages = self

                def create(self, **kw):
                    calls['api'] += 1
                    if reply is None:
                        raise RuntimeError('API 실패')
                    text, stop = reply
                    return type('R', (), {'content': [type('B', (), {'text': text})()], 'stop_reason': stop})()

            def profile(rep, members):
                calls['profile'] += 1
                return {'title': '취약계층 통신비 감면 사각지대', 'definition': '감면 미신청', 'category': '규제·CR'}

            # 대표 벡터 ↔ #171 = 0.447(≥0.35, 0.60 미만) → 발제 기준 통과 묶음이 '제안 전 판정'으로
            embed = lambda texts, input_type='query': [[0.5, 0, 0, 1] if t == '낚시형 대표 제목' else [0, 0, 0, 1]
                                                        for t in texts]
            out = io.StringIO()
            with mock.patch.object(isg, 'ANTHROPIC_API_KEY', 'test'), mock.patch.object(anthropic, 'Anthropic', _Client), \
                    mock.patch.object(isg, 'cluster_star', lambda rows: [(rows[0], rows[1:])]), \
                    mock.patch.object(isg, '_embed', embed), mock.patch.object(isg, '_haiku_profile', profile), \
                    contextlib.redirect_stdout(out):
                isg._suggest_from_news(sb, issues, dry=True)
            return out.getvalue(), calls, [i for i in issues if i['state'] == 'proposed']

        for reply in (('1. 기사는 감면 사각지대 후속으로 보이나 이슈 정의의', 'max_tokens'),   # 잘림
                      ('{"belong": [1]', 'max_tokens'),                                     # JSON 도중 잘림
                      ('판정 결과를 정리하면', 'end_turn'),                                   # JSON 없음
                      None):                                                                # 호출 예외
            log, calls, new = run(reply)
            self.assertEqual(calls['api'], 1, reply)
            self.assertIn('[관련 판정 보류 — 연결·제안 안 함] "낚시형 대표 제목" ? [171]', log, reply)
            self.assertNotIn('[연결·관련판정]', log, reply)
            self.assertEqual((calls['profile'], new), (0, []), reply)          # 잘림이면 제안 0
        self.assertIn('[관련 판정 응답 잘림(보류)] 항목 1개', run(('이유를 쓰다', 'max_tokens'))[0])
        # 끝까지 쓴 판정은 종전대로 — 아니오면 제안, 예면 연결
        log, calls, new = run(('{"belong": []}', 'end_turn'))
        self.assertIn('[관련 판정 — 소속 아님]', log)
        self.assertEqual((calls['profile'], len(new)), (1, 1))
        log, calls, new = run(('이유…\n```json\n{"belong": [1]}\n```', 'end_turn'))
        self.assertIn('[연결·관련판정] "낚시형 대표 제목" → [171] (10건)', log)
        self.assertEqual((calls['profile'], new), (0, []))

    def test_excluded_members_not_rejudged(self):
        """#296 — 묶음의 남은 기사가 전부 사람이 그 이슈에서 뺀 것이면 판정에 다시 올리지 않는다(7일 창 내내 같은 묶음을
        매 실행 판정하던 공회전·재연결). 하나라도 결정 안 된 기사가 있으면 종전대로 판정, 해제 기록은 이슈별이다."""
        isg = self.isg
        excl = self._issues()
        excl[0]['definition'] = '해당 없음: 명절 트래픽'
        rest = [0, 6, 7, 8, 9]
        # 과반(5/10) 겹침 + 배제 기준 이슈 → 판정 경로인데, 나머지 5건이 모두 #171에서 해제됨
        with mock.patch.object(isg, '_excluded', {(171, 'news', f'n{k}') for k in rest}):
            log, calls, new = self._run(excl, [1, 2, 3, 4, 5], lambda pairs: set(), [0, 0, 0, 1])
        self.assertIn('[과반겹침 — 남은 기사 모두 해제 기록]', log)
        self.assertEqual((calls['judge'], calls['profile'], new), ([[]], 0, []))
        # 하나라도 남으면 판정
        with mock.patch.object(isg, '_excluded', {(171, 'news', f'n{k}') for k in rest[1:]}):
            log, calls, new = self._run(excl, [1, 2, 3, 4, 5], lambda pairs: set(), [0, 0, 0, 1])
        self.assertEqual(calls['judge'], [[('낚시형 대표 제목', 171)]])
        # 과반 미달 겹침(3/10) → 나머지 7건 모두 해제 → 판정도 제안도 없음
        with mock.patch.object(isg, '_excluded', {(171, 'news', f'n{k}') for k in (0, 4, 5, 6, 7, 8, 9)}):
            log, calls, new = self._run(self._issues(), [1, 2, 3], lambda pairs: set(), [0, 0, 0, 1])
        self.assertIn('[겹침 — 남은 기사 모두 해제 기록]', log)
        self.assertEqual((calls['judge'], calls['profile'], new), ([[]], 0, []))
        # 다른 이슈(#5)에서 뺀 기사는 #171 판정을 막지 않는다
        with mock.patch.object(isg, '_excluded', {(5, 'news', f'n{k}') for k in rest}):
            log, calls, new = self._run(excl, [1, 2, 3, 4, 5], lambda pairs: set(), [0, 0, 0, 1])
        self.assertEqual(calls['judge'], [[('낚시형 대표 제목', 171)]])


class TestIssueLinkWrites(unittest.TestCase):
    """#296 자동 연결 쓰기 — 이미 있는 행은 덮어쓰지 않고(insert-ignore: upsert가 세션 행의 added_by를 auto로 바꾼 R6),
    사람이 뺀 쌍(issue_link_excludes)은 넣지 않고, 새 행에만 경로 메모. 네트워크 0: 쓰기를 기록하는 가짜 DB."""

    class _SB:
        def __init__(self, existing=()):
            self.calls, self.existing = [], set(existing)

        def table(self, name):
            sb = self

            class Q:
                op, row, kw = None, None, {}

                def upsert(self, row, **kw):
                    self.op, self.row, self.kw = 'upsert', row, kw
                    return self

                def update(self, row):
                    self.op, self.row = 'update', row
                    return self

                def __getattr__(self, n):
                    return lambda *a, **k: self

                def execute(self):
                    sb.calls.append((name, self.op, self.row, self.kw))
                    if self.op == 'upsert':
                        key = (self.row['issue_id'], self.row['item_type'], self.row['item_id'])
                        return type('R', (), {'data': [] if key in sb.existing else [self.row]})()
                    return type('R', (), {'data': []})()
            return Q()

    def setUp(self):
        import issue_suggest as isg
        self.isg = isg

    @staticmethod
    def _public_strip():
        """app.js _issueNotePublic의 정규식 그대로 — 비로그인 화면에서 끝의 '(자동…)' 메모를 벗긴다."""
        src = open(os.path.join(_ROOT, 'app.js'), encoding='utf-8').read()
        m = re.search(r"function _issueNotePublic[\s\S]*?t\.replace\(/(.+?)/, ''\)", src)
        rx = re.compile(m.group(1))
        return lambda t: rx.sub('', t).strip()

    def test_link_news_insert_ignore_excludes_and_note(self):
        import io, contextlib
        isg = self.isg
        sb = self._SB(existing={(245, 'news', 'a')})
        rows = [{'id': x, 'title': 't' + x, 'published_at': '2026-10-12T00:00:00+00:00'} for x in 'abcd']
        with mock.patch.object(isg, '_excluded', {(245, 'news', 'c')}), contextlib.redirect_stdout(io.StringIO()):
            n = isg._link_news(sb, 245, rows, path='과반 겹침 6/10→판정 예', seen_ids=['a', 'b'], group_size=10)
        ups = [c for c in sb.calls if c[0] == 'issue_links']
        self.assertEqual([c[2]['item_id'] for c in ups], ['a', 'b', 'd'])       # 해제한 c는 보내지 않는다
        for c in ups:
            self.assertEqual((c[1], c[3].get('ignore_duplicates'), c[3].get('on_conflict')),
                             ('upsert', True, 'issue_id,item_type,item_id'))     # 이미 있는 a를 덮어쓰지 않는다
        self.assertEqual(n, 2)                                                   # 신규는 b·d뿐
        note_b, note_d = ups[1][2]['note'], ups[2][2]['note']
        self.assertTrue(note_b.startswith('(자동 연결: 과반 겹침 6/10→판정 예 · 묶음 10건 · 판정이 본 기사 · '), note_b)
        self.assertNotIn('판정이 본 기사', note_d)
        strip = self._public_strip()
        self.assertEqual((strip(note_b), strip(note_d)), ('', ''))              # 공개 화면엔 안 보인다
        self.assertEqual([c[0] for c in sb.calls if c[0] != 'issue_links'], ['news_feed', 'issues'])
        # 신규가 0이면 최근 활동 시각을 건드리지 않는다
        sb2 = self._SB(existing={(245, 'news', 'a')})
        with contextlib.redirect_stdout(io.StringIO()):
            self.assertEqual(isg._link_news(sb2, 245, rows[:1], path='x'), 0)
        self.assertNotIn('issues', [c[0] for c in sb2.calls])

    def test_link_reg_skips_excluded_and_ignores_duplicates(self):
        import io, contextlib
        isg = self.isg
        sb = self._SB()
        link = {'item_type': 'bill', 'item_id': '2221546', 'item_date': None, 'title': '법'}
        with mock.patch.object(isg, '_excluded', {(51, 'bill', '2221546')}), contextlib.redirect_stdout(io.StringIO()):
            self.assertEqual(isg._link_reg(sb, 51, link, path='같은 번호'), 0)
            self.assertEqual(sb.calls, [])
            self.assertEqual(isg._link_reg(sb, 52, link, path='같은 번호'), 1)
        self.assertTrue(sb.calls[0][3]['ignore_duplicates'])
        self.assertTrue(sb.calls[0][2]['note'].startswith('(자동 연결: 같은 번호 · '))

    def test_source_guards(self):
        src = open(os.path.join(_ROOT, 'issue_suggest.py'), encoding='utf-8').read()
        # issue_links 쓰기는 전부 insert-ignore — upsert 덮어쓰기로 되돌리면 세션 행이 다시 auto가 된다(R6)
        ms = list(re.finditer(r"table\('issue_links'\)\.upsert\(", src))
        self.assertTrue(ms)
        for m in ms:
            self.assertIn('ignore_duplicates=True', src[m.end():src.index('.execute()', m.end())])
        # 경로 이름에 괄호를 넣지 않는다 — 공개 화면 정규식('자동[^)]*')이 중간에서 끊겨 메모가 비로그인에게 보인다
        lits = re.findall(r"(?:path=|route\[ci\] = |_p = )f?'([^']*)'", src)
        self.assertGreaterEqual(len(lits), 10)
        for lit in lits:
            bare = re.sub(r'\{[^}]*\}', '', lit)
            self.assertFalse(set(bare) & set('()'), lit)
        self.assertIn('_excluded = _load_excludes(sb)', src)                     # 실행마다 해제 기록을 읽는다
        # 대시보드: 해제하면 기록, 다시 붙이면 기록을 푼다 · 과거 기사 보강도 해제 기록을 읽고 덮어쓰지 않는다
        app = open(os.path.join(_ROOT, 'app.js'), encoding='utf-8').read()
        unl = app[app.index('async function unlinkIssueItem'):app.index('async function linkNewsToIssue')]
        self.assertIn("from('issue_link_excludes').insert", unl)
        self.assertLess(unl.index('issue_link_excludes'), unl.index("from('issue_links').delete()"))  # 기록 먼저
        lnk = app[app.index('async function linkNewsToIssue'):][:3000]
        self.assertIn("from('issue_link_excludes').delete()", lnk)
        nas = open(os.path.join(_ROOT, 'supabase', 'functions', 'news-archive-search', 'index.ts'), encoding='utf-8').read()
        self.assertIn("from('issue_link_excludes')", nas)
        self.assertIn('ignoreDuplicates: true', nas)


class TestSidebarListBody(unittest.TestCase):
    """#232 본문 자리에 사이드바 목록(사내판 인계) — 목록 머리말로 '시작'하는 칸은 본문이 아니다.
    네트워크 0: _http_get을 가짜 페이지로 바꾼다."""

    def test_is_non_body(self):
        import crawler
        for t in ('많이 본 기사 [가스텍 2026] 정기선 회장', ' 많이본뉴스 1 제목', '실시간 인기뉴스 09.22. 16:17 기준 …',
                  '최신뉴스 “사람은 지휘하고 AI가 뛴다”',
                  # korea.kr 카드뉴스·'사실은 이렇습니다' — 글 본문이 없어 trafilatura가 공공누리 안내문을 집는다
                  '- 제37조(출처의 명시) - ① 이 관에 따라 저작물을 이용하는 자는',
                  '저작권법 제37조 및 - 제37조(출처의 명시) - ① 이 관에 따라'):
            self.assertTrue(crawler._is_non_body(t), t)
        # 본문 앞 메뉴에 '최신뉴스'가 섞인 템플릿(비즈니스포스트)·기사 뒤 탭 이름(이투데이)·저작권법을 다룬 기사는 아니다
        for t in ('삼성전자와 SK하이닉스 [출처=연합뉴스] ◆연휴 앞두고도', '글로벌 기후대응 Who Is? JOB+ 최신뉴스 검색 닫기 …',
                  '우회해 달라고 당부했다. 관련 뉴스 주요 뉴스 많이 본 뉴스', '저작권법 제37조는 출처 명시 의무를 정한다.',
                  '', None):
            self.assertFalse(crawler._is_non_body(t), t)

    def _fetch(self, url, html, source=''):
        import crawler

        class _Resp:
            text = html
            encoding = 'utf-8'

            def raise_for_status(self):
                pass
        with mock.patch.object(crawler, '_http_get', lambda u, timeout=8: _Resp()):
            return crawler.fetch_article_body(url, source)[0]

    def test_site_rules_pick_real_body(self):
        body = '본문 첫 문장이다. ' * 20
        ebn = ('<html><body><article class="box-skin">많이 본 기사 ' + '다른 기사 제목 ' * 20 + '</article>'
               '<article id="article-view-content-div">' + body + '</article></body></html>')
        self.assertTrue(self._fetch('https://www.ebn.co.kr/news/articleView.html?idxno=1', ebn, 'ebn')
                        .startswith('본문 첫 문장'))
        korea = ('<html><body><div class="article box">실시간 인기뉴스 09.22. 기준 ' + '제목 ' * 40 + '</div>'
                 '<div class="view_cont">' + body + '</div></body></html>')
        self.assertTrue(self._fetch('https://www.korea.kr/news/policyNewsView.do?newsId=1', korea, 'korea')
                        .startswith('본문 첫 문장'))

    def test_list_candidate_skipped_elsewhere(self):
        body = '본문 첫 문장이다. ' * 20
        html = ('<html><body><article>최신뉴스 ' + '다른 기사 제목 ' * 20 + '</article>'
                '<div class="article-body">' + body + '</div></body></html>')
        self.assertTrue(self._fetch('https://example.com/news/articleView.html?idxno=1', html, 'example')
                        .startswith('본문 첫 문장'))
        only_list = '<html><body><article>많이 본 기사 ' + '제목 ' * 60 + '</article></body></html>'
        self.assertEqual(self._fetch('https://example.com/a', only_list, 'example'), '')   # 비움 → 요약 폴백·재수집 대상

    def test_other_sites_unchanged(self):
        # 첫 <article>이 짧은 기자 칸인 기사관리 시스템 사이트는 종전처럼 div.article-body(부제+본문)를 잡는다 —
        # 공용 후보에 #article-view-content-div를 끼우면 부제가 빠진다(표본 30곳 중 8곳, 결과 불변 위반)
        html = ('<html><body><article class="item">홍길동 기자</article><div class="article-body">부제 줄입니다 '
                '<article id="article-view-content-div">' + '본문 문장이다. ' * 20 + '</article></div></body></html>')
        self.assertTrue(self._fetch('https://www.pressman.kr/news/articleView.html?idxno=1', html, 'pressman')
                        .startswith('부제 줄입니다'))


class TestEmbeddingBackfillPath(unittest.TestCase):
    """#299 — 벡터(embedding)가 빈 문서 조각이 며칠씩 의미 검색에서 빠지지 않게: 백필을 부르는 해외 수집 워크플로에
    Voyage 키, 매일 법령 체인 끝의 조건 없는 백필 단계, 24시간 넘게 빈 행을 알리는 워치독 ③-6. 네트워크 0."""

    def _read(self, *parts):
        with open(os.path.join(_ROOT, *parts), encoding='utf-8') as f:
            return f.read()

    def test_foreign_press_workflow_passes_voyage_key(self):
        # foreign_press.run()이 KB 승격분 뒤에 backfill_embeddings.py를 부른다 — 키가 없으면 「키 없음」만 찍고 끝난다
        self.assertIn('backfill_embeddings.py', self._read('foreign_press.py'))
        self.assertIn('VOYAGE_API_KEY: ', self._read('.github', 'workflows', 'foreign_press.yml'))

    def test_law_crawl_backfills_every_day(self):
        yml = self._read('.github', 'workflows', 'law_crawl.yml')
        i = yml.index('run: python backfill_embeddings.py')
        step = yml[yml.rindex('- name:', 0, i):i]
        self.assertIn('continue-on-error: true', step)    # Voyage가 멈춰도 체인 결론은 그대로
        self.assertIn('timeout-minutes:', step)           # 재시도가 90분 잡 한도를 잡아먹지 않게
        self.assertIn('VOYAGE_API_KEY', step)
        self.assertNotIn('if:', step)                     # 조건 없이 매일

    def test_watchdog_flags_old_null_embeddings(self):
        src = self._read('health_watchdog.py')
        a, b = src.index('# ── ③-6 임베딩 누락 감시'), src.index('# ── ④ 결과 → 텔레그램')
        block = src[a:b]
        self.assertIn('EMB_MISSING_H = 24', block)
        self.assertIn('embedding=is.null', block)
        self.assertIn('status=neq.superseded', block)     # 백필 대상과 같은 조건 — superseded는 일부러 비운다
        self.assertIn('problems.append', block)


class TestTelegramCommandCase(unittest.TestCase):
    """#302 — 구독자 봇 영문 명령어는 대소문자를 가리지 않는다(/ASK·/Law·/ASSEM). 웹훅 진입에서 앞머리 명령 낱말만
    소문자로 맞추고 본문(3G·LTE·SKT)은 그대로 — 분기마다 /i를 따로 붙이는 꼴로 되돌리면 하나가 빠진다. 네트워크 0."""

    def test_command_token_lowercased_once(self):
        with open(os.path.join(_ROOT, 'supabase', 'functions', 'telegram-webhook', 'index.ts'), encoding='utf-8') as f:
            src = f.read()
        body = src[src.index('Deno.serve(async (req: Request)'):]
        # #308부터 소문자화 결과는 raw, 답장 명령을 붙인 뒤가 text — 소문자화는 여전히 진입부 한 곳뿐.
        self.assertIn("const raw = msg.text.trim().replace(/^", body)
        self.assertIn("[A-Za-z]+/, (cmd) => cmd.toLowerCase());", body)   # 명령 낱말만 — 본문 통째 소문자 금지
        self.assertNotIn('msg.text.trim().toLowerCase()', body)
        self.assertNotIn('text.toLowerCase()', body)


class TestTelegramCmdPrompt(unittest.TestCase):
    """#308 — 명령 메뉴에서 /ask·/law·/assem만 누르면(텔레그램은 즉시 전송, 입력창에 남길 방법 없음) 안내문을 force_reply로
    보내고 그 답장을 명령 인수로 받는다. 「사용법: …」 한 줄 답으로 되돌리거나 세 갈래 중 하나만 빠지면 잡는다. 네트워크 0."""

    def setUp(self):
        with open(os.path.join(_ROOT, 'supabase', 'functions', 'telegram-webhook', 'index.ts'), encoding='utf-8') as f:
            self.src = f.read()

    def test_empty_commands_send_force_reply_prompt(self):
        for cmd in ('assem', 'law', 'ask'):
            self.assertIn(f"await sendCmdPrompt(chatId, '{cmd}'); return;", self.src, cmd)
        fn = self.src[self.src.index('async function sendCmdPrompt'):self.src.index('function promptCommand')]
        self.assertIn('force_reply: true', fn)
        self.assertIn('input_field_placeholder', fn)
        self.assertIn("' — <b>'", fn)                      # 「 — 」 뒤 지시만 굵게(운영자 10-14)
        for cmd in ('assem', 'law', 'ask'):                 # 굵게 할 지시가 세 head 모두에 있어야 한다
            self.assertRegex(self.src, rf"{cmd}: \{{\n\s*head: '[^']* — [^']*답장으로 보내 주세요'")
        self.assertNotIn("'사용법: <code>/ask 질문 내용</code>'", self.src)   # 옛 한 줄 답으로 되돌리지 않음

    def test_reply_to_prompt_routes_as_command(self):
        body = self.src[self.src.index('Deno.serve(async (req: Request)'):]
        self.assertIn('reply_to_message', body)
        self.assertIn('promptCommand(reply.text)', body)
        self.assertIn("replyCmd && !raw.startsWith('/') ? `/${replyCmd} ${raw}` : raw", body)   # 이미 명령어면 그대로
        # head는 평문 비교 — HTML 태그가 들어가면 텔레그램이 돌려주는 답장 원문과 안 맞는다
        block = self.src[self.src.index('const CMD_PROMPTS'):self.src.index('type CmdKey')]
        for line in block.splitlines():
            if 'head:' in line:
                self.assertNotRegex(line, r'<[a-z]+>', line)
        for ph in re.findall(r"placeholder: '([^']*)'", block):
            self.assertLessEqual(len(ph), 64, ph)   # 텔레그램 상한


class TestLawSyncInheritsApproval(unittest.TestCase):
    """새 판·시행예정본·재적재본은 등재본의 검색 공개 여부를 물려받는다(#331, 2026-10-31) — 네트워크 없음"""

    class _Q:
        def __init__(self, rows):
            self.rows, self.calls = rows, []

        def table(self, name):
            self.calls.append(('table', name)); return self

        def select(self, *a):
            return self

        def eq(self, col, val):
            self.calls.append(('eq', col, val)); return self

        def limit(self, n):
            return self

        def execute(self):
            return mock.Mock(data=self.rows)

    def test_doc_approved(self):
        import law_sync as L
        hidden = self._Q([{'id': 1}])
        self.assertFalse(L._doc_approved(hidden, '인터넷 멀티미디어 방송사업법(법률)(제21677호)(20260519)'))
        self.assertIn(('eq', 'is_approved', False), hidden.calls)
        self.assertTrue(L._doc_approved(self._Q([]), '전파법(법률)(제21553호)(20261022)'))
        self.assertTrue(L._doc_approved(self._Q([{'id': 1}]), None))   # 신규 제정법(기준본 없음)은 공개

    def test_no_hardcoded_approval(self):
        src = open(os.path.join(_ROOT, 'law_sync.py'), encoding='utf-8').read()
        code = '\n'.join(l for l in src.splitlines() if not l.lstrip().startswith('#'))
        self.assertNotRegex(code, r"'is_approved':\s*True")   # 세 삽입 경로 모두 _doc_approved 값으로
        self.assertEqual(len(re.findall(r"'is_approved':\s*approved", code)), 3)
