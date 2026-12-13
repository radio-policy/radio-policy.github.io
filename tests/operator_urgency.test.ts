// ============================================================================
//  운영자 봇 긴급 알림의 등급 버튼 시험 (#346, 2026-12-12) — supabase/functions/operator-webhook/urgency_buttons.ts
//  가짜 rpc·가짜 텔레그램만 쓴다 — 네트워크·실DB 0. 실행:
//    deno test --allow-read tests/operator_urgency.test.ts
//  (deno가 PATH에 없으면 npx --no-install deno test --allow-read tests/operator_urgency.test.ts)
//
//  핵심 보장: 첫 누름·취소는 DB를 부르지 않고 버튼 줄만 고친다 · 확정에서만 DB 함수를 한 번 부른다 ·
//  결과는 새 한 줄 메시지 · 다른 버튼 줄(다른 기사의 ⬇)은 그대로 · DB 함수가 없으면 「준비 안 됨」.
//  기사 id·방 번호는 지어낸 값이다.
// ============================================================================

import { deepStrictEqual, strictEqual, ok } from 'node:assert/strict';
import {
  type Keyboard, buttonNumber, describeResult, handleUrgencyCallback, isMissingFunction, isUrgencyData,
  parseUrgencyData, withConfirm, withoutArticle, withoutConfirm,
} from '../supabase/functions/operator-webhook/urgency_buttons.ts';

const A = '0f8fad5b-d9cb-469f-a165-70867728950e';
const B = '7c9e6679-7425-40de-944b-e07fc1f90ae7';
const C = '16fd2706-8baf-433b-82eb-8c7fada847da';
const CHAT = 999000001;   // 지어낸 운영자 방

const KB = (): Keyboard => [
  [{ text: '⬇ 1', callback_data: `urg|down|${A}` }, { text: '⬇ 2', callback_data: `urg|down|${B}` },
   { text: '⬇ 3', callback_data: `urg|down|${C}` }],
];

function fake(rpcResult: { data?: unknown; error?: unknown } | Error = { data: null, error: null }) {
  const rpc: Array<[string, Record<string, unknown>]> = [];
  const tg: Array<[string, Record<string, unknown>]> = [];
  const answers: string[] = [];
  return {
    rpc, tg, answers,
    deps: {
      rpc: (fn: string, args: Record<string, unknown>) => {
        rpc.push([fn, args]);
        return rpcResult instanceof Error ? Promise.reject(rpcResult) : Promise.resolve({ data: rpcResult.data ?? null, error: rpcResult.error ?? null });
      },
      tg: (method: string, body: Record<string, unknown>) => { tg.push([method, body]); return Promise.resolve({ ok: true }); },
      answer: (t: string) => { answers.push(t); return Promise.resolve(); },
    },
  };
}

const cbOf = (data: string, kb: Keyboard | null = KB()) => ({
  data,
  message: { message_id: 7, chat: { id: CHAT }, ...(kb ? { reply_markup: { inline_keyboard: kb } } : {}) },
});

Deno.test('콜백 꼴 — 다섯 꼴만, 64바이트 안', () => {
  for (const v of ['down', 'down!', 'up', 'up!', 'x']) {
    const d = `urg|${v}|${A}`;
    ok(new TextEncoder().encode(d).length <= 64, d);
    deepStrictEqual(parseUrgencyData(d), { verb: v, id: A });
    ok(isUrgencyData(d));
  }
  for (const bad of [`urg|down|${A.toUpperCase()}`, `urg|del|${A}`, `urg|down|123`, `urg|down|${A}|x`, 'urg|down|', `iss|approve|3`, '', null]) {
    strictEqual(parseUrgencyData(bad), null, String(bad));
  }
  ok(!isUrgencyData('iss|approve|3'));
  ok(!isUrgencyData(undefined));
});

Deno.test('첫 누름 — DB 0회, 버튼 줄 끝에 확정·취소 한 줄만 덧붙인다', async () => {
  const f = fake();
  strictEqual(await handleUrgencyCallback(cbOf(`urg|down|${B}`), f.deps), 'confirm_shown');
  strictEqual(f.rpc.length, 0);
  strictEqual(f.tg.length, 1);
  const [method, body] = f.tg[0];
  strictEqual(method, 'editMessageReplyMarkup');
  strictEqual(body.chat_id, CHAT);
  strictEqual(body.message_id, 7);
  deepStrictEqual(body.reply_markup, { inline_keyboard: [
    KB()[0],
    [{ text: '2번 내림 확정', callback_data: `urg|down!|${B}` }, { text: '취소', callback_data: `urg|x|${B}` }],
  ] });
  ok(f.answers[0].startsWith('2번을 보통으로 내릴까요?'));
  ok(!f.tg.some(([m]) => m === 'sendMessage' || m === 'editMessageText'), '글은 고치지 않는다');
});

Deno.test('다른 기사의 첫 누름 — 확정 줄은 하나만(앞 것을 걷고 새로)', () => {
  const once = withConfirm(KB(), 'down', A);
  const twice = withConfirm(once, 'down', C);
  strictEqual(twice.length, 2);
  deepStrictEqual(twice[1][0], { text: '3번 내림 확정', callback_data: `urg|down!|${C}` });
  deepStrictEqual(withoutConfirm(twice), KB());
});

Deno.test('취소 — DB 0회, 확정 줄만 걷는다', async () => {
  const f = fake();
  const kb = withConfirm(KB(), 'down', A);
  strictEqual(await handleUrgencyCallback(cbOf(`urg|x|${A}`, kb), f.deps), 'cancelled');
  strictEqual(f.rpc.length, 0);
  deepStrictEqual(f.tg, [['editMessageReplyMarkup', { chat_id: CHAT, message_id: 7, reply_markup: { inline_keyboard: KB() } }]]);
  strictEqual(f.answers[0], '취소했습니다.');
});

Deno.test('확정(내림) — DB 함수 한 번, 그 기사 버튼과 확정 줄을 걷고 새 한 줄 메시지', async () => {
  const f = fake({ data: { ok: true, did: 'down', title: '독파모 계획', subscribers: 'before_send', restored: false, hold_min: 8 } });
  const kb = withConfirm(KB(), 'down', B);
  strictEqual(await handleUrgencyCallback(cbOf(`urg|down!|${B}`, kb), f.deps), 'done');
  deepStrictEqual(f.rpc, [['operator_set_urgency', { p_news_id: B, p_to: '보통' }]]);
  const edit = f.tg.find(([m]) => m === 'editMessageReplyMarkup')!;
  deepStrictEqual((edit[1].reply_markup as { inline_keyboard: Keyboard }).inline_keyboard,
    [[{ text: '⬇ 1', callback_data: `urg|down|${A}` }, { text: '⬇ 3', callback_data: `urg|down|${C}` }]]);
  const sent = f.tg.filter(([m]) => m === 'sendMessage');
  strictEqual(sent.length, 1);
  strictEqual(sent[0][1].text, '✅ 내림: 독파모 계획 — 구독자 발송 전입니다');
  strictEqual(sent[0][1].chat_id, CHAT);
  ok(!('parse_mode' in sent[0][1]), '평문');
});

Deno.test('확정(올림) — 단계 1 함수는 「준비 안 됨」: 버튼 유지·확정 줄만 걷음', async () => {
  const f = fake({ data: { ok: false, reason: 'not_ready', to: '긴급' } });
  const kb: Keyboard = [[{ text: '⬆ 1', callback_data: `urg|up|${A}` }], [{ text: '1번 올림 확정', callback_data: `urg|up!|${A}` }, { text: '취소', callback_data: `urg|x|${A}` }]];
  strictEqual(await handleUrgencyCallback(cbOf(`urg|up!|${A}`, kb), f.deps), 'rejected');
  deepStrictEqual(f.rpc, [['operator_set_urgency', { p_news_id: A, p_to: '긴급' }]]);
  const edit = f.tg.find(([m]) => m === 'editMessageReplyMarkup')!;
  deepStrictEqual((edit[1].reply_markup as { inline_keyboard: Keyboard }).inline_keyboard, [[{ text: '⬆ 1', callback_data: `urg|up|${A}` }]]);
  ok(String(f.tg.find(([m]) => m === 'sendMessage')![1].text).startsWith('⏳ 준비 안 됨 — 올림은 아직 켜지지 않았습니다'));
});

Deno.test('DB 함수가 없으면(마이그레이션 전) 「준비 안 됨」', async () => {
  const f = fake({ error: { code: 'PGRST202', message: 'Could not find the function public.operator_set_urgency(p_news_id, p_to) in the schema cache' } });
  strictEqual(await handleUrgencyCallback(cbOf(`urg|down!|${A}`, withConfirm(KB(), 'down', A)), f.deps), 'not_done');
  const sent = f.tg.find(([m]) => m === 'sendMessage')!;
  ok(String(sent[1].text).startsWith('⏳ 준비 안 됨 — DB 함수가 아직 없습니다'));
  const edit = f.tg.find(([m]) => m === 'editMessageReplyMarkup')!;
  deepStrictEqual((edit[1].reply_markup as { inline_keyboard: Keyboard }).inline_keyboard, KB(), '⬇ 버튼은 남긴다');
  ok(isMissingFunction({ code: '42883' }));
  ok(!isMissingFunction({ code: '42501', message: 'permission denied for function operator_set_urgency' }));
});

Deno.test('rpc 예외·다른 오류 — 일반 오류 문구, 버튼 유지', async () => {
  for (const r of [new Error('net'), { error: { code: '42501', message: 'permission denied' } }]) {
    const f = fake(r as Error);
    strictEqual(await handleUrgencyCallback(cbOf(`urg|down!|${A}`), f.deps), 'not_done');
    strictEqual(String(f.tg.find(([m]) => m === 'sendMessage')![1].text), '⚠️ 처리 중 오류 — 대시보드에서 시도해 주세요.');
  }
});

Deno.test('조건 밖 거절 — 문구와 버튼 걷기', () => {
  const t = (r: Record<string, unknown>) => describeResult(r, '2');
  deepStrictEqual(t({ ok: false, reason: 'not_urgent', title: 'X', now: '보통' }),
    { line: '⚠️ 처리 안 함: X — 지금 긴급이 아닙니다(지금 보통, 이미 내렸을 수 있음)', drop: true });
  deepStrictEqual(t({ ok: false, reason: 'too_old', title: 'X' }),
    { line: '⚠️ 처리 안 함: X — 수집 7일이 지나 버튼으로는 바꾸지 않습니다(대시보드에서)', drop: true });
  deepStrictEqual(t({ ok: false, reason: 'not_found' }), { line: '⚠️ 처리 안 함: 2번 — 기사를 찾지 못했습니다(지워졌을 수 있음)', drop: true });
  strictEqual(t({ ok: false, reason: 'origin', title: 'X' }).drop, true);
  strictEqual(t({ ok: false, reason: '??' }).drop, false);
  strictEqual(describeResult(null, '').line, '⚠️ 처리 결과를 알 수 없습니다: 이 기사 — 대시보드에서 확인해 주세요');
});

Deno.test('성공 문구 — 발송 전 / 받았을 수 있음 / 큐에 없음 / 복원된 기사 / 올림(단계 2)', () => {
  const d = (x: Record<string, unknown>) => describeResult({ ok: true, did: 'down', title: '제목', ...x }, '1').line;
  strictEqual(d({ subscribers: 'before_send' }), '✅ 내림: 제목 — 구독자 발송 전입니다');
  strictEqual(d({ subscribers: 'maybe_sent' }), '✅ 내림: 제목 — 이미 받은 구독자가 있을 수 있습니다(등급·학습 기록만 바뀝니다)');
  strictEqual(d({ subscribers: 'not_queued' }), '✅ 내림: 제목 — 구독자 알림 대기열에 없던 기사입니다(등급·학습 기록만 바뀝니다)');
  ok(d({ subscribers: 'before_send', restored: true }).endsWith('이미 한 번 다시 올린 기사라, 또 올려도 구독자에게 다시 나가지 않습니다'));
  const u = (h: number) => describeResult({ ok: true, did: 'up', title: '제목', hold_min: h }, '1').line;
  strictEqual(u(8), '✅ 올림: 제목 — 다음 수집과 발송 보류를 거쳐 10~20분 안에 구독자에게 나갑니다');
  strictEqual(u(0), '✅ 올림: 제목 — 다음 수집(10분 안) 때 구독자에게 나갑니다');
  strictEqual(describeResult({ ok: true, did: 'up', title: '제목', hold_min: 0, fb_only: true }, '1').line,
    '✅ 올림(이미 긴급 — 학습 기록만 채움): 제목 — 다음 수집(10분 안) 때 구독자에게 나갑니다');
});

Deno.test('올림 거절(단계 2) — 네 이유 문구, 모두 그 기사 버튼을 걷는다', () => {
  const t = (r: Record<string, unknown>) => describeResult(r, '3');
  deepStrictEqual(t({ ok: false, reason: 'not_lowered', title: 'X', now: '보통' }),
    { line: '⚠️ 처리 안 함: X — 새 기준이 내린 기사가 아닙니다(지금 보통, 대시보드에서)', drop: true });
  deepStrictEqual(t({ ok: false, reason: 'already_restored', title: 'X', now: '긴급' }),
    { line: '⚠️ 처리 안 함: X — 이미 한 번 올려 구독자에게 보낸 기사입니다(지금 긴급)', drop: true });
  deepStrictEqual(t({ ok: false, reason: 'up_too_old', title: 'X' }),
    { line: '⚠️ 처리 안 함: X — 수집 70시간이 지나 올려도 구독자에게 나가지 않습니다(대시보드에서)', drop: true });
  deepStrictEqual(t({ ok: false, reason: 'already_urgent', title: 'X' }),
    { line: 'ℹ️ 이미 올린 기사입니다: X — 다음 수집 때 구독자에게 나갑니다', drop: true });
});

Deno.test('확정(올림, 단계 2 함수) — DB 함수에 긴급 한 번, 그 기사 ⬆과 확정 줄을 걷고 한 줄 메시지', async () => {
  const f = fake({ data: { ok: true, did: 'up', title: '제목', hold_min: 8, fb_only: false } });
  const kb: Keyboard = [[{ text: '⬆ 1', callback_data: `urg|up|${A}` }, { text: '⬆ 2', callback_data: `urg|up|${B}` }],
    [{ text: '1번 올림 확정', callback_data: `urg|up!|${A}` }, { text: '취소', callback_data: `urg|x|${A}` }]];
  strictEqual(await handleUrgencyCallback(cbOf(`urg|up!|${A}`, kb), f.deps), 'done');
  deepStrictEqual(f.rpc, [['operator_set_urgency', { p_news_id: A, p_to: '긴급' }]]);
  const edit = f.tg.find(([m]) => m === 'editMessageReplyMarkup');
  deepStrictEqual((edit![1].reply_markup as { inline_keyboard: Keyboard }).inline_keyboard,
    [[{ text: '⬆ 2', callback_data: `urg|up|${B}` }]]);
  strictEqual(f.tg.filter(([m]) => m === 'sendMessage').length, 1);
});

Deno.test('중복 update(표 insert 실패)로 온 확정 — 거절이면 새 메시지 없이 답만', async () => {
  const f = fake({ data: { ok: false, reason: 'not_urgent', title: 'X', now: '보통' } });
  strictEqual(await handleUrgencyCallback(cbOf(`urg|down!|${A}`), f.deps, true), 'rejected');
  strictEqual(f.tg.filter(([m]) => m === 'sendMessage').length, 0);
  strictEqual(f.answers.length, 1);
  const g = fake({ data: { ok: true, did: 'down', title: 'X', subscribers: 'maybe_sent' } });
  await handleUrgencyCallback(cbOf(`urg|down!|${A}`), g.deps, true);
  strictEqual(g.tg.filter(([m]) => m === 'sendMessage').length, 1, '처리했으면 중복 표시여도 알린다');
});

Deno.test('버튼 줄이 없는 메시지(오래된 알림) — 첫 누름은 안내만, DB 0회', async () => {
  const f = fake();
  strictEqual(await handleUrgencyCallback(cbOf(`urg|down|${A}`, null), f.deps), 'no_markup');
  strictEqual(f.rpc.length, 0);
  strictEqual(f.tg.length, 0);
});

Deno.test('모르는 urg 꼴 — DB 0회, 「알 수 없는 버튼」', async () => {
  const f = fake();
  strictEqual(await handleUrgencyCallback(cbOf(`urg|drop|${A}`), f.deps), 'unknown');
  strictEqual(f.rpc.length, 0);
  strictEqual(f.tg.length, 0);
  strictEqual(f.answers[0], '알 수 없는 버튼입니다.');
});

Deno.test('보조 — 번호 읽기·기사 버튼 걷기(빈 줄 제거)', () => {
  strictEqual(buttonNumber(KB(), 'down', C), '3');
  strictEqual(buttonNumber(KB(), 'down', '00000000-0000-0000-0000-000000000000'), '');
  const one: Keyboard = [[{ text: '⬇ 9', callback_data: `urg|down|${A}` }], [{ text: '기타', url: 'https://example.invalid/' }]];
  deepStrictEqual(withoutArticle(one, A), [[{ text: '기타', url: 'https://example.invalid/' }]]);
});
