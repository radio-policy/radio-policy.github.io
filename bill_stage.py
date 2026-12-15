# -*- coding: utf-8 -*-
"""
국회 법안 진행단계 파생 (2026-09-04, 배경역사 #122) — 순수 함수, DB·네트워크 없음.

열린국회정보 API(nzmimeepazxkubdpn) 행의 PROC_RESULT는 본회의 처리 결과만 담고, 계류 중이면
비어 있다. 종전 크롤러는 그 경우를 무조건 '접수'로 저장해 회부·상정·법사위·위원회 의결(본회의
대기)을 구분하지 못했다. API가 이미 주는 날짜·결과 필드로 단계를 판정한다.

- 실제 순서: 발의·접수 → 소관위 회부 → (국회 입법예고: 회부 직후 거의 모든 법안) → 소관위 상정
  → 소위 심사 → 위원회 의결 → 법사위 회부·심사 → 본회의 → 공포.
- API에 '소위' 필드는 없다. 상정일(CMT_PRESENT_DT)이 심사 착수의 대리 지표.
- 위원장안·정부안(#347)은 의안검색 API(TVBPMBILL11) 행을 수집기가 같은 모양으로 맞춰 넘긴다
  (PROC_RESULT_CD → PROC_RESULT). 위원장안의 위원회 처리결과 '대안가결'·'위원회안가결'만 별도 분기.
- 자문 근거는 확정 법령만이다(운영자 결정). 이 라벨은 '법안 동향'(목록·알림·자문 각주)의
  정확성을 위한 것이지, 어떤 단계도 법안을 지식베이스 근거로 올리지 않는다.
"""

# 위원회 처리결과 중 위원회 단계에서 법안이 완전히 끝나는 값. 가결·수정가결·원안가결은
# 법사위·본회의로 이어지므로 종결이 아니라 '위원회 의결'이다.
COMMITTEE_TERMINAL_CODES = {'대안반영폐기', '부결', '철회', '폐기'}
COMMITTEE_PASS_CODES = {'가결', '수정가결', '원안가결'}

# 위원회가 스스로 낸 법안(위원장 대안·위원회안, #347 2026-12-15)의 위원회 처리결과. 이 법안은 위원회 의결로
# 태어나 소관위 회부 없이 곧바로 법사위·본회의로 간다. 의원 발의 행에는 이 값이 없다(실DB 768행 0건) —
# 그래서 아래 분기는 의원안 단계를 바꾸지 않는다. 법사위를 통과해 본회의를 기다리는 상태(의안정보시스템
# 「본회의부의안건」)를 '본회의 부의'로 적는다 — 종전 규칙은 이를 '법사위 심사중'으로 적었다(법사위는 이미 끝남).
COMMITTEE_BILL_CODES = {'대안가결', '위원회안가결'}

# derive_stage()가 만들어내는 "계류 중(생존)" 라벨의 닫힌 집합. 이 밖의 값은 전부 API 원본
# 처리결과가 그대로 통과된 것이므로 종결로 본다(화이트리스트 — 미지의 결과코드는 안전 쪽으로).
ALIVE_LABELS = {'접수', '소관위 회부', '소관위 심사중', '위원회 의결', '법사위 회부', '법사위 심사중', '본회의 부의'}

# assembly_bills에 저장하는 단계 원본 컬럼 ← API 필드
STAGE_FIELDS = {
    'committee_dt':    'COMMITTEE_DT',
    'cmt_present_dt':  'CMT_PRESENT_DT',
    'cmt_proc_dt':     'CMT_PROC_DT',
    'cmt_proc_result': 'CMT_PROC_RESULT_CD',
    'law_submit_dt':   'LAW_SUBMIT_DT',
    'law_present_dt':  'LAW_PRESENT_DT',
    'law_proc_dt':     'LAW_PROC_DT',
}


def _s(v) -> str:
    return (v or '').strip() if isinstance(v, str) else ('' if v is None else str(v).strip())


def derive_stage(bill: dict) -> str:
    """API 원본 행(대문자 키) → assembly_bills.proc_result 저장값."""
    raw = _s(bill.get('PROC_RESULT'))
    if raw:
        return raw                                    # 본회의 처리 결과 = 항상 종결
    cmt = _s(bill.get('CMT_PROC_RESULT_CD'))
    if cmt in COMMITTEE_TERMINAL_CODES:
        return cmt
    if cmt in COMMITTEE_PASS_CODES:
        return '위원회 의결'
    if cmt in COMMITTEE_BILL_CODES:                   # 위원장 대안·위원회안(#347) — 의원안은 이 분기에 오지 않는다
        if _s(bill.get('LAW_PROC_DT')) and _s(bill.get('LAW_PROC_RESULT_CD')) in COMMITTEE_PASS_CODES:
            return '본회의 부의'
        if _s(bill.get('LAW_PRESENT_DT')):
            return '법사위 심사중'
        if _s(bill.get('LAW_SUBMIT_DT')):
            return '법사위 회부'
        return '위원회 의결'
    if _s(bill.get('LAW_PRESENT_DT')):
        return '법사위 심사중'
    if _s(bill.get('LAW_SUBMIT_DT')):
        return '법사위 회부'
    if _s(bill.get('CMT_PRESENT_DT')):
        return '소관위 심사중'
    if _s(bill.get('COMMITTEE_DT')):
        return '소관위 회부'
    return '접수'


def stage_columns(bill: dict) -> dict:
    """API 원본 행 → 단계 컬럼 dict(빈값은 None)."""
    return {col: (_s(bill.get(api)) or None) for col, api in STAGE_FIELDS.items()}


def is_terminal_label(proc_result: str) -> bool:
    """저장된 proc_result가 종결(가결·폐기·철회·부결…)인가 — ALIVE_LABELS 밖이면 종결."""
    return _s(proc_result) not in ALIVE_LABELS


# ── 단계 변경 알림 대상 (#193, 2026-09-24 운영자 결정) ──
# 종전엔 assembly_crawler에 라벨 집합을 손으로 적었는데, 운영자 집합에 실제 저장값인 '원안가결'·'수정가결'
# (본회의 PROC_RESULT 원문)이 없고 쓰이지 않는 '본회의 통과'만 있어 **본회의 가결이 운영자에게 안 갔다**.
# 집합 대신 술어로 정한다 — 처음 보는 결과코드도 기본 '알림'(화이트리스트가 아니라 제외 목록).
_NO_ALERT_LABELS = {'접수', '소관위 회부'}   # 회부는 입법예고 경로(#56)가 따로 알린다


def is_dropped_label(proc_result: str) -> bool:
    """폐기류(대안반영폐기·임기만료폐기 등 '폐기' 포함, 부결, 철회) — 2026-09-24부터 운영자·구독자 모두 알리지 않는다.
    대안반영폐기는 내용이 대안에 흡수된 것이라 '폐기'로 알리면 오해를 부르고, 대안의 알림이 따로 간다
    (#347 전까지는 대안 자체를 수집하지 않아 실제로는 안 갔다 — 지금은 위원장 대안 행의 신규·단계 변경이 알림 대상)."""
    v = _s(proc_result)
    return '폐기' in v or v in ('부결', '철회')


def notify_operator_stage(proc_result: str) -> bool:
    """운영자 봇에 알릴 단계 — 상정(소관위 심사중) 이후 전부(본회의 가결·공포 포함), 폐기류 제외."""
    v = _s(proc_result)
    return bool(v) and v not in _NO_ALERT_LABELS and not is_dropped_label(v)


def notify_subscriber_stage(proc_result: str) -> bool:
    """구독자에게 알릴 단계 — 위원회 의결 이후(법사위·본회의 가결·공포)만. 상정은 할 일이 없는 단계(#140)."""
    return notify_operator_stage(proc_result) and _s(proc_result) != '소관위 심사중'

