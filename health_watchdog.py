#!/usr/bin/env python3
"""전파정책 외부 헬스 워치독 (GitHub Actions에서 실행 — Supabase와 독립).

목적: 파이프라인이 '조용히' 멈추는 것을 잡는다.
  ① Supabase 데이터 신선도: 뉴스(news_feed) 최신 입력, 오늘자 브리핑 존재
  ② 각 워크플로우의 '마지막 성공 실행'(GitHub Actions run 이력 = heartbeat)
     → 데이터가 안 바뀌어도 '돌았다 vs 안 돌았다'를 정확히 구분(법령·국회처럼 변동이 드문 것도 커버)
  ③ PC 예약작업 heartbeat(system_health): 정부고시 체인·본문 재수집은 Actions에 없어 ②로 못 본다.
     회사 PC(평일 09:30~18:00, #265)가 서면 여기서 잡아 "회사 PC 확인"으로 알린다 — 근무시간만 센 나이로 판정.
이상이 하나라도 있으면 텔레그램으로 경고. 모두 정상이면 조용히 종료(무음).
Supabase가 통째로 다운이면 그 접속 실패 자체도 경고로 발송 → 단일 장애점 커버.

이 스크립트는 GitHub Actions에서 도므로 Supabase와 독립적이다. Supabase 내부의
pg_cron 워치독(check_news_health)과 서로의 사각지대를 덮는다(이중 안전망).

필요 env(모두 GitHub Secrets에 이미 존재): SUPABASE_URL, SUPABASE_SERVICE_KEY,
  TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID, GITHUB_TOKEN(Actions 자동 제공), GITHUB_REPOSITORY(자동).
표준 라이브러리만 사용(pip 설치 불필요).
"""
import os
import sys
import json
import datetime
import urllib.request
import urllib.error

# PC에서 돌 때(GitHub 정지 중 회사 PC 임시 작업, #254) — .env를 읽고 출력을 UTF-8로(#19).
# Actions는 Secrets로 env가 이미 있고 dotenv가 없어도 된다(없으면 건너뜀 — 표준 라이브러리만으로 도는 성질 유지).
try:
    from dotenv import load_dotenv
    load_dotenv(os.path.join(os.path.dirname(os.path.abspath(__file__)), ".env"))
except ImportError:
    pass
try:
    sys.stdout.reconfigure(encoding="utf-8")
except Exception:
    pass
# --no-github: GitHub Actions 이력을 볼 수 없을 때(계정 정지 #254 — API가 404) ② 워크플로 성공 이력 대신
# 같은 작업의 system_health heartbeat로 본다. 없이 돌리면 매일 밤 '성공 실행 기록 확인 실패' 3건이 오경보로 나간다.
NO_GITHUB = "--no-github" in sys.argv

SUPABASE_URL = os.environ["SUPABASE_URL"].rstrip("/")
SUPABASE_KEY = os.environ["SUPABASE_SERVICE_KEY"]
TG_TOKEN = os.environ["TELEGRAM_BOT_TOKEN"]
TG_CHAT = os.environ["TELEGRAM_CHAT_ID"]
GH_TOKEN = os.environ.get("GITHUB_TOKEN", "")
REPO = os.environ.get("GITHUB_REPOSITORY", "radio-policy/radio-policy.github.io")

NOW = datetime.datetime.now(datetime.timezone.utc)
KST = datetime.timezone(datetime.timedelta(hours=9))


def http_get_json(url, headers):
    req = urllib.request.Request(url, headers=headers)
    with urllib.request.urlopen(req, timeout=20) as r:
        return json.loads(r.read().decode("utf-8"))


def hours_since(iso):
    """ISO8601 문자열로부터 현재까지 경과 시간(시간)."""
    s = (iso or "").replace("Z", "+00:00")
    dt = datetime.datetime.fromisoformat(s)
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=datetime.timezone.utc)
    return (NOW - dt).total_seconds() / 3600.0


problems = []

# GitHub Actions 헤더 (워크플로우 성공 이력 조회용)
gh_headers = {
    "Accept": "application/vnd.github+json",
    "User-Agent": "radiopolicy-watchdog",
    "X-GitHub-Api-Version": "2022-11-28",
}
if GH_TOKEN:
    gh_headers["Authorization"] = "Bearer " + GH_TOKEN


def workflow_last_success_hours(wf):
    """워크플로우의 마지막 '성공' 실행 이후 경과 시간(시간). 알 수 없으면 None.

    `?status=success`로 걸러 묻지 않는다(#225, 2026-09-26) — GitHub 문서상 status·event·created 등으로 거른
    목록은 **검색 색인**을 거쳐 늦게 갱신될 수 있고, 09-25 21:35 실행이 morning_briefing.yml의 '최신 성공'으로
    09-01 실행을 받아 "591.5시간 전" 오경보를 냈다(같은 시각 거르지 않은 목록엔 09-25 성공이 있었다).
    거르지 않은 최근 100개에서 conclusion=success 첫 행을 찾고, 100개 안에 없을 때만 걸러 묻는다(나이 계산용).
    """
    base = "https://api.github.com/repos/%s/actions/workflows/%s/runs" % (REPO, wf)
    try:
        runs = http_get_json(base + "?per_page=100", gh_headers).get("workflow_runs", [])
        ok = [r for r in runs if r.get("conclusion") == "success"]
        if not ok:
            ok = http_get_json(base + "?status=success&per_page=1", gh_headers).get("workflow_runs", [])
        if not ok:
            return None
        return min(hours_since(r["created_at"]) for r in ok)
    except Exception:
        return None


def heartbeat_hours(key):
    """system_health heartbeat 이후 경과 시간(시간). 알 수 없으면 None (--no-github 전용)."""
    try:
        rows = http_get_json(SUPABASE_URL + "/rest/v1/system_health?select=updated_at&key=eq." + key,
                             {"apikey": SUPABASE_KEY, "Authorization": "Bearer " + SUPABASE_KEY})
        return hours_since(rows[0]["updated_at"]) if rows and rows[0].get("updated_at") else None
    except Exception:
        return None


# 크롤러가 '실제로 도는지' 먼저 확인 → '새 뉴스 없음'과 '크롤러 고장'을 구분(주말 오경보 방지)
crawl_h = heartbeat_hours("last_crawl_run") if NO_GITHUB else workflow_last_success_hours("daily_crawl.yml")
crawl_running = (crawl_h is not None and crawl_h < 14)

# ── ① Supabase 데이터 신선도 (접속 실패 시 그 자체가 경고) ──
sb_headers = {"apikey": SUPABASE_KEY, "Authorization": "Bearer " + SUPABASE_KEY}
try:
    rows = http_get_json(
        # origin=is.null — 이슈맵 보강 옛 기사는 '마지막 입력'에서 뺀다(크롤러 고장을 가리지 않게, #236)
        SUPABASE_URL + "/rest/v1/news_feed?select=created_at&origin=is.null&order=created_at.desc&limit=1",
        sb_headers,
    )
    if not rows:
        problems.append("news_feed가 비어 있음")
    else:
        h = hours_since(rows[0]["created_at"])
        if h >= 14 and not crawl_running:
            # 뉴스도 멈췄고 크롤러도 미성공 → 진짜 고장
            problems.append("뉴스 %.1f시간째 미입력 + 크롤러도 미성공 → 크롤러/트리거 점검" % h)
        elif h >= 30 and crawl_running:
            # 크롤러는 정상인데 30h+ 새 뉴스 0건 → NAVER 키·필터 등 '조용한 실패' 의심
            problems.append("크롤러는 정상인데 %.1f시간째 새 뉴스 0건 → NAVER 키·필터 점검 권장" % h)
        elif h >= 14:
            # 크롤러는 도는데 새 뉴스만 없음(주말 등) → 정상으로 보고 경고 안 함
            print("[워치독] 뉴스 %.1fh 미입력이나 크롤러 정상(%s) → 새 뉴스 없음으로 판단(경고 생략)"
                  % (h, ("%.1fh 전 성공" % crawl_h) if crawl_h is not None else "상태불명"))

    now_kst = datetime.datetime.now(KST)
    # 브리핑은 06:05 생성 → KST 09시 이후에만 '미생성'을 이상으로 판정(새벽 오탐 방지)
    if now_kst.hour >= 9:
        today_kst = now_kst.date().isoformat()
        br = http_get_json(
            SUPABASE_URL + "/rest/v1/daily_briefings?select=briefing_date&briefing_date=eq." + today_kst,
            sb_headers,
        )
        if not br:
            problems.append("오늘(%s) 모닝 브리핑 미생성" % today_kst)
except Exception as e:  # 접속 불가 = Supabase 다운 의심
    problems.append("⛔ Supabase 접속 불가: %s" % e)

# ── ② GitHub Actions 워크플로우별 마지막 성공 실행(heartbeat) ──
# daily_crawl은 위 ①에서 crawl_running으로 이미 판정 → 여기선 제외(중복 경고 방지)
checks = {
    "morning_briefing.yml": 26,   # 하루 1회 → 26h
    "law_crawl.yml": 26,          # 하루 1회
    "assembly_crawl.yml": 26,     # 하루 1회
}
if NO_GITHUB:
    # 같은 작업의 heartbeat로 대신 본다 — 브리핑은 ①의 '오늘자 브리핑 존재'가 이미 본다
    print("[워치독] --no-github: GitHub Actions 이력 대신 heartbeat로 점검 (#254)")
    for key, thresh, label in (("last_law_crawl_run", 26, "법령 체인(11:30)"),
                               ("last_assembly_run", 26, "국회 법안(10:00)")):
        h = heartbeat_hours(key)
        if h is None:
            problems.append("%s heartbeat(%s) 확인 실패" % (label, key))
        elif h >= thresh:
            problems.append("%s 마지막 실행 %.1f시간 전 (임계 %dh)" % (label, h, thresh))
        else:
            print("[워치독] %s %.1fh 전 실행 (정상)" % (label, h))
else:
    for wf, thresh in checks.items():
        h = workflow_last_success_hours(wf)
        if h is None:
            problems.append("%s 성공 실행 기록 확인 실패" % wf)
        elif h >= thresh:
            problems.append("%s 마지막 성공 %.1f시간 전 (임계 %dh)" % (wf, h, thresh))

# ── ③ PC 예약작업 heartbeat (system_health) — 회사 PC(#265, 2026-09-30; 09-20~09-30은 lampmanH-pc, #179) ──
# gov 체인(평일 16:30)·본문 재수집(10분마다, #251)은 GitHub Actions 밖(한국 IP 필요)이라 ②의 run 이력이 없다.
# 회사 PC는 평일 09:30~18:00에만 켜져 있어 실제 경과 시간으로 재면 매일 밤·주말마다 오경보가 난다 →
# **근무시간만 센 나이**로 본다. 계산·임계는 DB 한 곳(watchdog_targets.clock='biz', 함수 biz_hours_between)에 있고
# 내부 watchdog_scan·대시보드 운영 상태와 같은 RPC(pc_heartbeat_ages)를 쓴다 — 여기서 다시 계산하지 않는다.
# 공휴일·휴가는 근무일로 세므로 그날은 한 번 경고가 나간다(알고 있는 날이면 무시).
# 내부 watchdog_scan(pg_cron)도 같은 키를 보지만 Supabase cron이 서면 함께 서므로 여기서도 본다.
# ①에서 Supabase 접속 불가로 이미 경고했으면 중복 경고를 피해 건너뛴다.
# #265-보론2(2026-10-01): 회사 PC가 꺼진 동안은 lampmanH-pc가 가드를 달고 대신 돈다(standby_run.py) — 근무시간에 이
# 경보가 나면 두 PC가 다 못 돈 것이다. 판정은 그대로 근무시간 기준(밤에 lampmanH-pc만 죽은 것은 울리지 않음).
PC_HEARTBEATS = {
    "last_gov_notice_run": "정부고시·입법예고 체인(회사 PC 16:30 · 대체 lampmanH-pc 17:15)",   # 임계 근무시간 10h = 하루 건너뜀
    "last_refetch_run":    "뉴스 본문 재수집(회사 PC 10분마다 · 대체 lampmanH-pc)",          # 임계 근무시간 3h
}
if not any(p.startswith("⛔") for p in problems):
    try:
        req = urllib.request.Request(
            SUPABASE_URL + "/rest/v1/rpc/pc_heartbeat_ages", data=b"{}",
            headers=dict(sb_headers, **{"Content-Type": "application/json"}), method="POST")
        with urllib.request.urlopen(req, timeout=20) as r:
            seen = {row.get("key"): row for row in json.loads(r.read().decode("utf-8"))}
        for key, label in PC_HEARTBEATS.items():
            row = seen.get(key)
            if not row or row.get("age_h") is None:
                problems.append("%s heartbeat(%s) 기록 없음 — 회사 PC·lampmanH-pc 확인" % (label, key))
                continue
            h, thresh = float(row["age_h"]), float(row["thresh_h"])
            if h >= thresh:
                problems.append("%s 근무시간 기준 %.1f시간째 실행 없음 (임계 %dh) — 회사 PC·lampmanH-pc 확인" % (label, h, thresh))
            else:
                print("[워치독] %s 근무시간 기준 %.1fh 전 실행 (정상)" % (label, h))
    except Exception as e:
        problems.append("PC 예약작업 heartbeat 조회 실패: %s" % e)

# ── ③-2 봇 지침서 동기화 (B-9, #210) ──
# 텔레그램 /ask·인용 검증기는 app_config.system_prompt를, 대시보드는 저장소 system_prompt.js를 쓴다.
# 파일만 고치고 sync_system_prompt.py를 잊으면 봇만 옛 프롬프트로 돈다 — 체크아웃된 파일과 DB 값을 대조한다.
# 추출 규칙은 sync_system_prompt.extract_prompt와 같다(첫 " ~ 마지막 " 을 JSON 문자열로). 대시보드 운영 상태에도 같은 줄.
if not any(p.startswith("⛔") for p in problems):
    try:
        import hashlib
        _js = open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "system_prompt.js"), encoding="utf-8").read()
        _file_prompt = json.loads(_js[_js.index('"'):_js.rindex('"') + 1])
        rows = http_get_json(SUPABASE_URL + "/rest/v1/app_config?select=value&key=eq.system_prompt", sb_headers)
        _db_prompt = rows[0].get("value") if rows else None
        if not _db_prompt:
            problems.append("봇 지침서(app_config.system_prompt) 없음 — python sync_system_prompt.py 실행 필요")
        elif hashlib.sha256(_db_prompt.encode("utf-8")).digest() != hashlib.sha256(_file_prompt.encode("utf-8")).digest():
            problems.append("봇 지침서가 system_prompt.js와 다름(파일 %d자 / 봇 %d자) — python sync_system_prompt.py 실행 필요"
                            % (len(_file_prompt), len(_db_prompt)))
        else:
            print("[워치독] 봇 지침서 동기화 정상 (%d자)" % len(_file_prompt))
    except Exception as e:
        problems.append("봇 지침서 동기화 확인 실패: %s" % e)

# ── ③-3 AI 비용 계측 경보 (§4-2-8) ──
# api_usage는 기록만 하고 아무도 안 보면 캐시가 깨져도 모른다 — 9/18~19에 선별·긴급도 콜의 캐시가
# 100% 빗나가 호출당 입력이 4,800~13,700토큰이었는데, 표를 직접 열어 보기 전까지 몰랐다(#174·#175로 해결).
#   ⓐ 캐시 적중률: 1시간 캐시를 쓰는 두 콜의 최근 24시간 적중(cache_read>0) 비율 < 80%면 경고(표본 10건 이상).
#   ⓑ 비용 급증: 최근 24시간 추정 비용 > 그 전 7일(24시간 단위) 중앙값 × 2 이고 $1 이상이면 경고 + 상위 3곳.
# 단가는 추정용(청구서 아님). 캐시 쓰기는 1시간 캐시 기준 입력 2배, 읽기 0.1배.
# v2 판정기(2026-11-09 재설계)는 자기 라벨로 센다 — 켜지면 v1 1차(classify_urgency)는 드문 폴백만 남는데 그 호출은
# crawler.py:classify_urgency_fallback으로 갈라 적어 표본·적중률 경보가 섞이지 않게 한다(폴백 라벨은 캐시 경보 대상이 아니다).
# mirror(#346-보론, 2026-12-13)의 기록용 v1 1차(crawler.py:mirror_v1)는 운영 v1 1차와 같은 캐시 접두라 함께 감시한다 — 꺼져 있는
# 동안은 표본 0이라 경보가 없다. 기록용 2차(…:mirror_v1_check)는 표본이 적어 넣지 않는다(설계 창 답 12-13).
CACHED_SITES = ("crawler.py:_screen_batch_haiku", "crawler.py:classify_urgency", "crawler.py:classify_urgency_v2",
                "crawler.py:mirror_v1")
PRICES = {"haiku-5-5": (0.10, 0.50),   # /law 답변 모델(#304-보론, 2026-10-14) — 부분 일치라 "haiku"보다 앞에 둔다(10만 토큰 이하 프롬프트 단가)
          # 자문 답 모델(#340, 2026-11-09)·인용 2차 판정기 — 부분 일치라 "opus"보다 앞에 둔다(빠지면 Opus 5 단가 5/25로 25 % 과대)
          "opus-5-5": (4.0, 20.0),
          "haiku": (1.0, 5.0), "sonnet": (2.0, 10.0), "opus": (5.0, 25.0),   # $/백만 토큰 (입력, 출력)
          # voyage-embed가 #29x부터 기록 — 모르는 모델은 sonnet 단가로 세므로 넣지 않으면 KB 임베딩 채우기가 급증 오경보가 된다
          "voyage-law": (0.12, 0.0), "voyage": (0.02, 0.0)}
# 실행마다 자기 비용을 텔레그램으로 알리는 작업은 급증 계산에서 뺀다(중복 경고 방지) — okf_refresh(#198, 교체 있는 날만 ≈$2)
SELF_REPORTED = ("okf_refresh.py:",)


def _usage_cost(r):
    m = (r.get("model") or "").lower()
    pin, pout = next((v for k, v in PRICES.items() if k in m), PRICES["sonnet"])
    n = lambda k: r.get(k) or 0
    return (n("input_tokens") * pin + n("cache_read") * pin * 0.1
            + n("cache_write") * pin * 2 + n("output_tokens") * pout) / 1e6


if not any(p.startswith("⛔") for p in problems):
    try:
        since = (NOW - datetime.timedelta(days=8)).strftime("%Y-%m-%dT%H:%M:%SZ")
        rows, off = [], 0
        while True:   # PostgREST 1,000행 상한 — 나눠 읽는다(하루 ≈700행)
            page = http_get_json(
                SUPABASE_URL + "/rest/v1/api_usage?select=ts,site,model,input_tokens,cache_read,cache_write,output_tokens"
                "&ts=gte.%s&order=id&limit=1000&offset=%d" % (since, off), sb_headers)
            rows += page
            if len(page) < 1000:
                break
            off += 1000
        day_cost = [0.0] * 8          # [0] = 최근 24시간, [1..7] = 그 전 날들
        site_cost, hit = {}, {s: [0, 0] for s in CACHED_SITES}
        for r in rows:
            d = int(hours_since(r["ts"]) // 24)
            if not 0 <= d < 8:
                continue
            if (r.get("site") or "").startswith(SELF_REPORTED):
                continue
            c = _usage_cost(r)
            day_cost[d] += c
            if d == 0:
                site_cost[r.get("site") or "?"] = site_cost.get(r.get("site") or "?", 0) + c
                if r.get("site") in hit:
                    hit[r["site"]][1] += 1
                    hit[r["site"]][0] += 1 if (r.get("cache_read") or 0) > 0 else 0
        for s, (h, t) in hit.items():
            if t >= 10 and h / t < 0.8:
                problems.append("AI 캐시 적중률 저하: %s %d/%d(%.0f%%) — system 블록이 매번 바뀌거나 최소 길이 미달 의심(#175)"
                                % (s.split(":")[1], h, t, 100.0 * h / t))
        prev = sorted(day_cost[1:])
        median = prev[3]
        if day_cost[0] >= 1.0 and day_cost[0] > median * 2:
            top = sorted(site_cost.items(), key=lambda kv: -kv[1])[:3]
            problems.append("AI 비용 급증: 최근 24시간 ≈$%.2f (직전 7일 중앙값 $%.2f) — 상위 %s"
                            % (day_cost[0], median, ", ".join("%s $%.2f" % kv for kv in top)))
        print("[워치독] AI 비용 24h ≈$%.2f (7일 중앙값 $%.2f), 캐시 적중 %s"
              % (day_cost[0], median, ", ".join("%s %d/%d" % (s.split(":")[1], h, t) for s, (h, t) in hit.items())))
    except Exception as e:
        problems.append("AI 비용 계측 확인 실패: %s" % e)

# ── ③-4 표시 없는 옛 기사 유입 감시 (#236) ──
# 이슈맵 보강은 옛 기사를 '지금' 넣으므로 news_feed.origin='issuemap' 표시가 없으면 created_at으로 새 기사를 고르는 곳
# (용어 추출·구독자 '더 보기'·재알림 억제·수집 점검, 사내 알림·판정)이 옛 기사를 새 기사로 본다(9/24 144행 사고).
# 표시는 넣는 코드가 채워야 해서 새 경로가 잊으면 조용히 재발한다 — 보강 삽입의 모양(읽음·잠금 상태로 들어옴 +
# 발행 3일 넘은 기사)으로 잡는다. 정상 수집은 읽지 않음·잠금 없음으로 들어와 이 모양이 없다(최근 60일 0건, 09-26 실측).
UNMARKED_OLD_MIN = 3   # 운영자가 늦게 모인 기사를 하루 안에 읽고 잠그는 드문 경우까지 경고하지 않게

if not any(p.startswith("⛔") for p in problems):
    try:
        since24 = (NOW - datetime.timedelta(hours=24)).strftime("%Y-%m-%dT%H:%M:%SZ")
        rows = http_get_json(
            SUPABASE_URL + "/rest/v1/news_feed?select=title,created_at,published_at"
            "&origin=is.null&is_read=is.true&locked=is.true&created_at=gte.%s&limit=1000" % since24, sb_headers)
        unmarked = [r for r in rows if r.get("published_at")
                    and hours_since(r["published_at"]) - hours_since(r["created_at"]) > 72]
        if len(unmarked) >= UNMARKED_OLD_MIN:
            problems.append("표시 없는 옛 기사 %d건이 읽음·잠금 상태로 들어옴(최근 24시간) — 이슈맵 보강 경로가 "
                            "news_feed.origin='issuemap'을 안 채운 것으로 보임(#236). 예: %s"
                            % (len(unmarked), (unmarked[0].get("title") or "")[:40]))
        else:
            print("[워치독] 표시 없는 옛 기사 유입 %d건 (정상)" % len(unmarked))
    except Exception as e:
        problems.append("표시 없는 옛 기사 감시 확인 실패: %s" % e)

# ── ③-5 보안 정기 점검 (#29x, 2026-10-10 — 시스템 평가 보안 판정 Q7) ──
# DB 함수 security_audit()(service_role 전용) 한 번: ㉡ 허용 목록 위반(anon 쓰기·anon 실행 DEFINER·기본 권한…)은
# 고칠 때까지 매일, ㉠ 권한 지문 변화는 바뀐 날 한 번(함수가 새 값을 스스로 저장), 만료 30일 안은 월요일만,
# 비밀값 RPC(사내 다리)가 알려진 출처 밖에서 성공했거나 평일 근무시간 호출 0이면 한 줄.
# 허용 목록은 함수 본문에만 있다(app_config로 옮기지 말 것 — anon이 읽고 관리자가 고친다).
# 조회 실패도 알린다(fail-open 아님 — 보안 점검이 안 돈 것도 알아야 한다).
if not any(p.startswith("⛔") for p in problems):
    try:
        req = urllib.request.Request(
            SUPABASE_URL + "/rest/v1/rpc/security_audit", data=b"{}",
            headers=dict(sb_headers, **{"Content-Type": "application/json"}), method="POST")
        with urllib.request.urlopen(req, timeout=30) as r:
            audit = json.loads(r.read().decode("utf-8"))
        viol = audit.get("violations") or []
        if viol:
            problems.append("보안 허용 목록 위반 %d건 — %s (고칠 때까지 매일, #29x)"
                            % (len(viol), ", ".join("%s %s%s" % (v.get("k"), v.get("obj"), (" " + v["priv"]) if v.get("priv") else "")
                                                    for v in viol[:5])))
        if audit.get("changed") and not audit.get("first"):
            diff = ["+" + s for s in (audit.get("added") or [])[:5]] + ["-" + s for s in (audit.get("removed") or [])[:5]]
            problems.append("권한 지문이 바뀜(한 번만 알림) — 의도한 변경인지 확인: %s" % "; ".join(x[:90] for x in diff))
        due = audit.get("secrets_due") or []
        if due and datetime.datetime.now(KST).weekday() == 0:
            problems.append("비밀값 만료 30일 안: %s" % ", ".join("%s %s" % (d.get("name"), d.get("expires")) for d in due))
        br = audit.get("bridge") or {}
        unknown = br.get("unknown") or []
        if unknown:
            problems.append("비밀값 RPC가 알려진 출처 밖에서 성공 %d회(%s) — 사내 다리의 새 출구인지 사내에 먼저 확인, "
                            "아니면 키 교체(security_config.bridge_known_sources)"
                            % (sum(u.get("n") or 0 for u in unknown),
                               ", ".join("%s·%s" % (u.get("ip16"), (u.get("ua") or "?")[:30]) for u in unknown[:3])))
        if not br.get("known_config", True):
            problems.append("security_config.bridge_known_sources 없음 — 비밀값 RPC 출처 대조가 꺼져 있음")
        if br.get("weekday_today") and datetime.datetime.now(KST).hour >= 18 and not br.get("biz_calls_today"):
            problems.append("사내 다리 호출 0건(오늘 10~18시, 비밀값 RPC) — 사내 다리 확인")
        print("[워치독] 보안 점검: 위반 %d · 지문 %s · 다리 24h %s회(출처 밖 %d)"
              % (len(viol), "변화" if audit.get("changed") else "같음", br.get("calls_24h"), len(unknown)))
    except Exception as e:
        problems.append("security_audit 조회 실패: %s" % e)

# ── ③-6 임베딩 누락 감시 (#299, 2026-10-13) ──
# Voyage가 멈추면(무료 한도 소진·결제 수단 없음·키 만료) 새 문서 조각은 그대로 저장되고 embedding만 비어 의미 검색에서
# 조용히 빠진다 — 자문은 키워드 갈래로 계속 답하고 search_meta에도 오류 줄이 안 남는다(임베딩이 실패하면 RPC를 안 부름).
# 백필이 채우는 대상과 같은 조건(status≠superseded — superseded는 일부러 비운다)으로, 들어온 지 EMB_MISSING_H 넘게
# 빈 조각이 있으면 경고. 정상이면 매일 law_crawl 끝 백필 단계(#299)가 24시간 안에 채운다. 법령 요약(kb_chunks,
# voyage-law-2 — 넣기 전에 임베딩하므로 빈 행은 비정상)·이슈(issue_suggest가 하루 4회 채움)도 같이 본다.
EMB_MISSING_H = 24

if not any(p.startswith("⛔") for p in problems):
    try:
        cut = (NOW - datetime.timedelta(hours=EMB_MISSING_H)).strftime("%Y-%m-%dT%H:%M:%SZ")
        chunks = http_get_json(
            SUPABASE_URL + "/rest/v1/document_chunks?select=doc_name,created_at&embedding=is.null"
            "&status=neq.superseded&created_at=lt.%s&order=created_at.asc&limit=1000" % cut, sb_headers)
        kb = http_get_json(
            SUPABASE_URL + "/rest/v1/kb_chunks?select=id&embedding=is.null&created_at=lt.%s&limit=1000" % cut, sb_headers)
        iss = http_get_json(
            SUPABASE_URL + "/rest/v1/issues?select=id&embedding=is.null&state=in.(active,proposed,rejected)"
            "&created_at=lt.%s&limit=1000" % cut, sb_headers)
        if chunks or kb or iss:
            parts = []
            if chunks:
                parts.append("문서 조각 %d개(가장 오래된 %.0f시간 전, 예: %s)"
                             % (len(chunks), hours_since(chunks[0]["created_at"]), chunks[0].get("doc_name") or "?"))
            if kb:
                parts.append("법령 요약 %d개" % len(kb))
            if iss:
                parts.append("이슈 %d개" % len(iss))
            problems.append("임베딩이 %d시간 넘게 빈 행: %s — 의미 검색에서 빠지는 중. Voyage 무료 한도·결제·키 확인 "
                            "(dashboard.voyageai.com Usage) 뒤 py -3.12 backfill_embeddings.py (#299)"
                            % (EMB_MISSING_H, ", ".join(parts)))
        else:
            print("[워치독] 임베딩 누락 0 (%dh 넘은 빈 행 없음)" % EMB_MISSING_H)
    except Exception as e:
        problems.append("임베딩 누락 감시 확인 실패: %s" % e)

# ── ③-7 사업자 이용약관 승인 감시 (#312-보론2, 2026-10-16) ──
# 약관 문서(문서명 첫 괄호 「(약관)」)는 비공개(is_approved=false)로 두고, 질문에 약관 낱말이 있을 때만 별도 구역으로 싣는다((D) 구조).
# 승인하면 고정 개수 검색 RPC가 약관 행에 칸을 먹혀 법령 행이 밀리고(10-15 재측정 기준 2·3 미달) 구역은 중복을 피해 비워진다 —
# 공개 탭의 승인 버튼 한 번으로 되돌아가는데 알림이 없어서 여기서 본다. 조회 실패는 경고 대신 넘어간다(다음 날 다시 봄).
if not any(p.startswith("⛔") for p in problems):
    try:
        yak = http_get_json(
            SUPABASE_URL + "/rest/v1/document_chunks?select=doc_name&doc_name=like.*%28%EC%95%BD%EA%B4%80%29*"
            "&is_approved=is.true&limit=1", sb_headers)
        if yak:
            problems.append("사업자 이용약관 문서가 승인돼 있음(%s) — (D) 구조에서는 비공개로 둔다: 공개 탭에서 승인 해제 "
                            "(승인하면 검색 칸 먹기가 돌아오고 약관 구역은 비워진다, #312-보론2)" % (yak[0].get("doc_name") or "?"))
        else:
            print("[워치독] 약관 문서 승인 0 (비공개 유지)")
    except Exception as e:
        print("[워치독] 약관 승인 감시 조회 실패(건너뜀):", e)

# ── ③-8 현행본이 없는 감시 법령 (#344, 2026-12-09) ──
# law_watch는 현행(status=current) 문서만 훑는다. 교체·승격이 잘못돼 한 법령의 현행 조각이 0이 되면 그 법령은 감시에서도
# 빠져, 아무 경고 없이 검색에서 사라진 채로 남는다(항행안전무선시설 기술기준 11-04부터 35일 · 충전 기술기준 11-06 ·
# 적합성평가 고시 12-07 — 12-09에 운영자가 "KB에 있나?"를 물어서야 발견). 감시 행(watching)이 가리키는 문서에 현행 조각이
# 없으면 고칠 때까지 매일 알린다. 현행 문서 목록이 비어 오면(조회 이상) 전부를 고아로 세지 않고 넘어간다.
if not any(p.startswith("⛔") for p in problems):
    try:
        watch = http_get_json(
            SUPABASE_URL + "/rest/v1/law_watch?select=doc_name&watch_status=eq.watching&order=doc_name&limit=1000",
            sb_headers)
        cur, off = set(), 0
        while True:
            req = urllib.request.Request(
                SUPABASE_URL + "/rest/v1/rpc/kb_doc_names?limit=1000&offset=%d" % off,
                data=json.dumps({"p_status": "current", "p_category": None}).encode("utf-8"),
                headers=dict(sb_headers, **{"Content-Type": "application/json"}), method="POST")
            with urllib.request.urlopen(req, timeout=30) as r:
                page = json.loads(r.read().decode("utf-8")) or []
            cur.update(x.get("doc_name") for x in page)
            if len(page) < 1000:
                break
            off += 1000
        orphan = sorted(w["doc_name"] for w in (watch or []) if w.get("doc_name") not in cur) if cur else []
        if orphan:
            problems.append("현행본이 없는 감시 법령 %d건 — 검색에서 빠져 있음: %s%s. "
                            "py -3.12 law_sync.py --doc-name \"<법령명>\" --keep-old 로 복구 (#344)"
                            % (len(orphan), " / ".join(d[:46] for d in orphan[:3]),
                               " 외" if len(orphan) > 3 else ""))
        else:
            print("[워치독] 현행본 없는 감시 법령 0 (감시 %d · 현행 문서 %d)" % (len(watch or []), len(cur)))
    except Exception as e:
        print("[워치독] 현행본 없는 감시 법령 조회 실패(건너뜀):", e)

# ── ④ 결과 → 텔레그램(이상 있을 때만, 정상이면 무음) ──
if problems:
    msg = "⚠️ [전파정책 헬스 워치독] 이상 감지 (%s KST):\n- %s" % (
        datetime.datetime.now(KST).strftime("%m-%d %H:%M"),
        "\n- ".join(problems),
    )
    body = json.dumps({"chat_id": TG_CHAT, "text": msg}).encode("utf-8")
    req = urllib.request.Request(
        "https://api.telegram.org/bot%s/sendMessage" % TG_TOKEN,
        data=body,
        headers={"Content-Type": "application/json"},
    )
    try:
        urllib.request.urlopen(req, timeout=20)
        print("[워치독] 경고 발송:", problems)
    except Exception as e:
        print("[워치독] 텔레그램 발송 실패:", e)
        sys.exit(1)
else:
    print("[워치독] 모든 파이프라인 정상")
