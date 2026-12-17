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

  console.log(fails ? `실패 ${fails}/${total}` : `통과 ${total}/${total}`);
  process.exit(fails ? 1 : 0);
})();
