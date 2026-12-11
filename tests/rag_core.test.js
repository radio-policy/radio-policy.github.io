// node tests/rag_core.test.js — supabase/functions/_shared/rag_core.js 순수 규칙 검증 (#215, 2026-09-25, 프레임워크·네트워크 없음)
//
// 두 가지를 본다. ① 규칙 자체(키워드 추출·어휘 대응·제외어·RRF 융합·조문 정밀검색 순위·컨텍스트 문구)가 기대대로인가.
// ② 구조 가드 — app.js·rag.ts가 여기 있는 이름을 다시 정의하지 않았나(재정의는 곧 '두 벌'로 되돌아가는 것).
var fs = require('fs');
var path = require('path');
var ROOT = path.join(__dirname, '..');
// 번호로 지목한 조문(#245)은 인용 검증기의 법령명 읽기(lawNameBefore·lawScope)를 쓴다 — 브라우저·Edge처럼 먼저 싣는다
require(path.join(ROOT, 'supabase', 'functions', '_shared', 'cite_verify.js'));
var RC = require(path.join(ROOT, 'supabase', 'functions', '_shared', 'rag_core.js'));

var fails = 0, total = 0;
function eq(name, got, want) {
  total++;
  var g = JSON.stringify(got), w = JSON.stringify(want);
  if (g === w) console.log('ok    ' + name);
  else { fails++; console.log('FAIL  ' + name + '\n      got  ' + g + '\n      want ' + w); }
}
function ok(name, cond, extra) {
  total++;
  if (cond) console.log('ok    ' + name);
  else { fails++; console.log('FAIL  ' + name + (extra !== undefined ? '\n      ' + JSON.stringify(extra) : '')); }
}

// ── 내보내기 목록 ──
var NAMES = ['PRIORITY_KW_RE', 'VERB_TAIL', 'extractKeywords', 'LAW_SYNONYMS', 'PRACTICE_TERMS', 'lawSynonymKeywords',
  'expandQueryForSemantic', 'GENERIC_QUERY_WORDS', 'QUERY_TITLE_STOP', 'isTitleStop', 'lawRank', 'DOMAIN_DOC_RE',
  'extractNewsKeywords', 'NEWS_RANK_OPTS', 'isNewsFillerWord', 'newsScoreWords', 'rankNewsCandidates', 'PERDOC_LIMIT', 'TOTAL_CHUNK_CUT', 'STREAM_IDLE_MS', 'EXPAND_OPTS', 'CITING_OPTS',
  'ANNEX_MAX_UNITS', 'ANNEX_MAX_CHUNKS', 'ASM_RARE_MAX', 'RRF_K', 'articleBonus', 'rankChunks', 'titleActWeights',
  'rankLawHits', 'NAMED_ARTICLE_MAX', 'namedArticleRefs', 'pickNamedArticles', 'fetchNamedArticles', 'buildRagContext', 'buildKbContext',
  // 질문이 지목한 별표(#335)
  'namedAnnexRefs', 'pickNamedAnnexes', 'fetchNamedAnnexes',
  // 자문 빠뜨림 1차 덧붙이기(#283)
  'ADDON_OPTS', 'DELEG_OPTS', 'NEIGHBOR_OPTS', 'NOTICE_DOC_RE', 'unitKey', 'capSpill', 'pickSpill', 'delegationBases', 'pickDelegations',
  'neighborTarget', 'pickNeighbors', 'buildAddOnContext', 'fetchAddOns', 'trimAddOns',
  // 2차(#283-보론2)
  'XREF_OPTS', 'pickXrefs', 'xrefTargets', 'annexWanted', 'annexBlock', 'pickAnnexChunks', 'docDate',
  // 별표 싣기 보완(2026-12-08 — 조각 없는 별표 건너뛰기·급이 다른 「영 [별표N]」·「별표 N과 같다」 통째)
  'ANNEX_OPTS', 'docGrade', 'annexOtherGrade', 'annexSameRefs', 'fetchAnnexUnits',
  // 별표 통째 싣기(사내 꼴, 꺼 둠 — 2026-12-10)
  'fetchAnnexWhole', 'pickAnnexWhole', 'annexWholeCands', 'annexWholeMeta', 'annexWholeChunk',
  // 법령 용어 동의어(L5′, #289)
  'LAW_TERM_SYNONYMS', 'LAW_TERM_MAX', 'lawTermKeywords',
  // L8 경과조치 따라가기(#290)
  'ADDENDUM_TRIGGER_RE', 'ADDENDUM_OPTS', 'ADDENDUM_TITLE_RE', 'addendumWanted', 'addendumBases', 'addendumRefs', 'addendumCandidates',
  'addendumHead', 'pickAddenda',
  // #290-보론(Fable 재검토 D2·D4)
  'ADDENDUM_GENERIC_RE', 'addendumKeywords', 'addendumForeign',
  // L9 준용 따라가기(#300)
  'APPLY_OPTS', 'APPLY_DIRECTIVE_RE', 'refLawOf', 'applyRefs', 'applyTargets', 'applyKeywords', 'pickApply', 'neighborWhole',
  // 시행 전 제정 법령(#311)
  'PENDING_NEW_OPTS', 'pickPendingNew', 'buildPendingNewContext', 'fetchPendingNew',
  // 사업자 이용약관 게이트(#312-보론)
  'YAK_DOC_RE', 'YAK_GATE_OPTS', 'isYakDoc', 'yakGateWanted', 'dropYakRows', 'yakGateNote',
  // 사업자 이용약관 구역(#312-보론2, (D))
  'YAK_SECTION_OPTS', 'pickYakArticles', 'buildYakContext', 'fetchYakSection',
  // 관련 법령 체계(관계도 주제, #329)
  'TOPIC_OPTS', 'topicArtRe', 'topicBases', 'topicGraph', 'pickTopics', 'topicPresentFams', 'buildTopicContext', 'fetchTopics',
  'topicDf', 'scoreTopics', 'topicSibling',
  // 질문 끝 요청어 떼기(#330)
  'REQ_TAIL_OPTS', 'REQ_CORE', 'stripRequestTail',
  // 요금·할인 대응(#334)
  'TARIFF_OPTS', 'TARIFF_SYN_RE', 'TARIFF_OFF_KEYS', 'TARIFF_OFF_GUARD', 'tariffSynOff', 'tariffMeta',
  // 지시문 보유 지식 베이스 절의 현행 법률 목록(#332)
  'KB_LAW_LIST_TOKEN', 'KB_LAW_LIST_FALLBACK', 'kbLawNames', 'fillKbLawList',
  // 집행 조문 따라가기(#337)
  'ENFORCE_OPTS', 'ENFORCE_ROWS', 'enforceTargets', 'lawsNamedIn', 'enforceRowTargets',
  // 자문 품질 1차 순수 규칙(#338 — 사내 설계 발췌 1-ⓐ~ⓒ)
  'KW_JE_KEEP', 'KW_DO_KEEP', 'stripJosaWord', 'ARTICLE_CHARS_CANDIDATE', 'addonUse',
  // 자문 품질 1차 묶음(#339 — 사내 설계 발췌 1-ⓓ·1-ⓔ·2-⓪·2-②·2-③, 꺼 둠)
  'PLAN_OPTS', 'PLAN_KINDS', 'PLAN_SYSTEM', 'PLAN_TOOL', 'planUserText', 'planRequest', 'toolInput', 'parsePlan', 'planMeta',
  'BRANCH_OPTS', 'pickBranchSlots', 'fetchBranchSlots', 'branchTail',
  'SCOUT_INDEX_OPTS', 'scoutOutline', 'scoutTargetFams', 'scoutXrefs', 'scoutLoaded', 'buildScoutIndex', 'SCOUT_APPLY_OPTS', 'SCOUT_SYSTEM', 'SCOUT_TOOL',
  'scoutUserText', 'scoutRequest', 'parseScout', 'buildScoutContext', 'applyScoutPicks', 'trimScout', 'SCOUT_EMPTY', 'fetchScout', 'scoutMeta', 'buildChecklistBlock'];
NAMES.forEach(function (n) { ok('export ' + n, RC[n] !== undefined); });

// ── 법령 키워드 추출 ──
eq('extractKeywords 법령 명사 우선·상한 5', RC.extractKeywords('우리 회사가 직접 운영하는 대리점에서 추가지원금을 이용자에 따라 다르게 지급하면 문제인가요'),
  ['대리점', '추가지원금', '이용자', '우리', '회사']);   // '지급하면'은 우선 명사가 아니라 뒤로 밀려 잘린다
eq('extractKeywords 용언 어미를 조사보다 먼저(#244, "운영하는"→"운영")', RC.extractKeywords('주파수를 할당하고 운영하는 경우'), ['주파수', '할당', '운영', '경우']);
eq('extractKeywords 어미 확장(#244, 변경하려면)', RC.extractKeywords('기간통신사업 등록을 변경하려면'), ['등록', '기간통신사업', '변경']);
eq('extractKeywords 어미 확장(#244, 산정하나요)', RC.extractKeywords('주파수 재할당 대가는 어떻게 산정하나요'), ['주파수', '재할당', '대가', '산정']);
eq('extractKeywords 낱말 전체가 어미면 버림(#244, 해야)', RC.extractKeywords('주파수 반납 해야 하나'), ['주파수', '반납']);
eq('extractKeywords 취소하는→취소(#244)', RC.extractKeywords('위치정보사업 허가를 취소하는 경우'), ['위치정보사업', '허가', '취소', '경우']);
eq('extractKeywords 요청 말투 제외(#244, 알려줘)', RC.extractKeywords('적합성평가 면제 대상 기자재를 알려줘'), ['적합성평', '면제', '대상', '기자재']);
eq('extractKeywords 요청 말투는 조사 떼기 전 낱말로도(#244, 다른가·무엇인가)', RC.extractKeywords('전파법 제16조와 시행령 제18조는 무엇인가 다른가'), ['전파법', '제16조', '시행령', '제18조']);
// 기각 가드(#244): 상투어를 추출에서 버리면 대응표·확장어가 10칸 안으로 들어와 조문 정밀검색 순위를 흔든다(전파법 제25조의2 탈락 실측)
eq('extractKeywords 상투어는 추출에서 버리지 않음(#244 기각안)', RC.extractKeywords('3G 종료 관련 조항은?'), ['3G', '종료', '관련', '조항']);
// 조사 「이나·나」·어미 「거나」(장동선 판정 §4-5, 2026-10-15) — 「금지나」가 그대로 키워드라 아무것도 못 찾았다
eq('extractKeywords 조사 나: 금지나→금지(q21)', RC.extractKeywords('이통사 신규모집 금지나 영업정지 처분'), ['이통사', '신규모집', '금지', '영업정지', '처분']);
eq('extractKeywords 조사 이나: 처분이나→처분', RC.extractKeywords('시정명령이나 처분이나 과징금'), ['과징금', '시정명령', '처분']);
eq('extractKeywords 어미 거나: 면제받거나→면제받(반쪽 「면제받거」 아님)', RC.extractKeywords('전파사용료를 면제받거나 감면받는 무선국'), ['전파사용료', '무선국', '면제받', '감면받']);
eq('extractKeywords 하나·되나·드나·있나는 그대로(뗀 뒤 1글자)', RC.extractKeywords('하나 되나 드나 있나'), ['되나', '드나', '있나']);
eq('extractKeywords 「나」로 끝나는 명사 보호 — 안테나·코로나(조사는 뗌)', [RC.extractKeywords('기지국안테나 코로나'), RC.extractKeywords('안테나를 교체')], [['기지국안테나', '코로나'], ['안테나', '교체']]);
eq('extractKeywords 「나」까지 한 낱말(아무나·얼마나)·용언 「-으나·-거나」 반쪽은 종전처럼 통째로',
  [RC.extractKeywords('아무나 얼마나'), RC.extractKeywords('실태점검했으나 조치'), RC.extractKeywords('받거나 내지')], [['아무나', '얼마나'], ['실태점검했으나', '조치'], ['받거나', '내지']]);
// 「제도」·「-도」(#338, 사내 설계 1-ⓐ) — 합성어 「X제도」는 X, 「-제」+조사 도는 조사만, 「도」로 끝나는 명사는 그대로
eq('extractKeywords 「X제도」 → X(제도 조각 없음)', [RC.extractKeywords('자기적합확인제도 대상은'), RC.extractKeywords('허가제도와 등록제도'), RC.extractKeywords('자기적합확인제도를 알려줘')],
  [['자기적합확인', '대상'], ['허가', '등록'], ['자기적합확인']]);
eq('extractKeywords 「-제」 보호(규제·문제 …)+조사 도 → 조사만', [RC.extractKeywords('사전규제도 폐지'), RC.extractKeywords('경제도 고려')], [['폐지', '사전규제'], ['경제', '고려']]);
eq('extractKeywords 앞말 1글자 이하(법제도·제도·제도를)는 종전 그대로', [RC.extractKeywords('법제도 정비'), RC.extractKeywords('제도를 바꾸려면')], [['법제', '정비'], ['제도', '바꾸려면']]);
eq('extractKeywords 「도」로 끝나는 명사 보호(이용한도·전계강도·주파수용도), 「한도를」은 를만', [RC.extractKeywords('이용한도 초과'), RC.extractKeywords('전계강도 측정'), RC.extractKeywords('주파수용도 변경'), RC.extractKeywords('한도를 넘으면')],
  [['이용한도', '초과'], ['전계강도', '측정'], ['주파수용도', '변경'], ['한도', '넘으면']]);
// 아는 한계(#338 — 사내 목록 1:1): 보호 목록은 끝 일치라 「변경+도」·「개정+도」처럼 명사+조사 도가 「-경도」·「-정도」에 걸리면 조사가 안 떨어진다.
// 외부 실제 자문 153문항에서는 0건(바뀐 낱말은 「전자파강도」 1건뿐, 11-08). 목록을 바꾸려면 사내판과 같이.
eq('extractKeywords 끝 일치 한계 — 변경도·개정도는 그대로(아는 한계, 되돌리면 이 줄을 고칠 것)', [RC.extractKeywords('변경도 신고'), RC.extractKeywords('개정도 필요')], [['신고', '변경도'], ['개정도', '필요']]);

// ── 뉴스 키워드 추출 (2026-09-25 합집합) ──
eq('extractNewsKeywords 조사 절단·분야어 우선', RC.extractNewsKeywords('같은 지하철인데 통신사 와이파이 속도 차이 분석해줘'), ['지하철', '와이파이', '속도']);
eq('extractNewsKeywords 대시보드에만 있던 분야어(해킹·유출)', RC.extractNewsKeywords('해킹 유출 사고 대응 방법'), ['해킹', '유출', '사고']);
eq('extractNewsKeywords 봇에만 있던 분야어(3G·종료·IoT)', RC.extractNewsKeywords('3G 종료 이후 IoT 회선은 처리'), ['3G', '종료', 'IoT', '이후', '회선', '처리']);
eq('extractNewsKeywords 분야어 밖은 긴 단어 먼저', RC.extractNewsKeywords('가나 가나다라 가나다 전망'), ['가나다라', '가나다', '가나']);
eq('extractNewsKeywords 조사 나는', RC.extractNewsKeywords('경쟁사는 어떻게'), ['경쟁사']);

// ── 자문 뉴스 구역 채점(#309) — 합성 기사(실제 기사 본문은 저장소에 두지 않는다) ──
(function () {
  var art = function (title, content, d, event) { return { title: title, source: 's', published_at: d || '2026-10-01', content: content, event: event || null }; };
  var titles = function (r) { return r.picked.map(function (n) { return n.title; }); };
  // 10-14 사건(07615ed2) 꼴: 흔한 낱말(주파수·이동통신·사업자·조건)의 최신 10건을 스페이스X·속도 순위 기사가 차지 —
  // 종전엔 스페이스X 6점(제목 목록 둘), 재할당 기사 3점이었다. 이제는 후보 안 희소도 가중 + 실제 포함 여부로 센다.
  var fill = [1, 2, 3, 4, 5, 6].map(function (i) { return art('통신 사업자 ' + i + '분기 실적 발표', '사업자 실적 조건 공개', '2026-10-1' + (i % 4)); });
  var rows = [
    art('머스크, 美 이동통신 도전장…스페이스X 주파수 인수', '스페이스X가 이동통신 주파수를 인수했다.', '2026-10-11', '스페이스X 주파수 인수'),
    art('스페이스X, 80억 달러 규모 주파수 인수…이동통신 진출', '스페이스X 주파수 이동통신 사업자', '2026-10-11', '스페이스X 주파수 인수'),
    art('韓 인터넷 속도 전세계 22위?…"측정조건 밝혀야"', '측정조건이 다르다. 사업자들은 반발.', '2026-10-14'),
    art('주파수 재할당 셈법 손본다', '과기정통부가 주파수 재할당 대가 산정을 개편한다. 이동통신 사업자 부담.', '2026-09-14', '재할당 대가 개편'),
    art('투자한 만큼 주파수 값 낮춰야…재할당 제도 개편 필요', '재할당 대가 약 3조 원. 이동통신 사업자.', '2026-09-11'),
    art('AI 시대 주파수 재할당 대가 산정 개선 착수', '주파수 재할당 대가 연구반. 이동통신 사업자', '2026-08-13', '재할당 연구반'),
  ].concat(fill);
  var kws = ['주파수', '재할당', '이동통신', '사업자', '시사점', '조건'];
  var r = RC.rankNewsCandidates(kws, rows.concat(rows.slice(0, 3)));   // 같은 기사가 여러 조회에 걸려도 한 번
  eq('뉴스 채점 재할당 질문 — 재할당 기사 3건, 스페이스X·속도 순위 없음', titles(r),
    ['주파수 재할당 셈법 손본다', 'AI 시대 주파수 재할당 대가 산정 개선 착수', '투자한 만큼 주파수 값 낮춰야…재할당 제도 개편 필요']);
  eq('뉴스 채점 가장 희귀한 낱말 = 후보 안 건수가 가장 적은 낱말', r.rare, '시사점');
  // 같은 사건 하나만: event가 같거나 제목 두 글자 묶음 겹침 ≥ 0.35
  var dupRows = [
    art('주파수 재할당 연구반 발족', '재할당 연구반 주파수', '2026-08-13', '재할당 연구반 발족'),
    art('정부, 주파수 재할당 대가 연구반 첫 회의', '재할당 연구반 주파수', '2026-08-13', '재할당 연구반 발족'),
    art('주파수 재할당 연구반 발족했다', '재할당 연구반 주파수', '2026-08-12'),
    art('주파수 재할당 대가 산식 공개 임박', '재할당 대가 주파수', '2026-08-01'),
  ].concat(fill);
  eq('뉴스 채점 같은 사건(event 같음·제목 겹침) 빼기', titles(RC.rankNewsCandidates(['주파수', '재할당', '연구반'], dupRows)),
    ['주파수 재할당 연구반 발족', '주파수 재할당 대가 산식 공개 임박']);
  // 영문 낱말 경계 — 「3G」는 「3GPP」에 걸리지 않는다(10-08~ 「3G 서비스 종료 절차」 3회 질문이 모두 3GPP 회의 기사였다)
  var g = RC.rankNewsCandidates(['3G', '서비스', '절차', '기한'], [
    art('3GPP 표준화 회의 국내 개최', '3GPP 회의 서비스 표준', '2026-10-10'),
    art('SKT, 3G 서비스 종료 추진', '3G 서비스 종료 절차를 밟는다', '2026-08-20'),
  ].concat(fill));
  eq('뉴스 채점 3G ≠ 3GPP', titles(g), ['SKT, 3G 서비스 종료 추진']);
  eq('newsScoreWords 영문+한글 붙여 쓴 낱말은 갈라 셈·말투 낱말 빼기', RC.newsScoreWords(['3G서비스', '종료하기위한', '절차', '기한']), ['3G', '서비스', '절차', '기한']);
  // 말투 낱말 — 어미 모양으로 가린다(낱말 목록을 질문에 맞춰 늘리지 말 것)
  var filler = ['뭐지', '있을까', '응해야', '요구하', '해당하는경우', '종료하기위한', '가능한지', '가능하나', '정해지나', '다르게', '이를', '법을', '3번', '필요한', '철회된',
    '받으려면', '거쳐야', '어떠한', '부분이다', '괜찮은', '무관하며', '추가적인', '확인해줘', '로밍해서', '실태점검했으나', '누가'];
  eq('isNewsFillerWord 말투 낱말', filler.filter(function (w) { return !RC.isNewsFillerWord(w); }), []);
  var content = ['기한', '권한', '제한', '신고기한', '품질저하', '분야', '재할당', '대가', '전파사용료', '마을', '3G', 'AI', '이용자보호법', '정부', '신고', '광고', '영업정지',
    '금지', '안테나', '하나금융', '재난로밍', '사전승낙', '보조금', '과징금', '산정'];
  eq('isNewsFillerWord 내용 낱말은 남김', content.filter(function (w) { return RC.isNewsFillerWord(w); }), []);
  eq('뉴스 채점 말투 낱말이 걸린 제목은 안 고름(「이게 뭐지」)', titles(RC.rankNewsCandidates(['재난로밍', '이동통신', '있는', '조건', '뭐지'],
    [art('이게 뭐지? 신기한 접는 폰', '이동통신 조건 없이 쓴다', '2026-10-12')].concat(fill))), []);
  // 최소 관련도 — 제목에 낱말 1개 이상 + (낱말 2개 이상 또는 제목에 가장 희귀한 낱말)
  // (낱말마다 본문 조회가 그 낱말을 담은 기사를 가져오므로 후보 안 건수는 보통 1 이상 — 「3개월」은 본문에만 든 기사들로)
  var m = RC.rankNewsCandidates(['사전승낙', '판매점', '3개월'], [
    art('사전승낙 제도 손질 착수', '방송통신위원회 판매점 제도 개편', '2026-09-01'),
    art('사전승낙 설명회 열려', '방송통신위원회 제도 설명', '2026-09-02'),
    art('판매점 매출 급감', '휴대폰 판매점 매출', '2026-10-02'),
    art('판매점 협회 성명', '판매점 협회', '2026-10-03'),
  ].concat([1, 2, 3].map(function (i) { return art('요금 할인 ' + i + '탄', '최대 3개월 할인', '2026-10-0' + i); })).concat(fill));
  // #309-보론2: 채점 낱말이 둘 이상이면 기사도 둘 이상 — 가장 희귀한 낱말만 제목에 있고 다른 낱말이 어디에도 없는 기사(설명회)는 버림
  eq('뉴스 채점 강한 낱말이 제목에 있고 다른 낱말이 본문에 있으면 받음, 강한 낱말 하나뿐·흔한 낱말 하나뿐인 기사는 버림', titles(m), ['사전승낙 제도 손질 착수']);
  eq('뉴스 채점 관련 기사 없으면 비움(아무 기사나 채우지 않음)', titles(RC.rankNewsCandidates(['무선국', '개설', '신고'], fill)), []);
  eq('뉴스 채점 채점 낱말이 모두 말투면 비움', titles(RC.rankNewsCandidates(['그럼', '어기면', '얼마야'], fill)), []);
  // #309-보론(NV1·회귀 세트에서 본 빈틈 — 원칙으로 보완, 표본 밖 NV2로 확인)
  eq('isNewsFillerWord 양보·조건·-어져·지시어·부정 서술어', ['해도', '신고해도', '어기면', '따르면', '정해져', '그거', '그럼', '아니라', '혹시'].filter(function (w) { return !RC.isNewsFillerWord(w); }), []);
  eq('isNewsFillerWord 「면」으로 끝나는 명사·질문 속 동사형은 남김', ['감면', '사면', '측면', '서면', '개설할', '전라도'].filter(function (w) { return RC.isNewsFillerWord(w); }), []);
  // 채점 낱말이 하나뿐이면 전문어(제목 조회가 꽉 차지 않은 낱말 — 창 전체 제목 10건 미만)일 때만
  var fineRows = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map(function (i) { return art('과태료 ' + i + '건 부과', '과태료 부과', '2026-10-0' + (i % 9 + 1)); });
  eq('뉴스 채점 낱말 하나 + 흔한 말(제목 10건 이상)이면 비움(「그럼 그거 어기면 과태료는 얼마야?」)', titles(RC.rankNewsCandidates(['어기면', '과태료', '얼마야', '그럼', '그거'], fineRows.concat(fill))), []);
  eq('뉴스 채점 낱말 하나 + 전문어(제목 10건 미만)면 받음(서술어가 6칸을 차지한 긴 질문, D43 Q27 꼴)',
    titles(RC.rankNewsCandidates(['반영하려고', '사전승낙', '가능하나', '신청하여', '발생하여', '방지하기'],
      [art('판매점 첫 사전승낙 철회 중징계', '사전승낙 철회', '2026-09-20'), { title: '사전승낙 제도 설명회', content: null, published_at: '2026-09-01' }].concat(fill))), ['판매점 첫 사전승낙 철회 중징계']);
  eq('뉴스 채점 본문 없는 기사는 후보 아님', titles(RC.rankNewsCandidates(['재할당', '주파수'], [{ title: '주파수 재할당 대가 확정', content: null, published_at: '2026-10-01' }].concat(fill))), []);
  // #309-보론2(NV1·NV2에서 본 빈틈 — 어미 모양·원칙으로 보완, 표본 밖 NV3로 확인)
  eq('isNewsFillerWord ㅆ 받침 활용·관형 어미·인용·해요체·부사 「-히」·「없이」', ['나왔지', '접겠다고', '손봤다고', '있었는데', '없어진', '정해진', '알려진',
    '시끄럽던', '말씀하신', '대응한다고', '거예요', '언제부터고요', '정확히', '철저히', '없이', '끊김없이'].filter(function (w) { return !RC.isNewsFillerWord(w); }), []);
  eq('isNewsFillerWord 같은 끝 글자의 명사는 남김', ['추진', '촉진', '여진', '역할', '관할', '통신', '수요', '필요', '런던', '신체적', '실적'].filter(function (w) { return RC.isNewsFillerWord(w); }), []);
  eq('newsScoreWords 조사 「이랑·한테」는 떼고, 하다 동사 미래 관형 「-할」은 줄기 명사로(「역할」은 그대로)',
    RC.newsScoreWords(['핵심이랑', '사업자한테', '개설할', '역할', '나왔지', '3G서비스']), ['핵심', '사업자', '개설', '역할', '3G', '서비스']);
  // 두 글자 한글 낱말은 한글 덩어리 한가운데에 걸린 것을 세지 않는다(「현장애로」 = 현장+애로)
  eq('뉴스 채점 두 글자 낱말이 한글 덩어리 한가운데(「현장애로」)면 안 셈, 덩어리 끝(「통신장애」)은 셈',
    titles(RC.rankNewsCandidates(['통화품질', '장애', '손해배상'], [
      art('기업 현장애로 신속 해소', '현장애로 손해배상 소송', '2026-10-05'),
      art('통신장애 손해배상 기준 손질', '통신장애 손해배상', '2026-10-04'),
    ].concat(fill))), ['통신장애 손해배상 기준 손질']);
  // 흔한 낱말(제목 10건 이상) 둘만 맞은 기사 — 제목 하나 + 본문 하나면 버림, 흔한 낱말 셋이거나 제목에 둘이면 받음
  var common = [];
  for (var ci = 0; ci < 10; ci++) common.push(art('통신사업자 소식 ' + ci, '통신사업자', '2026-09-0' + (ci % 9 + 1)), art('평가 기준 마련 ' + ci, '기준', '2026-09-1' + (ci % 9)),
    art('정산 방식 손질 ' + ci, '정산', '2026-09-2' + (ci % 9)));
  eq('뉴스 채점 흔한 낱말 둘(제목 「통신사업자」 + 본문 「기준」)만 맞은 기사는 버림, 흔한 낱말 셋이면 받음',
    titles(RC.rankNewsCandidates(['통신사업자', '상호접속', '접속료', '기준', '정산'], [
      art('추석 불법스팸 막는다…정부·통신사업자 예방에 총력', '통신사업자 신고 기준 안내', '2026-10-06'),
      art('통신사업자 협회 연례 보고', '접속 기준과 정산 일정', '2026-10-07'),
    ].concat(common))), ['통신사업자 협회 연례 보고']);
  eq('뉴스 채점 흔한 낱말도 제목에 둘이면 받음(「주파수」+「재할당」 꼴)',
    titles(RC.rankNewsCandidates(['통신사업자', '상호접속', '기준'], [art('통신사업자 평가 기준 마련', '글로벌 평가', '2026-10-08')].concat(common))), ['통신사업자 평가 기준 마련']);
})();

// ── 어휘 대응 ──
eq('lawSynonymKeywords 3G 종료', RC.lawSynonymKeywords('3G 서비스 종료 절차'), ['휴업', '폐업', '폐지', '휴지', '운용휴지', '주파수회수', '주파수할당의 취소', '이용기간']);
eq('lawSynonymKeywords 없음', RC.lawSynonymKeywords('무선국 검사 주기'), []);
eq('expandQueryForSemantic 리파밍', RC.expandQueryForSemantic('리파밍 관련 법'), '리파밍 관련 법 주파수회수 주파수재배치 주파수 회수 주파수 재배치');
eq('expandQueryForSemantic 원문 유지', RC.expandQueryForSemantic('무선국 검사'), '무선국 검사');
eq('PRACTICE_TERMS 기관명 별칭', RC.lawSynonymKeywords('방통위 의결'), ['방송통신위원회', '방통위', '방송미디어통신위원회', '방미통위']);
eq('LAW_SYNONYMS 폐업→휴업·폐업(#244)', RC.lawSynonymKeywords('기간통신사업을 폐업하려면'), ['휴업', '폐업']);
eq('LAW_SYNONYMS 휴업→휴업·폐업(#244)', RC.lawSynonymKeywords('역무 휴업 승인 요건'), ['휴업', '폐업']);
// 법령 용어 동의어(L5′, #289) — 기존 두 표 출력 뒤에 붙고, 이 표 출신만 질문당 LAW_TERM_MAX(4)개
eq('L5′ IDC → 집적정보통신시설', RC.lawSynonymKeywords('재난대비 IDC 관련 규정은?'), ['집적정보통신시설']);
eq('L5′ 소문자 idc도', RC.lawSynonymKeywords('idc 보호조치'), ['집적정보통신시설']);
eq('L5′ 데이터 센터(띄어 씀) → 집적정보통신시설', RC.lawSynonymKeywords('데이터 센터 재난 대비'), ['집적정보통신시설']);
eq('L5′ IDC·데이터센터 함께 → 한 번만', RC.lawSynonymKeywords('IDC(데이터센터) 등급'), ['집적정보통신시설']);
eq('L5′ 면허세 → 등록면허세', RC.lawSynonymKeywords('무선국 면허세 납기'), ['등록면허세']);
eq('L5′ 질문에 이미 든 말은 내지 않음(등록면허세 — 사전 출신 가중으로 정밀검색만 흔들지 않게)', RC.lawSynonymKeywords('무선국 등록면허세 감면'), []);
eq('L5′ 질문에 이미 든 말은 내지 않음(집적정보통신시설)', RC.lawSynonymKeywords('IDC 집적정보통신시설 보호지침'), []);
eq('L5′ 기존 표 출력 뒤에 붙음(3G 종료 8개는 그대로 + 1)', RC.lawSynonymKeywords('3G 서비스 종료 때 IDC 이전'),
  ['휴업', '폐업', '폐지', '휴지', '운용휴지', '주파수회수', '주파수할당의 취소', '이용기간', '집적정보통신시설']);
eq('L5′ 기존 표가 이미 낸 말은 이 표 몫에서 뺀다', RC.lawTermKeywords('IDC', ['집적정보통신시설']), []);
eq('L5′ 질문 글귀만 있는 쌍은 없음(장비 세금)', RC.lawSynonymKeywords('이동통신회사가 장비관련해서 내는 세금은 무엇이 있나?'), []);
eq('L5′ 질문 글귀만 있는 쌍은 없음(보관)', RC.lawSynonymKeywords('개인정보 보관 기관에 대한 내용'), []);
// 요금·할인 대응(#334, 판정 local_docs/이용약관대응_검색표_261031/판정_261101.md §7-2 ⑥) — 합성 문장만(실제 질문 원문은 넣지 않는다)
(function () {
  var kw = function (q) { return RC.lawSynonymKeywords(q); };
  var synIn = function (q) { var k = kw(q), i = k.indexOf('이용약관의 신고'); return i >= 0 && k[i + 1] === '이용약관'; };
  ['신규 결합할인 상품을 중단하려고 함', '요금 인상 시 신고', '선택약정 할인 폐지', '요금제를 변경하려면'].forEach(function (q) {
    ok('#334 쌍 발동 「' + q + '」(이용약관의 신고 → 이용약관 순)', RC.TARIFF_SYN_RE.test(q) && synIn(q), kw(q));
  });
  ['3G 서비스 종료', '도매제공을 중단', '무선국 운용을 중단', '가족결합 할인율을 낮추'].forEach(function (q) {
    ok('#334 비발동 「' + q + '」(쌍 없음·끔 없음)', !RC.TARIFF_SYN_RE.test(q) && kw(q).indexOf('이용약관') < 0 && RC.tariffSynOff(q).length === 0, kw(q));
  });
  eq('#334 의미 질의에도 쌍이 붙음(expandQueryForSemantic — PRACTICE_TERMS 순회)', RC.expandQueryForSemantic('선택약정 할인 폐지'), '선택약정 할인 폐지 이용약관의 신고 이용약관');
  eq('#334 키별 끔 — 「할인 중단」은 중단 대응어만 빠짐', kw('신규 결합할인 상품을 중단하려고 함'), ['이용약관의 신고', '이용약관']);
  var mixed = '할인 혜택 중단과 함께 인터넷 서비스를 종료';
  eq('#334 섞인 문장은 중단 키만 끔', RC.tariffSynOff(mixed), ['중단']);
  ok('#334 섞인 문장 — 종료 쪽 휴업·폐업·폐지·휴지·운용휴지는 남음', ['휴업', '폐업', '폐지', '휴지', '운용휴지'].every(function (w) { return kw(mixed).indexOf(w) >= 0; }), kw(mixed));
  ok('#334 섞인 문장 — 중단 쪽 정지·중지는 없음', kw(mixed).indexOf('정지') < 0 && kw(mixed).indexOf('중지') < 0, kw(mixed));
  eq('#334 보호어 — 「3G 요금제 종료 절차」는 끄지 않음', RC.tariffSynOff('3G 요금제 종료 절차'), []);
  ok('#334 보호어 — 「3G 요금제 종료 절차」에 휴업·폐업 있음', kw('3G 요금제 종료 절차').indexOf('휴업') >= 0 && kw('3G 요금제 종료 절차').indexOf('폐업') >= 0, kw('3G 요금제 종료 절차'));
  eq('#334 보호어 — 「할인 중단이 휴업 승인 대상인가」도 끄지 않음', RC.tariffSynOff('할인 중단이 휴업 승인 대상인가'), []);
  eq('#334 보호어 — 와이브로·역무·LTE(대소문자 무시)', ['와이브로 요금제 종료', '역무 상품 폐지', 'lte 요금제 중단'].map(RC.tariffSynOff), [[], [], []]);
  eq('#334 집계 행 — 발동 없으면 null', RC.tariffMeta('무선국 검사 주기'), null);
  eq('#334 집계 행 — 할인 중단', RC.tariffMeta('결합할인 상품 중단'), { fn: 'tariff', ms: 0, rows: null, error: null, syn: true, off: ['중단'] });
  eq('#334 집계 행 — 끔만(혜택을 종료 — 쌍 명사 아님)', RC.tariffMeta('데이터 혜택을 종료'), { fn: 'tariff', ms: 0, rows: null, error: null, syn: false, off: ['종료'] });
  var last = RC.PRACTICE_TERMS[RC.PRACTICE_TERMS.length - 1];
  ok('#334 구조 — 켬일 때 이 정규식이 PRACTICE_TERMS의 마지막 항목', last[0] === RC.TARIFF_SYN_RE, String(last[0]));
  eq('#334 구조 — 대응어 순서 고정(이용약관의 신고가 앞)', last[1], ['이용약관의 신고', '이용약관']);
  RC.TARIFF_OPTS.off = false;
  try {
    eq('#334 off = false — 「할인 중단」에서 휴업 있음(종전 그대로)', kw('결합할인 상품 중단').slice(0, 4), ['휴업', '휴지', '정지', '중지']);
    eq('#334 off = false — tariffSynOff는 []', RC.tariffSynOff('결합할인 상품 중단'), []);
  } finally { RC.TARIFF_OPTS.off = true; }
  // syn은 싣는 때 push하므로 글자를 바꿔 새 맥락에 다시 싣는다
  var vm = require('vm');
  var src = fs.readFileSync(path.join(ROOT, 'supabase', 'functions', '_shared', 'rag_core.js'), 'utf8');
  var lit = 'const TARIFF_OPTS = { syn: true, off: true };';
  ok('#334 TARIFF_OPTS 리터럴(플래그 시험이 이 글자를 바꿔 싣는다)', src.indexOf(lit) >= 0);
  var box = { module: { exports: {} } };
  vm.runInNewContext(src.replace(lit, 'const TARIFF_OPTS = { syn: false, off: false };'), box);
  var R0 = box.module.exports;
  var last0 = R0.PRACTICE_TERMS[R0.PRACTICE_TERMS.length - 1];
  ok('#334 syn = false — PRACTICE_TERMS 마지막 항목이 표 리터럴의 끝(#336 회계분리 쌍)', String(last0[0]).indexOf('회계') >= 0 && JSON.stringify(last0[1]) === JSON.stringify(['회계 정리']), String(last0[0]));
  eq('#334 둘 다 끔 — 종전 출력(할인 중단 → 중단 대응어, 쌍 없음)', JSON.parse(JSON.stringify(R0.lawSynonymKeywords('결합할인 상품 중단'))), ['휴업', '휴지', '정지', '중지']);
  eq('#334 둘 다 끔 — 집계 행 null', R0.tariffMeta('결합할인 상품 중단'), null);
  ok('#334 새 정규식에 뒤보기(?<=) 없음 — 옛 Safari(#290)', !/\(\?<[=!]/.test(src.split('const TARIFF_OPTS')[1].split('function tariffMeta')[0]));
  var app = fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8');
  var ragTs = fs.readFileSync(path.join(ROOT, 'supabase', 'functions', '_shared', 'rag.ts'), 'utf8');
  ok('#334 두 판 집계 행 — 낱말 자리 글(reqCut.text)로 계산', app.indexOf('RagCore.tariffMeta(reqCut.text)') >= 0 && ragTs.indexOf('RagCore.tariffMeta(reqCut.text)') >= 0);
})();
// 회계분리 → 회계 정리(#336, 사내 인계 쌍 글자 그대로, 측정 local_docs/시정조치대응_261102/결과_261102.md) — 합성 문장만
(function () {
  var kw = function (q) { return RC.lawSynonymKeywords(q); };
  ['통신사 회계분리 의무', '회계 분리 기준 위반', '회계분리해서 영업보고서'].forEach(function (q) {
    ok('#336 회계분리 → 「회계 정리」 「' + q + '」', kw(q).indexOf('회계 정리') >= 0, kw(q));
  });
  ok('#336 「회계정리단위」(분리 없음)엔 안 붙음', kw('회계정리단위 정의').indexOf('회계 정리') < 0, kw('회계정리단위 정의'));
  eq('#336 의미 질의에도 붙음(PRACTICE_TERMS — 측정 「켬」 꼴)', RC.expandQueryForSemantic('회계분리 의무'), '회계분리 의무 회계 정리');
  // 같은 인계의 시정조치 쌍은 받지 않았다 — 같은 제목 전기사업법 23조 끼어듦·다른 법 질문 밀어내기(결과 §1). 좁힌 꼴은 Fable 판정 항목.
  ['방미통위 시정조치 시 과기정통부 협의 조항', '개인정보보호위원회가 통신사에 시정명령을 내리는 근거'].forEach(function (q) {
    ok('#336 시정조치 질문에 「금지행위에 대한 조치」를 붙이지 않음 「' + q + '」', kw(q).indexOf('금지행위에 대한 조치') < 0, kw(q));
  });
})();
(function () {   // 상한·두 글자 표제어 규칙 — 시험용 표로 바꿔 끼워 본다(운영 표엔 두 글자 표제어가 아직 없다)
  var T = RC.LAW_TERM_SYNONYMS, saved = T.splice(0, T.length);
  T.push(['보관', ['보관기간']], ['가나다', ['ㄱ1', 'ㄱ2', 'ㄱ3']], ['라마바', ['ㄴ1', 'ㄴ2']]);
  try {
    eq('L5′ 두 글자 표제어 — 낱말이 같으면', RC.lawTermKeywords('개인정보 보관 기관'), ['보관기간']);
    eq('L5′ 두 글자 표제어 — 조사 뗀 낱말이 같으면', RC.lawTermKeywords('자료를 보관은 어디에'), ['보관기간']);
    eq('L5′ 두 글자 표제어 — 낱말 안에 들어 있기만 하면 안 걸림(정보관리)', RC.lawTermKeywords('정보관리 책임자 지정'), []);
    eq('L5′ 이 표 출신 질문당 4개 상한', RC.lawTermKeywords('가나다 라마바'), ['ㄱ1', 'ㄱ2', 'ㄱ3', 'ㄴ1']);
  } finally { T.splice(0, T.length); saved.forEach(function (x) { T.push(x); }); }
})();
eq('L5′ 시험 뒤 운영 표 복구', RC.LAW_TERM_SYNONYMS.length, 3);
eq('L5′ 개발 20문항엔 이 표가 걸리는 질문 없음(자리 앞·뒤가 결과를 안 바꾸는 근거)',
  JSON.parse(require('fs').readFileSync(require('path').join(__dirname, 'fixtures', 'rag_regression_set.json'), 'utf8')).questions
    .filter(function (q) { return RC.lawTermKeywords(q.question).length; }).map(function (q) { return q.id; }), []);

// ── 제외어·위계 ──
ok('isTitleStop 일반어', RC.isTitleStop('직접', '직접 운영') === true);
ok('isTitleStop 법령 행위어는 제외 안 함', RC.isTitleStop('할당', '주파수 할당') === false);
ok('isTitleStop 목록에 없는 말(지원금)은 제외 안 함', RC.isTitleStop('지원금', '기지국 설치 지원금') === false);
ok('isTitleStop 목록의 말(지원)은 제외', RC.isTitleStop('지원', '기지국 설치 지원') === true);
eq('lawRank', [RC.lawRank('전파법(법률)'), RC.lawRank('전파법 시행령(대통령령)'), RC.lawRank('전파법 시행규칙(과학기술정보통신부령)'), RC.lawRank('무선설비규칙(고시)'), RC.lawRank(undefined)], [4, 3, 2, 1, 1]);
ok('GENERIC ⊂ QUERY_TITLE_STOP', RC.GENERIC_QUERY_WORDS.every(function (w) { return RC.QUERY_TITLE_STOP.indexOf(w) >= 0; }));
ok('isTitleStop 다른(#244 — 「다른 법령과의 관계」 제목 가점 차단)', RC.isTitleStop('다른', '다른 사업자와 무엇이 다른가') === true);
(function () {
  // rankLawHits 주제 점수에서 '다른'이 빠진다(#244): '다른' 한 낱말만 겹치는 조문은 주제 점수 0
  var h = [{ id: 1, doc_name: '어느 고시(고시)', article_no: '3조(다른 법령과의 관계)', content: '', _act: 0, _hits: 0, _top: 0 }];
  RC.rankLawHits(h, '다른 사업자', 5);
  ok('rankLawHits 주제 점수에서 상투어 제외(#244)', h[0]._top === 0, h[0]._top);   // 변경 전엔 '다른'(2)이 걸렸다
})();

// ── 상한 상수 ──
eq('PERDOC_LIMIT', RC.PERDOC_LIMIT, { '추가지식': 8, 'default': 3 });
eq('상한 상수', [RC.TOTAL_CHUNK_CUT, RC.STREAM_IDLE_MS, RC.ANNEX_MAX_UNITS, RC.ANNEX_MAX_CHUNKS, RC.ASM_RARE_MAX, RC.RRF_K], [15, 180000, 2, 6, 40, 60]);
eq('EXPAND_OPTS', RC.EXPAND_OPTS, { maxArticles: 10, maxChunksPerArticle: 4, maxAddedChunks: 14, charsPerArticle: 0 });   // charsPerArticle 0 = 조 통째 꺼짐(#338)
eq('CITING_OPTS', RC.CITING_OPTS, { maxPerArticle: 4, maxTotal: 8, maxLen: 300 });

// ── RRF 융합 ──
var U = 0.5 / 61;
ok('articleBonus 조문 +', RC.articleBonus('25조의2') === U);
ok('articleBonus 별표 0', RC.articleBonus('별표 3') === 0 && RC.articleBonus('붙임 1') === 0);
ok('articleBonus 부칙 −', RC.articleBonus('부칙 제2조') === -U && RC.articleBonus('별지 서식') === -U);
ok('articleBonus 없음 0', RC.articleBonus(undefined) === 0);
(function () {
  var q = '3G 종료 시 휴업 절차';
  var chunks = [
    { id: 1, doc_name: '전기통신사업법(법률)', doc_category: '법령', article_no: '19조(사업의 휴업·폐업)', content: '휴업 또는 폐업하려면 신고' },
    { id: 2, doc_name: '주파수정책연구.pdf', doc_category: '기타', article_no: null, content: '3G 종료 논의', _semantic_score: 0.9 },
    { id: 3, doc_name: '전파법 시행령(대통령령)', doc_category: '법령', article_no: '부칙 제1조', content: '시행일', _trgm_score: 0.3 },
    { id: 4, doc_name: '전파법(법률)', doc_category: '법령', article_no: '25조의2(무선국의 폐지)', content: '폐지 또는 운용휴지', _semantic_score: 0.6 },
  ];
  var picked = RC.rankChunks(chunks, ['종료', '휴업', '폐업', '폐지'], ['종료', '휴업'], q);
  // id4 = 키워드 목록 + 시맨틱 목록 두 곳에서 순위(RRF 합) > id1 = 키워드 목록 1위만 > pdf(시맨틱 1위지만 파일 감점) > 부칙(감점)
  eq('rankChunks 순위(두 목록 합 > 한 목록 1위 > pdf > 부칙)', picked.map(function (c) { return c.id; }), [4, 1, 2, 3]);
  var byId = {}; chunks.forEach(function (c) { byId[c.id] = c; });
  ok('rankChunks _score 표제어 가중 4(사전 출신)+본문', byId[1]._score === (2 + 4) + (1 + 4) && byId[4]._score === 1 + 4, [byId[1]._score, byId[4]._score]);
  var many = [];
  for (var i = 0; i < 6; i++) many.push({ id: 10 + i, doc_name: '같은문서', doc_category: '보도자료', content: '휴업 ' + i });
  eq('rankChunks 문서당 상한 3', RC.rankChunks(many, ['휴업'], ['휴업'], '휴업').length, 3);
  var deep = [];
  for (var j = 0; j < 20; j++) deep.push({ id: 100 + j, doc_name: '논문A', doc_category: '추가지식', content: '휴업' });
  eq('rankChunks 추가지식 8·전체 15', RC.rankChunks(deep.concat(many), ['휴업'], ['휴업'], '휴업').length, 8 + 3);
  // 기각 가드(#244): 파일 감점은 분류를 가리지 않는다 — '기타'만으로 좁히면 회의록·보도자료가 조문 자리를 15~21% 가져갔다
  var pair = [
    { id: 201, doc_name: '이슈사례_3G_종료.md', doc_category: '이슈사례', content: '휴업' },
    { id: 202, doc_name: '과기정통부_보도자료_2025.md', doc_category: '보도자료', content: '휴업' },
    { id: 203, doc_name: '어느 공고', doc_category: '기타', content: '휴업' },
  ];
  var p = {}; pair.forEach(function (c) { p[c.id] = c; });   // rankChunks는 배열을 제자리 정렬한다
  RC.rankChunks(pair, ['휴업'], ['휴업'], '휴업');
  ok('rankChunks 파일 감점은 분류 무관(#244 기각안)', p[201]._hybrid_score < p[203]._hybrid_score && p[202]._hybrid_score < p[203]._hybrid_score,
    pair.map(function (c) { return [c.id, c._hybrid_score]; }));
})();

// ── 조문 정밀검색 순수부 ──
eq('titleActWeights', RC.titleActWeights(['종료', '휴업', '직접', '3G'], '3G 종료'), { kwActive: ['종료', '휴업', '3G'], actOf: [5, 7, 5] });
(function () {
  var hits = [
    { id: 1, doc_name: '전기통신사업법(법률)', article_no: '19조(사업의 휴업·폐업)', content: '', _act: 7, _hits: 0, _top: 0 },
    { id: 2, doc_name: '전기통신사업법(법률)', article_no: '19조(사업의 휴업·폐업)', content: '둘째 조각', _act: 7, _hits: 0, _top: 0 },
    { id: 3, doc_name: '선박안전법 시행규칙(해양수산부령)', article_no: '5조(운용 종료 통보)', content: '', _act: 5, _hits: 0, _top: 0 },
    { id: 4, doc_name: '전파법(법률)', article_no: '25조의2(무선국의 폐지)', content: '', _act: 7, _hits: 0, _top: 0 },
    { id: 5, doc_name: '지방세법(법률)', article_no: '3조(신고)', content: '', _act: 0, _hits: 0, _top: 0 },
  ];
  var out = RC.rankLawHits(hits, '기간통신사업 3G 종료 폐지', 5);
  eq('rankLawHits 행위·주제·도메인·위계 정렬 + 같은 조문 대표 1건', out.map(function (h) { return h.id; }), [1, 4, 3, 5]);
  ok('rankLawHits _top 부분문자열(통신사업)', hits[0]._top >= 4, hits[0]._top);
  eq('rankLawHits limit', RC.rankLawHits(hits, '종료', 2).length, 2);
})();

// ── 번호로 지목한 조문 직접 인출(#245) ──
(function () {
  var refs = function (q) {
    return RC.namedArticleRefs(q).map(function (r) {
      var i = r.info ? (r.info.candidates ? r.info.candidates[r.info.candidates.length - 1] : (r.info.subord ? 'subord:' + r.info.subord : 'inherit')) : null;
      return [r.key, i, r.ctx ? r.ctx.candidates[r.ctx.candidates.length - 1] : null];
    });
  };
  eq('namedArticleRefs 법령명+제N조', refs('전파법 제16조'), [['16조', '전파법', null]]);
  eq('namedArticleRefs 시행령만 적으면 앞 법령 이어받기', refs('전파법 제16조와 시행령 제18조는 무엇이 다른가'), [['16조', '전파법', null], ['18조', 'subord:시행령', '전파법']]);
  eq('namedArticleRefs 제 생략(37조)', refs('전기통신사업법 37조 망공동이용은 5G 공동망만 해당하는 건가?'), [['37조', '전기통신사업법', null]]);
  eq('namedArticleRefs 조의N·낫표·항호', refs('「전기통신사업법」 제32조의14제1항제2호'), [['32조의14', '전기통신사업법', null]]);
  eq('namedArticleRefs 이름 없는 번호는 뺌', refs('제16조가 뭐야'), []);
  eq('namedArticleRefs 금액(조 원·조N천억)은 뺌', refs('할당대가 3조 원 규모인데 2조5천억은 전파법 제11조 기준인가'), [['11조', '전파법', null]]);
  // #246-보론(2026-09-27 사내 회신): '제'가 붙은 번호는 금액 거르기를 안 한다 — 종전엔 아래가 모두 빈 배열이었다
  eq('namedArticleRefs 제N조 원문(원≠금액)', refs('전파법 제16조 원문 보여줘'), [['16조', '전파법', null]]);
  eq('namedArticleRefs 제N조 원칙·원인', refs('전파법 제3조 원칙과 전기통신사업법 제50조 원인'), [['3조', '전파법', null], ['50조', '전기통신사업법', '전파법']]);
  eq('namedArticleRefs 제N조만(조사 만)', refs('전파법 제16조만 보면'), [['16조', '전파법', null]]);
  eq('namedArticleRefs 제N조 뒤 금액', refs('전파법 제16조 3천억 원'), [['16조', '전파법', null]]);
  eq('namedArticleRefs 제 없는 N조 원문', refs('전기통신사업법 37조 원문'), [['37조', '전기통신사업법', null]]);
  eq('namedArticleRefs 제 없는 N조 원을(금액)은 뺌', refs('전파법 제16조에 따라 대가 3조 원을 냈다'), [['16조', '전파법', null]]);
  eq('namedArticleRefs 제 없는 N조만(금액과 못 가름)은 뺌', refs('전기통신사업법 37조만 보면'), []);
  eq('namedArticleRefs 나열·동법 이어받기', refs('전파법 제16조, 제17조 및 동법 시행령 제18조'),
    [['16조', '전파법', null], ['17조', null, '전파법'], ['18조', 'subord:시행령', '전파법']]);
  eq('namedArticleRefs 16조 1항(뒤 숫자가 항)', refs('전파법 16조 1항'), [['16조', '전파법', null]]);
  // Fable 재검토(2026-09-27): '제' 없는 꼴은 법령명이 바로 앞일 때만 — 앞 법령을 이어받으면 「3조 규모」「2조를 넘는다」가 제3조·제2조가 됐다
  eq('namedArticleRefs 제 없는 N조는 앞 법령을 이어받지 않음(3조 규모)', refs('전파법 제11조 기준 할당대가가 3조 규모인데 적정한가'), [['11조', '전파법', null]]);
  eq('namedArticleRefs 제 없는 N조는 앞 법령을 이어받지 않음(2조를)', refs('전기통신사업법 제50조 위반 과징금 2조를 넘는다'), [['50조', '전기통신사업법', null]]);
  eq('namedArticleRefs 「전파법 16조와 17조」의 17조는 잃는다(제17조는 됨)', [refs('전파법 16조와 17조 차이').length, refs('전파법 16조와 제17조 차이').length], [1, 2]);
  // 법령 종류 낱말로 끝나지 않는 이름(「…세부사항」 제9조, 사내 회신) — 약한 이름은 후보로 읽되 이어받을 법령은 되지 않는다
  var wkRefs = RC.namedArticleRefs('주파수할당 신청 절차 및 방법 등 세부사항 제9조와 제10조');
  eq('namedArticleRefs 약한 이름(…세부사항)은 후보로 읽는다(weak 표지, 이어받을 법령은 못 됨 — 제10조는 ctx 없음)', [wkRefs[0].key, wkRefs[0].info.weak, wkRefs[1].key, wkRefs[1].ctx], ['9조', true, '10조', null]);

  var D = { law: '전파법(법률)(제21065호)(20260102)', dec: '전파법 시행령(대통령령)(제35801호)(20251001)', etc: '전기통신기본법(법률)(제16019호)(20190625)',
    net: '정보통신망 이용촉진 및 정보보호 등에 관한 법률(법률)(제21445호)(20260911)', pdf: '실행계획(안).pdf' };
  var rows = {
    '16조': [{ doc_name: D.etc, article_no: '16조(가)' }, { doc_name: D.law, article_no: '16조(재할당)' }, { doc_name: D.law, article_no: '16조의2(주파수 재할당 대가)' },
             { doc_name: D.dec, article_no: '16조(나)' }, { doc_name: D.pdf, article_no: '16조' }],
    '18조': [{ doc_name: D.dec, article_no: '18조(재할당 신청)' }, { doc_name: D.law, article_no: '18조(다)' }],
    '48조의3': [{ doc_name: D.net, article_no: '48조의3(침해사고의 신고 등)' }],
  };
  var pick = function (q) { return RC.pickNamedArticles(RC.namedArticleRefs(q), rows).map(function (p) { return p.doc_name.split('(')[0] + ' ' + p.key; }); };
  var pick2 = function (q, r2) { return RC.pickNamedArticles(RC.namedArticleRefs(q), r2).map(function (p) { return p.doc_name.split('(')[0] + ' ' + p.key; }); };
  eq('pickNamedArticles 법·시행령 한 질문', pick('전파법 제16조와 시행령 제18조는 무엇이 다른가'), ['전파법 16조', '전파법 시행령 18조']);
  eq('pickNamedArticles 앞 법령 없는 시행령은 안 고름', pick('시행령 제18조 내용'), []);
  eq('pickNamedArticles 약칭(정보통신망법)', pick('정보통신망법 제48조의3 신고 기한'), ['정보통신망 이용촉진 및 정보보호 등에 관한 법률 48조의3']);
  eq('pickNamedArticles 번호를 가진 문서가 없으면 안 고름', pick('전파법 제99조'), []);
  eq('pickNamedArticles 16조의2는 16조로 치지 않음', RC.pickNamedArticles(RC.namedArticleRefs('전파법 제16조'), { '16조': [{ doc_name: D.law, article_no: '16조의2(x)' }] }), []);
  // '개정 전파법(안).pdf'는 문서군 '개정 전파법'이라 이름 끝 일치로 '전파법'에 붙을 수 있다 — 파일 문서 필터가 막는다
  eq('pickNamedArticles 파일 문서 제외', RC.pickNamedArticles(RC.namedArticleRefs('전파법 제16조'), { '16조': [{ doc_name: '개정 전파법(안).pdf', article_no: '16조(재할당)' }] }), []);
  var gosiSD = '주파수할당 신청 절차 및 방법 등 세부사항(과학기술정보통신부고시)(제2025-10호)(20250301)';
  eq('pickNamedArticles 약한 이름(…세부사항 제9조) → 그 고시(전파법 제9조 아님)', pick2('주파수할당 신청 절차 및 방법 등 세부사항 제9조 실제매출액', { '9조': [{ doc_name: D.law, article_no: '9조(주파수분배)' }, { doc_name: gosiSD, article_no: '9조(실제매출액)' }] }), ['주파수할당 신청 절차 및 방법 등 세부사항 9조']);
  eq('pickNamedArticles 약한 이름을 못 맞추고 앞 법령도 없으면 안 고름', pick2('산정 방식 제9조', { '9조': [{ doc_name: D.law, article_no: '9조(주파수분배)' }, { doc_name: gosiSD, article_no: '9조(실제매출액)' }] }), []);
  // 약칭은 법률에만(#240·#246): 단통법은 폐지돼 현행 문서가 없다 — 그 법률 이름을 담은 고시의 제4조에 붙지 않는다(사내 회신)
  eq('pickNamedArticles 약칭(단통법)이 고시에 붙지 않음', pick2('단통법 제4조 과징금', { '4조': [{ doc_name: '이동통신단말장치 유통구조 개선에 관한 법률 위반 과징금 부과 세부기준(방송미디어통신위원회고시)(제2026-1호)(20260101)', article_no: '4조(과징금 산정)' }] }), []);
})();

// ── 질문이 지목한 별표(#335 — 사내 e17c1a62 이식, 사내 tests/test_named_annex.py ①과 같은 사례) ──
// 조회 흉내는 호출측 조건(현행·공개, article_no like '별표 N(%')을 따른다 — 옛 판·비공개 문서는 조회에서 이미 빠진다.
var namedAnnexTests = (async function () {
  var DEC = '전기통신사업법 시행령(대통령령)(제36735호)(20261001)', DEC_OLD = '전기통신사업법 시행령(대통령령)(제36281호)(20260428)',
    RAD = '전파법 시행령(대통령령)(제36763호)(20261022)';
  var ROWS = [
    { doc_name: DEC, article_no: '별표 5(시정조치명령의 이행기간(제45조 관련))' },
    { doc_name: DEC, article_no: '별표 5(시정조치명령의 이행기간(제45조 관련))' },
    { doc_name: DEC, article_no: '별표 5의2(전기통신사업자 사업의 일부 정지 명령의 기준(제45조의2제1항 관련))' },
    { doc_name: DEC, article_no: '별표 4(금지행위의 유형 및 기준(제42조제1항 관련))' },
    { doc_name: RAD, article_no: '별표 5(무선국 검사 수수료(제97조 관련))' },
    { doc_name: '개정 전파법 시행령(안).pdf', article_no: '별표 7(가)' },
  ];
  var calls = [];
  var fetchRows = function (no) { calls.push(no); return Promise.resolve(ROWS.filter(function (r) { return r.article_no.indexOf('별표 ' + no + '(') === 0; })); };
  var pick = async function (q, f) { return (await RC.fetchNamedAnnexes(q, f || fetchRows)).map(function (p) { return [p.doc_name.split('(')[0], p.no]; }); };
  eq('지목 별표: 법령명 별표N(붙여 씀, 사내 11-02 질문 그대로)', await pick('전기통신사업법 시행령 별표5 알려줘'), [['전기통신사업법 시행령', '5']]);
  eq('지목 별표: 법령명 별표 N(띄어 씀)', await pick('전기통신사업법 시행령 별표 5 알려줘'), [['전기통신사업법 시행령', '5']]);
  eq('지목 별표: 「제」 붙은 꼴·낫표', await pick('「전기통신사업법 시행령」 별표 제5 의 내용'), [['전기통신사업법 시행령', '5']]);
  eq('지목 별표: 별표 N의M', await pick('전기통신사업법 시행령 별표 5의2 기준'), [['전기통신사업법 시행령', '5의2']]);
  eq('지목 별표: 두 법령 두 별표(등장 순)', await pick('전파법 시행령 별표 5와 전기통신사업법 시행령 별표 5의2를 비교'),
    [['전파법 시행령', '5'], ['전기통신사업법 시행령', '5의2']]);
  eq('지목 별표: 이어받기 「같은 법 시행령 별표 5」(앞 조 언급이 법령을 세움)', await pick('전기통신사업법 제52조와 같은 법 시행령 별표 5'), [['전기통신사업법 시행령', '5']]);
  eq('지목 별표: 같은 법령 같은 번호 두 번은 한 번', await pick('전기통신사업법 시행령 별표 5, 또 별표 5'), [['전기통신사업법 시행령', '5']]);
  eq('지목 별표: 상한 ANNEX_MAX_UNITS', (await pick('전기통신사업법 시행령 별표 4, 별표 5, 별표 5의2')).length, RC.ANNEX_MAX_UNITS);
  eq('지목 별표: 같은 이름 두 판이면 끝 시행일이 늦은 쪽', (await RC.fetchNamedAnnexes('전기통신사업법 시행령 별표 5', function () {
    return [{ doc_name: DEC_OLD, article_no: '별표 5(가)' }, { doc_name: DEC, article_no: '별표 5(가)' }]; })).map(function (p) { return p.doc_name; }), [DEC]);
  calls = [];
  eq('지목 별표 음성: 이름 없는 「별표 5」 — 조회도 안 함', [await pick('별표 5 알려줘'), calls], [[], []]);
  eq('지목 별표 음성: 앞 법령 없는 「시행령 별표 5」', await pick('시행령 별표 5 알려줘'), []);
  eq('지목 별표 음성: 그 번호 별표가 없는 법령(법률엔 별표 없음)', await pick('전기통신사업법 별표 5'), []);
  eq('지목 별표 음성: 없는 번호', await pick('전기통신사업법 시행령 별표 99'), []);
  eq('지목 별표 음성: 「별표 5」 뒤 숫자 이어짐(별표 50)', await pick('전기통신사업법 시행령 별표 50'), []);
  eq('지목 별표 음성: 파일 문서(…(안).pdf)의 별표', await pick('전파법 시행령 별표 7'), []);
  calls = [];
  eq('지목 별표 음성: 별표 없는 질문 — 조회도 안 함', [await pick('전기통신사업법 시행령 제45조'), calls], [[], []]);
  eq('지목 별표: 빈 질문', await pick(''), []);
  eq('지목 별표: 조회 실패는 빈 배열', await pick('전기통신사업법 시행령 별표 5', function () { return Promise.reject(new Error('x')); }), []);
  eq('namedAnnexRefs 꼴(no·이어받기)', RC.namedAnnexRefs('전기통신사업법 제52조와 같은 법 시행령 별표 5의 2').map(function (r) {
    return [r.no, !!(r.info && r.info.subord), r.ctx ? r.ctx.candidates[r.ctx.candidates.length - 1] : null]; }), [['5의2', true, '전기통신사업법']]);
  // 두 판 같은 자리 — 지목 별표가 별표 동반 첫 자리·표지 한 줄·조회 조건(현행·공개·「별표 N(」, 1,000행씩 끝까지)
  var app = fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8');
  var ragTs = fs.readFileSync(path.join(ROOT, 'supabase', 'functions', '_shared', 'rag.ts'), 'utf8');
  var MARK = "'\\n※ 질문이 지목한 별표입니다.'";
  var QA = ".select('doc_name, article_no').eq('status', 'current').eq('is_approved', true)\n      .like('article_no', '별표 ' + no + '(%').order('id', { ascending: true }).range(p * 1000, p * 1000 + 999)";
  eq('app.js 지목 별표 조회·표지', [app.indexOf('RagCore.fetchNamedAnnexes(userText, fetchAnnexNoRows)') >= 0, app.indexOf(MARK) >= 0, app.indexOf(QA) >= 0], [true, true, true]);
  eq('rag.ts 지목 별표 조회·표지', [ragTs.indexOf('RagCore.fetchNamedAnnexes(question, (no: string) => fetchAnnexNoRows(sb, no))') >= 0, ragTs.indexOf(MARK) >= 0, ragTs.indexOf(QA) >= 0], [true, true, true]);
})();

// 조회 순서·첫 조각만(통째 보강이 나머지를 합친다)·실패 시 빈 배열 — 비동기라 끝에서 기다린다
var asyncTests = (async function () {
  var calls = [];
  var got = await RC.fetchNamedArticles('전파법 제16조',
    function (k) { calls.push('rows:' + k); return Promise.resolve([{ doc_name: '전파법(법률)(a)(b)', article_no: '16조(재할당)' }]); },
    function (d, k) {
      calls.push('art:' + d.split('(')[0] + ':' + k);
      return Promise.resolve([
        { id: 2, doc_name: d, article_no: '16조(재할당)', chunk_index: 33, content: '뒤' },
        { id: 1, doc_name: d, article_no: '16조(재할당)', chunk_index: 32, content: '제16조(재할당) ①' },
        { id: 3, doc_name: d, article_no: '16조의2(대가)', chunk_index: 34, content: '딴 조' }]);
    });
  eq('fetchNamedArticles 첫 조각 하나·지목 표시', got.map(function (r) { return [r.id, r._named]; }), [[1, true]]);
  eq('fetchNamedArticles 조회 순서', calls, ['rows:16조', 'art:전파법:16조']);
  eq('fetchNamedArticles 조 언급 없으면 조회 안 함', await RC.fetchNamedArticles('주파수 재할당 대가', function () { throw new Error('불림'); }, function () { throw new Error('불림'); }), []);
  eq('fetchNamedArticles 조회 실패는 빈 배열', await RC.fetchNamedArticles('전파법 제16조', function () { return Promise.reject(new Error('x')); }, function () { return []; }), []);
})();

// ── 자문 빠뜨림 1차 덧붙이기(#283) — 상한 구제·위임 따라가기·같은 고시 이웃 조 ──
(function () {
  eq('unitKey 조·별표·그 밖', [RC.unitKey('16조의2(대가)'), RC.unitKey('별표 13(제96조 관련)'), RC.unitKey('부칙'), RC.unitKey(null)], ['16조의2', '별표13', null, null]);
  // capSpill: rankChunks와 같은 순서로 훑어 15칸이 차기 전 문서당 상한(3)으로만 빠진 조문·별표. 파일 문서·부칙은 뺀다.
  var D = '전파법 시행령(대통령령)(제1호)(20250101)', F = '논문.pdf';
  var rs = [];
  for (var i = 0; i < 5; i++) rs.push({ id: i + 1, doc_name: D, article_no: (95 + i) + '조(수수료)', _hybrid_score: 1 - i * 0.01 });
  rs.push({ id: 10, doc_name: D, article_no: '부칙', _hybrid_score: 0.5 });
  for (var j = 0; j < 4; j++) rs.push({ id: 20 + j, doc_name: F, article_no: '3조(x)', _hybrid_score: 0.4 - j * 0.01 });
  eq('capSpill 상한으로만 빠진 조문(파일·부칙 제외)', RC.capSpill(rs).map(function (r) { return r.id; }), [4, 5]);
  // rankChunks 결과는 그대로(계약 불변) — 같은 입력에서 채택분과 상한 구제 후보가 겹치지 않는다
  var rs2 = rs.map(function (r) { return Object.assign({}, r, { content: '' }); });
  var picked = RC.rankChunks(rs2, [], [], '');
  ok('capSpill과 rankChunks 채택분이 겹치지 않음', RC.capSpill(rs2).every(function (r) { return picked.indexOf(r) < 0; }));
  // 15칸이 다 찬 뒤의 조각은 후보가 아니다
  var many = [];
  for (var k = 0; k < 20; k++) many.push({ id: 100 + k, doc_name: '법' + k + '(법률)(a)(b)', article_no: '1조(x)', _hybrid_score: 1 - k * 0.01 });
  many.push({ id: 999, doc_name: '법0(법률)(a)(b)', article_no: '2조(x)', _hybrid_score: 0.01 });
  many.push({ id: 998, doc_name: '법0(법률)(a)(b)', article_no: '3조(x)', _hybrid_score: 0.005 });
  many.push({ id: 997, doc_name: '법0(법률)(a)(b)', article_no: '4조(x)', _hybrid_score: 0.001 });
  eq('capSpill 15칸이 찬 뒤는 후보 아님', RC.capSpill(many), []);
  // pickSpill: 이미 든 조각 id·같은 단위 제외, 자기끼리도 한 번, 상한
  var cands = [{ id: 4, doc_name: D, article_no: '98조(a)' }, { id: 7, doc_name: D, article_no: '98조(a)' }, { id: 5, doc_name: D, article_no: '99조(b)' },
    { id: 6, doc_name: D, article_no: '96조(c)' }, { id: 8, doc_name: D, article_no: '별표 13(d)' }];
  eq('pickSpill 이미 든 단위 제외·중복 제외·상한', RC.pickSpill(cands, [{ id: 5, doc_name: D, article_no: '97조(z)' }, { id: 9, doc_name: D, article_no: '96조(c)' }], 2).map(function (r) { return r.id; }), [4, 8]);
})();

(function () {
  var L = '전파법(법률)(제1호)(20260102)', R = '전파법 시행령(대통령령)(제2호)(20251001)', N = '재난문자방송 기준 및 운영규정(행정안전부예규)(제3호)(20250101)';
  var bases = RC.delegationBases([[{ doc_name: L, article_no: '24조(검사)' }, { doc_name: 'x.pdf', article_no: '24조' }],
    [{ doc_name: R, article_no: '별표 13(a)' }, { doc_name: L, article_no: '24조(검사)' }, { doc_name: N, article_no: '5조(송출)' }]]);
  eq('delegationBases 순서·조만·파일 제외·중복 제외', bases.map(function (b) { return [b.fam, b.key, b.notice]; }),
    [['전파법', '24조', false], ['재난문자방송 기준 및 운영규정', '5조', true]]);
  var rows = [
    { parent_law: '전파법', parent_article: '24조', child_law: '전파법 시행령', child_article: '45조', child_title: '검사의 시기', child_kind: '시행령' },
    { parent_law: '전파법', parent_article: '24조', child_law: '전파법 시행령', child_article: '44조', child_title: '정기검사의 유효기간', child_kind: '시행령' },
    { parent_law: '전파법', parent_article: '24조', child_law: '전파법 시행규칙', child_article: '10조', child_title: '검사 신청', child_kind: '시행규칙' },
    { parent_law: '전파법', parent_article: '24조', child_law: '전파법 시행령', child_article: '2조', child_title: '정의', child_kind: '시행령' },
    { parent_law: '전파법', parent_article: '24조', child_law: '무선국 검사업무 처리기준', child_article: '전체', child_kind: '고시' },
    { parent_law: '재난 및 안전관리 기본법 시행령', parent_article: '46조의2', child_law: '재난문자방송 기준 및 운영규정', child_article: '전체', child_kind: '예규' },
    { parent_law: '재난 및 안전관리 기본법', parent_article: '38조의2', child_law: '재난문자방송 기준 및 운영규정', child_article: '전체', child_kind: '예규' },
    { parent_law: '전파법', parent_article: '69조', parent_title: '수수료', child_law: '전파법', child_article: '24조', child_kind: '시행령' },
  ];
  var pd = RC.pickDelegations(bases, rows, new Set(['전파법 시행령|44조']), { perBase: 2, down: 4, up: 4, spare: 0 });
  eq('pickDelegations 아래: 이미 든 조·정의·고시 전체 제외, 시행령 먼저·번호 순, 근거당 2', pd.down.map(function (x) { return x.fam + ' ' + x.key; }),
    ['전파법 시행령 45조', '전파법 시행규칙 10조']);
  eq('pickDelegations 위: 법률 먼저, 고시 조면 그 고시 전체 행의 부모', pd.up.map(function (x) { return x.fam + ' ' + x.key + (x.whole ? ' (전체)' : ''); }),
    ['전파법 69조', '재난 및 안전관리 기본법 38조의2 (전체)', '재난 및 안전관리 기본법 시행령 46조의2 (전체)']);
  var pd1 = RC.pickDelegations(bases, rows, new Set(), { perBase: 2, down: 1, up: 4, spare: 1 });
  eq('pickDelegations 방향 상한 + 예비 후보', pd1.down.length, 2);

  var nt = RC.neighborTarget([[{ doc_name: N, article_no: '5조(a)' }, { doc_name: N, article_no: '5조(a)' }, { doc_name: L, article_no: '1조' }],
    [{ doc_name: N, article_no: '12조(b)' }]]);
  eq('neighborTarget 고시에 서로 다른 조 2개 이상', nt, { doc_name: N, keys: ['5조', '12조'] });
  eq('neighborTarget 1개뿐이면 없음', RC.neighborTarget([[{ doc_name: N, article_no: '5조(a)' }, { doc_name: L, article_no: '1조' }, { doc_name: L, article_no: '2조' }]]), null);
  var doc = [];
  ['1조(목적)', '4조(a)', '5조(a)', '6조(b)', '6조의2(c)', '7조(준용)', '11조(d)', '12조(e)', '13조(f)'].forEach(function (a, i) {
    doc.push({ id: 500 + i, doc_name: N, article_no: a, chunk_index: i, content: a + ' 본문' });
  });
  doc.push({ id: 600, doc_name: N, article_no: '별표 1(x)', chunk_index: 20, content: '표' });
  eq('pickNeighbors 작으면 남은 조 전부(별표 제외) — 정의·목적 조는 맨 뒤(#300-보론6, 합계는 그대로)', RC.pickNeighbors(doc, ['5조', '12조'], { wholeChars: 6000, max: 4 }).map(function (x) { return x.key; }),
    ['4조', '6조', '6조의2', '7조', '11조', '13조', '1조']);
  eq('neighborWhole은 정의·목적 조를 합계에 넣은 그대로(#300-보론6 — 빼면 사내 사례가 전부 모드로 바뀜)', RC.neighborWhole(doc, ['5조', '12조'], { wholeChars: 10 }), false);
  eq('pickNeighbors 크면 문서 순서상 앞뒤 조·준용 조만, max', RC.pickNeighbors(doc, ['5조', '12조'], { wholeChars: 10, max: 4 }).map(function (x) { return x.key; }),
    ['4조', '6조', '7조', '11조']);
})();

var addOnTests = (async function () {
  var L = '전파법(법률)(제1호)(20260102)', R = '전파법 시행령(대통령령)(제2호)(20251001)', R0 = '전파법 시행령(대통령령)(제1호)(20240101)';
  var calls = [];
  var fetchers = {
    delegations: function (fams, keys) {
      calls.push('deleg:' + fams.join('/') + ':' + keys.join('/'));
      return Promise.resolve([
        { parent_law: '전파법', parent_article: '24조', child_law: '전파법 시행령', child_article: '44조', child_title: '정기검사의 유효기간', child_kind: '시행령' },
        { parent_law: '전파법', parent_article: '24조', child_law: '전파법 시행령', child_article: '99조', child_title: '없는 조', child_kind: '시행령' },
        { parent_law: '전파법', parent_article: '24조', child_law: '전파법 시행령', child_article: '45조', child_title: '검사의 시기', child_kind: '시행령' }]);
    },
    familyArticle: function (fam, key) {
      calls.push('art:' + fam + ':' + key);
      if (key === '99조') return Promise.resolve([]);   // 위임 표가 낡음 — 현행 문서에 없음
      if (key === '45조') return Promise.reject(new Error('x'));
      return Promise.resolve([
        { id: 71, doc_name: R, article_no: '44조(정기검사의 유효기간)', chunk_index: 2, content: '② 별표 13에 따른다.' },
        { id: 70, doc_name: R, article_no: '44조(정기검사의 유효기간)', chunk_index: 1, content: '제44조(정기검사의 유효기간) ①' },
        { id: 72, doc_name: R, article_no: '44조(정기검사의 유효기간)', chunk_index: 3, content: '③ 셋째' },
        { id: 60, doc_name: R0, article_no: '44조(옛판)', chunk_index: 1, content: '옛 판' },
        { id: 61, doc_name: R, article_no: '44조의2(딴 조)', chunk_index: 4, content: '딴 조' }]);
    },
    docArticles: function () { calls.push('doc'); return Promise.resolve([]); },
  };
  var r = await RC.fetchAddOns({ extra: [{ id: 1, doc_name: L, article_no: '24조(검사)', content: '제24조' }], spill: [], rag: [{ id: 2, doc_name: 'a.pdf', article_no: '3조', content: 'x' }] }, fetchers, { deleg: { perBase: 3 } });
  eq('fetchAddOns 조회 순서(고시 없으면 문서 조회 안 함)', calls, ['deleg:전파법:24조', 'art:전파법 시행령:44조', 'art:전파법 시행령:45조', 'art:전파법 시행령:99조']);
  eq('fetchAddOns 없는 조·조회 실패는 건너뜀, 최신 판 앞 2조각', r.ids, [70, 71]);
  eq('fetchAddOns 항목 기록', r.items, [{ sec: 'deleg', dir: 'down', fam: '전파법 시행령', key: '44조' }]);
  ok('fetchAddOns 구역 머리·위임 꼬리·잘림 표시', r.text.indexOf('[위임 관계로 이어진 조문') >= 0 && r.text.indexOf('[위임 1] ' + R + ' 44조(정기검사의 유효기간) — 전파법 제24조의 위임을 받은 조문') >= 0
    && r.text.indexOf('전체 3조각 중 앞 2조각만') >= 0 && r.text.indexOf('옛 판') < 0, r.text);
  eq('fetchAddOns 별표 동반 입력(deleg)·별표 인용', [r.deleg.map(function (c) { return c.id; }), r.annexCites], [[70], ['전파법 시행령 별표 13']]);
  var r2 = await RC.fetchAddOns({ extra: [{ id: 1, doc_name: L, article_no: '24조(검사)' }] }, {
    delegations: function () { return Promise.reject(new Error('표 없음')); }, familyArticle: function () { throw new Error('불림'); }, docArticles: function () { return []; } });
  eq('fetchAddOns 위임 표 조회 실패 → 빈 결과(지금과 같음)', [r2.text, r2.ids], ['', []]);
  var r3 = await RC.fetchAddOns({ extra: [{ id: 1, doc_name: L, article_no: '24조(검사)' }] }, fetchers, { budget: 10 });
  eq('fetchAddOns 예산을 넘는 항목은 넣지 않음', r3.text, '');
  // trimAddOns: 전체 상한을 넘으면 같은 고시 → 위 → 아래 순으로 뒤에서 덜어 다시 묶는다
  var mk = function (dir, key) { return { dir: dir, fam: '전파법 시행령', key: key, base: { fam: '전파법', key: '24조' }, doc_name: R, article_no: key + '(x)', content: 'x'.repeat(100), ids: [Number(key.replace(/\D/g, ''))] }; };
  var nb = { doc_name: '어느 고시(과학기술정보통신부고시)(제1호)(20260101)', article_no: '3조(y)', key: '3조', content: 'y'.repeat(100), ids: [903] };
  var full = { text: '', parts: null };
  full = RC.trimAddOns(Object.assign({}, full), 0, 1);   // text 없으면 그대로
  eq('trimAddOns 빈 결과는 그대로', full.text, '');
  var whole = await RC.fetchAddOns({ extra: [{ id: 1, doc_name: L, article_no: '24조(검사)' }] }, fetchers, { deleg: { perBase: 3 } });
  eq('trimAddOns 상한 안이면 그대로(같은 객체)', RC.trimAddOns(whole, 0, 1e9) === whole, true);
  var t1 = RC.trimAddOns(whole, 0, 10);
  eq('trimAddOns 상한을 못 맞추면 덧붙인 것을 모두 덜어 냄', [t1.text, t1.ids, t1.trimmed], ['', [], 1]);
  ok('trimAddOns 덜어 낸 결과에 parts 유지', !!(t1.parts && t1.parts.deleg));
  var packed = RC.trimAddOns({ text: 'z'.repeat(999), parts: { deleg: [mk('down', '44조'), mk('up', '45조')], neighbor: [nb], spillItems: [] } }, 0, 400);
  eq('trimAddOns 같은 고시 → 위 순으로 덜어 냄', [packed.items.map(function (x) { return x.sec + '/' + (x.dir || '') + x.key; }), packed.ids, packed.trimmed], [['deleg/down44조'], [44], 2]);
})();

// ── 자문 빠뜨림 2차(#283-보론2) — 형제 순서·공통 인용(L3′)·덧붙인 조문의 별표 1칸·채우는/덜어 내는 순서 ──
(function () {
  var L = '전파법(법률)(제1호)(20260102)', R = '전파법 시행령(대통령령)(제2호)(20251001)';
  eq('docDate 문서명 끝 8자리', [RC.docDate(R), RC.docDate('x.pdf')], [20251001, 0]);

  // xrefTargets — 같은 법령 인용 · 다른 법령 인용 거르기(isOtherLawRef) · 시행령의 「법 제N조」→ 모법 · 시행규칙의 「영 제N조」→ 시행령
  var t = function (fam, content) { return RC.xrefTargets({ content: content }, fam).map(function (x) { return x.fam + ' ' + x.key; }); };
  eq('xrefTargets 같은 법령·자기 조 머리', t('전파법', '제24조(검사) ① 제19조에 따라 허가를 받은 자는 제21조의2를 따른다.'), ['전파법 24조', '전파법 19조', '전파법 21조의2']);
  eq('xrefTargets 다른 법령(낫표·같은 법·법령명)은 뺀다', t('전파법', '「전기통신사업법」 제5조, 같은 법 제6조, 방송법 제7조 및 이 법 제8조'), ['전파법 8조']);
  eq('xrefTargets 시행령의 「법 제N조」는 모법, 나열 뒤도', t('전파법 시행령', '법 제89조의2, 제89조의3 및 제90조에 따라 이 영 제5조를 적용한다.'),
    ['전파법 89조의2', '전파법 89조의3', '전파법 90조', '전파법 시행령 5조']);
  eq('xrefTargets 시행령의 「같은 법 제N조」는 앞 법령 — 모법으로 옮기지 않음', t('전파법 시행령', '「전기통신사업법」 제2조 및 같은 법 제6조'), []);
  eq('xrefTargets 시행규칙의 「영 제N조」→ 시행령, 「법 제N조」→ 모법', t('전파법 시행규칙', '영 제14조와 법 제16조에 따라'), ['전파법 시행령 14조', '전파법 16조']);
  eq('xrefTargets 법률 본문의 「법 제N조」는 다른 법령으로 둔다', t('전파법', '법 제3조'), []);

  // pickXrefs — 서로 다른 근거 2곳 이상, 가리킨 곳 수 ↓ → 앞선 근거, 이미 든 조·위임 고른 조·자기 자신·정의 조 출발 제외
  var lists = [[{ doc_name: L, article_no: '24조(검사)', content: '제24조(검사) 제19조·제20조·제30조' }],
    [{ doc_name: R, article_no: '44조(유효기간)', content: '법 제19조 및 법 제30조, 이 영 제50조' }],
    [{ doc_name: L, article_no: '25조(x)', content: '제19조, 제20조, 제24조' }, { doc_name: L, article_no: '2조(정의)', content: '제30조 제50조' },
     { doc_name: R, article_no: '46조(y)', content: '제50조' }, { doc_name: 'a.pdf', article_no: '1조', content: '제30조' }]];
  var present = new Set(['전파법|24조', '전파법 시행령|44조', '전파법|25조', '전파법|2조', '전파법 시행령|46조']);
  var px = RC.pickXrefs(lists, present, { '전파법|20조': 1 }, { max: 5, spare: 0 });
  eq('pickXrefs 2곳 이상·곳 수 순·제외 규칙', px.map(function (x) { return x.fam + ' ' + x.key + ' ' + x.bases.length; }), ['전파법 19조 3', '전파법 30조 2', '전파법 시행령 50조 2']);
  eq('pickXrefs 같은 법령 인용은 근거 문서명을 대상 문서로', [px[0].doc, px[2].doc], [L, R]);
  eq('pickXrefs max', RC.pickXrefs(lists, present, {}, { max: 1, spare: 0 }).length, 1);

  // annexWanted / annexBlock — 별표 동반(#90)과 같은 규칙·꼴
  eq('annexWanted 다른 법령 별표·별표 조각 제외·중복 제외', RC.annexWanted([{ doc_name: R, article_no: '96조', content: '별표 13에 따른다. 「전기통신사업법 시행령」 별표 4 및 별표 13' },
    { doc_name: R, article_no: '별표 2(x)', content: '별표 9' }, { doc_name: L, article_no: '5조', content: '별표 제2' }]), [{ doc_name: R, no: '13' }, { doc_name: L, no: '2' }]);
  var arows = [];
  for (var i = 0; i < 9; i++) arows.push({ id: 900 + i, chunk_index: i, article_no: '별표 13(검사수수료(제96조제1항 관련))', content: i === 0 ? '표 머리' : (i === 7 ? '변경신고 수수료' : '칸' + i) });
  var blk = RC.annexBlock(R, '13', arows, '무선국 변경신고 수수료');
  ok('annexBlock 첫 조각·질문 낱말 조각·생략 표시·출처', blk.ids[0] === 900 && blk.ids.indexOf(907) >= 0 && blk.ids.length === RC.ANNEX_MAX_CHUNKS
    && blk.text.indexOf('[' + R + ' 별표 13(검사수수료(제96조제1항 관련))]\n※ 이 별표는 전체 9개 조각 중') === 0 && blk.source === '전파법 시행령 별표 13', blk);
  eq('annexBlock 빈 입력', RC.annexBlock(R, '13', [], 'x'), null);

  // pickAnnexChunks — 별표 조각 동점을 질문 유사도로(장동선 판정 §4-7, 2026-10-15). 조각 9개, 상한 ANNEX_MAX_CHUNKS(6) = 첫 조각 + 5
  var mk = function (sims, hitAt) {
    var out = [];
    for (var i = 0; i < 9; i++) out.push({ id: 700 + i, chunk_index: 268 + i, content: i === 0 ? '표 머리' : (hitAt.indexOf(i) >= 0 ? '이용자 금지' : '칸' + i),
      similarity: sims ? sims[i] : undefined });
    return out;
  };
  var cis = function (rows) { return rows.map(function (c) { return c.chunk_index; }); };
  var S = [0.468, 0.5105, 0.47, 0.542, 0.48, 0.513, 0.511, 0.491, 0.40];   // 268~276 — 판정 §1-② 실측 순위(271 > 273 > 274 > 269 > 275 > 272 > 270)
  eq('pickAnnexChunks 첫 조각은 유사도가 꼴찌여도 무조건, 문서 순으로 돌려줌', cis(RC.pickAnnexChunks(mk(S, []).reverse(), 'x')).slice(0, 1), [268]);
  eq('pickAnnexChunks 적중 수가 유사도보다 앞(숫자 표는 낱말 적중이 더 정확)', cis(RC.pickAnnexChunks(mk(S, [8]), '이용자 금지')).indexOf(276) >= 0, true);
  eq('pickAnnexChunks 적중 동점이면 유사도 ↓ — 274(0.511)가 앞 번호 272·270보다 먼저(장동선 사례)', cis(RC.pickAnnexChunks(mk(S, []), '거짓 과장 모집')), [268, 269, 271, 273, 274, 275]);
  eq('pickAnnexChunks 유사도도 같으면 번호 ↑', cis(RC.pickAnnexChunks(mk([0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5], []), 'x')), [268, 269, 270, 271, 272, 273]);
  eq('pickAnnexChunks 유사도 칸 없으면(임베딩·RPC 실패 → 종전 조회) 종전 순서: 적중 수 → 번호', cis(RC.pickAnnexChunks(mk(null, [6, 7]), '이용자 금지')), [268, 269, 270, 271, 274, 275]);
  ok('pickAnnexChunks 유사도 없는 조각은 같은 적중 안에서 유사도 있는 조각 뒤', cis(RC.pickAnnexChunks(mk([0.5, null, null, null, null, 0.3, 0.3, 0.3, 0.3], []), 'x')).join() === '268,269,273,274,275,276');
  eq('annexBlock도 pickAnnexChunks로 고르고 cis(chunk_index)를 함께 돌려줌', RC.annexBlock(R, '4', mk(S, []), '거짓 과장 모집').cis, [268, 269, 271, 273, 274, 275]);
})();

// ── 질문 끝 요청어 떼기(#330, 사내 bafffd75 (a) 글자 그대로) ──
(function () {
  var S = function (q) { var r = RC.stripRequestTail(q); return [r.text, r.tail]; };
  eq('stripRequestTail 끝 「확인」(사내 사례 꼴)', S('방송통신 결합판매 관련 고시 및 가이드라인 확인'), ['방송통신 결합판매 관련 고시 및 가이드라인', '확인']);
  eq('stripRequestTail 「알려줘」·「확인해줘」', [S('전파법 제16조 알려줘'), S('이 검토안의 근거 조문이 맞는지 확인해줘')],
    [['전파법 제16조', '알려줘'], ['이 검토안의 근거 조문이 맞는지', '확인해줘']]);
  // 「필요함」처럼 꼬리말 둘이 이어지면 사내 정규식도 떼지 않는다(꼬리말은 하나만) — 글자 그대로 옮긴 동작이라 같게 둔다
  eq('stripRequestTail 꼬리말(부탁드립니다·해 주세요·요청·필요·바랍니다), 「필요함」은 안 뗌', [S('금지행위 관련 규정 검토 부탁드립니다.'), S('이용약관 정리해 주세요'), S('요금 인가 및 신고 확인 요청'),
    S('기술기준 확인 필요'), S('결합판매 고시 확인해 주시기 바랍니다'), S('기술기준 확인 필요함')],
    [['금지행위 관련 규정', '검토 부탁드립니다'], ['이용약관', '정리해 주세요'], ['요금 인가 및 신고', '확인 요청'], ['기술기준', '확인 필요'], ['결합판매 고시', '확인해 주시기 바랍니다'], ['기술기준 확인 필요함', '']]);
  eq('stripRequestTail 되풀이(「검토 확인」·「정리, 요약해줘」)', [S('약관 검토 확인'), S('과징금 내역 정리, 요약해줘')], [['약관', '검토 확인'], ['과징금 내역', '정리, 요약해줘']]);
  eq('stripRequestTail 안 뗌 — 가운데·합성어·남는 글 없음', [S('사실 확인 절차는?'), S('본인확인 기관 지정'), S('확인'), S('검토 확인'), S('확인서 발급 확인서')],
    [['사실 확인 절차는?', ''], ['본인확인 기관 지정', ''], ['확인', ''], ['검토', '확인'], ['확인서 발급 확인서', '']]);
  eq('stripRequestTail 뗀 것 없으면 원문 그대로(끝 공백까지 — 종전과 바이트 같음)', S('전파법 제16조 '), ['전파법 제16조 ', '']);
  RC.REQ_TAIL_OPTS.on = false;
  eq('stripRequestTail REQ_TAIL_OPTS.on = false → 원문 그대로', S('가이드라인 확인'), ['가이드라인 확인', '']);
  RC.REQ_TAIL_OPTS.on = true;
  ok('stripRequestTail 뒤보기(?<=) 안 씀 — 옛 Safari(#290)', !/\(\?<[=!]/.test(fs.readFileSync(path.join(ROOT, 'supabase', 'functions', '_shared', 'rag_core.js'), 'utf8').split('const REQ_TAIL_OPTS')[1].split('function stripRequestTail')[0]));
  // 두 판 조립 — 뗀 글은 두 검색(정밀검색·조문 RAG)의 낱말 자리에만. 확장·trgm·의미검색·약관 게이트는 원문. 한쪽만 고치지 말 것
  var app = fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8');
  var ragTs = fs.readFileSync(path.join(ROOT, 'supabase', 'functions', '_shared', 'rag.ts'), 'utf8');
  var n = function (s, re) { return (s.match(re) || []).length; };
  var body = function (s, head) { var i = s.indexOf(head); var j = s.indexOf('\n}\n', i); return i < 0 ? '' : s.slice(i, j); };
  eq('app.js 요청어 — 한 번 떼어 두 검색에만', [n(app, /RagCore\.stripRequestTail\(/g), n(app, /searchLawArticles\(userText, 5, reqCut\.text\)/g), n(app, /searchKeywords\(userText, reqCut\.text\)/g)], [1, 1, 1]);
  eq('rag.ts 요청어 — 한 번 떼어 두 검색에만', [n(ragTs, /RagCore\.stripRequestTail\(/g), n(ragTs, /searchLawArticles\(sb, question, 5, meta, expandP, reqCut\.text\)/g), n(ragTs, /searchChunks\(sb, apiKey, question, meta, expandP, reqCut\.text\)/g)], [1, 1, 1]);
  var aK = body(app, 'async function searchKeywords('), aL = body(app, 'async function searchLawArticles('), tC = body(ragTs, 'async function searchChunks('), tL = body(ragTs, 'export async function searchLawArticles(');
  eq('app.js 두 검색 — 확장·trgm·의미검색·약관 게이트는 query, 낱말 자리는 kq', [/expandQueryKeywords\(query\)/.test(aK), /query_text: query,/.test(aK), /getQueryEmbedding\(query\)/.test(aK), /yakGate\(query\)/.test(aK),
    /extractKeywords\(kq\)/.test(aK), /rankChunks\(results, keywords, baseKeywords, kq\)/.test(aK), /expandQueryKeywords\(query\)/.test(aL), /yakGate\(query\)/.test(aL), /titleActWeights\(keywords, kq\)/.test(aL), /rankLawHits\(acc\.values\(\), kq, limit\)/.test(aL)],
    [true, true, true, true, true, true, true, true, true, true]);
  eq('rag.ts 두 검색 — 확장·trgm·의미검색·약관 게이트는 query, 낱말 자리는 kq', [/query_text: query,/.test(tC), /getQueryEmbedding\(query\)/.test(tC), /yakDropRows\(results, query, meta\)/.test(tC),
    /extractKeywords\(kq\)/.test(tC), /rankChunks\(gated, keywords, baseKeywords, kq\)/.test(tC), /expandQueryKeywords\(apiKey, query, sb\)/.test(tL), /yakDropRows\(lawRows, query, meta\)/.test(tL), /titleActWeights\(keywords, kq\)/.test(tL), /rankLawHits\(acc\.values\(\), kq, limit\)/.test(tL)],
    [true, true, true, true, true, true, true, true, true]);
})();

// 확장 지시문은 두 파일(rag.ts expandQueryKeywords · app.js _expandQueryKeywordsRaw)에 같은 글로 — rag_core.js 헌장상 상수로 올리지 않고 글자 동일성으로 묶는다(장동선 판정 §4-3)
(function () {
  var pick = function (src, fnName) {
    var i = src.indexOf(fnName); if (i < 0) return null;
    var body = src.slice(i, i + 3000);
    var g = function (re) { var m = body.match(re); return m ? m[1] : null; };
    return { model: g(/model: '([^']+)'/), max: g(/max_tokens: (\d+)/), system: g(/system: '([^']+)'/), user: g(/content: '([^']+)' \+ query/) };
  };
  var ts = pick(fs.readFileSync(path.join(ROOT, 'supabase', 'functions', '_shared', 'rag.ts'), 'utf8'), 'async function expandQueryKeywords(');
  var js = pick(fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8'), 'async function _expandQueryKeywordsRaw(');
  ok('확장 지시문 두 파일 동일(모델·max_tokens·system·user)', ts && js && ts.model && ts.system && ts.user && JSON.stringify(ts) === JSON.stringify(js), [ts, js]);
})();

var addOnTests2 = (async function () {
  var L = '전파법(법률)(제1호)(20260102)', R9 = '전파법 시행령(대통령령)(제9999호)(20240101)', R10 = '전파법 시행령(대통령령)(제10000호)(20250101)';
  var calls = [];
  var fetchers = {
    delegations: function () { return Promise.resolve([
      { parent_law: '전파법', parent_article: '24조', child_law: '전파법 시행령', child_article: '44조', child_title: 'a', child_kind: '시행령' }]); },
    familyDocs: function (fams) { calls.push('docs:' + fams.join('/')); return Promise.resolve([{ law_name: '전파법 시행령', doc_name: R10 }]); },
    familyArticle: function (fam, key, doc) {
      calls.push('art:' + fam + ':' + key + ':' + (doc || '-'));
      if (fam === '전파법 시행령') return Promise.resolve([
        { id: 61, doc_name: R9, article_no: key + '(옛)', chunk_index: 1, content: '옛 판' },
        { id: 62, doc_name: R10, article_no: key + '(새)', chunk_index: 1, content: '제' + key + ' 별표 13에 따른다.' }]);
      return Promise.resolve([{ id: 70 + Number(key.replace(/\D/g, '')), doc_name: L, article_no: key + '(x)', chunk_index: 1, content: '제' + key + ' 본문' }]);
    },
    docArticles: function () { return Promise.resolve([]); },
    annexRows: function (doc, no) { calls.push('annex:' + no); return Promise.resolve([{ id: 800, chunk_index: 0, article_no: '별표 ' + no + '(수수료)', content: 'x'.repeat(50) }]); },
  };
  var lists = { extra: [{ id: 1, doc_name: L, article_no: '24조(검사)', content: '제19조 및 제22조' }],
    rag: [{ id: 2, doc_name: L, article_no: '25조(x)', content: '제19조와 제22조, 별표 5' }] };
  var r = await RC.fetchAddOns(lists, fetchers, { question: '수수료' });
  ok('fetchAddOns 문서명 모르는 법령군만 한 번에 받아 그 문서로 조회, 같은 법령 인용은 근거 문서', calls.indexOf('docs:전파법 시행령') >= 0 && calls.indexOf('art:전파법 시행령:44조:' + R10) >= 0
    && calls.indexOf('art:전파법:19조:' + L) >= 0, calls);
  eq('fetchAddOns 시행일이 늦은 판(문자열로는 제9999호가 뒤)', r.parts.deleg[0].doc_name, R10);
  eq('fetchAddOns 항목 — 위임·공통 인용·별표', r.items.map(function (x) { return x.sec + ':' + x.key; }), ['deleg:44조', 'xref:19조', 'xref:22조', 'annex:별표13']);
  ok('fetchAddOns 공통 인용 구역 머리·꼬리', r.text.indexOf('[위 조문 여러 곳이 함께 가리키는 조문') >= 0 && r.text.indexOf('[공통 인용 1] ' + L + ' 19조(x) — 위 전파법 제24조·전파법 제25조에서 가리킨 조문') >= 0, r.text);
  ok('fetchAddOns 별표 구역은 맨 끝·출처·조각 id', /\[위에 덧붙인 조문이 가리키는 별표 원문\][\s\S]*\[전파법 시행령\(대통령령\)\(제10000호\)\(20250101\) 별표 13\(수수료\)\]/.test(r.text)
    && r.annexSources[0] === '전파법 시행령 별표 13' && r.ids.indexOf(800) >= 0, r);
  // 종전 별표 2칸(RAG → 정밀검색 순 앞 두 개)에 든 별표는 덧붙인 별표 칸에서 뺀다
  calls = [];
  var r2 = await RC.fetchAddOns({ extra: lists.extra, rag: [{ id: 2, doc_name: R10, article_no: '30조(y)', content: '별표 13' }] }, fetchers, {});
  ok('fetchAddOns 종전 별표 칸에 든 별표는 다시 싣지 않음', calls.every(function (c) { return c.indexOf('annex:') !== 0; }) && !r2.parts.annex, calls);
  var r3 = await RC.fetchAddOns(lists, fetchers, { annex: false });
  eq('fetchAddOns annex:false면 별표 칸 없음', r3.items.filter(function (x) { return x.sec === 'annex'; }).length, 0);
  var r4 = await RC.fetchAddOns(lists, { delegations: fetchers.delegations, familyArticle: fetchers.familyArticle, docArticles: fetchers.docArticles }, {});
  eq('fetchAddOns familyDocs·annexRows 없으면 문서명 없이 조회·별표 칸 없음(사내판 조회 shim 그대로 돈다)', [r4.parts.deleg.length, !!r4.parts.annex], [1, false]);
  // 예산 순서 — fillOrder에서 별표를 공통 인용보다 앞에 두면 예산이 작을 때 별표가 먼저 들어간다
  var small = await RC.fetchAddOns(lists, fetchers, { budget: 250, fillOrder: ['down', 'up', 'annex', 'xref', 'neighbor'] });
  var small2 = await RC.fetchAddOns(lists, fetchers, { budget: 250, fillOrder: ['down', 'up', 'xref', 'annex', 'neighbor'] });
  eq('fetchAddOns fillOrder — 예산이 모자라면 순서가 앞선 것만', [small.items.map(function (x) { return x.sec; }), small2.items.map(function (x) { return x.sec; })], [['deleg', 'annex'], ['deleg', 'xref']]);
  // trimAddOns — 별표 → 같은 고시 → 공통 인용 → 위 → 아래
  var mk = function (sec, dir, key) { return { sec: sec, dir: dir, fam: '전파법', key: key, base: { fam: '전파법', key: '24조' }, bases: ['전파법|1조', '전파법|2조'], doc_name: L, article_no: key + '(x)', content: 'x'.repeat(100), ids: [Number(key.replace(/\D/g, ''))] }; };
  var full = { text: 'z'.repeat(2000), parts: { deleg: [mk(undefined, 'down', '1조'), mk(undefined, 'up', '2조')], xref: [mk('xref', undefined, '3조')],
    neighbor: [{ doc_name: '어느 고시(과학기술정보통신부고시)(제1호)(20260101)', article_no: '4조(y)', key: '4조', content: 'y'.repeat(100), ids: [4] }],
    annex: { doc_name: L, key: '별표5', no: '5', article_no: '별표 5(z)', content: 'w', text: 'w'.repeat(600), ids: [5], source: '전파법 별표 5' }, spillItems: [] } };
  var t1 = RC.trimAddOns(full, 0, 1200);
  eq('trimAddOns 별표부터 덜어 냄', [t1.items.map(function (x) { return x.sec + (x.dir ? '/' + x.dir : ''); }), t1.trimmed], [['deleg/down', 'deleg/up', 'xref', 'neighbor'], 1]);
  var t2 = RC.trimAddOns(full, 0, 400);
  eq('trimAddOns 별표 → 같은 고시 → 공통 인용 → 위 순', [t2.items.map(function (x) { return x.sec + (x.dir ? '/' + x.dir : ''); }), t2.trimmed], [['deleg/down'], 4]);
})();

// ── 별표 싣기 보완(2026-12-08, 사내 인계 「자문 별표 싣기 결함 2건」) — A: 조각 없는 별표 건너뛰기(skipEmpty)·급이 다른 「영 [별표N]」(gradeGuard),
//    B: 「별표 N과 같다」 통째(whole, 꺼 둠). 실DB 꼴: 무선종사자 고시 제4조(영 [별표19]·영 [별표22], 그 고시의 별표는 1·2뿐), 전파법 시행령 제115조 → 별표 17(15조각) ──
var annexUnitTests = (async function () {
  var L = '전파법(법률)(제1호)(20260101)', R = '전파법 시행령(대통령령)(제2호)(20260101)', RU = '전파법 시행규칙(과학기술정보통신부령)(제3호)(20260101)';
  var N = '무선종사자 자격·정원 배치기준 등에 관한 고시(과학기술정보통신부고시)(제2020-39호)(20200101)', MU = '무선설비규칙(과학기술정보통신부고시)(제2026-1호)(20260101)';
  var Y = 'SK텔레콤 5G 이용약관(약관)(2026.8)(20260826)';
  var O = RC.ANNEX_OPTS, keep = JSON.parse(JSON.stringify(O));
  var set = function (o) { Object.keys(keep).forEach(function (k) { O[k] = keep[k]; }); Object.keys(o || {}).forEach(function (k) { O[k] = o[k]; }); };
  eq('ANNEX_OPTS 기본값 — A 켬(skipEmpty·gradeGuard)·B 켬(whole, 12-11 운영자 결정 — 넓힘 네 가지는 사내 꼴)·ⓑ′ 꺼 둠(parentAnnex), 조회 상한 6·3, 통째 20조각·16,000자·질문당 1개', keep,
    { skipEmpty: true, maxTries: 6, addonTries: 3, gradeGuard: true, whole: true, wholeMaxChunks: 20, wholeMaxChars: 16000, wholeMaxUnits: 1,
      wholeAsked: true, wholeOwn: true, wholeAddon: true, wholeGround: 'fill', wholeSkipFull: false, parentAnnex: false, parentTop: 0, parentMinHits: 0, parentHitUnit: 'sent' });
  eq('docGrade — 법률·대통령령·부령/총리령·그 밖(고시·약관·빈 값)', [L, R, RU, '어느 규칙(총리령)(제1호)(20260101)', N, MU, Y, ''].map(RC.docGrade), ['법', '영', '규칙', '규칙', '', '', '', '']);
  var og = function (text, doc) { return RC.annexOtherGrade(text, text.indexOf('별표'), doc); };
  eq('annexOtherGrade 고시 안의 「영 [별표19]」·「영 별표 3」·「시행령 별표」·「시행규칙 [별표」·「법 별표」는 남의 별표', [og('정원은 영 [별표19]에 따른다', N), og('영 별표 3', N), og('전파법 시행령 별표 3', N),
    og('같은 법 시행규칙 [별표 4]', N), og('법 별표 1', N), og('영(별표 2)', N), og('영 〔별표 2〕', N)], [true, true, true, true, true, true, true]);
  eq('annexOtherGrade 급이 같으면 자기 별표(시행령의 「이 영 별표」·법률의 「이 법 별표」·시행규칙의 「시행규칙 별표」)', [og('이 영 별표 3', R), og('이 법 별표 1', L), og('이 시행규칙 별표 2', RU), og('시행령 별표 5', R)], [false, false, false, false]);
  eq('annexOtherGrade 급이 다르면 남의 별표(시행령의 「법 별표」·시행규칙의 「영 별표」·「법 별표」)', [og('법 별표 1', R), og('영 별표 5', RU), og('법 별표 2', RU), og('영 [별표 7]', L)], [true, true, true, true]);
  eq('annexOtherGrade 낱말이 아니면 아님 — 방법 별표·운영 [별표]·규정 별표·낱말의 일부인 규칙(무선설비규칙 별표)·낱말과 별표 사이에 다른 글', [og('신청 방법 별표 7', N), og('운영 [별표 8]', N), og('이 규정 별표 1', N),
    og('무선설비규칙 별표 1', N), og('영 제5조에 따른 별표 2', N), og('별표 1', N)], [false, false, false, false, false, false]);
  // 홀로 선 「규칙」(사내 꼴, 12-08): 고시 안의 「규칙 별표 1」은 상위 법령 시행규칙의 별표 — 실DB 2자리(정보통신설비 유지보수·관리기준 「규칙 별표 1」,
  // 소프트웨어프로세스 품질인증 지침 「규칙 별표4」)에서 그 고시의 같은 번호 별표가 대신 실리던 꼴. 이름이 「…규칙」인 고시·시행규칙 자신은 자기 별표.
  var G = '정보통신설비 유지보수·관리기준(과학기술정보통신부고시)(제2025-1호)(20250101)';
  eq('annexOtherGrade 홀로 선 「규칙」 — 고시·시행령·법률 안이면 남의 별표', [og('직접 실시하려는 경우에는 규칙 별표 1의 유지보수', G), og('규칙 [별표 3]', N), og('같은 규칙 별표4의 인증기관', G), og('규칙 별표 2', R), og('규칙 별표 2', L)],
    [true, true, true, true, true]);
  eq('annexOtherGrade 홀로 선 「규칙」 — 이름이 「…규칙」인 고시(무선설비규칙)·시행규칙(부령·총리령) 안이면 자기 별표', [og('이 규칙 별표 1', MU), og('규칙 [별표 3]', MU), og('이 규칙 별표 2', RU),
    og('규칙 별표 1', '어느 규칙(총리령)(제1호)(20260101)')], [false, false, false, false]);
  eq('annexOtherGrade 이름 예외는 「규칙」에만 — 이름이 「…시험방법」·「…운영」으로 끝나는 고시 안의 「법 별표」·「영 별표」는 남의 별표', [og('법 별표 1', '전자파적합성 시험방법(국립전파연구원공고)(제2025-1호)(20250101)'),
    og('영 별표 3', '통합공공망 운영(과학기술정보통신부고시)(제2025-2호)(20250101)')], [true, true]);
  var c4 = { doc_name: N, article_no: '4조(정원 배치기준의 경감)', content: '정원은 영 [별표19]의 기준에서 경감한다. 영 [별표22]에 따른 무선국은 [별표1] 및 [별표2]와 같다.' };
  eq('annexWanted 고시 제4조 — 「영 [별표19]」·「영 [별표22]」는 건너뛰고 자기 별표 1·2만(재현 사례)', RC.annexWanted([c4]), [{ doc_name: N, no: '1' }, { doc_name: N, no: '2' }]);
  eq('annexWanted 시행령·시행규칙·고시 — 급이 다른 낱말 뒤만 건너뜀', RC.annexWanted([{ doc_name: R, article_no: '115조(x)', content: '법 별표 1 및 이 영 별표 3, 별표 17과 같다' },
    { doc_name: RU, article_no: '3조(x)', content: '영 별표 5와 별표 2' }, { doc_name: MU, article_no: '5조(x)', content: '전파법 시행령 별표 3, 같은 법 시행규칙 별표 4, 이 규칙 별표 1' }]),
    [{ doc_name: R, no: '3' }, { doc_name: R, no: '17' }, { doc_name: RU, no: '2' }, { doc_name: MU, no: '1' }]);
  set({ gradeGuard: false });
  eq('annexWanted gradeGuard 끔 = 종전(본문의 별표 번호 전부 자기 문서 것으로)', RC.annexWanted([c4]).map(function (w) { return w.no; }), ['19', '22', '1', '2']);
  set();

  // fetchAnnexUnits — 조각이 있는 것만 센 뒤 상한
  var mkRows = function (no, n, len) { var out = []; for (var i = 0; i < n; i++) out.push({ id: Number(no) * 100 + i, chunk_index: 300 + i, article_no: '별표 ' + no + '(표)', content: (i === 0 ? '머리' : '칸' + i) + 'x'.repeat(len || 10) }); return out; };
  var run = async function (chunks, asked, has, q) {
    var calls = [];
    var units = await RC.fetchAnnexUnits(chunks, asked, function (d, no) { calls.push(d.split('(')[0] + '|' + no); var r = has[d + '|' + no]; return Promise.resolve(r ? r.slice().reverse() : []); }, q || '정원 경감');
    return { calls: calls, units: units };
  };
  var NF = N.split('(')[0];
  var has4 = {}; has4[N + '|1'] = mkRows('1', 3); has4[N + '|2'] = mkRows('2', 2);
  set({ skipEmpty: false, gradeGuard: false });
  var h = await run([c4], [], has4);
  eq('fetchAnnexUnits 종전(둘 다 끔) — 앞 두 개(허상 19·22)만 조회하고 끝 → 별표 0개(결함 A 재현)', [h.calls, h.units.length], [[NF + '|19', NF + '|22'], 0]);
  set({ gradeGuard: false });
  var a1 = await run([c4], [], has4);
  eq('fetchAnnexUnits skipEmpty만 — 빈 19·22를 건너뛰고 조각 있는 1·2', [a1.calls, a1.units.map(function (u) { return u.no; })], [[NF + '|19', NF + '|22', NF + '|1', NF + '|2'], ['1', '2']]);
  set();
  var a2 = await run([c4], [], has4);
  eq('fetchAnnexUnits 기본(둘 다 켬) — 허상은 조회도 안 함, 조각은 문서 순·picked = pickAnnexChunks·whole false', [a2.calls, a2.units.map(function (u) { return [u.no, u.asked, u.whole, u.all.map(function (c) { return c.chunk_index; }), u.picked.length]; })],
    [[NF + '|1', NF + '|2'], [['1', false, false, [300, 301, 302], 3], ['2', false, false, [300, 301], 2]]]);
  var many = { doc_name: R, article_no: '10조(x)', content: '별표 1, 별표 2, 별표 3, 별표 4, 별표 5, 별표 6, 별표 7, 별표 8' };
  var has7 = {}; has7[R + '|7'] = mkRows('7', 2); has7[R + '|8'] = mkRows('8', 2);
  var a3 = await run([many], [], has7);
  eq('fetchAnnexUnits 조회는 maxTries(6)개까지 — 일곱째부터는 보지 않는다', [a3.calls.length, a3.units.length], [6, 0]);
  set({ maxTries: 8 });
  var a4 = await run([many], [], has7);
  eq('fetchAnnexUnits 조각 있는 것이 ANNEX_MAX_UNITS개 차면 멈춤', [a4.calls.length, a4.units.map(function (u) { return u.no; })], [8, ['7', '8']]);
  set();
  var has3 = {}; has3[R + '|1'] = mkRows('1', 2); has3[R + '|2'] = mkRows('2', 2); has3[R + '|3'] = mkRows('3', 2);
  var a5 = await run([many], [], has3);
  eq('fetchAnnexUnits 앞 두 별표가 다 있으면 종전과 같은 조회·같은 순서(둘만)', [a5.calls, a5.units.map(function (u) { return u.no; })], [['전파법 시행령|1', '전파법 시행령|2'], ['1', '2']]);
  var a6 = await run([many], [{ doc_name: R, no: '3' }, { doc_name: R, no: '3' }, { doc_name: R, no: '9' }], has3);
  eq('fetchAnnexUnits 지목 별표(#335) 먼저·asked 표시·중복 제외·없는 지목 별표는 건너뜀', [a6.calls, a6.units.map(function (u) { return u.no + ':' + u.asked; })], [['전파법 시행령|3', '전파법 시행령|9', '전파법 시행령|1'], ['3:true', '1:false']]);
  var a7 = await run([{ doc_name: Y, article_no: '43조(위약금 면제)', content: '[별표2]에 따른 위약금' }, { doc_name: R, article_no: '별표 4(x)', content: '별표 1' }], [], has3);
  eq('fetchAnnexUnits 약관 조(ⓓ)·별표 조각 자신의 인용은 후보가 아님 — 조회 0', [a7.calls, a7.units], [[], []]);
  eq('fetchAnnexUnits 근거·지목 둘 다 없으면 빈 배열', (await run([], null, has3)).units, []);

  // B — 별표 통째(whole, 꺼 둠). 12-08 좁은 꼴 → 12-10 사내 꼴: 2칸(fetchAnnexUnits)·덧붙이기가 정해진 뒤 fetchAnnexWhole이 고른다
  var c115 = { doc_name: R, article_no: '115조(무선종사자의 자격종목별 종사범위)', content: '법 제70조제3항에 따른 무선종사자의 자격종목별 종사범위는 별표 17과 같다.' };
  eq('annexSameRefs 「별표 N과 같다」·「[별표 N]과 같다」·「별표 N의M와 같다」만, 「에 따른다」·급이 다른 별표·약관·별표 조각은 아님', Object.keys(RC.annexSameRefs([c115,
    { doc_name: R, article_no: '20조(x)', content: '[별표 3]과 같다. 별표 2의3 와 같다. 별표 6에 따른다. 법 별표 9와 같다. 「전기통신사업법 시행령」 별표 4와 같다.' },
    { doc_name: Y, article_no: '1조(x)', content: '별표 1과 같다' }, { doc_name: R, article_no: '별표 5(x)', content: '별표 8과 같다' }])).sort(), [R + '|17', R + '|2의3', R + '|3']);
  var has17 = {}; has17[R + '|17'] = mkRows('17', 15, 700); has17[R + '|3'] = mkRows('3', 9, 100); has17[R + '|21'] = mkRows('21', 21, 10); has17[R + '|30'] = mkRows('30', 10, 1700); has17[R + '|4'] = mkRows('4', 5, 10);
  has17[R + '|5'] = mkRows('5', 8, 10); has17[R + '|20'] = mkRows('20', 20, 10); has17[N + '|1'] = mkRows('1', 3); has17[N + '|2'] = mkRows('2', 2);
  // 글자 수 경계 — 별표 16은 정확히 16,000자(10조각), 별표 18은 16,001자
  var exact = function (no, total) { var rows = []; for (var i = 0; i < 10; i++) rows.push({ id: Number(no) * 100 + i, chunk_index: i, article_no: '별표 ' + no + '(표)', content: 'y'.repeat(i < 9 ? 1600 : total - 9 * 1600) }); return rows; };
  has17[R + '|16'] = exact('16', 16000); has17[R + '|18'] = exact('18', 16001);
  var b0 = await run([c115], [], has17, '무선종사자 자격종목별 종사범위');
  set({ whole: true });
  var b0on = await run([c115], [], has17, '무선종사자 자격종목별 종사범위');
  eq('fetchAnnexUnits는 whole을 켜도 종전 그대로(15조각 별표도 6조각·whole false) — 통째는 fetchAnnexWhole의 몫', [b0.units[0].picked.length, b0.units[0].whole, b0.units[0].all.length, JSON.stringify(b0on) === JSON.stringify(b0)], [6, false, 15, true]);
  set();
  // 시험용: 2칸 → fetchAnnexWhole. lists = { rag, extra, branch, spill }, ao = 덧붙이기 결과(없으면 빈 꼴)
  var noAo = { text: '', chunks: [], ids: [], items: [], parts: {} };
  var runW = async function (lists, asked, opts, ao) {
    set(Object.assign({ whole: true }, opts || {}));
    var r2 = await run((lists.rag || []).concat(lists.extra || []), asked || [], has17, '무선종사자 자격종목별 종사범위');
    var calls = [], a0 = ao || noAo;
    var w = await RC.fetchAnnexWhole(lists, r2.units, a0, function (d, no) { calls.push(no); return Promise.resolve((has17[d + '|' + no] || []).slice().reverse()); });
    set();
    return { calls: calls, units: w.units, before: r2.units, ao: w.addOns, ao0: a0, w: w.whole, n: w.wholes.length,
      pick: w.whole ? [w.whole.no, w.whole.where, w.whole.was, w.whole.rows.length] : null, list: w.units.map(function (u) { return u.no + ':' + u.picked.length + (u.whole ? '*' : ''); }) };
  };
  var NARROW = { wholeAsked: false, wholeOwn: false, wholeAddon: false, wholeGround: 'base', wholeSkipFull: true };   // 12-08 좁은 꼴
  var w0 = await runW({ rag: [c115] }, [], { whole: false });
  eq('fetchAnnexWhole 끔(기본) = 받은 그대로(같은 배열·같은 덧붙이기 객체)·조회 0', [w0.units === w0.before, w0.ao === w0.ao0, w0.w, w0.calls], [true, true, null, []]);
  var w1 = await runW({ rag: [c115] });
  eq('fetchAnnexWhole 켬 — 2칸에 든 「별표 17과 같다」는 그 자리에서 전부(문서 순), 조회 추가 0, 덧붙이기 그대로', [w1.pick, w1.list, w1.units[0].picked[0].chunk_index, w1.units[0].picked[14].chunk_index, w1.calls, w1.ao === w1.ao0], [['17', 'slot', 6, 15], ['17:15*'], 300, 314, [], true]);
  var cTwo = { doc_name: R, article_no: '20조(x)', content: '별표 3과 같다. 별표 17과 같다.' };
  var w2 = await runW({ rag: [cTwo] });
  var w2b = await runW({ rag: [cTwo] }, [], { wholeMaxUnits: 2 });
  eq('fetchAnnexWhole 질문당 wholeMaxUnits(1)개 — 근거 순위의 첫 것만, 2로 올리면 둘', [w2.list, w2.n, w2b.list, w2b.n], [['3:9*', '17:6'], 1, ['3:9*', '17:15*'], 2]);
  // 크기 경계 — 20조각·16,000자는 대상, 21조각·16,001자는 아님(다음 후보로)
  var same = function (no) { return { doc_name: R, article_no: no + '0조(x)', content: '별표 ' + no + '과 같다.' }; };
  eq('fetchAnnexWhole 크기 경계 — 20조각·16,000자까지, 21조각·16,001자는 종전 6조각', [(await runW({ rag: [same('20')] })).pick, (await runW({ rag: [same('21')] })).pick, (await runW({ rag: [same('16')] })).pick, (await runW({ rag: [same('18')] })).pick, (await runW({ rag: [same('30')] })).pick],
    [['20', 'slot', 6, 20], null, ['16', 'slot', 6, 10], null, null]);
  eq('fetchAnnexWhole 크기가 넘는 첫 후보는 건너뛰고 다음 후보를 본다', (await runW({ rag: [same('21'), same('17')] })).pick, ['17', 'slot', 6, 15]);
  eq('fetchAnnexWhole 「에 따른다」는 대상 아님(덧붙이기·근거 어디서도)', (await runW({ rag: [{ doc_name: R, article_no: '22조(x)', content: '별표 17에 따른다.' }] })).pick, null);
  // ㉠ 지목 별표(#335)
  var w3 = await runW({ rag: [same('3')] }, [{ doc_name: R, no: '17' }]);
  var w3off = await runW({ rag: [same('3'), c115] }, [{ doc_name: R, no: '17' }], { wholeAsked: false });
  eq('fetchAnnexWhole wholeAsked — 질문이 지목한 별표가 「과 같다」 인용보다 먼저(기본), 끄면 지목 별표는 대상이 아님(인용이 가리켜도)', [w3.pick, w3.list, w3off.pick, w3off.list], [['17', 'slot', 6, 15], ['17:15*', '3:6'], ['3', 'slot', 6, 9], ['17:6', '3:9*']]);
  eq('fetchAnnexWhole 지목 별표가 크기를 넘으면 근거의 「과 같다」 별표로', (await runW({ rag: [c115] }, [{ doc_name: R, no: '21' }])).pick, ['17', 'slot', 6, 15]);
  eq('fetchAnnexWhole wholeSkipFull — 기본(사내 꼴)은 이미 다 실린 지목 별표(5조각)도 질문당 1개 몫을 쓴다, 켜면 건너뛰고 다음 후보', [(await runW({ rag: [c115] }, [{ doc_name: R, no: '4' }])).pick, (await runW({ rag: [c115] }, [{ doc_name: R, no: '4' }], { wholeSkipFull: true })).pick],
    [['4', 'slot', 5, 5], ['17', 'slot', 6, 15]]);
  // ㉡ 2칸 밖 — 따로 한 칸. 고시 조(별표 1·2)가 근거 1위라 2칸을 먼저 차지하고 시행령 조의 별표 17이 밀린 꼴(사내 계기)
  var nt2 = { doc_name: N, article_no: '4조(x)', content: '별표 1과 별표 2에 따른다.' };
  var w4 = await runW({ rag: [nt2, c115] });
  var w4off = await runW({ rag: [nt2, c115] }, [], { wholeOwn: false });
  eq('fetchAnnexWhole wholeOwn — 2칸 밖 별표는 같은 구역 끝에 따로 한 칸(새로 조회, 문서 순), 끄면 안 실림', [w4.pick, w4.list, w4.units[2].asked, w4.units[2].picked[0].chunk_index, w4.calls, w4off.pick, w4off.calls], [['17', 'own', 0, 15], ['1:3', '2:2', '17:15*'], false, 300, ['17'], null, []]);
  eq('fetchAnnexWhole 따로 한 칸 — 정밀검색·갈래의 인용도 근거, 조각 없는 별표는 건너뛰고 다음 후보', [(await runW({ rag: [nt2], extra: [same('99'), c115] })).pick, (await runW({ rag: [nt2], branch: [c115] })).pick], [['17', 'own', 0, 15], ['17', 'own', 0, 15]]);
  var miss = ['91', '92', '93', '94', '95', '96'].map(same);
  eq('fetchAnnexWhole 안 실린 별표 조회는 maxTries(6)개까지', (await runW({ rag: [nt2].concat(miss, [c115]) })).calls, ['91', '92', '93', '94', '95', '96']);
  // ㉢ 좁힘 — 상한 구제·덧붙인 조문의 인용은 이미 실린 별표를 채울 때만
  var rRef = { doc_name: R, article_no: '30조(x)', content: '별표 17에 따른다.' };   // 2칸에 6조각으로만 실린다(「과 같다」 아님)
  var aoXref = { text: 'x', chunks: [Object.assign({ id: 9, _addon: 'xref' }, c115)], ids: [9], items: [], parts: {} };
  eq("fetchAnnexWhole wholeGround 'fill' — 상한 구제·덧붙인 조문이 가리킨 안 실린 별표는 대상 아님, 2칸에 실린 것은 채운다", [(await runW({ rag: [nt2], spill: [c115] })).pick, (await runW({ rag: [nt2] }, [], {}, aoXref)).pick,
    (await runW({ rag: [rRef], spill: [c115] })).pick, (await runW({ rag: [rRef] }, [], {}, aoXref)).pick], [null, null, ['17', 'slot', 6, 15], ['17', 'slot', 6, 15]]);
  eq("fetchAnnexWhole wholeGround 'base'면 근거 조문만, 'all'이면 상한 구제·덧붙인 조문도 새로 싣는다(좁히기 전)", [(await runW({ rag: [rRef], spill: [c115] }, [], { wholeGround: 'base' })).pick, (await runW({ rag: [nt2], spill: [c115] }, [], { wholeGround: 'all' })).pick,
    (await runW({ rag: [nt2] }, [], { wholeGround: 'all' }, aoXref)).pick], [null, ['17', 'own', 0, 15], ['17', 'own', 0, 15]]);
  var aoKind = function (k) { return { text: 'x', chunks: [Object.assign({ id: 9, _addon: k }, c115)], ids: [9], items: [], parts: {} }; };
  eq('fetchAnnexWhole 덧붙이기의 별표·부칙 항목은 인용으로 보지 않고, 조문 항목은 종류를 가리지 않음(위임·준용·공통 인용·이웃·집행)', [(await runW({ rag: [rRef] }, [], {}, aoKind('annex'))).pick, (await runW({ rag: [rRef] }, [], {}, aoKind('addendum'))).pick,
    (await runW({ rag: [rRef] }, [], {}, aoKind('deleg'))).pick, (await runW({ rag: [rRef] }, [], {}, aoKind('apply'))).pick, (await runW({ rag: [rRef] }, [], {}, aoKind('neighbor'))).pick, (await runW({ rag: [rRef] }, [], {}, aoKind('enforce'))).pick].map(function (x) { return x ? x[0] : null; }), [null, null, '17', '17', '17', '17']);
  set({ whole: true });
  var pk = await RC.pickAnnexWhole([{ doc_name: R, no: '17', fill: true }, { doc_name: R, no: '17', fill: false }], [], noAo, function () { return Promise.resolve(has17[R + '|17']); });
  set();
  eq('pickAnnexWhole 채우기만이라 건너뛴 별표는 「본 것」으로 치지 않음 — 뒤에 오는 근거 조문이 가리키면 싣는다', pk.map(function (x) { return [x.no, x.where]; }), [['17', 'own']]);
  eq('fetchAnnexWhole 근거가 채우기보다 먼저 — 근거의 별표 3이 상한 구제의 별표 17(2칸에 실림)을 이김', (await runW({ rag: [rRef, same('3')], spill: [c115] })).pick, ['3', 'slot', 6, 9]);
  // ㉣ 덧붙이기 별표 칸과 같은 별표 — 실제 fetchAddOns 결과로(시행령 44조가 「별표 13과 같다」)
  var R13 = '전파법 시행령(대통령령)(제10000호)(20250101)';
  has17[R13 + '|13'] = mkRows('13', 9, 100);
  var mkA = function () {
    return RC.fetchAddOns({ extra: [{ id: 1, doc_name: L, article_no: '24조(검사)', content: '제24조' }], rag: [] }, {
      delegations: function () { return Promise.resolve([{ parent_law: '전파법', parent_article: '24조', child_law: '전파법 시행령', child_article: '44조', child_title: 'a', child_kind: '시행령' }]); },
      familyDocs: function () { return Promise.resolve([{ law_name: '전파법 시행령', doc_name: R13 }]); },
      familyArticle: function (fam, key) { return Promise.resolve([{ id: 62, doc_name: R13, article_no: key + '(새)', chunk_index: 1, content: '제44조 수수료는 별표 13과 같다.' }]); },
      docArticles: function () { return Promise.resolve([]); },
      annexRows: function (d, no) { return Promise.resolve(has17[d + '|' + no] || []); } }, { baseAnnex: [] });
  };
  var ao13 = await mkA();
  var w5 = await runW({ extra: [{ id: 1, doc_name: L, article_no: '24조(검사)', content: '제24조' }] }, [], {}, ao13);
  eq('fetchAnnexWhole wholeAddon — 덧붙이기 별표 칸과 같은 별표면 그 칸을 비우고 별표 구역에 전부', [ao13.parts.annex.no, ao13.parts.annex.cis.length, w5.pick, w5.list, w5.calls, w5.ao.parts.annex, w5.ao.annexSources, w5.ao.items.map(function (x) { return x.sec; }), w5.ao.budgetUsed === ao13.budgetUsed],
    ['13', 6, ['13', 'addon', 6, 9], ['13:9*'], ['13'], null, [], ['deleg'], true]);
  eq('fetchAnnexWhole wholeAddon — 비운 뒤의 덧붙이기 글 = 별표 칸만 빠진 글(다른 항목은 그대로), 받은 객체는 고치지 않음', [w5.ao.text.length < ao13.text.length, w5.ao.text === RC.buildAddOnContext(ao13.parts.deleg, [], [], null, [], [], []), ao13.parts.annex !== null], [true, true, true]);
  var w5off = await runW({ extra: [{ id: 1, doc_name: L, article_no: '24조(검사)', content: '제24조' }] }, [], { wholeAddon: false }, ao13);
  eq('fetchAnnexWhole wholeAddon 끔 — 덧붙이기 별표 칸은 그대로(그 별표는 후보가 아님)', [w5off.pick, w5off.ao === ao13, w5off.calls], [null, true, []]);
  var w5base = await runW({ rag: [nt2, { doc_name: R13, article_no: '44조(새)', content: '제44조 수수료는 별표 13과 같다.' }] }, [], { wholeGround: 'base' }, ao13);
  eq('fetchAnnexWhole 근거 조문이 가리킨 별표가 덧붙이기 별표 칸에 있으면 그 칸을 비우고 싣는다', [w5base.pick, w5base.ao.parts.annex], [['13', 'addon', 6, 9], null]);
  // 12-08 좁은 꼴 — 넓힌 값을 다 끄면 종전 좁은 꼴과 같은 답
  eq('fetchAnnexWhole 좁은 꼴(넓힘 전부 끔) = 12-08 꼴 — 2칸의 「과 같다」 7~20조각만, 지목 별표·따로 한 칸·덧붙이기 칸·상한 구제 없음',
    [(await runW({ rag: [c115] }, [], NARROW)).list, (await runW({ rag: [cTwo] }, [], NARROW)).list, (await runW({ rag: [{ doc_name: R, article_no: '21조(x)', content: '별표 21과 같다. 별표 30과 같다. 별표 4와 같다.' }] }, [], NARROW)).list,
     (await runW({ rag: [{ doc_name: R, article_no: '22조(x)', content: '별표 4와 같다. 별표 17에 따른다.' }] }, [], NARROW)).list, (await runW({ rag: [c115] }, [{ doc_name: R, no: '17' }], NARROW)).list, (await runW({ rag: [nt2, c115] }, [], NARROW)).list, (await runW({ rag: [rRef], spill: [c115] }, [], NARROW)).list],
    [['17:15*'], ['3:9*', '17:6'], ['21:6', '30:6'], ['4:5', '17:6'], ['17:6'], ['1:3', '2:2'], ['17:6']]);
  eq('annexWholeMeta·annexWholeChunk — search_meta 행, 인용 대조 조각(본문을 이어 붙인 한 조각)', [RC.annexWholeMeta(w4.w), (function (c) { return [c.id, c.doc_name === R, c.article_no, c.content.split('\n').length]; })(RC.annexWholeChunk(w4.w))],
    [{ fn: 'annex_whole', ms: 0, rows: 15, error: null, chars: w4.w.chars, was: 0, where: 'own', items: ['전파법 시행령|별표 17'] }, [1700, true, '별표 17(표)', 15]]);
  // 두 파일 배선 — 스위치 안에서만, 자문 경로 한 번씩(/law에는 없음)
  (function () {
    var app = fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8'), ts = fs.readFileSync(path.join(ROOT, 'supabase', 'functions', '_shared', 'rag.ts'), 'utf8');
    var n = function (t, re) { return (t.match(re) || []).length; };
    eq('app.js·rag.ts 통째 배선 — fetchAnnexWhole 한 번(wholeOn일 때만 넘기는 훅 안)·덧붙이기에 2칸을 먼저 알림·약속 안전망',
      [[app, ts].map(function (t) { return [n(t, /RagCore\.fetchAnnexWhole\(/g), n(t, /wholeOn \? async /g), n(t, /wholeOn \? annexUnitsP : annexP\.then/g), n(t, /if \(wholeOn\) annexP\.then\(/g), n(t, /RagCore\.annexWholeMeta\(/g)]; })][0],
      [[1, 1, 1, 1, 1], [1, 1, 1, 1, 1]]);
  })();
  set();

  // 덧붙이기 별표 칸 — 실제 실린 목록(opts.baseAnnex)·첫 후보가 비면 다음 후보(addonTries)
  var R10 = '전파법 시행령(대통령령)(제10000호)(20250101)';
  var mkF = function (body, empty) {
    var calls = [];
    return { calls: calls, f: {
      delegations: function () { return Promise.resolve([{ parent_law: '전파법', parent_article: '24조', child_law: '전파법 시행령', child_article: '44조', child_title: 'a', child_kind: '시행령' }]); },
      familyDocs: function () { return Promise.resolve([{ law_name: '전파법 시행령', doc_name: R10 }]); },
      familyArticle: function (fam, key) { return Promise.resolve(fam === '전파법 시행령' ? [{ id: 62, doc_name: R10, article_no: key + '(새)', chunk_index: 1, content: body }] : []); },
      docArticles: function () { return Promise.resolve([]); },
      annexRows: function (doc, no) { calls.push(no); return Promise.resolve((empty || []).indexOf(no) >= 0 ? [] : [{ id: 800 + Number(no), chunk_index: 0, article_no: '별표 ' + no + '(수수료)', content: 'x'.repeat(50) }]); } } };
  };
  var lists = { extra: [{ id: 1, doc_name: L, article_no: '24조(검사)', content: '제24조' }], rag: [] };
  var annexNo = function (r) { return r.parts.annex ? r.parts.annex.no : null; };
  var f1 = mkF('제44조 별표 13에 따른다.');
  eq('fetchAddOns baseAnnex 없음 = 종전(덧붙인 조문의 첫 별표)', annexNo(await RC.fetchAddOns(lists, f1.f, {})), '13');
  eq('fetchAddOns baseAnnex 목록·약속·함수 — 별표 동반 2칸에 실제로 실린 별표는 다시 싣지 않음', [annexNo(await RC.fetchAddOns(lists, mkF('제44조 별표 13에 따른다.').f, { baseAnnex: [R10 + '|13'] })),
    annexNo(await RC.fetchAddOns(lists, mkF('제44조 별표 13에 따른다.').f, { baseAnnex: Promise.resolve([R10 + '|13']) })),
    annexNo(await RC.fetchAddOns(lists, mkF('제44조 별표 13 및 별표 14에 따른다.').f, { baseAnnex: function () { return Promise.resolve([R10 + '|13']); } }))], [null, null, '14']);
  eq('fetchAddOns baseAnnex 실패·배열 아님 → 종전 어림 그대로', [annexNo(await RC.fetchAddOns(lists, mkF('제44조 별표 13에 따른다.').f, { baseAnnex: function () { return Promise.reject(new Error('x')); } })),
    annexNo(await RC.fetchAddOns(lists, mkF('제44조 별표 13에 따른다.').f, { baseAnnex: function () { return 'no'; } }))], ['13', '13']);
  var listsEst = { extra: lists.extra, rag: [{ id: 2, doc_name: R10, article_no: '30조(y)', content: '별표 13' }] };
  eq('fetchAddOns baseAnnex가 어림(인용 앞 두 개)을 대신함 — 어림엔 있어도 실제로 안 실렸으면 이 칸에 실음', [annexNo(await RC.fetchAddOns(listsEst, mkF('제44조 별표 13에 따른다.').f, {})),
    annexNo(await RC.fetchAddOns(listsEst, mkF('제44조 별표 13에 따른다.').f, { baseAnnex: [] }))], [null, '13']);
  var f2 = mkF('제44조 별표 98, 별표 99 및 별표 13에 따른다.', ['98', '99']);
  eq('fetchAddOns 첫 후보의 조각이 없으면 다음 후보(addonTries 3)', [annexNo(await RC.fetchAddOns(lists, f2.f, {})), f2.calls.indexOf('99') >= 0], ['13', true]);
  var f3 = mkF('제44조 별표 97, 별표 98, 별표 99 및 별표 13에 따른다.', ['97', '98', '99']);
  eq('fetchAddOns 후보는 addonTries개까지만 — 넷째는 보지 않는다', [annexNo(await RC.fetchAddOns(lists, f3.f, {})), f3.calls.indexOf('13')], [null, -1]);
  set({ skipEmpty: false });
  var f4 = mkF('제44조 별표 98 및 별표 13에 따른다.', ['98']);
  eq('fetchAddOns skipEmpty 끔 = 종전(첫 후보만 보고 칸을 비움·baseAnnex는 줘도 안 씀)', [annexNo(await RC.fetchAddOns(lists, f4.f, {})), f4.calls, annexNo(await RC.fetchAddOns(lists, mkF('제44조 별표 13에 따른다.').f, { baseAnnex: [R10 + '|13'] }))],
    [null, ['98'], '13']);
  set();

  // ── ⓑ′ 상위 법령 별표(ANNEX_OPTS.parentAnnex, 2026-12-10 — 꺼 둠). 실DB 꼴: 무선종사자 고시 제4조 「영 [별표19]」·「영 [별표22]」 → 전파법 시행령 별표 19·22,
  //    전기통신번호관리세칙 제3조 「법 시행령 별표1」, 시내전화 번호이동성 기준 제6조 「전기통신사업법 시행령 별표1」, 정보통신기반 보호법 시행규칙 「영 별표 2」 ──
  var R2 = '전파법 시행령(대통령령)(제36000호)(20261203)', Rold = '전파법 시행령(대통령령)(제35000호)(20250101)';
  var TB = '전기통신사업법 시행령(대통령령)(제35500호)(20260101)', TBN = '전기통신번호관리세칙(과학기술정보통신부고시)(제2024-1호)(20240101)';
  var gwOf = function (text, doc) { var g = RC.annexGradeWord(text, text.indexOf('별표'), doc); return g ? [g.word, g.grade, text.slice(g.at, g.at + g.word.length)] : null; };
  eq('annexGradeWord 낱말·급·자리 — 영 [별표19]·법 시행령 별표1·규칙 별표·급 같으면 null', [gwOf('정원은 영 [별표19]에 따른다', N), gwOf('회선설비 보유사업자 : 법 시행령 별표1 제1호', TBN), gwOf('경우에는 규칙 별표 1의', G),
    gwOf('이 영 별표 3', R), gwOf('이 규칙 별표 1', MU), gwOf('별표 1', N)], [['영', '영', '영'], ['시행령', '영', '시행령'], ['규칙', '규칙', '규칙'], null, null, null]);
  eq('annexRefs withSpots=false = annexWanted(종전과 같은 값·같은 꼴)', [RC.annexRefs([c4], false), RC.annexRefs([c4], false)], [RC.annexWanted([c4]), [{ doc_name: N, no: '1' }, { doc_name: N, no: '2' }]]);
  eq('annexRefs withSpots=true — 급 거르기에 걸린 인용을 그 자리에(중복도 그대로), 자기 별표는 종전대로', RC.annexRefs([c4], true).map(function (r) { return r.no + (r.spot ? ':' + r.spot.word + ':' + r.spot.grade + ':' + r.spot.article_no.slice(0, 2) : ''); }),
    ['19:영:영:4조', '22:영:영:4조', '1', '2']);
  var PO = { '무선종사자 자격·정원 배치기준 등에 관한 고시': ['전파법 시행령', '전파법'], '두 부모 고시': ['전파법 시행령', '방송법'], '전기통신번호관리세칙': ['전기통신사업법'] };
  eq('annexParentBase — 고시는 위임 표 부모의 바탕 법률이 하나일 때만(시행령·법률 행이 섞여도 하나), 둘이면·행이 없으면 null',
    [RC.annexParentBase(N, PO), RC.annexParentBase('두 부모 고시(과학기술정보통신부고시)(제1호)(20260101)', PO), RC.annexParentBase(G, PO), RC.annexParentBase(TBN, PO), RC.annexParentBase('과기정통부_보도자료_2024.md', PO)],
    ['전파법', null, null, '전기통신사업법', null]);
  eq('annexParentBase — 「X 시행령」·「X 시행규칙」·법률은 이름으로(위임 표 안 봄), 이름이 다른 대통령령·종류 괄호 없는 「…시행규칙」 이름은 위임 표로',
    [RC.annexParentBase(R, {}), RC.annexParentBase(RU, {}), RC.annexParentBase(L, {}), RC.annexParentBase('방송통신위원회 직제(대통령령)(제1호)(20260101)', {}),
     RC.annexParentBase('방송통신위원회 직제(대통령령)(제1호)(20260101)', { '방송통신위원회 직제': ['방송통신위원회의 설치 및 운영에 관한 법률'] }), RC.annexParentBase('어느 시행규칙(과학기술정보통신부고시)(제1호)(20260101)', {})],
    ['전파법', '전파법', '전파법', null, '방송통신위원회의 설치 및 운영에 관한 법률', null]);
  eq('annexParentTarget — 법 → 바탕, 영 → 바탕 시행령, 규칙 → 바탕 시행규칙', [RC.annexParentTarget('전파법', '법'), RC.annexParentTarget('전파법', '영'), RC.annexParentTarget('전파법', '규칙')], ['전파법', '전파법 시행령', '전파법 시행규칙']);
  var tok = function (text, doc, base) { var g = RC.annexGradeWord(text, text.lastIndexOf('별표'), doc); return g ? RC.annexParentTextOk(text, g.at, g.word, base) : 'no-spot'; };
  eq('annexParentTextOk ⓓ 약칭 홀로 — 영 [별표19]·법 시행령 별표1·규칙 별표 1·(규칙 별표1 → 통과', [tok('정원은 영 [별표19]에서 정한', N, '전파법'), tok('회선설비 보유사업자 : 법 시행령 별표1 제1호', TBN, '전기통신사업법'),
    tok('직접 실시하려는 경우에는 규칙 별표 1의 유지보수', G, '정보통신공사업법'), tok('판단이 요청되는 업무(규칙 별표1의 기술인력', G, '정보보호산업의 진흥에 관한 법률')], [true, true, true, true]);
  eq('annexParentTextOk ⓐ 이름을 적었고 풀린 바탕과 같음 → 통과(띄어쓰기·가운뎃점 차이 허용), ⓑ 다른 법령 이름 → 건너뜀',
    [tok('다만, 전기통신사업법 시행령 별표1 제1호 바목', TBN, '전기통신사업법'), tok('정보통신기반 보호법 시행령 [별표1]에 따라', G, '정보통신기반 보호법'), tok('표시ㆍ광고의 공정화에 관한 법률 시행령 별표 1', G, '표시·광고의 공정화에 관한 법률'),
     tok('정보통신망 이용촉진 및 정보보호 등에 관한 법률 시행령 별표 9', TBN, '전기통신사업법'), tok('방송법 시행령 별표 2', N, '전파법'), tok('종합유선방송법 시행령 별표 2', N, '방송법'), tok('사업법 시행령 별표 1', TBN, '전기통신사업법')],
    [true, true, true, false, false, false, false]);
  eq('annexParentTextOk ⓒ 지시 꼴 — 앞 60자 안 마지막 낫표 법령명의 바탕이 같을 때만, 낫표 이름이 없으면 건너뜀',
    [tok('「전파법」 제11조제1항에 따른 대가의 산정은 같은 법 시행령 별표 3', N, '전파법'), tok('「방송법」 제9조에 따른 허가의 심사는 같은 법 시행령 별표 3', N, '전파법'), tok('위 조항에 따라 같은 법 시행령 별표 3', N, '전파법'),
     tok('동법시행령 별표 3', N, '전파법'), tok('「전파법」에 따른 무선국은 동법 시행령 별표 3', N, '전파법'), tok('「소프트웨어 진흥법 시행규칙」 제11조에 따른 같은 규칙 별표4의 인증기관', G, '소프트웨어 진흥법'),
     tok('같은 규칙 별표4의 인증기관', G, '소프트웨어 진흥법'), tok('｢방송법｣ 제9조와 해당 법 별표 1', R, '전파법'), tok('「전파법」 제9조와 같은 법 별표 1', R, '전파법')],
    [true, false, false, false, true, true, false, false, true]);
  eq('annexParentTextOk ⓓ 예외 — 「이·본」이 붙은 말·기관 규칙(방송통신위원회 규칙·대법원 규칙)은 건너뜀, 「범위 법」처럼 낱말의 일부는 지시 꼴이 아님',
    [tok('이 법 별표 1', N, '전파법'), tok('본 영 별표 2', N, '전파법'), tok('이 법 시행령 별표 1', N, '전파법'), tok('방송통신위원회 규칙 별표 1', N, '전파법'), tok('대법원 규칙 별표 1', N, '전파법'), tok('적용 범위 법 별표 1', N, '전파법')],
    [false, false, false, false, false, true]);
  eq('annexParentTextOk ⓔ 앞에 이름 없는 「시행령 별표」 — 앞 60자 안에 다른 낫표 법령명이 있으면 건너뜀, 없거나 같으면 통과',
    [tok('수수료는 시행령 별표 13에 따른다', N, '전파법'), tok('「방송법」 제9조에 따른 허가 및 시행령 별표 2', N, '전파법'), tok('「전파법」 제9조 및 그 시행령 별표 2', N, '전파법'), tok('「정보통신망」이라 한다. 시행령 별표 2', N, '전파법'),
     tok('「전파법」 제9조 및 시행령 별표 2', N, '전파법'), tok('방송법 제9조제2항 및 시행령 별표 2', N, '전파법'), tok('공무원임용령 시행규칙 별표 1', N, '전파법')],
    [false, false, true, false, true, false, false]);
  eq('annexParentTextOk ⓓ 약칭이어도 앞 60자 안 낫표 법령명이 다르면 건너뜀(같으면·없으면 통과), ⓐ 이름 앞이 「구·종전의」면 건너뜀, ⓒ·ⓕ 당해·상기·현행·…의',
    [tok('「방송법 시행령」(이하 "영"이라 한다) 제10조에 따른 영 별표 2', N, '전파법'), tok('「전파법 시행령」(이하 "영"이라 한다) 제117조에 따른 영 별표 19', N, '전파법'), tok('「방송법」(이하 "법"이라 한다) 제9조 및 법 시행령 별표 1', N, '전파법'),
     tok('구 전기통신사업법 시행령 별표 1', TBN, '전기통신사업법'), tok('종전의 전파법 시행령 별표 3', N, '전파법'), tok('당해 영 별표 3', N, '전파법'), tok('상기 법 시행령 별표 3', N, '전파법'),
     tok('현행 영 별표 3', N, '전파법'), tok('개정 전의 영 별표 3', N, '전파법'), tok('지방자치단체의 규칙 별표 1', N, '전파법'), tok('통신 영 별표 3', N, '전파법')],
    [false, true, false, false, false, false, false, false, false, false, true]);
  var spotN = function (text) { return RC.annexRefs([{ doc_name: N, article_no: '4조(x)', content: text }], true).filter(function (r) { return r.spot; }).length; };
  eq('annexSpotClean — 낱말이 줄에 걸려 잘린 「운⏎영 [별표 2]」·12자 창 첫 글자로 읽힌 「시험방법 + 공백 11자」는 풀 자리가 아님(급 거르기는 종전대로 건너뜀), 보통 꼴은 자리',
    [spotN('무선국 운\n영 [별표 2]에 따른다'), RC.annexWanted([{ doc_name: N, article_no: '4조(x)', content: '무선국 운\n영 [별표 2]에 따른다' }]).length, spotN('시험방법' + '           '.slice(0, 11) + '별표 1'), spotN('정원은 영 [별표19]에서 정한'), spotN('영 별표 3에 따른다')],
    [0, 0, 0, 1, 1]);
  eq('annexSpotSentence — 직전 「.」·줄바꿈 뒤부터 다음 「.」·줄바꿈 앞까지',
    (function () { var tx = '최상위급 1명을 지정한다.2. 동일한 시설자에 속하는 지구국의 정원은 영 [별표19]에서 정한 정원의 1/3로 한다.3. 선박국은'; var a = tx.indexOf('영 ['); return RC.annexSpotSentence(tx, a, tx.indexOf(']') + 1); })(),
    ' 동일한 시설자에 속하는 지구국의 정원은 영 [별표19]에서 정한 정원의 1/3로 한다');
  eq('annexParentTextOk ⓒ·ⓔ 「동 시행령·같은 시행규칙·그 시행령」도 지시 꼴 — 낫표 이름의 바탕이 같을 때만, 「이 시행령」은 건너뜀',
    [tok('「방송법」에 따른 허가는 동 시행령 별표 2', N, '전파법'), tok('동 시행령 별표 2', N, '전파법'), tok('「전파법」에 따른 대가는 같은 시행령 별표 3', N, '전파법'), tok('이 시행령 별표 2', N, '전파법'), tok('「방송법」 제9조 및 그 시행령 별표 2', N, '전파법')],
    [false, false, true, false, false]);
  eq('annexParentTextOk ⓕ 약칭이 아닌 꼴 — 이름의 끝(…에 관한 규칙·…을 위한 법)·다른/관계/종전의 법령은 건너뜀, 「구」로 끝나는 낱말(연구 영)은 아님',
    [tok('전기통신설비의 기술기준에 관한 규칙 별표 1', G, '전파법'), tok('피해구제를 위한 법 별표 1', N, '전파법'), tok('다른 법 별표 1', N, '전파법'), tok('관계 법 시행령 별표 2', N, '전파법'), tok('종전의 영 별표 3에 따른다', N, '전파법'),
     tok('구 영 별표 3', N, '전파법'), tok('기술 연구 영 별표 3', N, '전파법'), tok('과징금은 영 별표 6에 따른다', N, '전파법')],
    [false, false, false, false, false, false, true, true]);
  var mkR = function (deleg, docs, fail, hide) {
    var calls = [];
    return { calls: calls, r: {
      delegParents: function (f) { calls.push('D:' + f.join(',')); if (fail === 'deleg') return Promise.reject(new Error('x')); return Promise.resolve(deleg); },
      familyDocs: function (f) { calls.push('W:' + f.join(',')); if (fail === 'docs') return Promise.reject(new Error('x')); return Promise.resolve(docs.filter(function (d) { return f.indexOf(d.law_name) >= 0; })); },
      hiddenDocs: function (d) { calls.push('H:' + d.length); if (fail === 'hidden') return Promise.reject(new Error('x')); return Promise.resolve(hide || []); } } };
  };
  var dN = [{ parent_law: '전파법 시행령', child_law: '무선종사자 자격·정원 배치기준 등에 관한 고시' }, { parent_law: '전파법', child_law: '무선종사자 자격·정원 배치기준 등에 관한 고시' }];
  var wR = [{ law_name: '전파법 시행령', doc_name: Rold }, { law_name: '전파법 시행령', doc_name: R2 }, { law_name: '전파법', doc_name: L }];
  var spotsOf = function (chunks) { return RC.annexRefs(chunks, true).filter(function (r) { return r.spot; }); };
  var m1 = mkR(dN, wR);
  eq('resolveParentAnnexes 고시 → 위임 표 1번 + 감시 표 1번, 현행 문서가 둘이면 시행일 늦은 쪽', [(await RC.resolveParentAnnexes(spotsOf([c4]), m1.r)).map(function (x) { return x && x.doc_name; }), m1.calls],
    [[R2, R2], ['D:무선종사자 자격·정원 배치기준 등에 관한 고시', 'W:전파법 시행령', 'H:1']]);
  var m2 = mkR([], wR);
  eq('resolveParentAnnexes 시행규칙의 「영 별표」·시행령의 「법 별표」 → 이름으로(위임 표 조회 없음)', [(await RC.resolveParentAnnexes(spotsOf([{ doc_name: RU, article_no: '3조(x)', content: '영 별표 5와 법 별표 1' }, { doc_name: R, article_no: '9조(x)', content: '법 별표 1' }]), m2.r)).map(function (x) { return x && x.fam; }), m2.calls],
    [['전파법 시행령', '전파법', '전파법'], ['W:전파법 시행령,전파법', 'H:2']]);
  eq('resolveParentAnnexes 안 풂 — 부모 바탕이 둘·위임 행 없음·감시 표에 없음·감시 표 문서의 급이 다름(부모가 고시)·위임 조회 실패·감시 조회 실패·1,000행',
    [(await RC.resolveParentAnnexes(spotsOf([c4]), mkR(dN.concat([{ parent_law: '방송법 시행령', child_law: '무선종사자 자격·정원 배치기준 등에 관한 고시' }]), wR).r))[0],
     (await RC.resolveParentAnnexes(spotsOf([c4]), mkR([], wR).r))[0], (await RC.resolveParentAnnexes(spotsOf([c4]), mkR(dN, []).r))[0],
     (await RC.resolveParentAnnexes(spotsOf([c4]), mkR(dN, [{ law_name: '전파법 시행령', doc_name: '전파법 시행령(과학기술정보통신부고시)(제1호)(20260101)' }]).r))[0],
     (await RC.resolveParentAnnexes(spotsOf([c4]), mkR(dN, wR, 'deleg').r))[0], (await RC.resolveParentAnnexes(spotsOf([c4]), mkR(dN, wR, 'docs').r))[0],
     (await RC.resolveParentAnnexes(spotsOf([c4]), mkR(Array.from({ length: 1000 }, function () { return dN[0]; }), wR).r))[0]],
    [null, null, null, null, null, null, null]);
  var noHid = mkR(dN, wR).r; delete noHid.hiddenDocs;
  var eH = await RC.resolveParentAnnexes(spotsOf([c4]), mkR(dN, wR, 'hidden').r), eD = await RC.resolveParentAnnexes(spotsOf([c4]), mkR(dN, wR, 'deleg').r);
  eq('resolveParentAnnexes 비공개 문서(#331 숨긴 법령)는 안 풂 — 비공개 목록에 든 문서·비공개 조회 실패·hiddenDocs 없음, 실패한 갈래는 errs에',
    [(await RC.resolveParentAnnexes(spotsOf([c4]), mkR(dN, wR, null, [R2]).r))[0], (await RC.resolveParentAnnexes(spotsOf([c4]), mkR(dN, wR, null, [Rold]).r))[0].doc_name === R2, eH[0], eH.errs, (await RC.resolveParentAnnexes(spotsOf([c4]), noHid))[0], eD.errs,
     (await RC.resolveParentAnnexes(spotsOf([c4]), mkR(Array.from({ length: 1000 }, function () { return dN[0]; }), wR).r)).errs, (await RC.resolveParentAnnexes(spotsOf([c4]), mkR(dN, wR).r)).errs],
    [null, true, null, ['hidden'], null, ['deleg'], ['deleg_cap'], []]);
  eq('resolveParentAnnexes 다른 문서의 위임 행은 안 섞음(자식이 그 문서인 행만)·글이 다른 법령을 가리키는 자리만 안 풂(같은 문서의 다른 자리는 풂)',
    [(await RC.resolveParentAnnexes(spotsOf([c4]), mkR(dN.concat([{ parent_law: '방송법', child_law: '다른 고시' }]), wR).r))[0].fam,
     (await RC.resolveParentAnnexes(spotsOf([{ doc_name: N, article_no: '5조(x)', content: '방송법 시행령 별표 2에 따른 방송국과 영 별표 19' }]), mkR(dN, wR).r)).map(function (x) { return x && x.fam; })],
    ['전파법 시행령', [null, '전파법 시행령']]);
  eq('annexViaNote — 근거 문서·조·낱말·번호·상위 법령(조 번호가 없으면 문서만)', [RC.annexViaNote({ doc_name: N, article_no: '4조(자격별 정원의 경감)', word: '영', no: '19' }, R2), RC.annexViaNote({ doc_name: N, article_no: '', word: '시행령', no: '1의2' }, R2)],
    ['※ 이 별표는 「무선종사자 자격·정원 배치기준 등에 관한 고시」 제4조의 「영 별표 19」가 가리킨 전파법 시행령의 별표입니다.', '※ 이 별표는 「무선종사자 자격·정원 배치기준 등에 관한 고시」의 「시행령 별표 1의2」가 가리킨 전파법 시행령의 별표입니다.']);
  // fetchAnnexUnits — 스위치·순서·상한
  var hasP = {}; hasP[R2 + '|19'] = mkRows('19', 1); hasP[R2 + '|22'] = mkRows('22', 3); hasP[N + '|1'] = mkRows('1', 2); hasP[N + '|2'] = mkRows('2', 2); hasP[R2 + '|3'] = mkRows('3', 3);
  var runP = async function (chunks, asked, res) {
    var calls = [];
    var units = await RC.fetchAnnexUnits(chunks, asked, function (d, no) { calls.push(d.split('(')[0] + '|' + no); var r = hasP[d + '|' + no]; return Promise.resolve(r ? r.slice().reverse() : []); }, '정원 경감', res);
    return { units: units, calls: calls };
  };
  var m3 = mkR(dN, wR), p0 = await runP([c4], null, m3.r);
  eq('fetchAnnexUnits parentAnnex 끔(기본) — 조회 함수를 줘도 종전 그대로(자기 별표 1·2), 위임·감시 조회 0, via·parentInfo 없음',
    [p0.calls, p0.units.map(function (u) { return u.no + ':' + ('via' in u); }), m3.calls, 'parentInfo' in p0.units], [[NF + '|1', NF + '|2'], ['1:false', '2:false'], [], false]);
  set({ parentAnnex: true });
  var p1 = await runP([c4], null, mkR(dN, wR).r);
  eq('fetchAnnexUnits parentAnnex 켬 — 고시 제4조의 「영 [별표19]」·「영 [별표22]」가 인용 자리 순으로 전파법 시행령 별표 19·22(재현 사례), 자기 별표 1·2는 뒤라 2칸 밖',
    [p1.calls, p1.units.map(function (u) { return [u.doc_name === R2, u.no, u.asked, u.whole, u.via.word, u.via.doc_name === N, u.via.article_no.slice(0, 2), u.picked.length]; }), p1.units.parentInfo],
    [['전파법 시행령|19', '전파법 시행령|22'], [[true, '19', false, false, '영', true, '4조', 1], [true, '22', false, false, '영', true, '4조', 3]],
     { spots: 2, gated: 0, resolved: 2, merged: 0, loaded: 2, items: ['전파법 시행령|19←무선종사자 자격·정원 배치기준 등에 관한 고시 4조', '전파법 시행령|22←무선종사자 자격·정원 배치기준 등에 관한 고시 4조'], error: null }]);
  var p2 = await runP([c4], null, null), p2b = await runP([c4], null, { delegParents: function () { return Promise.resolve(dN); } });
  eq('fetchAnnexUnits parentAnnex 켬인데 조회 함수가 없거나 familyDocs가 없음 = 종전(사내 이식 전·/law)', [p2.units.map(function (u) { return u.no; }), p2b.units.map(function (u) { return u.no; }), 'parentInfo' in p2.units, (await runP([c4], null, noHid)).units.map(function (u) { return u.no; })], [['1', '2'], ['1', '2'], false, ['1', '2']]);
  var p3 = await runP([c4], null, mkR([], wR).r);
  eq('fetchAnnexUnits parentAnnex — 안 풀리면 지금처럼 건너뜀(자기 별표 1·2), 풀리지 않은 인용은 조회 횟수에 안 셈', [p3.calls, p3.units.map(function (u) { return u.no; }), p3.units.parentInfo], [[NF + '|1', NF + '|2'], ['1', '2'], { spots: 2, gated: 0, resolved: 0, merged: 0, loaded: 0, items: [], error: null }]);
  var cOwnFirst = { doc_name: N, article_no: '3조(자격·정원 배치기준)', content: '배치기준은 [별표1]과 같다.' };
  var p4 = await runP([cOwnFirst, c4], null, mkR(dN, wR).r);
  eq('fetchAnnexUnits parentAnnex — 순서는 근거 순위 → 글 안 위치(앞 근거의 자기 별표 1 먼저, 그다음 제4조의 영 별표 19)', p4.units.map(function (u) { return u.doc_name.split('(')[0] + '|' + u.no; }), [NF + '|1', '전파법 시행령|19']);
  var cR = { doc_name: R2, article_no: '117조(x)', content: '정원은 별표 19와 같다.' };
  var p5 = await runP([cR, c4], null, mkR(dN, wR).r);
  eq('fetchAnnexUnits parentAnnex — 같은 별표가 시행령 자기 인용으로 먼저 있으면 하나만(앞자리, via 없음)', p5.units.map(function (u) { return [u.no, !!u.via]; }), [['19', false], ['22', true]]);
  var cR22 = { doc_name: R2, article_no: '118조(x)', content: '정원은 별표 22와 같다.' };
  var p5b = await runP([c4, cR22], null, mkR(dN, wR).r);
  eq('fetchAnnexUnits parentAnnex — 그 법령 자신의 조문이 **뒤에서** 같은 별표를 가리키면 자리는 풀린 인용의 앞자리, 표시(via·안내 줄)는 없음(merged 1): 19(풀림·표시) → 22(표시 없음)',
    [p5b.calls, p5b.units.map(function (u) { return [u.doc_name.split('(')[0], u.no, !!u.via]; }), p5b.units.parentInfo.merged, p5b.units.parentInfo.loaded], [['전파법 시행령|19', '전파법 시행령|22'], [['전파법 시행령', '19', true], ['전파법 시행령', '22', false]], 1, 1]);
  set({ parentAnnex: true, parentTop: 1 });
  var p5c = await runP([cOwnFirst, c4], null, mkR(dN, wR).r), p5d = await runP([c4, cOwnFirst], null, mkR(dN, wR).r);
  eq('fetchAnnexUnits parentTop 1 — 근거 목록 첫 조각의 인용만 푼다(둘째 조각의 「영 별표」는 문턱에 걸림 → 자기 별표 1·2), 첫 조각이면 풂',
    [p5c.units.map(function (u) { return u.no; }), p5c.units.parentInfo.gated, p5d.units.map(function (u) { return u.no; }), p5d.units.parentInfo.gated], [['1', '2'], 2, ['19', '22'], 0]);
  set({ parentAnnex: true, parentMinHits: 2 });
  var cK = { doc_name: N, article_no: '4조(x)', content: '지구국의 무선종사자 정원은 영 [별표19]의 기준에서 경감한다. 방송국은 영 [별표22]에 따른다. 그 밖의 무선국은 [별표1] 및 [별표2]와 같다.' };
  var runQ = async function (q) { var m = mkR(dN, wR); var u = await RC.fetchAnnexUnits([cK], null, function (d, no) { var r = hasP[d + '|' + no]; return Promise.resolve(r || []); }, q, m.r); return [u.map(function (y) { return y.no; }), u.parentInfo ? u.parentInfo.gated : null, m.calls.length]; };
  eq('fetchAnnexUnits parentMinHits 2 — 인용 문장에 질문 키워드 min(2, 키워드 수)개: 지구국·정원 질문은 별표 19만(22 문장엔 정원뿐) → 19 + 자기 1, 무관한 질문·키워드 없는 질문은 안 풂(조회 0)',
    [await runQ('지구국 무선종사자 정원'), await runQ('회계분리 의무 근거'), await runQ('알려줘')], [[['19', '1'], 1, 3], [['1', '2'], 2, 0], [['1', '2'], 2, 0]]);
  set({ parentAnnex: true, parentMinHits: 2, parentHitUnit: 'chunk' });
  eq('fetchAnnexUnits parentHitUnit chunk — 조각 전체에서 센다(같은 조각의 두 인용이 함께 통과), 무관한 질문은 여전히 안 풂', [await runQ('지구국 무선종사자 정원'), await runQ('회계분리 의무 근거')], [[['19', '22'], 0, 3], [['1', '2'], 2, 0]]);
  set({ parentAnnex: true });
  var p6 = await runP([c4], [{ doc_name: R2, no: '3' }], mkR(dN, wR).r);
  eq('fetchAnnexUnits parentAnnex — 질문이 지목한 별표(#335)가 여전히 첫 자리', p6.units.map(function (u) { return [u.no, u.asked, !!u.via]; }), [['3', true, false], ['19', false, true]]);
  var hasKeep = hasP[R2 + '|19']; delete hasP[R2 + '|19'];
  var p7 = await runP([c4], null, mkR(dN, wR).r);
  eq('fetchAnnexUnits parentAnnex — 상위 법령에 그 번호 별표 조각이 없으면 다른 빈 별표처럼 건너뜀(maxTries 안에서 셈)', [p7.calls, p7.units.map(function (u) { return u.no; }), p7.units.parentInfo.loaded], [['전파법 시행령|19', '전파법 시행령|22', NF + '|1'], ['22', '1'], 1]);
  hasP[R2 + '|19'] = hasKeep;
  var many = { doc_name: N, article_no: '9조(x)', content: '영 별표 31, 영 별표 32, 영 별표 33, 영 별표 34, 영 별표 35, 영 별표 36, 영 별표 19' };
  var p8 = await runP([many], null, mkR(dN, wR).r);
  eq('fetchAnnexUnits parentAnnex — 조회는 여전히 maxTries(6)개까지(상위 별표 후보도 한 번씩 셈)', [p8.calls.length, p8.units.length, p8.units.parentInfo], [6, 0, { spots: 7, gated: 0, resolved: 7, merged: 0, loaded: 0, items: [], error: null }]);
  set({ parentAnnex: true, whole: true });
  var hasW = {}; hasW[R2 + '|17'] = mkRows('17', 15);
  var runW = async function (chunks) { return RC.fetchAnnexUnits(chunks, null, function (d, no) { return Promise.resolve(hasW[d + '|' + no] || []); }, '종사범위', mkR(dN, wR).r); };
  var w1 = await runW([{ doc_name: N, article_no: '5조(x)', content: '종사범위는 영 별표 17과 같다.' }]);
  var w1b = await RC.fetchAnnexWhole({ rag: [{ doc_name: R2, article_no: '115조(x)', content: '종사범위는 별표 17과 같다.' }] }, w1, null, function () { return Promise.resolve([]); });
  eq('fetchAnnexUnits parentAnnex + whole — 상위 법령 별표는 통째 대상이 아님(6조각)', [w1.map(function (u) { return [u.no, u.whole, u.picked.length, !!u.via]; }), w1b.whole, w1b.units === w1], [[['17', false, 6, true]], null, true]);
  set({ parentAnnex: true, gradeGuard: false });
  var p9 = await runP([c4], null, mkR(dN, wR).r);
  eq('fetchAnnexUnits parentAnnex는 gradeGuard가 켜져 있을 때만 — 끄면 종전(#343 이전) 그대로', [p9.units.map(function (u) { return u.no; }), 'parentInfo' in p9.units], [['1', '2'], false]);
  set();
  eq('ANNEX_OPTS 시험 뒤 기본값으로 되돌림', JSON.parse(JSON.stringify(RC.ANNEX_OPTS)), keep);
})();

// ── L8 경과조치 따라가기(#290, 판정 §13-2) — 실DB 조각 31603·31606·31596·31598 꼴 ──
var addendumTests = (async function () {
  // 발동 A — 질문 시점·전환 낱말(조회 전에 본다)
  eq('L8 발동 A: n02(9c07d80f) 걸림', RC.addendumWanted('전송자격인증제가 도입되었으나 재판매사들이 아직까지 전송자격인증을 신청하지 못하고 있는데 어떠한 문제가 발생할수 있나'), true);
  eq('L8 발동 A: 「변경신고」·「시행령」·「통신설비」(신설)·「기한」은 안 걸림',
     [RC.addendumWanted('무선국 변경신고 금액은 얼마야?'), RC.addendumWanted('전파법 시행령 조항 찾아줘'), RC.addendumWanted('전기통신설비는 아무나 제공받을 수 있나?'),
      RC.addendumWanted('주파수 재할당 신청 절차와 법정 기한을 알려줘'), RC.addendumWanted('전파법 시행규칙 개정안')],
     [false, false, false, false, true]);
  var dev = JSON.parse(fs.readFileSync(path.join(ROOT, 'tests', 'fixtures', 'rag_regression_set.json'), 'utf8')).questions;
  eq('L8 발동 A: 개발 20문항은 하나도 안 걸림(무해 확인 조건)', dev.filter(function (q) { return RC.addendumWanted(q.question); }).map(function (q) { return q.id; }), []);
  // 참조 읽기 — 한 문장의 「개정규정」 앞 조 전부, 범위, 남의 법·옛 번호 제외
  var refKeys = function (t) { return RC.addendumRefs(t).map(function (r) { return r.lo.join('.') + (r.hi.join('.') !== r.lo.join('.') ? '~' + r.hi.join('.') : ''); }); };
  eq('L8 참조: 「…」 남의 법 제외, 「제22조제2항의 개정규정」·「제22조의11의 개정규정」',
     refKeys('제2조(전송자격인증에 관한 경과조치) 이 법 시행 당시 종전의 규정에 따라 제2조제14호나목에 따른 사업을 등록하고, 「정보통신망 이용촉진 및 정보보호 등에 관한 법률」 제50조의4제4항에 따라 인증을 받은 자는 제22조제2항의 개정규정에 따라 등록한 것으로 본다. 다만, 이 법 시행 이후 6개월 이내에 제22조의11의 개정규정에 따른 전송자격인증을 받아야 한다.'),
     ['2.0', '22.0', '22.11']);
  eq('L8 참조: 나열 전부·범위·「개정규정」 뒤 조는 아님·옛 번호 제외',
     [refKeys('제10조, 제18조 및 제104조의 개정규정은 이 법 시행 이후 적용한다.'), refKeys('제8조부터 제10조까지의 개정규정은 같다.'),
      refKeys('제51조의2의 개정규정은 이 법 시행 이후 위원회가 제51조제5항에 따라 명하는 경우부터 적용한다.'), refKeys('종전의 제17조제1항에 따라 승인을 신청한 자는 제17조제1항의 개정규정에 따른다.'),
      refKeys('이 고시는 제5조의 규정에 따른다.')],
     [['10.0', '18.0', '104.0'], ['8.0~10.0'], ['51.2'], ['17.0'], []]);
  // #290-보론 D5 — 「까지의 규정」 닻(닻 자리 「규정」 앞이라 범위로 읽힘) + 「종전의」가 나열 머리면 나열 전부 옛 번호
  eq('L8 참조: 「까지의 규정」 닻 → 범위(55321·55322·국가회계법 시행령), 「종전의」 나열 전부 제외(전자서명법 부칙 제17354호 제5조)',
     [refKeys('제2조(관리기준 이행에 대한 경과조치) 주요 집적정보통신시설 사업자등은 2024년도 기본계획 수립 시의 중요통신시설에 대하여 제8조부터 제10조까지의 규정을 다음 표의 기간까지 이행하여야 한다.'),
      refKeys('제2조(적용례) 제3조부터 제5조까지의 규정은 2009회계연도 결산부터 적용한다.'),
      refKeys('③ 제1항 및 제2항을 위반하는 경우에 대해서는 종전의 제11조부터 제14조까지, 제29조 및 제31조부터 제34조까지의 규정에 따른다.'),
      refKeys('종전의 제5조에 따라 받은 허가는 제6조의 개정규정에 따른 허가로 본다.'),
      refKeys('이 고시는 제5조의 규정에 따른다.')],
     [['8.0~10.0'], ['3.0~5.0'], [], ['6.0'], []]);
  // #290-보론 D10 — 앞말 「부칙(제N호)」·「일부개정법률/령」의 조는 본칙 조가 아니다(★ 전기통신사업법 시행령 부칙 제36281호 제4조 → 본칙 제2조로 읽혔다)
  eq('L8 참조: 「…일부개정법률 부칙 제2조」·「법 부칙 제11조」·「일부개정령 제3조」·「부칙(제2024-20호) 제2조」 제외, 나열 꼬리도',
     [refKeys('제4조(등록 요건에 관한 적용례) 법률 제20792호 전기통신사업법 일부개정법률 부칙 제2조 본문에 따라 특수한 유형의 부가통신역무를 제공하는 사업을 등록한 것으로 보는 자로서 이 영 시행 당시 같은 조 단서에 따라 6개월 이내에 등록하지 못한 자는 이 영 시행 이후 6개월 이내에 별표 3 제2호의 개정규정에 따른 등록 요건을 갖추어 등록해야 한다.'),
      refKeys('⑤ 이 영 시행 당시 법 부칙 제11조에 따라 과업심의위원회로 보는 종전의 과업변경심의위원회 중 제45조제2항 후단의 개정규정을 충족하지 못한 경우'),
      refKeys('대통령령 제33000호 ○○법 시행령 일부개정령 제3조에 따른 자는 제7조의 개정규정에 따른다.'),
      refKeys('부칙(제2024-20호) 제2조 및 제3조에도 불구하고 제9조의 개정규정을 적용한다.')],
     [[], ['45.0'], ['7.0'], ['9.0']]);
  // #290-보론 D3 — 하려는 행위 말투(「변경하려면·폐지하려는」)는 안 걸리고 「변경된·폐지된」은 걸림
  eq('L8 발동 A: 「변경하려면」·「폐지하려는」·「변경하려는」 비적중, 「변경된」·「폐지된」·「변경 전」 적중',
     [RC.addendumWanted('기간통신사업 등록을 변경하려면 어떻게 해야 하나'), RC.addendumWanted('무선국을 폐지하려는 경우 신고 절차는?'),
      RC.addendumWanted('이용약관을 변경하려는 경우 신고해야 하나'), RC.addendumWanted('변경된 등록 기준은?'), RC.addendumWanted('폐지된 제도의 근거는?'),
      RC.addendumWanted('변경 전 허가는 유효한가')],
     [false, false, false, true, true, true]);
  // #290-보론 D2 — 타법개정 부칙 단위(「부칙(이름)」 + 이름 ≠ 호스트 법령군)
  eq('L8 타법개정 부칙 단위 판별 — 이름 다르면 타법, 번호 괄호·꺾쇠·같은 이름은 자기 부칙',
     [RC.addendumForeign('부칙(소상공인 경제회복 지원을 위한 61개 법령의 일부개정에 관한 대통령령) <제33434호,2023.4.25>\n제1조(시행일)', '위치정보의 보호 및 이용 등에 관한 법률 시행령'),
      RC.addendumForeign('부칙(제2024-20호)\n제1조(시행일)', '주요통신사업자의 통신시설 등급 지정 및 관리 기준'),
      RC.addendumForeign('부칙 <제20792호,2025.3.18>\n제1조(시행일)', '전기통신사업법'),
      RC.addendumForeign('부칙(전기통신사업법) <제20792호>', '전기통신사업법')],
     [true, false, false, false]);
  // #290-보론 D4 — 관련성 문턱 키워드: 발동 낱말·제목 불용어(관련)·「시행령」류 뺌
  eq('L8 관련성 키워드 — 발동 낱말(도입·아직·바뀐)·관련·시행령 뺌, 다 빠지면 빈 목록(문턱 없음)',
     [RC.addendumKeywords('전송자격인증제가 도입되었으나 재판매사들이 아직까지 전송자격인증을 신청하지 못하고 있는데 어떠한 문제가 발생할수 있나'),
      RC.addendumKeywords('알뜰폰 전파사용료 감면 관련 전파법 시행령 개정 이력 찾아줘'), RC.addendumKeywords('언제 바뀌었나?')],
     [['신청하지', '전송자격인증제', '재판매사들'], ['전파사용료', '전파법', '알뜰폰', '감면'], []]);
  var TEL = '전기통신사업법(법률)(제21503호)(20261001)';
  var rows = [   // 31603·31606은 실DB 조각 글 그대로(10-07)
    { id: 31603, doc_name: TEL, article_no: '부칙 제20792호(20250318)', chunk_index: 251, content: '부칙 <제20792호,2025.3.18>\n제1조(시행일) 이 법은 공포 후 6개월이 경과한 날부터 시행한다.\n제2조(전송자격인증에 관한 경과조치) 이 법 시행 당시 종전의 규정에 따라 제2조제14호나목에 따른 특수한 유형의 부가통신역무를 제공하는 사업을 등록하고, 「정보통신망 이용촉진 및 정보보호 등에 관한 법률」 제50조의4제4항에 따라 사업자가 자율적으로 시행한 전송자격인증제에 따라 인증을 받은 자는 제22조제2항의 개정규정에 따라 등록한 것으로 본다. 다만, 이 법 시행 이후 6개월 이내에 제22조의11의 개정규정에 따른 전송자격인증을 받고 제22조제2항의 개정규정에 따라 등록하여야 한다.' },
    { id: 31606, doc_name: TEL, article_no: '부칙 제20151호(20240130)', chunk_index: 254, content: '부칙 <제20151호,2024.1.30>\n제1조(시행일) 이 법은 공포 후 6개월이 경과한 날부터 시행한다.\n제2조(신설되는 금지행위에 관한 경과조치) 이 법 시행 당시 이미 체결된 전기통신서비스 이용계약에 대해서는 이용계약의 약정기간 동안 제50조제1항제5호의3의 개정규정을 적용하지 아니한다.' },
    { id: 31596, doc_name: TEL, article_no: '부칙 제21652호(20260519)', chunk_index: 244, content: '부칙 <제21652호,2026.5.19>\n제1조(시행일) 이 법은 공포 후 6개월이 경과한 날부터 시행한다.\n제2조(최대주주 변경 등에 관한 적용례) 제10조, 제18조 및 제104조의 개정규정은 이 법 시행 이후 최초로 최대주주가 변경된 경우부터 적용한다.' },
    { id: 31598, doc_name: TEL, article_no: '부칙 제21503호(20260331)', chunk_index: 246, content: '부칙(전기통신금융사기 피해 방지 및 피해자산 환급에 관한 특별법) <제21503호,2026.3.31>\n제1조(시행일) 이 법은 공포 후 6개월이 경과한 날부터 시행한다.\n제7조(다른 법률의 개정) ⑥ 전기통신사업법 일부를 다음과 같이 개정한다. 제22조제2항 중 「…」을 「…」으로 한다.' },
  ];
  var calls = [];
  var fetchers = {
    delegations: function () { return Promise.resolve([]); }, familyArticle: function () { return Promise.resolve([]); }, docArticles: function () { return Promise.resolve([]); },
    addendaRows: function (docs) { calls.push('add:' + docs.join('/')); return Promise.resolve(rows); },
  };
  var lists = { extra: [{ id: 1, doc_name: TEL, article_no: '22조(부가통신사업의 신고 등)', content: '제22조' }, { id: 2, doc_name: TEL, article_no: '2조(정의)', content: '제2조(정의)' }],
    spill: [], rag: [{ id: 3, doc_name: TEL, article_no: '22조의11(전송자격인증)', content: '제22조의11' }, { id: 4, doc_name: TEL, article_no: '50조(금지행위)', content: '제50조' }] };
  var Q = '전송자격인증제가 도입되었으나 재판매사들이 아직까지 인증을 신청하지 못하면 어떤 문제가 있나';
  var QB = '전송자격인증제 도입 전에 체결된 이용계약은 아직 유효한가';   // 두 부칙 모두와 겹치는 질문(전송자격인증제·이용계약)
  var none = await RC.fetchAddOns(lists, fetchers, { question: '전송자격인증을 받지 못하면 어떤 문제가 있나' });
  eq('L8 발동 A 안 걸리면 부칙 조회 0회·칸 없음', [calls.length, none.items.filter(function (x) { return x.sec === 'addendum'; }).length, none.addendum], [0, 0, 0]);
  var r = await RC.fetchAddOns(lists, fetchers, { question: QB, budget: 10 });
  eq('L8 조회는 근거 문서 한 번(정의 조문만 든 문서도 근거 문서 목록엔 본래 근거로)', calls, ['add:' + TEL]);
  eq('L8 항목 — 공포일 최근순(2025 → 2024), 근거 안 가리킨 적용례(제10·18·104조)·「다른 법률의 개정」은 빠짐, 예산 12,000자 밖 따로 몫',
     [r.items.map(function (x) { return x.sec + ':' + x.key; }), r.addendum, r.ids], [['addendum:부칙제20792호제2조', 'addendum:부칙제20151호제2조'], 2, [31603, 31606]]);
  ok('L8 구간 머리말(부칙 시행일 ≠ 법 시행일)·항목 머리(현행 시행일 직접·공포일·가리킨 근거)·그 조만',
     r.text.indexOf('[경과조치·적용례 — 위 자료의 조문을 가리키는 부칙 조문]') >= 0 && r.text.indexOf('그 개정분의 시행 시점') >= 0 &&
     r.text.indexOf('[경과조치 1] 전기통신사업법(현행 시행일 2026-10-01) 부칙 제20792호(공포 2025.3.18) 제2조(전송자격인증에 관한 경과조치) — 위 전기통신사업법 제22조·제22조의11에 관한 부칙 조문\n제2조(전송자격인증에 관한 경과조치)') >= 0 &&
     r.text.indexOf('[경과조치 2] 전기통신사업법(현행 시행일 2026-10-01) 부칙 제20151호(공포 2024.1.30) 제2조(신설되는 금지행위에 관한 경과조치) — 위 전기통신사업법 제50조에 관한 부칙 조문') >= 0 &&
     r.text.indexOf('제1조(시행일)') === -1, r.text);
  eq('L8 판정기용 조각 — 단위 article_no + 그 조 글', r.chunks.filter(function (c) { return c._addon === 'addendum'; }).map(function (c) { return [c.id, c.article_no, c.content.slice(0, 6)]; }),
     [[31603, '부칙 제20792호(20250318)', '제2조(전송'], [31606, '부칙 제20151호(20240130)', '제2조(신설']]);
  // 자료에 이미 든 부칙 단위는 빼고, 정의 조문은 근거가 아니다
  var r2 = await RC.fetchAddOns({ extra: lists.extra.concat([{ id: 31603, doc_name: TEL, article_no: '부칙 제20792호(20250318)', content: 'x' }]), rag: lists.rag }, fetchers, { question: QB });
  eq('L8 자료에 이미 든 같은 부칙 단위는 다시 싣지 않음', r2.items.filter(function (x) { return x.sec === 'addendum'; }).map(function (x) { return x.key; }), ['부칙제20151호제2조']);
  // #290-보론 D4 — 관련성 문턱: 부칙 조 본문(머리 뺌)에 질문 키워드가 하나는 들어야(통과·차단), 키워드가 다 빠지면 문턱 없음(fail-open)
  var keys = function (x) { return x.items.filter(function (i) { return i.sec === 'addendum'; }).map(function (i) { return i.key; }); };
  var rq = await RC.fetchAddOns(lists, fetchers, { question: Q });
  var rf = await RC.fetchAddOns(lists, fetchers, { question: '언제 바뀌었나?' });
  var rh = await RC.fetchAddOns(lists, fetchers, { question: '금지행위 규정이 도입되었나?' });   // 「금지행위」는 31606 머리 「제2조(신설되는 금지행위에 관한 경과조치)」에만 있다
  eq('L8 관련성 문턱 — 통과(전송자격인증제)·차단(이용계약 부칙)·fail-open(키워드 없음)·머리 글자는 안 셈',
     [keys(rq), keys(rf), keys(rh)], [['부칙제20792호제2조'], ['부칙제20792호제2조', '부칙제20151호제2조'], []]);
  // #290-보론 D2 — 타법개정 부칙 단위의 적용례는 개정령 자신의 조(「제1조부터 제61조까지」)라 근거 제5조를 가리킨 것으로 보지 않는다
  var LOC = '위치정보의 보호 및 이용 등에 관한 법률 시행령(대통령령)(제36084호)(20260210)';
  var locRows = [{ id: 7001, doc_name: LOC, article_no: '부칙 제33434호(20230425)', chunk_index: 90, content: '부칙(소상공인 경제회복 지원을 위한 61개 법령의 일부개정에 관한 대통령령) <제33434호,2023.4.25>\n제1조(시행일) 이 영은 공포한 날부터 시행한다.\n제2조(행정처분ㆍ과징금 또는 과태료에 관한 적용례) 제1조부터 제61조까지의 개정규정은 이 영 시행 전의 위반행위에 대하여 이 영 시행 이후 행정처분을 하거나 과징금 또는 과태료 부과처분을 하는 경우에도 적용한다.' }];
  var rl = await RC.fetchAddOns({ extra: [{ id: 7000, doc_name: LOC, article_no: '5조(위치정보사업의 허가 등)', content: '제5조' }] },
    { delegations: fetchers.delegations, familyArticle: fetchers.familyArticle, docArticles: fetchers.docArticles, addendaRows: function () { return Promise.resolve(locRows); } },
    { question: '위치정보사업 과태료 적용례가 바뀌었나' });
  eq('L8 타법개정 부칙 단위는 후보에서 뺌(위치정보법 시행령 부칙 제33434호 → 제5조)', rl.addendum, 0);
  var r3 = await RC.fetchAddOns({ extra: [{ id: 2, doc_name: TEL, article_no: '2조(정의)', content: '제2조(정의)' }] }, fetchers, { question: Q });
  eq('L8 정의·목적 조문은 근거가 아님(제2조를 가리키는 부칙이 있어도)', [r3.addendum, calls[calls.length - 1]], [0, 'add:' + TEL]);
  var r4 = await RC.fetchAddOns(lists, { delegations: fetchers.delegations, familyArticle: fetchers.familyArticle, docArticles: fetchers.docArticles }, { question: Q });
  eq('L8 addendaRows 공급이 없으면 칸 없음(사내판 shim 전 그대로 돈다)', r4.addendum, 0);
  var r5 = await RC.fetchAddOns(lists, { delegations: fetchers.delegations, familyArticle: fetchers.familyArticle, docArticles: fetchers.docArticles, addendaRows: function () { return Promise.reject(new Error('x')); } }, { question: Q });
  eq('L8 조회 실패 → 칸 없음(나머지는 그대로)', r5.addendum, 0);
  // 상한 — 최대 3조·1,500자(머리 포함), 한 조가 넘치면 잘라 「(이하 생략)」
  var long = [{ doc_name: TEL, article_no: '부칙 제1호(20200101)', unit: '부칙제1호', date: '20200101', art: '2조', title: '경과조치', text: '가'.repeat(3000), bases: ['22조'], ids: [9], fam: '전기통신사업법' }];
  var pk = RC.pickAddenda(long);
  ok('L8 한 조가 1,500자를 넘으면 잘라 「(이하 생략)」·머리 포함 1,500자 안', pk.length === 1 && /\(이하 생략\)$/.test(pk[0].content) && RC.addendumHead(pk[0], 0).length + pk[0].content.length + 20 <= 1500, pk[0] && pk[0].content.length);
  var many = [1, 2, 3, 4].map(function (i) { return { doc_name: TEL, article_no: '부칙 제' + i + '호(2020010' + i + ')', unit: '부칙제' + i + '호', date: '2020010' + i, art: '2조', title: '경과조치', text: '나'.repeat(100), bases: ['22조'], ids: [i], fam: '전기통신사업법' }; });
  eq('L8 최대 3조', RC.pickAddenda(many).length, 3);
  eq('L8 끄기 — ADDENDUM_OPTS.on=false면 발동 없음', (function () { RC.ADDENDUM_OPTS.on = false; var w = RC.addendumWanted(Q); RC.ADDENDUM_OPTS.on = true; return w; })(), false);
  // trimAddOns — 경과조치를 가장 먼저 덜어 냄
  var t = RC.trimAddOns(r, 0, r.text.length - 10);
  eq('trimAddOns 경과조치부터 덜어 냄(집행 칸이 없을 때)', [t.items.filter(function (x) { return x.sec === 'addendum'; }).length, t.trimmed, t.addendum], [1, 1, 1]);
  // 집행 조문 칸(#337)이 있으면 그것이 경과조치보다 먼저 덜린다(운영자 결정 ① 11-03 — 지침 #290 줄 단서)
  var enf = { sec: 'enforce', via: 'c1', fam: '전기통신사업법', key: '52조', seed: { fam: '전기통신사업법', key: '50조' }, doc_name: TEL, article_no: '52조(금지행위에 대한 조치)', content: '다'.repeat(300), ids: [31497] };
  var P = Object.assign({}, r.parts, { enforce: [enf] });
  var withE = RC.buildAddOnContext(P.deleg, P.neighbor, P.xref, P.annex, P.addendum, P.apply, P.enforce);
  var noE = RC.buildAddOnContext(P.deleg, P.neighbor, P.xref, P.annex, P.addendum, P.apply);
  var te1 = RC.trimAddOns({ text: withE, parts: P }, 0, withE.length - 10);
  var te2 = RC.trimAddOns({ text: withE, parts: P }, 0, noE.length - 10);
  eq('trimAddOns 집행 → 경과조치 순으로 덜어 냄(#337)', [[te1.enforce, te1.addendum, te1.trimmed], [te2.enforce, te2.addendum, te2.trimmed]], [[0, 2, 1], [0, 1, 2]]);
  ok('집행 칸은 덧붙이기 글 맨 뒤 — 앞 글 바이트 그대로', withE.indexOf(noE) === 0 && withE.length > noE.length);
})();

// ── 집행 조문 따라가기(#337) — 판정 local_docs/시정조치대응_261102/판정_52조빈틈.md D2~D7 ──
var enforceTests = (async function () {
  var fx = JSON.parse(fs.readFileSync(path.join(ROOT, 'tests', 'fixtures', 'enforce_rule_cases.json'), 'utf8'));
  fx.cases.forEach(function (c) { eq('enforceTargets R″ — ' + c.label, RC.enforceTargets(c.content), c.want); });
  eq('ENFORCE_OPTS 고정값(D6)', RC.ENFORCE_OPTS, { on: true, c1: false, rowFallback: true, max: 3, maxSeeds: 20, chunksPerArticle: 2, charsPerArticle: 0, maxChars: 5000, maxRefs: 8 });
  eq('ENFORCE_ROWS 고정 행 하나(D4) — 업무처리규정 → 52조·51조의3', RC.ENFORCE_ROWS.map(function (r) { return [r.notice, r.law, r.targets.map(function (t) { return t.to + '<' + t.from.join(','); })]; }),
    [['방송통신사업 금지행위 등에 대한 업무처리규정', '전기통신사업법', ['52조<50조', '51조의3<32조의12,32조의13,32조의14,32조의15']]]);
  var c51 = fx.cases.filter(function (c) { return /51조의3/.test(c.label); })[0].content;
  eq('enforceTargets 인용 상한 — maxRefs 3이면 51조의3②(인용 4개)를 버림(되돌리지 말 것)', RC.enforceTargets(c51, { maxRefs: 3 }), ['32조의11', '32조의15']);
  // lawsNamedIn — 근거 문서군 + 약칭 표 + 「…법」 어간(판정 §4-3의 6사례)
  var MANG = '정보통신망 이용촉진 및 정보보호 등에 관한 법률', CLOUD = '클라우드컴퓨팅 발전 및 이용자 보호에 관한 법률', TELF = '전기통신사업법';
  var NOT = '방송통신사업 금지행위 등에 대한 업무처리규정';
  var fams = [TELF, TELF + ' 시행령', NOT, MANG, CLOUD, '전기사업법', '전기통신사업 회계분리기준'];
  eq('lawsNamedIn — 망법·클라우드법·사례 질문·행 법령 자신·전기사업법·기관명만',
    [RC.lawsNamedIn('정보통신망법 위반에 대한 방통위 시정명령', fams), RC.lawsNamedIn('클라우드컴퓨팅법에서 이용자 보호 의무 위반 시 시정 조치', fams),
     RC.lawsNamedIn('방미통위 시정조치 시 과기정통부 협의 조항', fams), RC.lawsNamedIn('전기통신사업법 시행령 금지행위', fams),
     RC.lawsNamedIn('전기사업법 금지행위 시정명령 절차', fams), RC.lawsNamedIn('공정위가 이통사에 시정조치', fams)],
    [[MANG], [CLOUD], [], [TELF, TELF + ' 시행령'], ['전기사업법'], []]);
  eq('lawsNamedIn 약칭은 낱말 머리에서만(「재난안전통신망법」의 「망법」은 아님)·근거에 없는 약칭은 대상 글', [RC.lawsNamedIn('재난안전통신망법 시정명령', [TELF]), RC.lawsNamedIn('위치정보법 위반 시정명령', [TELF])],
    [[], ['위치정보의 보호']]);
  // enforceRowTargets — (a) / (b) 폴백 / 지목 차단 / 이미 있음 / rowFallback 끔 / 발동 칸
  var TEL = '전기통신사업법(법률)(제21503호)(20261001)', NOTD = NOT + '(방송미디어통신위원회고시)(제2026-26호)(20260910)';
  var ch = function (doc, art) { return { id: 1, doc_name: doc, article_no: art, content: 'x' }; };
  var rowKeys = function (xs) { return xs.map(function (x) { return x.key + ':' + (x.fallback ? 'b' : 'a') + ':' + x.seed.key; }); };
  var Lb = { extra: [ch(NOTD, '2조(적용범위)'), ch(TEL, '28조(이용약관의 신고 등)')], rag: [ch(TEL, '51조의3(이동통신사업자 등에 대한 시정명령)')] };
  eq('enforceRowTargets (b) 폴백 — from 없음 → 52조(51조의3은 근거에 있어 뺌)', rowKeys(RC.enforceRowTargets(Lb, '방미통위 시정조치 시 과기정통부 협의 조항')), ['52조:b:2조']);
  eq('enforceRowTargets (b) 폴백 — 질문이 다른 법령(망법)을 지목하면 끔', RC.enforceRowTargets({ extra: Lb.extra, rag: Lb.rag.concat([ch(MANG + '(법률)(제1호)(20260101)', '64조(자료의 제출 등)')]) }, '정보통신망법 위반에 대한 방통위 시정명령').length, 0);
  eq('enforceRowTargets (b) 폴백 — 행 법령 자신(시행령)을 지목하면 그대로', rowKeys(RC.enforceRowTargets(Lb, '전기통신사업법 시행령 금지행위 시정조치 절차')), ['52조:b:2조']);
  eq('enforceRowTargets (b) 폴백 끄기 — rowFallback:false', RC.enforceRowTargets(Lb, '방미통위 시정조치 시 과기정통부 협의 조항', { rowFallback: false }).length, 0);
  var La = { extra: [ch(NOTD, '12조(시정조치안의 작성)'), ch(TEL, '45조(방송미디어통신위원회의 사실조사)')], rag: [ch(TEL, '50조(금지행위)'), ch(TEL, '32조의14(판매점 선임에 관한 사항)')] };
  eq('enforceRowTargets (a) — from이 근거(rag 포함)에 있으면 그 to만(지목과 무관)', rowKeys(RC.enforceRowTargets(La, '정보통신망법과 비교해 금지행위 조치 절차')), ['52조:a:50조', '51조의3:a:32조의14']);
  eq('enforceRowTargets 발동은 extra·spill — 고시 조가 RAG에만 있으면 없음', RC.enforceRowTargets({ extra: [ch(TEL, '28조(x)')], rag: [ch(NOTD, '2조(적용범위)')] }, '시정조치').length, 0);
  eq('enforceRowTargets 발동은 extra·spill — 같은 칸에 그 법령 조가 없으면 없음', RC.enforceRowTargets({ extra: [ch(NOTD, '2조(적용범위)')], rag: [ch(TEL, '28조(x)')] }, '시정조치').length, 0);
  eq('enforceRowTargets 이미 근거에 있는 to는 뺌', RC.enforceRowTargets({ extra: Lb.extra.concat([ch(TEL, '52조(금지행위에 대한 조치)')]), rag: Lb.rag }, '시정조치').length, 0);

  // fetchAddOns 연동 — C1(상한 구제 50조 씨앗, VP07 꼴)·고정 행 폴백(S08 꼴)·/law(citers 없음)·끄기
  var byKey = {};
  fx.cases.forEach(function (c) { if (c.chunk_id) byKey[c.chunk_id] = c; });
  var art52 = [31497, 31498].map(function (id, i) { return { id: id, doc_name: TEL, article_no: '52조(금지행위에 대한 조치)', chunk_index: 200 + i, content: byKey[id].content }; })
    .concat([{ id: 31499, doc_name: TEL, article_no: '52조(금지행위에 대한 조치)', chunk_index: 202, content: '⑧ …' }]);
  var art54 = [{ id: 31507, doc_name: TEL, article_no: '54조(다른 법률과의 관계)', chunk_index: 210, content: byKey[31507].content }];
  var calls = [];
  var fetchers = {
    delegations: function () { return Promise.resolve([]); },
    familyDocs: function (f) { calls.push('docs:' + f.join(',')); return Promise.resolve(f.indexOf(TELF) >= 0 ? [{ law_name: TELF, doc_name: TEL }] : []); },
    familyArticle: function (fam, key, doc) { calls.push('art:' + key + ':' + (doc ? 'doc' : 'nodoc')); return Promise.resolve(key === '52조' ? art52 : key === '54조' ? art54 : []); },
    docArticles: function () { return Promise.resolve([]); },
    citers: function (doc, key) { calls.push('cit:' + key); return Promise.resolve(key === '50조' ? art52.slice(0, 1).concat(art54) : []); },
  };
  var Lc = { extra: [ch('대리점거래의 공정화에 관한 법률(법률)(제1호)(20250101)', '5조(대리점거래 계약서의 작성의무)')], spill: [ch(TEL, '50조(금지행위)')], rag: [] };
  var rc0 = await RC.fetchAddOns(Lc, fetchers, { question: '판매점 차별 지원금 신고 처리' });
  eq('fetchAddOns C1 기본 끔(§8 E1) — citers 호출 0회·집행 항목 없음', [calls.filter(function (c) { return /^cit:/.test(c); }).length, rc0.enforce, rc0.text], [0, 0, '']);
  calls.length = 0;
  // 아래 C1 검사는 c1: true로 켜서 잰다(다음 측정의 발판 — 운영 기본값은 끔)
  var rc = await RC.fetchAddOns(Lc, fetchers, { question: '판매점 차별 지원금 신고 처리', enforce: { c1: true } });
  eq('fetchAddOns C1 — 씨앗 50조(상한 구제) → 52조만(54조는 R″가 거름), 2조각·안내문, ids 맨 뒤',
    [rc.items.filter(function (x) { return x.sec === 'enforce'; }), rc.enforce, rc.enforceRow, rc.ids],
    [[{ sec: 'enforce', fam: TELF, key: '52조', seed: { fam: TELF, key: '50조' }, via: 'c1' }], 1, 0, [31497, 31498]]);
  ok('fetchAddOns C1 구역 머리글·항목 꼬리·2조각 안내', rc.text.indexOf('[위 조문을 위반한 행위에 대한 조치 조문 — 같은 법령에서 위 조문 위반을 이유로 조치·시정을 명하는 조문]') >= 0 &&
    rc.text.indexOf('[조치 1] ' + TEL + ' 52조(금지행위에 대한 조치) — 위 전기통신사업법 제50조을(를) 위반한 행위에 대한 조치 조문\n제52조(금지행위에 대한 조치)') >= 0 &&
    rc.text.indexOf('전체 3조각 중 앞 2조각만') >= 0 && rc.text.indexOf('과학기술정보통신부장관의 의견을 들어야 한다') >= 0, rc.text);
  eq('fetchAddOns C1 인용 대조 조각 — _addon enforce', rc.chunks.map(function (c) { return [c.id, c._addon]; }), [[31497, 'enforce']]);
  eq('fetchAddOns C1 씨앗은 extra·spill만(대리점법 5조·전기통신사업법 50조) — RAG 단독 조는 씨앗 아님', calls.filter(function (c) { return /^cit:/.test(c); }), ['cit:5조', 'cit:50조']);
  calls.length = 0;
  var Ls = { extra: [ch(NOTD, '2조(적용범위)'), ch(TEL, '28조(이용약관의 신고 등)')], spill: [], rag: [ch(TEL, '51조의3(이동통신사업자 등에 대한 시정명령)')] };
  var rs = await RC.fetchAddOns(Ls, fetchers, { question: '방미통위 시정조치 시 과기정통부 협의 조항' });
  eq('fetchAddOns 고정 행 폴백(S08 꼴) — 52조, 문서명은 familyDocs로', [rs.items.filter(function (x) { return x.sec === 'enforce'; }).map(function (x) { return x.key + ':' + x.via + ':' + x.seed.key; }), rs.enforceRow, calls.filter(function (c) { return /^(docs|art):/.test(c); })],
    [['52조:row:2조'], 1, ['docs:전기통신사업법', 'art:52조:doc']]);
  ok('fetchAddOns 폴백 항목 꼬리 — 「위반 조문(제50조) 원문은 이 자료에 없음 — 그 각 호 내용을 서술하지 말 것」(허점 점검 22)',
    rs.text.indexOf('[조치 1] ' + TEL + ' 52조(금지행위에 대한 조치) — ' + NOT + ' 적용범위(제2조)가 가리키는 전기통신사업법의 조치 조문. 위반 조문(제50조) 원문은 이 자료에 없음 — 그 각 호 내용을 서술하지 말 것\n') >= 0, rs.text);
  var noC = Object.assign({}, fetchers); delete noC.citers;
  var rl = await RC.fetchAddOns(Ls, noC, { question: '방미통위 시정조치 시 과기정통부 협의 조항' });
  var roff = await RC.fetchAddOns(Ls, fetchers, { question: '방미통위 시정조치 시 과기정통부 협의 조항', enforce: { on: false } });
  var rnf = await RC.fetchAddOns(Lc, fetchers, { question: 'x', fillOrder: ['down', 'up', 'annex', 'xref', 'apply', 'neighbor'] });
  eq('fetchAddOns citers 없음(/law, D7)·on:false·fillOrder에 enforce 없음 → 칸 없음', [rl.enforce, roff.enforce, rnf.enforce, rl.text, roff.text], [0, 0, 0, '', '']);
  var cmax = await RC.fetchAddOns(Lc, fetchers, { question: 'x', enforce: { c1: true, maxChars: 500 } });
  eq('fetchAddOns 따로 몫 maxChars — 넘치면 싣지 않음', cmax.enforce, 0);
  // fail-open(§8 E4) — 집행 조회(familyDocs·familyArticle, 켜면 citers)가 실패해도 다른 덧 항목(위임)은 그대로
  var DEC = '전기통신사업법 시행령(대통령령)(제1호)(20260101)';
  var fo = function (failEnf) {
    return {
      delegations: function () { return Promise.resolve([{ parent_law: TELF, parent_article: '28조', child_law: '전기통신사업법 시행령', child_article: '34조', child_title: '이용약관의 신고', child_kind: '시행령' }]); },
      familyArticle: function (fam, key) {
        if (key === '34조') return Promise.resolve([{ id: 801, doc_name: DEC, article_no: '34조(이용약관의 신고)', chunk_index: 1, content: '제34조(이용약관의 신고) ①' }]);
        if (failEnf) throw new Error('집행 조회 실패');
        return Promise.resolve(key === '52조' ? art52 : []);
      },
      familyDocs: function () { return failEnf ? Promise.reject(new Error('x')) : Promise.resolve([{ law_name: TELF, doc_name: TEL }]); },
      docArticles: function () { return Promise.resolve([]); },
      citers: function () { if (failEnf) throw new Error('x'); return Promise.resolve([]); },
    };
  };
  var Lf = { extra: [ch(NOTD, '2조(적용범위)'), ch(TEL, '28조(이용약관의 신고 등)')], spill: [], rag: [] };
  var qf = '방미통위 시정조치 시 과기정통부 협의 조항';
  var fOk = await RC.fetchAddOns(Lf, fo(false), { question: qf, enforce: { c1: true } });
  var fBad = await RC.fetchAddOns(Lf, fo(true), { question: qf, enforce: { c1: true } });
  var fOff = await RC.fetchAddOns(Lf, fo(false), { question: qf, enforce: { on: false } });
  var nonEnf = function (r) { return r.items.filter(function (x) { return x.sec !== 'enforce'; }); };
  eq('fetchAddOns 집행 조회 실패 fail-open(§8 E4) — 위임 항목 그대로, 집행만 0',
    [fOk.enforce, fBad.enforce, nonEnf(fBad), nonEnf(fBad).length > 0, fBad.text === fOff.text],
    [1, 0, nonEnf(fOff), true, true]);
  // #337-보론 — 폴백 (b)의 위반 조문(50조)이 위임 위 따라가기 칸에 실렸으면 (a) 꼴 꼬리(「원문 없음」은 거짓)
  var fu = {
    delegations: function () { return Promise.resolve([{ parent_law: TELF, parent_article: '50조', child_law: '전기통신사업법 시행령', child_article: '42조', child_title: '금지행위의 유형 및 기준', child_kind: '시행령' }]); },
    familyArticle: function (fam, key) {
      if (key === '50조') return Promise.resolve([{ id: 802, doc_name: TEL, article_no: '50조(금지행위)', chunk_index: 190, content: '제50조(금지행위) ① 전기통신사업자는 …' }]);
      return Promise.resolve(key === '52조' ? art52 : []);
    },
    familyDocs: function () { return Promise.resolve([{ law_name: TELF, doc_name: TEL }]); },
    docArticles: function () { return Promise.resolve([]); },
    citers: function () { return Promise.resolve([]); },
  };
  var Lu = { extra: [ch(NOTD, '2조(적용범위)'), ch(TEL, '28조(이용약관의 신고 등)'), ch(DEC, '42조(금지행위의 유형 및 기준)')], spill: [], rag: [] };
  var ru = await RC.fetchAddOns(Lu, fu, { question: qf });
  var ruNo = await RC.fetchAddOns(Lu, fu, { question: qf, fillOrder: ['down', 'annex', 'xref', 'apply', 'neighbor', 'enforce'] });
  eq('fetchAddOns 폴백 꼬리 재판정(#337-보론) — 50조가 위임 위 칸에 있으면 fallback 아님·씨앗 50조, 위 칸이 없으면 폴백 그대로',
    [ru.items.filter(function (x) { return x.sec === 'deleg' || x.sec === 'enforce'; }).map(function (x) { return x.sec + ':' + x.key + (x.seed ? ':' + x.seed.fam + ':' + x.seed.key : ''); }),
      ruNo.items.filter(function (x) { return x.sec === 'enforce'; }).map(function (x) { return x.key + ':' + x.seed.key; })],
    [['deleg:50조', 'enforce:52조:' + TELF + ':50조'], ['52조:2조']]);
  ok('fetchAddOns 폴백 꼬리 재판정 — 「위 전기통신사업법 제50조을(를) 위반한 …」, 「원문은 이 자료에 없음」 없음',
    ru.text.indexOf('[조치 1] ' + TEL + ' 52조(금지행위에 대한 조치) — 위 전기통신사업법 제50조을(를) 위반한 행위에 대한 조치 조문\n') >= 0 && ru.text.indexOf('원문은 이 자료에 없음') < 0, ru.text);
  var ruT = RC.trimAddOns(ru, RC.ADDON_OPTS.maxTotalChars - ru.text.length + 10);
  ok('trimAddOns — 상한에서 집행이 먼저 빠지고 남은 칸은 위임 50조', ruT.enforce === 0 && ruT.items.some(function (x) { return x.sec === 'deleg' && x.key === '50조'; }), JSON.stringify(ruT.items));
})();

// ── 컨텍스트 문구 ──
(function () {
  var t = RC.buildRagContext([
    { doc_name: '전파법(법률)', doc_category: '법령', article_no: '25조', notice_no: null, effective_date: '2026-01-01', content: '본문', _semantic_score: 0.87 },
    { doc_name: '과기정통부_보도자료', doc_category: '보도자료', effective_date: '2026-09-01', content: '기사' },
  ]);
  ok('buildRagContext 점수 표기 없음', t.indexOf('시맨틱') === -1 && t.indexOf('trgm') === -1);
  ok('buildRagContext 시행일/발표일 구분', t.indexOf('[조항: 25조 | 시행일: 2026-01-01]') >= 0 && t.indexOf('[발표일: 2026-09-01]') >= 0);
  ok('buildRagContext 참조 번호', t.indexOf('[참조 1] 출처: 전파법(법률) (법령)') >= 0 && t.indexOf('[참조 2]') >= 0);
  eq('buildRagContext 빈 입력', RC.buildRagContext([]), '');
  var k = RC.buildKbContext([{ title: '전파법 요약', law_type: '법률', law_number: '제20000호', enforcement_date: '2026-01-01', content: '요약' }]);
  ok('buildKbContext 3문장 지시문', k.indexOf('법의 취지·실무 대응·담당부처를 물을 때 활용하세요') >= 0 && k.indexOf('[법령요약 1] 전파법 요약 [법률 | 법령번호: 제20000호 | 시행일: 2026-01-01]') >= 0);
  eq('buildKbContext 빈 입력', RC.buildKbContext(null), '');
})();

// ── 대시보드 전체 상한(#283-보론2, 운영자 결정 10-06) — app.js만 maxTotalChars + dashboardExtraChars로 덜어 낸다, rag.ts는 기본 상한 ──
(function () {
  var app = fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8');
  var ragTs = fs.readFileSync(path.join(ROOT, 'supabase', 'functions', '_shared', 'rag.ts'), 'utf8');
  // #339: 정찰 구역 글자를 「나머지」에 더해 넘기는 꼴(addOnsRaw, restLen + (scout.chars || 0))도 같은 뜻 — 정찰이 없으면 0이라 종전과 같다
  ok('app.js trimAddOns에 대시보드 몫', /RagCore\.trimAddOns\((?:await addOnsP|addOnsRaw), restLen(?: \+ \(scout\.chars \|\| 0\))?, RagCore\.ADDON_OPTS\.maxTotalChars \+ RagCore\.ADDON_OPTS\.dashboardExtraChars\)/.test(app));
  ok('rag.ts trimAddOns는 기본 상한(봇)', /RagCore\.trimAddOns\((?:await addOnsP|addOnsRaw), restLen(?: \+ \(scout\.chars \|\| 0\))?\);/.test(ragTs));
  // 집행 조문 칸(#337) — 자문 경로 두 판은 citers(역참조 발췌와 같은 조회)를 넘기고, /law(buildLawQueryContext)는 넘기지 않는다(D7)
  var lawFn = ragTs.slice(ragTs.indexOf('async function buildLawQueryContext'), ragTs.indexOf('async function buildLawQueryContext') + 20000);
  var lawCall = lawFn.slice(lawFn.indexOf('RagCore.fetchAddOns('), lawFn.indexOf('RagCore.fetchAddOns(') + 1500);
  eq('집행 칸 연결 — app.js·rag.ts 자문은 citers, /law는 없음',
    [app.indexOf('citers: fetchCitingChunks }') >= 0, ragTs.indexOf('citers: (d: string, k: string) => fetchCitingChunks(sb, d, k),') >= 0, lawCall.length > 0 && lawCall.indexOf('citers') < 0],
    [true, true, true]);
  eq('ADDON_OPTS 대시보드 몫 8,000자', RC.ADDON_OPTS.dashboardExtraChars, 8000);
})();

// ── 구조 가드: app.js·rag.ts에 같은 이름을 다시 정의하지 않았나 ──
(function () {
  var files = { 'app.js': path.join(ROOT, 'app.js'), 'rag.ts': path.join(ROOT, 'supabase', 'functions', '_shared', 'rag.ts') };
  Object.keys(files).forEach(function (label) {
    var lines = fs.readFileSync(files[label], 'utf8').split('\n');
    var bad = [];
    lines.forEach(function (l, i) {
      var m = l.match(/^(?:export\s+)?(?:async\s+)?(?:function\s+(\w+)\b|(?:const|let|var)\s+(\w+)\s*=)/);
      if (!m) return;
      var name = m[1] || m[2];
      if (NAMES.indexOf(name) < 0) return;
      if (/=\s*(RagCore|RC)\.\w+\s*;/.test(l)) return;                       // 별칭(var X = RagCore.X;)
      var wraps = lines.slice(i + 1, i + 12).some(function (b) { return b.indexOf('RagCore.' + name + '(') >= 0; });
      if (m[1] && wraps) return;                                              // 위임 래퍼(화면 상태만 얹고 RagCore.X()를 부름)
      bad.push((i + 1) + ': ' + name);
    });
    ok('재정의 없음 ' + label, bad.length === 0, bad);
  });
})();

// ── L9 준용 따라가기(#300, 설계 local_docs/준용따라가기_설계_261013.md §2-1·D1~D7) ──
(function () {
  var N = '주파수할당 신청 절차 및 방법 등 세부사항(과학기술정보통신부고시)(제2026-23호)(20260416)', NF = '주파수할당 신청 절차 및 방법 등 세부사항';
  var T = function (fam, content, art) { return RC.applyTargets({ content: content, article_no: art || '1조(x)' }, fam).map(function (t) { return t.fam + ' ' + t.key + (t.para ? '(' + t.para + '항)' : ''); }); };
  var pre = function (keys) { return keys.map(function (k) { return NF + ' ' + k; }); };
  // applyRefs — 범위·항·「내지」·괄호
  eq('applyRefs 범위·항·나열(고시 제17조)', RC.applyRefs('제5조부터 제8조까지, 제9조제2항, 제10조, 제11조제3항, 제12조 및 제13조를').map(function (r) { return r.key + (r.para ? '(' + r.para + ')' : ''); }),
    ['5조', '6조', '7조', '8조', '9조(2)', '10조', '11조(3)', '12조', '13조']);
  eq('applyRefs 「내지」·항 범위는 조 하나·「조의N」 범위 머리·역순 범위는 낱개·괄호 안 번호 무시',
    [RC.applyRefs('제7조 내지 제9조').map(function (r) { return r.key; }), RC.applyRefs('제21조제1항부터 제6항까지').map(function (r) { return r.key + '(' + r.para + ')'; }),
     RC.applyRefs('제5조의2부터 제7조까지').map(function (r) { return r.key; }), RC.applyRefs('제9조부터 제7조까지').map(function (r) { return r.key; }),
     RC.applyRefs('제3조(「전기통신사업법」 제7조에 따른 것)를').map(function (r) { return r.key; })],
    [['7조', '8조', '9조'], ['21조(1~6)'], ['5조의2', '6조', '7조'], ['9조', '7조'], ['3조']]);
  eq('applyRefs 같은 번호의 「의K」 범위·끝점이 「조의」면 끝점도(허점 점검 6)', [RC.applyRefs('제28조의2부터 제28조의5까지 및 제28조의7').map(function (r) { return r.key; }),
     RC.applyRefs('제5조부터 제8조의3까지').map(function (r) { return r.key; })], [['28조의2', '28조의3', '28조의4', '28조의5', '28조의7'], ['5조', '6조', '7조', '8조', '8조의3']]);
  // applyTargets — 목적어 선행(조 머리 뗌)·법령은 꼬리 앞글로 한 번
  eq('applyTargets 목적어 선행 — 고시 제17조(준용규정) 9개, 쓰인 순', T(NF, '제17조(준용규정) 재할당의 신청 및 심사방법 등에 관하여는 제5조부터 제8조까지, 제9조제2항, 제10조, 제11조제3항, 제12조 및 제13조를 준용한다.', '17조(준용규정)'),
    pre(['5조', '6조', '7조', '8조', '9조(2항)', '10조', '11조(3항)', '12조', '13조']));
  eq('applyTargets 꼬리 밖 「법 제50조」는 대상이 아님·항 지정', T('독점규제 및 공정거래에 관한 법률 시행령', '① 법 제50조제1항 본문에 따른 매출액의 산정에 관하여는 제13조제1항을 준용한다.'), ['독점규제 및 공정거래에 관한 법률 시행령 13조(1항)']);
  eq('applyTargets 다른 법령(낫표)·「준용하는 경우를 포함」·「준용되는 「X」」·「준용하지 아니」·「준용할 수 없」은 대상 없음',
    [T('소프트웨어 진흥법 시행령', '② 선정에 관하여는 「학술진흥법 시행령」 제5조부터 제10조까지의 규정을 준용한다.'), T('항공안전법', '제90조(제96조제1항에서 준용하는 경우를 포함한다)에 따른 운항증명'),
     T('표시·광고의 공정화에 관한 법률', '① 제16조제2항에 따라 준용되는 「독점규제 및 공정거래에 관한 법률」 제81조제2항에 따른 조사'), T('전파법', '제3조 이 조는 제5조를 준용하지 아니한다. 제6조를 준용할 수 없다.')],
    [[], [], [], []]);
  eq('applyTargets 「같은 조 제2항부터…」는 문장 안 바로 앞 조, 「준용하되 … 준용한다」 둘 다(전파법 제16조④)',
    T('전파법', '④ 제11조제1항 단서에 따라 주파수할당 대가를 받고 재할당하는 경우에는 같은 조 제2항부터 제5항까지(가격경쟁에 의한 대가를 받고 주파수할당을 하는 경우에 해당하는 규정은 제외한다)를 준용하되, 그러하지 아니하는 경우에는 제12조를 준용한다. <개정 2010.7.23>'),
    ['전파법 11조(2~5항)', '전파법 12조']);
  eq('applyTargets 분배형 「…을, …를 각각 준용한다」는 구간마다(전파법 시행령 77조③, 허점 점검 4)·괄호 안 「같은 법 제39조」는 대상 아님(전기사업법 38조, 점검 1)',
    [T('전파법 시행령', '③ 잠정인증의 검사에 관하여는 제44조제2항을, 검사의 연기에 관하여는 제46조를 각각 준용한다.'), T('전기사업법', '① 「민법」 중 사단법인에 관한 규정(같은 법 제39조는 제외한다)을 준용한다.')],
    [['전파법 시행령 44조(2항)', '전파법 시행령 46조'], []]);
  eq('applyTargets 조 머리 없이 시작하는 조각(뒷조각)의 첫 문장은 머리가 잘렸을 수 있어 건너뜀(허점 점검 7)', [RC.applyTargets({ content: '제12조를 준용한다. ③ 절차는 제3조를 준용한다.', article_no: '16조(x)', chunk_index: 33 }, '전파법').map(function (t) { return t.key; }),
    RC.applyTargets({ content: '제16조(재할당) ④ 제12조를 준용한다.', article_no: '16조(x)', chunk_index: 32 }, '전파법').map(function (t) { return t.key; })], [['3조'], ['12조']]);
  eq('applyTargets 주어 선행 「제17조는 … 이를 준용한다」·「제7조 내지 제9조 및 제9조의2제3항ㆍ제4항의 규정은」',
    [T('정보통신공사업법 시행령', '⑤ 제17조는 공사업자의 변경신고에 관하여 이를 준용한다.'), T('통신비밀보호법', '②제7조 내지 제9조 및 제9조의2제3항ㆍ제4항ㆍ제6항의 규정은 제1항의 규정에 의한 통신사실 확인자료제공의 절차 등에 관하여 이를 준용한다.')],
    [['정보통신공사업법 시행령 17조'], ['통신비밀보호법 7조', '통신비밀보호법 8조', '통신비밀보호법 9조', '통신비밀보호법 9조의2(3항)']]);
  eq('applyTargets 낱말에 붙은 조사(「기술기준은」)는 꼬리가 아님 — 앞글을 법령명으로 읽지 않음', T('x고시', '제9조(코드없는 전화기) 기술기준은 제7조 제7항제1호부터 제4호까지의 규정을 준용한다.', '9조(코드없는 전화기)'), ['x고시 7조(7항)']);
  eq('applyTargets 시행령의 「법 제N조를 준용」은 모법·항만 적은 지시문은 없음·지시문당 상한', [T('전파법 시행령', '⑤ 절차는 법 제12조를 준용한다.'), T('전파법', '② 제2항을 준용한다.'),
    RC.applyTargets({ content: '제104조(준용규정) 제27조부터 제31조, 제38조, 제41조, 제43조, 제45조 및 제46조, 제48조, 제50조부터 제52조, 제55조 및 제56조의 규정은 항공국에 관하여 이를 준용한다.', article_no: '104조(준용규정)' }, 'x규정', { perDirective: 3 }).map(function (t) { return t.key; })],
    [['전파법 12조'], [], ['27조', '28조', '29조']]);
  // applyKeywords — 제목 불용어·일반 낱말 제외
  eq('applyKeywords', RC.applyKeywords('주파수 재할당 신청 절차와 법정 기한을 알려줘'), ['주파수', '재할당', '신청', '법정']);
  // pickApply — 문턱 ⓐ(제목 준용)·ⓑ(질문 낱말)·fail-open·제외 규칙·상한
  var base17 = { doc_name: N, article_no: '17조(준용규정)', content: '제17조(준용규정) 재할당의 신청 및 심사방법 등에 관하여는 제5조부터 제8조까지, 제9조제2항, 제10조, 제11조제3항, 제12조 및 제13조를 준용한다.' };
  var base51 = { doc_name: '설비등의 제공조건 및 대가산정기준(과학기술정보통신부고시)(제1호)(20200101)', article_no: '51조(제공대가)', content: '제51조(제공대가) 「전기통신사업법 시행령」제51조의9제2항에 의한 제공대가는 제41조부터 제49조까지를 준용한다.' };
  var base18 = { doc_name: '전파법 시행령(대통령령)(제2호)(20251001)', article_no: '18조(재할당)', content: '② 제1항에 따른 주파수 재할당의 신청절차 및 그 할당 대가의 산정ㆍ징수 등에 관하여는 제12조 및 제14조를 준용한다.' };
  var pa = RC.pickApply([[base17], [], [base51, base18]], new Set([NF + '|8조']), { }, '알뜰폰 사업자에 대해 전파사용료를 감면하여 주는 전파법 시행령 조항 찾아줘');
  eq('pickApply 질문 낱말 없는 지시문은 제목이 준용규정이어도 제외(허점 점검 9 — 무관한 질문에 최대 10조가 붙는 규칙은 두지 않음)', pa.length, 0);
  var pb = RC.pickApply([[base17], [], [base51, base18]], new Set([NF + '|8조']), { }, '주파수 재할당 신청 절차와 법정 기한을 알려줘');
  eq('pickApply 질문 낱말 적중(재할당·신청)·이미 든 조 제외·근거 기록·설비 고시 51조는 제외', pb.map(function (x) { return x.key + '/' + (x.para || '') + '/' + x.base.key; }),
    ['5조//17조', '6조//17조', '7조//17조', '9조/2/17조', '10조//17조', '11조/3/17조', '12조//17조', '13조//17조', '12조//18조', '14조//18조']);
  eq('pickApply skipDoc(전부 모드 문서)의 같은 문서 대상은 후보에서부터 뺌(허점 점검 14)', RC.pickApply([[base17], [], [base18]], new Set(), {}, '주파수 재할당 신청 절차', { skipDoc: N }).map(function (x) { return x.fam.slice(0, 3) + x.key; }), ['전파법12조', '전파법14조']);
  eq('pickApply 질문 낱말이 들면 통과·위임 후보(taken)·자기 조 제외·같은 문서면 근거 문서가 대상 문서', RC.pickApply([[base18]], new Set(), { '전파법 시행령|14조': 1 }, '주파수 재할당 신청 절차와 법정 기한을 알려줘').map(function (x) { return x.key + ' ' + x.doc; }), ['12조 전파법 시행령(대통령령)(제2호)(20251001)']);
  eq('pickApply 키워드가 없으면 끔(fail-closed, 허점 점검 10)·max+spare·on:false', [RC.pickApply([[base51]], new Set(), {}, '', { max: 2, spare: 1 }).length, RC.pickApply([[base51]], new Set(), {}, '조항').length,
    RC.pickApply([[base51]], new Set(), {}, '전기통신사업법 제공대가', { max: 2, spare: 1 }).map(function (x) { return x.key; }), RC.pickApply([[base17]], new Set(), {}, '재할당', { on: false }).length],
    [0, 0, ['41조', '42조', '43조'], 0]);
  // #300-보론3(운영자 결정): 키워드 2개 이상 적중 — 넓은 낱말 하나(「변경신고」·「제공대가」)로는 안 붙고, 키워드가 하나뿐인 질문은 그 하나로
  eq('pickApply minHits — 2개 이상 적중, 키워드 하나뿐이면 하나', [RC.pickApply([[base51]], new Set(), {}, '제공대가 산정').length, RC.pickApply([[base51]], new Set(), {}, '제공대가').length,
    RC.pickApply([[base51]], new Set(), {}, '제공대가 산정', { minHits: 1 }).length, RC.pickApply([[base18]], new Set(), {}, '무선국 변경신고 금액은 얼마야?').length], [0, 9, 9, 0]);
})();

var applyTests = (async function () {
  var N = '주파수할당 신청 절차 및 방법 등 세부사항(과학기술정보통신부고시)(제2026-23호)(20260416)', NF = '주파수할당 신청 절차 및 방법 등 세부사항';
  var R = '전파법 시행령(대통령령)(제2호)(20251001)';
  var art = function (k, title, body) { return { id: 100 + Number(k.replace(/\D/g, '')), doc_name: N, article_no: k + '(' + title + ')', chunk_index: Number(k.replace(/\D/g, '')), content: '제' + k + '(' + title + ') ' + body }; };
  // 사내 사례 꼴 — 고시 4·14·17·18조가 근거, 나머지 조 합이 wholeChars를 넘는 문서
  var doc = [art('2조', '정의', 'x'.repeat(25)), art('3조', '적용범위', 'y'.repeat(600)), art('4조', '기본사항', 'z'.repeat(600)), art('5조', '신청', 'a'.repeat(600)), art('6조', '서류', 'b'.repeat(600)), art('7조', '보정', 'c'.repeat(600)),
    art('8조', '적격', '적격 여부를 1개월 이내 통보'), art('9조', '심사', 'e'.repeat(600)), art('10조', '방법', 'f'.repeat(600)), art('11조', '선정', '신청일부터 6개월 이내 통보'), art('12조', '서류 제출', '3개월 이내'), art('13조', '통지서', 'g'.repeat(600)),
    art('14조', '재할당 신청', 'h'.repeat(600)), art('15조', '심사', 'i'.repeat(600)), art('16조', '재할당대상법인 선정', '60점·70점'), art('17조', '준용규정', '재할당의 신청 및 심사방법 등에 관하여는 제5조부터 제8조까지, 제9조제2항, 제10조, 제11조제3항, 제12조 및 제13조를 준용한다.'),
    art('18조', '통지', 'j'.repeat(600)), art('19조', '기타', 'k'.repeat(600)), art('20조', '기타2', 'l'.repeat(600)), art('26조', '5G 특화망 준용규정', '5G 특화망 주파수 재할당에 관하여는 제14조 및 제18조를 준용한다.')];
  var byKey = {}; doc.forEach(function (c) { byKey[c.article_no.split('(')[0]] = c; });
  var calls = [];
  var fetchers = {
    delegations: function () { return Promise.resolve([]); },
    familyArticle: function (fam, key, d) { calls.push('art:' + fam + ':' + key + ':' + (d === N ? 'N' : d || '-')); return Promise.resolve(byKey[key] ? [byKey[key]] : []); },
    docArticles: function () { calls.push('doc'); return Promise.resolve(doc); },
  };
  var bases = { extra: [byKey['4조'], byKey['14조'], byKey['17조'], byKey['18조']], spill: [], rag: [{ id: 5, doc_name: R, article_no: '18조(재할당)', content: '② 신청절차는 제12조 및 제14조를 준용한다.' }] };
  var r = await RC.fetchAddOns(bases, fetchers, { question: '주파수 재할당 신청 절차와 법정 기한을 알려줘' });
  var keys = function (sec) { return r.items.filter(function (x) { return x.sec === sec; }).map(function (x) { return x.key; }); };
  eq('fetchAddOns 준용 — 제17조의 대상 9개가 쓰인 순으로, 대상 문서는 근거 문서', keys('apply'), ['5조', '6조', '7조', '8조', '9조', '10조', '11조', '12조', '13조']);
  ok('fetchAddOns 준용 조회는 근거 문서명으로', calls.indexOf('art:' + NF + ':5조:N') >= 0, calls);
  eq('fetchAddOns 같은 고시 — 준용으로 고른 조를 빼고 남은 합이 작아지면 전부(16조 포함, 정의 조 2조는 맨 뒤라도 예산이 남으면 듦), 준용 조와 겹치지 않음', keys('neighbor'), ['2조', '3조', '15조', '16조', '19조', '20조', '26조']);
  // 운영 예산 꼴(#300-보론6, 사내 실물 확인 — 883자 남았을 때 1조·2조가 16조를 밀어냄): 예산을 25자씩 늘려 둘 중 하나가 처음 드는 예산에서 16조가 든다.
  // 채우기는 안 맞는 조를 건너뛰고 다음으로 가므로 2조와 16조의 길이(문서명+조 번호+본문+20)를 같게 맞춰 「순서」만 가른다 — 옛 조 번호 순이면 2조가 먼저 든다
  var lenOf = function (c) { return N.length + c.article_no.length + c.content.length + 20; };
  eq('픽스처 — 2조와 16조 길이 같음', lenOf(byKey['2조']), lenOf(byKey['16조']));
  var firstIn = null;
  for (var b = 2000; b <= 12000 && !firstIn; b += 25) {
    var tt = await RC.fetchAddOns(bases, fetchers, { question: '주파수 재할당 신청 절차와 법정 기한을 알려줘', budget: b });
    var tn = tt.items.filter(function (x) { return x.sec === 'neighbor'; }).map(function (x) { return x.key; });
    if (tn.indexOf('16조') >= 0 || tn.indexOf('2조') >= 0) firstIn = { budget: b, keys: tn };
  }
  ok('fetchAddOns 예산이 빠듯해 둘 중 하나만 들면 정의 조(2조)가 아니라 16조', !!firstIn && firstIn.keys.indexOf('16조') >= 0 && firstIn.keys.indexOf('2조') === -1, firstIn);
  ok('fetchAddOns 준용 구역 머리·항목 꼬리·항 표기', r.text.indexOf('[위 조문이 준용하는 조문') >= 0 && r.text.indexOf('인용 표시는 준용되는 조문 번호') >= 0 && r.text.indexOf('[준용 1] ' + N + ' 5조(신청) — 위 ' + NF + ' 제17조가 준용하는 조문\n') >= 0
    && r.text.indexOf('[준용 7] ' + N + ' 11조(선정) — 위 ' + NF + ' 제17조가 준용하는 조문(제3항)\n') >= 0, r.text);
  eq('fetchAddOns 준용 수·조각 id·검증 chunks 표시', [r.apply, r.ids.indexOf(105) >= 0, r.chunks.filter(function (c) { return c._addon === 'apply'; }).length], [9, true, 9]);
  ok('fetchAddOns 준용 구역은 위임 뒤·공통 인용 앞, 같은 고시 앞', r.text.indexOf('[위 조문이 준용하는 조문') < r.text.indexOf('[같은 고시의 다른 조문'), r.text);
  // rag의 시행령 18조 문장 「신청절차는 제12조…」는 「신청」이 들어 후보가 되지만 가짜 조회에 시행령 문서가 없어 조용히 건너뛴다(위임과 같음)
  eq('fetchAddOns 준용 후보가 현행 문서에 없으면 조용히 건너뜀', r.items.filter(function (x) { return x.sec === 'apply' && x.fam === '전파법 시행령'; }).map(function (x) { return x.key; }), []);
  // 같은 고시가 근거만으로 「전부」 모드(남은 합 ≤ wholeChars)면 그 문서의 준용 대상은 건너뛴다 — 어차피 전부 들어온다(D6-b, 개발 q01 17조 잃음 사례)
  var rw = await RC.fetchAddOns(bases, fetchers, { question: '주파수 재할당 신청 절차와 법정 기한을 알려줘', neighborOpts: { wholeChars: 20000 } });
  eq('fetchAddOns 같은 고시 전부 모드면 같은 문서 준용은 후보에서부터 빼고 같은 고시가 전부 가져옴', [rw.items.filter(function (x) { return x.sec === 'apply'; }).length, rw.items.filter(function (x) { return x.sec === 'neighbor'; }).length], [0, 16]);
  var noA = await RC.fetchAddOns(bases, fetchers, { question: '주파수 재할당 신청 절차와 법정 기한을 알려줘', fillOrder: ['down', 'up', 'annex', 'xref', 'neighbor'] });
  eq('fetchAddOns fillOrder에 apply가 없으면 후보도 안 만들어 taken 손실 없음(허점 점검 15) — 종전과 같음', [noA.items.filter(function (x) { return x.sec === 'apply'; }).length, noA.items.filter(function (x) { return x.sec === 'neighbor'; }).map(function (x) { return x.key; })], [0, ['3조', '5조', '13조', '15조']]);
  eq('pickNeighbors exclude — 남은 조·합에서 빼되 앞뒤 씨앗은 아님(허점 점검 16)', RC.pickNeighbors(doc, ['4조', '14조', '17조', '18조'], { wholeChars: 10, max: 9, exclude: ['5조', '13조', '15조'] }).map(function (x) { return x.key; }), ['3조', '16조', '19조', '26조']);
  eq('neighborWhole', [RC.neighborWhole(doc, ['4조', '14조', '17조', '18조']), RC.neighborWhole(doc, ['4조', '14조', '17조', '18조'], { wholeChars: 20000 })], [false, true]);
  var off = await RC.fetchAddOns(bases, fetchers, { question: '주파수 재할당 신청 절차와 법정 기한을 알려줘', apply: false });
  eq('fetchAddOns apply:false면 종전과 같음(앞뒤 모드 4개)', [off.items.filter(function (x) { return x.sec === 'apply'; }).length, off.items.filter(function (x) { return x.sec === 'neighbor'; }).map(function (x) { return x.key; })], [0, ['3조', '5조', '13조', '15조']]);
  var small = await RC.fetchAddOns(bases, fetchers, { question: '주파수 재할당 신청 절차와 법정 기한을 알려줘', apply: { maxChars: 1200 } });
  eq('fetchAddOns 준용 글자 상한(maxChars) — 앞에서부터 들어가는 것만(5조 ≈745자 → 6·7·9·10·13조 못 듦 → 짧은 8·11·12조는 듦)', small.items.filter(function (x) { return x.sec === 'apply'; }).map(function (x) { return x.key; }), ['5조', '8조', '11조', '12조']);
  // trimAddOns — 경과조치 → 별표 → 같은 고시 → 공통 인용 → 준용 → 위 → 아래
  var mk = function (sec, dir, key) { return { sec: sec, dir: dir, fam: '전파법', key: key, base: { fam: '전파법', key: '24조' }, bases: ['전파법|1조', '전파법|2조'], doc_name: N, article_no: key + '(x)', content: 'x'.repeat(100), ids: [Number(key.replace(/\D/g, ''))] }; };
  var full = { text: 'z'.repeat(2000), parts: { deleg: [mk(undefined, 'down', '1조'), mk(undefined, 'up', '2조')], xref: [mk('xref', undefined, '3조')], apply: [mk('apply', undefined, '6조')],
    neighbor: [{ doc_name: N, article_no: '4조(y)', key: '4조', content: 'y'.repeat(100), ids: [4] }], spillItems: [] } };
  var t1 = RC.trimAddOns(full, 0, 700);
  eq('trimAddOns 같은 고시 → 준용 → 공통 인용 → 위 순(#300-보론3)', [t1.items.map(function (x) { return x.sec + (x.dir ? '/' + x.dir : ''); }), t1.trimmed], [['deleg/down', 'deleg/up'], 3]);
  var t2 = RC.trimAddOns(full, 0, 1000);
  eq('trimAddOns 준용은 공통 인용보다 먼저 덜림(채우기 순서와 거꾸로)', t2.items.map(function (x) { return x.sec + (x.dir ? '/' + x.dir : ''); }), ['deleg/down', 'deleg/up', 'xref']);
  eq('fillOrder 기본값 — 공통 인용이 준용 앞, 같은 고시 뒤(#300-보론3), 집행 조문이 맨 뒤(#337 따로 몫)', RC.ADDON_OPTS.fillOrder, ['down', 'up', 'annex', 'xref', 'apply', 'neighbor', 'enforce']);
})();

// ── 시행 전 제정 법령(#311) — 현행판 없는 law_pending(인공지능 데이터센터 특별법 꼴) ──
var pendingNewTests = (async function () {
  var D = '인공지능 데이터센터 산업 진흥에 관한 특별법(법률)(제21759호)(20270310)';
  var row = function (id, ci, art, content, sim) { return { id: id, doc_name: D, chunk_index: ci, article_no: art, content: content, similarity: sim }; };
  var rows = [
    row(1, 4, '5조', '제2장 추진체계', 0.30), row(2, 5, '5조(기본계획의 수립)', '제5조(기본계획의 수립) 국가는 기본계획을 세운다.', 0.40),
    row(3, 19, '18조', '제4장 특례 등', 0.31),
    row(4, 20, '18조(인허가등의 일괄처리)', '제18조(인허가등의 일괄처리)\n① 사업자등은 일괄처리를 신청할 수 있다. 일괄처리 신청서등에는 제10조에 따른 신고 내용을 포함하여야 한다.', 0.43),
    row(5, 21, '18조(인허가등의 일괄처리)', '일괄처리 신청서등에는 제10조에 따른 신고 내용을 포함하여야 한다.\n② 장관은 150일 안에 처리한다.', 0.42),
    row(6, 23, '19조(「분산에너지 활성화 특별법」에 관한 특례)', '제19조(「분산에너지 활성화 특별법」에 관한 특례) 전력계통영향평가를 면제한다.', 0.34),
    row(7, 10, '10조(인공지능 데이터센터의 신고)', '제10조(인공지능 데이터센터의 신고) 사업자등은 신고하여야 한다.', 0.41),
    row(8, 37, '부칙 제21759호(20260609)', '부칙 <제21759호,2026.6.9>\n제1조(시행일) 공포 후 9개월', 0.26)];
  var law = { doc_name: D, law_name: '인공지능 데이터센터 산업 진흥에 관한 특별법', law_no: '21759', enf_date: '20270310', rows: rows };
  var kb = [{ title: '인공지능 데이터센터 산업 진흥에 관한 특별법 [시행예정 2027.3.10.]' }];
  var p1 = RC.pickPendingNew([law], kb, '20261015');
  eq('pickPendingNew 요약 검색 적중(G1) → 본칙 전문, 조 번호 순, 부칙 빠짐', [p1.length, p1[0].gate, p1[0].whole, p1[0].articles.map(function (a) { return a.key; })], [1, 'kb', true, ['5조', '10조', '18조', '19조']]);
  eq('pickPendingNew 장 제목 조각은 그 조 앞에 붙음', p1[0].articles[0].content, '제2장 추진체계\n제5조(기본계획의 수립) 국가는 기본계획을 세운다.');
  var c18 = p1[0].articles[2].content;
  ok('pickPendingNew 겹친 조각은 한 번만(mergeChunkTexts)', (c18.match(/일괄처리 신청서등에는/g) || []).length === 1 && c18.indexOf('150일') > 0, c18);
  eq('pickPendingNew 요약 없고 법 안 유사도 < 0.50 → 안 실음', RC.pickPendingNew([law], [], '20261015').length, 0);
  var hi = Object.assign({}, law, { rows: rows.map(function (r) { return Object.assign({}, r, { similarity: r.id === 7 ? 0.55 : r.similarity }); }) });
  eq('pickPendingNew 요약 없어도 법 안 유사도 ≥ 0.50(G2) → sim', RC.pickPendingNew([hi], [], '20261015').map(function (p) { return p.gate; }), ['sim']);
  eq('pickPendingNew 다른 법 요약은 G1 아님', RC.pickPendingNew([law], [{ title: '인공지능 발전과 신뢰 기반 조성 등에 관한 기본법' }], '20261015').length, 0);
  eq('pickPendingNew 시행일이 지났으면(승격 대기) 안 실음', RC.pickPendingNew([law], kb, '20270310').length, 0);
  var part = RC.pickPendingNew([law], kb, '20261015', { maxChars: 200 });
  eq('pickPendingNew 예산 넘으면 조의 최고 유사도 순으로 담고 조 번호 순으로 싣는다', [part[0].whole, part[0].articles.map(function (a) { return a.key; })], [false, ['5조', '10조', '18조']]);   // 유사도 18→10→5조로 200자 안, 19조는 넘침
  var t1 = RC.buildPendingNewContext(p1);
  ok('buildPendingNewContext 머리·시행일·종류 번호·전문 표시', t1.indexOf('[시행 전 제정 법령') > 0 && t1.indexOf('「인공지능 데이터센터 산업 진흥에 관한 특별법」(법률 제21759호) — 2027.3.10. 시행 예정, 지금은 효력 없음 · 본칙 전문') > 0 && t1.indexOf('추측하지 마세요.') < 0, t1.slice(0, 400));
  var t2 = RC.buildPendingNewContext(part);
  ok('buildPendingNewContext 일부만 실으면 그 사실과 「싣지 않은 조문」 줄', t2.indexOf('질문과 가까운 조문 3개(본칙 4개 조 중)') > 0 && /위에 싣지 않은 조문의 내용은 알 수 없습니다/.test(t2));
  eq('buildPendingNewContext 빈 입력 → 빈 문자열', RC.buildPendingNewContext([]), '');
  var f = { pendingNewDocs: function () { return Promise.resolve([{ doc_name: D, law_name: law.law_name, law_no: '21759', enf_date: '20270310' }]); },
    docRows: function () { return Promise.resolve(rows); } };
  var r = await RC.fetchPendingNew(f, Promise.resolve(kb), '20261015');
  eq('fetchPendingNew 조각 id는 조 번호 순·조 안 조각 순(부칙 빠짐)', [r.ids, r.gate, r.docs, r.laws[0].articles], [[1, 2, 7, 3, 4, 5, 6], 'kb', 1, 4]);
  eq('fetchPendingNew on:false → 빈 구역(조회 안 함)', (await RC.fetchPendingNew({ pendingNewDocs: function () { throw new Error('불리면 안 됨'); } }, Promise.resolve(kb), '20261015', { on: false })).text, '');
  var r0 = await RC.fetchPendingNew({ pendingNewDocs: function () { return Promise.resolve([]); }, docRows: function () { throw new Error('불리면 안 됨'); } }, Promise.resolve(kb), '20261015');
  eq('fetchPendingNew 현행판 없는 법령이 없으면 docs 0', [r0.docs, r0.text], [0, '']);

  // ── 번호 지목(#311-보론) — 지목 조문 이름 맞추기에 시행 전 제정 법령 문서군을 넣고, 그 법령으로 맞춘 언급은 이 구역(G0)이 싣는다 ──
  var FAM = '인공지능 데이터센터 산업 진흥에 관한 특별법';
  var ICT = '정보통신 진흥 및 융합 활성화 등에 관한 특별법(법률)(제20000호)(20250101)', RAD = '전파법(법률)(제21065호)(20260102)';
  var pk = function (q, rbk, ex) { return RC.pickNamedArticles(RC.namedArticleRefs(q), rbk, ex).map(function (p) { return p.doc_name.split('(')[0] + ' ' + p.key; }); };
  // 10-15 실측 버그: 종전엔 줄인 이름의 끝 낱말 「특별법」이 제19조를 가진 유일한 …특별법(정보통신융합법)에 붙었다 — #315 D4(2026-10-16)부터 「인공지능 데이터센터 특별법」은
  // 약칭 열쇠라 약칭으로만 맞고(그 법령 문서군이 없으면 못 맞춤), 한 낱말 꼬리 「특별법」도 앞 낱말이 이름 낱말이면 끝 일치하지 않는다(D3)
  eq('pickNamedArticles 줄인 이름 「인공지능 데이터센터 특별법」이 다른 …특별법 제19조에 붙지 않음(10-15 실측 버그, #315 D4·D3)',
    pk('인공지능 데이터센터 특별법 제19조', { '19조': [{ doc_name: ICT, article_no: '19조(x)' }] }), []);
  eq('pickNamedArticles extraFams + 그 법령 행 → 시행 전 제정 법령으로 맞춤',
    pk('인공지능 데이터센터 특별법 제19조', { '19조': [{ doc_name: ICT, article_no: '19조(x)' }, { doc_name: D, article_no: '19조(「분산에너지 활성화 특별법」에 관한 특례)' }] }, [FAM]), [FAM + ' 19조']);
  eq('pickNamedArticles extraFams — 그 번호가 없는 법령이면 다른 법 조도 안 고름(정식 이름으로도 종전엔 오선택)',
    pk(FAM + ' 제37조', { '37조': [{ doc_name: ICT, article_no: '37조(x)' }] }, [FAM]), []);
  eq('pickNamedArticles extraFams — 다른 법령 이름은 그대로', pk('전파법 제16조', { '16조': [{ doc_name: RAD, article_no: '16조(재할당)' }] }, [FAM]), ['전파법 16조']);
  var pdocs = [{ doc_name: D, law_name: FAM, law_no: '21759', enf_date: '20270310' }];
  var pkeys = rows.map(function (r) { return { doc_name: D, article_no: r.article_no }; });
  var mkPend = function (docs) { return { docs: function () { return Promise.resolve(docs); }, keyRows: function () { return Promise.resolve(pkeys); }, today: '20261015' }; };
  var artCalls = [];
  var art = function (d, k) { artCalls.push(d.split('(')[0] + ' ' + k); return Promise.resolve([{ id: 99, doc_name: d, article_no: k + '(x)', chunk_index: 1, content: 'x' }]); };
  var krows = function (k) { return Promise.resolve(k === '16조' ? [{ doc_name: RAD, article_no: '16조(재할당)' }] : [{ doc_name: ICT, article_no: k + '(x)' }]); };
  var fn = await RC.fetchNamedArticles('전파법 제16조와 인공지능 데이터센터 특별법 제18조', krows, art, mkPend(pdocs));
  eq('fetchNamedArticles pend — 현행은 조문을 가져오고 시행 전 제정 법령은 pendingNamed로만(조문 조회 안 함)',
    [fn.map(function (r) { return r.doc_name.split('(')[0]; }), fn.pendingNamed, artCalls], [['전파법'], [{ doc_name: D, key: '18조' }], ['전파법 16조']]);
  var fn0 = await RC.fetchNamedArticles('전파법 제16조', krows, art, mkPend([]));
  eq('fetchNamedArticles pend — 그런 법령이 없으면 종전과 같고 pendingNamed 빈 배열', [fn0.length, fn0.pendingNamed], [1, []]);
  var fnPast = await RC.fetchNamedArticles('인공지능 데이터센터 특별법 제18조', krows, art, Object.assign(mkPend(pdocs), { today: '20270310' }));
  eq('fetchNamedArticles pend — 시행일이 지난 행(승격 대기)은 넣지 않음', fnPast.pendingNamed, []);
  var fnFail = await RC.fetchNamedArticles('인공지능 데이터센터 특별법 제18조', krows, art, { docs: function () { return Promise.reject(new Error('x')); }, keyRows: function () { return []; }, today: '20261015' });
  eq('fetchNamedArticles pend — 목록 조회 실패는 지목 없음(종전 고르기 그대로 — #315 D4 뒤엔 다른 …특별법에 붙던 오선택도 없음)', [fnFail.pendingNamed, fnFail.map(function (r) { return r.doc_name.split('(')[0]; })], [[], []]);
  var curSame = await RC.fetchNamedArticles('인공지능 데이터센터 특별법 제18조', function () { return Promise.resolve([{ doc_name: '인공지능 데이터센터 산업 진흥에 관한 특별법(법률)(제1호)(20200101)', article_no: '18조(옛)' }]); }, art, mkPend(pdocs));
  eq('fetchNamedArticles pend — 같은 문서군의 현행 조문이 있으면 시행 전 제정 법령으로 보지 않음', curSame.pendingNamed, []);

  var nm = RC.pickPendingNew([Object.assign({}, law, { named: ['18조'] })], [], '20261015');
  eq('pickPendingNew 지목(G0) — 요약·유사도 없이도 싣고 gate named, 지목 조 기록', [nm.length, nm[0].gate, nm[0].whole, nm[0].named], [1, 'named', true, ['18조']]);
  eq('pickPendingNew 지목한 조가 그 법령에 없으면 G0 아님', RC.pickPendingNew([Object.assign({}, law, { named: ['40조'] })], [], '20261015').length, 0);
  var nmPart = RC.pickPendingNew([Object.assign({}, law, { named: ['19조'] })], kb, '20261015', { maxChars: 200 });
  eq('pickPendingNew 예산 넘으면 지목한 조 먼저(유사도 낮아도 — 지목 없으면 5조, 있으면 19조)', [nmPart[0].gate, nmPart[0].articles.map(function (a) { return a.key; }), nmPart[0].named], ['named', ['10조', '18조', '19조'], ['19조']]);
  var tn = RC.buildPendingNewContext(nm);
  ok('buildPendingNewContext 지목 — 머리 줄·사용 지침 한 줄', tn.indexOf('· 본칙 전문 · 질문이 지목한 조문: 제18조\n') > 0 && /번호로 지목했습니다/.test(tn), tn.slice(0, 300));
  ok('buildPendingNewContext 지목 없으면 지목 문구 없음(종전 글자)', t1.indexOf('지목') < 0);
  var fpn = await RC.fetchPendingNew(Object.assign({}, f, { named: function () { return Promise.resolve(Object.assign([], { pendingNamed: [{ doc_name: D, key: '18조' }] })); } }), Promise.resolve([]), '20261015');
  eq('fetchPendingNew f.named(pendingNamed) → G0', [fpn.gate, fpn.laws[0].named, fpn.ids.length], ['named', ['18조'], 7]);
  var fpnErr = await RC.fetchPendingNew(Object.assign({}, f, { named: function () { return Promise.reject(new Error('x')); } }), Promise.resolve(kb), '20261015');
  eq('fetchPendingNew f.named 실패는 지목 없음(G1 그대로)', [fpnErr.gate, fpnErr.laws[0].named], ['kb', []]);
})();

// ── 사업자 이용약관 게이트(#312-보론, 설계 local_docs/약관등록_261015/게이트_설계.md §2-3·§3·§5-4) ──
(function () {
  var C = JSON.parse(fs.readFileSync(path.join(ROOT, 'tests', 'fixtures', 'yak_gate_cases.json'), 'utf8'));
  eq('약관 게이트 list = 공유 사례 파일 list(사내 이식본과 같은 원본)', RC.YAK_GATE_OPTS.list, C.list);
  eq('약관 게이트 기본 on·mode gate', [RC.YAK_GATE_OPTS.on, RC.YAK_GATE_OPTS.mode], [true, 'gate']);
  var bad = C.cases.filter(function (c) { var g = RC.yakGateWanted(c.q); return g.pass !== c.pass || JSON.stringify(g.words) !== JSON.stringify(c.words); });
  eq('약관 게이트 공유 사례 ' + C.cases.length + '개(검산 꼴 35·약관 20·dev 21·사내 33)', bad.map(function (c) { return c.id; }), []);
  var cnt = function (set) { return C.cases.filter(function (c) { return c.set === set && c.pass; }).length; };
  eq('약관 게이트 통과 수 — 검산 꼴 18/35·약관 19/20(눈가림 y11만 막힘)·dev 0/21·사내 1/33(i27 번호이동)', [cnt('form'), cnt('yak'), cnt('dev'), cnt('i33')], [18, 19, 0, 1]);
  eq('약관 문서 판별(문서명 첫 괄호 (약관))', C.docs.map(function (d) { return RC.isYakDoc(d.doc_name); }), C.docs.map(function (d) { return d.yak; }));
  eq('앞 글자 제한이 먹은 글자는 기록에서 뗌', [RC.yakGateWanted('즉시환불받나').words, RC.yakGateWanted('통화 품질 문제로 해지하면').words, RC.yakGateWanted('품질 저하 시 보상').words], [['환불'], ['해지'], ['보상']]);
  // mode·on·list 바꾸기(회귀 하네스 --core-opts가 하는 것) — 끝나면 되돌린다
  var keep = Object.assign({}, RC.YAK_GATE_OPTS);
  try {
    RC.YAK_GATE_OPTS.mode = 'allow';
    var a = RC.yakGateWanted('전파사용료 감면 대상');
    RC.YAK_GATE_OPTS.mode = 'block';
    var b = RC.yakGateWanted('이용약관 제32조 손해배상');
    RC.YAK_GATE_OPTS.mode = 'gate'; RC.YAK_GATE_OPTS.on = false;
    var c = RC.yakGateWanted('전파사용료 감면 대상');
    RC.YAK_GATE_OPTS.on = true; RC.YAK_GATE_OPTS.list = keep.list + '|커버리지';
    var d = RC.yakGateWanted('5G 커버리지 맵 공개 항목');
    RC.YAK_GATE_OPTS.list = '';
    var e = RC.yakGateWanted('이용약관 제32조');
    eq('약관 게이트 mode allow·block·on=false·list 덮어쓰기(G1 꼴)·빈 list는 막음', [a.pass, a.mode, b.pass, b.words, c.pass, c.mode, d.pass, d.words, e.pass],
       [true, 'allow', false, ['약관', '손해배상'], true, 'allow', true, ['커버리지'], false]);
  } finally { Object.assign(RC.YAK_GATE_OPTS, keep); }
  eq('약관 게이트 되돌림 뒤 다시 gate', RC.yakGateWanted('5G 커버리지 맵 공개 항목').pass, false);
  // 행 거르기 — 막히면 약관 행만 빼고 새 배열, 통과면 그대로, 입력은 안 바꿈
  var Y = 'SK텔레콤 5G 이용약관(약관)(2026.8)(20260826)', L = '전파법(법률)(제1호)(20260101)';
  var rows = [{ id: 1, doc_name: L }, { id: 2, doc_name: Y }, { id: 3, doc_name: L }];
  var blocked = RC.dropYakRows(rows, false), passed = RC.dropYakRows(rows, true);
  eq('dropYakRows 막힘 → 약관 행 제외(새 배열)·통과 → 그대로·입력 불변', [blocked.map(function (r) { return r.id; }), passed === rows, rows.length, RC.dropYakRows(null, false)], [[1, 3], true, 3, []]);
  // search_meta 한 행 — 세 입구가 dropped를 더하고, 낱말도 지운 행도 없으면 안 남긴다
  var meta = [{ fn: 'search_chunks_trgm', ms: 1, rows: 0, error: null }];
  var gB = RC.yakGateWanted('전파사용료 감면'), gP = RC.yakGateWanted('위약금 면제 사유');
  RC.yakGateNote(meta, gB, 0);
  var m0 = meta.length;
  RC.yakGateNote(meta, gB, 2); RC.yakGateNote(meta, gB, 1); RC.yakGateNote(null, gB, 5);
  var meta2 = []; RC.yakGateNote(meta2, gP, 0);
  RC.YAK_GATE_OPTS.mode = 'block'; var gK = RC.yakGateWanted('x'); RC.YAK_GATE_OPTS.mode = 'gate';
  var meta3 = []; RC.yakGateNote(meta3, gK, 4);
  eq('yakGateNote — 아무것도 없으면 안 남김·dropped 합산·통과 낱말 기록·측정 mode 표시', [m0, meta[1], meta2[0], meta3[0]],
     [1, { fn: 'yak_gate', pass: false, words: [], dropped: 3 }, { fn: 'yak_gate', pass: true, words: ['위약금'], dropped: 0 }, { fn: 'yak_gate', pass: false, words: [], dropped: 4, mode: 'block' }]);
  // ⓓ 별표 인용 수집 — 약관 문서의 「별표 N」 인용은 건너뜀(통과 여부와 무관)
  eq('annexWanted — 약관 조의 별표 인용은 건너뜀(ⓓ)', RC.annexWanted([{ doc_name: Y, article_no: '43조(위약금 면제)', content: '[별표2]에 따른 위약금' },
    { doc_name: L, article_no: '14조(x)', content: '별표 3에 따라 산정한다' }]), [{ doc_name: L, no: '3' }]);
  // 두 판 네 입구(ⓐⓑⓒⓓ) — 한쪽만 고치지 말 것(구조 확인)
  var app = fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8');
  var ragTs = fs.readFileSync(path.join(ROOT, 'supabase', 'functions', '_shared', 'rag.ts'), 'utf8');
  var n = function (s, re) { return (s.match(re) || []).length; };
  // ⓓ는 2026-12-08부터 두 파일이 같이 부르는 RagCore.fetchAnnexUnits → annexWanted 안에서 거른다(바로 위 검사) — 두 파일은 별표 인용 고리를 직접 돌지 않는다
  eq('app.js 약관 게이트 — 입구 ⓐⓑⓒ(yakDropRows 3)·ⓓ(별표 인용은 RagCore.fetchAnnexUnits 한 번, 자체 고리 없음)', [n(app, /(?<!function )yakDropRows\(/g), n(app, /RagCore\.fetchAnnexUnits\(chunks, asked, /g), n(app, /wanted\.slice\(0, ANNEX_MAX_UNITS\)/g)], [3, 1, 0]);
  eq('rag.ts 약관 게이트 — 입구 ⓐⓑⓒ + /law 의미·요약층 다리(yakDropRows 5)·ⓓ(RagCore.fetchAnnexUnits 한 번, 자체 고리 없음)', [n(ragTs, /(?<!function )yakDropRows(?:<\w+>)?\(/g), n(ragTs, /RagCore\.fetchAnnexUnits\(chunks, asked, /g), n(ragTs, /wanted\.slice\(0, ANNEX_MAX_UNITS\)/g)], [5, 1, 0]);
})();

// ── 사업자 이용약관 구역(#312-보론2, (D) — 판정 local_docs/약관등록_261015/D안_판정_261016.md §3·§5·§7) ──
var yakSectionTests = (async function () {
  var C = JSON.parse(fs.readFileSync(path.join(ROOT, 'tests', 'fixtures', 'yak_section_cases.json'), 'utf8'));
  var O = RC.YAK_SECTION_OPTS, DOC = O.docs[0];
  eq('약관 구역 기본값(판정 §3-1)', [O.on, O.maxArticles, O.simGap, O.minSim, O.maxChars, O.maxDocs, O.matchCount, O.docs.length, DOC.name, DOC.chunks],
    [true, 3, 0.12, 0.25, 10000, 2, 120, 1, 'SK텔레콤 5G 이용약관(약관)(2026.8)(20260826)', 98]);
  // 조별 유사도 표로 조각을 합성 — 한 조 = 머리 조각 + (글자가 길면) 이어지는 조각 하나
  var nextId = 1;
  var synth = function (arts) {
    var rows = [], ci = 0;
    arts.slice().sort(function (a, b) { return Number(a.key.replace(/\D.*/, '')) - Number(b.key.replace(/\D.*/, '')); }).forEach(function (a) {
      var head = '제' + a.key + '(제목)\n', n = Math.max(a.chars - head.length, 1);
      var first = Math.min(n, 400);
      rows.push({ id: nextId++, doc_name: DOC.name, chunk_index: ci++, article_no: a.key + '(제목)', content: head + 'ㄱ'.repeat(first), similarity: a.sim });
      if (n > first) rows.push({ id: nextId++, doc_name: DOC.name, chunk_index: ci++, article_no: a.key + '(제목)', content: 'ㄴ'.repeat(n - first), similarity: a.sim - 0.01 });
    });
    return rows;
  };
  var bad = C.cases.filter(function (c) {
    var p = RC.pickYakArticles([{ doc: DOC, rows: synth(c.arts) }]);
    return JSON.stringify(p.length ? p[0].articles.map(function (a) { return a.key; }) : []) !== JSON.stringify(c.expect);
  });
  eq('pickYakArticles y01~y20 고정 사례(' + C.cases.length + '개) — 고른 조가 같음', bad.map(function (c) { return c.id; }), []);
  eq('pickYakArticles y01~y20 목표 조가 전부 구역 안(규칙을 정한 표본 — 구현 검사)', C.cases.filter(function (c) { return c.targetIn.length !== (c.target || []).length; }).map(function (c) { return c.id; }), []);
  var A = function (key, sim, chars) { return { key: key, sim: sim, chars: chars }; };
  var keys = function (p) { return p.length ? p[0].articles.map(function (a) { return a.key; }) : []; };
  eq('pickYakArticles 바닥 — 1위가 0.25 미만이면 안 실음(사례형 0.152 꼴)', keys(RC.pickYakArticles([{ doc: DOC, rows: synth([A('9조', 0.152, 3500), A('5조', 0.125, 2000)]) }])), []);
  eq('pickYakArticles 바닥 — 1위만 넘고 2·3위가 gap 안이어도 0.25 미만이면 뺌', keys(RC.pickYakArticles([{ doc: DOC, rows: synth([A('32조', 0.316, 950), A('24조', 0.261, 500), A('31조', 0.246, 900)]) }])), ['24조', '32조']);
  eq('pickYakArticles gap — 1위 − 0.12 미만은 뺌(경계 바로 안은 남김)', keys(RC.pickYakArticles([{ doc: DOC, rows: synth([A('32조', 0.60, 900), A('38조', 0.4801, 600), A('20조', 0.4799, 600)]) }])), ['32조', '38조']);
  eq('pickYakArticles 예산 — 1위는 예산 무관, 넘는 조는 건너뛰고 다음 후보(상위 3 안)', keys(RC.pickYakArticles([{ doc: DOC, rows: synth([A('9조', 0.60, 9000), A('19조', 0.59, 3000), A('15조', 0.58, 900), A('62조', 0.57, 100)]) }])), ['9조', '15조']);
  eq('pickYakArticles 1위 하나가 예산보다 길어도 실음', keys(RC.pickYakArticles([{ doc: DOC, rows: synth([A('9조', 0.60, 12000)]) }])), ['9조']);
  eq('pickYakArticles 동점은 조 번호 순으로 순위', keys(RC.pickYakArticles([{ doc: DOC, rows: synth([A('40조', 0.5, 100), A('4조', 0.5, 100), A('14조', 0.5, 100), A('3조', 0.5, 100)]) }], { maxArticles: 2 })), ['3조', '4조']);
  var DOC2 = { name: 'KT 5G 이용약관(약관)(2026.9)(20260901)', chunks: 4, articles: 4, title: 'KT 5G 이용약관', label: 'KT 5G 이용약관', desc: 'KT가 정한 5G 서비스 이용계약 조건' };
  var two = RC.pickYakArticles([{ doc: DOC2, rows: synth([A('1조', 0.40, 6000), A('2조', 0.39, 100)]).map(function (r) { return Object.assign(r, { doc_name: DOC2.name }); }) },
    { doc: DOC, rows: synth([A('32조', 0.60, 5000), A('38조', 0.59, 100)]) }]);
  eq('pickYakArticles 문서 둘 — 1위 높은 문서부터·예산은 합계(둘째 문서 1위도 예산 안에서만)', two.map(function (p) { return [p.doc.title, p.articles.map(function (a) { return a.key; })]; }),
    [['SK텔레콤 5G 이용약관', ['32조', '38조']], ['KT 5G 이용약관', ['2조']]]);
  // 구역 글
  var p1 = RC.pickYakArticles([{ doc: DOC, rows: synth([A('32조', 0.316, 950), A('24조', 0.261, 500)]) }]);
  var t1 = RC.buildYakContext(p1, ['손해배상', '통화품질']);
  ok('buildYakContext 머리 줄·낱말·조 수·「■ 제N조」·사용 지침 5줄', t1.indexOf('\n\n---\n\n[사업자 이용약관 — 법령 아님] SK텔레콤 5G 이용약관(2026년 8월 판 본문 · 별표·요금표·부칙은 미등록)\n질문에 약관 관련 낱말(손해배상·통화품질)이 있어 따로 실은, SK텔레콤이 정한 5G 서비스 이용계약 조건입니다.') === 0
    && t1.indexOf('질문과 가까운 조문 2개(본문 63개 조 중).\n\n■ 제24조(제목)\n') > 0 && t1.indexOf('\n\n■ 제32조(제목)\n') > 0
    && (t1.split('[사용 지침]\n')[1] || '').split('\n').filter(function (l) { return /^- /.test(l); }).length === 5
    && t1.indexOf('[원문 확인됨: SK텔레콤 5G 이용약관 제32조제1항]') > 0 && t1.indexOf('[3G·LTE 약관 미등록 — 확인 필요]') > 0 && t1.indexOf('「[별표 N]」') > 0, t1.slice(0, 500));
  eq('buildYakContext 빈 입력 → 빈 문자열(구역 없는 프롬프트는 바이트 같음)', [RC.buildYakContext([], ['약관']), RC.buildYakContext(null)], ['', '']);
  // fetchYakSection 흐름
  var full = synth(C.cases[0].arts);   // y01 표 — 8조
  while (full.length < 98) full.push({ id: nextId++, doc_name: DOC.name, chunk_index: 100 + full.length, article_no: (100 + full.length) + '조(채움)', content: '제' + (100 + full.length) + '조(채움)\nx', similarity: 0.1 });
  var calls = [];
  var f = { docRows: function (d, n) { calls.push(['rows', d, n]); return Promise.resolve(full); }, approved: function (d) { calls.push(['appr', d]); return Promise.resolve(false); } };
  var r1 = await RC.fetchYakSection(f, '5G 통화품질 장애로 손해배상은 어떻게 받나요');
  eq('fetchYakSection 낱말 통과 → 조회 둘·조 고름·approved false·오류 없음', [calls.map(function (c) { return c[0]; }).sort(), calls.filter(function (c) { return c[0] === 'rows'; })[0][2], r1.keys, r1.words, r1.approved, r1.error, r1.docs, r1.top],
    [['appr', 'rows'], 120, ['32조'], ['통화품질', '손해배상'], false, null, 1, 0.598]);
  eq('fetchYakSection 조각 id·chunks는 조 번호 순·조 안 조각 순, chars = 실은 본문 글자', [r1.ids.length, r1.chunks.length, r1.chunks[0].doc_name, r1.chars], [r1.chunks.length, r1.ids.length, DOC.name, 955]);   // 합성 두 조각이 줄바꿈 하나로 이어진다(954 + 1)
  calls = [];
  var r0 = await RC.fetchYakSection(f, '전파사용료 감면 대상은?');
  eq('fetchYakSection 낱말 없음 → 조회 0·빈 구역·docs 0', [calls.length, r0.text, r0.docs, r0.ids], [0, '', 0, []]);
  var keepO = Object.assign({}, RC.YAK_GATE_OPTS);
  try {
    RC.YAK_GATE_OPTS.mode = 'allow';
    calls = [];
    var ra = await RC.fetchYakSection(f, '전파사용료 감면 대상은?');
    RC.YAK_GATE_OPTS.mode = 'block';
    var rb = await RC.fetchYakSection(f, '위약금 면제 사유');
    eq('fetchYakSection 게이트 mode와 무관 — allow라도 낱말 없으면 빈 구역, block이라도 낱말 있으면 실음', [calls.filter(function (c) { return c[0] === 'rows'; }).length, ra.text, rb.docs, rb.words], [1, '', 1, ['위약금']]);
  } finally { Object.assign(RC.YAK_GATE_OPTS, keepO); }
  var rn = await RC.fetchYakSection({ docRows: function () { return Promise.resolve(full.slice(0, 97)); }, approved: function () { return Promise.resolve(false); } }, '위약금 얼마');
  eq('fetchYakSection 조각 수 불일치(97≠98) → 구역 비움 + error', [rn.text, rn.ids, /조각 97≠98/.test(rn.error || '')], ['', [], true]);
  var rt = await RC.fetchYakSection({ docRows: function () { return Promise.reject(new Error('57014')); }, approved: function () { return Promise.resolve(false); } }, '위약금 얼마');
  eq('fetchYakSection 조각 조회 실패 → 빈 구역 + error', [rt.text, /57014/.test(rt.error || '')], ['', true]);
  var rp = await RC.fetchYakSection({ docRows: function () { return Promise.resolve(full); }, approved: function () { return Promise.resolve(true); } }, '통화품질 손해배상');
  eq('fetchYakSection 문서가 승인돼 있으면 비움(approved true — 검색에 이미 들어온다)', [rp.text, rp.approved, rp.docs], ['', true, 1]);
  var ru = await RC.fetchYakSection({ docRows: function () { return Promise.resolve(full); }, approved: function () { return Promise.reject(new Error('x')); } }, '통화품질 손해배상');
  eq('fetchYakSection 승인 확인 실패 → fail-open(싣고 approved unknown)', [ru.keys, ru.approved], [['32조'], 'unknown']);
  eq('fetchYakSection on:false → 빈 구역(조회 안 함)', (await RC.fetchYakSection({ docRows: function () { throw new Error('불리면 안 됨'); } }, '위약금', { on: false })).docs, 0);
  // 두 판 조립 구조 — 한쪽만 고치지 말 것
  var app = fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8');
  var ragTs = fs.readFileSync(path.join(ROOT, 'supabase', 'functions', '_shared', 'rag.ts'), 'utf8');
  var n = function (s, re) { return (s.match(re) || []).length; };
  eq('app.js 약관 구역 — 가드·조립 자리(시행 전 제정 법령 뒤)·restLen 밖', [n(app, /typeof RagCore\.fetchYakSection === 'function'/g), n(app, /ctx\.pendingNewContext \+ ctx\.yakContext \+ ctx\.kbContext/g), /restLen = \[[^\]]*yak/.test(app)], [1, 1, false]);
  eq('rag.ts 약관 구역 — 공통 함수 한 곳(startYakSection)을 자문·/law 두 곳에서, 자리는 pendingNew 뒤', [n(ragTs, /RagCore\.fetchYakSection\(/g), n(ragTs, /= startYakSection\(sb, /g), n(ragTs, /pendingNew\.text \+ yak\.text \+ buildKbContext\(kb\)/g), n(ragTs, /if \(yak\.text\) ctxParts\.push/g)], [1, 2, 1, 1]);
})();

// ── 관련 법령 체계(관계도 주제) 구역(#329) ──
var topicTests = (async function () {
  // 조 글자 찾기 — 「제5조」가 「제5조의2」·「제50조」에 걸리지 않고, 「제5조의 규정」·「제5조①」·「제5조제3항」에는 걸린다
  var r5 = RC.topicArtRe('5조'), r52 = RC.topicArtRe('5조의2');
  eq('topicArtRe 경계', [r5.test('제5조①'), r5.test('(제5조)'), r5.test('제5조제3항'), r5.test('제5조의 규정'), r5.test('제5조의2'), r5.test('제50조'), r5.test('제15조'),
    r52.test('제5조의2제1항'), r52.test('제5조의20'), r52.test('제5조')], [true, true, true, true, false, false, false, true, false, false]);
  // 근거 = 조 단위만(별표·부칙·보도자료 제외), (법령군, 조) 중복 없이, extra → spill → rag 순
  var bases = RC.topicBases({
    extra: [{ doc_name: '전기통신사업법(법률)(제21503호)(20261001)', article_no: '50조(금지행위)' }, { doc_name: '전기통신사업법(법률)(제21503호)(20261001)', article_no: '50조(금지행위)' }],
    spill: [{ doc_name: '전기통신사업법 시행령(대통령령)(제36735호)(20261001)', article_no: '별표 4' }],
    rag: [{ doc_name: '전기통신사업법 시행령(대통령령)(제36735호)(20261001)', article_no: '42조(금지행위의 유형 및 기준)' }, { doc_name: '보도자료_2026.md', article_no: null },
      { doc_name: '전기통신사업법(법률)(제21503호)(20261001)', article_no: '부칙 제1조' },
      { doc_name: '결합판매의 금지행위 세부 유형 및 심사기준(방송미디어통신위원회고시)(제2026-11호)(20260518)', article_no: '1조(목적)' }]
  });
  eq('topicBases 조만·중복 없이', bases, [{ fam: '전기통신사업법', key: '50조' }, { fam: '전기통신사업법시행령', key: '42조' }, { fam: '결합판매의금지행위세부유형및심사기준', key: '1조' }]);
  // 원본 행 → 주제별 엣지: 방향 무관(주제가 끝인 엣지도), 주제↔주제·끝 노드 행 없음은 버림, 같은 엣지 id는 한 번
  var raw = {
    topics: [{ id: 1, name: '금지행위 규제', description: '사업법 제50조 금지행위 체계' }, { id: 2, name: '결합판매', description: '' }, { id: 3, name: '요금 인가', description: '' }],
    edges: [
      { id: 10, source_id: 1, target_id: 100, description: '금지행위(제50조①)·시정조치(제52조)', weight: 3 },
      { id: 11, source_id: 1, target_id: 101, description: '금지행위의 유형·기준(제42조①·별표 4)', weight: 1 },
      { id: 12, source_id: 1, target_id: 102, description: '법 제53조 위임 — 과징금 산정 세부기준(제1조)', weight: 2 },
      { id: 13, source_id: 1, target_id: 103, description: '결합판매 세부 유형(제1조)', weight: 2 },
      { id: 14, source_id: 104, target_id: 1, description: '[인접 제도] 제3조 위탁', weight: 1 },
      { id: 15, source_id: 1, target_id: 2, description: '주제끼리', weight: 1 },
      { id: 16, source_id: 1, target_id: 999, description: '끝 노드 행 없음', weight: 1 },
      { id: 10, source_id: 1, target_id: 100, description: '금지행위(제50조①)·시정조치(제52조)', weight: 3 },
      { id: 20, source_id: 2, target_id: 100, description: '결합판매 금지(제50조①5호)', weight: 1 },
      { id: 21, source_id: 2, target_id: 103, description: '심사기준', weight: 1 },
      { id: 30, source_id: 3, target_id: 100, description: '요금 인가(제28조)', weight: 1 }
    ],
    nodes: [
      { id: 100, name: '전기통신사업법', node_type: 'law', doc_name: '전기통신사업법(법률)(제21503호)(20261001)' },
      { id: 101, name: '전기통신사업법 시행령', node_type: 'decree', doc_name: '전기통신사업법 시행령(대통령령)(제36735호)(20261001)' },
      { id: 102, name: '금지행위 위반에 대한 과징금 부과 세부기준', node_type: 'notice', doc_name: '금지행위 위반에 대한 과징금 부과 세부기준(방송미디어통신위원회고시)(제2026-11호)(20260518)' },
      { id: 103, name: '결합판매의 금지행위 세부 유형 및 심사기준', node_type: 'notice', doc_name: null },
      { id: 104, name: '개인정보 보호법', node_type: 'law', doc_name: null }
    ]
  };
  var g = RC.topicGraph(raw);
  eq('topicGraph 방향 무관·주제끼리/끝 노드 없음/중복 id 버림', g.edges.map(function (e) { return e.topic_id + ':' + e.name; }),
    ['1:전기통신사업법', '1:전기통신사업법 시행령', '1:금지행위 위반에 대한 과징금 부과 세부기준', '1:결합판매의 금지행위 세부 유형 및 심사기준', '1:개인정보 보호법',
      '2:전기통신사업법', '2:결합판매의 금지행위 세부 유형 및 심사기준', '3:전기통신사업법']);
  // 고르기(D1′) — df: 사업법 제50조는 주제 1·2에 적혀 df 2(값 0.5), 시행령 제42조·결합판매 고시 제1조는 df 1. 금지행위 = 0.5 + 1 + 1 = 2.5(raw 3),
  // 결합판매 = 0.5(raw 1 — raw 문턱 미달), 요금 인가 0. 고시 엣지의 「법 제53조」는 끝 노드가 고시라 안 센다
  eq('topicDf 주제 수(관계도 전체)', [RC.topicDf(g.edges, '전기통신사업법', '50조'), RC.topicDf(g.edges, '전기통신사업법시행령', '42조'), RC.topicDf(g.edges, '결합판매의금지행위세부유형및심사기준', '1조')], [2, 1, 1]);
  var pk = RC.pickTopics(bases, g.topics, g.edges);
  eq('pickTopics 금지행위 2.5(raw 3) — 결합판매는 raw 1', [pk.picked.map(function (t) { return t.name + ':' + t.score + '/' + t.raw; }), pk.best, pk.bestRaw, pk.cands, pk.blocked], [['금지행위 규제:2.5/3'], 2.5, 3, 1, false]);
  // D1′ 축 — 희소 가중·raw 문턱·1e-9 여유·1위 우위 2배·형제(부분집합/Jaccard)·같은 점수 이름순·1개
  var T = function (id, name) { return { id: id, name: name, description: '' }; };
  var FAM = { 201: '가법', 202: '나법', 203: '다법', 204: '라법', 205: '마법', 206: '바법' };
  var mk = function (tid, end, desc) { var f = FAM[end] || ('법' + end); return { topic_id: tid, end_id: end, name: f, node_type: 'law', doc_name: f + '(법률)', description: desc, weight: 1 }; };
  var BB = function (list) { return list.map(function (x) { return { fam: x[0], key: x[1] }; }); };
  var lo = RC.pickTopics(BB([['가법', '1조'], ['가법', '2조']]), [T(1, '하나'), T(2, '둘')], [mk(1, 201, '제1조'), mk(1, 201, '제2조'), mk(2, 201, '제1조')]);
  eq('pickTopics 희소 가중 — 제1조 df 2(0.5)+제2조 df 1(1) = 1.5 < 2.0 → 없음', [lo.picked.length, lo.best, lo.bestRaw, lo.cands], [0, 1.5, 2, 0]);
  var six = [1, 2, 3, 4, 5, 6].map(function (i) { return mk(1, 200 + i, '제1조'); }).concat([mk(2, 301, '제1조'), mk(3, 302, '제1조')]);
  six.forEach(function (e) { e.doc_name = '가법(법률)'; });
  var ep = RC.pickTopics(BB([['가법', '1조']]), [T(1, '여섯'), T(2, '둘'), T(3, '셋')], six);
  eq('pickTopics 1e-9 여유 — 1/3 여섯 번(1.999…)도 2.0 통과', [ep.picked.map(function (t) { return t.name; }), ep.picked[0].score < 2], [['여섯'], true]);
  eq('pickTopics raw ≥ 2 먼저 — need를 낮춰도 raw 1은 안 됨', RC.pickTopics(BB([['가법', '7조']]), [T(1, '하나')], [mk(1, 201, '제7조')], { need: 0.5 }).cands, 0);
  var dom = function (t2edges) {
    return RC.pickTopics(BB([['가법', '1조'], ['나법', '1조'], ['다법', '1조'], ['가법', '2조'], ['나법', '2조'], ['마법', '2조'], ['바법', '2조']]), [T(1, '일'), T(2, '이')],
      [mk(1, 201, '제1조'), mk(1, 202, '제1조'), mk(1, 203, '제1조')].concat(t2edges));
  };
  var dB = dom([mk(2, 205, '제2조'), mk(2, 206, '제2조')]);
  eq('pickTopics 1위 우위 — 3 < 2×2, 형제 아님 → 구역 없음', [dB.picked.length, dB.blocked, dB.cands], [0, true, 2]);
  var dJ = dom([mk(2, 201, '제2조'), mk(2, 202, '제2조'), mk(2, 204, '제9조')]);
  eq('pickTopics 형제(끝 노드 Jaccard 2/4 = 0.5) → 1위만', [dJ.picked.map(function (t) { return t.name; }), dJ.blocked], [['일'], false]);
  var dS = RC.pickTopics(BB([['가법', '1조'], ['다법', '3조'], ['라법', '4조']]), [T(1, '일'), T(2, '이')],
    [mk(1, 201, '제1조'), mk(1, 203, '제3조'), mk(1, 204, '제4조'), mk(2, 211, '제1조'), mk(2, 212, '제1조'), mk(2, 213, '제1조'), mk(2, 214, '제1조')].map(function (e) { if (e.end_id > 210) e.doc_name = '가법(법률)'; return e; }));
  eq('pickTopics 형제(2위 적중 근거 ⊆ 1위) → 1위만(2.5 대 2.0)', [dS.picked.map(function (t) { return t.name + ':' + t.score; }), dS.blocked], [['일:2.5'], false]);
  var d2 = RC.pickTopics(BB([['가법', '1조'], ['나법', '1조'], ['다법', '1조'], ['라법', '1조'], ['마법', '2조'], ['바법', '2조']]), [T(1, '일'), T(2, '이')],
    [mk(1, 201, '제1조'), mk(1, 202, '제1조'), mk(1, 203, '제1조'), mk(1, 204, '제1조'), mk(2, 205, '제2조'), mk(2, 206, '제2조')]);
  eq('pickTopics 정확히 2배(4 대 2)는 통과 · 1개만', [d2.picked.map(function (t) { return t.name; }), d2.blocked], [['일'], false]);
  var tie = RC.pickTopics(BB([['가법', '1조'], ['나법', '1조'], ['가법', '2조'], ['나법', '2조']]), [T(1, '나'), T(2, '가')],
    [mk(1, 201, '제1조'), mk(1, 202, '제1조'), mk(2, 201, '제2조'), mk(2, 202, '제2조')]);
  eq('pickTopics 같은 점수(형제)는 이름 코드 포인트 순', tie.picked.map(function (t) { return t.name; }), ['가']);
  // 글 — 줄 순서(weight → 종류 → 이름), 같은 이름 한 줄, 있음/미수록, 머리·지침 글자 고정
  var present = RC.topicPresentFams([{ doc_name: '전기통신사업법(법률)(제21503호)(20261001)' }], ['전기통신사업법 시행령 별표 4']);
  eq('topicPresentFams 조각·별표 출처의 법령군(빈칸 뺀 꼴)', Object.keys(present).sort(), ['전기통신사업법', '전기통신사업법시행령']);
  var ctx = RC.buildTopicContext(pk.picked, present);
  var want = '\n\n---\n\n[관련 법령 체계 — 근거 조문이 속한 제도의 법령·고시 목록(관계도 자료, 조문 원문 아님)]\n'
    + '아래는 위 근거 조문과 이어진 제도(관계도 주제)에 어떤 법령·고시·훈령이 있고 각각 무슨 역할인지의 목록입니다. 설명은 관계도 자료(자동 생성 포함)이며 조문 원문이 아닙니다.\n\n'
    + '■ 주제 「금지행위 규제」 — 사업법 제50조 금지행위 체계\n'
    + '- 전기통신사업법(법률)(제21503호)(20261001) — 금지행위(제50조①)·시정조치(제52조) 〔원문: 위 참조 자료에 있음〕\n'
    + '- 결합판매의 금지행위 세부 유형 및 심사기준 — 결합판매 세부 유형(제1조) 〔이번 검색 자료에 원문 없음 — 이름·역할만〕\n'
    + '- 금지행위 위반에 대한 과징금 부과 세부기준(방송미디어통신위원회고시)(제2026-11호)(20260518) — 법 제53조 위임 — 과징금 산정 세부기준(제1조) 〔이번 검색 자료에 원문 없음 — 이름·역할만〕\n'
    + '- 개인정보 보호법 — [인접 제도] 제3조 위탁 〔이번 검색 자료에 원문 없음 — 이름·역할만〕\n'
    + '- 전기통신사업법 시행령(대통령령)(제36735호)(20261001) — 금지행위의 유형·기준(제42조①·별표 4) 〔원문: 위 참조 자료에 있음〕\n\n'
    + '[사용 지침]\n'
    + '- 질문이 관련 고시·규정이 무엇인지, 제도의 체계·목록을 물으면 이 목록의 문서를 이름과 역할로 빠짐없이 답하세요. 그런 질문이 아니면 답에 이 목록을 나열하지 말고 필요한 것만 쓰세요.\n'
    + '- 「이번 검색 자료에 원문 없음」 문서는 이름과 역할만 쓰고, 조 번호를 붙여 인용하거나 「[원문 확인됨]」을 붙이지 마세요 — 그 문서의 조문 원문은 위 참조 자료에 없습니다. 내용이 더 필요하면 「(이번 검색 자료에 원문 없음 — 조문 번호를 넣어 다시 물어보세요)」로 적으세요.\n'
    + '- 「원문: 위 참조 자료에 있음」 문서는 위 원문을 평소처럼 인용하고 표시를 붙이세요.';
  eq('buildTopicContext 글자 그대로(설계 D3)', ctx.text, want);
  eq('buildTopicContext 기록 칸', [ctx.names, ctx.scores, ctx.raws, ctx.present, ctx.chars], [['금지행위 규제'], [2.5], [3], ['2/5'], want.length]);
  var dup = RC.buildTopicContext([{ name: 'X', description: '', score: 2, edges: [
    { name: 'A', node_type: 'notice', doc_name: 'A고시(고시)', description: '하나', weight: 1 }, { name: 'A2', node_type: 'notice', doc_name: 'A고시(고시)', description: '둘', weight: 1 }] }], {});
  ok('buildTopicContext 같은 이름 끝 노드는 한 줄', (dup.text.match(/- A고시\(고시\)/g) || []).length === 1);
  // 상한 — 1위는 늘(상한을 넘어도), 2위는 합이 상한 안일 때만(통째로)
  var big = function (name, n) { return { name: name, description: '', score: 2, edges: [{ name: name + '법', node_type: 'law', doc_name: null, description: 'ㄱ'.repeat(n), weight: 1 }] }; };
  var c1 = RC.buildTopicContext([big('가', 2000), big('나', 900)], {});
  var c2 = RC.buildTopicContext([big('가', 2000), big('나', 1100)], {});
  var c3 = RC.buildTopicContext([big('가', 3500), big('나', 10)], {});
  eq('buildTopicContext 상한 — 합이 안이면 둘, 넘치면 2위 통째로 뺌, 1위는 상한을 넘어도', [c1.names, c2.names, c3.names], [['가', '나'], ['가'], ['가']]);
  eq('buildTopicContext 고른 주제 없음 → 빈 글', RC.buildTopicContext([], {}).text, '');
  // 흐름 — 꺼져 있으면 조회 안 함, 근거 없으면 빈 결과, 켜면 고름
  var calls = 0, f = { graph: function () { calls++; return Promise.resolve(raw); } };
  var off = await RC.fetchTopics(f, { extra: [{ doc_name: '전기통신사업법(법률)', article_no: '50조(금지행위)' }] }, { on: false });
  eq('fetchTopics on:false → 조회 0·빈 결과', [calls, off.picked.length], [0, 0]);
  var on = await RC.fetchTopics(f, { extra: [{ doc_name: '전기통신사업법(법률)(제21503호)(20261001)', article_no: '50조(금지행위)' }],
    rag: [{ doc_name: '전기통신사업법 시행령(대통령령)(제36735호)(20261001)', article_no: '42조(금지행위의 유형 및 기준)' },
      { doc_name: '결합판매의 금지행위 세부 유형 및 심사기준(방송미디어통신위원회고시)(제2026-11호)(20260518)', article_no: '1조(목적)' }] }, { on: true });
  eq('fetchTopics on → 금지행위 규제 2.5', [calls, on.picked.map(function (t) { return t.name; }), on.best, on.bases], [1, ['금지행위 규제'], 2.5, 3]);
  var none = await RC.fetchTopics(f, { rag: [{ doc_name: '보도자료.md', article_no: null }] }, { on: true });
  eq('fetchTopics 조 근거 없음 → 빈 결과', none.picked.length, 0);
  // 두 판 조립 구조 — 자리(덧붙이기 뒤·역참조 앞)·restLen 밖·인용 대조 id에 안 넣음. 한쪽만 고치지 말 것
  var app = fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8');
  var ragTs = fs.readFileSync(path.join(ROOT, 'supabase', 'functions', '_shared', 'rag.ts'), 'utf8');
  var n = function (s, re) { return (s.match(re) || []).length; };
  eq('app.js 관계도 주제 구역 — 가드·자리·restLen 밖·id 목록에 없음', [n(app, /typeof RagCore\.fetchTopics === 'function'/g), n(app, /ctx\.addonContext \+ (?:ctx\.scoutContext \+ )?ctx\.topicContext \+ ctx\.citingContext/g),
    /restLen = \[[^\]]*topic/.test(app), /lastAdvChunkIds\.push\([^)]*topic/.test(app)], [1, 1, false, false]);
  eq('rag.ts 관계도 주제 구역 — 자리·restLen 밖·대조 조각에 없음', [n(ragTs, /RagCore\.fetchTopics\(/g), n(ragTs, /addOns\.text \+ (?:\(scout\.text \|\| ''\) \+ )?topic\.text \+ citing\.text/g),
    /const restLen = [^;]*topic/.test(ragTs), /concat\(yak\.chunks\)[^\n]*topic/.test(ragTs)], [1, 1, false, false]);
})();

// ── 지시문 「보유 지식 베이스」 절의 현행 법률 목록(#332) — 이름만·숨김 제외·실패 시 닫힘, 지시문 자리, 두 판 같은 조회 ──
(function () {
  var W = ['전파법(법률)(제21553호)(20261022)', '개인정보 보호법(법률)(제21445호)(20260911)', '전파법 시행령(대통령령)(제36763호)(20261022)',
    '인터넷 멀티미디어 방송사업법(법률)(제21677호)(20260519)', '개인정보 보호법(법률)(제21445호)(20260911)'];
  var H = ['인터넷 멀티미디어 방송사업법(법률)(제21677호)(20260519)'];
  eq('kbLawNames 법률만·판 번호 뗌·숨김 제외·중복 없음·가나다순', RC.kbLawNames(W, H), ['개인정보 보호법', '전파법']);
  var P = '앞\n' + RC.KB_LAW_LIST_TOKEN + '\n뒤';
  eq('fillKbLawList 자리 채움', RC.fillKbLawList(P, W, H), '앞\n현행 법률 2개: 개인정보 보호법, 전파법\n뒤');
  eq('fillKbLawList 조회 실패(감시 표 null·숨김 null)·빈 목록 → 안내 한 줄', [RC.fillKbLawList(P, null, H), RC.fillKbLawList(P, W, null), RC.fillKbLawList(P, [], [])],
    ['앞\n' + RC.KB_LAW_LIST_FALLBACK + '\n뒤', '앞\n' + RC.KB_LAW_LIST_FALLBACK + '\n뒤', '앞\n' + RC.KB_LAW_LIST_FALLBACK + '\n뒤']);
  eq('fillKbLawList 자리 없는 글은 그대로', RC.fillKbLawList('그대로', W, H), '그대로');
  // 지시문 — 자리 한 번, 핵심 조문(■ 블록) 앞, 채운 뒤에도 인용 검증기가 읽는 지침서 조문(■)은 같은 5개·같은 글
  var js = fs.readFileSync(path.join(ROOT, 'system_prompt.js'), 'utf8');
  var sp = JSON.parse(js.slice(js.indexOf('"'), js.lastIndexOf('"') + 1));
  var at = sp.indexOf(RC.KB_LAW_LIST_TOKEN), core = sp.indexOf('[핵심 조문 직접 참조');
  eq('system_prompt.js 목록 자리 1개·핵심 조문 앞', [sp.split(RC.KB_LAW_LIST_TOKEN).length - 1, at > 0 && at < core], [1, true]);
  var sec = sp.slice(sp.indexOf('[보유 지식 베이스'), sp.indexOf('[세부 지침]'));
  ok('보유 지식 베이스 절에 ■·판 번호(제N호) 없음', sec.indexOf('■') < 0 && !/제\d{4,}호/.test(sec), sec.match(/제\d{4,}호/));
  var CVr = globalThis.CiteVerify;
  var p0 = CVr.pseudoChunksFromPrompt(sp), p1 = CVr.pseudoChunksFromPrompt(RC.fillKbLawList(sp, W, H));
  eq('채운 지시문의 지침서 조문(■) 5개·글 같음', [p1.length, JSON.stringify(p1) === JSON.stringify(p0)], [5, true]);
  // 두 판 조회 조건 — 한쪽만 고치지 말 것
  var app = fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8');
  var ragTs = fs.readFileSync(path.join(ROOT, 'supabase', 'functions', '_shared', 'rag.ts'), 'utf8');
  var Q1 = ".from('law_watch').select('doc_name').like('doc_name', '%(법률)%').limit(1000)";
  var Q2 = ".from('document_chunks').select('doc_name').eq('status', 'current').eq('is_approved', false).eq('chunk_index', 0).like('doc_name', '%(법률)%').limit(1000)";
  eq('app.js 법률 목록 조회·채움', [app.indexOf(Q1) >= 0, app.indexOf(Q2) >= 0, app.indexOf('RagCore.fillKbLawList(SYSTEM_PROMPT, kbLaws && kbLaws.watch, kbLaws && kbLaws.hidden) + webSearchGuide') >= 0], [true, true, true]);
  eq('rag.ts 법률 목록 조회·채움', [ragTs.indexOf(Q1) >= 0, ragTs.indexOf(Q2) >= 0, ragTs.indexOf('RagCore.fillKbLawList(systemPrompt, kbLaws && kbLaws.watch, kbLaws && kbLaws.hidden) + telegramGuide') >= 0], [true, true, true]);
})();

// ── 장·절 제목 조각·조 통째 글자 상한(#338, 사내 설계 1-ⓑ·ⓒ) ──
var wholeArticleTests = (async function () {
  var CVw = globalThis.CiteVerify;
  eq('isHeadingChunk(cite_verify.js) — 괄호 없는 article_no + 「제N장/절」 120자 이하만', [
    CVw.isHeadingChunk({ article_no: '58조의2', content: '제5장의2 전파자원 이용 효율화' }),
    CVw.isHeadingChunk({ article_no: '5조', content: '제1절 정보통신산업 진흥계획의 수립ㆍ시행 등' }),
    CVw.isHeadingChunk({ article_no: '58조의2(공동사용)', content: '제5장' }),
    CVw.isHeadingChunk({ article_no: '8조', content: '제8조 삭제 <2023.7.18>' }),
    CVw.isHeadingChunk({ article_no: '11조', content: '제2장 ' + 'ㄱ'.repeat(130) }),
    CVw.isHeadingChunk({ article_no: '', content: '제2장 회계' })], [true, true, false, false, false, false]);
  eq('dropHeadingChunks — 제목 조각만 빼고 순서 그대로', CVw.dropHeadingChunks([{ id: 1, article_no: '5조', content: '제2장 진흥' }, { id: 2, article_no: '5조(계획)', content: '① 본문' }, { id: 3, article_no: '5조(계획)', content: '② 본문' }]).map(function (r) { return r.id; }), [2, 3]);
  var dropN = function (rel) { return (fs.readFileSync(path.join(ROOT, rel), 'utf8').match(/CiteVerify\.dropHeadingChunks\(r\.data \|\| \[\]\)/g) || []).length; };
  eq('조 조회가 제목 조각을 뺌 — rag.ts·app.js 각 3곳(조·법령군 조·문서 조 목록), verify-citations 1곳(통째 보강)', [
    dropN('supabase/functions/_shared/rag.ts'), dropN('app.js'), dropN('supabase/functions/verify-citations/index.ts')], [3, 3, 1]);
  // charPrefix — 이어붙인 글이 상한을 넘지 않는 데까지(조각 경계), 첫 조각은 늘
  var rows = [0, 1, 2, 3, 4, 5].map(function (i) { return { id: 10 + i, chunk_index: i, content: String.fromCharCode(0xAC00 + i).repeat(800) }; });
  eq('charPrefix 3,500자 → 4조각(800×4=3,200, 5조각은 4,000), 상한 100자여도 첫 조각 하나', [CVw.charPrefix(rows, 3500).length, CVw.charPrefix(rows, 100).length, CVw.charPrefix(rows, 1e9).length], [4, 1, 6]);
  eq('addonUse — charsPerArticle 0이면 종전 앞 chunksPerArticle조각(바이트 같음), 켜면 글자 상한', [
    RC.addonUse(rows, { chunksPerArticle: 2, charsPerArticle: 0 }).length, RC.addonUse(rows, { chunksPerArticle: 2, charsPerArticle: 3500 }).length], [2, 4]);
  eq('조 통째 후보는 꺼 둠 — 다섯 상수의 charsPerArticle 0, 예산·칸별 상한 종전 값(전체 상한만 70,000 — #343-보론 12-11)', [RC.EXPAND_OPTS.charsPerArticle, RC.DELEG_OPTS.charsPerArticle, RC.XREF_OPTS.charsPerArticle, RC.APPLY_OPTS.charsPerArticle, RC.ENFORCE_OPTS.charsPerArticle,
    RC.ADDON_OPTS.budgetChars, RC.ADDON_OPTS.maxTotalChars, RC.DELEG_OPTS.maxChars, RC.APPLY_OPTS.maxChars, RC.ENFORCE_OPTS.maxChars], [0, 0, 0, 0, 0, 12000, 70000, 9000, 6000, 5000]);
  eq('ARTICLE_CHARS_CANDIDATE — 사내 설계 1-ⓒ 값(3,500·1.5배·20,000·70,000)', RC.ARTICLE_CHARS_CANDIDATE, {
    EXPAND_OPTS: { charsPerArticle: 3500 }, DELEG_OPTS: { charsPerArticle: 3500, maxChars: 13500 }, XREF_OPTS: { charsPerArticle: 3500 },
    APPLY_OPTS: { charsPerArticle: 3500, maxChars: 9000 }, ENFORCE_OPTS: { charsPerArticle: 3500, maxChars: 7500 }, ADDON_OPTS: { budgetChars: 20000, maxTotalChars: 70000 } });
  // expandArticles — charsPerArticle를 주면 앞 조각을 글자 상한까지, 검색이 집은 조각은 상한과 무관하게
  var fetchA = function () { return Promise.resolve(rows.map(function (r) { return Object.assign({ doc_name: 'D(법률)', article_no: '3조(목적)' }, r); })); };
  var hit = [{ id: 15, doc_name: 'D(법률)', article_no: '3조(목적)', chunk_index: 5, content: rows[5].content }];
  var e0 = await CVw.expandArticles(hit, fetchA, { maxChunksPerArticle: 4, maxAddedChunks: 14 });
  var e1 = await CVw.expandArticles(hit, fetchA, { maxChunksPerArticle: 4, maxAddedChunks: 14, charsPerArticle: 2500 });
  // 겹침 없는 조각은 줄바꿈으로 이어(800+1+800+1+800 = 2,402자) 2,500자면 앞 3조각. addedIds = 새로 들어온 조각(집은 15는 빼고 셈)
  eq('expandArticles 글자 상한 — 끔이면 앞 4조각, 2,500자면 앞 3조각(+집은 조각은 늘)', [e0.addedIds, e1.addedIds, /전체 6조각 중 4조각/.test(e1.chunks[0].content)], [[10, 11, 12, 13], [10, 11, 12], true]);
})();

// ── 자문 품질 1차 묶음(#339 — 사내 설계 발췌 1-ⓓ·1-ⓔ·2-⓪·2-②·2-③, 꺼 둠) ──
var planTests = (async function () {
  var L = '전파법(법률)(제1호)(20260101)', D = '전파법 시행령(대통령령)(제2호)(20260101)', N = '무선설비규칙(과학기술정보통신부고시)(제2026-1호)(20260101)';
  // 스위치·상수 고정 — 켜기는 운영자 결정(외부 dev 눈가림 A/B 뒤)
  eq('PLAN_OPTS 꺼 둠·Haiku 5.5·분석 25초·정찰 45초·늦으면 60초에 건너뜀', [RC.PLAN_OPTS.on, RC.PLAN_OPTS.branch, RC.PLAN_OPTS.scout, RC.PLAN_OPTS.checklist, RC.PLAN_OPTS.model,
    RC.PLAN_OPTS.analysisMs, RC.PLAN_OPTS.scoutMs, RC.PLAN_OPTS.scoutSkipAfterMs, RC.PLAN_OPTS.maxQueries, RC.PLAN_OPTS.maxNamed, RC.PLAN_OPTS.maxAspects],
    [false, true, true, true, 'claude-haiku-5-5', 25000, 45000, 60000, 3, 4, 8]);
  eq('BRANCH_OPTS·SCOUT_INDEX_OPTS·SCOUT_APPLY_OPTS — 갈래 8·정찰 고른 조 8(사내 권고)·색인 150행 15,000자·합 25,000자·조당 8,000자', [RC.BRANCH_OPTS, RC.SCOUT_INDEX_OPTS, RC.SCOUT_APPLY_OPTS],
    [{ max: 8, maxNamed: 4, precise: 5 }, { maxRows: 150, maxChars: 15000, perNotice: 20, perBase: 8, quoteMax: 100, maxDocs: 8 }, { max: 8, maxNeed: 4, maxChars: 25000, perArticle: 8000 }]);
  // 질문 분석 요청 — 도구 강제·사고 끔·temperature 없음(5.5는 받지 않는다, #317)
  var pr = RC.planRequest('전파법 재할당 대가는?');
  eq('planRequest — 모델·도구 강제·사고 끔·temperature 없음·질문이 끝에', [pr.model, pr.tool_choice, pr.thinking, 'temperature' in pr, pr.tools[0].name, pr.tools[0].input_schema.required,
    /질문:\n전파법 재할당 대가는\?$/.test(pr.messages[0].content)],
    ['claude-haiku-5-5', { type: 'tool', name: 'record_analysis' }, { type: 'disabled' }, false, 'record_analysis', ['kind', 'laws', 'queries', 'named', 'aspects'], true]);
  eq('toolInput — 그 도구의 tool_use 입력만, 없으면 null', [RC.toolInput({ content: [{ type: 'text', text: 'x' }, { type: 'tool_use', name: 'record_analysis', input: { a: 1 } }] }, 'record_analysis'),
    RC.toolInput({ content: [{ type: 'tool_use', name: 'other', input: { a: 1 } }] }, 'record_analysis'), RC.toolInput(null, 'x')], [{ a: 1 }, null, null]);
  eq('parsePlan — 공백 정리·중복·너무 긴 것 버림·개수 상한·모르는 꼴은 기타·입력 없음 null', [RC.parsePlan({ kind: '모름', laws: ['전파법', '전파법', ' '], queries: ['a  b', 'c', 'd', 'e', 'x'.repeat(130)],
    named: ['전파법 제16조'], aspects: ['요건', '기한'] }), RC.parsePlan(null)],
    [{ kind: '기타', laws: ['전파법'], queries: ['a b', 'c', 'd'], named: ['전파법 제16조'], aspects: ['요건', '기한'] }, null]);
  eq('planMeta — 한 행(분석 없음이면 error no_plan)', [RC.planMeta({ kind: '요건·절차', laws: ['a'], queries: ['q1', 'q2'], named: [], aspects: ['x'] }, 12, null), RC.planMeta(null, 25000, null).error],
    [{ fn: 'plan', ms: 12, rows: 2, error: null, kind: '요건·절차', laws: 1, named: 0, aspects: 1 }, 'no_plan']);
  // 갈래 칸 — 지목 먼저, 질의를 번갈아, 이미 실린 단위·파일 문서·별표·약관(게이트 닫힘) 빼고, 상한
  var present = [{ id: 1, doc_name: L, article_no: '16조(할당)' }];
  var br = { named: [{ id: 50, doc_name: L, article_no: '30조(검사)' }, { id: 1, doc_name: L, article_no: '16조(할당)' }],
    queries: [{ precise: [{ id: 60, doc_name: L, article_no: '16조(할당)' }, { id: 61, doc_name: L, article_no: '40조(x)' }],
      hybrid: [{ id: 62, doc_name: '보고서.pdf', article_no: '3조' }, { id: 63, doc_name: L, article_no: '별표 1(제3조 관련)' }, { id: 64, doc_name: D, article_no: '20조(y)' },
        { id: 65, doc_name: '이동통신 이용약관(약관)(SKT)', article_no: '5조(요금)' }] },
      { precise: [{ id: 70, doc_name: D, article_no: '21조(z)' }], hybrid: [] }] };
  var bs = RC.pickBranchSlots(br, present);
  eq('pickBranchSlots — 지목 → 질의 번갈아(질의2 1번째가 질의1 2번째보다 먼저)·중복 단위·파일·별표·약관 뺌', [bs.map(function (c) { return c.id; }), bs.map(function (c) { return c._branch; })],
    [[50, 70, 61, 64], ['named', 'q2', 'q1', 'q1']]);
  eq('pickBranchSlots — 상한·약관 게이트 열리면 약관도', [RC.pickBranchSlots(br, present, { max: 2 }).map(function (c) { return c.id; }),
    RC.pickBranchSlots(br, present, { yakPass: true }).map(function (c) { return c.id; })], [[50, 70], [50, 70, 61, 64, 65]]);
  eq('branchTail — 분석이 지목한 조문만 꼬리', [RC.branchTail({ _branch: 'named' }), RC.branchTail({ _branch: 'q1' }), RC.branchTail({})], [' (질문 분석이 지목한 조문)', '', '']);
  var calls = [];
  var bs2 = await RC.fetchBranchSlots({ queries: ['q가', 'q나'], named: ['전파법 제30조'] }, {
    named: function (t) { calls.push('n:' + t); return Promise.resolve([{ id: 50, doc_name: L, article_no: '30조(검사)' }]); },
    lawSearch: function (q) { calls.push('l:' + q); return q === 'q가' ? Promise.reject(new Error('x')) : Promise.resolve([{ id: 70, doc_name: D, article_no: '21조(z)' }]); },
    hybrid: function (q) { calls.push('h:' + q); return Promise.resolve([]); } }, Promise.resolve(present));
  eq('fetchBranchSlots — 지목은 한 줄씩·질의마다 정밀+하이브리드, 하나 실패해도 그 갈래만 빔·present는 프라미스도', [bs2.map(function (c) { return c.id; }), calls.sort()],
    [[50, 70], ['h:q가', 'h:q나', 'l:q가', 'l:q나', 'n:전파법 제30조']]);
  // 덧붙이기 씨앗 — branch가 없거나 []면 종전과 같은 결과, 있으면 씨앗 맨 뒤
  var dRows = [{ id: 1, parent_law: '전파법', parent_article: '16조', child_law: '전파법 시행령', child_article: '14조', child_title: '대가', parent_title: '할당' },
    { id: 2, parent_law: '전파법', parent_article: '30조', child_law: '전파법 시행령', child_article: '40조', child_title: '검사', parent_title: '검사' }];
  var fx = { delegations: function () { return Promise.resolve(dRows); }, familyDocs: function () { return Promise.resolve([]); }, docArticles: function () { return Promise.resolve([]); },
    familyArticle: function (fam, key) { return Promise.resolve([{ id: (fam === '전파법 시행령' ? 2000 : 1000) + parseInt(key, 10), doc_name: fam === '전파법 시행령' ? D : L, article_no: key + '(t)', chunk_index: 0, content: '본문 ' + key }]); } };
  var exA = [{ id: 1, doc_name: L, article_no: '16조(할당)', content: '본문' }];
  var aoA = await RC.fetchAddOns({ extra: exA, spill: [], rag: [] }, fx, {});
  var aoC = await RC.fetchAddOns({ extra: exA, spill: [], rag: [], branch: [] }, fx, {});
  var aoB = await RC.fetchAddOns({ extra: exA, spill: [], rag: [], branch: [{ id: 2, doc_name: L, article_no: '30조(검사)', content: 'y' }] }, fx, {});
  eq('fetchAddOns — branch 없음 = branch [] (바이트 같음), branch 씨앗은 맨 뒤', [aoA.text === aoC.text && JSON.stringify(aoA.items) === JSON.stringify(aoC.items),
    aoA.items.map(function (x) { return x.key; }), aoB.items.map(function (x) { return x.key; })], [true, ['14조'], ['14조', '40조']]);
  var aoT = await RC.fetchAddOns({ extra: exA, spill: [], rag: [], branch: [{ id: 2, doc_name: L, article_no: '30조(검사)', content: 'y' }] }, fx, { budget: aoA.budgetUsed });
  eq('fetchAddOns 두 판 — 첫 판이 예산을 다 쓰면 갈래 칸 둘째 판은 아무것도 안 더한다(기존 선택·글 그대로), 둘째 판 항목 수 기록', [aoT.text === aoA.text, aoB.branchItems, aoA.branchItems],
    [true, 1, undefined]);
  // 겹침 빼기(#339-보론) — 갈래 칸 사본이 조를 다 담을 때만(통째 보강 _full, 한 조각짜리 같은 조각) 덧붙이기 사본을 뺀다. 일부만 담으면 둔다
  var b14 = function (o) { return Object.assign({ doc_name: D, article_no: '14조(t)', content: '본문 14조' }, o); };
  var aoS = await RC.fetchAddOns({ extra: exA, spill: [], rag: [], branch: [b14({ id: 2014 })] }, fx, {});
  var aoF = await RC.fetchAddOns({ extra: exA, spill: [], rag: [], branch: [b14({ id: 2099, _full: true })] }, fx, {});
  var aoP = await RC.fetchAddOns({ extra: exA, spill: [], rag: [], branch: [b14({ id: 2099 })] }, fx, {});
  eq('fetchAddOns 겹침 빼기 — 한 조각 같은 조각·통째면 뺌, 일부면 둠, 뺀 수 기록',
    [aoS.items.map(function (x) { return x.key; }), aoS.branchDup, aoF.items.map(function (x) { return x.key; }), aoP.items.map(function (x) { return x.key; }), aoP.branchDup || 0],
    [[], 1, [], ['14조'], 0]);
  var aoT2 = await RC.fetchAddOns({ extra: exA, spill: [], rag: [], branch: [b14({ id: 2014 })] }, fx, { budget: aoA.budgetUsed });
  eq('fetchAddOns 겹침 빼기 — 예산이 다 찼어도 뺌(빈 자리를 다른 후보로 채우지 않는다)', [aoT2.items.length, aoT2.branchDup, aoT2.budgetUsed === aoA.budgetUsed], [0, 1, true]);
  // 정찰 색인
  var seeds = [
    { id: 1, doc_name: L, article_no: '16조(할당 신청)', content: '① 할당을 받으려면 제17조에 따라 신청한다. 대가는 제11조에 따른다. 서류는 별표 2에 따른다.', _full: true },
    { id: 2, doc_name: D, article_no: '14조(대가 산정)', content: '법 제16조에 따른 대가는 별표 3에 따라 산정한다.' },
    { id: 3, doc_name: N, article_no: '5조(시험)', content: '제7조의 방법으로 시험한다.' },
    { id: 9, doc_name: L, article_no: '20조(취소)', content: '제16조를 위반한 경우 취소할 수 있다.', _excerpt: true }];
  var olRows = [
    { id: 1, doc_name: L, article_no: '16조(할당 신청)', chunk_index: 10 }, { id: 101, doc_name: L, article_no: '16조(할당 신청)', chunk_index: 11 },
    { id: 102, doc_name: L, article_no: '17조(신청 절차)', chunk_index: 12 }, { id: 103, doc_name: L, article_no: '11조(대가)', chunk_index: 5 },
    { id: 9, doc_name: L, article_no: '20조(취소)', chunk_index: 20 }, { id: 104, doc_name: L, article_no: '20조(취소)', chunk_index: 21 },
    { id: 105, doc_name: L, article_no: '별표 2(제16조 관련)', chunk_index: 90 },
    { id: 3, doc_name: N, article_no: '5조(시험)', chunk_index: 1 }, { id: 201, doc_name: N, article_no: '6조(정의)', chunk_index: 2 },
    { id: 202, doc_name: N, article_no: '7조(방법)', chunk_index: 3 }, { id: 299, doc_name: N, article_no: '8조', chunk_index: 4 }, { id: 203, doc_name: N, article_no: '8조(판정)', chunk_index: 5 },
    { id: 2, doc_name: D, article_no: '14조(대가 산정)', chunk_index: 3 }, { id: 302, doc_name: D, article_no: '15조(할당 절차)', chunk_index: 4 },
    { id: 301, doc_name: D, article_no: '별표 3(제14조 관련)', chunk_index: 50 }];
  var ol = RC.scoutOutline(olRows);
  eq('scoutOutline — 단위별 id·조각 수·제목, 괄호 없는 제목 조각 뺌', [ol[N].units['8조'], ol[L].units['16조'].n], [{ key: '8조', title: '8조(판정)', ids: [203], n: 1 }, 2]);
  var dR = [{ parent_law: '전파법', parent_article: '16조', child_law: '전파법 시행령', child_article: '14조', child_title: '대가 산정', parent_title: '할당' },
    { parent_law: '전파법', parent_article: '16조', child_law: '전파법 시행령', child_article: '15조', child_title: '할당 절차', parent_title: '할당' },
    { parent_law: '전파법', parent_article: '16조', child_law: '전파법 시행령', child_article: '2조', child_title: '정의', parent_title: '할당' }];
  var idx = RC.buildScoutIndex({ seeds: seeds, loadedIds: new Set([1, 2, 3]), outline: ol, famDocs: { '전파법 시행령': D }, delegRows: dR, annexLoaded: [] });
  eq('buildScoutIndex — ①(같은 법령·「법 제N조」는 모법이라 실린 16조 → 뺌)·③(정의 조 뺌, ①과 겹친 7조 한 번)·④(실린 14조·정의 2조 뺌)·⑤ 별표', idx.rows.map(function (r) { return r.rid + ' ' + r.kind + ' ' + r.fam + '|' + r.key; }),
    ['R1 x 전파법|17조', 'R2 x 전파법|11조', 'R3 x 무선설비규칙|7조', 'R4 n 무선설비규칙|8조', 'R5 d 전파법 시행령|15조', 'R6 a 전파법|별표2', 'R7 a 전파법 시행령|별표3']);
  eq('buildScoutIndex — 일부만 실린 조(L) = 개요보다 적게 실린 조(역참조 발췌는 실린 것으로 안 셈)', idx.loaded.map(function (x) { return x.lid + ' ' + x.fam + ' ' + x.key + ' ' + x.have + '/' + x.total; }),
    ['L1 전파법 16조 1/2', 'L2 전파법 20조 0/2']);
  ok('buildScoutIndex — 행 꼴(제목·인용·조각 수)·머리의 실린 조 목록(일부만 실린 조는 L 목록에만, 인용 문장만 실린 조는 그렇게)', /R1 전파법\|17조 — 제17조\(신청 절차\) · 인용: "[^"]*제17조[^"]*" · ← 전파법 제16조 · 1조각/.test(idx.text) &&
    /- 전파법 시행령: 제14조\n- 무선설비규칙: 제5조\n/.test(idx.text) && !/- 전파법: /.test(idx.text) && /L1 전파법 제16조 — 1\/2조각 실림\nL2 전파법 제20조 — 인용 문장만 실림\(전체 2조각\)/.test(idx.text) &&
    /R5 전파법 시행령\|15조 — 제15조\(할당 절차\) · 위임받음 ← 전파법 제16조/.test(idx.text), idx.text);
  var big = RC.buildScoutIndex({ seeds: seeds, loadedIds: new Set([1, 2, 3]), outline: ol, famDocs: { '전파법 시행령': D }, delegRows: dR, annexLoaded: [] }, { maxRows: 4 });
  eq('buildScoutIndex 줄이기 — 넘치면 ④ → ① 뒤에서 순(③·⑤는 나중)', [big.rows.map(function (r) { return r.kind; }), big.trimmed], [['x', 'n', 'a', 'a'], 3]);
  eq('buildScoutIndex — 씨앗 없으면 빈 글', RC.buildScoutIndex({ seeds: [] }).text, '');
  eq('scoutTargetFams — ①·④ 대상 중 씨앗 밖 법령군', RC.scoutTargetFams([seeds[0]], dR), ['전파법 시행령']);
  // 정찰 요청·고르기
  var sr = RC.scoutRequest('질문', ['요건', '기한'], idx.text);
  eq('scoutRequest — 도구 강제·사고 끔·다룰 항목·색인·최대 8', [sr.model, sr.tool_choice.name, sr.thinking.type, 'temperature' in sr, /이 질문에서 다룰 항목: 요건 · 기한/.test(sr.messages[0].content),
    sr.messages[0].content.indexOf(idx.text) > 0, /최대 8개/.test(sr.messages[0].content)], ['claude-haiku-5-5', 'record_scout', 'disabled', false, true, true, true]);
  var ps = RC.parseScout({ pick: ['R2', 'r1', 'L1', 'X9', 'R2', 'R7 (별표)', 'R99'], need: ['전파법 제30조', ''], missing_aspects: ['수수료'] }, idx);
  eq('parseScout — 아는 번호만·중복 뺌·소문자·꼬리말 허용, need·missing 다듬기', [ps.picks.map(function (p) { return p.rid + ':' + p.kind; }), ps.need, ps.missing, ps.raw],
    [['R2:x', 'R1:x', 'L1:rest', 'R7:a'], ['전파법 제30조'], ['수수료'], 7]);
  // 고른 조 싣기
  var got = [
    [{ id: 103, doc_name: L, article_no: '11조(대가)', chunk_index: 5, content: '대가 본문' }],
    [0, 1, 2].map(function (i) { return { id: 110 + i, doc_name: L, article_no: '17조(신청 절차)', chunk_index: i, content: String.fromCharCode(0xAC00 + i).repeat(4000) }; }),
    [{ id: 1, doc_name: L, article_no: '16조(할당 신청)', chunk_index: 10, content: '첫 조각' }, { id: 101, doc_name: L, article_no: '16조(할당 신청)', chunk_index: 11, content: '둘째 조각' }],
    [{ id: 301, doc_name: D, article_no: '별표 3(제14조 관련)', chunk_index: 50, content: '| 구분 | 금액 |' }]];
  var ap = RC.applyScoutPicks(ps.picks, got, new Set([1, 2, 3]), '질문');
  eq('applyScoutPicks — 조당 8,000자(조각 경계)·나머지 조각만·별표는 별표 블록·출처', [ap.items.map(function (x) { return x.kind + ' ' + x.key; }), ap.ids, ap.annexSources,
    /전체 3조각 중 앞 2조각만/.test(ap.text) === false && /전체 3조각 중 앞 1조각만/.test(ap.text), ap.text.indexOf('첫 조각') < 0 && ap.text.indexOf('둘째 조각') > 0,
    /^\n\n---\n\n\[정찰로 보탠 조문 — /.test(ap.text), /\[정찰 3\] 전파법\(법률\)\(제1호\)\(20260101\) 16조\(할당 신청\) — 위에 일부만 실린 조문의 나머지 조각/.test(ap.text)],
    [['x 11조', 'x 17조', 'rest 16조', 'a 별표3'], [103, 110, 101, 301], ['전파법 시행령 별표 3'], true, true, true, true]);
  var apSmall = RC.applyScoutPicks(ps.picks, got, new Set([1, 2, 3]), '질문', { maxChars: 200 });
  eq('applyScoutPicks — 합 상한을 넘는 항목(17조 8,000자)은 건너뛰고 다음 것(16조), 남은 몫을 넘는 별표도 건너뜀', apSmall.items.map(function (x) { return x.key; }), ['11조', '16조']);
  var tr = RC.trimScout(ap, ap.chars - 10);
  eq('trimScout — 고른 역순으로 덜기·남으면 그대로·빈 것 그대로', [tr.items.map(function (x) { return x.key; }), tr.trimmed, RC.trimScout(ap, 1e9) === ap, RC.trimScout(RC.SCOUT_EMPTY, 0) === RC.SCOUT_EMPTY],
    [['11조', '17조', '16조'], 1, true, true]);
  // 조회까지(fetchScout) — 가짜 조회
  var byFamKey = {};
  olRows.forEach(function (r) { var k = (r.doc_name === L ? '전파법' : r.doc_name === D ? '전파법 시행령' : '무선설비규칙') + '|' + RC.unitKey(r.article_no); (byFamKey[k] = byFamKey[k] || []).push(Object.assign({ content: '본문 ' + r.id }, r)); });
  byFamKey['전파법|30조'] = [{ id: 500, doc_name: L, article_no: '30조(검사)', chunk_index: 30, content: '검사 본문' }];
  var sent = null;
  var fF = { outline: function (d) { return Promise.resolve(olRows.filter(function (r) { return r.doc_name === d; })); },
    familyDocs: function (f) { return Promise.resolve(f.indexOf('전파법 시행령') >= 0 ? [{ law_name: '전파법 시행령', doc_name: D }] : []); },
    familyArticle: function (fam, key) { return Promise.resolve(byFamKey[fam + '|' + key] || []); },
    annexRows: function (d, no) { return Promise.resolve(byFamKey[(d === L ? '전파법' : '전파법 시행령') + '|별표' + no] || []); },
    named: function (t) { return Promise.resolve(/30조/.test(t) ? [{ id: 500, doc_name: L, article_no: '30조(검사)' }] : []); },
    call: function (req) { sent = req; return Promise.resolve({ pick: ['R1'], need: ['전파법 제30조', '전파법 제17조'], missing_aspects: ['수수료'] }); } };
  var ctx = { question: '할당 신청 절차', aspects: ['요건'], seeds: [seeds[0], seeds[1]], loadedIds: new Set([1, 2]), annexLoaded: [], delegRows: dR };
  var sc = await RC.fetchScout(ctx, fF);
  eq('fetchScout — 색인 → 호출 → 고른 조 + need(색인에서 고른 조와 겹치면 뺌)', [sc.items.map(function (x) { return x.kind + ' ' + x.fam + ' ' + x.key; }), sc.picks, sc.need, sc.missing, sc.skipped, sent && sent.tool_choice.name],
    [['x 전파법 17조', 'need 전파법 30조'], 1, 1, ['수수료'], null, 'record_scout']);
  var scNull = await RC.fetchScout(ctx, Object.assign({}, fF, { call: function () { return Promise.resolve(null); } }));
  var scThrow = await RC.fetchScout(ctx, Object.assign({}, fF, { call: function () { return Promise.reject(new Error('timeout')); } }));
  var scEmpty = await RC.fetchScout(Object.assign({}, ctx, { seeds: [] }), fF);
  eq('fetchScout — 호출 실패·예외 = 빈 구역(call), 색인 없음 = 호출 없이 빈 구역(empty)', [scNull.text, scNull.skipped, scThrow.skipped, scEmpty.skipped, scEmpty.chars],
    ['', 'call', 'call', 'empty', 0]);
  eq('scoutMeta — 한 행', RC.scoutMeta(sc, 7), { fn: 'scout', ms: 7, rows: 2, error: null, idx: sc.idx, idxChars: sc.idxChars, picks: 1, need: 1, missing: ['수수료'], skipped: null, trimmed: 0,
    items: ['x:전파법 17조', 'need:전파법 30조'] });
  // 체크리스트
  var cl = RC.buildChecklistBlock(['요건', '기한']);
  eq('buildChecklistBlock — 머리·항목 목록·없으면 빈 글', [/^\n\n---\n\n\[이 질문에서 다룰 항목\]\n/.test(cl), /\n- 요건\n- 기한$/.test(cl), /「이번 검색 자료에 없음」/.test(cl), RC.buildChecklistBlock([]), RC.buildChecklistBlock(null)],
    [true, true, true, '', '']);
  // 두 판 연결 — 같은 함수를 같은 자리에서(정찰 구역은 덧붙이기 바로 뒤, 체크리스트는 가변부 맨 끝), 갈래 칸은 씨앗·별표·역참조·보강의 맨 뒤
  var app = fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8');
  var ragTs = fs.readFileSync(path.join(ROOT, 'supabase', 'functions', '_shared', 'rag.ts'), 'utf8');
  var cnt = function (s, re) { return (s.match(re) || []).length; };
  eq('두 판 #339 연결 — 분석·갈래·정찰·체크리스트 각 1번', [cnt(app, /RagCore\.planRequest\(/g), cnt(ragTs, /RagCore\.planRequest\(/g), cnt(app, /RagCore\.fetchBranchSlots\(/g), cnt(ragTs, /RagCore\.fetchBranchSlots\(/g),
    cnt(app, /RagCore\.fetchScout\(/g), cnt(ragTs, /RagCore\.fetchScout\(/g), cnt(app, /RagCore\.buildChecklistBlock\(/g), cnt(ragTs, /RagCore\.buildChecklistBlock\(/g)], [1, 1, 1, 1, 1, 1, 1, 1]);
  eq('두 판 #339 자리 — 정찰은 덧붙이기 바로 뒤·체크리스트는 맨 끝·갈래는 정밀검색 뒤 상한 구제 앞', [
    /ctx\.addonContext \+ ctx\.scoutContext \+ ctx\.topicContext/.test(app), /ctx\.assemblyContext \+ ctx\.checklistContext;/.test(app),
    /addOns\.text \+ \(scout\.text \|\| ''\) \+ topic\.text/.test(ragTs), /\+ asm \+ checklist;/.test(ragTs),
    /\(lawExtra \|\| \[\]\)\.concat\(branchChunks, spillChunks\)/.test(app), /concat\(branch2, spill2\)/.test(ragTs),
    /rag: ragChunks, branch: branchChunks \}/.test(app), /rag: chunks2, branch: branch2 \}/.test(ragTs)], [true, true, true, true, true, true, true, true]);
  eq('두 판 #339 — 갈래 검색은 확장 없이·기록 없이(대시보드 noExpand·quiet, 봇은 빈 확장·meta 없음)', [
    /searchLawArticles\(q, RagCore\.BRANCH_OPTS\.precise, q, \{ noExpand: true, quiet: true \}\)/.test(app), /searchKeywords\(q, q, \{ noExpand: true, quiet: true \}\)/.test(app),
    /searchLawArticles\(sb, q, RagCore\.BRANCH_OPTS\.precise, undefined, Promise\.resolve\(\[\]\), q\)/.test(ragTs), /searchChunks\(sb, apiKey, q, undefined, Promise\.resolve\(\[\]\), q\)/.test(ragTs)],
    [true, true, true, true]);
})();

Promise.all([asyncTests, namedAnnexTests, addOnTests, addOnTests2, annexUnitTests, addendumTests, enforceTests, applyTests, pendingNewTests, yakSectionTests, topicTests, wholeArticleTests, planTests]).catch(function (e) { fails++; total++; console.log('FAIL  비동기 검사 예외 ' + (e && e.message)); }).then(function () {
  console.log('\n' + (fails ? 'FAIL ' + fails + '/' + total : 'ALL OK ' + total + '/' + total));
  process.exit(fails ? 1 : 0);
});
