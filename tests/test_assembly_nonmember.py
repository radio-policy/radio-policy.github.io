# -*- coding: utf-8 -*-
"""
과방위 위원장안·정부안 수집(#347) — 네트워크·DB 접근 없이 순수 로직과 main() 흐름만 본다.

  · 의안검색 API(TVBPMBILL11) 행 → 의원 발의 API 행 모양 맞추기
  · 위원장 대안·위원회안의 단계 라벨(본회의 부의·법사위·위원회 의결)과 의원안 단계 불변
  · 신규 알림 줄의 제안 주체 표시(의원안 줄은 종전 바이트 그대로)
  · 첫 적재(표식 없음)는 위원장안·정부안을 알림 없이 적재하고, 의원안 알림은 종전대로 나간다
  · 개별 재조회는 제안자에 '의원'이 없는 행만 의안검색 API로 묻는다

실행: py -3.12 -m unittest discover -s tests
"""

import os
import sys
import unittest
from unittest import mock

_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if _ROOT not in sys.path:
    sys.path.insert(0, _ROOT)

# 실 자격증명 없이 import (클라이언트 생성만 되고 접속 없음) — test_smoke.py와 같은 방식
os.environ.setdefault('SUPABASE_URL', 'http://localhost')
os.environ.setdefault('SUPABASE_SERVICE_KEY', 'test-service-key')

CMT = '과학기술정보방송통신위원회'

# 의안검색 API 실제 행(2026-12-15 수신)에서 빈 값만 뺀 것
ROW_PENDING_ALT = {   # 위원장 대안 — 법사위 수정가결, 본회의 대기(의안정보시스템 「본회의부의안건」)
    'BILL_ID': 'PRC_2E5BA9215E394B1A92426FF17F0454', 'BILL_NO': '2223771', 'AGE': '22',
    'BILL_NAME': '전기통신사업법 일부개정법률안(대안)', 'PROPOSER': '과학기술정보방송통신위원장',
    'PROPOSER_KIND': '위원장', 'PROPOSE_DT': '2026-12-08', 'CURR_COMMITTEE_ID': '9700479', 'CURR_COMMITTEE': CMT,
    'LINK_URL': 'https://likms.assembly.go.kr/bill/billDetail.do?billId=PRC_2E5BA9215E394B1A92426FF17F0454',
    'LAW_PROC_RESULT_CD': '수정가결', 'LAW_PROC_DT': '2026-12-08', 'LAW_PRESENT_DT': '2026-12-08',
    'LAW_SUBMIT_DT': '2026-12-02', 'CMT_PROC_RESULT_CD': '대안가결', 'CMT_PROC_DT': '2026-12-02',
    'CMT_PRESENT_DT': '2026-12-02', 'PASS_GUBUN': '계류의안', 'PROC_RESULT_CD': None, 'PROC_DT': None,
}
ROW_PASSED_ALT = {    # 위원장 대안 — 본회의 원안가결
    'BILL_ID': 'PRC_B2I6H0A2M2V4C1A3C4U4G1J1M1C7X9', 'BILL_NO': '2217394', 'AGE': '22',
    'BILL_NAME': '방송법 일부개정법률안(대안)', 'PROPOSER': '과학기술정보방송통신위원장', 'PROPOSER_KIND': '위원장',
    'PROPOSE_DT': '2026-03-11', 'CURR_COMMITTEE': CMT,
    'LAW_PROC_RESULT_CD': '수정가결', 'LAW_PROC_DT': '2026-03-11', 'LAW_PRESENT_DT': '2026-03-11',
    'LAW_SUBMIT_DT': '2026-02-25', 'CMT_PROC_RESULT_CD': '대안가결', 'CMT_PROC_DT': '2026-02-25',
    'CMT_PRESENT_DT': '2026-02-25', 'PROC_DT': '2026-03-31', 'PROC_RESULT_CD': '원안가결', 'PASS_GUBUN': '처리의안',
}
ROW_GOV_REFERRED = {  # 정부안 — 소관위 회부만
    'BILL_ID': 'PRC_E08379923A894EA9A1D8F39F80625C', 'BILL_NO': '2223518', 'AGE': '22',
    'BILL_NAME': '연구실 안전환경 조성에 관한 법률 일부개정법률안', 'PROPOSER': '정부', 'PROPOSER_KIND': '정부',
    'PROPOSE_DT': '2026-12-03', 'CURR_COMMITTEE': CMT, 'COMMITTEE_DT': '2026-12-04', 'PASS_GUBUN': '계류의안',
}
ROW_GOV_PRESENTED = {  # 정부안 — 소관위 상정
    'BILL_ID': 'ARC_Q2L6C0M8G2A6X1M1L3K7C0E2Q3W8L2', 'BILL_NO': '2220796', 'AGE': '22',
    'BILL_NAME': '기업부설연구소등의 연구개발 지원에 관한 법률 일부개정법률안', 'PROPOSER': '정부',
    'PROPOSER_KIND': '정부', 'PROPOSE_DT': '2026-08-26', 'CURR_COMMITTEE': CMT, 'COMMITTEE_DT': '2026-08-27',
    'CMT_PRESENT_DT': '2026-11-13', 'PASS_GUBUN': '계류의안',
}
ROW_GOV_PASSED = {     # 정부안 — 위원회 수정가결 → 본회의 수정가결 (의원안과 같은 필드 꼴)
    'BILL_ID': 'ARC_W2J4Y0S6F2Y7K1L5B3A6L4Z8W8V9W6', 'BILL_NO': '2201050', 'AGE': '22',
    'BILL_NAME': '방송법 일부개정법률안', 'PROPOSER': '정부', 'PROPOSER_KIND': '정부', 'PROPOSE_DT': '2024-06-27',
    'CURR_COMMITTEE': CMT, 'COMMITTEE_DT': '2024-06-28', 'LAW_PROC_RESULT_CD': '원안가결',
    'LAW_PROC_DT': '2024-09-25', 'LAW_PRESENT_DT': '2024-09-25', 'LAW_SUBMIT_DT': '2024-09-09',
    'CMT_PROC_RESULT_CD': '수정가결', 'CMT_PROC_DT': '2024-09-09', 'CMT_PRESENT_DT': '2024-08-26',
    'PROC_DT': '2024-09-26', 'PROC_RESULT_CD': '수정가결', 'PASS_GUBUN': '처리의안',
}


def _member(i, name='전파법 일부개정법률안', **kw):
    b = {'BILL_ID': f'PRC_M{i}', 'BILL_NO': f'2290{i:03d}', 'BILL_NAME': name, 'PROPOSER': '홍길동의원 등 10인',
         'CURR_COMMITTEE': CMT, 'COMMITTEE': CMT, 'PROPOSE_DT': '2026-12-01', 'PROC_RESULT': ''}
    b.update(kw)
    return b


class TestNormalizeAndStage(unittest.TestCase):

    def test_normalize_shape(self):
        import assembly_crawler as ac
        src = dict(ROW_PASSED_ALT)
        b = ac.normalize_search_row(src)
        self.assertEqual(b['PROC_RESULT'], '원안가결')          # bill_stage가 읽는 키
        self.assertEqual(b['COMMITTEE'], CMT)
        self.assertEqual(b['CURR_COMMITTEE'], CMT)
        self.assertTrue(b[ac.NONMEMBER_MARK])
        self.assertNotIn(ac.NONMEMBER_MARK, src)                 # 입력 행은 건드리지 않음
        self.assertEqual(ac.normalize_search_row(ROW_PENDING_ALT)['PROC_RESULT'], '')   # None → ''

    def test_committee_bill_stages(self):
        import assembly_crawler as ac
        import bill_stage as bs
        st = lambda r: bs.derive_stage(ac.normalize_search_row(r))
        self.assertEqual(st(ROW_PENDING_ALT), '본회의 부의')     # 종전 규칙은 '법사위 심사중'(법사위는 이미 끝남)
        self.assertEqual(st(ROW_PASSED_ALT), '원안가결')
        self.assertEqual(st(ROW_GOV_REFERRED), '소관위 회부')
        self.assertEqual(st(ROW_GOV_PRESENTED), '소관위 심사중')
        self.assertEqual(st(ROW_GOV_PASSED), '수정가결')
        at_jud = dict(ROW_PENDING_ALT, LAW_PROC_DT=None, LAW_PROC_RESULT_CD=None)
        self.assertEqual(st(at_jud), '법사위 심사중')
        submitted = dict(at_jud, LAW_PRESENT_DT=None)
        self.assertEqual(st(submitted), '법사위 회부')
        fresh = dict(submitted, LAW_SUBMIT_DT=None)
        self.assertEqual(st(fresh), '위원회 의결')
        self.assertEqual(st(dict(fresh, CMT_PROC_RESULT_CD='위원회안가결')), '위원회 의결')
        self.assertEqual(st(dict(ROW_PENDING_ALT, CMT_PROC_RESULT_CD='위원회안가결')), '본회의 부의')

    def test_new_label_alive_and_alerted(self):
        import bill_stage as bs
        self.assertFalse(bs.is_terminal_label('본회의 부의'))   # 계류 — 개별 재조회 대상에 남는다
        self.assertTrue(bs.notify_operator_stage('본회의 부의'))
        self.assertTrue(bs.notify_subscriber_stage('본회의 부의'))

    def test_member_stages_unchanged(self):
        """의원안 행엔 '대안가결'·'위원회안가결'이 없다 — 위원회 가결 후 법사위를 지나도 종전처럼 '위원회 의결'."""
        import bill_stage as bs
        m = {'CMT_PROC_RESULT_CD': '수정가결', 'LAW_SUBMIT_DT': '2026-11-01', 'LAW_PRESENT_DT': '2026-11-02',
             'LAW_PROC_DT': '2026-11-03', 'LAW_PROC_RESULT_CD': '수정가결', 'PROC_RESULT': ''}
        self.assertEqual(bs.derive_stage(m), '위원회 의결')
        self.assertEqual(bs.derive_stage({'CMT_PROC_RESULT_CD': '대안반영폐기'}), '대안반영폐기')
        self.assertEqual(bs.derive_stage({'LAW_PRESENT_DT': '2026-11-02'}), '법사위 심사중')
        self.assertEqual(bs.derive_stage({'COMMITTEE_DT': '2026-11-02'}), '소관위 회부')
        self.assertEqual(bs.derive_stage({}), '접수')

    def test_nonmember_db_row(self):
        import assembly_crawler as ac
        self.assertTrue(ac.is_nonmember_db_row({'proposer': '정부'}))
        self.assertTrue(ac.is_nonmember_db_row({'proposer': '과학기술정보방송통신위원장'}))
        self.assertFalse(ac.is_nonmember_db_row({'proposer': '홍길동의원 등 10인'}))
        self.assertFalse(ac.is_nonmember_db_row({'proposer': ''}))
        self.assertFalse(ac.is_nonmember_db_row({'proposer': None}))


class TestNewBillLine(unittest.TestCase):

    def test_labels(self):
        import assembly_crawler as ac
        n = ac.normalize_search_row
        self.assertEqual(ac.nonmember_label(n(ROW_PENDING_ALT)), '위원장 대안')
        self.assertEqual(ac.nonmember_label(n(dict(ROW_PENDING_ALT, BILL_NAME='전파법 일부개정법률안'))), '위원장안')
        self.assertEqual(ac.nonmember_label(n(ROW_GOV_REFERRED)), '정부 제출')
        self.assertEqual(ac.nonmember_label(_member(1)), '')
        self.assertEqual(ac.nonmember_label(dict(ROW_PENDING_ALT)), '')       # 표식 없는 행은 의원안 취급

    def test_batch_lines(self):
        import assembly_crawler as ac
        with mock.patch.object(ac, 'fetch_bill_summary', return_value=''):
            m = ac.format_new_bills_batch([(_member(1), ['전파법']),
                                           (ac.normalize_search_row(ROW_PENDING_ALT), ['과방위소관']),
                                           (ac.normalize_search_row(ROW_GOV_REFERRED), ['과방위소관'])])
        lines = m.split('\n')
        self.assertEqual(lines[0], '📋 <b>[국회 신규 법안 3건]</b>')
        # 의원안 줄 — 종전 바이트 그대로
        self.assertEqual(lines[1], '• <a href="https://likms.assembly.go.kr/bill/billDetail.do?billId=PRC_M1">'
                                   '전파법 일부개정법률안</a> — 홍길동의원 등 10인 · 과학기술정보방송통신위원회 · 발의 2026-12-01')
        self.assertIn('</a> — <b>위원장 대안</b> · 과학기술정보방송통신위원회 · 제안 2026-12-08', lines[2])
        self.assertNotIn('과학기술정보방송통신위원장', lines[2])
        self.assertIn('</a> — <b>정부 제출</b> · 과학기술정보방송통신위원회 · 제안 2026-12-03', lines[3])


class _MainHarness:
    """main()의 네트워크·DB 경계를 전부 가짜로 바꾼다. 알림·적재·표식 저장 호출을 기록."""

    def __init__(self, ac, mode, member_rows, nonmember_rows, existing=None, nm_errors=()):
        self.ac = ac
        self.sent, self.op, self.sub, self.upserts, self.seeded, self.notice = [], [], [], [], [], []
        self.refresh_args = None
        self.keyword_calls = 0
        self.committee_calls = 0
        existing = existing or {}

        def fake_fetch_bills(kw, page_size=100):
            self.keyword_calls += 1
            return [r for r in member_rows if kw in r['BILL_NAME']]

        def fake_sweep(collected, existing_bills, dry_run=False):
            self.committee_calls += 1

        def fake_upsert(bill, kws, ex, silent_status=False):
            self.upserts.append((bill['BILL_NO'], silent_status))
            if ex is None:
                return 'new'
            return 'status_changed' if ex['proc_result'] != ac.bill_stage.derive_stage(bill) else 'unchanged'

        def fake_refresh(collected, existing_bills, member=True, nonmember=True):
            self.refresh_args = (member, nonmember)
            return 0

        self.patches = [
            mock.patch.object(ac, 'ASSEMBLY_API_KEY', 'test'),
            mock.patch.object(ac, 'load_existing_bills', return_value=existing),
            mock.patch.object(ac, 'load_nonmember_mode', return_value=mode),
            mock.patch.object(ac, 'fetch_bills', side_effect=fake_fetch_bills),
            mock.patch.object(ac, 'sweep_committee_bills', side_effect=fake_sweep),
            mock.patch.object(ac, 'fetch_nonmember_bills',
                              return_value=([ac.normalize_search_row(r) for r in nonmember_rows], list(nm_errors))),
            mock.patch.object(ac, 'refresh_untouched_bills', side_effect=fake_refresh),
            mock.patch.object(ac, 'upsert_bill', side_effect=fake_upsert),
            mock.patch.object(ac, 'send_telegram', side_effect=self.sent.append),
            mock.patch.object(ac, 'send_operator_only', side_effect=self.op.append),
            mock.patch.object(ac, 'queue_subscribers_only', side_effect=self.sub.append),
            mock.patch.object(ac, 'save_nonmember_seeded', side_effect=lambda note: self.seeded.append(note) or True),
            mock.patch.object(ac, 'run_notice_pass', side_effect=lambda dry_run=False: self.notice.append(dry_run)),
            mock.patch.object(ac, 'fetch_bill_summary', return_value=''),
            mock.patch.object(ac, 'judge_notices_haiku', side_effect=AssertionError('방송법 판정은 이 시험에 없다')),
            mock.patch.object(ac.time, 'sleep', return_value=None),
        ]

    def run(self, **kw):
        import contextlib
        import io
        for p in self.patches:
            p.start()
        try:
            with contextlib.redirect_stdout(io.StringIO()):
                self.ac.main(**kw)
        finally:
            for p in reversed(self.patches):
                p.stop()
        return self


class TestMainSeedAndAlerts(unittest.TestCase):
    MEMBERS = [_member(1, '전파법 일부개정법률안')]

    def setUp(self):
        import assembly_crawler as ac
        self.ac = ac
        # 방송법 행은 법령군 판정이 None(Haiku 대상)이라 이 시험에선 법령군 이름의 행만 쓴다
        self.nm = [ROW_PENDING_ALT, dict(ROW_GOV_REFERRED, BILL_NAME='전파법 일부개정법률안', BILL_ID='PRC_G1', BILL_NO='2299001')]

    def test_first_load_is_silent_for_nonmember_only(self):
        h = _MainHarness(self.ac, 'seed', self.MEMBERS, self.nm).run()
        self.assertEqual(len(h.sent), 1)                         # 의원안 신규 알림은 종전대로 한 통
        self.assertIn('전파법 일부개정법률안', h.sent[0])
        self.assertIn('[국회 신규 법안 1건]', h.sent[0])
        self.assertNotIn('(대안)', h.sent[0])
        self.assertNotIn('정부 제출', h.sent[0])
        self.assertEqual(h.op, [])
        self.assertEqual(h.sub, [])
        silent = dict(h.upserts)
        self.assertFalse(silent['2290001'])                       # 의원안 — 종전 그대로
        self.assertTrue(silent['2223771'])                        # 위원장 대안 — prev까지 새 값(브리핑 [처리 변경] 제외)
        self.assertTrue(silent['2299001'])
        self.assertEqual(len(h.seeded), 1)
        self.assertEqual(h.seeded[0]['new'], 2)
        self.assertEqual(h.refresh_args, (True, True))
        self.assertEqual(h.notice, [False])                       # 입법예고 패스는 그대로 돈다

    def test_first_load_status_change_is_silent(self):
        existing = {ROW_GOV_REFERRED['BILL_ID']: {'proc_result': '접수', 'matched_keywords': []}}
        gov = dict(ROW_GOV_REFERRED, BILL_NAME='전파법 일부개정법률안')   # 접수 → 소관위 회부
        h = _MainHarness(self.ac, 'seed', [], [gov], existing=existing).run()
        self.assertEqual((h.sent, h.op, h.sub), ([], [], []))
        self.assertEqual(h.upserts, [('2223518', True)])
        self.assertEqual(h.seeded[0]['changed'], 1)

    def test_seed_only_run(self):
        h = _MainHarness(self.ac, 'seed', self.MEMBERS, self.nm).run(seed_nonmember=True)
        self.assertEqual(h.keyword_calls, 0)                      # 의원안 키워드 검색 안 함
        self.assertEqual(h.committee_calls, 0)                    # 의원안 과방위 스윕 안 함
        self.assertEqual(h.refresh_args, (False, True))           # 의원안 개별 재조회 안 함
        self.assertEqual((h.sent, h.op, h.sub, h.notice), ([], [], [], []))   # 알림·입법예고 패스 없음
        self.assertEqual(sorted(no for no, _ in h.upserts), ['2223771', '2299001'])
        self.assertTrue(all(s for _, s in h.upserts))
        self.assertEqual(len(h.seeded), 1)
        self.assertEqual(h.seeded[0]['by'], 'seed-nonmember')

    def test_seed_only_refuses_after_seeded(self):
        h = _MainHarness(self.ac, 'normal', self.MEMBERS, self.nm).run(seed_nonmember=True)
        self.assertEqual((h.upserts, h.sent, h.seeded, h.keyword_calls), ([], [], [], 0))
        h = _MainHarness(self.ac, None, self.MEMBERS, self.nm).run(seed_nonmember=True)
        self.assertEqual((h.upserts, h.sent, h.seeded, h.keyword_calls), ([], [], [], 0))

    def test_dry_run_saves_nothing(self):
        h = _MainHarness(self.ac, 'seed', self.MEMBERS, self.nm).run(dry_run=True, seed_nonmember=True)
        self.assertEqual((h.upserts, h.sent, h.seeded), ([], [], []))

    def test_fetch_error_keeps_seed_mode(self):
        h = _MainHarness(self.ac, 'seed', [], self.nm, nm_errors=['의안검색 정부 p2']).run()
        self.assertEqual(h.seeded, [])                            # 끝까지 못 받았으면 표식 없음 → 다음 실행도 무알림
        self.assertEqual(h.sent, [])
        self.assertTrue(all(s for _, s in h.upserts))

    def test_normal_mode_alerts_with_label(self):
        h = _MainHarness(self.ac, 'normal', self.MEMBERS, self.nm).run()
        self.assertEqual(len(h.sent), 1)
        self.assertIn('[국회 신규 법안 3건]', h.sent[0])
        self.assertIn('<b>위원장 대안</b>', h.sent[0])
        self.assertIn('<b>정부 제출</b>', h.sent[0])
        self.assertEqual(h.seeded, [])
        self.assertFalse(any(s for _, s in h.upserts))

    def test_normal_mode_status_change_alerts(self):
        """대안의 본회의 가결은 운영자·구독자 상태 변경 묶음으로 간다(새 알림 정책 없음)."""
        existing = {ROW_PENDING_ALT['BILL_ID']: {'proc_result': '본회의 부의', 'matched_keywords': ['과방위소관']}}
        passed = dict(ROW_PENDING_ALT, PROC_RESULT_CD='수정가결', PROC_DT='2026-12-10', PASS_GUBUN='처리의안')
        h = _MainHarness(self.ac, 'normal', [], [passed], existing=existing).run()
        self.assertEqual(h.sent, [])
        self.assertEqual(len(h.op), 1)
        self.assertIn('본회의 부의 → 수정가결</b> (1건)', h.op[0])
        self.assertEqual(len(h.sub), 1)
        self.assertIn('본회의 부의 → 수정가결</b> (1건)', h.sub[0])

    def test_mode_lookup_failure_skips_nonmember(self):
        h = _MainHarness(self.ac, None, self.MEMBERS, self.nm).run()
        self.assertEqual([no for no, _ in h.upserts], ['2290001'])   # 위원장안·정부안 미수집
        self.assertEqual(h.refresh_args, (True, False))
        self.assertEqual(len(h.sent), 1)
        self.assertEqual(h.seeded, [])


class TestRefreshRouting(unittest.TestCase):

    def test_nonmember_rows_use_bill_search_api(self):
        import assembly_crawler as ac
        calls = []

        def fake_rows(params, label, page_size=100, api=ac.API_BASE, errors=None):
            calls.append((params['BILL_NO'], api))
            return [dict(ROW_GOV_PRESENTED)] if api == ac.BILL_SEARCH_API else [_member(1)]

        existing = {
            'G': {'bill_id': 'G', 'bill_no': '2220796', 'proposer': '정부', 'proc_result': '접수'},
            'M': {'bill_id': 'M', 'bill_no': '2290001', 'proposer': '홍길동의원 등 10인', 'proc_result': '소관위 회부'},
            'X': {'bill_id': 'X', 'bill_no': '2290002', 'proposer': '홍길동의원 등 10인', 'proc_result': '원안가결'},
        }
        with mock.patch.object(ac, '_fetch_bill_rows', side_effect=fake_rows), \
                mock.patch.object(ac.time, 'sleep', return_value=None):
            collected = {}
            ac.refresh_untouched_bills(collected, existing)
            self.assertEqual(sorted(calls), [('2220796', ac.BILL_SEARCH_API), ('2290001', ac.API_BASE)])
            got = collected.get(ROW_GOV_PRESENTED['BILL_ID'])
            self.assertIsNotNone(got)
            self.assertTrue(got[0][ac.NONMEMBER_MARK])               # 맞춘 행(PROC_RESULT 키 포함)
            self.assertEqual(ac.bill_stage.derive_stage(got[0]), '소관위 심사중')

            calls.clear()
            ac.refresh_untouched_bills({}, existing, member=False)
            self.assertEqual(calls, [('2220796', ac.BILL_SEARCH_API)])
            calls.clear()
            ac.refresh_untouched_bills({}, existing, nonmember=False)
            self.assertEqual(calls, [('2290001', ac.API_BASE)])


if __name__ == '__main__':
    unittest.main()
