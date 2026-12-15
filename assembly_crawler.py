#!/usr/bin/env python3
"""
국회 법안 모니터링 크롤러
열린국회정보 Open API로 전파·통신 관련 법안을 매일 추적.
신규 법안 발의 또는 처리 상태 변경 시 텔레그램 알림 발송.

GitHub Actions에서 매일 10:00 KST 실행 (assembly_crawl.yml)
API 키: https://open.assembly.go.kr/portal/openApi/selectManualList.do 에서 발급
"""

import os
import re
import sys
import json
import time
import argparse
import bill_stage   # 진행단계 파생(#122) — PROC_RESULT가 비면 회부·상정·법사위·위원회 의결을 구분
import requests
from datetime import datetime, timezone, timedelta

# Windows 스케줄러/cp949 콘솔에서 이모지·특수문자 print 크래시 방지 (배경역사 #19)
try:
    sys.stdout.reconfigure(encoding="utf-8")
    sys.stderr.reconfigure(encoding="utf-8")
except Exception:
    pass

try:
    from dotenv import load_dotenv
    load_dotenv()
except ImportError:
    pass

try:
    import anthropic
except ImportError:
    anthropic = None

from supabase import Client
from sb_client import make_client, heartbeat as sb_heartbeat
from retry_util import with_retry
import api_usage; api_usage.install()   # Anthropic usage 기록(#152) — 호출부 무변경, fail-open
import notify   # 텔레그램 전송 공용 유틸 (개선⑪) — 전송부만 위임

# ── 환경변수 ─────────────────────────────────────────────────
SUPABASE_URL        = os.environ['SUPABASE_URL']
SUPABASE_KEY        = os.environ['SUPABASE_SERVICE_KEY']
ASSEMBLY_API_KEY    = os.environ.get('ASSEMBLY_API_KEY', '')
TELEGRAM_BOT_TOKEN  = os.environ.get('TELEGRAM_BOT_TOKEN', '')
TELEGRAM_CHAT_ID    = os.environ.get('TELEGRAM_CHAT_ID', '')
ANTHROPIC_API_KEY   = os.environ.get('ANTHROPIC_API_KEY', '')

sb: Client = make_client(SUPABASE_URL, SUPABASE_KEY)
KST = timezone(timedelta(hours=9))

# ── 모니터링 설정 ─────────────────────────────────────────────
ASSEMBLY_AGE = 22  # 22대 국회 (2024~)

# 검색 키워드 — API가 법안명 기준 검색이므로 핵심 법령명 위주
KEYWORDS = [
    '전파법',
    '전기통신사업법',
    '방송통신발전',
    '정보통신망',
    '주파수',
    '전자파',
    '무선국',
    '방송통신설비',
    '적합성평가',
    '이동통신단말',
    '위성통신',
    '기간통신',
    '전파간섭',
    # 통신 인접 법안 보완 (2026-08-02, #64) — 법령명 위주 검색이라 법 이름에 없으면 누락되던 것.
    # 실측 22대 건수: 개인정보 85·인공지능 77·플랫폼 22·데이터 22·클라우드 1·메타버스 1.
    # '정보통신'(203건)·'디지털'(38건 중 헬스케어 등 무관 다수)·'이용자보호'(0건)는 제외 — 소음/무효.
    '개인정보',
    '인공지능',
    '플랫폼',
    '데이터',
    '클라우드',
    '메타버스',
]

# 상태 변경 시 알림을 보낼 단계 — 라벨 집합이 아니라 bill_stage 술어 한 벌(#193). 종전 집합엔 본회의 가결의 실제 저장값
# '원안가결'·'수정가결'이 없어 운영자에게 안 갔다. 폐기류(대안반영폐기·부결·철회)는 2026-09-24부터 양쪽 모두 제외.
NOTABLE_STATUS = bill_stage.notify_operator_stage

# 구독자에게 보내는 상태 변경 (2026-09-09, #140 운영자 결정): "통과 가능성이 높은 단계 진입"(위원회 통과 이후)과
# 폐기만. 상정(소관위 회부→심사중)은 구독자가 할 일이 없는 단계라 보내지 않는다 — 대시보드 스트립·'최근 7일 단계 이동'이 맡는다.
# 운영자 봇은 NOTABLE_STATUS(상정 포함) 전부. 둘 다 법안 1건당 1통이 아니라 **실행당 한 통**으로 묶는다(9/9 상정 57건 → 구독자 7명에게 수백 줄 다이제스트 사고).
SUBSCRIBER_STATUS = bill_stage.notify_subscriber_stage
ALERT_MAX_PER_GROUP = 10     # 묶음 메시지에서 그룹(전이 종류)당 나열하는 법안 수
ALERT_MAX_CHARS = 3300       # subscriber_queue 3500자 절단·텔레그램 분할 전에 스스로 접는다
DASHBOARD_BILLS_URL = 'https://radio-policy.github.io/#assembly'

API_BASE = 'https://open.assembly.go.kr/portal/openapi/nzmimeepazxkubdpn'
# 의안검색 API (#347, 2026-12-15) — 위 「국회의원 발의법률안」 API는 의원 발의안만 돌려준다(위원장 대안
# 2223771을 BILL_NO로 물으면 INFO-200). 위원장안·정부안은 이 API로만 받는다. 같은 키·같은 응답 꼴.
BILL_SEARCH_API = 'https://open.assembly.go.kr/portal/openapi/TVBPMBILL11'

# ── 입법예고 추적 설정 (2026-08-02 신설) ──────────────────────
# 진행중 입법예고 목록 API — AGE 파라미터 무시됨, pSize 최대 1000으로 전량 1콜
NOTICE_API   = 'https://open.assembly.go.kr/portal/openapi/nknalejkafmvgzmpt'
# 제안이유·주요내용 보조 API (BILL_NO로 조회)
SUMMARY_API  = 'https://open.assembly.go.kr/portal/openapi/BPMBILLSUMMARY'
HAIKU_MODEL  = 'claude-haiku-4-5-20251001'  # 입법예고 관련성 판정(+ 과방위 방송법 스윕) — 4.5 유지
# 5.5로 바꾸지 말 것(#317-보론, 2026-10-17 운영자 결정): 같은 함수·배치로 77건×2회 눈가림 대조에서 5.5는 놓침이 없었지만
# 정답 무관 14표 중 12표를 관련으로 올렸다(4.5는 1표) — 기준문의 무관 예시(디지털 헬스케어)까지. #171 규칙 3이 4.5 읽기에 보정돼 있다.
# 옮기려면 기준문·규칙 3 재보정 + local_docs/입법예고판정_대조_261017/의 세트로 재측정이 한 묶음.
# (미사용) 과거 의견등록 마감 D-3 재알림 임계값.
# 운영자 지시(2026-08-03)로 입법예고 알림은 최초 감지 1회만 — 재알림 경로 삭제. 이력용으로만 남김.
NOTICE_DEADLINE_DAYS = 3


# ═══════════════════════════════════════════════════════════
#  API 조회
# ═══════════════════════════════════════════════════════════

# ── 페이징 (2026-09-04 실측 교정) ──────────────────────────────
#  종전 fetch_bills()는 pIndex=1 한 페이지(pSize=100)만 받고 끝났다. 호출부도 page 인자를
#  넘긴 적이 없어, 22대에서 100건을 넘는 키워드(정보통신망·개인정보·인공지능·데이터)는
#  101건째부터 **조용히** 누락됐다(오류 없음 → heartbeat 정상 → 아무도 모름).
#  같은 API가 COMMITTEE=과학기술정보방송통신위원회 조건도 받는데(22대 802건), DB에는
#  그중 311건만 있었다(전체 466건). 키워드 검색은 법안명에 그 말이 있어야만 잡히므로
#  「정보통신공사업법」「위치정보법」「소프트웨어 진흥법」처럼 이름에 키워드가 없는
#  과방위 소관 법안은 구조적으로 못 본다. → ① 페이지를 끝까지 넘긴다(한 페이지가 pSize
#  미만이면 마지막) ② 과방위 소관 전수 스윕(fetch_committee_bills)을 키워드 루프 뒤에 더한다.
#  페이지당 재시도 3회·페이지 간 0.3s 대기는 종전 규칙 그대로.

def _fetch_bill_rows(extra_params: dict, label: str, page_size: int = 100,
                     api: str = API_BASE, errors: list | None = None) -> list[dict]:
    """nzmimeepazxkubdpn 공통 페이징 조회. 마지막 페이지(행수 < page_size)까지 전량 반환.
    페이지 하나가 3회 재시도 후에도 실패하면 그때까지 모은 행만 반환(부분 결과·로그).
    api=BILL_SEARCH_API면 의안검색 API(TVBPMBILL11)를 같은 방식으로 읽는다(#347). errors에 리스트를 주면
    실패한 조회의 label을 담는다(호출부가 「끝까지 받았나」를 알아야 할 때 — 위원장안·정부안 첫 적재 표식)."""
    if not ASSEMBLY_API_KEY:
        print('[경고] ASSEMBLY_API_KEY 없음 — 건너뜀')
        if errors is not None:
            errors.append(f'{label}: 키 없음')
        return []

    service = api.rstrip('/').rsplit('/', 1)[-1]   # 응답 최상위 키 = 서비스 이름
    rows_all: list[dict] = []
    page = 1
    while True:
        params = {
            'KEY': ASSEMBLY_API_KEY,
            'Type': 'json',
            'pIndex': page,
            'pSize': page_size,
            'AGE': ASSEMBLY_AGE,
        }
        params.update(extra_params)
        try:
            # 하루 1회 잡 — 일시 오류 1회가 하루치 누락으로 직결되지 않도록 3회 재시도 (배경역사 #23)
            resp = with_retry(lambda: requests.get(api, params=params, timeout=15),
                              label=f'{label} p{page}')
            data = resp.json()
            rows: list[dict] = []
            # 응답 구조: [{head: [...]}, {row: [...]}] — 결과 없음(INFO-200)이면 키 자체가 없다
            for item in data.get(service, []):
                if 'row' in item:
                    rows = item['row'] or []
                    break
        except Exception as e:
            print(f'  [API 오류] {label} p{page}: {e}' + (f' (앞 {len(rows_all)}건은 유지)' if rows_all else ''))
            if errors is not None:
                errors.append(f'{label} p{page}')
            return rows_all
        rows_all.extend(rows)
        if len(rows) < page_size:
            break
        page += 1
        time.sleep(0.3)  # API rate limit (페이지 간)
    return rows_all


def fetch_bills(keyword: str, page_size: int = 100) -> list[dict]:
    """열린국회정보 API로 법안명 검색 — 모든 페이지를 합쳐 반환 (종전: 1페이지만)"""
    return _fetch_bill_rows({'BILL_NAME': keyword}, keyword, page_size)


# ── 과방위 소관 전수 스윕 (2026-09-04 신설) ─────────────────────
COMMITTEE_NAME = '과학기술정보방송통신위원회'
COMMITTEE_SWEEP_KEYWORD = '과방위소관'   # 스윕으로 들어온 법안의 matched_keywords 표식
# 법안명에 이 문자열이 있으면 판정 없이 관련(통신·전파·정보통신·데이터·AI·플랫폼 계열 법령군).
# 과방위 소관이라도 원자력·우주·과기 출연연·KAIST·우정·KBS/EBS/MBC 거버넌스 등은 팀 업무 밖이라
# 이 목록에 없는 이름은 건너뛴다. 「방송법…」만은 통신·플랫폼 규제가 섞여 Haiku 판정으로 넘긴다.
COMMITTEE_FAMILIES = [
    '정보통신망 이용촉진', '방송통신위원회의 설치', '방송미디어통신위원회의 설치',
    '정보통신공사업법', '지능정보화 기본법', '위치정보의 보호', '소프트웨어 진흥법',
    '정보보호산업', '디지털포용', '인터넷 멀티미디어 방송', '정보통신 진흥 및 융합',
    '이동통신보안', '디지털 재난', '사이버재해보험', '딥페이크', '시청각미디어',
    '양자과학기술', '장애인 차별조항', '전기통신', '전파법', '방송통신발전', '단말',
    '주파수', '데이터', '클라우드', '인공지능', '개인정보', '플랫폼',
]


def fetch_committee_bills(committee: str = COMMITTEE_NAME) -> list[dict]:
    """소관위 기준 법안 전량 조회(페이징). 행의 COMMITTEE 키를 CURR_COMMITTEE로도 복사해
    upsert_bill·알림·판정 입력(_notice_judge_items)이 키워드 검색 행과 같은 모양으로 쓰게 한다."""
    rows = _fetch_bill_rows({'COMMITTEE': committee}, f'소관위={committee}')
    for b in rows:
        if not b.get('CURR_COMMITTEE') and b.get('COMMITTEE'):
            b['CURR_COMMITTEE'] = b['COMMITTEE']
    return rows


def is_committee_bill_relevant(bill: dict):
    """과방위 소관 법안의 관련성 1차 판정.
    True  = 법안명이 COMMITTEE_FAMILIES 중 하나를 포함 → 관련
    None  = 「방송법…」 → Haiku 판정 필요(호출부가 judge_notices_haiku로 넘김)
    False = 그 외(원자력·우주·출연연 등) → 건너뜀"""
    name = (bill.get('BILL_NAME') or '').strip()
    if not name:
        return False
    if any(f in name for f in COMMITTEE_FAMILIES):
        return True
    if name.startswith('방송법'):
        return None
    return False


def sweep_committee_bills(collected: dict, existing_bills: dict, dry_run: bool = False) -> None:
    """과방위 소관 전수 스윕 — 관련 법안을 collected(bill_id → (row, keywords))에 합친다.
    · 이미 collected에 있으면 키워드 '과방위소관'만 덧붙인다(merge).
    · 「방송법…」은 입법예고 패스와 같은 Haiku 배치 판정(judge_notices_haiku, app_config
      assembly_notice_criteria + 키워드 폴백)을 재사용한다. 이미 추적 중(existing_bills)이면
      판정 없이 관련, 기각 이력(app_config.assembly_committee_rejected)이 있으면 재판정하지 않는다
      — 매일 같은 방송법 수십 건을 다시 판정하는 낭비·판정 흔들림 방지(입법예고 기각 캐시와 같은 원리).
      입법예고 캐시(assembly_notice_rejected)는 진행중 목록 기준으로 매일 정리되므로 키를 분리한다."""
    bills = fetch_committee_bills()
    print(f'  과방위 소관 법안: {len(bills)}건')
    if not bills:
        return

    relevant = _pick_committee_relevant(bills, collected, existing_bills, dry_run, COMMITTEE_REJECT_KEY, '과방위')
    added, merged = _merge_committee_rows(relevant, collected)
    print(f'  과방위 스윕 결과: 관련 {len(relevant)}건 → 신규 편입 {added}건, 기존 병합 {merged}건')


def _merge_committee_rows(relevant: list[dict], collected: dict) -> tuple[int, int]:
    """관련 판정된 행을 collected에 합친다 — 이미 있으면 키워드 '과방위소관'만 덧붙임. (신규 편입, 기존 병합) 반환."""
    added = merged = 0
    for b in relevant:
        bill_id = b['BILL_ID']
        if bill_id in collected:
            if COMMITTEE_SWEEP_KEYWORD not in collected[bill_id][1]:
                collected[bill_id][1].append(COMMITTEE_SWEEP_KEYWORD)
            merged += 1
        else:
            collected[bill_id] = (b, [COMMITTEE_SWEEP_KEYWORD])
            added += 1
    return added, merged


def _pick_committee_relevant(bills: list[dict], collected: dict, existing_bills: dict, dry_run: bool,
                             reject_key: str, cache_label: str) -> list[dict]:
    """과방위 소관 행의 관련성 판정(법령군 이름 → 관련, 「방송법…」 → Haiku 배치 판정·기각 캐시, 그 외 건너뜀).
    의원안 스윕(reject_key=COMMITTEE_REJECT_KEY)과 위원장안·정부안 스윕(NONMEMBER_REJECT_KEY, #347)이 같이 쓴다.
    기각 캐시는 이번 목록(bills)에 있는 id만 남기므로 두 스윕은 키를 나눠야 서로의 기각 이력을 지우지 않는다."""
    relevant: list[dict] = []
    pending: list[dict] = []          # 방송법 계열 — Haiku 판정 대상
    auto_pending = 0
    for b in bills:
        bill_id = b.get('BILL_ID', '')
        if not bill_id:
            continue
        verdict = is_committee_bill_relevant(b)
        if verdict is True:
            relevant.append(b)
        elif verdict is None:
            if bill_id in collected or bill_id in existing_bills:
                relevant.append(b)        # 이미 관련으로 잡혀 있는 방송법 → 판정 생략
                auto_pending += 1
            else:
                pending.append(b)

    rejected = load_rejected_cache(reject_key) if pending else {}
    to_judge = [b for b in pending if b['BILL_ID'] not in rejected]
    print(f'  1차 관련(법령군): {len(relevant) - auto_pending}건 | 방송법 계열: {len(pending)}건'
          f' (기존 추적 {auto_pending}건, 기각 캐시 스킵 {len(pending) - len(to_judge)}건, 판정 {len(to_judge)}건)')
    if to_judge:
        nos = judge_notices_haiku(to_judge)
        if nos is None:
            print('  [경고] Haiku 판정 불가 — 키워드 폴백(fail-open)')
            nos = keyword_match_notices(to_judge)
        newly_rejected = 0
        today_tag = datetime.now(KST).strftime('%y%m%d')
        for b in to_judge:
            if (b.get('BILL_NO') or '').strip() in nos:
                relevant.append(b)
                print(f'    ✅ 방송법 관련 판정: [{b.get("BILL_NO", "")}] {(b.get("BILL_NAME") or "")[:50]}')
            else:
                rejected[b['BILL_ID']] = today_tag
                newly_rejected += 1
        if newly_rejected:
            # 22대 안에서는 법안이 목록에서 사라지지 않으므로 현재 목록에 있는 id만 남긴다
            active = {b.get('BILL_ID') for b in bills}
            rejected = {k: v for k, v in rejected.items() if k in active}
            if dry_run:
                print(f'  (dry-run) {cache_label} 기각 캐시 갱신 생략: +{newly_rejected}건')
            else:
                save_rejected_cache(rejected, reject_key)
    return relevant


# ── 과방위 위원장안·정부안 (#347, 2026-12-15) ─────────────────────
#  위 두 경로(키워드 검색·과방위 스윕)와 개별 재조회는 「국회의원 발의법률안」 API 하나만 읽어 위원장 대안·
#  위원회안과 정부 제출안을 구조적으로 못 받았다(의도된 제외가 아니라 API 한계). 대안으로 묶이면 원안은
#  '대안반영폐기'가 되고 폐기류는 #193부터 알리지 않으므로, 실제로 통과하는 대안은 아무 데서도 안 보였다.
#  의안검색 API(TVBPMBILL11)를 소관위=과방위 + 제안자 구분(위원장·정부)으로 끝 페이지까지 받아, 의원안 행과
#  같은 모양으로 맞춘 뒤 같은 관련성 거름(_pick_committee_relevant)을 태운다. 의원안 수집 경로는 그대로.
NONMEMBER_KINDS = ('위원장', '정부')
NONMEMBER_REJECT_KEY = 'assembly_nonmember_rejected'   # 방송법 계열 기각 캐시 — 의원안 스윕 키와 분리
NONMEMBER_SEED_KEY = 'assembly_nonmember_seeded'       # 첫 적재 끝 표식 — 없으면 위원장안·정부안은 알림 없이 적재
NONMEMBER_MARK = '_SRC_BILL_SEARCH'                    # 행 dict 표식(저장 안 됨) — 의안검색 API에서 온 행


def normalize_search_row(r: dict) -> dict:
    """의안검색 API(TVBPMBILL11) 행 → 의원 발의 API 행과 같은 모양.
    소관위 키 COMMITTEE·CURR_COMMITTEE 둘 다, 본회의 결과 PROC_RESULT_CD → PROC_RESULT(bill_stage가 읽는 키).
    단계 일자·처리결과 키(COMMITTEE_DT·CMT_*·LAW_*·PROC_DT·PROPOSE_DT)는 두 API가 같은 이름·같은 꼴('YYYY-MM-DD')이다
    — 의원안 표본 28건을 이 API로 다시 받아 derive_stage·단계 일자·제안자·발의일이 DB와 모두 같음을 확인(2026-12-15)."""
    b = dict(r)
    cmt = (b.get('CURR_COMMITTEE') or b.get('COMMITTEE') or '')
    b['CURR_COMMITTEE'] = cmt
    b['COMMITTEE'] = cmt
    b['PROC_RESULT'] = b.get('PROC_RESULT_CD') or ''
    b[NONMEMBER_MARK] = True
    return b


def is_nonmember_db_row(r: dict) -> bool:
    """DB 행이 의원 발의가 아닌가 — 제안자에 '의원'이 없다(위원장·정부). 의원안 제안자는 'OOO의원 등 N인' 꼴(실DB 766/768).
    제안자가 비면 의원안으로 본다(종전 경로 그대로)."""
    p = (r.get('proposer') or '').strip()
    return bool(p) and '의원' not in p


def nonmember_label(bill: dict) -> str:
    """신규 알림에 붙일 제안 주체 — 위원장 대안·위원장안·정부 제출. 의원안(표식 없음)은 ''."""
    if not bill.get(NONMEMBER_MARK):
        return ''
    kind = (bill.get('PROPOSER_KIND') or '').strip()
    if kind == '위원장':
        return '위원장 대안' if '(대안)' in (bill.get('BILL_NAME') or '') else '위원장안'
    if kind == '정부':
        return '정부 제출'
    return kind


def fetch_nonmember_bills(committee: str = COMMITTEE_NAME) -> tuple[list[dict], list[str]]:
    """과방위 소관 위원장안·정부안 전량(끝 페이지까지) — (맞춘 행, 실패 목록). 한 종류라도 0건·오류면 실패 목록에 남는다
    (22대 과방위는 위원장 63·정부 26건이 있으므로 0건은 API 이상으로 본다)."""
    errors: list[str] = []
    rows: list[dict] = []
    for kind in NONMEMBER_KINDS:
        got = _fetch_bill_rows({'CURR_COMMITTEE': committee, 'PROPOSER_KIND': kind},
                               f'의안검색 {kind}', api=BILL_SEARCH_API, errors=errors)
        if not got:
            errors.append(f'의안검색 {kind}: 0건')
        rows.extend(normalize_search_row(r) for r in got)
        time.sleep(0.3)
    return rows, errors


def sweep_nonmember_bills(collected: dict, existing_bills: dict, dry_run: bool = False) -> bool:
    """과방위 위원장안·정부안 스윕 — 관련 법안을 collected에 합친다. 반환 = 두 종류 모두 끝까지 받았나."""
    bills, errors = fetch_nonmember_bills()
    kinds = {}
    for b in bills:
        kinds[b.get('PROPOSER_KIND') or '?'] = kinds.get(b.get('PROPOSER_KIND') or '?', 0) + 1
    print(f'  과방위 위원장안·정부안(의안검색 API): {len(bills)}건 {kinds}' + (f' [조회 이상: {errors}]' if errors else ''))
    if not bills:
        return False
    relevant = _pick_committee_relevant(bills, collected, existing_bills, dry_run, NONMEMBER_REJECT_KEY, '위원장안·정부안')
    added, merged = _merge_committee_rows(relevant, collected)
    print(f'  위원장안·정부안 스윕 결과: 관련 {len(relevant)}건 → 신규 편입 {added}건, 기존 병합 {merged}건')
    return not errors


def load_nonmember_mode() -> str | None:
    """'seed'(첫 적재 표식 없음 — 위원장안·정부안은 알림 없이 적재) | 'normal' | None(표식 조회 실패 — 이번 실행은
    위원장안·정부안을 건드리지 않는다: 조회 실패를 '첫 적재'로 읽으면 그날 알림이 조용히 사라지고, '적재 끝'으로 읽으면
    첫 적재 35건 남짓이 신규 알림으로 쏟아진다)."""
    try:
        rows = sb.table('app_config').select('value').eq('key', NONMEMBER_SEED_KEY).limit(1).execute().data
    except Exception as e:
        print(f'  [위원장안·정부안 첫 적재 표식 조회 실패 — 이번 실행은 건너뜀] {e}')
        return None
    return 'normal' if rows and (rows[0].get('value') or '').strip() else 'seed'


def save_nonmember_seeded(note: dict) -> bool:
    try:
        with_retry(lambda: sb.table('app_config').upsert(
            {'key': NONMEMBER_SEED_KEY, 'value': json.dumps(note, ensure_ascii=False)},
            on_conflict='key').execute(), label='첫 적재 표식 저장')
        print(f'  위원장안·정부안 첫 적재 표식 저장: {note}')
        return True
    except Exception as e:
        print(f'  [첫 적재 표식 저장 실패 — 다음 실행도 알림 없이 적재] {e}')
        return False


def refresh_untouched_bills(collected: dict, existing_bills: dict,
                            member: bool = True, nonmember: bool = True) -> int:
    """이번 수집(키워드 검색·과방위 스윕)에 안 잡힌 **살아 있는** 기존 법안을 의안번호로 개별 조회해
    collected에 합친다(#139). 대상은 주로 입법예고 패스로만 들어온 타 위원회 법안(정무위·복지위 등,
    matched_keywords 빈 값) — 키워드도 과방위 소관도 아니라 매일 수집에서 빠지고, 그 결과 단계가
    '접수'에서 영영 안 움직였다(실측 29건, 회부일이 API엔 있는데 DB엔 없음). 종결된 법안은 더 바뀔 게
    없어 조회하지 않는다. 하루 수십 콜 수준.
    위원장안·정부안 행(제안자에 '의원' 없음, #347)은 의원 발의 API가 빈 응답만 주므로(그래서 입법예고로 들어온
    정부안 2건이 '접수'에 멈춰 있었다) 의안검색 API로 묻고 같은 모양으로 맞춘다. member/nonmember=False면 그쪽 행은
    건너뛴다(첫 적재 전용 실행은 의원안을 건드리지 않고, 첫 적재 표식 조회가 실패한 날은 위원장안·정부안을 건드리지 않는다)."""
    targets = [r for bid, r in existing_bills.items()
               if bid not in collected and (r.get('bill_no') or '').strip()
               and not bill_stage.is_terminal_label(r.get('proc_result'))
               and (nonmember if is_nonmember_db_row(r) else member)]
    if not targets:
        return 0
    got = 0
    for r in targets:
        try:
            if is_nonmember_db_row(r):
                rows = [normalize_search_row(x) for x in
                        _fetch_bill_rows({'BILL_NO': r['bill_no'].strip()}, f'개별(의안검색) {r["bill_no"]}',
                                         page_size=10, api=BILL_SEARCH_API)]
            else:
                rows = _fetch_bill_rows({'BILL_NO': r['bill_no'].strip()}, f'개별 {r["bill_no"]}', page_size=10)
        except Exception as e:
            print(f'  [개별 조회 실패] {r["bill_no"]}: {e}')
            continue
        row = next((b for b in rows if b.get('BILL_ID') == r['bill_id']), None) or (rows[0] if rows else None)
        if not row or not row.get('BILL_ID'):
            continue
        collected[row['BILL_ID']] = (row, list(r.get('matched_keywords') or []))
        got += 1
    print(f'  미수집 계류 법안 개별 갱신: 대상 {len(targets)}건 → 조회 성공 {got}건')
    return got


# ═══════════════════════════════════════════════════════════
#  DB 처리
# ═══════════════════════════════════════════════════════════

def load_existing_bills() -> dict[str, dict]:
    """DB의 기존 법안 목록 로드 (bill_id → row)"""
    # supabase-py 기본 1,000행 상한 — 665건(2026-09-04)이라 아직 한 페이지지만, 넘는 순간 기존 법안이
    # '신규'로 재알림되는 사고가 나므로 처음부터 페이징한다(#122).
    rows: list[dict] = []
    start = 0
    while True:
        page = sb.table('assembly_bills').select('*').order('id').range(start, start + 999).execute().data or []
        rows.extend(page)
        if len(page) < 1000:
            break
        start += 1000
    return {r['bill_id']: r for r in rows}


def bill_link(bill: dict) -> str:
    """의안 상세 URL. API(nzmimeepazxkubdpn)는 LINK_URL을 반환하지 않으므로
    DETAIL_LINK → bill_id 기반 의안정보시스템 URL 순으로 폴백."""
    link = bill.get('LINK_URL', '') or bill.get('DETAIL_LINK', '')
    if not link and bill.get('BILL_ID'):
        link = f'https://likms.assembly.go.kr/bill/billDetail.do?billId={bill["BILL_ID"]}'
    return link


def upsert_bill(bill: dict, matched_keywords: list[str], existing: dict | None,
                silent_status: bool = False) -> str:
    """법안 저장/갱신. 반환값: 'new' | 'status_changed' | 'unchanged'
    silent_status=True(--suppress-status-alerts 백필): 상태가 바뀌어도 prev_proc_result를 새 값으로 맞춰
    아침 브리핑 [처리 변경](prev≠now·24h)에도 흔적을 남기지 않는다 — 2026-09-04 06:00 브리핑에 442건이
    쏟아진 사고(#122-보론). 진짜 변동은 다음 날 크롤러가 정상 경로로 잡는다."""
    bill_id      = bill.get('BILL_ID', '')
    bill_name    = bill.get('BILL_NAME', '').strip()
    proc_result  = bill_stage.derive_stage(bill)   # PROC_RESULT 비면 단계 파생(#122)
    propose_dt   = bill.get('PROPOSE_DT', '')
    link_url     = bill_link(bill)

    if not bill_id or not bill_name:
        return 'unchanged'

    row = {
        'bill_id':          bill_id,
        'bill_no':          bill.get('BILL_NO', ''),
        'bill_name':        bill_name,
        'proposer':         bill.get('PROPOSER', ''),
        'committee':        bill.get('CURR_COMMITTEE', ''),
        'proc_result':      proc_result,
        'propose_dt':       propose_dt,
        'proc_dt':          bill.get('PROC_DT', ''),
        'age':              ASSEMBLY_AGE,
        'matched_keywords': matched_keywords,
        'link_url':         link_url,
        'updated_at':       datetime.now(KST).isoformat(),
    }
    stage_cols = bill_stage.stage_columns(bill)      # 회부·상정·위원회 처리·법사위 일자(#122)
    row.update(stage_cols)

    if existing is None:
        # 신규 법안
        row['prev_proc_result'] = proc_result
        sb.table('assembly_bills').insert(row).execute()
        return 'new'

    # 기존 법안 — 상태 변경 확인
    if existing['proc_result'] != proc_result:
        row['prev_proc_result'] = proc_result if silent_status else existing['proc_result']
        sb.table('assembly_bills').update(row).eq('bill_id', bill_id).execute()
        return 'status_changed'

    # 키워드 추가·단계 컬럼 변화(라벨은 같아도 처리일 등이 채워진 경우)만 있으면 조용히 업데이트
    existing_kw = set(existing.get('matched_keywords') or [])
    new_kw      = set(matched_keywords)
    upd = {k: v for k, v in stage_cols.items() if existing.get(k) != v}
    for k in ('propose_dt', 'committee', 'proc_dt'):          # 입법예고 경로로 들어온 행은 발의일·소관위가 비어 있다(#139)
        if not existing.get(k) and row.get(k):
            upd[k] = row[k]
    if not new_kw.issubset(existing_kw):
        upd['matched_keywords'] = list(existing_kw | new_kw)
    if upd:
        upd['updated_at'] = datetime.now(KST).isoformat()
        sb.table('assembly_bills').update(upd).eq('bill_id', bill_id).execute()

    return 'unchanged'


# ═══════════════════════════════════════════════════════════
#  텔레그램 알림
# ═══════════════════════════════════════════════════════════

def format_date(dt_str: str) -> str:
    """YYYYMMDD → YYYY.MM.DD"""
    if dt_str and len(dt_str) == 8:
        return f'{dt_str[:4]}.{dt_str[4:6]}.{dt_str[6:]}'
    return dt_str or '—'


def send_telegram(msg: str):
    if not TELEGRAM_BOT_TOKEN or not TELEGRAM_CHAT_ID:
        print('[텔레그램] 환경변수 미설정 — 건너뜀')
        return
    # 전송부는 notify 위임 (개선⑪) — 실패 로그는 notify가 출력
    notify.send_telegram(msg, chat_id=TELEGRAM_CHAT_ID, parse_mode='HTML')
    # 구독자 봇: 큐에 적재 → 각자 고른 수신 시각에 모아서 발송 (메시지가 이미 HTML이라 그대로 재사용)
    try:
        from subscriber_notify import queue_for_subscribers
        queue_for_subscribers(sb, 'assembly', msg)
    except Exception as e:
        print(f'[구독자 큐 적재 실패(무시)] {e}')


def send_operator_only(msg: str):
    """운영자 봇에만 보낸다(구독자 큐 미적재). 상태 변경 묶음처럼 운영자·구독자 내용이 다른 알림용."""
    if not TELEGRAM_BOT_TOKEN or not TELEGRAM_CHAT_ID:
        print('[텔레그램] 환경변수 미설정 — 건너뜀')
        return
    notify.send_telegram(msg, chat_id=TELEGRAM_CHAT_ID, parse_mode='HTML')


def queue_subscribers_only(msg: str):
    """구독자 큐에만 적재(운영자 봇 미발송)."""
    try:
        from subscriber_notify import queue_for_subscribers
        queue_for_subscribers(sb, 'assembly', msg)
    except Exception as e:
        print(f'[구독자 큐 적재 실패(무시)] {e}')


def _esc(t) -> str:
    return (str(t or '')).replace('&', '&amp;').replace('<', '&lt;').replace('>', '&gt;')


def _bill_line(bill: dict, extra: str = '') -> str:
    name = _esc((bill.get('BILL_NAME') or '').strip())
    link = bill_link(bill)
    head = f'<a href="{_esc(link)}">{name}</a>' if link else name
    return f'• {head}{extra}'


def format_new_bills_batch(items: list, max_lines: int = ALERT_MAX_PER_GROUP) -> str:
    """신규 발의 묶음 — items: [(bill, keywords)]. 실행당 한 통(#140). 빈 목록이면 ''."""
    if not items:
        return ''
    lines = [f'📋 <b>[국회 신규 법안 {len(items)}건]</b>']
    for bill, kws in items[:max_lines]:
        # 위원장안·정부안(#347)은 제안 주체를 앞에 굵게(「위원장 대안」 — 위원회 의결을 거쳐 이미 법사위·본회의로 가는 법안),
        # 날짜는 '발의' 대신 '제안'. 의원안은 표식이 없어 종전 바이트 그대로.
        label = nonmember_label(bill)
        meta = ' · '.join(x for x in [
            f'<b>{_esc(label)}</b>' if label else '',
            '' if label else _esc((bill.get('PROPOSER') or '').strip()),   # 위원장·정부는 주체 칸·소관위가 말해 준다
            _esc((bill.get('CURR_COMMITTEE') or '').strip()),
            (('제안 ' if label else '발의 ') + format_date(bill.get('PROPOSE_DT', ''))) if bill.get('PROPOSE_DT') else '',
        ] if x)
        lines.append(_bill_line(bill, f' — {meta}' if meta else ''))
        # 요지 한 줄 (#171) — 알림 대상만 조회하므로 실행당 최대 max_lines회, AI 0회
        gist = bill_gist(fetch_bill_summary((bill.get('BILL_NO') or '').strip()))
        if gist:
            lines.append(f'  <i>{_esc(gist)}</i>')
    if len(items) > max_lines:
        lines.append(f'… 외 {len(items) - max_lines}건')
    lines.append(f'🔗 <a href="{DASHBOARD_BILLS_URL}">대시보드 국회 법안</a>')
    return '\n'.join(lines)


def format_status_batch(changes: list, allowed: set, max_per_group: int = ALERT_MAX_PER_GROUP,
                        max_chars: int = ALERT_MAX_CHARS) -> str:
    """상태 변경 묶음 — changes: [(bill, prev, new, keywords)]. new가 allowed에 든 것만, 전이 종류별로 묶어
    그룹당 max_per_group건 나열 + '외 N건'. 전체가 max_chars를 넘으면 남은 그룹은 건수만 적는다. 없으면 ''."""
    ok = allowed if callable(allowed) else (lambda v: v in allowed)
    picked = [c for c in changes if ok(c[2])]
    if not picked:
        return ''
    groups: dict = {}
    for bill, prev, new, kws in picked:
        groups.setdefault((prev, new), []).append(bill)
    # 통과 가능성이 높은 쪽(허용 집합 순서와 무관하게 건수 많은 순)이 아니라 '의미가 큰 순': 가결·의결·법사위 → 폐기 → 그 외
    def _rank(key):
        new = key[1]
        if '가결' in new or new in ('본회의 통과', '정부이송', '공포'): return 0
        if new == '위원회 의결': return 1
        if '법사위' in new or '본회의' in new: return 2
        if new in ('대안반영폐기', '부결', '철회'): return 4
        return 3
    order = sorted(groups, key=lambda k: (_rank(k), -len(groups[k])))
    lines = [f'🔄 <b>[법안 상태 변경 {len(picked)}건]</b>']
    total = len(lines[0])
    for i, key in enumerate(order):
        bills = groups[key]
        head = f'\n<b>{_esc(key[0])} → {_esc(key[1])}</b> ({len(bills)}건)'
        body = [_bill_line(b) for b in bills[:max_per_group]]
        if len(bills) > max_per_group:
            body.append(f'… 외 {len(bills) - max_per_group}건')
        chunk = head + '\n' + '\n'.join(body)
        if total + len(chunk) > max_chars:
            rest = order[i:]
            lines.append('\n' + ' · '.join(f'{_esc(k[0])}→{_esc(k[1])} {len(groups[k])}건' for k in rest) + ' (대시보드에서 확인)')
            break
        lines.append(chunk)
        total += len(chunk)
    lines.append(f'\n🔗 <a href="{DASHBOARD_BILLS_URL}">대시보드 국회 법안</a>')
    return '\n'.join(lines)


# ═══════════════════════════════════════════════════════════
#  입법예고 추적 패스 (2026-08-02 신설)
#  진행중 입법예고 전량 조회 → 관련성 판정(기존 추적분 자동 관련,
#  신규분 Haiku 배치 판정 + 키워드 폴백) → DB 반영 → 운영자 전용 알림
# ═══════════════════════════════════════════════════════════

def fetch_notices() -> list[dict]:
    """진행중 입법예고 전량 조회 (1콜, pSize 최대 1000, 재시도 3회)"""
    if not ASSEMBLY_API_KEY:
        print('[경고] ASSEMBLY_API_KEY 없음 — 입법예고 건너뜀')
        return []
    params = {
        'KEY': ASSEMBLY_API_KEY,
        'Type': 'json',
        'pIndex': 1,
        'pSize': 1000,
    }
    try:
        resp = with_retry(lambda: requests.get(NOTICE_API, params=params, timeout=15),
                          label='입법예고 목록')
        data = resp.json()
        # 응답 구조: [{head: [...]}, {row: [...]}]
        for item in data.get('nknalejkafmvgzmpt', []):
            if 'row' in item:
                rows = item['row']
                if len(rows) >= 1000:
                    print('  [주의] 입법예고 1000건 도달 — pSize 상한으로 절단 가능성')
                return rows
        return []
    except Exception as e:
        print(f'  [API 오류] 입법예고 목록: {e}')
        return []


def bill_gist(summary: str, limit: int = 170) -> str:
    """제안이유 원문 → 알림에 붙일 한 줄 요지 (AI 0회, 추가 조회 0회).

    왜 필요한가(2026-09-15, #171): 알림이 법안명·마감일·소관위·링크뿐이라 **무슨 법인지 알 수 없었다.**
    운영자가 밀린 6건을 두고 "제목을 보고 보낼지 결정하겠다"고 했을 때 제목만으로는 판단이 안 됐고,
    제안이유를 따로 뽑아 본 뒤에야 6건 중 5건이 무관임이 드러났다.
    제안이유는 이미 받아 DB(assembly_bills.summary)에 넣고 있었는데 알림만 쓰지 않고 있었다.

    원문은 대개 "제안이유 … 주요내용 가. … 나. …" 꼴이라 **주요내용 뒤가 핵심**이다
    (실측: 개인정보 보호법 개정안 → "가. 신고 포상금 … 나. 증거보전 명령 … 다. 자료 은닉 과징금").
    그 머리말이 없으면(「제안이유 및 주요내용」이 한 덩어리인 형식) 앞부분을 그대로 쓴다."""
    s = ' '.join((summary or '').split())
    if not s:
        return ''
    m = re.search(r'주요\s*내용', s)
    if m and len(s) - m.end() > 30:          # 뒤가 너무 짧으면 머리말만 있는 것 — 앞부분을 쓴다
        s = s[m.end():].lstrip(' .·:,')
    else:
        s = re.sub(r'^제안\s*이유(\s*및\s*주요\s*내용)?\s*', '', s)
    return (s[:limit] + '…') if len(s) > limit else s


def fetch_bill_summary(bill_no: str) -> str:
    """BPMBILLSUMMARY로 제안이유·주요내용 조회. 실패 시 빈 문자열(후속 summarize 잡이 보충)."""
    if not bill_no or not ASSEMBLY_API_KEY:
        return ''
    params = {'KEY': ASSEMBLY_API_KEY, 'Type': 'json', 'BILL_NO': bill_no}
    try:
        resp = requests.get(SUMMARY_API, params=params, timeout=15)
        resp.raise_for_status()
        data = resp.json()
        rows = []
        for item in data.get('BPMBILLSUMMARY', []):
            if 'row' in item:
                rows = item['row']
                break
        if not rows:
            return ''
        row = rows[0]
        # 필드명이 문서화돼 있지 않아 방어적으로 탐색: 메타성 키 제외 후
        # SUMMARY/REASON/CONTENT/MAIN 유사 키 우선, 없으면 가장 긴 텍스트 값
        meta_keys = ('BILL_NO', 'BILL_ID', 'BILL_NAME', 'PROPOSER', 'COMMITTEE',
                     'LINK', 'URL', '_DT', 'AGE', 'KIND')
        preferred, others = [], []
        for k, v in row.items():
            if not isinstance(v, str):
                continue
            text = v.strip()
            if len(text) < 30:
                continue
            ku = str(k).upper()
            if any(m in ku for m in meta_keys):
                continue
            if any(s in ku for s in ('SUMMARY', 'REASON', 'CONTENT', 'MAIN')):
                preferred.append(text)
            else:
                others.append(text)
        text = '\n\n'.join(preferred) if preferred else (max(others, key=len) if others else '')
        return text[:4000]
    except Exception as e:
        print(f'  [요약 API 오류(무시)] {bill_no}: {str(e)[:80]}')
        return ''


# ── 관련성 판정 (Haiku 배치, 실패 시 키워드 폴백) ──────────────
# 판정 안정화 (2026-08-02): 같은 법안이 실행마다 관련↔무관으로 뒤집힌 사고 후속.
# ① 40건 단위 배치 분할(주의 분산 방지) ② 제안이유 포함(판정 재료 보강)
# ③ 프롬프트에 결정성 지시(기준문 문자 그대로, 추측 금지, 애매하면 관련)
# ④ 무관 판정 중 경계 후보만 1회 재투표(놓침 방지).
# temperature류 파라미터는 지침 do-not — 넣지 말 것.

JUDGE_BATCH_SIZE = 40          # 배치당 법안 수 (40~50 권장 — 1콜 전량 투입 금지)
SUMMARY_JUDGE_CHARS = 400      # 판정 입력에 넣는 제안이유 절단 길이

# 경계 재투표 선별: 통신 인접 상임위(과방위는 판정 전 자동 관련이라 제외됨)
BORDERLINE_COMMITTEES = ('정무', '행정안전', '산업통상', '문화체육')
# 경계 재투표 선별: 법안명·제안이유에 이 어휘가 있으면 재투표 대상
BORDERLINE_TERMS = ('통신', '데이터', '플랫폼', '개인정보', '전파', '주파수',
                    '방송', '정보통신', '디지털', '인공지능')

NOTICE_JUDGE_TOOL = {
    'name': 'record_notice_relevance',
    'description': '입법예고 법안 목록 중 기준문에 따라 관련으로 판정된 법안의 bill_no 목록을 기록한다.',
    'input_schema': {
        'type': 'object',
        'properties': {
            'relevant_bill_nos': {
                'type': 'array',
                'items': {'type': 'string'},
                'description': '관련 법안의 bill_no 목록. 관련이 하나도 없으면 빈 배열.',
            },
        },
        'required': ['relevant_bill_nos'],
    },
}


def load_notice_criteria() -> str:
    """app_config.assembly_notice_criteria 판정 기준문 조회 (없으면 빈 문자열)"""
    try:
        rows = sb.table('app_config').select('value') \
            .eq('key', 'assembly_notice_criteria').limit(1).execute().data
        if rows and (rows[0]['value'] or '').strip():
            return rows[0]['value'].strip()
    except Exception as e:
        print(f'  [판정기준 조회 실패] {e}')
    return ''


def fetch_candidate_summaries(candidates: list[dict]) -> dict[str, str]:
    """신규 판정 대상(candidates)만 제안이유·주요내용 조회 → {bill_no: 절단 텍스트}.
    기존 추적분·기각 캐시분은 candidates에 없으므로 호출 수는 신규분만큼만 늘어난다.
    개별 실패는 그 법안만 제목 판정으로 폴백(빈 값)."""
    summaries: dict[str, str] = {}
    for n in candidates:
        bill_no = (n.get('BILL_NO') or '').strip()
        if not bill_no:
            continue
        text = fetch_bill_summary(bill_no)   # 실패 시 '' (내부에서 로그)
        if text:
            summaries[bill_no] = ' '.join(text.split())[:SUMMARY_JUDGE_CHARS]
        time.sleep(0.2)  # API rate limit (본 법안 루프 0.3s와 동일 취지)
    return summaries


def _notice_judge_items(batch: list[dict], summaries: dict[str, str]) -> list[dict]:
    """판정 입력 항목 구성 — 제목+위원회+제안이유(있으면)."""
    items = []
    for n in batch:
        bill_no = (n.get('BILL_NO') or '').strip()
        item = {
            'bill_no':   bill_no,
            'bill_name': (n.get('BILL_NAME') or '').strip(),
            'committee': (n.get('CURR_COMMITTEE') or '').strip(),
        }
        summary = summaries.get(bill_no, '')
        if summary:
            item['summary'] = summary
        items.append(item)
    return items


def _judge_batch_haiku(client, criteria: str, batch: list[dict],
                       summaries: dict[str, str]):
    """배치 1개(≤JUDGE_BATCH_SIZE건)를 Haiku 1콜로 판정. 관련 BILL_NO set, 실패 시 None.
    결정성: tool_choice로 판정 강제 + 기준문 문자 적용·추측 금지·애매하면 관련·건별 독립 판정.
    (temperature류 파라미터 사용 금지 — 지침 do-not)"""
    items = _notice_judge_items(batch, summaries)
    prompt = (
        '아래는 국회 입법예고(의견등록 진행중) 법안 목록이다.\n'
        '판정 규칙:\n'
        '1. 각 법안을 목록 내 다른 법안·순서와 무관하게 한 건씩 독립적으로 판정하라.\n'
        '2. 시스템 지시의 기준문을 문자 그대로 적용하라. 기준문에 없는 근거로 추측하지 말라.\n'
        # 종전엔 여기가 그냥 "애매하면 관련"이었다. 기준문 끝의 ⚠️(「애매하면 채택」은 통신·ICT 접점이
        # 실제로 의심될 때만)와 정면으로 부딪혔고, 사용자 프롬프트가 시스템 기준문을 이겼다.
        # 실측(2026-09-15, #171): 농업·농촌 기본법·스마트농업법·농어업인 삶의 질 특별법이
        # 제안이유의 'AI·IoT·정보통신기술' 낱말만으로 관련 판정 — 통신사업자 의무는 하나도 없었다.
        '3. 애매하면 관련으로 판정하되, 그 전에 먼저 따져라 — "이 법안이 전기통신사업자·정보통신서비스\n'
        '   제공자·플랫폼에 새로운 의무를 지우는가, 또는 통신·ICT 법령 자체를 개정하는가".\n'
        '   그렇지 않은 것이 분명하면(특정 산업 내부 행정, 형사처벌, 복지·농림·교육 등) 무관으로 판정하라.\n'
        '   정보통신·인공지능·디지털·데이터가 **소재나 수단으로만** 등장하는 것은 애매한 경우가 아니다.\n'
        '관련으로 판정된 법안의 bill_no만 record_notice_relevance 도구로 기록하라. '
        '관련이 하나도 없으면 빈 배열을 기록하라.\n\n'
        + json.dumps(items, ensure_ascii=False, indent=1)
    )
    try:
        resp = client.messages.create(
            model=HAIKU_MODEL,
            max_tokens=4000,
            system=criteria,
            tools=[NOTICE_JUDGE_TOOL],
            tool_choice={'type': 'tool', 'name': 'record_notice_relevance'},
            messages=[{'role': 'user', 'content': prompt}],
        )
        for blk in resp.content:
            if getattr(blk, 'type', '') == 'tool_use':
                nos = (blk.input or {}).get('relevant_bill_nos') or []
                return {str(x).strip() for x in nos if str(x).strip()}
        return None
    except Exception as e:
        print(f'  [Haiku 판정 실패] {str(e)[:120]}')
        return None


def _is_borderline(n: dict, summaries: dict[str, str]) -> bool:
    """1차 무관 판정 후보 중 재투표 대상인지 — 통신 인접 상임위 또는 경계 어휘 포함."""
    committee = (n.get('CURR_COMMITTEE') or '')
    if any(c in committee for c in BORDERLINE_COMMITTEES):
        return True
    text = (n.get('BILL_NAME') or '') + ' ' + summaries.get((n.get('BILL_NO') or '').strip(), '')
    return any(t in text for t in BORDERLINE_TERMS)


def judge_notices_haiku(candidates: list[dict]):
    """신규 입법예고 후보를 Haiku로 배치 판정(JUDGE_BATCH_SIZE건씩 독립 콜). 관련 BILL_NO set 반환.
    판정 자체가 불가(키·기준문 없음)하면 None → 호출부에서 전체 키워드 폴백(fail-open).
    개별 배치 실패는 그 배치만 키워드 폴백. 1차 무관 중 경계 후보는 1회 재투표(관련이면 채택)."""
    if anthropic is None or not ANTHROPIC_API_KEY:
        print('  [경고] anthropic 미설치 또는 ANTHROPIC_API_KEY 없음')
        return None
    criteria = load_notice_criteria()
    if not criteria:
        print('  [경고] app_config.assembly_notice_criteria 없음 — Haiku 판정 생략')
        return None

    client = anthropic.Anthropic(api_key=ANTHROPIC_API_KEY)

    # ② 판정 재료 보강 — 신규 판정 대상만 제안이유 조회 (실패 건은 제목만으로 판정)
    summaries = fetch_candidate_summaries(candidates)
    print(f'  제안이유 확보: {len(summaries)}/{len(candidates)}건')

    # ① 배치 분할 — 배치별 독립 판정, 실패 배치만 키워드 폴백
    relevant: set = set()
    n_batches = (len(candidates) + JUDGE_BATCH_SIZE - 1) // JUDGE_BATCH_SIZE
    for i in range(0, len(candidates), JUDGE_BATCH_SIZE):
        batch = candidates[i:i + JUDGE_BATCH_SIZE]
        nos = _judge_batch_haiku(client, criteria, batch, summaries)
        if nos is None:
            print(f'  [배치 {i // JUDGE_BATCH_SIZE + 1}/{n_batches} 실패] 키워드 폴백({len(batch)}건)')
            nos = keyword_match_notices(batch)
        relevant |= nos

    # ④ 경계 재투표 — 1차 무관 중 경계 후보만 1회 재판정, 관련이면 채택(놓침 방지)
    borderline = [n for n in candidates
                  if (n.get('BILL_NO') or '').strip() not in relevant
                  and _is_borderline(n, summaries)]
    if borderline:
        print(f'  경계 재투표 대상: {len(borderline)}건')
        rescued: set = set()
        for i in range(0, len(borderline), JUDGE_BATCH_SIZE):
            batch = borderline[i:i + JUDGE_BATCH_SIZE]
            nos = _judge_batch_haiku(client, criteria, batch, summaries)
            if nos:                       # 실패(None)면 1차 무관 유지 — 추가 폴백 없음
                rescued |= nos
        if rescued:
            print(f'  경계 재투표 구제: {len(rescued)}건')
        relevant |= rescued

    return relevant


def keyword_match_notices(candidates: list[dict]) -> set:
    """키워드 폴백: bill_name에 KEYWORDS 포함 여부로 관련 BILL_NO 집합 산출"""
    return {
        (n.get('BILL_NO') or '')
        for n in candidates
        if any(kw in (n.get('BILL_NAME') or '') for kw in KEYWORDS)
    }


# ── 기각 캐시 (app_config.assembly_notice_rejected — {bill_id: 'YYMMDD'}) ──
# 같은 형식의 두 번째 키 assembly_committee_rejected(과방위 스윕 방송법 판정 기각분)는 key 인자로 구분.
NOTICE_REJECT_KEY    = 'assembly_notice_rejected'
COMMITTEE_REJECT_KEY = 'assembly_committee_rejected'


def load_rejected_cache(key: str = NOTICE_REJECT_KEY) -> dict:
    try:
        rows = sb.table('app_config').select('value') \
            .eq('key', key).limit(1).execute().data
        if rows and (rows[0]['value'] or '').strip():
            cache = json.loads(rows[0]['value'])
            if isinstance(cache, dict):
                return cache
    except Exception as e:
        print(f'  [기각 캐시 조회 실패(빈 캐시로 진행)] {e}')
    return {}


def save_rejected_cache(cache: dict, key: str = NOTICE_REJECT_KEY):
    try:
        sb.table('app_config').upsert(
            {'key': key,
             'value': json.dumps(cache, ensure_ascii=False)},
            on_conflict='key').execute()
        print(f'  기각 캐시 저장: {len(cache)}건')
    except Exception as e:
        print(f'  [기각 캐시 저장 실패] {e}')


# ── 입법예고 알림 (운영자 + 구독자 '법안 동향' 토픽) ──

def send_operator_alert(lines: list[str]) -> bool:
    """운영자 봇 발송 + 구독자 큐('assembly') 적재. 반환=운영자 발송 성공 여부.

    2026-08-03 변경: 원래 운영자 전용이었으나, 「법안 동향」을 켠 구독자가 정작 **의견을 낼 수 있는
    유일한 시점**(입법예고, 10~25일)을 못 받는 상태였다. 구독봇을 만들 때(8/1) 법안 발의·처리 변경만
    연결했고 입법예고는 나중에 만든 기능이라 빠진 것 — 의도된 설계가 아니라 누락이었다.
    별도 토픽을 만들지 않고 'assembly'에 합친다(운영자 판단: 토픽 수를 늘리지 않는다).

    분할(3800자)·전송·재시도는 notify 위임 (개선⑪).
    """
    if not TELEGRAM_BOT_TOKEN or not TELEGRAM_CHAT_ID:
        print('[텔레그램] 환경변수 미설정 — 입법예고 알림 건너뜀')
        return False
    msg = '\n\n'.join(lines)
    ok = notify.send_telegram(msg, chat_id=TELEGRAM_CHAT_ID)
    # 구독자 큐는 fail-open — 적재가 실패해도 운영자 발송 결과(=stage 갱신 판단)에 영향 주지 않는다
    try:
        from subscriber_notify import queue_for_subscribers
        queue_for_subscribers(sb, 'assembly', msg)
    except Exception as e:
        print(f'[구독자 큐 적재 실패(무시)] {e}')
    return ok


def _days_to_deadline(end_dt: str, today) -> int | None:
    """'YYYY-MM-DD' → 오늘(KST) 기준 잔여 일수. 파싱 실패 시 None."""
    try:
        return (datetime.strptime(end_dt, '%Y-%m-%d').date() - today).days
    except Exception:
        return None


def run_notice_pass(dry_run: bool = False):
    """입법예고 추적 패스 — main() 기존 법안 루프 뒤에 호출"""
    print(f'\n[입법예고 추적] 시작{" (DRY-RUN — DB 쓰기·알림 없음)" if dry_run else ""}')

    notices = fetch_notices()
    if not notices:
        print('  진행중 입법예고 0건(또는 API 오류) — 패스 종료')
        if not dry_run:
            sb_heartbeat(sb, 'last_assembly_run', 'notices active=0 (skip)')
        return

    active_ids = {n.get('BILL_ID', '') for n in notices if n.get('BILL_ID')}
    print(f'  진행중 입법예고: {len(notices)}건')

    existing = load_existing_bills()  # 본 패스 직전 재로드 (앞 루프의 신규 insert 포함)
    rejected = load_rejected_cache()

    # ── 관련성 분류: 기존 추적분 자동 관련 / 기각 캐시 스킵 / 나머지 Haiku 판정 ──
    auto_relevant, candidates, skipped_cached = [], [], 0
    for n in notices:
        bill_id = n.get('BILL_ID', '')
        if not bill_id or not (n.get('BILL_NAME') or '').strip():
            continue
        if bill_id in existing:
            auto_relevant.append(n)
        # 과방위 소관은 AI 판정 없이 자동 관련 — 경계선 판정 흔들림 방어 (회의록 전량 수집 방침과 일관)
        elif '과학기술정보방송통신' in (n.get('CURR_COMMITTEE') or ''):
            auto_relevant.append(n)
        elif bill_id in rejected:
            skipped_cached += 1
        else:
            candidates.append(n)
    print(f'  자동 관련(기존 추적): {len(auto_relevant)}건 | 기각 캐시 스킵: {skipped_cached}건 | 신규 판정 대상: {len(candidates)}건')

    rel_new, rejected_new = [], []
    if candidates:
        rel_nos = judge_notices_haiku(candidates)
        if rel_nos is None:
            print('  [경고] Haiku 판정 불가 — 키워드 폴백(fail-open)')
            rel_nos = keyword_match_notices(candidates)
        for n in candidates:
            if (n.get('BILL_NO') or '') in rel_nos:
                rel_new.append(n)
            else:
                rejected_new.append(n)

    relevant = auto_relevant + rel_new
    print(f'  관련 판정: 총 {len(relevant)}건 (신규 {len(rel_new)}건) | 신규 기각: {len(rejected_new)}건')
    for n in rel_new:
        print(f'    ✅ 관련 신규: [{n.get("BILL_NO", "")}] {(n.get("BILL_NAME") or "")[:50]}')

    # ── 기각 캐시 갱신: 신규 기각 추가 + 진행 목록에서 사라진 id 제거 ──
    today_tag = datetime.now(KST).strftime('%y%m%d')
    new_cache = {bid: d for bid, d in rejected.items() if bid in active_ids}
    for n in rejected_new:
        new_cache[n['BILL_ID']] = today_tag
    if new_cache != rejected:
        if dry_run:
            print(f'  (dry-run) 기각 캐시 갱신 생략: {len(rejected)} → {len(new_cache)}건')
        else:
            save_rejected_cache(new_cache)

    # ── DB 반영 + 알림 스테이지 판단 ──
    today          = datetime.now(KST).date()
    alert_lines    = []   # 운영자 메시지(여러 건 한 메시지로 묶음)
    stage_updates  = {}   # bill_id → 새 notice_alert_stage (발송 성공 시에만 반영)
    new_rows       = 0

    for n in relevant:
        bill_id   = n['BILL_ID']
        name      = (n.get('BILL_NAME') or '').strip()
        end_dt    = (n.get('NOTI_ED_DT') or '').strip()[:10]
        url       = (n.get('LINK_URL') or '').strip()
        committee = (n.get('CURR_COMMITTEE') or '').strip()
        ex        = existing.get(bill_id)
        prev_stage = int((ex.get('notice_alert_stage') if ex else 0) or 0)
        stage      = prev_stage

        if ex:
            updates = {}
            if end_dt and ex.get('notice_end_dt') != end_dt:
                updates['notice_end_dt'] = end_dt
            if url and ex.get('notice_url') != url:
                updates['notice_url'] = url
            if committee and not (ex.get('committee') or '').strip():
                updates['committee'] = committee
            # 알림 요지(bill_gist)는 아래 stage 0 분기에서 summary를 쓴다 — 기존 행(키워드 수집이 먼저 넣은 법안)도
            # 여기서 정의해야 한다. 종전엔 신규 행 분기에서만 정의해 UnboundLocalError로 패스가 죽고 heartbeat까지
            # 멈췄다(#202, 2026-09-24). 저장된 요지가 없고 이번에 알릴 차례(stage 0)일 때만 1회 조회해 함께 저장한다.
            summary = (ex.get('summary') or '').strip()
            if not summary and prev_stage == 0:
                summary = fetch_bill_summary(n.get('BILL_NO') or ex.get('bill_no') or '')
                if summary:
                    updates['summary'] = summary
            if updates:
                updates['updated_at'] = datetime.now(KST).isoformat()
                if dry_run:
                    print(f'  (dry-run) 기존 행 갱신: {name[:40]} → {sorted(updates)}')
                else:
                    sb.table('assembly_bills').update(updates).eq('bill_id', bill_id).execute()
        else:
            row = {
                'bill_id':            bill_id,
                'bill_no':            n.get('BILL_NO', ''),
                'bill_name':          name,
                'proposer':           n.get('PROPOSER', ''),
                'committee':          committee,
                'proc_result':        '접수',
                'prev_proc_result':   '접수',
                'age':                ASSEMBLY_AGE,
                'matched_keywords':   [],
                'link_url':           bill_link(n),
                'notice_end_dt':      end_dt,
                'notice_url':         url,
                'notice_alert_stage': 0,
                'updated_at':         datetime.now(KST).isoformat(),
            }
            # 알림에도 요지를 붙이므로 dry-run 에서도 조회한다 — 그래야 dry-run 이 실제 알림과 같아진다
            summary = fetch_bill_summary(row['bill_no'])  # 실패 시 '' — summarize 잡이 후속
            if summary:
                row['summary'] = summary
            if dry_run:
                print(f'  (dry-run) 신규 행 insert: [{row["bill_no"]}] {name[:40]} (~{end_dt})')
            else:
                sb.table('assembly_bills').insert(row).execute()
            new_rows += 1

        # 알림 스테이지: 0 → 최초 감지 알림(stage 1). 여기서 끝.
        # 운영자 지시(2026-08-03): 입법예고 알림은 최초 1회만.
        #   기존 stage 1→2(마감 D-3 재알림)는 같은 법안을 두 번 울려 제거했다.
        #   컬럼 notice_alert_stage 와 기존 값 2는 이력으로 남기고, 2로 올리는 경로만 삭제.
        #   마감일 정보는 최초 알림의 '(~end_dt)'와 브리핑 태그 '[의견등록 ~08-06 (D-3)]'로 전달된다.
        if stage == 0:
            days_left = _days_to_deadline(end_dt, today)
            dday = f', D-{days_left}' if days_left is not None else ''
            line = f'🗳️ 국회 입법예고 시작: {name} (~{end_dt or "?"}{dday}, {committee or "—"})'
            gist = bill_gist(summary)        # 제목만으로는 무슨 법인지 알 수 없었다 (#171)
            if gist:
                line += f'\n{gist}'
            if url:
                line += f'\n{url}'
            alert_lines.append(line)
            stage = 1
        if stage != prev_stage:
            stage_updates[bill_id] = stage

    # ── 알림 발송 (운영자 전용) + 발송 성공 시에만 stage 반영 ──
    if alert_lines:
        if dry_run:
            print(f'  (dry-run) 알림 {len(alert_lines)}건 미발송 — 내용:')
            for line in alert_lines:
                print('    ' + line.replace('\n', ' | '))
        else:
            if send_operator_alert(alert_lines):
                for bill_id, stage in stage_updates.items():
                    sb.table('assembly_bills').update(
                        {'notice_alert_stage': stage}).eq('bill_id', bill_id).execute()
                print(f'  알림 발송 완료: {len(alert_lines)}건 (stage 갱신 {len(stage_updates)}건)')
            else:
                print('  [경고] 운영자 알림 실패 — stage 미변경(다음 실행에서 재시도)')
    else:
        print('  알림 대상 없음')

    # d3= 항목 제거 — D-3 재알림 폐지(운영자 지시 2026-08-03). alerts=최초 감지 알림 건수
    note = f'notices active={len(notices)} rel={len(relevant)} new={new_rows} alerts={len(alert_lines)}'
    if dry_run:
        print(f'  (dry-run) heartbeat 생략: {note}')
    else:
        sb_heartbeat(sb, 'last_assembly_run', note)
    print(f'[입법예고 추적] 완료 — {note}')


# ═══════════════════════════════════════════════════════════
#  메인
# ═══════════════════════════════════════════════════════════

def main(dry_run: bool = False, suppress_status_alerts: bool = False, seed_nonmember: bool = False):
    print(f'[국회 법안 모니터링] 시작 — {datetime.now(KST).strftime("%Y-%m-%d %H:%M KST")}'
          + (' [DRY-RUN — DB 쓰기·알림 없음]' if dry_run else '')
          + (' [상태변경 알림 억제]' if suppress_status_alerts else '')
          + (' [위원장안·정부안 첫 적재 전용 — 의원안·입법예고·알림 없음]' if seed_nonmember else ''))

    if not ASSEMBLY_API_KEY:
        print('[오류] ASSEMBLY_API_KEY 환경변수가 없습니다.')
        print('  → https://open.assembly.go.kr/portal/openApi/selectManualList.do 에서 API 키 발급 후')
        print('  → GitHub Secrets에 ASSEMBLY_API_KEY로 등록하세요.')
        return

    # 기존 DB 법안 로드
    existing_bills = load_existing_bills()
    print(f'  기존 추적 법안: {len(existing_bills)}건')

    # 위원장안·정부안(#347) 첫 적재 여부 — 표식이 없으면 그쪽 행은 이번 실행에서 알림 없이 적재(신규·단계 변경 모두)
    nm_mode = load_nonmember_mode()
    print(f'  위원장안·정부안: {"첫 적재(알림 없음)" if nm_mode == "seed" else ("정상" if nm_mode else "건너뜀(표식 조회 실패)")}')
    if seed_nonmember and nm_mode != 'seed':
        print('  [중단] --seed-nonmember는 첫 적재 표식이 없을 때만 돈다'
              + (' — 이미 적재됨(표식 있음). 정상 실행으로 충분하다.' if nm_mode == 'normal' else ' — 표식 조회 실패.'))
        return

    # 키워드별 수집 (bill_id 기준 중복 제거)
    collected: dict[str, tuple[dict, list[str]]] = {}  # bill_id → (bill_row, keywords)

    for keyword in ([] if seed_nonmember else KEYWORDS):
        print(f'  검색: "{keyword}"', end=' ')
        bills = fetch_bills(keyword)
        print(f'→ {len(bills)}건')

        for b in bills:
            bill_id = b.get('BILL_ID', '')
            if not bill_id:
                continue
            if bill_id in collected:
                collected[bill_id][1].append(keyword)
            else:
                collected[bill_id] = (b, [keyword])

        time.sleep(0.3)  # API rate limit

    # ── 과방위 소관 전수 스윕 (2026-09-04) — 키워드 루프와 독립: 오류가 나도 키워드 수집분은 저장 ──
    if not seed_nonmember:
        try:
            sweep_committee_bills(collected, existing_bills, dry_run=dry_run)
        except Exception as e:
            print(f'  [과방위 스윕 오류(무시)] {e}')

    # ── 과방위 위원장안·정부안 스윕 (#347) — 의안검색 API. 의원안 두 경로 뒤에 둬 같은 법안이면 의원안 행을 유지 ──
    nm_ok = False
    if nm_mode:
        try:
            nm_ok = sweep_nonmember_bills(collected, existing_bills, dry_run=dry_run)
        except Exception as e:
            print(f'  [위원장안·정부안 스윕 오류(무시)] {e}')

    # 이번 수집에 안 잡힌 계류 법안(입법예고 경로로만 들어온 타 위원회 법안 등) 단계 갱신 (#139)
    try:
        refresh_untouched_bills(collected, existing_bills, member=not seed_nonmember, nonmember=bool(nm_mode))
    except Exception as e:
        print(f'  [개별 갱신 오류(무시)] {e}')

    print(f'\n  총 고유 법안: {len(collected)}건')

    # DB 저장 — 알림은 루프가 끝난 뒤 묶어서(실행당 한 통, #140)
    new_count     = 0
    changed_count = 0
    new_items: list = []        # (bill, keywords)
    changes: list = []          # (bill, prev, new, keywords)
    seed_new: list = []         # 첫 적재로 알림 없이 들어간 위원장안·정부안 (bill)
    seed_changed: list = []     # 첫 적재로 알림 없이 단계만 맞춘 위원장안·정부안 (bill, prev, new)

    for bill_id, (bill, keywords) in collected.items():
        existing = existing_bills.get(bill_id)
        # 첫 적재(#347): 의안검색 API에서 온 행은 알림 묶음에 넣지 않고, 단계 변경은 prev_proc_result까지 새 값으로
        # 맞춰(silent_status) 아침 브리핑 [처리 변경]에도 안 실리게 한다(#122-보론과 같은 장치). 의원안 행은 영향 없음.
        silent_nm = nm_mode == 'seed' and bool(bill.get(NONMEMBER_MARK))

        if dry_run:
            # DB 무변경 — 결과만 판정해서 출력
            proc = bill_stage.derive_stage(bill)
            if existing is None:
                result = 'new'
            elif existing['proc_result'] != proc:
                result = 'status_changed'
            else:
                result = 'unchanged'
        else:
            result = upsert_bill(bill, keywords, existing, silent_status=suppress_status_alerts or silent_nm)

        if result == 'new':
            new_count += 1
            print(f'  🆕 신규: {bill.get("BILL_NAME", "")[:40]}' + (f' [{nonmember_label(bill)}·첫 적재 무알림]' if silent_nm else ''))
            if silent_nm:
                seed_new.append(bill)
            else:
                new_items.append((bill, keywords))

        elif result == 'status_changed':
            changed_count += 1
            prev = existing['proc_result']
            new  = bill_stage.derive_stage(bill)
            print(f'  🔄 상태변경: {bill.get("BILL_NAME", "")[:30]} ({prev} → {new})' + (' [첫 적재 무알림]' if silent_nm else ''))
            if silent_nm:
                seed_changed.append((bill, prev, new))
            else:
                changes.append((bill, prev, new, keywords))

    print(f'\n[완료] 신규 {new_count}건 | 상태변경 {changed_count}건 | 총 추적 {len(collected)}건')

    if nm_mode == 'seed':
        print(f'  위원장안·정부안 첫 적재: 신규 {len(seed_new)}건 · 단계 맞춤 {len(seed_changed)}건 — 알림 0'
              + ('' if nm_ok else ' (의안검색 조회 이상 — 표식은 남기지 않고 다음 실행도 알림 없이 적재)'))
        if nm_ok:
            note = {'at': datetime.now(KST).isoformat(timespec='seconds'), 'new': len(seed_new),
                    'changed': len(seed_changed), 'by': 'seed-nonmember' if seed_nonmember else 'main'}
            if dry_run:
                print(f'  (dry-run) 첫 적재 표식 저장 생략: {note}')
            else:
                save_nonmember_seeded(note)

    if seed_nonmember:
        # 첫 적재 전용 실행 — 의원안·입법예고를 건드리지 않았고 위원장안·정부안은 전부 무알림이다. 묶음·패스를 돌리지 않는다.
        if new_items or changes:   # 구조상 비어 있어야 한다 — 남았으면 보내지 않고 알린다
            print(f'  [경고] 첫 적재 전용 실행에 알림 후보 {len(new_items)}+{len(changes)}건 — 보내지 않음')
        print('  알림: 없음 (첫 적재 전용)')
        return

    # ── 알림 묶음 (#140): 신규 발의는 운영자+구독자 같은 한 통, 상태 변경은 운영자(NOTABLE_STATUS 전부)와
    #    구독자(SUBSCRIBER_STATUS: 위원회 통과 이후만, 폐기류는 양쪽 제외 — #193) 내용을 달리해 각각 한 통.
    #    --suppress-status-alerts(단계 규칙 변경 직후 백필)는 상태 변경 묶음만 건너뛴다(#122).
    new_msg = format_new_bills_batch(new_items)
    op_msg = '' if suppress_status_alerts else format_status_batch(changes, NOTABLE_STATUS)
    sub_msg = '' if suppress_status_alerts else format_status_batch(changes, SUBSCRIBER_STATUS)
    if dry_run:
        for label, m in (('신규 발의(운영자+구독자)', new_msg), ('상태 변경(운영자)', op_msg), ('상태 변경(구독자)', sub_msg)):
            print(f'  (dry-run) {label}: {"없음" if not m else str(len(m)) + "자"}')
            if m:
                print('    ' + m[:500].replace('\n', '\n    '))
    else:
        if new_msg:
            send_telegram(new_msg)                 # 운영자 + 구독자 큐
        if op_msg:
            send_operator_only(op_msg)
        if sub_msg:
            queue_subscribers_only(sub_msg)
        print(f'  알림: 신규 {"1통" if new_msg else "없음"} | 상태변경 운영자 {"1통" if op_msg else "없음"} · 구독자 {"1통" if sub_msg else "없음"}'
              + (' [억제]' if suppress_status_alerts and changes else ''))

    if new_count == 0 and changed_count == 0:
        print('  변동 없음')

    # ── 입법예고 추적 패스 (기존 법안 루프와 독립 — 오류가 전체를 죽이지 않게) ──
    try:
        run_notice_pass(dry_run=dry_run)
    except Exception as e:
        print(f'[입법예고 패스 오류] {e}')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description='국회 법안·입법예고 모니터링 크롤러')
    parser.add_argument('--dry-run', action='store_true',
                        help='DB 쓰기·텔레그램 알림 없이 수집/판정 결과만 출력')
    parser.add_argument('--suppress-status-alerts', action='store_true',
                        help='DB는 갱신하되 상태변경 알림을 건너뛰고 prev_proc_result도 새 값으로 맞춤(아침 브리핑 처리 변경에도 안 실림) — 단계 라벨 규칙 변경 직후 1회 백필 전용(신규 법안 알림은 그대로)')
    parser.add_argument('--seed-nonmember', action='store_true',
                        help='과방위 위원장안·정부안(의안검색 API) 첫 적재만 — 알림 0, 의원안 수집·입법예고 패스·heartbeat 없음. '
                             '첫 적재 표식(app_config.assembly_nonmember_seeded)이 없을 때만 돈다(#347). --dry-run과 함께 먼저 확인')
    args = parser.parse_args()
    main(dry_run=args.dry_run, suppress_status_alerts=args.suppress_status_alerts, seed_nonmember=args.seed_nonmember)
