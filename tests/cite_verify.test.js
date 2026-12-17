// node tests/cite_verify.test.js — supabase/functions/_shared/cite_verify.js 순수 로직 검증 (프레임워크 없음, 네트워크 없음)
// 픽스처는 2026-09-10 실제 자문(#155 사고)과 그때의 청크다.
var fs = require('fs');
var path = require('path');
var CV = require(path.join(__dirname, '..', 'supabase', 'functions', '_shared', 'cite_verify.js'));
var FX = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'cite_verify_fixture.json'), 'utf8'));
var C = FX.chunks;

var fails = 0, total = 0;
function eq(name, got, want) {
  total++;
  var g = JSON.stringify(got), w = JSON.stringify(want);
  if (g === w) console.log('ok    ' + name);
  else { fails++; console.log('FAIL  ' + name + '\n      got  ' + g + '\n      want ' + w); }
}
function ok(name, cond, extra) {
  total++;
  if (cond) console.log('ok    ' + name);
  else { fails++; console.log('FAIL  ' + name + (extra !== undefined ? '\n      ' + JSON.stringify(extra) : '')); }
}

(async function main() {
  // ── articleKey / docFamily ──
  eq('articleKey 조', CV.articleKey('50조(금지행위)'), '50조');
  eq('articleKey 조의', CV.articleKey('32조의14(판매점 선임에 대한 승낙 등)'), '32조의14');
  eq('articleKey 별표는 null', CV.articleKey('별표 3(주파수할당대가)'), null);
  eq('docFamily', CV.docFamily(C.c50_136.doc_name), '전기통신사업법');

  // ── mergeChunkTexts: 136→137 겹침(≈90자)이 한 번만 남는다 ──
  var merged = CV.mergeChunkTexts([C.c50_136.content, C.c50_137.content, C.c50_138.content]);
  ok('merge 겹침 제거', merged.indexOf('대가 등을 산정하는 행위') !== -1 && merged.split('대가 등을 산정').length === 2, merged.slice(900, 1100));
  ok('merge 5호·5호의2·②가 한 본문에', /\n5\.\s/.test(merged) && /\n5의2\.\s/.test(merged) && merged.indexOf('②') !== -1);
  eq('merge 겹침 없으면 줄바꿈으로', CV.mergeChunkTexts(['가나다라마바사아자차카타파하가나다라마바', '완전히 다른 본문입니다 완전히 다른 본문입니다']),
     '가나다라마바사아자차카타파하가나다라마바\n완전히 다른 본문입니다 완전히 다른 본문입니다');

  // ── lawNameBefore / resolveLaw ──
  var fams = ['전기통신사업법', '전기통신사업법 시행령', '방송통신사업 금지행위 등에 대한 업무처리규정', '전파법'];
  eq('법령명: 바로 앞 단어', CV.resolveLaw(CV.lawNameBefore('- 전기통신사업법 '), fams), '전기통신사업법');
  eq('법령명: 시행령은 법과 구분', CV.resolveLaw(CV.lawNameBefore('전기통신사업법 시행령 '), fams), '전기통신사업법 시행령');
  eq('법령명: 괄호 건너뛰고 긴 이름', CV.resolveLaw(CV.lawNameBefore('- 방송통신사업 금지행위 등에 대한 업무처리규정(방미통위고시 제2026-11호) '), fams), '방송통신사업 금지행위 등에 대한 업무처리규정');
  eq('법령명: 뒤 단어만 맞아도(업무처리규정)', CV.resolveLaw(CV.lawNameBefore('업무처리규정 '), fams), '방송통신사업 금지행위 등에 대한 업무처리규정');
  eq('법령명: 문장 속 이름', CV.resolveLaw(CV.lawNameBefore('실제 판례에서도 전기통신사업법 '), fams), '전기통신사업법');
  eq('법령명: 동법은 inherit', CV.lawNameBefore('동법 ').inherit, true);
  eq('법령명: 이름 없음(불릿 시작)', CV.lawNameBefore('- '), null);
  eq('법령명: 별칭', CV.resolveLaw(CV.lawNameBefore('정보통신망법 '), ['정보통신망 이용촉진 및 정보보호 등에 관한 법률']), '정보통신망 이용촉진 및 정보보호 등에 관한 법률');
  eq('법령명: 법만 있으면 inherit', CV.lawNameBefore('법 ').inherit, true);

  // ── parseSegment ──
  var p = CV.parseSegment('제50조(금지행위) 제1항 제5호·5호의2: 대리점·판매점을 통한 … 제50조제2항에 따라 원칙적으로 … 예외입니다. ');
  eq('parse 조', p.key, '50조');
  eq('parse 항 (두 언급 합산)', p.paras, [1, 2]);
  eq('parse 호', p.items, ['5', '5의2']);
  var p2 = CV.parseSegment('- 전기통신사업법 제32조의14(판매점 선임에 대한 승낙 등): 대리점은 … 제32조의4제5항에 따른 … 안 됩니다. ');
  eq('parse 첫 조가 주인공(뒤의 타 조 참조는 무시)', [p2.key, p2.paras], ['32조의14', []]);
  eq('parse 원문자 항은 조 바로 뒤만', CV.parseSegment('전파법 제5조① 무선국은 … ① 첫째 ② 둘째 ').paras, [1]);
  eq('parse 별표만', CV.parseSegment('전파법 시행령 별표 3에 따른 산정식 ').kind, 'annex');
  eq('parse 없음', CV.parseSegment('실무상 통상적입니다.').kind, 'none');

  // ── findCitations on the real answer ──
  var cites = CV.findCitations(FX.answer);
  eq('표시 3개', cites.length, 3);
  eq('1번: 사업법 32조의14', [cites[0].key, cites[0].lawText], ['32조의14', '전기통신사업법']);
  eq('2번: 50조 ①② 5·5의2 (법령명 없음)', [cites[1].key, cites[1].paras, cites[1].items, cites[1].lawText || null], ['50조', [1, 2], ['5', '5의2'], null]);
  eq('3번: 업무처리규정 11조 (앞 줄의 52조의3에 안 끌림)', [cites[2].key, cites[2].lawText], ['11조', '업무처리규정']);

  // ── checkCitation: 138 조각만 있던 그날 → 제1항 없음 = missing ──
  var thatDay = [C.c32_14, C.c50_138, C.c11];
  var r0 = CV.checkCitation(cites[0], thatDay, []);
  var r1 = CV.checkCitation(cites[1], thatDay, []);
  var r2 = CV.checkCitation(cites[2], thatDay, []);
  eq('그날: 32조의14 ok', r0.status, 'ok');
  eq('그날: 50조 missing(①·5호 없음)', r1.status, 'missing');
  ok('그날: missing 사유에 조문 일부', /50조 제1항 원문 없음/.test(r1.reason), r1.reason);
  eq('그날: 업무처리규정 11조 ok (문서 확정)', [r2.status, r2.lawDoc], ['ok', '방송통신사업 금지행위 등에 대한 업무처리규정']);
  // 전체가 있었다면 → ok
  var full = [C.c32_14, C.c50_136, C.c50_137, C.c50_138, C.c11];
  var r1f = CV.checkCitation(cites[1], full, []);
  eq('통째: 50조 ok', r1f.status, 'ok');
  ok('통째: 정본 텍스트에 ①②·5의2', /①/.test(r1f.text) && /\n5의2\.\s/.test(r1f.text));
  // 법령명이 다른 문서를 가리키면 missing
  var wrongLaw = CV.checkCitation(Object.assign({}, cites[0], { lawInfo: { candidates: ['전파법'] }, candidates: [{ key: '32조의14', paras: [], items: [], lawInfo: { candidates: ['전파법'] } }] }), full.concat([{ id: 1, doc_name: '전파법(법률)(제21065호)(20260102)', article_no: '29조(혼신)', chunk_index: 0, content: '제29조 …' }]), []);
  eq('법령명이 다른 문서: missing', wrongLaw.status, 'missing');
  ok('바꿔 쓴 설명은 verbatim이 아니다(겹침 <0.6)', CV.quoteOverlap(cites[0].segment, C.c32_14.content) < 0.6, CV.quoteOverlap(cites[0].segment, C.c32_14.content));

  // ── #155-보론3: 조문 통째 인용 + 교차참조 (2026-09-11 11:05 대시보드 답변에서 3/4 오판) ──
  var q50 = '대리점, 판매점 또는 그 밖에 전기통신사업자와의 협정에 따라 전기통신사업자와 이용자 간의 계약 체결(체결된 계약 내용을 변경하는 것을 포함한다) 등을 대리하는 자가 제1항제5호 및 제5호의2의 행위를 한 경우에 그 행위에 대하여 제52조제1항과 제53조를 적용할 때에는 전기통신사업자가 그 행위를 한 것으로 본다';
  var d1 = CV.findCitations('## 3. 핵심 쟁점 ② — 금지행위(제50조) 및 대리점·판매점 행위의 사업자 귀속\n\n' + q50 + '[원문 확인됨]고 규정되어 있습니다.');
  ok('통째 인용: 겹침 ≥0.9', CV.quoteOverlap(d1[0].segment, merged) >= 0.9, CV.quoteOverlap(d1[0].segment, merged));
  var r50 = CV.checkCitation(d1[0], full, []);
  eq('통째 인용: 교차참조(52·53조)에 안 끌리고 50조 verbatim ok', [r50.status, r50.key, r50.verbatim], ['ok', '50조', true]);
  var q11a = '전기통신사업자가 대리점등에 대하여 다음 각 호의 1과 같이 실질적인 사전 예방조치를 취하였음에도 불구하고 대리점등의 「전기통신사업법」 제50조제1항제5호 및 제5호의2의 규정을 위반한 행위가 발생한 경우 전기통신사업자는 「전기통신사업법」 제50조제2항 후단의 \'상당한 주의\'를 기울인 것으로 본다.';
  var q11b = '이동통신사업자 관련해서는 이동통신사업자가 대리점 또는 판매점에 대하여 다음 각 호와 같이 실질적인 사전 예방조치를 취하였음에도 불구하고 대리점 또는 판매점의 「전기통신사업법」 제32조의12제1항, 제32조의15제2항ㆍ제3항의 규정을 위반한 행위가 발생한 경우 이동통신사업자는 「전기통신사업법」 제52조의3제2항 후단의 \'상당한 주의와 감독을 게을리하지 아니한 경우\'로 본다';
  var d2 = CV.findCitations('방송통신사업 금지행위 등에 대한 업무처리규정 제11조는 다음과 같이 규정합니다.\n\n' + q11a + ' [원문 확인됨]\n\n' + q11b + ' [원문 확인됨]고 규정되어');
  var r11a = CV.checkCitation(d2[0], full, []), r11b = CV.checkCitation(d2[1], full, []);
  eq('11조 첫 문장(교차참조 50조)은 11조 verbatim', [r11a.status, r11a.key, r11a.verbatim], ['ok', '11조', true]);
  eq('11조 둘째 문장(앞 줄 못 봄, 교차참조 32조의12 등)도 verbatim으로 구제', [r11b.status, r11b.key, r11b.verbatim], ['ok', '11조', true]);
  // 바꿔 쓴 설명 + 앞 줄에만 조 번호: 앞 줄의 조가 후보에 든다
  var d3 = CV.findCitations('## 금지행위(제50조)\n\n대리점이 위반하면 제52조제1항을 적용할 때 사업자가 한 것으로 본다는 취지입니다. [원문 확인됨]');
  var r3 = CV.checkCitation(d3[0], full, []);
  eq('앞 줄 제목의 50조를 후보로(52조는 컨텍스트에 없음)', [r3.status, r3.key, !!r3.verbatim], ['ok', '50조', false]);
  // 후보가 전부 컨텍스트에 없고 바꿔 쓴 문장이면 missing
  var d4 = CV.findCitations('제52조의3제2항에 따라 이통사가 면책됩니다. [원문 확인됨]');
  eq('후보 전부 없음 + 바꿔 씀: missing', CV.checkCitation(d4[0], full, []).status, 'missing');
  // 종합: verbatim은 Haiku에 안 보낸다
  var sentItems = null;
  var vv = await CV.verifyCitations({ answer: '## 금지행위(제50조)\n\n' + q50 + '[원문 확인됨]', chunks: full, callHaiku: async function (s, u) { sentItems = u; return '[]'; } });
  eq('verbatim은 판정 생략', [vv.verdicts[0].status, vv.verdicts[0].verbatim, sentItems], ['ok', true, null]);
  // 단항 조문에 "제1항"이라고 써도 항 검사로 잡지 않는다 (내용을 안 옮겨 noclaim으로 끝난다 — #169-보론5)
  var single = CV.checkCitation(CV.findCitations('업무처리규정 제11조 제1항: 상당한 주의 [원문 확인됨]')[0], [C.c11], []);
  eq('단항 조문의 항 표기는 허용(항 검사로 missing 안 됨)', [single.status, /제1항 원문 없음/.test(single.reason || '')], ['noclaim', false]);
  // 별표
  var an = CV.findCitations('전파법 시행령 별표 3의 산식에 따르면 … [원문 확인됨]')[0];
  eq('별표 있음', CV.checkCitation(an, [], ['전파법 시행령 별표 3']).status, 'ok');
  eq('별표 없음', CV.checkCitation(an, [], ['전파법 시행령 별표 12']).status, 'missing');
  eq('별표 12는 별표 1이 아니다', CV.checkCitation(CV.findCitations('별표 1에 따라 [원문 확인됨]')[0], [], ['전파법 시행령 별표 12']).status, 'missing');
  eq('인용 못 읽으면 unparsed', CV.checkCitation(CV.findCitations('그렇습니다. [원문 확인됨]')[0], full, []).status, 'unparsed');

  // ── pseudoChunksFromPrompt ──
  var prompt = '…\n■ 전파법 제16조(재할당) [원문 확인됨]\n① 과기정통부장관은 …\n\n■ 전파법 시행령 제18조(재할당) [원문 확인됨]\n① 법 제16조제1항 …\n→ 핵심 기한\n\n■ 전파법 제24조 제2항 — 무선국 자기적합확인 [원문 확인됨]\n② 제1항에도 …';
  var ps = CV.pseudoChunksFromPrompt(prompt);
  eq('프롬프트 핵심 조문 3개', ps.map(function (x) { return [CV.docFamily(x.doc_name), x.article_no]; }), [['전파법', '16조'], ['전파법 시행령', '18조'], ['전파법', '24조']]);
  var pc = CV.checkCitation(CV.findCitations('전파법 시행령 제18조에 따라 만료 6개월 전 신청 [원문 확인됨]')[0], ps, []);
  // 프롬프트 핵심 조문도 대조 대상에 든다 — missing이 아니라 문서·조가 확정된다(내용을 안 옮겨 noclaim)
  eq('프롬프트 조문 인용은 대조 대상(missing 아님)', [pc.status, pc.key, pc.lawDoc], ['noclaim', '18조', '전파법 시행령']);

  // ── expandArticles (fetchArticle 가짜) ──
  var store = { '전기통신사업법(법률)(제21652호)(20260519)|50조': [C.c50_136, C.c50_137, C.c50_138], '전기통신사업법(법률)(제21652호)(20260519)|32조의14': [C.c32_14] };
  var calls = 0;
  var fetchArticle = async function (doc, key) { calls++; return store[doc + '|' + key] || []; };
  var ex = await CV.expandArticles([C.c50_138, C.c32_14, C.c11, { id: 9, doc_name: '뉴스.md', content: '기사' }], fetchArticle, {});
  eq('보강: 50조 1건', ex.expanded, 1);
  eq('보강: 추가 id 136·137', ex.addedIds, [27303, 27304]);
  eq('보강: 원소 수 유지(같은 조 중복 없음)', ex.chunks.length, 4);
  ok('보강: 첫 원소가 전문', ex.chunks[0]._full === true && /제50조\(금지행위\)\n①/.test(ex.chunks[0].content) && /③ 제1항에 따른/.test(ex.chunks[0].content));
  ok('보강: 뉴스 청크는 그대로', ex.chunks[3].content === '기사');
  // 예산 0이면 아무것도 안 붙는다
  var ex0 = await CV.expandArticles([C.c50_138], fetchArticle, { maxAddedChunks: 0 });
  eq('보강 예산 0', [ex0.expanded, ex0.addedIds], [0, []]);
  // 같은 조 두 조각이 검색됐으면 하나로 합쳐진다
  var ex2 = await CV.expandArticles([C.c50_136, C.c50_138], fetchArticle, {});
  eq('같은 조 두 조각 → 1개', [ex2.chunks.length, ex2.addedIds], [1, [27304]]);
  // 상한: 조각 4개 초과 조문은 검색된 조각 + 앞쪽만
  var big = []; for (var i = 0; i < 9; i++) big.push({ id: 100 + i, doc_name: 'D', article_no: '7조(긴)', chunk_index: i, content: '조각' + i + ' 본문본문본문본문본문본문본문본문본문본문본문본문본문본문' });
  var ex3 = await CV.expandArticles([big[7]], async function () { return big; }, { maxChunksPerArticle: 4 });
  ok('긴 조문: 검색 조각 포함 + 생략 안내', ex3.chunks[0]._full === false && /조각7/.test(ex3.chunks[0].content) && /중략/.test(ex3.chunks[0].content) && /9조각 중 5조각/.test(ex3.chunks[0].content), ex3.chunks[0].content);

  // ── verifyCitations 종합 (가짜 Haiku) ──
  var judged = null;
  var fakeHaiku = async function (system, user) { judged = user; return '```json\n[{"id":1,"verdict":"일치","reason":""},{"id":2,"verdict":"불일치","reason":"주체가 이통사인데 대리점으로 씀"},{"id":3,"verdict":"판단불가","reason":""}]\n```'; };
  var v = await CV.verifyCitations({ answer: FX.answer, chunks: full, annexSources: [], callHaiku: fakeHaiku });
  eq('종합: 판정 3건 상태', v.verdicts.map(function (x) { return x.status; }), ['ok', 'mismatch', 'unclear']);
  // 표시는 세 상태(#176): 확인됨 / 원문 없음(missing·그 밖) / 원문과 다름(mismatch, 판정기 메모). 갈래는 verdict.status 에도 남는다.
  eq('종합: 바뀐 표시 2개(불일치·판단불가)', v.changed, 2);
  ok('종합: 50조 표시가 미확인 문구로(대조한 조문 + 메모, #286-보론)', v.verdicts[1].status === 'mismatch'
     && /예외입니다\. \[원문 미확인 — 법령 이름 없음 → 전기통신사업법 제50조제1항·제2항제5호·제5호의2와 대조해 판정기가 다르다고 봄\(직접 확인\): 주체가/.test(v.answer) && v.answer.indexOf('[원문 확인됨, 참조4]') === -1, v.answer.match(/\[원문 미확인[^\]]*\]/g));
  ok('종합: 법령 이름 없는 초록은 대조한 조문으로 채움(#286-보론), 판단불가는 미확인 + 대조 조문', v.verdicts[2].status === 'unclear'
     && /\[원문 확인됨: [^\]]*제\d+조[^\]]*\] 즉 명칭이/.test(v.answer) && v.answer.indexOf('[원문 확인됨] 즉 명칭이') === -1
     && /인정합니다\. \[원문 미확인 — 자동 대조 못 함, 직접 확인: [^\]]*제\d+조[^\]]*\]/.test(v.answer) && v.answer.indexOf('[원문 확인됨, 참조1]') === -1, v.answer.match(/\[원문[^\]]*\]/g));
  ok('종합: Haiku에 원문·인용문 3항목', /### 항목 3/.test(judged) && /\[원문\]\n제50조\(금지행위\)/.test(judged));
  // 그날 상황: 50조 missing → Haiku에는 2건만, 표시는 미확인 문구
  var v2 = await CV.verifyCitations({ answer: FX.answer, chunks: thatDay, annexSources: [], callHaiku: async function (s, u) { judged = u; return '[{"id":1,"verdict":"일치"},{"id":2,"verdict":"일치"}]'; } });
  eq('그날: 상태', v2.verdicts.map(function (x) { return x.status; }), ['ok', 'missing', 'ok']);
  // #286부터 이름 없는 참조(앞 법령 이어받음)의 원문 없음에는 어느 법령으로 봤는지 붙는다
  ok('그날: 원문 없음 문구(없는 항 + 조문 일부만 + 법령 추측)', /\[원문 미확인 — 검색 자료에 전기통신사업법 제50조제1항 없음\(조문 일부만 검색됨\) \(법령 이름 없음 → 전기통신사업법으로 봄\)\]/.test(v2.answer) && v2.answer.indexOf('[원문 확인됨, 참조4]') === -1, v2.answer.match(/\[원문 없음[^\]]*\]/g));
  ok('그날: Haiku 2항목', /### 항목 2/.test(judged) && !/### 항목 3/.test(judged));
  // Haiku 실패는 fail-closed — 판정 대상이던 인용은 전부 unjudged (#169-보론5, 종전에는 ok 유지)
  var v3 = await CV.verifyCitations({ answer: FX.answer, chunks: full, annexSources: [], callHaiku: async function () { throw new Error('boom'); } });
  eq('Haiku 실패: 판정 대상 전건 unjudged', [v3.changed, v3.answer === FX.answer, v3.verdicts.map(function (x) { return x.status; })],
     [3, false, ['unjudged', 'unjudged', 'unjudged']]);
  // callHaiku 없음 → 대조(2안)는 하되 판정 대상은 초록으로 두지 않는다
  var v4 = await CV.verifyCitations({ answer: FX.answer, chunks: thatDay, annexSources: [] });
  eq('판정기 없이 대조만: 판정 대상은 unjudged', v4.verdicts.map(function (x) { return x.status; }), ['unjudged', 'missing', 'unjudged']);
  eq('표시 없는 답변은 무변경', (await CV.verifyCitations({ answer: '표시 없음', chunks: full })).changed, 0);

  // ── #155-보론5: 꼬리표가 제목 줄에 붙고 내용은 그 아래 (11:20 대시보드 답변 — Haiku가 "번호만 표기"로 불일치 판정) ──
  var h = '**② 전기통신사업법 제32조의14(판매점 선임에 대한 승낙 등) [원문 확인됨]**\n① 대리점은 이동통신사업자의 서면에 의한 사전승낙 없이는 판매점을 선임할 수 없으며, 사전승낙을 받지 아니한 자와 이동통신사업자와 이용자 간의 계약 체결 등에 관한 거래를 하여서는 아니 됩니다. 즉, 대리점이 어떤 자를 판매점으로 기능시키려면 사전 서면승낙이 있어야 합니다.\n③ 이동통신사업자는 사전승낙의 거부·지연·철회 요건과 기준을 미리 공지해야 합니다.\n\n**③ 위반 시 제재**';
  var hc = CV.findCitations(h);
  ok('제목 줄 표시: 뒤 문단이 after로 잡힘', /① 대리점은/.test(hc[0].after) && !/위반 시 제재/.test(hc[0].after), hc[0].after);
  var hr = CV.checkCitation(hc[0], full, []);
  eq('제목 줄 표시: 32조의14 ok, 인용문은 뒤 문단', [hr.status, hr.key, /① 대리점은/.test(hr.claim)], ['ok', '32조의14', true]);
  var judgedClaim = null;
  await CV.verifyCitations({ answer: h, chunks: full, callHaiku: async function (s, u) { judgedClaim = u; return '[{"id":1,"verdict":"일치"}]'; } });
  ok('제목 줄 표시: Haiku에는 뒤 문단이 간다(제목만 보내지 않음)', judgedClaim === null || /① 대리점은/.test(judgedClaim), judgedClaim);
  // 앞·뒤 모두 내용이 없으면 대조할 주장이 없다 → noclaim(초록 아님, #169-보론5)
  var only = CV.checkCitation(CV.findCitations('전기통신사업법 제32조의14 [원문 확인됨]\n\n다음 절')[0], full, []);
  eq('번호만 표시: 대조할 내용 없음(noclaim)', [only.status, !!only.verbatim], ['noclaim', false]);

  // ── #155-보론6: 꼬리표 안에 대상을 적는 형식 ──
  var t1 = CV.findCitations('**② 판매점 선임 사전승낙 [원문 확인됨: 전기통신사업법 제32조의14제1항]**\n① 대리점은 이동통신사업자의 서면에 의한 사전승낙 없이는 판매점을 선임할 수 없습니다.');
  eq('꼬리표 대상: 32조의14 ①, 법령명', [t1[0].key, t1[0].paras, t1[0].lawText, t1[0].candidates[0].fromTag], ['32조의14', [1], '전기통신사업법', true]);
  eq('꼬리표 대상: 제목 줄이라도 ok', CV.checkCitation(t1[0], full, []).status, 'ok');
  // 인용문 안의 교차참조(제52조)보다 꼬리표의 대상(제50조)이 우선
  var t2 = CV.findCitations('대리점이 위반하면 제52조제1항을 적용할 때 사업자가 한 것으로 본다는 취지입니다. [원문 확인됨: 전기통신사업법 제50조제2항]');
  eq('꼬리표 대상 우선(52조 아님)', [CV.checkCitation(t2[0], full, []).status, CV.checkCitation(t2[0], full, []).key], ['ok', '50조']);
  // 꼬리표 대상이 컨텍스트에 없으면 missing, 바뀐 표시에 대상이 남는다
  var t3 = await CV.verifyCitations({ answer: '이통사가 면책됩니다. [원문 확인됨: 전기통신사업법 제52조의3제2항]', chunks: full });
  eq('꼬리표 대상 없음 → missing + 대상 표기', [t3.verdicts[0].status, t3.answer], ['missing', '이통사가 면책됩니다. [원문 미확인 — 검색 자료에 전기통신사업법 제52조의3제2항 없음]']);
  // 꼬리표에 엉뚱한 조를 적었지만 인용문이 다른 조문 그대로면 겹침이 바로잡는다
  var t4 = CV.checkCitation(CV.findCitations(q50 + ' [원문 확인됨: 전기통신사업법 제32조의14]')[0], full, []);
  eq('꼬리표 오기 + 통째 인용: 겹치는 50조로 교정', [t4.status, t4.key, t4.verbatim], ['ok', '50조', true]);
  // 별표 대상
  eq('꼬리표 별표 대상', CV.checkCitation(CV.findCitations('산식은 이렇습니다 [원문 확인됨: 전파법 시행령 별표 3]')[0], [], ['전파법 시행령 별표 3']).status, 'ok');
  // 옛 형식은 종전대로
  eq('옛 형식 무변화', CV.findCitations(FX.answer).map(function (x) { return x.key; }), ['32조의14', '50조', '11조']);

  // ── #155-보론7: 표시 없는 통째 인용에 표시 자동 부착 (11:39 답변 — 표시 0개) ──
  var noTag = '## 2. 핵심 근거조문 — 전기통신사업법 제32조의14\n\n대리점은 이동통신사업자의 서면에 의한 사전승낙 없이는 판매점을 선임할 수 없으며, 사전승낙을 받지 아니한 자와 이동통신사업자와 이용자 간의 계약 체결 등에 관한 거래를 하여서는 아니 된다\n\n는 것이 제1항의 핵심입니다. 질문의 개인사업자가 판매점을 관리한다면 위반 소지가 있습니다.\n\n| 시나리오 | 판단 |\n|---|---|\n| 사전승낙 없음 | 위반 소지 |\n\n' + q50 + '고 규정되어 있습니다.';
  var at = CV.autoTagVerbatim(noTag, full);
  // VERBATIM_MIN 0.6 → 0.85 (#169-보론5): 32조의14 문단은 겹침 0.750이라 '원문 그대로'가 아니다 → 표시를 붙이지 않는다.
  var ov32 = CV.quoteOverlap('대리점은 이동통신사업자의 서면에 의한 사전승낙 없이는 판매점을 선임할 수 없으며, 사전승낙을 받지 아니한 자와 이동통신사업자와 이용자 간의 계약 체결 등에 관한 거래를 하여서는 아니 된다', C.c32_14.content);
  eq('자동 부착: 통째 인용 1문단(32조의14 문단은 겹침 0.75 < 0.85)', at.added, 1);
  ok('자동 부착: 50조만 표시, 32조의14 문단·제목·표·설명 문단은 그대로', ov32 < 0.85 && CV.quoteOverlap(q50, merged) >= 0.85 && /본다고 규정되어 있습니다\. \[원문 확인됨: 전기통신사업법 제50조\]/.test(at.answer) && !/아니 된다 \[원문/.test(at.answer) && !/핵심 근거조문[^\n]*\[원문/.test(at.answer) && !/위반 소지가 있습니다\. \[/.test(at.answer) && !/\| 판단 \|[^\n]*\[/.test(at.answer), [ov32, at.answer]);
  var av = await CV.verifyCitations({ answer: noTag, chunks: full, callHaiku: async function () { throw new Error('호출되면 안 됨'); } });
  eq('자동 부착 뒤 검증: 1건 verbatim ok, Haiku 없음', [av.autoTagged, av.verdicts.map(function (v) { return v.status + ':' + v.key + ':' + v.verbatim; })], [1, ['ok:50조:true']]);
  eq('autoTag=false면 안 붙인다', (await CV.verifyCitations({ answer: noTag, chunks: full, autoTag: false })).autoTagged, 0);
  eq('이미 표시 있는 문단은 안 건드림', CV.autoTagVerbatim(q50 + ' [원문 확인됨: 전기통신사업법 제50조제2항]', full).added, 0);
  eq('근거 없으면 무변화', CV.autoTagVerbatim(noTag, []).added, 0);

  // ── 오지정 방지 (#169-보론4) — 실측: 위치정보법 제9조제5항 문장에 '제5조의2'가 붙었다 ──
  //  ① 거의 같은 문언이 두 조문에 있으면 단정하지 않는다  ② 옆 문단의 모델 표시와 어긋나면 붙이지 않는다
  var twinDoc = '위치정보의 보호 및 이용 등에 관한 법률(법률)(제20000호)(20260101)';
  var twinBody = '제1항에 따른 신고 또는 제3항제3호에 해당하는 사항에 대한 변경신고를 받은 경우 그 내용을 검토하여 이 법에 적합하면 신고를 수리하여야 한다';
  var twin5 = { id: 901, doc_name: twinDoc, article_no: '5조의2(소상공인등의 위치기반서비스사업 신고)', chunk_index: 1,
                content: '제5조의2\n④ ' + twinBody + '.' };
  var twin9 = { id: 902, doc_name: twinDoc, article_no: '9조(위치기반서비스사업의 신고)', chunk_index: 2,
                content: '제9조\n⑤ ' + twinBody + '.' };
  eq('오지정 방지: 쌍둥이 조문이면 자동 부착 안 함',
     CV.autoTagVerbatim('방미통위는 ' + twinBody, [twin5, twin9]).added, 0);
  eq('오지정 방지: 옆 문단 모델 표시와 어긋나면 안 붙임',
     CV.autoTagVerbatim(twinBody + '\n\n. [원문 확인됨: 동법 제9조제5항]', [twin5]).added, 0);
  eq('오지정 방지: 옆 문단 표시와 같은 조문이면 붙인다',
     CV.autoTagVerbatim(twinBody + '\n\n. [원문 확인됨: 동법 제5조의2제4항]', [twin5]).added, 1);

  // ── 역참조 발췌 (#155-보론4) ──
  var art20 = { id: 27210, doc_name: C.c50_136.doc_name, article_no: '20조(등록의 취소 등)', chunk_index: 35, content: '제20조(등록의 취소 등)\n① 과학기술정보통신부장관은 기간통신사업자가 다음 각 호의 어느 하나에 해당하면 그 등록의 전부 또는 일부를 취소하거나 1년 이내의 기간을 정하여 사업의 전부 또는 일부의 정지를 명할 수 있다.\n1.  속임수나 그 밖의 부정한 방법으로 등록을 한 경우\n5의2.  제32조의4제5항에 따른 관리ㆍ감독 또는 같은 조 제6항에 따른 모니터링을 소홀히 하여 타인의 명의를 사용하거나 그 밖의 부정한 방법으로 전기통신역무 제공계약이 대통령령으로 정하는 기준 이상 다수 체결된 경우' };
  var art51 = { id: 27306, doc_name: C.c50_136.doc_name, article_no: '51조(사실조사 등)', chunk_index: 139, content: '제51조(사실조사 등)\n① 방송미디어통신위원회는 … 제32조의14제1항ㆍ제3항ㆍ제5항, 제32조의15제2항ㆍ제3항 또는 제50조제1항을 위반한 행위가 있다고 인정하면 … 조사를 하게 할 수 있다.\n② …\n4.  제2호의 대리점ㆍ판매점을 제외하고 그 밖에 전기통신사업자의 업무를 위탁받아 취급하는 자' };
  var art32_40 = { id: 9, doc_name: C.c50_136.doc_name, article_no: '99조(가짜)', chunk_index: 300, content: '제99조 이 조는 제32조의40을 인용한다' };
  var bu = { id: 10, doc_name: C.c50_136.doc_name, article_no: '부칙 제21652호(20260519)', chunk_index: 400, content: '부칙 제1조 제32조의4의 개정규정은 …' };
  var citingStore = { '32조의4': [art20, bu, art32_40], '32조의14': [art51], '50조': [art51] };
  var fetchCiting = async function (doc, key) { return citingStore[key] || []; };
  ok('citeRegex: 32조의4는 32조의40과 구분', CV.citeRegex('32조의4').test('제32조의4제5항') && !CV.citeRegex('32조의4').test('제32조의40'));
  ok('citeRegex: 32조는 32조의4와 구분', CV.citeRegex('32조').test('제32조제1항') && !CV.citeRegex('32조').test('제32조의4'));
  eq('excerptAround: 인용 줄만', CV.excerptAround(art20.content, CV.citeRegex('32조의4'), 300).slice(0, 12), '5의2.  제32조의4');
  var ce = await CV.buildCitingExcerpts([C.c32_14, C.c50_138, { id: 27241, doc_name: C.c50_136.doc_name, article_no: '32조의4(부정이용)', chunk_index: 74, content: '…' }], fetchCiting, {});
  eq('역참조: 20조·51조 2건(부칙·자기참조 제외, 51조 중복 1회)', ce.chunks.map(function (x) { return CV.articleKey(x.article_no); }), ['51조', '20조']);
  ok('역참조: 블록 텍스트에 제목·인용 문장', /\[역참조 1\] .*제51조\(사실조사 등\) — 제32조의14 인용/.test(ce.text) && /제20조\(등록의 취소 등\) — 제32조의4 인용\n5의2\.  제32조의4제5항/.test(ce.text), ce.text);
  eq('역참조: 원본 조각 id', ce.ids, [27306, 27210]);
  // 발췌 의사청크로 검증이 통과한다(호 줄이 발췌에 있음)
  var d20 = CV.findCitations('전기통신사업법 제20조 제1항 제5호의2: 관리·감독을 소홀히 하면 등록취소·영업정지 사유 [원문 확인됨]');
  eq('발췌만으로 20조①5호의2 인용 ok', CV.checkCitation(d20[0], full.concat(ce.chunks), []).status, 'ok');
  eq('발췌에 없는 호는 missing', CV.checkCitation(CV.findCitations('전기통신사업법 제20조 제1항 제3호 [원문 확인됨]')[0], full.concat(ce.chunks), []).status, 'missing');
  eq('역참조 없음', (await CV.buildCitingExcerpts([C.c11], fetchCiting, {})).text, '');
  eq('역참조 상한 total', (await CV.buildCitingExcerpts([C.c32_14, C.c50_138, { id: 27241, doc_name: C.c50_136.doc_name, article_no: '32조의4(부정이용)', chunk_index: 74, content: '…' }], fetchCiting, { maxTotal: 1 })).chunks.length, 1);

  // ── #176: 토막 문단 표시 — 인용문 문단 뒤 토막("을 명시하고 있습니다.")에 붙은 표시는 앞 문단을 인용문으로 쓰고, 같은 조 표시가 이미 있으면 중복 삭제 ──
  var stub = '시행령이 금지 사유를 구체화합니다.\n\n' + q50 + ' [원문 확인됨: 전기통신사업법 제50조]\n\n고 하면서,\n\n1. 첫째 사유, 2. 둘째 사유, 3. 셋째 사유를 아주 길게 열거하고 있는 문단입니다\n\n을 명시하고 있습니다. [원문 확인됨: 전기통신사업법 제50조제1항]\n\n## 다음 절\n\n결합판매 관련 별도 고시가 적용됩니다.';
  var sc = CV.findCitations(stub);
  ok('토막 표시: 앞 문단이 인용문(뒤 절 아님)', sc.length === 2 && /셋째 사유/.test(sc[1].claimOverride || '') && !/결합판매/.test(sc[1].claimOverride || ''), sc[1] && sc[1].claimOverride);
  var stub2 = q50 + ' [원문 확인됨: 전기통신사업법 제50조]\n\n을 규정합니다. [원문 확인됨: 전기통신사업법 제50조제1항]';
  var sv = await CV.verifyCitations({ answer: stub2, chunks: full, callHaiku: async function () { return '[{"id":1,"verdict":"일치"}]'; } });
  eq('토막 표시 중복: 직전 문단에 같은 조 표시 → dup 삭제', [sv.verdicts.map(function (x) { return x.status; }), /을 규정합니다\.$/.test(sv.answer.trim())], [['ok', 'dup'], true]);
  ok('citedDocs: 확인된 문서 목록', Array.isArray(sv.citedDocs) && sv.citedDocs.length === 1 && /전기통신사업법/.test(sv.citedDocs[0]), sv.citedDocs);

  // ── #230: 역참조 — 다른 법령 조문 오인 제외·정의 조문 제외·제재 조문 별도 칸(2026-09-26 96760b6b 재현 기반) ──
  [['「정보통신망 이용촉진 및 정보보호 등에 관한 법률」', true], ['… 및 같은 법 ', true], ['법 ', true], ['이 법 ', false],
   ['법 제89조의2, 제89조의3 및 ', true], ['「전자정부법」 제36조제1항 및 ', true], ['「위치정보의 보호 및 이용 등에 관한 법률 시행령」(이하 "영"이라 한다) ', true],
   ['전파법 ', true], ['업무처리규정 ', true], ['방법 ', false], ['① 과학기술정보통신부장관은 ', false],
   ['방송미디어통신위원회는 제32조의12제1항, 제32조의13제2항ㆍ제3항ㆍ제5항, ', false], ['제52조제1항과 ', false], ['전기통신사업자와 ', false]
  ].forEach(function (t) { eq('isOtherLawRef ' + JSON.stringify(t[0]), CV.isOtherLawRef(t[0]), t[1]); });
  eq('selfCiteIndexes: 같은 법 제52조는 자기 법령 아님', CV.selfCiteIndexes('「정보통신망 이용촉진 및 정보보호 등에 관한 법률」제45조의3에 따른 정보보호 최고책임자 및 같은 법 제52조에 따른 한국인터넷진흥원', '52조'), []);
  eq('selfCiteIndexes: 제52조제1항에 따른 명령', CV.selfCiteIndexes('① 과학기술정보통신부장관은 제52조제1항에 따른 명령을', '52조'), [15]);
  ok('isSanctionTitle', CV.isSanctionTitle('104조(과태료)') && CV.isSanctionTitle('52조의3(이동통신사업자 등에 대한 과징금 부과)') && CV.isSanctionTitle('95조의2(벌칙)')
     && !CV.isSanctionTitle('51조(사실조사 등)') && !CV.isSanctionTitle('106조(벌칙 적용에서 공무원 의제)'));
  var DOC = '전기통신사업법(법률)(제21652호)(20260519)';
  var t2 = { id: 97064, doc_name: DOC, article_no: '2조(정의)', chunk_index: 4, content: '24. "대리점"이란 …' };
  var t3214 = { id: 97140, doc_name: DOC, article_no: '32조의14(판매점 선임에 대한 승낙 등)', chunk_index: 80, content: '① 대리점은 …' };
  var r51 = { id: 97187, doc_name: DOC, article_no: '51조(사실조사 등)', chunk_index: 127, content: '① 방송미디어통신위원회는 … 제32조의14제1항ㆍ제3항ㆍ제5항 … 조사를 하게 할 수 있다.' };
  var r5203 = { id: 97199, doc_name: DOC, article_no: '52조의3(이동통신사업자 등에 대한 과징금 부과)', chunk_index: 139, content: '① 방송미디어통신위원회는 이동통신사업자 … 제32조의14제3항 … 을 위반한 경우에는 … 100분의 3 이하에 해당하는 금액을 과징금으로 부과할 수 있다.' };
  var r104a = { id: 97286, doc_name: DOC, article_no: '104조(과태료)', chunk_index: 226, content: '④ 다음 각 호의 어느 하나에 해당하는 자에게는 1천500만원 이하의 과태료를 부과한다.\n1. 제32조의13제4항을 위반하여 표준 협정서를 신고하지 아니한 자\n⑤ 다음 각 호의 어느 하나에 해당하는 자에게는 1천만원 이하의 과태료를 부과한다.\n1. 제10조제2항에 따른 신고를 하지 아니한 자' };
  var r104b = { id: 97288, doc_name: DOC, article_no: '104조(과태료)', chunk_index: 228, content: '4의10. 제32조의13제9항에 따른 점검을 거부한 자\n4의11. 제32조의14제1항에 따른 사전승낙을 받지 아니하고 대리점과 … 거래를 한 자\n4의12. 제32조의14제1항을 위반하여 이동통신사업자의 사전승낙을 받지 아니한 자와 거래를 한 자' };
  var rOther = { id: 97104, doc_name: DOC, article_no: '22조의5(부가통신사업자의 불법촬영물 등 유통방지)', chunk_index: 60, content: '2. 「정보통신망 이용촉진 및 정보보호 등에 관한 법률」 제32조의14에 따른 기관' };
  var rReview = { id: 97300, doc_name: DOC, article_no: '105조의2(규제의 재검토)', chunk_index: 240, content: '3. 제32조의14에 따른 사전승낙: 2025년 1월 1일' };
  var citedKeys = [];
  var store230 = { '32조의14': [rOther, r51, r5203, r104b, rReview] };
  var fetch230 = async function (doc, key) { citedKeys.push(key); return store230[key] || []; };
  var art230 = async function (doc, key) { return key === '104조' ? [r104a, r104b] : key === '52조의3' ? [r5203] : []; };
  var ce230 = await CV.buildCitingExcerpts([t2, t3214], fetch230, { fetchArticle: art230 });
  eq('#230 역참조: 정의 조문(제2조)은 대상에서 제외(조회도 안 함)', citedKeys, ['32조의14']);
  eq('#230 역참조: 제재 2건 먼저(과태료·과징금은 문서 순서, 과징금 앞) + 일반 1건, 다른 법령·규제 재검토 제외',
     ce230.chunks.map(function (x) { return CV.articleKey(x.article_no); }), ['52조의3', '104조', '51조']);
  eq('#230 역참조: sanctions 수', ce230.sanctions, 2);
  ok('#230 제재 발췌: 항 머리(⑤ 1천만원) + 4의11·4의12, 무관한 ④ 줄 없음',
     /\[제재 2\] .*제104조\(과태료\) — 제32조의14 인용\n⑤ 다음 각 호의 어느 하나에 해당하는 자에게는 1천만원 이하의 과태료를 부과한다\.\n4의11\. .*\n4의12\. /.test(ce230.text) && ce230.text.indexOf('1천500만원') === -1, ce230.text);
  eq('#230 역참조 원본 조각 id: 제재 머리·인용 줄 조각 + 일반', ce230.ids, [97199, 97286, 97288, 97187]);
  // 발췌 의사청크로 제재 인용 검증이 통과한다(항·호 구조가 발췌에 있음)
  var s104 = CV.findCitations('사전승낙 없는 자와 거래한 대리점은 1천만원 이하의 과태료 대상입니다(전기통신사업법 제104조제5항제4호의12) [원문 확인됨: 전기통신사업법 제104조제5항제4호의12]');
  eq('#230 제재 발췌로 제104조⑤4의12 인용 ok', CV.checkCitation(s104[0], ce230.chunks, []).status, 'ok');
  eq('#230 sanctionExcerpt: 순위 높은 대상의 줄이 길이 상한 안에 먼저',
     CV.sanctionExcerpt(r104a.content + '\n' + r104b.content, ['32조의14', '32조의13'], 160).split('\n')[1].slice(0, 5), '4의11.');

  // ── #230: 표시 없는 인용 대조 ──
  var q2 = '전기통신사업법 제2조는 \n\n"장려금"이란 이동통신단말장치 제조업자가 이동통신사업자, 대리점 또는 판매점 등에 제공하는 경제적 이익\n\n으로 정의합니다.\n\n' +
           '2026.9.21.자 보도에 따르면 \n\n현장 점검을 거부하거나 이미 제재를 받고 있던 두 개 판매점에 처음으로 사전승낙 철회가 내려졌다\n\n고 합니다.\n\n' +
           '또한 제32조의14제1항은 "대리점은 이동통신사업자의 서면에 의한 사전승낙 없이는 판매점을 선임할 수 없으며"라고 정합니다.';
  var tq = CV.tagUntaggedQuotes(q2);
  eq('#230 무표시 인용: 인용 문단 1 + 따옴표 1(보도 인용은 조문 번호가 없어 제외)', tq.added, 2);
  ok('#230 무표시 인용: 표시 대상은 앞 문장의 조문', tq.answer.indexOf('[원문 확인됨: 전기통신사업법 제2조' + CV.QUOTE_MARK + ']') !== -1
     && tq.answer.indexOf('판매점을 선임할 수 없으며" [원문 확인됨: 제32조의14제1항' + CV.QUOTE_MARK + ']') !== -1, tq.answer);
  var def2 = { id: 97064, doc_name: DOC, article_no: '2조(정의)', chunk_index: 4, content: '28. "장려금"이란 다음 각 목의 어느 하나에 해당하는 것을 말한다.\n가. 이동통신단말장치 제조업자가 이동통신사업자(그 계열회사를 포함한다), 대리점 또는 판매점 등에 이동통신단말장치 판매에 관하여 제공하는 모든 경제적 이익' };
  var a3214 = { id: 97140, doc_name: DOC, article_no: '32조의14(판매점 선임에 대한 승낙 등)', chunk_index: 80, content: '① 대리점은 이동통신사업자의 서면에 의한 사전승낙 없이는 판매점을 선임할 수 없으며, 사전승낙을 받지 아니한 자와 … 거래를 하여서는 아니 된다.' };
  var judged = [];
  var vq = await CV.verifyCitations({ answer: q2, chunks: [def2, a3214], callHaiku: async function (sys, user) {
    judged.push(user);
    return '[{"id":1,"verdict":"불일치","reason":"판매에 관하여·모든 누락"}]';
  } });
  eq('#230 무표시 인용: 판정 결과(장려금 → 다름, 제32조의14 → 원문 그대로 확인)', vq.verdicts.map(function (v) { return [v.key, v.status, v.auto || null]; }),
     [['2조', 'mismatch', 'quote'], ['32조의14', 'ok', 'quote']]);
  ok('#230 무표시 인용: 표시 문구 — 다름은 세 상태 표시, 확인됨은 법령명 채움, 표지 문자 없음',
     vq.answer.indexOf('[원문 미확인 — 전기통신사업법 제2조와 대조해 판정기가 다르다고 봄(직접 확인): 판매에 관하여·모든 누락]') !== -1
     && vq.answer.indexOf('[원문 확인됨: 전기통신사업법 제32조의14제1항]') !== -1 && vq.answer.indexOf(CV.QUOTE_MARK) === -1, vq.answer);
  ok('#230 무표시 인용: 판정기에는 인용 문단만(앞 문장·보도 인용 제외)', judged.length === 1 && judged[0].indexOf('보도') === -1 && /\[인용문\]\n"장려금"이란 .*경제적 이익\n\[원문\]/.test(judged[0]), judged[0]);
  eq('#230 무표시 인용: quoteTagged', vq.quoteTagged, 2);
  // 대조할 것이 없는 기계 표시는 흔적 없이 지운다(조문이 검색 결과에 없는 '보도'가 아니라 번호만 있는 경우)
  var vq2 = await CV.verifyCitations({ answer: '전기통신사업법 제2조는 \n\n아래 표와 같이 정리할 수 있습니다\n\n로 정의합니다.', chunks: [def2], callHaiku: async function () { return '[]'; } });
  ok('#230 무표시 인용: 표지 문자는 어떤 경우에도 남지 않는다', vq2.answer.indexOf(CV.QUOTE_MARK) === -1, vq2.answer);

  // ── #240: 표시가 가리킨 대상이 검색 자료에 없으면 '원문 없음' — 번호만 같은 다른 조문·다른 법령으로 넘어가지 않는다 ──
  // (2026-09-26 18:53·18:56 대시보드 실측: 맞는 인용 2건이 빨간 '원문과 다름'이 되고, 다음 답이 그 표시를 보고 유효 근거를 버렸다)
  var ACT = '전기통신사업법(법률)(제21652호)(20260519)', DEC = '전기통신사업법 시행령(대통령령)(제36000호)(20260519)';
  var DIS = '재난 및 안전관리 기본법 시행령(대통령령)(제36516호)(20260722)', DISACT = '재난 및 안전관리 기본법(법률)(제20000호)(20260101)';
  var a50 = { id: 1, doc_name: ACT, article_no: '50조(금지행위)', chunk_index: 1, content: '① 전기통신사업자는 … 다음 각 호의 어느 하나에 해당하는 행위를 하여서는 아니 된다.\n5. 이용약관과 다르게 전기통신서비스를 제공하거나 전기통신이용자의 이익을 해치는 행위' };
  var d50 = { id: 2, doc_name: DIS, article_no: '50조(강제대피 또는 강제퇴거 등)', chunk_index: 1, content: '① 시장·군수·구청장은 법 제42조에 따라 강제대피를 명하는 경우 … 지원을 요청할 수 있다.' };
  var d53 = { id: 3, doc_name: DISACT, article_no: '53조(재난대응)', chunk_index: 1, content: '재난관리책임기관의 장은 … 응급조치를 하여야 한다. 이 조문은 재난 대응 절차를 정한 것으로 과징금과 무관하다.' };
  var q53 = '- 금지행위 위반: "방송미디어통신위원회는 제50조제1항을 위반한 행위가 있는 경우에는 해당 전기통신사업자에게 매출액의 100분의 3 이하에 해당하는 금액을 과징금으로 부과할 수 있다." [원문 확인됨: 전기통신사업법 제53조제1항]';
  var w1 = [];
  var v240a = await CV.verifyCitations({ answer: q53, chunks: [a50, d50, d53], callHaiku: async function (s, u) { w1.push(u); return '[{"id":1,"verdict":"불일치","reason":"완전히 다른 법령"}]'; } });
  eq('#240 표시 대상(제53조) 없음 → 인용문 속 교차참조 제50조·다른 법령 제53조로 넘어가지 않고 원문 없음',
     [v240a.verdicts[0].status, v240a.verdicts[0].key, w1.length], ['missing', '53조', 0]);
  ok('#240 표시 대상 없음 → 표시 문구는 원문 없음 + 대상', v240a.answer.indexOf('[원문 미확인 — 검색 자료에 전기통신사업법 제53조제1항 없음]') !== -1, v240a.answer);

  // 표시에 별표가 적혀 있으면 앞 문장의 '법 제50조제1항제5호'가 아니라 그 별표 — 있는지만 본다(판정기 안 부름)
  var qAnnex = '**① 전기통신사업법 제50조제1항제5호 및 시행령 [별표 4] 5호 마목4)**\n\n"협정 등에 따라 이용자와의 계약체결 등을 대리 또는 위탁받아 처리하는 자에게 수수료 등 경제적 이익을 부당하거나 과도하게 제공하여 이용자의 차별을 유도하는 행위"\n\n를 규정하고 있습니다. [원문 확인됨: 전기통신사업법 시행령 별표 4]';
  var w2 = [];
  var v240b = await CV.verifyCitations({ answer: qAnnex, chunks: [a50], annexSources: ['전기통신사업법 시행령 별표 4'], callHaiku: async function (s, u) { w2.push(u); return '[{"id":1,"verdict":"불일치","reason":"x"}]'; } });
  eq('#240 표시의 별표 대상 우선(법 제50조와 대조 안 함) → 확인됨', [v240b.verdicts[0].kind, v240b.verdicts[0].key, v240b.verdicts[0].status, v240b.verdicts[0].law, w2.length],
     ['annex', '별표 4', 'ok', '전기통신사업법 시행령', 0]);
  // 별표 존재 확인도 그 법령의 것만 — 다른 법령의 같은 번호 별표로는 확인됨이 되지 않는다
  var v240c = await CV.verifyCitations({ answer: qAnnex, chunks: [a50], annexSources: ['개인정보 보호법 시행령 별표 4'] });
  eq('#240 다른 법령의 별표 4만 있으면 원문 없음', [v240c.verdicts[0].status, /\[원문 미확인 — 검색 자료에 전기통신사업법 시행령 별표 4 없음\]/.test(v240c.answer)], ['missing', true]);
  // 별지 서식 — 청크의 article_no 「별지 3(…)」과 맞춘다
  var fm = { id: 4, doc_name: '이동통신사업자 등의 자료제출 방법 등에 대한 고시(방송미디어통신위원회고시)(제2026-1호)(20260101)', article_no: '별지 3(장려금 지급 현황)', chunk_index: 9, content: '장려금 지급 현황 서식' };
  var cfm = CV.findCitations('제출 서식은 다음과 같습니다. [원문 확인됨: 이동통신사업자 등의 자료제출 방법 등에 대한 고시 별지 제3호서식]')[0];
  eq('#240 별지 서식 대상: 있으면 확인됨', [cfm.kind, cfm.annexType, cfm.annex, CV.checkCitation(cfm, [fm], []).status], ['annex', '별지', '3', 'ok']);
  eq('#240 별지 서식 대상: 다른 법령 것만 있으면 원문 없음', CV.checkCitation(cfm, [Object.assign({}, fm, { doc_name: '전파법 시행규칙(부령)(제1호)(20260101)' })], []).status, 'missing');

  // 법령 이름을 적었는데 검색 자료에 그 법령이 없으면 원문 없음(옛 형식 표시 포함) — 시스템 프롬프트의 전파법 제16조와 대조하지 않는다
  var r16 = { id: 5, doc_name: '전파법(법률)(제1호)(20260101)', article_no: '16조(재할당)', chunk_index: 1, content: '① 과학기술정보통신부장관은 이용기간이 끝난 주파수를 … 재할당할 수 있다.' };
  var cMu = CV.findCitations('**무선설비규칙 제16조(예비전원 및 예비품 등)** [원문 확인됨]는 의무선박국과 의무항공기국은 주 전원이 고장난 경우 예비전원을 갖추어야 한다고 정합니다.')[0];
  eq('#240 이름 적은 법령(무선설비규칙)이 검색 자료에 없으면 원문 없음', CV.checkCitation(cMu, [r16], []).status, 'missing');
  // 모델이 문서명 끝에 '고시'를 덧붙여도 그 문서로 맞춘다(dd26eb98 실측: 옛 코드는 전파법 시행령 제14조와 대조)
  var GS = '주파수할당 신청 절차 및 방법 등 세부사항(과학기술정보통신부고시)(제2026-23호)(20260101)';
  var g14 = { id: 6, doc_name: GS, article_no: '14조(재할당의 신청)', chunk_index: 3, content: '주파수를 할당받은 자가 재할당을 받으려면 이용기간 만료 6개월 전까지 신청서를 제출하여야 한다.' };
  var s14 = { id: 7, doc_name: '전파법 시행령(대통령령)(제1호)(20260101)', article_no: '14조(주파수할당 대가의 산정)', chunk_index: 2, content: '법 제11조에 따른 주파수할당 대가는 별표 3의 산정기준에 따라 산정한다.' };
  var cG = CV.findCitations('| **주파수할당 신청 절차 및 방법 등 세부사항 고시(제2026-23호) 제14조** [원문 확인됨] | 재할당 신청은 이용기간 만료 6개월 전까지 신청서를 내야 한다고 정함 |')[0];
  var rG = CV.checkCitation(cG, [s14, g14], []);
  eq('#240 이름 끝 「고시」 덧붙임 → 그 고시의 제14조', [rG.status, rG.lawDoc], ['ok', '주파수할당 신청 절차 및 방법 등 세부사항']);
  // 줄여 쓴 이름은 낱말이 순서대로 다 든 문서가 하나일 때만
  eq('#240 줄인 이름(주파수할당 신청 절차 고시) → 하나뿐이면 그 문서', CV.resolveLaw(CV.lawNameBefore('주파수할당 신청 절차 고시 '), [CV.docFamily(GS), '전파법 시행령']), '주파수할당 신청 절차 및 방법 등 세부사항');
  eq('#240 줄인 이름이 두 문서에 맞으면 못 맞춘 것', CV.resolveLaw(CV.lawNameBefore('주파수 이용 지침 '), ['주파수 이용계획 수립 지침', '주파수 이용권 관리 지침']), null);
  eq('#240 끝 일치가 여러 문서면 그 후보는 버린다(기술기준)', CV.resolveLaw(CV.lawNameBefore('기술기준 '), ['무선설비 기술기준', '방송통신설비의 안전성·신뢰성 및 통신규약에 대한 기술기준']), null);
  eq('#240 줄인 이름의 가운뎃점(지정·관리 ↔ 지정 및 관리)', CV.resolveLaw(CV.lawNameBefore('## 3. 세부기준 — 통신시설 등급 지정·관리 기준 '), ['주요통신사업자의 통신시설 등급 지정 및 관리 기준', '무선통신보조설비의 화재안전성능기준', '방송통신설비의 기술기준에 관한 규정']), '주요통신사업자의 통신시설 등급 지정 및 관리 기준');
  eq('#240 낫표 속 법령 이름', CV.resolveLaw(CV.lawNameBefore('설치 장소는 「전기통신사업법」 '), ['전기통신사업법', '전파법']), '전기통신사업법');
  eq('#240 시행령은 떼지 않는다(법만 있으면 시행령 인용은 못 맞춤)', CV.resolveLaw(CV.lawNameBefore('방송통신발전 기본법 시행령 '), ['방송통신발전 기본법']), null);
  eq('#240 법 이름이 시행령 문서에만 순서대로 들어 있어도 시행령으로 맞추지 않는다', CV.resolveLaw(CV.lawNameBefore('방송통신발전 기본법 '), ['방송통신발전 기본법 시행령']), null);

  // '시행령 제N조'·'법 제N조'·맨 '제N조'는 앞에 이름이 나온 법령 계열에서만 찾는다
  var fams240 = ['전기통신사업법', '전기통신사업법 시행령', '재난 및 안전관리 기본법 시행령'];
  var ctxAct = CV.lawNameBefore('전기통신사업법 ');
  eq('#240 「및 시행령」 → 앞 법령의 시행령(재난안전법 시행령 아님)', CV.lawScope(CV.lawNameBefore('전기통신사업법 제50조 및 시행령 '), ctxAct, fams240), ['전기통신사업법 시행령']);
  eq('#240 「같은 법 시행령」도 이어받은 법령의 시행령', CV.lawScope(CV.lawNameBefore('같은 법 시행령 '), ctxAct, fams240), ['전기통신사업법 시행령']);
  eq('#240 「법 제N조」는 앞 법령이 시행령이어도 모법', CV.lawScope(CV.lawNameBefore('법 '), CV.lawNameBefore('전기통신사업법 시행령 '), fams240), ['전기통신사업법']);
  eq('#240 이름 없는 제N조 → 앞 법령 먼저, 그다음 같은 계열', CV.lawScope(null, CV.lawNameBefore('전기통신사업법 시행령 '), fams240), ['전기통신사업법 시행령', '전기통신사업법']);
  eq('#240 이어받을 법령이 없으면 종전처럼 어느 문서든(null)', CV.lawScope(null, null, fams240), null);
  eq('#240 이름 적은 법령이 없으면 빈 목록(원문 없음)', CV.lawScope(CV.lawNameBefore('무선설비규칙 '), null, fams240), []);
  eq('#240 기계 표시 대상 이름: 「시행령 제42조」는 시행령을 남긴다', CV.introCiteLabel('전기통신사업법 제50조 및 시행령 제42조는 ', 12), '시행령 제42조');
  eq('#240 기계 표시 대상 이름: 낫표 속 법령', CV.introCiteLabel('「전기통신사업법」 제2조는 ', 12), '전기통신사업법 제2조');
  var qBare = '전기통신사업법 제50조제1항은 금지행위를 정합니다. [원문 확인됨: 전기통신사업법 제50조제1항]\n\n또한 제53조는 "재관리책임기관의 장은 응급조치를 하여야 한다"고 합니다. [원문 확인됨]';
  var cb = CV.findCitations(qBare);
  eq('#240 옛 형식 표시의 맨 「제53조」 → 앞 인용의 전기통신사업법에서만 찾음(재난안전법 제53조 아님)', CV.checkCitation(cb[1], [a50, d53], []).status, 'missing');

  // ── 2026-09-27 사내 인계 ①: 꼬리표 안 별표 공식 제목 괄호의 조 번호(「별표 12(제95조제1항 관련)」)는 대상이 아니다 ──
  var an12 = { id: 'an12', doc_name: '전파법 시행령(대통령령)(제35801호)(20251001)', article_no: '별표 12(무선국 및 전파응용설비 허가 등의 신청수수료(제95조제1항 관련))', chunk_index: 323,
    content: '■ 전파법 시행령 [별표 12] <개정 2016. 6. 21.>\n무선국 및 전파응용설비 허가 등의 신청수수료(제95조제1항 관련)' };
  var an12r = Object.assign({}, an12, { doc_name: '전파법 시행규칙(과학기술정보통신부령)(제00156호)(20251001)', article_no: '별표 12(다른 별표)' });
  ['[원문 확인됨: 전파법 시행령 별표 12(제95조제1항 관련)]', '[원문 확인됨: 전파법 시행령 별표 12 무선국 및 전파응용설비 허가 등의 신청수수료(제95조제1항 관련)]'].forEach(function (tag, i) {
    var ca = CV.findCitations('실험국 50W 미만의 허가신청 수수료는 5천원입니다 ' + tag + '\n')[0];
    eq('별표 제목 괄호 꼬리표 ' + (i + 1) + ' → 전파법 시행령 별표 12(제95조 아님)', [ca.kind, ca.annex, CV.checkCitation(ca, [an12], []).status], ['annex', '12', 'ok']);
    eq('별표 제목 괄호 꼬리표 ' + (i + 1) + ' → 법령 이름 유지(시행규칙 별표 12만 있으면 원문 없음)', CV.checkCitation(ca, [an12r], []).status, 'missing');
  });
  var cArtFirst = CV.findCitations('수수료 과다 제공은 금지됩니다 [원문 확인됨: 전기통신사업법 제50조제1항제5호 및 시행령 별표 4]')[0];
  eq('꼬리표에 조가 별표보다 앞이면 종전대로 조가 대상', [cArtFirst.kind, cArtFirst.key], ['article', '50조']);

  // ── 2026-09-27 사내 인계 ②: 표 행·목록 항목의 표시는 그 줄이 인용문 — 다음 행(형제)을 인용문으로 가져가지 않는다 ──
  // 반례: ⑤ 행 본문이 짧아(24자 미만) '제목 줄' 규칙이 ⑥ 행을 인용문으로 잡고, 판정기가 '제5항이 아닌 제6항 내용'(주황)
  var r16a = { id: 'r16a', doc_name: '전파법(법률)(제21065호)(20260102)', article_no: '16조(재할당)', chunk_index: 32,
    content: '제16조(재할당)\n① 과학기술정보통신부장관은 이용기간이 끝난 주파수를 재할당할 수 있다.\n④ 제11조제1항 단서에 따라 주파수할당 대가를 받고 재할당하는 경우에는 제12조를 준용한다. <개정 2010.7.23>\n⑤ 주파수를 재할당하는 경우에는 제10조제4항에 따른 조건을 붙일 수 있다. <개정 2015.12.22>\n⑥ 제1항부터 제5항까지의' };
  var r16b = { id: 'r16b', doc_name: r16a.doc_name, article_no: '16조(재할당)', chunk_index: 33,
    content: '제12조를 준용한다. <개정 2010.7.23>\n⑤ 주파수를 재할당하는 경우에는 제10조제4항에 따른 조건을 붙일 수 있다. <개정 2015.12.22>\n⑥ 제1항부터 제5항까지의 규정에 따른 재할당 절차 및 방법 등에 필요한 사항은 대통령령으로 정한다. <신설 2015.12.22>' };
  var m16 = CV.mergeChunkTexts([r16a.content, r16b.content]);
  eq('제16조 두 조각 병합 → ⑤·⑥ 한 번씩(청크 경계는 반례 원인 아님)', [(m16.match(/⑤/g) || []).length, (m16.match(/⑥/g) || []).length, /⑥ 제1항부터 제5항까지의 규정에 따른/.test(m16)], [1, 1, true]);
  var tbl = '| 항 | 내용 |\n|---|---|\n| 제5항 | 재할당 시 제10조제4항에 따른 조건을 붙일 수 있음 [원문 확인됨: 전파법 제16조제5항] |\n| 제6항 | 재할당 절차·방법 등 필요한 사항은 대통령령으로 정함 |\n';
  var ct = CV.findCitations(tbl)[0];
  ok('표 행 표시: after가 다음 행으로 넘어가지 않음', !/제6항|대통령령/.test(ct.after), ct.after);
  var seenT = [];
  var vT = await CV.verifyCitations({ answer: tbl, chunks: [r16a, r16b], autoTag: false, quoteTag: false,
    callHaiku: async function (s, u) { seenT.push(u); return '[{"id":1,"verdict":"일치","reason":""}]'; } });
  ok('표 행 표시: 다음 행 내용이 판정기에 인용문으로 가지 않음', !seenT.some(function (u) { return /대통령령으로 정함/.test(u); }), seenT);
  // Fable 재검토(2026-09-27): 표 행은 12자부터 판정기로 — 종전 24자 규칙으로는 이 22자 행이 '대조할 내용 없음'(회색)이었다
  eq('표 행 표시: 짧아도 12자 이상이면 그 행만으로 판정(확인됨)', [vT.verdicts[0].status, seenT.length === 1 && /제5항 \| 재할당 시 제10조제4항에 따른 조건을 붙일 수 있음/.test(seenT[0])], ['ok', true]);
  var tblS = '| 항 | 내용 |\n|---|---|\n| 제5항 | 조건 부가 [원문 확인됨: 전파법 제16조제5항] |\n| 제6항 | 절차는 대통령령 |\n';
  var vS = await CV.verifyCitations({ answer: tblS, chunks: [r16a, r16b], autoTag: false, quoteTag: false, callHaiku: async function () { throw new Error('불려선 안 됨'); } });
  eq('표 행 표시: 12자 미만 행은 대조할 내용 없음', vS.verdicts[0].status, 'noclaim');
  var tblL = '| 항 | 내용 |\n|---|---|\n| 제5항 | 주파수를 재할당할 때에는 과기정통부장관이 제10조제4항에 따른 조건을 붙일 수 있다고 정함 [원문 확인됨: 전파법 제16조제5항] |\n| 제6항 | 절차는 대통령령 |\n';
  var seenL = [];
  await CV.verifyCitations({ answer: tblL, chunks: [r16a, r16b], autoTag: false, quoteTag: false,
    callHaiku: async function (s, u) { seenL.push(u); return '[{"id":1,"verdict":"일치","reason":""}]'; } });
  ok('표 행 표시: 본문이 충분한 행은 그 행이 인용문', seenL.length === 1 && /과기정통부장관이/.test(seenL[0]) && !/절차는 대통령령/.test(seenL[0]), seenL);
  var bl = CV.findCitations('- 제5항: 재할당 시 조건 부가 가능 [원문 확인됨: 전파법 제16조제5항]\n- 제6항: 재할당 절차·방법 등 필요한 사항은 대통령령으로 정함\n')[0];
  ok('글머리 형제 항목: after가 다음 항목으로 넘어가지 않음', !/대통령령/.test(bl.after), bl.after);
  var nl = CV.findCitations('1. 제5항: 재할당 시 조건 부가 가능 [원문 확인됨: 전파법 제16조제5항]\n2. 제6항: 재할당 절차·방법 등 필요한 사항은 대통령령으로 정함\n')[0];
  ok('번호 형제 항목: after가 다음 항목으로 넘어가지 않음', !/대통령령/.test(nl.after), nl.after);
  var hb = CV.findCitations('- **전기통신사업법 제32조의14** [원문 확인됨: 전기통신사업법 제32조의14]\n  ① 대리점은 이용자에게 계약 조건을 설명하여야 한다.\n')[0];
  ok('제목형 글머리(들여 쓴 내용이 이어짐)는 종전대로 뒤 문단이 after', /① 대리점은/.test(hb.after), hb.after);

  // ── Fable 재검토(2026-09-27) #230·#240·#246 묶음 — 재검토에서 찾은 구멍 ──
  // (1) stripCiteBody: 법령 이름은 조·별표 참조 바로 앞의 것만 지운다 — 종전엔 '규정·기준·법'으로 끝나는 낱말 앞 40자를 어디서든 지웠다
  eq('stripCiteBody: 「…임대 가능 등 규정」 인용문이 4자로 줄지 않음(사내 실답변)', CV.stripCiteBody('| 전파법 시행령 제16조 | 주파수할당 후 3년이 지나면 양도할 수 있고 재할당받은 경우 임대 가능 등 규정 ').length, 32);
  eq('stripCiteBody: 「…있다고 규정」 문장이 0자로 줄지 않음', CV.stripCiteBody('과기정통부장관은 주파수 이용기간이 끝나면 다시 할당할 수 있다고 규정').length, 30);
  eq('stripCiteBody: 참조 앞 법령 이름은 지운다(줄 머리·글머리·표 칸·낫표·굵게·괄호)', [
    CV.stripCiteBody('- 전기통신사업법 제32조의14(판매점 선임에 대한 승낙 등): 대리점은 판매점을 선임할 때 미리 승낙을 받아야 한다'),
    CV.stripCiteBody('「전기통신사업법」 제50조제1항'), CV.stripCiteBody('**전기통신사업법 시행령** 별표 4 제5호 마목'),
    CV.stripCiteBody('| 전기통신사업법 시행령 | 제37조의10 | 도매제공 |'), CV.stripCiteBody('전파법 시행령(대통령령) 제18조'), CV.stripCiteBody('- **전기통신사업법 제32조의14** ')],
    ['대리점은판매점을선임할때미리승낙을받아야한다', '제1항', '별표4제5호마목', '도매제공', '', '']);
  eq('stripCiteBody: 「업무처리규정 제11조는 다음과 같이 규정합니다.」는 종전대로 번호·제목뿐', CV.stripCiteBody('업무처리규정 제11조는 다음과 같이 규정합니다.').length < 24, true);
  // 과거 실답변 대조(2026-09-28 PC): 8낱말 고시 이름 칸·줄표 뒤 이름 — 남기면 이름 칸·소제목이 인용문이 되어 뒤 칸 조문 내용을 버린다
  eq('stripCiteBody: 8낱말 고시 이름 칸(dd26eb98)은 번호·제목뿐', CV.stripCiteBody('| **주파수할당 신청 절차 및 방법 등 세부사항 고시(제2026-23호) 제14조** '), '');
  eq('stripCiteBody: 줄표 뒤 이름(992c7fb8 소제목)은 지운다', CV.stripCiteBody('## 3. ② 예비전원 용량·이원화 세부기준 — 통신시설 등급 지정·관리 기준 제8조 ').length < 24, true);
  // (2) 표 행·형제 항목은 토막 문단 규칙(#176)으로 앞 문단을 가져오지 않는다 — 줄에 조 번호가 없는 짧은 행이 표 앞 안내 문장과 대조됐다
  var tblI = '전파법 제16조는 재할당의 절차와 조건을 정하고 있으며, 각 항의 내용을 표로 정리하면 다음과 같습니다.\n\n| 항 | 내용 |\n|---|---|\n| 제5항 | 조건을 붙일 수 있음 [원문 확인됨: 전파법 제16조제5항] |\n| 제6항 | 재할당 절차는 대통령령으로 정함 [원문 확인됨: 전파법 제16조제6항] |\n';
  var cI = CV.findCitations(tblI);
  eq('표 행 표시: 앞 문단(표 안내 문장)을 인용문으로 가져오지 않음', [cI[0].sibling, cI[0].claimOverride, cI[1].claimOverride], [true, undefined, undefined]);
  var seenI = [];
  var vI = await CV.verifyCitations({ answer: tblI, chunks: [r16a, r16b], autoTag: false, quoteTag: false,
    callHaiku: async function (s, u) { seenI.push(u); return '[{"id":1,"verdict":"일치","reason":""}]'; } });
  ok('표 행 표시: 판정기에는 그 행만(안내 문장 없음), 11자 행은 대조 없음', vI.verdicts.map(function (v) { return v.status; }).join(',') === 'noclaim,ok' && seenI.length === 1 && /재할당 절차는 대통령령으로 정함/.test(seenI[0]) && !/표로 정리하면/.test(seenI[0]), [vI.verdicts.map(function (v) { return v.status; }), seenI]);
  // (3) #230 isOtherLawRef: 낫표 없는 「…에 관한 법률 제N조」도 다른 법령
  eq('isOtherLawRef: 낫표 없는 「…에 관한 법률」은 다른 법령', [CV.isOtherLawRef('이동통신단말장치 유통구조 개선에 관한 법률 '), CV.isOtherLawRef('정보통신망 이용촉진 및 정보보호 등에 관한 법률 '), CV.isOtherLawRef('이 법률 ')], [true, true, false]);
  eq('selfCiteIndexes: 낫표 없는 다른 법률 인용은 자기 인용 아님', CV.selfCiteIndexes('이동통신단말장치 유통구조 개선에 관한 법률 제4조에 따른 지원금과 제4조의 조건', '4조'), [37]);
  // (4) #240·#246 약칭은 법률에만 — 「단통법」이 그 법률 이름을 담은 고시에 붙지 않고, 「정보통신망법 시행령」은 그 시행령에 붙는다
  var gosiDT = '이동통신단말장치 유통구조 개선에 관한 법률 위반 과징금 부과 세부기준', lawDT = '이동통신단말장치 유통구조 개선에 관한 법률';
  eq('약칭(단통법): 법률이 없으면 고시에 붙지 않음(못 맞춤)', CV.resolveLaw(CV.lawNameBefore('단통법 '), [gosiDT, '전파법']), null);
  eq('약칭(단통법): 법률이 있으면 법률', CV.resolveLaw(CV.lawNameBefore('단통법 '), [gosiDT, lawDT]), lawDT);
  var netAct = '정보통신망 이용촉진 및 정보보호 등에 관한 법률', netDec = netAct + ' 시행령';
  eq('약칭 + 시행령(정보통신망법 시행령) → 그 시행령', [CV.resolveLaw(CV.lawNameBefore('정보통신망법 시행령 '), [netAct, netDec]), CV.resolveLaw(CV.lawNameBefore('정보통신망법 '), [netAct, netDec])], [netDec, netAct]);
  eq('약칭 + 시행령: 법률만 있으면 못 맞춤', CV.resolveLaw(CV.lawNameBefore('정보통신망법 시행령 '), [netAct]), null);
  // (5) 법령 종류 낱말로 끝나지 않는 이름(「…세부사항」 제9조, 사내 회신) — 약한 이름: 낱말 순서·끝 낱말이 같은 문서가 하나면 그 문서, 아니면 이름 없는 것으로
  var gosiSD = '주파수할당 신청 절차 및 방법 등 세부사항';
  var g9 = { id: 'g9', doc_name: gosiSD + '(과학기술정보통신부고시)(제2025-10호)(20250301)', article_no: '9조(실제매출액)', chunk_index: 5, content: '제9조(실제매출액) ① 실제매출액은 해당 주파수를 이용하는 역무의 매출액으로 한다.\n② 매출액 산정은 별표 2에 따른다.' };
  var l9 = { id: 'l9', doc_name: '전파법(법률)(제21065호)(20260102)', article_no: '9조(주파수분배)', chunk_index: 4, content: '제9조(주파수분배) ① 과학기술정보통신부장관은 주파수를 분배한다.\n② 분배는 국제 동향을 고려한다.' };
  var wk = CV.lawNameBefore('… 주파수할당 신청 절차 및 방법 등 세부사항 ');
  eq('약한 이름: weak 표지·후보는 낱말 2개 이상', [wk.weak, wk.text, wk.candidates[wk.candidates.length - 1]], [true, '세부사항', '등 세부사항']);
  eq('약한 이름 맞추기: 끝 낱말·순서가 같은 문서 하나', CV.resolveLaw(wk, [gosiSD, '전파법', '전파법 시행령']), gosiSD);
  eq('약한 이름 맞추기: 그런 문서가 없으면 null', CV.resolveLaw(CV.lawNameBefore('이 경우 산정 방식 '), [gosiSD, '전파법']), null);
  var cW = CV.findCitations('전파법 제16조에 따라 재할당 대가를 산정한다.\n\n주파수할당 신청 절차 및 방법 등 세부사항 제9조는 실제매출액을 해당 주파수를 이용하는 역무의 매출액으로 한다고 정한다 [원문 확인됨: 주파수할당 신청 절차 및 방법 등 세부사항 제9조]')[0];
  var rW = CV.checkCitation(cW, [l9, g9], []);
  eq('약한 이름 인용: 전파법 제9조(앞 법령)가 아니라 그 고시의 제9조와 대조', [rW.status, rW.lawDoc], ['ok', gosiSD]);
  var cW2 = CV.findCitations('전파법 제16조에 따라 재할당 대가를 산정하고, 산정 방식 제9조는 주파수를 분배한다고 정한다 [원문 확인됨: 산정 방식 제9조]')[0];
  eq('약한 이름을 못 맞추면 종전대로 앞 법령(전파법 제9조)', [CV.checkCitation(cW2, [l9, g9], []).lawDoc], ['전파법']);
  eq('약한 이름은 이어받을 법령이 되지 않음(동법은 전파법)', CV.lawScope(CV.lawNameBefore('동법 '), CV.findCitations('주파수할당 신청 절차 및 방법 등 세부사항 제9조와 동법 제10조 [원문 확인됨: 동법 제10조]')[0].ctxLaw || CV.lawNameBefore('전파법 '), [gosiSD, '전파법']), ['전파법']);

  // 과거 실답변 대조(2026-09-28 PC, dd26eb98): 표 이름 칸이 원문 제목 줄과 글자 그대로 겹쳐도(‘|’를 빼면 13자 100%) 그것만으로 초록이 되지 않는다
  //  — 이름·번호·제목을 빼면 내용이 없는 앞 줄은 '글자 그대로 일치'에 세지 않고, 뒤 칸 내용이 판정기로 간다
  var sp18 = [{ id: 9101, doc_name: '전파법 시행령', article_no: '18조(재할당)', chunk_index: 0,
    content: '전파법 시행령 제18조(재할당) ① 법 제16조에 따라 주파수를 다시 할당받으려는 자는 이용기간이 끝나기 6개월 전까지 재할당을 신청하여야 한다.' }];
  var judged18 = null;
  var v18 = await CV.verifyCitations({ answer: '| 조문 | 내용 |\n|---|---|\n| **전파법 시행령 제18조(재할당)** [원문 확인됨] | 주파수를 다시 할당받으려면 이용기간이 끝나기 1년 전까지만 재할당 신청서를 내면 된다 |\n',
    chunks: sp18, callHaiku: async function (s, u) { judged18 = u; return '[{"id":1,"verdict":"불일치","reason":"6개월 전"}]'; } });
  eq('표 이름 칸만 원문 제목과 같으면 판정기로(거짓 초록 방지)', [v18.verdicts[0].status, v18.verdicts[0].verbatim, /1년 전까지만/.test(judged18 || '')], ['mismatch', false, true]);

  // ── 2026-09-29 37d2d5c3: 번호 없는 별표 꼬리표 「집적정보 통신시설 보호지침 별표(제8조관련)」 ──
  // 종전: 숫자 없는 별표를 못 읽어 제목 괄호의 제8조가 대상 + 법령 이름 못 읽음 → 앞 꼬리표의 등급기준 고시 제8조 '원문 없음'
  var gradeDoc = '주요통신사업자의 통신시설 등급 지정 및 관리 기준(과학기술정보통신부고시)(제2026-12호)(20260310)';
  var idcDoc = '집적정보 통신시설 보호지침(과학기술정보통신부고시)(제2024-19호)(20240601)';
  var g10 = { id: 'g10', doc_name: gradeDoc, article_no: '10조(통신재난 대응 인력 운용)', chunk_index: 20,
    content: '제10조(통신재난 대응 인력 운용) ② 사업자는 중요통신시설마다 재난대응담당자(정ㆍ부) 2인을 지정하고 역할 및 임무를 부여하여야 하며, 사업자에 소속된 근로자로 통신재난 대응 인력을 24시간 운용하여야 한다.' };
  var idcOld = { id: 75680, doc_name: idcDoc, article_no: '별표 ?(집적정보통신시설 보호조치 세부기준(제8조관련))', chunk_index: 39,
    content: '┃    │    │관리책임자    │? 집적정보통신시설내의 모든 보호조치를 계획, 감독, 통제하며 비상시 재난관리활동을 수행한다.' };
  var idcNew = Object.assign({}, idcOld, { article_no: '별표(집적정보통신시설 보호조치 세부기준(제8조관련))' });
  var ans29 = '## 2. 통신시설\n\n사업자는 중요통신시설마다 재난대응담당자(정ㆍ부) 2인을 지정하고 역할 및 임무를 부여하여야 하며, 사업자에 소속된 근로자로 통신재난 대응 인력을 24시간 운용하여야 한다.\n\n [원문 확인됨: 주요통신사업자의 통신시설 등급 지정 및 관리 기준 제10조]\n\n' +
    'RAG에서 실제 확인되는 별표(제8조관련) 원문 일부는 다음과 같습니다.\n\n관리책임자는 집적정보통신시설내의 모든 보호조치를 계획, 감독, 통제하며 비상시 재난관리활동을 수행한다.\n\n [원문 확인됨: 집적정보 통신시설 보호지침 별표(제8조관련)]\n';
  var c29 = CV.findCitations(ans29)[1];
  eq('번호 없는 별표 꼬리표 → 별표 대상(제8조 아님)·법령 이름 읽음·관련 조 8조', [c29.kind, c29.annex, c29.annexRel, c29.lawInfo && c29.lawInfo.text], ['annex', '', '8조', '보호지침']);
  [['옛 이름표 「별표 ?(…)」', idcOld], ['새 이름표 「별표(…)」', idcNew]].forEach(function (p) {
    eq('번호 없는 별표: ' + p[0] + ' 자료에 있으면 확인됨(그 지침의 것)', [CV.checkCitation(c29, [g10, p[1]], []).status, CV.checkCitation(c29, [g10, p[1]], []).lawDoc], ['ok', '집적정보 통신시설 보호지침']);
  });
  eq('번호 없는 별표: 봇 별표 출처 문자열(「… 별표 ?」)로도 확인됨', CV.checkCitation(c29, [g10], ['집적정보 통신시설 보호지침 별표 ?']).status, 'ok');
  var r29m = CV.checkCitation(c29, [g10], ['주요통신사업자의 통신시설 등급 지정 및 관리 기준 별표 1']);
  eq('번호 없는 별표: 다른 고시의 별표만 있으면 원문 없음(이름은 보호지침, 번호 칸 없음)', [r29m.status, r29m.reason], ['missing', '보호지침 별표 원문 없음']);
  var v29 = await CV.verifyCitations({ answer: ans29, chunks: [g10, idcOld], callHaiku: async function () { return '[{"id":1,"verdict":"일치","reason":"x"}]'; } });
  var v29b = v29.verdicts.filter(function (v) { return /보호지침/.test(v.tag); })[0];
  eq('37d2d5c3 재현: 보호지침 꼬리표 annex·별표·ok·보호지침, 초록 유지', [v29b.kind, v29b.key, v29b.status, v29b.law, /\[원문 확인됨: 집적정보 통신시설 보호지침 별표\(제8조관련\)\]/.test(v29.answer)],
     ['annex', '별표', 'ok', '집적정보 통신시설 보호지침', true]);
  // 모델이 번호를 빠뜨린 경우: 그 법령에 번호 있는 별표만 있으면 제목 괄호의 관련 조가 같은 별표로 맞춘다 — 관련 조가 다르면 원문 없음
  var dec12 = { id: 'd12', doc_name: '전파법 시행령(대통령령)(제35801호)(20251001)', article_no: '별표 12(무선국 및 전파응용설비 허가 등의 신청수수료(제95조제1항 관련))', chunk_index: 323, content: '신청수수료 표' };
  var cRel = CV.findCitations('신청수수료는 표와 같습니다 [원문 확인됨: 전파법 시행령 별표(제95조제1항 관련)]')[0];
  eq('번호 빠진 별표 + 관련 조 같음 → 확인됨', [cRel.annex, cRel.annexRel, CV.checkCitation(cRel, [dec12], []).status], ['', '95조', 'ok']);
  eq('번호 빠진 별표 + 관련 조 다름 → 원문 없음', CV.checkCitation(CV.findCitations('수수료 [원문 확인됨: 전파법 시행령 별표(제96조 관련)]')[0], [dec12], []).status, 'missing');
  eq('번호 빠진 별표 + 관련 조 없음 → 원문 없음(번호 있는 별표로 넘겨짚지 않음)', CV.checkCitation(CV.findCitations('수수료 [원문 확인됨: 전파법 시행령 별표]')[0], [dec12], []).status, 'missing');
  // 꼬리표 끝의 「별표」·쉼표 뒤 조 — 번호 없는 별표가 앞이면 별표가 대상. 인용문 본문의 「별표에 따른」은 종전대로 대상 아님
  eq('꼬리표 끝 「… 지침 별표」 → 별표', [CV.findCitations('관리책임자 [원문 확인됨: 집적정보 통신시설 보호지침 별표]')[0].kind, CV.findCitations('관리책임자 [원문 확인됨: 집적정보 통신시설 보호지침 별표]')[0].annex], ['annex', '']);
  eq('본문 「별표에 따른」 · 「별표 3」은 종전대로', [CV.parseSegment('보호지침 별표에 따른 세부기준 ').kind, CV.parseSegment('보호지침 별표(제8조관련) ').kind, CV.findCitations('산식 [원문 확인됨: 전파법 시행령 별표 3]')[0].annex], ['none', 'article', '3']);
  eq('꼬리표에 조가 번호 없는 별표보다 앞이면 조가 대상', [CV.findCitations('x [원문 확인됨: 집적정보 통신시설 보호지침 제5조 및 별표]')[0].kind, CV.findCitations('x [원문 확인됨: 집적정보 통신시설 보호지침 제5조 및 별표]')[0].key], ['article', '5조']);

  // 시스템 프롬프트 3-⑧(#257): 요약 문서에서만 확인한 문단의 「[요약 문서 기반 — …]」는 모델이 붙인 표시로 본다 — 기계 표시를 더 붙이지 않는다
  var sumPara = '사업자는 중요통신시설마다 재난대응담당자(정ㆍ부) 2인을 지정하고 역할 및 임무를 부여하여야 하며, 사업자에 소속된 근로자로 통신재난 대응 인력을 24시간 운용하여야 한다. [요약 문서 기반 — 원문 확인 권장: 통신시설 등급관리 요약]';
  eq('요약 문서 기반 표시 문단은 자동 표시 안 함', [CV.autoTagVerbatim(sumPara, [g10]).added, CV.tagUntaggedQuotes('제10조는\n\n' + sumPara).answer.indexOf(CV.QUOTE_MARK)], [0, -1]);

  // ── 사내 인계(2026-10-04): 「…가이드라인」처럼 약한 이름 앞의 인용 — 이름을 버리고 번호만으로 다른 고시 제1조와 대조하지 않는다 ──
  // 기계 표시: 맞으면 그 문서 이름을 낫표째, 못 맞추면 표시 안 함 / 모델 표시: 낫표 제목을 못 맞추면 앞 법령을 잇지 않고 원문 없음
  var GL = '이동통신용 무선설비 예비전원설비 설치 가이드라인';
  var NP = '이동전화서비스 번호이동성 시행 등에 관한 기준(과학기술정보통신부고시)(제2023-41호)(20240101)';
  var gl1 = { id: 'gl1', doc_name: GL, article_no: '1조(목적)', chunk_index: 0, content: '제1조(목적) 이 지침은「방송통신설비의 기술기준에 관한 규정」제10조 제2항의 규정에 의한 사업용방송통신설비(이동통신용 무선설비)의 예비전원설비 설치기준과 관련하여 필요한 사항과 절차를 정함을 목적으로 한다.' };
  var np1 = { id: 'np1', doc_name: NP, article_no: '1조(목적)', chunk_index: 0, content: '제1조(목적) 이 고시는 「전기통신사업법」 제58조제5항에 따라 이동전화서비스 번호이동성의 시행에 관한 사항과 번호이동성관리기관의 지정 및 그 업무처리 등에 관하여 필요한 사항을 정함을 목적으로 한다.' };
  var glIntro = '「' + GL + '」 제1조(목적)은';
  eq('약한 이름: 문서군 없이는 표시 대상 없음(종전 「제1조」 — 이름을 버렸다)', CV.introCiteLabel(glIntro, 40), null);
  eq('약한 이름: 검색 자료의 문서군과 맞으면 그 문서 이름(낫표째)', CV.introCiteLabel(glIntro, 40, [CV.docFamily(NP), GL]), '「' + GL + '」 제1조');
  eq('약한 이름: 맞는 문서가 없으면 표시 대상 없음', CV.introCiteLabel(glIntro, 40, [CV.docFamily(NP)]), null);
  eq('강한 이름·이름 없음·동법은 종전대로', [CV.introCiteLabel('「전기통신사업법」 제2조는 ', 12, []), CV.introCiteLabel('제2조는 ', 12, []), CV.introCiteLabel('같은 법 제3조는 ', 12, [])],
     ['전기통신사업법 제2조', '제2조', '동법 제3조']);
  // 재현: 「「…가이드라인」 제1조(목적)에 따르면 다음과 같이 규정되어 있습니다.」 + 다음 문단 따옴표 인용(조금 바꿔 씀 → 판정기 경로)
  var glQuote = '"이 지침은 방송통신설비의 기술기준에 관한 규정 제10조제2항에 의한 이동통신용 무선설비의 예비전원설비 설치기준에 관하여 필요한 사항과 절차를 정하는 것을 목적으로 한다."';
  var glAns = '「' + GL + '」 제1조(목적)에 따르면 다음과 같이 규정되어 있습니다.\n\n' + glQuote + '\n\n그래서 설치기준을 봐야 합니다.';
  var glJudged = [];
  var glHaiku = async function (sys, user) {   // 번호이동성 원문과 대조되면 '불일치'(사내 실측과 같은 결과)
    glJudged.push(user);
    return user.indexOf('번호이동성') !== -1 ? '[{"id":1,"verdict":"불일치","reason":"다른 고시의 목적 조항"}]' : '[{"id":1,"verdict":"일치","reason":"x"}]';
  };
  var vgA = await CV.verifyCitations({ answer: glAns, chunks: [np1], callHaiku: glHaiku });
  eq('재현: 가이드라인이 검색 자료에 없으면 기계 표시 안 붙임(번호이동성 기준 제1조와 대조 안 함)', [vgA.quoteTagged, vgA.verdicts.length, glJudged.length, vgA.answer === glAns], [0, 0, 0, true]);
  var vgB = await CV.verifyCitations({ answer: glAns, chunks: [np1, gl1], callHaiku: glHaiku });
  eq('재현: 가이드라인이 있으면 그 문서 제1조와 대조, 표시엔 이름 한 번·낫표 없이',
     [vgB.verdicts.map(function (v) { return [v.key, v.status, v.law, v.auto]; }), glJudged.every(function (u) { return u.indexOf('번호이동성') === -1; }), (vgB.answer.match(/\[원문 확인됨: [^\]]*\]/) || [''])[0]],
     [[['1조', 'ok', GL, 'quote']], true, '[원문 확인됨: ' + GL + ' 제1조]']);
  // 한 낱말 제목 — 낫표 없이 적으면 다시 읽을 때 이름이 안 되어(낱말 1개는 약한 후보도 아님) 앞 법령·어느 문서든으로 샌다
  var ONE = '예비전원가이드라인';
  var one1 = { id: 'one1', doc_name: ONE, article_no: '1조(목적)', chunk_index: 0, content: gl1.content };
  var vgC = await CV.verifyCitations({ answer: '「' + ONE + '」 제1조(목적)에 따르면 다음과 같이 규정되어 있습니다.\n\n' + glQuote, chunks: [np1, one1], callHaiku: glHaiku });
  eq('한 낱말 제목도 그 문서와 대조', vgC.verdicts.map(function (v) { return [v.status, v.law, v.doc]; }), [['ok', ONE, ONE]]);
  // 그 문서의 다른 조문만 검색됐으면(제1조 조각 없음) 원문 없음 — 낫표 없이 적으면 어느 문서든이 되어 번호이동성 제1조와 대조됐다
  var one2 = { id: 'one2', doc_name: ONE, article_no: '2조(적용범위)', chunk_index: 1, content: '제2조(적용범위) 이 지침은 이동통신사업자가 주파수를 할당받아 기간통신역무를 제공하기 위하여 개설 신고하는 무선국에 적용한다.' };
  glJudged = [];
  var vgC2 = await CV.verifyCitations({ answer: '「' + ONE + '」 제1조(목적)에 따르면 다음과 같이 규정되어 있습니다.\n\n' + glQuote, chunks: [np1, one2], callHaiku: glHaiku });
  eq('한 낱말 제목 + 그 문서 제1조 조각 없음 → 원문 없음(다른 고시와 대조 안 함)', [vgC2.verdicts.map(function (v) { return [v.status, v.law]; }), glJudged.length], [[['missing', ONE]], 0]);
  // 모델이 직접 붙인 표시 — 낫표 제목이 검색 자료에 없으면 원문 없음(종전: 이어받을 법령이 없어 어느 문서든 → 번호이동성 제1조와 대조)
  eq('lawScope: 낫표 제목을 못 맞추면 [](이어받기·어느 문서든 아님)', CV.lawScope(CV.lawNameBefore('「' + GL + '」 '), null, [CV.docFamily(NP)]), []);
  glJudged = [];
  var vgD = await CV.verifyCitations({ answer: '「' + GL + '」 제1조(목적)는 ' + glQuote + '라고 정합니다. [원문 확인됨]', chunks: [np1], callHaiku: glHaiku });
  eq('모델 표시: 낫표 제목을 못 맞추면 원문 없음, 판정기 안 부름', [vgD.verdicts.map(function (v) { return v.status; }), glJudged.length], [['missing'], 0]);
  var vgE = await CV.verifyCitations({ answer: '「' + GL + '」 제1조(목적)는 ' + glQuote + '라고 정합니다. [원문 확인됨]', chunks: [np1, gl1], callHaiku: glHaiku });
  eq('모델 표시: 낫표 제목이 있으면 그 문서와 대조', vgE.verdicts.map(function (v) { return [v.status, v.doc]; }), [['ok', GL]]);

  // ── 2026-10-05 거짓 「원문과 다름」: A 인용문 경계(표시가 문장·칸을 닫음) ──
  var ACT5 = '전기통신사업법(법률)(제21503호)(20261001)';
  var a99 = { id: 991, doc_name: ACT5, article_no: '99조(벌칙)', chunk_index: 230, content: '제99조(벌칙) 다음 각 호의 어느 하나에 해당하는 자는 3억원 이하의 벌금에 처한다.\n1.  제32조의12제1항을 위반하여 부당하게 차별적인 지원금을 지급한 이동통신사업자\n2.  제32조의13제2항을 위반하여 장려금을 제공할 때 이동통신사업자, 대리점 또는 판매점으로 하여금 이용자에게 부당하게 차별적인 지원금을 지급하도록 지시, 강요, 요구, 유도하는 등의 행위를 한 이동통신단말장치 제조업자\n3.  제32조의13제3항을 위반하여 대리점으로 하여금 이용자에게 부당하게 차별적인 지원금을 지급하도록 지시, 강요, 요구, 유도하는 등의 행위를 하거나 특정 부가서비스 또는 요금제 등을 부당하게 차별적으로 권유하도록 하는 특약 또는 조건을 정한 이동통신사업자(그 계열회사를 포함한다)' };
  var a53b = { id: 531, doc_name: ACT5, article_no: '53조(금지행위 등에 대한 과징금의 부과)', chunk_index: 180, content: '제53조(금지행위 등에 대한 과징금의 부과)\n① 방송미디어통신위원회는 제50조제1항을 위반한 행위가 있는 경우에는 해당 전기통신사업자에게 대통령령으로 정하는 매출액의 100분의 3 이하에 해당하는 금액을 과징금으로 부과할 수 있다.' };
  // c19c247f(10-05 00:19): 표시가 마침표 앞에서 문장을 닫았는데 앞 문장이 22자라 '제목 줄'로 읽혀 다음 글머리가 인용문이 됐다
  var ans99 = '**③ 제재 수준**\n- 제32조의13제3항 위반 시: \n\n제32조의13제3항을 위반하여 대리점으로 하여금 이용자에게 부당하게 차별적인 지원금을 지급하도록 지시, 강요, 요구, 유도하는 등의 행위를 하거나 특정 부가서비스 또는 요금제 등을 부당하게 차별적으로 권유하도록 하는 특약 또는 조건을 정한 이동통신사업자(그 계열회사를 포함한다) [원문 확인됨: 전기통신사업법 제99조]\n\n' +
    '는 전기통신사업법 제99조제3호에 따라 **3억원 이하 벌금**에 처해질 수 있습니다[원문 확인됨: 전기통신사업법 제99조제3호].\n- 제50조제1항 위반(금지행위) 시: 방송미디어통신위원회의 시정조치(제52조제1항) 및 \n\n' +
    '해당 전기통신사업자에게 대통령령으로 정하는 매출액의 100분의 3 이하에 해당하는 금액을 과징금으로 부과 [원문 확인됨: 전기통신사업법 제53조]\n\n할 수 있습니다.';
  var c99 = CV.findCitations(ans99);
  eq('A 경계: 마침표 앞 표시는 closed, 뒤 문단 없음', [c99[1].closed, c99[1].after], [true, '']);
  var seen99 = [];
  var v99 = await CV.verifyCitations({ answer: ans99, chunks: [a99, a53b], callHaiku: async function (s, u) { seen99.push(u); return '[{"id":1,"verdict":"일치","reason":""}]'; } });
  ok('A 경계: 판정기 인용문은 그 문장(3억원 이하 벌금), 다음 글머리(시정조치·제52조) 아님',
     seen99.length === 1 && /\[인용 대상\] 전기통신사업법 99조 제3호\n\[인용문\]\n는 전기통신사업법 제99조제3호에 따라 3억원 이하 벌금에 처해질 수 있습니다\n\[원문\]/.test(seen99[0]) && seen99[0].indexOf('시정조치') === -1, seen99[0]);
  eq('A 경계: 상태(99조 통째 인용 확인 · 99조3호 판정 일치 · 53조 통째)', v99.verdicts.map(function (v) { return [v.key, v.status]; }), [['99조', 'ok'], ['99조', 'ok'], ['53조', 'ok']]);
  // 8a3a167a(09-26 18:53): 모델이 빈 줄로 끊은 표 행 — 인용 문단 뒤 칸 「 (제53조) [표시] |」가 다음 표 행을 인용문으로 썼다
  var ansTb = '| 위반 조문 | 제재 | 근거 |\n|---|---|---|\n| 제50조제1항제5호 (금지행위) | 매출액 100분의 3 이하 과징금 | \n\n"방송미디어통신위원회는 제50조제1항을 위반한 행위가 있는 경우에는 해당 전기통신사업자에게 대통령령으로 정하는 매출액의 100분의 3 이하에 해당하는 금액을 과징금으로 부과할 수 있다." [원문 확인됨: 전기통신사업법 제53조]\n\n' +
    ' (제53조) [원문 확인됨: 전기통신사업법 제53조제1항] |\n| 제50조제1항제5호 (금지행위) | 시정조치(중지·공표 등), 미이행시 이행강제금(매출액 0.3% 이내/1일) | 제52조, 제52조의2 |';
  var cTb = CV.findCitations(ansTb);
  eq('A 경계: 표 칸 끝 표시는 closed, 뒤는 그 줄 나머지(" |")만', [cTb[1].closed, cTb[1].after], [true, ' |']);
  var vTb = await CV.verifyCitations({ answer: ansTb, chunks: [a53b], callHaiku: async function () { throw new Error('불려선 안 됨'); } });
  eq('A 경계: 칸 표시는 직전 인용 문단의 같은 조 표시와 중복(dup)으로 지움', [vTb.verdicts.map(function (v) { return [v.key, v.status]; }), vTb.answer.indexOf('제53조제1항]') === -1], [[['53조', 'ok'], ['53조', 'dup']], true]);
  // 쉼표·빗금으로 이어진 다음 구절도 표시의 인용문이 아니다(6090c533 「…3년간[표시] / 통신사실확인자료…」, a30d8d4e 「…하며 [표시], 팀 내부 정리에 따르면…」)
  eq('A 경계: 쉼표·빗금 뒤는 closed', CV.findCitations('전송내역은 제5조에 따라 3년간[원문 확인됨] / 통신사실확인자료 보관기간은 별도 법령 원문 확인이 필요합니다.\n' +
     '이 고시는 제1조에 따라 시장의 공정한 경쟁을 목적으로 하며 [원문 확인됨], 팀 내부 정리에 따르면 초고속인터넷 결합판매에만 적용됩니다.').map(function (c) { return [c.closed, c.after]; }), [[true, ''], [true, '']]);
  // 제목 줄 정상 꼴은 그대로(#155-보론5): 표시 뒤가 줄바꿈·콜론·내용 이어짐이면 뒤 문단이 인용문
  eq('A 경계: 제목 줄·콜론·이어지는 문장은 closed 아님', CV.findCitations('**전파법 제67조(전파사용료)** [원문 확인됨]: "과학기술정보통신부장관은 시설자에게 전파사용료를 부과ㆍ징수할 수 있다."\n\n' +
     '이용기간이 끝난 뒤 계속 이용하려면 **전파법 시행령 제18조(재할당)** [원문 확인됨]에 따라 반드시 주파수이용기간 만료 6개월 전까지 재할당 신청을 해야 합니다.').map(function (c) { return c.closed; }), [false, false]);

  // ── 2026-10-05 B: 1차 「불일치」만 2차 판정(근거 구절 기계 확인) ──
  eq('B spanIn: 공백·문장부호 차이 무시', CV.spanIn('제52조제1항에 따른 조치가 있는 경우', '② 제52조제1항에 따른  조치가 있는 경우에 금지행위로'), true);
  eq('B spanIn: 말줄임 조각은 순서대로', [CV.spanIn('제52조제1항에 … 금지행위로', '제52조제1항에 따른 조치가 있는 경우에 금지행위로'), CV.spanIn('금지행위로 … 제52조제1항에', '제52조제1항에 따른 조치가 있는 경우에 금지행위로')], [true, false]);
  eq('B spanIn: 없는 구절·너무 짧은 구절은 근거 아님', [CV.spanIn('제52조제1항의 조치가 아닌', '② 제52조제1항에 따른 조치가 있는 경우'), CV.spanIn('조치', '조치가 있는 경우'), CV.spanIn('', 'x')], [false, false, false]);
  var a55 = { id: 551, doc_name: ACT5, article_no: '55조(손해배상)', chunk_index: 190, content: '제55조(손해배상)\n① 제51조의3제1항 또는 제2항에 따른 조치가 있는 경우에 그 조치의 원인이 된 위반행위로 피해를 입은 자는 위반행위를 한 자에게 손해배상을 청구할 수 있으며, 그 위반행위를 한 자는 고의 또는 과실이 없었음을 증명하지 못하면 책임을 면할 수 없다. <신설 2025.1.21>\n② 제52조제1항에 따른 조치가 있는 경우에 금지행위로 피해를 입은 자는 금지행위를 한 전기통신사업자에게 손해배상을 청구할 수 있으며, 그 전기통신사업자는 고의 또는 과실이 없었음을 증명하지 못하면 책임을 면할 수 없다. <개정 2025.1.21>' };
  // eb51e653(10-05 14:50) 제55조② — 1차(Haiku)가 원문을 거꾸로 읽어 낸 거짓 '원문과 다름'
  var ans55 = '- 손해배상: 제52조제1항 조치가 있는 경우 피해 이용자는 손해배상을 청구할 수 있고, 사업자가 고의·과실 없음을 증명하지 못하면 책임을 면할 수 없습니다 [원문 확인됨: 전기통신사업법 제55조제2항]';
  var j1False = async function () { return '[{"id":1,"verdict":"불일치","reason":"제52조제1항의 조치가 아닌 금지행위 위반 시 손해배상"}]'; };
  var v55a = await CV.verifyCitations({ answer: ans55, chunks: [a55], callHaiku: j1False });
  eq('B: 2차 판정기가 없으면 종전대로 1차 불일치 = 주황', [v55a.verdicts[0].status, /\[원문 미확인 — 전기통신사업법 제55조제2항과 대조해 판정기가 다르다고 봄\(직접 확인\): 제52조제1항의 조치가 아닌/.test(v55a.answer)], ['mismatch', true]);
  var seen2 = [];
  var v55b = await CV.verifyCitations({ answer: ans55, chunks: [a55], callHaiku: j1False,
    callJudge2: async function (s, u) { seen2.push([s, u]); return '```json\n[{"id":1,"verdict":"일치","source_span":"","claim_span":"","reason":"②항 내용과 같음"}]\n```'; } });
  eq('B: 2차가 일치로 뒤집으면 초록, 표시 그대로, 1·2차 기록', [v55b.verdicts[0].status, v55b.answer === ans55, v55b.verdicts[0].judge.verdict, v55b.verdicts[0].judge2.verdict, v55b.changed], ['ok', true, '불일치', '일치', 0]);
  ok('B: 2차 입력 = 2차 지시문 + 1차와 같은 항목 글(1차 결과·메모는 안 보임)',
     seen2.length === 1 && seen2[0][0] === CV.JUDGE2_SYSTEM && /^### 항목 1\n\[인용 대상\] 전기통신사업법 55조 제2항\n\[인용문\]\n- 손해배상: 제52조제1항 조치가 있는 경우/.test(seen2[0][1]) && seen2[0][1].indexOf('제52조제1항의 조치가 아닌') === -1, seen2[0]);
  var v55c = await CV.verifyCitations({ answer: ans55, chunks: [a55], callHaiku: j1False,
    callJudge2: async function () { return '[{"id":1,"verdict":"불일치","source_span":"제52조제1항의 조치가 아닌 금지행위 위반","claim_span":"제52조제1항 조치가 있는 경우","reason":"조치 요건이 다름"}]'; } });
  eq('B: 2차 불일치라도 원문 구절이 원문에 없으면 회색(자동 대조 못 함)', [v55c.verdicts[0].status, v55c.verdicts[0].judge2.grounded, /\[원문 미확인 — 자동 대조 못 함, 직접 확인: 전기통신사업법 제55조제2항\]/.test(v55c.answer)], ['unclear', false, true]);
  var v55d = await CV.verifyCitations({ answer: ans55, chunks: [a55], callHaiku: j1False, callJudge2: async function () { return '[{"id":1,"verdict":"판단불가","reason":"x"}]'; } });
  var v55e = await CV.verifyCitations({ answer: ans55, chunks: [a55], callHaiku: j1False, callJudge2: async function () { throw new Error('HTTP 529'); } });
  var v55f = await CV.verifyCitations({ answer: ans55, chunks: [a55], callHaiku: j1False, callJudge2: async function () { return '[]'; } });
  eq('B: 2차 판단불가·호출 실패·결과 없음은 회색', [v55d.verdicts[0].status, v55e.verdicts[0].status, v55e.verdicts[0].judge2Error, v55f.verdicts[0].status], ['unclear', 'unclear', 'HTTP 529', 'unclear']);
  // ── #284 관문 Pㄱ1(2026-10-06): 판정 대상 전부를 2차로, 2차가 표시를 정한다, 항목 하나 = 호출 하나 ──
  var j1True = async function () { return '[{"id":1,"verdict":"일치","reason":""}]'; };
  var called2 = 0;
  var v55g = await CV.verifyCitations({ answer: ans55, chunks: [a55], callHaiku: j1True, callJudge2: async function () { called2++; return '[]'; } });
  // #353(2026-12-16): 그래도 없으면 1차가 일치여도 초록이 아니라 회색(12-16 전에는 'ok')
  eq('#284·#353: 1차가 일치여도 2차를 부른다 — 결과 없으면 한 번 더, 그래도 없으면 회색(1차는 judge에 남음)', [called2, v55g.verdicts[0].status, v55g.verdicts[0].judge.verdict, v55g.verdicts[0].judge2Error, v55g.verdicts[0].reason, /\[원문 미확인 — 자동 대조 못 함, 직접 확인: 전기통신사업법 제55조제2항\]/.test(v55g.answer)],
     [2, 'unjudged', '일치', '2차 판정 결과 없음', '2차 판정을 못 마침(1차만 일치)', true]);
  var v55k = await CV.verifyCitations({ answer: ans55, chunks: [a55], callHaiku: j1True, callJudge2: async function () { throw new Error('HTTP 529'); } });
  eq('#353: 1차 일치 + 2차 호출 오류 두 번 → 회색', [v55k.verdicts[0].status, v55k.verdicts[0].judge2Error, /\[원문 미확인 — 자동 대조 못 함, 직접 확인: 전기통신사업법 제55조제2항\]/.test(v55k.answer), /원문 확인됨/.test(v55k.answer)],
     ['unjudged', 'HTTP 529', true, false]);
  var a55one = { id: 552, doc_name: ACT5, article_no: '55조(손해배상)', chunk_index: 191, content: a55.content };
  var ans55two = ans55 + '\n- 손해배상 ①: 제51조의3제1항 또는 제2항에 따른 조치가 있는 경우 그 위반행위로 피해를 입은 자는 손해배상을 청구할 수 있습니다 [원문 확인됨: 전기통신사업법 제55조제1항]';
  var j1True2 = async function () { return '[{"id":1,"verdict":"일치","reason":""},{"id":2,"verdict":"일치","reason":""}]'; };
  var v55l = await CV.verifyCitations({ answer: ans55two, chunks: [a55, a55one], callHaiku: j1True2,
    callJudge2: async function (s, u) { if (/제55조제2항|55조 제2항/.test(u)) throw new Error('refusal'); return '[{"id":1,"verdict":"일치","reason":""}]'; } });
  eq('#353: 두 인용 중 2차가 실패한 하나만 회색, 2차 일치는 초록', v55l.verdicts.map(function (v) { return [v.status, v.judge2Error || null]; }), [['unjudged', 'refusal'], ['ok', null]]);
  var v55h = await CV.verifyCitations({ answer: ans55, chunks: [a55], callHaiku: j1True,
    callJudge2: async function () { return '[{"id":1,"verdict":"불일치","source_span":"제52조제1항에 따른 조치가 있는 경우에 금지행위로 피해를 입은 자는","claim_span":"피해 이용자는","reason":"피해자 범위를 이용자로 좁힘"}]'; } });
  eq('#284: 1차 일치라도 2차가 근거 있는 불일치면 주황(메모는 2차 사유)', [v55h.verdicts[0].status, v55h.verdicts[0].judge.verdict, v55h.verdicts[0].judge2.grounded, /\[원문 미확인 — 전기통신사업법 제55조제2항과 대조해 판정기가 다르다고 봄\(직접 확인\): 피해자 범위를 이용자로 좁힘/.test(v55h.answer)], ['mismatch', '일치', true, true]);
  var v55i = await CV.verifyCitations({ answer: ans55, chunks: [a55], callHaiku: async function () { throw new Error('haiku down'); }, callJudge2: async function () { return '[{"id":1,"verdict":"일치","reason":""}]'; } });
  var v55j = await CV.verifyCitations({ answer: ans55, chunks: [a55], callHaiku: async function () { throw new Error('haiku down'); }, callJudge2: async function () { throw new Error('HTTP 529'); } });
  eq('#284: 1차가 죽어도 2차가 정한다 · 둘 다 죽으면 대조 못 함', [v55i.verdicts[0].status, v55i.verdicts[0].judge, v55j.verdicts[0].status, v55j.verdicts[0].judge2Error], ['ok', null, 'unjudged', 'HTTP 529']);
  var j2Calls = 0;
  await CV.verifyCitations({ answer: ans55, chunks: [a55], callHaiku: j1False, callJudge2: async function () { j2Calls++; if (j2Calls === 1) throw new Error('HTTP 529'); return '[{"id":1,"verdict":"일치","reason":""}]'; } });
  eq('#284: 2차 실패는 한 번 다시 부른다', j2Calls, 2);
  // 한 답의 두 인용 → 1차는 한 호출에 묶고(지시문·꼴 그대로), 2차는 항목마다 따로(각각 「항목 1」 하나만)
  var ans55two = '제55조제1항에 따라 제51조의3제1항 또는 제2항에 따른 조치가 있는 경우 위반행위로 피해를 입은 자는 손해배상을 청구할 수 있습니다 [원문 확인됨: 전기통신사업법 제55조제1항]\n\n' + ans55;
  var seen1 = [], seen2b = [];
  var v2two = await CV.verifyCitations({ answer: ans55two, chunks: [a55], callHaiku: async function (s, u) { seen1.push(u); return '[{"id":1,"verdict":"일치","reason":""},{"id":2,"verdict":"일치","reason":""}]'; },
    callJudge2: async function (s, u) { seen2b.push(u); return '[{"id":1,"verdict":"일치","reason":""}]'; } });
  ok('#284: 1차는 묶음 1호출, 2차는 항목마다 1호출(항목 1만, 서로 다른 대상)',
     seen1.length === 1 && /### 항목 2\n/.test(seen1[0]) && seen2b.length === 2 && seen2b.every(function (u) { return /^### 항목 1\n/.test(u) && u.indexOf('### 항목 2') === -1; }) &&
     seen2b.some(function (u) { return /55조 제1항/.test(u); }) && seen2b.some(function (u) { return /55조 제2항/.test(u); }) && v2two.verdicts.every(function (v) { return v.status === 'ok'; }), [seen1.length, seen2b]);
  // 동시 호출 상한
  var inflight = 0, peak = 0;
  var many = []; for (var mi = 0; mi < 9; mi++) many.push({ id: mi + 1, target: 't' + mi, claim: 'c' + mi, source: 's' + mi });
  var outMany = await CV.judgeEachSecond(many, async function (s, u) { inflight++; peak = Math.max(peak, inflight); await new Promise(function (r) { setTimeout(r, 5); }); inflight--; return '[{"id":1,"verdict":"일치","reason":"' + u.match(/\[인용 대상\] (t\d)/)[1] + '"}]'; });
  eq('#284: 2차 동시 호출은 JUDGE2_CONCURRENCY(6)까지, 결과는 항목 순서대로', [CV.JUDGE2_CONCURRENCY, peak, outMany.map(function (x) { return x.v.reason; }).join(',')], [6, 6, 't0,t1,t2,t3,t4,t5,t6,t7,t8']);

  // ── #284 판정 원문이 지침서 글뿐이면 실DB 조문으로(swapPromptArticles) ──
  var promptSw = '…\n■ 전파법 제16조(재할당) [원문 확인됨]\n① 과기정통부장관은 이용기간이 끝난 주파수를 이용기간이 끝날 당시의 주파수 이용자에게 재할당할 수 있다.\n③ 과기정통부장관은 재할당을 하지 아니하는 경우 또는 새로운 조건을 붙이려는 경우 이용기간이 끝나기 1년 전에 미리 주파수 이용자에게 알려야 한다.\n\n' +
    '■ 전파법 제24조 제2항 — 무선국 자기적합확인 (2026.4.21 신설, 법률 제21553호, 시행 2026.10.22) [원문 확인됨]\n② 제1항에도 불구하고 대통령령으로 정하는 무선국의 시설자는 스스로 확인하고 그 결과를 제출하여 준공검사를 갈음할 수 있다.';
  var full16 = '제16조(재할당)\n① 과학기술정보통신부장관은 이용기간이 끝난 주파수를 이용기간이 끝날 당시의 주파수 이용자에게 재할당할 수 있다.\n③ 과학기술정보통신부장관은 제1항제2호나 제3호에 해당하여 재할당을 하지 아니하는 경우 또는 제12조에 따라 할당한 주파수를 제11조제1항 단서에 따라 주파수할당 대가를 받고 재할당하는 등 새로운 조건을 붙이려는 경우에는 이용기간이 끝나기 1년 전에 미리 주파수 이용자에게 알려야 한다.';
  var lawRows = {
    '전파법|16조': [{ id: 1601, doc_name: '전파법(법률)(제21553호)(20261022)', article_no: '16조(재할당)', chunk_index: 32, content: full16, status: 'pending' },
                   { id: 1602, doc_name: '전파법(법률)(제21065호)(20260102)', article_no: '16조(재할당)', chunk_index: 32, content: full16, status: 'current' },
                   { id: 1603, doc_name: '전파법(법률)(제21065호)(20260102)', article_no: '16조의2(주파수이용권의 양도)', chunk_index: 34, content: '제16조의2 …', status: 'current' }],
    '전파법|24조': [{ id: 2401, doc_name: '전파법(법률)(제21065호)(20260102)', article_no: '24조(검사)', chunk_index: 60, content: '제24조(검사)\n① 옛 판 … ② 옛 판의 제2항', status: 'current' },
                   { id: 2402, doc_name: '전파법(법률)(제21553호)(20261022)', article_no: '24조(검사)', chunk_index: 61, content: '제24조(검사)\n① …\n② 제1항에도 불구하고 대통령령으로 정하는 무선국의 시설자는 대통령령으로 정하는 바에 따라 그 무선설비가 기술기준에 적합한지의 여부에 대하여 스스로 확인하고 그 결과를 과학기술정보통신부장관에게 제출하여 준공검사를 갈음할 수 있다.', status: 'pending' }],
  };
  var fetched = [];
  var fetchLaw = async function (fam, key) { fetched.push(fam + '|' + key); return lawRows[fam + '|' + key] || []; };
  var ans16 = '전파법 제16조제3항에 따라 재할당을 하지 아니하는 경우 또는 새로운 조건을 붙이려는 경우 이용기간이 끝나기 1년 전에 미리 주파수 이용자에게 알려야 합니다 [원문 확인됨: 전파법 제16조제3항]';
  var src2 = [];
  var vSw = await CV.verifyCitations({ answer: ans16, chunks: [], systemPrompt: promptSw, callHaiku: j1True, fetchLawArticle: fetchLaw,
    callJudge2: async function (s, u) { src2.push(u); return '[{"id":1,"verdict":"불일치","source_span":"제1항제2호나 제3호에 해당하여 재할당을 하지 아니하는 경우","claim_span":"재할당을 하지 아니하는 경우 또는","reason":"통지 대상 사유 한정 누락"}]'; } });
  eq('#284 원문 바꾸기: 지침서 글뿐인 제16조 → 실DB 현행판(16조의2 제외)으로 대조, 출처 swap, 주황',
     [fetched, vSw.verdicts[0].doc, vSw.verdicts[0].srcPrompt, vSw.verdicts[0].status, /제1항제2호나 제3호에 해당하여/.test(src2[0] || ''), vSw.verdicts[0].verbatim],
     [['전파법|16조'], '전파법(법률)(제21065호)(20260102)', 'swap', 'mismatch', true, false]);
  var vKeep = await CV.verifyCitations({ answer: ans16, chunks: [], systemPrompt: promptSw, callHaiku: j1True });
  eq('#284 원문 바꾸기: 받을 수단이 없으면 종전대로 지침서 글(출처 kept)', [vKeep.verdicts[0].doc, vKeep.verdicts[0].srcPrompt, vKeep.verdicts[0].status], ['전파법(시스템 프롬프트 핵심 조문)', 'kept', 'ok']);
  var vFail = await CV.verifyCitations({ answer: ans16, chunks: [], systemPrompt: promptSw, callHaiku: j1True, callJudge2: async function () { throw new Error('불려선 안 됨'); },
    fetchLawArticle: async function () { throw new Error('db down'); } });
  eq('#284 원문 바꾸기: 못 받으면 지침서 글과 맞아도 회색(출처 failed, 판정기 안 부름)', [vFail.verdicts[0].srcPrompt, vFail.verdicts[0].status, /\[원문 미확인 — 자동 대조 못 함, 직접 확인/.test(vFail.answer)], ['failed', 'unclear', true]);
  fetched = [];
  var ans24b = '전파법 제24조제2항에 따라 대통령령으로 정하는 무선국의 시설자는 스스로 확인한 결과를 제출해 준공검사를 갈음할 수 있습니다 [원문 확인됨: 전파법 제24조제2항]';
  var vHint = await CV.verifyCitations({ answer: ans24b, chunks: [], systemPrompt: promptSw, callHaiku: j1True, callJudge2: async function () { return '[{"id":1,"verdict":"일치","reason":""}]'; }, fetchLawArticle: fetchLaw });
  eq('#284 원문 바꾸기: 지침서 머리줄의 「제N호」가 있으면 그 판(시행예정 제21553호)', [fetched, vHint.verdicts[0].doc, vHint.verdicts[0].srcPrompt, vHint.verdicts[0].status], [['전파법|24조'], '전파법(법률)(제21553호)(20261022)', 'swap', 'ok']);
  var vHintMiss = await CV.verifyCitations({ answer: ans24b, chunks: [], systemPrompt: promptSw, callHaiku: j1True, fetchLawArticle: async function () { return [lawRows['전파법|24조'][0]]; } });
  eq('#284 원문 바꾸기: 「제N호」 판이 없으면 현행판으로 대신하지 않는다(회색)', [vHintMiss.verdicts[0].srcPrompt, vHintMiss.verdicts[0].status], ['failed', 'unclear']);
  fetched = [];
  var real16 = { id: 98637, doc_name: '전파법(법률)(제21065호)(20260102)', article_no: '16조(재할당)', chunk_index: 32, content: full16 };
  var vReal = await CV.verifyCitations({ answer: ans16, chunks: [real16], systemPrompt: promptSw, callHaiku: j1True, fetchLawArticle: fetchLaw });
  eq('#284 원문 바꾸기: 검색 자료에 같은 조 실제 조문이 있으면 받지 않는다(그 조문이 원문)', [fetched, vReal.verdicts[0].doc, vReal.verdicts[0].srcPrompt || null], [[], '전파법(법률)(제21065호)(20260102)', null]);
  // 지침서 조각이 주석 줄까지 붙어 실제 조문보다 길어도 실제 조문이 원문(10-06 배포본 확인 — 시행령 제18조가 kept로 나왔다)
  var prompt18 = '…\n■ 전파법 시행령 제18조(재할당) [원문 확인됨]\n① 법 제16조제1항 본문에 따라 주파수할당을 받은 자가 주파수이용기간이 만료되어 주파수재할당을 받으려면 주파수이용기간 만료 6개월 전에 재할당신청을 하여야 한다.\n→ 핵심 기한: 주파수이용기간 만료 6개월 전까지 재할당 신청 (법정 기한) — 이 주석 줄 때문에 지침서 조각이 더 길다';
  var real18 = { id: 38449, doc_name: '전파법 시행령(대통령령)(제35801호)(20251001)', article_no: '18조(재할당)', chunk_index: 30, content: '제18조(재할당)\n① 법 제16조제1항 본문에 따라 주파수할당을 받은 자가 주파수이용기간이 만료되어 주파수재할당을 받으려면 주파수이용기간 만료 6개월 전에 재할당신청을 하여야 한다.' };
  var ans18 = '시행령상 재할당 신청은 이용기간 만료 6개월 전까지 해야 하며 늦으면 재할당 대상에서 빠질 수 있습니다 [원문 확인됨: 전파법 시행령 제18조제1항]';
  var v18 = await CV.verifyCitations({ answer: ans18, chunks: [real18], systemPrompt: prompt18, callHaiku: j1True, fetchLawArticle: fetchLaw });
  var v18old = await CV.verifyCitations({ answer: ans18, chunks: [real18], systemPrompt: prompt18, callHaiku: j1True });
  eq('#284 원문 바꾸기: 지침서 조각이 더 길어도 실제 조문이 있으면 그것이 원문(받을 수단이 없으면 종전대로)', [v18.verdicts[0].doc, v18old.verdicts[0].doc], ['전파법 시행령(대통령령)(제35801호)(20251001)', '전파법 시행령(시스템 프롬프트 핵심 조문)']);
  fetched = [];
  await CV.verifyCitations({ answer: '전기통신사업법 제55조제2항에 따라 피해자는 손해배상을 청구할 수 있습니다 [원문 확인됨: 전기통신사업법 제55조제2항]', chunks: [a55], systemPrompt: promptSw, callHaiku: j1True, fetchLawArticle: fetchLaw });
  eq('#284 원문 바꾸기: 인용이 가리키지 않은 지침서 조문은 받지 않는다', fetched, []);
  // 진짜 불일치(사내 그림 07 꼴 — 원문이 한정한 주체 「다음 각 호의 어느 하나에 해당하는 자」를 뺀 인용): 둘 다 불일치 + 두 구절 실재 → 주황, 메모는 2차 사유
  var r24 = { id: 98665, doc_name: '전파법(법률)(제21065호)(20260102)', article_no: '24조(검사)', chunk_index: 60, content: '제24조(검사)\n① 다음 각 호의 어느 하나에 해당하는 자는 무선설비가 준공된 경우 과학기술정보통신부장관에게 준공신고를 하고 그 무선설비가 기술기준 및 무선종사자의 자격ㆍ정원배치기준에 적합한지의 여부에 대하여 검사(이하 "준공검사"라 한다)를 받아야 한다.\n1. 제21조제4항에 따라 무선국 개설허가 또는 변경허가를 받은 자\n2. 제22조의2제1항에 따라 제19조의2제1항제3호 또는 제4호에 해당하는 무선국의 개설신고 또는 변경신고를 한 자' };
  var ans24 = '전파법 제24조제1항에 따르면 "무선설비가 준공된 경우 과학기술정보통신부장관에게 준공신고를 하고 그 무선설비가 기술기준에 적합한지의 여부에 대하여 검사(준공검사)를 받아야 한다" [원문 확인됨: 전파법 제24조제1항]';
  var v24 = await CV.verifyCitations({ answer: ans24, chunks: [r24], callHaiku: async function () { return '[{"id":1,"verdict":"불일치","reason":"주체 생략"}]'; },
    callJudge2: async function () { return '[{"id":1,"verdict":"불일치","source_span":"다음 각 호의 어느 하나에 해당하는 자는","claim_span":"무선설비가 준공된 경우 과학기술정보통신부장관에게 준공신고를 하고","reason":"의무 주체(각 호의 자) 한정을 뺌"}]'; } });
  eq('B: 둘 다 불일치 + 구절 실재 → 주황, 메모는 2차 사유', [v24.verdicts[0].status, v24.verdicts[0].judge2.grounded, v24.answer.indexOf('[원문 미확인 — 전파법 제24조제1항과 대조해 판정기가 다르다고 봄(직접 확인): 의무 주체(각 호의 자) 한정을 뺌]') !== -1], ['mismatch', true, true]);
  // ── #286(2026-10-07) 법령 이름 없는 참조(「법 제N조」·「영 제N조」·맨 「제N조」)의 법령 추측 — 38abd528 「3G 서비스 종료 절차」 5절 표 ──
  // 3절 끝 「전파법 제92조제3호」를 이어받은 표의 「법 제19조①」(폐업 60일 전 서류 제출)이 전파법 제19조(무선국 개설허가)와 대조돼 거짓 '원문과 다름' 3개,
  // 「영 제24조①」·「법 제96조②」는 전파법 시행령·전파법에서 찾아 거짓 '원문 없음' 2개. 전기통신사업법 제19조·시행령 제24조·제96조는 자료에 있었다.
  var G = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'cite_verify_3g_fixture.json'), 'utf8'));
  var g0 = await CV.verifyCitations({ answer: G.answer, chunks: G.chunks, annexSources: [] });   // 판정기 없음 — 대상 선택만 본다
  eq('#286 1~3절의 이름 적은 표시 11개는 추측이 아니다(종전 그대로)', g0.verdicts.slice(0, 11).map(function (v) { return v.lawGuess || null; }), [null, null, null, null, null, null, null, null, null, null, null]);
  eq('#286 5절 표: 「법 제19조①」·「영 제24조①」·「법 제19조③3호」·「법 제96조②」는 이어받은 전파법이 아니라 인용문 낱말이 든 전기통신사업법(시행령), 「전파법 제25조의2①」은 이름대로',
     g0.verdicts.slice(11).map(function (v) { return [v.key, v.law, v.lawGuess || null, v.guessEvidence == null ? null : v.guessEvidence]; }),
     [['19조', '전기통신사업법', 'claim', true], ['19조', '전기통신사업법', 'claim', true], ['24조', '전기통신사업법 시행령', 'claim', true],
      ['19조', '전기통신사업법', 'claim', true], ['25조의2', '전파법', null, null], ['96조', '전기통신사업법', 'claim', true]]);
  var gCites = CV.findCitations(G.answer);
  var gRow1 = gCites.filter(function (c) { return c.line.indexOf('승인신청 시점') !== -1; })[0];
  var g19r = G.chunks.filter(function (c) { return /^19조/.test(c.article_no) && /^전파법/.test(c.doc_name); }).map(function (c) { return c.content; }).join('\n');
  var g19t = G.chunks.filter(function (c) { return /^19조/.test(c.article_no) && /^전기통신사업법/.test(c.doc_name); }).map(function (c) { return c.content; }).join('\n');
  eq('#286 낱말 근거: 표 행 「폐업 예정일 60일 전까지 서류 제출」 — 전파법 제19조 0/8, 전기통신사업법 제19조 6/8',
     [CV.claimRelevance(gRow1.line, g19r).hits, CV.claimRelevance(gRow1.line, g19t).hits, CV.claimRelevance(gRow1.line, g19t).n], [0, 6, 8]);
  eq('#286 낱말 세기: 조사는 어간 3자 이상 남을 때만(이용자에게 → 이용자, 이용자 → 이용 아님), 조사로 끝나는 2자·숫자만 남는 조각은 안 센다',
     [CV.claimRelevance('이용자에게 60일 전까지', '이용계약 60 전까지').hits, CV.claimRelevance('이용자에게 고지', '이용자에게 고지하고').hits, CV.claimRelevance('장은 자는 응급조치', '장은 자는 대피').n], [1, 2, 1]);
  // 판정기가 모두 「일치」면 표 6행이 전부 초록으로 남는다(표시 글자 그대로)
  var gAll = await CV.verifyCitations({ answer: G.answer, chunks: G.chunks, annexSources: [], callHaiku: async function (s, u) { var n = (u.match(/### 항목 \d+/g) || []).length; return JSON.stringify(Array.from({ length: n }, function (_, i) { return { id: i + 1, verdict: '일치', reason: '' }; })); },
    callJudge2: async function () { return '[{"id":1,"verdict":"일치","reason":""}]'; } });
  // #288 ⓓ′: 1행 「법 제19조①, 영 제24조①」은 두 조문을 한 원문으로 대조하므로 채운 이름표도 둘
  eq('#286 판정기 모두 일치 → 표 6행 전부 초록, 법령 이름 없던 표시는 대조한 조문으로 채움(#286-보론, 다중 원문은 조문 모두 #288)', [gAll.verdicts.slice(11).map(function (v) { return v.status; }), gAll.answer.indexOf('| 법 제19조①, 영 제24조① [원문 확인됨: 전기통신사업법 제19조제1항·전기통신사업법 시행령 제24조제1항] |') !== -1, gAll.answer.indexOf('| 영 제24조① [원문 확인됨: 전기통신사업법 시행령 제24조제1항] |') !== -1, gAll.answer.indexOf('[원문 확인됨: 전기통신사업법 제19조제1항]') !== -1, gAll.filled], [['ok', 'ok', 'ok', 'ok', 'ok', 'ok'], true, true, true, 6]);
  // 이름을 적은 초록(1~3절 11개)은 글자 그대로 — 바뀐 표시 0, 채움은 5절 표의 6개뿐(전파법 제25조의2 행도 「[원문 확인됨]」만 적어 채움)
  eq('#286-보론 이름 적은 초록은 글자 그대로', [gAll.changed, gAll.answer.indexOf('[원문 확인됨: 전기통신사업법 제19조제3항]') !== -1, gAll.answer.indexOf('[원문 확인됨: 전파법 제25조의2제1항]') !== -1], [0, true, true]);
  // ⓒ 추측한 법령의 조문에 인용문 낱말이 없으면 「불일치」는 주황이 아니라 회색 + 어느 조문으로 봤는지. 전기통신사업법 제19조가 자료에 없어 바꿔 고를 데도 없는 경우
  var g19only = G.chunks.filter(function (c) { return /^전파법\(/.test(c.doc_name); });
  var ansG = '전파법 제92조제3호: 무선국 폐지·휴지 신고를 하지 않은 경우 100만원 이하의 과태료. [원문 확인됨: 전파법 제92조제3호]\n\n| 구분 | 핵심 사항 | 근거 |\n|---|---|---|\n| 승인신청 시점 | 폐업 예정일 **60일 전까지** 서류 제출 | 법 제19조① [원문 확인됨] |';
  var jMis = async function () { return '[{"id":1,"verdict":"불일치","reason":"모의"}]'; };
  var j2Mis = async function (s, u) { var src = (u.split('\n[원문]\n')[1] || '').replace(/\s+/g, ' ').trim(); return JSON.stringify([{ id: 1, verdict: '불일치', source_span: src.slice(0, 40), claim_span: '폐업 예정일 60일 전까지 서류 제출', reason: '제19조①은 무선국 개설허가 규정' }]); };
  var gc = await CV.verifyCitations({ answer: ansG, chunks: g19only, annexSources: [], callHaiku: jMis, callJudge2: j2Mis });
  eq('#286 ⓒ 이어받은 전파법 제19조에 인용문 낱말이 없으면(0/8) 2차 불일치라도 회색 + 「…으로 대조」 표기, 주황 아님',
     [gc.verdicts[1].status, gc.verdicts[1].lawGuess, gc.verdicts[1].guessEvidence, /\| 법 제19조① \[원문 미확인 — 자동 대조 못 함, 직접 확인: 법령 이름 없음 → 전파법 제19조제1항과 대조하면 다름\(인용문 낱말이 그 조문에 없음\)\] \|/.test(gc.answer), gc.verdicts[1].reason],
     ['unclear', 'inherit', false, true, '법령 이름 없는 인용 — 전파법 제19조제1항으로 보고 대조하면 다름(인용문 낱말이 그 조문에 없음)']);
  // 같은 글에 전기통신사업법 제19조도 있으면 그쪽으로 바꿔 고르고(낱말 6/8), 그때의 「불일치」는 종전대로 주황 — 어느 조문으로 봤는지 함께
  var gc2 = await CV.verifyCitations({ answer: ansG, chunks: G.chunks, annexSources: [], callHaiku: jMis, callJudge2: j2Mis });
  eq('#286 바꿔 고른 법령에 낱말 근거가 있으면 「불일치」는 주황 그대로(+ 어느 조문으로 봤는지)',
     [gc2.verdicts[1].status, gc2.verdicts[1].law, gc2.verdicts[1].lawGuess, /\[원문 미확인 — 법령 이름 없음 → 전기통신사업법 제19조제1항과 대조해 판정기가 다르다고 봄\(직접 확인\): 제19조①은 무선국 개설허가 규정\]/.test(gc2.answer)], ['mismatch', '전기통신사업법', 'claim', true]);
  // 이름을 적은 법령은 종전 그대로(#240 ①): 낱말이 전기통신사업법 쪽에 들어도 전파법 제19조와 대조하고 「불일치」는 주황
  var ansN = '| 승인신청 시점 | 폐업 예정일 **60일 전까지** 서류 제출 | 전파법 제19조① [원문 확인됨: 전파법 제19조제1항] |';
  var gn = await CV.verifyCitations({ answer: ansN, chunks: G.chunks, annexSources: [], callHaiku: jMis, callJudge2: j2Mis });
  eq('#286 이름 적은 「전파법 제19조①」은 추측이 아니다 — 전파법과 대조, 불일치 = 주황(종전)', [gn.verdicts[0].law, gn.verdicts[0].lawGuess || null, gn.verdicts[0].status], ['전파법', null, 'mismatch']);
  // 못 맞춘 약한 이름(「…고시 제2026-11호 제1조」)은 이름을 적은 것이라 다른 법령으로 바꾸지 않는다(이어받은 법령에 없으면 종전대로 원문 없음) — c19c247f
  var goal1 = { id: 'g1', doc_name: '경제적 이익 등 제공의 부당한 이용자 차별행위에 관한 세부기준(방송미디어통신위원회고시)(제2026-20호)(20260601)', article_no: '1조(목적)', chunk_index: 1,
    content: '제1조(목적) 이 기준은 「전기통신사업법」 제50조제1항제5호에 따른 금지행위 중 경제적 이익 등 제공의 부당한 이용자 차별행위의 세부기준을 정함을 목적으로 한다.' };
  var ansW = '전기통신사업법 제50조제1항은 금지행위를 정합니다. [원문 확인됨: 전기통신사업법 제50조제1항]\n\n방송미디어통신위원회고시 제2026-11호 제1조는 전기통신사업법 제50조제1항제5호의 금지행위 중 부당한 이용자 차별행위의 세부기준을 정함을 목적으로 합니다. [원문 확인됨: 방송미디어통신위원회고시 제2026-11호 제1조]';
  var gw = await CV.verifyCitations({ answer: ansW, chunks: [a50, goal1], annexSources: [] });
  // #288 ⓑ: 「…고시 제2026-11호」는 고시 번호로 적은 이름 — 자료에 그 번호의 문서가 없으면(여기 고시는 제2026-20호) 앞 법령(전기통신사업법)을
  // 이어받지 않고 그 이름대로 원문 없음(종전 #286은 이름을 못 읽어 「전기통신사업법 제1조 없음 (법령 이름 없음 → …)」이었다). 목적 조문으로도 안 바꾼다
  eq('#288 ⓑ 「…고시 제2026-11호 제1조」 — 자료에 그 번호 문서가 없으면 그 이름대로 원문 없음(이어받지 않음, 다른 고시의 목적 조문으로도 안 바꿈)',
     [gw.verdicts[1].status, gw.verdicts[1].reason, gw.verdicts[1].lawGuess || null, gw.answer.indexOf('[원문 미확인 — 검색 자료에 방송미디어통신위원회고시 제2026-11호 제1조 없음]') !== -1], ['missing', '방송미디어통신위원회고시 제2026-11호 1조 원문 없음', null, true]);
  // 이름을 적었는데 못 맞춘 것(「주파수 이용 지침」 — 지침으로 끝나 보통 이름, 문서 없음)은 #240 ①대로 원문 없음, 추측 아님
  var x5 = { id: 'x5', doc_name: '전기통신사업법(법률)(제21503호)(20261001)', article_no: '5조(전기통신사업의 구분 등)', chunk_index: 5, content: '제5조(전기통신사업의 구분 등)\n① 전기통신사업은 기간통신사업 및 부가통신사업으로 구분한다.\n② 기간통신사업은 전기통신회선설비를 설치하거나 이용하여 기간통신역무를 제공하는 사업으로 한다.' };
  var ansNm = '전파법 제92조제3호: 신고를 하지 않은 경우 100만원 이하의 과태료. [원문 확인됨: 전파법 제92조제3호]\n\n주파수 이용 지침 제5조는 전기통신사업을 기간통신사업과 부가통신사업으로 구분하고 기간통신사업을 기간통신역무를 제공하는 사업으로 정합니다. [원문 확인됨: 주파수 이용 지침 제5조]';
  var gnm = await CV.verifyCitations({ answer: ansNm, chunks: [x5].concat(g19only), annexSources: [] });
  eq('#286 못 맞춘 보통 이름(…지침)은 추측이 아니다 — 낱말이 전기통신사업법 제5조에 들어도 원문 없음(#240 ①)', [gnm.verdicts[1].status, gnm.verdicts[1].reason, gnm.verdicts[1].lawGuess || null], ['missing', '지침 5조 원문 없음', null]);
  // 약한 이름(법령 종류 낱말로 끝나지 않는 「주파수 세부사항 제5조」, 맞는 문서 없음 → 앞 법령 이어받기): 이름을 적은 것이라 바꾸지 않고 종류 weak로 기록
  var ansWk = ansNm.replace(/주파수 이용 지침 제5조/g, '주파수 세부사항 제5조');
  var gwk = await CV.verifyCitations({ answer: ansWk, chunks: [x5].concat(g19only), annexSources: [] });
  eq('#286 못 맞춘 약한 이름은 이어받은 전파법에서 찾아 원문 없음 — 낱말이 전기통신사업법 제5조에 들어도 바꾸지 않는다(종류 weak)',
     [gwk.verdicts[1].status, gwk.verdicts[1].reason, gwk.verdicts[1].lawGuess || null, /\[원문 미확인 — 검색 자료에 전파법 제5조 없음 \(법령 이름 못 맞춤 → 전파법으로 봄 · 표시: 주파수 세부사항 제5조\)\]/.test(gwk.answer)], ['missing', '전파법 5조 원문 없음', 'weak', true]);
  // 목적·정의 조문으로는 바꿔 고르지 않는다 — 맨 「제1조」가 앞 법령(전파법)에 없고 낱말이 다른 법령 제1조에 들어도
  var ansB = '전파법 제92조제3호: 신고를 하지 않은 경우 100만원 이하의 과태료. [원문 확인됨: 전파법 제92조제3호]\n\n제1조는 금지행위 중 부당한 이용자 차별행위의 세부기준을 정함을 목적으로 합니다. [원문 확인됨]';
  var gb = await CV.verifyCitations({ answer: ansB, chunks: [goal1].concat(g19only), annexSources: [] });
  eq('#286 목적 조문(제1조)으로는 바꿔 고르지 않는다', [gb.verdicts[1].status, gb.verdicts[1].lawGuess], ['missing', 'inherit']);

  // ── #286-보론2(2026-10-07, 사내 관찰 ①②④) ──
  // ① 겹침 동률(둘 다 0)이면 낱말 근거 → 이름 적은 후보 → 앞의 것: 「제19조제1항(…) 위반 시 전기통신사업법 제104조제5항제2호 … 과태료」 줄은 제104조와 대조
  var ansTie = '전기통신사업법 제19조제1항은 60일 전 고지를 정합니다. [원문 확인됨: 전기통신사업법 제19조제1항]\n\n- 제19조제1항(사업의 휴업·폐업) 위반 시 전기통신사업법 제104조제5항제2호에 따라 1천만원 이하의 과태료가 부과됩니다. [원문 확인됨]';
  var vTie = await CV.verifyCitations({ answer: ansTie, chunks: G.chunks, annexSources: [] });
  // #288 ⓓ′: 한 줄에 조문 둘(제19조·제104조)이 다 자료에 있으면 둘 다 원문으로 보낸다 — 대표 조문(기록 key)은 종전 규칙대로 이름 적은 제104조
  eq('#286-보론2 ① 과태료 문장은 앞의 이름 없는 의무 조문(제19조)이 아니라 낱말이 드는 이름 적은 제104조가 대표(#288부터 제19조도 함께 대조)', [vTie.verdicts[1].key, vTie.verdicts[1].law, vTie.verdicts[1].lawGuess || null, vTie.verdicts[1].cmp, vTie.verdicts[1].multi], ['104조', '전기통신사업법', null, '전기통신사업법 제19조제1항·전기통신사업법 제104조제5항제2호', ['전기통신사업법 제19조제1항', '전기통신사업법 제104조제5항제2호']]);
  // 뚜렷한 낱말 차이(3개 이상)만 이름보다 앞: 이름 적은 조문이 곁가지(「벌칙은 … 제96조 참조」)인 줄은 본문이 말하는 이름 없는 조문과 대조
  var ansSide = '전파법 제92조제3호: 신고 없는 폐지는 과태료. [원문 확인됨: 전파법 제92조제3호]\n\n- 제19조제1항은 기간통신사업의 휴업·폐업 예정일 60일 전까지 이용자에게 알리고 승인을 받도록 정하며, 벌칙은 전기통신사업법 제96조 참조 [원문 확인됨]';
  var vSide = await CV.verifyCitations({ answer: ansSide, chunks: G.chunks, annexSources: [] });
  eq('#286-보론2 ① 이름 적은 조문이 곁가지면(낱말 3개 이상 차이) 본문이 말하는 이름 없는 조문(제19조, 바꿔 고른 전기통신사업법)과 대조', [vSide.verdicts[1].key, vSide.verdicts[1].law, vSide.verdicts[1].lawGuess], ['19조', '전기통신사업법', 'claim']);
  // 작은 차이(표 행 「전파법 제25조의2①, 영 제51조」 5 대 7)는 이름 적은 쪽, 둘 다 이름 없으면(「법 제19조①, 영 제24조①」 6 대 7) 앞의 것 — 위 5절 표 기대값이 그것
  // ② 법령 번호는 호가 아니다
  var p21553 = CV.parseSegment('전파법 제24조제2항(법률 제21553호) ');
  eq('#286-보론2 ② 「(법률 제21553호)」·「고시 제2026-11호」·「대통령령 제35801호」는 호로 읽지 않는다', [p21553.key, p21553.paras, p21553.items, CV.parseSegment('방송미디어통신위원회고시 제2026-11호 제1조 ').items, CV.parseSegment('전파법 시행령 제51조(대통령령 제35801호) 제2항 제3호 ').items], ['24조', [2], [], [], ['3']]);
  var v21553 = await CV.verifyCitations({ answer: '전파법 제24조제2항에 따라 스스로 확인한 결과를 제출해 준공검사를 갈음할 수 있습니다 [원문 확인됨: 전파법 제24조제2항(법률 제21553호)]', chunks: [lawRows['전파법|24조'][1]], annexSources: [] });
  eq('#286-보론2 ② 표시 안 「(법률 제21553호)」가 있어도 호 검사로 원문 없음이 되지 않는다', [v21553.verdicts[0].status, v21553.verdicts[0].items], ['unjudged', []]);
  // ④ 「동 가이드라인 제3조」의 「동」은 이름이 아니다 — (표시: …) 메모 안 붙음
  eq('#286-보론2 ④ 「동 가이드라인 제3조」는 그 가이드라인과 같은 문서로 본다(표시 메모 없음)', [CV.shownDiffers('동 가이드라인 제3조', { key: '3조', kind: 'article' }, '이동통신용 무선설비 예비전원설비 설치 가이드라인'), CV.shownDiffers('전파법 제3조', { key: '3조', kind: 'article' }, '전기통신사업법')], [false, true]);

  // ── #288 (2026-10-07, Fable 판정 local_docs/자문세문제_판정_261007.md §4·§5·§12) ──
  var allOk1 = async function (s, u) { var n = (u.match(/### 항목 \d+/g) || []).length; return JSON.stringify(Array.from({ length: n }, function (_, i) { return { id: i + 1, verdict: '일치', reason: '' }; })); };
  var allOk2 = async function () { return '[{"id":1,"verdict":"일치","reason":""}]'; };
  // 2차 「불일치」 + 근거 구절이 실제로 있는 꼴(grounded) — 원문·인용문 앞부분을 그대로 옮긴다
  var misGround = async function (s, u) {
    var claim = (u.split('[인용문]\n')[1] || '').split('\n[원문]\n')[0], src = u.split('\n[원문]\n')[1] || '';
    return JSON.stringify([{ id: 1, verdict: '불일치', source_span: src.replace(/\s+/g, ' ').trim().slice(0, 30), claim_span: claim.replace(/\s+/g, ' ').trim().slice(0, 20), reason: '모의 불일치' }]);
  };
  var famOf = CV.docFamily;
  // ⓐ 대상 없는 토막 표시 — 바로 앞 문단에 표시가 있으면 중복(지움), 숫자 든 토막은 종전대로, 앞 문단에 표시가 없으면 그 문단으로 대조
  var ansFrag = '전기통신사업법 제50조제1항의 \n\n"이용약관과 다르게 전기통신서비스를 제공하거나 전기통신이용자의 이익을 해치는 행위" [원문 확인됨: 전기통신사업법 제50조제1항제5호]\n\n 등 금지행위와 연계될 소지가 있습니다[원문 확인됨].\n- 다음 항목';
  var vFrag = await CV.verifyCitations({ answer: ansFrag, chunks: [a50], annexSources: [], autoTag: false, quoteTag: false });
  eq('#288 ⓐ 토막 표시(c08 꼴): 바로 앞 인용 문단에 표시가 있으면 중복으로 지운다', [vFrag.verdicts[1].status, vFrag.verdicts[1].key, vFrag.answer.indexOf('소지가 있습니다.') !== -1], ['dup', '50조', true]);
  var vFragN = await CV.verifyCitations({ answer: ansFrag.replace(' 등 금지행위와 연계될 소지가 있습니다', '과태료는 3천만원입니다'), chunks: [a50], annexSources: [], autoTag: false, quoteTag: false });
  eq('#288 ⓐ 숫자 든 토막(「과태료는 3천만원입니다[표시]」)은 지우지 않는다 — 종전대로 못 읽음(회색)', vFragN.verdicts[1].status, 'unparsed');
  var vFrag2 = await CV.verifyCitations({ answer: '전기통신사업법 제50조제1항제5호는 이용약관과 다르게 전기통신서비스를 제공하거나 전기통신이용자의 이익을 해치는 행위를 금지행위로 정합니다\n\n고 규정합니다[원문 확인됨].', chunks: [a50], annexSources: [], autoTag: false, quoteTag: false });
  eq('#288 ⓐ 앞 문단에 표시가 없으면 그 문단의 조문·글로 대조(판정기행)', [vFrag2.verdicts[0].status, vFrag2.verdicts[0].key, vFrag2.verdicts[0].law], ['unjudged', '50조', '전기통신사업법']);
  var vFrag3 = await CV.verifyCitations({ answer: '규정 설명은 위와 같습니다. 조문을 보면 이용약관과 다른 제공이 문제입니다\n\n고 규정합니다[원문 확인됨].', chunks: [a50], annexSources: [], autoTag: false, quoteTag: false });
  eq('#288 ⓐ 앞 문단에 표시도 조 언급도 없으면 종전대로 못 읽음', vFrag3.verdicts[0].status, 'unparsed');

  // ⓑ 고시 번호로 적은 이름 — 자료 안에서 그 번호의 문서가 하나일 때만, 추측 등급(불일치 = 회색)
  eq('#288 ⓑ lawNameBefore: 「…고시 제2026-11호」는 번호 이름, 기관 낱말은 위원회·부·청·처·원·소로 끝날 때만',
     [CV.lawNameBefore('방송미디어통신위원회고시 제2026-11호 ').number, CV.lawNameBefore('방송미디어통신위원회고시 제2026-11호 ').text, CV.lawNameBefore('이에 따라 고시 제2026-11호 ').text, CV.lawNameBefore('과학기술정보통신부 고시 제2017 - 7호 ').text, CV.guessKind(CV.lawNameBefore('방송미디어통신위원회고시 제2026-11호 '), [])],
     ['2026-11', '방송미디어통신위원회고시 제2026-11호', '고시 제2026-11호', '과학기술정보통신부 고시 제2017-7호', 'number']);
  eq('#288 ⓑ 「…이 문구 하나로 제32조의13제3항」의 「하나로」는 이름이 아니다(약한 이름 → 추측, ⓒ 대상 아님)', CV.guessKind(CV.lawNameBefore('이 문구 하나로 '), ['경제적 이익 등 제공의 부당한 이용자 차별행위에 관한 세부기준']), 'weak');
  var NOTI = '경제적 이익 등 제공의 부당한 이용자 차별행위에 관한 세부기준(방송미디어통신위원회고시)(제2026-11호)(20260518)';
  var n1 = { id: 'n1', doc_name: NOTI, article_no: '1조(목적)', chunk_index: 1, content: '제1조(목적) 이 기준은 「전기통신사업법」 제50조제3항, 같은 법 시행령 제42조제2항 및 별표 4 제5호 마목 1)ㆍ3)에 따라 전기통신서비스 판매와 관련한 경제적 이익 등을 다른 이용자에 비하여 부당하게 차별적으로 제공하거나 이를 제안하는 행위의 세부기준을 정함을 목적으로 한다.' };
  var n2 = { id: 'n2', doc_name: '금지행위 위반에 대한 과징금 부과 세부기준(방송미디어통신위원회고시)(제2026-11호)(20260518)', article_no: '1조(목적)', chunk_index: 1, content: '제1조(목적) 이 고시는 전기통신사업법 제53조에 따른 과징금의 부과기준을 정함을 목적으로 한다.' };
  var ansNum = '방송미디어통신위원회고시 제2026-11호 제1조는 전기통신서비스 판매와 관련한 경제적 이익을 다른 이용자보다 부당하게 차별적으로 제공하는 행위의 세부기준을 정합니다. [원문 확인됨: 방송미디어통신위원회고시 제2026-11호 제1조]';
  var vNumOk = await CV.verifyCitations({ answer: ansNum, chunks: [n1, a50], annexSources: [], callHaiku: allOk1, callJudge2: allOk2 });
  eq('#288 ⓑ 자료에 그 번호의 문서가 하나면 그 문서와 대조(일치 → 초록, 표시는 모델 글자 그대로, 추측 number 기록)',
     [vNumOk.verdicts[0].status, vNumOk.verdicts[0].law, vNumOk.verdicts[0].lawGuess, vNumOk.answer.indexOf('[원문 확인됨: 방송미디어통신위원회고시 제2026-11호 제1조]') !== -1], ['ok', '경제적 이익 등 제공의 부당한 이용자 차별행위에 관한 세부기준', 'number', true]);
  var vNumMis = await CV.verifyCitations({ answer: ansNum, chunks: [n1, a50], annexSources: [], callHaiku: allOk1, callJudge2: misGround });
  eq('#288 ⓑ 번호로 고른 문서의 「불일치」는 낱말 근거가 있어도 회색 + 「고시 번호로 봄 → …(같은 번호의 다른 고시일 수 있음)」',
     [vNumMis.verdicts[0].status, vNumMis.answer.indexOf('[원문 미확인 — 자동 대조 못 함, 직접 확인: 고시 번호로 봄 → 경제적 이익 등 제공의 부당한 이용자 차별행위에 관한 세부기준 제1조와 대조하면 다름(같은 번호의 다른 고시일 수 있음)') !== -1], ['unclear', true]);
  var vNum2 = await CV.verifyCitations({ answer: ansNum, chunks: [n1, n2, a50], annexSources: [] });
  eq('#288 ⓑ 같은 번호의 문서가 자료에 둘이면 고르지 않는다 — 그 이름대로 원문 없음 + 「번호가 같은 고시 2개」',
     [vNum2.verdicts[0].status, vNum2.verdicts[0].lawGuess || null, vNum2.answer.indexOf('[원문 미확인 — 검색 자료에 방송미디어통신위원회고시 제2026-11호 제1조 없음 (번호가 같은 고시 2개 — 어느 것인지 몰라 대조하지 않음)]') !== -1], ['missing', null, true]);

  // ⓓ′ 다중 원문 — 표시 하나가 조문 둘 이상을 덮으면 자료에 있는 후보 조문 전부를 한 원문으로(2차 호출 1회)
  var j2Log = [];
  var capJ2 = async function (s, u) { j2Log.push(u); return '[{"id":1,"verdict":"일치","reason":""}]'; };
  var gM = await CV.verifyCitations({ answer: G.answer, chunks: G.chunks, annexSources: [], callHaiku: allOk1, callJudge2: capJ2 });
  var row1 = gM.verdicts.filter(function (v) { return v.multi && v.multi[0] === '전기통신사업법 제19조제1항'; })[0];
  var row1Prompt = j2Log.filter(function (u) { return u.indexOf('폐업 예정일') !== -1 && u.indexOf('서류 제출') !== -1 && u.indexOf('■ 전기통신사업법 시행령 제24조') !== -1; })[0] || '';
  eq('#288 ⓓ′ 「법 제19조①, 영 제24조①」(c61) — 두 조문을 한 원문으로, 대상도 둘, 호출 1회',
     [row1 && row1.multi, /\[인용 대상\] 전기통신사업법 19조 제1항 · 전기통신사업법 시행령 24조 제1항/.test(row1Prompt), row1Prompt.indexOf('■ 전기통신사업법 제19조\n') !== -1, j2Log.length],
     [['전기통신사업법 제19조제1항', '전기통신사업법 시행령 제24조제1항'], true, true, gM.verdicts.filter(function (v) { return v.judge2; }).length]);
  eq('#288 ⓓ′ 「전파법 제25조의2①, 영 제51조」(c65)도 둘 · 대상 하나인 표시(「법 제19조③3호」)는 종전 단일 원문',
     [gM.verdicts.filter(function (v) { return v.multi && v.multi[0] === '전파법 제25조의2제1항'; }).map(function (v) { return v.multi; })[0], gM.verdicts.filter(function (v) { return v.key === '19조' && v.paras[0] === 3 && v.items[0] === '3'; }).map(function (v) { return v.multi || null; })[0]],
     [['전파법 제25조의2제1항', '전파법 시행령 제51조'], null]);
  // 낱말 근거 없이 추측한 조문이 다중 원문에 섞이면 「불일치」는 회색(#286 ⓒ와 같은 까닭)
  var dec51 = { id: 'd51', doc_name: '전기통신사업법 시행령(대통령령)(제36735호)(20261001)', article_no: '51조(무관 조문)', chunk_index: 1, content: '제51조(무관 조문) 무선국 운용 휴지 신고서의 서식은 따로 정한다.' };
  var g19t = G.chunks.filter(function (c) { return /^19조/.test(c.article_no) && /^전기통신사업법\(/.test(c.doc_name); });
  var vWk = await CV.verifyCitations({ answer: '| 승인신청 시점 | 폐업 예정일 **60일 전까지** 서류 제출 | 전기통신사업법 제19조①, 영 제51조 [원문 확인됨] |', chunks: g19t.concat([dec51]), annexSources: [], callHaiku: allOk1, callJudge2: misGround });
  eq('#288 ⓓ′ 다중 원문에 낱말 근거 없는 추측 조문(영 제51조)이 섞이면 「불일치」는 회색, 어느 조문 때문인지 적음',
     [vWk.verdicts[0].status, vWk.verdicts[0].multi, vWk.answer.indexOf('대조하면 다름(법령을 추측한 전기통신사업법 시행령 제51조에 인용문 낱말이 없음)') !== -1], ['unclear', ['전기통신사업법 제19조제1항', '전기통신사업법 시행령 제51조'], true]);

  // §5 항 구분 없는 조문에 제2항 이상 — DB 저장본에도 ①~⑳이 없을 때만 회색(호가 있으면 「제N호를 뜻했을 수 있음」)
  var gFetch = async function (fam, key) { return G.chunks.filter(function (c) { return famOf(c.doc_name) === fam && CV.articleKey(c.article_no) === key; }).map(function (c) { return Object.assign({ status: 'current' }, c); }); };
  var gP = await CV.verifyCitations({ answer: G.answer, chunks: G.chunks, annexSources: [], callHaiku: allOk1, callJudge2: allOk2, fetchLawArticle: gFetch });
  var row7 = gP.verdicts.filter(function (v) { return v.key === '96조' && v.paras[0] === 2; })[0];
  eq('#288 §5 「법 제96조②, 제104조⑤2호」(c66) — 제96조는 단항이라 회색 「조문에 항 구분 없음(제2항 표기) · 제2호를 뜻했을 수 있음」',
     [row7.status, row7.nopara, row7.multi || null, gP.answer.indexOf('[원문 미확인 — 자동 대조 못 함, 직접 확인: 법령 이름 없음 → 전기통신사업법 제96조제2항 (조문에 항 구분 없음(제2항 표기) · 제2호를 뜻했을 수 있음)]') !== -1], ['unclear', 2, null, true]);
  eq('#288 §5 DB 조문을 못 받으면 종전대로(판정기행) — 위 gAll(fetchLawArticle 없음)의 같은 행은 초록', gAll.verdicts.filter(function (v) { return v.key === '96조' && v.paras[0] === 2; })[0].status, 'ok');
  var gFetchCirc = async function (fam, key) { var rows = await gFetch(fam, key); return rows.map(function (r) { return key === '96조' ? Object.assign({}, r, { content: r.content.replace('다음 각 호', '① 다음 각 호') }) : r; }); };
  var gP2 = await CV.verifyCitations({ answer: G.answer, chunks: G.chunks, annexSources: [], callHaiku: allOk1, callJudge2: allOk2, fetchLawArticle: gFetchCirc });
  eq('#288 §5 DB 저장본에 ①이 있으면(청크가 ①을 잃은 꼴) 회색으로 바꾸지 않는다', gP2.verdicts.filter(function (v) { return v.key === '96조' && v.paras[0] === 2; })[0].status, 'ok');
  var gP3 = await CV.verifyCitations({ answer: '| 위반 제재 | 미승인 시 2년 이하 징역/1억원 이하 벌금 | 전기통신사업법 제96조① [원문 확인됨] |', chunks: G.chunks, annexSources: [], callHaiku: allOk1, callJudge2: allOk2, fetchLawArticle: gFetch });
  eq('#288 §5 단항 조문을 「제1항」이라 부른 것은 종전대로 통과', [gP3.verdicts[0].status, gP3.verdicts[0].nopara || null], ['ok', null]);

  // ⓒ 검색 자료 밖 조문 — 이름 적은 참조가 자료에 없으면 DB 문서명 유일 일치 문서의 조문을 받아 대조
  var CUR = '전기통신사업법(법률)(제21503호)(20261001)', PEND = '전기통신사업법(법률)(제21652호)(20261120)';
  var t53 = '제53조(과징금의 부과 등) ① 방송미디어통신위원회는 제50조제1항을 위반한 행위가 있는 경우에는 해당 전기통신사업자에게 대통령령으로 정하는 매출액의 100분의 3 이하에 해당하는 금액을 과징금으로 부과할 수 있다.';
  var dbRowsAll = [{ id: 9001, doc_name: CUR, article_no: '53조(과징금의 부과 등)', chunk_index: 1, content: t53, status: 'current' },
    { id: 9002, doc_name: PEND, article_no: '53조(과징금의 부과 등)', chunk_index: 1, content: t53.replace('100분의 3', '100분의 5'), status: 'pending' }];
  for (var k = 54; k <= 58; k++) dbRowsAll.push({ id: 9000 + k, doc_name: CUR, article_no: k + '조(가상)', chunk_index: 1, content: '제' + k + '조(가상) 방송미디어통신위원회는 가상 조문 ' + k + '의 내용을 정한다.', status: 'current' });
  var fetchedLog = [];
  var dbFetch = async function (fam, key) { fetchedLog.push(fam + '|' + key); return dbRowsAll.filter(function (r) { return famOf(r.doc_name) === fam && CV.articleKey(r.article_no) === key; }); };
  var dbDocs = async function () { return [CUR, PEND, '전기통신사업법 시행령(대통령령)(제36735호)(20261001)', '과기정통부_보도자료_2026.md']; };
  var q53o = '- **금지행위 위반**: "방송미디어통신위원회는 제50조제1항을 위반한 행위가 있는 경우에는 해당 전기통신사업자에게 대통령령으로 정하는 매출액의 100분의 3 이하에 해당하는 금액을 과징금으로 부과할 수 있다." [원문 확인됨: 전기통신사업법 제53조제1항]';
  var vOut = await CV.verifyCitations({ answer: q53o, chunks: [a50], annexSources: [], callHaiku: allOk1, callJudge2: allOk2, fetchLawArticle: dbFetch, listLawDocs: dbDocs });
  eq('#288 ⓒ 이름 적은 제53조①이 자료에 없으면 DB 현행판과 대조 — 그대로 인용이면 「[원문 확인됨(검색 자료 밖 조문과 대조): …]」, srcFetched db',
     [vOut.verdicts[0].status, vOut.verdicts[0].srcFetched, vOut.verdicts[0].doc, vOut.answer.indexOf('[원문 확인됨(검색 자료 밖 조문과 대조): 전기통신사업법 제53조제1항]') !== -1, vOut.citedDocs.indexOf(CUR) !== -1], ['ok', 'db', CUR, true, true]);
  var vOutM = await CV.verifyCitations({ answer: q53o.replace('100분의 3 이하에 해당하는 금액을', '100분의 3 이하 금액을'), chunks: [a50], annexSources: [], callHaiku: allOk1, callJudge2: misGround, fetchLawArticle: dbFetch, listLawDocs: dbDocs });
  eq('#288 ⓒ 받은 조문과 다르면 주황 + 「(검색 자료 밖 조문)」 · 받은 조문에 시행예정 판도 있으면 메모 머리 「현행 판과 대조 — 」(#294 ②)', [vOutM.verdicts[0].status, /\[원문 미확인 — 전기통신사업법 제53조제1항과 대조해 판정기가 다르다고 봄\(직접 확인\): 현행 판과 대조 — 모의 불일치 \(검색 자료 밖 조문\)\]/.test(vOutM.answer)], ['mismatch', true]);
  var vOutH = await CV.verifyCitations({ answer: q53o.replace('[원문 확인됨: 전기통신사업법 제53조제1항]', '[원문 확인됨: 전기통신사업법 제53조제1항(법률 제21652호)]'), chunks: [a50], annexSources: [], fetchLawArticle: dbFetch, listLawDocs: dbDocs });
  eq('#288 ⓒ 인용 줄·표시의 「(법률 제21652호)」가 그 법령의 판이면 그 판(시행예정)', vOutH.verdicts[0].doc, PEND);
  eq('#288 ⓒ 판 고르기: 힌트 → 현행(늦은 날짜) → 시행예정(이른 날짜)', [CV.pickVersion(dbRowsAll, '21652'), CV.pickVersion(dbRowsAll, '99999'), CV.pickVersion([dbRowsAll[1]], null)], [PEND, CUR, PEND]);
  var vOutN = await CV.verifyCitations({ answer: q53o.replace('전기통신사업법 제53조제1항]', '세부기준 제4조]'), chunks: [a50], annexSources: [], fetchLawArticle: dbFetch,
    listLawDocs: async function () { return ['경제적 이익 등 제공의 부당한 이용자 차별행위에 관한 세부기준(방송미디어통신위원회고시)(제2026-11호)(20260518)', '금지행위 위반에 대한 과징금 부과 세부기준(방송미디어통신위원회고시)(제2026-11호)(20260518)']; } });
  eq('#288 ⓒ DB 문서명이 하나로 맞지 않으면(「세부기준」 → 2개) 받지 않는다 — 원문 없음 그대로, srcFetched nodoc', [vOutN.verdicts[0].status, vOutN.verdicts[0].srcFetched], ['missing', 'nodoc']);
  fetchedLog = [];
  var vOutI = await CV.verifyCitations({ answer: '전기통신사업법 제50조제1항은 이용약관과 다르게 전기통신서비스를 제공하는 행위를 금지합니다. [원문 확인됨: 전기통신사업법 제50조제1항]\n\n법 제53조제1항: 방송미디어통신위원회는 위반 사업자에게 매출액의 100분의 3 이하 과징금을 부과할 수 있습니다. [원문 확인됨]', chunks: [a50], annexSources: [], fetchLawArticle: dbFetch, listLawDocs: dbDocs });
  eq('#288 ⓒ 이름 없는 참조(「법 제53조①」 — 이어받기 추측)는 받지 않는다', [vOutI.verdicts[1].status, vOutI.verdicts[1].srcFetched || null, fetchedLog.length], ['missing', null, 0]);
  var ansCap = [53, 54, 55, 56, 57].map(function (n) { return '- 전기통신사업법 제' + n + '조는 방송미디어통신위원회가 가상 조문 ' + n + '의 내용을 정하도록 규정합니다. [원문 확인됨: 전기통신사업법 제' + n + '조]'; }).join('\n\n');
  var vCap = await CV.verifyCitations({ answer: ansCap, chunks: [a50], annexSources: [], fetchLawArticle: dbFetch, listLawDocs: dbDocs });
  eq('#288 ⓒ 조문 단위 상한 4 — 답변 순서로 넷까지, 다섯째는 cap', vCap.verdicts.map(function (v) { return v.srcFetched || null; }), ['db', 'db', 'db', 'db', 'cap']);
  var reTag = CV.findCitations('- 과징금: 매출액의 100분의 3 이하. [원문 확인됨(검색 자료 밖 조문과 대조): 전기통신사업법 제53조제1항]')[0];
  eq('#288 새 표시 꼴 「[원문 확인됨(검색 자료 밖 조문과 대조): …]」을 다시 읽으면 괄호를 떼고 대상만', [reTag.tagTarget && reTag.tagTarget.key, reTag.lawInfo && reTag.lawInfo.text, reTag.paras], ['53조', '전기통신사업법', [1]]);
  eq('#288 resolveLaw strict: 종류 낱말을 뗀 이름도 문서가 하나일 때만(자료 안에서는 종전대로 첫 문서)',
     [CV.resolveLaw(CV.lawNameBefore('정보보호 고시 '), ['통신 정보보호', '방송 정보보호'], true), CV.resolveLaw(CV.lawNameBefore('정보보호 고시 '), ['통신 정보보호', '방송 정보보호'])], [null, '통신 정보보호']);

  // #288-보론(사내 관찰 ④): 띄어 쓴 「같은 고시」·「동 기준」·「이 규정」도 붙여 쓴 꼴(동고시·이고시)처럼 이어받기 — 종전엔 이름 「같은 고시」로 읽혀 원문 없음
  var ih = function (s) { var r = CV.lawNameBefore(s); return r && r.inherit ? (r.level || 'same') : (r && r.candidates ? 'name:' + r.text : null); };
  eq('#288-보론 「같은 고시 / 동 고시 / 이 규정 / 같은 기준 / 같은고시 / 동고시」는 이어받기, 「같은 법률」은 법 수준, 「…세부기준 고시」는 이름',
     [ih('같은 고시 '), ih('동 고시 '), ih('이 규정 '), ih('같은 기준 '), ih('같은고시 '), ih('동고시 '), ih('같은 법률 '), ih('같은 법 '), ih('경제적 이익 등 제공의 부당한 이용자 차별행위에 관한 세부기준 고시 ')],
     ['same', 'same', 'same', 'same', 'same', 'same', '법', '법', 'name:고시']);
  // #315-보론3(2026-10-16): 종전 잠금 「동 가이드라인은 약한 이름」은 약한 이름 규칙이 맞춘다는 전제였으나 그 맞춤은 한 글자 「동」(⊂ 「이동통신용」)의 우연이었다 —
  // nameWords(H-1)가 우연을 막은 뒤로는 지시어 + 문서 종류 낱말 이어받기(H-1 ⓐ와 같은 길)
  eq('#288-보론 → #315-보론3 「동 가이드라인」은 지시어 + 문서 종류 낱말 이어받기(suffix 가이드라인)', [!!CV.lawNameBefore('동 가이드라인 ').weak, !!CV.lawNameBefore('동 가이드라인 ').inherit, CV.lawNameBefore('동 가이드라인 ').suffix], [false, true, '가이드라인']);
  var STD = '주요통신사업자의 통신시설 등급 지정 및 관리 기준(과학기술정보통신부고시)(제2025-3호)(20250301)';
  var s10 = { id: 's10', doc_name: STD, article_no: '10조(관리기준)', chunk_index: 10, content: '제10조(관리기준) 주요통신사업자는 등급별 통신시설에 대하여 별표의 관리기준에 따라 이중화 등 보호조치를 하여야 한다.' };
  var s5 = { id: 's5', doc_name: STD, article_no: '5조(등급의 지정)', chunk_index: 5, content: '제5조(등급의 지정) 과학기술정보통신부장관은 통신시설의 중요도에 따라 A급부터 D급까지 등급을 지정한다.' };
  var vSame = await CV.verifyCitations({ answer: '주요통신사업자의 통신시설 등급 지정 및 관리 기준 제10조는 등급별 통신시설에 이중화 등 보호조치를 하도록 정합니다. [원문 확인됨: 주요통신사업자의 통신시설 등급 지정 및 관리 기준 제10조]\n\n같은 고시 제5조는 장관이 통신시설 중요도에 따라 A급부터 D급까지 등급을 지정한다고 정합니다. [원문 확인됨: 같은 고시 제5조]', chunks: [s10, s5], annexSources: [] });
  eq('#288-보론 표시 「같은 고시 제5조」는 앞 표시의 기준(고시)을 이어받아 그 제5조와 대조(종전엔 원문 없음)', [vSame.verdicts[1].status, vSame.verdicts[1].law, vSame.verdicts[1].lawGuess], ['unjudged', '주요통신사업자의 통신시설 등급 지정 및 관리 기준', 'inherit']);

  // ── #290 부칙 열쇠(판정 §13-3 ①~⑨) — 실DB 조각 31603·31606·55322 꼴 ──
  var TEL = '전기통신사업법(법률)(제21503호)(20261001)';
  var ad20792 = { id: 31603, doc_name: TEL, article_no: '부칙 제20792호(20250318)', chunk_index: 251, content: '부칙 <제20792호,2025.3.18>\n제1조(시행일) 이 법은 공포 후 6개월이 경과한 날부터 시행한다.\n제2조(전송자격인증에 관한 경과조치) 이 법 시행 당시 종전의 규정에 따라 제2조제14호나목에 따른 특수한 유형의 부가통신역무를 제공하는 사업을 등록하고 사업자가 자율적으로 시행한 전송자격인증제에 따라 인증을 받은 자는 제22조제2항의 개정규정에 따라 등록한 것으로 본다. 다만, 이 법 시행 이후 6개월 이내에 제22조의11의 개정규정에 따른 전송자격인증을 받아야 한다.' };
  var ad20151 = { id: 31606, doc_name: TEL, article_no: '부칙 제20151호(20240130)', chunk_index: 254, content: '부칙 <제20151호,2024.1.30>\n제1조(시행일) 이 법은 공포 후 6개월이 경과한 날부터 시행한다.\n제2조(신설되는 금지행위에 관한 경과조치) 이 법 시행 당시 이미 체결된 전기통신서비스 이용계약에 대해서는 이용계약의 약정기간 동안 제50조제1항제5호의3의 개정규정을 적용하지 아니한다.' };
  var tel2 = { id: 9002, doc_name: TEL, article_no: '2조(정의)', chunk_index: 2, content: '제2조(정의) 이 법에서 사용하는 용어의 뜻은 다음과 같다.\n1. "전기통신"이란 유선ㆍ무선ㆍ광선 또는 그 밖의 전자적 방식으로 부호ㆍ문언ㆍ음향 또는 영상을 송신하거나 수신하는 것을 말한다.' };
  var tel2211 = { id: 9022, doc_name: TEL, article_no: '22조의11(전송자격인증)', chunk_index: 60, content: '제22조의11(전송자격인증) ① 특수한 유형의 부가통신사업자 중 문자메시지를 전송하는 사업자는 과학기술정보통신부장관이 지정하는 기관으로부터 전송자격인증을 받아야 한다.' };
  var NOTICE = '주요통신사업자의 통신시설 등급 지정 및 관리 기준(과학기술정보통신부고시)(제2026-12호)(20260310)';
  var adN = { id: 55322, doc_name: NOTICE, article_no: '부칙 제2024-20호(20240523)', chunk_index: 18, content: '부칙 <제2024-20호, 2024. 5. 23.>제1조(시행일) 이 고시는 발령한 날부터 시행한다.제2조(관리기준 이행에 대한 경과조치) 주요 집적정보통신시설 사업자등은 2024년도 기본계획 수립 시의 중요통신시설에 대하여 제8조부터 제10조까지의 규정을 다음 표의 기간까지 이행하여야 한다.' };
  eq('#290 ⑧ articleKey는 부칙에 그대로 null(expandArticles·지목·역참조는 계속 건너뜀)', CV.articleKey(ad20792.article_no), null);
  eq('#290 부칙 단위 읽기 — 법률·고시 번호(하이픈 그대로)·번호 없음',
     [CV.addendumUnitOf('부칙 제20792호(20250318)').label, CV.addendumUnitOf('부칙 제2024-20호(20240523)').label, CV.addendumUnitOf('부칙(20240101)').label, CV.addendumUnitOf('부칙 #3').label, CV.addendumUnitOf('2조(정의)')],
     ['부칙제20792호', '부칙제2024-20호', '부칙(20240101)', '부칙#3', null]);
  eq('#290 조 머리 자르기 — 줄바꿈 없는 고시 부칙(「…23.>제1조(」·「…시행한다.제2조(」)도', CV.addendumArticles(adN.content).map(function (a) { return a.key + ':' + a.title; }),
     ['1조:시행일', '2조:관리기준 이행에 대한 경과조치']);
  eq('#290 본문 속 「제5조(…)에 따라」는 머리가 아니다(번호가 앞 머리보다 커야)', CV.addendumArticles('제1조(시행일) 공포한 날부터 시행한다.\n제2조(경과조치) 종전의 제5조(정의)에 따라 한 행위는 이 법에 따른 것으로 본다. 제1조(시행일)').map(function (a) { return a.key; }), ['1조', '2조']);
  eq('#290 keyText', [CV.keyText('2조'), CV.keyText('부칙제20792호제2조'), CV.keyText('부칙제2조'), CV.keyText('부칙제2024-20호'), CV.keyText('부칙#3제1조')],
     ['제2조', '부칙 제20792호 제2조', '부칙 제2조', '부칙 제2024-20호', '부칙 #3 제1조']);
  var ab = function (s) { var r = CV.addendumBefore(s); return r ? [r.no, r.rest.trim()] : null; };
  eq('#290 ⑤ 「부칙」은 조 참조 바로 앞(번호 표기만 사이)일 때만',
     [ab('전기통신사업법 부칙 '), ab('전기통신사업법 부칙 제20792호 '), ab('부칙 <제20792호,2025.3.18> '), ab('고시 부칙(제2024-20호) '), ab('부칙 제20792호(20250318) '), ab('동법 부칙 '),
      ab('부칙 제20792호에 따라 등록 간주되므로 '), ab('전기통신사업법(법률 제20792호) '), ab('세부칙 ')],
     [[null, '전기통신사업법'], ['20792', '전기통신사업법'], ['20792', ''], ['2024-20', '고시'], ['20792', ''], [null, '동법'], null, null, null]);

  var chAdd = [tel2, tel2211, ad20792, ad20151, adN];
  var ck = function (answer, chunks) { var c = CV.findCitations(answer)[0]; return Object.assign({ c: c }, CV.checkCitation(c, chunks || chAdd, [])); };
  // ① 이름 + 부칙 번호 + 조 → 부칙 조 열쇠, 대조 원문은 그 조만(제1조 빠짐)
  var a1 = ck('전송자격인증제 시행 당시 종전 규정으로 등록하고 인증받은 자는 개정 규정에 따라 등록한 것으로 보되 6개월 안에 새 인증을 받아야 합니다. [원문 확인됨: 전기통신사업법 부칙 제20792호 제2조]');
  eq('#290 ① 「전기통신사업법 부칙 제20792호 제2조」 → 부칙 조 열쇠·그 법령, 원문은 그 조만', [a1.status, a1.key, a1.lawDoc, a1.text.indexOf('제2조(전송자격인증') === 0, a1.text.indexOf('제1조(시행일)') === -1],
     ['ok', '부칙제20792호제2조', '전기통신사업법', true, true]);
  var a1b = ck('전기통신사업법 제22조의11은 전송자격인증을 정합니다. [원문 확인됨: 전기통신사업법 제22조의11]\n\n동법 부칙 제20792호 제2조에 따르면 시행 당시 등록한 자는 6개월 안에 전송자격인증을 받아야 등록한 것으로 봅니다. [원문 확인됨: 동법 부칙 제20792호 제2조]');
  var a1bc = CV.findCitations('전기통신사업법 제22조의11은 전송자격인증을 정합니다. [원문 확인됨: 전기통신사업법 제22조의11]\n\n동법 부칙 제20792호 제2조에 따르면 시행 당시 등록한 자는 6개월 안에 전송자격인증을 받아야 등록한 것으로 봅니다. [원문 확인됨: 동법 부칙 제20792호 제2조]')[1];
  var a1br = CV.checkCitation(a1bc, chAdd, []);
  eq('#290 ① 「동법 부칙 제N호 제M조」는 「부칙」을 뗀 앞 글로 이어받기(앞 표시의 전기통신사업법)', [a1br.status, a1br.key, a1br.lawDoc, a1br.lawGuess], ['ok', '부칙제20792호제2조', '전기통신사업법', 'inherit']);
  // ③ 번호 없는 「부칙 제2조」 — 자료 안 그 법령 부칙 단위가 하나면 그 단위, 둘이면 원문 없음 「부칙 번호 없음」
  var claim3 = '전기통신사업법 부칙 제2조는 이 법 시행 당시 종전 규정으로 등록하고 인증받은 자를 등록한 것으로 보되 6개월 안에 인증을 받도록 합니다. [원문 확인됨: 전기통신사업법 부칙 제2조]';
  var a3 = ck(claim3, [tel2, tel2211, ad20792]);
  eq('#290 ③ 번호 없는 부칙 제2조 — 자료 안 그 법령 부칙이 하나면 그 단위로 풀고 열쇠에 번호', [a3.status, a3.key, a3.text.indexOf('전송자격인증에 관한 경과조치') !== -1], ['ok', '부칙제20792호제2조', true]);
  var a3b = ck(claim3, chAdd);
  eq('#290 ③ 번호 없는 부칙 제2조 — 그 법령 부칙이 둘이면 원문 없음(본칙 제2조(정의)와 대조하지 않는다)', [a3b.status, a3b.addAmbig, a3b.key || null], ['missing', 2, null]);
  var v3 = await CV.verifyCitations({ answer: claim3, chunks: chAdd, annexSources: [] });
  ok('#290 ③ 표시 글 「부칙 번호 없음 — 자료에 이 법령 부칙 2개」', /원문 미확인 — 검색 자료에 전기통신사업법 부칙 제2조 없음 \(부칙 번호 없음 — 자료에 이 법령 부칙 2개\)\]/.test(v3.answer), v3.answer);
  eq('#290 ⑨ cite_verdicts[].kind = addendum(원문 없음이어도)', [v3.verdicts[0].kind, v3.verdicts[0].status], ['addendum', 'missing']);
  // ⑤ 「부칙」이 조 바로 앞이 아니면 본칙
  var a5 = ck('부칙 제20792호에 따라 등록 간주되므로 제22조의11에 따른 전송자격인증을 과기정통부장관이 지정하는 기관에서 받아야 합니다. [원문 확인됨]');
  eq('#290 ⑤ 「부칙 제20792호에 따라 … 제22조의11 [표시]」는 본칙 제22조의11', [a5.status, a5.key], ['ok', '22조의11']);
  // ⑥ 조 없는 「부칙 제20792호」 표시 → 단위 전체
  var a6 = ck('공포 후 6개월이 지난 날부터 시행되고, 시행 당시 등록한 사업자는 6개월 안에 전송자격인증을 받아야 합니다. [원문 확인됨: 전기통신사업법 부칙 제20792호]');
  eq('#290 ⑥ 조 없는 「부칙 제20792호」 → 단위 열쇠, 원문은 단위 전체(제1조·제2조)', [a6.status, a6.key, a6.text.indexOf('제1조(시행일)') !== -1 && a6.text.indexOf('제2조(전송자격인증') !== -1],
     ['ok', '부칙제20792호', true]);
  // ⑦ 혼합 표시 — 다중 원문에 본칙 제2조(정의)가 아니라 부칙 제2조
  var a7 = ck('특수유형 부가통신사업자는 전송자격인증을 받아야 하고, 시행 당시 등록한 자는 6개월 안에 받아야 등록이 유지됩니다. [원문 확인됨: 전기통신사업법 제22조의11·부칙 제20792호 제2조]');
  eq('#290 ⑦ 혼합 표시의 다중 원문 = 제22조의11 + 부칙 제20792호 제2조(본칙 제2조 아님)', [a7.status, (a7.multi || []).map(function (m) { return m.key; }), /■ 전기통신사업법 부칙 제20792호 제2조\n제2조\(전송자격인증/.test(a7.text || ''), /■ 전기통신사업법 제2조\n/.test(a7.text || '')],
     ['ok', ['22조의11', '부칙제20792호제2조'], true, false]);
  // 반례 — 본칙 「제2조」 표시는 부칙으로 바뀌지 않는다
  var a0 = ck('전기통신사업법 제2조는 전기통신을 유선·무선·광선 등 전자적 방식으로 부호·문언을 송수신하는 것이라 정의합니다. [원문 확인됨: 전기통신사업법 제2조]');
  eq('#290 반례 — 본칙 「전기통신사업법 제2조」는 본칙 제2조(정의)와 대조(자료에 부칙 제2조가 있어도)', [a0.status, a0.key, a0.text.indexOf('제2조(정의)') === 0], ['ok', '2조', true]);
  // 고시 부칙(하이픈 번호)·자료에 없는 부칙 조
  var aN = ck('주요 집적정보통신시설 사업자는 2024년도 중요통신시설에 대해 제8조부터 제10조까지를 표의 기간까지 이행해야 합니다. [원문 확인됨: 주요통신사업자의 통신시설 등급 지정 및 관리 기준 부칙(제2024-20호) 제2조]');
  eq('#290 고시 부칙 「부칙(제2024-20호) 제2조」 → 줄바꿈 없는 부칙에서도 그 조', [aN.status, aN.key, aN.text.indexOf('제2조(관리기준') === 0], ['ok', '부칙제2024-20호제2조', true]);
  var aM = ck('전기통신사업법 부칙 제20792호 제5조는 시행 당시 진행 중인 인증 신청은 종전 규정에 따른다고 정합니다. [원문 확인됨: 전기통신사업법 부칙 제20792호 제5조]');
  eq('#290 조 머리가 있는 부칙에 그 조가 없으면 원문 없음(단위 전체와 대조하지 않는다)', [aM.status, /부칙 제20792호 제5조/.test(aM.lookFor || '')], ['missing', true]);
  var vOk = await CV.verifyCitations({ answer: '전송자격인증제 시행 당시 종전 규정으로 등록하고 인증받은 자는 등록한 것으로 보되 6개월 안에 새 인증을 받아야 합니다. [원문 확인됨: 부칙 제20792호 제2조]', chunks: chAdd, annexSources: [],
    callHaiku: function () { return Promise.resolve('[{"id":1,"verdict":"일치","reason":"ok"}]'); } });
  eq('#290 법령 이름 없는 부칙 표시가 초록이면 대조한 조문으로 채운다 · kind addendum', [vOk.verdicts[0].status, vOk.verdicts[0].kind, /\[원문 확인됨: 전기통신사업법 부칙 제20792호 제2조\]/.test(vOk.answer)], ['ok', 'addendum', true]);

  // ── #294(2026-10-09) 사내 선행 이식 ②③④·㉠ — 사내 합성 시험 c1~c10(tests/fixtures/cite_versions_cases.json, 사내 실행 결과가 기대값).
  //    판정기는 가짜(원문 글로 답을 고른다). 지시문·2차 모델·관문은 그대로. [2단계](다른 판 재판정) 건은 외부 1단계 기대(note)로 잰다 ──
  var VX = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'cite_versions_cases.json'), 'utf8'));
  var vcase = function (id) { return VX.cases.filter(function (c) { return c.id === id; })[0]; };
  var VC = '전파법(법률)(제21065호)(20260102)', VP = '전파법(법률)(제21553호)(20261022)';
  var j1All = function (verdict) { return function (s, u) { var ids = []; u.replace(/### 항목 (\d+)\n/g, function (a, n) { ids.push(+n); return a; });
    return Promise.resolve(JSON.stringify(ids.map(function (n) { return { id: n, verdict: verdict, reason: '1차' }; }))); }; };
  var j2By = function (fn) {   // fn(원문, 인용문) → 판정 줄 — 부른 원문·인용문을 calls에 남긴다
    var calls = [];
    var call = function (s, u) { var m = u.match(/\[인용문\]\n([\s\S]*?)\n\[원문\]\n([\s\S]*)$/); calls.push({ claim: m[1], source: m[2] });
      return Promise.resolve(JSON.stringify([Object.assign({ id: 1 }, fn(m[2], m[1]))])); };
    call.calls = calls;
    return call;
  };
  var byVer = function (src) { return /스스로 확인/.test(src) ? { verdict: '일치', reason: '같음' }
    : { verdict: '불일치', source_span: '준공기한을 연장할 수 있다', claim_span: '준공검사 없이도', reason: '2항은 준공기한 연장' }; };
  var pick = function (v, keys) { var o = {}; keys.forEach(function (k) { o[k] = v[k === 'law_guess' ? 'lawGuess' : k]; }); return o; };
  var vk = function (exp) { return Object.keys(exp).filter(function (k) { return k !== 'alt_judged'; }); };   // alt_judged(사내 칸 이름)는 ajOf로 따로 견준다(외부 칸 altJudged)
  // c1 표시 안 「(법률 제21553호)」 → 시행예정판, 초록 이름표에 판
  var x1 = vcase('c1'), j2 = j2By(byVer);
  var v1 = await CV.verifyCitations({ answer: x1.answer, chunks: x1.chunks, annexSources: [], callHaiku: j1All('일치'), callJudge2: j2 });
  eq('#294 c1 「(법률 제21553호)」 → 시행예정판·초록 이름표 「(2026.10.22 시행 판)」·2차 1회',
     [pick(v1.verdicts[0], vk(x1.expect.verdict)), j2.calls.length, v1.answer.indexOf(x1.expect.answer_has) !== -1], [x1.expect.verdict, x1.expect.judge2_calls, true]);
  // c2 인용문의 「2026.10.22 시행」·「시행 예정」·현행판 날짜 뒤 「2026.4.21 신설」 → 시행예정판
  var x2 = vcase('c2'), d2 = [];
  for (var a2 of x2.answer) d2.push((await CV.verifyCitations({ answer: a2, chunks: x2.chunks, annexSources: [] })).verdicts[0].doc);
  eq('#294 c2 인용문 「2026.10.22 시행」·「시행 예정」·「(2026.4.21 신설)」 → 시행예정판', d2, x2.expect.docs);
  // c3 표지 없음 → 현행판(시행예정판이 더 길어도) · 조문 안 옛 개정 날짜는 표지 아님
  var x3 = vcase('c3'), r3 = [];
  for (var a3 of x3.answer) { var vv3 = (await CV.verifyCitations({ answer: a3, chunks: x3.chunks, annexSources: [] })).verdicts[0]; r3.push(pick(vv3, Object.keys(x3.expect.verdicts[0]))); }
  eq('#294 c3 표지 없음 → 현행판(종전 「긴 글」은 시행예정판) · 「<개정 2013.3.23>」은 표지 아님', r3, x3.expect.verdicts);
  // c4·c4b·c4c [2단계] — 규칙 B(#294-보론, 2026-10-10 — 2단계 Fable 판정 §3-3): 표지 없이 기본 판(현행)을 고른 표시가 2차 불일치면 다른 판으로 1차·2차 한 번 더,
  // 2차 일치 ∧ 1차 불일치 아님이면 초록 + 판 꼬리. 기대값 = 사내 실행 결과(alt_judged는 외부 altJudged — 기대에 적힌 칸만 견준다)
  var ajOf = function (v, exp) { var o = {}; Object.keys(exp || {}).forEach(function (k) { o[k] = (v.altJudged || {})[k]; }); return o; };
  var x4 = vcase('c4'); j2 = j2By(byVer);
  var v4 = await CV.verifyCitations({ answer: x4.answer, chunks: x4.chunks, annexSources: [], callHaiku: j1All('일치'), callJudge2: j2 });
  // 판정기에 보낸 원문: 판이 둘인 조의 한 판이라 맨 앞에 판 이름표 한 줄(#294-보론2) — 이름표를 뗀 글은 사내 기대값과 같다
  var unHead = function (s) { return s.replace(/^■ [^\n]*\n/, ''); };
  eq('#294 c4 표지 없음 → 현행판 2차 불일치 → 시행예정판으로 1차·2차 한 번 더 → 일치 → 초록·판 이름표·altJudged·2차 2회(현행 → 시행예정)',
     [pick(v4.verdicts[0], vk(x4.expect.verdict)), ajOf(v4.verdicts[0], x4.expect.verdict.alt_judged), j2.calls.length, j2.calls.map(function (c) { return unHead(c.source).slice(0, 80); }),
      v4.answer.indexOf('[원문 확인됨: 전파법 제24조제2항(2026.10.22 시행 판)]') !== -1],
     [pick(x4.expect.verdict, vk(x4.expect.verdict)), x4.expect.verdict.alt_judged, x4.expect.judge2_calls, x4.expect.judge2_sources.map(function (s) { return s.slice(0, 80); }), x4.expect.answer_ok]);
  eq('#294-보론2 판이 둘인 조의 한 판을 보낼 때 원문 맨 앞 판 이름표(재판정 쪽은 다른 판 이름표)',
     j2.calls.map(function (c) { return c.source.split('\n')[0]; }), ['■ 전파법 제24조 — 현행(법률 제21065호, 시행 2026.1.2)', '■ 전파법 제24조 — 시행예정(법률 제21553호, 시행 2026.10.22)']);
  j2 = j2By(byVer);
  await CV.verifyCitations({ answer: x4.answer, chunks: x4.chunks, annexSources: [], callHaiku: j1All('일치'), callJudge2: j2, verHead: false });
  eq('#294-보론2 verHead:false(실측 기준선)면 이름표 없음', j2.calls.map(function (c) { return /^■ /.test(c.source); }), [false, false]);
  var x4b = vcase('c4b'); j2 = j2By(function () { return { verdict: '불일치', source_span: '기술기준에 적합한지', claim_span: '준공검사 없이도', reason: '요건 다름' }; });
  var v4b = await CV.verifyCitations({ answer: x4b.answer, chunks: x4b.chunks, annexSources: [], callHaiku: j1All('일치'), callJudge2: j2 });
  eq('#294 c4b 두 판 다 불일치 → 첫 판(현행) 메모로 주황·메모 머리 「현행 판과 대조 — 」·altJudged mismatch·2차 2회',
     [pick(v4b.verdicts[0], vk(x4b.expect.verdict)), ajOf(v4b.verdicts[0], x4b.expect.verdict.alt_judged), j2.calls.length, v4b.answer.indexOf(x4b.expect.tag) !== -1],
     [pick(x4b.expect.verdict, vk(x4b.expect.verdict)), x4b.expect.verdict.alt_judged, x4b.expect.judge2_calls, true]);
  var x4c = vcase('c4c'); j2 = j2By(byVer);
  var v4c = await CV.verifyCitations({ answer: x4c.answer, chunks: x4c.chunks, annexSources: [], callHaiku: j1All('불일치'), callJudge2: j2 });
  eq('#294 c4c 다른 판에서 1차 불일치·2차 일치 → 초록 아님(altJudged unclear) → 첫 판 주황 유지',
     [pick(v4c.verdicts[0], vk(x4c.expect.verdict)), ajOf(v4c.verdicts[0], x4c.expect.verdict.alt_judged)], [pick(x4c.expect.verdict, vk(x4c.expect.verdict)), x4c.expect.verdict.alt_judged]);
  // c4d 번호 표지로 고른 시행예정판이 2차 불일치 → 재판정 없음(답의 판 표기 오류) — 사내 c4d와 같은 입력
  j2 = j2By(function () { return { verdict: '불일치', source_span: '스스로 확인하고', claim_span: '준공검사 없이도', reason: '요건 다름' }; });
  var v4d = await CV.verifyCitations({ answer: x1.answer, chunks: x1.chunks, annexSources: [], callHaiku: j1All('일치'), callJudge2: j2 });
  eq('#294 c4d 번호 표지로 고른 시행예정판이 2차 불일치 → 재판정 없음(2차 1회)·주황 「시행예정 판과 대조 — 」·altJudged 없음',
     [v4d.verdicts[0].status, v4d.verdicts[0].doc, v4d.verdicts[0].reason, j2.calls.length, 'altJudged' in v4d.verdicts[0]], ['mismatch', VP, '시행예정 판과 대조 — 요건 다름', 1, false]);
  var v4e = await CV.verifyCitations({ answer: x4.answer, chunks: x4.chunks, annexSources: [], callHaiku: j1All('일치') });
  eq('#294 c4 2차 판정기 없는 호출측(1차만)은 재판정하지 않는다', ['altJudged' in v4e.verdicts[0], v4e.verdicts[0].status], [false, 'ok']);
  // c5 비교 문장(현행 + 2026.10.22 시행) → 두 판 다중 원문(머리 둘), 2차 1회
  var x5 = vcase('c5'); j2 = j2By(function () { return { verdict: '불일치', source_span: '준공기한을 연장할 수 있다', claim_span: '자기적합확인을 신설', reason: '다름' }; });
  var v5 = await CV.verifyCitations({ answer: x5.answer, chunks: x5.chunks, annexSources: [], callHaiku: j1All('일치'), callJudge2: j2 });
  eq('#294 c5 「현행 …, 2026.10.22 시행 …」 → 두 판 다중 원문(머리 둘)·2차 1회·메모 머리 「두 판」',
     [pick(v5.verdicts[0], vk(x5.expect.verdict)), j2.calls.length, x5.expect.source_has.every(function (h) { return j2.calls[0].source.indexOf(h) !== -1; })], [x5.expect.verdict, 1, true]);
  // c6 고른 판(시행예정)이 조각 1개뿐(현행은 2개) → fetchLawArticle로 그 판 전체 / 조회 없으면 있는 조각만(제4항 없음 → 원문 없음)
  var x6 = vcase('c6'); j2 = j2By(function () { return { verdict: '일치', reason: '같음' }; });
  var v6 = await CV.verifyCitations({ answer: x6.answer, chunks: x6.chunks, annexSources: [], callHaiku: j1All('일치'), callJudge2: j2,
    fetchLawArticle: function () { return Promise.resolve(x6.fetchLawArticle.map(function (r) { return Object.assign({}, r); })); } });
  var j2b = j2By(function () { return { verdict: '일치', reason: '같음' }; });
  var v6b = await CV.verifyCitations({ answer: x6.answer, chunks: x6.chunks, annexSources: [], callHaiku: j1All('일치'), callJudge2: j2b });
  var e6 = x6.expect.with_fetch, e6b = x6.expect.without_fetch;
  eq('#294 c6 잘린 시행예정판 → DB에서 그 판 전체로 대조·초록(fetched db) / 조회 없으면 있는 조각만(제4항 없음 → 원문 없음)',
     [pick(v6.verdicts[0], ['status', 'doc', 'key', 'law', 'ver']), /운용 개시 신고/.test((j2.calls[0] || {}).source || ''), pick(v6b.verdicts[0], Object.keys(e6b)), j2b.calls.length],
     [pick(e6, ['status', 'doc', 'key', 'law', 'ver']), e6.source_has_4항_조각, e6b, 0]);
  // c7 closed-before
  var x7 = vcase('c7'); j2 = j2By(function () { return { verdict: '판단불가', reason: '' }; });
  await CV.verifyCitations({ answer: x7.answer.main, chunks: x7.chunks, annexSources: [], callHaiku: j1All('일치'), callJudge2: j2 });
  var cl7 = CV.findCitations(x7.answer.main);
  eq('#294 c7 「…준용합니다. [표시]」 → 그 줄이 인용문(closed, 뒤 문단 아님) / 「…다음과 같다. [표시]」 → 뒤 문단',
     [[cl7[0].closed, cl7[1].closed], cl7[0].after, j2.calls[0].claim, /1년 전에 미리/.test(j2.calls[1].claim)],
     [x7.expect.closed, x7.expect.after_first, x7.expect.judge_claims[0], true]);
  eq('#294 c7 closed-before 반례: 마침표 없는 제목 줄·조 번호만 뺀 내용 12자 미만은 그대로',
     [CV.findCitations(x7.answer.counter_heading)[0].closed, CV.findCitations(x7.answer.counter_short)[0].closed], x7.expect.counter_closed);
  // c8 종류 낱말뿐인 이름 이어받기
  var x8 = vcase('c8');
  for (var n8 of Object.keys(x8.answer)) {
    var e8 = x8.expect[n8];
    var v8 = await CV.verifyCitations({ answer: x8.answer[n8], chunks: e8.chunks.map(function (k) { return x8.chunks[k]; }), annexSources: [] });
    var last8 = v8.verdicts[v8.verdicts.length - 1];
    eq('#294 c8 ' + n8, pick(last8, Object.keys(e8.last_verdict)), e8.last_verdict);
    if (/자료엔 전파법 제10조만/.test(n8)) ok('#294 c8 원문 없음 표시 글 「검색 자료에 규정 제10조제2항 없음」', v8.answer.indexOf('[원문 미확인 — 검색 자료에 규정 제10조제2항 없음]') !== -1, v8.answer);
  }
  eq('#294 c8 이름 읽기: 종류 낱말뿐 → 이어받기 / 「…에 관한 규정」은 이름',
     Object.keys(x8.expect.name_reading).map(function (k) { var li = CV.lawNameBefore(k); return li.suffix ? { inherit: li.inherit, suffix: li.suffix, text: li.text } : { candidates: li.candidates, text: li.text }; }),
     Object.keys(x8.expect.name_reading).map(function (k) { return x8.expect.name_reading[k]; }));
  eq('#294 c8 기계 표시 이름표는 적힌 그대로(「동법」으로 바꾸지 않음)', [CV.introCiteLabel('규정 제10조제2항은', 12), CV.introCiteLabel('동 규정 제10조제2항은', 12)], ['규정 제10조제2항', '동 규정 제10조제2항']);
  // E ㉠ 이유 글
  var xE = vcase('E');
  eq('#294 ㉠ 주황 이유 글 「X와 대조해 판정기가 다르다고 봄(직접 확인): …」(사내 35fd1814와 같은 글자)',
     [CV.buildTag('mismatch', '요건 다름', '전파법 제24조제2항', ['표시: 전파법 제24조②']), CV.buildTag('mismatch', '주체가 다름', '', [])], [xE.expect.build_tag, xE.expect.build_tag_no_cmp]);
  // 외부 ②: 자료에 판이 하나(현행)뿐인데 표지가 시행예정판을 가리키면 DB에서 판들을 받아 그 판과 대조(사내 c6의 「그 판 조각이 하나도 없는」 변형 — 외부 전용)
  var curOnly = x1.chunks.filter(function (c) { return c.status === 'current'; }).map(function (c) { var o = Object.assign({}, c); delete o.status; return o; });   // 검색 자료 조각은 status가 없다
  var dbBoth = function (log) { return function (fam, key) { if (log) log.push(fam + '|' + key); return Promise.resolve(x1.chunks.map(function (r) { return Object.assign({}, r); })); }; };
  var flog = []; j2 = j2By(byVer);
  var vW = await CV.verifyCitations({ answer: x1.answer, chunks: curOnly, annexSources: [], callHaiku: j1All('일치'), callJudge2: j2, fetchLawArticle: dbBoth(flog) });
  eq('#294 외부 ② 자료엔 현행판뿐 + 표시 「(법률 제21553호)」 → DB에서 판들을 받아 시행예정판과 대조 → 초록·판 이름표, ver.want number·fetched db',
     [vW.verdicts[0].status, vW.verdicts[0].doc, vW.verdicts[0].ver, flog, j2.calls.length, /스스로 확인/.test(j2.calls[0].source), vW.answer.indexOf('[원문 확인됨: 전파법 제24조제2항(2026.10.22 시행 판)]') !== -1],
     ['ok', VP, { mark: 'number', default: VC, alt: [VC], fetched: 'db', want: 'number' }, ['전파법|24조'], 1, true, true]);
  var vW0 = await CV.verifyCitations({ answer: x1.answer, chunks: curOnly, annexSources: [], callHaiku: j1All('일치'), callJudge2: j2By(byVer) });
  eq('#294 외부 ② DB 조회가 없으면 종전대로 현행판과 대조(주황, 메모 머리 없음 — 다른 판을 모름) · 표지가 다른 판을 가리켰다는 기록(ver.want)만 남김', [vW0.verdicts[0].status, vW0.verdicts[0].doc, vW0.verdicts[0].reason, vW0.verdicts[0].ver], ['mismatch', VC, '2항은 준공기한 연장', { want: 'number' }]);
  var aW2 = '2026.10.22 시행되는 전파법 제24조제2항은 일정 무선국의 시설자는 기술기준에 맞는지를 자체로 따져 보고 그 결과를 내면 준공검사 없이도 운용 절차를 밟을 수 있습니다. [원문 확인됨: 전파법 제24조제2항]';
  var vW2 = await CV.verifyCitations({ answer: aW2, chunks: curOnly, annexSources: [], fetchLawArticle: dbBoth(null) });
  var vW3 = await CV.verifyCitations({ answer: aW2.replace('2026.10.22 시행되는 ', ''), chunks: curOnly, annexSources: [], fetchLawArticle: dbBoth(flog = []) });
  var vW4 = await CV.verifyCitations({ answer: aW2.replace('2026.10.22 시행되는 ', '(대통령령 제36000호) '), chunks: curOnly, annexSources: [], fetchLawArticle: dbBoth(flog) });
  eq('#294 외부 ② 시행일 표지 → 받아 시행예정판 / 표지 없음·다른 종류 번호(대통령령 제N호) → 받지 않고 현행판',
     [vW2.verdicts[0].doc, vW2.verdicts[0].ver.want, vW3.verdicts[0].doc, vW3.verdicts[0].ver, vW4.verdicts[0].doc, flog], [VP, 'date', VC, undefined, VC, []]);
  // 현행 글을 그대로 옮기고 시행예정 번호를 단 인용 — ① 「원문 그대로」가 현행과 일치해 초록이 되지 않고 시행예정판과 대조된다
  var curVerbatim = '「과학기술정보통신부장관은 시설자가 천재지변 등 부득이한 사유로 준공기한 내에 준공할 수 없는 경우에는 준공기한을 연장할 수 있다.」 [원문 확인됨: 전파법 제24조제2항(법률 제21553호)]';
  // 시행예정판 글을 조금 바꾼 DB(시행예정 ③ = 현행 ②에 「1회」를 더함) — 원 픽스처는 현행 글이 시행예정판에도 그대로 있어(②→③) 그대로 일치가 맞다
  var dbAmend = function (fam, key) { return Promise.resolve(x1.chunks.map(function (r) { return Object.assign({}, r, r.status === 'pending' ? { content: r.content.replace('준공기한을 연장할 수 있다', '준공기한을 1회에 한하여 연장할 수 있다') } : {}); })); };
  var vV = await CV.verifyCitations({ answer: curVerbatim, chunks: curOnly, annexSources: [], fetchLawArticle: dbAmend });
  var vV0 = await CV.verifyCitations({ answer: curVerbatim.replace('(법률 제21553호)', ''), chunks: curOnly, annexSources: [], fetchLawArticle: dbAmend });
  eq('#294 외부 ② 현행 글 그대로 + 시행예정 번호 → 그대로 일치 초록 아님, 시행예정판으로 판정기행 / 번호 없으면 현행과 그대로 일치(초록)',
     [vV.verdicts[0].status, vV.verdicts[0].doc, vV.verdicts[0].verbatim, vV0.verdicts[0].status, vV0.verdicts[0].doc, vV0.verdicts[0].verbatim], ['unjudged', VP, false, 'ok', VC, true]);
  // c11 위와 같은 입력에 판정기(시행예정판 「1회에 한하여」 → 불일치, 현행 → 일치) — 번호 표지라 재판정 없이 주황(현행으로 세탁하지 않음, 사내 c11과 같다)
  j2 = j2By(function (src) { return /1회에 한하여/.test(src) ? { verdict: '불일치', source_span: '1회에 한하여 연장할 수 있다', claim_span: '준공기한을 연장할 수 있다', reason: '1회 한정 빠뜨림' } : { verdict: '일치', reason: '같음' }; });
  var v11 = await CV.verifyCitations({ answer: curVerbatim, chunks: curOnly, annexSources: [], callHaiku: j1All('일치'), callJudge2: j2, fetchLawArticle: dbAmend });
  eq('#294 c11 현행 글 그대로 + 「(법률 제21553호)」(DB 시행예정판은 「1회에 한하여」) → 시행예정판 불일치, 다른 판(현행) 재판정으로 세탁하지 않음 → 초록 아님',
     [v11.verdicts[0].status, v11.verdicts[0].doc, v11.verdicts[0].reason, j2.calls.length, v11.answer.indexOf('[원문 확인됨') !== -1], ['mismatch', VP, '시행예정 판과 대조 — 1회 한정 빠뜨림', 1, false]);
  // S1 「개정안」(국회 계류안)은 판 표지가 아니다 — 두 판이 있으면 현행판(mark none), 판이 하나면 받지 않는다(사내 1702debe와 같다)
  var vBill = await CV.verifyCitations({ answer: x4.answer.replace('전파법 제24조제2항은', '전파법 제24조제2항(개정안 발의)은'), chunks: x4.chunks, annexSources: [] });
  eq('#294-보론 S1 「개정안」은 판 표지 아님 → 현행판·mark none · versionWanted 안 받음 · 「시행 예정」은 그대로 표지',
     [vBill.verdicts[0].doc, vBill.verdicts[0].ver.mark, CV.versionWanted('개정안 발의', VC, false), CV.versionWanted('시행 예정', VC, false), CV.versionWanted('시행 예정', VC, true)],
     [VC, 'none', null, 'word', null]);
  // S4 그대로 일치 동률 → 기본 판(현행) · 시행예정판에서만 그대로 일치하면 초록 이름표에 판 꼬리
  var sameTxt = x1.chunks.map(function (c) { return Object.assign({}, c, { content: x1.chunks.filter(function (z) { return z.status === 'current'; })[0].content }); });
  var curQ = '「과학기술정보통신부장관은 시설자가 천재지변 등 부득이한 사유로 준공기한 내에 준공할 수 없는 경우에는 준공기한을 연장할 수 있다.」 [원문 확인됨: 전파법 제24조제2항]';
  var pendOnlyQ = '「' + (x1.chunks.filter(function (z) { return z.status === 'pending'; })[0].content.match(/②[^\n]*/) || [''])[0].replace(/^②\s*/, '').replace(/\s*<[^>]*>/g, '') + '」 [원문 확인됨: 전파법 제24조제2항]';   // 「<신설 2026.4.21>」 꼬리는 표지라 뺀다
  var v4s = await CV.verifyCitations({ answer: curQ, chunks: sameTxt.slice().reverse(), annexSources: [] });
  var v4t = await CV.verifyCitations({ answer: pendOnlyQ, chunks: x1.chunks, annexSources: [] });
  eq('#294-보론 S4 두 판 글자가 같은 조문의 그대로 일치 → 현행판(종전엔 앞에 잡힌 판) · 시행예정 글만 그대로 일치 → 초록 + 「(2026.10.22 시행 판)」',
     [v4s.verdicts[0].verbatim, v4s.verdicts[0].doc, v4t.verdicts[0].verbatim, v4t.verdicts[0].doc, v4t.answer.indexOf('[원문 확인됨: 전파법 제24조제2항(2026.10.22 시행 판)]') !== -1, v4t.verdicts[0].ver],
     [true, VC, true, VP, true, { mark: 'none', default: VC }]);
  // #294-보론2 두 판 글이 같으면(개정 안 된 조문) 다른 판 재판정을 하지 않는다 — 같은 판정의 재시도라 틀린 인용이 우연히 초록이 될 수 있다
  j2 = j2By(byVer);
  var vSame = await CV.verifyCitations({ answer: x4.answer, chunks: sameTxt, annexSources: [], callHaiku: j1All('일치'), callJudge2: j2 });
  eq('#294-보론2 두 판 글이 같으면 재판정 없음(2차 1회)·altJudged 없음·주황 「현행 판과 대조 — 」',
     [vSame.verdicts[0].status, vSame.verdicts[0].doc, j2.calls.length, 'altJudged' in vSame.verdicts[0], vSame.verdicts[0].reason], ['mismatch', VC, 1, false, '현행 판과 대조 — 2항은 준공기한 연장']);
  // S5 versionWanted 조회가 same(다른 판이 DB에 없음)이면 OUTSIDE_MAX 자리를 돌려준다 — 헛조회 4개 뒤의 판 받기가 막히지 않는다
  var otherArts = ['30조', '31조', '32조', '33조'].map(function (k, n) { return { id: 900 + n, doc_name: VC, article_no: k + '(가)', chunk_index: 300 + n, content: '제' + k.replace('조', '') + '조(가) ① 시설자는 2026.12.1 시행 무선국의 운용 기록을 보관하여야 한다.' }; });
  var aS5 = otherArts.map(function (c) { return '2026.12.1 시행 기준으로 시설자는 무선국 운용 기록을 장부에 적어 두어야 합니다. [원문 확인됨: 전파법 ' + c.article_no.replace(/\(.*$/, '').replace(/^/, '제') + ']'; }).join('\n\n') + '\n\n' + x1.answer;
  var flog5 = [];
  var vS5 = await CV.verifyCitations({ answer: aS5, chunks: curOnly.concat(otherArts.map(function (c) { var o = Object.assign({}, c); return o; })), annexSources: [], callHaiku: j1All('일치'), callJudge2: j2By(byVer),
    fetchLawArticle: function (fam, key) { flog5.push(key); return Promise.resolve(key === '24조' ? x1.chunks.map(function (r) { return Object.assign({}, r); }) : otherArts.filter(function (c) { return c.article_no.indexOf(key) === 0; }).map(function (c) { return Object.assign({ status: 'current' }, c); })); } });
  eq('#294-보론 S5 시행일 표지 헛조회 4개(same) 뒤에도 다섯째 표시의 판 받기가 된다(상한에 안 막힘)',
     [vS5.verdicts.slice(0, 4).map(function (v) { return (v.ver || {}).fetched; }), vS5.verdicts[4].doc, (vS5.verdicts[4].ver || {}).fetched], [['same', 'same', 'same', 'same'], VP, 'db']);
  // S6 closed-before 표시는 판정 기록에 closedBefore
  var vS6 = await CV.verifyCitations({ answer: x7.answer.main, chunks: x7.chunks, annexSources: [], callHaiku: j1All('일치'), callJudge2: j2By(function () { return { verdict: '일치', reason: '' }; }) });
  eq('#294-보론 S6 closed-before 표시만 판정 기록에 closedBefore: true', vS6.verdicts.map(function (v) { return !!v.closedBefore; }), [true, false]);
  // S3 법령명 지우기는 이름 범위만 — 내용이 앞·법령명이 뒤인 문장의 내용을 남긴다(종전: 줄 머리부터 법령명까지 통째로 지움)
  eq('#294-보론 S3 stripCiteBody: 「…한다고 법/전기통신사업법 제N조」는 앞 내용 남김 · 표 칸·긴 이름·제목 줄·낫표 이름·「신청절차·대가 산정·징수는 시행령」',
     ['프랜차이즈 본사가 판매점 지위를 가지려면 사전승낙 등 요건을 포함하여야 한다고 법 제32조의14제3항이 명시하고 있습니다.',
      '이용자에게 폐업 예정일 60일 전까지 알려야 한다고 전기통신사업법 제19조제1항이 정하고 있습니다.',
      '| 전기통신사업법 제19조제1항 | 폐업 60일 전 고지 |', '경제적 이익 등 제공의 부당한 이용자 차별행위에 관한 세부기준 제3조',
      '**전파법 시행령 제18조(재할당)**', '「전기통신사업법」 제50조에 따라', '- 신청절차·대가 산정·징수는 시행령 제12조', '이에 따라 동 규정 제10조제2항 본문은'].map(function (s) { return CV.stripCiteBody(s); }),
     ['프랜차이즈본사가판매점지위를가지려면사전승낙등요건을포함하여야한다고제3항이명시하고있습니다', '이용자에게폐업예정일60일전까지알려야한다고제1항이정하고있습니다',
      '제1항폐업60일전고지', '', '', '에따라', '신청절차대가산정징수는', '이에따라제2항본문은']);
  eq('#294-보론 S3 claimRelevance: 법령명 뒤에 와도 내용 낱말을 센다(종전 hits 0)',
     [CV.claimRelevance('이용자에게 폐업 예정일 60일 전까지 알려야 한다고 전기통신사업법 제19조제1항이 정하고 있습니다.', '① 기간통신사업자는 … 폐업하려면 … 폐업 예정일 60일 전까지 이용자에게 알리고 …').hits >= 2], [true]);

  // c12 표 행 「행 전체 인용문」(2026-10-12 사내 선행 99faa500 설계 D ④ 이식 — 사내 시험 c12 두 줄과 같은 입력·기대값): 앞 칸이 짧아 표시 뒤를 고를 때
  //   앞 칸에 번호 말고 말이 있으면 그 행 전체를 판정기에 보낸다. 사내 10/8 사례 2 꼴 — 뒤 토막만 가면 사내 2차가 「2026.10.22 시행」을 「<신설 2026.4.21>」과
  //   맞대 거짓 주황(외부 흉내 H7 o48pg 4/4) / 앞 칸이 번호뿐(「| 제5항 [표시] | 내용 |」)이면 종전대로 뒤 칸만, 목록 항목은 row 아님
  var head12 = '| 조문 | 대조 |\n|---|---|\n';
  var ans12 = head12 + '| 전파법 제24조 (검사) | 원문과 부합 [원문 확인됨: 전파법 제24조], 단 제24조제2항(자기적합확인, 2026.10.22 시행)과는 별개 제도 |\n';
  var j12 = j2By(function () { return { verdict: '일치', reason: '같음' }; });
  var v12 = await CV.verifyCitations({ answer: ans12, chunks: x1.chunks, annexSources: [], callHaiku: j1All('일치'), callJudge2: j12 });
  var ans12e = head12 + '| 제4조②(검사 시 확인) | 전파법 제24조 | [원문 확인됨: 전파법 제24조] — 준공검사·정기검사와 부합. 단 제24조제2항(자기적합확인, 2026.10.22 시행예정)과는 별개 제도 |\n';
  var j12e = j2By(function () { return { verdict: '일치', reason: '같음' }; });
  await CV.verifyCitations({ answer: ans12e, chunks: x1.chunks, annexSources: [], callHaiku: j1All('일치'), callJudge2: j12e });
  eq('설계 D ④ c12 표 행 앞 칸에 말(「원문과 부합」·「검사 시 확인」) + 뒤 토막 → 인용문은 행 전체(판은 시행일 표지로 시행예정 그대로)',
     [CV.findCitations(ans12)[0].row, j12.calls[0].claim, j12.calls[0].source.split('\n')[0], v12.verdicts[0].status,
      j12e.calls[0].claim.indexOf('| 제4조②(검사 시 확인) | 전파법 제24조 |') === 0 && /별개 제도 \|$/.test(j12e.calls[0].claim)],
     [true, '| 전파법 제24조 (검사) | 원문과 부합 , 단 제24조제2항(자기적합확인, 2026.10.22 시행)과는 별개 제도 |', '■ 전파법 제24조 — 시행예정(법률 제21553호, 시행 2026.10.22)', 'ok', true]);
  var a16_5 = { id: 1605, doc_name: VC, article_no: '16조(재할당)', chunk_index: 41, status: 'current',
    content: '제16조(재할당) ⑤ 과학기술정보통신부장관은 재할당하는 경우 주파수 이용 효율을 높이기 위하여 필요한 조건을 붙일 수 있다.' };
  var ans12n = head12 + '| 제5항 [원문 확인됨: 전파법 제16조제5항] | 재할당 시 주파수 이용 효율을 높이기 위해 필요한 조건을 붙일 수 있음 |\n';
  var j12n = j2By(function () { return { verdict: '일치', reason: '같음' }; });
  await CV.verifyCitations({ answer: ans12n, chunks: [a16_5], annexSources: [], callHaiku: j1All('일치'), callJudge2: j12n });
  var lst12 = '- 제5항 [원문 확인됨: 전파법 제16조제5항] 재할당 시 주파수 이용 효율을 높이기 위해 필요한 조건을 붙일 수 있음\n- 제6항 따로 정함\n';
  eq('설계 D ④ c12 반례: 앞 칸이 번호뿐(「| 제5항 [표시] | 내용 |」) → 종전대로 뒤 칸만 / 목록 항목은 row 아님 / 「나목」·「제3항」은 말로 안 셈',
     [j12n.calls[0].claim, CV.findCitations(lst12)[0].sibling, CV.findCitations(lst12)[0].row,
      CV.rowWords(CV.stripCiteBody('| 제3호 나목 ')), CV.rowWords(CV.stripCiteBody('| **전파법 제16조제5항** '))],
     ['| 재할당 시 주파수 이용 효율을 높이기 위해 필요한 조건을 붙일 수 있음 |', true, false, false, false]);

  // ── #300-보론6 E(2026-10-14): 「…준용)」 괄호 안 조는 괄호 밖 조와 같은 문서(법령 추측 안 함), 다중 원문은 그대로 — 판정 §11-2 ──
  //    10-14 00:07 사내 실물 꼴: 표 칸 「같은 고시 제12조제1항 (제17조에 따라 준용)」의 제17조가 앞 표시의 전파법 시행령을 이어받아 다중 원문에 섞이고 회색.
  //    조문 글은 실DB 공개 법령(고시 제2026-23호 제12조·제17조, 전파법 시행령 제12조·제17조, 전파법 제17조 — 일부)
  var GOE = '주파수할당 신청 절차 및 방법 등 세부사항(과학기술정보통신부고시)(제2026-23호)(20260416)', RDE = '전파법 시행령(대통령령)(제35801호)(20251001)';
  var eGo12 = { id: 33100, doc_name: GOE, article_no: '12조(필요서류의 제출 등)', chunk_index: 15, content: '제12조(필요서류의 제출 등) ① 할당대상법인은 전파법 등 관련 법령에서 정하는 필요사항을 이행하여야 하며, 법 제11조제1항에 따른 주파수할당 대가 납부 증거서류, 할당조건 이행각서, 법인설립등기(설립예정법인의 경우) 등 필요서류를 특별한 사정이 없으면 할당대상법인 선정 통보일부터 3개월 이내에 과학기술정보통신부에 제출하여야 한다.② 과학기술정보통신부장관은 정당한 사유가 있는 경우 필요서류의 제출기한을 한 번만 연장할 수 있다.' };
  var eGo17 = { id: 33105, doc_name: GOE, article_no: '17조(준용규정)', chunk_index: 20, content: '제17조(준용규정) 재할당의 신청 및 심사방법 등에 관하여는 제5조부터 제8조까지, 제9조제2항, 제10조, 제11조제3항, 제12조 및 제13조를 준용한다.' };
  var eRd17 = { id: 38460, doc_name: RDE, article_no: '17조(주파수이용권의 양수ㆍ임차의 승인신청 등)', chunk_index: 26, content: '제17조(주파수이용권의 양수ㆍ임차의 승인신청 등)\n① 법 제14조제3항에 따라 주파수이용권을 양수하거나 임차하려는 자는 미리 다음 각 호의 서류(전자문서를 포함한다)를 갖추어 과학기술정보통신부장관에게 승인신청을 하여야 한다.\n③ 과학기술정보통신부장관은 제1항에 따른 승인신청을 받으면 신청을 받은 날부터 30일 이내에 법 제12조 각 호의 사항을 고려하여 승인 여부를 결정하고, 그 결과를 신청인에게 알려야 한다.' };
  var eRd12 = { id: 38453, doc_name: RDE, article_no: '12조(주파수할당 신청)', chunk_index: 19, content: '제12조(주파수할당 신청)\n① 법 제10조제3항에 따라 주파수할당을 신청하는 경우에는 다음 각 호의 서류(전자문서를 포함한다)를 제출하여야 한다.\n1.  법인(설립예정법인을 포함한다. 이하 이 조, 제17조 및 제19조에서 같다)의 정관\n2.  법인의 주주명부 및 주주 등의 주식 등의 소유에 관한 서류' };
  var eRa17 = { id: 98640, doc_name: '전파법(법률)(제21065호)(20260102)', article_no: '17조(전환)', chunk_index: 35, content: '제17조(전환)\n① 과학기술정보통신부장관은 제12조에 따라 심사하여 할당된 주파수의 경제적 가치와 기술적 파급효과가 크다고 인정되는 등 전파 관련 분야의 진흥을 위하여 필요하다고 인정되는 경우에는 해당 주파수를 할당받은 자를 제11조에 따라 대가에 의한 주파수할당을 받은 자로 전환하게 할 수 있다.' };
  var eChunks = [eGo12, eGo17, eRd17, eRd12, eRa17];
  var ePre = '재할당의 신청·심사에는 주파수할당 신청 절차 및 방법 등 세부사항 제17조가 제5조부터 제13조까지를 준용합니다. [원문 확인됨: 주파수할당 신청 절차 및 방법 등 세부사항 제17조]\n\n'
    + '양수·임차 승인신청은 받은 날부터 30일 이내에 승인 여부를 결정해 알려야 합니다. [원문 확인됨: 전파법 시행령 제17조제3항]\n\n| 단계 | 기한 | 근거 |\n|---|---|---|\n';
  var eRow = '| 필요서류 제출 | 할당대상법인 선정 통보일부터 3개월 이내에 대가 납부 증거서류 등 필요서류를 제출 | 같은 고시 제12조제1항 (제17조에 따라 준용) [원문 확인됨: 같은 고시 제12조제1항 (제17조에 따라 준용)] |\n';
  var eRun = async function (row, j2) { return CV.verifyCitations({ answer: ePre + row, chunks: eChunks, annexSources: [], callHaiku: allOk1, callJudge2: j2 }); };
  var GOF = '주파수할당 신청 절차 및 방법 등 세부사항';
  var eJ = j2By(function () { return { verdict: '일치', reason: '같음' }; });
  var eA = await eRun(eRow, eJ);
  var eAm = await eRun(eRow, misGround);
  eq('#300-보론6 E 실물 꼴 「같은 고시 제12조제1항 (제17조에 따라 준용)」 — 괄호 안 제17조는 괄호 밖 제12조와 같은 고시(전파법 시행령 제17조 아님), 다중 원문 유지·추측 없음 → 「불일치」는 회색이 아니라 판정기 결과',
     [CV.findCitations(ePre + eRow)[2].tagTargets.map(function (t) { return t.junyong || null; }), eA.verdicts[2].multi, eJ.calls.filter(function (c) { return /3개월/.test(c.claim); }).map(function (c) { return c.source.split('\n').filter(function (l) { return l.indexOf('■') === 0; }); })[0],
      eA.verdicts[2].status, eAm.verdicts[2].status, eAm.verdicts[2].reason],
     [[null, '12조'], [GOF + ' 제12조제1항', GOF + ' 제17조'], ['■ ' + GOF + ' 제12조', '■ ' + GOF + ' 제17조'], 'ok', 'mismatch', '모의 불일치']);
  // 반례(§11-2): 「법」 머리가 있으면 기존 #286 규칙(모법 추측) · 괄호가 「준용」으로 끝나지 않으면 변화 없음 · 괄호 밖에 조가 없으면 지금 규칙(이어받기)
  var eB = await eRun(eRow.replace(/\(제17조에 따라 준용\)/g, '(법 제17조에 따라 준용)'), allOk2);
  var eC = await eRun(eRow.replace(/\(제17조에 따라 준용\)/g, '(제17조 참조)'), allOk2);
  var eD = await eRun(eRow.replace(/같은 고시 제12조제1항 \(제17조에 따라 준용\)/g, '같은 고시 (제17조에 따라 준용)'), allOk2);
  eq('#300-보론6 E 반례 — 「(법 제17조에 따라 준용)」은 모법 전파법 제17조(종전) / 「(제17조 참조)」는 종전 이어받기(전파법 시행령) / 괄호 밖에 조 없는 「같은 고시 (제17조 준용)」은 종전대로 추측',
     [eB.verdicts[2].multi, eC.verdicts[2].multi, CV.findCitations(ePre + eRow.replace(/\(제17조에 따라 준용\)/g, '(제17조 참조)'))[2].tagTargets[1].junyong || null,
      [eD.verdicts[2].key, eD.verdicts[2].law, eD.verdicts[2].lawGuess, CV.findCitations(ePre + eRow.replace(/같은 고시 제12조제1항 \(제17조에 따라 준용\)/g, '같은 고시 (제17조에 따라 준용)'))[2].tagTargets[0].junyong || null]],
     [[GOF + ' 제12조제1항', '전파법 제17조'], [GOF + ' 제12조제1항', '전파법 시행령 제17조'], null, ['17조', '전파법 시행령', 'inherit', null]]);
  // 거꾸로 쓴 꼴 「제17조(제12조①을 준용)」 — 괄호 안 조를 빼면 제17조만과 대조돼 거짓 「다르다고 봄」(빼지 않는 까닭). 묶으면 같은 고시 제12조①이 다중 원문에 들고
  // 인용문을 옮긴 제12조가 대표가 된다. 괄호 안 조는 추측 기록을 지지 않는다 — 「불일치」 회색 사유는 근거 없이 이어받은 괄호 밖 「같은 고시 제17조」(#286 ⓒ 그대로)
  var eRowR = '| 서류 제출 | 할당대상법인 선정 통보일부터 3개월 이내에 필요서류를 제출 | 같은 고시 제17조(제12조①을 준용) [원문 확인됨: 같은 고시 제17조(제12조①을 준용)] |\n';
  var eE = await eRun(eRowR, allOk2), eEm = await eRun(eRowR, misGround);
  eq('#300-보론6 E 거꾸로 쓴 「같은 고시 제17조(제12조①을 준용)」 — 다중 원문 = 같은 고시 제17조·제12조①(전파법 시행령 제12조 아님), 대표 제12조·추측 기록 없음, 회색 사유는 괄호 밖 제17조',
     [eE.verdicts[2].multi, eE.verdicts[2].key, eE.verdicts[2].lawGuess || null, eE.verdicts[2].status, eEm.verdicts[2].status, eEm.verdicts[2].reason],
     [[GOF + ' 제17조', GOF + ' 제12조제1항'], '12조', null, 'ok', 'unclear', '대조 원문에 법령을 추측한 조문(' + GOF + ' 제17조)이 섞여 대조하면 다름(인용문 낱말이 그 조문에 없음)']);
  // 읽기: c05 꼴 「제41조·제45조(제104조 준용)」은 바로 앞 제45조에 묶음 · 괄호가 앞 줄에서 시작하거나 괄호 밖 조가 앞 줄이면 묶지 않음 · 제목 괄호가 든 「(제17조(재할당)에 따라 준용)」도 준용 괄호
  var jk = function (s) { var p = CV.findCitations(s + ' [원문 확인됨]')[0]; return (p.candidates || []).map(function (x) { return x.key + ':' + (x.junyong || '-'); }); };
  eq('#300-보론6 E 읽기 — c05 「제41조·제45조(제104조 준용)」 → 제45조 · 앞 줄의 조에는 안 묶음 · 제목 괄호 든 준용 괄호 · 「준용한다)」는 아님(명세 「…준용)」만)',
     [jk('- 무선국의 운용 등에 관한 규정 제41조·제45조(제104조 준용): 조난선박국이 직접 송신할 수 없는 경우에 한해 중계한다'),
      jk('무선국의 운용 등에 관한 규정 제45조에 따른 응답 순서가 있다.\n같은 응답은 조난통보를 받은 국이 한다(제104조 준용)'),
      jk('같은 고시 제12조제1항(제17조(준용규정)에 따라 준용)에 따라 3개월 이내에 필요서류를 제출한다'),
      jk('같은 고시 제12조제1항(제17조에서 준용한다)에 따라 3개월 이내에 필요서류를 제출한다')],
     [['41조:-', '45조:-', '104조:45조'], ['104조:-', '45조:-'], ['12조:-', '17조:12조'], ['12조:-', '17조:-']]);

  // ── #312(2026-10-15) 사업자 이용약관 — 「약관」을 이름 끝 낱말로(문서 분류 '약관', 등록본은 SK텔레콤 5G 이용약관 하나) ──
  // 종전: 「이용약관 제32조」(한 낱말)는 약한 후보도 못 되어 앞 법령(전기통신사업법)을 이어받아 그 법 제32조(이용자 보호)와 대조됐다
  var YAK = 'SK텔레콤 5G 이용약관(약관)(2026.8)(20260826)', YAKF = 'SK텔레콤 5G 이용약관';
  var TBA = '전기통신사업법(법률)(제21503호)(20261001)';
  var y32 = { id: 'y32', doc_name: YAK, article_no: '32조(손해배상의 범위 및 청구)', chunk_index: 40,
    content: '제32조(손해배상의 범위 및 청구)\n① 고객의 책임 없는 사유로 서비스를 이용하지 못하는 경우에 그 뜻을 회사에 통지한 때와 회사가 서비스를 이용하지 못하는 상황을 안 시간 중 빠른 시간을 기준으로 하여 연속 2시간 이상 서비스를 제공받지 못하거나 못하거나, 1개월 동안의 서비스 장애발생 누적시간이 6시간을 초과할 경우 또는 회사의 고의·중과실로 인하여 연속 2시간 미만 서비스를 제공받지 못한 경우, 서비스를 제공받지 못한 시간에 해당하는 월정액과 부가사용료의 10배에 상당한 금액을 최저 기준으로 하여 장애시간, 장애원인, 제3항 각호의 사유 유무 등을 확인하여 손해배상을 합니다.\n② 회사가 이용자로부터 서비스를 이용하지 못한 사실을 통지 받은 경우에는 서비스 재개를 위해 가능한 조치를 취해야 하며, 서비스를 다시 이용할 수 있게 된 경우 이 사실을 이용자에게 통지하여야 합니다.' };
  var t32 = { id: 't32', doc_name: TBA, article_no: '32조(이용자 보호)', chunk_index: 100,
    content: '제32조(이용자 보호)\n① 전기통신사업자는 전기통신역무에 관하여 이용자 피해를 예방하기 위하여 노력하여야 하며, 이용자로부터 제기되는 정당한 의견이나 불만을 즉시 처리하여야 한다. 이 경우 즉시 처리하기 곤란한 경우에는 이용자에게 그 사유와 처리일정을 알려야 한다.' };
  var yf = [CV.docFamily(TBA), YAKF];
  eq('#312 약관 이름 — 「SK텔레콤 5G 이용약관」·「5G 이용약관」·「이용약관」(한 낱말)은 그 약관, 「LTE 이용약관」은 못 맞춤(미등록 → 원문 없음 쪽)',
     ['SK텔레콤 5G 이용약관 ', '5G 이용약관 ', '이용약관 ', 'LTE 이용약관 '].map(function (b) { return CV.resolveLaw(CV.lawNameBefore(b), yf); }),
     [YAKF, YAKF, YAKF, null]);
  eq('#312 「동 약관」·「같은 약관」·「이 약관」·홑 「약관」은 이어받기(앞에 이름이 나온 약관), 「약관규제법」 류는 종전대로 법',
     [['동 약관 ', '같은 약관 ', '이 약관 ', '약관 '].map(function (b) { var r = CV.lawNameBefore(b); return !!(r && r.inherit); }),
      CV.resolveLaw(CV.lawNameBefore('약관의 규제에 관한 법률 '), ['약관의 규제에 관한 법률', YAKF])],
     [[true, true, true, true], '약관의 규제에 관한 법률']);
  var yAns = '전기통신사업법 제32조제1항은 전기통신사업자가 이용자로부터 제기되는 정당한 의견이나 불만을 즉시 처리하여야 한다고 정합니다. [원문 확인됨: 전기통신사업법 제32조제1항]\n\n'
    + '이용약관 제32조제1항은 서비스를 제공받지 못한 시간에 해당하는 월정액과 부가사용료의 10배에 상당한 금액을 최저 기준으로 손해배상을 한다고 정합니다. [원문 확인됨: 이용약관 제32조제1항]\n\n'
    + '같은 약관 제32조제2항은 서비스를 다시 이용할 수 있게 된 경우 이 사실을 이용자에게 통지하여야 한다고 정합니다. [원문 확인됨: 같은 약관 제32조제2항]';
  var yJudged = [];
  var yHaiku = async function (sys, user) {   // 묶음 안 항목 번호를 모르니 1~9번 모두 일치로 — 대조한 원문은 yJudged로 본다
    yJudged.push(user);
    return JSON.stringify([1, 2, 3, 4, 5, 6, 7, 8, 9].map(function (id) { return { id: id, verdict: '일치', reason: 'x' }; }));
  };
  var vy = await CV.verifyCitations({ answer: yAns, chunks: [t32, y32], callHaiku: yHaiku });
  eq('#312 재현: 「이용약관 제32조제1항」은 약관 제32조와, 「같은 약관 제32조제2항」은 약관을 이어받아 대조(전기통신사업법 제32조로 새지 않음)',
     vy.verdicts.map(function (v) { return [v.key, v.law, v.status]; }),
     [['32조', '전기통신사업법', 'ok'], ['32조', YAKF, 'ok'], ['32조', YAKF, 'ok']]);
  eq('#312 약관 대조는 약관 원문으로(판정기에 간 글에 「10배」) · 표시는 모델 이름 그대로',
     [yJudged.some(function (u) { return u.indexOf('10배') !== -1; }), (vy.answer.match(/\[원문 확인됨: 이용약관 제32조제1항\]/) || []).length],
     [true, 1]);
  eq('#312 이름 끝 세 낱말의 세대·사업자 낱말은 문서명에도 — 「KT 5G 이용약관」·「SKT LTE 이용약관」은 못 맞춤, 「SKT 5G 이용약관」·「KT와 달리 SK텔레콤 5G 이용약관」은 맞춤',
     ['KT 5G 이용약관 ', 'SKT LTE 이용약관 ', 'SKT 5G 이용약관 ', 'KT와 달리 SK텔레콤 5G 이용약관 '].map(function (b) { return CV.resolveLaw(CV.lawNameBefore(b), yf); }),
     [null, null, YAKF, YAKF]);

  // ── #314(2026-10-16): 사내 실물 「AI DC를 구축하려면…」 답의 특별법 인용 넷이 모두 판정기 오판 — 세 꼴 재현 ──
  //   S 홀로 선 출처 줄(내용 → 빈 줄 → 「…제N조」 [표시] → 빈 줄 → 다음 절)의 인용문은 앞 덩어리 · ⓐ 표시 뒤가 다음 절 소제목이면 인용문 아님
  //   R 범위 「제19조~제23조」는 가운데 조까지 다중 원문 · P 표시 바로 앞 출처가 조 전체(「…제10조」)면 앞 문장의 「(제10조제2항)」으로 좁히지 않는다
  //   답 글은 같은 꼴로 새로 지은 것(사내 답 글 아님), 조문은 공개 법령 원문(DB document_chunks, 시행예정 status pending)
  var AD = '인공지능 데이터센터 산업 진흥에 관한 특별법(법률)(제21759호)(20270310)', ADF = '인공지능 데이터센터 산업 진흥에 관한 특별법';
  var adc = function (id, art, ci, content) { return { id: id, doc_name: AD, article_no: art, chunk_index: ci, content: content }; };
  var adChunks = [
    adc(103268, '10조(인공지능 데이터센터의 신고)', 10, '제10조(인공지능 데이터센터의 신고)\n① 인공지능 데이터센터 사업자등은 구축장소(예정 장소를 포함한다. 이하 이 조에서 같다), 운영목적 등을 대통령령으로 정하는 바에 따라 과학기술정보통신부장관에게 신고하여야 한다. 신고한 사항 중 구축장소 등 대통령령으로 정하는 중요한 사항을 변경하는 경우에도 또한 같다.\n② 제18조에 따라 인공지능 데이터센터 구축ㆍ운영에 필요한 인허가등의 일괄처리를 받은 인공지능 데이터센터 사업자등은 제1항의 신고를 한 것으로 본다.\n③ 정부와 지방자치단체는 제1항의 신고를 한 자에게 이 법에 따른 지원이나 특례에 관하여 우선적으로 제공하거나 실시할 수 있다.\n④ 제1항에 따른 신고의 내용, 방법 및 절차 등에 필요한 사항은 대통령령으로 정한다.'),
    adc(103277, '18조', 19, '제4장 인공지능 데이터센터에 대한 특례 등'),
    adc(103278, '18조(인허가등의 일괄처리)', 20, '제18조(인허가등의 일괄처리)\n① 인공지능 데이터센터 사업자등은 해당 사업을 위하여 다음 각 호의 인가ㆍ허가ㆍ승인ㆍ등록 및 이와 관련된 동의ㆍ협의ㆍ평가ㆍ심의 등(이하 "인허가등"이라 한다)의 절차가 필요한 경우 과학기술정보통신부장관에게 인허가등의 일괄처리(이하 "일괄처리"라 한다)를 신청할 수 있다.\n1. 「분산에너지 활성화 특별법」 제23조에 따른 전력계통영향평가\n2. 「에너지이용 합리화법」 제10조에 따른 에너지사용계획의 협의\n3. 「도시교통정비 촉진법」 제17조에 따른 교통영향평가서의 심의, 「경관법」 제28조에 따른 경관위원회의 심의 및 「건축법」 제4조에 따른 건축위원회의 심의\n4. 「건축법」 제11조에 따른 건축허가, 같은 법 제14조에 따른 건축신고, 같은 법 제19조에 따른 용도변경 허가 및 신고, 같은 법 제20조제1항에 따른 가설건축물의 건축허가 및 같은 조 제3항에 따른 신고, 같은 법 제29조에 따른 건축허가권자와의 협의 및 같은 법 제83조에 따른 공작물의 축조 신고\n5. 「소방시설 설치 및 관리에 관한 법률」 제6조에 따른 건축허가등의 동의\n② 과학기술정보통신부장관은 일괄처리 신청ㆍ접수 절차 등이 원활히 이루어지도록 창구 일원화, 정보시스템 구축 등에 필요한 조치를 할 수 있다.\n③ 일괄처리를 신청하려는 자는 과학기술정보통신부령으로 정하는 일괄처리 신청서 및 관련 인허가등에 필요한 서류ㆍ자료(이하 "일괄처리 신청서등"이라 한다)를 첨부하여 과학기술정보통신부장관에게 제출하여야 하며, 일괄처리 신청서등에는 제10조에 따른 신고에 필요한 내용을 포함하여야 한다.\n④ 과학기술정보통신부장관은'),
    adc(103279, '18조(인허가등의 일괄처리)', 21, '신청서등"이라 한다)를 첨부하여 과학기술정보통신부장관에게 제출하여야 하며, 일괄처리 신청서등에는 제10조에 따른 신고에 필요한 내용을 포함하여야 한다.\n④ 과학기술정보통신부장관은 관계 중앙행정기관, 지방자치단체(이하 "관계기관"이라 한다)의 장과의 협의 및 일괄처리 신청서등을 검토한 결과 서류의 보완이 필요하다고 인정되는 경우에는 적절한 기간을 정하여 그 보완을 요구할 수 있다.\n⑤ 과학기술정보통신부장관은 다음 각 호의 어느 하나에 해당하는 경우 일괄처리 신청을 반려할 수 있다.\n1. 신청내용이 제1항 각 호에 해당하지 아니함이 명백한 경우\n2. 일괄처리 신청서등의 서류를 제출하지 아니하거나 제4항의 보완요구에 따르지 아니하는 경우\n⑥ 과학기술정보통신부장관은 일괄처리 신청의 검토가 완료된 경우 「인공지능 발전과 신뢰 기반 조성 등에 관한 기본법」 제7조에 따른 국가인공지능전략위원회(이하 "위원회"라 한다)의 심의ㆍ의결을 거쳐 관계기관의 장에게 일괄처리 신청의 접수 사실 및 일괄처리 신청서등을 통보하고 인허가등에 필요한 절차의 신속한 개시를 요청하여야 한다.\n⑦ 관계기관의 장은 다음 각 호의 인허가등에 대하여 제6항의 요청을 받은 다음 날부터 각 호의 기간 내에 인허가등에 관한 검토 결과를 일괄처리를 신청한 자 및 과학기술정보통신부장관에게 통지하여야 한다. 관계기관의 장은 검토 결과가 인허가등의 거부에 해당하는 경우에는 그 사유를 구체적으로 기재하여 통지하여야 한다.\n1. 제1항제1호의 인허가등 : 150일\n2. 제1항제2호 및 제3호의 인허가등 : 90일\n3. 제1항제4호 및 제5호의 인허가등 : 40일\n⑧'),
    adc(103280, '18조(인허가등의 일괄처리)', 22, '적으로 기재하여 통지하여야 한다.\n1. 제1항제1호의 인허가등 : 150일\n2. 제1항제2호 및 제3호의 인허가등 : 90일\n3. 제1항제4호 및 제5호의 인허가등 : 40일\n⑧ 제7항에도 불구하고 관련 법령에 따라 지역 주민 등의 의견을 청취하거나 기간 내에 처리하기 어려운 특별한 사유가 있는 경우 그 사실과 예상 처리 기간을 일괄처리를 신청한 자 및 과학기술정보통신부장관에게 통지하고 1회에 한정하여 30일 이내의 범위에서 연장할 수 있다. 다만, 관련 법령에서 의견 청취 절차를 포함하여 민원처리 기간을 정하고 있을 때에는 그러하지 아니한다.\n⑨ 제7항의 기간(제8항에 따라 연장하는 경우에는 연장된 기간을 말한다. 이하 이 조에서 같다) 내에 관계기관의 장이 일괄처리를 신청한 자에게 인허가등의 거부에 관한 통지를 하지 아니하는 경우에는 기간이 끝난 날의 다음 날에 소관 업무와 관련된 인허가등의 처리가 완료된 것으로 본다.\n⑩ 과학기술정보통신부장관은 일괄처리를 신청한 자에게 제7항에 따라 통지된 사항을 포함하여 일괄처리 신청 결과를 통지하여야 한다.\n⑪ 제1항부터 제10항까지에서 규정한 사항 외에 인허가등의 일괄처리에 필요한 사항은 대통령령으로 정한다.'),
    adc(103281, '19조(「분산에너지 활성화 특별법」에 관한 특례)', 23, '제19조(「분산에너지 활성화 특별법」에 관한 특례)\n① 다음 각 호에 해당하는 경우에는 수도권(「수도권정비계획법」 제2조제1호에 따른 수도권을 말한다)을 제외한 지역(이하 "비수도권"이라 한다)에 소재한 인공지능 데이터센터 시설의 구축ㆍ운영 사업에 대하여 「분산에너지 활성화 특별법」 제23조제1항에 따른 전력계통영향평가의 실시대상 사업에 해당하지 아니하는 것으로 본다.\n1. 인공지능 데이터센터를 신축하는 경우\n2. 운영 중인 인공지능 데이터센터를 확장하는 경우\n3. 「지능정보화 기본법」 제40조제1항에 따른 데이터센터를 인공지능 데이터센터로 전환하는 경우\n② 제1항에 따라 전력계통영향평가를 면제받을 수 있는 전력용량은 대통령령으로 정한다.'),
    adc(103282, '20조(「전기사업법」에 관한 특례)', 24, '제20조(「전기사업법」에 관한 특례) 「전기사업법」 제2조제12호의9에 따른 재생에너지전기공급사업자 및 같은 조 제12호의13에 따른 재생에너지전기저장판매사업자는 같은 법 제16조의5에 따라 전력시장을 거치지 아니하고 직접 인공지능 데이터센터 사업자에게 전기를 공급할 수 있다.'),
    adc(103283, '21조(「건축법」 등에 관한 특례)', 25, '제21조(「건축법」 등에 관한 특례) 인공지능 데이터센터에 대해서는 다음 각 호의 어느 하나를 적용하는 경우 대통령령으로 정하는 바에 따라 그 규모 등을 달리 산정할 수 있다.\n1. 「건축법」 제64조제1항\n2. 「환경친화적 자동차의 개발 및 보급 촉진에 관한 법률」 제11조의2제1항\n3. 「주차장법」 제19조제1항\n4. 「문화예술진흥법」 제9조제1항'),
    adc(103284, '22조(「산업입지 및 개발에 관한 법률」 및 「산업집적활성화 및 공장설립에 관한 법률」에 관한 특례)', 26, '제22조(「산업입지 및 개발에 관한 법률」 및 「산업집적활성화 및 공장설립에 관한 법률」에 관한 특례)\n① 인공지능 데이터센터(해당 인공지능 데이터센터가 「산업입지 및 개발에 관한 법률」 제2조제8호에 따른 산업단지 중 대통령령으로 정하는 산업단지에 입주하였거나 입주하려는 경우에 한정한다. 이하 이 조에서 같다)는 「산업입지 및 개발에 관한 법률」 제2조제7호의2에 따른 산업시설용지 중 정보통신산업 관련 시설로 본다.\n② 인공지능 데이터센터는 「산업집적활성화 및 공장설립에 관한 법률」 제2조제9호에 따른 산업집적기반시설로 본다.\n③ 인공지능 데이터센터 사업자등은 「산업집적활성화 및 공장설립에 관한 법률」 제38조에 따라 관리기관과 입주계약을 체결하여야 한다.'),
    adc(103285, '23조(「항만법」에 관한 특례)', 27, '제23조(「항만법」에 관한 특례) 「항만법」 제45조제1호에 따른 1종 항만배후단지에 인공지능 데이터센터를 구축ㆍ운영하려는 자는 같은 법 제69조제1항제4호에도 불구하고 1종 항만배후단지에 입주할 수 있으며, 이 경우 같은 법 제71조에 따라 관리기관과 입주계약을 체결하여야 한다.'),
    adc(103286, '24조', 28, '제5장 인공지능 데이터센터 특구 및 규제 개선'),
    adc(103287, '24조(인공지능 데이터센터 특구 지정)', 29, '제24조(인공지능 데이터센터 특구 지정)\n① 과학기술정보통신부장관은 인공지능 산업경쟁력 강화 및 국가 균형발전을 위하여 위원회의 심의ㆍ의결을 거쳐 비수도권에 인공지능 데이터센터 특구를 지정할 수 있다.\n② 과학기술정보통신부장관이 제1항에 따라 인공지능 데이터센터 특구를 지정하는 경우 「분산에너지 활성화 특별법」 제2조제10호에 따른 분산에너지특화지역의 지정과 연계하여 다양한 분산에너지 활용 및 투자 확대를 위한 제도적 지원 방안을 강구하여야 한다.\n③ 그 밖에 인공지능 데이터센터 특구 지정에 필요한 사항은 대통령령으로 정한다.'),
  ];
  var adAns = function (tg) {   // tg(대상) → 표시 글자. 대상 적은 꼴과 대상 없는 옛 꼴 둘 다 시험한다
    return '## 2. 지금 거쳐야 하는 인허가\n\n' +
      '특별법 제18조제1항은 인공지능 데이터센터 사업자가 받아야 할 인허가를 다섯 갈래로 열거합니다.\n\n' +
      '| 호 | 근거 | 내용 |\n|---|---|---|\n| 1 | 분산에너지 활성화 특별법 제23조 | 전력계통영향평가 |\n| 2 | 에너지이용 합리화법 제10조 | 에너지사용계획의 협의 |\n' +
      '| 3 | 도시교통정비 촉진법 제17조 등 | 교통영향평가서·경관위원회·건축위원회 심의 |\n| 4 | 건축법 제11조 등 | 건축허가·건축신고·용도변경 |\n| 5 | 소방시설 설치 및 관리에 관한 법률 제6조 | 건축허가등의 동의 |\n\n' +
      '「' + AD + ' 제18조제1항」 ' + tg(ADF + ' 제18조제1항') + '\n\n' +
      '> **주의**: 개별 법률의 세부 요건은 참고자료에 원문이 없어 소관 부처 확인이 필요합니다 [근거 조문 미확인].\n\n' +
      '## 3. 시행 뒤 — 신고·일괄처리\n\n' +
      '### (1) 신고 (제10조, 2027.3.10 시행 예정)\n' +
      '사업자등은 구축장소·운영목적 등을 대통령령으로 정하는 바에 따라 과학기술정보통신부장관에게 신고해야 하고, 중요한 사항을 바꿀 때도 같습니다. ' +
      '일괄처리를 받은 사업자등은 이 신고를 한 것으로 봅니다(제10조제2항). 「' + ADF + ' 제10조」 ' + tg('제10조제2항') + '\n\n' +
      '### (2) 일괄처리 절차 (제18조, 2027.3.10 시행 예정)\n' +
      '1. 일괄처리 신청서등을 과학기술정보통신부장관에게 제출(제3항)\n2. 서류 보완 요구(제4항), 해당 없거나 보완하지 않으면 반려(제5항)\n' +
      '3. 국가인공지능전략위원회 심의·의결 뒤 관계기관에 통보(제6항)\n4. 관계기관 처리기한(제7항):\n   - 전력계통영향평가: 150일\n   - 에너지사용계획 협의 등: 90일\n   - 건축허가 등·소방동의: 40일\n' +
      '5. 특별한 사유가 있으면 1회 30일 이내 연장(제8항)\n6. 기간 안에 거부 통지가 없으면 처리 완료로 봄(제9항)\n\n' +
      '「' + ADF + ' 제18조」 ' + tg(ADF + ' 제18조') + '\n\n' +
      '### (3) 전력·건축 등 특례 (제19~23조, 2027.3.10 시행 예정)\n' +
      '- **분산에너지법 특례(제19조)**: 비수도권 인공지능 데이터센터의 신축·확장·전환은 전력계통영향평가 실시대상이 아닌 것으로 봄\n' +
      '- **전기사업법 특례(제20조)**: 재생에너지전기공급사업자 등이 전력시장을 거치지 않고 직접 전기 공급\n' +
      '- **건축법 등 특례(제21조)**: 용적률 등 규모를 대통령령으로 달리 산정\n' +
      '- **산업단지 특례(제22조)**: 산업시설용지·산업집적기반시설로 봄, 관리기관과 입주계약\n' +
      '- **항만법 특례(제23조)**: 1종 항만배후단지 입주 허용, 관리기관과 입주계약\n\n' +
      '「' + ADF + ' 제19조~제23조」 ' + tg(ADF + ' 제19조~제23조') + '\n\n' +
      '### (4) 특구 지정 (제24조, 2027.3.10 시행 예정)\n' +
      '과학기술정보통신부장관은 위원회 심의·의결을 거쳐 비수도권에 인공지능 데이터센터 특구를 지정할 수 있습니다.';
  };
  var adNamed = adAns(function (t) { return '[원문 확인됨: ' + t + ']'; }), adBare = adAns(function () { return '[원문 확인됨]'; });
  var adJudge = function (log) {   // 1차만(2차 없음) — 판정기에 간 (대상, 인용문, 원문)을 받아 적고 전부 「일치」
    return async function (sys, user) {
      var ids = [];
      user.split(/\n\n(?=### 항목 \d+\n)/).forEach(function (p) {
        var mm = p.match(/^### 항목 (\d+)\n\[인용 대상\] (.*)\n\[인용문\]\n([\s\S]*?)\n\[원문\]\n([\s\S]*)$/);
        if (mm) { ids.push(+mm[1]); log.push({ target: mm[2], claim: mm[3], source: mm[4] }); }
      });
      return JSON.stringify(ids.map(function (n) { return { id: n, verdict: '일치', reason: 'x' }; }));
    };
  };
  for (var adForm of [['대상 적은 표시', adNamed], ['대상 없는 표시', adBare]]) {
    var adLog = [];
    var vAd = await CV.verifyCitations({ answer: adForm[1], chunks: adChunks, callHaiku: adJudge(adLog) });
    var fc = CV.findCitations(adForm[1]);
    var j18a = adLog[0], j10 = adLog[1], j18 = adLog[2], j19 = adLog[3];
    eq('#314 S ' + adForm[0] + ': 넷 다 판정기로, 판정은 모두 초록', [adLog.length, vAd.verdicts.map(function (v) { return v.status; })], [4, ['ok', 'ok', 'ok', 'ok']]);
    eq('#314 S ' + adForm[0] + ': 제18조제1항 출처 줄 — 인용문은 앞 표·소개 문단(「> 주의」 아님), 대상 제18조 제1항, srcLine',
       [/전력계통영향평가/.test(j18a.claim) && /다섯 갈래/.test(j18a.claim), /주의/.test(j18a.claim), j18a.target, fc[0].srcLine, vAd.verdicts[0].srcLine],
       [true, false, ADF + ' 18조 제1항', 'quote', 'quote']);   // srcLine은 가지 값(#314 재검토 §4-1) — 뒤가 「> 주의」라 낫표 가지
    eq('#314 S ' + adForm[0] + ': 제18조 출처 줄 — 인용문은 앞 목록(150일 든 1~6), 다음 절 「(3) 전력·건축」은 아님, 소제목 「(2)」도 아님',
       [/150일/.test(j18.claim) && /처리 완료로 봄/.test(j18.claim), /전력·건축|분산에너지법 특례/.test(j18.claim), /일괄처리 절차 \(제18조/.test(j18.claim), j18.target], [true, false, false, ADF + ' 18조']);
    eq('#314 R ' + adForm[0] + ': 「제19조~제23조」 — 다섯 조 다중 원문(가운데 제20~22조 포함), 인용문은 앞 글머리 다섯, 다음 절 특구는 아님',
       [vAd.verdicts[3].multi, /항만법 특례/.test(j19.claim) && /분산에너지법 특례/.test(j19.claim), /특구/.test(j19.claim),
        ['20조', '21조', '22조'].every(function (k) { return j19.source.indexOf('■ ' + ADF + ' 제' + k + '\n') !== -1; }), /자르|이하 생략/.test(j19.source)],
       [[ADF + ' 제19조', ADF + ' 제20조', ADF + ' 제21조', ADF + ' 제22조', ADF + ' 제23조'], true, false, true, false]);
    // 대상 적은 꼴은 표시 안이 「제10조제2항」 — 모델이 항까지 적었으면 넓히지 않는다(P-1, #314 재검토 보완). 대상 없는 꼴만 조 전체
    eq('#314 P ' + adForm[0] + ': 「…(제10조제2항). 「특별법 제10조」 [표시]」 — 표시에 항이 없으면 대상은 제10조 전체, 표시에 「제10조제2항」이면 제2항(P-1)',
       [j10.target, vAd.verdicts[1].paraWide || null, vAd.verdicts[1].law, /신고해야/.test(j10.claim) && /제10조제2항/.test(j10.claim)],
       adForm[0] === '대상 없는 표시' ? [ADF + ' 10조', { paras: [2], items: [] }, ADF, true] : [ADF + ' 10조 제2항', null, ADF, true]);
  }
  // 대상 없는 꼴: 출처 줄 앞 표 칸의 다른 법령 조(분산에너지 활성화 특별법 제23조 등)는 후보가 아니다 · 같은 조를 뒤에서 이름과 함께 다시 적으면 그 이름(추측 아님)
  var fcB = CV.findCitations(adBare);
  eq('#314 S 대상 없는 출처 줄의 후보는 그 줄의 조만 · P 이름 이어받기: 제10조는 특별법(이름 없음 추측 아님)',
     [fcB[0].candidates.map(function (x) { return x.key; }), fcB[1].candidates.map(function (x) { return x.key; }), !!(fcB[1].lawInfo && fcB[1].lawInfo.candidates), fcB[3].candidates.map(function (x) { return x.key; })],
     [['18조'], ['10조'], true, ['19조', '20조', '21조', '22조', '23조']]);
  var vB = await CV.verifyCitations({ answer: adBare, chunks: adChunks, callHaiku: adJudge([]) });
  eq('#314 대상 없는 꼴 초록 이름표는 대조한 조 — 제10조는 「…제10조」(제2항 아님)·범위는 다섯 조 · 「법령 이름 없음」 없음',
     [vB.verdicts[1].lawGuess || null, (vB.answer.match(/\[원문 확인됨: [^\]]*제10조\]/) || []).length, vB.answer.indexOf('법령 이름 없음') === -1],
     [null, 1, true]);
  // 옛 판(HEAD 꼴)이었다면: 제18조 출처 줄의 인용문이 다음 절이었다 — 반례 고정(규칙을 걷으면 이 시험이 깨진다)
  ok('#314 S 반례 고정: 출처 줄 표시의 after는 비었다(다음 절을 인용문으로 쓰지 않음)', fc.every(function (c) { return !c.srcLine || c.after === ''; }));

  // 종전 꼴은 그대로 — 제목 줄 정상 꼴(#155-보론5): 「## …제24조 [표시]」 + 빈 줄 + 내용, 굵은 제목 줄 + 바로 아래 내용, 출처 줄인데 뒤 덩어리가 내용이고 낫표 출처가 아님
  var hd1 = CV.findCitations('## 1. 상위법 — 전파법 제24조 [원문 확인됨]\n\n과학기술정보통신부장관은 다음 각 호의 무선국에 대하여 5년의 범위에서 정기검사를 실시하여야 한다고 규정합니다.\n\n## 2. 다음 절');
  var hd2 = CV.findCitations('앞 절 내용입니다. 전파법은 무선국 검사를 둡니다 무선국 검사 무선국 검사.\n\n**전파법 제24조(검사)** [원문 확인됨]\n\n① 과학기술정보통신부장관은 무선국의 준공검사를 실시한다는 내용입니다.');
  eq('#314 종전 꼴: 「## …[표시]」 + 빈 줄 + 내용은 뒤 문단 · 굵은 제목 줄 + 빈 줄 + 내용(낫표 출처 아님)도 뒤 문단',
     [!!hd1[0].srcLine, /정기검사를 실시/.test(hd1[0].after), !!hd2[0].srcLine, /준공검사/.test(hd2[0].after)], [false, true, false, true]);
  // ⓐ 앞에 내용이 없는 출처 줄 뒤가 다음 절이면: 인용문 없음(번호·제목만)으로 — 다음 절과 대조하지 않는다
  var hdA = CV.findCitations('### (1) 개요\n「' + ADF + ' 제18조」 [원문 확인됨: ' + ADF + ' 제18조]\n\n### (2) 다음 절 (제24조)\n과학기술정보통신부장관은 비수도권에 특구를 지정할 수 있습니다.');
  var hdAr = CV.checkCitation(hdA[0], adChunks, []);
  eq('#314 ⓐ 앞 내용 없는 출처 줄 + 다음 절 소제목: after 비움 → noclaim(다음 절과 대조 안 함)', [hdA[0].after, hdAr.status, hdAr.key], ['', 'noclaim', '18조']);
  // R 범위 폭 상한·꼴: 「제1조부터 제30조까지」(폭 30)는 양 끝만, 「제19조부터 제21조까지」는 셋, 「제19조-제23조」(줄표)는 범위 아님, 범위 끝 조는 머리 법령 이름(추측 아님)
  var rg = function (s) { return CV.findCitations(s + ' [원문 확인됨]')[0].lineKeys; };
  eq('#314 R 범위 꼴·상한', [rg('「' + ADF + ' 제1조부터 제30조까지」'), rg('「' + ADF + ' 제19조부터 제21조까지」'), rg('「' + ADF + ' 제19조-제23조」'), rg('「' + ADF + ' 제19조∼제20조」')],
     [['1조', '30조'], ['19조', '20조', '21조'], ['19조', '23조'], ['19조', '20조']]);
  // #314-보론(사내 회신 10-16 · 운영자 결정): 범위 가운데 조는 머리 조가 고른 문서에서만 찾고, 머리를 못 찾았거나 그 문서에 없으면 뺀다(추측 안 함)
  var GJ = '집적정보 통신시설 보호지침(과학기술정보통신부고시)(제2024-1호)(20240101)', OJ = '재난방송 및 민방위경보방송의 실시에 관한 기준(방송통신위원회고시)(제2023-2호)(20230101)';
  var gjChunks = [
    { id: 9101, doc_name: GJ, article_no: '3조(보호조치)', chunk_index: 3, content: '제3조(보호조치) 사업자는 출입통제 등 물리적 보호조치를 하여야 한다.' },
    { id: 9102, doc_name: GJ, article_no: '6조(점검)', chunk_index: 6, content: '제6조(점검) 사업자는 보호조치를 매년 점검하여야 한다.' },
    { id: 9103, doc_name: GJ, article_no: '8조(세부기준)', chunk_index: 8, content: '제8조(세부기준) 제3조부터 제6조까지에 따른 보호조치의 세부 기준은 별표와 같다. 사업자는 별표에 따른 출입통제·전원·소방 설비를 갖추어야 한다.' },
    { id: 9104, doc_name: OJ, article_no: '4조(재난방송의 실시)', chunk_index: 4, content: '제4조(재난방송의 실시) 방송사업자는 재난이 발생하면 재난방송을 실시하여야 한다.' },
  ];
  var gjAns = '세부 기준은 다음과 같습니다.\n\n> "제3조부터 제6조까지에 따른 보호조치의 세부 기준은 별표와 같고, 사업자는 별표에 따른 출입통제·전원·소방 설비를 갖추어야 한다." (집적정보 통신시설 보호지침 제8조) [원문 확인됨]';
  var gjR = CV.checkCitation(CV.findCitations(gjAns)[0], gjChunks, []);
  eq('#314-보론 사내 실물 꼴: 따옴표 속 「제3조부터 제6조까지」의 가운데 제4조를 다른 고시(재난방송 기준) 제4조로 추측하지 않는다 — 다중 원문은 지침 제3·6·8조',
     [(gjR.multi || []).map(function (m) { return CV.docFamily(m.doc) + ' ' + m.key; }), (gjR.text || '').indexOf('재난방송') === -1],
     [['집적정보 통신시설 보호지침 3조', '집적정보 통신시설 보호지침 6조', '집적정보 통신시설 보호지침 8조'], true]);
  var noHead = adChunks.filter(function (c) { return !/^19조/.test(c.article_no); });
  var nhR = CV.checkCitation(CV.findCitations('- 특례 다섯 가지를 정한다는 내용입니다 길게 적은 내용입니다.\n\n「' + ADF + ' 제19조~제23조」 [원문 확인됨: ' + ADF + ' 제19조~제23조]\n\n### 다음 절')[0], noHead, []);
  eq('#314-보론 범위 머리(제19조)가 자료에 없으면 가운데 제20~22조는 빼고 끝(제23조)만', [nhR.status, nhR.key, nhR.multi || null, /제20조/.test(nhR.text || '')], ['ok', '23조', null, false]);
  var noMid = adChunks.filter(function (c) { return !/^21조/.test(c.article_no); });
  var nmR = CV.checkCitation(CV.findCitations('- 특례 다섯 가지를 정한다는 내용입니다 길게 적은 내용입니다.\n\n「' + ADF + ' 제19조~제23조」 [원문 확인됨: ' + ADF + ' 제19조~제23조]\n\n### 다음 절')[0], noMid, []);
  eq('#314-보론 가운데 조(제21조)가 머리 문서에 없으면 그 조만 빠진다(원문 없음으로 세지 않음)', [nmR.status, (nmR.multi || []).map(function (m) { return m.key; })], ['ok', ['19조', '20조', '22조', '23조']]);
  var rgEnd = CV.parseSegment('「' + ADF + ' 제19조~제23조」 ').mentions[1];
  ok('#314 R 범위 끝 조(제23조)는 범위 머리의 법령 이름', !!(rgEnd.lawInfo && rgEnd.lawInfo.candidates && !rgEnd.lawInfo.weak));
  // P 반례: 표시 앞 출처가 항까지 적었거나(「…제10조제2항」), 앞 언급 없이 항이 표시 안에만 있으면 종전대로 그 항
  var p1 = CV.findCitations('일괄처리를 받은 사업자등은 신고를 한 것으로 봅니다(제10조제2항). 「' + ADF + ' 제10조제2항」 [원문 확인됨]')[0];
  var p2 = CV.findCitations('사업자등은 구축장소 등을 과학기술정보통신부장관에게 신고해야 합니다. 「' + ADF + ' 제10조」 [원문 확인됨: ' + ADF + ' 제10조제1항]')[0];
  eq('#314 P 반례: 출처가 항까지면·앞 언급이 없으면 wholeRef 없음', [p1.wholeRef || null, p2.wholeRef || null, CV.checkCitation(p2, adChunks, []).paras], [null, null, [1]]);
  var pw = CV.parseSegment('「이동통신용 무선설비 예비전원설비 설치 가이드라인」 제5조는 전파법 제5조와 달리 ').mentions[0].lawInfo;
  ok('#314 P 이름 이어받기는 앞 언급에 이름이 아예 없을 때만 — 못 맞춘 약한 이름(…가이드라인)을 뒤의 다른 법령(전파법)으로 덮지 않는다', !!(pw && pw.weak && /가이드라인/.test(pw.text)), pw);

  // ── #315(2026-10-16 Fable 판정 D1~D7): 이름 맞추기의 「하나뿐」을 DB 문서명 전체로도 센다(V8) — 우주는 실DB 법령 문서군 이름에서 고른 것 ──
  var UJ = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'cite_law_universe.json'), 'utf8'));
  var UNIV_T = UJ.families;   // 실DB 법령·고시 문서군 277(10-16) + 종류 괄호(verifyCitations가 문서명에서 만드는 것과 같이)
  UNIV_T.typeIndex = new Map(Object.keys(UJ.types).map(function (f) { return [f, new Set(UJ.types[f])]; }));
  var fu = function (list, univ) { var a = list.slice(); if (univ) a.universe = univ; return a; };
  var rl = function (name, ctx, univ) { return CV.resolveLaw(CV.lawNameBefore(name + ' '), fu(ctx, univ)); };
  var CONV = '정보통신 진흥 및 융합 활성화 등에 관한 특별법', AIDC = '인공지능 데이터센터 산업 진흥에 관한 특별법', MANG = '정보통신망 이용촉진 및 정보보호 등에 관한 법률';
  var aidcForms = ['인공지능 데이터센터 특별법', 'AI 데이터센터 특별법', 'AIDC 특별법', '데이터센터 특별법', AIDC];
  eq('#315 AIDC 다섯 꼴(자료엔 정보통신융합법뿐) — 목록 없으면 꼬리 「특별법」으로 융합법에 붙지 않고(null), 목록 있으면 DB 읽기로 AIDC 특별법(자료 밖 → 원문 없음 → ⓒ)',
     [aidcForms.map(function (n) { return rl(n, [CONV]); }), aidcForms.map(function (n) { return rl(n, [CONV], UNIV_T); })],
     [[null, null, null, null, null], [AIDC, AIDC, AIDC, AIDC, AIDC]]);
  eq('#315 「위치정보의 보호 및 이용 등에 관한 법률」(7낱말, 자료엔 정보통신망법뿐) — 목록 있으면 창 12낱말 DB 읽기로 위치정보법, 목록 없으면 종전(낱말 순서로 망법 — fail-open의 대가, §9-3 2)',
     [rl('위치정보의 보호 및 이용 등에 관한 법률', [MANG], UNIV_T), rl('위치정보의 보호 및 이용 등에 관한 법률', [MANG])], ['위치정보의 보호 및 이용 등에 관한 법률', MANG]);
  eq('#315 D3 한 낱말 꼬리 — 「지능정보화 기본법」·「국가정보화 기본법」(DB 밖) 대 방송통신발전 기본법, 「개인정보 보호법」·「청소년 보호법」 대 통신비밀보호법, 「단말장치 기술기준」 대 항행안전 기술기준',
     [rl('지능정보화 기본법', ['방송통신발전 기본법']), rl('지능정보화 기본법', ['방송통신발전 기본법'], UNIV_T), rl('국가정보화 기본법', ['방송통신발전 기본법'], UNIV_T),
      rl('개인정보 보호법', ['통신비밀보호법']), rl('개인정보 보호법', ['통신비밀보호법'], UNIV_T), rl('청소년 보호법', ['통신비밀보호법'], UNIV_T),
      rl('단말장치 기술기준', ['항행안전무선시설의 설치 및 기술기준']), rl('방송통신설비 기술기준', ['항행안전무선시설의 설치 및 기술기준'], UNIV_T)],
     [null, '지능정보화 기본법', null, null, '개인정보 보호법', null, null, null]);
  eq('#315 V8 좁은 꼬리 — 「응급의료에 관한 법률」이 「관한 법률」 끝 일치로 정보통신망법에 붙지 않는다(목록 없이도)',
     [rl('응급의료에 관한 법률', [MANG]), rl('응급의료에 관한 법률', [MANG], UNIV_T)], [null, null]);
  // 그대로 둘 것(§6·§9-3 3): 이름 앞 산문·줄인 이름·맨 「기본법」(줄임말이 자료 안 유일 법령을 맞히는 실제 꼴)·6낱말 넘는 고시명(자료 안)
  var keepCases = [['실제 판례에서도 전기통신사업법', ['전기통신사업법', '전파법'], '전기통신사업법'], ['업무처리규정', ['방송통신사업 금지행위 등에 대한 업무처리규정', '전기통신사업법'], '방송통신사업 금지행위 등에 대한 업무처리규정'],
    ['이제 종료는 오직 사업법', ['전기통신사업법', '전파법'], '전기통신사업법'], ['(기본법', ['인공지능 발전과 신뢰 기반 조성 등에 관한 기본법'], '인공지능 발전과 신뢰 기반 조성 등에 관한 기본법'],
    ['관련 전기통신사업법', ['전기통신사업법'], '전기통신사업법'], ['경제적 이익 등 제공의 부당한 이용자 차별행위에 관한 세부기준', ['경제적 이익 등 제공의 부당한 이용자 차별행위에 관한 세부기준', '전기통신사업법'], '경제적 이익 등 제공의 부당한 이용자 차별행위에 관한 세부기준'],
    ['통신시설 등급 지정·관리 기준', ['주요통신사업자의 통신시설 등급 지정 및 관리 기준'], '주요통신사업자의 통신시설 등급 지정 및 관리 기준']];
  eq('#315 그대로 둘 꼴 7개 — 목록 없음·있음 모두 종전과 같은 문서', keepCases.map(function (k) { return [rl(k[0], k[1]), rl(k[0], k[1], UNIV_T)]; }), keepCases.map(function (k) { return [k[2], k[2]]; }));
  eq('#315 D4 약칭 — 「AI 기본법」(자료엔 방송통신발전 기본법) → DB 읽기로 AI 기본법 · 약칭 열쇠와 같은 글자는 약칭으로만: 「사업법」이 정보통신공사업법에, 「망법」이 재난안전통신망법에 안 붙음',
     [rl('AI 기본법', ['방송통신발전 기본법']), rl('AI 기본법', ['방송통신발전 기본법'], UNIV_T), rl('사업법', ['정보통신공사업법', '전파법']), rl('망법', ['재난안전통신망법']),
      CV.familyMatches('전기통신사업법 시행령', '사업법 시행령'), CV.familyMatches('정보통신공사업법 시행령', '사업법 시행령'), CV.familyMatches('방송통신발전 기본법', '방송통신발전기본법')],
     [null, '인공지능 발전과 신뢰 기반 조성 등에 관한 기본법', null, null, true, false, true]);
  // V7 모호 거부: 자료 안 결과(「…검사 업무 처리 규정」 끝 일치)보다 긴 읽기가 DB 문서 둘에 걸리는데 그중에 자료 안 결과가 없으면 짧은 꼬리를 믿지 않는다
  var v7U = UNIV_T.concat(['해상 위성 검사 업무 처리 규정', '항공 위성 검사 업무 처리 규정']);
  eq('#315 V7 모호 거부 — 목록 있으면 null, 목록 없으면 종전(끝 일치)', [rl('위성 검사 업무 처리 규정', ['무선국 검사 업무 처리 규정'], v7U), rl('위성 검사 업무 처리 규정', ['무선국 검사 업무 처리 규정'])],
     [null, '무선국 검사 업무 처리 규정']);
  // D2 (가): DB 읽기의 낱말 순서는 문서명 끝이 후보 끝 낱말과 같을 때만 — ⓒ의 이름 맞추기(목록 자체가 DB 문서명, isUniverse)도 같다
  var dbU = UNIV_T.slice(); dbU.isUniverse = true;
  var dbPlain = UNIV_T.slice();
  eq('#315 D2 (가) — 「전파감시 업무에 관한 규정」(DB 밖)이 「위성전파감시 업무에 관한 지침」에, 「이용자 보호에 관한 고시」가 클라우드컴퓨팅법에 붙지 않는다(DB 읽기·ⓒ), 표시 없는 낱말 순서(자료 안)는 종전대로',
     [rl('전파감시 업무에 관한 규정', ['전파법'], UNIV_T), CV.resolveLaw(CV.lawNameBefore('전파감시 업무에 관한 규정 '), dbU, true), CV.resolveLaw(CV.lawNameBefore('이용자 보호에 관한 고시 '), dbU, true),
      CV.resolveLaw(CV.lawNameBefore('전파감시 업무에 관한 규정 '), dbPlain, true)],
     [null, null, null, '위성전파감시 업무에 관한 지침']);
  // D2 (나): 「약관의 규제에 관한 법률 제3조 … 동법 시행령 제2조」 — 「관한 법률」 끝 일치로 정보통신망법 시행령에 붙던 사슬
  var chainF = [MANG, MANG + ' 시행령'];
  eq('#315 D2 (나) 「동법 시행령」 사슬 — 앞 이름(약관법)이 자료에 없으면 망법 시행령에 붙지 않는다(목록 없음·있음)',
     [CV.lawScope({ subord: '시행령' }, CV.lawNameBefore('약관의 규제에 관한 법률 '), fu(chainF)), CV.lawScope({ subord: '시행령' }, CV.lawNameBefore('약관의 규제에 관한 법률 '), fu(chainF, UNIV_T))], [[], []]);
  // 별표 가지도 universe(D1 ②): 「위치정보의 보호 및 이용 등에 관한 법률 별표 1」 — 자료엔 망법 별표 1뿐
  var anC = { kind: 'annex', annexType: '별표', annex: '1', lawInfo: CV.lawNameBefore('위치정보의 보호 및 이용 등에 관한 법률 '), ctxLaw: null };
  var anChunks = [{ id: 1, doc_name: MANG + '(법률)(제20000호)(20250101)', article_no: '별표 1(과태료의 부과기준)', chunk_index: 900, content: '과태료의 부과기준' }];
  eq('#315 별표 꼴 — 목록 있으면 위치정보법 별표 1(자료에 없음 → 원문 없음), 목록 없으면 종전(망법 별표 1과 맞음)',
     [CV.checkCitation(anC, anChunks, [], { universe: UNIV_T }).status, CV.checkCitation(anC, anChunks, [], { universe: UNIV_T }).lawDoc, CV.checkCitation(anC, anChunks, []).status],
     ['missing', '위치정보의 보호 및 이용 등에 관한 법률', 'ok']);

  // verifyCitations 끝까지: AIDC 원 사례(자료 = 정보통신융합법 제19조 한 조각, 답 = AIDC 특별법 제19조를 원문대로 옮김) · fail-open · nameHow
  var C19 = '정보통신 진흥 및 융합 활성화 등에 관한 특별법(법률)(제19990호)(20240101)', A19 = '인공지능 데이터센터 산업 진흥에 관한 특별법(법률)(제21759호)(20270310)';
  var convChunk = [{ id: 7001, doc_name: C19, article_no: '19조(임시허가)', chunk_index: 30, content: '제19조(임시허가) ① 과학기술정보통신부장관은 신규 정보통신융합등 기술·서비스의 시장 출시를 위하여 임시허가를 할 수 있다.' }];
  var aidc19 = '제19조(「분산에너지 활성화 특별법」에 관한 특례) ① 다음 각 호에 해당하는 경우에는 비수도권에 소재한 인공지능 데이터센터 시설의 구축ㆍ운영 사업에 대하여 전력계통영향평가의 실시대상 사업에 해당하지 아니하는 것으로 본다.';
  var e2eFetch = function (fam, key) { return Promise.resolve(fam === AIDC && key === '19조' ? [{ id: 8001, doc_name: A19, article_no: '19조(「분산에너지 활성화 특별법」에 관한 특례)', chunk_index: 23, content: aidc19, status: 'pending' }] : []); };
  var e2eNames = UNIV_T.map(function (f) { return f + '(법률)(제1호)(20250101)'; });
  var e2eAns = function (f) { return '데이터센터 관련 특례는 다음과 같습니다.\n\n' + f + ' 제19조는 "다음 각 호에 해당하는 경우에는 비수도권에 소재한 인공지능 데이터센터 시설의 구축ㆍ운영 사업에 대하여 전력계통영향평가의 실시대상 사업에 해당하지 아니하는 것으로 본다"고 정합니다 [원문 확인됨: ' + f + ' 제19조]\n'; };
  var okJudge = function (sys, user) { return Promise.resolve(JSON.stringify((user.match(/### 항목 \d+/g) || []).map(function (_, i) { return { id: i + 1, verdict: '일치', reason: 'x' }; }))); };
  var e2eRows = [];
  for (var ef of aidcForms) {
    var ev = await CV.verifyCitations({ answer: e2eAns(ef), chunks: convChunk, callHaiku: okJudge, fetchLawArticle: e2eFetch, listLawDocs: function () { return Promise.resolve(e2eNames); } });
    e2eRows.push([ev.verdicts[0].status, CV.docFamily(ev.verdicts[0].doc || ''), ev.verdicts[0].srcFetched || null, ev.answer.indexOf('[원문 확인됨(검색 자료 밖 조문과 대조)') !== -1]);
  }
  eq('#315 e2e AIDC 다섯 꼴 — 모두 AIDC 특별법 제19조(DB에서 받아 대조, 초록 「검색 자료 밖 조문과 대조」) · 융합법 제19조와 대조하지 않는다', e2eRows,
     aidcForms.map(function () { return ['ok', AIDC, 'db', true]; }));
  var foRej = await CV.verifyCitations({ answer: e2eAns('AIDC 특별법'), chunks: convChunk, callHaiku: okJudge, fetchLawArticle: e2eFetch, listLawDocs: function () { return Promise.reject(new Error('rpc down')); } });
  var foSlow = await CV.verifyCitations({ answer: e2eAns('AIDC 특별법'), chunks: convChunk, callHaiku: okJudge, fetchLawArticle: e2eFetch, lawDocsWaitMs: 20, listLawDocs: function () { return new Promise(function () {}); } });
  var foNone = await CV.verifyCitations({ answer: e2eAns('AIDC 특별법'), chunks: convChunk, callHaiku: okJudge });
  eq('#315 fail-open — 목록 RPC 거부·상한 초과(20ms)면 목록 없이 종전 동작(원문 없음, ⓒ error) + nameHow nolist · 목록 인자 없으면 nolist(ⓒ 안 함)',
     [[foRej.verdicts[0].status, foRej.verdicts[0].srcFetched || null, foRej.verdicts[0].nameHow], [foSlow.verdicts[0].status, foSlow.verdicts[0].srcFetched || null, foSlow.verdicts[0].nameHow], [foNone.verdicts[0].status, foNone.verdicts[0].nameHow]],
     [['missing', 'error', 'nolist'], ['missing', 'error', 'nolist'], ['missing', 'nolist']]);
  var hw = async function (ans, chunks) { var v = await CV.verifyCitations({ answer: ans, chunks: chunks, callHaiku: okJudge, listLawDocs: function () { return Promise.resolve(e2eNames); } }); return v.verdicts.map(function (x) { return x.nameHow; }); };
  var hwChunks = [{ id: 7101, doc_name: '전기통신사업법(법률)(제20000호)(20250101)', article_no: '19조(사업의 폐업)', chunk_index: 1, content: '제19조(사업의 폐업) ① 기간통신사업자는 사업을 폐업하려면 이용자에게 60일 전까지 알려야 한다.' }];
  eq('#315 D6 nameHow — 이름 그대로 exact · 약칭 alias · 이어받기 inherit · DB 읽기 db',
     [await hw('전기통신사업법 제19조는 기간통신사업자가 폐업하려면 이용자에게 60일 전까지 알려야 한다고 정합니다 [원문 확인됨: 전기통신사업법 제19조]', hwChunks),
      await hw('사업법 제19조는 기간통신사업자가 폐업하려면 이용자에게 60일 전까지 알려야 한다고 정합니다 [원문 확인됨: 사업법 제19조]', hwChunks),
      await hw('제19조는 기간통신사업자가 폐업하려면 이용자에게 60일 전까지 알려야 한다고 정합니다 [원문 확인됨: 제19조]', hwChunks),
      await hw(e2eAns('AIDC 특별법'), convChunk)],
     [['exact'], ['alias'], ['inherit'], ['db']]);

  // ── #315-보론2 H-1(2026-10-16 Fable 재검토 18-2 §3 H-1 — 운영 회귀 핫픽스): 지시어(이·동·같은·해당·위·본·당해·그) + 한 낱말 법령 종류 꼬리는 이어받기 ──
  // #315 뒤 「동 특별법」·「이 보호법」은 D3 꼬리 거부로 원문 없음, 「이 기본법 제7조」는 DB 읽기 낱말 순서가 한 글자 「이」를 「이용촉진」에서 찾아 데이터산업법 제7조와 ⓒ 대조했다
  var AIB = '인공지능 발전과 신뢰 기반 조성 등에 관한 기본법', DAT = '데이터 산업진흥 및 이용촉진에 관한 기본법', PIP = '개인정보 보호법';
  var hch = function (id, fam, no, content) { return { id: id, doc_name: fam + '(법률)(제1호)(20250101)', article_no: no, chunk_index: id, content: content }; };
  var h1Adf = [hch(9101, ADF, '3조(다른 법률과의 관계)', '제3조(다른 법률과의 관계) 인공지능 데이터센터에 관하여는 다른 법률에 우선하여 이 법을 적용한다.'),
    hch(9102, ADF, '10조(인허가의 일괄처리)', '제10조(인허가의 일괄처리) ① 사업자등은 인공지능 데이터센터 시설을 구축하려는 경우 관계 행정기관의 장과 협의하여 인허가를 일괄처리 받을 수 있다.')];
  var h1Aib = [hch(9103, AIB, '2조(정의)', '제2조(정의) 이 법에서 사용하는 용어의 뜻은 다음과 같다.'),
    hch(9104, AIB, '7조(인공지능 기본계획의 수립)', '제7조(인공지능 기본계획의 수립) ① 과학기술정보통신부장관은 3년마다 인공지능 기본계획을 수립하여야 한다.')];
  var h1Pip = [hch(9105, PIP, '3조(개인정보 보호 원칙)', '제3조(개인정보 보호 원칙) ① 개인정보처리자는 개인정보의 처리 목적을 명확하게 하여야 한다.'),
    hch(9106, PIP, '10조(개인정보 보호위원회의 구성)', '제10조(개인정보 보호위원회의 구성) ① 보호위원회는 위원장 1명, 부위원장 1명을 포함한 9명의 위원으로 구성한다.')];
  var h1Jul = [hch(9107, '전파법', '9조(주파수할당의 신청)', '제9조(주파수할당의 신청) ① 주파수할당을 받으려는 자는 과학기술정보통신부장관에게 신청하여야 한다.')];
  var h1Biz = [hch(9108, '전기통신사업법', '19조(사업의 폐업)', '제19조(사업의 폐업) ① 기간통신사업자는 사업을 폐업하려면 이용자에게 60일 전까지 알려야 한다.')];
  // ⓒ 받기 모의 — 데이터산업법 제7조(#315 뒤 「이 기본법 제7조」가 받아 대조하던 것)·전파법 제9조(자료 밖 「이 전파법 제9조」)
  var h1Fetch = function (fam, key) {
    if (fam === DAT && key === '7조') return Promise.resolve([{ id: 9201, doc_name: DAT + '(법률)(제1호)(20250101)', article_no: '7조(데이터 산업 진흥 기본계획)', chunk_index: 1, content: '제7조(데이터 산업 진흥 기본계획) ① 정부는 데이터 산업 진흥을 위하여 기본계획을 수립하여야 한다.', status: 'current' }]);
    if (fam === '전파법' && key === '9조') return Promise.resolve([Object.assign({ status: 'current' }, h1Jul[0])]);
    return Promise.resolve([]);
  };
  var h1v = async function (ans, chunks, names) {
    var v = await CV.verifyCitations({ answer: ans, chunks: chunks, callHaiku: okJudge, fetchLawArticle: h1Fetch, listLawDocs: function () { return Promise.resolve(names || e2eNames); } });
    var r = v.verdicts[0] || {};
    return [r.status, CV.docFamily(r.doc || ''), r.nameHow || null, r.srcFetched || null];
  };
  var q10 = '"사업자등은 인공지능 데이터센터 시설을 구축하려는 경우 관계 행정기관의 장과 협의하여 인허가를 일괄처리 받을 수 있다"고 정합니다';
  var q7 = '"과학기술정보통신부장관은 3년마다 인공지능 기본계획을 수립하여야 한다"고 정합니다';
  var qp = '"보호위원회는 위원장 1명, 부위원장 1명을 포함한 9명의 위원으로 구성한다"고 정합니다';
  var adfIntro = ADF + ' 제3조는 다른 법률에 우선하여 이 법을 적용한다고 정합니다.\n\n', aibIntro = AIB + ' 제2조는 용어의 뜻을 정합니다.\n\n', pipIntro = PIP + ' 제3조는 처리 목적을 명확하게 하도록 정합니다.\n\n';
  eq('#315-보론2 H-1 — 「동 특별법 제10조」 ADF · 「이 기본법 제7조」 AI 기본법(데이터산업법 제7조 ⓒ 아님) · 「이 보호법」·「동 보호법 제10조」 개인정보 보호법 · 「같은 기본법」 · 「이 법 제10조」 그대로 inherit',
     [await h1v(adfIntro + '동 특별법 제10조는 ' + q10 + ' [원문 확인됨: 동 특별법 제10조]\n', h1Adf),
      await h1v(aibIntro + '이 기본법 제7조는 ' + q7 + ' [원문 확인됨: 이 기본법 제7조]\n', h1Aib),
      await h1v(pipIntro + '이 보호법 제10조는 ' + qp + ' [원문 확인됨: 이 보호법 제10조]\n', h1Pip),
      await h1v(pipIntro + '동 보호법 제10조는 ' + qp + ' [원문 확인됨: 동 보호법 제10조]\n', h1Pip),
      await h1v(aibIntro + '같은 기본법 제7조는 ' + q7 + ' [원문 확인됨: 같은 기본법 제7조]\n', h1Aib),
      await h1v(adfIntro + '이 법 제10조는 ' + q10 + ' [원문 확인됨: 이 법 제10조]\n', h1Adf)],
     [['ok', ADF, 'inherit', null], ['ok', AIB, 'inherit', null], ['ok', PIP, 'inherit', null], ['ok', PIP, 'inherit', null], ['ok', AIB, 'inherit', null], ['ok', ADF, 'inherit', null]]);
  // 앞에 이름 없는 「이 특별법 제10조」 — 「데이터」에 든 「이」로 ADF에 붙지 않는다(이어받을 특별법이 없으면 원문 없음; 인용문 낱말이 그 조문에 있으면 #286 낱말 근거 고르기는 ④와 같이 탄다)
  // 「이 전파법 제9조」(앞에 전파법 없음, 사내 확인 ㄱ) — 지시어 뒤가 문서군 이름 그대로면 이름이 먼저: 자료 안이면 그 조문, 자료 밖이면 이름 적은 참조로 ⓒ
  eq('#315-보론2 H-1 — 앞 이름 없는 「이 특별법 제10조」 원문 없음 · 「이 전파법 제9조」 자료 안 exact · 자료 밖이면 ⓒ로 전파법 제9조',
     [await h1v('일괄처리 특례를 봅니다.\n\n이 특별법 제10조는 관련 절차를 따로 둔다고 정합니다 [원문 확인됨: 이 특별법 제10조]\n', h1Adf),
      await h1v('주파수할당 신청을 봅니다.\n\n이 전파법 제9조는 "주파수할당을 받으려는 자는 과학기술정보통신부장관에게 신청하여야 한다"고 정합니다 [원문 확인됨: 이 전파법 제9조]\n', h1Jul),
      await h1v('주파수할당 신청을 봅니다.\n\n이 전파법 제9조는 "주파수할당을 받으려는 자는 과학기술정보통신부장관에게 신청하여야 한다"고 정합니다 [원문 확인됨: 이 전파법 제9조]\n', h1Biz)],
     [['missing', '', 'inherit', null], ['ok', '전파법', 'exact', null], ['ok', '전파법', 'exact', 'db']]);
  var aibL = fu([AIB], UNIV_T);
  eq('#315-보론2 H-1 — lawNameBefore: 지시어 + 종류 꼬리는 suffix 이어받기(「이 법」·「동 법률」은 법 단계, 「동 시행령」은 subord 그대로) · resolveLaw(「이 기본법」, [AI 기본법], 우주) null',
     [CV.lawNameBefore('동 특별법 '), CV.lawNameBefore('해당 보호법 '), CV.lawNameBefore('이 법 '), CV.lawNameBefore('동 법률 '), CV.lawNameBefore('동 시행령 '), CV.resolveLaw(CV.lawNameBefore('이 기본법 '), aibL)],
     [{ inherit: true, suffix: '특별법', text: '동 특별법', exact: '특별법' }, { inherit: true, suffix: '보호법', text: '해당 보호법', exact: '보호법' }, { inherit: true, level: '법' }, { inherit: true, level: '법' }, { subord: '시행령' }, null]);
  // 2글자 미만 낱말은 낱말 순서 맞추기(약한 이름·③단계·V7)에 넣지 않는다 — 「이 안내서」(사내 확인 ㄴ)·「및 절차」가 「이용」·「및」 한 글자로 맞던 것
  var guideF = ['무선국 이용 안내서', '전파법'], procF = ['기간통신사업의 양수ㆍ합병 인가 등의 심사기준 및 절차', '전기통신사업법'];
  eq('#315-보론2 H-1 — 약한 이름 「이 안내서」·「및 절차」는 한 글자 낱말로 맞추지 않음(남는 낱말 1개) · 두 글자 이상 낱말이 둘이면 그대로(「이용 안내서」·「심사기준 및 절차」)',
     [CV.resolveLaw(CV.lawNameBefore('이 안내서 '), guideF), CV.resolveLaw(CV.lawNameBefore('및 절차 '), procF),
      CV.resolveLaw(CV.lawNameBefore('이용 안내서 '), guideF), CV.resolveLaw(CV.lawNameBefore('심사기준 및 절차 '), procF)],
     [null, null, '무선국 이용 안내서', procF[0]]);
  // 빈 목록(RPC가 빈 결과) = 목록 없음(18-2 사내 제안 6) — nameHow nolist, ⓒ는 대상 문서 없음
  var ev0 = await CV.verifyCitations({ answer: e2eAns('AIDC 특별법'), chunks: convChunk, callHaiku: okJudge, fetchLawArticle: e2eFetch, listLawDocs: function () { return Promise.resolve([]); } });
  eq('#315-보론2 — 빈 문서명 목록이면 nameHow nolist(종전 none·reject) · 목록 없을 때처럼 원문 없음',
     [ev0.verdicts[0].status, ev0.verdicts[0].nameHow], ['missing', 'nolist']);

  // ── #315-보론3(2026-10-16 사내 이식 재연 — 사내 Fable 재검토 창 판정 ② + 외부 반례로 좁힘): 지시어 + 문서 종류 낱말(가이드라인·안내서·해설서·매뉴얼·지침서·편람)도
  // H-1 ⓐ 이어받기. a353523에선 nameWords가 한 글자 「동」(⊂ 「이동통신용」) 우연을 막아 「동 가이드라인 제3조」가 이어받을 법령(전파법 제3조)으로 떨어졌다(사내 실물 2표시).
  // 아무 낱말이나 이어받기로 만들지 않는다 — 외부 저장 답 ada27dc3의 「이 경우 제104조제5항」(표시 대상)이 원문 없음이 된다
  var GDL = '이동통신용 무선설비 예비전원설비 설치 가이드라인';
  var gdlC = [hch(9301, GDL, '2조(적용범위)', '제2조(적용범위) 이 가이드라인은 이동통신용 기지국의 예비전원설비에 적용한다.'),
    hch(9302, GDL, '3조(설치 기준)', '제3조(설치 기준) ① 기지국 예비전원설비는 다음 각 호의 요건을 갖추어야 한다.\n1. 상용전원 차단 시 자동으로 전환될 것\n2. 정기적으로 성능을 점검할 것'),
    hch(9303, '전파법', '24조(검사)', '제24조(검사) ① 과학기술정보통신부장관은 무선국의 준공검사를 실시하여야 한다.')];
  var gq = function (ans) { return h1v(ans, gdlC); };
  eq('#315-보론3 「동·이 가이드라인 제3조」 — A 앞 낫표 이름 → G · B 사이에 전파법 → 전파법이 아니라 G · C 앞에 가이드라인 이름 없음 → 원문 없음 · D 「이 가이드라인」 → G',
     [await gq('「' + GDL + '」 제2조는 적용범위를 정합니다. 동 가이드라인 제3조에 따라 예비전원설비를 설치합니다. [원문 확인됨: 동 가이드라인 제3조]\n'),
      await gq('전파법 제24조에 따라 검사를 받으며, 「' + GDL + '」에 따라 예비전원을 둡니다. 동 가이드라인 제3조에 따라 설치합니다. [원문 확인됨: 동 가이드라인 제3조]\n'),
      await gq('전파법 제24조에 따라 검사를 받습니다. 동 가이드라인 제3조에 따라 설치합니다. [원문 확인됨: 동 가이드라인 제3조]\n'),
      await gq('「' + GDL + '」 제2조는 적용범위를 정합니다. 이 가이드라인 제3조에 따라 설치합니다. [원문 확인됨: 이 가이드라인 제3조]\n')],
     [['ok', GDL, 'inherit', null], ['ok', GDL, 'inherit', null], ['missing', '', 'inherit', null], ['ok', GDL, 'inherit', null]]);
  var biz104 = [hch(9304, '전기통신사업법', '32조의14(금지행위)', '제32조의14(금지행위) ① 전기통신사업자는 이용자의 이익을 해치는 행위를 하여서는 아니 된다.'),
    hch(9305, '전기통신사업법', '104조(과태료)', '제104조(과태료) ⑤ 다음 각 호의 어느 하나에 해당하는 자에게는 1천만원 이하의 과태료를 부과한다.')];
  eq('#315-보론3 — 산문 「이 경우 제104조제5항」·「해당 시설자가」는 종전 약한 이름(앞 법령 이어받기) 그대로 · 「이 경우 제104조제5항」 표시는 앞 전기통신사업법과 대조',
     [!!CV.lawNameBefore('이 경우 ').weak, !!CV.lawNameBefore('해당 시설자가 ').weak, !!CV.lawNameBefore('이 경우 ').inherit,
      await h1v('전기통신사업법 제32조의14는 이용자 이익 저해 행위를 금지합니다. 이 경우 제104조제5항에 따른 1천만원 이하 과태료 대상이 될 수 있습니다. [원문 확인됨: 제104조제5항]\n', biz104)],
     [true, true, false, ['ok', '전기통신사업법', 'inherit', null]]);
  // 지시어 뒤 낱말이 약칭 열쇠면(「동 사업법 제5조」) 약칭이 먼저 — 이름 그대로 > 약칭 > 이어받기(#315-보론3, 운영자 지시). a353523은 「사업법」을 꼬리로 이어받아
  // 앞 이름 중 끝이 「사업법」인 정보통신공사업법에 붙였다(#315 D4 ③ 「약칭 열쇠와 같은 글자는 약칭으로만」과 어긋남)
  var sabC = [hch(9311, '정보통신공사업법', '3조(공사의 제한)', '제3조(공사의 제한) 정보통신공사는 공사업자가 아니면 도급받거나 시공할 수 없다.'),
    hch(9312, '정보통신공사업법', '5조(기술기준의 준수)', '제5조(기술기준의 준수) 공사업자는 기술기준에 적합하게 설계하고 시공하여야 한다.'),
    hch(9313, '전기통신사업법', '19조(사업의 폐업)', '제19조(사업의 폐업) ① 기간통신사업자는 사업을 폐업하려면 이용자에게 60일 전까지 알려야 한다.'),
    hch(9314, '전기통신사업법', '5조(전기통신사업의 구분)', '제5조(전기통신사업의 구분) ① 전기통신사업은 기간통신사업 및 부가통신사업으로 구분한다.')];
  var sabQ = '"전기통신사업은 기간통신사업 및 부가통신사업으로 구분한다"고 정합니다';
  eq('#315-보론3 「동 사업법 제5조」 — 앞 이름이 전기통신사업법·정보통신공사업법(가까운 것)이어도, 정보통신공사업법뿐이어도 약칭으로 전기통신사업법(nameHow alias)',
     [await h1v('전기통신사업법 제19조는 폐업 예고를 정합니다. 정보통신공사업법 제3조는 공사 제한을 둡니다.\n\n동 사업법 제5조는 ' + sabQ + ' [원문 확인됨: 동 사업법 제5조]\n', sabC),
      await h1v('정보통신공사업법 제3조는 공사 제한을 둡니다.\n\n동 사업법 제5조는 ' + sabQ + ' [원문 확인됨: 동 사업법 제5조]\n', sabC)],
     [['ok', '전기통신사업법', 'alias', null], ['ok', '전기통신사업법', 'alias', null]]);

  // ── #314 재검토 보완 10건(2026-10-16, local_docs/인용판정기_314_재검토_261016.md §3) ──
  var JUL = '전파법(법률)(제20000호)(20250101)';
  var j24 = { id: 7201, doc_name: JUL, article_no: '24조(검사)', chunk_index: 24, content: '제24조(검사) ① 과학기술정보통신부장관은 무선국의 준공검사를 실시하여야 한다.\n② 과학기술정보통신부장관은 무선국에 대하여 5년의 범위에서 정기검사를 실시하여야 한다.' };
  var intro = '무선국 검사는 준공검사와 정기검사 두 가지가 있고 정기검사는 5년 범위에서 실시합니다.';
  var fcOne = function (t) { return CV.findCitations(t)[0]; };
  // S-b: 낫표 출처 줄 뒤가 조문 글(①)·표·목록이면 낫표 제목 줄 — S 아님, 뒤 문단이 인용문
  var sb1 = fcOne(intro + '\n\n「전파법 제24조」 [원문 확인됨: 전파법 제24조]\n\n① 과학기술정보통신부장관은 무선국의 준공검사를 실시하여야 한다.\n② 정기검사를 5년 범위에서 실시하여야 한다.');
  var sbA1 = fcOne(intro + '\n\n「전파법 제24조」 [원문 확인됨: 전파법 제24조]\n\n제19조는 무선국 개설허가를 다룹니다. 그 밖의 절차는 따로 봅니다.');
  var sbA2 = CV.findCitations(intro + '\n\n「전파법 제24조」 [원문 확인됨: 전파법 제24조]\n\n「전파법 제25조」 [원문 확인됨: 전파법 제25조]\n\n### 다음 절');
  var sbA13 = fcOne('검사 종류별 기한은 아래 표와 같이 정리되며 정기검사는 5년입니다.\n\n「전파법 제24조」 [원문 확인됨: 전파법 제24조]\n\n| 검사 | 기한 |\n|---|---|\n| 정기검사 | 5년 |');
  eq('#314 S-b — 낫표 출처 줄 뒤가 ①조문 글·표면 S 아님(제목 줄, 뒤가 인용문) · 뒤가 산문 「제19조는…」이면 S · 출처 줄 둘이면 첫 줄 S',
     [sb1.srcLine || null, sb1.srcLineSkipped, /준공검사/.test(sb1.after), sbA1.srcLine, sbA2[0].srcLine, sbA13.srcLine || null, sbA13.srcLineSkipped],
     [null, 'content', true, 'quote', 'quote', null, 'content']);
  var sc1 = fcOne('전파법은 무선국 검사에 관하여 준공검사와 정기검사를 두고 있으며 그 내용은 다음과 같이 규정합니다.\n\n「전파법 제24조」 [원문 확인됨: 전파법 제24조]\n\n과학기술정보통신부장관이 준공검사와 정기검사를 한다는 내용이 핵심입니다.');
  eq('#314 S-c — 앞 덩어리 끝 줄이 안내문(「…다음과 같이 규정합니다.」)이면 S 아님', [sc1.srcLine || null, sc1.srcLineSkipped], [null, 'guide']);
  var sf1 = fcOne('### (1) 개요\n「전파법 제24조제2항」 [원문 확인됨: 전파법 제24조제2항]\n\n> **주의**: 정기검사 주기의 세부 기준은 시행령과 고시를 함께 확인해야 하며 참고자료에 원문이 없어 소관 부처 확인이 필요합니다.');
  eq('#314 S-f — 앞 덩어리 없는 출처 줄 뒤가 「> **주의**」면 주의 문단을 인용문으로 쓰지 않는다(번호·제목만 → 회색)',
     [sf1.after, sf1.srcLineSkipped, CV.checkCitation(sf1, [j24], []).status], ['', 'short', 'noclaim']);
  // S-g: 기계 표시가 100% 확인한 인용 문단 바로 뒤 모델의 같은 조 출처 줄 → 중복으로 지움
  var sgAns = '전파법 제24조는 다음과 같이 규정합니다.\n\n① 과학기술정보통신부장관은 무선국의 준공검사를 실시하여야 한다. ② 과학기술정보통신부장관은 무선국에 대하여 5년의 범위에서 정기검사를 실시하여야 한다.\n\n「전파법 제24조」 [원문 확인됨: 전파법 제24조]';
  var sg = await CV.verifyCitations({ answer: sgAns, chunks: [j24], callHaiku: okJudge });
  eq('#314 S-g — 기계 표시 인용 문단 뒤 같은 조 출처 줄은 중복(지움, 회색 「자동 대조 못 함」 없음)',
     [sg.verdicts.map(function (v) { return v.status; }), sg.answer.indexOf('원문 미확인') === -1, (sg.answer.match(/\[원문 확인됨/g) || []).length], [['ok', 'dup'], true, 1]);
  // S-a: 「근거:」·「법적 근거:」 이름표 줄, 괄호 출처 줄 — 뒤가 긴 주의 문단이어도 앞 덩어리가 인용문
  var note = '\n\n> **주의**: 정기검사 주기의 세부 기준은 시행령과 고시를 함께 확인해야 하며 참고자료에 원문이 없어 소관 부처 확인이 필요합니다.';
  var sa = ['근거: 전파법 제24조', '**법적 근거**: 전파법 제24조', '(전파법 제24조)'].map(function (src) { return fcOne(intro + '\n\n' + src + ' [원문 확인됨: 전파법 제24조]' + note); });
  eq('#314 S-a — 이름표 줄·괄호 출처 줄도 S(가지 label·label·paren), 인용문은 앞 덩어리(주의 문단 아님)',
     sa.map(function (c) { return [c.srcLine, /정기검사는 5년/.test(c.claimOverride || ''), /주의/.test(c.claimOverride || '')]; }), [['label', true, false], ['label', true, false], ['paren', true, false]]);
  // S-e: 낫표 안이 「약한 이름 제N조」뿐 → S / 낫표 안이 서술 문장 → 내용
  var seA = fcOne(intro + '\n\n「주파수할당 신청 절차 및 방법 등 세부사항 제9조」 [원문 확인됨: 주파수할당 신청 절차 및 방법 등 세부사항 제9조]' + note);
  var seB = fcOne(intro + '\n\n「사업자는 제24조에 따라 검사를 받아야 한다」 [원문 확인됨: 전파법 제24조]' + note);
  eq('#314 S-e — 낫표 안이 법령 종류 낱말로 안 끝나는 이름 + 제N조뿐이면 S · 「사업자는 제24조에 따라 …」(서술)는 S 아님', [seA.srcLine, seB.srcLine || null], ['quote', null]);
  // P-1·P-3: 표시 안 항 명시 / 앞 언급이 다른 법
  var pp1 = fcOne('일괄처리를 받은 사업자등은 신고를 한 것으로 봅니다(제10조제2항). 「' + ADF + ' 제10조」 [원문 확인됨: ' + ADF + ' 제10조제2항]');
  var pA14 = fcOne('중요 사항 변경도 신고합니다(제10조제3항). 「' + ADF + ' 제10조」 [원문 확인됨: ' + ADF + ' 제10조제2항]');
  var pA4 = fcOne('사업자는 이를 이용자에게 알려야 합니다(전기통신사업법 제10조제2항). 「전파법 제10조」 [원문 확인됨]');
  // P-3″(18-2 재검토 §5): findCitations는 wholeRef를 잠정으로 달고(앞 언급 이름 wholeRefLis·끝 언급 이름 wholeRefLast), 넓힐지는 checkCitation이 문서군으로 가른다
  var a4Chunks = [{ id: 7211, doc_name: '전기통신사업법(법률)(제20000호)(20250101)', article_no: '10조(사업의 신고)', chunk_index: 10, content: '제10조(사업의 신고) ① 사업자는 장관에게 신고하여야 한다.\n② 사업자는 신고 사항을 이용자에게 알려야 한다.' },
    { id: 7212, doc_name: JUL, article_no: '10조(무선국 개설)', chunk_index: 10, content: '제10조(무선국 개설) ① 무선국을 개설하려는 자는 허가를 받아야 한다.\n② 신고로 개설할 수 있는 무선국은 대통령령으로 정한다.' }];
  var pA4r = CV.checkCitation(pA4, a4Chunks, []);
  eq('#314 P-1·P-3 — 표시에 항을 적었으면 넓히지 않음(제2항 유지) · 앞 언급이 다른 법(전기통신사업법 제10조②)이면 「전파법 제10조」로 넓히지 않음(잠정 wholeRef는 달리되 대상은 전기통신사업법 제10조제2항)',
     [pp1.wholeRef || null, CV.checkCitation(pp1, adChunks, []).paras, pA14.wholeRef || null, CV.checkCitation(pA14, adChunks, []).paras, pA4.wholeRef || null, pA4.paras, pA4.lawInfo.text,
      [CV.docFamily(pA4r.doc), pA4r.paras, pA4r.paraWide || null]],
     [null, [2], null, [2], '10조', [2], '전기통신사업법', ['전기통신사업법', [2], null]]);
  // N-1: 이름 덮기는 이름 없음·급 맞는 이어받기만 — 시행령·영·규정 조는 뒤 「전파법 제10조」로 덮지 않는다, 덮지 않아도 뒤 맨 「제11조」는 전파법을 이어받는다(A12)
  var n1 = CV.parseSegment('시행령 제10조는 신고 절차를 정하는데 전파법 제10조와 달리 제11조는 따로 둡니다 ');
  var n2 = CV.parseSegment('영 제10조는 신고 절차를 정하는데 전파법 제10조와 달리 ');
  var n3 = CV.parseSegment('규정 제10조는 신고 절차를 정하는데 전파법 제10조와 달리 ');
  var n4 = CV.parseSegment('이 신고를 한 것으로 봅니다(동법 제10조제2항). 「' + ADF + ' 제10조」 ');
  eq('#314 N-1 — 시행령(subord)·영(시행령급)·규정(종류 낱말) 조는 덮지 않음 · 「동법」(법급) 조는 특별법으로 덮음 · 덮지 않아도 뒤 「제11조」는 전파법 이어받기',
     [n1.mentions[0].lawInfo.subord || null, n2.mentions[0].lawInfo.level, n3.mentions[0].lawInfo.suffix, n4.mentions[0].lawInfo.text, n1.mentions[1].ctxLaw && n1.mentions[1].ctxLaw.text],
     ['시행령', '시행령', '규정', '특별법', '전파법']);
  // P-2: 앞 언급이 낫표 없는 약한 산문 이름이면 뒤 강한 이름으로(자료 안에서 못 맞을 때만), 추측 등급 없이
  var p2a = CV.checkCitation(fcOne('사업자등은 신고해야 하며, 일괄처리를 받은 사업자등은 제10조제2항에 따라 신고를 한 것으로 봅니다. 「' + ADF + ' 제10조」 [원문 확인됨]'), adChunks, []);
  var p2b = CV.checkCitation(fcOne('사업자등은 신고해야 하며, 일괄처리를 받은 사업자등은 제10조제2항에 따라 신고를 한 것으로 봅니다. 「' + ADF + ' 제10조」 [원문 확인됨: 제10조제2항]'), adChunks, []);
  var SBD = '주파수할당 신청 절차 및 방법 등 세부사항(과학기술정보통신부고시)(제2024-1호)(20240101)';
  var p2Chunks = [{ id: 7301, doc_name: SBD, article_no: '9조(신청서)', chunk_index: 9, content: '제9조(신청서) 주파수할당을 받으려는 자는 별지 서식의 신청서를 제출하여야 한다.' },
    { id: 7302, doc_name: JUL, article_no: '9조(전파자원 이용효율의 개선)', chunk_index: 9, content: '제9조(전파자원 이용효율의 개선) 과학기술정보통신부장관은 전파자원의 이용효율을 개선하기 위하여 필요한 조치를 할 수 있다.' }];
  var p2c = CV.checkCitation(fcOne('주파수할당 신청 절차 및 방법 등 세부사항 제9조는 신청서를 별지 서식으로 제출하도록 정하는데, 이는 전파법 제9조와 다릅니다 [원문 확인됨: 제9조]'), p2Chunks, []);
  eq('#314 P-2 — 「…사업자등은 제10조제2항에 따라 … 「특별법 제10조」」: 대상 없는 표시·법령 없는 대상 표시 모두 특별법(추측 없음) · 자료 안에서 맞는 약한 이름(세부사항)은 그대로',
     [[CV.docFamily(p2a.doc || ''), p2a.lawGuess || null], [CV.docFamily(p2b.doc || ''), p2b.lawGuess || null], CV.docFamily(p2c.doc || '')],
     [[ADF, null], [ADF, null], '주파수할당 신청 절차 및 방법 등 세부사항']);
  // 기록 칸: 폭 7↑ 범위(rangeWide), 다중 원문 꼬리 잘림(multiCut)
  var rw = await CV.verifyCitations({ answer: '- 특례 조문을 모두 정리한 내용입니다 길게 적었습니다.\n\n「' + ADF + ' 제1조부터 제30조까지」 [원문 확인됨]\n\n### 다음 절', chunks: adChunks, callHaiku: okJudge });
  var mc = await CV.verifyCitations({ answer: '- 일괄처리와 특례 다섯 가지를 정한다는 내용입니다 길게 적은 내용입니다.\n\n「' + ADF + ' 제18조~제23조」 [원문 확인됨: ' + ADF + ' 제18조~제23조]\n\n### 다음 절', chunks: adChunks, callHaiku: okJudge });
  // 물채우기(18-2 재검토 §4 ①) 뒤로는 여섯 조 합(≈7,600자)이 예산 12,000자 안이라 아무 조도 자르지 않는다(종전: 제18조 2,021자가 조당 2,000자로 잘림 multiCut 1)
  eq('#314 기록 칸 — 「제1조부터 제30조까지」 rangeWide · 여섯 조 다중 원문은 합이 예산 안이라 잘림 없음(물채우기 — 종전 multiCut 1)',
     [rw.verdicts[0].rangeWide || null, mc.verdicts[0].multi && mc.verdicts[0].multi.length, mc.verdicts[0].multiCut || null], [true, 6, null]);

  // ── #314-보론5·#315-보론4(2026-10-16, Fable 재검토 18-2 묶음 보완 — local_docs/인용판정기_18-2_재검토_261016.md §5) ──
  var CL = '일괄처리를 받은 사업자는 관계 법령에 따른 신고를 별도로 하지 않아도 신고를 한 것으로 보아 절차가 끝납니다';
  var art10 = function (fam, id, typ) { return { id: id, doc_name: fam + '(' + (typ || '법률') + ')(제1호)(20250101)', article_no: '10조(신고)', chunk_index: 10,
    content: '제10조(신고) ① 사업자는 대통령령으로 정하는 바에 따라 장관에게 신고하여야 한다.\n② 제1항에 따라 일괄처리를 받은 사업자는 신고를 한 것으로 본다.' }; };
  var wide = function (s, chunks, univ) { var r = CV.checkCitation(fcOne(s), chunks, [], univ ? { universe: UNIV_T } : undefined); return [CV.docFamily(r.doc || ''), r.paras, !!r.paraWide]; };
  var BIZF = '전기통신사업법', DSE = '분산에너지 활성화 특별법';
  // P-3″ 탐침 A 여섯 꼴 — 같은 법(산문 머리말이 한쪽·양쪽에 붙어도)은 조 전체로 넓히고, 다른 법(A4)·같은 꼬리 다른 특별법은 항 그대로. 목록 있음·없음 같다
  var p3A = [
    [CL + '(전기통신사업법 제10조제2항). 「전기통신사업법 제10조」 [원문 확인됨]', [art10(BIZF, 1)]],
    ['사업자는 신고해야 하며 전기통신사업법 제10조제2항에 따라 ' + CL + '. 「전기통신사업법 제10조」 [원문 확인됨]', [art10(BIZF, 1)]],
    ['사업자는 신고해야 하며 전기통신사업법 제10조제2항에 따라 ' + CL + ' 이는 전기통신사업법 제10조 [원문 확인됨]', [art10(BIZF, 1)]],
    ['앞서 살펴본 전기통신사업법 제10조제2항에 따라 ' + CL + ' 방금 확인한 전기통신사업법 제10조 [원문 확인됨]', [art10(BIZF, 1)]],
    [CL + '(전기통신사업법 제10조제2항). 「전파법 제10조」 [원문 확인됨]', [art10(BIZF, 1), art10('전파법', 2)]],
    [DSE + ' 제10조제2항에 따라 ' + CL + '. 「' + ADF + ' 제10조」 [원문 확인됨]', [art10(DSE, 1), art10(ADF, 2)]],
  ];
  eq('#314-보론5 P-3″ 탐침 A 여섯 꼴 — 깨끗한 낫표·첫 언급 산문·양쪽 산문(멈춤 낱말·아닌 낱말)은 조 전체(종전 P-3는 양쪽 산문을 「다른 법」으로 읽어 항으로 좁혔다) · 다른 법(A4)·같은 꼬리 다른 특별법은 제2항 그대로',
     p3A.map(function (x) { return [wide(x[0], x[1]), wide(x[0], x[1], true)]; }),
     [[[BIZF, [], true], [BIZF, [], true]], [[BIZF, [], true], [BIZF, [], true]], [[BIZF, [], true], [BIZF, [], true]], [[BIZF, [], true], [BIZF, [], true]],
      [[BIZF, [2], false], [BIZF, [2], false]], [[DSE, [2], false], [DSE, [2], false]]]);
  // 최대 점검 3: 끝 언급이 이어받기(「같은 법 시행령」·「법」·「영」)면 급이 맞을 때만 — 종전엔 후보 없음이면 무조건 같음이라 급이 달라도 넓혔다
  var j10s = [art10('전파법', 1), art10('전파법 시행령', 2, '대통령령')];
  eq('#314-보론5 P-3″ 최대 점검 3 — 「전파법 제10조제2항 … 「같은 법 시행령 제10조」」·「전파법 시행령 제10조제2항 … 「법 제10조」」·「전파법 제10조제2항 … 「영 제10조」」는 급이 달라 넓히지 않음',
     [wide('전파법 제10조제2항에 따라 ' + CL + '. 「같은 법 시행령 제10조」 [원문 확인됨]', j10s), wide('전파법 시행령 제10조제2항에 따라 ' + CL + '. 「법 제10조」 [원문 확인됨]', j10s),
      wide('전파법 제10조제2항에 따라 ' + CL + '. 「영 제10조」 [원문 확인됨]', j10s), wide('전파법 시행령 제10조제2항에 따라 ' + CL + '. 「영 제10조」 [원문 확인됨]', j10s)],
     [['전파법', [2], false], ['전파법 시행령', [2], false], ['전파법', [2], false], ['전파법 시행령', [], true]]);
  // 최대 점검 4: 약한 이름(가이드라인)이 자료 안 문서면 끝 언급(전파법)과 다른 문서 → 항 그대로 / 자료에 없으면 이름 없음과 같아 조 전체
  var GLF = '이동통신용 무선설비 예비전원설비 설치 가이드라인';
  var glC = [{ id: 7221, doc_name: GLF + '(과학기술정보통신부가이드라인)(제1호)(20230101)', article_no: '5조(예비전원 용량)', chunk_index: 5, content: '제5조(예비전원 용량) ① 예비전원설비는 상용전원이 정전된 때 최대 부하전류를 공급할 수 있어야 한다. ② 예비전원의 공급시간은 3시간 이상이어야 한다.' },
    { id: 7222, doc_name: JUL, article_no: '5조(전파자원의 이용촉진)', chunk_index: 5, content: '제5조(전파자원의 이용촉진) ① 과학기술정보통신부장관은 전파자원의 이용을 촉진하기 위한 시책을 마련하여야 한다. ② 정부는 전파기술 연구개발을 지원할 수 있다.' }];
  var glS = GLF + ' 제5조제2항에 따라 예비전원의 공급시간은 3시간 이상이어야 하고 정전 때 부하전류를 공급해야 합니다. 「전파법 제5조」 [원문 확인됨]';
  eq('#314-보론5 P-3″ 최대 점검 4 — 가이드라인 자료 안 → 가이드라인 제5조제2항 그대로 · 자료 없음 → 조 전체',
     [wide(glS, glC), wide(glS, glC.slice(1))], [[GLF, [2], false], ['전파법', [], true]]);
  eq('#314-보론5 P-3″ — 「개인정보 보호법 제10조제2항 … 「청소년 보호법 제10조」」는 넓히지 않음(청소년 보호법은 못 풀고 글자 폴백도 공통 꼬리가 종류 낱말뿐)',
     [wide('개인정보 보호법 제10조제2항에 따라 ' + CL + '. 「청소년 보호법 제10조」 [원문 확인됨]', [art10(PIP, 1)]), wide('개인정보 보호법 제10조제2항에 따라 ' + CL + '. 「청소년 보호법 제10조」 [원문 확인됨]', [art10(PIP, 1)], true)],
     [[PIP, [2], false], [PIP, [2], false]]);
  // sameLawDoc 글자 폴백(이름 하나라도 못 풀 때) — 공통 꼬리에 종류 낱말 아닌 것이 있고 한쪽이 꼬리뿐일 때만 같음
  var LB = function (n) { return CV.lawNameBefore(n + ' '); };
  eq('#314-보론5 sameLawDoc 글자 폴백 — 「전기통신사업용/항공업무용 무선설비의 기술기준」 다름 · 「무선설비의 기술기준」 ⊂ 긴 이름 같음 · 「가상법」 같은 글자도 종류 낱말뿐이라 다름 · 급 다름(법 ↔ 영) 다름',
     [CV.sameLawDoc(LB('전기통신사업용 무선설비의 기술기준'), LB('항공업무용 무선설비의 기술기준'), []), CV.sameLawDoc(LB('항공업무용 무선설비의 기술기준'), LB('무선설비의 기술기준'), []),
      CV.sameLawDoc(LB('가상법'), LB('가상법'), []), CV.sameLawDoc(LB('전파법'), LB('영'), ['전파법']), CV.sameLawDoc(null, LB('법'), []), CV.sameLawDoc(LB('동 특별법'), LB(ADF), [ADF]), CV.sameLawDoc(LB('동 특별법'), LB('전파법'), ['전파법'])],
     [false, true, false, false, true, true, false]);

  // P-2′ 탐침 B — 약한 산문 이름 뒤 같은 조를 강한 이름으로 다시 적은 꼴이 ⓒ로(뒤 이름 법령이 자료 밖): 괄호 꼴과 같은 결과 · 조 행 없음 norows · ⓒ 4건 뒤 cap
  var p2Jul = [{ id: 7231, doc_name: JUL, article_no: '10조(무선국 개설)', chunk_index: 10, content: '제10조(무선국 개설) ① 무선국을 개설하려는 자는 허가를 받아야 한다. ② 신고로 개설할 수 있는 무선국은 대통령령으로 정한다.' }];
  var adRow = function (k, content) { return { id: 7300 + parseInt(k, 10), doc_name: AD, article_no: k + '(조문)', chunk_index: parseInt(k, 10), content: content, status: 'pending' }; };
  var p2Fetch = function (fam, key) {
    if (fam !== ADF) return Promise.resolve([]);
    if (key === '10조') return Promise.resolve([adRow('10조', '제10조(인ㆍ허가등의 일괄처리) ① 사업자등은 일괄처리를 신청할 수 있다. ② 제1항에 따라 일괄처리를 받은 사업자등은 관계 법령에 따른 신고를 한 것으로 본다.')]);
    return Promise.resolve(['11조', '12조', '13조', '14조'].indexOf(key) !== -1 ? [adRow(key, '제' + key + '(조문) 사업자등은 데이터센터를 구축할 때 장관이 정하는 기준에 따라 시설을 갖추어야 한다.')] : []);
  };
  var p2Prose = '사업자등은 신고해야 하며, 일괄처리를 받은 사업자등은 제10조제2항에 따라 관계 법령에 따른 신고를 한 것으로 봅니다. 「' + ADF + ' 제10조」 [원문 확인됨]';
  var p2Paren = '사업자등은 신고해야 하며, 일괄처리를 받은 사업자등은 관계 법령에 따른 신고를 한 것으로 봅니다(제10조제2항). 「' + ADF + ' 제10조」 [원문 확인됨]';
  var p2v = async function (ans, fetch) {
    var v = await CV.verifyCitations({ answer: ans, chunks: p2Jul, callHaiku: okJudge, fetchLawArticle: fetch, listLawDocs: function () { return Promise.resolve(e2eNames); } });
    return v.verdicts.map(function (x) { return [x.status, x.srcFetched || null, x.lateName || null, x.lawGuess || null]; }).concat([(v.answer.match(/\[원문[^\]]*\]$/) || [''])[0]]);
  };
  var p2Pre = ['11', '12', '13', '14'].map(function (n) { return ADF + ' 제' + n + '조는 "사업자등은 데이터센터를 구축할 때 장관이 정하는 기준에 따라 시설을 갖추어야 한다"고 정합니다 [원문 확인됨: ' + ADF + ' 제' + n + '조]'; }).join('\n\n') + '\n\n';
  var outsideTag = '[원문 확인됨(검색 자료 밖 조문과 대조): ' + ADF + ' 제10조]';
  eq('#315-보론4 P-2′ 탐침 B — 산문 꼴도 ⓒ(srcFetched db, lateName) 초록 「검색 자료 밖 조문과 대조 … 제10조」(조 전체) = 괄호 꼴과 같음 · 조 행 없음 → norows · ⓒ 4건 뒤 → cap',
     [await p2v(p2Prose, p2Fetch), await p2v(p2Paren, p2Fetch), (await p2v(p2Prose, function () { return Promise.resolve([]); })).slice(0, 1), (await p2v(p2Pre + p2Prose, p2Fetch)).slice(4, 5)],
     [[['ok', 'db', true, null], outsideTag], [['ok', 'db', null, null], outsideTag], [['missing', 'norows', true, null]], [['missing', 'cap', true, null]]]);
  // P-2″ 산문 가림 — 약한 제목(DB 둘·없음)은 lateName 없이 종전 이어받기 추측(회색 규칙), 산문 꼴만 P-2
  var p2T = [{ id: 7241, doc_name: JUL, article_no: '9조(전파자원 이용효율의 개선)', chunk_index: 9, content: '제9조(전파자원 이용효율의 개선) 과학기술정보통신부장관은 전파자원의 이용효율을 개선하기 위하여 필요한 조치를 할 수 있다.' }];
  var p2Two = function (pre) {
    var r = CV.checkCitation(fcOne(pre + ' 제9조제2항에 따라 과학기술정보통신부장관은 전파자원의 이용효율 개선 조치를 할 수 있다고 정하는데, 이는 전파법 제9조와 같습니다 [원문 확인됨]'), p2T, []);
    return [!!CV.parseSegment(pre + ' 제9조제2항에 따라 조치를 정하는데, 이는 전파법 제9조와 같습니다 ').mentions[0].lateName, r.lateName || null, r.lawGuess || null];
  };
  eq('#315-보론4 P-2″ — 「…봅니다 제9조제2항」·「이 경우 장관이 제9조제2항」은 P-2(뒤 이름, 추측 없음) · 제목 「부과에 관한 세부사항 제9조」(DB 둘)·「무선국 운용 안내서 제9조」(DB 없음)는 lateName 없이 추측 등급',
     [p2Two('일괄처리를 받은 것으로 봅니다'), p2Two('이 경우 장관이'), p2Two('부과에 관한 세부사항'), p2Two('무선국 운용 안내서')],
     [[true, true, null], [true, true, null], [false, null, 'any'], [false, null, 'any']]);
  eq('#315-보론4 isProseWeak — 서술어·조사 낱말·끝 낱말 이·가·은·는·을·를·도·다', ['일괄처리를 받은 사업자등은', '이 경우 장관이', '부과에 관한 세부사항', '주파수할당 신청 절차 및 방법 등 세부사항', '무선국 운용 안내서'].map(function (n) { return CV.isProseWeak(LB(n)); }),
     [true, true, false, false, false]);

  // V8′ 탐침 E 다섯 꼴 + 실제 꼴 셋 — 고시류 좁은 일반 꼬리(「…에 관한 고시·규정·기준」)는 이름 그대로일 때만
  var v8E = [['청소년 유해매체물 표시에 관한 고시', ['방송통신기자재등의 적합성평가에 관한 고시', '전파법']], ['전파감시 업무에 관한 규정', ['무선국의 운용 등에 관한 규정']],
    ['재난방송 실시에 관한 기준', ['본인확인기관 지정 등에 관한 기준', '전기통신사업법']], ['개인정보 처리 위탁에 관한 고시', ['거짓으로 표시된 전화번호로 인한 이용자의 피해 예방 등에 관한 고시']],
    ['전기통신사업 회계분리기준', ['주요통신사업자의 통신시설 등급 지정 및 관리 기준']]];
  eq('#315-보론4 V8′ 탐침 E — 자료 안 유일 「…에 관한 고시·규정·기준」에 붙지 않음(목록 없음 null) · 목록 있으면 DB 읽기(재난방송 기준·회계분리기준은 그 문서)',
     v8E.map(function (x) { return [rl(x[0], x[1]), rl(x[0], x[1], UNIV_T)]; }),
     [[null, null], [null, null], [null, '재난방송 및 민방위경보방송의 실시에 관한 기준'], [null, null], [null, '전기통신사업 회계분리기준']]);
  var v8R = [['무선국의 운용 등에 관한 규정', ['무선국의 운용 등에 관한 규정', '전파법']], ['방송통신설비의 기술기준에 관한 규정', ['방송통신설비의 기술기준에 관한 규정']],
    ['공동이용 범위 및 절차에 대한 고시', ['재난 시 무선통신시설 공동이용 범위 및 절차에 대한 고시']]];
  eq('#315-보론4 V8′ 실제 꼴 셋 — 자료 안 정식·줄인 이름은 그대로(목록 없음·있음)', v8R.map(function (x) { return [rl(x[0], x[1]), rl(x[0], x[1], UNIV_T)]; }), v8R.map(function (x) { return [x[1][0], x[1][0]]; }));

  // 약칭 셋(사내 제안 4) — 자료 안이면 그 문서군, 자료 밖이면 DB 읽기(→ ⓒ) · 「융합법」은 다른 「…법」에 붙지 않음
  var BBF = '방송통신발전 기본법', CONVF = '정보통신 진흥 및 융합 활성화 등에 관한 특별법';
  eq('#315-보론4 약칭 — 방발법·방송통신발전법 → 방송통신발전 기본법, 정보통신융합법 → 정보통신융합법(특별법) · 자료 밖이면 목록으로 · 「융합법」 null',
     [rl('방발법', [BBF, '전파법']), rl('방송통신발전법', [BBF]), rl('정보통신융합법', [CONVF, '전파법']), rl('방발법', ['전파법'], UNIV_T), rl('정보통신융합법', ['전파법'], UNIV_T),
      rl('융합법', [CONVF, '정보통신공사업법']), rl('융합법', ['전파법'], UNIV_T), rl('방발법 시행령', [BBF, BBF + ' 시행령'])],
     [BBF, BBF, CONVF, BBF, CONVF, null, null, BBF + ' 시행령']);

  // ① 물채우기 — pD 여섯 꼴의 보낸 글자·잘림 수(예산 12,000자) + 사내 실물 [1,611·4,359]
  var wf = function (lens) { var c = CV.multiCaps(lens); return [c.reduce(function (a, b) { return a + b; }, 0), lens.filter(function (x, i) { return x > c[i]; }).length]; };
  eq('#314-보론5 물채우기 — 합 9,000·12,006·12,300·14,000·4,813·11,500 → 보냄/잘림 · 사내 제76조 두 조(합 5,970) 잘림 0',
     [[5000, 1000, 1000, 1000, 1000], [2001, 2001, 2001, 2001, 2001, 2001], [200, 200, 200, 200, 11500], [3500, 3500, 3500, 3500], [2021, 1242, 300, 400, 350, 500], [4000, 4000, 2000, 1000, 500], [1611, 4359]].map(wf),
     [[9000, 0], [12000, 6], [12000, 1], [12000, 4], [4813, 0], [11500, 0], [5970, 0]]);
  eq('#314-보론5 물채우기 — 짧은 조는 통째, 긴 조만 남은 몫(조별 상한 [200,200,200,200,11200] · 같은 길이는 고르게 2,000)', [CV.multiCaps([200, 200, 200, 11500, 200]), CV.multiCaps([2001, 2001, 2001, 2001, 2001, 2001])],
     [[200, 200, 200, 11200, 200], [2000, 2000, 2000, 2000, 2000, 2000]]);

  // S-c × S-f(사내 제안 1) — 안내문으로 S를 껐어도 다음 줄이 주의 각주면 인용문 아님
  var scsf = fcOne('전파법은 무선국 검사에 관하여 준공검사와 정기검사를 두고 있으며 그 내용은 다음과 같이 규정합니다.\n\n「전파법 제24조」 [원문 확인됨: 전파법 제24조]' + note);
  eq('#314-보론5 S-c×S-f — 「…다음과 같이 규정합니다.」 + 출처 줄 + 「> **주의**」 → srcLine 없음·skipped guide·after 비움·noclaim',
     [scsf.srcLine || null, scsf.srcLineSkipped, scsf.after, CV.checkCitation(scsf, [j24], []).status], [null, 'guide', '', 'noclaim']);

  // 기록 칸 넷(10-21 집계용 — 상태·대상은 그대로)
  var cmBiz = { id: 7251, doc_name: '전기통신사업법(법률)(제20000호)(20250101)', article_no: '37조(정보제공)', chunk_index: 37, content: '제37조(정보제공) ① 기간통신사업자는 이용자에게 요금 정보를 제공하여야 한다. ② 그 밖의 사항은 대통령령으로 정한다.' };
  var cmBb = { id: 7252, doc_name: BBF + '(법률)(제20000호)(20250101)', article_no: '37조의2(재난방송)', chunk_index: 38, content: '제37조의2(재난방송) ① 방송사업자는 재난방송을 하여야 한다. ② 재난방송의 범위는 대통령령으로 정한다. ③ 방송사업자는 재난 정보를 이용자에게 신속히 알려야 한다.' };
  var cmAns = '방송사업자는 재난 정보를 신속히 알리고 기간통신사업자는 이용자에게 요금 정보를 제공해야 합니다 [원문 확인됨: 방발법 제37조의2제3항, 사업법 제37조제1항]';
  var unclearJudge = function (sys, user) { return Promise.resolve(JSON.stringify((user.match(/### 항목 \d+/g) || []).map(function (_, i) { return { id: i + 1, verdict: '판단불가', reason: 'x' }; }))); };
  var cmV = async function (chunks, names) {
    var v = await CV.verifyCitations({ answer: cmAns, chunks: chunks, callHaiku: unclearJudge, listLawDocs: names ? function () { return Promise.resolve(names); } : undefined });
    return [v.verdicts[0].status, v.verdicts[0].candsMissing || null, v.verdicts[0].multi || null, /원문 없음\)\]$/.test(v.answer)];
  };
  // 표시 꼬리는 법령을 알아본 것만(목록 없이 자료 밖 「방발법」은 기록만) — 못 알아본 이름(오타·「제50조제1항제5호의2·전기통신사업법」 한 낱말)은 자료에 그 조가 있어도
  // 「원문 없음」으로 읽혀 거짓이 됐다(저장 답 재연 257550b8·60f0153b)
  eq('#315-보론4 기록 candsMissing(사내 제안 3) — 방발법 자료 밖: 목록 없으면 기록만(꼬리 없음), 목록 있으면 정식 이름 + 회색 표시 꼬리 「…은 원문 없음」, 상태 그대로 · 방발법 자료 안이면 두 조 다중 원문',
     [await cmV([cmBiz]), await cmV([cmBiz], e2eNames), await cmV([cmBiz, cmBb])],
     [['unclear', ['방발법 제37조의2제3항'], null, false], ['unclear', [BBF + ' 제37조의2제3항'], null, true], ['unclear', null, [BBF + ' 제37조의2제3항', '전기통신사업법 제37조제1항'], false]]);
  var cmTypo = await CV.verifyCitations({ answer: '기간통신사업자는 이용자에게 요금 정보를 제공해야 하는 대상입니다법 제38조제2항과 함께 보면 그 밖의 사항은 대통령령으로 정한다고 합니다 [원문 확인됨: 전기통신사업법 제37조제1항, 대상입니다법 제38조제2항]',
    chunks: [cmBiz], callHaiku: unclearJudge, listLawDocs: function () { return Promise.resolve(e2eNames); } });
  eq('#315-보론4 candsMissing — 못 알아본 이름(「대상입니다법」 — 모델이 띄어쓰기를 빠뜨린 꼴)은 기록만, 회색 표시 꼬리에 안 적음',
     [cmTypo.verdicts[0].candsMissing, /원문 없음\)\]$/.test(cmTypo.answer)], [['대상입니다법 제38조제2항'], false]);

  // ── #315-보론5(2026-10-17): 가운뎃점 앞이 조·항·호 참조 꼬리면 거기서 이름을 끊는다 — 「제50조제1항제5호의2·전기통신사업법」을 한 낱말로 읽어
  // 둘째 법령을 못 맞췄다(저장 답 257550b8, 18-2 묶음 재연에서 관찰). 이름 안 가운뎃점·뒤가 또 참조인 꼴은 그대로
  var dotN = function (b) { var r = CV.lawNameBefore(b); return r && r.subord ? 'subord:' + r.subord : (r && r.candidates ? r.candidates : r); };
  eq('#315-보론5 조 꼬리·이름 — 둘째 이름 전기통신사업법 · 「·시행령」·「·같은 법 시행령」은 subord(앞 법령의 시행령) · 법률 번호 꼬리 뒤 전파법',
     ['전기통신사업법 제50조제1항제5호의2·전기통신사업법 ', '전파법 제21조제1항·시행령 ', '전파법 제24조의2·같은 법 시행령 ', '법률 제21553호·전파법 '].map(dotN),
     [['전기통신사업법'], 'subord:시행령', 'subord:시행령', ['전파법']]);
  var dotF = ['간이무선국·우주국·지구국의 무선설비 및 전파탐지용 무선설비 등 그 밖의 업무용 무선설비의 기술기준', '주요통신사업자의 통신시설 등급 지정 및 관리 기준', '주파수할당대가의 산정 및 부과에 관한 세부사항', '전파법', '전파법 시행령', '전기통신사업법'];
  eq('#315-보론5 이름 안 가운뎃점은 그대로 — 통신시설 등급 지정·관리 기준 · 주파수할당대가 산정·부과 세부사항 고시 · 간이무선국·우주국·지구국의 … 기술기준',
     ['통신시설 등급 지정·관리 기준 ', '주파수할당대가 산정·부과 세부사항 고시 ', '간이무선국·우주국·지구국의 무선설비 기술기준 '].map(function (b) { return CV.resolveLaw(CV.lawNameBefore(b), dotF); }),
     [dotF[1], dotF[2], dotF[0]]);
  eq('#315-보론5 뒤가 또 참조(「제5조·제6조 및」)·뒤가 비면(「제5조·」) 종전 그대로(약한 이름)',
     [CV.lawNameBefore('전파법 제5조·제6조 및 ').text, CV.lawNameBefore('전파법 제5조·').text, CV.lawNameBefore('전기통신사업법 제2조제24호·제25호 및 ').text], ['및', '제5조·', '및']);
  var dot50 = { id: 9501, doc_name: '전기통신사업법(법률)(제20000호)(20250101)', article_no: '50조(금지행위)', chunk_index: 50, content: '제50조(금지행위) ① 전기통신사업자는 공정한 경쟁 또는 이용자의 이익을 해치거나 해칠 우려가 있는 다음 각 호의 어느 하나에 해당하는 행위를 하거나 다른 전기통신사업자 또는 제3자로 하여금 이를 하도록 하여서는 아니 된다.\n5의2. 이용자에게 이용요금, 약정 조건, 요금할인 등의 중요한 사항을 설명 또는 고지하지 아니하거나 거짓으로 설명 또는 고지하는 행위' };
  var dot53 = { id: 9502, doc_name: '전기통신사업법(법률)(제20000호)(20250101)', article_no: '53조(과징금의 부과)', chunk_index: 53, content: '제53조(과징금의 부과) ① 방송미디어통신위원회는 제50조제1항을 위반한 행위가 있는 경우에는 해당 전기통신사업자에게 대통령령으로 정하는 매출액의 100분의 3 이하에 해당하는 금액을 과징금으로 부과할 수 있다.' };
  var dotV = await CV.verifyCitations({ answer: '- **설명·고지의무 위반(제50조1항5호의2)**: 위반 시 방송미디어통신위원회는 제50조제1항을 위반한 행위가 있는 경우에는 해당 전기통신사업자에게 대통령령으로 정하는 매출액의 100분의 3 이하에 해당하는 금액을 과징금으로 부과할 수 있다(전기통신사업법 제53조제1항) [원문 확인됨: 전기통신사업법 제50조제1항제5호의2·전기통신사업법 제53조제1항].',
    chunks: [dot50, dot53], callHaiku: okJudge });
  eq('#315-보론5 저장 답 257550b8 꼴 — 제50조·제53조 다중 원문, 대표는 인용문과 맞는 제53조, candsMissing 없음(종전: 제50조만·「제50조제1항제5호의2·전기통신사업법 제53조제1항」 못 알아봄)',
     [dotV.verdicts[0].key, dotV.verdicts[0].multi, dotV.verdicts[0].candsMissing || null],
     ['53조', ['전기통신사업법 제50조제1항제5호의2', '전기통신사업법 제53조제1항'], null]);
  var dotS = CV.findCitations('전파법 제21조제1항·시행령 제31조제1항에 따라 신청합니다 [원문 확인됨: 전파법 제21조제1항·시행령 제31조제1항]')[0].mentions;
  eq('#315-보론5 「전파법 제21조제1항·시행령 제31조제1항」 — 시행령 제31조는 전파법 시행령(종전: 이름 「제21조제1항·시행령」을 못 맞춰 원문 없음)',
     dotS.map(function (x) { return [x.key, CV.lawScope(x.lawInfo, x.ctxLaw, dotF)]; }), [['21조', ['전파법']], ['31조', ['전파법 시행령']]]);
  var mdS = function (claim) { var r = CV.checkCitation(fcOne(claim + ' 「' + ADF + ' 제19조~제24조 및 제10조」 [원문 확인됨]'), adChunks, []); return [r.key, r.multi ? r.multi.length : null, r.multiDropped || null, r.multiAbandoned || null]; };
  eq('#314-보론5 기록 multiDropped·multiAbandoned(사내 제안 ②) — 「제19조~제24조 및 제10조」 + 특례 인용문 → 여섯 조·밀림 1 · + 신고(제10조) 인용문 → 대표가 밀려 단일 원문·밀림 6',
     [mdS('특례와 신고 의무를 함께 정리하면 비수도권 데이터센터는 전력계통영향평가 대상이 아니고 재생에너지 직접 공급이 가능하며 항만배후단지 입주와 특구 지정도 가능합니다.'),
      mdS('사업자등은 구축장소와 운영목적 등을 대통령령으로 정하는 바에 따라 과학기술정보통신부장관에게 신고하여야 하고 중요한 사항을 변경할 때도 신고합니다.')],
     [['19조', 6, 1, null], ['10조', null, 6, true]]);
  var rdS = '- 특례 다섯 가지를 정한다는 내용입니다 길게 적은 내용입니다.\n\n「' + ADF + ' 제19조~제23조」 [원문 확인됨: ' + ADF + ' 제19조~제23조]\n\n### 다음 절';
  eq('#314-보론5 기록 rangeDropped(사내 제안 ③) — 머리 못 찾음 → 가운데 셋 guessed · 머리 이름 확정·가운데(제21조) 자료 없음 → named 1 · 다 있으면 없음',
     [noHead, noMid, adChunks].map(function (ch) { return CV.checkCitation(fcOne(rdS), ch, []).rangeDropped || null; }),
     [{ named: 0, guessed: 3 }, { named: 1, guessed: 0 }, null]);
  var lnV = await CV.verifyCitations({ answer: p2Prose, chunks: p2Jul, callHaiku: okJudge, fetchLawArticle: p2Fetch, listLawDocs: function () { return Promise.resolve(e2eNames); } });
  var lnV2 = await CV.verifyCitations({ answer: cmAns, chunks: [cmBiz, cmBb], callHaiku: unclearJudge });
  eq('#315-보론4 기록 lateName·rangeDropped·multiDropped verdict 칸 — 탐침 B lateName true · 넷 다 없는 표시엔 칸 없음',
     [lnV.verdicts[0].lateName || null, ['lateName', 'candsMissing', 'multiDropped', 'multiAbandoned', 'rangeDropped'].filter(function (k) { return k in lnV2.verdicts[0]; })], [true, []]);

  // ── #323(2026-10-20, 사내 요청·범위 합의): 표시 안이 근거 묶음 번호 「참조N」뿐인 초록 ──
  var refV = async function (answer, srcs) { return CV.verifyCitations({ answer: answer, chunks: [], annexSources: srcs, callHaiku: async function () { return '[]'; } }); };
  var refS = '전파법 시행령 별표 1의 산식에 따라 사용료를 계산합니다. ';
  var r1 = await refV(refS + '[원문 확인됨, 참조1]', ['전파법 시행령 별표 1']);
  var r2 = await refV(refS + '[원문 확인됨: 참조 12]', ['전파법 시행령 별표 1']);
  var r3 = await refV(refS + '[원문 확인됨]', ['전파법 시행령 별표 1']);
  var r4 = await refV(refS + '[원문 확인됨: 전파법 시행령 별표 1]', ['전파법 시행령 별표 1']);
  eq('#323 별표 대조 + 「참조N」뿐 → 대조한 별표로 채움(쉼표·쌍점 꼴 모두) · 맨 표시와 이름 적힌 표시는 그대로',
     [r1.answer.slice(refS.length), r1.filled, r2.answer.slice(refS.length), r3.answer.slice(refS.length), r3.filled, r4.answer.slice(refS.length), r4.filled],
     ['[원문 확인됨: 전파법 시행령 별표 1]', 1, '[원문 확인됨: 전파법 시행령 별표 1]', '[원문 확인됨]', 0, '[원문 확인됨: 전파법 시행령 별표 1]', 0]);
  var r5 = await refV('별표 1의 산식에 따라 사용료를 계산합니다. [원문 확인됨, 참조1]', ['전파법 시행령 별표 1', '전기통신사업법 시행령 별표 1']);
  var r6 = await refV('별표 1의 산식에 따라 사용료를 계산합니다. [원문 확인됨, 참조1]', ['별표 1']);
  eq('#323 법령이 하나로 안 정해진 별표(같은 번호가 두 법령에) · 법령 이름 없는 별표 출처 → 확인됨은 그대로, 「참조N」도 그대로 + annexAmbig 기록',
     [r5.verdicts[0].status, r5.verdicts[0].annexAmbig, /\[원문 확인됨, 참조1\]$/.test(r5.answer), r5.filled, r6.verdicts[0].status, /\[원문 확인됨, 참조1\]$/.test(r6.answer), 'annexAmbig' in r6.verdicts[0]],
     ['ok', 2, true, 0, 'ok', true, false]);
  var r5b = await refV(refS + '[원문 확인됨, 참조1]', ['전파법 시행령 별표 1', '전기통신사업법 시행령 별표 1']);
  eq('#323 같은 번호 별표가 두 법령에 있어도 인용문이 법령을 적었으면 하나로 정해져 채움', [r5b.answer.slice(refS.length), 'annexAmbig' in r5b.verdicts[0]], ['[원문 확인됨: 전파법 시행령 별표 1]', false]);
  var r7 = await refV(refS + '[원문 확인됨, 참조1·2]', ['전파법 시행령 별표 1']);
  var r8 = await CV.verifyCitations({ answer: '업무처리규정 제11조에 따르면 "' + q11a + '" [원문 확인됨, 참조1]', chunks: [C.c11], annexSources: [], callHaiku: async function () { return '[]'; } });
  eq('#323 「참조1·2」처럼 번호 여럿은 범위 밖(그대로) · 조 대조 + 「참조1」은 종전대로(#286-보론) 대조한 조문으로 채움',
     [/\[원문 확인됨, 참조1·2\]$/.test(r7.answer), /\[원문 확인됨: 방송통신사업 금지행위 등에 대한 업무처리규정 제11조\]$/.test(r8.answer), r8.filled], [true, true, 1]);

  // ── #355 줄바꿈 없이 이어진 호(일부 고시 조각은 줄바꿈이 통째로 없다 — 실DB 무선종사자 자격·정원 배치기준 고시 제3조, 줄인 글) ──
  var lab = function (t) { var s = CV.inlineItemLabels(t); return s ? Array.from(s) : null; };
  var DOC355 = '무선종사자 자격·정원 배치기준 등에 관한 고시(과학기술정보통신부고시)(제2020-39호)(20200826)';
  var T355 = '제3조(자격별 정원) 영 제117조제1항제6호에 따른 무선국에 배치하여야 할 무선종사자의 자격별 정원은 다음과 같다.1. 통신운용을 위하여 무선국에 배치하여야 할 무선종사자의 자격별 정원은 다음 각 목과 같다.가. 인명구조 무선국은 운용허용시간 8시간당 1명을 기준으로 한다.나. 가목의 무선국을 제외한 무선국은 가목 정원의 1/3을 정원으로 할 수 있다.2. 기술운용을 위하여 무선국에 배치하여야 할 무선종사자의 자격별 정원은 무선국의 송수신기 대수별로 종사범위에 의하여 정한다.3. 통신운용 및 기술운용이 모두 필요한 무선국은 제1호 및 제2호에 따른 정원 중 같거나 더 많은 인원을 기준으로 한다.4. 최상위급 자격이 여러 명일 경우 1명은 최상위급으로 하고 나머지는 차하위급으로 지정할 수 있다.';
  eq('#355 글 속 호: 「같다.1.」「한다.2.」 차례 사슬', lab(T355), ['1', '2', '3', '4']);
  eq('#355 글 속 호: 마침표 없는 「…경우2. 」·제목 뒤 「) 1. 」도 호', lab('제5조(일반사항) 1. 변경공사를 행하는 경우2. 무선설비를 운용하는 경우3. 1기 2국의 무선설비'), ['1', '2', '3']);
  eq('#355 글 속 호: 날짜·소수·「제5조의2.」·쉼표 뒤 숫자는 호가 아니다', [lab('이 고시는 2015.1.1. 부터 시행한다. 2020. 8. 26. 개정, 1. 2. 아님'), lab('156.8㎒ 1.5배 2.5. 3.5.'), lab('다음과 같다.1. 제5조의2. 에 따른 것')],
     [null, null, null]);
  eq('#355 글 속 호: 「1.」 하나뿐이면 호 구조로 보지 않는다(2호까지 닿아야)', lab('다음과 같다.1. 무선국을 말한다.'), null);
  eq('#355 글 속 호: 차례 밖 번호는 건너뛰고 「N의M」은 N 뒤에만', lab('같다.1. 가2. 나5. 다3. 라4. 마4의2. 바3의2. 사5. 아'), ['1', '2', '3', '4', '4의2', '5']);
  var c355 = function (s) { return CV.checkCitation(CV.findCitations(s)[0], [{ id: 1, doc_name: DOC355, article_no: '3조(자격별 정원)', chunk_index: 3, content: T355 }], []); };
  var k355 = c355('무선종사자 자격·정원 배치기준 등에 관한 고시 제3조제2호에 따라 기술운용 정원은 송수신기 대수별로 종사범위에 의해 정합니다 [원문 확인됨]');
  var k355x = c355('무선종사자 자격·정원 배치기준 등에 관한 고시 제3조제7호에 따라 기술운용 정원은 송수신기 대수별로 종사범위에 의해 정합니다 [원문 확인됨]');
  eq('#355 줄바꿈 없는 조문의 제2호 인용 → 판정기 길(종전 nocheck) · 없는 제7호는 종전대로 nocheck(「원문 없음」을 새로 내지 않는다)',
     [k355.status, k355.key, k355x.status], ['ok', '3조', 'nocheck']);
  var LT = '제9조(예시) ① 다음 각 호와 같다.\n1. 가를 정한다.\n2. 나를 정한다.3. 다를 정한다.';
  var c355b = function (it) { return CV.checkCitation(CV.findCitations('전파법 제9조제1항제' + it + '호에 따라 무선국 시설자는 그 일을 해마다 정하여 신고하여야 합니다 [원문 확인됨]')[0], [{ id: 2, doc_name: '전파법(법률)(제21065호)(20260102)', article_no: '9조(예시)', chunk_index: 0, content: LT }], []); };
  eq('#355 줄 첫머리 호가 있는 조문에서 줄바꿈을 잃은 제3호 → 통과(종전 「원문 없음(조문 일부만)」) · 없는 제5호는 그대로 원문 없음',
     [c355b(3).status, c355b(5).status, c355b(5).reason], ['ok', 'missing', '9조 제5호 원문 없음(조문 일부만 검색됨)']);

  // 지시문 지문 잠금 — 1차는 2차 보정의 바탕이라 글자 그대로, 2차는 실측(tests/cite_judge_probe.js) 뒤에만 고친다
  var sha = function (s) { return require('crypto').createHash('sha256').update(s, 'utf8').digest('hex').slice(0, 16); };
  eq('지문: 1차 판정 지시문(JUDGE_SYSTEM)', sha(CV.JUDGE_SYSTEM), '89a3482f020ae02d');
  eq('지문: 2차 판정 지시문(JUDGE2_SYSTEM)', sha(CV.JUDGE2_SYSTEM), '8128f42faa2faa66');
  eq('2차 판정기 요청(실측한 모델·추론 수준 — 바꾸면 다시 잰다, 온도류 없음)', [CV.JUDGE2_MODEL, CV.JUDGE2_REQUEST, CV.JUDGE2_MAX_TOKENS],
     ['claude-opus-5-5', { output_config: { effort: 'medium' } }, 8000]);

  console.log('\n' + (total - fails) + '/' + total + ' passed');
  process.exit(fails ? 1 : 0);
})().catch(function (e) { console.error(e); process.exit(2); });
