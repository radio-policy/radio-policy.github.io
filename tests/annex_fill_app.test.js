// node tests/annex_fill_app.test.js — 대시보드 callClaude의 「못 찾은 별표 채우기」 흐름(2026-12-16)을 가짜 스트림으로.
// app.js의 readClaudeStream + callClaude를 그대로 떼어 vm에서 돌린다(tests/claude_stream.test.js와 같은 방식). rag_core.js·cite_verify.js는 진짜.
// 보는 것: 바꿔 끼움(답·인용 대조 재료·별표 배지·기록 행·두 번째 요청 본문) · 초안 그대로(두 번째 실패·잘림·짧은 답) · 초안이 잘렸으면 안 함 · 못 찾음 문장 없으면 호출 1회.
// 네트워크·DB·모델 무접촉. 법령·답은 지어낸 것.
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const ROOT = path.join(__dirname, '..');
require(path.join(ROOT, 'supabase', 'functions', '_shared', 'cite_verify.js'));
const RC = require(path.join(ROOT, 'supabase', 'functions', '_shared', 'rag_core.js'));

function extract(src, startSig, endSig) {
  const a = src.indexOf(startSig);
  if (a < 0) throw new Error('없음: ' + startSig);
  const b = src.indexOf(endSig, a + startSig.length);
  if (b < 0) throw new Error('끝 없음: ' + endSig);
  return src.slice(a, b);
}
const APP = fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8');
const SRC = extract(APP, 'async function readClaudeStream(res, h) {', '\nasync function callClaude(userText, onDelta') + '\n' +
  extract(APP, 'async function callClaude(userText, onDelta', '\n// ════════════════════════════════════════════\n//  Chat UI');

function sse(text, stop) {
  const ev = [
    { type: 'message_start', message: { model: 'claude-opus-5-5', usage: {} } },
    { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
    { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: text } },
    { type: 'content_block_stop', index: 0 },
    { type: 'message_delta', delta: { stop_reason: stop || 'end_turn' }, usage: {} },
    { type: 'message_stop' },
  ];
  return ev.map((e) => 'event: ' + e.type + '\ndata: ' + JSON.stringify(e) + '\n\n').join('');
}
function fakeRes(text) {
  const bytes = Buffer.from(text, 'utf8');
  let i = 0;
  return { ok: true, status: 200, body: { getReader: function () {
    return { read: function () {
      if (i >= bytes.length) return Promise.resolve({ done: true });
      const v = new Uint8Array(bytes.slice(i, i + 97)); i += 97;
      return Promise.resolve({ done: false, value: v });
    }, cancel: function () {} };
  } } };
}

const DEC = '가상통신법 시행령(대통령령)(제200호)(20260101)';
const art = { id: 501, doc_name: DEC, article_no: '3조(서류)', content: '제3조(서류) 신고 서류는 별표 3과 같다.', chunk_index: 1 };
const ann = [
  { id: 601, article_no: '별표 3(신고 서류(제3조 관련))', content: '[별표 3] 신고 서류\n구분 │ 서류', chunk_index: 11 },
  { id: 602, article_no: '별표 3(신고 서류(제3조 관련))', content: '1. 신규 신고 │ 사업계획서 │ 사본 1부', chunk_index: 12 },
];
const DRAFT = '신고 서류는 가상통신법 시행령 제3조가 정합니다. 서류 목록인 별표 3 원문은 이번 검색 자료에 없어 확인하지 못했습니다.';
const FINAL = '신고 서류는 가상통신법 시행령 제3조와 별표 3이 정합니다. 신규 신고에는 사업계획서 사본 1부가 필요합니다. ' + '자세한 내용은 별표 3을 보세요. '.repeat(10).trim();   // 끝 공백은 관계도 블록 떼기와 함께 지워진다

async function run(draft, second, opts) {
  opts = opts || {};
  const reqs = [];
  const ctx = {
    aiReady: () => true, aiGateMsg: () => '',
    fetchKbLawLists: async () => ({ watch: [], hidden: [] }),
    buildAdvisoryContext: async () => ({ lawTopics: [], ragContext: '\n[근거] ' + art.content, lawArticleContext: '', addonContext: '', scoutContext: '', topicContext: '', citingContext: '',
      annexContext: '', pendingContext: '', pendingNewContext: '', yakContext: '', kbContext: '', customContext: '', newsContext: '', lawTrackContext: '', assemblyContext: '', checklistContext: '',
      ragChunks: [art], lawExtra: [], spillChunks: [], addOns: { chunks: [] }, branch: [], scout: { chunks: [] }, pendingNew: { chunks: [] } }),
    RagCore: RC, SYSTEM_PROMPT: '고정 지시문', lastAdvSearchMeta: [], chatHistory: [], trimAdvHistory: (h) => ({ messages: h.slice(), dropped: 0 }),
    window: {}, STREAM_IDLE_MS: 180000, lastLawmapData: null, lastAdvChunkIds: [501], lastAnnexSources: [], lastRagSources: [DEC], ANNEX_SRC_PREFIX: '[별표] ',
    VERIFY_IDS_MAX: opts.idsMax || 120,
    verifyCitationsRemote: async () => null, lastWebSources: [], WEB_SRC_PREFIX: '[웹] ',
    fetchAnnexNoRows: async (no) => (no === '3' ? ann.map((r) => ({ doc_name: DEC, article_no: r.article_no })) : []),
    fetchAnnexRows: async (d, no) => (d === DEC && no === '3' ? ann.slice() : []),
    fetchArticleKeyRows: opts.keyRows || (async () => []), fetchArticleChunks: opts.artRows || (async () => []),   // 조문 채우기·마저 싣기(#354)
    console: { warn: () => {}, log: () => {} }, performance: performance,
    claudeFetch: async (o) => {
      reqs.push({ site: o.site, body: JSON.parse(o.body) });
      if (reqs.length === 1) return fakeRes(draft);
      if (second && second.status) return { ok: false, status: second.status, json: async () => ({}) };
      return fakeRes(second);
    },
    TextDecoder: TextDecoder, setTimeout: setTimeout, clearTimeout: clearTimeout, Promise: Promise, JSON: JSON, Date: Date, Math: Math, String: String, Set: Set, Error: Error, Object: Object,
  };
  vm.createContext(ctx);
  vm.runInContext(SRC + '\nthis.__call = callClaude;', ctx);
  const deltas = [];
  const answer = await ctx.__call('신고 서류는?', (t) => deltas.push(t));
  return { answer, ctx, reqs, deltas, meta: ctx.lastAdvSearchMeta.find((m) => m.fn === 'annex_fill') || null };
}

let fails = 0, total = 0;
function eq(msg, got, want) {
  total++;
  const a = JSON.stringify(got), b = JSON.stringify(want);
  if (a !== b) { fails++; console.log('실패:', msg, '\n  got :', a.slice(0, 700), '\n  want:', b.slice(0, 700)); }
}

(async function () {
  // ① 바꿔 끼움
  const r = await run(sse(DRAFT), sse(FINAL));
  eq('바꿈 — 답은 두 번째 답', r.answer, FINAL);
  eq('바꿈 — 호출 둘(두 번째 라벨 advisory_fill)', r.reqs.map((q) => q.site), ['advisory', 'advisory_fill']);
  const b1 = r.reqs[0].body, b2 = r.reqs[1].body;
  eq('바꿈 — 고정부(캐시 블록) 같음', JSON.stringify(b2.system[0]), JSON.stringify(b1.system[0]));
  eq('바꿈 — 가변부 = 첫 가변부 + 별표 구역', b2.system[1].text.indexOf(b1.system[1].text) === 0 && b2.system[1].text.slice(b1.system[1].text.length).indexOf(RC.ANNEX_FILL_HEAD) === 0, true);
  eq('바꿈 — 별표 조각 둘 다 실림', [ann[0].content, ann[1].content].every((c) => b2.system[1].text.indexOf(c) !== -1), true);
  eq('바꿈 — 모델·노력·한도·도구·대화 같음', ['model', 'output_config', 'max_tokens', 'stream', 'tools', 'messages'].map((k) => JSON.stringify(b2[k]) === JSON.stringify(b1[k])), [true, true, true, true, true, true]);
  eq('바꿈 — 대조 조각 id 맨 뒤에 별표 조각', r.ctx.lastAdvChunkIds, [501, 601, 602]);
  eq('바꿈 — 별표 대조 목록·배지', [r.ctx.lastAnnexSources, r.ctx.lastRagSources], [['가상통신법 시행령 별표 3'], [DEC, '[별표] 가상통신법 시행령 별표 3']]);
  eq('바꿈 — 처음 답 보관(화면 접기용)', r.ctx.window._advAnnexFill, { draft: DRAFT, labels: ['가상통신법 시행령 별표 3'], kind: '별표' });
  eq('바꿈 — 기록 행', r.meta && [r.meta.outcome, r.meta.items, r.meta.draftChars, r.meta.ansChars, typeof r.meta.ms2], ['swap', ['가상통신법 시행령|별표 3'], DRAFT.length, FINAL.length, 'number']);
  eq('바꿈 — 화면: 진행 줄이 나왔다가 대화 기록엔 마지막 답', [r.deltas.some((d) => d.indexOf('⏳ 못 찾은 별표(가상통신법 시행령 별표 3)를 넣어 답을 다시 쓰는 중…') !== -1),
    r.ctx.chatHistory[r.ctx.chatHistory.length - 1].content], [true, FINAL]);
  eq('바꿈 — 기록 행에 답 글·질문 없음', JSON.stringify(r.meta).indexOf('사업계획서') === -1 && JSON.stringify(r.meta).indexOf('신고 서류는?') === -1, true);

  // ② 두 번째 실패 → 초안 그대로
  const f = await run(sse(DRAFT), { status: 429 });
  eq('실패 — 답은 초안·보관 없음·조각 그대로', [f.answer, f.ctx.window._advAnnexFill, f.ctx.lastAdvChunkIds, f.ctx.lastAnnexSources], [DRAFT, null, [501], []]);
  eq('실패 — 기록 draft:fail:429 · 화면 마지막은 초안(진행 줄 거둠)', [f.meta.outcome, f.deltas[f.deltas.length - 1]], ['draft:fail:429', DRAFT]);
  const c = await run(sse(DRAFT), sse(FINAL, 'max_tokens'));
  eq('두 번째 답 잘림 → 초안', [c.answer, c.meta.outcome], [DRAFT, 'draft:ans_cut']);
  const s = await run(sse(DRAFT), sse('짧음'));
  eq('두 번째 답 짧음 → 초안', [s.answer, s.meta.outcome], [DRAFT, 'draft:short']);

  // ③ 안 함
  const cut = await run(sse(DRAFT, 'max_tokens'), sse(FINAL));
  eq('초안이 길이 상한에 잘림 → 호출 1회·기록 없음', [cut.reqs.length, cut.meta], [1, null]);
  const no = await run(sse('신고 서류는 가상통신법 시행령 제3조와 별표 3이 정합니다.'), sse(FINAL));
  eq('못 찾음 문장 없음 → 호출 1회·기록 없음', [no.reqs.length, no.meta, no.ctx.window._advAnnexFill], [1, null, null]);
  RC.ANNEX_FILL_OPTS.on = false;
  const off = await run(sse(DRAFT), sse(FINAL));
  eq('끄면 → 호출 1회·기록 없음·초안', [off.reqs.length, off.meta, off.answer], [1, null, DRAFT]);
  RC.ANNEX_FILL_OPTS.on = true;

  // ④ 조각 id 상한
  const cap = await run(sse(DRAFT), sse(FINAL), { idsMax: 2 });
  eq('조각 id가 상한을 넘으면 넘친 수를 기록', cap.meta.ids_cut, 1);

  // ④-2 2단계(#354) — 원고·조문 채우기·끄기
  eq('2단계 — 별표뿐: 가변부 끝은 처음 답 원고', [b2.system[1].text.endsWith(RC.annexFillKeepBlock(DRAFT)), b2.system[1].text.indexOf(RC.ANNEX_FILL_KEEP_HEAD) > b2.system[1].text.indexOf(ann[1].content)], [true, true]);
  eq('2단계 — 기록 행 v2·잃은 것 세기', [r.meta.v2, Array.isArray(r.meta.loss && r.meta.loss.num), JSON.stringify(r.meta.loss).indexOf('신고') === -1], [true, true, true]);
  const art15 = [{ id: 701, doc_name: DEC, article_no: '15조(종사범위)', content: '제15조(종사범위) 신고 서류는 별표 3과 같다.', chunk_index: 3 },
    { id: 702, doc_name: DEC, article_no: '15조(종사범위)', content: '② 장관이 따로 정하는 시설은 그러하지 아니하다.', chunk_index: 4 }];
  const DRAFT_ART = '종사 범위는 가상통신법 시행령 제15조가 정합니다. 그 제15조 원문은 이번 검색 자료에 없어 확인하지 못했습니다.';
  const ra = await run(sse(DRAFT_ART), sse(FINAL), { keyRows: async (k) => (k === '15조' ? art15.map((x) => ({ doc_name: x.doc_name, article_no: x.article_no })) : []),
    artRows: async (d, k) => (d === DEC && k === '15조' ? art15.slice() : []) });
  const a1 = ra.reqs[0].body, a2 = ra.reqs[1] && ra.reqs[1].body;
  eq('조문 — 호출 둘·답은 두 번째', [ra.reqs.length, ra.answer], [2, FINAL]);
  eq('조문 — 고정부 같음·가변부 = 첫 가변부 + 조문·별표 구역 + 원고', [JSON.stringify(a2.system[0]) === JSON.stringify(a1.system[0]), a2.system[1].text.indexOf(a1.system[1].text) === 0,
    a2.system[1].text.slice(a1.system[1].text.length).indexOf(RC.ANNEX_FILL_ART_HEAD) === 0, a2.system[1].text.endsWith(RC.annexFillKeepBlock(DRAFT_ART))], [true, true, true, true]);
  eq('조문 — 조문 두 조각·가리킨 별표 실림', [art15[0].content, art15[1].content, ann[1].content].every((c) => a2.system[1].text.indexOf(c) !== -1), true);
  eq('조문 — 대조 조각 id·별표 목록·출처(조문 문서는 한 번)', [ra.ctx.lastAdvChunkIds, ra.ctx.lastAnnexSources, ra.ctx.lastRagSources],
    [[501, 701, 702, 601, 602], ['가상통신법 시행령 별표 3'], [DEC, '[별표] 가상통신법 시행령 별표 3']]);
  eq('조문 — 화면 접기 이름·종류', ra.ctx.window._advAnnexFill, { draft: DRAFT_ART, labels: ['가상통신법 시행령 제15조', '가상통신법 시행령 별표 3'], kind: '조문·별표' });
  eq('조문 — 진행 줄', ra.deltas.some((d) => d.indexOf('⏳ 못 찾은 조문·별표(가상통신법 시행령 제15조, 가상통신법 시행령 별표 3)를 넣어 답을 다시 쓰는 중…') !== -1), true);
  eq('조문 — 기록 행', [ra.meta.outcome, ra.meta.items, ra.meta.follow, ra.meta.arts], ['swap', ['가상통신법 시행령|제15조', '가상통신법 시행령|별표 3'], ['가상통신법 시행령|별표 3'], [{ key: '15조' }]]);
  Object.assign(RC.ANNEX_FILL_OPTS, { articles: false, keepDraft: false, completePart: false });
  const o1 = await run(sse(DRAFT), sse(FINAL));
  const oa = await run(sse(DRAFT_ART), sse(FINAL), { keyRows: async () => art15.map((x) => ({ doc_name: x.doc_name, article_no: x.article_no })), artRows: async () => art15.slice() });
  Object.assign(RC.ANNEX_FILL_OPTS, { articles: true, keepDraft: true, completePart: true });
  eq('끄기 — 가변부 = 첫 가변부 + 별표 구역(1단계 바이트)', o1.reqs[1].body.system[1].text, o1.reqs[0].body.system[1].text + RC.annexFillBlock(RC.annexFillFit([{ no: '3', pick: '가상통신법 시행령', doc: DEC,
    rows: ann.map((x) => Object.assign({ doc_name: DEC }, x)), state: null, how: 'name' }], 0).items));
  eq('끄기 — 조문 안 읽음(호출 1회)·접기 종류 별표', [oa.reqs.length, o1.ctx.window._advAnnexFill.kind, o1.meta.v2], [1, '별표', undefined]);
  const SEND0 = extract(APP, 'async function sendChat() {', '\n}\n');
  eq('접힘 머리 종류 낱말은 sendChat 안(afKind)', SEND0.indexOf("const afKind = window._advAnnexFill.kind || '별표';") > 0, true);

  // ⑤ 「처음 쓴 답 보기」를 그리는 자리 — 답을 그리는 sendChat 안, 인용 대조 요약 다음(2026-12-17: 커밋 묶음을 줄 번호로 고르다 다른 함수의 return 뒤에 들어간 적이 있다)
  const SEND = extract(APP, 'async function sendChat() {', '\n}\n');
  const at = SEND.indexOf('if (window._advAnnexFill && window._advAnnexFill.draft) {');
  eq('화면 접기 코드는 sendChat 안, 인용 대조 요약 다음', [at > SEND.indexOf('citeVerdictSummaryHtml(') && SEND.indexOf('citeVerdictSummaryHtml(') > 0,
    APP.split('window._advAnnexFill.draft) {').length - 1], [true, 1]);

  console.log(fails ? `실패 ${fails}/${total}` : `통과 ${total}/${total}`);
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.log('예외', e && e.stack || e); process.exit(1); });
