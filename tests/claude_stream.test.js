// node tests/claude_stream.test.js — 대시보드 자문 callClaude의 SSE 읽기를 readClaudeStream 도우미로 뽑은 뒤에도 결과가 같은가(2026-11-04,
// 히스토리 리포트 설계 §8 P7 ①). 녹음 SSE 고정물(tests/fixtures/claude_sse_cases.json — 실제 응답 3건 + 꼴 시험 8건, 암호 필드 제거, 비밀 없음)을
// app.js의 callClaude(+readClaudeStream)에 그대로 흘려 aiText(반환 글: max_tokens·절단 꼬리 포함)·웹 출처(lastWebSources = cited)·lawmap를 비교한다.
// 기대값은 추출 **전** app.js의 callClaude로 만든 것(처음 HEAD 55ff5c8, 2026-12-16 47f1ce1 — 진행 단계 인수 onStage가 붙은 판, 서명은 앞부분만 맞춘다) — `node tests/claude_stream.test.js --expect-from <옛 app.js>`가 다시 쓴다.
// 조각 크기를 바꿔(1·7·64·4096바이트) 흘려도 같아야 한다(버퍼 경계).
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const ROOT = path.join(__dirname, '..');
const FIX = path.join(__dirname, 'fixtures', 'claude_sse_cases.json');

function extract(src, startSig, endSig) {
  const a = src.indexOf(startSig);
  if (a < 0) throw new Error('없음: ' + startSig);
  const b = src.indexOf(endSig, a + startSig.length);
  if (b < 0) throw new Error('끝 없음: ' + endSig);
  return src.slice(a, b);
}
function functionsFrom(appSrc) {
  const call = extract(appSrc, 'async function callClaude(userText, onDelta', '\n// ════════════════════════════════════════════\n//  Chat UI');
  const hasHelper = appSrc.indexOf('async function readClaudeStream(res, h) {') >= 0;
  const helper = hasHelper ? extract(appSrc, 'async function readClaudeStream(res, h) {', '\nasync function callClaude(userText, onDelta') : '';
  return helper + '\n' + call;
}
function fakeRes(text, chunkSize) {
  const bytes = Buffer.from(text, 'utf8');
  let i = 0;
  return { ok: true, status: 200, body: { getReader: function () {
    return { read: function () {
      if (i >= bytes.length) return Promise.resolve({ done: true });
      const v = new Uint8Array(bytes.slice(i, i + chunkSize)); i += chunkSize;
      return Promise.resolve({ done: false, value: v });
    }, cancel: function () {} };
  } } };
}
async function runOnce(fnSrc, sse, chunkSize) {
  const ctx = {
    aiReady: function () { return true; }, aiGateMsg: function () { return ''; },
    fetchKbLawLists: async function () { return { watch: [], hidden: [] }; },
    buildAdvisoryContext: async function () { return { lawTopics: [], ragContext: '', lawArticleContext: '', addonContext: '', topicContext: '', citingContext: '', annexContext: '', pendingContext: '', pendingNewContext: '', yakContext: '', kbContext: '', customContext: '', newsContext: '', lawTrackContext: '', assemblyContext: '' }; },
    RagCore: { fillKbLawList: function (s) { return s; } },
    SYSTEM_PROMPT: 'x', lastAdvSearchMeta: [], chatHistory: [], trimAdvHistory: function (h) { return { messages: h, dropped: 0 }; },
    window: {}, STREAM_IDLE_MS: 180000, lastLawmapData: null, lastAdvChunkIds: [], lastAnnexSources: [],
    verifyCitationsRemote: async function () { return null; }, lastWebSources: [], WEB_SRC_PREFIX: '[웹] ',
    console: { warn: function () {}, log: function () {} },
    claudeFetch: async function () { return fakeRes(sse, chunkSize); },
    TextDecoder: TextDecoder, setTimeout: setTimeout, clearTimeout: clearTimeout, Promise: Promise, JSON: JSON, Date: Date, Math: Math, String: String, Set: Set, Error: Error,
  };
  vm.createContext(ctx);
  vm.runInContext(fnSrc + '\nthis.__call = callClaude;', ctx);
  let answer, error = null;
  const deltas = [];
  try { answer = await ctx.__call('q', function (t) { deltas.push(t.length); }); } catch (e) { error = String(e && e.message || e); }
  return { answer: answer === undefined ? null : answer, error: error, webSources: ctx.lastWebSources, lawmap: ctx.lastLawmapData, lastDelta: deltas.length ? deltas[deltas.length - 1] : 0 };
}

async function main() {
  const argv = process.argv.slice(2);
  const fx = JSON.parse(fs.readFileSync(FIX, 'utf8'));
  const from = argv.indexOf('--expect-from');
  if (from >= 0) {
    const oldSrc = functionsFrom(fs.readFileSync(argv[from + 1], 'utf8'));
    for (const c of fx.cases) c.expected = await runOnce(oldSrc, c.sse, 4096);
    fx.meta.expected_from = path.basename(argv[from + 1]) + ' (' + new Date().toISOString().slice(0, 10) + ')';
    fs.writeFileSync(FIX, JSON.stringify(fx, null, 1) + '\n');
    console.log('기대값 다시 씀: ' + fx.cases.length + '건');
    return;
  }
  const newSrc = functionsFrom(fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8'));
  let fails = 0, total = 0;
  for (const c of fx.cases) {
    for (const size of [1, 7, 64, 4096]) {
      total++;
      const got = await runOnce(newSrc, c.sse, size);
      const g = JSON.stringify(got), w = JSON.stringify(c.expected);
      if (g === w) console.log('ok    ' + c.id + ' (조각 ' + size + ')');
      else { fails++; console.log('FAIL  ' + c.id + ' (조각 ' + size + ')\n      got  ' + g.slice(0, 600) + '\n      want ' + w.slice(0, 600)); }
    }
  }
  // 도우미가 정말 쓰이는가(복제 아님) — callClaude 본문에 readClaudeStream 호출 1회, 옛 루프 흔적 없음
  total++;
  const app = fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8');
  const call = extract(app, 'async function callClaude(userText, onDelta', '\n// ════════════════════════════════════════════\n//  Chat UI');
  const okStruct = (call.match(/readClaudeStream\(res,/g) || []).length === 1 && call.indexOf('getReader()') < 0;
  console.log((okStruct ? 'ok    ' : 'FAIL  ') + 'callClaude는 readClaudeStream을 한 번 부르고 자체 루프가 없다');
  if (!okStruct) fails++;
  console.log('\n' + (fails ? 'FAIL ' + fails + '/' + total : 'ALL OK ' + total + '/' + total));
  process.exit(fails ? 1 : 0);
}
main().catch(function (e) { console.log('FAIL 예외 ' + (e && e.stack || e)); process.exit(1); });
