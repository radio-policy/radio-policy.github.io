// ============================================================================
//  operator-webhook — 운영자 봇 긴급 알림의 등급 버튼(「⬇ N」, 단계 2의 「⬆」) 콜백
//  설계: local_docs/긴급도_임팩트기준_261210/초안_임팩트기준_261210.md 14-10·14-11·14-12 (단계 1 = 내림 버튼)
//
//  콜백 다섯 꼴(64바이트 안 — 기사 id는 uuid 36자, 가장 긴 「urg|down!|<uuid>」 46바이트):
//    urg|down|<id>   첫 누름 — 버튼 줄 끝에 「N번 내림 확정 · 취소」 한 줄을 덧붙일 뿐, DB 무접촉
//    urg|down!|<id>  확정 — DB 함수 operator_set_urgency(p_news_id, '보통') 한 번
//    urg|up|<id>     (단계 2) 첫 누름 — 「N번 올림 확정 · 취소」
//    urg|up!|<id>    (단계 2) 확정 — 같은 함수에 '긴급'. 단계 1 함수는 「준비 안 됨」을 돌려준다
//    urg|x|<id>      취소 — 확정 줄만 걷는다
//  올림·내림의 조건 판단은 전부 DB 함수가 한다(웹훅은 동사 → 목표 등급만 바꾼다 — 단계 2에서 이 파일을 다시 고치지 않게).
//  단계 2(2026-12-13, #346-보론)에서 고친 것은 결과 문구(describeResult)뿐 — 올림 갈래의 거절 이유 넷(not_lowered · already_restored ·
//  up_too_old · already_urgent)과 「학습 기록만 채움」(fb_only). 콜백 꼴·확인 순서·DB 호출 인자는 그대로다.
//  이 모듈은 텔레그램 입구(index.ts 입구 ①: 비밀 헤더 + 방 = 운영자 + 누른 사람 = 운영자) 안에서만 불린다.
//  서비스 키 입구(②)와 대시보드에는 이 동작이 없다.
// ============================================================================

export type Verb = 'down' | 'down!' | 'up' | 'up!' | 'x';
export type Button = { text: string; callback_data?: string; url?: string };
export type Keyboard = Button[][];

const URG_RE = /^urg\|(down!|down|up!|up|x)\|([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/;
const CONFIRM_RE = /^urg\|(down!|up!|x)\|/;

/** 이 콜백이 등급 버튼 몫인가(접두만 본다 — 꼴이 틀려도 이 모듈이 「알 수 없는 버튼」으로 답한다). */
export function isUrgencyData(data: unknown): boolean {
  return typeof data === 'string' && data.startsWith('urg|');
}

export function parseUrgencyData(data: unknown): { verb: Verb; id: string } | null {
  if (typeof data !== 'string' || new TextEncoder().encode(data).length > 64) return null;
  const m = data.match(URG_RE);
  return m ? { verb: m[1] as Verb, id: m[2] } : null;
}

/** 확정 줄 = 버튼이 전부 urg|down!·up!·x 인 줄. */
function isConfirmRow(row: Button[]): boolean {
  return row.length > 0 && row.every((b) => CONFIRM_RE.test(String(b.callback_data || '')));
}

export function withoutConfirm(kb: Keyboard): Keyboard {
  return kb.filter((row) => !isConfirmRow(row));
}

/** 그 기사의 첫 누름 버튼(「⬇ 3」)에서 번호를 읽는다. 없으면 ''. */
export function buttonNumber(kb: Keyboard, verb: 'down' | 'up', id: string): string {
  for (const row of kb) {
    for (const b of row) {
      if (b.callback_data === `urg|${verb}|${id}`) {
        const m = String(b.text || '').match(/(\d+)/);
        return m ? m[1] : '';
      }
    }
  }
  return '';
}

/** 확정 줄 하나만 — 있던 확정 줄은 걷고 끝에 새로 덧붙인다(다른 줄·버튼은 그대로). */
export function withConfirm(kb: Keyboard, verb: 'down' | 'up', id: string): Keyboard {
  const n = buttonNumber(kb, verb, id);
  const label = `${n ? n + '번 ' : ''}${verb === 'down' ? '내림' : '올림'} 확정`;
  return [...withoutConfirm(kb), [
    { text: label, callback_data: `urg|${verb}!|${id}` },
    { text: '취소', callback_data: `urg|x|${id}` },
  ]];
}

/** 처리가 끝난 기사의 버튼(⬇·⬆)과 확정 줄을 걷는다. 빈 줄은 뺀다. */
export function withoutArticle(kb: Keyboard, id: string): Keyboard {
  return withoutConfirm(kb)
    .map((row) => row.filter((b) => b.callback_data !== `urg|down|${id}` && b.callback_data !== `urg|up|${id}`))
    .filter((row) => row.length > 0);
}

/** DB 함수가 아직 없을 때(마이그레이션 전)의 오류인가 — PostgREST 스키마 캐시에 없음(PGRST202) 또는 Postgres 42883. */
export function isMissingFunction(err: unknown): boolean {
  const e = (err || {}) as { code?: string; message?: string };
  const code = String(e.code || '');
  return code === 'PGRST202' || code === '42883'
    || /could not find the function|function .* does not exist/i.test(String(e.message || ''));
}

type Result = {
  ok?: boolean; did?: string; reason?: string; title?: string; now?: string;
  restored?: boolean; subscribers?: string; hold_min?: number; fb_only?: boolean;
};

/** DB 함수 결과 → 운영자에게 보낼 한 줄 + 그 기사의 버튼을 걷을지. */
export function describeResult(r: Result | null, n: string): { line: string; drop: boolean } {
  const who = n ? `${n}번` : '이 기사';
  const title = String(r?.title || '').replace(/\s+/g, ' ').trim() || who;
  if (r?.ok && r.did === 'down') {
    let tail = r.subscribers === 'before_send'
      ? '구독자 발송 전입니다'
      : r.subscribers === 'not_queued'
        ? '구독자 알림 대기열에 없던 기사입니다(등급·학습 기록만 바뀝니다)'
        : '이미 받은 구독자가 있을 수 있습니다(등급·학습 기록만 바뀝니다)';
    if (r.restored) tail += ' · 이미 한 번 다시 올린 기사라, 또 올려도 구독자에게 다시 나가지 않습니다';
    return { line: `✅ 내림: ${title} — ${tail}`, drop: true };
  }
  if (r?.ok && r.did === 'up') {
    const tail = Number(r.hold_min || 0) > 0
      ? '다음 수집과 발송 보류를 거쳐 10~20분 안에 구독자에게 나갑니다'
      : '다음 수집(10분 안) 때 구독자에게 나갑니다';
    // fb_only = 이미 긴급(기계 경로가 바꿈)이라 등급은 두고 학습 기록만 채웠다 — 그 기록이 복원의 증거라 다음 수집이 보낸다(14-11 C1·C5)
    const head = r.fb_only ? '✅ 올림(이미 긴급 — 학습 기록만 채움)' : '✅ 올림';
    return { line: `${head}: ${title} — ${tail}`, drop: true };
  }
  const reason = String(r?.reason || '');
  if (reason === 'not_ready') return { line: `⏳ 준비 안 됨 — 올림은 아직 켜지지 않았습니다(${who})`, drop: false };
  // 올림 갈래의 거절(단계 2) — 모두 그 기사 버튼을 걷는다(다시 눌러도 같은 답)
  if (reason === 'not_lowered') {
    return { line: `⚠️ 처리 안 함: ${title} — 새 기준이 내린 기사가 아닙니다(지금 ${r?.now || '알 수 없음'}, 대시보드에서)`, drop: true };
  }
  if (reason === 'already_restored') {
    return { line: `⚠️ 처리 안 함: ${title} — 이미 한 번 올려 구독자에게 보낸 기사입니다(지금 ${r?.now || '알 수 없음'})`, drop: true };
  }
  if (reason === 'up_too_old') {
    return { line: `⚠️ 처리 안 함: ${title} — 수집 70시간이 지나 올려도 구독자에게 나가지 않습니다(대시보드에서)`, drop: true };
  }
  if (reason === 'already_urgent') {
    return { line: `ℹ️ 이미 올린 기사입니다: ${title} — 다음 수집 때 구독자에게 나갑니다`, drop: true };
  }
  if (reason === 'not_found') return { line: `⚠️ 처리 안 함: ${who} — 기사를 찾지 못했습니다(지워졌을 수 있음)`, drop: true };
  if (reason === 'not_urgent') {
    return { line: `⚠️ 처리 안 함: ${title} — 지금 긴급이 아닙니다(지금 ${r?.now || '알 수 없음'}, 이미 내렸을 수 있음)`, drop: true };
  }
  if (reason === 'too_old') return { line: `⚠️ 처리 안 함: ${title} — 수집 7일이 지나 버튼으로는 바꾸지 않습니다(대시보드에서)`, drop: true };
  if (reason === 'origin') return { line: `⚠️ 처리 안 함: ${title} — 수집 기사가 아닙니다(대시보드에서)`, drop: true };
  if (reason === 'bad_target') return { line: `⚠️ 처리 안 함: ${who} — 알 수 없는 등급`, drop: false };
  return { line: `⚠️ 처리 결과를 알 수 없습니다: ${who} — 대시보드에서 확인해 주세요`, drop: false };
}

export type Deps = {
  /** DB 함수 호출(서비스 키 클라이언트의 rpc). */
  rpc: (fn: string, args: Record<string, unknown>) => Promise<{ data: unknown; error: unknown }>;
  /** 텔레그램 Bot API 호출(운영자 봇). 실패는 삼킨다. */
  tg: (method: string, body: Record<string, unknown>) => Promise<unknown>;
  /** 콜백 답(answerCallbackQuery). */
  answer: (text: string) => Promise<unknown>;
};

type Callback = {
  data?: string;
  message?: { message_id?: number; chat?: { id?: number | string }; reply_markup?: { inline_keyboard?: Keyboard } };
};

/**
 * 등급 버튼 콜백 하나를 처리한다. index.ts가 권한(비밀 헤더 · 방 · 누른 사람)을 확인한 뒤에만 부른다.
 * dup = telegram_updates 중복 차단 insert가 실패한 콜백 — 이 콜백은 통과시키되(운영자 봇과 구독자 봇의 update_id가 한 표를 쓴다),
 * 같은 확정이 다시 와서 거절된 경우엔 새 메시지를 보내지 않는다.
 * 반환: 무엇을 했는지(시험용).
 */
export async function handleUrgencyCallback(cb: Callback, deps: Deps, dup = false): Promise<string> {
  const p = parseUrgencyData(cb.data);
  if (!p) { await deps.answer('알 수 없는 버튼입니다.'); return 'unknown'; }
  const chatId = cb.message?.chat?.id;
  const messageId = cb.message?.message_id;
  const kb: Keyboard | null = Array.isArray(cb.message?.reply_markup?.inline_keyboard)
    ? cb.message!.reply_markup!.inline_keyboard! : null;
  const setKb = async (next: Keyboard) => {
    if (chatId === undefined || !messageId) return;
    await deps.tg('editMessageReplyMarkup', {
      chat_id: chatId, message_id: messageId, reply_markup: { inline_keyboard: next },
    });
  };

  if (p.verb === 'down' || p.verb === 'up') {
    if (!kb) { await deps.answer('버튼 줄을 읽지 못했습니다 — 대시보드에서 바꿔 주세요.'); return 'no_markup'; }
    const n = buttonNumber(kb, p.verb, p.id);
    await setKb(withConfirm(kb, p.verb, p.id));
    await deps.answer(`${n ? n + '번을' : '이 기사를'} ${p.verb === 'down' ? '보통으로 내릴까요' : '긴급으로 올릴까요'}? 아래 「확정」을 누르세요.`);
    return 'confirm_shown';
  }
  if (p.verb === 'x') {
    if (kb) await setKb(withoutConfirm(kb));
    await deps.answer('취소했습니다.');
    return 'cancelled';
  }

  // 확정(down! / up!) — DB 함수 한 번. 조건 판단은 함수가 한다.
  const base = p.verb === 'down!' ? 'down' : 'up';
  const n = kb ? buttonNumber(kb, base, p.id) : '';
  let line = '';
  let drop = false;
  let rejected = false;
  try {
    const { data, error } = await deps.rpc('operator_set_urgency', {
      p_news_id: p.id, p_to: base === 'down' ? '보통' : '긴급',
    });
    if (error) {
      if (isMissingFunction(error)) {
        line = '⏳ 준비 안 됨 — DB 함수가 아직 없습니다(마이그레이션 전). 대시보드에서 바꿔 주세요.';
      } else {
        console.error('[등급 버튼 rpc 오류]', error);
        line = '⚠️ 처리 중 오류 — 대시보드에서 시도해 주세요.';
      }
    } else {
      const d = describeResult((data || null) as Result | null, n);
      line = d.line; drop = d.drop;
      rejected = !(data as Result | null)?.ok;
    }
  } catch (e) {
    console.error('[등급 버튼 실패]', e);
    line = '⚠️ 처리 중 오류 — 대시보드에서 시도해 주세요.';
  }
  if (kb) await setKb(drop ? withoutArticle(kb, p.id) : withoutConfirm(kb));
  await deps.answer(line);
  if (!(dup && rejected) && chatId !== undefined) {
    await deps.tg('sendMessage', { chat_id: chatId, text: line, disable_web_page_preview: true });
  }
  return rejected ? 'rejected' : (drop ? 'done' : 'not_done');
}
