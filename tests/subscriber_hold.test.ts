// ============================================================================
//  발송 보류 재확인 시험 (10-05 S0) — supabase/functions/_shared/subscriber_hold.ts
//  DB·네트워크 0. 실행:
//    deno test --allow-read tests/subscriber_hold.test.ts
//  (deno가 PATH에 없으면 npx --no-install deno test --allow-read tests/subscriber_hold.test.ts)
//
//  케이스 = tests/fixtures/subscriber_hold_cases.json. 끝의 재연은 실DB 값(2026-10-04 조회) — 09-30~10-01
//  「유령 공공와이파이」 3건이 팀2·사업협력실 단위에 긴급으로 큐에 들어갔고(팀2 rule_260927 set 긴급), 공통값은 보통·참고였다.
//  종전 재확인(공통값만)은 6행을 모두 뺐다 — 새 재확인은 하나도 빼지 않아야 한다(설계 §14 실데이터 항목).
// ============================================================================

import { deepStrictEqual, ok } from 'node:assert/strict';
import type { QueueRow } from '../supabase/functions/_shared/subscriber_queue.ts';
import {
  type HoldLookup, type HoldNews, type HoldTeamRow, HOLD_LOWERED_REPEAT, holdCommonLevel, holdDropKeys, holdKey,
  holdRecheckRows, holdRepeatIds, holdTeamsNeeded, releasedRowIds,
} from '../supabase/functions/_shared/subscriber_hold.ts';
import { planSubscriber, type PickSub } from '../supabase/functions/_shared/subscriber_queue.ts';

const FIX = JSON.parse(await Deno.readTextFile(new URL('./fixtures/subscriber_hold_cases.json', import.meta.url)));

let nextId = 1;
function qrow(r: { topic: string; audience?: string; level?: string; news_url?: string | null }): QueueRow {
  return {
    id: nextId++, topic: r.topic, html: 'x', created_at: '2026-10-04T00:00:00Z',
    news_url: r.news_url ?? null, tags: null, audience: r.audience ?? null, level: r.level ?? null,
  };
}
// 'aud|url' — 공통 행은 '|url'
const keyStr = (k: string) => k.replace('\u0000', '|');

// deno-lint-ignore no-explicit-any
function lookupOf(c: any): HoldLookup {
  const news = c.news === null ? null : new Map(Object.entries(c.news) as Array<[string, { id: string; urgency: string }]>);
  let teamRows: Map<string, Record<number, HoldTeamRow>> | null = null;
  if (c.teamRows !== null) {
    teamRows = new Map();
    for (const [nid, rows] of Object.entries(c.teamRows as Record<string, HoldTeamRow[]>)) {
      const m: Record<number, HoldTeamRow> = {};
      for (const r of rows) m[r.team_id] = { ...r, news_id: nid };
      teamRows.set(nid, m);
    }
  }
  return {
    news, teamRows,
    rulesById: c.rulesNull ? null : FIX.rules,
    divTeams: c.divTeamsNull ? null : FIX.divTeams,
  };
}

for (const c of FIX.cases) {
  Deno.test(`보류 재확인 — ${c.name}`, () => {
    const rows = (c.rows as Array<Parameters<typeof qrow>[0]>).map(qrow);
    const got = [...holdDropKeys(rows, lookupOf(c))].map(keyStr).sort();
    deepStrictEqual(got, [...c.drop].sort());
  });
}

Deno.test('holdKey — 공통 행은 url만, 단위 행은 단위+url, 공백은 다듬음', () => {
  deepStrictEqual(keyStr(holdKey(qrow({ topic: 'urgent', news_url: ' u1 ' }))), '|u1');
  deepStrictEqual(keyStr(holdKey(qrow({ topic: 'news', audience: 't:2', level: '긴급', news_url: 'u1' }))), 't:2|u1');
});

Deno.test('holdRecheckRows — 공통 중요·단위 긴급(url 있음)만', () => {
  const rows = [
    qrow({ topic: 'urgent', news_url: 'a' }), qrow({ topic: 'urgent', news_url: null }),
    qrow({ topic: 'news', audience: 't:2', level: '긴급', news_url: 'b' }),
    qrow({ topic: 'news', audience: 't:2', level: '보통', news_url: 'c' }),
    qrow({ topic: 'assembly' }), qrow({ topic: 'kmcc' }),
  ];
  deepStrictEqual(holdRecheckRows(rows).map((r) => r.news_url), ['a', 'b']);
});

Deno.test('holdTeamsNeeded — 팀 + 실의 팀(팀 목록 실패면 실은 뺌), 오름차순·중복 없음', () => {
  const rows = [
    qrow({ topic: 'news', audience: 't:5', level: '긴급', news_url: 'a' }),
    qrow({ topic: 'news', audience: 'd:사업협력실', level: '긴급', news_url: 'a' }),
    qrow({ topic: 'news', audience: 't:2', level: '긴급', news_url: 'b' }),
    qrow({ topic: 'urgent', news_url: 'a' }),
  ];
  deepStrictEqual(holdTeamsNeeded(rows, FIX.divTeams), [1, 2, 3, 5]);
  deepStrictEqual(holdTeamsNeeded(rows, null), [2, 5]);
  deepStrictEqual(holdTeamsNeeded(rows, { '사업협력실': [] }), [2, 5]);
});

// ── 실데이터 재연(2026-10-04 조회: subscriber_queue 1118·1119·1254·1255·1343·1344, team_urgency 3행, 팀 규칙 2개) ──
const REPLAY = {
  rows: [
    { topic: 'news', audience: 'd:사업협력실', level: '긴급', news_url: 'https://n.news.naver.com/mnews/article/666/0000125442?sid=101' },
    { topic: 'news', audience: 't:2', level: '긴급', news_url: 'https://n.news.naver.com/mnews/article/666/0000125442?sid=101' },
    { topic: 'news', audience: 'd:사업협력실', level: '긴급', news_url: 'https://www.idomin.com/news/articleView.html?idxno=2016035' },
    { topic: 'news', audience: 't:2', level: '긴급', news_url: 'https://www.idomin.com/news/articleView.html?idxno=2016035' },
    { topic: 'news', audience: 'd:사업협력실', level: '긴급', news_url: 'https://www.kbsm.net/news/view.php?idx=536074' },
    { topic: 'news', audience: 't:2', level: '긴급', news_url: 'https://www.kbsm.net/news/view.php?idx=536074' },
  ],
  news: {
    'https://n.news.naver.com/mnews/article/666/0000125442?sid=101': { id: 'e517c9ac-5366-4b3e-a642-e006d175cb78', urgency: '보통' },
    'https://www.idomin.com/news/articleView.html?idxno=2016035': { id: '1132a597-b51f-4d48-984c-877066423757', urgency: '참고' },
    'https://www.kbsm.net/news/view.php?idx=536074': { id: '79723ddb-3c0f-40b0-82b0-5a6487be2957', urgency: '보통' },
  } as Record<string, { id: string; urgency: string }>,
  teamRows: ['e517c9ac-5366-4b3e-a642-e006d175cb78', '1132a597-b51f-4d48-984c-877066423757', '79723ddb-3c0f-40b0-82b0-5a6487be2957']
    .map((nid) => ({ news_id: nid, team_id: 2, urgency: '긴급', source: 'rule', rule_id: 'rule_260927' })),
  rules: {
    rule_260927: { id: 'rule_260927', team_id: 2, enabled: true, mode: 'set', level: '긴급' },
    spectrum_policy: { id: 'spectrum_policy', team_id: 2, enabled: true, mode: 'min', level: '긴급' },
  },
  divTeams: { '정책개발실': [4, 5, 6, 7], '사업협력실': [1, 2, 3], '대외지원실': [8, 9, 10, 11] },
};

Deno.test('재연 — 유령 공공와이파이 3건 × 팀2·사업협력실: 종전 6행 모두 뺌 → 이제 0행', () => {
  const rows = REPLAY.rows.map(qrow);
  // 종전 식(index.ts 10-04 판): 공통값 ≠ 긴급이면 url로 뺐다
  const oldDrop = rows.filter((r) => REPLAY.news[(r.news_url || '').trim()]?.urgency !== '긴급');
  deepStrictEqual(oldDrop.length, 6);
  const teamRows = new Map<string, Record<number, HoldTeamRow>>();
  for (const t of REPLAY.teamRows) teamRows.set(t.news_id, { [t.team_id]: t });
  const lk: HoldLookup = { news: new Map(Object.entries(REPLAY.news)), teamRows, rulesById: REPLAY.rules, divTeams: REPLAY.divTeams };
  deepStrictEqual([...holdDropKeys(rows, lk)], []);
  // 운영자가 그 사이 팀 규칙을 끄면 다시 빠진다(공통값 보통·참고)
  const off = { ...REPLAY.rules, rule_260927: { ...REPLAY.rules.rule_260927, enabled: false } };
  deepStrictEqual(holdDropKeys(rows, { ...lk, rulesById: off }).size, 6);
});

// ── 재보도 내림 R1(2026-12-10) — 재확인의 공통값은 「내리기 전 등급」(설계 초안_임팩트기준_261210 §3-1.3·§3-6) ──────────
Deno.test('재보도로 내린 기사 — 저장 보통이어도 단위 대표 행은 빼지 않는다(사람이 고쳤으면 저장값대로 뺀다)', () => {
  const rows = [
    qrow({ topic: 'news', audience: 't:2', level: '긴급', news_url: 'https://r/1' }),   // 재보도 내림, 사람 수정 없음
    qrow({ topic: 'news', audience: 'd:사업협력실', level: '긴급', news_url: 'https://r/1' }),
    qrow({ topic: 'news', audience: 't:2', level: '긴급', news_url: 'https://r/2' }),   // 재보도 내림 뒤 운영자가 다시 고침(보통)
    qrow({ topic: 'news', audience: 't:2', level: '긴급', news_url: 'https://r/3' }),   // 2차 확인이 내린 보통(재보도 아님)
    qrow({ topic: 'urgent', news_url: 'https://r/1' }),                                 // 공통 행도 같은 식
    qrow({ topic: 'urgent', news_url: 'https://r/2' }),
  ];
  const news = new Map<string, HoldNews>([
    ['https://r/1', { id: 'n1', urgency: '보통', lowered_by: HOLD_LOWERED_REPEAT }],
    ['https://r/2', { id: 'n2', urgency: '보통', lowered_by: HOLD_LOWERED_REPEAT, human_edited: true }],
    ['https://r/3', { id: 'n3', urgency: '보통', lowered_by: 'check' }],
  ]);
  const lk: HoldLookup = { news, teamRows: new Map(), rulesById: {}, divTeams: { '사업협력실': [1, 2, 3] } };
  deepStrictEqual([...holdDropKeys(rows, lk)].map(keyStr).sort(), ['t:2|https://r/2', 't:2|https://r/3', '|https://r/2'].sort());
  deepStrictEqual(holdCommonLevel(news.get('https://r/1')!), '긴급');
  deepStrictEqual(holdCommonLevel(news.get('https://r/2')!), '보통');
  deepStrictEqual(holdCommonLevel({ id: 'x', urgency: '참고', lowered_by: HOLD_LOWERED_REPEAT }), '참고');   // 보통만 되돌려 읽는다
  deepStrictEqual(holdCommonLevel({ id: 'x', urgency: '긴급' }), '긴급');
  // 재보도 표시가 없으면 종전 식과 같다(칸 자체가 없는 옛 꼴 포함)
  const plain: HoldLookup = { ...lk, news: new Map([['https://r/1', { id: 'n1', urgency: '보통' }]]) };
  deepStrictEqual([...holdDropKeys(rows.slice(0, 1), plain)].map(keyStr), ['t:2|https://r/1']);
});

Deno.test('holdRepeatIds — 저장 보통 ∧ 재보도 표시인 기사 id만(없으면 빈 목록 = 추가 조회 0번)', () => {
  deepStrictEqual(holdRepeatIds(null), []);
  deepStrictEqual(holdRepeatIds(new Map([['u', { id: 'a', urgency: '긴급' }]])), []);
  deepStrictEqual(holdRepeatIds(new Map<string, HoldNews>([
    ['u1', { id: 'b', urgency: '보통', lowered_by: HOLD_LOWERED_REPEAT }],
    ['u2', { id: 'a', urgency: '보통', lowered_by: HOLD_LOWERED_REPEAT }],
    ['u3', { id: 'c', urgency: '긴급', lowered_by: HOLD_LOWERED_REPEAT }],     // 사람이 다시 올린 기사 — 확인 불필요
    ['u4', { id: 'd', urgency: '보통', lowered_by: 'propagate' }],
  ])), ['a', 'b']);
  deepStrictEqual(HOLD_LOWERED_REPEAT, 'repeat');
});

// ── 「나감」 표시(#342-보론6, 설계 local_docs/마케팅전략팀_채점화면_설계_261207.md §15-5·§15-7) ─────────────────
Deno.test('releasedRowIds — 받는 단위 긴급(보류 취소 뺌)+보통 묶음 대상, 공통·팀 채점·국회·방미통위·이미 찍은 id는 뺀다', () => {
  const ug = qrow({ topic: 'news', audience: 't:20', level: '긴급', news_url: 'https://a/1' });
  const ugDrop = qrow({ topic: 'news', audience: 't:20', level: '긴급', news_url: 'https://a/2' });
  const common = qrow({ topic: 'urgent', news_url: 'https://a/3' });
  const team = qrow({ topic: 'team', audience: 't:20' });
  const asm = qrow({ topic: 'assembly' });
  const kmcc = qrow({ topic: 'kmcc' });
  const nb = qrow({ topic: 'news', audience: 't:20', level: '보통', news_url: 'https://a/4' });
  const nbDone = qrow({ topic: 'news', audience: 't:20', level: '보통', news_url: 'https://a/5' });
  const drop = new Set([holdKey(ugDrop)]);
  deepStrictEqual(
    releasedRowIds([ug, ugDrop, common, team, asm, kmcc], [nb, nbDone, common], drop, new Set([nbDone.id])),
    [ug.id, nb.id]);
  deepStrictEqual(releasedRowIds([], [], new Set(), new Set()), []);
  // 보류 취소 없음 → 긴급 둘 다
  deepStrictEqual(releasedRowIds([ug, ugDrop], [], new Set(), new Set()), [ug.id, ugDrop.id]);
});

Deno.test('releasedRowIds ← planSubscriber — 관심분야로 걸러진 행도 찍고, 같은 단위에 긴급으로도 들어간 기사의 보통 행은 안 찍는다', () => {
  const NOWX = Date.parse('2026-12-09T03:25:00Z');
  const at = (minAgo: number) => new Date(NOWX - minAgo * 60 * 1000).toISOString();
  const mk = (over: Partial<QueueRow>): QueueRow => ({ ...qrow({ topic: 'news' }), ...over });
  const dupUrl = 'https://a/dup';
  const gi = mk({ audience: 't:20', level: '긴급', news_url: dupUrl, created_at: at(40) });
  const giTagged = mk({ audience: 't:20', level: '긴급', news_url: 'https://a/t', tags: ['spectrum'], created_at: at(35) });
  const bo = mk({ audience: 't:20', level: '보통', news_url: dupUrl, created_at: at(30) });
  const bo2 = mk({ audience: 't:20', level: '보통', news_url: 'https://a/b2', created_at: at(20) });
  const other = mk({ audience: 't:1', level: '긴급', news_url: 'https://a/o', created_at: at(25) });
  const sub: PickSub = {
    topic_urgent: true, topic_assembly: false, topic_kmcc: false,
    last_urgent_sent_at: null, last_assembly_sent_at: null, last_kmcc_sent_at: null,
    last_normal_sent_at: at(60), team_id: 20, division: null, news_level: 'normal', tags: ['ai'],
  };
  const plan = planSubscriber([gi, giTagged, bo, bo2, other], sub,
    { dayStartMs: Date.parse('2026-12-08T15:00:00Z'), nowMs: NOWX, immediate: false });
  ok(!plan.urgent.some((r) => r.id === giTagged.id));            // 그 사람에게는 관심분야로 안 감
  const rel = releasedRowIds(plan.urgentEligible, plan.normalUnit, new Set(), new Set());
  deepStrictEqual(rel.sort((a, b) => a - b), [gi.id, giTagged.id, bo2.id].sort((a, b) => a - b));
  ok(!rel.includes(bo.id));                                       // 긴급으로도 간 같은 기사의 보통 행
  ok(!rel.includes(other.id));                                    // 다른 단위
});
