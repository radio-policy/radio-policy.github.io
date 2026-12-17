// node tests/annex_fill.test.js — 자문 「못 찾은 별표 채우기」(rag_core.js ANNEX_FILL_OPTS·annexFill*·fetchAnnexFill, 2026-12-16 — 사내 advise_annex_fill.py 이식)
// 보는 것: 못 찾음 문장 고르기 · 번호 읽기(사내 told와 같은 꼴) · 풀기(① 이름·이어받기 ② 「」 인용·급이 다른 인용·자기 문서·모법 모르는 고시 ③ 실린 법령) ·
//          고르지 않기(여럿·KB에 없음·이미 다 실림 — 여럿은 다 실린 것을 빼기 전에 센다) · 일부만 실림 · 상한(건너뛰고 다음) · 구역 글 · 기록 행 · 끄기(조회 0).
// 네트워크·DB·모델 무접촉. 법령·답은 전부 지어낸 것.
'use strict';
const path = require('path');
require(path.join(__dirname, '..', 'supabase', 'functions', '_shared', 'cite_verify.js'));
const RC = require(path.join(__dirname, '..', 'supabase', 'functions', '_shared', 'rag_core.js'));

let fails = 0, total = 0;
function eq(msg, got, want) {
  total++;
  const a = JSON.stringify(got), b = JSON.stringify(want);
  if (a !== b) { fails++; console.log('실패:', msg, '\n  got :', a, '\n  want:', b); }
}

// ── 지어낸 자료 ──
const ACT = '가상통신법(법률)(제100호)(20260101)';
const DEC = '가상통신법 시행령(대통령령)(제200호)(20260101)';
const RULE = '가상통신법 시행규칙(가상부령)(제300호)(20260101)';
const OTH = '가상전파법 시행령(대통령령)(제400호)(20260101)';
const GOSI = '가상무선설비 기술기준(고시)(제2026-1호)(20260101)';
let nid = 9000;
const C = (doc, art, content, idx) => ({ id: nid++, doc_name: doc, article_no: art, content: content, chunk_index: idx || 0 });
const act10 = C(ACT, '10조(신고)', '제10조(신고) 사업자는 사유가 생긴 날부터 30일 안에 영 별표 3의 서류를 갖추어 장관에게 신고하여야 한다.');
const act11 = C(ACT, '11조(검사)', '제11조(검사) 검사 수수료는 규칙 별표 1과 같다.');
const act12 = C(ACT, '12조(인용)', '제12조(인용) 장비 기준은 「가상전파법 시행령」 별표 7에 따른다.');
const act13 = C(ACT, '13조(인용)', '제13조(인용) 장비 표시는 「가상전파법시행령」 별표 7에 따른다.');
const dec3 = C(DEC, '3조(서류)', '제3조(서류) 신고 서류는 별표 3과 같다.');
const oth1 = C(OTH, '1조(목적)', '제1조(목적) 지어낸 시행령이다.');
const gosi5 = C(GOSI, '5조(인원)', '제5조(인원) 무선통신사는 영 별표 2의 기준에 따라 둔다.');
const ANNEX = {   // doc|no → 조각 전부
  [DEC + '|2']: [C(DEC, '별표 2(시설 기준(제5조 관련))', '[별표 2] 시설 기준\n안테나 높이는 10미터 이하로 한다.', 10)],
  [DEC + '|3']: [C(DEC, '별표 3(신고 서류(제3조 관련))', '[별표 3] 신고 서류\n구분 │ 서류 │ 부수', 11), C(DEC, '별표 3(신고 서류(제3조 관련))', '1. 신규 신고 │ 사업계획서 │ 사본 1부', 12)],
  [DEC + '|4']: [C(DEC, '별표 4(운영 기준(제4조 관련))', '[별표 4] 운영 기준\n무선통신사는 2명 이상 둔다.', 13)],
  [RULE + '|1']: [C(RULE, '별표 1(검사 수수료(제2조 관련))', '[별표 1] 검사 수수료\n1건당 1만원', 10)],
  [OTH + '|4']: [C(OTH, '별표 4(다른 기준(제8조 관련))', '[별표 4] 다른 기준\n출력은 1와트 이하로 한다.', 10)],
  [OTH + '|7']: [C(OTH, '별표 7(장비 기준(제9조 관련))', '[별표 7] 장비 기준\n장비에는 이름을 붙인다.', 11)],
};
const noRowsOf = (no) => {
  const out = [];
  Object.keys(ANNEX).forEach((k) => { const i = k.lastIndexOf('|'); if (k.slice(i + 1) === no) ANNEX[k].forEach((r) => out.push({ doc_name: r.doc_name, article_no: r.article_no })); });
  return out;
};
const rowsByNo = (nos) => { const o = {}; nos.forEach((no) => { o[no] = noRowsOf(no); }); return o; };
function res(draft, loaded) {
  const spots = RC.annexFillSpots(draft);
  return RC.annexFillResolve(draft, spots, rowsByNo(RC.annexFillNos(spots)), loaded || []);
}
const brief = (rs) => rs.map((r) => [r.no, r.how, r.pick, r.why]);
const nm2 = (r) => r.items.map((x) => x.no);

// ── 못 찾음 문장 ──
eq('못 찾음 말 없는 별표 문장은 안 읽음', RC.annexFillSpots('금액은 별표 3과 같습니다. 자세한 것은 별표 4를 보세요.'), []);
eq('「검색 자료에 없음」 문장만', RC.annexFillSpots('본문은 별표 9를 따른다. 별표 3 원문은 이번 검색 자료에 없습니다.').map((s) => [s.kind, s.nos]), [['neg', ['3']]]);
eq('같은 줄 다른 문장의 못 찾음 말은 안 섞임', RC.annexFillSpots('별표 2를 보면 된다. 제5조는 검색 자료에 없다.').length, 0);
eq('모델 꼬리표 [학습 데이터 기반]', RC.annexFillSpots('인원 기준은 별표 4에 있다 [학습 데이터 기반 — 원문 미확인].').map((s) => [s.kind, s.nos]), [['learn', ['4']]]);
eq('「일부 조각만」·「잘려」', RC.annexFillSpots('별표 11은 일부 조각만 실려 있다.\n별표 8의 표가 잘려 있어 확인이 어렵다.').map((s) => s.nos), [['11'], ['8']]);
eq('기계 꼬리표(원문 미확인 —)는 못 찾음 말이 아님', RC.annexFillSpots('기준은 별표 3과 같다 [원문 미확인 — 자동 대조 못 함].').length, 0);
eq('표 행(줄 하나)', RC.annexFillSpots('| 인원 | 별표 2 | 검색 자료에 포함되지 않음 |').map((s) => s.nos), [['2']]);
eq('번호 상한(maxNos)', RC.annexFillNos(RC.annexFillSpots('별표 1~5 원문은 검색 자료에 없다. 별표 7·8·9 원문 없음)')).length, RC.ANNEX_FILL_OPTS.maxNos);

// ── 번호 읽기(사내 told와 같은 사례) ──
[['별표 3, 5G 주파수', ['3']], ['별표 2, 3급 무선기사', ['2']], ['별표 7, 2026년 개정', ['7']], ['별표 4, 10개 항목', ['4']],
  ['별표 2, 제3조', ['2']], ['별표 6, 2.5GHz', ['6']], ['별표 8, 2026. 12. 개정', ['8']], ['별표 3, 5원', ['3']],
  ['별표 3·4 원문 없음', ['3', '4']], ['별표 3·4원문 없음', ['3', '4']], ['별표 3, 4는 없음', ['3', '4']], ['별표 3·4의 원문', ['3', '4']],
  ['별표 25와 26', ['25', '26']], ['별표 25 및 26', ['25', '26']], ['별표 3과 4의 기준', ['3', '4']], ['별표 25와 같은 기준', ['25']],
  ['별표 25 및 별표 26', ['25', '26']], ['별표 1~3', ['1', '2', '3']], ['별표 1∼3', ['1', '2', '3']], ['별표 1～3', ['1', '2', '3']],
  ['별표 2-4', ['2', '3', '4']], ['별표 2–4', ['2', '3', '4']], ['별표 1~5', ['1', '2', '3', '4', '5']], ['별표 1~6', ['1']], ['별표 3~1', ['3']],
  ['별표 22의2~26', ['22의2']], ['별표 1~3급', ['1']], ['별표 1~3, 5', ['1', '2', '3', '5']], ['별표 3의 2호 가목', ['3']], ['별표 3의2호', ['3']],
  ['별표 5의2', ['5의2']], ['별표 5 의 2', ['5의2']], ['별표 5의2, 6', ['5의2', '6']], ['별표 2, 3급과 별표 4', ['2', '4']], ['별표 제6', ['6']],
].forEach(function (c) { eq('told — ' + c[0], RC.annexFillTold(c[0]), c[1]); });

// ── 풀기 ──
eq('① 이름 — 문장에 적힌 법령', brief(res('가상통신법 시행령 별표 3 원문은 검색 자료에 없습니다.')), [['3', 'name', '가상통신법 시행령', null]]);
eq('① 이어받기 — 앞 글의 법령, 문장엔 번호만', brief(res('신고 서류는 가상통신법 시행령 제3조가 정한다.\n\n그 서류 목록인 별표 3 원문은 이번 검색 자료에 없습니다.')),
  [['3', 'name', '가상통신법 시행령', null]]);
eq('① 문장 밖 언급은 안 씀(앞 글의 별표 언급만으로 고르지 않음)', brief(res('가상전파법 시행령 별표 7을 보라.\n\n기준 표인 별표 3은 검색 자료에 없다.', [act10])),
  [['3', 'cite', '가상통신법 시행령', null]]);
eq('② 법률의 「영 별표 N」 → 그 법 시행령', brief(res('서류 목록(별표 3)은 검색 자료에 없습니다.', [act10])), [['3', 'cite', '가상통신법 시행령', null]]);
eq('② 「규칙 별표 N」 → 시행규칙', brief(res('수수료 표(별표 1)는 검색 자료에 없습니다.', [act11])), [['1', 'cite', '가상통신법 시행규칙', null]]);
eq('② 「」 법령 이름', brief(res('장비 기준 별표 7은 검색 자료에 없습니다.', [act12])), [['7', 'cite', '가상전파법 시행령', null]]);
eq('② 「」 이름 띄어쓰기 달라도', brief(res('장비 기준 별표 7은 검색 자료에 없습니다.', [act13])), [['7', 'cite', '가상전파법 시행령', null]]);
eq('② 자기 문서 별표', brief(res('별표 3은 검색 자료에 없습니다.', [dec3])), [['3', 'cite', '가상통신법 시행령', null]]);
eq('② 모법 모르는 고시의 「영 별표 N」 → 실린 시행령 가운데 그 번호를 가진 것', brief(res('인원 기준(별표 2)은 검색 자료에 없다.', [gosi5, dec3])),
  [['2', 'cite', '가상통신법 시행령', null]]);
eq('② 모법 모르는 고시 + 실린 시행령 없음 → ③도 없음 → kb', brief(res('인원 기준(별표 2)은 검색 자료에 없다.', [gosi5])), [['2', null, null, 'kb']]);
eq('③ 실린 법령 — 가리킨 조문이 없으면 그 번호를 가진 실린 법령', brief(res('별표 2 원문은 검색 자료에 없다.', [dec3])), [['2', 'law', '가상통신법 시행령', null]]);
eq('여럿이면 고르지 않음', brief(res('별표 4 원문은 검색 자료에 없다.', [dec3, oth1])), [['4', 'law', null, 'many']]);
eq('KB에 없는 번호', brief(res('별표 99 원문은 검색 자료에 없다.', [dec3])), [['99', null, null, 'kb']]);
eq('① 이름이 KB에 그 번호 별표가 없는 법령이면 ②·③으로', brief(res('가상통신법 별표 3은 검색 자료에 없다.', [act10])), [['3', 'cite', '가상통신법 시행령', null]]);

// ── 이미 실렸나·상한·구역 글 ──
const rows3 = ANNEX[DEC + '|3'];
eq('state — 다 실림', RC.annexFillState(rows3, 'xx' + rows3[0].content + 'yy' + rows3[1].content), 'full');
eq('state — 일부', RC.annexFillState(rows3, 'xx' + rows3[1].content), 'part');
eq('state — 없음', RC.annexFillState(rows3, 'xx'), null);
eq('state — 빈 조각만이면 full(실을 것 없음)', RC.annexFillState([{ content: ' ' }], ''), 'full');
const pick = (no, doc, state) => ({ no: no, how: 'name', cands: [RC.docGrade ? doc.split('(')[0] : doc], pick: doc.split('(')[0].trim(), doc: doc, rows: ANNEX[doc + '|' + no], state: state || null, why: null });
const f1 = RC.annexFillFit([pick('3', DEC, 'part'), pick('7', OTH)], 0);
eq('fit — 둘 다', f1.items.map((x) => x.label), ['가상통신법 시행령 별표 3', '가상전파법 시행령 별표 7']);
eq('구역 글 — 머리·일부만 메모·순서', RC.annexFillBlock(f1.items),
  RC.ANNEX_FILL_HEAD + '[' + DEC + ' 별표 3(신고 서류(제3조 관련))]\n※ 위 자료에는 이 별표의 일부 조각만 실렸습니다 — 여기 실은 전부를 기준으로 보세요.\n' + rows3[0].content + '\n' + rows3[1].content +
  '\n\n---\n\n[' + OTH + ' 별표 7(장비 기준(제9조 관련))]\n' + ANNEX[OTH + '|7'][0].content);
const big = { no: '9', how: 'name', cands: ['큰법'], pick: '큰법', doc: '큰법(법률)(제1호)(20260101)', rows: [{ id: 1, article_no: '별표 9(큰 표)', content: 'x'.repeat(RC.ANNEX_FILL_OPTS.maxChars), chunk_index: 0 }], state: null, why: null };
const f2 = RC.annexFillFit([big, pick('7', OTH)], 0);
eq('fit — 안 드는 별표는 건너뛰고 다음', [f2.items.map((x) => x.no), f2.drop.map((x) => x.no)], [['7'], ['9']]);
const f3 = RC.annexFillFit([pick('7', OTH)], RC.ANNEX_FILL_OPTS.promptCap - 50);
eq('fit — 지시문 전체 상한', [f3.items.length, f3.drop.length], [0, 1]);
eq('fit — 다 실린 것·조각 없는 것은 안 실음', RC.annexFillFit([pick('7', OTH, 'full'), Object.assign(pick('3', DEC), { rows: [] })], 0).items.length, 0);
eq('인용 대조 조각 — 별표 하나 = 조각 하나', RC.annexFillChunks(f1.items).map((c) => [c.id, c.doc_name, c.article_no, c.content.split('\n').length]),
  [[rows3[0].id, DEC, '별표 3(신고 서류(제3조 관련))', 3], [ANNEX[OTH + '|7'][0].id, OTH, '별표 7(장비 기준(제9조 관련))', 2]]);
eq('진행 줄 — 둘까지 + 외 N', RC.annexFillBanner(['가 별표 1', '나 별표 2', '다 별표 3']), '⏳ 못 찾은 별표(가 별표 1, 나 별표 2 외 1)를 넣어 답을 다시 쓰는 중…');

// ── 한 번에(fetchAnnexFill) ──
(async function () {
  const calls = { noRows: 0, rows: 0 };
  const fns = {
    noRows: (no) => { calls.noRows++; return Promise.resolve(noRowsOf(no)); },
    rows: (d, no) => { calls.rows++; return Promise.resolve((ANNEX[d + '|' + no] || []).slice().reverse()); },
  };
  // 「서류 목록(별표 3)」은 문장 앞 「가상통신법」을 이어받아 그 시행령(①), 「장비 기준(별표 7)」은 가상통신법·시행령에 별표 7이 없어 ①이 비고 ②(「」 인용)로,
  // 다음 문단의 「별표 4」도 앞 글의 가상통신법을 이어받는다(①) — 실측 13개가 모두 이 이어받기로 맞았다
  const draft = '신고는 가상통신법 제10조에 따른다.\n\n서류 목록(별표 3)과 장비 기준(별표 7)은 이번 검색 자료에 없습니다.\n\n별표 4 원문도 검색 자료에 없다.';
  const r = await RC.fetchAnnexFill(draft, { loaded: [act10, act12, dec3, oth1], prompt: 'ctx ' + rows3[1].content }, fns);
  eq('한 번에 — 고른 별표·일부만', r.items.map((x) => [x.label, x.state]), [['가상통신법 시행령 별표 3', 'part'], ['가상전파법 시행령 별표 7', null], ['가상통신법 시행령 별표 4', null]]);
  eq('한 번에 — 조각 문서 순(받은 순서와 무관)', r.items[0].rows.map((c) => c.chunk_index), [11, 12]);
  eq('한 번에 — id·이름', [r.ids, r.labels], [[rows3[0].id, rows3[1].id, ANNEX[OTH + '|7'][0].id, ANNEX[DEC + '|4'][0].id],
    ['가상통신법 시행령 별표 3', '가상전파법 시행령 별표 7', '가상통신법 시행령 별표 4']]);
  eq('한 번에 — 기록 행(답 글 없음)', (function (m) { return [m.fn, m.nos, m.res, m.items, m.chars === r.text.length, m.outcome]; })(r.meta),
    ['annex_fill', ['3', '7', '4'], [{ no: '3', how: 'name', n: 1 }, { no: '7', how: 'cite', n: 1 }, { no: '4', how: 'name', n: 1 }],
      ['가상통신법 시행령|별표 3(일부만 실렸던 것)', '가상전파법 시행령|별표 7', '가상통신법 시행령|별표 4'], true, null]);
  eq('한 번에 — 조회 수(번호 3 + 고른 별표 3)', [calls.noRows, calls.rows], [3, 3]);
  const many = await RC.fetchAnnexFill('별표 4 원문은 검색 자료에 없다.', { loaded: [dec3, oth1], prompt: '' }, fns);
  eq('한 번에 — 이름 없고 실린 법령 둘이 다 가지면 안 고름', [many.items.length, many.meta.res], [0, [{ no: '4', how: 'law', n: 2, why: 'many' }]]);

  const full = await RC.fetchAnnexFill('가상전파법 시행령 별표 7은 검색 자료에 없다.', { loaded: [oth1], prompt: ANNEX[OTH + '|7'][0].content }, fns);
  eq('이미 다 실림 → 안 실음, 기록 why full·outcome draft:none', [full.items.length, full.meta.res, full.meta.outcome], [0, [{ no: '7', how: 'name', n: 1, why: 'full' }], 'draft:none']);

  calls.noRows = 0; calls.rows = 0;
  const none = await RC.fetchAnnexFill('별표 3을 보세요. 원문이 그대로 실려 있습니다.', { loaded: [dec3], prompt: '' }, fns);
  eq('못 찾음 문장 없음 → 조회 0·기록 없음', [none.items.length, none.meta, calls.noRows + calls.rows], [0, null, 0]);

  const failing = { noRows: () => Promise.reject(new Error('x')), rows: () => Promise.reject(new Error('y')) };
  const fl = await RC.fetchAnnexFill('별표 3 원문은 검색 자료에 없다.', { loaded: [dec3], prompt: '' }, failing);
  eq('조회 실패 → 아무것도 안 고름(예외 없음)', [fl.items.length, fl.meta.res[0].why], [0, 'kb']);

  RC.ANNEX_FILL_OPTS.on = false;
  calls.noRows = 0;
  const off = await RC.fetchAnnexFill(draft, { loaded: [act10], prompt: '' }, fns);
  eq('끄면 → 빈 결과·조회 0', [off.items.length, off.meta, calls.noRows], [0, null, 0]);
  RC.ANNEX_FILL_OPTS.on = true;

  // ── 2단계(#354, 2026-12-17) — 조문 채우기·별표 한 걸음 더·일부만 실린 것 마저 싣기·처음 답 지키기(사내 test_annex_fill.py ⑤와 같은 자료·같은 사례) ──
  const ART = {};   // doc|key → 조각
  const A2 = (doc, art, content, idx) => { const c = C(doc, art, content, idx); const k = doc + '|' + art.split('(')[0]; (ART[k] = ART[k] || []).push(c); return c; };
  const d15a = A2(DEC, '15조(종사범위)', '제15조(종사범위) 무선통신사의 종사범위는 별표 4와 같다.', 3);
  const d15b = A2(DEC, '15조(종사범위)', '② 제1항에도 불구하고 장관이 따로 정하는 시설은 그러하지 아니하다.', 4);
  A2(DEC, '17조(배치)', '제17조(배치) 배치 기준은 별표 2 및 별표 4에 따른다.', 5);
  A2(DEC, '18조(제목만)', '제18조(제목만) 이 조는 별표를 가리키지 않는다.', 6);
  const a71 = A2(ACT, '71조(벌칙)', '제71조(벌칙) 신고하지 아니한 자는 100만원 이하의 과태료에 처한다.', 6);
  A2(OTH, '15조(다른 종사범위)', '제15조(다른 종사범위) 다른 시행령의 조문이다.', 2);
  [act10, act11, act12, act13, dec3, oth1, gosi5].forEach((c) => { const k = c.doc_name + '|' + c.article_no.split('(')[0]; (ART[k] = ART[k] || []).push(c); });
  for (let n = 1; n <= 11; n++) if (!ART[DEC + '|' + n + '조']) A2(DEC, n + '조(채움)', '제' + n + '조(채움) 지어낸 조문 ' + n + '.', 20 + n);
  const c2 = { noRows: 0, rows: 0, keyRows: 0, artRows: 0 };
  const fns2 = {
    noRows: (no) => { c2.noRows++; return Promise.resolve(noRowsOf(no)); },
    rows: (d, no) => { c2.rows++; return Promise.resolve((ANNEX[d + '|' + no] || []).slice().reverse()); },
    keyRows: (k) => { c2.keyRows++; const o = []; Object.keys(ART).forEach((x) => { const i = x.lastIndexOf('|'); if (x.slice(i + 1) === k) ART[x].forEach((r) => o.push({ doc_name: r.doc_name, article_no: r.article_no })); }); return Promise.resolve(o); },
    artRows: (d, k) => { c2.artRows++; return Promise.resolve((ART[d + '|' + k] || []).slice().reverse()); },
  };
  const T2 = '**찾지 못한 항목**: ';
  const fill2 = (draft, prompt, loaded) => RC.fetchAnnexFill(draft, { loaded: loaded || [], prompt: prompt || '' }, fns2);
  const nm = (r) => r.items.map((x) => (x.kind === 'art' ? x.fam + '|제' + x.key : x.fam + '|별표 ' + x.no) + ':' + x.src);
  const arts2 = (r) => r.meta ? r.meta.arts.map((a) => [a.key, a.why || null]) : null;

  eq('2단계 기본값 — articles·keepDraft·completePart 켬', [RC.ANNEX_FILL_OPTS.articles, RC.ANNEX_FILL_OPTS.keepDraft, RC.ANNEX_FILL_OPTS.completePart, RC.ANNEX_FILL_OPTS.maxArts], [true, true, true, 6]);
  eq('조문 문장 — 못 찾음 말·꼬리표·요약 문서 꼬리표가 같은 문장에 있을 때만', ['제15조 원문은 검색 자료에 없다.', '제15조에 따른다 [학습 데이터 기반].',
    '제15조가 정한다 [요약 문서 기반 — 원문 확인 권장: 가상통신법 시행령 제15조].', '제15조에 따른다. 별표 3은 검색 자료에 없다.', '제15조에 따른다.'].map((t) => RC.annexFillArtSpots(t).map((q) => q.kind)),
    [['neg'], ['learn'], ['summ'], [], []]);
  eq('언급 — 이름·이어받기·별표도 이어받을 법령을 세움', RC.annexFillMentions('가상통신법 시행령 별표 3과 제15조제2항, 가상전파법 시행령 제15조, 15조').map((x) => [x.kind, x.key || x.no, x.je === undefined ? null : x.je]),
    [['annex', '3', null], ['art', '15조', true], ['art', '15조', true]]);

  let v = await fill2(T2 + '가상통신법 시행령 제15조 원문은 이번 검색 자료에 없습니다.');
  eq('조문 하나 + 한 걸음 더(조문이 가리키는 별표가 하나)', nm(v), ['가상통신법 시행령|제15조:told', '가상통신법 시행령|별표 4:follow']);
  eq('조문 — 걸린 이름·종류·별표 목록·조문 문서', [v.shown, v.kind, v.labels, v.artDocs], [['가상통신법 시행령 제15조', '가상통신법 시행령 별표 4'], '조문·별표', ['가상통신법 시행령 별표 4'], [DEC]]);
  eq('조문 — 구역 글(조문 머리·조각 문서 순)', v.text, RC.ANNEX_FILL_ART_HEAD + '[' + DEC + ' 15조(종사범위)]\n' + d15a.content + '\n' + d15b.content +
    '\n\n---\n\n[' + DEC + ' 별표 4(운영 기준(제4조 관련))]\n' + ANNEX[DEC + '|4'][0].content);
  eq('조문 — 원고(처음 답 지키기)', v.keep, RC.ANNEX_FILL_KEEP_HEAD + (T2 + '가상통신법 시행령 제15조 원문은 이번 검색 자료에 없습니다.') + RC.ANNEX_FILL_KEEP_TAIL);
  eq('조문 — 기록 행(조문 풀이·가리킨 별표·v2)', [v.meta.v2, arts2(v), v.meta.items, v.meta.follow, v.meta.chars === v.text.length, v.meta.outcome, v.meta.rows],
    [true, [['15조', null]], ['가상통신법 시행령|제15조', '가상통신법 시행령|별표 4'], ['가상통신법 시행령|별표 4'], true, null, 2]);
  eq('조문 — 인용 대조 조각(조문 하나 = 조각 하나)', v.chunks.map((c) => [c.id, c.doc_name, c.article_no]), [[d15a.id, DEC, '15조(종사범위)'], [ANNEX[DEC + '|4'][0].id, DEC, '별표 4(운영 기준(제4조 관련))']]);
  eq('한 걸음 더 — 별표 둘을 가리키면 안 따라감', nm(await fill2(T2 + '가상통신법 시행령 제17조 원문은 검색 자료에 없다.')), ['가상통신법 시행령|제17조:told']);
  eq('한 걸음 더 — 별표를 안 가리키면 조문만', nm(await fill2(T2 + '가상통신법 시행령 제18조 원문은 검색 자료에 없다.')), ['가상통신법 시행령|제18조:told']);
  eq('한 걸음 더 — 가리킨 별표가 이미 다 실렸으면 안 실음', nm(await fill2(T2 + '가상통신법 시행령 제15조 원문은 검색 자료에 없다.', ANNEX[DEC + '|4'][0].content)), ['가상통신법 시행령|제15조:told']);
  eq('한 걸음 더 — 못 찾은 별표와 겹치면 한 번(못 찾은 쪽)', nm(await fill2(T2 + '가상통신법 시행령 제15조와 별표 4 원문은 검색 자료에 없다.')), ['가상통신법 시행령|제15조:told', '가상통신법 시행령|별표 4:told']);
  eq('풀기 — 이어받기(번호만)', arts2(await fill2(T2 + '가상통신법 시행령 별표 3, 제17조 원문은 검색 자료에 없다.')), [['17조', null]]);
  eq('풀기 — 이름 없음(읽지 않음·기록 없음)·앞 법령 없는 「시행령」·KB에 없음', [arts2(await fill2(T2 + '제15조 원문은 검색 자료에 없다.')), arts2(await fill2(T2 + '시행령 제15조 원문은 검색 자료에 없다.')),
    arts2(await fill2(T2 + '가상통신법 시행령 제99조 원문은 검색 자료에 없다.'))], [null, [['15조', 'noctx']], [['99조', 'kb']]]);
  eq('풀기 — 다른 법령의 같은 번호는 그 이름으로', nm(await fill2(T2 + '가상전파법 시행령 제15조 원문은 검색 자료에 없다.')), ['가상전파법 시행령|제15조:told']);
  eq('풀기 — 같은 조를 두 번 적으면 한 번', arts2(await fill2(T2 + '가상통신법 시행령 제15조, 가상통신법 시행령 제15조제2항 원문은 검색 자료에 없다.')), [['15조', null]]);
  const v71 = await fill2(T2 + '가상통신법 제71조 위반 시 제재 기준은 검색 자료에 없다.', a71.content);
  eq('「제71조 위반 시 제재」 꼴 — 실린 조를 들어 다른 것을 물으면 빠짐(full)·두 번째 답 없음', [arts2(v71), v71.items.length, v71.keep, v71.meta.outcome], [[['71조', 'full']], 0, '', 'draft:none']);
  eq('「제71조 위반 시 제재」 꼴 — 못 찾음 말이 없으면 읽지 않음(조회 0)', [(await fill2('가상통신법 제71조 위반 시 제재는 과태료입니다.')).meta, c2.keyRows > 0], [null, true]);
  const vp = await fill2(T2 + '가상통신법 시행령 제15조 원문은 검색 자료에 없다.', 'x ' + d15a.content);
  eq('일부만 실린 조문은 전부 + 메모', [vp.items[0].state, vp.items[0].rows.length, vp.text.indexOf(RC.ANNEX_FILL_ART_PART_NOTE) > 0, vp.meta.items[0]], ['part', 2, true, '가상통신법 시행령|제15조(일부만 실렸던 것)']);
  eq('조문 수 상한(maxArts)', (await fill2(T2 + [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11].map((n) => '가상통신법 시행령 제' + n + '조').join(', ') + ' 원문은 검색 자료에 없다.')).meta.arts.length, RC.ANNEX_FILL_OPTS.maxArts);

  // 마저 싣기 — 두 번째 답을 이미 쓰기로 정했을 때만
  const dp = '종사 범위는 가상통신법 시행령 제15조가 정한다.\n\n' + T2 + '가상통신법 시행령 별표 3 원문은 검색 자료에 없다.';
  v = await fill2(dp, 'x ' + d15a.content);
  eq('마저 — 일부만 실린 조문을 맨 뒤에(진행 줄·종류에는 안 셈)', [nm(v), v.shown, v.kind, v.labels, v.meta.part, v.meta.partChars > 0],
    [['가상통신법 시행령|별표 3:told', '가상통신법 시행령|제15조:part'], ['가상통신법 시행령 별표 3'], '별표', ['가상통신법 시행령 별표 3'], ['가상통신법 시행령|제15조 ' + v.items[1].text.length + '자'], true]);
  eq('마저 — 기록 행 items에는 마저 싣기가 없음', v.meta.items, ['가상통신법 시행령|별표 3']);
  const solo = await fill2('종사 범위는 가상통신법 시행령 제15조가 정한다. 운영 기준은 가상통신법 시행령 별표 3에 있다.', 'x ' + d15a.content + ' ' + ANNEX[DEC + '|3'][0].content);
  eq('마저 — 그것만으로는 두 번째 답 없음(못 찾음 말 없음 → 기록 없음)', [solo.items.length, solo.meta, solo.keep], [0, null, '']);
  const solo2 = await fill2('종사 범위는 가상통신법 시행령 제15조가 정한다.\n\n' + T2 + '가상통신법 시행령 별표 99 원문은 검색 자료에 없다.', 'x ' + d15a.content);
  eq('마저 — 못 찾은 것이 안 풀리면 마저도 없음', [solo2.items.length, solo2.meta.outcome, solo2.keep], [0, 'draft:none', '']);
  eq('마저 — 안 실린 것·다 실린 것은 안 실음', [nm(await fill2(dp)), nm(await fill2(dp, d15a.content + d15b.content))],
    [['가상통신법 시행령|별표 3:told'], ['가상통신법 시행령|별표 3:told']]);
  const dpa = '시설 기준은 가상통신법 시행령 별표 3에 있다.\n\n' + T2 + '가상통신법 시행령 제18조 원문은 검색 자료에 없다.';
  eq('마저 — 일부만 실린 별표', nm(await fill2(dpa, 'x ' + ANNEX[DEC + '|3'][1].content)), ['가상통신법 시행령|제18조:told', '가상통신법 시행령|별표 3:part']);
  const dpn = '가상전파법 시행령 제1조가 정한다. 그 표는 별표 3에 있다.\n\n' + T2 + '가상통신법 시행령 제18조 원문은 검색 자료에 없다.';
  eq('마저 — 번호만 적힌 것은 이어받은 법령 자신이 그 번호를 가질 때만(가상전파법 시행령엔 별표 3 없음)', nm(await fill2(dpn, 'x ' + ANNEX[DEC + '|3'][1].content)), ['가상통신법 시행령|제18조:told']);
  const keep0 = RC.ANNEX_FILL_OPTS.maxChars;
  const told1 = await fill2(dp, 'x ' + d15a.content);
  RC.ANNEX_FILL_OPTS.maxChars = RC.annexFillBlock2([told1.items[0]]).length + 5;
  const tight = await fill2(dp, 'x ' + d15a.content);
  eq('상한 — 자리가 모자라면 마저 싣기부터 빠짐', [nm(tight), tight.meta.drop.map((x) => x.slice(0, x.lastIndexOf(' ')))], [['가상통신법 시행령|별표 3:told'], ['가상통신법 시행령|제15조']]);
  const one18 = await fill2(T2 + '가상통신법 시행령 제18조 원문은 검색 자료에 없다.');
  RC.ANNEX_FILL_OPTS.maxChars = one18.text.length + 5;
  const pd = await fill2('종사 범위는 가상통신법 시행령 제15조가 정한다.' + T2 + '가상통신법 시행령 제18조, 가상통신법 시행령 제15조 원문은 검색 자료에 없다.', 'x ' + d15a.content);
  eq('상한 — 못 찾은 것이 자리에 걸려 빠지면 마저 싣기에서 다시 보지 않음(빠진 목록에 한 번)', [nm(pd), pd.meta.drop.map((x) => x.slice(0, x.lastIndexOf(' ')))],
    [['가상통신법 시행령|제18조:told'], ['가상통신법 시행령|제15조']]);
  RC.ANNEX_FILL_OPTS.maxChars = keep0;

  // 제목 아래 목록·되짚은 문장(#354-보론, 2026-12-17 — annexFillListed)
  const LS = (t) => RC.annexFillArtSpots(t).map((q) => t.slice(q.at, q.end)), XS = (t) => RC.annexFillSpots(t).map((q) => q.nos);
  const HL = '## 4. 이번 검색 자료에 없는 조문\n\n';
  eq('목록 — 제목 아래 항목의 조문', LS('가상통신법 제1조를 본다.\n' + HL + '- 가상통신법 시행령 제15조(종사범위)\n- 가상통신법 시행령 제17조 본문\n\n「가상통신법 시행령 제18조」처럼 다시 물어 주세요.'), ['제15조(종사범위)', '제17조 본문']);
  eq('목록 — 별표(앞 항목 법령의 「시행령 별표」)', XS(HL + '- 가상통신법 시행령 제15조\n- 시행령 별표 3·4 등 표'), [['3', '4']]);
  eq('목록 — 이름 없는 항목·이름이 흐린 「고시 제N조」는 안 읽음', [LS(HL + '- 가상통신법 시행령 제15조\n- 고시 제3조·제5조 원문\n- 제18조'), XS(HL + '- 가상통신법 제38조\n- 별표 8의 값 정의')], [['제15조'], []]);
  eq('목록 — 한 항목 안에서는 이어받고, 흐린 이름 앞에서 멈춤', LS(HL + '- 가상통신법 시행령 제15조·제17조, 고시 제5조'), ['제15조·제17조, 고시 ']);
  eq('목록 — 굵은 줄·쌍점·표 행', [LS('**이번 검색 자료에서 확인하지 못한 부분**\n- 가상통신법 시행령 제15조'), LS('원문을 찾지 못한 조문:\n1. 가상통신법 시행령 제15조'), LS('### 검색 자료에 없는 조문\n| 가상통신법 시행령 제15조 | 범위 |')].map((x) => x.length), [1, 1, 1]);
  eq('목록 — 제목이 항목이면 더 들여 쓴 것만', LS('- **검색 자료에 없는 조문**\n  - 가상통신법 시행령 제15조\n- 가상통신법 시행령 제17조를 따른다.'), ['제15조']);
  eq('목록 — 못 찾음 제목이 아니면 안 읽음', [LS('## 근거 조문\n- 가상통신법 시행령 제15조'), LS('## 검색 자료에 없는 조문\n\n없습니다.\n\n- 가상통신법 시행령 제15조')], [[], []]);
  eq('되짚은 문장 — 앞 문장에 번호가 하나일 때만', [LS('자격은 가상통신법 시행령 제15조(종사범위)가 정합니다. 이 조문은 이번 검색 자료에 없습니다.'), LS('가상통신법 시행령 제15조와 제17조가 정합니다. 이 조문은 이번 검색 자료에 없습니다.'),
    XS('금액은 가상통신법 시행령 별표 3과 같습니다. 다만 해당 별표는 검색 자료에 없습니다.'), LS('가상통신법 시행령 제15조가 정합니다. 이 기준은 새로 바뀌었습니다.')], [['자격은 가상통신법 시행령 제15조(종사범위)가 정합니다.'], [], [['3']], []]);
  eq('목록 — 끝까지(조문·한 걸음 별표)', nm(await fill2(HL + '- 가상통신법 시행령 제15조(종사범위)')), ['가상통신법 시행령|제15조:told', '가상통신법 시행령|별표 4:follow']);
  eq('어순 — 「검색 자료에는 … 제N조 원문이 없습니다」·「원문은 실리지」·「원문을 확인해야」', ['이번 검색 자료에는 가상통신법 시행령 제15조·제17조 원문이 없습니다.', '가상통신법 시행령 제15조 원문은 이번에 실리지 않았습니다.',
    '이는 가상통신법 시행령 제15조 원문으로 확인해야 합니다.', '이번 검색 자료에 별표 8의 정의 부분이 없어 단정할 수 없습니다.', '제15조 원문을 보면 그런 예외는 없습니다.'].map((x) => LS(x).length + XS(x).length), [1, 1, 1, 0, 0]);
  eq('되짚은 문장 — 주어 없는 「이번 검색 자료에 없으므로」·「이 조문들」은 넷까지(이름 붙은 것만)', [LS('**② 가상통신법 시행령 제15조·제17조:** 정원을 정한 조항으로 보입니다. 이번 검색 자료에 없으므로 내용은 비워 둡니다.').length,
    LS('범위는 가상통신법 시행령 제15조와 제17조가 정합니다. 이 조문들은 검색 자료에 없습니다.').length, LS('제15조와 제17조가 정합니다. 이 조문들은 검색 자료에 없습니다.').length], [1, 1, 0]);
  eq('풀기 — 이어받은 법령에 그 번호가 없으면 초안이 이름째 적은 같은 번호로', nm(await fill2('요건은 가상방송법 별표 1에 있다. 시행령 제18조 원문은 검색 자료에 없습니다.\n\n가상통신법 시행령 제18조는 절차 조항이다.')), ['가상통신법 시행령|제18조:told']);
  RC.ANNEX_FILL_OPTS.listed = false;
  eq('목록 — listed 끄면 안 읽음', [LS(HL + '- 가상통신법 시행령 제15조'), XS(HL + '- 가상통신법 시행령 별표 3')], [[], []]);
  RC.ANNEX_FILL_OPTS.listed = true;

  // ⑥ 두 번째 답을 부르는 횟수는 마저 싣기를 켜도 끄도 같다
  const sixDrafts = [dp, dpa, dpn, solo2.meta ? '' : 'x', T2 + '가상통신법 시행령 제15조 원문은 검색 자료에 없다.', '종사 범위는 가상통신법 시행령 제15조가 정한다.'];
  const calls2 = async () => { let n = 0; for (const d of sixDrafts) if ((await fill2(d, 'x ' + d15a.content)).items.length) n++; return n; };
  const onN = await calls2();
  RC.ANNEX_FILL_OPTS.completePart = false;
  const offN = await calls2();
  RC.ANNEX_FILL_OPTS.completePart = true;
  eq('⑥ 두 번째 답 부른 수 — 마저 싣기 켬 = 끔', [onN, offN], [4, 4]);

  // 끄기 — 셋 다 false면 1단계 그대로(바이트), 별표뿐이면 켜도 구역 글은 1단계와 같음
  const d1 = '신고는 가상통신법 제10조에 따른다.\n\n서류 목록(별표 3)과 장비 기준(별표 7)은 이번 검색 자료에 없습니다.\n\n별표 4 원문도 검색 자료에 없다.';
  const ctx1 = { loaded: [act10, act12, dec3, oth1], prompt: 'ctx ' + rows3[1].content };
  const on1 = await RC.fetchAnnexFill(d1, ctx1, fns2);
  Object.assign(RC.ANNEX_FILL_OPTS, { articles: false, keepDraft: false, completePart: false });
  const off1 = await RC.fetchAnnexFill(d1, ctx1, fns2);
  const offArt = await RC.fetchAnnexFill(T2 + '가상통신법 시행령 제15조 원문은 이번 검색 자료에 없습니다.', ctx1, fns2);
  Object.assign(RC.ANNEX_FILL_OPTS, { articles: true, keepDraft: true, completePart: true });
  eq('끄기 — 1단계 결과(원고 없음·v2 칸 없음)', [off1.keep, off1.meta.v2, off1.meta.arts, off1.kind, nm2(off1)], ['', undefined, undefined, '별표', ['3', '7', '4']]);
  eq('끄기 — 조문은 읽지 않음', [offArt.items.length, offArt.meta], [0, null]);
  eq('별표뿐이면 켜도 구역 글·조각·이름은 1단계와 같음(원고만 더함)', [on1.text === off1.text, JSON.stringify(on1.chunks) === JSON.stringify(off1.chunks), on1.labels, on1.keep.length > 0],
    [true, true, off1.labels, true]);

  // 처음 답 지키기 측정(사내 draft_loss와 같은 사례)
  eq('잃은 것 세기 — 숫자·조문(표기만 다른 쉼표·띄어쓰기는 같음)', RC.annexFillLoss('3,000만 원과 2명, 30일 · 제15조제2항 · 제5조 · 별표 4 · 2.5GHz', '3000만원, 제15조 · 별표 4의2 · 2.5 GHz'),
    { num: [2, 4], ref: [2, 3] });
  eq('잃은 것 세기 — 「제5조」와 「제5조의2」는 다름', RC.annexFillLoss('제5조', '제5조의2'), { num: [0, 0], ref: [1, 1] });
  eq('잃은 것 세기 — 조사가 붙은 숫자도 셈·「mm」 같은 영문 꼬리는 안 셈', RC.annexFillLoss('2명이 30일 안에 5mm', ''), { num: [2, 2], ref: [0, 0] });
  // 숫자 앞 글자 검사(뒤보기 없이, #290) — 사내 _loss_tokens((?<![0-9.,]))와 같은 토큰. 앞 글자를 잡는 묶음이면 「5일」을 놓친다.
  const tok = (t) => { const k = RC.annexFillLossTokens(t); return [k.nums.slice().sort(), k.refs.slice().sort()]; };
  eq('잃은 것 토큰 — 「10명5일」은 둘 다', tok('10명5일'), [['10명', '5일'], []]);
  eq('잃은 것 토큰 — 「1,234.5원」은 셈하지 않음(사내와 같음)', tok('1,234.5원'), [[], []]);
  eq('잃은 것 토큰 — 「12.3.4%」는 셈하지 않음', tok('12.3.4%'), [[], []]);
  eq('잃은 것 토큰 — 앞이 영문이면 셈·쉼표·마침표면 안 셈', tok('a1명 b,2명 c.3명'), [['1명'], []]);
  eq('잃은 것 토큰 — 붙은 같은 숫자·여러 마침표', tok('v10일 10일10일 · 5.5.5명 .5명 ,5명 5명'), [['10일', '5명'], []]);
  eq('잃은 것 토큰 — 만·억·천 원과 %p·GHz', tok('5,000만 원 · 3천 원 · 0.5%p · 3.5GHz · 2.5Wh · 제 7 조 · 별표 3의2'), [['0.5%p', '3.5GHz', '3천원', '5000만원'], ['별표3의2', '제7조']]);
  // 화면이 읽는 js(app.js·_shared/*.js)에 뒤보기((?<= · (?<!)가 들어가면 옛 Safari(16.4 이전)에서 파일 전체가 안 읽힌다(#290) — 주석 줄은 뺀다
  {
    const fs = require('fs');
    const sh = path.join(__dirname, '..', 'supabase', 'functions', '_shared');
    const files = [path.join(__dirname, '..', 'app.js')].concat(fs.readdirSync(sh).filter((f) => /\.js$/.test(f)).map((f) => path.join(sh, f)));
    const hits = [];
    files.forEach((f) => fs.readFileSync(f, 'utf8').split('\n').forEach((ln, i) => {
      const t = ln.trim();
      if (t.startsWith('//') || t.startsWith('*') || t.startsWith('/*')) return;
      if (/\(\?<[=!]/.test(ln)) hits.push(path.basename(f) + ':' + (i + 1));
    }));
    eq('화면 js에 뒤보기 없음(주석 줄 빼고) — ' + files.length + '개 파일', hits, []);
  }
  eq('진행 줄 — 종류 낱말', ['조문', '조문·별표', '별표', undefined].map((k) => RC.annexFillBanner(['가 제1조'], k)),
    ['⏳ 못 찾은 조문(가 제1조)을 넣어 답을 다시 쓰는 중…', '⏳ 못 찾은 조문·별표(가 제1조)를 넣어 답을 다시 쓰는 중…', '⏳ 못 찾은 별표(가 제1조)를 넣어 답을 다시 쓰는 중…', '⏳ 못 찾은 별표(가 제1조)를 넣어 답을 다시 쓰는 중…']);

  console.log(fails ? `실패 ${fails}/${total}` : `통과 ${total}/${total}`);
  process.exit(fails ? 1 : 0);
})();
