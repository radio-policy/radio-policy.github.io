// #342 채점화면 §7 시험 2·10·12 — 채점 화면 _grEval(app.js)을 공유 케이스(tests/fixtures/grading_eval_cases.json)로 돌려
// 크롤러 team_grading.classify_article(py, tests/test_grading_screen.py)과 같은 답인지 본다. app.js는 브라우저 파일이라
// 필요한 함수만 소스에서 떼어 vm 안에서 돌린다(DB·화면 없음). 실행: node tests/grading_eval.test.js
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

const ROOT = path.join(__dirname, '..');
const APP = fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8');
const CASES = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'grading_eval_cases.json'), 'utf8'));

// 'function NAME(' 부터 짝이 맞는 '}'까지 — 문자열·정규식 안의 괄호는 건너뛴다(이 함수들엔 정규식 리터럴이 없다)
function fnSrc(name) {
  let at = APP.indexOf('\nfunction ' + name + '(');
  if (at < 0) at = APP.indexOf('\nasync function ' + name + '(');
  assert.ok(at >= 0, 'app.js에 함수 없음: ' + name);
  let i = APP.indexOf('{', at), depth = 0, q = null;
  for (; i < APP.length; i++) {
    const ch = APP[i];
    if (q) { if (ch === '\\') { i++; continue; } if (ch === q) q = null; continue; }
    if (ch === '"' || ch === "'" || ch === '`') { q = ch; continue; }
    if (ch === '/' && APP[i + 1] === '/') { i = APP.indexOf('\n', i); continue; }
    if (ch === '{') depth++;
    else if (ch === '}' && --depth === 0) return APP.slice(at + 1, i + 1);
  }
  throw new Error('괄호 짝 없음: ' + name);
}

const ctx = vm.createContext({ console });
vm.runInContext(fs.readFileSync(path.join(ROOT, 'supabase', 'functions', '_shared', 'urgency_rules.js'), 'utf8'), ctx);
vm.runInContext('var _urRules = []; var _urByIdSrc = null, _urByIdMap = {}; var _gr = null;\n' +
  ['_urIdSortKey', '_urRuleCmp', '_urSentenceNorm', '_urRulesById', '_teamEnabledRules', '_grCandRule', '_grEval',
   '_grOwn', '_grRecvNotUrgent', '_grLowering', '_urIsLowering'].map(fnSrc).join('\n'), ctx);

function fold(kind) { return kind === 'near' || kind === 'unrelated' ? 'other' : kind; }

let n = 0;
CASES.cases.forEach(function(c, idx) {
  const nid = 'n' + idx;
  const news = Object.assign({ id: nid, screen_text: '', summary: '' }, c.news);
  const item = { news_id: nid, common_level_at_build: c.news.urgency,
                 team_source_at_build: c.human ? 'human' : 'common', team_level_at_build: c.human || c.news.urgency,
                 hit_kind_at_build: 'unrelated' };
  const verd = (c.verdicts || []).map(function(v) { return Object.assign({ news_id: nid, team_id: CASES.team_id, status: 'done' }, v); });
  ctx._urRules = JSON.parse(JSON.stringify(CASES.rules));
  ctx._gr = { teamId: CASES.team_id, mode: c.mode, gateIds: CASES.gate_ids, items: [item], news: { [nid]: news },
              verdicts: { [nid]: verd }, keywords: [] };
  const out = vm.runInContext('_grEval(' + JSON.stringify(c.cands || []) + ', null)', ctx)[nid];
  const e = c.expect;
  assert.ok(out && !out.pending, c.name + ': 결과 없음/대기');
  assert.strictEqual(out.level, e.level, c.name + ' level');
  assert.strictEqual(out.source, e.source === 'rule' && (c.cands || []).some(function(x) { return x.rule_id === e.rule_id; }) ? 'cand' : e.source, c.name + ' source');
  assert.strictEqual(out.rule_id || null, e.rule_id, c.name + ' rule_id');
  if (e.kind) assert.strictEqual(fold(out.kind), fold(e.kind), c.name + ' kind');
  n++;
});

// 시험 12 — 팀 전용 ∧ 예측 중요 ∧ 답 보통 = 「받되 급하지 않음」, 공통 기사·다른 답은 아님
ctx._gr = { mode: 'follow', news: { a: { team_only: true }, b: {} } };
assert.strictEqual(vm.runInContext("_grRecvNotUrgent('a', '긴급', '보통')", ctx), true);
assert.strictEqual(vm.runInContext("_grRecvNotUrgent('a', '긴급', '긴급')", ctx), false);
assert.strictEqual(vm.runInContext("_grRecvNotUrgent('b', '긴급', '보통')", ctx), false);
// own에선 어느 규칙도 내림이 아님, follow에선 그대로
const low = JSON.stringify({ mode: 'set', level: '보통' });
assert.strictEqual(vm.runInContext('_grLowering(' + low + ')', ctx), true);
ctx._gr.mode = 'own';
assert.strictEqual(vm.runInContext('_grLowering(' + low + ')', ctx), false);

// 구조 — 폴백은 「함수 없음」일 때만, 로그아웃 때 채점 창 비움(시험 9·18)
const load = fnSrc('_grLoadNews');
assert.ok(/if \(!_grRpcMissing\(r\.error\)\) throw r\.error;/.test(load), '_grLoadNews: 함수 없음 아닌 오류는 던진다');
assert.ok(fnSrc('_grAuthChanged').indexOf('_grDropOnAuthLoss();') >= 0, '_grAuthChanged가 채점 창 비우기를 부른다');
assert.ok(/body\.innerHTML = ''/.test(fnSrc('_grDropOnAuthLoss')), 'gr-body 비움');
assert.ok(/팀 전용 수집에 쓰는 규칙은 AI 확인 조건을 비울 수 없습니다/.test(fnSrc('grApply')), 'grApply가 문장 빈 관문 후보를 막는다');

console.log('grading_eval.test.js: ' + n + '개 케이스 + 구조 확인 통과');
