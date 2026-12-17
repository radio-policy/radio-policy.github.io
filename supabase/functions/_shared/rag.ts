// ============================================================================
//  공용: AI 자문 RAG 파이프라인 (app.js 자문 경로의 서버판 — telegram-webhook에서 사용)
//
//  검색의 **순수 규칙**(키워드 추출·법령 어휘 대응표·제외어·RRF 융합·조문 정밀검색 순위·컨텍스트 문구·상한 상수)은
//  `_shared/rag_core.js` 한 파일에 있고 app.js와 이 파일이 같은 파일을 읽는다(#215, 2026-09-25, 개선안 §4-2-12 단계 A).
//  이 파일에는 DB 조회·Haiku 확장·임베딩·Sonnet 스트림·텔레그램 전용 지시(3,000자·5,000토큰)만 남는다.
//  규칙을 고치려면 rag_core.js를 고치고 이 함수(telegram-webhook)를 재배포. 여기서 같은 이름을 다시 정의하지 말 것
//  (tests/rag_core.test.js 구조 가드). 종전에는 '동일 유지' 주석으로만 지켰고 실제로 3곳이 갈라져 있었다(배경역사 #215).
//
//  키: ANTHROPIC_API_KEY·VOYAGE_API_KEY는 Edge Function Secrets에서만 읽는다.
//  app_config(claude_key, anon 노출)를 서버에서 재사용하지 말 것 — 지침 do-not.
// ============================================================================

import type { SupabaseClient } from 'jsr:@supabase/supabase-js@2';
// [원문 확인됨] 검증 모듈(#155) — 브라우저·node 테스트와 같은 파일을 쓰므로 globalThis로 받는다
import './cite_verify.js';
// 자문 검색의 순수 규칙(#215) — 브라우저·node 테스트와 같은 파일이라 역시 globalThis로 받는다
import './rag_core.js';
import { recordApiUsage, callHaikuText, mergeUsage, type ApiUsage } from './usage.ts';
import { callCiteJudge2 } from './cite_judge2.ts';
// deno-lint-ignore no-explicit-any
const CiteVerify = (globalThis as any).CiteVerify;
// deno-lint-ignore no-explicit-any
const RagCore = (globalThis as any).RagCore;

// ── 사업자 이용약관 게이트(#312-보론, 2026-10-16 — 설계 local_docs/약관등록_261015/게이트_설계.md) ──
// 규칙(낱말 목록·판정·행 거르기·search_meta 한 행)은 rag_core.js yakGateWanted·dropYakRows·yakGateNote 한 곳. 여기는 입구에 거는 일만 —
// ⓐ searchChunks results(rankChunks·capSpill 앞) ⓑ searchLawArticles lawRows(rankLawHits 앞) ⓒ buildAdvisoryContext 조문 의미검색 행,
// /law 의미검색(semExtra)·요약층 다리 ⓓ buildAnnexContext 별표 인용 수집(통과 여부와 무관하게 약관 문서 건너뜀). app.js와 같은 자리 — 한쪽만 고치지 말 것.
// 질문 원문으로 입구마다 다시 판정한다(정규식 한 번, 비용 0 — 함수 서명을 안 바꾼다). rag_core.js가 함께 묶이지만 app.js와 같은 가드(함수 없으면 막음).
function yakDropRows<T extends { doc_name?: string }>(rows: T[] | null | undefined, query: string, meta?: SearchMeta): T[] {
  const src = rows || [];
  if (typeof RagCore.yakGateWanted !== 'function') return src.filter((r) => !/^[^(]+\(약관\)/.test(String(r?.doc_name || '')));
  const gate = RagCore.yakGateWanted(query);
  const out = RagCore.dropYakRows(src, gate.pass) as T[];
  RagCore.yakGateNote(meta, gate, src.length - out.length);
  return out;
}

const ANTHROPIC_URL = 'https://api.anthropic.com/v1/messages';
const VOYAGE_URL = 'https://api.voyageai.com/v1/embeddings';

// env는 반드시 trim — 콘솔 붙여넣기로 들어간 줄바꿈이 API 키에 남으면 헤더가 깨진다
const env = (k: string) => (Deno.env.get(k) || '').trim();

// 회귀 하네스 전용 훅(#201, 2026-09-24) — tests/rag_regress_deno.ts가 Haiku 확장어·Voyage 임베딩을 고정 픽스처로
// 바꿔 끼워 Anthropic API 0회로 검색 경로를 재현한다. 운영 경로(Edge)는 아무도 설정하지 않으므로 비어 있다.
export const testHooks: {
  expand?: (query: string) => Promise<string[]>;
  embed?: (query: string, model: string) => Promise<number[] | null>;
  // 대시보드 조건 흉내(#283-보론2) — 전체 상한(trimAddOns)의 「나머지 길이」에 이만큼 더한다. 대시보드에는 봇에 없는 구역 셋(시행예정·팀 추가
  // 지식·법령 개정 동향)이 더 들어가 덧붙인 조문이 봇보다 먼저 덜린다(Fable 재검토 §9-2). 운영 경로는 설정하지 않는다(0).
  restPad?: number;
  // 자문 품질 1차 묶음(#339) — 질문 분석·정찰 호출을 고정 응답으로(하네스 「켬 = 잃음 0」 측정용, API 0). 돌려주는 값은 도구 입력 객체(record_analysis·record_scout) 또는 null.
  plan?: (question: string) => Promise<Record<string, unknown> | null>;
  scout?: (req: Record<string, unknown>, question: string) => Promise<Record<string, unknown> | null>;
} = {};

// ── 자문 품질 1차 묶음(#339) 호출 — 질문 분석(2-⓪)·정찰(2-②)은 Haiku 5.5 도구 강제 한 번씩. 요청 본문은 rag_core.js planRequest·scoutRequest(app.js와 같은 글),
//    timeoutMs 안에 안 오면 끊고 null(fail-open — 그 단계 없이 간다). 비용은 api_usage에 site 라벨로.
async function callPlanTool(sb: SupabaseClient, req: Record<string, unknown>, site: string, timeoutMs: number, toolName: string): Promise<Record<string, unknown> | null> {
  const apiKey = env('ANTHROPIC_API_KEY');
  if (!apiKey) return null;
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const res = await fetch(ANTHROPIC_URL, {
      method: 'POST', signal: ctl.signal,
      headers: { 'x-api-key': apiKey, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
      body: JSON.stringify(req),
    });
    if (!res.ok) { console.warn(site + ' HTTP ' + res.status); return null; }
    const data = await res.json();
    await recordApiUsage(sb, site, (typeof data.model === 'string' && data.model) || String(req.model || ''), data.usage);
    return RagCore.toolInput(data, toolName) as Record<string, unknown> | null;
  } catch (e) { console.warn(site + ' 실패(없이 진행):', e); return null; } finally { clearTimeout(timer); }
}
// 질문 분석 — 결과는 rag_core.js parsePlan 꼴 { kind, laws, queries, named, aspects } 또는 null
type Plan = { kind: string; laws: string[]; queries: string[]; named: string[]; aspects: string[] };
async function runPlan(sb: SupabaseClient, question: string): Promise<Plan | null> {
  const input = testHooks.plan ? await testHooks.plan(question)
    : await callPlanTool(sb, RagCore.planRequest(question), 'rag.ts:plan', RagCore.PLAN_OPTS.analysisMs, RagCore.PLAN_TOOL.name);
  return RagCore.parsePlan(input) as Plan | null;
}

// 법령 검색용 키워드 추출(조사·어미 제거, 법령 명사 우선, 상한 5) — rag_core.js (#215)
const extractKeywords: (text: string) => string[] = RagCore.extractKeywords;

// ── Haiku 쿼리 확장 (실패 시 빈 배열 → 기본 키워드만) ──
async function expandQueryKeywords(apiKey: string, query: string, sb?: SupabaseClient): Promise<string[]> {
  if (testHooks.expand) return testHooks.expand(query);
  try {
    const res = await fetch(ANTHROPIC_URL, {
      method: 'POST',
      headers: { 'x-api-key': apiKey, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
      body: JSON.stringify({
        model: 'claude-haiku-4-5-20251001',
        max_tokens: 200,
        system: '당신은 한국 전파·통신 법령 검색 전문가입니다. 사용자 질문을 법령·고시 원문에서 실제 쓰이는 공식 용어로 확장합니다.',
        messages: [{ role: 'user', content: '다음 질문을 법령·고시 문서 검색용 키워드로 확장해줘. 질문 표현과 다른 동의어, 법령 공식 용어, 관련 조문 주제어 위주로 6~8개. 쉼표로만 구분해 한 줄로 출력하고 설명은 금지:\n\n' + query }],
      }),
    });
    if (!res.ok) return [];
    const data = await res.json();
    if (sb) await recordApiUsage(sb, 'rag.ts:expandQueryKeywords', (typeof data.model === 'string' && data.model) || 'claude-haiku-4-5-20251001', data.usage);
    const text = (data.content?.find((b: { type: string }) => b.type === 'text')?.text) || '';
    return text.split(',')
      .map((w: string) => w.trim().replace(/^["'\d.)\s]+|["'\s]+$/g, ''))
      .filter((w: string) => w.length >= 2 && w.length <= 25)
      .slice(0, 8);
  } catch (e) { console.warn('쿼리 확장 실패(기본 키워드로 진행):', e); return []; }
}

// ── Voyage 임베딩 (voyage-embed 함수와 동일 호출을 인라인 — 같은 프로젝트 Secret 사용) ──
// 같은 (모델, 글) 요청은 한 번만 보낸다(#311 — 시행 전 제정 법령 구역이 match_chunks_semantic과 같은 질문 임베딩을 쓴다). 실패(null)는 기억하지 않는다.
const EMB_MEMO = new Map<string, Promise<number[] | null>>();
function getQueryEmbedding(query: string, model = 'voyage-4-lite'): Promise<number[] | null> {
  if (testHooks.embed) return testHooks.embed(query, model);
  const mk = model + '|' + query;
  const hit = EMB_MEMO.get(mk);
  if (hit) return hit;
  const p = voyageEmbed(query, model);
  EMB_MEMO.set(mk, p);
  if (EMB_MEMO.size > 16) EMB_MEMO.delete(EMB_MEMO.keys().next().value as string);
  p.then((v) => { if (!v) EMB_MEMO.delete(mk); });
  return p;
}
async function voyageEmbed(query: string, model: string): Promise<number[] | null> {
  const key = env('VOYAGE_API_KEY');
  if (!key) return null;
  try {
    const res = await fetch(VOYAGE_URL, {
      method: 'POST',
      headers: { 'Authorization': `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ model, input: [query], input_type: 'query' }),
    });
    if (!res.ok) return null;
    const data = await res.json();
    return data.data?.[0]?.embedding || null;
  } catch (e) { console.warn('임베딩 실패(폴백):', e); return null; }
}

interface Chunk {
  id: number; doc_name: string; doc_category?: string; content: string; chunk_index?: number;
  notice_no?: string; article_no?: string; effective_date?: string;
  trgm_score?: number; similarity?: number;
  _score?: number; _trgm_score?: number; _semantic_score?: number; _hybrid_score?: number;
}

// 문서당 청크 상한(추가지식 8·그 외 3)·전체 상한 15는 rag_core.js rankChunks 안에서 적용된다 (#215)

// 검색 갈래별 기록(#203, 2026-09-24) — [{fn, ms, rows, error}]. buildAdvisoryContext가 배열을 만들어 각 검색
// 함수에 넘기고 answerAdvisory가 chat_logs.search_meta에 남긴다. 모듈 전역이 아니라 인자로 넘기는 이유:
// Edge isolate는 요청을 동시에 처리하므로 전역이면 두 자문의 기록이 섞인다. app.js metaRpc와 같은 형식.
export type SearchMeta = { fn: string; ms: number; rows: number | null; error: string | null; trimmed?: number; capped?: boolean; addendum?: number; apply?: number; gate?: string | null; docs?: number; pending?: number; top?: number | null; chars?: number; approved?: boolean | string | null; ids_cut?: number;
  names?: string[]; scores?: number[]; raw?: number[]; present?: string[]; best?: number; bestRaw?: number; cands?: number; blocked?: boolean;   // names…blocked = 관련 법령 체계(#329)
  tail?: string;   // tail = 질문 끝에서 뗀 요청어(#330, fn 'req_tail')
  syn?: boolean; off?: string[];   // syn·off = 요금·할인 대응 발동(#334, fn 'tariff' — RagCore.tariffMeta)
  // 자문 품질 1차 묶음(#339) — fn 'plan'(kind·laws·named·aspects = 질문 분석), 'branch'(named = 분석 지목 조 수), 'scout'(idx…items — RagCore.scoutMeta)
  kind?: string | null; laws?: number; named?: number; aspects?: number;
  idx?: number; idxChars?: number; picks?: number; need?: number; missing?: string[]; skipped?: string | null; items?: string[];
  was?: number; where?: string;   // 통째로 실은 별표(ANNEX_OPTS.whole, fn 'annex_whole' — RagCore.annexWholeMeta)
  spots?: number; gated?: number; resolved?: number; merged?: number }[];   // spots·gated·resolved = 가리킨 법령 별표(ⓑ′, fn 'annex_parent' — rows = 실린 개수, items = 「법령|번호←근거 문서 조」, error = 실패한 조회 갈래)
// 약관 게이트 행(#312-보론)은 RagCore.yakGateNote가 넣는 { fn: 'yak_gate', pass, words, dropped[, mode] } — ms·rows·error 없음(app.js와 같은 꼴)
type RpcResult = { data?: unknown; error?: { code?: string; message?: string } | null } | null;
function metaRpc(sb: SupabaseClient, meta: SearchMeta | undefined, fn: string, params: Record<string, unknown>) {
  const t0 = performance.now();
  const rec = (r: RpcResult, err?: unknown) => {
    if (!meta) return;
    meta.push({ fn, ms: Math.round(performance.now() - t0), rows: Array.isArray(r?.data) ? (r!.data as unknown[]).length : null,
      error: err ? String((err as Error).message || err) : (r?.error ? (r.error.code || r.error.message || 'error') : null) });
  };
  // Promise.resolve로 감싸 진짜 Promise를 돌려준다(PostgrestBuilder.then은 PromiseLike라 .catch 타입이 없다)
  return Promise.resolve(sb.rpc(fn, params) as unknown as PromiseLike<RpcResult>).then((r) => { rec(r); return r; }, (e: unknown) => { rec(null, e); throw e; });
}

// ── 3중 하이브리드 조문 검색 (app.js searchKeywords 이식, 상위 15개) ──
// expandP = 이미 띄운 Haiku 확장(buildAdvisoryContext가 질문당 한 번 띄워 searchLawArticles와 나눈다 — 장동선 판정 §4-3 C2-a). 없으면 여기서 부른다.
// kwQuery = 낱말 자리에만 쓸 글(자문의 끝 요청어 뗀 질문, #330 rag_core.js stripRequestTail) — 없으면 query. 확장·trgm·의미검색·약관 게이트는 query.
async function searchChunks(sb: SupabaseClient, apiKey: string, query: string, meta?: SearchMeta, expandP?: Promise<string[]>, kwQuery?: string): Promise<Chunk[]> {
  const kq = kwQuery || query;
  const baseKeywords = extractKeywords(kq);
  // trgm·시맨틱은 확장어를 쓰지 않으므로 Haiku 확장을 **기다리지 않고 먼저** 시작한다(B-2, #201, 2026-09-24).
  // trgm 5~6초(#185, SQL로는 못 줄임)와 임베딩 왕복이 확장 1~2초와 겹친다. 병합 순서는 아래에서 고정하므로 결과 동일.
  // only_current 명시 — 기본값에 기대면 status 필터 없는 오버로드로 조용히 해석될 수 있음(배경역사 #31 후속)
  const trgmP = metaRpc(sb, meta, 'search_chunks_trgm', { query_text: query, match_threshold: 0.12, match_count: 8, only_current: true })
    .then((r) => r?.data || []).catch(() => []);
  const semP = getQueryEmbedding(query).then((emb) => {
    if (!emb) return [];
    return metaRpc(sb, meta, 'match_chunks_semantic', { query_embedding: emb, match_threshold: 0.45, match_count: 8, only_current: true })
      .then((r) => r?.data || []).catch(() => []);
  });
  const expanded = await (expandP || expandQueryKeywords(apiKey, query, sb));
  // 기본 → 법령 표제어(LAW_SYNONYMS) → LLM 확장 순 (app.js searchKeywords와 동일 유지)
  const keywords: string[] = [];
  const seenKw = new Set<string>();
  for (const w of baseKeywords.concat(lawSynonymKeywords(kq)).concat(expanded)) {
    const norm = w.replace(/\s+/g, '').toLowerCase();
    if (norm.length >= 2 && !seenKw.has(norm)) { seenKw.add(norm); keywords.push(w); }
  }
  if (!keywords.length) return [];

  // 키워드 팬아웃은 RPC 1회 `search_chunks_keywords`(B-5, #208, 2026-09-24) — 종전 키워드당 document_chunks ilike limit 4를
  // 정렬 없이 따로 보냈다(≤10회, "그 단어가 든 아무 청크 4개"라 실행마다 달랐고 봇·대시보드가 갈렸다). 서버 선별 규칙(운영자 결정 (가)):
  // 질문 키워드를 많이 담은 청크 → 그 키워드가 조문 제목에 있는 청크 → 조문(제N조) → id, 앞 키워드가 집은 청크는 뒤 키워드가 다시
  // 집지 않는다(키워드당 새 청크 4건). 승인·current 필터는 RPC 안. 제외어(#173)는 조회하지 않는다('직접'은 1,470청크에 있어
  // 임의 청크를 데려온다) — 점수 계산에서는 그대로 센다. app.js searchKeywords와 동일 유지.
  const kwList = keywords.slice(0, 10).filter((kw) => !isTitleStop(kw, kq));
  type KwRow = Chunk & { kw_ord?: number };
  const kwRows: KwRow[] = kwList.length
    ? await metaRpc(sb, meta, 'search_chunks_keywords', { p_keywords: kwList, p_per_kw: 4 })
        .then((r) => (r?.data || []) as KwRow[]).catch(() => [] as KwRow[])
    : [];

  const seen = new Set<number>();
  const results: Chunk[] = [];
  for (const row of kwRows) {   // 키워드 순 → 순위 순으로 정렬돼 온다
    delete row.kw_ord;
    if (!seen.has(row.id)) { seen.add(row.id); results.push(row); }
  }
  const merge = (rows: Chunk[], field: '_trgm_score' | '_semantic_score', src: 'trgm_score' | 'similarity') => {
    for (const row of rows) {
      const val = (row[src] as number) || 0;
      const ex = results.find((r) => r.id === row.id);
      if (ex) {
        ex[field] = val;
        if (!ex.article_no && row.article_no) ex.article_no = row.article_no;
        if (!ex.notice_no && row.notice_no) ex.notice_no = row.notice_no;
        if (!ex.effective_date && row.effective_date) ex.effective_date = row.effective_date;
      } else { seen.add(row.id); row[field] = val; results.push(row); }
    }
  };
  merge(await trgmP as Chunk[], '_trgm_score', 'trgm_score');
  merge(await semP as Chunk[], '_semantic_score', 'similarity');

  // ── RRF 융합·조문 종류별 가점·문서당 상한 — rag_core.js rankChunks (#215, app.js와 같은 함수) ──
  // 문서당 상한 때문에만 빠진 조문·별표 후보(L1′ 상한 구제, #283)는 spill에 따로 붙여 돌려준다 — 채택분(배열 자체)은 그대로.
  // 약관 게이트 ⓐ(#312-보론) — 질문 원문에 약관 낱말이 없으면 약관 행을 순위 매기기 전에 뺀다(상위 15·상한 구제 둘 다 약관 없이)
  const gated = yakDropRows(results, query, meta);
  const picked = RagCore.rankChunks(gated, keywords, baseKeywords, kq) as Chunk[] & { spill?: Chunk[] };
  picked.spill = RagCore.capSpill(gated) as Chunk[];
  return picked;
}

// ── kb 요약 검색 (app.js searchKbSummaries 이식: trgm×5 + 시맨틱(law-2)×10 융합, 상위 5) ──
interface KbRow { doc_id: string; chunk_idx: number; title?: string; content?: string; law_type?: string; law_number?: string; enforcement_date?: string; trgm_score?: number; similarity?: number; _score?: number; }
async function searchKbSummaries(sb: SupabaseClient, query: string, meta?: SearchMeta): Promise<KbRow[]> {
  try {
    const trgmP = metaRpc(sb, meta, 'search_kb_chunks_trgm', { query_text: query, match_threshold: 0.10, match_count: 6, only_current: true })
      .then((r) => r?.data || []).catch(() => []);
    const semP = getQueryEmbedding(query, 'voyage-law-2').then((emb) => {
      if (!emb) return [];
      return metaRpc(sb, meta, 'match_kb_chunks_semantic', { query_embedding: emb, match_threshold: 0.35, match_count: 6, only_current: true })
        .then((r) => r?.data || []).catch(() => []);
    });
    const trgm = await trgmP as KbRow[], sem = await semP as KbRow[];
    const seen: Record<string, KbRow> = {};
    const out: KbRow[] = [];
    const key = (r: KbRow) => r.doc_id + ':' + r.chunk_idx;
    for (const r of sem) { r._score = (r.similarity || 0) * 10; out.push(r); seen[key(r)] = r; }
    for (const r of trgm) {
      const k = key(r);
      if (seen[k]) seen[k]._score = (seen[k]._score || 0) + (r.trgm_score || 0) * 5;
      else { r._score = (r.trgm_score || 0) * 5; out.push(r); seen[k] = r; }
    }
    out.sort((a, b) => (b._score || 0) - (a._score || 0));
    return out.slice(0, 5);
  } catch { return []; }
}

// ── 컨텍스트 조립 (app.js buildRagContext / buildKbContext 이식) ──
const buildRagContext: (chunks: Chunk[]) => string = RagCore.buildRagContext;   // 조문 참조 블록 문구 — rag_core.js (#215)
// ── 별표 동반 인출 (app.js buildAnnexContext 이식 — #90) ─────────────────────
// 법령 조문은 실제 숫자를 안 담고 별표로 넘긴다: 전파법 시행령 제14조는 "별표 3에 따라
// 산정한다"고만 하고 산식은 별표 3에 있다. 조문만 근거로 주면 봇은 「별표 3에 따라
// 산정합니다」로 끝나고 정작 물어본 금액·요율·기준을 답하지 못한다.
// 대시보드에는 이 경로가 있었는데(315개 별표가 이 경로로 닿는다) **봇에는 아예 없었다.**
// app.js와 동일 유지 — 한쪽만 고치지 말 것. 상한 값도 같게 둔다.
const ANNEX_MAX_UNITS: number = RagCore.ANNEX_MAX_UNITS;     // 질문당 별표 개수 — rag_core.js
const ANNEX_MAX_CHUNKS: number = RagCore.ANNEX_MAX_CHUNKS;   // 별표당 청크 — rag_core.js

interface AnnexRow { id?: number; chunk_index: number; article_no?: string; content?: string }
// 별표 동반 2칸의 한 별표(RagCore.fetchAnnexUnits) · 통째로 실은 별표(RagCore.fetchAnnexWhole의 whole — ANNEX_OPTS.whole, 켬 — 12-11 운영자 결정)
type AnnexUnit = { doc_name: string; no: string; asked: boolean; all: AnnexRow[]; picked: AnnexRow[]; whole: boolean; via?: { doc_name: string; article_no: string; word: string; no: string } };
type AnnexWhole = { doc_name: string; no: string; rows: AnnexRow[]; chars: number; was: number; where: string };

// qEmbP = 질문 임베딩(별표 조각 동점 가르기 — 없으면 여기서 getQueryEmbedding(question), 같은 (모델, 글)이라 기억에서 나온다), meta = search_meta(annex_chunks_semantic 행)
// askedP(#335) = 질문이 지목한 별표 [{doc_name, no}](RagCore.fetchNamedAnnexes) — 있으면 상한 ANNEX_MAX_UNITS 안에서 조문 인용보다 먼저, 근거 조문이 없어도 싣는다.
// 별표를 적지 않은 질문은 빈 배열이라 종전과 바이트 같다. app.js buildAnnexContext와 동일 유지.
// onUnits(통째 싣기 — ANNEX_OPTS.whole, 꺼 두면 안 넘긴다) = 2칸이 정해진 뒤 한 번 불러 실을 별표 목록을 바꿔 받는다(호출측이 덧붙이기를 기다려 RagCore.fetchAnnexWhole).
async function buildAnnexContext(sb: SupabaseClient, chunks: Chunk[], question: string, qEmbP?: Promise<number[] | null>, meta?: SearchMeta,
  askedP?: Promise<{ doc_name: string; no: string }[]>, onUnits?: (units: AnnexUnit[]) => Promise<AnnexUnit[]>): Promise<{ text: string; sources: string[]; ids: string[]; units: string[] }> {
  const sources: string[] = [];
  // 1단계에서 실제로 실은 별표 열쇠 「문서명|번호」 — 덧붙이기 별표 칸이 같은 별표를 다시 고르지 않게 fetchAddOns(opts.baseAnnex)에 넘긴다(2026-12-08)
  const loaded: string[] = [];
  // 실은 별표 조각 「법령명|별표 N|chunk_index」 — 회귀 하네스 annexIds 칸(별표 이름만으로는 머리 조각만 들어와도 같아 보인다, 장동선 판정 §4-7)
  const ids: string[] = [];
  const asked = (askedP ? await askedP.catch(() => []) : []) || [];
  chunks = chunks || [];
  if (!chunks.length && !asked.length) return { text: '', sources, ids, units: loaded };
  try {
    // 1) 검색된 '조문' 청크에서 별표 인용을 뽑는다. 별표·별지 청크 자신은 제외(자기 참조 방지).
    //    「다른 법령」 별표 N 형태는 건너뛴다 — 같은 문서의 같은 번호 별표를 붙이면
    //    엉뚱한 표가 들어간다(전체 인용 978건 중 90건이 타 법령 인용).
    //    고르는 규칙은 rag_core.js fetchAnnexUnits 한 곳(2026-12-08 — 종전엔 이 파일과 app.js가 같은 고리를 따로 돌았다): 질문이 지목한 별표(#335)
    //    첫 자리 → 조문 인용(annexWanted: 약관 문서 ⓓ·급이 다른 「영 [별표N]」 건너뜀) 순으로, **조각이 있는 것만** ANNEX_MAX_UNITS개.
    //    종전엔 앞 두 개를 자른 뒤 조회해, 조각 없는 별표(고시 제4조의 「영 [별표19]」 — 그 고시엔 별표 1·2뿐)가 두 칸을 빈 채로 차지했다.
    //    인용이 없어도 그냥 끝내면 안 된다 — 아래 2)의 '표 머리 보충'이 필요한 경우가 바로 이 경우다(별표 조각만 검색되고 조문은 안 잡힌 질문).
    //    첫 청크는 무조건, 나머지는 질문 키워드 적중 수 → 질문 유사도 → 번호 순(pickAnnexChunks) — 별표 통째(ANNEX_OPTS.whole, 아래 onUnits)는 켬(12-11 운영자 결정, 전체 상한 70,000과 함께).
    //    ⓑ′(ANNEX_OPTS.parentAnnex, 꺼 둠 — 2026-12-10): 급이 달라 건너뛴 「영 [별표19]」를 상위 법령 하나로 풀어 그 자리의 후보로 — 규칙은 rag_core.js
    //    resolveParentAnnexes, 여기서는 조회 함수 셋(위임 표의 부모·감시 표의 현행 문서명·비공개 문서)만 넘긴다. 꺼져 있으면 불리지 않는다. app.js와 동일 유지.
    let embP: Promise<number[] | null> | undefined;
    const units = (await RagCore.fetchAnnexUnits(chunks, asked, (d: string, no: string) => {
      if (!embP) embP = qEmbP || getQueryEmbedding(question);   // 조회할 별표가 있을 때만(종전과 같음)
      return fetchAnnexUnit(sb, d, '별표 ' + no + '(', embP, meta);
    }, question, {
      delegParents: (f: string[]) => fetchDelegParents(sb, f),
      familyDocs: (f: string[]) => fetchFamilyDocs(sb, f),
      hiddenDocs: (d: string[]) => fetchHiddenDocs(sb, d),
    })) as AnnexUnit[]
      & { parentInfo?: { spots: number; gated: number; resolved: number; merged: number; loaded: number; items: string[]; error: string | null } };
    if (units.parentInfo && meta) meta.push({ fn: 'annex_parent', ms: 0, rows: units.parentInfo.loaded, error: units.parentInfo.error, spots: units.parentInfo.spots, gated: units.parentInfo.gated, resolved: units.parentInfo.resolved, merged: units.parentInfo.merged, items: units.parentInfo.items });
    const blocks: string[] = [];
    for (const w of onUnits ? await onUnits(units) : units) {
      const all = w.all, picked = w.picked;
      loaded.push(w.doc_name + '|' + w.no);

      const title = all[0].article_no || ('별표 ' + w.no);
      const omitted = all.length - picked.length;
      blocks.push('[' + w.doc_name + ' ' + title + ']'
        + (w.asked ? '\n※ 질문이 지목한 별표입니다.' : '')     // #335 — 조문 인용 별표는 종전 바이트 그대로
        + (w.via ? '\n' + RagCore.annexViaNote(w.via, w.doc_name) : '')   // ⓑ′ — 상위 법령 별표(꺼 두면 via가 없다)
        + (omitted > 0 ? `\n※ 이 별표는 전체 ${all.length}개 조각 중 질문과 가까운 ${picked.length}개만 실었습니다. 표의 일부만 보이면 그렇게 밝히세요.` : '')
        + '\n' + picked.map((c) => c.content || '').join('\n'));
      sources.push(w.doc_name.split('(')[0].trim() + ' ' + title.split('(')[0].trim());
      for (const c of picked) ids.push(w.doc_name.split('(')[0].trim() + '|별표 ' + w.no + '|' + c.chunk_index);
    }

    // 2) 별표 청크가 검색으로 직접 잡혔는데 '첫 조각'이 빠진 경우 그것만 보충한다.
    //    표의 열 이름은 첫 조각에만 있어서, 가운데 조각만 들어가면 모델은
    //    '│1만원 │― │―│' 같은 숫자열만 보고 무슨 항목인지 모른다.
    //    대상은 **검색 상위 5위 안에 든 별표**로 좁힌다(하위권은 어차피 근거로 안 쓰인다).
    //    '첫 조각이 빠진 것'만 먼저 추린 뒤에 개수 상한을 건다 — 먼저 자르면 이미 충족된
    //    별표가 자리를 차지해 정작 필요한 것이 잘린다.
    const needHead = new Map<string, Chunk>();
    for (const c of chunks.slice(0, 5)) {
      if (!/^별표/.test(c.article_no || '')) continue;
      const k = c.doc_name + '|' + String(c.article_no).split('(')[0];
      if (!needHead.has(k)) needHead.set(k, c);
    }
    const headBlocks: string[] = [];
    for (const hc of needHead.values()) {
      if (headBlocks.length >= 2) break;
      const prefix = String(hc.article_no).split('(')[0];
      const hr = await sb.from('document_chunks')
        .select('chunk_index,article_no,content')
        .eq('doc_name', hc.doc_name).eq('status', 'current')
        .like('article_no', prefix + '(%')
        .order('chunk_index', { ascending: true }).limit(1);
      const rows = (hr.data || []) as AnnexRow[];
      if (hr.error || !rows.length) continue;
      const first = rows[0];
      // 이미 검색 결과에 첫 조각이 들어 있으면 중복이므로 건너뛴다
      if (chunks.some((c) => c.doc_name === hc.doc_name && c.chunk_index === first.chunk_index)) continue;
      // 1)에서 이 별표를 통째로 실었다면 머리도 이미 들어갔다
      if (sources.includes(hc.doc_name.split('(')[0].trim() + ' ' + prefix)) continue;
      headBlocks.push('[' + hc.doc_name + ' ' + (first.article_no || prefix) + ' — 표 머리(열 이름)]\n' + (first.content || ''));
      sources.push(hc.doc_name.split('(')[0].trim() + ' ' + prefix + ' 머리');
      ids.push(hc.doc_name.split('(')[0].trim() + '|' + prefix + '|' + first.chunk_index);
    }
    if (headBlocks.length) {
      blocks.push('※ 아래는 위 검색 결과에 열 이름 없이 일부만 실린 표의 머리 부분입니다. 숫자가 어느 항목인지 여기서 확인하세요.\n\n'
        + headBlocks.join('\n\n'));
    }

    if (!blocks.length) return { text: '', sources: [], ids: [], units: loaded };
    return {
      text: '\n\n---\n\n[인용 조문이 가리키는 별표 원문]\n'
        + '위 조문이 "별표 N에 따른다"고 한 그 별표를 함께 싣습니다. **금액·기준·요율은 조문이 아니라 이 별표가 정본**이므로 여기서 인용하세요. '
        + '단, 질문이 묻는 항목이 이 별표에 없으면 없다고 답하고 임의로 유추하지 마세요.\n\n'
        + blocks.join('\n\n---\n\n'),
      sources,
      ids,
      units: loaded,
    };
  } catch (e) {
    console.warn('별표 동반 인출 실패(건너뜀):', e);
    return { text: '', sources: [], ids: [], units: [] };
  }
}

const buildKbContext: (rows: KbRow[]) => string = RagCore.buildKbContext;   // 법령요약 블록 문구 — rag_core.js (#215)

// ── Sonnet 호출: 스트리밍으로 받아 서버에서 누적 ──
// (스트리밍 유지 이유: 비스트리밍 회귀 금지 가드레일과 일관 + Sonnet5 적응형 추론의
//  content[0]=thinking 함정 회피 — 스트림에서는 text_delta만 골라 누적하면 안전)
// system은 문자열 또는 블록 배열을 그대로 API에 전달 (블록 배열 = 프롬프트 캐싱용, answerAdvisory 참조)
type SystemBlock = { type: 'text'; text: string; cache_control?: { type: 'ephemeral' } };
// 웹 검색 인용 — 스트림의 citations_delta에서 수집한 실제 근거 URL.
// (2026-08-03 이전에는 text_delta만 담고 인용을 버려서, 웹에서 온 수치·현황의 출처가
//  어디에도 안 남았다 — footer에는 내부 RAG 문서명만 나열돼 "참고가 전부 법령" 사고.)
export interface WebRef { url: string; title: string }
// 스트림 절단 보호(#205, B-7): 무수신 3분이면 끊고, 끊겨도 받은 부분은 돌려준다(cut에 사유). stopReason·sawStop은 호출측이 경고를 붙이는 재료.
const STREAM_IDLE_MS: number = RagCore.STREAM_IDLE_MS;   // 3분 — rag_core.js
// 요청 모델. api_usage에는 응답 message_start의 model을 적고(실제로 답한 모델 — 10-14 자문 A/B 스크립트가 요청 본문의 model만 바꿔 보낸 호출 56건이
// 종전 고정 문자열대로 Sonnet 5로 기록됐다), 응답에 없을 때만 이 값으로 적는다. 전환 때 요청 모델만 바꾸고 기록을 잊는 함정도 함께 막는다.
// 2026-11-09 Sonnet 5 → Opus 5.5(#340, 운영자 결정 (나)): dev 21문항 눈가림 A/B(결과_339_261108.md §7, 조건 P0o — 검색 바이트 같음 + 이 모델·
// max_tokens 16,000·인용 판정 상한 48)에서 지금 운영보다 92 % 나음, 「다르다고 봄」 7.6 → 7.2 %, 건당 $0.19 → $0.53, 지연 중앙 48 → 60초, 3,000자 넘침 0/21.
// 되돌리기 = 이 값을 'claude-sonnet-5'로 + 아래 max_tokens 12000 + telegram-webhook 재배포(판정 상한 48은 그대로 둬도 된다).
// 함수 이름·api_usage 라벨 'rag.ts:callSonnet'은 기록 연속성 때문에 그대로 둔다(실제 모델은 응답 model로 적힌다).
const ADVISORY_MODEL = 'claude-opus-5-5';
// 인용 문구 판정 상한(cite_verify.js 기본 24) — 대시보드 verify-citations/index.ts와 같은 값(#340)
const ADVISORY_MAX_JUDGE = 48;
async function callSonnet(apiKey: string, system: string | SystemBlock[], question: string): Promise<{ text: string; webRefs: WebRef[]; usage: ApiUsage; model: string | null; stopReason: string | null; sawStop: boolean; cut: string | null }> {
  const res = await fetch(ANTHROPIC_URL, {
    method: 'POST',
    headers: { 'x-api-key': apiKey, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
    body: JSON.stringify({
      model: ADVISORY_MODEL,
      // Sonnet 5는 thinking 미지정 = 적응형 추론이고 max_tokens는 추론+본문 합계 — 5000이면 추론이 한도를 먹어
      // 20문항 중 7개가 잘렸다(10-05, 본문 0자 포함). 노력 medium + 12000: 잘림 0·빠뜨림은 추론 끔/high와 같음,
      // 출력 최대 5,260·중앙 42초(#281). 답 길이는 아래 텔레그램 지침(3,000자)이 정한다 — 한도는 추론 여유분.
      // Opus 5.5(#340): 추론은 끌 수 없고(disabled는 400) 노력 기본값이 medium이라 노력을 명시해 둔다(측정한 꼴 = 적응형 medium).
      // 인용이 약 2배라 본문 여유로 12000 → 16000(A/B P0o 21답 잘림 0). 이 값을 내리거나 노력을 바꾸려면 다시 잰다.
      max_tokens: 16000,
      output_config: { effort: 'medium' },
      stream: true,
      system,
      tools: [{ type: 'web_search_20250305', name: 'web_search', max_uses: 3 }],
      messages: [{ role: 'user', content: question }],
    }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error((err as { error?: { message?: string } }).error?.message || `Anthropic HTTP ${res.status}`);
  }
  let text = '';
  let usage: ApiUsage = {};   // message_start(입력·캐시) + message_delta(출력 누계) — 비용 기록용(#155)
  const webRefs: WebRef[] = [];
  const seenUrls = new Set<string>();
  const reader = res.body!.getReader();
  const decoder = new TextDecoder();
  let buf = '';
  let model: string | null = null;   // 응답이 밝힌 모델(message_start.model) — api_usage 기록용
  let stopReason: string | null = null;
  let sawStop = false;
  let cut: string | null = null;
  let afterNonText = false;   // 마지막 text 블록 뒤에 text 아닌 블록이 시작됐나 — 그때만 다음 text 블록 앞에 빈 줄(#282)
  let idleTimer: ReturnType<typeof setTimeout> | undefined;
  try {
  while (true) {
    // 무수신 감시 — 토큰·ping이 3분간 하나도 안 오면 연결이 죽은 것으로 보고 끊는다(전체 소요 시간과 무관, #205)
    const { done, value } = await Promise.race([
      reader.read(),
      new Promise<never>((_, rej) => { idleTimer = setTimeout(() => rej(new Error('IDLE_TIMEOUT')), STREAM_IDLE_MS); }),
    ]);
    clearTimeout(idleTimer);
    if (done) break;
    buf += decoder.decode(value, { stream: true });
    const events = buf.split('\n\n');
    buf = events.pop() || '';
    for (const ev of events) {
      for (const line of ev.split('\n')) {
        if (!line.startsWith('data:')) continue;
        try {
          const d = JSON.parse(line.slice(5).trim());
          if (d.type === 'content_block_delta' && d.delta?.type === 'text_delta') text += d.delta.text;
          // 웹 검색 인용 수집 — 모델이 본문에 실제로 갖다 쓴 웹 문서만 citation으로 온다
          // (검색만 하고 안 쓴 결과는 안 옴 = "실제 근거"의 목록으로 신뢰 가능)
          else if (d.type === 'content_block_delta' && d.delta?.type === 'citations_delta') {
            const c = d.delta.citation;
            if (c?.url && !seenUrls.has(c.url)) {
              seenUrls.add(c.url);
              webRefs.push({ url: c.url, title: (c.title || '').trim() || c.url });
            }
          }
          // 웹검색 전후의 text 블록이 붙어 "…검색하겠습니다.# 분석:"이 되지 않게, 앞 text 블록 뒤에 비본문 블록(웹검색 호출·결과·추론)이
          // 끼었을 때만 빈 줄 (app.js와 동일). 웹검색 도구가 있으면 모델이 옮겨 적은 인용 구간이 citations:[] 달린 별도 text 블록으로
          // 오는데(10-05 원시 이벤트 확인, 도구 없으면 한 블록) 그 사이에 빈 줄을 넣으면 문장 한가운데가 끊긴다(#282)
          else if (d.type === 'content_block_start') {
            if (d.content_block?.type === 'text') {
              if (afterNonText && text && !/\n\s*$/.test(text)) text += '\n\n';
              afterNonText = false;
            } else afterNonText = true;
          }
          else if (d.type === 'message_start') {
            if (d.message?.usage) usage = mergeUsage(usage, d.message.usage);
            if (typeof d.message?.model === 'string' && d.message.model) model = d.message.model;
          }
          else if (d.type === 'message_delta') {
            if (d.usage) usage = mergeUsage(usage, d.usage);
            if (d.delta?.stop_reason) stopReason = d.delta.stop_reason;   // max_tokens 잘림 표시 재료(#205)
          }
          else if (d.type === 'message_stop') sawStop = true;              // 끝 신호 — 없이 멈추면 잘린 것(#205)
        } catch { /* keep-alive 등 무시 */ }
      }
    }
  }
  } catch (e) {
    clearTimeout(idleTimer);
    try { await reader.cancel(); } catch { /* 이미 닫힘 */ }
    if (!text.trim()) throw e;   // 받은 게 없으면 종전대로 실패
    cut = (e as Error)?.message === 'IDLE_TIMEOUT'
      ? `서버에서 ${Math.round(STREAM_IDLE_MS / 1000)}초 동안 아무 응답이 없어 수신을 중단`
      : `수신 중 연결이 끊김 (${String((e as Error)?.message ?? e).slice(0, 80)})`;
    console.warn('[callSonnet] 스트림 절단 — 받은 부분 보존:', cut);
  }
  return { text, webRefs, usage, model, stopReason, sawStop, cut };
}

// ── 인용 조문 통째 보강(#155-1안)에 쓰는 조각 조회 — verify-citations·app.js fetchArticleChunks와 동일 조건 ──
const EXPAND_OPTS = RagCore.EXPAND_OPTS;   // app.js CITE_EXPAND_OPTS와 같은 객체 — rag_core.js
async function fetchArticleChunks(sb: SupabaseClient, docName: string, key: string): Promise<Chunk[]> {
  const r = await sb.from('document_chunks').select('id, doc_name, article_no, chunk_index, content')
    .eq('doc_name', docName).eq('status', 'current').eq('is_approved', true)
    .like('article_no', key + '%').order('chunk_index', { ascending: true }).limit(40);
  return CiteVerify.dropHeadingChunks(r.data || []) as Chunk[];   // 장·절 제목 조각은 건너뜀(#338) — app.js와 같음
}
// ── 인용 판정 원문이 지침서 핵심 조문뿐일 때 받을 실DB 조문(#284) — 법령군(문서명 '(' 앞)·조로 현행·시행예정 판을 함께 받는다.
//    판 고르기·조 번호 대조(16조%에 16조의2도 온다)는 cite_verify.js swapPromptArticles. verify-citations/index.ts와 같은 조건.
async function fetchLawArticleByFamily(sb: SupabaseClient, family: string, key: string): Promise<(Chunk & { status?: string })[]> {
  const r = await sb.from('document_chunks').select('id, doc_name, article_no, chunk_index, content, status')
    .like('doc_name', family + '(%').in('status', ['current', 'pending']).eq('is_approved', true)
    .like('article_no', key + '%').order('chunk_index', { ascending: true }).limit(80);
  if (r.error) throw new Error(r.error.message);
  return (r.data || []) as (Chunk & { status?: string })[];
}
// ── 이름 맞추기 DB 읽기(#315 D1)·검색 자료 밖 조문 대조(#288 ⓒ)의 재료 — DB 문서명(현행·시행예정, RPC kb_doc_names는 service_role 전용, ≈0.9초).
//    answerAdvisory가 시작할 때 띄우고 cite_verify.js가 3초까지만 기다린다(넘거나 실패하면 목록 없이 — 종전 동작). verify-citations/index.ts listLawDocs와 같은 조회.
async function listLawDocNames(sb: SupabaseClient): Promise<string[]> {
  const [a, b] = await Promise.all([sb.rpc('kb_doc_names', { p_status: 'current' }), sb.rpc('kb_doc_names', { p_status: 'pending' })]);
  if (a.error || b.error) throw new Error((a.error || b.error)!.message);
  return ([] as { doc_name: string }[]).concat(a.data || [], b.data || []).map((x) => x.doc_name);
}
// ── 지시문 「보유 지식 베이스」 절의 현행 법률 목록 재료(#332) — 법령 감시 표의 법률 행 + 그중 검색에서 숨긴 현행 문서(첫 조각이
//    is_approved=false). 글은 rag_core.js fillKbLawList, app.js fetchKbLawLists와 같은 조건. 실패 → null(목록 대신 안내 한 줄)
async function fetchKbLawLists(sb: SupabaseClient): Promise<{ watch: string[]; hidden: string[] } | null> {
  try {
    const [w, h] = await Promise.all([
      sb.from('law_watch').select('doc_name').like('doc_name', '%(법률)%').limit(1000),
      sb.from('document_chunks').select('doc_name').eq('status', 'current').eq('is_approved', false).eq('chunk_index', 0).like('doc_name', '%(법률)%').limit(1000),
    ]);
    if (w.error || h.error) return null;
    const names = (rows: { doc_name: string }[] | null) => (rows || []).map((x) => x.doc_name);
    return { watch: names(w.data), hidden: names(h.data) };
  } catch {
    return null;
  }
}
// ── 번호로 지목한 조문(#245)의 이름 맞추기 재료 — 그 번호의 조문을 가진 현행 문서(조문 제목은 'N조(제목)', #92).
//    '16조%'면 16조의2 등도 오지만 rag_core.js pickNamedArticles가 번호를 다시 대조한다. app.js fetchArticleKeyRows와 동일 조건.
async function fetchArticleKeyRows(sb: SupabaseClient, key: string): Promise<{ doc_name: string; article_no: string }[]> {
  const r = await sb.from('document_chunks').select('doc_name, article_no')
    .eq('status', 'current').eq('is_approved', true)
    .like('article_no', key + '%').order('id', { ascending: true }).limit(1000);
  return (r.data || []) as { doc_name: string; article_no: string }[];
}
// ── 질문이 지목한 별표(#335)의 이름 맞추기 재료 — 그 번호 별표(「별표 N(…)」 조각)를 가진 현행·공개 문서. 별표 1·2는 문서 90여 개·조각 1~2천 행이라
//    (11-02 실DB: 별표 1 98개 문서 2,283행) 1,000행씩 끝까지 넘긴다(5쪽 상한). 한 쪽이라도 실패하면 통째로 실패 — 일부 문서군만으로 이름을 맞추면
//    끝 일치가 엉뚱한 법령에 붙을 수 있다(rag_core fetchNamedAnnexes가 빈 목록으로 받아 고르지 않는다). app.js fetchAnnexNoRows와 동일 조건.
async function fetchAnnexNoRows(sb: SupabaseClient, no: string): Promise<{ doc_name: string; article_no: string }[]> {
  let out: { doc_name: string; article_no: string }[] = [];
  for (let p = 0; p < 5; p++) {
    const r = await sb.from('document_chunks').select('doc_name, article_no').eq('status', 'current').eq('is_approved', true)
      .like('article_no', '별표 ' + no + '(%').order('id', { ascending: true }).range(p * 1000, p * 1000 + 999);
    if (r.error) throw r.error;
    out = out.concat((r.data || []) as { doc_name: string; article_no: string }[]);
    if (!r.data || r.data.length < 1000) break;
  }
  return out;
}
// ── 역참조 발췌(#155-보론4)에 쓰는 조회 — 같은 문서에서 '제<key>'를 본문에 담은 조문 조각. app.js fetchCitingChunks와 동일 조건 ──
const CITING_OPTS = RagCore.CITING_OPTS;
async function fetchCitingChunks(sb: SupabaseClient, docName: string, key: string): Promise<Chunk[]> {
  const r = await sb.from('document_chunks').select('id, doc_name, article_no, chunk_index, content')
    .eq('doc_name', docName).eq('status', 'current').eq('is_approved', true)
    .not('article_no', 'is', null).like('content', '%제' + key + '%')
    .order('chunk_index', { ascending: true }).limit(30);
  return (r.data || []) as Chunk[];
}

// ── 자문 덧붙이기(#283 — L7 위임 따라가기·L4 같은 고시 이웃 조)의 조회. 규칙은 rag_core.js fetchAddOns, app.js와 같은 조건 ──
// 위임 표(law_delegations)는 anon·authenticated 읽기 정책이 있다. 부모 쪽·자식 쪽을 법령군·조 목록으로 한 번씩(동시에) 받아
// rag_core.js가 정확한 (법령군, 조) 쌍만 고른다 — 쌍마다 or 조건을 쓰면 URL이 수 KB로 길어진다.
type DelegRow = { id: number; parent_law: string; parent_article: string; parent_title: string | null; child_law: string; child_article: string; child_title: string | null; child_kind: string | null };
async function fetchDelegations(sb: SupabaseClient, fams: string[], keys: string[], meta?: SearchMeta): Promise<DelegRow[]> {
  const t0 = performance.now();
  const sel = 'id, parent_law, parent_article, parent_title, child_law, child_article, child_title, child_kind';
  const [a, b] = await Promise.all([
    sb.from('law_delegations').select(sel).in('parent_law', fams).in('parent_article', keys).order('id', { ascending: true }).limit(1000),
    sb.from('law_delegations').select(sel).in('child_law', fams).in('child_article', keys.concat(['전체'])).order('id', { ascending: true }).limit(1000),
  ]);
  const err = a.error || b.error;
  const rows: DelegRow[] = [];
  const seen = new Set<number>();
  for (const r of ([] as DelegRow[]).concat((a.data || []) as DelegRow[], (b.data || []) as DelegRow[])) if (!seen.has(r.id)) { seen.add(r.id); rows.push(r); }
  // 한쪽이라도 1,000행(limit)에 닿으면 후보가 조용히 빠졌을 수 있다 — capped로 남긴다(지금 표 3,147행에서는 안 닿는다, 재검토 §3⑥)
  const capped = (a.data || []).length >= 1000 || (b.data || []).length >= 1000;
  if (meta) meta.push({ fn: 'law_delegations', ms: Math.round(performance.now() - t0), rows: err ? null : rows.length, error: err ? (err.code || err.message || 'error') : null, ...(capped ? { capped: true } : {}) });
  if (err) throw new Error(err.message || 'law_delegations 조회 실패');
  return rows;
}
// 위임 표에서 그 법령군이 **자식**인 행의 부모 법령군 전부 — ⓑ′ 상위 법령 별표(rag_core.js resolveParentAnnexes, ANNEX_OPTS.parentAnnex 꺼 둠)가
// 고시의 「영 [별표19]」가 어느 시행령인지 정할 때 쓴다. 조 조건을 걸지 않는다(문서 전체의 부모가 한 법령군일 때만 푼다). app.js와 같은 조건.
async function fetchDelegParents(sb: SupabaseClient, fams: string[]): Promise<{ parent_law: string; child_law: string }[]> {
  const r = await sb.from('law_delegations').select('parent_law, child_law').in('child_law', fams).order('id', { ascending: true }).limit(1000);
  if (r.error) throw new Error(r.error.message);
  return (r.data || []) as { parent_law: string; child_law: string }[];
}
// 문서명들 가운데 비공개 조각이 있는 문서(#331 — 적재만 하고 숨긴 법령: 감시 표에는 있어도 자문에 싣지 않는다) — ⓑ′가 풀린 법령을 거를 때 쓴다.
// 별표 조회(fetchAnnexUnit·annex_chunks_semantic)에는 공개 조건이 없다 — 자기 문서 별표는 검색(공개 조각)에서 나온 문서라 괜찮지만, 풀린 문서명은 감시 표에서 온다.
async function fetchHiddenDocs(sb: SupabaseClient, docs: string[]): Promise<string[]> {
  const r = await sb.from('document_chunks').select('doc_name').in('doc_name', docs).eq('status', 'current').eq('is_approved', false).limit(200);
  if (r.error) throw new Error(r.error.message);
  return [...new Set(((r.data || []) as { doc_name: string }[]).map((x) => x.doc_name))];
}
// 법령군의 현행 문서명 — 법령 감시 표(law_watch, anon·authenticated 읽기 정책)에서 한 번에. 고시처럼 감시 표에 없는 법령군은 빈 채로 두고
// 아래 'X(%' 조회로 찾는다(2차 — 'X(%' 조회는 현행 조각 4만여 행을 훑는다: 버퍼 9,124·40ms → 문서명 지정 212·1.2ms, 재검토 §3④)
async function fetchFamilyDocs(sb: SupabaseClient, fams: string[]): Promise<{ law_name: string; doc_name: string }[]> {
  const r = await sb.from('law_watch').select('law_name, doc_name').in('law_name', fams).not('doc_name', 'is', null).limit(200);
  if (r.error) throw new Error(r.error.message);
  return (r.data || []) as { law_name: string; doc_name: string }[];
}
// 법령군(문서명 첫 괄호 앞)과 조로 현행 조문 조각 — 문서명을 알면 그 문서만, 모르면 'X(%'로 찾는다(같은 이름 다른 법령은 '(' 앞이 달라 안 걸린다)
async function fetchFamilyArticle(sb: SupabaseClient, fam: string, key: string, docName?: string | null): Promise<Chunk[]> {
  const q = sb.from('document_chunks').select('id, doc_name, article_no, chunk_index, content');
  const r = await (docName ? q.eq('doc_name', docName) : q.like('doc_name', fam + '(%')).eq('status', 'current').eq('is_approved', true)
    .like('article_no', key + '%').order('chunk_index', { ascending: true }).limit(40);
  return CiteVerify.dropHeadingChunks(r.data || []) as Chunk[];   // #338
}
// 별표 한 개의 조각 전부(chunk_index 순) — 별표 동반(buildAnnexContext 1단계)과 덧붙이기 별표 칸이 같이 쓴다. prefix = '별표 N('.
// 질문 임베딩이 있으면 DB 함수 annex_chunks_semantic(같은 행 + 질문 유사도 칸 — 장동선 판정 §4-7), 임베딩이 없거나 그 함수가 실패·0행이면
// 종전 조회(유사도 칸 없음 → RagCore.pickAnnexChunks가 종전 순서로 고른다). app.js fetchAnnexUnit과 같음.
async function fetchAnnexUnit(sb: SupabaseClient, docName: string, prefix: string, embP?: Promise<number[] | null>, meta?: SearchMeta): Promise<Chunk[]> {
  const emb = embP ? await embP.catch(() => null) : null;
  if (emb) {
    const r = await metaRpc(sb, meta, 'annex_chunks_semantic', { query_embedding: emb, p_doc_name: docName, p_article_prefix: prefix }).catch(() => null);
    if (r && !r.error && Array.isArray(r.data) && r.data.length) return r.data as Chunk[];
  }
  const r = await sb.from('document_chunks').select('id, chunk_index, article_no, content')
    .eq('doc_name', docName).eq('status', 'current')
    .like('article_no', prefix + '%').order('chunk_index', { ascending: true });
  return (r.data || []) as Chunk[];
}
// 덧붙인 조문이 가리킨 별표 한 개의 조각 — 별표 동반(buildAnnexContext)과 같은 조회 + id(인용 대조·chat_logs 조각 id용)
function fetchAnnexRows(sb: SupabaseClient, docName: string, no: string, embP?: Promise<number[] | null>, meta?: SearchMeta): Promise<Chunk[]> {
  return fetchAnnexUnit(sb, docName, '별표 ' + no + '(', embP, meta);
}
// 한 문서(고시)의 조문 조각 전부 — L4 같은 고시 이웃 조
async function fetchDocArticles(sb: SupabaseClient, docName: string): Promise<Chunk[]> {
  const r = await sb.from('document_chunks').select('id, doc_name, article_no, chunk_index, content')
    .eq('doc_name', docName).eq('status', 'current').eq('is_approved', true)
    .not('article_no', 'is', null).order('chunk_index', { ascending: true }).limit(300);
  return CiteVerify.dropHeadingChunks(r.data || []) as Chunk[];   // #338
}
// 정찰 색인(#339) 재료 — 한 문서의 조문·별표 개요(본문 없이 id·조 번호·조각 순서). 큰 법령은 1,000행을 넘어(11-08 실DB 최대 1,089행) 두 쪽까지. app.js fetchDocOutline과 같은 조건.
async function fetchDocOutline(sb: SupabaseClient, docName: string): Promise<{ id: number; doc_name: string; article_no: string; chunk_index: number }[]> {
  let out: { id: number; doc_name: string; article_no: string; chunk_index: number }[] = [];
  for (let p = 0; p < 2; p++) {
    const r = await sb.from('document_chunks').select('id, doc_name, article_no, chunk_index')
      .eq('doc_name', docName).eq('status', 'current').eq('is_approved', true).not('article_no', 'is', null)
      .order('chunk_index', { ascending: true }).range(p * 1000, p * 1000 + 999);
    if (r.error) throw new Error(r.error.message);
    out = out.concat((r.data || []) as typeof out);
    if (!r.data || r.data.length < 1000) break;
  }
  return out;
}
// L8 경과조치 따라가기(#290) — 근거 문서들의 현행 부칙 조각 전부를 한 번에. 부칙 한 단위가 여러 조각(100자 겹침)이라 본문 낱말로 거르지 않는다
// (이어진 조각에는 「경과조치」 낱말이 없을 수 있다). 고르기·자르기는 rag_core.js(addendumCandidates·pickAddenda). app.js fetchAddendaRows와 같은 조건.
async function fetchAddendaRows(sb: SupabaseClient, docNames: string[]): Promise<Chunk[]> {
  const r = await sb.from('document_chunks').select('id, doc_name, article_no, chunk_index, content')
    .in('doc_name', docNames).eq('status', 'current').eq('is_approved', true)
    .like('article_no', '부칙%').order('chunk_index', { ascending: true }).limit(600);
  if (r.error) throw new Error(r.error.message);
  return (r.data || []) as Chunk[];
}
export interface AddOns { text: string; chunks: Chunk[]; ids: number[]; deleg: Chunk[]; items: { sec: string; dir?: string; fam: string; key: string }[]; chars: number; annexCites?: string[]; annexSources?: string[]; trimmed?: number; addendum?: number; apply?: number; enforce?: number; enforceRow?: number }
const EMPTY_ADDONS: AddOns = { text: '', chunks: [], ids: [], deleg: [], items: [], chars: 0, annexSources: [], addendum: 0, apply: 0, enforce: 0, enforceRow: 0 };

// ── /law 키워드 검색 전용 (LLM 답변 없이 조문만 찾아 준다) ──
// 실측(2026-08-01): "3G 종료를 하는 방법"에 trgm 단독은 흔한 단어 '방법'에 끌려 개인정보·위치정보
// 시행령만 반환하고, 시맨틱을 더해도 못 잡는다(질문 어휘 "3G 종료" ≠ 법령 어휘 "휴지·폐지").
// ① Haiku 확장으로 어휘 간극을 메우고 ② 조문번호 있는 청크만 봐서 논문·보도자료를 배제하면
// 최상위가 '전파법 25조의2(무선국의 폐지 및 운용 휴지)'로 정확히 잡힌다.
// (article_no로 거르는 이유: doc_category '기타'에 고시와 박사논문이 섞여 카테고리로는 못 거른다)
// _named·_ids는 /law 지목 조문(#247)만 — 조각을 이어 붙인 한 항목과 그 조각 id들(chat_logs.chunk_ids에 전부 남긴다)
export interface LawHit { id: number; doc_name: string; article_no?: string; content: string; chunk_index?: number; _hits: number; _named?: boolean; _ids?: number[] }

// 법령 어휘 대응표(LAW_SYNONYMS·PRACTICE_TERMS)·제외어(QUERY_TITLE_STOP)·법령 위계·도메인 사전확률 — 전부 rag_core.js (#215).
// 아래는 이 파일이 직접 부르는 것만 이름을 붙인다. 표 자체는 여기 없다.
const lawSynonymKeywords: (query: string) => string[] = RagCore.lawSynonymKeywords;
/** 의미 검색용 질의 — 실무 용어가 있으면 법령 용어를 덧붙인다. 없으면 원문 그대로. (rag_core.js) */
export const expandQueryForSemantic: (query: string) => string = RagCore.expandQueryForSemantic;
const isTitleStop: (kw: string, query: string) => boolean = RagCore.isTitleStop;
const lawRank: (docName: string | undefined) => number = RagCore.lawRank;

// expandP = 자문(buildAdvisoryContext)이 searchChunks와 나누는 확장 — /law(buildLawQueryContext)는 넘기지 않아 여기서 부른다
// kwQuery = 낱말 자리에만 쓸 글(자문의 끝 요청어 뗀 질문, #330) — 없으면 query. 확장·약관 게이트는 query.
export async function searchLawArticles(sb: SupabaseClient, query: string, limit = 5, meta?: SearchMeta, expandP?: Promise<string[]>, kwQuery?: string): Promise<LawHit[]> {
  const apiKey = env('ANTHROPIC_API_KEY');
  const kq = kwQuery || query;
  const base = extractKeywords(kq);
  const expanded = expandP ? await expandP : apiKey ? await expandQueryKeywords(apiKey, query, sb) : [];   // 키 없으면 기본 키워드만(페일소프트)

  const seen = new Map<string, boolean>();
  const keywords: string[] = [];
  const push = (w: string) => {
    const norm = w.replace(/\s+/g, '').toLowerCase();
    if (norm.length >= 2 && !seen.has(norm)) { seen.set(norm, true); keywords.push(w); }
  };
  // 기본 → 법령 표제어(LAW_SYNONYMS) → LLM 확장 순 — 표제어가 아래 slice(0,10) 상한에서
  // 확장어에 밀려 잘리면 안 된다(어휘 간극은 LLM이 못 메운다). app.js searchLawArticles와 동일 순서.
  base.forEach(push);
  lawSynonymKeywords(kq).forEach(push);
  expanded.forEach(push);
  if (!keywords.length) return [];

  // 조회는 RPC 1회 `search_law_articles_kw`(B-5, #208, 2026-09-24) — 종전 키워드당 (제목 ilike 40 + 본문 ilike 10) ≤20회.
  // 서버가 제목 적중·본문 적중을 hit_col로 구분해 돌려준다. .pdf/.md 등 파일 문서 제외('실행계획(안).pdf'도 '6조'라는
  // article_no를 갖고 있어 조문번호 유무만으로는 못 거른다)와 article_no NOT NULL·승인·current 필터는 RPC 안에 있다.
  // 선별 규칙(운영자 결정 (가)): 제목 적중은 제목에 담긴 질문 키워드 수 → 본문 키워드 수 → id, 본문 적중은 그 반대.

  // 점수는 '행위'와 '주제'를 분리해 매긴다(실측으로 도달한 구조).
  //   행위 = 폐업·휴지 같은 조문 표제어 → 조문 제목에 걸리면 결정적(×5)
  //   주제 = 기간통신사업·무선국 같은 대상 → 문서명·조문제목에 걸리면 가산
  // 둘을 합치지 않고 나누는 이유: 주제만 맞는 문서(기간통신사업 양수·합병 고시)가
  // 행위가 맞는 조문(전기통신사업법 19조 사업의 휴업·폐업)을 밀어내는 일이 있었다.
  //
  // ★ 상한 40·10은 그대로(#51): 40으로 받아야 '폐업'에서 전기통신사업법 19조가 빠지지 않았다
  //   (종전 정렬 없는 조회 실측 — limit 6에서 누락, 40에서 포함. 위치정보법·지방세법이 자리를 채웠다).
  const acc = new Map<number, LawHit & { _act: number; _top: number }>();
  const put = (r: LawHit, act: number) => {
    const cur = acc.get(r.id);
    if (cur) cur._act = Math.max(cur._act, act);
    else acc.set(r.id, { ...r, _hits: 0, _act: act, _top: 0 });
  };
  // 행위 가중은 어휘의 출처로 차등한다: LAW_SYNONYMS 출신(정책어→법령표제어로 '번역'된 말,
  // 예: 종료→휴업·폐업)은 7, 그 외(질문 원어·LLM 확장)는 5. 원어가 조문 제목에 우연히
  // 있는 경우('조난통신 종료 통보')는 대개 다른 제도라, 번역된 표제어보다 낮게 본다.
  // (실측: 이 차등이 없으면 "3G 종료"에서 선박국 운용종료·조난통신 조문이
  //  전기통신사업법 19조(사업의 휴업·폐업)·전파법 25조의2를 밀어낸다)
  // 제외어(#173) 뺀 조회 키워드 + 행위 가중(사전 출신 7·그 외 5) — rag_core.js titleActWeights
  const { kwActive, actOf }: { kwActive: string[]; actOf: number[] } = RagCore.titleActWeights(keywords, kq);
  type LawRow = { kw_ord: number; hit_col: string; id: number; doc_name: string; article_no?: string; content: string };
  const lawRows: LawRow[] = kwActive.length
    ? await metaRpc(sb, meta, 'search_law_articles_kw', { p_keywords: kwActive, p_title_limit: 40, p_content_limit: 10 })
        .then((r) => (r?.data || []) as LawRow[]).catch(() => [] as LawRow[])
    : [];
  // 반환 순서(키워드 → 제목 적중 → 본문 적중 → 순위)대로 넣는다 — 같은 조문의 대표 청크가 실행마다 같아진다
  for (const r of yakDropRows(lawRows, query, meta)) {   // 약관 게이트 ⓑ(#312-보론) — rankLawHits 앞
    put({ id: r.id, doc_name: r.doc_name, article_no: r.article_no, content: r.content, _hits: 0 }, r.hit_col === 'title' ? actOf[r.kw_ord - 1] : 0);
  }

  // 주제 점수(부분문자열)·정렬(점수→법령 위계→문서명·조문번호)·같은 조문 대표 1건·상한 — rag_core.js rankLawHits (#215)
  return RagCore.rankLawHits(acc.values(), kq, limit) as LawHit[];
}

// ── /law 자연어 모드 — 법령 한정 답변 (2026-08-03) ──
// "궁금한 사항이 어떤 법과 관련돼 있는지"가 팀의 실제 질문 형태(운영자)라, 조문번호 즉답과
// 별개로 자연어 질의를 받는다. /ask와의 경계: **법령 내용만** — 뉴스·국회동향·웹검색·시사점을
// 넣지 않는다(그건 /ask의 몫). 그래서 answerAdvisory를 재사용하지 않고 조문 검색 + 요약층만
// 모아 Haiku(법령 나열·관련 이유 설명은 좁은 일이라 Sonnet 불필요, 건당 ~$0.01)로 답한다.
// 2026-10-14(#304-보론): Haiku 4.5 → Haiku 5.5(아래 LAW_MODEL) — 세 모델 눈가림 실측에서 Sonnet 5와 비슷한 품질에 비용 1/16(answerLawQuery 주석).
// 반환에 chunkIds를 함께 실어 보낸다 — 호출자(telegram-webhook)가 chat_logs에 근거를 남겨
// 만족도 👎 분석 때 "어느 조문을 집었길래 틀렸나"를 되짚을 수 있게 한다(2026-08-20).
// 검색·조립(buildLawQueryContext)과 Haiku 호출(answerLawQuery)을 나눈다(#247) — 확인 스크립트가 testHooks로
// 확장어·임베딩을 고정하고 buildLawQueryContext만 불러 Anthropic API 0회로 전후를 대조한다(자문의 #201과 같은 방식).
type LawQueryContext = { merged: LawHit[]; kb: KbRow[]; system: string; addOns: AddOns; pendingNew: PendingNew; yak: YakSection; searchMeta: SearchMeta };
const NAMED_LAW_CHARS = 3000;   // /law 지목 조문 한 항목 상한(#247) — 현행 조문 7,969개 중 99%가 3,070자 이하, 그 밖 항목은 800자
// /law 답변 모델(#304-보론, 2026-10-14) — 바꾸려면 tests/law_model_probe_deno.ts로 세 모델을 다시 재고(≈$2, 운영자 고지 뒤) 눈가림 채점을 거친다
const LAW_MODEL = 'claude-haiku-5-5';
export async function buildLawQueryContext(sb: SupabaseClient, query: string): Promise<LawQueryContext | null> {
  // 조문 검색을 **세 갈래**로 돌린다 (2026-08-03 사고에서 도달한 구조).
  //  ① 키워드(searchLawArticles) — 질문 어휘가 조문에 그대로 있을 때 정확하다.
  //  ② 의미(match_law_articles_semantic) — 어휘가 어긋나도 뜻으로 찾는다. **조문만** 대상.
  //  ③ 요약층 다리 — 요약층(voyage-law-2)이 짚은 법령의 조문을 이름으로 확정 조회.
  // 발단: "5G 커버리지 맵 공개" 질문에서 「전기통신역무 선택에 필요한 정보 제공 기준」을 통째로
  // 놓쳤다. 그 고시는 '커버리지'라는 말을 한 번도 쓰지 않고 '이용가능 지역'·'지도 등의 형태'라고
  // 쓴다 — 실무 용어와 법령 용어의 간극은 글자 일치로 절대 못 넘는다. 그런데 ②만 더해도 안 됐고,
  // 임베딩 모델을 voyage-law-2로 바꿔도 7위까지만 올라왔다(실측 A/B). 진짜 원인은 **검색 대상**
  // 이었다 — 부칙·별표·서식이 상위를 독식하고 있었다. ②를 조문 전용으로 좁혀 대부분 해결되고,
  // 남는 사각지대는 ③이 덮는다.
  // ④ 번호로 지목한 조문(#247, 규칙은 자문과 같은 rag_core.js fetchNamedArticles — #246) — 「전파법 제16조와 시행령 제18조 차이」처럼
  //    문장 속에 법령명과 조 번호가 있으면 그 조문을 이름·번호로 바로 가져와 맨 앞에 둔다. 발단: 09-10 「전기통신사업법 제3조를 찾아줘」가
  //    자연어 모드로 와서 다른 법의 제3조만 검색됐는데 Haiku가 제3조 본문을 기억으로 적었다(DB엔 있었다 — 지금 검색은 #208·#244 뒤라
  //    3번째로 잡지만 순위에 기대는 구조는 같다). 대조: 「…제50조 위반 시 과징금」은 제50조가 아예 없었다. /law에는 자문의 통째 보강
  //    (expandArticles)이 없으므로 조회해 둔 같은 조의 조각을 전부 이어 붙인다 — 조회 함수를 감싸 결과를 받아 두므로 DB 왕복은 늘지 않는다.
  const meta: SearchMeta = [];   // 검색 갈래 기록(#203과 같은 꼴) — /law도 chat_logs.search_meta에 남긴다(#303, 2026-10-14)
  const namedArt = new Map<string, Promise<Chunk[]>>();
  // ⑤ 시행 전 제정 법령(#311-보론, 2026-10-15) — 자문의 #311 구역을 같은 함수(rag_core.js fetchPendingNew)·같은 판정으로 붙인다. G1 재료는 아래
  //    요약층 검색(kb — 자문과 달리 expandQueryForSemantic을 거친 질문), G2는 질문 그대로의 임베딩. 지목 조문(④)이 그 법령으로 맞춰지면
  //    현행 조문 목록에 넣지 않고 이 구역이 싣는다(G0). 바탕 세 갈래·덧붙이기 입력·전체 상한의 「나머지 길이」에는 넣지 않는다.
  const pnDocsP = fetchPendingNewDocs(sb);
  pnDocsP.catch(() => {});   // 거부는 아래 두 소비자가 각자 처리 — 처리기 없는 거부로 남지 않게
  const namedP: Promise<Chunk[]> = RagCore.fetchNamedArticles(query, (k: string) => fetchArticleKeyRows(sb, k),
    (d: string, k: string) => { const p = fetchArticleChunks(sb, d, k); namedArt.set(d + '|' + k, p); return p; }, pendingNamedOpts(sb, pnDocsP))
    .catch(() => [] as Chunk[]);
  const kbP: Promise<KbRow[]> = searchKbSummaries(sb, expandQueryForSemantic(query)).catch(() => [] as KbRow[]);
  const pnT0 = performance.now();
  const pendingNewP: Promise<PendingNew> = RagCore.fetchPendingNew({
    pendingNewDocs: () => pnDocsP,
    docRows: (d: string, n: number) => fetchPendingNewRows(sb, query, d, n),
    named: () => namedP,
  }, kbP, kstToday()).then((r: PendingNew) => {
    if (r.docs) meta.push({ fn: 'pending_new', ms: Math.round(performance.now() - pnT0), rows: r.laws.reduce((a, x) => a + x.articles, 0), error: null, gate: r.gate, docs: r.docs });
    return r;
  }).catch((e: unknown) => {
    meta.push({ fn: 'pending_new', ms: Math.round(performance.now() - pnT0), rows: null, error: String((e as Error)?.message || e) });
    return EMPTY_PENDING_NEW;
  });
  // ⑥ 사업자 이용약관(#312-보론2, D-3) — 자문과 같은 함수·같은 발동(질문 원문 약관 낱말). 시행 전 제정 법령 구역 뒤·요약층 앞, 나머지 길이·덧붙이기 입력 밖.
  const yakP = startYakSection(sb, query, meta);
  const [hitsAll, semantic, kb, namedFirst] = await Promise.all([
    // 8→12 (2026-08-07): "3G 종료"처럼 한 질문이 여러 제도(사업 폐업·무선국 폐지·주파수 회수)에
    // 걸치면 8자리를 계열끼리 다퉈 시행령 조문이 밀려났다(실측 — 시행령 24조·51조 누락).
    searchLawArticles(sb, query, 12, meta),
    // /law 전용 의미 검색 — 조문만 대상(match_law_articles_semantic). 범용 searchChunks를
    // 쓰면 검색 공간의 2/3가 조문이 아니라(보도자료·회의록·논문 40.6%, 별표 17.9%, 부칙 5.5%,
    // 서식 2.9%) 조문이 밀려난다. 실측: 이 RPC로 바꾸자 "기지국 개설 허가 절차"의 정답
    // (전파법 21조)이 5위→1위, "개인정보 유출 신고"가 시행령 40조·법 34조로 1·2위가 됐다.
    // 질의를 법령 용어로 보강해 임베딩한다(#83) — 「리파밍」처럼 조문에 없는 업계 용어는
    // 원문 그대로 넣으면 유사도가 잡음 수준(0.44)에 묻힌다. expandQueryForSemantic 주석 참조.
    getQueryEmbedding(expandQueryForSemantic(query)).then((emb) => emb
      ? sb.rpc('match_law_articles_semantic', { query_embedding: emb, match_threshold: 0.0, match_count: 8, only_current: true })
          .then((r) => (r.data || []) as Chunk[])
      : [] as Chunk[]).catch(() => [] as Chunk[]),
    kbP,
    namedP,
  ]);

  // 지목 조문 — 조각을 chunk_index 순으로 이어 한 항목으로. 그 조의 조각은 아래 세 갈래에서 빼서 같은 조문이 두 번 들어가지 않게 한다.
  const named: LawHit[] = [];
  const namedIds = new Set<number>();
  for (const c of namedFirst) {
    const key = CiteVerify.articleKey(c.article_no);
    const rows = ((await namedArt.get(c.doc_name + '|' + key)) || [c])
      .filter((r) => r.doc_name === c.doc_name && CiteVerify.articleKey(r.article_no) === key)
      .sort((a, b) => (a.chunk_index || 0) - (b.chunk_index || 0));
    rows.forEach((r) => namedIds.add(r.id));
    named.push({ id: c.id, doc_name: c.doc_name, article_no: c.article_no, content: rows.map((r) => r.content).join('\n'),
      chunk_index: c.chunk_index, _hits: 0, _named: true, _ids: rows.map((r) => r.id) });
  }
  const hits = hitsAll.filter((h) => !namedIds.has(h.id));

  // 의미 검색분에서 **조문만** 남긴다 — article_no가 없는 것(보도자료 등)과 파일 문서(논문·계획서)는
  // /law의 답이 아니다. 그 필터는 searchLawArticles가 쓰는 기준과 같게 유지한다.
  const haveIds = new Set([...hits.map((h) => h.id), ...namedIds]);
  const semExtra: LawHit[] = yakDropRows(semantic, query, meta)   // 약관 게이트 ⓒ(#312-보론) — /law 의미검색
    .filter((c) => c.article_no && !haveIds.has(c.id) && !/\.(pdf|md|docx|hwp)$/i.test(c.doc_name || ''))
    .slice(0, 6)
    .map((c) => ({ id: c.id, doc_name: c.doc_name, article_no: c.article_no, content: c.content, _hits: 0 }));
  semExtra.forEach((h) => haveIds.add(h.id));

  // ③ 요약층 다리 — 요약층(kb)이 짚은 법령의 **실제 조문**을 이름으로 직접 끌어온다.
  // 왜 필요한가(2026-08-03 실측): 조문 원문 임베딩은 voyage-4-lite인데 한국어 법령에서 변별력이
  // 약하다. "5G 커버리지 맵 공개"에서 정답인 「전기통신역무 선택에 필요한 정보 제공 기준」 제5조는
  // 유사도 0.418로, 무관한 별표·부칙(0.50~0.54) 수십 건에 밀려 40위 밖이었다. 반면 요약층은
  // 법률 특화 voyage-law-2를 써서 같은 질문에 이 고시를 정확히 짚었다.
  // → 잘 맞히는 검색이 지목한 법령의 조문을 확정적으로 가져오면, 검색 운에 기대지 않아도 된다.
  // (HNSW는 ef_search 기본값 탓에 300건을 요청해도 ~40건만 훑는다 — 임계·건수를 올려도 못 넘는다.)
  const kbTitles = [...new Set(kb.map((r) => (r.title || '').trim()))].filter((t) => t.length >= 4).slice(0, 3);
  const bridged: LawHit[] = [];
  if (kbTitles.length) {
    const qWords = extractKeywords(query).map((w) => w.toLowerCase());
    const perTitle = await Promise.all(kbTitles.map((t) =>
      sb.from('document_chunks')
        .select('id, doc_name, article_no, content')
        .eq('is_approved', true).eq('status', 'current')
        .not('article_no', 'is', null)
        .ilike('doc_name', t + '%')     // 요약 제목은 정식 법령명의 앞부분 (뒤에 (부처)(호수)(시행일)이 붙는다)
        .limit(40)
        .then((r) => (r.data || []) as LawHit[]).catch(() => [] as LawHit[])));
    const BRIDGE_TOTAL_CAP = 14;   // 전체 상한 — 프롬프트 폭주 방지 (조문당 800자 → 최대 ~11K자)
    for (const rows of perTitle) {
      const fresh = yakDropRows<LawHit>(rows as LawHit[], query, meta).filter((r) => !haveIds.has(r.id) && !/^(부칙|별표|서식)/.test(r.article_no || ''));   // 약관 게이트(#312-보론)
      // 조문이 적은 고시·훈령이면 **통째로** 넣는다. 점수로 4개만 고르다가 정작 핵심인
      // 제6조(지도 형태로 홈페이지 게시)가 5순위로 잘렸다 — '목적'·'정의' 같은 상투 조문이
      // 전기통신·정보·제공 같은 흔한 단어로 점수를 먼저 가져가기 때문이다(실측).
      // 요약층이 이미 "이 법령이 답"이라고 지목한 뒤이므로, 작은 법령은 고르지 말고 다 보여준다.
      const picked = fresh.length <= 10
        ? fresh
        : fresh.map((r) => {
            const hay = ((r.article_no || '') + ' ' + (r.content || '')).toLowerCase();
            let s = 0;
            for (const w of qWords) if (w.length >= 2 && hay.includes(w)) s++;
            return { r, s };
          }).sort((a, b) => b.s - a.s).slice(0, 5).map((x) => x.r);
      for (const r of picked) {
        if (bridged.length >= BRIDGE_TOTAL_CAP) break;
        haveIds.add(r.id); bridged.push(r);
      }
    }
  }

  const searched = hits.concat(semExtra, bridged);
  const pendingNew = await pendingNewP;
  const yak = await yakP;
  if (!named.length && !searched.length && !kb.length && !pendingNew.text && !yak.text) return null;   // 검색 0건 — 호출자가 미등재 안내

  // 프롬프트에 넣는 순서를 **법 위계 순**(법률>대통령령>부령>고시)으로 맞춘다. 검색 점수 순으로
  // 넣으면 시행령이 앞서고 상위 법률이 뒤로 밀려, 모델이 시행령만 인용하고 근거 법률을 빠뜨린다
  // (2026-08-03 실측: "개인정보 유출 신고 기한" 답변에 시행령 40·39조만 나오고 법 34조 누락).
  // 같은 위계 안에서는 원래 순서(검색 관련도)를 유지 — 안정 정렬.
  // 지목 조문(④)은 정렬 밖에서 맨 앞에, 질문에 적힌 순서대로 — 사용자가 이름과 번호로 직접 물은 조문이다.
  searched.sort((a, b) => lawRank(b.doc_name) - lawRank(a.doc_name));
  const merged = named.concat(searched);

  // 덧붙이기(#303, 2026-10-14) — 자문(/ask)의 #283·#290·#300 구역(위임 아래·위, 준용, 공통 인용, 같은 고시의 나머지 조, 덧붙인 조문의
  // 별표, 경과조치)을 /law에도 **같은 규칙·같은 문구**(rag_core.js fetchAddOns, 상한·채우기 순서도 ADDON_OPTS 그대로)로 붙인다. 근거 목록은
  // 지목 조문·키워드 적중(extra 자리)과 의미검색·요약층 다리(rag 자리) — 바탕 검색 세 갈래는 글자 하나 안 바뀐다(덧붙이기는 뒤에 이어 붙일 뿐).
  // 발단: /law 지침은 「상위 법률 조문과 하위법령 조문이 함께 있으면 둘 다 제시」인데 검색이 한쪽만 가져오면 Haiku는 반쪽만 쓸 수밖에 없었다
  // (운영자의 10-14 「전기통신사업법 시행령 금지행위 조항」 등 — 측정 local_docs/law_probe_261014/, 하네스 tests/law_regress_deno.ts).
  // 조회 하나가 실패해도 그 갈래만 빈다(fetchAddOns 안). 통째 실패 → 종전과 같은 프롬프트(fail-open).
  const addT0 = performance.now(); let addErr: string | null = null;
  const addOnsRaw: AddOns = await RagCore.fetchAddOns({ extra: named.concat(hits), spill: [], rag: semExtra.concat(bridged) }, {
    delegations: (f: string[], k: string[]) => fetchDelegations(sb, f, k, meta),
    familyDocs: (f: string[]) => fetchFamilyDocs(sb, f),
    familyArticle: (f: string, k: string, d?: string | null) => fetchFamilyArticle(sb, f, k, d),
    docArticles: (d: string) => fetchDocArticles(sb, d),
    annexRows: (d: string, no: string) => fetchAnnexRows(sb, d, no),
    addendaRows: (docs: string[]) => fetchAddendaRows(sb, docs),   // L8 경과조치(#290) — 질문에 시점·전환 낱말이 있을 때만 불린다
  }, { question: query })
    .catch((e: unknown) => { addErr = String((e as Error)?.message || e); console.warn('/law 덧붙이기 실패(건너뜀):', e); return EMPTY_ADDONS; });
  const addMs = Math.round(performance.now() - addT0);

  const ctxParts: string[] = [];
  if (merged.length) {
    // 문서명·시행일·조항을 **분리 표기**한다(#87 후속).
    // 종전에는 `전파법(법률)(제21065호)(20260102) 부칙 제20067호(20240123)` 한 줄이라,
    // 모델이 doc_name 괄호 속 시행일과 부칙 제목의 날짜를 구분하지 못하고
    // 「전파법 시행일은?」에 부칙의 2024.7.23을 답했다(실제 현행 시행일은 2026.1.2).
    // 자문 경로(buildRagContext)는 이미 「시행일: …」을 별도 항목으로 빼고 있었는데
    // /law만 자체 포맷을 써서 그 정보가 통째로 없었다. 형식을 맞춘다.
    ctxParts.push('[검색된 조문]\n' + merged.map((h, i) => {
      const m = /^(.+?)\((법률|대통령령|[^)]*령|[^)]*고시|[^)]*훈령|[^)]*예규|[^)]*규칙)\)(?:\(([^)]*)\))?(?:\((\d{8})\))?/.exec(h.doc_name || '');
      const name = m ? m[1].trim() : (h.doc_name || '');
      const meta: string[] = [];
      if (m?.[2]) meta.push(m[2]);
      if (m?.[3]) meta.push(m[3]);
      if (m?.[4]) meta.push(`시행일 ${m[4].slice(0, 4)}-${m[4].slice(4, 6)}-${m[4].slice(6, 8)}`);
      const head = meta.length ? `${name} [${meta.join(' | ')}]` : (h.doc_name || '');
      // 지목 조문은 조문 전체(NAMED_LAW_CHARS까지), 그 밖은 종전대로 800자
      const body = h._named
        ? (h.content || '').slice(0, NAMED_LAW_CHARS) + ((h.content || '').length > NAMED_LAW_CHARS ? '\n…(이하 생략)' : '')
        : (h.content || '').slice(0, 800);
      return `[조문 ${i + 1}] ${head}${h._named ? ' — 질문이 지목한 조문' : ''}${h.article_no ? '\n조항: ' + h.article_no : ''}\n${body}`;
    }).join('\n\n---\n\n'));
  }
  // 덧붙이기 구역은 [검색된 조문] 바로 뒤·요약층 앞 — 구역 머리말의 「위 조문」이 그 목록을 가리킨다. 전체 상한(ADDON_OPTS.maxTotalChars)은
  // 자문과 같은 함수로(이 경로의 참조 자료는 2~3만 자라 실제로는 닿지 않는다). search_meta의 addons 행은 자문과 같은 꼴.
  const addOns: AddOns = RagCore.trimAddOns(addOnsRaw, (ctxParts[0] || '').length);
  meta.push({ fn: 'addons', ms: addMs, rows: addErr ? null : addOns.items.length, error: addErr, trimmed: addOns.trimmed || 0, addendum: addOns.addendum || 0, apply: addOns.apply || 0 });
  if (addOns.items.length) console.log(`[/law 덧붙이기] ${addOns.items.map((x) => x.sec + (x.dir ? '/' + x.dir : '') + ' ' + x.fam + ' ' + x.key).join(', ')}`);
  if (addOns.text) ctxParts.push(addOns.text.replace(/^\n\n---\n\n/, ''));   // 구역 글은 '\n\n---\n\n'로 시작한다 — join 구분자와 겹치지 않게
  // 시행 전 제정 법령(⑤, #311-보론)은 덧붙이기 뒤·요약층 앞(자문에서 시행예정 구역 뒤·요약 앞인 것과 같은 차례). 위 trimAddOns의 나머지 길이에 넣지 않는다.
  if (pendingNew.text) ctxParts.push(pendingNew.text.replace(/^\n\n---\n\n/, ''));
  // 사업자 이용약관(⑥, #312-보론2)은 그 바로 뒤 — 자문과 같은 차례
  if (yak.text) ctxParts.push(yak.text.replace(/^\n\n---\n\n/, ''));
  if (kb.length) {
    ctxParts.push('[법령 요약(실무 맥락 보강용 — 조문 인용은 위 원문 우선)]\n' + kb.slice(0, 3).map((r) =>
      `· ${(r.title || '').trim()}\n${(r.content || '').slice(0, 500)}`
    ).join('\n\n'));
  }

  const system =
    '당신은 한국 전파·통신 분야 법령 검색 도우미입니다. 아래 검색 결과만 근거로, 질문이 어떤 법령·조항과 관련되는지 정리하세요.\n\n' +
    '형식:\n' +
    '- 관련도 높은 순으로 3~8개 항목. 각 항목은 **법령명 제N조(제목)** 한 줄 + 그 조문이 **무엇을 규정하는지 2~3문장 요약**(누가·무엇을·어떤 기한/요건으로 — 승인·신고·보상 같은 핵심 요건과 숫자를 포함) + 이 질문과 어떻게 연결되는지 한 줄. 조문 핵심 문구는 짧게 직접 인용. 제목 한 줄만 쓰고 넘어가지 마세요.\n' +
    '- 질문 하나가 여러 제도에 걸치면(예: 서비스 종료 = 사업 휴업·폐업 + 무선국 폐지·휴지 + 주파수 회수·할당취소) **제도 영역별로 묶어** 각 영역의 관련 조문을 빠짐없이 제시하세요. 한 영역만 답하고 끝내면 안 됩니다.\n' +
    '- 마지막에 한 줄 요약(어느 법이 중심인지)을 붙여도 좋습니다.\n\n' +
    '규칙:\n' +
    '- **위임 관계를 반드시 밝히세요.** 한국 법령은 기한·금액·요건 같은 구체적 기준을 시행령·시행규칙·고시에 위임하는 구조가 기본입니다. 검색 결과에 상위 법률 조문과 하위법령 조문이 함께 있으면 **둘 다** 제시하고, "법률은 「지체 없이」라고만 정하고 시행령이 이를 72시간으로 구체화한다"처럼 관계를 한 줄로 설명하세요. 하위법령만 인용하면 근거가 반쪽이 되어 보고서에 그대로 쓸 수 없습니다.\n' +
    '- 검색 결과에 있는 관련 조문을 임의로 빼지 마세요. 특히 질문의 답이 되는 상위 법률 조항은 생략 금지입니다.\n' +
    '- 기관명을 임의로 묶지 마세요. "보호위원회 또는 전문기관(한국인터넷진흥원)"처럼 법문이 선택적으로 정한 것을 "보호위원회(한국인터넷진흥원)"로 적으면 두 기관이 같은 곳으로 읽힙니다.\n' +
    '- 법 체계 순서로 제시하세요(법률 → 시행령 → 시행규칙 → 고시). 같은 위계면 조문 번호 순.\n' +
    // 2026-08-05 실사용 오답(#87 후속): 「전파법 시행일은 언제인가」에 부칙 제20067호(2024.1.23 공포)를
    // 집어 "2024.7.23 시행"이라 답했다. 실제 현행 시행일은 2026.1.2다.
    // 원인 — 전파법 문서 하나에 부칙 청크가 19개 있다(역대 개정 이력). 그중 하나의 시행일을
    // 법 전체의 시행일로 착각한 것. 정답은 각 청크 머리의 「시행일: …」 메타(effective_date)에 이미 있다.
    // /law가 부칙을 배제하던 때는 이 질문에 "못 찾음"이라 답했는데, 가중치로 열자 **자신 있게 틀린 답**이
    // 됐다. 검색 범위를 넓히면 프롬프트도 함께 좁혀 줘야 한다는 사례.
    '- **「시행일」을 물으면 각 항목 머리의 「시행일: YYYYMMDD」 메타를 근거로 답하세요.** 그것이 그 법령의 현행 시행일입니다.\n' +
    '  부칙은 **과거 개정 하나하나의 이력**이며 한 법령에 수십 개가 있습니다. 부칙에 적힌 "공포 후 N개월" 같은 문구는 **그 개정분의 시행 시점**일 뿐, 법 전체의 현행 시행일이 아닙니다. 부칙 시행일을 법의 시행일로 제시하지 마세요.\n' +
    '  특정 개정(예: 「제20067호 개정은 언제부터인가」)을 물은 경우에만 해당 부칙을 근거로 답하고, 어느 개정의 것인지 반드시 밝히세요.\n' +
    '- 검색 결과에 없는 법령명·조항 번호를 만들어내지 마세요. 검색 결과가 질문과 맞지 않으면 "등재 법령에서 직접 관련 조문을 찾지 못했습니다"라고 말하고, 걸린 것 중 가까운 것만 언급하세요.\n' +
    // 지목 조문이 있을 때만 붙는다(#247) — 없는 질문의 프롬프트는 종전과 글자 하나 다르지 않다
    (named.length ? '- 머리에 「질문이 지목한 조문」이라고 표시된 조문은 사용자가 법령명과 번호로 직접 물은 조문입니다. 빠뜨리지 말고 먼저 다루세요(위의 법 체계 순서보다 앞).\n' : '') +
    '- 시사점·전략 제언·최신 동향·뉴스·해외 사례는 쓰지 마세요 — 법령 내용만 다룹니다(그런 질문은 /ask 몫).\n' +
    // 덧붙이기 구역이 있을 때만 붙는다(#303) — 없는 질문의 프롬프트는 길이 지침 한 줄 말고는 종전과 같다
    (addOns.text ? '- 「위임 관계로 이어진 조문」·「같은 고시의 다른 조문」처럼 머리말이 붙은 구역의 조문도 검색 결과입니다. 질문과 관련되면 위 조문과 함께(상위 법률 ↔ 하위법령 관계를 밝혀) 제시하고, 관련 없으면 쓰지 마세요.\n' : '') +
    // 시행 전 제정 법령 구역이 있을 때만 붙는다(#311-보론) — 없는 질문의 프롬프트는 종전과 같다
    (pendingNew.text ? '- 「시행 전 제정 법령」 구역은 공포됐으나 아직 시행되지 않은 새 법령의 원문입니다(지금은 효력 없음). 질문과 관련되면 법령명·조문 번호 뒤에 「(YYYY.M.D. 시행 예정)」을 붙여 현행 조문과 구분해 제시하고, 현행 조문처럼 서술하지 마세요.\n' : '') +
    // 사업자 이용약관 구역이 있을 때만 붙는다(#312-보론2) — 없는 질문의 프롬프트는 종전과 같다
    (yak.text ? '- 「사업자 이용약관」 구역은 SK텔레콤이 정한 5G 이용계약 조건이지 법령이 아닙니다. 질문과 관련되면 「약관 기준」이라고 구분해 법령 조문 뒤에 제시하고, 법령 조문처럼 서술하지 마세요.\n' : '') +
    // 1,800 → 2,500자(#303): 종전 한도 1,500토큰이 이 지침보다 먼저 끊어 최근 4건 중 3건이 문장 중간에서 잘렸다(아래 answerLawQuery) — 항목 3~8개에
    // 2~3문장씩이면 2,000자대가 자연스러운 길이. 텔레그램 한 메시지(splitByLines 3,900자)에 들어간다.
    '- 텔레그램 전송용: 표·코드블록 금지, 굵게(**)와 불릿(-)만, 전체 2,500자 이내.\n\n' +
    '---\n\n' + ctxParts.join('\n\n---\n\n');
  return { merged, kb, system, addOns, pendingNew, yak, searchMeta: meta };
}

export async function answerLawQuery(sb: SupabaseClient, query: string): Promise<{ answer: string; chunkIds: number[]; searchMeta: SearchMeta } | null> {
  const apiKey = env('ANTHROPIC_API_KEY');
  if (!apiKey) return null;
  const ctx = await buildLawQueryContext(sb, query);
  if (!ctx) return null;   // 검색 0건 — 호출자가 미등재 안내
  const { merged, system, addOns, pendingNew, yak, searchMeta } = ctx;

  const res = await fetch(ANTHROPIC_URL, {
    method: 'POST',
    headers: { 'x-api-key': apiKey, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
    body: JSON.stringify({
      // Haiku 4.5 → Haiku 5.5(#304-보론, 2026-10-14 운영자 결정 「Haiku 5.5로 바꿔줘」) — 실제 /law 질문 18개에 같은 참조 자료·같은 지시문으로
      // Haiku 4.5·Sonnet 5(추론 끔)·Haiku 5.5를 돌려 눈가림 채점(tests/law_model_probe_deno.ts, 기록 local_docs/law_probe_261014/model_ab/):
      // 1순위 Haiku 5.5 10·Sonnet 5 6·Haiku 4.5 2, 틀린 내용 4.5 5건·5.5 1건(고시 조 번호)·Sonnet 0건, 1건 비용 $0.031·$0.068·$0.004, 응답 12·18·15초.
      // 적응형 추론 기본(effort medium)이 측정한 꼴이다 — 추론을 끄거나 노력을 바꾸면 다시 재야 한다. 단가($0.10/$0.50 per MTok)는 프롬프트 10만 토큰까지.
      model: LAW_MODEL,
      // max_tokens는 추론 토큰까지 센다(#281 교훈) — 측정에서 출력(추론 포함) 최대 6,397토큰이라 12,000으로. 답 길이는 지침(2,500자)이 정한다.
      // (Haiku 4.5 때는 3,000 — 1,500이 지침보다 먼저 끊어 최근 4건 중 3건이 문장 중간에서 잘렸던 것을 #304에서 고쳤다.)
      max_tokens: 12000,
      output_config: { effort: 'medium' },
      system,
      messages: [{ role: 'user', content: query }],
    }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error((err as { error?: { message?: string } }).error?.message || `Anthropic HTTP ${res.status}`);
  }
  const data = await res.json() as { content?: { type: string; text?: string }[]; usage?: ApiUsage; stop_reason?: string | null; model?: string };
  await recordApiUsage(sb, 'rag.ts:answerLawQuery', data.model || LAW_MODEL, data.usage);
  // 적응형 추론이라 content 앞에 thinking 블록이 온다 — text 블록만 이어 붙인다(Sonnet5 적응형 추론에서 실제로 겪은 함정)
  let text = (data.content || []).filter((b) => b.type === 'text').map((b) => b.text || '').join('\n').trim();
  if (!text.trim()) return null;
  // 잘린 답이 정상인 척하지 않게 표시(#303 — /ask의 #205·#281과 같은 문구)
  if (data.stop_reason === 'max_tokens') text = text.trimEnd() + '\n\n…(길이 제한으로 잘림 — 질문을 좁혀 다시 물어보세요)';
  const chunkIds: number[] = [];
  for (const h of merged) for (const id of (h._ids || [h.id])) if (typeof id === 'number' && !chunkIds.includes(id)) chunkIds.push(id);
  for (const id of addOns.ids) if (typeof id === 'number' && !chunkIds.includes(id)) chunkIds.push(id);   // 덧붙인 조문(#303)의 조각 id는 맨 뒤
  for (const id of pendingNew.ids) if (typeof id === 'number' && !chunkIds.includes(id)) chunkIds.push(id);   // 시행 전 제정 법령(#311-보론)은 그 뒤
  for (const id of yak.ids) if (typeof id === 'number' && !chunkIds.includes(id)) chunkIds.push(id);   // 사업자 이용약관(#312-보론2)은 맨 뒤
  return { answer: text.trim(), chunkIds, searchMeta };
}

// ── 시행예정 개정본·법령 개정 동향 — 대시보드(app.js buildPendingContext·fetchLawTrackContext)에만 있던 두 구역의 이식(#303, 2026-10-14) ──
// 참조 자료의 조문과 같은 문서의, 공포됐으나 시행 전인 개정본을 RPC 둘(pending_versions_for_docs·fetch_pending_articles)로 받아
// 「다만 YYYY.M.D.부터는 …로 개정 시행 예정」을 덧붙이게 한다. 입력은 대시보드와 같은 RAG 상위 15(조문 정밀검색분은 두 판 모두 아직 아님 —
// 넓히려면 app.js와 함께, 회귀 세트로). 발단: 10-13 텔레그램 「전기통신사업법 37조 … 로밍」 — 제37조의 2026-11-20 시행 개정본(법률 제21652호)이
// DB에 있었는데 봇은 현행만 보고 답했다(대시보드라면 시행예정 원문이 붙었다).
// 상한은 봇 8,000자(대시보드 24,000 — 봇 답은 3,000자라 조문 서너 개면 된다) — 조문 단위로 끊고 빠진 건수를 적는다(조용한 누락 금지, 대시보드와 같은
// 규칙). 두 구역은 전체 상한(trimAddOns)의 「나머지 길이」에 넣지 않는다 — 덧붙이기 구역이 종전보다 먼저 덜리지 않게(대시보드가 자기 세 구역 몫으로
// 더하는 dashboardExtraChars 8,000과 같은 취지, #283-보론2). 실패하면 빈 문자열(fail-open — 현행 기준으로 정상 답변).
const PENDING_BUDGET = 8000;
type PendingVer = { law_name: string; law_no: string; enf_date: string };
type PendingArt = PendingVer & { article_no: string; content: string };
const fmtD8 = (v: string) => (v && v.length === 8) ? v.slice(0, 4) + '.' + v.slice(4, 6) + '.' + v.slice(6, 8) : (v || '');
async function fetchPendingContext(sb: SupabaseClient, chunks: Chunk[], meta?: SearchMeta): Promise<string> {
  try {
    // (문서, 조번호) 쌍으로 모은다 — 문서 목록과 조번호 목록을 따로 넘기면 교차곱이 되어 시행령의 제58조의2를 인용했는데 본법 제58조의2가 딸려 온다
    const docs: string[] = [], pairs: { doc: string; key: string }[] = [], seen = new Set<string>();
    for (const c of chunks || []) {
      if (!c || !c.doc_name) continue;
      if (!docs.includes(c.doc_name)) docs.push(c.doc_name);
      const m = String(c.article_no || '').replace(/^제/, '').match(/^([0-9]+조(?:의[0-9]+)?)/);
      if (!m) continue;
      const k = c.doc_name + '|' + m[1];
      if (seen.has(k)) continue;
      seen.add(k); pairs.push({ doc: c.doc_name, key: m[1] });
    }
    if (!docs.length) return '';
    const [vr, ar] = await Promise.all([
      metaRpc(sb, meta, 'pending_versions_for_docs', { p_docs: docs }),
      pairs.length ? metaRpc(sb, meta, 'fetch_pending_articles', { p_pairs: pairs, p_limit: 16 }) : Promise.resolve({ data: [] } as RpcResult),
    ]);
    const vers = ((vr && !vr.error) ? (vr.data as PendingVer[]) : null) || [];
    const arts = ((ar && !ar.error) ? (ar.data as PendingArt[]) : null) || [];
    if (!vers.length) return '';
    // 법령별 시행 일정 요약 — 조문이 매칭되지 않아도 이건 알려줄 수 있어야 한다
    const byLaw = new Map<string, PendingVer[]>();
    for (const v of vers) { if (!byLaw.has(v.law_name)) byLaw.set(v.law_name, []); byLaw.get(v.law_name)!.push(v); }
    const schedule = [...byLaw.entries()].map(([nm, vs]) => '· ' + nm + ': ' + vs.map((v) => fmtD8(v.enf_date) + ' 시행(제' + v.law_no + '호)').join(' → ')).join('\n');
    // 총량 상한 — 조문을 중간에서 자르면 모델이 잘린 문구를 인용할 수 있으므로 조문 단위로 끊고, 빠진 건수는 명시한다
    let used = 0, dropped = 0; const kept: string[] = [];
    for (const a of arts) {
      const s = '[시행예정 조문] ' + a.law_name + ' 제' + a.law_no + '호 — ' + fmtD8(a.enf_date) + ' 시행 예정 | ' + a.article_no + '\n' + a.content;
      if (used + s.length > PENDING_BUDGET && kept.length) { dropped++; continue; }
      used += s.length; kept.push(s);
    }
    const body = kept.join('\n\n---\n\n') + (dropped ? '\n\n(분량 상한으로 시행예정 조문 ' + dropped + '건 생략 — 필요하면 해당 조문을 지목해 다시 질문하도록 안내하세요)' : '');
    return '\n\n---\n\n[시행예정 개정본 — 아직 시행되지 않은 조문]\n'
      + '위 RAG 검색 결과는 모두 **현행** 조문입니다. 아래는 이미 공포되었으나 시행일이 도래하지 않은 개정본입니다.\n\n'
      + '■ 관련 법령의 시행 일정\n' + schedule + '\n\n'
      + (body ? '■ 인용 조문의 시행예정 원문\n\n' + body + '\n\n' : '')
      + '[사용 지침]\n'
      + '- 답변의 기본은 반드시 **현행 조문**입니다. 시행예정 내용을 현재 효력이 있는 것처럼 서술하지 마세요.\n'
      + '- 인용한 조문에 시행예정 개정이 있으면, 해당 설명 뒤에 "다만 YYYY.M.D.부터는 …로 개정 시행 예정" 형태로 한두 문장 덧붙이세요.\n'
      + '- 위 시행예정 원문과 현행 원문의 문구가 사실상 같다면(줄바꿈·따옴표·날짜 표기 차이뿐이면) 개정된 것이 아니므로 언급하지 마세요. 현행본 다수가 PDF에서 추출돼 표기가 다를 수 있습니다.\n'
      + '- 시행일이 여러 단계면 단계별로 무엇이 언제부터 달라지는지 구분해 쓰세요.\n'
      + '- 위 목록에 없는 조문의 개정 여부는 알 수 없습니다. 추측해서 "개정 예정 없음"이라고 단정하지 마세요.';
  } catch (e) { console.warn('시행예정 컨텍스트 조회 실패(건너뜀):', e); return ''; }
}
// ── 시행 전 제정 법령(#311) — 현행판 없이 시행예정판만 있는 새 법령(law_pending.watch_doc_name 없음)의 원문. 관련 판정·조 고르기·문구는
// rag_core.js fetchPendingNew 한 곳이고 여기는 DB 조회 둘만 댄다(app.js buildPendingNewContext와 같은 입력·같은 자리 — 한쪽만 고치지 말 것).
type PendingNewDoc = { doc_name: string; law_name: string; law_no: string; enf_date: string };
type PendingNew = { text: string; chunks: Chunk[]; ids: number[]; laws: { doc_name: string; law_name: string; enf_date: string; gate: string; articles: number; whole: boolean; named?: string[] }[]; docs: number; gate: string | null };
const EMPTY_PENDING_NEW: PendingNew = { text: '', chunks: [], ids: [], laws: [], docs: 0, gate: null };
async function fetchPendingNewDocs(sb: SupabaseClient): Promise<PendingNewDoc[]> {
  const r = await sb.from('law_pending').select('doc_name, law_name, law_no, enf_date')
    .is('watch_doc_name', null).eq('sync_state', 'loaded').order('enf_date', { ascending: true }).limit(RagCore.PENDING_NEW_OPTS.maxDocs);
  if (r.error) throw new Error('law_pending: ' + (r.error.code || r.error.message));
  return (r.data || []) as PendingNewDoc[];
}
// 그 문서 조각 + 질문 유사도(match_chunks_semantic_in_doc — 질문 그대로의 voyage-4-lite, searchChunks와 같은 임베딩이라 Voyage 추가 호출 없음).
// 임베딩·RPC가 실패하면 유사도 0의 일반 조회 — 요약 검색 판정(G1)만으로도 짧은 법령은 전문이 들어간다.
async function fetchPendingNewRows(sb: SupabaseClient, question: string, doc: string, n: number): Promise<Chunk[]> {
  const emb = await getQueryEmbedding(question);
  if (emb) {
    const r = await sb.rpc('match_chunks_semantic_in_doc', { query_embedding: emb, p_doc_name: doc, match_count: n });
    if (!r.error && Array.isArray(r.data)) return r.data as Chunk[];
  }
  const r2 = await sb.from('document_chunks').select('id, doc_name, chunk_index, article_no, content').eq('doc_name', doc).order('chunk_index', { ascending: true }).limit(n);
  return ((r2.data || []) as Chunk[]).map((c) => ({ ...c, similarity: 0 }));
}
const kstToday = () => new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10).replace(/-/g, '');
// ── 사업자 이용약관 구역(#312-보론2, (D)) — 비공개 약관 문서를 질문 원문에 약관 낱말이 있을 때만 그 문서 안 의미검색으로 고른 조로 따로 싣는다.
// 발동·고르기·문구는 rag_core.js fetchYakSection 한 곳이고 여기는 조회 둘만 댄다(app.js fetchYakRows·fetchYakApproved와 같은 입력 — 한쪽만 고치지 말 것).
type YakSection = { text: string; chunks: Chunk[]; ids: number[]; words: string[]; keys: string[]; top: number | null; chars: number; docs: number; approved: boolean | string | null; error: string | null };
const EMPTY_YAK: YakSection = { text: '', chunks: [], ids: [], words: [], keys: [], top: null, chars: 0, docs: 0, approved: null, error: null };
const YAK_SRC_PREFIX = '약관: ';   // 출처 목록에서 법령과 따로 묶는 접두(app.js와 같음)
// 문서 조각 + 질문 유사도 — 일반 조회 폴백은 두지 않는다(유사도 없이는 조를 못 고른다 → 빈 구역). 질문 그대로의 임베딩(메모화 — Voyage 추가 0).
async function fetchYakRows(sb: SupabaseClient, question: string, doc: string, n: number): Promise<Chunk[]> {
  const emb = await getQueryEmbedding(question);
  if (!emb) throw new Error('임베딩 없음');
  const r = await sb.rpc('match_chunks_semantic_in_doc', { query_embedding: emb, p_doc_name: doc, match_count: n });
  if (r.error) throw new Error('match_chunks_semantic_in_doc: ' + (r.error.code || r.error.message));
  return (r.data || []) as Chunk[];
}
// ── 관련 법령 체계(관계도 주제) 구역(#329) — 고르기·문구·줄 순서는 rag_core.js(fetchTopics·buildTopicContext) 한 곳이고 여기는 관계도 원본 행만 댄다
// (app.js loadTopicGraph와 같은 조회 — 한쪽만 고치지 말 것). law_graph는 매일 17시 재구축되는 산출물이라 isolate당 한 번(1시간 지나면 다시) 읽는다.
// 1000행 페이지네이션은 빼지 말 것(PostgREST max-rows 1000, #28).
type TopicSel = { picked: unknown[]; best: number; bestRaw: number; cands: number; blocked: boolean; bases: number };
type TopicCtx = { text: string; names: string[]; scores: number[]; raws: number[]; chars: number; present: string[] };
const EMPTY_TOPIC_SEL: TopicSel = { picked: [], best: 0, bestRaw: 0, cands: 0, blocked: false, bases: 0 };
const EMPTY_TOPIC_CTX: TopicCtx = { text: '', names: [], scores: [], raws: [], chars: 0, present: [] };
const TOPIC_SRC_PREFIX = '관계도 주제: ';   // 출처 칸 배지(app.js와 같음) — 목록 문서명은 출처에 넣지 않는다(설계 D5)
type GraphRow = Record<string, unknown> & { id: number };
let topicGraphCache: { at: number; p: Promise<{ topics: GraphRow[]; edges: GraphRow[]; nodes: GraphRow[] }> } | null = null;
// deno-lint-ignore no-explicit-any
async function topicGraphPaged(build: () => any): Promise<GraphRow[]> {
  let all: GraphRow[] = [];
  for (let from = 0; from < 20000; from += 1000) {
    const r = await build().order('id').range(from, from + 999);
    if (r.error) throw new Error('law_graph: ' + (r.error.code || r.error.message));
    all = all.concat((r.data || []) as GraphRow[]);
    if ((r.data || []).length < 1000) break;
  }
  return all;
}
export function loadTopicGraph(sb: SupabaseClient) {   // export는 회귀 하네스(주제 전체 순위 기록)용
  if (topicGraphCache && Date.now() - topicGraphCache.at < 3600e3) return topicGraphCache.p;
  const p = (async () => {
    const topics = await topicGraphPaged(() => sb.from('law_graph_nodes').select('id,name,description').eq('node_type', 'topic'));
    if (!topics.length) return { topics, edges: [] as GraphRow[], nodes: [] as GraphRow[] };
    const ids = topics.map((t) => t.id), isT = new Set(ids);
    const both = await Promise.all(['source_id', 'target_id'].map((col) =>
      topicGraphPaged(() => sb.from('law_graph_edges').select('id,source_id,target_id,description,weight').in(col, ids))));
    const edges = both[0].concat(both[1]), endIds: number[] = [];
    for (const e of edges) for (const i of [e.source_id as number, e.target_id as number]) if (!isT.has(i) && !endIds.includes(i)) endIds.push(i);
    const batches: number[][] = [];
    for (let i = 0; i < endIds.length; i += 150) batches.push(endIds.slice(i, i + 150));
    const got = await Promise.all(batches.map(async (b) => {
      const r = await sb.from('law_graph_nodes').select('id,name,node_type,doc_name').in('id', b);
      if (r.error) throw new Error('law_graph_nodes: ' + (r.error.code || r.error.message));
      return (r.data || []) as GraphRow[];
    }));
    return { topics, edges, nodes: got.flat() };
  })();
  const entry = { at: Date.now(), p };
  topicGraphCache = entry;
  p.catch(() => { if (topicGraphCache === entry) topicGraphCache = null; });   // 실패는 다음 요청에서 다시
  return p;
}

// 그 문서 첫 조각의 is_approved — 승인돼 있으면 구역을 비운다(검색에 이미 들어온다). 실패는 fail-open(rag_core가 'unknown'으로).
async function fetchYakApproved(sb: SupabaseClient, doc: string): Promise<boolean | null> {
  const r = await sb.from('document_chunks').select('is_approved').eq('doc_name', doc).eq('chunk_index', 0).limit(1);
  if (r.error) throw new Error('document_chunks: ' + (r.error.code || r.error.message));
  const row = ((r.data || []) as { is_approved: boolean }[])[0];
  return row ? row.is_approved === true : null;
}
// 두 경로(자문·/law) 공통 — search_meta에는 발동한 요청만 한 행(rows = 실은 조 수, top, chars, docs, approved; ids_cut은 텔레그램엔 대조 목록 상한이 없어 0).
function startYakSection(sb: SupabaseClient, question: string, meta: SearchMeta): Promise<YakSection> {
  const t0 = performance.now();
  return RagCore.fetchYakSection({ docRows: (d: string, n: number) => fetchYakRows(sb, question, d, n), approved: (d: string) => fetchYakApproved(sb, d) }, question)
    .then((r: YakSection) => {
      if (r.docs) meta.push({ fn: 'yak_section', ms: Math.round(performance.now() - t0), rows: r.keys.length, error: r.error, top: r.top, chars: r.chars, docs: r.docs, approved: r.approved, ids_cut: 0 });
      return r;
    }).catch((e: unknown) => {
      meta.push({ fn: 'yak_section', ms: Math.round(performance.now() - t0), rows: null, error: String((e as Error)?.message || e) });
      return EMPTY_YAK;
    });
}
// 번호 지목(#311-보론) — fetchNamedArticles의 pend 재료: 시행 전 제정 법령 문서들의 조 목록(현행판이 없어 status는 pending — 상태로 거르지 않는다).
// app.js fetchNewLawKeyRows와 같은 조건(한쪽만 고치지 말 것). docsP = 같은 요청이 fetchPendingNew와 나눠 쓰는 law_pending 조회.
async function fetchPendingNewKeyRows(sb: SupabaseClient, docNames: string[]): Promise<{ doc_name: string; article_no: string }[]> {
  const r = await sb.from('document_chunks').select('doc_name, article_no').in('doc_name', docNames).eq('is_approved', true)
    .not('article_no', 'is', null).order('id', { ascending: true }).limit(2000);
  if (r.error) throw new Error('document_chunks: ' + (r.error.code || r.error.message));
  return (r.data || []) as { doc_name: string; article_no: string }[];
}
function pendingNamedOpts(sb: SupabaseClient, docsP: Promise<PendingNewDoc[]>) {
  return { docs: () => docsP, keyRows: (d: string[]) => fetchPendingNewKeyRows(sb, d), today: kstToday() };
}
// /law 조문 즉답(telegram-webhook handleArticleLookup)의 시행 전 제정 법령 갈래(#311-보론) — 현행 조회가 비었을 때만 부른다. 이름 맞추기는 자문·/law
// 자연어와 같은 fetchNamedArticles(현행 문서군 + 시행 전 제정 법령 문서군 — 그 법령으로 맞춘 언급만 pendingNamed)라 「특별법 제18조」처럼 이름이
// 모자라면 고르지 않는다. 찾으면 그 조의 조각을 겹침 없이 이은 글(CiteVerify.mergeChunkTexts)과 「2027.3.10. 시행 예정 · 법률 제21759호」 표지.
export async function lookupPendingNewArticle(sb: SupabaseClient, name: string, key: string): Promise<{ doc_name: string; article_no: string; ids: number[]; text: string; label: string } | null> {
  const docsP = fetchPendingNewDocs(sb);
  docsP.catch(() => {});
  const r = await RagCore.fetchNamedArticles(`${name} 제${key}`, (k: string) => fetchArticleKeyRows(sb, k), () => [], pendingNamedOpts(sb, docsP));
  const p = ((r as { pendingNamed?: { doc_name: string; key: string }[] }).pendingNamed || [])[0];
  if (!p) return null;
  const doc = (await docsP).find((d) => d.doc_name === p.doc_name);
  const q = await sb.from('document_chunks').select('id, doc_name, article_no, chunk_index, content')
    .eq('doc_name', p.doc_name).eq('is_approved', true).like('article_no', p.key + '%').order('chunk_index', { ascending: true }).limit(40);
  const rows = ((q.data || []) as Chunk[]).filter((c) => CiteVerify.articleKey(c.article_no) === p.key);
  if (!doc || !rows.length) return null;
  const type = (/^[^(]+\(([^()]+)\)/.exec(p.doc_name) || [])[1] || '';
  const d8 = String(doc.enf_date || '').replace(/\D/g, '');
  const date = d8.length === 8 ? `${Number(d8.slice(0, 4))}.${Number(d8.slice(4, 6))}.${Number(d8.slice(6, 8))}.` : String(doc.enf_date || '');
  const label = `${date} 시행 예정 · ${[type, /^\d/.test(String(doc.law_no || '')) ? '제' + doc.law_no + '호' : String(doc.law_no || '')].filter(Boolean).join(' ')}`;
  const named = rows.find((c) => /\(/.test(c.article_no || '')) || rows[0];
  return { doc_name: p.doc_name, article_no: named.article_no || p.key, ids: rows.map((c) => c.id), text: CiteVerify.mergeChunkTexts(rows.map((c) => c.content || '')), label };
}
// 최근 법령·고시 개정·입법예고 동향(RPC law_track_recent, 법령별 최신 1건 → 입법예고 전부 + 시행예정 + 최근 180일, 25행) — 대시보드와 같은 문구.
// 질문과 무관한 일반 목록이라 참조 자료 뒤쪽(뉴스 뒤·국회 동향 앞)에 둔다. 조문 인용은 지식베이스 원문 우선(문구 안에 적혀 있다).
type LawTrackRow = { law_type?: string; ann_type?: string; law_nm?: string; enf_dt?: string; public_dt?: string; summary?: string };
async function fetchLawTrackContext(sb: SupabaseClient, meta?: SearchMeta): Promise<string> {
  try {
    const r = await metaRpc(sb, meta, 'law_track_recent', { p_days: 180, p_limit: 25 });
    const items = ((r && !r.error) ? (r.data as LawTrackRow[]) : null) || [];
    if (!items.length) return '';
    const dg = (v: unknown) => String(v || '').replace(/\D/g, '');
    const fmt = (v: unknown) => { const d = dg(v); return d.length === 8 ? d.slice(0, 4) + '.' + d.slice(4, 6) + '.' + d.slice(6) : '—'; };
    const lines = items.map((x) => {
      const typ = x.law_type === 'lsAnc' ? '입법예고' : (x.ann_type || '개정');
      const dates = x.law_type === 'lsAnc' ? ('의견마감 ' + fmt(x.enf_dt)) : ('공포 ' + fmt(x.public_dt) + ', 시행 ' + fmt(x.enf_dt));
      const sm = (x.summary || '').trim();
      return '• [' + typ + '] ' + (x.law_nm || '') + ' (' + dates + ')' + (sm ? ': ' + sm : '');
    });
    return '\n\n---\n\n[최근 행정부 법령·고시 개정·입법예고 동향]\n' +
      '(최근 추적된 변경/입법예고 요약. 정확한 조문 인용은 지식베이스 법령 원문을 우선하세요.)\n' + lines.join('\n');
  } catch (e) { console.warn('법령동향 컨텍스트 조회 실패(건너뜀):', e); return ''; }
}

// ── 뉴스 컨텍스트 (app.js fetchRecentNewsContext 이식) ──
// 조문만 보면 "휴지·폐지 절차는 이렇다"에서 끝난다. "3G 종료" 질문의 답 절반은
// 정부가 이용자 보호로 신중하고 IoT 회선이 변수라는 최신 동향이고, 그건 news_feed에 있다.
// 키워드 추출은 법령용(extractKeywords)과 분리 — 법령 불용어를 쓰면 '통신사·영향' 같은
// 저변별력 단어가 살아남아 엉뚱한 기사를 끌어온다(app.js와 동일 원칙).
const extractNewsKeywords: (text: string) => string[] = RagCore.extractNewsKeywords;   // 뉴스 전용 키워드(법령용과 분리) — rag_core.js

const NEWS_NOT_TEAM = 'origin.is.null,origin.neq.team';   // news_feed.origin이 'team'이 아닌 행(neq 혼자는 null 행을 떨어뜨린다, #342)
interface NewsRow { title: string; source?: string; published_at?: string; content?: string; event?: string | null }
// 채점·같은 사건 빼기·최소 관련도(#309) — app.js fetchRecentNewsContext와 같은 함수(rag_core.js 한 곳)
const rankNewsCandidates: (kws: string[], rows: NewsRow[]) => { picked: NewsRow[]; words: string[]; rare: string | null } = RagCore.rankNewsCandidates;

async function buildNewsContext(sb: SupabaseClient, query: string, meta?: SearchMeta): Promise<{ text: string; sources: string[] }> {
  try {
    const cutoff = new Date(Date.now() - 60 * 86400 * 1000).toISOString().slice(0, 10);   // 최근 60일
    // 팀 전용 기사(origin='team', #342)는 그 팀 텔레그램에만 — service_role이라 RLS가 안 거르므로 여기서 뺀다(or 두 개 = AND)
    const listP = sb.from('news_feed').select('title, source, published_at')
      .or('published_at.gte.' + cutoff + ',locked.eq.true').or(NEWS_NOT_TEAM)
      .not('title', 'ilike', '[업데이트]%')
      .order('published_at', { ascending: false }).limit(30)
      .then((r) => (r.data || []) as NewsRow[]).catch(() => [] as NewsRow[]);

    // 질문 키워드로 관련 기사 선별 — 조회는 낱말별 제목·본문 최신 10건, 고르기는 rankNewsCandidates(#309).
    // 최신순 상위 N건으로 뽑으면 특정 이슈가 폭주한 날 무관한 기사가 자리를 다 차지한다(배경역사 #35).
    // 「낱말별 최신 10건 목록에 들었나」로 점수를 매기지도 말 것 — 흔한 낱말이 그 주 폭주 기사의 가산점이 된다(#309).
    const kws = extractNewsKeywords(query);
    const qs: Promise<NewsRow[]>[] = [];
    for (const kw of kws) {
      const esc = kw.replace(/[%_,]/g, ' ').trim();
      if (esc.length < 2) continue;
      const t0n = performance.now();
      const note = (fn: string, r: RpcResult) => { if (meta) meta.push({ fn, ms: Math.round(performance.now() - t0n), rows: Array.isArray(r?.data) ? (r!.data as unknown[]).length : null, error: r?.error ? (r.error.code || r.error.message || 'error') : null }); };
      qs.push(sb.from('news_feed').select('title, source, published_at, content, event')
        .or('published_at.gte.' + cutoff + ',locked.eq.true').or(NEWS_NOT_TEAM)
        .ilike('title', '%' + esc + '%').order('published_at', { ascending: false }).limit(10)
        .then((r) => { note('news_title_ilike', r); return (r.data || []) as NewsRow[]; }).catch(() => [] as NewsRow[]));
      qs.push(sb.from('news_feed').select('title, source, published_at, content, event')
        .or('published_at.gte.' + cutoff + ',locked.eq.true').or(NEWS_NOT_TEAM)
        .ilike('content', '%' + esc + '%').not('content', 'is', null)
        .order('published_at', { ascending: false }).limit(10)
        .then((r) => { note('news_content_ilike', r); return (r.data || []) as NewsRow[]; }).catch(() => [] as NewsRow[]));
    }
    // 관련 기사가 없으면 비운다(아무 기사나 채우지 않음) — 최근 제목 30건 목록은 그대로
    const body = rankNewsCandidates(kws, (await Promise.all(qs)).flat()).picked;

    const titles = await listP;
    const lines: string[] = [];
    if (body.length) {
      lines.push('[질문 관련 최신 기사]');
      // 1위는 거의 전문, 2·3위는 요지만 — 일괄로 짧게 자르면 기사 후반의 최신 상황이 날아간다(#35)
      body.forEach((n, i) => {
        const lim = i === 0 ? 1800 : 700;
        const full = n.content || '';
        lines.push('■ [' + String(n.published_at || '').slice(0, 10) + '] ' + n.title + ' (' + (n.source || '') + ')');
        if (full) lines.push('  → ' + full.slice(0, lim).trim() + (full.length > lim ? '...' : ''));
      });
    }
    if (titles.length) {
      lines.push('\n[최근 수집 뉴스 동향]');
      for (const n of titles) {
        lines.push('  · [' + String(n.published_at || '').slice(0, 10) + '] ' + n.title + ' (' + (n.source || '') + ')');
      }
    }
    if (!lines.length) return { text: '', sources: [] };

    return {
      text: '\n\n---\n\n[수집 뉴스 — 최신 정책 동향]\n' +
        '아래는 이 시스템이 수집한 실제 기사입니다. 정책 추진 단계·정부 입장·수치는 법령 조문이 아니라 ' +
        '이 기사들을 근거로 답하세요. 조문은 "제도가 어떻게 되어 있는지", 기사는 "지금 어떻게 돌아가는지"입니다.\n\n' +
        lines.join('\n'),
      // 본문 발췌로 실제 반영된 기사만 출처로 남긴다(제목 목록 30건은 근거가 아님 — 거짓 표기 방지)
      sources: body.map((n) => '[뉴스] ' + n.title + ' (' + (n.source || '출처미상') + ', ' + String(n.published_at || '').slice(0, 10) + ')'),
    };
  } catch (e) { console.warn('뉴스 컨텍스트 실패(건너뜀):', e); return { text: '', sources: [] }; }
}

// ── 국회 동향 컨텍스트 (app.js fetchAssemblyTrendContext 이식 — 대시보드와 동일 규칙 유지) ──
//
// 조문·기사가 '근거' 층이라면 이건 '배경' 층이다. 운영자 요구는 "국회에서 이런 논의도
// 진행되고 있다" 정도의 참고 정보이므로, 컨텍스트 맨 뒤에 소량만 붙이고 프롬프트에서
// 확정 법령처럼 서술하지 못하게 막는다(app_config.system_prompt [국회 동향 활용 원칙]).
//
// 비용 0 — 질의 임베딩을 추가로 만들지 않는다. assembly_speeches(~1.1천건)·assembly_bills(~230건)는
// 규모가 작고 summary가 정제돼 있어 ilike만으로 상위 적중이 나온다(실측). 점수 규칙 3가지는
// app.js 주석 참조(topic 태그 역방향 +3 / 희소 topic 앵커 / 법안 strong→fallback).
const ASM_RARE_MAX: number = RagCore.ASM_RARE_MAX;   // 국회 발언 희소어 상한 — rag_core.js

interface SpeechRow {
  speaker?: string; position?: string; meeting_date?: string;
  agenda?: string; topic?: string; summary?: string;
}
interface BillRow {
  bill_name?: string; proposer?: string; committee?: string; proc_result?: string;
  propose_dt?: string | null; summary?: string; notice_end_dt?: string | null;
}

async function buildAssemblyTrendContext(sb: SupabaseClient, query: string): Promise<string> {
  try {
    const kws = extractNewsKeywords(query).slice(0, 5)
      .map((k) => String(k).replace(/[%_,.*()]/g, ' ').trim())
      .filter((k) => k.length >= 2);
    if (!kws.length) return '';
    const qLower = query.toLowerCase();

    const spRes = await Promise.all(kws.map((k) =>
      sb.from('assembly_speeches')
        .select('speaker,position,meeting_date,agenda,topic,summary', { count: 'exact' })
        .or('topic.ilike.*' + k + '*,agenda.ilike.*' + k + '*,summary.ilike.*' + k + '*')
        .order('meeting_date', { ascending: false }).limit(25)
        .then((r) => ({ kw: k, rows: (r.data || []) as SpeechRow[], total: r.count || 0 }))
        .catch(() => ({ kw: k, rows: [] as SpeechRow[], total: 0 }))));
    const blRes = await Promise.all(kws.map((k) =>
      sb.from('assembly_bills')
        .select('bill_name,proposer,committee,proc_result,propose_dt,summary,notice_end_dt')
        .or('bill_name.ilike.*' + k + '*,summary.ilike.*' + k + '*')
        .order('propose_dt', { ascending: false, nullsFirst: true }).limit(15)
        .then((r) => ({ kw: k, rows: (r.data || []) as BillRow[] }))
        .catch(() => ({ kw: k, rows: [] as BillRow[] }))));

    const rare: Record<string, number> = {};
    for (const r of spRes) rare[r.kw] = r.total;

    const spMap = new Map<string, SpeechRow>();
    for (const r of spRes) for (const s of r.rows) {
      const key = (s.meeting_date || '') + '|' + (s.speaker || '') + '|' + String(s.summary || '').slice(0, 40);
      if (!spMap.has(key)) spMap.set(key, s);
    }
    const speeches = [...spMap.values()].map((s) => {
      // ilike는 대소문자 무시라 JS 재검증도 소문자로 맞춘다('AI' 질의가 0점이 되는 것 방지)
      const topic = String(s.topic || '').toLowerCase();
      const agenda = String(s.agenda || '').toLowerCase();
      const sm = String(s.summary || '').toLowerCase();
      let score = 0, mk = 0, anchor = false;
      for (const k of kws) {
        const lk = k.toLowerCase();
        const inT = topic.includes(lk), inA = agenda.includes(lk), inS = sm.includes(lk);
        if (!inT && !inA && !inS) continue;
        mk++;
        score += inT ? 3 : (inA ? 2 : 1);
        if (inT && rare[k] && rare[k] <= ASM_RARE_MAX) anchor = true;
      }
      if (topic.split(',').some((t) => t.trim().length >= 2 && qLower.includes(t.trim()))) score += 3;
      return { row: s, score, ok: (mk >= 2 || anchor) && score >= 4 };
    }).filter((x) => x.ok)
      .sort((a, b) => b.score !== a.score ? b.score - a.score
        : String(b.row.meeting_date || '').localeCompare(String(a.row.meeting_date || '')))
      .slice(0, 4);

    const blMap = new Map<string, BillRow>();
    for (const r of blRes) for (const b of r.rows) {
      const key = (b.bill_name || '') + '|' + (b.proposer || '') + '|' + (b.propose_dt || '');
      if (!blMap.has(key)) blMap.set(key, b);
    }
    const today = new Date().toISOString().slice(0, 10);
    const bills = [...blMap.values()].map((b) => {
      const name = String(b.bill_name || '').toLowerCase();
      const sm = String(b.summary || '').toLowerCase();
      let score = 0, mk = 0;
      for (const k of kws) {
        const lk = k.toLowerCase();
        const inN = name.includes(lk), inS = sm.includes(lk);
        if (!inN && !inS) continue;
        mk++;
        score += inN ? 3 : 1;
      }
      // 의견등록 열린 건은 순위 가점만 — 통과 기준에 넣으면 무관 법안이 마감일만으로 올라온다
      return { row: b, score, mk, open: !!(b.notice_end_dt && b.notice_end_dt >= today) };
    });
    const strongB = bills.filter((x) => x.score >= 3);
    const pickB = (strongB.length ? strongB : bills.filter((x) => x.mk >= 2))
      .sort((a, b) => {
        const sa = a.score + (a.open ? 2 : 0), sbv = b.score + (b.open ? 2 : 0);
        if (sbv !== sa) return sbv - sa;
        return String(b.row.propose_dt || '9999').localeCompare(String(a.row.propose_dt || '9999'));
      }).slice(0, strongB.length ? 3 : 2);

    if (!speeches.length && !pickB.length) return '';

    const lines: string[] = [];
    if (speeches.length) {
      lines.push('▸ 과방위 회의 발언');
      for (const x of speeches) {
        const s = x.row;
        lines.push('  · [' + String(s.meeting_date || '').slice(0, 10) + '] ' + (s.speaker || '') +
          (s.position ? '(' + s.position + ')' : '') + ': ' +
          String(s.summary || '').replace(/\s+/g, ' ').trim().slice(0, 220) +
          (s.agenda ? ' [안건: ' + String(s.agenda).replace(/\s+/g, ' ').trim().slice(0, 40) + ']' : ''));
      }
    }
    if (pickB.length) {
      lines.push('▸ 관련 국회 법안');
      for (const x of pickB) {
        const b = x.row;
        const meta = [b.proposer, b.propose_dt ? '발의 ' + b.propose_dt : '', b.proc_result]
          .filter(Boolean).join(' / ');
        lines.push('  · ' + (b.bill_name || '') + (meta ? ' (' + meta + ')' : '') +
          (b.summary ? ': ' + String(b.summary).replace(/\s+/g, ' ').trim().slice(0, 200) : '') +
          (x.open ? '\n    ※ 국회 입법예고 의견등록 가능 — 마감 ' + b.notice_end_dt : ''));
      }
    }
    return '\n\n---\n\n[국회 동향 — 참고용 배경]\n' +
      '아래는 과방위 회의록(발언 요지)과 국회 법안 DB에서 이번 질문과 관련돼 보이는 항목을 추린 것입니다.\n' +
      '확정된 법령 내용이 아니라 "국회에서 이런 논의가 진행되고 있다"는 참고 배경입니다. ' +
      '답변의 근거는 위 조문·법령요약·기사를 우선하고, 이 블록은 필요할 때만 답변 말미에 짧게 덧붙이세요.\n\n' +
      lines.join('\n');
  } catch (e) { console.warn('국회 동향 컨텍스트 실패(건너뜀):', e); return ''; }
}

// sources = 검색돼 프롬프트에 들어간 **내부 자료 목록**(전부 답변에 반영됐다는 뜻이 아님).
// webSources = 모델이 본문에 실제 인용한 웹 문서(citations 기반) — 이쪽이 "진짜 근거"다.
// 표기할 때 두 목록의 성격 차이를 뭉개지 말 것 (2026-08-03 "참고가 전부 법령" 사고).
// chunkIds = 프롬프트에 들어간 청크의 document_chunks.id. 만족도 👎를 받았을 때
// "그때 무엇을 근거로 답했나"를 되짚으려면 문서명(sources)만으로는 부족하다 — 같은 법령에서
// 어느 조문이 걸렸는지가 검색 품질의 실제 단서다.
export interface AdvisoryResult { answer: string; sources: string[]; webSources: WebRef[]; chunkIds: number[]; verdicts: unknown[]; searchMeta: SearchMeta }

// ── 자문 실행 (진입점) ──
// 자문 컨텍스트(검색·보강 단계)의 산출물 — answerAdvisory가 이걸로 프롬프트를 조립한다.
export interface AdvisoryContext {
  chunks: Chunk[]; extra: LawHit[]; addedIds: number[];
  annex: { text: string; sources: string[]; ids?: string[] }; citing: { text: string; chunks: Chunk[]; ids: number[] };
  kb: KbRow[]; news: { text: string; sources: string[] }; asm: string; lawContext: string; systemVariable: string;
  pending: string; lawTrack: string;   // 시행예정 개정본·법령 개정 동향(#303) — 대시보드에만 있던 두 구역의 이식
  pendingNew: PendingNew;   // 시행 전 제정 법령(#311) — 현행판 없는 새 법령의 원문
  yak: YakSection;   // 사업자 이용약관 구역(#312-보론2, (D)) — 질문 원문에 약관 낱말이 있을 때만
  topic: TopicCtx; topicSel: TopicSel;   // 관련 법령 체계(관계도 주제, #329) — 구역 글·고른 주제
  searchMeta: SearchMeta;   // 검색 갈래별 기록(#203)
  spill: Chunk[]; addOns: AddOns;   // 자문 빠뜨림 1차 덧붙이기(#283) — 상한 구제분(조문 정밀검색 구역 끝)·위임/같은 고시 구역
  // 자문 품질 1차 묶음(#339, 꺼 두면 plan null·branch []·scout 빈 구역·checklist '') — 질문 분석·갈래 칸·정찰 구역(RagCore.packScout 꼴)·체크리스트 글
  plan: Plan | null; branch: Chunk[];
  scout: { text: string; chars: number; ids: number[]; chunks: Chunk[]; items: { rid: string | null; kind: string; fam: string; key: string }[]; annexSources: string[]; [k: string]: unknown };
  checklist: string;
  annexWhole: AnnexWhole | null;   // 통째로 실은 별표(ANNEX_OPTS.whole, 꺼 두면 null) — 인용 대조에도 넣는다
}

// ── 자문 컨텍스트 조립(검색·보강 단계) — answerAdvisory에서 분리(#201, 2026-09-24 B-2).
//    Sonnet 호출 없이 검색·통째 보강·역참조·별표·요약·뉴스 조각만 만든다. 회귀 하네스
//    (tests/rag_regress_deno.ts)가 testHooks로 확장어·임베딩을 고정해 API 0회로 돌리고 단계별 청크 id를 대조한다.
//    조립 순서·내용은 answerAdvisory 안에 있던 그대로 — 여기서 순서를 바꾸면 app.js buildAdvisoryContext도 같이.
export async function buildAdvisoryContext(sb: SupabaseClient, question: string): Promise<AdvisoryContext> {
  const apiKey = env('ANTHROPIC_API_KEY');
  const meta: SearchMeta = [];   // 검색 갈래별 기록 시작(#203)
  // 자문 품질 1차 묶음(#339, 꺼 둠 — RagCore.PLAN_OPTS.on) — 질문 분석(Haiku 5.5, ≤25초)을 다른 갈래와 함께 띄운다. 꺼져 있으면 호출·search_meta 행 없음(종전과 바이트 같다).
  // 규칙·문구·상한은 rag_core.js, app.js buildAdvisoryContext와 같은 자리 — 한쪽만 고치지 말 것.
  const ctxT0 = performance.now();
  const PO = RagCore.PLAN_OPTS || { on: false };
  const planOn = !!PO.on;
  const planT0 = performance.now();
  const planP: Promise<Plan | null> = planOn
    ? runPlan(sb, question).catch(() => null).then((p) => { meta.push(RagCore.planMeta(p, Math.round(performance.now() - planT0), null)); return p; })
    : Promise.resolve(null);

  // 6갈래를 동시에: 조문 RAG / 법령요약 / 조문 정밀검색(키워드) / 조문 의미검색 / 뉴스 동향 / 국회 동향(참고 배경)
  const kbP = searchKbSummaries(sb, question, meta);
  const newsP = buildNewsContext(sb, question, meta);
  // Haiku 확장은 질문당 한 번 — 조문 RAG(searchChunks)와 조문 정밀검색(searchLawArticles)이 같은 확장어를 쓴다(장동선 판정 §4-3 C2-a, 2026-10-15).
  // 종전엔 두 갈래가 각자 불러 같은 질문에 다른 확장어를 받았다(대시보드 _expandCache·회귀 하네스는 이미 1회). 키 없으면 확장 없이(페일소프트).
  const expandP: Promise<string[]> = apiKey ? expandQueryKeywords(apiKey, question, sb) : Promise.resolve([]);
  // 질문 끝 요청어(「…가이드라인 확인」의 「확인」)는 두 검색의 낱말 자리에서만 뗀다(#330, rag_core.js stripRequestTail) — 그 밖은 질문 원문.
  // search_meta에는 뗀 때만 한 줄(tail). app.js buildAdvisoryContext와 동일 유지.
  const reqCut: { text: string; tail: string } = RagCore.stripRequestTail(question);
  if (reqCut.tail) meta.push({ fn: 'req_tail', ms: 0, rows: null, error: null, tail: reqCut.tail });
  // 요금·할인 대응(#334)이 발동한 때만 한 줄 — 낱말 자리 글(reqCut.text)로 계산, 집계용(검색 결과 무영향). app.js와 동일 유지.
  const tariffRow = RagCore.tariffMeta(reqCut.text);
  if (tariffRow) meta.push(tariffRow);
  const lawP = searchLawArticles(sb, question, 5, meta, expandP, reqCut.text);
  // 조문 **의미** 검색 (#89) — /law에는 있는데 자문에만 없던 갈래. 어휘가 어긋나면 키워드는 못 넘는다.
  // 실측(자문 경로): 「기지국 개설 허가 절차」의 키워드 5개는 해상무선통신망 제12조·전파관리 세칙
  // 제27조(민원)로 새고 정답인 전파법 21조(무선국 개설허가 등의 절차)를 못 찾았다. 「주파수 재할당
  // 대가 산정 기준」은 전파법 10·11·12·13·15조가 연번으로 자리를 채워 정작 「대가 산정」 조문
  // (세부사항 9조·시행령 14조·법 16조)이 하나도 없었다. 이 갈래가 셋 다 찾아온다.
  const lawSemP = getQueryEmbedding(expandQueryForSemantic(question)).then((emb) => emb
    ? metaRpc(sb, meta, 'match_law_articles_semantic', { query_embedding: emb, match_threshold: 0.0, match_count: 8, only_current: true })
        .then((r) => (r?.data || []) as Chunk[])
    : [] as Chunk[]).catch(() => [] as Chunk[]);
  const asmP = buildAssemblyTrendContext(sb, question);
  const lawTrackP = fetchLawTrackContext(sb, meta);   // 최근 법령 개정·입법예고 동향(#303 — 대시보드에만 있던 구역, 질문과 무관해 맨 먼저 띄운다)
  // 현행판 없는 시행 전 제정 법령 목록(#311) — 지목 조문 이름 맞추기(#311-보론)와 시행 전 제정 법령 구역이 나눠 쓴다(조회 1번).
  const pnDocsP = fetchPendingNewDocs(sb);
  pnDocsP.catch(() => {});   // 거부는 아래 두 소비자가 각자 처리 — 처리기 없는 거부로 남지 않게
  // 번호로 지목한 조문 직접 인출(#245) — 「전파법 제16조」를 이름과 번호로 바로 가져온다(검색 순위와 무관). 규칙은 rag_core.js.
  // search_meta에는 질문에 조 언급이 있을 때만 남긴다(rows 0 = 이름을 못 맞췄거나 그 조문이 KB에 없음, pending = 시행 전 제정 법령으로 맞춘 언급 수 — 아래 구역 몫).
  // 시행 전 제정 법령으로 맞춘 언급(#311-보론)은 여기서 조문을 가져오지 않는다 — 현행 조문 구역(조문 정밀검색)에 섞이지 않게 아래 구역이 싣는다.
  const namedT0 = performance.now(), namedRefs = RagCore.namedArticleRefs(question).length;
  const namedP: Promise<Chunk[]> = RagCore.fetchNamedArticles(question, (k: string) => fetchArticleKeyRows(sb, k), (d: string, k: string) => fetchArticleChunks(sb, d, k), pendingNamedOpts(sb, pnDocsP))
    .then((rows: Chunk[] & { pendingNamed?: unknown[] }) => {
      const pn = (rows.pendingNamed || []).length;
      if (namedRefs) meta.push({ fn: 'named_articles', ms: Math.round(performance.now() - namedT0), rows: rows.length, error: null, ...(pn ? { pending: pn } : {}) });
      return rows;
    })
    .catch((e: unknown) => { meta.push({ fn: 'named_articles', ms: Math.round(performance.now() - namedT0), rows: null, error: String((e as Error)?.message || e) }); return [] as Chunk[]; });
  // 질문이 지목한 별표(#335) — 「전기통신사업법 시행령 별표 5」를 별표 동반(buildAnnexContext) 첫 자리에. 별표 언급이 없으면 DB 왕복 0·search_meta 행 없음
  // (rows = 고른 별표 수 — 0이면 이름을 못 맞췄거나 그 번호 별표가 없음). 규칙은 rag_core.js, app.js와 동일 유지.
  const annexAskT0 = performance.now(), annexAskRefs = RagCore.namedAnnexRefs(question).length;
  const annexAskedP: Promise<{ doc_name: string; no: string }[]> = RagCore.fetchNamedAnnexes(question, (no: string) => fetchAnnexNoRows(sb, no))
    .then((rows: { doc_name: string; no: string }[]) => {
      if (annexAskRefs) meta.push({ fn: 'named_annex', ms: Math.round(performance.now() - annexAskT0), rows: rows.length, error: null });
      return rows;
    })
    .catch((e: unknown) => { meta.push({ fn: 'named_annex', ms: Math.round(performance.now() - annexAskT0), rows: null, error: String((e as Error)?.message || e) }); return []; });
  // 시행 전 제정 법령(#311) — 현행판 없는 새 법령은 검색 RPC가 못 본다. 관련 판정에 같은 요청의 법령요약 검색(kbP)과 지목 조문(namedP의 pendingNamed,
  // #311-보론 G0)을 쓰고, 다른 갈래와 독립이라 기다리지 않는다. search_meta에는 그런 법령이 있을 때만 남긴다(rows = 실은 조 수, gate = named·kb·sim, docs = 후보 문서 수).
  const pnT0 = performance.now();
  const pendingNewP: Promise<PendingNew> = RagCore.fetchPendingNew({
    pendingNewDocs: () => pnDocsP,
    docRows: (d: string, n: number) => fetchPendingNewRows(sb, question, d, n),
    named: () => namedP,
  }, kbP, kstToday()).then((r: PendingNew) => {
    if (r.docs) meta.push({ fn: 'pending_new', ms: Math.round(performance.now() - pnT0), rows: r.laws.reduce((a, x) => a + x.articles, 0), error: null, gate: r.gate, docs: r.docs });
    return r;
  }).catch((e: unknown) => {
    meta.push({ fn: 'pending_new', ms: Math.round(performance.now() - pnT0), rows: null, error: String((e as Error)?.message || e) });
    return EMPTY_PENDING_NEW;
  });
  // 사업자 이용약관 구역(#312-보론2, (D)) — 질문 원문에 약관 낱말이 있을 때만(게이트 mode와 무관) 비공개 약관 문서 안에서 조를 골라 시행 전 제정 법령 구역 바로 뒤에.
  // 다른 갈래와 독립 — 기다리지 않는다. 다른 구역의 입력·restLen에는 넣지 않는다. app.js buildAdvisoryContext와 동일 유지.
  const yakP = startYakSection(sb, question, meta);
  const chunksP = searchChunks(sb, apiKey, question, meta, expandP, reqCut.text);
  // 갈래 칸(#339 1-ⓔ) — 질문 분석의 검색 질의마다 정밀검색 + 하이브리드(확장 없이, search_meta 없이). 본 조문 RAG(trgm 3~9초)가 끝난 뒤 시작한다 — 겹치면
  // 본 검색의 trgm이 statement_timeout(15초)에 걸려 기존 15칸이 바뀔 수 있다(켜도 기존 칸은 그대로라는 전제). 고르기는 기존 근거가 다 모인 뒤(presentP).
  let resolvePresent: (v: Chunk[]) => void = () => {};
  const presentP = new Promise<Chunk[]>((r) => { resolvePresent = r; });
  const branchT0 = performance.now();
  const branchP: Promise<Chunk[]> = (planOn && PO.branch)
    ? Promise.all([planP, chunksP.catch(() => [])]).then(([plan]) => (plan && (plan.queries.length || plan.named.length))
        ? RagCore.fetchBranchSlots(plan, {
            named: (t: string) => RagCore.fetchNamedArticles(t, (k: string) => fetchArticleKeyRows(sb, k), (d: string, k: string) => fetchArticleChunks(sb, d, k)),
            lawSearch: (q: string) => searchLawArticles(sb, q, RagCore.BRANCH_OPTS.precise, undefined, Promise.resolve([]), q),
            hybrid: (q: string) => searchChunks(sb, apiKey, q, undefined, Promise.resolve([]), q),
          }, presentP, { yakPass: RagCore.yakGateWanted(question).pass }) as Promise<Chunk[]>
        : [] as Chunk[]).catch((e: unknown) => { console.warn('갈래 칸 실패(건너뜀):', e); return [] as Chunk[]; })
    : Promise.resolve([] as Chunk[]);
  const chunks = await chunksP;
  // 질문 임베딩 — 별표 조각 동점 가르기(별표 동반·덧붙이기 별표 칸, 장동선 판정 §4-7)에 넘긴다. searchChunks와 같은 (모델, 글)이라 기억에서 나온다(Voyage 추가 0).
  const qEmbP = getQueryEmbedding(question);
  const [kb, news, lawHits, lawSem, asm, named] = [await kbP, await newsP, await lawP, await lawSemP, await asmP, await namedP];

  // 조문 보강 — searchLawArticles(키워드 확장 + 조문 단위 필터)가 찾은 조문 중
  // 위 RAG에 안 들어온 것을 덧붙인다. RAG는 논문·보도자료도 섞여 정작 근거 조문을 놓치는 일이 있다.
  // 번호로 지목한 조문(#245)을 맨 앞에 — RAG에 이미 든 조각은 빼고(같은 조의 나머지 조각은 아래 통째 보강이 한 덩어리로 합친다).
  // 키워드 5 + 의미 5 상한은 그 뒤에 그대로 둔다(지목 조문이 그 칸을 먹지 않게).
  const have = new Set(chunks.map((c) => c.id));
  const namedHits = named.filter((c) => !have.has(c.id)).map((c) => ({ id: c.id, doc_name: c.doc_name, article_no: c.article_no, content: c.content, chunk_index: c.chunk_index, _hits: 0 }) as LawHit);
  namedHits.forEach((h) => have.add(h.id));
  const extra = namedHits.concat(lawHits.filter((h) => !have.has(h.id)));
  // 의미검색분을 뒤에 잇는다. 필터는 /law의 semExtra와 같게 유지 — **조문만**(별표·부칙·서식은
  // 이미 위 RAG가 훑는 대상이고, 별표는 통째로 길어 컨텍스트를 잡아먹는다), 파일 문서 제외.
  const seenArt = new Set(extra.map((h) => h.doc_name + '|' + (h.article_no || '')));
  extra.forEach((h) => have.add(h.id));
  for (const c of yakDropRows(lawSem, question, meta)) {   // 약관 게이트 ⓒ(#312-보론) — 정밀검색 칸 약관 진입 7문항 중 6이 이 갈래(문턱 0)
    if (extra.length >= 10 + namedHits.length) break;     // 키워드 5 + 의미 5 상한(지목 조문은 별도)
    const key = c.doc_name + '|' + (c.article_no || '');
    if (!/^\d+조/.test(c.article_no || '')) continue;      // 조문만
    if (have.has(c.id) || seenArt.has(key)) continue;      // RAG·키워드분과 중복 제거
    if (/\.(pdf|md|docx|hwp)$/i.test(c.doc_name || '')) continue;
    have.add(c.id); seenArt.add(key);
    extra.push({ id: c.id, doc_name: c.doc_name, article_no: c.article_no, content: c.content, _hits: 0 } as LawHit);
  }
  // L1′ 상한 구제(#283) — 문서당 상한(3) 때문에만 상위 15에서 빠진 조문·별표 중 아직 어디에도 없는 것 ADDON_OPTS.spillMax개(2)를
  // 조문 정밀검색 구역 **끝에** 덧붙인다(상위 15·정밀검색 칸은 그대로). 실측: 전파법 시행령 제96조는 키워드 후보 1위인데
  // 같은 시행령의 제95조·별표 27 조각이 3칸을 다 써서 빠졌다. app.js와 동일 유지.
  const spill = RagCore.pickSpill((chunks as Chunk[] & { spill?: Chunk[] }).spill || [], (chunks as Chunk[]).concat(extra as unknown as Chunk[]), RagCore.ADDON_OPTS.spillMax) as Chunk[];
  // 갈래 칸(#339) — 기존 근거(상위 15·정밀검색·지목·상한 구제)가 다 모였으니 고른다. 꺼져 있으면 [].
  resolvePresent((chunks as Chunk[]).concat(extra as unknown as Chunk[], spill));
  const branch = await branchP;
  if (planOn && PO.branch && (await planP)) meta.push({ fn: 'branch', ms: Math.round(performance.now() - branchT0), rows: branch.length, error: null,
    named: branch.filter((b) => (b as Chunk & { _branch?: string })._branch === 'named').length });
  // 인용 조문 통째 보강(#155-1안) — 검색이 조문의 한 조각만 집으면 나머지 조각을 붙여 조문 전체를 준다.
  // 9/10 사고: 제50조는 뒷조각(8호~③)만 들어갔고, 모델은 ②에 적힌 "제1항제5호 및 제5호의2" 문구만 보고
  // 5호·5호의2의 내용을 옛 지식으로 쓰면서 [원문 확인됨]을 붙였다. 정밀검색분(extra)을 앞에 둬 보강 예산이
  // 근거 조문에 먼저 간다. 실패하면 검색 결과 그대로 진행. app.js callClaude와 동일 유지 — 한쪽만 고치지 말 것.
  // 상한 구제분은 **맨 뒤**에 넣는다 — 보강은 순위순으로 예산을 쓰므로 앞의 결과는 그대로이고 남은 예산만 쓴다.
  // 갈래 칸(#339)은 상한 구제 뒤 맨 끝 — 앞 근거가 보강 예산을 먼저 쓰고 갈래 칸은 남은 것만(켜도 기존 근거의 통째 여부는 그대로).
  let extra2: LawHit[] = extra, chunks2: Chunk[] = chunks, spill2: Chunk[] = spill, branch2: Chunk[] = branch, addedIds: number[] = [];
  try {
    const tagged = (extra as unknown as Chunk[]).map((h) => ({ ...h, _src: 'extra' }))
      .concat(chunks.map((c) => ({ ...c, _src: 'rag' })))
      .concat(spill.map((c) => ({ ...c, _src: 'spill' })))
      .concat(branch.map((c) => ({ ...c, _src: 'branch' })));
    const ex = await CiteVerify.expandArticles(tagged, (d: string, k: string) => fetchArticleChunks(sb, d, k), EXPAND_OPTS);
    type Tagged = Chunk & { _src: string };
    extra2 = (ex.chunks as Tagged[]).filter((c) => c._src === 'extra') as unknown as LawHit[];
    chunks2 = (ex.chunks as Tagged[]).filter((c) => c._src === 'rag');
    spill2 = (ex.chunks as Tagged[]).filter((c) => c._src === 'spill');
    branch2 = (ex.chunks as Tagged[]).filter((c) => c._src === 'branch');
    addedIds = ex.addedIds as number[];
    if (ex.expanded) console.log(`[조문 보강] ${ex.expanded}개 조문 통째(조각 +${addedIds.length})`);
  } catch (e) { console.warn('조문 보강 실패(검색 결과 그대로 진행):', e); }
  // 갈래 칸(#339)은 정밀검색 꼬리 뒤·상한 구제 앞(사내 발췌 1-ⓔ) — 분석이 지목한 조문만 머리에 꼬리(RagCore.branchTail, 그 밖엔 '')
  const lawItems = (extra2 as unknown as Chunk[]).concat(branch2, spill2);
  const lawContext = lawItems.length
    ? '\n\n---\n\n[조문 정밀검색 결과 — 질문 의도에 직접 대응하는 조문]\n' +
      '위 RAG 결과에 없더라도 아래 조문이 질문의 핵심 근거일 가능성이 높습니다. 우선 확인하세요:\n\n' +
      lawItems.map((h, i) => `[조문 ${i + 1}] ${h.doc_name}${h.article_no ? ' ' + h.article_no : ''}${RagCore.branchTail(h)}\n${h.content}`).join('\n\n---\n\n')
    : '';
  // 관련 법령 체계(관계도 주제, #329) — 근거 목록 조문(정밀검색·상한 구제·RAG, 통째 보강 뒤)의 (법령군, 제N조)가 엣지 설명에 글자로 든 주제를 고른다.
  // 덧붙이기·역참조·별표와 독립이라 함께 시작하고, 글(있음/미수록 판정)은 다른 구역이 다 모인 뒤 아래에서 만든다. app.js buildAdvisoryContext와 동일 유지.
  const topicOn = !!(RagCore.TOPIC_OPTS && RagCore.TOPIC_OPTS.on);
  const topicT0 = performance.now();
  let topicMs = 0, topicErr: string | null = null;
  const topicsP: Promise<TopicSel> = topicOn
    ? RagCore.fetchTopics({ graph: () => loadTopicGraph(sb) }, { extra: extra2, spill: spill2, rag: chunks2 })
        .then((r: TopicSel) => { topicMs = Math.round(performance.now() - topicT0); return r; })
        .catch((e: unknown) => { console.warn('관계도 주제 구역 실패(건너뜀):', e); topicMs = Math.round(performance.now() - topicT0); topicErr = String((e as Error)?.message || e); return EMPTY_TOPIC_SEL; })
    : Promise.resolve(EMPTY_TOPIC_SEL);

  // L7 위임 따라가기 + L3′ 공통 인용 + L4 같은 고시 이웃 조 + 덧붙인 조문의 별표 1칸(#283, 2차 #283-보론2 — 설계 local_docs/자문누락_설계_261005.md,
  // 재검토 local_docs/자문누락_1차_재검토_261006.md) — 위 조문과 위임 표로 한 걸음 이어진 하위·상위 조문, 위 조문 둘 이상이 번호로 가리킨
  // 같은 법령의 조, 같은 고시에 조가 2개 이상 실렸으면 그 고시의 나머지 조, 그 조문들이 가리킨 별표. 규칙·문구·상한은 rag_core.js fetchAddOns 한 곳.
  // 역참조·별표와 독립이라 **동시에** 시작한다. 역참조·제재 칸의 입력에는 넣지 않는다(사슬이 한 걸음 더 불어난다, 설계 H5).
  // search_meta의 addons 행은 전체 상한을 적용한 뒤 남긴다(rows = 남은 항목, trimmed = 덜어 낸 개수).
  const addT0 = performance.now();
  let addMs = 0, addErr: string | null = null;
  // 별표 통째 싣기(ANNEX_OPTS.whole, 켬 — 12-11 운영자 결정) — 켜면 순서가 하나 는다: 별표 동반 2칸이 정해짐(annexUnitsP로 덧붙이기에 먼저 알림) → 덧붙이기 완성 →
  // RagCore.fetchAnnexWhole이 통째 별표를 고름 → 별표 구역 조립. 꺼 두면 아래 annexP·addOnsP는 종전과 같다(훅 없음). app.js와 동일 유지.
  const wholeOn = !!(RagCore.ANNEX_OPTS && RagCore.ANNEX_OPTS.whole);
  const annexWholeSel: { whole: AnnexWhole | null; addOns: AddOns | null } = { whole: null, addOns: null };
  let annexUnitsReady: (keys: string[]) => void = () => {};
  const annexUnitsP = new Promise<string[]>((res) => { annexUnitsReady = res; });
  // 갈래 칸(#339)은 씨앗 맨 뒤(branch — rag_core.js fetchAddOns). 위임 표 행은 정찰 색인 ④(덧붙이기 칸 밖으로 남은 행)가 다시 쓰므로 받아 둔다.
  let delegRowsSeen: DelegRow[] = [];
  const addOnsP: Promise<AddOns> = RagCore.fetchAddOns({ extra: extra2, spill: spill2, rag: chunks2, branch: branch2 }, {
    delegations: (f: string[], k: string[]) => fetchDelegations(sb, f, k, meta).then((r) => { delegRowsSeen = delegRowsSeen.concat(r); return r; }),
    familyDocs: (f: string[]) => fetchFamilyDocs(sb, f),
    familyArticle: (f: string, k: string, d?: string | null) => fetchFamilyArticle(sb, f, k, d),
    docArticles: (d: string) => fetchDocArticles(sb, d),
    annexRows: (d: string, no: string) => fetchAnnexRows(sb, d, no, qEmbP, meta),
    addendaRows: (docs: string[]) => fetchAddendaRows(sb, docs),   // L8 경과조치(#290) — 질문에 시점·전환 낱말이 있을 때만 불린다
    citers: (d: string, k: string) => fetchCitingChunks(sb, d, k),   // 집행 조문 칸(#337) — 자문 경로만(/law에는 넘기지 않는다, D7)
  // baseAnnex(2026-12-08) = 별표 동반 2칸에 실제로 실린 별표(아래 annexP의 units) — 덧붙이기 별표 칸이 그 별표를 다시 고르지 않게. annexP는 아래에서
  // 만들어지므로 함수로 넘긴다(fetchAddOns가 이 함수를 부르는 것은 이 동기 구간이 끝난 뒤라 그때는 annexP가 있다 — 실패하면 종전 어림). app.js와 동일 유지.
  }, { question, baseAnnex: () => wholeOn ? annexUnitsP : annexP.then((a) => a.units) }).then((r: AddOns) => { addMs = Math.round(performance.now() - addT0); return r; })
    .catch((e: unknown) => { console.warn('위임·같은 고시 덧붙이기 실패(건너뜀):', e); addMs = Math.round(performance.now() - addT0); addErr = String((e as Error)?.message || e); return EMPTY_ADDONS; });

  // 별표 동반 인출(#90) — 조문이 「별표 N에 따른다」고 넘긴 그 표를 함께 싣는다.
  // 입력은 RAG + 조문 정밀검색분. RAG만 넘기면 조문 섹션에만 있는 조문(예: 전파법 시행령
  // 제14조 「별표 3에 따라 산정한다」)의 인용을 놓친다. chunks를 앞에 둬야 상한 2개가
  // 상위 RAG 조문에 먼저 돌아간다. app.js 호출부와 동일 유지 — 한쪽만 고치지 말 것.
  // 별표와 역참조는 둘 다 '보강이 끝난 chunks2·extra2'만 읽고 서로 독립이라 **동시에 시작**한다(B-2, #201).
  // 종전에는 한 건씩 await라 각각의 DB 왕복이 줄줄이 더해졌다. 프롬프트 조립 순서는 아래에서 그대로 고정. app.js와 동일 유지.
  // 덧붙인 조문(상한 구제·위임·공통 인용)의 별표는 여기 넣지 않는다 — 덧붙이기 구역의 따로 1칸(예산 안, rag_core.js fetchAddOns)이다(#283-보론2).
  // 1차(#283)는 이 입력 끝에 이어 종전 2칸의 빈자리를 예산 밖으로 채웠고(문항별 최대 +9.8K자), 위임 조회가 끝나야 별표가 시작됐다.
  // 질문이 지목한 별표(#335, annexAskedP)는 상한 2칸의 첫 자리에 — 근거 조문이 그 별표를 인용하지 않아도 싣는다.
  // 갈래 칸(#339)은 넣지 않는다 — 비어 있던 둘째 칸을 채워 덜 수 없는 구역이 커지고 전체 상한에서 집행 조문이 먼저 덜렸다(11-08 s337 S08, 1,090 → 6,032자). 갈래 칸의 별표는 정찰 색인 ⑤로 닿는다
  const annexP = buildAnnexContext(sb, chunks2.concat(extra2 as unknown as Chunk[]), question, qEmbP, meta, annexAskedP, wholeOn ? async (units: AnnexUnit[]) => {
    annexUnitsReady(units.map((u) => u.doc_name + '|' + u.no));
    try {
      const r = await RagCore.fetchAnnexWhole({ rag: chunks2, extra: extra2, branch: branch2, spill: spill2 }, units, await addOnsP, (d: string, no: string) => fetchAnnexRows(sb, d, no, qEmbP, meta));
      if (r.whole) { annexWholeSel.whole = r.whole; annexWholeSel.addOns = r.addOns; }
      return r.units as AnnexUnit[];
    } catch (e) { console.warn('별표 통째 싣기 실패(건너뜀):', e); return units; }
  } : undefined);
  if (wholeOn) annexP.then(() => annexUnitsReady([]), () => annexUnitsReady([]));   // 별표 동반이 훅까지 못 간 때(근거 없음·조회 실패)도 덧붙이기가 풀리게 — 이미 풀렸으면 아무 일 없다
  // 인용 조문의 시행예정 개정본(#303) — 대시보드 buildPendingContext(ragChunks)와 같은 입력(RAG 상위 15)·같은 규칙. 별표·역참조와 독립이라 함께 시작
  const pendingP = fetchPendingContext(sb, chunks2, meta);

  // 역참조 발췌(#155-보론4) — 검색된 조문을 인용하는 같은 법령의 다른 조문(제재·조사·준용)에서 인용 문장만.
  // 「대리점·판매점 관리」 질문에 제20조(등록취소 사유)·제51조(조사 대상)는 질문 어휘로 검색되지 않지만
  // "제32조의4제5항에 따른 …"처럼 검색된 조문을 가리키므로 이 경로로 닿는다. app.js와 동일 유지.
  // 제재 조문(벌칙·과태료·과징금)은 별도 칸으로 먼저 싣고, 금액이 적힌 항 머리 문장을 찾으려 그 조문 전체를 읽는다(fetchArticle, #230).
  const emptyCiting: { text: string; chunks: Chunk[]; ids: number[]; sanctions?: number } = { text: '', chunks: [], ids: [], sanctions: 0 };
  const citingP: Promise<{ text: string; chunks: Chunk[]; ids: number[]; sanctions?: number }> = Promise.resolve()
    // 갈래 칸(#339)은 넣지 않는다 — 발췌는 상한(8) 안에서 자리를 다시 매겨 맨 뒤에 붙여도 기존 발췌를 밀어냈다(11-08 dev q17)
    .then(() => CiteVerify.buildCitingExcerpts((extra2 as unknown as Chunk[]).concat(chunks2), (d: string, k: string) => fetchCitingChunks(sb, d, k),
      { ...CITING_OPTS, fetchArticle: (d: string, k: string) => fetchArticleChunks(sb, d, k) }))
    .catch((e: unknown) => { console.warn('역참조 발췌 실패(건너뜀):', e); return emptyCiting; });
  const annex = await annexP;
  const citing = await citingP;
  if (citing.chunks.length) console.log(`[역참조 발췌] ${citing.chunks.length}건(제재 ${citing.sanctions || 0})`);
  // 통째 별표(ANNEX_OPTS.whole)가 덧붙이기 별표 칸의 것이면 그 칸을 비운 꼴로 — 별표 구역이 만들어졌을 때만(조립이 실패했으면 종전대로 둔다)
  const annexWhole: AnnexWhole | null = annexWholeSel.whole && annex.text ? annexWholeSel.whole : null;
  const addOnsRaw: AddOns = (annexWhole && annexWholeSel.addOns) || await addOnsP;
  if (annexWhole) meta.push(RagCore.annexWholeMeta(annexWhole));
  // 정찰(#339 1-ⓓ·2-②, 꺼 둠) — 실린 자료(근거·갈래·상한 구제·덧붙이기·역참조)에서 한 걸음 닿는 조의 색인을 만들어 Haiku 5.5가 ≤8개 고르게 하고, 고른 조를
  // 「[정찰로 보탠 조문]」 구역(덧붙이기 바로 뒤)에 싣는다. 역참조·덧붙이기·별표·주제의 입력에는 넣지 않는다(사슬을 한 걸음으로). 띄우기 전 경과가 scoutSkipAfterMs면
  // 건너뛰고, 호출이 scoutMs 안에 안 오거나 실패하면 없이 간다(fail-open). 규칙·문구·상한은 rag_core.js fetchScout, app.js와 같은 자리.
  const plan = await planP;
  let scout = RagCore.SCOUT_EMPTY;
  const scoutT0 = performance.now();
  if (plan && PO.scout) {
    if (scoutT0 - ctxT0 > PO.scoutSkipAfterMs) scout = { ...RagCore.SCOUT_EMPTY, skipped: 'late' };
    else {
      const seeds = (extra2 as unknown as Chunk[]).concat(branch2, chunks2, spill2, addOnsRaw.chunks, citing.chunks.map((c) => ({ ...c, _excerpt: true })));
      const loadedIds = new Set<number>();
      for (const c of (extra2 as unknown as Chunk[]).concat(branch2, chunks2, spill2)) if (typeof c.id === 'number') loadedIds.add(c.id);
      for (const id of addedIds.concat(addOnsRaw.ids)) if (typeof id === 'number') loadedIds.add(id);
      scout = await RagCore.fetchScout({ question, aspects: plan.aspects, seeds, loadedIds, annexLoaded: annex.sources.concat(addOnsRaw.annexSources || []), delegRows: delegRowsSeen }, {
        outline: (d: string) => fetchDocOutline(sb, d),
        familyDocs: (f: string[]) => fetchFamilyDocs(sb, f),
        familyArticle: (f: string, k: string, d?: string | null) => fetchFamilyArticle(sb, f, k, d),
        annexRows: (d: string, no: string) => fetchAnnexRows(sb, d, no, qEmbP),
        named: (t: string) => RagCore.fetchNamedArticles(t, (k: string) => fetchArticleKeyRows(sb, k), (d: string, k: string) => fetchArticleChunks(sb, d, k)),
        call: (req: Record<string, unknown>) => testHooks.scout ? testHooks.scout(req, question)
          : callPlanTool(sb, req, 'rag.ts:scout', PO.scoutMs, RagCore.SCOUT_TOOL.name),
      }).catch((e: unknown) => { console.warn('정찰 실패(건너뜀):', e); return { ...RagCore.SCOUT_EMPTY, error: String((e as Error)?.message || e) }; });
    }
  }
  // 참조 자료 전체가 상한(ADDON_OPTS.maxTotalChars ≈ 48K 토큰)을 넘으면 덧붙인 것만 덜어 낸다(#283) — 나머지 구역은 그대로
  // 정찰 구역(#339)은 덧붙이기를 먼저 덜고(그 글자를 「나머지」에 더해 넘긴다) 그래도 넘치면 고른 역순으로 덜어 낸다 — 없으면 종전과 같다.
  const restLen = buildRagContext(chunks2).length + lawContext.length + citing.text.length + annex.text.length + buildKbContext(kb).length + news.text.length + asm.length
    + (testHooks.restPad || 0);
  const addOns: AddOns = RagCore.trimAddOns(addOnsRaw, restLen + (scout.chars || 0));
  if (scout.chars) scout = RagCore.trimScout(scout, RagCore.ADDON_OPTS.maxTotalChars - restLen - addOns.text.length);
  if (plan && PO.scout) meta.push(RagCore.scoutMeta(scout, Math.round(performance.now() - scoutT0)));
  // addendum = L8 경과조치 칸에 실린 부칙 조 수(#290 — 배포 뒤 발동 건수를 세는 근거, 전체 상한으로 덜어 낸 뒤)
  meta.push({ fn: 'addons', ms: addMs, rows: addErr ? null : addOns.items.length, error: addErr, trimmed: addOns.trimmed || 0, addendum: addOns.addendum || 0, apply: addOns.apply || 0,
    enforce: addOns.enforce || 0, enforceRow: addOns.enforceRow || 0 });   // apply = L9 준용(#300), enforce = 집행 조문(#337, enforceRow = 그중 고정 행)
  if (addOns.items.length) console.log(`[덧붙이기] ${addOns.items.map((x) => x.sec + (x.dir ? '/' + x.dir : '') + ' ' + x.fam + ' ' + x.key).join(', ')}${addOns.trimmed ? ` (전체 상한으로 ${addOns.trimmed}개 덜어 냄)` : ''}`);

  // 국회 동향은 '근거'가 아니라 '배경'이라 맨 뒤 — 조문·요약·기사보다 앞에 두지 말 것
  // 위임·같은 고시 구역은 조문 정밀검색 바로 뒤(#283) — 앞 구역의 글자는 그대로다.
  // 시행예정 개정본·법령 개정 동향(#303)은 대시보드와 같은 자리(별표 뒤·요약 앞 / 뉴스 뒤·국회 동향 앞). 둘 다 위 restLen에 넣지 않는다(위 fetchPendingContext 설명).
  // 시행 전 제정 법령(#311)은 시행예정 개정본 바로 뒤(대시보드와 같은 자리) — 이것도 restLen에 넣지 않는다(위 rag_core.js fetchPendingNew 설명).
  const pending = await pendingP;
  const pendingNew = await pendingNewP;
  const yak = await yakP;   // 사업자 이용약관(#312-보론2)은 시행 전 제정 법령 바로 뒤(대시보드와 같은 자리) — restLen 밖
  const lawTrack = await lawTrackP;
  // 관련 법령 체계(#329)는 덧붙이기 구역 바로 뒤·역참조 앞(대시보드와 같은 자리) — restLen 밖, 자기 상한(TOPIC_OPTS.maxChars). 있음/미수록은 모델이 보는
  // 조각(근거·덧붙인 조문·역참조·별표·시행 전 제정·약관)의 법령군으로 가른다. 이 구역의 글은 인용 대조 원문·출처 문서 목록에 넣지 않는다(설계 D5).
  // search_meta에는 구역이 켜진 요청마다 한 행(rows = 실은 주제 수, scores = 가중 점수·raw = 센 횟수, best·bestRaw = 문턱 전 1위, cands = 문턱 넘은 주제 수,
  // blocked = 1위 우위(D1′ b)로 비움, present = 주제별 「있음 줄/전체 줄」).
  const topicSel = await topicsP;
  const topic: TopicCtx = topicSel.picked.length
    ? RagCore.buildTopicContext(topicSel.picked, RagCore.topicPresentFams((extra2 as unknown as Chunk[]).concat(chunks2, spill2, addOns.chunks, citing.chunks, pendingNew.chunks, yak.chunks, branch2, scout.chunks), annex.sources.concat(addOns.annexSources || [], scout.annexSources || [])))
    : EMPTY_TOPIC_CTX;
  if (topicOn) meta.push({ fn: 'topics', ms: topicMs, rows: topicErr ? null : topic.names.length, error: topicErr,
    names: topic.names, scores: topic.scores, raw: topic.raws, chars: topic.chars, present: topic.present,
    best: Math.round((topicSel.best || 0) * 1000) / 1000, bestRaw: topicSel.bestRaw || 0, cands: topicSel.cands, blocked: !!topicSel.blocked });
  // 체크리스트(#339 2-③) — 질문 분석의 다룰 항목을 가변부 맨 끝에(고정 지시문·캐시 블록은 그대로). 꺼져 있거나 분석이 없으면 ''.
  const checklist = (plan && PO.checklist) ? RagCore.buildChecklistBlock(plan.aspects) : '';
  // 정찰 구역(#339)은 덧붙이기 바로 뒤 — 없으면 ''(종전과 바이트 같음)
  const systemVariable = buildRagContext(chunks2) + lawContext + addOns.text + (scout.text || '') + topic.text + citing.text + annex.text + pending + pendingNew.text + yak.text + buildKbContext(kb) + news.text + lawTrack + asm + checklist;
  return { chunks: chunks2, extra: extra2, addedIds, annex, citing, kb, news, asm, lawContext, pending, pendingNew, yak, topic, topicSel, lawTrack, systemVariable, searchMeta: meta, spill: spill2, addOns,
    plan, branch: branch2, scout, checklist, annexWhole };
}

// ── 못 찾은 별표 채우기(2026-12-16, 켬 — 규칙은 rag_core.js ANNEX_FILL_OPTS, app.js callClaude와 같은 자리) ──
// 초안이 「별표 N … 검색 자료에 없음」이라고 적었는데 그 별표가 KB에서 하나로 정해지면, 그 별표 전부를 가변부 끝에 붙여 같은 지시문·같은 질문으로 답을 한 번 더 쓰고
// (초안은 모델에 주지 않는다) 그 답만 보낸다 — 텔레그램은 다 만든 뒤 보내므로 사용자는 두 번째 답만 본다(사내와 같은 꼴). 원문 대조는 마지막 답에 한 번(호출측).
// Edge 벽시계(≈400초): 시작(t0)부터 edgeBudgetMs − edgeAnswerMinMs − edgeAfterMs 안에만 띄우고, edgeBudgetMs − edgeAfterMs가 지나면 기다리지 않고 초안으로.
// 초안이 잘렸거나 두 번째 답이 실패·잘림·짧은 답이면 초안 그대로(fail-open). search_meta 행 fn 'annex_fill'(결과 outcome), api_usage 라벨 'rag.ts:annexFill'.
type SonnetResult = Awaited<ReturnType<typeof callSonnet>>;
async function annexFillTelegram(sb: SupabaseClient, apiKey: string, system: SystemBlock[], question: string, draft: SonnetResult, loaded: Chunk[], meta: SearchMeta, t0: number):
  Promise<{ sonnet: SonnetResult; chunks: Chunk[]; labels: string[]; ids: number[]; artDocs: string[] }> {
  const same = { sonnet: draft, chunks: [] as Chunk[], labels: [] as string[], ids: [] as number[], artDocs: [] as string[] };
  const AF = RagCore.ANNEX_FILL_OPTS;
  if (!AF || !AF.on || draft.cut || draft.stopReason === 'max_tokens' || !draft.sawStop || !draft.text.trim()) return same;
  try {
    const fill = await RagCore.fetchAnnexFill(draft.text, { loaded, prompt: system.map((b) => b.text).join('') },
      { noRows: (no: string) => fetchAnnexNoRows(sb, no), rows: (d: string, no: string) => fetchAnnexRows(sb, d, no),
        keyRows: (k: string) => fetchArticleKeyRows(sb, k), artRows: (d: string, k: string) => fetchArticleChunks(sb, d, k) });   // 조문 채우기·마저 싣기(#354, 2단계)
    if (fill.meta) meta.push(fill.meta);
    if (!fill.items.length) return same;
    const elapsed = Date.now() - t0;
    let out = 'late';
    let s2: SonnetResult | null = null;
    const ft0 = Date.now();
    if (elapsed <= AF.edgeBudgetMs - AF.edgeAnswerMinMs - AF.edgeAfterMs) {
      const sys2: SystemBlock[] = system.slice(0, -1).concat([{ type: 'text', text: system[system.length - 1].text + fill.text + (fill.keep || '') }]);   // 고정부(캐시) 그대로, 가변부 끝에 별표 구역 + 처음 답 원고(#354 keepDraft — 끄면 '')
      let late = false;
      const p2 = callSonnet(apiKey, sys2, question);
      // 기다리지 않고 넘긴 뒤에 끝나도 비용은 남긴다(Edge가 살아 있는 동안만)
      p2.then((r) => { if (late) recordApiUsage(sb, 'rag.ts:annexFill', r.model || ADVISORY_MODEL, r.usage).catch(() => {}); }).catch(() => {});
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        s2 = await Promise.race([p2, new Promise<null>((res) => { timer = setTimeout(() => res(null), Math.max(0, AF.edgeBudgetMs - AF.edgeAfterMs - elapsed)); })]);
        if (!s2) late = true;
        else {
          await recordApiUsage(sb, 'rag.ts:annexFill', s2.model || ADVISORY_MODEL, s2.usage);
          if (s2.cut || s2.stopReason === 'max_tokens' || !s2.sawStop) out = 'ans_cut';
          else if (s2.text.trim().length < AF.minAnswer) out = 'short';
          else out = 'swap';
        }
      } catch (e) { out = 'fail'; console.warn('[별표 채우기] 두 번째 답 실패(초안 그대로):', e); }
      finally { clearTimeout(timer); }
    }
    fill.meta.outcome = out === 'swap' ? 'swap' : 'draft:' + out;
    fill.meta.ms2 = Date.now() - ft0;
    fill.meta.draftChars = draft.text.length;
    if (out !== 'swap' || !s2) return same;
    fill.meta.ansChars = s2.text.length;
    if (fill.meta.v2) fill.meta.loss = RagCore.annexFillLoss(draft.text, s2.text);   // 처음 답의 숫자·조문 가운데 새 답에 없는 수(#354 — 건수만)
    console.log(`[${fill.kind || '별표'} 채우기] ${(fill.shown || fill.labels).join(', ')} — 다시 쓴 답으로 바꿈(${Math.round(fill.meta.ms2 / 1000)}초)`);
    return { sonnet: s2, chunks: fill.chunks as Chunk[], labels: fill.labels, ids: fill.ids, artDocs: fill.artDocs || [] };
  } catch (e) { console.warn('[별표 채우기] 실패(초안 그대로):', e); return same; }
}

export async function answerAdvisory(sb: SupabaseClient, systemPrompt: string, question: string): Promise<AdvisoryResult> {
  const t0 = Date.now();   // 못 찾은 별표 채우기의 시간 계산 시작점(Edge 벽시계)
  const apiKey = env('ANTHROPIC_API_KEY');
  if (!apiKey) throw new Error('ANTHROPIC_API_KEY 미설정');
  // DB 문서명 목록(#315 D1 ①) — 인용 검증의 이름 맞추기·ⓒ가 쓴다. 검색·답변 생성과 겹치게 지금 띄운다(실패는 cite_verify.js가 목록 없음으로)
  const lawDocsP = listLawDocNames(sb);
  lawDocsP.catch(() => {});
  const kbLawsP = fetchKbLawLists(sb);   // 보유 지식 베이스 절의 현행 법률 목록(#332) — 검색과 겹치게 지금 띄운다
  const { chunks: chunks2, extra: extra2, addedIds, annex, citing, kb, news, systemVariable, searchMeta, spill: spill2, addOns, pendingNew, yak, topic, branch: branch2, scout, annexWhole } = await buildAdvisoryContext(sb, question);

  const telegramGuide = '\n\n---\n\n[텔레그램 답변 형식 지침]\n' +
    '이 답변은 텔레그램 메시지로 전송됩니다. 다음을 지키세요:\n' +
    '- 전체 3,000자 이내로 간결하게. 핵심 결론 먼저, 근거 조문 다음.\n' +
    '- 마크다운 표·코드블록 금지. 굵게(**)·불릿(-)·짧은 단락만 사용.\n' +
    // 별표는 괘선 문자(┌─┬─┐)로 그린 표다(실측 괘선 비율 39~44%). 텔레그램은 고정폭 폰트가
    // 아니라 그대로 옮기면 정렬이 무너져 읽을 수 없다. 위 「마크다운 표 금지」로는 안 걸린다.
    '- 별표의 표를 그대로 옮기지 마세요. 해당 항목의 값만 문장으로 인용하세요.\n' +
    '- 조항 인용 원칙(원문 확인됨/학습 데이터 기반 구분)은 그대로 유지.\n' +
    '- 웹 검색은 위 참조 자료에 없는 사실 확인에만 보조적으로 사용.\n' +
    '- 제도(조문)와 현재 추진 상황(기사)이 둘 다 관련되면 반드시 함께 답하세요. ' +
    '절차만 answer하고 최신 동향을 빠뜨리면 실무에 쓸 수 없습니다.';
  // ── 프롬프트 캐싱(Anthropic prompt caching): 텍스트는 기존 연결 순서 그대로, 캐시 표시만 추가 ──
  // 고정부(app_config.system_prompt + telegramGuide — 프롬프트 편집 전까지 불변)를 별도 블록으로
  // 분리해 cache_control:{type:'ephemeral'} 부착 → tools(web_search)+고정 지침이 함께 캐시된다.
  // 가변부(질문마다 바뀌는 RAG·조문·요약·뉴스)는 캐시 블록 '뒤'에 둬야 적중한다.
  // 보유 지식 베이스 절의 현행 법률 목록(#332)은 고정부 안 — 법률이 늘거나 숨겨질 때만 바뀐다. 조회 실패는 search_meta에 한 줄(app.js와 같은 행)
  const kbLaws = await kbLawsP;
  if (!kbLaws) searchMeta.push({ fn: 'kb_law_list', ms: 0, rows: 0, error: 'law_watch·숨김 문서 조회 실패' });
  const systemStable = RagCore.fillKbLawList(systemPrompt, kbLaws && kbLaws.watch, kbLaws && kbLaws.hidden) + telegramGuide;
  const system: SystemBlock[] = [
    { type: 'text', text: systemStable, cache_control: { type: 'ephemeral' } },
  ];
  // 오늘 날짜(#321): 가변부 맨 앞, 고정부 밖 — app.js callClaude와 같은 문장(모델이 학습 시점을 오늘로 알고 묵은 시점을 쓰는 것을 막는다)
  const todayLine = '\n\n[오늘 날짜: ' + new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10) + ' (KST)] 「현재」·「최근」·「예정」·「N년 N월 현재」 같은 시점 서술과 지시문의 「오늘 날짜」는 이 날짜를 기준으로 합니다.';
  system.push({ type: 'text', text: todayLine + systemVariable });

  const draft = await callSonnet(apiKey, system, question);
  await recordApiUsage(sb, 'rag.ts:callSonnet', draft.model || ADVISORY_MODEL, draft.usage);
  // 못 찾은 별표 채우기(2026-12-16) — 바꿔 끼우면 아래는 두 번째 답(sonnet)을 쓴다. 끄거나 못 찾음 문장이 없으면 sonnet = 초안 그대로
  const fill = await annexFillTelegram(sb, apiKey, system, question, draft,
    (extra2 as unknown as Chunk[]).concat(chunks2, spill2, addOns.chunks, branch2, scout.chunks, pendingNew.chunks), searchMeta, t0);
  const sonnet = fill.sonnet;
  const { webRefs } = sonnet;
  let rawAnswer = sonnet.text;
  // 잘린 답이 정상인 척하지 않게 표시(#205, B-7). 세 경우: 연결 절단 / 길이 상한(max_tokens 16000 — #281 12000, #340 Opus 5.5) / 끝 신호 없이 멈춤.
  if (sonnet.cut) rawAnswer += `\n\n⚠️ 답변이 도중에 끊겼습니다 — ${sonnet.cut}. 위 내용은 받은 부분까지입니다.`;
  else if (sonnet.stopReason === 'max_tokens') rawAnswer += '\n\n…(길이 제한으로 잘림 — 질문을 좁혀 다시 물어보세요)';
  else if (!sonnet.sawStop) rawAnswer += '\n\n⚠️ 답변 수신이 끝 신호 없이 멈췄습니다(잘렸을 수 있음).';

  // [원문 확인됨] 검증(#155-2·3안) — 표시가 붙은 인용의 조문(법령명·조·항·호·별표)이 실제로 위 컨텍스트에
  // 있었는지 대조하고(2안), 있었으면 판정기가 원문과 설명이 맞는지 판정한다(3안). 확인되지 않은 것은 갈래(없음·차이·대조 못 함)와
  // 상관없이 「[원문 미확인 — 이유]」 한 꼴로 표시를 바꾼다(#292 — 텔레그램은 색이 없어 머리말 글자가 곧 표시다; 갈래는 cite_verdicts[].status에).
  // 시스템 프롬프트의 핵심 조문 5개도 대조 대상.
  // 검증 자체가 실패하면 답변은 그대로 나간다(fail-open). 대시보드는 verify-citations Edge가 같은 모듈을 쓴다.
  let answer = rawAnswer;
  let verdicts: unknown[] = [];          // chat_logs.cite_verdicts 에 남긴다 — 검증기 오탐률 측정 재료(#176)
  let citedDocs: string[] = [];          // 답변이 실제로 인용해 확인된 문서 — 출처 목록을 이 순서로 앞세운다(#176)
  try {
    const vr = await CiteVerify.verifyCitations({
      // 덧붙인 조문(#283 상한 구제·위임·같은 고시)도 대조 대상 — 판정 규칙(cite_verify.js)은 그대로, 근거 조각이 늘 뿐
      // 시행 전 제정 법령(#311)의 조각도 — 그 법령 조문 인용이 그 원문과 대조되게(맨 뒤)
      // 갈래 칸·정찰로 보탠 조문(#339)도 — 꺼 두면 둘 다 빈 목록(종전과 같은 입력). 통째로 실은 별표(ANNEX_OPTS.whole, 켬 — 12-11 운영자 결정)는 맨 뒤
      // 못 찾은 별표 채우기(2026-12-16)로 다시 쓴 답이면 그 별표(별표 하나 = 조각 하나)가 맨 뒤, 별표 이름은 대조 목록 끝
      answer: rawAnswer, chunks: (extra2 as unknown as Chunk[]).concat(chunks2).concat(citing.chunks).concat(spill2).concat(branch2).concat(addOns.chunks).concat(scout.chunks).concat(pendingNew.chunks).concat(yak.chunks).concat(annexWhole ? [RagCore.annexWholeChunk(annexWhole)] : []).concat(fill.chunks),
      annexSources: annex.sources.concat(addOns.annexSources || [], scout.annexSources || [], fill.labels), systemPrompt,
      // 900은 24건 판정 JSON에 빠듯(#205). 상한 48(#340)이면 1차 출력이 최대 ≈2,800토큰(A/B P0o 19건 1,085 = 건당 ≈57) — 3000에 닿아 잘리지 않게 6000
      callHaiku: (sys: string, u: string) => callHaikuText(sb, apiKey, sys, u, 'rag.ts:citeJudge', 6000),
      // 2차 판정(Opus 5.5) — #284부터 판정 대상 전부를 항목 하나씩 보내고 2차가 표시를 정한다(1차는 기록·예비)
      callJudge2: (sys: string, u: string) => callCiteJudge2(sb, apiKey, sys, u, 'rag.ts:citeJudge2'),
      // 판정 원문이 지침서 핵심 조문뿐이면 실DB 조문으로(#284) · 항 구분 확인·검색 자료 밖 조문 대조(#288)
      fetchLawArticle: (fam: string, key: string) => fetchLawArticleByFamily(sb, fam, key),
      listLawDocs: () => lawDocsP,
      // 문구 판정 상한 24 → 48(#340) — Opus 5.5 답은 인용이 약 2배(A/B 답당 판정 5.6 → 10.6). 넘친 것은 'unjudged'(판정 미실행)로 남는다
      maxJudge: ADVISORY_MAX_JUDGE,
    });
    answer = vr.answer;
    verdicts = vr.verdicts || [];
    citedDocs = (vr.citedDocs || []) as string[];
    if (vr.verdicts.length || vr.autoTagged) console.log('[인용 검증]', 'auto+' + (vr.autoTagged || 0), 'quote+' + (vr.quoteTagged || 0), JSON.stringify(vr.verdicts.map((v: { key: string; status: string; reason: string }) => [v.key, v.status, v.reason])));
  } catch (e) { console.warn('인용 검증 실패(답변 그대로):', e); }

  // 출처 순서: **조문 정밀검색분(extra)을 먼저** — 텔레그램 footer는 앞 6개만 보여주므로(#89),
  // RAG 15개를 먼저 채우면 정작 답변이 인용한 조문이 잘려 나간다. 실제로 「기지국 개설 허가 절차」
  // 답변이 전파법 제21조제2항을 [원문 확인됨]으로 인용했는데 출처에는 지방세법 시행령·논문·
  // 세미나 자료만 보였다 — 근거는 맞는데 어디서 왔는지 확인할 수가 없었다.
  // 별표는 조문 다음·RAG 앞 — 금액·요율을 물은 답변의 정본이 별표이므로 잘리면 안 된다(#90).
  const sources: string[] = [];
  for (const h of (extra2 as unknown as Chunk[]).concat(branch2)) if (h.doc_name && !sources.includes(h.doc_name)) sources.push(h.doc_name);   // 갈래 칸(#339)은 정밀검색 뒤
  for (const s of annex.sources.concat(addOns.annexSources || [], scout.annexSources || [], fill.labels)) { const t = '[별표] ' + s; if (!sources.includes(t)) sources.push(t); }   // 덧붙인 조문의 별표(#283-보론2)·정찰 별표(#339)·채운 별표(2026-12-16)도
  for (const d of fill.artDocs) if (!sources.includes(d)) sources.push(d);   // 채운 조문의 문서(#354)
  for (const c of chunks2) if (c.doc_name && !sources.includes(c.doc_name)) sources.push(c.doc_name);
  for (const c of spill2.concat(addOns.chunks, scout.chunks)) if (c.doc_name && !sources.includes(c.doc_name)) sources.push(c.doc_name);   // 덧붙인 조문(#283)·정찰로 보탠 조문(#339)
  for (const c of pendingNew.chunks) if (c.doc_name && !sources.includes(c.doc_name)) sources.push(c.doc_name);   // 시행 전 제정 법령(#311)
  for (const c of yak.chunks) { const t = YAK_SRC_PREFIX + c.doc_name; if (c.doc_name && !sources.includes(t)) sources.push(t); }   // 사업자 이용약관(#312-보론2) — 법령과 따로 묶는 접두
  for (const n of topic.names) { const t = TOPIC_SRC_PREFIX + n; if (!sources.includes(t)) sources.push(t); }   // 관련 법령 체계(#329) — 주제 배지만(목록 문서명은 넣지 않는다, 설계 D5)
  for (const r of kb) { const t = '[요약] ' + (r.title || '').trim(); if (r.title && !sources.includes(t)) sources.push(t); }
  for (const s of news.sources) if (!sources.includes(s)) sources.push(s);
  // 답변이 실제로 인용해 확인된 문서를 맨 앞으로(#176) — 텔레그램 footer는 앞 6개만 보여주는데, 9/17 실측에서
  // 6칸 중 5칸이 답변에 안 쓰인 검색 잡음이었다. 나머지 순서(정밀검색→별표→RAG→요약→뉴스)는 그대로.
  if (citedDocs.length) {
    const isCited = (s0: string) => { const s = s0.startsWith(YAK_SRC_PREFIX) ? s0.slice(YAK_SRC_PREFIX.length) : s0; return citedDocs.some((d) => s === d || d.startsWith(s) || s.startsWith(d)); };   // 약관 접두는 떼고 대조(#312-보론2)
    const front = sources.filter(isCited), rest = sources.filter((s) => !isCited(s));
    sources.length = 0; sources.push(...front, ...rest);
  }
  // 근거 청크 id — sources와 같은 순서(조문 정밀검색분 먼저, 그다음 RAG, 끝에 보강 조각). 숫자 id만 남긴다.
  const chunkIds: number[] = [];
  // 덧붙인 조문(#283)의 조각 id는 맨 뒤에 — 앞쪽 순서는 종전 그대로
  // 갈래 칸(#339)은 보강·역참조 조각 뒤, 정찰 조각은 덧붙인 조문 뒤 — 꺼 두면 둘 다 없다
  for (const h of (extra2 as unknown as Chunk[]).concat(chunks2 as Chunk[]).concat(addedIds.concat(citing.ids).map((id) => ({ id } as Chunk))).concat(branch2)
    .concat(spill2).concat(addOns.ids.map((id) => ({ id } as Chunk))).concat(scout.ids.map((id) => ({ id } as Chunk))).concat(pendingNew.ids.map((id) => ({ id } as Chunk))).concat(yak.ids.map((id) => ({ id } as Chunk)))
    .concat(fill.ids.map((id) => ({ id } as Chunk)))) {   // 시행 전 제정 법령(#311) 뒤에 사업자 이용약관(#312-보론2), 채운 별표(2026-12-16)가 맨 뒤
    if (typeof h.id === 'number' && !chunkIds.includes(h.id)) chunkIds.push(h.id);
  }
  return { answer, sources, webSources: webRefs, chunkIds, verdicts, searchMeta };
}
