// 자문 검색 회귀 하네스 — 텔레그램(rag.ts) 경로 (#201, 2026-09-24 B-2)
//
// 실행(저장소 루트, .env의 SUPABASE_URL·SUPABASE_SERVICE_KEY 사용; deno는 npm 패키지 `deno`로도 된다):
//   deno run --no-check --allow-net --allow-env --allow-read --allow-write tests/rag_regress_deno.ts --tag before [--only q01,q02] [--raw] [--rag <rag.ts 경로>]
// 출력: tests/fixtures/rag_regress_out/<tag>_<시각>.json (git 제외). 비교는 python tests/rag_regress_diff.py A.json B.json
//
// Haiku 확장은 픽스처의 고정 확장어, Voyage 임베딩은 tests/fixtures/rag_regress_embed_cache.json으로 바꿔 끼운다(rag.ts testHooks)
// → Anthropic API 0회. 캐시에 없는 텍스트만 Voyage를 직접 불러(VOYAGE_API_KEY) 캐시에 추가한다.
// ANTHROPIC_API_KEY는 더미('test')로 넣는다 — searchLawArticles가 키 유무로 확장 사용을 가르는데, 훅이 먼저 가로채므로 호출은 없다.
// 결정적 모드(기본): document_chunks 조회 중 order 없는 limit(키워드 ilike limit 4)에 order('id')를 붙여 임의 4건 잡음을 걷어낸다
// (브라우저 하네스와 같은 규칙). --raw 는 운영 그대로. --rag 는 비교용 사본 모듈(예: 변경 전 코드)을 대신 읽는다.
// 규칙 A/B용(2026-09-26, 사내 권고 rag_core 보강 A/B):
//   --set <경로>      다른 질문 세트(형식은 회귀 세트와 같음, 저장소 루트 기준 경로)
//   --no-expand       확장어 없이(Haiku 확장 실패·사내 이식본과 같은 조건) — 픽스처의 expanded를 무시하고 빈 배열
//   --rpc-cache <경로> RPC 결과를 '함수명+인자' 열쇠로 기록하고, 같은 열쇠가 다시 오면 기록을 돌려준다(오류 난 결과는 기록 안 함).
//                     규칙 변경이 인자를 바꾸지 않는 갈래(trgm·의미검색·요약)는 A/B 양쪽이 같은 결과를 받아 잡음이 0이 되고,
//                     키워드가 바뀐 갈래(search_chunks_keywords 등)만 새로 조회된다. 파일이 커지므로 git 제외 폴더에 둘 것.
// 출력의 lab = 청크 id → '문서명 앞부분 조문' 이름표(rag_regress_diff.py가 있으면 이름으로 보여 준다).
// annexIds = 실은 별표 조각 「법령명|별표 N|chunk_index」(별표 동반 2칸 + 머리 보충, 덧붙이기 별표 칸은 앞에 +) — 별표 이름(annex)만으로는
//   머리 조각만 들어와도 같아 보여 행 단위 변화를 못 본다(장동선 판정 §4-7). 필수 행은 tests/fixtures/annex_rows_cases.json.
// 자문 빠뜨림 1차(#283, 2026-10-06): 덧붙이기 구역(상한 구제 spill · 위임/같은 고시 addon)의 조각 id·항목도 따로 남긴다 —
//   기존 갈래(rag·extra·added·citing)는 그대로 비교하고, 덧붙인 것만 새 칸에서 본다.
//   --with-text      질문마다 Sonnet에 들어갈 참조 자료 전문(systemVariable)을 sv 칸에 저장(필수 조문 재현율 측정용, 파일이 커진다)
//   --core-opts JSON 덧붙이기 상한을 이번 실행에만 바꾼다(무료 측정으로 상한 고르기) — 예: '{"DELEG_OPTS":{"up":2},"ADDON_OPTS":{"spillMax":1}}'
//                    rag_core.js의 DELEG_OPTS·NEIGHBOR_OPTS·ADDON_OPTS 객체에 합친다(운영 코드는 그대로). 2차(10-06)부터 XREF_OPTS도.
// 사업자 이용약관 구역(#312-보론2, 2026-10-16): 결과 행 yak = { ids, keys, chars, top, words, error, approved, textLen }(옛 rag.ts면 null),
//   --with-text면 yakText(구역 글 — sv에서 이 글을 떼면 구역 밖 바이트 비교가 된다).
//   --topic-rank     관련 법령 체계(#329) — 구역이 꺼져 있어도 질문마다 근거 조문으로 모든 주제의 점수(D1′ 가중·raw)를 매겨 상위 5(raw ≥ 1)를 topicRank 칸에 남긴다([이름, 가중, raw])
//   --rest-pad N     대시보드 조건 흉내(2차, 10-06) — 전체 상한(trimAddOns)의 「나머지 길이」에 N자를 더한다(대시보드에만 있는
//                    시행예정·팀 추가 지식·법령 개정 동향 구역 몫). 결과의 meta(search_meta의 addons·law_delegations 행)에 덜어 낸 개수가 남는다.
// 자문 품질 1차 묶음(#339, 2026-11-08 — rag_core.js PLAN_OPTS, 운영은 꺼 둠):
//   --plan <경로> --plan-set <세트명>  질문 분석 고정 응답(세션이 쓴 {sets: {세트명: {문항id: {kind, laws, queries, named, aspects}}}})으로 PLAN_OPTS.on을 켠다(API 0).
//                    고정 응답에 없는 문항은 분석 실패(null)로 — 그 문항은 갈래·정찰·체크리스트 없이(fail-open 경로).
//   --scout-fixed N  정찰 호출을 고정 규칙으로 — 색인의 앞 N개 R번호 + 첫 L번호를 고른 것으로 친다(기본 4, 0이면 빈 고르기). --scout-null = 정찰 실패(null).
//   결과 행 plan·branch(갈래 칸 조각 id)·scout({ids, items, idx, idxChars, counts, picks, skipped, trimmed})·lens.scout·lens.checklist,
//   --with-text면 scoutIndex(정찰에 보낸 색인 글)도.
import { createClient } from 'jsr:@supabase/supabase-js@2';

const ROOT = new URL('../', import.meta.url);
const argvEarly = (name: string) => { const i = Deno.args.indexOf(name); return i >= 0 ? Deno.args[i + 1] : ''; };
const setPath = argvEarly('--set') ? new URL(argvEarly('--set'), ROOT) : new URL('fixtures/rag_regression_set.json', ROOT + 'tests/');
const cachePath = new URL('fixtures/rag_regress_embed_cache.json', ROOT + 'tests/');
const outDir = new URL('fixtures/rag_regress_out/', ROOT + 'tests/');

function parseEnvFile(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of text.split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z_][A-Z0-9_]*)\s*=\s*(.*)$/);
    if (m) out[m[1]] = m[2].trim().replace(/^"(.*)"$/, '$1');
  }
  return out;
}
const dotenv = parseEnvFile(await Deno.readTextFile(new URL('.env', ROOT)).catch(() => ''));
for (const k of ['SUPABASE_URL', 'SUPABASE_SERVICE_KEY', 'VOYAGE_API_KEY']) {
  if (!Deno.env.get(k) && dotenv[k]) Deno.env.set(k, dotenv[k]);
}
if (!Deno.env.get('ANTHROPIC_API_KEY')) Deno.env.set('ANTHROPIC_API_KEY', 'test');   // 훅이 가로챈다 — 실제 호출 없음

const args = Deno.args;
const argv = (name: string) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : ''; };
const tag = argv('--tag') || 'run';
const only = argv('--only') ? new Set(argv('--only').split(',')) : null;
const deterministic = !args.includes('--raw');
const withText = args.includes('--with-text');
const ragPath = argv('--rag') ? new URL(argv('--rag'), ROOT) : new URL('supabase/functions/_shared/rag.ts', ROOT);

const rag = await import(ragPath.href);
const coreOpts = argv('--core-opts') ? JSON.parse(argv('--core-opts')) as Record<string, Record<string, unknown>> : null;
const restPad = Number(argv('--rest-pad') || 0);
const topicRank = args.includes('--topic-rank');
if (restPad) rag.testHooks.restPad = restPad;
if (coreOpts) {
  // deno-lint-ignore no-explicit-any
  const RC = (globalThis as any).RagCore;
  for (const [k, v] of Object.entries(coreOpts)) {
    if (!RC || !RC[k] || typeof RC[k] !== 'object') throw new Error('--core-opts: RagCore.' + k + ' 객체가 없음');
    Object.assign(RC[k], v);
  }
}
const set = JSON.parse(await Deno.readTextFile(setPath));
// 자문 품질 1차 묶음(#339) 고정 응답
const planPath = argv('--plan'), planSet = argv('--plan-set');
let scoutIndexText = '';
if (planPath) {
  if (!planSet) throw new Error('--plan에는 --plan-set <세트명>이 필요');
  const fx = JSON.parse(await Deno.readTextFile(new URL(planPath, ROOT)));
  const bySet = (fx.sets || {})[planSet] || {};
  const byText = new Map<string, unknown>(set.questions.map((q: { id: string; question: string }) => [q.question, bySet[q.id] || null]));
  // deno-lint-ignore no-explicit-any
  (globalThis as any).RagCore.PLAN_OPTS.on = true;
  rag.testHooks.plan = (question: string) => Promise.resolve((byText.get(question) || null) as Record<string, unknown> | null);
  const scoutNull = args.includes('--scout-null');
  const nFixed = argv('--scout-fixed') !== '' ? Number(argv('--scout-fixed')) : 4;
  rag.testHooks.scout = (req: Record<string, unknown>) => {
    const msgs = (req.messages || []) as { content: string }[];
    const text = String(msgs[0]?.content || '');
    scoutIndexText = text;
    if (scoutNull) return Promise.resolve(null);
    const rs = Array.from(text.matchAll(/^(R\d+) /gm)).map((m) => m[1]).slice(0, nFixed);
    const ls = Array.from(text.matchAll(/^(L\d+) /gm)).map((m) => m[1]).slice(0, nFixed > 0 ? 1 : 0);
    return Promise.resolve({ pick: rs.concat(ls), need: [], missing_aspects: [] });
  };
}
let cache: Record<string, number[]> = {};
try { cache = JSON.parse(await Deno.readTextFile(cachePath)); } catch { cache = {}; }
const cacheMiss: string[] = [];
const expandMap = new Map<string, string[]>(set.questions.map((q: { question: string; expanded: string[] }) => [q.question, q.expanded]));

// --expand-delay N : Haiku 확장의 실제 지연(1~2초)을 흉내 낸다 — 확장 대기와 trgm·시맨틱을 겹치는 효과(B-2)는 이 지연이 있어야 보인다
const expandDelay = Number(argv('--expand-delay') || 0);
const noExpand = args.includes('--no-expand');
rag.testHooks.expand = (query: string) => {
  const e = noExpand ? [] : expandMap.get(query);
  if (!e) throw new Error('픽스처에 없는 질문: ' + query);
  if (!expandDelay) return Promise.resolve(e.slice());
  return new Promise<string[]>((res) => setTimeout(() => res(e.slice()), expandDelay));
};
rag.testHooks.embed = async (query: string, model: string) => {
  const key = (model || 'voyage-4-lite') + '|' + query;
  if (cache[key]) return cache[key].slice();
  const apiKey = Deno.env.get('VOYAGE_API_KEY') || '';
  if (!apiKey) { console.warn('[임베딩 캐시 없음, VOYAGE_API_KEY도 없음]', key.slice(0, 60)); return null; }
  const res = await fetch('https://api.voyageai.com/v1/embeddings', {
    method: 'POST', headers: { 'Authorization': `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: model || 'voyage-4-lite', input: [query], input_type: 'query' }),
  });
  if (!res.ok) { console.warn('[Voyage 실패]', res.status); return null; }
  const data = await res.json();
  const emb = data.data?.[0]?.embedding || null;
  if (emb) { cache[key] = emb; cacheMiss.push(key); }
  return emb;
};

const sb = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_KEY')!);
if (deterministic) {
  // deno-lint-ignore no-explicit-any
  const anySb = sb as any;
  const origFrom = anySb.from.bind(anySb);
  anySb.from = (table: string) => {
    const qb = origFrom(table);
    if (table !== 'document_chunks') return qb;
    const origSelect = qb.select.bind(qb);
    qb.select = (...a: unknown[]) => {
      const fb = origSelect(...a);
      let ordered = false;
      const oOrder = fb.order.bind(fb), oLimit = fb.limit.bind(fb);
      fb.order = (...o: unknown[]) => { ordered = true; return oOrder(...o); };
      fb.limit = (n: number, o?: unknown) => { if (!ordered) { ordered = true; oOrder('id', { ascending: true }); } return oLimit(n, o); };
      return fb;
    };
    return qb;
  };
}
// RPC 호출을 질문별로 기록한다(함수명·행수·오류코드·ms) — trgm이 statement_timeout(57014)으로 0건이 되는 fail-open 경로를
// 결과 차이의 원인으로 식별하기 위해. 2026-09-24 실측: 두 하네스를 동시에 돌리면 trgm 5~6초가 8초 한도를 넘겨 조용히 비었다.
let rpcLog: Record<string, unknown>[] = [];
const rpcCachePath = argv('--rpc-cache') ? new URL(argv('--rpc-cache'), ROOT) : null;
let rpcCache: Record<string, { data: unknown; error: unknown }> = {};
if (rpcCachePath) { try { rpcCache = JSON.parse(await Deno.readTextFile(rpcCachePath)); } catch { rpcCache = {}; } }
let rpcCacheAdded = 0, rpcCacheHit = 0;
// 열쇠: 함수명 + 인자 JSON. 임베딩 벡터는 길어서 FNV-1a 지문으로 줄인다(같은 캐시 임베딩이면 같은 지문).
const fnv = (s: string) => { let h = 0x811c9dc5; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; } return h.toString(16); };
const rpcKey = (fn: string, params: unknown) => fn + '|' + JSON.stringify(params, (k, v) => (Array.isArray(v) && v.length > 64 && typeof v[0] === 'number') ? 'vec:' + v.length + ':' + fnv(JSON.stringify(v)) : v);
{
  // deno-lint-ignore no-explicit-any
  const anySb = sb as any;
  const origRpc = anySb.rpc.bind(anySb);
  anySb.rpc = (fn: string, params?: unknown, opts?: unknown) => {
    const t0 = performance.now();
    const key = rpcCachePath ? rpcKey(fn, params) : '';
    if (rpcCachePath && rpcCache[key]) {
      const hit = rpcCache[key] as { data?: unknown[]; error?: unknown };
      rpcCacheHit++;
      rpcLog.push({ fn, ms: 0, rows: Array.isArray(hit.data) ? hit.data.length : null, error: null, cached: true });
      // 호출측이 결과를 고쳐 쓰므로(merge의 _trgm_score 등) 매번 새 사본을 돌려준다
      return { then: (onOk?: (v: unknown) => unknown, onErr?: (e: unknown) => unknown) =>
        Promise.resolve({ data: structuredClone(hit.data), error: null }).then(onOk, onErr) };
    }
    const builder = origRpc(fn, params, opts);
    const origThen = builder.then.bind(builder);
    builder.then = (onOk?: (v: unknown) => unknown, onErr?: (e: unknown) => unknown) => origThen((r: { data?: unknown[]; error?: { code?: string; message?: string } }) => {
      rpcLog.push({ fn, ms: Math.round(performance.now() - t0), rows: Array.isArray(r?.data) ? r.data.length : null, error: r?.error ? (r.error.code || r.error.message) : null });
      if (rpcCachePath && r && !r.error) { rpcCache[key] = { data: structuredClone(r.data ?? null), error: null }; rpcCacheAdded++; }
      return onOk ? onOk(r) : r;
    }, onErr);
    return builder;
  };
}
// 검색 단계 로그를 질문별로 붙잡는다(조문 보강·역참조 건수 — fail-open 경로가 0건으로 새는지)
const origLog = console.log;
let logLines: string[] = [];
console.log = (...a: unknown[]) => {
  const s = a.map((x) => typeof x === 'string' ? x : JSON.stringify(x)).join(' ');
  if (/\[조문 보강\]|\[역참조 발췌\]/.test(s)) logLines.push(s.slice(0, 300));
};

const ids = (list: { id?: unknown }[]) => (list || []).map((c) => c && c.id);
const out = { tag, at: new Date().toISOString(), rag: ragPath.pathname, set: setPath.pathname, noExpand, deterministic, expandDelayMs: expandDelay, coreOpts, restPad, results: [] as Record<string, unknown>[], cacheMiss: [] as string[], totalMs: 0 };
for (const q of set.questions) {
  if (only && !only.has(q.id)) continue;
  logLines = []; rpcLog = []; scoutIndexText = '';
  const t0 = performance.now();
  let ctx: Record<string, unknown> = {}, err: string | null = null;
  try { ctx = await rag.buildAdvisoryContext(sb, q.question); } catch (e) { err = String((e as Error)?.message || e); }
  const ms = Math.round(performance.now() - t0);
  const annex = ctx.annex as { text: string; sources: string[]; ids?: string[] } | undefined;
  const citing = ctx.citing as { text: string; ids: number[] } | undefined;
  const news = ctx.news as { text: string; sources: string[] } | undefined;
  const addOns = ctx.addOns as { text: string; chunks: unknown[]; ids: number[]; items: unknown[];
    parts?: { annex?: { doc_name: string; no: string; cis?: number[] } | null } } | undefined;
  // 실은 별표 조각(장동선 판정 §4-7·§8-B) — 별표 동반 「법령명|별표 N|chunk_index」 + 덧붙이기 별표 칸 「+법령명|별표 N|chunk_index」
  const addAnnex = addOns?.parts?.annex;
  const annexIds = (annex?.ids || []).concat(addAnnex ? (addAnnex.cis || []).map((ci) => '+' + addAnnex.doc_name.split('(')[0].trim() + '|별표 ' + addAnnex.no + '|' + ci) : []);
  const pnew = ctx.pendingNew as { text: string; chunks: unknown[]; ids: number[]; laws: unknown[] } | undefined;   // 시행 전 제정 법령(#311)
  // 사업자 이용약관 구역(#312-보론2) — 옛 rag.ts(--rag 옛 HEAD 사본)엔 없다
  const yak = ctx.yak as { text: string; chunks: unknown[]; ids: number[]; keys: string[]; chars: number; top: number | null; words: string[]; error: string | null; approved: unknown } | undefined;
  // 관련 법령 체계(#329) — 옛 rag.ts엔 없다
  const topic = ctx.topic as { text: string; names: string[]; scores: number[]; raws: number[]; chars: number; present: string[] } | undefined;
  const topicSel = ctx.topicSel as { best: number; bestRaw: number; cands: number; blocked: boolean; bases: number } | undefined;
  let topicRankRow: unknown = null;
  if (topicRank && !err) {
    // deno-lint-ignore no-explicit-any
    const RC = (globalThis as any).RagCore;
    const g = RC.topicGraph(await rag.loadTopicGraph(sb));
    const bases = RC.topicBases({ extra: ctx.extra, spill: ctx.spill, rag: ctx.chunks });
    const all = RC.scoreTopics(bases, g.topics, g.edges).filter((t: { raw: number }) => t.raw > 0).slice(0, 5);   // D1′ 가중 점수 순 상위 5(raw ≥ 1)
    topicRankRow = { bases: bases.map((b: { fam: string; key: string }) => b.fam + ' ' + b.key),
      top: all.map((t: { name: string; score: number; raw: number }) => [t.name, Math.round(t.score * 1000) / 1000, t.raw]) };
  }
  // 자문 품질 1차 묶음(#339) — 옛 rag.ts엔 없다(undefined)
  const scout = ctx.scout as { text: string; ids: number[]; chunks: unknown[]; items: unknown[]; idx?: number; idxChars?: number; counts?: unknown; picks?: number; skipped?: string | null; trimmed?: number; need?: number } | undefined;
  const branchRows = (ctx.branch as { id?: unknown; _branch?: string }[] | undefined) || [];
  const lab: Record<string, string> = {};
  for (const c of ([] as { id?: unknown; doc_name?: string; article_no?: string }[])
    .concat((ctx.chunks as []) || [], (ctx.extra as []) || [], (citing?.chunks as []) || [], (ctx.spill as []) || [], (addOns?.chunks as []) || [], (pnew?.chunks as []) || [], (yak?.chunks as []) || [],
      branchRows as [], (scout?.chunks as []) || [])) {
    if (c && c.id != null) lab[String(c.id)] = String(c.doc_name || '').split('(')[0].slice(0, 30) + ' ' + String(c.article_no || '').split('(')[0];
  }
  out.results.push({
    id: q.id, ms, error: err,
    rag: ids(ctx.chunks as []), extra: ids(ctx.extra as []), added: ctx.addedIds || [], citing: citing?.ids || [],
    annex: annex?.sources || [], annexIds, kb: ((ctx.kb as { doc_id: string; chunk_idx: number }[]) || []).map((r) => r.doc_id + ':' + r.chunk_idx),
    news: news?.sources || [],
    spill: ids((ctx.spill as []) || []), addon: addOns?.ids || [], addItems: addOns?.items || [],
    pnew: pnew?.ids || [], pnewLaws: pnew?.laws || [],
    topic: topic ? { names: topic.names, scores: topic.scores, raws: topic.raws, present: topic.present, chars: topic.chars, best: topicSel?.best, bestRaw: topicSel?.bestRaw, cands: topicSel?.cands, blocked: topicSel?.blocked, bases: topicSel?.bases } : null,
    ...(topicRank ? { topicRank: topicRankRow } : {}),
    // deno-lint-ignore no-explicit-any
    ...(ctx.annexWhole ? { wholeIds: ((ctx.annexWhole as any).rows || []).map((c: { id?: number }) => c.id) } : {}),   // 통째로 실은 별표의 조각 id(인용 대조 목록 맨 뒤에 붙는 것)
    yak: yak ? { ids: yak.ids, keys: yak.keys, chars: yak.chars, top: yak.top, words: yak.words, error: yak.error, approved: yak.approved, textLen: yak.text.length } : null,
    ...(planPath ? { plan: ctx.plan ?? null, branch: branchRows.map((b) => b.id), branchTags: branchRows.map((b) => b._branch),
      // deno-lint-ignore no-explicit-any
      branchUnits: branchRows.map((b) => String((b as any).doc_name || '').split('(')[0].trim() + '|' + (globalThis as any).RagCore.unitKey((b as any).article_no)),
      scout: scout ? { ids: scout.ids, items: scout.items, idx: scout.idx, idxChars: scout.idxChars, counts: scout.counts, picks: scout.picks, need: scout.need, skipped: scout.skipped, trimmed: scout.trimmed || 0 } : null } : {}),
    lens: { law: String(ctx.lawContext || '').length, citing: (citing?.text || '').length, annex: (annex?.text || '').length,
            news: (news?.text || '').length, asm: String(ctx.asm || '').length, addon: (addOns?.text || '').length, pnew: (pnew?.text || '').length, yak: (yak?.text || '').length, topic: (topic?.text || '').length,
            ...(planPath ? { scout: (scout?.text || '').length, checklist: String(ctx.checklist || '').length } : {}),
            systemVariable: String(ctx.systemVariable || '').length },
    log: logLines.slice(), rpc: rpcLog.slice(), lab,
    meta: ((ctx.searchMeta as { fn: string }[]) || []).filter((m) => m.fn === 'addons' || m.fn === 'law_delegations' || m.fn === 'pending_new' || m.fn === 'yak_gate' || m.fn === 'yak_section' || m.fn === 'topics' || m.fn === 'named_annex'
      || m.fn === 'plan' || m.fn === 'branch' || m.fn === 'scout' || m.fn === 'annex_parent' || m.fn === 'annex_whole'),   // yak_gate = 약관 게이트(#312-보론), yak_section = 약관 구역(#312-보론2), named_annex = 질문이 지목한 별표(#335), annex_whole = 별표 통째(ANNEX_OPTS.whole), plan·branch·scout = #339
    ...(withText ? { sv: String(ctx.systemVariable || ''), ...(yak?.text ? { yakText: yak.text } : {}), ...(topic?.text ? { topicText: topic.text } : {}), ...(scoutIndexText ? { scoutIndex: scoutIndexText } : {}) } : {}),
  });
  origLog('[ragRegress]', q.id, ms + 'ms', err || '');
}
console.log = origLog;
out.cacheMiss = cacheMiss;
out.totalMs = out.results.reduce((a, r) => a + (r.ms as number), 0);
if (cacheMiss.length) await Deno.writeTextFile(cachePath, JSON.stringify(cache));
if (rpcCachePath && rpcCacheAdded) await Deno.writeTextFile(rpcCachePath, JSON.stringify(rpcCache));
if (rpcCachePath) origLog('[ragRegress] RPC 기록: 재사용', rpcCacheHit, '· 새로 기록', rpcCacheAdded);
await Deno.mkdir(outDir, { recursive: true });
const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, '');
const outPath = new URL(`${tag}_${stamp}.json`, outDir);
await Deno.writeTextFile(outPath, JSON.stringify(out, null, 1));
console.log('[ragRegress] 저장:', outPath.pathname, '총', out.totalMs + 'ms', '캐시 추가', cacheMiss.length, deterministic ? '(결정적 모드)' : '(raw)');
