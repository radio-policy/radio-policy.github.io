// node tests/adv_key_box.test.js — 자문 답 맨 위 「핵심 요약」 상자(app.js advKeyBox) 검증 (2026-12-10, 프레임워크·네트워크 없음)
//   예문은 모두 지어낸 글이다 — 공개 저장소라 실제 질문·답은 넣지 않는다.
var fs = require('fs');
var path = require('path');
var ROOT = path.join(__dirname, '..');
var appSrc = fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8');
var cssSrc = fs.readFileSync(path.join(ROOT, 'styles.css'), 'utf8');

function grabFn(name) {
  var i = appSrc.indexOf('function ' + name + '(');
  if (i < 0) throw new Error('app.js에 없음: ' + name);
  var e = appSrc.indexOf('\n}\n', i);   // 최상위 함수의 닫는 괄호는 줄 처음에 온다
  return appSrc.slice(i, e + 2);
}
function grabConst(name) {
  var m = appSrc.match(new RegExp('^const ' + name + ' = .*$', 'm'));
  if (!m) throw new Error('app.js에 없음: ' + name);
  return m[0];
}
var FNS = ['renderMd', 'advKeyText', 'advKeyBox', '_chatExportStyle'];
var CONSTS = ['ADV_KEY_MAX', 'ADV_KEY_HEADS', 'ADV_KEY_BLOCK_RE', 'ADV_KEY_BOLD_RE', 'ADV_KEY_TITLE_RE', 'ADV_KEY_WRAP', 'ADV_KEY_WRAP_WORD'];
var L = new Function(CONSTS.map(grabConst).concat(FNS.map(grabFn)).join('\n') + '\nreturn {' + FNS.concat(CONSTS).join(',') + '};')();

var fails = 0, total = 0;
function eq(name, got, want) {
  total++;
  if (got === want) return;
  fails++;
  console.log('✗ ' + name + '\n      got  ' + got + '\n      want ' + want);
}
function ok(name, cond) { eq(name, !!cond, true); }
function md() { return Array.prototype.slice.call(arguments).join('\n'); }
function out(text) { return L.advKeyBox(L.renderMd(text)); }
function box(html) { var m = html.match(/<div class="adv-key">([\s\S]*)$/); return m ? m[1] : null; }
function same(name, text) { var h = L.renderMd(text); eq(name + ' — 종전 그대로', L.advKeyBox(h), h); }
// 상자만 걷어 내면 원래 HTML과 같은가(글자·인용 표시·이스케이프 보존)
function unboxed(html, orig) {
  var s = html.replace('<div class="adv-key">', '').replace(' class="adv-key-h"', '');
  for (var i = s.indexOf('</div>'); i >= 0; i = s.indexOf('</div>', i + 1)) {
    if (s.slice(0, i) + s.slice(i + 6) === orig) return true;
  }
  return false;
}
function kept(name, text) { ok(name + ' — 상자를 걷으면 원래 글', unboxed(out(text), L.renderMd(text))); }

// ── 잡는 꼴 ──
var A = md('# 가나 제도 검토', '들머리 문단입니다.', '', '## 핵심 요약', '- 첫째 요점', '- 둘째 요점', '', '## 쟁점', '본문');
eq('둘째 소제목 — 그 구역만, 다음 소제목 앞에서 끝남', out(A),
  '<h3>가나 제도 검토</h3><p>들머리 문단입니다.</p>' +
  '<div class="adv-key"><h4 class="adv-key-h">핵심 요약</h4><ul><li>첫째 요점</li><li>둘째 요점</li></ul></div>' +
  '<h4>쟁점</h4><p>본문</p>');
kept('둘째 소제목', A);

['핵심 요약', '핵심요약', '1. 핵심 요약', '0. 핵심 요약', '1) 핵심 요약', 'Ⅰ. 핵심 요약', 'I. 핵심 요약', 'II. 핵심 요약', '**핵심 요약**', '**1. 핵심 요약**', '  핵심  요약  '].forEach(function (t) {
  var h = out(md('# 제목', '', '## ' + t, '요점 문단', '', '## 다음'));
  ok('제목 꼴 「' + t + '」', /<div class="adv-key"><h4 class="adv-key-h">[\s\S]*?<\/h4><p>요점 문단<\/p><\/div><h4>다음<\/h4>$/.test(h));
});
ok('번호는 라벨에 남는다', out(md('## 1. 핵심 요약', '요점')).indexOf('<h4 class="adv-key-h">1. 핵심 요약</h4>') >= 0);

eq('굵은 글씨뿐인 문단도 소제목 — 다음 굵은 문단에서 끝남', out(md('**핵심 요약**', '', '요점', '', '**쟁점**', '', '본문')),
  '<div class="adv-key"><p class="adv-key-h"><strong>핵심 요약</strong></p><p>요점</p></div><p><strong>쟁점</strong></p><p>본문</p>');
eq('굵은 문단은 제목 태그보다 아래 급 — 제목 태그에서 끝남', out(md('# 제목', '', '**핵심 요약**', '', '요점', '', '#### 작은 제목', '본문')),
  '<h3>제목</h3><div class="adv-key"><p class="adv-key-h"><strong>핵심 요약</strong></p><p>요점</p></div><h6>작은 제목</h6><p>본문</p>');
eq('제목 태그 안의 굵은 문단은 상자 안', out(md('## 핵심 요약', '**가. 요점**', '', '글', '', '## 쟁점')),
  '<div class="adv-key"><h4 class="adv-key-h">핵심 요약</h4><p><strong>가. 요점</strong></p><p>글</p></div><h4>쟁점</h4>');
eq('한 급 아래 소제목은 상자 안', out(md('## 핵심 요약', '글', '', '### 세부', '세부 글', '', '## 쟁점')),
  '<div class="adv-key"><h4 class="adv-key-h">핵심 요약</h4><p>글</p><h5>세부</h5><p>세부 글</p></div><h4>쟁점</h4>');
eq('더 높은 급 소제목에서도 끝남', out(md('### 핵심 요약', '글', '', '# 큰 제목')),
  '<div class="adv-key"><h5 class="adv-key-h">핵심 요약</h5><p>글</p></div><h3>큰 제목</h3>');
ok('셋째 소제목까지는 잡음', box(out(md('# 하나', '글', '', '## 둘', '글', '', '## 핵심 요약', '요점', '', '## 넷'))));
ok('제목 없이 첫 소제목', out(md('## 핵심 요약', '요점', '', '## 쟁점', '글')).indexOf('<div class="adv-key">') === 0);
eq('뒤에 같은 급이 없으면 끝까지', out(md('# 제목', '', '## 핵심 요약', '요점', '', '- 항목')),
  '<h3>제목</h3><div class="adv-key"><h4 class="adv-key-h">핵심 요약</h4><p>요점</p><ul><li>항목</li></ul></div>');
eq('구역 끝 가로줄은 상자 밖', out(md('## 핵심 요약', '요점', '', '---', '', '## 쟁점')),
  '<div class="adv-key"><h4 class="adv-key-h">핵심 요약</h4><p>요점</p></div><hr><h4>쟁점</h4>');
var CUT = md('## 핵심 요약', '요점', '', '---', '', '> ⚠️ 답변이 도중에 끊겼습니다 — 수신 중 연결이 끊김. 위 내용은 받은 부분까지이며, 같은 질문을 다시 하면 처음부터 답합니다.');
ok('요약 도중 끊긴 답 — 끊김 안내는 상자 밖', /<p>요점<\/p><\/div><hr><p>&gt; ⚠️ 답변이 도중에 끊겼습니다/.test(out(CUT)));
kept('요약 도중 끊긴 답', CUT);
eq('「핵심 요약」이 두 번이면 앞 것만', (out(md('## 핵심 요약', '하나', '', '## 쟁점', '글', '', '## 핵심 요약', '둘')).match(/adv-key"/g) || []).length, 1);

var T = md('# 제목', '', '## 핵심 요약', '', '| 구분 | 기한 |', '|---|---|', '| 신고 | 30일 |', '', '### 예외', '', '1. 첫째', '2. 둘째', '', '```', '<표> & 그림', '```', '', '## 쟁점', '글');
ok('표·하위 소제목·번호 목록·코드블록이 든 구역', /<div class="adv-key"><h4 class="adv-key-h">핵심 요약<\/h4><div class="md-table-wrap">[\s\S]*<h5>예외<\/h5><ol start="1">[\s\S]*<pre><code>&lt;표&gt; &amp; 그림<\/code><\/pre><\/div><h4>쟁점<\/h4>/.test(out(T)));
kept('표·하위 소제목', T);

var C = md('# 제목', '', '## 핵심 요약', '- 승인을 받아야 한다 [원문 확인됨: 전파법 제1조]', '- 「A<B & C」 기준 [원문 미확인 — 검색 자료에 가나법 제2조 없음]', '- [공고](https://example.com/a?x=1&y=2) 참고 [학습 데이터 기반 — 원문 확인 권장]', '', '## 쟁점');
var CH = out(C);
ok('인용 확인 표시 보존(확인)', CH.indexOf('<span class="cite cite-ok">[원문 확인됨: 전파법 제1조]</span>') >= 0);
ok('인용 확인 표시 보존(미확인)', CH.indexOf('<span class="cite cite-miss">[원문 미확인 — 검색 자료에 가나법 제2조 없음]</span>') >= 0);
ok('인용 확인 표시 보존(학습 데이터)', CH.indexOf('<span class="cite cite-learn">') >= 0);
ok('이스케이프 보존', CH.indexOf('「A&lt;B &amp; C」') >= 0);
kept('인용 표시·이스케이프·링크', C);

// ── 손대지 않는 꼴 ──
same('「핵심 요약」 없음', md('# 제목', '글', '', '## 쟁점', '글'));
same('「요약」만', md('## 요약', '글', '', '## 쟁점'));
same('「결론」', md('## 결론', '글', '', '## 쟁점'));
same('「핵심 요약 및 …」', md('## 핵심 요약 및 시사점', '글', '', '## 쟁점'));
same('「핵심 요약 (…)」', md('## 1. 핵심 요약 (점검표)', '글', '', '## 쟁점'));
same('「… — 핵심 요약」', md('## 가나 절차 — 핵심 요약', '글', '', '## 쟁점'));
same('넷째 소제목', md('# 하나', '', '## 둘', '글', '', '## 셋', '글', '', '## 핵심 요약', '요점'));
same('굵은 문단도 소제목으로 세어 넷째', md('# 하나', '', '**둘**', '', '글', '', '**셋**', '', '글', '', '## 핵심 요약', '요점'));
same('인용 안 제목', md('> ## 핵심 요약', '> 글', '', '## 쟁점', '글'));
same('인용 안 굵은 제목', md('> **핵심 요약**', '', '글', '', '## 쟁점', '글'));
same('굵은 글씨 뒤에 글이 이어진 문단', md('**핵심 요약** 글', '', '## 쟁점'));
same('코드블록 안 제목', md('```', '## 핵심 요약', '```', '', '## 쟁점', '글'));
same('빈 구역(바로 다음 소제목)', md('## 핵심 요약', '', '## 쟁점', '글'));
same('빈 구역(바로 가로줄)', md('## 핵심 요약', '---', '## 쟁점', '글'));
same('빈 구역(글 끝)', md('# 제목', '글', '', '## 핵심 요약'));
same('빈 답', '');
eq('블록으로 안 나뉘면 그대로', L.advKeyBox('<section><h4>핵심 요약</h4><p>글</p></section>'), '<section><h4>핵심 요약</h4><p>글</p></section>');
eq('앞은 맞고 뒤가 예상 밖이어도 그대로', L.advKeyBox('<h4>핵심 요약</h4><p>글</p>꼬리'), '<h4>핵심 요약</h4><p>글</p>꼬리');
function rep(n) { return new Array(n + 1).join('가'); }
ok('2,000자는 감쌈', box(out(md('## 핵심 요약', rep(2000), '', '## 쟁점'))));
same('2,001자', md('## 핵심 요약', rep(2001), '', '## 쟁점'));
ok('글자 수는 태그를 떼고 센다', box(out(md('## 핵심 요약', rep(1990) + ' **나** < [다](https://example.com/aaaaaaaaaaaaaaaaaaaaaaaa)'))));

// ── 흘러나오는 중간 글: 어느 길이에서 잘라도 renderMd 단독은 상자를 만들지 않는다 ──
ok('renderMd는 상자를 모른다', L.renderMd(A).indexOf('adv-key') < 0);

// ── 쓰는 자리 ──
var FINAL = grabFn('sendChat'), HIST = grabFn('viewChatHistoryItem'), EXP = grabFn('_chatContentHtml'), EXMD = grabFn('exportChatMd');
ok('끝난 답', FINAL.indexOf("advKeyBox(renderMd(answer))") >= 0);
ok('흘러나오는 중간 글에는 안 씀', /renderMd\(partial\)/.test(FINAL) && FINAL.indexOf('advKeyBox(renderMd(partial') < 0);
ok('자문 이력 상세', HIST.indexOf("advKeyBox(renderMd(row.answer || ''))") >= 0);
ok('Word·PDF 내보내기', EXP.indexOf("advKeyBox(renderMd(d.answer || ''), keyWrap)") >= 0);
ok('PDF는 화면과 같은 상자, Word는 한 칸 표', /_chatContentHtml\(\)/.test(grabFn('exportChatPdf')) && /_chatContentHtml\(ADV_KEY_WRAP_WORD\)/.test(grabFn('exportChatDocx')));
eq('Word 꼴', L.advKeyBox(L.renderMd(md('## 핵심 요약', '요점', '', '## 쟁점')), L.ADV_KEY_WRAP_WORD),
  '<table class="adv-key-t"><tr><td class="adv-key"><h4 class="adv-key-h">핵심 요약</h4><p>요점</p></td></tr></table><h4>쟁점</h4>');
(function () { var h = L.renderMd(md('## 쟁점', '글')); eq('Word 꼴도 못 찾으면 종전 그대로', L.advKeyBox(h, L.ADV_KEY_WRAP_WORD), h); })();
ok('마크다운 내보내기는 원문', EXMD.indexOf('advKeyBox') < 0 && EXMD.indexOf("md += (d.answer || '')") >= 0);
eq('다른 화면에는 안 씀(호출 세 곳)', (appSrc.match(/advKeyBox\(renderMd\(/g) || []).length, 3);
var ES = L._chatExportStyle();
ok('내보내기에 상자 style·인쇄 바탕색', /\.adv-key\{background:#EEEDFE[^}]*print-color-adjust:exact/.test(ES) && /\.adv-key-h\{[^}]*color:#534AB7/.test(ES));
ok('내보내기 고정색 = 화면 변수의 밝은 값', /--accent-light: #EEEDFE;/.test(cssSrc) && /--accent: #534AB7;/.test(cssSrc));
ok('화면 CSS', /\.msg-ai \.adv-key \{ background: var\(--accent-light\)/.test(cssSrc) && /\.adv-key-h \{ color: var\(--text-primary\)/.test(cssSrc));

console.log((fails ? '실패 ' + fails + ' / ' : '통과 ') + total + '건');
process.exit(fails ? 1 : 0);
