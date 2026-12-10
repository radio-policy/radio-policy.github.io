# -*- coding: utf-8 -*-
"""
#248-보론5 — law_diff_gen 국회 입법예고(origin='assembly') 분석.

① SYSTEM 계정 예약 작업에서도 pdftotext를 찾는다(사용자 폴더 WinGet Poppler — press_ingest와 같은 규칙)
② 대비표 분석이 출력 상한에 잘리면 같은 입력으로 다시 부르지 않고, 제안이유 분석으로 되돌아간다
③ 호출 예외(일시 오류)는 되돌아가지 않는다 — 다음 날 대비표로 다시 시도

표준 라이브러리 unittest만, 네트워크·DB·AI 호출 없음.
"""

import os
import sys
import tempfile
import types
import unittest
from unittest import mock

_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if _ROOT not in sys.path:
    sys.path.insert(0, _ROOT)

os.environ.setdefault('SUPABASE_URL', 'http://localhost')
os.environ.setdefault('SUPABASE_SERVICE_KEY', 'test-service-key')

import law_diff_gen as L   # noqa: E402


def _resp(stop_reason, tool_input):
    block = types.SimpleNamespace(type='tool_use', input=tool_input)
    return types.SimpleNamespace(stop_reason=stop_reason, content=[block])


class _Client:
    """messages.create 를 흉내 — 넘겨받은 결과(응답 또는 예외)를 차례로 돌려준다."""

    def __init__(self, outcomes):
        self.outcomes = list(outcomes)
        self.calls = []
        self.messages = types.SimpleNamespace(create=self._create)

    def _create(self, **kw):
        self.calls.append(kw)
        out = self.outcomes.pop(0)
        if isinstance(out, Exception):
            raise out
        return out


class _Query:
    def __init__(self, sb, name):
        self.sb, self.name = sb, name

    def select(self, *a, **k):
        return self

    @property
    def not_(self):
        return self

    def is_(self, *a, **k):
        return self

    def upsert(self, row, **k):
        self.sb.upserts.append(row)
        return self

    def execute(self):
        return types.SimpleNamespace(data=self.sb.bills if self.name == 'assembly_bills' else [])


class _Sb:
    def __init__(self, bills):
        self.bills, self.upserts = bills, []

    def table(self, name):
        return _Query(self, name)


GOOD = {'summary': '요약', 'impact': '영향', 'urgency': 'low',
        'articles': [{'article_no': '24조', 'change': 'modified', 'before': '현행', 'after': '개정', 'impact': 'x'}]}
TABLE_PDF = '제안이유 …\n' + '신ㆍ구조문대비표\n현 행 | 개 정 안\n' + ('제24조(재할당) ① 과학기술정보통신부장관은 … ' * 6)
SUMMARY = '제안이유 및 주요내용 — ' + ('주파수 재할당 대가 산정 기준을 법률에 명시하려는 것임. ' * 4)


class TestFindPdftotext(unittest.TestCase):
    def test_winget_poppler_same_rule_as_press_ingest(self):
        import press_ingest as pi
        self.assertEqual(L._profile_local_appdata('C:\\Users\\someone\\Desktop\\repo\\law_diff_gen.py'),
                         'C:\\Users\\someone\\AppData\\Local')
        self.assertEqual(L._profile_local_appdata('/home/runner/work/repo/law_diff_gen.py'), '')
        with tempfile.TemporaryDirectory() as root:
            made = []
            for ver in ('poppler-24.08.0', 'poppler-25.07.0'):
                d = os.path.join(root, 'Microsoft', 'WinGet', 'Packages',
                                 'oschwartz10612.Poppler_Microsoft.Winget.Source_x', ver, 'Library', 'bin')
                os.makedirs(d)
                made.append(os.path.join(d, 'pdftotext.exe'))
                open(made[-1], 'wb').close()
            for roots in (['', root], [root], [os.path.join(root, '없는폴더')]):
                for exe in ('pdftotext.exe', 'pdftoppm.exe'):
                    self.assertEqual(L._winget_poppler(exe, roots=roots), pi._winget_poppler(exe, roots=roots))
            self.assertEqual(L._winget_poppler('pdftotext.exe', roots=['', root]), made[-1])

    def test_falls_back_when_not_on_path(self):
        """PATH·환경변수·고정 경로에 없을 때(SYSTEM 계정 예약 작업)만 사용자 폴더를 본다."""
        with mock.patch.object(L.shutil, 'which', return_value=None), \
                mock.patch.dict(os.environ, {'PDFTOTEXT': ''}), \
                mock.patch.object(L.os.path, 'exists', return_value=False), \
                mock.patch.object(L, '_winget_poppler', return_value='X:\\poppler\\pdftotext.exe') as wp:
            self.assertEqual(L._find_pdftotext(), 'X:\\poppler\\pdftotext.exe')
            wp.assert_called_once_with('pdftotext.exe')
        with mock.patch.object(L.shutil, 'which', return_value='/usr/bin/pdftotext'), \
                mock.patch.object(L, '_winget_poppler') as wp:
            self.assertEqual(L._find_pdftotext(), '/usr/bin/pdftotext')
            wp.assert_not_called()


class TestAnalyzeAssembly(unittest.TestCase):
    def test_cut_answer_is_not_saved_and_not_retried(self):
        """출력 상한에 잘린 답은 요약 칸이 다 있어도 버린다(조문 목록이 중간에서 끊김) — 같은 입력 재호출 없음."""
        cl = _Client([_resp('max_tokens', dict(GOOD)), _resp('tool_use', dict(GOOD))])
        why = {}
        self.assertIsNone(L.analyze_assembly(cl, '전파법 일부개정법률안', '20991231', '대비표', True, why=why))
        self.assertEqual(len(cl.calls), 1)
        self.assertEqual(why.get('reason'), 'cut')

    def test_reasons(self):
        cl = _Client([RuntimeError('timeout'), RuntimeError('timeout')])
        why = {}
        self.assertIsNone(L.analyze_assembly(cl, 'x', '20991231', 'b', True, why=why))
        self.assertEqual((len(cl.calls), why.get('reason')), (2, 'error'))
        cl = _Client([_resp('tool_use', {'summary': '요약'}), _resp('tool_use', {})])
        why = {}
        self.assertIsNone(L.analyze_assembly(cl, 'x', '20991231', 'b', True, why=why))
        self.assertEqual((len(cl.calls), why.get('reason')), (2, 'parse'))

    def test_normal_answer_and_request_unchanged(self):
        cl = _Client([_resp('tool_use', dict(GOOD))])
        out = L.analyze_assembly(cl, '전파법 일부개정법률안', '20991231', '대비표 본문', True)   # why 없이도 호출 가능
        self.assertEqual(out['articles'][0]['article_no'], '24조')
        kw = cl.calls[0]
        self.assertEqual((kw['model'], kw['max_tokens'], kw['thinking']), (L.MODEL, 16000, {'type': 'disabled'}))
        self.assertEqual(L.ASSEMBLY_MAX_TOKENS, 16000)   # 운영자 결정(12-10). 비스트리밍이라 SDK가 약 21,000 넘는 값을 막는다
        self.assertLessEqual(60 * 60 * L.ASSEMBLY_MAX_TOKENS / 128_000, 600)
        self.assertIn('[신·구조문대비표]\n대비표 본문', kw['messages'][0]['content'])


class TestProcessAssemblyFallback(unittest.TestCase):
    BILL = {'bill_id': 'PRC_X', 'bill_no': '2299999', 'bill_name': '전파법 일부개정법률안(홍길동의원 등 10인)',
            'notice_end_dt': '2099-12-31', 'proc_result': None}

    def _run(self, analyze, pdf_text=TABLE_PDF, summary=SUMMARY):
        sb = _Sb([dict(self.BILL)])
        args = types.SimpleNamespace(law=None, backfill=False, dry_run=False)
        results = {'skipped': 0, 'failed': 0, 'assembly': 0, 'excluded': [], 'dry': [], 'created': []}
        seen = {'analyze': [], 'summary': 0}

        def fake_analyze(client, bill_name, deadline, body, has_table, why=None):
            seen['analyze'].append((has_table, body))
            return analyze(has_table, why if why is not None else {})

        def fake_summary(bill_no):
            seen['summary'] += 1
            return summary

        with mock.patch.object(L, '_kb_law_keys', return_value=None), \
                mock.patch.object(L, '_existing_assembly_diff', return_value=None), \
                mock.patch.object(L, '_cleanup_assembly_diffs', return_value=0), \
                mock.patch.object(L, '_fetch_bill_pdf_text', return_value=pdf_text), \
                mock.patch.object(L, '_fetch_bill_summary', side_effect=fake_summary), \
                mock.patch.object(L, 'analyze_assembly', side_effect=fake_analyze), \
                mock.patch.object(L, '_PDFTOTEXT', 'pdftotext'), \
                mock.patch('builtins.print'):
            L.process_assembly(sb, object(), args, results)
        return sb, results, seen

    def test_table_mode_saves_articles(self):
        sb, results, seen = self._run(lambda has_table, why: dict(GOOD))
        self.assertEqual([h for h, _ in seen['analyze']], [True])
        self.assertTrue(seen['analyze'][0][1].startswith('신ㆍ구조문대비표'))   # 표제부터 끝까지만 보낸다
        self.assertEqual(seen['summary'], 0)
        self.assertEqual(len(sb.upserts), 1)
        row = sb.upserts[0]
        self.assertEqual((row['origin'], row['new_doc'], row['enf_date']), ('assembly', '2299999', '20991231'))
        self.assertEqual(row['stats'], {'modified': 1, 'added': 0, 'deleted': 0})
        self.assertEqual(results['assembly'], 1)

    def test_cut_falls_back_to_summary(self):
        def analyze(has_table, why):
            if has_table:
                why['reason'] = 'cut'
                return None
            return {'summary': '요약', 'impact': '영향', 'urgency': 'medium', 'articles': []}
        sb, results, seen = self._run(analyze)
        self.assertEqual([h for h, _ in seen['analyze']], [True, False])
        self.assertEqual(seen['analyze'][1][1], SUMMARY)
        self.assertEqual(len(sb.upserts), 1)
        self.assertEqual(sb.upserts[0]['articles'], [])          # PDF를 못 읽던 때와 같은 꼴
        self.assertEqual(sb.upserts[0]['stats'], {'modified': 0, 'added': 0, 'deleted': 0})
        self.assertEqual((results['failed'], results['assembly']), (0, 1))

    def test_transient_error_does_not_fall_back(self):
        """호출 예외는 되돌아가지 않는다 — 저장하면 다음 날부터 건너뛰어 대비표 분석 기회를 잃는다."""
        def analyze(has_table, why):
            why['reason'] = 'error'
            return None
        sb, results, seen = self._run(analyze)
        self.assertEqual([h for h, _ in seen['analyze']], [True])
        self.assertEqual((seen['summary'], len(sb.upserts), results['failed']), (0, 0, 1))

    def test_fallback_needs_a_summary(self):
        def analyze(has_table, why):
            why['reason'] = 'cut'
            return None
        sb, results, seen = self._run(analyze, summary='')
        self.assertEqual([h for h, _ in seen['analyze']], [True])
        self.assertEqual((len(sb.upserts), results['failed']), (0, 1))

    def test_summary_mode_failure_is_not_looped(self):
        """PDF가 없어 제안이유로 분석하다 실패하면 그대로 실패 — 제안이유를 또 부르지 않는다."""
        def analyze(has_table, why):
            why['reason'] = 'parse'
            return None
        sb, results, seen = self._run(analyze, pdf_text='')
        self.assertEqual([h for h, _ in seen['analyze']], [False])
        self.assertEqual((seen['summary'], len(sb.upserts), results['failed']), (1, 0, 1))


if __name__ == '__main__':
    unittest.main()
