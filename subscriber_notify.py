# -*- coding: utf-8 -*-
"""
구독자 봇 알림 큐 적재 모듈

구독자(telegram_subscribers)는 브리핑·긴급뉴스·법안동향을 **각자 고른 시각에 하루 한 번**
모아서 받는다. 그래서 크롤러는 직접 발송하지 않고, 여기서 subscriber_queue에 적재만 한다.
실제 발송은 매시 도는 Edge Function(send-subscriber-briefing)이 담당한다.

왜 큐인가
  긴급 뉴스의 재알림 억제·클러스터링(배경역사 #44)과 법안 상태변경 판정은 이미 Python 크롤러에
  구현돼 있다. 발송 시점을 늦추려고 그 판정을 TS로 재구현하면 두 벌이 되어 어긋난다.
  판정 결과(HTML)만 큐에 넣고, 발송 시점만 Edge Function이 정한다.

설계 원칙
  - fail-open: 큐 적재 실패가 크롤링·기존 운영자 알림을 절대 죽이지 않는다(예외를 밖으로 안 던짐).
  - 호출 위치 주의: 긴급 뉴스는 반드시 suppress_repeat_alerts()+클러스터링을 **거친 뒤** 호출한다.
"""
import os
import re
import html as _html
from datetime import datetime, timedelta, timezone

DASHBOARD_URL = 'https://radio-policy.github.io/?p=minutes'

# kmcc = 방미통위 동향(위원회 회의 의사일정·위원회 결과, 2026-09-11 #154). subscriber_queue.topic CHECK 도 같이 갱신됨.
# news = 받는 단위(공통 보통 'c'·팀 't:<id>'·실장 'd:<실>')별 기사 행(#252, 2026-09-27) — audience·level·news_url이 있어야 하는
# 모양(표 CHECK subscriber_queue_news_shape_check)이라 queue_audience_rows로만 넣는다(queue_for_subscribers는 거절).
_VALID_TOPICS = ('urgent', 'assembly', 'kmcc', 'news', 'team')
# 큐 적재 직후 발송 함수를 바로 부르는 토픽 — 수집 당일·직후 배달이 목적인 것들.
# assembly 는 정시(:25)만 — 법안 단계변경·입법예고는 하루 한 묶음이 적절하다.
_IMMEDIATE_TOPICS = ('urgent', 'kmcc')


def esc(s) -> str:
    """텔레그램 HTML 이스케이프 — & < > 가 그대로 들어가면 sendMessage가 400으로 전체 실패한다."""
    return _html.escape(str(s or ''), quote=False)


def queue_for_subscribers(sb, topic: str, html_text: str) -> bool:
    """구독자 알림 큐에 적재. 반환=성공 여부. 어떤 예외도 밖으로 던지지 않는다."""
    if topic not in _VALID_TOPICS:
        print(f'[구독자 큐] 알 수 없는 토픽: {topic}')
        return False
    if topic == 'news':      # 받는 단위·등급·기사 url이 필요한 행 — 묶음 HTML 한 덩이로는 표 CHECK에 걸린다(#252)
        print('[구독자 큐] news 토픽은 queue_audience_rows로만 적재 — 건너뜀')
        return False
    if topic == 'team':      # 받는 팀(audience 't:<팀>')이 필요한 행 — 표 CHECK(#277)
        print('[구독자 큐] team 토픽은 queue_team_notice로만 적재 — 건너뜀')
        return False
    if not html_text or not html_text.strip():
        return False
    body = html_text[:3500]
    # 최근 10분 내 같은 내용이 이미 큐에 있으면 건너뛴다 — 원인이 무엇이든 중복 발송을 막는 안전망.
    # (2026-08-03: 크롤러를 수동 실행한 시각이 정기 실행 :50과 겹쳐 두 인스턴스가 동시에 돌았다.
    #  각자 시작 시점에 '기존 URL 목록'을 읽었는데 둘 다 저장 전이라 같은 기사를 서로 새 것으로
    #  판단 → 큐에 24초 간격으로 동일 내용 2행 → 각자 _trigger_delivery까지 호출해 2번 발송됐다.
    #  발송 측 병합(mergeQueueBlocks)은 '한 번의 발송 안에서만' 중복을 없애므로 못 막는다.)
    try:
        since = (datetime.now(timezone.utc) - timedelta(minutes=10)).isoformat()
        dup = (sb.table('subscriber_queue').select('id')
               .eq('topic', topic).eq('html', body)
               .gte('created_at', since).limit(1).execute().data)
        if dup:
            print(f'[구독자 큐] {topic} 중복 적재 생략 — 10분 내 동일 내용 존재(id={dup[0]["id"]})')
            return False
    except Exception as e:
        print(f'[구독자 큐] 중복 확인 실패(계속 진행): {e}')   # 확인 실패가 적재를 막으면 안 된다
    try:
        sb.table('subscriber_queue').insert({'topic': topic, 'html': body}).execute()
        print(f'[구독자 큐] {topic} 적재 완료 — 각 구독자의 수신 시각에 발송됨')
    except Exception as e:
        print(f'[구독자 큐] 적재 실패(무시): {e}')
        return False
    if topic in _IMMEDIATE_TOPICS:
        _trigger_delivery()   # 다음 정시(:25)를 기다리지 않고 바로 배달 시도
    return True


def _trigger_delivery() -> bool:
    """send-subscriber-briefing을 즉시 1회 호출해 큐를 바로 배달시킨다.

    발송 함수 자체가 '구독자의 수신 시각이 지났는가'를 검사하므로, 심야에 호출돼도
    아무에게도 보내지 않는다 — 심야 무발송 원칙은 그대로 유지되고 낮 시간대 지연만 줄어든다.
    매시 :25 정시 실행은 그대로 두어(이 호출이 실패해도) 배달이 누락되지 않는다. fail-open.
    헤더 `x-delivery: immediate`(#252) — 발송 측은 이 호출에서 보통 뉴스 묶음을 평가하지도 워터마크를 옮기지도 않는다
    (보통은 매시 :25 정기 발송 몫). kmcc·queue_for_subscribers의 즉시 호출도 이 함수라 함께 실리지만 그 경로에 보통은 없다.
    크롤러는 실행당 한 번만 부른다 — 몇 초 간격으로 두 번 부르면 두 발송 실행이 겹쳐(워터마크 갱신 전 읽기) 같은 사람에게
    같은 행이 두 번 갈 수 있다(queue_news_items(trigger=False) + crawler.main 끝에서 한 번).
    """
    url, secret = os.environ.get('SUPABASE_URL', ''), os.environ.get('CRON_SECRET', '')
    if not url or not secret:
        return False
    try:
        import requests
        resp = requests.post(f'{url}/functions/v1/send-subscriber-briefing',
                             headers={'x-cron-secret': secret, 'x-delivery': 'immediate'}, timeout=30)
        if resp.status_code == 200:
            print(f'[구독자 배달] 즉시 배달 호출 완료 — {resp.text[:120]}')
            return True
        print(f'[구독자 배달] 호출 실패 HTTP {resp.status_code} (정시 :25에 재시도됨)')
    except Exception as e:
        print(f'[구독자 배달] 호출 예외(무시): {e}')
    return False


def format_urgent_html(urgent_items: list) -> str:
    """긴급 기사 목록 → 구독자용 HTML

    브리핑과 같은 규칙: 별도 링크 줄을 두지 않고 기사 제목 자체를 하이퍼링크로 만든다.
    """
    # 제목 변경(2026-08-03): '긴급 전파정책 뉴스' → '통신·전파 정책 주요 뉴스'.
    #  ① 수집 범위가 요금·규제·보안·AI까지 넓어져 '전파정책'이 내용을 못 담는다.
    #  ② 대시보드는 같은 등급을 '🔴 중요'로 부르는데 텔레그램만 '긴급'이라 표기가 갈려 있었다.
    #     실제 성격도 '당장 대응'보다 '중요'에 가깝고, 매일 받는 팀원에게 '긴급'은 피로하다.
    # 발송 측 HEADER_COUNT_RE는 (앞부분)(숫자)(건…) 형태라 문구가 바뀌어도 병합이 유지된다.
    lines = [f'📡 <b>통신·전파 정책 주요 뉴스 {len(urgent_items)}건</b>\n']
    for i, item in enumerate(urgent_items, 1):
        rel = item.get('_related', 0)
        rel_txt = f' <i>(관련 보도 {rel}건)</i>' if rel else ''
        title, url = esc(item.get('title', '')), esc(item.get('url', ''))
        head = f'<a href="{url}">{title}</a>' if url else f'<b>{title}</b>'
        lines.append(f'{i}. {head}{rel_txt}')
        lines.append(f'   <i>{esc(item.get("source", ""))}</i>\n')
    return '\n'.join(lines)


# ═══════════════════════════════════════════════════════
#  과방위 회의록 다이제스트 (2026-09-03) — assembly 토픽으로 큐 적재
# ═══════════════════════════════════════════════════════
MINUTES_DIGEST_BUDGET = 2500       # queue_for_subscribers의 3500 절단(태그 중간 절단 가능)에 절대 닿지 않게
MINUTES_DIGEST_MAX_LINES = 10      # 발언 요지 줄 수 상한 (운영자 결정 2026-09-03)
MINUTES_LINE_CHARS = 140
SKT_CHIP = 'SK텔레콤 언급'
# 같은 주제가 두 이름으로 들어와 그룹이 쪼개지는 것을 막는다(2026-09-15 회의록 실측:
# 'AI' 10건과 '인공지능' 7건이 각각 소제목을 차지해 다이제스트가 소제목 밭이 됐다).
_GROUP_ALIAS = {'AI': '인공지능', '에이아이': '인공지능'}


# 긴 기관명은 관례 약칭으로, 붙어 나오는 직위는 띄어쓴다(pdftotext·회의록 원문이 붙여 준다).
# 예: '과학기술정보통신부제2차관' → '과기정통부 제2차관',
#     '방송미디어통신위원회방송미디어진흥국장' → '방미통위 방송미디어진흥국장'
_ORG_ABBR = (('과학기술정보통신부', '과기정통부'), ('방송미디어통신위원회', '방미통위'),
             ('방송통신위원회', '방통위'), ('개인정보보호위원회', '개인정보위'),
             ('공정거래위원회', '공정위'), ('국립전파연구원', '전파연구원'))
_POS_SPLIT = re.compile(r'^(.*?(?:부|처|청|위원회|연구원|진흥원))(제\d+차관|차관|장관|'
                        r'[가-힣]{2,}?(?:국장|실장|과장|단장|본부장|정책관))$')


def _tidy_position(pos) -> str:
    p = str(pos or '').strip()
    if not p:
        return ''
    m = _POS_SPLIT.match(p)
    if m:
        p = f'{m.group(1)} {m.group(2)}'
    for long, short in _ORG_ABBR:
        p = p.replace(long, short)
    return p


def _fmt_md(meeting_date) -> str:
    """'YYYY-MM-DD' → 'M/D'(앞자리 0 제거). 형식이 아니면 원문을 이스케이프해 그대로."""
    raw = str(meeting_date or '').strip()
    parts = raw.split('-')
    if len(parts) == 3 and parts[1].isdigit() and parts[2].isdigit():
        return f'{int(parts[1])}/{int(parts[2])}'
    return esc(raw)


def _split_minutes_title(title) -> tuple:
    """'제1차 …소위(전기통신사업법 …(김현 의원 대표발의)(의안번호 2219087 외 33건)'
    → ('제1차 …소위', '전기통신사업법 …(김현 의원 대표발의) 외 33건'). 둘 다 이스케이프해 돌려준다.
    괄호가 짝이 안 맞는 원문이 흔하므로(실측) 첫 '(' 에서만 자르고 나머지는 손대지 않는다."""
    t = str(title or '').strip()
    head, _, rest = t.partition('(')
    if not rest:
        return esc(t), ''
    rest = re.sub(r'\(의안번호\s*\d+\s*', ' ', rest)
    while rest.endswith(')') and rest.count(')') > rest.count('('):   # 앞에서 '(' 를 뗀 만큼만
        rest = rest[:-1]
    rest = re.sub(r'\s{2,}', ' ', rest).strip()
    return esc(head.strip()), esc(rest)


def format_minutes_digest(meeting_date: str, title: str, summary: str, sp_rows: list,
                          url: str, skt_flag: bool = False,
                          max_lines: int = MINUTES_DIGEST_MAX_LINES,
                          budget: int = MINUTES_DIGEST_BUDGET) -> str:
    """과방위 회의록 1건 → 구독자용 다이제스트 HTML (순수 포맷터, DB·네트워크 없음).

    길이 제약 — queue_for_subscribers()는 html을 3500자에서 **맹목적으로** 자른다. 절단점이
    <a href="…"> 태그 한가운데면 텔레그램 sendMessage가 400으로 발송 전체를 실패시키므로,
    여기서 budget(기본 2500)을 넘기기 전에 발언 줄 추가를 멈추고 꼬리(외 N건·링크)만 붙인다.
    태그를 잘라 만드는 일은 없다.

    발송 측 병합(mergeQueueBlocks) 통과 제약 — send-subscriber-briefing은 첫 줄이
    (앞부분)(숫자)(건…) 꼴이고 이어지는 줄이 `1. ` `2. `… 로 번호 매겨진 행들을 하나로 합친다.
    회의록 제목(예: '현안질의 외 19건')이 첫 줄 정규식에 걸릴 수 있으므로, 발언 줄은 반드시
    `· ` 불릿을 쓰고 `N. ` 줄을 절대 만들지 않는다 — 그래야 병합 대상이 아니라 그대로 통과한다.

    그룹 규칙 — topic의 첫 키워드(SKT 칩 제외)가 그룹, 없으면 '기타'. 그룹은 건수 내림차순
    (동률은 가장 이른 chunk_seq), 그룹 안은 chunk_seq 순. 줄 배분은 1차로 그룹당 1줄씩,
    2차로 남은 줄을 큰 그룹부터 채운다. 요지 없는 행은 제외, 빈 그룹 제목은 내지 않는다.
    요약도 행도 없으면 ''(호출측이 건너뜀).
    """
    # ── 유효 행 정리 ──
    valid = []
    for r in sp_rows or []:
        if not isinstance(r, dict):
            continue
        s = str(r.get('summary') or '').strip()
        if not s:
            continue
        topic = str(r.get('topic') or '')
        kws = [k.strip() for k in topic.split(',') if k.strip()]
        group = _GROUP_ALIAS.get(k := next((k for k in kws if k != SKT_CHIP), '기타'), k)
        try:
            seq = int(r.get('chunk_seq') or 0)
        except (TypeError, ValueError):
            seq = 0
        if len(s) > MINUTES_LINE_CHARS:
            s = s[:MINUTES_LINE_CHARS].rstrip() + '…'
        # 2026-09-22 개편 — 종전에는 '· 이름 직위: 요지…'가 한 줄로 이어져 문단 벽이 됐다.
        # 이름 줄과 요지 줄을 나누고(줄 사이는 빈 줄), 직위는 기울임으로 눌러 이름이 먼저 보이게 한다.
        chip = SKT_CHIP in kws
        who = f'<b>{esc(r.get("speaker"))}</b>'
        tail = ' · '.join(x for x in (esc(_tidy_position(r.get('position'))),
                                      SKT_CHIP if chip else '') if x)
        head = f'· {"🔶 " if chip else ""}{who}' + (f' <i>{tail}</i>' if tail else '')
        # 요지는 인용구로 — 이름 줄과 같은 들여쓰기로 나란히 두면 여전히 한 덩어리로 읽힌다
        # (운영자 2차 지적 2026-09-22). 인용구의 세로줄이 '누가/무엇을'을 갈라 준다.
        valid.append({'group': group, 'seq': seq, 'line': head, 'chip': chip,
                      'body': f'<blockquote>{esc(s)}</blockquote>'})

    summary_line = esc(summary).strip()
    if skt_flag and summary_line and SKT_CHIP not in summary_line:
        summary_line += f' ({SKT_CHIP})'
    elif skt_flag and not summary_line:
        summary_line = f'({SKT_CHIP})'
    if not summary_line and not valid:
        return ''

    # ── 그룹화·정렬 ──
    groups: dict = {}
    for v in valid:
        groups.setdefault(v['group'], []).append(v)
    for rows in groups.values():
        rows.sort(key=lambda v: v['seq'])
    # 자사 언급 행이 든 그룹을 맨 앞에 — 운영자 지시(2026-09-03): SK텔레콤 관련 발언은 반드시 보여야 한다.
    # 판정은 v['chip'] 플래그로 — 줄 문자열에서 칩 문구를 찾던 종전 방식은 표시 서식이 바뀌면
    # 조용히 깨진다(2026-09-22 실측: 칩 문구를 맨 위 한 줄로 옮기자 자사 그룹이 뒤로 밀렸다).
    order = sorted(groups, key=lambda g: (0 if any(v['chip'] for v in groups[g]) else 1,
                                          -len(groups[g]), groups[g][0]['seq']))

    # ── 줄 배분: 1차 그룹당 1줄, 2차 남은 줄을 큰 그룹부터 ──
    alloc = {g: 0 for g in order}
    remaining = max(0, int(max_lines))
    for g in order:
        if remaining <= 0:
            break
        alloc[g] = 1
        remaining -= 1
    for g in order:
        if remaining <= 0:
            break
        extra = min(remaining, len(groups[g]) - alloc[g])
        alloc[g] += extra
        remaining -= extra

    # ── 조립(예산 검사 포함) ──
    total = len(valid)
    esc_url = esc(url).strip()

    def footer(n_shown: int) -> str:
        bits = []
        rest = total - n_shown
        if rest > 0:
            bits.append(f'… 외 {rest}건')
        if esc_url:
            bits.append(f'<a href="{esc_url}">원문</a>')
        bits.append(f'<a href="{DASHBOARD_URL}">대시보드</a>')
        return ' · '.join(bits)

    # 제목은 '소위명(법안명(대표발의)(의안번호 N 외 M건)' 꼴로 길다. 굵은 첫 줄에 통째로 넣으면
    # 네댓 줄이 통으로 굵게 흘러 무엇이 회의명인지 보이지 않는다 → 회의명과 안건을 나눈다(2026-09-22).
    conf, agenda = _split_minutes_title(title)
    parts = [f'🏛️ <b>과방위 회의록 · {_fmt_md(meeting_date)} {conf}</b>']
    if agenda:
        parts.append(f'<i>{agenda}</i>')
    if summary_line:
        parts.append(f'<blockquote>{summary_line}</blockquote>')

    shown, stop = 0, False
    for g in order:
        if stop or alloc[g] <= 0:
            break
        heading_pending = ['', f'🔹 <b>{esc(g)}</b> <i>{len(groups[g])}건</i>']
        for v in groups[g][:alloc[g]]:
            # 소제목 바로 밑 첫 항목은 붙이고, 같은 그룹의 둘째부터 빈 줄로 띄운다.
            candidate = (list(heading_pending) if heading_pending else ['']) + [v['line'], v['body']]
            projected = len('\n'.join(parts + candidate)) + 2 + len(footer(shown + 1))
            if projected > budget:
                stop = True
                break
            parts.extend(candidate)
            heading_pending = []
            shown += 1

    if parts[-1] != '':
        parts.append('')
    parts.append(footer(shown))
    return '\n'.join(parts)


# ═══════════════════════════════════════════════════════
#  기사 단위 큐 (2026-08-03) — 구독 관심분야 태그 필터의 전제
# ═══════════════════════════════════════════════════════
#  기존 방식은 "발송 묶음 1건 = 큐 1행"이라 ①기사 식별자가 없고 ②한 행이 서로 다른 태그의
#  기사 N건을 품어서 태그 필터가 원천 불가능했다. → 기사당 1행으로 바꾸고, 태그를 **데이터로**
#  넘긴다. 헤더 건수와 칩은 구독자마다 다르므로 Python이 미리 구우면 안 된다 —
#  send-subscriber-briefing/index.ts 의 renderNewsItems()가 `{i}. {html}` + 🏷 칩 줄을
#  **순수 append**로 조립한다(html을 역파싱하지 않는다).
#
#  이중 경로: 발송 함수는 news_url이 NOT NULL이면 신규 렌더러, NULL이면 기존 mergeQueueBlocks
#  (구버전 묶음 행·법안 알림)로 간다. 그래서 news_url은 **빈 문자열이라도 NULL이면 안 된다.**
#  format_urgent_html/queue_for_subscribers는 롤백 대비 + assembly 경로용으로 존치.


def format_news_item(item) -> str:
    """기사 1건의 HTML — 헤더·번호·칩 **없이** 제목 링크 + (관련 보도 N건) + 출처만.

    format_urgent_html의 항목 조립부와 같은 모양을 유지할 것. 앞의 번호와 뒤의 칩 줄은
    발송 측(Edge)이 붙인다.
    선택 키 `_label`(#252 — 받는 단위에서만 중요한 기사의 표시, 예: '우리 팀 기준' / '기술정책팀·AI정책팀')이 있으면
    출처 줄 끝에 ` · 🏷 {label}`을 붙인다. 키가 없거나 비면 종전과 바이트 단위로 같다(공통 경로 불변).
    선택 키 `_summary`(#298 — 크롤러 attach_tg_summaries가 붙인 2문장 AI 요약)가 있으면 출처 줄 아래에 인용구 한 줄로 붙인다.
    한 줄 안에서 태그가 열리고 닫혀 발송 측 줄 단위 분할(splitByLines)이 태그를 자르지 않는다. 키가 없거나 비면 종전과 바이트 단위로 같다.
    `_summary` 안의 줄바꿈(#324 — news_summary.tg_text가 두 문장 뒤에 「SKT 언급: …」을 줄바꿈으로 잇는다)은 인용구 줄을 가른다:
    둘째 줄부터는 앞에 작대기 「— 」를 달아 따로 인용구 한 줄씩(운영자 제안 10-20 「기존 요약 밑에 작대기 치고 SKT 언급: …」).
    선택 키 `_note`(#346-보론, 2026-12-13 — 운영자가 올린 새 기준 내림 기사가 발행 12시간을 넘겼을 때 크롤러가 붙이는 「⏱ 발행 MM-DD HH:MM」)가
    있으면 출처 줄 바로 아래 한 줄. 키가 없거나 비면 종전과 바이트 단위로 같다.
    """
    rel = item.get('_related', 0)
    rel_txt = f' <i>(관련 보도 {rel}건)</i>' if rel else ''
    rem = item.get('_remind') or ''                      # 하루 1회 리마인드 표시 (#181)
    title, url = esc(('🔁[' + rem + '] ' if rem else '') + str(item.get('title', ''))), esc(item.get('url', ''))
    head = f'<a href="{url}">{title}</a>' if url else f'<b>{title}</b>'
    src = esc(item.get("source", ""))
    label = str(item.get('_label') or '').strip()
    if label:
        src = f'{src} · 🏷 {esc(label)}' if src else f'🏷 {esc(label)}'
    lines = [re.sub(r'[ \t\r\f\v]+', ' ', ln).strip() for ln in str(item.get('_summary') or '').split('\n')]
    lines = [ln for ln in lines if ln]
    tail = ''.join(f'\n<blockquote>{"— " if i else ""}{esc(ln)}</blockquote>' for i, ln in enumerate(lines))
    note = str(item.get('_note') or '').strip()
    note_txt = f'\n   {esc(note)}' if note else ''
    return f'{head}{rel_txt}\n   <i>{src}</i>{note_txt}{tail}'


def queue_news_items(sb, items: list, trigger: bool = True) -> bool:
    """긴급 기사 목록 → subscriber_queue에 **기사당 1행**으로 한 번에 적재. 반환=성공 여부.

    어떤 예외도 밖으로 던지지 않는다(fail-open) — 큐 적재 실패가 크롤링·운영자 알림을 죽이면 안 된다.
    trigger=False(#252) — 넣기만 하고 즉시 배달 호출은 부르는 쪽이 **실행당 한 번** 한다(crawler.main이 팀 단위 행까지
    넣은 뒤). 기본값 True는 종전 동작 그대로.
    """
    if not items:
        return False

    # 최근 10분 내 같은 기사(news_url)가 이미 큐에 있으면 그 기사만 제외한다.
    # (queue_for_subscribers의 '10분 내 동일 내용 생략'과 같은 취지 — 크롤러 두 인스턴스가
    #  동시에 돌아 같은 기사를 각자 새 것으로 판단한 사고(2026-08-03) 방어. 묶음이 아니라
    #  기사 단위이므로 **중복분만 빼고 나머지는 넣는다** — 전체를 버리면 새 기사가 유실된다.)
    dup_urls = set()
    try:
        since = (datetime.now(timezone.utc) - timedelta(minutes=10)).isoformat()
        recent = (sb.table('subscriber_queue').select('news_url')
                  .eq('topic', 'urgent').gte('created_at', since).execute().data) or []
        dup_urls = {r.get('news_url') for r in recent if r.get('news_url')}
    except Exception as e:
        print(f'[구독자 큐] 중복 확인 실패(계속 진행): {e}')   # 확인 실패가 적재를 막으면 안 된다

    rows, skipped, seen = [], 0, set()
    for it in items:
        url = str(it.get('url') or '').strip()
        if url:
            if url in dup_urls or url in seen:
                skipped += 1
                continue
            seen.add(url)
        body = format_news_item(it)
        if not body.strip():
            continue
        tags = it.get('tags')
        if not isinstance(tags, list):
            tags = []
        # ★ 모든 행의 키 집합이 완전히 같아야 한다 ★ — PostgREST 벌크 insert는 객체 하나라도
        #   키가 다르면 전체가 실패한다. news_url은 빈 문자열이라도 NOT NULL(신·구형 판별자).
        rows.append({'topic': 'urgent', 'news_url': url,
                     'tags': [str(t) for t in tags], 'html': body[:3500]})

    if skipped:
        print(f'[구독자 큐] 10분 내 중복 기사 {skipped}건 제외')
    if not rows:
        print('[구독자 큐] 적재할 신규 기사 없음')
        return False

    try:
        sb.table('subscriber_queue').insert(rows).execute()
        print(f'[구독자 큐] urgent {len(rows)}건 기사 단위 적재 완료 — 각 구독자의 수신 시각에 발송됨')
    except Exception as e:
        print(f'[구독자 큐] 적재 실패(무시): {e}')
        return False
    if trigger:
        _trigger_delivery()   # 다음 정시(:25)를 기다리지 않고 바로 배달 시도
    return True


# ═══════════════════════════════════════════════════════
#  받는 단위별 기사 행 (#252, 2026-09-27 — ⚠️ Fable 재검토 대상)
# ═══════════════════════════════════════════════════════
#  팀·실장 구독자의 중요(긴급)와 「중요+보통」 구독자의 보통은 topic 'news' 행으로 넣는다 — 받는 단위(audience:
#  'c' 공통 보통 / 't:<팀 id>' / 'd:<실>')와 등급(level: '긴급'|'보통')을 싣고, 발송 측이 구독자의 단위·받을 뉴스로 고른다.
#  공통 구독자의 중요는 종전 topic 'urgent'(queue_news_items) 그대로. 억제·묶기는 크롤러(run_audience_alerts)가 끝낸 뒤
#  넣으며, 같은 (단위, 채널, 기사)가 두 번 들어가지 않게 하는 것은 크롤러의 subscriber_alert_log(upsert 응답으로만 판단)다.
NEWS_LEVELS = ('긴급', '보통')
_AUDIENCE_RE = re.compile(r'^(c|t:[0-9]+|d:.+)$')     # 표 CHECK와 같은 모양
AUDIENCE_CHUNK = 500


def news_row(audience: str, level: str, item: dict) -> dict:
    """기사 1건 → topic 'news' 큐 행. ★ 모든 행의 키 집합이 같다 ★(PostgREST 벌크 insert).
    html = format_news_item(item) — item['_label']이 있으면 출처 줄에 표시가 붙는다. 조건이 안 맞으면(단위·등급 모양,
    빈 url) None — 표 CHECK에 걸려 묶음 전체가 실패하는 대신 그 행만 뺀다."""
    url = str(item.get('url') or '').strip()
    if not url or level not in NEWS_LEVELS or not isinstance(audience, str) or not _AUDIENCE_RE.match(audience):
        return None
    body = format_news_item(item)
    if not body.strip():
        return None
    tags = item.get('tags')
    if not isinstance(tags, list):
        tags = []
    return {'topic': 'news', 'audience': audience, 'level': level, 'news_url': url,
            'tags': [str(t) for t in tags], 'html': body[:3500]}


def queue_team_notice(sb, team_id, html_text: str) -> bool:
    """팀 채점 준비 알림(#277) — topic 'team' 행 하나(audience 't:<팀>', level·news_url 없음 — 표 CHECK).
    받는 사람 = 그 팀으로 지정된 활성 구독자, 발송은 send-subscriber-briefing의 창 안 정기 발송(워터마크 last_team_sent_at —
    S3 몫, 그 전까지 행은 72시간 뒤 버려진다 — 채점 대기 배지는 화면에 남는다). **즉시 배달 호출 없음**. 반환 = 성공 여부,
    어떤 예외도 밖으로 던지지 않는다(fail-open)."""
    try:
        tid = int(team_id)
    except (TypeError, ValueError):
        print(f'[구독자 큐] team 행 — 팀 번호 이상: {team_id!r}')
        return False
    if not html_text or not html_text.strip():
        return False
    try:
        sb.table('subscriber_queue').insert({'topic': 'team', 'html': html_text[:3500], 'audience': f't:{tid}'}).execute()
        print(f'[구독자 큐] team t:{tid} 적재 완료 — 그 팀 구독자의 수신 창에 발송됨')
        return True
    except Exception as e:
        print(f'[구독자 큐] team 적재 실패(무시): {str(e)[:160]}')
        return False


def queue_audience_rows(sb, rows: list) -> dict:
    """topic 'news' 행 목록을 벌크 insert(AUDIENCE_CHUNK씩). 반환 = 들어간 행 수 {등급: 건수}(실패한 묶음은 빠진다).
    **즉시 배달 호출은 하지 않는다** — crawler.main이 실행당 한 번. 어떤 예외도 밖으로 던지지 않는다(fail-open).
    None 행은 버리고, 키 집합이 다른 행이 섞이면 넣지 않는다(벌크 insert가 통째로 실패하는 것을 미리 막는다)."""
    rows = [r for r in (rows or []) if r]
    if not rows:
        return {}
    keys = frozenset(rows[0])
    if any(frozenset(r) != keys for r in rows):
        print('[구독자 큐] news 행 키 집합이 서로 다름 — 적재 안 함(벌크 insert 요건)')
        return {}
    done = {}
    for i in range(0, len(rows), AUDIENCE_CHUNK):
        part = rows[i:i + AUDIENCE_CHUNK]
        try:
            sb.table('subscriber_queue').insert(part).execute()
        except Exception as e:
            print(f'[구독자 큐] news {len(part)}행 적재 실패(무시): {str(e)[:160]}')
            continue
        for r in part:
            done[r['level']] = done.get(r['level'], 0) + 1
    if done:
        print('[구독자 큐] news ' + ' · '.join(f'{lv} {done[lv]}건' for lv in NEWS_LEVELS if lv in done)
              + ' 적재 완료 — 받는 단위별로 발송됨')
    return done
