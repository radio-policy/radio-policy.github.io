#!/usr/bin/env python3
"""
전파정책 전문가 AI — 자동 크롤러
매시간 GitHub Actions에서 실행
크롤링 대상: 국립전파연구원 · 과기정통부 · 전자신문 외 다수
결과: Supabase news_feed 저장 + 이메일 발송 + 긴급 시 텔레그램 알림
"""

import os
import re
import json
import time
import random
import hashlib       # 표본 고르는 순서(url md5, #342 채점화면 §4)
import unicodedata   # 표본 낱말 NFC(#342 채점화면 §3·§4)
import smtplib
import threading
from datetime import datetime, timezone, timedelta
from email.mime.multipart import MIMEMultipart
from email.mime.text import MIMEText

# .env 파일 자동 로딩 (PC 로컬 실행 시)
try:
    from dotenv import load_dotenv
    load_dotenv()
except ImportError:
    pass  # GitHub Actions에서는 환경변수 직접 주입, dotenv 불필요

import requests
import ssl
from requests.adapters import HTTPAdapter
from bs4 import BeautifulSoup
from supabase import Client
from sb_client import make_client, ran_recently, heartbeat as sb_heartbeat
import api_usage; api_usage.install()   # Anthropic usage 기록(#152) — 호출부 무변경, fail-open
import notify   # 텔레그램 전송 공용 유틸 (개선⑪) — 전송부만 위임
import urgency_rules   # 긴급도 공통 낱말 규칙 매처(#216) — 사내판·대시보드 JS와 같은 계약
import news_known      # 뉴스 중복 대조 공용(#234) — 후보만 DB 함수로, 실패 시 전량 조회
import retry_util      # 재시도 공용(#217) — 문장 판정 기록·팀 행 쓰기(#251)에만, Anthropic 호출에는 쓰지 않는다
import team_grading    # 팀 채점 세트 고르기·시험 후보 정리(#277) — 순수 함수, DB·AI는 여기(crawler.py)서
import news_summary    # 구독자 봇 주요 뉴스 2문장 요약(#298) — 지시문·검사·호출 하나, 붙이기·저장은 여기(attach_tg_summaries)
import anthropic

# ── 환경변수 ────────────────────────────────────────────
SUPABASE_URL       = os.environ['SUPABASE_URL']
SUPABASE_KEY       = os.environ['SUPABASE_SERVICE_KEY']
# GitHub Actions 환경 감지 (본문 수집 스킵용)
IS_GITHUB_ACTIONS  = os.environ.get('GITHUB_ACTIONS', '').lower() == 'true'
EMAIL_FROM         = os.environ.get('EMAIL_FROM', '')
EMAIL_PASS         = os.environ.get('EMAIL_PASSWORD', '')
EMAIL_TO           = os.environ.get('EMAIL_TO', '')
TELEGRAM_BOT_TOKEN = os.environ.get('TELEGRAM_BOT_TOKEN', '')
TELEGRAM_CHAT_ID   = os.environ.get('TELEGRAM_CHAT_ID', '')
ANTHROPIC_API_KEY  = os.environ.get('ANTHROPIC_API_KEY', '')
RESEND_API_KEY     = os.environ.get('RESEND_API_KEY', '')
NAVER_CLIENT_ID    = os.environ.get('NAVER_CLIENT_ID', '')
NAVER_CLIENT_SECRET = os.environ.get('NAVER_CLIENT_SECRET', '')

# ── 초기화 ─────────────────────────────────────────────
sb: Client = make_client(SUPABASE_URL, SUPABASE_KEY)
KST = timezone(timedelta(hours=9))
HEADERS = {
    'User-Agent': (
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) '
        'AppleWebKit/537.36 (KHTML, like Gecko) '
        'Chrome/124.0.0.0 Safari/537.36'
    ),
    'Accept-Language': 'ko-KR,ko;q=0.9',
    'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
}


# ═══════════════════════════════════════════════════════
#  긴급 분류 — Claude Haiku AI 판단
# ═══════════════════════════════════════════════════════

# 긴급도 판정 기준 본문 — 개별 판정(_URGENCY_SYSTEM)이 쓴다. 선별 콜은 2026-09-20(#174)부터 등급을 내지 않는다
# (그림자 1,534건 실측: 선별 등급과 개별 판정 일치 56% — 대체재가 못 되므로 규칙·출력을 선별 콜에서 뺐다).
_URGENCY_CRITERIA = """[0단계 — 영역 게이트] 먼저 이 기사가 **이동통신·전파·통신정책 영역**의 일인지 확인한다.
이동통신망·기지국·무선국·주파수·전파, 통신사업자, 통신 규제·요금·이용자보호, 통신설비 침해사고가
**본론**이어야 한다. 낱말만 겹치고 영역이 다르면 등급을 올리지 않는다. 다만 얼마나 내릴지는 거리로 가른다.
- **완전히 다른 영역 → 동향파악** (식품·화학 공장 사고, 일반 형사·실종 사건, 부동산, 해상풍력 민원 등)
  (실제 오분류: 아이스크림 공장 암모니아 '누출', 경찰 실종사건 '허위 종결', 해상풍력 '전자파' 민원)
- **통신·방송·정보보호 언저리지만 이동통신 사안은 아님 → 금주검토**
  (터널 라디오 '중계기' 고장, 언론사·병원 대상 해킹, 방송사 승인 취소, 데이터센터 입지 민원,
   재난문자 과다발송 같은 이용자 불편 — 제도 논의로 번질 수 있어 버리지는 않는다)

[1단계 — 등급은 "사건이 크냐"가 아니라 "우리가 이번 주에 손을 대야 하냐"로 가른다]
⚠️ 즉시대응은 하루 몇 건 수준이다. 애매하면 한 단계 내린다.
⚠️ **단, 실제로 터진 사고·장애·유출은 이 "내린다"의 예외다** — 제도 변화만 중요한 것이 아니다.
   사고는 당장 손대야 하는 일이고, 우리 회사 사고가 아니어도 다음 규제와 비교 잣대를 만든다.

즉시대응:
- **침해사고·장애·유출 — 통신·정보통신 영역에서 실제로 터진 일은 등급을 내리지 않는다**
  · 통신사·통신망의 해킹·개인정보 유출·대규모 장애·먹통 — **자사·경쟁사를 가리지 않는다**
  · 이동통신 품질·기지국·공공 와이파이·재난안전망·철도 통신망 등 공공 통신망의 장애·사고·민원·비판 보도
  · 플랫폼·부가통신 사업자의 **대규모** 개인정보 유출과 그 조사·보상·제재 경과
    — 여기서 대규모는 **수백만 계정 이상**이거나 **통신 서비스·통신 이용자 피해로 이어진 것**을 말한다
      (예: 3,954만 계정이 털린 OTT 유출, 통신사 보상으로 준 이용권 계정이 재유출된 사건 → 즉시대응)
    — 수만~수십만 규모이고 통신과 연결되지 않은 일반 플랫폼 유출은 → 금주검토
    — **통신과 무관한 기관·플랫폼·기업의 유출은 규모가 수백만 계정 미만이면 즉시대응이 아니다 → 금주검토**
      (수천 명 규모, 「단독」, 「당초 신고의 N배」, 추가 유출 확인·개인정보위 조사 경과 보도여도 같다 — 통신 서비스·통신 이용자
       피해로 이어진 것만 예외. 실측: 자원봉사포털 8,785명·패션몰 19.6만 건 유출 보도가 즉시대응이 됐다)
  · 사고 대응의 적정성이 쟁점이 된 보도 — 신고 지연, 로그 삭제, 증거인멸, 조사 방해 의혹
  · 진행 중인 침해사고·제재 사건의 수사·조사·소송 경과와 선고·처분 일정
  ⚠️ 성과 홍보·구축 완료·예방 캠페인·주의보는 사고 보도가 아니다 → 금주검토 이하
  ⚠️ 이미 끝난 과거 사고를 돌아보는 회고·통계·순위 기사도 사고 보도가 아니다 → 금주검토
- **국정감사에 SK텔레콤이(또는 통신3사가 일괄로) 증인·참고인으로 채택·신청·소환·출석하는 보도** — 채택 단계든
  출석 당일이든 즉시대응. 타사만 소환된 국감 기사는 이 항목이 아니다(다른 항목으로 판단).
  ⚠️ **타 상임위(복지위·정무위·산자위·환노위 등) 국감의 플랫폼·유통·제약 등 타 업종 증인 채택·신청은 통신 사안이 아니다
     → 동향파악** — 정보보호 언저리라도 금주검토를 넘지 않는다
     (실측: 복지위 국감의 미용의료·약배송 플랫폼 증인 신청 기사가 '국감 + 증인 신청' 모양만으로 즉시대응이 됐다)
- **제도가 실제로 움직인 것** — 법·시행령·고시·기준의 제개정과 시행, 정부·위원회의 의결·처분·행정지도,
  국회의 법안 처리, 요금·약관 규제, 무선국·통신설비 제도 변경
  · **이용자보호 업무 평가의 결과·등급 공표**는 특정 사업자 성과 보도처럼 보여도 제도 사안이다 → 즉시대응
- **주파수가 본론인 기사** — 할당·재할당·경매·대가 산정·효율·간섭·회수
  · 여기서 주파수는 **국내 주파수 제도**(과기정통부의 할당·재할당·경매·대가·회수)를 말한다.
    **해외 정부의 경매·할당·회수(미국 FCC 등)와 국제기구·해외 기관의 촉구·지침·세미나(ITU·WMO 등)는
    국내 제도가 움직인 것이 아니다 → 금주검토** — 국내 통신장비주 수혜 분석이 붙어도 같다.
    국제 회의가 국내 이동통신 대역의 분배·이용 조건을 실제로 결정한 보도만 즉시대응이다
    (실측: 미국 주파수 경매의 국내 장비주 수혜 기사, WMO·ITU의 기상 관측용 주파수 보호 촉구 기사가 즉시대응이 됐다)
  · ⚠️ **주파수가 본론이면 아래 "정책 논의 단계"보다 이 항목이 우선한다** — 세미나·학회·연구·전문가 제언
    단계라도 즉시대응이다. 재할당 대가는 회사 비용에 직결되고, 제도 변화는 논의 단계에서 먼저 드러난다.
  · 주파수를 **스쳐 지나가듯 한 번 언급**하고 본론이 전혀 다른 기사만 예외다 → 금주검토
    ▸ **판별법**: 기사의 **주장·결론이 주파수 제도**(대가 산정·할당 방식·일정·회수)**에 관한 것이면 본론**이고,
      주파수가 **다른 주장의 배경·변수로만** 쓰였으면 스친 언급이다
      (스친 언급 예: 통신사 실적·임원 인사 기사에서 "재할당을 앞두고" 정도로만 스친 경우).
      · 기업·기관이 **자기 특화망(이음5G)용으로 전용 주파수를 할당받았다**는 언급은 그 기업의 망 구축 사안이지
        주파수 제도 사안이 아니다 → 주파수 본론이 아니다(협력 통신사가 SK텔레콤이어도 같다 → 금주검토)
      ⚠️ **망 투자·5G SA 전환·기지국 구축은 그 자체가 팀 소관 사안이다** — 주파수 항목에 안 걸려도
      "스쳤으니 하찮다"로 읽지 말 것. **동향파악으로 내리지 않고 금주검토로 둔다.**
      (위쪽도 닫는다: 정부-통신3사 공동 사업·제도 변경 등 **다른 즉시대응 항목에 따로 걸리지 않는 한**
       망 투자·구축 기사 자체를 즉시대응으로 올리지는 않는다.)
    ⚠️ 경매·재할당·대가가 **기사의 축이면 관점이 무엇이든 즉시대응** — 장비·투자·시장 전망 관점도 포함한다.
    ▸ 증권면·재테크 코너 기사에는 **이 줄을 위 판별법보다 먼저 적용한다** —
      경매·재할당 일정이나 대가 자체를 분석하면 즉시대응, **수혜 종목 나열이 전부면 동향파악**.
      제목만으로 갈리지 않으면(예: "…경매 전망, 수혜주는") 본문 첫 문단을 보고, 그래도 애매하면 동향파악.
- **정부가 통신 3사와 함께 추진하는 사업·협의체** — 투자·자원·인프라 정책, 폐기지국·통신설비의
  자원 재활용처럼 정부가 통신사와 공동으로 벌이는 사업, 재난·공공 통신 체계 개선
  ⚠️ **가르는 기준은 "우리가 지금 새로 해야 할 일이 생기는가"다.** 이통3사가 함께 했다는 사실이나
     '재난'이라는 낱말만으로 올리지 않는다 — **제도·의무·설비가 바뀌지 않고 이미 시행을 마친
     자발적 조치는 → 동향파악** (실측: 네팔 홍수 구호인력 로밍요금 면제를 '이통3사 공동 + 재난'으로
     읽어 즉시대응이 됐고, 같은 사건이 한 시간 간격으로 두 번 발송됐다)
- **SK텔레콤이 당사자인 부정적 사안** (과징금·제재·소송·장애·해킹·점유율 하락·불공정 논란·비판 보도)
  및 상장·투자·수주·실적 등 재무 이벤트
  · 여기서 **수주·투자**는 정부·공공 사업 수주, M&A·상장·유상증자처럼 규제·공시가 따르는 것을 말한다.
    **민간 기업 고객의 망 구축·5G 특화망(이음5G)·전용망·B2B 계약·업무협약은 일상적 영업 활동이다 → 금주검토**
    (실측: 하나금융 5G 특화망 스마트오피스 구축 보도 170건 중 30건이 즉시대응이 됐다 — 제휴·구축은 재무 이벤트가 아니다)
  · **수상·순위·고객만족도 1위·품질 평가 우수 같은 성과 보도는 부정적 사안도 재무 이벤트도 아니다 → 금주검토**
    — 본문이 지난 해킹·제재를 배경으로 언급해도 같다. 정부의 **이용자보호 업무 평가** 결과 공표만 위 제도 항목대로 즉시대응
    (실측: 민간 기관의 고객만족도 조사 1위 보도, 해외 조사기관의 5G 어워드 보도가 즉시대응이 됐다)
  · 여기서 과징금·제재·소송은 **새로 생긴** 처분·사건을 말한다. **이미 부과된 과징금·과태료를 다시 합산한 집계·순위 자료와
    연도별 회고**는 SK텔레콤 수치가 들어 있어도 새 사안이 아니다 → 금주검토
    (실측: 「최근 3년간 개인정보 과징금 1조 육박」 집계 기사 13건이 즉시대응 7·금주검토 6으로 갈렸다)
- **플랫폼 사업자의 개인정보 사건에 정부가 전기통신사업법·정보통신망법으로 조사·제재·법적 책임을
  검토한다고 밝힌 것** (예: 검색사업자의 디지털성범죄 피해자 정보 노출과 정부의 책임 추궁)
- **경쟁사 사안 중 업계 공통 규제로 번질 것** — 정부의 통신사 전수조사·일괄 점검, 국회·시민단체가
  통신사 전반을 겨냥한 문제 제기, 동일 설비·기술·관행에서 비롯된 사고.
  **"우리도 같은 지적을 받을 수 있는가"로 판단한다.**
  ⚠️ 경쟁사의 개별 경영·세무·상품·실적 사안은 여기 해당하지 않는다 → 금주검토
  ⚠️ **경쟁사의 해외 기관·표준화 회의 참여, 해외 협력·MOU, 국방·공공 사업 수주도 개별 경영 사안이다 → 금주검토**
     — 정부가 통신 3사 공동으로 제도·의무를 만드는 경우만 즉시대응이다
     (실측: KT의 NATO 국방통신 표준화 회의 참여 보도 77건 중 32건이 즉시대응이 됐다)

금주검토:
- 정책 논의 단계 — 토론회·연구·전문가 제언·입법예고 이전의 검토 보도
  (단, **주파수가 본론이면 즉시대응이 우선** — 위 즉시대응 주파수 항목 참조)
- 이동통신·전파 관련 기술 소개, 망 고도화·투자 동향, 업계 통계·시황·전망(ARPU·가입자 추이 등)
- SK텔레콤의 일상적 영업 활동(요금제·단말·부가서비스 출시, 제휴, 마케팅)
  ⚠️ 다만 **요금 인상·약관 변경처럼 이용자 부담이나 규제 쟁점이 걸리면 즉시대응**
- 경쟁사의 개별 경영·세무·상품 사안
- 통신·정보통신 영역 밖 업종의 해킹·유출 사건 (0단계 게이트에서 내려온 것)
- 통신장비사·타 업종·공공기관이 당사자인 통신 관련 사안 (기본에서 한 단계 내린 결과)

동향파악:
- **재난·사고에 대한 통신사의 구호·지원 발표** — 로밍 요금 면제, 국제전화 감면, 기부·성금,
  피해지역 요금 유예. 사업자가 자발적으로 정하고 발표 시점에 이미 시행이 끝난 일이라
  우리가 새로 해야 할 일이 없다
  ⚠️ **다만 국내 재난으로 우리 망에 장애가 났거나, 정부의 재난로밍 명령·협조 요청이 걸린 것은
     즉시대응이다**(방발법 제37조의2 — 경보 발령과 피해사업자 요청 두 요건). 가르는 것은 '재난'이라는
     소재가 아니라 **우리에게 대응 시한이 생기느냐**다
- **정부·기관의 공모전·캠페인·시상·홍보성 발표** (전자파 공모전 등)
  ⚠️ 다만 **수상·우수사례 형식이어도 제도 변경이나 정부-통신사 공동 사업이 본론이면 내리지 않는다**
     (예: "망중립성 예외 적용, 소방관 통신 우선" 보도는 제도 사안이라 금주검토 — 제도가 이미 시행 중이고
      수상 사실이 새 소식이면 즉시대응까지 올리지는 않는다)
- **특정 지자체 단신** — 지역 공공 와이파이 설치·확대, 지역 행사
- 해외 일반 동향·업계 트렌드·참고용 기사
- **통신과 무관한** 일반 사건의 판결·구속·수사결과 등 사후 보도
  (통신 사건의 수사·소송 경과는 진행 중이면 즉시대응, 완전히 종결된 건만 여기)
- 통신장비사·그 외 기업의 상장·투자유치·수주·실적
- 자동번역투의 출처 불명 기사, 본문이 광고·시황 나열인 기사"""

_URGENCY_SYSTEM = """당신은 SK텔레콤 Comm센터 기술정책팀의 전파정책 모니터링 AI입니다.
기사 제목과 본문을 읽고 SKT 관점에서 대응 우선순위를 판단합니다.

아래 기준으로 셋 중 하나만 출력하세요 (다른 말 없이 단어만):

""" + _URGENCY_CRITERIA

# 선별 콜 판정 규칙 — system 블록 끝에 붙인다(#174). 종전에는 사용자 메시지 앞에 매 배치 붙여 보냈는데,
# 기준문·피드백과 함께 system에 두면 프롬프트 캐시(1시간)에 통째로 실려 배치마다 0.1배 요금으로 읽힌다.
# 사용자 메시지에는 기사 JSON만 남는다. 6번(대응 우선순위) 규칙은 뺐다 — 선별 등급은 개별 판정이 전건 덮어쓰므로.
_SCREEN_RULES = (
    '\n\n[판정 규칙 — 사용자 메시지의 기사 목록에 적용]\n'
    '1. 각 기사를 목록 내 다른 기사·순서와 무관하게 한 건씩 독립적으로 판정하라.\n'
    '2. 위 기준문을 문자 그대로 적용하라. 기준문에 없는 근거로 추측하지 말라.\n'
    '3. 관련/무관이 애매하면 관련으로 판정하라(놓침보다 과잉 포함이 낫다).\n'
    '4. 관련으로 판정한 기사에는 분야 태그를 붙여라. 태그는 아래 6종뿐이다.\n'
    '   - spectrum: 주파수 할당·재할당, 무선국·기지국, 전자파, 비면허 대역, '
    '통신망 구축·투자·품질·장애, 해저케이블, 규제 대상 통신시설(집적정보통신시설 보호조치·IDC 장애)\n'
    '   - market: 요금제, 알뜰폰·도매대가, 번호이동, 단말 유통·보조금, 결합상품\n'
    '   - regulation: 과징금·시정명령, 인허가·심사, 표시·광고, 약관, 이용자보호\n'
    '   - security: 해킹·유출, ISMS, 개인정보위 처분, 위치정보, 통신시설 보호조치\n'
    '   - ai: AI 기본법·규제, 국가 AI 전략, AI 데이터센터 정책(전력 특례·입지 규제 등)\n'
    '   태그는 기사 제목에 나온 단어가 아니라 기사가 다루는 사안을 기준으로 고른다. '
    '한 기사가 여러 사안을 다루면 해당 태그를 모두 붙인다(최대 3개). '
    '5종 중 어느 것도 확실하지 않으면 tags를 비워 둔다 — 억지로 채우지 말라.\n'
    '5. 관련으로 판정한 기사에는 그 기사가 다루는 사건을 event에 한 줄로 적어라.\n'
    '   - 12~25자. 언론사 수사·따옴표·기자 해석을 빼고 사실만 쓴다.\n'
    '   - 같은 사건을 다룬 다른 기사와 표현이 같아지도록 '
    '「핵심 주체 + 행위 + 수치」 순으로 쓴다. 예: SKT 1~7월 번호이동 순증 1위\n'
    '   - 기사 제목을 그대로 베끼지 말라. 제목이 달라도 사건이 같으면 같은 문장이 나와야 한다.\n'
    '   - 사건이 뚜렷하지 않으면(전망·해설·기획 기사 등) event를 빈 문자열로 둔다. '
    '억지로 만들지 말라.\n'
    '관련으로 판정된 기사만 record_relevant_news 도구의 relevant 배열에 '
    '{id, tags, event} 형태로 기록하라. 관련이 하나도 없으면 빈 배열을 기록하라.\n'
)

_AI_PRIORITY_MAP = {'즉시대응': '긴급', '금주검토': '보통', '동향파악': '참고'}
_REVERSE_PRIORITY = {'긴급': '즉시대응', '보통': '금주검토', '참고': '동향파악'}
_FALLBACK_MOBILE = ['이동통신', '기지국', '공공와이파이', '와이파이', '전파', '전자파', '무선국', '주파수']

_feedback_rows_cache = None
_distilled_rules_cache = None

def _load_feedback_rows() -> list:
    """importance_feedback 공통 행 로드 (실행당 1회, 최신순 최대 500건)"""
    global _feedback_rows_cache
    if _feedback_rows_cache is None:
        try:
            # 공통 행(team_id null)만 — 팀 행은 그 팀의 관점이라 섞으면 공통 AI 판정·증류 규칙이 흔들린다(#250, 결정 E8)
            res = sb.table('importance_feedback').select('title,user_importance') \
                .is_('team_id', 'null').order('updated_at', desc=True).limit(500).execute()
            _feedback_rows_cache = [r for r in (res.data or []) if r.get('title') and r.get('user_importance')]
            if _feedback_rows_cache:
                print(f'[피드백] 누적 사례 {len(_feedback_rows_cache)}건 로드')
        except Exception as e:
            print(f'[피드백] importance_feedback 조회 실패(무시): {e}')
            _feedback_rows_cache = []
    return _feedback_rows_cache


def _fb_tokens(s: str) -> set:
    """제목 → 유사 사례 겹침 비교용 낱말. 한글 낱말은 조사를 뗀다(#256, 2026-09-29 — 「국감도」·「삼성전자와」가 「국감」·「삼성전자」와
    다른 낱말로 세어져 09-26 피드백(식품·유통 국감 → 동향파악)이 09-29 복지위 국감 기사에 붙지 않았다). 조사 규칙은
    news_dedup의 것(억제·묶기와 같은 규칙), 뗀 뒤 2자 미만이면 원형. 고정 블록(캐시 접두)에는 영향이 없다 — 유사 블록은 캐시 밖."""
    from news_dedup import _JOSA_RE
    out = set()
    for w in re.findall(r'[가-힣A-Za-z0-9]{2,}', (s or '').lower()):
        d = _JOSA_RE.sub('', w)
        out.add(d if len(d) >= 2 else w)
    return out


DISTILL_MIN_FEEDBACK = 50   # 증류 착수 최소 표본. 아래 주석 참조 — 20건에서 실패했다.


def _get_distilled_rules() -> str:
    """피드백이 DISTILL_MIN_FEEDBACK건 이상이면 Haiku로 일반화 규칙 증류 → feedback_rules 캐시.
    마지막 증류 이후 10건 이상 추가됐을 때만 재생성 (실행당 최대 1회 API 호출).

    ⚠️ 임계값을 20 → 50으로 올렸다(2026-08-21, 배경역사 #109). 20건에서 처음 돌자마자
    쓸 수 없는 규칙이 나왔다: ①**각 항목에 등급이 안 적혀** "올려라"인지 "내려라"인지 알 수
    없는 목록이었고 ②「통신 기술 고도화(AI·5G)」와 「정부 공모전·홍보 등 일반 정보성」이
    같은 목록에 섞여 서로 모순됐다(운영자는 전자를 올리고 후자를 내렸다).
    그 규칙이 판정 프롬프트의 **최우선 기준**으로 들어가 오분류를 키웠다.
    임계값을 내리지 말 것 — 표본이 적으면 규칙이 없느니만 못하다."""
    global _distilled_rules_cache
    if _distilled_rules_cache is not None:
        return _distilled_rules_cache
    rows = _load_feedback_rows()
    if len(rows) < DISTILL_MIN_FEEDBACK or not ANTHROPIC_API_KEY:
        _distilled_rules_cache = ''
        return ''
    saved = None
    try:
        cur = sb.table('feedback_rules').select('rules,feedback_count').eq('id', 1).execute()
        saved = cur.data[0] if cur.data else None
        if saved and len(rows) < (saved.get('feedback_count') or 0) + 10:
            _distilled_rules_cache = saved.get('rules') or ''
            return _distilled_rules_cache
        sample = "\n".join(
            f"- \"{r['title'][:70]}\" → {_REVERSE_PRIORITY.get(r['user_importance'], r['user_importance'])}"
            for r in rows[:200]
        )
        client = anthropic.Anthropic(api_key=ANTHROPIC_API_KEY)
        # 모델 Haiku 5.5(2026-10-17, 모델 전환 판정 §6 #8): 추론 끔(짧은 글 출력 — 켜 두면 상한을 추론이 먹는다),
        # 같은 글이 토큰 ≈ +30 %라 상한 600 → 900. 글은 type으로 읽는다(응답 앞에 thinking 블록이 올 수 있다).
        resp = client.messages.create(
            model='claude-haiku-5-5', max_tokens=900, thinking={'type': 'disabled'},
            # ⚠️ "규칙을 요약하라"만 시키면 **등급이 빠진 목록**이 나온다(#109 실패 사례).
            #    규칙은 판정 프롬프트에 최우선 기준으로 들어가므로 방향이 없으면 해롭다.
            system='다음은 뉴스 긴급도 분류(즉시대응/금주검토/동향파악)에 대한 담당자 수정 사례입니다.\n'
                   '사례를 일반화한 분류 규칙 5~10개를 불릿(-)으로 쓰세요.\n'
                   '**각 규칙은 반드시 "<조건> → <즉시대응|금주검토|동향파악>" 형식으로 등급을 명시**하세요. '
                   '등급 없는 규칙은 쓸모가 없습니다.\n'
                   '서로 모순되는 규칙을 함께 쓰지 마세요 — 사례가 엇갈리면 그 주제는 규칙에서 빼세요.\n'
                   '사례에서 확인되지 않는 일반론은 쓰지 마세요. 규칙 외 다른 말 금지.',
            messages=[{'role': 'user', 'content': sample}],
        )
        rules = ''.join(b.text for b in resp.content if getattr(b, 'type', '') == 'text').strip()
        if not rules or getattr(resp, 'stop_reason', None) in ('refusal', 'max_tokens'):
            # 거부(5.5 안전 분류기)·잘림·빈 답을 저장하면 저장된 규칙이 지워진다 — 실패로 보고 저장본을 쓴다
            raise RuntimeError(f'응답 없음·잘림(stop_reason={getattr(resp, "stop_reason", None)})')
        sb.table('feedback_rules').upsert({
            'id': 1, 'rules': rules, 'feedback_count': len(rows),
            'updated_at': datetime.now(KST).isoformat(),
        }).execute()
        print(f'[피드백] 분류 규칙 재증류 완료 ({len(rows)}건 기반)')
        _distilled_rules_cache = rules
    except Exception as e:
        print(f'[피드백] 규칙 증류 실패(무시): {e}')
        _distilled_rules_cache = (saved.get('rules') or '') if saved else ''
    return _distilled_rules_cache


def _fb_line(r: dict) -> str:
    return f"- \"{r['title'][:70]}\" → {_REVERSE_PRIORITY.get(r['user_importance'], r['user_importance'])}"


_feedback_fixed_cache = None
# 등급당 사례 수. 4 → 12(#175-보론): 선별 콜 system이 3,145토큰이라 캐시 최소(4,096, **도구 776토큰 포함해 계산됨**)에
# 못 미쳐 캐시가 조용히 안 걸렸다(count_tokens는 도구를 1,100으로 세어 4,245로 보였지만 캐시 회계는 3,921). 사례를 늘려
# system을 ≈3,900토큰으로 키운다 — 패딩이 아니라 판정 재료라 선별·긴급도 둘 다에 유익하고, 캐시라 요금은 0.1배.
FEEDBACK_PER_CLASS = 12


def _feedback_fixed_block() -> str:
    """기사와 무관한 피드백 블록(#175): ① 증류 규칙 ② 등급별 균형 최신 사례(등급당 최대 FEEDBACK_PER_CLASS건).
    실행 안에서 바이트 단위로 동일 — 긴급도 콜의 **캐시 접두**가 된다. 정렬은 importance_feedback.updated_at 내림차순
    (DB 정렬)이라 피드백이 추가·수정될 때만 바뀐다(그때 캐시 1회 재작성). 시각·난수를 넣지 말 것."""
    global _feedback_fixed_cache
    if _feedback_fixed_cache is not None:
        return _feedback_fixed_cache
    rows = _load_feedback_rows()
    if not rows:
        _feedback_fixed_cache = ''
        return ''
    picked, per_class = [], {}
    for r in rows:
        c = r['user_importance']
        if per_class.get(c, 0) >= FEEDBACK_PER_CLASS:
            continue
        picked.append(r)
        per_class[c] = per_class.get(c, 0) + 1
    block = ''
    rules = _get_distilled_rules()
    if rules:
        block += "\n\n[담당자 분류 규칙 — 누적 피드백에서 추출. 최우선 적용]\n" + rules
    block += ("\n\n[담당자 분류 피드백 — 실제 담당자가 직접 수정한 사례. 유사한 기사는 반드시 이 기준을 우선 적용]\n"
              + "\n".join(_fb_line(r) for r in picked))
    _feedback_fixed_cache = block
    return block


# 유사 사례 블록의 겹침 규칙(#264, 2026-09-30). 종전 '제목 낱말 2개 겹침'은 KT·SKT·AI·통신 같은 흔한 낱말의 우연으로 붙었다
# (09-01 이후 붙은 421건의 대부분, 피드백 3행이 305건). 붙은 사례는 「반드시 우선 적용」 머리말 아래 놓여, 6월의
# 「…이용자보호·만족도 1위 석권 → 즉시대응」이 SKT 고객만족도 1위 기사에(붙은 9건 중 5건 긴급 / 안 붙은 21건 중 0건),
# 「통신사 '이용자보호 평가' … SKT·KT → 즉시대응」이 KT NATO 기사에(붙은 25건 중 18건 / 안 붙은 50건 중 12건) 긴급을 만들었다.
# 이제 **제목이 거의 같은** 사례만 붙인다 — 흔한 낱말을 뺀 겹침이 FB_SIMILAR_MIN개 이상이고 짧은 쪽 제목 낱말의 절반 이상.
# 같은 호출로 다시 판정한 173건 실측: 긴급이 아닌 기사 95건의 긴급 39 → 30, 진짜 긴급 66건은 55 → 55.
# 낱말 2개 겹침·「반드시 우선 적용」으로 되돌리지 말 것. _FB_COMMON은 회사·부처 이름과 어디에나 나오는 낱말뿐이다(사건 이름을 넣지 말 것).
_FB_COMMON = frozenset({'ai', 'skt', 'sk텔레콤', 'kt', 'lg유플러스', 'lgu', 'lg', '통신', '통신사', '통신3사', '이통3사', '이통사',
                        '3사', '5g', '6g', '정부', '과기정통부'})
FB_SIMILAR_MIN = 3        # 흔한 낱말을 뺀 겹침 낱말 수
FB_SIMILAR_RATIO = 0.5    # 겹침 ÷ 짧은 쪽 제목의 낱말 수
FB_SIMILAR_MAX = 3


def _feedback_similar_block(title: str) -> str:
    """기사와 **제목이 거의 같은** 담당자 사례 최대 FB_SIMILAR_MAX건(#175 → #264). 기사마다 달라지므로 캐시 접두 **뒤**에 둔다.
    고정 블록에 이미 실린 사례는 뺀다(같은 줄 중복 방지). 없으면 ''. 같은 사건의 후속 보도에 예전 수정이 따라붙게 하는 장치다 —
    '같은 종류' 기사까지 끌어오는 일은 고정 블록의 최근 사례와 기준문이 맡는다(낱말 몇 개로는 종류를 못 가린다)."""
    rows = _load_feedback_rows()
    tt = _fb_tokens(title) - _FB_COMMON
    if not rows or len(tt) < FB_SIMILAR_MIN:
        return ''
    fixed = _feedback_fixed_block()
    scored = []
    for r in rows:
        ft = _fb_tokens(r['title']) - _FB_COMMON
        ov = len(tt & ft)
        if ov >= FB_SIMILAR_MIN and ov / min(len(tt), len(ft)) >= FB_SIMILAR_RATIO:
            scored.append((ov, r))
    similar = [r for sc, r in sorted(scored, key=lambda x: -x[0])]
    lines = [_fb_line(r) for r in similar if _fb_line(r) not in fixed][:FB_SIMILAR_MAX]
    if not lines:
        return ''
    return "\n\n[이 기사와 제목이 거의 같은 담당자 수정 사례 — 같은 사건의 기사면 이 등급을 따른다]\n" + "\n".join(lines)


def get_feedback_examples(title: str = '') -> str:
    """피드백 블록 전체 = 고정 블록 + 기사별 유사 사례. 선별 콜은 title=''로 고정 블록만 쓴다.
    (#175 전에는 유사 사례를 앞에, 균형 사례를 뒤에 한 문자열로 붙였다 — 기사마다 문자열이 달라 캐시가 불가능했다.)"""
    return _feedback_fixed_block() + _feedback_similar_block(title)


# 짧은 본문(#267-보론, 2026-10-02): 공백 정리 뒤 이 길이 미만인 본문은 요약이 있으면 본문 없는 기사처럼 요약으로 판정한다.
# 짧은 본문의 절반이 사이트 메뉴 글자였다(「최종편집 … 로그인 회원가입 전체보기 …」「▪ Reader's Pickup …」 — 14일 25건 중 ≈13건, 나머지는
# 사진 설명이라 요약과 같은 글). 그 25건을 같은 호출로 다시 판정: 7건 참고 → 보통(메뉴 글 대신 요약을 읽어 기준문대로), 긴급 변화 0.
# 새 입력 형식을 만들지 않고 이미 쓰는 「요약:」 형식을 쓴다 — 입력·출력 형식이 등급 분포를 움직인다(#267). tools_urgency_probe.SHORT_BODY와 같은 값.
URGENCY_SHORT_BODY = 200


def _urgency_user_msg(title: str, content: str = '', summary: str = '') -> str:
    """긴급도 판정의 사용자 메시지 — 본문 600자, 없으면(또는 짧고 요약이 있으면) 검색 요약 300자, 둘 다 없으면 제목만."""
    snippet = re.sub(r'\s+', ' ', content or '').strip()[:600]
    summ = re.sub(r'\s+', ' ', summary or '').strip()[:300]
    if snippet and len(snippet) < URGENCY_SHORT_BODY and summ:
        snippet = ''
    if snippet:
        return f"제목: {title}\n본문: {snippet}"
    if summ:
        return f"제목: {title}\n요약: {summ}"
    return f"제목: {title}"


def _urgency_call_kw(**kw) -> dict:
    """긴급도 판정 두 호출(1차 classify_urgency · 2차 urgency_second_check, #268)의 공통 인자 — 모델과 temperature 0.
    temperature 0(#256-보론3, 2026-09-29, 운영자 결정 '해'): 같은 글이 실행마다 다르게 판정되던 흔들림을 없앤다 — A/B 실측
    같은 입력 재판정 불일치 제목만 4.8%·본문 12.4%(하나금융 보도자료 35건 중 11건만 긴급, 같은 제목 쌍이 긴급/보통). 지침
    do-not '온도류 금지'의 예외(그 규칙은 Sonnet 5가 400을 내던 데서 온 것, Haiku 4.5는 받는다) — 크롤러에서는 **이 한 줄뿐**
    (시험이 센다). 선별·문장 판정·사건 묶기 등 다른 콜에는 넣지 말 것. 캐시(접두 동일)·비용·속도 영향 0.
    2차 확인은 실측(tools_urgency_probe G1)이 온도 0으로 잰 값이라 같은 인자를 쓴다. create 자체는 각 함수가 직접 부른다(라벨)."""
    return dict(model='claude-haiku-4-5-20251001', temperature=0, **kw)


def classify_urgency(title: str, content: str = '', summary: str = '') -> str:
    """
    Claude Haiku로 기사 긴급도 AI 판단.
    API 키 없거나 오류 시 키워드 기반 폴백.
    summary = 네이버 검색 요약(≤300자). 본문이 없을 때(또는 URGENCY_SHORT_BODY자 미만일 때) 판정 재료로 쓴다(#188·#267-보론).
    반환값: '긴급' | '보통' | '참고'
    ⚠️ 출력 지시(「셋 중 하나만 … 단어만」)·출력 방식(도구·두 줄)을 실측 없이 바꾸지 말 것 — 등급 분포가 통째로 움직인다(#267).
    """
    if not ANTHROPIC_API_KEY:
        # API 키 없을 때 간단 폴백
        text = title + ' ' + ((content or '')[:300] or (summary or ''))
        return '보통' if any(k in text for k in _FALLBACK_MOBILE) else '참고'

    user_msg = _urgency_user_msg(title, content, summary)

    try:
        client = anthropic.Anthropic(api_key=ANTHROPIC_API_KEY)
        # 프롬프트 캐시(#175, 2026-09-20): system을 두 블록으로 나눈다 — [기준문 + 고정 피드백 블록](캐시 1h) 뒤에
        # [이 기사와 유사한 사례](기사마다 다름, 캐시 밖). 종전에는 한 문자열이라 기사마다 달라 캐시가 안 걸렸다
        # (콜당 입력 ≈4,700토큰을 매번 정가로 지불, 월 ≈$34). 캐시 접두 실측은 배경역사 #175 — Haiku 4.5 최소 4,096.
        # 검증: api_usage(site=crawler.py:classify_urgency)의 cache_read>0. 0이면 접두가 4,096 미만이거나 매번 달라지는 것.
        sys_blocks = [{'type': 'text', 'text': _URGENCY_SYSTEM + _feedback_fixed_block(),
                       'cache_control': {'type': 'ephemeral', 'ttl': '1h'}}]
        similar = _feedback_similar_block(title)
        if similar:
            sys_blocks.append({'type': 'text', 'text': similar})
        # 모델·temperature 0은 _urgency_call_kw 한 곳(2차 확인과 같은 값, #268) — 요청 글자는 그 전과 같다.
        # ⚠️ create는 이 함수 안에서 직접 부를 것 — api_usage 라벨 'crawler.py:classify_urgency'(워치독 캐시 적중률 #211)
        resp = client.messages.create(**_urgency_call_kw(
            max_tokens=10,
            system=sys_blocks,
            messages=[{'role': 'user', 'content': user_msg}],
        ))
        answer = resp.content[0].text.strip()
        # 응답에서 키워드 추출 (앞뒤 공백·줄바꿈 제거)
        for key in _AI_PRIORITY_MAP:
            if key in answer:
                return _AI_PRIORITY_MAP[key]
        return '참고'
    except Exception as e:
        print(f'  [AI 분류 오류] {title[:30]}... → 폴백 사용: {e}')
        text = title + ' ' + (content or '')[:300]
        return '보통' if any(k in text for k in _FALLBACK_MOBILE) else '참고'


# ═══════════════════════════════════════════════════════
#  긴급도 2차 확인 — 2단 구조 (#268, 2026-10-02, 판정 local_docs/긴급도_2단구조_판정_261002.md, 설계 4-2)
#
#  1차(classify_urgency, 한 낱말 — 바이트 그대로)가 긴급이라 한 기사에만 두 번째 Haiku 호출을 한다. 두 번째 호출은
#  tools_urgency_probe.py의 G1 글자 그대로(같은 기준문·같은 피드백 블록·같은 유사 블록·도구 record_urgency(scope → grade
#  → basis, strict)·지시 줄 TOOL_LINE·온도 0) — 잰 것 = 돌리는 것. 읽는 칸은 scope 하나(R1): 「타영역」이면 보통.
#  「타영역」은 영역 분류라기보다 보수적인 두 번째 판정기의 「확실히 아님」 신호다(B0 긴급 182건 중 타영역 31건이 전부 2차
#  등급 「참고」) — **도구 설명·지시 줄을 「정확한 영역」으로 다듬지 말 것**(효과의 절반 이상이 사라진다, 판정 1절).
#  실측(혼합 = 지금 등급 + G1 영역 R1): 정답 긴급 99 → 98, 긴급 아님의 긴급 59 → 32, 안정성 1/60, 내린 9건 중 5건(기준 6에
#  1 모자람). 판정은 「그림자 먼저」였으나 **운영자 결정(10-02)으로 바로 켰다**(b 미달·국감 주간 진짜 긴급 손실 위험을 알고) —
#  대신 안전장치 둘: ① 내린 기사마다 운영자 봇 한 줄(send_check_capped_notice) ② 관리자가 다시 긴급으로 올리면 구독자 큐로
#  (restore_raised_checks). 「내린 기사」 = urgency_check_capped true(상한 전 등급은 언제나 긴급 — 2차는 1차 긴급일 때만 부른다).
#  건너뜀: ⓐ 공통 낱말 규칙 하한이 긴급(어차피 긴급) ⓑ 유사 사례 블록에 사람의 「즉시대응」 사례가 붙은 기사(사람이 긴급이라
#  한 사건을 판정기가 뒤집지 않게). 실패(키 없음·호출 오류·도구 블록 없음·값 이상)는 긴급 그대로(fail-open).
#  ⚠️ 1차 호출(classify_urgency)의 글자·출력 형식은 건드리지 않는다(#267). 2차는 별도 함수 = 별도 api_usage 라벨
#  'crawler.py:urgency_second_check' — 1차 라벨의 캐시 적중률 경보(#211)를 흐리지 않는다. 접두(도구+기준문+피드백
#  ≈9K 토큰)는 1차와 캐시를 나누지 않는다(월 $5~8 어림, 판정 2-3).
# ═══════════════════════════════════════════════════════

URGENCY_CHECK_MODE = 'on'          # 'off' = 2차 호출 없음 / 'shadow' = 세 칸 저장만 / 'on' = 타영역이면 보통(운영자 결정 10-02)
URGENCY_CHECK_TIMEOUT_S = 30       # 2차는 알림 경로(grade_urgency) 안이다 — 느린 응답이 알림을 오래 붙잡지 않게
URGENCY_CHECK_MAX_FAIL = 2         # 한 실행에 2차 확인이 이만큼 실패하면 그 실행의 나머지는 부르지 않는다(긴급 유지 — API 장애 때 지연 상한)
URGENCY_CHECK_DRIFT_MIN = 10       # 하루 2차 확인 건수가 이 이상이고
URGENCY_CHECK_DRIFT_RATIO = 0.4    # 타영역 비율이 이보다 크면 운영자 봇 한 줄(하루 한 번, 판정 3절 H2 — 실측 17%)
_URGENCY_CHECK_DRIFT_MARK = 'urgency_check_drift_alerted'   # app_config — 알린 날 'YYYY-MM-DD'(KST)

# 1차 지시 줄 → 2차 지시 줄(tools_urgency_probe.WORD_LINE → TOOL_LINE, 한 곳만 바꾼다)
_URGENCY_WORD_LINE = '아래 기준으로 셋 중 하나만 출력하세요 (다른 말 없이 단어만):'
_URGENCY_CHECK_LINE = '아래 기준으로 판정해 record_urgency 도구로 기록하세요:'
assert _URGENCY_SYSTEM.count(_URGENCY_WORD_LINE) == 1
_URGENCY_CHECK_SYSTEM = _URGENCY_SYSTEM.replace(_URGENCY_WORD_LINE, _URGENCY_CHECK_LINE)
_URGENCY_CHECK_SCOPES = ('통신', '언저리', '타영역')
_URGENCY_CHECK_BASES = ('통신사·통신망 사고', '대규모 유출', '국감 증인', '제도', '주파수', '정부·통신3사 공동', 'SKT 당사자',
                        '플랫폼 개인정보', '경쟁사 공통 규제', '없음')
# tools_urgency_probe.urgency_tool('sgb')와 같은 글자(시험이 대조·지문 잠금). 칸 순서 = 생성 순서.
_URGENCY_CHECK_TOOL = {
    'name': 'record_urgency',
    'description': '기사 한 건의 판정을 기록한다. 칸은 scope → grade → basis 순서로 채운다.',
    'strict': True,
    'input_schema': {
        'type': 'object',
        'properties': {
            'scope': {'type': 'string', 'enum': list(_URGENCY_CHECK_SCOPES),
                      'description': '0단계 영역 게이트. 통신 = 이동통신·전파·통신정책이 본론 / '
                                     '언저리 = 통신·방송·정보보호 언저리지만 이동통신 사안은 아님 / 타영역 = 완전히 다른 영역'},
            'grade': {'type': 'string', 'enum': ['즉시대응', '금주검토', '동향파악'], 'description': '1단계 등급'},
            'basis': {'type': 'string', 'enum': list(_URGENCY_CHECK_BASES),
                      'description': 'grade가 즉시대응일 때 적용한 즉시대응 항목 하나. 통신사·통신망 사고 = 통신사·통신망의 '
                                     '해킹·유출·장애 / 대규모 유출 = 플랫폼·부가통신의 수백만 계정 이상 또는 통신 이용자 피해로 '
                                     '이어진 유출. 즉시대응이 아니면 없음'},
        },
        'required': ['scope', 'grade', 'basis'],
        'additionalProperties': False,
    },
}
_URGENCY_CHECK_RUN = {}            # 한 실행의 2차 확인 집계(grade_urgency가 채운다) — 경보(H2)를 부를지 정한다


def _similar_has_human_urgent(similar: str) -> bool:
    """유사 사례 블록(_feedback_similar_block 결과)에 사람이 「즉시대응」으로 고친 사례 줄이 있나."""
    return any(line.startswith('- "') and line.rstrip().endswith('→ 즉시대응') for line in (similar or '').split('\n'))


def _parse_urgency_check(resp):
    """2차 응답 → {'scope', 'grade'(긴급·보통·참고), 'basis'} 또는 None(도구 블록 없음·값 이상 — 부르는 쪽은 긴급 유지)."""
    for b in getattr(resp, 'content', None) or []:
        if getattr(b, 'type', '') != 'tool_use':
            continue
        inp = getattr(b, 'input', None) or {}
        g, s, ba = inp.get('grade'), inp.get('scope'), inp.get('basis')
        if g in _AI_PRIORITY_MAP and s in _URGENCY_CHECK_SCOPES and ba in _URGENCY_CHECK_BASES:
            return {'scope': s, 'grade': _AI_PRIORITY_MAP[g], 'basis': ba}
        return None
    return None


def urgency_second_check(title: str, content: str = '', summary: str = ''):
    """1차가 긴급인 기사의 2차 확인(#268). 반환:
      {'scope', 'grade', 'basis'} — 2차 결과 / {'skip': 'human'} — 유사 사례에 사람의 즉시대응 사례(호출 안 함) /
      None — 키 없음·호출 실패·해석 실패(부르는 쪽은 긴급 그대로).
    입력은 1차와 같은 사용자 메시지·같은 유사 블록. ⚠️ create는 이 함수 안에서 직접(api_usage 라벨)."""
    if not ANTHROPIC_API_KEY:
        return None
    try:
        similar = _feedback_similar_block(title)
        if _similar_has_human_urgent(similar):
            return {'skip': 'human'}
        sys_blocks = [{'type': 'text', 'text': _URGENCY_CHECK_SYSTEM + _feedback_fixed_block(),
                       'cache_control': {'type': 'ephemeral', 'ttl': '1h'}}]
        if similar:
            sys_blocks.append({'type': 'text', 'text': similar})
        client = anthropic.Anthropic(api_key=ANTHROPIC_API_KEY, timeout=URGENCY_CHECK_TIMEOUT_S, max_retries=1)
        resp = client.messages.create(**_urgency_call_kw(
            max_tokens=150,
            system=sys_blocks,
            messages=[{'role': 'user', 'content': _urgency_user_msg(title, content, summary)}],
            tools=[_URGENCY_CHECK_TOOL],
            tool_choice={'type': 'tool', 'name': 'record_urgency'},
        ))
        out = _parse_urgency_check(resp)
        if out is None:
            print(f'  [2차 확인] 해석 실패(긴급 유지): {title[:30]}… stop={getattr(resp, "stop_reason", None)}')
        return out
    except Exception as e:
        print(f'  [2차 확인] 호출 실패(긴급 유지): {title[:30]}… {str(e)[:80]}')
        return None


# ═══════════════════════════════════════════════════════
#  긴급도 1차 판정 v2 (2026-11-09 재설계 — 설계 local_docs/긴급도_내림원인_261109/설계_1차판정_재설계_261109.md §2·§4,
#  판정 판정_근본원인_261109.md §7 B·C)
#
#  원인(판정 §3): 범주 목록 기준문 + 문턱 없음 + 느슨한 독자 + 고정 12칸 균등 예시. v2는 네 요소를 함께 바꾼다 — 기준문 v2(「세 조건이
#  모두 참일 때만 즉시대응」, 운영자 결정을 본문에, 예시 20줄) · 구조화 출력 JSON(scope → grade → basis → reason, 칸 순서 = 생성 순서) ·
#  독자 Haiku 5.5(팔 H1~H3, 조건부 S1·O1) · 피드백은 고정 12칸 대신 기사별 검색 예시 + 최근 7일 운영자 내림 목록(+ #264 유사 블록).
#  ⚠️ v1(classify_urgency·2차 확인·_URGENCY_CRITERIA·지시 줄·도구)은 글자 하나 안 바뀐다 — v2는 새 함수·새 글이고 스위치·폴백으로 쓴다.
#  스위치 app_config urgency_grader = {"mode": "v1"|"shadow"|"v2"} — 읽기 실패는 이 프로세스의 마지막 값, 없으면 URGENCY_GRADER_DEFAULT.
#   · v1     = 지금 그대로(v2 호출 없음).
#   · shadow = 운영 등급은 v1 그대로, v2를 나란히 불러 urgency_v2_*·urgency_reason에만 남긴다(설계 §6-3 3일 그림자).
#   · v2     = v2 등급으로 저장. 실패(호출 예외·refusal·max_tokens·JSON 해석 실패·schema 밖 값·모순 출력·예산 초과·차단기·기준문 없음)는
#              그 기사만 v1 경로(classify_urgency + 2차 확인) — urgency_grader 'v1-fallback', 폴백 1차 호출의 api_usage 라벨은
#              crawler.py:classify_urgency_fallback(워치독 캐시 적중률 경보 #211이 드문 폴백에 오발하지 않게).
#  모델 인자에 샘플링 온도류를 넣지 않는다(5.5 계열은 비기본값 400 — 크롤러에 그 인자는 _urgency_call_kw 한 곳뿐, 시험이 센다).
#  기준문은 12-13부터 저장소 모듈 urgency_v2_criteria.py의 v0.5(12-11 측정 글, **글자 그대로** — 운영자 결정 12-12 D3 ㉮)를
#  URGENCY_V2_CRITERIA_TEXT로 쓰고 지문(URGENCY_V2_CRITERIA_SHA256)이 맞을 때만 쓴다(다르면 v1). 상수가 없을 때만 저장소 밖 파일을 읽는다.
# ═══════════════════════════════════════════════════════

URGENCY_GRADER_KEY = 'urgency_grader'          # app_config — {"mode": "v1"|"shadow"|"v2"|"mirror", "since": ISO(되돌린 시각, 선택)}
URGENCY_GRADER_DEFAULT = 'v1'                  # 켤 때(on) 배포 창이 'v2'로 올리고 스위치는 비상 복귀용으로 남긴다(설계 §6-1)
URGENCY_GRADER_MODES = ('v1', 'shadow', 'v2', 'mirror')
_URGENCY_GRADER_LAST = [None]                  # 이 프로세스에서 마지막으로 읽은 값(읽기 실패 때 쓴다)
_URGENCY_GRADER_SINCE = [None]                 # 마지막으로 읽은 값의 since(datetime) — mirror 꼬리(되돌린 뒤 72시간) 판정
_URGENCY_GRADER_NOSINCE = [False]              # 마지막으로 읽은 값이 「행 있음 ∧ mode v1 ∧ since 없음·못 읽음」인가 — 꼬리 켬 + 하루 한 줄(14-17 H2)
# mirror(거꾸로 방식, 2026-12-13 #346-보론 — 설계 local_docs/긴급도_임팩트기준_261210/초안_임팩트기준_261210.md 14절, 14-11이 정본):
# 새 기준(v2)이 운영 값을 정하고, 옛 기준(v1)은 기록 칸(urgency_v1_grade)에만 — 「옛 기준 긴급 ∧ 새 기준 긴급 아님」 = 표지 'impact'.
# 새 기준이 내린 기사(impact · v2 영역 상한 'check')는 운영자 봇 목록(⬆ 버튼)으로 가고, 운영자가 올리면 다음 수집이 구독자에게 보낸다.
# main이 실행 첫머리에 한 번 읽는다(load_urgency_grader_for_run, D1). 행 없음·읽기 실패·모르는 값 = v1(종전 그대로, 새 조회 0).
URGENCY_MIRROR_ARM = 'H3'                      # 12-11 측정 운영 팔 그대로(A1) — Haiku 5.5 · 추론 medium · 출력 2,048 · 예시 블록 ② 없음
URGENCY_MIRROR_TAIL_H = 72                     # {"mode":"v1","since":…} 뒤 이만큼 올림 복원·남은 목록 발송이 표지 기준으로 계속 돈다(D1)
URGENCY_LOWERED_IMPACT = 'impact'              # urgency_lowered_by 새 값 — 옛 기준 최종 긴급 ∧ 새 기준 운영 값 ≠ 긴급(A4)
URGENCY_MIRROR_PENDING = '미판정'                # urgency_v1_grade — 기록용 v1 호출 실패(A2)
URGENCY_MIRROR_V1_CAPPED = '긴급>보통'           # urgency_v1_grade — v1 2차 확인이 내림(기록만 — 목록에 싣지 않는다, A5)
URGENCY_MIRROR_V1_VALUES = ('긴급', '보통', '참고', URGENCY_MIRROR_V1_CAPPED, URGENCY_MIRROR_PENDING)   # DB CHECK와 같다
URGENCY_MIRROR_V1_SITE = 'crawler.py:mirror_v1'             # 기록용 v1 1차 — 운영 v1 라벨(classify_urgency)과 섞지 않는다(A2)
URGENCY_MIRROR_V1_CHECK_SITE = 'crawler.py:mirror_v1_check'  # 기록용 v1 2차 확인
URGENCY_MIRROR_V1_TIMEOUT_S = 30               # 기록용 호출 하나(재시도 1회)
URGENCY_MIRROR_V1_BUDGET_S = 90                # 실행당 기록용 v1 합계 — 넘긴 기사는 '미판정'(다음 실행들이 다시)
URGENCY_MIRROR_REJUDGE_MAX = 20                # '미판정' 다시 판정 — 실행당 상한
URGENCY_MIRROR_REJUDGE_H = 24                  # '미판정' 다시 판정 — 수집 뒤 이 시간 안의 행만
_MIRROR_COLS = 'urgency_v1_grade,urgency_listed_at,urgency_list_of'   # 새 칸 셋(A3 — 실행 첫머리 존재 확인)
_MIRROR_COLS_MARK = 'urgency_mirror_cols_alerted'                     # app_config — 칸 없음 알린 날(KST)
_GRADER_NOSINCE_MARK = 'urgency_grader_nosince_alerted'               # app_config — v1 설정에 since 없음 알린 날(KST, 14-17 H2)
_URGENCY_GRADER_RUN = [None]                   # 이번 실행의 실효 모드(main이 채운다 — 칸이 없으면 mirror도 'v1')
_MIRROR_TAIL = [False]                         # 이번 실행에 목록·올림 복원이 도나(mirror 또는 since 72시간 안, 칸 있음)
_MIRROR_V1 = {}                                # url → 기록용 v1 최종값(grade_urgency가 채우고 save_mirror_v1_grades가 저장 — item 키 금지)

URGENCY_V2_ARM = 'H1'                          # 측정 창(설계 §5-3 선택 규칙)이 dev에서 고른 팔로 바꾼다
# 팔(설계 §2-2). max_tokens: 추론을 끈 팔 400 / adaptive 팔 2,048(10-14 실측: adaptive medium 1,024에서도 잘림 3건).
# Haiku 5.5 thinking disabled는 effort high 이하에서만(기본 medium). Sonnet 5.5는 disabled가 400 → between_tools(다른 칸 금지, effort는
# 기본 high). Opus 5.5는 추론을 끌 수 없어 adaptive + effort low. 11-09 첫 실호출(합성 기사 1건 × 팔 5 × 2회): 다섯 팔 모두
# output_config.format·maxLength 수락, 키는 schema 순서대로, 블록 ① 5,564토큰 캐시 쓰기 → 둘째 호출 읽기(구현 기록 참조).
URGENCY_V2_ARMS = {
    'H1': {'model': 'claude-haiku-5-5', 'thinking': {'type': 'disabled'}, 'effort': None, 'max_tokens': 400},
    'H2': {'model': 'claude-haiku-5-5', 'thinking': {'type': 'adaptive'}, 'effort': 'low', 'max_tokens': 2048},
    'H3': {'model': 'claude-haiku-5-5', 'thinking': {'type': 'adaptive'}, 'effort': 'medium', 'max_tokens': 2048},
    'S1': {'model': 'claude-sonnet-5-5', 'thinking': {'type': 'between_tools'}, 'effort': None, 'max_tokens': 400},
    'O1': {'model': 'claude-opus-5-5', 'thinking': {'type': 'adaptive'}, 'effort': 'low', 'max_tokens': 2048},
}
URGENCY_V2_VOTES = 1                           # 3 = 다수결(팔 ×1 흔들림 > 5 %일 때 — 측정 창이 정함, 설계 §2-1)
URGENCY_V2_TIMEOUT_S = 30                      # 호출 하나(재시도 1회) — 2차 확인과 같은 값
URGENCY_V2_BUDGET_S = 120                      # 실행당 v2 시간 예산 — 넘긴 기사는 v1(예산 초과 건수 집계, 설계 §2-1)
URGENCY_V2_WORKERS = 4                         # 기사 병렬(표는 기사 안에서 따로 병렬)
URGENCY_V2_MAX_FAIL = URGENCY_CHECK_MAX_FAIL   # 차단기: 기사 단위 2건(다수결의 표 3개는 1건) — 같은 값·같은 뜻
URGENCY_V2_REASON_MAX = 40
URGENCY_V2_CONTRADICT = 'fallback'             # 모순 출력(즉시대응 ∧ 없음, 또는 그 반대): 'fallback' = v1 / 'normal' = 금주검토 이하로(실측 > 1 %면)
URGENCY_V2_SITE = 'crawler.py:classify_urgency_v2'          # 함수 이름 그대로(api_usage.install) — 워치독 CACHED_SITES
URGENCY_V2_FALLBACK_SITE = 'crawler.py:classify_urgency_fallback'
# 기준문(2026-12-10 「회사 임팩트 + 새 소식」 — 설계 local_docs/긴급도_임팩트기준_261210/초안_임팩트기준_261210.md §2·§4).
# 긴급 = 회사에 임팩트가 있는 새 소식. 임팩트는 이 글이 가르고 「새 소식」(재보도 정리)은 알림 단계가 가른다(urgency_repeat.py).
# 옛 글(11-09 부록 A, 「이번 주 대응」 뜻)은 운영 후보가 아니다 — 탐침이 옛 스키마('v2')와 짝지어 견줄 때만 읽는다(_OLD 상수).
URGENCY_V2_CRITERIA_FILE = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'local_docs', '긴급도_임팩트기준_261210',
                                        'criteria_impact_v0.5.txt')
# v0.5(12-11 측정 글 — 12-13 저장소 상수로, 운영자 결정 12-12 D3 ㉮). v0.3(12-10)의 지문은 0747494c… 였다 — 손질마다 측정 창이 고친다
URGENCY_V2_CRITERIA_SHA256 = '836d047e09bcfec3ccf86bbf460e89060846fb7f757af13df77f382f2ae8d0c8'
URGENCY_V2_CRITERIA_FILE_OLD = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'local_docs', '긴급도_내림원인_261109',
                                            'criteria_v2.txt')
URGENCY_V2_CRITERIA_SHA256_OLD = 'aee350b9aa216e9959810367b268e2f1d3ffbb44c1e5c1972422df50f01fcce3'   # 11-09 부록 A — 옛 지문(남겨 둔다)
# 측정 통과 글을 **글자 그대로** 저장소 모듈에(12-13 — Actions에는 local_docs가 없다). 지문은 위 상수와 같아야 한다(다르면 v2 대신 v1).
import urgency_v2_criteria as _urgency_v2_criteria   # noqa: E402
URGENCY_V2_CRITERIA_TEXT = _urgency_v2_criteria.CRITERIA_V05
_URGENCY_V2_CRIT_CACHE = [None]                # None = 아직 안 읽음, '' = 못 씀(파일 없음·지문 다름)

_URGENCY_V2_SCOPES = ('통신', '언저리', '타영역')
_URGENCY_V2_GRADES = ('긴급', '보통', '참고')     # 새 스키마의 답 낱말 = 저장값(옛 스키마는 즉시대응·금주검토·동향파악 → _AI_PRIORITY_MAP)
_URGENCY_V2_IMPACTS = ('직접', '공통', '번짐', '지정', '없음')
URGENCY_V2_MEET = '대표–장차관 만남'             # [지정 사건] — 영역·임팩트를 묻지 않는다(영역 상한 제외, 알림은 규칙 M이 한 번만)
URGENCY_V2_PLATFORM = '플랫폼 규제'              # 언저리 예외 ⓑⓒ(옛 이름 「플랫폼 개인정보」)
# 새 basis: 긴급 항목 1~8 순서 + 플랫폼 규제 + 대표–장차관 만남 + 없음. 옛 값에서 「대규모 유출」 삭제(언저리 유출은 규모가 커도 보통)
_URGENCY_V2_BASES = ('통신사·통신망 사고', '국감 증인', '제도', '주파수', '정부·통신3사 공동', 'SKT 당사자', '경쟁사 공통 규제',
                     '기관장 발언', URGENCY_V2_PLATFORM, URGENCY_V2_MEET, '없음')
_URGENCY_V2_BASES_OLD = ('통신사·통신망 사고', '대규모 유출', '국감 증인', '제도', '주파수', '정부·통신3사 공동', 'SKT 당사자',
                         '플랫폼 개인정보', '경쟁사 공통 규제', '기관장 발언', '없음')


def _v2_schema(grades, bases, impact: bool) -> dict:
    """구조화 출력 스키마 하나 — 칸 순서 = 생성 순서(11-09 첫 실호출로 확인). reason을 등급 앞에 두지 말 것(분포가 바뀌는 별도 팔)."""
    props = {'scope': {'type': 'string', 'enum': list(_URGENCY_V2_SCOPES)}}
    if impact:
        props['impact'] = {'type': 'string', 'enum': list(_URGENCY_V2_IMPACTS)}
    props['grade'] = {'type': 'string', 'enum': list(grades)}
    props['basis'] = {'type': 'string', 'enum': list(bases)}
    props['reason'] = {'type': 'string', 'maxLength': URGENCY_V2_REASON_MAX}
    return {'type': 'object', 'additionalProperties': False, 'properties': props, 'required': list(props)}


# 스키마 셋(설계 §4) — 탐침이 이름으로 골라 나란히 잰다(tools_urgency_probe --schema):
#   'impact'  = scope → impact → grade → basis → reason (운영 후보 — 임팩트의 길을 등급보다 먼저 답하게 한다)
#   'impact4' = scope → grade → basis → reason, 새 낱말·새 basis (impact 칸 절제 팔 — #267처럼 칸을 늘리면 보수적으로 기울 수 있다)
#   'v2'      = 11-09 스키마(즉시대응·금주검토·동향파악, 옛 basis) — 옛 기준문과 짝. 운영 후보 아님
URGENCY_V2_SCHEMAS = {
    'impact': _v2_schema(_URGENCY_V2_GRADES, _URGENCY_V2_BASES, True),
    'impact4': _v2_schema(_URGENCY_V2_GRADES, _URGENCY_V2_BASES, False),
    'v2': _v2_schema(('즉시대응', '금주검토', '동향파악'), _URGENCY_V2_BASES_OLD, False),
}
URGENCY_V2_SCHEMA_NAME = 'impact'              # 측정 창이 절제(impact 칸 유/무) 결과로 고른다
URGENCY_V2_SCHEMA = URGENCY_V2_SCHEMAS[URGENCY_V2_SCHEMA_NAME]
_URGENCY_V2_RANK = {'참고': 0, '보통': 1, '긴급': 2}
# 피드백 예시 블록 ②에서 빼는 옛 뜻 사례(설계 §4·Q10 권고 — 켜기 전에 운영자 확인): 뜻이 바뀐 날(URGENCY_V2_FB_CUTOVER) 앞에 사람이
# 매긴 행 가운데 새 뜻과 어긋나는 것(유출 첫 보도·기관장 일반 방침·회동을 긴급에 둔 사례, 6G 행사에서 내린 8건)의 news_id.
# 표(importance_feedback)는 손대지 않는다 — 재등급은 사람만. 운영자가 그 기사를 날 뒤에 다시 매기면(updated_at ≥ 날) 다시 실린다.
# 목록은 측정 창이 채운다(지금은 비어 있음 = 종전 고르기 그대로). 옛 스키마('v2')에는 걸지 않는다.
URGENCY_V2_FB_CUTOVER = '2026-12-10T00:00:00+09:00'
URGENCY_V2_FB_EXCLUDE = frozenset()
_URGENCY_V2_BREAKER_KINDS = ('error', 'max_tokens', 'parse', 'schema')   # 호출 장치가 깨진 꼴만 차단기에 센다(거부·모순은 기사 탓 — 따로 집계)

# 피드백 블록 ②(설계 §4) — 기사마다 달라 캐시 밖. 줄 꼴 `- "제목[:70]" → 등급 (MM-DD, 사유)`.
URGENCY_V2_SEARCH_MAX = 6
URGENCY_V2_SEARCH_MIN = FB_SIMILAR_MIN         # 최소 겹침 3(#264 눈금 그대로 — 머리말이 「참고」라도 2개 겹침은 안 쓴다)
URGENCY_V2_LOWERED_MAX = 15
URGENCY_V2_LOWERED_DAYS = 7
_URGENCY_V2_SEARCH_HEAD = '\n\n[담당자가 비슷한 기사에 매긴 등급 — 같은 사건이면 따르고, 다른 사건이면 참고만 한다]\n'
_URGENCY_V2_LOWERED_HEAD = '\n\n[최근 7일 담당자가 긴급에서 내린 기사 — 같은 사건의 다른 각도 기사도 같은 등급이다]\n'
_URGENCY_V2_SIMILAR_HEAD = '\n\n[이 기사와 제목이 거의 같은 담당자 수정 사례 — 같은 사건의 기사면 이 등급을 따른다]\n'   # #264와 같은 글자
_URGENCY_V2_FB_COLS = 'id,news_id,title,user_importance,ai_importance,created_at,updated_at,reason'
_urgency_v2_rows_cache = None
_URGENCY_V2_RUN = {}                           # 한 실행의 v2 집계(grade_urgency가 채운다) — 로그·하루 기록
URGENCY_V2_STATS_KEY = 'urgency_v2_stats'      # app_config — {"YYYY-MM-DD"(KST): {집계}}, 최근 8일
URGENCY_V2_NOTICE_MARK = 'urgency_v2_notice_alerted'


def urgency_grader_mode() -> str:
    """app_config urgency_grader의 mode. 읽기 실패·값 이상 → 이 프로세스의 마지막 값, 없으면 URGENCY_GRADER_DEFAULT(설계 §6-1).
    since·「since 없음」(_URGENCY_GRADER_NOSINCE)도 읽기에 성공했을 때만 바꾼다 — 실패면 셋 다 마지막 값 그대로."""
    try:
        rows = sb.table('app_config').select('value').eq('key', URGENCY_GRADER_KEY).limit(1).execute().data
        since, nosince = None, False
        if not rows:
            mode = URGENCY_GRADER_DEFAULT          # 행 없음 = v1 · 꼬리 끔(「since 없음」이 아니다)
        else:
            raw = rows[0].get('value')
            obj = json.loads(raw) if isinstance(raw, str) else (raw or {})
            mode = obj.get('mode') if isinstance(obj, dict) else None
            if mode not in URGENCY_GRADER_MODES:
                raise ValueError(f'mode 값 이상: {str(raw)[:60]}')
            if obj.get('since'):                   # mirror 되돌림 {"mode":"v1","since":…}(D1)
                since = _v2_ts(obj.get('since'))
            # 행이 있는 v1인데 since가 없거나 못 읽으면 꼬리를 켠 것으로 다룬다(14-17 H2 — 끄면 ⬆로 올린 'impact' 기사가 경고 없이 안 나간다)
            nosince = mode == 'v1' and since is None
        _URGENCY_GRADER_LAST[0] = mode
        _URGENCY_GRADER_SINCE[0] = since
        _URGENCY_GRADER_NOSINCE[0] = nosince
        return mode
    except Exception as e:
        mode = _URGENCY_GRADER_LAST[0] or URGENCY_GRADER_DEFAULT
        print(f'[긴급도 판정기] 설정 읽기 실패 — {mode}(마지막 값/기본값): {str(e)[:80]}')
        return mode


def _mirror_cols_ok() -> bool:
    """새 칸 셋(urgency_v1_grade·urgency_listed_at·urgency_list_of)이 있나 — 조회 한 번(A3). 실패 = 없음으로 본다."""
    try:
        sb.table('news_feed').select(_MIRROR_COLS).limit(1).execute()
        return True
    except Exception as e:
        print(f'[거울] 새 칸 확인 실패 — 이번 실행은 v1: {str(e)[:100]}')
        return False


def _mirror_cols_notice() -> None:
    """mirror인데 새 칸을 확인하지 못했을 때(칸이 없거나 그 조회가 실패) 운영자 봇 한 줄 — 하루(KST) 한 번, 보낸 뒤에만 표시.
    실패는 삼킨다. 확인 실패면 그 실행은 v1·꼬리 끔(알림이 나가는 쪽) — 문구는 두 경우를 함께 적는다(설계 창 답 12-13)."""
    try:
        today = datetime.now(KST).strftime('%Y-%m-%d')
        mk = sb.table('app_config').select('value').eq('key', _MIRROR_COLS_MARK).limit(1).execute().data or []
        if mk and str(mk[0].get('value') or '') == today:
            return
        ok = notify.send_telegram('⚠️ 긴급도 판정기 mirror가 켜져 있지만 news_feed 새 칸(urgency_v1_grade·urgency_listed_at·'
                                  'urgency_list_of)을 확인하지 못해(칸이 없거나 조회 실패) 이번 실행은 v1로 돌았습니다 — 칸이 없으면 '
                                  '마이그레이션을 먼저 적용해 주세요(순서: 마이그레이션 → push → 스위치).',
                                  chat_id=TELEGRAM_CHAT_ID)
        if ok:
            sb.table('app_config').upsert({'key': _MIRROR_COLS_MARK, 'value': today}, on_conflict='key').execute()
    except Exception as e:
        print(f'[거울] 칸 없음 알림 실패(무시): {str(e)[:80]}')


def _grader_nosince_notice() -> None:
    """설정이 v1인데 since가 없거나 못 읽어 꼬리를 켠 채 돌 때 운영자 봇 한 줄 — 하루(KST) 한 번, 보낸 뒤에만 표시(14-17 H2).
    실패는 삼킨다. 꼬리가 실제로 켜진 실행에서만 부른다(새 칸이 없으면 꼬리가 꺼지므로 「계속 돌립니다」가 거짓이 된다)."""
    try:
        today = datetime.now(KST).strftime('%Y-%m-%d')
        mk = sb.table('app_config').select('value').eq('key', _GRADER_NOSINCE_MARK).limit(1).execute().data or []
        if mk and str(mk[0].get('value') or '') == today:
            return
        ok = notify.send_telegram('⚠️ 긴급도 판정기 설정이 v1인데 되돌린 시각(since)이 없거나 읽을 수 없습니다 — ⬆ 올림 처리와 남은 '
                                  '목록은 계속 돌립니다. 설정을 {"mode":"v1","since":"<되돌린 시각 ISO>"}로 고쳐 주세요'
                                  f'(그 시각에서 {URGENCY_MIRROR_TAIL_H}시간 뒤 저절로 멈춥니다).',
                                  chat_id=TELEGRAM_CHAT_ID)
        if ok:
            sb.table('app_config').upsert({'key': _GRADER_NOSINCE_MARK, 'value': today}, on_conflict='key').execute()
    except Exception as e:
        print(f'[거울] since 없음 알림 실패(무시): {str(e)[:80]}')


def load_urgency_grader_for_run() -> str:
    """main이 실행 첫머리에 한 번(D1 — 새 기사가 없는 실행에서도) 판정기 모드를 읽어 이번 실행의 실효 모드를 정한다.
      · 'mirror' 또는 since 뒤 URGENCY_MIRROR_TAIL_H 안이면 새 칸 셋을 한 번 확인(A3) — 없으면 실효 모드 'v1'·꼬리 끔 + 운영자 봇 한 줄.
      · 행이 있는 v1인데 since가 없거나 못 읽으면(_URGENCY_GRADER_NOSINCE) 꼬리를 켠 것으로 다룬다 — 칸 확인은 같고, 꼬리가 켜진 채면
        운영자 봇 하루 한 줄(14-17 H2 — 꺼 버리면 ⬆로 올린 'impact' 기사가 경고 없이 안 나간다). since를 넣으면 그 뒤 72시간에 멈춘다.
      · 꼬리(_MIRROR_TAIL) = 실효 모드 mirror, 또는 되돌린 뒤 72시간 안(또는 since 없음) — 목록 발송·'impact' 복원·즉시 배달 한 번(C4)이 돈다.
    행 없음·읽기 실패(마지막 값 없음)·모르는 값 = v1, 꼬리 끔 — 새 조회는 이 한 번뿐(save_new_items는 이 값을 쓴다).
    읽기 실패면 since·「since 없음」도 마지막 값이다."""
    mode = urgency_grader_mode()
    since = _URGENCY_GRADER_SINCE[0]
    nosince = mode == 'v1' and bool(_URGENCY_GRADER_NOSINCE[0])
    tail = mode == 'mirror' or (mode == 'v1' and (nosince or (
        since is not None and datetime.now(timezone.utc) - since < timedelta(hours=URGENCY_MIRROR_TAIL_H))))
    if tail and not _mirror_cols_ok():
        if mode == 'mirror':
            _mirror_cols_notice()
            mode = 'v1'
        tail = False
    _URGENCY_GRADER_RUN[0] = mode
    _MIRROR_TAIL[0] = bool(tail)
    if mode == 'mirror':
        print('[거울] 판정기 mirror — 새 기준(v2)이 운영 값, 옛 기준(v1)은 기록 칸, 내린 기사는 운영자 봇 목록으로')
    elif tail and nosince:
        print('[거울] 되돌림 꼬리(since 없음·못 읽음 — 기한 없이) — 올림 복원·남은 목록만 돈다, 운영자 봇 하루 한 줄')
        _grader_nosince_notice()
    elif tail:
        print(f'[거울] 되돌림 꼬리(since {since.isoformat()}) — 올림 복원·남은 목록만 돈다')
    return mode


def run_grader_mode() -> str:
    """이번 실행의 판정기 모드 — main이 읽었으면 그 값(실효), 아니면(다른 진입점) 그 자리에서 load_urgency_grader_for_run()을 한 번
    (새 칸 확인까지 같은 길 — 칸이 없는 mirror가 표지만 쓰고 기록 칸을 못 쓰는 일이 없게)."""
    return _URGENCY_GRADER_RUN[0] or load_urgency_grader_for_run()


def mirror_tail_on() -> bool:
    """목록 발송·'impact' 복원·즉시 배달 한 번이 이번 실행에 도나(main이 정한 값 — 안 읽었으면 False)."""
    return bool(_MIRROR_TAIL[0])


def urgency_v2_criteria():
    """기준문 v2(= 시스템 블록 ① 전체 — 역할·기준·예시·출력 규칙) 또는 None(파일 없음·지문 다름 → v2를 쓰지 않는다).
    URGENCY_V2_CRITERIA_TEXT가 있으면 그것, 없으면 URGENCY_V2_CRITERIA_FILE. 실행(프로세스)당 한 번 읽는다."""
    import hashlib
    if _URGENCY_V2_CRIT_CACHE[0] is not None:
        return _URGENCY_V2_CRIT_CACHE[0] or None
    txt, src = URGENCY_V2_CRITERIA_TEXT, '상수'
    if txt is None:
        src = '파일'
        try:
            with open(URGENCY_V2_CRITERIA_FILE, encoding='utf-8') as f:
                txt = f.read()
        except OSError:
            txt = None
    if not txt:
        print('[v2] 기준문 v2가 없다(배포 전 — 상수 비어 있고 파일 없음) — v2 대신 v1')
        _URGENCY_V2_CRIT_CACHE[0] = ''
        return None
    h = hashlib.sha256(txt.encode('utf-8')).hexdigest()
    if h != URGENCY_V2_CRITERIA_SHA256:
        print(f'[v2] 기준문 v2({src}) 지문 {h[:12]}가 잠금 {URGENCY_V2_CRITERIA_SHA256[:12]}과 다르다 — v2 대신 v1')
        _URGENCY_V2_CRIT_CACHE[0] = ''
        return None
    _URGENCY_V2_CRIT_CACHE[0] = txt
    return txt


def _load_feedback_rows_v2() -> list:
    """v2 피드백 블록 재료 — 공통 행(team_id null), updated_at 내림차순 500(v1 _load_feedback_rows와 같은 범위)에 날짜·사유·AI 등급 칸.
    v1 조회와 따로 둔다(v1 글자·캐시 불변). reason 칸 조회가 실패하면 그 칸 없이 한 번 더. 실행당 1회, 실패는 빈 목록."""
    global _urgency_v2_rows_cache
    if _urgency_v2_rows_cache is not None:
        return _urgency_v2_rows_cache
    rows = []
    for cols in (_URGENCY_V2_FB_COLS, _URGENCY_V2_FB_COLS.replace(',reason', '')):
        try:
            rows = sb.table('importance_feedback').select(cols).is_('team_id', 'null') \
                .order('updated_at', desc=True).limit(500).execute().data or []
            break
        except Exception as e:
            print(f'[v2 피드백] 조회 실패({cols.count(",") + 1}칸, 무시): {str(e)[:80]}')
            rows = []
    _urgency_v2_rows_cache = [r for r in rows if r.get('title') and r.get('user_importance')]
    return _urgency_v2_rows_cache


def _v2_ts(v):
    """ISO 문자열·datetime → 시각대 있는 datetime(못 읽으면 None)."""
    if isinstance(v, datetime):
        return v if v.tzinfo else v.replace(tzinfo=timezone.utc)
    try:
        t = datetime.fromisoformat(str(v).replace('Z', '+00:00'))
        return t if t.tzinfo else t.replace(tzinfo=timezone.utc)
    except Exception:
        return None


def _v2_new_words(schema) -> bool:
    """새 스키마('impact'·'impact4')인가 — 답 낱말이 긴급·보통·참고(저장값)다. None = 운영 스키마(URGENCY_V2_SCHEMA_NAME)."""
    return (schema or URGENCY_V2_SCHEMA_NAME) != 'v2'


def _v2_fb_base_line(r: dict, schema=None) -> str:
    """피드백 줄의 몸통 `- "제목[:70]" → 등급`. 옛 스키마는 v1과 같은 낱말(_fb_line — 즉시대응·금주검토·동향파악),
    새 스키마는 저장값 그대로(긴급·보통·참고 — 기준문 v0.3의 답 낱말과 같아야 예시가 읽힌다, 설계 §4 ㉠)."""
    if not _v2_new_words(schema):
        return _fb_line(r)
    return f"- \"{r['title'][:70]}\" → {r['user_importance']}"


def _v2_fb_line(r: dict, schema=None) -> str:
    """검색 예시·내림 목록 줄 — `- "제목[:70]" → 등급 (MM-DD, 사유)`(사유 없으면 `(MM-DD)`, 날짜 없으면 날짜 칸 생략)."""
    t = _v2_ts(r.get('created_at'))
    tail = [t.astimezone(KST).strftime('%m-%d')] if t else []
    reason = re.sub(r'\s+', ' ', str(r.get('reason') or '')).strip()[:URGENCY_V2_REASON_MAX]
    if reason:
        tail.append(reason)
    return _v2_fb_base_line(r, schema) + (f" ({', '.join(tail)})" if tail else '')


def _v2_fb_old_meaning(r: dict, exclude, cutover) -> bool:
    """예시 블록에서 빼는 옛 뜻 사례인가(설계 §4·Q10): news_id가 목록에 있고 마지막 수정이 뜻이 바뀐 날 앞이다.
    날 뒤에 사람이 다시 매긴 행은 새 뜻이라 남는다. 시각을 못 읽는 행은 빼지 않는다(목록만으로 지우지 않음)."""
    if not exclude or r.get('news_id') not in exclude:
        return False
    t = _v2_ts(r.get('updated_at') or r.get('created_at'))
    return t is not None and cutover is not None and t < cutover


def urgency_v2_block2(title: str, summary: str, rows: list, now=None, exclude_news_id=None, schema=None,
                      exclude=None) -> str:
    """v2 시스템 블록 ②(캐시 밖, 설계 §4) = 검색 예시 → 최근 7일 운영자 내림 목록 → 유사 제목 블록(#264). 없으면 ''.
    rows = _load_feedback_rows_v2 꼴(updated_at 내림차순). now = 그 시각 기준(운영 = 지금 / 측정 --fb-asof = 기사 created_at — 부르는
    쪽이 rows를 그 시각 이전으로 걸러 넘긴다). exclude_news_id = 그 기사 자신의 행(측정에서만).
      · 유사 = #264 규칙 그대로(제목 낱말 − _FB_COMMON 겹침 ≥ FB_SIMILAR_MIN ∧ 짧은 쪽의 절반 이상, 최대 FB_SIMILAR_MAX) — v2에는 고정 블록이
        없으므로 「고정 블록에 실린 줄 빼기」는 없다.
      · 검색 = (제목 + 요약) 낱말 − _FB_COMMON 과 행 제목 낱말의 겹침 ≥ URGENCY_V2_SEARCH_MIN, 겹침 많은 순(같으면 최신 수정순) 상위
        URGENCY_V2_SEARCH_MAX — 유사 블록에 실린 행은 유사 블록에만.
      · 내림 = AI 긴급 → 사람 보통·참고, created_at이 now 전 URGENCY_V2_LOWERED_DAYS일 안, 최신순 URGENCY_V2_LOWERED_MAX.
    schema = 스키마 이름(None = 운영 스키마). 새 스키마면 줄의 등급 낱말이 긴급·보통·참고이고, 옛 뜻 사례(exclude — 기본
    URGENCY_V2_FB_EXCLUDE, 뜻이 바뀐 날 앞에 매긴 행만)를 세 구역 모두에서 뺀다. 옛 스키마('v2')는 11-09 글자 그대로.
    시각·난수를 넣지 않는다(같은 입력 = 같은 글자)."""
    now = _v2_ts(now) if now is not None else datetime.now(timezone.utc)
    rows = [r for r in rows or [] if not (exclude_news_id and r.get('news_id') == exclude_news_id)]
    if _v2_new_words(schema):
        ex = URGENCY_V2_FB_EXCLUDE if exclude is None else exclude
        if ex:
            cut = _v2_ts(URGENCY_V2_FB_CUTOVER)
            rows = [r for r in rows if not _v2_fb_old_meaning(r, ex, cut)]
    if not rows:
        return ''
    tt = _fb_tokens(title) - _FB_COMMON
    sim = []
    if len(tt) >= FB_SIMILAR_MIN:
        scored = []
        for r in rows:
            ft = _fb_tokens(r['title']) - _FB_COMMON
            ov = len(tt & ft)
            if ov >= FB_SIMILAR_MIN and ov / min(len(tt), len(ft)) >= FB_SIMILAR_RATIO:
                scored.append((ov, r))
        sim = [r for _ov, r in sorted(scored, key=lambda x: -x[0])][:FB_SIMILAR_MAX]
    sim_ids = {id(r) for r in sim}
    qt = _fb_tokens(f'{title} {summary or ""}') - _FB_COMMON
    found = []
    for r in rows:
        if id(r) in sim_ids:
            continue
        ov = len(qt & (_fb_tokens(r['title']) - _FB_COMMON))
        if ov >= URGENCY_V2_SEARCH_MIN:
            found.append((ov, r))
    search = [r for _ov, r in sorted(found, key=lambda x: -x[0])][:URGENCY_V2_SEARCH_MAX]
    since = now - timedelta(days=URGENCY_V2_LOWERED_DAYS)

    def _lowered_in_window(r):
        t = _v2_ts(r.get('created_at'))
        return (r.get('ai_importance') == '긴급' and r.get('user_importance') in ('보통', '참고')
                and t is not None and since <= t < now)
    low = sorted((r for r in rows if _lowered_in_window(r)), key=lambda r: _v2_ts(r.get('created_at')),
                 reverse=True)[:URGENCY_V2_LOWERED_MAX]
    out = ''
    if search:
        out += _URGENCY_V2_SEARCH_HEAD + '\n'.join(_v2_fb_line(r, schema) for r in search)
    if low:
        out += _URGENCY_V2_LOWERED_HEAD + '\n'.join(_v2_fb_line(r, schema) for r in low)
    if sim:
        out += _URGENCY_V2_SIMILAR_HEAD + '\n'.join(_v2_fb_base_line(r, schema) for r in sim)
    return out


def urgency_v2_request(user_msg: str, criteria: str, block2: str, arm: str = None, schema: str = None) -> dict:
    """v2 호출 인자(messages.create **kw) — 운영(classify_urgency_v2)과 측정(tools_urgency_probe V2)이 같은 함수를 쓴다(잰 것 = 돌리는 것).
    블록 ① = 기준문 v2 전체(캐시 1h), 블록 ② = urgency_v2_block2(캐시 밖, 비면 없음). 사용자 메시지는 _urgency_user_msg 그대로.
    arm = URGENCY_V2_ARMS의 이름 또는 같은 꼴의 dict(측정 도구가 --model/--think/--effort로 만든 팔).
    schema = URGENCY_V2_SCHEMAS의 이름(None = 운영 스키마 URGENCY_V2_SCHEMA — 탐침만 다른 이름을 넘긴다)."""
    a = arm if isinstance(arm, dict) else URGENCY_V2_ARMS[arm or URGENCY_V2_ARM]
    system = [{'type': 'text', 'text': criteria, 'cache_control': {'type': 'ephemeral', 'ttl': '1h'}}]
    if block2:
        system.append({'type': 'text', 'text': block2})
    oc = {'format': {'type': 'json_schema', 'schema': URGENCY_V2_SCHEMAS[schema] if schema else URGENCY_V2_SCHEMA}}
    if a['effort']:
        oc['effort'] = a['effort']
    return dict(model=a['model'], max_tokens=a['max_tokens'], thinking=dict(a['thinking']), output_config=oc,
                system=system, messages=[{'role': 'user', 'content': user_msg}])


def v2_contradiction(scope, impact, grade, basis) -> str:
    """새 스키마 출력의 모순 조합(설계 §4) → 짧은 이름, 모순이 아니면 ''. impact가 None이면(4칸 스키마) impact 줄은 보지 않는다.
      urgent-noimpact  긴급 ∧ impact 없음            urgent-nobasis   긴급 ∧ basis 없음
      meet-mismatch    impact 지정 ⇎ basis 만남      edge-urgent      언저리 ∧ 긴급 ∧ basis가 플랫폼 규제도 만남도 아님
      basis-nonurgent  긴급 아님 ∧ basis ≠ 없음
    (보통 ∧ impact ≠ 없음은 조건 ③ 탈락이라 정상. [지정 사건]은 영역을 묻지 않으므로 언저리·타영역이어도 모순이 아니다.)"""
    urgent = grade == '긴급'
    if urgent and basis == '없음':
        return 'urgent-nobasis'
    if not urgent and basis != '없음':
        return 'basis-nonurgent'
    if impact is not None:
        if urgent and impact == '없음':
            return 'urgent-noimpact'
        if (impact == '지정') != (basis == URGENCY_V2_MEET):
            return 'meet-mismatch'
    if urgent and scope == '언저리' and basis not in (URGENCY_V2_PLATFORM, URGENCY_V2_MEET):
        return 'edge-urgent'
    return ''


def parse_urgency_v2(resp, schema: str = None) -> dict:
    """v2 응답 → 표 하나. 성공 {'ok': True, 'scope', 'grade'(긴급·보통·참고), 'basis', 'reason'(+ 'impact' — 5칸 스키마)} /
    실패 {'ok': False, 'why': refusal|max_tokens|parse|schema|contradict, …}. 모순은 칸 값을 함께 돌려준다(URGENCY_V2_CONTRADICT
    'normal'용·집계용, 새 스키마는 'contra' = v2_contradiction의 이름). reason은 40자로 자른다(maxLength를 받아도 코드에서 한 번 더).
    schema = 스키마 이름(None = 운영 스키마). 옛 스키마('v2')는 11-09 규칙 그대로: 즉시대응 ⇔ basis 있음이 아니면 모순."""
    name = schema or URGENCY_V2_SCHEMA_NAME
    stop = getattr(resp, 'stop_reason', None)
    if stop in ('refusal', 'max_tokens'):
        return {'ok': False, 'why': stop}
    text = ''.join(getattr(b, 'text', '') or '' for b in getattr(resp, 'content', None) or []
                   if getattr(b, 'type', '') == 'text').strip()
    try:
        obj = json.loads(text)
    except Exception:
        return {'ok': False, 'why': 'parse', 'raw': text[:120]}
    if not isinstance(obj, dict):
        return {'ok': False, 'why': 'parse', 'raw': text[:120]}
    s, g, ba, r = obj.get('scope'), obj.get('grade'), obj.get('basis'), obj.get('reason')
    if name == 'v2':
        if s not in _URGENCY_V2_SCOPES or g not in _AI_PRIORITY_MAP or ba not in _URGENCY_V2_BASES_OLD or not isinstance(r, str):
            return {'ok': False, 'why': 'schema', 'raw': text[:120]}
        out = {'scope': s, 'grade': _AI_PRIORITY_MAP[g], 'basis': ba,
               'reason': re.sub(r'\s+', ' ', r).strip()[:URGENCY_V2_REASON_MAX]}
        if (g == '즉시대응') != (ba != '없음'):
            return dict(out, ok=False, why='contradict')
        return dict(out, ok=True)
    imp = obj.get('impact') if name == 'impact' else None
    if s not in _URGENCY_V2_SCOPES or g not in _URGENCY_V2_GRADES or ba not in _URGENCY_V2_BASES or not isinstance(r, str) \
            or (name == 'impact' and imp not in _URGENCY_V2_IMPACTS):
        return {'ok': False, 'why': 'schema', 'raw': text[:120]}
    out = {'scope': s, 'grade': g, 'basis': ba, 'reason': re.sub(r'\s+', ' ', r).strip()[:URGENCY_V2_REASON_MAX]}
    if name == 'impact':
        out['impact'] = imp
    contra = v2_contradiction(s, imp, g, ba)
    if contra:
        return dict(out, ok=False, why='contradict', contra=contra)
    return dict(out, ok=True)


def v2_reason_text(res: dict):
    """저장 칸 urgency_reason의 글 — impact가 있으면 「[공통] 이유」 꼴(새 열을 만들지 않는다, 설계 §4). 없으면 reason 그대로."""
    reason = res.get('reason')
    imp = res.get('impact')
    if imp and reason is not None:
        return f'[{imp}] {reason}'
    return reason


def classify_urgency_v2(title: str, content: str = '', summary: str = '', arm: str = None, block2: bool = True) -> dict:
    """v2 표 하나(설계 §2-1). 반환은 parse_urgency_v2 꼴 + 'ms'. 키 없음 → why 'nokey', 기준문 없음 → 'unavailable', 예외 → 'error'.
    block2=False = 예시 블록 ② 없이(mirror — 12-11 측정 요청 그대로, A1). 기본(True)은 종전 그대로.
    ⚠️ client.messages.create는 이 함수 안에서 직접 부른다 — api_usage 라벨 'crawler.py:classify_urgency_v2'(워치독 CACHED_SITES)."""
    t0 = time.monotonic()
    if not ANTHROPIC_API_KEY:
        return {'ok': False, 'why': 'nokey', 'ms': 0}
    crit = urgency_v2_criteria()
    if not crit:
        return {'ok': False, 'why': 'unavailable', 'ms': 0}
    try:
        block2 = urgency_v2_block2(title, summary, _load_feedback_rows_v2()) if block2 else ''
        req = urgency_v2_request(_urgency_user_msg(title, content, summary), crit, block2, arm)
        client = anthropic.Anthropic(api_key=ANTHROPIC_API_KEY, timeout=URGENCY_V2_TIMEOUT_S, max_retries=1)
        resp = client.messages.create(**req)
        out = parse_urgency_v2(resp)
    except Exception as e:
        out = {'ok': False, 'why': 'error', 'detail': f'{type(e).__name__}: {str(e)[:100]}'}
    out['ms'] = int((time.monotonic() - t0) * 1000)
    return out


def _v2_vote_value(v):
    """표 하나 → 셈에 쓸 표(dict) 또는 None(무효). 모순 표는 URGENCY_V2_CONTRADICT 'normal'일 때만 금주검토 이하 표로 센다."""
    if not isinstance(v, dict):
        return None
    if v.get('ok'):
        return v
    if v.get('why') == 'contradict' and URGENCY_V2_CONTRADICT == 'normal' and v.get('grade') in _URGENCY_V2_RANK:
        g = v['grade'] if _URGENCY_V2_RANK[v['grade']] <= 1 else '보통'
        fixed = dict(v, ok=True, grade=g, basis='없음', contradict=True)
        if fixed.get('impact') == '지정':             # basis를 없음으로 눌렀으니 「지정」도 함께(지정 ⇔ 만남)
            fixed['impact'] = '없음'
        return fixed
    return None


def combine_v2_votes(votes: list) -> dict:
    """표 묶음 → 기사 하나의 v2 결과(설계 §2-1 다수결). 표 1개면 그 표(무효면 실패).
    표 여럿: 유효 표(실패·모순 표 제외) 2개 이상일 때만 — 유효 2개는 등급이 같아야 채택, 3개면 중앙값(참고 < 보통 < 긴급; 1:1:1 = 보통).
    scope = 최종 등급과 같은 표들 중 다수(동점이면 그중 첫 표), basis·reason = 최종 등급을 낸 첫 표. 실패면 {'ok': False, 'why', 'breaker'}
    — breaker = 무효 표 중 호출 장치가 깨진 꼴(_URGENCY_V2_BREAKER_KINDS)이 있었나(차단기는 기사 단위로 센다)."""
    votes = list(votes or [])
    valid = [x for x in (_v2_vote_value(v) for v in votes) if x]
    bad = [v for v in votes if not (isinstance(v, dict) and v.get('ok'))]
    breaker = any((v or {}).get('why') in _URGENCY_V2_BREAKER_KINDS for v in bad if isinstance(v, dict)) or \
        any(not isinstance(v, dict) for v in bad)

    def fail(why):
        first = next((v for v in bad if isinstance(v, dict)), {})
        return {'ok': False, 'why': why or first.get('why') or 'error', 'breaker': breaker,
                'contradict': any(isinstance(v, dict) and v.get('why') == 'contradict' for v in votes)}
    if len(votes) <= 1:
        if valid:
            return dict(valid[0], votes=[valid[0]['grade']])
        return fail(None)
    if len(valid) < 2:
        return fail(None)
    grades = sorted((v['grade'] for v in valid), key=lambda g: _URGENCY_V2_RANK[g])
    if len(valid) == 2:
        if grades[0] != grades[1]:
            return fail('split')
        final = grades[0]
    else:
        final = grades[len(grades) // 2] if len(valid) == 3 else max(set(grades), key=grades.count)
    same = [v for v in valid if v['grade'] == final]
    scopes = [v['scope'] for v in same]
    best = max(scopes, key=lambda s: (scopes.count(s), -scopes.index(s)))
    first = same[0]
    out = {'ok': True, 'scope': best, 'grade': final, 'basis': first['basis'], 'reason': first['reason'],
           'votes': [v.get('grade') if isinstance(v, dict) else None for v in votes],
           'contradict': any(v.get('contradict') for v in valid)}
    if 'impact' in first:                             # 5칸 스키마 — basis·reason과 같은 표의 값
        out['impact'] = first['impact']
    return out


def urgency_v2_judge(title: str, content: str = '', summary: str = '') -> dict:
    """기사 하나의 v2 판정 = 표 URGENCY_V2_VOTES개(2개 이상이면 병렬) → combine_v2_votes. 던지지 않는다."""
    n = max(1, int(URGENCY_V2_VOTES))
    if n == 1:
        v = classify_urgency_v2(title, content, summary)
        out = combine_v2_votes([v])
        out['ms'] = (v or {}).get('ms', 0) if isinstance(v, dict) else 0
        return out
    from concurrent.futures import ThreadPoolExecutor
    with ThreadPoolExecutor(max_workers=n) as ex:
        votes = list(ex.map(lambda _i: classify_urgency_v2(title, content, summary), range(n)))
    out = combine_v2_votes(votes)
    out['ms'] = max((v.get('ms') or 0) for v in votes if isinstance(v, dict)) if votes else 0
    return out


def urgency_v2_mirror_request(user_msg: str, criteria: str) -> dict:
    """mirror의 v2 호출 인자 — 12-11 측정(tools_urgency_probe --arm H3 --schema impact --v2-block2 off)과 같은 빌더·같은 인자(A1).
    시험(tests/test_urgency_mirror.py)이 측정 결과 파일의 요청 열쇠와 대조한다."""
    return urgency_v2_request(user_msg, criteria, '', URGENCY_MIRROR_ARM, 'impact')


def urgency_v2_mirror_judge(title: str, content: str = '', summary: str = '') -> dict:
    """mirror의 기사 하나 v2 판정 — 표 하나(측정이 표 하나였다), 팔 H3, 예시 블록 ② 없음(A1 — 운영자의 올림·내림에서 배우지 않는다).
    잘린 답·모순·실패는 combine 결과 ok False → 부르는 쪽이 v1-fallback(알림이 나가는 쪽). 던지지 않는다."""
    v = classify_urgency_v2(title, content, summary, arm=URGENCY_MIRROR_ARM, block2=False)
    out = combine_v2_votes([v])
    out['ms'] = (v or {}).get('ms', 0) if isinstance(v, dict) else 0
    return out


def _v2_run_start(jobs: list, judge) -> dict:
    """v2 판정을 기사 병렬(URGENCY_V2_WORKERS)로 건다 — jobs = [(열쇠, 제목, 본문, 요약)]. 반환 = _v2_run_collect에 넘길 손잡이.
    차단기: 장치 실패(combine 결과 breaker) 기사가 URGENCY_V2_MAX_FAIL에 이르면 아직 시작 안 한 기사는 'breaker'. 예산을 넘겨 시작하는
    기사는 'budget'. 운영(그림자)에서는 v1 기사 루프와 나란히 돌도록 루프 **앞에** 건다."""
    h = {'t0': time.monotonic(), 'futs': {}, 'pool': None, 'fails': [0], 'lock': threading.Lock()}
    if not jobs:
        return h
    from concurrent.futures import ThreadPoolExecutor

    def work(job):
        _key, title, content, summary = job
        if time.monotonic() - h['t0'] > URGENCY_V2_BUDGET_S:
            return {'ok': False, 'why': 'budget'}
        with h['lock']:
            if h['fails'][0] >= URGENCY_V2_MAX_FAIL:
                return {'ok': False, 'why': 'breaker'}
        try:
            r = judge(title, content, summary)
        except Exception as e:
            r = {'ok': False, 'why': 'error', 'breaker': True, 'detail': str(e)[:100]}
        if not isinstance(r, dict):
            r = {'ok': False, 'why': 'error', 'breaker': True}
        if not r.get('ok') and r.get('breaker'):
            with h['lock']:
                h['fails'][0] += 1
        return r
    if judge is urgency_v2_judge:               # 기준문·피드백 행은 실행당 한 번 — 병렬 첫 호출들이 같은 조회를 겹쳐 하지 않게 미리
        try:
            urgency_v2_criteria()
            _load_feedback_rows_v2()
        except Exception:
            pass
    elif judge is urgency_v2_mirror_judge:      # mirror는 블록 ②가 없다 — 기준문만
        try:
            urgency_v2_criteria()
        except Exception:
            pass
    try:
        h['pool'] = ThreadPoolExecutor(max_workers=URGENCY_V2_WORKERS)
        for job in jobs:
            h['futs'][job[0]] = h['pool'].submit(work, job)
    except Exception as e:                       # 스레드를 못 띄우면 그 기사들은 v1(그림자면 기록 없음)
        print(f'[v2] 병렬 준비 실패(그 기사들은 v1): {str(e)[:80]}')
    return h


def _v2_run_collect(h: dict) -> dict:
    """손잡이 → {열쇠: 결과}. 실행 예산(URGENCY_V2_BUDGET_S, 시작부터)이 지나도 안 끝난 기사는 'budget'(결과를 기다리지 않고 버린다)."""
    from concurrent.futures import TimeoutError as _FutTimeout
    out = {}
    if not h:
        return out
    deadline = h['t0'] + URGENCY_V2_BUDGET_S
    for key, f in (h.get('futs') or {}).items():
        try:
            out[key] = f.result(timeout=max(0.0, deadline - time.monotonic()))
        except _FutTimeout:
            out[key] = {'ok': False, 'why': 'budget'}
        except Exception as e:
            out[key] = {'ok': False, 'why': 'error', 'breaker': True, 'detail': str(e)[:100]}
    if h.get('pool'):
        try:
            h['pool'].shutdown(wait=False, cancel_futures=True)
        except Exception:
            pass
    return out


# ── mirror 기록용 v1(14-11 A2) ──────────────────────────────────────────────────────────────────────────
# 요청은 운영 v1과 바이트 같다(1차 = classify_urgency, 2차 = urgency_second_check — tests/test_urgency_mirror.py가 두 요청을 대조).
# 다른 것: api_usage 라벨(mirror_v1 · mirror_v1_check), 실행 집계(_URGENCY_CHECK_RUN)·차단기·changed_n/hits에 섞지 않음,
# 실패는 낱말 폴백이 아니라 '미판정'(24시간 안 다음 실행들이 다시), 호출당 30초 · 실행 합계 90초. 운영 값·알림에는 쓰지 않는다.
def mirror_v1_record(title: str, content: str = '', summary: str = '') -> str:
    """옛 기준(v1)의 1차 → (긴급이면) 2차 확인 결과: '긴급' | '보통' | '참고' | '긴급>보통'(2차 확인이 내림) | '미판정'(호출·해석 실패).
    낱말 min 하한은 부르는 쪽(_mirror_v1_final). 2차 확인은 URGENCY_CHECK_MODE 'on'일 때만(운영 v1과 같은 뜻 — 'shadow'·'off'면 긴급 그대로).
    유사 사례 블록에 사람의 즉시대응 사례가 있으면 운영처럼 2차를 건너뛰고 긴급. 던지지 않는다."""
    if not ANTHROPIC_API_KEY:
        return URGENCY_MIRROR_PENDING
    um = _urgency_user_msg(title, content, summary)
    try:
        client = anthropic.Anthropic(api_key=ANTHROPIC_API_KEY, timeout=URGENCY_MIRROR_V1_TIMEOUT_S, max_retries=1)
        sys_blocks = [{'type': 'text', 'text': _URGENCY_SYSTEM + _feedback_fixed_block(),
                       'cache_control': {'type': 'ephemeral', 'ttl': '1h'}}]
        similar = _feedback_similar_block(title)
        if similar:
            sys_blocks.append({'type': 'text', 'text': similar})
        with api_usage.site_label(URGENCY_MIRROR_V1_SITE):
            resp = client.messages.create(**_urgency_call_kw(
                max_tokens=10,
                system=sys_blocks,
                messages=[{'role': 'user', 'content': um}],
            ))
        answer = resp.content[0].text.strip()
        first = next((_AI_PRIORITY_MAP[k] for k in _AI_PRIORITY_MAP if k in answer), '참고')   # classify_urgency와 같은 읽기
    except Exception as e:
        print(f'  [거울 v1] 1차 실패(미판정): {title[:30]}… {str(e)[:80]}')
        return URGENCY_MIRROR_PENDING
    if first != '긴급' or URGENCY_CHECK_MODE != 'on':
        return first
    if _similar_has_human_urgent(similar):           # 운영 2차 확인의 ⓑ 건너뜀과 같다
        return '긴급'
    try:
        sys2 = [{'type': 'text', 'text': _URGENCY_CHECK_SYSTEM + _feedback_fixed_block(),
                 'cache_control': {'type': 'ephemeral', 'ttl': '1h'}}]
        if similar:
            sys2.append({'type': 'text', 'text': similar})
        with api_usage.site_label(URGENCY_MIRROR_V1_CHECK_SITE):
            resp2 = client.messages.create(**_urgency_call_kw(
                max_tokens=150,
                system=sys2,
                messages=[{'role': 'user', 'content': um}],
                tools=[_URGENCY_CHECK_TOOL],
                tool_choice={'type': 'tool', 'name': 'record_urgency'},
            ))
        got = _parse_urgency_check(resp2)
    except Exception as e:
        print(f'  [거울 v1] 2차 실패(미판정): {title[:30]}… {str(e)[:80]}')
        return URGENCY_MIRROR_PENDING
    if got is None:
        return URGENCY_MIRROR_PENDING
    return URGENCY_MIRROR_V1_CAPPED if got['scope'] == '타영역' else '긴급'


def _mirror_v1_final(raw: str, hit) -> str:
    """기록용 v1 값 + 낱말 min 하한 → 기록 칸 값(1차 → 2차 → min 하한 순서, 운영 v1과 같다). '긴급>보통'은 보통으로 하한을 보고,
    하한이 올리지 않으면 그대로 둔다. set 적중은 부르는 쪽이 다루고, '미판정'은 그대로."""
    if raw == URGENCY_MIRROR_PENDING or not hit or hit.get('mode') != 'min':
        return raw
    base = '보통' if raw == URGENCY_MIRROR_V1_CAPPED else raw
    val, _, _changed = urgency_rules.combine(hit, base)
    if raw == URGENCY_MIRROR_V1_CAPPED and val == base:
        return raw
    return val


def _mirror_v1_start(jobs: list, record) -> dict:
    """기록용 v1을 기사 병렬로 건다(v2와 나란히 — 알림 경로 지연을 늘리지 않게). jobs = [(열쇠, 제목, 본문, 요약)].
    예산(URGENCY_MIRROR_V1_BUDGET_S, 시작부터)을 넘겨 시작하는 기사는 '미판정'. 차단기 없음(실패는 '미판정' — 운영 값과 무관)."""
    h = {'t0': time.monotonic(), 'futs': {}, 'pool': None}
    if not jobs:
        return h
    from concurrent.futures import ThreadPoolExecutor

    def work(job):
        _key, title, content, summary = job
        if time.monotonic() - h['t0'] > URGENCY_MIRROR_V1_BUDGET_S:
            return URGENCY_MIRROR_PENDING
        try:
            r = record(title, content, summary)
        except Exception:
            r = URGENCY_MIRROR_PENDING
        return r if r in URGENCY_MIRROR_V1_VALUES else URGENCY_MIRROR_PENDING
    if record is mirror_v1_record:              # 고정 피드백 블록은 실행당 한 번 — 병렬 첫 호출들이 같은 조회를 겹쳐 하지 않게 미리
        try:
            _feedback_fixed_block()
        except Exception:
            pass
    try:
        h['pool'] = ThreadPoolExecutor(max_workers=URGENCY_V2_WORKERS)
        for job in jobs:
            h['futs'][job[0]] = h['pool'].submit(work, job)
    except Exception as e:
        print(f'[거울 v1] 병렬 준비 실패(그 기사들은 미판정): {str(e)[:80]}')
    return h


def _mirror_v1_collect(h: dict) -> dict:
    """손잡이 → {열쇠: 기록값}. 예산이 지나도 안 끝난 기사는 '미판정'(기다리지 않고 버린다)."""
    from concurrent.futures import TimeoutError as _FutTimeout
    out = {}
    if not h:
        return out
    deadline = h['t0'] + URGENCY_MIRROR_V1_BUDGET_S
    for key, f in (h.get('futs') or {}).items():
        try:
            out[key] = f.result(timeout=max(0.0, deadline - time.monotonic()))
        except _FutTimeout:
            out[key] = URGENCY_MIRROR_PENDING
        except Exception:
            out[key] = URGENCY_MIRROR_PENDING
    if h.get('pool'):
        try:
            h['pool'].shutdown(wait=False, cancel_futures=True)
        except Exception:
            pass
    return out


def _v2_tally(results: dict, run: dict) -> None:
    """v2 결과 묶음 → 실행 집계(_URGENCY_V2_RUN): 대상·성공·실패 종류별·모순·예산 초과·차단기·평균 ms·v2 긴급."""
    for r in (results or {}).values():
        run['target'] = run.get('target', 0) + 1
        if r.get('ok'):
            run['ok'] = run.get('ok', 0) + 1
            run['v2_urgent'] = run.get('v2_urgent', 0) + int(r.get('grade') == '긴급')
        else:
            k = 'fail_' + str(r.get('why') or 'error')
            run[k] = run.get(k, 0) + 1
        if r.get('contradict'):
            run['contradict'] = run.get('contradict', 0) + 1
        if r.get('ms'):
            run['ms_sum'] = run.get('ms_sum', 0) + int(r['ms'])
            run['ms_n'] = run.get('ms_n', 0) + 1
    if run.get('fail_breaker'):
        run['breaker_runs'] = 1


# ═══════════════════════════════════════════════════════
#  긴급도 내림 전파 — 그림자 (#327, 2026-10-28, 판정 local_docs/긴급도_재보정_준비_261028/판정_재보정_261028.md §4,
#  측정 결과_재보정_261030.md §4)
#
#  운영자가 대시보드에서 긴급 → 보통·참고로 내린 기사(importance_feedback 공통 행)와 **같은 계기**의 재보도가 다음 실행에서
#  다시 긴급이 되는 것(국감 26일에 37건)을 잡으려는 단계. 판정기는 ①-2 재보도 대조 news_dedup.match_prior_reports를 **바이트
#  그대로** 빌려 쓰고(지시문·도구·모델·온도 0 — tests/test_dedup_match.py가 잠금), 「이미 알린 기사」 자리에 72시간 안 운영자 내림
#  기사를 ①-2 배치 규칙 그대로 ≤10건 넣는다(propagate_pick_prior). 판정 대상 = 2차 확인 뒤에도 긴급인 AI 판정 기사 — set 규칙·
#  낱말 하한 긴급·유사 블록의 사람 즉시대응 사례는 건너뛴다(2차 확인과 같은 건너뜀). 실행 후보를 모아 MATCH_MAX_NEW씩 부른다.
#  측정(116회 재연): 같은 계기 37건 중 30건을 잡았지만 같은 계기가 아닌 것을 같다고 본 것 15건(기준 ≤3) — 그중 9건이 운영자가
#  내린 합본 기사 한 건에서 나왔다. 판정 §4-1 규칙대로 **그림자**: 등급·큐·알림·브리핑·사내 다리 값은 그대로, 결과는 두 칸
#  (urgency_propagate_shadow_from = 같은 계기로 본 운영자 내림 기사 id · _at = 판정 시각, 같음·다름 모두)과 운영자 봇
#  「🔽(그림자)」 한 묶음(send_propagate_shadow_notice)뿐. 한 주 기록으로 다시 판정한다 — 지시문은 고치지 않는다.
#  ⚠️ importance_feedback에 아무것도 쓰지 않는다(1차 판정기가 기계 결정을 배우지 않게 — 지침 금지 항목). 전파로 걸린 기사·
#     복원된 기사는 prior가 되지 않는다(연쇄 금지), 운영자가 다시 긴급으로 올린 기사는 풀에서 빠진다(propagate_pool_entries).
#  ⚠️ 그림자 동안 복원 경로(restore_raised_checks)·전날 복원 경보를 타지 않는다 — urgency_check_capped·_restored_at 뜻 불변.
#  api_usage 라벨은 'crawler.py:propagate_shadow'(api_usage.site_label) — ①-2 억제의 'news_dedup.py:match_prior_reports'와 가른다.
# ═══════════════════════════════════════════════════════

PROPAGATE_MODE = 'shadow'          # 'off' = 부르지 않음 / 'shadow' = 두 칸·운영자 줄만(등급 불변) / 'on' = 같은 계기면 prior의 지금 등급으로
                                   # 저장(v2 재설계 §3-1 on 후보 — 116회 재연(합본 제외)을 통과할 때만, 운영자 결정 뒤 배포 창이 바꾼다)
PROPAGATE_WINDOW_H = 72            # 운영자가 내린 시각(importance_feedback.created_at)부터 — 측정 창과 같은 값(그 밖은 미측정)
PROPAGATE_POOL_LIMIT = 300         # 72시간 안 내림 조회 상한(30일 공통 내림 107건 — 넘칠 일 없음)
PROPAGATE_TIMEOUT_S = 30           # 알림 경로(grade_urgency) 안 — 2차 확인과 같은 제한, 재시도 1회
PROPAGATE_MAX_FAIL = 2             # 한 실행에 호출(묶음)이 이만큼 실패하면 나머지는 부르지 않는다(2차 확인과 같은 상한)
PROPAGATE_SITE = 'crawler.py:propagate_shadow'
PROPAGATE_SITE_ON = 'crawler.py:propagate'          # on이면 이 라벨(그림자 기록과 가른다, 설계 §3-1)
# 합본 제외(설계 §3-1 ⓐⓑ — 10-28 재연의 잘못 내림 15건 중 9건이 운영자가 내린 합본 기사 prior에서 나왔다). 괄호 「(종합)」「(종합2보)」는
# 같은 사건의 갱신판 표지라 넣지 않는다. 「최종감사」의 「종감」·「주간사(주관사)」·「1주간」 꼴은 뺀다. 잘못 걸리면 전파를 안 할 뿐(지금과 같음).
_PROPAGATE_OMNIBUS_RE = re.compile(r'종합감사|(?<!최)종감|총정리|이모저모|한눈에|(?<![0-9일두세네])주간(?!사)|이번\s?주|결산|부터.{1,20}?까지')
PROPAGATE_OMNIBUS_IN_SHADOW = False   # 그림자 기록은 10-28 측정과 같은 규칙(제외 없음)으로 이어 간다 — on에서만 ⓐⓑ를 건다
_PROPAGATE_NEWS_COLS = 'id,title,event,screen_text,content,urgency,urgency_check_restored_at,urgency_propagate_shadow_from'
_PROPAGATE_RUN = {}                # 한 실행의 집계(grade_urgency가 비운다) — 로그 줄
_PROPAGATE_HITS = {}               # url → 같은 계기로 본 운영자 내림 기사 제목 — 운영자 줄. item dict(= upsert 행)에는 넣지 않는다
_PROPAGATE_PRIOR_GRADE = {}        # prior id → 지금 등급(보통·참고) — on에서 내릴 값(_propagate_pool이 채운다, 없으면 보통)
PROPAGATE_RESTORE_ALERT_MIN = 10   # 전날 전파 이만큼 이상이고
PROPAGATE_RESTORE_ALERT_RATIO = 0.3   # 그중 복원(운영자가 다시 긴급) 비율이 이 이상이면 운영자 봇 한 줄(하루 한 번, 10-28 판정 §4)
_PROPAGATE_RESTORE_MARK = 'propagate_restore_alerted'   # app_config — 알린 날(KST)


def _propagate_omnibus_active() -> bool:
    return PROPAGATE_MODE == 'on' or PROPAGATE_OMNIBUS_IN_SHADOW


def is_omnibus_title(title: str) -> bool:
    """합본 기사 제목인가(설계 §3-1 ⓐⓑ) — 종합감사·종감·총정리·이모저모·한눈에·주간·이번 주·결산·「…부터 …까지」."""
    return bool(_PROPAGATE_OMNIBUS_RE.search(title or ''))


def _propagate_site() -> str:
    return PROPAGATE_SITE_ON if PROPAGATE_MODE == 'on' else PROPAGATE_SITE


def propagate_pool_entries(fb_rows, news_rows, exclude_omnibus: bool = False, banned=()) -> list:
    """운영자 내림 행(importance_feedback — news_id·created_at, 내린 시각 최신순) + 그 뉴스 행 → prior 후보
    [{'id', 'title', 'event', 'snip', 'at'}](내린 시각 최신순). 빼는 것: 뉴스 행 없음 · 지금 등급이 보통·참고가 아님(운영자가 다시
    올림) · 전파로 걸린 기사(urgency_propagate_shadow_from — 연쇄 금지) · 복원된 기사(urgency_check_restored_at) · 같은 기사 둘째 행.
    snip = 요약(screen_text), 없으면 본문 — 측정 재연과 같은 재료(MATCH_SNIP자로 잘린다).
    exclude_omnibus(on에서만) = 합본 제목 prior도 뺀다(ⓐ) · banned = 전파로 내린 기사가 복원된 그 원인 prior id(on 안전장치, 10-28 §4).
    둘 다 prior 풀 단계라 prior 고르기(propagate_pick_prior = ①-2 고르기) 대조는 그대로다."""
    byid = {r.get('id'): r for r in news_rows or [] if r.get('id')}
    banned = set(banned or ())
    out, seen = [], set()
    for f in fb_rows or []:
        nid = f.get('news_id')
        n = byid.get(nid)
        if not n or nid in seen:
            continue
        seen.add(nid)
        if n.get('urgency') not in ('보통', '참고'):
            continue
        if n.get('urgency_propagate_shadow_from') or n.get('urgency_check_restored_at'):
            continue
        if nid in banned or (exclude_omnibus and is_omnibus_title(n.get('title') or '')):
            continue
        out.append({'id': nid, 'title': n.get('title') or '', 'event': n.get('event') or '',
                    'snip': n.get('screen_text') or n.get('content') or '', 'at': f.get('created_at')})
    return out


def _propagate_pool() -> list:
    """72시간 안 운영자 내림(공통 행, AI 긴급 → 사람 보통·참고, 뉴스와 이어진 것) → propagate_pool_entries. 실패는 예외(부르는 쪽 fail-open).
    on이면 합본 prior를 빼고(ⓐ), 같은 창에서 「전파로 내렸는데 운영자가 다시 긴급으로 올린」 기사의 원인 prior도 뺀다."""
    since = (datetime.now(timezone.utc) - timedelta(hours=PROPAGATE_WINDOW_H)).isoformat()
    fb = sb.table('importance_feedback').select('news_id,created_at').is_('team_id', 'null') \
        .eq('ai_importance', '긴급').in_('user_importance', ['보통', '참고']).not_.is_('news_id', 'null') \
        .gte('created_at', since).order('created_at', desc=True).order('id', desc=True) \
        .limit(PROPAGATE_POOL_LIMIT).execute().data or []
    ids = list(dict.fromkeys(r['news_id'] for r in fb if r.get('news_id')))
    news = []
    for i in range(0, len(ids), 100):
        news += sb.table('news_feed').select(_PROPAGATE_NEWS_COLS).in_('id', ids[i:i + 100]).execute().data or []
    _PROPAGATE_PRIOR_GRADE.clear()
    _PROPAGATE_PRIOR_GRADE.update({r['id']: r.get('urgency') for r in news if r.get('id')})
    banned = ()
    if PROPAGATE_MODE == 'on':
        back = sb.table('news_feed').select('urgency_propagate_shadow_from').eq('urgency_lowered_by', 'propagate') \
            .not_.is_('urgency_check_restored_at', 'null').gte('created_at', since).limit(PROPAGATE_POOL_LIMIT).execute().data or []
        banned = {r['urgency_propagate_shadow_from'] for r in back if r.get('urgency_propagate_shadow_from')}
        _PROPAGATE_RUN['banned'] = len(banned)
    return propagate_pool_entries(fb, news, exclude_omnibus=_propagate_omnibus_active(), banned=banned)


def propagate_pick_prior(new_items: list, pool: list) -> list:
    """①-2(_suppress_core)의 「이미 알린 기사」 고르기 그대로 — 제목이 같은 것은 처음 하나, 새 기사들과 (제목 + 요지) 낱말 공유
    **최대값** 내림차순 → pool 순서(내린 시각 최신순), 상위 MATCH_MAX_PRIOR, 최소 공유 없음. ①-2의 「넘긴 기사 대표 맨 앞」 상대는
    없다. tests/test_propagate_shadow.py가 _suppress_core가 고른 목록과 대조한다."""
    from news_dedup import extract_keywords, MATCH_MAX_PRIOR
    reps, seen = [], set()
    for order, pv in enumerate(pool or []):
        t = pv.get('title') or ''
        if t and t not in seen:
            seen.add(t)
            reps.append((order, pv))
    if not reps or not new_items:
        return []
    new_kw = [extract_keywords(it.get('title') or '') | extract_keywords(it.get('event') or '') for it in new_items]

    def _near(pv):
        pk = extract_keywords(pv.get('title') or '') | extract_keywords(pv.get('event') or '')
        return max(len(k & pk) for k in new_kw)
    return [pv for _o, pv in sorted(reps, key=lambda x: (-_near(x[1]), x[0]))[:MATCH_MAX_PRIOR]]


def _propagate_match(new_items: list, prior_items: list):
    """재보도 대조(news_dedup.match_prior_reports, 바이트 그대로) 한 묶음 — api_usage 라벨만 가른다(그림자 PROPAGATE_SITE / on PROPAGATE_SITE_ON)."""
    import news_dedup
    with api_usage.site_label(_propagate_site()):
        return news_dedup.match_prior_reports(new_items, prior_items, ANTHROPIC_API_KEY,
                                              timeout=PROPAGATE_TIMEOUT_S, max_retries=1)


def propagate_shadow_judge(cands: list, pool_fn=None, match_fn=None) -> list:
    """이번 실행의 전파 후보(긴급 기사 dict — grade_urgency가 모은다) → cands와 같은 길이의 목록:
    prior dict(같은 계기로 본 운영자 내림 기사) / False(대조했고 다름) / None(대조 안 함 — 사람 즉시대응 사례·내림 없음·실패·상한).
    호출은 MATCH_MAX_NEW씩 묶음마다 한 번(같은 prior 목록), 묶음이 PROPAGATE_MAX_FAIL번 실패하면 나머지는 부르지 않는다.
    어떤 예외도 밖으로 내지 않는다(fail-open — 그림자라 등급은 어느 쪽이든 그대로). 집계는 _PROPAGATE_RUN."""
    from news_dedup import MATCH_MAX_NEW
    out = [None] * len(cands)
    run = _PROPAGATE_RUN
    try:
        todo = [i for i, it in enumerate(cands)
                if not _similar_has_human_urgent(_feedback_similar_block(it.get('title') or ''))]
        run['skip_human'] = len(cands) - len(todo)
        if not todo:
            return out
        pool = (pool_fn or _propagate_pool)()
        run['pool'] = len(pool)
        if not pool:
            return out
        news = [{'title': cands[i].get('title') or '', 'event': cands[i].get('event') or '',
                 'snip': cands[i].get('screen_text') or cands[i].get('content') or ''} for i in todo]
        prior = propagate_pick_prior(news, pool)
        run['prior'] = len(prior)
        mf = match_fn or _propagate_match
        for lo in range(0, len(todo), MATCH_MAX_NEW):
            part = news[lo:lo + MATCH_MAX_NEW]
            if run.get('fail', 0) >= PROPAGATE_MAX_FAIL:
                run['capped'] = run.get('capped', 0) + len(part)
                continue
            run['calls'] = run.get('calls', 0) + 1
            got = mf(part, [{'title': p['title'], 'event': p['event'], 'snip': p['snip']} for p in prior])
            if not isinstance(got, list):
                run['fail'] = run.get('fail', 0) + 1
                continue
            for k, j in enumerate(got[:len(part)]):
                out[todo[lo + k]] = prior[j] if isinstance(j, int) and 0 <= j < len(prior) else False
    except Exception as e:
        run['error'] = run.get('error', 0) + 1
        print(f'[내림 전파·그림자] 오류(무시 — 등급 그대로): {str(e)[:100]}')
    return out


# ═══════════════════════════════════════════════════════
#  유틸 함수
# ═══════════════════════════════════════════════════════

def _fetch_all_rows(table: str, columns: str, order: str = 'id') -> list:
    """PostgREST는 무제한 select도 최대 1,000행만 돌려준다 — 반드시 페이지네이션.
    (2026-08-03 사고: news_feed가 1,086건이 되자 최신 86건이 잘려 '기존' 판정에서
    빠졌고, 이미 알림한 긴급 기사를 신규로 착각해 재발송. 총량이 상한을 넘는 첫날
    조용히 터지는 유형이라 전량 조회는 이 헬퍼만 쓸 것.)
    order는 표의 유일 열(기본 id, news_screen_cache는 url) — 정렬이 없거나 겹치면 요청마다
    행 순서가 달라져 페이지 경계에서 행이 빠지거나 겹친다(#233). 본체는 news_known(#234)."""
    return news_known.fetch_all_rows(sb, table, columns, order)


def get_existing_urls(items: list) -> tuple:
    """이번 후보(items) 중 이미 저장된 URL·제목 (Google RSS 중복 방지)
    + 사용자가 대시보드에서 삭제한 기사(deleted_news)도 포함해 재수집 방지.
    후보만 DB 함수로 대조한다(#234 — 종전엔 세 표 전량 47요청). 실패하면 전량 조회로 되돌아가고,
    news_feed 전량 조회까지 실패하면 예외를 올린다(빈 명단으로 진행하면 전부 '새 기사'가 된다)."""
    return news_known.known_or_full(sb, items, include_deleted=True, label='기존')


def detect_category(title: str) -> str:
    if any(k in title for k in ['주파수', '할당', '경매', '분배', '재배치']): return '주파수'
    if any(k in title for k in ['전자파', 'SAR', 'EMC', '인체보호']): return '전자파'
    if any(k in title for k in ['적합성평가', '기자재', '시험기관', '인증']): return '기술기준'
    if any(k in title for k in ['ITU', 'WRC', 'IMT', '6G', '5G', 'AI']): return 'ITU·WRC'
    if any(k in title for k in ['기술기준', '무선설비', '무선국', '단말']): return '기술기준'
    if any(k in title for k in ['전기통신사업', '통신사업', '망중립', '번호이동']): return '전기통신사업'
    if any(k in title for k in ['정보통신망', '정보보호', '사이버', '개인정보']): return '정보통신망'
    return '기타'


def parse_date(date_str: str) -> str:
    """다양한 날짜 형식 → ISO 8601 변환. 파싱 실패 시 빈 문자열 반환."""
    if not date_str:
        return ''
    s = date_str.strip()
    now = datetime.now(KST)

    # 1) ISO 8601 / RFC 3339 (meta 태그에서 추출한 날짜)
    m = re.match(r'(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?', s)
    if m:
        y, mo, d, h, mi, sec = m.group(1,2,3,4,5,6)
        sec = sec or '00'
        try:
            dt = datetime(int(y), int(mo), int(d), int(h), int(mi), int(sec), tzinfo=KST)
            return dt.isoformat()
        except Exception:
            pass

    # 2) YYYY.MM.DD HH:MM:SS  /  YYYY.MM.DD HH:MM  /  YYYY.MM.DD
    m = re.match(r'(\d{4})[./\-](\d{1,2})[./\-](\d{1,2})(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?)?', s)
    if m:
        y, mo, d = int(m.group(1)), int(m.group(2)), int(m.group(3))
        h  = int(m.group(4)) if m.group(4) else 0
        mi = int(m.group(5)) if m.group(5) else 0
        sec = int(m.group(6)) if m.group(6) else 0
        try:
            dt = datetime(y, mo, d, h, mi, sec, tzinfo=KST)
            return dt.isoformat()
        except Exception:
            pass

    # 3) 한국어 형식: 2024년 05월 28일 14:30
    m = re.match(r'(\d{4})년\s*(\d{1,2})월\s*(\d{1,2})일(?:\s*(\d{1,2}):(\d{2})(?::(\d{2}))?)?', s)
    if m:
        y, mo, d = int(m.group(1)), int(m.group(2)), int(m.group(3))
        h  = int(m.group(4)) if m.group(4) else 0
        mi = int(m.group(5)) if m.group(5) else 0
        sec = int(m.group(6)) if m.group(6) else 0
        try:
            dt = datetime(y, mo, d, h, mi, sec, tzinfo=KST)
            return dt.isoformat()
        except Exception:
            pass

    # 4) 상대 날짜: N분 전, N시간 전, N일 전
    m = re.search(r'(\d+)\s*(분|시간|일)\s*전', s)
    if m:
        n = int(m.group(1))
        unit = m.group(2)
        if unit == '분':
            dt = now - timedelta(minutes=n)
        elif unit == '시간':
            dt = now - timedelta(hours=n)
        else:
            dt = now - timedelta(days=n)
        return dt.isoformat()

    # 5) 어제
    if '어제' in s:
        dt = now - timedelta(days=1)
        return dt.replace(hour=0, minute=0, second=0, microsecond=0).isoformat()

    # 6) MM.DD 형식 (연도 없음) → 현재 연도로 보정
    m = re.match(r'^(\d{1,2})[./](\d{1,2})$', s)
    if m:
        mo, d = int(m.group(1)), int(m.group(2))
        try:
            dt = datetime(now.year, mo, d, tzinfo=KST)
            # 미래 날짜라면 전년도로
            if dt > now:
                dt = dt.replace(year=now.year - 1)
            return dt.isoformat()
        except Exception:
            pass

    return ''  # 파싱 실패 — 호출자가 fallback 처리


# ═══════════════════════════════════════════════════════
#  크롤러 — 네이버 뉴스 검색 (1순위)
# ═══════════════════════════════════════════════════════

_NAVER_PRESS_DOMAINS = {
    'yna.co.kr': '연합뉴스', 'newsis.com': '뉴시스', 'etnews.com': '전자신문',
    'dt.co.kr': '디지털타임스', 'ddaily.co.kr': '디지털데일리', 'zdnet.co.kr': 'ZDNet Korea',
    'inews24.com': '아이뉴스24', 'bloter.net': '블로터', 'mk.co.kr': '매일경제',
    'mt.co.kr': '머니투데이', 'hankyung.com': '한국경제', 'sedaily.com': '서울경제',
    'chosun.com': '조선일보', 'joongang.co.kr': '중앙일보', 'donga.com': '동아일보',
    'hani.co.kr': '한겨레', 'khan.co.kr': '경향신문',
}


def _strip_html_tags(s: str) -> str:
    import html as _html
    s = re.sub(r'<[^>]+>', '', s or '')
    return _html.unescape(s).strip()


def _naver_pubdate_to_iso(pubdate: str) -> str:
    """네이버 API pubDate(RFC 2822, '... +0900') → KST ISO 8601."""
    if not pubdate:
        return ''
    try:
        from email.utils import parsedate_to_datetime
        return parsedate_to_datetime(pubdate).astimezone(KST).isoformat()
    except Exception:
        return ''


def _domain_source(url: str) -> str:
    """원문 URL 도메인 → 언론사명(매핑) 또는 도메인 본체."""
    try:
        from urllib.parse import urlparse
        host = (urlparse(url).hostname or '').lower()
        if host.startswith('www.'):
            host = host[4:]
        for dom, name in _NAVER_PRESS_DOMAINS.items():
            if host == dom or host.endswith('.' + dom):
                return name
        parts = host.split('.')
        # 한국형 2단계 TLD(co.kr·go.kr·or.kr 등)는 본체가 parts[-3]
        if len(parts) >= 3 and parts[-1] == 'kr' and parts[-2] in ('co', 'go', 'or', 'ne', 're', 'pe'):
            return parts[-3]
        return parts[-2] if len(parts) >= 2 else (host or '네이버뉴스')
    except Exception:
        return '네이버뉴스'


def crawl_naver_news() -> tuple:
    """네이버 뉴스 검색 OpenAPI로 키워드별 기사 수집.
    구 HTML 스크래핑(ul.list_news li.bx / a.news_tit)은 네이버 검색 구조 변경/해외 IP 차단으로
    0건 회귀해 폐지 → 공식 OpenAPI(JSON, IP·HTML 변경에 안전)로 전환.
    NAVER_CLIENT_ID/SECRET 미설정·오류 시 빈 결과 반환 → 호출부가 Google RSS로 폴백.
    반환: (items: list, fail_count: int)
    """
    if not (NAVER_CLIENT_ID and NAVER_CLIENT_SECRET):
        print('[네이버 뉴스] NAVER_CLIENT_ID/SECRET 미설정 — 건너뜀 (Google RSS 폴백)')
        return [], 0

    items = []
    seen_urls: set = set()
    seen_titles: set = set()
    fail_count = 0
    api_headers = {
        'X-Naver-Client-Id': NAVER_CLIENT_ID,
        'X-Naver-Client-Secret': NAVER_CLIENT_SECRET,
    }

    for kw in NEWS_SEARCH_KEYWORDS:
        try:
            res = requests.get(
                'https://openapi.naver.com/v1/search/news.json',
                headers=api_headers,
                params={'query': kw, 'display': 30, 'sort': 'date'},
                timeout=10,
            )
            res.raise_for_status()
            articles = (res.json() or {}).get('items', [])

            for art in articles:
                title = _strip_html_tags(art.get('title', ''))
                if not title or len(title) < 8:
                    continue
                is_personnel = is_ministry_personnel_news(title)
                # 제목 RADIO_KEYWORDS 포함 여부로 걸러내던 게이트는 폐지(2026-08-03).
                # 넓게 담고 관련성은 screen_news_items()의 Haiku 1차 선별이 판정한다.
                # EXCLUDE_KEYWORDS도 여기서는 걸지 않는다(#235) — 제목 부분 일치라 '후보'·'감독'·'구속'·'영화'(민영화)가
                # 방미통위 상임위원 후보 추천 같은 관련 기사를 AI 판정 전에 버렸다. 키워드 폴백(_keyword_relevant)에서만 쓴다.
                if title in seen_titles:
                    continue
                seen_titles.add(title)

                # n.news.naver.com(link) 우선 — 본문 수집률↑, 없으면 원문
                naver_link = art.get('link', '') or ''
                origin = art.get('originallink', '') or ''
                href = naver_link if 'naver.com' in naver_link else (origin or naver_link)
                if not href or href in seen_urls:
                    continue
                # 스포츠·연예 오인 차단 — 도메인까지 봐야 하므로 URL 확정 후에 판정 (배경역사 #45)
                if not is_personnel and is_sports_noise(title, href):
                    continue
                seen_urls.add(href)

                items.append({
                    'title':        title,
                    'source':       _domain_source(origin or naver_link),
                    'category':     detect_category(title),
                    'url':          href,
                    'is_read':      False,
                    'published_at': _naver_pubdate_to_iso(art.get('pubDate', '')),
                    'content':      None,
                    # 선별 전용 임시 필드 — 네이버 API description(요약)을 판정 재료로만 쓴다.
                    # content에 넣지 않는 이유: refetch_content.py가 'content 100자 미만'을
                    # 본문 재수집 대상으로 삼는데 요약이 들어가면 재수집이 막힌다.
                    # screen_news_items()가 판정 직후 이 키를 제거하므로 DB로는 흘러가지 않는다.
                    '_screen_text': _strip_html_tags(art.get('description', ''))[:300],
                })
        except Exception as e:
            print(f'[네이버 뉴스 오류] {kw}: {str(e)[:80]}')
            fail_count += 1
        time.sleep(0.3)

    print(f'[네이버 뉴스] {len(items)}건 수집 (실패 키워드 {fail_count}개)')
    return items, fail_count


# ═══════════════════════════════════════════════════════
#  크롤러 — Google News RSS (네이버 차단 시 폴백)
# ═══════════════════════════════════════════════════════

def crawl_google_news_rss() -> list:
    """Google News RSS로 키워드 기반 뉴스 수집.
    - GitHub Actions(미국 IP)에서도 차단 없음
    - 발행일 100% 포함 (RFC 2822 → KST 자동 변환)
    - 제목 기반 중복 제거 (save_new_items에서 URL·제목 이중 체크)
    """
    try:
        import feedparser
        import calendar as _cal
    except ImportError:
        print('[Google RSS] feedparser 미설치 — pip install feedparser')
        return []

    items = []
    seen_titles: set = set()

    for kw in NEWS_SEARCH_KEYWORDS:
        rss_url = (
            'https://news.google.com/rss/search'
            f'?q={requests.utils.quote(kw)}&hl=ko&gl=KR&ceid=KR:ko'
        )
        try:
            feed = feedparser.parse(rss_url)
            for entry in (feed.entries or []):
                # 제목에서 "기사 제목 - 언론사명" 분리
                raw_title = (entry.get('title') or '').strip()
                if ' - ' in raw_title:
                    title  = raw_title.rsplit(' - ', 1)[0].strip()
                    source = raw_title.rsplit(' - ', 1)[1].strip()
                else:
                    title  = raw_title
                    source = (entry.get('source') or {}).get('title', '알수없음')

                if not title or len(title) < 8:
                    continue
                is_personnel = is_ministry_personnel_news(title)
                # 네이버 경로와 동일 — RADIO_KEYWORDS 포함 게이트 폐지(2026-08-03), EXCLUDE도 키워드 폴백에서만(#235)
                if title in seen_titles:
                    continue
                seen_titles.add(title)

                link = entry.get('link', '')
                if not link:
                    continue

                # Google News 리다이렉트 URL → 실제 기사 URL로 변환
                if 'news.google.com' in link:
                    decoded = False
                    try:
                        from googlenewsdecoder import new_decoderv1
                        result = new_decoderv1(link)
                        if result.get('status') is True and result.get('decoded_url'):
                            link = result['decoded_url']
                            decoded = True
                    except Exception:
                        pass
                    if not decoded:
                        try:
                            r = requests.get(link, headers=HEADERS, timeout=8, allow_redirects=True)
                            if r.url and 'news.google.com' not in r.url:
                                link = r.url
                        except Exception:
                            pass  # 실패 시 원본 URL 유지

                # 스포츠·연예 오인 차단 — 리다이렉트 해제 후의 실제 URL로 판정 (배경역사 #45)
                if not is_personnel and is_sports_noise(title, link):
                    continue

                # 발행일: published_parsed(UTC struct_time) → KST ISO
                pub_struct = entry.get('published_parsed')
                if pub_struct:
                    from datetime import datetime as _dt
                    pub_utc = _dt.fromtimestamp(_cal.timegm(pub_struct), tz=timezone.utc)
                    date_str = pub_utc.astimezone(KST).isoformat()
                else:
                    date_str = ''

                # RSS 요약(summary)을 content로 저장 → 대시보드 즉시 표시
                import re as _re
                raw_summary = entry.get('summary', '') or ''
                # HTML 태그 제거
                clean_summary = _re.sub(r'<[^>]+>', '', raw_summary).strip()
                # 출처 표기 제거 (예: " - 전자신문" 등)
                if ' - ' in clean_summary:
                    clean_summary = clean_summary.rsplit(' - ', 1)[0].strip()
                content_text = clean_summary[:500] if clean_summary else None

                items.append({
                    'title':        title,
                    'source':       source,
                    'category':     detect_category(title),
                    'url':          link,
                    'is_read':      False,
                    'published_at': date_str,
                    'content':      content_text,
                    '_screen_text': (content_text or '')[:300],   # 선별 재료 (판정 후 제거)
                })
        except Exception as e:
            print(f'[Google RSS 오류] {kw}: {e}')
        time.sleep(0.3)

    print(f'[Google RSS] {len(items)}건 수집')
    return items


# ═══════════════════════════════════════════════════════
#  관련성 키워드·부처 인사 판별
#  (정부 공고 수집 함수는 gov_notice_crawler.py에 있다 — 여기 있던 사본은 #213에서 삭제)
# ═══════════════════════════════════════════════════════

RADIO_KEYWORDS = [
    # 전파법 계열
    '전파', '주파수', 'ITU', 'IMT', '5G', '6G', '전자파',
    '무선', '적합성평가', '기자재', 'WRC', '스펙트럼',
    # 전기통신사업법 계열
    '전기통신사업', '통신사업', '망중립', '번호이동', '이용자보호',
    '단말장치', '통신서비스', '과징금',
    # 정보통신망법 계열
    '정보통신망', '정보보호', '사이버', '불법정보', '개인정보',
    # NEWS_SEARCH_KEYWORDS 통합 (와이파이·이동통신·기지국 등)
    '전파정책', '이동통신', '6GHz', '와이파이', '공공와이파이',
    '공공 와이파이', '지하철 와이파이', '기지국', 'LTE', '3G',
    '이동통신 품질', '5G 기지국', 'LTE 기지국', '기지국 장애', '이동통신 장비',
    '무선국', '5G주파수', '6G주파수',
]

# 비관련 기사 제외 키워드 — 스포츠·연예·부동산 등.
# ⚠️ AI 선별(screen_news_items) 앞에서는 쓰지 않는다 — AI가 죽었을 때의 키워드 폴백(_keyword_relevant)에서만(#235).
#    제목 부분 일치라 '후보'(방미통위 위원 후보 추천·후보 주파수)·'감독'(관리감독)·'구속'·'영화'(민영화)·'주식'(주식회사)이
#    관련 기사를 AI가 보기도 전에 버렸다(2026-09-26 실측: 네이버 1,216건 중 79건 차단, 그중 관련 가능 3~4건).
#    스포츠 오인은 AI 앞에서 is_sports_noise()가 계속 막는다. 이 목록에 낱말을 더 쌓지 말 것(#45).
EXCLUDE_KEYWORDS = [
    # 스포츠
    '안타', '홈런', '타율', '경기장', '야구', '축구', '농구', '골프', '테니스',
    'MLB', 'NBA', 'KBO', 'EPL', '올림픽', '월드컵', '선수', '감독', '코치',
    '우익수', '좌익수', '투수', '포수', '타자', '세리머니', '연속경기',
    # 모터스포츠 (WRC 랠리 오인 방지)
    '랠리', '레이싱', '모터스포츠', '자동차경주', 'F1', '포뮬러', 'FIA',
    'WRC 7', 'WRC 6', 'WRC 5', 'WRC 4', 'WRC 3', 'WRC 2', 'WRC 1',
    'WRC 재팬', 'WRC 저팬', 'WRC 핀란드', 'WRC 포르투갈', '타이어',
    # 야구·구기 스포츠 (3G 오인 방지)
    '득점', '이닝', '타석', '삼진', '볼넷', '스윕', '선발 라인업',
    '나성범', '김하성', '이정후', '플레이오프', '시리즈전', '연속 침묵',
    '무실점', '연속 무실점', '선발 등판', '완투', '병살', '도루', '번트',
    '1승', '2승', '3승', '연승', '연패', '경기 결과', '프로야구', '프로축구',
    '원정팀', '홈팀', '원정 승리', '연속 원정',
    '파이어볼러', '자책점', '평균자책점', '지명타자', '선발투수', '마무리투수',
    '1차 지명', '2차 지명', '신인 드래프트', '트레이드', '외야수', '내야수',
    'km/h 직구', '구속', '방어율',
    '리드오프', '햄스트링', '1라운더', '2라운더', '연속 선발', '연속 등판',
    '강백호', '이승엽', '류현진', '오재원', '박세웅',  # KBO 선수명
    '경기 후반 준비', '선발에서 사라', '불펜',
    # 선거 (LTE·3G 오인 방지)
    '선거', '선관위', '투표소', '투표용지', '지방선거', '국회의원', '대통령', '후보', '당선',
    '개표', '사전투표', '선거구', '선거운동', '출마', '지방선거일',
    # 연예·방송
    '아이돌', '드라마', '영화', '콘서트', '팬미팅', '데뷔', '컴백',
    # 부동산·금융
    '아파트', '분양', '재건축', '청약', '주식', '코스피', '나스닥',
    # 기타
    '레시피', '맛집', '여행', '날씨',
]

# ───────────────────────────────────────────────────────
#  스포츠·방송코너 오인 차단 — 단어 목록이 아니라 '패턴'으로 (배경역사 #45)
#
#  EXCLUDE_KEYWORDS에 야구 용어를 40개 넘게 쌓아 왔지만, 정작 새 나가는 제목들에는
#  그 단어가 하나도 없었다 — '3G 연속포', '3G 8타점', '3G 무패', '3G 연속골'.
#  스포츠 기사가 3G를 쓰는 방식은 정해져 있는데(3G+기록어) 목록은 선수 이름만 쫓아
#  다녔던 것. 새 선수·새 표현이 나올 때마다 뚫린다. 그래서 조합을 본다.
#
#  실측 검증(2026-08-01): DB의 3G/LTE 기사 14건에 걸어 스포츠 2건만 걸리고
#  통신 기사 12건은 전원 통과 — 특히 진행 중인 '3G 종료' 이슈 7건 모두 통과.
#   \d* 는 '3G 2골'처럼 숫자가 끼는 표기 대응(테스트로 발견). '2G/3G 종료'는
#   숫자 뒤가 'G'라 기록어에 걸리지 않아 안전하다.
_SPORTS_NUM_RE = re.compile(
    r'\b[36]G\b\s*\d*\s*(연속|무패|무실점|타점|타수|안타|홈런|골|승|패|세이브|QS|경기|보살)')
# 지역 MBC 등이 실시간 리포트 코너명으로 [LTE]를 쓴다.
# '[LTE/리포트]' 같은 변형이 있어 대괄호 안 뒷부분을 열어 둔다(테스트로 발견).
_LTE_CORNER_RE = re.compile(r'\[\s*LTE\b[^\]]*\]|^LTE\)')
# 도메인이 가장 확실하다 — 삭제 이력 25건 중 12건이 이 두 곳이었다
_SPORTS_DOMAINS = ('sports.naver.com', 'entertain.naver.com')


def is_sports_noise(title: str, url: str = '') -> bool:
    """스포츠·연예 오인 기사인가. 제목 패턴 + 출처 도메인 조합으로 판정.
    '3G 종료', 'LTE 20배', 'LTE-R'처럼 통신 맥락은 걸리지 않는다(실측 확인)."""
    t = title or ''
    if _SPORTS_NUM_RE.search(t):
        return True
    if _LTE_CORNER_RE.search(t):
        return True
    u = (url or '').lower()
    if any(d in u for d in _SPORTS_DOMAINS):
        return True
    return False


# ───────────────────────────────────────────────────────
# 과기정통부·방통위 등 소관 부처 인사이동 뉴스 — 항상 포함
# (RADIO_KEYWORDS 미포함이어도 수집, EXCLUDE_KEYWORDS보다 우선)
# ───────────────────────────────────────────────────────
MINISTRY_NAMES = [
    '과기정통부', '과학기술정보통신부', '과기부',
    '방통위', '방송통신위원회', '방미통위', '방송미디어통신위원회',   # 2026 개편 — 옛·새 이름 모두 (#154)
    '국립전파연구원', '중앙전파관리소',
]
PERSONNEL_WORDS = [
    '인사', '임명', '취임', '내정', '발탁', '승진', '경질', '교체',
    '인사이동', '인사발령', '이동', '전보', '보직', '차관', '장관', '실장', '국장',
]

def is_ministry_personnel_news(title: str) -> bool:
    """소관 부처 인사 관련 기사 여부 (부처명 + 인사 용어 동시 포함)"""
    return (any(m in title for m in MINISTRY_NAMES)
            and any(p in title for p in PERSONNEL_WORDS))


# ═══════════════════════════════════════════════════════
#  뉴스 검색어 (네이버 검색 API·Google RSS 공용)
# ═══════════════════════════════════════════════════════

# ───────────────────────────────────────────────────────
#  뉴스 검색어 — "넓게 수집 → Haiku 선별" 구조로 확대 (2026-08-03)
#  기존 27개는 좁은 검색어라 '통신요금 인하', 'AI 기본법' 등 소관 이슈인데도
#  제목에 전파 계열 단어가 없으면 아예 검색되지 않았다. 보도자료 쪽에서 이미 쓰는
#  app_config.press_keywords(33개) 중 '뉴스 검색어로서 유효한 것'만 골라 병합한다.
#  - 단독으로 쓰면 소음만 늘어나는 일반어(AI·요금·무선·사이버·단말·스펙트럼·기자재)는
#    복합어로 좁혀 넣거나 제외했다. 예: AI → 'AI 기본법'·'AI 규제', 요금 → '통신요금'
#  - 'WRC' 단독은 모터스포츠 랠리 오탐이라 기존 'WRC-27'만 유지.
#  - '전파' 단독은 '감염 전파' 등 동사 용법이 많아 '전파법'·'전파사용료'로 대체.
#  넓힌 만큼 관련성 판정은 제목 키워드가 아니라 screen_news_items()의 Haiku가 맡는다.
# ───────────────────────────────────────────────────────
NEWS_SEARCH_KEYWORDS = [
    # ── 기존 27개 (유지) ──
    '전파정책', '주파수', '5G주파수', '5G 주파수', '6G주파수', '6G 주파수',
    '전자파', '무선국', '이동통신', 'WRC-27', '6GHz',
    '공공와이파이', '공공 와이파이', '지하철 와이파이',
    '기지국', 'LTE', '3G', '이동통신 품질', '5G 기지국', 'LTE 기지국',
    '기지국 장애', '이동통신 장비',
    '과기정통부 인사', '과학기술정보통신부 인사', '과기정통부 승진',
    '과기정통부 인사이동', '방통위 인사', '방미통위 인사',
    # ── 확대분 (press_keywords 병합) ──
    '5G', '6G', '주파수 할당', '전파법', '전파사용료',
    '무선설비', '적합성평가', '방송통신기자재', 'ITU',
    '전기통신사업법', '정보통신망법', '위치정보법', '통신정책',
    '통신요금', '통신품질', '통신장애', '알뜰폰', '번호이동',
    '단말기유통', '이용자보호', '스팸문자', '재난문자',
    '위성통신', '사이버보안', 'AI 기본법', 'AI 규제',
    '과기정통부',
]


# ═══════════════════════════════════════════════════════
#  기사 본문 수집
# ═══════════════════════════════════════════════════════

class _WeakDHAdapter(HTTPAdapter):
    """DH_KEY_TOO_SMALL 오류 우회용 SSL 어댑터 (SECLEVEL=1)"""
    def init_poolmanager(self, *args, **kwargs):
        ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_CLIENT)
        ctx.check_hostname = False
        ctx.verify_mode = ssl.CERT_NONE
        ctx.set_ciphers('DEFAULT:@SECLEVEL=1')
        kwargs['ssl_context'] = ctx
        super().init_poolmanager(*args, **kwargs)

_KNOWN_WEAK_DH = ('rra.go.kr',)

def _http_get(url: str, timeout: int = 8):
    """일반 GET → DH_KEY_TOO_SMALL SSL 약점 사이트면 SECLEVEL=1 어댑터로 자동 재시도."""
    # 알려진 약 DH 사이트는 처음부터 어댑터 사용 (불필요한 1차 실패 회피)
    if any(d in url for d in _KNOWN_WEAK_DH):
        s = requests.Session()
        s.mount('https://', _WeakDHAdapter())
        return s.get(url, headers=HEADERS, timeout=timeout)
    try:
        return requests.get(url, headers=HEADERS, timeout=timeout)
    except requests.exceptions.SSLError as e:
        if 'dh key too small' in str(e).lower() or 'DH_KEY_TOO_SMALL' in str(e):
            s = requests.Session()
            s.mount('https://', _WeakDHAdapter())
            return s.get(url, headers=HEADERS, timeout=timeout)
        raise

# 본문 칸 대신 '본문이 아닌 상자'가 걸린 텍스트 — 그 상자의 머리말로 '시작'하는지만 본다(#232, 사내판 인계 2026-09-26).
#  · 사이드바 목록: ebn·보안뉴스(기사관리 시스템의 첫 <article>이 '많이 본 기사' 상자·상단 '최신뉴스' 목록)와
#    korea.kr('실시간 인기뉴스' 상자)은 147건 전부 목록을 본문으로 저장했고, 66건이 다른 기사 제목들로 긴급도 판정을 받았다.
#  · 공공누리 저작권 안내: korea.kr 카드뉴스·'사실은 이렇습니다'는 글 본문이 없어 trafilatura가 이 안내문을 집는다.
# 앞머리 N자 안의 메뉴 단어를 세는 방식은 쓰지 않는다 — 본문 앞에 메뉴가 붙는 템플릿(전자신문 계열, 비즈니스포스트
# '…JOB+ 최신뉴스 검색…')의 정상 기사를 통째로 버린다(#161-보론14와 같은 교훈).
_NON_BODY_RE = re.compile(
    r'^\s*(?:많이\s*본\s*(?:기사|뉴스)|실시간\s*인기\s*(?:기사|뉴스)|최신\s*뉴스'
    r'|(?:저작권법\s*제37조\s*및\s*)?-\s*제37조\s*\(출처의\s*명시\))')


def _is_non_body(text: str) -> bool:
    return bool(_NON_BODY_RE.match(text or ''))


BODY_STORE_MAX = 1500    # news_feed.content에 저장하는 본문 길이 — 호출부가 자른다(#298 전에는 이 함수 안에서 잘랐다)


def fetch_article_body(url: str, source: str) -> tuple:
    """기사 URL에서 본문 텍스트와 발행일 추출. 반환: (body: str, published_at: str)
    body는 **자르지 않은 전문**이다(#298) — 저장할 때는 호출부가 [:BODY_STORE_MAX]로 자른다(저장 길이는 종전 그대로).
    전문은 구독자 봇 요약 줄의 입력으로 같은 실행 안 메모리에서만 쓴다(save_new_items → _FULL_BODIES)."""
    try:
        resp = _http_get(url, timeout=8)
        resp.raise_for_status()
        # RRA(국립전파연구원) 사이트는 EUC-KR 인코딩
        if 'rra.go.kr' in url:
            resp.encoding = 'euc-kr'
        soup = BeautifulSoup(resp.text, 'html.parser')

        # ── 발행일 추출 (meta 태그 우선) ───────────────────
        pub_date = ''

        # 1순위: Open Graph / schema.org meta 태그
        for attr_name, attr_val in [
            ('property', 'article:published_time'),
            ('property', 'og:article:published_time'),
            ('itemprop', 'datePublished'),
            ('name', 'article:published_time'),
            ('name', 'publishdate'),
            ('name', 'date'),
        ]:
            tag = soup.find('meta', attrs={attr_name: attr_val})
            if tag and tag.get('content'):
                parsed = parse_date(tag['content'])
                if parsed:
                    pub_date = parsed
                    break

        # 2순위: <time datetime="..."> 태그
        if not pub_date:
            for time_tag in soup.find_all('time', datetime=True):
                parsed = parse_date(time_tag['datetime'])
                if parsed:
                    pub_date = parsed
                    break

        # ── RRA 등 정부 게시판: 본문이 table 구조 → trafilatura 우선 ──
        #    (일반 'article' 셀렉터가 페이지 전체 네비게이션을 잡는 문제 회피)
        if 'rra.go.kr' in url:
            try:
                import trafilatura
                _ex = trafilatura.extract(resp.text, include_comments=False, include_tables=True)
                if _ex and len(_ex.strip()) > 50:
                    return _ex.strip(), pub_date
            except Exception:
                pass

        # ── 본문 추출 ───────────────────────────────────────
        # 네이버 뉴스 URL 감지 → 전용 셀렉터 우선 적용
        naver_selectors = []
        if 'naver.com' in url:
            naver_selectors = [
                'div#dic_area',
                'div.newsct_article',
                'div#articleBodyContents',
                'div._article_body_contents',
                'div.article_body',
            ]

        selectors_map = {
            '국립전파연구원': ['div.bbs_view_cont', 'td.cont', 'div.memo', 'div.bbs_cont',
                              'div.board_view_txt', 'div.view_area', 'table.bbs_view td:last-child',
                              'div.board_view', 'div.view_content', 'td.view_cont'],
            '전자신문':    ['div.article_body', 'div#articleBody', 'div.news_view', 'div#articleView'],
            '연합뉴스':    ['div.article-txt', 'article.story-news', 'div#articleWrap'],
            '디지털타임스': ['div#article_txt', 'div.article_content', 'div#articleBody'],
            'ZDNet Korea': ['div#article_body', 'div.article_view', 'div#articleContent',
                            'div.article_content', 'div.view_txt', 'div#article-view-content-div'],
            '아이뉴스24':  ['div#news_body_area', 'div.article_txt', 'div#articleBody'],
            '매일경제':    ['div#article_body', 'div.art_txt', 'div#newsDetailBody',
                            'div.article_wrap', 'div#article-body'],
            '머니투데이':  ['div#textBody', 'div.news_text', 'div#content_text'],
            '디지털데일리': ['div#articleBody', 'div.article_txt'],
            '지디넷코리아': ['div#article_content', 'div.article_view'],
            '블로터':      ['div.article_content'],
            '한국경제':    ['div#articalbody', 'div.article-body', 'div#articleBody',
                            'div.article_body', 'div#newsView', 'div.news-contents'],
            '파이낸셜뉴스': ['div#article_content', 'div.article_view', 'div#articleBody'],
            '뉴스1':       ['div.article-body', 'div#articleBody', 'div.news_body_area'],
            '정보통신신문': ['div#article_body', 'div.article-content', 'div.view_cont'],
            'Telecom Reseller': ['div.entry-content', 'article', 'div.post-content'],
        }
        # 소스 라벨이 '국립전파연구원 공지사항'처럼 접미사를 가질 수 있어 부분 매칭
        src_selectors = selectors_map.get(source, [])
        if not src_selectors and source:
            for _key, _sels in selectors_map.items():
                if _key in source:
                    src_selectors = _sels
                    break
        # 사이드바 상자가 본문 칸보다 먼저 걸리는 사이트 — 주소로 본문 칸을 먼저 본다(#232).
        # ebn·보안뉴스는 첫 <article>이 '많이 본 기사' 상자·상단 '최신뉴스' 목록, korea.kr은 div.article이 '실시간 인기뉴스'.
        # 기사관리 시스템 본문 칸(#article-view-content-div)을 아래 공용 후보에 넣지 않는다 — 넣으면 첫 <article>이
        # 짧아 div.article-body(부제+본문)를 잡던 사이트까지 결과가 바뀐다(표본 30곳 중 8곳, 부제 줄이 빠짐). 결과 불변 원칙.
        if 'korea.kr' in url:
            site_selectors = ['div.view_cont', 'div.article_body']
        elif 'ebn.co.kr' in url or 'boannews.com' in url:
            site_selectors = ['#article-view-content-div']
        else:
            site_selectors = []
        candidates = naver_selectors + site_selectors + src_selectors + [
            'article', 'div.article', 'div.news-content',
            'div.view_cont', 'div.view-content', 'div#content',
            'div.article-body', 'div.news_body', 'div.article_txt'
        ]
        # 정부 사이트 nav 텍스트 판별 (주메뉴 등으로 시작하면 nav 영역)
        NAV_STARTS = ('주메뉴', '메뉴건너뛰기', 'Skip Navigation', '본문 바로가기')
        def _is_nav(text: str) -> bool:
            return any(text.startswith(s) for s in NAV_STARTS)

        body = ''
        for sel in candidates:
            tag = soup.select_one(sel)
            if tag:
                text = tag.get_text(separator=' ', strip=True)
                # 목록 상자로 시작하는 칸은 본문이 아니다 — 다음 후보를 본다(#232)
                if len(text) > 100 and not _is_nav(text) and not _is_non_body(text):
                    body = text
                    break

        # 셀렉터 미매칭 시 trafilatura 폴백
        if not body:
            try:
                import trafilatura
                extracted = trafilatura.extract(resp.text, include_comments=False, include_tables=False)
                if extracted and len(extracted.strip()) > 100 and not _is_nav(extracted.strip()) \
                        and not _is_non_body(extracted.strip()):
                    body = extracted.strip()
            except Exception:
                pass

        return body, pub_date
    except Exception as e:
        print(f'  [본문 수집 실패] {url}: {e}')
        return '', ''


# ═══════════════════════════════════════════════════════
#  관련성 1차 선별 — Claude Haiku (2026-08-03)
#
#  검색어를 넓히면서 제목 키워드 게이트를 없앴으므로, 무관 기사가 그대로 들어와
#  본문 수집(건당 1초 대기 + HTTP)과 긴급도 분류(건당 Haiku 1콜)를 낭비하게 된다.
#  그래서 신규 기사만 모아 제목+요약으로 배치 판정하고, 통과분만 뒤 단계로 보낸다.
#  보도자료(press_ingest)·국회 입법예고(assembly_crawler)가 쓰는 것과 같은 패턴이다.
#
#  fail-open 원칙: 키 없음·판정 실패 시 기존 키워드 필터(RADIO_KEYWORDS 포함·EXCLUDE_KEYWORDS 미포함, #235)로 되돌아간다
#  (선별이 죽었다고 수집 자체가 멈추면 무음 누락이 된다 — 배경역사 #39).
# ═══════════════════════════════════════════════════════

ISSUE_SUGGEST_HOURS = {5, 11, 15, 20}   # 이슈맵 자동 제안 실행 시각(KST, #153) — 매시 → 하루 4회
# 같은 시간대 재실행 가드(#194). 1 이상(한 시간대 6번 크롤 중 첫 회만) ~ '가장 짧은 시각 간격 − 1' 이하여야
# 한다 — 5로 두었더니 11→15시(4시간)에 걸려 15시가 09-24부터 매일 빠졌다(#194-보론). 시각을 바꾸면 이것도 볼 것.
ISSUE_SUGGEST_GUARD_HOURS = 3
SCREEN_BATCH_SIZE = 35          # 1콜당 판정 기사 수 (제목+요약 300자 기준 ≈ 3~4K 입력토큰)
SCREEN_MODEL = 'claude-haiku-4-5-20251001'

# 판정 기준문 폴백 — 원본은 app_config.news_relevance_criteria
NEWS_RELEVANCE_CRITERIA_FALLBACK = (
    '다음 뉴스 기사가 SK텔레콤 Comm센터 기술정책팀(전파·통신 정책 모니터링) 업무와 '
    '관련 있는지 판정한다.\n'
    '관련 있음: 이동통신(5G·6G·주파수·기지국·단말·로밍·위성통신·통신장비), '
    '전파(전자파·무선국·무선설비·적합성평가·전파사용료·전파간섭), '
    '통신사업 정책·규제(전기통신사업법·통신요금·이용자보호·알뜰폰·스팸·번호이동·단말기유통), '
    '통신품질·통신장애·통신재난·재난문자, 네트워크 인프라(데이터센터·클라우드 포함), '
    '통신망 사이버보안·개인정보·위치정보, ITU·WRC 등 국제 전파·표준 동향, '
    '유료방송·OTT·망 사용료 정책, AI 정책(AI 기본법·규제·국가전략·AI 데이터센터·AI 반도체), '
    '과기정통부·방송미디어통신위원회·국립전파연구원·중앙전파관리소 등 소관 부처의 '
    '통신·전파 정책 발표와 인사.\n'
    '관련 없음: 스포츠·연예·부동산·주식 등 타 분야, 통신과 무관한 기업 실적·마케팅·제휴 홍보, '
    '단말기 신제품 리뷰·개통 이벤트 등 소비자 판촉, 과학관 전시·공모전·행사 홍보, 채용 공고, '
    '신약·바이오, 우주발사체·천문, 통신과 무관한 순수 과학 R&D 성과 홍보.\n'
    '애매하면 관련으로 판정한다(놓침보다 과잉 포함이 낫다).'
)

# 분야 태그 6종 — ASCII slug(토큰 절약). 한글 라벨 매핑은 Edge 쪽이 담당하며
# 원본은 supabase/functions/_shared/news_tags.ts 다. 여기는 사본이므로 같이 고칠 것.
# 태그 목록을 app_config로 빼지 않는 이유: Haiku 프롬프트·Edge 칩·웹훅 버튼 3곳이
# 동시에 바뀌어야 유효한데, 한 곳만 DB로 튜닝 가능하게 하면 드리프트만 생긴다.
NEWS_TAGS = ('spectrum', 'market', 'regulation', 'security', 'ai')
MAX_TAGS_PER_ITEM = 3           # 경계 기사도 3개면 충분 — 그 이상은 사실상 미판정
MAX_EVENT_LEN = 40              # 사건 라벨 상한 — 지시는 12~25자, 넘치면 잘라 DB·그룹핑을 지킨다

NEWS_SCREEN_TOOL = {
    'name': 'record_relevant_news',
    'description': '기사 목록 중 기준문에 따라 관련으로 판정된 기사의 id와 분야 태그, 사건 라벨을 기록한다.',
    'input_schema': {
        'type': 'object',
        'properties': {
            'relevant': {
                'type': 'array',
                'description': '관련 기사 목록. 관련이 하나도 없으면 빈 배열.',
                'items': {
                    'type': 'object',
                    'properties': {
                        'id': {'type': 'integer', 'description': '관련 기사의 id.'},
                        'tags': {
                            'type': 'array',
                            'description': '분야 태그 0~3개. 확실하지 않으면 빈 배열.',
                            'items': {'type': 'string', 'enum': list(NEWS_TAGS)},
                        },
                        'event': {
                            'type': 'string',
                            'description': '기사가 다루는 사건 한 줄(12~25자). 뚜렷하지 않으면 빈 문자열.',
                        },
                    },
                    # tags·event는 일부러 required에서 뺀다 — 모델이 빼먹어도 관련성 판정은 살아야 한다.
                    # urgency 필드는 #174에서 제거 — 등급은 save_new_items → classify_urgency 개별 판정이 전건 정한다.
                    'required': ['id'],
                },
            },
        },
        'required': ['relevant'],
    },
}


def load_news_criteria() -> str:
    """app_config.news_relevance_criteria 판정 기준문 조회. 없거나 실패면 코드 폴백."""
    try:
        rows = sb.table('app_config').select('value') \
            .eq('key', 'news_relevance_criteria').limit(1).execute().data
        if rows and (rows[0].get('value') or '').strip():
            return rows[0]['value'].strip()
    except Exception as e:
        print(f'[선별] 판정기준 조회 실패 — 코드 폴백 사용: {str(e)[:80]}')
    return NEWS_RELEVANCE_CRITERIA_FALLBACK


_URGENCY_RULES = None        # 공통 규칙 — 실행당 1회 로드(모듈 전역 캐시)
_TEAM_URGENCY_RULES = None   # 팀 규칙 {team_id: [규칙…]}(#250) — 같은 한 번의 조회에서 나눈다
# 켜진 팀 규칙 {id: 행}(형식 검사 전, #251). 표 조회 실패면 None. 문장 판정 대기 처리가 '규칙 꺼짐(→ stale)'과
# '조회 실패·그 팀 형식 오류로 이번 실행만 빠짐(→ 손대지 않음)'을 가르는 데만 쓴다 — 둘을 섞으면 일시 장애 한 번에
# 대기 행이 전부 stale로 굳는다(#183: 실패를 '없음'으로 삼키지 않는다).
_TEAM_RULES_ENABLED = None
# 규칙을 읽기 시작한 시각(UTC, #251). 이 뒤에 생긴 판정 요청은 이 실행의 규칙 사본보다 새 규칙(판 올림·다시 켬·낱말 수정)
# 때문에 들어왔을 수 있다 — 대기 처리가 그런 행을 stale로 만들지 않고 다음 실행으로 넘긴다.
_RULES_LOADED_AT = None


def _load_all_urgency_rules() -> None:
    """표 urgency_rules의 켜진 행 전부를 **한 번** 읽어 공통(team_id null)·팀으로 나눈다(실행당 1회).
    공통: 실패·형식 오류·0건이면 비상 사본(#216) — 로그 '[규칙] N개 로드(db|fallback)'는 운영 점검이 읽으므로 그대로 둔다.
    팀: _split_team_rules 참조. 조회 실패면 팀 규칙 없이 돈다(팀은 공통값) — 그 사실을 따로 적는다(#183)."""
    global _URGENCY_RULES, _TEAM_URGENCY_RULES, _TEAM_RULES_ENABLED, _RULES_LOADED_AT
    if _URGENCY_RULES is not None:
        return
    rules, src, rows = None, 'db', None
    _RULES_LOADED_AT = datetime.now(timezone.utc)      # 조회 **전** 시각 — 그 뒤 요청은 사본에 없는 변경일 수 있다
    try:
        rows = sb.table('urgency_rules').select('*').eq('enabled', True) \
            .order('position').order('id').execute().data or []
        common = [r for r in rows if r.get('team_id') is None]
        errs = urgency_rules.validate_rules(common)
        if errs:
            print(f'[규칙] 표 형식 오류 {len(errs)}건 — 비상 사본 사용: {errs[:3]}')
        elif common:
            rules = common
        else:
            print('[규칙] 표에 켜진 공통 규칙 0건 — 비상 사본 사용')
    except Exception as e:
        rows = None
        print(f'[규칙] 표 조회 실패 — 비상 사본 사용: {str(e)[:80]}')
    if rules is None:
        rules, src = urgency_rules.URGENCY_RULES_FALLBACK, 'fallback'
    print(f'[규칙] {len(rules)}개 로드({src})')
    _URGENCY_RULES = rules
    _TEAM_URGENCY_RULES = _split_team_rules(rows)
    try:
        _TEAM_RULES_ENABLED = None if rows is None else \
            {r['id']: r for r in rows if r.get('team_id') is not None and r.get('id')}
    except Exception:
        _TEAM_RULES_ENABLED = None


def _split_team_rules(rows) -> dict:
    """켜진 행 중 팀 규칙 → {team_id: [규칙…]}(조회 순서 = position, id 유지). 팀마다 따로 형식 검사 —
    한 팀의 형식 오류는 그 팀만 이번 실행에서 건너뛴다(그 팀은 공통값). 비상 사본은 없다(팀 규칙은 표가 정본).
    rows=None(표 조회 실패)은 '팀 규칙 없음'과 다른 상황이라 따로 적는다(#183: 실패를 '없음'으로 삼키지 않는다)."""
    if rows is None:
        print('[규칙] 팀 규칙 건너뜀 — 표 조회 실패, 이번 실행은 모든 팀이 공통값(팀 행 저장 없음)')
        return {}
    try:
        by_team = {}
        for r in rows:
            if r.get('team_id') is not None:
                by_team.setdefault(int(r['team_id']), []).append(r)
        team, bad = {}, []
        for tid in sorted(by_team):
            errs = urgency_rules.validate_rules(by_team[tid])
            if errs:
                bad.append(tid)
                print(f'[규칙] 팀 {tid} 규칙 형식 오류 {len(errs)}건 — 이번 실행은 그 팀 규칙 건너뜀(그 팀은 공통값): {errs[:3]}')
            else:
                team[tid] = by_team[tid]
    except Exception as e:
        print(f'[규칙] 팀 규칙 정리 실패 — 이번 실행은 모든 팀이 공통값(팀 행 저장 없음): {str(e)[:80]}')
        return {}
    if team or bad:
        line = f'[규칙] 팀 규칙 {sum(len(v) for v in team.values())}개({len(team)}팀)'
        print(line + (f' · 형식 오류로 건너뜀 {len(bad)}팀' if bad else ''))
    else:
        print('[규칙] 팀 규칙 없음')
    return team


def load_urgency_rules() -> list:
    """공통 규칙(team_id null, enabled)을 position 순으로. 실패·형식 오류·0건이면 비상 사본(#216).
    공통값(news_feed.urgency)은 공통 규칙으로만 정한다 — 팀 규칙은 팀 층(표 team_urgency)에만 쓴다(#250)."""
    _load_all_urgency_rules()
    return _URGENCY_RULES


def load_team_urgency_rules() -> dict:
    """팀 규칙 {team_id: [켜진 규칙, position·id 순]}(#250). 없거나 조회 실패면 {} — 구분은 로드 로그에 남는다."""
    _load_all_urgency_rules()
    return _TEAM_URGENCY_RULES or {}


def _screen_text_of(item: dict) -> str:
    """판정 재료 — 수집 시 담아 둔 요약(_screen_text), 없으면 content 앞부분."""
    txt = (item.get('_screen_text') or item.get('content') or '')
    return re.sub(r'\s+', ' ', txt).strip()[:300]


# ── 무관 판정 캐시 (2026-08-03, 비용 절감 ①) ──────────────────────────────────
#  무관 판정된 기사는 저장되지 않아 다음 실행의 '기존 URL' 대조에서 빠지고, 네이버 검색에
#  같은 기사가 ~15일 남아 매시간 재판정됐다(실측: 시간당 판정 ~470건 중 신규는 ~70건 =
#  선별 비용의 85%가 재판정). URL+제목 지문을 news_screen_cache에 남겨 건너뛴다.
#  · 제목 지문 — 언론사가 제목을 고치면([속보]→[종합], 오타 수정) 재판정한다.
#    지문에 요약문은 넣지 않는다: 네이버 요약은 검색어 주변 발췌라 검색어마다 달라진다.
#  · 기준문 지문 — 기준문이 바뀌면 캐시가 자동 무효(옛 기준의 판정이 새 기준을 가리면 안 됨).
#  · AI가 실제로 판정한 무관만 캐시한다. 키워드 폴백의 탈락분은 캐시하지 않는다 —
#    폴백은 'AI가 죽었을 때의 임시 판정'이라 AI가 살아나면 다시 판정받아야 한다.
#  · 모든 단계 fail-open: 캐시가 죽으면 전량 판정으로 돌아간다(돈만 더 쓰고 기사는 안 놓침).
SCREEN_CACHE_TTL_DAYS = 20     # 네이버 노출 기간(~15일) + 여유. 지나면 재등장 자체가 없다.


def _screen_hash(s: str) -> str:
    """공백 정규화 후 sha256 앞 16자 — 제목·기준문 지문 공용."""
    import hashlib
    norm = re.sub(r'\s+', ' ', (s or '')).strip()
    return hashlib.sha256(norm.encode('utf-8')).hexdigest()[:16]


def _load_screen_cache(criteria_hash: str, urls: list) -> dict:
    """{url: title_hash} — 후보 urls 중 현재 기준문으로 판정된 행만(#234 DB 함수 대조, 실패 시 전량 조회).
    그것도 실패하면 빈 dict(전량 판정으로 진행)."""
    return news_known.screen_cache(sb, urls, criteria_hash)


def _save_screen_cache(rows: list) -> None:
    """무관 판정분 기록 + TTL 청소. 실패해도 선별 결과에는 영향 없음(fail-open)."""
    if rows:
        try:
            sb.table('news_screen_cache').upsert(rows, on_conflict='url').execute()
        except Exception as e:
            print(f'[선별 캐시] 기록 실패(무시): {str(e)[:80]}')
    try:
        cutoff = (datetime.now(timezone.utc) - timedelta(days=SCREEN_CACHE_TTL_DAYS)).isoformat()
        sb.table('news_screen_cache').delete().lt('judged_at', cutoff).execute()
    except Exception as e:
        print(f'[선별 캐시] 청소 실패(무시): {str(e)[:80]}')


def _keyword_relevant(item: dict) -> bool:
    """폴백 판정(AI가 죽었을 때) — 제목에 RADIO_KEYWORDS가 있고 EXCLUDE_KEYWORDS가 없으면 통과.
    #235 전에는 EXCLUDE가 수집 단계에서 먼저 걸렸으므로 폴백 결과는 종전과 같다
    (부처 인사 뉴스는 이 함수 전에 screen_news_items가 자동 통과시킨다)."""
    title = item.get('title') or ''
    return (any(k in title for k in RADIO_KEYWORDS)
            and not any(k in title for k in EXCLUDE_KEYWORDS))


_screen_system_cache = {}


def _screen_system(criteria: str) -> str:
    """선별 콜 system = 관련성 기준문 + 담당자 피드백 블록 + 판정 규칙(_SCREEN_RULES). (#174: 긴급도 기준 제거)

    피드백은 제목별 유사사례 없이 배치 공통으로 만든다 — 선별은 한 콜에 여러 기사를 판정하므로
    특정 제목에 맞출 수 없다.
    실행당 1회만 조립한다 — get_feedback_examples는 메모리 연산이지만 _get_distilled_rules가
    DB·API를 탈 수 있다. **같은 실행 안에서 바이트 단위로 동일해야 한다** — 프롬프트 캐시는 접두 일치라
    한 글자만 달라도 배치마다 새로 쓴다(1시간 캐시 쓰기 = 2배 요금). 시각·난수·정렬 안 된 목록을 넣지 말 것."""
    if criteria not in _screen_system_cache:
        _screen_system_cache[criteria] = criteria + get_feedback_examples('') + _SCREEN_RULES
    return _screen_system_cache[criteria]


def _screen_request(criteria: str, batch: list) -> dict:
    """선별 콜 요청 인자(model 칸 뺀 나머지) — 운영 _screen_batch_haiku와 그림자 _screen_shadow_batch(#318)가
    이 dict를 그대로 받아 model만 붙인다. 둘이 갈라지면 그림자가 모델이 아니라 요청 차이를 재게 되므로
    요청은 여기 한 곳에서만 조립할 것(tests/test_screen_shadow.py가 두 요청을 model 칸 빼고 대조한다)."""
    payload = []
    for idx, it in enumerate(batch, 1):
        row = {'id': idx, 'title': (it.get('title') or '').strip()}
        summary = _screen_text_of(it)
        if summary:
            row['summary'] = summary
        payload.append(row)
    # 판정 규칙은 system(_SCREEN_RULES)으로 옮겼다(#174) — 사용자 메시지는 배치마다 다른 기사 JSON뿐.
    prompt = (
        '아래는 방금 수집한 뉴스 기사 목록이다. 시스템 지시의 기준문과 판정 규칙을 적용해 판정하라.\n\n'
        + json.dumps(payload, ensure_ascii=False)
    )
    return dict(
        # 5000: 35건 전건 태그 시 출력 ≈1,000토큰이었고, 여기에 사건 라벨(event)이 붙어
        # 건당 한글 25자 ≈ 35토큰 + 키/따옴표 ≈ 5토큰 → 35건이면 +1,400토큰. 합계 ≈2,400.
        # 3000이면 여유가 1.25배뿐이라 라벨이 길어진 배치에서 잘릴 수 있어 5000으로 올렸다.
        # 초과하면 tool_use가 미완성으로 잘려 None(판정 실패) → 배치 전체 키워드 폴백,
        # 즉 조용한 리콜 손실이 된다. 입력이 아니라 출력 한도라 비용 영향도 없다.
        max_tokens=5000,
        # 프롬프트 캐시(W7, #174): system 전체(기준문+피드백+규칙 ≈ 수천 토큰)를 1시간 캐시에 싣는다.
        # 캐시 접두는 tools → system → messages 순이라 NEWS_SCREEN_TOOL도 함께 캐시된다.
        # 같은 실행의 2번째 배치부터, 그리고 다음 실행(30분 뒤)까지 0.1배 요금으로 읽힌다.
        # 검증: api_usage.cache_read가 0이 아니어야 한다 — 0이면 system이 매번 달라지고 있는 것.
        # Haiku 4.5의 최소 캐시 길이는 **4,096토큰**(지침 #152 정정) — tools+system 접두가 그보다 짧으면 에러 없이
        # 조용히 캐시되지 않는다. ⚠️ count_tokens는 도구 스키마를 캐시 회계보다 크게 센다(1,100 vs 776) — 첫 배포는
        # count_tokens 4,245로 보였지만 실제 회계 3,921이라 03:52 첫 실행에서 cache_write=0이었다(#175-보론).
        # 등급당 피드백 사례 4→12(FEEDBACK_PER_CLASS)로 system을 ≈4,250(캐시 회계 ≈5,030)으로 키워 해결.
        # 기준문·피드백이 줄면 다시 미달할 수 있으니 배포 뒤 api_usage.cache_write/cache_read로 반드시 확인할 것.
        system=[{'type': 'text', 'text': _screen_system(criteria),
                 'cache_control': {'type': 'ephemeral', 'ttl': '1h'}}],
        tools=[NEWS_SCREEN_TOOL],
        tool_choice={'type': 'tool', 'name': 'record_relevant_news'},
        messages=[{'role': 'user', 'content': prompt}],
    )


def _parse_screen_resp(resp):
    """선별 응답 → {관련 id(1-based): {'tags','event','urgency'}}, 도구 호출이 없으면 None.
    운영·그림자(#318) 공용 — 태그 화이트리스트·사건 라벨 자르기가 두 모델에 똑같이 걸려야 비교가 된다."""
    for blk in resp.content:      # 적응형 추론 대비 — tool_use 블록만 취함
        if getattr(blk, 'type', '') == 'tool_use':
            rows = (blk.input or {}).get('relevant') or []
            out = {}
            for row in rows:
                # 모델이 {id, tags, event} 대신 정수만 뱉어도 관련성 판정은 살린다
                # (태그·사건 라벨만 비움).
                if isinstance(row, dict):
                    raw_id = row.get('id')
                    raw_tags, raw_event = row.get('tags'), row.get('event')
                    raw_urgency = row.get('urgency')
                else:
                    raw_id, raw_tags, raw_event, raw_urgency = row, None, None, None
                try:
                    rid = int(raw_id)
                except (TypeError, ValueError):
                    continue
                tags = []
                for t in (raw_tags or []):
                    if t in NEWS_TAGS and t not in tags:
                        tags.append(t)
                    if len(tags) >= MAX_TAGS_PER_ITEM:
                        break
                event = ''
                if isinstance(raw_event, str):
                    event = re.sub(r'\s+', ' ', raw_event).strip()[:MAX_EVENT_LEN]
                # 등급 어휘(즉시대응 등) → DB 값(긴급/보통/참고). 모르는 값은 빈 문자열 =
                # 미판정으로 두고 save_new_items가 개별 판정한다(임의 등급을 만들지 않는다).
                urgency = _AI_PRIORITY_MAP.get((raw_urgency or '').strip(), '') \
                    if isinstance(raw_urgency, str) else ''
                out[rid] = {'tags': tags, 'event': event, 'urgency': urgency}
            return out
    return None                   # 도구 호출 없음 → 실패 취급(호출부가 키워드 폴백)


def _screen_batch_haiku(client, criteria: str, batch: list):
    """배치 1개(≤SCREEN_BATCH_SIZE건)를 Haiku 1콜로 판정.
    반환: {관련 id(1-based): {'tags': list, 'event': str, 'urgency': str}}. 실패 시 None.
    None은 '판정 실패' 신호이고 호출부의 키워드 폴백이 여기 물려 있다 — 의미를 바꾸지 말 것.
    (반환값이 dict로 넓어져도 이 None 규약은 그대로다. 값이 빈 dict인 것과 None은 다르다 —
     빈 dict는 '관련이지만 태그·사건 미판정', None은 '이 배치 판정 실패'.)
    태그는 NEWS_TAGS 화이트리스트 교집합·최대 MAX_TAGS_PER_ITEM개로 자른다
    (모델이 없는 slug를 지어내도 DB·Edge로 새어 나가지 않게).
    사건 라벨(event)은 대시보드 뉴스 그룹핑용이다 — 같은 사건을 다룬 기사끼리 표현이 수렴하도록
    쓰게 하고, 공백 정규화·MAX_EVENT_LEN 절단만 적용한다. 판정에는 관여하지 않는다.
    결정성: tool_choice로 도구 호출 강제 + 기준문 문자 적용·건별 독립 판정 지시.
    (temperature류 파라미터 사용 금지 — 지침 do-not)
    요청 조립은 _screen_request, 응답 읽기는 _parse_screen_resp — 그림자(#318)와 공용이다."""
    try:
        resp = client.messages.create(model=SCREEN_MODEL, **_screen_request(criteria, batch))
        return _parse_screen_resp(resp)
    except Exception as e:
        print(f'  [선별 판정 오류] {str(e)[:120]}')
        return None


# ── 선별 그림자: Haiku 5.5 1주 (#318, 2026-10-17 ~ app_config.screen_shadow until) ─────────────────────
#  모델 전환 판정(local_docs/모델비교_261014/판정_Haiku45_전환검토_261014.md §6 #3): 선별은 정답 세트가 없고
#  무관 판정 기사는 news_feed에 저장되지 않아(news_screen_cache는 해시만) 소급 측정이 안 된다 → 같은 배치를
#  5.5로도 판정해 갈린 기사만 news_screen_shadow(service_role 전용)에 남기고, 기한 뒤 tools_screen_shadow.py로
#  눈가림 판정해 결정한다(설계·통과 기준 local_docs/선별그림자_설계_261017.md).
#  · 운영 판정·알림·저장은 4.5 결과 그대로 — 그림자 결과는 표 한 곳 말고 어디에도 쓰지 않는다.
#  · 요청은 _screen_request 한 곳에서 — model 칸만 다르다(도구 강제라 thinking 인자 없음, 온도 인자 없음 — 5.5는 400).
#  · 별도 클라이언트(60초·재시도 1회)·스레드 2개로 운영 호출과 나란히 돌고, 배치 루프 뒤 최대 60초만 기다린다.
#  · 거부(refusal)·잘림·도구 없음·오류·시간 초과는 그림자만 건너뛰고 batch 행에 상태를 남긴다. 기록 실패도 삼킨다.
#  · 스위치 app_config.screen_shadow = {"until": "<시각대 있는 ISO>"} — 없음·형식 오류·지난 시각·조회 실패 = 꺼짐.
SCREEN_SHADOW_MODEL = 'claude-haiku-5-5'
SCREEN_SHADOW_KEY = 'screen_shadow'
SCREEN_SHADOW_TIMEOUT_S = 60
SCREEN_SHADOW_WAIT_S = 60       # 배치 루프가 끝난 뒤 남은 그림자를 기다리는 최대 시간(운영 지연 상한)
SCREEN_SHADOW_WORKERS = 2
# ★ 모든 행의 키 집합 동일 ★ (PostgREST 벌크 insert 요건) — id·created_at은 DB 기본값이라 넣지 않는다.
_SHADOW_COLS = ('batch_key', 'kind', 'model', 'criteria_hash', 'host', 'status', 'prod_ok', 'ms', 'detail',
                'n_items', 'n_prod', 'n_shadow', 'n_diff', 'n_tag_diff',
                'url', 'title', 'summary', 'prod_relevant', 'shadow_relevant', 'prod_tags', 'shadow_tags')


def _screen_shadow_until():
    """그림자 기한(시각대 있는 datetime) — 꺼짐이면 None. 그림자는 덤이라 읽기 실패는 꺼짐이다(fail-closed)."""
    try:
        rows = sb.table('app_config').select('value').eq('key', SCREEN_SHADOW_KEY).limit(1).execute().data
        if not rows:
            return None
        until = datetime.fromisoformat(str(json.loads(rows[0].get('value') or '{}').get('until') or ''))
        if until.tzinfo is None:          # 시각대 없는 값은 KST/UTC가 모호 — 형식 오류로 본다
            print('[선별 그림자] until에 시각대가 없음 — 꺼짐')
            return None
        return until if until > datetime.now(timezone.utc) else None
    except Exception as e:
        print(f'[선별 그림자] 설정 읽기 실패 — 꺼짐: {str(e)[:80]}')
        return None


def _screen_shadow_batch(client, req: dict) -> dict:
    """그림자 1배치 → {'status', 'verdict', 'ms', 'detail'}. 던지지 않는다.
    status: ok / refusal(5.5 안전 분류기 — 도구 블록 없음) / max_tokens / no_tool / error.
    ⚠️ client.messages.create는 이 함수 안에서 직접 부를 것 — api_usage.install()이 부른 함수 이름으로 라벨을 붙인다
    (crawler.py:_screen_shadow_batch). 운영 라벨과 섞이면 감시견의 선별 캐시 적중률·비용 집계가 흐려진다."""
    t0 = time.monotonic()
    out = {'status': 'error', 'verdict': None, 'ms': None, 'detail': ''}
    try:
        resp = client.messages.create(model=SCREEN_SHADOW_MODEL, **req)
        stop = getattr(resp, 'stop_reason', None)
        if stop in ('refusal', 'max_tokens'):
            out['status'] = stop
        else:
            verdict = _parse_screen_resp(resp)
            out['status'] = 'ok' if verdict is not None else 'no_tool'
            out['verdict'] = verdict
    except Exception as e:
        out['detail'] = f'{type(e).__name__}: {e}'[:200]
    out['ms'] = int((time.monotonic() - t0) * 1000)
    return out


def _screen_shadow_rows(view: list, prod, res: dict, criteria_hash: str) -> list:
    """배치 하나의 기록 행 — batch 1행 + 관련/무관 갈림(relevance) + 둘 다 관련인데 태그 묶음이 다름(tags).
    view: 모델이 본 그대로의 [{url, title, summary}](배치 순서 = id-1). prod: 운영 4.5 판정(None = 실패·키워드 폴백
    → 비교 안 함). 태그는 화이트리스트를 거친 값(저장될 값)으로, 순서 없이 묶음으로 비교한다(안전망 보정 전)."""
    import uuid
    n = len(view)
    base = dict.fromkeys(_SHADOW_COLS)
    base.update(batch_key=uuid.uuid4().hex, model=SCREEN_SHADOW_MODEL, criteria_hash=criteria_hash or None,
                host=api_usage.HOST)
    shadow = res.get('verdict') if res.get('status') == 'ok' else None
    p_ids = {i for i in (prod or {}) if isinstance(i, int) and 1 <= i <= n}
    s_ids = {i for i in (shadow or {}) if isinstance(i, int) and 1 <= i <= n}
    head = dict(base, kind='batch', status=res.get('status') or 'error', prod_ok=prod is not None,
                ms=res.get('ms'), detail=(res.get('detail') or None), n_items=n,
                n_prod=len(p_ids) if prod is not None else None,
                n_shadow=len(s_ids) if shadow is not None else None)
    rows = [head]
    if prod is None or shadow is None:
        return rows

    def _tags(v, i):
        return list((v.get(i) or {}).get('tags') or []) if i in v else None
    diff = sorted(p_ids ^ s_ids)
    tag_diff = sorted(i for i in p_ids & s_ids
                      if set(_tags(prod, i) or []) != set(_tags(shadow, i) or []))
    head.update(n_diff=len(diff), n_tag_diff=len(tag_diff))
    for kind, ids in (('relevance', diff), ('tags', tag_diff)):
        for i in ids:
            v = view[i - 1]
            rows.append(dict(base, kind=kind, url=v.get('url') or None, title=v.get('title') or '',
                             summary=v.get('summary') or None,
                             prod_relevant=i in p_ids, shadow_relevant=i in s_ids,
                             prod_tags=_tags(prod, i), shadow_tags=_tags(shadow, i)))
    return rows


def _screen_shadow_start(criteria_hash: str):
    """켜져 있으면 그림자 상태 dict, 꺼졌거나 준비 실패면 None(운영은 그대로)."""
    if not ANTHROPIC_API_KEY or _screen_shadow_until() is None:
        return None
    try:
        from concurrent.futures import ThreadPoolExecutor
        client = anthropic.Anthropic(api_key=ANTHROPIC_API_KEY, timeout=SCREEN_SHADOW_TIMEOUT_S, max_retries=1)
        pool = ThreadPoolExecutor(max_workers=SCREEN_SHADOW_WORKERS)
    except Exception as e:
        print(f'[선별 그림자] 준비 실패 — 이번 실행 건너뜀: {str(e)[:80]}')
        return None
    return {'client': client, 'pool': pool, 'criteria_hash': criteria_hash, 'jobs': []}


def _screen_shadow_submit(sh, criteria: str, batch: list):
    """배치 하나를 그림자에 건다 — 운영 호출보다 **먼저** 불러 둘이 나란히 돌게 한다.
    반환한 job의 'prod'에 운영 판정을 넣는다. 실패는 삼킨다(그 배치만 그림자에서 빠짐)."""
    if sh is None:
        return None
    try:
        view = [{'url': (it.get('url') or '').strip(), 'title': (it.get('title') or '').strip(),
                 'summary': _screen_text_of(it)} for it in batch]
        fut = sh['pool'].submit(_screen_shadow_batch, sh['client'], _screen_request(criteria, batch))
    except Exception as e:
        print(f'  [선별 그림자] 배치 걸기 실패(무시): {str(e)[:80]}')
        return None
    job = {'view': view, 'fut': fut, 'prod': None}
    sh['jobs'].append(job)
    return job


def _screen_shadow_finish(sh) -> None:
    """남은 그림자를 최대 SCREEN_SHADOW_WAIT_S초 기다려 비교·기록한다. 무엇이 실패해도 던지지 않는다."""
    if sh is None:
        return
    try:
        from concurrent.futures import wait
        jobs = sh['jobs']
        late = set()
        if jobs:
            _done, late = wait([j['fut'] for j in jobs], timeout=SCREEN_SHADOW_WAIT_S)
        sh['pool'].shutdown(wait=False, cancel_futures=True)
        rows = []
        for j in jobs:
            if j['fut'] in late:
                res = {'status': 'timeout', 'verdict': None, 'ms': None, 'detail': ''}
            else:
                try:
                    res = j['fut'].result()
                except Exception as e:      # _screen_shadow_batch는 던지지 않지만 — 그래도 그 배치만 오류로
                    res = {'status': 'error', 'verdict': None, 'ms': None, 'detail': str(e)[:200]}
            rows.extend(_screen_shadow_rows(j['view'], j['prod'], res, sh['criteria_hash']))
        heads = [r for r in rows if r['kind'] == 'batch']
        if not heads:
            return
        st = {}
        for r in heads:
            st[r['status']] = st.get(r['status'], 0) + 1
        rel = [r for r in rows if r['kind'] == 'relevance']
        n_tag = sum(1 for r in rows if r['kind'] == 'tags')
        only_prod = sum(1 for r in rel if r['prod_relevant'])
        saved = _save_shadow_rows(rows)
        print(f'[선별 그림자] {SCREEN_SHADOW_MODEL} 배치 {len(heads)}개('
              + ', '.join(f'{k} {v}' for k, v in sorted(st.items()))
              + f') · 관련 갈림 {len(rel)}건(4.5만 관련 {only_prod} / 5.5만 관련 {len(rel) - only_prod})'
              f' · 태그 갈림 {n_tag}건 · 기록 {saved}/{len(rows)}행')
    except Exception as e:
        print(f'[선별 그림자] 마무리 실패(무시): {str(e)[:120]}')


def _save_shadow_rows(rows: list) -> int:
    """news_screen_shadow에 넣는다(500행씩). 넣은 행 수를 돌려준다 — 실패는 삼킨다(운영 영향 0)."""
    saved = 0
    for i in range(0, len(rows), 500):
        part = rows[i:i + 500]
        try:
            sb.table('news_screen_shadow').insert(part).execute()
            saved += len(part)
        except Exception as e:
            print(f'[선별 그림자] 기록 실패(무시): {str(e)[:120]}')
    return saved


# 주파수 안전망 — 이 네 단어가 제목·요약에 있으면 spectrum을 '추가'한다.
# 태그 판정은 여전히 Haiku가 하고, 이건 바닥(안전망)이지 대체가 아니다:
#   · 추가만 한다. Haiku가 붙인 태그는 절대 지우지 않는다.
#   · 네 단어로만 좁힌다. 늘리면 결국 키워드 대응표가 되고, 그러면 "기지국 개설허가"와
#     "기지국 투자 축소"가 같은 태그를 받는 문제로 되돌아간다(그걸 피하려고 LLM 판정을 쓴다).
# 도입 근거(2026-08-03 실측): 「과기정통부, 이동통신 무선국 검사 간소화한다」가 3회 연속 태그 0개로
# 나왔다. 요약에 무선국·기지국·안테나·전파법이 다 있는데도 AI가 '행정절차 개정'으로 읽어
# "확실하지 않으면 비워 둬라" 지시에 따라 비운 것. 같은 사안의 다른 기사들은 정상 판정돼서
# 프롬프트 문제라기보다 경계 사례로 보이나, 전파법은 이 팀의 핵심 법이라 놓치면 손해가 크다.
_SPECTRUM_ANCHORS = ('전파법', '무선국', '주파수 할당', '주파수 재할당', '전자파')


def _spectrum_safety_net(item: dict) -> None:
    """앵커 단어가 있는데 spectrum이 빠졌으면 추가한다(추가 전용). 발동 시 로그를 남긴다 —
    로그가 잦아지면 안전망이 아니라 프롬프트를 고쳐야 한다는 신호다."""
    tags = item.get('tags')
    if not isinstance(tags, list) or 'spectrum' in tags:
        return
    text = f"{item.get('title', '')} {item.get('_screen_text', '')}"
    hit = next((a for a in _SPECTRUM_ANCHORS if a in text), None)
    if hit:
        tags.append('spectrum')
        print(f"  [태그 보정] '{hit}' → spectrum 추가: {str(item.get('title'))[:44]}")


def screen_news_items(items: list) -> list:
    """수집분에서 SKT 관련 기사만 남긴다. 반환 목록은 입력 순서를 유지한다.

    - 소관 부처 인사 뉴스(is_ministry_personnel_news)는 판정 없이 무조건 통과 (지침 do-not).
    - ANTHROPIC_API_KEY 없음/클라이언트 생성 실패 → 전량 키워드 폴백.
    - 배치 단위 실패 → 그 배치만 키워드 폴백 (다른 배치 판정은 유지).
    - 판정에만 쓰는 '_screen_text' 키는 여기서 전부 제거한다 (DB 컬럼이 아님).
    - 분야 태그(news_feed.tags)와 사건 라벨(news_feed.event)을 같이 매긴다. 판정을 못 받은
      경로(인사 자동통과·키워드 폴백·모델이 생략)는 각각 []·''이며, 그 보장은 함수 끝의
      setdefault 두 줄 한 곳에 건다.
    """
    if not items:
        return []

    keep = [False] * len(items)
    personnel = 0
    cand_idx = []
    for n, it in enumerate(items):
        if is_ministry_personnel_news(it.get('title', '')):
            keep[n] = True            # 부처 인사 뉴스 — 항상 수집
            personnel += 1
        else:
            cand_idx.append(n)

    client = None
    criteria = ''
    if cand_idx and ANTHROPIC_API_KEY:
        try:
            criteria = load_news_criteria()
            client = anthropic.Anthropic(api_key=ANTHROPIC_API_KEY)
        except Exception as e:
            print(f'[선별] Haiku 초기화 실패: {str(e)[:80]}')
            client = None
    if cand_idx and client is None:
        print(f'[선별] AI 판정 불가 — RADIO_KEYWORDS 키워드 폴백 ({len(cand_idx)}건)')

    # 캐시 대조 — 같은 URL·같은 제목·같은 기준문으로 이미 무관 판정된 기사는 판정에서 뺀다.
    # client 없는 폴백 모드에서는 캐시를 쓰지 않는다(기준문을 못 읽었고, 키워드 판정은 공짜).
    cache_skip = 0
    criteria_hash = ''
    screen_cache = {}
    if cand_idx and client:
        criteria_hash = _screen_hash(criteria)
        screen_cache = _load_screen_cache(
            criteria_hash, [(items[n].get('url') or '').strip() for n in cand_idx])
        if screen_cache:
            remain = []
            for n in cand_idx:
                url = (items[n].get('url') or '').strip()
                if url and screen_cache.get(url) == _screen_hash(items[n].get('title') or ''):
                    cache_skip += 1       # keep[n]은 False 그대로 = 이전 판정 유지
                else:
                    remain.append(n)
            cand_idx = remain

    judged = len(cand_idx)
    rejected_rows = []                    # 이번에 AI가 무관 판정한 기사 → 캐시에 기록
    # 그림자(#318) — 켜져 있을 때만, 운영 판정과 나란히. 결과는 news_screen_shadow에만 쓴다.
    shadow = _screen_shadow_start(criteria_hash) if (cand_idx and client) else None
    n_batches = (len(cand_idx) + SCREEN_BATCH_SIZE - 1) // SCREEN_BATCH_SIZE
    for i in range(0, len(cand_idx), SCREEN_BATCH_SIZE):
        chunk = cand_idx[i:i + SCREEN_BATCH_SIZE]
        batch = [items[n] for n in chunk]
        shadow_job = _screen_shadow_submit(shadow, criteria, batch)   # 운영 호출보다 먼저 건다(나란히 돌게)
        verdict = _screen_batch_haiku(client, criteria, batch) if client else None
        if shadow_job is not None:
            shadow_job['prod'] = verdict      # None = 운영 실패·키워드 폴백 → 그 배치는 비교하지 않는다
        if verdict is None:
            if client:
                print(f'  [선별 배치 {i // SCREEN_BATCH_SIZE + 1}/{n_batches} 실패] '
                      f'키워드 폴백({len(batch)}건)')
            for n, it in zip(chunk, batch):
                keep[n] = _keyword_relevant(it)
        else:
            for pos, n in enumerate(chunk, 1):
                got = verdict.get(pos)      # None = 이 배치에서 무관 판정
                if got is not None:
                    keep[n] = True
                    items[n]['tags'] = got.get('tags') or []
                    items[n]['event'] = got.get('event') or ''
                    if got.get('urgency'):        # 미판정은 키를 만들지 않는다 — 개별 판정 폴백 대상
                        items[n]['urgency'] = got['urgency']
                    # ── 그림자 기록 (2026-09-13, #162 → 2026-09-20 #174 종료) ──────────
                    # 선별 콜이 등급을 내던 동안 news_feed.urgency_screen에 남겼다(1,534건, 일치 56% → 게이트 기각).
                    # #174부터 선별 콜은 등급을 내지 않으므로 이 값은 항상 ''이다. 컬럼·키는 남긴다 —
                    # 통과분 전건에 키가 있어야 PostgREST 벌크 upsert가 산다(#82 계열, 아래 setdefault와 한 쌍).
                    items[n]['urgency_screen'] = got.get('urgency') or ''
                else:
                    url = (items[n].get('url') or '').strip()
                    if url:
                        # ★ 모든 행의 키 집합 동일 ★ (PostgREST 벌크 upsert 요건)
                        rejected_rows.append({
                            'url': url,
                            'title_hash': _screen_hash(items[n].get('title') or ''),
                            'criteria_hash': criteria_hash,
                        })

    if client:
        _save_screen_cache(rejected_rows)
    _screen_shadow_finish(shadow)         # 남은 그림자 ≤ SCREEN_SHADOW_WAIT_S초 대기 → 비교·기록(던지지 않음)

    passed  = [it for n, it in enumerate(items) if keep[n]]
    dropped = [it for n, it in enumerate(items) if not keep[n]]
    print(f'[선별] 수집 {len(items)}건 → 캐시 건너뜀 {cache_skip}건 → 판정 {judged}건 '
          f'→ 관련 {len(passed)}건 (제외 {len(dropped)}건, 인사 자동통과 {personnel}건)')
    # #235: 제외 낱말(EXCLUDE_KEYWORDS)은 이제 AI 앞에서 걸지 않는다 — 그런 제목이 AI를 통과한 건수를 남겨
    # 스포츠·선거 기사가 새어 들어오는지 로그로 보이게 한다(지침 '틀렸을 때 무엇이 보이는가').
    ex_passed = [it for it in passed if not is_ministry_personnel_news(it.get('title') or '')
                 and any(k in (it.get('title') or '') for k in EXCLUDE_KEYWORDS)]
    if ex_passed:
        print(f'[선별] 제외 낱말 포함 통과 {len(ex_passed)}건: '
              + ' | '.join((it.get('title') or '')[:40] for it in ex_passed[:3]))

    # 캐시가 데워졌는데(300행+) 판정이 150건을 넘으면 캐시가 조용히 깨진 것 — 청구서가 아니라
    # 당일에 알기 위한 경보. 첫 실행(캐시 비어 있음)은 전량 판정이 정상이라 울리지 않는다.
    if len(screen_cache) >= 300 and judged > 150:
        try:
            notify.send_telegram(
                f'⚠️ [선별 캐시] 판정 {judged}건 — 정상(~70건)의 2배 이상입니다. '
                f'캐시 적중이 깨졌을 수 있습니다(기준문 변경 직후라면 정상). '
                f'수집 {len(items)}건, 캐시 건너뜀 {cache_skip}건.',
                chat_id=TELEGRAM_CHAT_ID)
        except Exception:
            pass
    for it in dropped[:5]:            # 기준문 조정용 표본 — 제외 사유 감시
        print(f'  [제외] {(it.get("title") or "")[:50]}')

    # 임시 키 제거(_screen_text는 DB 컬럼이 아니다) + tags·event 기본값 보장.
    # ★ tags·event setdefault는 반드시 이 한 지점에만 둘 것 ★
    #   PostgREST 벌크 upsert는 리스트 안 모든 객체의 키 집합이 같아야 한다. save_new_items가
    #   valid 리스트를 통째로 넘기므로, 태그·사건 라벨 없는 경로(키워드 폴백 / 부처 인사 자동통과 /
    #   모델이 tags·event 생략) 중 하나라도 키가 빠지면 upsert 전체가 터져 뉴스 수집이 전면 중단된다.
    #   통과 기사는 전부 이 루프를 지나므로 여기가 유일한 방어선이다.
    #   '기타' 태그를 만들지 말 것 — 구독자가 그것을 끌 수 있게 되어 판정 실패 기사가 조용히 사라진다.
    for it in passed:                     # 통과분만 — 탈락 기사에 안전망을 돌리면 보정 로그가 무관 기사로 오염된다
        it.setdefault('tags', [])         # 반드시 안전망보다 먼저 — 태그가 없는 기사가 바로 보정 대상이다
        it.setdefault('event', '')        # 사건 라벨 미판정은 빈 문자열(대시보드는 이때 제목 유사도로 되돌아간다)
        it.setdefault('urgency_screen', '')   # 그림자 기록(#162) — 인사 자동통과·키워드 폴백 경로는 여기서 채운다
        _spectrum_safety_net(it)          # 판정 누락 보정 — 아래 함수 주석 참조
    for it in passed:                     # 긴급도 판정 재료로 요약을 남긴다 — 키가 아니라 별도 dict(upsert 키 집합 불변)
        _st = (it.get('_screen_text') or '').strip()
        if _st and it.get('url'):
            _URGENCY_SUMMARY[it['url']] = _st
    for it in items:
        it.pop('_screen_text', None)      # 제거는 전체 대상 — 반환 규약(판정 전용 키는 여기서 전부 제거) 유지
    return passed


# 긴급도 판정용 네이버 요약(url → ≤300자, Google RSS 폴백이면 RSS 요약). 본문 수집이 실패한 기사(#200 이전에는
# Actions 전건)에서 이것이 없으면 긴급도는 **제목 한 줄**만 보고 매겨진다(2026-09-24 확인, #188).
# #250(결정 1(가))부터 별도 칸 news_feed.screen_text에 저장한다(grade_urgency가 모든 행에 키를 채움) — 대시보드의
# 팀 규칙 재적용이 수집 때와 같은 글을 보게 하려는 것. **content에는 여전히 넣지 않는다** — refetch_content.py의
# '100자 미만 = 재수집 대상' 조건이 깨진다(#188).
_URGENCY_SUMMARY: dict = {}

# 팀 규칙 적중(url → [{'team_id', 'urgency', 'rule_id'}], #250). grade_urgency가 채우고 save_new_items가 새로 저장된
# 기사만 team_urgency에 쓴다. **item 키로 넣지 말 것** — 기사 dict는 news_feed 벌크 upsert로 그대로 가서 없는 칸이
# 되거나 키 집합이 어긋난다(#82·#222).
_TEAM_RULE_HITS: dict = {}

# 문장 조건 판정 후보(url → [{'team_id', 'rule_ids', 'common', 'text'}], #251). grade_urgency가 낱말이 걸린 팀 문장 규칙을
# 모으고 queue_new_sentence_candidates가 판정 대기 행으로 만든다. _TEAM_RULE_HITS와 같은 이유로 item 키로 넣지 않는다(#82·#222).
_SENTENCE_CANDS: dict = {}

# 이번 실행에 **실제로 새로 저장된** 기사(url → news_id, #252) — save_new_items가 upsert 응답(ON CONFLICT DO NOTHING +
# representation = 새 행만)으로 채운다. 받는 단위별 알림(run_audience_alerts 'collect')의 후보는 여기 있는 기사만 —
# 응답에 없는 url은 동시 실행이 먼저 넣은 기사라 그 실행이 맡는다(#154 'upsert 반환값으로만 판단').
_INSERTED_IDS: dict = {}


# ═══════════════════════════════════════════════════════
#  Supabase 저장
# ═══════════════════════════════════════════════════════

def grade_urgency(valid: list, rules: list, classify=None, team_rules=None, check=None, propagate=None,
                  v2=None, grader=None, mirror_v1=None) -> dict:
    """⑤ 긴급도 — 공통 낱말 규칙(#216) + Haiku 판정을 합쳐 item['urgency'/'importance'/'urgency_rule']을 채운다.
    규칙은 AI보다 먼저 맞춰 본다(제목 + 네이버 요약만, 본문 금지). set 적중 = 그 값, AI 콜 생략 /
    min 적중 = AI를 돌린 뒤 하한만(max) / 적중 id는 값이 안 바뀌어도 urgency_rule에 남긴다(출처 표시·사내 정본).
    알림·큐·브리핑은 저장값(공통값)을 쓰므로 따로 고칠 곳이 없다.
    팀 층(#250): team_rules({team_id: 규칙들})가 있으면 기사마다 팀별로 team_rule_decision(기준 = 위에서 정한 **공통
    최종값**)을 돌려 적중을 _TEAM_RULE_HITS에 모은다 — item['urgency']는 바꾸지 않고, AI 콜도 늘지 않는다.
    문장 조건(#251): 판정 전이라 문장 규칙은 '안 걸림'으로 보고(team_rule_decision_judged, 판정 {}) 뒤 규칙이 정한다.
    낱말이 걸린 문장 규칙은 _SENTENCE_CANDS에만 모은다 — queue_new_sentence_candidates가 판정 대기 행으로 만들고, 판정과
    팀 행 고침은 같은 실행의 process_open_sentence_verdicts가 긴급 알림 **뒤에** 한다(여기서는 AI 0회 — 문장 규칙이 없으면
    종전과 바이트 단위로 같다).
    item['screen_text'] = 판정에 쓴 네이버 요약(없으면 None)을 **모든 행에** 채운다(#82·#222). 반환 = 로그용 집계.
    2차 확인(#268): 1차 AI가 긴급이면 check(제목, 본문, 요약)를 부른다 — 순서는 1차 → 2차(on이면 타영역 → 보통) → 낱말 min 하한.
    결과 네 칸 urgency_check_scope·_grade·_basis·_capped를 **모든 행에** 채운다(안 불렀거나 건너뜀·실패면 None).
    check 기본값은 urgency_second_check(URGENCY_CHECK_MODE 'off'면 없음) — classify를 넘긴 호출(시험)은 check도 넘겨야 2차가 돈다.
    내림 전파 그림자(#327): 기사 루프가 끝난 뒤 최종 긴급인 AI 판정 기사(set 규칙·낱말 하한 긴급 제외)를 모아 propagate(후보들)를
    **한 번** 부르고 두 칸 urgency_propagate_shadow_from·_at만 채운다(모든 행에 키, 안 불렀으면 None) — 등급은 건드리지 않는다.
    shadow라 min 하한 뒤에 불러도 같다(낱말 하한이 긴급인 기사는 건너뛰고, 보통·참고 하한은 긴급을 바꾸지 않는다). propagate 기본값은
    propagate_shadow_judge(PROPAGATE_MODE 'off'면 없음) — classify를 넘긴 호출(시험)은 propagate도 넘겨야 돈다.
    전파 on(PROPAGATE_MODE 'on', v2 재설계 §3-1): 같은 계기면 prior의 지금 등급으로 저장 → 낱말 min 하한을 한 번 더(전파 → min 하한),
    urgency_lowered_by 'propagate'·urgency_event_of = prior id. 합본 제목 기사는 후보에서 뺀다(ⓑ).
    판정기(v2 재설계 §2-1): grader = 'v1'(기본 — 부르는 쪽 save_new_items가 urgency_grader_mode()를 넘긴다) / 'shadow' / 'v2'. v2·shadow면
    v2(제목, 본문, 요약) — 기본 urgency_v2_judge, classify를 넘긴 호출(시험)은 v2도 넘겨야 돈다 — 를 set 규칙 밖 기사에 병렬로 건다
    (그림자는 v1 루프와 나란히, v2는 루프 전에 모은다). v2 성공 = 그 등급, 타영역이면 min(등급, 보통)(올리지 않는다), 그 뒤 낱말 min 하한.
    실패한 기사만 v1 경로(라벨 classify_urgency_fallback) + 2차 확인. 저장 칸(모든 행에 키): urgency_grader('rule'|'v1'|'v2'|'v1-fallback') ·
    urgency_v2_scope/_grade/_basis·urgency_reason(v2가 판정한 행) · urgency_lowered_by('check'|'propagate'|None) · urgency_event_of.
    2차 확인 네 칸은 v2에서 **v2 등급이 긴급(즉시대응)인 행에만** v2 출력으로(「check 칸 있음 = 1차 긴급이었다」 뜻 불변), 그림자면 v1 그대로.
    capped(영역 상한으로 내림)는 낱말 min 하한 **뒤에도** 긴급이 아닐 때만(14-11 A-5 — 하한이 긴급으로 되돌린 기사에 표지가 남지 않게).
    mirror(14절, 2026-12-13): 운영 값은 'v2'와 같은 길(v2 팔 = urgency_v2_mirror_judge — H3·블록 ② 없음), 같은 기사에 기록용 v1(mirror_v1 —
    기본 mirror_v1_record, 시험은 넘겨야 돈다)을 v2와 나란히 건다. 기록값은 _MIRROR_V1[url](저장은 save_mirror_v1_grades — upsert 행 키 아님, A3).
    표지: v2가 영역 상한으로 내림 = 'check'(A4 우선) / v1 최종 긴급 ∧ 운영 값 ≠ 긴급 = 'impact'. v1 2차 확인이 내린 기사('긴급>보통')는 표지 없음(A5).
    v2 실패 기사는 'v2' 모드처럼 v1-fallback(그 운영 v1 값이 기록값)."""
    production = classify is None
    if check is None and classify is None and URGENCY_CHECK_MODE in ('shadow', 'on'):
        check = urgency_second_check
    if propagate is None and classify is None and PROPAGATE_MODE in ('shadow', 'on'):
        propagate = propagate_shadow_judge
    grader = grader if grader in URGENCY_GRADER_MODES else 'v1'
    if grader != 'v1' and v2 is None:
        v2 = (urgency_v2_mirror_judge if grader == 'mirror' else urgency_v2_judge) if production else None
    if grader == 'mirror' and mirror_v1 is None:
        mirror_v1 = mirror_v1_record if production else None
    if v2 is None or (grader == 'mirror' and mirror_v1 is None):
        grader = 'v1'
    mirror = grader == 'mirror'
    _MIRROR_V1.clear()
    apply_cap = URGENCY_CHECK_MODE == 'on'
    prop_on = PROPAGATE_MODE == 'on'
    omnibus = _propagate_omnibus_active()
    classify = classify or classify_urgency
    team_rules = team_rules or {}
    hits, changed_n, skipped_ai = {}, 0, 0
    team_hits, team_err = {}, 0
    ck = _URGENCY_CHECK_RUN
    ck.clear()                                              # 실행당 한 번 부른다 — 집계는 이번 호출 것만
    _PROPAGATE_RUN.clear()
    _PROPAGATE_HITS.clear()
    _URGENCY_V2_RUN.clear()
    _URGENCY_V2_RUN['mode'] = grader
    prop_cands = []                                         # 내림 전파 그림자 후보(#327) — 루프 뒤 한 번에
    prop_hit = {}                                           # id(기사) → 낱말 규칙 적중(전파 on 뒤 min 하한을 다시 건다)
    pre_hits, v2h, v2_res, m1_res = None, None, {}, {}
    if grader != 'v1':                                      # v2 판정을 먼저 건다(규칙 set 기사는 AI 없음 — v1과 같다)
        pre_hits = [urgency_rules.match_urgency_rules(rules, it.get('title', ''), _URGENCY_SUMMARY.get(it.get('url', ''), ''))
                    for it in valid]
        jobs = [(n, it.get('title', ''), it.get('content', '') or '', _URGENCY_SUMMARY.get(it.get('url', ''), ''))
                for n, it in enumerate(valid) if not (pre_hits[n] and pre_hits[n]['mode'] == 'set')]
        v2h = _v2_run_start(jobs, v2)
        m1h = None
        if mirror:                                          # 기록용 v1 — 낱말 하한이 긴급이면 어차피 긴급(호출 없음, 운영 2차 확인 ⓐ와 같다)
            # v2와 나란히 건다(알림 경로를 늘리지 않게) — v2가 실패할 기사는 미리 모르므로 그 기사에도 불리고, 그 기록은 버린다
            # (v1-fallback 행의 기록 = 운영 v1 값). 드문 경우의 Haiku 4.5 한 번 — 캐시 접두는 운영 1차와 같다.
            m1h = _mirror_v1_start([j for j in jobs if not (pre_hits[j[0]] and pre_hits[j[0]]['level'] == '긴급')], mirror_v1)
        if grader in ('v2', 'mirror'):
            v2_res = _v2_run_collect(v2h)
        if mirror:
            m1_res = _mirror_v1_collect(m1h)
    for n, item in enumerate(valid):
        url = item.get('url', '')
        summary = _URGENCY_SUMMARY.get(url, '')
        hit = pre_hits[n] if pre_hits is not None else urgency_rules.match_urgency_rules(rules, item.get('title', ''), summary)
        res = None                                          # 2차 확인 결과(부른 경우만)
        capped = None
        v2r = v2_res.get(n) if grader in ('v2', 'mirror') else None
        if hit and hit['mode'] == 'set':
            val = hit['level']                              # 공통 AI 생략
            skipped_ai += 1
            item['urgency_grader'] = 'rule'
        elif v2r is not None and v2r.get('ok'):             # v2 판정(설계 §2-1) — 2차 확인 호출 없음, 영역 상한을 같은 자리에서
            item['urgency_grader'] = 'v2'
            val = v2r['grade']
            # 영역 상한 — [지정 사건](대표–장차관 만남)은 영역을 묻지 않으므로 뺀다(설계 12-10 §4)
            cap_scope = v2r['scope'] == '타영역' and v2r.get('basis') != URGENCY_V2_MEET
            if cap_scope and _URGENCY_V2_RANK[val] > _URGENCY_V2_RANK['보통']:
                val = '보통'
            if hit:                                         # min — v2 값(영역 상한 뒤)에 하한
                val, _, changed = urgency_rules.combine(hit, val)
                changed_n += int(changed)
            if v2r['grade'] == '긴급':                      # check 칸 = 1차(v2) 긴급 행에만, capped = 긴급 ∧ 타영역(만남 제외)
                res = {'scope': v2r['scope'], 'grade': v2r['grade'], 'basis': v2r['basis']}
                capped = cap_scope and val != '긴급'        # 낱말 하한이 긴급으로 되돌렸으면 내린 것이 아니다(14-11 A-5)
        else:
            if grader in ('v2', 'mirror'):                  # v2 실패한 기사 — v1 경로 그대로(1차 라벨만 폴백으로)
                item['urgency_grader'] = 'v1-fallback'
                with api_usage.site_label(URGENCY_V2_FALLBACK_SITE):
                    val = classify(item.get('title', ''), item.get('content', '') or '', summary)
            else:
                item['urgency_grader'] = 'v1'
                val = classify(item.get('title', ''), item.get('content', '') or '', summary)
            if val == '긴급' and check:
                ck['target'] = ck.get('target', 0) + 1
                if hit and hit['level'] == '긴급':          # ⓐ 낱말 하한이 긴급 — 어차피 긴급
                    ck['skip_rule'] = ck.get('skip_rule', 0) + 1
                elif ck.get('fail', 0) >= URGENCY_CHECK_MAX_FAIL:   # 차단기 — 이 실행의 나머지는 긴급 그대로(알림 지연 상한)
                    ck['fail'] += 1
                else:
                    got = check(item.get('title', ''), item.get('content', '') or '', summary)
                    if not isinstance(got, dict):
                        ck['fail'] = ck.get('fail', 0) + 1
                    elif got.get('skip'):                   # ⓑ 사람의 즉시대응 유사 사례
                        ck['skip_human'] = ck.get('skip_human', 0) + 1
                    elif got.get('scope') in _URGENCY_CHECK_SCOPES:
                        res = got
                        ck['called'] = ck.get('called', 0) + 1
                        capped = apply_cap and got['scope'] == '타영역'
                        if got['scope'] == '타영역':
                            ck['other'] = ck.get('other', 0) + 1
                        if capped:
                            val = '보통'
                    else:
                        ck['fail'] = ck.get('fail', 0) + 1
            if hit:                                         # min — AI 값(2차 뒤)에 하한
                val, _, changed = urgency_rules.combine(hit, val)
                changed_n += int(changed)
        if hit:
            hits[hit['id']] = hits.get(hit['id'], 0) + 1
        item['urgency'] = val
        item['importance'] = val
        item['urgency_rule'] = hit['id'] if hit else None   # 모든 행에 키(벌크 upsert 키 집합 동일, #82)
        # 2차 확인 네 칸 — 모든 행에 키(#82·#222). 그림자면 capped=False(등급 불변), 안 불렀으면 전부 None
        item['urgency_check_scope'] = res['scope'] if res else None
        item['urgency_check_grade'] = res.get('grade') if res else None
        item['urgency_check_basis'] = res.get('basis') if res else None
        item['urgency_check_capped'] = capped
        # v2 재설계 칸(2026-11-09) — 모든 행에 키(#82·#222). v2 칸은 v2가 판정한 행만(그림자면 루프 뒤에 채운다)
        ok2 = bool(v2r and v2r.get('ok') and item['urgency_grader'] == 'v2')
        item['urgency_v2_scope'] = v2r['scope'] if ok2 else None
        item['urgency_v2_grade'] = v2r['grade'] if ok2 else None
        item['urgency_v2_basis'] = v2r['basis'] if ok2 else None
        item['urgency_reason'] = v2_reason_text(v2r) if ok2 else None     # impact가 있으면 「[공통] 이유」 꼴
        lowered = 'check' if capped else None
        if mirror:                                          # 기록용 v1 최종값(1차 → 2차 → min 하한) + 'impact' 표지(A2·A4·A5)
            if item['urgency_grader'] == 'v2':
                v1rec = _mirror_v1_final(m1_res.get(n, URGENCY_MIRROR_PENDING)
                                         if not (hit and hit['level'] == '긴급') else '긴급', hit)
                if not capped and val != '긴급' and v1rec == '긴급':
                    lowered = URGENCY_LOWERED_IMPACT
            elif item['urgency_grader'] == 'rule':
                v1rec = val                                 # set 규칙 — 두 기준이 같다
            else:                                           # v1-fallback — 운영 값이 곧 v1(2차 확인이 내렸으면 그 표시)
                v1rec = URGENCY_MIRROR_V1_CAPPED if (capped and val != '긴급') else val
            if url:
                _MIRROR_V1[url] = v1rec
        item['urgency_lowered_by'] = lowered
        item['urgency_event_of'] = None
        # 내림 전파 그림자 두 칸(#327) — 모든 행에 키, 루프 뒤 propagate가 판정한 행만 채운다. 후보 = 최종 긴급인 AI 판정 기사
        # (set 규칙은 AI 없음, 낱말 하한 긴급은 어차피 긴급 — 2차 확인과 같은 건너뜀; 사람 즉시대응 사례는 propagate가 건너뛴다)
        item['urgency_propagate_shadow_from'] = None
        item['urgency_propagate_shadow_at'] = None
        if propagate and val == '긴급' and omnibus and is_omnibus_title(item.get('title', '')) and \
                not (hit and hit['mode'] == 'min' and hit['level'] == '긴급') and not (hit and hit['mode'] == 'set'):
            _PROPAGATE_RUN['skip_omnibus'] = _PROPAGATE_RUN.get('skip_omnibus', 0) + 1   # ⓑ 새 기사 쪽이 합본(on에서만)
        elif propagate and val == '긴급' and not hit:
            prop_cands.append(item)
        elif propagate and val == '긴급' and hit['mode'] == 'min' and hit['level'] == '긴급':
            _PROPAGATE_RUN['skip_rule'] = _PROPAGATE_RUN.get('skip_rule', 0) + 1
        elif propagate and val == '긴급' and hit['mode'] == 'min':
            prop_cands.append(item)
            prop_hit[id(item)] = hit
        # 수집 때 본 검색 요약 — 모든 행에 키(없으면 None: postgrest 벌크 upsert는 빠진 칸을 NULL로 채운다, #222)
        item['screen_text'] = summary or None
    if grader == 'shadow':                                  # 그림자 — v1 루프와 나란히 돈 v2를 모아 기록 칸에만(운영 칸 불변)
        v2_res = _v2_run_collect(v2h)
        for n, item in enumerate(valid):
            r = v2_res.get(n)
            if r and r.get('ok'):
                item['urgency_v2_scope'], item['urgency_v2_grade'] = r['scope'], r['grade']
                item['urgency_v2_basis'], item['urgency_reason'] = r['basis'], v2_reason_text(r)
    if grader != 'v1':
        _v2_tally(v2_res, _URGENCY_V2_RUN)
    if mirror:
        vals = list(_MIRROR_V1.values())
        print(f"[거울] 옛 기준 기록 {len(vals)}건(긴급 {vals.count('긴급')} · 2차 확인 내림 {vals.count(URGENCY_MIRROR_V1_CAPPED)}"
              f" · 미판정 {vals.count(URGENCY_MIRROR_PENDING)}) · 새 기준이 내림 impact "
              f"{sum(1 for it in valid if it.get('urgency_lowered_by') == URGENCY_LOWERED_IMPACT)} · 영역 상한 "
              f"{sum(1 for it in valid if it.get('urgency_lowered_by') == 'check' and it.get('urgency_grader') == 'v2')}")
    if prop_cands:
        if prop_on:
            _grade_propagate_on(prop_cands, propagate, prop_hit)
        else:
            _grade_propagate_shadow(prop_cands, propagate)
    if grader != 'v1':                                      # 저장될 운영 등급의 긴급 수(전파 on까지 뒤) — 그림자 비교용
        _URGENCY_V2_RUN['prod_urgent'] = sum(1 for it in valid if it.get('urgency') == '긴급')
        _URGENCY_V2_RUN['ai_rows'] = sum(1 for it in valid if it.get('urgency_grader') != 'rule')
    # ── 팀 층(#250) — 공통값(전파 on까지 끝난 최종값)이 정해진 뒤. 팀별 적중만 옆 dict에 모은다(item 키 금지) ──
    for item in valid:
        url = item.get('url', '')
        val = item['urgency']
        _TEAM_RULE_HITS.pop(url, None)
        _SENTENCE_CANDS.pop(url, None)
        if team_rules:
            try:
                # 입력 글 = 대시보드 재적용과 같은 rule_input_text(screen_text, …) — 새 기사는 두 경로가 같은 글을 본다
                text = urgency_rules.rule_input_text(item['screen_text'], '')
                got, cands = [], []
                for tid, trules in team_rules.items():
                    # 문장 규칙(#251)은 아직 판정이 없다({}) = '안 걸림' → 뒤 규칙이 정한다. 문장 규칙이 없으면
                    # team_rule_decision과 같다(공용 함수 계약 — 케이스 파일 urgency_team_cases.json).
                    dec = urgency_rules.team_rule_decision_judged(trules, item.get('title', ''), text, val, {})
                    if dec:
                        got.append({'team_id': tid, 'urgency': dec['level'], 'rule_id': dec['rule_id']})
                    rids = urgency_rules.sentence_candidates(trules, item.get('title', ''), text, {})
                    if rids:
                        cands.append({'team_id': tid, 'rule_ids': rids, 'common': val, 'text': text})
                if got and url:
                    _TEAM_RULE_HITS[url] = got
                    for g in got:
                        team_hits[g['team_id']] = team_hits.get(g['team_id'], 0) + 1
                if cands and url:
                    _SENTENCE_CANDS[url] = cands
            except Exception as e:                          # fail-open — 팀 층 오류가 공통 판정·수집을 막으면 안 된다
                team_err += 1
                if team_err == 1:
                    print(f'[팀 규칙] 판정 오류(그 기사는 모든 팀이 공통값): {str(e)[:80]}')
    if grader != 'v1':
        _v2_log_and_save(_URGENCY_V2_RUN, save=production)
    if hits:
        print(f'[규칙] 적중 {sum(hits.values())}건 (' + ', '.join(f'{k}×{v}' for k, v in hits.items()) +
              f', 값 변경 {changed_n}건, AI 생략 {skipped_ai}건)')
    else:
        print('[규칙] 적중 0건')
    if ck.get('target'):
        print(f"[2차 확인] AI 긴급 {ck['target']}건 · 확인 {ck.get('called', 0)} · 타영역 {ck.get('other', 0)}"
              + ('(보통으로 내림)' if apply_cap else '(그림자 — 등급 불변)')
              + f" · 건너뜀 규칙 {ck.get('skip_rule', 0)}·사람 사례 {ck.get('skip_human', 0)} · 실패 {ck.get('fail', 0)}")
    if team_rules:
        print(f'[팀 규칙] 적중 {sum(team_hits.values())}건({len(team_hits)}팀)'
              + (f' · 판정 오류 {team_err}건' if team_err else ''))
    return {'hits': hits, 'changed': changed_n, 'skipped_ai': skipped_ai, 'team_hits': team_hits}


def _grade_propagate_shadow(cands: list, propagate) -> None:
    """grade_urgency의 내림 전파 그림자 단계(#327) — propagate(후보들) 결과를 두 칸에만 쓴다. **등급 칸(urgency·importance)은
    읽지도 쓰지도 않는다**(그림자 — 시험이 이 함수의 글에서 두 칸 접근을 찾는다). 같은 계기면 _from = 운영자 내림 기사 id, 대조한 기사는 _at = 지금(같음·다름 모두). 어떤 실패도 삼킨다."""
    run = _PROPAGATE_RUN
    t0 = time.time()
    try:
        got = propagate(cands)
    except Exception as e:
        got = None
        run['error'] = run.get('error', 0) + 1
        print(f'[내림 전파·그림자] 오류(무시 — 등급 그대로): {str(e)[:100]}')
    now_iso = datetime.now(timezone.utc).isoformat()
    same = diff = 0
    for it, g in zip(cands, got if isinstance(got, list) else []):
        if g is None:
            continue
        it['urgency_propagate_shadow_at'] = now_iso
        if isinstance(g, dict) and g.get('id'):
            it['urgency_propagate_shadow_from'] = g['id']
            if it.get('url'):
                _PROPAGATE_HITS[it['url']] = g.get('title') or ''
            same += 1
            print(f"  🔽(그림자) {(it.get('title') or '')[:50]} ← 운영자 내림 {(g.get('title') or '')[:50]}")
        else:
            diff += 1
    run['same'], run['diff'] = same, diff
    if 'pool' in run and not run['pool']:
        tail = '72시간 안 운영자 내림 없음 — 호출 안 함'
    else:
        tail = (f"내림 풀 {run.get('pool', 0)} → prior {run.get('prior', 0)} · 호출 {run.get('calls', 0)} · "
                f"같은 계기 {same} · 다름 {diff} · 실패 {run.get('fail', 0)}"
                + (f" · 상한으로 안 부름 {run['capped']}" if run.get('capped') else '')
                + (f" · 오류 {run['error']}" if run.get('error') else ''))
    print(f"[내림 전파·그림자] 후보 {len(cands)}건(사람 사례 건너뜀 {run.get('skip_human', 0)}, 낱말 하한 긴급 건너뜀 "
          f"{run.get('skip_rule', 0)}) · {tail} · {time.time() - t0:.1f}s — 등급·알림 불변")


def _grade_propagate_on(cands: list, propagate, hit_of: dict) -> None:
    """grade_urgency의 내림 전파 **on** 단계(v2 재설계 §3-1 — PROPAGATE_MODE 'on'일 때만, 지금은 꺼져 있다). 판정은 그림자와 같은 함수
    (propagate = propagate_shadow_judge — 재보도 대조 바이트 그대로, prior 고르기 = ①-2). 같은 계기면 그 기사 등급 = prior의 **지금** 등급
    (보통·참고, 모르면 보통) → 낱말 min 하한을 다시(전파 → min 하한), urgency_lowered_by 'propagate', urgency_event_of = prior id,
    urgency_propagate_shadow_from = prior id(뜻: on이면 「전파로 내린 원천 id」), _at = 지금. importance_feedback에는 쓰지 않는다(#327).
    어떤 실패도 삼킨다(fail-open — 등급은 그대로 긴급)."""
    run = _PROPAGATE_RUN
    t0 = time.time()
    try:
        got = propagate(cands)
    except Exception as e:
        got = None
        run['error'] = run.get('error', 0) + 1
        print(f'[내림 전파] 오류(무시 — 등급 그대로): {str(e)[:100]}')
    now_iso = datetime.now(timezone.utc).isoformat()
    same = diff = lowered = 0
    for it, g in zip(cands, got if isinstance(got, list) else []):
        if g is None:
            continue
        it['urgency_propagate_shadow_at'] = now_iso
        if not (isinstance(g, dict) and g.get('id')):
            diff += 1
            continue
        same += 1
        to = _PROPAGATE_PRIOR_GRADE.get(g['id'])
        to = to if to in ('보통', '참고') else '보통'
        hit = hit_of.get(id(it))
        if hit:
            to, _, _ = urgency_rules.combine(hit, to)
        it['urgency_propagate_shadow_from'] = g['id']
        if to == '긴급':                       # min 하한이 긴급을 되돌린 꼴(후보에서 이미 빼므로 드묾) — 내리지 않는다
            continue
        it['urgency'] = to
        it['importance'] = to
        it['urgency_lowered_by'] = 'propagate'
        it['urgency_event_of'] = g['id']
        lowered += 1
        if it.get('url'):
            _PROPAGATE_HITS[it['url']] = g.get('title') or ''
        print(f"  🔽 내림 전파 → {to}: {(it.get('title') or '')[:50]} ← 운영자 내림 {(g.get('title') or '')[:50]}")
    run['same'], run['diff'], run['lowered'] = same, diff, lowered
    print(f"[내림 전파] 후보 {len(cands)}건(사람 사례 건너뜀 {run.get('skip_human', 0)}, 낱말 하한 긴급 건너뜀 {run.get('skip_rule', 0)}, "
          f"합본 건너뜀 {run.get('skip_omnibus', 0)}) · 내림 풀 {run.get('pool', 0)}(복원 원인 제외 {run.get('banned', 0)}) → prior "
          f"{run.get('prior', 0)} · 호출 {run.get('calls', 0)} · 같은 계기 {same}(내림 {lowered}) · 다름 {diff} · 실패 {run.get('fail', 0)}"
          + (f" · 오류 {run['error']}" if run.get('error') else '') + f' · {time.time() - t0:.1f}s')


def _v2_log_and_save(run: dict, save: bool = True) -> None:
    """v2 판정기 실행 집계 → 로그 한 줄 + (운영 실행이면) app_config urgency_v2_stats의 오늘(KST) 칸에 더한다(최근 8일만 남김).
    하루 줄(urgency_v2_daily_notice)·그림자 판정 기준(설계 §6-3 ①②④⑥)의 재료. 실패는 삼킨다."""
    if not run.get('target'):
        if run.get('mode') and run.get('mode') != 'v1':
            print(f"[v2 판정기·{run['mode']}] AI 판정 대상 0건")
        return
    fails = {k[5:]: v for k, v in run.items() if k.startswith('fail_')}
    avg = run.get('ms_sum', 0) / max(1, run.get('ms_n', 0))
    print(f"[v2 판정기·{run.get('mode')}] 대상 {run['target']} · 성공 {run.get('ok', 0)} · 실패 {sum(fails.values())}"
          + (f"({', '.join(f'{k} {v}' for k, v in sorted(fails.items()))})" if fails else '')
          + f" · 모순 {run.get('contradict', 0)} · v2 긴급 {run.get('v2_urgent', 0)}(운영 긴급 {run.get('prod_urgent', 0)}) · 평균 {avg:.0f}ms"
          + (' — 그림자: 운영 등급은 v1' if run.get('mode') == 'shadow' else ''))
    if not save:
        return
    try:
        today = datetime.now(KST).strftime('%Y-%m-%d')
        rows = sb.table('app_config').select('value').eq('key', URGENCY_V2_STATS_KEY).limit(1).execute().data or []
        raw = rows[0].get('value') if rows else None
        allv = json.loads(raw) if isinstance(raw, str) and raw else (raw if isinstance(raw, dict) else {})
        day = allv.get(today) or {}
        for k in ('target', 'ok', 'contradict', 'v2_urgent', 'prod_urgent', 'ai_rows', 'ms_sum', 'ms_n', 'breaker_runs'):
            day[k] = day.get(k, 0) + int(run.get(k, 0) or 0)
        for k, v in fails.items():
            day['fail_' + k] = day.get('fail_' + k, 0) + int(v)
        day['runs'] = day.get('runs', 0) + 1
        day['mode'] = run.get('mode')
        allv[today] = day
        keep = sorted(allv)[-8:]
        allv = {k: allv[k] for k in keep}
        sb.table('app_config').upsert({'key': URGENCY_V2_STATS_KEY, 'value': json.dumps(allv, ensure_ascii=False)},
                                      on_conflict='key').execute()
    except Exception as e:
        print(f'[v2 판정기] 하루 집계 저장 실패(무시): {str(e)[:100]}')


def urgency_v2_daily_notice(grader: str) -> bool:
    """v2 판정기가 켜졌거나 그림자일 때 하루 한 번(KST 06시 뒤 첫 실행) 어제 집계를 운영자 봇 한 줄로(설계 §2-1·§6-3).
    보낸 뒤에만 표시(app_config urgency_v2_notice_alerted = 어제 날짜). v1이면 조회도 안 한다. 실패는 삼킨다.
    mirror 꼬리(mirror 또는 되돌린 뒤 72시간)면 거울 부분(_mirror_daily_text — 14-11 B4)을 붙인다(v2 집계가 없는 날도 그것만)."""
    tail = mirror_tail_on()
    if grader == 'v1' and not tail:
        return False
    try:
        now_kst = datetime.now(KST)
        if now_kst.hour < 6:
            return False
        yday = (now_kst - timedelta(days=1)).strftime('%Y-%m-%d')
        mk = sb.table('app_config').select('value').eq('key', URGENCY_V2_NOTICE_MARK).limit(1).execute().data or []
        if mk and str(mk[0].get('value') or '') == yday:
            return False
        rows = sb.table('app_config').select('value').eq('key', URGENCY_V2_STATS_KEY).limit(1).execute().data or []
        raw = rows[0].get('value') if rows else None
        allv = json.loads(raw) if isinstance(raw, str) and raw else {}
        d = allv.get(yday)
        extra = _mirror_daily_text(now_kst) if tail else ''
        if (not d or not d.get('target')) and not extra:
            return False
        parts = []
        if d and d.get('target'):
            fails = {k[5:]: v for k, v in d.items() if k.startswith('fail_')}
            nf = sum(fails.values())
            avg = d.get('ms_sum', 0) / max(1, d.get('ms_n', 0))
            mode = {'shadow': '그림자(운영 등급은 v1)', 'mirror': '거울(운영 = 새 기준, 옛 기준은 기록)'}.get(d.get('mode'), '켬')
            parts.append(f"📊 v2 판정기 {mode} — {yday} AI 판정 {d['target']}건 · v2 긴급 {d.get('v2_urgent', 0)}(운영 긴급 {d.get('prod_urgent', 0)}) · "
                         f"실패 {nf}({nf / d['target']:.1%})" + (f" [{', '.join(f'{k} {v}' for k, v in sorted(fails.items()))}]" if fails else '')
                         + f" · 모순 {d.get('contradict', 0)}({d.get('contradict', 0) / d['target']:.1%}) · 차단기 걸린 실행 {d.get('breaker_runs', 0)}"
                         + f" · 예산 초과 {fails.get('budget', 0)} · 평균 {avg:.0f}ms · 실행 {d.get('runs', 0)}")
        if extra:
            parts.append(extra)
        text = '\n'.join(parts)
        ok = notify.send_telegram(text, chat_id=TELEGRAM_CHAT_ID)
        if ok:
            sb.table('app_config').upsert({'key': URGENCY_V2_NOTICE_MARK, 'value': yday}, on_conflict='key').execute()
        return bool(ok)
    except Exception as e:
        print(f'[v2 판정기] 하루 줄 실패(무시): {str(e)[:100]}')
        return False


def propagate_restore_alert() -> bool:
    """전파 on 안전장치(10-28 판정 §4): 전날(KST) 전파로 내린 기사 ≥ PROPAGATE_RESTORE_ALERT_MIN이고 그중 운영자가 다시 긴급으로 올린
    (urgency_check_restored_at 있음) 비율 ≥ PROPAGATE_RESTORE_ALERT_RATIO면 운영자 봇 한 줄(하루 한 번, 보낸 뒤에만 표시).
    PROPAGATE_MODE 'on'이 아니면 조회도 안 한다. 실패는 삼킨다."""
    if PROPAGATE_MODE != 'on':
        return False
    try:
        now_kst = datetime.now(KST)
        start = (now_kst - timedelta(days=1)).replace(hour=0, minute=0, second=0, microsecond=0)
        end = start + timedelta(days=1)
        yday = start.strftime('%Y-%m-%d')
        mk = sb.table('app_config').select('value').eq('key', _PROPAGATE_RESTORE_MARK).limit(1).execute().data or []
        if mk and str(mk[0].get('value') or '') == yday:
            return False
        rows = sb.table('news_feed').select('id,urgency_check_restored_at').eq('urgency_lowered_by', 'propagate') \
            .gte('created_at', start.astimezone(timezone.utc).isoformat()) \
            .lt('created_at', end.astimezone(timezone.utc).isoformat()).limit(1000).execute().data or []
        total = len(rows)
        back = sum(1 for r in rows if r.get('urgency_check_restored_at'))
        if total < PROPAGATE_RESTORE_ALERT_MIN or back / max(1, total) < PROPAGATE_RESTORE_ALERT_RATIO:
            return False
        ok = notify.send_telegram(f'⚠️ 내림 전파 — {yday} 전파로 내린 {total}건 중 {back}건({back / total:.0%})을 운영자가 다시 긴급으로 '
                                  f'올렸습니다(경보선 {PROPAGATE_RESTORE_ALERT_RATIO:.0%}). 전파가 다른 사건을 같은 계기로 보고 있을 수 있습니다 — '
                                  'news_feed.urgency_lowered_by = propagate 목록을 확인하고, 필요하면 PROPAGATE_MODE를 shadow로 되돌려 주세요.',
                                  chat_id=TELEGRAM_CHAT_ID)
        if ok:
            sb.table('app_config').upsert({'key': _PROPAGATE_RESTORE_MARK, 'value': yday}, on_conflict='key').execute()
        return bool(ok)
    except Exception as e:
        print(f'[내림 전파] 복원 비율 경보 확인 실패(무시): {str(e)[:100]}')
        return False


def save_new_items(items: list, existing_data: tuple) -> list:
    """규칙1: 15일 이내 & 날짜 확인된 신규 기사만 저장
    existing_data: (existing_urls: set, existing_titles: set)
    URL + 제목 이중 중복 체크 (Google RSS 리다이렉트 URL 대응)

    순서(2026-08-03 재배치): 중복 제거 → ①조기 날짜 필터 → ②Haiku 관련성 선별
    → ③본문 수집 → ④날짜 필터 → ⑤긴급도 분류 → 저장.
    본문 수집·긴급도 분류는 선별 통과분에만 돈다(둘 다 건당 비용이 큰 단계).
    """
    existing_urls, existing_titles = existing_data
    _INSERTED_IDS.clear()                       # 이번 실행에 새로 저장된 기사만 팀 알림 후보(#252) — 이른 반환에도 비어 있게
    now_kst = datetime.now(KST)
    cutoff_72h = now_kst - timedelta(days=15)   # 저장 기준: 15일 이내
    seen_urls   = set(existing_urls)
    seen_titles = set(existing_titles)
    unique_new = []
    for item in items:
        url   = item.get('url', '')
        title = item.get('title', '')
        # URL 중복 체크
        if url and url in seen_urls:
            continue
        # 제목 중복 체크 (Google RSS ↔ 직접 크롤링 간 같은 기사 방지)
        if title and title in seen_titles:
            continue
        if url:
            seen_urls.add(url)
        if title:
            seen_titles.add(title)
        # # 으로 시작하는 제목(태그/토픽 페이지) 제외
        if title.startswith('#'):
            continue
        unique_new.append(item)

    if not unique_new:
        print('[저장] 신규 항목 없음')
        return []

    # ① 조기 날짜 필터 — 발행일이 이미 확정된 오래된 기사는 선별·본문 수집 전에 뺀다.
    #    (뒤의 ④ 필터와 기준은 같다. 판정·본문 토큰을 어차피 버릴 기사에 쓰지 않으려는 것)
    #    발행일 불명분은 본문 수집이 날짜를 채울 수 있으므로 여기서 버리지 않는다.
    fresh, stale_old = [], 0
    for item in unique_new:
        pub = item.get('published_at', '')
        if pub:
            try:
                from dateutil import parser as _dtp0
                pub_dt0 = _dtp0.parse(pub)
                if pub_dt0.tzinfo is None:
                    pub_dt0 = pub_dt0.replace(tzinfo=KST)
                if pub_dt0 < cutoff_72h:
                    stale_old += 1
                    continue
            except Exception:
                pass      # 파싱 실패는 통과 — 뒤의 정식 필터가 처리
        fresh.append(item)
    if stale_old:
        print(f'[필터] {stale_old}건 15일 초과 — 선별 전 제외')
    unique_new = fresh
    if not unique_new:
        print('[저장] 유효한 신규 항목 없음')
        return []

    # ② 관련성 1차 선별 (Haiku) — 통과분만 본문 수집·긴급도 분류로 넘긴다.
    #    제외분은 저장하지 않는다. 저장해 두면 대시보드·RAG·브리핑 모집단이 그대로 오염되고,
    #    url UNIQUE 때문에 나중에 되살리기도 어렵다. 놓침이 걱정되면 기준문(app_config)을
    #    고치는 쪽이 맞다 — 제외 표본은 위 로그에 남는다.
    unique_new = screen_news_items(unique_new)
    if not unique_new:
        print('[저장] 선별 통과 항목 없음')
        return []

    # ③ 본문 수집 및 발행일 확정 — Actions·PC 공통 (2026-09-24, #200)
    #    2026-06-04(334ff2c)부터 Actions에서는 "미국 IP라 한국 뉴스 사이트가 막힌다"며 이 단계를 건너뛰었는데,
    #    실측 기록이 없던 가정이었다. 2026-09-24 tools_gov_reachability.py 뉴스 진단: Actions 데이터센터 IP에서
    #    상위 도메인 7곳 중 6곳 본문 열림(한국 IP와 동일, 위장 불필요). 당시 진짜 문제는 선별이 없던 시절
    #    매시 최대 500건을 8초 타임아웃으로 긁던 실행 시간이었고, 지금은 선별 통과분만이라 10분 창당
    #    중앙값 2건·p90 9건·최대 54건(최악 ≈8분 < job timeout 30분, concurrency 그룹이 겹침 방지).
    #    본문이 있어야 ⑤ 긴급도 판정이 제목+요약이 아니라 본문(600자)을 본다.
    #    실패·빈 껍데기(#113 유형: HTTP 200에 본문 없음)는 content를 비워 두어 refetch_content(lampmanH-pc)의
    #    '100자 미만=재수집' 조건이 그대로 살고, 판정은 #188 요약 폴백으로 간다. 건수는 반드시 로그에 남긴다.
    #    저장은 앞 BODY_STORE_MAX(1,500)자 그대로, 전문 앞 SUMMARY_INPUT_MAX자는 _FULL_BODIES(메모리)에만 — 구독자 봇 요약 줄의
    #    입력이다(#298, 결정 6: 저장 상한은 안 바꾼다). item dict에는 넣지 않는다(이 dict가 그대로 news_feed upsert 행이다).
    print(f'[본문 수집] {"GitHub Actions" if IS_GITHUB_ACTIONS else "PC"} 환경 — {len(unique_new)}건 본문 수집 시작...')
    body_ok = body_fail = 0
    _FULL_BODIES.clear()
    for item in unique_new:
        if item.get('url'):
            full, article_date = fetch_article_body(item['url'], item.get('source', ''))
            body = (full or '')[:BODY_STORE_MAX]
            if body and len(body.strip()) >= 100:
                item['content'] = body
                _FULL_BODIES[item['url']] = full[:news_summary.SUMMARY_INPUT_MAX]
                body_ok += 1
            else:
                body_fail += 1          # content는 기존값(None 또는 RSS 요약) 유지 → refetch 대상
            item['content_fetched_at'] = now_kst.isoformat()
            current_pub = item.get('published_at', '')
            if not current_pub and article_date:
                item['published_at'] = article_date
                print(f'  [날짜보정] {item.get("title","")[:30]}... → {article_date}')
            elif not current_pub:
                item['published_at'] = ''
            time.sleep(1)
        else:
            item['content_fetched_at'] = now_kst.isoformat()
            if not item.get('published_at'):
                item['published_at'] = ''
    print(f'[본문 수집] 성공 {body_ok}건 · 실패/100자 미만 {body_fail}건 (실패분은 refetch_content가 재수집)')

    # ④ 72시간 초과 또는 발행일 불명 제외 (규칙1)
    valid, skipped_unknown, skipped_old = [], 0, 0
    for item in unique_new:
        pub = item.get('published_at', '')
        if not pub:
            skipped_unknown += 1
            continue
        try:
            from dateutil import parser as _dtp
            pub_dt = _dtp.parse(pub)
            if pub_dt.tzinfo is None:
                pub_dt = pub_dt.replace(tzinfo=KST)
            if pub_dt < cutoff_72h:
                skipped_old += 1
                continue
        except Exception:
            skipped_unknown += 1
            continue
        valid.append(item)

    if skipped_unknown:
        print(f'[필터] {skipped_unknown}건 발행일 불명 — 제외')
    if skipped_old:
        print(f'[필터] {skipped_old}건 15일 초과 — 제외')
    if not valid:
        print('[저장] 유효한 신규 항목 없음')
        return []

    # ⑤ 긴급도 — 선별 콜(screen_news_items)이 이미 매긴 값을 쓰고, 빠진 것만 개별 판정한다.
    #    통합 전에는 여기서 전건을 건당 1콜로 돌렸다(하루 ~600콜 = 비용의 큰 축).
    #    ⚠️ 2026-08-04 되돌림 — 선별 콜 통합(#82)은 **긴급률을 9.9% → 0.7%로 무너뜨렸다.**
    #    같은 기사로 확인된 A/B: 「SKT 5G 과장광고 과징금, 대법원 간다」가 8/3(개별)은 긴급,
    #    8/4(통합)은 보통. 원인은 판정 재료와 개인화 두 가지다:
    #      ① 선별은 파이프라인상 **본문 수집 전**이라 네이버 요약 300자(_screen_text)만 본다.
    #         「공정위가 상고했다」 같은 핵심이 요약에서 잘린다. 본문(중앙값 1,329자)은 여기서만 쓴다.
    #         ⚠️ 2026-06-04~2026-09-24에는 Actions가 본문 수집을 건너뛰어 이 판정이 제목만 봤다(#188에서 확인,
    #         요약 폴백 추가). #200부터 Actions도 본문을 긁으므로 본문이 있으면 본문(600자), 없으면 요약으로 판정.
    #         → 선별에 본문을 주려면 무관 기사 500건의 본문까지 매시간 긁어야 해서 캐시 절감이 무너진다.
    #      ② 개별 판정은 get_feedback_examples(title)로 **제목별 유사 사례 5건**을 넣지만,
    #         배치 판정은 여러 기사를 한 번에 보므로 공통 사례만 쓴다.
    #         (#264부터 유사 사례는 제목이 거의 같은 사례 최대 3건뿐 — _feedback_similar_block 주석 참조)
    #    월 $33을 아끼려다 긴급 알림(이 시스템의 존재 이유)을 잃는 거래라 원복했다.
    #    선별 콜은 urgency를 여전히 뱉지만(스키마 유지) **여기서 쓰지 않는다** — 프롬프트 보강으로
    #    통합을 되살릴 실험 여지를 남겨 둔 것. 되살릴 땐 반드시 긴급률을 배포 전(9.9%)과 비교할 것.
    #    ⑤-1 공통 낱말 규칙(#216, 표 urgency_rules)을 AI 판정과 합친다 — grade_urgency 주석 참조.
    #    ⑤-2 팀 규칙(#250)은 공통값 위에서 팀별 적중만 모은다(공통값·알림 불변) — 저장은 아래 save_team_rule_rows.
    #    ⑤-3 팀 규칙의 문장 조건(#251)은 여기서 **판정하지 않는다** — 낱말이 걸린 기사의 판정 대기 행(본문 있으면 pending,
    #        없으면 wait_body)만 만들고(저장은 아래 save_sentence_verdict_rows), Haiku 판정과 팀 행 고침은 같은 실행의
    #        main() 끝 process_open_sentence_verdicts(긴급 알림·구독자 큐 뒤)가 한다 — 알림 경로에 AI 지연을 넣지 않는다.
    #    ⑤-4 내림 전파 그림자(#327) — 운영자가 72시간 안에 내린 기사와 같은 계기인지 재보도 대조로 보고 두 칸만 채운다(등급 불변).
    #    ⑤-5 판정기 스위치(v2 재설계 2026-11-09) — app_config urgency_grader(v1|shadow|v2|mirror), 기본·읽기 실패 = v1(지금 운영 그대로).
    #        main이 실행 첫머리에 한 번 읽은 실효 값(load_urgency_grader_for_run — mirror인데 새 칸이 없으면 v1)을 쓴다(14-11 D1).
    grade_urgency(valid, load_urgency_rules(), team_rules=load_team_urgency_rules(), grader=run_grader_mode())
    queue_new_sentence_candidates(valid, load_team_urgency_rules())

    try:
        # upsert(on_conflict=url, ignore_duplicates): 크롤러 동시 실행 시
        # 같은 기사 중복 저장 방지 (idx_news_feed_url_unique와 한 쌍)
        # 응답(res.data) = 새로 들어간 행만(postgrest 기본 return=representation + ON CONFLICT DO NOTHING) —
        # 팀 규칙 행을 붙일 news_id를 여기서 얻는다(#250).
        res = sb.table('news_feed').upsert(
            valid, on_conflict='url', ignore_duplicates=True
        ).execute()
    except Exception as e:
        print(f'[저장 오류] Supabase upsert 실패: {e}')
        return []
    urgent_count = sum(1 for i in valid if i.get('urgency') == '긴급')
    print(f'[저장] {len(valid)}건 저장 완료 (긴급 {urgent_count}건)')
    inserted = getattr(res, 'data', None)
    _remember_inserted(inserted)             # 팀 알림 후보(#252) — 응답 행만
    save_mirror_v1_grades(inserted)          # mirror 기록 칸(A3 — upsert 밖 UPDATE). mirror가 아니면 _MIRROR_V1이 비어 조회 0
    save_sentence_verdict_rows(inserted)     # 판정 기록 먼저 — 팀 행(아래)은 이 판정에서 나온 값이다(#251)
    save_team_rule_rows(inserted)
    return valid


def save_mirror_v1_grades(inserted) -> int:
    """mirror 기록용 v1 값(_MIRROR_V1, url → 값) → news_feed.urgency_v1_grade. 새로 저장된 행(upsert 응답)만, 값마다 UPDATE 한 번
    (최대 다섯 번). 저장(upsert) 뒤 따로 쓰는 것은 새 칸을 upsert 행 키에 넣지 않으려는 것(14-11 A3 — 칸이 없으면 수집 저장 전체가 실패한다).
    반환 = 쓴 행 수. 실패는 로그만(fail-open — 그 행은 기록 칸이 비고, 'impact' 표지는 upsert 행에 이미 들어갔다)."""
    if not _MIRROR_V1:
        return 0
    groups = {}
    for r in inserted or []:
        if isinstance(r, dict) and r.get('id') and r.get('url') in _MIRROR_V1:
            groups.setdefault(_MIRROR_V1[r['url']], []).append(r['id'])
    n = 0
    for val, ids in groups.items():
        if val not in URGENCY_MIRROR_V1_VALUES:
            continue
        try:
            sb.table('news_feed').update({'urgency_v1_grade': val}).in_('id', ids).execute()
            n += len(ids)
        except Exception as e:
            print(f'[거울] 옛 기준 기록 저장 실패({val} {len(ids)}건, 무시): {str(e)[:100]}')
    if n:
        print(f'[거울] 옛 기준 기록 {n}건 저장')
    return n


def _remember_inserted(inserted) -> None:
    """upsert 응답(새로 들어간 행 — id·url) → _INSERTED_IDS(url → news_id, #252). 응답이 비거나 이상하면 비운 채로 둔다
    (팀 알림 후보 없음 — 공통 알림은 종전대로 valid 전체를 본다)."""
    _INSERTED_IDS.clear()
    try:
        for r in inserted or []:
            if isinstance(r, dict) and r.get('id') and r.get('url'):
                _INSERTED_IDS[r['url']] = r['id']
    except Exception as e:
        _INSERTED_IDS.clear()
        print(f'[팀 알림] 저장 응답 정리 실패(무시 — 이번 실행은 팀 알림 후보 없음): {str(e)[:80]}')


def team_rule_rows(inserted: list) -> list:
    """새로 저장된 기사(upsert 응답 행 — id·url) × 팀 규칙 적중 → team_urgency 행(#250).
    응답에 없는 url(이미 있던 기사 = 동시 실행이 먼저 넣음)은 만들지 않는다 — 그 기사는 먼저 넣은 실행이 맡는다.
    모든 행의 키 집합이 같다(#82)."""
    rows = []
    for r in inserted or []:
        nid, url = r.get('id'), r.get('url')
        if not nid or not url:
            continue
        for h in _TEAM_RULE_HITS.get(url, ()):
            rows.append({'news_id': nid, 'team_id': h['team_id'], 'urgency': h['urgency'],
                         'source': 'rule', 'rule_id': h['rule_id']})
    return rows


TEAM_URGENCY_CHUNK = 500


def save_team_rule_rows(inserted) -> int:
    """팀 규칙 적중을 team_urgency에 쓴다(source='rule'). 반환 = 보낸 행 수. **fail-open** — 팀 층 때문에 수집이
    실패하면 안 된다(예외는 로그만). ignore_duplicates(ON CONFLICT DO NOTHING) — 이미 있는 팀 행(사람 수정 human,
    세션 C의 ai, 브라우저가 먼저 쓴 rule)을 절대 덮지 않는다(설계안 §10 쓰기 규칙 human > rule)."""
    if not _TEAM_RULE_HITS:
        return 0
    try:
        rows = team_rule_rows(inserted)
        if not rows:
            # 적중은 있는데 새 행과 하나도 안 맞음 = 전부 중복(동시 실행) 또는 응답이 비었다 — 조용히 넘기지 않는다
            print(f'[팀 규칙] 저장 0건 — 적중 기사 {len(_TEAM_RULE_HITS)}건이 이번 저장 응답(새 행 '
                  f'{len(inserted or [])}건)에 없음(이미 있던 기사이거나 응답 비어 있음)')
            return 0
        for i in range(0, len(rows), TEAM_URGENCY_CHUNK):
            sb.table('team_urgency').upsert(rows[i:i + TEAM_URGENCY_CHUNK], on_conflict='news_id,team_id',
                                            ignore_duplicates=True).execute()
        print(f"[팀 규칙] {len(rows)}건 저장({len({r['team_id'] for r in rows})}팀)")
        return len(rows)
    except Exception as e:
        print(f'[팀 규칙] 저장 실패(무시): {str(e)[:120]}')
        return 0


def _check_drift_due(total: int, other: int, mark: str, today: str) -> bool:
    """H2(#268) — 오늘 2차 확인 total건 중 타영역 other건: total ≥ URGENCY_CHECK_DRIFT_MIN이고 비율 > URGENCY_CHECK_DRIFT_RATIO이며
    오늘(KST 'YYYY-MM-DD') 아직 안 알렸으면 True."""
    return total >= URGENCY_CHECK_DRIFT_MIN and other / max(1, total) > URGENCY_CHECK_DRIFT_RATIO and mark != today


def urgency_check_drift_alert() -> bool:
    """2차 확인 비율 경보(판정 3절 H2, #268). 2차 판정기의 보수성은 그날의 고정 피드백 블록에 달려 있어(피드백 보통 칸이
    바뀌면 참고 쏠림이 움직인다, #267 R3) 「타영역」 비율이 조용히 움직일 수 있다. 이번 실행에 2차 확인이 있었을 때만 오늘(KST)
    저장분을 세어 기준을 넘으면 운영자 봇 한 줄 → **보낸 뒤에만** 표시(app_config urgency_check_drift_alerted = 오늘). 하루 한 번.
    실패는 삼킨다(fail-open — 알림 경로 뒤에서 돈다). 반환 = 보냈나. 실측 비율 17%(B0 긴급 182건 중 31)."""
    if not _URGENCY_CHECK_RUN.get('called'):
        return False
    try:
        now_kst = datetime.now(KST)
        today = now_kst.strftime('%Y-%m-%d')
        start = now_kst.replace(hour=0, minute=0, second=0, microsecond=0).astimezone(timezone.utc).isoformat()
        rows = sb.table('news_feed').select('urgency_check_scope').is_('origin', 'null').gte('created_at', start) \
            .not_.is_('urgency_check_scope', 'null').limit(1000).execute().data or []
        total = len(rows)
        other = sum(1 for r in rows if r.get('urgency_check_scope') == '타영역')
        mk = sb.table('app_config').select('value').eq('key', _URGENCY_CHECK_DRIFT_MARK).execute().data or []
        mark = str(mk[0].get('value') or '') if mk else ''
        if not _check_drift_due(total, other, mark, today):
            return False
        effect = ('보통으로 내려갔습니다' if URGENCY_CHECK_MODE == 'on'
                  else '그림자 기간이라 등급·알림은 그대로입니다')
        text = (f'⚠️ 긴급도 2차 확인 — 오늘 AI 긴급 {total}건 중 {other}건({other / total:.0%})이 「타영역」입니다'
                f'(실측 17%, 경보선 {URGENCY_CHECK_DRIFT_RATIO:.0%}). {effect}.\n'
                '최근 담당자 등급 수정(고정 피드백 블록)이 바뀌었는지, 내려간 기사 목록(news_feed.urgency_check_scope = 타영역)을 '
                '확인해 주세요.')
        ok = notify.send_telegram(text, chat_id=TELEGRAM_CHAT_ID)
        print(f'[2차 확인] 오늘 타영역 {other}/{total} — 운영자 알림 ' + ('발송' if ok else '실패(표시 없이 다음 실행에서 다시)'))
        if ok:
            _db_retry(lambda: sb.table('app_config').upsert({'key': _URGENCY_CHECK_DRIFT_MARK, 'value': today},
                                                            on_conflict='key').execute(), 'app_config')
        return bool(ok)
    except Exception as e:
        print(f'[2차 확인] 비율 경보 확인 실패(무시): {str(e)[:100]}')
        return False


# ── 지킴 규칙 변경 알림(설계 7-2, #268) ──
# 기준문 2단계 뒤에는 「주파수 논의 긴급」을 공통 기준문(관리자만)이 아니라 팀 규칙(팀원 누구나 고침·끔)이 맡는다. 누가 실수로
# 끄거나 문장을 고치면 그 팀의 긴급이 **조용히** 사라진다 → app_config guarded_team_rules = {"<규칙 id>": <문장 판>}에 적힌
# 규칙이 없거나·꺼졌거나·판이 다르면 운영자 봇 한 줄(같은 상태는 한 번만 — guarded_team_rules_alerted). 막지는 않는다(D10).
# 의도한 문장 수정이면 운영자가 guarded_team_rules의 판 번호를 새 판으로 고친다.
_GUARD_KEY = 'guarded_team_rules'
_GUARD_MARK_KEY = 'guarded_team_rules_alerted'


def guarded_rule_problems(guard: dict, enabled: dict) -> dict:
    """지킴 규칙 {id: 문장 판} 대 이번 실행의 켜진 팀 규칙 {id: 행} → 문제 {id: 상태}.
    상태 'off' = 없거나 꺼짐(켜진 행만 읽으므로 둘을 가르지 않는다) / 'rev:<지금 판>' = 문장이 바뀜. 문제없으면 빠진다."""
    out = {}
    for rid, rev in (guard or {}).items():
        r = (enabled or {}).get(rid)
        if r is None:
            out[rid] = 'off'
            continue
        cur = urgency_rules._sentence_rev(r)
        if cur != rev:
            out[rid] = f'rev:{cur}'
    return out


def check_guarded_team_rules() -> int:
    """지킴 규칙 확인 — 이번 실행에 규칙 표를 읽었을 때만(추가 표 조회 없음, app_config 한 번). 표 조회가 실패한 실행은 판단하지
    않는다(꺼짐으로 오인 금지). 새 문제는 알림 → 보낸 뒤에만 표시, 고쳐진 규칙은 표시를 지운다(다시 생기면 다시 알림).
    fail-open. 반환 = 보낸 알림 수."""
    if _URGENCY_RULES is None or _TEAM_RULES_ENABLED is None:
        return 0
    try:
        rows = sb.table('app_config').select('key,value').in_('key', [_GUARD_KEY, _GUARD_MARK_KEY]).execute().data or []
        cfg = {r.get('key'): r.get('value') for r in rows}
        guard = json.loads(cfg.get(_GUARD_KEY) or '{}')
        marks = json.loads(cfg.get(_GUARD_MARK_KEY) or '{}')
        if not isinstance(guard, dict) or not all(isinstance(k, str) and isinstance(v, int) and not isinstance(v, bool)
                                                  for k, v in guard.items()):
            print(f'[지킴 규칙] {_GUARD_KEY} 형식 오류 — {{"규칙 id": 문장 판(정수)}}이어야 한다, 확인 건너뜀')
            return 0
        if not isinstance(marks, dict):
            marks = {}
        problems = guarded_rule_problems(guard, _TEAM_RULES_ENABLED)
        new_marks = {k: v for k, v in marks.items() if k in problems}
        sent = 0
        for rid, st in sorted(problems.items()):
            if marks.get(rid) == st:
                continue
            if st == 'off':
                what = '꺼졌거나 지워졌습니다'
            else:
                what = f'문장이 바뀌었습니다(지킴 판 {guard[rid]} → 지금 판 {st[4:]})'
            text = (f'⚠️ 지킴 팀 규칙 변경 — 「{rid}」 규칙이 {what}.\n'
                    '이 규칙이 맡은 팀 긴급(예: 기술정책팀 주파수 논의)이 조용히 사라질 수 있습니다. 대시보드 「긴급도 설정」에서 '
                    f'확인해 주세요. 의도한 변경이면 app_config {_GUARD_KEY}의 판 번호를 고칩니다.')
            ok = notify.send_telegram(text, chat_id=TELEGRAM_CHAT_ID)
            print(f'[지킴 규칙] {rid} {st} — 운영자 알림 ' + ('발송' if ok else '실패(다음 실행에서 다시)'))
            if ok:
                new_marks[rid] = st
                sent += 1
        if new_marks != marks:
            value = json.dumps(new_marks, ensure_ascii=False, sort_keys=True)
            _db_retry(lambda v=value: sb.table('app_config').upsert({'key': _GUARD_MARK_KEY, 'value': v},
                                                                    on_conflict='key').execute(), 'app_config')
        return sent
    except Exception as e:
        print(f'[지킴 규칙] 확인 실패(무시): {str(e)[:100]}')
        return 0


# ═══════════════════════════════════════════════════════
#  팀 규칙 「문장 조건」 판정 — Claude Haiku (#251, 2026-09-27, 설계안 §10-2 — ⚠️ Fable 재검토 대상)
#
#  팀 규칙의 낱말(any/and_any/none)이 1차 거름이고, 걸린 기사만 Haiku가 「조건 문장에 해당하나」를 **한 번** 판정해
#  표 urgency_rule_verdicts에 (규칙, 문장 판 sentence_rev, 기사)로 저장한다 — 같은 판의 같은 기사는 다시 묻지 않는다
#  (#249 재현성 원칙: 다시 물으면 같은 기사가 실행마다 다른 등급이 될 수 있다). 문장을 고치면 DB 트리거가 판을 올려
#  그 규칙만 새로 판정한다. 판정 대기·없음·거짓·옛 판은 '안 걸림'(urgency_rules.sentence_filtered_rules) — 뒤 규칙이 정한다.
#  · 흐름(리뷰 반영 2026-09-27): 수집(save_new_items)은 **AI 없이** 판정 대기 행만 만든다(본문 있으면 pending, 없으면
#    wait_body) → 같은 실행의 main() 끝, 긴급 알림·구독자 큐 **뒤**에서 process_open_sentence_verdicts가 판정하고 팀 행을
#    고친다. 10분 실행 안에서 판정되는 것은 같고, 판정 지연이 공통 긴급 알림을 늦추지 않는다.
#  · 판정 글(C2) = 제목 + 검색 요약(≤300자) + 본문 앞 800자. 본문(content 100자 이상 — 수집 저장·재수집 기준과 같다)이
#    있으면 바로 판정, 없으면 wait_body — lampmanH-pc 재수집이 content를 채우면 판정, 3시간이 지나면 제목+요약으로.
#  · 대시보드는 규칙 저장 뒤 지난 기사의 **대기 행만** 넣는다(C3) — 판정 지시문은 이 파일 한 곳(JS 사본 금지).
#  · 비용(C4): 팀별 이번 달 판정 비용 합계가 기준($2, app_config sentence_rule_budget_usd)을 넘으면 그 달에 한 번 운영자
#    텔레그램(보낸 달은 app_config sentence_rule_budget_alerted에 팀별 'YYYY-MM'). **판정은 멈추지 않는다**(운영자 결정).
#  · 모델(C8) Haiku 4.5, 규칙당 ≤20건 묶음, 도구 강제, 캐시 없음(접두 < 4,096토큰), temperature류 금지(지침 do-not).
#    지시문·도구는 실측(58건 정답·흔들림 0, 설계안 §10-2)에 쓴 글자 그대로다 — 고치면 그 실측이 무효가 된다.
#  · 장애: 호출이 통째로 실패하면(예외·529·시간 초과·도구 없음) 시도 수를 올리지 않고 이번 실행의 판정을 멈춘다(다음 실행에서
#    다시) — Anthropic 장애 몇 번에 멀쩡한 요청이 failed로 굳지 않게. 시도 수는 '호출은 됐는데 답에 그 기사가 빠짐'만 세고,
#    최종 멈춤은 대기 3일 기한(SENTENCE_OPEN_MAX_DAYS)이다.
# ═══════════════════════════════════════════════════════

SENTENCE_BATCH = 20              # 호출당 기사 수(규칙 하나) — 시험에서 묶음·한 건씩 판정이 같았다(C8)
SENTENCE_BODY_CHARS = 800        # 본문 앞부분(공백 정리 뒤)
SENTENCE_SNIPPET_CHARS = 300     # 검색 요약
SENTENCE_BODY_MIN = 100          # 앞뒤 공백을 뺀 content가 이 길이 이상이면 '본문 있음' — 수집 저장(③ 100자)·refetch_content
                                 # 재수집(100자 미만) 기준과 같다. 200이면 100~199자 본문은 오지 않을 재수집을 3시간 기다린다
SENTENCE_WAIT_BODY_HOURS = 3     # 본문 대기 상한 — 지나면 제목+요약으로 판정
SENTENCE_MAX_ATTEMPTS = 3        # '호출은 됐는데 답에 그 기사가 빠짐'이 이만큼 쌓이면 failed(호출 통째 실패는 세지 않는다)
SENTENCE_OPEN_MAX_DAYS = 3       # 대기 행이 이보다 오래되면 failed — 최종 멈춤(장애가 길게 이어져도 여기서 끝난다)
SENTENCE_PER_RUN_MAX = 100       # 실행당 판정 건수 상한 — 넘는 몫은 대기로 두고 다음 실행(10분 뒤)
SENTENCE_BUDGET_USD = 2.0        # 팀당 월 비용 알림 기준 기본값(app_config sentence_rule_budget_usd가 있으면 그 값)
SENTENCE_OPEN_LIMIT = 500        # 한 실행에서 읽는 대기 행·되살림 후보 수(새것부터)
SENTENCE_TIME_BUDGET_S = 120     # 대기 처리의 판정 시간 예산 — 넘으면 남은 것은 다음 실행
SENTENCE_CALL_TIMEOUT_S = 90     # 호출 하나의 제한 — SDK 기본(10분 × 재시도 2회)이면 멈춘 호출 하나가 job 30분과 heartbeat를 먹는다
SENTENCE_CHUNK = 500             # 판정 기록 upsert 묶음
SENTENCE_ID_CHUNK = 100          # news_id in_ 조회 묶음
SENTENCE_DB_RETRIES = 2          # 판정 기록·팀 행 쓰기 재시도(retry_util) — Anthropic 호출에는 걸지 않는다
SENTENCE_DB_RETRY_DELAY_S = 1
SENTENCE_SNAPSHOT_MARGIN_S = 120  # 규칙 읽은 시각(크롤러 시계)과 created_at(DB 시계) 차이 여유 — 이 안쪽 요청도 '사본 뒤'로 본다
SENTENCE_REV_CATCHUP_DAYS = 3    # 판 올림 재요청(Fable 재검토 #251): 문장을 고친 지(updated_at) 이 기간 안인 규칙의, 이 기간 안에 생긴
                                 # 옛 판 판정 행 기사 중 지금 판 행이 없고 지금 낱말이 걸리는 기사에 지금 판 대기 행을 넣는다
SENTENCE_REQUEUE_BY = '00000000-0000-0000-0000-000000000000'   # 그 재요청 행의 requested_by 표식 — 수집 경로(null)가 아니므로 늦은 팀
                                 # 알림(#252 B2 '규칙 저장·재판정으로 생긴 등급은 화면에만') 후보에서 빠진다. null로 바꾸지 말 것
# 문장 조건 판정 모델 — 선별(SCREEN_MODEL, Haiku 4.5 유지)과 떼어 Haiku 5.5로(2026-10-17, 모델 전환 판정 §5·§6 #4: 합성 20사례
# × 2회 불일치 0·흔들림 0). 도구 강제 호출이라 추론은 건너뛰고 temperature·thinking 인자는 없다. 지시문(SENTENCE_RUBRIC·
# SENTENCE_TOOL)은 그대로 — 사내판 개인 채점이 글자로 대조한다. 팀 채점 시험 판정도 이 모델(_judge_jobs 공용).
SENTENCE_MODEL = 'claude-haiku-5-5'
_SENTENCE_PRICE_IN = 0.10 / 1_000_000    # Haiku 5.5 입력 $0.10/M 토큰(프롬프트 10만 토큰 이하 요금표)
_SENTENCE_PRICE_OUT = 0.50 / 1_000_000   # 출력 $0.50/M 토큰
_BUDGET_KEY = 'sentence_rule_budget_usd'           # app_config — 팀당 월 비용 알림 기준(글자 → 실수)
_BUDGET_MARK_KEY = 'sentence_rule_budget_alerted'  # app_config — 알림을 보낸 달 {"<team_id>": "YYYY-MM"}(JSON)

SENTENCE_RUBRIC = (
    "너는 뉴스 기사 분류기다. 팀이 정한 「조건 문장」에 각 기사가 해당하는지 판정한다.\n\n"
    "판정 규칙\n"
    "1. 기사의 중심 내용이 조건 문장에 해당할 때만 match=true. 조건의 주제어가 나와도 지나가는 언급"
    "(시설·서비스 목록의 한 항목, 다른 사안의 배경 설명)이면 false.\n"
    "2. 조건 문장이 기사의 성격(문제 제기·비판, 긍정 평가, 발표·결정 등)을 정했으면 그 성격이어야 true. "
    "주제가 같아도 성격이 다르면(조건은 문제 제기인데 기사는 개선·확대·도입 소식) false.\n"
    "3. 주어진 제목·요약·본문 앞부분만 보고 판단한다(본문은 앞부분만 잘려 있다). 요약·본문이 없으면 제목만으로 "
    "판단하고, 해당하는지 분명하지 않으면 false.\n"
    "4. 기사가 회사에 중요한지, 뉴스 가치가 큰지는 판단하지 않는다. 조건 문장에 해당하는지만 본다.\n"
    "5. 기사마다 따로 판정한다(같은 사건의 다른 기사도 각자). why에는 판정 근거를 한 줄(40자 이내)로 쓴다."
)
SENTENCE_TOOL = {'name': 'record_condition_verdicts',
  'description': '기사마다 조건 문장 해당 여부를 기록한다. 입력된 모든 기사에 대해 한 줄씩.',
  'input_schema': {'type': 'object', 'properties': {'verdicts': {'type': 'array', 'items': {'type': 'object',
     'properties': {'id': {'type': 'integer', 'description': '기사 번호'},
                    'why': {'type': 'string', 'description': '판정 근거 한 줄(40자 이내)'},
                    'match': {'type': 'boolean', 'description': '조건 문장에 해당하면 true'}},
     'required': ['id', 'why', 'match']}}}, 'required': ['verdicts']}}

# 판정 대기 행(url → [행(news_id 없음)]). queue_new_sentence_candidates가 채우고 save_sentence_verdict_rows가 새로 저장된 기사
# 것만 쓴다 — _TEAM_RULE_HITS와 같은 구조(item 키 금지, #82·#222).
_SENTENCE_ROWS: dict = {}
# 이번 실행에서 저장한 판정 비용(team_id → USD). 월 비용 알림은 이번 실행에 판정이 있던 팀만 본다.
_SENTENCE_RUN_COST: dict = {}
# 실행 상태 — judged: 이번 실행에 보낸 판정 건수(상한), nokey_logged: 키 없음 로그 1회, broken: 호출 통째 실패 뒤 판정 중단
_SENTENCE_RUN: dict = {'judged': 0, 'nokey_logged': False, 'broken': False}


def _ws(s) -> str:
    """공백 정리 — 판정 입력 전부(실측과 같은 ' '.join(s.split()))."""
    return ' '.join(s.split()) if isinstance(s, str) else ''


def _sentence_body(content) -> str:
    """판정용 본문 — 앞뒤 공백을 뺀 content가 SENTENCE_BODY_MIN 이상이면 공백 정리 뒤 앞 800자, 아니면 ''(본문 없음).
    content = 수집 때 긁은 본문(fetch_article_body) 또는 재수집(refetch_content)이 채운 본문. Google RSS 폴백 기사는
    RSS 요약이 content에 들어 있어 100자를 넘으면 본문으로 본다(그 기사는 재수집 대상도 아니다)."""
    if not isinstance(content, str) or len(content.strip()) < SENTENCE_BODY_MIN:
        return ''
    return _ws(content)[:SENTENCE_BODY_CHARS]


def _sentence_input(n: dict) -> dict:
    """판정 입력 하나 — 대기 처리·되살림·팀 채점 시험·noise 시험이 **모두 이 함수로** 만든다(시험 payload = 운영 payload,
    팀 채점 설계 §11-7 — tests/test_team_grading.py가 바이트 동일을 잠근다). n = news_feed 행(title·screen_text·summary·content).
    title = 제목, snippet = rule_input_text(screen_text, summary)(대시보드 재적용과 같은 글), body = _sentence_body(content),
    kind = body | snippet | title(판정 기록 input_kind)."""
    snippet = urgency_rules.rule_input_text(n.get('screen_text'), n.get('summary')) or ''
    body = _sentence_body(n.get('content'))
    return {'title': n.get('title') or '', 'snippet': snippet, 'body': body,
            'kind': 'body' if body else ('snippet' if _ws(snippet) else 'title')}


def _rev_of(rule) -> int:
    """규칙의 지금 문장 판 — 정수가 아니면 0(urgency_rules.sentence_verdict와 같은 규칙)."""
    v = rule.get('sentence_rev', 0) if isinstance(rule, dict) else 0
    return v if isinstance(v, int) and not isinstance(v, bool) else 0


def _as_int(v, default: int = 0) -> int:
    try:
        return int(v)
    except (TypeError, ValueError):
        return default


def _parse_ts(s):
    """PostgREST timestamptz 문자열 → aware datetime. 못 읽으면 None."""
    try:
        dt = datetime.fromisoformat(str(s).replace('Z', '+00:00'))
        return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)
    except Exception:
        return None


def _sentence_cost(usage) -> float:
    """호출 한 번의 요금(USD) = 입력 토큰 × $0.10/M + 출력 토큰 × $0.50/M(Haiku 5.5, 캐시를 쓰지 않는다). usage가 없으면 0."""
    if usage is None:
        return 0.0

    def g(k):
        v = getattr(usage, k, None)
        if v is None and isinstance(usage, dict):
            v = usage.get(k)
        return _as_int(v or 0)
    return g('input_tokens') * _SENTENCE_PRICE_IN + g('output_tokens') * _SENTENCE_PRICE_OUT


def _sentence_client():
    """문장 판정용 Anthropic 클라이언트 — 판정할 것이 있을 때만 만든다. 키가 없으면(로그는 실행당 1번) None → 행은 대기로 남는다.
    호출 제한(SENTENCE_CALL_TIMEOUT_S, 재시도 1회)을 건다 — 판정이 늦어도 heartbeat·이슈 제안을 붙잡지 않게."""
    if not ANTHROPIC_API_KEY:
        if not _SENTENCE_RUN.get('nokey_logged'):
            print('[문장 판정] ANTHROPIC_API_KEY 없음 — 판정하지 않고 대기로 둔다(키가 생기면 다음 실행에서 판정)')
            _SENTENCE_RUN['nokey_logged'] = True
        return None
    try:
        return anthropic.Anthropic(api_key=ANTHROPIC_API_KEY, timeout=SENTENCE_CALL_TIMEOUT_S, max_retries=1)
    except Exception as e:
        print(f'[문장 판정] Haiku 초기화 실패 — 대기로 둔다: {str(e)[:80]}')
        return None


def _judge_sentence_batch(client, sentence: str, rows: list):
    """조건 문장 하나 × 기사 ≤SENTENCE_BATCH건을 Haiku 1콜로 판정한다.
    rows = [{'title', 'snippet', 'body'}] — 공백 정리·자르기(요약 300자·본문 800자)는 여기서 하고, 빈 요약·본문은 payload에서 뺀다.
    반환 (결과, 비용): 결과 = {기사 번호(1부터): (해당 여부 bool, 근거 ≤80자)} — 답에 없는 번호는 '판정 못 함'(부르는 쪽이
    시도 1회로 센다). 예외·도구 호출 없음 = (None, 비용) — 부르는 쪽은 이번 실행 판정을 멈춘다(시도 수 불변).
    비용 = 이 호출의 요금(부르는 쪽이 기사 수로 나눈다).
    ⚠️ client.messages.create는 **이 함수 안에서 직접** 부를 것 — api_usage.install()이 부른 함수 이름으로 비용 라벨
    ('crawler.py:_judge_sentence_batch')을 만든다. 람다·with_retry로 감싸면 라벨이 엉뚱해진다.
    결정성: 도구 강제 + 판정 규칙 문자 적용. temperature류 파라미터 금지(지침 do-not), 캐시 없음(접두가 최소 4,096토큰 미만)."""
    n = len(rows)
    payload = []
    for k, r in enumerate(rows, 1):
        row = {'id': k, 'title': _ws(r.get('title'))}
        snippet = _ws(r.get('snippet'))[:SENTENCE_SNIPPET_CHARS]
        if snippet:
            row['summary'] = snippet
        body = _ws(r.get('body'))[:SENTENCE_BODY_CHARS]
        if body:
            row['body'] = body
        payload.append(row)
    prompt = (f'조건 문장: «{sentence}»\n\n아래 기사 {n}건을 모두 판정해 record_condition_verdicts 도구로 기록하라.\n'
              + json.dumps(payload, ensure_ascii=False))
    cost = 0.0
    try:
        resp = client.messages.create(
            model=SENTENCE_MODEL,
            max_tokens=4000,
            system=SENTENCE_RUBRIC,
            tools=[SENTENCE_TOOL],
            tool_choice={'type': 'tool', 'name': 'record_condition_verdicts'},
            messages=[{'role': 'user', 'content': prompt}],
        )
        cost = _sentence_cost(getattr(resp, 'usage', None))
        for blk in resp.content:          # 도구 강제 — tool_use 블록만 읽는다(_screen_batch_haiku와 같은 방식)
            if getattr(blk, 'type', '') == 'tool_use':
                out = {}
                for v in (blk.input or {}).get('verdicts') or []:
                    if not isinstance(v, dict):
                        continue
                    k = _as_int(v.get('id'), -1)
                    m = v.get('match')
                    if 1 <= k <= n and isinstance(m, bool) and k not in out:     # 참·거짓이 아닌 답은 '판정 못 함'
                        out[k] = (m, _ws(v.get('why'))[:80])
                return out, cost
        print(f'  [문장 판정 오류] 도구 호출 없음({n}건)')
        return None, cost
    except Exception as e:
        print(f'  [문장 판정 오류] {str(e)[:120]}')
        return None, cost


def _judge_jobs(client, sentence: str, jobs: list, t0: float) -> list:
    """한 규칙(조건 문장 하나)의 판정 거리들을 ≤SENTENCE_BATCH건 묶음으로 판정 — 실행당 상한·시간 예산 안에서만.
    jobs = [{'title', 'snippet', 'body', …}]. 반환 = jobs와 같은 순서·길이:
      None = 보내지 않음(클라이언트 없음·상한·시간·이번 실행 판정 중단) **또는 호출이 통째로 실패함** → 행은 그대로(시도 수 불변)
      (해당 여부, 근거, 기사당 비용) = 판정됨 / (None, '', 0.0) = 호출은 됐는데 답에 그 기사가 빠짐(시도 1회로 센다).
    호출이 통째로 실패하면(예외·529·시간 초과·도구 없음) 이번 실행의 남은 호출을 모두 멈춘다(차단기 _SENTENCE_RUN['broken'],
    로그 1줄) — 장애 중에 호출을 거듭하면 요청마다 시도 수만 쌓여 멀쩡한 행이 failed로 굳는다.
    비용은 호출 요금을 그 호출의 기사 수로 나눈 몫 — 판정된 기사만 제 몫을 기록한다(나머지는 api_usage에만 남는다)."""
    out = [None] * len(jobs)
    pos = 0
    while client is not None and pos < len(jobs) and not _SENTENCE_RUN.get('broken'):
        room = SENTENCE_PER_RUN_MAX - _SENTENCE_RUN.get('judged', 0)
        if room <= 0 or time.monotonic() - t0 > SENTENCE_TIME_BUDGET_S:
            break
        n = min(SENTENCE_BATCH, room, len(jobs) - pos)
        _SENTENCE_RUN['judged'] = _SENTENCE_RUN.get('judged', 0) + n
        got, cost = _judge_sentence_batch(client, sentence, jobs[pos:pos + n])
        if got is None:
            _SENTENCE_RUN['broken'] = True
            print('[문장 판정] AI 호출 실패 — 이번 실행 판정 중단(다음 실행에서 다시)')
            break
        share = round(cost / n, 6)
        for k in range(n):
            v = got.get(k + 1)
            out[pos + k] = (v[0], v[1], share) if v else (None, '', 0.0)
        pos += n
    return out


def _verdict_row(rule_id, rev, team_id, status, *, verdict=None, reason='', input_kind='', model='', cost=0.0,
                 attempts=0, judged_at=None) -> dict:
    """urgency_rule_verdicts 행(news_id는 저장 때 붙인다). ★ 모든 행의 키 집합 동일 ★(PostgREST 벌크 upsert 요건, #82).
    requested_by·created_at은 보내지 않는다 — 트리거(BEFORE INSERT)·기본값 몫이고, 갱신(ON CONFLICT DO UPDATE)은 보낸 칸만
    바꾸므로 요청자 기록이 남는다. verdict는 status='done'일 때만 참·거짓(표 CHECK)."""
    return {'rule_id': rule_id, 'sentence_rev': rev, 'team_id': team_id, 'status': status, 'verdict': verdict,
            'reason': reason, 'input_kind': input_kind, 'model': model, 'cost_usd': cost, 'attempts': attempts,
            'judged_at': judged_at}


def _result_row(rule_id, rev, team_id, res, input_kind: str, attempts: int, now_iso: str):
    """_judge_jobs 결과 하나 → 판정 기록 행. None(보내지 않음·호출 통째 실패)이면 None — 행을 건드리지 않는다.
    답에 그 기사가 빠짐 = 시도 수만 올려 pending(SENTENCE_MAX_ATTEMPTS번째면 failed)."""
    if res is None:
        return None
    match, why, share = res
    if match is None:
        n = attempts + 1
        return _verdict_row(rule_id, rev, team_id, 'failed' if n >= SENTENCE_MAX_ATTEMPTS else 'pending', attempts=n)
    return _verdict_row(rule_id, rev, team_id, 'done', verdict=match, reason=why, input_kind=input_kind,
                        model=SENTENCE_MODEL, cost=share, attempts=attempts + 1, judged_at=now_iso)


def _add_run_cost(rows) -> None:
    """저장에 성공한 done 행의 비용을 팀별로 더한다(월 비용 알림은 이번 실행에 판정이 있던 팀만 본다)."""
    for r in rows:
        if r.get('status') == 'done' and r.get('cost_usd'):
            t = r.get('team_id')
            _SENTENCE_RUN_COST[t] = _SENTENCE_RUN_COST.get(t, 0.0) + float(r['cost_usd'])


def _db_retry(fn, label: str):
    """문장 판정 기록·팀 행 쓰기 한 번 — 일시 오류면 SENTENCE_DB_RETRIES번까지(retry_util, #217). Anthropic 호출에는 쓰지 않는다
    (호출 재시도는 비용이 두 배가 되고, 장애 처리는 차단기가 맡는다)."""
    return retry_util.with_retry(fn, retries=SENTENCE_DB_RETRIES, delay=SENTENCE_DB_RETRY_DELAY_S, label=label,
                                 raise_status=False)


def _upsert_rows(table: str, rows: list, chunk: int, **kw) -> tuple:
    """rows를 chunk씩 upsert(쓰기마다 재시도). 묶음이 실패하면 한 행씩 다시 쓴다 — 도중에 지워진 기사(FK 오류)의 행만 빠지고
    나머지는 저장된다. 한 행씩 쓰기에서 처음 3행이 모두 실패하면 표 자체 장애로 보고 멈춘다(더 두드리지 않는다).
    반환 (저장된 행, 첫 오류 글 — 없으면 '')."""
    saved, err = [], ''
    for i in range(0, len(rows), chunk):
        part = rows[i:i + chunk]
        try:
            _db_retry(lambda p=part: sb.table(table).upsert(p, **kw).execute(), table)
            saved.extend(part)
            continue
        except Exception as e:
            err = err or str(e)[:120]
        if len(part) == 1:
            continue
        ok_any, bad_run = False, 0
        for r in part:
            try:
                _db_retry(lambda p=[r]: sb.table(table).upsert(p, **kw).execute(), table)
                saved.append(r)
                ok_any, bad_run = True, 0
            except Exception as e:
                err = err or str(e)[:120]
                bad_run += 1
                if not ok_any and bad_run >= 3:
                    return saved, err
    return saved, err


def queue_new_sentence_candidates(valid: list, team_rules) -> dict:
    """⑤-3 새 기사의 문장 조건 후보 → 판정 대기 행(#251). **AI를 부르지 않는다**(리뷰 반영 2026-09-27 — 수집·긴급 알림 경로에
    AI 지연을 넣지 않는다). 본문(SENTENCE_BODY_MIN 이상)이 있으면 pending, 없으면 wait_body. 행은 _SENTENCE_ROWS에 두고
    news_feed 저장 뒤 save_sentence_verdict_rows가 새로 들어간 기사 것만 쓴다. 판정·팀 행 고침은 같은 실행의 main() 끝
    process_open_sentence_verdicts(긴급 알림·구독자 큐 뒤)가 한다 — 그때까지 팀 결정은 '판정 없음'(문장 규칙 빼고 뒤 규칙)
    그대로다(_TEAM_RULE_HITS 불변). 후보가 없으면 아무것도 하지 않는다(조회·로그 0). fail-open. 반환 = 로그용 집계."""
    if not _SENTENCE_CANDS:
        return {}
    try:
        items = {it.get('url'): it for it in valid if it.get('url')}
        rule_by_id = {r.get('id'): r for rs in (team_rules or {}).values() for r in rs}
        st = {'cands': 0, 'pending': 0, 'wait': 0}
        for url in list(_SENTENCE_CANDS):
            entries = _SENTENCE_CANDS.pop(url, None) or []
            it = items.get(url)
            if it is None:
                continue
            _SENTENCE_ROWS.pop(url, None)
            status = 'pending' if _sentence_body(it.get('content')) else 'wait_body'
            for e in entries:
                for rid in e.get('rule_ids') or []:
                    r = rule_by_id.get(rid)
                    if r is None or not urgency_rules.has_sentence(r):
                        continue
                    _SENTENCE_ROWS.setdefault(url, []).append(_verdict_row(rid, _rev_of(r), e.get('team_id'), status))
                    st['cands'] += 1
                    st['pending' if status == 'pending' else 'wait'] += 1
        if st['cands']:
            print(f"[문장 판정] 새 기사 후보 {st['cands']}건 → 대기 {st['pending']}건 · 본문 대기 {st['wait']}건"
                  ' (판정은 긴급 알림 뒤 대기 처리에서)')
        return st
    except Exception as e:
        _SENTENCE_CANDS.clear()
        print(f'[문장 판정] 새 기사 후보 정리 오류(무시 — 그 기사들은 판정 요청 없이 저장): {str(e)[:120]}')
        return {}


def sentence_verdict_rows(inserted) -> list:
    """새로 저장된 기사(upsert 응답 행 — id·url) × 판정 대기 행 → urgency_rule_verdicts 행(#251). team_rule_rows와 같은 규칙:
    응답에 없는 url(이미 있던 기사 = 동시 실행이 먼저 넣음)은 만들지 않는다. 모든 행의 키 집합이 같다(#82)."""
    rows = []
    for r in inserted or []:
        nid, url = r.get('id'), r.get('url')
        if not nid or not url:
            continue
        for v in _SENTENCE_ROWS.get(url, ()):
            rows.append(dict(v, news_id=nid))
    return rows


def save_sentence_verdict_rows(inserted) -> int:
    """판정 대기 행을 urgency_rule_verdicts에 쓴다(#251). 반환 = 저장된 행 수. **fail-open**(예외는 로그만 — 수집을 막지 않는다).
    ignore_duplicates — 같은 (규칙·판·기사)가 이미 있으면 그대로 둔다(한 번 판정한 것은 다시 쓰지 않는다)."""
    if not _SENTENCE_ROWS:
        return 0
    try:
        rows = sentence_verdict_rows(inserted)
        if not rows:
            print(f'[문장 판정] 기록 저장 0건 — 판정 기사 {len(_SENTENCE_ROWS)}건이 이번 저장 응답(새 행 '
                  f'{len(inserted or [])}건)에 없음(이미 있던 기사이거나 응답 비어 있음)')
            return 0
        saved, err = _upsert_rows('urgency_rule_verdicts', rows, SENTENCE_CHUNK,
                                  on_conflict='rule_id,sentence_rev,news_id', ignore_duplicates=True)
        if not saved:
            print(f'[문장 판정] 저장 실패(무시): {err}')
            return 0
        by = {}
        for r in saved:
            by[r['status']] = by.get(r['status'], 0) + 1
        print(f'[문장 판정] 기록 {len(saved)}건 저장(' + ', '.join(f'{k} {v}' for k, v in sorted(by.items())) + ')'
              + (f' · 일부 실패(무시): {err}' if err else ''))
        return len(saved)
    except Exception as e:
        print(f'[문장 판정] 저장 실패(무시): {str(e)[:120]}')
        return 0


def process_open_sentence_verdicts() -> None:
    """매 실행(새 기사가 없어도) — ⓪ 팀 채점 적용 복사(copy_applied_grading_trials, #277 — 대기 처리 **앞**: 브라우저 재적용이
    넣은 같은 열쇠의 대기 행을 시험 판정으로 덮어 다시 묻지 않게) ① 대기 행 판정(_process_open_sentence_rows — 이번 실행 새
    기사의 대기 행 포함) ② 팀 채점 세트 만들기·시험 판정(run_team_grading, #277 — 수집 경로·대시보드 요청 판정 뒤)
    ③ 팀별 월 비용 알림(_sentence_budget_alert — 시험 비용 포함). main()이 긴급 알림·구독자 큐 **뒤**, heartbeat 앞에서
    부른다 — 판정이 느려도 알림을 늦추지 않는다. 모두 fail-open."""
    try:
        copy_applied_grading_trials()
    except Exception as e:
        print(f'[팀 채점] 적용 복사 실패(무시 — 다음 실행에서 다시): {str(e)[:120]}')
    try:
        _process_open_sentence_rows()
    except Exception as e:
        print(f'[문장 판정] 대기 처리 실패(무시 — 대기 행은 그대로, 다음 실행에서 다시): {str(e)[:120]}')
    try:
        run_team_grading()
    except Exception as e:
        print(f'[팀 채점] 실패(무시 — 다음 실행에서 다시): {str(e)[:120]}')
    try:
        _sentence_budget_alert()
    except Exception as e:
        print(f'[문장 판정] 비용 점검 실패(무시): {str(e)[:120]}')


# requested_by(#252) — 수집 경로(null)의 판정만 늦은 팀 알림 후보가 된다(대시보드 요청·재판정은 화면만)
_OPEN_VERDICT_COLS = 'rule_id,sentence_rev,news_id,team_id,status,attempts,created_at,requested_by'
# 늦은 팀 알림 후보(#252, run_audience_alerts 'late') — 대기 처리가 이번 실행에 **참(verdict=true)**으로 저장한 판정 중 원 요청이
# 수집 경로(requested_by null)인 것 → {team_id: {news_id: {rule_id: 판정 행 created_at}}}. late 단계는 여기에 더해 ① 판정 행이
# 기사 저장 뒤 LATE_COLLECT_MAX_GAP_MIN 안에 생겼고 ② _rewrite_team_rows 뒤 그 팀 행이 source='rule'이며 rule_id가 그 문장
# 규칙일 때만 알린다(실장은 그 팀이 최고 등급을 본 팀일 때만). 대시보드 규칙 저장·재적용·재판정·되살림·관리자 공통 등급
# 수정으로 생긴 팀 등급은 알림 없음(화면에만 — 설계 B-2·E5).
_LATE_ALERT_PAIRS: dict = {}
_RULE_ID_RE = re.compile(r'[a-z0-9_]+')    # 표 CHECK urgency_rules_id_check와 같은 모양 — or 필터 글에 그대로 넣어도 안전
_NEWS_LIGHT_COLS = 'id,title,screen_text,summary,origin'            # 낱말 확인만(본문 없이) — origin: 팀 전용 × 관문 아닌 규칙 거름
_NEWS_JUDGE_COLS = 'id,title,screen_text,summary,content,urgency,origin'   # 판정·팀 결정(origin — 팀 전용 기사는 관문 규칙만, #342)


def _fetch_news(ids, cols: str) -> dict:
    """news_feed를 id로 SENTENCE_ID_CHUNK씩 읽는다 → {id: 행}. id가 없으면 조회 0번."""
    out = {}
    ids = sorted({i for i in ids if i})
    for i in range(0, len(ids), SENTENCE_ID_CHUNK):
        for n in sb.table('news_feed').select(cols).in_('id', ids[i:i + SENTENCE_ID_CHUNK]).execute().data or []:
            out[n.get('id')] = n
    return out


def _stale_revival_rows(enabled: dict) -> list:
    """되살림 후보(#251 보강) — 켜진 문장 규칙의 **지금 판** stale 행(**새것부터** ≤SENTENCE_OPEN_LIMIT — 낱말이 끝내 안 걸리는
    옛 stale 행이 한도를 채워 새 후보를 밀어내지 않게). stale 행은 PK(규칙·판·기사)를 차지해 브라우저의 새 요청
    (ignoreDuplicates)을 막는다 — 규칙을 껐다가 같은 문장으로 다시 켜거나 낱말을 고쳐 기사가 다시 걸리게 되면 여기서
    되살려야 그 기사가 판정된다. 옛 판 stale은 되살리지 않는다(질문이 바뀌었다). failed도 되살리지 않는다(최종 — 다시 묻게
    하려면 관리자가 SQL로 status='pending', attempts=0, created_at=now() — created_at을 안 바꾸면 3일 기한에 곧바로 다시 failed).
    켜진 문장 규칙이 없으면 조회 0번, 있으면 1번. (규칙, 지금 판) 쌍으로 거른다 — 규칙 id만(in_)으로 받으면 문장을 고친
    규칙의 옛 판 행(영원히 stale)이 한도를 채운다. 조회 실패는 빈 목록(대기 행 처리는 계속)."""
    cur = {rid: _rev_of(r) for rid, r in enabled.items()
           if isinstance(rid, str) and _RULE_ID_RE.fullmatch(rid) and urgency_rules.has_sentence(r)}
    if not cur:
        return []
    pairs = ','.join(f'and(rule_id.eq.{rid},sentence_rev.eq.{rev})' for rid, rev in sorted(cur.items()))
    try:
        return sb.table('urgency_rule_verdicts').select(_OPEN_VERDICT_COLS).eq('status', 'stale').or_(pairs) \
            .order('created_at', desc=True).limit(SENTENCE_OPEN_LIMIT).execute().data or []
    except Exception as e:
        print(f'[문장 판정] 되살림 조회 실패(무시 — 대기 행 처리는 계속): {str(e)[:120]}')
        return []


def _rev_bump_catchup(enabled: dict, team_rules: dict, now, now_iso: str) -> list:
    """판 올림 재요청(Fable 재검토 #251) — 문장을 고쳐 판이 오른 규칙의 **옛 판** 기사 중 지금 판 행이 없는 기사에 지금 판 대기 행을
    넣는다. 브라우저의 저장 즉시 재적용은 그 화면이 불러온 기사만 요청하므로 ① 페이지를 연 뒤 수집된 기사(지금 판 요청 없음)
    ② 이 실행의 규칙 사본이 옛 판일 때 수집·판정된 기사(옛 판으로 판정·고정)는 판이 올라도 새 판정이 영영 안 생기고, 옛 판이 만든
    rule 행이 다음 규칙 저장까지 남았다.
    대상 규칙 = 켜진 문장 규칙 중 판 > 0이고 updated_at이 SENTENCE_REV_CATCHUP_DAYS 안인 것(updated_at은 아무 수정에도 갱신되지만
    지금 판 행이 이미 있으면 넣을 것이 없어 무해). 규칙마다 그 기간 안에 생긴 판정 행(모든 상태·모든 판)을 PK 순으로 페이지 조회 →
    지금 판 행이 없는 옛 판 기사 → 본문 없이 기사를 읽어 **지금 낱말이 걸리는 것만** → pending(created_at 지금, attempts 0,
    requested_by = SENTENCE_REQUEUE_BY). ignore_duplicates — 그사이 브라우저가 넣은 행은 그대로. 반환 = 넣은 행(대기 행 모양 —
    부르는 쪽이 이번 처리에 넣는다). 조회·저장 실패는 로그만(다음 실행에서 다시). 대상 규칙이 없으면 조회 0번."""
    cut = now - timedelta(days=SENTENCE_REV_CATCHUP_DAYS)
    targets = []
    for rid in sorted(k for k in (enabled or {}) if isinstance(k, str)):
        r = enabled[rid]
        rev = _rev_of(r)
        if rev <= 0 or not _RULE_ID_RE.fullmatch(rid) or not urgency_rules.has_sentence(r) \
                or not team_rules.get(r.get('team_id')):
            continue
        upd = _parse_ts(r.get('updated_at'))
        if upd is None or upd < cut:
            continue
        targets.append((rid, rev, r))
    if not targets:
        return []
    out = []
    for rid, rev, r in targets:
        try:
            have, old, lo, page = set(), set(), 0, 1000
            while True:
                data = sb.table('urgency_rule_verdicts').select('news_id,sentence_rev').eq('rule_id', rid) \
                    .gte('created_at', cut.isoformat()).order('rule_id').order('sentence_rev').order('news_id') \
                    .range(lo, lo + page - 1).execute().data or []
                for x in data:
                    nid, xr = x.get('news_id'), x.get('sentence_rev')
                    if not nid or not isinstance(xr, int) or isinstance(xr, bool):
                        continue
                    if xr == rev:
                        have.add(nid)
                    elif xr < rev:
                        old.add(nid)
                if len(data) < page:
                    break
                lo += page
            missing = sorted(old - have)
            if not missing:
                continue
            light = _fetch_news(missing, _NEWS_LIGHT_COLS)
            for nid in missing:
                n = light.get(nid)
                if not n:
                    continue
                snippet = urgency_rules.rule_input_text(n.get('screen_text'), n.get('summary')) or ''
                if not urgency_rules.match_urgency_rules([r], n.get('title') or '', snippet):
                    continue                     # 지금 낱말이 안 걸리는 기사 — 판정해도 쓰이지 않는다(낱말 = 1차 거름)
                out.append(dict(_verdict_row(rid, rev, r.get('team_id'), 'pending'), news_id=nid,
                                requested_by=SENTENCE_REQUEUE_BY, created_at=now_iso))
        except Exception as e:
            print(f'[문장 판정] 판 올림 재요청 조회 실패(무시 — 다음 실행에서 다시) {rid}: {str(e)[:120]}')
    if not out:
        return []
    saved, err = _upsert_rows('urgency_rule_verdicts', out, SENTENCE_CHUNK, on_conflict='rule_id,sentence_rev,news_id',
                              ignore_duplicates=True)
    if err:
        print(f'[문장 판정] 판 올림 재요청 저장 일부 실패(무시 — 다음 실행에서 다시): {err}')
    if saved:
        print(f'[문장 판정] 판 올림 재요청 {len(saved)}건({len({s["rule_id"] for s in saved})}규칙)'
              ' — 문장을 고친 뒤 브라우저 재적용이 못 본 옛 판 기사')
    return saved


def _process_open_sentence_rows() -> dict:
    """대기 행(pending — 이번 실행 새 기사·대시보드가 넣은 지난 기사 요청 / wait_body — 본문 대기)을 판정한다.
    대기 행은 **새것부터** 읽는다(≤SENTENCE_OPEN_LIMIT) — 지난 기사 요청이 많이 밀려 있어도 이번 실행 새 기사의 대기 행이
    창 안에 들어와 같은 실행에서 판정된다(실행당 상한도 먼저 쓴다).
    대기 행이 없고 이번 실행에 규칙을 아직 안 읽었으면(새 기사 없던 실행) 조회 1번으로 끝(로그 없음) — 되살림 조회도
    규칙을 읽는 다음 실행으로 미룬다(되살림만 하려고 규칙 표를 읽지 않는다). 순서:
      ⓪-1 판 올림 재요청(_rev_bump_catchup, Fable 재검토 #251): 문장을 고친 규칙의 옛 판 기사 중 지금 판 행이 없는 것에 지금 판
         대기 행(requested_by = SENTENCE_REQUEUE_BY)을 넣고 이번 처리의 대기 행에 더한다(늦은 팀 알림 후보는 아니다)
      ⓪ 되살림(_stale_revival_rows): 켜진 문장 규칙의 지금 판 stale 행 → 본문 없이 기사를 읽어 지금 낱말이 걸리는 것만 →
         pending으로 먼저 저장(시도 수 유지, created_at = 지금 — 3일 기한은 되살린 때부터 센다)하고 이번 처리에 대기 행처럼
         넣는다(실행당 상한·시간 예산에 포함). 여전히 낱말이 안 걸리면 stale 그대로(쓰기 없음), 시도가 이미 다 찼으면 failed.
      ① 규칙이 없거나 꺼졌거나 문장이 없거나 판이 바뀜 → stale / 시도 SENTENCE_MAX_ATTEMPTS번·SENTENCE_OPEN_MAX_DAYS일 초과 → failed
         (규칙 표 조회 실패·그 팀 규칙 형식 오류로 이번 실행에서 빠진 팀은 **손대지 않는다** — 일시 장애로 굳히지 않는다)
         단 **이 실행이 규칙을 읽은 뒤에 생긴 행**(_RULES_LOADED_AT − SENTENCE_SNAPSHOT_MARGIN_S 이후)은 사본이 '안 맞다'고 해도
         stale로 만들지 않고 그대로 둔다 — 사본 뒤의 새 규칙(판 올림·다시 켬·낱말 수정) 때문에 들어온 요청일 수 있다(다음 실행의
         새 사본으로 본다). 사본과 맞으면 그대로 판정한다(이번 실행 새 기사의 대기 행이 그렇다).
      ② 지금 규칙의 낱말이 그 기사(제목 + rule_input_text)에 안 걸리면 stale — 낱말이 1차 거름이자 비용 상한이다(①과 같은 예외)
      ③ pending은 지금 판정(본문 있으면 body, 없으면 검색 요약 snippet·제목 title), wait_body는 본문이 들어왔거나
         SENTENCE_WAIT_BODY_HOURS가 지났을 때만(그 전에는 그대로 둔다)
      ④ 판정 기록을 전체 행으로 upsert(PK 충돌 = 갱신) — 실행당 상한·시간 예산·호출 장애로 못 보낸 몫은 손대지 않는다(다음 실행)
      ⑤ 판정이 저장된 (기사, 팀)의 team_urgency rule 행을 지금 결정과 맞춘다(_rewrite_team_rows — human·ai 행은 불가침).
    판정 순서(Fable 재검토 #251): 수집 경로 대기 행(requested_by null — 이번 실행 새 기사·본문 대기) → 대시보드 요청·재요청 →
    되살림, 층 안에서는 규칙별 묶음. 규칙 묶음 순서로만 돌리면 지난 기사 요청 500건이 든 규칙이 실행당 상한을 다 써 다른 팀의
    새 기사 판정(늦은 팀 알림)이 몇 실행 밀린다."""
    t0 = time.monotonic()
    rows = sb.table('urgency_rule_verdicts').select(_OPEN_VERDICT_COLS) \
        .in_('status', ['pending', 'wait_body']).order('created_at', desc=True).limit(SENTENCE_OPEN_LIMIT) \
        .execute().data or []
    if not rows and _TEAM_RULES_ENABLED is None:
        return {}                            # 대기 행 없음 + 규칙을 안 읽음(또는 표 조회 실패) — 조회 1번으로 끝
    team_rules = load_team_urgency_rules()   # 이미 읽었으면 캐시(조회 0번)
    enabled = _TEAM_RULES_ENABLED
    if enabled is None:
        print(f'[문장 판정] 대기 {len(rows)}건 처리 건너뜀 — 규칙 표 조회 실패(대기 행은 그대로, 다음 실행에서 다시)')
        return {}
    stale_rows = _stale_revival_rows(enabled)
    now = datetime.now(timezone.utc)
    now_iso = now.isoformat()
    # ⓪-1 판 올림 재요청 — 이미 대기 행에 있는 (규칙·판·기사)는 더하지 않는다(같은 PK가 한 upsert에 두 번 들어가면 오류)
    seen = {(x.get('rule_id'), x.get('sentence_rev'), x.get('news_id')) for x in rows}
    requeued = [x for x in _rev_bump_catchup(enabled, team_rules, now, now_iso)
                if (x['rule_id'], x['sentence_rev'], x['news_id']) not in seen]
    rows = rows + requeued
    if not rows and not stale_rows:
        return {}
    snap = (_RULES_LOADED_AT - timedelta(seconds=SENTENCE_SNAPSHOT_MARGIN_S)) if _RULES_LOADED_AT else None
    st = {'open': len(rows), 'judged': 0, 'true': 0, 'kept': 0, 'stale': 0, 'nohit': 0, 'failed': 0, 'retry': 0,
          'left': 0, 'skipped': 0, 'ins': 0, 'upd': 0, 'del': 0, 'cost': 0.0, 'revived': 0, 'requeued': len(requeued)}
    updates, todo = [], []
    for row in rows:
        rid, rev, tid = row.get('rule_id'), row.get('sentence_rev'), row.get('team_id')
        attempts = _as_int(row.get('attempts'))
        created = _parse_ts(row.get('created_at'))
        after_snap = bool(snap and created and created >= snap)
        r = enabled.get(rid)
        if r is None or not urgency_rules.has_sentence(r) or _rev_of(r) != rev or r.get('team_id') != tid:
            if after_snap:                   # 규칙을 읽은 뒤 들어온 요청 — 사본보다 새 규칙 때문일 수 있다, 다음 실행에서 본다
                st['skipped'] += 1
                continue
            updates.append(dict(_verdict_row(rid, rev, tid, 'stale', attempts=attempts), news_id=row.get('news_id')))
            st['stale'] += 1
            continue
        age_h = (now - created).total_seconds() / 3600 if created else None
        if attempts >= SENTENCE_MAX_ATTEMPTS or (age_h is not None and age_h > SENTENCE_OPEN_MAX_DAYS * 24):
            updates.append(dict(_verdict_row(rid, rev, tid, 'failed', attempts=attempts), news_id=row.get('news_id')))
            st['failed'] += 1
            continue
        if not team_rules.get(tid):          # 켜져 있지만 그 팀 규칙이 이번 실행에서 빠졌다(형식 오류) — 손대지 않는다
            st['skipped'] += 1
            continue
        todo.append({'row': row, 'rule': r, 'age_h': age_h, 'attempts': attempts, 'after_snap': after_snap})
    # 늦은 팀 알림 후보(#252) — requested_by 칸을 **받았고** 값이 null인 대기 행(이번 실행 되살림은 아래 revive라 빠진다) →
    # 판정 행 created_at을 함께 넘긴다: late 단계가 '기사 created_at + LATE_COLLECT_MAX_GAP_MIN 안에 생긴 요청'만 수집 경로로
    # 본다(되살림·관리자 SQL 재대기는 requested_by null인 채 created_at만 지금으로 바뀌어 다음 실행에 수집 경로로 둔갑한다).
    collect_req = {(t['row'].get('rule_id'), t['row'].get('sentence_rev'), t['row'].get('news_id')): t['row'].get('created_at')
                   for t in todo if 'requested_by' in t['row'] and t['row']['requested_by'] is None}
    # ⓪ 되살림 후보 — 판·팀을 다시 확인하고, 본문 없이 기사를 읽어 지금 낱말이 걸리는 것만 남긴다
    revive = []
    for row in stale_rows:
        rid, rev, tid = row.get('rule_id'), row.get('sentence_rev'), row.get('team_id')
        r = enabled.get(rid)
        if r is None or not urgency_rules.has_sentence(r) or _rev_of(r) != rev or r.get('team_id') != tid \
                or not team_rules.get(tid):
            continue                         # 옛 판·다른 팀·이번 실행에서 빠진 팀 — stale 그대로
        revive.append({'row': row, 'rule': r, 'age_h': 0.0, 'attempts': _as_int(row.get('attempts'))})
    light = _fetch_news([t['row'].get('news_id') for t in revive], _NEWS_LIGHT_COLS) if revive else {}
    revive_ok = []
    for t in revive:
        row = t['row']
        n = light.get(row.get('news_id'))
        if not n:
            continue
        if n.get('origin') == 'team' and row.get('rule_id') not in (_gate_ids_of(row.get('team_id')) or ()):
            continue                         # 팀 전용 기사 × 관문 아닌 규칙(위에서 닫은 행) — 되살리지 않는다(채점화면 §6)
        snippet = urgency_rules.rule_input_text(n.get('screen_text'), n.get('summary')) or ''
        if not urgency_rules.match_urgency_rules([t['rule']], n.get('title') or '', snippet):
            continue                         # 여전히 낱말 안 걸림 — stale 그대로(쓰기 없음)
        if t['attempts'] >= SENTENCE_MAX_ATTEMPTS:
            updates.append(dict(_verdict_row(row.get('rule_id'), row.get('sentence_rev'), row.get('team_id'), 'failed',
                                             attempts=t['attempts']), news_id=row.get('news_id')))
            st['failed'] += 1
            continue
        revive_ok.append(t)
    # 본문까지 읽는 것은 대기 행 + 낱말이 걸린 되살림 후보만
    news = _fetch_news([t['row'].get('news_id') for t in todo + revive_ok], _NEWS_JUDGE_COLS) \
        if (todo or revive_ok) else {}
    jobs = []
    for t in todo:
        row = t['row']
        n = news.get(row.get('news_id'))
        if not n:                            # 기사가 지워지는 중(cascade로 이 행도 사라진다) — 손대지 않는다
            st['skipped'] += 1
            continue
        if n.get('origin') == 'team':
            # 팀 전용 기사 × 그 팀 관문이 아닌 규칙(채점 화면이 기사 id를 내려주므로 화면이 요청할 수 있다) — 운영에서 그 규칙은
            # 팀 전용 기사에 쓰이지 않는다 → AI 없이 stale로 닫는다(채점화면 §6). 설정을 못 읽은 실행이면 손대지 않는다
            gates = _gate_ids_of(row.get('team_id'))
            if gates is None:
                st['skipped'] += 1
                continue
            if row.get('rule_id') not in gates:
                updates.append(dict(_verdict_row(row.get('rule_id'), row.get('sentence_rev'), row.get('team_id'), 'stale',
                                                 attempts=t['attempts']), news_id=row.get('news_id')))
                st['stale'] += 1
                continue
        snippet = urgency_rules.rule_input_text(n.get('screen_text'), n.get('summary')) or ''
        if not urgency_rules.match_urgency_rules([t['rule']], n.get('title') or '', snippet):
            if t['after_snap']:             # 사본 뒤 낱말 수정 때문에 들어온 요청일 수 있다 — 다음 실행에서 본다
                st['skipped'] += 1
                continue
            # 지금 규칙의 낱말이 안 걸리는 기사(낱말을 고쳤거나 요약이 바뀜) — 판정해도 쓰이지 않는다. 문장 판정은 낱말이
            # 걸린 기사에만(지침 do-not #251 — 낱말 = 1차 거름이자 비용 상한). 입력 글은 대시보드와 같은 rule_input_text.
            updates.append(dict(_verdict_row(row.get('rule_id'), row.get('sentence_rev'), row.get('team_id'), 'stale',
                                             attempts=t['attempts']), news_id=row.get('news_id')))
            st['nohit'] += 1
            continue
        inp = _sentence_input(n)
        if row.get('status') == 'wait_body' and not inp['body'] and \
                t['age_h'] is not None and t['age_h'] < SENTENCE_WAIT_BODY_HOURS:
            st['kept'] += 1                  # 아직 본문 대기 — 재수집(lampmanH-pc 10분마다)을 기다린다
            continue
        jobs.append(dict(t, **inp))
    revivals, revived_jobs = [], []
    for t in revive_ok:
        row = t['row']
        n = news.get(row.get('news_id'))
        if not n:
            continue
        # created_at = 지금 — 옛 요청 시각 그대로면 다음 실행의 3일 기한에 판정 전 failed가 된다(requested_by는 보내지 않아 보존)
        revivals.append(dict(_verdict_row(row.get('rule_id'), row.get('sentence_rev'), row.get('team_id'), 'pending',
                                          attempts=t['attempts']), news_id=row.get('news_id'), created_at=now_iso))
        revived_jobs.append(dict(t, **_sentence_input(n), revived=True))
    # 되살림은 판정 전에 먼저 저장 — 저장 못 한 것은 이번에 판정하지 않는다(stale 그대로, 다음 실행에서 다시)
    saved_rev, err = _upsert_rows('urgency_rule_verdicts', revivals, SENTENCE_CHUNK,
                                  on_conflict='rule_id,sentence_rev,news_id')
    if err:
        print(f'[문장 판정] 되살림 저장 실패(무시 — stale 그대로, 다음 실행에서 다시): {err}')
    rev_keys = {(r['rule_id'], r['sentence_rev'], r['news_id']) for r in saved_rev}
    for j in revived_jobs:                   # 대기 행 뒤에 붙인다 — 실행당 상한·시간 예산은 대기 행이 먼저 쓴다
        if (j['row'].get('rule_id'), j['row'].get('sentence_rev'), j['row'].get('news_id')) in rev_keys:
            jobs.append(j)
    st['revived'] = len(rev_keys)
    client = _sentence_client() if jobs else None
    # 판정 순서(Fable 재검토 #251): ⓐ 수집 경로 대기 행(requested_by null) → ⓑ 대시보드 요청·판 올림 재요청 → ⓒ 되살림.
    # 층 안에서는 규칙별 묶음(처음 나온 순서 = 새것부터). 실행당 상한·시간 예산은 앞 층이 먼저 쓴다.
    tiers = ({}, {}, {})
    for j in jobs:
        tier = 2 if j.get('revived') else (0 if j['row'].get('requested_by') is None else 1)
        tiers[tier].setdefault(j['rule']['id'], []).append(j)
    for grp in [g for by_rule in tiers for g in by_rule.values()]:
        sentence = (grp[0]['rule'].get('sentence') or '').strip()
        for j, res in zip(grp, _judge_jobs(client, sentence, grp, t0)):
            row = j['row']
            out = _result_row(row.get('rule_id'), row.get('sentence_rev'), row.get('team_id'), res, j['kind'],
                              j['attempts'], now_iso)
            if out is None:
                st['left'] += 1              # 상한·시간·키 없음·호출 장애 — 그대로 두고 다음 실행
                continue
            out['news_id'] = row.get('news_id')
            updates.append(out)
            if out['status'] == 'done':
                st['judged'] += 1
                st['true'] += int(out['verdict'])
            elif out['status'] == 'failed':
                st['failed'] += 1
            else:
                st['retry'] += 1
    saved, err = _upsert_rows('urgency_rule_verdicts', updates, SENTENCE_CHUNK,
                              on_conflict='rule_id,sentence_rev,news_id')
    if err:
        print(f'[문장 판정] 대기 행 갱신 일부 실패(무시 — 다음 실행에서 다시): {err}')
    _add_run_cost(saved)
    pairs = {}
    for u in saved:
        if u['status'] == 'done':
            st['cost'] += u['cost_usd']
            pairs.setdefault(u['team_id'], set()).add(u['news_id'])
            k = (u['rule_id'], u['sentence_rev'], u['news_id'])
            if u.get('verdict') is True and k in collect_req:        # 참 판정만 — 거짓은 새 팀 등급을 만들지 않는다
                _LATE_ALERT_PAIRS.setdefault(u['team_id'], {}).setdefault(u['news_id'], {})[u['rule_id']] = collect_req[k]
    if pairs:
        try:
            st['ins'], st['upd'], st['del'] = _rewrite_team_rows(pairs, news, team_rules)
        except Exception as e:
            print(f'[문장 판정] 팀 행 다시 쓰기 실패(무시): {str(e)[:120]}')
    if not rows and not st['revived'] and not updates:
        return st                            # 되살림 후보만 있었고 하나도 안 걸림 — 매 실행 같은 줄을 찍지 않는다
    print(f"[문장 판정] 대기 처리 — 대기 {st['open']}건 → 판정 {st['judged']}건(해당 {st['true']}) · 본문 대기 유지 {st['kept']}건"
          f" · 판 바뀜·꺼짐 {st['stale']}건 · 낱말 안 걸림 {st['nohit']}건 · 실패 확정 {st['failed']}건"
          f" · 재시도 {st['retry']}건 · 다음 실행 {st['left']}건"
          f" · 팀 행 +{st['ins']}/~{st['upd']}/-{st['del']} · ${st['cost']:.4f}"
          + (f" · 되살림 {st['revived']}건" if st['revived'] else '')
          + (f" · 판 올림 재요청 {st['requeued']}건" if st['requeued'] else '')
          + (f" · 건너뜀 {st['skipped']}건" if st['skipped'] else ''))
    return st


def _gate_ids_of(team_id):
    """그 팀 관문 규칙 id 집합(team_gate_rules — 관문의 정의는 이 하나, #342 채점화면 §0). 설정을 아직 안 읽었으면 읽는다.
    설정 조회가 실패한 실행이면 None(부르는 쪽이 손대지 않는다), 설정 행이 없으면 빈 집합."""
    load_team_news_settings()
    if _TEAM_NEWS.get('settings_failed'):
        return None
    return {r.get('id') for r in team_gate_rules(team_id, _team_setting(team_id))}


def _rewrite_team_rows(pairs: dict, news: dict, team_rules: dict) -> tuple:
    """판정이 새로 저장된 (팀 → 기사들)의 team_urgency rule 행을 지금 결정과 맞춘다(#251). 반환 (넣은 행, 고친 행, 지운 행).
    결정 = team_rule_decision_judged(그 팀의 켜진 규칙, 제목, rule_input_text(screen_text, summary), 공통값 news_feed.urgency,
    그 기사의 done 판정 전부) — 대시보드 재적용과 같은 입력. 쓰기 규칙:
      · human(팀원 수정)·ai 행은 **절대 건드리지 않는다**(설계안 §10 human > rule)
      · 결정이 바뀐 rule 행은 **그 자리에서 고친다**(update … source='rule' 조건) — 지웠다 넣으면 그 사이 화면·알림이 공통값으로
        비고, 그 틈에 사람이 고친 행을 덮을 수 있다
      · 결정이 새로 생긴 기사는 ignore_duplicates로 넣는다(그 사이 사람이 만든 행을 덮지 않는다)
      · 결정이 없어진 rule 행만 지운다(source='rule' 조건)
    쓰기마다 재시도(retry_util), 넣기 묶음이 실패하면 한 행씩(도중에 지워진 기사의 FK 오류 행만 빠진다).
    늦게 생긴·바뀐 rule 행은 세션 B 팀별 알림 대조 대상(설계안 §10-2)."""
    ids = sorted({nid for s in pairs.values() for nid in s})
    by_news, existing = {}, {}
    for i in range(0, len(ids), SENTENCE_ID_CHUNK):
        chunk = ids[i:i + SENTENCE_ID_CHUNK]
        for v in sb.table('urgency_rule_verdicts').select('rule_id,sentence_rev,news_id,verdict') \
                .in_('news_id', chunk).eq('status', 'done').execute().data or []:
            by_news.setdefault(v.get('news_id'), []).append(v)
        for t in sb.table('team_urgency').select('news_id,team_id,source,rule_id,urgency') \
                .in_('news_id', chunk).execute().data or []:
            existing[(t.get('news_id'), t.get('team_id'))] = t
    ins, upd, dels = [], [], {}
    if any((news.get(nid) or {}).get('origin') == 'team' for s in pairs.values() for nid in s):
        load_team_news_settings()                # 팀 전용 기사가 있을 때만(#342)
    for tid in sorted(pairs):
        trules = team_rules.get(tid) or []
        gate_ids = (_gate_ids_of(tid) or set()) if any((news.get(x) or {}).get('origin') == 'team' for x in pairs[tid]) \
            else set()
        for nid in sorted(pairs[tid]):
            n = news.get(nid)
            # 팀 전용 기사(origin='team', #342 설계 §4-2 ⑧)는 그 팀의 관문 규칙만으로 정한다 — 낱말만 있는 규칙이 보통 행을 만들어
            # 비교군을 오염시키거나(I1) 위에 놓인 낱말 규칙이 중요 판정을 가리지 않게(규칙 순서에 기대지 않는다).
            # 관문의 정의는 하나(team_gate_rules — 설정 id ∧ 그 팀 ∧ 켜짐 ∧ 문장 있음, 채점화면 §0)
            rs = [r for r in trules if r.get('id') in gate_ids] if (n or {}).get('origin') == 'team' else trules
            if not n or not rs:
                continue
            dec = urgency_rules.team_rule_decision_judged(
                rs, n.get('title') or '', urgency_rules.rule_input_text(n.get('screen_text'), n.get('summary')),
                n.get('urgency'), urgency_rules.verdict_map(by_news.get(nid)))
            ex = existing.get((nid, tid))
            if ex and ex.get('source') != 'rule':
                continue                     # human(팀원 수정)·ai — 불가침
            if ex and dec:
                if ex.get('rule_id') != dec['rule_id'] or ex.get('urgency') != dec['level']:
                    upd.append((nid, tid, dec))
            elif ex:
                dels.setdefault(tid, []).append(nid)
            elif dec:
                ins.append({'news_id': nid, 'team_id': tid, 'urgency': dec['level'], 'source': 'rule',
                            'rule_id': dec['rule_id']})
    n_upd = n_del = 0
    errs = []
    for nid, tid, dec in upd:
        try:
            _db_retry(lambda n_=nid, t_=tid, d_=dec: sb.table('team_urgency')
                      .update({'urgency': d_['level'], 'rule_id': d_['rule_id']})
                      .eq('news_id', n_).eq('team_id', t_).eq('source', 'rule').execute(), 'team_urgency')
            n_upd += 1
        except Exception as e:
            errs.append(str(e)[:120])
    for tid, nids in dels.items():
        for i in range(0, len(nids), SENTENCE_ID_CHUNK):
            part = nids[i:i + SENTENCE_ID_CHUNK]
            try:
                _db_retry(lambda p=part, t_=tid: sb.table('team_urgency').delete().eq('team_id', t_)
                          .eq('source', 'rule').in_('news_id', p).execute(), 'team_urgency')
                n_del += len(part)
            except Exception as e:
                errs.append(str(e)[:120])
    saved, err = _upsert_rows('team_urgency', ins, TEAM_URGENCY_CHUNK, on_conflict='news_id,team_id',
                              ignore_duplicates=True)
    if err:
        errs.append(err)
    if errs:
        print(f'[문장 판정] 팀 행 쓰기 일부 실패(무시 — 도중에 지워진 기사 등) {len(errs)}건: {errs[0]}')
    return len(saved), n_upd, n_del


def _sentence_budget_config():
    """(기준 금액, 알림 표시 {"<team_id>": "YYYY-MM"}) — app_config 두 키를 **한 번에** 읽는다. 값이 없거나 이상하면 기준은
    SENTENCE_BUDGET_USD, 표시는 {}. 조회 자체가 실패하면 None(이번 실행은 알림 점검을 건너뛴다 — 표시를 못 읽은 채 보내면
    같은 달에 두 번 갈 수 있다)."""
    try:
        rows = sb.table('app_config').select('key,value').in_('key', [_BUDGET_KEY, _BUDGET_MARK_KEY]) \
            .execute().data or []
    except Exception as e:
        print(f'[문장 판정] 비용 기준 조회 실패 — 이번 실행은 비용 알림 점검을 건너뜀: {str(e)[:80]}')
        return None
    cap, marks = SENTENCE_BUDGET_USD, {}
    for r in rows:
        if r.get('key') == _BUDGET_KEY:
            try:
                v = float(str(r.get('value') or '').strip())
                if 0 < v < float('inf'):
                    cap = v
            except ValueError:
                pass
        elif r.get('key') == _BUDGET_MARK_KEY:
            try:
                m = json.loads(r.get('value') or '{}')
                if isinstance(m, dict):
                    marks = {str(k): str(v) for k, v in m.items()}
            except ValueError:
                pass
    return cap, marks


def _team_month_cost(team_id, since_iso: str) -> float:
    """그 팀 판정 기록 중 judged_at ≥ since의 cost_usd 합계 + 팀 채점 시험 비용(team_grading_trials.cost_usd, judged_at ≥ since,
    #277 — 적용 복사 행은 비용 0이라 두 번 세지 않는다). PostgREST 1,000행 상한 때문에 유일 열 정렬로 페이지를 넘긴다(#233)."""
    total, lo, page = 0.0, 0, 1000
    while True:
        data = sb.table('urgency_rule_verdicts').select('cost_usd').eq('team_id', team_id) \
            .gte('judged_at', since_iso).order('rule_id').order('sentence_rev').order('news_id') \
            .range(lo, lo + page - 1).execute().data or []
        total += sum(float(r.get('cost_usd') or 0) for r in data)
        if len(data) < page:
            break
        lo += page
    lo = 0
    while True:
        data = sb.table('team_grading_trials').select('cost_usd').eq('team_id', team_id) \
            .gte('judged_at', since_iso).order('id').range(lo, lo + page - 1).execute().data or []
        total += sum(float(r.get('cost_usd') or 0) for r in data)
        if len(data) < page:
            return total
        lo += page


def _team_name(team_id) -> str:
    try:
        rows = sb.table('teams').select('id,name').eq('id', team_id).limit(1).execute().data
        if rows and rows[0].get('name'):
            return str(rows[0]['name'])
    except Exception:
        pass
    return f'팀 {team_id}'


def _sentence_budget_alert() -> int:
    """C4 — 이번 실행에 판정 비용이 생긴 팀만 본다: 이번 달(KST 1일 0시부터) 판정 비용 합계 ≥ 기준이고 그 팀의 알림 표시가
    이번 달이 아니면 운영자 텔레그램 1회 → **보낸 뒤에만** 표시(app_config sentence_rule_budget_alerted의 팀 = 'YYYY-MM')를
    남긴다(보내기가 실패하면 표시 없이 다음 실행에서 다시). 팀마다 달에 한 번. **판정은 멈추지 않는다**(운영자 결정).
    반환 = 보낸 알림 수."""
    teams = sorted((t for t, c in _SENTENCE_RUN_COST.items() if c > 0), key=str)
    if not teams:
        return 0
    cfg = _sentence_budget_config()
    if cfg is None:
        return 0
    cap, marks = cfg
    now_kst = datetime.now(KST)
    month = now_kst.strftime('%Y-%m')
    month_start = now_kst.replace(day=1, hour=0, minute=0, second=0, microsecond=0) \
        .astimezone(timezone.utc).isoformat()
    sent = 0
    for tid in teams:
        if marks.get(str(tid)) == month:
            continue                         # 이번 달 이미 알림
        total = _team_month_cost(tid, month_start)
        if total < cap:
            continue
        name = _team_name(tid)
        text = (f'⚠️ 팀 AI 문장 판정 비용\n{name}: 이번 달 ${total:.2f} — 기준 ${cap:.2f}를 넘었습니다(판정은 계속합니다).\n'
                '낱말이 너무 넓은 규칙이 없는지 「긴급도 설정 → 우리 팀」에서 확인해 주세요.')
        ok = notify.send_telegram(text, chat_id=TELEGRAM_CHAT_ID)
        print(f'[문장 판정] 비용 기준 넘김 — 팀 {tid} 이번 달 ${total:.2f} (기준 ${cap:.2f}) · 운영자 알림 '
              + ('발송' if ok else '실패(표시 없이 다음 실행에서 다시)'))
        if not ok:
            continue
        sent += 1
        marks[str(tid)] = month
        value = json.dumps(marks, ensure_ascii=False, sort_keys=True)
        try:
            _db_retry(lambda v=value: sb.table('app_config').upsert({'key': _BUDGET_MARK_KEY, 'value': v},
                                                                    on_conflict='key').execute(), 'app_config')
        except Exception as e:
            print(f'[문장 판정] 비용 알림 표시 저장 실패(다음 실행에서 한 번 더 갈 수 있음): {str(e)[:120]}')
    return sent


# ═══════════════════════════════════════════════════════
#  팀 채점(#277, 2026-10-04 — 설계 local_docs/팀채점_설계_261004.md §3·§7·§10·§11, Fable 재검토 대기)
#  · 세트 만들기(build_grading_sets, AI 0): 관리자·팀이 요청한 세트(team_grading_sets 'requested')를 다음 실행이 만든다.
#    풀 = 최근 30일 수집 경로 기사(origin null, #236) · 앞 세트 기사 제외 · 본문 ≥200자 · 같은 사건 1건. 그 팀의 지금 규칙·
#    사람 수정·저장 판정으로 갈래를 나눠 20건(team_grading.pick_set). 판정 대기 기사는 뽑지 않는다. 세트가 열리면 noise 시험
#    (지금 문장 그대로 한 번 더 — 「AI 흔들림 N건」) + 그 팀 지정 구독자 큐 topic 'team'(발송은 정기 :25 — S3 몫)
#  · 시험 판정(judge_grading_trials): 「다시 채점」 후보 규칙(≤5)의 문장을, 세트 기사 중 그 후보 낱말이 걸린 것만 **운영과 같은
#    함수**(_sentence_input → _judge_jobs → _judge_sentence_batch)로 **한 묶음**(≤20, 후보 하나 = 한 호출) 판정 →
#    team_grading_trial_verdicts. 운영 규칙·판정 표는 건드리지 않는다. 기존 규칙과 문장이 같은 후보는 지금 판 운영 판정을
#    그대로 쓴다(호출 0 — 같은 판 = 같은 답, reused). 실행당 상한·시간 예산·차단기는 운영 판정과 공유하고 대기 처리
#    (수집 경로 → 대시보드 요청 → 되살림) **뒤**에 돈다 — 수집 경로 판정을 밀어내지 않는다(설계 §11-6)
#  · 적용 복사(copy_applied_grading_trials): 팀이 적용하면(규칙 저장 → 시험 applied·applied_rev) 다음 실행 문장 처리 **맨 앞**에서
#    시험 판정을 운영 판정 표로 upsert(requested_by = GRADING_BY, 비용 0 — 시험 쪽에 이미 셈, judged_at = 복사 시각 — 사내
#    다리가 judged_at 이후분을 받는다) → 세트 기사의 운영 등급 = 시험 점수(설계 §3-2·§11-3). 규칙 사본보다 뒤에 적용된
#    시험은 다음 실행(새 사본)으로 미룬다. 지금 규칙과 판·문장·팀이 다르면 복사하지 않는다(그 사이 또 고침).
# ═══════════════════════════════════════════════════════
GRADING_BY = '00000000-0000-0000-0000-000000000001'   # 적용 복사 행의 requested_by 표식 — 수집 경로(null)가 아니므로 늦은 팀
                                                     # 알림(#252 B2) 후보가 아니다. null로 바꾸지 말 것
GRADING_POOL_DAYS = 30
GRADING_SETS_PER_RUN = 2            # 실행당 만드는 세트 수
GRADING_BUILD_MAX_ATTEMPTS = 3      # 만들기 실패가 이만큼이면 failed(운영자 봇 한 줄)
GRADING_TRIAL_CALLS_PER_RUN = 3     # 실행당 시험 판정 호출(설계 §11-6)
GRADING_TRIAL_MAX_ATTEMPTS = 3      # '호출은 됐는데 답에 기사가 빠짐'이 이만큼이면 failed
GRADING_TRIAL_MAX_HOURS = 24        # 대기 시험이 이보다 오래되면 failed(장애가 길어도 여기서 끝)
GRADING_APPLY_MAX_HOURS = 24        # 적용 복사를 이만큼 미뤄도 판이 안 맞으면 복사 없이 닫는다
GRADING_PAGE = 1000
_GRADING_POOL_COLS = 'id,title,screen_text,summary,urgency,created_at,url,origin'   # url·origin — 매체 조건·팀 전용(채점화면 §3)
_GRADING_TRIAL_COLS = 'id,set_id,team_id,kind,status,candidates,applied_rev,applied_at,attempts,created_at'
_GRADING_URL = 'https://radio-policy.github.io/?p=grading&set={}'


def _page_all(q_fn) -> list:
    """q_fn(lo, hi) → 쿼리. 1,000행씩 끝까지 읽는다(정렬은 부르는 쪽이 유일 열을 끝에 — #233)."""
    out, lo = [], 0
    while True:
        data = q_fn(lo, lo + GRADING_PAGE - 1).execute().data or []
        out.extend(data)
        if len(data) < GRADING_PAGE:
            return out
        lo += GRADING_PAGE


def _grading_alert(text: str) -> None:
    """운영자 봇 한 줄(세트 풀 부족·규칙 없음·만들기 실패) — 실패는 로그만."""
    try:
        notify.send_telegram(text, chat_id=TELEGRAM_CHAT_ID)
    except Exception as e:
        print(f'[팀 채점] 운영자 알림 실패(무시): {str(e)[:80]}')


def compose_grading_set(team_id: int, seed: int, now=None) -> dict:
    """세트 재료를 DB에서 읽어 20건을 고른다 — **쓰기 0, AI 0**. build_grading_sets와 tools_grading_probe.py(dry-run)가 같이 쓴다.
    반환 {'status': 'open'|'too_small'|'no_rules'|'retry', 'note', 'pick'(pick_set 결과, 항목에 text 포함), 'pool', 'waiting',
          'pool_from', 'pool_to', 'rules'(그 팀 켜진 규칙)}. 'retry' = 규칙 표 조회 실패·그 팀 규칙 형식 오류·팀 설정 조회 실패
          (다음 실행에서 다시).
    팀 설정(#342 채점화면 §3)은 여기서 **직접** 읽는다 — 세트 만들기는 main에서 collect_team_only보다 먼저 돌고, 팀 단위 구독자가
    없으면 그 앞에 설정을 읽는 자리가 없다. 설정 행이 있는 팀만: 공통 풀에 매체 조건 · 팀 전용 풀(origin='team' 30일 ∩ 그 팀 후보
    기록) · classify_article(mode, 관문 id) · 표본 낱말 · 팀 전용 먼저(본문 확인 앞) · 관문 규칙 상한 (4, 4). 행이 없으면 종전 그대로(I4)."""
    now = now or datetime.now(timezone.utc)
    settings = load_team_news_settings()
    if _TEAM_NEWS.get('settings_failed'):
        return {'status': 'retry', 'note': '팀 설정 조회 실패'}
    st = settings.get(team_id)
    team_rules = load_team_urgency_rules()
    enabled = _TEAM_RULES_ENABLED
    if enabled is None:
        return {'status': 'retry', 'note': '규칙 표 조회 실패'}
    trules = team_rules.get(team_id) or []
    if not trules:
        if any(r.get('team_id') == team_id for r in enabled.values()):
            return {'status': 'retry', 'note': '그 팀 규칙 형식 오류 — 이번 실행에서 빠짐'}
        return {'status': 'no_rules', 'note': '켜진 팀 규칙 0개'}
    kw = sb.table('team_criteria').select('keywords').eq('team_id', team_id).limit(1).execute().data or []
    keywords = (kw[0].get('keywords') if kw else None) or []
    prev = [s['id'] for s in sb.table('team_grading_sets').select('id').eq('team_id', team_id).execute().data or []]
    exclude = set()
    for i in range(0, len(prev), SENTENCE_ID_CHUNK):
        for r in sb.table('team_grading_items').select('news_id').in_('set_id', prev[i:i + SENTENCE_ID_CHUNK]) \
                .execute().data or []:
            exclude.add(r.get('news_id'))                # 앞 세트 기사는 다시 뽑지 않는다(설계 §7-7)
    pool_from = (now - timedelta(days=GRADING_POOL_DAYS)).isoformat()
    oids = (st or {}).get('source_oids')
    pool = [n for n in _page_all(lambda lo, hi: sb.table('news_feed').select(_GRADING_POOL_COLS).is_('origin', 'null')
                                 .gte('created_at', pool_from).order('id').range(lo, hi))
            if n.get('id') not in exclude and (not oids or urgency_rules.source_allowed(n.get('url'), oids))]
    gate_ids, mode = [], 'follow'
    if st:
        mode = st.get('mode') or 'follow'
        gate_ids = [r.get('id') for r in team_gate_rules(team_id, st)]
        pool += [n for n in _team_only_pool(team_id, pool_from) if n.get('id') not in exclude]
    team_rows = {r.get('news_id'): r for r in _page_all(
        lambda lo, hi: sb.table('team_urgency').select('news_id,team_id,source,rule_id,urgency').eq('team_id', team_id)
        .order('news_id').range(lo, hi))}
    srules = sorted(r['id'] for r in trules if urgency_rules.has_sentence(r))
    vrows = {}
    if srules:
        for v in _page_all(lambda lo, hi: sb.table('urgency_rule_verdicts')
                           .select('rule_id,sentence_rev,news_id,verdict').in_('rule_id', srules).eq('status', 'done')
                           .order('rule_id').order('sentence_rev').order('news_id').range(lo, hi)):
            vrows.setdefault(v.get('news_id'), []).append(v)
    words = team_grading.near_words(trules, keywords)
    if st and st.get('sample_words'):
        words = list(dict.fromkeys(words + [unicodedata.normalize('NFC', w) for w in st['sample_words']]))
    classified = []
    for n in pool:
        if st:
            c = team_grading.classify_article(n, trules, team_rows.get(n.get('id')), vrows.get(n.get('id')), words,
                                              mode=mode, gate_ids=gate_ids)
        else:
            c = team_grading.classify_article(n, trules, team_rows.get(n.get('id')), vrows.get(n.get('id')), words)
        if c and not c.get('waiting'):
            c['text'] = urgency_rules.rule_input_text(n.get('screen_text'), n.get('summary')) or ''
        classified.append(c)
    waiting = sum(1 for c in classified if c and c.get('waiting'))
    buckets = team_grading.bucket_lists(classified, seed)
    if st:
        # 팀 전용 먼저(§3-5) — 섞은 뒤·본문 확인 앞에서. 팀 전용 행 id는 40개 밖이어도 전부 본문 확인 대상
        buckets = team_grading.team_only_first(buckets)
    ids = team_grading.prefetch_ids(buckets)
    if st:
        have = set(ids)
        ids += [c['id'] for name in sorted(buckets) for c in buckets[name] if c.get('team_only') and c['id'] not in have]
    body_ok = set()
    for i in range(0, len(ids), SENTENCE_ID_CHUNK):
        for n in sb.table('news_feed').select('id,content').in_('id', ids[i:i + SENTENCE_ID_CHUNK]).execute().data or []:
            if isinstance(n.get('content'), str) and len(n['content'].strip()) >= team_grading.BODY_MIN:
                body_ok.add(n.get('id'))
    from news_dedup import extract_keywords
    rwords = {r.get('id'): team_grading.rule_words(r) for r in trules}
    if st:
        pick = team_grading.pick_set(buckets, seed, body_ok, lambda c: extract_keywords(c.get('title') or ''),
                                     lambda c: rwords.get(c.get('rule_id')) or (),
                                     rule_caps={g: (4, 4) for g in gate_ids} or None)
    else:
        pick = team_grading.pick_set(buckets, seed, body_ok, lambda c: extract_keywords(c.get('title') or ''),
                                     lambda c: rwords.get(c.get('rule_id')) or ())
    k = pick['counts']
    note = (f"A{k['A']} B{k['B']} S{k['S']} C{k['C']} D{k['D']} · 공통 긴급 {pick['common_urgent']} · "
            f"풀 {len(pool)} · 판정 대기 제외 {waiting}" + (' · 풀 얇음' if pick['pool_thin'] else ''))
    if st:
        tc = team_grading.team_only_counts(pick['items'])
        note += f" · 팀 전용 {tc['n']}건(참 {tc['true']}·거짓 {tc['false']}·표본 {tc['sample']})" + \
            (' · own' if mode == 'own' else '')
    return {'status': 'too_small' if pick['too_small'] else 'open', 'note': note, 'pick': pick, 'pool': len(pool),
            'waiting': waiting, 'pool_from': pool_from, 'pool_to': now.isoformat(), 'rules': trules}


def _grading_item_row(set_id, c: dict) -> dict:
    return {'set_id': set_id, 'news_id': c['id'], 'seq': c['seq'], 'slot': c['slot'], 'hit_kind_at_build': c['kind'],
            'common_level_at_build': c['common'], 'team_level_at_build': c['team_level'],
            'team_source_at_build': c['team_source'], 'rule_id_at_build': c.get('rule_id'),
            'rule_sentence_at_build': bool(c.get('rule_sentence'))}


def _noise_candidates(trules: list, items: list) -> list:
    """noise 시험 후보 = 그 팀의 지금 문장 규칙 중 세트 기사에 낱말이 걸리는 것(규칙 행 그대로 + sentence_rev)."""
    out = []
    for r in trules:
        if not urgency_rules.has_sentence(r):
            continue
        if not any(urgency_rules.match_urgency_rules([r], c.get('title') or '', c.get('text') or '') for c in items):
            continue
        out.append({'rule_id': r.get('id'), 'position': r.get('position', 100), 'mode': r.get('mode'),
                    'level': r.get('level'), 'any_words': r.get('any_words') or [], 'and_any': r.get('and_any') or [],
                    'none_words': r.get('none_words') or [], 'sentence': r.get('sentence') or '',
                    'sentence_rev': _rev_of(r), 'enabled': True})
    return out


def _grading_notice_html(set_id, n: int) -> str:
    """채점 준비 알림(구독자 봇, #184 꼴 — 제목 한 줄 굵게·본문 blockquote·링크에 ?p=, #190)."""
    url = _GRADING_URL.format(set_id).replace('&', '&amp;')
    return (f'<b>📝 우리 팀 뉴스 기준 채점 {n}건이 준비됐습니다</b>\n'
            '<blockquote>대시보드 「긴급도 설정 → 우리 팀 → 채점」에서 기사마다 중요·보통·참고를 골라 주세요(로그인 필요). '
            '답은 우리 팀 규칙이 맞는지 재는 데만 쓰고, 기사 등급은 바꾸지 않습니다.</blockquote>\n'
            f'📊 <a href="{url}">채점 화면 열기</a>')


def _team_subscriber_count(team_id):
    """그 팀으로 지정된 활성 구독자 수(채점 알림 topic 'team'을 받는 사람) — 조회 실패면 None."""
    try:
        data = sb.table('telegram_subscribers').select('chat_id').eq('team_id', team_id).eq('active', True) \
            .limit(50).execute().data or []
        return len(data)
    except Exception as e:
        print(f'[팀 채점] 팀 구독자 조회 실패(큐·운영자 줄 둘 다): {str(e)[:80]}')
        return None


def build_grading_sets() -> int:
    """요청된 세트(requested — 또는 앞 실행이 만들다 멈춘 building)를 만든다(설계 §7). 반환 = 끝낸 세트 수. 세트가 없으면 조회 1번.
    열림 = 항목 저장 → noise 시험 → 큐 topic 'team'. too_small·no_rules·failed = 운영자 봇 한 줄(채점 안 열림)."""
    sets = sb.table('team_grading_sets').select('id,team_id,status,build_attempts').in_('status', ['requested', 'building']) \
        .order('id').limit(GRADING_SETS_PER_RUN).execute().data or []
    done = 0
    for s in sets:
        sid, tid = s.get('id'), s.get('team_id')
        attempts = _as_int(s.get('build_attempts')) + 1
        try:
            sb.table('team_grading_sets').update({'status': 'building', 'build_attempts': attempts}).eq('id', sid).execute()
            seed = random.SystemRandom().randrange(1, 2 ** 31)
            res = compose_grading_set(tid, seed)
            if res['status'] == 'retry':
                raise RuntimeError(res['note'])
            name = _team_name(tid)
            if res['status'] == 'no_rules':
                sb.table('team_grading_sets').update({'status': 'no_rules', 'note': res['note']}).eq('id', sid).execute()
                _grading_alert(f'📝 팀 채점 세트 못 만듦 — {name}: 켜진 팀 규칙이 없습니다(규칙을 먼저 등록)')
                print(f'[팀 채점] 세트 {sid}({name}) 규칙 없음 — no_rules')
                done += 1
                continue
            pick = res['pick']
            items = [_grading_item_row(sid, c) for c in pick['items']]
            if res['status'] == 'open':
                sb.table('team_grading_items').delete().eq('set_id', sid).execute()   # 멈췄던 만들기의 남은 항목
                sb.table('team_grading_items').insert(items).execute()
            sb.table('team_grading_sets').update({
                'status': res['status'], 'built_at': datetime.now(timezone.utc).isoformat(),
                'pool_from': res['pool_from'], 'pool_to': res['pool_to'], 'pool_thin': bool(pick['pool_thin']),
                'seed': seed, 'note': res['note'][:500]}).eq('id', sid).execute()
            done += 1
            print(f"[팀 채점] 세트 {sid}({name}) {res['status']} — {len(items)}건 · {res['note']}")
            if res['status'] == 'too_small':
                _grading_alert(f'📝 팀 채점 세트 풀 부족 — {name}: {len(items)}건(14건 미만, 채점 안 열림) · {res["note"]}')
                continue
            cands = _noise_candidates(res['rules'], pick['items'])
            if cands:
                sb.table('team_grading_trials').insert({'set_id': sid, 'team_id': tid, 'kind': 'noise',
                                                        'candidates': cands}).execute()
            else:
                sb.table('team_grading_sets').update({'noise_mismatch': 0, 'noise_compared': 0}).eq('id', sid).execute()
            from subscriber_notify import queue_team_notice
            n_subs = _team_subscriber_count(tid)
            if n_subs == 0 or n_subs is None:
                # G8(채점화면 §7) — 팀 구독자가 없으면(채점 중 「팀 없음」) 운영자가 링크를 대표에게 전한다. 큐에는 넣지 않는다 —
                # 넣어 두면 72시간 안에 팀을 다시 지정했을 때 끝난 세트의 「채점 N건 준비」가 뒤늦게 간다. 조회 실패면 둘 다
                _grading_alert(f'📝 {name} 채점 세트 열림(팀 구독자 없음) — {_GRADING_URL.format(sid)}' if n_subs == 0 else
                               f'📝 {name} 채점 세트 열림(구독자 조회 실패 — 큐에도 넣음) — {_GRADING_URL.format(sid)}')
            if n_subs != 0:
                queue_team_notice(sb, tid, _grading_notice_html(sid, len(items)))
        except Exception as e:
            back = 'failed' if attempts >= GRADING_BUILD_MAX_ATTEMPTS else 'requested'
            print(f'[팀 채점] 세트 {sid} 만들기 실패({attempts}회째 → {back}): {str(e)[:120]}')
            try:
                sb.table('team_grading_sets').update({'status': back, 'note': f'만들기 실패: {str(e)[:200]}'}) \
                    .eq('id', sid).execute()
            except Exception as e2:
                print(f'[팀 채점] 세트 {sid} 상태 되돌리기 실패(다음 실행이 building을 다시 집는다): {str(e2)[:80]}')
            if back == 'failed':
                _grading_alert(f'📝 팀 채점 세트 {sid} 만들기 {attempts}번 실패 — {str(e)[:120]}')
    return done


def _trial_plan(t: dict, news: dict, ids: list, gate_ids=None) -> tuple:
    """시험 하나의 판정 계획 → (계획 [(cand_idx, 규칙, 걸린 news_id 목록)], 오류 글). 문장 없는 후보는 판정할 것이 없다.
    팀 전용 항목(origin='team')은 관문 규칙(gate_ids)을 고치는 후보만 판정한다(채점화면 §6 — 화면도 쓰지 않는다)."""
    plan = []
    gates = set(gate_ids or ())
    for idx, cand in enumerate(t.get('candidates') or []):
        rule, err = team_grading.candidate_rule(cand, idx, t.get('team_id'))
        if err:
            return [], err
        if not urgency_rules.has_sentence(rule):
            continue
        hits = [nid for nid in ids if nid in news
                and not (news[nid].get('origin') == 'team' and rule.get('id') not in gates)
                and urgency_rules.match_urgency_rules(
            [rule], news[nid].get('title') or '',
            urgency_rules.rule_input_text(news[nid].get('screen_text'), news[nid].get('summary')) or '')]
        plan.append((idx, rule, hits))
    return plan, ''


def _trial_reuse_rows(t: dict, idx: int, rule: dict, nids: list, enabled) -> list:
    """기존 규칙과 문장이 같은 후보(kind 'trial') — 지금 판 운영 done 판정을 그대로 시험 판정으로(호출 0, reused).
    noise 시험은 다시 쓰지 않는다(흔들림을 재는 것이 목적)."""
    if t.get('kind') != 'trial' or not nids or not isinstance(enabled, dict):
        return []
    r = enabled.get(rule.get('id'))
    if not r or r.get('team_id') != t.get('team_id') or not urgency_rules.has_sentence(r) \
            or not team_grading.same_sentence(r.get('sentence'), rule.get('sentence')):
        return []
    rows = []
    for i in range(0, len(nids), SENTENCE_ID_CHUNK):
        for v in sb.table('urgency_rule_verdicts').select('news_id,verdict,reason,input_kind,model') \
                .eq('rule_id', r['id']).eq('sentence_rev', _rev_of(r)).eq('status', 'done') \
                .in_('news_id', nids[i:i + SENTENCE_ID_CHUNK]).execute().data or []:
            if isinstance(v.get('verdict'), bool):
                rows.append({'trial_id': t['id'], 'cand_idx': idx, 'news_id': v['news_id'], 'verdict': v['verdict'],
                             'reason': v.get('reason') or '', 'input_kind': v.get('input_kind') or '',
                             'model': v.get('model') or '', 'cost_usd': 0.0, 'reused': True})
    return rows


def _trial_finish(t: dict, status: str, note: str = '') -> float:
    """시험을 judged·failed로 닫는다 — 비용 = 그 시험 판정 행 합계. noise면 운영 판정과 대조해 세트에 흔들림을 적는다.
    반환 = 시험 비용(USD)."""
    tv = sb.table('team_grading_trial_verdicts').select('cand_idx,news_id,verdict,cost_usd') \
        .eq('trial_id', t['id']).execute().data or []
    cost = round(sum(float(v.get('cost_usd') or 0) for v in tv), 6)
    sb.table('team_grading_trials').update({'status': status, 'judged_at': datetime.now(timezone.utc).isoformat(),
                                            'cost_usd': cost, 'note': note[:300]}).eq('id', t['id']).execute()
    if t.get('kind') == 'noise' and status == 'judged':
        mism, comp = _noise_compare(t, tv)
        sb.table('team_grading_sets').update({'noise_mismatch': len(mism), 'noise_compared': len(comp)}) \
            .eq('id', t['set_id']).execute()
        print(f'[팀 채점] 세트 {t["set_id"]} AI 흔들림 {len(mism)}/{len(comp)}건(같은 문장을 다시 판정해 저장 판정과 다름)')
    return cost


def _noise_compare(t: dict, tv: list) -> tuple:
    """noise 판정 vs 운영 done 판정(같은 규칙·같은 판·같은 기사) → (어긋난 기사 집합, 대조한 기사 집합)."""
    cands = t.get('candidates') or []
    by_rule = {}
    for v in tv:
        idx = _as_int(v.get('cand_idx'), -1)
        if 0 <= idx < len(cands) and isinstance(cands[idx], dict):
            c = cands[idx]
            by_rule.setdefault((c.get('rule_id'), _as_int(c.get('sentence_rev'))), {})[v.get('news_id')] = v.get('verdict')
    mism, comp = set(), set()
    for (rid, rev), got in by_rule.items():
        nids = sorted(got)
        for i in range(0, len(nids), SENTENCE_ID_CHUNK):
            for o in sb.table('urgency_rule_verdicts').select('news_id,verdict').eq('rule_id', rid) \
                    .eq('sentence_rev', rev).eq('status', 'done').in_('news_id', nids[i:i + SENTENCE_ID_CHUNK]) \
                    .execute().data or []:
                nid = o.get('news_id')
                if isinstance(o.get('verdict'), bool) and nid in got:
                    comp.add(nid)
                    if o['verdict'] != got[nid]:
                        mism.add(nid)
    return mism, comp


def judge_grading_trials(trials: list) -> dict:
    """대기 시험(pending — noise·trial)을 판정한다(설계 §3-2·§3-3). 후보마다 세트 기사 중 낱말이 걸린 것을 **한 묶음**으로 —
    실행당 남은 상한이 묶음보다 작거나 시간 예산이 지났으면 그 시험은 다음 실행(묶음을 쪼개지 않는다, §3-1(a)).
    호출 통째 실패 = 시도 수 불변·이번 실행 판정 중단(차단기 공유), 답에 빠진 기사 = 시도 1회. 반환 = 로그용 집계."""
    st = {'judged': 0, 'failed': 0, 'calls': 0, 'reused': 0, 'left': 0}
    if not trials:
        return st
    now = datetime.now(timezone.utc)
    t0 = time.monotonic()
    client = None
    enabled = None
    if any(t.get('kind') == 'trial' for t in trials):
        load_team_urgency_rules()
        enabled = _TEAM_RULES_ENABLED
    for t in trials:
        created = _parse_ts(t.get('created_at'))
        attempts = _as_int(t.get('attempts'))
        if attempts >= GRADING_TRIAL_MAX_ATTEMPTS or (created and (now - created).total_seconds() > GRADING_TRIAL_MAX_HOURS * 3600):
            _trial_finish(t, 'failed', '시도·기한 초과')
            st['failed'] += 1
            continue
        ids = [r.get('news_id') for r in sb.table('team_grading_items').select('news_id').eq('set_id', t['set_id'])
               .order('news_id').execute().data or []]
        news = _fetch_news(ids, _NEWS_JUDGE_COLS)
        gate_ids = None
        if any(n.get('origin') == 'team' for n in news.values()):
            load_team_news_settings()
            if _TEAM_NEWS.get('settings_failed'):          # 관문을 모르면 팀 전용 항목을 판정하지 않고 다음 실행으로
                st['left'] += 1
                continue
            # 설정의 관문 id 그대로(채점화면 §12 F3) — 켜짐·문장은 후보가 정한다(_trial_plan의 has_sentence). 지금 꺼진 관문을
            # 화면에서 되살리는 후보도 팀 전용 항목을 판정해야 화면(_grEval)과 같다. 적용 뒤 _rewrite_team_rows는 team_gate_rules 그대로
            gate_ids = list((_team_setting(t['team_id']) or {}).get('gate_rule_ids') or [])
        plan, err = _trial_plan(t, news, ids, gate_ids)
        if err:
            _trial_finish(t, 'failed', f'후보 형식 오류: {err}')
            st['failed'] += 1
            continue
        have = {(_as_int(v.get('cand_idx')), v.get('news_id')) for v in
                sb.table('team_grading_trial_verdicts').select('cand_idx,news_id').eq('trial_id', t['id']).execute().data or []}
        complete, stop, missing = True, False, 0
        for idx, rule, hits in plan:
            todo = [nid for nid in hits if (idx, nid) not in have]
            reuse = _trial_reuse_rows(t, idx, rule, todo, enabled)
            if reuse:
                saved, _e = _upsert_rows('team_grading_trial_verdicts', reuse, SENTENCE_CHUNK,
                                         on_conflict='trial_id,cand_idx,news_id')
                st['reused'] += len(saved)
                have |= {(idx, r['news_id']) for r in saved}
                todo = [nid for nid in todo if (idx, nid) not in have]
            if not todo:
                continue
            room = SENTENCE_PER_RUN_MAX - _SENTENCE_RUN.get('judged', 0)
            if st['calls'] >= GRADING_TRIAL_CALLS_PER_RUN or room < len(todo) or _SENTENCE_RUN.get('broken') \
                    or time.monotonic() - t0 > SENTENCE_TIME_BUDGET_S:
                complete, stop = False, True
                break
            if client is None:
                client = _sentence_client()
                if client is None:
                    complete, stop = False, True
                    break
            inputs = [dict(_sentence_input(news[nid]), news_id=nid) for nid in todo]
            res = _judge_jobs(client, (rule.get('sentence') or '').strip(), inputs, t0)
            st['calls'] += 1
            if any(r is None for r in res):          # 보내지 않음·호출 통째 실패 — 시도 수 불변, 다음 실행
                complete, stop = False, True
                break
            rows = []
            for j, r in zip(inputs, res):
                match, why, share = r
                if match is None:
                    missing += 1
                    continue
                rows.append({'trial_id': t['id'], 'cand_idx': idx, 'news_id': j['news_id'], 'verdict': match,
                             'reason': why, 'input_kind': j['kind'], 'model': SENTENCE_MODEL, 'cost_usd': share,
                             'reused': False})
            saved, e2 = _upsert_rows('team_grading_trial_verdicts', rows, SENTENCE_CHUNK,
                                     on_conflict='trial_id,cand_idx,news_id')
            run_cost = sum(float(x.get('cost_usd') or 0) for x in saved)
            _SENTENCE_RUN_COST[t['team_id']] = _SENTENCE_RUN_COST.get(t['team_id'], 0.0) + run_cost
            if len(saved) < len(rows):
                complete = False
                print(f'[팀 채점] 시험 {t["id"]} 판정 저장 일부 실패(다음 실행에서 다시): {e2}')
            if missing:
                complete = False
        if stop:                                     # 상한·시간·키 없음·호출 장애 — 남은 시험도 다음 실행
            st['left'] += 1
            break
        if not complete:
            if missing:
                n = attempts + 1
                sb.table('team_grading_trials').update({'attempts': n}).eq('id', t['id']).execute()
                if n >= GRADING_TRIAL_MAX_ATTEMPTS:
                    _trial_finish(t, 'failed', f'답에 빠진 기사 {missing}건이 {n}번')
                    st['failed'] += 1
                    continue
            st['left'] += 1
            continue
        _trial_finish(t, 'judged')
        st['judged'] += 1
    return st


def copy_applied_grading_trials(trials=None) -> int:
    """적용된 시험의 판정 → 운영 판정 표(설계 §3-2 「적용」). process_open_sentence_verdicts **맨 앞**에서 부른다 — 브라우저 재적용이
    넣은 같은 (규칙·판·기사) 대기 행을 done으로 덮어 다시 묻지 않는다(_rev_bump_catchup·되살림은 지금 판 행이 있으면 건너뜀).
    시험이 적용된 시각이 이 실행의 규칙 사본(−SENTENCE_SNAPSHOT_MARGIN_S)보다 뒤면 다음 실행으로 미룬다 — 사본에 새 판이 없다.
    후보마다 지금 규칙(사본)의 팀·판(applied_rev)·문장이 시험 때와 같을 때만 복사한다. 복사 뒤 그 (팀, 기사)의 rule 행을 지금 결정과
    맞춘다(_rewrite_team_rows — human·ai 행 불가침). 반환 = 복사한 판정 행 수. 적용 시험이 없으면 조회 1번(trials를 넘기면 0번)."""
    if trials is None:
        trials = sb.table('team_grading_trials').select(_GRADING_TRIAL_COLS).eq('status', 'applied') \
            .is_('copied_at', 'null').order('id').limit(20).execute().data or []
    trials = [t for t in trials if t.get('status') == 'applied']
    if not trials:
        return 0
    load_team_news_settings()
    if _TEAM_NEWS.get('settings_failed'):
        # 관문을 모르면 팀 전용 세트 기사의 팀 행이 틀리게 써진다 — 복사하지 않고 copied_at도 안 찍는다(다음 실행, 채점화면 §6)
        print(f'[팀 채점] 적용 복사 {len(trials)}건 건너뜀 — 팀 설정 조회 실패(다음 실행에서 다시)')
        return 0
    team_rules = load_team_urgency_rules()
    enabled = _TEAM_RULES_ENABLED
    if enabled is None:
        print(f'[팀 채점] 적용 복사 {len(trials)}건 건너뜀 — 규칙 표 조회 실패(다음 실행에서 다시)')
        return 0
    snap = (_RULES_LOADED_AT - timedelta(seconds=SENTENCE_SNAPSHOT_MARGIN_S)) if _RULES_LOADED_AT else None
    now = datetime.now(timezone.utc)
    now_iso = now.isoformat()
    total = 0
    for t in trials:
        applied = _parse_ts(t.get('applied_at'))
        late = bool(applied and (now - applied).total_seconds() > GRADING_APPLY_MAX_HOURS * 3600)
        if applied and snap and applied >= snap:
            continue                                 # 규칙 사본보다 뒤에 적용 — 다음 실행(새 사본)에서
        cands = t.get('candidates') or []
        ar = t.get('applied_rev') if isinstance(t.get('applied_rev'), dict) else {}
        wanted, notes, wait = {}, [], False
        for key in sorted(ar, key=lambda k: _as_int(k, -1)):
            idx, m = _as_int(key, -1), ar[key]
            if not (0 <= idx < len(cands)) or not isinstance(m, dict) or not isinstance(cands[idx], dict):
                notes.append(f'{key}: 형식 오류')
                continue
            if not urgency_rules.has_sentence(cands[idx]):
                continue                             # 낱말만 바꾼 후보 — 복사할 판정 없음
            rid, rev = m.get('rule_id'), m.get('rev')
            r = enabled.get(rid)
            if r and r.get('team_id') == t['team_id'] and _rev_of(r) == rev \
                    and team_grading.same_sentence(r.get('sentence'), cands[idx].get('sentence')):
                wanted[idx] = (rid, rev)
            elif (r is None or _rev_of(r) < _as_int(rev)) and not late:
                wait = True                          # 사본이 아직 옛 판(드묾) — 기한 안에서 다음 실행
            else:
                notes.append(f'{rid}: 지금 규칙과 다름(판 {_rev_of(r) if r else "없음"} ≠ {rev}) — 복사 안 함')
        if wait:
            continue
        rows = []
        if wanted:
            for v in sb.table('team_grading_trial_verdicts').select('cand_idx,news_id,verdict,reason,input_kind,model') \
                    .eq('trial_id', t['id']).in_('cand_idx', sorted(wanted)).execute().data or []:
                rid, rev = wanted[_as_int(v.get('cand_idx'))]
                rows.append(dict(_verdict_row(rid, rev, t['team_id'], 'done', verdict=bool(v.get('verdict')),
                                              reason=v.get('reason') or '', input_kind=v.get('input_kind') or '',
                                              model=v.get('model') or '', cost=0.0, attempts=1, judged_at=now_iso),
                                 news_id=v.get('news_id'), requested_by=GRADING_BY))
        saved, err = _upsert_rows('urgency_rule_verdicts', rows, SENTENCE_CHUNK,
                                  on_conflict='rule_id,sentence_rev,news_id') if rows else ([], '')
        if rows and not saved:
            print(f'[팀 채점] 시험 {t["id"]} 적용 복사 실패(다음 실행에서 다시): {err}')
            continue
        total += len(saved)
        pairs = {}
        for s in saved:
            pairs.setdefault(s['team_id'], set()).add(s['news_id'])
        if pairs:
            try:
                # origin — 팀 전용 세트 기사는 관문 규칙만으로 정한다(#342 채점화면 §6, 빠져 있으면 전체 규칙이 적용된다)
                news = _fetch_news([n for v in pairs.values() for n in v], 'id,title,screen_text,summary,urgency,origin')
                _rewrite_team_rows(pairs, news, team_rules)
            except Exception as e:
                print(f'[팀 채점] 시험 {t["id"]} 팀 행 다시 쓰기 실패(무시): {str(e)[:120]}')
        if err:
            notes.append(f'일부 저장 실패: {err[:80]}')
        sb.table('team_grading_trials').update({'copied_at': now_iso, 'note': ' · '.join(notes)[:300]}) \
            .eq('id', t['id']).execute()
        _TEAM_NEWS['copied_teams'].add(t['team_id'])   # 좁힌 적용 뒤 팀 전용 행 다시 쓰기(_team_only_catchup, §6)
        print(f'[팀 채점] 시험 {t["id"]} 적용 복사 {len(saved)}건' + (f' · {"; ".join(notes)}' if notes else ''))
    return total


def run_team_grading() -> None:
    """세트 만들기 → 대기 시험 판정(process_open_sentence_verdicts의 대기 처리 뒤). 할 일이 없으면 조회 2번(세트·시험)."""
    try:
        build_grading_sets()
    except Exception as e:
        print(f'[팀 채점] 세트 만들기 실패(무시): {str(e)[:120]}')
    trials = sb.table('team_grading_trials').select(_GRADING_TRIAL_COLS).eq('status', 'pending') \
        .order('created_at').order('id').limit(10).execute().data or []
    if not trials:
        return
    st = judge_grading_trials(trials)
    print(f"[팀 채점] 시험 판정 — 대기 {len(trials)}건 → 끝 {st['judged']} · 실패 {st['failed']} · 다음 실행 {st['left']}"
          f" · 호출 {st['calls']} · 운영 판정 재사용 {st['reused']}건")


def generate_summary(title: str, source: str, published_at: str, content: str) -> str:
    """기사 본문을 Claude Haiku로 요약해 반환. 실패 시 빈 문자열."""
    if not ANTHROPIC_API_KEY or not content:
        return ''
    body_snippet = content.replace('\n', ' ').strip()[:3000]
    user_msg = (
        '다음 뉴스를 핵심 포인트 3~5개로 요약하세요.\n'
        '- 각 포인트를 줄바꿈으로 구분하세요.\n'
        '- 각 포인트는 1~2문장, 육하원칙(누가/무엇을/왜/어떻게) 포함.\n'
        '- 불릿 기호(•, -, * 등)는 붙이지 마세요. 순수 텍스트만.\n\n'
        f'제목: {title}\n출처: {source}\n날짜: {str(published_at)[:10]}\n\n본문:\n{body_snippet}'
    )
    try:
        client = anthropic.Anthropic(api_key=ANTHROPIC_API_KEY)
        # Haiku 5.5(2026-10-17, 모델 전환 판정 §6 #7): 추론 끔 + 상한 500 → 700(토큰 ≈ +30 %), 글은 type으로 읽는다
        resp = client.messages.create(
            model='claude-haiku-5-5',
            max_tokens=700,
            thinking={'type': 'disabled'},
            system='당신은 전파·통신 정책 뉴스를 간결하게 요약하는 전문가입니다. 사실만 기반으로 핵심 포인트를 줄바꿈으로 구분하여 작성하세요. 불릿 기호 없이 텍스트만 출력하세요.',
            messages=[{'role': 'user', 'content': user_msg}]
        )
        # 거부(stop_reason 'refusal')는 text 블록이 없어 ''(종전 실패와 같은 처리)
        return ''.join(b.text for b in resp.content if getattr(b, 'type', '') == 'text').strip()
    except Exception as e:
        print(f'[요약 오류] {title[:30]}: {e}')
        return ''


# ═══════════════════════════════════════════════════════
#  텔레그램 알림 (긴급 기사 전용)
# ═══════════════════════════════════════════════════════

#  분야 태그 한글 라벨 — **운영자 알림 전용** (운영자 지시 2026-08-03).
#  구독자(팀원) 메시지에는 칩을 붙이지 않는다: 태그가 틀렸을 때 팀원은 고칠 방법이 없어
#  신뢰만 깎이고, 판정 품질은 운영자가 감시하는 것이 맞다. 태그는 구독자 쪽에서 여전히
#  '누구에게 보낼지' 필터로만 쓰인다(send-subscriber-briefing).
#  라벨 원본은 supabase/functions/_shared/news_tags.ts — 사본이므로 같이 고칠 것.
#  · 최대 3개를 자르지 않고 **전부** 보여준다(구독자용 pickChips는 2개 상한). 과다 부착도
#    운영자가 봐야 할 품질 신호이기 때문이다.
#  · 태그가 없으면 '미판정' — 안전망(_spectrum_safety_net)까지 지나고도 빈 것이라
#    프롬프트를 손봐야 한다는 뜻이므로 조용히 넘기면 안 된다.
TAG_LABELS_KO = {
    'spectrum': '주파수·망', 'market': '요금·시장', 'regulation': '규제·제재',
    'security': '보안·정보', 'ai': 'AI',
}


def tag_labels(tags) -> str:
    """태그 slug 목록 → 운영자 알림용 한글 문자열. 빈 값이면 '미판정'."""
    if not isinstance(tags, list) or not tags:
        return '미판정'
    # 모르는 slug는 그대로 노출한다 — 조용히 버리면 사본 드리프트를 못 알아챈다.
    return ' · '.join(TAG_LABELS_KO.get(str(t), str(t)) for t in tags)


REMIND_AFTER_H = 24          # 사건 대표가 이 시간을 넘으면 재보도 1건을 리마인드로 통과(#181) — ①-2가 같은 소식이라고 한 기사만(T18)
KW_TRUST_H = 18              # ① 키워드 일치만으로 억제하는 한도(T18, 2026-09-30) — 사건 대표가 이 시간 안일 때만. 넘거나 모르면 ①-2가 정한다
REMIND_MIN_SHARE = 0.5       # 리마인드 문턱(#256) — 그 사건의 3일 창 기사 중 이 채널 등급(공통 = 긴급) 비율이 이 미만이면 보류
REMIND_HOLD_MARK = '[리마인드보류]'   # 보류 기록의 shared_keywords 접두 — '[리마인드]'로 시작하지 않아 사슬·사내 다리가 '미발송'으로 읽는다
ALERT_CHAIN_DAYS = 10        # 억제 사슬 조회 창(일)
ALERT_PAGE = 1000            # PostgREST 요청당 상한 — 사슬·비교군 조회는 order + range 페이지(#66·#233)

# group_same_event 메모(#252) — 한 실행 안에서 같은 제목 목록(tuple)이면 앞 결과를 그대로 쓴다(Haiku 호출 0).
# 공통 포장과 받는 단위별 계산이 같이 쓴다 — 단위의 입력이 공통과 같으면 같은 판정·같은 비용 0.
_GROUP_MEMO: dict = {}
# 공통 포장(suppress_repeat_alerts)의 마지막 결과 — 받는 단위 '긴급' 채널의 복사 지름길이 쓴다(#252).
# {'urls': 입력 url 목록(순서), 'reps', 'sup_rows', 'remind_rows', 'fail_open'} 또는 None(이번 실행에 안 불림).
_COMMON_ALERT = None


def _group_same_event_memo(titles, timeout=None, max_retries=None, counter=None):
    """news_dedup.group_same_event(제목들, 키)의 실행 내 메모. 실패(None)도 메모한다 — 같은 입력에 같은 결과.
    공통 포장은 인자 없이 부른다(종전과 같은 호출). 받는 단위별 알림은 timeout·max_retries(짧은 제한)와 counter([n] —
    메모에 없어 실제로 나간 호출 수, 비용 관측)를 넘긴다."""
    key = tuple(titles)
    if key not in _GROUP_MEMO:
        import news_dedup
        if timeout is None and max_retries is None:
            _GROUP_MEMO[key] = news_dedup.group_same_event(list(titles), ANTHROPIC_API_KEY)
        else:
            _GROUP_MEMO[key] = news_dedup.group_same_event(list(titles), ANTHROPIC_API_KEY,
                                                           timeout=timeout, max_retries=max_retries)
        if counter is not None and len(titles) >= 2:
            counter[0] += 1
    got = _GROUP_MEMO[key]
    return [list(g) for g in got] if got else got


# 재보도 대조 메모(#263) — 열쇠 = (새 기사 제목들, 이미 알린 기사 제목들). 공통 포장과 입력이 같은 받는 단위는 호출 0.
_MATCH_MEMO: dict = {}


def _match_prior_memo(new_items, prior_items, timeout=None, max_retries=None, counter=None):
    """news_dedup.match_prior_reports(새 기사들, 이미 알린 기사들, 키)의 실행 내 메모(#263). 실패(None)도 메모한다.
    기사 = {'title', 'event', 'snip'}. 공통 포장은 인자 없이, 받는 단위별 알림은 timeout·max_retries(짧은 제한)와
    counter([n] — 실제로 나간 호출 수)를 넘긴다(_group_same_event_memo와 같은 규약)."""
    key = (tuple(n.get('title') or '' for n in new_items), tuple(p.get('title') or '' for p in prior_items))
    if key not in _MATCH_MEMO:
        import news_dedup
        if timeout is None and max_retries is None:
            _MATCH_MEMO[key] = news_dedup.match_prior_reports(list(new_items), list(prior_items), ANTHROPIC_API_KEY)
        else:
            _MATCH_MEMO[key] = news_dedup.match_prior_reports(list(new_items), list(prior_items), ANTHROPIC_API_KEY,
                                                              timeout=timeout, max_retries=max_retries)
        if counter is not None and new_items and prior_items:
            counter[0] += 1
    got = _MATCH_MEMO[key]
    return list(got) if got else got


def _fetch_pages(make_query, page: int = ALERT_PAGE) -> list:
    """make_query() = 정렬까지 건 새 쿼리. range로 끝까지 읽는다(PostgREST 1,000행 상한, #53·#233)."""
    out, lo = [], 0
    while True:
        data = make_query().range(lo, lo + page - 1).execute().data or []
        out.extend(data)
        if len(data) < page:
            return out
        lo += page


def _prior_entries(rows, exclude_urls) -> tuple:
    """비교군 행(title·url·created_at[·event·screen_text], **최신순**) → (prior [{'title', 'kw', 'event', 'snip'}],
    prior_at {제목: 가장 최근 created_at}). event·snip(= screen_text)은 재보도 대조(#263)가 읽는 요지·요약 — 없으면 ''.
    exclude_urls(이번 후보 — 자기 자신과 비교 방지)는 뺀다. 공통 포장과 받는 단위별 계산이 같이 쓴다."""
    from news_dedup import extract_keywords
    prior, prior_at = [], {}
    for r in rows or []:
        if r.get('url') not in exclude_urls:
            prior.append({'title': r.get('title') or '', 'kw': extract_keywords(r.get('title') or ''),
                          'event': r.get('event') or '', 'snip': r.get('screen_text') or ''})
            prior_at.setdefault(r.get('title') or '', r.get('created_at'))   # 정렬이 최신순 = 가장 최근 것
    return prior, prior_at


def _chain_from_suppress_log(rows) -> dict:
    """alert_suppress_log 행(오래된 것부터) → 억제 사슬 {억제된 제목: 그때 걸린 기존 제목}. 리마인드는 '나간 기사'라 사슬을 끊는다."""
    sup_chain = {}
    for r in rows or []:
        if str(r.get('shared_keywords') or '').startswith('[리마인드]'):
            continue                 # 리마인드는 '나간 기사' — 사슬을 끊는다
        if r.get('article_title'):
            sup_chain[r['article_title']] = r.get('matched_title') or ''
    return sup_chain


def _sem_titles_from_log(rows) -> set:
    """억제 기록 행 → 의미 판정('[의미판정] …')으로 억제된 기사 제목 집합(#263). alert_suppress_log·subscriber_alert_log 공용
    (둘 다 article_title·shared_keywords 칸). 이 기사와 그 뒤에 매달린 기사는 ① 키워드 비교군에서 빠진다(_suppress_core)."""
    out = set()
    for r in rows or []:
        mark = str(r.get('shared_keywords') or '')
        if mark.startswith('[대체]'):                 # 받는 단위가 공통 결과를 대신 받은 행 — 앞 표식을 떼고 본다
            mark = mark[len('[대체]'):].lstrip()
        # 「[새소식아님]」·「[만남]」(2026-12-10 R2·M)도 같다 — AI·특례가 묻은 기사가 뒤 기사의 낱말 억제 근거로 번지지 않게.
        # 스위치가 꺼져 있으면 그런 행이 없다(지금과 같은 집합).
        if r.get('article_title') and mark.startswith(('[의미판정]', REPEAT_MARK_NEW, REPEAT_MARK_MEET)):
            out.add(r['article_title'])
    return out


def _event_share_fn(rows, is_keep):
    """리마인드 문턱(#256)용 — (후보 제목, 걸린 기보도 제목) → (이 채널 등급인 기사 수, 그 사건 기사 수).
    사건 = rows(3일 창 전체, 등급 무관) 중 두 제목 가운데 하나와 키워드 3개 이상을 공유하는 기사(억제·묶기와 같은 문턱,
    국면 신호 제외 없음). 후보 자신은 알림 전에 저장되므로 창에 들어 있다. rows가 비면 (0, 0) → 문턱은 통과(fail-open)."""
    from news_dedup import extract_keywords
    pre = [(extract_keywords(r.get('title') or ''), bool(is_keep(r))) for r in rows or []]

    def share(title_a, title_b):
        ka, kb = extract_keywords(title_a or ''), extract_keywords(title_b or '')
        n = tot = 0
        for kw, keep in pre:
            if len(kw & ka) >= 3 or len(kw & kb) >= 3:
                tot += 1
                n += int(keep)
        return n, tot
    return share


def _suppress_core(items: list, prior: list, prior_at: dict, sup_chain: dict, group_fn, log=None,
                   remind_share=None, match_fn=None, sem_titles=None, repeat=None) -> tuple:
    """재알림 억제·묶기의 핵심(#44·#92·#170·#181·#263) — **DB·전역을 만지지 않는다**. → (reps, sup_rows, remind_rows, merged).
      items     = 이번 후보(순서가 대표를 정한다). **제자리에서** 고친다(_remind·_related) — 받는 단위마다 따로 계산할 때는
                  부르는 쪽이 dict를 복사해 넘긴다(단위끼리 섞이면 안 된다).
      prior     = 비교군 [{'title', 'kw'[, 'event', 'snip']}](최신순), prior_at = {제목: created_at}(_prior_entries)
      sup_chain = 억제 사슬 {억제된 제목: 그때 걸린 기존 제목}(한 칸씩) — 여기 없는 비교군 기사 = 알림으로 나간 대표
      group_fn  = 같은 사건 묶기(titles → 0부터 인덱스 묶음 | None) — 같은 실행분의 2차 묶기만. None이면 건너뛴다
      match_fn  = 재보도 대조(새 기사들, 이미 알린 기사들) → 새 기사마다 기보도 인덱스 | None, 실패면 None(#263, ①-2).
                  None이면 ①-2를 건너뛴다(키 없음·억제 사슬을 못 읽은 실행·받는 단위의 AI 예산 초과) — 그때 ①이 넘긴 기사
                  (키워드 일치 + 대표 KW_TRUST_H 초과, T18)는 대조 없이 알림으로 나간다(🔁·보류 없음)
      sem_titles= 의미 판정으로 억제된 기사 제목 집합(_sem_titles_from_log) — 그 기사와 그 뒤에 매달린 기사는 ①의
                  비교군에서 뺀다(AI 판정 한 번의 오류가 키워드 억제의 근거로 번지지 않게)
      log       = 줄 출력(공통 포장은 print — 종전 로그 그대로, 받는 단위는 None = 조용히)
      repeat    = 새 소식 판정 R2·만남 M의 갈고리(2026-12-10 설계 §3-2·§3-3) — **None이면 지금과 글자 하나 다르지 않다**(스위치 off·
                  그림자는 None 또는 「아무것도 안 정하는」 갈고리). {'meet': fn(items) → {id(기사): ('rep', None) | ('bound', 대표 제목)},
                  'judge': fn(passed, handed) → [None | {'matched_title', 'mark'}]}. meet 대표는 ①·①-2·judge를 건너뛰고 알림,
                  meet 묶음과 judge가 재보도라 한 기사는 그 머리표의 억제 행. judge는 ①·①-2를 지난 기사에 기사별로, 실행 내
                  묶음(②) 앞에서 묻는다(🔁 리마인드 기사는 갈고리가 건너뛴다). 갈고리가 죽으면 그 단계 없이 진행(fail-open)
      merged    = 실행분 안에서 대표에 병합된 건수(종전 len(passed) - len(reps))
    ①·②·③의 뜻은 suppress_repeat_alerts 설명 참조. 행 모양(article_title·article_url·matched_title·shared_keywords)은
    alert_suppress_log와 같다 — 받는 단위는 이것을 subscriber_alert_log 행으로 옮긴다."""
    from news_dedup import extract_keywords, is_followup, cluster_star, MATCH_MAX_PRIOR
    say = log or (lambda *_a, **_k: None)
    sem_titles = sem_titles or ()
    _via_sem = {}

    def _rides_semantic(title: str) -> bool:
        """이 기사가 억제된 길(자기 자신 → 걸린 기사 → …)에 의미 판정 고리가 하나라도 있나(#263)."""
        if title not in _via_sem:
            cur, seen, hit = title, set(), False
            while cur and cur in sup_chain and cur not in seen:
                if cur in sem_titles:
                    hit = True
                    break
                seen.add(cur)
                cur = sup_chain[cur]
            _via_sem[title] = hit
        return _via_sem[title]

    # ①의 비교군 — 의미 판정으로 억제된 기사와 거기 매달려 억제된 기사는 뺀다(#263). 실측(09-14~09-30): 키워드 억제 322건 중
    # 52건이 의미 판정 고리를 거쳤고 32건은 오묶음 고리였다 — 첫 기사가 잘못 묶이면 뒤 재보도가 전부 그 기사에 걸려 사건이
    # 통째로 사라졌다(09-21 LGU+ 서버 폐기 긴급 15건·알림 0통). 빼 두면 다음 기사가 ①-2의 심사를 다시 받는다.
    kw_pool = [pv for pv in prior if not _rides_semantic(pv['title'])] if sem_titles else prior
    if repeat and repeat.get('kw_skip'):     # 규칙 M 격리(설계 §3-3.6) — 만남 대표는 ① 낱말 비교군에서만 뺀다(①-2·R2 후보로는 남는다)
        _skip = set(repeat['kw_skip'])
        kw_pool = [pv for pv in kw_pool if pv['title'] not in _skip]

    def _rep_of(matched_title: str) -> str:
        """사건 대표(마지막으로 실제 알림이 나간 기사)의 제목 — 억제 사슬을 끝까지 따라간다(고리면 멈춘 자리)."""
        cur, seen = matched_title, set()
        while cur and cur in sup_chain and cur not in seen:
            seen.add(cur)
            cur = sup_chain[cur]
        return cur

    def _rep_age_h(matched_title: str):
        """사건 대표(마지막으로 실제 알림이 나간 기사)의 경과 시간(h). 모르면 None(=3일 창 밖)."""
        at = prior_at.get(_rep_of(matched_title))
        if not at:
            return None                  # 3일 창 밖의 대표 = 72시간 초과 → ①이면 넘김(T18), ①-2면 리마인드 대상
        try:
            t = datetime.fromisoformat(str(at).replace('Z', '+00:00'))
            return (datetime.now(KST) - t).total_seconds() / 3600
        except Exception:
            return None

    def _remind_label(age_h):
        return '이어지는 사건' if age_h is None else f'{int(age_h // 24) + 1}일째'

    held = [0]                       # 리마인드 보류 건수(#256)

    def _remind_ok(it, matched_title):
        """리마인드 문턱(#256): remind_share(후보 제목, 기보도 제목) → (채널 등급 기사 수, 사건 기사 수)가 REMIND_MIN_SHARE 미만이면
        보류. remind_share가 없거나(조회 실패·시험) 사건 기사가 0이거나 계산이 죽으면 종전대로 통과(fail-open).
        → (통과 여부, 'n/N')."""
        if remind_share is None:
            return True, ''
        try:
            n, tot = remind_share(it.get('title') or '', matched_title)
        except Exception:
            return True, ''
        if not tot or n / tot >= REMIND_MIN_SHARE:
            return True, f'{n}/{tot}'
        held[0] += 1
        return False, f'{n}/{tot}'

    # ── ①: 키워드 일치(공유 3개 이상, 국면 신호 없음)는 **사건 대표가 KW_TRUST_H(18시간) 안일 때만** 바로 억제한다(T18, 2026-09-30) ──
    #  재연(09-13~09-30 후보 637건, 판정 local_docs/키워드억제_오걸림_판정_260930.md): 대표가 나간 뒤 0~18시간의 키워드 억제는
    #  327건 중 7건만 틀렸는데 18~24시간은 16건 중 8건, 24시간 넘어 ①이 정하던 🔁는 37건 중 13건이 틀렸다 — 같은 발표의 재보도는
    #  몇 시간 안에 몰려 나오고, 다음 날 낱말이 겹치는 기사는 재보도와 새 전개(의원의 새 자료·회사의 새 조치·기획 다음 회)가 반반이다.
    #  이어지는 사건은 기사마다 같은 수식어를 달고 나오므로 낱말 수·흔한 낱말 목록으로는 못 가른다(티빙 보안인력 4명 — 전날 기사와 5개 공유).
    #  그래서 대표가 18시간을 넘었거나 모르면(3일 창 밖) 키워드 일치는 '후보'일 뿐 — 억제도 🔁도 정하지 않고 ①-2(재보도 대조)에 넘긴다.
    #  ①이 스스로 리마인드·보류를 정하던 갈래는 없다 — 🔁와 보류 문턱(#256)은 ①-2가 '같음'이라고 한 기사에만 붙는다.
    passed, sup_rows, remind_rows, passed_kw = [], [], [], []
    handed = {}                      # id(기사) → 걸린 사건의 대표 제목 — 키워드 일치지만 ①-2에 넘긴 기사(T18)
    meet, meet_reps = {}, []         # 규칙 M(설계 §3-3) — 갈고리가 없으면 비어 있다(지금과 같은 흐름)
    if repeat and repeat.get('meet'):
        try:
            meet = repeat['meet'](items) or {}
        except Exception as e:
            meet = {}
            say(f'[긴급 억제] 만남 묶기 실패 → 이번 실행은 묶지 않음: {str(e)[:80]}')
    for it in items:
        mv = meet.get(id(it))
        if mv:                       # M이 정한 기사는 ①·①-2·새 소식 판정을 따르지 않는다(목록에는 그대로 있다)
            if mv[0] == 'bound':     # (묶음, 대표 제목[, 머리표]) — 머리표는 받는 단위가 공통 R2 결과를 옮길 때만 준다
                sup_rows.append({
                    'article_title': it.get('title') or '',
                    'article_url': it.get('url') or '',
                    'matched_title': mv[1] or '',
                    'shared_keywords': (mv[2] if len(mv) > 2 and mv[2] else REPEAT_MARK_MEET),
                })
            else:
                meet_reps.append(it)
            continue
        kw = extract_keywords(it.get('title') or '')
        matched = None
        for pv in kw_pool:
            if is_followup(kw, pv['kw'], it.get('title') or '', pv['title']):
                matched = pv
                break
        if matched:
            age_h = _rep_age_h(matched['title'])
            if age_h is not None and age_h < KW_TRUST_H:
                sup_rows.append({
                    'article_title': it.get('title') or '',
                    'article_url': it.get('url') or '',
                    'matched_title': matched['title'],
                    'shared_keywords': ','.join(sorted(kw & matched['kw'])),
                })
                continue
            handed[id(it)] = _rep_of(matched['title'])      # 넘김 — ①-2 후보 맨 앞에 이 대표를 넣는다
        passed.append(it)
        passed_kw.append(kw)
    if handed:
        say(f'[긴급 억제] 키워드 일치 {len(handed)}건을 재보도 대조에 넘김(대표 {KW_TRUST_H}시간 초과)')

    # ── ①-2: 키워드로 못 잡은 '실행이 갈린' 재보도를 AI 대조로 한 번 더 거른다 (2026-09-14 #170 → 2026-09-30 #263) ──
    #  왜 필요한가(#170 실측): 네팔 구호인력 로밍 면제 사건은 같은 내용 기사 2건이 10:03·10:49 실행으로 갈려 ①의 키워드
    #  문턱(3개)만 거쳤다. 공유는 2개(네팔·구호인력)뿐 — '로밍' vs '로밍요금', '무료' vs '전액면제'처럼 같은 말이 다른
    #  토큰이 되어 통과했고 한 시간 간격으로 두 통이 나갔다.
    #  #263에서 고친 것(09-14~09-30 실측 — ①-2가 기보도와 묶은 98건 중 56건의 짝이 틀렸고 36건은 새 소식을 지웠다):
    #   · 판정기 — 같은 실행분 묶기용 분류기(group_same_event)를 빌려 쓰지 않는다. 억제 전용 news_dedup.match_prior_reports
    #     (새 기사마다 가장 가까운 기보도 하나와 '계기'가 같은지, 확실할 때만 같음).
    #   · 견줄 대상 — **알림으로 나간 기사(대표)만**. 억제·실행내 묶음·보류된 기사(= sup_chain에 있는 제목)는 뺀다. 억제된
    #     기사에 다시 묶이면 사슬이 주제를 따라 흘렀다(오묶음 36건 중 15건이 '의미 판정으로 억제된 기사'에 걸렸다).
    #   · 고르는 법 — 새 기사와 낱말(제목 + 요지)을 많이 공유한 순, 같으면 최신순으로 MATCH_MAX_PRIOR건. 공유 0도 채운다
    #     ('낱말 1개 공유한 최근 10건'은 같은 낱말의 다른 기사로 차서 정작 같은 소식이 후보 밖에 있던 중복 알림이 7건).
    #   · ①이 넘긴 기사(T18 — 키워드 일치, 대표 18시간 초과)가 걸린 사건의 대표는 후보 **맨 앞에 반드시** 넣는다(최신순). 넣지
    #     않으면 대표가 상위 10건 밖으로 밀려 재보도가 새 알림으로 샌다. 결과는 다른 기사와 같다 — 같음 + 대표 24시간 안 →
    #     '[의미판정]' 억제, 같음 + 24시간 넘음 → 🔁(보류 문턱 #256), 같음 없음 → 표시 없는 알림.
    #   · ①-2를 못 쓰는 실행(키 없음·사슬 못 읽음·받는 단위의 AI 예산 초과·호출 실패·알림 나간 후보 0)이면 넘긴 기사는 **대조 없이
    #     알림**이다(운영자 결정 2026-09-30 — 판정이 죽으면 알림, 옛 키워드 🔁·억제 갈래는 남기지 않는다). 홍수는 스스로 멈춘다 —
    #     한 통 나가면 그 기사가 새 대표가 되어 같은 사건의 뒤 기사는 다시 18시간 안 키워드 억제에 걸린다.
    #  실행당 Haiku 1회(새 기사가 MATCH_MAX_NEW를 넘으면 나눠서), 실패하면 원본 유지(fail-open).
    judged = False                                  # ①-2가 이번 실행에 답을 돌려줬나(넘긴 기사의 '대조 없이 알림' 로그용)
    if passed and prior and match_fn:
        reps, seen_t = [], set()                   # 알림으로 나간 기보도(제목 중복 제거) — (최신순 순번, 기사)
        for order, pv in enumerate(prior):
            if pv['title'] and pv['title'] not in seen_t and pv['title'] not in sup_chain:
                seen_t.add(pv['title'])
                reps.append((order, pv))
        if reps:
            new_kw = [kw | extract_keywords(it.get('event') or '') for it, kw in zip(passed, passed_kw)]

            def _near(pv):
                pk = pv['kw'] | extract_keywords(pv.get('event') or '')
                return max(len(k & pk) for k in new_kw)
            must = set(handed.values())                     # 넘긴 기사가 걸린 사건의 대표 — 맨 앞(최신순)
            front = [x for x in reps if x[1]['title'] in must]
            rest = sorted((x for x in reps if x[1]['title'] not in must), key=lambda x: (-_near(x[1]), x[0]))
            cand = [pv for _o, pv in (front + rest)[:MATCH_MAX_PRIOR]]
            got = match_fn([{'title': it.get('title') or '', 'event': it.get('event') or '',
                             'snip': it.get('screen_text') or it.get('content') or ''} for it in passed],
                           [{'title': pv['title'], 'event': pv.get('event') or '', 'snip': pv.get('snip') or ''}
                            for pv in cand])
            judged = got is not None
            drop = {i: cand[j] for i, j in enumerate(got or [])          # passed 인덱스 → 같은 소식으로 본 기보도
                    if isinstance(j, int) and 0 <= j < len(cand) and i < len(passed)}
            if drop:
                kept, kept_kw = [], []
                for i, it in enumerate(passed):
                    pv = drop.get(i)
                    if pv is None:
                        kept.append(it)
                        kept_kw.append(passed_kw[i])
                        continue
                    age_h = _rep_age_h(pv['title'])
                    stale = age_h is None or age_h >= REMIND_AFTER_H
                    sem_row = {
                        'article_title': it.get('title') or '',
                        'article_url': it.get('url') or '',
                        'matched_title': pv['title'],
                        'shared_keywords': '[의미판정] ' + ','.join(sorted(passed_kw[i] & pv['kw'])),
                    }
                    if stale:
                        ok, ratio = _remind_ok(it, pv['title'])
                        if not ok:                              # 보류(#256)
                            sup_rows.append({
                                'article_title': it.get('title') or '',
                                'article_url': it.get('url') or '',
                                'matched_title': pv['title'],
                                'shared_keywords': f'{REMIND_HOLD_MARK} {ratio}',
                            })
                            continue
                        it['_remind'] = _remind_label(age_h)   # 여기서도 하루 1회는 통과
                        remind_rows.append({
                            'article_title': it.get('title') or '',
                            'article_url': it.get('url') or '',
                            'matched_title': pv['title'],
                            'shared_keywords': f"[리마인드] {it['_remind']}",
                        })
                        kept.append(it)
                        kept_kw.append(passed_kw[i])
                        continue
                    sup_rows.append(sem_row)
                say(f'[긴급 억제] 의미 판정으로 실행 간 재보도 {len(drop)}건 판정(리마인드 포함)')
                passed, passed_kw = kept, kept_kw
    if handed and not judged:
        say(f'[긴급 억제] 재보도 대조를 못 써 {len(handed)}건은 대조 없이 알림')

    if held[0]:
        say(f'[긴급 억제] 리마인드 보류 {held[0]}건 — 그 사건의 3일 창 기사 중 이 채널 등급 비율이 {REMIND_MIN_SHARE:.0%} 미만(#256)')

    # ── 새 소식 판정 R2(2026-12-10 설계 §3-2) — ①·①-2를 지난 기사에 기사별로, 실행 내 묶음(②) 앞에서. 갈고리가 없으면 건너뛴다 ──
    #  묶음 뒤에 물으면 대표만 판정돼 잘못 묶인 기사가 함께 묻힌다. 매처(①-2)는 「같은 계기인가」를 확실할 때만 묶고, 이 물음은
    #  「이미 알린 기사를 읽은 사람이 회사에 관해 새로 알게 되는 것이 있는가」다. 갈고리가 죽거나 None을 주면 그 기사는 알림(fail-open).
    if repeat and repeat.get('judge') and passed:
        try:
            verd = repeat['judge'](passed, {id(it): handed.get(id(it)) for it in passed if id(it) in handed})
        except Exception as e:
            verd = None
            say(f'[긴급 억제] 새 소식 판정 실패 → 이번 실행은 묻지 않고 알림: {str(e)[:80]}')
        if verd:
            kept, kept_kw, n_rep = [], [], 0
            for i, it in enumerate(passed):
                v = verd[i] if i < len(verd) else None
                if v and v.get('matched_title') and not it.get('_remind'):
                    sup_rows.append({
                        'article_title': it.get('title') or '',
                        'article_url': it.get('url') or '',
                        'matched_title': v['matched_title'],
                        'shared_keywords': v.get('mark') or REPEAT_MARK_NEW,
                    })
                    n_rep += 1
                    continue
                kept.append(it)
                kept_kw.append(passed_kw[i])
            if n_rep:
                say(f'[긴급 억제] 새 소식 판정으로 재보도 {n_rep}건 — 알림 없음')
            passed, passed_kw = kept, kept_kw
    if meet_reps:                    # 만남 대표는 판정을 건너뛰고 여기서 합류한다(실행 내 묶음에는 다른 기사처럼 들어간다)
        # **맨 앞에** 둔다(재검토 F4, 2026-12-11) — 묶음은 앞선 기사가 대표다(cluster_star·의미 묶기 모두). 뒤에 붙이면 낱말 3개를
        # 나누는 다른 기사에 만남 대표가 [실행내묶음]으로 묻혀 사슬에 들어가고, 다음 실행의 대표 조회에서 빠져 같은 만남이 또 나간다.
        passed = meet_reps + passed
        passed_kw = [extract_keywords(it.get('title') or '') for it in meet_reps] + passed_kw

    # 같은 실행분 내 유사 기사 묶기 — 사건 첫날 첫 실행에 재보도 수십 건이
    # 한꺼번에 들어오면 한 통에 수십 줄이 되는 것을 대표 1건으로 줄인다
    groups = []                      # [(대표, [묶인 것들])] — 아래 2차 묶기와 형태를 맞춘다
    for rep, members in cluster_star(passed):
        groups.append((rep, list(members)))

    # ── 2차: 키워드로 못 묶인 대표들을 Haiku가 의미로 다시 묶는다 (#92) ──
    # 매체마다 관점이 달라 제목에 공통 단어가 거의 없는 사건이 있다(공정위 불공정약관 4건:
    # 쌍별 공유 키워드 최대 1개). 어휘로는 못 넘으므로 여기서만 의미 판정을 쓴다.
    # 실패하면 1차 결과를 그대로 쓴다(fail-open) — 판정이 죽어서 알림이 죽으면 안 된다.
    if len(groups) >= 2 and group_fn:
        merged_idx = group_fn([g[0].get('title') or '' for g in groups])
        if merged_idx and len(merged_idx) < len(groups):
            regrouped = []
            for idxs in merged_idx:
                head = groups[idxs[0]]
                others = [m for i in idxs[1:] for m in ([groups[i][0]] + groups[i][1])]
                regrouped.append((head[0], head[1] + others))
            say(f'[긴급 억제] 의미 판정으로 {len(groups)}묶음 → {len(merged_idx)}묶음')
            groups = regrouped

    def _remind_row_of(it):
        """이 기사의 '[리마인드]' 기록 행(없으면 None) — 같은 dict 객체."""
        t, u = it.get('title') or '', it.get('url') or ''
        return next((r for r in remind_rows if r['article_title'] == t and r['article_url'] == u), None)

    reps = []
    for rep, members in groups:
        rep['_related'] = len(members)
        # 묶음 안의 리마인드 표시는 대표가 이어받는다. '[리마인드]' 기록도 **실제로 나가는 기사(대표)**에 남긴다(#263-보론,
        # 2026-09-30): 종전에는 묶인 기사 쪽에 남아 같은 기사에 '[리마인드]'(나감)와 '[실행내묶음]'(안 나감)이 함께 찍혔고,
        # 사내 다리가 대표에 🔁를 달지 못했다(09-21~09-30 4건). 대표에 옮길 행은 하나, 묶인 기사의 나머지 리마인드 행은 뺀다.
        for m in members:
            if not m.get('_remind'):
                continue
            row = _remind_row_of(m)
            if not rep.get('_remind'):
                rep['_remind'] = m['_remind']
                if row is not None:
                    row['article_title'], row['article_url'] = rep.get('title') or '', rep.get('url') or ''
            elif row is not None:
                remind_rows[:] = [r for r in remind_rows if r is not row]
        reps.append(rep)
        # 대표에 병합된 기사도 '알림으로 나가지 않은 기사'다 — 2026-09-21부터 로그에 남긴다.
        # 사내판 다리(export_news.py)가 alert_suppress_log만 보고 대표 1건을 가려내기 때문이며,
        # 여기 없으면 같은 사건의 첫 실행분이 TOKTOK으로 여러 통 나간다(#180). 알림 내용은 그대로다.
        for m in members:
            sup_rows.append({
                'article_title': m.get('title') or '',
                'article_url': m.get('url') or '',
                'matched_title': rep.get('title') or '',
                'shared_keywords': '[실행내묶음]',
            })
    return reps, sup_rows, remind_rows, len(passed) - len(reps)


# ── 사건 연결 칸 A2(v2 재설계 §3-2, 2026-11-09, AI 0) ──
# 공통 알림 억제(suppress_repeat_alerts → _suppress_core)가 「사건 대표 X의 재보도」라 한 기사(①·①-2·실행내묶음·리마인드·리마인드보류
# 모두)에 그 대표의 id를 news_feed.urgency_event_of로 적는다 — 대시보드·브리핑의 「관련 보도 N건」 접기 재료. 대표 = 억제 사슬을 끝까지
# 따라간 기사(_suppress_core의 _rep_of와 같은 규칙, 대표의 대표를 따로 적지 않는다). 등급·알림·억제 기록은 바뀌지 않는다.
# 받는 단위별 결과는 단위마다 달라 쓰지 않는다(공통 경로만). 긴급(과 그 억제 경로)만 지나므로 보통·참고 기사엔 칸이 없다.
# 쓰기는 알림·큐·즉시 배달이 끝난 뒤(save_event_links) — 알림을 늦추지 않는다. 어떤 실패도 삼킨다(fail-open).
_EVENT_LINKS: list = []                 # [{'url', 'rep_title', 'rep_url'}] — suppress_repeat_alerts가 채운다
EVENT_LINK_CHUNK = 20
EVENT_LINKS_ON = True                   # 비상 끄개 — False면 save_event_links가 아무것도 쓰지 않는다(모으기는 그대로, AI·DB 0)


def _chain_rep(title: str, sup_chain: dict) -> str:
    """억제 사슬을 끝까지 따라간 사건 대표 제목 — _suppress_core._rep_of와 같은 규칙(고리면 멈춘 자리)."""
    cur, seen = title, set()
    while cur and cur in sup_chain and cur not in seen:
        seen.add(cur)
        cur = sup_chain[cur]
    return cur


def event_links_from(reps: list, sup_rows: list, remind_rows: list, sup_chain: dict, prior_url: dict = None) -> list:
    """_suppress_core 결과 → 기사(url)마다 사건 대표(제목·아는 경우 url). 실행 안 대표(알림으로 나간 이번 기사)는 reps에서, 3일 창의 지난
    대표는 prior_url(제목 → url, 최신 것)에서 url을 찾는다 — 못 찾으면 rep_url None(save_event_links가 제목으로 찾는다). 자기 자신은 뺀다."""
    run_url = {(r.get('title') or ''): r.get('url') for r in reps or [] if r.get('title') and r.get('url')}
    prior_url = prior_url or {}
    out, seen = [], set()
    for row in list(sup_rows or []) + list(remind_rows or []):
        url, m = row.get('article_url') or '', row.get('matched_title') or ''
        if not url or not m or url in seen:
            continue
        rt = _chain_rep(m, sup_chain or {})
        if not rt:
            continue
        ru = run_url.get(rt) or prior_url.get(rt)
        if ru == url:
            continue
        seen.add(url)
        out.append({'url': url, 'rep_title': rt, 'rep_url': ru})
    return out


def save_event_links() -> int:
    """_EVENT_LINKS → news_feed.urgency_event_of(아직 빈 칸만 — 전파가 적은 원인 id를 덮지 않는다). 반환 = 적은 기사 수.
    id는 이번 실행에 저장된 기사(_INSERTED_IDS) → url 조회 → (url 모르는 지난 대표) 제목 조회(최신 것, ALERT_CHAIN_DAYS+1일 안) 순."""
    links = list(_EVENT_LINKS)
    if not links or not EVENT_LINKS_ON:
        return 0
    try:
        url_id = dict(_INSERTED_IDS)
        need = sorted({l['url'] for l in links} | {l['rep_url'] for l in links if l.get('rep_url')})
        missing = [u for u in need if u not in url_id]
        for i in range(0, len(missing), EVENT_LINK_CHUNK):
            for r in sb.table('news_feed').select('id,url').in_('url', missing[i:i + EVENT_LINK_CHUNK]).execute().data or []:
                url_id.setdefault(r.get('url'), r.get('id'))
        titles = sorted({l['rep_title'] for l in links if not l.get('rep_url') and '"' not in l['rep_title']
                         and '\\' not in l['rep_title']})
        title_id = {}
        since = (datetime.now(timezone.utc) - timedelta(days=ALERT_CHAIN_DAYS + 1)).isoformat()
        for i in range(0, len(titles), EVENT_LINK_CHUNK):
            for r in sb.table('news_feed').select('id,title,created_at').in_('title', titles[i:i + EVENT_LINK_CHUNK]) \
                    .is_('origin', 'null').gte('created_at', since).order('created_at', desc=True).execute().data or []:
                title_id.setdefault(r.get('title'), r.get('id'))
        groups, skipped = {}, 0
        for l in links:
            aid = url_id.get(l['url'])
            rid = url_id.get(l['rep_url']) if l.get('rep_url') else title_id.get(l['rep_title'])
            if not aid or not rid or aid == rid:
                skipped += 1
                continue
            groups.setdefault(rid, []).append(l['url'])
        n = 0
        for rid, urls in groups.items():
            for i in range(0, len(urls), EVENT_LINK_CHUNK):
                got = sb.table('news_feed').update({'urgency_event_of': rid}).in_('url', urls[i:i + EVENT_LINK_CHUNK]) \
                    .is_('urgency_event_of', 'null').execute().data or []
                n += len(got)
        print(f'[사건 연결] 억제·리마인드 {len(links)}건 → 대표 {len(groups)}개에 {n}건 적음' + (f' · 못 이음 {skipped}' if skipped else ''))
        return n
    except Exception as e:
        print(f'[사건 연결] 실패(무시 — 등급·알림 불변): {str(e)[:100]}')
        return 0


# ═══════════════════════════════════════════════════════
#  재보도 내림 R1 · 새 소식 판정 R2 · 대표–장차관 만남 M (2026-12-10 운영자 결정 「긴급 = 회사 임팩트 + 새 소식」 —
#  설계 local_docs/긴급도_임팩트기준_261210/초안_임팩트기준_261210.md §3, Fable 재검토)
#  **전부 꺼진 채로 들어간다**: app_config.urgency_repeat {"lower": off|on, "judge": off|shadow|on} — 행 없음·읽기 실패 = off.
#  스위치는 main이 실행마다 한 번 읽는다(load_urgency_repeat_mode). 읽지 않은 프로세스(시험·도구)는 off = 아래 함수가 전부
#  아무것도 하지 않고 조회도 0번이다.
#   R1(lower) — 공통 억제 기록이 있는 기사(= 이미 알린 사건의 재보도)는 news_feed.urgency·importance를 '보통'으로 **저장**하고
#               urgency_lowered_by = 'repeat'. AI 0. 쓰기는 알림·큐·즉시 배달 뒤(save_repeat_lowering). 알림 쪽이 그 기사를 다시
#               읽을 때는 저장값이 아니라 **내리기 전 등급**(urgency_rules.pre_lower_level — _prelower)을 쓴다 → 켜도 알림 목록이 같다.
#   R2(judge) — ①·①-2를 지난 긴급 기사에 기사별로 「새 소식인가」(urgency_repeat.judge_new, 판정 글·도구는 그 파일이 잠근다).
#               repeat → 알림 없음 + 머리표 「[새소식아님]」. 그림자는 기록 칸·운영자 봇 「(그림자)」 줄뿐(알림·등급·억제 기록 불변).
#   M         — v2가 basis 「대표–장차관 만남」으로 긴급 판정한 기사: 같은 만남의 대표가 있으면 묻지 않고 묶는다(「[만남]」),
#               없으면 ①·①-2·R2를 따르지 않고 대표로 나간다. judge 스위치를 따른다(off = 없음 · shadow = 기록만 · on = 적용).
#  #263 매처(news_dedup.match_prior_reports)는 글자 하나 바꾸지 않는다. 기계가 importance_feedback에 쓰는 길은 없다.
#  기록 칸 넷(news_feed.urgency_repeat_verdict·_of·_what·_at)은 **마이그레이션 뒤에만** 있다 — 없으면 그 쓰기는 한 번 알리고 건너뛴다.
# ═══════════════════════════════════════════════════════
REPEAT_MARK_NEW = '[새소식아님]'          # = urgency_repeat.MARK_REPEAT(시험이 대조)
REPEAT_MARK_MEET = '[만남]'               # = urgency_repeat.MARK_MEET
REPEAT_LOWER_DAYS = 3                     # R1 다시 시도 창 — 억제 기록은 있는데 아직 긴급인 최근 기사
REPEAT_QUEUE_H = 72                       # R2 후보 = 공통 긴급 큐에 이 시간 안에 실린 기사
REPEAT_EVENT_DAYS = 7                     # 사건 창 — 최근 72시간 안에 재보도가 묶인 대표는 대표부터 이 날수까지 후보
REPEAT_ID_CHUNK = 50
REPEAT_RESTORE_MARK = '[복원] 재보도 내림 되돌림'   # subscriber_alert_log — 재보도로 내린 기사를 관리자가 다시 올린 단위 행
REPEAT_NOTEXT_MARK = 'urgency_repeat_notext_alerted'   # app_config — 「판정 글을 못 읽음」 운영자 줄을 보낸 날(F6, 날짜만)
_REPEAT_OFF = {'lower': 'off', 'judge': 'off'}
_REPEAT_MODE = [None]                     # 이번 프로세스의 스위치(main이 읽는다) — None = 안 읽음 = off
_REPEAT_RESULTS: list = []                # 이번 실행의 R2·M 판정 [{'url','title','verdict','of_title','of_url','what','applied'}]
_REPEAT_FAILS = [0]                       # 이번 실행의 R2 호출 실패 수(urgency_repeat.JUDGE_MAX_FAIL이면 더 묻지 않는다)
_REPEAT_COLS_OK = [True]                  # 기록 칸이 없으면(마이그레이션 전) False로 — 그 실행은 더 쓰지 않는다


def load_urgency_repeat_mode() -> dict:
    """app_config.urgency_repeat를 이번 실행의 스위치로 읽는다(main 첫머리에서 한 번). 행 없음·실패 = off."""
    import urgency_repeat
    _REPEAT_MODE[0] = urgency_repeat.load_switch(sb)
    _REPEAT_RESULTS.clear()
    _REPEAT_FAILS[0] = 0
    _REPEAT_COLS_OK[0] = True
    m = _REPEAT_MODE[0]
    if m != _REPEAT_OFF:
        print(f'[재보도] 스위치 — 보통 저장(R1) {m["lower"]} · 새 소식 판정(R2·M) {m["judge"]}')
    return dict(m)


def _repeat_mode() -> dict:
    return dict(_REPEAT_MODE[0] or _REPEAT_OFF)


def _repeat_human_ids(ids, level: str = None):
    """공통 importance_feedback 행(사람 수정)이 있는 news_id 집합 — level을 주면 사람 값이 그 등급인 것만. 조회 실패 = None."""
    out = set()
    try:
        ids = sorted({i for i in ids if i})
        for i in range(0, len(ids), REPEAT_ID_CHUNK):
            q = sb.table('importance_feedback').select('news_id,user_importance').is_('team_id', 'null') \
                .in_('news_id', ids[i:i + REPEAT_ID_CHUNK])
            for r in q.execute().data or []:
                if level is None or r.get('user_importance') == level:
                    out.add(r.get('news_id'))
        return out
    except Exception as e:
        print(f'[재보도] 사람 수정 기록 조회 실패: {str(e)[:80]}')
        return None


def _prelower(rows: list) -> list:
    """news_feed 행들(id·urgency·urgency_lowered_by)의 urgency를 **내리기 전 등급**으로 바꿔 돌려준다(저장값은 '_stored_urgency').
    재보도로 내린 행(저장 보통 ∧ lowered_by 'repeat')이 없으면 아무것도 하지 않는다(DB 0). 사람이 그 뒤 공통 등급을 고친 행은 저장값
    그대로 — 그 조회가 실패하면 전부 「고쳤다」로 본다(저장값 = 비교군에서 빠짐 → 알림이 나가는 쪽, #44)."""
    rep = [r for r in rows or [] if r.get('urgency') == '보통'
           and r.get('urgency_lowered_by') == urgency_rules.LOWERED_REPEAT]
    if not rep:
        return rows
    human = _repeat_human_ids([r.get('id') for r in rep])
    for r in rep:
        edited = True if human is None else (r.get('id') in human)
        pre = urgency_rules.pre_lower_level(r.get('urgency'), r.get('urgency_lowered_by'), edited)
        if pre != r.get('urgency'):
            r['_stored_urgency'] = r.get('urgency')
            r['urgency'] = pre
    return rows


def save_repeat_lowering() -> int:
    """규칙 R1 — 공통 억제 기록이 있는(= 알림으로 나가지 않은 재보도) **지금 긴급** 기사를 '보통'으로 저장한다. 반환 = 내린 기사 수.
      · 대상: 최근 REPEAT_LOWER_DAYS일의 alert_suppress_log 행(①·[의미판정]·[실행내묶음]·[리마인드보류]·[새소식아님]·[만남] — 나간
        기사인 [리마인드]는 빼고)의 기사 중 지금 urgency '긴급'이고 공통 importance_feedback 행(사람 수정)이 없는 것.
        이번 실행분뿐 아니라 지난 실행에서 못 쓴 것도 다시 잡힌다(실패·「못 이음」 재시도).
      · 쓰기: urgency·importance = '보통', urgency_lowered_by = 'repeat' — UPDATE에 「지금 긴급」 조건을 넣어 그 사이 사람이 내린 것을
        덮지 않는다. 조회·UPDATE 둘 다 「기계가 내린 적 없는 행」(urgency_lowered_by is null)만 — 한 번 내렸다 다시 긴급이 된 기사는
        다시 내리지 않는다(F1). 판정기의 원래 등급·근거 칸(urgency_v2_grade·_basis·urgency_reason·urgency_check_*)은 건드리지 않는다.
        사건 연결 칸(urgency_event_of)이 빈 기사는 대표를 제목으로 찾아 채운다(빈 칸만).
      · 사람 수정 조회가 실패하면 이번 실행은 내리지 않는다(다음 실행이 다시). 어떤 실패도 삼킨다 — 알림·등급 판정과 무관."""
    if _repeat_mode()['lower'] != 'on':
        return 0
    try:
        since = (datetime.now(timezone.utc) - timedelta(days=REPEAT_LOWER_DAYS)).isoformat()
        log = _fetch_pages(lambda: sb.table('alert_suppress_log')
                           .select('article_url,article_title,matched_title,shared_keywords')
                           .gte('created_at', since).order('created_at').order('id'))
        chain = _chain_from_suppress_log(log)
        rep_of = {}                                   # 억제된 기사 url → 사건 대표 제목(사슬 끝)
        for r in log:
            url = r.get('article_url')
            if not url or str(r.get('shared_keywords') or '').startswith('[리마인드]'):
                continue
            rep_of[url] = _chain_rep(r.get('matched_title') or '', chain)
        if not rep_of:
            return 0
        urls, rows = sorted(rep_of), []
        for i in range(0, len(urls), EVENT_LINK_CHUNK):
            # 관리자가 다시 올린(복원) 기사는 다시 내리지 않는다 — 사람 수정 기록과 따로 한 겹 더(복원 시각이 있으면 제외).
            # **기계가 한 번도 내린 적 없는 행만**(urgency_lowered_by is null — 재검토 F1, 2026-12-11): 한 번 내렸다가 다시 긴급이 된
            # 행은 누가 올린 것이다. 화면은 등급만 고치고 그 칸은 그대로 두며(app.js setNewsImportance), 학습 기록이 실패했거나
            # 기록 없이 올린 경우(SQL·뉴스 수정 창)·기록 insert 직전에 이 함수가 도는 경우엔 「사람 수정 행」이 없어 다시 내려갔다.
            rows += sb.table('news_feed').select('id,url,title,urgency_event_of').in_('url', urls[i:i + EVENT_LINK_CHUNK]) \
                .eq('urgency', '긴급').is_('origin', 'null').is_('urgency_check_restored_at', 'null') \
                .is_('urgency_lowered_by', 'null').execute().data or []
        if not rows:
            return 0
        human = _repeat_human_ids([r.get('id') for r in rows])
        if human is None:
            print('[재보도 내림] 사람 수정 기록을 못 읽어 이번 실행은 내리지 않음(다음 실행에서 다시)')
            return 0
        todo = [r for r in rows if r.get('id') and r['id'] not in human]
        ids, n = [r['id'] for r in todo], 0
        for i in range(0, len(ids), REPEAT_ID_CHUNK):
            got = sb.table('news_feed').update({'urgency': '보통', 'importance': '보통',
                                                'urgency_lowered_by': urgency_rules.LOWERED_REPEAT}) \
                .in_('id', ids[i:i + REPEAT_ID_CHUNK]).eq('urgency', '긴급') \
                .is_('urgency_check_restored_at', 'null').is_('urgency_lowered_by', 'null').execute().data or []
            n += len(got)
        # 사건 연결 칸이 빈 기사 — 대표를 제목으로 찾아 채운다(save_event_links가 못 이은 것의 재시도)
        need = [r for r in todo if not r.get('urgency_event_of') and rep_of.get(r.get('url'))]
        titles = sorted({rep_of[r['url']] for r in need if '"' not in rep_of[r['url']] and '\\' not in rep_of[r['url']]})
        title_id = {}
        ev_since = (datetime.now(timezone.utc) - timedelta(days=ALERT_CHAIN_DAYS + 1)).isoformat()
        for i in range(0, len(titles), EVENT_LINK_CHUNK):
            for r in sb.table('news_feed').select('id,title,created_at').in_('title', titles[i:i + EVENT_LINK_CHUNK]) \
                    .is_('origin', 'null').gte('created_at', ev_since).order('created_at', desc=True).execute().data or []:
                title_id.setdefault(r.get('title'), r.get('id'))
        linked = 0
        for r in need:
            rid = title_id.get(rep_of[r['url']])
            if rid and rid != r['id']:
                linked += len(sb.table('news_feed').update({'urgency_event_of': rid}).eq('id', r['id'])
                              .is_('urgency_event_of', 'null').execute().data or [])
        if n or linked:
            print(f'[재보도 내림] 억제 기록이 있는 긴급 {len(rows)}건 중 {n}건을 보통으로 저장'
                  + (f' · 사람 수정 {len(rows) - len(todo)}건은 그대로' if len(rows) != len(todo) else '')
                  + (f' · 사건 연결 {linked}건 채움' if linked else ''))
        return n
    except Exception as e:
        print(f'[재보도 내림] 실패(무시 — 알림 불변, 다음 실행에서 다시): {str(e)[:100]}')
        return 0


def _repeat_pool(prior_rows: list, sup_chain: dict, chain_ok: bool, exclude_urls) -> list:
    """새 소식 판정이 견줄 「이미 알린 기사」 [{'id','title','url','at','snip'}](최신순). **큐 행이 정본** — 공통 긴급 큐
    (subscriber_queue topic 'urgent')에 REPEAT_QUEUE_H 시간 안에 실린 기사 + 사건 창(그 시간 안에 재보도가 묶인 대표는 대표부터
    REPEAT_EVENT_DAYS일). 큐 조회가 실패하면 지금의 추론(3일 창의 긴급 가운데 억제 사슬 밖 = prior_rows에서) — 사슬도 못 읽었으면 [].
    합본·종합 제목과 복원된 기사, 이번 실행의 후보(exclude_urls)는 뺀다."""
    now = datetime.now(timezone.utc)
    rows = None
    try:
        q_since = (now - timedelta(hours=REPEAT_QUEUE_H)).isoformat()
        qrows = _fetch_pages(lambda: sb.table('subscriber_queue').select('news_url,created_at').eq('topic', 'urgent')
                             .gte('created_at', q_since).order('created_at', desc=True).order('id'))
        urls = sorted({r.get('news_url') for r in qrows if r.get('news_url')})
        rows = []
        for i in range(0, len(urls), EVENT_LINK_CHUNK):
            rows += sb.table('news_feed').select('id,title,url,created_at,screen_text,urgency_check_restored_at') \
                .in_('url', urls[i:i + EVENT_LINK_CHUNK]).is_('origin', 'null').execute().data or []
        # 사건 창 — 최근 72시간 안에 재보도가 묶인(urgency_event_of — 공통 억제가 적는 사건 연결 칸 A2) 대표. R1을 켜지 않아도
        # 그 칸은 채워진다. 내림 전파·운영자 묶음 내림이 적은 원인 id(다른 뜻)는 뺀다.
        ev = sb.table('news_feed').select('urgency_event_of,urgency_lowered_by') \
            .gte('created_at', q_since).is_('origin', 'null').not_.is_('urgency_event_of', 'null') \
            .limit(1000).execute().data or []
        have = {r.get('id') for r in rows}
        rep_ids = sorted({r.get('urgency_event_of') for r in ev if r.get('urgency_event_of')
                          and r.get('urgency_lowered_by') in (None, '', urgency_rules.LOWERED_REPEAT)} - have)
        ev_since = (now - timedelta(days=REPEAT_EVENT_DAYS)).isoformat()
        for i in range(0, len(rep_ids), REPEAT_ID_CHUNK):
            rows += sb.table('news_feed').select('id,title,url,created_at,screen_text,urgency_check_restored_at') \
                .in_('id', rep_ids[i:i + REPEAT_ID_CHUNK]).gte('created_at', ev_since).is_('origin', 'null') \
                .execute().data or []
    except Exception as e:
        print(f'[새 소식 판정] 큐 조회 실패 — 억제 사슬 밖 긴급으로 추론: {str(e)[:80]}')
        rows = None
    if rows is None:
        if not chain_ok:
            return []
        rows = [r for r in prior_rows or [] if r.get('title') and r['title'] not in (sup_chain or {})]
    excl = set(exclude_urls or ())
    out, seen = [], set()
    for r in sorted(rows, key=lambda x: str(x.get('created_at') or ''), reverse=True):
        t = r.get('title') or ''
        if not t or t in seen or r.get('url') in excl or r.get('urgency_check_restored_at') or is_omnibus_title(t):
            continue
        seen.add(t)
        out.append({'id': r.get('id'), 'title': t, 'url': r.get('url'), 'at': r.get('created_at'),
                    'snip': r.get('screen_text') or ''})
    return out


def _is_meet_item(it: dict) -> bool:
    return it.get('urgency_grader') == 'v2' and it.get('urgency_v2_basis') == URGENCY_V2_MEET


def _meet_reps(sup_chain: dict) -> list:
    """살아 있는 만남 대표 [{'title','url','ag'}] — v2가 만남으로 판정했고(판정기 v2 행만) 공통 긴급 큐에 실렸으며(= 실제 알림
    대상이 됐다, F3) 억제되지 않은(사슬 밖) 최근 기사 가운데, 대표가 저장된
    시각과 그 대표에 묶인 마지막 「[만남]」 기록 시각 중 늦은 쪽이 MEET_WINDOW_H 안인 것(대표부터 최대 MEET_MAX_DAYS일).
    조회가 실패하면 예외 — 부르는 쪽이 묶지 않는다(설계 §3-3.7)."""
    import urgency_repeat
    now = datetime.now(timezone.utc)
    since = (now - timedelta(days=urgency_repeat.MEET_MAX_DAYS)).isoformat()
    # 재검토 F3(2026-12-11) — 「v2가 판정해 실제 알림 대상이 된 기사」만 대표다. 근거 칸만 보면 판정기 그림자 기간의 v1 행(근거 칸만
    # 채워짐)과 발행 24시간 초과로 알림에서 빠진 행도 대표가 돼, 첫 만남 기사가 「한 번도 나간 적 없는 대표」에 묶였다.
    # ① 판정기 = v2 ② 공통 긴급 큐(subscriber_queue topic 'urgent' — 새 소식 판정 후보와 같은 정본)에 실린 기사.
    # 등급으로는 거르지 않는다 — 운영자가 대표를 내려도 대표로 남는다(Q9: 그 만남은 끝).
    rows = sb.table('news_feed').select('id,title,url,created_at,content,screen_text') \
        .eq('urgency_v2_basis', URGENCY_V2_MEET).eq('urgency_grader', 'v2').gte('created_at', since).is_('origin', 'null') \
        .order('created_at', desc=True).limit(100).execute().data or []
    if rows:
        urls, queued = sorted({r.get('url') for r in rows if r.get('url')}), set()
        for i in range(0, len(urls), EVENT_LINK_CHUNK):
            queued |= {q.get('news_url') for q in sb.table('subscriber_queue').select('news_url').eq('topic', 'urgent')
                       .in_('news_url', urls[i:i + EVENT_LINK_CHUNK]).execute().data or []}
        rows = [r for r in rows if r.get('url') in queued]
    if not rows:
        return []
    last = {}
    for r in sb.table('alert_suppress_log').select('matched_title,created_at').like('shared_keywords', REPEAT_MARK_MEET + '%') \
            .gte('created_at', since).limit(1000).execute().data or []:
        t = r.get('matched_title') or ''
        if str(r.get('created_at') or '') > last.get(t, ''):
            last[t] = str(r.get('created_at') or '')
    cut = (now - timedelta(hours=urgency_repeat.MEET_WINDOW_H))
    out = []
    for r in rows:
        t = r.get('title') or ''
        if not t or t in (sup_chain or {}):
            continue
        at = max(_parse_ts(r.get('created_at')) or cut, _parse_ts(last.get(t)) or cut)
        if at > cut:
            out.append({'title': t, 'url': r.get('url'),
                        'ag': urgency_repeat.meet_agencies(t, r.get('content') or r.get('screen_text') or '')})
    return out


def _repeat_hooks(mode: str, prior_rows: list, sup_chain: dict, chain_ok: bool, batch_urls) -> dict:
    """_suppress_core에 넘길 R2·M 갈고리(mode 'shadow'|'on'). 그림자는 판정을 _REPEAT_RESULTS에 적기만 하고 **아무것도 정하지
    않는다**(갈고리가 빈 답을 준다 = 알림·억제 기록 불변). 판정 재료(후보·만남 대표)는 처음 필요할 때 한 번만 조회한다."""
    import urgency_repeat
    apply = mode == 'on'
    memo = {}

    def pool():
        if 'pool' not in memo:
            memo['pool'] = _repeat_pool(prior_rows, sup_chain, chain_ok, batch_urls)
        return memo['pool']

    def note(it, verdict, of=None, what='', applied=False):
        _REPEAT_RESULTS.append({'url': it.get('url') or '', 'title': it.get('title') or '', 'verdict': verdict,
                                'of_title': (of or {}).get('title') or '', 'of_url': (of or {}).get('url') or '',
                                'what': what or '', 'applied': bool(applied)})

    def meet(items):
        ms = [it for it in items if _is_meet_item(it)]
        if not ms:
            return {}
        reps = _meet_reps(sup_chain)                  # 실패하면 예외 → 핵심이 「묶지 않음」으로 진행
        out, fresh = {}, []
        for it in ms:
            ag = urgency_repeat.meet_agencies(it.get('title') or '', it.get('content') or it.get('screen_text') or '')
            rep = next((r for r in reps if r.get('url') != it.get('url') and not urgency_repeat.meet_differs(ag, r['ag'])),
                       None)
            if rep:
                note(it, 'meet', rep, '같은 만남', apply)
                out[id(it)] = ('bound', rep['title'])
            else:
                fresh.append((it, ag))
        while fresh:                                  # 같은 실행의 새 만남 — 본문 있는 기사 → 이른 시각 순으로 대표 하나
            k = urgency_repeat.pick_meet_rep([it for it, _ag in fresh])
            head, head_ag = fresh.pop(k)
            note(head, 'meet', None, '만남 대표', apply)
            out[id(head)] = ('rep', None)
            rest = []
            for it, ag in fresh:
                if urgency_repeat.meet_differs(ag, head_ag):
                    rest.append((it, ag))
                else:
                    note(it, 'meet', head, '같은 만남', apply)
                    out[id(it)] = ('bound', head.get('title') or '')
            fresh = rest
        return out if apply else {}

    def judge(passed, handed):
        out = [None] * len(passed)
        for i, it in enumerate(passed):
            if it.get('_remind') or _is_meet_item(it) or _REPEAT_FAILS[0] >= urgency_repeat.JUDGE_MAX_FAIL:
                continue                              # 🔁 리마인드는 묻지 않는다(#181) · 만남은 M 몫 · 실패가 쌓이면 그 실행은 그만
            must = [handed[id(it)]] if handed.get(id(it)) else []
            # 낱말 꼴은 _fb_tokens(소문자·「sk텔레콤」 한 낱말) — _FB_COMMON이 그 꼴의 표라 짝으로 넘긴다(회사·부처 이름만 겹치는 후보는 뺀다)
            cands = urgency_repeat.pick_candidates(it.get('title') or '', pool(), must_titles=must, common=_FB_COMMON,
                                                   tokens=_fb_tokens)
            if not cands:
                continue                              # 겹치는 후보 없음 — 묻지 않고 알림
            res = urgency_repeat.judge_new({'title': it.get('title') or '',
                                            'body': it.get('content') or it.get('screen_text') or it.get('summary') or ''},
                                           cands, ANTHROPIC_API_KEY)
            if not res.get('ok') and res.get('why') in ('error', 'parse', 'schema'):
                _REPEAT_FAILS[0] += 1
                continue                              # 실패 = new(fail-open), 기록도 남기지 않는다
            if not res.get('ok'):
                continue
            if res['verdict'] == 'repeat':
                c = cands[res['same_as']]
                note(it, 'repeat', c, res.get('what'), apply)
                if apply:
                    out[i] = {'matched_title': c['title'],
                              'mark': (REPEAT_MARK_NEW + ' ' + (res.get('what') or '')).strip()}
            else:
                note(it, 'new', None, res.get('what'), False)
        return out

    hooks = {'meet': meet}
    if not ANTHROPIC_API_KEY:
        return hooks
    if not urgency_repeat.judge_text():
        # 판정 글은 저장소 밖 파일(지문 잠금)이다 — Actions에는 없으므로 urgency_repeat.JUDGE_TEXT 상수로 옮기기 전에는 묻지 않는다
        print('[새 소식 판정] 판정 글이 없거나 지문이 잠금과 다름 — 이번 실행은 묻지 않고 알림(만남 묶기만)')
        # 재검토 F6(2026-12-11) — 로그 한 줄뿐이면 그림자 기간의 「기록 0건」이 「재보도 후보 0건」으로 읽힌다. 운영자 봇 하루 한 번.
        # 표시는 app_config에 날짜만(_once_a_day) — 스위치가 꺼져 있으면 이 함수 자체가 불리지 않는다(새 조회 0).
        _once_a_day(REPEAT_NOTEXT_MARK,
                    f'⚠️ 새 소식 판정(R2)이 묻지 못하고 있습니다 — 스위치 judge={mode}인데 판정 글을 못 읽음(파일 없음 또는 지문 불일치). '
                    '재보도 판정 기록이 쌓이지 않습니다(알림은 종전대로 나갑니다). 판정 글을 urgency_repeat.JUDGE_TEXT 상수로 옮겼는지 확인하세요.')
        return hooks
    hooks['judge'] = judge
    return hooks


def save_repeat_records() -> int:
    """이번 실행의 R2·M 판정(_REPEAT_RESULTS)을 news_feed 기록 칸 넷에 적는다 — 저장 **뒤** UPDATE(벌크 upsert 키 집합은 그대로).
    칸이 없으면(마이그레이션 전) 한 번 알리고 그 실행은 그만. 등급·알림과 무관, 어떤 실패도 삼킨다."""
    recs = [r for r in _REPEAT_RESULTS if r.get('url')]
    if not recs or not _REPEAT_COLS_OK[0]:
        return 0
    n, now = 0, datetime.now(timezone.utc).isoformat()
    try:
        of_urls = sorted({r['of_url'] for r in recs if r.get('of_url')})
        of_id = {}
        for i in range(0, len(of_urls), EVENT_LINK_CHUNK):
            for x in sb.table('news_feed').select('id,url').in_('url', of_urls[i:i + EVENT_LINK_CHUNK]).execute().data or []:
                of_id.setdefault(x.get('url'), x.get('id'))
        for r in recs:
            upd = {'urgency_repeat_verdict': r['verdict'], 'urgency_repeat_of': of_id.get(r.get('of_url')),
                   'urgency_repeat_what': (r.get('what') or '')[:30] or None, 'urgency_repeat_at': now}
            n += len(sb.table('news_feed').update(upd).eq('url', r['url']).execute().data or [])
    except Exception as e:
        _REPEAT_COLS_OK[0] = False
        print(f'[새 소식 판정] 기록 칸 쓰기 실패(무시 — 칸이 아직 없으면 마이그레이션 전): {str(e)[:100]}')
    return n


def send_repeat_notice() -> bool:
    """안전장치 ㉠ — R2·M이 재보도로 본 기사를 운영자 봇 한 메시지로(실행마다). 켬: 「♻️ 재보도로 내림: 제목 ← 견준 기사」,
    그림자: 「♻️(그림자) 재보도 후보 …」(알림은 그대로 나갔다). 리마인드의 🔁와 다른 그림. 보낼 것이 없으면 조용히."""
    rows = [r for r in _REPEAT_RESULTS if r.get('verdict') in ('repeat', 'meet') and r.get('of_title')]
    if not rows or not TELEGRAM_BOT_TOKEN or not TELEGRAM_CHAT_ID:
        return False
    applied = any(r.get('applied') for r in rows)
    head = '♻️ 재보도로 내림' if applied else '♻️(그림자) 재보도 후보 — 등급·알림은 그대로입니다(기록용)'
    lines = [f'{head} {len(rows)}건']
    for r in rows:
        tag = '만남' if r['verdict'] == 'meet' else (r.get('what') or '')
        lines.append(f'· 「{r["title"][:60]}」 ← 「{r["of_title"][:60]}」' + (f' ({tag})' if tag else ''))
    if applied:
        lines.append('새 소식이 맞으면 대시보드 뉴스에서 그 기사 등급을 긴급으로 올리세요 — 다음 수집(10분 안)에 구독자에게 나갑니다.')
    try:
        notify.send_telegram('\n'.join(lines), chat_id=TELEGRAM_CHAT_ID, disable_web_page_preview=True)
        return True
    except Exception as e:
        print(f'[새 소식 판정] 운영자 줄 발송 실패(무시): {str(e)[:80]}')
        return False


def suppress_repeat_alerts(urgent_items: list) -> list:
    """같은 사건 재보도의 재알림 억제 (배경역사 #44).

    ① 최근 3일 내 이미 DB에 있던 긴급 기사와 제목 유사(공유 키워드 3+) → 억제. **그 사건의 대표(마지막으로 실제 알림이
       나간 기사)가 KW_TRUST_H(18시간) 안일 때만**(T18, 2026-09-30) — 넘었거나 모르면 억제도 🔁도 정하지 않고 ①-2에 넘긴다.
       단, 국면 신호 단어(소송·고발·채택·[단독]…)가 새로 등장한 제목은 통과(새 전개).
    ①-2 ①을 통과·넘긴 기사를 '이미 알림으로 나간 기사'와 AI로 한 번 더 대조(#170 → #263, news_dedup.match_prior_reports) —
       같은 소식이면 억제('[의미판정]'), 그 대표가 24시간을 넘었으면 리마인드. 억제 사슬을 못 읽은 실행은 건너뛴다
       (어느 기사가 알림으로 나갔는지 모르는 채로 AI 억제를 하지 않는다 — 알림이 나가는 쪽). ①-2를 못 쓰면 넘긴 기사도 알림.
    ② 이번 실행분 안에서도 유사 기사는 대표 1건으로 묶고 '(관련 보도 N건)' 병기.
    ③ 사건 대표(실제 알림이 나간 기사)가 24시간을 넘었으면 재보도 1건을 '리마인드'로 통과(#181, 2026-09-21).
       억제가 사슬로 이어져(실측 80%) 며칠짜리 사건이 영영 안 오던 것을 하루 1건으로 되살린다. T18부터는 ①-2가 그 대표와
       '같은 소식'이라고 한 기사에만 붙는다(키워드 일치만으로 🔁를 달던 갈래는 37건 중 13건이 새 소식의 첫 알림이었다).
    ①·②·③ 모두 alert_suppress_log에 남긴다(②는 shared_keywords='[실행내묶음]', ③은 '[리마인드]', 2026-09-21~) —
       이 로그가 곧 '알림으로 나가지 않은 기사' 목록이고, 사내판 다리(export_news.py)가
       이것으로 TOKTOK 대표 1건을 가린다(#180).
    어떤 오류든 나면 원본 그대로 반환(fail-open) — 판정이 죽어서 알림까지 죽으면 안 된다.

    구조(#252, 2026-09-27): 이 함수는 **공통 경로의 얇은 포장** — 조회(3일 긴급 기보도·억제 사슬)·로그 기록·로그 줄만 하고,
    판정은 _suppress_core(DB·전역 무접촉)가 한다. 받는 단위별 알림(run_audience_alerts)이 같은 핵심을 자기 비교군으로
    돌리고, 등급이 갈라지지 않은 단위는 여기 결과(_COMMON_ALERT)를 복사한다. 공통 경로의 입력·출력·로그 행·로그 줄은
    나누기 전과 같다(tests/test_audience_alerts.py가 나누기 전 본문과 대조). 억제 사슬 조회만 1,000행에서 잘리던 것을
    order(created_at, id) + range 페이지로 고쳤다(행동 변화는 10일 로그가 1,000행을 넘을 때만 — 전에는 오래된 1,000행만 남았다).
    그 뒤 #263(2026-09-30)에서 ①-2만 바꿨다 — 묶기 분류기 대신 재보도 대조, 견줄 대상은 알림으로 나간 기사만, 의미 판정으로
    억제된 기사는 ①의 비교군에서 뺌(기보도 조회에 event·screen_text 두 칸 추가). T18(2026-09-30)에서 ①의 리마인드·보류 갈래를
    ①-2로 옮겼다(대표 18시간 초과 키워드 일치 = 넘김, 그 대표를 ①-2 후보 맨 앞에) — 그래서 리마인드 기록의 matched_title은 언제나
    알림 나간 대표다. 행 모양·접두는 그대로. 그 밖의 갈래는 나누기 전 그대로다."""
    global _COMMON_ALERT
    _COMMON_ALERT = None
    _EVENT_LINKS.clear()                 # 사건 연결 칸(A2) — 이번 실행 공통 결과만
    if not urgent_items:
        _COMMON_ALERT = {'urls': [], 'reps': [], 'sup_rows': [], 'remind_rows': [], 'fail_open': False}
        return urgent_items
    try:
        # 이번 실행에서 방금 저장한 기사는 비교 대상에서 빼야 한다 (자기 자신과 비교 방지)
        batch_urls = {i.get('url') for i in urgent_items}
        cutoff_3d = (datetime.now(KST) - timedelta(days=3)).isoformat()
        # origin is null — 이슈맵 보강 옛 기사(created_at = 넣은 시각)가 긴급이 되면 3일간 같은 사건의 새 알림을 막는다(#236)
        # event·screen_text = 재보도 대조(①-2, #263)가 읽는 요지·요약
        rmode = _repeat_mode()               # 재보도 내림·새 소식 판정 스위치(2026-12-10) — 안 읽었거나 꺼져 있으면 아래는 종전 그대로
        if rmode == _REPEAT_OFF:
            resp = sb.table('news_feed').select('title,url,created_at,event,screen_text') \
                .eq('urgency', '긴급').gte('created_at', cutoff_3d).is_('origin', 'null') \
                .order('created_at', desc=True).limit(1000).execute()
            prior_rows = resp.data or []
        else:
            # R1을 켜면 재보도는 '보통'으로 저장된다 — 비교군은 **내리기 전 등급이 긴급인 기사**(저장 긴급 + 재보도로 내린 보통)로
            # 읽어야 켜기 전과 같은 기사가 견줘진다. 복원 시각·만남 근거는 사슬 끊기·M 격리용.
            _q = sb.table('news_feed').select('title,url,created_at,event,screen_text,id,urgency,urgency_lowered_by,'
                                              'urgency_check_restored_at,urgency_v2_basis')
            _q = _q.or_('urgency.eq.긴급,and(urgency.eq.보통,urgency_lowered_by.eq.repeat)') if rmode['lower'] == 'on' \
                else _q.eq('urgency', '긴급')
            resp = _q.gte('created_at', cutoff_3d).is_('origin', 'null').order('created_at', desc=True).limit(1000).execute()
            prior_rows = [r for r in _prelower(resp.data or []) if r.get('urgency') == '긴급']
        prior, prior_at = _prior_entries(prior_rows, batch_urls)

        # ── 하루 1회 리마인드 (2026-09-21 #181) ──────────────────────────────
        # 억제는 사슬로 이어진다 — 실측(30일) 억제 821건 중 660건(80%)이 '이미 억제된 기사'에
        # 걸려서 막혔다. 그래서 며칠씩 이어지는 사건은 첫 알림 뒤 영영 다시 오지 않는다
        # (9/21 LGU+ 해킹 은폐: 긴급 8건 전부 억제, 뿌리는 9/18 기사). 사건의 **대표**(실제로
        # 알림이 나간 기사)가 24시간을 넘었으면 재보도 1건을 '리마인드'로 통과시킨다.
        # 통과분은 alert_suppress_log에 `[리마인드]`로 남긴다 — 미발송이 아니라 발송 기록이며,
        # 사슬을 여기서 끊어 다음 24시간을 새로 센다. 사내판 다리도 이 접두사로 구분한다(#180).
        # 사슬 조회는 페이지로 끝까지(#252) — 페이지 없이 오름차순 1,000행이면 **오래된 행만** 남아 최근 사슬이 빠졌다.
        sup_chain = {}                       # 억제된 제목 → 그때 걸린 기존 제목(사슬 한 칸)
        sem_titles, chain_ok = set(), True   # 의미 판정으로 억제된 제목(#263) · 사슬을 읽었나
        try:
            cutoff_10d = (datetime.now(KST) - timedelta(days=ALERT_CHAIN_DAYS)).isoformat()
            _lg = _fetch_pages(lambda: sb.table('alert_suppress_log')
                               .select('article_title,matched_title,shared_keywords')
                               .gte('created_at', cutoff_10d).order('created_at').order('id'))
            sup_chain = _chain_from_suppress_log(_lg)
            sem_titles = _sem_titles_from_log(_lg)
        except Exception as e:
            chain_ok = False
            print(f'[긴급 억제] 억제 사슬 조회 실패 — 이번 실행은 리마인드 없이(대표를 몰라 키워드 억제는 걸린 기사 나이로): {e}')

        # ── 리마인드 문턱(#256, 2026-09-29): 사건의 3일 창 기사 전체(등급 무관) 중 긴급 비율 ≥ REMIND_MIN_SHARE일 때만 통과 ──
        # 하나금융 5G 특화망(170건 중 긴급 30)처럼 기사별 판정이 갈리는 경계 사건이 이튿날 새 기사 1건의 긴급으로 🔁[2일째]가
        # 되던 것을 막는다. 조회가 실패하면 문턱 없이 종전대로(fail-open — 리마인드가 빠지는 쪽이 아니라 나가는 쪽).
        if rmode['lower'] == 'on':           # 관리자가 다시 올린(복원) 기사는 억제 기록에서 끊어 그때부터 대표로 본다(설계 §3-2.9㉢)
            for r in prior_rows:
                if r.get('urgency_check_restored_at') and r.get('title'):
                    sup_chain.pop(r['title'], None)
                    sem_titles.discard(r['title'])
        remind_share = None
        try:
            _share_cols = 'title,url,urgency,created_at' + (',id,urgency_lowered_by' if rmode['lower'] == 'on' else '')
            _all = _fetch_pages(lambda: sb.table('news_feed').select(_share_cols)
                                .gte('created_at', cutoff_3d).is_('origin', 'null')
                                .order('created_at', desc=True).order('id', desc=True))
            if rmode['lower'] == 'on':
                _all = _prelower(_all)       # 재보도로 내린 기사도 「긴급 판정 기사」로 센다(켜기 전과 같은 비율)
            remind_share = _event_share_fn(_all, lambda r: r.get('urgency') == '긴급')
        except Exception as e:
            print(f'[긴급 억제] 3일 창 전체 조회 실패 — 이번 실행은 리마인드 문턱 없이 종전대로: {e}')

        # 재보도 대조(①-2)는 '알림으로 나간 기사'하고만 견준다 — 사슬을 못 읽은 실행은 그것을 가릴 수 없으므로 건너뛴다(#263)
        match_fn = _match_prior_memo if (ANTHROPIC_API_KEY and chain_ok) else None
        if ANTHROPIC_API_KEY and not chain_ok:
            print('[긴급 억제] 억제 사슬을 몰라 재보도 대조(AI)는 건너뜀 — 키워드 억제·실행내 묶기만')
        # 새 소식 판정 R2·만남 M(2026-12-10) — 스위치 judge가 shadow·on일 때만 갈고리를 만든다(off면 인자 자체를 넘기지 않는다)
        _rk = {}
        if rmode['judge'] in ('shadow', 'on'):
            _hooks = _repeat_hooks(rmode['judge'], prior_rows, sup_chain, chain_ok, batch_urls)
            if rmode['judge'] == 'on':
                _hooks['kw_skip'] = {r['title'] for r in prior_rows
                                     if r.get('title') and r.get('urgency_v2_basis') == URGENCY_V2_MEET}
            _rk = {'repeat': _hooks}
        reps, sup_rows, remind_rows, merged = _suppress_core(
            urgent_items, prior, prior_at, sup_chain,
            _group_same_event_memo if ANTHROPIC_API_KEY else None, log=print, remind_share=remind_share,
            match_fn=match_fn, sem_titles=sem_titles, **_rk)

        if remind_rows:
            print(f'[긴급 억제] 대표가 24시간을 넘겨 리마인드로 통과 {len(remind_rows)}건')
        if sup_rows or remind_rows:
            n_run = sum(1 for r in sup_rows if r['shared_keywords'] == '[실행내묶음]')
            print(f'[긴급 억제] 알림 미발송 {len(sup_rows)}건 기록 (3일 내 기보도 {len(sup_rows) - n_run}건 · 실행내 묶음 {n_run}건)')
            try:
                sb.table('alert_suppress_log').insert(sup_rows + remind_rows).execute()
            except Exception as e:
                print(f'[긴급 억제] 로그 저장 실패(무시): {e}')
        if merged:
            print(f'[긴급 억제] 실행분 내 유사 {merged}건 대표에 병합')
        try:                             # 사건 연결 칸(A2) — 여기서는 모으기만(AI·DB 0), 쓰기는 알림 뒤 save_event_links
            _purl = {}
            for r in prior_rows:         # 최신순 — 같은 제목이면 가장 최근 것
                if r.get('title') and r.get('url'):
                    _purl.setdefault(r['title'], r['url'])
            _EVENT_LINKS[:] = event_links_from(reps, sup_rows, remind_rows, sup_chain, _purl)
        except Exception as e:
            print(f'[사건 연결] 모으기 실패(무시): {str(e)[:80]}')
        _COMMON_ALERT = {'urls': [i.get('url') for i in urgent_items], 'reps': list(reps),
                         'sup_rows': list(sup_rows), 'remind_rows': list(remind_rows), 'fail_open': False}
        if _REPEAT_RESULTS:              # 공통 R2·M 적용 결과 — 자기 계산을 하는 받는 단위가 먼저 따른다(설계 §3-2.8). 그림자면 빈 dict
            _COMMON_ALERT['repeat'] = _common_repeat_map(_REPEAT_RESULTS)
        return reps
    except Exception as e:
        print(f'[긴급 억제] 판정 오류 → 전부 알림(fail-open): {e}')
        for _r in _REPEAT_RESULTS:       # 전부 알림으로 나갔다 — 새 소식 판정은 「적용 안 됨」으로(운영자 줄이 「내림」이라 하지 않게)
            _r['applied'] = False
        try:
            _COMMON_ALERT = {'urls': [i.get('url') for i in urgent_items], 'reps': list(urgent_items),
                             'sup_rows': [], 'remind_rows': [], 'fail_open': True}
        except Exception:
            _COMMON_ALERT = None
        return urgent_items


# ═══════════════════════════════════════════════════════
#  구독자 봇 주요 뉴스 요약 줄 (#298, 2026-10-13 운영자 결정 6개 — 지시문·검사는 news_summary.py)
#  억제·리마인드·묶기를 지나 **구독자 큐에 실제로 들어가는 긴급 기사**에만, 큐 적재 직전에 붙인다 — 공통 urgent(main)·받는 단위의
#  긴급 채널(_audience_channels, 'collect'·'late')·관리자 복원(restore_raised_checks). 같은 실행 안에서 기사(url)마다 한 번만
#  만들고(_SUMMARY_MEMO) 공통·팀 경로가 같은 글을 쓴다. 입력은 수집 때 받은 전문(_FULL_BODIES, 메모리만 — DB content는 1,500자
#  그대로). 이번 실행에 수집되지 않은 기사(늦은 판정·복원 — DB 행)는 저장된 news_feed.ai_summary를 다시 쓰고 없으면 생략.
#  보통 채널(:25 묶음)과 운영자 봇 알림(send_telegram)에는 붙이지 않는다(결정 4 — 구독자 「주요 뉴스」만).
#  fail-open: 키 없음·호출 실패·잘림·시간 초과는 모두 요약 없이 제목만 나간다(발송을 막지 않는다). 호출은 SUMMARY_WORKERS개
#  병렬, 전체 SUMMARY_BUDGET_S를 넘긴 기사도 요약 없이 — 큐 적재·즉시 배달을 그 이상 늦추지 않는다.
# ═══════════════════════════════════════════════════════
SUMMARY_WORKERS = 4
SUMMARY_BUDGET_S = 45                   # 10-20 #324: SK텔레콤 언급 기사는 줄 호출이 하나 더(순차) — 30 → 45(예산을 넘긴 기사도 요약은 partial로 나간다)
SUMMARY_FAIL_STOP = 2                   # 한 실행에서 호출 실패(예외)가 이만큼이면 남은 기사는 부르지 않는다(#268 2차 확인과 같은 꼴)
SUMMARY_URL_CHUNK = 20                  # 저장된 요약 조회 in_ 묶음(url은 uuid보다 길다)
_FULL_BODIES: dict = {}                 # url → 수집 때 받은 전문 앞 SUMMARY_INPUT_MAX자 — save_new_items가 이번 실행분만 채운다
_SUMMARY_MEMO: dict = {}                # url → 붙일 요약('' = 없음) — 이번 실행 안에서 공통·팀 경로가 같이 쓴다
_SUMMARY_FAILS = [0]                    # 이번 실행의 호출 실패 수(병렬 작업이 같이 센다 — _SUMMARY_LOCK)
_SUMMARY_LOCK = threading.Lock()


def attach_tg_summaries(items: list, reuse_db: bool = False) -> list:
    """기사 목록 → 얕은 복사본 목록 — 요약이 있는 기사에만 '_summary' 키(format_news_item이 요약 줄로 그린다).
    원본 dict는 건드리지 않는다(공통 포장의 dict가 받는 단위 계산의 후보로 다시 쓰인다 — 보통 채널에 요약이 새지 않게).
    reuse_db = 이번 실행에 수집되지 않은 기사(DB 행)일 수 있을 때 — 전문이 없는 기사의 저장된 ai_summary를 한 번에 읽는다.
    어떤 예외도 밖으로 던지지 않는다."""
    try:
        out = [dict(it) for it in items or []]
    except Exception:
        return list(items or [])
    try:
        _fill_summary_memo(out, reuse_db)
        for it in out:
            s = _SUMMARY_MEMO.get(str(it.get('url') or '').strip())
            if s:
                it['_summary'] = s
    except Exception as e:
        print(f'[요약] 붙이기 실패(무시 — 제목만 보냄): {str(e)[:120]}')
    return out


def _fill_summary_memo(items: list, reuse_db: bool) -> None:
    """아직 정하지 않은 기사만 — 전문이 있으면 만들고, 없으면 (reuse_db일 때) 저장본, 그 밖은 ''(본문 없음 = 생략, 결정 2)."""
    todo, need_db, seen = [], [], set()
    for it in items:
        url = str(it.get('url') or '').strip()
        if not url or url in _SUMMARY_MEMO or url in seen:
            continue
        seen.add(url)
        if news_summary.usable_body(_FULL_BODIES.get(url)):
            todo.append((url, it))
        elif reuse_db:
            need_db.append(url)
        else:
            _SUMMARY_MEMO[url] = ''
    if need_db:
        got = {}
        try:
            for part in _chunks(need_db, SUMMARY_URL_CHUNK):
                rows = sb.table('news_feed').select('url,ai_summary').in_('url', part).execute().data or []
                got.update({r.get('url'): str(r.get('ai_summary') or '').strip() for r in rows if r.get('url')})
        except Exception as e:
            print(f'[요약] 저장된 요약 조회 실패(무시 — 그 기사는 제목만): {str(e)[:100]}')
        for u in need_db:
            _SUMMARY_MEMO[u] = got.get(u, '')
        n_reuse = sum(1 for u in need_db if _SUMMARY_MEMO[u])
        print(f'[요약] 이번 실행에 수집되지 않은 기사 {len(need_db)}건 — 저장된 요약 {n_reuse}건 다시 씀')
    if todo:
        _generate_summaries(todo)


def _generate_summaries(todo: list) -> None:
    """[(url, 기사)] → 요약(news_summary.SUMMARY_MODEL, 병렬) → _SUMMARY_MEMO + news_feed.ai_summary 저장(만든 것만).
    시간 상한을 넘긴 것은 ''."""
    if not ANTHROPIC_API_KEY:
        for url, _it in todo:
            _SUMMARY_MEMO[url] = ''
        print(f'[요약] ANTHROPIC_API_KEY 없음 — {len(todo)}건 제목만')
        return
    from concurrent.futures import ThreadPoolExecutor, wait
    client = anthropic.Anthropic(api_key=ANTHROPIC_API_KEY, timeout=news_summary.SUMMARY_TIMEOUT_S, max_retries=1)

    partial = {}                             # url → 요약만(두 문장) — SK텔레콤 줄 호출(#324)이 예산을 넘겨도 요약은 나간다

    def job(it, body, url):
        if _SUMMARY_FAILS[0] >= SUMMARY_FAIL_STOP:
            return {'summary': '', 'why': '실패 누적 중단'}
        res = news_summary.news_tg_summary(client, it.get('title'), it.get('source'), body,
                                           on_summary=lambda t: partial.__setitem__(url, t))
        if str(res.get('why') or '').startswith('실패'):
            with _SUMMARY_LOCK:
                _SUMMARY_FAILS[0] += 1
        return res
    pool = ThreadPoolExecutor(max_workers=SUMMARY_WORKERS)
    futs = {pool.submit(job, it, _FULL_BODIES.get(url), url): url for url, it in todo}
    done, late = wait(futs, timeout=SUMMARY_BUDGET_S)
    pool.shutdown(wait=False, cancel_futures=True)
    why, made, skt = {}, {}, {}
    for f in futs:
        url = futs[f]
        if f in late:
            res = {'summary': '', 'text': partial.get(url, ''), 'why': '시간 초과', 'skt': '시간 초과' if url in partial else ''}
        else:
            try:
                res = f.result()
            except Exception as e:                  # news_tg_summary는 던지지 않지만 — 그래도 제목만
                res = {'summary': '', 'why': f'실패: {str(e)[:60]}'}
        s = res.get('text') or res.get('summary') or ''
        _SUMMARY_MEMO[url] = s
        if s:
            made[url] = s
            if res.get('skt'):
                k = 'ok' if res['skt'] == 'ok' else str(res['skt']).split(':')[0]
                skt[k] = skt.get(k, 0) + 1
        else:
            k = str(res.get('why') or '버림').split(':')[0]
            why[k] = why.get(k, 0) + 1
    saved = 0
    for url, s in made.items():
        try:
            sb.table('news_feed').update({'ai_summary': s}).eq('url', url).execute()
            saved += 1
        except Exception as e:
            print(f'[요약] 저장 실패(무시 — 이번 알림엔 붙음): {str(e)[:80]}')
    print(f'[요약] 주요 뉴스 {len(todo)}건 — 요약 {len(made)}건(저장 {saved})'
          + (' · 제목만 ' + ' · '.join(f'{k} {v}' for k, v in sorted(why.items())) if why else '')
          + (' · SKT 줄 ' + ' · '.join(f'{k} {v}' for k, v in sorted(skt.items())) if skt else ''))


# ── 운영자 긴급 알림의 내림 버튼 「⬇ N」(2026-12-12 #346 — 설계 local_docs/긴급도_임팩트기준_261210/초안 14-10·14-11·14-12) ──
# 스위치 app_config.operator_buttons = {"down": "on"|"off"} — main이 실행당 한 번 읽는다. 행 없음·읽기 실패·안 읽음 = off =
# 운영자 알림의 글자·호출이 종전과 바이트 같다(tests/test_operator_buttons.py가 잠근다). 버튼을 누르면 Edge operator-webhook이
# 두 번 누르기 → DB 함수 operator_set_urgency로 내린다. 크롤러는 버튼을 붙일 뿐 등급·학습 기록을 고치지 않는다.
# 버튼은 운영자 봇의 긴급 알림(🔁 리마인드 포함)과 「🔼 다시 긴급」 복원 줄에만 — 팀 전용 알림·2차 확인 내림 줄·구독자 봇에는 없다.
OPERATOR_BUTTONS_KEY = 'operator_buttons'
OPERATOR_BUTTONS_OFF = {'down': 'off'}
OPERATOR_BUTTONS_BATCH = 8           # 한 통(메시지)의 기사 수 상한
OPERATOR_BUTTONS_MAX_CHARS = 3500    # 한 통의 글자 상한 — notify.SPLIT_LIMIT(3800) 아래라 통이 쪼개지지 않는다(쪼개지면 버튼은 마지막 조각에만)
OPERATOR_BUTTONS_PER_ROW = 4
_OPERATOR_BUTTONS = [None]           # 이번 프로세스의 스위치 — None = 안 읽음 = off
_NEWS_UUID_RE = re.compile(r'^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$')


def parse_operator_buttons(value) -> dict:
    """app_config 값(JSON 글 또는 dict) → {'down': 'on'|'off'}. 모르는 값·꼴 = off."""
    try:
        v = json.loads(value) if isinstance(value, str) else value
    except Exception:
        return dict(OPERATOR_BUTTONS_OFF)
    if not isinstance(v, dict):
        return dict(OPERATOR_BUTTONS_OFF)
    return {'down': 'on' if v.get('down') == 'on' else 'off'}


def load_operator_buttons() -> dict:
    """app_config.operator_buttons를 이번 실행의 스위치로 읽는다(main에서 한 번). 행 없음·실패 = off(지난 값을 기억하지 않는다)."""
    _OPERATOR_BUTTONS[0] = dict(OPERATOR_BUTTONS_OFF)
    try:
        rows = sb.table('app_config').select('value').eq('key', OPERATOR_BUTTONS_KEY).limit(1).execute().data or []
    except Exception as e:
        print(f'[운영자 버튼] 스위치 읽기 실패 — 끔: {str(e)[:80]}')
        return dict(_OPERATOR_BUTTONS[0])
    if rows:
        _OPERATOR_BUTTONS[0] = parse_operator_buttons(rows[0].get('value'))
    if _OPERATOR_BUTTONS[0]['down'] == 'on':
        print('[운영자 버튼] 긴급 알림 내림 버튼 켬')
    return dict(_OPERATOR_BUTTONS[0])


def down_buttons_on() -> bool:
    return (_OPERATOR_BUTTONS[0] or OPERATOR_BUTTONS_OFF).get('down') == 'on'


def _news_id_for_button(item: dict):
    """버튼에 실을 기사 id(uuid) — 행의 id(복원 줄), 없으면 이번 실행에 새로 저장된 기사의 id(_INSERTED_IDS). 없으면 None(버튼 없음)."""
    for nid in (item.get('id'), _INSERTED_IDS.get(item.get('url') or '')):
        s = str(nid or '').strip().lower()
        if _NEWS_UUID_RE.match(s):
            return s
    return None


def _down_markup(pairs) -> dict:
    """[(번호, news_id)] → 인라인 키보드(한 줄 4개, 「⬇ N」 · urg|down|<id> — 46바이트). 버튼이 없으면 None."""
    btns = [{'text': f'⬇ {n}', 'callback_data': f'urg|down|{nid}'} for n, nid in pairs if nid]
    if not btns:
        return None
    return {'inline_keyboard': [btns[i:i + OPERATOR_BUTTONS_PER_ROW] for i in range(0, len(btns), OPERATOR_BUTTONS_PER_ROW)]}


def _up_markup(pairs) -> dict:
    """[(번호, news_id)] → 올림 키보드(한 줄 4개, 「⬆ N」 · urg|up|<id> — 44바이트). mirror 목록·학습 기록 없는 올림 경고에만(14-11 B3·C5).
    내림 버튼 스위치(operator_buttons)와 무관 — 판정기 스위치(mirror 꼬리)를 따른다(14-12). 버튼이 없으면 None."""
    btns = [{'text': f'⬆ {n}', 'callback_data': f'urg|up|{nid}'} for n, nid in pairs if nid]
    if not btns:
        return None
    return {'inline_keyboard': [btns[i:i + OPERATOR_BUTTONS_PER_ROW] for i in range(0, len(btns), OPERATOR_BUTTONS_PER_ROW)]}


def _button_chunks(sizes: list, fixed: int) -> list:
    """항목별 글자 수 → 통 목록(항목 번호 목록). 한 통 = 8건과 3,500자(fixed = 머리·꼬리) 중 먼저 닿는 쪽 — 넘치는 항목 하나는 혼자 한 통."""
    chunks, cur, cur_len = [], [], fixed
    for idx, n in enumerate(sizes):
        if cur and (len(cur) >= OPERATOR_BUTTONS_BATCH or cur_len + n > OPERATOR_BUTTONS_MAX_CHARS):
            chunks.append(cur)
            cur, cur_len = [], fixed
        cur.append(idx)
        cur_len += n
    if cur:
        chunks.append(cur)
    return chunks


def _send_urgent_with_down(urgent_items: list):
    """send_telegram의 버튼 켬 갈래 — 끔 갈래와 같은 줄 꼴에 기사마다 「⬇ N」(N = 메시지 전체 번호). 8건·3,500자마다 한 통,
    통마다 따로 보낸다. 실패 시 HTML → 평문(같은 버튼) → 평문(버튼 없이 — 버튼 때문에 긴급 알림을 잃지 않게)."""
    import html as _html

    def _esc(s: str) -> str:
        return _html.escape(str(s), quote=False)

    now_str = datetime.now(KST).strftime('%Y.%m.%d %H:%M KST')
    total = len(urgent_items)
    html_items, plain_items, ids = [], [], []
    for i, item in enumerate(urgent_items, 1):
        title = item.get('title', '')
        url = item.get('url', '')
        rel = item.get('_related', 0)
        rel_txt = f' (관련 보도 {rel}건)' if rel else ''
        rem = item.get('_remind') or ''
        rem_txt = f'🔁[{rem}] ' if rem else ''
        html_items.append([
            f'<b>{i}. {_esc(rem_txt)}{_esc(title)}</b>{_esc(rel_txt)}',
            f'   출처: {_esc(item.get("source", ""))}',
            f'   🏷 {_esc(tag_labels(item.get("tags")))}',
            f'   🔗 <a href="{_html.escape(str(url), quote=True)}">기사 보기</a>\n' if url else '',
        ])
        plain_items.append([
            f"{i}. {('🔁[' + rem + '] ') if rem else ''}{title}{rel_txt}",
            f"   출처: {item.get('source', '')}",
            f"   🏷 {tag_labels(item.get('tags'))}",
            f"   🔗 {url}\n",
        ])
        ids.append(_news_id_for_button(item))
    tail_html = '📊 <a href="https://radio-policy.github.io/?p=news">대시보드</a>'
    tail_plain = '📊 대시보드: https://radio-policy.github.io/?p=news'
    head_max = len(f'🚨 <b>[전파정책 AI] 긴급 기사 {total}건 ({total}/{total})</b> — {now_str}\n')
    chunks = _button_chunks([sum(len(x) + 1 for x in b) for b in html_items], head_max + 1 + len(tail_html))
    m = len(chunks)
    all_ok = True
    for k, idxs in enumerate(chunks, 1):
        part = f' ({k}/{m})' if m > 1 else ''
        text = '\n'.join([f'🚨 <b>[전파정책 AI] 긴급 기사 {total}건{part}</b> — {now_str}\n']
                         + [x for j in idxs for x in html_items[j]] + [tail_html])
        markup = _down_markup([(j + 1, ids[j]) for j in idxs])
        kw = {'reply_markup': markup} if markup else {}
        ok = notify.send_telegram(text, chat_id=TELEGRAM_CHAT_ID, parse_mode='HTML',
                                  disable_web_page_preview=True, **kw)
        if not ok:
            print('[텔레그램] 긴급 HTML 발송 실패 → 평문 재시도' + part)
            plain = '\n'.join([f'🚨 [전파정책 AI] 긴급 기사 {total}건{part} — {now_str}\n']
                              + [x for j in idxs for x in plain_items[j]] + [tail_plain])
            ok = notify.send_telegram(plain, chat_id=TELEGRAM_CHAT_ID, disable_web_page_preview=True, **kw)
            if not ok and markup:
                print('[텔레그램] 긴급 평문(버튼) 발송도 실패 → 버튼 없이 다시' + part)
                ok = notify.send_telegram(plain, chat_id=TELEGRAM_CHAT_ID, disable_web_page_preview=True)
        all_ok = all_ok and ok
    if all_ok:
        print(f'[텔레그램] 긴급 {total}건 발송 완료' + (f' ({m}통, 내림 버튼)' if m > 1 else ' (내림 버튼)'))
    else:
        print(f'[텔레그램] 긴급 {total}건 발송 실패 (HTML·평문 모두' + (', 일부 통)' if m > 1 else ')'))


def _send_restore_notice(items: list, unit_err: str = '') -> None:
    """「🔼 다시 긴급」 운영자 줄 — 버튼 끔이면 종전 호출 그대로. 켬이면 줄 앞에 번호와 「⬇ N」(14-11 C9 — 잘못 올린 것을
    텔레그램에서 거두는 길), 8건·3,500자마다 한 통, 단위 오류 줄은 마지막 통에. 버튼과 함께 실패하면 버튼 없이 다시."""
    tail = f'\n(팀·실 단위 일부 실패: {unit_err})' if unit_err else ''
    if not down_buttons_on():
        notify.send_telegram('\n'.join(_restore_line(i) for i in items) + tail,
                             chat_id=TELEGRAM_CHAT_ID, disable_web_page_preview=True)
        return
    lines = [f'{k}. {_restore_line(it)}' for k, it in enumerate(items, 1)]
    chunks = _button_chunks([len(x) + 1 for x in lines], len(tail))
    for c, idxs in enumerate(chunks):
        text = '\n'.join(lines[j] for j in idxs) + (tail if c == len(chunks) - 1 else '')
        markup = _down_markup([(j + 1, _news_id_for_button(items[j])) for j in idxs])
        kw = {'reply_markup': markup} if markup else {}
        ok = notify.send_telegram(text, chat_id=TELEGRAM_CHAT_ID, disable_web_page_preview=True, **kw)
        if not ok and markup:
            notify.send_telegram(text, chat_id=TELEGRAM_CHAT_ID, disable_web_page_preview=True)


def send_telegram(urgent_items: list):
    """긴급 기사를 Telegram Bot으로 즉시 알림 (운영자 전용 — 분야 태그를 함께 표시)"""
    if not TELEGRAM_BOT_TOKEN or not TELEGRAM_CHAT_ID:
        print('[텔레그램] 환경변수 미설정 (TELEGRAM_BOT_TOKEN / TELEGRAM_CHAT_ID) — 건너뜀')
        return
    if not urgent_items:
        return
    if down_buttons_on():                   # 내림 버튼(#346) — 끔이면 아래 종전 경로 그대로(바이트 같음)
        return _send_urgent_with_down(urgent_items)

    now_str = datetime.now(KST).strftime('%Y.%m.%d %H:%M KST')
    # HTML 조립 — 기사 원제목의 * _ [ ] ( 등이 Markdown 파싱을 깨서 400으로
    # 통째 소실되던 것을 이스케이프된 HTML로 방지 (morning_briefing.py와 동일 방식)
    import html as _html

    def _esc(s: str) -> str:
        return _html.escape(str(s), quote=False)

    lines = [f'🚨 <b>[전파정책 AI] 긴급 기사 {len(urgent_items)}건</b> — {now_str}\n']
    for i, item in enumerate(urgent_items, 1):
        title = item.get('title', '')
        source = item.get('source', '')
        url = item.get('url', '')
        rel = item.get('_related', 0)
        rel_txt = f' (관련 보도 {rel}건)' if rel else ''
        rem = item.get('_remind') or ''                      # 하루 1회 리마인드 표시 (#181)
        rem_txt = f'🔁[{rem}] ' if rem else ''
        lines.append(f'<b>{i}. {_esc(rem_txt)}{_esc(title)}</b>{_esc(rel_txt)}')
        lines.append(f'   출처: {_esc(source)}')
        lines.append(f'   🏷 {_esc(tag_labels(item.get("tags")))}')
        if url:
            # href 속성값: & → &amp;, " → &quot; (quote=True)
            lines.append(f'   🔗 <a href="{_html.escape(str(url), quote=True)}">기사 보기</a>\n')
        else:
            lines.append('')

    lines.append('📊 <a href="https://radio-policy.github.io/?p=news">대시보드</a>')
    text = '\n'.join(lines)

    # 전송부는 notify 위임 (개선⑪) — 실패 로그는 notify가 출력
    ok = notify.send_telegram(text, chat_id=TELEGRAM_CHAT_ID, parse_mode='HTML',
                              disable_web_page_preview=True)
    if not ok:
        # HTML 파싱 실패(400 등) 시 평문으로 재시도 — 포맷 때문에 긴급 알림 자체를
        # 잃지 않도록(fail-open, morning_briefing.py send_telegram과 동일 패턴)
        print('[텔레그램] 긴급 HTML 발송 실패 → 평문 재시도')
        plain_lines = [f'🚨 [전파정책 AI] 긴급 기사 {len(urgent_items)}건 — {now_str}\n']
        for i, item in enumerate(urgent_items, 1):
            rel = item.get('_related', 0)
            rel_txt = f' (관련 보도 {rel}건)' if rel else ''
            rem = item.get('_remind') or ''
            plain_lines.append(f"{i}. {('🔁[' + rem + '] ') if rem else ''}{item.get('title', '')}{rel_txt}")
            plain_lines.append(f"   출처: {item.get('source', '')}")
            plain_lines.append(f"   🏷 {tag_labels(item.get('tags'))}")
            plain_lines.append(f"   🔗 {item.get('url', '')}\n")
        plain_lines.append('📊 대시보드: https://radio-policy.github.io/?p=news')
        ok = notify.send_telegram('\n'.join(plain_lines), chat_id=TELEGRAM_CHAT_ID,
                                  disable_web_page_preview=True)
    if ok:
        print(f'[텔레그램] 긴급 {len(urgent_items)}건 발송 완료')
    else:
        print(f'[텔레그램] 긴급 {len(urgent_items)}건 발송 실패 (HTML·평문 모두)')


# ═══════════════════════════════════════════════════════
#  긴급 전용 이메일 알림
# ═══════════════════════════════════════════════════════

def send_urgent_email(urgent_items: list):
    """긴급 기사 발생 시 즉시 이메일 발송 — Resend API 우선, Gmail SMTP 폴백"""
    if not urgent_items:
        return

    now_str = datetime.now(KST).strftime('%Y.%m.%d %H:%M KST')
    subject = f'🚨 [전파정책 AI 긴급] {now_str} — 즉시 대응 기사 {len(urgent_items)}건'

    rows_html = ''
    for item in urgent_items:
        rows_html += f'''
  <li style="margin-bottom:14px;padding:10px;background:#fff5f5;border-left:4px solid #e53e3e;border-radius:4px">
    <a href="{item['url']}" style="color:#c53030;font-weight:700;font-size:14px">{item['title']}</a><br>
    <small style="color:#666">{item['source']}</small>
  </li>'''

    body_html = f'''
<html><body style="font-family:sans-serif;max-width:600px;margin:auto;padding:20px">
<h2 style="color:#c53030">🚨 전파정책 AI — 긴급 대응 알림</h2>
<p style="color:#666">{now_str} | 즉시 대응이 필요한 기사 <strong>{len(urgent_items)}건</strong>이 감지되었습니다.</p>
<hr style="border-color:#fed7d7">
<ul style="padding-left:20px;list-style:none">
{rows_html}
</ul>
<hr>
<p style="color:#999;font-size:12px">
이 메일은 긴급 기사 감지 시 자동 발송됩니다. SKT Comm센터 기술정책팀<br>
대시보드: <a href="https://radio-policy.github.io/?p=news">https://radio-policy.github.io/?p=news</a>
</p>
</body></html>'''

    # Resend 우선 (GitHub Actions 미국 IP에서도 동작)
    if RESEND_API_KEY:
        import json as _json
        try:
            resp = requests.post(
                'https://api.resend.com/emails',
                headers={'Authorization': f'Bearer {RESEND_API_KEY}', 'Content-Type': 'application/json'},
                data=_json.dumps({
                    'from': '전파정책 AI <onboarding@resend.dev>',
                    'to': ['you.jinwoong@gmail.com'],
                    'subject': subject,
                    'html': body_html,
                }),
                timeout=30,
            )
            if resp.status_code in (200, 201):
                print(f'[긴급 이메일/Resend] you.jinwoong@gmail.com 발송 완료')
            else:
                print(f'[긴급 이메일/Resend 오류] HTTP {resp.status_code}: {resp.text[:200]}')
        except Exception as e:
            print(f'[긴급 이메일/Resend 오류] {e}')
    elif all([EMAIL_FROM, EMAIL_PASS, EMAIL_TO]):
        # 폴백: Gmail SMTP (PC 로컬 실행 시)
        extra_to = 'lampman@sktelecom.com'
        all_to = list({addr.strip() for addr in (EMAIL_TO + ',' + extra_to).split(',') if addr.strip()})
        msg = MIMEMultipart('alternative')
        msg['Subject'] = subject
        msg['From']    = f'전파정책 AI <{EMAIL_FROM}>'
        msg['To']      = ', '.join(all_to)
        msg.attach(MIMEText(body_html, 'html', 'utf-8'))
        try:
            with smtplib.SMTP_SSL('smtp.gmail.com', 465, timeout=30) as smtp:
                smtp.login(EMAIL_FROM, EMAIL_PASS)
                smtp.sendmail(EMAIL_FROM, all_to, msg.as_string())
            print(f'[긴급 이메일/Gmail] {", ".join(all_to)} 발송 완료')
        except Exception as e:
            print(f'[긴급 이메일/Gmail 오류] {e}')
    else:
        print('[긴급 이메일] RESEND_API_KEY 또는 Gmail 환경변수 미설정 — 건너뜀')


# ═══════════════════════════════════════════════════════
#  받는 단위별 알림 — 팀·실장의 중요 + 「중요+보통」의 보통 (#252, 2026-09-27, 설계안 §10 E5·E6·E9·A2 — ⚠️ Fable 재검토 대상)
#
#  구독자 봇의 주요 뉴스(긴급)만 팀 등급으로 거른다 — 브리핑·운영자 봇·긴급 메일·공통 구독자의 중요는 공통값 그대로(E5).
#  받는 단위(audience) = 실장 'd:<실>' / 팀 't:<팀 id>' / 공통 'c' — 구독자 행의 division·team_id(관리자 지정, E6).
#  채널: 팀·실장 = '긴급' + (그 단위에 「중요+보통」인 사람이 있으면) '보통' / 공통 = 「중요+보통」인 사람이 있을 때 '보통'만
#  (공통 중요는 종전 topic 'urgent' 경로 그대로). 새 큐 행은 모두 topic 'news'(subscriber_notify.news_row).
#  · 알림 등급: 팀 = urgency_rules.alert_team_level(팀원 수정은 min(팀원값, 공통값) — 올린 것은 알림 안 함·내린 것은 막음),
#    실장 = alert_division_level(실 팀들의 최고 — 같은 기사는 한 번), 공통 = 공통값.
#  · 후보는 **새로 수집한 기사만**(B-2): 'collect' = 이번 실행에 새로 저장된 기사(_INSERTED_IDS), 'late' = 수집 때 생긴 문장
#    판정 대기 행(requested_by null + 기사 저장 뒤 LATE_COLLECT_MAX_GAP_MIN 안)이 이번 실행에 **참**으로 판정되어 그 팀 행(rule·
#    그 규칙 id)을 정한 기사(_LATE_ALERT_PAIRS, 실장은 그 팀이 최고 등급을 본 팀일 때만). 대시보드 저장·재적용·재판정·되살림·
#    관리자 공통 등급 수정은 알림 없음(화면만).
#  · 억제·묶기(#44)는 공통과 같은 핵심(_suppress_core)을 그 단위가 **지금 보는** 등급의 비교군(3일, origin null)으로 돌린다 —
#    '긴급' 비교군 = 긴급, '보통' 비교군 = 긴급+보통(B-1: 중요로 이미 간 사건의 뒤 보통은 안 보내고, 보통으로 먼저 간 사건이
#    중요로 오면 중요로 다시 보낸다). 억제 사슬 = subscriber_alert_log(그 단위·채널). **alert_suppress_log에는 쓰지 않는다**
#    (사내 다리가 읽는 공통 기록, #180). 재보도 대조(①-2, #263)도 그 단위의 기록으로 돈다 — 견줄 대상은 그 단위에 알림으로
#    나간 기사(그 단위 사슬에 없는 비교군 기사)이고, 사슬을 못 읽은 단위는 그 실행에 대조를 건너뛴다.
#  · 복사 지름길('collect'만): 단위의 입력(후보 목록·비교군 구성)이 기준과 같으면 계산하지 않고 기준 결과를 복사한다 —
#    '긴급' = 공통 포장 결과(_COMMON_ALERT), '보통' = 공통값으로 한 번 계산한 'c' 보통 결과. AI 호출 0.
#    복사 조건은 _aud_same_inputs — 후보 목록이 순서까지 같고, 3일 비교군 창의 모든 기사에서 그 단위의 채널 비교군 소속이
#    공통값 기준과 같을 때(사슬만 다르다). 팀 규칙 행이 이번 후보나 3일 창의 한 기사라도 채널 경계를 넘기면 계산한다.
#  · 쓰기 순서: subscriber_alert_log upsert(ignore_duplicates, 묶음 실패면 한 행씩) 먼저 → **응답으로 새로 들어간 대표만**, 그
#    단위·채널 기록 직후 바로 큐(#154 동시 실행 안전).
#  · main: 'collect' 긴급 채널(전 단위) → 즉시 배달 호출 한 번(try/finally) → 보통 채널 → 문장 판정 → 'late'(긴급 행이 들어갔고
#    앞 호출이 실패하지 않았을 때만 한 번 더). 팀 경로의 사건 묶기는 짧은 제한(20초·재시도 1회), 공통 경로는 종전 그대로.
#  · 읽기는 모두 재시도(retry_util). 그래도 단위를 계산할 수 없으면 'collect' 긴급은 **공통 결과 복사**로 대체(#44 '판정이 죽으면
#    시끄러운 쪽이 안전', 기록 shared_keywords '[대체]'), 그 밖은 건너뛴다. 구독자 목록을 끝내 못 읽으면 그 실행은 팀 알림 없음.
#    팀 규칙 표 조회가 실패한 실행은 팀 규칙 행을 쓰지 않았으므로 팀 등급을 공통값으로(규칙 없이) 계산한다.
#  · 감시: heartbeat last_crawl_run 메모 끝 ' team=긴급N/보통M/오류K'(audience_note), 단위 줄·합계 줄에 'AI N회'(메모 적중 제외).
#  · fail-open: 어떤 예외도 수집·공통 알림·즉시 배달·문장 판정·heartbeat를 막지 않는다(run_audience_alerts가 삼킨다).
# ═══════════════════════════════════════════════════════

ALERT_CHANNELS = ('긴급', '보통')
ALERT_WINDOW_DAYS = 3                  # 비교군 창 — 공통 억제와 같다
ALERT_ID_CHUNK = 100                   # news_id in_ 조회 묶음(uuid 100개 ≈ 3.7KB 주소)
ALERT_LOG_CHUNK = 500
ALERT_MAX_ROWS = 1000                  # PostgREST 요청당 상한 — in_ 두 개를 곱한 조회는 묶음 크기를 이것으로 나눠 잡는다(#233)
LATE_COLLECT_MAX_GAP_MIN = 15          # 수집 경로 판정 행 = requested_by null + (판정 행 created_at − 기사 created_at) ≤ 이 분
ALERT_GROUP_TIMEOUT_S = 20             # 받는 단위 계산의 사건 묶기 호출 제한 — 공통 경로는 종전 그대로(인자 없음)
ALERT_AI_BUDGET_S = 45           # 채널 묶음(예: collect 긴급) 전체의 사건 묶기 AI 시간 예산 — 넘으면 남은 단위는 AI 없이(공통 즉시 배달 지연 상한)
ALERT_GROUP_RETRIES = 1
_ALERT_CMP = {'긴급': ('긴급',), '보통': ('긴급', '보통')}          # 채널별 비교군 등급(B-1)
_ALERT_WINDOW_COLS = 'id,title,url,created_at,urgency,event,screen_text'      # event·screen_text = 재보도 대조의 요지·요약(#263)
_ALERT_LATE_COLS = 'id,title,url,source,tags,urgency,published_at,origin,created_at,event,screen_text'
_ALERT_STRIP = ('_related', '_remind', '_label')      # 공통 포장이 제자리에 쓴 표시 — 단위 계산 전에 떼어 낸다
_LEVEL_RANK = {lv: i for i, lv in enumerate(urgency_rules.LEVELS)}
_C_UNIT = {'kind': 'c', 'team_ids': [], 'channels': ['보통']}
# 'collect' 준비 결과(후보·단위·팀 행·비교군 창·기록 확인) — main이 긴급 채널 → 즉시 배달 → 보통 채널로 나눠 부르므로 같은
# 실행 안에서 다시 쓴다. _AUD_STATS = 이번 실행 합계(heartbeat 메모 꼬리 audience_note). main 시작 때 _reset_audience_state.
_AUD_CTX: dict = {}
_AUD_STATS: dict = {'units': 0, '긴급': 0, '보통': 0, '오류': 0, 'ai': 0}


class _AudSkip(RuntimeError):
    """이미 로그를 찍고 오류로 센 조회 실패 때문에 그 단위를 계산할 수 없다(대체·건너뜀만, 오류 수는 다시 세지 않는다)."""


def _reset_audience_state() -> None:
    _GROUP_MEMO.clear()
    _MATCH_MEMO.clear()
    _FULL_BODIES.clear()                 # 요약 줄(#298) — 전문·요약·실패 수도 한 실행 안에서만
    _SUMMARY_MEMO.clear()
    _SUMMARY_FAILS[0] = 0
    _AUD_CTX.clear()
    _AUD_STATS.update({'units': 0, '긴급': 0, '보통': 0, '오류': 0, 'ai': 0})
    _TEAM_NEWS['settings'] = None        # 팀 설정 사본(#342)도 한 실행 안에서만
    _TEAM_NEWS['names'] = {}
    _TEAM_NEWS['settings_failed'] = False
    _TEAM_NEWS['common_known'] = []
    _TEAM_NEWS['common_known_titles'] = []
    _TEAM_NEWS['copied_teams'] = set()
    _TEAMONLY_STATS.clear()


def audience_note() -> str:
    """heartbeat 메모(last_crawl_run) 꼬리 — ' team=긴급N/보통M/오류K'(이번 실행 큐에 넣은 팀·보통 행, 팀 경로 오류 수).
    받는 단위도 오류도 없으면 ''(메모는 종전 그대로). 오류가 있으면 끝에 ' fail=K'를 더 붙인다 — watchdog_scan(3시간마다)의
    실패 정규식 '(fail|failed)=[1-9]'가 잡아 운영자 봇 경보가 간다(운영자 결정 09-27 「경보 받기」). 팀 구독자만 조용히 끊기는
    것을 알리려는 것이고, 한 번 났다가 다음 실행에서 사라진 오류는 그 시각 메모에 없으므로 경보가 가지 않는다."""
    s = _AUD_STATS
    if not s.get('units') and not s.get('오류'):
        return ''
    k = s.get('오류', 0)
    return f" team=긴급{s.get('긴급', 0)}/보통{s.get('보통', 0)}/오류{k}" + (f' fail={k}' if k else '')


# ═══════════════════════════════════════════════════════
#  팀 전용 수집·팀만 받기(own 모드)·매체 조건 (#342, 2026-12-07 — 설계 local_docs/마케팅전략팀_설계_261207.md,
#  ⚠️ Fable 재검토 대상)
#  · 설정은 표 team_news_settings(service_role 전용, 팀당 한 행)에만 — 실행당 한 번 읽어(load_team_news_settings) 복원·collect·
#    late·팀 전용 경로가 같은 사본을 쓴다. 읽기 실패 = 그 실행 전체가 빈 설정(모든 팀이 종전 동작, 팀 전용 수집 없음) + 오류 수 +1.
#    설정 행이 없는 팀은 결과가 종전과 바이트 단위로 같다(V1 — tests/test_team_news.py).
#  · 등급은 _unit_level_x 한 곳(호출처: 복원·비교군·후보) — 팀 단위 't'만: 매체 조건(source_oids)에 안 맞으면 '참고',
#    own 모드면 공용 매처의 mode 함수(urgency_rules.alert_team_level_mode / team_view_level_mode). 계산 규칙은 매처 파일에만(#250).
#  · 팀 전용 기사(news_feed.origin='team')는 그 팀 't' 단위 계산에만 들어간다 — 'collect' 후보가 아니고(I1: 공통 선별을
#    거치지 않은 기사는 AI 참 판정 없이 누구에게도 안 간다), 'late' 후보·비교군은 그 팀 't' 단위에서만. RLS(news_feed_sel)가
#    브라우저 경로를 막고(I2), 30분 지난 기사만 저장해 공통 수집을 가로채지 않는다(I3).
#  · 로그(Actions 로그는 공개)에는 건수만 — 검색어·제목·팀 낱말을 찍지 않는다.
# ═══════════════════════════════════════════════════════
TEAM_ONLY_BUDGET_S = 60          # 팀 전용 경로 전체 시간 예산 — 넘으면 남은 것은 다음 실행(같은 기사가 24시간 검색에 남는다)
TEAM_ONLY_TERMS_PER_TEAM = 20    # 팀당 검색어 상한
TEAM_ONLY_TERMS_TOTAL = 30       # 전 팀 합 검색어 상한(네이버 하루 한도 25,000 — 공통 55개 × 144 ≈ 7,900과 합쳐)
TEAM_ONLY_RUN_MAX = 30           # 실행당 팀 전용 저장 상한(전 팀 합)
TEAM_ONLY_DAY_MAX = 150          # 팀당 하루(KST) 팀 전용 저장 상한 — 넘으면 저장하지 않고 운영자 봇 하루 한 줄
TEAM_ONLY_MIN_AGE_MIN = 30       # 발행 뒤 이만큼 지난 기사만(I3 — 공통 실행 세 번이 먼저 판정할 시간)
TEAM_ONLY_MAX_AGE_H = 24         # 발행 24시간 안 기사만
TEAM_SNIPPET_MAX = 600           # 「팀 요약」 길이(검색어들이 준 네이버 요약을 이어 붙인 글) — screen_text에 저장
TEAM_CAND_KEEP_DAYS = 30         # team_candidate_log 보관(측정용)
_TEAM_SETTINGS_COLS = 'team_id,mode,source_oids,search_terms,gate_rule_ids,ops_echo_until,sample_words,sample_per_day'
_TEAM_ONLY_CAP_MARK = 'team_only_cap_alerted'      # app_config — 상한 알림을 보낸 날 'YYYY-MM-DD'(KST)
_TEAM_GATE0_MARK = 'team_gate0_alerted'            # app_config — 「관문 규칙 없음」 알림을 보낸 날(채점화면 §6)
TEAM_SAMPLE_RUN_MAX = 5          # 실행당 표본 저장 상한(채점화면 §4)
TEAM_SAMPLE_MIN_AGE_H = 24       # 표본 = 후보 기록에서 처음 본 지 24~72시간(공통 경로가 먼저 판정할 시간 — 가로챔 방지)
TEAM_SAMPLE_MAX_AGE_H = 72
TEAM_CATCHUP_RUN_MAX = 20        # 팀 전용 따라잡기 실행당 대기 행 상한(채점화면 §6)
# 이번 실행의 설정 사본 {team_id: 설정}(None = 아직 안 읽음)·팀 이름 메모·설정 읽기 실패 표시(「행 없음」과 구분 — 채점화면 §3)·
# 공통 경로가 「이미 있음」으로 버린 후보 url(teamdup, §4)·이번 실행에 적용 복사가 있었던 팀(좁힌 적용 뒤 다시 쓰기, §6)
_TEAM_NEWS: dict = {'settings': None, 'names': {}, 'settings_failed': False, 'common_known': [], 'common_known_titles': [],
                    'copied_teams': set()}
_TEAMONLY_STATS: dict = {}                         # 이번 실행 팀 전용 경로 합계(heartbeat 꼬리 teamonly_note)


def _str_list(v) -> list:
    """text[] 칸 → 앞뒤 공백을 뺀 비어 있지 않은 글자 목록(순서 유지, 중복 제거). 배열이 아니면 []."""
    if not isinstance(v, (list, tuple)):
        return []
    return list(dict.fromkeys(x.strip() for x in v if isinstance(x, str) and x.strip()))


def load_team_news_settings() -> dict:
    """팀 설정 {team_id: {'mode', 'source_oids', 'search_terms', 'gate_rule_ids', 'ops_echo_until'}} — 실행당 한 번(재시도).
    실패하면 그 실행 전체가 {}(모든 팀이 종전 동작·팀 전용 수집 없음)이고 오류 수 +1(heartbeat ' fail=K' → 워치독 경보).
    mode는 'own'만 뜻이 있다(그 밖은 'follow'). source_oids가 비면 None(매체 조건 없음)."""
    if _TEAM_NEWS['settings'] is not None:
        return _TEAM_NEWS['settings']
    out = {}
    try:
        data = _db_retry(lambda: sb.table('team_news_settings').select(_TEAM_SETTINGS_COLS).execute(),
                         'team_news_settings').data or []
        for r in data:
            if r.get('team_id') is None:
                continue
            out[int(r['team_id'])] = {
                'mode': 'own' if r.get('mode') == 'own' else 'follow',
                'source_oids': _str_list(r.get('source_oids')) or None,
                'search_terms': _str_list(r.get('search_terms')),
                'gate_rule_ids': _str_list(r.get('gate_rule_ids')),
                'ops_echo_until': r.get('ops_echo_until'),
                'sample_words': _str_list(r.get('sample_words')),          # 표본 낱말(채점화면 §4) — 로그에 찍지 않는다
                'sample_per_day': max(0, min(20, _as_int(r.get('sample_per_day')))),
            }
        if out:
            print(f'[팀 설정] {len(out)}팀(own {sum(1 for s in out.values() if s["mode"] == "own")}·매체 조건 '
                  f'{sum(1 for s in out.values() if s["source_oids"])}·팀 전용 수집 '
                  f'{sum(1 for s in out.values() if s["search_terms"])})')
    except Exception as e:
        out = {}
        _TEAM_NEWS['settings_failed'] = True     # 채점 세트 만들기·적용 복사는 이 실행에서 미룬다(설정 없는 팀 꼴로 열지 않음, 채점화면 §3)
        _AUD_STATS['오류'] += 1
        print(f'[팀 설정] 조회 실패 — 이번 실행은 모든 팀이 종전 동작(팀 전용 수집 없음): {str(e)[:80]}')
    _TEAM_NEWS['settings'] = out
    return out


def _team_setting(team_id):
    """이번 실행 사본의 그 팀 설정(없으면 None). 사본을 아직 안 읽었으면 None — 부르는 쪽이 먼저 load_team_news_settings()."""
    return (_TEAM_NEWS['settings'] or {}).get(team_id)


def _team_of_unit(unit: dict):
    return unit['team_ids'][0] if unit.get('kind') == 't' and unit.get('team_ids') else None


def _is_own_unit(unit: dict) -> bool:
    st = _team_setting(_team_of_unit(unit))
    return bool(st and st.get('mode') == 'own')


def _no_common_copy(unit: dict) -> bool:
    """공통 결과를 그대로 복사하면 안 되는 단위 — own 모드이거나 매체 조건이 있는 팀 단위(공통 결과에는 그 팀이 고른 '안 받음'이
    빠져 있다). 이 단위는 'collect' 복사 지름길(_aud_same_inputs)과 조회 실패 때의 '[대체]'를 쓰지 않는다(설계 §4-2 ⑥)."""
    st = _team_setting(_team_of_unit(unit))
    return bool(st and (st.get('mode') == 'own' or st.get('source_oids')))


def _unit_level_x(unit: dict, common, rows_by_team, rules_by_id, url, alert: bool = True) -> tuple:
    """_unit_level + 팀 설정(#342, 설계 §4-2 ②) — 등급 계산은 이 함수 하나로(복원·비교군·후보). 팀 단위('t')이고 그 팀 설정이
    있을 때만 달라진다: 매체 조건(source_oids)에 안 맞는 url → '참고' / own 모드 → 공용 매처의 mode 함수(alert = 알림 등급,
    아니면 비교군 = 화면 등급). 그 밖(설정 없음·공통·실장 단위)은 _unit_level 그대로."""
    tid = _team_of_unit(unit)
    st = _team_setting(tid) if tid is not None else None
    if st:
        if st.get('source_oids') and not urgency_rules.source_allowed(url, st['source_oids']):
            return '참고', [tid]
        if st.get('mode') == 'own':
            row = (rows_by_team or {}).get(tid)
            fn = urgency_rules.alert_team_level_mode if alert else urgency_rules.team_view_level_mode
            return fn(common, row, rules_by_id, 'own'), [tid]
    return _unit_level(unit, common, rows_by_team, rules_by_id, alert=alert)


def _team_name_memo(team_id) -> str:
    """운영자 봇 줄용 팀 이름(실행당 메모, 조회 실패면 '팀 <id>'). 위쪽 _team_name(판정 비용 알림용)과 이름을 겹치지 않는다."""
    names = _TEAM_NEWS['names']
    if team_id not in names:
        try:
            r = sb.table('teams').select('name').eq('id', team_id).limit(1).execute().data or []
            names[team_id] = (r[0].get('name') if r else '') or f'팀 {team_id}'
        except Exception:
            names[team_id] = f'팀 {team_id}'
    return names[team_id]


def _team_only_echo(unit: dict, items: list) -> None:
    """설계 §4-2 ⑨ — 팀 전용 기사가 그 팀 큐에 들어가면 운영자 봇에 「📣 팀 전용 알림(<팀 이름>): <제목>」(설정 ops_echo_until까지).
    운영자도 대시보드에서 팀 전용 기사를 못 보므로(RLS) 이 줄로 본다. 실패는 삼킨다."""
    tid = _team_of_unit(unit)
    team_items = [it for it in items or [] if it.get('origin') == 'team']
    if tid is None or not team_items:
        return
    until = _parse_ts((_team_setting(tid) or {}).get('ops_echo_until'))
    if until is None or until < datetime.now(timezone.utc):
        return
    try:
        name = _team_name_memo(tid)
        notify.send_telegram('\n'.join(f'📣 팀 전용 알림({name}): {it.get("title", "")}' for it in team_items),
                             chat_id=TELEGRAM_CHAT_ID, disable_web_page_preview=True)
    except Exception as e:
        print(f'[팀 전용] 운영자 봇 줄 실패(무시): {str(e)[:80]}')


def _team_snippet(snips) -> str:
    """「팀 요약」(설계 §2-1 ⑤) — 한 기사에 팀 검색어들이 준 네이버 요약을 처음 본 순서로, 같은 글은 한 번만, 공백 하나로 이어
    TEAM_SNIPPET_MAX자에서 자른 글. 관문 낱말 확인(T3)·저장(screen_text, T6)·탐침 도구가 모두 이 함수로 만든다."""
    seen, out = set(), []
    for s in snips or []:
        s = _ws(s)
        if s and s not in seen:
            seen.add(s)
            out.append(s)
    return ' '.join(out)[:TEAM_SNIPPET_MAX]


def _team_naver_search(term: str, display: int = 30, start: int = 1) -> list:
    """네이버 뉴스 검색 최신 30건(sort=date) → [{'title','url','source','published_at','snippet'}]. 실패는 raise(검색어 단위로
    건너뛴다). url·source 고르는 규칙은 crawl_naver_news와 같다(n.news.naver.com 우선). display·start는 탐침 도구
    (tools_team_collect_probe.py — 7일치를 넘겨 보는 검색어 등록 조건)만 바꾼다 — 운영은 기본값(최신 30건)."""
    res = requests.get('https://openapi.naver.com/v1/search/news.json',
                       headers={'X-Naver-Client-Id': NAVER_CLIENT_ID, 'X-Naver-Client-Secret': NAVER_CLIENT_SECRET},
                       params={'query': term, 'display': display, 'start': start, 'sort': 'date'}, timeout=10)
    res.raise_for_status()
    out = []
    for art in (res.json() or {}).get('items', []):
        naver_link = art.get('link', '') or ''
        origin = art.get('originallink', '') or ''
        out.append({'title': _strip_html_tags(art.get('title', '')),
                    'url': naver_link if 'naver.com' in naver_link else (origin or naver_link),
                    'source': _domain_source(origin or naver_link),
                    'published_at': _naver_pubdate_to_iso(art.get('pubDate', '')),
                    'snippet': _strip_html_tags(art.get('description', ''))})
    return out


def team_only_candidates(raw_by_term: list, oids, now=None, max_age_h=None) -> list:
    """T2(AI 0) — 검색어별 결과 목록들 → 후보 [{'title','url','source','published_at','oid','snips'}](처음 본 순서).
    제목 8자↑ · is_sports_noise 아님 · 매체 조건(source_allowed — 번호를 못 읽으면 버림) · 발행 30분 지남 ∧ 24시간 안 →
    같은 url은 요약을 모으고 → (매체 거름 **뒤에**) 같은 제목은 처음 것만. 탐침 도구가 같은 함수를 쓴다.
    max_age_h는 탐침의 지난 N일 목록 시험만 넘긴다(운영은 기본값 TEAM_ONLY_MAX_AGE_H)."""
    now = now or datetime.now(KST)
    max_age = timedelta(hours=TEAM_ONLY_MAX_AGE_H if max_age_h is None else max_age_h)
    by_url = {}
    for arts in raw_by_term or []:
        for a in arts or []:
            title, url = a.get('title') or '', a.get('url') or ''
            if len(title) < 8 or not url or is_sports_noise(title, url):
                continue
            if not urgency_rules.source_allowed(url, oids):
                continue
            pub = _parse_ts(a.get('published_at'))
            if pub is None:
                continue
            age = now - pub
            if age < timedelta(minutes=TEAM_ONLY_MIN_AGE_MIN) or age > max_age:
                continue
            c = by_url.get(url)
            if c is None:
                c = by_url[url] = {'title': title, 'url': url, 'source': a.get('source') or '',
                                   'published_at': a.get('published_at'), 'oid': urgency_rules.press_oid(url),
                                   'snips': []}
            c['snips'].append(a.get('snippet') or '')
    out, titles = [], set()
    for c in by_url.values():
        if c['title'] in titles:
            continue
        titles.add(c['title'])
        out.append(c)
    return out


def team_gate_rules(team_id, setting: dict) -> list:
    """관문 규칙(설계 §2-1 ②) — 설정 gate_rule_ids 중 이번 실행에 켜져 있고(형식 검사 통과) 그 팀 것이며 문장 조건이 있는 규칙
    (설정에 적힌 순서). 규칙 표 조회가 실패한 실행이면 [](저장하지 않는다)."""
    valid = {r.get('id'): r for r in load_team_urgency_rules().get(team_id) or []}
    out = []
    for rid in (setting or {}).get('gate_rule_ids') or []:
        r = valid.get(rid)
        if r is not None and r.get('team_id') == team_id and urgency_rules.has_sentence(r):
            out.append(r)
    return out


def team_gate_hits(gates: list, title: str, snippet: str) -> list:
    """T3 — 그 기사(제목 + 팀 요약)에 낱말이 걸린 관문 규칙들. 낱말 대조 글은 판정 단계와 같은 rule_input_text(screen_text, None)."""
    text = urgency_rules.rule_input_text(snippet, None) or ''
    return [g for g in gates if urgency_rules.match_urgency_rules([g], title, text)]


def _team_only_day_count(team_id) -> int:
    """오늘(KST) 그 팀의 팀 전용 저장 수 — team_candidate_log saved=true ∧ seen_at ≥ 오늘 0시(처음 본 날로 센다 — 낱말을 더한 뒤
    며칠 전에 처음 본 기사가 저장되면 그날 몫에 안 들어간다, 상한 용도라 받아들임). 실패는 raise."""
    start = datetime.now(KST).replace(hour=0, minute=0, second=0, microsecond=0).astimezone(timezone.utc).isoformat()
    data = _db_retry(lambda: sb.table('team_candidate_log').select('url').eq('team_id', team_id).eq('saved', True)
                     .gte('seen_at', start).limit(TEAM_ONLY_DAY_MAX + 1).execute(), 'team_candidate_log').data or []
    return len(data)


def _team_only_cap_alert(n_teams: int) -> None:
    """상한에 걸려 저장하지 않은 기사가 있으면 운영자 봇 하루 한 줄(보낸 뒤에만 app_config 표시). 실패는 삼킨다."""
    try:
        today = datetime.now(KST).strftime('%Y-%m-%d')
        mk = sb.table('app_config').select('value').eq('key', _TEAM_ONLY_CAP_MARK).execute().data or []
        if mk and str(mk[0].get('value') or '') == today:
            return
        ok = notify.send_telegram(f'⚠️ 팀 전용 수집 — 저장 상한(실행당 {TEAM_ONLY_RUN_MAX}건·팀당 하루 {TEAM_ONLY_DAY_MAX}건)에 '
                                  f'걸려 오늘 저장하지 않은 기사가 있습니다({n_teams}팀). 관문 낱말이 너무 넓은지 확인해 주세요.',
                                  chat_id=TELEGRAM_CHAT_ID)
        if ok:
            _db_retry(lambda: sb.table('app_config').upsert({'key': _TEAM_ONLY_CAP_MARK, 'value': today},
                                                            on_conflict='key').execute(), 'app_config')
    except Exception as e:
        print(f'[팀 전용] 상한 알림 실패(무시): {str(e)[:80]}')


def _once_a_day(mark_key: str, text: str) -> bool:
    """운영자 봇 하루(KST) 한 번 — app_config[mark_key]에 보낸 날 'YYYY-MM-DD'(보낸 뒤에만 표시). 실패는 삼킨다.
    app_config는 anon이 읽으므로 표시에는 날짜만 둔다(제목·url 금지)."""
    try:
        today = datetime.now(KST).strftime('%Y-%m-%d')
        mk = sb.table('app_config').select('value').eq('key', mark_key).execute().data or []
        if mk and str(mk[0].get('value') or '') == today:
            return False
        ok = notify.send_telegram(text, chat_id=TELEGRAM_CHAT_ID, disable_web_page_preview=True)
        if ok:
            _db_retry(lambda: sb.table('app_config').upsert({'key': mark_key, 'value': today}, on_conflict='key').execute(),
                      'app_config')
        return bool(ok)
    except Exception as e:
        print(f'[팀 전용] 운영자 봇 줄 실패(무시): {str(e)[:80]}')
        return False


def _team_fill_saved(team_id, urls: list) -> None:
    """저장 표시 메우기(채점화면 §4 B15) — T4에서 「이미 있는 url」인데 그 행이 팀 전용(origin='team')이면 후보 기록의 saved를
    true로(앞 실행에서 표시 갱신이 실패한 행 — 세트 풀은 saved에 기대지 않지만 하루 상한 셈과 표본 대상이 이 표시를 본다). 실패는 삼킨다."""
    try:
        mine = []
        for part in _chunks(sorted(set(urls)), 50):
            data = sb.table('news_feed').select('url').eq('origin', 'team').in_('url', part).execute().data or []
            mine += [r.get('url') for r in data if r.get('url')]
        if mine:
            sb.table('team_candidate_log').update({'saved': True}).eq('team_id', team_id).eq('saved', False) \
                .in_('url', mine).execute()
    except Exception as e:
        print(f'[팀 전용] 팀 {team_id} 저장 표시 메우기 실패(무시): {str(e)[:80]}')


def _team_known_filter(team_id, cands: list, oids) -> list:
    """T4 — 이미 있는 기사(url·제목, 지운 기사 포함 — 설계 §2-3)를 뺀 후보. 관문 적중분·표본이 같이 쓴다."""
    ku, kt = news_known.known_or_full(sb, cands, include_deleted=True, label='팀 전용')
    known = [c['url'] for c in cands if c['url'] in ku]
    if known:
        _team_fill_saved(team_id, known)
    cands = [c for c in cands if c['url'] not in ku]
    same_title = sorted({c['title'] for c in cands if c['title'] in kt})
    if same_title:
        live, deleted = news_known.title_matches(sb, same_title)
        keep = []
        for c in cands:
            if c['title'] not in kt:
                keep.append(c)
            elif c['title'] in deleted:
                continue                         # 운영자가 지운 기사와 같은 제목 — 공통과 같은 규칙
            elif any(urgency_rules.source_allowed(u, oids) for u in live.get(c['title'], [])):
                continue                         # 그 기존 행으로 팀이 받는다(공통 행이면 팀 규칙이 이미 걸렸다)
            else:
                keep.append(c)                   # 17곳 밖 매체가 먼저 받아 쓴 기사의 17곳 원문을 살린다
        cands = keep
    return cands


def _team_body(c: dict):
    """T5 — 본문(저장은 BODY_STORE_MAX, 전문 앞부분은 _FULL_BODIES — 요약 줄 #298). 100자 미만·실패는 None."""
    try:
        full, _adate = fetch_article_body(c['url'], c.get('source') or '')
        body = (full or '')[:BODY_STORE_MAX]
        if body and len(body.strip()) >= 100:
            _FULL_BODIES[c['url']] = full[:news_summary.SUMMARY_INPUT_MAX]
            return body
    except Exception:
        pass                                     # 본문 없이 저장 — 판정은 본문 대기(wait_body) 뒤 요약으로
    return None


def _team_news_row(c: dict, content, now_iso: str) -> dict:
    """T6 행 — ★ 모든 행의 키 집합 동일(#82) ★ (origin 'team', 공통 판정 없음 → urgency '참고', screen_text = 팀 요약)."""
    return {'title': c['title'], 'source': c.get('source') or '', 'category': detect_category(c['title']), 'url': c['url'],
            'is_read': False, 'published_at': c['published_at'], 'content': content,
            'content_fetched_at': now_iso, 'origin': 'team', 'urgency': '참고', 'screen_text': c['snippet']}


def _team_only_pool(team_id, since_iso: str) -> list:
    """그 팀의 팀 전용 행(채점화면 §3-2) — news_feed origin='team' · since 이후 행 중 url이 그 팀 team_candidate_log(같은 기간,
    saved 여부 무관)에 있는 것. saved 표시 하나에 기대지 않고(갱신 실패 행이 고아가 된다), url 목록으로 news_feed를 조회하지 않으며
    (요청 길이), 판정 행으로 잇지 않는다(다른 팀 규칙의 행이 붙을 수 있다). 칸 = _GRADING_POOL_COLS. 실패는 raise."""
    urls = {r.get('url') for r in _page_all(lambda lo, hi: sb.table('team_candidate_log').select('url')
                                            .eq('team_id', team_id).gte('seen_at', since_iso).order('url').range(lo, hi))}
    if not urls:
        return []
    rows = _page_all(lambda lo, hi: sb.table('news_feed').select(_GRADING_POOL_COLS).eq('origin', 'team')
                     .gte('created_at', since_iso).order('id').range(lo, hi))
    return [n for n in rows if n.get('url') in urls]


def team_sample_candidates(rows: list, words, now, min_age_h=TEAM_SAMPLE_MIN_AGE_H, max_age_h=TEAM_SAMPLE_MAX_AGE_H,
                           ts_key: str = 'seen_at') -> list:
    """표본 대상(채점화면 §4, AI 0) — 후보 기록 행 중 관문 미적중 ∧ 저장 안 됨 ∧ 표본 길로 손댄 적 없음 ∧ ts_key가 min_age_h ~
    max_age_h 전(None = 상한 없음) ∧ 제목 + 요약에 표본 낱말 하나라도 부분 일치(매처의 낱말 일치와 같은 NFC 정규화).
    순서 = url md5 오름차순(검색어·최신순으로 쏠리지 않고 실행마다 같다)."""
    ws = [unicodedata.normalize('NFC', w) for w in words or () if isinstance(w, str) and w.strip()]
    if not ws:
        return []
    out = []
    for r in rows or []:
        if r.get('gate_hit') or r.get('saved') or r.get('sample_tried_at') or not r.get('url'):
            continue
        ts = _parse_ts(r.get(ts_key))
        if ts is None:
            continue
        age = now - ts
        if age < timedelta(hours=min_age_h) or (max_age_h is not None and age > timedelta(hours=max_age_h)):
            continue
        text = urgency_rules.normalize_text(r.get('title'), r.get('snippet'))
        if any(w in text for w in ws):
            out.append(r)
    out.sort(key=lambda r: hashlib.md5(r['url'].encode('utf-8')).hexdigest())
    return out


_TEAM_CAND_COLS = 'url,title,snippet,oid,published_at,seen_at,gate_hit,saved,sample_tried_at,source'


def _team_sample_today(team_id) -> int:
    """오늘(KST) 표본으로 저장한 수 — sample_tried_at이 오늘이고 saved(채점화면 §4 B14: seen_at·gate_hit으로 세지 않는다). 실패는 raise."""
    start = datetime.now(KST).replace(hour=0, minute=0, second=0, microsecond=0).astimezone(timezone.utc).isoformat()
    data = _db_retry(lambda: sb.table('team_candidate_log').select('url').eq('team_id', team_id).eq('saved', True)
                     .gte('sample_tried_at', start).limit(50).execute(), 'team_candidate_log').data or []
    return len(data)


def _team_sample_one(team_id, setting: dict, *, room: int, t0=None, now=None, rows=None, run_max: int = TEAM_SAMPLE_RUN_MAX,
                     ts_key: str = 'seen_at', max_age_h=TEAM_SAMPLE_MAX_AGE_H) -> dict:
    """표본 저장(채점화면 §4) — 관문엔 안 걸렸지만 표본 낱말에 걸린 후보를 **후보 기록에서, 처음 본 지 24~72시간 지난 것만** 하루
    sample_per_day건까지 판정 행 없이 저장(세트의 「주제 근처」 갈래). 후보마다 sample_tried_at을 먼저 찍고 → T4 → 본문 200자
    (team_grading.BODY_MIN) 미만이면 저장 안 함 → T6 같은 꼴 행 → **T7 없음** → saved. 알림·팀 행·판정 행 없음(I6).
    rows = 백필이 넘기는 이번 백필 후보 기록 행(ts_key 'published_at', 상한 없음 — 「발행 24시간 지남 ∧ 이번 백필이 넣은 후보」).
    반환 {'saved', 'short', 'tried'} — 건수만."""
    st = {'saved': 0, 'short': 0, 'tried': 0}
    per_day, words = int(setting.get('sample_per_day') or 0), setting.get('sample_words') or []
    if per_day <= 0 or not words or room <= 0:
        return st
    allow = min(per_day - _team_sample_today(team_id), run_max, room)
    if allow <= 0:
        return st
    now = now or datetime.now(timezone.utc)
    if rows is None:
        lo = (now - timedelta(hours=max_age_h)).isoformat()
        hi = (now - timedelta(hours=TEAM_SAMPLE_MIN_AGE_H)).isoformat()
        rows = _db_retry(lambda: sb.table('team_candidate_log').select(_TEAM_CAND_COLS).eq('team_id', team_id)
                         .eq('gate_hit', False).eq('saved', False).is_('sample_tried_at', 'null')
                         .gte('seen_at', lo).lte('seen_at', hi).limit(1000).execute(), 'team_candidate_log').data or []
    cands = team_sample_candidates(rows, words, now, max_age_h=max_age_h, ts_key=ts_key)
    oids = setting.get('source_oids')
    now_iso = datetime.now(KST).isoformat()
    for r in cands:
        if st['saved'] >= allow or st['tried'] >= 2 * run_max:
            break
        if t0 is not None and time.monotonic() - t0 > TEAM_ONLY_BUDGET_S:
            break
        url = r['url']
        try:                                     # 먼저 찍는다 — 본문 미달·실패도 다시 고르지 않는다
            _db_retry(lambda: sb.table('team_candidate_log').update({'sample_tried_at': datetime.now(timezone.utc).isoformat()})
                      .eq('team_id', team_id).eq('url', url).execute(), 'team_candidate_log')
        except Exception as e:
            print(f'[팀 전용] 팀 {team_id} 표본 표시 실패(건너뜀): {str(e)[:80]}')
            continue
        st['tried'] += 1
        src = r.get('source') or _domain_source(url)      # 후보 기록의 매체 이름(F4) — 옛 행(칸 없음)은 주소로
        c = {'title': r.get('title') or '', 'url': url, 'source': '네이버뉴스' if src == 'naver' else src,
             'published_at': r.get('published_at'), 'snippet': r.get('snippet') or ''}
        if not c['title'] or not _team_known_filter(team_id, [c], oids):
            continue
        body = _team_body(c)
        time.sleep(1)
        if not body or len(body.strip()) < team_grading.BODY_MIN:
            st['short'] += 1                     # 세트가 뽑을 수 없는 행에 하루 몫을 쓰지 않는다
            continue
        ins = _db_retry(lambda: sb.table('news_feed').upsert([_team_news_row(c, body, now_iso)], on_conflict='url',
                                                             ignore_duplicates=True).execute(), 'news_feed').data or []
        if not any(isinstance(x, dict) and x.get('id') for x in ins):
            continue                             # 동시 실행이 먼저 넣음
        st['saved'] += 1
        try:
            _db_retry(lambda: sb.table('team_candidate_log').update({'saved': True}).eq('team_id', team_id)
                      .eq('url', url).execute(), 'team_candidate_log')
        except Exception as e:
            print(f'[팀 전용] 팀 {team_id} 표본 저장 표시 실패(다음 T4가 메움): {str(e)[:80]}')
    return st


def _team_only_catchup(settings: dict) -> int:
    """팀 전용 따라잡기(채점화면 §6) — 설정 팀마다 그 팀 팀 전용 행(§3-2와 같은 이음, 30일) 중 **지금 관문 규칙 낱말에 걸리는데 그
    규칙 지금 판의 판정 행이 없는 것**에 대기 행(requested_by = SENTENCE_REQUEUE_BY — 알림 후보 아님, I6)을 넣는다(전 팀 합
    실행당 ≤TEAM_CATCHUP_RUN_MAX, 본문 없으면 넣지 않음). 낱말만 고친 적용(브라우저 재적용은 팀 전용 행을 못 본다)과 표본 행이 새
    낱말에 걸리게 된 경우를 메운다. 이번 실행에 적용 복사가 있었던 팀은 팀 전용 행 전체에 _rewrite_team_rows를 한 번(낱말을 좁힌
    적용 — 더는 안 걸리는 행의 팀 행이 남지 않게). 반환 = 넣은 대기 행 수. 실패는 raise(부르는 쪽이 삼킨다)."""
    team_rules = load_team_urgency_rules()
    if _TEAM_RULES_ENABLED is None:
        return 0
    since = (datetime.now(timezone.utc) - timedelta(days=GRADING_POOL_DAYS)).isoformat()
    total = 0
    for tid in sorted(settings):
        s = settings[tid]
        copied = tid in _TEAM_NEWS['copied_teams']
        gates = team_gate_rules(tid, s)
        if not copied and not (gates and s.get('search_terms')):
            continue
        pool = _team_only_pool(tid, since)
        if not pool:
            continue
        if copied:
            ins, upd, dels = _rewrite_team_rows({tid: {n['id'] for n in pool}}, {n['id']: n for n in pool}, team_rules)
            print(f'[팀 전용] 팀 {tid} 적용 뒤 팀 전용 행 다시 쓰기 — 팀 행 +{ins}/~{upd}/-{dels}')
        room = TEAM_CATCHUP_RUN_MAX - total
        if room <= 0 or not gates:
            continue
        hits = {}
        for n in pool:
            text = urgency_rules.rule_input_text(n.get('screen_text'), n.get('summary')) or ''
            for g in gates:
                if urgency_rules.match_urgency_rules([g], n.get('title') or '', text):
                    hits.setdefault(n['id'], []).append(g)
        if not hits:
            continue
        have = set()
        for part in _chunks(sorted(hits), SENTENCE_ID_CHUNK):
            for v in sb.table('urgency_rule_verdicts').select('rule_id,sentence_rev,news_id') \
                    .in_('rule_id', [g['id'] for g in gates]).in_('news_id', part).execute().data or []:
                have.add((v.get('rule_id'), _as_int(v.get('sentence_rev')), v.get('news_id')))
        need = [(g, nid) for nid in sorted(hits) for g in hits[nid] if (g['id'], _rev_of(g), nid) not in have][:room]
        if not need:
            continue
        bodies = _fetch_news([nid for _, nid in need], 'id,content')
        rows = [dict(_verdict_row(g['id'], _rev_of(g), tid, 'pending'), news_id=nid, requested_by=SENTENCE_REQUEUE_BY)
                for g, nid in need if _sentence_body((bodies.get(nid) or {}).get('content'))]
        saved, err = _upsert_rows('urgency_rule_verdicts', rows, SENTENCE_CHUNK,
                                  on_conflict='rule_id,sentence_rev,news_id', ignore_duplicates=True)
        if err:
            print(f'[팀 전용] 팀 {tid} 따라잡기 대기 행 일부 실패(무시 — 다음 실행): {err}')
        total += len(saved)
    return total


def _team_dup_check() -> int:
    """가로챔(채점화면 §4·§12 F1·F2) — 공통 경로가 이번 실행에 「이미 있음」으로 버린 후보 중 news_feed에 origin='team'으로 있는 것
    (url 일치 **또는 제목 일치** — save_new_items는 제목이 같아도 버린다). 찾은 팀 전용 행의 url마다 team_candidate_log.common_dup_at을
    **처음 한 번만** 찍고(이미 찍힌 행은 그대로), **이번에 새로 찍힌 것만** 운영자 봇에 제목 목록(같은 url은 다시 안 감 — 하루 한 번
    제한 없음). W1 점검 = 그 칸이 찬 행 수. 반환 = 이번에 새로 찍힌 url 수(heartbeat teamdup=). **로그에는 건수만**(Actions 로그는
    공개). 조회·찍기 실패는 0(다음 실행이 다시 찾는다). 후보 기록 행이 없는 팀 전용 행(기록 실패·30일 정리)은 알리지 않는다."""
    known = sorted({u for u in (_TEAM_NEWS.get('common_known') or []) if u})
    known_t = sorted({t for t in (_TEAM_NEWS.get('common_known_titles') or []) if t})
    if not known and not known_t:
        return 0
    found = {}                                   # 팀 전용 행 url → 제목
    # 이번 실행 후보 50개씩 ∧ origin='team' 지정 조회 — 전량 중복 확인(#234 news_known)이 아니다
    try:
        for part in _chunks(known, 50):
            for r in sb.table('news_feed').select('title,url').eq('origin', 'team').in_('url', part).execute().data or []:
                if r.get('url'):
                    found[r['url']] = r.get('title') or ''
        by_title = {}                            # 제목 갈래로만 찾은 팀 전용 행 url → 제목
        for part in _chunks(known_t, 50):
            for r in sb.table('news_feed').select('title,url').eq('origin', 'team').in_('title', part).execute().data or []:
                if r.get('url') and r['url'] not in found:
                    by_title[r['url']] = r.get('title') or ''
    except Exception as e:
        print(f'[팀 전용] 가로챔 조회 실패(무시): {str(e)[:80]}')
        return 0
    if by_title:
        # §12 F1′ — 팀 전용 행이 없었어도 버려졌을 후보는 가로챔이 아니다: 같은 제목의 팀 전용 아닌 행이 있거나(T4가 17곳 원문을 살린
        # 경우 — 공통 행이 먼저 있다) 그 제목을 지운 기사(deleted_news)는 뺀다. 조회는 제목 일치가 나온 실행에만. 실패면 제목 갈래를 버린다
        try:
            live, deleted = news_known.title_matches(sb, list(by_title.values()))
        except Exception as e:
            print(f'[팀 전용] 가로챔 제목 확인 실패(제목 갈래 건너뜀): {str(e)[:80]}')
            live, deleted, by_title = {}, set(), {}
        team_urls = set(by_title) | set(found)
        for u, t in by_title.items():
            if t in deleted or any(x not in team_urls for x in live.get(t, [])):
                continue
            found[u] = t
    if not found:
        return 0
    stamped = set()
    try:
        now_iso = datetime.now(timezone.utc).isoformat()
        for part in _chunks(sorted(found), 50):
            for r in _db_retry(lambda: sb.table('team_candidate_log').update({'common_dup_at': now_iso}).in_('url', part)
                               .is_('common_dup_at', 'null').execute(), 'team_candidate_log').data or []:
                if r.get('url'):
                    stamped.add(r['url'])
    except Exception as e:
        print(f'[팀 전용] 가로챔 기록 실패(무시 — 다음 실행): {str(e)[:80]}')
        return 0
    if len(found) > len(stamped):
        print(f'[팀 전용] 가로챔 {len(found)}건 중 새로 기록 {len(stamped)}건(나머지는 이미 기록됨·후보 기록 없음)')
    if stamped:
        titles = [found[u] for u in sorted(stamped)]
        try:
            notify.send_telegram(f'🔁 팀 전용 행이 공통 후보와 겹침 {len(titles)}건(공통 경로가 「이미 있음」으로 버림 — '
                                 '넓힘 길 재개 조건·W1 점검):\n' + '\n'.join(f'· {t}' for t in titles[:20]),
                                 chat_id=TELEGRAM_CHAT_ID, disable_web_page_preview=True)
        except Exception as e:
            print(f'[팀 전용] 가로챔 알림 실패(무시 — 기록은 남음): {str(e)[:80]}')
    return len(stamped)


def _team_only_one(team_id, setting: dict, terms: list, t0: float, room: int) -> dict:
    """한 팀의 T1~T7. 반환 {'cand','gate','saved','capped','fail_terms','skipped'} — 로그·꼬리용 건수만."""
    st = {'cand': 0, 'gate': 0, 'saved': 0, 'capped': 0, 'fail_terms': 0, 'skipped': 0}
    oids = setting.get('source_oids')
    # T1 — 검색어별 최신 30건
    raw = []
    for term in terms:
        if time.monotonic() - t0 > TEAM_ONLY_BUDGET_S:
            st['skipped'] += 1
            continue
        try:
            raw.append(_team_naver_search(term))
        except Exception:
            st['fail_terms'] += 1
        time.sleep(0.3)
    # T2 — 거름(AI 0)
    cands = team_only_candidates(raw, oids)
    st['cand'] = len(cands)
    if not cands:
        return st
    r = _team_only_store(team_id, setting, cands, room=room, t0=t0)
    for k in ('gate', 'saved', 'capped', 'skipped'):
        st[k] += r[k]
    return st


def _team_only_store(team_id, setting: dict, cands: list, *, room: int, t0=None, requested_by=None,
                     day_cap: bool = True) -> dict:
    """T3~T7 — T2를 지난 후보 목록을 저장한다(채점화면 §6 B16: 운영 경로 _team_only_one과 백필 tools_team_backfill.py가 같이 쓴다).
    운영 경로 = 기본값(t0 = 60초 예산 시작, requested_by None = 수집 경로 → 참 판정 뒤 'late' 후보, 팀당 하루 상한).
    백필 = t0 None(예산 없음) · requested_by SENTENCE_REQUEUE_BY(알림 후보가 아님) · day_cap False(부르는 쪽 --max).
    반환 {'gate','saved','capped','skipped'} — 건수만."""
    st = {'gate': 0, 'saved': 0, 'capped': 0, 'skipped': 0}
    oids = setting.get('source_oids')
    # T3 — 관문 낱말
    gates = team_gate_rules(team_id, setting)
    hits = {}
    for c in cands:
        c['snippet'] = _team_snippet(c['snips'])
        h = team_gate_hits(gates, c['title'], c['snippet']) if gates else []
        if h:
            hits[c['url']] = h
    st['gate'] = len(hits)
    # 후보 기록(없던 것만 — 처음 본 때의 관문 적중) — 측정용, 실패해도 저장은 계속
    log_rows = [{'team_id': team_id, 'url': c['url'], 'title': c['title'], 'snippet': c['snippet'], 'oid': c['oid'],
                 'published_at': c['published_at'], 'gate_hit': c['url'] in hits,
                 'source': c.get('source') or None} for c in cands]   # 매체 이름 — 표본 저장이 출처로 쓴다(채점화면 §12 F4)
    _, err = _upsert_rows('team_candidate_log', log_rows, 500, on_conflict='team_id,url', ignore_duplicates=True)
    if err:
        print(f'[팀 전용] 팀 {team_id} 후보 기록 일부 실패(무시): {err}')
    gated = [c for c in cands if c['url'] in hits]
    if not gated:
        return st
    # T4 — 이미 있는 기사(url·제목, 지운 기사 포함 — 설계 §2-3). 이미 있는 팀 전용 행은 후보 기록의 saved를 메운다
    gated = _team_known_filter(team_id, gated, oids)
    if not gated:
        return st
    # 상한 — 실행당(전 팀 합 room)·팀당 하루(백필은 부르는 쪽 --max)
    allow = min(room, max(0, TEAM_ONLY_DAY_MAX - _team_only_day_count(team_id))) if day_cap else room
    if len(gated) > allow:
        st['capped'] = len(gated) - allow
        gated = gated[:allow]
    # T5 — 본문(저장은 BODY_STORE_MAX, 전문 앞부분은 _FULL_BODIES — 요약 줄 #298)
    now_iso = datetime.now(KST).isoformat()
    rows = []
    for c in gated:
        if t0 is not None and time.monotonic() - t0 > TEAM_ONLY_BUDGET_S:
            st['skipped'] += 1
            continue
        rows.append(_team_news_row(c, _team_body(c), now_iso))
        time.sleep(1)
    if not rows:
        return st
    # T6 — news_feed(origin='team', 공통 판정 호출 없음). ignore_duplicates — 동시 실행이 먼저 넣은 url은 응답에 없다
    inserted = _db_retry(lambda: sb.table('news_feed').upsert(rows, on_conflict='url', ignore_duplicates=True).execute(),
                         'news_feed').data or []
    ids = {r.get('url'): r.get('id') for r in inserted if isinstance(r, dict) and r.get('id') and r.get('url')}
    if not ids:
        return st
    # T7 — 관문 규칙 판정 대기 행(requested_by null = 수집 경로 → 다음 실행 판정 뒤 'late' 후보). 본문 없으면 wait_body.
    #      백필은 requested_by = SENTENCE_REQUEUE_BY(알림 후보가 아님, I6)
    content_of = {r['url']: r['content'] for r in rows}
    vrows = []
    for url, nid in ids.items():
        status = 'pending' if _sentence_body(content_of.get(url)) else 'wait_body'
        for g in hits.get(url, []):
            v = dict(_verdict_row(g['id'], _rev_of(g), team_id, status), news_id=nid)
            if requested_by is not None:
                v['requested_by'] = requested_by
            vrows.append(v)
    saved, err = _upsert_rows('urgency_rule_verdicts', vrows, SENTENCE_CHUNK,
                              on_conflict='rule_id,sentence_rev,news_id', ignore_duplicates=True)
    ok_keys = {(r['rule_id'], r['news_id']) for r in saved}
    want = {}
    for r in vrows:
        want.setdefault(r['news_id'], set()).add(r['rule_id'])
    bad = sorted(nid for nid, rids in want.items() if not all((rid, nid) in ok_keys for rid in rids))
    if bad:
        # 대기 행이 없으면 판정도 알림도 없는 기사가 뉴스 표에만 남는다 — 이번에 넣은 행을 지워 다음 실행에서 다시(deleted_news에는
        # 남기지 않는다: 운영자 삭제가 아니라 다시 받아야 할 기사다)
        print(f'[팀 전용] 팀 {team_id} 판정 대기 행 {len(bad)}건 저장 실패 — 그 기사 행을 지움(다음 실행에서 다시): {err}')
        try:
            _db_retry(lambda: sb.table('news_feed').delete().in_('id', bad).eq('origin', 'team').execute(), 'news_feed')
        except Exception as e:
            _AUD_STATS['오류'] += 1
            print(f'[팀 전용] 기사 행 지우기 실패 — 판정 없는 팀 전용 행이 남음(운영자 확인): {str(e)[:80]}')
    kept = [u for u, nid in ids.items() if nid not in set(bad)]
    st['saved'] = len(kept)
    if kept:
        try:
            _db_retry(lambda: sb.table('team_candidate_log').update({'saved': True}).eq('team_id', team_id)
                      .in_('url', kept).execute(), 'team_candidate_log')
        except Exception as e:
            print(f'[팀 전용] 팀 {team_id} 저장 표시 실패(무시 — 하루 상한 셈만 덜 된다): {str(e)[:80]}')
    return st


def collect_team_only() -> dict:
    """팀 전용 경로(설계 §1 T1~T7·§4-2 ⑩) — main의 'late' 뒤·heartbeat 앞. 설정에 search_terms가 있는 팀만, 전체 예산
    TEAM_ONLY_BUDGET_S초. 팀 전용 행에는 save_team_rule_rows를 돌리지 않는다(팀 행은 관문 규칙의 참 판정으로만 — 다음 실행).
    **어떤 예외도 밖으로 던지지 않는다**(fail-open — 그 팀만 오류 수 +1). 반환 = 합계(로그·heartbeat 꼬리)."""
    total = {'teams': 0, 'cand': 0, 'gate': 0, 'saved': 0, 'capped': 0, 'fail_terms': 0, 'skipped': 0,
             'sample': 0, 'gate0': 0, 'dup': 0, 'catchup': 0}
    try:
        settings = load_team_news_settings()
        if not settings:
            return {}                            # 설정 행 없음 = 종전과 같은 실행(I4)
        plan, n_terms = [], 0
        for tid in sorted(settings):
            terms = settings[tid].get('search_terms')[:TEAM_ONLY_TERMS_PER_TEAM]
            terms = terms[:max(0, TEAM_ONLY_TERMS_TOTAL - n_terms)]
            if terms:
                plan.append((tid, settings[tid], terms))
                n_terms += len(terms)
        t0 = time.monotonic()
        load_team_urgency_rules()
        if plan and not (NAVER_CLIENT_ID and NAVER_CLIENT_SECRET):
            print('[팀 전용] 네이버 키 없음 — 수집·표본 건너뜀')
            plan = []
        gate0_names = []
        capped_teams = 0
        for tid, s, terms in plan:
            if _TEAM_RULES_ENABLED is not None and not team_gate_rules(tid, s):
                gate0_names.append(_team_name_memo(tid) or f'팀 {tid}')   # 수집은 0, 후보 기록·표본은 계속(§6)
            try:
                r = _team_only_one(tid, s, terms, t0, max(0, TEAM_ONLY_RUN_MAX - total['saved'] - total['sample']))
            except Exception as e:
                _AUD_STATS['오류'] += 1
                print(f'[팀 전용] 팀 {tid} 실패(무시 — 다음 실행에서 다시): {str(e)[:120]}')
                continue
            total['teams'] += 1
            for k in r:
                total[k] += r[k]
            capped_teams += 1 if r.get('capped') else 0
            try:                                 # 표본(§4) — 같은 실행 상한 안에서
                sm = _team_sample_one(tid, s, room=max(0, TEAM_ONLY_RUN_MAX - total['saved'] - total['sample']), t0=t0)
                total['sample'] += sm['saved']
            except Exception as e:
                _AUD_STATS['오류'] += 1
                print(f'[팀 전용] 팀 {tid} 표본 실패(무시): {str(e)[:120]}')
        if gate0_names:
            total['gate0'] = len(gate0_names)
            _once_a_day(_TEAM_GATE0_MARK, '⚠️ 팀 전용 수집 멈춤 — 관문 규칙 없음(꺼짐·문장 비움): ' + ', '.join(gate0_names))
        try:
            total['catchup'] = _team_only_catchup(settings)
        except Exception as e:
            _AUD_STATS['오류'] += 1
            print(f'[팀 전용] 따라잡기 실패(무시 — 다음 실행): {str(e)[:120]}')
        try:
            total['dup'] = _team_dup_check()
        except Exception as e:
            print(f'[팀 전용] 가로챔 점검 실패(무시): {str(e)[:120]}')
        if plan:
            print(f"[팀 전용] {total['teams']}팀 · 검색어 {n_terms}개(실패 {total['fail_terms']}) · 후보 {total['cand']} · "
                  f"관문 {total['gate']} · 저장 {total['saved']}" + (f" · 표본 {total['sample']}" if total['sample'] else '')
                  + (f" · 상한 {total['capped']}" if total['capped'] else '')
                  + (f" · 시간 예산 넘어 남김 {total['skipped']}" if total['skipped'] else ''))
        if total['gate0'] or total['dup'] or total['catchup']:
            print(f"[팀 전용] 관문 없음 {total['gate0']}팀 · 가로챔 {total['dup']}건 · 따라잡기 대기 행 {total['catchup']}")
        if capped_teams:
            _team_only_cap_alert(capped_teams)
    except Exception as e:
        _AUD_STATS['오류'] += 1
        print(f'[팀 전용] 실패(무시): {str(e)[:120]}')
    finally:
        _team_cand_cleanup()
    _TEAMONLY_STATS.update(total)
    return total


def _team_cand_cleanup() -> None:
    """team_candidate_log 30일 넘은 행 지우기 — 하루 한 번(KST 04:00~04:09 실행에서만, 상태 표 없이). 실패는 삼킨다."""
    now = datetime.now(KST)
    if now.hour != 4 or now.minute >= 10:
        return
    try:
        cut = (datetime.now(timezone.utc) - timedelta(days=TEAM_CAND_KEEP_DAYS)).isoformat()
        sb.table('team_candidate_log').delete().lt('seen_at', cut).execute()
    except Exception as e:
        print(f'[팀 전용] 후보 기록 정리 실패(무시): {str(e)[:80]}')


def teamonly_note() -> str:
    """heartbeat 메모 꼬리 ' teamonly=후보N/저장M' — 이번 실행에 팀 전용 경로가 돈 팀이 있을 때만(없으면 '' = 종전 메모)."""
    s = _TEAMONLY_STATS
    out = ''
    if s.get('teams'):
        out = f" teamonly=후보{s.get('cand', 0)}/저장{s.get('saved', 0)}" + (f"/표본{s['sample']}" if s.get('sample') else '')
    if s.get('dup'):
        out += f" teamdup={s['dup']}"            # 건수만(제목은 운영자 봇 — Actions 로그는 공개)
    if s.get('gate0'):
        out += f" gate0={s['gate0']}"
    return out


def is_within_24h(item, cutoff_24h=None) -> bool:
    """알림 대상 발행 시각 — 발행 24시간 이내만(main의 공통 긴급 알림과 받는 단위별 알림이 같은 판정을 쓴다, #252).
    cutoff_24h 이후면 True, 없으면 지금 − 24시간. published_at이 없거나 못 읽으면 False."""
    if cutoff_24h is None:
        cutoff_24h = datetime.now(KST) - timedelta(hours=24)
    pub = item.get('published_at', '')
    if not pub:
        return False
    try:
        from dateutil import parser as _dtp2
        pub_dt = _dtp2.parse(pub)
        if pub_dt.tzinfo is None:
            pub_dt = pub_dt.replace(tzinfo=KST)
        return pub_dt >= cutoff_24h
    except Exception:
        return False


def _chunks(seq, n: int):
    seq = list(seq)
    for i in range(0, len(seq), max(1, n)):
        yield seq[i:i + max(1, n)]


def _id_chunk(per_id: int) -> int:
    """in_(기사 id) 묶음 크기 — 기사 하나당 최대 per_id행이 오는 조회가 1,000행 상한에 잘리지 않게(#233)."""
    return max(1, min(ALERT_ID_CHUNK, ALERT_MAX_ROWS // max(1, per_id)))


def _alert_units(subs, teams) -> dict:
    """구독자 행(team_id·division·news_level) → 받는 단위 {audience: {'kind': 'c'|'t'|'d', 'team_ids': [...], 'channels': [...]}}.
    division 있으면 'd:<실>'(team_ids = teams 중 그 실의 팀, teams 순서 = sort_order·id), 아니면 team_id 있으면 't:<id>',
    둘 다 없으면 'c'. 채널: 팀·실장 = '긴급' + (normal인 사람이 있으면) '보통' / 공통 = normal인 사람이 있을 때만 '보통'.
    채널이 없는 단위는 돌려주지 않는다."""
    div_teams = {}
    for t in teams or []:
        if t.get('division') and t.get('id') is not None:
            div_teams.setdefault(t['division'], []).append(int(t['id']))
    units = {}
    for s in subs or []:
        div, tid = s.get('division'), s.get('team_id')
        if div:
            aud, kind, tids = f'd:{div}', 'd', div_teams.get(div, [])
        elif tid is not None:
            aud, kind, tids = f't:{int(tid)}', 't', [int(tid)]
        else:
            aud, kind, tids = 'c', 'c', []
        u = units.setdefault(aud, {'kind': kind, 'team_ids': list(tids), 'channels': set()})
        if kind != 'c':
            u['channels'].add('긴급')
        if s.get('news_level') == 'normal':
            u['channels'].add('보통')
    return {a: dict(u, channels=[c for c in ALERT_CHANNELS if c in u['channels']])
            for a, u in units.items() if u['channels']}


def _unit_level(unit: dict, common, rows_by_team, rules_by_id, alert: bool = True) -> tuple:
    """단위가 한 기사에서 보는 등급 → (등급, 그 등급을 본 팀 id — 실장 표시용).
    alert=True(후보) = 알림 등급(팀원 수정은 min), False(비교군) = 지금 보는 화면 등급(팀원 수정 포함)."""
    kind = unit['kind']
    if kind == 'c':
        return common, []
    if kind == 't':
        tid = unit['team_ids'][0]
        row = (rows_by_team or {}).get(tid)
        if alert:
            return urgency_rules.alert_team_level(common, row, rules_by_id), [tid]
        return urgency_rules.effective_team_urgency(common, row, rules_by_id)['level'], [tid]
    fn = urgency_rules.alert_division_level if alert else urgency_rules.division_urgency
    d = fn(common, rows_by_team, rules_by_id, unit['team_ids'])
    return d['level'], list(d['teams'])


def _alert_label(unit: dict, level, common, teams, team_names: dict) -> str:
    """B-3 — 받는 단위의 알림 등급이 공통값보다 높을 때만: 팀 '우리 팀 기준', 실장 '<그 등급을 본 팀 이름들>'(팀 순서)."""
    if _LEVEL_RANK.get(level, -1) <= _LEVEL_RANK.get(common, -1):
        return ''
    if unit['kind'] == 't':
        return '우리 팀 기준'
    if unit['kind'] == 'd':
        return '·'.join(str(team_names.get(t) or f'팀 {t}') for t in teams)
    return ''


def _alert_log_rows(audience: str, channel: str, reps: list, sup_rows: list, remind_rows: list, nid_of: dict) -> tuple:
    """억제 결과 → (subscriber_alert_log 행, 대표 [(news_id, 대표 item)]). ★ 모든 행의 키 집합 동일 ★(벌크 upsert).
    outcome: 대표 → _remind 있으면 'remind'(matched_title·shared_keywords = 리마인드 행) 아니면 'sent' / 실행내 묶음 → 'merged' /
    기보도 억제 → 'suppressed'(shared_keywords는 공통 로그와 같은 글 — '[의미판정] …' 포함). news_id를 모르는 기사는 뺀다.
    한 기사는 한 행(표 unique(audience, channel, news_id))."""
    rows, out, seen = [], [], set()
    remind_by_url = {}
    for r in remind_rows or []:
        remind_by_url.setdefault(r.get('article_url') or '', r)

    def add(nid, title, url, outcome, matched, kw):
        rows.append({'audience': audience, 'channel': channel, 'news_id': nid, 'article_title': title or '',
                     'article_url': url or None, 'outcome': outcome, 'matched_title': matched, 'shared_keywords': kw})

    for rep in reps or []:
        url = rep.get('url') or ''
        nid = nid_of.get(url)
        if not nid or nid in seen:
            continue
        seen.add(nid)
        rem = rep.get('_remind') or ''
        rr = remind_by_url.get(url) if rem else None
        if rem:
            add(nid, rep.get('title'), url, 'remind', rr.get('matched_title') if rr else None,
                rr.get('shared_keywords') if rr else f'[리마인드] {rem}')
        else:
            add(nid, rep.get('title'), url, 'sent', None, None)
        out.append((nid, rep))
    for s in sup_rows or []:
        url = s.get('article_url') or ''
        nid = nid_of.get(url)
        if not nid or nid in seen:
            continue
        seen.add(nid)
        kw = s.get('shared_keywords')
        add(nid, s.get('article_title'), url, 'merged' if kw == '[실행내묶음]' else 'suppressed',
            s.get('matched_title'), kw)
    return rows, out


def _save_alert_log(rows: list) -> tuple:
    """subscriber_alert_log upsert(on_conflict audience,channel,news_id + ignore_duplicates) → (fresh, ok, bad, err).
      fresh = 응답(= 새로 들어간 행) 중 대표(sent·remind)의 news_id — 이것만 큐에 넣는다. 이미 있던 (단위, 채널, 기사)는 응답에
              없다(다른 실행이 보냄, #154 'upsert 반환값으로만 판단').
      ok    = 쓰기가 성공한 행(새로 들어갔거나 이미 있던)의 news_id — 같은 실행의 기록 확인 집합에 더한다(R7).
      bad   = 끝내 못 쓴 행 수(묶음이 실패하면 한 행씩 다시 — 수집 직후 지워진 기사(FK 오류)의 행만 빠진다, _upsert_rows와 같은
              방식). 한 행씩 쓰기에서 처음 3행이 모두 실패하면 표 장애로 보고 그 묶음을 멈춘다.
    한 행도 못 썼으면 예외(부르는 쪽이 그 단위·채널을 이번 실행에 보내지 않는다)."""
    fresh, ok, bad, err = set(), set(), 0, ''

    def put(part):
        tries = [0]

        def _do(p=part):
            tries[0] += 1
            return sb.table('subscriber_alert_log').upsert(
                p, on_conflict='audience,channel,news_id', ignore_duplicates=True).execute()
        res = _db_retry(_do, 'subscriber_alert_log')
        for r in getattr(res, 'data', None) or []:
            if isinstance(r, dict) and r.get('outcome') in ('sent', 'remind'):
                fresh.add(r.get('news_id'))
        ok.update(x.get('news_id') for x in part)
        if tries[0] > 1:
            # 재시도로 성공 — 첫 시도가 커밋된 뒤 응답만 끊겼으면 두 번째 응답은 비어(이미 있음) 그 대표가 큐에 못 들어간다.
            # 구분할 수 없으므로 오류로 센다(heartbeat fail=K → 워치독 경보, 재검토 경미 3).
            _AUD_STATS['오류'] = _AUD_STATS.get('오류', 0) + 1
            print(f'[팀 알림] 기록 쓰기가 재시도 끝에 성공 — 첫 시도 응답이 끊겼다면 일부 대표가 큐에 못 들어갔을 수 있음({len(part)}행)')

    for part in _chunks(rows, ALERT_LOG_CHUNK):
        try:
            put(part)
            continue
        except Exception as e:
            err = err or str(e)[:120]
        if len(part) == 1:
            bad += 1
            continue
        ok_any, bad_run = False, 0
        for k, r in enumerate(part):
            try:
                put([r])
                ok_any, bad_run = True, 0
            except Exception as e:
                err = err or str(e)[:120]
                bad += 1
                bad_run += 1
                if not ok_any and bad_run >= 3:
                    bad += len(part) - k - 1
                    break
    if rows and not ok:
        raise RuntimeError(err or '기록 실패')
    return fresh, ok, bad, err


def _audience_chain(audience: str, channel: str) -> tuple:
    """억제 사슬 = subscriber_alert_log(그 단위·채널, 10일, suppressed·merged — sent·remind는 '나간 기사'라 사슬을 끊는다)
    → ({article_title: matched_title}, 의미 판정으로 억제된 제목 집합, 읽었나). 오래된 것부터 페이지로 끝까지(#66·#233).
    실패하면 ({}, set(), False) — 그 단위는 리마인드 없이(공통과 같다), 재보도 대조(①-2)도 건너뛴다(#263)."""
    try:
        cut = (datetime.now(KST) - timedelta(days=ALERT_CHAIN_DAYS)).isoformat()
        rows = _fetch_pages(lambda: sb.table('subscriber_alert_log').select('article_title,matched_title,shared_keywords')
                            .eq('audience', audience).eq('channel', channel).gte('created_at', cut)
                            .in_('outcome', ['suppressed', 'merged']).order('created_at').order('id'))
    except Exception as e:
        print(f'[팀 알림] {audience} {channel} 억제 사슬 조회 실패 — 이번 실행은 리마인드 없이: {str(e)[:80]}')
        return {}, set(), False
    chain = {}
    for r in rows:
        if r.get('article_title'):
            chain[r['article_title']] = r.get('matched_title') or ''
    return chain, _sem_titles_from_log(rows), True


def _late_gap_ok(requested_at, article_at) -> bool:
    """R2 — 판정 행이 기사 저장 뒤 LATE_COLLECT_MAX_GAP_MIN 안에 생겼나(수집 때 만든 대기 행). 시각을 못 읽으면 False."""
    r, a = _parse_ts(requested_at), _parse_ts(article_at)
    return bool(r and a and (r - a) <= timedelta(minutes=LATE_COLLECT_MAX_GAP_MIN))


# ═══════════════════════════════════════════════════════
#  2차 확인 안전장치 둘 (#268, 운영자 결정 2026-10-02 「그림자 없이 켠다, 대신 안전장치 둘」)
#  ① 2차 확인이 내린 기사마다 운영자 봇에 「🔽 2차 확인에서 내림: 제목」 — 그 실행의 내린 기사를 한 메시지에 한 줄씩, 즉시.
#  ② 관리자가 그 기사를 대시보드에서 다시 긴급으로 올리면 구독자 큐에 넣어 보낸다 — 발송 보류(#256-보론, 운영자가 내린
#     기사를 빼는 쪽)의 반대 방향. 공통 등급 변경은 관리자만 된다(DB 트리거 news_feed_edit_guard) → 「올리면 전 구독자 발송」의
#     권한 경계는 관리자다. 크롤러가 매 실행(10분) news_feed에서 「capped인데 지금 긴급, 아직 안 되돌림」을 찾아
#     urgency_check_restored_at으로 **먼저 선점**(동시 실행 두 번 방지)한 뒤 공통(topic urgent, 단위 없는 구독자) + 팀·실 단위
#     (topic news·긴급, subscriber_alert_log 'sent'·'[복원]' 기록 뒤 새로 들어간 것만)으로 넣고, 그 실행의 즉시 배달 호출
#     한 번에 함께 실린다(send-subscriber-briefing — 보류가 켜져 있으면 보류 분 뒤, 발송 직전 등급 재확인도 긴급이라 통과).
#     억제(#44)는 거치지 않는다 — 관리자가 직접 올린 기사다. 팀원이 그 기사를 팀 등급으로 내려 둔 팀은 받지 않는다
#     (alert_team_level = min(팀원값, 공통값)). 2차 확인이 내리지 않은 기사의 관리자 수정은 종전대로 알림 없음(화면만).
# ═══════════════════════════════════════════════════════
URGENCY_RESTORE_LOOKBACK_H = 72    # 구독자 큐 조회 창(send-subscriber-briefing QUEUE_LOOKBACK_H)과 같다 — 더 오래된 기사는 안 보낸다
URGENCY_RESTORE_MAX = 20           # 한 실행에 되돌릴 기사 상한(일괄 수정 사고 방어 — 나머지는 다음 실행)
_RESTORE_COLS = 'id,title,url,source,tags,urgency,published_at,origin,created_at'
_RESTORE_MARK = '[복원] 2차 확인 되돌림'   # subscriber_alert_log.shared_keywords — 이 경로로 나간 단위 행
_RESTORE_MARK_PROPAGATE = '[복원] 내림 전파 되돌림'   # 전파(on)로 내린 기사를 관리자가 다시 올린 단위 행(설계 §3-1 — 사내에 알린 뒤 쓰인다)
_RESTORE_COLS_ON = _RESTORE_COLS + ',urgency_lowered_by'   # 전파 on일 때만(그림자면 조회 글자 그대로)
# mirror(14-11 C5·C7·C4) — 꼬리(mirror 또는 되돌린 뒤 72시간)일 때만 조회 글자가 바뀐다(꺼짐이면 #268 그대로)
_RESTORE_MARK_MIRROR = '[복원] 새 기준 내림 되돌림'   # 운영자가 올린 새 기준 내림 기사(표지 impact·check, urgency_grader 'v2')의 단위 행
_RESTORE_COLS_MIRROR = ',urgency_grader,urgency_v1_grade'
MIRROR_RAISE_NOTE_H = 12           # 발행 뒤 이만큼 지난 기사를 올리면 구독자 알림에 「⏱ 발행 MM-DD HH:MM」 한 줄(C7 — 복원 큐 행에만)
MIRROR_RECENT_RESTORE_MIN = 35     # 최근 이 분 안에 복원 도장이 있으면 그 실행에서도 즉시 배달 한 번(C4 — 발송 보류 뒤 한 시간 밀림 방지).
                                   # 20분이던 것을 35분으로(14-17 H3, 운영자 승인 12-15) — 최근 3일 수집 415회 중 간격 20분 초과 6회라
                                   # 수집이 한 번 빠지면 올린 기사가 다음 정시 :25까지 밀렸다(발송 보류 8분 + 빠진 한 번까지 잡는 값).
_MIRROR_NOFB_MARK = 'urgency_mirror_nofb_warned'   # app_config — {news_id: ISO} 「올렸는데 학습 기록이 없어 안 나감」 알린 기사(기사당 한 번)


def _mirror_row(it: dict) -> bool:
    """새 기준(v2)이 내린 기사인가 — 표지 impact·check ∧ urgency_grader 'v2'(복원 조회가 꼬리일 때만 두 칸을 읽는다)."""
    return it.get('urgency_grader') == 'v2' and it.get('urgency_lowered_by') in (URGENCY_LOWERED_IMPACT, 'check')


def _capped_line_head(it: dict) -> str:
    """내린 기사 운영자 줄 머리 — v1(2차 확인)과 v2(같은 호출의 영역 상한)를 가른다(뜻은 같다: 기계가 영역으로 내림)."""
    return '🔽 v2 영역 상한에서 내림' if it.get('urgency_grader') == 'v2' else '🔽 2차 확인에서 내림'


def send_check_capped_notice(items: list) -> bool:
    """① 이번 실행에 2차 확인이 내린 기사(urgency_check_capped) → 운영자 봇 한 메시지, 기사마다 한 줄. 없으면 안 보낸다.
    운영자 긴급 알림(send_telegram)과 따로 — 억제(#44)·24시간 거름 없이 내린 기사 전부. 실패는 로그만(fail-open).
    v2 판정기(2026-11-09)가 영역 상한으로 내린 기사도 같은 칸(capped)이라 여기로 온다 — 줄 머리만 다르다.
    mirror(14-11 A5·14-3 9)에서는 v2가 판정한 기사의 줄은 여기로 오지 않는다 — 「🔽 새 기준이 내린 기사」 목록(⬆ 버튼)이 맡는다(v1-fallback 기사는 그대로)."""
    capped = [i for i in items or [] if i.get('urgency_check_capped')
              and not (_URGENCY_GRADER_RUN[0] == 'mirror' and i.get('urgency_grader') == 'v2')]
    if not capped or not TELEGRAM_BOT_TOKEN or not TELEGRAM_CHAT_ID:
        return False
    import html as _html
    lines = []
    for it in capped:
        t = _html.escape(str(it.get('title', '')), quote=False)
        url = str(it.get('url') or '')
        head = f'<a href="{_html.escape(url, quote=True)}">{t}</a>' if url else t
        lines.append(f'{_capped_line_head(it)}: {head}')
    lines.append('<i>긴급이 맞으면 대시보드 뉴스(<a href="https://radio-policy.github.io/?p=news">열기</a>)에서 그 기사 등급을 '
                 '긴급으로 올리세요 — 다음 수집(10분 안)에 구독자에게 나갑니다.</i>')
    try:
        ok = notify.send_telegram('\n'.join(lines), chat_id=TELEGRAM_CHAT_ID, parse_mode='HTML',
                                  disable_web_page_preview=True)
        if not ok:
            ok = notify.send_telegram('\n'.join(f'{_capped_line_head(i)}: {i.get("title", "")}' for i in capped),
                                      chat_id=TELEGRAM_CHAT_ID, disable_web_page_preview=True)
        print(f'[2차 확인] 내린 기사 {len(capped)}건 운영자 알림 ' + ('발송' if ok else '실패'))
        return bool(ok)
    except Exception as e:
        print(f'[2차 확인] 내린 기사 알림 실패(무시): {str(e)[:80]}')
        return False


def send_propagate_shadow_notice(items: list) -> bool:
    """내림 전파 그림자(#327) — 이번 실행에 같은 계기로 본 기사(urgency_propagate_shadow_from) → 운영자 봇 한 메시지, 기사마다
    「제목」 ← 운영자 내림 「제목」 한 줄. 없으면 안 보낸다. 그림자라 등급·알림은 그대로라는 것을 머리에 적는다(「내렸다」로 읽히지
    않게). 실패는 로그만(fail-open). 한 주 뒤 재판정의 눈 확인용 — 운영자가 할 일은 없다. 전파 on이면 send_propagate_on_notice가 맡는다."""
    if PROPAGATE_MODE == 'on':
        return False
    hits = [i for i in items or [] if i.get('urgency_propagate_shadow_from')]
    if not hits or not TELEGRAM_BOT_TOKEN or not TELEGRAM_CHAT_ID:
        return False
    import html as _html
    head = f'🔽(그림자) 내림 전파 후보 {len(hits)}건 — 등급·알림은 그대로입니다(한 주 기록용)'
    lines, plain = [head], [head]
    for it in hits:
        t = str(it.get('title', ''))
        p = _PROPAGATE_HITS.get(it.get('url') or '', '')
        url = str(it.get('url') or '')
        te = _html.escape(t, quote=False)
        link = f'<a href="{_html.escape(url, quote=True)}">{te}</a>' if url else te
        lines.append(f'「{link}」 ← 운영자 내림 「{_html.escape(p, quote=False)}」')
        plain.append(f'「{t}」 ← 운영자 내림 「{p}」')
    try:
        ok = notify.send_telegram('\n'.join(lines), chat_id=TELEGRAM_CHAT_ID, parse_mode='HTML',
                                  disable_web_page_preview=True)
        if not ok:
            ok = notify.send_telegram('\n'.join(plain), chat_id=TELEGRAM_CHAT_ID, disable_web_page_preview=True)
        print(f'[내림 전파·그림자] 후보 {len(hits)}건 운영자 알림 ' + ('발송' if ok else '실패'))
        return bool(ok)
    except Exception as e:
        print(f'[내림 전파·그림자] 운영자 알림 실패(무시): {str(e)[:80]}')
        return False


def send_propagate_on_notice(items: list) -> bool:
    """내림 전파 on(설계 §3-1) — 이번 실행에 전파로 내린 기사(urgency_lowered_by 'propagate') → 운영자 봇 한 메시지,
    「🔽 내림 전파: 「제목」 ← 운영자 내림 「제목」」 한 줄씩 + 되돌리는 법. on이 아니면 안 보낸다. 실패는 로그만(fail-open)."""
    if PROPAGATE_MODE != 'on':
        return False
    hits = [i for i in items or [] if i.get('urgency_lowered_by') == 'propagate']
    if not hits or not TELEGRAM_BOT_TOKEN or not TELEGRAM_CHAT_ID:
        return False
    import html as _html
    lines, plain = [], []
    for it in hits:
        t, p, url = str(it.get('title', '')), _PROPAGATE_HITS.get(it.get('url') or '', ''), str(it.get('url') or '')
        te = _html.escape(t, quote=False)
        link = f'<a href="{_html.escape(url, quote=True)}">{te}</a>' if url else te
        lines.append(f'🔽 내림 전파({it.get("urgency")}): 「{link}」 ← 운영자 내림 「{_html.escape(p, quote=False)}」')
        plain.append(f'🔽 내림 전파({it.get("urgency")}): 「{t}」 ← 운영자 내림 「{p}」')
    tail = ('<i>긴급이 맞으면 대시보드 뉴스(<a href="https://radio-policy.github.io/?p=news">열기</a>)에서 그 기사를 긴급으로 올리세요 — '
            '다음 수집(10분 안)에 구독자에게 나갑니다.</i>')
    try:
        ok = notify.send_telegram('\n'.join(lines + [tail]), chat_id=TELEGRAM_CHAT_ID, parse_mode='HTML',
                                  disable_web_page_preview=True)
        if not ok:
            ok = notify.send_telegram('\n'.join(plain), chat_id=TELEGRAM_CHAT_ID, disable_web_page_preview=True)
        print(f'[내림 전파] 내린 기사 {len(hits)}건 운영자 알림 ' + ('발송' if ok else '실패'))
        return bool(ok)
    except Exception as e:
        print(f'[내림 전파] 운영자 알림 실패(무시): {str(e)[:80]}')
        return False


def _restore_lowered_query(since: str):
    """복원 후보 조회의 앞부분(표·칸·「기계가 내린 기사」 조건). 전파가 그림자·꺼짐이면 #268 그대로(capped = true, 같은 칸 목록) —
    on이면 전파로 내린 기사(urgency_lowered_by 'propagate')도 넣는다(설계 §3-1). 운영자 「같은 사건 전부 내리기」(operator-event)는
    사람이 내린 것이라 넣지 않는다 — 그 기사를 다시 올리는 것은 다른 관리자 수정처럼 화면만 바뀐다."""
    # 재보도 내림(R1, 2026-12-10)을 켜면 'repeat'로 내린 기사도 후보 — 다만 그 기사는 **사람이 올렸다는 증거**(공통
    # importance_feedback의 사람 값이 긴급)가 있을 때만 복원한다(restore_raised_checks가 거른다 — 소급 도구·다른 쓰기가 올린 것을
    # 사람 복원으로 읽지 않게, 설계 §3-2.9㉢). 둘 다 꺼져 있으면 조회 글자는 #268 그대로다.
    lower_on = _repeat_mode()['lower'] == 'on'
    tail = mirror_tail_on()          # mirror(14-11 C5): 'impact' 표지도 후보 — v2 행은 restore_raised_checks가 사람 증거로 거른다
    if PROPAGATE_MODE == 'on' or lower_on or tail:
        conds = ['urgency_check_capped.eq.true']
        if PROPAGATE_MODE == 'on':
            conds.append('urgency_lowered_by.eq.propagate')
        if lower_on:
            conds.append('urgency_lowered_by.eq.' + urgency_rules.LOWERED_REPEAT)
        if tail:
            conds.append('urgency_lowered_by.eq.' + URGENCY_LOWERED_IMPACT)
        return sb.table('news_feed').select(_RESTORE_COLS_ON + (_RESTORE_COLS_MIRROR if tail else '')).or_(','.join(conds))
    return sb.table('news_feed').select(_RESTORE_COLS).eq('urgency_check_capped', True)


def _restore_line(it: dict) -> str:
    """🔼 운영자 줄 — 전파·재보도·새 기준으로 내린 기사의 되돌림은 문구를 가른다."""
    if _mirror_row(it):
        return f'🔼 다시 긴급(새 기준 내림 되돌림) — 구독자에게 보냄: {it.get("title", "")}'
    if it.get('urgency_lowered_by') == 'propagate':
        return f'🔼 다시 긴급(내림 전파 되돌림) — 구독자에게 보냄: {it.get("title", "")}'
    if it.get('urgency_lowered_by') == urgency_rules.LOWERED_REPEAT:
        return f'🔼 다시 긴급(재보도 내림 되돌림) — 구독자에게 보냄: {it.get("title", "")}'
    return f'🔼 다시 긴급 — 구독자에게 보냄: {it.get("title", "")}'


def _restore_mark_of(it: dict) -> str:
    """복원 단위 행 마크 — 전파(on)로 내린 기사면 「[복원] 내림 전파 되돌림」, 재보도로 내린 기사면 「[복원] 재보도 내림 되돌림」,
    아니면 종전 「[복원] 2차 확인 되돌림」. 새 기준(mirror v2)이 내린 기사면 「[복원] 새 기준 내림 되돌림」(`[리마인드`로 시작하지 않는다)."""
    if _mirror_row(it):
        return _RESTORE_MARK_MIRROR
    if it.get('urgency_lowered_by') == urgency_rules.LOWERED_REPEAT:
        return REPEAT_RESTORE_MARK
    return _RESTORE_MARK_PROPAGATE if it.get('urgency_lowered_by') == 'propagate' else _RESTORE_MARK


def _restore_unit_rows(items: list) -> tuple:
    """② 팀·실 단위 — 단위마다 알림 등급(공통 = 긴급)이 긴급인 기사만 subscriber_alert_log('sent', '[복원]')에 쓰고 **새로 들어간
    것만** topic news 긴급 행으로 넣는다(같은 단위·기사 두 번 방지 = 표 unique). 반환 (넣은 행 수, 오류 글)."""
    from subscriber_notify import news_row, queue_audience_rows
    subs = _db_retry(lambda: sb.table('telegram_subscribers').select('team_id,division,news_level')
                     .eq('active', True).eq('topic_urgent', True).execute(), 'telegram_subscribers').data or []
    teams = []
    if any(s.get('division') for s in subs):
        teams = _db_retry(lambda: sb.table('teams').select('id,division,name,sort_order').order('sort_order').order('id')
                          .execute(), 'teams').data or []
    units = {a: u for a, u in _alert_units(subs, teams).items() if u['kind'] != 'c'}
    if not units:
        return 0, ''
    load_team_urgency_rules()
    if any(u['kind'] == 't' for u in units.values()):
        load_team_news_settings()            # 팀 설정 사본(#342) — 매체 조건·own 모드(_unit_level_x)
    rules_by_id = _TEAM_RULES_ENABLED or {}
    need = sorted({t for u in units.values() for t in u['team_ids']})
    trows = {}
    if need:
        data = _db_retry(lambda: sb.table('team_urgency').select('news_id,team_id,urgency,source,rule_id')
                         .in_('news_id', [it['id'] for it in items]).in_('team_id', need).execute(), 'team_urgency').data or []
        for r in data:
            trows.setdefault(r.get('news_id'), {})[r.get('team_id')] = r
    queued, err = 0, ''
    for aud in sorted(units):
        u = units[aud]
        pick = [it for it in items
                if _unit_level_x(u, '긴급', trows.get(it['id']), rules_by_id, it.get('url'), alert=True)[0] == '긴급']
        if not pick:
            continue
        logs = [{'audience': aud, 'channel': '긴급', 'news_id': it['id'], 'article_title': it.get('title') or '',
                 'article_url': it.get('url') or None, 'outcome': 'sent', 'matched_title': None,
                 'shared_keywords': _restore_mark_of(it)} for it in pick]
        swapped = set()
        rep_ids = [it['id'] for it in pick if it.get('urgency_lowered_by') == urgency_rules.LOWERED_REPEAT]
        if rep_ids:
            # 재보도로 내린 기사는 수집 때 이 단위에 억제·묶음 기록이 이미 있다 — 그 행을 복원 행으로 **바꿔 넣는다**(설계 §3-2.9㉢).
            # 조건(outcome이 아직 suppressed·merged)이 UPDATE에 있어 두 번 가지 않고, 'sent'가 된 행은 그 단위 억제 사슬에서도 빠진다.
            try:
                upd = sb.table('subscriber_alert_log').update(
                    {'outcome': 'sent', 'matched_title': None, 'shared_keywords': REPEAT_RESTORE_MARK}) \
                    .eq('audience', aud).eq('channel', '긴급').in_('news_id', rep_ids) \
                    .in_('outcome', ['suppressed', 'merged']).execute().data or []
                swapped = {r.get('news_id') for r in upd}
            except Exception as e:
                err = err or f'{aud} 억제 기록 바꿔 넣기 실패: {str(e)[:80]}'
        try:
            fresh, _ok, _bad, _e = _save_alert_log(logs)
        except Exception as e:
            err = err or f'{aud} 기록 실패: {str(e)[:80]}'
            if not swapped:
                continue
            fresh = set()
        fresh = set(fresh) | swapped
        rows = [news_row(aud, '긴급', it) for it in pick if it['id'] in fresh]
        queued += sum(queue_audience_rows(sb, rows).values())
    return queued, err


def restore_raised_checks() -> int:
    """② 본체 — 반환 = 큐에 넣은 긴급 행 수(공통 기사 수 + 단위 행 수). main이 즉시 배달 호출 여부에 쓴다. 어떤 예외도 밖으로
    던지지 않는다. 공통 큐 적재가 실패하면 선점을 되돌려 다음 실행에서 다시 한다(단위는 기록 표 unique라 두 번 안 간다)."""
    try:
        since = (datetime.now(timezone.utc) - timedelta(hours=URGENCY_RESTORE_LOOKBACK_H)).isoformat()
        lower_on = _repeat_mode()['lower'] == 'on'
        tail = mirror_tail_on()
        rows = _restore_lowered_query(since).eq('urgency', '긴급') \
            .is_('urgency_check_restored_at', 'null').is_('origin', 'null').gte('created_at', since) \
            .order('created_at').limit(URGENCY_RESTORE_MAX * (3 if (lower_on or tail) else 1)).execute().data or []
    except Exception as e:
        print(f'[2차 확인 복원] 조회 실패(무시 — 다음 실행에서 다시): {str(e)[:100]}')
        return 0
    if tail:
        rows = _mirror_restore_filter(rows)    # 새 기준이 내린 기사(v2 행)는 사람 증거가 있을 때만(14-11 C5) — 꺼짐이면 부르지 않는다
    rep_rows = [r for r in rows if r.get('urgency_lowered_by') == urgency_rules.LOWERED_REPEAT
                and not r.get('urgency_check_capped')] if lower_on else []
    if rep_rows:
        # 재보도로 내린 기사가 지금 긴급 — 사람이 올린 것만 복원한다(증거 = 공통 importance_feedback의 사람 값 긴급).
        # 증거 조회가 실패하면 이번 실행은 그 기사들을 건너뛴다(다음 실행에서 다시 — 잘못 보내는 것보다 10분 늦는 쪽).
        raised = _repeat_human_ids([r.get('id') for r in rep_rows], level='긴급')
        drop = {r.get('id') for r in rep_rows if raised is None or r.get('id') not in raised}
        rows = [r for r in rows if r.get('id') not in drop]
    rows = rows[:URGENCY_RESTORE_MAX]
    if not rows:
        return 0
    ids = [r['id'] for r in rows if r.get('id')]
    try:
        claimed = sb.table('news_feed').update({'urgency_check_restored_at': datetime.now(timezone.utc).isoformat()}) \
            .in_('id', ids).is_('urgency_check_restored_at', 'null').eq('urgency', '긴급').execute().data or []
    except Exception as e:
        print(f'[2차 확인 복원] 선점 실패(무시 — 다음 실행에서 다시): {str(e)[:100]}')
        return 0
    got = {r.get('id') for r in claimed}
    items = [r for r in rows if r.get('id') in got]
    if not items:
        return 0
    items = attach_tg_summaries(items, reuse_db=True)    # 요약 줄(#298) — 지난 실행 기사라 저장된 ai_summary만(없으면 제목만)
    if tail:
        _mirror_raise_notes(items)                       # 발행 12시간이 넘은 새 기준 내림 기사 → 「⏱ 발행 …」 한 줄(C7)
    common_ok = False
    try:
        from subscriber_notify import queue_news_items
        common_ok = queue_news_items(sb, items, trigger=False)
    except Exception as e:
        print(f'[2차 확인 복원] 공통 큐 적재 예외: {str(e)[:100]}')
    if not common_ok:
        try:
            sb.table('news_feed').update({'urgency_check_restored_at': None}).in_('id', [i['id'] for i in items]).execute()
            print(f'[2차 확인 복원] 공통 큐 적재 실패 — {len(items)}건 선점 되돌림(다음 실행에서 다시)')
        except Exception as e:
            print(f'[2차 확인 복원] 공통 큐 적재 실패 + 선점 되돌림 실패 — 운영자 확인 필요: {str(e)[:80]}')
            notify.send_telegram('⚠️ 2차 확인 되돌림 발송 실패 — ' + ', '.join(i.get('title', '')[:30] for i in items)
                                 + ' (구독자 큐 적재·선점 되돌림 모두 실패, 수동 확인 필요)', chat_id=TELEGRAM_CHAT_ID)
        return 0
    unit_n, unit_err = 0, ''
    try:
        unit_n, unit_err = _restore_unit_rows(items)
    except Exception as e:
        unit_err = str(e)[:100]
    print(f'[2차 확인 복원] 관리자가 다시 긴급으로 올린 기사 {len(items)}건 — 공통 큐 {len(items)} · 팀·실 행 {unit_n}'
          + (f' · 단위 오류: {unit_err}' if unit_err else ''))
    try:
        _send_restore_notice(items, unit_err)   # 「🔼 다시 긴급」 운영자 줄 — 버튼 끔이면 종전 호출 그대로(#346)
    except Exception:
        pass
    return len(items) + unit_n


def _mirror_restore_filter(rows: list) -> list:
    """복원 후보 가운데 새 기준(mirror v2)이 내린 행(_mirror_row)을 사람 증거로 거른다(14-11 C5 — 행의 urgency_grader로 가르고 현재 모드로
    가르지 않는다). 남기는 조건 = 공통 importance_feedback 사람 값 긴급(기록 칸 urgency_v1_grade는 보지 않는다 — 기록 저장이 실패한 행도
    사람이 올렸으면 나간다). 증거 조회가 실패하면 v2 행은 이번 실행에서 모두 빼고(다음 실행에서 다시 — 잘못 보내는 것보다 10분 늦는 쪽),
    증거가 없는 행은 운영자 봇 경고(기사당 한 번, ⬆ 버튼). v1·v1-fallback 행(#268 capped)·전파·재보도 행은 손대지 않는다."""
    v2rows = [r for r in rows if _mirror_row(r)]
    if not v2rows:
        return rows
    raised = _repeat_human_ids([r.get('id') for r in v2rows], level='긴급')
    drop = {r.get('id') for r in v2rows}
    if raised is not None:
        drop -= {r.get('id') for r in v2rows if r.get('id') in raised}
        nofb = [r for r in v2rows if r.get('id') not in raised]
        if nofb:
            try:
                _mirror_nofb_warn(nofb)
            except Exception as e:
                print(f'[거울] 학습 기록 없는 올림 경고 실패(무시): {str(e)[:80]}')
    return [r for r in rows if r.get('id') not in drop]


def _mirror_nofb_warn(rows: list) -> int:
    """「표지 ∧ 지금 긴급 ∧ 사람 증거 없음 ∧ 복원 도장 없음」 기사 → 운영자 봇 「⚠️ 올렸는데 학습 기록이 없어 안 나갔습니다」 + ⬆ 버튼
    (누르면 operator_set_urgency가 학습 행만 채우고 다음 수집이 보낸다). 기사당 한 번 — 알린 id는 app_config _MIRROR_NOFB_MARK에
    {id: 시각}(72시간 뒤 지운다). 반환 = 알린 기사 수."""
    now = datetime.now(timezone.utc)
    seen = {}
    try:
        mk = sb.table('app_config').select('value').eq('key', _MIRROR_NOFB_MARK).limit(1).execute().data or []
        raw = mk[0].get('value') if mk else None
        seen = json.loads(raw) if isinstance(raw, str) and raw else (raw if isinstance(raw, dict) else {})
    except Exception as e:
        print(f'[거울] 경고 기록 읽기 실패 — 이번 실행은 경고 안 함: {str(e)[:80]}')
        return 0
    keep = {k: v for k, v in (seen or {}).items()
            if (_v2_ts(v) or now) > now - timedelta(hours=URGENCY_RESTORE_LOOKBACK_H)}
    new = [r for r in rows if r.get('id') and r.get('id') not in keep]
    if not new or not TELEGRAM_BOT_TOKEN or not TELEGRAM_CHAT_ID:
        return 0
    lines = [f'{k}. ⚠️ 올렸는데 학습 기록이 없어 구독자에게 안 나갔습니다: {r.get("title", "")}' for k, r in enumerate(new, 1)]
    tail = '(긴급이 맞으면 번호를 누르세요 — 학습 기록을 채우고 다음 수집 때 나갑니다)'
    sent = []
    for idxs in _button_chunks([len(x) + 1 for x in lines], len(tail) + 1):
        text = '\n'.join(lines[j] for j in idxs) + '\n' + tail
        markup = _up_markup([(j + 1, _news_id_for_button(new[j])) for j in idxs])
        kw = {'reply_markup': markup} if markup else {}
        if notify.send_telegram(text, chat_id=TELEGRAM_CHAT_ID, disable_web_page_preview=True, **kw):
            sent += [new[j].get('id') for j in idxs]
    if sent:
        keep.update({i: now.isoformat() for i in sent})
        try:
            sb.table('app_config').upsert({'key': _MIRROR_NOFB_MARK, 'value': json.dumps(keep, ensure_ascii=False)},
                                          on_conflict='key').execute()
        except Exception as e:
            print(f'[거울] 경고 기록 저장 실패(다음 실행이 다시 알릴 수 있음): {str(e)[:80]}')
        print(f'[거울] 학습 기록 없는 올림 {len(sent)}건 운영자 경고')
    return len(sent)


def _mirror_raise_notes(items: list) -> None:
    """새 기준이 내린 기사(_mirror_row)를 올렸는데 발행이 MIRROR_RAISE_NOTE_H시간 넘게 지났으면 구독자 알림에 「⏱ 발행 MM-DD HH:MM」 한 줄
    (14-11 C7 — 복원 큐 행에만, subscriber_notify.format_news_item의 선택 키 `_note`). 발행 시각을 못 읽으면 안 붙인다."""
    cut = datetime.now(timezone.utc) - timedelta(hours=MIRROR_RAISE_NOTE_H)
    for it in items or []:
        if not _mirror_row(it) or not it.get('published_at'):
            continue
        try:
            from dateutil import parser as _dtp3
            pub = _dtp3.parse(str(it['published_at']))
            if pub.tzinfo is None:
                pub = pub.replace(tzinfo=KST)
        except Exception:
            continue
        if pub < cut:
            it['_note'] = '⏱ 발행 ' + pub.astimezone(KST).strftime('%m-%d %H:%M')


def _recent_restore_exists() -> bool:
    """최근 MIRROR_RECENT_RESTORE_MIN분 안에 복원 도장(urgency_check_restored_at)이 찍힌 기사가 있나(14-11 C4) — 있으면 main이 그 실행에서도
    즉시 배달을 한 번 부른다(앞 실행이 넣은 복원 행이 발송 보류 분을 지나 다음 정시까지 밀리지 않게). 조회 실패 = 없음."""
    try:
        since = (datetime.now(timezone.utc) - timedelta(minutes=MIRROR_RECENT_RESTORE_MIN)).isoformat()
        return bool(sb.table('news_feed').select('id').gte('urgency_check_restored_at', since).is_('origin', 'null')
                    .limit(1).execute().data)
    except Exception as e:
        print(f'[거울] 최근 복원 조회 실패(무시): {str(e)[:80]}')
        return False


# ═══════════════════════════════════════════════════════
#  mirror 내림 목록(14-11 B1~B4) — 운영자 봇 「🔽 새 기준이 내린 기사 N건」 + 줄마다 「⬆ N」
#  후보는 이번 실행의 새 기사가 아니라 **DB 상태**(B1): 표지 impact·check ∧ urgency_grader 'v2' ∧ urgency_listed_at 없음 ∧ 지금 긴급 아님
#  ∧ 공통 feedback 행 없음 ∧ origin 없음 ∧ 수집 24시간 안(∧ 수집 때 발행 24시간 안 — 옛 흐름의 알림 후보만, 14-3 7). 도장은 **발송 성공 뒤**.
#  접기(B2)는 측정 스크립트 measure/m50_rev.py ㉡(chain 0)의 규칙을 옮긴 mirror_fold — 운영 억제(_suppress_core·cluster_star)를 쓰지 않는다.
#  억제 기록 표(alert_suppress_log)에는 쓰지 않는다(사내 다리가 읽는다) — 상태는 urgency_listed_at·urgency_list_of에만.
# ═══════════════════════════════════════════════════════
MIRROR_LIST_LOOKBACK_H = 24        # 후보 — 수집 뒤 이 시간 안(넘으면 하루 줄의 「24시간 넘긴 미발송」)
MIRROR_LIST_MAX = 200              # 한 실행의 후보 조회 상한(밀린 날 방어)
MIRROR_FOLD_POOL_D = 3             # 비교군 — 3일 안의 공통 큐 'urgent' 행 기사 + 3일 안 목록 줄
MIRROR_FOLD_FRESH_H = 18           # 걸린 기사의 나이가 이 시간 안이면 접는다(넘으면 새 줄 — late)
MIRROR_FOLD_ALERT_SLACK_S = 120    # 후보 수집 뒤 이 초를 넘겨 나간 알림은 비교군에서 뺀다(측정과 같은 뜻 — 그 기사의 실행 때는 없던 알림)
MIRROR_LIST_REASON_MAX = 60        # 줄마다 새 기준의 이유(urgency_reason) 앞 60자
MIRROR_LIST_SILENT = True          # 운영자 결정 D1 ㉮ 「바로, 소리 없이」 — 수집마다 한 통, 알림음 없음
_MIRROR_LIST_COLS = 'id,title,url,urgency_reason,urgency_lowered_by,created_at,published_at'


def mirror_fold(cands: list, alerts: list, prior_lines: list = ()) -> tuple:
    """measure/m50_rev.py ㉡(chain 0)의 접기를 그대로 옮긴 순수 함수(AI 0 · DB 0) — 시험이 측정 스냅숏에서 같은 줄을 내는지 대조한다.
    cands = 후보(수집 순서) [{'id', 'title', 't'(수집 시각, 초), 'now'(이 후보를 보는 실행 시각, 초), …}],
    alerts = 이미 나간 알림 기사 [{'id', 'title', 't'}], prior_lines = 앞 실행들의 목록 줄 [{'id', 'title', 't'}].
    후보마다: 비교군(알림 + 앞 줄 + 이번에 만든 줄) 가운데 now − 3일 ≤ t ≤ now(알림은 후보 수집 + 120초 뒤 것 제외)를 최신부터 보고 처음
    is_followup(공유 낱말 ≥ 3 ∧ 국면 신호 없음)인 것이 걸리면, 그 걸린 기사의 나이가 18시간 안일 때 — 알림이면 to_alert(싣지 않음),
    이번 줄이면 그 줄의 kids(「외」), 앞 줄이면 to_prior. 그 밖이면 새 줄(late = 걸렸지만 18시간을 넘음).
    반환 (lines = [{'item', 'kids', 'late'}], to_alert = [(후보, 알림)], to_prior = [(후보, 앞 줄)])."""
    import news_dedup
    ek = news_dedup.extract_keywords
    pool = [(a['t'], a['title'], ek(a['title']), ('A', a), a['t']) for a in alerts]
    pool += [(p['t'], p['title'], ek(p['title']), ('P', p), p['t']) for p in prior_lines]
    lines, to_alert, to_prior = [], [], []
    day3, fresh = MIRROR_FOLD_POOL_D * 86400, MIRROR_FOLD_FRESH_H * 3600
    for c in cands:
        now, kw, hit = c['now'], ek(c['title']), None
        for p in sorted((p for p in pool if now - day3 <= p[0] <= now
                         and not (p[3][0] == 'A' and p[0] > c['t'] + MIRROR_FOLD_ALERT_SLACK_S)), key=lambda p: -p[0]):
            if news_dedup.is_followup(kw, p[2], c['title'], p[1]):
                hit = p
                break
        if hit and now - hit[4] < fresh:
            kind, obj = hit[3]
            if kind == 'A':
                to_alert.append((c, obj))
            elif kind == 'L':
                obj['kids'].append(c)
            else:
                to_prior.append((c, obj))
        else:
            line = {'item': c, 'kids': [], 'late': bool(hit)}
            lines.append(line)
            pool.append((c['t'], c['title'], kw, ('L', line), c['t']))
    return lines, to_alert, to_prior


def _mirror_list_candidates(now: datetime):
    """B1 후보(DB 상태) → 행 목록(수집 순서). 공통 feedback 조회가 실패하면 None(이번 실행은 보내지 않는다 — 다음 실행에서 다시)."""
    since = (now - timedelta(hours=MIRROR_LIST_LOOKBACK_H)).isoformat()
    rows = sb.table('news_feed').select(_MIRROR_LIST_COLS) \
        .in_('urgency_lowered_by', [URGENCY_LOWERED_IMPACT, 'check']).eq('urgency_grader', 'v2') \
        .is_('urgency_listed_at', 'null').neq('urgency', '긴급').is_('origin', 'null').gte('created_at', since) \
        .order('created_at').limit(MIRROR_LIST_MAX).execute().data or []
    out = []
    for r in rows:
        ct = _v2_ts(r.get('created_at'))
        if r.get('id') and ct is not None and is_within_24h(r, ct - timedelta(hours=24)):
            out.append(r)
    if not out:
        return []
    fb = _repeat_human_ids([r['id'] for r in out])
    if fb is None:
        return None
    return [r for r in out if r['id'] not in fb]


def _mirror_fold_pool(now: datetime) -> tuple:
    """B2 비교군 → (알림 [{'id','title','t'}], 앞 줄 [{'id','title','t'}]). 알림 = 3일 안 공통 큐 'urgent' 행의 기사(운영자가 나중에 내린
    알림도 포함 — 큐 행은 남는다), t = 그 기사의 수집 시각(측정과 같다). 실패는 던진다(부르는 쪽이 이번 실행을 건너뛴다)."""
    since = (now - timedelta(days=MIRROR_FOLD_POOL_D)).isoformat()
    q = sb.table('subscriber_queue').select('news_url').eq('topic', 'urgent').gte('created_at', since) \
        .limit(3000).execute().data or []
    urls = sorted({r.get('news_url') for r in q if r.get('news_url')})
    alerts = []
    for i in range(0, len(urls), 100):
        for r in sb.table('news_feed').select('id,title,url,created_at').in_('url', urls[i:i + 100]).execute().data or []:
            t = _v2_ts(r.get('created_at'))
            if t is not None and r.get('title'):
                alerts.append({'id': r.get('id'), 'title': r['title'], 't': t.timestamp()})
    alerts.sort(key=lambda a: a['t'])
    prior = []
    for r in sb.table('news_feed').select('id,title,created_at').not_.is_('urgency_listed_at', 'null') \
            .is_('urgency_list_of', 'null').is_('origin', 'null').gte('created_at', since).order('created_at') \
            .limit(1000).execute().data or []:
        t = _v2_ts(r.get('created_at'))
        if t is not None and r.get('title'):
            prior.append({'id': r.get('id'), 'title': r['title'], 't': t.timestamp()})
    return alerts, prior


def _mirror_stamp(ids: list, list_of, when: str) -> int:
    """목록 도장 — 아직 도장 없는 행만(조건부 UPDATE). list_of = 접힌 대상 id(제 줄이면 None). 반환 = 찍은 행 수, 실패는 로그만."""
    ids = [i for i in ids if i]
    if not ids:
        return 0
    try:
        got = sb.table('news_feed').update({'urgency_listed_at': when, 'urgency_list_of': list_of}) \
            .in_('id', ids).is_('urgency_listed_at', 'null').execute().data or []
        return len(got)
    except Exception as e:
        print(f'[거울 목록] 도장 실패({len(ids)}건 — 다음 실행이 다시 보낼 수 있음): {str(e)[:80]}')
        return 0


def _mirror_list_blocks(lines: list) -> tuple:
    """목록 줄 → (HTML 블록들, 평문 블록들, 기사 id들). 줄 = 번호 · 제목(링크) · 「외 N건」(같은 통 안에서 접힌 것) + 새 기준의 이유 한 줄(B3)."""
    import html as _html
    bh, bp, ids = [], [], []
    for k, line in enumerate(lines, 1):
        r = line['item']['row']
        title, url = str(r.get('title') or ''), str(r.get('url') or '')
        more = f' (외 {len(line["kids"])}건)' if line['kids'] else ''
        reason = re.sub(r'\s+', ' ', str(r.get('urgency_reason') or '')).strip()[:MIRROR_LIST_REASON_MAX]
        if r.get('urgency_lowered_by') == 'check':          # v2 영역 상한(14-3 9 — 옛 「🔽 v2 영역 상한에서 내림」 줄을 합쳤다)
            reason = '영역 상한' + (f' · {reason}' if reason else '')
        te = _html.escape(title, quote=False)
        head = f'<a href="{_html.escape(url, quote=True)}">{te}</a>' if url else te
        bh.append([f'<b>{k}.</b> {head}{_html.escape(more, quote=False)}']
                  + ([f'   <i>{_html.escape(reason, quote=False)}</i>'] if reason else []))
        bp.append([f'{k}. {title}{more}'] + ([f'   {reason}'] if reason else []) + ([f'   {url}'] if url else []))
        ids.append(_news_id_for_button(r))
    return bh, bp, ids


def send_mirror_list() -> dict:
    """mirror 꼬리일 때 매 실행(알림·큐·즉시 배달 뒤): 후보 → 접기 → 운영자 봇(소리 없이, 8줄·3,500자마다 한 통, 통마다 제 ⬆ 버튼) → 도장.
    알림·앞 줄에 접힌 후보는 메시지 없이 바로 도장(urgency_list_of = 접힌 대상). 통 발송이 실패하면 그 통의 줄·외는 도장을 안 찍는다
    (다음 실행이 다시). 반환 = 집계 dict. 어떤 예외도 밖으로 던지지 않는다."""
    stat = {'cands': 0, 'lines': 0, 'kids': 0, 'to_alert': 0, 'to_prior': 0, 'sent_lines': 0, 'failed_chunks': 0}
    if not mirror_tail_on():
        return stat
    now = datetime.now(timezone.utc)
    try:
        rows = _mirror_list_candidates(now)
        if rows is None:
            print('[거울 목록] 학습 기록 조회 실패 — 이번 실행은 보내지 않음(다음 실행에서 다시)')
            return stat
        if not rows:
            return stat
        alerts, prior = _mirror_fold_pool(now)
    except Exception as e:
        print(f'[거울 목록] 후보·비교군 조회 실패 — 이번 실행은 보내지 않음: {str(e)[:100]}')
        return stat
    cands = [{'id': r['id'], 'title': str(r.get('title') or ''), 't': _v2_ts(r.get('created_at')).timestamp(),
              'now': now.timestamp(), 'row': r} for r in rows]
    lines, to_alert, to_prior = mirror_fold(cands, alerts, prior)
    when = now.isoformat()
    stat.update(cands=len(cands), lines=len(lines), kids=sum(len(x['kids']) for x in lines),
                to_alert=len(to_alert), to_prior=len(to_prior))
    for c, a in to_alert:                                   # 이미 알린 사건의 재보도 — 싣지 않는다
        _mirror_stamp([c['id']], a.get('id'), when)
    for c, p in to_prior:                                   # 앞 실행의 줄과 같은 사건 — 봇에 다시 안 보인다(화면에는 있다)
        _mirror_stamp([c['id']], p.get('id'), when)
    if lines and TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID:
        bh, bp, ids = _mirror_list_blocks(lines)
        total = len(lines)

        def head(part):
            return f'🔽 새 기준이 내린 기사 {total}건{part} — 긴급이 맞으면 번호를 누르세요'
        sizes = [max(sum(len(x) + 1 for x in bh[j]), sum(len(x) + 1 for x in bp[j])) for j in range(total)]
        chunks = _button_chunks(sizes, len(head(f' ({total}/{total})')) + 1)
        m = len(chunks)
        for c_no, idxs in enumerate(chunks, 1):
            part = f' ({c_no}/{m})' if m > 1 else ''
            markup = _up_markup([(j + 1, ids[j]) for j in idxs])
            kw = {'reply_markup': markup} if markup else {}
            text = '\n'.join([head(part)] + [x for j in idxs for x in bh[j]])
            ok = notify.send_telegram(text, chat_id=TELEGRAM_CHAT_ID, parse_mode='HTML', disable_web_page_preview=True,
                                      disable_notification=MIRROR_LIST_SILENT, **kw)
            if not ok:                                      # 평문 재발송에도 같은 버튼(B3)
                plain = '\n'.join([head(part)] + [x for j in idxs for x in bp[j]])
                ok = notify.send_telegram(plain, chat_id=TELEGRAM_CHAT_ID, disable_web_page_preview=True,
                                          disable_notification=MIRROR_LIST_SILENT, **kw)
            if not ok:
                stat['failed_chunks'] += 1
                continue
            for j in idxs:
                _mirror_stamp([lines[j]['item']['id']], None, when)
                _mirror_stamp([k['id'] for k in lines[j]['kids']], lines[j]['item']['id'], when)
                stat['sent_lines'] += 1
    print(f"[거울 목록] 후보 {stat['cands']} → 줄 {stat['lines']}(외 {stat['kids']}) · 알림에 접힘 {stat['to_alert']} · 앞 줄에 접힘 "
          f"{stat['to_prior']} · 보낸 줄 {stat['sent_lines']}" + (f" · 실패 통 {stat['failed_chunks']}" if stat['failed_chunks'] else ''))
    return stat


def rejudge_mirror_pending() -> int:
    """'미판정' 기록(기록용 v1 실패) 다시 판정(14-11 A2) — 실효 모드 mirror일 때만, 수집 24시간 안 · 실행당 20건 · 합계 90초. 저장된 제목·
    검색 요약(screen_text)·본문으로 같은 요청(mirror_v1_record) + 같은 낱말 하한. 긴급이 나오면 표지 'impact'를 붙인다 — 조건부 UPDATE
    (아직 긴급 아님 ∧ 표지 없음 ∧ 공통 feedback 행 없음; 증거 조회가 실패하면 그 기사는 미판정으로 두고 다음 실행에서 다시).
    반환 = 기록을 채운 행 수. 어떤 예외도 밖으로 던지지 않는다."""
    if _URGENCY_GRADER_RUN[0] != 'mirror':
        return 0
    try:
        since = (datetime.now(timezone.utc) - timedelta(hours=URGENCY_MIRROR_REJUDGE_H)).isoformat()
        rows = sb.table('news_feed').select('id,title,content,screen_text,urgency,urgency_lowered_by') \
            .eq('urgency_v1_grade', URGENCY_MIRROR_PENDING).eq('urgency_grader', 'v2').is_('origin', 'null') \
            .gte('created_at', since).order('created_at').limit(URGENCY_MIRROR_REJUDGE_MAX).execute().data or []
    except Exception as e:
        print(f'[거울 v1] 미판정 조회 실패(무시): {str(e)[:80]}')
        return 0
    if not rows:
        return 0
    rules = load_urgency_rules()
    t0, finals = time.monotonic(), {}
    for r in rows:
        if time.monotonic() - t0 > URGENCY_MIRROR_V1_BUDGET_S:
            break
        title, summ = r.get('title') or '', r.get('screen_text') or ''
        hit = urgency_rules.match_urgency_rules(rules, title, summ)
        if hit and hit['mode'] == 'set':                    # v2 행이라 없어야 하지만 — 두 기준이 같다
            finals[r['id']] = hit['level']
            continue
        raw = '긴급' if (hit and hit['level'] == '긴급') else mirror_v1_record(title, r.get('content') or '', summ)
        finals[r['id']] = _mirror_v1_final(raw, hit)
    imp = [r for r in rows if finals.get(r['id']) == '긴급' and r.get('urgency') != '긴급' and not r.get('urgency_lowered_by')]
    fb = _repeat_human_ids([r['id'] for r in imp]) if imp else set()
    imp_ids = {r['id'] for r in imp}
    written, labelled = 0, 0
    for r in rows:
        v = finals.get(r['id'])
        if v is None or v == URGENCY_MIRROR_PENDING or (r['id'] in imp_ids and fb is None):
            continue
        try:
            got = sb.table('news_feed').update({'urgency_v1_grade': v}).eq('id', r['id']) \
                .eq('urgency_v1_grade', URGENCY_MIRROR_PENDING).execute().data or []
            written += len(got)
            if got and r['id'] in imp_ids and r['id'] not in fb:
                lab = sb.table('news_feed').update({'urgency_lowered_by': URGENCY_LOWERED_IMPACT}).eq('id', r['id']) \
                    .neq('urgency', '긴급').is_('urgency_lowered_by', 'null').execute().data or []
                labelled += len(lab)
        except Exception as e:
            print(f'[거울 v1] 다시 판정 저장 실패(무시): {str(e)[:80]}')
    print(f'[거울 v1] 미판정 {len(rows)}건 다시 판정 — 기록 {written} · 새 기준 내림 표지 {labelled}')
    return written


def _mirror_daily_text(now_kst: datetime) -> str:
    """하루 줄(B4)의 거울 부분 — 어제(KST) 판정기 분포(v2 · v1-fallback · 규칙 · 옛 기준 미판정) · 목록 줄 · 접힘, 지금 기준
    24시간을 넘긴 미발송(목록 후보 조건 그대로) · 7일 올림 · 「올렸는데 안 나간 것」(표지 ∧ v2 ∧ 지금 긴급 ∧ 복원 도장 없음 ∧ 1시간 경과).
    실패하면 ''(하루 줄의 v2 부분만 나간다)."""
    try:
        start = (now_kst - timedelta(days=1)).replace(hour=0, minute=0, second=0, microsecond=0)
        s, e = start.astimezone(timezone.utc).isoformat(), (start + timedelta(days=1)).astimezone(timezone.utc).isoformat()
        now = datetime.now(timezone.utc)
        lab = [URGENCY_LOWERED_IMPACT, 'check']
        rows = sb.table('news_feed').select('urgency_grader,urgency_v1_grade').gte('created_at', s).lt('created_at', e) \
            .is_('origin', 'null').limit(5000).execute().data or []
        dist = {}
        for r in rows:
            dist[r.get('urgency_grader') or '-'] = dist.get(r.get('urgency_grader') or '-', 0) + 1
        pending = sum(1 for r in rows if r.get('urgency_v1_grade') == URGENCY_MIRROR_PENDING)
        listed = sb.table('news_feed').select('urgency_list_of').gte('urgency_listed_at', s).lt('urgency_listed_at', e) \
            .is_('origin', 'null').limit(5000).execute().data or []
        n_lines = sum(1 for r in listed if not r.get('urgency_list_of'))
        unsent = sb.table('news_feed').select('id,created_at,published_at').in_('urgency_lowered_by', lab) \
            .eq('urgency_grader', 'v2').is_('urgency_listed_at', 'null').neq('urgency', '긴급').is_('origin', 'null') \
            .lt('created_at', (now - timedelta(hours=MIRROR_LIST_LOOKBACK_H)).isoformat()) \
            .gte('created_at', (now - timedelta(hours=URGENCY_RESTORE_LOOKBACK_H)).isoformat()).limit(500).execute().data or []
        unsent = [r for r in unsent if _v2_ts(r.get('created_at')) is not None
                  and is_within_24h(r, _v2_ts(r.get('created_at')) - timedelta(hours=24))]
        if unsent:
            fb = _repeat_human_ids([r['id'] for r in unsent]) or set()
            unsent = [r for r in unsent if r['id'] not in fb]
        week_up = sb.table('news_feed').select('id').in_('urgency_lowered_by', lab).eq('urgency_grader', 'v2') \
            .is_('origin', 'null').gte('urgency_check_restored_at', (now - timedelta(days=7)).isoformat()) \
            .limit(500).execute().data or []
        stuck = sb.table('news_feed').select('id').in_('urgency_lowered_by', lab).eq('urgency_grader', 'v2') \
            .eq('urgency', '긴급').is_('urgency_check_restored_at', 'null').is_('origin', 'null') \
            .gte('created_at', (now - timedelta(hours=URGENCY_RESTORE_LOOKBACK_H)).isoformat()) \
            .lt('created_at', (now - timedelta(hours=1)).isoformat()).limit(500).execute().data or []
        return (f"🪞 거울 — {start.strftime('%Y-%m-%d')} 판정 v2 {dist.get('v2', 0)} · v1-fallback {dist.get('v1-fallback', 0)}"
                f" · 규칙 {dist.get('rule', 0)} · 옛 기준 미판정 {pending} | 목록 줄 {n_lines} · 접힘 {len(listed) - n_lines}"
                f" | 24시간 넘긴 미발송 {len(unsent)} · 올림(7일) {len(week_up)} · 올렸는데 안 나간 것 {len(stuck)}")
    except Exception as e:
        print(f'[거울] 하루 줄 집계 실패(무시): {str(e)[:100]}')
        return ''


def run_audience_alerts(stage: str, new_items=None, cutoff_24h=None, channels=ALERT_CHANNELS) -> int:
    """받는 단위별 알림(#252). stage 'collect' = main이 공통 큐 적재 직후(new_items = save_new_items 반환 — 그중 이번
    실행에 새로 저장된 기사만), 'late' = 문장 판정 대기 처리 뒤(_LATE_ALERT_PAIRS). cutoff_24h = main의 24시간 기준.
    channels — main은 'collect'를 ('긴급',) → 즉시 배달 → ('보통',)으로 나눠 부른다(준비 결과는 _AUD_CTX로 한 번만 읽는다).
    반환 = 이번 호출에서 큐에 넣은 '긴급' 행 수(즉시 배달 호출은 부르는 쪽이 정한다 — 보통만 들어갔으면 부르지 않는다).
    **어떤 예외도 밖으로 던지지 않는다**(fail-open — 수집·공통 알림·즉시 배달·heartbeat를 막지 않는다)."""
    try:
        ctx = _AUD_CTX.get(stage) if stage == 'collect' else None
        if ctx is None or ctx.get('new_items') is not new_items:
            ctx = _audience_prepare(stage, new_items, cutoff_24h)
            if stage == 'collect':
                _AUD_CTX['collect'] = ctx
        if ctx.get('empty'):
            return 0
        ctx['t0'] = time.monotonic()        # 이번 채널 묶음의 시작 — 사건 묶기 AI 전체 예산(ALERT_AI_BUDGET_S)의 기준
        return _audience_channels(ctx, tuple(channels))
    except Exception as e:
        _AUD_STATS['오류'] += 1
        print(f'[팀 알림] {stage} 오류(무시 — 수집·공통 알림은 그대로): {str(e)[:160]}')
        return 0


def _audience_prepare(stage: str, new_items, cutoff_24h) -> dict:
    """후보·받는 단위·규칙·팀 행·기록 확인을 읽는다(읽기는 모두 재시도 — R5). 할 일이 없으면 {'empty': True}.
    단위를 계산할 수 없게 만드는 조회 실패는 ctx['broken'](단위별)·ctx['broken_all']에 이유로 남긴다 — 'collect' 긴급 채널은
    공통 결과 복사로 대체, 그 밖은 건너뛴다(_audience_channels)."""
    empty = {'new_items': new_items, 'empty': True}
    cut = cutoff_24h or (datetime.now(KST) - timedelta(hours=24))
    # ① 후보(메모리) — 없으면 조회 0번
    if stage == 'collect':
        cands = [it for it in (new_items or []) if it.get('url') and it.get('url') in _INSERTED_IDS
                 and not it.get('origin') and is_within_24h(it, cut)]
        if not cands:
            return empty
        pairs = {}
    elif stage == 'late':
        pairs = {t: {n: dict(r) for n, r in m.items()} for t, m in _LATE_ALERT_PAIRS.items() if m}
        if not pairs:
            return empty
        cands = []
    else:
        print(f'[팀 알림] 알 수 없는 단계 {stage!r} — 건너뜀')
        return empty

    # ② 받는 단위 — 활성·주요 뉴스 켜진 구독자. 단위가 없으면 여기서 끝(조회 1번). 끝내 못 읽으면 단위를 모르니 팀 알림 없음
    try:
        subs = _db_retry(lambda: sb.table('telegram_subscribers').select('team_id,division,news_level')
                         .eq('active', True).eq('topic_urgent', True).execute(), 'telegram_subscribers').data or []
    except Exception as e:
        _AUD_STATS['오류'] += 1
        print(f'[팀 알림] 구독자 목록 조회 실패 — 이번 실행은 팀 알림 없음(받는 단위를 모름): {str(e)[:80]}')
        return empty
    broken = {}                                  # 단위 → 계산할 수 없는 이유
    teams = []
    if any(s.get('division') for s in subs):
        try:
            teams = _db_retry(lambda: sb.table('teams').select('id,division,name,sort_order')
                              .order('sort_order').order('id').execute(), 'teams').data or []
        except Exception as e:
            _AUD_STATS['오류'] += 1
            teams = None
            print('[팀 알림] 팀 목록 조회 실패 — 이번 실행 실장 단위는 '
                  + ('긴급만 공통 결과로 대체' if stage == 'collect' else '건너뜀') + f': {str(e)[:80]}')
    units = _alert_units(subs, teams or [])
    if teams is None:
        for a, u in units.items():
            if u['kind'] == 'd':
                broken[a] = '팀 목록 조회 실패'
    if stage == 'late':                          # 공통값은 문장 판정으로 바뀌지 않는다 — 그 팀이 든 팀·실장 단위만
        units = {a: u for a, u in units.items() if u['kind'] != 'c' and set(u['team_ids']) & set(pairs)}
    if not units:
        if stage == 'late':
            _LATE_ALERT_PAIRS.clear()            # 받을 단위가 없다 — 할 일 끝
        return empty
    _AUD_STATS['units'] = max(_AUD_STATS['units'], len(units))

    # ③ 규칙 — 표 조회 실패면 그 실행은 팀 규칙 행을 하나도 쓰지 않았다(_split_team_rules {}) → 팀 등급은 사실 공통값(R3)
    rules_by_id = {}
    if any(u['kind'] != 'c' for u in units.values()):
        load_team_urgency_rules()                # 이미 읽었으면 캐시(조회 0번)
        if _TEAM_RULES_ENABLED is None:
            print('[팀 알림] 규칙 조회 실패 — 이번 실행 팀 등급은 공통값으로')
        rules_by_id = _TEAM_RULES_ENABLED or {}
    # ③-1 팀 설정(#342) — 팀 단위가 있을 때만 읽는다(실행당 한 번). own 모드 팀이 있는데 규칙을 못 쓰면 그 팀은 이번 실행 기사를
    #      전부 못 받는다(따르는 팀은 공통값으로 받는다) — 조용히 지나가지 않게 오류 수에 넣는다(설계 §4-2 ⑦)
    if any(u['kind'] == 't' for u in units.values()):
        load_team_news_settings()
        own = sorted({_team_of_unit(u) for u in units.values() if _is_own_unit(u)})
        if own:
            loaded = load_team_urgency_rules()
            miss = [t for t in own if _TEAM_RULES_ENABLED is None
                    or (t not in loaded and any(r.get('team_id') == t for r in _TEAM_RULES_ENABLED.values()))]
            if miss:
                _AUD_STATS['오류'] += 1
                print(f'[팀 알림] own 모드 {len(miss)}팀 규칙을 이번 실행에 못 씀(조회 실패·형식 오류) — 그 팀은 이번 실행 기사 없음')
    team_names = {t.get('id'): t.get('name') for t in (teams or [])}

    # ④ 'late' 후보 — 기사 읽기에 성공한 뒤에만 _LATE_ALERT_PAIRS를 비운다(R5). R2: 판정 행이 기사 저장 직후 생긴 것만
    late_ok = {}                                 # (팀, 기사) → 수집 경로로 인정한 참 판정 규칙 id
    if stage == 'late':
        want = sorted({n for t, m in pairs.items() for n in m if any(t in u['team_ids'] for u in units.values())})
        try:
            rows = []
            _late_cols = _ALERT_LATE_COLS + _repeat_extra_cols()
            for part in _chunks(want, ALERT_ID_CHUNK):
                rows += _db_retry(lambda p=part: sb.table('news_feed').select(_late_cols).in_('id', p).execute(),
                                  'news_feed').data or []
            rows = _prelower(rows)               # 재보도로 내린 기사는 내리기 전 등급으로(R1 — 꺼져 있으면 그대로, DB 0)
        except Exception as e:
            _AUD_STATS['오류'] += 1
            print(f'[팀 알림] 늦은 판정 기사 조회 실패 — 이번 실행 늦은 알림 없음: {str(e)[:80]}')
            return empty
        _LATE_ALERT_PAIRS.clear()
        created = {n.get('id'): n.get('created_at') for n in rows}
        for t, m in pairs.items():
            for nid, req in m.items():
                ok = {rid for rid, at in req.items() if _late_gap_ok(at, created.get(nid))}
                if ok:
                    late_ok[(t, nid)] = ok
        rows.sort(key=lambda n: (str(n.get('created_at') or ''), str(n.get('id') or '')), reverse=True)   # 최신 = 대표
        # origin: 없음(공통 경로) 또는 'team'(팀 전용 #342 — _aud_trip이 그 팀 't' 단위에서만 후보로 쓴다). 'issuemap'은 아니다(#236)
        cands = [n for n in rows if n.get('id') and n.get('url') and (not n.get('origin') or n.get('origin') == 'team')
                 and is_within_24h(n, cut) and any((t, n['id']) in late_ok for t in pairs)]
        if not cands:
            return empty
        nid_of = {n['url']: n['id'] for n in cands}
    else:
        nid_of = {it['url']: _INSERTED_IDS[it['url']] for it in cands}

    ctx = {'new_items': new_items, 'empty': False, 'stage': stage, 'cands': cands, 'nid_of': nid_of, 'units': units,
           'auds': sorted(units), 'rules_by_id': rules_by_id, 'team_names': team_names, 'late_ok': late_ok,
           'need_teams': sorted({t for u in units.values() for t in u['team_ids']}), 'trows': {}, 'logged': set(),
           'broken': broken, 'broken_all': '', 'window': None, 'window_err': '', 'view': {}, 'ai': [0]}
    ctx['group_fn'] = (lambda titles, c=ctx['ai']: _group_same_event_memo(
        titles, timeout=ALERT_GROUP_TIMEOUT_S, max_retries=ALERT_GROUP_RETRIES, counter=c)) if ANTHROPIC_API_KEY else None
    ctx['match_fn'] = (lambda new, old, c=ctx['ai']: _match_prior_memo(
        new, old, timeout=ALERT_GROUP_TIMEOUT_S, max_retries=ALERT_GROUP_RETRIES, counter=c)) if ANTHROPIC_API_KEY else None

    # ⑤ 필요한 팀의 팀 행 — 먼저 후보만(비교군 창은 후보가 있는 단위·채널이 있을 때만). 못 읽으면 팀·실장 단위를 계산 못 함
    cand_ids = set(nid_of.values())
    try:
        _aud_load_team_rows(ctx, cand_ids)
    except Exception as e:
        _AUD_STATS['오류'] += 1
        print('[팀 알림] 팀 등급 조회 실패 — 이번 실행 팀·실장 단위는 '
              + ('긴급만 공통 결과로 대체' if stage == 'collect' else '건너뜀') + f': {str(e)[:80]}')
        for a, u in units.items():
            if u['kind'] != 'c':
                broken.setdefault(a, '팀 등급 조회 실패')

    # ⑥ 이미 기록된 (단위, 채널, 기사) — 뺀다('c'는 활성이 아니어도 본다 — 보통 기준 기록, R6). 묶음 = 기사 × 단위 × 2 ≤ 1,000
    log_auds = sorted(set(units) | {'c'})
    try:
        for part in _chunks(sorted(cand_ids), _id_chunk(len(log_auds) * 2)):
            data = _db_retry(lambda p=part: sb.table('subscriber_alert_log').select('audience,channel,news_id')
                             .in_('news_id', p).in_('audience', log_auds).execute(), 'subscriber_alert_log').data or []
            ctx['logged'].update((r.get('audience'), r.get('channel'), r.get('news_id')) for r in data)
    except Exception as e:
        _AUD_STATS['오류'] += 1
        ctx['broken_all'] = '기록 확인 조회 실패'
        print('[팀 알림] 기록 확인 조회 실패 — 이번 실행은 '
              + ('긴급만 공통 결과로 대체' if stage == 'collect' else '늦은 알림 없음') + f': {str(e)[:80]}')
    return ctx


def _aud_load_team_rows(ctx: dict, ids) -> None:
    """team_urgency(기사 in_ × 필요한 팀 in_) → ctx['trows'] {news_id: {team_id: 행}}. 묶음 = 1,000 // 팀 수(R8). 재시도, 실패는 예외."""
    if not ctx['need_teams'] or not ids:
        return
    for part in _chunks(sorted(ids), _id_chunk(len(ctx['need_teams']))):
        data = _db_retry(lambda p=part: sb.table('team_urgency').select('news_id,team_id,urgency,source,rule_id')
                         .in_('news_id', p).in_('team_id', ctx['need_teams']).execute(), 'team_urgency').data or []
        for r in data:
            ctx['trows'].setdefault(r.get('news_id'), {})[r.get('team_id')] = r


def _aud_window(ctx: dict) -> list:
    """비교군 창(3일, origin null, 최신순 페이지) + 그 창의 팀 행 — 처음 필요할 때 한 번(재시도). 실패하면 _AudSkip."""
    if ctx['window'] is None:
        if ctx['window_err']:
            raise _AudSkip(ctx['window_err'])
        try:
            cut3 = (datetime.now(KST) - timedelta(days=ALERT_WINDOW_DAYS)).isoformat()
            _wcols = _ALERT_WINDOW_COLS + _repeat_extra_cols()
            w = _db_retry(lambda: _fetch_pages(lambda: sb.table('news_feed').select(_wcols)
                                               .gte('created_at', cut3).is_('origin', 'null')
                                               .order('created_at', desc=True).order('id')), 'news_feed')
            w = _prelower(w)                     # 비교군의 공통값 = 내리기 전 등급(R1 — 꺼져 있으면 그대로, DB 0)
            _aud_load_team_rows(ctx, {x.get('id') for x in w if x.get('id')} - set(ctx['nid_of'].values()))
        except Exception as e:
            ctx['window_err'] = f'비교군 조회 실패: {str(e)[:80]}'
            _AUD_STATS['오류'] += 1
            print(f'[팀 알림] {ctx["window_err"]} — 계산이 필요한 단위는 '
                  + ('긴급만 공통 결과로 대체' if ctx['stage'] == 'collect' else '건너뜀'))
            raise _AudSkip(ctx['window_err'])
        ctx['window'] = w
    return ctx['window']


def _aud_team_window(ctx: dict) -> list:
    """팀 전용 기사 비교군(#342, 설계 §4-2 ④) — 3일 안 origin='team' 행 + 그 팀 행. 처음 필요할 때 한 번. 기본 창(_aud_window)과
    따로 두어 그 기사에 팀 행이 있는 팀의 't' 단위 계산에만 덧붙인다(다른 단위·'c' 보통 기준·복사 판정·리마인드 문턱 불변).
    실패하면 [](오류 수 +1, 팀 전용 기보도 없이 계산 — #44 '판정이 죽으면 시끄러운 쪽이 안전')."""
    if ctx.get('twindow') is None:
        try:
            cut3 = (datetime.now(KST) - timedelta(days=ALERT_WINDOW_DAYS)).isoformat()
            tw = _db_retry(lambda: _fetch_pages(lambda: sb.table('news_feed').select(_ALERT_WINDOW_COLS)
                                                .gte('created_at', cut3).eq('origin', 'team')
                                                .order('created_at', desc=True).order('id')), 'news_feed')
            _aud_load_team_rows(ctx, {x.get('id') for x in tw if x.get('id')} - set(ctx['nid_of'].values()))
            ctx['twindow'] = tw
        except Exception as e:
            _AUD_STATS['오류'] += 1
            print(f'[팀 알림] 팀 전용 비교군 조회 실패 — 팀 전용 기보도 없이 계산: {str(e)[:80]}')
            ctx['twindow'] = []
    return ctx['twindow']


def _aud_team_sent(ctx: dict, aud: str, ids: list) -> set:
    """그 단위(aud)에 발송 기록(outcome sent·remind, 채널 무관)이 있는 팀 전용 기사 id — 단위마다 한 번(ctx 메모).
    실패하면 빈 집합(팀 전용 기보도 없이 계산 — #44 「판정이 죽으면 시끄러운 쪽이 안전」, 오류 수 +1)."""
    memo = ctx.setdefault('tsent', {})
    if aud not in memo:
        got = set()
        try:
            for part in _chunks(sorted({i for i in ids if i}), ALERT_ID_CHUNK):
                data = _db_retry(lambda p=part: sb.table('subscriber_alert_log').select('news_id')
                                 .eq('audience', aud).in_('outcome', ['sent', 'remind']).in_('news_id', p).execute(),
                                 'subscriber_alert_log').data or []
                got.update(r.get('news_id') for r in data)
        except Exception as e:
            _AUD_STATS['오류'] += 1
            print(f'[팀 알림] 팀 전용 발송 기록 조회 실패 — 팀 전용 기보도 없이 계산: {str(e)[:80]}')
            got = set()
        memo[aud] = got
    return memo[aud]


def _aud_view(ctx: dict, aud: str, u: dict, w: dict):
    k = (aud, w.get('id'))
    if k not in ctx['view']:
        ctx['view'][k] = _unit_level_x(u, w.get('urgency'), ctx['trows'].get(w.get('id')), ctx['rules_by_id'],
                                       w.get('url'), alert=False)[0]
    return ctx['view'][k]


def _aud_late_team_ok(ctx: dict, team_id, nid, common=None, own: bool = False) -> bool:
    """R1 — 그 팀의 (참 판정·수집 경로) 문장 규칙이 지금 팀 행을 정했나: 팀 행 source='rule'이고 rule_id가 그 규칙이며,
    그 규칙이 등급을 **스스로 정했다**(set이거나 규칙 등급 > 지금 공통값). min 규칙이 지금 공통값보다 낮거나 같으면 팀 등급은
    공통값에서 온 것이다 — 수집 뒤 관리자가 공통을 올린 기사가 늦은 판정으로 팀 알림이 되지 않게(E5, 재검토 경미 1).
    own=True(own 모드 팀의 't' 단위 계산, #342 설계 §4-2 ⑤)면 앞 조건만 — own 팀에는 수집 단계에 공통값으로 나간 알림이 없어서
    min 규칙이 공통 긴급 기사를 뒤늦게 잡았을 때 여기서 안 보내면 영영 안 간다(E5의 예외 — 실장 단위에는 걸지 않는다)."""
    ok = ctx['late_ok'].get((team_id, nid))
    row = (ctx['trows'].get(nid) or {}).get(team_id)
    if not (ok and row and row.get('source') == 'rule' and row.get('rule_id') in ok):
        return False
    if own:
        return True
    r = (ctx.get('rules_by_id') or {}).get(row.get('rule_id')) or {}
    if r.get('mode') == 'set':
        return True
    return _LEVEL_RANK.get(r.get('level'), -1) > _LEVEL_RANK.get(common, -1)


def _aud_trip(ctx: dict, aud: str, u: dict, ch: str) -> list:
    """후보 [(item, 알림 등급, 그 등급을 본 팀)] — 그 채널 등급인 것만, 입력 순서 유지. 이미 기록된 (단위, 채널, 기사)는 빼고,
    보통 채널은 같은 단위의 긴급 기록이 있는 기사도 뺀다(R7). 'late'는 R1 조건(팀 단위 = 그 팀, 실장 = 최고 등급을 본 팀 중
    하나)을 통과한 기사만. 계산할 수 없는 단위면 _AudSkip."""
    reason = ctx['broken_all'] or ctx['broken'].get(aud)
    if reason:
        raise _AudSkip(reason)
    late, lg, out = ctx['stage'] == 'late', ctx['logged'], []
    own = _is_own_unit(u)
    for it in ctx['cands']:
        nid = ctx['nid_of'].get(it['url'])
        if not nid or (aud, ch, nid) in lg or (ch == '보통' and (aud, '긴급', nid) in lg):
            continue
        if it.get('origin') == 'team' and u['kind'] != 't':
            continue                             # 팀 전용 기사(#342)는 팀 단위에서만 — 실장·공통 단위 계산에는 넘기지 않는다
        ok_teams = [t for t in u['team_ids'] if _aud_late_team_ok(ctx, t, nid, it.get('urgency'), own=own)] \
            if late else None
        if late and not ok_teams:
            continue
        lv, tms = _unit_level_x(u, it.get('urgency'), ctx['trows'].get(nid), ctx['rules_by_id'], it.get('url'),
                                alert=True)
        if lv != ch or (late and not set(tms) & set(ok_teams)):
            continue
        out.append((it, lv, tms))
    return out


def _aud_compute(ctx: dict, aud: str, u: dict, ch: str, trip: list) -> dict:
    """핵심을 그 단위의 비교군·사슬로 돌린다 — 항목 dict는 복사(공통 포장이 쓴 표시는 떼어 냄), 사건 묶기는 짧은 제한."""
    window = _aud_window(ctx)
    items = [{k: v for k, v in it.items() if k not in _ALERT_STRIP} for it, _, _ in trip]
    excl = {it['url'] for it, _, _ in trip}
    keep = _ALERT_CMP[ch]
    rows = [w for w in window if w.get('url') not in excl and _aud_view(ctx, aud, u, w) in keep]
    tid = _team_of_unit(u)
    if tid is not None and _team_setting(tid):
        # 팀 전용 기사(#342, 설계 §4-2 ④) — 그 기사에 이 팀 행이 있을 때만 이 팀 't' 단위의 기보도로 덧붙인다(리마인드 문턱엔 안 넣음)
        # 그 단위에 **실제 발송 기록**(sent·remind)이 있는 팀 전용 행만(채점화면 §1·§6 A2) — 채점 기간(구독자 없음)에 참 판정을 받고
        # 한 번도 안 나간 행이 켠 뒤 「이미 알린 기사」로 읽혀 후속 보도를 억제하지 않게
        tw = _aud_team_window(ctx)
        sent = _aud_team_sent(ctx, aud, [w.get('id') for w in tw]) if tw else set()
        extra = [w for w in tw if w.get('url') not in excl and w.get('id') in sent
                 and tid in (ctx['trows'].get(w.get('id')) or {}) and _aud_view(ctx, aud, u, w) in keep]
        if extra:
            rows = sorted(rows + extra, key=lambda w: (str(w.get('created_at') or ''), str(w.get('id') or '')),
                          reverse=True)
    prior, prior_at = _prior_entries(rows, excl)
    group_fn, match_fn = ctx['group_fn'], ctx.get('match_fn')
    if (group_fn or match_fn) and time.monotonic() - ctx.get('t0', time.monotonic()) > ALERT_AI_BUDGET_S:
        # 채널 묶음 전체 예산 초과 — 남은 단위는 AI 없이(키워드 억제·별형 묶기만). 호출 하나의 20초 제한만으로는 팀 수만큼
        # 공통 즉시 배달이 밀린다(재검토 경미 2). AI 묶기·대조는 억제를 더하는 쪽이라 빼도 알림이 빠지지는 않는다(fail-open 방향).
        # T18(2026-09-30): 이때 ①이 넘긴 기사(키워드 일치 + 대표 18시간 초과)는 그 단위에 대조 없이 알림으로 나간다(🔁·보류 없음) —
        # 예산 초과는 호출이 멈추거나 느린 실행에서만 생기므로 '①-2를 못 쓰는 실행'과 같은 취급이다(운영자 결정 2).
        if not ctx.get('budget_logged'):
            ctx['budget_logged'] = True
            print(f'[팀 알림] 사건 묶기 AI 예산 {ALERT_AI_BUDGET_S}초 초과 — 이번 채널의 남은 단위는 AI 없이 계산')
        group_fn = match_fn = None
    # 리마인드 문턱(#256) — 같은 3일 창을 그 단위의 시각(_aud_view)으로 센다. 채널 등급 = keep(긴급 채널은 긴급만).
    remind_share = _event_share_fn(window, lambda w: _aud_view(ctx, aud, u, w) in keep)
    chain, sem_titles, chain_ok = _audience_chain(aud, ch)
    # 공통 R2·M 결과를 먼저 적용(설계 §3-2.8·§3-3.7) — 스위치 judge가 on이고 긴급 채널일 때만. 공통 결과를 복사하지 않는 단위
    # (own 모드·매체 조건, #342)는 뺀다. 꺼져 있으면 인자 자체를 넘기지 않는다(종전 호출 그대로).
    _rk = {}
    crep = _aud_common_repeat(ctx, u, ch)
    if crep:
        # 재검토 F5(2026-12-11) — 공통의 「묶음」(재보도·같은 만남) 결과는 **그 단위가 견준 기사를 받았을 때만** 따른다: 견준 기사가
        # 이 단위의 비교군(prior — 위에서 이미 계산, AI 0)이나 이번 후보에 있을 때. 팀의 사람 수정·set 규칙으로 견준 기사가 이
        # 단위에서 긴급이 아니었으면 「공통이 이미 알렸다」가 이 단위에는 성립하지 않는다(#252 — 단위는 자기 비교군으로) →
        # 그 기사는 이 단위의 ①·①-2에 맡긴다. own 모드·매체 조건 단위를 통째로 빼는 것(_no_common_copy)과 같은 원칙이다.
        _have = {p.get('title') for p in prior if p.get('title')} | {it.get('title') for it in items if it.get('title')}
        crep = {k: v for k, v in crep.items() if v[0] != 'bound' or v[1] in _have}
    if crep:
        _rk = {'repeat': {'meet': lambda its, c=crep: {id(x): c[x.get('url')] for x in its if x.get('url') in c},
                          'kw_skip': {w.get('title') for w in window
                                      if w.get('title') and w.get('urgency_v2_basis') == URGENCY_V2_MEET}}}
    reps, sup, rem, _m = _suppress_core(items, prior, prior_at, chain, group_fn, log=None, remind_share=remind_share,
                                        match_fn=match_fn if chain_ok else None, sem_titles=sem_titles, **_rk)
    return {'urls': [it['url'] for it, _, _ in trip], 'reps': reps, 'sup_rows': sup, 'remind_rows': rem}


def _repeat_extra_cols() -> str:
    """받는 단위가 news_feed를 읽을 때 덧붙일 칸 — R1을 켜면 내리기 전 등급 계산용, R2·M을 켜면 만남 격리용. 꺼져 있으면 ''."""
    m = _repeat_mode()
    return (',urgency_lowered_by' if m['lower'] == 'on' else '') + (',urgency_v2_basis' if m['judge'] == 'on' else '')


def _common_repeat_map(results: list) -> dict:
    """이번 실행의 공통 R2·M **적용** 결과 → {url: ('bound', 견준 기사 제목, 머리표) | ('rep', None)} — 받는 단위가 그대로 따른다."""
    out = {}
    for r in results or []:
        if not r.get('applied') or not r.get('url'):
            continue
        if r.get('verdict') == 'meet':
            out[r['url']] = ('bound', r['of_title'], REPEAT_MARK_MEET) if r.get('of_title') else ('rep', None)
        elif r.get('verdict') == 'repeat' and r.get('of_title'):
            out[r['url']] = ('bound', r['of_title'], (REPEAT_MARK_NEW + ' ' + (r.get('what') or '')).strip())
    return out


def _aud_common_repeat(ctx: dict, u: dict, ch: str) -> dict:
    """그 단위가 따를 공통 R2·M 결과({url: …}) — 없거나 따르지 않는 단위면 {}. 'collect'는 이번 실행의 공통 결과(_COMMON_ALERT),
    'late'는 후보 기사의 공통 억제 기록(alert_suppress_log의 새 머리표 행)을 한 번 조회한다(실패 = 없음 — 알림이 나가는 쪽)."""
    if ch != '긴급' or _repeat_mode()['judge'] != 'on' or _no_common_copy(u):
        return {}
    if ctx['stage'] == 'collect':
        return dict((_COMMON_ALERT or {}).get('repeat') or {})
    if 'common_repeat' not in ctx:
        got = {}
        try:
            urls = sorted(ctx['nid_of'])
            for part in _chunks(urls, EVENT_LINK_CHUNK):
                for r in sb.table('alert_suppress_log').select('article_url,matched_title,shared_keywords,created_at') \
                        .in_('article_url', part).order('created_at').execute().data or []:
                    kw = str(r.get('shared_keywords') or '')
                    if kw.startswith((REPEAT_MARK_NEW, REPEAT_MARK_MEET)) and r.get('article_url'):
                        got[r['article_url']] = ('bound', r.get('matched_title') or '', kw)
        except Exception as e:
            print(f'[팀 알림] 공통 새 소식 판정 기록 조회 실패 — 이번 늦은 알림은 그 결과 없이: {str(e)[:80]}')
            got = {}
        ctx['common_repeat'] = got
    return dict(ctx['common_repeat'])


def _aud_same_inputs(ctx: dict, aud: str, u: dict, ch: str, trip: list, base_urls) -> bool:
    """복사 조건 — 후보 목록(순서까지)이 기준과 같고, 비교군 창의 모든 기사에서 그 단위의 채널 비교군 소속이 공통값 기준과
    같다(팀 행이 이 채널의 후보·비교군을 바꾼 기사가 하나도 없다 — 핵심의 입력이 같다. 사슬만 다르다)."""
    if base_urls is None or [it['url'] for it, _, _ in trip] != list(base_urls):
        return False
    keep, excl = _ALERT_CMP[ch], {it['url'] for it, _, _ in trip}
    return all((_aud_view(ctx, aud, u, w) in keep) == (w.get('urgency') in keep)
               for w in _aud_window(ctx) if w.get('url') not in excl)


def _aud_base_urls(ctx: dict) -> list:
    """'c' 보통 기준의 후보 url 목록 — 기준을 이미 계산했으면 그때의 목록(그 뒤 'c' 기록이 생겨 다시 뽑으면 비어 버린다)."""
    if 'base' in ctx:
        return list(ctx['base']['urls'])
    return [it['url'] for it, _, _ in _aud_trip(ctx, 'c', _C_UNIT, '보통')]


def _aud_normal_base(ctx: dict) -> dict:
    """'c' 보통 결과 — 복사할 단위가 있거나 'c'가 활성일 때 한 번만 계산. 'c'가 활성 단위가 아니어도 기록은 'c' 이름으로 남긴다
    (큐는 없음) — 복사하는 팀 보통 채널의 사슬(#181 리마인드)이 쌓이게(R6)."""
    if 'base' not in ctx:
        res = _aud_compute(ctx, 'c', _C_UNIT, '보통', _aud_trip(ctx, 'c', _C_UNIT, '보통'))
        ctx['base'] = res
        if 'c' not in ctx['units']:
            rows, _ = _alert_log_rows('c', '보통', res['reps'], res['sup_rows'], res['remind_rows'], ctx['nid_of'])
            if rows:
                try:
                    _save_alert_log(rows)
                except Exception as e:
                    print(f'[팀 알림] c 보통 기준 기록 실패(무시 — 사슬만 한 칸 빈다): {str(e)[:80]}')
    return ctx['base']


def _audience_channels(ctx: dict, channels: tuple) -> int:
    """채널마다 단위를 돈다 — 복사 또는 계산(실패하면 'collect' 긴급은 공통 결과 복사 대체, 그 밖은 건너뜀) → 기록 먼저 →
    **그 단위·채널의 큐 행을 바로** 넣는다(R4 ②). 반환 = 큐에 넣은 '긴급' 행 수."""
    from subscriber_notify import news_row, queue_audience_rows
    stage, urgent = ctx['stage'], 0
    for ch in channels:
        if ch not in ALERT_CHANNELS:
            continue
        queued, ai0, lines = 0, ctx['ai'][0], 0
        for aud in ctx['auds']:
            u = ctx['units'][aud]
            if ch not in u['channels']:
                continue
            a0, mode, trip = ctx['ai'][0], '', []
            try:
                trip = _aud_trip(ctx, aud, u, ch)
                if not trip:
                    continue                     # 후보 없음 — 조용히
                if stage == 'collect' and aud == 'c':
                    res, mode = _aud_normal_base(ctx), '계산'
                elif stage == 'collect' and ch == '긴급' and _COMMON_ALERT is not None and not _no_common_copy(u) \
                        and _aud_same_inputs(ctx, aud, u, ch, trip, _COMMON_ALERT.get('urls')):
                    res, mode = _COMMON_ALERT, '복사'
                elif stage == 'collect' and ch == '보통' and not _no_common_copy(u) \
                        and _aud_same_inputs(ctx, aud, u, ch, trip, _aud_base_urls(ctx)):
                    res, mode = _aud_normal_base(ctx), '복사'
                else:
                    res, mode = _aud_compute(ctx, aud, u, ch, trip), '계산'
                log_rows, reps = _alert_log_rows(aud, ch, res['reps'], res['sup_rows'], res['remind_rows'], ctx['nid_of'])
                n_cand = len(trip)
            except Exception as e:
                known = isinstance(e, _AudSkip)  # 조회 실패는 이미 로그·오류 수에 들어갔다
                if not known:
                    _AUD_STATS['오류'] += 1
                if stage == 'collect' and ch == '긴급' and _COMMON_ALERT is not None and not _no_common_copy(u):
                    # #44 '판정이 죽으면 시끄러운 쪽이 안전' — 그 단위에 공통 결과를 복사한다(표시 없음, 기록은 '[대체]').
                    # own 모드·매체 조건이 있는 팀 단위(#342)는 공통 결과가 그 팀의 선택(안 받음)을 어기므로 대체하지 않고 건너뛴다
                    if not known:
                        print(f'[팀 알림] {aud} {ch} 판정 오류 → 공통 결과로 대체: {str(e)[:80]}')
                    try:
                        log_rows, reps = _alert_log_rows(aud, ch, _COMMON_ALERT['reps'], _COMMON_ALERT['sup_rows'],
                                                         _COMMON_ALERT['remind_rows'], ctx['nid_of'])
                        for r in log_rows:
                            r['shared_keywords'] = '[대체]' + (' ' + r['shared_keywords'] if r['shared_keywords'] else '')
                    except Exception as e2:
                        _AUD_STATS['오류'] += 1
                        lines += 1
                        print(f'[팀 알림] {aud} {ch} 대체도 실패 — 이번 실행은 보내지 않음(무시): {str(e2)[:80]}')
                        continue
                    if not log_rows:
                        continue
                    trip, mode, n_cand = [], '대체: 공통 복사', len(log_rows)
                else:
                    lines += 1
                    print(f'[팀 알림] {aud} {ch} ' + (f'건너뜀 — {e}' if known else
                                                    f'판정 오류 — 이번 실행은 보내지 않음(무시): {str(e)[:80]}'))
                    continue
            n_sup = sum(1 for r in log_rows if r['outcome'] == 'suppressed')
            n_mrg = sum(1 for r in log_rows if r['outcome'] == 'merged')
            lines += 1
            try:
                fresh, ok_nids, n_bad, err = _save_alert_log(log_rows)
            except Exception as e:
                _AUD_STATS['오류'] += 1
                print(f'[팀 알림] {aud} {ch} 후보 {n_cand} → 기록 실패 — 이번 실행은 보내지 않음({mode}): {str(e)[:80]}')
                continue
            if n_bad:
                print(f'[팀 알림] {aud} {ch} 기록 {n_bad}건 못 씀(무시 — 도중에 지워진 기사 등): {err}')
            ctx['logged'].update((aud, ch, n) for n in ok_nids)
            info = {it['url']: (lv, tms) for it, lv, tms in trip}
            qrows, r_n, qitems = [], 0, []
            for nid, rep in reps:
                if nid not in fresh:
                    continue                     # 이미 있던 기록 = 다른 실행이 보냄 — 큐에 넣지 않는다
                lv, tms = info.get(rep.get('url'), (ch, []))
                item = {kk: vv for kk, vv in rep.items() if kk != '_label'}
                label = _alert_label(u, lv, rep.get('urgency'), tms, ctx['team_names'])
                if label:
                    item['_label'] = label
                qitems.append(item)
            if ch == '긴급' and qitems:          # 요약 줄(#298) — 긴급 채널만, 공통 경로와 같은 글(실행 안 메모)
                qitems = attach_tg_summaries(qitems, reuse_db=(stage == 'late'))
            for item in qitems:
                row = news_row(aud, ch, item)
                if row:
                    qrows.append(row)
                    r_n += 1 if item.get('_remind') else 0
            done = queue_audience_rows(sb, qrows) if qrows else {}
            n_in = sum(done.values())
            if n_in < len(qrows):
                _AUD_STATS['오류'] += 1
                print(f'[팀 알림] {aud} {ch} 기록 {len(qrows) - n_in}건은 들어갔으나 큐 적재 실패 — 이 기사들은 다시 가지 않음')
            queued += done.get(ch, 0)
            _AUD_STATS[ch] += done.get(ch, 0)
            if n_in:
                _team_only_echo(u, qitems)       # 팀 전용 기사가 들었으면 운영자 봇 한 줄(#342, ops_echo_until까지)
            print(f'[팀 알림] {aud} {ch} 후보 {n_cand} → 보냄 {n_in}(리마인드 {r_n})·억제 {n_sup}·묶음 {n_mrg} ({mode})'
                  f' · AI {ctx["ai"][0] - a0}회')
        ai_n = ctx['ai'][0] - ai0
        _AUD_STATS['ai'] += ai_n
        if lines:
            print(f'[팀 알림] 합계({stage}·{ch}) — 큐 {ch} {queued}건 · AI {ai_n}회')
        if ch == '긴급':
            urgent += queued
    return urgent


def _deliver_now(needed: bool):
    """즉시 배달 호출 한 번(#252). needed가 거짓이면 부르지 않고 None, 불렀으면 성공(HTTP 200) 여부. 예외를 던지지 않는다
    (정시 :25가 받쳐 준다). main은 이 값으로 늦은 판정 알림의 두 번째 호출 여부를 정한다(R10)."""
    if not needed:
        return None
    try:
        from subscriber_notify import _trigger_delivery
        return bool(_trigger_delivery())
    except Exception as e:
        print(f'[구독자 배달] 즉시 호출 실패(무시 — 정시 :25에 발송): {str(e)[:120]}')
        return False


# ═══════════════════════════════════════════════════════
#  메인
# ═══════════════════════════════════════════════════════

def main():
    now_str = datetime.now(KST).strftime('%Y-%m-%d %H:%M KST')
    print(f'{"="*50}')
    print(f'[시작] {now_str}')
    print(f'{"="*50}')
    _reset_audience_state()          # 사건 묶기 메모·받는 단위 준비·팀 알림 합계는 한 실행 안에서만 쓴다(#252)
    try:                             # 재보도 내림·새 소식 판정 스위치(2026-12-10) — 행 없음·실패 = off(아래 단계가 전부 종전 그대로)
        load_urgency_repeat_mode()
    except Exception as e:
        _REPEAT_MODE[0] = None
        print(f'[재보도] 스위치 읽기 실패 → off: {str(e)[:80]}')
    try:                             # 운영자 긴급 알림 내림 버튼 스위치(#346) — 행 없음·실패 = off(알림 글자·호출 종전 그대로)
        load_operator_buttons()
    except Exception as e:
        _OPERATOR_BUTTONS[0] = None
        print(f'[운영자 버튼] 스위치 읽기 실패 → off: {str(e)[:80]}')
    try:                             # 판정기 모드(#346-보론, 14-11 D1) — 실행 첫머리 한 번. 행 없음·실패·모르는 값 = v1(꼬리 끔)
        load_urgency_grader_for_run()
    except Exception as e:
        _URGENCY_GRADER_RUN[0], _MIRROR_TAIL[0] = 'v1', False
        print(f'[거울] 판정기 모드 읽기 실패 → v1: {str(e)[:80]}')

    # ── 크롤링 (GitHub Actions 10분마다 실행) ────────────
    all_items: list = []

    # 1순위: 네이버 뉴스 검색
    naver_items, naver_fail = crawl_naver_news()
    all_items += naver_items

    # 네이버 차단 감지 → Google RSS 폴백
    # (전체 키워드 50% 이상 실패 또는 수집 5건 미만)
    if naver_fail > len(NEWS_SEARCH_KEYWORDS) * 0.5 or len(naver_items) < 5:
        print(f'[폴백] 네이버 부진({len(naver_items)}건, 실패{naver_fail}개) → Google RSS 전환')
        all_items += crawl_google_news_rss()

    # 정부기관은 PC Cowork gov_notice_crawler.py(매일 17:00)가 담당
    print(f'[수집] 총 {len(all_items)}건')

    # 기존 대조는 수집 뒤 후보만 (#234) — 판정은 후보의 포함 여부뿐이라 전량 명단과 결과가 같다
    existing_urls, existing_titles = get_existing_urls(all_items)
    # 가로챔 점검(채점화면 §4 teamdup) — 「이미 있음」으로 버린 후보 url만 기억(조회는 collect_team_only가 설정 있는 실행에서만)
    _TEAM_NEWS['common_known'] = [it.get('url') for it in all_items if it.get('url') in existing_urls]
    # 제목으로 버린 후보(save_new_items seen_titles — news_known_items는 팀 전용 행 제목도 돌려준다, 채점화면 §12 F1)
    _TEAM_NEWS['common_known_titles'] = [it.get('title') for it in all_items if it.get('title')
                                         and it.get('url') not in existing_urls and it.get('title') in existing_titles]

    new_items = save_new_items(all_items, (existing_urls, existing_titles))
    print(f'[신규] {len(new_items)}건')

    # ── 긴급 기사 즉시 알림 (발행 24시간 이내만) ────────
    # 판정은 모듈 함수 is_within_24h(#252 — 받는 단위별 알림도 같은 기준 시각으로 쓴다)
    now_kst = datetime.now(KST)
    cutoff_24h = now_kst - timedelta(hours=24)

    urgent_items = [i for i in new_items if i.get('urgency') == '긴급' and is_within_24h(i, cutoff_24h)]
    skipped = [i for i in new_items if i.get('urgency') == '긴급' and not is_within_24h(i, cutoff_24h)]
    if skipped:
        print(f'[긴급] {len(skipped)}건 발행 24시간 초과 — 알림 제외')

    # ── 재알림 억제 (배경역사 #44) ──────────────────────
    # 같은 사건 재보도가 매시간 새 긴급 기사로 들어와 텔레그램이 며칠간 수십 통
    # (KT 과징금: 8일 339건 알림). 최근 3일 내 이미 DB에 있던 긴급 기사와 제목이
    # 유사하면 후속 보도로 보고 알림만 생략한다 — 수집·브리핑·대시보드에는 그대로 반영.
    # 실패 시에는 전부 알림(fail-open): 억제가 목적이므로 판정이 죽으면 시끄러운 쪽이 안전.
    urgent_items = suppress_repeat_alerts(urgent_items)

    common_queued = False            # 공통 구독자 긴급 행이 큐에 들어갔나 — 즉시 배달 호출(아래 한 번) 여부(#252)
    if urgent_items:
        print(f'[긴급] {len(urgent_items)}건 — 알림 발송')
        send_telegram(urgent_items)
        # 긴급 메일(send_urgent_email → you.jinwoong@gmail.com)은 2026-10-29 운영자 요청으로 끊음 — 함수는 남겨 두되 부르지 않는다.
        # 구독자 봇: 즉시 발송이 아니라 큐에 적재 → 각자 고른 수신 시각에 모아서 발송된다.
        # 반드시 억제·클러스터링을 거친 urgent_items로만 호출할 것(#44).
        # 기사당 1행으로 적재한다(2026-08-03) — 태그를 데이터로 넘겨야 구독자 관심분야 필터가
        # 성립하고, 헤더·번호·칩은 구독자마다 달라 발송 측(Edge)이 조립한다.
        # 운영자 알림(send_telegram/send_urgent_email)보다 **뒤에** 두고 try/except로 격리하는
        # 현재 순서를 유지할 것 — 큐 장애가 유일한 감시 채널인 운영자 수신을 끊으면 안 된다.
        # trigger=False(#252) — 즉시 배달 호출은 팀 단위 행까지 넣은 뒤 아래에서 **한 번만**(두 번 부르면 두 발송 실행이
        # 겹쳐 같은 사람에게 같은 행이 두 번 갈 수 있다 — 워터마크 갱신 전 읽기).
        # 요약 줄(#298)은 여기서 — 억제·리마인드·묶기 뒤, 운영자 알림 뒤, 큐 적재 직전. 복사본에만 붙는다(urgent_items 불변).
        try:
            from subscriber_notify import queue_news_items
            common_queued = queue_news_items(sb, attach_tg_summaries(urgent_items), trigger=False)
        except Exception as e:
            print(f'[구독자 큐 적재 실패(무시)] {e}')
    else:
        print('[긴급] 해당 없음')

    # ── 2차 확인 안전장치 (#268) — ① 내린 기사 운영자 봇 한 줄씩 ② 관리자가 다시 긴급으로 올린 기사 → 구독자 큐 ──
    #    운영자 긴급 알림·공통 큐 **뒤**, 즉시 배달 호출(아래 한 번) **앞** — ②의 행도 그 한 번에 실린다. 둘 다 fail-open.
    send_check_capped_notice(new_items)
    send_propagate_shadow_notice(new_items)   # 내림 전파 그림자(#327) — 운영자 봇만, 등급·큐·복원과 무관
    send_propagate_on_notice(new_items)       # 내림 전파 on(v2 재설계 §3-1) — PROPAGATE_MODE 'on'일 때만(지금은 안 보냄)
    send_repeat_notice()                      # 새 소식 판정 R2·만남 M(2026-12-10) — 판정이 있을 때만(스위치 off면 기록이 비어 안 보냄)
    restored = 0
    try:
        restored = restore_raised_checks()
    except Exception as e:
        print(f'[2차 확인 복원] 실패(무시): {e}')

    # ── 받는 단위별 알림 — 팀·실장 중요 + 「중요+보통」의 보통 (#252) ──
    # 긴급 채널(전 단위) → 즉시 배달 호출 한 번 → 보통 채널(즉시 호출 불필요 — :25 정기 발송 몫). 어떤 실패도 공통 알림·배달·
    # heartbeat를 막지 않는다 — 공통 행이 들어갔으면 팀 단계가 죽어도 즉시 배달 호출은 반드시 나간다(finally).
    team_urgent = 0
    first_delivery = None            # 즉시 배달 호출 결과: None = 안 부름, True = 200, False = 실패(R10)
    try:
        team_urgent = run_audience_alerts('collect', new_items=new_items, cutoff_24h=cutoff_24h, channels=('긴급',))
    except Exception as e:
        print(f'[팀 알림] 실패(무시): {e}')
    finally:
        # mirror 꼬리면 앞 실행이 넣은 복원 행(올림)이 발송 보류 분을 지났을 수 있다 — 최근 35분(MIRROR_RECENT_RESTORE_MIN) 안 복원
        # 도장이 있으면 한 번 더(14-11 C4, 14-17 H3).
        # 꼬리가 아니면 그 조회를 하지 않는다(종전 조건 그대로).
        first_delivery = _deliver_now(bool(common_queued) or team_urgent > 0 or restored > 0
                                      or (mirror_tail_on() and _recent_restore_exists()))
    try:
        run_audience_alerts('collect', new_items=new_items, cutoff_24h=cutoff_24h, channels=('보통',))
    except Exception as e:
        print(f'[팀 알림] 보통 채널 실패(무시): {e}')

    # ── mirror(거꾸로 방식, #346-보론 — 14-11 A2·B) — 알림·큐·즉시 배달 **뒤**. 꼬리가 아니면 아무것도 안 한다(조회 0).
    #    ① 옛 기준 '미판정' 다시 판정(실효 모드 mirror일 때만) ② 「🔽 새 기준이 내린 기사」 목록(⬆ 버튼, 소리 없이). 둘 다 fail-open.
    if mirror_tail_on():
        try:
            rejudge_mirror_pending()
        except Exception as e:
            print(f'[거울 v1] 다시 판정 실패(무시): {e}')
        try:
            send_mirror_list()
        except Exception as e:
            print(f'[거울 목록] 실패(무시): {e}')

    # ── 사건 연결 칸(A2, v2 재설계 §3-2) — 알림·큐·즉시 배달 **뒤**. 공통 억제 결과의 대표 id를 news_feed.urgency_event_of에(fail-open) ──
    save_event_links()
    # ── 재보도 내림 R1·새 소식 판정 기록(2026-12-10, 설계 §3-1.2) — 같은 자리(알림·큐·즉시 배달 뒤). 스위치가 꺼져 있으면 둘 다
    #    아무것도 하지 않는다(조회 0). 둘 다 안에서 실패를 삼킨다 — 알림·heartbeat와 무관.
    save_repeat_records()
    save_repeat_lowering()

    print('[모닝 브리핑] morning_briefing.yml GitHub Actions 담당 — 건너뜀')

    # ── 팀 규칙 문장 조건 — 대기 행 판정 + 팀별 월 비용 알림 (#251) ──
    # 긴급 알림·구독자 큐 **뒤** — Haiku 판정이 느려도 알림을 늦추지 않는다. 새 기사가 없는 실행에서도 돈다(본문 대기·
    # 대시보드가 넣은 지난 기사 요청). 대기 행이 없으면 조회 1번으로 끝난다. 어떤 실패도 heartbeat·이슈 제안을 막지 않는다.
    try:
        process_open_sentence_verdicts()
    except Exception as e:
        print(f'[문장 판정] 실패(무시): {e}')

    # ── 늦게 생긴 팀 등급의 알림 (#252) ── 수집 때 생긴 문장 판정 대기 행이 이번 실행에 참으로 판정되어 그 팀 행을 정한
    # 기사만(대시보드 요청·되살림·관리자 재대기 제외). 긴급 행이 들어갔을 때만 즉시 배달을 한 번 더 부른다 — 단, 앞 호출이
    # 실패(200 아님)했으면 그 발송 실행이 아직 돌고 있을 수 있어 겹치지 않게 생략(:25 정시가 받친다, R10). 없으면 조회 0번.
    late_urgent = 0
    try:
        late_urgent = run_audience_alerts('late', cutoff_24h=cutoff_24h)
    except Exception as e:
        print(f'[팀 알림] 늦은 판정 알림 실패(무시): {e}')
    if late_urgent > 0 and first_delivery is False:
        print('[구독자 배달] 앞 즉시 호출이 성공하지 않아 두 번째 호출 생략(겹친 발송 방지) — 늦은 판정 알림은 정시 :25에 발송')
    else:
        _deliver_now(late_urgent > 0)

    # ── 긴급도 2차 확인 비율 경보·지킴 팀 규칙 확인 (#268) ── 알림·배달 **뒤**, 둘 다 fail-open(함수 안에서 삼킨다).
    #    비율 경보는 이번 실행에 2차 확인이 있었을 때만 조회, 지킴 규칙은 이번 실행에 규칙 표를 읽었을 때만(app_config 한 번).
    urgency_check_drift_alert()
    check_guarded_team_rules()
    # v2 판정기 하루 줄(그림자·켬·거울일 때만 — v1이면 조회 0, 거울 꼬리면 거울 부분도)·전파 on 복원 비율 경보(on일 때만) — 둘 다 fail-open
    urgency_v2_daily_notice(_URGENCY_GRADER_RUN[0] or _URGENCY_GRADER_LAST[0] or URGENCY_GRADER_DEFAULT)
    propagate_restore_alert()

    # ── 팀 전용 수집 (#342) ── 'late' **뒤**·heartbeat 앞 — 기존 단계는 하나도 뒤로 밀리지 않는다. 설정에 검색어가 있는 팀만
    #    (없으면 설정 조회 1번으로 끝), 전체 60초 예산, fail-open. 저장한 기사는 다음 실행의 문장 판정 → 'late'로만 알림이 된다.
    collect_team_only()

    # ── 크롤러 heartbeat ── (check_news_health가 '크롤러 정상 vs 고장' 구분에 사용)
    # 신규 0건이어도 '크롤러는 돌았다'를 기록 → 주말 등 '뉴스 없음' 오경보 방지. 실패해도 무시.
    # 받는 단위가 있으면 끝에 ' team=긴급N/보통M/오류K'(#252 — 운영 상태 탭이 메모를 그대로 보여 준다, 없으면 종전 그대로)
    # 팀 전용 경로가 돈 팀이 있으면 ' teamonly=후보N/저장M'(#342, 없으면 종전 그대로)
    sb_heartbeat(sb, 'last_crawl_run', f'new={len(new_items)} total={len(all_items)}' + audience_note() + teamonly_note())

    # ── 이슈맵 자동 제안 파이프 (2026-08-26, P4) ──
    # fail-open 격리: 제안 파이프의 어떤 실패도 크롤러 본연의 수집·통지에 영향을 주면 안 된다.
    # 하루 4회만(05·11·15·20시 KST 실행, 2026-09-10 #153) — 매시 돌리면 경계 판정 Sonnet 1콜이 매시 나가고
    # (월 $1~3) 한 시간치 2~3건으로 만든 파편 제안이 61% 기각됐다(#111·#119). 제안은 알림이 아니라
    # 운영자 검토 큐라 최대 6시간 지연은 무해. 시각은 :47 pg_cron 주 트리거 기준.
    try:
        _kst_hour = datetime.now(timezone(timedelta(hours=9))).hour
        # 10분 크롤(#174) 뒤로 시(hour) 조건만으로는 그 시간대에 6번씩 돌았다(하루 24회, 09-20~23 실측) —
        # 재실행 가드를 함께 건다(#194, 시간은 ISSUE_SUGGEST_GUARD_HOURS 주석 참조).
        if _kst_hour in ISSUE_SUGGEST_HOURS and ran_recently(sb, 'last_issue_suggest_run', ISSUE_SUGGEST_GUARD_HOURS):
            print(f'[이슈 제안] {_kst_hour}시 — 이번 시간대에 이미 실행됨, 건너뜀')
        elif _kst_hour in ISSUE_SUGGEST_HOURS:
            from issue_suggest import run_suggest
            run_suggest(sb)
            sb_heartbeat(sb, 'last_issue_suggest_run', f'{_kst_hour}시 실행')
        else:
            print(f'[이슈 제안] {_kst_hour}시 — 실행 시각({sorted(ISSUE_SUGGEST_HOURS)}) 아님, 건너뜀')
    except Exception as e:
        print(f'[이슈 제안 파이프 실패(무시)] {e}')

    print(f'{"="*50}')
    print('[완료]')


if __name__ == '__main__':
    main()
