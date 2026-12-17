// ============================================================================
//  rag_core.js — 자문 검색의 **순수 규칙**(키워드 추출·법령 어휘 대응표·제외어·순위 융합·컨텍스트 문구·상한 상수)
//  한 파일 (#215, 2026-09-25, 개선안 §4-2-12 단계 A).
//
//  배경: 같은 규칙이 대시보드(app.js)와 텔레그램 봇(rag.ts)에 두 벌로 있었고 "동일 유지" 주석 52개로만 지켜졌다.
//  실측(2026-09-25) 결과 상수 표는 아직 같았지만 함수 3개는 이미 갈라져 있었다 — 뉴스 검색어 추출(불용어·분야어·정렬),
//  조문 참조 머리의 점수 표기(대시보드만), 법령요약 지시문(문장 수). 규율이 아니라 구조로 막는다: 여기 한 파일을
//  브라우저(index.html <script>, app.js보다 먼저), Deno Edge(rag.ts `import './rag_core.js'`), node 테스트
//  (tests/rag_core.test.js)가 그대로 쓴다 — cite_verify.js(#155)와 같은 방식이라 TS 문법·export 없이
//  globalThis.RagCore에 붙인다. 이 파일을 고치면 telegram-webhook 재배포 + index.html 캐시버스터 + node 테스트.
//
//  이 파일에 두는 것 / 두지 않는 것:
//   · 둔다 — DB·네트워크를 만지지 않는 함수와 상수. 입력은 배열·문자열, 출력도 그렇다.
//   · 두지 않는다 — Supabase 조회, Haiku 확장, 임베딩, 스트림, 로그 출력, 화면 상태(lastKbSources 등).
//     그런 건 app.js·rag.ts가 각자 갖고, 여기 함수를 부른다. 매체별로 다른 것(봇 3,000자 지시·출력 토큰 상한)도 각자.
//   · 규칙을 바꿀 때는 여기만 고친다. app.js·rag.ts에 같은 이름을 다시 정의하지 말 것 —
//     tests/rag_core.test.js가 두 파일에서 이 이름들의 재정의를 찾으면 실패한다.
// ============================================================================
(function (root) {
  'use strict';

  // ── 법령 검색용 키워드 추출 ─────────────────────────────────────────────
  // 우선 키워드(법령 명사) — 상한 5개를 앞에서부터 자르므로, 질문 앞에 전제 문장이 붙으면 '추가지원금·이용자' 같은
  // 법령 어휘가 '직접·운영' 뒤로 밀려 잘렸다(2026-09-17 실측, #173). 용언 어미는 '운영하고'·'지급하는'이 어미째
  // 키워드가 되면 ilike에 아무것도 안 걸리므로 뗀다.
  const PRIORITY_KW_RE = /제\d+조|주파수|할당|재할당|전자파|ITU|5G|6G|EMC|SAR|고시|시행령|시행규칙|적합성|기술기준|무선국|면허|허가|신청|승인|폐업|폐지|이용기간|지원금|장려금|차별|이용자|대리점|판매점|유통점|약관|요금|금지행위|과징금|과태료|벌칙|벌금|사업자|기지국|검사|등록|신고|취소|회수|위탁|도매|접속|설비|번호이동|결합|계약|고지|공시|재난|손해배상|개인정보|위치정보|단말|보조금|할인|선택약정|전기통신|전파|무선|공동이용|역무|커버리지|경매/;
  // 2026-09-26 사내 권고 반영(#244): '변경하려면'·'산정하나요'·'해야' 같은 어미가 통째 키워드로 남아 5칸을 먹었다.
  // 앞 13개 추가, 낱말 전체가 어미면 버린다.
  // 「거나」(2026-10-15, 장동선 판정 §4-5): '면제받거나'가 조사 '나'만 떨어져 '면제받거'로 반쪽 남지 않게 어미로 뗀다.
  const VERB_TAIL = /(하려면|하려고|하려는|하는데|하는지|해야|한다|해서|하기|하나요|하나|했나|할까|하고|하는|하며|하여|되는|되어|하면|합니다|입니까|인지|거나)$/;
  // 끝줄(알려줘·찾아줘·보여줘·설명해줘·다른가·무엇인가) = 요청·질문 말투(#244). 조사를 떼기 전 원래 낱말로도 검사한다 —
  // '다른가'·'무엇인가'는 조사 '가'가 먼저 떨어져 '다른'·'무엇인'이 되므로 뗀 뒤에만 보면 걸리지 않는다.
  const KW_STOPWORDS = ['이','가','은','는','을','를','의','에','에서','으로','로','과','와','도',
    '만','그','이것','저것','그것','있다','없다','하다','되다','이다','어떻게','어떤',
    '무엇','언제','어디','왜','누가','대해','관해','통해','위해','따라','대한','관한',
    '통한','위한','있는','없는','하는','되는','인','이란','이라는','라는','라고',
    '이고','이며','하고','이나','또는','그리고','하지만','그러나','따라서',
    '알려줘','찾아줘','보여줘','설명해줘','다른가','무엇인가'];
  // 조사 어미 제거 (예: "면허세에" → "면허세") — 잘린 어간도 ilike 부분일치로 검색됨
  // 「이나·나」(2026-10-15, 장동선 판정 §4-5): 「A나 B」의 '금지나'가 그대로 키워드가 돼 아무것도 못 찾았다(떼면 '금지'가 금지행위 조 제목에 걸린다).
  const KW_JOSA = /(에서는|으로는|에서의|이라는|에서도|에서|에는|으로|로는|보다|부터|까지|처럼|마다|조차|밖에|이나|은|는|이|가|을|를|의|에|와|과|도|만|나)$/;
  // 「나」를 조사로 떼지 않는 낱말 — 「나」로 끝나는 도메인 명사(안테나·코로나), 「나」까지 한 낱말인 부사·대명사(아무나·얼마나 …),
  // 용언의 「-으나·-거나」(뗀 자리에 '했으'·'받거' 같은 반쪽이 남는다). 이 낱말들은 종전처럼 통째로 둔다(아무나 → '아무'면 「아무런」에 걸린다).
  const KW_NA_KEEP = /(안테나|코로나|아무나|누구나|언제나|어디나|얼마나|으나|거나)$/;
  // 「제도」·「-도」 낱말(#338, 2026-11-08 — 사내 설계 발췌 1-ⓐ, 두 판 공통 상시 규칙): 조사 「도」를 떼면 「자기적합확인제도」가 「자기적합확인제」,
  // 「전계강도」가 「전계강」으로 반쪽이 남아 조문 글에 안 걸렸다.
  //  · 낱말(또는 조사 하나를 뗀 낱말 — 「…제도를」)이 「제도」로 끝나면: 「제도」 앞말 + 「제」가 KW_JE_KEEP(규제·문제 …)로 끝나면 「-제」 + 조사 「도」라
  //    조사만 뗀다(「사전규제도」 → 「사전규제」). 아니면 「제도」를 뗀 앞말(2글자 이상)을 낱말로 쓴다(「자기적합확인제도」 → 「자기적합확인」 — 합성어
  //    나누기이지 제외어가 아니라 「제도」 조각은 내지 않는다). 앞말이 1글자 이하(「법제도」·「제도」)면 지금 규칙 그대로.
  //  · 「도」로 끝나는 명사 KW_DO_KEEP(한도·용도·속도 …)은 조사 「도」를 떼지 않는다(「이용한도」·「주파수용도」·「전계강도」 그대로, 「한도를」은 「를」만 뗀다).
  //  목록은 사내판과 1:1이다 — 낱말을 더하거나 빼려면 사내판에 먼저 알리고 하네스 A/B로 잰다.
  const KW_JE_KEEP = /(규제|문제|과제|체제|경제|통제|공제|해제|삭제|전제|의제|복제|억제|강제|기제|명제)$/;
  const KW_DO_KEEP = /(한도|용도|속도|밀도|정도|온도|각도|강도|빈도|농도|고도|연도|난도|감도|순도|궤도|반도|채도|심도|조도|경도|위도)$/;
  // 조사 떼기 한 번(extractKeywords ③). 돌려준 글이 1글자면 부르는 쪽이 원래 낱말을 쓴다(종전과 같음).
  function stripJosaWord(w) {
    if (KW_NA_KEEP.test(w)) return w;
    const je = /제도$/.test(w) ? w : (/제도$/.test(w.replace(KW_JOSA, '')) ? w.replace(KW_JOSA, '') : null);
    if (je) {
      const pre = je.slice(0, -2);
      if (KW_JE_KEEP.test(pre + '제')) return pre + '제';
      if (pre.length >= 2) return pre;
    }
    if (KW_DO_KEEP.test(w)) return w;
    return w.replace(KW_JOSA, '');
  }
  // 순서: ① 원래 낱말이 제외어면 버림 ② 용언 어미가 붙어 있으면 어미부터 뗀다(#244) — 조사를 먼저 떼면 '운영하는'이 '는'만
  // 떨어진 '운영하', '취소하는'이 '취소하'로 남아 「자율심의기구등을 운영하는 자」 같은 무관 조문을 끌어왔다(A/B 실측)
  // ③ 어미가 없으면 조사를 뗀다 ④ 남은 어미를 한 번 더 떼고, 낱말 전체가 어미였으면('해야'·'한다') 버린다.
  // ⚠️ '관련'·'절차'·'경우' 같은 상투어를 여기서 버리지 말 것(#244 A/B 기각) — 버린 자리만큼 대응표·확장어가 키워드 10칸 안으로
  // 들어와 조문 정밀검색 5칸 경쟁을 바꾼다(「3G종료 관련 법 조항」에서 전파법 제25조의2가 빠졌다). 상투어는 isTitleStop이 막는다.
  function extractKeywords(text) {
    const words = String(text || '').split(/[\s,.·()[\]「」『』<>:;!?]+/)
      .map(function (w) { return w.replace(/[^가-힣a-zA-Z0-9.]/g, '').trim(); })
      .filter(function (w) { return !KW_STOPWORDS.includes(w); })
      .map(function (w) {
        const t = w.replace(VERB_TAIL, '');
        if (t !== w && t.length >= 2) return t;
        const s = stripJosaWord(w); return s.length >= 2 ? s : w;
      })
      .map(function (w) { const s = w.replace(VERB_TAIL, ''); if (s.length === 0) return ''; return s.length >= 2 ? s : w; })
      .filter(function (w) { return w.length >= 2 && !KW_STOPWORDS.includes(w); });
    const pri = words.filter(function (w) { return PRIORITY_KW_RE.test(w); });
    const all = pri.concat(words.filter(function (w) { return !pri.includes(w); }));
    return all.filter(function (v, i, a) { return a.indexOf(v) === i; }).slice(0, 5);
  }

  // ── 질문 끝 요청어 떼기 (#330, 2026-10-30 — 사내 bafffd75 (a)를 글자 그대로 옮김) ─────────────────
  // 사내 실서비스 「…고시 및 가이드라인 확인」에서 끝의 「확인」이 검색 낱말 5칸에 들어, 제목에 「확인」이 든 무관 조문(사실 확인·
  // 자기적합확인·현장확인)이 하이브리드 15칸 중 12를 차지했다. 질문 **맨 끝**의 요청어 꼴(REQ_CORE + 「좀」·조사·「해/하여/해서/하고」·
  // 「줘/주세요/…」·「바람/요망/부탁/요청/필요/요/함/가능」, 「알려 줘」류)만 되풀이해 떼고(「및」·「등」에서 멈춤), 남는 글이 없으면
  // 떼지 않는다. 가운데·합성어(사실 확인 절차·본인확인·확인서)는 그대로. 뗀 글은 **두 검색의 낱말 자리에만** 쓴다 — 조문 정밀검색
  // (searchLawArticles)과 조문 RAG(searchChunks/searchKeywords)의 extractKeywords·대응표·제외어·순위(rankChunks·titleActWeights·
  // rankLawHits). 확장어·trgm·의미검색·약관 게이트·지목 조문·뉴스·주제 구역·지시문은 질문 원문.
  // 외부 측정(10-30): extractKeywords가 앞 5낱말만 쓰므로 꼬리가 낱말에 드는 건 짧은 질문뿐 — 실제 질문 120 중 0, 측정 세트 71 중 1(i13).
  // rankLawHits는 질문 원문의 2~3글자 낱말을 제목 가점에 쓰므로 맨몸 「확인」이 끝에 오면(r01) 그 길로도 바뀐다.
  // 기각: QUERY_TITLE_STOP에 「확인」(사내 d) — 정확히 같은 낱말만 막아 「확인해줘」를 못 잡고(외부 120·71 변화 0), isTitleStop을 쓰는
  // 덧붙이기 낱말 문(L8·L9)까지 넓어진다. 뒤보기(?<=)는 쓰지 않는다(옛 Safari에서 파일 전체가 안 읽힌다, #290) — 앞 구분자를 잡고
  // 시작 위치를 그만큼 옮긴다(사내 정규식과 같은 위치). 끄기 = REQ_TAIL_OPTS.on = false(원문 그대로 = 종전과 바이트 같음).
  const REQ_TAIL_OPTS = { on: true };
  const REQ_CORE = ['확인', '검토', '정리', '요약', '안내', '문의', '질문'];
  const REQ_TAIL_SRC = /(?:\s*(?:을|를)?\s*(?:해|하여|해서|하고)?\s*(?:줘요|줘|주세요|주십시오|주실래요|줄래|주시기\s*바랍니다|주시기\s*바람|주기\s*바람|주면\s*좋겠어|싶어요|싶어|싶습니다|싶음)?)?(?:\s*(?:바람|바랍니다|요망|부탁(?:드립니다|드려요|해요|합니다|함)?|요청(?:드립니다|함)?|필요|요|함|가능))?/.source;
  const REQ_END_RE = new RegExp('(^|[\\s,·])((?:좀\\s*)?(?:' + REQ_CORE.join('|') + ')' + REQ_TAIL_SRC + '[\\s.?!~]*)$');
  const REQ_TELL_RE = /(^|[\s,·])((?:좀\s*)?알려\s*(?:줘요|줘|주세요|주십시오|줄래|주시기\s*바랍니다)[\s.?!~]*)$/;
  // 돌려줌 { text, tail } — 뗀 것이 없거나 꺼져 있으면 text = 질문 원문 그대로(끝 공백 포함), tail = ''.
  function stripRequestTail(question) {
    const q = String(question || '');
    if (!REQ_TAIL_OPTS.on) return { text: q, tail: '' };
    let s = q.replace(/\s+$/, '');
    const orig = s;
    for (;;) {
      const m = REQ_END_RE.exec(s) || REQ_TELL_RE.exec(s);
      if (!m) break;
      const at = m.index + m[1].length;
      if (!s.slice(0, at).trim()) break;
      s = s.slice(0, at).replace(/[ ,·]+$/, '');
    }
    if (s.length === orig.length) return { text: q, tail: '' };
    return { text: s, tail: orig.slice(s.length).replace(/^[ ,·]+|[ ,·]+$/g, '').replace(/[ .?!~]+$/, '') };
  }

  // ── 정책 어휘 → 법령 조문 표제어 대응표 ─────────────────────────────────
  // LLM 확장만으로는 이 간극을 못 넘는다(실측: Haiku·Sonnet 모두 "3G 종료"에서 '휴업·폐업'을 못 냄).
  // 법은 '서비스 종료'라 쓰지 않는다 — 전기통신사업법은 '휴업·폐업', 전파법은 '폐지·운용휴지'다.
  const LAW_SYNONYMS = {
    '종료': ['휴업', '폐업', '폐지', '휴지', '운용휴지'],
    '중단': ['휴업', '휴지', '정지', '중지'],
    '폐지': ['폐업', '폐지', '휴지'],
    '개시': ['개설', '허가', '등록', '신고'],
    '시작': ['개설', '허가', '등록'],
    '변경': ['변경허가', '변경등록', '변경신고'],
    '취소': ['취소', '정지', '철회'],
    '반납': ['반납', '회수', '재할당'],
    // #244: 조문 제목은 '사업의 휴업ㆍ폐업'처럼 둘을 함께 쓴다 — 한쪽만 물어도 양쪽 제목에 걸리게(사전 출신 가중 7).
    // A/B: 「기간통신사업 폐업」에 전기통신사업법 시행령 제24조(휴업 등의 승인 신청)가 새로 들어왔다.
    '폐업': ['휴업', '폐업'],
    '휴업': ['휴업', '폐업'],
  };
  // ── 실무 용어 → 법령 용어 (#83) ───────────────────────────────────────────
  //  임베딩 모델은 한국어 법령으로 학습돼 업계에서만 쓰는 외래어를 조문에 연결하지 못한다.
  //  실측: 「리파밍」을 원문 그대로 임베딩하면 1위가 약관규제법(0.441)이고, 법령 용어로 보강하면 전파법 제6조의2(0.541).
  //  확신하는 대응만 넣을 것 — 틀린 대응은 엉뚱한 조문을 1위로 올려 없느니만 못하다.
  const PRACTICE_TERMS = [
    [/리파밍|리파-밍|re-?farming/i, ['주파수회수', '주파수재배치', '주파수 회수', '주파수 재배치']],
    [/커버리지|coverage/i,          ['이용가능 지역', '서비스 제공 지역']],
    [/주파수\s*경매|경매/,           ['대가에 의한 주파수할당', '주파수할당']],
    [/알뜰폰|MVNO/i,                ['도매제공', '도매제공의무사업자']],
    [/재할당/,                      ['주파수할당', '이용기간']],
    // 세대 서비스 종료(2G·3G…) → 주파수 처리 조문 보강 (2026-08-07)
    [/(2G|3G|4G|5G|LTE|WCDMA|세대)\s*(이동통신|서비스)?\s*종료/i, ['주파수회수', '주파수할당의 취소', '이용기간']],
    // 기관명 별칭 (#154): 방송통신위원회 → 방송미디어통신위원회 개편. 옛 고시·보도자료·회의록 본문은 옛 이름,
    // 2026년 고시·법령명은 새 이름이라 어느 쪽으로 물어도 양쪽이 잡혀야 한다. 다음 개편 때는 여기 한 줄만 더한다.
    [/방송미디어통신위원회|방송통신위원회|방미통위|방통위/, ['방송통신위원회', '방통위', '방송미디어통신위원회', '방미통위']],
    // 유통·이용자보호 어휘(#173): 질문은 '차별·다르게'라 쓰고 법은 '금지행위·부당한 이용자 차별'이라 쓴다.
    // 한 단어가 아니라 조합으로 발동(설비 제공 차별 질문에 이용자 차별 조문이 끌려오지 않도록).
    [/지원금.{0,12}(차별|다르게|차등)|(차별|다르게|차등).{0,12}지원금/, ['지원금의 차별 지급 금지', '금지행위', '부당한 이용자 차별']],
    [/이용자.{0,12}(차별|다르게|차등)|(차별|차등).{0,12}이용자/, ['금지행위', '부당한 이용자 차별', '이용자의 이익']],
    [/장려금|인건비|임대료|판촉비|인센티브|실적수당|리베이트/, ['공정한 유통 환경 조성', '장려금', '금지행위']],
    [/대리점|판매점|유통점|직영/, ['대리점', '판매점', '판매점 선임에 대한 승낙', '공정한 유통 환경 조성']],
    [/추가지원금|공시지원금|공통지원금|보조금/, ['지원금', '지원금의 차별 지급 금지']],
    // 회계분리 → 법 49조(회계 정리) 제목(#336, 2026-11-02 — 사내 인계 쌍 글자 그대로). 질문은 「회계분리」, 법 조문 제목은 「회계 정리」라
    // 회계분리기준 고시 조각만 잡히고 법 조문이 빠졌다(외부 측정: 49조 핵심 칸 1~2/3 → 3/3, 기존 339문항 걸림 0).
    // ✗ 같은 인계의 「(통신 맥락) 시정조치·시정명령 → 금지행위에 대한 조치」는 받지 않았다 — 같은 제목인 전기사업법 23조·시행령 11조가
    //   21문항 중 8~10문항의 핵심 칸에 끼고, 「방통위·통신사·이통사」를 쓴 다른 법 질문 5/5에서 52조가 그 법 조문을 밀어냈다
    //   (local_docs/시정조치대응_261102/결과_261102.md). 좁힌 꼴은 Fable 판정 항목.
    [/회계\s*분리/, ['회계 정리']],
  ];
  // 요금·할인 상품의 중단·축소·인상 대응(#334, 2026-11-01 Fable 판정 local_docs/이용약관대응_검색표_261031/판정_261101.md).
  // syn = PRACTICE_TERMS 쌍(V2r), off = 중단·종료·폐지 대응어 키별 끔(V3 per-key + 보호어). 둘은 독립 — 한쪽만 끌 수 있다.
  // 끄면 그 규칙은 종전과 바이트 같음(쌍은 push하지 않고, 끔 표는 보지 않는다).
  const TARIFF_OPTS = { syn: true, off: true };
  // 법은 '할인 중단'이라 쓰지 않고 「이용약관(요금 및 이용조건)의 변경신고」(법 28조·영 34·35조)라 쓴다. 「이용약관의 신고」가
  // 앞 — 「중단」 질문은 10칸 중 9칸이 차서 첫째만 들어가고, 그 하나가 세 조문 제목에 정확히 걸려야 한다(D1: 핵심 칸 5 → 8;
  // 현행 KB에서 그 제목은 법 28조·영 34조·영 35조뿐). 앞 키워드가 집은 조각은 뒤 키워드가 못 집으므로(search_chunks_keywords)
  // 둘 다 10칸에 들어도 순서가 15칸을 바꾼다 — 순서를 바꾸지 말 것.
  const TARIFF_SYN_RE = /(할인|요금제|결합상품|요금).{0,12}(중단|종료|폐지|축소|변경|인상|없애)|(중단|종료|폐지|축소).{0,12}(할인|요금제|결합상품)/;
  if (TARIFF_OPTS.syn) PRACTICE_TERMS.push([TARIFF_SYN_RE, ['이용약관의 신고', '이용약관']]);
  // ── 법령 용어 동의어 (L5′, #289, 2026-10-07) ──────────────────────────────
  //  질문의 통용어 → 법령 원문 용어. 「재난대비 IDC 관련 규정은?」에서 Haiku 확장도 「집적정보통신시설」을 내지 못해
  //  집적정보 통신시설 보호지침·정보통신망법 제46조가 참조 자료에 하나도 안 들어왔다(자문 세 문제 준비자료 §2).
  //  위 두 표와 달리 **넣는 규칙이 있다**(Fable 판정 `local_docs/자문세문제_판정_261007.md` §12-3) — 쌍 a → b는 검증 세트 밖에서
  //  다음 중 하나로 증명될 때만: ① b가 법령·고시의 조문 제목·정의 조문에 있고 a가 b의 부분 문자열 ② 법령·고시 본문·별표가
  //  「b(a)」로 나란히 적음 ③ KB에 적재된 보도자료·정책문서가 「a(b)」·「b(a)」로 나란히 적음 — 이어서 두 단계까지.
  //  질문 글귀만 있는 쌍(「장비 세금 → 등록면허세」·「특수목적 예산 → 특별회계」·「차별 → 공평」)은 넣지 않는다(질문 해석은
  //  Haiku 확장 몫). 낱말 → 낱말만(조 번호·문서명 금지), 증명 조각을 줄마다 적는다.
  //  이 표 출신은 질문당 LAW_TERM_MAX개까지(위 두 표는 상한 없음 — 「3G 서비스 종료」는 8개, 그 기준선은 그대로 둔다).
  //  표제어는 공백을 지운 질문에서 찾고(「데이터 센터」), 두 글자 표제어는 질문 낱말(조사 뗀 것)과 완전히 같을 때만
  //  (「보관」⊂「정보관리」 같은 오발동). 출력은 lawSynonymKeywords 끝에 붙어 확장어보다 앞에 선다(아래 slice(0,10)에서
  //  잘리지 않게 — 개발 20문항엔 이 표가 걸리는 질문이 없어 앞·뒤 자리가 결과를 바꾸지 않는다, 측정 `local_docs/L5동의어_261007/`).
  //  ✗ 「보관 → 보관기간」: 판정 문서는 통신비밀보호법 시행령 제41조 제목이라 했으나 실제 제목은 「전기통신사업자의 협조의무 등」
  //    (보관기간은 ②항 본문)이고 「보관기간」을 제목·정의에 가진 조문이 KB에 없어 ①을 못 넘는다(10-07 실DB).
  const LAW_TERM_SYNONYMS = [
    // ③ 과기정통부_보도자료_2024·2025·2026.md(부가통신 실태조사 표) 「인터넷 데이터센터(IDC)」 → ② 아래 줄 — 두 단계
    ['IDC', ['집적정보통신시설']],
    // ② 주요통신사업자의 통신시설 등급 지정 및 관리 기준(과학기술정보통신부고시 제2026-12호) 별표 1 「4. 집적정보통신시설(데이터센터)」
    ['데이터센터', ['집적정보통신시설']],
    // ① 지방세법 제37조(이미 납부한 등록면허세에 대한 조치)·같은 법 시행령 제49조(등록면허세 납부 확인 등)·시행령 별표 1 제목
    ['면허세', ['등록면허세']],
  ];
  const LAW_TERM_MAX = 4;
  function termHeadHit(query, head) {
    if (head.length <= 2) {
      return String(query || '').split(/[\s,.·()[\]「」『』<>:;!?/]+/).some(function (w) {
        const t = w.replace(/[^가-힣a-zA-Z0-9]/g, '');
        return t === head || t.replace(KW_JOSA, '') === head;
      });
    }
    return String(query || '').replace(/\s+/g, '').toUpperCase().indexOf(head.toUpperCase()) >= 0;
  }
  // 법령 용어 동의어 표 출신만(상한 적용) — exclude(위 두 표가 낸 말)와 **질문에 이미 든 말**은 빼고 센다.
  // 질문에 든 말을 내면 그 말이 사전 출신 가중(rankChunks 4·titleActWeights 7)을 받아 조문 정밀검색만 흔든다
  // (「등록면허세는 연간 얼마」에서 면허세 → 등록면허세가 그랬다 — 세제 미니 세트 t01·t02 구성 변화, 10-07 측정). 이 표는 질문에 없는 법령 용어를 더하는 일만 한다.
  function lawTermKeywords(query, exclude) {
    const ex = exclude || [];
    const qn = String(query || '').replace(/\s+/g, '').toUpperCase();
    const out = [];
    LAW_TERM_SYNONYMS.forEach(function (pair) {
      if (termHeadHit(query, pair[0])) pair[1].forEach(function (t) {
        if (out.length < LAW_TERM_MAX && ex.indexOf(t) === -1 && out.indexOf(t) === -1 &&
            qn.indexOf(t.replace(/\s+/g, '').toUpperCase()) === -1) out.push(t);
      });
    });
    return out;
  }
  // 할인·요금제·혜택·상품의 중단·종료·폐지는 사업의 휴업·폐업(법 19·26조)이 아니라 이용약관 변경이다(#334 D3) — 그 키의 대응어
  // (휴업·휴지·정지·중지 …)만 끈다. 세 키를 한꺼번에 끄지 않는다(「할인 중단과 함께 … 서비스를 종료」는 종료 쪽이 살아야 한다).
  // 보호어: 「3G 요금제 종료」·「와이브로 요금제 종료」는 상품이 역무 그 자체라 19조가 근거 — 세대·역무·휴업·폐업이 질문에 있으면 끄지 않는다
  // (3G 대응 쌍은 「3G (서비스)? 종료」 꼴만 잡아 이 질문들을 못 받는다). 낱말 '폐지'는 질문 낱말로 남고 사전 가중만 내려간다.
  const TARIFF_OFF_NOUN = '(할인|요금|혜택|결합|상품|요금제|프로모션)\\S{0,8}\\s*';
  const TARIFF_OFF_KEYS = { '중단': new RegExp(TARIFF_OFF_NOUN + '중단'), '종료': new RegExp(TARIFF_OFF_NOUN + '종료'), '폐지': new RegExp(TARIFF_OFF_NOUN + '폐지') };
  const TARIFF_OFF_GUARD = /(2G|3G|4G|5G|LTE|WCDMA|CDMA|와이브로|역무|휴업|폐업)/i;
  function tariffSynOff(query) {   // 끈 키 목록(집계 표식·시험용) — off가 꺼져 있거나 보호어가 있으면 []
    if (!TARIFF_OPTS.off) return [];
    const q = String(query || '');
    if (TARIFF_OFF_GUARD.test(q)) return [];
    return Object.keys(TARIFF_OFF_KEYS).filter(function (k) { return TARIFF_OFF_KEYS[k].test(q); });
  }
  // search_meta 집계 행(#334) — 두 buildAdvisoryContext가 낱말 자리에 쓰는 글(꼬리 뗀 kwQuery)로 부른다. 발동이 없으면 null(행을 안 남김).
  // 검색 결과엔 영향 0. syn = 쌍이 실제로 붙었는지(TARIFF_OPTS.syn까지), off = 끈 키.
  function tariffMeta(query) {
    const q = String(query || '');
    const syn = !!TARIFF_OPTS.syn && TARIFF_SYN_RE.test(q);
    const off = tariffSynOff(q);
    return (syn || off.length) ? { fn: 'tariff', ms: 0, rows: null, error: null, syn: syn, off: off } : null;
  }
  // 질문에 정책 동사·실무 용어가 있으면 대응하는 법령 표제어를 돌려준다 (검색 키워드에 추가 투입용)
  function lawSynonymKeywords(query) {
    const q = String(query || '');
    const off = tariffSynOff(q);
    const out = [];
    Object.keys(LAW_SYNONYMS).forEach(function (k) {
      if (off.indexOf(k) >= 0) return;
      if (q.indexOf(k) >= 0) LAW_SYNONYMS[k].forEach(function (s) { if (out.indexOf(s) === -1) out.push(s); });
    });
    PRACTICE_TERMS.forEach(function (pair) {
      if (pair[0].test(q)) pair[1].forEach(function (t) { if (out.indexOf(t) === -1) out.push(t); });
    });
    return out.concat(lawTermKeywords(q, out));
  }
  // 시맨틱 검색용 질의 보강 — 원 질의는 지우지 않고 뒤에 덧붙인다(원 표현이 맞는 경우를 잃지 않도록)
  function expandQueryForSemantic(query) {
    const q = String(query || '');
    const add = [];
    PRACTICE_TERMS.forEach(function (pair) {
      if (pair[0].test(q)) pair[1].forEach(function (t) { if (add.indexOf(t) === -1) add.push(t); });
    });
    return add.length ? (q + ' ' + add.join(' ')) : q;
  }

  // ── 제외어·위계·도메인 ───────────────────────────────────────────────────
  // 질문 상투어 — 조문 제목 가점·주제 매칭에서 제외 ('절차'가 「규제심사 절차」 같은 무관 조문 제목에 걸려 상위를 차지하는 것 방지)
  // 뒤 7개(#244): '다른'이 「다른 법령과의 관계」 제목 가점을 받는 등. 키워드 추출에서는 버리지 않는다(extractKeywords 주석).
  const GENERIC_QUERY_WORDS = ['방법', '방안', '절차', '하는', '관련', '대한', '다른', '같은', '이런', '그런', '경우', '내용', '사항'];
  // 제목 가점·키워드 조회 제외어(#173) — 두 글자 일반어('직접'·'실적'·'시스템')가 조문 제목에 우연히 있으면 행위어 가중을 받아
  // 무관 법령이 정밀검색 상위를 차지했다. 글자 수 규칙이 아니라 목록이다 — 검사·할당·면허 같은 두 글자 법령 행위어는
  // 계속 가점을 받아야 한다. 표제어 사전(LAW_SYNONYMS·PRACTICE_TERMS) 출신 단어는 예외(isTitleStop).
  const QUERY_TITLE_STOP = GENERIC_QUERY_WORDS.concat(['직접', '운영', '지급', '지원', '공식', '주체', '제공', '이용', '사용', '관리', '기준', '대상', '내용', '경우', '필요', '가능', '여부', '포함', '위반', '규정', '조항', '법령', '법률', '사항', '업무', '기관', '정부', '회사', '사업', '서비스', '시스템', '개선', '요구', '의무', '비용', '추가', '현재', '기존', '정책', '제도', '문제', '질문', '분석', '검토', '해당', '적용', '가입', '조건', '실적', '목표', '개인', '차원', '역할', '직원', '정규', '소속', '통신사', '이통사', '기반', '기본', '체계', '구조', '방식', '형태', '단계', '수준', '범위', '주요', '전체', '일부', '최대', '최소', '이상', '이하', '이후', '이전', '별도', '자체', '본인', '상대', '타인']);
  function isTitleStop(kw, query) {
    if (QUERY_TITLE_STOP.indexOf(kw) === -1) return false;
    const norm = kw.replace(/\s+/g, '').toLowerCase();
    return !lawSynonymKeywords(query).some(function (s) { return s.replace(/\s+/g, '').toLowerCase() === norm; });
  }
  // 법령 위계 (동점 정렬용): 법률 > 대통령령 > 부령·총리령 > 고시·훈령 등
  function lawRank(docName) {
    const d = docName || '';
    if (/\(법률\)/.test(d)) return 4;
    if (/\(대통령령\)/.test(d)) return 3;
    if (/(부령|총리령)\)/.test(d)) return 2;
    return 1;
  }
  // 도메인 사전확률: 이 KB는 전파·통신 정책용이라, 행위·주제 점수가 같으면 전파·통신 계열 법령이
  // 국가재정법·위치정보법 같은 부수 수록 문서보다 근거일 확률이 높다 (질문과 무관한 상수 가점)
  const DOMAIN_DOC_RE = /전파|통신|무선|주파수/;

  // ── 뉴스 전용 키워드 추출 — 위 extractKeywords(법령 검색용)와 반드시 분리 ──────
  // 여기 불용어('통신사','영향','분석' 등)를 extractKeywords에 넣으면 법령 RAG 검색 품질이 함께 망가진다.
  // (사고: "같은 지하철인데 통신사 와이파이 속도…" 질문에서 키워드가 '같은/지하철인데/통신사'로 뽑혀 정작 질문이
  //  인용한 기사 본문이 프롬프트에 못 들어갔음 — '인데'가 조사 목록에 없어 0건)
  // 2026-09-25 통일(운영자 결정): 불용어·분야어는 대시보드판(2026-07-30)과 봇판(2026-08-01)의 합집합, 분야어 밖 단어는
  // 대시보드판대로 긴 단어 먼저(더 구체적인 낱말이 6개 상한 안에 남도록).
  const NEWS_STOPWORDS = ['같은','같이','최대','최소','정도','이유','영향','분석','분석해','분석해줘','차이',
    '통신사','통신','관련','현황','상황','내용','문제','방법','방안','대응','전망','의미','비교','평가','수준','규모',
    '최근','요즘','지금','현재','올해','작년','국내','해외','업계','우리','회사','부분','경우','전체',
    '해줘','알려줘','설명','설명해줘','정리','정리해줘','작성','검토','어떻게','어떤','무엇','언제','어디','왜',
    '있다','없다','하다','되다','이다','대해','관해','통해','위해','따라','대한','관한','그리고','하지만'];
  // 조사·어미 (extractKeywords보다 넓게 — 뉴스 질문 말투를 벗긴다: "지하철인데" → "지하철")
  const NEWS_TAIL = /(이라는데|이라는|이라며|이라고|인데도|에서는|으로는|에서의|에서도|라는데|인데|인가|인지|라며|라고|는데|에서|에는|으로|로는|보다|부터|까지|처럼|마다|조차|밖에|이나|나는|은|는|이|가|을|를|의|에|와|과|도|만)$/;
  // 통신·전파 도메인어 — 우선순위 부여 + 조사 절단 보호에 함께 쓴다
  const NEWS_DOMAIN_RE = /주파수|대역|백홀|기지국|중계기|와이파이|WiFi|5G|6G|3G|2G|LTE|위성|전파|간섭|품질평가|재할당|할당|요금|보조금|단말|로밍|알뜰폰|MVNO|망중립|해킹|유출|과징금|지하철|철도|국회|고시|시행령|입법예고|종료|폐지|휴지|IoT/i;
  function extractNewsKeywords(text) {
    const words = String(text || '').split(/[\s,.·()[\]「」『』<>:;!?"']+/)
      .map(function (w) { return w.replace(/[^가-힣a-zA-Z0-9]/g, '').trim(); })
      .map(function (w) {
        const s = w.replace(NEWS_TAIL, '');
        if (NEWS_DOMAIN_RE.test(s)) return s;     // "지하철인데"→"지하철", "와이파이에서는"→"와이파이"
        if (NEWS_DOMAIN_RE.test(w)) return w;     // "와이파이"의 끝 '이'를 조사로 오인해 자르는 것 방지
        return s.length >= 2 ? s : w;
      })
      .filter(function (w) { return w.length >= 2 && NEWS_STOPWORDS.indexOf(w) === -1; });
    const uniq = words.filter(function (v, i, a) { return a.indexOf(v) === i; });
    const pri = uniq.filter(function (w) { return NEWS_DOMAIN_RE.test(w); });
    const rest = uniq.filter(function (w) { return !NEWS_DOMAIN_RE.test(w); })
      .sort(function (a, b) { return b.length - a.length; });
    return pri.concat(rest).slice(0, 6);
  }

  // ── 자문 뉴스 구역 채점(#309) — 낱말별 조회 결과(rows)에서 「질문 관련 최신 기사」 최대 3건을 고른다 ──
  // 종전(#35)엔 기사가 「낱말별 최신 10건 목록」에 몇 번 들었나로 점수를 매겨, 창(60일+잠금 ≈16천 건)에서 흔한 낱말
  // (사업자·주파수·이동통신)의 최신 10건을 그 주 폭주 이슈가 다 차지했다 — 10-14 「주파수 재할당 조건」 질문에 스페이스X
  // 주파수 인수 기사가 6점, 제목에 「주파수」가 있는 재할당 기사는 3점. 9/14 이후 실제 자문 41건 + 2건 눈가림 채점에서
  // 고른 기사 63%가 무관이었다. 이제는 받아 온 후보 안에서 ⓐ 실제 포함 여부로 다시 센다(제목 3·본문 1) ⓑ 낱말마다 후보 안
  // 희소도로 가중(0.5~2.5) ⓒ 말투 낱말(서술·의문 어미, 의문사)은 채점에서 뺀다 — extractNewsKeywords는 국회 동향 구역도
  // 쓰므로 그대로 두고 여기서만 ⓓ 영문 낱말은 경계로(「3G」가 「3GPP」에 걸리지 않게), 영문+한글 붙여 쓴 낱말은 갈라서 셈
  // ⓔ 같은 사건(event 같음·제목 두 글자 묶음 겹침 ≥0.35)은 하나만 ⓕ 최소 관련도 — 제목에 낱말 1개 이상 그리고
  // (낱말 2개 이상 또는 제목에 가장 희귀한 낱말); 못 넘으면 비운다(관련 기사가 없는데 아무 기사나 3건 채우지 않는다).
  // 조회(낱말별 제목·본문 최신 10건)는 호출측 그대로 — 추가 조회 0. 「최신순 상위 N건」으로 되돌리지 말 것(#35).
  // #309-보론2(NV1·NV2에서 본 빈틈, 표본 밖 NV3로 검증): 말투 꼴(ㅆ 받침 활용·관형 「-어진·-던」·인용 「-다고」·「-히」·조사 「이랑」),
  // 두 글자 낱말이 한글 덩어리 한가운데 걸린 것(「현장애로」의 「장애」), 흔한 낱말 둘만 맞은 기사, 질문 낱말 하나만 든 기사를 거른다.
  // titleLimit = 호출측 낱말별 제목 조회의 limit(10)과 같아야 한다 — 「흔한 낱말」(제목 조회가 꽉 찬 낱말)을 이것으로 가린다
  const NEWS_RANK_OPTS = { top: 3, titleW: 3, bodyW: 1, idfMin: 0.5, idfMax: 2.5, idfScale: 2, dupJaccard: 0.35, titleLimit: 10 };
  // 말투 낱말 — 낱말 목록이 아니라 어미 모양으로(질문 문장에 맞춰 낱말을 늘리지 말 것 — 과적합)
  const NEWS_FILLER_WORDS = ['누가', '누구', '무슨', '뭐', '뭐야', '뭐지', '뭔지', '뭔가', '어떠한', '어떤지', '어때', '얼마', '얼마나',
    '이를', '이게', '그게', '이것', '그것', '이런', '그런', '저런', '이렇게', '그렇게', '다음', '이번', '질문', '답변',
    // 지시어·접속 부사·말버릇 부사(#309-보론 — 닫힌 목록)
    '이거', '그거', '저거', '이건', '그건', '저건', '그럼', '그러면', '그런데', '그래서', '그때', '이때', '여기', '거기', '저기',
    '맞아', '맞나', '맞지', '맞죠', '그래', '아니야', '아니면', '아니라', '아니고', '됐어', '했어', '없어', '다시', '혹시', '정말', '진짜', '그냥', '먼저', '이미', '아직', '계속', '바로'];
  const NEWS_FILLER_RE = new RegExp('(' + [
    // 하다·되다·있다·없다 활용(「하신·되신」 높임 관형, 「없이」 부사형 — #309-보론2)
    '하는|하고|하여|해서|해야|하지|하기|하게|하려|하면|하며|한다|하나|한지|할까|할수|할지|하려면|하려고|해줘|하세요|합니다|했으나|하였으나|했는데|하는데|한데|했나|한거|하신',
    '되는|되면|되어|되고|되나|되지|되기|될까|될수|될지|된다|된지|됐나|되었으나|되었|되려고|되신',
    '있는|있을까|있나|있고|있어|있으면|있다|있을|있는지|없는|없을까|없나|없고|없다|없을|없는지|없이',
    // 인용 「-다고·-라고·-냐고·-자고」(#309-보론2)
    '다고|라고|냐고|자고',
    // 연결·의문·종결 어미
    '려면|려고|으면|으며|이며|으나|지만|는데|은데|인데|던데|는지|은지|운지|인지|을지|는가|은가|한가|던가|지나|이다|니다|니까',
    '나요|가요|까요|세요|해요|돼요|어요|아요|군요|네요|지요|죠|줘|주세요|줄래|예요|에요|고요',   // 「거예요」·「언제부터고요」(#309-보론2)
    '어서|아서|여서|워서|쳐서|와서|져서|려서|켜서|적인|위한|위하여|관한|대한|의한|인한|통한|따른|향한|는거|인거|된거|할거|은거',
    // 양보 「-어도」(#309-보론 — 「해도」가 「탈퇴해도」·「신고해도」 제목에 걸렸다)
    '해도|어도|아도|여도|워도|져도|와도|봐도|돼도|되도',   // 「라도」는 「전라도」가 걸려 뺀다
    '기면|보면|오면|주면|두면|르면|리면|키면|치면',          // 「어기면」·「따르면」
  ].join('|') + ')$');
  // 「-면」(조건)은 동사 어간 + 면 꼴만 — 「면」으로 끝나는 낱말 전체로 넓히면 「감면」·「사면」·「측면」 같은 명사가 빠진다
  // 단어 안에 활용형이 끼어 붙여 쓴 구(「해당하는경우」·「종료하기위한」)
  const NEWS_FILLER_INNER_RE = /(하는|되는|있는|없는|하기위한|하려는)/;
  // 「한·게·야」로 끝나는 명사 — 어미 규칙의 예외(일반 한국어 낱말)
  const NEWS_NOUN_HAN_RE = /(기한|권한|제한|상한|하한|시한|최대한|최소한|무한|유한)$/;
  // 「할·될」로 끝나는 명사 — 미래 관형 「-할·-될」 규칙의 예외(#309-보론2)
  const NEWS_NOUN_HAL_RE = /(역할|분할|관할|직할|통할)$/;
  // ㅆ 받침 음절(있·었·았·였·했·됐·겠·왔·봤 …)은 「있다」와 시제 선어말어미(-았/었/겠-)가 붙은 활용에만 나온다 — 한자어엔 없고
  // 고유어 명사에도 사실상 없다(#309-보론2: 「나왔지」·「접겠다고」·「손봤다고」). 어미를 하나씩 늘리는 대신 이 한 모양으로 본다.
  function newsHasSsFinal(s) {
    for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i) - 0xAC00; if (c >= 0 && c < 11172 && c % 28 === 20) return true; }
    return false;
  }
  function isNewsFillerWord(w) {
    const s = String(w || '');
    if (/^[A-Za-z0-9]+$/.test(s)) return false;
    if (NEWS_FILLER_WORDS.indexOf(s) >= 0) return true;
    if (newsHasSsFinal(s)) return true;                                               // 「나왔지」·「했던」·「있었는데」(#309-보론2)
    if (/^\d+번(째)?$/.test(s)) return true;                                     // 「3번」 — 앞 답 항목 가리키기
    if (/^[가-힣](을|를|은|는)$/.test(s) && !/^(마을|가을|고을)$/.test(s)) return true;   // 「이를」·「법을」 — 한 글자 + 조사
    if (NEWS_FILLER_RE.test(s)) return true;
    if (s.length >= 4 && NEWS_FILLER_INNER_RE.test(s.slice(1, -1))) return true;
    if (/까$/.test(s)) return true;
    if (/[은는]$/.test(s)) return true;                                          // 조사 한 번만 떼어 남은 「괜찮은」·「되는」
    if (s.length >= 3 && /하$/.test(s) && !/(저하|이하|산하|영하)$/.test(s)) return true;   // 「지원하(는)」 — 조사 떼고 남은 어간
    if (s.length >= 3 && /된$/.test(s)) return true;                              // 「철회된」
    if (s.length >= 3 && /한$/.test(s) && !NEWS_NOUN_HAN_RE.test(s)) return true; // 「필요한」·「동일한」
    if (/야$/.test(s) && !/분야$/.test(s)) return true;                           // 「거쳐야」·「뭐야」
    if (s.length >= 3 && /게$/.test(s) && !/(무게|가게)$/.test(s)) return true;   // 「다르게」·「관한게」
    if (/며$/.test(s)) return true;
    if (/져$/.test(s)) return true;                                               // 「정해져」(-어져, #309-보론)
    // 관형 어미 모양(#309-보론2) — 피동 「-어진」(「없어진」·「정해진」·「알려진」), 회상 「-던」
    if (s.length >= 3 && /[어아여해워려쳐혀춰뤄겨]진$/.test(s)) return true;       // 「추진·촉진」은 앞 글자가 달라 안 걸린다
    if (s.length >= 3 && /던$/.test(s)) return true;
    if (s.length >= 3 && /히$/.test(s)) return true;                              // 부사 「-히」(「정확히」·「철저히」)
    return false;
  }
  // 채점 낱말에서만 떼는 꼬리(#309-보론2) — 조회 낱말 추출(NEWS_TAIL)이 한 번만 떼거나 목록에 없어 남는 것. 뗀 줄기가 2자 이상일 때만.
  // ① 두 글자 이상 조사(「핵심이랑」·「사업자에게」) — 「로」 하나는 「도로·회로·선로」 같은 명사가 많아 떼지 않는다
  // ② 하다·되다 동사의 미래 관형 「-할·-될」은 줄기 명사로(「개설할」 → 「개설」 — 통째로 빼면 「신고하지 아니하고 개설할 수 있는
  //    무선국」 공고를 잃는다). 「역할·관할」 같은 명사는 그대로.
  const NEWS_SCORE_JOSA_RE = /(이랑|랑|에게|한테|께서)$/;
  function newsScoreStem(s) {
    const a = s.replace(NEWS_SCORE_JOSA_RE, '');
    if (a !== s && a.length >= 2) return a;
    if (s.length >= 3 && /[할될]$/.test(s) && !NEWS_NOUN_HAL_RE.test(s)) return s.slice(0, -1);
    return s;
  }
  // 채점 낱말: 말투 낱말 빼고, 영문+한글 붙여 쓴 낱말(「3G서비스」)은 글자 종류 경계로 갈라 각각 2자 이상만
  function newsScoreWords(kws) {
    const out = [];
    (kws || []).forEach(function (k) {
      const s = newsScoreStem(String(k || '').trim());
      if (!s || isNewsFillerWord(s)) return;
      const parts = /[A-Za-z0-9]/.test(s) && /[가-힣]/.test(s) ? (s.match(/[A-Za-z0-9]+|[가-힣]+/g) || []) : [s];
      parts.forEach(function (p) {
        if (p.length < 2 || (parts.length > 1 && isNewsFillerWord(p))) return;
        if (out.indexOf(p) === -1) out.push(p);
      });
    });
    return out;
  }
  function newsHas(text, k) {
    const s = String(text || '');
    if (/^[A-Za-z0-9]+$/.test(k)) return new RegExp('(^|[^A-Za-z0-9])' + k + '(?![A-Za-z0-9])', 'i').test(s);   // 영문·숫자만이라 특수문자 없음
    const t = s.toLowerCase(), q = k.toLowerCase();
    if (!/^[가-힣]{2}$/.test(q)) return t.indexOf(q) >= 0;
    // 두 글자 한글 낱말은 한글 덩어리 한가운데(앞뒤 글자가 모두 한글)에 걸린 것은 세지 않는다(#309-보론2) — 「현장애로」(현장+애로)의
    // 「장애」, 「하위법령」의 「위법」처럼 음절이 우연히 겹친 것이다. 덩어리 처음(「장애로」)·끝(「통신장애」·「인허가」)은 센다.
    for (let i = t.indexOf(q); i >= 0; i = t.indexOf(q, i + 1)) {
      if (!(i > 0 && /[가-힣]/.test(t[i - 1]) && i + 2 < t.length && /[가-힣]/.test(t[i + 2]))) return true;
    }
    return false;
  }
  function newsBigrams(t) {
    const s = String(t || '').replace(/[^가-힣A-Za-z0-9]/g, ''), g = new Set();
    for (let i = 0; i < s.length - 1; i++) g.add(s.slice(i, i + 2));
    return g;
  }
  function newsJaccard(a, b) {
    let x = 0; a.forEach(function (v) { if (b.has(v)) x++; });
    return x / ((a.size + b.size - x) || 1);
  }
  // kws = 조회에 쓴 낱말(extractNewsKeywords 출력 그대로), rows = 모든 조회 결과를 이어 붙인 것(중복 가능 — 제목으로 합침).
  // 반환 { picked: 고른 행(순위순, 0~top개), words: 채점 낱말, rare: 후보 안 가장 희귀한 낱말 }
  function rankNewsCandidates(kws, rows, opts) {
    const o = Object.assign({}, NEWS_RANK_OPTS, opts || {});
    const words = newsScoreWords(kws);
    const byTitle = new Map();
    (rows || []).forEach(function (n) {
      if (!n || !n.content || !n.title) return;                                 // 본문 없으면 발췌 불가(종전과 같음)
      if (!byTitle.has(n.title)) byTitle.set(n.title, n);
    });
    const pool = Array.from(byTitle.values());
    if (!words.length || !pool.length) return { picked: [], words: words, rare: null };
    // 흔한 낱말 = 받아 온 행(본문 없는 행도) 중 제목에 그 낱말이 든 기사가 titleLimit건 이상 — 그 낱말의 제목 조회가 꽉 찼다는 뜻,
    // 곧 창 전체에서 제목 10건 이상(#309-보론 F3과 같은 잣대).
    const tSeen = {};
    words.forEach(function (k) {
      const titles = new Set();
      (rows || []).forEach(function (n) { if (n && n.title && newsHas(n.title, k)) titles.add(n.title); });
      tSeen[k] = titles.size;
    });
    // 채점 낱말이 하나뿐이면 그 낱말이 전문어일 때만(#309-보론) — 「그럼 그거 어기면 과태료는 얼마야?」(과태료 = 흔한 말)는 비우고,
    // 서술어가 6칸을 다 차지해 「사전승낙」 하나만 남은 긴 질문은 그 기사를 받는다(D43 Q27).
    if (words.length === 1 && tSeen[words[0]] >= o.titleLimit) return { picked: [], words: words, rare: null };
    const P = pool.length;
    const cnt = {};
    words.forEach(function (k) { cnt[k] = pool.filter(function (n) { return newsHas(n.title, k) || newsHas(n.content, k); }).length; });
    const idf = function (k) { return Math.min(o.idfMax, Math.max(o.idfMin, Math.log10((P + 1) / (cnt[k] + 1)) * o.idfScale)); };
    const rare = words.slice().sort(function (a, b) { return cnt[a] - cnt[b]; })[0];   // 같으면 앞 낱말(분야어 먼저)
    // 드문 낱말 = 조회한 낱말(kws 그대로)이고 흔하지 않은 것. 조회하지 않은 낱말(조사를 뗀 줄기, 영문·한글 가른 조각)은 받아 온 행만으로는
    // 흔한지 알 수 없어(제목 건수가 실제보다 적게 보인다) 드문 낱말로 치지 않는다.
    const kwSet = {};
    (kws || []).forEach(function (k) { kwSet[String(k || '').trim()] = true; });
    const scored = pool.map(function (n) {
      let s = 0, tHits = 0, hits = 0, rareHit = false;
      words.forEach(function (k) {
        const w = idf(k), ti = newsHas(n.title, k), ci = newsHas(n.content, k);
        if (ti) { s += o.titleW * w; tHits++; }
        if (ci) s += o.bodyW * w;
        if (ti || ci) { hits++; if (kwSet[k] === true && tSeen[k] < o.titleLimit) rareHit = true; }
      });
      return { row: n, score: s, tHits: tHits, hits: hits, rareHit: rareHit };
    });
    // 최소 관련도(#309-보론2): 제목에 낱말 1개 이상 + 질문 낱말 2개 이상(채점 낱말이 하나뿐인 질문만 하나 — 위 전문어 잣대) +
    // (제목에 후보 안 가장 희귀한 낱말 / 제목에 낱말 2개 이상 / 맞은 낱말 중 드문 낱말 하나 이상).
    // ⓐ 가장 희귀한 낱말 하나만 제목에 있고 질문의 다른 낱말은 어디에도 없는 기사(「다음 단계 제안 중 3번」 → 「고객 제안 1만4000건」,
    //    「재난문자 시스템 개선 의무」 → 「재난문자 전광판 협약」)는 받지 않는다 — #309가 낱말 하나를 허용한 이유(「사전승낙」 하나만 남은
    //    질문, 「3G서비스」)는 이제 낱말 하나뿐인 질문의 전문어 잣대와 영문·한글 가르기가 맡는다.
    // ⓑ 제목 하나 + 본문 일치만으로 넘을 때는 맞은 낱말 중 하나는 드문 낱말이거나, 흔한 낱말뿐이면 셋 이상이어야 한다 — 「통신사업자」 제목 +
    //    「기준」 본문, 「조건」 제목 + 「이동통신」 본문처럼 흔한 낱말 둘만 맞은 기사는 질문의 전문어(「상호접속」·「재난로밍」)가 든 기사가
    //    없다는 뜻이다(흔한 낱말 둘은 우연히 함께 나오지만 셋이면 증거다 — 「유료방송」 제목 + 「방미통위·IPTV」 본문).
    //    제목에 둘(「주파수」+「재할당」)은 둘 다 흔해도 그대로 받는다 — 주제어도 60일에 제목 10건은 넘는다.
    const ranked = scored
      .filter(function (c) {
        return c.tHits >= 1 && (words.length === 1 || c.hits >= 2) &&
          (newsHas(c.row.title, rare) || c.tHits >= 2 || c.rareHit || c.hits >= 3);
      })
      .sort(function (a, b) { return b.score !== a.score ? b.score - a.score : String(b.row.published_at || '').localeCompare(String(a.row.published_at || '')); });
    const picked = [];
    for (let i = 0; i < ranked.length && picked.length < o.top; i++) {
      const c = ranked[i], g = newsBigrams(c.row.title);
      const dup = picked.some(function (p) {
        return (c.row.event && p.event && c.row.event === p.event) || newsJaccard(g, newsBigrams(p.title)) >= o.dupJaccard;
      });
      if (!dup) picked.push(c.row);
    }
    return { picked: picked, words: words, rare: rare };
  }

  // ── 상한 상수 ───────────────────────────────────────────────────────────
  // 문서당 청크 상한 (doc_category별 차등): '추가지식' = 운영자가 일부러 넣은 논문·근거메모 → 8청크까지 깊게 참고
  // (일괄 3에서는 표지·방법론만 잡히고 핵심 결론이 컷 밖으로 밀리는 실측). 그 외 = 3 (한 문서 독식 방지).
  const PERDOC_LIMIT = { '추가지식': 8, 'default': 3 };
  // 전체 상위 컷 12→15: 추가지식 1편이 8을 차지해도 다른 문서 몫이 7 남게.
  const TOTAL_CHUNK_CUT = 15;
  // 자문 스트림 무수신 한도(ms) — '전체 시간'이 아니라 '한 조각도 안 오는 시간'. 3분(#205, B-7).
  const STREAM_IDLE_MS = 180000;
  // 인용 조문 통째 보강(#155) / 역참조 발췌(#155-보론4) 상한 — cite_verify.js expandArticles·buildCitingExcerpts에 넘긴다
  // charsPerArticle(#338, 0 = 끔 — 종전 maxChunksPerArticle조각): 조 통째 보강을 조당 글자 상한으로(사내 설계 1-ⓒ 후보 3,500 — 아래 ARTICLE_CHARS_CANDIDATE)
  const EXPAND_OPTS = { maxArticles: 10, maxChunksPerArticle: 4, maxAddedChunks: 14, charsPerArticle: 0 };
  const CITING_OPTS = { maxPerArticle: 4, maxTotal: 8, maxLen: 300 };
  // 별표 동반 인출(#90): 질문당 별표 개수 / 별표당 청크 (별표 하나가 최대 812청크라 상한 필수)
  const ANNEX_MAX_UNITS = 2;
  const ANNEX_MAX_CHUNKS = 6;
  // 별표 싣기 보완(2026-12-08, 사내 인계 「자문 별표 싣기 결함 2건」 — 기록 local_docs/별표싣기_결함_261208/결과_261208.md)
  //  A(결함 수정, 켬): 「무선종사자 자격·정원 배치기준 고시」 제4조의 「영 [별표19]」·「영 [별표22]」(전파법 시행령의 별표)가 그 고시의 별표 19·22로
  //    읽혀 별표 동반 2칸을 차지했고, 그 고시엔 별표 1·2뿐이라 조각이 없어 별표가 하나도 안 실렸다(같은 근거에서 그 조만 빼면 시행령 별표 18·19가 실림).
  //    · skipEmpty  — 조각이 있는 별표만 센 뒤 상한(ANNEX_MAX_UNITS)을 건다. 조회해 보는 후보는 maxTries개까지(빈 별표 하나에 DB 왕복 2번).
  //                   덧붙이기 별표 칸(fetchAddOns)도 첫 후보가 비면 다음 후보를 본다(addonTries).
  //    · gradeGuard — 「별표」 바로 앞 낱말이 법·영·시행령·시행규칙이고 그 급이 조문이 든 문서의 급(법률/대통령령/부령·총리령/그 밖)과 다르면
  //                   자기 문서의 별표로 읽지 않는다(annexOtherGrade — 약관 별표 ⓓ와 같은 종류의 건너뛰기). 그 별표를 상위 법령에서 찾아 싣지는 않는다.
  //  B(켬 — 운영자 결정 2026-12-11, 전체 상한 70,000과 함께 — ADDON_OPTS 설명; 지침 「별표당 6청크」 상한을 여기서만 푼다): whole — 별표 하나를 6조각으로 줄이지 않고 전부 싣는다. 12-08의 좁은 꼴(별표 동반 2칸에
  //    든 것만)을 12-10 사내 꼴로 넓혔다(규칙은 아래 fetchAnnexWhole, 측정 local_docs/별표싣기_결함_261208/통째싣기_사내꼴_결과_261210.md).
  //    대상 = 질문이 지목한 별표(#335) → 근거 순위순 「별표 N과 같다」(내용 전부를 별표에 넘긴 조 — 전파법 시행령 제115조 「…종사범위는 별표 17과 같다」)가
  //    가리킨 자기 문서 별표 가운데 wholeMaxChunks조각·wholeMaxChars자 이하인 첫 것, 질문당 wholeMaxUnits개. 별표 동반 2칸에 이미 들었으면 그 자리에서 전부,
  //    2칸 밖이면 같은 구역에 따로 한 칸, 덧붙이기 별표 칸과 같은 별표면 그 칸을 비우고 전부. 통째 별표는 전체 상한(trimAddOns)에서 덜리지 않는다.
  //    넓힌 네 가지는 따로 끄고 켠다(기본 = 사내 꼴): wholeAsked 지목 별표도 대상 · wholeOwn 2칸 밖 별표에 따로 한 칸 · wholeAddon 덧붙이기 별표 칸과 같은 별표도 ·
  //    wholeGround 어느 조문의 인용을 보나 — 'fill'(사내: 상한 구제·덧붙인 조문의 인용은 이미 실린 별표를 채울 때만) | 'base'(근거 조문만) | 'all'(좁히기 전).
  //    wholeSkipFull = 이미 다 실린 별표(6조각 이하)는 건너뛰고 다음 후보(사내는 접음 — 무관만 늘어났다, 기본 false).
  //    12-08의 좁은 꼴 = { wholeAsked: false, wholeOwn: false, wholeAddon: false, wholeGround: 'base', wholeSkipFull: true }.
  //    켠 근거(12-11, AI 0): 계기 꼴(전파법 시행령 별표 17) 다섯 꼴 6 → 15조각, 만든 재현 질문을 뺀 고유 215문항 중 별표가 실제로 는 47문항(평균 +4,161자) 눈가림 채점 꼭 12·보조 19·무관 16 —
  //    무관 16은 떠내려온 근거의 별표가 통째로 길어지는 것이라 상한과 무관하게 남는다(1주 뒤 실제 답 확인). 통째만 끄기 = whole false(전체 상한은 그대로 둬도 된다).
  //  ⓑ′(꺼 둠 — 운영자 결정 전, 2026-12-10): parentAnnex — gradeGuard가 건너뛴 인용(고시의 「영 [별표19]」)을 상위 법령 하나로 풀어 그 법령의 그 번호
  //    별표를 **인용이 적힌 그 자리**의 후보로 넣는다(resolveParentAnnexes — 이름 유도 또는 위임 표의 부모 바탕 법률이 하나일 때만, 감시 표의 현행 문서 급이
  //    낱말의 급과 같을 때만, 글이 다른 법령을 가리키면 안 푼다). 호출 쪽이 조회 함수(resolvers)를 넘길 때만 돈다 — 안 넘기면 켜도 종전 그대로.
  //    2칸·maxTries·6조각 상한은 그대로, 통째(whole) 대상 아님, 덧붙이기 별표 칸·/law에는 넓히지 않았다. 설계·측정 local_docs/별표싣기_결함_261208/상위별표_설계와_측정_261210.md
  //  ⚠️ 사내판이 1:1로 옮긴다 — 값·규칙을 바꾸기 전에 사내판에 알린다. 끄기: skipEmpty·gradeGuard를 false로(종전 바이트) + 캐시 번호 + telegram-webhook 재배포.
  //  parentTop·parentMinHits(허점 점검 12-10 — 떠내려온 근거의 상위 별표가 빈 칸을 채우는 것을 좁히는 문턱, 둘 다 0 = 문턱 없음):
  //   parentTop N = 근거 목록의 앞 N개 조각에 적힌 인용만(표 머리 보충의 「검색 상위 5위 안」과 같은 생각),
  //   parentMinHits N = 인용이 적힌 문장에 질문 키워드(applyKeywords)가 min(N, 키워드 수)개 이상(L9 준용의 minHits와 같은 규칙 — 키워드가 없으면 안 푼다).
  //   parentHitUnit 'sent'(그 문장) | 'chunk'(그 조각 전체 — 호·목으로 나뉜 조문은 머리 문장에 낱말이 있다).
  const ANNEX_OPTS = { skipEmpty: true, maxTries: 6, addonTries: 3, gradeGuard: true, whole: true, wholeMaxChunks: 20, wholeMaxChars: 16000, wholeMaxUnits: 1,
    wholeAsked: true, wholeOwn: true, wholeAddon: true, wholeGround: 'fill', wholeSkipFull: false, parentAnnex: false, parentTop: 0, parentMinHits: 0, parentHitUnit: 'sent' };
  // 국회 발언 희소어 상한 — assembly_speeches 약 1,100건 기준(≈4%)
  const ASM_RARE_MAX = 40;

  // ── 사업자 이용약관 게이트(#312-보론, 2026-10-16 — Fable 설계 10-15 `local_docs/약관등록_261015/게이트_설계.md`, 운영자 결정 D1~D7 권고안) ──
  // 약관(문서 분류 '약관', 문서명 첫 괄호 「(약관)」 — 10-16 기준 「SK텔레콤 5G 이용약관(약관)(2026.8)(20260826)」 하나)은 **질문 원문**에 약관 낱말이
  // 있을 때만 검색에 들인다. 공개(is_approved) 전 켬 실측에서 무관 질문 6/53에 약관이 끼었고(전파사용료 감면 → 약관 「위약금 면제」, 3G 종료 →
  // 일시정지·해지 조가 전파법 제16·72조를 밀어냄), 그 6문항 모두 질문 원문에는 약관 낱말이 없었다(확장어에는 5문항이 있다 — 그래서 확장어·사전
  // 번역어·임베딩 유사도·질문자 팀은 보지 않는다, 설계 §2-2).
  //  · 거는 자리(두 판 같게): ⓐ 3중 하이브리드 results(rankChunks·capSpill 앞) ⓑ 조문 정밀검색 lawRows(rankLawHits 앞) ⓒ 조문 의미검색 행
  //    (자문 lawSem, /law semExtra·요약층 다리) — 막히면 약관 행을 지운다(완전 제외, 별도 구역 없음 — 설계 §4). 상한 구제·덧붙이기·역참조·통째 보강은
  //    이 셋의 출력만 먹으므로 따로 안 건다. ⓓ 별표 동반·덧붙이기 별표 칸의 인용 수집은 **통과 여부와 무관하게** 약관 문서의 「별표 N」 인용을
  //    건너뛴다(annexWanted·각 파일 buildAnnexContext) — 약관 별표는 미등록이라 두 칸을 빈 채로 먹고 법령 별표를 밀어냈다(켬 실측 y08·i27·q14·i17).
  //    약관 별표를 등록하면 이 건너뛰기를 뺀다.
  //  · 약관 판별은 doc_category가 아니라 문서명(정밀검색·/law·가족 조회 행에는 doc_category가 없다, 설계 F6) — 업로드 이름 규칙(upload_law_pdf.py)이 맞춘다.
  //  · list(낱말 정규식 원본, 사내판도 이 문자열 하나를 읽는다): 세 글자 이상 낱말은 맨 일치, 두 글자 낱말은 뒤 글자 제한(조사·띄어쓰기·끝·허용 접미),
  //    「환불·해지·보상」은 앞 글자 제한 — 「요약정리(약정)·피해지역(해지)·분배상황(배상)·주요금지(요금)·반환불가(환불)·손실보상」을 막는다.
  //    룩비하인드는 쓰지 않는다(옛 Safari가 파일째 못 읽는다) — 앞 글자 제한은 한 글자를 먹는 **잡는 괄호**로 쓰고, 이 문자열의 잡는 괄호는 그
  //    셋뿐이다(나머지는 (?:…)·(?=…)): 기록할 낱말은 처음으로 잡힌 괄호의 길이만큼 앞을 뗀다.
  //  · mode: 'gate'(운영) / 'allow'(늘 통과 — 켬 실측과 같은 조건) / 'block'(늘 막음) — 회귀 하네스 --core-opts로만 바꾼다. on=false = allow.
  //  · 막힌 요청·통과한 요청은 search_meta에 {fn:'yak_gate', pass, words, dropped} 한 행(약관 행을 지웠거나 낱말이 걸린 요청만) — 2주 집계(D7)의 재료.
  const YAK_DOC_RE = /^[^(]+\(약관\)/;
  const YAK_E = '(?=[ \\t,.?!·、)」』을를이가은는의과와에도만]|으로|에서|부터|까지|$)';
  const YAK_GATE_OPTS = { on: true, mode: 'gate',
    list: '약관|위약금|이용정지|일시정지|손해배상|통화품질|청소년|법정대리인|트래픽|스팸|부가서비스|국제로밍|일할계산|번호이동'
      + '|요금(?=제|' + YAK_E.slice(3) + '|약정(?=기간|만료|보조금|' + YAK_E.slice(3)
      + '|(^|[^반])환불(?=받|하|규정|기준|' + YAK_E.slice(3)
      + '|(^|[^가-힣])해지(?=하|되|된|될|돼|시|통보|사유|' + YAK_E.slice(3) + '|(?:계약|직권|사전|약정|강제|임의|중도|자동)해지'
      + '|(^|[^실])보상(?=받|하|기준|범위|규정|' + YAK_E.slice(3) };
  function isYakDoc(docName) { return YAK_DOC_RE.test(String(docName || '')); }
  let yakReSrc = null, yakRe = null;
  // 질문 원문 → { pass, words, mode }. words = 걸린 낱말(앞 글자 제한이 먹은 글자는 뗌, 중복 없이 나온 순).
  function yakGateWanted(question) {
    const o = YAK_GATE_OPTS;
    const mode = o.on === false ? 'allow' : (o.mode || 'gate');
    const src = String(o.list || '');
    if (src !== yakReSrc) { yakReSrc = src; yakRe = src ? new RegExp(src, 'g') : null; }
    const words = [];
    if (yakRe) {
      const re = new RegExp(yakRe.source, 'g');   // 공유 g 객체의 lastIndex를 쓰지 않는다
      const q = String(question || '');
      let m;
      while ((m = re.exec(q))) {
        let pre = 0;
        for (let i = 1; i < m.length; i++) if (m[i] !== undefined) { pre = m[i].length; break; }
        const w = m[0].slice(pre);
        if (w && words.indexOf(w) === -1) words.push(w);
        if (!m[0].length) re.lastIndex++;
      }
    }
    return { pass: mode === 'allow' ? true : mode === 'block' ? false : words.length > 0, words: words, mode: mode };
  }
  // 막혔으면 약관 문서 행을 뺀 새 배열, 통과면 받은 배열 그대로(바꾸지 않는다). 행은 doc_name만 본다.
  function dropYakRows(rows, pass) {
    if (pass || !rows) return rows || [];
    return rows.filter(function (r) { return !(r && isYakDoc(r.doc_name)); });
  }
  // search_meta 기록 — 같은 요청의 세 입구가 한 행에 dropped를 더한다. 낱말이 걸렸거나 지운 행이 있을 때만 남긴다. meta가 없으면 아무것도 안 함.
  function yakGateNote(meta, gate, dropped) {
    if (!meta || !gate) return;
    const n = dropped || 0;
    let row = null;
    for (let i = 0; i < meta.length; i++) if (meta[i] && meta[i].fn === 'yak_gate') { row = meta[i]; break; }
    if (row) { row.dropped += n; return; }
    if (!gate.words.length && !n) return;
    row = { fn: 'yak_gate', pass: gate.pass, words: gate.words.slice(), dropped: n };
    if (gate.mode !== 'gate') row.mode = gate.mode;
    meta.push(row);
  }

  // ── 3중 하이브리드 융합 순위 (RRF) ────────────────────────────────────────
  // 종전(배경역사 #23)에는 키워드 정규화(0~1)+trgm(0.12~0.5)+시맨틱×2(0.9~1.5)를 그대로 합산해 척도가 다른 점수끼리
  // 싸웠다(시맨틱 상위=논문이어도 합산 우승). 각 검색을 '순위'로 환산해 1/(K+순위) 합으로 융합하면 척도 문제가
  // 사라진다(K=60 관례) — 점수 크기가 아니라 "몇 개의 검색에서 얼마나 상위였나"가 결정한다.
  // 입력: results = 키워드·trgm·시맨틱 결과를 id로 합친 청크 배열(_trgm_score·_semantic_score는 호출측이 채움),
  //       keywords = 최종 키워드(앞 10개만 씀), baseKeywords = 질문에서 직접 뽑은 키워드(가중 2), query = 원 질문.
  // 출력: 문서당 상한(PERDOC_LIMIT)·전체 상한(TOTAL_CHUNK_CUT)을 적용한 채택 청크 배열(순위순). results의 _score·_hybrid_score를 채운다.
  const RRF_K = 60;
  const RRF_UNIT = 0.5 / (RRF_K + 1);
  const FILE_DOC_RE = /\.(pdf|md|docx|hwp)$/i;
  // article_no는 종류별 등급이다(#90): 실DB에서 article_no 보유 18,349개 중 조문은 41%(7,587)뿐이고 별표 5,538·부칙 1,704·
  // 별지 1,421·붙임 1,191·서식 908이 동급이었다. 별표·붙임은 배제가 아니라 가점만 뗀다(#88과 같은 원칙).
  function articleBonus(art) {
    if (!art) return 0;                                 // 보도자료·회의록 — 가점 없음(감점도 없음)
    if (/^\d+조/.test(art)) return RRF_UNIT;            // 조문
    if (/^(별표|붙임)/.test(art)) return 0;              // 표·부속 — 중립
    if (/^(부칙|서식|별지)/.test(art)) return -RRF_UNIT; // 개정 이력·서식
    return 0;
  }
  function rankChunks(results, keywords, baseKeywords, query) {
    const kws = (keywords || []).slice(0, 10);
    const base = baseKeywords || [];
    const synNormSet = new Set(lawSynonymKeywords(query).map(function (s) { return s.toLowerCase(); }));
    results.forEach(function (r) {
      let score = 0;
      kws.forEach(function (kwRaw) {
        const kw = kwRaw.toLowerCase();
        const w = base.includes(kwRaw) ? 2 : 1;
        if ((r.content || '').toLowerCase().includes(kw)) score += w;
        if ((r.doc_name || '').toLowerCase().includes(kw)) score += w;
        // 조문 표제어 일치는 결정적 신호. 단 '절차' 같은 질문 상투어는 제외 — 「규제심사 절차」 같은 무관 조문이 올라온다(실측).
        // 표제어 대응표(LAW_SYNONYMS) 출신 행위어는 더 크게: 법령이 실제 쓰는 어휘로 번역된 말이라 원어 그대로의
        // 우연 일치('조난통신 종료')보다 신뢰도가 높다.
        if ((r.article_no || '').toLowerCase().includes(kw) && !isTitleStop(kwRaw, query)) {
          score += synNormSet.has(kw) ? 4 : w * 2;
        }
      });
      r._score = score;          // RRF 순위 산출용 (절대값은 융합에 안 쓴다)
      r._hybrid_score = 0;
    });
    const addRrf = function (list) {
      list.forEach(function (r, idx) { r._hybrid_score += 1 / (RRF_K + idx + 1); });
    };
    addRrf(results.filter(function (r) { return (r._score || 0) > 0; })
      .slice().sort(function (a, b) { return b._score - a._score; }));
    addRrf(results.filter(function (r) { return (r._trgm_score || 0) > 0; })
      .slice().sort(function (a, b) { return b._trgm_score - a._trgm_score; }));
    addRrf(results.filter(function (r) { return (r._semantic_score || 0) > 0; })
      .slice().sort(function (a, b) { return b._semantic_score - a._semantic_score; }));
    // 일반 가점·감점: 조문번호 있는 청크 = 법령·고시 원문 → 가점 / 파일 확장자 문서(.pdf/.md 등) → 감점
    // (doc_category '기타'에 고시와 박사논문이 섞여 카테고리로는 못 거른다). 크기 0.5/(K+1) = 목록 1개 1위 기여의 절반.
    // 파일 감점은 분류를 가리지 않는다 — 도입(08-02) 때 겨냥한 것은 '기타'의 논문·계획서류였지만 이슈사례·회의록·보도자료·
    // ITU-R·해외동향 .md/.pdf에도 걸린다. '기타'만으로 좁히는 안은 A/B로 기각(#244): 상위 15칸의 조문이 15~21% 줄고
    // 회의록·보도자료가 그 자리를 차지했다(나빠짐 5·좋아짐 0). 이슈사례만 빼는 안도 나빠짐 2. 감점을 받고도 이슈사례는 들어온다.
    results.forEach(function (r) {
      r._hybrid_score += articleBonus(r.article_no);
      if (FILE_DOC_RE.test(r.doc_name || '')) r._hybrid_score -= RRF_UNIT;
    });
    results.sort(function (a, b) { return b._hybrid_score - a._hybrid_score; });
    const perDocCount = {};
    const picked = [];
    for (let pi = 0; pi < results.length && picked.length < TOTAL_CHUNK_CUT; pi++) {
      const dn = results[pi].doc_name || '';
      const cap = PERDOC_LIMIT[results[pi].doc_category || ''] || PERDOC_LIMIT['default'];
      perDocCount[dn] = (perDocCount[dn] || 0) + 1;
      if (perDocCount[dn] <= cap) picked.push(results[pi]);
    }
    return picked;
  }

  // ── 조문 정밀검색의 순수 부분 ────────────────────────────────────────────
  // 점수는 '행위'와 '주제'를 분리해 매긴다(실측으로 도달한 구조). 행위 = 폐업·휴지 같은 조문 표제어 → 조문 제목에 걸리면
  // 결정적. 주제 = 기간통신사업·무선국 같은 대상 → 문서명·조문제목에 걸리면 가산. 둘을 합치지 않는 이유: 주제만 맞는
  // 문서(기간통신사업 양수·합병 고시)가 행위가 맞는 조문(전기통신사업법 19조 사업의 휴업·폐업)을 밀어내는 일이 있었다.
  // titleActWeights: 조회에 쓸 키워드(제외어 뺌)와 각 키워드의 행위 가중 — LAW_SYNONYMS 출신(정책어→법령표제어로 '번역'된
  // 말, 예: 종료→휴업·폐업)은 7, 그 외(질문 원어·LLM 확장)는 5. 원어가 조문 제목에 우연히 있는 경우('조난통신 종료 통보')는
  // 대개 다른 제도라 번역된 표제어보다 낮게 본다. (실측: 이 차등이 없으면 "3G 종료"에서 선박국 운용종료·조난통신 조문이
  // 전기통신사업법 19조·전파법 25조의2를 밀어낸다)
  function titleActWeights(keywords, query) {
    const synNorms = new Set(lawSynonymKeywords(query).map(function (s) { return s.replace(/\s+/g, '').toLowerCase(); }));
    const kwActive = [], actOf = [];
    (keywords || []).slice(0, 10).forEach(function (kw) {
      if (isTitleStop(kw, query)) return;   // 제외어(#173)는 제목·본문 조회 모두 생략 — 행위 가중 0이면 주제 점수만 남아 순위에 못 든다
      kwActive.push(kw);
      actOf.push(synNorms.has(kw.replace(/\s+/g, '').toLowerCase()) ? 7 : 5);
    });
    return { kwActive: kwActive, actOf: actOf };
  }
  // rankLawHits: 후보 조문(_act = 행위 가중, 호출측이 RPC 결과로 채움)에 주제 점수를 더해 정렬·대표 1건·상한.
  // 주제 일치는 부분문자열로 본다 — '기간통신사업'과 '전기통신사업법'은 앞글자가 달라 접두 비교로는 안 잡히고
  // '통신사업'이라는 공통 조각으로만 이어진다. 정렬: 점수 → 법령 위계 → 문서명·조문번호(결정적 순서).
  function rankLawHits(hits, query, limit) {
    const topics = (String(query || '').match(/[가-힣A-Za-z0-9]{2,}/g) || [])
      .filter(function (t) { return GENERIC_QUERY_WORDS.indexOf(t) === -1; });
    const arr = Array.from(hits);
    arr.forEach(function (h) {
      const hay = h.doc_name + ' ' + (h.article_no || '');
      let best = 0;
      topics.forEach(function (t) {
        if (t.length <= 3) { if (hay.indexOf(t) >= 0 && t.length > best) best = t.length; return; }
        for (let i = 0; i < t.length; i++) {
          for (let j = t.length; j - i >= 4; j--) {
            if (hay.indexOf(t.slice(i, j)) >= 0) { if (j - i > best) best = j - i; break; }
          }
        }
      });
      h._top = best;
      // 행위를 우선하되 주제로 갈래를 좁히고, 동점은 도메인(전파·통신 계열) 문서를 앞세운다
      h._hits = h._act * 2 + best + (DOMAIN_DOC_RE.test(h.doc_name) ? 1 : 0);
    });
    arr.sort(function (a, b) {
      if (b._hits !== a._hits) return b._hits - a._hits;
      const lr = lawRank(b.doc_name) - lawRank(a.doc_name);
      if (lr !== 0) return lr;
      if (a.doc_name !== b.doc_name) return a.doc_name < b.doc_name ? -1 : 1;
      return (a.article_no || '') < (b.article_no || '') ? -1 : 1;
    });
    // 같은 조문이 여러 청크로 쪼개져 있으면 대표 1건만 — 목록이 중복으로 채워지는 것 방지
    const byArticle = new Map();
    arr.forEach(function (h) {
      const key = h.doc_name + '|' + (h.article_no || '');
      if (!byArticle.has(key)) byArticle.set(key, h);
    });
    return Array.from(byArticle.values()).slice(0, limit || 5);
  }

  // ── 번호로 지목한 조문 직접 인출 (#245, 2026-09-27) ─────────────────────────
  // 「전파법 제16조」처럼 법령명과 조 번호를 적은 질문이 그 조문을 못 가져왔다(#244 곁가지 — 확장어 있음·없음 두 조건 모두).
  // DB 조문 제목은 '16조(재할당)'처럼 '제'가 없어(#92) 키워드 '제16조'가 목표 조문 제목에 걸리지 않고, 다른 법령 별표의
  // '별표 3 (제16조 관련)'에 걸려 정밀검색 5칸을 별표가 차지했다. 본문 검색에서는 「전파법」 제16조를 **인용하는** 다른 문서가
  // '전파법'·'제16조'를 둘 다 담아 이긴다 — 조문 자신은 본문에 제 법령 이름을 쓰지 않는다. 점수를 고쳐 이기게 하는 대신
  // 봇 /law 조문 즉답처럼 이름과 번호로 직접 가져온다. 법령명 읽기(lawNameBefore)·동법/시행령 이어받기·이름 맞추기(lawScope)는
  // 인용 검증기(cite_verify.js, #240)와 같은 함수를 쓴다 — 질문 속 인용과 답변 속 인용을 같은 규칙으로 읽는다.
  // 법령 이름이 앞에 전혀 없는 '제16조'는 고르지 않는다(현행 문서 130여 개에 16조가 있다).
  const NAMED_ARTICLE_MAX = 4;
  // '제'는 생략 가능('전기통신사업법 37조'). 금액('3조 원'·'2조5천억')은 뒤 낱말로 거른다 — 앞에 법령명이 없으면 어차피 버린다.
  // 금액 거르기는 '제'가 **없는** 번호에만 건다(#246-보론, 2026-09-27 사내 회신): 금액에는 '제'가 붙지 않는데, 종전에는 '제'가 있어도
  // 뒤의 '원'·'만'을 금액으로 봐서 「전파법 제16조 원문 보여줘」「제3조 원칙」「제50조 원인」「제16조만 보면」이 빈 배열이었다.
  // '제' 없는 번호도 원문·원칙·원인·원래·원본·원안은 금액이 아니다. '제' 없는 'N조만'은 금액('3조만 투자')과 못 가르므로 그대로 뺀다.
  const NAMED_ART_RE = /제\s?(\d+)\s?조(?:\s?의\s?(\d+))?|(\d+)\s?조(?:\s?의\s?(\d+))?(?!\s?(?:\d+\s?(?:천|백|억|만)|원(?![문칙인래본안])|억|천|만|달러))/g;
  // 질문에서 조 언급을 등장 순서대로 — {key:'16조'|'16조의2', info: 바로 앞 법령명(lawNameBefore), ctx: 앞서 이름이 나온 법령}.
  // 법령명도 앞선 법령도 없는 언급은 뺀다. CiteVerify가 없는 환경(사내 콘솔 등)에서는 빈 배열.
  function namedArticleRefs(query) {
    const CV = root.CiteVerify;
    if (!CV) return [];
    const s = String(query || '');
    const refs = [];
    let lastNamed = null, m;
    NAMED_ART_RE.lastIndex = 0;
    while ((m = NAMED_ART_RE.exec(s))) {
      const info = CV.lawNameBefore(s.slice(0, m.index));
      const no = m[1] || m[3], sub = m[2] || m[4];   // 앞 둘 = '제'가 붙은 꼴, 뒤 둘 = '제' 없는 꼴
      // '제' 없는 꼴은 법령명이 **바로 앞**에 있을 때만(「전기통신사업법 37조」) — 앞서 나온 법령을 이어받지 않는다(Fable 재검토 #246, 2026-09-27):
      // 「전파법 제11조 … 할당대가 3조 규모」「…제50조 위반 과징금 2조를 넘는다」의 금액이 뒤 낱말 거르기(원·억·천·만)에 안 걸려
      // 전파법 제3조·전기통신사업법 제2조(정의)를 끌어왔다. 「전파법 16조와 17조」의 17조는 잃지만 표준 표기 '제17조'는 그대로 된다.
      // 약한 이름(「…세부사항」·앞 낱말이 이름이 아닌 것 — cite_verify lawNameBefore weak)은 '제'가 붙은 번호에만 후보로 둔다.
      const strong = info && !info.weak;
      if (strong || (m[1] && (info || lastNamed))) refs.push({ key: no + '조' + (sub ? '의' + sub : ''), info: info, ctx: lastNamed });
      if (info && info.candidates && !info.weak) lastNamed = info;   // 약한 이름(「…세부사항」)은 이어받을 법령로 치지 않는다(cite_verify와 같음)
    }
    return refs;
  }
  // 언급마다 문서 하나를 고른다. rowsByKey = {key: [{doc_name, article_no}]} — 그 번호의 조문을 가진 현행 문서(호출측 조회).
  // 이름 맞추기 대상(문서군)은 '요청한 번호의 조문을 가진 문서'로 한정한다 — 조문이 없는 법령에 붙을 일이 없다.
  // '시행령 제18조'·'동법 제17조'는 앞서 이름이 나온 법령이 있을 때만(없으면 아무 시행령에나 붙는다).
  // extraFams(#311-보론, 선택) = 현행판 없는 시행 전 제정 법령의 문서군 — 그 번호의 조문이 없어도 이름 맞추기 대상에 넣고 맨 뒤에 둔다.
  // 넣지 않으면 「인공지능 데이터센터 특별법 제19조」의 끝 낱말 「특별법」이 현행 문서 중 제19조를 가진 유일한 …특별법(정보통신융합법)에
  // 붙었다(10-15 실측) — 넣으면 끝 일치가 둘이 되어 순서대로 든 낱말 규칙이 그 법령으로 맞추고, 그 번호가 없으면 아무것도 고르지 않는다.
  function pickNamedArticles(refs, rowsByKey, extraFams) {
    const CV = root.CiteVerify;
    if (!CV) return [];
    const famsOf = {}, docOf = {};
    let all = [];
    Object.keys(rowsByKey || {}).forEach(function (key) {
      const fams = famsOf[key] = [];
      (rowsByKey[key] || []).forEach(function (r) {
        if (!r || FILE_DOC_RE.test(r.doc_name || '') || CV.articleKey(r.article_no) !== key) return;
        const f = CV.docFamily(r.doc_name);
        if (!f) return;
        if (fams.indexOf(f) === -1) fams.push(f);
        if (all.indexOf(f) === -1) all.push(f);
        if (!docOf[f] || r.doc_name > docOf[f]) docOf[f] = r.doc_name;   // 같은 이름이 여럿이면 문서명 끝 시행일이 늦은 쪽
      });
    });
    if (extraFams && extraFams.length) all = all.filter(function (f) { return extraFams.indexOf(f) === -1; }).concat(extraFams);
    const out = [], seen = {};
    (refs || []).forEach(function (ref) {
      if (out.length >= NAMED_ARTICLE_MAX || !famsOf[ref.key] || !famsOf[ref.key].length) return;
      if (!ref.info && !ref.ctx) return;
      if (ref.info && (ref.info.subord || ref.info.inherit) && !(ref.ctx && ref.ctx.candidates)) return;
      const scope = CV.lawScope(ref.info, ref.ctx, all);
      if (!scope) return;   // null = 법령 미상(어느 문서든) — 번호만으로는 고르지 않는다
      const fam = scope.find(function (f) { return famsOf[ref.key].indexOf(f) !== -1; });
      if (!fam) return;
      const k = docOf[fam] + '|' + ref.key;
      if (seen[k]) return;
      seen[k] = 1;
      out.push({ doc_name: docOf[fam], key: ref.key });
    });
    return out;
  }
  // 조회까지 — fetchKeyRows(key) → [{doc_name, article_no}], fetchArticle(doc_name, key) → 그 조의 조각들(expandArticles와 같은 함수).
  // 반환: 고른 조문마다 **첫 조각 하나**(조문 머리 '제16조(재할당) ①…'), 질문의 언급 순. 나머지 조각은 호출측의 통째 보강
  // (CiteVerify.expandArticles)이 이 조각에 합친다 — 조각을 전부 넣으면 보강이 '이미 다 있다'며 건너뛰어 한 조문이 여러 칸으로
  // 갈라진다(첫 A/B 실측: [조문 1]·[조문 2]가 같은 제16조). 조회 실패는 빈 배열(검색은 그대로 진행).
  // pend(#311-보론, 2026-10-15, 선택) = 시행 전 제정 법령(현행판 없는 law_pending — fetchPendingNew와 같은 목록)도 이름 맞추기에 넣는다:
  //   { docs: () => [{doc_name, law_name, law_no, enf_date}], keyRows: (docNames) => [{doc_name, article_no}](그 문서들의 조 목록), today: 'YYYYMMDD' }.
  //   그 법령으로 맞춘 언급은 조문을 가져오지 않고 반환 배열의 pendingNamed([{doc_name, key}])로만 알린다 — 원문은 「시행 전 제정 법령」 구역
  //   (fetchPendingNew의 f.named)이 시행 예정 표시와 함께 싣는다(현행 조문 구역에 섞으면 시행 전 조문이 현행처럼 읽힌다).
  //   시행일이 지난 행(승격 대기)·현행 조문이 있는 문서군은 넣지 않는다(fetchPendingNew·시행예정 개정본 구역 몫). pend가 없거나 그런 법령이
  //   없으면 종전과 같다(pendingNamed는 빈 배열).
  async function fetchNamedArticles(query, fetchKeyRows, fetchArticle, pend) {
    const CV = root.CiteVerify;
    const refs = namedArticleRefs(query);
    if (!CV || !refs.length) return [];
    const keys = [];
    refs.forEach(function (r) { if (keys.indexOf(r.key) === -1 && keys.length < NAMED_ARTICLE_MAX) keys.push(r.key); });
    const soft = function (fn) { return Promise.resolve().then(fn).then(function (r) { return r || []; }, function () { return []; }); };
    const pendP = pend ? soft(function () {
      const td = Number(String(pend.today || '').replace(/\D/g, '')) || 0;
      return Promise.resolve(pend.docs()).then(function (ds) {
        const docs = (ds || []).filter(function (d) {
          return d && d.doc_name && !FILE_DOC_RE.test(d.doc_name) && !(td && Number(String(d.enf_date || '').replace(/\D/g, '')) <= td);
        });
        if (!docs.length) return [];
        return Promise.resolve(pend.keyRows(docs.map(function (d) { return d.doc_name; }))).then(function (rs) {
          return docs.map(function (d) { return { doc_name: d.doc_name, rows: (rs || []).filter(function (r) { return r && r.doc_name === d.doc_name; }) }; });
        });
      });
    }) : Promise.resolve([]);
    const rows = await Promise.all(keys.map(function (k) { return soft(function () { return fetchKeyRows(k); }); }));
    const rowsByKey = {};
    keys.forEach(function (k, i) { rowsByKey[k] = rows[i]; });
    const curFams = {};
    rows.forEach(function (rs) { rs.forEach(function (r) { if (r && r.doc_name) curFams[CV.docFamily(r.doc_name)] = 1; }); });
    const pdocs = (await pendP).filter(function (d) { return !curFams[CV.docFamily(d.doc_name)]; });
    const pFams = [], pDoc = {};
    pdocs.forEach(function (d) {
      const f = CV.docFamily(d.doc_name);
      if (f && pFams.indexOf(f) === -1) pFams.push(f);
      pDoc[d.doc_name] = 1;
      keys.forEach(function (k) { rowsByKey[k] = rowsByKey[k].concat(d.rows.filter(function (r) { return CV.articleKey(r.article_no) === k; })); });
    });
    const picks = pickNamedArticles(refs, rowsByKey, pFams.length ? pFams : undefined);
    const cur = picks.filter(function (p) { return !pDoc[p.doc_name]; });
    const got = await Promise.all(cur.map(function (p) { return soft(function () { return fetchArticle(p.doc_name, p.key); }); }));
    const out = [];
    cur.forEach(function (p, i) {
      const rows = got[i].filter(function (r) { return r && r.doc_name === p.doc_name && CV.articleKey(r.article_no) === p.key; })
        .sort(function (a, b) { return (a.chunk_index || 0) - (b.chunk_index || 0); });
      if (rows.length) out.push(Object.assign({}, rows[0], { _named: true }));
    });
    if (pend) out.pendingNamed = picks.filter(function (p) { return pDoc[p.doc_name]; });
    return out;
  }

  // ── 질문이 지목한 별표 (#335, 2026-11-02 — 사내판 선행 e17c1a62 이식, 규칙 같음) ──────────────
  // 「전기통신사업법 시행령 별표5 알려줘」(사내 11-02 동료 자문): 위 조문 지정은 「제N조」만 읽고, 낱말 검색은 「별표5」(한 낱말)·「5」(한 글자라
  // 버림)를 못 쓰며, 별표 동반(#90, 각 파일의 buildAnnexContext)은 근거 조문이 「별표 N」을 인용해야만 싣는다 → 제45조가 검색에 안 잡히면
  // 별표 5는 KB에 있어도 안 실려 모델이 「반입되어 있지 않다」고 답했다. 질문의 「법령명 별표 N」을 읽어 별표 동반 칸(ANNEX_MAX_UNITS) **첫 자리**에 싣는다.
  // 법령 이름 읽기·맞추기는 조문 지정과 같은 함수(CiteVerify.lawNameBefore·lawScope) — 이름이 앞에 없는 「별표 5」, 앞 법령 없는 「시행령 별표 5」,
  // 그 번호 별표가 없는 법령(「전기통신사업법 별표 5」 — 별표는 시행령에 있다)은 고르지 않는다. 별지는 대상이 아니다. 출처 문자열은 별표 동반과 같은
  // 「<법령> 별표 N」 꼴이라 인용 대조(checkCitation)는 그대로다. 별표를 적지 않은 질문은 빈 배열(DB 왕복 0) → 자문 입력이 바이트 같다.
  const NAMED_ANNEX_RE = /별표\s*제?\s*(\d+(?:\s*의\s*\d+)?)(?!\d)/g;
  // 질문의 별표 언급을 등장 순서대로 — {no:'5'|'5의2', info: 바로 앞 법령명(lawNameBefore), ctx: 앞서 이름이 나온 법령}.
  // 조 언급(「전기통신사업법 제52조와 같은 법 시행령 별표 5」의 제52조)도 이어받을 법령을 세운다(읽기만 — 조문은 fetchNamedArticles 몫).
  // 이름도 앞선 법령도 없는 언급은 뺀다. CiteVerify가 없는 환경에서는 빈 배열.
  function namedAnnexRefs(query) {
    const CV = root.CiteVerify;
    if (!CV) return [];
    const s = String(query || '');
    const ev = [];
    let m;
    const reA = new RegExp(NAMED_ART_RE.source, 'g'), reX = new RegExp(NAMED_ANNEX_RE.source, 'g');
    while ((m = reA.exec(s))) ev.push({ pos: m.index, no: null });
    while ((m = reX.exec(s))) ev.push({ pos: m.index, no: m[1].replace(/\s+/g, '') });
    ev.sort(function (a, b) { return a.pos - b.pos; });   // 같은 자리면 조 언급이 앞(안정 정렬)
    const refs = [];
    let lastNamed = null;
    ev.forEach(function (e) {
      const info = CV.lawNameBefore(s.slice(0, e.pos));
      const namedNow = info && info.candidates && !info.weak ? info : null;   // 약한 이름은 이어받을 법령로 치지 않는다(namedArticleRefs와 같음)
      if (e.no && (info || lastNamed)) refs.push({ no: e.no, info: info, ctx: lastNamed, pos: e.pos });   // pos = 글 속 자리(못 찾은 별표 채우기가 문장 안 언급만 고를 때 쓴다)
      if (namedNow) lastNamed = namedNow;
    });
    return refs;
  }
  // 언급마다 문서 하나를 고른다. rowsByNo = {no: [{doc_name, article_no}]} — 그 번호 별표(「별표 N(…)」 조각)를 가진 현행·공개 문서(호출측 조회).
  // 이름 맞추기 대상은 **그 번호 별표를 가진 문서군만**(번호마다 따로 — 별표가 없는 법령에 붙을 일이 없다). 같은 이름이 여럿이면 문서명 끝 시행일이 늦은 쪽.
  // '시행령 별표 5'·'같은 법 별표 5'는 앞서 이름이 나온 법령이 있을 때만(pickNamedArticles와 같음). 반환 [{doc_name, no}] 언급 순, 최대 ANNEX_MAX_UNITS.
  function pickNamedAnnexes(refs, rowsByNo) {
    const CV = root.CiteVerify;
    if (!CV) return [];
    const out = [], seen = {};
    (refs || []).forEach(function (ref) {
      if (out.length >= ANNEX_MAX_UNITS) return;
      if (ref.info && (ref.info.subord || ref.info.inherit) && !(ref.ctx && ref.ctx.candidates)) return;
      const fams = [], docOf = {}, prefix = '별표 ' + ref.no + '(';
      ((rowsByNo || {})[ref.no] || []).forEach(function (r) {
        if (!r || FILE_DOC_RE.test(r.doc_name || '') || String(r.article_no || '').indexOf(prefix) !== 0) return;
        const f = CV.docFamily(r.doc_name);
        if (!f) return;
        if (fams.indexOf(f) === -1) fams.push(f);
        if (!docOf[f] || r.doc_name > docOf[f]) docOf[f] = r.doc_name;
      });
      if (!fams.length) return;
      const scope = CV.lawScope(ref.info, ref.ctx, fams);   // null = 법령 미상 — 번호만으로는 고르지 않는다
      const fam = (scope || []).find(function (f) { return fams.indexOf(f) !== -1; });
      if (!fam) return;
      const k = docOf[fam] + '|' + ref.no;
      if (seen[k]) return;
      seen[k] = 1;
      out.push({ doc_name: docOf[fam], no: ref.no });
    });
    return out;
  }
  // 조회까지 — fetchAnnexNoRows(no) → [{doc_name, article_no}](그 번호 별표를 가진 현행·공개 문서의 조각 행). 별표 언급이 없으면 DB 왕복 0.
  // 번호는 언급 순 NAMED_ARTICLE_MAX개까지 조회한다. 조회 실패는 그 번호만 빈 목록(→ 고르지 않음).
  async function fetchNamedAnnexes(query, fetchAnnexNoRows) {
    const refs = namedAnnexRefs(query);
    if (!refs.length) return [];
    const nos = [];
    refs.forEach(function (r) { if (nos.indexOf(r.no) === -1 && nos.length < NAMED_ARTICLE_MAX) nos.push(r.no); });
    const rows = await Promise.all(nos.map(function (no) {
      return Promise.resolve().then(function () { return fetchAnnexNoRows(no); }).then(function (r) { return r || []; }, function () { return []; });
    }));
    const rowsByNo = {};
    nos.forEach(function (no, i) { rowsByNo[no] = rows[i]; });
    return pickNamedAnnexes(refs, rowsByNo);
  }

  // ── 자문 빠뜨림 1차: 덧붙이기 세 갈래 (#283, 2026-10-06 — 설계 local_docs/자문누락_설계_261005.md, Fable 재검토 대상) ──
  // 10-05 측정: 회귀 20문항의 필수 조문 68개 중 원문이 참조 자료에 든 것 34개(50%). 든 조문은 14%만 빠뜨리고 안 든 조문은 65%를
  // 빠뜨렸다 — 빠뜨림의 주원인은 검색이다. 빠진 조문의 꼴은 ① 위임 사슬 아래(시행령·고시)와 그 위 근거 ② 같은 고시의 이웃 조
  // ③ 문서당 3개 상한에 걸린 조(전파법 시행령 제96조는 키워드 후보 1위인데 같은 시행령 3칸이 차서 빠졌다).
  // 세 갈래 모두 **덧붙이기만** 한다 — 상위 15·조문 정밀검색·통째 보강·역참조·별표의 내용과 순서는 그대로다(15칸 안에서 자리를
  // 바꾸는 조정은 #244에서 나빠짐 5·좋아짐 0). 그래서 회귀 대조는 「기존 조각 id가 그대로인가 + 무엇이 더 붙었나」로 끝난다.
  // 조회가 실패하거나 비면 지금과 똑같이 답한다(사내판에 위임 표가 없어도 같은 코드가 돈다).
  // L7 위임 따라가기: 근거 조문 하나당 방향별 perBase개, 아래(위임한 하위 조) down개·위(위임 근거 상위 조) up개, 조마다 앞 조각
  // chunksPerArticle개, L7 전체 maxChars자. spare = 조회 실패·현행 문서에 없음에 대비해 더 조회해 두는 후보 수.
  // 값은 회귀 20문항 무료 측정(10-06)으로 골랐다 — perBase 2→1이 핵심 정답 40→41(q11 시행령 제24조)·항목 241→231로 둘 다 낫고,
  // up 4→2는 41→37(위 근거 조문이 정답 6개를 데려온다), down·up 5·5(+perBase 3)는 재현율이 같고 최대 참조 자료가 48K 토큰을 넘었다.
  // 같은 근거의 형제 순서(2차 후보 — 융합 전체 후보에 든 조 먼저)는 무료 측정에서 개발 합의 필수 +0(켜든 끄든 같은 결과)이라 미리 정한
  // 채택 조건(+1 이상)을 못 채워 버렸다(10-06). q12 전파법 시행령 제45조는 융합 후보에도 없어 순서로는 닿지 않는다.
  // charsPerArticle(#338) — 아래 ARTICLE_CHARS_CANDIDATE 설명. 0 = 끔(조당 앞 chunksPerArticle조각, 종전과 바이트 같음). 공통 인용·준용·집행 칸도 같다.
  const DELEG_OPTS = { perBase: 1, down: 4, up: 4, chunksPerArticle: 2, charsPerArticle: 0, maxChars: 9000, spare: 2 };
  // L4 같은 고시 이웃 조: 남은 조문 합이 wholeChars자 이하면 전부, 넘으면 이미 든 조의 앞뒤 조와 준용 조만 max개
  // (같은 측정: 4,000이면 정답 1개를 잃고 8,000은 얻는 것 없이 글만 는다)
  const NEIGHBOR_OPTS = { wholeChars: 6000, max: 4 };
  // L3′ 공통 인용(2차, 10-06 — Fable 재검토 §4①): 본래 근거 조문(정밀검색·상한 구제·RAG) 가운데 서로 다른 minBases곳 이상이 번호로
  // 가리킨 같은 법령의 조. 질문당 max개(+spare 예비 조회), 조마다 앞 chunksPerArticle조각.
  const XREF_OPTS = { max: 3, minBases: 2, chunksPerArticle: 2, charsPerArticle: 0, spare: 2 };
  // spillMax = L1′ 상한 구제 칸, budgetChars = 상한 구제분을 먼저 세고 fillOrder 순(down = L7 아래, up = L7 위, xref = L3′, neighbor = L4,
  // annex = 덧붙인 조문이 가리킨 별표 따로 1칸)으로 채워 이 글자 수에서 끊는다(≈ +11K 토큰), maxTotalChars = 참조 자료 전체 상한(설계 §6
  // 「최대 48K 토큰」 × 실측 1.094자/토큰 ≈ 52,500자, 12-11 운영자 결정으로 70,000자 — 아래) — 넘으면 trimAddOns가 덧붙인 것만 덜어 낸다. annex = 별표 칸을 쓰나(2차 — 1차는
  // 종전 별표 2칸의 빈자리에 예산 밖으로 붙어 문항별 최대 +9.8K자였다).
  // fillOrder는 개발 20문항 무료 측정(10-06)으로 골랐다 — 별표를 위임 바로 뒤에 둬야 q03 시행령 별표 4(5,083자)·q08 시행령 별표 13(4,287자)이
  // 예산에 들어온다(맨 뒤면 같은 고시·공통 인용이 예산을 먼저 써 37/51, 이 순서 39/51). 대가로 참조 자료 평균이 1차보다 +1.8K자(재검토 한도
  // +1.1K자 초과 — 운영자 채택 10-06, 희석은 유료 재측정으로 확인). 예산 11,000·10,000자는 q01 고시 제17조를 잃었다.
  // dashboardExtraChars = 대시보드(app.js)만 전체 상한에 더하는 몫(운영자 결정 10-06) — 대시보드에는 봇에 없는 세 구역(시행예정 개정본·
  // 팀 추가 지식·최근 법령 개정 동향, 개발 20문항 중앙 7,855자·최대 12,826자)이 더 들어가 52,500자에 먼저 닿아 20문항 중 11개에서
  // 덧붙인 것이 덜렸다(합의 핵심 봇 39 → 대시보드 37). 그 중앙값만큼 올린다.
  // apply = L9 준용(#300, 2026-10-13 — 아래 APPLY_* 설명): 측정된 아래·위·별표 순서 뒤. **공통 인용 뒤**(#300-보론3, 운영자 결정 10-13 — 처음엔
  // 「근거 1곳의 유형 지정 참조 > 근거 2곳의 무지정 언급」으로 공통 인용 앞에 뒀으나, 사내 회귀 164문항에서 검색이 표류한 근거의 준용이 예산을 먼저 써
  // 근거 2곳·5곳이 가리킨 공통 인용 정답(위치정보법 21조·전파법 10조)을 밀어냈다 — 여러 근거의 합의가 근거 하나의 준용보다 믿을 만하다).
  // 같은 고시(neighbor)는 준용으로 고른 조를 남은 조에서 빼고 받으므로 기본 순서에서 apply 뒤에 있어야 한다(앞에 두면 공유가 안 돈다 — 설계 D6).
  // enforce = 집행 조문(#337, 아래 ENFORCE_* 설명): 따로 몫이라 맨 뒤 — 앞 칸들의 바이트가 그대로다.
  // maxTotalChars 52,500 → 70,000(#343-보론, 2026-12-11 운영자 결정 — 사내판과 같은 값): 별표 통째(ANNEX_OPTS.whole)는 전체 상한에서 덜리지 않아
  // 52,500자에서는 그 글만큼 덧붙인 조문이 밀려났다(12세트 334회·AI 0 — 정답 149 → 148, 밀려난 덧붙이기 52). 상한별 같은 시각 끔/켬 쌍: 60,000 = 정답 잃음 0·
  // 밀려남 5, 65,000·70,000 = 둘 다 0(정답 잃음이 0이 되는 가장 낮은 값 54,500). 상한만 올려도 덜리던 덧붙이기 34개가 돌아오고 대시보드 조건(+8,000) 정답
  // 36 → 39/51. 실제 질문 110개 평균 +339자(상한만)·+1,037자(통째까지), 최대 64,570 → 70,462자. 답 품질 희석은 재지 않았다(유료) — 되돌리기 =
  // maxTotalChars 52500 + ANNEX_OPTS.whole false(둘을 함께 — 통째만 남기면 위 밀려남이 돌아온다). 기록 local_docs/별표싣기_결함_261208/상한재측정_결과_261211.md
  const ADDON_OPTS = { spillMax: 2, budgetChars: 12000, maxTotalChars: 70000, dashboardExtraChars: 8000, annex: true,
    fillOrder: ['down', 'up', 'annex', 'xref', 'apply', 'neighbor', 'enforce'] };
  // 조 통째(#338, 2026-11-08 — 사내 설계 발췌 1-ⓒ, 꺼 둠): 덧붙이기 칸 넷(위임·공통 인용·준용·집행)과 통째 보강(EXPAND_OPTS)을 「조당 앞 2조각(통째 보강 4조각)」에서
  // 「조당 3,500자」로 바꾸고, 늘어난 글만큼 칸별 상한 1.5배·덧붙이기 예산 20,000·전체 상한 70,000(대시보드 +8,000 그대로)으로 올리는 후보 조합(전체 상한 70,000만은 #343-보론으로 기본값이 됐다 — 12-11 운영자 결정). wholeChars 6,000은 그대로.
  // 켜는 법 = 아래 값을 각 상수에 옮겨 적고(사내판과 같은 값) **verify-citations/index.ts의 EXPAND_OPTS 사본에도 charsPerArticle을 같은 값으로**(대시보드 판정기가
  // 통째 보강을 다시 한다 — 빠뜨리면 판정 원문이 모델이 본 것보다 짧아진다) + index.html 버스터 + telegram-webhook·verify-citations 재배포. 하네스로는 --core-opts에 이 JSON을 그대로 준다.
  // 켤지는 외부 dev 눈가림 A/B(사내 설계 3절 기준)로 운영자가 정한다 — 그 전에는 0(끔)이라 종전과 바이트 같다.
  const ARTICLE_CHARS_CANDIDATE = {
    EXPAND_OPTS: { charsPerArticle: 3500 },
    DELEG_OPTS: { charsPerArticle: 3500, maxChars: 13500 },
    XREF_OPTS: { charsPerArticle: 3500 },
    APPLY_OPTS: { charsPerArticle: 3500, maxChars: 9000 },
    ENFORCE_OPTS: { charsPerArticle: 3500, maxChars: 7500 },
    ADDON_OPTS: { budgetChars: 20000, maxTotalChars: 70000 },
  };
  // 덧붙이기 칸 한 조의 조각 고르기 — o = 칸 상수(chunksPerArticle·charsPerArticle). 글자 상한이 켜져 있으면 CiteVerify.charPrefix(조각 경계에서 끊음),
  // 아니면 종전 앞 chunksPerArticle조각. clipArticle: 첫 조각 하나로도 글자 상한을 넘으면 글을 상한에서 자른다(드묾 — 조각은 800자).
  function addonUse(mine, o) {
    const CV = root.CiteVerify;
    if (o && o.charsPerArticle > 0 && CV && CV.charPrefix) return CV.charPrefix(mine, o.charsPerArticle);
    return mine.slice(0, o.chunksPerArticle);
  }
  function clipArticle(content, o) {
    return o && o.charsPerArticle > 0 && content.length > o.charsPerArticle ? content.slice(0, o.charsPerArticle) : content;
  }
  // L8 경과조치 따라가기(#290, 2026-10-07 — Fable 판정 local_docs/자문세문제_판정_261007.md §13-2, Fable 재검토 대상): 부칙은 검색으로 열지 않고
  // (상위 15·정밀검색·감점·문턱은 그대로) 덧붙이기 한 칸으로만 연다. 발동 = A ∧ B.
  //  A(조회 전에 본다 — 안 걸리면 DB 왕복 0): 질문에 시점·전환 낱말. 「시행령·시행규칙·변경신고·변경허가·기한」은 뺐고(실제 기록에서 경과와 무관한 적중),
  //    「신설」은 「통신설비」의 앞뒤 글자(통·신설·비)에 걸려 「신설비」를 뺀다(V2 n17 「전기통신설비는 …」). 「폐지하·변경하」(「변경하려면·폐지하려는」 —
  //    하려는 행위를 묻는 말투, 사내 154문항의 무관 부착 3건이 전부 이 꼴)도 뺀다 — 「변경된·폐지된·변경 전」은 그대로(#290-보론 D3).
  //    실제 자문 기록 108문항 중 10개(9c07d80f 전송자격인증 포함)·개발 20 중 0·V2 20 중 5(n02·n06·n08·n11·n14)·사내 33 중 1 — 판정 목표 「≤12/108·9c07d80f 포함」.
  //  B: 본래 근거 조문(정밀검색·상한 구제·RAG — 위임 근거와 같은 목록, 덧붙인 조문은 아니다, 정의·목적 조문 제외)을 같은 문서 현행 부칙의
  //    경과조치·적용례·특례 조가 「…의 개정규정」·「…까지의 규정」 앞에서 번호로 가리킬 때(「제N조부터 제M조까지」는 범위, 항까지 적은 것은 조로 —
  //    「까지의 규정」 닻은 #290-보론 D5: 「제8조부터 제10조까지의 규정을 … 이행」 같은 유예 경과조치). 타법개정 부칙 단위(「부칙(○○ 일부개정에 관한
  //    대통령령)」 — 개정하는 법령 자신의 조 번호를 적는다, D2)는 빼고, 그 부칙 조 본문(머리 「제N조(…)」 뺌)에 질문 키워드가 하나는 들어야 한다
  //    (ADDENDUM_GENERIC_RE 설명 — 근거 조문이 질문과 무관하면 그 부칙도 무관하다, D4).
  //  부칙 조 단위로 최대 max개·budgetChars자(#283 예산 12,000자 밖의 따로 몫, trimAddOns가 가장 먼저 덜어 냄), 공포일 최근순(날짜 없는 부칙은 맨 뒤).
  //  끄는 법(10-21 집계 뒤 판단): ADDENDUM_OPTS.on = false — 상수 하나, 재배포. (ADDENDUM_TRIGGER_RE를 null로 하면 addendumWanted가 예외를 던져
  //    덧붙이기 전체(위임·별표·공통 인용·같은 고시)가 빠진다 — Fable 재검토 F2, D6)
  const ADDENDUM_TRIGGER_RE = /도입|바뀌|바뀐|생겼|신설(?!비)|개정|폐지(?!하)|전환|소급|시행\s?당시|유예|경과|종전|기존|아직|이미\s?(?:등록|허가|인증|신고)|언제|이력|연혁|구법|새로|시행(?!령|규칙)|변경(?!신고|허가|하)/;
  const ADDENDUM_OPTS = { on: true, max: 3, budgetChars: 1500 };
  const ADDENDUM_TITLE_RE = /경과\s?조치|적용례|특례/;
  // B 관련성 문턱(#290-보론 D4): 질문 키워드(extractKeywords — 상한 5)에서 발동 낱말(ADDENDUM_TRIGGER_RE에 걸리는 것 — 부칙 본문엔 거의 늘 「개정」·「시행」이
  //   든다)·제목 불용어(isTitleStop)·이 낱말들을 뺀 것이 부칙 조 본문에 하나라도 부분 문자열로 들어야 한다. 뺀 뒤 남는 키워드가 없으면 문턱 없음(fail-open).
  //   외부 9항목(V2 n02·n08·n14, 실제 15c71cd7·9c07d80f): 관련 4/4 유지·무관 5/5 제거. 전파 영역의 흔한 명사(「무선국」) 하나로도 통과한다 — 10-21에 다시 본다.
  const ADDENDUM_GENERIC_RE = /^(?:규정|조항|조문|법령|법률|시행령|고시)$/;
  // 고시·훈령·예규·공고 문서 — 문서명의 종류 괄호로 판별(「…세부사항(과학기술정보통신부고시)(제2026-23호)(20260416)」)
  const NOTICE_DOC_RE = /^[^(]+\([^()]*(?:고시|훈령|예규|공고)\)/;
  // 위임 표의 조 제목(괄호 없음, 예: '정의')이 정의·목적이면 따라가지 않는다 — 거의 모든 조가 정의 조와 이어져 칸만 먹는다(#230과 같은 이유)
  const DELEG_SKIP_TITLE_RE = /^\s*(?:정의|목적|용어의\s*정의|용어정의|용어의\s*뜻)\s*$/;
  const ANNEX_IN_TEXT_RE = /(「[^」]{2,40}」[^\n]{0,20}?)?별표\s*제?\s*(\d+(?:의\d+)?)/g;   // 별표 동반(#90)과 같은 인용 꼴
  // 가져온 조문의 article_no 제목이 정의·목적이면 버린다(위임 표에 제목이 비어 있는 행 — cite_verify.js CITING_SKIP_TITLE_RE와 같은 꼴)
  const ADDON_SKIP_ARTNO_RE = /\((?:정의|목적|용어의\s*정의|용어정의|용어의\s*뜻)\)/;

  // 단위 열쇠 — 조('16조'·'16조의2') 또는 별표('별표13'). 그 밖(부칙·서식·별지·보도자료)은 null.
  function unitKey(articleNo) {
    const a = String(articleNo || '');
    let m = a.match(/^(\d+조(?:의\d+)?)/);
    if (m) return m[1];
    m = a.match(/^별표\s*(\d+(?:의\d+)?)/);
    return m ? '별표' + m[1] : null;
  }
  // 장·절 제목 조각 건너뛰기(#338, 사내 설계 발췌 1-ⓑ)는 cite_verify.js `isHeadingChunk`·`dropHeadingChunks` — 조 조회를 하는 세 곳(rag.ts·app.js·verify-citations)이
  // 모두 읽는 파일이라 그쪽에 둔다.
  function famOf(docName) { return String(docName || '').split('(')[0].trim(); }   // CiteVerify.docFamily와 같은 규칙
  function artNum(key) {
    const m = String(key || '').match(/^(\d+)조(?:의(\d+))?/);
    return m ? [Number(m[1]), Number(m[2] || 0)] : [1e9, 0];
  }
  function cmpArt(a, b) { const x = artNum(a), y = artNum(b); return x[0] - y[0] || x[1] - y[1]; }
  // 문서명 끝 시행일(8자리) — 같은 법령군 현행본이 둘이면 시행일이 늦은 쪽. 문자열 비교는 공포 번호 자릿수가 다르면(제9999호 대
  // 제10000호) 옛 판을 고른다(Fable 재검토 §3⑤). 날짜가 같으면 문자열이 뒤인 쪽.
  function docDate(name) {
    const all = String(name || '').match(/\((\d{8})\)/g);
    return all ? Number(all[all.length - 1].slice(1, 9)) : 0;
  }
  function laterDoc(a, b) { const x = docDate(a), y = docDate(b); return (y > x || (y === x && b > a)) ? b : a; }

  // L1′ 상한 구제 후보 — rankChunks와 같은 순서로 훑으며, 15칸이 아직 안 찼는데 **문서당 상한 때문에만** 건너뛴 조각을 순위순으로.
  // 파일 문서는 빼고 조문·별표만. rankChunks의 계약(사내 사본·테스트)은 건드리지 않는다 — 같은 정렬을 다시 해 본다.
  // 입력은 rankChunks에 넘긴 results(_hybrid_score가 채워진 뒤). 고르기(이미 든 조 빼고 ADDON_OPTS.spillMax개)는 pickSpill.
  function capSpill(results) {
    const sorted = (results || []).slice().sort(function (a, b) { return (b._hybrid_score || 0) - (a._hybrid_score || 0); });
    const perDoc = {}, out = [];
    let picked = 0;
    for (let i = 0; i < sorted.length && picked < TOTAL_CHUNK_CUT; i++) {
      const r = sorted[i];
      const dn = r.doc_name || '';
      const cap = PERDOC_LIMIT[r.doc_category || ''] || PERDOC_LIMIT['default'];
      perDoc[dn] = (perDoc[dn] || 0) + 1;
      if (perDoc[dn] <= cap) { picked++; continue; }
      if (FILE_DOC_RE.test(dn) || !/^(\d+조|별표)/.test(r.article_no || '')) continue;
      out.push(r);
    }
    return out;
  }
  // 이미 참조 자료에 있는 조각·같은 단위(문서+조/별표)는 빼고, 자기끼리도 한 단위 한 번, max개.
  function pickSpill(cands, present, max) {
    const ids = new Set(), units = new Set(), out = [];
    (present || []).forEach(function (c) {
      if (!c) return;
      ids.add(c.id);
      const u = unitKey(c.article_no);
      if (u) units.add(c.doc_name + '|' + u);
    });
    for (const c of cands || []) {
      if (out.length >= (max != null ? max : ADDON_OPTS.spillMax)) break;
      const u = unitKey(c.article_no);
      if (!u || ids.has(c.id) || units.has(c.doc_name + '|' + u)) continue;
      units.add(c.doc_name + '|' + u);
      out.push(c);
    }
    return out;
  }

  // 근거 조문 — 넘겨준 목록 순(정밀검색분 → 상한 구제분 → RAG), 파일 문서 제외, 조만. (법령군, 조) 첫 자리만.
  function delegationBases(lists) {
    const out = [], seen = {};
    (lists || []).forEach(function (list) {
      (list || []).forEach(function (c) {
        if (!c || FILE_DOC_RE.test(c.doc_name || '')) return;
        const m = String(c.article_no || '').match(/^(\d+조(?:의\d+)?)/);
        const fam = famOf(c.doc_name);
        if (!m || !fam) return;
        const k = fam + '|' + m[1];
        if (seen[k]) return;
        seen[k] = 1;
        out.push({ fam: fam, key: m[1], doc_name: c.doc_name, notice: NOTICE_DOC_RE.test(c.doc_name || '') });
      });
    });
    return out;
  }
  // 위임 표 행(law_delegations: parent_law·parent_article → child_law·child_article, 자식이 고시면 child_article '전체')에서
  // 근거 조문마다 아래·위 후보를 고른다. present = 이미 참조 자료에 있는 '법령군|조' 집합.
  //  아래 = 이 조가 위임한 하위 조(자식 「전체」 = 고시 통째 지목은 L4 몫이라 버린다)
  //  위   = 이 조에 위임한 상위 조. 근거가 고시·훈령의 조면 그 고시 「전체」 행의 부모도 위로 본다(재난문자 기준 → 재난법 제38조의2).
  // 근거 순서대로 방향별 perBase개, 방향 전체 limit개(+spare). 같은 근거 안에서는 시행령 → 시행규칙 → 그 밖, 조 번호 순(위는 법률부터).
  function pickDelegations(bases, rows, present, opts) {
    opts = Object.assign({}, DELEG_OPTS, opts || {});
    const pres = present || new Set();
    const kindRank = function (k) { return k === '시행령' ? 0 : k === '시행규칙' ? 1 : 2; };
    const lawTier = function (fam) { return /시행규칙$/.test(fam) ? 2 : /시행령$/.test(fam) ? 1 : 0; };
    const down = [], up = [], taken = {};
    const lim = function (n) { return n + (opts.spare || 0); };
    (bases || []).forEach(function (b) {
      if (down.length < lim(opts.down)) {
        const kids = (rows || []).filter(function (r) {
          return r.parent_law === b.fam && r.parent_article === b.key && r.child_article !== '전체';
        }).sort(function (x, y) { return kindRank(x.child_kind) - kindRank(y.child_kind) || cmpArt(x.child_article, y.child_article) || (x.child_law < y.child_law ? -1 : x.child_law > y.child_law ? 1 : 0); });
        let n = 0;
        for (const r of kids) {
          if (n >= opts.perBase || down.length >= lim(opts.down)) break;
          const k = r.child_law + '|' + r.child_article;
          if (pres.has(k) || taken[k] || DELEG_SKIP_TITLE_RE.test(r.child_title || '')) continue;
          taken[k] = 1; n++;
          down.push({ dir: 'down', fam: r.child_law, key: r.child_article, title: r.child_title || '', base: b });
        }
      }
      if (up.length < lim(opts.up)) {
        const pars = (rows || []).filter(function (r) {
          return r.child_law === b.fam && (r.child_article === b.key || (b.notice && r.child_article === '전체'));
        }).sort(function (x, y) { return lawTier(x.parent_law) - lawTier(y.parent_law) || (x.parent_law < y.parent_law ? -1 : x.parent_law > y.parent_law ? 1 : 0) || cmpArt(x.parent_article, y.parent_article); });
        let n = 0;
        for (const r of pars) {
          if (n >= opts.perBase || up.length >= lim(opts.up)) break;
          const k = r.parent_law + '|' + r.parent_article;
          if (pres.has(k) || taken[k] || DELEG_SKIP_TITLE_RE.test(r.parent_title || '')) continue;
          taken[k] = 1; n++;
          up.push({ dir: 'up', fam: r.parent_law, key: r.parent_article, title: r.parent_title || '', base: b, whole: r.child_article === '전체' });
        }
      }
    });
    return { down: down, up: up };
  }
  // L4 대상 — 고시·훈령·예규·공고 문서 중 서로 다른 조가 2개 이상 든 것 하나(조가 많은 것, 동수면 먼저 나온 것).
  function neighborTarget(lists) {
    const per = {}, order = [];
    (lists || []).forEach(function (list) {
      (list || []).forEach(function (c) {
        if (!c || !NOTICE_DOC_RE.test(c.doc_name || '') || FILE_DOC_RE.test(c.doc_name || '')) return;
        const m = String(c.article_no || '').match(/^(\d+조(?:의\d+)?)/);
        if (!m) return;
        if (!per[c.doc_name]) { per[c.doc_name] = []; order.push(c.doc_name); }
        if (per[c.doc_name].indexOf(m[1]) === -1) per[c.doc_name].push(m[1]);
      });
    });
    let best = null;
    order.forEach(function (d) { if (per[d].length >= 2 && (!best || per[d].length > per[best].length)) best = d; });
    return best ? { doc_name: best, keys: per[best] } : null;
  }
  // 그 문서의 조문 조각(docRows)에서 이미 든 조(keys)를 빼고 조 단위로 묶어 고른다(별표·서식·부칙은 조 열쇠가 없어 자연히 빠진다).
  // 남은 합이 wholeChars 이하면 전부, 넘으면 문서 안 순서로 이미 든 조 바로 앞·뒤 조와 제목에 「준용」이 든 조만 max개. 조 번호 순.
  // opts.exclude = 남은 조·남은 합에서 빼되 앞뒤 조의 씨앗은 아닌 조(L9 준용 채택분, #300).
  function neighborRest(docRows, keys, exclude) {
    const CV = root.CiteVerify;
    const merge = CV ? CV.mergeChunkTexts : function (p) { return p.join('\n'); };
    const groups = {}, order = [];
    (docRows || []).slice().sort(function (a, b) { return (a.chunk_index || 0) - (b.chunk_index || 0); }).forEach(function (r) {
      const m = String(r.article_no || '').match(/^(\d+조(?:의\d+)?)/);
      if (!m) return;
      if (!groups[m[1]]) { groups[m[1]] = { key: m[1], doc_name: r.doc_name, article_no: r.article_no, rows: [] }; order.push(m[1]); }
      groups[m[1]].rows.push(r);
    });
    const all = order.slice().sort(cmpArt);
    const have = new Set(keys || []);
    const skip = new Set((keys || []).concat(exclude || []));
    const rest = all.filter(function (k) { return !skip.has(k); }).map(function (k) {
      const g = groups[k];
      return { key: k, doc_name: g.doc_name, article_no: g.article_no, ids: g.rows.map(function (r) { return r.id; }),
        content: merge(g.rows.map(function (r) { return r.content || ''; })) };
    });
    return { all: all, have: have, rest: rest, total: rest.reduce(function (a, x) { return a + x.content.length; }, 0) };
  }
  // 「전부」 모드인가 — 남은 조문 합이 wholeChars 이하. L9 준용(#300, 설계 D6-b)이 같은 문서의 대상을 건너뛸지 정할 때 근거만으로 미리 본다.
  function neighborWhole(docRows, keys, opts) {
    opts = Object.assign({}, NEIGHBOR_OPTS, opts || {});
    return neighborRest(docRows, keys).total <= opts.wholeChars;
  }
  function pickNeighbors(docRows, keys, opts) {
    opts = Object.assign({}, NEIGHBOR_OPTS, opts || {});
    const g = neighborRest(docRows, keys, opts.exclude);
    const all = g.all, have = g.have, rest = g.rest;
    // 정의·목적 조(ADDON_SKIP_ARTNO_RE)는 **맨 뒤에** 채운다 — 남은 합·전부 모드 판정은 그대로(#300-보론6, Fable 재검토 권고·운영자 결정 10-14: 합계에서
    // 빼면 사내 사례(남은 합 6,167)가 6,000 아래로 내려가 D6-b 경로로 바뀌어 준용 구역이 사라진다). 사내 콘솔 실물 확인에서 예산이 883자 남았을 때
    // 조 번호 순 1조(목적)·2조(정의)가 먼저 들어가 16조(재할당 선정 60/70점)가 약 80자 차로 밀렸다 — 뒤로 보내면 예산이 넉넉할 때만 든다.
    const defLast = function (list) {
      const main = list.filter(function (x) { return !ADDON_SKIP_ARTNO_RE.test(x.article_no || ''); });
      return main.concat(list.filter(function (x) { return main.indexOf(x) === -1; }));
    };
    if (g.total <= opts.wholeChars) return defLast(rest);
    const near = new Set();
    all.forEach(function (k, i) {
      if (!have.has(k)) return;
      if (i > 0) near.add(all[i - 1]);
      if (i < all.length - 1) near.add(all[i + 1]);
    });
    return defLast(rest.filter(function (x) { return near.has(x.key) || /준용/.test(x.article_no || ''); })).slice(0, opts.max);
  }

  // ── L3′ 공통 인용(2차, 10-06 — Fable 재검토 §4①) ──
  // 근거 조문 본문의 「제N조」를 같은 법령의 조로 읽는다. 다른 법령 인용 거르기는 cite_verify.js isOtherLawRef 그대로(#230 — 「…」 제N조·
  // 같은 법·낫표 없는 법령명). 시행령·시행규칙 안의 「법 제N조」(시행규칙의 「영 제N조」)는 isOtherLawRef가 '다른 법령'으로 보는 꼴인데
  // 여기서는 모법(시행령)으로 옮긴다. 판별 규칙을 새로 만들지 않으려고, 홀로 쓴 '법'('영')을 「이 법」(「이 영」)으로 바꿔 isOtherLawRef가
  // 자기 법령으로 뒤집히는지로 가린다(「같은 법」·「동법」·「전파법」은 바꾸지 않으므로 안 뒤집힌다).
  const XREF_RE = /제\s?(\d+)\s?조(?:\s?의\s?(\d+))?/g;
  function bareWordRef(before, word) {
    const CV = root.CiteVerify;
    const re = new RegExp('(^|[^가-힣])' + word + '(?![가-힣])', 'g');
    const swapped = before.replace(re, function (m0, p1, off) {
      return /같은\s*$/.test(before.slice(0, off + p1.length)) ? m0 : p1 + '이 ' + word;
    });
    return swapped !== before && !CV.isOtherLawRef(swapped);
  }
  // 조각 하나가 가리키는 (법령군, 조) 목록 — fam = 그 조각의 법령군
  function xrefTargets(c, fam) {
    const CV = root.CiteVerify;
    if (!CV || !CV.isOtherLawRef) return [];
    const s = String(c.content || ''), out = [];
    const re = new RegExp(XREF_RE.source, 'g');
    let m;
    while ((m = re.exec(s))) {
      const key = m[1] + '조' + (m[2] ? '의' + m[2] : '');
      const tf = refLawOf(s.slice(Math.max(0, m.index - 80), m.index), fam);   // L9(#300)와 같은 규칙 한 곳
      if (tf) out.push({ fam: tf, key: key });
    }
    return out;
  }
  // 근거(lists = [정밀검색, 상한 구제, RAG] — 덧붙인 조문은 근거로 세지 않는다: 세면 후보 74개·쓸모 14%로 떨어지고 얻는 것은 1개, 사슬이
  // 한 걸음 더 불어나는 꼴 H5)마다 가리킨 조를 모아, 서로 다른 근거 minBases곳 이상이 가리킨 것만 가리킨 곳 수 ↓ → 가장 앞선 근거 순으로
  // max(+spare)개. 이미 든 조(present)·위임으로 고른 조(taken)·근거 자신은 뺀다. 정의·목적 조에서 나가는 인용은 세지 않는다.
  function pickXrefs(lists, present, taken, opts) {
    opts = Object.assign({}, XREF_OPTS, opts || {});
    const pres = present || new Set(), tk = taken || {};
    const by = {}, order = [], rankOf = {};
    let rank = 0;
    (lists || []).forEach(function (list) {
      (list || []).forEach(function (c) {
        if (!c || FILE_DOC_RE.test(c.doc_name || '')) return;
        const mk = String(c.article_no || '').match(/^(\d+조(?:의\d+)?)/);
        const fam = famOf(c.doc_name);
        if (!mk || !fam) return;
        const bk = fam + '|' + mk[1];
        if (rankOf[bk] === undefined) rankOf[bk] = rank++;
        if (ADDON_SKIP_ARTNO_RE.test(c.article_no || '')) return;
        xrefTargets(c, fam).forEach(function (t) {
          const k = t.fam + '|' + t.key;
          if (k === bk || pres.has(k) || tk[k]) return;
          let e = by[k];
          if (!e) { e = by[k] = { fam: t.fam, key: t.key, bases: [], first: rankOf[bk], doc: null }; order.push(k); }
          if (e.bases.indexOf(bk) === -1) e.bases.push(bk);
          if (rankOf[bk] < e.first) e.first = rankOf[bk];
          if (!e.doc && t.fam === fam) e.doc = c.doc_name;   // 같은 법령 안 인용이면 근거 문서가 곧 대상 문서
        });
      });
    });
    return order.map(function (k) { return by[k]; }).filter(function (e) { return e.bases.length >= opts.minBases; })
      .sort(function (a, b) { return b.bases.length - a.bases.length || a.first - b.first; })
      .slice(0, opts.max + (opts.spare || 0));
  }

  // ── 덧붙인 조문이 가리킨 별표 따로 1칸(2차, 10-06 — Fable 재검토 §4③) ──
  // 조문이 「별표 N에 따른다」고 가리킨 같은 문서의 별표 — 별표 동반(#90, 각 파일의 buildAnnexContext 1단계)과 같은 규칙: 별표·별지 조각은
  // 빼고, 「다른 법령」 별표 N은 건너뛰고, 문서|번호 첫 자리만. 반환 [{doc_name, no}] 입력 순.
  // 사업자 이용약관(#312-보론 ⓓ)의 인용은 건너뛴다 — 약관 별표는 미등록이라 칸만 먹는다(각 파일 buildAnnexContext와 같은 규칙).
  // 급이 다른 법령 낱말 바로 뒤의 별표(ANNEX_OPTS.gradeGuard, 2026-12-08)는 건너뛴다 — 고시의 「영 [별표19]」는 시행령의 별표다(annexOtherGrade).
  function annexWanted(chunks) { return annexRefs(chunks, false); }
  // withSpots(ⓑ′ — ANNEX_OPTS.parentAnnex)면 급 거르기에 걸린 인용도 그 자리에 { doc_name(근거 문서), no, spot } 으로 남긴다(풀기 전이라 중복을 빼지 않는다 —
  // 같은 번호라도 자리마다 앞 글이 달라 풀리는 자리와 안 풀리는 자리가 갈린다). false면 종전 annexWanted와 같다.
  function annexRefs(chunks, withSpots) {
    const out = [], seen = {};
    (chunks || []).forEach(function (c, ci) {
      if (!c || /^(별표|별지)/.test(c.article_no || '') || isYakDoc(c.doc_name)) return;
      const re = new RegExp(ANNEX_IN_TEXT_RE.source, 'g');
      const text = String(c.content || '');
      let m;
      while ((m = re.exec(text))) {
        if (m[1]) continue;
        const gw = ANNEX_OPTS.gradeGuard ? annexGradeWord(text, m.index, c.doc_name) : null;
        if (gw) {
          if (withSpots && annexSpotClean(text, m.index, gw)) out.push({ doc_name: c.doc_name, no: m[2], spot: { word: gw.word, grade: gw.grade, at: gw.at, end: m.index + m[0].length, text: text, article_no: c.article_no || '', rank: ci } });
          continue;
        }
        const k = c.doc_name + '|' + m[2];
        if (seen[k]) continue;
        seen[k] = 1;
        out.push({ doc_name: c.doc_name, no: m[2] });
      }
    });
    return out;
  }
  // 문서의 급 — 문서명 종류 괄호로(lawRank와 같은 판별): 법률 '법' / 대통령령 '영' / 부령·총리령 '규칙' / 그 밖(고시·훈령·예규·공고·약관) ''
  function docGrade(docName) { const r = lawRank(docName); return r === 4 ? '법' : r === 3 ? '영' : r === 2 ? '규칙' : ''; }
  // 「별표」(text의 idx 자리) 바로 앞 낱말이 법·영·규칙·시행령·시행규칙이고 그 급이 문서의 급과 다른가 — 「영 [별표19]」(고시 안)·「법 별표 1」(시행령 안)·
  // 「전파법 시행령 별표 3」(고시 안, 낫표 없이)·「규칙 별표 1의 유지보수…」(고시 안 — 상위 법령 시행규칙의 별표). 「법」·「영」·「규칙」은 홀로 선 낱말일
  // 때만(「방법 별표」·「운영 [별표 2]」·「무선설비규칙 별표 1」은 아니다). 「규칙」은 사내 꼴(12-08)을 받았다: 문서 이름이 「…규칙」으로 끝나면(고시인
  // 무선설비규칙의 「이 규칙 별표 1」) 자기 별표다 — 이 이름 예외는 「규칙」에만 둔다(이름이 「…시험방법」·「…운영」처럼 「법」·「영」으로 끝나는 고시가 있다).
  // 급이 같으면(시행령 안의 「이 영 별표 3」·시행규칙 안의 「이 규칙 별표 2」) 종전대로 자기 별표로 읽는다. 종류 괄호가 없는 문서(보도자료·회의록)는
  // 「그 밖」 급이라 건너뛴다(그런 문서엔 별표 조각이 없다 — 12-08 실DB). 룩비하인드는 쓰지 않는다(옛 Safari) — 앞 12자를 잘라 끝에 맞춘다.
  const ANNEX_GRADE_WORD_RE = /(?:(?:^|[^가-힣A-Za-z0-9])(법|영|규칙)|(시행령|시행규칙))\s*[\[(〔<]?\s*$/;
  function annexOtherGrade(text, idx, docName) { return !!annexGradeWord(text, idx, docName); }
  // 위와 같은 판정에 낱말·급·낱말이 시작하는 자리(at)를 함께 — ⓑ′(상위 법령 별표 풀기)가 쓴다. 급이 같거나 낱말이 없으면 null.
  function annexGradeWord(text, idx, docName) {
    const from = Math.max(0, idx - 12);
    const m = ANNEX_GRADE_WORD_RE.exec(String(text || '').slice(from, idx));
    if (!m) return null;
    const w = m[1] || m[2];
    if (w === '규칙' && /규칙$/.test(String(docName || '').split('(')[0].trim())) return null;
    const g = w === '법' ? '법' : (w === '시행규칙' || w === '규칙') ? '규칙' : '영';
    if (g === docGrade(docName)) return null;
    return { word: w, grade: g, at: from + m.index + m[0].indexOf(w) };
  }
  // ── ⓑ′ 상위 법령 별표 풀기(ANNEX_OPTS.parentAnnex, 2026-12-10 — 꺼 둠) ──
  // 급 거르기에 걸린 인용(spot)을 상위 법령 하나로 푼다. 하나로 안 정해지면 null(건너뜀 — 지금과 같다).
  //  D1 바탕 법률: 문서 이름이 「X 시행령」·「X 시행규칙」(급도 그러함)이면 X, 문서가 법률이면 그 이름, 그 밖(고시·훈령·이름이 다른 영·규칙)은 위임 표에서
  //     그 문서가 자식인 **모든 행**의 부모 법령군에서 「시행령·시행규칙」 꼬리를 뗀 이름이 정확히 하나일 때 그것(parentsOf[법령군] = 부모 법령군 목록).
  //     조 단위 행만 보지 않는다 — 「영」은 문서 전체에 하나로 정의된 약칭인데 조 단위 행은 그 조를 위임한 다른 법령군을 가리킬 수 있다.
  //     실DB(12-10): 풀리는 48자리, 문서 스스로 적은 약칭 정의(「○○법 시행령」(이하 "영"이라 한다))와 어긋남 0/73쌍.
  //  대상 이름: 법 → 바탕, 영 → 바탕 + ' 시행령', 규칙 → 바탕 + ' 시행규칙'. 현행 문서·급 확인(D2)은 resolveParentAnnexes가 감시 표로 한다.
  function annexParentBase(docName, parentsOf) {
    const f = famOf(docName), own = docGrade(docName);
    const m = /^(.+?)\s*시행(?:령|규칙)$/.exec(f);
    if (m && (own === '영' || own === '규칙')) return m[1];
    if (own === '법') return f;
    const bases = [];
    ((parentsOf || {})[f] || []).forEach(function (p) { const b = String(p || '').replace(/\s*시행(?:령|규칙)$/, '').trim(); if (b && bases.indexOf(b) === -1) bases.push(b); });
    return bases.length === 1 ? bases[0] : null;
  }
  function annexParentTarget(base, grade) { return grade === '법' ? base : base + (grade === '영' ? ' 시행령' : ' 시행규칙'); }
  // D3 — 그 자리의 글이 다른 법령을 가리키면 풀지 않는다. at = 급 낱말이 시작하는 자리, base = 풀린 바탕 법률. (허점 점검 12-10 반영 — 모자라면 안 푸는 쪽)
  //  ⓐ 낱말 앞이 바탕 법률 이름으로 끝남(「전기통신사업법 시행령 별표1」) → 통과. 이름 앞이 「구·종전의·개정 전의·폐지 전의」면 건너뜀(옛 판)
  //  ⓑ 다른 「…법·법률」 이름으로 끝남 → 건너뜀
  //  ⓒ 지시 꼴(같은·동·해당·당해·상기·위·그 + 법/영/규칙/시행령/시행규칙 — 「같은 법 시행령」·「동법 시행령」·「같은 규칙 별표」·「그 시행령」)
  //     → 앞 60자 안 마지막 낫표 법령명의 바탕이 같을 때만. 「이·본」이 붙으면(자기 문서를 가리키는 말) 건너뜀
  //  ⓓ 약칭 홀로(「영 별표」·「법 시행령 별표」·「규칙 별표」) → 통과. 다만 앞 60자 안 마지막 낫표 법령명의 바탕이 **다르면** 건너뜀
  //     (「「방송법 시행령」(이하 "영"이라 한다) … 영 별표 2」), 「규칙」 앞이 기관 이름(「방송통신위원회 규칙」·「대법원 규칙」)이면 건너뜀
  //  ⓔ 앞에 이름이 없는 「시행령 별표」·「시행규칙 별표」 → 앞 60자 안 낫표 법령명의 바탕이 **같을 때만**(낫표 이름이 없으면 건너뜀 — 「방송법 제9조 및 시행령 별표 2」)
  //  ⓕ 약칭이 아니라 다른 이름·다른 판의 끝인 꼴 → 건너뜀: 「…에 관한/대한/위한 규칙 별표」, 「…의 영 별표」(지방자치단체의·개정 전의·종전의),
  //     다른·타·관계·관련·개별·각·종전·구·현행·개정·신 + 법/영/규칙
  // 현행 KB의 풀리는 자리는 전부 ⓓ(약칭)·ⓐ(이름) 꼴이다(12-10 — ⓑ·ⓒ·ⓔ·ⓕ에 걸리는 자리 0). 룩비하인드는 쓰지 않는다(옛 Safari).
  const ANNEX_QUOTED_LAW_RE = /[「｢]([^」｣]{2,60})[」｣]/g;
  const ANNEX_ORG_RULE_RE = /(?:위원회|법원|국회|재판소|감사원|의회)\s*$/;
  const ANNEX_B = '(?:^|[^가-힣A-Za-z0-9])';
  const ANNEX_DEMO = '(?:같은|동|해당|당해|상기|위|그)';
  const ANNEX_DEMO_RE = new RegExp(ANNEX_B + ANNEX_DEMO + '$'), ANNEX_SELF_RE = new RegExp(ANNEX_B + '(?:이|본)$');
  const ANNEX_DEMO_LAW_RE = new RegExp(ANNEX_B + ANNEX_DEMO + '\\s*법$'), ANNEX_SELF_LAW_RE = new RegExp(ANNEX_B + '(?:이|본)\\s*법$'), ANNEX_BARE_LAW_RE = new RegExp(ANNEX_B + '법$');
  const ANNEX_NOT_ABBR_RE = /(?:관한|대한|위한|[가-힣]의|(?:^|[^가-힣A-Za-z0-9])(?:다른|타|관계|관련|개별|각|종전|구|현행|개정|신))$/;
  const ANNEX_OLD_NAME_RE = /(?:^|[^가-힣A-Za-z0-9])(?:구|종전의|종전|개정\s*전의|폐지\s*전의)$/;
  function annexParentTextOk(text, at, word, base) {
    const pre = String(text || '').slice(Math.max(0, at - 60), at);
    const nz = function (x) { return String(x || '').replace(/[\s·ㆍ・]/g, ''); };
    const nb = nz(base);
    if (!nb) return false;
    let lastQ = null, m;
    const re = new RegExp(ANNEX_QUOTED_LAW_RE.source, 'g');
    while ((m = re.exec(pre))) { const q = m[1].trim(); if (/(?:법|법률|령|규칙)$/.test(q)) lastQ = q; }
    const qOk = lastQ == null ? null : nz(lastQ.replace(/\s*시행(?:령|규칙)$/, '')) === nb;
    const t = pre.replace(/[\s\[(〔<]+$/, '');
    const abbr = function (head) {   // 약칭·지시 꼴 공통(head = 급 낱말 바로 앞 글)
      if (ANNEX_SELF_RE.test(head)) return false;
      if (ANNEX_DEMO_RE.test(head)) return qOk === true;   // ⓒ
      if (ANNEX_NOT_ABBR_RE.test(head)) return false;      // ⓕ
      return null;
    };
    if (word === '시행령' || word === '시행규칙') {
      if (/(?:법|법률)$/.test(t)) {
        if (ANNEX_SELF_LAW_RE.test(t)) return false;
        if (ANNEX_DEMO_LAW_RE.test(t)) return qOk === true;   // ⓒ 「같은 법 시행령」·「동법 시행령」
        if (ANNEX_BARE_LAW_RE.test(t)) {                      // ⓓ 약칭 「법」 + 시행령
          const a = abbr(t.replace(/법$/, '').replace(/\s+$/, ''));
          return a == null ? qOk !== false : a;
        }
        const pat = base.trim().split(/\s+/).map(function (w) { return w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/[·ㆍ・]/g, '[·ㆍ・]'); }).join('\\s*');
        const nm = new RegExp(ANNEX_B + '(' + pat + ')$').exec(t);   // ⓐ·ⓑ
        if (!nm) return false;
        return !ANNEX_OLD_NAME_RE.test(t.slice(0, nm.index + nm[0].length - nm[1].length).replace(/\s+$/, ''));
      }
      const a = abbr(t);
      return a == null ? qOk === true : a;   // ⓔ
    }
    const a = abbr(t);
    if (a != null) return a;
    if (word === '규칙' && ANNEX_ORG_RULE_RE.test(t)) return false;
    return qOk !== false;   // ⓓ
  }
  // 급 거르기에 걸린 자리 가운데 ⓑ′가 풀어도 되는 자리인가 — 「법·영·규칙」이 낱말의 일부일 수 있는 두 꼴은 풀지 않는다(급 거르기 자체는 종전대로 건너뜀):
  //  낱말 바로 앞이 줄바꿈(조각 안에서 낱말이 줄에 걸려 잘린 「운\n영 [별표 2]」), 12자 창의 첫 글자로 읽힌 낱말의 앞 글자가 한글·영숫자(「시험방법」 + 긴 공백).
  //  낱말 안에 공백이 낀 꼴(「운 영 별표」)은 가를 수 없다 — 알려진 한계(현행 KB 0자리).
  function annexSpotClean(text, idx, gw) {
    if (gw.word !== '법' && gw.word !== '영' && gw.word !== '규칙') return true;
    if (gw.at <= 0) return true;
    const pc = String(text || '').charAt(gw.at - 1);
    if (pc === '\n' || pc === '\r') return false;
    if (gw.at === Math.max(0, idx - 12) && /[가-힣A-Za-z0-9]/.test(pc)) return false;
    return true;
  }
  // 인용이 적힌 문장 — 직전 「.」·줄바꿈 뒤부터 다음 「.」·줄바꿈 앞까지(앞뒤 400자 상한). parentMinHits 문턱이 이 글에서 질문 키워드를 센다(L9 준용의 문장과 같은 자르기).
  function annexSpotSentence(text, at, end) {
    const s = String(text || '');
    const s0 = at > 0 ? Math.max(s.lastIndexOf('.', at - 1), s.lastIndexOf('\n', at - 1)) + 1 : 0;
    const from = Math.max(end || at, at);
    const d = s.indexOf('.', from), n = s.indexOf('\n', from);
    const e = d < 0 ? n : (n < 0 ? d : Math.min(d, n));
    return s.slice(Math.max(s0, at - 400), e < 0 ? Math.min(s.length, at + 400) : Math.min(e, at + 400));
  }
  // 조회까지 — spots = annexRefs(chunks, true) 가운데 spot이 달린 것(자리 순), resolvers = {
  //   delegParents(법령군들) → [{ parent_law, child_law }] 위임 표에서 그 법령군이 자식인 행 전부(부모 쪽 조건 없이 — D1),
  //   familyDocs(법령군들) → [{ law_name, doc_name }] 감시 표의 현행 문서명(덧붙이기와 같은 조회),
  //   hiddenDocs(문서명들) → [문서명] 그 가운데 **비공개 조각이 있는 문서**(#331 — 적재만 하고 숨긴 법령. 감시 표에는 있으므로 여기서 거른다) }.
  // 반환: spots와 같은 길이의 배열 — 풀린 자리는 { doc_name(가리킨 법령의 현행 문서), fam }, 안 풀린 자리는 null. 배열의 errs = 실패한 갈래 이름들(search_meta용).
  // 조회는 많아야 3번(위임 표 1 + 감시 표 1 + 비공개 확인 1). 실패·1,000행(상한)·hiddenDocs 없음이면 안 푼다(fail-closed).
  async function resolveParentAnnexes(spots, resolvers) {
    const errs = [];
    const soft = function (tag, fn) { return Promise.resolve().then(fn).then(function (r) { if (Array.isArray(r)) return r; errs.push(tag); return null; }, function () { errs.push(tag); return null; }); };
    const needFams = [];
    spots.forEach(function (r) {
      const f = famOf(r.doc_name), own = docGrade(r.doc_name);
      const named = (/시행(?:령|규칙)$/.test(f) && (own === '영' || own === '규칙')) || own === '법';   // annexParentBase의 이름 유도와 같은 조건
      if (!named && needFams.indexOf(f) === -1) needFams.push(f);
    });
    const parentsOf = {};
    if (needFams.length && resolvers.delegParents) {
      const rows = await soft('deleg', function () { return resolvers.delegParents(needFams); });
      if (rows && rows.length >= 1000) errs.push('deleg_cap');
      else if (rows) rows.forEach(function (x) {
        if (!x || !x.child_law || !x.parent_law || needFams.indexOf(x.child_law) === -1) return;
        (parentsOf[x.child_law] = parentsOf[x.child_law] || []).push(x.parent_law);
      });
    }
    const targets = spots.map(function (r) {
      const base = annexParentBase(r.doc_name, parentsOf);
      if (!base || !annexParentTextOk(r.spot.text, r.spot.at, r.spot.word, base)) return null;
      return annexParentTarget(base, r.spot.grade);
    });
    const fams = [];
    targets.forEach(function (t) { if (t && fams.indexOf(t) === -1) fams.push(t); });
    const docOf = {};
    if (fams.length) ((await soft('watch', function () { return resolvers.familyDocs(fams); })) || []).forEach(function (x) {
      if (x && x.law_name && x.doc_name && fams.indexOf(x.law_name) >= 0) docOf[x.law_name] = docOf[x.law_name] ? laterDoc(docOf[x.law_name], x.doc_name) : x.doc_name;
    });
    const docs = [];
    Object.keys(docOf).forEach(function (k) { if (docs.indexOf(docOf[k]) === -1) docs.push(docOf[k]); });
    let hidden = null;
    if (docs.length) {
      const h = resolvers.hiddenDocs ? await soft('hidden', function () { return resolvers.hiddenDocs(docs); }) : (errs.push('hidden'), null);
      if (h) { hidden = {}; h.forEach(function (x) { hidden[typeof x === 'string' ? x : (x && x.doc_name)] = 1; }); }
    }
    const out = spots.map(function (r, i) {
      const d = targets[i] ? docOf[targets[i]] : null;
      return d && hidden && !hidden[d] && docGrade(d) === r.spot.grade ? { doc_name: d, fam: targets[i] } : null;   // D2 — 공개된 현행 문서가 있고 그 급이 낱말의 급
    });
    out.errs = errs;
    return out;
  }
  // 가리킨 법령 별표 블록의 안내 한 줄(D7) — 두 파일의 buildAnnexContext가 블록 머리 아래에 붙인다. via = { doc_name(근거 문서), article_no, word, no }
  function annexViaNote(via, parentDoc) {
    const k = (String((via && via.article_no) || '').match(/^(\d+조(?:의\d+)?)/) || [])[1];
    return '※ 이 별표는 「' + famOf(via.doc_name) + '」' + (k ? ' 제' + k : '') + '의 「' + via.word + ' 별표 ' + via.no + '」가 가리킨 ' + famOf(parentDoc) + '의 별표입니다.';
  }
  // 「별표 N과 같다」 — 내용 전부를 그 별표에 넘긴 조문이 가리킨 별표의 열쇠 「문서명|번호」 집합(등장 순 — ANNEX_OPTS.whole의 대상). 거르는 규칙은 annexWanted와 같다.
  const ANNEX_SAME_TAIL_RE = /^\s*[\])〕>]?\s*[과와]\s*같다/;
  function annexSameRefs(chunks) {
    const out = {};
    (chunks || []).forEach(function (c) {
      if (!c || /^(별표|별지)/.test(c.article_no || '') || isYakDoc(c.doc_name)) return;
      const re = new RegExp(ANNEX_IN_TEXT_RE.source, 'g');
      const text = String(c.content || '');
      let m;
      while ((m = re.exec(text))) {
        if (m[1]) continue;
        if (ANNEX_OPTS.gradeGuard && annexOtherGrade(text, m.index, c.doc_name)) continue;
        if (ANNEX_SAME_TAIL_RE.test(text.slice(m.index + m[0].length, m.index + m[0].length + 12))) out[c.doc_name + '|' + m[2]] = 1;
      }
    });
    return out;
  }
  // 별표 동반 2칸에 실을 별표 고르기 — 두 파일의 buildAnnexContext 1단계가 같이 쓴다(2026-12-08, 종전엔 각 파일이 같은 고리를 따로 돌았다).
  // 순서: 질문이 지목한 별표(asked, #335) → 근거 조문의 별표 인용(annexWanted — 근거가 순위순이라 앞쪽이 상위 조문). fetchRows(doc_name, no) = 그 별표의
  // 조각 전부(각 파일 fetchAnnexUnit). skipEmpty면 조각이 있는 것만 ANNEX_MAX_UNITS개(조회는 maxTries개까지), 아니면 종전대로 앞 ANNEX_MAX_UNITS개만
  // 조회해 빈 것은 버린다. 조회는 종전처럼 차례로 — 앞 두 별표가 다 있으면 종전과 같은 호출·같은 순서다.
  // 반환 [{ doc_name, no, asked, all(조각 전부, 문서 순), picked(실을 조각), whole(통째로 실었나 — 여기서는 늘 false, 켜면 fetchAnnexWhole이 바꾼다) }]
  // resolvers(ⓑ′ — ANNEX_OPTS.parentAnnex, 꺼 둠) = { delegParents, familyDocs }: 급 거르기에 걸린 인용을 상위 법령 별표로 풀어 **그 자리**의 후보로 넣는다
  // (resolveParentAnnexes). 안 풀리면 종전처럼 건너뛴다. 풀린 후보도 다른 후보와 똑같이 maxTries 안에서 한 번씩 조회하고, 조각이 없으면 건너뛴다.
  // 그 단위에는 via = { doc_name(근거 문서), article_no, word, no }가 달린다(annexViaNote). 반환 배열의 parentInfo = { spots, gated(문턱에 걸린 자리), resolved, merged(자기 인용과 겹쳐 표시 없이 합친 자리), loaded, items, error }(search_meta·측정용).
  async function fetchAnnexUnits(chunks, asked, fetchRows, question, resolvers) {
    const wanted = [], seen = {};
    (asked || []).forEach(function (w) {
      const k = w.doc_name + '|' + w.no;
      if (seen[k]) return;
      seen[k] = 1;
      wanted.push({ doc_name: w.doc_name, no: w.no, asked: true });
    });
    const parentOn = !!(ANNEX_OPTS.parentAnnex && ANNEX_OPTS.gradeGuard && resolvers && resolvers.familyDocs && resolvers.hiddenDocs);
    let refs = annexRefs(chunks, parentOn);
    let parentInfo = null;
    if (parentOn) {
      const all = refs.filter(function (r) { return r.spot; });
      if (all.length) {
        // 문턱(둘 다 0이면 없음) — 근거 목록의 앞 parentTop개 조각, 인용 문장의 질문 키워드 min(parentMinHits, 키워드 수)개(키워드가 없으면 안 푼다)
        const kws = ANNEX_OPTS.parentMinHits > 0 ? applyKeywords(question) : null;
        const need = kws ? Math.min(ANNEX_OPTS.parentMinHits, kws.length) : 0;
        const spots = all.filter(function (r) {
          if (ANNEX_OPTS.parentTop > 0 && r.spot.rank >= ANNEX_OPTS.parentTop) return false;
          if (kws) {
            if (!kws.length) return false;
            const sent = ANNEX_OPTS.parentHitUnit === 'chunk' ? String(r.spot.text || '') : annexSpotSentence(r.spot.text, r.spot.at, r.spot.end);
            if (kws.filter(function (w) { return sent.indexOf(w) !== -1; }).length < need) return false;
          }
          return true;
        });
        const got = spots.length ? await resolveParentAnnexes(spots, resolvers).catch(function () { const e = []; e.errs = ['resolve']; return e; }) : [];
        parentInfo = { spots: all.length, gated: all.length - spots.length, resolved: got.filter(Boolean).length, merged: 0, loaded: 0, items: [], error: got.errs && got.errs.length ? got.errs.join(',') : null };
        // 그 법령 자신의 조문도 같은 별표를 가리켰으면(근거 안에 시행령 조문의 「별표 19와 같다」) 자리는 앞쪽(풀린 인용의 자리일 수 있다)을 쓰되 via 표시·안내 줄은 붙이지 않는다
        //  — 그 조문이 근거에 있어 출처가 드러나 있고, 블록 글자·통째 판정이 자기 인용 때와 같다(끔에서도 실리던 별표에 안내 줄만 붙던 것을 막는다). merged로 센다.
        const own = {};
        refs.forEach(function (r) { if (!r.spot) own[r.doc_name + '|' + r.no] = 1; });
        refs = refs.map(function (r) {
          if (!r.spot) return r;
          const i = spots.indexOf(r), p = i < 0 ? null : got[i];
          if (!p) return null;
          if (own[p.doc_name + '|' + r.no]) { parentInfo.merged++; return { doc_name: p.doc_name, no: r.no }; }
          return { doc_name: p.doc_name, no: r.no, via: { doc_name: r.doc_name, article_no: r.spot.article_no, word: r.spot.word, no: r.no } };
        }).filter(Boolean);
      }
    }
    refs.forEach(function (w) {
      const k = w.doc_name + '|' + w.no;
      if (seen[k]) return;
      seen[k] = 1;
      wanted.push(w.via ? { doc_name: w.doc_name, no: w.no, asked: false, via: w.via } : { doc_name: w.doc_name, no: w.no, asked: false });
    });
    const cands = ANNEX_OPTS.skipEmpty ? wanted.slice(0, Math.max(ANNEX_MAX_UNITS, ANNEX_OPTS.maxTries)) : wanted.slice(0, ANNEX_MAX_UNITS);
    const units = [];
    for (const w of cands) {
      if (units.length >= ANNEX_MAX_UNITS) break;
      const all = ((await fetchRows(w.doc_name, w.no)) || []).slice().sort(function (a, b) { return (a.chunk_index || 0) - (b.chunk_index || 0); });
      if (!all.length) continue;
      const u = { doc_name: w.doc_name, no: w.no, asked: w.asked, all: all, picked: pickAnnexChunks(all, question), whole: false };
      if (w.via) { u.via = w.via; if (parentInfo) { parentInfo.loaded++; parentInfo.items.push(famOf(w.doc_name) + '|' + w.no + '←' + famOf(w.via.doc_name) + ' ' + String(w.via.article_no || '').split('(')[0]); } }
      units.push(u);
    }
    if (parentInfo) units.parentInfo = parentInfo;
    return units;
  }
  // ── 별표 통째 싣기(ANNEX_OPTS.whole, 꺼 둠 — 12-08 좁은 꼴 → 12-10 사내 꼴) ──
  // 별표 동반 2칸(units = fetchAnnexUnits 결과)과 덧붙이기(addOns = fetchAddOns 결과 — 전체 상한 trimAddOns를 걸기 **전**)가 다 정해진 뒤에 고른다: 어느 별표가
  // 이미 실렸는지, 덧붙인 조문이 무엇을 가리키는지를 알아야 해서다(각 파일은 2칸이 정해지면 덧붙이기에 먼저 알리고 — opts.baseAnnex — 덧붙이기를 기다린다).
  // 후보 순서: 질문이 지목한 별표(2칸 첫 자리의 asked) → 근거 조문(lists.rag → extra → branch — 별표 동반 입력과 같은 순)의 「별표 N과 같다」 → 상한 구제(spill)·
  // 덧붙인 조문(별표·부칙 항목은 조문이 아니라 빼고 종류를 가리지 않음)의 「별표 N과 같다」(wholeGround 'fill'이면 채우기만 — 2칸이나 덧붙이기 별표 칸에 이미 실린 별표일 때만 후보). 채우기만인 인용이 안 실린 별표를 가리켜
  // 건너뛴 것은 「본 것」으로 치지 않는다 — 뒤에 오는 근거 조문이 같은 별표를 가리키면 그때 후보다. ⓑ′의 상위 법령 별표(via)는 대상이 아니다.
  // 안 실린 별표의 조각 조회는 maxTries개까지(덧붙이기 별표 칸의 것은 실린 6조각만 갖고 있어 전부를 다시 조회한다). 조각이 없거나 크기가 넘으면 다음 후보.
  // 반환 { units, addOns, whole } — whole = null(고른 것 없음 — units·addOns는 받은 그대로) 또는 { doc_name, no, rows(조각 전부, 문서 순), chars,
  // was(종전에 실리던 조각 수, 0 = 새로), where('slot' 2칸 | 'own' 따로 한 칸 | 'addon' 덧붙이기 칸을 비움) }. 둘 이상(wholeMaxUnits > 1)이면 whole은 첫 것, wholes가 전부.
  function annexWholeCands(sources) {
    const out = [];
    (sources || []).forEach(function (s) {
      Object.keys(annexSameRefs(s.chunks)).forEach(function (k) {
        const i = k.lastIndexOf('|');
        out.push({ doc_name: k.slice(0, i), no: k.slice(i + 1), fill: !!s.fill });
      });
    });
    return out;
  }
  async function fetchAnnexWhole(lists, units, addOns, fetchRows) {
    units = units || [];
    const same = { units: units, addOns: addOns, whole: null, wholes: [] };
    if (!ANNEX_OPTS.whole || !(ANNEX_OPTS.wholeMaxUnits > 0)) return same;
    lists = lists || {};
    const sources = [{ chunks: (lists.rag || []).concat(lists.extra || [], lists.branch || []), fill: false }];
    if (ANNEX_OPTS.wholeGround !== 'base') {
      sources.push({ chunks: (lists.spill || []).concat(((addOns && addOns.chunks) || []).filter(function (c) { return c && c._addon !== 'annex' && c._addon !== 'addendum'; })), fill: ANNEX_OPTS.wholeGround !== 'all' });
    }
    const cands = (ANNEX_OPTS.wholeAsked ? units.filter(function (u) { return u.asked; }).map(function (u) { return { doc_name: u.doc_name, no: u.no, fill: false }; }) : [])
      .concat(annexWholeCands(sources));
    const picks = await pickAnnexWhole(cands, units, addOns, fetchRows);
    if (!picks.length) return same;
    const out = units.slice();
    if (units.parentInfo) out.parentInfo = units.parentInfo;
    let ao = addOns;
    picks.forEach(function (x) {
      if (x.where === 'slot') {
        const i = units.findIndex(function (u) { return u.doc_name === x.doc_name && u.no === x.no; });
        out[i] = Object.assign({}, units[i], { picked: x.rows, whole: true });
        return;
      }
      out.push({ doc_name: x.doc_name, no: x.no, asked: false, all: x.rows, picked: x.rows, whole: true });
      if (x.where === 'addon') {   // 덧붙이기 별표 칸을 비운다 — 빈 자리를 다른 후보로 다시 채우지는 않는다
        ao = packAddOns(Object.assign({}, addOns.parts, { annex: null }));
        ['budgetUsed', 'branchDup', 'branchItems'].forEach(function (f) { if (addOns[f] !== undefined) ao[f] = addOns[f]; });
      }
    });
    return { units: out, addOns: ao, whole: picks[0], wholes: picks };
  }
  // 후보(cands = [{ doc_name, no, fill }] — fill = 이미 실린 별표일 때만) 차례로 보아 통째로 실을 것을 wholeMaxUnits개까지 고른다
  async function pickAnnexWhole(cands, units, addOns, fetchRows) {
    const keyOf = function (w) { return w.doc_name + '|' + w.no; };
    const slot = {};
    (units || []).forEach(function (u) { slot[keyOf(u)] = u; });
    const add = (addOns && addOns.parts && addOns.parts.annex) || null;
    const seen = {}, picks = [];
    let tries = 0;
    for (const w of cands) {
      if (picks.length >= ANNEX_OPTS.wholeMaxUnits) break;
      const k = keyOf(w);
      if (seen[k]) continue;
      const u = slot[k] || null;
      const inAdd = !u && !!add && keyOf(add) === k;
      if (inAdd && !ANNEX_OPTS.wholeAddon) continue;
      if (!u && !inAdd && (w.fill || !ANNEX_OPTS.wholeOwn)) continue;   // 안 실린 별표 — 채우기만인 인용은 건너뛴다(본 것으로 치지 않음)
      seen[k] = 1;
      if (u && (u.via || (u.asked && !ANNEX_OPTS.wholeAsked))) continue;
      let all = u ? u.all : [];
      if (!u) {
        if (tries >= ANNEX_OPTS.maxTries) continue;
        tries++;
        all = ((await fetchRows(w.doc_name, w.no)) || []).slice().sort(function (a, b) { return (a.chunk_index || 0) - (b.chunk_index || 0); });
      }
      const chars = all.reduce(function (a, c) { return a + String(c.content || '').length; }, 0);
      if (!all.length || all.length > ANNEX_OPTS.wholeMaxChunks || chars > ANNEX_OPTS.wholeMaxChars) continue;
      const was = u ? u.picked.length : inAdd ? (add.cis || add.ids || []).length : 0;
      if (ANNEX_OPTS.wholeSkipFull && was >= all.length) continue;
      picks.push({ doc_name: w.doc_name, no: w.no, rows: all, chars: chars, was: was, where: u ? 'slot' : inAdd ? 'addon' : 'own' });
    }
    return picks;
  }
  // search_meta 한 행 — 통째로 실은 별표가 있을 때만(끄면 행이 없다). rows = 조각 수, was = 종전에 실리던 조각 수(0 = 새로), where = slot·own·addon
  function annexWholeMeta(w) {
    return { fn: 'annex_whole', ms: 0, rows: w.rows.length, error: null, chars: w.chars, was: w.was, where: w.where, items: [famOf(w.doc_name) + '|별표 ' + w.no] };
  }
  // 통째 별표를 인용 대조(verify-citations·verifyCitations)의 조각 하나로 — 덧붙이기 별표 칸(packAddOns)과 같은 꼴(본문을 이어 붙인 한 조각)
  function annexWholeChunk(w) {
    return { id: w.rows[0].id, doc_name: w.doc_name, article_no: w.rows[0].article_no || ('별표 ' + w.no), content: w.rows.map(function (c) { return c.content || ''; }).join('\n') };
  }

  // ── 못 찾은 별표 채우기(ANNEX_FILL_OPTS, 켬 — 2026-12-16 운영자 「사외에도 별표 채우기 하자」 → 「A로, 켠 채로」. 사내 advise_annex_fill.py 이식) ──
  // 왜: 답 초안이 「별표 N … 검색 자료에 없음」이라고 적는데 그 별표는 KB에 있는 경우가 많다 — 조문은 실렸는데 그 조문이 넘긴 별표가 안 실려서다.
  // 12-16 실측(사외 자문 답 144건, 모델 0): 못 찾았다고 적은 답 10건·번호 15개 → KB에 있음 14·하나로 정해짐 13·맞음 13/13. 지금 코드(#343 뒤)로 같은
  // 질문을 다시 돌려도 10건 중 8건에 빈틈이 남는다(기록: 세션 노트 사외별표채우기_1단계_261216.md).
  // 흐름(app.js callClaude·rag.ts answerAdvisory): 초안 → fetchAnnexFill(번호 읽기·풀기·고르기·조각 조회) → 하나로 정해진 별표가 있으면 가변부 끝에 이 구역을
  // 붙여 같은 지시문·같은 질문으로 답을 한 번 더(초안은 주지 않는다) → 원문 대조는 마지막 답에 한 번. 초안이 잘렸거나, 두 번째 답이 실패·잘림·빈 답·시간 부족이면 초안 그대로.
  // 사내와 다른 점(코드 결정, 12-16): ⓐ 사외 답에는 끝줄 「찾지 못한 항목」이 없다 → 「별표」와 못 찾음 말(ANNEX_FILL_NEG_RE) 또는 모델 꼬리표(ANNEX_FILL_LEARN_RE)가
  // **같은 문장**(줄, 줄 안은 「. 」 단위)에 있는 곳만 읽는다. ⓑ ①의 법령 이름은 그 문장 앞의 답 글 전체에서 이어받는다(사외 문장은 「별표 6 원문은 …」처럼 이름이
  // 없는 꼴이 많다 — 실측 13개 모두 ①). ⓒ ②는 실린 조각의 글만 본다(사내는 조문 전부를 다시 읽는다) — 위임 표를 읽지 않아, 모법을 모르는 고시의 「영 별표 N」은
  // 실린 시행령(규칙이면 시행규칙) 가운데 그 번호를 가진 것으로 간다(사내 꼬리 규칙과 같음). 규칙·문구를 바꾸면 사내판에 알린다(사내 advise_annex_fill.py가 원본).
  const ANNEX_FILL_OPTS = {
    on: true,
    maxChars: 32000,       // 더하는 별표 글 합(구역 머리 포함) — 사내와 같은 값(실측 최대 26,182자가 든다)
    promptCap: 180000,     // 두 번째 답 지시문 전체(고정부+가변부+이 구역) 상한 — 사내와 같은 값. 사외 최대 지시문은 ≈11만 자라 보통은 maxChars가 먼저 걸린다
    maxNos: 6,             // 조회할 서로 다른 별표 번호 수(번호마다 fetchAnnexNoRows 1회 — 최대 5쪽)
    minAnswer: 200,        // 두 번째 답이 이보다 짧으면 초안(빈 답·오류 문구 막기)
    // 텔레그램(Edge 벽시계 ≈400초): 시작부터 edgeBudgetMs − edgeAnswerMinMs − edgeAfterMs 안에만 두 번째 답을 띄우고, 남은 시간 − edgeAfterMs가 지나면 기다리지 않고 초안으로
    edgeBudgetMs: 400000, edgeAnswerMinMs: 150000, edgeAfterMs: 90000,
    // 2단계(#354, 2026-12-17 — 사내 advise_annex_fill.py 「2단계」·RP_ADVISE_FILL_V2와 같은 규칙). 셋 다 false면 위 1단계 그대로(지시문 바이트 같음 — #354-보론부터는 listed도 false여야 #352와 같다)
    articles: true,        // 못 찾았다고 적은 「법령명 제N조」도 KB 조문 하나로 풀어 싣고, 그 조문이 가리키는 별표가 하나면 그 별표도(한 걸음 더)
    keepDraft: true,       // 두 번째 답 가변부 끝(새로 실은 원문 뒤)에 처음 답을 「고쳐 쓸 원고」로 붙인다(annexFillKeepBlock — 고정부·가변부 앞쪽은 첫 호출과 바이트 같음)
    completePart: true,    // 두 번째 답을 이미 쓰기로 정했을 때만, 초안이 이름과 함께 적은 조문·별표 가운데 일부 조각만 실린 것을 전부(이것만으로 두 번째 답을 부르지 않는다)
    listed: true,          // 못 찾음을 제목(「## 이번 검색 자료에 없는 조문」)에 적고 조문·별표는 그 아래 목록에 적은 것, 「… 제N조가 정합니다. 이 조문은 검색 자료에 없습니다」처럼
                           // 다음 문장이 되짚은 것도 읽는다(#354-보론, 2026-12-17 — annexFillListed). 사외만 — 사내는 초안의 끝줄을 읽어 이 구멍이 없다
    maxArts: 6,            // 싣는 조문 수(못 찾은 조문 + 일부만 실린 조문)
    partScan: 12,          // 「일부만 실렸나」를 볼 초안의 이름 붙은 조문·별표 수(초안 순, 서로 다른 것 — 번호마다 DB 조회)
    partMax: 6,            // 일부만 실린 것을 마저 싣는 수
  };
  // 못 찾음 말 — 검색 자료·참조 자료·검색 결과·발췌(+에/에서/는) 뒤 「없·포함되지 않·실리지 않·찾지 못·확인되지 않·확인할 수 없·잘려」, 「일부 조각만/뿐」, 「원문 없음)」, 「표가 잘려」
  const ANNEX_FILL_NEG_RE = /(?:검색\s*자료|참조\s*자료|검색\s*결과|발췌|RAG\s*검색\s*결과)(?:에|에서)?(?:는|엔)?\s*(?:원문(?:은|이)?\s*)?(?:없|포함되(?:어\s*있)?지\s*않|실리지\s*않|찾지\s*못|확인되지\s*않|확인할\s*수\s*없|잘려)|일부\s*조각(?:만|뿐)|원문\s*없음\)|원문\s*(?:은|이)\s*(?:이번\s*)?검색|잘려\s*있어|표가\s*잘려/;
  // 모델이 별표에 붙인 꼬리표(지시문 3-③) — 원문을 못 봤다는 뜻. 기계가 붙이는 「[원문 미확인 — …]」은 초안에 없다(인용 대조가 마지막 답에만 돈다).
  const ANNEX_FILL_LEARN_RE = /\[(?:학습 데이터 기반|근거 조문 미확인)[^\]]*\]/;
  // 번호 읽기(사내 told 이식) — 「별표」 뒤 첫 번호, 이어서 나열(· , 、 및 와 과)·범위(~ ∼ ～ - –)로 붙은 번호. 나열·범위 뒤 번호에 단위 낱말·영문이 바로 붙으면
  // (「3급」「5G」「2026년」「10개」「제4조」) 거기서 멈춘다. 「N의M」의 M에 단위가 붙으면 「의」 앞 번호만. 범위는 정수끼리·앞이 작고 ANNEX_FILL_RANGE_MAX개 이하일 때만 펼친다.
  const ANNEX_FILL_AT_RE = /별표\s*(?:제\s*)?(?=\d)/g;
  const ANNEX_FILL_NUM_RE = /(\d+)(?:\s*의\s*(\d+))?/y;
  const ANNEX_FILL_NEXT_RE = /\s*(?:([·,、∙ㆍ]|및|와|과)|([~∼～\-–]))\s*(?:별표\s*)?(?:제\s*)?(?=\d)/y;
  const ANNEX_FILL_UNIT_RE = /[급년월일개조항호목명차회종번배억천%]|원(?!문)|[A-Za-z]|\.\s?\d/y;
  const ANNEX_FILL_RANGE_MAX = 5;
  const ANNEX_FILL_HEAD = '\n\n---\n\n[함께 확인할 별표 원문]\n' +
    '질문과 관련된 별표 가운데 위 자료에 실리지 않았거나 일부만 실린 것을 전부 싣습니다. **금액·기준·요율·인원 같은 숫자는 조문이 아니라 이 별표가 정본**이므로 ' +
    '여기서 인용하세요. 단, 질문이 묻는 항목이 이 별표에 없으면 없다고 답하고 임의로 유추하지 마세요.\n\n';
  const ANNEX_FILL_SEP = '\n\n---\n\n';
  const ANNEX_FILL_PART_NOTE = '\n※ 위 자료에는 이 별표의 일부 조각만 실렸습니다 — 여기 실은 전부를 기준으로 보세요.';
  function annexFillTold(text) {
    const s = String(text || ''), out = [];
    const add = function (x) { if (out.indexOf(x) === -1) out.push(x); };
    const unitAt = function (p) { ANNEX_FILL_UNIT_RE.lastIndex = p; return ANNEX_FILL_UNIT_RE.test(s); };
    const numAt = function (p) {
      ANNEX_FILL_NUM_RE.lastIndex = p;
      const m = ANNEX_FILL_NUM_RE.exec(s);
      if (m[2] && !unitAt(p + m[0].length)) return [m[1] + '의' + m[2], p + m[0].length, null];
      return [m[1], p + m[1].length, +m[1]];
    };
    const re = new RegExp(ANNEX_FILL_AT_RE.source, 'g');
    let m;
    while ((m = re.exec(s))) {
      let r = numAt(m.index + m[0].length), pos = r[1], prev = r[2];
      add(r[0]);
      for (;;) {
        ANNEX_FILL_NEXT_RE.lastIndex = pos;
        const sep = ANNEX_FILL_NEXT_RE.exec(s);
        if (!sep) break;
        const n2 = numAt(pos + sep[0].length);
        if (unitAt(n2[1])) break;              // 「별표 2, 3급」·「별표 7, 2026년」 — 별표 번호가 아니다
        if (sep[2]) {                          // 범위
          if (prev == null || n2[2] == null || !(prev < n2[2] && n2[2] <= prev + ANNEX_FILL_RANGE_MAX - 1)) break;
          for (let k = prev + 1; k <= n2[2]; k++) add(String(k));
        } else add(n2[0]);
        pos = n2[1]; prev = n2[2];
      }
    }
    return out;
  }
  // 못 찾음 말과 조문·별표 번호가 한 문장에 있지 않은 두 꼴(#354-보론) → [{ s, at, end }] 적힌 순
  //  ⓐ 제목·굵은 줄·쌍점으로 끝난 줄이 「검색 자료에 없는 …」이면 바로 아래 목록의 항목 줄들(빈 줄은 건너뛰고, 목록이 아닌 줄에서 끝. 제목이 목록 항목이면 더 들여 쓴 항목만)
  //  ⓑ 「이 조문은 … 검색 자료에 없습니다」(스스로는 번호가 없는 문장)이면 같은 줄의 바로 앞 문장 — 그 문장에 조문·별표가 딱 하나일 때만(「이 조문들」·주어 없는 「이번 검색 자료에 없으므로 …」는 넷까지, 이름 붙은 것만)
  const ANNEX_FILL_LIST_HEAD_RE = /(?:(?:검색\s*자료|참조\s*자료|검색\s*결과|발췌)(?:에|에서)?(?:는|엔)?\s*(?:원문(?:이|을)?\s*)?|원문(?:이|을)?\s*)(?:없는|빠진|포함되지\s*않은|실리지\s*않은|찾지\s*못한|확인하지\s*못한|확인되지\s*않은|확인할\s*수\s*없는)/;
  const ANNEX_FILL_ITEM_RE = /^(\s*)(?:[-*•·]\s+|\d+[.)]\s+|\|)/;
  const ANNEX_FILL_REF_RE = /제\s?\d+\s?조|별표\s*(?:제\s*)?\d/;
  const ANNEX_FILL_LACK = '(?:없(?!이|애)|포함되(?:어\\s*있)?지\\s*않|실리지\\s*않|제공되지\\s*않|찾지\\s*못|확인되지\\s*않|확인하지\\s*못|확인할\\s*수\\s*없)';
  const ANNEX_FILL_REF_SRC = '(?:제\\s?\\d+\\s?조|별표\\s*(?:제\\s*)?\\d)';
  const ANNEX_FILL_ORDER_RES = [
    new RegExp('(?:검색\\s*자료|참조\\s*자료|검색\\s*결과|발췌)(?:에|에서)(?:는|도)?\\s[^\\n]{0,90}?' + ANNEX_FILL_REF_SRC + '[^\\n]{0,60}?' + ANNEX_FILL_LACK),
    new RegExp(ANNEX_FILL_REF_SRC + '[^\\n]{0,40}?원문(?:은|이|을|도)?\\s[^\\n]{0,15}?' + ANNEX_FILL_LACK),
    new RegExp(ANNEX_FILL_REF_SRC + '[^\\n]{0,40}?원문(?:으로|을|과|이)?\\s*(?:직접\\s*|반드시\\s*|별도로\\s*|따로\\s*)?(?:확인|대조)(?:해야|이\\s*필요|하시|할\\s*필요|합니다|하십|하세요|필요)'),
  ];
  const ANNEX_FILL_TAG_RE = /\[원문 (?:확인됨|미확인|없음|과 다름)[^\]]*\]/g;          // 기계 꼬리표(초안에는 없다 — 저장된 답을 재연할 때만) 속 말은 읽지 않는다
  const ANNEX_FILL_BACK_RE = /^\s*(?:[-*•·]\s+)?(?:\*\*)?(?:다만|단|그러나|하지만)?,?\s*(?:이|해당|위|그)\s*(?:조문|조항|별표|규정|기준|표)/;
  //  ⓒ 한 문장이지만 어순이 다른 것 — 「검색 자료에는 시행령 제115조 원문이 없습니다」「제115조 원문은 실리지 않았다」「제115조 원문을 확인해야 합니다」(다 실린 것이면 뒤에서 빠진다)
  //     ⓐ·ⓒ는 이름을 그 항목·문장 안에서 찾는다(annexFillItemSpan):
  //     목록의 항목은 서로 딴 법령이라 이름을 항목 안에서 찾는다 — 이름(또는 앞 항목의 법령에 붙는 「시행령·시행규칙·법·영」)이 붙은 첫 번호부터, 이름이 흐린 번호(「고시 제5조」) 앞까지.
  //     이름 없는 항목(「별표 8의 …」)은 읽지 않는다(12-17: 이어받으면 앞 항목의 법령에 잘못 붙었다 — 「고시 제5조」 → 전파법 시행령 제5조)
  const ANNEX_FILL_BARE_RE = /^\s*(?:다만|단|그러나|하지만)?,?\s*(?:모두\s*|둘\s*다\s*)?(?:이번\s*)?(?:검색\s*자료|검색\s*결과|참조\s*자료)(?:에|에서)(?:는|도)?\s*(?:원문(?:이|은)?\s*)?(?:없|포함되|실리지|찾지)/;
  const ANNEX_FILL_MANY_RE = /^\s*(?:다만|단)?,?\s*(?:(?:이|해당|위)\s*(?:조문|조항|별표|규정|기준|표)들|(?:이\s*)?(?:두|세|네)\s*(?:조문|조항|별표|규정))/;
  function annexFillItemSpan(line) {
    const CV = root.CiteVerify;
    if (!CV) return null;
    const re = /제\s?\d+\s?조(?:\s?의\s?\d+)?|별표\s*(?:제\s*)?\d+/g;
    let from = -1, m;
    while ((m = re.exec(line))) {
      const info = CV.lawNameBefore(line.slice(0, m.index));
      if (!info || info.weak) continue;                                  // 번호만 — 앞에 이름 붙은 번호가 있으면 그것을 이어받는다
      if (info.candidates || info.subord || info.level) { if (from === -1) from = m.index; }
      else if (from !== -1) return [from, m.index];
    }
    return from === -1 ? null : [from, line.length];
  }
  function annexFillListed(draft) {
    if (!ANNEX_FILL_OPTS.listed) return [];
    const lines = String(draft || '').split('\n'), at = [], out = [];
    let off = 0;
    lines.forEach(function (l) { at.push(off); off += l.length + 1; });
    const isHead = function (l) { const s = l.trim(); return /^#{1,6}\s/.test(s) || /[:：]\**$/.test(s) || /^(?:[-*•·]\s+)?\*\*[^*]+\*\*$/.test(s); };
    lines.forEach(function (l, i) {
      if (isHead(l) && ANNEX_FILL_LIST_HEAD_RE.test(l)) {
        const own = ANNEX_FILL_ITEM_RE.exec(l);
        for (let j = i + 1; j < lines.length; j++) {
          if (!lines[j].trim()) continue;
          const it = ANNEX_FILL_ITEM_RE.exec(lines[j]);
          if (!it || (own && it[1].length <= own[1].length)) break;
          const sp = annexFillItemSpan(lines[j]);
          if (sp) out.push({ s: lines[j].slice(sp[0], sp[1]), at: at[j] + sp[0], end: at[j] + sp[1] });
        }
      }
      const parts = [], re = /[.。](?=\s)/g;
      let start = 0, m;
      while ((m = re.exec(l))) { parts.push([start, m.index + 1]); start = m.index + 1; }
      if (start < l.length) parts.push([start, l.length]);
      parts.forEach(function (q) {
        const s = l.slice(q[0], q[1]).replace(ANNEX_FILL_TAG_RE, function (x) { return ' '.repeat(x.length); });
        if (!ANNEX_FILL_ORDER_RES.some(function (r) { return r.test(s); })) return;
        const sp = annexFillItemSpan(s);
        if (sp) out.push({ s: s.slice(sp[0], sp[1]), at: at[i] + q[0] + sp[0], end: at[i] + q[0] + sp[1] });
      });
      for (let k = 1; k < parts.length; k++) {
        const s = l.slice(parts[k][0], parts[k][1]), p = l.slice(parts[k - 1][0], parts[k - 1][1]);
        const many = ANNEX_FILL_BARE_RE.test(s) || ANNEX_FILL_MANY_RE.test(s);
        if (!(many || ANNEX_FILL_BACK_RE.test(s)) || ANNEX_FILL_REF_RE.test(s) || !ANNEX_FILL_NEG_RE.test(s)) continue;
        const refs = annexFillTold(p).map(function (no) { return 'x' + no; });
        (p.match(/제\s?\d+\s?조(?:\s?의\s?\d+)?/g) || []).forEach(function (x) { const y = x.replace(/\s/g, ''); if (refs.indexOf(y) === -1) refs.push(y); });
        if (refs.length === 1) out.push({ s: p, at: at[i] + parts[k - 1][0], end: at[i] + parts[k - 1][1] });
        else if (many && refs.length > 1 && refs.length <= 4) {
          const sp = annexFillItemSpan(p);
          if (sp) out.push({ s: p.slice(sp[0], sp[1]), at: at[i] + parts[k - 1][0] + sp[0], end: at[i] + parts[k - 1][0] + sp[1] });
        }
      }
    });
    return out;
  }
  // 문장 안에서 읽은 자리(spots)에 위 두 꼴을 더한다 — 이미 읽은 자리와 겹치면 빼고, 적힌 순으로
  function annexFillWithListed(draft, spots, make) {
    const more = [];
    annexFillListed(draft).forEach(function (x) {                                             // 목록 항목이면서 어순 꼴인 것처럼 겹치면 하나만
      if (spots.concat(more).some(function (q) { return q.at < x.end && x.at < q.end; })) return;
      const y = make(x);
      if (y) more.push(y);
    });
    return more.length ? spots.concat(more).sort(function (a, b) { return a.at - b.at; }) : spots;
  }
  // 초안에서 못 찾았다고 적은 문장 → [{ s, at, end, kind('neg'|'learn'), nos }] 적힌 순. 줄 단위, 줄 안은 「. 」(마침표 + 공백) 단위. 제목 아래 목록·되짚은 문장은 annexFillListed.
  function annexFillSpots(draft) {
    const a = String(draft || ''), out = [];
    let off = 0;
    a.split('\n').forEach(function (line) {
      const parts = [];
      let start = 0, m;
      const re = /[.。](?=\s)/g;
      while ((m = re.exec(line))) { parts.push([start, m.index + 1]); start = m.index + 1; }
      if (start < line.length) parts.push([start, line.length]);
      parts.forEach(function (p) {
        const s = line.slice(p[0], p[1]);
        if (s.indexOf('별표') === -1) return;
        const kind = ANNEX_FILL_NEG_RE.test(s) ? 'neg' : ANNEX_FILL_LEARN_RE.test(s) ? 'learn' : null;
        if (!kind) return;
        const nos = annexFillTold(s);
        if (nos.length) out.push({ s: s, at: off + p[0], end: off + p[1], kind: kind, nos: nos });
      });
      off += line.length + 1;
    });
    return annexFillWithListed(draft, out, function (x) { const nos = annexFillTold(x.s); return nos.length ? { s: x.s, at: x.at, end: x.end, kind: 'neg', nos: nos } : null; });
  }
  // 그 문장들의 번호(적힌 순·겹침 없음, maxNos개까지)
  function annexFillNos(spots) {
    const nos = [];
    (spots || []).forEach(function (sp) { sp.nos.forEach(function (no) { if (nos.indexOf(no) === -1 && nos.length < ANNEX_FILL_OPTS.maxNos) nos.push(no); }); });
    return nos;
  }
  function annexFillNorm(x) { return String(x || '').replace(/[\s·ㆍ]/g, ''); }
  // 번호마다 풀기 → [{ no, how, cands, pick(법령군|null), doc(문서명|null), why }] 적힌 순. 모델·DB에 닿지 않는다.
  // rowsByNo = {no: [{doc_name, article_no}]}(그 번호 별표를 가진 현행·공개 문서 — fetchAnnexNoRows), loaded = 모델이 본 조각(근거·덧붙인 조문·역참조·별표 …).
  // how = name(① 문장에 적힌·이어받은 법령 이름) · cite(② 실린 조문이 가리킴) · law(③ 실린 법령) · why(못 고른 까닭) = kb(후보 없음) · many(여럿).
  // 후보는 이미 다 실린 별표를 빼기 **전에** 센다(사내와 같음 — 맞는 별표가 이미 실렸을 때 같은 번호의 다른 법령 별표를 고르지 않게). 「이미 다 실림」은 호출측이
  // 조각을 받은 뒤 annexFillState로 가른다.
  function annexFillResolve(draft, spots, rowsByNo, loaded) {
    const CV = root.CiteVerify;
    const nos = annexFillNos(spots);
    if (!nos.length || !CV) return [];
    const famsOf = {}, docOf = {};
    nos.forEach(function (no) {
      const fams = [], d = {}, prefix = '별표 ' + no + '(';
      ((rowsByNo || {})[no] || []).forEach(function (r) {
        if (!r || FILE_DOC_RE.test(r.doc_name || '') || String(r.article_no || '').indexOf(prefix) !== 0) return;
        const f = famOf(r.doc_name);
        if (!f) return;
        if (fams.indexOf(f) === -1) fams.push(f);
        if (!d[f] || r.doc_name > d[f]) d[f] = r.doc_name;
      });
      famsOf[no] = fams; docOf[no] = d;
    });
    // ① 이름 — 질문이 지목한 별표(#335)와 같은 읽기(namedAnnexRefs·pickNamedAnnexes)를 답 글 전체에 돌리고, 못 찾음 문장 안의 언급만 쓴다(앞 글의 법령을 이어받는다)
    const named = {};
    const spans = (spots || []).map(function (sp) { return [sp.at, sp.end]; });
    namedAnnexRefs(draft).forEach(function (ref) {
      if (nos.indexOf(ref.no) === -1 || !spans.some(function (sp) { return ref.pos >= sp[0] && ref.pos < sp[1]; })) return;
      pickNamedAnnexes([ref], rowsByNo).forEach(function (x) {
        const f = famOf(x.doc_name);
        (named[ref.no] = named[ref.no] || []).indexOf(f) === -1 && named[ref.no].push(f);
      });
    });
    // ②·③ 재료 — 실린 법령군(첫 등장 순)과 실린 조문이 가리키는 별표
    const loadedFams = [], pointed = {};
    (loaded || []).forEach(function (c) {
      if (!c || !c.doc_name || FILE_DOC_RE.test(c.doc_name)) return;
      const f = famOf(c.doc_name);
      if (f && loadedFams.indexOf(f) === -1) loadedFams.push(f);
    });
    const point = function (no, f) { (pointed[no] = pointed[no] || []).indexOf(f) === -1 && pointed[no].push(f); };
    (loaded || []).forEach(function (c) {
      if (!c || !c.doc_name || FILE_DOC_RE.test(c.doc_name) || isYakDoc(c.doc_name) || /^(별표|별지)/.test(c.article_no || '')) return;
      const text = String(c.content || '');
      const re = new RegExp(ANNEX_IN_TEXT_RE.source, 'g');
      let m;
      while ((m = re.exec(text))) {
        const no = m[2];
        if (nos.indexOf(no) === -1) continue;
        const have = famsOf[no];
        if (m[1]) {                                             // 「다른 법령」 별표 N → 그 법령(띄어쓰기·가운뎃점은 떼고 맞춘다)
          const nm = /「([^」]+)」/.exec(m[1]);
          const n = annexFillNorm(nm && nm[1]);
          const f = n ? have.find(function (x) { return annexFillNorm(x) === n; }) : null;
          if (f) point(no, f);
          continue;
        }
        const gw = annexGradeWord(text, m.index, c.doc_name);
        if (gw) {                                               // 급이 다른 「영/규칙/법 별표 N」 → 모법의 시행령·시행규칙·모법
          const base = annexParentBase(c.doc_name, null);
          if (base) { const t = annexParentTarget(base, gw.grade); if (have.indexOf(t) !== -1) point(no, t); }
          else if (gw.grade !== '법') {                         // 모법을 모르는 고시 — 실린 시행령(시행규칙) 가운데 그 번호를 가진 것
            const tail = gw.grade === '영' ? '시행령' : '시행규칙';
            loadedFams.forEach(function (f) { if (/\s시행(?:령|규칙)$/.test(f) && f.slice(-tail.length) === tail && have.indexOf(f) !== -1) point(no, f); });
          }
          continue;
        }
        const own = famOf(c.doc_name);                           // 자기 문서의 별표
        if (have.indexOf(own) !== -1) point(no, own);
      }
    });
    return nos.map(function (no) {
      const have = famsOf[no];
      let cs = [], how = null;
      if (named[no] && named[no].length) { cs = named[no]; how = 'name'; }
      else if (pointed[no] && pointed[no].length) { cs = pointed[no]; how = 'cite'; }
      else { cs = loadedFams.filter(function (f) { return have.indexOf(f) !== -1; }); how = cs.length ? 'law' : null; }
      const r = { no: no, how: how, cands: cs.slice(), pick: null, doc: null, why: null };
      if (!cs.length) r.why = 'kb';
      else if (cs.length > 1) r.why = 'many';
      else { r.pick = cs[0]; r.doc = docOf[no][cs[0]] || null; if (!r.doc) { r.pick = null; r.why = 'kb'; } }
      return r;
    });
  }
  // 「이미 실렸나」 — 별표 조각 글이 지시문(prompt)에 모두 들었으면 full, 일부면 part, 하나도 없으면 null(빈 조각은 안 센다). 사내 prompt_state와 같음.
  function annexFillState(rows, prompt) {
    const text = String(prompt || '');
    const parts = (rows || []).map(function (r) { return String((r && r.content) || '').trim(); }).filter(Boolean);
    if (!parts.length) return 'full';
    const n = parts.filter(function (p) { return text.indexOf(p) !== -1; }).length;
    return n === parts.length ? 'full' : n ? 'part' : null;
  }
  // 고른 별표 → 실을 항목 { fam, no, doc, title, rows, body, state, how, label, text } — label = 별표 배지·인용 대조 별표 목록 꼴(「<법령> 별표 N」, annexBlock source와 같음)
  function annexFillItem(r) {
    const rows = (r.rows || []).slice().sort(function (a, b) { return (a.chunk_index || 0) - (b.chunk_index || 0); });
    const title = (rows[0] && rows[0].article_no) || ('별표 ' + r.no);
    const body = rows.map(function (c) { return c.content || ''; }).join('\n');
    return { fam: r.pick, no: r.no, doc: r.doc, title: title, rows: rows, body: body, state: r.state, how: r.how,
      label: famOf(r.doc) + ' ' + title.split('(')[0].trim(),
      text: '[' + r.doc + ' ' + title + ']' + (r.state === 'part' ? ANNEX_FILL_PART_NOTE : '') + '\n' + body };
  }
  function annexFillBlock(items) {
    return items && items.length ? ANNEX_FILL_HEAD + items.map(function (x) { return x.text; }).join(ANNEX_FILL_SEP) : '';
  }
  // 하나로 정해진 별표를 적힌 순으로 상한 안까지 → { items, drop }. 상한 = maxChars·(promptCap − 기본 지시문 길이) 가운데 작은 쪽. 한 별표가 안 들면 건너뛰고 다음을 본다.
  function annexFillFit(resolved, baseChars) {
    const room = Math.min(ANNEX_FILL_OPTS.maxChars, ANNEX_FILL_OPTS.promptCap - (baseChars || 0));
    const items = [], drop = [];
    (resolved || []).forEach(function (r) {
      if (!r.pick || !r.rows || !r.rows.length || r.state === 'full') return;
      const x = annexFillItem(r);
      (annexFillBlock(items.concat([x])).length <= room ? items : drop).push(x);
    });
    return { items: items, drop: drop };
  }
  // 인용 대조 조각 — 별표 하나를 한 조각으로(annexWholeChunk와 같은 꼴, id = 첫 조각)
  function annexFillChunks(items) {
    return (items || []).map(function (x) { return { id: x.rows[0].id, doc_name: x.doc, article_no: x.title, content: x.body }; });
  }
  // search_meta 한 행 — 못 찾음 문장이 있을 때만(없으면 행이 없다). 답 글·질문은 넣지 않는다. 결과(outcome)는 호출측이 채운다:
  // swap(두 번째 답으로 바꿈) · draft:<까닭>(초안 그대로 — none 고른 별표 없음, cut 초안 잘림, late 시간 부족, fail 호출 실패, short 짧은 답, ans_cut 두 번째 답 잘림)
  function annexFillMeta(resolved, fit, ms) {
    const row = { fn: 'annex_fill', ms: ms || 0, rows: fit ? fit.items.length : 0, error: null,
      nos: (resolved || []).map(function (r) { return r.no; }),
      res: (resolved || []).map(function (r) { const o = { no: r.no, how: r.how, n: r.cands.length }; if (r.why) o.why = r.why; return o; }) };
    if (fit) {
      row.items = fit.items.map(function (x) { return x.fam + '|별표 ' + x.no + (x.state === 'part' ? '(일부만 실렸던 것)' : ''); });
      row.chars = annexFillBlock(fit.items).length;
      if (fit.drop.length) row.drop = fit.drop.map(function (x) { return x.fam + '|별표 ' + x.no + ' ' + x.text.length + '자'; });
    }
    return row;
  }
  // 한 번에 — 초안 → { items, text(가변부 끝에 붙일 구역 글), chunks(인용 대조 조각), ids(조각 id 전부), labels(별표 배지·대조 목록), meta(search_meta 행 | null) }.
  // ctx = { loaded: 모델이 본 조각, prompt: 첫 답 지시문 전체 글(고정부+가변부) }, fns = { noRows(no) → [{doc_name, article_no}], rows(doc_name, no) → 그 별표 조각 전부 }.
  // 끄거나 못 찾음 문장이 없으면 meta null(DB 왕복 0). 조회 실패는 그 번호·별표만 빼고 간다(아무것도 못 고르면 items 빈 배열).
  // 2단계(#354): 반환에 shown(진행 줄·접힘 머리 이름 — 마저 싣기 빼고, 조문도) · kind(annexFillKind) · artDocs(실은 조문의 문서명 — 출처 목록) · keep(가변부 끝에 붙일 원고,
  // keepDraft가 꺼지면 '')이 더 붙는다. labels는 별표만(인용 대조 별표 목록·별표 배지). articles·keepDraft·completePart가 모두 false면 1단계 그대로.
  // fns에 keyRows(key) → [{doc_name, article_no}](fetchArticleKeyRows)·artRows(doc_name, key) → 그 조 조각(fetchArticleChunks)이 더 쓰인다(2단계에서만).
  async function fetchAnnexFill(draft, ctx, fns) {
    const O = ANNEX_FILL_OPTS;
    if (O.on && (O.articles || O.keepDraft || O.completePart)) return fetchAnnexFill2(draft, ctx, fns);
    const empty = { items: [], text: '', chunks: [], ids: [], labels: [], shown: [], kind: '별표', artDocs: [], keep: '', meta: null };
    if (!ANNEX_FILL_OPTS.on) return empty;
    const t0 = Date.now();
    const spots = annexFillSpots(draft);
    const nos = annexFillNos(spots);
    if (!nos.length) return empty;
    ctx = ctx || {};
    const rowsList = await Promise.all(nos.map(function (no) {
      return Promise.resolve().then(function () { return fns.noRows(no); }).then(function (r) { return r || []; }, function () { return []; });
    }));
    const rowsByNo = {};
    nos.forEach(function (no, i) { rowsByNo[no] = rowsList[i]; });
    const resolved = annexFillResolve(draft, spots, rowsByNo, ctx.loaded || []);
    await Promise.all(resolved.map(function (r) {
      if (!r.pick) return null;
      return Promise.resolve().then(function () { return fns.rows(r.doc, r.no); }).then(function (rows) {
        r.rows = (rows || []).slice().sort(function (a, b) { return (a.chunk_index || 0) - (b.chunk_index || 0); });
      }, function () { r.rows = []; }).then(function () {
        if (!r.rows.length) { r.why = 'kb'; return; }
        r.state = annexFillState(r.rows, ctx.prompt);
        if (r.state === 'full') r.why = 'full';
      });
    }));
    const fit = annexFillFit(resolved, String(ctx.prompt || '').length);
    const ids = [];
    fit.items.forEach(function (x) { x.rows.forEach(function (c) { if (typeof c.id === 'number' && ids.indexOf(c.id) === -1) ids.push(c.id); }); });
    const labels = [];
    fit.items.forEach(function (x) { if (labels.indexOf(x.label) === -1) labels.push(x.label); });
    const meta = annexFillMeta(resolved, fit, Date.now() - t0);
    meta.outcome = fit.items.length ? null : 'draft:none';
    return { items: fit.items, text: annexFillBlock(fit.items), chunks: annexFillChunks(fit.items), ids: ids, labels: labels, shown: labels.slice(), kind: '별표', artDocs: [], keep: '', meta: meta };
  }
  async function fetchAnnexFill2(draft, ctx, fns) {
    const O = ANNEX_FILL_OPTS, CV = root.CiteVerify, t0 = Date.now();
    const empty = { items: [], text: '', chunks: [], ids: [], labels: [], shown: [], kind: '별표', artDocs: [], keep: '', meta: null };
    ctx = ctx || {};
    const spots = annexFillSpots(draft), nos = annexFillNos(spots);
    const ms = CV ? annexFillMentions(draft) : [];
    let artRefs = [];
    if (O.articles && CV && fns.keyRows && fns.artRows) {
      const sp = annexFillArtSpots(draft);
      artRefs = ms.filter(function (x) { return x.kind === 'art' && x.je && sp.some(function (q) { return x.pos >= q.at && x.pos < q.end; }); });
    }
    const keys = [];
    artRefs.forEach(function (x) { if (keys.indexOf(x.key) === -1 && keys.length < O.maxArts) keys.push(x.key); });
    if (!nos.length && !keys.length) return empty;
    const memo = {};
    const once = function (k, f) { if (!memo[k]) memo[k] = Promise.resolve().then(f).then(function (r) { return r || []; }, function () { return []; }); return memo[k]; };
    const noRows = function (no) { return once('n|' + no, function () { return fns.noRows(no); }); };
    const keyRows = function (k) { return once('k|' + k, function () { return fns.keyRows(k); }); };
    const sorted = function (rows) { return (rows || []).slice().sort(function (a, b) { return (a.chunk_index || 0) - (b.chunk_index || 0); }); };
    const artRows = function (doc, key) {
      return once('a|' + doc + '|' + key, function () { return fns.artRows(doc, key); }).then(function (rows) { return sorted(rows.filter(function (c) { return CV.articleKey(c.article_no) === key; })); });
    };
    const annexRows = function (doc, no) { return once('x|' + doc + '|' + no, function () { return fns.rows(doc, no); }).then(sorted); };
    // ① 못 찾은 별표 — 1단계와 같은 풀기
    const rowsList = await Promise.all(nos.map(noRows));
    const rowsByNo = {};
    nos.forEach(function (no, i) { rowsByNo[no] = rowsList[i]; });
    const resolved = annexFillResolve(draft, spots, rowsByNo, ctx.loaded || []);
    await Promise.all(resolved.map(function (r) {
      if (!r.pick) return null;
      return annexRows(r.doc, r.no).then(function (rows) {
        r.rows = rows;
        if (!r.rows.length) { r.why = 'kb'; return; }
        r.state = annexFillState(r.rows, ctx.prompt);
        if (r.state === 'full') r.why = 'full';
      });
    }));
    // ② 못 찾은 조문
    const krows = await Promise.all(keys.map(keyRows));
    const rowsByKey = {};
    keys.forEach(function (k, i) { rowsByKey[k] = krows[i]; });
    const af = annexFillArtFams(keys, rowsByKey);
    const arts = [], seenArt = {};
    artRefs.forEach(function (x) {
      if (keys.indexOf(x.key) === -1) return;
      let p = annexFillPick(x, af.famsOf[x.key] || [], af.all, false);
      if (!p.fam && O.listed) {                                  // 이어받은 법령에 그 번호가 없다(앞에 전기통신사업법이 나온 뒤의 「시행령 제115조」) → 초안이 같은 번호를 이름째 적은 곳이 모두 한 법령이면 그 법령(#354-보론)
        const fs2 = [];
        ms.forEach(function (y) {
          if (y.kind !== 'art' || y.key !== x.key || !y.info || !y.info.candidates || y.info.weak) return;
          const q = annexFillPick(y, af.famsOf[x.key] || [], af.all, false);
          if (q.fam && fs2.indexOf(q.fam) === -1) fs2.push(q.fam);
        });
        if (fs2.length === 1) p = { fam: fs2[0], why: null };
      }
      const r = { key: x.key, fam: p.fam, doc: p.fam ? af.docOf[p.fam + '|' + x.key] : null, rows: [], state: null, why: p.why, pick: null };
      if (p.fam) { if (seenArt[r.doc + '|' + x.key]) return; seenArt[r.doc + '|' + x.key] = 1; }
      arts.push(r);
    });
    await Promise.all(arts.map(function (r) {
      if (!r.fam) return null;
      return artRows(r.doc, r.key).then(function (rows) {
        if (!rows.length) { r.why = 'kb'; return; }
        const st = annexFillState(rows, ctx.prompt);
        if (st === 'full') { r.why = 'full'; return; }
        r.pick = r.fam; r.state = st; r.rows = rows;
      });
    }));
    // 넣기 — 못 찾은 조문 → 못 찾은 별표 → 가리킨 별표 → 마저(상한을 함께, 모자라면 뒤에서부터 빠진다)
    const keep = O.keepDraft ? annexFillKeepBlock(draft) : '';
    const room = Math.min(O.maxChars, O.promptCap - (String(ctx.prompt || '').length + keep.length));
    const items = [], drop = [], follow = [], part = [];
    const put = function (x) {
      if (x.kind === 'art' && items.filter(function (y) { return y.kind === 'art'; }).length >= O.maxArts) { drop.push(x); return false; }
      if (annexFillBlock2(items.concat([x])).length <= room) { items.push(x); return true; }
      drop.push(x); return false;
    };
    arts.forEach(function (r) { if (r.pick) put(annexFillArtItem(r, 'told')); });
    resolved.forEach(function (r) { if (r.pick && r.rows && r.rows.length && r.state !== 'full') put(annexFillAnnexItem(r.pick, r.no, r.doc, r.rows, r.state, r.how, 'told')); });
    if (items.length) {
      const taken = {};
      items.concat(drop).forEach(function (x) { taken[x.kind === 'art' ? 'a|' + x.doc + '|' + x.key : 'x|' + x.fam + '|' + x.no] = 1; });   // 상한에 걸려 빠진 것도 다시 보지 않는다
      const loadedFams = [];
      (ctx.loaded || []).forEach(function (c) { const f = c && c.doc_name && !FILE_DOC_RE.test(c.doc_name) ? famOf(c.doc_name) : null; if (f && loadedFams.indexOf(f) === -1) loadedFams.push(f); });
      // 한 걸음 더
      for (const x of items.filter(function (y) { return y.kind === 'art'; })) {
        const no = annexFillFollowNo(x);
        if (!no) continue;
        const have = annexFillNoFams(no, await noRows(no));
        const f = annexFillFollowFam(x, no, have.fams, loadedFams);
        if (!f || taken['x|' + f + '|' + no]) continue;
        taken['x|' + f + '|' + no] = 1;
        const rows = await annexRows(have.docOf[f], no);
        const st = rows.length ? annexFillState(rows, ctx.prompt) : 'full';
        if (st === 'full') continue;
        const y = annexFillAnnexItem(f, no, have.docOf[f], rows, st, 'follow', 'follow');
        if (put(y)) follow.push(y);
      }
      // 마저 — 초안의 이름 붙은 조문·별표(서로 다른 것 partScan개) 가운데 일부만 실린 것(partMax개)
      if (O.completePart) {
        const seen = [];
        ms.forEach(function (x) { const k = x.kind === 'art' ? 'a|' + x.key : 'x|' + x.no; if (seen.indexOf(k) === -1 && seen.length < O.partScan) seen.push(k); });
        const pk = [], pn = [];
        ms.forEach(function (x) {
          if (x.kind === 'art' && seen.indexOf('a|' + x.key) !== -1 && pk.indexOf(x.key) === -1) pk.push(x.key);
          if (x.kind === 'annex' && seen.indexOf('x|' + x.no) !== -1 && pn.indexOf(x.no) === -1) pn.push(x.no);
        });
        const pkr = await Promise.all(pk.map(keyRows)), pnr = await Promise.all(pn.map(noRows));
        const byKey = {}, byNo = {};
        pk.forEach(function (k, i) { byKey[k] = pkr[i]; });
        pn.forEach(function (no, i) { byNo[no] = annexFillNoFams(no, pnr[i]); });
        const af2 = annexFillArtFams(pk, byKey);
        const cands = [], done = {};
        for (const x of ms) {
          if (cands.length >= O.partMax) break;
          if (x.kind === 'art') {
            if (seen.indexOf('a|' + x.key) === -1) continue;
            const p = annexFillPick(x, af2.famsOf[x.key] || [], af2.all, true);
            if (!p.fam) continue;
            const doc = af2.docOf[p.fam + '|' + x.key], k = 'a|' + doc + '|' + x.key;
            if (done[k] || taken[k]) continue;
            done[k] = 1;
            const rows = await artRows(doc, x.key);
            if (rows.length && annexFillState(rows, ctx.prompt) === 'part') cands.push(annexFillArtItem({ key: x.key, fam: p.fam, doc: doc, rows: rows, state: 'part' }, 'part'));
          } else {
            if (seen.indexOf('x|' + x.no) === -1) continue;
            const h = byNo[x.no];
            const p = annexFillPick(x, h.fams, h.fams, true);
            if (!p.fam) continue;
            const k = 'x|' + p.fam + '|' + x.no;
            if (done[k] || taken[k]) continue;
            done[k] = 1;
            const rows = await annexRows(h.docOf[p.fam], x.no);
            if (rows.length && annexFillState(rows, ctx.prompt) === 'part') cands.push(annexFillAnnexItem(p.fam, x.no, h.docOf[p.fam], rows, 'part', 'part', 'part'));
          }
        }
        cands.forEach(function (y) { if (put(y)) part.push(y); });
      }
    }
    const ids = [], labels = [], shown = [], artDocs = [];
    items.forEach(function (x) {
      x.rows.forEach(function (c) { if (typeof c.id === 'number' && ids.indexOf(c.id) === -1) ids.push(c.id); });
      if (x.kind !== 'art' && labels.indexOf(x.label) === -1) labels.push(x.label);
      if (x.src !== 'part' && shown.indexOf(x.label) === -1) shown.push(x.label);
      if (x.kind === 'art' && artDocs.indexOf(x.doc) === -1) artDocs.push(x.doc);
    });
    const main = items.filter(function (x) { return x.src !== 'part'; });
    const meta = annexFillMeta(resolved, null, Date.now() - t0);
    meta.rows = items.length;
    meta.v2 = true;
    meta.arts = arts.map(function (r) { const o = { key: r.key }; if (r.why) o.why = r.why; return o; });
    if (items.length || drop.length) {
      meta.items = main.map(function (x) { return annexFillName(x) + (x.state === 'part' ? '(일부만 실렸던 것)' : ''); });
      meta.chars = annexFillBlock2(items).length;
    }
    if (drop.length) meta.drop = drop.map(function (x) { return annexFillName(x) + ' ' + x.text.length + '자'; });
    if (follow.length) meta.follow = follow.map(annexFillName);
    if (part.length) {
      meta.part = part.map(function (x) { return annexFillName(x) + ' ' + x.text.length + '자'; });
      meta.partChars = part.reduce(function (a, x) { return a + x.text.length; }, 0);
    }
    meta.outcome = items.length ? null : 'draft:none';
    return { items: items, text: annexFillBlock2(items), chunks: annexFillChunks(items), ids: ids, labels: labels, shown: shown, kind: annexFillKind(items), artDocs: artDocs,
      keep: items.length ? keep : '', meta: meta };
  }
  // 두 번째 답을 쓰는 동안 보일 한 줄(대시보드) — 이름은 둘까지, 나머지는 「외 N」. kind = 걸린 것(annexFillKind — 없으면 「별표」, 종전 글귀)
  function annexFillBanner(labels, kind) {
    const ls = labels || [], k = kind || '별표';
    return '⏳ 못 찾은 ' + k + '(' + ls.slice(0, 2).join(', ') + (ls.length > 2 ? ' 외 ' + (ls.length - 2) : '') + ')' + (k === '조문' ? '을' : '를') + ' 넣어 답을 다시 쓰는 중…';
  }
  // ── 2단계(#354, 2026-12-17 — ANNEX_FILL_OPTS articles·keepDraft·completePart, 사내 advise_annex_fill.py 「2단계」와 같은 규칙·같은 문구) ──
  // 조문: 못 찾음 말·모델 꼬리표·「[요약 문서 기반 …]」이 같은 문장에 있는 「제N조(의M)」(항·호는 조로)을 법령 이름이 붙은 것만 KB 현행·공개 조문 하나로 푼다
  //   (이름 규칙은 별표 ①과 같고, 사외는 답 글 전체에서 이어받는다 — 1단계 ⓑ와 같은 까닭). 이미 다 실린 조문은 빼고, 일부만 실렸으면 전부. 조문은 maxArts개까지.
  //   「[요약 문서 기반]」 조문도 읽는다(12-17 무료 재연: 사외 답 146건에서 걸리는 답 25 → 28, 전체의 19 % — 기준 25 % 안).
  // 한 걸음: 채운 조문이 가리키는 별표가 정확히 하나면 그 별표도(시행령 제115조 → 별표 17). 조문 글 속 「별표 N」이 둘 이상이면 안 따라간다. 더 깊이는 안 간다.
  // 마저: 위 조문·별표가 하나라도 실릴 때만, 초안이 이름과 함께 적은 조문·별표 가운데 지시문에 일부 조각만 실린 것을 전부. 번호만 적힌 것은 이어받은 법령 자신이
  //   그 번호를 가질 때만(narrow). 순서 = 못 찾은 조문 → 못 찾은 별표 → 가리킨 별표 → 마저(초안 순), 상한 32,000자·180,000자(처음 답 원고 포함)를 함께 쓴다.
  // 원고: 처음 답 전문을 가변부 끝에 「고쳐 쓸 원고」로 — 근거가 아니라 고칠 글(못 찾은 자리는 채우고, 어긋나면 고치고, 나머지는 빼지 말고, 과정은 쓰지 않는다).
  // 사내와 다른 점(의도): 이름은 답 글 전체에서 이어받는다(사내는 끝줄만) · 한 걸음의 「영 별표 N」은 위임 표를 읽지 않는다(1단계 ②와 같음).
  const ANNEX_FILL_SUMM_RE = /\[요약 문서 기반[^\]]*\]/;
  const ANNEX_FILL_ART_HEAD = '\n\n---\n\n[함께 확인할 조문·별표 원문]\n' +
    '질문과 관련된 조문·별표 가운데 위 자료에 실리지 않았거나 일부만 실린 것을 전부 싣습니다. **금액·기준·요율·인원 같은 숫자는 조문이 아니라 별표가 정본**이므로 ' +
    '별표에서 인용하세요. 단, 질문이 묻는 항목이 여기 실은 원문에 없으면 없다고 답하고 임의로 유추하지 마세요.\n\n';
  const ANNEX_FILL_ART_PART_NOTE = '\n※ 위 자료에는 이 조문의 일부 조각만 실렸습니다 — 여기 실은 전부를 기준으로 보세요.';
  const ANNEX_FILL_KEEP_HEAD = '\n\n---\n\n[고쳐 쓸 원고 — 같은 질문에 먼저 쓴 답]\n' +
    '아래 원고는 근거가 아니라 고쳐 쓸 글입니다. 근거는 위에 실린 원문뿐입니다. 이 원고를 바탕으로 최종 답을 쓰되 다음을 지키세요.\n' +
    '1. 원고가 못 찾았다·확인하지 못했다고 적은 조문·별표는 위에 새로 실은 원문으로 채우세요.\n' +
    '2. 새로 실은 원문과 어긋나거나 그 원문으로 결론이 달라지는 곳은 원문대로 고치세요. 원고의 틀린 내용을 지키지 마세요.\n' +
    '3. 그 밖의 사실·숫자·조문·단서·예외·인용 표시는 빼지 말고 그대로 두세요.\n' +
    '4. 원고·처음 답·고쳐 쓴 과정은 답에 쓰지 말고, 처음부터 이렇게 쓴 답처럼 쓰세요.\n\n' +
    '<원고>\n';
  const ANNEX_FILL_KEEP_TAIL = '\n</원고>';
  function annexFillKeepBlock(draft) { return ANNEX_FILL_KEEP_HEAD + String(draft || '').trim() + ANNEX_FILL_KEEP_TAIL; }
  // 조문 언급이 든 못 찾음 문장 → [{ at, end, kind('neg'|'learn'|'summ') }] — 나누기는 annexFillSpots와 같다
  function annexFillArtSpots(draft) {
    const out = [];
    let off = 0;
    String(draft || '').split('\n').forEach(function (line) {
      const parts = [];
      let start = 0, m;
      const re = /[.。](?=\s)/g;
      while ((m = re.exec(line))) { parts.push([start, m.index + 1]); start = m.index + 1; }
      if (start < line.length) parts.push([start, line.length]);
      parts.forEach(function (p) {
        const t = line.slice(p[0], p[1]);
        if (!/제\s?\d+\s?조/.test(t)) return;
        const kind = ANNEX_FILL_NEG_RE.test(t) ? 'neg' : ANNEX_FILL_LEARN_RE.test(t) ? 'learn' : ANNEX_FILL_SUMM_RE.test(t) ? 'summ' : null;
        if (kind) out.push({ at: off + p[0], end: off + p[1], kind: kind });
      });
      off += line.length + 1;
    });
    return annexFillWithListed(draft, out, function (x) { return /제\s?\d+\s?조/.test(x.s) ? { at: x.at, end: x.end, kind: 'neg' } : null; });
  }
  // 글 속 법령 이름이 붙은 조문·별표 언급 → [{ kind('art'|'annex'), key|no, info, ctx, pos, je }] 등장 순 — 이름 규칙은 namedArticleRefs·namedAnnexRefs와 같다
  // (이어받을 법령은 조·별표 언급 모두가 세운다 — namedAnnexRefs와 같음). 사내 mentions와 같은 함수.
  function annexFillMentions(text) {
    const CV = root.CiteVerify;
    if (!CV) return [];
    const s = String(text || ''), ev = [];
    let m;
    const reA = new RegExp(NAMED_ART_RE.source, 'g'), reX = new RegExp(NAMED_ANNEX_RE.source, 'g');
    while ((m = reA.exec(s))) ev.push({ pos: m.index, m: m, kind: 'art' });
    while ((m = reX.exec(s))) ev.push({ pos: m.index, m: m, kind: 'annex' });
    ev.sort(function (a, b) { return a.pos - b.pos; });
    const out = [];
    let last = null;
    ev.forEach(function (e) {
      const info = CV.lawNameBefore(s.slice(0, e.pos)), mm = e.m;
      const namedNow = info && info.candidates && !info.weak ? info : null;
      if (e.kind === 'art') {
        const no = mm[1] || mm[3], sub = mm[2] || mm[4];
        if ((info && !info.weak) || (mm[1] && (info || last))) out.push({ kind: 'art', key: no + '조' + (sub ? '의' + sub : ''), info: info, ctx: last, pos: e.pos, je: !!mm[1] });
      } else if (info || last) out.push({ kind: 'annex', no: mm[1].replace(/\s+/g, ''), info: info, ctx: last, pos: e.pos });
      if (namedNow) last = namedNow;
    });
    return out;
  }
  // 언급 하나 → { fam | null, why } — 범위 안 첫 법령군(pickNamedArticles와 같음). narrow = 번호만 적힌 언급은 이어받은 법령 자신이 그 번호를 가질 때만.
  function annexFillPick(ref, fams, universe, narrow) {
    const CV = root.CiteVerify;
    if (!fams || !fams.length) return { fam: null, why: 'kb' };
    const info = ref.info, ctx = ref.ctx;
    if (!info && !ctx) return { fam: null, why: 'noname' };
    if (info && (info.subord || info.inherit) && !(ctx && ctx.candidates)) return { fam: null, why: 'noctx' };
    const u = (universe || []).concat(fams.filter(function (f) { return (universe || []).indexOf(f) === -1; }));
    if (narrow && (!info || info.weak)) {
      const own = ctx && ctx.candidates ? CV.resolveLaw(ctx, u) : null;
      return own && fams.indexOf(own) !== -1 ? { fam: own, why: null } : { fam: null, why: 'bare' };
    }
    const scope = CV.lawScope(info, ctx, u);
    if (!scope) return { fam: null, why: 'unknown' };
    const f = scope.find(function (x) { return fams.indexOf(x) !== -1; });
    return f ? { fam: f, why: null } : { fam: null, why: 'kb' };
  }
  // 조 번호들의 행 → { famsOf: {번호: [법령군]}, docOf: {'법령군|번호': 문서명}, all: [법령군 전부] } — 첨부 파일·이용약관 빼고(같은 이름이 여럿이면 시행일 늦은 쪽)
  function annexFillArtFams(keys, rowsByKey) {
    const CV = root.CiteVerify, famsOf = {}, docOf = {}, all = [];
    (keys || []).forEach(function (k) {
      const fs = famsOf[k] = [];
      ((rowsByKey || {})[k] || []).forEach(function (r) {
        const dn = r && r.doc_name;
        if (!dn || FILE_DOC_RE.test(dn) || CV.articleKey(r.article_no) !== k || isYakDoc(dn)) return;
        const f = CV.docFamily(dn);
        if (!f) return;
        if (fs.indexOf(f) === -1) fs.push(f);
        if (all.indexOf(f) === -1) all.push(f);
        if (!docOf[f + '|' + k] || dn > docOf[f + '|' + k]) docOf[f + '|' + k] = dn;
      });
    });
    return { famsOf: famsOf, docOf: docOf, all: all };
  }
  // 그 번호 별표의 행 → { fams, docOf } (annexFillResolve와 같은 거르기)
  function annexFillNoFams(no, rows) {
    const fams = [], docOf = {}, prefix = '별표 ' + no + '(';
    (rows || []).forEach(function (r) {
      if (!r || FILE_DOC_RE.test(r.doc_name || '') || String(r.article_no || '').indexOf(prefix) !== 0) return;
      const f = famOf(r.doc_name);
      if (!f) return;
      if (fams.indexOf(f) === -1) fams.push(f);
      if (!docOf[f] || r.doc_name > docOf[f]) docOf[f] = r.doc_name;
    });
    return { fams: fams, docOf: docOf };
  }
  // 조문 항목 — annexFillItem과 같은 칸 + kind·key·src(told 못 찾은 조문 · part 일부만 실린 것)
  function annexFillArtItem(r, src) {
    const rows = (r.rows || []).slice().sort(function (a, b) { return (a.chunk_index || 0) - (b.chunk_index || 0); });
    const title = (rows[0] && rows[0].article_no) || r.key;
    const body = rows.map(function (c) { return c.content || ''; }).join('\n');
    const state = src === 'part' ? 'part' : r.state;
    return { kind: 'art', fam: r.fam, key: r.key, no: null, doc: r.doc, title: title, rows: rows, body: body, state: state, how: 'name', src: src,
      label: r.fam + ' 제' + r.key, text: '[' + r.doc + ' ' + title + ']' + (state === 'part' ? ANNEX_FILL_ART_PART_NOTE : '') + '\n' + body };
  }
  function annexFillAnnexItem(fam, no, doc, rows, state, how, src) {
    const x = annexFillItem({ rows: rows, no: no, doc: doc, pick: fam, state: state, how: how });
    x.kind = 'annex'; x.src = src;
    return x;
  }
  // 2단계 구역 글 — 조문이 하나라도 있으면 「조문·별표」 머리, 별표뿐이면 1단계 머리 그대로
  function annexFillBlock2(items) {
    if (!items || !items.length) return '';
    return (items.some(function (x) { return x.kind === 'art'; }) ? ANNEX_FILL_ART_HEAD : ANNEX_FILL_HEAD) + items.map(function (x) { return x.text; }).join(ANNEX_FILL_SEP);
  }
  // 걸린 것의 이름 — 조문·별표·조문·별표(마저 싣기는 세지 않는다)
  function annexFillKind(items) {
    let a = false, x = false;
    (items || []).forEach(function (it) { if (it.src === 'part') return; if (it.kind === 'art') a = true; else x = true; });
    return a && x ? '조문·별표' : a ? '조문' : '별표';
  }
  function annexFillName(x) { return x.fam + (x.kind === 'art' ? '|제' + x.key : '|별표 ' + x.no); }
  // 채운 조문이 가리키는 별표 번호 — 조문 글 속 「별표 N」(「」 이름이 붙으면 그 이름째)이 정확히 하나일 때만, 아니면 null
  function annexFillFollowNo(item) {
    const raw = [];
    (item.rows || []).forEach(function (c) {
      const re = new RegExp(ANNEX_IN_TEXT_RE.source, 'g');
      let m;
      while ((m = re.exec(String(c.content || '')))) {
        const nm = /「([^」]+)」/.exec(m[1] || '');
        const k = annexFillNorm(nm && nm[1]) + '|' + m[2];
        if (raw.indexOf(k) === -1) raw.push(k);
      }
    });
    return raw.length === 1 ? raw[0].split('|')[1] : null;
  }
  // 그 번호 별표의 법령군 — 1단계 ②(실린 조문이 가리킴)와 같은 규칙, 하나일 때만
  function annexFillFollowFam(item, no, have, loadedFams) {
    const fs = [];
    const add = function (f) { if (f && fs.indexOf(f) === -1) fs.push(f); };
    (item.rows || []).forEach(function (c) {
      const text = String(c.content || '');
      const re = new RegExp(ANNEX_IN_TEXT_RE.source, 'g');
      let m;
      while ((m = re.exec(text))) {
        if (m[2] !== no) continue;
        if (m[1]) { const nm = /「([^」]+)」/.exec(m[1]); const n = annexFillNorm(nm && nm[1]); add(n ? have.find(function (x) { return annexFillNorm(x) === n; }) : null); continue; }
        const gw = annexGradeWord(text, m.index, item.doc);
        if (gw) {
          const base = annexParentBase(item.doc, null);
          if (base) { const t = annexParentTarget(base, gw.grade); if (have.indexOf(t) !== -1) add(t); }
          else if (gw.grade !== '법') {
            const tail = gw.grade === '영' ? '시행령' : '시행규칙';
            (loadedFams || []).forEach(function (f) { if (/\s시행(?:령|규칙)$/.test(f) && f.slice(-tail.length) === tail && have.indexOf(f) !== -1) add(f); });
          }
          continue;
        }
        const own = famOf(item.doc);
        if (have.indexOf(own) !== -1) add(own);
      }
    });
    return fs.length === 1 ? fs[0] : null;
  }
  // 처음 답 지키기 측정 — 처음 답의 단위 붙은 숫자와 조문·별표 번호 가운데 새 답에 없는 것(쉼표·띄어쓰기 무시). 표기만 바뀐 것도 빠진 것으로 센다 — 건수만 남긴다.
  // 뒤보기(?<!)는 쓰지 않는다(옛 Safari에서 파일 전체가 안 읽힌다, #290) — 숫자 바로 앞 글자가 [0-9.,]인 일치는 annexFillLossTokens가 버리고
  // 한 글자 뒤부터 다시 찾는다(사내 _LOSS_NUM_RE의 (?<![0-9.,])와 같은 결과). 앞 글자를 잡는 묶음 (^|[^0-9.,])으로 바꾸면 「10명5일」의 「5일」을 놓친다.
  const ANNEX_FILL_LOSS_NUM_RE = /([0-9]{1,3}(?:,[0-9]{3})+|[0-9]+(?:\.[0-9]+)?)\s?(%p|%|퍼센트|[만억천]\s?원|원|명|인|개월|개|년|월|일|시간|분|초|회|건|배|급|대|곳|㎒|㎓|㎑|MHz|GHz|kHz|Hz|kW|mW|W|dBm|dB|km|m)(?![A-Za-z])/g;
  const ANNEX_FILL_LOSS_REF_RE = /(제\s?[0-9]+\s?조(?:\s?의\s?[0-9]+)?|별표\s?[0-9]+(?:\s?의\s?[0-9]+)?)(?![0-9])/g;
  function annexFillLossTokens(text) {
    const s = String(text || ''), nums = {}, refs = {};
    let m;
    const rn = new RegExp(ANNEX_FILL_LOSS_NUM_RE.source, 'g'), rr = new RegExp(ANNEX_FILL_LOSS_REF_RE.source, 'g');
    while ((m = rn.exec(s))) {
      if (m.index > 0 && /[0-9.,]/.test(s.charAt(m.index - 1))) { rn.lastIndex = m.index + 1; continue; }
      nums[(m[1] + m[2]).replace(/[\s,]/g, '')] = 1;
    }
    while ((m = rr.exec(s))) refs[m[1].replace(/\s/g, '')] = 1;
    return { nums: Object.keys(nums), refs: Object.keys(refs) };
  }
  function annexFillLoss(draft, answer) {
    const d = annexFillLossTokens(draft), a = annexFillLossTokens(answer);
    const miss = function (xs, ys) { return xs.filter(function (x) { return ys.indexOf(x) === -1; }).length; };
    return { num: [miss(d.nums, a.nums), d.nums.length], ref: [miss(d.refs, a.refs), d.refs.length] };
  }
  // 별표 조각 고르기 — 별표 동반(#90, 각 파일의 buildAnnexContext 1단계)과 덧붙이기 별표 칸(annexBlock)이 같이 쓴다(장동선 판정 §4-7, 2026-10-15).
  // 첫 조각(열 이름)은 무조건, 나머지는 질문 키워드(extractKeywords 5개) 적중 수 ↓ → 질문 임베딩 유사도 ↓ → chunk_index ↑ 로 ANNEX_MAX_CHUNKS-1개,
  // 돌려줄 때는 문서 순. 유사도는 행의 similarity 칸(DB 함수 annex_chunks_semantic)이 있을 때만 — 임베딩 실패·RPC 실패로 종전 조회 행이 오면
  // 종전 순서(적중 수 → 번호) 그대로다. 적중 수를 앞에 두는 이유: 숫자 표(대가 산식 등)에선 「재할당」 같은 낱말 적중이 임베딩보다 정확하다.
  // 동점만 뜻으로 가른다 — 종전엔 동점이면 앞 번호라 장동선 /ask(10-14)의 「거짓·과장 모집」 행(시행령 별표 4 조각 274)이 동점 9개 중 7번째로 빠졌다.
  // ⚠️ 조각 수(ANNEX_MAX_CHUNKS)·첫 조각 무조건은 그대로(#283-보론2 ③), 확장어로 세지 않는다(구 꼴이라 274에 든 것 0 — 판정 §4-7).
  function pickAnnexChunks(rows, question) {
    const all = (rows || []).slice().sort(function (a, b) { return (a.chunk_index || 0) - (b.chunk_index || 0); });
    if (!all.length) return [];
    const qWords = extractKeywords(question || '');
    const simOf = function (c) { return typeof c.similarity === 'number' && isFinite(c.similarity) ? c.similarity : -Infinity; };
    const picked = [all[0]];
    all.slice(1).map(function (c) {
      const t = String(c.content || '');
      return { c: c, hit: qWords.reduce(function (a, kw) { return a + (t.indexOf(kw) >= 0 ? 1 : 0); }, 0), sim: simOf(c) };
    }).sort(function (a, b) {
      if (b.hit !== a.hit) return b.hit - a.hit;
      if (b.sim !== a.sim) return b.sim > a.sim ? 1 : -1;
      return (a.c.chunk_index || 0) - (b.c.chunk_index || 0);
    }).slice(0, ANNEX_MAX_CHUNKS - 1).forEach(function (x) { picked.push(x.c); });
    picked.sort(function (a, b) { return (a.chunk_index || 0) - (b.chunk_index || 0); });
    return picked;
  }
  // 별표 한 개의 블록 — 별표 동반(#90)과 같은 꼴: 조각 고르기는 pickAnnexChunks, 문서 순.
  function annexBlock(docName, no, rows, question) {
    const all = (rows || []).slice().sort(function (a, b) { return (a.chunk_index || 0) - (b.chunk_index || 0); });
    if (!all.length) return null;
    const picked = pickAnnexChunks(all, question);
    const title = all[0].article_no || ('별표 ' + no);
    const omitted = all.length - picked.length;
    const content = picked.map(function (c) { return c.content || ''; }).join('\n');
    return { doc_name: docName, no: no, key: '별표' + no, article_no: title, content: content,
      ids: picked.map(function (c) { return c.id; }), cis: picked.map(function (c) { return c.chunk_index; }),   // cis = 회귀 하네스 annexIds용
      source: famOf(docName) + ' ' + title.split('(')[0].trim(),
      text: '[' + docName + ' ' + title + ']' +
        (omitted > 0 ? '\n※ 이 별표는 전체 ' + all.length + '개 조각 중 질문과 가까운 ' + picked.length + '개만 실었습니다. 표의 일부만 보이면 그렇게 밝히세요.' : '') +
        '\n' + content };
  }

  // ── L9 준용 따라가기(#300, 2026-10-13 — 설계 local_docs/준용따라가기_설계_261013.md, Fable 결정 D1~D10·같은 창 구현) ──
  // 본래 근거 조문(위임·공통 인용과 같은 [정밀검색, 상한 구제, RAG] — 덧붙인 조문은 근거가 아니다, 한 걸음) 본문의 **준용 지시문**
  // (「…에 관하여는 제5조부터 제8조까지, 제9조제2항 … 제13조를 준용한다」)이 가리키는 같은 법령의 조를 붙인다. 근거 1곳이어도 — 준용은
  // 「이 조의 사안에 저 조의 규칙을 적용한다」는 유형이 정해진 참조라 아무 「제N조」 언급(L3′가 2곳 조건을 둔 이유)과 다르다.
  // 사내 10-12 자문(「주파수 재할당 신청 절차와 법정 기한」)에서 고시 제17조(준용규정)가 근거였는데 그 대상 5~13조(적격 1개월·선정 6개월·서류 3개월)를
  // 어느 갈래도 안 따라갔다 — L4는 남은 합 6,067 > 6,000이라 앞뒤 모드, L3′는 근거 1곳이라 minBases 미달 + XREF_RE가 범위를 안 펼침.
  // 발동 문턱(D1-b): ⓐ 근거 조 제목(article_no)에 「준용」이면 무조건 ⓑ 아니면 그 지시문 문장에 질문 키워드(applyKeywords)가 하나는 들어야 한다 —
  // 개발 20·V2 20 근거에서 문턱 없이 9+6문항이 걸렸고 그중 무관한 근거의 준용(q06 설비제공 대가 고시 51조 → 41~49조 9개 등) 5+5문항을 문턱이 전부 걸렀다(10-13).
  // 범위(「제N조부터 제M조(까지)」·「내지」)는 정수 번호만 펼친다 — 「제N조의K」는 범위 안에 있어도 세지 않는다(사업법 45조의2~의9 4,600자, 명시된 것만).
  // 항 지정(「제11조제3항」)은 조 단위 앞 chunksPerArticle조각 + 꼬리말 「(제3항)」. 실DB 전수(10-13): 지시문 247(212조), 지시문당 대상 중앙 1·90% 5·최대 34.
  // minHits(#300-보론3, 운영자 결정 10-13): 지시문 문장에 질문 키워드가 min(minHits, 키워드 수)개 이상 — 사내 검증 36문항 중 13개가 붙고 절반이
  // 무관했는데 전부 「신고·승인·요건·보호」 같은 넓은 낱말 하나로 통과한 것(검색이 표류한 근거). 외부 자료에서 걸린 15건 중 1개 적중은 3건뿐이고
  // 그중 하나가 유일한 무관 부착(q08 공사업법 시행령 17조), 사내 사례·q01·n14는 2~3개 적중이라 그대로다. 낱말 목록으로 거르지 않는다(유지 부담).
  const APPLY_OPTS = { on: true, perDirective: 10, max: 10, chunksPerArticle: 2, charsPerArticle: 0, maxChars: 6000, spare: 2, minHits: 2 };
  // 지시문 어미 — 「준용하는/되는 경우를 포함한다」(104건)·「준용하지 아니한다」·「준용되는 「X」 제N조」는 어미가 달라 안 걸린다. 「준용할 수 없다/있다」(3건)만 따로 뺀다.
  const APPLY_DIRECTIVE_RE = /준용(?:한다|하되|하여|할(?!\s*수\s*(?:없|있))|된다|하고|하며|함)/g;
  // 목적어 선행형의 꼬리 — 「…에 관하여는 <조·항·호·이음말·괄호 하나>을/를 준용」. isOtherLawRef의 나열 꼬리와 같은 발상에 「같은 조」·「의 규정」·조사·괄호를 더했다.
  const APPLY_RUN_RE = /(?:제\s?\d+\s?(?:조(?:\s?의\s?\d+)?|항|호(?:\s?의\s?\d+)?)|같은\s*(?:조|항)|[가-하]목|각\s?호|본문|단서|전단|후단|의\s*규정|규정|[,ㆍ·]|및|또는|부터|까지|내지|이나|와|과|을|를|은|는|\s|\([^()]*\))+$/;
  // 주어 선행형 — 문장 머리(①~⑳·「1.」 뒤)의 조 나열 + 「(의 규정)은/는 」(「제17조는 공사업자의 변경신고에 관하여 이를 준용한다」)
  const APPLY_SUBJ_RE = /^\s*(?:[①-⑳]|\d+\.)?\s*((?:제\s?\d+\s?(?:조(?:\s?의\s?\d+)?|항|호(?:\s?의\s?\d+)?)|[,ㆍ·]|및|또는|부터|까지|내지|이나|와|과|\s)+?)(?:의\s*규정)?(?:은|는)\s/;
  // 조 자신의 머리 「제17조(준용규정) 」 — 조각 첫 문장의 주어 선행형을 읽을 때 뗀다(ADD_HEAD_RE와 같은 꼴)
  const APPLY_HEAD_RE = /^\s*제\s?\d+\s?조(?:\s?의\s?\d+)?\s*\([^)\n]{0,80}\)\s*/;
  // 참조 앞글로 법령 정하기 — xrefTargets와 같은 규칙(다른 법령은 null, 시행령·시행규칙의 홀로 쓴 「법」·「영」은 모법·시행령). 판별 규칙을 새로 만들지 않는다.
  function refLawOf(before, fam) {
    const CV = root.CiteVerify;
    if (!CV || !CV.isOtherLawRef) return null;
    const sub = /(시행령|시행규칙)$/.test(fam), parent = fam.replace(/\s*(시행령|시행규칙)$/, '');
    if (!CV.isOtherLawRef(before)) return fam;
    if (sub && bareWordRef(before, '법')) return parent;
    if (/시행규칙$/.test(fam) && bareWordRef(before, '영')) return parent + ' 시행령';
    return null;
  }
  // 나열 글 → [{key, para}] — 「제5조부터 제8조까지」·「제7조 내지 제9조」는 정수 범위(폭 ≤ 40, 역순이면 둘 다 낱개), 「제9조제2항」은 조 + 항.
  // 「제21조제1항부터 제6항까지」는 항 범위라 조 하나. 괄호 설명(「(가격경쟁에 … 제외한다)」)은 떼고 읽는다 — 그 안의 조 번호는 대상이 아니다.
  function applyRefs(run) {
    const s = String(run || '').replace(/\([^()]*\)/g, ' ');
    const toks = [], out = [];
    const re = new RegExp(XREF_RE.source, 'g');
    let m;
    while ((m = re.exec(s))) toks.push({ n: Number(m[1]), sub: Number(m[2] || 0), end: m.index + m[0].length });
    for (let i = 0; i < toks.length; i++) {
      const t = toks[i], after = s.slice(t.end, t.end + 24);
      const key = t.n + '조' + (t.sub ? '의' + t.sub : '');
      if (/^\s?(?:부터|내지)/.test(after) && i + 1 < toks.length) {
        const u = toks[i + 1], ukey = u.n + '조' + (u.sub ? '의' + u.sub : '');
        if (u.n === t.n && t.sub && u.sub >= t.sub) {            // 「제28조의2부터 제28조의5까지」 — 같은 번호의 「의K」 범위(허점 점검 6)
          for (let s2 = t.sub; s2 <= u.sub; s2++) out.push({ key: t.n + '조의' + s2, para: null });
        } else if (u.n > t.n && u.n - t.n <= 40) {
          for (let n = t.n; n <= u.n; n++) out.push({ key: n === t.n ? key : n + '조', para: null });
          if (u.sub) out.push({ key: ukey, para: null });         // 끝점이 「제8조의3」이면 끝점도(명시된 것)
        } else { out.push({ key: key, para: null }); out.push({ key: ukey, para: null }); }
        i++; continue;
      }
      const p = after.match(/^\s?제\s?(\d+)\s?항(?:\s?부터\s?제\s?(\d+)\s?항\s?까지)?/);
      out.push({ key: key, para: p ? (p[2] ? p[1] + '~' + p[2] : p[1]) : null });
    }
    return out;
  }
  // 조각 하나의 준용 지시문이 가리키는 조 — [{fam, key, para, sent}] 쓰인 순, 지시문당 perDirective개, 같은 조 한 번. fam = 그 조각의 법령군.
  // 문장 = 직전 「.」·줄바꿈 뒤부터 「준용」 앞. ① 목적어 선행: 꼬리(APPLY_RUN_RE)에 조가 있으면 그 조들, 법령은 꼬리 앞글로 한 번(나열 머리 규칙)
  // ② 꼬리에 조가 없고 「같은 조」면 문장 안 바로 앞 조(전파법 제16조④ 「같은 조 제2항부터 제5항까지…를 준용하되」 → 제11조)
  // ③ 주어 선행(APPLY_SUBJ_RE). 항만 적은 지시문(「제2항을 준용」, 133건)은 자기 조 안이라 대상 없음.
  function applyTargets(c, fam, opts) {
    opts = Object.assign({}, APPLY_OPTS, opts || {});
    const s = String(c && c.content || '');
    const out = [], seen = {};
    const re = new RegExp(APPLY_DIRECTIVE_RE.source, 'g');
    let m;
    while ((m = re.exec(s))) {
      const s0 = Math.max(s.lastIndexOf('.', m.index), s.lastIndexOf('\n', m.index)) + 1;
      // 조 머리 「제N조(…)」로 시작하지 않는 조각(통째 보강이 안 된 조의 뒷조각 — chunk_index는 문서 전체 번호라 못 쓴다)의 첫 문장은 머리가 잘린
      // 지시문일 수 있다(전파법 제16조 둘째 조각 「제12조를 준용한다.」) — 나열 일부만 조용히 들어오지 않게 건너뜀(허점 점검 7)
      if (s0 === 0 && !APPLY_HEAD_RE.test(s) && !/^\s*(?:[①-⑳]|\d+\.)/.test(s)) continue;   // 「② …」로 시작하면 온전한 문장
      let sent = s.slice(s0, m.index);
      if (s0 === 0) sent = sent.replace(APPLY_HEAD_RE, '');
      let law = null, refs = [];
      // 분배형 「A에 관하여는 제X조를, B에 관하여는 제Y조를 각각 준용한다」(전파법 시행령 77조③) — 「각각」이 있으면 「을,」·「를,」 구간마다 꼬리를 읽는다(허점 점검 4)
      if (/각각\s*$/.test(sent)) {
        let rest = sent.replace(/각각\s*$/, ''), segs = [];
        for (let guard = 0; guard < 12 && rest; guard++) {
          const r = rest.match(APPLY_RUN_RE);
          if (!r || !/제\s?\d+\s?조/.test(r[0].replace(/\([^()]*\)/g, ''))) break;
          segs.push({ run: r[0], before: rest.slice(0, r.index) });
          const cut = rest.slice(0, r.index).search(/[을를]\s*,\s*[^,]*$/);
          if (cut < 0) break;
          rest = rest.slice(0, cut + 1);
        }
        segs.forEach(function (sg) {
          const lw = refLawOf(sg.before, fam);
          if (lw && (!law || lw === law)) { law = lw; refs = applyRefs(sg.run).concat(refs); }
        });
        pushRefs(law, refs, sent); continue;
      }
      let run = sent.match(APPLY_RUN_RE);
      // 꼬리가 낱말에 붙은 조사(「기술기준은 제7조…」의 「은」)에서 시작하면 그 조사는 앞 낱말 것 — 꼬리에서 떼지 않으면 앞글 「기술기준」이 법령명으로 읽힌다
      if (run) {
        let at = run.index, tail = run[0];
        const pm = tail.match(/^(?:은|는|을|를|와|과|이나)\s*/);
        if (pm && at > 0 && /[가-힣]/.test(sent[at - 1])) { at += pm[0].length; tail = tail.slice(pm[0].length); }
        run = { index: at, 0: tail };
      }
      if (run && /제\s?\d+\s?조/.test(run[0].replace(/\([^()]*\)/g, ''))) {
        law = refLawOf(sent.slice(0, run.index), fam);
        if (law) refs = applyRefs(run[0]);
      } else if (run && /같은\s*조/.test(run[0])) {
        const head = sent.slice(0, run.index), xr = new RegExp(XREF_RE.source, 'g');
        let p = null, pm;
        while ((pm = xr.exec(head))) p = pm;
        const pr = run[0].match(/같은\s*조\s*제\s?(\d+)\s?항(?:\s?부터\s?제\s?(\d+)\s?항\s?까지)?/);   // 「같은 조 제2항부터 제5항까지」 → 항 범위 꼬리(허점 점검 33)
        if (p) { law = refLawOf(head.slice(0, p.index), fam); if (law) refs = [{ key: p[1] + '조' + (p[2] ? '의' + p[2] : ''), para: pr ? (pr[2] ? pr[1] + '~' + pr[2] : pr[1]) : null }]; }
      } else {
        const sm = sent.match(APPLY_SUBJ_RE);
        if (sm && /제\s?\d+\s?조/.test(sm[1])) {
          law = refLawOf(sent.slice(0, sm.index + sm[0].indexOf(sm[1])), fam);
          if (law) refs = applyRefs(sm[1]);
        }
      }
      pushRefs(law, refs, sent);
    }
    return out;
    function pushRefs(law, refs, sent) {
      let n = 0;
      refs.forEach(function (r) {
        if (n >= opts.perDirective) return;
        const k = law + '|' + r.key;
        if (seen[k]) return;
        seen[k] = 1; n++;
        out.push({ fam: law, key: r.key, para: r.para, sent: sent.trim() });
      });
    }
  }
  // 관련성 문턱의 키워드(D1-b ⓑ) — 질문 키워드에서 제목 불용어·「규정·조항·조문·법령·법률·시행령·고시」를 뺀 것. 비면 문턱 없음(fail-open).
  function applyKeywords(question) {
    const q = String(question || '');
    return extractKeywords(q).filter(function (w) { return !isTitleStop(w, q) && !ADDENDUM_GENERIC_RE.test(w); });
  }
  // 근거(lists = [정밀검색, 상한 구제, RAG])마다 준용 대상을 모아 후보 max(+spare)개 — 근거 순 → 지시문 순 → 쓰인 순. 이미 든 조(present)·위임 후보(taken)·
  // 근거 자신·정의·목적 조 출발·파일 문서 제외, 같은 조 한 번(먼저 가리킨 근거가 base). 문턱: 지시문 문장에 질문 키워드(applyKeywords)가 하나는 들어야 한다 —
  // 키워드가 없으면 **끈다**(fail-closed, 허점 점검 10 — 상투어뿐인 질문에 모든 근거의 준용이 붙는 것을 막는다; L8과 달리 이 문턱이 유일하다).
  // 적중은 min(minHits, 키워드 수)개 이상(#300-보론3 — 키워드가 하나뿐인 질문은 그 하나로).
  // 「근거 조 제목에 준용이면 무조건」은 두지 않는다(허점 점검 9 — 어느 측정도 그 규칙을 시험하지 못했고, 특수 절의 준용규정이 무관한 질문에 최대 10조를 붙인다).
  // opts.skipDoc = 같은 고시가 근거만으로 「전부」 모드인 문서(D6-b) — 그 문서의 대상은 후보에서부터 뺀다(조회·taken에도 안 든다, 허점 점검 14·15).
  function pickApply(lists, present, taken, question, opts) {
    opts = Object.assign({}, APPLY_OPTS, opts || {});
    if (opts.on === false) return [];
    const kws = applyKeywords(question);
    if (!kws.length) return [];
    const pres = present || new Set(), tk = taken || {};
    const by = {}, out = [];
    (lists || []).forEach(function (list) {
      (list || []).forEach(function (c) {
        if (!c || FILE_DOC_RE.test(c.doc_name || '')) return;
        const mk = String(c.article_no || '').match(/^(\d+조(?:의\d+)?)/);
        const fam = famOf(c.doc_name);
        if (!mk || !fam || ADDON_SKIP_ARTNO_RE.test(c.article_no || '')) return;
        const bk = fam + '|' + mk[1];
        const need = Math.min(opts.minHits || 1, kws.length);
        applyTargets(c, fam, opts).forEach(function (t) {
          if (kws.filter(function (w) { return t.sent.indexOf(w) !== -1; }).length < need) return;
          if (opts.skipDoc && t.fam === fam && c.doc_name === opts.skipDoc) return;
          const k = t.fam + '|' + t.key;
          if (k === bk || pres.has(k) || tk[k] || by[k]) return;
          by[k] = 1;
          out.push({ sec: 'apply', fam: t.fam, key: t.key, para: t.para, base: { fam: fam, key: mk[1] }, doc: t.fam === fam ? c.doc_name : null });
        });
      });
    });
    return out.slice(0, opts.max + (opts.spare || 0));
  }
  function applyTail(it) {
    const b = it.base;
    const pa = it.para == null ? '' : String(it.para).indexOf('~') > 0 ? '(제' + String(it.para).replace('~', '항~제') + '항)' : '(제' + it.para + '항)';
    return ' — 위 ' + b.fam + ' 제' + b.key + '가 준용하는 조문' + pa;
  }

  // ── L8 경과조치 따라가기(#290 — 위 ADDENDUM_* 설명) ──
  function addendumWanted(question) { return ADDENDUM_OPTS.on !== false && ADDENDUM_TRIGGER_RE.test(String(question || '')); }
  // 관련성 문턱의 키워드(D4) — 비면 문턱 없음
  function addendumKeywords(question) {
    const q = String(question || '');
    return extractKeywords(q).filter(function (w) { return !ADDENDUM_TRIGGER_RE.test(w) && !isTitleStop(w, q) && !ADDENDUM_GENERIC_RE.test(w); });
  }
  // 타법개정 부칙 단위(D2) — 단위 글이 「부칙(」+이름으로 시작하고(「부칙(제2024-20호)」 같은 번호 괄호는 자기 부칙) 그 이름이 호스트 법령군과 다르다.
  // 실DB 2,010단위 중 603 — 그 경과조치·적용례가 「제1조부터 제61조까지의 개정규정」처럼 적는 번호는 개정령 자신의 조다(전수 4/4, 호스트 조를 가리킨 것 0)
  function addendumForeign(text, fam) {
    const s = String(text || ''), m = s.match(/^\s*부\s*칙\s*\(/);
    if (!m) return false;
    let depth = 1, name = '';
    for (let i = m[0].length; i < s.length; i++) {
      const ch = s[i];
      if (ch === '(') depth++;
      else if (ch === ')' && --depth === 0) break;
      name += ch;
    }
    if (/^\s*제?\s*\d/.test(name)) return false;
    return name.replace(/[「」\s]/g, '') !== String(fam || '').replace(/\s/g, '');
  }
  // 근거 = 위임 따라가기와 같은 목록([정밀검색, 상한 구제, RAG] — 덧붙인 조문은 근거가 아니다, 설계 H5 「한 걸음만」), 파일 문서·조 아닌 것·정의·목적 조문 제외.
  // 부칙은 근거 조문과 **같은 문서**의 것만 보므로 문서명|조 열쇠로 모은다.
  function addendumBases(lists) {
    const keys = new Set(), docs = [];
    (lists || []).forEach(function (list) {
      (list || []).forEach(function (c) {
        if (!c || FILE_DOC_RE.test(c.doc_name || '')) return;
        const m = String(c.article_no || '').match(/^(\d+조(?:의\d+)?)/);
        if (!m || ADDON_SKIP_ARTNO_RE.test(c.article_no || '')) return;
        keys.add(c.doc_name + '|' + m[1]);
        if (docs.indexOf(c.doc_name) === -1) docs.push(c.doc_name);
      });
    });
    return { keys: keys, docs: docs };
  }
  // 부칙 조 글이 가리키는 본칙 조 — 한 문장(줄·「…다.」) 안에서 마지막 닻(「개정규정」·「까지의 규정」, D5) 앞의 조 참조 전부(「제22조제2항 및 제22조의11의
  // 개정규정」 — 마지막 조만 잡으면 앞 조가 빠진다), 「제N조부터 제M조까지」는 범위. 남의 법(「…」·같은 법 — CiteVerify.isOtherLawRef, 나열 꼬리 포함)과
  // 옛 번호·남의 부칙(ADD_NOT_HOST_RE — 나열 머리에 붙어도 나열 전부)은 뺀다. 항·호까지 적은 것은 조로 접는다(XREF_RE). 반환 [{lo:[번호,의], hi:[번호,의]}]
  const ADD_RANGE_RE = /제\s?(\d+)\s?조(?:\s?의\s?(\d+))?(?:\s?제\s?\d+\s?항)?\s*부터\s*제\s?(\d+)\s?조(?:\s?의\s?(\d+))?(?:\s?제\s?\d+\s?항)?\s*까지/g;
  // 부칙 조 자신의 머리 「제2조(…경과조치)」
  const ADD_HEAD_RE = /^\s*제\s?\d+\s?조(?:\s?의\s?\d+)?\s*\([^)\n]{0,80}\)/;
  // 호스트 본칙이 아닌 조 번호의 앞말: 「종전의」(옛 번호) · 「부칙」(+번호 — 「…일부개정법률 부칙 제2조 본문에 따라」, 「법 부칙 제11조」) ·
  // 「일부개정법률/령」(남의 개정 법령의 조 — D10, ★ 전기통신사업법 시행령 부칙 제36281호 제4조가 본칙 제2조(보편적 역무)로 읽혔다)
  const ADD_NOT_HOST_RE = /(?:종전의?|부칙(?:\s*\(\s*제?\s*[\d-]+\s*호\s*\)|\s*<[^>]{0,30}>|\s*제\s?[\d-]+\s?호)?|일부\s?개정\s?(?:법률|령))$/;
  // 나열 꼬리(조·항·호·이음말) — CiteVerify.isOtherLawRef와 같은 꼴. 「종전의 제11조부터 제14조까지, 제29조 및 제31조부터 제34조까지의 규정」의 제29조·제31조도
  // 나열 머리 「종전의」를 따른다(전자서명법 부칙 제17354호 제5조 — 바로 앞 낱말만 보면 옛 번호가 본칙으로 읽힌다)
  const ADD_ENUM_TAIL_RE = /(?:제\s?\d+\s?(?:조(?:의\s?\d+)?|항|호(?:의\s?\d+)?)|[가-하]목|각\s?호|본문|단서|전단|후단|[,ㆍ·]|및|또는|부터|까지|이나|와|과|\s)+$/;
  function addendumRefs(text) {
    const CV = root.CiteVerify;
    const other = function (seg, at) {
      const before = seg.slice(Math.max(0, at - 80), at);
      if (CV && CV.isOtherLawRef && CV.isOtherLawRef(before)) return true;
      let b = before.replace(/\s+$/, '');
      if (ADD_NOT_HOST_RE.test(b)) return true;
      const run = b.match(ADD_ENUM_TAIL_RE);
      if (!run || !/제\s?\d+\s?조/.test(run[0])) return false;
      b = b.slice(0, run.index).replace(/\s+$/, '');
      return ADD_NOT_HOST_RE.test(b);
    };
    const out = [];
    // 부칙 조 자신의 머리 「제2조(…경과조치)」는 참조가 아니다 — 떼지 않으면 부칙 제5조가 본칙 제5조를 가리킨 것으로 읽힌다
    String(text || '').replace(ADD_HEAD_RE, '').split(/\n|다\.\s*/).forEach(function (sent) {
      let a, lastAnchor = -1;
      // 닻 자리는 「규정」 앞 — 「까지의 규정」이면 「…제10조까지의 」가 앞에 남아 범위로 읽힌다(닻이 「까지의」 앞이면 「까지」가 잘려 낱개 [8,10]).
      // lookbehind는 쓰지 않는다(옛 Safari가 못 읽어 이 파일 로드 자체가 깨진다)
      const are = /(?:개정|까지의)\s?규정/g;
      while ((a = are.exec(sent))) lastAnchor = a.index + a[0].length - 2;
      if (lastAnchor < 0) return;
      const seg = sent.slice(0, lastAnchor), spans = [];
      let m;
      const rr = new RegExp(ADD_RANGE_RE.source, 'g');
      while ((m = rr.exec(seg))) {
        spans.push([m.index, m.index + m[0].length]);
        if (!other(seg, m.index)) out.push({ lo: [Number(m[1]), Number(m[2] || 0)], hi: [Number(m[3]), Number(m[4] || 0)] });
      }
      const xr = new RegExp(XREF_RE.source, 'g');
      while ((m = xr.exec(seg))) {
        const at = m.index;
        if (spans.some(function (s) { return at >= s[0] && at < s[1]; }) || other(seg, at)) continue;
        const k = [Number(m[1]), Number(m[2] || 0)];
        out.push({ lo: k, hi: k });
      }
    });
    return out;
  }
  function inRange(k, r) {
    const ge = function (x, y) { return x[0] > y[0] || (x[0] === y[0] && x[1] >= y[1]); };
    return ge(k, r.lo) && ge(r.hi, k);
  }
  function addDateText(d) { return d ? Number(d.slice(0, 4)) + '.' + Number(d.slice(4, 6)) + '.' + Number(d.slice(6, 8)) : ''; }
  // 조회한 부칙 조각(근거 문서들의 현행 부칙) → 근거 조문을 가리키는 경과조치·적용례·특례 조. 부칙 한 단위(문서 × article_no)는 800자가 넘으면 여러 조각
  // (100자 겹침)이라 chunk_index 순으로 이어(CiteVerify.mergeChunkTexts) 「제M조(」 머리로 자른다(CiteVerify.addendumArticles — 판정기와 같은 자르기).
  // present = 자료에 이미 든 부칙 단위(문서명|article_no — 정밀검색 상위 5는 부칙을 거르지 않아 통째로 들어올 수 있다, 10-02 n02) → 뺀다.
  // 타법개정 부칙 단위(addendumForeign, D2)는 빼고, question을 주면 관련성 문턱(addendumKeywords, D4)을 건다.
  // 공포일(article_no 괄호 날짜) 최근순, 날짜 없는 부칙(「부칙 #N」)은 맨 뒤, 같으면 근거 문서·단위·조 순. 반환은 고르기 전 후보 전부.
  function addendumCandidates(rows, bases, present, question) {
    const CV = root.CiteVerify;
    if (!CV || !CV.addendumUnitOf || !CV.addendumArticles) return [];
    const kws = addendumKeywords(question);
    const units = {}, order = [];
    (rows || []).forEach(function (r) {
      if (!r || !bases.docs.length || bases.docs.indexOf(r.doc_name) === -1) return;
      const u = CV.addendumUnitOf(r.article_no);
      if (!u) return;
      const k = r.doc_name + '|' + r.article_no;
      if (present && present.has(k)) return;
      if (!units[k]) { units[k] = { doc_name: r.doc_name, article_no: r.article_no, unit: u, rows: [] }; order.push(k); }
      units[k].rows.push(r);
    });
    const out = [];
    order.forEach(function (k, ui) {
      const u = units[k];
      const rs = u.rows.slice().sort(function (a, b) { return (a.chunk_index || 0) - (b.chunk_index || 0); });
      const text = CV.mergeChunkTexts(rs.map(function (r) { return r.content || ''; }));
      if (addendumForeign(text, famOf(u.doc_name))) return;
      const baseKeys = [];
      bases.keys.forEach(function (bk) { if (bk.slice(0, bk.lastIndexOf('|')) === u.doc_name) baseKeys.push(bk.slice(bk.lastIndexOf('|') + 1)); });
      CV.addendumArticles(text).forEach(function (a, ai) {
        if (!ADDENDUM_TITLE_RE.test(a.title)) return;
        const body = text.slice(a.start, a.end).trim();
        const refs = addendumRefs(body);
        const hit = baseKeys.filter(function (bk) { const n = artNum(bk); return refs.some(function (r) { return inRange(n, r); }); }).sort(cmpArt);
        if (!hit.length) return;
        if (kws.length) {
          const plain = body.replace(ADD_HEAD_RE, '');
          if (!kws.some(function (w) { return plain.indexOf(w) !== -1; })) return;
        }
        // 그 조가 든 조각만(조각 id 기록·대시보드 인용 대조용) — 머리·꼬리 글이 든 조각과 그 사이
        const probeA = body.slice(0, 30), probeB = body.slice(-30);
        let lo = -1, hi = -1;
        rs.forEach(function (r, i) { const c = r.content || ''; if (c.indexOf(probeA) !== -1 || c.indexOf(probeB) !== -1) { if (lo < 0) lo = i; hi = i; } });
        const ids = (lo < 0 ? rs : rs.slice(lo, hi + 1)).map(function (r) { return r.id; });
        out.push({ doc_name: u.doc_name, article_no: u.article_no, unit: u.unit.label, date: u.unit.date, art: a.key, title: a.title, text: body,
          bases: hit, ids: ids, fam: famOf(u.doc_name), _o: ui * 100 + ai });
      });
    });
    out.sort(function (x, y) { return (Number(y.date || 0) - Number(x.date || 0)) || (x._o - y._o); });
    return out;
  }
  // 항목 머리 — 현행 시행일(문서명 끝 8자리)을 직접 적는다: 「시행일」 메타는 [참조 N]에만 있고 덧붙이기 항목에는 없다(#88 교훈 — 시행일 분리 표기).
  function addendumHead(x, i) {
    const CV = root.CiteVerify;
    const d = String(docDate(x.doc_name) || '');
    const cur = d.length === 8 ? d.slice(0, 4) + '-' + d.slice(4, 6) + '-' + d.slice(6, 8) : '';
    const when = x.date ? '(' + (NOTICE_DOC_RE.test(x.doc_name) ? '발령 ' : '공포 ') + addDateText(x.date) + ')' : '';
    return '[경과조치 ' + (i + 1) + '] ' + x.fam + '(현행' + (cur ? ' 시행일 ' + cur : '') + ') ' + (CV ? CV.keyText(x.unit) : x.unit) + when +
      ' 제' + x.art + (x.title ? '(' + x.title + ')' : '') + ' — 위 ' + x.fam + ' ' + x.bases.map(function (k) { return '제' + k; }).join('·') + '에 관한 부칙 조문';
  }
  // 후보 → 실을 것. 최대 opts.max조·opts.budgetChars자(머리 포함), 한 조가 예산을 넘으면 잘라 「(이하 생략)」.
  function pickAddenda(cands, opts) {
    opts = Object.assign({}, ADDENDUM_OPTS, opts || {});
    const out = [];
    let used = 0;
    for (const c of cands || []) {
      if (out.length >= opts.max) break;
      const head = addendumHead(c, out.length);
      let content = c.text;
      if (head.length + content.length + 20 > opts.budgetChars) content = content.slice(0, Math.max(0, opts.budgetChars - head.length - 40)) + '\n(이하 생략)';
      const len = head.length + content.length + 20;
      if (used + len > opts.budgetChars) continue;
      used += len;
      out.push(Object.assign({}, c, { content: content }));
    }
    return out;
  }

  // ── 집행 조문 따라가기(#337, 2026-11-03 — Fable 판정 local_docs/시정조치대응_261102/판정_52조빈틈.md D1~D12, Opus 구현, Fable 재검토 대상) ──
  // 「방미통위 시정조치 시 과기정통부 협의 조항」에 전기통신사업법 제52조(금지행위에 대한 조치 — ① 단서 「…과학기술정보통신부장관의 의견을
  // 들어야 한다」)가 실리지 않았다: 질문은 「조치·처분·절차」를 묻고 조문은 「…을 위반한 행위가 있다고 인정하면 … 명할 수 있다」로 답해 낱말이 어긋난다.
  // 근거의 금지·의무 조 X를 「…제X조…을 위반한 … 명할 수 있다」 한 문장으로 가리키는 같은 법령의 조를 덧붙이기 맨 뒤 따로 칸에 싣는다.
  //  씨앗(D3) = 조문 정밀검색·상한 구제 칸(extra·spill)의 근거만 — RAG 15칸 단독·역참조 발췌·다른 덧붙이기 후보는 씨앗이 아니다(두 걸음·외부 이득 0,
  //    시험 꼴은 기존 323문항의 39 %에 붙었다). 씨앗 순서 = 정밀검색 순위 → 구제, maxSeeds개.
  //  문장 규칙 R″(D2, enforceTargets): 괄호·<개정 …> 꼬리를 먼저 지우고 → 문장으로 끊고 → 끝이 ENFORCE_END_RE → 「법원은/소송」 문장 제외 →
  //    「위반」 앞 같은 법령 인용 가운데 「에 따른/따라/의한/의하여」로 이어진 것(절차 인용) 제외 → 남은 인용 1~maxRefs개.
  //    54조(다른 법률과의 관계)·67조(괄호 「…제외한다」)·92조(목록형)·공정거래법 111조(법원의 문서제출명령)·전파관리 세칙 31조(「에 따른 조사결과」)가
  //    빠지고 51조의3②(인용 4개)·공정거래법 49조가 든다. 현행 KB 전수 31쌍(판정 §1-2) — tests/fixtures/enforce_rule_cases.json이 규칙을 잠근다.
  //  고정 행(D4, ENFORCE_ROWS): 절차 고시의 적용범위 조가 이름으로 적은 법령 조 → 그 법의 조치 조. 발동은 그 고시의 조와 그 법령의 조가 함께
  //    extra·spill에 있을 때. (a) from이 근거(extra·spill·rag)에 있으면 그 to (b) from이 하나도 없으면 to 전부 — 단, 질문이 행의 법령 밖 법령을
  //    이름으로 지목하지 않을 때만(lawsNamedIn — 발동 낱말 목록이 아니라 법령명 판별, N04 「정보통신망법 위반에 대한 방통위 시정명령」).
  //    행을 더할 때: 그 고시 적용범위 조 원문이 그 법령 조를 이름으로 적어야 하고, to는 그 법의 조치 조 원문이 R″를 통과하는지 확인한 뒤 주석에 증명을 적는다.
  //  자리(D6): 12,000자 공유 예산 밖 따로 몫(maxChars), fillOrder 맨 뒤(앞 칸 바이트 불변), trimAddOns는 가장 먼저 덜어 낸다. 후보 = 행 → C1.
  //  끄는 법(D11): ENFORCE_OPTS.on = false / 행만 ENFORCE_ROWS = [] / 폴백만 rowFallback = false — 상수 + index.html 버스터 + telegram-webhook 재배포.
  //  /law(buildLawQueryContext)는 citers를 넘기지 않아 이 칸이 돌지 않는다(D7 — 측정 이득 0).
  //  C1(근거 조를 씨앗으로 R″ 집행 조문 찾기)은 꺼 둔다(c1: false, 판정 §8 E1): 측정에서 개발 양성 7/7에 C1 기여 0, 눈가림 오도 7(가중 12)/58 발동이
  //    전부 C1 — 정밀검색 칸에 표류한 다른 법의 조(클라우드법 27조·대리점법 12조…)가 그 법의 집행 조문을 끌고 왔다. 씨앗 법령군 규칙 + 같은 시각
  //    끔/켬 재측정 + 눈가림 없이 켜지 말 것. 꺼져 있으면 씨앗도 citers 조회도 하지 않는다(DB 왕복 0). R″·maxSeeds·maxRefs는 다음 측정의 발판으로 남긴다.
  const ENFORCE_OPTS = { on: true, c1: false, rowFallback: true, max: 3, maxSeeds: 20, chunksPerArticle: 2, charsPerArticle: 0, maxChars: 5000, maxRefs: 8 };
  const ENFORCE_ROWS = [{
    // 2조(적용범위) 1호 — 「전기통신사업법」 제32조의12·13·14·15, 제50조 위반행위의 사실조사·시정조치·과징금 절차(실DB 2026-11-03).
    // to 증명: 52조① 「제50조제1항을 위반한 행위가 있다고 인정하면 … 조치를 명할 수 있다」 · 51조의3② 「제32조의12제1항, … 제32조의15제2항ㆍ제3항을
    // 위반한 행위가 있다고 인정하면 … 조치를 명할 수 있다」 — 둘 다 R″ 통과(enforce_rule_cases.json). 방송법·망법 쪽은 원문 확인 전이라 넣지 않는다.
    notice: '방송통신사업 금지행위 등에 대한 업무처리규정',
    law: '전기통신사업법',
    targets: [{ to: '52조', from: ['50조'] },
      { to: '51조의3', from: ['32조의12', '32조의13', '32조의14', '32조의15'] }],
  }];
  const ENFORCE_END_RE = /(?:명할\s*수\s*있다|명하여야\s*한다|명한다)\.?\s*$/;
  const ENFORCE_COURT_RE = /법원은|소송/;
  const ENFORCE_VIA_RE = /에\s?(?:따른|따라|의한|의하여)/;
  // 조각 → 문장 목록. 괄호 구간을 **분할 전에** 지운다(괄호 안 「…포함한다. 이하 같다)」의 「다. 」에서 먼저 끊기면 괄호 제거가 안 된다 — 허점 점검 5).
  function enforceSentences(content) {
    let s = String(content || '').replace(/<[^<>\n]{0,80}>/g, '');
    for (let i = 0; i < 3; i++) {
      const t = s.replace(/\([^()]{0,160}\)/g, '');
      if (t === s) break;
      s = t;
    }
    const out = [];
    const re = /다\.(?=\s|$|<|[①-⑳]|\d+\.\s)|\n(?=\s*(?:[①-⑳]|\d+(?:의\d+)?\.\s))/g;
    let from = 0, m;
    while ((m = re.exec(s))) {
      out.push(s.slice(from, m.index + m[0].length).trim());
      from = m.index + m[0].length;
    }
    if (from < s.length) out.push(s.slice(from).trim());
    return out.filter(function (x) { return x; });
  }
  // 조각 안 집행 문장(R″)이 가리키는 같은 법령 조 열쇠 ['50조', …] — 판정 D2 ①~⑤
  function enforceTargets(content, opts) {
    const maxRefs = (opts && opts.maxRefs) || ENFORCE_OPTS.maxRefs;
    const CV = root.CiteVerify;
    const keys = [];
    enforceSentences(content).forEach(function (sen) {
      if (!ENFORCE_END_RE.test(sen) || ENFORCE_COURT_RE.test(sen)) return;
      const vi = sen.indexOf('위반');
      if (vi < 0) return;
      const head = sen.slice(0, vi), refs = [];
      const re = /제\s?(\d+)\s?조(?:\s?의\s?(\d+))?/g;
      let m;
      while ((m = re.exec(head))) {
        if (CV && CV.isOtherLawRef(head.slice(Math.max(0, m.index - 80), m.index))) continue;
        if (ENFORCE_VIA_RE.test(head.slice(m.index + m[0].length))) continue;   // 「제30조에 따른 조사결과 위반」 — 절차 인용
        const k = m[1] + '조' + (m[2] ? '의' + m[2] : '');
        if (refs.indexOf(k) < 0) refs.push(k);
      }
      if (!refs.length || refs.length > maxRefs) return;
      refs.forEach(function (k) { if (keys.indexOf(k) < 0) keys.push(k); });
    });
    return keys;
  }
  // 질문이 이름으로 지목한 법령(D4) — families = 근거(extra·spill·rag)에 든 문서군 이름(세 판 공통, kb_doc_names 목록은 쓰지 않는다 — 허점 점검 9).
  //  ① 문서군 이름이 글자 그대로(공백 무시) ② CiteVerify.LAW_ALIASES 열쇠가 낱말 머리에서 글자 그대로 — 근거에 그 문서군이 있으면 그 이름, 없으면 약칭의 대상 글
  //  ③ 「…법」·「…법률」 낱말(어간 3자 이상, 시행령·시행규칙 꼬리 허용)의 어간이 문서군 이름(공백 제거)에 부분 문자열로 들면 그 문서군 — 단 그 낱말과
  //     이름이 똑같은 문서군이 있으면 그것만(「전기통신사업법」이 「전기통신사업 회계분리기준」까지 지목하지 않게).
  //  「약관법」(어간 2자·약칭 표 없음)·기관명만 쓴 질문(「공정위가 이통사에 …」)은 못 가른다 — 아는 한계(P3가 잰다).
  function lawsNamedIn(question, families) {
    const CV = root.CiteVerify;
    const q = String(question || ''), nq = q.replace(/\s+/g, '');
    const nz = function (s) { return String(s || '').replace(/\s+/g, ''); };
    const fams = [];
    (families || []).forEach(function (f) { if (f && fams.indexOf(f) < 0) fams.push(f); });
    const out = [];
    const add = function (n) { if (n && out.indexOf(n) < 0) out.push(n); };
    fams.forEach(function (f) { const nf = nz(f); if (nf.length >= 2 && nq.indexOf(nf) >= 0) add(f); });
    const aliases = (CV && CV.LAW_ALIASES) || {};
    Object.keys(aliases).forEach(function (k) {
      let i = q.indexOf(k);
      while (i >= 0 && i > 0 && /[가-힣A-Za-z0-9]/.test(q[i - 1])) i = q.indexOf(k, i + 1);
      if (i < 0) return;
      const tgt = nz(aliases[k]);
      const hit = fams.filter(function (f) { return nz(f).indexOf(tgt) >= 0 && !/(시행령|시행규칙)$/.test(nz(f)); });
      add(hit.length ? hit[0] : aliases[k]);
    });
    const re = /([가-힣A-Za-z0-9]+?)(법률|법)(?:\s?(시행령|시행규칙))?/g;
    let m;
    while ((m = re.exec(q))) {
      const stem = m[1];
      if (stem.length < 3) continue;
      const word = stem + m[2] + (m[3] || '');
      const exact = fams.filter(function (f) { return nz(f) === word; });
      if (exact.length) { exact.forEach(add); continue; }
      fams.forEach(function (f) { if (nz(f).indexOf(stem) >= 0) add(f); });
    }
    return out;
  }
  // 고정 행 후보(D4) — lists = { extra, spill, rag }. 반환 [{fam, key, via:'row', seed:{fam,key}, fallback, from}] (근거에 이미 있는 to는 뺌)
  function enforceRowTargets(lists, question, opts) {
    opts = Object.assign({}, ENFORCE_OPTS, opts || {});
    const rows = opts.rows || ENFORCE_ROWS;
    lists = lists || {};
    const seedBases = delegationBases([lists.extra, lists.spill]);
    const all = delegationBases([lists.extra, lists.spill, lists.rag]);
    const present = new Set(all.map(function (b) { return b.fam + '|' + b.key; }));
    const families = [];
    [lists.extra, lists.spill, lists.rag].forEach(function (list) {
      (list || []).forEach(function (c) {
        const f = c && !FILE_DOC_RE.test(c.doc_name || '') ? famOf(c.doc_name) : '';
        if (f && families.indexOf(f) < 0) families.push(f);
      });
    });
    const nz = function (s) { return String(s || '').replace(/\s+/g, ''); };
    const out = [];
    (rows || []).forEach(function (row) {
      if (!seedBases.some(function (b) { return b.fam === row.notice; }) || !seedBases.some(function (b) { return b.fam === row.law; })) return;
      const hasFrom = row.targets.some(function (t) { return t.from.some(function (k) { return present.has(row.law + '|' + k); }); });
      let otherNamed = null;
      const own = function (n) {
        const x = nz(n), law = nz(row.law);
        return x === law || x === law + '시행령' || x === law + '시행규칙' || x === nz(row.notice) || law.indexOf(x) >= 0;
      };
      row.targets.forEach(function (t) {
        if (present.has(row.law + '|' + t.to)) return;
        const hit = t.from.filter(function (k) { return present.has(row.law + '|' + k); });
        if (hit.length) {
          out.push({ fam: row.law, key: t.to, via: 'row', seed: { fam: row.law, key: hit[0] }, fallback: false, from: t.from, notice: row.notice });
          return;
        }
        if (hasFrom || !opts.rowFallback) return;
        if (otherNamed === null) otherNamed = lawsNamedIn(question, families).some(function (n) { return !own(n); });
        if (otherNamed) return;
        out.push({ fam: row.law, key: t.to, via: 'row', seed: { fam: row.notice, key: '2조' }, fallback: true, from: t.from, notice: row.notice });
      });
    });
    return out;
  }
  function enforceTail(it) {
    if (it.fallback) {
      return ' — ' + it.notice + ' 적용범위(제2조)가 가리키는 ' + it.fam + '의 조치 조문. 위반 조문(' +
        it.from.map(function (k) { return '제' + k; }).join('·') + ') 원문은 이 자료에 없음 — 그 각 호 내용을 서술하지 말 것';
    }
    return ' — 위 ' + it.seed.fam + ' 제' + it.seed.key + '을(를) 위반한 행위에 대한 조치 조문';
  }

  // 덧붙이기 구역 문구 — 두 판(봇·대시보드)이 같은 글을 쓰게 여기 한 곳에.
  // 「직접 이어진 조문 — 해당하면 함께 제시」로 약하게 쓴다(관련 없는 하위 조를 억지로 인용하지 않게, 설계 H11). 판정 기준문이 아니라 잠그지 않는다.
  function delegTail(it) {
    const b = it.base;
    if (it.dir === 'down') return ' — ' + b.fam + ' 제' + b.key + '의 위임을 받은 조문';
    return ' — ' + b.fam + (it.whole ? '' : ' 제' + b.key) + '에 위임한 상위 조문';
  }
  function xrefTail(it) {
    const names = it.bases.slice(0, 3).map(function (bk) { const p = bk.split('|'); return p[0] + ' 제' + p[1]; });
    return ' — 위 ' + names.join('·') + (it.bases.length > 3 ? ' 등 ' + it.bases.length + '곳' : '') + '에서 가리킨 조문';
  }
  // deleg(L7) → xref(L3′) → neighbor(L4) → annex(덧붙인 조문의 별표) → addendum(L8 경과조치, #290) 순. 넷째·셋째 인자는 2차에서, 다섯째는 #290에서
  // 더한 것(없으면 그 전과 같은 글).
  function buildAddOnContext(deleg, neighbor, xref, annex, addendum, apply, enforce) {
    let text = '';
    if (deleg && deleg.length) {
      text += '\n\n---\n\n[위임 관계로 이어진 조문 — 위 조문이 위임한 하위 조문과, 그 근거가 되는 상위 조문]\n' +
        '위 조문과 위임으로 직접 이어진 조문입니다. 질문이 묻는 기한·금액·요건·절차가 여기 있으면 상위 조문과 함께 제시하세요(관련 없으면 쓰지 않아도 됩니다):\n\n' +
        deleg.map(function (x, i) { return '[위임 ' + (i + 1) + '] ' + x.doc_name + ' ' + x.article_no + delegTail(x) + '\n' + x.content; }).join('\n\n---\n\n');
    }
    if (apply && apply.length) {
      // L9 준용(#300) — 준용은 「위 조문의 사안에 아래 조문의 규칙을 그대로 적용」이라 관계를 밝히되, 다른 구역처럼 약하게(설계 D7·H11)
      text += '\n\n---\n\n[위 조문이 준용하는 조문 — 위에 실린 조문이 「…를 준용한다」고 가리킨 같은 법령의 조문]\n' +
        '위 조문의 사안에는 아래 조문의 요건·절차·기한·기준이 준용(그대로 적용)됩니다. 질문이 묻는 기한·요건·절차가 여기 있으면 준용하는 조문과 함께 제시하세요(관련 없으면 쓰지 않아도 됩니다). ' +
        '인용 표시는 준용되는 조문 번호(예: 제8조제1항)로 적고, 준용하는 조문(예: 제17조)은 본문에 「제17조에 따라 준용」으로 밝히세요:\n\n' +
        apply.map(function (x, i) { return '[준용 ' + (i + 1) + '] ' + x.doc_name + ' ' + x.article_no + applyTail(x) + '\n' + x.content; }).join('\n\n---\n\n');
    }
    if (xref && xref.length) {
      text += '\n\n---\n\n[위 조문 여러 곳이 함께 가리키는 조문 — 검색된 조문 둘 이상이 번호로 인용한 같은 법령의 조문]\n' +
        '위에 실린 조문 여러 개가 「제N조」로 함께 가리키는 조문입니다. 요건·절차·기한·기준이 여기 있으면 함께 제시하세요(관련 없으면 쓰지 않아도 됩니다):\n\n' +
        xref.map(function (x, i) { return '[공통 인용 ' + (i + 1) + '] ' + x.doc_name + ' ' + x.article_no + xrefTail(x) + '\n' + x.content; }).join('\n\n---\n\n');
    }
    if (neighbor && neighbor.length) {
      text += '\n\n---\n\n[같은 고시의 다른 조문 — 위에 조문 여러 개가 실린 「' + famOf(neighbor[0].doc_name) + '」의 나머지 조문]\n' +
        '위에 실린 조문과 같은 고시·훈령의 조문입니다. 절차·기한·서류·기준이 여기 있으면 함께 제시하세요(관련 없으면 쓰지 않아도 됩니다):\n\n' +
        neighbor.map(function (x, i) { return '[같은 고시 ' + (i + 1) + '] ' + x.doc_name + ' ' + x.article_no + '\n' + x.content; }).join('\n\n---\n\n');
    }
    if (annex) {
      text += '\n\n---\n\n[위에 덧붙인 조문이 가리키는 별표 원문]\n' +
        '위에 덧붙인 조문이 「별표 N에 따른다」고 한 별표입니다. 금액·기준·요율은 조문이 아니라 별표가 정본이니, ' +
        '질문이 묻는 항목이 여기 있으면 이 표에서 인용하세요(관련 없으면 쓰지 않아도 됩니다):\n\n' + annex.text;
    }
    if (addendum && addendum.length) {
      // 구간 머리말 — 부칙의 시행 시점은 그 개정분의 것이고 법 전체의 현행 시행일은 항목 머리의 것(판정 §13-2). system_prompt.js는 바꾸지 않는다.
      text += '\n\n---\n\n[경과조치·적용례 — 위 자료의 조문을 가리키는 부칙 조문]\n' +
        '위 조문의 개정 부분에 붙은 부칙의 경과조치·적용례입니다. 부칙의 「공포 후 N개월」·「이 법 시행 당시」는 그 개정분의 시행 시점이며, ' +
        '법 전체의 현행 시행일은 각 항목 머리의 「현행 시행일」입니다. 질문이 묻는 경과·적용 관계가 여기 있으면 함께 제시하세요(관련 없으면 쓰지 않아도 됩니다):\n\n' +
        addendum.map(function (x, i) { return addendumHead(x, i) + '\n' + x.content; }).join('\n\n---\n\n');
    }
    if (enforce && enforce.length) {
      // 집행 조문(#337) — 덧붙이기 맨 뒤. 고정 행 폴백 항목은 꼬리에 「위반 조문 원문은 이 자료에 없음」을 단다(허점 점검 22)
      text += '\n\n---\n\n[위 조문을 위반한 행위에 대한 조치 조문 — 같은 법령에서 위 조문 위반을 이유로 조치·시정을 명하는 조문]\n' +
        '위에 실린 금지·의무 조문을 위반했을 때 누가 어떤 조치를 어떤 절차로 명할 수 있는지 정한 조문입니다. 질문이 위반에 대한 조치·처분·절차를 묻는다면 함께 제시하세요(관련 없으면 쓰지 않아도 됩니다):\n\n' +
        enforce.map(function (x, i) { return '[조치 ' + (i + 1) + '] ' + x.doc_name + ' ' + x.article_no + enforceTail(x) + '\n' + x.content; }).join('\n\n---\n\n');
    }
    return text;
  }

  // 조회까지 — lists = { extra, spill, rag }(통째 보강이 끝난 것), fetchers = {
  //   delegations(fams, keys) → law_delegations 행(부모 또는 자식이 그 법령군·조인 것, 자식 '전체' 포함),
  //   familyDocs(fams) → [{law_name, doc_name}] 법령군의 현행 문서명(선택 — 없거나 실패하면 문서명 없이 조회),
  //   familyArticle(fam, key, docName) → 그 법령군 현행 문서의 그 조 조각들(docName을 알면 그 문서만), docArticles(doc_name) → 그 문서의 조문 조각들,
  //   annexRows(doc_name, no) → 그 문서 별표 N의 조각들(선택 — 없으면 별표 칸 없음) }.
  // opts = { question(별표 조각 고르기·L8 발동·L9 문턱), deleg, xref, apply(L9 상한, false = 끔), neighborOpts, budget, fillOrder, neighbor:false, annex:false }.
  // 반환 { text, chunks(검증용 — 조·별표마다 한 덩어리, id = 첫 조각), ids(실린 조각 id 전부), deleg(L7 덩어리), items(측정용
  //        [{sec, dir, fam, key}] — spill 포함), chars(구역 글자 수), annexCites, annexSources, parts(trimAddOns 재료) }.
  //        조회 하나가 실패해도 그 갈래만 비고 나머지는 간다.
  // 예산(budget)은 상한 구제분(이미 조문 정밀검색 구역에 실림)을 먼저 세고 ADDON_OPTS.fillOrder(opts.fillOrder) 순으로 넣을 수 있는 것만 넣는다.
  // lists.branch = 갈래 칸(#339, 꺼 두면 없음 → 아래 한 판만, 종전과 바이트 같다). 있으면 **두 판**: ① 기존 근거로 종전과 똑같이 고르고(선택이 그대로 —
  // 갈래 칸을 씨앗에 그냥 섞으면 갈래가 데려온 위임 후보가 채우기 순서 앞쪽이라 12,000자 예산을 먼저 써서 기존의 같은 고시·공통 인용을 밀어냈다, 11-08 dev q01 실측)
  // ② 갈래 칸만 씨앗으로 위임·준용·공통 인용을 **남은 예산·남은 칸별 상한**으로 고른다(같은 고시·별표·경과조치·집행은 둘째 판에서 안 한다 — 칸이 하나뿐이거나 근거 전용).
  // 둘째 판의 항목은 각 구역 끝에 붙고(번호가 이어진다) 전체 상한 덜기(trimAddOns)는 구역마다 뒤에서부터라 둘째 판 것이 먼저 빠진다.
  // 겹침 빼기(#339-보론, 2026-11-09 사내 지적): 첫 판은 갈래 칸을 모르고 고르므로 같은 조가 갈래 칸(정밀검색 꼬리)과 덧붙이기에 두 번 실렸다(외부 하네스
  // 갈래 칸 있는 102문항 중 51문항·72항목). 갈래 칸 사본이 그 조를 **다** 담을 때만(branchCovers) 위임·공통 인용·준용·같은 고시 이웃의 덧붙이기 사본을 뺀다.
  // 첫 판 고르기·둘째 판의 예산·칸별 상한·제외 목록은 빼기 전 그대로 — 빈 자리를 다른 후보로 채우지 않는다. 첫 판 present에 갈래 조를 넣으면(사내 제안)
  // 또는 뺀 만큼을 둘째 판에 넘기면 기존 덧붙이기 조 본문이 덜 실리거나(갈래 칸 사본이 앞 조각뿐인 조 — 53조·24조 등) 덧붙이기 별표 칸이 전체 상한에서
  // 덜렸다(11-09 측정 8·7건). 집행(#337)은 둔다 — 위반 조치 꼬리가 갈래 칸 쪽엔 없다.
  function branchCovers(branch) {
    const cover = new Map();
    (branch || []).forEach(function (b) { const k = famOf(b.doc_name) + '|' + unitKey(b.article_no); if (k && !cover.has(k)) cover.set(k, b); });
    return function (x) {
      const b = cover.get((x.fam || famOf(x.doc_name)) + '|' + x.key);
      if (!b) return false;
      if (b._full === true) return true;   // 통째 보강(CiteVerify.expandArticles)이 조 전체를 실었다
      return Array.isArray(x.ids) && x.ids.length === 1 && x.ids[0] === b.id;   // 한 조각짜리 조 — 같은 조각
    };
  }
  async function fetchAddOns(lists, fetchers, opts) {
    opts = opts || {};
    lists = lists || {};
    const branch = lists.branch || [];
    const main = await fetchAddOnsOne(lists, fetchers, opts);
    if (!branch.length) return main;
    const budget = opts.budget != null ? opts.budget : ADDON_OPTS.budgetChars;
    const room = budget - (main.budgetUsed || 0);
    const p = main.parts;
    const dupOf = branchCovers(branch);
    let dup = 0;
    const keep = function (xs) { return (xs || []).filter(function (x) { if (!dupOf(x)) return true; dup++; return false; }); };
    const k = { deleg: keep(p.deleg), xref: keep(p.xref), apply: keep(p.apply), neighbor: keep(p.neighbor) };
    const pack = function (q) {
      const o = packAddOns({ deleg: k.deleg.concat(q ? q.deleg : []), xref: k.xref.concat(q ? q.xref : []), neighbor: k.neighbor, annex: p.annex, addendum: p.addendum,
        apply: k.apply.concat(q ? q.apply : []), enforce: p.enforce, spillItems: p.spillItems });
      o.branchDup = dup;   // 측정용 — 갈래 칸과 겹쳐 뺀 덧붙이기 항목 수
      return o;
    };
    if (room <= 0) { if (!dup) return main; const o = pack(null); o.budgetUsed = main.budgetUsed || 0; return o; }
    const excl = new Set();
    delegationBases([lists.extra || [], lists.spill || [], lists.rag || []]).forEach(function (b) { excl.add(b.fam + '|' + b.key); });
    (p.deleg || []).concat(p.xref || [], p.apply || [], p.enforce || []).forEach(function (x) { excl.add(x.fam + '|' + x.key); });
    (p.neighbor || []).forEach(function (x) { excl.add(famOf(x.doc_name) + '|' + x.key); });
    const lenOf = function (xs, tail) { return (xs || []).reduce(function (a, x) { return a + x.doc_name.length + x.article_no.length + tail(x).length + x.content.length + 20; }, 0); };
    const dMax = Object.assign({}, DELEG_OPTS, opts.deleg || {}).maxChars, aMax = Object.assign({}, APPLY_OPTS, opts.apply || {}).maxChars;
    const br = await fetchAddOnsOne({ extra: branch, spill: [], rag: [] }, fetchers, Object.assign({}, opts, {
      budget: room, exclude: excl, neighbor: false, addendum: false, annex: false, enforce: { on: false },
      deleg: Object.assign({}, opts.deleg || {}, { maxChars: Math.max(0, dMax - lenOf(p.deleg, delegTail)) }),
      apply: opts.apply === false ? false : Object.assign({}, opts.apply || {}, { maxChars: Math.max(0, aMax - lenOf(p.apply, applyTail)) }),
    }));
    const q = br.parts;
    const more = q.deleg.length || q.xref.length || q.apply.length;
    if (!more && !dup) return main;
    const out = pack(more ? q : null);
    out.budgetUsed = (main.budgetUsed || 0) + (more ? (br.budgetUsed || 0) : 0);
    out.branchItems = q.deleg.length + q.xref.length + q.apply.length;   // 측정용(#339) — 둘째 판에서 붙은 항목 수
    return out;
  }
  // 한 판 — opts.exclude = 이미 자료에 있는 것으로 칠 「법령군|조」(둘째 판이 첫 판의 근거·항목을 다시 고르지 않게). 없으면 종전 fetchAddOns와 같다.
  async function fetchAddOnsOne(lists, fetchers, opts) {
    opts = opts || {};
    const dOpts = Object.assign({}, DELEG_OPTS, opts.deleg || {});
    const xOpts = Object.assign({}, XREF_OPTS, opts.xref || {});
    const aOpts = Object.assign({}, APPLY_OPTS, opts.apply === false ? { on: false } : (opts.apply || {}));
    const budget = opts.budget != null ? opts.budget : ADDON_OPTS.budgetChars;
    const CV = root.CiteVerify;
    const merge = CV ? CV.mergeChunkTexts : function (p) { return p.join('\n'); };
    const soft = function (fn) { return Promise.resolve().then(fn).then(function (r) { return r || []; }, function () { return []; }); };
    const extra = lists.extra || [], spill = lists.spill || [], rag = lists.rag || [];
    const bases = delegationBases([extra, spill, rag]);
    const present = new Set(bases.map(function (b) { return b.fam + '|' + b.key; }));
    (opts.exclude || []).forEach(function (k) { present.add(k); });
    // 집행 조문(#337) — 씨앗은 extra·spill만(D3). 조회는 위임 조회와 동시에 시작하고, 채우기 맨 뒤에서 기다린다. 꺼져 있거나 채우기 순서에 없거나
    // 호출자가 citers를 넘기지 않으면(/law — D7) 후보도 조회도 없다.
    const eOpts = Object.assign({}, ENFORCE_OPTS, opts.enforce || {});
    const enfOn = !!(eOpts.on && fetchers.citers && (opts.fillOrder || ADDON_OPTS.fillOrder).indexOf('enforce') >= 0);
    const enfP = enfOn ? enforceCandidates({ extra: extra, spill: spill, rag: rag }, present, fetchers, opts.question, eOpts, soft, merge) : Promise.resolve([]);
    // L8 경과조치(#290): 발동 A(질문 낱말)는 조회 전에 본다 — 안 걸리면 DB 왕복 0. 조회는 근거 문서들의 현행 부칙 조각 한 번, 위임 조회와 동시에
    const aBases = (opts.addendum !== false && fetchers.addendaRows && addendumWanted(opts.question)) ? addendumBases([extra, spill, rag]) : null;
    const addP = aBases && aBases.docs.length ? soft(function () { return fetchers.addendaRows(aBases.docs); }) : Promise.resolve([]);
    const nt = opts.neighbor === false ? null : neighborTarget([extra, spill, rag]);
    const docP = nt ? soft(function () { return fetchers.docArticles(nt.doc_name); }) : Promise.resolve([]);
    let rows = [];
    if (bases.length && opts.deleg !== false) {
      const fams = [], keys = [];
      bases.forEach(function (b) { if (fams.indexOf(b.fam) === -1) fams.push(b.fam); if (keys.indexOf(b.key) === -1) keys.push(b.key); });
      rows = await soft(function () { return fetchers.delegations(fams, keys); });
    }
    const cand = pickDelegations(bases, rows, present, dOpts);
    const taken = {};
    cand.down.concat(cand.up).forEach(function (it) { taken[it.fam + '|' + it.key] = 1; });
    // L9 준용(#300) 후보 — 위임 후보처럼 taken에 넣어 공통 인용 후보에서 뺀다(채택 전 단계에서 빼야 L3′의 3칸이 준용과 겹쳐 줄지 않는다).
    // 같은 고시(L4)가 근거만으로 이미 「전부」 모드면 그 문서의 준용 대상은 후보에서부터 뺀다(설계 D6-b) — 어차피 전부 들어올 조를 이름만 바꿔 예산을
    // 먼저 쓰는 꼴이라, 개발 q01에서 26조(5G 특화망 준용규정)의 대상 18~23조가 앞서 들어가 전부 모드가 가져올 10·11·12·16·17조(준용규정 자신)를 밀어냈다(10-13).
    // 꺼져 있거나(opts.apply === false) 채우기 순서에 apply가 없으면 후보도 만들지 않는다 — taken만 돌면 공통 인용에서 빠지는 손실만 남는다(허점 점검 15).
    const fillOrder = opts.fillOrder || ADDON_OPTS.fillOrder;
    const docRows = nt ? await docP : [];
    const nbWhole = nt ? neighborWhole(docRows, nt.keys, opts.neighborOpts) : false;
    const ac = (aOpts.on === false || fillOrder.indexOf('apply') < 0) ? []
      : pickApply([extra, spill, rag], present, taken, opts.question, Object.assign({}, aOpts, nbWhole ? { skipDoc: nt.doc_name } : {}));
    ac.forEach(function (it) { taken[it.fam + '|' + it.key] = 1; });
    const xc = opts.xref === false ? [] : pickXrefs([extra, spill, rag], present, taken, xOpts);
    const want = cand.down.concat(cand.up).concat(ac).concat(xc.map(function (x) { return Object.assign({ sec: 'xref' }, x); }));
    // 문서명을 모르는 법령군은 한 번에 현행 문서명을 받아 그 문서만 조회한다 — 「'법령군(%' + 조」 조회는 현행 조각 4만여 행을 훑었다
    // (실행 계획 버퍼 9,124·40~115ms, 문항당 최대 12개 동시 → 문서명 지정 시 버퍼 212·1.2ms, Fable 재검토 §3④)
    const docOf = {};
    const needFams = [];
    want.forEach(function (it) { if (!it.doc && needFams.indexOf(it.fam) === -1) needFams.push(it.fam); });
    if (needFams.length && fetchers.familyDocs) {
      (await soft(function () { return fetchers.familyDocs(needFams); })).forEach(function (r) {
        if (r && r.law_name && r.doc_name) docOf[r.law_name] = docOf[r.law_name] ? laterDoc(docOf[r.law_name], r.doc_name) : r.doc_name;
      });
    }
    const got = await Promise.all(want.map(function (it) {
      return soft(function () { return fetchers.familyArticle(it.fam, it.key, it.doc || docOf[it.fam] || null); });
    }));
    const ready = { down: [], up: [], xref: [], apply: [] };
    want.forEach(function (it, i) {
      const rs = got[i].filter(function (r) {
        return r && famOf(r.doc_name) === it.fam && !FILE_DOC_RE.test(r.doc_name || '') && (String(r.article_no || '').match(/^(\d+조(?:의\d+)?)/) || [])[1] === it.key;
      });
      if (!rs.length) return;                                   // 현행 문서에 그 조가 없다(위임 표가 낡음) — 조용히 건너뜀
      let doc = rs[0].doc_name;
      rs.forEach(function (r) { doc = laterDoc(doc, r.doc_name); });   // 같은 법령군이 여럿이면 문서명 끝 시행일이 늦은 쪽
      const mine = rs.filter(function (r) { return r.doc_name === doc; }).sort(function (a, b) { return (a.chunk_index || 0) - (b.chunk_index || 0); });
      if (ADDON_SKIP_ARTNO_RE.test(mine[0].article_no || '')) return;
      const isX = it.sec === 'xref', isA = it.sec === 'apply';
      const per = isA ? aOpts : isX ? xOpts : dOpts;
      const use = addonUse(mine, per);
      let content = clipArticle(merge(use.map(function (r) { return r.content || ''; })), per);
      if (mine.length > use.length) content += '\n(※ 이 조문은 전체 ' + mine.length + '조각 중 앞 ' + use.length + '조각만 실었습니다. 보이지 않는 항·호가 있을 수 있습니다.)';
      const slot = isA ? 'apply' : isX ? 'xref' : it.dir;
      const lim = isA ? aOpts.max : isX ? xOpts.max : it.dir === 'down' ? dOpts.down : dOpts.up;
      if (ready[slot].length >= lim) return;
      ready[slot].push(Object.assign({}, it, { doc_name: doc, article_no: mine[0].article_no, content: content, ids: use.map(function (r) { return r.id; }) }));
    });
    let used = spill.reduce(function (a, c) { return a + String(c.content || '').length; }, 0);
    let delegUsed = 0;
    const items = spill.map(function (c) { return { sec: 'spill', fam: famOf(c.doc_name), key: unitKey(c.article_no) || '' }; });
    const dPick = { down: [], up: [] }, xref = [], neighbor = [], apply = [];
    let applyUsed = 0;
    const chosen = new Set();   // 문서|조 — 한 조가 두 칸으로 갈리지 않게(설계 H13): 위임·공통 인용·같은 고시끼리도 한 번만
    const fits = function (len) { if (used + len > budget) return false; used += len; return true; };
    const putDeleg = function (dir) {
      ready[dir].forEach(function (x) {
        const len = x.doc_name.length + x.article_no.length + delegTail(x).length + x.content.length + 20;
        if (chosen.has(x.doc_name + '|' + x.key) || delegUsed + len > dOpts.maxChars || !fits(len)) return;
        delegUsed += len; chosen.add(x.doc_name + '|' + x.key);
        dPick[dir].push(x);
      });
    };
    const putApply = function () {
      ready.apply.forEach(function (x) {
        const len = x.doc_name.length + x.article_no.length + applyTail(x).length + x.content.length + 20;
        if (chosen.has(x.doc_name + '|' + x.key) || applyUsed + len > aOpts.maxChars || !fits(len)) return;
        applyUsed += len; chosen.add(x.doc_name + '|' + x.key);
        apply.push(x);
      });
    };
    const putXref = function () {
      ready.xref.forEach(function (x) {
        const len = x.doc_name.length + x.article_no.length + xrefTail(x).length + x.content.length + 20;
        if (chosen.has(x.doc_name + '|' + x.key) || !fits(len)) return;
        chosen.add(x.doc_name + '|' + x.key);
        xref.push(x);
      });
    };
    // 별표 칸 — 이미 고른 덧붙인 조문(상한 구제 → 위임 아래·위 → 공통 인용)의 첫 별표 인용. 종전 별표 2칸(RAG → 정밀검색 순 인용 앞 두 개,
    // 각 파일의 buildAnnexContext)에 이미 든 것은 뺀다. 종전 2칸은 덧붙이기와 무관하게 1차 이전과 같은 입력으로 돈다.
    // 고르기 전 후보(조회해 둔 조문 전부)의 첫 별표를 미리 받아 두고, 실제로 고른 조문의 첫 별표가 그것과 다를 때만 다시 받는다.
    const useAnnex = ADDON_OPTS.annex && opts.annex !== false && !!fetchers.annexRows;
    // 종전 2칸 입력(각 파일 buildAnnexContext — RAG → 정밀검색)과 같은 순서. 갈래 칸(#339)은 그 입력에 안 넣으므로 여기서도 안 센다
    // opts.baseAnnex(2026-12-08) = 종전 2칸에 **실제로 실린** 별표 열쇠 「문서명|번호」 목록(또는 그 약속·그것을 돌려주는 함수 — 각 파일 buildAnnexContext의 units). 주면 별표 칸을
    // 채울 때 그것으로 바꾼다: 종전 2칸이 조각 없는 별표를 건너뛰게 되어(ANNEX_OPTS.skipEmpty) 「인용 앞 두 개」 어림과 실제가 달라질 수 있고, 질문이 지목한
    // 별표(#335)는 어림에 처음부터 없었다. 안 주면(/law·사내 이식 전) 종전 어림 그대로. skipEmpty를 끄면 줘도 안 쓴다 — 끔 = 종전과 글자까지 같게
    // (종전 2칸이 빈 별표를 그대로 차지하는 동안은 「앞 두 개」 어림이 그 허상 별표를 이 칸에서도 빼 주어 오히려 맞다).
    let baseAnnex = new Set(annexWanted(rag.concat(extra)).slice(0, ANNEX_MAX_UNITS).map(function (w) { return w.doc_name + '|' + w.no; }));
    const annexCands = function (list) { return annexWanted(list).filter(function (w) { return !baseAnnex.has(w.doc_name + '|' + w.no); }); };
    const firstAnnex = function (list) { return annexCands(list)[0] || null; };
    const loadAnnex = function (w) {
      return soft(function () { return fetchers.annexRows(w.doc_name, w.no); }).then(function (rs) { return annexBlock(w.doc_name, w.no, rs, opts.question); });
    };
    const guess = useAnnex ? firstAnnex(spill.concat(ready.down).concat(ready.up).concat(ready.xref)) : null;
    const guessP = guess ? loadAnnex(guess) : Promise.resolve(null);
    let annex = null;
    for (const step of fillOrder) {
      if (step === 'down' || step === 'up') putDeleg(step);
      else if (step === 'apply') putApply();
      else if (step === 'xref') putXref();
      else if (step === 'neighbor') {
        // 준용(L9)으로 이미 고른 그 문서의 조는 남은 합(전부 모드 판정)·후보에서 뺀다 — 앞뒤 조의 씨앗은 아니다(근거의 앞뒤만, 한 걸음 — 허점 점검 16·설계 D6)
        const applyKeys = nt ? apply.filter(function (x) { return x.doc_name === nt.doc_name; }).map(function (x) { return x.key; }) : [];
        const neighborCands = nt ? pickNeighbors(docRows, nt.keys, Object.assign({}, opts.neighborOpts || {}, { exclude: applyKeys })) : [];
        neighborCands.forEach(function (x) {
          const len = x.doc_name.length + x.article_no.length + x.content.length + 20;
          if (chosen.has(x.doc_name + '|' + x.key) || !fits(len)) return;
          chosen.add(x.doc_name + '|' + x.key);
          neighbor.push(x);
        });
        neighbor.sort(function (a, b) { return cmpArt(a.key, b.key); });
      } else if (step === 'annex' && useAnnex) {
        if (opts.baseAnnex && ANNEX_OPTS.skipEmpty) {
          // 목록·약속·그것을 돌려주는 함수(호출 파일이 별표 동반을 덧붙이기보다 뒤에 시작해도 되게) — 실패하면 종전 어림 그대로
          const real = await Promise.resolve().then(function () { return typeof opts.baseAnnex === 'function' ? opts.baseAnnex() : opts.baseAnnex; })
            .then(function (r) { return Array.isArray(r) ? r : null; }, function () { return null; });
          if (real) baseAnnex = new Set(real);
        }
        // 첫 후보의 조각이 없으면(문서에 그 번호 별표가 없음) 다음 후보를 본다(ANNEX_OPTS.skipEmpty, addonTries개까지) — 종전엔 첫 후보만 보고 칸을 비웠다.
        // 조각은 있는데 예산에 안 들어가면 종전대로 거기서 끝(다음 후보로 넘어가지 않는다).
        const cands = annexCands(spill.concat(dPick.down).concat(dPick.up).concat(xref)).slice(0, ANNEX_OPTS.skipEmpty ? Math.max(1, ANNEX_OPTS.addonTries) : 1);
        for (const w of cands) {
          const blk = guess && w.doc_name === guess.doc_name && w.no === guess.no ? await guessP : await loadAnnex(w);
          if (!blk) continue;
          if (fits(blk.text.length + 20)) annex = blk;
          break;
        }
      }
    }
    const deleg = dPick.down.concat(dPick.up);
    // 집행 조문(#337) — 다른 칸을 다 채운 뒤(기본 순서 맨 뒤). 따로 몫 eOpts.maxChars, 이미 근거·다른 덧붙이기에 든 조는 뺀다.
    const enforce = [];
    if (enfOn) {
      let enfUsed = 0;
      // 행 폴백 (b)의 위반 조문(from)이 위임·공통 인용 등 다른 칸에 이미 실렸으면 「원문 없음」 꼬리는 거짓 — 그 조를 씨앗으로 (a) 꼴로 바꾼다(#337-보론).
      // chosen은 채운 항목만 담고, 덜 때 집행이 맨 먼저 빠지므로 집행이 남으면 그 조도 남는다.
      const chosenFam = new Set();
      chosen.forEach(function (k) { const i = k.lastIndexOf('|'); chosenFam.add(famOf(k.slice(0, i)) + '|' + k.slice(i + 1)); });
      (await enfP).map(function (x) {
        if (x.via !== 'row' || !x.fallback) return x;
        const hit = x.from.filter(function (k) { return chosenFam.has(x.fam + '|' + k); });
        return hit.length ? Object.assign({}, x, { fallback: false, seed: { fam: x.fam, key: hit[0] } }) : x;
      }).forEach(function (x) {
        const len = x.doc_name.length + x.article_no.length + enforceTail(x).length + x.content.length + 20;
        if (enforce.length >= eOpts.max || chosen.has(x.doc_name + '|' + x.key) || enfUsed + len > eOpts.maxChars) return;
        enfUsed += len; chosen.add(x.doc_name + '|' + x.key);
        enforce.push(x);
      });
    }
    // L8 — 자료에 이미 든 부칙 단위는 빼고(정밀검색 상위 5가 통째로 실을 수 있다), #283 예산(budget) 밖의 따로 몫 ADDENDUM_OPTS.budgetChars
    let addendum = [];
    if (aBases) {
      const presentUnits = new Set();
      [extra, spill, rag].forEach(function (list) { (list || []).forEach(function (c) { if (c && /^부칙/.test(c.article_no || '')) presentUnits.add(c.doc_name + '|' + c.article_no); }); });
      addendum = pickAddenda(addendumCandidates(await addP, aBases, presentUnits, opts.question));
    }
    const packed = packAddOns({ deleg: deleg, xref: xref, neighbor: neighbor, annex: annex, addendum: addendum, apply: apply, enforce: enforce, spillItems: items });
    packed.budgetUsed = used;   // 갈래 칸 둘째 판(#339)이 남은 예산을 셀 때만 읽는다 — 글·항목은 그대로
    return packed;
  }
  // 집행 조문 후보 조회(#337) — 행 항목 → C1 항목 순(D6), 조문 조각까지 받아 둔다(채우기는 fetchAddOns). 근거에 이미 있는 조는 뺀다.
  async function enforceCandidates(lists, present, fetchers, question, eOpts, soft, merge) {
    const CV = root.CiteVerify;
    const cands = [], seen = {};
    const push = function (it) {
      const k = it.fam + '|' + it.key;
      if (present.has(k) || seen[k]) return;
      seen[k] = 1;
      cands.push(it);
    };
    enforceRowTargets(lists, question, eOpts).forEach(push);
    const seeds = eOpts.c1 ? delegationBases([lists.extra, lists.spill]).slice(0, eOpts.maxSeeds) : [];   // C1 끔(§8 E1) = 씨앗·citers 조회 없음
    const cit = await Promise.all(seeds.map(function (sd) { return soft(function () { return fetchers.citers(sd.doc_name, sd.key); }); }));
    seeds.forEach(function (sd, i) {
      cit[i].forEach(function (r) {
        const an = String(r.article_no || '');
        const ek = (an.match(/^(\d+조(?:의\d+)?)/) || [])[1];
        if (!ek || ek === sd.key || r.doc_name !== sd.doc_name) return;
        if ((CV && CV.isSanctionTitle(an)) || ADDON_SKIP_ARTNO_RE.test(an)) return;   // 제재 조문은 역참조 제재 칸 몫, 정의·목적은 늘 뺀다
        if (enforceTargets(r.content, eOpts).indexOf(sd.key) < 0) return;
        push({ fam: famOf(r.doc_name), key: ek, doc: r.doc_name, via: 'c1', seed: { fam: sd.fam, key: sd.key } });
      });
    });
    const want = cands.slice(0, eOpts.max + 2);
    const docOf = {};
    const needFams = [];
    want.forEach(function (it) { if (!it.doc && needFams.indexOf(it.fam) < 0) needFams.push(it.fam); });
    if (needFams.length && fetchers.familyDocs) {
      (await soft(function () { return fetchers.familyDocs(needFams); })).forEach(function (r) {
        if (r && r.law_name && r.doc_name) docOf[r.law_name] = docOf[r.law_name] ? laterDoc(docOf[r.law_name], r.doc_name) : r.doc_name;
      });
    }
    const got = await Promise.all(want.map(function (it) {
      return soft(function () { return fetchers.familyArticle(it.fam, it.key, it.doc || docOf[it.fam] || null); });
    }));
    const out = [];
    want.forEach(function (it, i) {
      const rs = got[i].filter(function (r) {
        return r && famOf(r.doc_name) === it.fam && !FILE_DOC_RE.test(r.doc_name || '') && (String(r.article_no || '').match(/^(\d+조(?:의\d+)?)/) || [])[1] === it.key;
      });
      if (!rs.length) return;
      let doc = rs[0].doc_name;
      rs.forEach(function (r) { doc = laterDoc(doc, r.doc_name); });
      const mine = rs.filter(function (r) { return r.doc_name === doc; }).sort(function (a, b) { return (a.chunk_index || 0) - (b.chunk_index || 0); });
      if (ADDON_SKIP_ARTNO_RE.test(mine[0].article_no || '')) return;
      const use = addonUse(mine, eOpts);
      let content = clipArticle(merge(use.map(function (r) { return r.content || ''; })), eOpts);
      if (mine.length > use.length) content += '\n(※ 이 조문은 전체 ' + mine.length + '조각 중 앞 ' + use.length + '조각만 실었습니다. 보이지 않는 항·호가 있을 수 있습니다.)';
      out.push(Object.assign({}, it, { sec: 'enforce', doc_name: doc, article_no: mine[0].article_no, content: content, ids: use.map(function (r) { return r.id; }) }));
    });
    return out;
  }
  // 덧붙인 것 → 결과 꼴. parts는 trimAddOns가 다시 묶을 재료(호출측은 쓰지 않는다).
  function packAddOns(p) {
    const deleg = p.deleg || [], xref = p.xref || [], neighbor = p.neighbor || [], annex = p.annex || null, addendum = p.addendum || [], apply = p.apply || [];
    const enforce = p.enforce || [];
    const items = (p.spillItems || []).slice();
    deleg.forEach(function (x) { items.push({ sec: 'deleg', dir: x.dir, fam: x.fam, key: x.key }); });
    apply.forEach(function (x) { items.push({ sec: 'apply', fam: x.fam, key: x.key, base: { fam: x.base.fam, key: x.base.key } }); });   // L9(#300) — base는 측정용
    xref.forEach(function (x) { items.push({ sec: 'xref', fam: x.fam, key: x.key }); });
    neighbor.forEach(function (x) { items.push({ sec: 'neighbor', fam: famOf(x.doc_name), key: x.key }); });
    if (annex) items.push({ sec: 'annex', fam: famOf(annex.doc_name), key: annex.key });
    addendum.forEach(function (x) { items.push({ sec: 'addendum', fam: x.fam, key: x.unit + '제' + x.art }); });   // 열쇠는 판정기 꼴 「부칙제N호제M조」(#290)
    enforce.forEach(function (x) { items.push({ sec: 'enforce', fam: x.fam, key: x.key, seed: { fam: x.seed.fam, key: x.seed.key }, via: x.via }); });   // #337 — seed·via는 측정·사내 대조용
    const parts = { deleg: deleg, xref: xref, neighbor: neighbor, annex: annex, addendum: addendum, apply: apply, enforce: enforce, spillItems: p.spillItems || [] };
    const enforceRow = enforce.filter(function (x) { return x.via === 'row'; }).length;
    if (!deleg.length && !xref.length && !neighbor.length && !annex && !addendum.length && !apply.length && !enforce.length) {
      return { text: '', chunks: [], ids: [], deleg: [], items: items, chars: 0, annexCites: [], annexSources: [], parts: parts, addendum: 0, apply: 0, enforce: 0, enforceRow: 0 };
    }
    const text = buildAddOnContext(deleg, neighbor, xref, annex, addendum, apply, enforce);
    const chunks = [], ids = [];
    // 집행 조문(#337)은 맨 뒤 — 인용 대조 조각 id 목록(대시보드 verify-citations 120개 상한)에서 가장 먼저 잘리는 자리
    deleg.concat(apply).concat(xref).concat(neighbor).concat(annex ? [annex] : []).concat(addendum).concat(enforce).forEach(function (x) {
      // 부칙 항목(#290)은 article_no가 단위(「부칙 제20792호(20250318)」), content는 그 조만 — 판정기가 단위로 읽고 조 머리로 다시 자른다
      chunks.push({ id: x.ids[0], doc_name: x.doc_name, article_no: x.article_no, content: x.content,
        _addon: x === annex ? 'annex' : x.unit ? 'addendum' : x.sec === 'xref' ? 'xref' : x.sec === 'apply' ? 'apply' : x.sec === 'enforce' ? 'enforce' : x.dir ? 'deleg' : 'neighbor' });
      x.ids.forEach(function (id) { if (typeof id === 'number' && ids.indexOf(id) === -1) ids.push(id); });
    });
    // L7 조문이 가리키는 별표(타 법령 인용 제외) — 측정용(설계 H6)
    const annexCites = [];
    deleg.forEach(function (x) {
      annexWanted([x]).forEach(function (w) { const t = famOf(w.doc_name) + ' 별표 ' + w.no; if (annexCites.indexOf(t) === -1) annexCites.push(t); });
    });
    return { text: text, chunks: chunks, ids: ids, deleg: chunks.filter(function (c) { return c._addon === 'deleg'; }),
      items: items, chars: text.length, annexCites: annexCites, annexSources: annex ? [annex.source] : [], parts: parts, addendum: addendum.length, apply: apply.length,
      enforce: enforce.length, enforceRow: enforceRow };
  }
  // 참조 자료 전체 상한 — otherChars(덧붙이기 구역을 뺀 나머지 참조 자료 글자 수) + 덧붙이기 구역이 maxTotalChars를 넘으면
  // 비싼 것·우선순위가 낮은 것부터(집행 조문 → 경과조치 → 덧붙인 조문의 별표 → 같은 고시 → 준용 → 공통 인용 → 위 → 아래, 각각 뒤에서) 덜어 다시 묶는다. 설계의
  // 「최대 48K 토큰」을 문항마다 지키는 장치. 2차에서 별표를 맨 앞에 — 1차는 넘친 원인(별표 9.8K자)은 두고 조문을 덜어 냈다(재검토 §1-6 i30).
  // 덧붙이기 구역 앞의 글(상위 15·정밀검색·역참조·별표 등)은 건드리지 않는다. 덜어낼 것이 없으면 그대로 둔다. trimmed = 덜어 낸 개수.
  function trimAddOns(ao, otherChars, maxTotal) {
    const cap = maxTotal != null ? maxTotal : ADDON_OPTS.maxTotalChars;
    if (!ao || !ao.text || !ao.parts || (otherChars || 0) + ao.text.length <= cap) return ao;
    const p = ao.parts;
    let annex = p.annex || null;
    const deleg = (p.deleg || []).slice(), xref = (p.xref || []).slice(), neighbor = (p.neighbor || []).slice(), addendum = (p.addendum || []).slice(), apply = (p.apply || []).slice();
    const enforce = (p.enforce || []).slice();
    const count = function () { return deleg.length + xref.length + neighbor.length + (annex ? 1 : 0) + addendum.length + apply.length + enforce.length; };
    const before = count();
    let cur = ao;
    while (count() && (otherChars || 0) + cur.text.length > cap) {
      // 집행 조문(#337)을 가장 먼저, 그다음 L8 경과조치(#290) — 둘 다 따로 몫이라 다른 칸보다 앞서 덜어 내고, 새 칸·낮은 정밀도인 집행이 경과조치보다
      // 먼저다(판정 52조빈틈 D6, 운영자 결정 ① 11-03 — 시험 꼴 「경과조치 먼저」는 부칙 6항목을 잃었다).
      // 준용(L9, #300-보론3)은 같은 고시 뒤·공통 인용 앞에 덜어 낸다 — 채우기(공통 인용 → 준용)와 거꾸로
      if (enforce.length) enforce.pop(); else if (addendum.length) addendum.pop(); else if (annex) annex = null; else if (neighbor.length) neighbor.pop(); else if (apply.length) apply.pop(); else if (xref.length) xref.pop(); else deleg.pop();
      cur = packAddOns({ deleg: deleg, xref: xref, neighbor: neighbor, annex: annex, addendum: addendum, apply: apply, enforce: enforce, spillItems: p.spillItems });
    }
    cur.trimmed = before - count();
    return cur;
  }

  // ── 프롬프트 컨텍스트 문구 ─────────────────────────────────────────────
  // 조문 참조 블록. 2026-09-25 통일(운영자 결정): 대시보드가 6월부터 붙이던 "(시맨틱: NN%)" 점수 표기는 뺀다 —
  // 참조 순서 자체가 융합 점수순이고, 점수는 trgm·시맨틱으로 잡힌 조각에만 붙어 키워드로 잡힌 조각이 약해 보이는 편향이 있었다.
  function buildRagContext(chunks) {
    if (!chunks || chunks.length === 0) return '';
    const items = chunks.map(function (c, i) {
      const meta = [];
      if (c.article_no) meta.push('조항: ' + c.article_no);
      if (c.notice_no) meta.push('고시번호: ' + c.notice_no);
      // 보도자료는 effective_date가 '발표일'이다(#155-보론2) — 시행일이라 적으면 모델이 제도 시행일로 오독한다
      if (c.effective_date) meta.push((/보도자료/.test(c.doc_category || '') ? '발표일: ' : '시행일: ') + c.effective_date);
      const metaStr = meta.length ? ' [' + meta.join(' | ') + ']' : '';
      return '[참조 ' + (i + 1) + '] 출처: ' + c.doc_name + ' (' + (c.doc_category || '') + ')' + metaStr + '\n' + c.content;
    });
    return '\n\n---\n\n[RAG 검색 결과 — 질문과 관련된 실제 법령·고시 원문]\n아래 내용은 질문과 의미적으로 유사한 문서 청크를 검색한 결과입니다. 반드시 아래 원문을 최우선으로 인용하고, 조항 번호와 내용이 일치하는지 확인하여 답변하세요:\n\n' + items.join('\n\n---\n\n');
  }
  // 법령요약(kb_chunks) 블록. 2026-09-25 통일: 대시보드판 지시문(3문장)으로 — 봇판은 1문장으로 줄여 적혀 있었다.
  function buildKbContext(rows) {
    if (!rows || rows.length === 0) return '';
    const items = rows.map(function (r, i) {
      const meta = [];
      if (r.law_type) meta.push(r.law_type);
      if (r.law_number) meta.push('법령번호: ' + r.law_number);
      if (r.enforcement_date) meta.push('시행일: ' + r.enforcement_date);
      const metaStr = meta.length ? ' [' + meta.join(' | ') + ']' : '';
      return '[법령요약 ' + (i + 1) + '] ' + (r.title || '') + metaStr + '\n' + (r.content || '');
    });
    return '\n\n---\n\n[법령·규제 요약 지식베이스 — 현행 법령·고시·훈령 요약/실무]\n' +
      '아래는 공개된 법령·고시·훈령을 정리한 요약·적용범위·실무 체크리스트·소관부처 문서(현행본)입니다. ' +
      '법의 취지·실무 대응·담당부처를 물을 때 활용하세요. ' +
      '단, 정확한 조문 번호·문구 인용은 위 RAG 조문 원문을 최우선으로 하고, 이 요약은 실무 맥락 보강용으로 쓰세요:\n\n' +
      items.join('\n\n---\n\n');
  }

  // ── 시행 전 제정 법령(#311, 2026-10-15) — 현행판 없이 시행예정판만 있는 새 법령의 원문을 자문 문맥에 넣는다 ──
  // 검색 RPC 5개(match_chunks_semantic·match_law_articles_semantic·search_chunks_trgm·search_chunks_keywords·search_law_articles_kw)는
  // status='current'만 보고, 시행예정 구역(app.js buildPendingContext·rag.ts fetchPendingContext)은 검색에 걸린 **현행** 문서의 다음 판만 찾는다
  // → 현행판이 없는 새 제정법(law_pending.watch_doc_name 없음)은 원문이 KB에 있어도 어떤 질문으로도 문맥에 들어올 길이 없었다. 10-14 「AI DC 구축
  // 절차·인허가」(chat_logs cbff082c): 인공지능 데이터센터 특별법 38조각이 있었는데 요약 문서만으로 답하며 「원문 확인 권장」을 5번 달았다.
  // 상위 15·조문 정밀검색·확장어·덧붙이기(#283)는 그대로 두고 시행예정 구역 바로 뒤에 따로 싣는다(검색 순위 변경 없음). 관련 판정은 둘 중 하나:
  //  G1 같은 요청의 법령요약 검색 상위 5에 그 법령의 요약 문서(제목이 법령명으로 시작)가 있다 — 「AI DC」처럼 약칭이라 조문 임베딩이 못 잡는
  //     질문을 요약 검색이 잡는다(cbff082c: 법 안 최고 유사도 0.431 < 무관한 「무선국 준공신고」 0.459, 요약 검색은 1위). 158문항 거짓 양성 0.
  //  G2 법 안 조각 최고 유사도(voyage-4-lite, 질문 그대로 — match_chunks_semantic과 같은 임베딩) ≥ minSim — 요약 문서가 없는 새 법령의 예비 길.
  //     무관 153문항 최고 0.459(짧은 제17조 「전자파 영향 측정 장비」가 무선국 질문을 끈다), AIDC 질문 5개 0.547~0.648.
  // 고르기: 조 단위로 묶어(겹친 조각은 CiteVerify.mergeChunkTexts로 한 번만, 부칙 제외 — 장 제목 조각은 같은 조 열쇠라 그 조 앞에 붙는다)
  // 합이 남은 예산(maxChars) 이하면 전문, 넘으면 조의 최고 유사도 순으로 예산까지 — 싣는 순서는 조 번호 순. 법 안 유사도는 평탄해(cbff082c에서
  // 제19조 전력계통영향평가 특례가 15위) 몇 개만 고르면 핵심 조가 빠지므로 예산은 짧은 새 법령이 통째 들어갈 만큼(특별법 본칙 ≈11.1K자).
  // 이 구역은 전체 상한(trimAddOns)의 「나머지 길이」에 넣지 않는다(두 채널 — 덧붙이기가 이 구역 때문에 먼저 덜리지 않게, #303과 같은 취지)
  // 역참조·별표·덧붙이기의 입력에도 넣지 않는다. 조각 id는 인용 대조 목록 맨 뒤에 붙인다. 끄려면 on=false.
  //  G0 번호 지목(#311-보론, 2026-10-15) — 질문이 「인공지능 데이터센터 특별법 제18조」처럼 그 법령의 조를 이름과 번호로 지목했다(fetchNamedArticles의
  //     pendingNamed, 호출측이 f.named로 넘김). 요약·유사도 판정과 상관없이 싣고, 예산을 넘으면 지목한 조를 먼저 담는다. 머리 줄에 「질문이 지목한
  //     조문」을 적는다(지목이 없으면 구역 글자는 종전과 같다). 같은 날 텔레그램 /law도 이 구역을 같은 함수로 붙인다(rag.ts buildLawQueryContext).
  const PENDING_NEW_OPTS = { on: true, minSim: 0.50, maxChars: 12000, maxLaws: 2, maxDocs: 6, matchCount: 80 };
  function pnNorm(s) { return String(s || '').replace(/[\s·ㆍ‧•]/g, ''); }
  function pnDate(d) {
    const s = String(d || '').replace(/\D/g, '');
    return s.length === 8 ? Number(s.slice(0, 4)) + '.' + Number(s.slice(4, 6)) + '.' + Number(s.slice(6, 8)) + '.' : String(d || '');
  }
  // 문서명 「법령명(종류)(제N호)(시행일)」의 종류 — 「법률」·「대통령령」·「과학기술정보통신부고시」
  function pnType(docName) { const m = String(docName || '').match(/^[^(]+\(([^()]+)\)/); return m ? m[1] : ''; }
  // 조 열쇠 — '18조(인허가등의 일괄처리)' → '18조', '16조의2(…)' → '16조의2', 부칙·별표 → null (조 묶기와 지목 조 대조가 같은 규칙)
  function pnKey(articleNo) { const m = String(articleNo || '').match(/^(\d+조(?:의\d+)?)/); return m ? m[1] : null; }
  // laws = [{ doc_name, law_name, law_no, enf_date, rows: [{ id, doc_name, chunk_index, article_no, content, similarity }] }] — rows는 그 문서의
  // 조각(유사도 내림차순, 최대 matchCount개). kbRows = 같은 요청의 법령요약 검색 결과(상위 5). today = 오늘(YYYYMMDD, KST) — 시행일이 지난 행은
  // 현행으로 승격 대기라(11:00 law_sync --promote) 「시행 예정」이라 적으면 틀리므로 뺀다. L.named = 질문이 지목한 그 법령의 조(['18조'], G0 — 선택).
  const PN_GATE_RANK = { named: 0, kb: 1, sim: 2 };
  // 조 단위 묶기(시행 전 제정 법령 #311·사업자 이용약관 구역 #312-보론2 공유) — 조각을 chunk_index 순으로 놓고 조 열쇠(pnKey)가 같은 것끼리 모아
  // 조 유사도 = 조각 최고, 본문 = 조각 전부를 merge(CiteVerify.mergeChunkTexts — 겹친 글은 한 번만)로. 열쇠 없는 행(부칙·별표)은 버린다.
  // 나오는 순서 = 그 문서에서 조가 처음 나온 순서. label = 괄호가 있는 첫 article_no(없으면 열쇠).
  function groupArticles(rows, merge) {
    const groups = {}, order = [];
    (rows || []).slice().sort(function (a, b) { return (a.chunk_index || 0) - (b.chunk_index || 0); }).forEach(function (r) {
      const k = pnKey(r.article_no);
      if (!k) return;
      if (!groups[k]) { groups[k] = { key: k, rows: [], sim: 0, label: '' }; order.push(k); }
      const g = groups[k];
      g.rows.push(r);
      g.sim = Math.max(g.sim, Number(r.similarity) || 0);
      if (!g.label && /\(/.test(String(r.article_no || ''))) g.label = r.article_no;
    });
    return order.map(function (k) {
      const g = groups[k];
      return { key: k, label: g.label || k, sim: g.sim, rows: g.rows, content: merge(g.rows.map(function (r) { return r.content || ''; })) };
    });
  }
  function pickPendingNew(laws, kbRows, today, opts) {
    const o = Object.assign({}, PENDING_NEW_OPTS, opts || {});
    const CV = root.CiteVerify;
    const merge = CV ? CV.mergeChunkTexts : function (p) { return p.join('\n'); };
    const kbTitles = (kbRows || []).map(function (r) { return pnNorm(String((r && r.title) || '').split('[')[0]); });
    const td = Number(String(today || '').replace(/\D/g, '')) || 0;
    const scored = (laws || []).filter(function (L) {
      return L && L.doc_name && !(td && Number(String(L.enf_date || '').replace(/\D/g, '')) <= td);
    }).map(function (L) {
      const nm = pnNorm(L.law_name || famOf(L.doc_name));
      const rows = (L.rows || []).filter(function (r) { return r && r.content && !/^부칙/.test(String(r.article_no || '')); });
      const top = rows.reduce(function (a, r) { return Math.max(a, Number(r.similarity) || 0); }, 0);
      const kb = nm.length >= 2 && kbTitles.some(function (t) { return t && t.indexOf(nm) === 0; });
      const named = (L.named || []).filter(function (k) { return rows.some(function (r) { return pnKey(r.article_no) === k; }); });
      return { L: L, rows: rows, full: (L.rows || []).length < o.matchCount, top: top, named: named,
        gate: named.length ? 'named' : (kb ? 'kb' : (top >= o.minSim ? 'sim' : null)) };
    }).filter(function (x) { return x.gate && x.rows.length; })
      .sort(function (a, b) { return PN_GATE_RANK[a.gate] - PN_GATE_RANK[b.gate] || b.top - a.top; })
      .slice(0, o.maxLaws);
    let left = o.maxChars;
    const out = [];
    scored.forEach(function (x) {
      const arts = groupArticles(x.rows, merge);
      const total = arts.reduce(function (a, t) { return a + t.content.length; }, 0);
      let picked = [];
      if (x.full && total <= left) picked = arts;
      else {
        let used = 0;
        const isNamed = function (t) { return x.named.indexOf(t.key) !== -1 ? 0 : 1; };   // 지목한 조 먼저(G0), 그다음 유사도 순
        arts.slice().sort(function (a, b) { return isNamed(a) - isNamed(b) || b.sim - a.sim || cmpArt(a.key, b.key); }).forEach(function (t) {
          if (used + t.content.length > left) return;
          used += t.content.length; picked.push(t);
        });
        picked.sort(function (a, b) { return cmpArt(a.key, b.key); });
      }
      if (!picked.length) return;
      left -= picked.reduce(function (a, t) { return a + t.content.length; }, 0);
      const p = { doc_name: x.L.doc_name, law_name: x.L.law_name || famOf(x.L.doc_name), law_no: x.L.law_no, enf_date: x.L.enf_date,
        type: pnType(x.L.doc_name), gate: x.gate, top: x.top, whole: x.full && picked.length === arts.length, count: arts.length, articles: picked };
      const named = x.named.filter(function (k) { return picked.some(function (t) { return t.key === k; }); });
      if (named.length) p.named = named;
      out.push(p);
    });
    return out;
  }
  function buildPendingNewContext(picked) {
    if (!picked || !picked.length) return '';
    const partial = picked.some(function (p) { return !p.whole; });
    const named = picked.some(function (p) { return p.named && p.named.length; });
    const blocks = picked.map(function (p) {
      const no = /^\d/.test(String(p.law_no || '')) ? '제' + p.law_no + '호' : String(p.law_no || '');
      return '■ 「' + p.law_name + '」(' + [p.type, no].filter(Boolean).join(' ') + ') — ' + pnDate(p.enf_date) + ' 시행 예정, 지금은 효력 없음 · '
        + (p.whole ? '본칙 전문' : '질문과 가까운 조문 ' + p.articles.length + '개(본칙 ' + p.count + '개 조 중)')
        + (p.named && p.named.length ? ' · 질문이 지목한 조문: ' + p.named.map(function (k) { return '제' + k; }).join('·') : '') + '\n\n'
        + p.articles.map(function (a) { return a.content; }).join('\n\n');
    });
    return '\n\n---\n\n[시행 전 제정 법령 — 공포됐으나 아직 시행되지 않은 새 법령(현행판 없음)]\n'
      + '아래는 공포되었지만 시행일이 오지 않은 **새로 제정된 법령**의 원문입니다. 현행판이 없어 위 검색 결과(현행 조문)에는 들어오지 않으므로 여기 따로 싣습니다.\n\n'
      + blocks.join('\n\n---\n\n') + '\n\n'
      + '[사용 지침]\n'
      + '- 이 법령은 시행일 전까지 효력이 없습니다. 지금 적용되는 절차·의무는 현행 법령으로 답하고, 이 법령의 내용은 「YYYY.M.D.부터 시행 예정」임을 밝혀 따로 서술하세요.\n'
      + '- 이 법령의 조문을 인용할 때는 법령명·조문 번호 뒤에 「(YYYY.M.D. 시행 예정)」을 붙이세요. 위 원문에 있는 문구는 그대로 인용할 수 있습니다.\n'
      + '- 「대통령령으로 정한다」처럼 하위법령에 맡긴 사항은, 그 하위법령이 위 참조 자료에 없으면 아직 정해지지 않은 것으로 보고 추측해 채우지 마세요.'
      + (partial ? '\n- 위에 싣지 않은 조문의 내용은 알 수 없습니다 — 추측하지 마세요.' : '')
      + (named ? '\n- 질문이 이 법령의 조문을 번호로 지목했습니다(위 머리 줄의 「질문이 지목한 조문」). 그 조문을 먼저 다루되, 현행 조문처럼 서술하지 말고 「(YYYY.M.D. 시행 예정)」을 붙이세요.' : '');
  }
  // 두 판 공통 흐름 — 각 파일은 f.pendingNewDocs()(law_pending에서 현행판 없는 loaded 행, 최대 maxDocs)와 f.docRows(doc, n)(그 문서 조각 + 유사도 —
  // match_chunks_semantic_in_doc, 임베딩이 없으면 유사도 0의 일반 조회)만 댄다. kbP = 같은 요청의 법령요약 검색(Promise). 실패는 호출측이 빈 구역으로.
  // f.named(선택, #311-보론) = 같은 요청의 지목 조문 인출(fetchNamedArticles에 pend를 넘긴 Promise) — 그 결과의 pendingNamed가 G0. 실패·없음은 지목 없음.
  async function fetchPendingNew(f, kbP, today, opts) {
    const o = Object.assign({}, PENDING_NEW_OPTS, opts || {});
    const empty = { text: '', chunks: [], ids: [], laws: [], docs: 0, gate: null };
    if (o.on === false) return empty;
    const docs = ((await f.pendingNewDocs()) || []).slice(0, o.maxDocs);
    if (!docs.length) return empty;
    const namedP = f.named ? Promise.resolve().then(f.named).then(function (r) { return (r && r.pendingNamed) || []; }, function () { return []; }) : Promise.resolve([]);
    const laws = await Promise.all(docs.map(function (d) {
      return Promise.resolve(f.docRows(d.doc_name, o.matchCount)).then(function (rows) { return Object.assign({}, d, { rows: rows || [] }); });
    }));
    const pn = await namedP;
    if (pn.length) laws.forEach(function (L) {
      const ks = pn.filter(function (p) { return p.doc_name === L.doc_name; }).map(function (p) { return p.key; });
      if (ks.length) L.named = ks;
    });
    const picked = pickPendingNew(laws, await kbP, today, o);
    const chunks = [], ids = [];
    picked.forEach(function (p) {
      p.articles.forEach(function (a) {
        a.rows.forEach(function (r) {
          if (typeof r.id === 'number' && ids.indexOf(r.id) === -1) {
            ids.push(r.id);
            chunks.push({ id: r.id, doc_name: r.doc_name || p.doc_name, chunk_index: r.chunk_index, article_no: r.article_no, content: r.content });
          }
        });
      });
    });
    return { text: buildPendingNewContext(picked), chunks: chunks, ids: ids, docs: docs.length,
      laws: picked.map(function (p) { return { doc_name: p.doc_name, law_name: p.law_name, enf_date: p.enf_date, gate: p.gate, articles: p.articles.length, whole: p.whole, named: p.named || [] }; }),
      gate: picked.length ? picked.map(function (p) { return p.gate; }).join(',') : null };
  }

  // ── 사업자 이용약관 구역(#312-보론2, 운영자 결정 (D) 10-15 밤 · Fable 판정 10-16 `local_docs/약관등록_261015/D안_판정_261016.md`) ──
  // 약관 문서(YAK_DOC_RE)는 비공개(is_approved=false)라 검색 RPC 5개·덧붙이기·별표 어디에도 안 들어온다. 공개하면 고정 개수 RPC가 약관 행에 칸을
  // 먹혀 법령 행이 밀렸다(10-15 밤 재측정 기준 2·3 미달). 그래서 질문 원문에 약관 낱말(yakGateWanted의 words — YAK_GATE_OPTS.mode와 무관)이
  // 있을 때만, 그 문서 안 의미검색(match_chunks_semantic_in_doc, 질문 그대로의 voyage-4-lite)으로 고른 조를 시행 전 제정 법령 구역 바로 뒤에 따로 싣는다.
  //  · 발동 = 낱말만. 문서 안 최고 유사도는 발동 신호가 아니다 — 실제 기록 122행에서 ≥0.50인 9행이 전부 무관, 약관이 답인 질문은 0.316(판정 J-F1).
  //  · 고르기 = 조 통째(groupArticles) · 문서별 유사도 상위 maxArticles에서 minSim 미만과 「1위 − simGap」 미만을 빼고 · 첫 문서의 1위는 예산과 무관하게,
  //    나머지는 누적 ≤ maxChars(넘는 조는 건너뛰고 다음 후보) · 싣는 순서는 조 번호. 동점은 조 번호 순.
  //  · 문서 조각 수가 docs[].chunks와 다르면 그 문서는 비운다(HNSW 후필터 절삭·재적재 뒤 백필 전 — 반쪽 조를 조용히 싣지 않는다, #185 전례).
  //  · 승인 확인: f.approved(doc)가 true면 그 문서는 비운다(검색에 이미 들어오므로 중복 방지), 실패는 fail-open(approved 'unknown').
  //  · 이 구역은 trimAddOns의 나머지 길이·덧붙이기·역참조·별표·통째 보강·확장어·뉴스 입력에 넣지 않는다. 조각 id는 인용 대조 목록 맨 뒤(시행 전 제정 법령 뒤).
  //  · 끄려면 on=false. 상수·문안·채움 순서를 바꾸기 전 사내판에 먼저 알린다(1:1 이식).
  const YAK_SECTION_OPTS = { on: true, maxArticles: 3, simGap: 0.12, minSim: 0.25, maxChars: 10000, maxDocs: 2, matchCount: 120,
    docs: [{ name: 'SK텔레콤 5G 이용약관(약관)(2026.8)(20260826)', chunks: 98, articles: 63, title: 'SK텔레콤 5G 이용약관',
      label: 'SK텔레콤 5G 이용약관(2026년 8월 판 본문 · 별표·요금표·부칙은 미등록)', desc: 'SK텔레콤이 정한 5G 서비스 이용계약 조건' }],
    registeredNote: '등록된 약관은 이 5G 이용약관뿐입니다. 3G·LTE나 다른 사업자의 약관을 물으면 5G 약관 기준임을 밝히고 「[3G·LTE 약관 미등록 — 확인 필요]」로 표시하세요.' };
  // docsRows = [{ doc: YAK_SECTION_OPTS.docs의 한 항목, rows: [{ id, doc_name, chunk_index, article_no, content, similarity }] }] — 조각 수 확인은 호출측(fetchYakSection).
  // → [{ doc, top, count, articles: [{ key, label, sim, rows, content }] }] (1위 유사도 높은 문서부터, 조는 조 번호 순)
  function pickYakArticles(docsRows, opts) {
    const o = Object.assign({}, YAK_SECTION_OPTS, opts || {});
    const CV = root.CiteVerify;
    const merge = CV ? CV.mergeChunkTexts : function (p) { return p.join('\n'); };
    const ranked = (docsRows || []).filter(function (d) { return d && d.doc && (d.rows || []).length; }).map(function (d) {
      const arts = groupArticles(d.rows, merge).sort(function (a, b) { return b.sim - a.sim || cmpArt(a.key, b.key); });
      return { doc: d.doc, arts: arts, top: arts.length ? arts[0].sim : 0 };
    }).filter(function (d) { return d.arts.length; })
      .sort(function (a, b) { return b.top - a.top; }).slice(0, o.maxDocs);
    let used = 0;
    const out = [];
    ranked.forEach(function (d, di) {
      const floor = Math.max(o.minSim, d.top - o.simGap);
      const picked = [];
      d.arts.slice(0, o.maxArticles).forEach(function (t, i) {
        if (t.sim < floor) return;
        const free = di === 0 && i === 0;   // 첫 문서의 1위 조 — 바닥만 넘으면 예산과 무관하게
        if (!free && used + t.content.length > o.maxChars) return;
        used += t.content.length; picked.push(t);
      });
      if (!picked.length) return;
      picked.sort(function (a, b) { return cmpArt(a.key, b.key); });
      out.push({ doc: d.doc, top: d.top, count: d.arts.length, articles: picked });
    });
    return out;
  }
  // 구역 글(시행 전 제정 법령 구역과 같은 꼴 — '\n\n---\n\n'로 시작). 고른 조가 없으면 빈 문자열(구역 없는 요청의 프롬프트는 바이트 같다).
  function buildYakContext(picked, words, opts) {
    if (!picked || !picked.length) return '';
    const o = Object.assign({}, YAK_SECTION_OPTS, opts || {});
    const w = (words || []).join('·');
    const blocks = picked.map(function (p) {
      const n = p.doc.articles || p.count;
      return '[사업자 이용약관 — 법령 아님] ' + (p.doc.label || p.doc.title || p.doc.name) + '\n'
        + '질문에 약관 관련 낱말(' + w + ')이 있어 따로 실은, ' + (p.doc.desc || '사업자가 정한 이용계약 조건') + '입니다. '
        + '법령·고시가 아니므로 위 검색 결과(법령 조문)와 구분됩니다. 질문과 가까운 조문 ' + p.articles.length + '개(본문 ' + n + '개 조 중).\n\n'
        + p.articles.map(function (a) {
          const c = String(a.content || '');
          return '■ ' + (/^제\d/.test(c) ? c : '제' + a.label + '\n' + c);
        }).join('\n\n');
    });
    const t0 = picked[0].doc.title || picked[0].doc.name;
    return '\n\n---\n\n' + blocks.join('\n\n---\n\n') + '\n\n'
      + '[사용 지침]\n'
      + '- 이 약관은 법령이 아닙니다. 법령상 의무·제재의 근거로는 쓰지 말고, 계약상 기준은 「약관 기준」이라고 구분해 서술하세요. 법령 조문이 같은 사항을 정하면 법령을 먼저 쓰고, 약관은 사업자가 정한 계약 조건으로 덧붙이세요.\n'
      + '- 약관을 인용할 때 표시는 「[원문 확인됨: ' + t0 + ' 제32조제1항]」처럼 약관 이름을 적습니다.\n'
      + '- ' + o.registeredNote + '\n'
      + '- 본문이 가리키는 「[별표 N]」·요금표·부칙은 등록돼 있지 않습니다 — 그 내용을 추측하지 마세요.\n'
      + '- 위에 실린 조문이 질문과 관련 없으면 쓰지 마세요. 싣지 않은 조문의 내용은 알 수 없습니다.';
  }
  // 두 판 공통 흐름 — 각 파일은 f.docRows(doc, n)(match_chunks_semantic_in_doc — 일반 조회 폴백 없음: 유사도 없이는 못 고른다)와
  // f.approved(doc)(document_chunks 그 문서 chunk_index 0의 is_approved, 선택)만 댄다. 낱말이 없으면 아무 조회도 안 한다.
  // → { text, chunks, ids, words, keys, top, chars, docs, approved, error } — docs = 조회한 문서 수(0이면 발동 안 함 = search_meta에 안 남김)
  async function fetchYakSection(f, question, opts) {
    const o = Object.assign({}, YAK_SECTION_OPTS, opts || {});
    const empty = { text: '', chunks: [], ids: [], words: [], keys: [], top: null, chars: 0, docs: 0, approved: null, error: null };
    if (o.on === false) return empty;
    const words = yakGateWanted(question).words;
    if (!words.length) return empty;
    const docs = (o.docs || []).slice(0, o.maxDocs);
    if (!docs.length) return Object.assign({}, empty, { words: words });
    const errs = [], appr = [];
    const got = await Promise.all(docs.map(function (d) {
      const aP = f.approved ? Promise.resolve().then(function () { return f.approved(d.name); })
        .then(function (v) { return v === true ? true : v === false ? false : 'unknown'; }, function () { return 'unknown'; }) : Promise.resolve('unknown');
      const rP = Promise.resolve().then(function () { return f.docRows(d.name, o.matchCount); })
        .then(function (rows) { return { rows: rows }; }, function (e) { return { err: String((e && e.message) || e) }; });
      return Promise.all([aP, rP]).then(function (x) {
        appr.push(x[0]);
        if (x[0] === true) return null;   // 승인돼 있으면 검색에 이미 들어온다 — 중복 방지
        if (x[1].err) { errs.push(d.title + ': ' + x[1].err); return null; }
        const rows = Array.isArray(x[1].rows) ? x[1].rows : [];
        if (d.chunks && rows.length !== d.chunks) { errs.push(d.title + ': 조각 ' + rows.length + '≠' + d.chunks); return null; }
        return { doc: d, rows: rows };
      });
    }));
    const picked = pickYakArticles(got.filter(Boolean), o);
    const chunks = [], ids = [], keys = [];
    picked.forEach(function (p) {
      p.articles.forEach(function (a) {
        keys.push(a.key);
        a.rows.forEach(function (r) {
          if (typeof r.id === 'number' && ids.indexOf(r.id) === -1) {
            ids.push(r.id);
            chunks.push({ id: r.id, doc_name: r.doc_name || p.doc.name, chunk_index: r.chunk_index, article_no: r.article_no, content: r.content });
          }
        });
      });
    });
    const text = buildYakContext(picked, words, o);
    const approved = appr.indexOf('unknown') !== -1 ? 'unknown' : appr.indexOf(true) !== -1;
    const top = picked.length ? Math.round(picked[0].top * 1000) / 1000 : null;
    return { text: text, chunks: chunks, ids: ids, words: words, keys: keys, top: top,
      chars: picked.reduce(function (a, p) { return a + p.articles.reduce(function (b, t) { return b + t.content.length; }, 0); }, 0),
      docs: docs.length, approved: approved, error: errs.length ? errs.join('; ') : null };
  }

  // ── 관련 법령 체계(관계도 주제) 구역(#329, 2026-10-29 — 사내판 Fable 설계 D1~D9를 외부판이 먼저 구현, 사내는 이 파일을 1:1 이식) ──
  // 「금지행위 관련 고시가 무엇인가」 자문이 고시 대부분을 빠뜨렸다. 근거 조문(법 제50조·시행령 제42조)에서 그 조를 구체화하는 고시 목록으로 가는 길이
  // 없다 — 위임 따라가기(pickDelegations)는 자식 「전체」 행을 버리고(D7, 그대로 둔다), 같은 고시 갈래는 고시 조가 근거에 2개 이상 있어야 돈다. 관계도
  // (law_graph)의 주제에는 그 고시들이 역할 설명과 함께 묶여 있으므로, 근거 조문과 이어진 주제의 문서 목록을 「조문 원문 아님」으로 따로 싣는다.
  //  D1′ 주제 고르기(#329-보론, 2026-10-29 밤 사내 Fable 재설계 — 사내 준비자료 §9, 측정 §8 12번; 종전 D1 「M3 합 ≥ 2·상위 2·절반」은 외부 71문항
  //     눈가림에서 무관 40 %라 폐기):
  //   · 기본 적중: 근거 목록 조문(extra+spill+rag — 덧붙인 조문·역참조·별표 제외)의 (법령군, 제N조)마다, 주제 엣지마다(방향 무관) 끝 노드 법령군
  //     (doc_name 첫 괄호 앞, 없으면 노드 이름 — 빈칸·가운뎃점 ·ㆍ‧• 뺀 꼴)이 같고 엣지 description에 그 「제N조(의M)」가 글자로 있고 바로 뒤가 숫자·「의+숫자」가
  //     아니면 1회(「제5조」가 「제5조의2」에 안 걸리고 「제5조의 규정」·「제37조의2의 위임」은 센다). raw = 근거 조마다·엣지마다 센 합 — raw ≥ rawNeed(2)를 먼저 요구.
  //   · (a) 희소 가중: 적중 1회 값 = 1/df, df = 그 (법령군, 조)가 위 규칙으로 적중하는 주제 수(관계도 전체 — 질문과 무관한 상수, 그래프마다 한 번 세어 둔다).
  //     점수 = 가중 합(엣지 순서 → 근거 순서로 더한다 — 사내 파이썬과 같은 부동소수), need(2.0) 이상(1e-9 여유). 여러 주제에 적힌 조(사업법 제50조 df 4 등)가
  //     허브 엣지로 점수를 모으는 것을 깎는다.
  //   · (b) 1위 우위: 문턱 넘은 후보가 둘 이상이고 1위 < margin(2.0) × 2위면 구역 없음(애매하면 침묵) — 단 2위가 1위의 형제(2위 적중 근거 집합 ⊆ 1위의 것,
  //     또는 두 주제의 끝 노드 id 집합 Jaccard ≥ siblingJaccard 0.5)면 허용. 정확히 2배는 통과.
  //   · (d) 개수 max 1. 같은 점수는 주제 이름 코드 포인트 순. 주제 이름 낱말·Haiku·임베딩은 쓰지 않는다.
  //   기각(측정 §8): 상대 문턱(목록형을 벌함)·허브 1/√n(사례 질문 잃음)·need 1.5/2.5·우위 3배·문턱·개수만.
  //  D3 꼴은 buildTopicContext 한 곳. 줄 = 「끝 노드 doc_name 그대로(없으면 이름) — 엣지 description 그대로 〔있음/미수록〕」. 있음 = 끝 노드 법령군이
  //     모델이 보는 조각(근거·덧붙인 조문·역참조·별표·시행 전 제정·약관)의 법령군에 있다. 주제↔주제 엣지는 건너뛰고(방향 무관 — 주제가 끝인 엣지도 그 주제의
  //     엣지), 같은 이름 끝 노드는 한 줄, 줄 순서 = weight 큰 순 → 종류(법·시행령·규칙·고시) → 이름 코드 포인트 순.
  //  D4 자리 = 덧붙이기 구역 바로 뒤·역참조 앞. trimAddOns의 나머지 길이에 넣지 않고 자기 상한 maxChars(■ 주제 묶음 + 원문 표지 글자 합 — 머리·지침 제외,
  //     두 판 표준 ⓐ): 1위는 늘, 그 뒤는 합이 상한 안일 때만(통째로 — max 1이라 지금은 쓰이지 않는다). 시행 전 제정 법령 구역과 같은 논리.
  //  D5 이 구역 글은 인용 대조 원문(chunk id 목록)·출처 문서 목록에 넣지 않는다 — 역할 설명이 원문으로 대조되면 거짓 초록, 목록 문서명을 출처에 넣으면
  //     미수록 문서가 「자료 안」으로 잡혀 #288 ⓒ(검색 자료 밖 조문 대조)가 막힌다. 출처 칸은 배지용 「관계도 주제: X」만. 지시문은 구역 안 [사용 지침]뿐.
  //  각 파일은 f.graph()(주제 노드·주제에 닿는 엣지·그 끝 노드 원본 행, 페이지·isolate당 1회 캐시)만 댄다. 끄려면 on=false.
  //  상수·문안·고르기·줄 순서를 바꾸기 전 사내판에 먼저 알린다(파이썬 1:1 이식·parity 시험).
  //  켬: 2026-10-30 운영자 결정(#329-보론2 — 사내는 10-29 켬). 1주 뒤 실제 답 훑기·4주 집계(search_meta topics) 뒤 다시 본다.
  const TOPIC_OPTS = { on: true, rawNeed: 2, need: 2.0, margin: 2.0, siblingJaccard: 0.5, max: 1, halfRule: true, maxChars: 3000 };
  const TOPIC_EPS = 1e-9;
  const TOPIC_TYPE_RANK = { law: 0, decree: 1, rules: 2, notice: 3 };
  function topicFam(node) { return pnNorm(node && node.doc_name ? famOf(node.doc_name) : String((node && node.name) || '').trim()); }
  function topicLine(node) { return String((node && (node.doc_name || node.name)) || '').trim(); }
  // 근거 조 열쇠('50조'·'5조의2') → 엣지 설명에서 찾는 글자. 열쇠에는 숫자·조·의만 있어 이스케이프가 필요 없다.
  function topicArtRe(key) { return new RegExp('제' + key + '(?!\\d|의\\d)'); }
  // lists = { extra, spill, rag } (통째 보강이 끝난 조각) → [{ fam, key }] — 조 단위만(별표·부칙·서식·보도자료 제외), (법령군, 조) 중복 없이
  function topicBases(lists) {
    const out = [], seen = {};
    ['extra', 'spill', 'rag'].forEach(function (k) {
      ((lists && lists[k]) || []).forEach(function (c) {
        const key = unitKey(c && c.article_no);
        if (!key || !/^\d+조/.test(key)) return;
        const fam = pnNorm(famOf(c.doc_name));
        if (!fam || seen[fam + '|' + key]) return;
        seen[fam + '|' + key] = 1;
        out.push({ fam: fam, key: key });
      });
    });
    return out;
  }
  // 원본 행 → 주제별 엣지. raw = { topics: [{ id, name, description }], edges: [{ id, source_id, target_id, description, weight }],
  // nodes: [{ id, name, node_type, doc_name }] }. 엣지는 한쪽이 주제·다른 쪽이 주제 아닌 노드인 것만(끝 노드 = 주제 아닌 쪽, 끝 노드 행이 없으면 버림).
  function topicGraph(raw) {
    const r = raw || {};
    const topics = (r.topics || []).filter(function (t) { return t && t.id != null && t.name; });
    const isTopic = {}, nodes = {};
    topics.forEach(function (t) { isTopic[t.id] = 1; });
    (r.nodes || []).forEach(function (n) { if (n && n.id != null) nodes[n.id] = n; });
    const edges = [], seen = {};
    (r.edges || []).forEach(function (e) {
      if (!e || (e.id != null && seen[e.id])) return;
      if (e.id != null) seen[e.id] = 1;
      const sT = !!isTopic[e.source_id], tT = !!isTopic[e.target_id];
      if (sT === tT) return;   // 주제↔주제·주제 없는 엣지
      const end = nodes[sT ? e.target_id : e.source_id];
      if (!end || end.node_type === 'topic') return;
      edges.push({ topic_id: sT ? e.source_id : e.target_id, end_id: end.id, name: end.name, node_type: end.node_type, doc_name: end.doc_name || null,
        description: e.description || '', weight: Number(e.weight) || 0 });
    });
    return { topics: topics, edges: edges };
  }
  // df(법령군, 조) = 그 근거가 기본 적중 규칙으로 걸리는 주제 수 — 관계도 전체 기준, 질문과 무관. 같은 edges 배열에는 한 번 센 값을 다시 쓴다.
  const _topicDfMemo = typeof WeakMap === 'function' ? new WeakMap() : null;
  function topicDf(edges, fam, key) {
    let memo = _topicDfMemo && _topicDfMemo.get(edges);
    if (!memo) { memo = {}; if (_topicDfMemo && edges) _topicDfMemo.set(edges, memo); }
    const k = fam + '|' + key;
    if (memo[k] == null) {
      const re = topicArtRe(key), hit = {};
      let n = 0;
      (edges || []).forEach(function (e) {
        if (hit[e.topic_id] || topicFam(e) !== fam || !re.test(e.description || '')) return;
        hit[e.topic_id] = 1; n++;
      });
      memo[k] = n;
    }
    return memo[k];
  }
  // 모든 주제의 점수(기록·측정용) → [{ id, name, description, score(가중), raw, hits(적중 근거 'fam|key' 배열), docs(끝 노드 id 배열), edges }],
  // 가중 점수 큰 순 → 이름 코드 포인트 순. 적중이 없는 주제도 들어 있다(raw 0).
  function scoreTopics(bases, topics, edges, opts) {
    const o = Object.assign({}, TOPIC_OPTS, opts || {});
    const byTopic = {};
    (edges || []).forEach(function (e) { (byTopic[e.topic_id] = byTopic[e.topic_id] || []).push(e); });
    const seenB = {}, bs = [];
    (bases || []).forEach(function (b) { const k = b.fam + '|' + b.key; if (seenB[k]) return; seenB[k] = 1; bs.push({ fam: b.fam, key: b.key, k: k, re: topicArtRe(b.key) }); });
    return (topics || []).map(function (t) {
      const es = byTopic[t.id] || [];
      let s = 0, raw = 0;
      const hits = [], docs = [];
      es.forEach(function (e) {
        if (docs.indexOf(e.end_id) === -1) docs.push(e.end_id);
        const f = topicFam(e), d = e.description || '';
        bs.forEach(function (b) {   // 엣지 → 근거 순서(사내 파이썬과 같은 합)
          if (b.fam !== f || !b.re.test(d)) return;
          raw++;
          s += o.weighted === false ? 1 : 1 / Math.max(1, topicDf(edges, b.fam, b.key));
          if (hits.indexOf(b.k) === -1) hits.push(b.k);
        });
      });
      return { id: t.id, name: t.name, description: t.description || '', score: s, raw: raw, hits: hits, docs: docs, edges: es };
    }).sort(function (a, b) { return b.score - a.score || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0); });
  }
  // 형제 = b의 적중 근거 ⊆ a의 것, 또는 두 주제 끝 노드 id 집합 Jaccard ≥ j
  function topicSibling(a, b, j) {
    if (b.hits.every(function (k) { return a.hits.indexOf(k) !== -1; })) return true;
    const inter = a.docs.filter(function (d) { return b.docs.indexOf(d) !== -1; }).length;
    const uni = a.docs.length + b.docs.length - inter;
    return inter / Math.max(1, uni) >= j;
  }
  // → { picked: [{ id, name, description, score, raw, hits, docs, edges }], best, bestRaw, cands, blocked } — best·bestRaw = 문턱 전 1위의 가중 점수·raw(기록용),
  // cands = 문턱(raw ≥ rawNeed ∧ 가중 ≥ need) 넘은 주제 수, blocked = 1위 우위(b)로 구역을 비웠으면 true
  function pickTopics(bases, topics, edges, opts) {
    const o = Object.assign({}, TOPIC_OPTS, opts || {});
    const all = scoreTopics(bases, topics, edges, o);
    const top = all.length ? all[0] : null;
    const res = all.filter(function (x) { return x.raw >= o.rawNeed && x.score >= o.need - TOPIC_EPS; });
    const out = { picked: [], best: top ? top.score : 0, bestRaw: top ? top.raw : 0, cands: res.length, blocked: false };
    if (o.margin && res.length > 1 && res[0].score + TOPIC_EPS < o.margin * res[1].score && !topicSibling(res[0], res[1], o.siblingJaccard)) {
      out.blocked = true;
      return out;
    }
    res.forEach(function (x) {
      if (out.picked.length >= o.max) return;
      if (out.picked.length && o.halfRule && x.score * 2 < out.picked[0].score - TOPIC_EPS) return;
      out.picked.push(x);
    });
    return out;
  }
  // 모델이 보는 조각의 법령군(빈칸·가운뎃점 뺀 꼴) — chunks = 근거·덧붙인 조문·역참조·시행 전 제정·약관 조각, annexSources = 별표 출처('전파법 시행령 별표 3')
  function topicPresentFams(chunks, annexSources) {
    const s = {};
    (chunks || []).forEach(function (c) { const f = c && c.doc_name ? pnNorm(famOf(c.doc_name)) : ''; if (f) s[f] = 1; });
    (annexSources || []).forEach(function (a) { const f = pnNorm(String(a || '').replace(/\s*별표.*$/, '')); if (f) s[f] = 1; });
    return s;
  }
  const TOPIC_HEAD = '[관련 법령 체계 — 근거 조문이 속한 제도의 법령·고시 목록(관계도 자료, 조문 원문 아님)]\n'
    + '아래는 위 근거 조문과 이어진 제도(관계도 주제)에 어떤 법령·고시·훈령이 있고 각각 무슨 역할인지의 목록입니다. 설명은 관계도 자료(자동 생성 포함)이며 조문 원문이 아닙니다.';
  const TOPIC_GUIDE = '[사용 지침]\n'
    + '- 질문이 관련 고시·규정이 무엇인지, 제도의 체계·목록을 물으면 이 목록의 문서를 이름과 역할로 빠짐없이 답하세요. 그런 질문이 아니면 답에 이 목록을 나열하지 말고 필요한 것만 쓰세요.\n'
    + '- 「이번 검색 자료에 원문 없음」 문서는 이름과 역할만 쓰고, 조 번호를 붙여 인용하거나 「[원문 확인됨]」을 붙이지 마세요 — 그 문서의 조문 원문은 위 참조 자료에 없습니다. 내용이 더 필요하면 「(이번 검색 자료에 원문 없음 — 조문 번호를 넣어 다시 물어보세요)」로 적으세요.\n'
    + '- 「원문: 위 참조 자료에 있음」 문서는 위 원문을 평소처럼 인용하고 표시를 붙이세요.';
  // 꼬리표·지침의 「이번 검색 자료에 원문 없음」(#329-보론3, 11-01 사내 제안 · 운영자 결정): 종전 「원문 미수록」은 답에 그대로 옮겨져 「KB에 실려 있지 않다」로
  // 읽혔다(그 법률은 KB에 현행으로 있고 이번 검색 자료에만 없었다) — #332 지시문의 「이번 검색 자료에 없음」과 같은 낱말로 맞춤. 사내판은 글자 그대로 사본.
  // picked = pickTopics(...).picked, present = topicPresentFams(...) → { text, names, scores(가중, 소수 셋째 자리), raws, chars, present: ['있음 수/줄 수', …] }.
  // 고른 주제가 없으면 빈 글(구역 없는 요청의 프롬프트는 바이트 같다).
  function buildTopicContext(picked, present, opts) {
    const o = Object.assign({}, TOPIC_OPTS, opts || {});
    const pres = present || {};
    const blocks = [], names = [], scores = [], raws = [], counts = [];
    let used = 0;
    (picked || []).forEach(function (t, i) {
      const lines = [], seen = {};
      let has = 0;
      (t.edges || []).slice().sort(function (a, b) {
        const ra = TOPIC_TYPE_RANK[a.node_type] != null ? TOPIC_TYPE_RANK[a.node_type] : 9, rb = TOPIC_TYPE_RANK[b.node_type] != null ? TOPIC_TYPE_RANK[b.node_type] : 9;
        const la = topicLine(a), lb = topicLine(b);
        return (b.weight || 0) - (a.weight || 0) || ra - rb || (la < lb ? -1 : la > lb ? 1 : 0);
      }).forEach(function (e) {
        const ln = topicLine(e);
        if (!ln || seen[ln]) return;
        seen[ln] = 1;
        const here = !!pres[topicFam(e)];
        if (here) has++;
        const d = String(e.description || '').trim();
        lines.push('- ' + ln + (d ? ' — ' + d : '') + (here ? ' 〔원문: 위 참조 자료에 있음〕' : ' 〔이번 검색 자료에 원문 없음 — 이름·역할만〕'));
      });
      if (!lines.length) return;
      const td = String(t.description || '').trim();
      const block = '■ 주제 「' + t.name + '」' + (td ? ' — ' + td : '') + '\n' + lines.join('\n');
      if (blocks.length && used + block.length > o.maxChars) return;   // 1위는 늘, 그 뒤는 합이 상한 안일 때만(통째로)
      used += block.length;
      blocks.push(block); names.push(t.name); scores.push(Math.round((t.score || 0) * 1000) / 1000); raws.push(t.raw || 0); counts.push(has + '/' + lines.length);
    });
    if (!blocks.length) return { text: '', names: [], scores: [], raws: [], chars: 0, present: [] };
    const text = '\n\n---\n\n' + TOPIC_HEAD + '\n\n' + blocks.join('\n\n') + '\n\n' + TOPIC_GUIDE;
    return { text: text, names: names, scores: scores, raws: raws, chars: text.length, present: counts };
  }
  // 두 판 공통 흐름 — f.graph() = Promise<{ topics, edges, nodes }>(topicGraph 설명). lists = { extra, spill, rag }(통째 보강 뒤).
  // → { picked, best, bestRaw, cands, blocked, bases } — 글은 다른 구역이 다 모인 뒤(있음/미수록 판정에 필요) buildTopicContext로 만든다. 꺼져 있으면 조회하지 않는다.
  async function fetchTopics(f, lists, opts) {
    const o = Object.assign({}, TOPIC_OPTS, opts || {});
    const empty = { picked: [], best: 0, bestRaw: 0, cands: 0, blocked: false, bases: 0 };
    if (o.on === false || !f || !f.graph) return empty;
    const g = topicGraph(await f.graph());
    const bases = topicBases(lists);
    if (!bases.length) return empty;
    return Object.assign(pickTopics(bases, g.topics, g.edges, o), { bases: bases.length });
  }

  // ── 지시문 「보유 지식 베이스」 절의 현행 법률 목록 (#332, 2026-10-31 — 사내 cccd85e7 요청을 외부에 맞춤) ─────────
  // 손으로 쓴 절이 낡았다: 판 번호 9개가 모두 옛 판(전기통신사업법 「제21652호 2026.05.19」 → 현행 제21503호), 현행 법률 48개 중
  // 6개만 적혀 있었다. 사내판에서는 검색이 못 건진 조문을 「지식 베이스에 반입되어 있지 않다」고 단정한 답이 맞은 답보다 많았다
  // (외부 저장 답 149건 중 그런 단정은 1건 — 실제로 법률이 아닌 「AI 이용자보호법」). system_prompt.js 절에는 KB_LAW_LIST_TOKEN 한 자리만
  // 두고, 자문 때 두 판이 법령 감시 표(law_watch)의 법률 행과 그중 검색에서 숨긴 현행 문서(첫 조각이 is_approved=false — IPTV법·소방시설법,
  // #331)를 받아 이 함수로 채운다. 조회 조건은 app.js·rag.ts fetchKbLawLists 두 곳이 같다(tests/rag_core.test.js가 대조).
  // 판 번호는 넣지 않는다 — 개정마다 낡고, 판은 참조 자료의 문서명이 정본이다. 목록이 고정부(캐시 블록) 안에 들어가므로 법률이 늘거나
  // 숨겨질 때만 캐시를 다시 쓴다. 둘 중 하나라도 조회에 실패하면(null) 목록 대신 KB_LAW_LIST_FALLBACK — 숨긴 법률을 「있다」고 안내하지
  // 않게 닫힌 쪽으로. 이 절에는 「■」를 쓰지 않는다 — 인용 검증기 pseudoChunksFromPrompt가 ■ 머리를 지침서 조문으로 읽는다(cite_verify.js).
  const KB_LAW_LIST_TOKEN = '{{KB_LAW_LIST}}';
  const KB_LAW_LIST_FALLBACK = '(목록을 불러오지 못함 — 지식 베이스→국내 법령·고시 탭 참조)';
  // watchDocs = law_watch.doc_name 목록, hiddenDocs = 검색에서 숨긴 현행 문서명 목록 → 법률 이름(「(법률)」 앞) 가나다순, 중복 없음
  function kbLawNames(watchDocs, hiddenDocs) {
    const hidden = new Set((hiddenDocs || []).map(String));
    const names = new Set();
    for (const d of watchDocs || []) {
      const s = String(d || ''), i = s.indexOf('(법률)');
      if (i <= 0 || hidden.has(s)) continue;
      names.add(s.slice(0, i).trim());
    }
    return Array.from(names).sort();   // 코드 단위 순 = 한글 가나다순 — 브라우저·Deno가 같은 글을 만들어 캐시가 갈리지 않는다
  }
  function fillKbLawList(prompt, watchDocs, hiddenDocs) {
    const p = String(prompt || '');
    if (p.indexOf(KB_LAW_LIST_TOKEN) < 0) return p;
    const names = (watchDocs && hiddenDocs) ? kbLawNames(watchDocs, hiddenDocs) : [];
    const text = names.length ? '현행 법률 ' + names.length + '개: ' + names.join(', ') : KB_LAW_LIST_FALLBACK;
    return p.split(KB_LAW_LIST_TOKEN).join(text);
  }

  // ── 자문 품질 1차 묶음(#339, 2026-11-08 — 사내 설계 발췌(11-07) 1-ⓓ 정찰 색인·1-ⓔ 갈래 칸 + 2-⓪ 질문 분석·2-② 정찰·2-③ 체크리스트) ──────────
  // **꺼 둠**(PLAN_OPTS.on = false): 질문 분석 호출부터 안 한다 — 갈래 칸·정찰·체크리스트 셋 다 없고, 참조 자료·인용 대조 목록·search_meta가 종전과 바이트 같다.
  // 켤지는 외부 dev 20 눈가림 A/B(사내 설계 3절 기준 — 세 벌 S·P0·P1)로 운영자가 정한다. branch·scout·checklist는 켠 뒤 하나만 끄는 스위치
  // (3절 「정찰 쓰임 미달이면 정찰만 끈다」). 두 판(rag.ts·app.js)은 호출(Anthropic·DB)만 하고 요청 글·도구·고르기·문구·상한은 전부 이 파일 — 사내판이 1:1 이식·parity.
  // 외부판의 질문 분석은 기존 확장 호출(Haiku 4.5 쉼표 한 줄 — 실측으로 고정된 확장어)을 넓히지 않고 **따로 한 번 더** 부른다(사내 발췌 2-⓪과 다른 점):
  //   넓히면 확장어가 바뀌어 상위 15·정밀검색이 함께 움직인다. 따로 부르면 켜도 그 둘은 바이트 그대로라 「켬 = 잃음 0」이 구조로 선다(갈래·정찰은 뒤에 덧붙기만).
  //   그래서 terms(확장어 꼴)는 받지 않는다. 모델은 정찰과 같은 Haiku 5.5(사고 끔·도구 강제 — 5.5는 temperature를 받지 않는다, #317).
  //   사내 측정(11-08): 정찰을 답 모델(Sonnet)로 하면 45초 timeout 4/9, Haiku 5.5면 0 — 그래서 둘 다 Haiku 5.5.
  // 시간: 분석 analysisMs(25초) 안에 안 오면 없이 간다(fail-open). 정찰은 띄우기 전 경과가 scoutSkipAfterMs면 건너뛰고, scoutMs(45초) 안에 안 오면 없이 간다.
  const PLAN_OPTS = {
    on: false, branch: true, scout: true, checklist: true,
    model: 'claude-haiku-5-5',
    analysisMs: 25000, analysisMaxTokens: 1500,
    scoutMs: 45000, scoutMaxTokens: 1500, scoutSkipAfterMs: 60000,
    maxQueries: 3, maxNamed: 4, maxAspects: 8, maxLaws: 4,
  };
  // 2-⓪ 질문 분석 — 출력은 검색 질의 문장·지목 조문·다룰 항목(낱말 목록이 아니다 — 10-15 「낱말 꼴」 채택 안 함과 다른 자리, 낱말은 기존 추출기가 뽑는다).
  // 쓰임은 전부 덧붙이기: queries → 갈래 칸, named → 갈래 칸 「분석이 지목한 조문」 머리(사용자 지목 #245 구역엔 넣지 않음), aspects → 체크리스트·정찰 입력.
  // kind·laws는 search_meta 기록용(지금은 고르기에 안 쓴다).
  const PLAN_KINDS = ['요건·절차', '해석·적용', '위반·제재', '금액·기준', '동향·현황', '비교', '기타'];
  const PLAN_SYSTEM = '당신은 한국 전파·통신 법령 자문의 질문 분석기입니다. 답을 쓰지 않고, 근거 조문을 찾을 검색 질의와 답이 다뤄야 할 항목만 정리합니다.';
  const PLAN_TOOL = {
    name: 'record_analysis',
    description: '자문 질문의 분석 결과를 기록한다.',
    input_schema: {
      type: 'object',
      properties: {
        kind: { type: 'string', enum: PLAN_KINDS, description: '질문의 주된 꼴' },
        laws: { type: 'array', items: { type: 'string' }, description: '질문이 직접 다루는 법령·고시의 정식 명칭(최대 4)' },
        queries: { type: 'array', items: { type: 'string' }, description: '쟁점마다 근거 조문을 찾을 검색 질의 문장(최대 3)' },
        named: { type: 'array', items: { type: 'string' }, description: '답에 꼭 필요하다고 확신하는 조문(「법령명 제N조」 꼴, 최대 4)' },
        aspects: { type: 'array', items: { type: 'string' }, description: '좋은 답이 다뤄야 할 항목(짧은 명사구, 최대 8)' },
      },
      required: ['kind', 'laws', 'queries', 'named', 'aspects'],
    },
  };
  function planUserText(question) {
    return '다음 자문 질문을 분석해 record_analysis 도구로만 답하세요.\n' +
      '- kind: 질문의 주된 꼴 하나(' + PLAN_KINDS.join(' / ') + ').\n' +
      '- laws: 질문이 직접 다루는 법령·고시의 정식 명칭(최대 4개, 없으면 빈 목록).\n' +
      '- queries: 질문의 쟁점마다 법령·고시 원문에서 근거 조문을 찾을 검색 질의 문장(최대 3개). 질문을 그대로 옮기지 말고 법령 원문에 쓰이는 용어로, 한 문장 40자 안팎.\n' +
      '- named: 답에 꼭 필요한 조문을 확신할 때만 「법령명 제N조」 꼴로(최대 4개). 번호가 확실하지 않으면 넣지 마세요(빈 목록 가능).\n' +
      '- aspects: 이 질문에 대한 좋은 답이 다뤄야 할 항목(짧은 명사구, 최대 8개, 중요한 순).\n\n질문:\n' + String(question || '');
  }
  function planRequest(question, opts) {
    const o = Object.assign({}, PLAN_OPTS, opts || {});
    return { model: o.model, max_tokens: o.analysisMaxTokens, thinking: { type: 'disabled' }, system: PLAN_SYSTEM,
      tools: [PLAN_TOOL], tool_choice: { type: 'tool', name: PLAN_TOOL.name },
      messages: [{ role: 'user', content: planUserText(question) }] };
  }
  // Messages API 응답에서 그 도구의 입력 — 없으면 null(호출측은 fail-open)
  function toolInput(data, name) {
    const blocks = (data && Array.isArray(data.content)) ? data.content : [];
    for (const b of blocks) if (b && b.type === 'tool_use' && (!name || b.name === name) && b.input && typeof b.input === 'object') return b.input;
    return null;
  }
  // 문자열 목록 다듬기 — 공백 하나로, 빈 것·너무 긴 것(자르지 않고 버림)·중복 빼고 max개
  function planStrs(v, max, maxLen) {
    const out = [];
    (Array.isArray(v) ? v : []).forEach(function (s) {
      const t = String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
      if (!t || t.length > maxLen || out.indexOf(t) >= 0 || out.length >= max) return;
      out.push(t);
    });
    return out;
  }
  function parsePlan(input, opts) {
    const o = Object.assign({}, PLAN_OPTS, opts || {});
    if (!input || typeof input !== 'object') return null;
    return { kind: PLAN_KINDS.indexOf(input.kind) >= 0 ? input.kind : '기타', laws: planStrs(input.laws, o.maxLaws, 60),
      queries: planStrs(input.queries, o.maxQueries, 120), named: planStrs(input.named, o.maxNamed, 60), aspects: planStrs(input.aspects, o.maxAspects, 80) };
  }
  // search_meta 한 행(두 판 같은 꼴) — rows = 검색 질의 수, error = 호출 실패·시간 초과(null이면 plan도 null)
  function planMeta(plan, ms, error) {
    return { fn: 'plan', ms: ms, rows: plan ? plan.queries.length : null, error: error || (plan ? null : 'no_plan'),
      kind: plan ? plan.kind : null, laws: plan ? plan.laws.length : 0, named: plan ? plan.named.length : 0, aspects: plan ? plan.aspects.length : 0 };
  }

  // 1-ⓔ 갈래 칸 — 분석 질의(queries)마다 조문 정밀검색 상위 precise + 하이브리드(조문 RAG)를 돌려, 이미 실린 것(상위 15·정밀검색·지목·상한 구제) 밖의 조를 max개.
  // 순서: 분석이 지목한 조문(named, ≤maxNamed) → 질의를 번갈아(질의1의 1번째, 질의2의 1번째, … — 한 질의가 칸을 다 먹지 않게), 질의 안에서는 정밀검색 → 하이브리드.
  // 조만(별표·부칙·서식·파일 문서 제외), 한 단위(문서+조) 한 번, 약관은 질문 원문의 게이트가 열렸을 때만(opts.yakPass — #312 게이트가 갈래 칸도 통과).
  // 자리(두 판 호출측): 조문 정밀검색 구역에서 정밀검색 꼬리 뒤·상한 구제 앞, 덧붙이기 씨앗과 별표 동반·역참조 입력의 **맨 뒤**(기존 근거의 몫을 먼저 쓰게),
  // 통째 보강(expandArticles)도 맨 뒤(남은 예산만). 관계도 주제(#329)의 근거에는 넣지 않는다(근거 넓히기 기각 — 그 규칙 그대로).
  const BRANCH_OPTS = { max: 8, maxNamed: 4, precise: 5 };
  function pickBranchSlots(br, present, opts) {
    opts = Object.assign({}, BRANCH_OPTS, opts || {});
    const ids = new Set(), units = new Set(), out = [];
    (present || []).forEach(function (c) {
      if (!c) return;
      ids.add(c.id);
      const u = unitKey(c.article_no);
      if (u) units.add(c.doc_name + '|' + u);
    });
    const take = function (c, tag) {
      if (out.length >= opts.max || !c || !c.doc_name || FILE_DOC_RE.test(c.doc_name)) return false;
      if (!opts.yakPass && isYakDoc(c.doc_name)) return false;
      const k = unitKey(c.article_no);
      if (!k || !/^\d/.test(k)) return false;   // 조만
      const u = c.doc_name + '|' + k;
      if (ids.has(c.id) || units.has(u)) return false;
      units.add(u); ids.add(c.id);
      out.push(Object.assign({}, c, { _branch: tag }));
      return true;
    };
    let nNamed = 0;
    ((br && br.named) || []).forEach(function (c) { if (nNamed < opts.maxNamed && take(c, 'named')) nNamed++; });
    const lists = ((br && br.queries) || []).map(function (q) { return ((q && q.precise) || []).slice(0, opts.precise).concat((q && q.hybrid) || []); });
    for (let r = 0; out.length < opts.max; r++) {
      let any = false;
      for (let i = 0; i < lists.length && out.length < opts.max; i++) {
        if (r < lists[i].length) { any = true; take(lists[i][r], 'q' + (i + 1)); }
      }
      if (!any) break;
    }
    return out;
  }
  // 조회까지 — fetchers = { named(글) → 그 글이 지목한 조의 첫 조각들(fetchNamedArticles와 같은 꼴), lawSearch(질의) → 정밀검색 결과(확장 없이),
  //   hybrid(질의) → 조문 RAG 결과(확장 없이) }. named는 한 줄씩 따로 부른다(앞 줄의 법령을 이어받지 않게). 하나가 실패해도 그 갈래만 빈다.
  async function fetchBranchSlots(plan, fetchers, present, opts) {
    const soft = function (fn) { return Promise.resolve().then(fn).then(function (r) { return r || []; }, function () { return []; }); };
    const o = Object.assign({}, BRANCH_OPTS, opts || {});
    const named = ((plan && plan.named) || []).slice(0, o.maxNamed);
    const queries = (plan && plan.queries) || [];
    const nmP = Promise.all(named.map(function (n) { return fetchers.named ? soft(function () { return fetchers.named(n); }) : Promise.resolve([]); }))
      .then(function (ls) { return [].concat.apply([], ls); });
    const qP = Promise.all(queries.map(function (q) {
      return Promise.all([fetchers.lawSearch ? soft(function () { return fetchers.lawSearch(q); }) : Promise.resolve([]),
        fetchers.hybrid ? soft(function () { return fetchers.hybrid(q); }) : Promise.resolve([])])
        .then(function (r) { return { q: q, precise: r[0], hybrid: r[1] }; });
    }));
    const got = await Promise.all([nmP, qP]);
    const pres = await Promise.resolve(present);   // present는 배열 또는 프라미스(호출측이 조회를 먼저 띄우고 기존 근거가 모이면 넘긴다)
    return pickBranchSlots({ named: got[0], queries: got[1] }, pres, o);
  }
  // 조문 정밀검색 구역에서 갈래 칸 항목의 머리 꼬리 — 분석이 지목한 조문만 밝힌다(질의로 찾은 것은 정밀검색과 같은 머리)
  function branchTail(h) { return h && h._branch === 'named' ? ' (질문 분석이 지목한 조문)' : ''; }

  // 1-ⓓ 정찰 색인 — 실린 자료(근거·갈래·덧붙이기·역참조)에서 한 걸음 닿는데 아직 안 실린 조의 목록. 정찰 모델(2-②)이 여기서 번호로 고른다.
  // 행 = ① 나가는 참조(근거 조문 본문의 「제N조」 — 같은 법령, 시행령의 「법 제N조」는 모법: refLawOf, L3′·L9와 같은 규칙) ② 들어오는 참조(**뺌** — 외부 DB엔
  // 조 단위 인용 표 law_citations가 없다, 11-08 사내 회신) ③ 씨앗에 조가 있는 고시·훈령의 모든 조 제목 ④ 위임 표에서 덧붙이기 칸 밖으로 남은 행
  // ⑤ 씨앗이 가리킨 별표. 이미 실린 조·정의/목적 조·부칙·파일 문서는 빼고, 한 (법령군, 조)는 한 행(앞 갈래가 차지).
  // 행 꼴 「R번호 법령|조 — 제N조(제목) · 인용: "…" · N조각」(외부는 조당 글자 수 대신 조각 수 — 개요 조회에 본문을 안 받는다).
  // 상한 maxRows행·maxChars자 — 넘치면 ③ 고시당 perNotice개 → ④ 뒤에서 → ① 뒤에서 → ③ 뒤에서 → ⑤ 뒤에서 순으로 줄인다(사내 발췌의 ② 바탕당 8은 ②가 없어 건너뜀).
  // 머리에 「이미 실린 조」(법령별 번호 목록)와 「일부만 실린 조」(L번호 — 고르면 나머지 조각을 더한다).
  const SCOUT_INDEX_OPTS = { maxRows: 150, maxChars: 15000, perNotice: 20, perBase: 8, quoteMax: 100, maxDocs: 8 };
  const SCOUT_KIND_HEAD = { x: '① 위 조문이 번호로 가리키는 조', n: '③ 위에 조문이 실린 고시·훈령의 다른 조', d: '④ 위 조문과 위임으로 이어진 조(덧붙이기 칸 밖)', a: '⑤ 위 조문이 가리키는 별표' };
  function keyLabel(key) { return /^별표/.test(key) ? key.replace(/^별표/, '별표 ') : '제' + key; }
  // 인용 문장 한 토막 — 참조 앞 55자·뒤 45자, 공백 하나로, quoteMax자, 따옴표는 홑따옴표로
  function scoutQuote(s, at, len, max) {
    const a = Math.max(0, at - 55), b = Math.min(s.length, at + len + 45);
    let q = s.slice(a, b).replace(/\s+/g, ' ').replace(/"/g, '\'').trim();
    if (q.length > max) q = q.slice(0, max);
    return (a > 0 ? '…' : '') + q + (b < s.length ? '…' : '');
  }
  // 개요 행(id·doc_name·article_no·chunk_index, 본문 없음) → { 문서: { units: {열쇠: {key, title, ids, n}}, order } }. 한 단위 안에 괄호 있는 article_no가 있으면
  // 괄호 없는 행은 장·절 제목 조각(cite_verify.js isHeadingChunk와 같은 표지 — 본문을 안 받아 내용 조건은 못 본다)이라 뺀다.
  function scoutOutline(rows) {
    const tmp = {};
    (rows || []).forEach(function (r) {
      if (!r || !r.doc_name) return;
      const k = unitKey(r.article_no);
      if (!k) return;
      const d = tmp[r.doc_name] || (tmp[r.doc_name] = { units: {}, order: [] });
      if (!d.units[k]) { d.units[k] = []; d.order.push(k); }
      d.units[k].push(r);
    });
    const out = {};
    Object.keys(tmp).forEach(function (doc) {
      const d = tmp[doc], units = {};
      d.order.forEach(function (k) {
        let rs = d.units[k];
        if (rs.some(function (r) { return String(r.article_no || '').indexOf('(') >= 0; })) rs = rs.filter(function (r) { return String(r.article_no || '').indexOf('(') >= 0; });
        rs.sort(function (a, b) { return (a.chunk_index || 0) - (b.chunk_index || 0); });
        units[k] = { key: k, title: String(rs[0].article_no || ''), ids: rs.map(function (r) { return r.id; }), n: rs.length };
      });
      out[doc] = { units: units, order: d.order };
    });
    return out;
  }
  // ①·④ 대상 가운데 씨앗 문서 밖 법령군 — 호출측이 현행 문서명(familyDocs)을 받아 개요를 조회한다
  function scoutTargetFams(seeds, delegRows) {
    const have = {}, out = [];
    (seeds || []).forEach(function (c) { if (c && c.doc_name) have[famOf(c.doc_name)] = 1; });
    const add = function (f) { if (f && !have[f] && out.indexOf(f) < 0) out.push(f); };
    scoutXrefs(seeds).forEach(function (x) { add(x.fam); });
    const keys = {};
    (seeds || []).forEach(function (c) { const k = unitKey(c && c.article_no); if (k && /^\d/.test(k)) keys[famOf(c.doc_name) + '|' + k] = 1; });
    (delegRows || []).forEach(function (r) {
      if (keys[r.parent_law + '|' + r.parent_article]) add(r.child_law);
      if (keys[r.child_law + '|' + r.child_article]) add(r.parent_law);
    });
    return out;
  }
  // ① 나가는 참조 — 조문 씨앗(정의·목적 조 제외)의 「제N조」마다 {fam, key, doc(같은 법령이면 씨앗 문서), quote, from}
  function scoutXrefs(seeds, quoteMax) {
    const out = [];
    (seeds || []).forEach(function (c) {
      if (!c || FILE_DOC_RE.test(c.doc_name || '')) return;
      const bk = unitKey(c.article_no);
      if (!bk || !/^\d/.test(bk) || ADDON_SKIP_ARTNO_RE.test(c.article_no || '')) return;
      const fam = famOf(c.doc_name), s = String(c.content || '');
      const re = new RegExp(XREF_RE.source, 'g');
      let m;
      while ((m = re.exec(s))) {
        const key = m[1] + '조' + (m[2] ? '의' + m[2] : '');
        const tf = refLawOf(s.slice(Math.max(0, m.index - 80), m.index), fam);
        if (!tf || (tf === fam && key === bk)) continue;
        out.push({ fam: tf, key: key, doc: tf === fam ? c.doc_name : null, quote: scoutQuote(s, m.index, m[0].length, quoteMax || SCOUT_INDEX_OPTS.quoteMax), from: fam + ' ' + keyLabel(bk) });
      }
    });
    return out;
  }
  // 실린 단위 — seeds(순서대로) 가운데 조·별표 열쇠가 있는 것. 개요가 있으면 「실린 조각 수/전체」로 통째·일부를 가린다(_excerpt = 역참조 발췌 — 문장만이라 그 조각은 실린 것으로 안 센다).
  // 개요가 없으면 통째 보강이 「일부」로 남긴 조(_full === false)만 일부, 나머지는 「실림」(통째로 친다).
  function scoutLoaded(seeds, loadedIds, outline) {
    const have = loadedIds instanceof Set ? loadedIds : new Set(loadedIds || []);
    const units = {}, order = [];
    (seeds || []).forEach(function (c) {
      if (!c || !c.doc_name || FILE_DOC_RE.test(c.doc_name)) return;
      const k = unitKey(c.article_no);
      if (!k) return;
      const u = c.doc_name + '|' + k;
      if (!units[u]) { units[u] = { doc_name: c.doc_name, fam: famOf(c.doc_name), key: k, title: String(c.article_no || ''), partHint: false }; order.push(u); }
      if (c._full === false) units[u].partHint = true;
      if (String(c.article_no || '').indexOf('(') >= 0 && units[u].title.indexOf('(') < 0) units[u].title = String(c.article_no);
    });
    return order.map(function (u) {
      const x = units[u], o = outline && outline[x.doc_name] && outline[x.doc_name].units[x.key];
      if (o) {
        const got = o.ids.filter(function (id) { return have.has(id); }).length;
        return Object.assign(x, { total: o.n, have: got, whole: got >= o.n });
      }
      return Object.assign(x, { total: null, have: null, whole: !x.partHint });
    });
  }
  // input = { seeds(실린 조각 — 근거·갈래·상한 구제·덧붙이기·역참조 순, 역참조 발췌는 _excerpt: true), loadedIds(실린 조각 id — 역참조 발췌 id는 빼고),
  //           outline(scoutOutline 결과), famDocs({법령군: 현행 문서명}), delegRows(이번 요청의 위임 표 행), annexLoaded(['법령군 별표 N'] — 실린 별표) }
  // 반환 { text, rows([{rid, kind, fam, key, doc_name, title, n, quote, rel}]), loaded(일부만 실린 조 [{lid, fam, key, doc_name, have, total}]), chars, counts, trimmed }
  function buildScoutIndex(input, opts) {
    const o = Object.assign({}, SCOUT_INDEX_OPTS, opts || {});
    const seeds = input.seeds || [], outline = input.outline || {}, famDocs = input.famDocs || {};
    const loadedUnits = scoutLoaded(seeds, input.loadedIds, outline);
    const loadedFam = new Set(loadedUnits.map(function (x) { return x.fam + '|' + x.key; }));
    (input.annexLoaded || []).forEach(function (s) {
      const m = String(s || '').match(/^(.+?)\s*별표\s*(\d+(?:의\d+)?)$/);
      if (m) loadedFam.add(m[1].trim() + '|별표' + m[2]);
    });
    const docOfFam = function (fam, doc) { return doc || famDocs[fam] || null; };
    const unitOf = function (doc, key) { return doc && outline[doc] ? (outline[doc].units[key] || false) : null; };   // false = 개요엔 있는데 그 조가 없음
    const seen = new Set(), cands = [];
    const push = function (r) {
      const k = r.fam + '|' + r.key;
      if (seen.has(k) || loadedFam.has(k)) return;
      const u = unitOf(r.doc_name, r.key);
      if (u === false) return;                                       // 현행 문서에 없는 조(낡은 참조·위임 표)
      if (u) { if (!r.title) r.title = u.title; r.n = u.n; }
      if (ADDON_SKIP_ARTNO_RE.test(r.title || '') || DELEG_SKIP_TITLE_RE.test(String(r.title || '').replace(/^[^(]*\(|\)$/g, ''))) return;
      seen.add(k);
      cands.push(r);
    };
    // ①
    scoutXrefs(seeds, o.quoteMax).forEach(function (x) { push({ kind: 'x', fam: x.fam, key: x.key, doc_name: docOfFam(x.fam, x.doc), title: '', quote: x.quote, rel: '← ' + x.from }); });
    // ③
    const noticeDocs = [];
    seeds.forEach(function (c) { if (c && c.doc_name && NOTICE_DOC_RE.test(c.doc_name) && !FILE_DOC_RE.test(c.doc_name) && noticeDocs.indexOf(c.doc_name) < 0) noticeDocs.push(c.doc_name); });
    noticeDocs.forEach(function (doc) {
      const ol = outline[doc];
      if (!ol) return;
      ol.order.forEach(function (k) { if (/^\d/.test(k)) push({ kind: 'n', fam: famOf(doc), key: k, doc_name: doc, title: ol.units[k].title }); });
    });
    // ④
    const bases = [];
    seeds.forEach(function (c) {
      const k = unitKey(c && c.article_no);
      if (!k || !/^\d/.test(k) || FILE_DOC_RE.test(c.doc_name || '')) return;
      const bk = famOf(c.doc_name) + '|' + k;
      if (bases.indexOf(bk) < 0) bases.push(bk);
    });
    bases.forEach(function (bk) {
      const i = bk.lastIndexOf('|'), fam = bk.slice(0, i), key = bk.slice(i + 1);
      (input.delegRows || []).forEach(function (r) {
        if (r.parent_law === fam && r.parent_article === key && r.child_article !== '전체' && !DELEG_SKIP_TITLE_RE.test(r.child_title || ''))
          push({ kind: 'd', fam: r.child_law, key: r.child_article, doc_name: docOfFam(r.child_law, null), title: r.child_title ? r.child_article + '(' + r.child_title + ')' : '', rel: '위임받음 ← ' + fam + ' ' + keyLabel(key) });
        if (r.child_law === fam && r.child_article === key && !DELEG_SKIP_TITLE_RE.test(r.parent_title || ''))
          push({ kind: 'd', fam: r.parent_law, key: r.parent_article, doc_name: docOfFam(r.parent_law, null), title: r.parent_title ? r.parent_article + '(' + r.parent_title + ')' : '', rel: '위임함 → ' + fam + ' ' + keyLabel(key) });
      });
    });
    // ⑤
    annexWanted(seeds).forEach(function (w) {
      const c = seeds.find(function (s) { return s && s.doc_name === w.doc_name && new RegExp('별표\\s*제?\\s*' + w.no + '(?![\\d의])').test(String(s.content || '')); });
      let quote = '';
      if (c) { const s = String(c.content || ''), mm = new RegExp('별표\\s*제?\\s*' + w.no + '(?![\\d의])').exec(s); if (mm) quote = scoutQuote(s, mm.index, mm[0].length, o.quoteMax); }
      push({ kind: 'a', fam: famOf(w.doc_name), key: '별표' + w.no, doc_name: w.doc_name, title: '', quote: quote });
    });
    // 일부만 실린 조(L) — 개요로 「일부」가 확인된 조문만(별표 제외)
    const partial = loadedUnits.filter(function (x) { return !x.whole && /^\d/.test(x.key) && x.total != null; });
    const loaded = partial.map(function (x, i) { return { lid: 'L' + (i + 1), fam: x.fam, key: x.key, doc_name: x.doc_name, have: x.have, total: x.total }; });
    // 줄이기
    let rows = cands.slice();
    const render = function () {
      // 「이미 실린」 목록엔 일부만 실린 조(L)를 빼고 적는다 — 두 목록에 겹치면 「다시 고르지 마세요」와 L번호가 서로 어긋난다
      const partKey = new Set(partial.map(function (x) { return x.doc_name + '|' + x.key; }));
      const byFam = {}, famOrder = [];
      loadedUnits.forEach(function (x) {
        if (partKey.has(x.doc_name + '|' + x.key)) return;
        if (!byFam[x.fam]) { byFam[x.fam] = []; famOrder.push(x.fam); }
        if (byFam[x.fam].indexOf(x.key) < 0) byFam[x.fam].push(x.key);
      });
      let t = '[정찰 색인 — 위 자료에서 한 걸음 닿는 조문 목록]\n이미 실린 조문(다시 고르지 마세요):\n' +
        (famOrder.length ? famOrder.map(function (f) { return '- ' + f + ': ' + byFam[f].map(keyLabel).join(', '); }).join('\n') : '- (없음)');
      if (loaded.length) t += '\n일부만 실린 조문(번호를 고르면 나머지 조각을 더합니다):\n' + loaded.map(function (x) {
        return x.lid + ' ' + x.fam + ' ' + keyLabel(x.key) + ' — ' + (x.have ? x.have + '/' + x.total + '조각 실림' : '인용 문장만 실림(전체 ' + x.total + '조각)');
      }).join('\n');
      t += '\n아직 안 실린 조문 후보:';
      let n = 0;
      ['x', 'n', 'd', 'a'].forEach(function (kd) {
        const rs = rows.filter(function (r) { return r.kind === kd; });
        if (!rs.length) return;
        t += '\n' + SCOUT_KIND_HEAD[kd];
        rs.forEach(function (r) { r.rid = 'R' + (++n); t += '\n' + scoutRowText(r); });
      });
      if (!n) t += '\n(없음)';
      return t;
    };
    const over = function () { return rows.length > o.maxRows || render().length > o.maxChars; };
    let trimmed = 0;
    if (over()) {   // ⓐ 고시당 perNotice개
      const perDoc = {};
      const before = rows.length;
      rows = rows.filter(function (r) { if (r.kind !== 'n') return true; perDoc[r.doc_name] = (perDoc[r.doc_name] || 0) + 1; return perDoc[r.doc_name] <= o.perNotice; });
      trimmed += before - rows.length;
    }
    ['d', 'x', 'n', 'a'].forEach(function (kd) {   // ⓑ 뒤에서 하나씩 — ④ → ① → ③ → ⑤
      while (over()) {
        let idx = -1;
        for (let i = rows.length - 1; i >= 0; i--) if (rows[i].kind === kd) { idx = i; break; }
        if (idx < 0) break;
        rows.splice(idx, 1); trimmed++;
      }
    });
    const text = rows.length || loaded.length ? render() : '';
    const counts = { x: 0, n: 0, d: 0, a: 0 };
    rows.forEach(function (r) { counts[r.kind]++; });
    return { text: text, rows: rows, loaded: loaded, chars: text.length, counts: counts, trimmed: trimmed };
  }
  function scoutRowText(r) {
    const parts = [r.title ? (/^별표/.test(r.key) ? r.title : '제' + r.title) : keyLabel(r.key)];
    if (r.quote) parts.push('인용: "' + r.quote + '"');
    if (r.rel) parts.push(r.rel);
    if (r.n) parts.push(r.n + '조각');
    return r.rid + ' ' + r.fam + '|' + (/^별표/.test(r.key) ? keyLabel(r.key) : r.key) + ' — ' + parts.join(' · ');
  }

  // 2-② 정찰 호출 — 입력 = 질문 + 다룰 항목(aspects) + 색인. 출력 {pick(색인 번호 ≤ SCOUT_APPLY_OPTS.max), need(색인에 없는 조 ≤ maxNeed — 조문 지목 파서로, 못 풀면 버림),
  // missing_aspects(기록용)}. 사내 발췌는 pick ≤12 — 사내 측정 권고로 외부는 8(SCOUT_APPLY_OPTS.max).
  const SCOUT_APPLY_OPTS = { max: 8, maxNeed: 4, maxChars: 25000, perArticle: 8000 };
  const SCOUT_SYSTEM = '당신은 한국 전파·통신 법령 자문의 근거 정찰자입니다. 답을 쓰지 않고, 이미 실린 조문과 색인을 보고 답에 빠진 근거 조문만 고릅니다.';
  const SCOUT_TOOL = {
    name: 'record_scout',
    description: '정찰 결과를 기록한다.',
    input_schema: {
      type: 'object',
      properties: {
        pick: { type: 'array', items: { type: 'string' }, description: '고른 색인 번호(R… 또는 L…), 중요한 순' },
        need: { type: 'array', items: { type: 'string' }, description: '색인에 없지만 꼭 필요한 조문(「법령명 제N조」 꼴)' },
        missing_aspects: { type: 'array', items: { type: 'string' }, description: '다룰 항목 중 실린 자료와 고른 조문으로도 근거가 없는 항목' },
      },
      required: ['pick', 'need', 'missing_aspects'],
    },
  };
  function scoutUserText(question, aspects, indexText, opts) {
    const o = Object.assign({}, SCOUT_APPLY_OPTS, opts || {});
    const a = (aspects || []).filter(Boolean);
    return '질문:\n' + String(question || '') + '\n\n' + (a.length ? '이 질문에서 다룰 항목: ' + a.join(' · ') + '\n\n' : '') + indexText +
      '\n\nrecord_scout 도구로만 답하세요.\n' +
      '- pick: 위 색인에서 질문에 답하는 데 꼭 필요한데 아직 안 실린 조문의 번호(R…), 또는 일부만 실린 조문 가운데 나머지가 필요한 것의 번호(L…). 중요한 순으로 최대 ' + o.max + '개. 제목만 보고 관련이 약한 조문은 고르지 말고, 필요한 것이 없으면 빈 목록.\n' +
      '- need: 색인에 없지만 꼭 필요하다고 확신하는 조문(「법령명 제N조」 꼴, 최대 ' + o.maxNeed + '개, 없으면 빈 목록).\n' +
      '- missing_aspects: 다룰 항목 가운데 실린 자료와 고른 조문으로도 근거가 없을 항목(없으면 빈 목록).';
  }
  function scoutRequest(question, aspects, indexText, opts) {
    const o = Object.assign({}, PLAN_OPTS, opts || {});
    return { model: o.model, max_tokens: o.scoutMaxTokens, thinking: { type: 'disabled' }, system: SCOUT_SYSTEM,
      tools: [SCOUT_TOOL], tool_choice: { type: 'tool', name: SCOUT_TOOL.name },
      messages: [{ role: 'user', content: scoutUserText(question, aspects, indexText, opts) }] };
  }
  // 고른 번호 → 색인 행(R)·일부만 실린 조(L). 모르는 번호·중복은 버리고 max개. need는 글만 다듬는다(풀기는 호출측 named 조회).
  function parseScout(input, index, opts) {
    const o = Object.assign({}, SCOUT_APPLY_OPTS, opts || {});
    const out = { picks: [], need: [], missing: [], raw: 0 };
    if (!input || typeof input !== 'object' || !index) return out;
    const byId = {};
    (index.rows || []).forEach(function (r) { byId[r.rid] = r; });
    (index.loaded || []).forEach(function (x) { byId[x.lid] = Object.assign({ kind: 'rest' }, x); });
    const got = new Set();
    (Array.isArray(input.pick) ? input.pick : []).forEach(function (p) {
      out.raw++;
      const id = String(p == null ? '' : p).trim().toUpperCase().replace(/^([RL])\s*(\d+).*$/, '$1$2');
      const r = byId[id];
      if (!r || got.has(id) || out.picks.length >= o.max) return;
      got.add(id);
      out.picks.push({ rid: r.rid || r.lid, kind: r.kind, fam: r.fam, key: r.key, doc_name: r.doc_name || null });
    });
    out.need = planStrs(input.need, o.maxNeed, 60);
    out.missing = planStrs(input.missing_aspects, 8, 80);
    return out;
  }
  const SCOUT_TAIL = { x: ' — 위 조문이 가리키는 조문', n: ' — 위에 실린 고시의 다른 조문', d: ' — 위 조문과 위임으로 이어진 조문', a: ' — 위 조문이 가리키는 별표',
    rest: ' — 위에 일부만 실린 조문의 나머지 조각', need: ' — 정찰이 지목한 조문' };
  function buildScoutContext(items) {
    if (!items || !items.length) return '';
    return '\n\n---\n\n[정찰로 보탠 조문 — 위 자료를 훑어본 정찰 단계가 질문에 필요하다고 고른 조문]\n' +
      '위 자료가 번호로 가리키거나 같은 고시·위임 관계로 이어진 조문 가운데 질문에 필요해 보여 더한 것입니다. 질문이 묻는 요건·절차·기한·기준·금액이 여기 있으면 함께 제시하세요(관련 없으면 쓰지 않아도 됩니다):\n\n' +
      items.map(function (x, i) { return '[정찰 ' + (i + 1) + '] ' + x.doc_name + ' ' + x.article_no + (SCOUT_TAIL[x.kind] || '') + '\n' + x.content; }).join('\n\n---\n\n');
  }
  function packScout(items) {
    const text = buildScoutContext(items), ids = [];
    items.forEach(function (x) { x.ids.forEach(function (id) { if (typeof id === 'number' && ids.indexOf(id) < 0) ids.push(id); }); });
    return { text: text, chars: text.length, ids: ids, parts: items,
      chunks: items.map(function (x) { return { id: x.ids[0], doc_name: x.doc_name, article_no: x.article_no, content: x.content, _scout: x.kind }; }),
      items: items.map(function (x) { return { rid: x.rid, kind: x.kind, fam: x.fam, key: x.key }; }),
      annexSources: items.filter(function (x) { return x.source; }).map(function (x) { return x.source; }) };
  }
  // 고른 것(sel — parseScout picks + 풀린 need, 순서대로)과 조회한 조각(got[i])으로 구역을 만든다. 조당 perArticle자(조각 경계 — CiteVerify.charPrefix, 첫 조각 하나로 넘으면 자름),
  // 합 maxChars자(넘치는 항목은 건너뛰고 다음 것), max개. 일부만 실린 조(rest)는 실린 조각(loadedIds)을 뺀 나머지만. 별표는 annexBlock(별표 동반과 같은 조각 고르기·출처 꼴).
  function applyScoutPicks(sel, got, loadedIds, question, opts) {
    const o = Object.assign({}, SCOUT_APPLY_OPTS, opts || {});
    const CV = root.CiteVerify;
    const merge = CV ? CV.mergeChunkTexts : function (p) { return p.join('\n'); };
    const have = loadedIds instanceof Set ? loadedIds : new Set(loadedIds || []);
    const items = [];
    let used = 0;
    (sel || []).forEach(function (p, i) {
      if (items.length >= o.max) return;
      let rows = (got[i] || []).filter(function (r) { return r && r.doc_name && famOf(r.doc_name) === p.fam && unitKey(r.article_no) === p.key && !FILE_DOC_RE.test(r.doc_name); });
      if (CV && CV.dropHeadingChunks) rows = CV.dropHeadingChunks(rows);
      if (!rows.length) return;
      let doc = rows[0].doc_name;
      rows.forEach(function (r) { doc = laterDoc(doc, r.doc_name); });
      if (p.doc_name && rows.some(function (r) { return r.doc_name === p.doc_name; })) doc = p.doc_name;
      let mine = rows.filter(function (r) { return r.doc_name === doc; }).sort(function (a, b) { return (a.chunk_index || 0) - (b.chunk_index || 0); });
      let content, ids, articleNo = String(mine[0].article_no || ''), source = null;
      if (/^별표/.test(p.key)) {
        const blk = annexBlock(doc, p.key.slice(2), mine, question);
        if (!blk) return;
        content = blk.text.split('\n').slice(1).join('\n');
        if (content.length > o.perArticle) content = content.slice(0, o.perArticle);
        ids = blk.ids; articleNo = blk.article_no; source = blk.source;
      } else {
        if (p.kind === 'rest') mine = mine.filter(function (r) { return !have.has(r.id); });
        if (!mine.length) return;
        const use = CV && CV.charPrefix ? CV.charPrefix(mine, o.perArticle) : mine.slice(0, 8);
        content = merge(use.map(function (r) { return r.content || ''; }));
        if (content.length > o.perArticle) content = content.slice(0, o.perArticle);
        if (use.length < mine.length) content += '\n(※ 이 조문은 ' + (p.kind === 'rest' ? '나머지 ' : '전체 ') + mine.length + '조각 중 앞 ' + use.length + '조각만 실었습니다. 보이지 않는 항·호가 있을 수 있습니다.)';
        ids = use.map(function (r) { return r.id; });
      }
      const len = doc.length + articleNo.length + (SCOUT_TAIL[p.kind] || '').length + content.length + 20;
      if (used + len > o.maxChars) return;
      used += len;
      items.push({ rid: p.rid || null, kind: p.kind, fam: p.fam, key: p.key, doc_name: doc, article_no: articleNo, content: content, ids: ids, source: source });
    });
    return packScout(items);
  }
  // 참조 자료 전체 상한 — 덧붙이기를 먼저 덜고(trimAddOns에 이 구역 글자를 「나머지」로 넘긴다) 그래도 넘치면 정찰을 고른 역순으로 덜어 낸다. 근거(상위 15·정밀검색·갈래 칸)는 덜지 않는다.
  function trimScout(sc, room) {
    if (!sc || !sc.parts || !sc.text || sc.chars <= room) return sc;
    const items = sc.parts.slice();
    let cur = sc;
    while (items.length && cur.chars > room) { items.pop(); cur = packScout(items); }
    cur.trimmed = sc.parts.length - items.length;
    return cur;
  }
  const SCOUT_EMPTY = { text: '', chars: 0, ids: [], parts: [], chunks: [], items: [], annexSources: [] };
  // 조회까지 — ctx = { question, aspects, seeds, loadedIds, annexLoaded, delegRows }, fetchers = {
  //   outline(문서명) → 개요 행(id·doc_name·article_no·chunk_index, 현행·공개, 조문·별표), familyDocs(법령군들) → [{law_name, doc_name}],
  //   familyArticle(법령군, 조, 문서명) → 그 조 조각들, annexRows(문서명, 번호) → 그 별표 조각들, named(글) → 지목 조의 첫 조각들(need 풀기),
  //   call(요청 본문) → 도구 입력(record_scout) 또는 null(실패·시간 초과 — 호출측이 scoutMs로 끊는다) }.
  // 반환 = packScout 꼴 + { idx(색인 행 수), idxChars, counts, picks(모델이 낸 번호 수), need(풀린 need 수), missing(다룰 항목 중 근거 없음), error, skipped('empty'·'call') }.
  async function fetchScout(ctx, fetchers, opts) {
    opts = opts || {};
    const io = Object.assign({}, SCOUT_INDEX_OPTS, opts.index || {});
    const ap = Object.assign({}, SCOUT_APPLY_OPTS, opts.apply || {});
    const soft = function (fn) { return Promise.resolve().then(fn).then(function (r) { return r || []; }, function () { return []; }); };
    const seeds = ctx.seeds || [];
    const fams = scoutTargetFams(seeds, ctx.delegRows);
    const famDocs = {};
    if (fams.length && fetchers.familyDocs) {
      (await soft(function () { return fetchers.familyDocs(fams); })).forEach(function (r) {
        if (r && r.law_name && r.doc_name) famDocs[r.law_name] = famDocs[r.law_name] ? laterDoc(famDocs[r.law_name], r.doc_name) : r.doc_name;
      });
    }
    const docs = [];
    seeds.forEach(function (c) { if (c && c.doc_name && unitKey(c.article_no) && !FILE_DOC_RE.test(c.doc_name) && docs.indexOf(c.doc_name) < 0) docs.push(c.doc_name); });
    fams.forEach(function (f) { if (famDocs[f] && docs.indexOf(famDocs[f]) < 0) docs.push(famDocs[f]); });
    const olRows = await Promise.all(docs.slice(0, io.maxDocs).map(function (d) { return fetchers.outline ? soft(function () { return fetchers.outline(d); }) : Promise.resolve([]); }));
    const index = buildScoutIndex({ seeds: seeds, loadedIds: ctx.loadedIds, outline: scoutOutline([].concat.apply([], olRows)), famDocs: famDocs,
      delegRows: ctx.delegRows, annexLoaded: ctx.annexLoaded }, io);
    const base = { idx: index.rows.length, idxChars: index.chars, counts: index.counts, idxTrimmed: index.trimmed, picks: 0, need: 0, missing: [], error: null, skipped: null };
    if (!index.text) return Object.assign({}, SCOUT_EMPTY, base, { skipped: 'empty' });
    let input = null;
    try { input = await fetchers.call(scoutRequest(ctx.question, ctx.aspects, index.text, Object.assign({}, opts.plan || {}, ap))); } catch (e) { input = null; }
    if (!input) return Object.assign({}, SCOUT_EMPTY, base, { skipped: 'call', error: 'scout_call' });
    const ps = parseScout(input, index, ap);
    const sel = ps.picks.slice();
    const taken = new Set(sel.map(function (p) { return p.fam + '|' + p.key; }));
    const loadedFam = new Set();
    scoutLoaded(seeds, ctx.loadedIds, null).forEach(function (x) { loadedFam.add(x.fam + '|' + x.key); });
    let needN = 0;
    if (ps.need.length && fetchers.named) {
      const nr = await Promise.all(ps.need.map(function (t) { return soft(function () { return fetchers.named(t); }); }));
      nr.forEach(function (rs) {
        rs.forEach(function (r) {
          const k = unitKey(r && r.article_no);
          if (!k || !/^\d/.test(k)) return;
          const fk = famOf(r.doc_name) + '|' + k;
          if (taken.has(fk) || loadedFam.has(fk)) return;
          taken.add(fk); needN++;
          sel.push({ rid: null, kind: 'need', fam: famOf(r.doc_name), key: k, doc_name: r.doc_name });
        });
      });
    }
    const got = await Promise.all(sel.map(function (p) {
      if (/^별표/.test(p.key)) return fetchers.annexRows ? soft(function () { return fetchers.annexRows(p.doc_name, p.key.slice(2)); }) : Promise.resolve([]);
      return soft(function () { return fetchers.familyArticle(p.fam, p.key, p.doc_name || famDocs[p.fam] || null); });
    }));
    const sc = applyScoutPicks(sel, got, ctx.loadedIds, ctx.question, ap);
    return Object.assign(sc, base, { picks: ps.raw, need: needN, missing: ps.missing });
  }
  function scoutMeta(sc, ms) {
    return { fn: 'scout', ms: ms, rows: sc.error ? null : sc.items.length, error: sc.error || null, idx: sc.idx || 0, idxChars: sc.idxChars || 0,
      picks: sc.picks || 0, need: sc.need || 0, missing: sc.missing || [], skipped: sc.skipped || null, trimmed: sc.trimmed || 0,
      items: (sc.items || []).map(function (x) { return x.kind + ':' + x.fam + ' ' + x.key; }) };
  }

  // 2-③ 체크리스트 — 질문 분석의 다룰 항목(aspects)을 답 호출 지시의 **가변부 끝**에(고정 지시문 system_prompt.js·sync_system_prompt.py는 건드리지 않는다 — 캐시·봇 동기화 그대로).
  // 사내 측정(체크리스트 v2): 빈 절 14 → 0·범위 밖 절 30 → 14. 항목마다 두세 문장, 전체 길이는 평소 그대로, 못 다룬 항목은 답 끝 한 문장.
  function buildChecklistBlock(aspects) {
    const a = (aspects || []).filter(Boolean);
    if (!a.length) return '';
    return '\n\n---\n\n[이 질문에서 다룰 항목]\n' +
      '질문 분석 단계가 뽑은, 이 질문의 답이 다뤄야 할 항목입니다. 항목마다 위 참조 자료에서 근거를 찾아 두세 문장으로 다루고, 근거가 없는 항목은 「이번 검색 자료에 없음」이라고 밝히세요. ' +
      '답 전체 길이는 평소와 같게 하고, 이 목록을 그대로 머리글로 옮겨 적지 않아도 됩니다. 끝내 다루지 못한 항목이 있으면 답 끝에 한 문장으로 적으세요.\n' +
      a.map(function (x) { return '- ' + x; }).join('\n');
  }

  const RagCore = {
    PRIORITY_KW_RE: PRIORITY_KW_RE, VERB_TAIL: VERB_TAIL, extractKeywords: extractKeywords,
    KW_JE_KEEP: KW_JE_KEEP, KW_DO_KEEP: KW_DO_KEEP, stripJosaWord: stripJosaWord,   // 「제도」·「-도」(#338)
    REQ_TAIL_OPTS: REQ_TAIL_OPTS, REQ_CORE: REQ_CORE, stripRequestTail: stripRequestTail,
    LAW_SYNONYMS: LAW_SYNONYMS, PRACTICE_TERMS: PRACTICE_TERMS,
    lawSynonymKeywords: lawSynonymKeywords, expandQueryForSemantic: expandQueryForSemantic,
    TARIFF_OPTS: TARIFF_OPTS, TARIFF_SYN_RE: TARIFF_SYN_RE, TARIFF_OFF_KEYS: TARIFF_OFF_KEYS, TARIFF_OFF_GUARD: TARIFF_OFF_GUARD,   // #334
    tariffSynOff: tariffSynOff, tariffMeta: tariffMeta,
    LAW_TERM_SYNONYMS: LAW_TERM_SYNONYMS, LAW_TERM_MAX: LAW_TERM_MAX, lawTermKeywords: lawTermKeywords,   // L5′(#289)
    GENERIC_QUERY_WORDS: GENERIC_QUERY_WORDS, QUERY_TITLE_STOP: QUERY_TITLE_STOP, isTitleStop: isTitleStop,
    lawRank: lawRank, DOMAIN_DOC_RE: DOMAIN_DOC_RE,
    extractNewsKeywords: extractNewsKeywords,
    NEWS_RANK_OPTS: NEWS_RANK_OPTS, isNewsFillerWord: isNewsFillerWord, newsScoreWords: newsScoreWords, rankNewsCandidates: rankNewsCandidates,   // #309
    PERDOC_LIMIT: PERDOC_LIMIT, TOTAL_CHUNK_CUT: TOTAL_CHUNK_CUT, STREAM_IDLE_MS: STREAM_IDLE_MS,
    EXPAND_OPTS: EXPAND_OPTS, CITING_OPTS: CITING_OPTS, ANNEX_MAX_UNITS: ANNEX_MAX_UNITS, ANNEX_MAX_CHUNKS: ANNEX_MAX_CHUNKS,
    ASM_RARE_MAX: ASM_RARE_MAX,
    RRF_K: RRF_K, articleBonus: articleBonus, rankChunks: rankChunks,
    titleActWeights: titleActWeights, rankLawHits: rankLawHits,
    NAMED_ARTICLE_MAX: NAMED_ARTICLE_MAX, namedArticleRefs: namedArticleRefs, pickNamedArticles: pickNamedArticles,
    fetchNamedArticles: fetchNamedArticles,
    namedAnnexRefs: namedAnnexRefs, pickNamedAnnexes: pickNamedAnnexes, fetchNamedAnnexes: fetchNamedAnnexes,   // 질문이 지목한 별표(#335)
    ADDON_OPTS: ADDON_OPTS, DELEG_OPTS: DELEG_OPTS, NEIGHBOR_OPTS: NEIGHBOR_OPTS,
    ARTICLE_CHARS_CANDIDATE: ARTICLE_CHARS_CANDIDATE, addonUse: addonUse,   // 조 통째(#338, 꺼 둠)
    NOTICE_DOC_RE: NOTICE_DOC_RE, unitKey: unitKey, capSpill: capSpill, pickSpill: pickSpill,
    delegationBases: delegationBases, pickDelegations: pickDelegations, neighborTarget: neighborTarget, pickNeighbors: pickNeighbors, neighborWhole: neighborWhole,
    buildAddOnContext: buildAddOnContext, fetchAddOns: fetchAddOns, trimAddOns: trimAddOns,
    // 집행 조문 따라가기(#337)
    ENFORCE_OPTS: ENFORCE_OPTS, ENFORCE_ROWS: ENFORCE_ROWS, enforceTargets: enforceTargets, lawsNamedIn: lawsNamedIn, enforceRowTargets: enforceRowTargets,
    // 자문 빠뜨림 2차(#283-보론2) — 형제 순서·공통 인용·덧붙인 조문의 별표 1칸
    XREF_OPTS: XREF_OPTS, pickXrefs: pickXrefs, xrefTargets: xrefTargets,
    annexWanted: annexWanted, annexBlock: annexBlock, pickAnnexChunks: pickAnnexChunks, docDate: docDate,
    ANNEX_OPTS: ANNEX_OPTS, docGrade: docGrade, annexOtherGrade: annexOtherGrade, annexSameRefs: annexSameRefs, fetchAnnexUnits: fetchAnnexUnits,   // 별표 싣기 보완(2026-12-08)
    fetchAnnexWhole: fetchAnnexWhole, pickAnnexWhole: pickAnnexWhole, annexWholeCands: annexWholeCands, annexWholeMeta: annexWholeMeta, annexWholeChunk: annexWholeChunk,   // 별표 통째 싣기(사내 꼴, 꺼 둠 — 2026-12-10)
    annexRefs: annexRefs, annexGradeWord: annexGradeWord, annexParentBase: annexParentBase, annexParentTarget: annexParentTarget, annexParentTextOk: annexParentTextOk, annexSpotClean: annexSpotClean, annexSpotSentence: annexSpotSentence,
    resolveParentAnnexes: resolveParentAnnexes, annexViaNote: annexViaNote,   // ⓑ′ 상위 법령 별표(2026-12-10, 꺼 둠)
    // 못 찾은 별표 채우기(2026-12-16, 켬 — 사내 advise_annex_fill.py 이식)
    ANNEX_FILL_OPTS: ANNEX_FILL_OPTS, ANNEX_FILL_NEG_RE: ANNEX_FILL_NEG_RE, ANNEX_FILL_LEARN_RE: ANNEX_FILL_LEARN_RE, ANNEX_FILL_HEAD: ANNEX_FILL_HEAD,
    annexFillTold: annexFillTold, annexFillSpots: annexFillSpots, annexFillNos: annexFillNos, annexFillResolve: annexFillResolve, annexFillState: annexFillState,
    annexFillItem: annexFillItem, annexFillBlock: annexFillBlock, annexFillFit: annexFillFit, annexFillChunks: annexFillChunks, annexFillMeta: annexFillMeta,
    fetchAnnexFill: fetchAnnexFill, annexFillBanner: annexFillBanner,
    // 2단계(#354 — 조문·한 걸음 더·마저 싣기·처음 답 지키기)
    ANNEX_FILL_ART_HEAD: ANNEX_FILL_ART_HEAD, ANNEX_FILL_KEEP_HEAD: ANNEX_FILL_KEEP_HEAD, ANNEX_FILL_KEEP_TAIL: ANNEX_FILL_KEEP_TAIL, ANNEX_FILL_ART_PART_NOTE: ANNEX_FILL_ART_PART_NOTE,
    annexFillKeepBlock: annexFillKeepBlock, annexFillArtSpots: annexFillArtSpots, annexFillMentions: annexFillMentions, annexFillPick: annexFillPick,
    annexFillArtFams: annexFillArtFams, annexFillArtItem: annexFillArtItem, annexFillAnnexItem: annexFillAnnexItem, annexFillBlock2: annexFillBlock2, annexFillKind: annexFillKind,
    annexFillFollowNo: annexFillFollowNo, annexFillFollowFam: annexFillFollowFam, annexFillLoss: annexFillLoss, annexFillLossTokens: annexFillLossTokens,
    // L8 경과조치 따라가기(#290)
    ADDENDUM_TRIGGER_RE: ADDENDUM_TRIGGER_RE, ADDENDUM_OPTS: ADDENDUM_OPTS, ADDENDUM_TITLE_RE: ADDENDUM_TITLE_RE,
    ADDENDUM_GENERIC_RE: ADDENDUM_GENERIC_RE, addendumKeywords: addendumKeywords, addendumForeign: addendumForeign,   // #290-보론 D2·D4
    addendumWanted: addendumWanted, addendumBases: addendumBases, addendumRefs: addendumRefs, addendumCandidates: addendumCandidates,
    addendumHead: addendumHead, pickAddenda: pickAddenda,
    // L9 준용 따라가기(#300)
    APPLY_OPTS: APPLY_OPTS, APPLY_DIRECTIVE_RE: APPLY_DIRECTIVE_RE, refLawOf: refLawOf, applyRefs: applyRefs, applyTargets: applyTargets, applyKeywords: applyKeywords, pickApply: pickApply,
    buildRagContext: buildRagContext, buildKbContext: buildKbContext,
    // 시행 전 제정 법령(#311)
    PENDING_NEW_OPTS: PENDING_NEW_OPTS, pickPendingNew: pickPendingNew, buildPendingNewContext: buildPendingNewContext, fetchPendingNew: fetchPendingNew,
    // 사업자 이용약관 게이트(#312-보론)
    YAK_DOC_RE: YAK_DOC_RE, YAK_GATE_OPTS: YAK_GATE_OPTS, isYakDoc: isYakDoc, yakGateWanted: yakGateWanted, dropYakRows: dropYakRows, yakGateNote: yakGateNote,
    // 사업자 이용약관 구역(#312-보론2, (D))
    YAK_SECTION_OPTS: YAK_SECTION_OPTS, pickYakArticles: pickYakArticles, buildYakContext: buildYakContext, fetchYakSection: fetchYakSection,
    // 관련 법령 체계(관계도 주제) 구역(#329)
    TOPIC_OPTS: TOPIC_OPTS, topicArtRe: topicArtRe, topicBases: topicBases, topicGraph: topicGraph, pickTopics: pickTopics,
    topicDf: topicDf, scoreTopics: scoreTopics, topicSibling: topicSibling,   // D1′(#329-보론)
    topicPresentFams: topicPresentFams, buildTopicContext: buildTopicContext, fetchTopics: fetchTopics,
    // 지시문 보유 지식 베이스 절의 현행 법률 목록(#332)
    KB_LAW_LIST_TOKEN: KB_LAW_LIST_TOKEN, KB_LAW_LIST_FALLBACK: KB_LAW_LIST_FALLBACK, kbLawNames: kbLawNames, fillKbLawList: fillKbLawList,
    // 자문 품질 1차 묶음(#339, 꺼 둠) — 질문 분석·갈래 칸·정찰·체크리스트
    PLAN_OPTS: PLAN_OPTS, PLAN_KINDS: PLAN_KINDS, PLAN_SYSTEM: PLAN_SYSTEM, PLAN_TOOL: PLAN_TOOL, planUserText: planUserText, planRequest: planRequest,
    toolInput: toolInput, parsePlan: parsePlan, planMeta: planMeta,
    BRANCH_OPTS: BRANCH_OPTS, pickBranchSlots: pickBranchSlots, fetchBranchSlots: fetchBranchSlots, branchTail: branchTail,
    SCOUT_INDEX_OPTS: SCOUT_INDEX_OPTS, scoutOutline: scoutOutline, scoutTargetFams: scoutTargetFams, scoutXrefs: scoutXrefs, scoutLoaded: scoutLoaded,
    buildScoutIndex: buildScoutIndex, SCOUT_APPLY_OPTS: SCOUT_APPLY_OPTS, SCOUT_SYSTEM: SCOUT_SYSTEM, SCOUT_TOOL: SCOUT_TOOL, scoutUserText: scoutUserText,
    scoutRequest: scoutRequest, parseScout: parseScout, buildScoutContext: buildScoutContext, applyScoutPicks: applyScoutPicks, trimScout: trimScout,
    SCOUT_EMPTY: SCOUT_EMPTY, fetchScout: fetchScout, scoutMeta: scoutMeta, buildChecklistBlock: buildChecklistBlock,
  };
  root.RagCore = RagCore;
  if (typeof module !== 'undefined' && module.exports) module.exports = RagCore;
})(typeof globalThis !== 'undefined' ? globalThis : this);
