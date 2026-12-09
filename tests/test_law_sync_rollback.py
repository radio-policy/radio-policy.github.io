# -*- coding: utf-8 -*-
"""law_sync 되돌림 방지·재진입 되올림·빈 승격 건너뜀 (#344, 2026-12-09) — 네트워크·DB 없음.

배경: 법제처가 잠깐 옛 판을 '현행'으로 돌려준 날(항행안전무선시설 11-04 · 적합성평가 고시 12-07) 재진입 분기가
하나뿐인 현행을 내려 그 법령의 현행 조각이 0이 됐고, 승격이 조각 없는 문서명을 올리며 실제 문서를 내린 일도
있었다(충전 기술기준 11-06). 아래 시험은 그 세 꼴을 그대로 재현한다.
"""
import os
import sys
import types
import unittest
from unittest import mock

_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if _ROOT not in sys.path:
    sys.path.insert(0, _ROOT)

import law_sync as L  # noqa: E402

FAM = '방송통신기자재등의 적합성평가에 관한 고시'
D_0724 = FAM + '(국립전파연구원고시)(제2026-4호)(20260724)'
D_1106 = FAM + '(과학기술정보통신부고시)(제2025-56호)(20261106)'
D_1119 = FAM + '(과학기술정보통신부고시)(제2026-70호)(20261119)'
TODAY = '20261207'


def _args(**kw):
    base = dict(dry_run=False, keep_old=True, allow_older=False)
    base.update(kw)
    return types.SimpleNamespace(**base)


def _ex(status, enf, count=3, statuses=None):
    return {'doc_category': '고시', 'status': status, 'law_mst': '1', 'enf': enf,
            'law_no': 'x', 'count': count, 'statuses': set(statuses or [status])}


class _Fixed(L.datetime):
    """오늘 = 2026-12-07 로 고정(되돌림 판정은 등재본 시행일 ≤ 오늘일 때만 건다)."""

    @classmethod
    def now(cls, tz=None):
        return cls(2026, 12, 7, 11, 35, tzinfo=tz)


class SyncOneCase(unittest.TestCase):
    """sync_one을 법제처·DB 없이 돌린다 — 받은 판(hit)과 기존 등재 상태만 바꿔 가며 본다."""

    def run_sync(self, *, watch_doc, reg_mst, hit, existing, n_chunks=3, args=None):
        mst, law_no, enf, org = hit
        calls = []
        self.fetches = fetches = []          # 조문 취득(법제처 본문 호출)이 불렸는지 — 보류는 그 전에 끝나야 한다

        def fake_fetch(_mst):
            fetches.append(_mst)
            return [{'x': 1}], {'행정규칙종류': '고시', '소관부처명': org}

        row = {'행정규칙일련번호': mst, '발령번호': law_no, '시행일자': enf,
               '행정규칙ID': '38724', '소관부처명': org, '행정규칙종류': '고시'}
        chunks = [{'content': 'c%d' % i, 'article_no': '제%d조' % (i + 1)} for i in range(n_chunks)]
        sb = mock.MagicMock()
        patches = [
            mock.patch.object(L, 'datetime', _Fixed),
            mock.patch.object(L, 'drf_law_search', return_value=[row]),
            mock.patch.object(L, 'pick_exact', return_value=row),
            mock.patch.object(L, 'fetch_admrul_articles', side_effect=fake_fetch),
            mock.patch.object(L, 'chunk_articles', return_value=chunks),
            mock.patch.object(L, 'fetch_existing', return_value=existing),
            mock.patch.object(L, '_update_doc_chunks',
                              side_effect=lambda _sb, d, p: calls.append(('update', d, p.get('status')))),
            mock.patch.object(L, '_delete_doc_chunks',
                              side_effect=lambda _sb, d: calls.append(('delete', d))),
            mock.patch.object(L, '_doc_approved', return_value=True),
            mock.patch.object(L.kb_store, 'insert_chunks',
                              side_effect=lambda _sb, payload: calls.append(('insert', payload[0]['doc_name'],
                                                                             payload[0]['status']))),
            mock.patch.object(L.kb_store, 'register_watch',
                              side_effect=lambda _sb, **kw: calls.append(('watch', kw['doc_name'], kw.get('replaces')))),
            mock.patch.object(L, 'SYNC_REPORT', []),
        ]
        for p in patches:
            p.start()
        self.addCleanup(lambda: [p.stop() for p in patches])
        watch_row = {'doc_name': watch_doc, 'law_name': FAM, 'api_target': 'admrul', 'registered_mst': reg_mst}
        out = L.sync_one(sb, watch_row, args or _args())
        return out, calls, list(L.SYNC_REPORT)


class TestIsRollback(unittest.TestCase):
    def test_truth_table(self):
        f = L._is_rollback
        # 12-07 실제 값: 등재 제2026-70호(11-19) ← 받은 판 제2025-56호(11-06), 일련번호도 더 옛것
        self.assertTrue(f('20261119', '2100000289048', '20261106', '2100000267100', TODAY))
        # 11-04 실제 값: 항행안전무선시설 등재 2026-569(10-14) ← 받은 판 2024-710(2024-12-03)
        self.assertTrue(f('20261014', '2100000286936', '20241203', '2100000250724', '20261104'))
        self.assertFalse(f('20261119', '2100000289048', '20261207', '2100000289256', TODAY))   # 정상 개정
        self.assertFalse(f('20261119', '2100000289048', '20261119', '2100000289999', TODAY))   # 같은 시행일 재발령
        # 시행일은 이르지만 일련번호가 더 나중 = 법제처의 시행일 정정일 수 있음 → 통과
        self.assertFalse(f('20261119', '2100000289048', '20261109', '2100000289300', TODAY))
        # 등재본이 아직 시행 전(미래 판이 현행 자리에 잘못 든 경우) → 옛 판으로 돌아가는 게 맞다
        self.assertFalse(f('20270101', '2100000289048', '20261106', '2100000267100', TODAY))
        # 등재 일련번호를 모름(PDF 등재본) → 정정으로 볼 근거 없음 → 되돌림
        self.assertTrue(f('20261119', None, '20261106', '2100000267100', TODAY))
        self.assertFalse(f('', '1', '20261106', '2', TODAY))
        self.assertFalse(f('20261119', '1', '', '2', TODAY))


class TestRollbackHeld(SyncOneCase):
    def test_older_hit_changes_nothing(self):
        """12-07 재현 — 옛 판(제2025-56호)이 현행으로 왔을 때 현행(제2026-70호)을 건드리지 않는다."""
        existing = {D_0724: _ex('superseded', '20260724'), D_1106: _ex('superseded', '20261106'),
                    D_1119: _ex('current', '20261119')}
        with self.assertRaises(L.SyncHeld) as cm:
            self.run_sync(watch_doc=D_1119, reg_mst='2100000289048',
                          hit=('2100000267100', '2025-56', '20261106', '과학기술정보통신부'), existing=existing)
        self.assertIn('옛 판', str(cm.exception))
        self.assertIn('--allow-older', str(cm.exception))

    def test_held_before_any_fetch_or_write(self):
        existing = {D_1119: _ex('current', '20261119')}
        with self.assertRaises(L.SyncHeld):
            self.run_sync(watch_doc=D_1119, reg_mst='2100000289048',
                          hit=('2100000267100', '2025-56', '20261106', '과학기술정보통신부'), existing=existing)
        self.assertEqual(self.fetches, [])     # 조문 본문을 받기도 전에 보류

    def test_allow_older_is_the_only_way_through(self):
        """사람이 확인하고 --allow-older를 주면 옛 판을 현행으로 되올리고 그 뒤에 현행을 내린다."""
        existing = {D_1106: _ex('superseded', '20261106'), D_1119: _ex('current', '20261119')}
        out, calls, rep = self.run_sync(
            watch_doc=D_1119, reg_mst='2100000289048',
            hit=('2100000267100', '2025-56', '20261106', '과학기술정보통신부'), existing=existing,
            args=_args(allow_older=True))
        self.assertTrue(out)
        self.assertEqual(calls[:2], [('update', D_1106, 'current'), ('update', D_1119, 'superseded')])


class TestReentry(SyncOneCase):
    def test_restores_superseded_newdoc_when_no_current(self):
        """복구 꼴(11-04·12-07 뒤 상태) — 법제처 현행과 같은 판이 구판으로 남아 있고 현행이 0이면 되올린다."""
        existing = {D_1106: _ex('superseded', '20261106'), D_1119: _ex('superseded', '20261119')}
        out, calls, rep = self.run_sync(
            watch_doc=D_1106, reg_mst='2100000267100',
            hit=('2100000289048', '2026-70', '20261119', '과학기술정보통신부'), existing=existing)
        self.assertTrue(out)
        self.assertEqual(calls, [('update', D_1119, 'current'), ('watch', D_1119, D_1106)])
        self.assertIn('되올림', rep[0]['note'])

    def test_promote_first_then_demote(self):
        """신본이 예정본(pending)으로 남아 있고 시행일이 왔으면 — 올리기 먼저, 내리기 나중(현행 0벌 구간 없음)."""
        d_new = FAM + '(국립전파연구원고시)(제2026-10호)(20261207)'
        existing = {D_1119: _ex('current', '20261119'), d_new: _ex('pending', '20261207')}
        out, calls, rep = self.run_sync(
            watch_doc=D_1119, reg_mst='2100000289048',
            hit=('2100000289256', '2026-10', '20261207', '국립전파연구원'), existing=existing)
        self.assertTrue(out)
        self.assertEqual(calls, [('update', d_new, 'current'), ('update', D_1119, 'superseded'),
                                 ('watch', d_new, D_1119)])

    def test_half_flipped_newdoc_counts_as_not_live(self):
        """신본이 반쯤만 현행(앞선 실행이 중간에 끊김)이면 현행으로 마저 올린다 — 첫 조각 상태만 믿지 않는다."""
        d_new = FAM + '(국립전파연구원고시)(제2026-10호)(20261207)'
        existing = {D_1119: _ex('current', '20261119'),
                    d_new: _ex('current', '20261207', statuses=['current', 'superseded'])}
        out, calls, rep = self.run_sync(
            watch_doc=D_1119, reg_mst='2100000289048',
            hit=('2100000289256', '2026-10', '20261207', '국립전파연구원'), existing=existing)
        self.assertEqual(calls[0], ('update', d_new, 'current'))

    def test_original_case_only_demotes(self):
        """종전 재진입(삽입 성공 → 강등 실패) — 신본이 현행이면 남은 구본만 내린다(되올림 없음)."""
        d_new = FAM + '(국립전파연구원고시)(제2026-10호)(20261207)'
        existing = {D_1119: _ex('current', '20261119'), d_new: _ex('current', '20261207')}
        out, calls, rep = self.run_sync(
            watch_doc=D_1119, reg_mst='2100000289048',
            hit=('2100000289256', '2026-10', '20261207', '국립전파연구원'), existing=existing)
        self.assertEqual(calls, [('update', D_1119, 'superseded'), ('watch', d_new, D_1119)])
        self.assertEqual(rep[0]['note'], '재진입 정리(current 구본 1건 강등)')

    def test_already_current_is_skipped(self):
        d_new = FAM + '(국립전파연구원고시)(제2026-10호)(20261207)'
        existing = {D_1119: _ex('superseded', '20261119'), d_new: _ex('current', '20261207')}
        out, calls, rep = self.run_sync(
            watch_doc=D_1119, reg_mst='2100000289048',
            hit=('2100000289256', '2026-10', '20261207', '국립전파연구원'), existing=existing)
        self.assertFalse(out)
        self.assertEqual(calls, [])

    def test_future_newdoc_is_held(self):
        """받은 판이 시행 전인데 예정본으로 이미 있으면 — 올리지도 내리지도 않는다."""
        d_future = FAM + '(국립전파연구원고시)(제2027-1호)(20270301)'
        existing = {D_1119: _ex('current', '20261119'), d_future: _ex('pending', '20270301')}
        with self.assertRaises(L.SyncHeld):
            self.run_sync(watch_doc=D_1119, reg_mst='2100000289048',
                          hit=('2100000299999', '2027-1', '20270301', '국립전파연구원'), existing=existing)

    def test_dry_run_writes_nothing(self):
        existing = {D_1106: _ex('superseded', '20261106'), D_1119: _ex('superseded', '20261119')}
        out, calls, rep = self.run_sync(
            watch_doc=D_1106, reg_mst='2100000267100',
            hit=('2100000289048', '2026-70', '20261119', '과학기술정보통신부'), existing=existing,
            args=_args(dry_run=True))
        self.assertTrue(out)
        self.assertEqual(calls, [])


class TestNormalPathUnchanged(SyncOneCase):
    def test_new_version_inserted_as_current(self):
        d_new = FAM + '(국립전파연구원고시)(제2026-10호)(20261207)'
        existing = {D_1106: _ex('superseded', '20261106'), D_1119: _ex('current', '20261119')}
        out, calls, rep = self.run_sync(
            watch_doc=D_1119, reg_mst='2100000289048',
            hit=('2100000289256', '2026-10', '20261207', '국립전파연구원'), existing=existing)
        self.assertTrue(out)
        self.assertEqual(calls[0], ('insert', d_new, 'current'))
        self.assertIn(('update', D_1119, 'superseded'), calls)
        self.assertEqual(calls[-1], ('watch', d_new, D_1119))


class _Chain:
    """sb.table(...) 뒤 체인 — 표별로 정해 둔 결과를 돌려주고 update/delete를 기록한다."""

    def __init__(self, sb, name):
        self.sb, self.name, self.op, self.filters = sb, name, 'select', []

    def select(self, *a, **kw):
        return self

    def update(self, patch):
        self.op, self.patch = 'update', patch
        return self

    def delete(self):
        self.op = 'delete'
        return self

    def eq(self, col, val):
        self.filters.append((col, val))
        return self

    lte = eq

    def order(self, *a, **kw):
        return self

    def limit(self, n):
        return self

    def execute(self):
        if self.op != 'select':
            self.sb.writes.append((self.name, self.op, getattr(self, 'patch', None), tuple(self.filters)))
            return mock.Mock(data=[], count=0)
        if self.name == 'law_pending':
            return mock.Mock(data=self.sb.pending, count=len(self.sb.pending))
        doc = dict(self.filters).get('doc_name')
        return mock.Mock(data=[], count=self.sb.counts.get(doc, 0))


class _SB:
    def __init__(self, pending, counts):
        self.pending, self.counts, self.writes = pending, counts, []

    def table(self, name):
        return _Chain(self, name)


class TestPromoteSkipsEmptyDoc(unittest.TestCase):
    """11-06 재현 — law_pending.doc_name 끝에 '.pdf'가 붙어 실제 조각이 없는 행."""

    X = '모바일·스마트기기 등 방송통신기자재의 충전 및 데이터 전송 방식에 관한 기술기준(과학기술정보통신부고시)(제2025-56호)(20261106)'

    def _row(self, doc):
        return {'id': 6, 'law_name': self.X.split('(')[0], 'doc_name': doc, 'mst': '2100000266768',
                'law_no': '2025-56', 'enf_date': '20261106', 'law_type_token': '고시', 'api_target': 'admrul',
                'law_id': '94521', 'sync_state': 'loaded'}

    def _run(self, sb, dry_run=False):
        calls = []
        with mock.patch.object(L, '_update_doc_chunks',
                               side_effect=lambda _sb, d, p: calls.append(('update', d, p.get('status')))), \
             mock.patch.object(L, 'fetch_existing', return_value={self.X: _ex('current', '20261106', 11)}), \
             mock.patch.object(L.kb_store, 'register_watch',
                               side_effect=lambda _sb, **kw: calls.append(('watch', kw['doc_name']))), \
             mock.patch.object(L.sb_client, 'heartbeat'):
            done = L.promote_due(sb, dry_run)
        return done, calls

    def test_empty_doc_is_not_promoted(self):
        sb = _SB([self._row(self.X + '.pdf')], {self.X: 11})
        done, calls = self._run(sb)
        self.assertEqual(done, 0)
        self.assertEqual(calls, [])                       # 실제 문서(X)를 내리지 않고 감시 행도 안 건드린다
        self.assertEqual([(w[0], w[1], w[2]['sync_state']) for w in sb.writes],
                         [('law_pending', 'update', 'obsolete')])
        self.assertFalse(any(w[0] == 'law_watch' for w in sb.writes))

    def test_empty_doc_dry_run_writes_nothing(self):
        sb = _SB([self._row(self.X + '.pdf')], {self.X: 11})
        done, calls = self._run(sb, dry_run=True)
        self.assertEqual((done, calls, sb.writes), (0, [], []))

    def test_real_pending_doc_still_promoted(self):
        new = self.X                                                   # 조각이 있는 예정본
        old = self.X.replace('제2025-56호', '제2024-1호').replace('20261106', '20250101')
        sb = _SB([self._row(new)], {new: 11})
        calls = []
        with mock.patch.object(L, '_update_doc_chunks',
                               side_effect=lambda _sb, d, p: calls.append(('update', d, p.get('status')))), \
             mock.patch.object(L, 'fetch_existing',
                               return_value={new: _ex('pending', '20261106', 11), old: _ex('current', '20250101', 9)}), \
             mock.patch.object(L.kb_store, 'register_watch',
                               side_effect=lambda _sb, **kw: calls.append(('watch', kw['doc_name']))), \
             mock.patch.object(L.sb_client, 'heartbeat'):
            done = L.promote_due(sb, False)
        self.assertEqual(done, 1)
        self.assertEqual(calls, [('update', new, 'current'), ('update', old, 'superseded'), ('watch', new)])


class TestWatchdogOrphanCheck(unittest.TestCase):
    """워치독 ③-8 — 감시 행이 가리키는 문서에 현행 조각이 없으면 알린다(스크립트라 원문으로 확인)."""

    def test_block_present_and_guarded(self):
        src = open(os.path.join(_ROOT, 'health_watchdog.py'), encoding='utf-8').read()
        self.assertIn('③-8', src)
        self.assertIn('rpc/kb_doc_names', src)
        self.assertIn('watch_status=eq.watching', src)
        # 현행 목록이 비어 오면 감시 행 전부를 고아로 세지 않는다
        self.assertIn('if cur else []', src)


class TestMainHandlesHeld(unittest.TestCase):
    def test_reason_reaches_report_untruncated(self):
        src = open(os.path.join(_ROOT, 'law_sync.py'), encoding='utf-8').read()
        self.assertIn('except SyncHeld as e:', src)
        self.assertLess(src.index('except SyncHeld as e:'), src.index("print(f\"  ! 실패({r.get('law_name')})"))
        msg = L.format_sync_report([], [(FAM, '법제처가 등재본보다 옛 판을 현행으로 돌려줌 — 교체 보류')], drift=[])
        self.assertIn('옛 판을 현행으로', msg)


if __name__ == '__main__':
    unittest.main()
