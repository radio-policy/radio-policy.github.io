// ── 캐시 섞임 대비(#251, 2026-09-27 검토) — 옛 urgency_rules.js(문장 조건 함수 없음)가 새 app.js와 함께 실리면 ──
// 문장 조건 함수를 '문장 조건 없음'으로 채워 화면이 예외 없이 돌게 한다(판정 반영 결정 = 종전 teamRuleDecision).
// 이 상태에서 문장 조건 규칙을 규칙 행·대기 행으로 쓰면 틀린 값이 되므로 재적용·되돌리기는 _UR_SENTENCE_FALLBACK을 보고 멈춘다.
// 공용 파일의 정본 함수는 덮지 않는다 — hasSentence가 있으면 아무것도 하지 않는다. 사내 이식(ported.js)은 이 이름을 부르는
// 함수(재적용·되돌리기)를 옮기지 않으므로 싣지 않는다(사내는 UrgencyRules 자체를 안 싣는다).
var _UR_SENTENCE_FALLBACK = (function() {
  var U = (typeof UrgencyRules !== 'undefined') ? UrgencyRules : null;
  if (!U || typeof U.hasSentence === 'function') return false;
  U.hasSentence = function() { return false; };
  U.sentenceVerdict = function() { return null; };
  U.sentenceCandidates = function() { return []; };
  U.sentenceFilteredRules = function(rules) { return rules || []; };
  U.teamRuleDecisionJudged = function(rules, title, text, commonLevel) { return U.teamRuleDecision(rules, title, text, commonLevel); };
  U.verdictMap = function() { return {}; };
  console.warn('[긴급도 규칙] urgency_rules.js가 옛 판(문장 조건 함수 없음) — 새로고침하면 바로잡힙니다');
  return true;
})();

// ════════════════════════════════════════════
//  SKT 전파정책 AI 분석 — 공통 시스템 프롬프트
// ════════════════════════════════════════════
const SKT_IMPACT_SYSTEM_PROMPT =
'당신은 SK텔레콤 Comm센터 기술정책팀 소속 전파정책 수석 전문위원이다.\n' +
'뉴스·이슈를 분석할 때 아래 SKT 현황과 관점을 반드시 반영하라.\n\n' +
'[SKT 주파수 보유 현황]\n' +
'- 800MHz (Band 5): LTE 전국망 핵심, 재난망 로밍 제공\n' +
'- 1.8GHz (Band 3): LTE/5G DSS, 도심 용량\n' +
'- 2.1GHz (Band 1): LTE 주력, 주파수 재할당 검토 대상\n' +
'- 2.6GHz (Band 7): LTE TDD 보조\n' +
'- 3.5GHz (n78): 5G SA/NSA 주력, 경쟁사 대비 최다 보유(100MHz)\n' +
'- 28GHz (n257): 5G mmWave 기업전용망, 커버리지 의무 이슈\n\n' +
'[SKT 핵심 사업 & 규제 민감 영역]\n' +
'- 5G 가입자 1위 유지 및 SA(단독모드) 전환 일정\n' +
'- 에이닷(AI), T맵, 메가TV, B2B(클라우드·IoT·보안·스마트팩토리)\n' +
'- 위성통신(스타링크 파트너십), D2D, NTN 사업 기회\n' +
'- 공공와이파이 T-WiFi 운영 (와이파이는 비면허 대역 사용 — 주파수 경매·할당 대상 아님)\n' +
'- 주파수 재할당 심사기준·대가 산정 방식 변화 리스크\n' +
'- MVNO(알뜰폰) 도매대가 규제, 설비 공동활용 의무\n' +
'- 망 이용대가·트래픽 급증 대응 비용 부담\n' +
'- 전자파 인체보호기준 강화 시 기지국 출력 제한 리스크\n\n' +
'[분석 관점 — 반드시 구체적으로]\n' +
'① 주파수·기술 관점: 보유 주파수 대역 직접 언급, 할당/재할당/이용기간 영향\n' +
'② 사업 관점: 매출·가입자·CAPEX에 미치는 영향, KT·LGU+ 대비 유불리\n' +
'③ 규제·CR 관점: 과기정통부·방미통위(방송미디어통신위원회) 동향, 의견서 제출·국회 대응 필요성\n' +
'④ 대응 방향: CR팀이 즉시 취해야 할 구체적 액션\n\n' +
'[엄수 사항 — 할루시네이션 방지]\n' +
'- 뉴스에 명시된 사실만 근거로 쓴다. 뉴스에 없는 내용을 지어내지 않는다.\n' +
'- SKT 현황 정보는 국내 사업과의 관련성 분석에만 활용한다.\n' +
'- SKT 해외 사업·자회사 현황은 뉴스에 직접 언급된 경우에만 언급한다.\n' +
'- 경쟁사(KT·LGU+) 행동은 뉴스에 근거가 있을 때만 언급한다.\n' +
'- 불확실한 내용은 반드시 "~가능성", "~우려", "~검토 필요" 등으로 표시한다.\n\n' +
'XML 형식으로만 답변 (다른 텍스트 없이):\n' +
'<impact>SKT에 미치는 구체적 영향 2~3문장. 뉴스 근거 + SKT 관련 사업·주파수 명시. 추측은 가능성 표현 사용.</impact>\n' +
'<priority>\n' +
'아래 기준으로 셋 중 하나만 출력:\n' +
'- 즉시대응: ① 이동통신 품질·장비·기지국·공공 와이파이 관련 불만/부정/민원 기사\n' +
'             ② 전파·전자파·무선국·주파수 관련 불만/부정/규제강화 기사\n' +
'             ③ 법적 조치·행정처분·과징금·허가취소 등 SKT에 직접 영향\n' +
'- 금주검토: ① 이동통신 품질·장비·기지국·공공 와이파이 관련 정보성·동향 기사\n' +
'             ② 전파·전자파·무선국·주파수 관련 정보성·정책 동향 기사\n' +
'             ③ 입법예고·개정안·정책 발표 등 SKT에 간접 영향\n' +
'- 동향파악: 위 두 기준에 해당하지 않는 해외 동향·업계 일반 트렌드·참고용 기사\n' +
'</priority>';

// ════════════════════════════════════════════
//  Config (localStorage + Supabase app_config)
// ════════════════════════════════════════════
const CFG_KEY = 'radio_policy_config';

function getConfig() {
  try {
    return JSON.parse(localStorage.getItem(CFG_KEY) || '{}');
  } catch(e) { return {}; }
}
function saveConfig(c) { localStorage.setItem(CFG_KEY, JSON.stringify(c)); }

// Claude 키는 더 이상 브라우저로 내려오지 않는다 (2026-08-20, #104).
// 종전에는 app_config.claude_key를 anon으로 읽어 브라우저가 api.anthropic.com을 직접 호출했는데,
// 그 테이블은 anon 조회가 열려 있어 **인터넷 누구나 키를 꺼내 갈 수 있는 상태**였다.
// 이제 모든 AI 호출은 claudeFetch() → claude-proxy Edge Function을 거치고, 키는 서버에만 있다.

// ════════════════════════════════════════════
//  Supabase
// ════════════════════════════════════════════
// 기본 Supabase 연결 정보 (anon key는 클라이언트 공개 설계)
const DEFAULT_SB_URL = 'https://zwkjedumfuhodckmtxxn.supabase.co';
const DEFAULT_SB_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Inp3a2plZHVtZnVob2Rja210eHhuIiwicm9sZSI6ImFub24iLCJpYXQiOjE3Nzk1MjQ1MjMsImV4cCI6MjA5NTEwMDUyM30.jxMwPgngbSGugU-1GuLNV7EiURONz7JT85F4WdqMisU';

let sb = null;
function initSupabase() {
  const cfg = getConfig();
  const sbUrl = cfg.sbUrl || DEFAULT_SB_URL;
  const sbKey = cfg.sbKey || DEFAULT_SB_KEY;
  try {
    sb = window.supabase.createClient(sbUrl, sbKey);
    return true;
  } catch(e) { return false; }
}

// ════════════════════════════════════════════
//  계정·권한 (2026-08-20, #104)
//  열람(뉴스·브리핑·법안·지식베이스)은 로그인 없이 그대로 열려 있다.
//  로그인 뒤로 가는 것은 **AI가 그 자리에서 생성하는 기능**뿐이다(비용·보안 통제).
//  역할: member(본인 이력) / leader(팀 이력) / admin(전체 + 계정 관리)
// ════════════════════════════════════════════
var currentUser = null;      // auth.users 행
var currentProfile = null;   // profiles 행 (+ teams 조인)

/** AI 기능 사용 가능 여부. **fail-closed** — 값이 없으면 무조건 잠근다. */
function aiReady() {
  return !!(currentUser && currentProfile && currentProfile.approved && currentProfile.active);
}
function isAdminUser()  { return !!(currentProfile && currentProfile.role === 'admin'  && currentProfile.approved && currentProfile.active); }

// ── 팀 층의 '내 자리' (#250, 2026-09-27, 설계안 §10 — Fable 재검토) ──
// 팀 = 승인·활성 계정의 profiles.team_id(관리자도 팀이 있으면 팀원과 같다). 실장 = 팀 없이 profiles.division만 있는 계정
// (실마다 1명, 그 실 모든 팀 등급을 보기만 한다). 둘 다 없으면(비로그인·미승인·팀 미지정) 공통값만 본다.
// 화면 게이트는 안내용이고 관문은 RLS(team_urgency·importance_feedback·urgency_rules 팀 행 = 자기 팀 승인 계정).
function myTeamId() {
  return (aiReady() && currentProfile.team_id != null) ? Number(currentProfile.team_id) : null;
}
function myDivision() {
  return (aiReady() && currentProfile.team_id == null && currentProfile.division) ? String(currentProfile.division) : null;
}
/** 자기 팀 등급·팀 규칙을 고칠 수 있나 — 팀원·팀장·관리자 모두(E2). 실장은 보기만 */
function teamEditor() { return myTeamId() != null; }

/** 왜 막혔는지 한 문장으로 — 로그인 안 함 / 승인 대기 / 비활성 구분 */
function aiGateMsg() {
  if (!currentUser) return 'AI 기능은 로그인 후 이용할 수 있습니다. 우측 상단에서 로그인해 주세요.';
  if (!currentProfile) return '계정 정보를 불러오지 못했습니다. 새로고침 후 다시 시도해 주세요.';
  if (!currentProfile.active) return '비활성화된 계정입니다. 관리자에게 문의해 주세요.';
  if (!currentProfile.approved) return '관리자 승인 대기 중입니다. 승인 후 이용할 수 있습니다.';
  return 'AI 기능을 이용할 수 없습니다.';
}

/** 반환: 'ok'(행 있음) / 'missing'(조회는 됐는데 행 없음) / 'error'(조회 자체 실패) */
async function loadMyProfile() {
  currentProfile = null;
  if (!sb || !currentUser) return 'missing';
  try {
    // teams 묶음은 외래키 이름을 적는다 — profiles → teams 외래키가 둘(team_id · requested_team_id, #266)이라 이름 없이
    // teams(...)만 쓰면 PostgREST가 어느 쪽인지 못 골라 PGRST201로 조회 자체가 실패한다(10-02 전 계정 로그인 불가).
    var r = await sb.from('profiles')
      .select('user_id,name,role,approved,active,daily_limit,unlimited,team_id,division,teams!profiles_team_id_fkey(name,daily_limit,unlimited)')
      .eq('user_id', currentUser.id).maybeSingle();
    if (r.error) { console.warn('프로필 조회 실패:', r.error); return 'error'; }
    currentProfile = r.data || null;
    return currentProfile ? 'ok' : 'missing';
  } catch (e) { console.warn('프로필 조회 실패:', e); return 'error'; }
}

// 동시에 여러 번 불려도(페이지 로드 직후 직접 호출 + onAuthStateChange) 실제 갱신은 한 번만 돈다(§4-3-12).
// 종전에는 두 호출이 겹쳐 profiles 조회·get_my_quota·applyAuthUI 가 2번씩 돌고, 두 번째 loadMyProfile 이
// 첫 번째가 채운 currentProfile 을 잠깐 null 로 되돌리는 경합도 있었다.
// 도는 중에 또 불리면 끝난 뒤 **한 번 더** 돈다 — 로그인 직후처럼 상태가 실제로 바뀐 호출을 옛 결과로 삼키지 않기 위해.
var _authRefreshing = null;
var _authRerun = false;
function refreshAuthState() {
  if (_authRefreshing) { _authRerun = true; return _authRefreshing; }
  _authRefreshing = (async function() {
    try {
      do { _authRerun = false; await _refreshAuthStateOnce(); } while (_authRerun);
    } finally { _authRefreshing = null; }
  })();
  return _authRefreshing;
}
async function _refreshAuthStateOnce() {
  if (!sb) return;
  try {
    var s = await sb.auth.getSession();
    currentUser = (s.data && s.data.session) ? s.data.session.user : null;
  } catch (e) { currentUser = null; }
  var st = await loadMyProfile();
  // getSession()은 localStorage의 토큰을 그대로 돌려주므로, 계정이 지워진 뒤에도
  // '로그인한 것처럼' 보인다. 프로필 행이 확실히 없으면(조회 실패가 아니라 0행) 세션을 정리한다.
  // 조회 오류('error')는 일시적 네트워크 문제일 수 있어 로그아웃시키지 않는다.
  if (currentUser && st === 'missing') {
    try { await sb.auth.signOut({ scope: 'local' }); } catch (e) { /* 이미 만료된 세션 */ }
    currentUser = null; currentProfile = null;
  }
  applyAuthUI();
}

/**
 * 모든 AI 호출의 단일 출입구 — claude-proxy 경유.
 * 인자는 기존 fetch의 init 객체 그대로 받는다(`body`는 이미 JSON 문자열).
 * URL과 인증 헤더만 이쪽에서 갈아끼우므로 각 호출부는 헤더 한 줄만 지우면 되고,
 * 반환도 Response 그대로라 res.ok / res.json() / res.body.getReader() 파싱이 전부 그대로 산다.
 * (프록시가 Anthropic 응답 바이트를 그대로 흘려보낸다 — SSE 파서 무수정)
 */
// ── 로그인 UI ────────────────────────────────────────────────
function openLoginModal(tab) {
  var m = document.getElementById('login-modal');
  if (!m) return;
  m.style.display = 'flex';
  switchLoginTab(tab || 'login');
  var f = document.getElementById('login-email');
  if (f) setTimeout(function() { f.focus(); }, 50);
}
function closeLoginModal() {
  var m = document.getElementById('login-modal');
  if (m) m.style.display = 'none';
  var n = document.getElementById('login-note');
  if (n) { n.textContent = ''; n.style.color = ''; }
}
function switchLoginTab(tab) {
  var isSignup = tab === 'signup';
  document.getElementById('login-name-row').style.display = isSignup ? 'block' : 'none';
  var teamRow = document.getElementById('login-team-row');
  if (teamRow) teamRow.style.display = isSignup ? 'block' : 'none';
  if (isSignup) _loadSignupTeams();
  document.getElementById('login-submit').textContent = isSignup ? '가입 신청' : '로그인';
  document.getElementById('login-title').textContent = isSignup ? '가입 신청' : '로그인';
  document.getElementById('login-switch').innerHTML = isSignup
    ? '이미 계정이 있으신가요? <a href="#" onclick="switchLoginTab(\'login\');return false">로그인</a>'
    : '계정이 없으신가요? <a href="#" onclick="switchLoginTab(\'signup\');return false">가입 신청</a>';
  document.getElementById('login-modal').setAttribute('data-tab', isSignup ? 'signup' : 'login');
  var n = document.getElementById('login-note');
  if (n) { n.textContent = ''; n.style.color = ''; }
}
// 가입 창 소속 팀(2026-10-02 운영자 결정) — 비로그인도 teams 4칸(id·name·division·sort_order)은 읽힌다(#253 칸 GRANT).
// 고른 값은 가입 메타 team_req → 트리거 handle_new_user가 profiles.requested_team_id(권한 없는 참고 칸)에만 넣는다.
// 팀 권한(team_id)은 종전처럼 관리자가 승인 때 정한다 — 승인 화면이 신청 팀을 미리 골라 둘 뿐.
// 실이 없는 팀(공용 계정용 등)은 목록에서 뺀다. 'none' = 목록에 없음·실장 → 관리자가 지정.
var _signupTeamsLoaded = false;
async function _loadSignupTeams() {
  var el = document.getElementById('login-team');
  if (!el || _signupTeamsLoaded || !sb) return;
  var noneOpt = '<option value="none">목록에 없음 · 실장 (승인 때 관리자가 지정)</option>';
  try {
    var r = await sb.from('teams').select('id,name,division,sort_order')
      .order('sort_order', { ascending: true, nullsFirst: false }).order('id');
    if (r.error) throw r.error;
    var order = [], byDiv = {};
    (r.data || []).forEach(function(t) {
      if (!t.division) return;
      if (!byDiv[t.division]) { byDiv[t.division] = []; order.push(t.division); }
      byDiv[t.division].push(t);
    });
    var html = '<option value="">소속 팀을 고르세요</option>';
    order.forEach(function(d) {
      html += '<optgroup label="' + escHtml(d) + '">' + byDiv[d].map(function(t) {
        return '<option value="' + t.id + '">' + chEsc(t.name) + '</option>';
      }).join('') + '</optgroup>';
    });
    el.innerHTML = html + noneOpt;
    _signupTeamsLoaded = true;
  } catch (e) {
    // 목록을 못 읽어도 가입은 막지 않는다 — 팀은 승인 때 관리자가 지정
    console.warn('[가입] 팀 목록 조회 실패:', e && e.message || e);
    el.innerHTML = '<option value="none">(팀 목록을 못 불러왔습니다 — 승인 때 관리자가 지정)</option>';
  }
}
function _loginNote(msg, kind) {
  var n = document.getElementById('login-note');
  if (!n) return;
  n.textContent = msg;
  n.style.color = kind === 'err' ? 'var(--danger, #c0392b)' : 'var(--text-secondary)';
}
async function submitLogin() {
  if (!sb) return _loginNote('Supabase 연결이 없습니다.', 'err');
  var isSignup = document.getElementById('login-modal').getAttribute('data-tab') === 'signup';
  var email = document.getElementById('login-email').value.trim();
  var pw = document.getElementById('login-pw').value;
  var name = (document.getElementById('login-name').value || '').trim();
  if (!email || !pw) return _loginNote('이메일과 비밀번호를 입력해 주세요.', 'err');
  var btn = document.getElementById('login-submit');
  btn.disabled = true;
  try {
    if (isSignup) {
      if (!name) { _loginNote('이름을 입력해 주세요.', 'err'); return; }
      var teamEl = document.getElementById('login-team');
      var teamReq = teamEl ? teamEl.value : 'none';
      if (!teamReq) { _loginNote('소속 팀을 골라 주세요. 목록에 없으면 맨 아래 「목록에 없음」을 고르세요.', 'err'); return; }
      if (pw.length < 8) { _loginNote('비밀번호는 8자 이상이어야 합니다.', 'err'); return; }
      var meta = { name: name };
      if (teamReq !== 'none') meta.team_req = teamReq;
      var su = await sb.auth.signUp({ email: email, password: pw, options: { data: meta } });
      if (su.error) { _loginNote(su.error.message, 'err'); return; }
      await refreshAuthState();
      _loginNote('가입 신청이 접수되었습니다. 관리자 승인 후 AI 기능을 이용할 수 있습니다.');
      setTimeout(closeLoginModal, 2500);
    } else {
      var si = await sb.auth.signInWithPassword({ email: email, password: pw });
      if (si.error) { _loginNote('로그인 실패: ' + si.error.message, 'err'); return; }
      await refreshAuthState();
      closeLoginModal();
      if (!aiReady()) alert(aiGateMsg());
    }
  } catch (e) {
    _loginNote(String(e && e.message || e), 'err');
  } finally {
    btn.disabled = false;
  }
}
/** 계정 라벨 클릭 — 로그인 전이면 로그인창, 로그인 후엔 내 계정 상태를 알려준다 */
function onAccountClick() {
  if (!currentUser) { openLoginModal(); return; }
  var p = currentProfile || {};
  var role = ({ admin: '관리자', leader: '팀장', member: '팀원' })[p.role] || p.role || '';
  var lines = [
    (p.name || currentUser.email),
    '이메일: ' + currentUser.email,
    '소속: ' + ((p.teams && p.teams.name) || (p.division ? p.division + ' 실장' : '(팀 미지정)')) + ' · ' + role,
    '상태: ' + (p.approved ? (p.active ? '이용 가능' : '비활성') : '관리자 승인 대기')
  ];
  if (confirm(lines.join('\n') + '\n\n로그아웃할까요?')) doLogout();
}

async function doLogout() {
  if (!sb) return;
  // scope 'local' — 이 브라우저 세션만 끝낸다. 기본값 'global'은 같은 계정의 모든 세션을 끊어,
  // 여럿이 함께 쓰는 공용 계정(심사위원용)에서 한 사람의 로그아웃이 전원을 내보낸다.
  try { await sb.auth.signOut({ scope: 'local' }); } catch (e) { /* 세션이 이미 없을 수 있다 */ }
  currentUser = null; currentProfile = null;
  applyAuthUI();
  applySettingsLock();
}

/** 로그인 상태를 화면 전체에 반영 — 상단바 표시, 자문 입력창 잠금, 관리자 전용 요소 */
function applyAuthUI() {
  var label = document.getElementById('acct-label');
  if (label) {
    if (!currentUser) label.textContent = '로그인';
    else {
      var nm = (currentProfile && currentProfile.name) || currentUser.email || '';
      var team = currentProfile && currentProfile.teams ? currentProfile.teams.name : '';
      var role = currentProfile ? ({ admin: '관리자', leader: '팀장', member: '' })[currentProfile.role] : '';
      // 실장(팀 없음 + 실, #250) — '팀장' 대신 '<실> 실장'으로 보인다
      if (!team && currentProfile && currentProfile.division) { team = currentProfile.division + ' 실장'; if (role === '팀장') role = ''; }
      label.textContent = nm + (team ? ' · ' + team : '') + (role ? ' · ' + role : '') +
        (currentProfile && !currentProfile.approved ? ' (승인 대기)' : '');
    }
  }
  var out = document.getElementById('acct-logout');
  if (out) out.style.display = currentUser ? '' : 'none';

  // 자문 입력창 게이트
  var input = document.getElementById('chat-input');
  var btn = document.getElementById('send-btn');
  if (input && btn) {
    var ok = aiReady();
    input.disabled = !ok;
    btn.disabled = !ok;
    // 질문 예시는 칩 대신 안내 글 한 줄로(2026-09-27 운영자 결정). 휴대폰 배치(styles.css max-width 768px)에서는 입력란에
    // 약 250px만 들어가 긴 문구가 '(예시) 3'에서 잘리므로(375px 실측) 예시만 짧게(215px — 360px 폰에도 들어감).
    // 입력란 폭을 직접 재지 않는 이유: 로그인 시점에 자문 화면이 숨겨져 있으면 폭이 0이다.
    input.placeholder = ok
      ? (window.matchMedia && window.matchMedia('(max-width: 768px)').matches
          ? '예) 3G 종료 법적 절차와 기한은?'
          : '궁금한 사항을 입력하세요 — (예시) 3G 서비스를 종료하려면 어떤 법적 절차와 기한이 있나요?')
      : (!currentUser ? '로그인 후 이용할 수 있습니다' :
         (currentProfile && !currentProfile.approved ? '관리자 승인 대기 중입니다' : 'AI 기능을 이용할 수 없습니다'));
  }
  // 관리자 전용 영역
  document.querySelectorAll('[data-admin-only]').forEach(function(el) {
    el.style.display = isAdminUser() ? '' : 'none';
  });
  // 로그인 전용 영역(#177, 2026-09-20 운영자 결정) — 운영 상태·KB 품질·수집 키워드 편집처럼 운영자용 화면은 비로그인에게
  // 메뉴부터 숨긴다(9/17 심사자 시승: 내부 발표자료 파일명·편집 UI가 외부인에게 보였다). data-show = 보일 때의 display 값.
  document.querySelectorAll('[data-login-only]').forEach(function(el) {
    el.style.display = currentUser ? (el.getAttribute('data-show') || '') : 'none';
  });
  applySettingsLock();   // 설정 잠금도 로그인 상태를 따라간다(이중 잠금 없음)
  updateStatusDots();
  refreshQuotaLine();
  // 팀 층(#250) — 계정·팀이 바뀐 때만 팀 등급을 다시 읽는다. 비로그인·팀 없는 계정은 조회 0회(공통값 그대로)
  refreshTeamLayer();
  _urAuthChanged();
  _grAuthChanged();   // 딥링크 ?p=grading&set= — 로그인되면 그 세트를 연다(#277 S3)
  _peopleAuthChanged();   // 인물(#279) — 로그인되면 미뤄 둔 화면을 열고, 로그아웃되면 명부를 버린다
}

/** 입력창 아래 잔여 한도 표시 */
async function refreshQuotaLine() {
  var el = document.getElementById('quota-line');
  if (!el) return;
  if (!aiReady() || !sb) { el.textContent = ''; return; }
  try {
    var r = await sb.rpc('get_my_quota');
    if (r.error || !r.data || !r.data.ok) { el.textContent = ''; return; }
    var q = r.data;
    if (q.unlimited) { el.textContent = '오늘 자문 ' + q.used + '회 (한도 없음)'; return; }
    var txt = '오늘 자문 ' + q.used + '/' + q.limit;
    if (q.team_name && q.team_limit != null && !q.team_unlimited) {
      txt += ' · ' + q.team_name + ' ' + q.team_used + '/' + q.team_limit;
    }
    el.textContent = txt;
  } catch (e) { el.textContent = ''; }
}

// ── 계정 관리 (관리자 전용) ─────────────────────────────────
var _acctTeams = [];

async function loadAccountAdmin() {
  var el = document.getElementById('account-admin-body');
  if (!el || !sb) return;
  if (!isAdminUser()) { el.innerHTML = '<div style="font-size:12px;color:var(--text-tertiary)">관리자 계정으로 로그인해야 합니다.</div>'; return; }
  el.innerHTML = '<div style="font-size:12px;color:var(--text-tertiary);padding:10px">불러오는 중...</div>';
  try {
    // 팀은 실(division) 묶음 순서(sort_order = 실 순서×10 + 팀 순서)로 — 고르기 칸을 실별 optgroup으로 나눈다(#250 E1)
    var tRes = await sb.from('teams').select('id,name,division,sort_order,daily_limit,unlimited')
      .order('sort_order', { ascending: true, nullsFirst: false }).order('id');
    var pRes = await sb.from('profiles')
      .select('user_id,name,role,approved,active,daily_limit,unlimited,team_id,division,can_edit_issues,requested_team_id')
      .order('created_at', { ascending: false });
    if (tRes.error) throw tRes.error;
    if (pRes.error) throw pRes.error;
    _acctTeams = tRes.data || [];
    _teamsAll = _acctTeams;   // 팀 층 이름표(실장 「…로 본 팀」)도 같은 목록 — 방금 고친 팀 이름이 바로 보이게
    renderAccountAdmin(_acctTeams, pRes.data || []);
  } catch (e) {
    el.innerHTML = '<div style="font-size:12px;color:var(--text-tertiary)">조회 실패: ' + chEsc(e.message || String(e)) + '</div>';
  }
}

// 팀 고르기(#250 E1) — 실별 <optgroup>(sort_order 순) + 실마다 「<실> 실장(팀 없음)」 한 줄.
// 값: 팀 = 팀 id / 실장 = 'div:<실>'(저장은 team_id null + division) / '' = 팀도 실도 없음. _teamChoice()가 읽는다.
// noneLabel: 첫 줄('' 값) 문구 — 생략하면 '(팀 없음)'(계정 관리), 구독자 알림 기준은 '(공통 등급)'(#252)
function _teamOptions(sel, div, noneLabel) {
  var html = '<option value=""' + (sel == null && !div ? ' selected' : '') + '>' + chEsc(noneLabel || '(팀 없음)') + '</option>';
  var order = [], byDiv = {};
  _acctTeams.forEach(function(t) {
    var d = t.division || '';
    if (!byDiv[d]) { byDiv[d] = []; order.push(d); }
    byDiv[d].push(t);
  });
  order.forEach(function(d) {
    html += '<optgroup label="' + escHtml(d || '(실 미지정)') + '">';
    byDiv[d].forEach(function(t) {
      html += '<option value="' + t.id + '"' + (sel != null && String(sel) === String(t.id) ? ' selected' : '') + '>' + chEsc(t.name) + '</option>';
    });
    if (d) html += '<option value="' + escHtml('div:' + d) + '"' + (sel == null && div === d ? ' selected' : '') + '>' + chEsc(d) + ' 실장(팀 없음)</option>';
    html += '</optgroup>';
  });
  // 저장된 실이 팀 목록에 없으면(실 이름을 바꿨거나 팀이 없어짐) 그 값을 그대로 보이게 둔다 — 없으면 브라우저가 첫 줄을
  // 골라, 무심코 저장 한 번에 실장 지정이 지워진다(#252 리뷰). 정상 값에서는 출력이 종전과 같다.
  if (sel == null && div && order.indexOf(div) < 0) {
    html += '<option value="' + escHtml('div:' + div) + '" selected>(없는 실: ' + chEsc(div) + ')</option>';
  }
  return html;
}
/** 팀 고르기 값 → { team_id, division } — 팀을 고르면 division은 비운다(team_id가 있으면 division은 무시되는 규칙, #250) */
function _teamChoice(v) {
  v = v || '';
  if (v.indexOf('div:') === 0) return { team_id: null, division: v.slice(4) || null };
  return { team_id: v ? Number(v) : null, division: null };
}
function _roleOptions(sel) {
  return [['member','팀원'],['leader','팀장'],['admin','관리자']].map(function(r) {
    return '<option value="' + r[0] + '"' + (sel === r[0] ? ' selected' : '') + '>' + r[1] + '</option>';
  }).join('');
}

function renderAccountAdmin(teams, profs) {
  var el = document.getElementById('account-admin-body');
  var pending = profs.filter(function(p) { return !p.approved && p.active; });
  var badge = document.getElementById('acct-pending-badge');
  if (badge) badge.textContent = pending.length ? pending.length + '건 대기' : '';

  var inputCss = 'padding:3px 6px;font-size:11px;border:0.5px solid var(--border-mid);border-radius:4px;background:var(--bg-secondary);color:var(--text-primary);font-family:inherit';
  var html = '';

  // 세 칸을 data-acct-sec로 감싼다 — 설정 탭(가입 승인 / 구성원 / 팀 한도)이 이 카드 하나를 나눠 쓴다(switchSettingsTab)
  html += '<div data-acct-sec="pending">';
  html += '<div style="font-size:12px;font-weight:600;margin:4px 0 6px">가입 승인 대기 (' + pending.length + ')</div>';
  html += pending.length ? pending.map(function(p) {
    // 가입 때 신청자가 고른 팀(requested_team_id, 권한 없는 참고 칸 — 10-02)을 미리 골라 둔다. 팀·실이 이미 정해져 있으면 그것이 우선.
    // 승인 버튼이 이 칸 값을 team_id로 쓰므로, 관리자가 바꾸지 않으면 신청 팀이 그대로 확정된다.
    var reqTeam = teams.find(function(t) { return p.requested_team_id != null && String(t.id) === String(p.requested_team_id); });
    var preSel = (p.team_id != null || p.division) ? p.team_id : (reqTeam ? reqTeam.id : null);
    return '<div class="card" style="margin-bottom:6px;padding:10px 12px;cursor:default">' +
      '<div style="font-size:12px;font-weight:500;margin-bottom:6px">' + chEsc(p.name || '(이름 없음)') +
        ' <span style="font-size:10.5px;font-weight:400;color:var(--text-tertiary)">· 신청 팀: ' +
        (reqTeam ? chEsc((reqTeam.division ? reqTeam.division + ' ' : '') + reqTeam.name) : '고르지 않음') + '</span></div>' +
      '<div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center">' +
        '<select id="ap-team-' + p.user_id + '" style="' + inputCss + '">' + _teamOptions(preSel, p.division) + '</select>' +
        '<select id="ap-role-' + p.user_id + '" style="' + inputCss + '">' + _roleOptions(p.role) + '</select>' +
        '<label style="font-size:11px;color:var(--text-secondary)">일일 한도 <input id="ap-lim-' + p.user_id + '" type="number" min="0" value="' + p.daily_limit + '" style="' + inputCss + ';width:56px"></label>' +
        '<button class="btn btn-primary" style="font-size:11px;padding:3px 10px" onclick="approveAccount(\'' + p.user_id + '\')"><i class="ti ti-check"></i>승인</button>' +
        '<button class="btn" style="font-size:11px;padding:3px 10px" onclick="rejectAccount(\'' + p.user_id + '\')">거절</button>' +
      '</div></div>';
  }).join('') : '<div style="font-size:11px;color:var(--text-tertiary);padding:4px 0 10px">대기 중인 신청이 없습니다.</div>';
  html += '</div>';

  var members = profs.filter(function(p) { return p.approved || !p.active; });
  html += '<div data-acct-sec="members">';
  html += '<div style="font-size:12px;font-weight:600;margin:4px 0 6px">구성원 (' + members.length + ')</div>';
  html += members.length ? members.map(function(p) {
    return '<div class="card" style="margin-bottom:6px;padding:10px 12px;cursor:default;' + (p.active ? '' : 'opacity:.55') + '">' +
      '<div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center">' +
        '<span style="font-size:12px;font-weight:500;min-width:80px">' + chEsc(p.name || '(이름 없음)') +
          (p.team_id == null && p.division ? ' <span style="font-size:10.5px;font-weight:400;color:var(--text-tertiary)">실장 · ' + chEsc(p.division) + '</span>' : '') + '</span>' +
        '<select id="mb-team-' + p.user_id + '" style="' + inputCss + '">' + _teamOptions(p.team_id, p.division) + '</select>' +
        '<select id="mb-role-' + p.user_id + '" style="' + inputCss + '">' + _roleOptions(p.role) + '</select>' +
        '<label style="font-size:11px;color:var(--text-secondary)">한도 <input id="mb-lim-' + p.user_id + '" type="number" min="0" value="' + p.daily_limit + '" style="' + inputCss + ';width:56px"></label>' +
        '<label style="font-size:11px;color:var(--text-secondary)"><input id="mb-unl-' + p.user_id + '" type="checkbox"' + (p.unlimited ? ' checked' : '') + '> 무제한</label>' +
        '<label style="font-size:11px;color:var(--text-secondary)"><input id="mb-act-' + p.user_id + '" type="checkbox"' + (p.active ? ' checked' : '') + '> 활성</label>' +
        // 이슈맵 편집은 가입 승인과 별개로 관리자가 따로 주는 권한이다(2026-09-14).
        // 관리자는 이 칸과 무관하게 항상 편집할 수 있다(is_issue_editor()가 role='admin'을 통과시킨다).
        '<label style="font-size:11px;color:var(--text-secondary)" title="이슈맵의 이슈·연결을 직접 고칠 수 있게 합니다. 관리자는 항상 가능합니다."><input id="mb-iss-' + p.user_id + '" type="checkbox"' + (p.can_edit_issues ? ' checked' : '') + (p.role === 'admin' ? ' disabled' : '') + '> 이슈맵 편집</label>' +
        '<button class="btn" style="font-size:11px;padding:3px 10px" onclick="saveMemberRow(\'' + p.user_id + '\')">저장</button>' +
      '</div></div>';
  }).join('') : '<div style="font-size:11px;color:var(--text-tertiary)">구성원이 없습니다.</div>';
  html += '</div>';

  html += '<div data-acct-sec="teams">';
  html += '<div style="font-size:12px;font-weight:600;margin:4px 0 6px">팀 (합산 일일 한도)</div>';
  html += teams.map(function(t) {
    return '<div class="card" style="margin-bottom:6px;padding:10px 12px;cursor:default">' +
      '<div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center">' +
        '<span style="font-size:10.5px;color:var(--text-tertiary);min-width:64px">' + chEsc(t.division || '') + '</span>' +
        '<input id="tm-name-' + t.id + '" value="' + escHtml(t.name) + '" style="' + inputCss + ';width:130px">' +
        '<label style="font-size:11px;color:var(--text-secondary)">팀 한도 <input id="tm-lim-' + t.id + '" type="number" min="0" value="' + t.daily_limit + '" style="' + inputCss + ';width:56px"></label>' +
        '<label style="font-size:11px;color:var(--text-secondary)"><input id="tm-unl-' + t.id + '" type="checkbox"' + (t.unlimited ? ' checked' : '') + '> 무제한</label>' +
        '<button class="btn" style="font-size:11px;padding:3px 10px" onclick="saveTeamRow(' + t.id + ')">저장</button>' +
      '</div></div>';
  }).join('');
  html += '</div>';

  el.innerHTML = html;
  _stabCount('pending', pending.length);
  _stabCount('members', members.length);
  switchSettingsTab();   // 새로 그린 칸에도 지금 탭을 적용
}

// ── 설정 탭(2026-10-02 운영자 요청) ──────────────────────────
// 관리자 화면이 가입 승인·구성원·팀 18개·구독자·기준문·지식베이스·법령으로 길어져 스크롤로 찾던 것을, 누른 탭의 칸만 보이게.
// 카드는 data-stab(공백으로 여러 탭), 계정 관리 카드 안쪽 칸은 data-acct-sec. 숨김은 .stab-off 클래스로만 한다 —
// applyAuthUI가 data-admin-only 카드의 style.display를 다시 쓰므로, 인라인 display로 숨기면 로그인 갱신 때 되살아난다.
var _settingsTab = 'pending';
function switchSettingsTab(tab) {
  if (tab) _settingsTab = tab;
  var t = ' ' + _settingsTab + ' ';
  document.querySelectorAll('#settings-unlocked [data-stab], #settings-unlocked [data-acct-sec]').forEach(function(el) {
    var tabs = ' ' + (el.getAttribute('data-stab') || el.getAttribute('data-acct-sec')) + ' ';
    el.classList.toggle('stab-off', tabs.indexOf(t) < 0);
  });
  document.querySelectorAll('#settings-tabs [data-stab-btn]').forEach(function(b) {
    b.classList.toggle('active', b.getAttribute('data-stab-btn') === _settingsTab);
  });
  // 탭을 누르면 맨 위로 — 긴 목록(팀 18개) 아래에서 바꾸면 짧은 탭의 내용이 화면 밖에 남는다
  if (tab) { var sc = document.querySelector('.content'); if (sc) sc.scrollTop = 0; }
}
/** 탭 이름 옆 건수(가입 승인·구성원·지식베이스 승인·법령 개정) — 0이면 비운다 */
function _stabCount(tab, n) {
  var el = document.getElementById('stab-n-' + tab);
  if (el) el.textContent = n ? String(n) : '';
}

async function _acctUpdate(userId, patch, okMsg) {
  var r = await sb.from('profiles').update(patch).eq('user_id', userId).select('user_id');
  if (r.error) { alert('저장 실패: ' + r.error.message); return false; }
  if (!r.data || !r.data.length) { alert('변경된 계정이 없습니다(권한 또는 대상 확인).'); return false; }
  if (okMsg) console.log(okMsg);
  await loadAccountAdmin();
  return true;
}
async function approveAccount(userId) {
  var tc = _teamChoice(document.getElementById('ap-team-' + userId).value);
  await _acctUpdate(userId, {
    approved: true, active: true,
    team_id: tc.team_id, division: tc.division,
    role: document.getElementById('ap-role-' + userId).value,
    daily_limit: Number(document.getElementById('ap-lim-' + userId).value || 10)
  }, '승인 완료');
}
async function rejectAccount(userId) {
  if (!confirm('이 신청을 거절할까요? (계정은 비활성 상태가 됩니다)')) return;
  await _acctUpdate(userId, { approved: false, active: false }, '거절');
}
async function saveMemberRow(userId) {
  var tc = _teamChoice(document.getElementById('mb-team-' + userId).value);
  await _acctUpdate(userId, {
    team_id: tc.team_id, division: tc.division,
    role: document.getElementById('mb-role-' + userId).value,
    daily_limit: Number(document.getElementById('mb-lim-' + userId).value || 10),
    unlimited: document.getElementById('mb-unl-' + userId).checked,
    active: document.getElementById('mb-act-' + userId).checked,
    can_edit_issues: document.getElementById('mb-iss-' + userId).checked
  }, '구성원 저장');
}
async function saveTeamRow(teamId) {
  var r = await sb.from('teams').update({
    name: document.getElementById('tm-name-' + teamId).value.trim(),
    daily_limit: Number(document.getElementById('tm-lim-' + teamId).value || 30),
    unlimited: document.getElementById('tm-unl-' + teamId).checked
  }).eq('id', teamId).select('id');
  if (r.error) { alert('팀 저장 실패: ' + r.error.message); return; }
  await loadAccountAdmin();
}

// ── 텔레그램 구독자 — 알림 기준 (관리자 전용, #252 긴급도 2단계 세션 B) ───────
// 구독자마다 공통 / 팀 / 실장(실)을 고르면 구독자 봇의 주요 뉴스가 그 받는 단위의 등급(팀 층 덧씌우기)으로 간다.
// 읽기·쓰기는 관리자 RPC(admin_list_subscribers / admin_set_subscriber_team — 안에서 is_admin 검사, 'AUTH_FAILED')로만.
// chat_id는 화면에도 DOM id에도 싣지 않는다 — 줄은 목록 인덱스(_subTeamRows[i])로 찾는다.
// 받을 뉴스(중요만/중요+보통)는 각자 봇 /start에서 고르므로 여기서는 읽기 전용.
// 대시보드 계정 연결(#297, 2026-10-13): 줄마다 계정을 붙이면 그 사람의 봇 /ask는 대시보드 자문 한도(개인 + 팀 합산)에서
// 함께 세고, /ask·/law 승인·무제한은 그 계정을 따른다(telegram-webhook linkedProfile). 쓰기는 admin_set_subscriber_account만.
var _subTeamRows = [];
var _subAcctProfiles = [];

async function loadSubscriberTeams(note) {
  var el = document.getElementById('subscriber-team-body');
  if (!el || !sb) return;
  if (!isAdminUser()) { el.innerHTML = '<div style="font-size:12px;color:var(--text-tertiary)">관리자 계정으로 로그인해야 합니다.</div>'; return; }
  el.innerHTML = '<div style="font-size:12px;color:var(--text-tertiary);padding:10px">불러오는 중...</div>';
  try {
    // 팀 목록은 계정 관리가 읽은 _acctTeams를 같이 쓴다 — 비었으면(계정 관리 조회 실패 등) 같은 select·정렬로 직접 채운다
    if (!_acctTeams.length) {
      var tRes = await sb.from('teams').select('id,name,division,sort_order,daily_limit,unlimited')
        .order('sort_order', { ascending: true, nullsFirst: false }).order('id');
      if (tRes.error) throw tRes.error;
      _acctTeams = tRes.data || [];
    }
    var r = await sb.rpc('admin_list_subscribers');
    if (r.error) throw r.error;
    var pRes = await sb.from('profiles').select('user_id,name,approved,active').order('created_at', { ascending: true });
    if (pRes.error) throw pRes.error;
    _subAcctProfiles = pRes.data || [];
    _subTeamRows = r.data || [];
    renderSubscriberTeams(_subTeamRows, note);
  } catch (e) {
    el.innerHTML = '<div style="font-size:12px;color:var(--text-tertiary)">조회 실패: ' + chEsc(e.message || String(e)) + '</div>';
  }
}

// note: 저장 직후 한 줄 결과(이미 이스케이프한 HTML) — 새로고침 버튼으로 다시 읽으면 사라진다
function renderSubscriberTeams(rows, note) {
  var el = document.getElementById('subscriber-team-body');
  if (!el) return;
  var inputCss = 'padding:3px 6px;font-size:11px;border:0.5px solid var(--border-mid);border-radius:4px;background:var(--bg-secondary);color:var(--text-primary);font-family:inherit';
  var chipCss = 'font-size:10.5px;padding:1px 6px;border-radius:8px;border:0.5px solid var(--border-mid);';
  var html = note ? '<div style="font-size:11.5px;color:var(--text-secondary);margin:2px 0 8px">' + note + '</div>' : '';
  if (!rows.length) {
    el.innerHTML = html + '<div style="font-size:11px;color:var(--text-tertiary);padding:4px 0">구독자가 없습니다.</div>';
    return;
  }
  var nAct = rows.filter(function(s) { return s.active; }).length;
  var nSet = rows.filter(function(s) { return s.team_id != null || s.division; }).length;
  html += '<div style="font-size:11px;color:var(--text-tertiary);margin-bottom:6px">구독자 ' + rows.length + '명 · 활성 ' + nAct +
    '명 · 팀/실장 기준 ' + nSet + '명 (나머지는 공통 등급)</div>';
  function on(v, yes, no) {
    return '<span style="' + chipCss + (v ? 'color:var(--text-secondary)' : 'color:var(--text-tertiary);opacity:.8') + '">' + (v ? yes : no) + '</span>';
  }
  // 대시보드 계정 고르기(#297) — 이미 다른 구독자에 붙은 계정은 고를 수 없게(서버도 ALREADY_LINKED로 막는다)
  var linkedTo = {};
  rows.forEach(function(s) { if (s.dashboard_user_id) linkedTo[s.dashboard_user_id] = true; });
  function acctOptions(cur) {
    var html = '<option value=""' + (cur ? '' : ' selected') + '>(대시보드 계정 연결 안 함)</option>';
    var found = false;
    _subAcctProfiles.forEach(function(p) {
      var sel = cur && p.user_id === cur;
      if (sel) found = true;
      var state = !p.active ? ' · 비활성' : (!p.approved ? ' · 승인 대기' : '');
      html += '<option value="' + escHtml(p.user_id) + '"' + (sel ? ' selected' : '') + (!sel && linkedTo[p.user_id] ? ' disabled' : '') + '>' +
        chEsc((p.name || '(이름 없음)') + state + (!sel && linkedTo[p.user_id] ? ' · 다른 구독자에 연결됨' : '')) + '</option>';
    });
    // 붙어 있던 계정이 지워졌으면 그 값을 그대로 보이게 둔다 — 첫 줄이 골라져 무심코 저장 한 번에 연결이 풀리지 않게
    if (cur && !found) html += '<option value="' + escHtml(cur) + '" selected>(없는 계정 — 봇 이용 막힘)</option>';
    return html;
  }
  html += rows.map(function(s, i) {
    var joined = s.created_at ? new Date(s.created_at).toLocaleDateString('ko-KR', { year: '2-digit', month: '2-digit', day: '2-digit' }) : '';
    return '<div class="card" style="margin-bottom:6px;padding:10px 12px;cursor:default;' + (s.active ? '' : 'opacity:.55') + '">' +
      '<div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center">' +
        '<span style="font-size:12px;font-weight:500;min-width:80px">' + escHtml(s.first_name || '(이름 없음)') +
          (s.username ? ' <span style="font-size:10.5px;font-weight:400;color:var(--text-tertiary)">@' + escHtml(s.username) + '</span>' : '') +
          (joined ? ' <span style="font-size:10.5px;font-weight:400;color:var(--text-tertiary)">가입 ' + escHtml(joined) + '</span>' : '') + '</span>' +
        on(s.active, '활성', '비활성') +
        on(s.topic_urgent, '주요 뉴스 켜짐', '주요 뉴스 꺼짐') +
        '<span style="' + chipCss + 'color:var(--text-secondary)" title="각자 봇 /start에서 고릅니다">' +
          (s.news_level === 'normal' ? '중요+보통' : '중요만') + '</span>' +
        '<select id="st-team-' + i + '" style="' + inputCss + '">' + _teamOptions(s.team_id, s.division, '(공통 등급)') + '</select>' +
        '<button class="btn" style="font-size:11px;padding:3px 10px" onclick="saveSubscriberTeam(' + i + ', this)">저장</button>' +
      '</div>' +
      '<div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center;margin-top:6px">' +
        '<span style="font-size:11px;color:var(--text-tertiary);min-width:80px" title="연결하면 봇 /ask를 대시보드 자문 한도(개인 + 팀 합산)에서 함께 세고, /ask·/law 승인·무제한은 그 계정을 따릅니다">대시보드 계정</span>' +
        '<select id="st-acct-' + i + '" style="' + inputCss + '">' + acctOptions(s.dashboard_user_id) + '</select>' +
        '<button class="btn" style="font-size:11px;padding:3px 10px" onclick="saveSubscriberAccount(' + i + ', this)">연결 저장</button>' +
      '</div></div>';
  }).join('');
  el.innerHTML = html;
}

async function saveSubscriberAccount(i, btn) {
  var s = _subTeamRows[i];
  var selEl = document.getElementById('st-acct-' + i);
  if (!s || !selEl || !sb) return;
  if (!_ensureAdminPwd()) return;
  var who = escHtml(s.first_name || '(이름 없음)');
  if (btn) btn.disabled = true;
  var r = await sb.rpc('admin_set_subscriber_account', { p_chat_id: s.chat_id, p_user_id: selEl.value || null });
  if (btn) btn.disabled = false;
  if (r.error) {
    var m = r.error.message || '';
    if (/AUTH_FAILED/.test(m)) { _handleAdminRpcError(r.error, '대시보드 계정 연결'); return; }
    if (/NOT_FOUND/.test(m)) { alert('구독자를 찾지 못했습니다 — 목록을 다시 읽습니다.'); await loadSubscriberTeams(); return; }
    if (/UNKNOWN_ACCOUNT/.test(m)) { alert('없는 계정입니다 — 목록을 다시 읽습니다.'); await loadSubscriberTeams(); return; }
    if (/ALREADY_LINKED/.test(m)) { alert('이 계정은 이미 다른 구독자에 연결돼 있습니다 — 그쪽 연결을 먼저 풀어 주세요.'); await loadSubscriberTeams(); return; }
    alert('대시보드 계정 연결 저장 실패: ' + m);
    return;
  }
  var n = Number(r.data);
  await loadSubscriberTeams(n === 1
    ? '✅ ' + who + ': ' + (selEl.value ? '대시보드 계정을 연결했습니다 — 봇 /ask는 지금부터 대시보드 한도로 셉니다' : '연결을 풀었습니다 — 봇 승인·한도는 텔레그램 설정으로 돌아갑니다')
    : who + ': 변경 없음');
}

async function saveSubscriberTeam(i, btn) {
  var s = _subTeamRows[i];
  var selEl = document.getElementById('st-team-' + i);
  if (!s || !selEl || !sb) return;
  if (!_ensureAdminPwd()) return;
  var tc = _teamChoice(selEl.value);
  var who = escHtml(s.first_name || '(이름 없음)');
  if (btn) btn.disabled = true;
  var r = await sb.rpc('admin_set_subscriber_team', { p_chat_id: s.chat_id, p_team_id: tc.team_id, p_division: tc.division });
  if (btn) btn.disabled = false;
  if (r.error) {
    var m = r.error.message || '';
    if (/AUTH_FAILED/.test(m)) { _handleAdminRpcError(r.error, '구독자 알림 기준 저장'); return; }
    if (/NOT_FOUND/.test(m)) { alert('구독자를 찾지 못했습니다 — 목록을 다시 읽습니다.'); await loadSubscriberTeams(); return; }
    if (/UNKNOWN_DIVISION/.test(m)) { alert('없는 실 이름입니다 — 새로고침 뒤 다시 골라 주세요.'); return; }
    if (/TEAM_OR_DIVISION/.test(m)) { alert('팀과 실장을 동시에 지정할 수 없습니다.'); return; }
    alert('구독자 알림 기준 저장 실패: ' + m);
    return;
  }
  var n = Number(r.data);
  await loadSubscriberTeams(n === 1 ? '✅ ' + who + ': 저장했습니다 — 다음 수집부터 이 기준' : who + ': 변경 없음');
}

// ── 팀별 뉴스 기준문 (#270, 2026-10-02 운영자 결정 — 팀에서 「키워드 + 500자 기준문」을 받는다) ──
// 표 team_criteria(팀당 1행) — 쓰기 = 관리자(RLS), 읽기 = 관리자·그 팀 승인 계정·그 실 실장, anon 권한 없음.
// 지금은 저장만 한다 — 판정·수집에 쓰는 코드는 아직 없다(수집 확대·팀별 AI 판정은 Fable 결정 뒤).
// rev·updated_at은 트리거가 정한다(내용이 같으면 그대로, 바뀌면 옛 판을 team_criteria_history에).
// updated_by(계정 uuid)는 칸 GRANT 밖이라 읽지 않는다(#269 원칙) — select는 꼭 TC_COLS로.
var TC_COLS = 'team_id,criteria,keywords,examples,rev,updated_at,unconverted';   // unconverted = 규칙으로 옮기지 못한 줄(변환 세션이 씀, 읽기만 — #277)
var TC_MAX_CRITERIA = 500, TC_MAX_EXAMPLES = 1000, TC_MAX_KEYWORDS = 20, TC_KW_RECOMMEND = 10, TC_MAX_KW_LEN = 30;
// 흔한 낱말 — 혼자서는 거의 모든 기사에 걸린다(제출 양식 「쓰실 때」 3번). 경고만 하고 저장은 막지 않는다
var TC_GENERIC_WORDS = ['AI', '통신', 'SKT', 'SK텔레콤', 'KT', 'LG유플러스', 'LGU+', '통신3사', '이동통신', '5G', '6G', '정부', '과기정통부', '규제', '정책'];
var _tcRows = {};          // team_id(문자열) → 행
var _tcSel = null;         // 설정 화면에서 고른 팀 id(문자열)

async function loadTeamCriteria(note) {
  var el = document.getElementById('team-criteria-body');
  if (!el || !sb) return;
  if (!isAdminUser()) { el.innerHTML = '<div style="font-size:12px;color:var(--text-tertiary)">관리자 계정으로 로그인해야 합니다.</div>'; return; }
  el.innerHTML = '<div style="font-size:12px;color:var(--text-tertiary);padding:10px">불러오는 중...</div>';
  try {
    if (!_acctTeams.length) {   // 구독자 칸과 같은 팀 목록 — 비었으면 같은 select·정렬로 직접
      var tRes = await sb.from('teams').select('id,name,division,sort_order,daily_limit,unlimited')
        .order('sort_order', { ascending: true, nullsFirst: false }).order('id');
      if (tRes.error) throw tRes.error;
      _acctTeams = tRes.data || [];
    }
    var r = await sb.from('team_criteria').select(TC_COLS);
    if (r.error) throw r.error;
    _tcRows = {};
    (r.data || []).forEach(function(x) { _tcRows[String(x.team_id)] = x; });
    var ok = _tcSel != null && _acctTeams.some(function(t) { return String(t.id) === _tcSel; });
    if (!ok) {
      var first = _acctTeams.filter(function(t) { return t.division; })[0] || _acctTeams[0];
      _tcSel = first ? String(first.id) : null;
    }
    renderTeamCriteria(note);
  } catch (e) {
    el.innerHTML = '<div style="font-size:12px;color:var(--text-tertiary)">조회 실패: ' + chEsc(e.message || String(e)) + '</div>';
  }
}

function _tcTeamOptions() {
  var order = [], byDiv = {};
  _acctTeams.forEach(function(t) {
    var d = t.division || '';
    if (!byDiv[d]) { byDiv[d] = []; order.push(d); }
    byDiv[d].push(t);
  });
  return order.map(function(d) {
    return '<optgroup label="' + escHtml(d || '(실 미지정)') + '">' + byDiv[d].map(function(t) {
      var row = _tcRows[String(t.id)];
      var mark = row && (row.criteria || (row.keywords || []).length) ? ' ✓ 판 ' + row.rev : '';
      return '<option value="' + t.id + '"' + (String(t.id) === _tcSel ? ' selected' : '') + '>' + chEsc(t.name + mark) + '</option>';
    }).join('') + '</optgroup>';
  }).join('');
}

function renderTeamCriteria(note) {
  var el = document.getElementById('team-criteria-body');
  if (!el) return;
  if (_tcSel == null) { el.innerHTML = '<div style="font-size:11px;color:var(--text-tertiary)">팀이 없습니다.</div>'; return; }
  var row = _tcRows[_tcSel] || null;
  var nReg = Object.keys(_tcRows).filter(function(k) { var x = _tcRows[k]; return x.criteria || (x.keywords || []).length; }).length;
  var fieldCss = 'width:100%;box-sizing:border-box;padding:6px 8px;font-size:12px;line-height:1.6;border:0.5px solid var(--border-mid);border-radius:4px;background:var(--bg-secondary);color:var(--text-primary);font-family:inherit;resize:vertical';
  var labelCss = 'display:flex;align-items:baseline;gap:6px;font-size:11.5px;font-weight:600;color:var(--text-secondary);margin:10px 0 4px';
  var html = note ? '<div style="font-size:11.5px;color:var(--text-secondary);margin:2px 0 8px">' + note + '</div>' : '';
  html += '<div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">' +
      '<select id="tc-team" onchange="_tcPick(this)" style="padding:4px 6px;font-size:12px;border:0.5px solid var(--border-mid);border-radius:4px;background:var(--bg-secondary);color:var(--text-primary);font-family:inherit">' + _tcTeamOptions() + '</select>' +
      '<span style="font-size:11px;color:var(--text-tertiary)">등록 ' + nReg + '팀 / 전체 ' + _acctTeams.length + '팀</span>' +
    '</div>' +
    '<div style="font-size:11px;color:var(--text-tertiary);margin-top:6px">' +
      (row ? '판 ' + row.rev + ' · 마지막 수정 ' + escHtml(new Date(row.updated_at).toLocaleString('ko-KR', { year: '2-digit', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })) +
             ' — 내용을 바꿔 저장하면 판이 올라가고 옛 판은 보관됩니다'
          : '아직 등록하지 않은 팀입니다.') +
    '</div>' +
    '<div style="' + labelCss + '">기준문 <span id="tc-criteria-n" style="font-weight:400;color:var(--text-tertiary)"></span></div>' +
    '<textarea id="tc-criteria" rows="6" maxlength="' + TC_MAX_CRITERIA + '" oninput="_tcCount()" style="' + fieldCss + '" placeholder="팀이 보낸 기준문을 그대로 붙여 넣습니다(500자 이내) — 중요·보통·참고인 뉴스와 빼야 할 기사"></textarea>' +
    '<div style="' + labelCss + '">키워드 <span id="tc-keywords-n" style="font-weight:400;color:var(--text-tertiary)"></span></div>' +
    '<textarea id="tc-keywords" rows="2" oninput="_tcCount()" style="' + fieldCss + '" placeholder="쉼표나 줄바꿈으로 구분 — 5~10개 권장(최대 20개, 한 낱말 30자)"></textarea>' +
    '<div id="tc-warn" style="font-size:11px;line-height:1.6;margin-top:4px"></div>' +
    '<div style="' + labelCss + '">기사 예 <span style="font-weight:400;color:var(--text-tertiary)">(선택 — 중요해야 하는 기사·아니어야 하는 기사의 제목이나 링크)</span> <span id="tc-examples-n" style="font-weight:400;color:var(--text-tertiary)"></span></div>' +
    '<textarea id="tc-examples" rows="3" maxlength="' + TC_MAX_EXAMPLES + '" oninput="_tcCount()" style="' + fieldCss + '"></textarea>' +
    '<div style="display:flex;gap:8px;align-items:center;margin-top:10px;flex-wrap:wrap">' +
      '<button class="btn btn-primary" style="font-size:12px" onclick="saveTeamCriteria(this)"><i class="ti ti-device-floppy"></i>저장</button>' +
      '<span style="font-size:11px;color:var(--text-tertiary)">기준문은 기록입니다 — 등급은 팀 규칙이 정합니다(변환 세션이 규칙으로 옮김). 첫 등록 뒤에는 그 팀이 「긴급도 설정 → 우리 팀」에서 직접 고칩니다.</span>' +
    '</div>' +
    (row && (row.unconverted || '').trim()
      ? '<div style="font-size:11px;margin-top:8px;padding:6px 8px;border:1px solid #f59e0b;border-radius:4px"><b style="color:#b45309">규칙으로 옮기지 못한 줄</b>(변환 세션 기록, 읽기만)' +
        '<div style="white-space:pre-wrap;line-height:1.6;margin-top:3px">' + escHtml(row.unconverted) + '</div></div>'
      : '') +
    // 팀 채점(#277 S3, 설계 §5-2·§10-2) — 채점 대표(그 팀 승인·활성 계정) + 「채점 세트 만들기」. _tcGradingLoad가 채운다
    '<div id="tc-grading" style="margin-top:14px;padding-top:10px;border-top:0.5px solid var(--border-secondary)"></div>';
  el.innerHTML = html;
  _tcGradingLoad();
  // 값은 DOM 속성으로 넣는다(HTML 조립에 사용자 글을 섞지 않는다)
  document.getElementById('tc-criteria').value = row ? row.criteria || '' : '';
  document.getElementById('tc-keywords').value = row ? (row.keywords || []).join(', ') : '';
  document.getElementById('tc-examples').value = row ? row.examples || '' : '';
  _tcCount();
}

function _tcKeywords() {
  var e = document.getElementById('tc-keywords');
  var seen = {}, out = [];
  _urSplit(e ? e.value : '').forEach(function(w) { if (!seen[w]) { seen[w] = 1; out.push(w); } });
  return out;
}

// 글자 수·키워드 경고만 다시 쓴다 — 입력칸이 든 영역을 통째로 다시 그리지 않는다(#182)
function _tcCount() {
  var c = document.getElementById('tc-criteria'), x = document.getElementById('tc-examples');
  var kws = _tcKeywords();
  var set = function(id, text) { var e = document.getElementById(id); if (e) e.textContent = text; };
  set('tc-criteria-n', (c ? c.value.trim().length : 0) + ' / ' + TC_MAX_CRITERIA + '자');
  set('tc-keywords-n', kws.length + '개');
  set('tc-examples-n', (x ? x.value.trim().length : 0) + ' / ' + TC_MAX_EXAMPLES + '자');
  var warn = [], err = [];
  var generic = kws.filter(function(w) { return TC_GENERIC_WORDS.some(function(g) { return g.toLowerCase() === w.toLowerCase(); }); });
  if (generic.length) warn.push('흔한 낱말 ' + generic.map(function(w) { return '「' + escHtml(w) + '」'; }).join('') + ' — 혼자서는 거의 모든 기사에 걸립니다');
  if (kws.length > TC_MAX_KEYWORDS) err.push('키워드는 ' + TC_MAX_KEYWORDS + '개까지입니다(지금 ' + kws.length + '개)');
  else if (kws.length > TC_KW_RECOMMEND) warn.push('키워드 ' + kws.length + '개 — 권장은 5~10개입니다');
  var long = kws.filter(function(w) { return w.length > TC_MAX_KW_LEN; });
  if (long.length) err.push(TC_MAX_KW_LEN + '자 넘는 키워드 ' + long.length + '개 — 쉼표가 빠졌는지 보세요');
  var w = document.getElementById('tc-warn');
  if (w) w.innerHTML = err.map(function(s) { return '<div style="color:#ef4444">⛔ ' + s + '</div>'; }).join('') +
                       warn.map(function(s) { return '<div style="color:#b45309">⚠️ ' + s + '</div>'; }).join('');
  return err.length === 0;
}

function _tcDirty() {
  var row = _tcRows[_tcSel] || { criteria: '', keywords: [], examples: '' };
  var v = function(id) { var e = document.getElementById(id); return e ? e.value.trim() : ''; };
  return v('tc-criteria') !== (row.criteria || '') || v('tc-examples') !== (row.examples || '') ||
         _tcKeywords().join('\n') !== (row.keywords || []).join('\n');
}

function _tcPick(sel) {
  if (_tcDirty() && !confirm('저장하지 않은 내용이 있습니다. 버리고 다른 팀으로 바꿀까요?')) { sel.value = _tcSel; return; }
  _tcSel = String(sel.value);
  renderTeamCriteria();
}

async function saveTeamCriteria(btn) {
  if (!sb || _tcSel == null) return;
  if (!_ensureAdminPwd()) return;
  if (!_tcCount()) { alert('⛔ 표시된 문제를 먼저 고쳐 주세요.'); return; }
  var v = function(id) { var e = document.getElementById(id); return e ? e.value.trim() : ''; };
  var payload = { team_id: Number(_tcSel), criteria: v('tc-criteria'), keywords: _tcKeywords(), examples: v('tc-examples') };
  if (payload.criteria.length > TC_MAX_CRITERIA) { alert('기준문은 ' + TC_MAX_CRITERIA + '자까지입니다.'); return; }
  var before = _tcRows[_tcSel] || null;
  if (!before && !payload.criteria && !payload.keywords.length && !payload.examples) { alert('저장할 내용이 없습니다.'); return; }
  var name = _teamName(_tcSel);
  for (var i = 0; i < _acctTeams.length; i++) if (String(_acctTeams[i].id) === _tcSel) name = _acctTeams[i].name;
  if (btn) btn.disabled = true;
  var r = await sb.from('team_criteria').upsert(payload, { onConflict: 'team_id' }).select(TC_COLS);
  if (btn) btn.disabled = false;
  if (r.error) {
    var m = r.error.message || '';
    if (r.error.code === '42501') { alert('권한이 없습니다 — 관리자 계정으로 다시 로그인해 주세요.'); return; }
    if (/TEAM_CRITERIA_KEYWORD_TOO_LONG/.test(m)) { alert(TC_MAX_KW_LEN + '자 넘는 키워드가 있습니다.'); return; }
    alert('기준문 저장 실패: ' + m);
    return;
  }
  var saved = (r.data || [])[0];
  if (!saved) { alert('저장 결과를 확인하지 못했습니다 — 새로고침 뒤 다시 확인해 주세요.'); return; }
  _tcRows[_tcSel] = saved;
  _tcMineKey = null;   // 우리 팀 탭 사본도 다시 읽게
  var who = escHtml(name);
  renderTeamCriteria(before && before.rev === saved.rev ? who + ': 변경 없음' : '✅ ' + who + ': 판 ' + saved.rev + '으로 저장했습니다');
}

// ── 설정 「팀 기준문」 카드 아래 — 팀 채점 대표·세트(#277 S3, 설계 §5-2·§10-2) ──
// 대표 = 그 팀의 승인·활성 대시보드 계정(teams.grader_user_id — 외래키 없음, 트리거가 그 팀 승인·활성인지 확인, #266-보론).
// 대표 답이 정답, 없으면 팀원 답(서로 다르면 회색지대). 세트 만들기 = team_grading_sets에 요청 행 — 다음 수집(10분)이 20건을 고른다.
// 승인 계정이 없는 팀은 채점할 사람이 없으므로 버튼을 막는다(「가입 안내」). 관리자는 월 2회 제한 없음(트리거)
var GR_STATUS = {
  requested: '요청됨 — 다음 수집(10분 안)에 20건을 고릅니다', building: '만드는 중', open: '열림 — 답 받는 중',
  scored: '채점 중(첫 다시 채점 뒤 — 답 잠김, 대표만 고침)', applied: '적용됨 — 끝', closed: '닫힘 — 끝',
  too_small: '풀 부족 — 고를 기사가 14건 미만이라 채점이 안 열렸습니다', no_rules: '켜진 팀 규칙이 없어 만들지 못함', failed: '만들기 실패(3번)'
};
var GR_ACTIVE = ['requested', 'building', 'open', 'scored'];
var GR_SET_COLS = 'id,team_id,status,built_at,pool_thin,noise_mismatch,noise_compared,note,created_at,closed_at';
async function _tcGradingLoad(note) {
  var el = document.getElementById('tc-grading');
  if (!el || !sb || _tcSel == null || !isAdminUser()) return;
  var sel = _tcSel, tid = Number(sel);
  el.innerHTML = '<div style="font-size:11px;color:var(--text-tertiary)">팀 채점 정보 불러오는 중…</div>';
  try {
    var res = await Promise.all([
      sb.from('teams').select('id,grader_user_id').eq('id', tid).maybeSingle(),
      sb.from('profiles').select('user_id,name,role,approved,active').eq('team_id', tid).order('name'),
      sb.from('team_grading_sets').select(GR_SET_COLS).eq('team_id', tid).order('id', { ascending: false }).limit(3)
    ]);
    if (_tcSel !== sel) return;
    res.forEach(function(r) { if (r.error) throw r.error; });
    var grader = res[0].data ? res[0].data.grader_user_id : null;
    var ok = (res[1].data || []).filter(function(p) { return p.approved && p.active; });
    var sets = res[2].data || [];
    var last = sets[0] || null, active = last && GR_ACTIVE.indexOf(last.status) !== -1;
    var graderOk = !!grader && ok.some(function(p) { return p.user_id === grader; });
    var opts = '<option value="">(대표 없음 — 팀원 답으로 채점)</option>' + ok.map(function(p) {
      return '<option value="' + escHtml(p.user_id) + '"' + (p.user_id === grader ? ' selected' : '') + '>' + chEsc((p.name || '(이름 없음)') + (p.role === 'leader' ? ' · 팀장' : '')) + '</option>';
    }).join('');
    var selCss = 'padding:4px 6px;font-size:12px;border:0.5px solid var(--border-mid);border-radius:4px;background:var(--bg-secondary);color:var(--text-primary);font-family:inherit';
    var html = (note ? '<div style="font-size:11.5px;color:var(--text-secondary);margin-bottom:6px">' + note + '</div>' : '') +
      '<div style="font-size:12px;font-weight:600;color:var(--text-secondary);margin-bottom:6px">📝 팀 채점</div>' +
      '<div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center;font-size:11.5px">채점 대표 ' +
        '<select id="tc-grader" style="' + selCss + '"' + (ok.length ? '' : ' disabled') + '>' + opts + '</select>' +
        '<button class="btn" style="font-size:11px;padding:3px 10px" onclick="saveTeamGrader(this)"' + (ok.length ? '' : ' disabled') + '>대표 저장</button>' +
        '<span style="color:var(--text-tertiary)">승인 계정 ' + ok.length + '명' +
          (grader && !graderOk ? ' · ⚠️ 지정된 대표가 비활성이거나 다른 팀이라 없음으로 봅니다' : '') + '</span></div>' +
      '<div style="font-size:11.5px;margin-top:8px;line-height:1.7">' +
        (last ? '최근 세트 #' + last.id + ' · ' + escHtml(GR_STATUS[last.status] || last.status) +
                (last.built_at ? ' · ' + escHtml(_kstYmd(last.built_at)) : '') +
                (last.note ? '<br><span style="color:var(--text-tertiary)">' + escHtml(last.note) + '</span>' : '')
              : '아직 만든 채점 세트가 없습니다.') + '</div>' +
      '<div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center;margin-top:6px">' +
        (ok.length
          ? '<button class="btn" style="font-size:11px;padding:3px 10px" onclick="grRequestSet(' + tid + ', this)"' + (active ? ' disabled title="진행 중인 세트가 끝나야 새로 만듭니다"' : '') + '><i class="ti ti-list-check"></i> 채점 세트 만들기</button>'
          : '<button class="btn" style="font-size:11px;padding:3px 10px" disabled title="채점할 사람이 없습니다 — 그 팀 사람이 가입하고 승인돼야 합니다">승인 계정 없음 — 가입 안내</button>') +
        (last && ['open', 'scored', 'applied', 'closed'].indexOf(last.status) !== -1
          ? '<button class="btn" style="font-size:11px;padding:3px 10px" onclick="openGrading(' + last.id + ')">세트 보기</button>' : '') +
        '<span style="font-size:10.5px;color:var(--text-tertiary)">팀이 지정된 구독자에게 준비 알림(창 안 정기 발송) · 관리자는 월 2회 제한 없음</span>' +
      '</div>';
    el.innerHTML = html;
  } catch (e) {
    if (_tcSel === sel) el.innerHTML = '<div style="font-size:11px;color:var(--text-tertiary)">팀 채점 정보 조회 실패: ' + escHtml((e && e.message) || String(e)) + '</div>';
  }
}
async function saveTeamGrader(btn) {
  if (!sb || _tcSel == null || !isAdminUser()) return;
  var s = document.getElementById('tc-grader');
  var uid = s && s.value ? s.value : null;
  if (btn) btn.disabled = true;
  var r = await sb.from('teams').update({ grader_user_id: uid }).eq('id', Number(_tcSel)).select('id,grader_user_id');
  if (btn) btn.disabled = false;
  if (r.error) {
    alert(/TEAM_GRADER_NOT_MEMBER/.test(r.error.message || '') ? '채점 대표는 그 팀의 승인·활성 계정만 지정할 수 있습니다.' : '대표 저장 실패: ' + r.error.message);
    return;
  }
  if (!r.data || !r.data.length) { alert('저장된 행이 없습니다(권한 확인).'); return; }
  _tcGradingLoad('✅ ' + escHtml(_teamName(_tcSel)) + ': 채점 대표를 ' + (uid ? '지정' : '비움') + '했습니다');
}
// 세트 요청 — 관리자(설정 카드) 또는 우리 팀(긴급도 설정 우리 팀 탭 「새 20건」). 상태·만든 값은 트리거가 정하고(요청만),
// 팀 요청은 월 2회(TEAM_GRADING_MONTHLY_CAP), 진행 중 세트가 있으면 유일 색인(23505)
async function grRequestSet(teamId, btn) {
  if (!sb) return;
  var admin = isAdminUser();
  if (!admin && Number(teamId) !== myTeamId()) { alert(teamEditGateMsg()); return; }
  if (!confirm((admin ? _teamName(teamId) + ' ' : '우리 팀 ') + '채점 세트(기사 20건)를 만들까요?\n다음 수집(10분 안)에 최근 30일 기사에서 고르고, 그 팀 구독자에게 준비 알림이 갑니다.' +
               (admin ? '' : '\n(팀 요청은 한 달에 2번까지)'))) return;
  if (btn) btn.disabled = true;
  var r = await sb.from('team_grading_sets').insert({ team_id: Number(teamId) }).select('id,status');
  if (btn) btn.disabled = false;
  if (r.error) {
    var m = r.error.message || '';
    if (r.error.code === '23505') alert('진행 중인 채점 세트가 있습니다 — 그 세트를 적용하거나 닫은 뒤 새로 만드세요.');
    else if (/MONTHLY_CAP/.test(m)) alert('새 채점 세트는 팀당 한 달에 2번까지입니다.');
    else alert('세트 요청 실패: ' + m);
    return;
  }
  if (admin && document.getElementById('tc-grading')) _tcGradingLoad('✅ 세트 #' + r.data[0].id + ' 요청 — 다음 수집에 만듭니다');
  _grTeamBox = null; _urGradingRender();
}

// ── 「긴급도 설정」 우리 팀 탭 — 우리 팀 기준문 보기(읽기 전용, #270). 등록·수정은 관리자가 설정 화면에서 ──
var _tcMine = null, _tcMineKey = null, _tcMineErr = '';
function _urTeamCriteriaRender() {
  var el = document.getElementById('ur-team-criteria');
  if (!el) return;
  var tid = myTeamId();
  if (_urTab !== 'team' || tid == null) { el.style.display = 'none'; el.innerHTML = ''; return; }
  el.style.display = '';
  var key = (currentUser ? currentUser.id : '') + '|' + tid;
  if (_tcMineKey !== key) {   // 계정·팀이 바뀌었거나 관리자가 방금 저장 — 한 번만 읽는다
    _tcMineKey = key; _tcMine = null; _tcMineErr = '';
    el.innerHTML = '<div style="font-size:11px;color:var(--text-tertiary)">우리 팀 기준문 불러오는 중…</div>';
    sb.from('team_criteria').select(TC_COLS).eq('team_id', tid).maybeSingle().then(function(r) {
      if (_tcMineKey !== key) return;
      if (r.error) _tcMineErr = r.error.message || String(r.error); else _tcMine = r.data || false;
      _urTeamCriteriaRender();
    });
    return;
  }
  if (_tcMineErr) { el.innerHTML = '<div style="font-size:11px;color:var(--text-tertiary)">우리 팀 기준문을 불러오지 못했습니다(' + escHtml(_tcMineErr) + ')</div>'; return; }
  if (_tcMine === null) return;
  var row = _tcMine;
  if (!row || (!row.criteria && !(row.keywords || []).length)) {
    el.innerHTML = '<div style="font-size:11px;color:var(--text-tertiary)">우리 팀 기준문이 아직 등록되지 않았습니다 — 팀에서 보낸 기준문은 관리자가 처음 한 번 등록합니다(그 뒤로는 우리 팀이 여기서 고칩니다).</div>';
    return;
  }
  // 팀 편집(#277 S3, 설계 §5-3) — 행이 있어야 UPDATE가 되므로 「관리자 첫 등록 뒤」에만 열린다(RLS team_criteria_upd). 고정 안내:
  // 기준문은 기록이고 등급은 규칙이 정한다 — 고쳐도 판정·수집에는 아무 영향이 없다(옮기지 못한 줄 unconverted는 변환 세션이 적는다)
  var editing = _tcMineEdit && teamEditor();
  var NOTE = '기준문은 기록이고 등급은 아래 규칙이 정합니다 — 고친 기준문을 규칙에 반영하려면 「규칙으로 옮기기」(말로 적기) 또는 관리자에게.';
  var unconv = (row.unconverted || '').trim();
  var fieldCss = 'width:100%;box-sizing:border-box;padding:6px 8px;font-size:12px;line-height:1.6;border:0.5px solid var(--border-mid);border-radius:4px;background:var(--bg-secondary);color:var(--text-primary);font-family:inherit;resize:vertical';
  el.innerHTML = '<details' + (editing || unconv ? ' open' : '') + ' style="font-size:11.5px;border:0.5px solid var(--border-secondary);border-radius:var(--radius-md);padding:6px 10px">' +
    '<summary style="cursor:pointer;color:var(--text-secondary)"><b>우리 팀 기준문</b> · 판 ' + row.rev + ' · ' +
      escHtml(new Date(row.updated_at).toLocaleDateString('ko-KR', { year: '2-digit', month: '2-digit', day: '2-digit' })) +
      ' <span style="color:var(--text-tertiary)">(기록 — 등급은 규칙이 정함)</span>' +
      (unconv ? ' <span style="color:#b45309">· 규칙으로 옮기지 못한 줄 있음</span>' : '') + '</summary>' +
    (editing
      ? '<div style="font-size:10.5px;color:#b45309;margin:6px 0 4px;line-height:1.6">' + escHtml(NOTE) + '</div>' +
        '<div style="font-weight:600;margin:6px 0 2px">기준문 <span id="tcm-criteria-n" style="font-weight:400;color:var(--text-tertiary)"></span></div>' +
        '<textarea id="tcm-criteria" rows="6" maxlength="' + TC_MAX_CRITERIA + '" oninput="_tcMineCount()" style="' + fieldCss + '"></textarea>' +
        '<div style="font-weight:600;margin:6px 0 2px">키워드 <span style="font-weight:400;color:var(--text-tertiary)">(쉼표·줄바꿈 구분, 최대 ' + TC_MAX_KEYWORDS + '개)</span></div>' +
        '<textarea id="tcm-keywords" rows="2" style="' + fieldCss + '"></textarea>' +
        '<div style="font-weight:600;margin:6px 0 2px">기사 예 <span style="font-weight:400;color:var(--text-tertiary)">(선택)</span></div>' +
        '<textarea id="tcm-examples" rows="2" maxlength="' + TC_MAX_EXAMPLES + '" style="' + fieldCss + '"></textarea>' +
        '<div style="display:flex;gap:6px;margin-top:6px;flex-wrap:wrap"><button class="btn btn-primary" style="font-size:11.5px" onclick="saveMyTeamCriteria(this)"><i class="ti ti-device-floppy"></i> 저장</button>' +
        '<button class="btn" style="font-size:11.5px" onclick="_tcMineEdit=false;_urTeamCriteriaRender()">취소</button>' +
        '<span style="font-size:10.5px;color:var(--text-tertiary);align-self:center">사외 서버에 저장되니 대외비는 넣지 마세요</span></div>'
      : '<div style="white-space:pre-wrap;line-height:1.7;margin-top:6px;color:var(--text-primary)">' + escHtml(row.criteria || '') + '</div>' +
        ((row.keywords || []).length ? '<div style="margin-top:6px">' + _urChips(row.keywords) + '</div>' : '') +
        (unconv ? '<div style="margin-top:8px;padding:6px 8px;border:1px solid #f59e0b;border-radius:var(--radius-md)"><b style="color:#b45309">규칙으로 옮기지 못한 줄</b> — 구체 주제(어떤 규제·어떤 회사·어떤 사안)로 풀어 주세요. 이 줄은 지금 등급에 쓰이지 않습니다.' +
                  '<div style="white-space:pre-wrap;line-height:1.7;margin-top:4px;color:var(--text-primary)">' + escHtml(unconv) + '</div></div>' : '') +
        (teamEditor()
          ? '<div style="display:flex;gap:6px;margin-top:8px;flex-wrap:wrap;align-items:center">' +
              '<button class="btn" style="font-size:11px;padding:2px 8px" onclick="_tcMineEdit=true;_urTeamCriteriaRender();_tcMineFill()"><i class="ti ti-pencil"></i> 기준문 고치기</button>' +
              '<button class="btn" style="font-size:11px;padding:2px 8px" onclick="_tcToRule()" title="새 규칙 창의 「말로 적기」에 옮길 줄을 적어 AI가 규칙 칸을 채우게 합니다"><i class="ti ti-arrow-right"></i> 규칙으로 옮기기</button>' +
              '<span style="font-size:10.5px;color:var(--text-tertiary)">' + escHtml(NOTE) + '</span></div>'
          : '')) +
    '</details>';
}
var _tcMineEdit = false;
function _tcMineFill() {
  var r = _tcMine || {};
  var set = function(id, v) { var e = document.getElementById(id); if (e) e.value = v; };
  set('tcm-criteria', r.criteria || ''); set('tcm-keywords', (r.keywords || []).join(', ')); set('tcm-examples', r.examples || '');
  _tcMineCount();
}
function _tcMineCount() {
  var c = document.getElementById('tcm-criteria'), n = document.getElementById('tcm-criteria-n');
  if (c && n) n.textContent = c.value.trim().length + ' / ' + TC_MAX_CRITERIA + '자';
}
// 「규칙으로 옮기기」 — 새 규칙 창을 열고 「말로 적기」 칸에 커서를 둔다(옮길 줄은 팀이 골라 붙인다 — 기준문 전체를 한 규칙에 넣지 않는다)
function _tcToRule() {
  editUrgencyRule(null);
  var ta = document.getElementById('ur-f-nl');
  if (ta) { ta.placeholder = '기준문에서 규칙으로 옮길 줄 하나를 붙여 넣으세요 — 예: ' + UR_EXAMPLES.team.nl.replace(/^예: /, ''); try { ta.focus(); } catch (e) { /* 포커스만 생략 */ } }
}
// 우리 팀이 기준문 고치기 — UPDATE만(INSERT는 관리자, 설계 §5-3). 판·이력은 트리거가 정한다. 0행 = 권한 없음(첫 등록 전이거나 팀이 바뀜)
async function saveMyTeamCriteria(btn) {
  var tid = myTeamId();
  if (!sb || tid == null || !teamEditor()) { alert(teamEditGateMsg()); return; }
  var v = function(id) { var e = document.getElementById(id); return e ? e.value.trim() : ''; };
  var crit = v('tcm-criteria'), ex = v('tcm-examples');
  var kws = _urSplit(v('tcm-keywords'));
  if (crit.length > TC_MAX_CRITERIA) { alert('기준문은 ' + TC_MAX_CRITERIA + '자까지입니다.'); return; }
  if (kws.length > TC_MAX_KEYWORDS) { alert('키워드는 ' + TC_MAX_KEYWORDS + '개까지입니다.'); return; }
  if (kws.some(function(w) { return w.length > TC_MAX_KW_LEN; })) { alert(TC_MAX_KW_LEN + '자 넘는 키워드가 있습니다 — 쉼표가 빠졌는지 보세요.'); return; }
  if (btn) btn.disabled = true;
  var r = await sb.from('team_criteria').update({ criteria: crit, keywords: kws, examples: ex }).eq('team_id', tid).select(TC_COLS);
  if (btn) btn.disabled = false;
  if (r.error) { alert('기준문 저장 실패: ' + (r.error.message || r.error)); return; }
  if (!r.data || !r.data.length) { alert('저장된 행이 없습니다 — 관리자의 첫 등록 전이거나 권한이 없습니다.'); return; }
  var before = _tcMine && _tcMine.rev;
  _tcMine = r.data[0]; _tcMineEdit = false;
  _tcRows[String(tid)] = _tcMine;   // 설정 화면 사본도
  _urTeamCriteriaRender();
  _urMsg(before === _tcMine.rev ? '기준문: 변경 없음' : '기준문을 판 ' + _tcMine.rev + '으로 저장했습니다 — 등급은 바뀌지 않습니다(규칙이 정함).');
}

async function claudeFetch(init) {
  if (!sb) throw new Error('Supabase 연결이 없습니다.');
  var s = await sb.auth.getSession();
  var session = s.data && s.data.session;
  if (!session) throw new Error('로그인이 필요합니다. 우측 상단에서 로그인해 주세요.');
  var base = (getConfig().sbUrl || DEFAULT_SB_URL).replace(/\/+$/, '');
  var headers = {
    'Authorization': 'Bearer ' + session.access_token,
    'content-type': 'application/json'
  };
  // 비용 기록 라벨(#155) — 프록시가 api_usage.site에 'dashboard:<site>'로 남긴다. 한도·권한과 무관.
  if (init && init.site) headers['x-site'] = String(init.site).replace(/[^\w.:-]/g, '').slice(0, 40);
  var opt = {
    method: 'POST',
    headers: headers,
    body: (init && typeof init.body === 'string') ? init.body : JSON.stringify((init && init.body) || init)
  };
  if (init && init.signal) opt.signal = init.signal;   // 시간 제한(#339 질문 분석·정찰 — AbortController)
  return fetch(base + '/functions/v1/claude-proxy', opt);
}

// ── 인용 조문 통째 보강 + [원문 확인됨] 검증 (#155, 2026-09-11) ──
// 로직은 supabase/functions/_shared/cite_verify.js 한 파일(index.html에서 로드, 텔레그램 rag.ts와 공용).
// 보강은 브라우저가 프롬프트를 조립하기 전에 직접, 검증은 답변이 끝난 뒤 verify-citations Edge가 한다
// (Haiku 판정이 들어가므로 키가 있는 서버에서).
var CITE_EXPAND_OPTS = RagCore.EXPAND_OPTS;   // 상한은 rag_core.js 한 곳(#215) — rag.ts와 같은 값을 같은 파일에서 읽는다
async function fetchArticleChunks(docName, key) {
  if (!sb) return [];
  var r = await sb.from('document_chunks').select('id, doc_name, article_no, chunk_index, content')
    .eq('doc_name', docName).eq('status', 'current').eq('is_approved', true)
    .like('article_no', key + '%').order('chunk_index', { ascending: true }).limit(40);
  return CiteVerify.dropHeadingChunks(r.data || []);   // 장·절 제목 조각은 건너뜀(#338) — rag.ts와 같음
}
// 번호로 지목한 조문(#245)의 이름 맞추기 재료 — 그 번호의 조문을 가진 현행 문서(조문 제목은 'N조(제목)', #92). rag.ts와 동일 조건
async function fetchArticleKeyRows(key) {
  if (!sb) return [];
  var r = await sb.from('document_chunks').select('doc_name, article_no')
    .eq('status', 'current').eq('is_approved', true)
    .like('article_no', key + '%').order('id', { ascending: true }).limit(1000);
  return r.data || [];
}
// 질문이 지목한 별표(#335)의 이름 맞추기 재료 — 그 번호 별표(「별표 N(…)」 조각)를 가진 현행·공개 문서. 별표 1·2는 문서 90여 개·조각 1~2천 행이라
// (11-02 실DB: 별표 1 98개 문서 2,283행) 1,000행씩 끝까지 넘긴다(5쪽 상한). 한 쪽이라도 실패하면 통째로 실패 — 일부 문서군만으로 이름을 맞추면
// 끝 일치가 엉뚱한 법령에 붙을 수 있다(호출측 fetchNamedAnnexes가 빈 목록으로 받아 고르지 않는다). rag.ts fetchAnnexNoRows와 동일 조건.
async function fetchAnnexNoRows(no) {
  if (!sb) return [];
  var out = [];
  for (var p = 0; p < 5; p++) {
    var r = await sb.from('document_chunks').select('doc_name, article_no').eq('status', 'current').eq('is_approved', true)
      .like('article_no', '별표 ' + no + '(%').order('id', { ascending: true }).range(p * 1000, p * 1000 + 999);
    if (r.error) throw r.error;
    out = out.concat(r.data || []);
    if (!r.data || r.data.length < 1000) break;
  }
  return out;
}
// 역참조 발췌(#155-보론4)에 쓰는 조회 — rag.ts fetchCitingChunks와 동일 조건
var CITING_OPTS = RagCore.CITING_OPTS;
async function fetchCitingChunks(docName, key) {
  if (!sb) return [];
  var r = await sb.from('document_chunks').select('id, doc_name, article_no, chunk_index, content')
    .eq('doc_name', docName).eq('status', 'current').eq('is_approved', true)
    .not('article_no', 'is', null).like('content', '%제' + key + '%')
    .order('chunk_index', { ascending: true }).limit(30);
  return r.data || [];
}
// 자문 덧붙이기(#283 — L7 위임 따라가기·L4 같은 고시 이웃 조)의 조회 — rag.ts fetchDelegations·fetchFamilyArticle·fetchDocArticles와 동일 조건.
// 위임 표(law_delegations)는 anon·authenticated 읽기 정책이 있다. 규칙·문구·상한은 rag_core.js fetchAddOns 한 곳.
async function fetchDelegations(fams, keys) {
  if (!sb) return [];
  var t0 = performance.now();
  var sel = 'id, parent_law, parent_article, parent_title, child_law, child_article, child_title, child_kind';
  var res = await Promise.all([
    sb.from('law_delegations').select(sel).in('parent_law', fams).in('parent_article', keys).order('id', { ascending: true }).limit(1000),
    sb.from('law_delegations').select(sel).in('child_law', fams).in('child_article', keys.concat(['전체'])).order('id', { ascending: true }).limit(1000)
  ]);
  var err = res[0].error || res[1].error;
  var rows = [], seen = new Set();
  (res[0].data || []).concat(res[1].data || []).forEach(function(r) { if (!seen.has(r.id)) { seen.add(r.id); rows.push(r); } });
  metaNote('law_delegations', t0, err ? { error: err } : { data: rows });
  // 한쪽이라도 1,000행(limit)에 닿으면 후보가 조용히 빠졌을 수 있다 — capped로 남긴다(#283-보론2, rag.ts와 같음)
  if (!err && lastAdvSearchMeta && lastAdvSearchMeta.length && ((res[0].data || []).length >= 1000 || (res[1].data || []).length >= 1000)) lastAdvSearchMeta[lastAdvSearchMeta.length - 1].capped = true;
  if (err) throw new Error(err.message || 'law_delegations 조회 실패');
  return rows;
}
// 법령군의 현행 문서명 — 법령 감시 표(law_watch)에서 한 번에(#283-보론2). 감시 표에 없는 법령군(고시 등)은 아래 'X(%' 조회로 찾는다.
async function fetchFamilyDocs(fams) {
  if (!sb) return [];
  var r = await sb.from('law_watch').select('law_name, doc_name').in('law_name', fams).not('doc_name', 'is', null).limit(200);
  if (r.error) throw new Error(r.error.message);
  return r.data || [];
}
// 문서명을 알면 그 문서만, 모르면 'X(%' — 'X(%' 조회는 현행 조각 4만여 행을 훑는다(#283-보론2, rag.ts와 같은 조건)
async function fetchFamilyArticle(fam, key, docName) {
  if (!sb) return [];
  var q = sb.from('document_chunks').select('id, doc_name, article_no, chunk_index, content');
  var r = await (docName ? q.eq('doc_name', docName) : q.like('doc_name', fam + '(%')).eq('status', 'current').eq('is_approved', true)
    .like('article_no', key + '%').order('chunk_index', { ascending: true }).limit(40);
  return CiteVerify.dropHeadingChunks(r.data || []);   // #338
}
// 별표 한 개의 조각 전부(chunk_index 순) — 별표 동반(buildAnnexContext 1단계)과 덧붙이기 별표 칸이 같이 쓴다. prefix = '별표 N('. rag.ts fetchAnnexUnit과 같음.
// 질문 임베딩이 있으면 DB 함수 annex_chunks_semantic(같은 행 + 질문 유사도 칸 — 장동선 판정 §4-7), 임베딩이 없거나 그 함수가 실패·0행이면
// 종전 조회(유사도 칸 없음 → RagCore.pickAnnexChunks가 종전 순서로 고른다). 임베딩은 searchKeywords와 같은 (모델, 글)이라 기억에서 나온다(Voyage 추가 0).
async function fetchAnnexUnit(docName, prefix, question) {
  if (!sb) return [];
  var emb = null;
  if (question && question.length >= 3) { try { emb = await getQueryEmbedding(question); } catch (e) { emb = null; } }
  if (emb) {
    try {
      var r1 = await metaRpc('annex_chunks_semantic', { query_embedding: emb, p_doc_name: docName, p_article_prefix: prefix });
      if (!r1.error && Array.isArray(r1.data) && r1.data.length) return r1.data;
    } catch (e) { /* 종전 조회로 */ }
  }
  var r = await sb.from('document_chunks').select('id, chunk_index, article_no, content')
    .eq('doc_name', docName).eq('status', 'current')
    .like('article_no', prefix + '%').order('chunk_index', { ascending: true });
  return r.data || [];
}
// 덧붙인 조문이 가리킨 별표 한 개의 조각 — 별표 동반(buildAnnexContext)과 같은 조회 + id(#283-보론2, rag.ts fetchAnnexRows와 같음)
function fetchAnnexRows(docName, no, question) {
  return fetchAnnexUnit(docName, '별표 ' + no + '(', question);
}
// L8 경과조치 따라가기(#290) — 근거 문서들의 현행 부칙 조각 전부를 한 번에(본문 낱말로 거르지 않는다 — 이어진 조각에는 낱말이 없을 수 있다). rag.ts fetchAddendaRows와 같은 조건.
async function fetchAddendaRows(docNames) {
  if (!sb) return [];
  var r = await sb.from('document_chunks').select('id, doc_name, article_no, chunk_index, content')
    .in('doc_name', docNames).eq('status', 'current').eq('is_approved', true)
    .like('article_no', '부칙%').order('chunk_index', { ascending: true }).limit(600);
  if (r.error) throw new Error(r.error.message);
  return r.data || [];
}
async function fetchDocArticles(docName) {
  if (!sb) return [];
  var r = await sb.from('document_chunks').select('id, doc_name, article_no, chunk_index, content')
    .eq('doc_name', docName).eq('status', 'current').eq('is_approved', true)
    .not('article_no', 'is', null).order('chunk_index', { ascending: true }).limit(300);
  return CiteVerify.dropHeadingChunks(r.data || []);   // #338
}
// 정찰 색인(#339) 재료 — 한 문서의 조문·별표 개요(본문 없이 id·조 번호·조각 순서), 두 쪽까지. rag.ts fetchDocOutline과 같은 조건.
async function fetchDocOutline(docName) {
  if (!sb) return [];
  var out = [];
  for (var p = 0; p < 2; p++) {
    var r = await sb.from('document_chunks').select('id, doc_name, article_no, chunk_index')
      .eq('doc_name', docName).eq('status', 'current').eq('is_approved', true).not('article_no', 'is', null)
      .order('chunk_index', { ascending: true }).range(p * 1000, p * 1000 + 999);
    if (r.error) throw new Error(r.error.message);
    out = out.concat(r.data || []);
    if (!r.data || r.data.length < 1000) break;
  }
  return out;
}
// 자문 품질 1차 묶음(#339) 호출 — 질문 분석·정찰은 Haiku 5.5 도구 강제 한 번씩(claude-proxy — Haiku라 자문 한도가 아니라 백스톱 칸). 요청 본문은 rag_core.js
// planRequest·scoutRequest(rag.ts와 같은 글), timeoutMs 안에 안 오면 끊고 null(fail-open). 비용 기록은 프록시가 site 라벨로.
async function callPlanTool(req, site, timeoutMs, toolName) {
  if (!aiReady()) return null;
  var ctl = (typeof AbortController === 'function') ? new AbortController() : null;
  var timer = ctl ? setTimeout(function() { ctl.abort(); }, timeoutMs) : null;
  try {
    var res = await claudeFetch({ site: site, body: JSON.stringify(req), signal: ctl ? ctl.signal : undefined });
    if (!res.ok) { console.warn(site + ' HTTP ' + res.status); return null; }
    return RagCore.toolInput(await res.json(), toolName);
  } catch (e) { console.warn(site + ' 실패(없이 진행):', e); return null; }
  finally { if (timer) clearTimeout(timer); }
}
async function verifyCitationsRemote(answer, chunkIds, annexSources) {
  if (!sb) return null;
  // 표시가 없어도 근거 청크가 있으면 부른다(#155-보론7) — 서버가 표시 없는 통째 인용에 표시를 붙여 준다.
  // 근거가 하나도 없고 표시도 없으면 할 일이 없다.
  if (!/\[원문\s*확인됨[^\]]*\]/.test(answer) && !(chunkIds && chunkIds.length)) return null;
  var s = await sb.auth.getSession();
  var session = s.data && s.data.session;
  if (!session) return null;
  var base = (getConfig().sbUrl || DEFAULT_SB_URL).replace(/\/+$/, '');
  var res = await fetch(base + '/functions/v1/verify-citations', {
    method: 'POST',
    headers: { 'Authorization': 'Bearer ' + session.access_token, 'content-type': 'application/json' },
    body: JSON.stringify({ answer: answer, chunk_ids: chunkIds || [], annex_sources: annexSources || [] })
  });
  if (!res.ok) {
    var err = await res.json().catch(function() { return {}; });
    throw new Error((err.error && err.error.message) || ('HTTP ' + res.status));
  }
  return res.json();
}
// 답변 하단 '인용 대조' 요약 한 줄 — 검증이 실제로 돈 답변에만 붙는다(정상 답변은 꼬리표 색만 바뀜)
// 본문 표시는 두 상태(#292, 종전 세 상태 #176): [원문 확인됨] / [원문 미확인 — 이유] — 이용자가 할 일은
// 어느 갈래든 같다(원문 보기). 갈래는 이 요약 줄에서만 보여 준다: 운영자가 어디가 약한지 알아야
// 고칠 수 있고(호 대조 불가가 많으면 KB 청킹 문제다), 검증이 아예 안 돈 경우도 여기서 드러난다.
// 갈래 이름은 표시의 이유 글과 같은 말로 쓴다(옛 머리말 「원문 없음」·「원문과 다름」을 되살리지 않는다).
// mismatch는 「판정기가 다르다고 봄」(#294 ㉠, 2026-10-09 — 종전 「대조해 차이 있음」, 사내 요약 줄과 같은 말)
var CITE_STATUS_LABEL = {
  missing: '검색 자료에 없음', mismatch: '판정기가 다르다고 봄', unclear: '판정 보류', unparsed: '인용 미식별',
  noclaim: '인용 내용 없음', nocheck: '호 대조 못 함', unjudged: '판정 미실행', dup: '중복 표시 삭제'
};
function citeVerdictSummaryHtml(verdicts) {
  // 한도 초과(429)·Edge 예외로 대조가 통째로 안 돈 경우 — 종전에는 아무 표시가 없어
  // 검증된 답변과 화면이 똑같았다. 침묵이 가장 나쁜 실패다.
  if (window._advCiteFailed)
    return '<div class="rag-sources" style="margin-top:8px"><i class="ti ti-shield-off"></i>'
      + '<span class="cite cite-miss">인용 대조 실행 안 됨</span>'
      + ' — 표시는 AI가 붙인 것이므로 원문 링크로 확인해 주세요</div>';
  if (!verdicts || !verdicts.length) return '';
  var ok = 0, by = {};
  var counted = 0, quoted = 0;
  verdicts.forEach(function(v) {
    if (v.status === 'dup') return;                 // 중복 표시는 지웠으므로 세지 않는다(#176)
    counted++;
    if (v.auto === 'quote') quoted++;               // 표시 없이 옮긴 인용을 검증기가 찾아 대조한 것(#230)
    if (v.status === 'ok') { ok++; return; }
    var k = CITE_STATUS_LABEL[v.status] || '확인 못 함';
    by[k] = (by[k] || 0) + 1;
  });
  var bad = counted - ok;
  var detail = Object.keys(by).map(function(k) { return k + ' ' + by[k]; }).join(' · ');
  return '<div class="rag-sources" style="margin-top:8px"><i class="ti ti-shield-check"></i>인용 대조('
    + counted + '건' + (quoted ? ', 표시 없던 인용 ' + quoted + '건 포함' : '') + '): 확인 ' + ok
    + (bad ? ' · <span class="cite cite-miss">미확인 ' + bad + '</span>'
             + (detail ? ' (' + detail + ')' : '') : '')
    + '</div>';
}

// ════════════════════════════════════════════
//  RAG — 키워드 검색 + Haiku 쿼리 확장 (동의어·법령 용어)
// ════════════════════════════════════════════
let lastRagSources = [];
let lastLawmapData = null;        // 직전 자문 답변의 <lawmap> 블록 파싱 결과 (법령 관계도 자동 축적용)
let lastNewsSources = [];         // 직전 자문에 '본문 발췌로 실제 들어간' 수집 뉴스 (출처 표시·검증용)
let lastKbSources = [];           // 직전 자문에 들어간 요약·실무 문서(kb_chunks) — 동일 목적
// 직전 자문에서 모델이 본문에 실제 인용한 웹 문서('[웹] 제목 (url)' 형식).
// 검색만 하고 안 쓴 결과는 citations로 오지 않으므로 내부 RAG 목록과 달리 "진짜 근거"다.
let lastWebSources = [];
// 직전 자문의 근거 청크 id(document_chunks.id). 만족도 👎를 나중에 분석할 때
// 문서명만으로는 "같은 법령의 어느 조문이 걸렸나"를 되짚을 수 없어 id를 따로 남긴다.
// rag.ts answerAdvisory의 chunkIds와 같은 역할 — 한쪽만 고치지 말 것.
let lastAdvChunkIds = [];
// 검색 갈래별 기록(#203, 2026-09-24) — [{fn, ms, rows, error}]. buildAdvisoryContext가 시작마다 비우고
// chat_logs.search_meta에 남긴다. trgm RPC가 statement_timeout(57014)으로 0건이 되는 fail-open 경로를
// 사후에 셀 수 있는 유일한 기록이다. rag.ts의 SearchMeta와 같은 형식 — 한쪽만 고치지 말 것.
let lastAdvSearchMeta = null;
function metaRpc(fn, params, quiet) {   // quiet = search_meta에 안 남김(#339 갈래 칸 검색 — rag.ts가 meta 없이 부르는 것과 같게)
  var t0 = performance.now();
  var rec = function(r, err) {
    if (!lastAdvSearchMeta || quiet) return;
    lastAdvSearchMeta.push({ fn: fn, ms: Math.round(performance.now() - t0),
      rows: (r && Array.isArray(r.data)) ? r.data.length : null,
      error: err ? String(err.message || err) : ((r && r.error) ? (r.error.code || r.error.message || 'error') : null) });
  };
  return sb.rpc(fn, params).then(function(r) { rec(r); return r; }, function(e) { rec(null, e); throw e; });
}
function metaNote(fn, t0, r) {   // RPC가 아닌 조회(news_feed ilike)용 — 같은 형식으로 기록
  if (!lastAdvSearchMeta) return;
  lastAdvSearchMeta.push({ fn: fn, ms: Math.round(performance.now() - t0),
    rows: (r && Array.isArray(r.data)) ? r.data.length : null,
    error: (r && r.error) ? (r.error.code || r.error.message || 'error') : null });
}
// ── 사업자 이용약관 게이트(#312-보론, 2026-10-16 — 설계 local_docs/약관등록_261015/게이트_설계.md) ──
// 규칙(낱말 목록·판정·행 거르기·search_meta 한 행)은 rag_core.js yakGateWanted·dropYakRows·yakGateNote 한 곳. 여기는 입구에 거는 일만 —
// ⓐ searchKeywords results(rankChunks·capSpill 앞) ⓑ searchLawArticles lawRows(rankLawHits 앞) ⓒ buildAdvisoryContext 조문 의미검색 행
// ⓓ buildAnnexContext 별표 인용 수집(통과 여부와 무관하게 약관 문서 건너뜀). rag.ts와 같은 자리 — 한쪽만 고치지 말 것.
// 옛 rag_core.js가 브라우저 캐시에 남아 함수가 없으면(#309 10-15 사례) 예외 대신 약관 문서를 막는다(fail-closed).
function yakGate(query) {
  return typeof RagCore.yakGateWanted === 'function' ? RagCore.yakGateWanted(query) : { pass: false, words: [], mode: 'stale' };
}
function yakIsDoc(docName) {
  return typeof RagCore.isYakDoc === 'function' ? RagCore.isYakDoc(docName) : /^[^(]+\(약관\)/.test(String(docName || ''));
}
function yakDropRows(rows, gate, quiet) {   // 막히면 약관 행을 뺀 새 배열 + search_meta 한 행(세 입구 합산). quiet = 기록 없이(#339 갈래 칸)
  rows = rows || [];
  var out = gate.pass ? rows : rows.filter(function(r) { return !(r && yakIsDoc(r.doc_name)); });
  if (!quiet && typeof RagCore.yakGateNote === 'function') RagCore.yakGateNote(lastAdvSearchMeta, gate, rows.length - out.length);
  return out;
}

// ── 자문 검색의 순수 규칙은 supabase/functions/_shared/rag_core.js 한 파일 (#215, 2026-09-25, 개선안 §4-2-12 단계 A) ──
// 키워드 추출(법령용·뉴스용)·법령 어휘 대응표(LAW_SYNONYMS·PRACTICE_TERMS)·제외어·법령 위계·도메인 사전확률·RRF 융합·
// 조문 정밀검색 순위·컨텍스트 문구·상한 상수를 텔레그램 봇(rag.ts)과 **같은 파일**에서 읽는다. index.html이 app.js보다
// 먼저 로드한다(GitLab Pages는 .gitlab-ci.yml cp 목록, GitHub Pages는 .nojekyll 필요). 여기서 같은 이름을 다시 정의하지
// 말 것 — tests/rag_core.test.js의 구조 가드가 잡는다. 규칙을 바꾸려면 rag_core.js를 고치고 telegram-webhook 재배포 +
// index.html 캐시버스터. (종전에는 두 벌을 '동일 유지' 주석으로 지켰고 실제로 3곳이 갈라져 있었다 — 배경역사 #215)
var extractKeywords = RagCore.extractKeywords;
var LAW_SYNONYMS = RagCore.LAW_SYNONYMS;
var PRACTICE_TERMS = RagCore.PRACTICE_TERMS;
var expandQueryForSemantic = RagCore.expandQueryForSemantic;
var lawSynonymKeywords = RagCore.lawSynonymKeywords;
var GENERIC_QUERY_WORDS = RagCore.GENERIC_QUERY_WORDS;
var QUERY_TITLE_STOP = RagCore.QUERY_TITLE_STOP;
var isTitleStop = RagCore.isTitleStop;
var lawRank = RagCore.lawRank;
var DOMAIN_DOC_RE = RagCore.DOMAIN_DOC_RE;
var extractNewsKeywords = RagCore.extractNewsKeywords;

// ── 자문 출처 표기 ──────────────────────────────────────────
// chat_logs.sources는 text 1개 컬럼이라, 종류별 접두사로 구분해 같은 배열에 담는다 (스키마 변경 없음).
// 조문 원문(document_chunks)은 접두사 없음 / 뉴스 / 요약·실무(kb_chunks) / 별표 / 웹 5종.
var NEWS_SRC_PREFIX = '[뉴스] ';
var KB_SRC_PREFIX = '[요약] ';
var ANNEX_SRC_PREFIX = '[별표] ';
var YAK_SRC_PREFIX = '약관: ';   // 사업자 이용약관 구역(#312-보론2) — 법령이 아니라 따로 묶는다
// 웹 검색 인용 — 형식은 '[웹] 제목 (https://...)'. 접두사가 없으면 laws로 떨어져
// "참조 법령·문서" 배지에 웹 제목이 섞이므로, 반드시 이 분기를 타야 한다. (2026-08-03)
var WEB_SRC_PREFIX = '[웹] ';
// 사업자 이용약관 구역(#312-보론2)의 문서는 '약관: ' 접두(YAK_SRC_PREFIX) — 「참조 약관」 배지로 따로(법령 아님).
// 관련 법령 체계 구역(#329)의 주제는 '관계도 주제: ' 접두(TOPIC_SRC_PREFIX) — 「관계도 주제(목록 자료)」 배지로 따로(조문 원문 아님, 목록 문서명은 출처에 없다).
function splitSources(arr) {
  var laws = [], news = [], kb = [], annex = [], web = [], yak = [], topic = [];
  (arr || []).forEach(function(s) {
    if (typeof s !== 'string' || !s) return;
    if (s.indexOf(WEB_SRC_PREFIX) === 0) { if (web.indexOf(s) === -1) web.push(s); }
    else if (s.indexOf(NEWS_SRC_PREFIX) === 0) { if (news.indexOf(s) === -1) news.push(s); }
    else if (s.indexOf(KB_SRC_PREFIX) === 0) { if (kb.indexOf(s) === -1) kb.push(s); }
    else if (s.indexOf(ANNEX_SRC_PREFIX) === 0) { if (annex.indexOf(s) === -1) annex.push(s); }
    else if (s.indexOf(YAK_SRC_PREFIX) === 0) { if (yak.indexOf(s) === -1) yak.push(s); }
    else if (s.indexOf(TOPIC_SRC_PREFIX) === 0) { if (topic.indexOf(s) === -1) topic.push(s); }
    else if (laws.indexOf(s) === -1) laws.push(s);
  });
  return { laws: laws, news: news, kb: kb, annex: annex, web: web, yak: yak, topic: topic };
}
function stripTopicPrefix(s) { return s.indexOf(TOPIC_SRC_PREFIX) === 0 ? s.slice(TOPIC_SRC_PREFIX.length) : s; }
function topicTagsHtml(list) {
  return list.map(function(s) { return '<span class="rag-tag">' + chEsc(stripTopicPrefix(s)) + '</span>'; }).join(' ');
}
function stripYakPrefix(s) { return s.indexOf(YAK_SRC_PREFIX) === 0 ? s.slice(YAK_SRC_PREFIX.length) : s; }
function yakTagsHtml(list) {
  return list.map(function(s) { return '<span class="rag-tag">' + chEsc(stripYakPrefix(s).split('(')[0].trim()) + '</span>'; }).join(' ');
}
function stripNewsPrefix(s) { return s.indexOf(NEWS_SRC_PREFIX) === 0 ? s.slice(NEWS_SRC_PREFIX.length) : s; }
function stripKbPrefix(s) { return s.indexOf(KB_SRC_PREFIX) === 0 ? s.slice(KB_SRC_PREFIX.length) : s; }
function stripAnnexPrefix(s) { return s.indexOf(ANNEX_SRC_PREFIX) === 0 ? s.slice(ANNEX_SRC_PREFIX.length) : s; }
function kbTagsHtml(list) {
  return list.map(function(s) { return '<span class="rag-tag">' + chEsc(stripKbPrefix(s)) + '</span>'; }).join(' ');
}
function annexTagsHtml(list) {
  return list.map(function(s) { return '<span class="rag-tag">' + chEsc(stripAnnexPrefix(s)) + '</span>'; }).join(' ');
}
// 법령·문서 태그 — limit 초과분은 "… 등 N개"로 접는다 (무관 청크 12건이 화면을 뒤덮는 것 방지)
function sourceTagsHtml(list, limit) {
  var lim = limit || 6;
  var html = list.slice(0, lim).map(function(s) { return '<span class="rag-tag">' + chEsc(s) + '</span>'; }).join(' ');
  if (list.length > lim) html += ' <span class="rag-tag rag-tag-more">… 등 ' + list.length + '개</span>';
  return html;
}
function newsTagsHtml(list) {
  return list.map(function(s) { return '<span class="rag-tag">' + chEsc(stripNewsPrefix(s)) + '</span>'; }).join(' ');
}

// ── 웹 출처(🌐) — 모델이 본문에 실제 인용한 문서만 citations로 오므로 "진짜 근거" 목록이다 ──
// 📚 내부 자료는 '검색돼 프롬프트에 들어간' 목록일 뿐 전부 반영됐다는 뜻이 아니어서 라벨을 나눈다.
// (2026-08-03: 일본 28GHz 질문에 총무성 수치가 나왔는데 참조는 전부 국내 법령이던 사고)
var INTERNAL_SRC_LABEL = '📚 검색된 내부 자료(전부 반영된 것은 아님)';
// '[웹] 제목 (https://...)' 파싱 — URL이 없거나 깨졌으면 링크 없이 제목만 (표기가 죽지 않게)
function parseWebSource(s) {
  var body = (s || '').indexOf(WEB_SRC_PREFIX) === 0 ? s.slice(WEB_SRC_PREFIX.length) : (s || '');
  var m = body.match(/^([\s\S]*?)\s*\((https?:\/\/[^\s)]+)\)\s*$/);
  return m ? { title: m[1] || m[2], url: m[2] } : { title: body, url: '' };
}
function webSourceHost(url) {
  try { return url ? new URL(url).hostname.replace(/^www\./, '') : ''; } catch(e) { return ''; }
}
// 제목 + 도메인, 새 탭 링크. href는 safeUrl()로 정화(javascript: 차단 + 이스케이프).
function webTagsHtml(list, limit) {
  return (list || []).slice(0, limit || 5).map(function(s) {
    var w = parseWebSource(s);
    var href = safeUrl(w.url);
    var host = webSourceHost(w.url);
    var label = chEsc(w.title.slice(0, 60)) +
      (host ? ' <span style="opacity:.7">(' + chEsc(host) + ')</span>' : '');
    return href
      ? '<a class="rag-tag" href="' + href + '" target="_blank" rel="noopener" style="text-decoration:none">' + label + '</a>'
      : '<span class="rag-tag">' + label + '</span>';
  }).join(' ');
}
// 웹 출처 배지 줄 — 0건이면 빈 문자열(빈 줄 노이즈 금지)
function webSourcesRowHtml(list, style) {
  if (!list || !list.length) return '';
  return '<div class="rag-sources"' + (style ? ' style="' + style + '"' : '') +
    '>🌐 웹 출처: ' + webTagsHtml(list, 5) + '</div>';
}

// 쿼리 확장 — Haiku로 동의어·법령 공식 용어 키워드 생성 (실패 시 빈 배열 → 기존 키워드만 사용)
// 같은 질문에 대해 searchKeywords·searchLawArticles가 동시에 부르므로 프라미스 캐시로 1회만 호출
var _expandCache = { q: null, p: null };
function expandQueryKeywords(query) {
  if (_expandCache.q === query && _expandCache.p) return _expandCache.p;
  _expandCache.q = query;
  _expandCache.p = _expandQueryKeywordsRaw(query);
  return _expandCache.p;
}
async function _expandQueryKeywordsRaw(query) {
  try {
    if (!aiReady()) return [];
    var res = await claudeFetch({
      site: 'query_expand',
      method: 'POST',
      body: JSON.stringify({
        model: 'claude-haiku-4-5-20251001',
        max_tokens: 200,
        system: '당신은 한국 전파·통신 법령 검색 전문가입니다. 사용자 질문을 법령·고시 원문에서 실제 쓰이는 공식 용어로 확장합니다.',
        messages: [{ role: 'user', content: '다음 질문을 법령·고시 문서 검색용 키워드로 확장해줘. 질문 표현과 다른 동의어, 법령 공식 용어, 관련 조문 주제어 위주로 6~8개. 쉼표로만 구분해 한 줄로 출력하고 설명은 금지:\n\n' + query }]
      })
    });
    if (!res.ok) return [];
    var data = await res.json();
    var text = (data.content && data.content[0] && data.content[0].text) || '';
    return text.split(',')
      .map(function(w) { return w.trim().replace(/^["'\d\.\)\s]+|["'\s]+$/g, ''); })
      .filter(function(w) { return w.length >= 2 && w.length <= 25; })
      .slice(0, 8);
  } catch(e) { console.warn('쿼리 확장 실패 (기본 키워드로 진행):', e); return []; }
}

// 같은 (모델, 글) 요청은 한 번만 보낸다(#311 — 시행 전 제정 법령 구역이 match_chunks_semantic과 같은 질문 임베딩을 쓴다). 실패(null)는 기억하지 않는다. rag.ts와 같음.
var _embMemo = new Map();
function getQueryEmbedding(query, model) {
  var mk = (model || 'voyage-4-lite') + '|' + query;
  var hit = _embMemo.get(mk);
  if (hit) return hit;
  var p = voyageEmbedViaEdge(query, model);
  _embMemo.set(mk, p);
  if (_embMemo.size > 16) _embMemo.delete(_embMemo.keys().next().value);
  p.then(function(v) { if (!v) _embMemo.delete(mk); });
  return p;
}
async function voyageEmbedViaEdge(query, model) {
  // Supabase Edge Function(voyage-embed)으로 질의 임베딩 생성 (키 노출 없음)
  // model 미지정=voyage-4-lite(document_chunks 조문) / 'voyage-law-2'(kb_chunks 법령요약).
  // 저장·질의 모델은 반드시 일치해야 함(모델별 임베딩 공간이 달라 혼용 시 검색 무의미).
  try {
    if (!sb) return null;
    var body = { query: query };
    if (model) body.model = model;
    var result = await sb.functions.invoke('voyage-embed', { body: body });
    if (result.error) { console.warn('voyage-embed 오류:', result.error); return null; }
    return (result.data && result.data.embedding) ? result.data.embedding : null;
  } catch(e) { console.warn('시맨틱 임베딩 실패 (폴백):', e); return null; }
}

// 문서당 청크 상한(추가지식 8·그 외 3)·전체 상한 15·스트림 무수신 한도 3분 — 값과 사유는 rag_core.js (#215)
var PERDOC_LIMIT = RagCore.PERDOC_LIMIT;
var TOTAL_CHUNK_CUT = RagCore.TOTAL_CHUNK_CUT;
var STREAM_IDLE_MS = RagCore.STREAM_IDLE_MS;

// kwQuery = 낱말 자리에만 쓸 글(자문의 끝 요청어 뗀 질문, #330 rag_core.js stripRequestTail) — 없으면 query.
// 확장(_expandCache 열쇠)·trgm·의미검색·약관 게이트는 query. rag.ts searchChunks와 동일 유지.
// bopt = { noExpand, quiet } — 자문 갈래 칸(#339)의 질의별 검색만: 확장 없이(rag.ts가 expandP로 빈 확장을 넘기는 것과 같게)·search_meta 없이. 없으면 종전 그대로.
async function searchKeywords(query, kwQuery, bopt) {
  if (!sb) return [];
  var kq = kwQuery || query;
  var quiet = !!(bopt && bopt.quiet);
  var baseKeywords = extractKeywords(kq);
  // trgm·시맨틱은 확장어를 쓰지 않으므로 Haiku 확장을 **기다리지 않고 먼저** 시작한다(B-2, #201, 2026-09-24).
  // trgm 5~6초(#185, SQL로는 못 줄임)와 임베딩 왕복이 확장 1~2초와 겹친다. 병합 순서는 아래에서 고정하므로 결과 동일.
  // only_current를 명시적으로 넘긴다 — 기본값에 기대면 인자 개수가 다른 오버로드가
  // 생겼을 때 status 필터 없는 쪽으로 조용히 해석된다(배경역사 #31 후속 사고).
  var trgmPromise = null;
  var semanticPromise = null;
  if (query && query.length >= 3) {
    trgmPromise = metaRpc('search_chunks_trgm', {
      query_text: query,
      match_threshold: 0.12,
      match_count: 8,
      only_current: true
    }, quiet).then(function(r) { return r.data || []; }).catch(function(e) {
      console.warn('trgm 검색 오류:', e); return [];
    });
    // 시맨틱: Edge Function으로 임베딩 → pgvector 코사인 유사도
    semanticPromise = getQueryEmbedding(query).then(function(emb) {
      if (!emb) return [];
      return metaRpc('match_chunks_semantic', {
        query_embedding: emb,
        match_threshold: 0.45,
        match_count: 8,
        only_current: true
      }, quiet).then(function(r) { return r.data || []; }).catch(function(e) {
        console.warn('시맨틱 검색 오류:', e); return [];
      });
    });
  }
  var expanded = (bopt && bopt.noExpand) ? [] : await expandQueryKeywords(query);
  // 기본 키워드 → 법령 표제어(LAW_SYNONYMS) → 확장 키워드 순으로 합친다.
  // 표제어를 확장보다 앞에 두는 이유: 아래 slice(0,10) 상한에서 LLM 확장어에 밀려
  // '휴업·폐업' 같은 결정적 법령 어휘가 잘리면 안 되기 때문(어휘 간극은 LLM이 못 메운다).
  var keywords = [];
  var seenKw = new Set();
  baseKeywords.concat(lawSynonymKeywords(kq)).concat(expanded).forEach(function(w) {
    var norm = w.replace(/\s+/g, '').toLowerCase();
    if (norm.length >= 2 && !seenKw.has(norm)) { seenKw.add(norm); keywords.push(w); }
  });
  if (keywords.length === 0) return [];

  var seen = new Set();
  var results = [];

  // 키워드별 검색 (최대 10개 키워드, 키워드당 4청크) — RPC 1회 `search_chunks_keywords`(B-5, #208, 2026-09-24).
  // 종전에는 키워드마다 document_chunks ilike limit 4를 정렬 없이 따로 보냈다(≤10회) — "그 단어가 든 아무 청크 4개"라
  // 같은 질문도 실행마다 다른 청크가 왔고 봇·대시보드 결과가 갈렸다. 서버 선별 규칙(운영자 결정 (가)):
  //   질문 키워드를 많이 담은 청크 → 그 키워드가 조문 제목에 있는 청크 → 조문(제N조) → id. 앞 키워드가 집은 청크는
  //   뒤 키워드가 다시 집지 않는다(키워드당 새 청크 4건). 승인·current 필터는 RPC 안(trgm·시맨틱과 동일 기준).
  // 결과는 키워드 순 → 순위 순으로 정렬돼 오므로 그대로 병합한다. rag.ts searchChunks와 동일 유지.
  var kwList = [];
  for (var ki = 0; ki < Math.min(keywords.length, 10); ki++) {
    // 제외어(#173)는 조회하지 않는다 — 흔한 말은 임의 청크를 데려온다. 점수 계산에서는 그대로 센다.
    if (keywords[ki].length >= 2 && !isTitleStop(keywords[ki], kq)) kwList.push(keywords[ki]);
  }
  var kwRows = kwList.length
    ? await metaRpc('search_chunks_keywords', { p_keywords: kwList, p_per_kw: 4 }, quiet)
        .then(function(resp) { return resp.data || []; })
        .catch(function(e) { console.warn('키워드 검색 오류:', e); return []; })
    : [];
  kwRows.forEach(function(row) {
    delete row.kw_ord;
    if (!seen.has(row.id)) {
      seen.add(row.id);
      results.push(row);
    }
  });

  // trgm 결과 병합
  if (trgmPromise) {
    var trgmRows = await trgmPromise;
    trgmRows.forEach(function(row) {
      if (!seen.has(row.id)) {
        seen.add(row.id);
        row._trgm_score = row.trgm_score || 0;
        results.push(row);
      } else {
        for (var ri = 0; ri < results.length; ri++) {
          if (results[ri].id === row.id) {
            results[ri]._trgm_score = row.trgm_score || 0;
            if (!results[ri].article_no && row.article_no) results[ri].article_no = row.article_no;
            if (!results[ri].notice_no && row.notice_no) results[ri].notice_no = row.notice_no;
            if (!results[ri].effective_date && row.effective_date) results[ri].effective_date = row.effective_date;
            break;
          }
        }
      }
    });
    console.log('trgm 검색:', trgmRows.length + '개 청크');
  }

  // 시맨틱 결과 병합
  if (semanticPromise) {
    var semanticRows = await semanticPromise;
    semanticRows.forEach(function(row) {
      if (!seen.has(row.id)) {
        seen.add(row.id);
        row._semantic_score = row.similarity || 0;
        results.push(row);
      } else {
        for (var ri = 0; ri < results.length; ri++) {
          if (results[ri].id === row.id) {
            results[ri]._semantic_score = row.similarity || 0;
            if (!results[ri].article_no && row.article_no) results[ri].article_no = row.article_no;
            if (!results[ri].notice_no && row.notice_no) results[ri].notice_no = row.notice_no;
            if (!results[ri].effective_date && row.effective_date) results[ri].effective_date = row.effective_date;
            break;
          }
        }
      }
    });
    console.log('시맨틱 검색:', semanticRows.length + '개 청크');
  }

  // ── RRF 융합·조문 종류별 가점·문서당 상한 — rag_core.js rankChunks (#215) ──
  // results의 _score(키워드)·_hybrid_score(융합)를 채우고 채택분(순위순, 문서당 상한·전체 15)을 돌려준다. 규칙 설명도 그 파일에.
  // 약관 게이트 ⓐ(#312-보론) — 질문 원문에 약관 낱말이 없으면 약관 행을 순위 매기기 전에 뺀다(상위 15·상한 구제 둘 다 약관 없이)
  results = yakDropRows(results, yakGate(query), quiet);
  var picked = RagCore.rankChunks(results, keywords, baseKeywords, kq);
  // 문서당 상한 때문에만 빠진 조문·별표 후보(L1′ 상한 구제, #283)는 spill에 따로 붙인다 — 채택분(배열 자체)은 그대로라
  // 자문 밖의 호출측(용어·관계도 등)은 영향이 없다. 자문(buildAdvisoryContext)만 읽는다. rag.ts searchChunks와 동일 유지.
  picked.spill = RagCore.capSpill(results);
  // 문서별 채택 수 로그 (카테고리 상한 검증용)
  var pickedPerDoc = {};
  picked.forEach(function(r) {
    var k = (r.doc_category || '?') + ' | ' + (r.doc_name || '');
    pickedPerDoc[k] = (pickedPerDoc[k] || 0) + 1;
  });
  console.log('문서별 채택:', pickedPerDoc);

  console.log('3중 하이브리드 RRF (키워드확장 ' + expanded.length + '개 + trgm + 시맨틱):', keywords.slice(0,10).join(', '), '->', results.length + '개 청크 (추가지식 ≤8·그 외 ≤3, 상위 ' + picked.length + '개 사용)');
  return picked;
}

// ── 조문 정밀검색 (rag.ts searchLawArticles 이식 — 봇 /law·자문과 동일 계층) ──
// RAG 하이브리드는 논문·보도자료도 섞여 정작 근거 조문을 놓치는 일이 있다(실측).
// ① 키워드 확장 + 정책어휘→법령표제어 표(LAW_SYNONYMS)로 어휘 간극을 메우고
// ② 조문번호(article_no) 있는 청크만 보고 ③ .pdf/.md 등 파일 문서를 제외한 뒤
// ④ 행위(조문 표제어)와 주제(문서명)를 분리해 점수를 매긴다.
// 점수 규칙은 rag.ts와 동일하게 유지할 것 — 한쪽만 고치면 봇과 대시보드 답이 갈라진다.
// kwQuery = 낱말 자리에만 쓸 글(자문의 끝 요청어 뗀 질문, #330) — 없으면 query. 확장·약관 게이트는 query.
// bopt = { noExpand, quiet } — searchKeywords와 같다(#339 갈래 칸)
async function searchLawArticles(query, limit, kwQuery, bopt) {
  if (!sb) return [];
  limit = limit || 5;
  var kq = kwQuery || query;
  var quiet = !!(bopt && bopt.quiet);
  var base = extractKeywords(kq);
  var expanded = (bopt && bopt.noExpand) ? [] : await expandQueryKeywords(query);

  var seenNorm = new Set();
  var keywords = [];
  var push = function(w) {
    var norm = w.replace(/\s+/g, '').toLowerCase();
    if (norm.length >= 2 && !seenNorm.has(norm)) { seenNorm.add(norm); keywords.push(w); }
  };
  // 표제어(LAW_SYNONYMS)를 확장어보다 앞에 — 아래 slice(0,10) 상한에서 잘리면 안 된다
  base.forEach(push);
  lawSynonymKeywords(kq).forEach(push);
  expanded.forEach(push);
  if (!keywords.length) return [];

  // 조회는 RPC 1회 `search_law_articles_kw`(B-5, #208, 2026-09-24) — 종전 키워드당 (제목 ilike 40 + 본문 ilike 10) ≤20회.
  // 서버가 제목 적중·본문 적중을 hit_col로 구분해 돌려준다. .pdf/.md 등 파일 문서 제외('실행계획(안).pdf'도 '6조'라는
  // article_no를 갖고 있어 조문번호 유무만으로는 못 거른다)와 article_no NOT NULL·승인·current 필터는 RPC 안에 있다.
  // 선별 규칙(운영자 결정 (가)): 제목 적중은 제목에 담긴 질문 키워드 수 → 본문 키워드 수 → id, 본문 적중은 그 반대.
  // ★ 상한 40·10은 그대로(#51): 40으로 받아야 '폐업'에서 전기통신사업법 19조가 빠지지 않았다(실측: 6에서 누락, 40에서 포함).

  // 점수는 '행위'와 '주제'를 분리해 매긴다(rag.ts 실측으로 도달한 구조).
  //   행위 = 폐업·휴지 같은 조문 표제어 → 조문 제목에 걸리면 결정적(×5)
  //   주제 = 기간통신사업·무선국 같은 대상 → 문서명·조문제목에 걸리면 가산
  var acc = new Map();
  var putHit = function(r, act) {
    var cur = acc.get(r.id);
    if (cur) { if (act > cur._act) cur._act = act; }
    else { acc.set(r.id, Object.assign({}, r, { _hits: 0, _act: act, _top: 0 })); }
  };
  // 행위 가중은 어휘의 출처로 차등한다: LAW_SYNONYMS 출신(정책어→법령표제어로 '번역'된 말,
  // 예: 종료→휴업·폐업)은 7, 그 외(질문 원어·LLM 확장)는 5. 원어가 조문 제목에 우연히
  // 있는 경우('조난통신 종료 통보')는 대개 다른 제도라, 번역된 표제어보다 낮게 본다.
  var tw = RagCore.titleActWeights(keywords, kq);   // 제외어(#173) 뺀 조회 키워드 + 행위 가중(사전 출신 7·그 외 5) — rag_core.js
  var kwActive = tw.kwActive, actOf = tw.actOf;
  var lawRows = kwActive.length
    ? await metaRpc('search_law_articles_kw', { p_keywords: kwActive, p_title_limit: 40, p_content_limit: 10 }, quiet)
        .then(function(r) { return r.data || []; })
        .catch(function(e) { console.warn('조문 정밀검색 오류:', e); return []; })
    : [];
  lawRows = yakDropRows(lawRows, yakGate(query), quiet);   // 약관 게이트 ⓑ(#312-보론) — rankLawHits 앞
  // 반환 순서(키워드 → 제목 적중 → 본문 적중 → 순위)대로 넣는다 — 같은 조문의 대표 청크가 실행마다 같아진다
  lawRows.forEach(function(r) {
    putHit({ id: r.id, doc_name: r.doc_name, article_no: r.article_no, content: r.content },
           r.hit_col === 'title' ? actOf[r.kw_ord - 1] : 0);
  });

  // 주제 점수(부분문자열)·정렬(점수→법령 위계→문서명·조문번호)·같은 조문 대표 1건·상한 — rag_core.js rankLawHits (#215)
  return RagCore.rankLawHits(acc.values(), kq, limit);
}

async function fetchLawTrackContext() {
  // AI 자문 보조용: 최근 법령·고시 개정 + 입법예고 동향(요약). 조문 인용은 지식베이스 원문 우선.
  if (!sb) return '';
  try {
    // RPC `law_track_recent`(B-5, #208, 2026-09-24): 종전에는 law_amendments 전량(286행)을 받아 브라우저에서
    // 법령별 최신 1건 → 입법예고 전부 + 시행예정 + 최근 180일 → 공포일 내림차순 25건으로 걸렀다. 같은 규칙을 서버가 적용해 25행만 보낸다.
    var resp = await metaRpc('law_track_recent', { p_days: 180, p_limit: 25 });
    var items = resp.data || [];
    var dg = function(v) { return String(v || '').replace(/\D/g, ''); };
    if (!items.length) return '';
    var fmt = function(v) { var d = dg(v); return d.length === 8 ? d.slice(0,4)+'.'+d.slice(4,6)+'.'+d.slice(6) : '—'; };
    var lines = items.map(function(r) {
      var typ = r.law_type === 'lsAnc' ? '입법예고' : (r.ann_type || '개정');
      var dates = r.law_type === 'lsAnc' ? ('의견마감 ' + fmt(r.enf_dt)) : ('공포 ' + fmt(r.public_dt) + ', 시행 ' + fmt(r.enf_dt));
      var sm = (r.summary || '').trim();
      return '\u2022 [' + typ + '] ' + (r.law_nm || '') + ' (' + dates + ')' + (sm ? ': ' + sm : '');
    });
    return '\n\n---\n\n[최근 행정부 법령·고시 개정·입법예고 동향]\n' +
      '(최근 추적된 변경/입법예고 요약. 정확한 조문 인용은 지식베이스 법령 원문을 우선하세요.)\n' +
      lines.join('\n');
  } catch (e) {
    console.warn('lawtrack context 로드 실패:', e);
    return '';
  }
}

// ── 국회 동향 컨텍스트 (참고용 보조 블록) ──────────────────────────────
//
// 운영자 요구: 자문 답변에 "국회에서 이런 논의도 진행되고 있다" 정도를 참고로 붙인다.
// 조문·기사처럼 '근거' 계층이 아니라 '배경' 계층이므로 컨텍스트 맨 뒤에 소량만 붙이고,
// 프롬프트에서 확정 법령처럼 서술하지 못하게 막는다(system_prompt.js [국회 동향 활용 원칙]).
//
// 비용 0 — 임베딩 호출을 추가하지 않는다. assembly_speeches(~1.1천건)·assembly_bills(~230건)는
// 규모가 작고 summary가 이미 정제돼 있어 ilike 텍스트 검색만으로 상위 적중이 나온다(실측).
// trgm·pgvector로 올리면 질의 임베딩 1회가 더 붙는데 정확도 이득이 없다.
//
// 정확도 장치 3가지 (전부 실측으로 정한 값 — 완화하면 'AI'(발언 절반이 적중)처럼
// 흔한 말 하나에 무관 발언이 4건 딸려 온다):
//  ① topic은 회의록 요약 시 붙인 통제 어휘 태그다("주파수, 이동통신"). 태그가 질문 문장에
//     그대로 들어 있으면(역방향 포함) 강한 신호로 +3.
//  ② 적중 키워드가 1개뿐이면, 그 키워드가 topic에 걸렸고 전체의 ~4% 이하에서만 나오는
//     희소어일 때만 통과시킨다(앵커). '알뜰폰'(17건)·'전자파'(4건)는 통과, 'AI'(582건)는 탈락.
//  ③ 법안은 키워드 점수 3점 이상(법안명 적중 또는 요약 3회 적중)을 먼저 쓰고, 하나도 없을
//     때만 '키워드 2개 동시 적중'으로 완화한다 — 뉴스 컨텍스트의 strong/fallback과 같은 원칙.
var ASM_RARE_MAX = RagCore.ASM_RARE_MAX;   // 국회 발언 희소어 상한 — rag_core.js

async function fetchAssemblyTrendContext(query) {
  if (!sb || !query) return '';
  try {
    // 뉴스와 같은 키워드 추출기를 쓴다 — 회의록 요지·법안 요약은 법령 조문이 아니라
    // 뉴스에 가까운 서술문이라, 법령용 extractKeywords의 좁은 불용어로는 잡음이 남는다.
    var kws = extractNewsKeywords(query).slice(0, 5)
      .map(function(k) { return String(k).replace(/[%_,.*()]/g, ' ').trim(); })
      .filter(function(k) { return k.length >= 2; });
    if (!kws.length) return '';
    var qLower = String(query).toLowerCase();

    // 키워드당 1회씩만 조회(최신순 상한). count:'exact'로 희소도(②)를 같은 요청에서 받는다.
    var spP = kws.map(function(k) {
      return sb.from('assembly_speeches')
        .select('speaker,position,meeting_date,agenda,topic,summary', { count: 'exact' })
        .or('topic.ilike.*' + k + '*,agenda.ilike.*' + k + '*,summary.ilike.*' + k + '*')
        .order('meeting_date', { ascending: false }).limit(25)
        .then(function(r) { return { kw: k, rows: r.data || [], total: r.count || 0 }; })
        .catch(function() { return { kw: k, rows: [], total: 0 }; });
    });
    var blP = kws.map(function(k) {
      return sb.from('assembly_bills')
        .select('bill_name,proposer,committee,proc_result,propose_dt,summary,notice_end_dt')
        .or('bill_name.ilike.*' + k + '*,summary.ilike.*' + k + '*')
        .order('propose_dt', { ascending: false, nullsFirst: true }).limit(15)
        .then(function(r) { return { kw: k, rows: r.data || [] }; })
        .catch(function() { return { kw: k, rows: [] }; });
    });
    var spRes = await Promise.all(spP);
    var blRes = await Promise.all(blP);

    var rare = {};
    spRes.forEach(function(r) { rare[r.kw] = r.total; });

    // ── 발언 채점 ──
    var spMap = {};
    spRes.forEach(function(r) {
      r.rows.forEach(function(s) {
        var key = (s.meeting_date || '') + '|' + (s.speaker || '') + '|' + String(s.summary || '').slice(0, 40);
        if (!spMap[key]) spMap[key] = s;
      });
    });
    var speeches = Object.keys(spMap).map(function(key) {
      var s = spMap[key];
      // ilike는 대소문자 무시라 JS 재검증도 소문자로 맞춘다('AI' 질의가 0점이 되는 것 방지)
      var topic = String(s.topic || '').toLowerCase();
      var agenda = String(s.agenda || '').toLowerCase();
      var sm = String(s.summary || '').toLowerCase();
      var score = 0, mk = 0, anchor = false;
      kws.forEach(function(k) {
        var lk = k.toLowerCase();
        var inT = topic.indexOf(lk) >= 0, inA = agenda.indexOf(lk) >= 0, inS = sm.indexOf(lk) >= 0;
        if (!inT && !inA && !inS) return;
        mk++;
        score += inT ? 3 : (inA ? 2 : 1);
        if (inT && rare[k] && rare[k] <= ASM_RARE_MAX) anchor = true;   // ②
      });
      var tagHit = topic.split(',').some(function(t) {                  // ①
        t = t.trim();
        return t.length >= 2 && qLower.indexOf(t) >= 0;
      });
      if (tagHit) score += 3;
      return { row: s, score: score, ok: (mk >= 2 || anchor) && score >= 4 };
    }).filter(function(x) { return x.ok; })
      .sort(function(a, b) {
        if (b.score !== a.score) return b.score - a.score;
        return String(b.row.meeting_date || '').localeCompare(String(a.row.meeting_date || ''));
      }).slice(0, 4);

    // ── 법안 채점 ──
    var blMap = {};
    blRes.forEach(function(r) {
      r.rows.forEach(function(b) {
        var key = (b.bill_name || '') + '|' + (b.proposer || '') + '|' + (b.propose_dt || '');
        if (!blMap[key]) blMap[key] = b;
      });
    });
    var today = new Date().toISOString().slice(0, 10);
    var bills = Object.keys(blMap).map(function(key) {
      var b = blMap[key];
      var name = String(b.bill_name || '').toLowerCase();
      var sm = String(b.summary || '').toLowerCase();
      var score = 0, mk = 0;
      kws.forEach(function(k) {
        var lk = k.toLowerCase();
        var inN = name.indexOf(lk) >= 0, inS = sm.indexOf(lk) >= 0;
        if (!inN && !inS) return;
        mk++;
        score += inN ? 3 : 1;
      });
      // 의견등록이 아직 열려 있는 건은 실무 행동거리가 있으므로 우대 — 단, 순위 가점일 뿐
      // 통과 기준(③)에는 넣지 않는다. 넣으면 무관 법안이 마감일만으로 올라온다(실측).
      return { row: b, score: score, mk: mk, open: !!(b.notice_end_dt && b.notice_end_dt >= today) };
    });
    var strongB = bills.filter(function(x) { return x.score >= 3; });
    var pickB = (strongB.length ? strongB : bills.filter(function(x) { return x.mk >= 2; }))
      .sort(function(a, b) {
        var sa = a.score + (a.open ? 2 : 0), sbv = b.score + (b.open ? 2 : 0);
        if (sbv !== sa) return sbv - sa;
        // propose_dt가 null인 건은 입법예고 접수분(최신) — 뒤로 밀지 않는다
        return String(b.row.propose_dt || '9999').localeCompare(String(a.row.propose_dt || '9999'));
      }).slice(0, strongB.length ? 3 : 2);

    if (!speeches.length && !pickB.length) {
      console.log('[국회 동향] 키워드(' + kws.join(', ') + ') → 관련 논의 없음(블록 생략)');
      return '';
    }

    var lines = [];
    if (speeches.length) {
      lines.push('▸ 과방위 회의 발언');
      speeches.forEach(function(x) {
        var s = x.row;
        lines.push('  · [' + String(s.meeting_date || '').slice(0, 10) + '] ' + (s.speaker || '') +
          (s.position ? '(' + s.position + ')' : '') + ': ' +
          String(s.summary || '').replace(/\s+/g, ' ').trim().slice(0, 220) +
          (s.agenda ? ' [안건: ' + String(s.agenda).replace(/\s+/g, ' ').trim().slice(0, 40) + ']' : ''));
      });
    }
    if (pickB.length) {
      lines.push((speeches.length ? '' : '') + '▸ 관련 국회 법안');
      pickB.forEach(function(x) {
        var b = x.row;
        var meta = [b.proposer, b.propose_dt ? '발의 ' + b.propose_dt : '', b.proc_result]
          .filter(Boolean).join(' / ');
        lines.push('  · ' + (b.bill_name || '') + (meta ? ' (' + meta + ')' : '') +
          (b.summary ? ': ' + String(b.summary).replace(/\s+/g, ' ').trim().slice(0, 200) : '') +
          (x.open ? '\n    ※ 국회 입법예고 의견등록 가능 — 마감 ' + b.notice_end_dt : ''));
      });
    }
    console.log('[국회 동향] 키워드(' + kws.join(', ') + ') → 발언 ' + speeches.length +
      '건, 법안 ' + pickB.length + '건');

    return '\n\n---\n\n[국회 동향 — 참고용 배경]\n' +
      '아래는 과방위 회의록(발언 요지)과 국회 법안 DB에서 이번 질문과 관련돼 보이는 항목을 추린 것입니다.\n' +
      '확정된 법령 내용이 아니라 "국회에서 이런 논의가 진행되고 있다"는 참고 배경입니다. ' +
      '답변의 근거는 위 조문·법령요약·기사를 우선하고, 이 블록은 필요할 때만 답변 말미에 짧게 덧붙이세요.\n\n' +
      lines.join('\n');
  } catch (e) {
    console.warn('국회 동향 컨텍스트 실패(건너뜀):', e);
    return '';
  }
}

var buildRagContext = RagCore.buildRagContext;   // 조문 참조 블록 문구 — rag_core.js (#215, 점수 표기 없음)

// ── 시행예정 개정본 컨텍스트 (Phase 3) ─────────────────────────────
//
// RAG가 가져온 것은 '현행' 조문뿐이다(only_current=true). 그런데 법령은 공포 후
// 시행 전인 개정본이 이미 확정돼 있는 경우가 많고(정보통신망법은 2026.9.11 /
// 2026.10.1 / 2027.4.1 세 시점), 실무 답변은 "지금은 A인데 언제부터 B가 된다"까지
// 알려줘야 쓸모가 있다. 여기서 인용된 조문에 대응하는 시행예정 조문 원문을 붙인다.
//
// 문자열 diff는 하지 않는다 — 현행 등재본의 다수가 PDF 추출본이라 줄바꿈·따옴표·
// 날짜 표기가 API본과 달라 기계 비교는 위양성이 100% 난다. 양쪽 원문을 나란히 주고
// 무엇이 달라지는지는 모델이 읽어 판단하게 한다.
var lastPendingNotice = null;   // 답변 하단 배지용 [{law_name, enf_date}]

// ── 별표 동반 인출 ────────────────────────────────────────────────
//
// 조문과 별표는 별개 청크라 서로 끌어주지 못한다. "무선국 변경신고 금액?"에
// 시행령 제95조("변경허가를 신청하는 자는 별표 12에 따른 수수료를 낸다")는
// 잡혔는데 정작 금액이 적힌 별표12는 안 따라와, 자문이 "원문을 별도 확인하라"고
// 답했다 — DB에 있는 자료를 두고 사용자를 밖으로 내보낸 것이다. (배경역사 #43)
//
// 왜 검색으로는 못 잡나(실측): 별표12 첫 청크의 시맨틱 유사도가 그 질문에서
// 0.408로 임계값 0.45 미달. 별표 제목을 머리말로 붙여 재임베딩해도 0.406으로
// 그대로였다 — 「변경신고」(법 제22조의2)와 「변경허가」(제21조)는 다른 제도라
// 어휘를 손봐도 좁혀지지 않는다. 반면 둘을 잇는 다리인 제95조는 이미 잡혔다.
// 그래서 검색 확률을 올리는 대신 **인용 관계를 규칙으로 따라간다**.
var lastAnnexSources = [];       // 답변 하단 '참조 별표' 배지용
var lastAnnexIds = [];           // 실은 별표 조각 「법령명|별표 N|chunk_index」(덧붙이기 별표 칸은 앞에 +) — 회귀 하네스 annexIds 칸(장동선 판정 §4-7, rag.ts와 같은 꼴)
var lastAnnexUnits = [];         // 1단계에서 실제로 실은 별표 열쇠 「문서명|번호」 — 덧붙이기 별표 칸이 같은 별표를 다시 고르지 않게 fetchAddOns(opts.baseAnnex)에 넘긴다(2026-12-08, rag.ts units와 같음)
var ANNEX_MAX_UNITS  = RagCore.ANNEX_MAX_UNITS;    // 질문당 별표 개수 — rag_core.js
var ANNEX_MAX_CHUNKS = RagCore.ANNEX_MAX_CHUNKS;   // 별표당 청크 — rag_core.js

// askedP(#335) = 질문이 지목한 별표 [{doc_name, no}](RagCore.fetchNamedAnnexes) — 있으면 상한 ANNEX_MAX_UNITS 안에서 조문 인용보다 먼저, 근거 조문이 없어도 싣는다.
// 별표를 적지 않은 질문은 빈 배열이라 종전과 바이트 같다. rag.ts buildAnnexContext와 동일 유지.
// onUnits(통째 싣기 — ANNEX_OPTS.whole, 꺼 두면 안 넘긴다) = 2칸이 정해진 뒤 한 번 불러 실을 별표 목록을 바꿔 받는다(호출측이 덧붙이기를 기다려 RagCore.fetchAnnexWhole).
async function buildAnnexContext(chunks, question, askedP, onUnits) {
  lastAnnexSources = [];
  lastAnnexIds = [];
  lastAnnexUnits = [];
  var asked = [];
  try { asked = (askedP ? await askedP : []) || []; } catch (e) { asked = []; }
  chunks = chunks || [];
  if (!sb || (!chunks.length && !asked.length)) return '';
  try {
    // 1) 검색된 '조문' 청크에서 별표 인용을 뽑는다. 별표·별지 청크 자신은 제외(자기 참조 방지).
    //    「다른 법령」 별표 N 형태는 건너뛴다 — 같은 문서의 같은 번호 별표를 붙이면
    //    엉뚱한 표가 들어간다(전체 인용 978건 중 90건이 타 법령 인용).
    //    고르는 규칙은 rag_core.js fetchAnnexUnits 한 곳(2026-12-08 — 종전엔 이 파일과 rag.ts가 같은 고리를 따로 돌았다): 질문이 지목한 별표(#335)
    //    첫 자리 → 조문 인용(annexWanted: 약관 문서 ⓓ·급이 다른 「영 [별표N]」 건너뜀) 순으로, **조각이 있는 것만** ANNEX_MAX_UNITS개.
    //    종전엔 앞 두 개를 자른 뒤 조회해, 조각 없는 별표(고시 제4조의 「영 [별표19]」 — 그 고시엔 별표 1·2뿐)가 두 칸을 빈 채로 차지했다.
    //    인용이 없어도 그냥 끝내면 안 된다 — 아래 2)의 '표 머리 보충'이 필요한 경우가 바로 이 경우다(별표 조각만 검색되고 조문은 안 잡힌 질문).
    //    첫 청크는 무조건(표의 열 이름이 여기에만 있다), 나머지는 질문 키워드 적중 수 → 질문 유사도 → 번호 순(pickAnnexChunks) —
    //    별표 통째(ANNEX_OPTS.whole, 아래 onUnits)는 켬(12-11 운영자 결정, 전체 상한 70,000과 함께). rag.ts와 동일 유지.
    var units = await RagCore.fetchAnnexUnits(chunks, asked, function(d, no) { return fetchAnnexUnit(d, '별표 ' + no + '(', question); }, question);
    if (onUnits) units = await onUnits(units);

    var blocks = [];
    for (var i = 0; i < units.length; i++) {
      var w = units[i];
      var all = w.all, picked = w.picked;
      lastAnnexUnits.push(w.doc_name + '|' + w.no);

      var title = (all[0].article_no || ('별표 ' + w.no));
      var omitted = all.length - picked.length;
      blocks.push('[' + w.doc_name + ' ' + title + ']'
        + (w.asked ? '\n※ 질문이 지목한 별표입니다.' : '')     // #335 — 조문 인용 별표는 종전 바이트 그대로
        + (omitted > 0 ? '\n※ 이 별표는 전체 ' + all.length + '개 조각 중 질문과 가까운 ' + picked.length + '개만 실었습니다. 표의 일부만 보이면 그렇게 밝히세요.' : '')
        + '\n' + picked.map(function(c) { return c.content; }).join('\n'));
      lastAnnexSources.push(w.doc_name.split('(')[0].trim() + ' ' + title.split('(')[0].trim());
      picked.forEach(function(c) { lastAnnexIds.push(w.doc_name.split('(')[0].trim() + '|별표 ' + w.no + '|' + c.chunk_index); });
    }
    // 2) 별표 청크가 검색으로 직접 잡혔는데 '첫 조각'이 빠진 경우 그것만 보충한다.
    //    표의 열 이름은 첫 조각에만 있어서, 가운데 조각만 들어가면 모델은
    //    '│1만원 │― │―│' 같은 숫자열만 보고 무슨 항목인지 모른다(실측: 별표 27이 그랬다).
    //    대상은 **검색 상위 5위 안에 든 별표**로 좁힌다. 검색에 걸린 모든 별표에
    //    머리를 붙였더니 질문과 무관한 표(적합성평가 시험수수료, 상호인정협정 별표)까지
    //    딸려 왔다. 하위권 별표는 어차피 근거로 안 쓰인다.
    //    그리고 '첫 조각이 빠진 것'만 먼저 추린 뒤에 개수 상한을 건다 —
    //    먼저 자르면 이미 충족된 별표가 자리를 차지해 정작 필요한 것이 잘린다(실측 사고).
    var needHead = {}, headBlocks = [];
    chunks.slice(0, 5).forEach(function(c) {
      if (!/^별표/.test(c.article_no || '')) return;
      var k = c.doc_name + '|' + String(c.article_no).split('(')[0];
      if (!needHead[k]) needHead[k] = c;
    });
    var heads = Object.keys(needHead);
    for (var j = 0; j < heads.length && headBlocks.length < 2; j++) {
      var hc = needHead[heads[j]];
      var prefix = String(hc.article_no).split('(')[0];
      var hr = await sb.from('document_chunks')
        .select('chunk_index,article_no,content')
        .eq('doc_name', hc.doc_name).eq('status', 'current')
        .like('article_no', prefix + '(%')
        .order('chunk_index', { ascending: true }).limit(1);
      if (hr.error || !hr.data || !hr.data.length) continue;
      var first = hr.data[0];
      // 이미 검색 결과에 첫 조각이 들어 있으면 중복이므로 건너뛴다
      if (chunks.some(function(c) { return c.doc_name === hc.doc_name && c.chunk_index === first.chunk_index; })) continue;
      // 1)에서 이 별표를 통째로 실었다면 머리도 이미 들어갔다
      if (lastAnnexSources.indexOf(hc.doc_name.split('(')[0].trim() + ' ' + prefix) >= 0) continue;
      headBlocks.push('[' + hc.doc_name + ' ' + (first.article_no || prefix) + ' — 표 머리(열 이름)]\n' + first.content);
      lastAnnexSources.push(hc.doc_name.split('(')[0].trim() + ' ' + prefix + ' 머리');
      lastAnnexIds.push(hc.doc_name.split('(')[0].trim() + '|' + prefix + '|' + first.chunk_index);
    }
    if (headBlocks.length) {
      blocks.push('※ 아래는 위 검색 결과에 열 이름 없이 일부만 실린 표의 머리 부분입니다. 숫자가 어느 항목인지 여기서 확인하세요.\n\n'
        + headBlocks.join('\n\n'));
    }

    if (!blocks.length) return '';
    return '\n\n---\n\n[인용 조문이 가리키는 별표 원문]\n'
      + '위 조문이 "별표 N에 따른다"고 한 그 별표를 함께 싣습니다. **금액·기준·요율은 조문이 아니라 이 별표가 정본**이므로 여기서 인용하세요. '
      + '단, 질문이 묻는 항목이 이 별표에 없으면 없다고 답하고 임의로 유추하지 마세요.\n\n'
      + blocks.join('\n\n---\n\n');
  } catch(e) {
    console.warn('별표 동반 인출 실패(건너뜀):', e);
    return '';
  }
}

async function buildPendingContext(chunks) {
  lastPendingNotice = null;
  if (!sb || !chunks || !chunks.length) return '';
  try {
    // (문서, 조번호) 쌍으로 모은다. 문서 목록과 조번호 목록을 따로 넘기면 교차곱이 되어
    // 시행령의 제58조의2를 인용했는데 본법 제58조의2가 딸려 오는 식의 오매칭이 난다.
    var docs = [], pairs = [], seen = {};
    chunks.forEach(function(c) {
      if (!c.doc_name) return;
      if (docs.indexOf(c.doc_name) < 0) docs.push(c.doc_name);
      var m = String(c.article_no || '').replace(/^제/, '').match(/^([0-9]+조(?:의[0-9]+)?)/);
      if (!m) return;
      var k = c.doc_name + '|' + m[1];
      if (seen[k]) return;
      seen[k] = 1;
      pairs.push({ doc: c.doc_name, key: m[1] });
    });
    if (!docs.length) return '';

    var res = await Promise.all([
      sb.rpc('pending_versions_for_docs', { p_docs: docs }),
      pairs.length ? sb.rpc('fetch_pending_articles', { p_pairs: pairs, p_limit: 16 })
                   : Promise.resolve({ data: [] })
    ]);
    var vers = (res[0] && !res[0].error) ? (res[0].data || []) : [];
    var arts = (res[1] && !res[1].error) ? (res[1].data || []) : [];
    if (!vers.length) return '';

    function fmtD(v) { return v && v.length === 8 ? v.slice(0,4)+'.'+v.slice(4,6)+'.'+v.slice(6,8) : (v || ''); }

    // 법령별 시행 일정 요약 — 조문이 매칭되지 않아도 이건 알려줄 수 있어야 한다
    var byLaw = {};
    vers.forEach(function(v) { (byLaw[v.law_name] = byLaw[v.law_name] || []).push(v); });
    var schedule = Object.keys(byLaw).map(function(nm) {
      return '· ' + nm + ': ' + byLaw[nm].map(function(v) {
        return fmtD(v.enf_date) + ' 시행(제' + v.law_no + '호)';
      }).join(' → ');
    }).join('\n');

    // 총량 상한 — 과태료 조문처럼 긴 조문이 몇 개만 걸려도 수만 자가 된다.
    // 조문을 중간에서 자르면 모델이 잘린 문구를 인용할 수 있으므로 조문 단위로 끊고,
    // 빠진 건수는 명시한다(조용한 누락 금지).
    var BUDGET = 24000, used = 0, kept = [], dropped = 0;
    arts.forEach(function(a) {
      var s = '[시행예정 조문] ' + a.law_name + ' 제' + a.law_no + '호 — ' + fmtD(a.enf_date)
        + ' 시행 예정 | ' + a.article_no + '\n' + a.content;
      if (used + s.length > BUDGET && kept.length) { dropped++; return; }
      used += s.length; kept.push(s);
    });
    var body = kept.join('\n\n---\n\n')
      + (dropped ? '\n\n(분량 상한으로 시행예정 조문 ' + dropped + '건 생략 — 필요하면 해당 조문을 지목해 다시 질문하도록 안내하세요)' : '');

    lastPendingNotice = vers.map(function(v) { return { law_name: v.law_name, enf_date: v.enf_date }; });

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
  } catch (e) {
    console.warn('시행예정 컨텍스트 조회 실패:', e);
    return '';   // 페일소프트 — 시행예정 조회가 실패해도 자문은 현행 기준으로 정상 동작
  }
}

// ── 시행 전 제정 법령(#311) — 현행판 없이 시행예정판만 있는 새 법령(law_pending.watch_doc_name 없음)의 원문. 관련 판정·조 고르기·문구는
// rag_core.js fetchPendingNew 한 곳이고 여기는 DB 조회 둘만 댄다(rag.ts fetchPendingNewDocs·fetchPendingNewRows와 같은 입력 — 한쪽만 고치지 말 것).
var PENDING_NEW_EMPTY = { text: '', chunks: [], ids: [], laws: [], docs: 0, gate: null };
function fetchNewLawDocs() {
  return sb.from('law_pending').select('doc_name, law_name, law_no, enf_date')
    .is('watch_doc_name', null).eq('sync_state', 'loaded').order('enf_date', { ascending: true }).limit(RagCore.PENDING_NEW_OPTS.maxDocs)
    .then(function(r) { if (r.error) throw new Error('law_pending: ' + (r.error.code || r.error.message)); return r.data || []; });
}
// 그 문서 조각 + 질문 유사도(match_chunks_semantic_in_doc — 질문 그대로의 voyage-4-lite, searchKeywords와 같은 임베딩이라 추가 호출 없음).
// 임베딩·RPC가 실패하면 유사도 0의 일반 조회 — 요약 검색 판정(G1)만으로도 짧은 법령은 전문이 들어간다.
async function fetchNewLawRows(userText, doc, n) {
  var emb = await getQueryEmbedding(userText);
  if (emb) {
    var r = await sb.rpc('match_chunks_semantic_in_doc', { query_embedding: emb, p_doc_name: doc, match_count: n });
    if (!r.error && Array.isArray(r.data)) return r.data;
  }
  var r2 = await sb.from('document_chunks').select('id, doc_name, chunk_index, article_no, content').eq('doc_name', doc).order('chunk_index', { ascending: true }).limit(n);
  return (r2.data || []).map(function(c) { return Object.assign({}, c, { similarity: 0 }); });
}
function kstTodayYmd() { return new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10).replace(/-/g, ''); }
// ── 사업자 이용약관 구역(#312-보론2, (D)) — 비공개 약관 문서를 질문 원문에 약관 낱말이 있을 때만 그 문서 안 의미검색으로 고른 조로 따로 싣는다.
// 발동·고르기·문구는 rag_core.js fetchYakSection 한 곳이고 여기는 조회 둘만 댄다(rag.ts fetchYakRows·fetchYakApproved와 같은 입력 — 한쪽만 고치지 말 것).
var YAK_SECTION_EMPTY = { text: '', chunks: [], ids: [], words: [], keys: [], top: null, chars: 0, docs: 0, approved: null, error: null };
var VERIFY_IDS_MAX = 120;   // verify-citations가 받는 조각 id 상한(index.ts) — 넘친 수를 yak_section 행 ids_cut에 남긴다
// 문서 조각 + 질문 유사도 — 일반 조회 폴백은 두지 않는다(유사도 없이는 조를 못 고른다 → 빈 구역). 질문 그대로의 임베딩(메모화 — Voyage 추가 0).
async function fetchYakRows(userText, doc, n) {
  var emb = await getQueryEmbedding(userText);
  if (!emb) throw new Error('임베딩 없음');
  var r = await sb.rpc('match_chunks_semantic_in_doc', { query_embedding: emb, p_doc_name: doc, match_count: n });
  if (r.error) throw new Error('match_chunks_semantic_in_doc: ' + (r.error.code || r.error.message));
  return r.data || [];
}
// 그 문서 첫 조각의 is_approved — 승인돼 있으면 구역을 비운다(검색에 이미 들어온다). 실패는 fail-open(rag_core가 'unknown'으로).
function fetchYakApproved(doc) {
  return sb.from('document_chunks').select('is_approved').eq('doc_name', doc).eq('chunk_index', 0).limit(1)
    .then(function(r) { if (r.error) throw new Error('document_chunks: ' + (r.error.code || r.error.message)); return r.data && r.data[0] ? r.data[0].is_approved === true : null; });
}
// 번호 지목(#311-보론) — RagCore.fetchNamedArticles의 pend 재료: 시행 전 제정 법령 문서들의 조 목록(현행판이 없어 status는 pending — 상태로 거르지 않는다).
// rag.ts fetchPendingNewKeyRows·pendingNamedOpts와 같은 조건(한쪽만 고치지 말 것). docsP = 같은 요청이 fetchPendingNew와 나눠 쓰는 law_pending 조회.
function fetchNewLawKeyRows(docNames) {
  return sb.from('document_chunks').select('doc_name, article_no').in('doc_name', docNames).eq('is_approved', true)
    .not('article_no', 'is', null).order('id', { ascending: true }).limit(2000)
    .then(function(r) { if (r.error) throw new Error('document_chunks: ' + (r.error.code || r.error.message)); return r.data || []; });
}
function pendingNamedOpts(docsP) {
  return { docs: function() { return docsP; }, keyRows: fetchNewLawKeyRows, today: kstTodayYmd() };
}

// ── 관련 법령 체계(관계도 주제) 구역(#329) — 고르기·문구·줄 순서는 rag_core.js(fetchTopics·buildTopicContext) 한 곳이고 여기는 관계도 원본 행만 댄다
// (rag.ts loadTopicGraph와 같은 조회 — 한쪽만 고치지 말 것). law_graph는 매일 17시 재구축되는 산출물이라 페이지당 한 번(1시간 지나면 다시) 읽는다.
// full=false(구역이 꺼짐)면 주제 노드만 — <lawmap> 지침의 기존 주제명 목록(종전 lawTopicsP)만 쓴다. 1000행 페이지네이션은 빼지 말 것(PostgREST max-rows 1000, #28).
var TOPIC_SRC_PREFIX = '관계도 주제: ';   // 출처 칸 배지 — 목록 문서명은 출처에 넣지 않는다(설계 D5)
var TOPICS_EMPTY = { picked: [], best: 0, bestRaw: 0, cands: 0, blocked: false, bases: 0 };
var TOPIC_CTX_EMPTY = { text: '', names: [], scores: [], raws: [], chars: 0, present: [] };
var _topicGraphCache = {};
async function topicGraphPaged(build) {
  var all = [];
  for (var from = 0; from < 20000; from += 1000) {
    var r = await build().order('id').range(from, from + 999);
    if (r.error) throw new Error('law_graph: ' + (r.error.code || r.error.message));
    all = all.concat(r.data || []);
    if ((r.data || []).length < 1000) break;
  }
  return all;
}
function loadTopicGraph(full) {
  var k = full ? 'full' : 'topics', c = _topicGraphCache[k];
  if (c && Date.now() - c.at < 3600e3) return c.p;
  var p = (async function() {
    var topics = await topicGraphPaged(function() { return sb.from('law_graph_nodes').select('id,name,description').eq('node_type', 'topic'); });
    if (!full || !topics.length) return { topics: topics, edges: [], nodes: [] };
    var ids = topics.map(function(t) { return t.id; }), isT = {};
    ids.forEach(function(i) { isT[i] = 1; });
    var both = await Promise.all(['source_id', 'target_id'].map(function(col) {
      return topicGraphPaged(function() { return sb.from('law_graph_edges').select('id,source_id,target_id,description,weight').in(col, ids); });
    }));
    var edges = both[0].concat(both[1]), endIds = [];
    edges.forEach(function(e) { [e.source_id, e.target_id].forEach(function(i) { if (!isT[i] && endIds.indexOf(i) === -1) endIds.push(i); }); });
    var batches = [];
    for (var i = 0; i < endIds.length; i += 150) batches.push(endIds.slice(i, i + 150));
    var got = await Promise.all(batches.map(function(b) {
      return sb.from('law_graph_nodes').select('id,name,node_type,doc_name').in('id', b)
        .then(function(r) { if (r.error) throw new Error('law_graph_nodes: ' + (r.error.code || r.error.message)); return r.data || []; });
    }));
    return { topics: topics, edges: edges, nodes: [].concat.apply([], got) };
  })();
  _topicGraphCache[k] = { at: Date.now(), p: p };
  p.catch(function() { if (_topicGraphCache[k] && _topicGraphCache[k].p === p) delete _topicGraphCache[k]; });   // 실패는 다음 요청에서 다시
  return p;
}

// ── 법령·규제 요약 지식베이스(regulatory-kb / kb_chunks) ──
// document_chunks(조문 원문)와 별개 레이어. 조문 원문 인용은 RAG 우선, 여기는 요약·적용범위·실무 맥락.
// 시맨틱은 법률 특화 voyage-law-2로 질의 임베딩(저장도 law-2) + trgm 병행. 기본 현행본(current)만.
async function searchKbSummaries(query) {
  try {
    if (!sb || !query || query.trim().length < 2) return [];
    var trgmP = metaRpc('search_kb_chunks_trgm', { query_text: query, match_threshold: 0.10, match_count: 6, only_current: true })
      .then(function(r) { return r.data || []; }).catch(function(e) { console.warn('kb trgm 오류(건너뜀):', e); return []; });
    var semP = getQueryEmbedding(query, 'voyage-law-2').then(function(emb) {
      if (!emb) return [];
      return metaRpc('match_kb_chunks_semantic', { query_embedding: emb, match_threshold: 0.35, match_count: 6, only_current: true })
        .then(function(r) { return r.data || []; }).catch(function(e) { console.warn('kb 시맨틱 오류(건너뜀):', e); return []; });
    });
    var trgm = await trgmP, sem = await semP;
    var seen = {}, out = [];
    var key = function(r) { return r.doc_id + ':' + r.chunk_idx; };
    sem.forEach(function(r) { r._score = (r.similarity || 0) * 10; out.push(r); seen[key(r)] = r; });
    trgm.forEach(function(r) {
      var k = key(r);
      if (seen[k]) { seen[k]._score += (r.trgm_score || 0) * 5; }
      else { r._score = (r.trgm_score || 0) * 5; out.push(r); seen[k] = r; }
    });
    out.sort(function(a, b) { return b._score - a._score; });
    return out.slice(0, 5);
  } catch(e) { console.warn('법령요약 검색 실패(건너뜀):', e); return []; }
}

function buildKbContext(rows) {
  lastKbSources = [];
  if (!rows || rows.length === 0) return '';
  // 실제 프롬프트에 들어간 요약·실무 문서만 출처로 남긴다 — 그동안 kb 레이어(법령요약 165 + 실무안내 38)는
  // 배지에 전혀 표시되지 않아 "쓰였는지" 확인할 방법이 없었다. 뉴스(#35)와 같은 무음 구멍. (배경역사 #41)
  rows.forEach(function(r) {
    var t = (r.title || '').trim();
    if (t && lastKbSources.indexOf(KB_SRC_PREFIX + t) === -1) lastKbSources.push(KB_SRC_PREFIX + t);
  });
  return RagCore.buildKbContext(rows);   // 문구는 rag_core.js (#215)
}

// ════════════════════════════════════════════
//  Claude API
// ════════════════════════════════════════════
let chatHistory = [];
let isSending = false;

// 대화 이력 상한(B-8, #209): 종전엔 한 화면의 질문·답을 전부 매번 다시 보내, 질문이 쌓일수록 입력 토큰(비캐시)이
// 불었고 — 근거 자료는 지금 질문 것만 들어가므로 — 오래된 답이 근거 없이 따라다녔다. 모델에는 직전 3턴,
// 그리고 이전 대화 합계 24,000자 이내만 보낸다(오래된 것부터 뺌). 화면·chatHistory는 그대로 둔다.
const ADV_HIST_TURNS = 3;
const ADV_HIST_CHARS = 24000;
function trimAdvHistory(hist) {
  var cur = hist[hist.length - 1];
  var pairs = [];
  for (var i = 0; i + 1 < hist.length - 1; i += 2) pairs.push([hist[i], hist[i + 1]]);
  var keep = [], chars = 0;
  for (var j = pairs.length - 1; j >= 0 && keep.length < ADV_HIST_TURNS; j--) {
    var c = String(pairs[j][0].content).length + String(pairs[j][1].content).length;
    if (chars + c > ADV_HIST_CHARS) break;
    chars += c;
    keep.unshift(pairs[j]);
  }
  var msgs = [];
  keep.forEach(function(p) { msgs.push(p[0], p[1]); });
  msgs.push(cur);
  return { messages: msgs, dropped: pairs.length - keep.length };
}

// 「새 대화」(B-8) — 이력과 화면을 비우고 첫 인사말(chat-area의 첫 말풍선)만 남긴다.
// 앞선 질문·답은 chat_logs에 이미 저장돼 「자문 이력」에서 다시 볼 수 있다.
function newChat() {
  if (isSending) { alert('답변을 받는 중에는 새 대화를 시작할 수 없습니다.'); return; }
  chatHistory = [];
  var area = document.getElementById('chat-area');
  if (area) { while (area.children.length > 1) area.removeChild(area.lastChild); area.scrollTop = 0; }
  var inp = document.getElementById('chat-input'); if (inp && !inp.disabled) inp.focus();
}




// (제거됨 2026-09-09, #141) extractTermsFromNews — 수동 '뉴스에서 용어 추출' 버튼. 새벽 자동 추출(term_extract.py)이 대체.

// ════════════════════════════════════════════
//  기술 용어 위키
// ════════════════════════════════════════════
let termsData = [];
let termsLoaded = false;

async function loadTerms() {
  if (!sb) { document.getElementById('terms-list').innerHTML = '<div style="padding:20px;color:var(--text-tertiary);font-size:12px">Supabase 연결 필요 (설정 탭에서 API 키 입력)</div>'; return; }
  try {
    var resp = await sb.from('tech_terms').select('id,term,term_en,category,definition,description,diagram_html,source,related_terms,is_reviewed,created_at').order('created_at', { ascending: false });
    termsData = resp.data || [];
    termsLoaded = true;
    var badge = document.getElementById('terms-count-badge');
    if (badge) badge.textContent = termsData.length + '개 용어';
    var tabN = document.getElementById('terms-tab-tech-n');
    if (tabN) tabN.textContent = termsData.length;
    renderTerms(termsData);
  } catch(e) {
    console.warn('tech_terms 로드 실패:', e);
    document.getElementById('terms-list').innerHTML = '<div style="padding:20px;color:var(--text-tertiary);font-size:12px">tech_terms 테이블 없음 — Supabase에서 SQL 실행 필요</div>';
  }
}

function renderTerms(items) {
  var el = document.getElementById('terms-list');
  if (!el) return;
  if (!items || items.length === 0) {
    el.innerHTML = '<div style="padding:20px;color:var(--text-tertiary);font-size:12px;grid-column:1/-1">검색 결과가 없습니다.</div>';
    return;
  }
  var catColor = {주파수:'badge-purple', 네트워크:'badge-teal', 위성:'badge-blue', 단말:'badge-amber', 규제:'badge-red', 기타:'badge-amber'};
  el.innerHTML = items.map(function(t) {
    var cc = catColor[t.category] || 'badge-amber';
    var reviewed = t.is_reviewed ? '<span style="color:var(--green);font-size:10px">✓ 검토완료</span>' : '';
    // 용어 데이터는 AI가 외부 뉴스에서 추출해 DB에 저장한 값 — innerHTML 삽입 전 escHtml (#61)
    return '<div class="card" style="cursor:pointer;padding:12px 14px" onclick="openTermsModal(&quot;' + t.id + '&quot;)">' +
      '<div style="display:flex;align-items:center;gap:6px;margin-bottom:6px">' +
        '<span style="font-size:14px;font-weight:600;color:var(--text-primary)">' + escHtml(t.term) + '</span>' +
        (t.term_en ? '<span style="font-size:11px;color:var(--text-tertiary)">(' + escHtml(t.term_en) + ')</span>' : '') +
        '<span class="badge ' + cc + '" style="margin-left:auto">' + escHtml(t.category||'기타') + '</span>' +
      '</div>' +
      '<div style="font-size:12px;color:var(--text-secondary);margin-bottom:6px">' + escHtml(t.definition || '(설명 없음)') + '</div>' +
      '<div style="display:flex;align-items:center;justify-content:space-between">' +
        '<span style="font-size:11px;color:var(--text-tertiary)">' + escHtml(t.source||'') + '</span>' +
        reviewed +
      '</div>' +
    '</div>';
  }).join('');
}

function filterTerms(query) {
  if (!termsLoaded) return;
  var cat = document.getElementById('terms-cat-filter').value;
  var q = (query||'').toLowerCase().trim();
  var filtered = termsData.filter(function(t) {
    var matchCat = !cat || t.category === cat;
    var matchQ = !q || (t.term||'').toLowerCase().includes(q) ||
      (t.term_en||'').toLowerCase().includes(q) ||
      (t.definition||'').toLowerCase().includes(q) ||
      (t.description||'').toLowerCase().includes(q);
    return matchCat && matchQ;
  });
  renderTerms(filtered);
}

// 마크다운 → HTML 변환 (bold, 단락 분리)
function mdToHtml(text) {
  if (!text) return '';
  return text
    .replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;')  // escape first
    .replace(/\*\*(.*?)\*\*/g, '<strong>$1</strong>')                  // **bold**
    .replace(/\*(.*?)\*/g, '<em>$1</em>')                              // *italic*
    .split(/\n\n+/)
    .map(function(p) { return '<p style="margin:0 0 11px 0;line-height:1.75">' + p.replace(/\n/g,'<br>') + '</p>'; })
    .join('');
}

function renderTermsModalHtml(t) {
  var catColor = {주파수:'badge-purple', 네트워크:'badge-teal', 위성:'badge-blue', 단말:'badge-amber', 규제:'badge-red', 기타:'badge-amber'};
  var cc = catColor[t.category] || 'badge-amber';
  // 용어명을 onclick JS 문자열에 직접 넣지 않고 data-속성으로 전달 (속성 탈출 XSS 차단, #61)
  var related = (t.related_terms||[]).map(function(r) {
    return '<span class="badge badge-amber" style="cursor:pointer" data-term="' + escHtml(r) + '" onclick="closeTermsModal();var v=this.getAttribute(\'data-term\');document.getElementById(\'terms-search-input\').value=v;filterTerms(v)">' + escHtml(r) + '</span>';
  }).join(' ');

  var headerHtml =
    '<div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:4px">' +
      '<span style="font-size:20px;font-weight:700;color:var(--text-primary)">' + escHtml(t.term) + '</span>' +
      (t.term_en ? '<span style="font-size:13px;color:var(--text-secondary)">' + escHtml(t.term_en) + '</span>' : '') +
      '<span class="badge ' + cc + '">' + escHtml(t.category||'기타') + '</span>' +
    '</div>' +
    (t.source ? '<div style="font-size:11px;color:var(--text-tertiary);margin-bottom:10px">📌 출처: ' + escHtml(t.source) + '</div>' : '<div style="margin-bottom:10px"></div>');

  // 한 줄 정의
  var defHtml = t.definition
    ? '<div style="font-size:13px;font-weight:500;margin-bottom:14px;padding:10px 14px;background:var(--bg-secondary);border-radius:var(--radius-md);border-left:3px solid var(--accent)">' + escHtml(t.definition) + '</div>'
    : '';

  var footerHtml =
    (related ? '<div style="margin-top:14px;padding-top:12px;border-top:1px solid var(--border)"><span style="font-size:11px;color:var(--text-secondary);margin-right:6px">관련 용어</span>' + related + '</div>' : '') +
    '<div style="display:flex;gap:8px;margin-top:14px">' +
      (isAdminUser() ? '<button class="btn" style="font-size:11px;padding:4px 10px" onclick="generateTermDetail(&quot;' + t.id + '&quot;)" id="gen-btn-' + t.id + '">↺ 재생성</button>' : '') +
      '<button class="btn" data-term="' + escHtml(t.term) + '" onclick="askQ(this.getAttribute(\'data-term\') + \' 기술에 대해 자세히 설명해줘\')">AI 자문에서 질문</button>' +
    '</div>';

  if (t.description) {
    // 캐시된 설명 있음 — 다이어그램 상단, 설명 하단 레이아웃
    var diagramHtml = t.diagram_html
      ? '<div style="margin-bottom:16px;padding:12px;background:var(--bg-secondary);border-radius:var(--radius-md);overflow-x:auto;text-align:center">' + t.diagram_html + '</div>'
      : '';
    return headerHtml + defHtml + diagramHtml +
      '<div style="font-size:13px;color:var(--text-primary)">' + mdToHtml(t.description) + '</div>' +
      footerHtml;
  } else {
    // 설명 없음 — 자동 생성 로딩 상태
    return headerHtml + defHtml +
      '<div id="gen-body-' + t.id + '" style="padding:28px 0;text-align:center;color:var(--text-secondary)">' +
        '<div style="display:inline-flex;align-items:center;gap:8px;font-size:13px">' +
          '<span style="display:inline-block;width:14px;height:14px;border:2px solid var(--accent);border-top-color:transparent;border-radius:50%;animation:spin 0.8s linear infinite"></span>' +
          'AI가 개념도와 상세 설명을 생성하는 중...' +
        '</div>' +
      '</div>';
  }
}

function openTermsModal(id) {
  var t = termsData.find(function(x) { return x.id === id; });
  if (!t) return;

  document.getElementById('terms-modal-content').innerHTML = renderTermsModalHtml(t);
  var modal = document.getElementById('terms-modal');
  modal.style.display = 'flex';

  // 설명 없으면 자동 생성 시작 — 관리자만(#153). 비관리자는 어차피 generateTermDetail이 '관리자만' 경고를
  // 띄우므로 자동 호출은 경고만 만든다. 설명은 05:00 backfill_term_details(Sonnet)가 채운다(지연 ≤24h).
  if (!t.description && typeof isAdminUser === 'function' && isAdminUser()) {
    generateTermDetail(id);
  }
}

function closeTermsModal() {
  document.getElementById('terms-modal').style.display = 'none';
}

// ════════════════════════════════════════════
//  법적 용어 정의 — law_terms (현행 법령·고시의 정의 조문 원문, law_terms_sync.py 매일 11:00). AI 0회 (#156)
//  같은 패널의 탭 1(기본). 탭 2는 위의 기술 용어(tech_terms) — 기존 함수·id 그대로.
// ════════════════════════════════════════════
var _termsTab = 'law';
var lawTermsData = [], lawTermsLoaded = false, _lawTermGroups = [], _lawTermGroupMap = {};
var LAW_TYPE_RANK = {법률:0, 대통령령:1, 부령:2, 규칙:2, 고시:3, 훈령:4, 예규:4, 공고:5, 기타:6};
var LAW_TYPE_BADGE = {법률:'badge-purple', 대통령령:'badge-blue', 부령:'badge-blue', 규칙:'badge-blue', 고시:'badge-teal'};
var LAW_TERMS_INITIAL_CARDS = 200;

function switchTermsTab(tab, force) {
  _termsTab = tab === 'tech' ? 'tech' : 'law';
  var lawBody = document.getElementById('terms-law-body');
  var techBody = document.getElementById('terms-tech-body');
  if (lawBody) lawBody.style.display = _termsTab === 'law' ? '' : 'none';
  if (techBody) techBody.style.display = _termsTab === 'tech' ? '' : 'none';
  var tl = document.getElementById('terms-tab-law'), tt = document.getElementById('terms-tab-tech');
  if (tl) tl.classList.toggle('active', _termsTab === 'law');
  if (tt) tt.classList.toggle('active', _termsTab === 'tech');
  if (_termsTab === 'law') loadLawTerms(force); else loadTerms();
}

function lawTermRank(r) { return LAW_TYPE_RANK[r.law_type] != null ? LAW_TYPE_RANK[r.law_type] : 6; }

async function loadLawTerms(force) {
  var el = document.getElementById('law-terms-list');
  if (!el) return;
  if (!sb) { el.innerHTML = '<div style="padding:20px;color:var(--text-tertiary);font-size:12px">Supabase 연결 필요 (설정 탭에서 API 키 입력)</div>'; return; }
  if (lawTermsLoaded && !force) { filterLawTerms(); return; }
  try {
    // PostgREST 1,000행 상한 → order+range 페이징 (≈1,400행)
    var rows = [], off = 0, page = 1000;
    while (true) {
      var resp = await sb.from('law_terms')
        .select('id,term,term_key,term_alias,law_name,law_type,doc_name,article_no,item_no,definition,effective_date')
        .order('id').range(off, off + page - 1);
      var batch = resp.data || [];
      rows = rows.concat(batch);
      if (batch.length < page) break;
      off += page;
    }
    lawTermsData = rows;
    lawTermsLoaded = true;
    buildLawTermGroups();
    populateLawTermFilters();
    var docs = {};
    rows.forEach(function(r) { docs[r.doc_name] = 1; });
    var badge = document.getElementById('law-terms-count-badge');
    if (badge) badge.textContent = _lawTermGroups.length + '개 용어 · ' + rows.length + '개 정의 · ' + Object.keys(docs).length + '개 법령';
    var tabN = document.getElementById('terms-tab-law-n');
    if (tabN) tabN.textContent = _lawTermGroups.length;
    filterLawTerms();
  } catch(e) {
    console.warn('law_terms 로드 실패:', e);
    el.innerHTML = '<div style="padding:20px;color:var(--text-tertiary);font-size:12px">법적 용어 정의를 불러오지 못했습니다 (law_terms).</div>';
  }
}

// term_key 로 묶기 — 한 용어를 여러 법령이 정의하면 defs 여러 개 (법률 > 대통령령 > 부령 > 고시 순, 그 안에서 법령명·시행일 역순)
function buildLawTermGroups() {
  var map = {};
  lawTermsData.forEach(function(r) {
    var k = r.term_key || (r.term || '').toLowerCase();
    if (!map[k]) map[k] = { key: k, term: r.term, alias: r.term_alias || '', defs: [] };
    map[k].defs.push(r);
    if (!map[k].alias && r.term_alias) map[k].alias = r.term_alias;
  });
  _lawTermGroups = Object.keys(map).map(function(k) {
    var g = map[k];
    g.defs.sort(function(a, b) {
      var d = lawTermRank(a) - lawTermRank(b);
      if (d) return d;
      var n = (a.law_name || '').localeCompare(b.law_name || '', 'ko');
      if (n) return n;
      return (b.effective_date || '').localeCompare(a.effective_date || '');
    });
    g.term = g.defs[0].term;   // 대표 표기는 최상위 법령의 것
    return g;
  }).sort(function(a, b) { return a.term.localeCompare(b.term, 'ko'); });
  _lawTermGroupMap = {};
  _lawTermGroups.forEach(function(g) { _lawTermGroupMap[g.key] = g; });
}

function populateLawTermFilters() {
  var typeSel = document.getElementById('law-terms-type-filter');
  if (!typeSel) return;
  var counts = {};
  lawTermsData.forEach(function(r) { counts[r.law_type || '기타'] = (counts[r.law_type || '기타'] || 0) + 1; });
  var types = Object.keys(counts).sort(function(a, b) { return (LAW_TYPE_RANK[a] != null ? LAW_TYPE_RANK[a] : 6) - (LAW_TYPE_RANK[b] != null ? LAW_TYPE_RANK[b] : 6); });
  typeSel.innerHTML = '<option value="">전체 법종</option>' + types.map(function(t) {
    return '<option value="' + escHtml(t) + '">' + escHtml(t) + ' (' + counts[t] + ')</option>';
  }).join('');
  populateLawNameFilter('');
}

function populateLawNameFilter(type) {
  var lawSel = document.getElementById('law-terms-law-filter');
  if (!lawSel) return;
  var names = {};
  lawTermsData.forEach(function(r) {
    if (type && r.law_type !== type) return;
    var k = r.law_name || r.doc_name;
    if (!names[k]) names[k] = { rank: lawTermRank(r), n: 0 };
    names[k].n += 1;
  });
  var list = Object.keys(names).sort(function(a, b) {
    var d = names[a].rank - names[b].rank;
    return d || a.localeCompare(b, 'ko');
  });
  lawSel.innerHTML = '<option value="">전체 법령</option>' + list.map(function(n) {
    return '<option value="' + escHtml(n) + '">' + escHtml(n) + ' (' + names[n].n + ')</option>';
  }).join('');
}

function onLawTypeFilterChange() {
  var typeSel = document.getElementById('law-terms-type-filter');
  populateLawNameFilter(typeSel ? typeSel.value : '');
  filterLawTerms();
}

function resetLawTermsFilter() {
  var q = document.getElementById('law-terms-search-input'); if (q) q.value = '';
  var t = document.getElementById('law-terms-type-filter'); if (t) t.value = '';
  populateLawNameFilter('');
  filterLawTerms();
}

function filterLawTerms() {
  if (!lawTermsLoaded) return;
  var q = ((document.getElementById('law-terms-search-input') || {}).value || '').toLowerCase().trim();
  var type = (document.getElementById('law-terms-type-filter') || {}).value || '';
  var law = (document.getElementById('law-terms-law-filter') || {}).value || '';
  var matched = [];
  _lawTermGroups.forEach(function(g) {
    var defs = g.defs.filter(function(r) {
      if (type && r.law_type !== type) return false;
      if (law && (r.law_name || r.doc_name) !== law) return false;
      if (!q) return true;
      return (r.term || '').toLowerCase().indexOf(q) >= 0 ||
        (r.term_alias || '').toLowerCase().indexOf(q) >= 0 ||
        (r.definition || '').toLowerCase().indexOf(q) >= 0 ||
        (r.law_name || '').toLowerCase().indexOf(q) >= 0;
    });
    if (defs.length) matched.push({ key: g.key, term: g.term, alias: g.alias, defs: defs, total: g.defs.length });
  });
  if (q) {
    // 검색어 순위: 0 용어 정확 일치 → 1 용어가 검색어로 시작 → 2 용어·별칭에 포함 → 3 정의 본문·법령명에만 포함. 같은 순위는 가나다.
    var qk = q.replace(/\s+/g, '');
    matched.forEach(function(g) {
      var t = (g.term || '').toLowerCase(), tk = t.replace(/\s+/g, ''), a = (g.alias || '').toLowerCase();
      g._rank = (tk === qk || t === q) ? 0 : (t.indexOf(q) === 0 || tk.indexOf(qk) === 0) ? 1
              : (t.indexOf(q) >= 0 || tk.indexOf(qk) >= 0 || a.indexOf(q) >= 0) ? 2 : 3;
    });
    matched.sort(function(x, y) { return (x._rank - y._rank) || x.term.localeCompare(y.term, 'ko'); });
  }
  renderLawTerms(matched, { truncated: !q && !type && !law });
}

function lawTermSourceLabel(r) {
  var art = (r.article_no || '').replace(/\(.*$/, '');
  var item = r.item_no || '';
  var tail = item === '본문' || !item ? '' : (/항$/.test(item) ? ' 제' + item : ' 제' + item + '호');
  return '제' + art + tail;
}

function lawTermBadge(r) {
  return '<span class="badge ' + (LAW_TYPE_BADGE[r.law_type] || 'badge-amber') + '">' + escHtml(r.law_type || '기타') + '</span>';
}

function renderLawTerms(groups, opt) {
  var el = document.getElementById('law-terms-list');
  if (!el) return;
  if (!groups || groups.length === 0) {
    el.innerHTML = '<div style="padding:20px;color:var(--text-tertiary);font-size:12px;grid-column:1/-1">검색 결과가 없습니다.</div>';
    return;
  }
  var shown = groups, notice = '';
  if (opt && opt.truncated && groups.length > LAW_TERMS_INITIAL_CARDS) {
    shown = groups.slice(0, LAW_TERMS_INITIAL_CARDS);
    notice = '<div style="padding:10px;color:var(--text-tertiary);font-size:11.5px;grid-column:1/-1;text-align:center">전체 ' + groups.length + '개 용어 중 ' + LAW_TERMS_INITIAL_CARDS + '개 표시 — 검색어·법종·법령으로 좁혀 보세요</div>';
  }
  // 정의 원문은 DB에서 온 문자열 — innerHTML 삽입 전 escHtml (#61)
  el.innerHTML = shown.map(function(g) {
    var d = g.defs[0];
    var docs = {};
    g.defs.forEach(function(r) { docs[r.doc_name] = 1; });
    var nDocs = Object.keys(docs).length;
    var def = d.definition || '';
    if (def.length > 160) def = def.slice(0, 160) + '…';
    return '<div class="card" style="cursor:pointer;padding:12px 14px" data-key="' + escHtml(g.key) + '" onclick="openLawTermModal(this.getAttribute(\'data-key\'))">' +
      '<div style="display:flex;align-items:center;gap:6px;margin-bottom:6px;flex-wrap:wrap">' +
        '<span style="font-size:14px;font-weight:600;color:var(--text-primary)">' + escHtml(g.term) + '</span>' +
        (g.alias ? '<span style="font-size:11px;color:var(--text-tertiary)">(' + escHtml(g.alias) + ')</span>' : '') +
        '<span style="margin-left:auto;display:flex;gap:4px">' +
          (nDocs > 1 ? '<span class="badge badge-amber">' + nDocs + '개 법령</span>' : '') + lawTermBadge(d) +
        '</span>' +
      '</div>' +
      '<div style="font-size:12px;color:var(--text-secondary);margin-bottom:6px;line-height:1.5">' + escHtml(def) + '</div>' +
      '<div style="font-size:11px;color:var(--text-tertiary)">📌 ' + escHtml(d.law_name || d.doc_name) + ' ' + escHtml(lawTermSourceLabel(d)) + '</div>' +
    '</div>';
  }).join('') + notice;
}

function openLawTermModal(key) {
  var g = _lawTermGroupMap[key];
  if (!g) return;
  var html =
    '<div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:4px">' +
      '<span style="font-size:20px;font-weight:700;color:var(--text-primary)">' + escHtml(g.term) + '</span>' +
      (g.alias ? '<span style="font-size:13px;color:var(--text-secondary)">' + escHtml(g.alias) + '</span>' : '') +
      '<span class="badge badge-purple">' + g.defs.length + '개 정의</span>' +
    '</div>' +
    '<div style="font-size:11px;color:var(--text-tertiary);margin-bottom:12px">법령 조문 원문 그대로 — AI 해설 없음</div>';
  html += g.defs.map(function(r) {
    var enf = r.effective_date && /^\d{8}$/.test(r.effective_date)
      ? ' · 시행 ' + r.effective_date.slice(0, 4) + '.' + r.effective_date.slice(4, 6) + '.' + r.effective_date.slice(6, 8) : '';
    return '<div style="margin-bottom:12px">' +
      '<div style="font-size:12px;color:var(--text-secondary);margin-bottom:4px;display:flex;align-items:center;gap:6px;flex-wrap:wrap">📌 <b>' + escHtml(r.law_name || r.doc_name) + '</b> ' + lawTermBadge(r) + ' ' + escHtml(lawTermSourceLabel(r)) + escHtml(enf) + '</div>' +
      '<div style="font-size:13px;line-height:1.65;padding:10px 14px;background:var(--bg-secondary);border-radius:var(--radius-md);border-left:3px solid var(--accent);white-space:pre-wrap">' + escHtml(r.definition || '') + '</div>' +
    '</div>';
  }).join('');
  html += '<div style="display:flex;gap:8px;margin-top:14px">' +
    '<button class="btn" data-term="' + escHtml(g.term) + '" onclick="askQ(this.getAttribute(\'data-term\') + \' 의 법적 정의와 관련 규정을 설명해줘\')">AI 자문에서 질문</button>' +
  '</div>';
  document.getElementById('terms-modal-content').innerHTML = html;
  document.getElementById('terms-modal').style.display = 'flex';
}

// ── 용어 상세 생성: 화면과 분리된 핵심부 ──────────────────────────
// 자동 생성(신규 추출 직후)과 수동 생성(모달 열기)이 같은 프롬프트를 쓰도록
// DOM을 건드리지 않는 순수 함수로 뽑았다. 반환: {description, diagram_html, related_terms}
// 실패 시 예외를 던진다 — 호출부가 화면 표시 여부를 정한다. (배경역사 #46)
async function _fetchTermDetail(t) {
  var termLabel = t.term + (t.term_en ? ' (' + t.term_en + ')' : '');
  var systemMsg = '당신은 이동통신·전파 정책 전문가입니다. 반드시 지정된 XML 태그 형식으로만 답변하세요.';
  var userMsg = '기술 용어 [' + termLabel + '] 에 대해 아래 형식으로 정확히 답변하세요.\n' +
    '분야: ' + (t.category||'기타') + '. 현재 정의: ' + (t.definition||'없음') + '.\n\n' +
    '<description>\n' +
    '3~5문단 상세 설명. **굵은글씨**로 핵심 개념 강조. 단락 구분은 빈 줄로.\n' +
    '내용: 개념 배경/기술 원리/국내외 현황/관련 표준 순서로 서술.\n' +
    '</description>\n\n' +
    '<diagram>\n' +
    '아래 조건을 모두 지킨 SVG를 생성하라:\n' +
    '- viewBox="0 0 680 320" xmlns="http://www.w3.org/2000/svg"\n' +
    '- 배경: rect fill="#f8fafc" 전체 채움\n' +
    '- 한국어 레이블 사용, font-family="sans-serif"\n' +
    '- 주요 구성요소를 박스/원/화살표로 시각화 (최소 4개 요소)\n' +
    '- 색상: 주요 박스 #6366f1(보라), 보조 #10b981(초록), 강조 #f59e0b(노랑), 배경박스 #e0e7ff\n' +
    '- 화살표는 marker-end 사용하여 방향 표시\n' +
    '- 개념 흐름이나 계층 구조를 한눈에 파악할 수 있게\n' +
    '</diagram>\n\n' +
    '<related>관련용어1,관련용어2,관련용어3</related>';
  var res = await claudeFetch({
    site: 'term_detail',
    method:'POST',
    // thinking 명시 OFF(#153): Sonnet 5는 적응형 추론이 기본 ON이라 사고 토큰이 과금되고 max_tokens를 잠식해 SVG가 잘릴 수 있다.
    body:JSON.stringify({model:'claude-sonnet-5',max_tokens:6000,thinking:{type:'disabled'},system:systemMsg,messages:[{role:'user',content:userMsg}]})
  });
  var data = await res.json();
  if (data.type === 'error' || !data.content) {
    var errMsg = (data.error && data.error.message) ? data.error.message : JSON.stringify(data);
    throw new Error('Claude API 오류: ' + errMsg);
  }
  var textBlock = data.content.find(function(b) { return b.type === 'text'; });
  var text = textBlock ? textBlock.text : '';
  if (!text) throw new Error('Claude 응답 없음');

  // XML 태그로 파싱 (JSON 불필요 — SVG 포함 안전)
  var descMatch    = text.match(/<description>([\s\S]*?)<\/description>/);
  var diagramMatch = text.match(/<diagram>([\s\S]*?)<\/diagram>/);
  var relatedMatch = text.match(/<related>([\s\S]*?)<\/related>/);
  return {
    description:   descMatch    ? descMatch[1].trim()    : '',
    diagram_html:  diagramMatch ? diagramMatch[1].trim() : '',
    related_terms: relatedMatch
      ? relatedMatch[1].trim().split(',').map(function(s){return s.trim();}).filter(Boolean)
      : []
  };
}

async function generateTermDetail(id) {
  var t = termsData.find(function(x) { return x.id === id; });
  if (!t) return;
  if (typeof isAdminUser !== 'function' || !isAdminUser()) { alert('이 기능은 관리자만 사용할 수 있습니다.'); return; }
  var btn = document.getElementById('gen-btn-' + id);
  if (btn) { btn.disabled = true; btn.textContent = '생성 중...'; }
  if (!aiReady()) { alert(aiGateMsg()); if(btn){btn.disabled=false;btn.textContent='🤖 Claude로 상세 설명·다이어그램 생성';} return; }
  try {
    var parsed = await _fetchTermDetail(t);

    // Supabase 업데이트
    if (sb) {
      await sb.from('tech_terms').update({
        description: parsed.description || t.description,
        diagram_html: parsed.diagram_html || t.diagram_html,
        related_terms: parsed.related_terms || t.related_terms
      }).eq('id', id);
    }
    // 로컬 데이터 갱신
    var idx = termsData.findIndex(function(x){return x.id===id;});
    if (idx >= 0) {
      termsData[idx].description = parsed.description;
      termsData[idx].diagram_html = parsed.diagram_html;
      termsData[idx].related_terms = parsed.related_terms;
    }
    // 모달 재렌더링
    openTermsModal(id);
  } catch(e) {
    // 생성 실패 시 로딩 영역에 에러 메시지 표시
    var genBody = document.getElementById('gen-body-' + id);
    if (genBody) {
      genBody.innerHTML = '<span style="font-size:12px;color:var(--text-secondary)">생성 실패: ' + e.message + ' &nbsp;<button class="btn" style="font-size:11px;padding:2px 8px" onclick="generateTermDetail(&quot;' + id + '&quot;)">재시도</button></span>';
    }
    if (btn) { btn.disabled = false; btn.textContent = '↺ 재생성'; }
  }
}

// ════════════════════════════════════════════
//  뉴스 컨텍스트 — 키워드 매칭 본문 발췌 + 제목 목록 (AI 자문 참조용)
// ════════════════════════════════════════════
async function fetchRecentNewsContext(query) {
  lastNewsSources = [];
  if (!sb) return '';
  try {
    var cutoff = new Date();
    cutoff.setDate(cutoff.getDate() - 60); // 최근 60일
    var cutoffStr = cutoff.toISOString().split('T')[0];

    // [1] 최근 뉴스 제목 목록 (동향 파악용, 최대 30건)
    var listResp = await sb
      .from('news_feed')
      .select('title, source, published_at')
      .or('published_at.gte.' + cutoffStr + ',locked.eq.true')
      .not('title', 'ilike', '[업데이트]%')
      .order('published_at', { ascending: false })
      .limit(30);
    var allTitles = listResp.data || [];

    // [2] 질문 키워드로 관련 기사 선별 (최대 3건) — 조회는 낱말별 제목·본문 최신 10건, 고르기는 RagCore.rankNewsCandidates(#309)
    //     ★ 최신순(order published_at desc, limit 2)으로 뽑으면 특정 이슈가 폭주한 날
    //       질문과 무관한 기사가 발췌 3칸을 다 차지한다. 실제로 그렇게 누락 사고가 났으므로
    //       "최신순 상위 N건" 방식으로 되돌리지 말 것. (배경역사 #35)
    //     ★ 「낱말별 최신 10건 목록에 들었나」로 점수를 매기지도 말 것 — 흔한 낱말이 그 주 폭주 기사의 가산점이 된다(#309).
    //       채점·같은 사건 빼기·최소 관련도는 rag_core.js 한 곳(rag.ts buildNewsContext와 같은 함수), 관련 기사가 없으면 비운다.
    var bodyResults = [];
    if (query) {
      var keywords = extractNewsKeywords(query);
      var qs = [];
      keywords.forEach(function(kw) {
        var esc = String(kw).replace(/[%_,]/g, ' ').trim();
        if (esc.length < 2) return;
        var t0n = performance.now();
        qs.push(sb.from('news_feed').select('title, source, published_at, content, event')
          .or('published_at.gte.' + cutoffStr + ',locked.eq.true')
          .ilike('title', '%' + esc + '%')
          .order('published_at', { ascending: false }).limit(10)
          .then(function(r) { metaNote('news_title_ilike', t0n, r); return r.data || []; })
          .catch(function() { return []; }));
        qs.push(sb.from('news_feed').select('title, source, published_at, content, event')
          .or('published_at.gte.' + cutoffStr + ',locked.eq.true')
          .ilike('content', '%' + esc + '%').not('content', 'is', null)
          .order('published_at', { ascending: false }).limit(10)
          .then(function(r) { metaNote('news_content_ilike', t0n, r); return r.data || []; })
          .catch(function() { return []; }));
      });
      var newsRows = [];
      (await Promise.all(qs)).forEach(function(rows) { newsRows = newsRows.concat(rows); });
      bodyResults = RagCore.rankNewsCandidates(keywords, newsRows).picked;
      if (bodyResults.length) {
        console.log('[뉴스 컨텍스트] 키워드(' + keywords.join(', ') + ') → 발췌 ' +
          bodyResults.length + '건: ' + bodyResults.map(function(n) { return n.title; }).join(' / '));
      } else {
        console.log('[뉴스 컨텍스트] 키워드(' + keywords.join(', ') + ') → 관련 기사 없음');
      }
      // 본문 발췌로 실제 반영된 기사만 출처로 남긴다
      // (제목 목록 30건은 동향 참고용이라 근거가 아니므로 출처에 넣지 않는다 — 거짓 표기 방지)
      lastNewsSources = bodyResults.map(function(n) {
        return NEWS_SRC_PREFIX + n.title +
          ' (' + (n.source || '출처미상') + ', ' + String(n.published_at || '').slice(0, 10) + ')';
      });
    }

    var lines = [];

    // 관련 기사 본문 발췌 (질문과 관련된 경우 우선 표시)
    if (bodyResults.length > 0) {
      lines.push('[질문 관련 최신 기사]');
      // 발췌 길이는 순위별로 차등 — 1위(질문이 가리키는 기사)는 거의 전문, 2·3위는 요지만.
      // 일괄 600자로 자르면 기사 후반의 최신 상황(예: "SKT 시범 운영 중", 관계자 코멘트)이
      // 잘려 나가 답변이 옛 시점으로 후퇴한다. 실제 그 오류가 났으므로 줄이지 말 것. (배경역사 #35)
      bodyResults.slice(0, 3).forEach(function(n, i) {
        var lim = (i === 0) ? 1800 : 700;
        var full = (n.content || '');
        var excerpt = full.slice(0, lim).trim();
        lines.push('■ [' + String(n.published_at || '').slice(0, 10) + '] ' + n.title + ' (' + (n.source || '') + ')');
        if (excerpt) lines.push('  → ' + excerpt + (full.length > lim ? '...' : ''));
      });
    }

    // 최근 뉴스 제목 목록 (전반적인 동향 파악용)
    if (allTitles.length > 0) {
      lines.push('\n[최근 수집 뉴스 동향]');
      allTitles.forEach(function(n) {
        lines.push('  · [' + (n.published_at || '').slice(0, 10) + '] ' + n.title + ' (' + (n.source || '') + ')');
      });
    }

    if (lines.length === 0) return '';
    // 수치 인용 지시는 발췌 바로 뒤에 붙인다 — 기사 본문이 프롬프트에 들어갔는데도
    // 모델이 웹검색 쪽 수치를 골라 쓰는 일이 있었다. (배경역사 #35)
    return '\n\n' + lines.join('\n') +
      '\n(위 뉴스를 참고하여, 질문과 관련된 최신 동향이 있으면 출처와 날짜를 포함해 언급하세요.' +
      ' 특히 질문이 수치·순위 비교(속도·요금·점유율·과징금 등)를 묻는 경우, 위 [질문 관련 최신 기사]에 해당 수치가 있으면' +
      ' 웹 검색 결과나 학습 지식의 수치를 쓰지 말고 반드시 그 수치를 매체명·날짜와 함께 인용하세요.)';
  } catch(e) {
    console.warn('뉴스 컨텍스트 로드 실패:', e);
    return '';
  }
}

// ════════════════════════════════════════════
//  원문 수집 — CORS 프록시 경유 기사 본문 추출
// ════════════════════════════════════════════
var CORS_PROXIES = [
  'https://corsproxy.io/?',
  'https://api.allorigins.win/raw?url=',
];

async function _fetchArticleBody(url) {
  for (var pi = 0; pi < CORS_PROXIES.length; pi++) {
    try {
      var proxyUrl = CORS_PROXIES[pi] + encodeURIComponent(url);
      var resp = await fetch(proxyUrl, { signal: AbortSignal.timeout(10000) });
      if (!resp.ok) continue;
      var html = await resp.text();

      // DOMParser로 본문 추출
      var parser = new DOMParser();
      var doc = parser.parseFromString(html, 'text/html');

      // 불필요한 태그 제거
      ['script','style','nav','header','footer','aside','iframe','noscript'].forEach(function(tag) {
        doc.querySelectorAll(tag).forEach(function(el) { el.remove(); });
      });

      // 본문 셀렉터 순서대로 시도
      var selectors = [
        'article', '#articleBody', '#article_body', '#article-body',
        '.article_body', '.article-body', '.article_txt', '.article-txt',
        '.news_body', '.news-body', '.view_cont', '.view-content',
        '#articleWrap', '#newsContent', '.content_area', 'main'
      ];
      var bodyText = '';
      for (var si = 0; si < selectors.length; si++) {
        var el = doc.querySelector(selectors[si]);
        if (el) {
          var t = el.innerText || el.textContent || '';
          t = t.replace(/\s+/g, ' ').trim();
          if (t.length > 200) { bodyText = t; break; }
        }
      }
      // fallback: body 전체
      if (!bodyText) {
        bodyText = (doc.body.innerText || doc.body.textContent || '').replace(/\s+/g, ' ').trim();
      }

      if (bodyText.length > 100) return bodyText.slice(0, 3000);
    } catch(e) {
      console.warn('[원문 수집 실패] 프록시 ' + pi + ':', e.message);
    }
  }
  return '';
}

// ════════════════════════════════════════════
//  추가 지식 — custom_knowledge 검색 및 CRUD
// ════════════════════════════════════════════
async function searchCustomKnowledge(query) {
  if (!sb || !query) return '';
  try {
    var keywords = extractKeywords(query);
    if (keywords.length === 0) return '';
    var seen = new Set();
    var results = [];
    for (var ki = 0; ki < Math.min(keywords.length, 5); ki++) {
      var kw = keywords[ki];
      if (kw.length < 2) continue;
      try {
        var resp = await sb
          .from('custom_knowledge')
          .select('title, content, category')
          .eq('is_active', true)
          .or('title.ilike.%' + kw + '%,content.ilike.%' + kw + '%')
          .order('created_at', { ascending: false })
          .limit(3);
        (resp.data || []).forEach(function(row) {
          if (!seen.has(row.title)) {
            seen.add(row.title);
            results.push(row);
          }
        });
      } catch(e) { console.warn('추가지식(custom_knowledge) 조회 실패(건너뜀):', kw, e); }
      if (results.length >= 3) break;
    }
    if (results.length === 0) return '';
    // 머리말에 「팀 내부」를 쓰지 않는다 — 답변이 「팀 내부 정리에 따르면」으로 옮겨 적었다(60일 69건 중 3건).
    // 외부판 추가 지식은 공개 자료만 (2026-10-12 운영자 결정)
    var lines = ['\n\n[참고 메모 — 공개 법령 정리]'];
    results.slice(0, 3).forEach(function(r, i) {
      var excerpt = (r.content || '').slice(0, 2500);
      lines.push('■ [' + (r.category || '일반') + '] ' + r.title);
      lines.push('  ' + excerpt + (r.content.length > 2500 ? '...' : ''));
    });
    lines.push('(위 참고 메모를 우선 참고하여 답변하세요.)');
    return lines.join('\n');
  } catch(e) {
    console.warn('추가 지식 검색 실패:', e);
    return '';
  }
}

async function saveCustomKnowledge(title, content, category, tagsStr) {
  if (!sb) throw new Error('Supabase 연결 없음');
  var tags = tagsStr ? tagsStr.split(',').map(function(t) { return t.trim(); }).filter(Boolean) : [];
  var { error } = await sb.from('custom_knowledge').insert({
    title: title, content: content, category: category || '일반', tags: tags
  });
  if (error) throw new Error(error.message);
}

async function updateCustomKnowledge(id, title, content, category, tagsStr) {
  if (!sb) throw new Error('Supabase 연결 없음');
  var tags = tagsStr ? tagsStr.split(',').map(function(t) { return t.trim(); }).filter(Boolean) : [];
  var { error } = await sb.from('custom_knowledge').update({
    title: title, content: content, category: category || '일반', tags: tags
  }).eq('id', id);
  if (error) throw new Error(error.message);
}

async function loadCustomKnowledgeList() {
  if (!sb) return [];
  var { data } = await sb
    .from('custom_knowledge')
    .select('id, title, category, tags, created_at, is_active')
    .order('created_at', { ascending: false })
    .limit(100);
  return data || [];
}

async function deleteCustomKnowledge(id) {
  if (!sb) throw new Error('Supabase 연결 없음');
  var { error } = await sb.from('custom_knowledge').delete().eq('id', id);
  if (error) throw new Error(error.message);
}

// 추가 지식 탭 "파일 업로드"분 — document_chunks(doc_category='추가지식')를
// doc_name 기준으로 묶어 목록에 함께 표시 (custom_knowledge와 별개 경로)
async function loadCustomFileList() {
  if (!sb) return [];
  try {
    var { data: rows } = await sb
      .from('document_chunks')
      .select('doc_name, created_at, file_path')
      .eq('doc_category', '추가지식')
      .order('created_at', { ascending: false })
      .limit(3000);
    if (!rows || rows.length === 0) return [];
    // 임베딩 완료된 청크 doc_name별 개수 (vector 본문은 받지 않고 not-null만 카운트)
    var { data: embRows } = await sb
      .from('document_chunks')
      .select('doc_name')
      .eq('doc_category', '추가지식')
      .not('embedding', 'is', null)
      .limit(3000);
    var embCount = {};
    (embRows || []).forEach(function(r) {
      embCount[r.doc_name] = (embCount[r.doc_name] || 0) + 1;
    });
    var map = {};
    rows.forEach(function(r) {
      var m = map[r.doc_name];
      if (!m) { m = map[r.doc_name] = { doc_name: r.doc_name, chunks: 0, created_at: r.created_at, file_path: null }; }
      m.chunks++;
      if (r.created_at < m.created_at) m.created_at = r.created_at; // 최초 업로드 시각
      if (!m.file_path && r.file_path) m.file_path = r.file_path; // 원본 파일 경로 (있으면 다운로드)
    });
    return Object.keys(map).map(function(n) {
      var m = map[n];
      m.embedded = embCount[n] || 0;
      m._type = 'file';
      return m;
    });
  } catch(e) {
    console.warn('업로드 파일 목록 로드 실패:', e);
    return [];
  }
}

async function onDownloadCustomFile(filePath, downloadName) {
  if (!sb || !filePath) return;
  try {
    var { data, error } = await sb.storage.from('uploads')
      .createSignedUrl(filePath, 60, { download: downloadName || true });
    if (error || !data || !data.signedUrl) throw new Error(error ? error.message : '다운로드 링크 생성 실패');
    window.open(data.signedUrl, '_blank');
  } catch(e) {
    alert('다운로드 실패: ' + e.message);
  }
}

async function onDeleteCustomFile(docName, btn) {
  if (!confirm('업로드 파일 "' + docName + '"의 모든 청크를 삭제하시겠습니까?')) return;
  if (!_ensureAdminPwd()) return;
  if (btn) btn.disabled = true;
  try {
    // 원본 파일 보관 경로 조회 → Storage 객체도 함께 삭제
    var paths = [];
    try {
      var { data: fp } = await sb.from('document_chunks')
        .select('file_path')
        .eq('doc_category', '추가지식').eq('doc_name', docName)
        .not('file_path', 'is', null).limit(1);
      (fp || []).forEach(function(r) { if (r.file_path) paths.push(r.file_path); });
    } catch(e) { console.warn('원본 file_path 조회 실패(Storage 정리 생략될 수 있음):', e); }

    // document_chunks는 RLS가 켜져 있고 DELETE 정책이 없다. 프런트에서 직접
    // delete()하면 PostgREST가 오류 없이 '0건 삭제 성공'으로 응답해 조용히 실패한다
    // (운영자가 삭제 버튼을 눌러도 아무 일도 안 일어나던 원인). 서버 검증 RPC로 처리. (#48)
    var res = await sb.rpc('admin_delete_custom_file', { p_doc_name: docName });
    if (res.error) { _handleAdminRpcError(res.error, '삭제'); if (btn) btn.disabled = false; return; }
    // 반환된 삭제 행수가 0이면 실패다 — 이 가드가 없으면 같은 무성 실패가 재발한다
    if (!res.data) {
      alert('삭제된 청크가 없습니다. 문서명이 바뀌었거나 이미 삭제된 항목일 수 있습니다.');
      if (btn) btn.disabled = false;
      return;
    }
    if (paths.length) { try { await sb.storage.from('uploads').remove(paths); } catch(e) { console.warn('Storage 원본 삭제 실패(파일 잔존 가능):', e); } }
    renderCustomKnowledgeList((document.getElementById('ck-list-search') || {}).value || '');
  } catch(e) {
    alert('삭제 실패: ' + e.message);
    if (btn) btn.disabled = false;
  }
}

// ── 자문 컨텍스트 조립(검색·보강 단계) — callClaude에서 분리(#201, 2026-09-24 B-2).
//    Sonnet 호출 없이 검색·통째 보강·역참조·별표·시행예정·요약·뉴스 조각만 만든다. 회귀 하네스
//    (tests/rag_regress_browser.js)가 이 함수를 API 0회로 돌려 단계별 청크 id를 변경 전후로 대조한다.
//    조립 순서·내용은 callClaude 안에 있던 그대로 — 여기서 순서를 바꾸면 rag.ts buildAdvisoryContext도 같이.
async function buildAdvisoryContext(userText) {
  lastAdvSearchMeta = [];   // 검색 갈래별 기록 시작(#203)
  // 자문 품질 1차 묶음(#339, 꺼 둠 — RagCore.PLAN_OPTS.on) — 질문 분석(Haiku 5.5, ≤25초)을 다른 갈래와 함께 띄운다. 꺼져 있으면 호출·search_meta 행 없음(종전과 바이트 같다).
  // 옛 rag_core.js 캐시면 PLAN_OPTS가 없다 — 꺼진 것으로(가드). 규칙·문구·상한은 rag_core.js, rag.ts buildAdvisoryContext와 같은 자리 — 한쪽만 고치지 말 것.
  var ctxT0 = performance.now();
  var PO = (RagCore.PLAN_OPTS && typeof RagCore.fetchScout === 'function') ? RagCore.PLAN_OPTS : { on: false };
  var planOn = !!(PO.on && sb);
  var planT0 = performance.now();
  var planP = planOn
    ? callPlanTool(RagCore.planRequest(userText), 'adv_plan', PO.analysisMs, RagCore.PLAN_TOOL.name)
        .then(function(inp) { return RagCore.parsePlan(inp); }).catch(function() { return null; })
        .then(function(p) { if (lastAdvSearchMeta) lastAdvSearchMeta.push(RagCore.planMeta(p, Math.round(performance.now() - planT0), null)); return p; })
    : Promise.resolve(null);
  // 보조 컨텍스트 검색 4종을 먼저 동시에 시작 (조문 RAG와 병렬 실행 — 프롬프트 조합 순서는 아래에서 고정)
  const customP     = searchCustomKnowledge(userText).catch(function(e) { console.warn('추가지식 검색 실패(건너뜀):', e); return ''; });
  const newsP       = fetchRecentNewsContext(userText).catch(function(e) { console.warn('뉴스 컨텍스트 실패(건너뜀):', e); return ''; });
  const lawTrackP   = fetchLawTrackContext().catch(function(e) { console.warn('법령동향 실패(건너뜀):', e); return ''; });
  // 국회 동향(과방위 발언 + 법안) — 근거가 아니라 참고 배경이므로 컨텍스트 맨 뒤에 붙인다
  const assemblyP   = fetchAssemblyTrendContext(userText).catch(function(e) { console.warn('국회 동향 실패(건너뜀):', e); return ''; });
  const kbP         = searchKbSummaries(userText).catch(function(e) { console.warn('법령요약 검색 실패(건너뜀):', e); return []; });
  // 현행판 없는 시행 전 제정 법령 목록(#311) — 지목 조문 이름 맞추기(#311-보론)와 시행 전 제정 법령 구역(아래 pendingNewP)이 나눠 쓴다(조회 1번).
  const pnDocsP     = sb ? fetchNewLawDocs() : Promise.resolve([]);
  pnDocsP.catch(function() {});   // 거부는 두 소비자가 각자 처리 — 처리기 없는 거부로 남지 않게
  // 조문 정밀검색 (rag.ts answerAdvisory와 동일 계층) — RAG가 논문·보도자료에 밀려 놓친 근거 조문 보강
  // 질문 끝 요청어(「…가이드라인 확인」의 「확인」)는 두 검색(조문 정밀검색·조문 RAG)의 낱말 자리에서만 뗀다(#330, rag_core.js stripRequestTail) —
  // 확장·trgm·의미검색·약관 게이트·지목 조문·뉴스·주제 구역은 질문 원문. search_meta에는 뗀 때만 한 줄. rag.ts buildAdvisoryContext와 동일 유지.
  const reqCut      = RagCore.stripRequestTail(userText);
  if (reqCut.tail && lastAdvSearchMeta) lastAdvSearchMeta.push({ fn: 'req_tail', ms: 0, rows: null, error: null, tail: reqCut.tail });
  // 요금·할인 대응(#334)이 발동한 때만 한 줄 — 낱말 자리 글(reqCut.text)로 계산, 집계용(검색 결과 무영향). rag.ts와 동일 유지.
  const tariffRow   = RagCore.tariffMeta(reqCut.text);
  if (tariffRow && lastAdvSearchMeta) lastAdvSearchMeta.push(tariffRow);
  const lawArtP     = searchLawArticles(userText, 5, reqCut.text).catch(function(e) { console.warn('조문 정밀검색 실패(건너뜀):', e); return []; });
  // 조문 **의미** 검색 (#89) — 봇 /law에는 있는데 자문(봇·대시보드 양쪽)에만 없던 갈래.
  // 어휘가 어긋나면 키워드로는 못 넘는다. 실측: 「기지국 개설 허가 절차」의 키워드 5개는
  // 해상무선통신망 제12조·전파관리 세칙 제27조(민원)로 새고 정답인 전파법 21조를 못 찾았고,
  // 「주파수 재할당 대가 산정 기준」은 전파법 10·11·12·13·15조가 연번으로 자리를 채워
  // 정작 「대가 산정」 조문이 하나도 없었다. rag.ts answerAdvisory와 동일 유지.
  const lawSemP     = getQueryEmbedding(expandQueryForSemantic(userText))
    .then(function(emb) {
      if (!emb || !sb) return [];
      return metaRpc('match_law_articles_semantic', { query_embedding: emb, match_threshold: 0.0, match_count: 8, only_current: true })
        .then(function(r) { return r.data || []; });
    })
    .catch(function(e) { console.warn('조문 의미검색 실패(건너뜀):', e); return []; });
  // 번호로 지목한 조문 직접 인출(#245) — 「전파법 제16조」를 이름과 번호로 바로 가져온다(검색 순위와 무관). 규칙은 rag_core.js.
  // search_meta에는 질문에 조 언급이 있을 때만 남긴다(rows 0 = 이름을 못 맞췄거나 그 조문이 KB에 없음, pending = 시행 전 제정 법령으로 맞춘 언급 수). rag.ts와 동일 유지.
  // 시행 전 제정 법령으로 맞춘 언급(#311-보론)은 여기서 조문을 가져오지 않는다 — 조문 정밀검색(현행 조문)에 섞이지 않게 아래 구역이 싣는다.
  var namedT0 = performance.now(), namedRefs = RagCore.namedArticleRefs(userText).length;
  const namedP      = RagCore.fetchNamedArticles(userText, fetchArticleKeyRows, fetchArticleChunks, sb ? pendingNamedOpts(pnDocsP) : undefined)
    .then(function(rows) {
      if (namedRefs) {
        metaNote('named_articles', namedT0, { data: rows });
        var pn = (rows.pendingNamed || []).length, last = lastAdvSearchMeta && lastAdvSearchMeta[lastAdvSearchMeta.length - 1];
        if (pn && last && last.fn === 'named_articles') last.pending = pn;
      }
      return rows;
    })
    .catch(function(e) { console.warn('지목 조문 조회 실패(건너뜀):', e); metaNote('named_articles', namedT0, { error: { message: String(e && e.message || e) } }); return []; });
  // 질문이 지목한 별표(#335) — 「전기통신사업법 시행령 별표 5」를 별표 동반(buildAnnexContext) 첫 자리에. 별표 언급이 없으면 DB 왕복 0·search_meta 행 없음
  // (rows = 고른 별표 수 — 0이면 이름을 못 맞췄거나 그 번호 별표가 없음). 규칙은 rag_core.js, rag.ts와 동일 유지.
  var annexAskT0 = performance.now(), annexAskRefs = RagCore.namedAnnexRefs(userText).length;
  const annexAskedP = RagCore.fetchNamedAnnexes(userText, fetchAnnexNoRows)
    .then(function(rows) { if (annexAskRefs) metaNote('named_annex', annexAskT0, { data: rows }); return rows; })
    .catch(function(e) { console.warn('지목 별표 조회 실패(건너뜀):', e); return []; });
  // 시행 전 제정 법령(#311) — 현행판 없는 새 법령은 검색 RPC가 못 본다. 관련 판정에 위 법령요약 검색(kbP)과 지목 조문(namedP의 pendingNamed, #311-보론 G0)을 쓰고
  // 다른 갈래와 독립이라 기다리지 않는다. search_meta에는 그런 법령이 있을 때만 남긴다(rows = 실은 조 수, gate = named·kb·sim, docs = 후보 문서 수). rag.ts buildAdvisoryContext와 동일 유지.
  var pnT0 = performance.now();
  const pendingNewP = (sb ? RagCore.fetchPendingNew({ pendingNewDocs: function() { return pnDocsP; }, docRows: function(d, n) { return fetchNewLawRows(userText, d, n); },
        named: function() { return namedP; } }, kbP, kstTodayYmd())
      : Promise.resolve(PENDING_NEW_EMPTY))
    .then(function(r) {
      if (r.docs && lastAdvSearchMeta) lastAdvSearchMeta.push({ fn: 'pending_new', ms: Math.round(performance.now() - pnT0), rows: r.laws.reduce(function(a, x) { return a + x.articles; }, 0), error: null, gate: r.gate, docs: r.docs });
      return r;
    })
    .catch(function(e) {
      console.warn('시행 전 제정 법령 조회 실패(건너뜀):', e);
      if (lastAdvSearchMeta) lastAdvSearchMeta.push({ fn: 'pending_new', ms: Math.round(performance.now() - pnT0), rows: null, error: String(e && e.message || e) });
      return PENDING_NEW_EMPTY;
    });
  // 사업자 이용약관 구역(#312-보론2, (D)) — 질문 원문에 약관 낱말이 있을 때만(yakGate의 mode와 무관) 비공개 약관 문서 안에서 조를 골라 시행 전 제정 법령
  // 구역 바로 뒤에 싣는다. 옛 rag_core.js 캐시면 함수가 없다 — 빈 구역(가드 필수: 자문 전체가 TypeError로 거부되던 #309 10-15 사례).
  // search_meta에는 발동한 요청만 한 행(rows = 실은 조 수, top = 1위 조 유사도, chars, docs, approved, ids_cut = 대조 목록 120 초과로 잘린 id 수). rag.ts와 동일 유지.
  var yakT0 = performance.now(), yakMetaRow = null;
  const yakSectionP = ((sb && typeof RagCore.fetchYakSection === 'function')
      ? RagCore.fetchYakSection({ docRows: function(d, n) { return fetchYakRows(userText, d, n); }, approved: fetchYakApproved }, userText)
      : Promise.resolve(YAK_SECTION_EMPTY))
    .then(function(r) {
      if (r.docs && lastAdvSearchMeta) {
        yakMetaRow = { fn: 'yak_section', ms: Math.round(performance.now() - yakT0), rows: r.keys.length, error: r.error, top: r.top, chars: r.chars, docs: r.docs, approved: r.approved, ids_cut: 0 };
        lastAdvSearchMeta.push(yakMetaRow);
      }
      return r;
    })
    .catch(function(e) {
      console.warn('약관 구역 조회 실패(건너뜀):', e);
      if (lastAdvSearchMeta) lastAdvSearchMeta.push({ fn: 'yak_section', ms: Math.round(performance.now() - yakT0), rows: null, error: String(e && e.message || e) });
      return YAK_SECTION_EMPTY;
    });
  // 법령 관계도: 기존 주제명 목록(주제명 분열 방지용) — 실패해도 자문은 정상 진행.
  // 관련 법령 체계 구역(#329)이 켜져 있으면 같은 조회가 엣지·끝 노드까지 읽는다(페이지당 1회 캐시 — 아래 topicsP와 나눠 쓴다). 옛 rag_core.js 캐시면 함수가 없다(구역 없음).
  const topicOn = !!(RagCore.TOPIC_OPTS && RagCore.TOPIC_OPTS.on && typeof RagCore.fetchTopics === 'function');
  const lawTopicsP  = sb
    ? loadTopicGraph(topicOn)
        .then(function(g) { return g.topics.slice(0, 120).map(function(x) { return x.name; }); })
        .catch(function(e) { console.warn('관계도 주제 목록 조회 실패(건너뜀):', e); return []; })
    : Promise.resolve([]);

  // RAG: 관련 문서 청크 검색 — 봇(rag.ts searchChunks)과 같은 일반 3중 하이브리드 하나뿐이다.
  // 종전의 보도자료 전용 분기(isPressQuery → 제목 매칭 4건 + 일반 검색을 6개로 절단)는 #204(2026-09-24, B-3)에서
  // 폐지했다 — 보도자료 본문은 #53(2026-08-02)부터 document_chunks에 있어 일반 검색이 찾고(q19 실측: 보도자료 7 + 법령 6),
  // 분기는 근거를 15→6으로 줄이기만 했다. 다시 만들지 말 것.
  lastRagSources = [];
  lastWebSources = [];
  lastAdvChunkIds = [];
  var ragChunksP = searchKeywords(userText, reqCut.text);
  // 갈래 칸(#339 1-ⓔ) — 질문 분석의 검색 질의마다 정밀검색 + 하이브리드(확장 없이, search_meta 없이). 본 조문 RAG(trgm 3~9초)가 끝난 뒤 시작한다 — 겹치면
  // 본 검색의 trgm이 statement_timeout에 걸려 기존 15칸이 바뀔 수 있다. 고르기는 기존 근거가 다 모인 뒤(presentP). rag.ts와 같은 자리.
  var resolvePresent = function() {};
  var presentP = new Promise(function(r) { resolvePresent = r; });
  var branchT0 = performance.now();
  var branchP = (planOn && PO.branch)
    ? Promise.all([planP, ragChunksP.catch(function() { return []; })]).then(function(r) {
        var plan = r[0];
        if (!plan || !(plan.queries.length || plan.named.length)) return [];
        return RagCore.fetchBranchSlots(plan, {
          named: function(t) { return RagCore.fetchNamedArticles(t, fetchArticleKeyRows, fetchArticleChunks); },
          lawSearch: function(q) { return searchLawArticles(q, RagCore.BRANCH_OPTS.precise, q, { noExpand: true, quiet: true }); },
          hybrid: function(q) { return searchKeywords(q, q, { noExpand: true, quiet: true }); }
        }, presentP, { yakPass: yakGate(userText).pass });
      }).catch(function(e) { console.warn('갈래 칸 실패(건너뜀):', e); return []; })
    : Promise.resolve([]);
  var ragChunks = await ragChunksP;
  if (ragChunks.length > 0) {
    lastRagSources = ragChunks.map(function(c) { return c.doc_name; });
    console.log('RAG 검색 결과:', ragChunks.length + '개 청크 (' + lastRagSources.join(', ') + ')');
  }

  // 조문 보강 (rag.ts answerAdvisory와 동일 구조) — 정밀검색이 찾은 조문 중 위 RAG에
  // 안 들어온 것을 덧붙인다. RAG는 논문·보도자료도 섞여 정작 근거 조문을 놓치는 일이 있다.
  var lawHits = await lawArtP;
  var haveIds = new Set(ragChunks.map(function(c) { return c.id; }));
  // 번호로 지목한 조문(#245)을 맨 앞에 — RAG에 이미 든 조각은 빼고(같은 조의 나머지 조각은 아래 통째 보강이 한 덩어리로 합친다).
  // 키워드 5 + 의미 5 상한은 그 뒤에 그대로 둔다(지목 조문이 그 칸을 먹지 않게). rag.ts와 동일 유지.
  var namedHits = (await namedP).filter(function(c) { return !haveIds.has(c.id); });
  namedHits.forEach(function(c) { haveIds.add(c.id); });
  var lawExtra = namedHits.concat(lawHits.filter(function(h) { return !haveIds.has(h.id); }));
  // 의미검색분을 뒤에 잇는다. 필터는 /law의 semExtra와 같게 유지 — **조문만**(별표·부칙·서식은
  // 이미 위 RAG가 훑는 대상이고, 별표는 통째로 길어 컨텍스트를 잡아먹는다), 파일 문서 제외.
  var lawSem = yakDropRows(await lawSemP, yakGate(userText));   // 약관 게이트 ⓒ(#312-보론) — 정밀검색 칸 약관 진입 7문항 중 6이 이 갈래(문턱 0)
  var seenArt = new Set(lawExtra.map(function(h) { return h.doc_name + '|' + (h.article_no || ''); }));
  lawExtra.forEach(function(h) { haveIds.add(h.id); });
  for (var li = 0; li < lawSem.length && lawExtra.length < 10 + namedHits.length; li++) {   // 키워드 5 + 의미 5 상한(지목 조문은 별도)
    var lc = lawSem[li];
    var lkey = lc.doc_name + '|' + (lc.article_no || '');
    if (!/^\d+조/.test(lc.article_no || '')) continue;
    if (haveIds.has(lc.id) || seenArt.has(lkey)) continue;
    if (/\.(pdf|md|docx|hwp)$/i.test(lc.doc_name || '')) continue;
    haveIds.add(lc.id); seenArt.add(lkey);
    lawExtra.push(lc);
  }
  // L1′ 상한 구제(#283) — 문서당 상한(3) 때문에만 상위 15에서 빠진 조문·별표 중 아직 어디에도 없는 것 ADDON_OPTS.spillMax개(2)를
  // 조문 정밀검색 구역 **끝에** 덧붙인다(상위 15·정밀검색 칸은 그대로). rag.ts buildAdvisoryContext와 동일 유지.
  var spillChunks = RagCore.pickSpill(ragChunks.spill || [], ragChunks.concat(lawExtra), RagCore.ADDON_OPTS.spillMax);
  // 갈래 칸(#339) — 기존 근거(상위 15·정밀검색·지목·상한 구제)가 다 모였으니 고른다. 꺼져 있으면 []. rag.ts와 같음.
  resolvePresent(ragChunks.concat(lawExtra, spillChunks));
  var branchChunks = await branchP;
  var plan = await planP;
  if (planOn && PO.branch && plan && lastAdvSearchMeta) lastAdvSearchMeta.push({ fn: 'branch', ms: Math.round(performance.now() - branchT0), rows: branchChunks.length, error: null,
    named: branchChunks.filter(function(b) { return b._branch === 'named'; }).length });
  if (lawExtra.length) {
    // 출처 목록 **앞쪽**에 놓는다(#89) — 참조 문서 배지는 6개만 보여주므로(sourceTagsHtml(..., 6)),
    // RAG 15개를 먼저 채우면 정작 답변이 인용한 조문이 잘려 나간다. 봇에서 실제로 그랬다:
    // 전파법 제21조제2항을 [원문 확인됨]으로 인용해 놓고 출처에는 지방세법 시행령·논문·세미나
    // 자료만 보였다. rag.ts answerAdvisory의 sources 조립 순서와 동일 유지.
    var lawSrcHead = [];
    lawExtra.forEach(function(h) {
      if (h.doc_name && lawSrcHead.indexOf(h.doc_name) === -1) lawSrcHead.push(h.doc_name);
    });
    lastRagSources = lawSrcHead.concat(lastRagSources.filter(function(s) { return lawSrcHead.indexOf(s) === -1; }));
    console.log('조문 정밀검색 보강:', lawExtra.map(function(h) { return h.doc_name + ' ' + (h.article_no || ''); }).join(', '));
  }

  // 인용 조문 통째 보강(#155-1안) — 검색이 조문의 한 조각만 집으면 나머지 조각을 붙여 조문 전체를 준다.
  // 9/10 텔레그램 사고: 제50조 뒷조각(8호~③)만 들어가 모델이 ①5호·5호의2를 기억으로 쓰고 [원문 확인됨]을 붙였다.
  // 정밀검색분(lawExtra)을 앞에 둬 보강 예산이 근거 조문에 먼저 간다. rag.ts answerAdvisory와 동일 유지.
  var _advAddedIds = [];
  if (window.CiteVerify && sb) {
    try {
      // 상한 구제분(#283)은 **맨 뒤** — 보강은 순위순으로 예산을 쓰므로 앞의 결과는 그대로이고 남은 예산만 쓴다
      // 갈래 칸(#339)은 상한 구제 뒤 맨 끝 — 남은 보강 예산만(rag.ts와 같음)
      var tagged = (lawExtra || []).map(function(h) { return Object.assign({}, h, { _src: 'extra' }); })
        .concat(ragChunks.map(function(c) { return Object.assign({}, c, { _src: 'rag' }); }))
        .concat(spillChunks.map(function(c) { return Object.assign({}, c, { _src: 'spill' }); }))
        .concat(branchChunks.map(function(c) { return Object.assign({}, c, { _src: 'branch' }); }));
      var ex = await CiteVerify.expandArticles(tagged, fetchArticleChunks, CITE_EXPAND_OPTS);
      lawExtra = ex.chunks.filter(function(c) { return c._src === 'extra'; });
      ragChunks = ex.chunks.filter(function(c) { return c._src === 'rag'; });
      spillChunks = ex.chunks.filter(function(c) { return c._src === 'spill'; });
      branchChunks = ex.chunks.filter(function(c) { return c._src === 'branch'; });
      _advAddedIds = ex.addedIds || [];
      if (ex.expanded) console.log('조문 통째 보강:', ex.expanded + '개 조문(조각 +' + _advAddedIds.length + ')');
    } catch(e) { console.warn('조문 보강 실패(검색 결과 그대로 진행):', e); }
  }
  // 조문 정밀검색 구역 — **통째 보강이 끝난 글**로 만든다(rag.ts와 같은 자리·같은 꼴, #283-보론). 상한 구제분(#283)은 끝에 이어
  // 번호가 정밀검색분 다음부터 간다. 종전(#89~#283)에는 이 글을 보강 **전에** 만들어 대시보드 프롬프트의 정밀검색 조문이 검색이 집은
  // 조각 그대로였다(보강된 전문은 인용 대조 대상에만 쓰였다). 봇은 보강 뒤에 만들어 두 판의 참조 자료가 달랐다.
  // 무료 측정(10-06): 이 구역이 문항당 평균 +2.5K자(개발 20)·+2.0K자(검증 29), 최대 +7.0K자.
  // 갈래 칸(#339)은 정밀검색 꼬리 뒤·상한 구제 앞 — 분석이 지목한 조문만 머리에 꼬리(RagCore.branchTail, 그 밖엔 ''). rag.ts와 같음.
  var lawItems = (lawExtra || []).concat(branchChunks, spillChunks);
  var lawArticleContext = lawItems.length
    ? '\n\n---\n\n[조문 정밀검색 결과 — 질문 의도에 직접 대응하는 조문]\n' +
      '위 RAG 결과에 없더라도 아래 조문이 질문의 핵심 근거일 가능성이 높습니다. 우선 확인하세요:\n\n' +
      lawItems.map(function(h, i) {
        return '[조문 ' + (i + 1) + '] ' + h.doc_name + (h.article_no ? ' ' + h.article_no : '') + (typeof RagCore.branchTail === 'function' ? RagCore.branchTail(h) : '') + '\n' + h.content;
      }).join('\n\n---\n\n')
    : '';
  // 관련 법령 체계(관계도 주제, #329) — 근거 목록 조문(정밀검색·상한 구제·RAG, 통째 보강 뒤)의 (법령군, 제N조)가 엣지 설명에 글자로 든 주제를 고른다.
  // 덧붙이기·역참조·별표와 독립이라 함께 시작하고, 글(있음/미수록 판정)은 다른 구역이 다 모인 뒤 아래에서 만든다. rag.ts buildAdvisoryContext와 동일 유지.
  var topicT0 = performance.now(), topicMs = 0, topicErr = null;
  var topicsP = (sb && topicOn)
    ? RagCore.fetchTopics({ graph: function() { return loadTopicGraph(true); } }, { extra: lawExtra, spill: spillChunks, rag: ragChunks })
        .then(function(r) { topicMs = Math.round(performance.now() - topicT0); return r; })
        .catch(function(e) { console.warn('관계도 주제 구역 실패(건너뜀):', e); topicMs = Math.round(performance.now() - topicT0); topicErr = String(e && e.message || e); return TOPICS_EMPTY; })
    : Promise.resolve(TOPICS_EMPTY);
  // L7 위임 따라가기 + L3′ 공통 인용 + L4 같은 고시 이웃 조 + 덧붙인 조문의 별표 1칸(#283, 2차 #283-보론2) — 위 조문과 위임 표로 한 걸음
  // 이어진 하위·상위 조문, 위 조문 둘 이상이 번호로 가리킨 같은 법령의 조, 같은 고시에 조가 2개 이상 실렸으면 그 고시의 나머지 조, 그 조문들이
  // 가리킨 별표. 규칙·문구·상한은 rag_core.js fetchAddOns 한 곳. 역참조·별표와 독립이라 동시에 시작하고, 역참조·제재 칸의 입력에는 넣지
  // 않는다(설계 H5). search_meta의 addons 행은 전체 상한을 적용한 뒤 남긴다(trimmed = 덜어 낸 개수). rag.ts buildAdvisoryContext와 동일 유지.
  var addT0 = performance.now(), addMs = 0, addErr = null;
  var addOnsEmpty = { text: '', chunks: [], ids: [], deleg: [], items: [], chars: 0, annexSources: [], addendum: 0, apply: 0, enforce: 0, enforceRow: 0 };
  // 별표 통째 싣기(ANNEX_OPTS.whole, 켬 — 12-11 운영자 결정) — 켜면 순서가 하나 는다: 별표 동반 2칸이 정해짐(annexUnitsP로 덧붙이기에 먼저 알림) → 덧붙이기 완성 →
  // RagCore.fetchAnnexWhole이 통째 별표를 고름 → 별표 구역 조립. 꺼 두면 아래 annexP·addOnsP는 종전과 같다(훅 없음). rag.ts와 동일 유지.
  var wholeOn = !!(sb && RagCore.ANNEX_OPTS && RagCore.ANNEX_OPTS.whole);
  var annexWhole = null, addOnsAfterWhole = null, annexUnitsReady = function() {};
  var annexUnitsP = new Promise(function(res) { annexUnitsReady = res; });
  // 갈래 칸(#339)은 씨앗 맨 뒤(branch). 위임 표 행은 정찰 색인 ④가 다시 쓰므로 받아 둔다(rag.ts와 같음).
  var delegRowsSeen = [];
  var addOnsP = (sb ? RagCore.fetchAddOns({ extra: lawExtra, spill: spillChunks, rag: ragChunks, branch: branchChunks },
      { delegations: function(f, k) { return fetchDelegations(f, k).then(function(r) { delegRowsSeen = delegRowsSeen.concat(r); return r; }); }, familyDocs: fetchFamilyDocs, familyArticle: fetchFamilyArticle, docArticles: fetchDocArticles,
        annexRows: function(d, no) { return fetchAnnexRows(d, no, userText); }, addendaRows: fetchAddendaRows,
        citers: fetchCitingChunks },   // 집행 조문 칸(#337) — 역참조 발췌와 같은 조회
      // baseAnnex(2026-12-08) = 별표 동반 2칸에 실제로 실린 별표 — 덧붙이기 별표 칸이 그 별표를 다시 고르지 않게. annexP는 아래에서 만들어지므로 함수로 넘긴다(rag.ts와 같음)
      { question: userText, baseAnnex: function() { return wholeOn ? annexUnitsP : annexP.then(function() { return lastAnnexUnits.slice(); }); } })
      .then(function(r) { addMs = Math.round(performance.now() - addT0); return r; })
    : Promise.resolve(addOnsEmpty))
    .catch(function(e) { console.warn('위임·같은 고시 덧붙이기 실패(건너뜀):', e); addMs = Math.round(performance.now() - addT0); addErr = String(e && e.message || e); return addOnsEmpty; });

  // 역참조 발췌(#155-보론4) — 검색된 조문을 인용하는 같은 법령의 다른 조문(제재·조사·준용)에서 인용 문장만.
  // 발췌 원본 조각 id는 lastAdvChunkIds에 넣어 verify-citations가 그 조문으로 검증한다. rag.ts와 동일 유지.
  // 역참조·시행예정·별표는 셋 다 '보강이 끝난 ragChunks·lawExtra'만 읽고 서로 독립이라 **동시에 시작**한다(B-2, #201).
  // 종전에는 한 건씩 await라 각각의 DB 왕복이 줄줄이 더해졌다. 프롬프트 조립 순서는 아래에서 그대로 고정.
  // 제재 조문(벌칙·과태료·과징금)은 별도 칸으로 먼저 싣고, 금액이 적힌 항 머리 문장을 찾으려 그 조문 전체를 읽는다(fetchArticle, #230).
  var citingP = (window.CiteVerify && sb)
    ? CiteVerify.buildCitingExcerpts((lawExtra || []).concat(ragChunks), fetchCitingChunks, Object.assign({}, CITING_OPTS, { fetchArticle: fetchArticleChunks }))   // 갈래 칸(#339)은 넣지 않는다(rag.ts와 같음 — 발췌가 상한 안에서 자리를 바꿔 기존 것을 밀어냈다)
        .catch(function(e) { console.warn('역참조 발췌 실패(건너뜀):', e); return { text: '', chunks: [], ids: [] }; })
    : Promise.resolve({ text: '', chunks: [], ids: [] });
  var pendingP = buildPendingContext(ragChunks);                              // 인용 조문의 시행예정 개정본(Phase 3)
  // 인용 조문이 가리키는 별표 원문 (배경역사 #43). 입력은 RAG + 조문 정밀검색분(#90) —
  // ragChunks만 넘기면 조문 섹션에만 있는 조문(예: 전파법 시행령 제14조 「별표 3에 따라
  // 산정한다」)의 인용을 놓친다. ragChunks를 앞에 둬야 상한 2개가 상위 RAG 조문에 먼저 간다.
  // rag.ts buildAdvisoryContext 호출부와 동일 유지 — 한쪽만 고치지 말 것.
  // 덧붙인 조문(상한 구제·위임·공통 인용)의 별표는 여기 넣지 않는다 — 덧붙이기 구역의 따로 1칸(예산 안, rag_core.js fetchAddOns)이다(#283-보론2).
  // 질문이 지목한 별표(#335, annexAskedP)는 상한 2칸의 첫 자리에 — 근거 조문이 그 별표를 인용하지 않아도 싣는다.
  // 갈래 칸(#339)은 넣지 않는다(rag.ts와 같음 — 빈 둘째 칸을 채워 덜 수 없는 구역이 커졌다). 마지막 인자 = 별표 통째 싣기(꺼 두면 없음)
  var annexP = buildAnnexContext(ragChunks.concat(lawExtra || []), userText, annexAskedP, wholeOn ? async function(units) {
    annexUnitsReady(units.map(function(u) { return u.doc_name + '|' + u.no; }));
    try {
      var r = await RagCore.fetchAnnexWhole({ rag: ragChunks, extra: lawExtra, branch: branchChunks, spill: spillChunks }, units, await addOnsP, function(d, no) { return fetchAnnexRows(d, no, userText); });
      if (r.whole) { annexWhole = r.whole; addOnsAfterWhole = r.addOns; }
      return r.units;
    } catch (e) { console.warn('별표 통째 싣기 실패(건너뜀):', e); return units; }
  } : null);
  if (wholeOn) annexP.then(function() { annexUnitsReady([]); }, function() { annexUnitsReady([]); });   // 별표 동반이 훅까지 못 간 때(근거 없음·조회 실패)도 덧붙이기가 풀리게 — 이미 풀렸으면 아무 일 없다
  var citingContext = '', _advCitingIds = [];
  var ce = await citingP;
  citingContext = ce.text || '';
  _advCitingIds = ce.ids || [];
  if (ce.chunks && ce.chunks.length) console.log('역참조 발췌:', ce.chunks.length + '건(제재 ' + (ce.sanctions || 0) + ')');

  // 근거 청크 id 스냅샷 — 출처 목록과 같은 순서(조문 정밀검색분 먼저, 그다음 RAG, 끝에 보강·역참조 조각).
  // 숫자 id만 남긴다(종전 보도자료 의사청크 'press_…' 문자열은 #204로 사라졌지만 방어는 유지)
  // (문서명은 lastRagSources에 그대로 남는다). 덧붙인 조문(#283)의 id는 전체 상한을 적용한 뒤 아래(return 앞)에서 맨 뒤에 붙인다.
  lastAdvChunkIds = [];
  // 갈래 칸(#339)은 보강·역참조 조각 뒤(rag.ts와 같은 순서) — 꺼 두면 없다
  (lawExtra || []).concat(ragChunks).concat(_advAddedIds.concat(_advCitingIds).map(function(id) { return { id: id }; })).concat(branchChunks).forEach(function(c) {
    if (c && typeof c.id === 'number' && lastAdvChunkIds.indexOf(c.id) === -1) lastAdvChunkIds.push(c.id);
  });

  // 시스템 프롬프트에 컨텍스트 조합 (위에서 동시 시작한 검색 결과를 기존 순서 그대로 조립)
  const ragContext    = buildRagContext(ragChunks);
  const customContext = await customP;                            // 추가 지식(참고 메모)
  const newsContext   = await newsP;                              // 뉴스 본문+제목
  // 본문 발췌로 실제 반영된 뉴스만 출처에 합친다 (제목 목록 30건은 근거가 아니라 동향 참고용)
  if (lastNewsSources.length) lastRagSources = lastRagSources.concat(lastNewsSources);
  const lawTrackContext = await lawTrackP;                        // 최근 법령 개정·입법예고 동향
  const assemblyContext = await assemblyP;                        // 국회 동향(발언·법안) — 참고 배경
  const kbRows        = await kbP;
  const kbContext     = buildKbContext(kbRows);                   // 법령·규제 요약 지식베이스(regulatory-kb, 현행본)
  if (lastKbSources.length) lastRagSources = lastRagSources.concat(lastKbSources);
  const pendingContext = await pendingP;                          // 위에서 동시에 시작한 시행예정 개정본
  // 시행 전 제정 법령(#311) — 시행예정 개정본 바로 뒤에 싣는다. 아래 restLen에는 넣지 않는다(덧붙이기가 이 구역 때문에 먼저 덜리지 않게 — rag.ts와 같음).
  const pendingNew = await pendingNewP;
  const annexContext  = await annexP;                             // 위에서 동시에 시작한 별표 원문
  if (lastAnnexSources.length) lastRagSources = lastRagSources.concat(lastAnnexSources.map(function(s) { return ANNEX_SRC_PREFIX + s; }));
  // 참조 자료 전체가 상한(ADDON_OPTS.maxTotalChars ≈ 48K 토큰)을 넘으면 덧붙인 것만 덜어 낸다(#283, rag.ts와 같은 함수).
  // 나머지 = 프롬프트에 들어가는 다른 구역 전부(관계도 블록 지침은 빼고 — 주제 목록 길이만큼의 차이).
  var restLen = [ragContext, lawArticleContext, citingContext, annexContext, pendingContext, kbContext, customContext, newsContext, lawTrackContext, assemblyContext]
    .reduce(function(a, t) { return a + String(t || '').length; }, 0);
  // 통째 별표(ANNEX_OPTS.whole)가 덧붙이기 별표 칸의 것이면 그 칸을 비운 꼴로 — 별표 구역이 만들어졌을 때만(조립이 실패했으면 종전대로 둔다). rag.ts와 같음
  if (!annexContext) annexWhole = null;
  var addOnsRaw = (annexWhole && addOnsAfterWhole) || await addOnsP;
  if (annexWhole && lastAdvSearchMeta) lastAdvSearchMeta.push(RagCore.annexWholeMeta(annexWhole));
  // 정찰(#339 1-ⓓ·2-②, 꺼 둠) — 실린 자료(근거·갈래·상한 구제·덧붙이기·역참조)에서 한 걸음 닿는 조의 색인을 Haiku 5.5가 ≤8개 고르고, 고른 조를
  // 「[정찰로 보탠 조문]」 구역(덧붙이기 바로 뒤)에 싣는다. 역참조·덧붙이기·별표·주제의 입력에는 넣지 않는다. 늦으면 건너뛰고 실패하면 없이(fail-open). rag.ts와 같은 자리.
  var scout = RagCore.SCOUT_EMPTY || { text: '', chars: 0, ids: [], parts: [], chunks: [], items: [], annexSources: [] };
  var scoutT0 = performance.now();
  if (plan && PO.scout) {
    if (scoutT0 - ctxT0 > PO.scoutSkipAfterMs) scout = Object.assign({}, RagCore.SCOUT_EMPTY, { skipped: 'late' });
    else {
      var scoutSeeds = (lawExtra || []).concat(branchChunks, ragChunks, spillChunks, addOnsRaw.chunks || [], (ce.chunks || []).map(function(c) { return Object.assign({}, c, { _excerpt: true }); }));
      var scoutLoadedIds = new Set();
      (lawExtra || []).concat(branchChunks, ragChunks, spillChunks).forEach(function(c) { if (c && typeof c.id === 'number') scoutLoadedIds.add(c.id); });
      _advAddedIds.concat(addOnsRaw.ids || []).forEach(function(id) { if (typeof id === 'number') scoutLoadedIds.add(id); });
      scout = await RagCore.fetchScout({ question: userText, aspects: plan.aspects, seeds: scoutSeeds, loadedIds: scoutLoadedIds,
          annexLoaded: lastAnnexSources.concat(addOnsRaw.annexSources || []), delegRows: delegRowsSeen }, {
        outline: fetchDocOutline, familyDocs: fetchFamilyDocs, familyArticle: fetchFamilyArticle,
        annexRows: function(d, no) { return fetchAnnexRows(d, no, userText); },
        named: function(t) { return RagCore.fetchNamedArticles(t, fetchArticleKeyRows, fetchArticleChunks); },
        call: function(req) { return callPlanTool(req, 'adv_scout', PO.scoutMs, RagCore.SCOUT_TOOL.name); }
      }).catch(function(e) { console.warn('정찰 실패(건너뜀):', e); return Object.assign({}, RagCore.SCOUT_EMPTY, { error: String(e && e.message || e) }); });
    }
  }
  // 대시보드는 봇에 없는 세 구역(시행예정·팀 추가 지식·개정 동향)이 나머지 길이에 더 들어가므로 상한에 그 몫(dashboardExtraChars)을 더한다(#283-보론2, 운영자 결정)
  // 정찰 구역(#339)은 덧붙이기를 먼저 덜고(그 글자를 「나머지」에 더해 넘긴다) 그래도 넘치면 고른 역순으로 덜어 낸다 — 없으면 종전과 같다(rag.ts와 같음).
  var addOns = RagCore.trimAddOns(addOnsRaw, restLen + (scout.chars || 0), RagCore.ADDON_OPTS.maxTotalChars + RagCore.ADDON_OPTS.dashboardExtraChars);
  if (scout.chars) scout = RagCore.trimScout(scout, RagCore.ADDON_OPTS.maxTotalChars + RagCore.ADDON_OPTS.dashboardExtraChars - restLen - String(addOns.text || '').length);
  // addendum = L8 경과조치 칸에 실린 부칙 조 수(#290, 전체 상한 뒤) — rag.ts와 같음
  if (lastAdvSearchMeta) lastAdvSearchMeta.push({ fn: 'addons', ms: addMs, rows: addErr ? null : addOns.items.length, error: addErr, trimmed: addOns.trimmed || 0, addendum: addOns.addendum || 0, apply: addOns.apply || 0,
    enforce: addOns.enforce || 0, enforceRow: addOns.enforceRow || 0 });   // apply = L9 준용(#300), enforce = 집행 조문(#337, enforceRow = 그중 고정 행)
  if (plan && PO.scout && lastAdvSearchMeta) lastAdvSearchMeta.push(RagCore.scoutMeta(scout, Math.round(performance.now() - scoutT0)));   // #339
  // 덧붙인 조문의 별표(#283-보론2)·정찰이 고른 별표(#339) — 답변 아래 별표 배지와 인용 대조의 별표 목록에도
  (addOns.annexSources || []).concat(scout.annexSources || []).forEach(function(s) {
    if (lastAnnexSources.indexOf(s) === -1) lastAnnexSources.push(s);
    if (lastRagSources.indexOf(ANNEX_SRC_PREFIX + s) === -1) lastRagSources.push(ANNEX_SRC_PREFIX + s);
  });
  var _addAnnex = addOns.parts && addOns.parts.annex;
  if (_addAnnex) (_addAnnex.cis || []).forEach(function(ci) { lastAnnexIds.push('+' + _addAnnex.doc_name.split('(')[0].trim() + '|별표 ' + _addAnnex.no + '|' + ci); });
  if (addOns.items.length) console.log('덧붙이기:', addOns.items.map(function(x) { return x.sec + (x.dir ? '/' + x.dir : '') + ' ' + x.fam + ' ' + x.key; }).join(', ') + (addOns.trimmed ? ' (전체 상한으로 ' + addOns.trimmed + '개 덜어 냄)' : ''));
  // 덧붙인 조문(#283)의 조각 id·문서는 맨 뒤에 — verify-citations가 그 조문으로도 대조한다. 앞쪽 순서는 종전 그대로.
  // 정찰로 보탠 조문(#339)의 조각 id는 덧붙인 조문 뒤(rag.ts와 같은 순서) — 꺼 두면 없다
  spillChunks.map(function(c) { return c.id; }).concat(addOns.ids || [], scout.ids || []).forEach(function(id) {
    if (typeof id === 'number' && lastAdvChunkIds.indexOf(id) === -1) lastAdvChunkIds.push(id);
  });
  spillChunks.concat(addOns.chunks || [], branchChunks, scout.chunks || []).forEach(function(c) {
    if (c.doc_name && lastRagSources.indexOf(c.doc_name) === -1) lastRagSources.push(c.doc_name);
  });
  // 시행 전 제정 법령(#311)의 조각 id·문서는 그 뒤 맨 끝 — verify-citations가 그 법령 조문 인용을 그 원문과 대조한다(rag.ts와 같은 순서)
  pendingNew.ids.forEach(function(id) { if (typeof id === 'number' && lastAdvChunkIds.indexOf(id) === -1) lastAdvChunkIds.push(id); });
  pendingNew.chunks.forEach(function(c) { if (c.doc_name && lastRagSources.indexOf(c.doc_name) === -1) lastRagSources.push(c.doc_name); });
  // 사업자 이용약관 구역(#312-보론2)의 조각 id는 그 뒤 맨 끝, 출처는 접두 「약관: 」(「참조 약관」 배지 — 법령·문서 배지에 섞지 않는다). rag.ts와 같은 순서.
  // 다른 구역의 입력(ragChunks·lawExtra·덧붙이기·역참조·별표·_advAddedIds·_advCitingIds)에는 넣지 않는다.
  const yak = await yakSectionP;
  yak.ids.forEach(function(id) { if (typeof id === 'number' && lastAdvChunkIds.indexOf(id) === -1) lastAdvChunkIds.push(id); });
  yak.chunks.forEach(function(c) { if (c.doc_name && lastRagSources.indexOf(YAK_SRC_PREFIX + c.doc_name) === -1) lastRagSources.push(YAK_SRC_PREFIX + c.doc_name); });
  if (yakMetaRow && yak.ids.length) yakMetaRow.ids_cut = Math.max(0, lastAdvChunkIds.length - VERIFY_IDS_MAX);   // 시행 전 제정 법령과 함께 발동하면 맨 뒤 약관 id가 잘릴 수 있다(알고 둠)
  // 통째로 실은 별표(ANNEX_OPTS.whole, 켬 — 12-11 운영자 결정)의 조각 id는 맨 뒤 — 상한(VERIFY_IDS_MAX)에서 먼저 잘린다(별표 이름은 annex_sources로 따로 가므로 「있음」 판정은 그대로)
  if (annexWhole) annexWhole.rows.forEach(function(c) { if (typeof c.id === 'number' && lastAdvChunkIds.indexOf(c.id) === -1) lastAdvChunkIds.push(c.id); });
  // 관련 법령 체계(#329) — 있음/미수록은 모델이 보는 조각(근거·덧붙인 조문·역참조·별표·시행 전 제정·약관)의 법령군으로 가른다. 이 구역의 글은
  // lastAdvChunkIds(인용 대조 원문)에 넣지 않고 목록 문서명도 출처에 넣지 않는다 — 출처 칸은 「관계도 주제: X」 배지만(설계 D5). rag.ts와 같은 순서.
  // search_meta에는 구역이 켜진 요청마다 한 행(rows = 실은 주제 수, scores = 가중 점수·raw = 센 횟수, best·bestRaw = 문턱 전 1위, cands = 문턱 넘은 주제 수,
  // blocked = 1위 우위(D1′ b)로 비움, present = 주제별 「있음 줄/전체 줄」).
  const topicSel = await topicsP;
  const topic = topicSel.picked.length
    ? RagCore.buildTopicContext(topicSel.picked, RagCore.topicPresentFams((lawExtra || []).concat(ragChunks, spillChunks, addOns.chunks || [], ce.chunks || [], pendingNew.chunks, yak.chunks, branchChunks, scout.chunks || []), lastAnnexSources))
    : TOPIC_CTX_EMPTY;
  if (topicOn && lastAdvSearchMeta) lastAdvSearchMeta.push({ fn: 'topics', ms: topicMs, rows: topicErr ? null : topic.names.length, error: topicErr,
    names: topic.names, scores: topic.scores, raw: topic.raws, chars: topic.chars, present: topic.present,
    best: Math.round((topicSel.best || 0) * 1000) / 1000, bestRaw: topicSel.bestRaw || 0, cands: topicSel.cands, blocked: !!topicSel.blocked });
  topic.names.forEach(function(n) { if (lastRagSources.indexOf(TOPIC_SRC_PREFIX + n) === -1) lastRagSources.push(TOPIC_SRC_PREFIX + n); });
  // 배지용 스냅샷 — lastPendingNotice는 보고서 초안 경로와 공유하는 전역이라,
  // 자문 스트리밍(수 분) 중 보고서를 생성하면 답변 완료 시점엔 다른 값이 들어 있다.
  // 시행 전 제정 법령(#311)도 같은 「시행 예정 반영」 배지에 — 현행판이 없어 위 시행예정 구역에는 없는 법령이다
  window._advPendingNotice = (lastPendingNotice || []).concat(pendingNew.laws.map(function(x) { return { law_name: x.law_name, enf_date: x.enf_date }; }));
  return {
    ragContext: ragContext, lawArticleContext: lawArticleContext, citingContext: citingContext, annexContext: annexContext,
    addonContext: addOns.text || '', topicContext: topic.text || '',
    // 자문 품질 1차 묶음(#339) — 정찰 구역(덧붙이기 바로 뒤)·체크리스트(가변부 맨 끝). 꺼 두면 둘 다 ''
    scoutContext: scout.text || '', checklistContext: (plan && PO.checklist) ? RagCore.buildChecklistBlock(plan.aspects) : '',
    pendingContext: pendingContext, pendingNewContext: pendingNew.text || '', yakContext: yak.text || '', kbContext: kbContext, customContext: customContext, newsContext: newsContext,
    lawTrackContext: lawTrackContext, assemblyContext: assemblyContext, lawTopics: await lawTopicsP,
    // 회귀 하네스용 단계별 재료 — 프롬프트 조립에는 쓰지 않는다
    ragChunks: ragChunks, lawExtra: lawExtra, addedIds: _advAddedIds, citingIds: _advCitingIds, kbRows: kbRows,
    spillChunks: spillChunks, addOns: addOns, pendingNew: pendingNew, yak: yak, topic: topic, topicSel: topicSel,
    plan: plan, branch: branchChunks, scout: scout,
    searchMeta: lastAdvSearchMeta
  };
}

// 지시문 「보유 지식 베이스」 절의 현행 법률 목록 재료(#332) — 법령 감시 표의 법률 행 + 그중 검색에서 숨긴 현행 문서(첫 조각이
// is_approved=false). 글은 rag_core.js fillKbLawList, 여기는 조회만(rag.ts fetchKbLawLists와 같은 조건). 숨긴 문서 조회는 status 색인을
// 훑어 0.2초쯤 걸리므로 페이지당 한 번 받아 둔다. 실패하면 null(목록 대신 안내 한 줄)이고 다음 자문에서 다시 받는다.
var _kbLawListsP = null;
function fetchKbLawLists() {
  if (!sb) return Promise.resolve(null);
  if (!_kbLawListsP) {
    _kbLawListsP = Promise.all([
      sb.from('law_watch').select('doc_name').like('doc_name', '%(법률)%').limit(1000),
      sb.from('document_chunks').select('doc_name').eq('status', 'current').eq('is_approved', false).eq('chunk_index', 0).like('doc_name', '%(법률)%').limit(1000)
    ]).then(function (r) {
      if (r[0].error || r[1].error) throw new Error((r[0].error || r[1].error).message);
      return { watch: (r[0].data || []).map(function (x) { return x.doc_name; }), hidden: (r[1].data || []).map(function (x) { return x.doc_name; }) };
    }).catch(function () { _kbLawListsP = null; return null; });
  }
  return _kbLawListsP;
}

// ── Claude SSE 스트림 읽기 도우미(2026-11-04, 히스토리 리포트 설계 §2·발견 19) ──
// callClaude의 루프를 그대로 옮긴 것 — 자문과 히스토리 리포트가 같은 루프를 쓴다(복제하면 #205·#282 같은 수정을 따로 받게 된다).
// h.onDelta(지금까지의 글) · h.onCitation(인용 1건 — 웹검색 citation 원본: url·title·cited_text) · h.onEvent(이벤트, 선택).
// 돌려줌 {aiText, stopReason, sawStop, streamCut, error}: 오류가 나면 error에 원래 예외, streamCut에 사유(받은 부분은 aiText에 남는다).
// 무수신 STREAM_IDLE_MS·끝 신호 없음 판정·text 블록 사이 빈 줄 규칙(#282)은 종전과 같다. rag.ts의 텔레그램 루프와 같은 규칙.
async function readClaudeStream(res, h) {
  h = h || {};
  var st = { aiText: '', stopReason: null, sawStop: false, streamCut: null, error: null };
  var aiText = '';            // 받은 글(끝에 st.aiText로) — 이름은 test_smoke TestAdvisoryStreamBlockJoin이 찾는 꼴 그대로
  var afterNonText = false;   // 마지막 text 블록 뒤에 text 아닌 블록이 시작됐나 — 그때만 다음 text 블록 앞에 빈 줄(#282)
  var reader = null;
  var idleTimer = null;
  function cite(c) { if (typeof h.onCitation === 'function') { try { h.onCitation(c); } catch(e) { /* 인용 수집 실패는 무시(fail-open) */ } } }
  try {
    reader = res.body.getReader();
    const decoder = new TextDecoder('utf-8');
    var buf = '';
    while (true) {
      // 무수신 감시(#205): 토큰·ping이 STREAM_IDLE_MS 동안 하나도 안 오면 연결이 죽은 것으로 보고 끊는다.
      // 전체 소요 시간과 무관 — 글자가 계속 오는 2~5분 답변은 매 조각마다 타이머가 되돌아간다.
      const chunk = await Promise.race([
        reader.read(),
        new Promise(function(_, rej) { idleTimer = setTimeout(function() { rej(new Error('IDLE_TIMEOUT')); }, STREAM_IDLE_MS); })
      ]);
      clearTimeout(idleTimer);
      if (chunk.done) break;
      buf += decoder.decode(chunk.value, { stream: true });
      var events = buf.split(/\r?\n\r?\n/);
      buf = events.pop();   // 마지막 미완성 조각은 다음 청크와 합침
      for (var ei = 0; ei < events.length; ei++) {
        var lines = events[ei].split(/\r?\n/);
        for (var li = 0; li < lines.length; li++) {
          var line = lines[li];
          if (line.indexOf('data:') !== 0) continue;
          var payload = line.slice(5).trim();
          if (!payload || payload === '[DONE]') continue;
          var evt;
          try { evt = JSON.parse(payload); } catch(e) { continue; }
          if (typeof h.onEvent === 'function') { try { h.onEvent(evt); } catch(e) { /* 부가 기록 실패는 무시 */ } }
          if (evt.type === 'content_block_delta' && evt.delta) {
            if (evt.delta.type === 'text_delta' && evt.delta.text) {
              aiText += evt.delta.text;
              if (typeof h.onDelta === 'function') h.onDelta(aiText);
            } else if (evt.delta.type === 'citations_delta' && evt.delta.citation) {
              cite(evt.delta.citation);
            }
          } else if (evt.type === 'content_block_start' && evt.content_block) {
            (evt.content_block.citations || []).forEach(cite);
            // 웹검색 전 서술("먼저 조문을 검색하겠습니다.")과 검색 후 본문이 다른 text 블록으로 오는데 이어 붙이면
            // "…검색하겠습니다.# 분석:"처럼 붙는다(11:20 실측) — 앞 text 블록 뒤에 비본문 블록(웹검색 호출·결과·추론)이 끼었을 때만
            // 빈 줄을 넣는다. 웹검색 도구가 있으면 옮겨 적은 인용 구간이 citations:[] 달린 별도 text 블록으로 와서, 연속 text 블록
            // 사이에 넣으면 「…받아야 한다 ⏎⏎ . 다만」처럼 문장 한가운데가 끊긴다(#282). rag.ts와 동일 유지
            if (evt.content_block.type === 'text') {
              if (afterNonText && aiText && !/\n\s*$/.test(aiText)) aiText += '\n\n';
              afterNonText = false;
            } else afterNonText = true;
          } else if (evt.type === 'message_delta' && evt.delta && evt.delta.stop_reason) {
            st.stopReason = evt.delta.stop_reason;
          } else if (evt.type === 'message_stop') {
            st.sawStop = true;
          } else if (evt.type === 'error') {
            throw new Error((evt.error && evt.error.message) || '스트리밍 오류');
          }
        }
      }
    }
  } catch(streamErr) {
    clearTimeout(idleTimer);
    try { if (reader) reader.cancel(); } catch(e) { /* 이미 닫힘 */ }
    st.error = streamErr;
    st.streamCut = (streamErr && streamErr.message === 'IDLE_TIMEOUT')
      ? '서버에서 ' + Math.round(STREAM_IDLE_MS / 1000) + '초 동안 아무 응답이 없어 수신을 중단'
      : '수신 중 연결이 끊김 (' + String((streamErr && streamErr.message) || streamErr).slice(0, 80) + ')';
  }
  if (!st.streamCut && !st.sawStop && !st.stopReason) st.streamCut = '끝 신호 없이 수신이 멈춤(잘렸을 수 있음)';
  st.aiText = aiText;
  return st;
}

async function callClaude(userText, onDelta, onStage) {
  window._advAnnexFill = null;   // 못 찾은 별표 채우기(2026-12-16) — 이 답에서 바꿔 끼웠을 때만 아래에서 채운다(앞 질문의 값이 남지 않게 맨 처음에)
  if (!aiReady()) throw new Error(aiGateMsg());
  // 진행 단계 알림(2026-11-09) — 화면 전용 선택 콜백. 없거나 터져도 자문은 그대로 간다(loadingStage 참고)
  const stage = function(s) { try { if (typeof onStage === 'function') onStage(s); } catch(e) { /* 표시 실패는 무시 */ } };
  stage('search');
  const kbLawsP = fetchKbLawLists();   // 검색과 겹치게 지금 띄운다(#332)
  const ctx = await buildAdvisoryContext(userText);
  const webSearchGuide = '\n\n---\n\n[웹 검색 도구 사용 지침]\n해외 규제·제도 비교, 최신 정책 동향 등 위 참조 자료(법령 RAG·추가 지식·뉴스)에 없는 사실 정보가 필요하면 web_search 도구로 확인 후 답변하세요. 특히 "한국 고유", "유일한", "주요국 중 한국만" 등 국가 간 비교 단정 표현은 검색으로 확인하기 전에는 사용하지 마세요. 국내 법령 해석은 RAG 원문을 최우선으로 하고 웹 검색은 보조로만 사용하세요.\n국내 최신 동향(속도·요금·투자·품질평가 수치, 사업 추진 단계 등)은 위 [질문 관련 최신 기사]·[최근 수집 뉴스 동향]을 최우선 근거로 삼고, 웹 검색 결과가 수집 뉴스와 상충하면(수치가 다르거나 시점이 더 과거이면) 수집 뉴스를 따르세요.';
  // 법령 관계도 자동 축적: 답변 말미에 기계용 <lawmap> 블록을 덧붙이게 함 (별도 API 호출 없음 — 출력 몇 줄 추가뿐)
  const lawTopics = ctx.lawTopics;
  const lawmapGuide = '\n\n---\n\n[법령 관계도 블록 지침]\n' +
    '이번 질문이 법령·고시·규제 근거가 있는 정책/법령 질문이면, 답변 본문을 모두 마친 뒤 맨 마지막 줄에 아래 형식의 블록을 정확히 한 줄로 출력하세요 (블록 앞뒤에 설명·마크다운 금지):\n' +
    '<lawmap>{"topic":"주제명(2~12자)","description":"주제 한줄 설명","relations":[{"law":"법령·고시명","type":"law|decree|rules|notice|etc","relation":"관계 한줄","basis":"제N조","law_desc":"법령 한줄 설명"}]}</lawmap>\n' +
    '- relations에는 이번 답변에서 실제 근거로 사용한 법령·고시만 포함 (최대 8개). law는 정식 명칭(예: "전파법", "전기통신사업법 시행령").\n' +
    '- basis는 답변에서 실제 인용한 조문 번호("제N조"·"제N조의M")만. 조문을 특정할 수 없으면 그 법령은 빼세요(저장 전 원문 대조에서 없는 조문은 버려짐). relation은 "관련" 같은 일반어 대신 그 조문이 무엇을 정하는지 한 줄.\n' +
    '- 기존 주제명 목록에 같은 의미의 주제가 있으면 새 이름을 만들지 말고 그 이름을 그대로 재사용: ' + (lawTopics.length ? lawTopics.join(', ') : '(아직 없음)') + '\n' +
    '- 보고서 작성 요청, 문서 요약, 잡담, 법령 근거가 등장하지 않는 질문이면 이 블록을 출력하지 마세요.';
  // ── 프롬프트 캐싱(Anthropic prompt caching): 텍스트는 기존 연결 순서 그대로, 캐시 표시만 추가 ──
  // 고정부(SYSTEM_PROMPT + webSearchGuide — 둘 다 정적 문자열)를 별도 블록으로 분리해
  // cache_control:{type:'ephemeral'}를 붙인다. tools→system 순으로 렌더되므로 이 브레이크포인트가
  // web_search 도구 정의 + 고정 지침을 함께 캐시한다(후속 질문 입력비용 ~90% 절감).
  // 가변부(lawmapGuide는 lawTopics 목록이 변함 + RAG·뉴스 등 질문마다 다른 컨텍스트)는
  // 캐시 블록 '뒤'에 둬야 적중한다 — 가변 요소를 고정부 앞·중간에 끼우지 말 것.
  // 보유 지식 베이스 절의 현행 법률 목록(#332)은 고정부 안 — 법률이 늘거나 숨겨질 때만 바뀐다. 조회 실패는 search_meta에 한 줄(목록 대신 안내 글)
  const kbLaws = await kbLawsP;
  if (!kbLaws && lastAdvSearchMeta) lastAdvSearchMeta.push({ fn: 'kb_law_list', ms: 0, rows: 0, error: 'law_watch·숨김 문서 조회 실패' });
  const systemStable   = RagCore.fillKbLawList(SYSTEM_PROMPT, kbLaws && kbLaws.watch, kbLaws && kbLaws.hidden) + webSearchGuide;
  // 위임·같은 고시 구역(#283)은 조문 정밀검색 바로 뒤, 관련 법령 체계(#329)는 그 바로 뒤·역참조 앞 — rag.ts와 같은 자리
  // 시행 전 제정 법령(#311)은 시행예정 개정본 바로 뒤, 사업자 이용약관(#312-보론2)은 그 바로 뒤 — rag.ts와 같은 자리
  // 오늘 날짜(#321, 2026-10-19): 모델은 학습 시점을 오늘로 알아 「2025년 10월 현재」처럼 묵은 시점을 썼다(지시문의 시제 검증 규칙이
  // 「오늘 날짜」를 전제하는데 어디에도 넣지 않았음). 가변부 맨 앞 — 고정부(systemStable)에 넣으면 날마다 캐시가 깨진다. rag.ts와 같은 문장.
  const todayLine = '\n\n[오늘 날짜: ' + new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10) + ' (KST)] 「현재」·「최근」·「예정」·「N년 N월 현재」 같은 시점 서술과 지시문의 「오늘 날짜」는 이 날짜를 기준으로 합니다.';
  // 정찰 구역(#339)은 덧붙이기 바로 뒤, 체크리스트(#339 2-③)는 가변부 맨 끝 — 꺼 두면 둘 다 ''(rag.ts와 같은 자리)
  const systemVariable = todayLine + lawmapGuide + ctx.ragContext + ctx.lawArticleContext + ctx.addonContext + ctx.scoutContext + ctx.topicContext + ctx.citingContext + ctx.annexContext + ctx.pendingContext + ctx.pendingNewContext + ctx.yakContext + ctx.kbContext + ctx.customContext + ctx.newsContext + ctx.lawTrackContext + ctx.assemblyContext + ctx.checklistContext;
  const systemWithRag = [
    { type: 'text', text: systemStable, cache_control: { type: 'ephemeral' } },
    { type: 'text', text: systemVariable }
  ];

  chatHistory.push({ role: 'user', content: userText });
  const _hist = trimAdvHistory(chatHistory);
  window._advHistDropped = _hist.dropped;

  stage('answer');
  // 요청 본문은 못 찾은 별표 채우기(아래, 2026-12-16)의 두 번째 답이 system만 바꿔 다시 쓴다 — 모델·노력·한도·도구를 한 곳에서
  const advReq = {
      // 답 모델 Sonnet 5 → Opus 5.5(#340, 2026-11-09, 운영자 결정 (나)) — 텔레그램 rag.ts callSonnet과 같은 모델·노력.
      // 품질 A/B는 텔레그램 경로만 쟀다(결과_339_261108.md §7 P0o: 지금 운영보다 92 % 나음) — 같은 검색·같은 지시문이라 다시 재지 않음(운영자 결정).
      // Opus 5.5는 추론을 끌 수 없고(disabled 400) 노력 기본값이 medium — 측정한 꼴대로 적어 둔다. claude-proxy ALLOWED_MODELS를 먼저 배포할 것.
      // 되돌리기 = model 'claude-sonnet-5' + output_config 줄 삭제(Sonnet 5 기본 노력 high) + index.html app.js 버스터.
      model: 'claude-opus-5-5',
      output_config: { effort: 'medium' },
      // max_tokens는 추론+본문 합계(#281) — Sonnet 5 때 정한 24000이 텔레그램(16,000, #340)보다 넉넉해 그대로
      max_tokens: 24000,
      // ★ 스트리밍 필수: 웹검색+긴 답변은 응답이 2분 이상 걸려, 비스트리밍 시
      //   ~120초 idle 구간에 브라우저·사내망 프록시가 연결을 끊어 "Failed to fetch"가 났음.
      //   토큰을 실시간 수신하면 연결이 idle가 아니게 되어 끊김이 사라짐. (stream 제거 금지)
      stream: true,
      system: systemWithRag,
      tools: [{ type: 'web_search_20250305', name: 'web_search', max_uses: 3 }],
      messages: _hist.messages   // 직전 3턴·24,000자 이내만(B-8, #209)
  };
  const res = await claudeFetch({
    method: 'POST',
    site: 'advisory',
    body: JSON.stringify(advReq)
  });

  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    chatHistory.pop();
    throw new Error(err.error?.message || 'API 오류 (HTTP ' + res.status + ')');
  }

  // ── SSE 스트림 파싱: text_delta 누적 + 웹검색 인용(citations_delta) 수집 ──
  // 루프 본체는 readClaudeStream(히스토리 리포트와 공유, 2026-11-04 — 설계 §2 발견 19). 인용 수집 클로저(addCitation)·
  // 화면 갱신(onDelta, <lawmap> 자르기)은 여기 그대로 두고 콜백으로 넘긴다 — 동작은 종전과 같다(P7 녹음 SSE 고정물 시험).
  var aiText = '';
  var cited = [];
  var seenUrl = new Set();
  var stopReason = null;
  var streamCut = null;       // 절단 사유(연결 끊김·무수신) — 받은 부분은 버리지 않고 이 사유를 답변 끝에 붙인다
  // 인용 수집은 부가 정보 — 여기서 터져도 답변 표시는 살아야 하므로 통째로 삼킨다(fail-open)
  function addCitation(c) {
    try {
      if (!c || !c.url || seenUrl.has(c.url)) return;
      seenUrl.add(c.url);
      cited.push({ url: String(c.url), title: String(c.title || c.url) });
    } catch(e) { /* 인용 1건 실패는 무시 */ }
  }

  var st = await readClaudeStream(res, {
    onDelta: function(t) {
      if (typeof onDelta === 'function') {
        // <lawmap> 블록은 기계용 — 스트리밍 중 화면에 노출되지 않게 잘라서 전달
        var lmCut = t.indexOf('<lawmap');
        onDelta(lmCut === -1 ? t : t.slice(0, lmCut));
      }
    },
    onCitation: addCitation
  });
  aiText = st.aiText;
  stopReason = st.stopReason;
  if (st.error) {
    // #205(B-7): 받은 부분이 있으면 버리지 않는다 — 종전엔 오류만 띄우고 절반쯤 온 답도 사라졌다.
    // 사유를 답변 끝에 적고(아래) 정상 후처리(관계도·인용 검증·기록)로 넘긴다. 받은 게 없으면 종전대로 실패.
    if (!aiText.trim()) { chatHistory.pop(); throw st.error; }
    console.warn('스트림 절단 — 받은 부분 보존:', st.streamCut);
  }
  streamCut = st.streamCut;

  // <lawmap> 블록 추출·제거 (관계도 자동 축적 — 화면·히스토리에는 블록 없이 저장)
  lastLawmapData = null;
  var lmMatch = aiText.match(/<lawmap>\s*([\s\S]*?)\s*<\/lawmap>/);
  if (lmMatch) {
    try { lastLawmapData = JSON.parse(lmMatch[1]); } catch(e) { console.warn('lawmap 블록 파싱 실패(무시):', e); }
  }
  // 닫는 태그가 잘린 미완성 블록까지 포함해 화면 텍스트에서 제거
  aiText = aiText.replace(/<lawmap>[\s\S]*?<\/lawmap>/g, '').replace(/<lawmap>[\s\S]*$/, '').replace(/\s+$/, '');

  // ── 못 찾은 별표 채우기(2026-12-16, 켬 — 규칙은 rag_core.js ANNEX_FILL_OPTS, rag.ts answerAdvisory와 같은 자리) ──
  // 초안이 「별표 N … 검색 자료에 없음」이라고 적었는데 그 별표가 KB에서 하나로 정해지면, 그 별표 전부를 가변부 끝에 붙여 같은 지시문·같은 대화로 답을
  // 한 번 더 쓴다(초안은 모델에 주지 않는다). 그동안 초안은 화면에 그대로 두고 아래에 진행 줄을 붙인다 → 다 되면 본문을 새 답으로 바꾸고, 초안은 답 아래
  // 「처음 쓴 답 보기」로 접는다(sendChat). 원문 대조는 아래에서 마지막 답에 한 번. 초안이 잘렸거나 두 번째 답이 실패·잘림·짧은 답이면 초안 그대로(fail-open).
  // 두 번째 호출도 자문 한도를 1회 쓴다(claude-proxy가 모델 이름으로 센다) — 한도가 다 찼으면 429로 실패 → 초안. search_meta 행 fn 'annex_fill'(결과 outcome).
  if (RagCore.ANNEX_FILL_OPTS && RagCore.ANNEX_FILL_OPTS.on && !streamCut && stopReason !== 'max_tokens' && aiText) {
    try {
      var fill = await RagCore.fetchAnnexFill(aiText, {
        loaded: (ctx.lawExtra || []).concat(ctx.ragChunks || [], ctx.spillChunks || [], (ctx.addOns && ctx.addOns.chunks) || [], ctx.branch || [],
          (ctx.scout && ctx.scout.chunks) || [], (ctx.pendingNew && ctx.pendingNew.chunks) || []),
        prompt: systemStable + systemVariable
      }, { noRows: fetchAnnexNoRows, rows: function(d, no) { return fetchAnnexRows(d, no); },
           keyRows: fetchArticleKeyRows, artRows: fetchArticleChunks });   // 조문 채우기·마저 싣기(#354, 2단계)
      if (fill.meta && lastAdvSearchMeta) lastAdvSearchMeta.push(fill.meta);
      if (fill.items.length) {
        var draftText = aiText, fillT0 = performance.now(), fillOut = 'fail';
        var fillBanner = '\n\n' + RagCore.annexFillBanner(fill.shown || fill.labels, fill.kind);   // 「못 찾은 조문·별표(…)」(#354 — 별표뿐이면 종전 글귀)
        if (typeof onDelta === 'function') onDelta(draftText + fillBanner);
        try {
          var res2 = await claudeFetch({ method: 'POST', site: 'advisory_fill', body: JSON.stringify(Object.assign({}, advReq, {
            system: [systemWithRag[0], { type: 'text', text: systemVariable + fill.text + (fill.keep || '') }]   // 고정부(캐시) 그대로, 가변부 끝에 별표 구역 + 처음 답 원고(#354 keepDraft — 끄면 '')
          })) });
          if (!res2.ok) fillOut = 'fail:' + res2.status;
          else {
            var cited2 = [], seen2 = new Set();
            var st2 = await readClaudeStream(res2, {
              // 다시 쓰는 답은 다 될 때까지 보이지 않는다 — 진행 줄 끝에 받은 글자 수만
              onDelta: function(t) { if (typeof onDelta === 'function') onDelta(draftText + fillBanner + ' ' + t.length.toLocaleString() + '자'); },
              onCitation: function(c) { try { if (c && c.url && !seen2.has(c.url)) { seen2.add(c.url); cited2.push({ url: String(c.url), title: String(c.title || c.url) }); } } catch(e) { /* 무시 */ } }
            });
            var t2 = String(st2.aiText || '');
            var lm2 = t2.match(/<lawmap>\s*([\s\S]*?)\s*<\/lawmap>/);
            t2 = t2.replace(/<lawmap>[\s\S]*?<\/lawmap>/g, '').replace(/<lawmap>[\s\S]*$/, '').replace(/\s+$/, '');
            if (st2.error || st2.streamCut || st2.stopReason === 'max_tokens') fillOut = 'ans_cut';
            else if (t2.length < RagCore.ANNEX_FILL_OPTS.minAnswer) fillOut = 'short';
            else {
              fillOut = 'swap';
              aiText = t2;
              cited = cited2;   // 웹 출처도 마지막 답의 것
              if (lm2) { try { lastLawmapData = JSON.parse(lm2[1]); } catch(e) { /* 초안의 관계도 블록 유지 */ } }
              // 인용 대조 재료 — 별표 조각 id는 맨 뒤(넘치면 verify-citations 상한 VERIFY_IDS_MAX에서 잘린다 — 그 수를 ids_cut에), 별표 이름은 대조 목록·배지에
              fill.ids.forEach(function(id) { if (lastAdvChunkIds.indexOf(id) === -1) lastAdvChunkIds.push(id); });
              fill.labels.forEach(function(s) {
                if (lastAnnexSources.indexOf(s) === -1) lastAnnexSources.push(s);
                if (lastRagSources.indexOf(ANNEX_SRC_PREFIX + s) === -1) lastRagSources.push(ANNEX_SRC_PREFIX + s);
              });
              (fill.artDocs || []).forEach(function(d) { if (lastRagSources.indexOf(d) === -1) lastRagSources.push(d); });   // 채운 조문의 문서(#354)
              if (lastAdvChunkIds.length > VERIFY_IDS_MAX) fill.meta.ids_cut = lastAdvChunkIds.length - VERIFY_IDS_MAX;
              if (fill.meta.v2) fill.meta.loss = RagCore.annexFillLoss(draftText, aiText);   // 처음 답의 숫자·조문 가운데 새 답에 없는 수(#354 — 건수만)
              window._advAnnexFill = { draft: draftText, labels: (fill.shown || fill.labels).slice(), kind: fill.kind || '별표' };
            }
          }
        } catch(e2) { fillOut = 'fail'; console.warn('별표 채우기 두 번째 답 실패(초안 그대로):', e2); }
        fill.meta.outcome = fillOut === 'swap' ? 'swap' : 'draft:' + fillOut;
        fill.meta.ms2 = Math.round(performance.now() - fillT0);
        fill.meta.draftChars = draftText.length;
        if (fillOut === 'swap') fill.meta.ansChars = aiText.length;
        else if (typeof onDelta === 'function') onDelta(draftText);   // 진행 줄 거두기
      }
    } catch(e) { console.warn('별표 채우기 실패(초안 그대로):', e); }
  }

  // [원문 확인됨] 검증(#155-2·3안) — 표시가 붙은 인용의 원문이 실제로 근거 청크에 있었는지 서버가 대조하고,
  // 있었으면 판정기가 원문과 설명의 일치를 판정한다. 확인 못 한 것은 모두 회색 「원문 미확인 — 이유」(#292, 종전 #176 세 상태).
  // 표시가 없는 답변은 verifyCitationsRemote가 그냥 null을 돌려준다. 실패해도 답변은 그대로(fail-open).
  window._advCiteVerdicts = null;
  window._advCiteFailed = null;
  if (/\[원문\s*확인됨[^\]]*\]/.test(aiText) || (lastAdvChunkIds && lastAdvChunkIds.length && aiText.length > 200)) {
    if (typeof onDelta === 'function') onDelta(aiText + '\n\n⏳ 인용 조문을 원문과 대조하는 중…');
    try {
      var vr = await verifyCitationsRemote(aiText, lastAdvChunkIds, lastAnnexSources);
      if (vr && typeof vr.answer === 'string' && vr.answer) {
        aiText = vr.answer;
        window._advCiteVerdicts = vr.verdicts || [];
        window._advCitedDocs = vr.citedDocs || [];   // 참조 문서 배지를 인용 문서 우선으로(#176)
        if (vr.changed) console.warn('인용 대조: 표시 ' + vr.changed + '건 교체', vr.verdicts);
      }
    } catch(e) {
      // 종전에는 console.warn 만 남겨, 검증이 돌지 않은 답변과 돈 답변이 화면에서 똑같았다(#169-보론5).
      // 한도 초과(429)·Edge 예외가 모두 여기로 온다 — 그 사실을 답변 아래에 적는다.
      window._advCiteFailed = String((e && e.message) || e).slice(0, 80);
      console.warn('인용 검증 실패(답변은 그대로):', e);
    }
  }

  chatHistory.push({ role: 'assistant', content: aiText });
  // 웹 출처는 본문에 붙이지 않고 lastWebSources로 넘겨 화면에서 🌐 배지로 따로 보여준다.
  // 저장 형식은 '[웹] 제목 (url)' — chat_logs.sources의 접두사 관례(splitSources)와 동일.
  try {
    lastWebSources = cited.slice(0, 5).map(function(c) {
      return WEB_SRC_PREFIX + c.title.replace(/[\r\n]+/g, ' ') + ' (' + c.url + ')';
    });
  } catch(e) { lastWebSources = []; console.warn('웹 출처 정리 실패(답변은 정상):', e); }
  // 길이 제한으로 잘린 경우 안내 (히스토리에는 원문만 저장 → "계속" 입력 시 이어서 생성)
  if (stopReason === 'max_tokens') {
    aiText += '\n\n---\n\n> ⚠️ 답변이 길이 제한으로 잘렸습니다. **"계속"**이라고 입력하면 이어서 답변합니다.';
  }
  // 절단 표시(#205, B-7) — 기록(chat_logs.answer)에도 함께 남아 잘린 답이 정상으로 집계되지 않는다
  if (streamCut) {
    aiText += '\n\n---\n\n> ⚠️ 답변이 도중에 끊겼습니다 — ' + streamCut + '. 위 내용은 받은 부분까지이며, 같은 질문을 다시 하면 처음부터 답합니다.';
  }
  return aiText;
}

// ════════════════════════════════════════════
//  Chat UI
// ════════════════════════════════════════════
function renderMd(text) {
  const esc = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const inline = s => esc(s)
    .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>')
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    .replace(/`(.+?)`/g, '<code>$1</code>')
    // 인용 꼬리표(#155): 확인됨=초록 / 미확인=회색 / 학습 데이터=보라. 글자는 그대로, 색만.
    // 표시 두 상태(#292, 종전 세 상태 #176): 원문 확인됨(초록) / 원문 미확인 — 이유(회색 — 직접 확인). 주황은 쓰지 않는다 —
    // 저장된 옛 답변의 「원문 없음」·「원문과 다름」·옛 문구도 회색으로 그린다(글자는 그대로).
    .replace(/\[(원문 확인됨[^\]]*)\]/g, '<span class="cite cite-ok">[$1]</span>')
    .replace(/\[(원문 미확인[^\]]*)\]/g, '<span class="cite cite-miss">[$1]</span>')
    .replace(/\[(원문 없음[^\]]*)\]/g, '<span class="cite cite-miss">[$1]</span>')
    .replace(/\[(원문과 다름[^\]]*)\]/g, '<span class="cite cite-miss">[$1]</span>')
    .replace(/\[(원문 확인 안 됨[^\]]*)\]/g, '<span class="cite cite-miss">[$1]</span>')
    .replace(/\[(⚠️ 원문 미확인[^\]]*)\]/g, '<span class="cite cite-miss">[$1]</span>')
    .replace(/\[(⚠️ 원문과 다르게 설명됨[^\]]*)\]/g, '<span class="cite cite-miss">[$1]</span>')
    .replace(/\[(학습 데이터 기반[^\]]*|요약 문서 기반[^\]]*|근거 조문 미확인[^\]]*)\]/g, '<span class="cite cite-learn">[$1]</span>');   // 요약 문서 기반: 프롬프트 3-⑧(#257)
  const splitRow = r => r.trim().replace(/^\||\|$/g, '').split('|').map(c => c.trim());

  const lines = text.split('\n');
  let html = '', para = [], i = 0;
  const flush = () => {
    if (para.length) { html += '<p>' + para.map(inline).join('<br>') + '</p>'; para = []; }
  };

  while (i < lines.length) {
    const t = lines[i].trim();

    // 펜스 코드블록 (``` 또는 ~~~) — 내부는 마크다운 해석 없이 원문 보존(박스 다이어그램 정렬 유지)
    const fence = t.match(/^(```|~~~)/);
    if (fence) {
      flush();
      i++;
      let code = '';
      while (i < lines.length && !lines[i].trim().startsWith(fence[1])) {
        code += esc(lines[i]) + '\n';
        i++;
      }
      i++; // 닫는 펜스 줄 건너뛰기
      html += '<pre><code>' + code.replace(/\n$/, '') + '</code></pre>';
      continue;
    }

    // 표: |헤더| 다음 줄이 |---|---| 구분선
    if (t.startsWith('|') && i + 1 < lines.length && /^\|?[\s:|-]+\|?$/.test(lines[i + 1].trim()) && lines[i + 1].includes('-')) {
      flush();
      let head = splitRow(t);
      i += 2;
      const rows = [];
      while (i < lines.length && lines[i].trim().startsWith('|')) {
        rows.push(splitRow(lines[i]));
        i++;
      }
      // 웹에서 긁어온 표는 원본의 rowspan이 풀리면서 ①어느 행에서도 안 쓰는 빈 열과
      // ②내용이 첫 칸에만 들어간 '이어지는 행'을 남긴다(중앙전파관리소 등록요건 표).
      // 빈 열을 그대로 두면 표가 가로로 짓눌리고, 이어지는 행은 내용이 엉뚱한 열
      // 머리글(예: '구분') 아래로 들어가 규정을 잘못 읽게 만든다. (배경역사 #42)
      const used = head.map(function(h, c) {
        return (h || '').trim() !== '' || rows.some(function(r) { return (r[c] || '').trim() !== ''; });
      });
      const keep = head.map(function(_, c) { return c; }).filter(function(c) { return used[c]; });
      head = keep.map(function(c) { return head[c]; });
      let body = '';
      rows.forEach(function(r) {
        const cells = keep.map(function(c) { return (r[c] || '').trim(); });
        // 첫 칸에만 내용이 있는 행 = 앞 행에서 이어지는 내용. 열을 배정하지 않고
        // 통칸으로 깔아, 없는 열 구분을 지어내지 않는다.
        if (head.length > 1 && cells[0] && cells.slice(1).every(function(x) { return !x; })) {
          body += '<tr><td colspan="' + head.length + '" class="md-cont">' + inline(cells[0]) + '</td></tr>';
          return;
        }
        body += '<tr>' + cells.map(function(x) { return '<td>' + inline(x) + '</td>'; }).join('') + '</tr>';
      });
      html += '<div class="md-table-wrap"><table><thead><tr>' +
        head.map(h => '<th>' + inline(h) + '</th>').join('') +
        '</tr></thead><tbody>' + body + '</tbody></table></div>';
      continue;
    }

    // 제목 (# ~ ####)
    const h = t.match(/^(#{1,4})\s+(.*)/);
    if (h) {
      flush();
      const lv = Math.min(h[1].length + 2, 6);
      html += `<h${lv}>${inline(h[2])}</h${lv}>`;
      i++; continue;
    }

    // 구분선
    if (/^(-{3,}|\*{3,})$/.test(t)) { flush(); html += '<hr>'; i++; continue; }

    // 글머리 목록
    if (/^[-*]\s+/.test(t)) {
      flush();
      let items = '';
      while (i < lines.length && /^[-*]\s+/.test(lines[i].trim())) {
        items += '<li>' + inline(lines[i].trim().replace(/^[-*]\s+/, '')) + '</li>';
        i++;
      }
      html += '<ul>' + items + '</ul>';
      continue;
    }

    // 번호 목록
    if (/^\d+[.)]\s+/.test(t)) {
      flush();
      const start = parseInt(t, 10);
      let items = '';
      while (i < lines.length && /^\d+[.)]\s+/.test(lines[i].trim())) {
        items += '<li>' + inline(lines[i].trim().replace(/^\d+[.)]\s+/, '')) + '</li>';
        i++;
      }
      html += `<ol start="${start}">` + items + '</ol>';
      continue;
    }

    if (t === '') { flush(); i++; continue; }

    para.push(lines[i]);
    i++;
  }
  flush();
  return html;
}

// ── 자문 답 맨 위 「핵심 요약」 상자 (2026-12-10, 화면 전용 — 답 글·저장·마크다운 내보내기는 그대로) ──
// 쓰는 곳: 끝난 답 말풍선 · 자문 이력 상세 · Word/PDF 내보내기. 흘러나오는 중간 글에는 쓰지 않는다 — 다음 소제목이 오기 전에는
// 구역의 끝을 몰라 상자가 생겼다 사라진다. renderMd 안에 넣지 말 것(지식 베이스 문서·인물 요약도 그 함수로 그린다).
// 규칙: 앞쪽 소제목 3개(제목 태그 또는 굵은 글씨뿐인 문단 — 굵은 문단이 가장 아래 급) 안에서 글자가 「핵심 요약」인 것을 찾아,
// 다음 같은 급 이상 소제목이나 가로줄 앞까지 감싼다. 가로줄에서 끊는 까닭: 답이 도중에 끊기면 맨 끝에 가로줄 + ⚠️ 안내가 붙는다(callClaude).
// 못 찾음·빈 구역·글자 2,000자 초과·블록으로 안 나뉨이면 받은 HTML을 그대로 돌려준다. 시험: node tests/adv_key_box.test.js
const ADV_KEY_MAX = 2000;
const ADV_KEY_HEADS = 3;
const ADV_KEY_BLOCK_RE = /^(?:<hr>|<(h[3-6]|p|pre|ul|ol)(?: start="\d+")?>[\s\S]*?<\/\1>|<div class="md-table-wrap">[\s\S]*?<\/div>)/;   // renderMd가 만드는 맨 바깥 블록
const ADV_KEY_BOLD_RE = /^<p>(?:\s*<strong>(?:(?!<\/?strong>)[\s\S])*<\/strong>)+\s*<\/p>$/;
const ADV_KEY_TITLE_RE = /^(?:(?:\d+|[IVX]+|[Ⅰ-Ⅻ])\s*[.)]\s*)?핵심\s*요약$/;
const ADV_KEY_WRAP = ['<div class="adv-key">', '</div>'];
const ADV_KEY_WRAP_WORD = ['<table class="adv-key-t"><tr><td class="adv-key">', '</td></tr></table>'];   // Word는 div 바탕을 문단마다 따로 칠해 들쭉날쭉하다 — 한 칸 표로
function advKeyText(html) {
  return html.replace(/<[^>]+>/g, '').replace(/&(?:amp|lt|gt);/g, '·').trim();
}
function advKeyBox(html, wrap) {
  const blocks = [];
  for (let rest = html; rest; ) {
    const m = rest.match(ADV_KEY_BLOCK_RE);
    if (!m) return html;
    blocks.push(m[0]);
    rest = rest.slice(m[0].length);
  }
  const level = b => {   // 소제목 급(작을수록 높음) — 소제목이 아니면 0
    const h = b.match(/^<h([3-6])>/);
    return h ? +h[1] : ADV_KEY_BOLD_RE.test(b) ? 7 : 0;
  };
  let at = -1;
  for (let i = 0, seen = 0; i < blocks.length && seen < ADV_KEY_HEADS; i++) {
    if (!level(blocks[i])) continue;
    seen++;
    if (ADV_KEY_TITLE_RE.test(advKeyText(blocks[i]))) { at = i; break; }
  }
  if (at < 0) return html;
  const lv = level(blocks[at]);
  let end = at + 1;
  while (end < blocks.length && blocks[end] !== '<hr>' && !(level(blocks[end]) && level(blocks[end]) <= lv)) end++;
  const body = blocks.slice(at + 1, end).join('');
  const len = advKeyText(body).length;
  if (!len || len > ADV_KEY_MAX) return html;
  return blocks.slice(0, at).join('') +
    (wrap || ADV_KEY_WRAP)[0] + blocks[at].replace(/^<(h[3-6]|p)>/, '<$1 class="adv-key-h">') + body + (wrap || ADV_KEY_WRAP)[1] +
    blocks.slice(end).join('');
}

function appendMsg(role, text) {
  const area = document.getElementById('chat-area');
  const div = document.createElement('div');
  div.className = `msg msg-${role}`;
  if (role === 'ai') {
    div.innerHTML = `<div class="msg-name">통신 정책 AI Agent</div>${renderMd(text)}`;
  } else {
    div.textContent = text;
  }
  area.appendChild(div);
  area.scrollTop = area.scrollHeight;
  return div;
}

function appendLoading() {
  const area = document.getElementById('chat-area');
  const div = document.createElement('div');
  div.className = 'msg-loading';
  div.innerHTML = '<div class="dot-anim"></div><div class="dot-anim"></div><div class="dot-anim"></div>';
  area.appendChild(div);
  area.scrollTop = area.scrollHeight;
  return div;
}

// 자문 대기 중 진행 단계 + 경과 초(2026-11-09, 운영자 요청 — 사내판 콘솔에는 있던 것). Opus 5.5(#340)는 쓰기 전에
// 생각하는 시간이 있어 점 셋만 1분 가까이 보였다. 단계는 callClaude가 알린다: search = 검색·조립(buildAdvisoryContext),
// answer = 모델 호출부터 첫 글자까지(추론·웹 검색). 스트림 파싱은 건드리지 않는다. 반환값 = 타이머 멈춤 함수, .set = 단계 바꾸기.
var ADV_STAGE_TEXT = { search: '법령·자료 찾는 중', answer: '자료를 읽고 답변 구상 중' };
function loadingStage(loader) {
  var el = document.createElement('span');
  el.className = 'loading-stage';
  el.style.cssText = 'margin-left:8px;font-size:12px;color:var(--text-secondary)';
  loader.appendChild(el);
  var t0 = Date.now(), label = ADV_STAGE_TEXT.search;
  function draw() { el.textContent = label + ' · ' + Math.floor((Date.now() - t0) / 1000) + '초'; }
  draw();
  var timer = setInterval(draw, 1000);
  function stop() { clearInterval(timer); }
  stop.set = function(s) { if (ADV_STAGE_TEXT[s]) { label = ADV_STAGE_TEXT[s]; draw(); } };
  return stop;
}

function detectCategory(t) {
  if (/주파수|할당|경매|분배|재배치/.test(t)) return '주파수';
  if (/전자파|SAR|EMC|인체|흡수율/.test(t)) return '전자파';
  if (/적합성평가|기자재|인증|시험기관/.test(t)) return '적합성평가';
  if (/ITU|WRC|IMT|6G|5G|국제/.test(t)) return 'ITU-R';
  if (/기술기준|무선설비|무선국|안테나/.test(t)) return '기술기준';
  return '일반';
}

// ════════════════════════════════════════════
//  자문 이력 (chat_logs 열람)
// ════════════════════════════════════════════
function chEsc(s) { return (s || '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;'); }
function chDate(iso) {
  var d = new Date(iso);
  var p = function(n) { return (n < 10 ? '0' : '') + n; };
  return d.getFullYear() + '-' + p(d.getMonth()+1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
}

// 열람 범위는 **RLS가 정한다** (2026-08-20, #104): 본인 / 팀장=자기 팀 / 관리자=전체.
// 텔레그램 행은 user_id가 없어 관리자에게만 보인다. 화면에서 거르는 게 아니라 DB가 안 내주므로
// 여기서 별도 필터를 두지 않는다. 조문 직조회(기계적 원문 출력)만 성격이 달라 목록에서 뺀다.
//
// 누가 물었나(#305, 2026-10-14, 운영자 요청 「사내판처럼」 — 사내 콘솔은 10-13부터 운영자가 전체 이력을 사람별로 본다):
// 팀장·관리자에게는 카드마다 질문자 칩(「이름 · 팀」 / 「텔레그램 · 이름」 / 「계정 도입 전」)을 붙이고, 목록 위에
// 「전체 / 내 것」 토글 + 사람 고르기(건수 많은 순, 「N건 중 최근 M건」)를 둔다. 이름의 출처는 둘뿐이다 — RLS가 이미
// 보여 주는 profiles(본인 / 팀장=자기 팀 / 관리자=전체)와 관리자 RPC admin_list_subscribers(텔레그램 구독자 이름).
// 새 권한·새 RPC·새 칸 없음: 팀장은 팀원 이름까지(profiles_sel_team), 관리자는 전부, 팀원은 본인 행만 보므로 칩·토글이 없다.
// chat_id·uuid는 화면·DOM에 싣지 않는다(구독자 카드와 같은 규칙) — 고르기 값은 _chPeople의 색인이고 실제 id는 JS 메모리에만 있다.
var _chScope = 'all';                       // 'all' | 'mine' — 팀장·관리자만 뜻이 있다(팀원은 늘 본인 행)
var _chWho = '';                            // 사람 고르기: '' | '<kind>:<id>' — 모달을 닫아도 남아 다시 열면 같은 사람
var _chPeople = [];                         // [{kind:'u'|'t'|'legacy', id, label, n, last}] 건수 많은 순(같으면 최근 순)
var _chNames = { users: {}, subs: {} };     // user_id → {name, team_id} / chat_id(문자열) → {name, user_id}
/** 남의 이력을 볼 수 있는 역할인가 — 관리자(전체)·팀장(자기 팀). RLS와 같은 조건이고 화면 안내용이다 */
function chCanSeeOthers() {
  return !!(currentProfile && currentProfile.approved && currentProfile.active &&
            (currentProfile.role === 'admin' || currentProfile.role === 'leader'));
}
/** 질문자 이름표 — 이름을 못 찾아도 빈 문자열이 아니라 「(이름 없음)」(칩이 사라지면 왜 없는지 알 수 없다) */
function chWhoLabel(row) {
  if (!row) return '';
  if ((row.channel || '').indexOf('telegram') === 0 || row.chat_id != null) {
    if (row.chat_id == null) return '텔레그램 · 질문자 기록 전';   // 2026-08-01~08-18 텔레그램 행은 chat_id를 적기 전이다
    var s = _chNames.subs[String(row.chat_id)];
    var acct = s && s.user_id ? _chNames.users[s.user_id] : null;
    return '텔레그램 · ' + (s && s.name ? s.name : '구독자 아님') + (acct && acct.name ? ' (' + acct.name + ')' : '');
  }
  if (row.user_id) {
    var me = !!(currentUser && row.user_id === currentUser.id);
    var p = _chNames.users[row.user_id];
    if (!p) return me ? ((currentProfile && currentProfile.name) || '나') : '(이름 없음)';
    var team = p.team_id != null ? _teamName(p.team_id) : '';
    return (p.name || '(이름 없음)') + (team ? ' · ' + team : '') + (me ? ' (나)' : '');
  }
  return '계정 도입 전';   // 2026-08-20 계정 도입(#104) 전 대시보드 기록 — user_id가 없다
}
/** 이름표 재료 — profiles(RLS 범위)·팀 목록·(관리자만) 텔레그램 구독자. 실패해도 목록은 그대로 나온다(이름만 비는 쪽이 낫다) */
async function _chLoadNames() {
  _chNames = { users: {}, subs: {} };
  if (!chCanSeeOthers()) return;
  var jobs = [
    sb.from('profiles').select('user_id,name,team_id').then(function(r) {
      if (r.error) { console.warn('자문 이력: 이름 조회 실패(목록은 그대로):', r.error.message); return; }
      (r.data || []).forEach(function(p) { _chNames.users[p.user_id] = { name: p.name || '', team_id: p.team_id }; });
    }),
    loadTeamsList()
  ];
  if (isAdminUser()) {
    jobs.push(sb.rpc('admin_list_subscribers').then(function(r) {
      if (r.error) { console.warn('자문 이력: 구독자 이름 조회 실패(목록은 그대로):', r.error.message); return; }
      (r.data || []).forEach(function(s) {
        _chNames.subs[String(s.chat_id)] = { name: s.first_name || s.username || '', user_id: s.dashboard_user_id || null };
      });
    }));
  }
  try { await Promise.all(jobs); } catch (e) { console.warn('자문 이력: 이름 조회 실패(목록은 그대로):', e); }
}
/** 가벼운 행(user_id·channel·chat_id·created_at)들로 사람별 건수·최근 시각 — 건수 많은 순, 같으면 최근 순 */
function _chBuildPeople(rows) {
  var acc = {}, order = [];
  rows.forEach(function(r) {
    var kind, id;
    if (r.chat_id != null) { kind = 't'; id = r.chat_id; }
    else if ((r.channel || '').indexOf('telegram') === 0) { kind = 'tx'; id = ''; }   // 텔레그램인데 chat_id 기록 전
    else if (r.user_id) { kind = 'u'; id = r.user_id; }
    else { kind = 'legacy'; id = ''; }
    var key = kind + ':' + id;
    if (!acc[key]) { acc[key] = { kind: kind, id: id, label: chWhoLabel(r), n: 0, last: r.created_at || '' }; order.push(key); }
    acc[key].n++;
    if ((r.created_at || '') > acc[key].last) acc[key].last = r.created_at;
  });
  _chPeople = order.map(function(k) { return acc[k]; }).sort(function(a, b) {
    return b.n - a.n || (b.last > a.last ? 1 : (a.last > b.last ? -1 : 0));
  });
}
function _chPerson() {
  if (!_chWho) return null;
  for (var i = 0; i < _chPeople.length; i++) if (_chPeople[i].kind + ':' + _chPeople[i].id === _chWho) return _chPeople[i];
  _chWho = '';   // 고른 사람이 더는 목록에 없다(이력 삭제 등) → 모두
  return null;
}
function _chApplyWho(q) {
  var p = _chPerson();
  if (!p) return q;
  if (p.kind === 'u') return q.eq('user_id', p.id);
  if (p.kind === 't') return q.eq('chat_id', p.id);
  // chat_id 없는 텔레그램 행 — eq('chat_id', null)은 「chat_id=eq.null」이 되어 bigint 오류가 난다(10-15)
  if (p.kind === 'tx') return q.is('chat_id', null).like('channel', 'telegram%');
  // 계정 도입 전 대시보드 기록 — 위 텔레그램 행(user_id·chat_id 둘 다 비어 있음)이 섞이지 않게 채널로 가른다
  return q.is('user_id', null).is('chat_id', null).or('channel.is.null,channel.not.like.telegram*');
}
function chSetScope(s) { _chScope = s === 'mine' ? 'mine' : 'all'; if (_chScope === 'mine') _chWho = ''; openChatHistory(); }
function chSetWho(v) { var p = v === '' ? null : _chPeople[Number(v)]; _chWho = p ? p.kind + ':' + p.id : ''; openChatHistory(); }
/** 목록 위 칸(팀장·관리자) — 「전체 / 내 것」 + 사람 고르기(option 값은 색인) + 건수 */
function _chBarHtml(total, shown) {
  var on = 'color:var(--accent);border-color:var(--accent);font-weight:600';
  var h = '<div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap;margin-bottom:10px;font-size:12px">' +
    '<button class="btn" style="' + (_chScope === 'all' ? on : '') + '" onclick="chSetScope(\'all\')">' + (isAdminUser() ? '전체' : '팀 전체') + '</button>' +
    '<button class="btn" style="' + (_chScope === 'mine' ? on : '') + '" onclick="chSetScope(\'mine\')">내 것</button>';
  if (_chScope === 'all') {
    var cur = _chPerson();
    h += '<select onchange="chSetWho(this.value)" title="사람을 고르면 그 사람의 자문만 보입니다" style="font-size:12px;max-width:280px">' +
      '<option value="">모든 사람 (' + _chPeople.length + '명)</option>' +
      _chPeople.map(function(p, i) {
        return '<option value="' + i + '"' + (cur === p ? ' selected' : '') + '>' + chEsc(p.label) + ' · ' + p.n + '건</option>';
      }).join('') + '</select>';
    if (shown != null)   // 조회 실패 화면에선 건수를 싣지 않는다
      h += '<span style="color:var(--text-tertiary);margin-left:auto">' + (total > shown ? total + '건 중 최근 ' + shown + '건' : shown + '건') + '</span>';
  }
  return h + '</div>';
}

async function openChatHistory() {
  var modal = document.getElementById('chat-history-modal');
  var body = document.getElementById('chat-history-body');
  modal.style.display = 'flex';
  body.innerHTML = '<div style="color:var(--text-tertiary);font-size:12px">불러오는 중...</div>';
  if (!sb) { body.innerHTML = '<div style="color:var(--text-tertiary);font-size:12px">Supabase 연결 없음</div>'; return; }
  if (!currentUser) {
    body.innerHTML = '<div style="color:var(--text-tertiary);font-size:12px">자문 이력은 로그인 후 볼 수 있습니다. 우측 상단에서 로그인해 주세요.</div>';
    return;
  }
  var others = chCanSeeOthers();
  var title = document.getElementById('chat-history-title');
  if (title) title.textContent = !others ? '자문 이력' : (isAdminUser() ? '자문 이력 — 전체(관리자)' : '자문 이력 — ' + myTeamName() + '(팀장)');
  if (!others) { _chScope = 'all'; _chWho = ''; }
  var all = others && _chScope === 'all';
  try {
    // 이름표 재료와 (전체 보기일 때) 사람별 건수용 가벼운 행을 목록과 나란히 읽는다 — 건수는 RLS가 보여 주는 행 전부(상한 2,000)
    var jobs = [_chLoadNames()];
    if (all) {
      jobs.push(sb.from('chat_logs').select('user_id, channel, chat_id, created_at')
        .neq('category', '텔레그램-조문조회').order('created_at', { ascending: false }).limit(2000));
    }
    var pre = await Promise.all(jobs);
    var total = 0;
    if (all) {
      if (pre[1].error) throw pre[1].error;
      _chBuildPeople(pre[1].data || []);
      var who = _chPerson();
      total = who ? who.n : (pre[1].data || []).length;
    }
    var q = sb.from('chat_logs')
      .select('id, question, category, created_at, user_id, channel, chat_id')
      .neq('category', '텔레그램-조문조회');
    if (others && _chScope === 'mine') q = q.eq('user_id', currentUser.id);
    else if (all) q = _chApplyWho(q);
    var resp = await q.order('created_at', { ascending: false }).limit(100);
    if (resp.error) {
      // 고른 사람이 남아 있으면 다시 열어도 같은 오류만 난다 — 고르기를 풀고 목록 위 칸을 그대로 보여 다시 고를 수 있게 한다
      var hadWho = !!_chWho;
      _chWho = '';
      body.innerHTML = (others ? _chBarHtml(0, null) : '') +
        '<div style="color:var(--text-tertiary);font-size:12px">조회 실패: ' + chEsc(resp.error.message) +
        (hadWho ? ' — 사람 고르기를 「모든 사람」으로 되돌렸습니다. 다시 골라 보세요.' : '') + '</div>';
      return;
    }
    var data = resp.data || [];
    var html = others ? _chBarHtml(total, data.length) : '';
    if (data.length === 0) {
      body.innerHTML = html + '<div style="color:var(--text-tertiary);font-size:12px">' +
        (all && _chWho ? '이 사람의 자문 이력이 없습니다.' : '저장된 자문 이력이 없습니다.') + '</div>';
      return;
    }
    body.innerHTML = html + data.map(function(item) {
      return '<div class="card" style="cursor:pointer;margin-bottom:8px;padding:12px 14px;display:flex;align-items:flex-start;gap:8px" onclick="viewChatHistoryItem(\'' + item.id + '\')">' +
        '<div style="flex:1;min-width:0">' +
          '<div style="font-size:13px;font-weight:500;color:var(--text-primary);line-height:1.5">' + chEsc(item.question) + '</div>' +
          '<div style="font-size:11px;color:var(--text-tertiary);margin-top:5px;display:flex;align-items:center;gap:8px;flex-wrap:wrap">' +
            '<span class="rag-tag">' + chEsc(item.category || '일반') + '</span>' +
            (others ? '<span class="rag-tag" style="background:var(--bg-secondary);color:var(--text-secondary);border:0.5px solid var(--border-mid)"><i class="ti ti-user"></i> ' + chEsc(chWhoLabel(item)) + '</span>' : '') +
            chDate(item.created_at) +
          '</div>' +
        '</div>' +
        (isAdminUser()
          ? '<button class="btn" title="이력 삭제" style="padding:4px 8px;flex-shrink:0;color:var(--text-tertiary)" onclick="event.stopPropagation();deleteChatHistoryItem(\'' + item.id + '\', this)"><i class="ti ti-trash"></i></button>'
          : '') +
      '</div>';
    }).join('');
    body.scrollTop = 0;
  } catch(e) {
    _chWho = '';   // 위와 같은 이유 — 다음에 열 때 같은 조건으로 다시 실패하지 않게
    body.innerHTML = '<div style="color:var(--text-tertiary);font-size:12px">이력 조회 실패: ' + chEsc(e.message) + '</div>';
  }
}

// ── 자문 상세 내보내기 (MD / Word / PDF) ──
//   viewChatHistoryItem이 현재 상세를 _chatDetail에 저장 → 아래 함수들이 전체 내용으로 내보냄
//   (기존 프린트는 모달의 보이는 부분만 인쇄되던 문제 해결)
var _chatDetail = null;

function _chatExportName(ext) {
  var d = _chatDetail || {};
  var dt = d.created_at ? new Date(d.created_at) : new Date();
  var p = function(n) { return (n < 10 ? '0' : '') + n; };
  var stamp = dt.getFullYear() + p(dt.getMonth() + 1) + p(dt.getDate()) + '_' + p(dt.getHours()) + p(dt.getMinutes());
  var t = (d.question || '자문').replace(/[\\/:*?"<>|\r\n\t]+/g, ' ').trim().slice(0, 30).trim();
  return '자문_' + stamp + (t ? '_' + t : '') + '.' + ext;
}

function _chatDownload(blob, fn) {
  var url = URL.createObjectURL(blob);
  var a = document.createElement('a');
  a.href = url; a.download = fn;
  document.body.appendChild(a); a.click();
  setTimeout(function() { document.body.removeChild(a); URL.revokeObjectURL(url); }, 100);
}

function _chatExportStyle() {
  return '<style>' +
    'body{font-family:"Malgun Gothic","맑은 고딕",sans-serif;line-height:1.65;color:#1a1a1a;font-size:13px;max-width:780px;margin:28px auto;padding:0 18px}' +
    'h1.ex-q{font-size:18px;margin:0 0 4px;line-height:1.4}h2,h3,h4{margin:18px 0 6px}' +
    '.ex-meta{font-size:12px;color:#666;margin:0 0 14px}.ex-src{margin-top:18px;font-size:12px;color:#555}' +
    'table{border-collapse:collapse;width:100%;margin:10px 0}th,td{border:1px solid #bbb;padding:6px 9px;font-size:12px;text-align:left;vertical-align:top}th{background:#f2f2f2}' +
    'hr{border:none;border-top:1px solid #ddd;margin:14px 0}code{background:#f4f4f4;padding:1px 4px;border-radius:3px;font-size:12px}' +
    'pre{background:#f4f4f4;padding:10px 12px;border-radius:6px;overflow-x:auto;margin:8px 0}pre code{display:block;background:none;padding:0;white-space:pre;font-size:12px;line-height:1.5}' +
    'ul,ol{margin:6px 0 6px 4px;padding-left:20px}li{margin:2px 0}a{color:#1a56db}' +
    '.adv-key{background:#EEEDFE;border:none;border-radius:8px;padding:8px 12px;margin:10px 0 14px;font-size:13px;-webkit-print-color-adjust:exact;print-color-adjust:exact}' +
    '.adv-key-h{font-size:11px;font-weight:600;letter-spacing:0.04em;line-height:1.5;color:#534AB7;margin:0 0 4px;padding-left:8px;border-left:3px solid #534AB7}.adv-key>:last-child{margin-bottom:0}' +
    '</style>';
}

function _chatContentHtml(keyWrap) {
  var d = _chatDetail || {};
  // 내보내기(PDF·Word)는 화면과 달리 6개 제한 없이 전부 남긴다 — 문서는 근거를 온전히 보존해야 함
  var xs = splitSources(d.sources);
  // 웹 출처는 문서로 나가도 URL이 살아 있어야 근거를 다시 확인할 수 있다(내보내기는 개수 제한 없음)
  var srcHtml =
    (xs.web.length ? '<p class="ex-src"><b>🌐 웹 출처(본문 인용):</b> ' + xs.web.map(function(s) {
      var w = parseWebSource(s);
      var href = safeUrl(w.url);
      return href ? '<a href="' + href + '">' + chEsc(w.title) + '</a> (' + href + ')' : chEsc(w.title);
    }).join(', ') + '</p>' : '') +
    (xs.laws.length ? '<p class="ex-src"><b>' + chEsc(INTERNAL_SRC_LABEL) + ' — 법령·문서:</b> ' + xs.laws.map(chEsc).join(', ') + '</p>' : '') +
    (xs.annex.length ? '<p class="ex-src"><b>참조 별표:</b> ' + xs.annex.map(function(s) { return chEsc(stripAnnexPrefix(s)); }).join(', ') + '</p>' : '') +
    (xs.yak.length ? '<p class="ex-src"><b>참조 약관(법령 아님):</b> ' + xs.yak.map(function(s) { return chEsc(stripYakPrefix(s)); }).join(', ') + '</p>' : '') +
    (xs.topic.length ? '<p class="ex-src"><b>관계도 주제(목록 자료):</b> ' + xs.topic.map(function(s) { return chEsc(stripTopicPrefix(s)); }).join(', ') + '</p>' : '') +
    (xs.kb.length ? '<p class="ex-src"><b>참조 요약·실무:</b> ' + xs.kb.map(function(s) { return chEsc(stripKbPrefix(s)); }).join(', ') + '</p>' : '') +
    (xs.news.length ? '<p class="ex-src"><b>참조 뉴스:</b> ' + xs.news.map(function(s) { return chEsc(stripNewsPrefix(s)); }).join(', ') + '</p>' : '');
  return '<h1 class="ex-q">' + chEsc(d.question || '') + '</h1>' +
    '<p class="ex-meta">분류: ' + chEsc(d.category || '일반') + ' &nbsp;|&nbsp; ' + chDate(d.created_at) + '</p>' +
    '<hr>' + advKeyBox(renderMd(d.answer || ''), keyWrap) + srcHtml;
}

function exportChatMd() {
  if (!_chatDetail) return;
  var d = _chatDetail;
  var md = '# ' + (d.question || '') + '\n\n';
  md += '- 분류: ' + (d.category || '일반') + '\n';
  md += '- 일시: ' + chDate(d.created_at) + '\n\n---\n\n';
  md += (d.answer || '') + '\n';
  var ms = splitSources(d.sources);
  if (ms.web.length) {
    md += '\n---\n\n**🌐 웹 출처(본문 인용):**\n' + ms.web.map(function(s) {
      var w = parseWebSource(s);
      return w.url ? '- [' + w.title.replace(/[\[\]]/g, '') + '](' + w.url + ')' : '- ' + w.title;
    }).join('\n') + '\n';
  }
  if (ms.laws.length) md += '\n---\n\n**' + INTERNAL_SRC_LABEL + ' — 법령·문서:** ' + ms.laws.join(', ') + '\n';
  if (ms.annex.length) md += '\n**참조 별표:** ' + ms.annex.map(stripAnnexPrefix).join(', ') + '\n';
  if (ms.yak.length) md += '\n**참조 약관(법령 아님):** ' + ms.yak.map(stripYakPrefix).join(', ') + '\n';
  if (ms.topic.length) md += '\n**관계도 주제(목록 자료):** ' + ms.topic.map(stripTopicPrefix).join(', ') + '\n';
  if (ms.kb.length) md += '\n**참조 요약·실무:** ' + ms.kb.map(stripKbPrefix).join(', ') + '\n';
  if (ms.news.length) md += '\n**참조 뉴스:** ' + ms.news.map(stripNewsPrefix).join(', ') + '\n';
  _chatDownload(new Blob([md], { type: 'text/markdown;charset=utf-8' }), _chatExportName('md'));
}

function exportChatPdf() {
  if (!_chatDetail) return;
  var w = window.open('', '_blank');
  if (!w) { alert('팝업이 차단되어 PDF 인쇄 창을 열 수 없습니다. 팝업을 허용한 뒤 다시 시도하세요.'); return; }
  w.document.write('<!doctype html><html lang="ko"><head><meta charset="utf-8"><title>' +
    chEsc(_chatDetail.question || '자문') + '</title>' + _chatExportStyle() + '</head><body>' +
    _chatContentHtml() + '</body></html>');
  w.document.close(); w.focus();
  setTimeout(function() { try { w.print(); } catch(e) {} }, 500);
}

async function exportChatDocx() {
  if (!_chatDetail) return;
  try { await loadUploadLib('jszip'); }
  catch (e) { alert('Word 변환 라이브러리(JSZip)를 불러오지 못했습니다. 네트워크 상태를 확인한 뒤 다시 시도하세요.'); return; }
  var html = '<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word" xmlns="http://www.w3.org/TR/REC-html40">' +
    '<head><meta charset="utf-8">' + _chatExportStyle() + '</head><body>' + _chatContentHtml(ADV_KEY_WRAP_WORD) + '</body></html>';
  try {
    var zip = new JSZip();
    zip.file('[Content_Types].xml',
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
      '<Default Extension="xml" ContentType="application/xml"/>' +
      '<Default Extension="html" ContentType="text/html"/>' +
      '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>' +
      '</Types>');
    zip.folder('_rels').file('.rels',
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>' +
      '</Relationships>');
    var wf = zip.folder('word');
    wf.file('afchunk.html', html);
    wf.folder('_rels').file('document.xml.rels',
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      '<Relationship Id="htmlChunk" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/aFChunk" Target="afchunk.html"/>' +
      '</Relationships>');
    wf.file('document.xml',
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
      '<w:body><w:altChunk r:id="htmlChunk"/>' +
      '<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440"/></w:sectPr>' +
      '</w:body></w:document>');
    var blob = await zip.generateAsync({ type: 'blob', mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' });
    _chatDownload(blob, _chatExportName('docx'));
  } catch (e) {
    alert('Word 저장 실패: ' + e.message);
  }
}

async function viewChatHistoryItem(id) {
  var body = document.getElementById('chat-history-body');
  body.innerHTML = '<div style="color:var(--text-tertiary);font-size:12px">불러오는 중...</div>';
  try {
    // RLS가 역할별로 걸러 준다 — 볼 권한이 없으면 행이 아예 오지 않는다
    var resp = await sb.from('chat_logs')
      .select('question, answer, category, created_at, sources, user_id, channel, chat_id')
      .eq('id', id).maybeSingle();
    if (resp.error) { body.innerHTML = '<div style="color:var(--text-tertiary);font-size:12px">조회 실패: ' + chEsc(resp.error.message) + '</div>'; return; }
    var row = resp.data;
    if (!row) throw new Error('이력을 찾을 수 없습니다(삭제되었을 수 있습니다).');
    var srcs = row.sources;
    if (typeof srcs === 'string') {
      try { srcs = JSON.parse(srcs); } catch(e) { srcs = srcs ? [srcs] : []; }
    }
    var sp = splitSources(Array.isArray(srcs) ? srcs : []);
    var srcHtml = '';
    // 🌐 실제 인용한 웹 문서가 먼저 — 📚 내부 자료는 "검색된" 목록임을 라벨로 밝힌다
    srcHtml += webSourcesRowHtml(sp.web, 'margin-top:12px');
    if (sp.laws.length + sp.annex.length + sp.yak.length + sp.topic.length + sp.kb.length + sp.news.length > 0) {
      srcHtml += '<div class="rag-sources" style="margin-top:8px;font-size:10px;opacity:.75">' +
        chEsc(INTERNAL_SRC_LABEL) + '</div>';
    }
    if (sp.laws.length > 0) {
      srcHtml += '<div class="rag-sources" style="margin-top:12px"><i class="ti ti-book"></i> 참조 법령·문서: ' +
        sourceTagsHtml(sp.laws, 6) + '</div>';
    }
    if (sp.annex.length > 0) {
      srcHtml += '<div class="rag-sources" style="margin-top:6px"><i class="ti ti-table"></i> 참조 별표: ' +
        annexTagsHtml(sp.annex) + '</div>';
    }
    if (sp.yak.length > 0) {
      srcHtml += '<div class="rag-sources" style="margin-top:6px"><i class="ti ti-file-text"></i> 참조 약관(법령 아님): ' +
        yakTagsHtml(sp.yak) + '</div>';
    }
    if (sp.topic.length > 0) {
      srcHtml += '<div class="rag-sources" style="margin-top:6px"><i class="ti ti-sitemap"></i> 관계도 주제(목록 자료): ' +
        topicTagsHtml(sp.topic) + '</div>';
    }
    if (sp.kb.length > 0) {
      srcHtml += '<div class="rag-sources" style="margin-top:6px"><i class="ti ti-clipboard-text"></i> 참조 요약·실무: ' +
        kbTagsHtml(sp.kb) + '</div>';
    }
    if (sp.news.length > 0) {
      srcHtml += '<div class="rag-sources" style="margin-top:6px"><i class="ti ti-news"></i> 참조 뉴스: ' +
        newsTagsHtml(sp.news) + '</div>';
    }
    _chatDetail = { question: row.question || '', answer: row.answer || '', category: row.category || '일반', created_at: row.created_at, sources: sp.web.concat(sp.laws, sp.annex, sp.yak, sp.topic, sp.kb, sp.news) };
    // 질문자(#305) — 팀장·관리자에게만. 목록을 거치지 않고 왔으면(이름표 재료가 비어 있으면) 그때 읽는다
    var whoHtml = '';
    if (chCanSeeOthers()) {
      if (!Object.keys(_chNames.users).length) await _chLoadNames();
      whoHtml = ' <span class="rag-tag" style="background:var(--bg-secondary);color:var(--text-secondary);border:0.5px solid var(--border-mid)"><i class="ti ti-user"></i> ' + chEsc(chWhoLabel(row)) + '</span>';
    }
    body.innerHTML =
      '<button class="btn" onclick="openChatHistory()" style="margin-bottom:12px"><i class="ti ti-arrow-left"></i>목록으로</button>' +
      '<button class="btn" onclick="deleteChatHistoryItem(\'' + id + '\', null)" style="margin-bottom:12px;margin-left:8px;color:#d04545"><i class="ti ti-trash"></i>삭제</button>' +
      '<button class="btn" onclick="exportChatMd()" title="Markdown(.md)으로 저장" style="margin-bottom:12px;margin-left:8px"><i class="ti ti-download"></i>MD</button>' +
      '<button class="btn" onclick="exportChatDocx()" title="Word(.docx)로 저장" style="margin-bottom:12px;margin-left:8px"><i class="ti ti-download"></i>Word</button>' +
      '<button class="btn" onclick="exportChatPdf()" title="PDF로 인쇄/저장 (전체 내용)" style="margin-bottom:12px;margin-left:8px"><i class="ti ti-download"></i>PDF</button>' +
      '<div style="font-size:13px;font-weight:600;color:var(--text-primary);line-height:1.5">' + chEsc(row.question) + '</div>' +
      '<div style="font-size:11px;color:var(--text-tertiary);margin:5px 0 12px"><span class="rag-tag">' + chEsc(row.category || '일반') + '</span>' + whoHtml + ' ' + chDate(row.created_at) + '</div>' +
      '<div class="msg msg-ai" style="max-width:100%">' + advKeyBox(renderMd(row.answer || '')) + '</div>' + srcHtml;
    body.scrollTop = 0;
  } catch(e) {
    body.innerHTML = '<div style="color:var(--text-tertiary);font-size:12px">조회 실패: ' + chEsc(e.message) + '</div>';
  }
}

function closeChatHistory() {
  document.getElementById('chat-history-modal').style.display = 'none';
}

// 자문 이력 삭제 — 목록 카드의 휴지통 버튼(btn 전달) / 상세 보기의 삭제 버튼(btn=null)
async function deleteChatHistoryItem(id, btn) {
  if (!confirm('이 자문 이력을 삭제할까요?')) return;
  if (!isAdminUser()) { alert('이력 삭제는 관리자만 할 수 있습니다.'); return; }
  try {
    // chat_logs는 RLS 켜짐 + DELETE 정책 없음 → 직접 delete()는 조용히 0건이 된다.
    // 역할 검증 RPC + 삭제 행수 확인. (#48)
    var resp = await sb.rpc('admin_delete_chat_log_v2', { p_id: id });
    if (resp.error) { alert('삭제 실패: ' + resp.error.message); return; }
    if (!resp.data) { alert('삭제된 이력이 없습니다. 이미 삭제된 항목일 수 있습니다.'); return; }
    if (btn && btn.closest) {
      var card = btn.closest('.card');
      if (card) card.remove();
      var body = document.getElementById('chat-history-body');
      if (body && !body.querySelector('.card')) {
        body.innerHTML = '<div style="color:var(--text-tertiary);font-size:12px">저장된 자문 이력이 없습니다.</div>';
      }
    } else {
      openChatHistory(); // 상세 보기에서 삭제 → 목록으로 복귀
    }
  } catch(e) {
    alert('이력 삭제 실패: ' + e.message);
  }
}


async function sendChat() {
  const input = document.getElementById('chat-input');
  const btn = document.getElementById('send-btn');
  const text = input.value.trim();
  if (!text || isSending) return;
  // 로그인·승인 관문 (2026-08-20) — 예시 질문 클릭 경로(askQ)도 여기로 수렴한다
  if (!aiReady()) { openLoginModal(); return; }

  isSending = true;
  input.disabled = true;
  btn.disabled = true;
  input.value = '';

  appendMsg('user', text);
  const loader = appendLoading();
  const stopStage = loadingStage(loader);   // 진행 단계 + 경과 초(2026-11-09)
  const chatArea = document.getElementById('chat-area');

  try {
    // 스트리밍: 첫 토큰 도착 시 로더 제거하고 답변 말풍선을 실시간 갱신(렌더 쓰로틀)
    let streamEl = null;
    let lastRender = 0;
    const onDelta = function(partial) {
      if (!streamEl) { stopStage(); loader.remove(); streamEl = appendMsg('ai', ''); }
      const now = Date.now();
      if (now - lastRender < 120) return;
      lastRender = now;
      streamEl.innerHTML = '<div class="msg-name">통신 정책 AI Agent</div>' + renderMd(partial);
      chatArea.scrollTop = chatArea.scrollHeight;
    };
    const answer = await callClaude(text, onDelta, stopStage.set);
    if (!streamEl) { stopStage(); loader.remove(); streamEl = appendMsg('ai', ''); }
    const msgEl = streamEl;
    msgEl.innerHTML = '<div class="msg-name">통신 정책 AI Agent</div>' + advKeyBox(renderMd(answer));
    chatArea.scrollTop = chatArea.scrollHeight;

    // 출처 표기 두 갈래 (2026-08-03 "참고가 전부 법령" 사고):
    //  🌐 = 모델이 본문에 실제 인용한 웹 문서 = 진짜 근거. 수치·해외 현황은 대개 여기서 온다.
    //  📚 = 검색돼 프롬프트에 들어간 내부 자료. 전부 반영됐다는 뜻이 아니므로 그렇게 적는다.
    const _webSrc = lastWebSources || [];
    if (_webSrc.length > 0) {
      const wbDiv = document.createElement('div');
      wbDiv.className = 'rag-sources';
      wbDiv.innerHTML = '🌐 웹 출처: ' + webTagsHtml(_webSrc, 5);
      msgEl.appendChild(wbDiv);
    }

    // RAG 출처 표시 — 법령·문서와 뉴스는 근거 성격이 달라 한 배지에 섞지 않는다
    const _advSrc = splitSources(lastRagSources);
    // 답변이 실제로 인용해 확인된 문서를 배지 맨 앞으로(#176) — 6개만 보여주므로 순서가 곧 노출이다
    if (window._advCitedDocs && window._advCitedDocs.length && _advSrc.laws) {
      var _cited = window._advCitedDocs;
      var _isCited = function(s) { return _cited.some(function(d) { return s === d || d.indexOf(s) === 0 || s.indexOf(d) === 0; }); };
      _advSrc.laws = _advSrc.laws.filter(_isCited).concat(_advSrc.laws.filter(function(s) { return !_isCited(s); }));
    }
    if (_advSrc.laws.length + _advSrc.annex.length + _advSrc.yak.length + _advSrc.topic.length + _advSrc.kb.length + _advSrc.news.length > 0) {
      const inDiv = document.createElement('div');
      inDiv.className = 'rag-sources';
      inDiv.style.cssText = 'font-size:10px;opacity:.75';
      inDiv.textContent = INTERNAL_SRC_LABEL;
      msgEl.appendChild(inDiv);
    }
    if (_advSrc.laws.length > 0) {
      const srcDiv = document.createElement('div');
      srcDiv.className = 'rag-sources';
      srcDiv.innerHTML = '<i class="ti ti-database"></i>참조 문서: ' + sourceTagsHtml(_advSrc.laws, 6);
      msgEl.appendChild(srcDiv);
    }
    // 별표는 금액·요율의 정본이라 조문 배지와 따로 보여야, 표를 실제로 근거 삼았는지 바로 보인다
    if (_advSrc.annex.length > 0) {
      const anDiv = document.createElement('div');
      anDiv.className = 'rag-sources';
      anDiv.innerHTML = '<i class="ti ti-table"></i>참조 별표: ' + annexTagsHtml(_advSrc.annex);
      msgEl.appendChild(anDiv);
    }
    // 사업자 이용약관(#312-보론2) — 법령이 아니라 「참조 문서」와 따로 보여 준다(구역 머리 「법령 아님」과 맞춤)
    if (_advSrc.yak.length > 0) {
      const ykDiv = document.createElement('div');
      ykDiv.className = 'rag-sources';
      ykDiv.innerHTML = '<i class="ti ti-file-text"></i>참조 약관(법령 아님): ' + yakTagsHtml(_advSrc.yak);
      msgEl.appendChild(ykDiv);
    }
    // 관련 법령 체계(#329) — 관계도 주제의 문서 목록(조문 원문 아님)을 실었다는 표시. 목록 속 문서명은 배지로 늘어놓지 않는다(설계 D5)
    if (_advSrc.topic.length > 0) {
      const tpDiv = document.createElement('div');
      tpDiv.className = 'rag-sources';
      tpDiv.innerHTML = '<i class="ti ti-sitemap"></i>관계도 주제(목록 자료): ' + topicTagsHtml(_advSrc.topic);
      msgEl.appendChild(tpDiv);
    }
    if (_advSrc.kb.length > 0) {
      const kbDiv = document.createElement('div');
      kbDiv.className = 'rag-sources';
      kbDiv.innerHTML = '<i class="ti ti-clipboard-text"></i>참조 요약·실무: ' + kbTagsHtml(_advSrc.kb);
      msgEl.appendChild(kbDiv);
    }
    if (_advSrc.news.length > 0) {
      const nwDiv = document.createElement('div');
      nwDiv.className = 'rag-sources';
      nwDiv.innerHTML = '<i class="ti ti-news"></i>참조 뉴스: ' + newsTagsHtml(_advSrc.news);
      msgEl.appendChild(nwDiv);
    }

    // 시행예정 개정본이 컨텍스트에 들어갔음을 가시화 — 답변이 현행 기준임을 명확히 하기 위함
    if (window._advPendingNotice && window._advPendingNotice.length) {
      const seen = {};
      const items = window._advPendingNotice.filter(function(p) {
        const k = p.law_name + '|' + p.enf_date;
        if (seen[k]) return false; seen[k] = 1; return true;
      });
      const pvDiv = document.createElement('div');
      pvDiv.className = 'rag-sources';
      pvDiv.innerHTML = '<i class="ti ti-calendar-clock"></i>시행 예정 반영: ' + items.map(function(p) {
        const d = p.enf_date || '';
        return '<span class="rag-tag">' + chEsc(p.law_name) + ' '
          + (d.length === 8 ? d.slice(2,4)+'.'+d.slice(4,6)+'.'+d.slice(6,8) : chEsc(d)) + '</span>';
      }).join(' ');
      msgEl.appendChild(pvDiv);
    }

    // 인용 대조 요약(#155) — 검증이 돈 답변에만 한 줄. 표시 자체는 본문 꼬리표 색으로 구분된다.
    if (window._advCiteFailed || (window._advCiteVerdicts && window._advCiteVerdicts.length)) {
      const cvDiv = document.createElement('div');
      cvDiv.innerHTML = citeVerdictSummaryHtml(window._advCiteVerdicts);
      while (cvDiv.firstChild) msgEl.appendChild(cvDiv.firstChild);
    }

    // 못 찾은 별표 채우기(2026-12-16) — 다시 쓴 답이면 그 사실 한 줄 + 처음 쓴 답(접어 둠). callClaude가 바꿔 끼웠을 때만 있다
    if (window._advAnnexFill && window._advAnnexFill.draft) {
      const afDiv = document.createElement('details');
      afDiv.className = 'rag-sources';
      const afKind = window._advAnnexFill.kind || '별표';   // 조문·별표·조문·별표(#354)
      afDiv.innerHTML = '<summary style="cursor:pointer"><i class="ti ti-table"></i>처음 답이 찾지 못한 ' + afKind + '(' + chEsc(window._advAnnexFill.labels.join(', ')) +
        ')' + (afKind === '조문' ? '을' : '를') + ' 넣어 다시 쓴 답입니다 — 처음 쓴 답 보기</summary>' +
        '<div style="margin-top:6px;padding:6px 10px;border-left:3px solid var(--border, #ccc);opacity:.85;font-size:12px">' + renderMd(window._advAnnexFill.draft) + '</div>';
      msgEl.appendChild(afDiv);
    }

    // 이력 상한(B-8, #209)으로 앞 대화가 빠진 답변에만 한 줄 — AI가 앞 내용을 잊은 까닭이 보이게
    if (window._advHistDropped > 0) {
      const hdDiv = document.createElement('div');
      hdDiv.className = 'rag-sources';
      hdDiv.style.cssText = 'font-size:10px;opacity:.75';
      hdDiv.innerHTML = '<i class="ti ti-info-circle"></i>앞선 대화 ' + window._advHistDropped +
        '개는 AI가 참고하지 않았습니다(최근 ' + ADV_HIST_TURNS + '개만 이어 받음). 주제가 바뀌면 「새 대화」를 누르세요.';
      msgEl.appendChild(hdDiv);
    }

    // 법령 관계도 자동 축적: 답변의 <lawmap> 블록 → DB 저장 + 답변 밑 미니 관계도 표시 (추가 API 호출 없음)
    // 관계도 제안(#147, 2026-09-09): 답변 말미 <lawmap> 블록은 정식 관계도(law_graph_*)에 바로 넣지 않고
    // **관리자 검토 대기(lawmap_proposals)** 로 올린다 — 승인자·관리자 모두. 관문(조문 실존)은 제출 시 미리 검사해
    // 결과를 카드에 표시하고, 실제 저장은 관리자가 카드에서 승인할 때 saveLawmapData가 다시 거친다.
    // (#144의 "관리자 자문만 직접 축적"은 이 구조로 대체됨)
    if (aiReady() && lastLawmapData && lastLawmapData.topic && Array.isArray(lastLawmapData.relations) && lastLawmapData.relations.length > 0) {
      const lmData = lastLawmapData;
      const lmDiv = document.createElement('div');
      lmDiv.className = 'lawmap-mini';
      lmDiv.innerHTML = '<div class="lawmap-mini-head"><i class="ti ti-topology-star-3"></i> 이 답변의 법령 관계도 <span>— 근거 조문을 원문과 대조해 검토 대기에 올리는 중…</span></div>';
      msgEl.appendChild(lmDiv);
      submitLawmapProposal(lmData, 'advisory', text).then(function(res) {
        var gate = (res && res.gate) || [];
        var okRels = (lmData.relations || []).filter(function(r, i) { return gate[i] && gate[i].ok; });
        lmDiv.innerHTML =
          '<div class="lawmap-mini-head"><i class="ti ti-topology-star-3"></i> 이 답변의 법령 관계도 <span>— 관리자 검토 대기에 올렸습니다 (주제 ' + lmEsc(lmData.topic) +
          ' · 관계 ' + lmData.relations.length + '건 · 원문에서 조문 확인 ' + okRels.length + '건)</span></div>' +
          (okRels.length ? renderMiniLawMap(lmData.topic, okRels) : '') +
          '<div class="lawmap-mini-link">관리자가 승인하면 관계도 탭에 반영됩니다</div>';
        if (typeof refreshLawmapPendingBadge === 'function') refreshLawmapPendingBadge();
      }).catch(function(e) {
        console.warn('법령 관계도 제안 제출 실패(답변은 정상):', e);
        lmDiv.innerHTML = '<div class="lawmap-mini-head"><i class="ti ti-topology-star-3"></i> 이 답변의 법령 관계도 <span>— 검토 대기 등록 실패(답변은 정상)</span></div>';
      });
    }

    if (sb) {
      try {
        // id를 **클라이언트에서 만들어** 넣는다 — 👍👎 위젯이 이 id로 평점을 매다는데,
        // chat_logs는 운영자 전용이라 anon SELECT 정책이 없어 `.select('id')`(RETURNING)를
        // 쓸 수 없다. insert 정책만으로 되는 방식으로 맞춘다. (2026-08-20)
        var logId = (crypto.randomUUID ? crypto.randomUUID() : null);
        var ins = await sb.from('chat_logs').insert({
          id: logId || undefined,
          question: text,
          answer: answer,
          category: detectCategory(text),
          // 웹 출처를 앞에 붙여 함께 남긴다 — 이력·내보내기에서 splitSources()가 갈라 쓴다
          sources: (lastWebSources || []).concat(lastRagSources),
          channel: 'dashboard',
          chunk_ids: lastAdvChunkIds,
          cite_verdicts: window._advCiteVerdicts || null,   // 검증기 판정 목록(#176) — 오탐률 측정 재료
          search_meta: lastAdvSearchMeta || null,            // 검색 갈래별 기록(#203) — trgm 타임아웃 등 fail-open 실패 가시화
          // RLS의 INSERT 정책이 user_id = auth.uid()를 강제한다 — 빠뜨리면 기록 자체가 거부된다
          user_id: currentUser ? currentUser.id : null
        });
        if (ins.error) throw ins.error;
        if (logId) msgEl.appendChild(buildFeedbackWidget(logId));
      } catch(e) { console.warn('자문 이력(chat_logs) 저장 실패(답변은 정상):', e); }
    }
  } catch(e) {
    stopStage();
    loader.remove();
    appendMsg('ai', '⚠️ ' + e.message);
  } finally {
    isSending = false;
    // 무조건 풀지 않는다 — 그러면 오류 한 번에 로그인 관문이 열려버린다
    input.disabled = !aiReady();
    btn.disabled = !aiReady();
    if (aiReady()) input.focus();
    refreshQuotaLine();
  }
}

// ════════════════════════════════════════════
//  답변 만족도 👍👎 (2026-08-20)
//  세 경로(텔레그램 /ask·/law, 대시보드)의 평점을 answer_feedback 한 테이블에 channel로 모은다.
//  · **선택 사항**이다 — 안 눌러도 답변에 아무 영향이 없다. 재촉 문구를 넣지 말 것.
//  · 제출은 submit_answer_feedback RPC로만. answer_feedback은 RLS로 anon 직접 접근이 막혀 있다
//    (대시보드는 공개 페이지라 남의 평점·사유가 보이면 안 된다 — 조회는 운영자 RPC 전용).
//    channel은 서버가 chat_logs에서 읽으므로 프런트가 위조할 수 없다.
//  · 재투표 허용 — 서버가 log_id로 upsert하므로 마지막 값만 남는다.
// ════════════════════════════════════════════
var FB_CHANNEL_LABEL = { telegram_ask: '텔레그램 자문', telegram_law: '텔레그램 법령', dashboard: '대시보드' };

function buildFeedbackWidget(logId) {
  var wrap = document.createElement('div');
  wrap.className = 'rag-sources';
  wrap.innerHTML =
    '<span>이 답변이 도움이 되었나요?</span> ' +
    '<button class="btn fb-btn" data-r="1" title="도움됨" aria-label="도움됨"><i class="ti ti-thumb-up"></i></button> ' +
    '<button class="btn fb-btn" data-r="-1" title="아쉬움" aria-label="아쉬움"><i class="ti ti-thumb-down"></i></button> ' +
    '<span class="fb-note" style="color:var(--text-tertiary)">(선택)</span>' +
    '<div class="fb-reason" style="display:none;gap:6px;margin-top:6px">' +
      '<input type="text" class="fb-reason-input" placeholder="아쉬운 점 한 줄 (건너뛰어도 저장됩니다)" style="flex:1">' +
      '<button class="btn fb-reason-save">저장</button>' +
    '</div>';
  wrap.querySelectorAll('.fb-btn').forEach(function(b) {
    b.addEventListener('click', function() { submitAnswerFeedback(logId, Number(b.getAttribute('data-r')), wrap); });
  });
  wrap.querySelector('.fb-reason-save').addEventListener('click', function() {
    submitAnswerFeedback(logId, -1, wrap, wrap.querySelector('.fb-reason-input').value.trim());
  });
  return wrap;
}

async function submitAnswerFeedback(logId, rating, wrap, reason) {
  if (!sb || !logId) return;
  var note = wrap.querySelector('.fb-note');
  try {
    var res = await sb.rpc('submit_answer_feedback', {
      p_log_id: logId, p_rating: rating, p_reason: (reason || null)
    });
    if (res.error) throw res.error;
    note.textContent = rating > 0 ? '👍 반영되었습니다 — 감사합니다' : '👎 반영되었습니다 — 개선에 참고하겠습니다';
    // 👎를 처음 누른 경우에만 사유 입력을 편다(대시보드 전용 채널 — 텔레그램은 버튼만).
    wrap.querySelector('.fb-reason').style.display = (rating < 0 && !reason) ? 'flex' : 'none';
    wrap.querySelectorAll('.fb-btn').forEach(function(b) {
      b.style.color = (Number(b.getAttribute('data-r')) === rating) ? 'var(--accent)' : '';
    });
  } catch (e) {
    console.warn('만족도 저장 실패:', e);
    note.textContent = '저장 실패 — 잠시 후 다시 눌러 주세요';
  }
}

// ── 피드백 목록 (운영자 전용) ──
var _fbRows = [];
var _fbChannel = '';      // '' = 전체
var _fbOnlyBad = false;

async function loadFeedbackList() {
  var el = document.getElementById('feedback-body');
  if (!el || !sb) return;
  if (!isAdminUser()) { el.innerHTML = '<div style="color:var(--text-tertiary);font-size:12px">답변 피드백은 관리자 전용입니다.</div>'; return; }
  el.innerHTML = '<div style="color:var(--text-tertiary);font-size:12px">불러오는 중...</div>';
  var res = await sb.from('answer_feedback')
    .select('id, channel, rating, reason, chat_id, created_at, updated_at, log_id, chat_logs(question, answer, category, sources, chunk_ids)')
    .order('created_at', { ascending: false }).limit(500);
  if (res.error) {
    el.innerHTML = '<div style="color:var(--text-tertiary);font-size:12px">조회 실패: ' + chEsc(res.error.message) + '</div>';
    return;
  }
  _fbRows = res.data || [];
  renderFeedbackList();
}

function setFbChannel(v) { _fbChannel = v; renderFeedbackList(); }
function toggleFbOnlyBad() { _fbOnlyBad = !_fbOnlyBad; renderFeedbackList(); }

function renderFeedbackList() {
  var el = document.getElementById('feedback-body');
  if (!el) return;
  // 경로별 집계 — 분모는 **투표된 건**만. 안 누른 답변은 애초에 행이 없다(선택 사항이므로).
  var stat = {};
  _fbRows.forEach(function(r) {
    var s = stat[r.channel] || (stat[r.channel] = { up: 0, down: 0 });
    if (r.rating > 0) s.up++; else s.down++;
  });
  var cards = ['telegram_ask', 'telegram_law', 'dashboard'].map(function(ch) {
    var s = stat[ch] || { up: 0, down: 0 };
    var tot = s.up + s.down;
    var pct = tot ? Math.round(s.down * 100 / tot) : 0;
    return '<div class="card" style="padding:12px 14px">' +
      '<div style="font-size:12px;color:var(--text-secondary)">' + FB_CHANNEL_LABEL[ch] + '</div>' +
      '<div style="font-size:18px;font-weight:600;margin-top:4px">' + tot + '건' +
      (tot ? ' <span style="font-size:12px;font-weight:400;color:var(--danger,#c0392b)">불만족 ' + pct + '%</span>' : '') +
      '</div></div>';
  }).join('');

  var rows = _fbRows.filter(function(r) {
    if (_fbChannel && r.channel !== _fbChannel) return false;
    if (_fbOnlyBad && r.rating > 0) return false;
    return true;
  });

  var list = rows.length ? rows.map(function(r) {
    var bad = r.rating < 0;
    return '<div class="card" style="margin-bottom:8px;padding:12px 14px;cursor:pointer" onclick="toggleFeedbackDetail(' + r.id + ',this)">' +
      '<div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">' +
        '<i class="ti ti-thumb-' + (bad ? 'down' : 'up') + '" style="color:' + (bad ? 'var(--danger,#c0392b)' : 'var(--accent)') + '"></i>' +
        '<span class="rag-tag">' + chEsc(FB_CHANNEL_LABEL[r.channel] || r.channel) + '</span>' +
        '<span style="font-size:13px;font-weight:500;flex:1;min-width:0">' + chEsc(((r.chat_logs && r.chat_logs.question) || '(원본 삭제됨)').slice(0, 120)) + '</span>' +
        '<span style="font-size:11px;color:var(--text-tertiary)">' + chDate(r.created_at) + '</span>' +
      '</div>' +
      (r.reason ? '<div style="font-size:12px;color:var(--text-secondary);margin-top:5px">사유: ' + chEsc(r.reason) + '</div>' : '') +
      '<div class="fb-detail" style="display:none;margin-top:10px;border-top:1px solid var(--border);padding-top:10px"></div>' +
    '</div>';
  }).join('') : '<div style="color:var(--text-tertiary);font-size:12px">해당 조건의 피드백이 없습니다.</div>';

  el.innerHTML =
    '<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:10px;margin-bottom:14px">' + cards + '</div>' +
    '<div style="display:flex;gap:8px;margin-bottom:10px;align-items:center">' +
      '<select onchange="setFbChannel(this.value)" style="font-size:12px">' +
        ['', 'telegram_ask', 'telegram_law', 'dashboard'].map(function(v) {
          return '<option value="' + v + '"' + (v === _fbChannel ? ' selected' : '') + '>' + (v ? FB_CHANNEL_LABEL[v] : '전체 경로') + '</option>';
        }).join('') +
      '</select>' +
      '<button class="btn" onclick="toggleFbOnlyBad()" style="font-size:12px' + (_fbOnlyBad ? ';color:var(--accent)' : '') + '"><i class="ti ti-thumb-down"></i> 불만족만</button>' +
      '<span style="font-size:11px;color:var(--text-tertiary);margin-left:auto">' + rows.length + '건 표시</span>' +
    '</div>' + list;
}

// 행을 펼쳐 답변 전문 + 그때 실제로 검색된 근거 청크를 보여준다 — 👎의 원인이 검색인지
// 생성인지 가르는 자리라, 문서명이 아니라 조문 단위로 확인해야 한다.
async function toggleFeedbackDetail(fbId, cardEl) {
  var box = cardEl.querySelector('.fb-detail');
  if (!box) return;
  if (box.style.display !== 'none') { box.style.display = 'none'; return; }
  box.style.display = 'block';
  var row = _fbRows.filter(function(r) { return r.id === fbId; })[0];
  if (!row) return;
  if (box.getAttribute('data-loaded') === '1') return;
  box.innerHTML = '<div style="font-size:12px;color:var(--text-tertiary)">근거 불러오는 중...</div>';
  var log = row.chat_logs || {};
  var ids = Array.isArray(log.chunk_ids) ? log.chunk_ids : [];
  var chunks = [];
  if (ids.length && sb) {
    try {
      var r = await sb.from('document_chunks').select('id, doc_name, article_no, content').in('id', ids.slice(0, 30));
      if (!r.error) chunks = r.data || [];
    } catch (e) { console.warn('근거 청크 조회 실패:', e); }
  }
  box.innerHTML =
    '<div style="font-size:12px;color:var(--text-secondary);margin-bottom:4px">답변 전문</div>' +
    '<div class="msg-ai" style="font-size:13px">' + renderMd(log.answer || '(원본 삭제됨)') + '</div>' +
    '<div style="font-size:12px;color:var(--text-secondary);margin:10px 0 4px">검색 근거 (' + ids.length + '건)</div>' +
    (chunks.length
      ? chunks.map(function(c) {
          return '<details style="margin-bottom:4px"><summary class="rag-tag" style="cursor:pointer">' +
            chEsc(c.doc_name || '') + ' ' + chEsc(c.article_no || '') + '</summary>' +
            '<div style="font-size:12px;color:var(--text-secondary);white-space:pre-wrap;margin:4px 0 0 4px">' +
            chEsc((c.content || '').slice(0, 1200)) + '</div></details>';
        }).join('')
      : '<div style="font-size:12px;color:var(--text-tertiary)">기록된 근거 청크가 없습니다(기능 도입 전 답변이거나 웹·뉴스 근거).</div>');
  box.setAttribute('data-loaded', '1');
}

function askQ(q) {
  go('chat', document.querySelectorAll('.nav-item')[1]);
  document.getElementById('chat-input').value = q;
  setTimeout(sendChat, 150);
}

// ════════════════════════════════════════════
//  Dashboard
// ════════════════════════════════════════════
function smartRefresh() {
  // 패널 활성화는 inline style이 아니라 .active 클래스다 — 옛 선택자는 항상 실패해
  // 어느 페이지에서든 뉴스만 갱신되던 버그(그래서 패널마다 중복 새로고침 버튼이 생겼었다). (#54)
  var active = document.querySelector('.panel.active');
  var id = active ? active.id : 'panel-news';
  var map = {
    'panel-news':     function() { loadNews(true); },   // 새로고침은 전량 재조회(#170-보론7)
    'panel-briefing': function() { loadBriefing(); },
    'panel-terms':    function() { if (typeof _termsTab !== 'undefined' && _termsTab === 'law') loadLawTerms(true); else loadTerms && loadTerms(); },
    'panel-press':    function() { loadPressJSON(); },
    'panel-law':      function() { loadKbDocs(true); },
    'panel-guide':    function() { loadGuideDocs(true); },
    'panel-lawmap':   function() { loadLawMap(true); },
    'panel-assembly': function() { loadAssemblyBills(true); },
    'panel-minutes':  function() { loadAssemblyMinutes(true); },
    'panel-people':   function() { if (aiReady()) loadPeople(true); },   // 상세 유지 로직은 loadPeople 내부에서 처리 · 승인 계정 전용(#279)
    'panel-overseas': function() { loadOverseasNews(true); },
    // 상세를 보던 중이면 갱신 후에도 그 화면을 유지한다(새로고침 때문에 목록으로 튕기지 않게)
    'panel-issuemap': function() {
      var keep = selectedIssueId;
      var wasDetail = _issueView === 'detail';
      Promise.resolve(loadIssueMap(true)).then(function() {
        if (wasDetail && keep) showIssueDetail(keep);
      });
    },
    'panel-lawtrack': function() { loadLawTrack(true); },
    'panel-diff':     function() { loadLawDiffs(true); },
    'panel-opsstatus': function() { typeof loadOpsStatus === 'function' && loadOpsStatus(); },
    'panel-settings': function() { typeof loadSettingsUI === 'function' && loadSettingsUI(); },
  };
  var fn = map[id];
  if (fn) fn();
  if (typeof refreshOpsLight === 'function') refreshOpsLight();   // 상단바 상태등도 함께 갱신
}


// ════════════════════════════════════════════
//  News — 팀 중요도 기반 분류 & 액션 아이템 패널
// ════════════════════════════════════════════
let currentNewsFilter = '전체';
let currentNewsSourceType = 'gov'; // 'gov' | 'media' | 'all'
let newsDataCache = [];      // 전체 로드된 뉴스 캐시
let selectedNewsId = null;   // 현재 선택된 뉴스 id
let currentNewsSearch = '';  // 뉴스 검색어 (클라이언트 필터 — 중요도와 AND 결합)
// F3(10-04 임시 계정 시험): 검색으로 목록을 바꿔도 오른쪽 상세가 앞서 연 기사에 남아, 목록에 없는 기사의 팀 등급을 고치는
// 실수가 두 번 났다. 사용자가 목록 조건(검색·중요도·출처·기관)을 바꾸면 이 깃발을 세우고, 다음 renderNewsList가 열린 기사가
// 새 목록에 없으면 상세를 닫는다. 등급 수정·팀 덧씌우기·잠금으로 다시 그릴 때는 깃발이 없어 닫지 않는다(방금 고친 기사가
// 필터에서 빠져도 패널이 남아야 되돌릴 수 있다).
let _newsCheckSelected = false;
// 6개 기관 자동 수집 확장(2026-08)에 맞춰 접두 추가 — '방송통신위원회 보도자료' 등은
// 기존 '방통위' 접두와 별개 문자열이라 명시해야 정부 탭에 잡힌다.
// 2026-09-11 (#154): 방통위→방송미디어통신위원회 개편 반영 — 새 소스명('방송미디어통신위원회 보도자료/위원회 회의/공지사항')을
// 추가하되 옛 접두는 남긴다(기존 행이 그대로 보여야 한다). refetch_content.GOV_SOURCE_PREFIXES 와 같은 목록 유지.
var GOV_SOURCE_PREFIXES = ['국립전파연구원', '과기정통부', '방통위', '방송통신위원회', '방송미디어통신위원회', '방미통위', '중앙전파관리소', 'ETRI', 'KISDI'];
// 해외 규제기관 5종 (2026-08). **정부 보도자료·공지 탭에서는 제외**한다(2026-09-01 운영자 결정) —
// 같은 23건이 「해외 규제동향」 전용 탭과 이 탭에 동시에 보여 "왜 같은 게 두 군데 있나" 혼란이 있었다.
// 저장은 원래부터 news_feed 한 곳(category='해외')이고 중복 수집이 아니었다. 표시만 한쪽으로 모은다.
// 이 상수는 govAgencyOf()의 '해외' 판정과 해외 전용 탭에서 계속 쓰므로 지우지 말 것.
var OVERSEAS_SOURCE_PREFIXES = ['FCC', 'Ofcom', 'BEREC', '日총무성', 'ITU'];

// 해외 항목인지 — gov 탭 제외 판정과 기관 칩 분류에 공용
function isOverseasFeedItem(n) {
  var s = (n && n.source) || '';
  if (n && n.category === '해외') return true;
  return OVERSEAS_SOURCE_PREFIXES.some(function(p) { return s.startsWith(p); });
}

// gov 탭 포함 판정 — 국내 기관 7종만. 해외는 「해외 규제동향」 탭 전용.
function isGovFeedItem(n) {
  var s = (n && n.source) || '';
  if (isOverseasFeedItem(n)) return false;
  return GOV_SOURCE_PREFIXES.some(function(p) { return s.startsWith(p); });
}

// ── 정부 보도자료 기관 필터 (모니터링 > 정부 보도자료·공지사항 상단 칩) ──
var currentGovAgency = '전체';
// '해외'는 뺐다 — gov 탭이 국내 기관만 담게 됐으므로 칩이 항상 0건이 된다(2026-09-01).
var GOV_AGENCY_TABS = ['전체', '과기정통부', '전파연구원', '방통위', '전파관리소', 'ETRI', 'KISDI', '기타'];
// 칩 **라벨**만 현행화 (2026-09-11 #154). 키(슬러그) '방통위'는 news_feed.source 접두·document_chunks doc_name 접두
// ('방통위_보도자료_YYYY.md', 949청크의 중복 판정 키)와 묶여 있어 바꾸지 않는다 — 역사적 이름이다.
var AGENCY_LABELS = { '방통위': '방미통위' };
function agencyLabel(key) { return AGENCY_LABELS[key] || key; }

// news_feed.source 접두 → 기관 슬러그 매핑 (클라이언트 필터 전용)
function govAgencyOf(source, category) {
  var s = source || '';
  if (category === '해외' || OVERSEAS_SOURCE_PREFIXES.some(function(p) { return s.indexOf(p) === 0; })) return '해외';
  if (s.indexOf('과기정통부') === 0) return '과기정통부';
  if (s.indexOf('국립전파연구원') === 0) return '전파연구원';
  // 옛 이름(방송통신위원회·방통위)과 새 이름(방송미디어통신위원회·방미통위) 모두 같은 칩으로
  if (s.indexOf('방송통신위원회') === 0 || s.indexOf('방통위') === 0 ||
      s.indexOf('방송미디어통신위원회') === 0 || s.indexOf('방미통위') === 0) return '방통위';
  if (s.indexOf('중앙전파관리소') === 0) return '전파관리소';
  if (s.indexOf('ETRI') === 0) return 'ETRI';
  if (s.indexOf('KISDI') === 0) return 'KISDI';
  return '기타';
}

function renderGovAgencyTabs(govData) {
  var el = document.getElementById('gov-agency-tabs');
  if (!el) return;
  el.style.display = '';  // 인라인 none 제거 → .tag-list 클래스 규칙(데스크톱 flex/모바일 숨김) 적용
  var counts = {};
  (govData || []).forEach(function(n) { var a = govAgencyOf(n.source, n.category); counts[a] = (counts[a] || 0) + 1; });
  el.innerHTML = GOV_AGENCY_TABS.map(function(a) {
    var cnt = (a === '전체') ? (govData || []).length : (counts[a] || 0);
    return '<span class="tag' + (currentGovAgency === a ? ' selected' : '') + '" ' +
      'onclick="filterGovAgency(\'' + a + '\')">' + agencyLabel(a) + (cnt ? ' ' + cnt : '') + '</span>';
  }).join('');
}

function hideGovAgencyTabs() {
  var el = document.getElementById('gov-agency-tabs');
  if (el) el.style.display = 'none';
}

function filterGovAgency(agency) {
  currentGovAgency = agency;
  _newsCheckSelected = true;   // F3
  renderNewsList();
}

function closeNewsDetail() {
  selectedNewsId = null;
  var panel = document.getElementById('news-detail-panel');
  if (panel) panel.style.display = 'none';
}

// ── 중요도 분류 규칙 ──────────────────────────────────────
// SKT Comm센터 기술정책팀 KPI 기준으로 키워드 매핑
var IMPORTANCE_RULES = {
  긴급: {
    color: '#ef4444', bg: 'rgba(239,68,68,0.08)', border: '2px solid #ef4444',
    label: '🔴 중요', badge_class: 'badge-red',
    desc: '즉각 임원 보고 및 대관 대응 필요',
    keywords: ['취소','회수','처분','반납','강제','의무화','시정명령','이행강제','과징금',
               '청문','위반','제재','즉시','긴급','주파수 반납','할당 취소','할당취소',
               '재할당 거부','시행 완료','고시 시행','법령 시행','효력 발생'],
    response_guide: [
      '즉시 현황 파악 — 해당 주파수·허가 영향 범위 확인',
      '법무팀 협의 — 법적 대응 근거 검토',
      '임원 보고서 작성 (1p 이내, 배경·쟁점·리스크·대응방향)',
      '정부 회신 또는 의견서 준비',
      '유관부서(네트워크·재무·법무) 긴급 공유'
    ]
  },
  보통: {
    color: '#f59e0b', bg: 'rgba(245,158,11,0.08)', border: '2px solid #f59e0b',
    label: '🟡 보통', badge_class: 'badge-amber',
    desc: '당일~금주 내 검토 및 팀 공유 필요',
    keywords: ['행정예고','입법예고','개정안','발의','공청회','계획 확정','추진 계획','논의',
               '심의','의견수렴','고시 개정','시행령 개정','정책 발표','방침','예정','추진',
               '제정안','신설','협의 중','검토 중','연구반','태스크포스','TF','로드맵'],
    response_guide: [
      '내용 검토 및 1p 요약 작성',
      '팀 내부 공유 (채널/메일)',
      '검토의견서 또는 입장문 준비',
      '유관부서 사전 협의 여부 판단',
      '향후 일정 캘린더 등록'
    ]
  },
  참고: {
    color: '#22c55e', bg: 'rgba(34,197,94,0.06)', border: '1px solid var(--border)',
    label: '🟢 참고', badge_class: 'badge-teal',
    desc: '동향 파악 — 필요시 브리핑 반영',
    keywords: [],   // 위 두 기준에 해당하지 않으면 참고
    response_guide: [
      '내용 확인 및 키워드 태그 정리',
      '필요시 모닝 브리핑 반영',
      '지식 DB 저장 (장기 트렌드 추적)'
    ]
  }
};

// ── SKT 관련 주제 키워드 (공공 와이파이 / 이동통신 품질·장비 / 전파·전자파·무선국·주파수)
var SKT_RELEVANT_TOPICS = [
  // 공공 와이파이
  '공공 와이파이', '공공와이파이', '공공wi-fi', '공공wifi', '공중 와이파이', '공중와이파이',
  '공공 인터넷', '무료 와이파이', '공용 와이파이',
  // 이동통신 품질·장비
  '이동통신 품질', '통신 품질', '5g 품질', '5g 속도', '네트워크 품질', '기지국',
  '통신 장비', '중계기', '통신망', '망 품질', '서비스 품질', '커버리지',
  '통신 불량', '전파 수신', '수신 불량', '전파 품질', '신호 약함', '음영지역',
  // 전파·전자파·무선국·주파수
  '전파', '전자파', '무선국', '주파수'
];

// ── 부정적·불만 기사 감지 키워드
var NEGATIVE_SIGNALS = [
  '민낯', '속터지는', '절레절레', '불만', '비판', '논란', '갈등', '문제점', '미흡', '부실',
  '실패', '형편없', '최악', '불편', '차별', '피해', '민원', '어이없', '황당', '역부족',
  '허점', '사각지대', '외면', '방치', '방관', '지적', '질타', '성토', '처참', '엉터리',
  '먹통', '불통', '불량', '낙제점', '끊김', '느린', '불만족', '개선 촉구', '개선 요구',
  '꼴', '망신', '비난', '성난', '분통', '뿔난', '꼬집', '꼬집어', '분노', '항의',
  'nobody\'s ready', 'fails', 'problem', 'issue', 'concern', 'complaint', 'poor',
  'slow', 'unreliable', 'disappointing', 'frustrat'
];

function classifyNewsImportance(news) {
  var hay = ((news.title || '') + ' ' + (news.summary || '')).toLowerCase();

  // [1단계] 법적 조치·행정처분 등 기존 긴급 키워드 → 긴급
  var urgentKws = IMPORTANCE_RULES['긴급'].keywords;
  for (var i = 0; i < urgentKws.length; i++) {
    if (hay.includes(urgentKws[i].toLowerCase())) return '긴급';
  }

  // [2단계] SKT 관련 주제 + 부정적 신호 → 긴급
  var isRelevant = SKT_RELEVANT_TOPICS.some(function(t) { return hay.includes(t.toLowerCase()); });
  var isNegative = NEGATIVE_SIGNALS.some(function(s) { return hay.includes(s.toLowerCase()); });
  if (isRelevant && isNegative) return '긴급';

  // [3단계] 정책 움직임 (입법예고·개정안 등) → 보통
  var normalKws = IMPORTANCE_RULES['보통'].keywords;
  for (var i = 0; i < normalKws.length; i++) {
    if (hay.includes(normalKws[i].toLowerCase())) return '보통';
  }

  // [4단계] SKT 관련 주제 + 정보성 → 보통
  if (isRelevant) return '보통';

  return '참고';
}

// 뉴스 목록 로드 — **2단계 로드** (2026-09-15, #170-보론7).
//  1단계: 최신 1,000건만 받아 **즉시 그린다**. 화면에 처음 보이는 것은 300묶음(≈215행)뿐이라 이걸로 충분하다.
//  2단계: 나머지를 뒤에서 병렬로 받아 합치고 다시 그린다 — 검색·필터·묶기는 종전대로 **전체**를 대상으로 한다.
// 왜: 종전에는 11,869건(12페이지 + count + 잠금)을 **다 받은 뒤에야** 화면이 떴다. 실측 요청 14회·6.4초,
//     JSON 8.2MB. 목록에 쓰이는 것은 제목과 요약 앞 80자뿐인데 전량을 먼저 기다리는 구조였다.
// 주의: 2단계가 끝나기 전에도 검색·필터는 동작하되 **최신분만** 걸린다. 그 사실을 상태줄에 표시하고
//     끝나면 지운다 — 조용히 부분 결과를 보여주지 않는다(#108·#130 계보).
// 되돌리지 말 것: 1단계에서 `count:'exact'`를 같이 받아 2단계 페이지 수를 정한다(왕복 1회 절약).
var _newsFullLoaded = false;      // 2단계까지 끝났나
var _newsFillPromise = null;      // 2단계 진행 중 Promise (중복 실행 방지)
var NEWS_LIST_COLS = 'id,title,source,category,url,is_read,published_at,created_at,summary,importance,urgency,locked,briefed_date,content_fetched_at,tags,event,urgency_rule,urgency_check_capped,urgency_lowered_by,urgency_event_of';   // urgency_rule = 적중 긴급도 규칙 id(#216), urgency_check_capped = 2차 확인이 긴급→보통으로 내림(#268), urgency_lowered_by 'repeat' = 재보도라 보통으로 저장(2026-12-10) · urgency_event_of = 그 사건의 대표 기사 id

// ── 재보도로 내림(R1, 2026-12-10 — 긴급 = 「회사 임팩트 + 새 소식」) ──
// 이미 알린 사건의 재보도는 크롤러가 공통 등급을 '보통'으로 저장하고 urgency_lowered_by = 'repeat'로 표시한다(알림 없음).
// 사람이 그 뒤 공통 등급을 고친 기사(_urFb)는 「재보도로 내림」이 아니다. 내리기 전 등급은 공용 도우미
// UrgencyRules.preLowerLevel(= Python pre_lower_level, 케이스 tests/fixtures/urgency_prelower_cases.json)로만 읽는다.
function _isRepeatLowered(n) {
  return !!n && n.urgency_lowered_by === (UrgencyRules.LOWERED_REPEAT || 'repeat')
    && (n._common || n.importance || n.urgency) === '보통' && !_urFb.has(String(n.id));
}
// 대표 기사 id → 그 기사에 묶여 내려간 재보도 수(불러온 목록 기준). 목록 구성·담당자 수정 집합이 바뀔 때만 다시 센다
var _repeatMemo = { key: null, counts: {}, any: false };
function _repeatInfo() {
  var key = _newsCacheVer + ':' + _urFb.size + ':' + newsDataCache.length;
  if (_repeatMemo.key !== key) {
    var counts = {}, any = false;
    newsDataCache.forEach(function(n) {
      if (!_isRepeatLowered(n)) return;
      any = true;
      if (n.urgency_event_of) counts[String(n.urgency_event_of)] = (counts[String(n.urgency_event_of)] || 0) + 1;
    });
    _repeatMemo = { key: key, counts: counts, any: any };
  }
  return _repeatMemo;
}
function _repeatCountHtml(n) {
  var c = _repeatInfo().counts[String(n.id)] || 0;
  return c ? '<span title="이 기사에 묶여 알림 없이 보통으로 저장된 재보도 수 — 「♻️ 재보도로 내림」 칩에서 함께 볼 수 있습니다" '
    + 'style="font-size:10px;color:var(--text-tertiary);flex-shrink:0;white-space:nowrap">♻️ 재보도 ' + c + '건</span>' : '';
}

function _newsAbsorb(rows) {
  // 중복 없이 합치고 최신순 정렬 + 중요도 분류. 잠금 기사 별도 조회분도 이 경로로 들어온다(#38).
  var seen = new Set();
  newsDataCache.forEach(function(n) { seen.add(n.id); });
  (rows || []).forEach(function(n) {
    if (seen.has(n.id)) return;
    seen.add(n.id);
    _overlayItem(n);   // n._common = 공통값, n._importance = 보이는 등급(팀 층이 있으면 덧씌운 값, #250)
    newsDataCache.push(n);
  });
  newsDataCache.sort(function(a, b) { return (b.published_at || '').localeCompare(a.published_at || ''); });
  _newsCacheVer++;   // 목록 구성이 바뀜 — 묶음 캐시 무효화(#130)
}

function _newsLoadingNote(msg) {
  var el = document.getElementById('news-loading-note');
  if (!el) return;
  el.textContent = msg || '';
  el.style.display = msg ? 'inline' : 'none';
}

async function loadNews(force) {
  if (!sb) return;
  // 이미 전량 받아 뒀으면 다시 받지 않는다 (2026-09-15, #170-보론7).
  // `go('news')`는 탭을 옮길 때마다 불린다 — 종전에는 그때마다 11,869행(8.2MB)을 다시 받았고,
  // 2단계 로드가 들어온 뒤로는 캐시가 잠시 1,000행으로 줄어 **정부 보도자료 탭이 3건만 보이는**
  // 눈에 띄는 증상까지 생겼다(실측). 새로고침 버튼은 force=true로 부른다(smartRefresh).
  if (_newsFullLoaded && !force && newsDataCache.length) { renderNewsList(); return; }
  if (_newsFillPromise && !force) { renderNewsList(); return; }   // 2단계 진행 중이면 그 결과를 기다린다
  try {
    var PAGE = 1000, MAX_PAGES = 60;   // 안전장치: 60,000행(60일 보존 기준 여유 3배)
    // ── 1단계: 최신 1페이지 + 총 건수 (요청 1회) ──
    // 정렬 끝의 id는 빼지 말 것 — 발표 시각이 같은 기사가 4,141행(09-26 실측)이라 시각만으로는
    // 페이지마다 순서가 달라져 경계에서 기사가 빠지거나 겹친다(#233). 1·2단계 정렬은 반드시 같게.
    var first = await sb.from('news_feed').select(NEWS_LIST_COLS, { count: 'exact' })
      .order('published_at', { ascending: false, nullsFirst: false }).order('id', { ascending: false })
      .range(0, PAGE - 1);
    if (first.error) throw first.error;
    newsDataCache = [];
    _newsFullLoaded = false;
    _newsAbsorb(first.data || []);
    renderNewsList();                       // ← 여기서 화면이 뜬다
    loadUrgencySources(force);              // 상세의 등급 출처 표시(규칙 note·담당자 수정) — 화면을 막지 않고 뒤에서(#216)

    var total = first.count || newsDataCache.length;
    var pages = Math.ceil(total / PAGE);
    if (pages > MAX_PAGES) {
      // 자르되 조용히 넘어가지 않는다 — 여기 걸리면 보존기간·수집량을 다시 봐야 한다
      console.warn('[뉴스] 총 ' + total + '행이 안전상한(' + (MAX_PAGES * PAGE) + ')을 넘어 일부만 로드합니다');
      pages = MAX_PAGES;
    }
    if (pages <= 1) {
      // 잠금 기사만 보강하고 끝 (전량 조회가 잘려도 잠금분은 항상 포함 — #38)
      _newsFullLoaded = true;
      _newsLoadingNote('');
      return;
    }

    // ── 2단계: 나머지 페이지 + 잠금 기사, 화면을 막지 않고 뒤에서 ──
    _newsLoadingNote('전체 ' + total.toLocaleString('ko-KR') + '건 불러오는 중… (검색·필터는 최신분부터 적용)');
    var reqs = [];
    for (var p = 1; p < pages; p++) {
      reqs.push(sb.from('news_feed').select(NEWS_LIST_COLS)
        .order('published_at', { ascending: false, nullsFirst: false }).order('id', { ascending: false })
        .range(p * PAGE, p * PAGE + PAGE - 1));
    }
    reqs.push(sb.from('news_feed').select(NEWS_LIST_COLS).eq('locked', true).limit(500));
    _newsFillPromise = Promise.all(reqs).then(function(resps) {
      var rest = [];
      resps.forEach(function(r) {
        if (r.error) throw r.error;
        rest = rest.concat(r.data || []);
      });
      _newsAbsorb(rest);
      _newsFullLoaded = true;
      _newsLoadingNote('');
      renderNewsList();
    }).catch(function(e) {
      console.warn('[뉴스] 나머지 로드 실패:', e);
      _newsLoadingNote('전체를 불러오지 못했습니다 — 최신 ' + newsDataCache.length.toLocaleString('ko-KR') + '건만 보고 있습니다. 새로고침을 눌러 주세요.');
    }).finally(function() { _newsFillPromise = null; });
  } catch(e) {
    console.warn('News load error:', e);
    var el = document.getElementById('news-list');
    if (el) el.innerHTML = '<div style="color:var(--text-secondary);padding:20px;text-align:center;font-size:12px">뉴스 로드 실패: ' + escHtml(e.message || String(e)) + '</div>';
  }
}

// ── 뉴스 그룹핑 유틸 ─────────────────────────────────────
var _newsGroupOpen = {};
// 묶음 결과 캐시 + 점진 렌더(2026-09-07, #130). 같은 조건(캐시 세대·필터·검색)이면 묶음을 다시
// 계산하지 않고, 처음엔 NEWS_RENDER_STEP 그룹만 그린 뒤 '더 보기'로 이어 붙인다 — 1만 건을 한 번에
// 그리면 HTML 조립·삽입만 1.7초(실측). 캐시 세대(_newsCacheVer)는 목록 구성이 바뀔 때만 올린다.
var _newsGroupMemo = { key: null, groups: [] };
var _newsCacheVer = 0;
var NEWS_RENDER_STEP = 300;
var _newsRenderLimit = NEWS_RENDER_STEP;
function showMoreNews() { _newsRenderLimit += NEWS_RENDER_STEP; renderNewsList(); }

function _extractKeywords(title) {
  var stopwords = ['관련','대한','위한','통해','대해','기반','위해','이후','이전',
    '지난','오는','올해','내년','지금','현재','새로운','이번','해당','추진',
    '강화한다','강화하는','나선다','밝혔다','위해서'];
  // 한글 단어 추출 (2글자 이상)
  var words = title.match(/[가-힣]{2,}/g) || [];
  // 숫자+한글 혼합 추출 후 조사 제거 (예: 6300개로 → 6300개)
  var mixed = (title.match(/[0-9]+[가-힣]+/g) || []).map(function(w){
    return w.replace(/(으로|에서|부터|까지|로서|로는|로도|에는|에도|이나|이며|이고|로|을|를|이|가|은|는|의|에|과|와|도|만)$/, '');
  });
  // 지명 정규화: '제주도' → '제주', '서울시' → '서울'
  var normalized = words.map(function(w){
    return w.replace(/([가-힣]{2,})(도|시|군|구|광장)$/, '$1');
  });
  var all = normalized.concat(mixed);
  return all.filter(function(w){ return !stopwords.includes(w) && w.length >= 2; });
}

function _titleSimilarity(t1, t2) {
  var k1 = _extractKeywords(t1);
  var k2 = _extractKeywords(t2);
  if (!k1.length || !k2.length) return 0;
  var shared = k1.filter(function(w){ return k2.includes(w); });
  // 공유 키워드 1개만으로는 그룹핑하지 않음 — '기지국' 같은 흔한 도메인 단어가
  // 서로 다른 주제(광화문 행사 vs 폐기지국 재활용)를 한 그룹으로 잇는 오류 방지 (2026-06-12)
  if (shared.length < 2) return 0;
  return shared.length / Math.max(k1.length, k2.length);
}

// ── 사건 라벨(news_feed.event) 유사도 ───────────────────
// 라벨은 Haiku 선별이 기사마다 붙이는 "사건 한 줄"이다(예: 'SKT 1~7월 번호이동 순증 1위').
// 완전 일치로 비교하지 않는 이유: 선별은 35건씩 배치로 돌아서, 같은 사건이라도 배치가 다르면
// 표현이 어긋난다('SKT …' vs 'SK텔레콤 …', 수치를 넣은 것과 뺀 것). 그래서 글자 2-gram으로 잰다 —
// 단어 단위로 세면 'SKT'와 'SK텔레콤'이 완전 남남이 되고, 라벨이 짧아 표본도 부족하다.
function _eventBigrams(s) {
  var t = String(s || '').toLowerCase().replace(/[^0-9a-z가-힣]/g, '');
  var out = [];
  for (var i = 0; i + 1 < t.length; i++) out.push(t.slice(i, i + 2));
  return out;
}

// 겹침 계수(교집합 / 짧은 쪽 길이). Dice(2·교집합/합)를 쓰지 않는 이유는 실측 때문이다 —
// 같은 사건이라도 한 라벨은 수치를 담고 다른 라벨은 안 담아 길이가 두 배씩 벌어지는데,
// Dice는 그 길이 차이를 유사도 하락으로 계산해 버린다. 2026-08-03 실측에서 Dice는
// 같은 사건 최저 0.41 / 다른 사건 최고 0.42로 구간이 겹쳐 임계를 그을 자리가 없었고,
// 겹침 계수는 같은 사건 최저 0.47 / 다른 사건 최고 0.43으로 갈라졌다.
function _eventSimilarity(e1, e2) {
  var a = _eventBigrams(e1), b = _eventBigrams(e2);
  if (!a.length || !b.length) return 0;
  var bag = {};
  b.forEach(function(g){ bag[g] = (bag[g] || 0) + 1; });
  var hit = 0;
  a.forEach(function(g){ if (bag[g] > 0) { bag[g]--; hit++; } });
  return hit / Math.min(a.length, b.length);
}

// 0.45: 2026-08-03 실측(1,438건·라벨 845건)으로 정했다. 임계를 낮춰 가며 실제로 붙은 라벨 쌍을
// 눈으로 전수 확인한 결과, 틀린 병합은 0.43 이하에서만 나왔다 —
// 「토스모바일 요금제 출시」↔「우리WON모바일 요금제 출시」 0.31,
// 「KT 개인정보 유출 과징금」↔「KT 5G 과장광고 소송 패소」 0.42(이번에 없애려는 다른 사건 연쇄가 바로 이것),
// 「이동통신3사 AI 요금제」↔「통신 3사 여름휴가 혜택」 0.31.
// 반대로 같은 사건인데 배치가 갈려 표현이 어긋난 쌍의 최저값이 0.47이었다
// (운영자가 지목한 「SKT 1~7월 번호이동 순증 15.7만명…」↔「SK텔레콤 번호이동 순증 1위」가 0.67).
// 0.43~0.47 사이가 비어 있어 그 골짜기 안에 0.45로 그었다.
// 제목 유사도 임계(0.15)와 값을 비교하지 말 것 — 제목 쪽은 키워드 비율, 이쪽은 글자 2-gram 겹침으로 척도가 다르다.
var EVENT_SIM_THRESHOLD = 0.45;

// 같은 날짜끼리만 묶이므로 날짜별로 먼저 나눈 뒤 날짜 안에서만 비교한다(2026-09-07, #130).
// 종전엔 안쪽 루프가 매번 전체를 훑는 O(n²)라 1만 건에서 12초(실측) — 중요도 클릭·기사 클릭마다
// 목록을 다시 그리면서 화면이 멈춘 원인. 결과(그룹 구성·순서)는 종전과 같다.
function _groupNews(items) {
  var byDate = {}, order = [];
  for (var i = 0; i < items.length; i++) {
    var d = (items[i].published_at || items[i].created_at || '').slice(0, 10);
    if (!byDate[d]) { byDate[d] = []; order.push(d); }
    byDate[d].push(items[i]);
  }
  var groups = [];
  order.forEach(function(d) { _groupSameDay(byDate[d], groups); });
  return groups;
}
// 기사별 비교 재료(제목 키워드·사건 라벨 2-gram 주머니)를 한 번만 만들어 객체에 붙여 둔다 —
// 종전엔 쌍마다 정규식 추출을 다시 해 비교 1회에 10µs, 하루 500건이면 그날만 25만 쌍이었다.
function _newsFeat(n) {
  var f = n._feat;
  if (f && f.title === n.title && f.event === n.event) return f;
  var kw = _extractKeywords(n.title || '');
  var ev = (n.event || '').trim();
  var evBag = null, evLen = 0;
  if (ev) {
    var grams = _eventBigrams(ev); evLen = grams.length; evBag = {};
    grams.forEach(function(g) { evBag[g] = (evBag[g] || 0) + 1; });
  }
  f = { title: n.title, event: n.event, kw: kw, kwSet: new Set(kw), ev: ev, evBag: evBag, evLen: evLen,
        tags: (Array.isArray(n.tags) && n.tags.length) ? n.tags : null };
  n._feat = f;
  return f;
}
// _titleSimilarity·_eventSimilarity + 태그 겹침 조건과 같은 계산을 미리 만든 재료로 한다(결과 동일).
function _pairSimOk(a, b) {
  if (a.tags && b.tags && !a.tags.some(function(t) { return b.tags.includes(t); })) return false;
  if (a.ev && b.ev) {
    if (!a.evLen || !b.evLen) return false;
    var hit = 0;
    for (var g in a.evBag) { if (b.evBag[g]) hit += Math.min(a.evBag[g], b.evBag[g]); }
    return hit / Math.min(a.evLen, b.evLen) >= EVENT_SIM_THRESHOLD;
  }
  if (!a.kw.length || !b.kw.length) return false;
  var shared = 0;
  for (var i = 0; i < a.kw.length; i++) if (b.kwSet.has(a.kw[i])) shared++;
  if (shared < 2) return false;
  return shared / Math.max(a.kw.length, b.kw.length) >= 0.15;
}
function _groupSameDay(items, groups) {
  var used = {};
  var feats = items.map(_newsFeat);
  for (var i = 0; i < items.length; i++) {
    if (used[i]) continue;
    var group = [items[i]];
    used[i] = true;
    // 대표 기사(group[0])와 유사할 때만 추가 — 예전엔 '그룹 안 어느 하나와라도' 였는데
    // 그러면 A~B, B~C로 한 다리 건너 계속 이어붙어(연쇄 병합) 무관한 기사가 한 덩어리가 된다.
    // 2026-08-03 실측: 통신 뉴스가 '통신3사·요금제·출시' 같은 흔한 단어를 공유해
    // 번호이동·자급제 요금제·안테나 공급·5G 광고 위법이 91건 한 그룹으로 묶였다.
    // 분야 태그가 있으면 겹치는 것만 묶는다(둘 중 하나라도 미판정이면 제목 유사도만으로 판단).
    // 양쪽 다 사건 라벨이 있으면 라벨끼리 비교한다 — 같은 사건을 다룬 기사는 언론사마다
    // 제목 표현이 달라 단어 겹침으로는 잘 안 잡히지만, 라벨은 사실만 남긴 문장이라 수렴한다.
    // 한쪽이라도 라벨이 없으면(미판정·키워드 폴백·구 데이터) 종전대로 제목 유사도로 판단한다.
    // 비교 상대가 항상 대표 기사뿐이라 한 번만 훑으면 된다 — 멤버가 늘어도 판정이 바뀌지 않는다
    // (종전의 while(changed) 재순회는 결과가 같고 시간만 배로 들었다, 2026-09-07 #130).
    for (var j = 0; j < items.length; j++) {
      if (used[j]) continue;
      if (_pairSimOk(feats[i], feats[j])) { group.push(items[j]); used[j] = true; }
    }
    groups.push(group);
  }
}


function _groupTitle(items) {
  // 사건 라벨이 있으면 그룹에서 가장 많이 나온 라벨을 그룹 이름으로 쓴다.
  // 아래 단어 빈도 방식은 「요금제 출시 우리은행 관련」처럼 조각난 이름을 만들었다.
  // 동률이면 먼저 나온 것 — 목록이 최신순이라 대표 기사의 라벨이 뽑힌다.
  var evFreq = {}, bestEv = '', bestN = 0;
  items.forEach(function(n){
    var e = (n.event || '').trim();
    if (!e) return;
    evFreq[e] = (evFreq[e] || 0) + 1;
    if (evFreq[e] > bestN) { bestN = evFreq[e]; bestEv = e; }
  });
  if (bestEv) return bestEv;
  var allKw = [];
  items.forEach(function(n){ allKw = allKw.concat(_extractKeywords(n.title)); });
  var freq = {};
  allKw.forEach(function(w){ freq[w] = (freq[w]||0) + 1; });
  var top = Object.keys(freq).filter(function(w){ return freq[w] >= 2; })
    .sort(function(a,b){ return freq[b]-freq[a]; }).slice(0,3);
  return top.length ? top.join(' ') + ' 관련' : items[0].title.slice(0,20) + '…';
}

function toggleNewsGroup(gid) {
  _newsGroupOpen[gid] = !_newsGroupOpen[gid];
  var body = document.getElementById('ng-body-' + gid);
  var icon = document.getElementById('ng-icon-' + gid);
  if (body) body.style.display = _newsGroupOpen[gid] ? 'block' : 'none';
  if (icon) icon.style.transform = _newsGroupOpen[gid] ? 'rotate(180deg)' : '';
}

// 목록 행 미리보기 — summary가 원칙이고, 없으면 사건 라벨(event)로 대체한다.
// '참고' 등급은 요약을 미리 만들지 않으므로(비용 절감 #82 — refetch_content.py) 폴백이 없으면
// 목록의 4분의 3이 제목만 남아 비어 보인다. 클릭하면 그 자리에서 요약이 생성된다(loadNewsSummary).
// content로 폴백하지 않는 이유: 목록 쿼리(NEWS_LIST_COLS)에 본문을 넣으면 페이지당 수백 KB가 더 실린다.
function newsPreviewHtml(n, cls, style) {
  var t = (n.summary || '').trim() || (n.event || '').trim();
  if (!t) return '';
  return '<div' + (cls ? ' class="' + cls + '"' : '') + ' style="' + style + '">'
       + escHtml(t.slice(0, 80)) + (t.length > 80 ? '…' : '') + '</div>';
}

function _renderSingleItem(n) {
  var rule = IMPORTANCE_RULES[n._importance] || IMPORTANCE_RULES['참고'];
  var date = new Date(n.published_at || n.created_at).toLocaleDateString('ko-KR', {year:'numeric', month:'2-digit', day:'2-digit'});
  var isSelected = String(n.id) === String(selectedNewsId);
  // 외부 API 유래 필드(title/summary/source/url)는 innerHTML 삽입 전 반드시 escHtml/safeUrl (XSS 차단, #61)
  var safeU = safeUrl(n.url);
  var urlIcon = safeU
    ? ' <a href="' + safeU + '" target="_blank" onclick="event.stopPropagation()" style="color:var(--accent);font-size:11px;vertical-align:middle"><i class="ti ti-external-link"></i></a>'
    : '';
  // 잠금·삭제 아이콘은 관리자에게만(F1, 10-04 임시 계정 시험 — 팀원에게도 보여 누르면 안내창만 떴다). data-admin-only라
  // 로그인·로그아웃 때 applyAuthUI가 다시 그리지 않고 켜고 끈다. 관문은 여전히 DB(news_feed_edit_guard·삭제 정책)
  var adminDisp = canEditNews() ? '' : 'display:none;';
  var lockIcon = ' <span data-admin-only onclick="event.stopPropagation();toggleNewsLock(\'' + n.id + '\')" ' +
    'title="' + (n.locked ? '잠금 해제 (해제 시 60일 경과 후 삭제됨)' : '잠금 (60일이 지나도 삭제되지 않음)') + '" ' +
    'style="' + adminDisp + 'cursor:pointer;font-size:11px;vertical-align:middle;color:' + (n.locked ? 'var(--accent)' : 'var(--text-tertiary)') + ';opacity:' + (n.locked ? '1' : '.4') + '">' +
    '<i class="ti ti-' + (n.locked ? 'lock' : 'lock-open') + '"></i></span>';
  var delIcon = ' <span data-admin-only onclick="event.stopPropagation();deleteNewsItem(\'' + n.id + '\')" ' +
    'title="기사 삭제" ' +
    'style="' + adminDisp + 'cursor:pointer;font-size:11px;vertical-align:middle;color:var(--text-tertiary);opacity:.4">' +
    '<i class="ti ti-trash"></i></span>';
  return '<div class="news-item" data-nid="' + escHtml(String(n.id)) + '" onclick="showNewsDetail(\'' + n.id + '\')" style="cursor:pointer;border-left:' + rule.border + ';' + (isSelected ? 'background:var(--bg-secondary);border-radius:var(--radius-md)' : '') + '">' +
    '<div class="news-dot ' + (n.is_read ? 'dot-read' : 'dot-new') + '"></div>' +
    '<div style="flex:1;min-width:0;overflow:hidden">' +
      '<div class="news-item-header" style="display:flex;align-items:center;gap:5px;margin-bottom:3px;flex-wrap:wrap">' +
        '<span style="font-size:10px;font-weight:700;color:' + rule.color + ';background:' + rule.bg + ';padding:1px 7px;border-radius:4px;flex-shrink:0">' + rule.label + '</span>' +
        '<span style="font-size:11px;color:var(--text-tertiary);flex-shrink:0">' + date + '</span>' +
        _repeatCountHtml(n) +
        (n.source ? '<span class="news-item-source" style="font-size:10px;color:var(--text-tertiary);margin-left:auto;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:90px">' + escHtml(n.source) + '</span>' : '') +
      '</div>' +
      '<div class="news-title" style="font-size:13px;line-height:1.5;word-break:break-word;overflow-wrap:break-word">' + escHtml(n.title) + urlIcon + lockIcon + delIcon + '</div>' +
      newsPreviewHtml(n, 'news-meta', 'margin-top:3px;font-size:11px;overflow:hidden;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;color:var(--text-tertiary)') +
    '</div>' +
  '</div>';
}

function renderNewsList() {
  // 「♻️ 재보도로 내림」 칩(2026-12-10) — 그런 기사가 하나라도 있을 때만 보인다(없으면 화면이 종전과 같다)
  var repChip = document.getElementById('news-filter-repeat');
  if (repChip) repChip.style.display = (currentNewsFilter === '재보도' || _repeatInfo().any) ? '' : 'none';
  var data;
  if (currentNewsFilter === '전체') data = newsDataCache;
  else if (currentNewsFilter === '재보도') {
    // 재보도로 내린 기사 + 그 사건의 대표 — 잘못 묶인 것을 대표와 나란히 보고 고친다(긴급으로 올리면 다음 수집에 구독자에게 나간다)
    var repCounts = _repeatInfo().counts;
    data = newsDataCache.filter(function(n) { return _isRepeatLowered(n) || !!repCounts[String(n.id)]; });
  } else data = newsDataCache.filter(function(n) { return n._importance === currentNewsFilter; });

  // 소스 타입 필터
  if (currentNewsSourceType === 'gov') {
    data = data.filter(isGovFeedItem);
    // 기관 필터 칩 렌더(전체 정부 데이터 기준 건수) 후 선택 기관만 남긴다 — 재조회 없음
    renderGovAgencyTabs(data);
    if (currentGovAgency !== '전체') {
      data = data.filter(function(n) { return govAgencyOf(n.source, n.category) === currentGovAgency; });
    }
  } else if (currentNewsSourceType === 'media') {
    hideGovAgencyTabs();
    data = data.filter(function(n) { return !isGovFeedItem(n); });
  } else {
    hideGovAgencyTabs();
  }

  // 검색어 필터 (제목·요약·출처, 대소문자 무시) — 중요도·소스 필터와 AND 결합.
  // 기관 칩 건수(renderGovAgencyTabs)에는 영향을 주지 않도록 맨 마지막에 적용한다.
  if (currentNewsSearch) {
    var q = currentNewsSearch.toLowerCase();
    // 기관명 별칭(#154): '방미통위'로 치면 '방통위' 제목 기사도, 그 반대도 잡히게 OR 로 넓힌다
    var qs = [q];
    var AGENCY_ALIASES = ['방송미디어통신위원회', '방송통신위원회', '방미통위', '방통위'];
    if (AGENCY_ALIASES.indexOf(q) !== -1) qs = AGENCY_ALIASES.slice();
    data = data.filter(function(n) {
      var hay = ((n.title || '') + '\n' + (n.summary || '') + '\n' + (n.source || '')).toLowerCase();
      return qs.some(function(k) { return hay.indexOf(k) !== -1; });
    });
  }

  var sorted = data.slice().sort(function(a, b) {
    return new Date(b.published_at || b.created_at) - new Date(a.published_at || a.created_at);
  });

  // F3 — 사용자가 조건을 바꾼 뒤 첫 그리기에서만: 열린 기사가 새 목록에 없으면 상세를 닫는다(_newsCheckSelected 주석)
  if (_newsCheckSelected) {
    _newsCheckSelected = false;
    if (selectedNewsId != null && !sorted.some(function(n) { return String(n.id) === String(selectedNewsId); })) closeNewsDetail();
  }

  var listEl = document.getElementById('news-list');
  if (!listEl) return;

  if (sorted.length === 0) {
    listEl.innerHTML = '<div style="color:var(--text-secondary);padding:24px;text-align:center;font-size:12px">' +
      (currentNewsSearch ? '검색 결과 없음 — “' + escHtml(currentNewsSearch) + '”' : '조건에 맞는 뉴스가 없습니다.') + '</div>';
    return;
  }

  // 정부 보도자료·공지사항은 그룹핑 없이 개별 표시
  var gkey = [_newsCacheVer, currentNewsFilter, currentNewsSourceType, currentGovAgency, currentNewsSearch, sorted.length].join('');
  if (_newsGroupMemo.key !== gkey) {
    _newsGroupMemo = { key: gkey, groups: currentNewsSourceType === 'gov' ? sorted.map(function(n){ return [n]; }) : _groupNews(sorted) };
    _newsRenderLimit = NEWS_RENDER_STEP;   // 조건이 바뀌면 처음부터
  }
  var groups = _newsGroupMemo.groups;
  var shown = groups.slice(0, _newsRenderLimit);
  var html = '';

  shown.forEach(function(group, gi) {
    if (group.length === 1) {
      html += _renderSingleItem(group[0]);
    } else {
      var gid = 'g-' + String(group[0].id);
      var isOpen = !!_newsGroupOpen[gid];
      var gtitle = _groupTitle(group);
      var date = (group[0].published_at || group[0].created_at || '').slice(0, 10);
      // 묶음 표시는 구성원의 **내리기 전** 최고 등급으로(2026-12-10) — 재보도로 내린 기사가 든 묶음은 긴급 사건이었다
      var hasUrgent = group.some(function(n){ return n._importance === '긴급' || _isRepeatLowered(n); });
      var badgeColor = hasUrgent ? 'color:#c53030;background:#fff5f5' : 'color:var(--text-secondary);background:var(--bg-secondary)';
      html += '<div style="border:0.5px solid var(--border-secondary);border-radius:var(--radius-md);margin:4px 0;overflow:hidden">' +
        '<div onclick="toggleNewsGroup(\'' + gid + '\')" style="display:flex;align-items:center;gap:8px;padding:9px 12px;background:var(--bg-secondary);cursor:pointer;user-select:none">' +
          '<i class="ti ti-news" style="font-size:14px;color:var(--text-tertiary);flex-shrink:0"></i>' +
          '<span style="font-size:13px;font-weight:500;color:var(--text-primary);flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">' + escHtml(gtitle) + '</span>' +
          '<span style="font-size:11px;padding:1px 7px;border-radius:8px;flex-shrink:0;' + badgeColor + '">' + group.length + '건</span>' +
          '<span style="font-size:11px;color:var(--text-tertiary);flex-shrink:0">' + date + '</span>' +
          '<i id="ng-icon-' + gid + '" class="ti ti-chevron-down" style="font-size:14px;color:var(--text-tertiary);flex-shrink:0;transition:transform .2s;' + (isOpen ? 'transform:rotate(180deg)' : '') + '"></i>' +
        '</div>' +
        '<div id="ng-body-' + gid + '" style="display:' + (isOpen ? 'block' : 'none') + ';padding:0 12px;border-top:0.5px solid var(--border-tertiary)">' +
          group.map(function(n) {
            var rule = IMPORTANCE_RULES[n._importance] || IMPORTANCE_RULES['참고'];
            var safeU = safeUrl(n.url);
            var urlIcon = safeU ? ' <a href="' + safeU + '" target="_blank" onclick="event.stopPropagation()" style="color:var(--accent);font-size:11px"><i class="ti ti-external-link"></i></a>' : '';
            return '<div data-nid="' + escHtml(String(n.id)) + '" onclick="showNewsDetail(\'' + n.id + '\')" style="display:flex;align-items:flex-start;gap:8px;padding:8px 0;border-bottom:0.5px solid var(--border-tertiary);cursor:pointer">' +
              '<div class="news-dot ' + (n.is_read ? 'dot-read' : 'dot-new') + '" style="flex-shrink:0;margin-top:4px"></div>' +
              '<span style="font-size:12px;font-weight:700;color:' + rule.color + ';background:' + rule.bg + ';padding:1px 6px;border-radius:4px;flex-shrink:0">' + rule.label + '</span>' +
              '<div style="flex:1;min-width:0;overflow:hidden">' +
                '<div style="font-size:13px;color:var(--text-primary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap">' + escHtml(n.title) + urlIcon + '</div>' +
                newsPreviewHtml(n, '', 'margin-top:2px;font-size:11px;color:var(--text-tertiary);overflow:hidden;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical') +
              '</div>' +
              _repeatCountHtml(n) +
              '<span style="font-size:11px;color:var(--text-tertiary);flex-shrink:0;margin-left:8px">' + escHtml(n.source||'') + '</span>' +
              '<span data-admin-only onclick="event.stopPropagation();deleteNewsItem(\'' + n.id + '\')" title="기사 삭제" style="' + (canEditNews() ? '' : 'display:none;') + 'cursor:pointer;font-size:11px;color:var(--text-tertiary);opacity:.5;flex-shrink:0;margin-left:6px"><i class="ti ti-trash"></i></span>' +
            '</div>';
          }).join('') +
        '</div>' +
      '</div>';
    }
  });

  if (groups.length > shown.length) {
    html += '<div style="text-align:center;padding:10px 0"><button class="btn" onclick="showMoreNews()" style="font-size:12px;padding:6px 16px">' +
      '<i class="ti ti-chevron-down"></i> 더 보기 (' + (groups.length - shown.length) + '개 남음)</button></div>';
  }
  var groupCount = groups.filter(function(g){ return g.length > 1; }).length;
  var totalGrouped = groups.filter(function(g){ return g.length > 1; }).reduce(function(s,g){ return s+g.length; }, 0);
  if (groupCount > 0) {
    html += '<div style="font-size:11px;color:var(--text-tertiary);text-align:center;padding:8px 0">' +
      sorted.length + '건 중 ' + totalGrouped + '건 → ' + groupCount + '개 그룹으로 묶음</div>';
  }

  listEl.innerHTML = html;
}

// 뉴스 검색 입력 핸들러 — 200ms 디바운스 후 클라이언트 필터 재렌더 (서버 왕복 없음)
var _newsSearchTimer = null;
function onNewsSearchInput(value) {
  clearTimeout(_newsSearchTimer);
  _newsSearchTimer = setTimeout(function() {
    currentNewsSearch = (value || '').trim();
    _newsCheckSelected = true;   // F3
    renderNewsList();
  }, 200);
}

function filterNewsByImportance(el, importance) {
  document.querySelectorAll('#news-filter-tabs .tag').forEach(function(t) { t.classList.remove('selected'); });
  el.classList.add('selected');
  currentNewsFilter = importance;
  _newsCheckSelected = true;   // F3
  renderNewsList();
}

// ── 뉴스 상세 패널 ─────────────────────────────────────────
// ── 뉴스 잠금 토글 (locked=true면 60일 경과해도 삭제되지 않음) ──
async function toggleNewsLock(newsId) {
  if (!canEditNews()) { alert(newsEditGateMsg()); return; }
  var n = newsDataCache.find(function(x) { return String(x.id) === String(newsId); });
  if (!n || !sb) return;
  var newVal = !n.locked;
  n.locked = newVal;
  renderNewsList();
  // 모달 잠금 버튼이 열려 있으면 상태 갱신
  var btn = document.getElementById('lock-btn-' + newsId);
  if (btn) {
    btn.innerHTML = newVal ? '<i class="ti ti-lock"></i> 잠금됨' : '<i class="ti ti-lock-open"></i> 잠금';
    btn.style.color = newVal ? 'var(--accent)' : '';
  }
  try {
    await sb.from('news_feed').update({ locked: newVal }).eq('id', newsId);
  } catch(e) {
    n.locked = !newVal;
    renderNewsList();
    alert('잠금 변경 실패: ' + e.message);
  }
}

// ── 뉴스 기사 삭제 (news_feed 영구 삭제 + deleted_news 등록으로 재수집 방지) ──
async function deleteNewsItem(newsId) {
  if (!canEditNews()) { alert(newsEditGateMsg()); return; }
  var n = newsDataCache.find(function(x) { return String(x.id) === String(newsId); });
  if (!n || !sb) return;
  var msg = '이 기사를 삭제할까요?\n\n' + (n.title || '');
  if (n.locked) msg += '\n\n⚠️ 잠금된 기사입니다. 삭제하면 AI 자문에서도 더 이상 참조되지 않습니다.';
  if (!confirm(msg)) return;
  try {
    // 재수집 방지: 크롤러가 같은 URL·제목을 다시 저장하지 않도록 블록리스트 기록.
    // news_id(#239)는 사내 반입이 이 기록으로 사내 사본의 같은 기사를 지울 때 url 대신 정확히 맞추는 열쇠다.
    try {
      var dn = await sb.from('deleted_news').insert({ url: n.url || null, title: n.title || null, news_id: n.id || null });
      if (dn.error) console.warn('deleted_news 기록 실패(같은 기사 재수집될 수 있음):', dn.error);
    } catch(e2) { console.warn('deleted_news 기록 실패(같은 기사 재수집될 수 있음):', e2); }
    var resp = await sb.from('news_feed').delete().eq('id', newsId);
    if (resp.error) throw resp.error;
    newsDataCache = newsDataCache.filter(function(x) { return String(x.id) !== String(newsId); });
    _newsCacheVer++;   // 목록 구성이 바뀜 — 묶음 캐시 무효화
    if (String(selectedNewsId) === String(newsId)) {
      selectedNewsId = null;
      var panel = document.getElementById('news-detail-panel');
      if (panel) panel.style.display = 'none';
    }
    renderNewsList();
  } catch(e) {
    alert('기사 삭제 실패: ' + e.message);
  }
}

// ── 뉴스 편집 권한 (2026-09-08, #133) ──
// 중요도 변경·잠금·삭제는 **관리자만**(2026-09-13, #159 — 종전 '승인 계정'에서 축소).
// 이유: 중요도는 모든 이용자가 함께 보는 단일 값이고, 수정이 importance_feedback에 쌓여 이후 AI 판정까지
// 학습시킨다. 타 팀에 공유하면 그 팀 기준의 수정이 기술정책팀이 보는 값과 학습을 함께 흔든다.
// 팀별 중요도(team_urgency)가 준비되면 그때 다시 승인 계정에 열되, 값은 팀별로 갈라 저장한다.
// 화면 게이트는 안내용이고 실제 관문은 DB다 — news_feed_edit_guard 트리거가 importance·urgency·locked
// 컬럼 변경 시 is_admin()을 요구하고, 삭제·deleted_news·importance_feedback 쓰기는 정책이 관리자로 제한한다.
// (요약·영향분석 저장은 같은 news_feed UPDATE 통로지만 다른 컬럼이라 승인 계정 그대로 통과한다 — #153)
// 팀별 중요도(#250, 2026-09-27)가 들어와 승인 계정은 **자기 팀 값**(team_urgency)을 고친다 — 공통값은 여전히 관리자만.
function canEditNews() { return typeof isAdminUser === 'function' && isAdminUser(); }
function newsEditGateMsg() {
  if (!currentUser) return '공통 중요도·잠금·삭제는 관리자만 할 수 있습니다. 팀이 지정된 계정으로 로그인하면 기사 상세에서 「우리 팀 등급」을 고칠 수 있습니다.';
  return '공통 중요도·잠금·삭제는 관리자만 할 수 있습니다(모든 이용자·알림·브리핑이 함께 보는 값). 팀이 지정된 승인 계정은 기사 상세의 「우리 팀 등급」을 고칩니다 — 팀 지정은 관리자에게 요청해 주세요.';
}
function teamEditGateMsg() {
  if (!currentUser) return '우리 팀 등급은 로그인 후 고칠 수 있습니다.';
  if (!aiReady()) return aiGateMsg();
  if (myDivision()) return '실장 계정은 팀 등급을 보기만 합니다.';
  return '팀이 지정되지 않은 계정입니다 — 관리자에게 팀 지정을 요청해 주세요.';
}

// ── 긴급도 수정 셀렉터 HTML (뉴스 상세 모달) ──
function _impSelHtml(newsId, current) {
  var editable = canEditNews();
  return ['긴급', '보통', '참고'].map(function(v) {
    var r = IMPORTANCE_RULES[v] || {};
    var act = (current === v);
    return '<span ' + (editable ? 'onclick="setNewsImportance(\'' + newsId + '\',\'' + v + '\')" ' : 'title="' + escHtml(newsEditGateMsg()) + '" ') +
      'style="cursor:' + (editable ? 'pointer' : 'not-allowed') + ';font-size:10px;padding:2px 7px;border-radius:4px;white-space:nowrap;border:1px solid ' + (act ? r.color : 'var(--border-secondary)') + ';' +
      'color:' + (act ? '#fff' : 'var(--text-tertiary)') + ';background:' + (act ? r.color : 'transparent') + (editable ? '' : ';opacity:.6') + '">' + (v === '긴급' ? '중요' : v) + '</span>';
  }).join('') + (editable ? '' : '<span style="font-size:10px;color:var(--text-muted);margin-left:4px">🔒 관리자만 변경</span>');
}

// ── 긴급도 수동 수정 — importance_feedback에 기록되어 크롤러 분류가 학습됨 ──
async function setNewsImportance(newsId, newVal) {
  if (!canEditNews()) { alert(newsEditGateMsg()); return; }
  var n = newsDataCache.find(function(x) { return String(x.id) === String(newsId); });
  if (!n || !sb) return;
  // 공통값 기준(#250) — n._importance는 팀 층을 덧씌운 값일 수 있어 비교·학습 기록에 쓰지 않는다
  var oldVal = n._common || n.importance || n.urgency || '참고';
  if (oldVal === newVal) return;
  // 화면부터 바꾼다(낙관적 갱신, 2026-09-07, #130) — 종전엔 DB 왕복 3회(갱신·피드백 조회·기록)를
  // 기다린 뒤에야 목록을 다시 그려 클릭 반응이 늦었다. DB가 실패하면 되돌리고 알린다.
  var apply = function(v) {
    n.importance = v; n.urgency = v;
    _overlayItem(n);   // 팀 규칙 min은 공통값을 하한 기준으로 쓰므로 팀이 보는 값도 다시 계산
    if (currentNewsFilter !== '전체') _newsCacheVer++;   // 필터 목록에서 빠지므로 묶음 캐시 무효화
    renderNewsList();
    _refreshNewsGradeUI(newsId);
  };
  apply(newVal);
  try {
    var ur = await sb.from('news_feed').update({ importance: newVal, urgency: newVal })
      .eq('id', newsId).select('id,importance');
    if (ur.error) throw new Error('news_feed 업데이트 실패: ' + ur.error.message);
    if (!ur.data || ur.data.length === 0) throw new Error('news_feed 업데이트 실패: 대상 행을 찾지 못함');
  } catch(e) {
    apply(oldVal);
    alert('긴급도 수정 실패: ' + e.message);
    return;
  }
  // 피드백 기록 — ai_importance는 최초 AI 판정값 보존 (공통 행 = team_id null, news_id당 1행).
  // team_id is null 조건을 빼면 같은 기사의 팀 행(#250 — 유일 제약이 (news_id, team_id))까지 함께 고친다.
  // 공통값은 이미 저장됐으므로 여기서 실패해도 화면을 되돌리지 않고 알리기만 한다(#226 — 오류를 삼키지 않는다).
  try {
    var fb = { title: n.title || '', summary: (n.summary || '').slice(0, 300),
               user_importance: newVal, updated_at: new Date().toISOString() };
    var ex = await sb.from('importance_feedback').select('id').eq('news_id', newsId).is('team_id', null).limit(1);
    if (ex.error) throw ex.error;
    var fw;
    if (ex.data && ex.data.length > 0) {
      fw = await sb.from('importance_feedback').update(fb).eq('id', ex.data[0].id).select('id');
    } else {
      fb.news_id = newsId;
      // 재보도로 내린 기사(urgency_lowered_by 'repeat')를 처음 고칠 때는 **내리기 전 등급**을 적는다(2026-12-10) — 저장값(보통)을
      // 적으면 「AI 긴급 → 사람 내림」 학습 목록에서 빠지거나, 긴급으로 올렸을 때 「AI 보통 → 사람 긴급」 사례로 뒤집혀 들어간다.
      // 공통 행이 아직 없으므로 사람 수정 없음(false). 그 밖의 기사는 종전대로 고치기 직전 공통값.
      fb.ai_importance = UrgencyRules.preLowerLevel ? UrgencyRules.preLowerLevel(oldVal, n.urgency_lowered_by, false) : oldVal;
      fw = await sb.from('importance_feedback').insert(fb).select('id');
    }
    if (fw.error) throw fw.error;
    if (!fw.data || !fw.data.length) throw new Error('기록된 행이 없음(권한 확인)');
    _urFb.add(String(newsId)); _urRefreshSource(newsId);   // 등급 출처 → 담당자 수정(#216)
  } catch(e3) {
    console.warn('[중요도] 학습 기록(importance_feedback) 실패:', e3);
    alert('공통 등급은 저장됐지만 학습 기록(importance_feedback) 저장에 실패했습니다: ' + ((e3 && e3.message) || e3));
  }
  // 당일 브리핑에 포함된 기사면 브리핑 원문의 🔴 표시도 동기화 — 화면을 막지 않고 뒤에서. 브리핑은 공통값만(#250)
  syncBriefingUrgency(newsId, newVal).catch(function(e2) { console.warn('[브리핑 동기화] 실패(무시):', e2); });
}

// ── 긴급도 수정 → 당일 브리핑 원문 🔴 동기화 ──
// 기사가 오늘 daily_briefings에 [ID:..]로 포함돼 있으면, 긴급 지정 시 해당 줄에 🔴 추가,
// 긴급 해제 시 🔴 제거. 화면이 열려 있으면 즉시 갱신. (이미 발송된 이메일·텔레그램은 소급 불가)
async function syncBriefingUrgency(newsId, newVal) {
  if (!sb) return;
  var todayKst = new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 10);
  var resp = await sb.from('daily_briefings').select('content').eq('briefing_date', todayKst).limit(1);
  if (resp.error || !resp.data || resp.data.length === 0) return;
  var content = resp.data[0].content || '';
  var tag = '[ID:' + newsId + ']';
  if (content.indexOf(tag) === -1) return; // 오늘 브리핑에 없는 기사
  var lines = content.split('\n');
  var changed = false;
  for (var i = 0; i < lines.length; i++) {
    if (lines[i].indexOf(tag) === -1) continue;
    if (newVal === '긴급' && lines[i].indexOf('🔴') === -1) {
      lines[i] = lines[i].replace(/^(\s*•\s*)/, '$1🔴 ');
      changed = true;
    } else if (newVal !== '긴급' && lines[i].indexOf('🔴') !== -1) {
      lines[i] = lines[i].replace(/🔴\s*/, '');
      changed = true;
    }
    break;
  }
  if (!changed) return;
  var ur = await sb.from('daily_briefings').update({ content: lines.join('\n') }).eq('briefing_date', todayKst);
  if (!ur.error) {
    console.log('[브리핑 동기화] 당일 브리핑 🔴 표시 갱신:', newVal);
    var listEl = document.getElementById('briefing-list');
    if (listEl && listEl.innerHTML) loadBriefing();
  }
}

// ════════════════════════════════════════════
//  긴급도 낱말 규칙 (#216, 2026-09-25) — 출처 표시 + 규칙 편집기
//  크롤러가 표 urgency_rules(공통 = team_id null)의 규칙을 제목 + 네이버 요약에 돌려 저장값을 정한다
//  (min = 하한, set = 지정, 첫 적중 규칙 하나가 정함, 적중 id는 news_feed.urgency_rule). 매처는
//  _shared/urgency_rules.js(UrgencyRules) — Python urgency_rules.py와 같은 케이스 파일로 검증한다.
//  편집기는 뉴스 화면 머리줄의 「긴급도 설정」 버튼이 여는 창(2026-09-25 운영자 결정 — 목록을 가리지 않게,
//  설정 탭은 관리자 전용이라 2단계 팀장이 못 들어오므로 설정 탭에 두지 않는다).
//  화면 게이트는 안내용이고 관문은 RLS(공통 = is_admin(), 팀 = 그 팀 승인 계정 전원 — #250 E2). 삭제는 없다 — 끄기(enabled=false)만.
//  탭(#250): 「공통」 = team_id null(관리자만 편집) / 「우리 팀(<팀>)」 = team_id = 내 팀(팀이 있는 승인 계정 누구나).
//  팀 규칙은 저장하는 순간 불러온 기사에 다시 적용해 team_urgency에 쓴다(E4) — 공통 규칙은 다음 수집부터(종전 그대로).
// ════════════════════════════════════════════
var _urRules = [];              // 표 전체(공통·팀·꺼진 것 포함) — id→note 표시와 편집기 공용
// urgency_rules에서 읽는 칸(13칸) — updated_by는 빼고 쓴다. 칸을 늘리면 DB 칸 단위 GRANT(anon·authenticated)도 함께(#269)
var UR_RULE_COLS = 'id,team_id,position,mode,level,any_words,and_any,none_words,note,enabled,updated_at,sentence,sentence_rev';
var _urFb = new Set();          // 담당자가 중요도를 고친 news_id (importance_feedback)
var _urSrcPromise = null;
var _urEditing = null;          // 편집 중인 규칙 id (null = 새 규칙)
var _urFormOpen = false;
var _urTab = 'common';          // 편집기 탭 — 'common' | 'team'(#250)

// 편집 창 예시(placeholder)와 첫 줄 안내 — 탭마다 한 주제로 「말로 적기 → 이름 → ①②③ → AI 확인 조건」이 이어지게(#249 보론, 2026-09-27
// 운영자 요청: 두 칸 예시가 다른 주제라 어떻게 이어지는지 안 보였다). 공통 탭은 AI 확인 조건 칸이 없어(팀 규칙만, #251) 낱말로 끝나는 주제.
// 우리 팀 탭은 주제(낱말) + 성격(비판 — AI 확인 조건)으로 나뉘는 주제. _urRenderTabs가 칸에 넣는다
var UR_EXAMPLES = {
  common: {
    lead: '제목·요약에 정해 둔 낱말로 AI 등급(중요·보통·참고)을 바로잡습니다.',
    nl: '예: SKT나 통신3사가 국정감사 증인으로 나온다는 기사는 적어도 중요로',
    note: '예: 국정감사 증인·참고인(SKT·통신3사)',
    any: '예: SKT, SK텔레콤, 통신3사',
    and: '예:\n국감, 국정감사\n증인, 참고인, 출석',
    none: '예: 모의국감',
    sentence: ''
  },
  team: {
    lead: '제목·요약의 낱말(과 AI 확인 조건)로 우리 팀이 보는 등급을 정합니다.',   // 적용 범위는 머리줄(ur-scope)이 말한다
    nl: '예: 통신3사가 요금 담합이나 비싼 요금으로 비판받는 기사는 무조건 중요로',
    note: '예: 통신3사 요금·담합 비판',
    any: '예: 통신3사, 이통3사, 통신 3사',
    and: '예:\n요금, 담합, 장려금',
    none: '예: 프로모션, 신규 요금제',
    sentence: '예: 통신3사의 요금이나 담합을 문제 삼거나 비판하는 기사'
  }
};
// 「규칙 세부」 접기(#249 보론) — 새 규칙은 접혀 있다가 「규칙으로 바꾸기」가 채우면서 펼친다. 머리줄을 직접 누르면 AI 없이 직접 쓰기
function _urDetailOpen(open) {
  var d = document.getElementById('ur-f-detail');
  if (d) d.open = !!open;
}

function loadUrgencySources(force) {
  if (!sb) return Promise.resolve();
  if (_urSrcPromise && !force) return _urSrcPromise;
  _urSrcPromise = (async function() {
    // 칸 목록으로만 읽는다 — updated_by(계정 uuid)는 anon·authenticated에 닫혀 있어 '*'는 권한 오류(#269)
    var r = await sb.from('urgency_rules').select(UR_RULE_COLS).order('position').order('id');
    if (!r.error) _urRules = r.data || [];
    else console.warn('[긴급도 규칙] 조회 실패:', r.error.message);
    var fb = new Set(), PAGE = 1000;
    for (var p = 0; p < 20; p++) {
      // 공통 행만(team_id null = 관리자가 공통값을 고친 것, #250 E8) — 팀 행은 「우리 팀 수정」으로 따로 보인다
      var f = await sb.from('importance_feedback').select('news_id').is('team_id', null).order('id').range(p * PAGE, p * PAGE + PAGE - 1);
      if (f.error) { console.warn('[긴급도 규칙] 담당자 수정 조회 실패:', f.error.message); break; }
      (f.data || []).forEach(function(x) { if (x.news_id) fb.add(String(x.news_id)); });
      if (!f.data || f.data.length < PAGE) break;
    }
    _urFb = fb;
    // 팀 규칙 행은 '지금 규칙 정의'로 다시 계산하므로(effectiveTeamUrgency) 규칙을 새로 읽으면 덧씌우기도 다시(#250)
    if (_teamRowsMode) applyTeamOverlay();
  })().catch(function(e) { console.warn('[긴급도 규칙] 로드 실패:', e); _urSrcPromise = null; });
  return _urSrcPromise;
}

function _urLvLabel(v) { return v === '긴급' ? '중요' : v; }
// 화면 낱말(#249): min = 「적어도」, set = 「무조건」. 표 값(min/set·긴급)은 그대로 두고 보이는 말만 바꾼다
function _urModeLabel(mode, level) { return (mode === 'set' ? '무조건 ' : '적어도 ') + _urLvLabel(level); }
// 규칙 이름 = note의 ' — ' 앞부분(뒤는 메모). 목록 제목·기사 상세 「규칙: …」·미리보기 집계에 쓴다
function _urShortName(r) {
  var s = (r && (r.note || r.id)) || '';
  var i = s.indexOf(' — ');
  return i > 0 ? s.slice(0, i) : s;
}

// 상세 모달 배지 옆 — 이 등급이 어디서 왔나. 팀 층 보기(「등급 기준: 우리 팀/우리 실」)에서 팀 값이 공통과 다른 출처면
// 팀 이름표(_teamSourceHtml), 아니면 공통 이름표: 담당자 수정 > 규칙 > AI 판정
function _urgencySourceHtml(n) {
  if (!n) return '';
  if (n._teamEff && _gradeView !== 'common') {
    var t = _teamSourceHtml(n);
    if (t) return t;
  }
  return _commonSourceHtml(n);
}
function _commonSourceHtml(n) {
  if (!n) return '';
  var st = 'font-size:10px;color:var(--text-tertiary);white-space:nowrap';
  if (_urFb.has(String(n.id))) return '<span style="' + st + '" title="담당자가 직접 고친 값">· 담당자 수정</span>';
  // 재보도로 내림(2026-12-10) — 이미 알린 사건의 재보도라 보통으로 저장(알림 없음). 관리자가 긴급으로 올리면 구독자에게 나간다
  if (_isRepeatLowered(n)) {
    return '<span style="' + st + '" title="이미 알린 사건의 재보도로 보아 보통으로 저장했습니다(알림 없음). '
      + '새 소식이면 등급을 긴급으로 올리세요(관리자) — 다음 수집(10분 안)에 구독자에게 나갑니다.">· ♻️ 재보도로 내림</span>';
  }
  // 2차 확인(#268) — 1차 AI는 긴급, 두 번째 판정이 「타영역」으로 보아 보통으로 내렸다. 관리자가 긴급으로 올리면 구독자에게 나간다
  if (n.urgency_check_capped) {
    return '<span style="' + st + '" title="1차 AI는 긴급이었으나 2차 확인이 이동통신·통신정책 영역 밖으로 보아 보통으로 내렸습니다. '
      + '긴급이 맞으면 등급을 긴급으로 올리세요(관리자) — 다음 수집(10분 안)에 구독자에게 나갑니다.">· 🔽 2차 확인에서 내림</span>';
  }
  if (n.urgency_rule) {
    var rule = _urRules.find(function(x) { return x.id === n.urgency_rule; });
    var name = rule ? _urShortName(rule) : n.urgency_rule;
    var tip = rule ? (rule.note || rule.id) + ' (' + _urModeLabel(rule.mode, rule.level) + ')' : n.urgency_rule;
    return '<span style="' + st + '" title="긴급도 규칙 — ' + escHtml(tip) + '">· 규칙: ' + escHtml(name) + '</span>';
  }
  if (n.urgency || n.importance) return '<span style="' + st + '" title="수집 때 AI가 판정한 값">· AI 판정</span>';
  return '';
}

function _urRefreshSource(newsId) {
  var el = document.getElementById('imp-src-' + newsId);
  var n = newsDataCache.find(function(x) { return String(x.id) === String(newsId); });
  if (el) el.innerHTML = _urgencySourceHtml(n);
}

// ── 편집기 ──
function openUrgencyRules() {
  var m = document.getElementById('ur-modal');
  if (!m) return;
  m.style.display = 'flex';
  var list = document.getElementById('ur-list');
  if (list && !list.innerHTML) list.innerHTML = '<div style="font-size:12px;color:var(--text-tertiary);padding:8px 0">불러오는 중...</div>';
  _urRenderTabs();
  loadUrgencySources(true).then(renderUrgencyRules);
  if (_urTab === 'team') _urLoadTeamVerdicts();   // 우리 팀 탭이면 AI 문장 판정 기록(#251) — 첫 화면에는 조회하지 않는다
}
function closeUrgencyRules() {
  var m = document.getElementById('ur-modal');
  if (m) m.style.display = 'none';
  cancelUrgencyRuleEdit();
  _urMsg('');
}

// ── 편집기 탭 「공통 / 우리 팀(<팀>)」 (#250, 설계안 §10 E2) ──
// 지금 탭이 목록(team_id null ↔ 내 팀), 편집 권한(공통 = 관리자 / 팀 = 팀이 있는 승인 계정), 새 규칙의 team_id,
// 순서 안내, 미리보기, 저장 뒤 동작(팀 = 즉시 재적용)을 정한다. 실장·팀 없는 계정은 공통 탭만(보기).
function _urCanEdit() { return _urTab === 'team' ? teamEditor() : isAdminUser(); }
function _urTabRules() {
  var tid = myTeamId();
  return _urRules.filter(function(r) {
    return _urTab === 'team' ? (tid != null && r.team_id != null && Number(r.team_id) === tid) : r.team_id == null;
  });
}
function switchUrgencyTab(tab) {
  if (tab === 'team' && !teamEditor()) { _urMsg(teamEditGateMsg(), true); return; }
  tab = tab === 'team' ? 'team' : 'common';
  if (tab === _urTab) return;
  cancelUrgencyRuleEdit();
  _urTab = tab;
  _urMsg('');
  renderUrgencyRules();
  if (tab === 'team') _urLoadTeamVerdicts();
}
function _urRenderTabs() {
  if (_urTab === 'team' && !teamEditor()) _urTab = 'common';
  var team = _urTab === 'team';
  var box = document.getElementById('ur-tabs');
  if (box) {
    var tab = function(key, label, title) {
      return '<span class="tag' + (_urTab === key ? ' selected' : '') + '" style="cursor:pointer" title="' + escHtml(title) + '" onclick="switchUrgencyTab(\'' + key + '\')">' + label + '</span>';
    };
    box.innerHTML = tab('common', '공통', '모든 이용자·알림·브리핑이 보는 공통 등급 규칙' + (isAdminUser() ? '' : ' — 보기만(편집은 관리자)')) +
      (teamEditor()
        ? tab('team', '우리 팀(' + escHtml(myTeamName()) + ')', myTeamName() + ' 화면에만 적용되는 규칙 — 팀원 누구나 만들고 고칩니다')
        : '<span class="tag" style="opacity:.45;cursor:not-allowed" title="' + escHtml(myDivision() ? '실장 계정은 팀 규칙을 쓰지 않습니다(공통 탭 보기만)' : '팀이 지정된 승인 계정만 팀 규칙을 씁니다 — 팀 지정은 관리자에게') + '">우리 팀</span>');
  }
  var scope = document.getElementById('ur-scope');
  if (scope) scope.textContent = team ? myTeamName() + ' 화면에만 적용 · 공통값·알림·브리핑은 그대로' : '모든 이용자·알림·브리핑에 적용';
  var cn = document.getElementById('ur-common-note'); if (cn) cn.style.display = team ? 'none' : '';
  var tn = document.getElementById('ur-team-note'); if (tn) tn.style.display = team ? '' : 'none';
  var add = document.getElementById('ur-add-btn'); if (add) add.style.display = _urCanEdit() ? '' : 'none';
  // AI 확인 조건 칸(#251, 옛 이름 ④ AI 문장 조건)은 우리 팀 탭에서만 — 공통 규칙은 DB CHECK가 막는다(설계안 §10-2 C7). 값도 팀 탭에서만 보낸다(_urFormRow)
  var sr = document.getElementById('ur-f-sentence-row'); if (sr) sr.style.display = team ? '' : 'none';
  // 첫 줄 안내·예시·「주제는 낱말로, 성격은 AI 확인 조건으로」 안내 줄은 탭마다(#249 보론)
  var ex = UR_EXAMPLES[team ? 'team' : 'common'];
  var lead = document.getElementById('ur-lead'); if (lead) lead.textContent = ex.lead;
  var hint = document.getElementById('ur-f-nl-hint'); if (hint) hint.style.display = team ? '' : 'none';
  [['ur-f-nl', 'nl'], ['ur-f-note', 'note'], ['ur-f-any', 'any'], ['ur-f-and', 'and'], ['ur-f-none', 'none'], ['ur-f-sentence', 'sentence']].forEach(function(p) {
    var e = document.getElementById(p[0]); if (e) e.placeholder = ex[p[1]];
  });
  _urTeamCostRender();  _urTeamCriteriaRender();   // 우리 팀 기준문 보기(#270) — 우리 팀 탭에서만
  _urLoweredRender();   _urGradingRender();        // 이번 주 내린 공통 중요(§8)·채점 상자(#277 S3) — 우리 팀 탭에서만
  _urSaveGate();
}
// 로그인·로그아웃·팀 변경 뒤(applyAuthUI) — 탭·버튼을 새 권한에 맞추고, 편집 권한이 없어졌으면 폼을 닫는다
function _urAuthChanged() {
  _urRenderTabs();
  if (_urFormOpen && !_urCanEdit()) cancelUrgencyRuleEdit();
  var m = document.getElementById('ur-modal');
  if (m && m.style.display !== 'none' && m.style.display) {
    renderUrgencyRules();
    // 우리 팀 탭이 열려 있으면 판정 기록을 다시(#251) — 계정·팀이 바뀌었으면 _vdSync가 위에서 기록을 비웠다(같으면 2분 캐시)
    if (_urTab === 'team') _urLoadTeamVerdicts();
  }
}

function _urMsg(text, isError) {
  var el = document.getElementById('ur-msg');
  if (!el) return;
  el.style.display = text ? 'block' : 'none';
  el.textContent = text || '';
  el.style.color = isError ? '#ef4444' : 'var(--text-secondary)';
}

function _urChips(words) {
  return (words || []).map(function(w) {
    return '<span style="display:inline-block;font-size:10.5px;padding:1px 6px;margin:1px 2px;border-radius:4px;background:var(--bg-secondary);border:0.5px solid var(--border-secondary)">' + escHtml(w) + '</span>';
  }).join('');
}

function _urGroups(andAny) {
  return UrgencyRules.ruleView({ id: 'x', mode: 'min', level: '보통', any_words: ['x'], and_any: andAny || [] }).groups;
}

// 규칙 → 읽히는 문장(#249): 「제목·요약에 [A] [B] 중 하나가 있고 / 그리고 [C] 중 하나도 있으면 → 적어도 보통」.
// 낱말이 하나뿐인 줄은 '중 하나' 대신 '낱말'로 적어, 조사(이/가)를 낱말 끝소리에 맞추지 않아도 되게 한다.
function _urSentenceHtml(r) {
  var v = UrgencyRules.ruleView(r);
  if (!v.any.length) return '<span style="color:var(--text-tertiary)">① 칸에 낱말을 적으면 여기에 문장으로 보입니다.</span>';
  var segs = [v.any].concat(v.groups).filter(function(g) { return g.length; });
  var lv = IMPORTANCE_RULES[v.level] || {};
  var lines = segs.map(function(g, i) {
    var one = g.length === 1;
    return (i ? '그리고 ' : '제목·요약에 ') + _urChips(g) + (one ? ' 낱말' : ' 중 하나') +
      (i ? '도' : (one ? '이' : '가')) + (i === segs.length - 1 ? ' 있으면' : ' 있고');
  });
  // ④ AI 문장 조건(#251, 팀 규칙만) — 낱말이 걸린 기사 중 AI(수집 때 크롤러)가 이 문장에 맞다고 본 기사에만 적용
  if (UrgencyRules.hasSentence(r))
    lines.push('그중 AI가 보기에 <span style="color:var(--accent)">「' + escHtml(_urSentenceNorm(r.sentence)) + '」</span>인 기사만');
  lines[lines.length - 1] += ' → <b style="color:' + (lv.color || 'inherit') + '">' + escHtml(_urModeLabel(v.mode, v.level)) + '</b>';
  if (v.none.length) lines.push('단, ' + _urChips(v.none) + (v.none.length === 1 ? ' 낱말이' : ' 중 하나라도') + ' 있으면 이 규칙은 안 걸림');
  return lines.join('<br>');
}

function renderUrgencyRules() {
  var el = document.getElementById('ur-list');
  if (!el) return;
  _urRenderTabs();
  var admin = _urCanEdit();   // 지금 탭의 편집 권한(공통 = 관리자, 팀 = 팀이 있는 승인 계정, #250)
  var rows = _urTabRules();
  if (!rows.length) {
    el.innerHTML = '<div style="font-size:12px;color:var(--text-tertiary);padding:8px 0">' +
      (_urTab === 'team' ? '우리 팀 규칙이 아직 없습니다. 「새 규칙」으로 만들면 저장하는 순간 불러온 기사에 바로 적용됩니다.' : '등록된 공통 규칙이 없습니다.') + '</div>';
    return;
  }
  // 순서 번호(position)·규칙 id는 목록에서 뺐다(#249) — 목록 자체가 보는 순서이고, 둘 다 편집 창 「고급」에 있다
  el.innerHTML = rows.map(function(r, i) {
    var lv = IMPORTANCE_RULES[r.level] || {};
    return '<div style="padding:8px 10px;margin-bottom:6px;border:0.5px solid var(--border-secondary);border-radius:var(--radius-md);' + (r.enabled ? '' : 'opacity:.5') + '">' +
      '<div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">' +
        '<span style="font-size:10.5px;color:var(--text-muted)" title="위에서부터 차례로 보고, 처음 걸린 규칙 하나만 적용">' + (i + 1) + '</span>' +
        '<span style="font-size:10.5px;font-weight:700;white-space:nowrap;padding:1px 7px;border-radius:10px;border:0.5px solid ' + (lv.color || 'var(--border-mid)') + ';color:' + (lv.color || 'inherit') + '">' + escHtml(_urModeLabel(r.mode, r.level)) + '</span>' +
        '<span style="font-size:12.5px;color:var(--text-primary);font-weight:600" title="' + escHtml(r.note || r.id) + '">' + escHtml(_urShortName(r)) + '</span>' +
        (UrgencyRules.hasSentence(r)   // 문장 조건 규칙(#251) — 판정은 뉴스 수집 때 크롤러(Haiku), 결과는 (규칙·문장 판·기사)로 저장
          ? '<span style="font-size:10px;white-space:nowrap;padding:0 6px;border-radius:10px;border:0.5px solid var(--accent);color:var(--accent)" title="①~③ 낱말이 걸린 기사 중 AI가 AI 확인 조건에 맞다고 본 기사에만 적용 — 확인은 다음 수집부터 10분마다 최대 100건씩(기사당 약 2~4원), 한 번 확인한 기사는 다시 묻지 않음">AI 확인</span>'
          : '') +
        (r.enabled ? '' : '<span style="font-size:10px;color:#b45309">꺼짐 — 적용 안 함</span>') +
        (function() {   // 우리 팀 내림 규칙 — 최근 30일 공통 중요를 내린 수(§8 ②, #277 S3)
          if (_urTab !== 'team' || !_urIsLowering(r)) return '';
          var c = _urRuleLoweredCount(r);
          return c == null ? '' : '<span style="font-size:10px;white-space:nowrap;color:' + (c ? '#b45309' : 'var(--text-tertiary)') + '" title="최근 30일 공통 중요 기사 중 이 규칙이 우리 팀에서 내린 수 — 그 기사는 우리 팀 구독자에게 중요 알림이 가지 않습니다">⬇ 공통 중요 내림 ' + c + '건(30일)</span>';
        })() +
        (admin ? '<button class="btn" style="font-size:10.5px;padding:2px 8px;margin-left:auto" data-rid="' + escHtml(r.id) + '" onclick="editUrgencyRule(this.getAttribute(\'data-rid\'))">편집</button>' : '') +
      '</div>' +
      '<div style="font-size:11.5px;color:var(--text-secondary);margin-top:5px;line-height:1.8">' + _urSentenceHtml(r) + '</div></div>';
  }).join('');
}

// 쉼표·줄바꿈으로 나눈 낱말 — 같은 낱말은 한 번만(F8, 10-04 임시 계정 시험: 「말로 적기」가 인하·확대를 두세 번 넣었다).
// 같은지는 NFC + 공백 묶음으로 본다(대소문자는 매처가 그대로 보므로 구분한다)
function _urSplit(s) {
  var seen = {};
  return (s || '').split(/[,，\n]/).map(function(w) { return w.trim(); }).filter(function(w) {
    if (!w) return false;
    var k = w.normalize('NFC').replace(/\s+/g, ' ');
    if (seen[k]) return false;
    seen[k] = 1;
    return true;
  });
}

function _urFormRow() {
  // 폼 → 규칙 행(표 모양). id는 새 규칙이면 영문 이름 + _YYMMDD로 자동, 기존 규칙이면 그대로(잠금)
  var g = function(id) { var e = document.getElementById(id); return e ? e.value : ''; };
  var andLines = (g('ur-f-and') || '').split('\n').map(_urSplit).filter(function(a) { return a.length; });
  var id = _urEditing;
  if (!id) {
    var slug = (g('ur-f-slug') || 'rule').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '') || 'rule';
    var d = new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(2, 10).replace(/-/g, '');
    id = slug + '_' + d;
    var base = id, k = 2;
    while (_urRules.some(function(x) { return x.id === id; })) id = base + '_' + (k++);   // 지운 id 재사용 금지 — 꺼진 행도 표에 남는다
  }
  var row = {
    // 팀 탭이면 내 팀(#250). 기존 규칙을 고칠 때 team_id는 저장에서 빠지므로(saveUrgencyRule) 규칙의 주인은 바뀌지 않는다
    id: id, team_id: _urTab === 'team' ? myTeamId() : null,
    position: parseInt(g('ur-f-pos'), 10) || 100,
    mode: g('ur-f-mode'), level: g('ur-f-level'),
    any_words: _urSplit(g('ur-f-any')), and_any: andLines, none_words: _urSplit(g('ur-f-none')),
    note: (g('ur-f-note') || '').trim(),
    enabled: !!(document.getElementById('ur-f-enabled') || {}).checked,
  };
  // ④ AI 문장 조건(#251) — 우리 팀 탭에서만 키를 넣는다(공통 탭은 키 자체를 안 보냄 — DB CHECK, C7). 빈 값 = 문장 조건 없음.
  // 칸이 textarea가 아니면(캐시에 남은 옛 index.html — 그 id가 「이렇게 읽힙니다」 칸이었다) 키를 빼서 저장된 문장을 지우지 않는다.
  // sentence_rev는 보내지 않는다 — 트리거가 문장이 바뀔 때만 올린다(클라이언트 값 무시)
  var sEl = document.getElementById('ur-f-sentence');
  if (_urTab === 'team' && sEl && sEl.tagName === 'TEXTAREA') row.sentence = (sEl.value || '').trim();
  return row;
}

// 문장 조건 비교·길이 — DB 트리거 urgency_rules_sentence_rev와 같은 정리(NFC + 공백 묶음 → 한 칸 + 앞뒤 제거).
// 길이는 char_length처럼 글자(코드 포인트) 수로 센다(DB CHECK ≤200)
function _urSentenceNorm(s) {
  return String(s == null ? '' : s).normalize('NFC').replace(/\s+/g, ' ').trim();
}
function _urSentenceLen(s) { return Array.from(_urSentenceNorm(s)).length; }

function editUrgencyRule(id) {
  if (!_urCanEdit()) {
    _urMsg(_urTab === 'team' ? teamEditGateMsg() : '공통 규칙은 관리자만 고칠 수 있습니다.', true);
    return;
  }
  var tabRules = _urTabRules();   // 지금 탭의 규칙만 — 다른 탭(공통↔팀) 규칙은 이 탭에서 고치지 않는다(#250)
  var r = id ? tabRules.find(function(x) { return x.id === id; }) : null;
  if (id && !r) { _urMsg('이 탭의 규칙이 아닙니다 — 새로고침 후 다시 열어 주세요.', true); return; }
  _urEditing = r ? r.id : null;
  var form = document.getElementById('ur-form');
  if (!form) return;
  var maxPos = tabRules.reduce(function(m, x) { return Math.max(m, x.position || 0); }, 0);
  var set = function(k, v) { var e = document.getElementById(k); if (e) e.value = v; };
  set('ur-f-nl', '');
  set('ur-f-slug', ''); set('ur-f-note', r ? r.note : '');
  set('ur-f-pos', r ? r.position : maxPos + 10);
  set('ur-f-mode', r ? r.mode : 'min'); set('ur-f-level', r ? r.level : '보통');
  set('ur-f-any', r ? (r.any_words || []).join(', ') : '');
  set('ur-f-and', r ? _urGroups(r.and_any).map(function(g) { return g.join(', '); }).join('\n') : '');
  set('ur-f-none', r ? (r.none_words || []).join(', ') : '');
  set('ur-f-sentence', r && r.sentence ? r.sentence : '');   // AI 확인 조건(#251) — 칸은 우리 팀 탭에서만 보인다
  var sr = document.getElementById('ur-f-sentence-row'); if (sr) sr.style.display = _urTab === 'team' ? '' : 'none';
  // 규칙 세부(#249 보론) — 기존 규칙은 펼친 채, 새 규칙은 접은 채(「규칙으로 바꾸기」가 채우며 펼친다). 지난 변환 안내는 지운다
  _urDetailOpen(!!r);
  var aiNote = document.getElementById('ur-f-ai-note'); if (aiNote) { aiNote.style.display = 'none'; aiNote.textContent = ''; }
  var en = document.getElementById('ur-f-enabled'); if (en) en.checked = r ? !!r.enabled : true;
  var idEl = document.getElementById('ur-f-id');
  if (idEl) idEl.textContent = r ? r.id + ' (고정 — 규칙 id는 바꾸지 않는다)' : '저장할 때 자동 생성 (영문 이름 + 날짜)';
  var slugRow = document.getElementById('ur-f-slug-row'); if (slugRow) slugRow.style.display = r ? 'none' : '';
  var posHint = document.getElementById('ur-f-pos-hint');
  if (posHint) posHint.textContent = (_urTab === 'team' ? '우리 팀 규칙 지금 순서: ' : '지금 순서: ') +
    (tabRules.map(function(x) { return x.position + ' ' + _urShortName(x); }).join(' · ') || '(아직 없음)');
  form.style.display = 'block';
  _urFormOpen = true;
  _urLastPreview = null;
  _urFormSentence();
  var pv = document.getElementById('ur-preview'); if (pv) pv.innerHTML = '';
  _urMsg('');
  try { form.scrollIntoView({ block: 'start', behavior: 'smooth' }); } catch (e) { /* 구형 브라우저 — 스크롤만 생략 */ }
}

// 편집 칸 아래 「이렇게 읽힙니다」(#249) — 칸을 고칠 때마다 다시 그린다.
// 칸 id는 ur-f-read(#251부터 — 전의 ur-f-sentence는 ④ AI 문장 조건 입력칸이 쓴다, 표 칸 이름 sentence와 맞춤)
function _urFormSentence() {
  var el = document.getElementById('ur-f-read');
  if (!el || !_urFormOpen) return;
  var row = _urFormRow();
  el.innerHTML = '<div style="font-size:10.5px;color:var(--text-tertiary);margin-bottom:2px">이렇게 읽힙니다' +
    (row.enabled ? '' : ' (꺼짐 — 저장해도 적용 안 함)') + '</div>' + _urSentenceHtml(row);
  _urSaveGate();   // 칸을 고치면 미리보기를 다시 돌려야 저장된다(F6, 우리 팀 탭)
}

// 편집 칸 검증 — 매처 검증(validateRules)의 영문 메시지 전에 칸 이름으로 먼저 알린다
function _urFormErrors(row) {
  if (!row.any_words.length) {
    _urDetailOpen(true);   // ① 칸은 접힌 세부 안에 있다(#249 보론)
    return ['① 칸(이 낱말 중 하나가 있고)에 낱말을 하나 이상 적어 주세요 — 위 「말로 적기」로 채우거나 규칙 세부에 직접 적어 주세요'];
  }
  var errs = UrgencyRules.validateRules([row]);
  // AI 확인 조건(#251) — DB CHECK(≤200자)와 같은 기준. 칸의 maxlength는 「말로 적기」가 채운 값을 막지 못한다
  if (row.sentence != null) {
    var len = _urSentenceLen(row.sentence);
    if (len > 200) errs.push('AI 확인 조건은 200자 이하로 적어 주세요(지금 ' + len + '자)');
  }
  if (errs.length) _urDetailOpen(true);   // 고칠 칸이 접힌 세부 안에 있으면 펼쳐 보여 준다(#249 보론)
  return errs;
}

function cancelUrgencyRuleEdit() {
  var form = document.getElementById('ur-form');
  if (form) form.style.display = 'none';
  _urFormOpen = false; _urEditing = null; _urLastPreview = null;
  var pv = document.getElementById('ur-preview'); if (pv) pv.innerHTML = '';
}

// 「최근 기사로 미리 보기」 — 저장 전, 편집 중인 규칙을 넣은 지금 탭의 목록을 불러온 기사 제목 + 요약에 돌린다.
// 비교 기준은 지금 보는 등급이다(AI 원값이 아님) — 값 변경 = 이 목록이면 달라질 기사.
// 요약 자리는 수집 때 규칙이 본 검색 요약(screen_text)이 있으면 그것(#250 — ruleInputText, 크롤러와 같은 입력).
// 공통 탭 = 공통 저장값과 비교 / 팀 탭 = 우리 팀이 지금 보는 값과 비교(사람·팀 AI 행이 있는 기사는 규칙이 안 건드림).
// 문장 조건(#251, 설계안 §10-2): 팀 탭의 결정은 teamRuleDecisionJudged(기사마다 그 기사의 판정 기록) — 판정이 참인 문장 규칙만
// 걸리고, 대기·없음·거짓은 안 걸림(뒤 규칙이 정함). 편집 중 규칙이 문장 규칙이면 낱말에 걸린 후보마다 저장된 판정 상태
// (해당·아님·대기·판정 전)를 보여 준다. 여기서 AI는 부르지 않는다(C3 — 판정은 크롤러가 다음 수집 때).
// fromForm = 폼 안 「이 규칙으로 미리 보기」. 목록 아래 버튼은 새 규칙 폼이 접힌 채(아직 안 채움)면 편집 중 규칙 없이 지금 목록만 돌린다(#249 보론)
async function previewUrgencyRules(fromForm) {
  var pv = document.getElementById('ur-preview');
  if (!pv) return;
  var team = _urTab === 'team';
  var rules = _urTabRules();
  var target = null, tSent = false, tNew = false;
  var detail = document.getElementById('ur-f-detail');
  if (_urFormOpen && (fromForm || _urEditing || !detail || detail.open)) {
    target = _urFormRow();
    var errs = _urFormErrors(target);
    if (errs.length) { pv.innerHTML = '<div style="color:#ef4444;font-size:11px">' + escHtml(errs.join(' / ')) + '</div>'; return; }
    if (team) {
      // 편집 중 규칙의 문장 판: 저장된 문장과 같으면 저장된 판(받아 둔 판정을 그대로 쓴다), 새 규칙이거나 문장을 고쳤으면
      // 저장 뒤 판 — 그 판의 판정은 아직 없으므로 이 규칙은 '안 걸림'으로 계산되고 후보는 모두 「저장 뒤 새로 판정」
      var saved = _urEditing ? _urRulesById()[target.id] : null;
      tSent = UrgencyRules.hasSentence(target) && target.enabled;   // 꺼진 규칙은 판정 후보를 만들지 않는다(대기 행도 안 넣음)
      // 트리거와 같은 비교: 새 문장은 정규화(_urSentenceNorm ≡ DB 트리거), 저장된 문장은 DB가 이미 정규화해 둔 값 그대로
      tNew = !saved || _urSentenceNorm(target.sentence) !== (saved.sentence || '');
      target.sentence_rev = saved ? (Number(saved.sentence_rev) || 0) + (tNew ? 1 : 0) : 0;
    }
    rules = rules.filter(function(r) { return r.id !== target.id; }).concat([target]);
  }
  rules = rules.filter(function(r) { return r.enabled; });
  // 순서 = 표 조회 순서(position, id) — 크롤러·재적용과 같게. 편집 중 규칙도 끝에 붙이지 않고 제자리(순서 번호·id)에 둔다(#251 검토)
  rules.sort(_urRuleCmp);
  if (!newsDataCache.length) { pv.innerHTML = '<div style="font-size:11px;color:var(--text-tertiary)">불러온 기사가 없습니다 — 뉴스 목록을 한 번 연 뒤 다시 눌러 주세요.</div>'; return; }
  pv.innerHTML = '<div style="font-size:11px;color:var(--text-tertiary)">기사 검색 요약 불러오는 중...</div>';
  var texts = {}, warn = '';
  try { texts = await loadScreenTexts(); }
  catch (e) {
    warn = '<div style="font-size:10.5px;color:#b45309;margin-bottom:4px">⚠️ 수집 때 본 검색 요약을 불러오지 못해 저장 요약으로 돌렸습니다(' + escHtml((e && e.message) || String(e)) + ') — 실제 수집 결과와 조금 다를 수 있습니다.</div>';
  }
  if (team && _teamLayerPromise) { try { await _teamLayerPromise; } catch (e2) { /* 아래에서 빈 팀 행으로 계산 */ } }
  // 문장 조건 규칙이 하나라도 있으면 우리 팀 판정 기록(크롤러가 저장한 AI 판정, #251)을 읽는다 — 기사마다 그 기사 것만 넘긴다.
  // 못 읽으면 문장 규칙은 모두 판정 전(안 걸림)으로 계산하고 알린다
  var vmOf = function() { return {}; }, vdOk = false;
  if (team && rules.some(UrgencyRules.hasSentence)) {
    try { await loadSentenceVerdicts(); vdOk = _vdAll; if (vdOk) vmOf = _verdictMapFor; }
    catch (e3) { /* 아래 경고 */ }
    if (!vdOk) warn += '<div style="font-size:10.5px;color:#b45309;margin-bottom:4px">⚠️ AI 확인 기록을 불러오지 못해 AI 확인 조건 규칙은 모두 판정 전(안 걸림)으로 계산했습니다' +
      (_vdError ? '(' + escHtml(_vdError) + ')' : '') + '.</div>';
  }
  var nameOf = {};
  rules.forEach(function(r) { nameOf[r.id] = (target && r.id === target.id && !r.note) ? '이 규칙' : _urShortName(r); });
  var hits = [], perRule = {}, changed = 0, total = 0, pinned = 0, tDecided = 0;
  var cands = [], sc = { yes: 0, no: 0, wait: 0, none: 0, fresh: 0, failed: 0 };   // 문장 규칙 후보와 판정 상태별 수(fresh = 저장 뒤 새로 판정)
  var rb = _urRulesById();
  // 팀 채점 설계 §2-4·§8·F6·F8(#277 S3) — 우리 팀 탭에서 편집 중 규칙의 60일 낱말 적중(넓은 낱말 차단)과 공통 긴급 내림 수
  var cut60 = Date.now() - 60 * 86400000, hit60 = 0, lowered = [], lowPend = 0;
  var inWin = function(n) { var t = Date.parse(n.published_at || n.created_at || ''); return !isNaN(t) && t >= cut60; };
  newsDataCache.forEach(function(n) {
    var text = UrgencyRules.ruleInputText(texts[String(n.id)], n.summary);
    if (team && target && inWin(n) && UrgencyRules.matchUrgencyRules([target], n.title || '', text)) hit60++;
    if (team) {
      var row = _teamRowsMode === 'team' ? (_teamRows[String(n.id)] || null) : null;
      if (row && (row.source === 'human' || row.source === 'ai')) { pinned++; return; }
      var common = n._common || n.importance || n.urgency || '참고';
      var curT = UrgencyRules.effectiveTeamUrgency(common, row, rb).level;
      var vm = vmOf(n.id);
      var dec = UrgencyRules.teamRuleDecisionJudged(rules, n.title || '', text, common, vm);
      var nv = dec ? dec.level : common;
      var tres = { level: nv, changed: nv !== curT };
      if (tres.changed) changed++;   // 규칙에서 풀려 공통값으로 돌아가는 기사도 센다
      if (tSent && _urReachesRule(rules, n.title || '', text, vm, target.id)) {
        var vr = (tNew || !vdOk) ? null : _verdictRowFor(n.id, target);
        var s = tNew ? 'fresh' : _urVerdictState(vr);
        sc[s]++;
        cands.push({ n: n, cur: curT, res: tres, st: s, vr: vr });
        if (common === '긴급' && target.mode === 'set' && target.level !== '긴급' && inWin(n) && s !== 'yes' && s !== 'no' && s !== 'failed') lowPend++;
      }
      if (dec && target && dec.rule_id === target.id && common === '긴급' && dec.level !== '긴급' && inWin(n)) lowered.push(n);
      if (!dec) return;
      perRule[dec.rule_id] = (perRule[dec.rule_id] || 0) + 1;
      total++;
      if (target && dec.rule_id === target.id) tDecided++;
      if (!tSent && (!target || dec.rule_id === target.id)) hits.push({ n: n, cur: curT, res: tres });
      return;
    }
    var cur = n.urgency || n.importance || '참고';
    var hit = UrgencyRules.matchUrgencyRules(rules, n.title || '', text);
    if (!hit) return;
    var res = UrgencyRules.combine(hit, cur);
    perRule[hit.id] = (perRule[hit.id] || 0) + 1;
    total++;
    if (res.changed) changed++;
    if (target && hit.id === target.id) tDecided++;
    if (!target || hit.id === target.id) hits.push({ n: n, cur: cur, res: res });
  });
  var head = warn + '<div style="font-size:11.5px;color:var(--text-primary);margin-bottom:4px;line-height:1.7">최근 불러온 기사 ' + newsDataCache.length.toLocaleString('ko-KR') + '건에 ' +
    (team ? '우리 팀 규칙을 ' : '') + '돌려 보면 — ' +
    (team
      ? '걸린 기사 <b>' + total + '건</b> · 우리 팀 등급이 바뀌는 기사 <b>' + changed + '건</b>(규칙에서 풀려 공통값으로 돌아가는 기사 포함)'
      : '규칙에 걸린 기사 <b>' + total + '건</b> · 그중 등급이 바뀌는 기사 <b>' + changed + '건</b>') +
    (target ? ' · <b>이 규칙으로 정해지는 기사 ' + tDecided + '건</b>' : '') + '</div>' +
    (team && pinned ? '<div style="font-size:10.5px;color:var(--text-tertiary);margin-bottom:2px">우리 팀이 직접 고친 기사 ' + pinned + '건은 규칙이 건드리지 않습니다(「공통값으로 되돌리기」를 하면 그때 규칙이 다시 적용).</div>' : '') +
    '<div style="font-size:10.5px;color:var(--text-tertiary);margin-bottom:6px">' +
    Object.keys(perRule).map(function(k) { return escHtml(nameOf[k] || k) + ' ' + perRule[k] + '건'; }).join(' · ') + '</div>';
  if (tSent) {
    // 문장 규칙 요약 — 낱말에 걸린(앞 규칙에 먼저 걸리지 않은) 후보의 판정 상태와 저장하면 새로 물을 건수·어림 비용
    var nC = cands.length, ask = tNew ? sc.fresh : sc.none;
    head += '<div style="font-size:11px;color:var(--text-primary);margin-bottom:6px;padding:6px 8px;border-radius:var(--radius-md);background:var(--bg-primary);border:0.5px solid var(--border-secondary);line-height:1.7">' +
      '낱말에 걸린 기사 <b>' + nC.toLocaleString('ko-KR') + '건</b> → ' +
      (tNew
        ? '<b>저장 뒤 새로 판정 ' + nC.toLocaleString('ko-KR') + '건</b>' + (_urEditing ? ' (조건이 바뀌어 새 조건으로 다시 판정합니다)' : '')
        : 'AI 판정: 해당 <b>' + sc.yes + '</b> · 아님 <b>' + sc.no + '</b> · 대기 <b>' + sc.wait + '</b> · 판정 전 <b>' + sc.none + '</b>' +
          (sc.failed ? ' · 판정 실패 <b>' + sc.failed + '</b>' : '')) +
      (ask
        ? '<br>저장하면 ' + (tNew ? '' : '판정 전 ') + ask.toLocaleString('ko-KR') + '건을 AI가 판정합니다 — ' +
          _urJudgeEta(Math.min(ask, UR_VERDICT_REQ_CAP)) + ', 약 ' + _urWonEst(Math.min(ask, UR_VERDICT_REQ_CAP)) + '원' +
          (ask > UR_VERDICT_REQ_CAP ? ' — 한 번 저장에 최근 ' + UR_VERDICT_REQ_CAP + '건까지만 요청하므로 나머지는 같은 규칙을 다시 저장하면 요청합니다' : '')
        : '') +
      '</div>';
  }
  // 우리 팀 탭 + 편집 중 규칙 — 60일 낱말 적중(F8 ③: 저장 전에)·넓은 낱말 차단(§2-4)·공통 긴급 내림(§8)·순서 경고(§2-3).
  // 저장 버튼은 이 미리보기가 지금 폼 그대로 돈 뒤에만 열린다(F6 — _urSaveGate)
  var tgt = null;
  if (team && target) {
    tgt = _urTeamTargetCheck(target, rules, hit60, lowered, lowPend);
    tgt.changed = changed; tgt.ask = tSent ? (tNew ? sc.fresh : sc.none) : 0;
    head += tgt.html;
  }
  _urLastPreview = tgt ? Object.assign({ sig: _urFormSig() }, tgt) : null;
  _urSaveGate();
  var list = '';
  if (tSent) {
    var RANK = { yes: 0, wait: 1, none: 2, fresh: 2, failed: 3, no: 4 };
    cands.sort(function(a, b) { return (RANK[a.st] - RANK[b.st]) || (b.n.published_at || '').localeCompare(a.n.published_at || ''); });
    if (cands.length) list = '<div style="font-size:10.5px;color:var(--text-tertiary);margin-bottom:2px;line-height:1.6">해당 ✓ = AI가 조건에 맞다고 본 기사(이 규칙 적용, 주황 = 등급이 바뀜) · 아님 ✗ = 뒤 규칙이 정함 · 대기 ⏳ = 다음 수집부터 판정(10분마다 최대 100건씩) · 판정 전 = 저장하면 판정 요청' +
      (sc.failed ? ' · 판정 실패 ⚠ = 더 묻지 않음(직접 확인)' : '') + ' — 판정 이유는 표시에 마우스를 올리면 보입니다</div>';
    list += cands.slice(0, 40).map(function(c) {
      var m = _urStateMark(c.st, c.vr);
      return '<div style="font-size:11px;padding:3px 0;border-top:0.5px solid var(--border-tertiary);display:flex;gap:6px">' +
        '<span style="white-space:nowrap;color:' + m.color + ';cursor:help" title="' + escHtml(m.tip) + '">' + escHtml(m.label) + '</span>' +
        (c.st === 'yes' && c.res.changed
          ? '<span style="white-space:nowrap;color:#b45309">' + escHtml(_urLvLabel(c.cur)) + '→' + escHtml(_urLvLabel(c.res.level)) + '</span>' : '') +
        '<span style="color:var(--text-muted);white-space:nowrap">' + escHtml((c.n.published_at || '').slice(5, 10)) + '</span>' +
        '<span style="color:var(--text-primary)">' + escHtml(c.n.title || '') + '</span></div>';
    }).join('') || '<div style="font-size:11px;color:var(--text-tertiary)">낱말에 걸린 기사가 없습니다 — 낱말이 든 기사가 없거나, 위쪽 규칙에 먼저 걸렸습니다.</div>';
    if (cands.length > 40) list += '<div style="font-size:10.5px;color:var(--text-tertiary)">… 외 ' + (cands.length - 40) + '건</div>';
  } else if (target) {
    hits.sort(function(a, b) { return (b.res.changed - a.res.changed) || (b.n.published_at || '').localeCompare(a.n.published_at || ''); });
    if (hits.length) list = '<div style="font-size:10.5px;color:var(--text-tertiary);margin-bottom:2px">왼쪽 = 지금 등급 → 이 규칙이면 바뀔 등급 (주황 = 바뀌는 기사)</div>';
    list += hits.slice(0, 40).map(function(h) {
      return '<div style="font-size:11px;padding:3px 0;border-top:0.5px solid var(--border-tertiary);display:flex;gap:6px">' +
        '<span style="white-space:nowrap;color:' + (h.res.changed ? '#b45309' : 'var(--text-muted)') + '">' +
          escHtml(_urLvLabel(h.cur)) + (h.res.changed ? '→' + escHtml(_urLvLabel(h.res.level)) : '') + '</span>' +
        '<span style="color:var(--text-muted);white-space:nowrap">' + escHtml((h.n.published_at || '').slice(5, 10)) + '</span>' +
        '<span style="color:var(--text-primary)">' + escHtml(h.n.title || '') + '</span></div>';
    }).join('') || '<div style="font-size:11px;color:var(--text-tertiary)">이 규칙으로 정해지는 기사가 없습니다 — 낱말이 든 기사가 없거나, 위쪽 규칙에 먼저 걸렸습니다.</div>';
    if (hits.length > 40) list += '<div style="font-size:10.5px;color:var(--text-tertiary)">… 외 ' + (hits.length - 40) + '건</div>';
  }
  pv.innerHTML = head + list +
    '<div style="font-size:10.5px;color:var(--text-tertiary);margin-top:6px;line-height:1.6">⚠️ 낱말은 글자 일부만 같아도 걸립니다(예: 「인사」는 「인사말」에도 걸림). 두세 글자 낱말은 ② 칸과 함께 쓰고, 위 목록에 엉뚱한 기사가 없는지 읽어 보세요.</div>';
}

// ── 우리 팀 규칙 저장 전 확인(팀 채점 설계 §2-3·§2-4·§8·F6, #277 S3) ──
// 올림 규칙 = 적어도(아무 등급)·무조건 중요 / 내림 규칙 = 무조건 보통·참고. 넓은 낱말 차단은 **팀** 올림 규칙 중 AI 확인 조건이 없는 것만
// (공통 규칙은 관리자 몫이라 대상 아님). 200 = #269의 30일 307건(하루 ≈8통)의 절반 수준이자 F8 627건을 막는 선 — 운영 뒤 조정
var UR_WIDE_WORDS_60D = 200;
var _urLastPreview = null;       // 마지막 폼 미리보기 결과(우리 팀 탭) — sig가 지금 폼과 같아야 저장 버튼이 열린다(F6)
function _urIsLowering(r) { return !!r && r.mode === 'set' && r.level !== '긴급'; }
function _urFormSig() { try { return JSON.stringify(_urFormRow()); } catch (e) { return ''; } }
// 저장 버튼 — 우리 팀 탭은 지금 폼 그대로 미리보기를 돌린 뒤에만(F6). 공통 탭은 종전 그대로
function _urSaveGate() {
  var b = document.getElementById('ur-save-btn');
  if (!b) return;
  var gated = _urTab === 'team' && _urFormOpen && !(_urLastPreview && _urLastPreview.sig === _urFormSig());
  b.disabled = gated;
  b.title = gated ? '먼저 「이 규칙으로 미리 보기」를 눌러 바뀌는 기사·비용을 확인하세요(칸을 고치면 다시)' : '';
}
// 미리보기 머리에 붙일 확인 줄 + 저장 확인 창 재료. rules = 편집 중 규칙을 넣은 지금 탭의 켜진 규칙(순서대로)
function _urTeamTargetCheck(target, rules, hit60, lowered, lowPend) {
  var lowering = _urIsLowering(target);
  var wide = !lowering && target.enabled && !UrgencyRules.hasSentence(target) && hit60 >= UR_WIDE_WORDS_60D;
  // 순서(§2-3): 내림 규칙이 올림 규칙보다 앞이면 올림을 가린다 — 좁은 거름 규칙이면 괜찮으므로 경고만
  var order = false;
  rules.forEach(function(lo, i) {
    if (!_urIsLowering(lo)) return;
    for (var j = i + 1; j < rules.length; j++) if (!_urIsLowering(rules[j])) { order = true; return; }
  });
  var st = 'font-size:11px;margin-bottom:6px;padding:6px 8px;border-radius:var(--radius-md);line-height:1.7;';
  var html = '<div style="font-size:11px;color:var(--text-secondary);margin-bottom:4px">이 규칙 낱말이 걸린 최근 60일 기사 <b>' + hit60.toLocaleString('ko-KR') + '건</b></div>';
  if (wide) html += '<div style="' + st + 'color:#ef4444;border:1px solid #ef4444">⛔ 낱말이 넓습니다(60일 ' + hit60.toLocaleString('ko-KR') + '건 — 기준 ' + UR_WIDE_WORDS_60D + '건) — 「AI 확인 조건」을 넣거나 ② 칸으로 낱말을 좁히세요. 이대로는 저장할 수 없습니다.</div>';
  if (lowering) {
    html += '<div style="' + st + 'color:#b45309;border:1px solid #f59e0b">⬇ 최근 60일 공통 <b>중요 ' + lowered.length + '건</b>을 우리 팀에서 내립니다 — 그 기사는 우리 팀 구독자에게 중요 알림이 가지 않습니다.' +
      (lowPend ? '<br>AI 확인을 기다리는 공통 중요 ' + lowPend + '건도 확인되면 내려갑니다.' : '') +
      (UrgencyRules.hasSentence(target) ? '<br>AI 확인 조건이 있는 내림 규칙은 알림을 막지 못하고 화면 등급만 내립니다(알림이 판정보다 먼저 나갑니다).' : '') +
      (lowered.length ? '<details style="margin-top:2px"><summary style="cursor:pointer">내려가는 기사 보기</summary>' +
        lowered.slice(0, 30).map(function(n) { return '<div style="color:var(--text-secondary)">· ' + escHtml((n.published_at || '').slice(5, 10)) + ' ' + escHtml(n.title || '') + '</div>'; }).join('') +
        (lowered.length > 30 ? '<div>… 외 ' + (lowered.length - 30) + '건</div>' : '') + '</details>' : '') +
      '</div>';
  }
  if (order) html += '<div style="' + st + 'color:#b45309;border:0.5px solid var(--border-mid)">⚠️ 내림 규칙(무조건 보통·참고)이 올림 규칙보다 앞에 있습니다 — 위 규칙부터 처음 걸린 하나만 적용하므로 올림이 가려집니다. 좁은 거름 규칙이 아니면 「고급 — 먼저 볼 순서」를 크게 해 뒤로 보내세요.</div>';
  return { html: html, hit60: hit60, wide: wide, lowering: lowering, lowered: lowered.length, lowPend: lowPend, order: order };
}

// 기사가 편집 중 문장 규칙(rid)까지 내려오나(#251) — UrgencyRules.sentenceCandidates와 같은 걸음: 앞의 낱말 규칙이 걸리면
// 멈추고, 앞의 문장 규칙은 판정이 참일 때만 멈춘다(거짓·대기·없음은 지나감). rules = 지금 탭의 켜진 규칙(순서대로)
function _urReachesRule(rules, title, text, vm, rid) {
  for (var i = 0; i < rules.length; i++) {
    var r = rules[i];
    if (!UrgencyRules.matchUrgencyRules([r], title, text)) continue;
    if (r.id === rid) return true;
    if (!UrgencyRules.hasSentence(r) || UrgencyRules.sentenceVerdict(vm, r) === true) return false;
  }
  return false;
}
// 판정 기록 한 행(지금 문장 판) → 미리보기 상태 — 크롤러의 상태 규칙과 맞춘다. 행 없음 = 판정 전(저장하면 요청) /
// pending·wait_body·stale = 대기(stale도 지금 판이면 크롤러가 다음 실행에 되살려 판정 — 옛 판 행은 여기서 보지 않는다) /
// failed = 판정 실패(끝 — 3번 실패했거나 3일이 지남, 크롤러가 다시 묻지 않고 관리자만 SQL로 되돌린다)
function _urVerdictState(vr) {
  if (!vr) return 'none';
  if (vr.status === 'done') return vr.verdict === true ? 'yes' : 'no';
  if (vr.status === 'failed') return 'failed';
  return 'wait';
}
function _urStateMark(st, vr) {
  var why = vr && vr.reason ? 'AI 판단: ' + vr.reason : '';
  if (st === 'yes') return { label: '해당 ✓', color: 'var(--green)', tip: why || 'AI가 조건에 맞다고 봄' };
  if (st === 'no') return { label: '아님 ✗', color: 'var(--text-muted)', tip: why || 'AI가 조건에 맞지 않는다고 봄' };
  if (st === 'wait') return { label: '대기 ⏳', color: '#b45309', tip: _urWaitText(vr) };
  if (st === 'failed') return { label: '판정 실패 — 직접 확인 ⚠', color: 'var(--text-secondary)', tip: _UR_FAILED_TIP };
  if (st === 'fresh') return { label: '저장 뒤 새로 판정', color: 'var(--accent)', tip: '새 규칙이거나 조건을 고쳤습니다 — 저장하면 이 조건으로 판정합니다(다음 수집부터 10분마다 최대 ' + UR_VERDICT_PER_RUN + '건씩)' };
  return { label: '판정 전', color: 'var(--text-tertiary)', tip: '저장하면 AI가 판정합니다(다음 수집부터 10분마다 최대 ' + UR_VERDICT_PER_RUN + '건씩)' };
}
var _UR_FAILED_TIP = 'AI 판정이 끝내 실패했습니다(3번 실패했거나 3일이 지남) — 다시 묻지 않으니 기사를 직접 보고 필요하면 우리 팀 등급을 고치세요(관리자가 되돌리면 다시 판정)';
function _urWaitText(vr) {
  if (vr && vr.status === 'wait_body') return '본문이 들어오면 판정합니다(늦어도 3시간 뒤에는 제목·요약으로)';
  return '다음 수집부터 판정합니다(10분마다 최대 ' + UR_VERDICT_PER_RUN + '건씩)';
}
// 판정 어림 비용(원) — 기사당 약 2원(20건 묶음 실측 $0.0013, 설계안 §10-2 실측표)
function _urWonEst(n) { return Math.round(n * UR_VERDICT_WON).toLocaleString('ko-KR'); }
// 판정 때 — 크롤러는 10분 실행마다 최대 UR_VERDICT_PER_RUN건만 판정한다(모든 팀 합산). N건이 넘으면 걸리는 시간 어림을 붙인다
function _urJudgeEta(n) {
  return '다음 수집부터 10분마다 최대 ' + UR_VERDICT_PER_RUN + '건씩' +
    (n > UR_VERDICT_PER_RUN ? '(약 ' + (Math.ceil(n / UR_VERDICT_PER_RUN) * 10).toLocaleString('ko-KR') + '분)' : '');
}
// 규칙 순서 = 표 조회 순서 order(position).order(id) — 크롤러·재적용(_teamEnabledRules = _urRules 조회 순서)과 같게(#251 검토).
// id는 DB 정렬(en_US.UTF-8: '_' < 숫자 < 영문 소문자 — 2026-09-27 실측 a_1 < a_b < a1 < ab)을 따른다. JS 기본 비교는 숫자 < '_'라
// 순서 번호가 같은 규칙끼리 어긋난다. id는 CHECK로 [a-z0-9_]만이라 '_'를 가장 앞 글자로 바꿔 비교하면 된다
function _urIdSortKey(id) { return String(id == null ? '' : id).replace(/_/g, '\u0001'); }
function _urRuleCmp(a, b) {
  var d = a.position - b.position;
  if (d) return d;
  var x = _urIdSortKey(a.id), y = _urIdSortKey(b.id);
  return x < y ? -1 : (x > y ? 1 : 0);
}

// ── 문장으로 규칙 만들기 (#249, 2026-09-27 운영자 요청 "규칙을 자연어로 입력") ──
// Haiku가 운영자 문장을 편집 칸(이름·적어도/무조건·등급·①②③)으로 옮긴다. **칸을 채우기만 하고 저장하지 않는다** —
// 읽히는 문장과 최근 기사 미리보기를 바로 띄워 운영자가 보고 고친 뒤 저장한다(파싱 결과를 숨기지 않는다).
// 저장되는 것은 여전히 낱말 목록이라 수집 때는 AI 없이 매번 같은 결과다. 본보기 = 지금 공통 규칙 전부.
// 예외는 우리 팀 규칙의 ④ 문장 조건(#251) — 수집 때 크롤러가 기사마다 한 번 판정해 (규칙·문장 판·기사)로 저장하므로
// 같은 기사는 역시 같은 결과다. 우리 팀 탭에서만 도구에 sentence 칸을 더한다(_urNlTool).
// 첫 실사례(09-27 「공공·지하철 와이파이 문제 제기 기사는 무조건 중요」)에서 Haiku가 주제 낱말 4개만 채우고 '문제 제기'를 버려
// 59건 중 ≈10건만 맞았다 → 성격을 좁히는 말은 공통 탭은 ② 대표 낱말 묶음, 우리 팀 탭은 AI 확인 조건으로(#249 후속)
var UR_NL_SYSTEM =
  '너는 SK텔레콤 기술정책팀 뉴스 모니터링 대시보드의 「긴급도 규칙」 작성 도우미다. ' +
  '운영자가 문장으로 적은 요구를 낱말 규칙 하나로 옮겨 make_rule 도구로만 답한다.\n\n' +
  '[규칙이 동작하는 방식 — 이 틀로만 옮길 수 있다]\n' +
  '- 뉴스를 모을 때 기사 「제목 + 요약」 글자에서 낱말을 찾는다. 부분 문자열 일치다(띄어쓰기·영문 대소문자를 그대로 본다). 「인사」는 「인사말」에도 걸린다.\n' +
  '- any_words: 이 중 하나 이상이 있어야 한다. 비울 수 없다.\n' +
  '- and_groups: 묶음마다 그 묶음의 낱말이 하나 이상 더 있어야 한다(선택). 서로 다른 조건은 서로 다른 묶음으로 나눈다.\n' +
  '- none_words: 하나라도 있으면 규칙이 걸리지 않는다(선택).\n' +
  '- mode: "min" = 적어도 그 등급(AI가 더 높게 보면 AI 값을 둔다), "set" = 무조건 그 등급(AI 판정을 건너뛴다). ' +
  '"적어도·최소·이상·올려·놓치지 않게" → min. "무조건·항상·고정" 또는 등급을 낮추라는 요구 → set(min으로는 낮출 수 없다).\n' +
  '- level: "긴급"(화면 이름 \'중요\'), "보통", "참고" 중 하나. 운영자가 \'중요\'라고 하면 "긴급"이다.\n\n' +
  '[옮기는 요령]\n' +
  '- 회사·기관은 기사에 실제로 쓰이는 이름을 모두 넣는다(예: SK텔레콤·SKT, 과기정통부·과학기술정보통신부, 방통위·방미통위·방송통신위). 띄어 쓴 꼴이 흔하면 함께 넣는다(통신3사·통신 3사).\n' +
  '- 사건·행위는 제목에 실제로 나오는 짧은 꼴로 넣는다(소환·출석·국감행, 과징금·제재).\n' +
  '- 주제 낱말(any_words)은 기사가 그 주제를 다룰 때 제목에 나오는 구체적인 꼴로 넣는다(공공와이파이·공공 와이파이·지하철 와이파이). ' +
  '넓은 낱말(와이파이·통신) 하나로 대신하면 요약에 지나가듯 나온 기사까지 걸린다.\n' +
  '- 요청에 기사의 성격을 좁히는 말(문제를 제기하는·비판하는·부정적인·사고·제재 등)이 있으면 주제 낱말만 넣고 끝내지 않는다. ' +
  '그 성격이 제목·요약에 드러나는 대표 낱말을 and_groups에 한 묶음으로 넣는다' +
  '(예: 문제 제기·비판 → 논란, 지적, 비판, 도마, 부실, 부족, 방치, 늑장, 먹통, 불통, 유출, 낭비, 혈세, 불만, 책임). ' +
  '낱말로는 다 가르지 못하므로 notes에 「(그 말) 조건은 대표 낱말로 어림했다 — 미리보기에서 빠진 기사·엉뚱한 기사를 보라」고 적는다.\n' +
  '- 운영자 문장에 없는 조건을 지어내지 않는다. 뜻이 둘로 읽히거나 낱말이 넓어 엉뚱한 기사가 걸릴 것 같으면 notes에 한두 문장으로 적는다.\n' +
  '- 두세 글자 낱말만으로 된 조건은 다른 묶음과 함께 쓰고, 뻔한 오탐 꼴은 none_words에 넣는다(예: 인사 → 인사말·인사이드, KT → KTX·KT&G).\n' +
  '- any_words는 5개 이하로 하고, 같은 낱말을 두 번 넣지 않는다. 흔한 낱말(요금·추가·증가·확대·인하처럼 한 낱말로 뜻이 넓은 것)은 any_words에 혼자 두지 말고 and_groups 묶음 안에만 쓴다.\n' +
  '- name은 20자 안팎 명사구로, 등급·방식 말(적어도·최소·긴급 등)은 넣지 않는다 — 화면이 따로 보여 준다.\n' +
  '- 규칙 하나로 옮길 수 없는 요구(본문·출처·날짜 조건, 여러 등급을 한꺼번에)는 가장 가까운 규칙 하나만 만들고 notes에 못 담은 부분을 적는다.';
var UR_NL_TOOL = {
  name: 'make_rule',
  description: '운영자 문장을 긴급도 낱말 규칙 하나로 기록한다.',
  input_schema: {
    type: 'object',
    properties: {
      name: { type: 'string', description: '규칙 이름 — 20자 안팎 명사구' },
      mode: { type: 'string', enum: ['min', 'set'] },
      level: { type: 'string', enum: ['긴급', '보통', '참고'] },
      any_words: { type: 'array', items: { type: 'string' }, description: '이 중 하나 이상 있어야 함(비우면 안 됨)' },
      and_groups: { type: 'array', items: { type: 'array', items: { type: 'string' } }, description: '묶음마다 그중 하나 이상 더 있어야 함(없으면 빈 배열)' },
      none_words: { type: 'array', items: { type: 'string' }, description: '하나라도 있으면 안 걸림(없으면 빈 배열)' },
      notes: { type: 'string', description: '운영자에게 알릴 점 — 없으면 빈 문자열' }
    },
    required: ['name', 'mode', 'level', 'any_words', 'and_groups', 'none_words', 'notes']
  }
};
// 우리 팀 탭에서만(#251) — ④ AI 문장 조건(sentence, 선택)을 더한 도구와 지시문. 공통 탭은 UR_NL_TOOL·UR_NL_SYSTEM 그대로
// (문장 조건은 팀 규칙만 — DB CHECK, 설계안 §10-2 C7). 200자는 설명과 _urFormErrors로 지킨다(도구 스키마 길이 제약은 넣지 않음)
var UR_NL_TEAM_SENTENCE =
  '(우리 팀 탭) 낱말만으로 가를 수 없는 뜻·어조 조건(문제를 제기하는, 부정적인, 비판하는, 통신사에 불리한 등)은 notes가 아니라 ' +
  'sentence에 한 문장으로 적는다. 그때 any 낱말은 주제 낱말로 넓게(그 주제의 여러 꼴을 빠짐없이) 잡는다 — 뜻은 sentence가 거른다. ' +
  '이 탭에서는 위 요령의 「성격을 좁히는 말 → 대표 낱말 묶음」을 쓰지 않는다: 성격 낱말 묶음은 AI가 보기 전에 기사를 먼저 떨어뜨리므로 ' +
  '성격은 sentence에만 두고, and_groups에는 주제를 좁히는 조건(회사·기관·서비스 등)만 넣는다. ' +
  'sentence는 200자 안의 한 문장(예: 「공공·지하철 와이파이 관련 문제(부정적)를 제기하는 기사」)이고, 그런 조건이 없으면 빈 문자열로 둔다.';
function _urNlTool(team) {
  if (!team) return UR_NL_TOOL;
  var t = JSON.parse(JSON.stringify(UR_NL_TOOL));
  t.input_schema.properties.sentence = {
    type: 'string',
    description: '(우리 팀 규칙만, 선택) 낱말로 가를 수 없는 뜻·어조 조건 한 문장(200자 이내). ①~③ 낱말이 걸린 기사마다 AI가 이 문장에 맞는지 판정해 맞는 기사에만 규칙을 적용한다. 필요 없으면 빈 문자열'
  };
  return t;
}

async function urgencyRuleFromText(btn) {
  if (!_urCanEdit()) { _urMsg(_urTab === 'team' ? teamEditGateMsg() : '공통 규칙은 관리자만 만들 수 있습니다.', true); return; }
  var ta = document.getElementById('ur-f-nl');
  var text = ((ta && ta.value) || '').trim();
  if (!text) { _urMsg('만들고 싶은 규칙을 문장으로 적어 주세요.', true); return; }
  // 본보기 = 공통 규칙 + (팀 탭이면) 우리 팀 규칙. 칸만 채우므로 어느 탭이든 같은 방식(#250)
  var team = _urTab === 'team', tid = myTeamId();
  var examples = _urRules.filter(function(r) {
    return r.team_id == null || (team && tid != null && r.team_id != null && Number(r.team_id) === tid);
  }).map(function(r) {
    var ex = { name: _urShortName(r), mode: r.mode, level: r.level, any_words: r.any_words || [],
               and_groups: _urGroups(r.and_any), none_words: r.none_words || [] };
    if (team && UrgencyRules.hasSentence(r)) ex.sentence = _urSentenceNorm(r.sentence);   // 우리 팀 문장 조건 규칙 본보기(#251)
    return ex;
  });
  if (btn) btn.disabled = true;
  _urMsg('AI가 규칙으로 옮기는 중...');
  try {
    var res = await claudeFetch({
      site: 'urgency_rule_nl',
      method: 'POST',
      body: JSON.stringify({
        // Haiku 5.5(2026-10-17, 모델 전환 판정 §6 #21) — 도구 강제라 추론은 건너뛴다. 거부면 도구 블록이 없어 아래 오류로 간다
        model: 'claude-haiku-5-5', max_tokens: 800,
        system: UR_NL_SYSTEM +
          (team ? ('\n\n[이번 규칙은 「' + myTeamName() + '」 팀 규칙이다 — 그 팀이 보는 등급에만 적용된다. 그 팀의 관점으로 옮긴다]\n' + UR_NL_TEAM_SENTENCE) : '') +
          '\n\n[지금 저장된 규칙 — 본보기]\n' + JSON.stringify(examples),
        tools: [_urNlTool(team)], tool_choice: { type: 'tool', name: 'make_rule' },
        messages: [{ role: 'user', content: text.slice(0, 500) }]
      })
    });
    var data = await res.json();
    if (data.error) throw new Error(data.error.message || 'API 오류');
    var tu = (data.content || []).find(function(b) { return b.type === 'tool_use'; });
    if (!tu || !tu.input) throw new Error('AI 응답에 규칙이 없습니다');
    var o = tu.input;
    var words = function(a) { return (Array.isArray(a) ? a : []).map(function(w) { return String(w).trim(); }).filter(Boolean); };
    var set = function(k, v) { var e = document.getElementById(k); if (e) e.value = v; };
    if (o.name) set('ur-f-note', String(o.name).trim());
    if (UrgencyRules.MODES.indexOf(o.mode) !== -1) set('ur-f-mode', o.mode);
    if (UrgencyRules.LEVELS.indexOf(o.level) !== -1) set('ur-f-level', o.level);
    set('ur-f-any', words(o.any_words).join(', '));
    set('ur-f-and', (Array.isArray(o.and_groups) ? o.and_groups : []).map(words)
      .filter(function(g) { return g.length; }).map(function(g) { return g.join(', '); }).join('\n'));
    set('ur-f-none', words(o.none_words).join(', '));
    // AI 확인 조건(#251) — 우리 팀 탭에서만. 규칙 전체를 옮긴 결과라 비어 오면 칸도 비운다(200자 초과는 미리보기·저장이 알린다)
    if (team) set('ur-f-sentence', typeof o.sentence === 'string' ? o.sentence.trim() : '');
    // 채운 세부를 펼치고(#249 보론) 안내·AI 메모는 세부 안 「이렇게 읽힙니다」 바로 아래에 — 저장은 여전히 운영자가 보고 누른다(#249)
    _urDetailOpen(true);
    var aiNote = document.getElementById('ur-f-ai-note');
    if (aiNote) {
      var memo = o.notes && String(o.notes).trim() ? String(o.notes).trim() : '';
      aiNote.innerHTML = '✨ AI가 칸을 채웠습니다 — 위 문장과 아래 미리보기에서 엉뚱한 기사가 없는지 보고, 필요하면 고친 뒤 저장하세요.' +
        (memo ? '<br><b>AI 메모</b>: ' + escHtml(memo) : '');
      aiNote.style.display = '';
    }
    _urMsg('');
    _urFormSentence();
    previewUrgencyRules();
  } catch (e) {
    _urMsg('변환 실패: ' + (e.message || e) + ' — 「규칙 세부」를 눌러 직접 적을 수도 있습니다.', true);
  } finally {
    if (btn) btn.disabled = false;
  }
}

async function saveUrgencyRule(btn) {
  if (!sb) return;
  var team = _urTab === 'team';
  if (!_urCanEdit()) { _urMsg(team ? teamEditGateMsg() : '공통 규칙은 관리자만 저장할 수 있습니다.', true); return; }
  var row = _urFormRow();
  var errs = _urFormErrors(row);
  if (!row.note) errs.push('규칙 이름을 적어 주세요');
  if (team && row.team_id == null) errs.push('팀이 지정되지 않은 계정입니다');
  if (errs.length) { _urMsg(errs.join(' / '), true); return; }
  if (team) {
    // F6·§2-4·§8(#277 S3) — 지금 폼 그대로 돈 미리보기가 있어야 하고, 넓은 낱말 올림 규칙은 막고, 확인 창에 바뀌는 수·비용·내림을
    var pre = _urLastPreview;
    if (!pre || pre.sig !== _urFormSig()) { _urMsg('먼저 「이 규칙으로 미리 보기」를 눌러 바뀌는 기사와 비용을 확인해 주세요.', true); _urSaveGate(); return; }
    if (pre.wide) { _urMsg('낱말이 넓어(60일 ' + pre.hit60.toLocaleString('ko-KR') + '건) 저장할 수 없습니다 — AI 확인 조건을 넣거나 낱말을 좁혀 주세요.', true); return; }
    var lines = ['우리 팀 기사 ' + pre.changed.toLocaleString('ko-KR') + '건의 우리 팀 등급이 바로 바뀝니다(불러온 기사 기준).'];
    if (pre.ask) lines.push('AI 확인 대기 ' + pre.ask.toLocaleString('ko-KR') + '건 · 약 ' + _urWonEst(Math.min(pre.ask, UR_VERDICT_REQ_CAP)) + '원');
    if (pre.lowering) {
      lines.push('최근 60일 공통 중요 ' + pre.lowered + '건을 우리 팀에서 내립니다 — 그 기사는 우리 팀 구독자에게 중요 알림이 가지 않습니다.' +
        (pre.lowPend ? ' (AI 확인 대기 ' + pre.lowPend + '건 더)' : ''));
      if (UrgencyRules.hasSentence(row)) lines.push('AI 확인 조건이 있는 내림 규칙은 알림을 막지 못하고 화면 등급만 내립니다.');
    }
    if (pre.order) lines.push('⚠️ 내림 규칙이 올림 규칙보다 앞에 있습니다(거름 규칙이 아니면 뒤로).');
    if (!confirm(lines.join('\n') + '\n\n저장할까요?')) return;
  }
  if (btn) btn.disabled = true;
  _urMsg('저장 중...');
  try {
    var resp;
    // 돌려받는 sentence_rev(#251) = 트리거가 정한 문장 판(문장이 바뀔 때만 +1) — 재적용이 그 판으로 대기 행을 넣는다
    var RET = 'id,sentence_rev,updated_at';
    if (_urEditing) {
      var upd = Object.assign({}, row); delete upd.id; delete upd.team_id;
      resp = await sb.from('urgency_rules').update(upd).eq('id', row.id).select(RET);
    } else {
      resp = await sb.from('urgency_rules').insert(row).select(RET);
    }
    if (resp.error) throw resp.error;
    if (!resp.data || !resp.data.length) throw new Error('저장된 행이 없습니다(권한 확인)');
    var saved = resp.data[0];
    await loadUrgencySources(true);
    renderUrgencyRules();
    cancelUrgencyRuleEdit();
    if (!team) {
      _urMsg('저장됨 — 다음 뉴스 수집(10분 간격)부터 새 기사에 적용됩니다. 이미 저장된 기사는 바뀌지 않습니다.');
      return;
    }
    // 다시 읽은 규칙이 방금 저장한 행보다 옛것이면(loadUrgencySources는 조회 실패를 경고로만 남긴다) 옛 정의·옛 문장 판으로
    // 재적용하게 된다 — 멈추고 알린다(#251)
    var fresh = _urRulesById()[saved.id];
    if (!fresh || (Number(fresh.sentence_rev) || 0) < (Number(saved.sentence_rev) || 0) ||
        (saved.updated_at && fresh.updated_at && Date.parse(fresh.updated_at) < Date.parse(saved.updated_at))) {
      _urMsg('규칙은 저장됐지만 규칙 목록을 다시 읽지 못해 불러온 기사에 바로 반영하지 못했습니다 — 새로고침 후 같은 규칙을 한 번 더 저장하면 반영합니다(앞으로 수집되는 기사에는 적용됩니다).', true);
      return;
    }
    // 팀 규칙은 저장하는 순간 불러온 기사에 다시 적용한다(#250 E4) — 수집 때 적용(크롤러)과 같은 입력·같은 함수.
    // 문장 조건 규칙은 판정된 기사만 걸리고, 판정 전 후보는 대기 행만 넣는다(판정은 다음 수집 때 크롤러, #251 C3)
    _urMsg('저장됨 — 우리 팀 기사에 바로 반영하는 중...');
    try {
      var st = await reapplyTeamRules();
      var n = st.added + st.changed + st.released;
      var msg = '저장됨 — 우리 팀 기사 ' + n.toLocaleString('ko-KR') + '건에 바로 반영(새로 걸림 ' + st.added + ' · 바뀜 ' + st.changed + ' · 해제 ' + st.released + '). 앞으로 수집되는 기사에도 적용됩니다.' +
        (st.skipped ? ' (그사이 팀에서 직접 고쳤거나 지워진 기사 ' + st.skipped + '건은 건너뜀)' : '');
      if (st.waiting) msg += ' · AI 판정 대기 ' + st.waiting.toLocaleString('ko-KR') + '건 — ' + _urJudgeEta(st.waiting) + ' 판정해 반영(약 ' + _urWonEst(st.waiting) + '원)';
      if (st.capped) msg += ' — 판정 전 기사가 많아 최근 ' + UR_VERDICT_REQ_CAP + '건만 요청했습니다(나머지 ' + st.capped.toLocaleString('ko-KR') + '건은 같은 규칙을 한 번 더 저장하면 요청)';
      if (st.reqError) msg += ' ⚠️ AI 판정 요청 실패: ' + st.reqError;
      _urMsg(msg, !!st.reqError);
      _urTeamCostRender();
    } catch (e2) {
      console.warn('[팀 규칙] 즉시 재적용 실패:', e2);
      _urMsg('규칙은 저장됐지만 불러온 기사에 바로 반영하지 못했습니다: ' + ((e2 && e2.message) || e2) +
        ' — 같은 규칙을 한 번 더 저장하면 다시 반영합니다(앞으로 수집되는 기사에는 적용됩니다).', true);
    }
  } catch(e) {
    _urMsg('저장 실패: ' + (e.message || e), true);
  } finally {
    if (btn) btn.disabled = false;
  }
}

// ════════════════════════════════════════════
//  긴급도 팀 층 (#250, 2026-09-27, 설계안 §10 — Fable 재검토)
//  공통값(news_feed.importance || urgency) 위에 팀 값(표 team_urgency)을 **읽을 때 덧씌운다** — news_feed는 건드리지 않는다.
//  팀 값 = 사람 수정(human) > 팀 규칙(rule — 저장된 urgency가 아니라 **지금 규칙 정의로 다시 계산**) > 공통값. ai 행(세션 C
//  팀 AI)은 저장값 그대로. 계산은 전부 _shared/urgency_rules.js(effectiveTeamUrgency·divisionUrgency·teamRuleDecision·
//  ruleInputText) — Python urgency_rules.py와 같은 케이스 파일(tests/fixtures/urgency_team_cases.json)로 검증한다.
//  누가 무엇을 보나: 팀이 있는 승인 계정(관리자 포함) = 우리 팀 값 · 실장(팀 없음 + division) = 실 팀들 중 가장 높은 값(보기만) ·
//  그 밖(비로그인·미승인·팀 없음) = 공통값 — 팀 표를 조회하지 않는다(anon은 권한도 없다).
//  공통값·당일 브리핑 🔴(syncBriefingUrgency)·알림·아침 브리핑은 팀 값을 보지 않는다(세션 B 몫).
//  고친 사람 이름은 화면에 내지 않는다(E7) — set_by는 DB에만(관리자 확인용).
//  사내판: 콘솔 ported.js가 이 파일의 뉴스 목록·등급 함수를 옮겨 쓴다 — _newsAbsorb·setNewsImportance·showNewsDetail·
//  _urgencySourceHtml이 이 층을 부르게 바뀌었으니 port_watch 통보 대상(팀 표 자체는 사내와 무관, 설계안 §8).
// ════════════════════════════════════════════
var _teamsAll = [];              // teams(id,name,division,sort_order) sort_order 순 — 로그인 때 한 번, 계정 관리와 공용
var _teamsPromise = null;
var _teamRows = {};              // 팀 계정: news_id → team_urgency 행 / 실장: news_id → { team_id: 행 }
var _teamRowsMode = null;        // 'team' | 'division' | null(덧씌우기 없음 = 공통값)
var _divTeamIds = [];            // 실장: 그 실 팀 id(sort_order 순) — divisionUrgency의 team_ids
var _teamLayerKey = null;        // 어느 계정·팀·실 기준으로 불러왔나 — 바뀔 때만 다시 읽는다
var _teamLayerPromise = null;
var _teamLayerError = '';        // 팀 등급을 못 읽었으면 그 이유(머리줄 ⚠️)
var _gradeView = 'team';         // 머리줄 「등급 기준」 — 'team'(우리 팀·우리 실) | 'common'
var TEAM_URG_COLS = 'news_id,team_id,urgency,source,rule_id,updated_at';
try { if (localStorage.getItem('newsGradeView') === 'common') _gradeView = 'common'; } catch (e) { /* 저장소 막힘(사생활 모드 등) — 기본값 */ }

function _teamName(id) {
  for (var i = 0; i < _teamsAll.length; i++) if (Number(_teamsAll[i].id) === Number(id)) return _teamsAll[i].name;
  return '팀 ' + id;
}
function myTeamName() {
  if (currentProfile && currentProfile.teams && currentProfile.teams.name) return currentProfile.teams.name;
  var tid = myTeamId();
  return tid != null ? _teamName(tid) : '우리 팀';
}

function loadTeamsList(force) {
  if (!sb || !aiReady()) return Promise.resolve(_teamsAll);
  if (_teamsPromise && !force) return _teamsPromise;
  var p = (async function() {
    var r = await sb.from('teams').select('id,name,division,sort_order')
      .order('sort_order', { ascending: true, nullsFirst: false }).order('id');
    if (r.error) throw r.error;
    _teamsAll = r.data || [];
    return _teamsAll;
  })();
  _teamsPromise = p;
  p.catch(function() { if (_teamsPromise === p) _teamsPromise = null; });
  return p;
}

// applyAuthUI 끝에서 불린다 — 계정·팀·실이 그대로면 아무것도 안 한다(비로그인은 늘 여기서 끝, 조회 0회)
function refreshTeamLayer() {
  var tid = myTeamId(), div = myDivision();
  var key = (tid != null || div) ? [currentUser ? currentUser.id : '', tid, div].join('|') : null;
  if (key === _teamLayerKey) { _gradeViewUI(); return _teamLayerPromise || Promise.resolve(); }
  _teamLayerKey = key;
  _teamLayerError = '';
  var had = _teamRowsMode != null;
  _teamRows = {}; _teamRowsMode = null; _divTeamIds = []; _teamLayerPromise = null;   // 앞 계정의 팀 값을 남기지 않는다
  if (!currentUser) { _teamsAll = []; _teamsPromise = null; }
  _gradeViewUI();
  if (had) applyTeamOverlay();
  if (!key) return Promise.resolve();
  var p = loadTeamLayer(key);
  _teamLayerPromise = p;
  return p;
}

// 규칙(전체 — 꺼진 것 포함, rule 행 재계산용)·팀 목록을 먼저, 그다음 팀 행 → 덧씌우기
async function loadTeamLayer(key) {
  try {
    await Promise.all([loadUrgencySources(), loadTeamsList()]);
    if (key !== _teamLayerKey) return;
    await loadTeamRows();
    if (key !== _teamLayerKey) return;
    _teamLayerError = '';
    applyTeamOverlay();
  } catch (e) {
    if (key !== _teamLayerKey) return;
    _teamLayerError = (e && e.message) || String(e);
    console.warn('[팀 층] 팀 등급을 불러오지 못함 — 공통값으로 표시:', _teamLayerError);
  }
  _gradeViewUI();
  _urRenderTabs();
}

// team_urgency 읽기 — RLS가 이미 자기 팀·자기 실로 좁히지만 관리자는 전 팀이 보이므로 팀 id로 거른다.
// 페이지 = 유일 정렬(news_id, team_id) + 건수 먼저 + Promise.all(#117·#233)
async function loadTeamRows() {
  var tid = myTeamId(), div = myDivision();
  var mode = tid != null ? 'team' : (div ? 'division' : null);
  if (!sb || !mode) { _teamRows = {}; _teamRowsMode = null; _divTeamIds = []; return; }
  var ids = mode === 'team' ? [tid]
    : _teamsAll.filter(function(t) { return t.division === div; }).map(function(t) { return Number(t.id); });
  if (!ids.length) throw new Error(div + ' 소속 팀을 찾지 못함(팀 목록 조회 확인)');
  var scope = function(b) { return mode === 'team' ? b.eq('team_id', tid) : b.in('team_id', ids); };
  var PAGE = 1000, MAX_PAGES = 100;
  var head = await scope(sb.from('team_urgency').select('news_id', { count: 'exact', head: true }));
  if (head.error) throw head.error;
  var pages = Math.ceil((head.count || 0) / PAGE);
  if (pages > MAX_PAGES) { console.warn('[팀 층] 팀 행 ' + head.count + '건이 안전상한을 넘어 일부만 읽습니다'); pages = MAX_PAGES; }
  var reqs = [];
  for (var p = 0; p < pages; p++) {
    reqs.push(scope(sb.from('team_urgency').select(TEAM_URG_COLS))
      .order('news_id').order('team_id').range(p * PAGE, p * PAGE + PAGE - 1));
  }
  var resps = await Promise.all(reqs);
  var map = {};
  resps.forEach(function(r) {
    if (r.error) throw r.error;
    (r.data || []).forEach(function(row) {
      row.team_id = Number(row.team_id);
      var k = String(row.news_id);
      if (mode === 'team') map[k] = row;
      else (map[k] = map[k] || {})[row.team_id] = row;
    });
  });
  _teamRows = map; _teamRowsMode = mode; _divTeamIds = mode === 'division' ? ids : [];
}

// 규칙 id → 행(표 전체, 꺼진 것 포함). _urRules가 새로 읽히면(배열이 바뀌면) 다시 만든다
var _urByIdSrc = null, _urByIdMap = {};
function _urRulesById() {
  if (_urByIdSrc !== _urRules) {
    _urByIdMap = {};
    (_urRules || []).forEach(function(r) { _urByIdMap[r.id] = r; });
    _urByIdSrc = _urRules;
  }
  return _urByIdMap;
}

// 기사 하나 — n._common(공통값), n._teamEff(팀/실 값과 출처), n._importance(지금 보기 기준의 보이는 등급)
function _overlayItem(n) {
  var common = n.importance || n.urgency || classifyNewsImportance(n);
  n._common = common;
  var eff = null;
  if (_teamRowsMode === 'team') {
    var row = _teamRows[String(n.id)] || null;
    var e = UrgencyRules.effectiveTeamUrgency(common, row, _urRulesById());
    eff = { level: e.level, source: e.source, row: row };
  } else if (_teamRowsMode === 'division') {
    var rows = _teamRows[String(n.id)];
    if (!rows) eff = { division: true, level: common, teams: _divTeamIds.slice(), anyTeam: false };
    else {
      var rb = _urRulesById();
      var d = UrgencyRules.divisionUrgency(common, rows, rb, _divTeamIds);
      var any = _divTeamIds.some(function(t) { return UrgencyRules.effectiveTeamUrgency(common, rows[t], rb).source !== 'common'; });
      eff = { division: true, level: d.level, teams: d.teams, anyTeam: any };
    }
  }
  n._teamEff = eff;
  n._importance = (eff && _gradeView !== 'common') ? eff.level : common;
}

// 불러온 기사 전부 다시 덧씌우기 — 보이는 등급이 하나라도 바뀌면 묶음 캐시 무효화(#130) 후 다시 그림
function applyTeamOverlay() {
  var changed = false;
  newsDataCache.forEach(function(n) {
    var before = n._importance;
    _overlayItem(n);
    if (n._importance !== before) changed = true;
  });
  if (changed) { _newsCacheVer++; renderNewsList(); }
  if (selectedNewsId != null) _refreshNewsGradeUI(selectedNewsId);
}

function setNewsGradeView(v) {
  _gradeView = v === 'common' ? 'common' : 'team';
  try { localStorage.setItem('newsGradeView', _gradeView); } catch (e) { /* 기억만 못 할 뿐 화면은 바뀐다 */ }
  _gradeViewUI();
  applyTeamOverlay();
}

// 뉴스 머리줄 「등급 기준: 우리 팀 | 공통」(실장은 「우리 실 | 공통」) — 팀 계정·실장에게만
function _gradeViewUI() {
  var box = document.getElementById('news-grade-view');
  if (!box) return;
  var tid = myTeamId(), div = myDivision();
  if (tid == null && !div) { box.style.display = 'none'; box.innerHTML = ''; return; }
  var chip = function(v, label, title) {
    var on = _gradeView === v;
    return '<span onclick="setNewsGradeView(\'' + v + '\')" title="' + escHtml(title) + '" style="cursor:pointer;font-size:10.5px;padding:2px 8px;border-radius:10px;white-space:nowrap;border:0.5px solid ' +
      (on ? 'var(--accent)' : 'var(--border-mid)') + ';color:' + (on ? 'var(--accent)' : 'var(--text-tertiary)') + ';background:' + (on ? 'var(--accent-light)' : 'transparent') + '">' + label + '</span>';
  };
  box.innerHTML = '<span style="font-size:10.5px;color:var(--text-tertiary);white-space:nowrap">등급 기준:</span>' +
    chip('team', tid != null ? '우리 팀' : '우리 실',
      tid != null ? myTeamName() + ' 등급으로 봅니다 — 공통값 위에 우리 팀 수정·팀 규칙을 덧씌운 값'
                  : div + ' 팀들이 보는 등급 중 가장 높은 값으로 봅니다(보기만)') +
    chip('common', '공통', '모든 이용자가 함께 보는 공통 등급 — 알림·브리핑 기준') +
    (_teamLayerError ? '<span title="' + escHtml('팀 등급을 불러오지 못해 공통값으로 보입니다: ' + _teamLayerError) + '" style="font-size:11px;color:#b45309;cursor:help">⚠️</span>' : '');
  box.style.display = 'inline-flex';
}

function _kstYmd(ts) {
  var t = Date.parse(ts || '');
  return isNaN(t) ? '' : new Date(t + 9 * 3600 * 1000).toISOString().slice(0, 10);
}
function _lvRo(lv) { return _urLvLabel(lv) + (lv === '보통' ? '으로' : '로'); }   // 중요로·보통으로·참고로

// 우리 팀 등급 표시 문법 넷(F2, 팀 채점 설계 §9) — 뉴스 상세·채점 화면·우리 팀 탭이 같은 함수를 쓴다.
//   공통 따름 「공통을 따름 (보통)」 · 팀 규칙 「팀 규칙 「이름」」 · 우리 팀 수정 · AI 확인 「문장」(문장 조건 규칙)
// 10-04 임시 계정 시험 F2: 팀 값이 없을 때도 우리 팀 칸을 진하게 칠해 「이미 정해 둔 값」으로 읽혔다 → set=false면 칠하지 않는다.
// level = 우리 팀이 보는 값, source = effectiveTeamUrgency의 출처, rule = 그 값을 정한 규칙 행(없으면 null).
// 반환 { text, tip, set } — 사람 이름은 넣지 않는다(E7)
function _teamGradeLabel(level, source, rule) {
  var lv = _urLvLabel(level);
  if (source === 'human') return { text: '우리 팀 수정', tip: '우리 팀에서 직접 고친 값', set: true };
  if (source === 'ai') return { text: '우리 팀 AI', tip: '우리 팀 관점으로 AI가 판정한 값', set: true };
  if (source === 'rule' || source === 'cand') {
    if (rule && UrgencyRules.hasSentence(rule)) {
      var s = _urSentenceNorm(rule.sentence);
      return { text: 'AI 확인 「' + (s.length > 24 ? s.slice(0, 24) + '…' : s) + '」',
               tip: '우리 팀 규칙 「' + _urShortName(rule) + '」(' + _urModeLabel(rule.mode, rule.level) + ') — AI 확인 조건: 「' + s + '」', set: true };
    }
    var nm = rule ? _urShortName(rule) : '';
    return { text: '팀 규칙 「' + (nm || '이름 없음') + '」', tip: rule ? (rule.note || rule.id) + ' (' + _urModeLabel(rule.mode, rule.level) + ')' : '', set: true };
  }
  return { text: '공통을 따름 (' + lv + ')', tip: '우리 팀이 따로 정한 값이 없어 공통 등급을 그대로 봅니다', set: false };
}

// 팀 층 이름표 — 팀 값이 공통과 다른 출처일 때만(공통이면 '' → 호출부가 공통 이름표). 사람 이름은 넣지 않는다(E7)
function _teamSourceHtml(n) {
  var te = n && n._teamEff;
  if (!te) return '';
  var st = 'font-size:10px;color:var(--text-tertiary);white-space:nowrap';
  if (te.division) {
    if (!te.anyTeam) return '';
    var names = te.teams.map(_teamName);
    if (te.teams.length && te.teams.length === _divTeamIds.length)
      return '<span style="' + st + '" title="' + escHtml('실 모든 팀이 ' + _lvRo(te.level) + ' 봄(팀 수정·팀 규칙 포함)') + '">· 실 전체 팀</span>';
    return '<span style="' + st + '" title="' + escHtml('이 실 팀들이 보는 등급 중 가장 높은 값 — ' + _lvRo(te.level) + ' 본 팀: ' + names.join(', ')) + '">· ' +
      escHtml(_lvRo(te.level) + ' 본 팀: ' + names.join('·')) + '</span>';
  }
  if (te.source === 'human') {
    var d = _kstYmd(te.row && te.row.updated_at);
    var md = d ? parseInt(d.slice(5, 7), 10) + '/' + parseInt(d.slice(8, 10), 10) : '';
    return '<span style="' + st + '" title="' + escHtml('우리 팀에서 직접 고친 값' + (d ? ' · 마지막 수정 ' + d : '')) + '">· 우리 팀 수정' + (md ? ' · ' + md : '') + '</span>';
  }
  if (te.source === 'rule') {
    var rid = te.row && te.row.rule_id;
    var r = _urRulesById()[rid];
    var lb = _teamGradeLabel(te.level, 'rule', r || null);   // 「팀 규칙 「이름」」 / 「AI 확인 「문장」」(F2 문법)
    var tip = r ? lb.tip : rid;
    // 문장 조건 규칙(#251) — 판정 이유는 판정 기록을 이미 읽었을 때만 풍선말에(여기서는 조회하지 않는다)
    if (r && UrgencyRules.hasSentence(r)) {
      var vr = _verdictRowFor(n.id, r);
      if (vr && vr.status === 'done' && vr.reason) tip += ' · AI 판단: ' + vr.reason;
    }
    return '<span style="' + st + '" title="' + escHtml(tip) + '">· ' + escHtml(r ? lb.text : '팀 규칙 「' + rid + '」') + '</span>';
  }
  if (te.source === 'ai') return '<span style="' + st + '" title="우리 팀 관점으로 AI가 판정한 값">· 우리 팀 AI</span>';
  return '';
}

// 우리 팀이 보는 값(보기 기준과 무관) → { level, source, row } — 팀 행을 아직 못 읽었으면 공통값
function _teamEffOf(n) {
  var common = n._common || n.importance || n.urgency || '참고';
  if (_teamRowsMode !== 'team') return { level: common, source: 'common', row: null };
  var row = _teamRows[String(n.id)] || null;
  var e = UrgencyRules.effectiveTeamUrgency(common, row, _urRulesById());
  return { level: e.level, source: e.source, row: row };
}

// isSet = 우리 팀이 정한 값인가(F2) — 아니면(공통을 따름) 지금 값 칸을 칠하지 않고 테두리만 그 색으로
function _teamSelHtml(newsId, current, isSet) {
  if (isSet === undefined) isSet = true;
  return ['긴급', '보통', '참고'].map(function(v) {
    var r = IMPORTANCE_RULES[v] || {};
    var act = (current === v), fill = act && isSet;
    return '<span onclick="setTeamImportance(\'' + newsId + '\',\'' + v + '\')" ' +
      (act && !isSet ? 'title="지금은 공통 등급을 따르는 값 — 누르면 아무것도 바뀌지 않습니다" ' : '') +
      'style="cursor:pointer;font-size:10px;padding:2px 7px;border-radius:4px;white-space:nowrap;border:1px ' + (act && !isSet ? 'dashed ' : 'solid ') + (act ? r.color : 'var(--border-secondary)') + ';' +
      'color:' + (fill ? '#fff' : (act ? r.color : 'var(--text-tertiary)')) + ';background:' + (fill ? r.color : 'transparent') + '">' + (v === '긴급' ? '중요' : v) + '</span>';
  }).join('');
}

// 상세 모달의 등급 고르기 묶음 — 관리자: 「공통」(+ 팀이 있으면 「우리 팀」) / 팀 계정: 「우리 팀 등급」 + 공통값 흐리게 /
// 실장: 「우리 실 등급」 보기만 / 그 밖: 종전 잠긴 「중요도 수정」 그대로
function _impBlockHtml(n) {
  var id = n.id;
  var common = n._common || n.importance || n.urgency || '참고';
  var admin = isAdminUser(), tid = myTeamId(), div = myDivision();
  var lbl = function(t) { return '<span style="font-size:10px;color:var(--text-tertiary);white-space:nowrap">' + t + '</span>'; };
  var muted = function(t) { return '<span style="font-size:10px;color:var(--text-muted);white-space:nowrap">' + t + '</span>'; };
  var line = function(inner) { return '<div style="display:flex;align-items:center;gap:5px;flex-wrap:wrap">' + inner + '</div>'; };
  var out = '';
  if (admin || (tid == null && !div)) {
    var two = admin && tid != null;
    out += line(lbl(two ? '공통' : '중요도 수정') +
      '<span id="imp-sel-' + id + '" title="' + (two ? '모든 이용자·알림·브리핑이 함께 보는 값 — 수정 내역은 공통 AI 분류 학습에 반영됩니다' : '수정 내역은 AI 분류 학습에 반영됩니다') +
      '" style="display:inline-flex;gap:4px">' + _impSelHtml(id, common) + '</span>');
  }
  if (tid != null) {
    var te = _teamEffOf(n);
    var tl = _teamGradeLabel(te.level, te.source, te.source === 'rule' && te.row ? (_urRulesById()[te.row.rule_id] || null) : null);
    out += line(lbl(admin ? '우리 팀' : '우리 팀 등급') +
      '<span id="imp-tsel-' + id + '" title="' + escHtml(myTeamName() + ' 화면에만 적용 — 공통값·알림·브리핑은 그대로. 수정 내역은 우리 팀 학습 기록에만 남습니다') + '" style="display:inline-flex;gap:4px">' +
        _teamSelHtml(id, te.level, tl.set) + '</span>' +
      '<span style="font-size:10px;color:' + (tl.set ? 'var(--text-secondary)' : 'var(--text-muted)') + ';white-space:nowrap" title="' + escHtml(tl.tip) + '">· ' + escHtml(tl.text) + '</span>' +
      (admin || !tl.set ? '' : muted('공통: ' + escHtml(_urLvLabel(common)))) +
      (te.source === 'human'
        ? '<span onclick="revertTeamImportance(\'' + id + '\')" title="우리 팀이 고친 값을 지우고 공통값(우리 팀 규칙에 걸리면 그 값)으로 돌아갑니다" ' +
          'style="cursor:pointer;font-size:10px;color:var(--accent);white-space:nowrap;text-decoration:underline">공통값으로 되돌리기</span>'
        : ''));
    var ai = _teamVerdictLineHtml(n, te);   // 문장 조건 규칙이 정한 값이면 「AI 판정: 해당 — 이유」 한 줄(#251)
    if (ai) out += line(ai);
  } else if (div) {
    var de = (n._teamEff && n._teamEff.division) ? n._teamEff : null;
    var dr = IMPORTANCE_RULES[de ? de.level : common] || IMPORTANCE_RULES['참고'];
    out += line(lbl('우리 실 등급') +
      '<span style="font-size:10px;font-weight:700;padding:1px 7px;border-radius:4px;white-space:nowrap;color:' + dr.color + ';background:' + dr.bg + '">' + dr.label + '</span>' +
      ((de && _teamSourceHtml(n)) || muted('· 실 모든 팀이 공통값')) +
      muted('공통: ' + escHtml(_urLvLabel(common))) + muted('(보기만)'));
  }
  return out;
}

// 상세 모달의 배지·출처·고르기 묶음을 지금 값으로(목록은 호출부가 다시 그린다)
function _refreshNewsGradeUI(newsId) {
  var n = newsDataCache.find(function(x) { return String(x.id) === String(newsId); });
  if (!n) return;
  var rule = IMPORTANCE_RULES[n._importance] || IMPORTANCE_RULES['참고'];
  var badge = document.getElementById('importance-badge-' + newsId);
  if (badge) { badge.textContent = rule.label; badge.style.color = rule.color; badge.style.background = rule.bg; }
  var src = document.getElementById('imp-src-' + newsId);
  if (src) src.innerHTML = _urgencySourceHtml(n);
  var blk = document.getElementById('imp-block-' + newsId);
  if (blk) blk.innerHTML = _impBlockHtml(n);
}

// ── 우리 팀 등급 고치기 (E2·E8) — team_urgency(source human) + importance_feedback 팀 행. 공통값·당일 브리핑은 그대로 ──
async function setTeamImportance(newsId, newVal) {
  if (!teamEditor()) { alert(teamEditGateMsg()); return; }
  var n = newsDataCache.find(function(x) { return String(x.id) === String(newsId); });
  if (!n || !sb || UrgencyRules.LEVELS.indexOf(newVal) === -1) return;
  if (_teamLayerPromise) { try { await _teamLayerPromise; } catch (e0) { /* 아래 상태 확인에서 걸러진다 */ } }
  if (_teamRowsMode !== 'team') {
    alert('우리 팀 등급을 아직 불러오지 못했습니다 — 새로고침 후 다시 시도해 주세요.' + (_teamLayerError ? '\n(' + _teamLayerError + ')' : ''));
    return;
  }
  var tid = myTeamId(), key = String(n.id);
  var oldRow = _teamRows[key] || null;
  var oldEff = _teamEffOf(n).level;
  if (oldEff === newVal) return;
  // F5(팀 채점 설계 §9, 10-04 임시 계정 시험): 공통값(= 규칙이 없을 때의 값) 또는 팀 규칙이 정할 값과 같은 값을 누르면 **되돌리기** —
  // 사람 수정 행·학습 기록을 새로 만들지 않는다(「긴급→긴급」 학습 줄·고정 행 오염). 사람 수정 행이 있으면 지우고, 없으면 아무것도 안 한다.
  // 「공통값에 고정」이 필요하면 팀 규칙을 고친다(규칙이 올린 기사를 공통값으로 누르면 안내만)
  var commonLv = n._common || n.importance || n.urgency || '참고';
  if (oldRow && oldRow.source === 'human') {
    var ruleLv = newVal === commonLv ? null : await _teamRuleLevelOf(n);
    if (newVal === commonLv || (ruleLv && newVal === ruleLv)) { await revertTeamImportance(newsId, { quiet: true }); return; }
  } else if (newVal === commonLv) {
    alert('공통값(' + _urLvLabel(commonLv) + ')과 같은 값이라 우리 팀 등급으로 따로 저장하지 않습니다.' +
      (oldRow && oldRow.source === 'rule' ? '\n지금 값은 우리 팀 규칙이 정했습니다 — 바꾸려면 「긴급도 설정 → 우리 팀」에서 그 규칙을 고치세요.' : ''));
    return;
  }
  // 화면부터 바꾸고(낙관적 갱신 — setNewsImportance와 같은 방식, #130) DB가 실패하면 되돌린다
  var apply = function(row) {
    if (row) _teamRows[key] = row; else delete _teamRows[key];
    _overlayItem(n);
    if (currentNewsFilter !== '전체') _newsCacheVer++;
    renderNewsList();
    _refreshNewsGradeUI(newsId);
  };
  apply({ news_id: n.id, team_id: tid, urgency: newVal, source: 'human', rule_id: null, updated_at: new Date().toISOString() });
  try {
    // updated_at·set_by는 트리거가 채운다(set_by = auth.uid() — 위조 불가)
    var up = await sb.from('team_urgency')
      .upsert({ news_id: n.id, team_id: tid, urgency: newVal, source: 'human', rule_id: null }, { onConflict: 'news_id,team_id' })
      .select(TEAM_URG_COLS);
    if (up.error) throw new Error(up.error.message);
    if (!up.data || !up.data.length) throw new Error('저장된 행이 없음(권한 확인)');
    var saved = up.data[0];
    saved.team_id = Number(saved.team_id);
    _teamRows[key] = saved;
  } catch (e) {
    apply(oldRow);
    alert('우리 팀 등급 수정 실패: ' + ((e && e.message) || e));
    return;
  }
  _refreshNewsGradeUI(newsId);   // 「마지막 수정」을 서버 시각으로
  // 팀 학습 기록 — (news_id, team_id) 한 행. ai_importance = 고치기 직전 우리 팀이 보던 값(처음 한 번만, 갱신 때는 보존).
  // 팀 값은 이미 저장됐으므로 여기서 실패해도 화면을 되돌리지 않고 알리기만 한다(#226)
  try {
    var fb = { title: n.title || '', summary: (n.summary || '').slice(0, 300),
               user_importance: newVal, updated_at: new Date().toISOString() };
    var ex = await sb.from('importance_feedback').select('id').eq('news_id', n.id).eq('team_id', tid).limit(1);
    if (ex.error) throw ex.error;
    var fw;
    if (ex.data && ex.data.length) {
      fw = await sb.from('importance_feedback').update(fb).eq('id', ex.data[0].id).select('id');
    } else {
      fb.news_id = n.id; fb.team_id = tid; fb.ai_importance = oldEff;
      fw = await sb.from('importance_feedback').insert(fb).select('id');
    }
    if (fw.error) throw fw.error;
    if (!fw.data || !fw.data.length) throw new Error('기록된 행이 없음(권한 확인)');
  } catch (e2) {
    console.warn('[팀 등급] 팀 학습 기록 실패:', e2);
    alert('우리 팀 등급은 저장됐지만 팀 학습 기록(importance_feedback) 저장에 실패했습니다: ' + ((e2 && e2.message) || e2));
  }
}

// 우리 팀의 켜진 팀 규칙 — 표 조회 순서(position, id) 그대로(크롤러와 같은 순서, 첫 적중 하나가 정함)
function _teamEnabledRules(tid) {
  return _urRules.filter(function(r) { return r.enabled && r.team_id != null && Number(r.team_id) === tid; });
}

// 사람 수정이 없다면 우리 팀 규칙이 정할 값(F5) — 수집 때와 같은 입력(검색 요약·그 기사 판정 기록)·같은 함수. 규칙에 안 걸리거나
// 못 읽으면 null(호출부는 종전처럼 사람 수정으로 저장 — 실패를 되돌리기로 넘기지 않는다)
async function _teamRuleLevelOf(n) {
  try {
    var rules = _teamEnabledRules(myTeamId());
    if (!rules.length) return null;
    var screen = await _screenTextOf(n.id);
    var vm = rules.some(UrgencyRules.hasSentence) ? UrgencyRules.verdictMap(await _loadNewsVerdicts(n.id, true)) : {};
    var dec = UrgencyRules.teamRuleDecisionJudged(rules, n.title || '', UrgencyRules.ruleInputText(screen, n.summary),
                                                  n._common || n.importance || n.urgency || '참고', vm);
    return dec ? dec.level : null;
  } catch (e) {
    console.warn('[팀 등급] 규칙 값 계산 실패(되돌리기 판단 생략):', e);
    return null;
  }
}

// ── 「공통값으로 되돌리기」 — 우리 팀 사람 수정 행 + 팀 학습 기록을 지우고, 그 기사에 팀 규칙을 다시 판정 ──
// opts.quiet = 확인 창 없이(F5 — 같은 값을 눌러 되돌릴 때)
async function revertTeamImportance(newsId, opts) {
  if (!teamEditor()) { alert(teamEditGateMsg()); return; }
  var n = newsDataCache.find(function(x) { return String(x.id) === String(newsId); });
  if (!n || !sb) return;
  var tid = myTeamId(), key = String(n.id);
  var row = _teamRows[key];
  if (!row || row.source !== 'human') return;
  if (!(opts && opts.quiet) && !confirm('우리 팀이 고친 등급을 지우고 공통값(우리 팀 규칙에 걸리면 그 값)으로 되돌릴까요?')) return;
  try {
    // RLS 삭제는 막혀도 오류 없이 0행 — 지운 행 수로 성공을 판정한다(#48)
    var d = await sb.from('team_urgency').delete().eq('news_id', n.id).eq('team_id', tid).eq('source', 'human').select('news_id');
    if (d.error) throw new Error(d.error.message);
    if (!d.data || !d.data.length) throw new Error('지운 행이 없습니다(권한 확인 또는 이미 되돌려짐)');
  } catch (e) {
    alert('되돌리기 실패: ' + ((e && e.message) || e));
    return;
  }
  delete _teamRows[key];
  var warns = [];
  try {
    var f = await sb.from('importance_feedback').delete().eq('news_id', n.id).eq('team_id', tid).select('id');
    if (f.error) throw f.error;
    if (!f.data || !f.data.length) console.warn('[팀 등급] 되돌리기 — 지운 팀 학습 기록 0건(원래 없었거나 권한):', newsId);
  } catch (e2) {
    console.warn('[팀 등급] 팀 학습 기록 삭제 실패:', e2);
    warns.push('팀 학습 기록 삭제 실패: ' + ((e2 && e2.message) || e2));
  }
  // 팀 규칙 다시 판정 — 수집 때와 같은 입력(검색 요약 → 없으면 저장 요약)·같은 함수.
  // 규칙은 **새로 읽은 것**으로 계산한다(#251 검토) — 페이지를 연 뒤 팀원이 규칙·문장을 바꿨을 수 있고, 대기 행의 문장 판은 지금 판이어야
  // 한다. loadUrgencySources는 실패해도 경고만 남기고 옛 목록을 두므로 배열이 새것인지로 성공을 가린다 — 실패(또는 옛 공용 파일이
  // 섞여 문장 조건을 못 셀 때)면 규칙 행·대기 행을 쓰지 않고 알린다(사람 수정 행 삭제는 위에서 끝났다).
  // 문장 조건(#251): 이 기사의 판정 기록을 새로 읽어 판정이 참인 문장 규칙만 걸리게 하고(못 읽으면 규칙 행을 넣지 않고 알린다),
  // 판정 기록이 아예 없는 문장 규칙 후보는 대기 행을 넣는다 — 판정은 다음 수집부터 크롤러(C3)
  var reqRows = [];
  var rulesBefore = _urRules;
  try { await loadUrgencySources(true); } catch (e0) { /* 아래 배열 비교로 가린다 */ }
  var rulesFresh = _urRules !== rulesBefore;
  var fallbackBlock = _UR_SENTENCE_FALLBACK && _teamEnabledRules(tid).some(function(r) { return !!_urSentenceNorm(r.sentence); });
  if (!rulesFresh || fallbackBlock) {
    warns.push((rulesFresh ? '화면 파일이 섞여(옛 긴급도 규칙 파일) AI 확인 조건 규칙을 계산할 수 없어' : '규칙 목록을 다시 읽지 못해') +
      ' 우리 팀 규칙은 지금 다시 적용하지 않았습니다 — 다음에 우리 팀 규칙을 저장하면(또는 수집이 이 기사를 다시 판정하면) 적용됩니다');
  } else {
    try {
      var tRules = _teamEnabledRules(tid);   // 새로 읽은 규칙 — 대기 행의 sentence_rev도 여기서(_verdictPendingRows)
      if (tRules.length) {
        var screen = await _screenTextOf(n.id);
        var common = n._common || n.importance || n.urgency || '참고';
        var tTitle = n.title || '', tText = UrgencyRules.ruleInputText(screen, n.summary);
        var anySent = tRules.some(UrgencyRules.hasSentence);
        var vm = anySent ? UrgencyRules.verdictMap(await _loadNewsVerdicts(n.id, true)) : {};
        var dec = UrgencyRules.teamRuleDecisionJudged(tRules, tTitle, tText, common, vm);
        if (anySent) reqRows = _verdictPendingRows(tRules, n, tTitle, tText, vm, tid).rows;
        if (dec) {
          var ins = await sb.from('team_urgency')
            .insert({ news_id: n.id, team_id: tid, urgency: dec.level, source: 'rule', rule_id: dec.rule_id })
            .select(TEAM_URG_COLS);
          if (ins.error) throw new Error(ins.error.message);
          if (!ins.data || !ins.data.length) throw new Error('규칙 행이 저장되지 않음(권한 확인)');
          var nr = ins.data[0];
          nr.team_id = Number(nr.team_id);
          _teamRows[key] = nr;
        }
      }
    } catch (e3) {
      console.warn('[팀 등급] 팀 규칙 다시 적용 실패:', e3);
      warns.push('팀 규칙 다시 적용 실패: ' + ((e3 && e3.message) || e3));
    }
  }
  if (reqRows.length) {
    try { await _verdictRequest(reqRows); }
    catch (e4) {
      console.warn('[팀 등급] AI 판정 요청 실패:', e4);
      warns.push('AI 확인 요청 실패: ' + ((e4 && e4.message) || e4));
    }
  }
  _overlayItem(n);
  _newsCacheVer++;
  renderNewsList();
  _refreshNewsGradeUI(newsId);
  if (warns.length) alert('공통값으로 되돌렸습니다. 다만 ' + warns.join(' / '));
}

// ── 수집 때 규칙이 본 검색 요약(news_feed.screen_text, ≤300자) — 규칙 편집기(미리보기·즉시 재적용)·되돌리기에만 ──
// 목록 조회(NEWS_LIST_COLS)에 넣지 않는 이유: 모두의 첫 화면에 수 MB가 더 실린다. 필요한 사람만 한 번(5분 재사용).
// 요약 자리 = UrgencyRules.ruleInputText(screen_text, summary) — 크롤러(수집 때 적용)와 같은 입력이어야 결과가 같다.
var _screenTextsPromise = null, _screenTextsAt = 0;
function loadScreenTexts(force) {
  if (!sb) return Promise.resolve({});
  if (_screenTextsPromise && !force && Date.now() - _screenTextsAt < 5 * 60 * 1000) return _screenTextsPromise;
  var p = (async function() {
    var PAGE = 1000, MAX_PAGES = 60;
    var head = await sb.from('news_feed').select('id', { count: 'exact', head: true }).not('screen_text', 'is', null);
    if (head.error) throw head.error;
    var pages = Math.min(Math.ceil((head.count || 0) / PAGE), MAX_PAGES);
    var reqs = [];
    for (var i = 0; i < pages; i++) {
      reqs.push(sb.from('news_feed').select('id,screen_text').not('screen_text', 'is', null)
        .order('id').range(i * PAGE, i * PAGE + PAGE - 1));
    }
    var resps = await Promise.all(reqs);
    var map = {};
    resps.forEach(function(r) {
      if (r.error) throw r.error;
      (r.data || []).forEach(function(x) { map[String(x.id)] = x.screen_text; });
    });
    return map;
  })();
  _screenTextsPromise = p; _screenTextsAt = Date.now();
  p.catch(function() { if (_screenTextsPromise === p) _screenTextsPromise = null; });
  return p;
}
async function _screenTextOf(newsId) {
  var r = await sb.from('news_feed').select('screen_text').eq('id', newsId).maybeSingle();
  if (r.error) throw r.error;
  return r.data ? r.data.screen_text : null;
}

// ════════════════════════════════════════════
//  AI 문장 조건 판정 기록 (#251, 2026-09-27, 설계안 §10-2 — Fable 재검토)
//  팀 규칙의 ④ 문장 조건은 낱말(①~③)이 걸린 기사마다 **크롤러가** Haiku로 한 번 판정해 표 urgency_rule_verdicts에
//  (규칙 id, 문장 판 sentence_rev, 기사)로 저장한다 — 같은 기사는 다시 묻지 않고, 문장을 고치면 판이 올라 그 규칙만 다시 판정.
//  브라우저는 AI를 부르지 않는다(C3): 저장된 판정을 읽어 규칙 목록에 반영하고(UrgencyRules.teamRuleDecisionJudged — 판정이
//  참인 문장 규칙만 걸림, 대기·없음·거짓 = 안 걸림 → 뒤 규칙이 정함), 규칙 저장·되돌리기 때 판정 기록이 아예 없는 후보만
//  대기(pending) 행으로 넣는다. RLS: 읽기 = 관리자·자기 팀·실장(team_urgency와 같음) / 넣기 = 자기 팀 승인 계정이 지금 판의
//  켜진 문장 규칙에 빈 대기 행만(requested_by는 트리거) / 판정 칸 쓰기·고치기·지우기 = service_role(크롤러)만.
//  읽는 때: 편집 창 우리 팀 탭·재적용·되돌리기·문장 규칙 행의 기사 상세(그 기사 것만) — 첫 화면에서는 조회하지 않는다.
//  사내판: 기사 상세 경로(_impBlockHtml·_teamSourceHtml)가 여기 함수를 부르지만 팀 id가 있을 때만 — 사내 콘솔은 myTeamId·
//  _overlayItem을 덮어써 팀 층이 늘 없으므로 이 분기가 돌지 않는다(설계안 §10-1 사내판 회신).
// ════════════════════════════════════════════
var VERDICT_COLS = 'rule_id,sentence_rev,news_id,status,verdict,reason,input_kind,cost_usd,judged_at';
var UR_VERDICT_REQ_CAP = 500;    // 저장 한 번에 넣는 대기 행 상한(최근 기사부터) — 나머지는 다시 저장하면 넣는다
var UR_VERDICT_WON = 2;          // 판정 어림 비용(원/기사) — 미리보기·저장 알림용
var UR_VERDICT_PER_RUN = 100;    // 크롤러가 10분 실행마다 판정하는 최대 건수(crawler.py SENTENCE_PER_RUN_MAX, 모든 팀 합산) — 안내 문구용
var VD_REFRESH_MS = 2 * 60 * 1000;   // 기사 상세: 조회 오류 다시 시도·대기 상태 다시 읽기 간격
var _vdKey = null;               // 어느 계정·팀·실 기준인가 — 바뀌면 기록을 비운다(앞 계정의 판정을 남기지 않는다)
var _vdAll = false;              // 팀(실) 전체를 읽었나 — 참이면 _vdByNews에 없는 기사 = 판정 기록 없음
var _vdByNews = {};              // news_id → 판정 행 배열(팀 계정 = 우리 팀, 실장 = 실 팀들)
var _vdPromise = null, _vdAt = 0, _vdError = '';
var _vdGen = 0;                  // 전체 조회 차례 — 늦게 끝난 옛 조회가 새 조회 결과를 덮지 않게
var _vdLoadedStart = 0;          // 지금 기록을 채운 전체 조회의 시작 시각 — 그보다 먼저 시작한 기사 하나 조회는 덮지 않는다
var _vdOne = {};                 // news_id → { p, error } — 기사 하나만 읽기(상세 화면)

function _vdSync() {
  var tid = myTeamId(), div = myDivision();
  var key = (tid != null || div) ? [currentUser ? currentUser.id : '', tid, div].join('|') : null;
  if (key !== _vdKey) {
    _vdKey = key; _vdAll = false; _vdByNews = {}; _vdPromise = null; _vdAt = 0; _vdError = ''; _vdOne = {};
    _vdGen++; _vdLoadedStart = 0;
  }
  return key;
}

// 판정 기록 전체(팀 계정 = 우리 팀, 실장 = 실 팀들, 관리자라도 팀이 없으면 읽지 않음). 2분 안이면 재사용, force = 새로.
// 페이지 = 유일 정렬(PK rule_id, sentence_rev, news_id)로 짧은 페이지가 나올 때까지. 일부만 읽고 계산하면 맞다고 판정된
// 규칙 행까지 풀 수 있으므로 안전상한을 넘으면 실패로 돌린다
function loadSentenceVerdicts(force) {
  var key = _vdSync();
  if (!sb || !key) return Promise.resolve(false);
  if (_vdPromise && !force && Date.now() - _vdAt < 2 * 60 * 1000) return _vdPromise;
  var tid = myTeamId(), div = myDivision();
  var gen = ++_vdGen, started = Date.now();
  var p = (async function() {
    var ids = tid != null ? [tid]
      : _teamsAll.filter(function(t) { return t.division === div; }).map(function(t) { return Number(t.id); });
    if (!ids.length) throw new Error(div + ' 소속 팀을 찾지 못함(팀 목록 조회 확인)');
    var scope = function(b) { return tid != null ? b.eq('team_id', tid) : b.in('team_id', ids); };
    var PAGE = 1000, MAX_PAGES = 50, map = {}, done = false;
    for (var i = 0; i < MAX_PAGES; i++) {
      var r = await scope(sb.from('urgency_rule_verdicts').select(VERDICT_COLS))
        .order('rule_id').order('sentence_rev').order('news_id').range(i * PAGE, i * PAGE + PAGE - 1);
      if (r.error) throw r.error;
      (r.data || []).forEach(function(v) { var k = String(v.news_id); (map[k] = map[k] || []).push(v); });
      if (!r.data || r.data.length < PAGE) { done = true; break; }
    }
    if (!done) throw new Error('판정 기록이 안전상한(' + (MAX_PAGES * PAGE).toLocaleString('ko-KR') + '건)을 넘음');
    if (key !== _vdKey) return false;   // 그사이 계정이 바뀜
    if (gen !== _vdGen) {               // 그사이 더 새 조회가 시작됨 — 그 결과를 기다린다(옛 결과로 덮지 않음)
      return _vdPromise ? _vdPromise.then(function() { return _vdAll; }, function() { return _vdAll; }) : _vdAll;
    }
    _vdByNews = map; _vdAll = true; _vdError = ''; _vdOne = {}; _vdLoadedStart = started;
    return true;
  })();
  _vdPromise = p; _vdAt = Date.now(); _vdError = '';
  p.catch(function(e) {
    if (_vdPromise === p) _vdPromise = null;
    if (key === _vdKey && gen === _vdGen) _vdError = (e && e.message) || String(e);
  });
  return p;
}

// 기사 하나의 우리 팀 판정 기록(상세 화면·되돌리기) — 읽은 것은 _vdByNews에 넣는다.
// _vdOne[id] = { p, at(시작), done, doneAt, error } — 오류는 VD_REFRESH_MS 동안만 들고 있다가 다시 읽는다(_teamVerdictLineHtml)
function _loadNewsVerdicts(newsId, force) {
  var key = _vdSync(), k = String(newsId), tid = myTeamId();
  if (!sb || !key || tid == null) return Promise.resolve([]);
  var prev = _vdOne[k];
  if (!force && prev && !prev.error) return prev.p;
  // okAt = 마지막으로 성공한 조회의 시작 시각(실패한 다시 읽기가 앞 성공을 지우지 않게 이어 받는다)
  var st = { at: Date.now(), done: false, doneAt: 0, error: '', okAt: prev ? (prev.okAt || 0) : 0 };
  st.p = (async function() {
    var r = await sb.from('urgency_rule_verdicts').select(VERDICT_COLS).eq('news_id', newsId).eq('team_id', tid);
    if (r.error) throw r.error;
    var rows = r.data || [];
    if (key === _vdKey && st.at >= _vdLoadedStart) _vdByNews[k] = rows;   // 이보다 늦게 시작한 전체 조회가 이미 채웠으면 그대로
    return rows;
  })();
  _vdOne[k] = st;
  st.p.then(function() { st.done = true; st.doneAt = Date.now(); st.okAt = st.at; },
            function(e) { st.done = true; st.doneAt = Date.now(); st.error = (e && e.message) || String(e); });
  return st.p;
}
// 그 기사 판정 기록을 언제 읽었나(ms) — 기사 하나 조회(성공)와 전체 조회 중 늦은 쪽의 시작 시각, 모르면 0
function _vdFetchedAt(newsId) {
  var one = _vdOne[String(newsId)];
  return Math.max(one ? (one.okAt || 0) : 0, _vdAll ? _vdLoadedStart : 0);
}

// 읽어 둔 기록만 본다(조회하지 않음) — 배열, 모르면 null(전체도 그 기사도 아직 안 읽음)
function _verdictRowsOf(newsId) {
  _vdSync();
  var k = String(newsId);
  if (Object.prototype.hasOwnProperty.call(_vdByNews, k)) return _vdByNews[k];
  return _vdAll ? [] : null;
}
// 그 규칙의 **지금 문장 판** 기록 한 행(상태 무관) 또는 null
function _verdictRowFor(newsId, rule) {
  var rows = _verdictRowsOf(newsId);
  if (!rows || !rule) return null;
  var rev = Number(rule.sentence_rev) || 0;
  for (var i = 0; i < rows.length; i++) {
    if (rows[i].rule_id === rule.id && Number(rows[i].sentence_rev) === rev) return rows[i];
  }
  return null;
}
// 기사 하나의 판정 사전 {rule_id: {'<판>': bool}} — UrgencyRules 문장 함수에는 늘 기사별로 넘긴다
function _verdictMapFor(newsId) { return UrgencyRules.verdictMap(_verdictRowsOf(newsId) || []); }

// 이 기사에서 판정을 물어야 할 문장 규칙(sentenceCandidates) 중 **지금 판의 기록이 아예 없는 것만** 대기 행으로.
// 행이 이미 있으면 넣지 않는다 — pending·wait_body·stale(지금 판이면 크롤러가 되살림)은 waiting으로 세고,
// failed는 끝난 상태라(크롤러가 다시 묻지 않음, 관리자만 되돌림) 대기로 세지 않는다
function _verdictPendingRows(rules, n, title, text, vm, tid) {
  var out = { rows: [], waiting: 0 }, rb = _urRulesById();
  UrgencyRules.sentenceCandidates(rules, title, text, vm).forEach(function(rid) {
    var r = rb[rid];
    if (!r) return;
    var ex = _verdictRowFor(n.id, r);
    if (ex) { if (ex.status !== 'failed') out.waiting++; return; }
    out.rows.push({ rule_id: r.id, sentence_rev: Number(r.sentence_rev) || 0, news_id: n.id, team_id: tid });
  });
  return out;
}

// 60일 정리로 지워지지 않은 기사 id(문자열 Set) — 외래키 23503 뒤 다시 넣을 때
async function _aliveNewsIds(ids) {
  var alive = new Set();
  for (var i = 0; i < ids.length; i += 200) {
    var q = await sb.from('news_feed').select('id').in('id', ids.slice(i, i + 200));
    if (q.error) throw new Error('기사 확인 실패: ' + q.error.message);
    (q.data || []).forEach(function(x) { alive.add(String(x.id)); });
  }
  return alive;
}

// 대기 행 넣기 — {rule_id, sentence_rev, news_id, team_id}만 보낸다(상태·판정 칸은 기본값, RLS가 빈 대기 행만 허용).
// PK 충돌은 건너뛴다(ignoreDuplicates = ON CONFLICT DO NOTHING — 이미 판정·대기 중인 행을 덮지 않는다). 지워진 기사(23503)가
// 섞이면 살아 있는 기사만 다시. 넣은 행은 읽어 둔 기록에도 더한다. 반환 = 실제로 넣은 수
async function _verdictRequest(rows) {
  var n = 0;
  var ins = function(c) {
    return sb.from('urgency_rule_verdicts').upsert(c, { onConflict: 'rule_id,sentence_rev,news_id', ignoreDuplicates: true }).select(VERDICT_COLS);
  };
  for (var i = 0; i < rows.length; i += 500) {
    var chunk = rows.slice(i, i + 500);
    var r = await ins(chunk);
    if (r.error && r.error.code === '23503') {
      var alive = await _aliveNewsIds(chunk.map(function(x) { return x.news_id; }));
      chunk = chunk.filter(function(x) { return alive.has(String(x.news_id)); });
      if (!chunk.length) continue;
      r = await ins(chunk);
    }
    if (r.error) {
      throw new Error((r.error.code === '42501' ? '권한 확인 — 그사이 규칙이 꺼졌거나 AI 확인 조건이 바뀌었을 수 있습니다(다시 저장해 주세요): ' : '') + r.error.message);
    }
    (r.data || []).forEach(function(v) {
      var k = String(v.news_id);
      if (_vdAll || Object.prototype.hasOwnProperty.call(_vdByNews, k)) (_vdByNews[k] = _vdByNews[k] || []).push(v);
    });
    n += (r.data || []).length;
  }
  return n;
}

// 기사 상세 「AI 판정: 해당 — 이유」 한 줄 — 우리 팀 값이 문장 조건 규칙에서 왔을 때만. 판정 기록을 아직 모르면 이 기사 것만
// 한 번 읽고(_loadNewsVerdicts) 다시 그린다. 판정은 크롤러(Haiku)가 한 것 — 여기서는 저장된 결과를 보여 줄 뿐이다.
// 조회 오류는 VD_REFRESH_MS(2분) 동안만 보여 주고 그 뒤 다시 그릴 때 다시 읽는다. 끝나지 않은 상태(대기·본문 대기·되살릴 stale·
// 기록 없음)를 2분 넘게 들고 있으면 상세를 다시 열 때 그 기사 것만 새로 읽는다 — 그사이 크롤러가 판정했을 수 있다(#251 검토)
function _teamVerdictLineHtml(n, te) {
  if (!n || !te || te.source !== 'rule' || !te.row) return '';
  var r = _urRulesById()[te.row.rule_id];
  if (!r || !UrgencyRules.hasSentence(r)) return '';
  var k = String(n.id);
  var span = function(text, tip) {
    return '<span style="font-size:10px;color:var(--text-tertiary);line-height:1.5"' + (tip ? ' title="' + escHtml(tip) + '"' : '') + '>AI 판정: ' + escHtml(text) + '</span>';
  };
  var one = _vdOne[k], busy = !!(one && !one.done);
  var errFresh = !!(one && one.error && Date.now() - one.doneAt < VD_REFRESH_MS);   // 방금 실패 — 2분 동안은 다시 묻지 않는다(되풀이 조회 방지)
  var reload = function() { var again = function() { _refreshNewsGradeUI(k); }; _loadNewsVerdicts(k, true).then(again, again); };
  if (!_verdictRowsOf(k)) {
    if (errFresh) return span('기록을 불러오지 못했습니다', one.error);
    if (!busy) reload();
    return span('불러오는 중…');
  }
  var vr = _verdictRowFor(k, r);
  if ((!vr || (vr.status !== 'done' && vr.status !== 'failed')) && !busy && !errFresh &&
      Date.now() - _vdFetchedAt(k) >= VD_REFRESH_MS) reload();
  var KIND = { body: '제목·요약·본문 앞부분', snippet: '제목·검색 요약', title: '제목만' };
  var tip = 'AI 확인 조건: 「' + _urSentenceNorm(r.sentence) + '」' +
    (vr && vr.input_kind ? ' · 판정에 쓴 글: ' + (KIND[vr.input_kind] || vr.input_kind) : '') +
    (vr && vr.judged_at ? ' · 판정 ' + _kstYmd(vr.judged_at) : '');
  if (!vr) return span('지금 조건으로는 아직 판정 기록이 없습니다', tip);
  if (vr.status === 'done') return span((vr.verdict ? '해당' : '아님') + (vr.reason ? ' — ' + vr.reason : ''), tip);
  if (vr.status === 'failed') return span('판정 실패 — 직접 확인', tip + ' · ' + _UR_FAILED_TIP);   // 끝난 상태(크롤러가 다시 묻지 않음)
  return span('대기 — ' + _urWaitText(vr), tip);
}

// 이번 달(KST 1일 0시부터) 판정 건수·비용 — 읽어 둔 기록에서(편집 창 우리 팀 탭 머리줄)
function _kstMonthStartMs() {
  var k = new Date(Date.now() + 9 * 3600 * 1000);   // KST 벽시계를 UTC 칸으로 읽는다
  return Date.UTC(k.getUTCFullYear(), k.getUTCMonth(), 1) - 9 * 3600 * 1000;
}
function _verdictMonthStats() {
  var from = _kstMonthStartMs(), n = 0, cost = 0;
  Object.keys(_vdByNews).forEach(function(k) {
    _vdByNews[k].forEach(function(v) {
      var t = Date.parse(v.judged_at || '');
      if (isNaN(t) || t < from) return;
      n++; cost += Number(v.cost_usd) || 0;
    });
  });
  return { n: n, cost: cost };
}

// 팀당 월 AI 문장 판정 기준 금액(달러) — app_config sentence_rule_budget_usd(글자 → 실수, 0보다 커야 함), 없거나 이상하면 2.
// 크롤러 _sentence_budget_cap과 같은 규칙(기준을 처음 넘는 실행에서 운영자 알림 1회, 판정은 계속 — C4). 페이지당 한 번 읽는다
var UR_BUDGET_DEFAULT_USD = 2;
var _urBudgetUsd = null, _urBudgetPromise = null;
function _urLoadBudget() {
  if (_urBudgetPromise) return _urBudgetPromise;
  if (!sb) return Promise.resolve(UR_BUDGET_DEFAULT_USD);
  var p = Promise.resolve(sb.from('app_config').select('value').eq('key', 'sentence_rule_budget_usd').limit(1)).then(function(r) {
    var v = (!r.error && r.data && r.data[0]) ? Number(String(r.data[0].value == null ? '' : r.data[0].value).trim()) : NaN;
    _urBudgetUsd = v > 0 ? v : UR_BUDGET_DEFAULT_USD;   // NaN·0·음수·빈 글자 → 기본값
    return _urBudgetUsd;
  }, function(e) {
    console.warn('[문장 판정] 비용 기준 조회 실패 — 기본 $' + UR_BUDGET_DEFAULT_USD + ':', e);
    _urBudgetPromise = null;                               // 다음에 탭을 열 때 다시 묻는다
    return UR_BUDGET_DEFAULT_USD;
  });
  _urBudgetPromise = p;
  return p;
}
// 편집 창 우리 팀 탭을 열 때 — 판정 기록·비용 기준을 읽고 머리줄 비용 줄을 다시 그린다
function _urLoadTeamVerdicts(force) {
  if (!teamEditor()) return Promise.resolve();
  var p = loadSentenceVerdicts(force);
  _urTeamCostRender();
  var b = _urLoadBudget().then(function() { _urTeamCostRender(); });
  return Promise.all([p.then(function() { _urTeamCostRender(); }, function(e) { console.warn('[문장 판정] 기록 조회 실패:', e); _urTeamCostRender(); }), b]);
}
// 「이번 달 AI 확인 N건 · 약 $X」 한 줄(#249 보론 — 기준 설명은 마우스를 올리면) — 기준 B = app_config sentence_rule_budget_usd(없으면 2)
function _urTeamCostRender() {
  var el = document.getElementById('ur-team-cost');
  if (!el) return;
  if (_urTab !== 'team' || !teamEditor()) { el.style.display = 'none'; el.innerHTML = ''; el.title = ''; return; }
  el.style.display = '';
  _vdSync();
  if (!_vdAll) {
    el.title = '';
    el.textContent = _vdError ? '이번 달 우리 팀 AI 확인 기록을 불러오지 못했습니다(' + _vdError + ')' : '이번 달 우리 팀 AI 확인 — 불러오는 중…';
    return;
  }
  var s = _verdictMonthStats();
  var cap = _urBudgetUsd != null ? _urBudgetUsd : UR_BUDGET_DEFAULT_USD;
  var capTxt = Number.isInteger(cap) ? String(cap) : cap.toFixed(2);
  el.title = 'AI 확인 조건 규칙의 이번 달 우리 팀 판정 비용 — 기준 $' + capTxt + '을 넘으면 운영자에게 알림, 판정은 계속';
  el.innerHTML = '이번 달 우리 팀 AI 확인 <b>' + s.n.toLocaleString('ko-KR') + '건</b> · 약 <b>$' + (s.cost >= 1 ? s.cost.toFixed(2) : s.cost.toFixed(3)) + '</b>' +
    (s.cost >= cap ? ' <span style="color:#b45309">⚠️ 기준 $' + escHtml(capTxt) + ' 넘음 — 운영자에게 알림, 판정은 계속</span>' : '');
}

// ── 우리 팀이 내린 공통 중요(팀 채점 설계 §8 ②, #277 S3) — 확인 상대는 팀(운영자 결정): 운영자 봇·구독자 봇 줄은 보내지 않는다 ──
// 우리 팀 값이 규칙·사람 수정으로 공통 중요보다 낮은 기사(불러온 기사, 공통값 = 지금 값). 알림은 우리 팀 값 기준이라
// 「중요만」 구독자에게는 그 기사가 가지 않는다. 계산은 덧씌우기와 같은 함수(_teamEffOf) — 조회 없음
function _urLoweredList(sinceMs) {
  if (_teamRowsMode !== 'team') return null;
  var out = [];
  newsDataCache.forEach(function(n) {
    if ((n._common || n.importance || n.urgency) !== '긴급') return;
    var t = Date.parse(n.published_at || n.created_at || '');
    if (isNaN(t) || t < sinceMs) return;
    var te = _teamEffOf(n);
    if (te.level === '긴급' || (te.source !== 'rule' && te.source !== 'human')) return;
    out.push({ n: n, te: te });
  });
  return out;
}
function _kstWeekStartMs() {   // 이번 주 월요일 0시(KST)
  var k = new Date(Date.now() + 9 * 3600 * 1000);
  var dow = (k.getUTCDay() + 6) % 7;   // 월 = 0
  return Date.UTC(k.getUTCFullYear(), k.getUTCMonth(), k.getUTCDate() - dow) - 9 * 3600 * 1000;
}
function _urLoweredRender() {
  var el = document.getElementById('ur-team-lowered');
  if (!el) return;
  if (_urTab !== 'team' || !teamEditor()) { el.style.display = 'none'; el.innerHTML = ''; return; }
  var list = _urLoweredList(_kstWeekStartMs());
  if (!list) { el.style.display = 'none'; el.innerHTML = ''; return; }
  el.style.display = '';
  if (!list.length) { el.innerHTML = '<span style="color:var(--text-tertiary)">⬇ 이번 주 우리 팀이 내린 공통 중요 0건</span>'; return; }
  var rb = _urRulesById();
  el.innerHTML = '<details><summary style="cursor:pointer;color:#b45309">⬇ 이번 주 우리 팀이 내린 공통 중요 <b>' + list.length + '건</b> — 우리 팀 구독자에게 중요 알림이 가지 않은 기사</summary>' +
    list.slice(0, 50).map(function(x) {
      var r = x.te.source === 'rule' && x.te.row ? rb[x.te.row.rule_id] : null;
      var by = x.te.source === 'human' ? '우리 팀 수정' : _teamGradeLabel(x.te.level, 'rule', r || null).text;
      return '<div style="padding:2px 0;color:var(--text-secondary)">· ' + escHtml((x.n.published_at || '').slice(5, 10)) + ' ' + escHtml(x.n.title || '') +
        ' <span style="color:var(--text-tertiary)">→ ' + escHtml(_urLvLabel(x.te.level)) + ' · ' + escHtml(by) + '</span></div>';
    }).join('') + (list.length > 50 ? '<div style="color:var(--text-tertiary)">… 외 ' + (list.length - 50) + '건</div>' : '') + '</details>';
}
// 규칙 줄 「⬇ 공통 중요 내림 N건(30일)」 — 그 규칙이 정한 우리 팀 값이 공통 중요보다 낮은 기사 수(내림 규칙만 표시)
function _urRuleLoweredCount(rule) {
  if (_teamRowsMode !== 'team') return null;
  var since = Date.now() - 30 * 86400000, n30 = 0;
  newsDataCache.forEach(function(n) {
    var row = _teamRows[String(n.id)];
    if (!row || row.source !== 'rule' || row.rule_id !== rule.id) return;
    if ((n._common || n.importance || n.urgency) !== '긴급') return;
    var t = Date.parse(n.published_at || n.created_at || '');
    if (isNaN(t) || t < since) return;
    if (_teamEffOf(n).level !== '긴급') n30++;
  });
  return n30;
}

// 팀 규칙 행 넣기 — 충돌(이미 행 있음)은 건너뛴다(ignoreDuplicates = ON CONFLICT DO NOTHING): 그사이 팀원이 넣은
// 사람 수정 행을 절대 덮지 않는다(크롤러와 같은 원칙). 60일 정리로 이미 지워진 기사(외래키 23503)가 섞이면
// 살아 있는 기사만 골라 한 번 더. 돌려주는 값 = 실제로 넣은 news_id 목록.
async function _teamRuleInsert(rows) {
  if (!rows.length) return [];
  var r = await sb.from('team_urgency').upsert(rows, { onConflict: 'news_id,team_id', ignoreDuplicates: true }).select('news_id');
  if (r.error && r.error.code === '23503') {
    var alive = await _aliveNewsIds(rows.map(function(x) { return x.news_id; }));
    var keep = rows.filter(function(x) { return alive.has(String(x.news_id)); });
    if (!keep.length) return [];
    r = await sb.from('team_urgency').upsert(keep, { onConflict: 'news_id,team_id', ignoreDuplicates: true }).select('news_id');
  }
  if (r.error) throw new Error('팀 규칙 행 저장 실패: ' + r.error.message);
  return (r.data || []).map(function(x) { return String(x.news_id); });
}

// ── 팀 규칙 저장 직후 즉시 재적용 (E4) — 불러온 기사 전부에 우리 팀의 켜진 규칙을 다시 돌려 team_urgency 규칙 행을 맞춘다 ──
// 사람(human)·팀 AI(ai) 행이 있는 기사는 건너뛴다. 결정 있음 → 규칙 행 새로/바꿈, 결정 없음 + 규칙 행 있음 → 해제(삭제).
// 바꿈은 '규칙 행 지우기(source=rule만) → 넣기(충돌 무시)'로 한다 — upsert(갱신)로 덮으면 그사이 팀원이 사람 수정으로 바꾼
// 행까지 규칙 값으로 덮을 수 있다. 입력 글 = ruleInputText(screen_text, summary), 기준 = 공통값 — 크롤러와 같다(AI 0회).
// 문장 조건(#251): 결정 = teamRuleDecisionJudged(기사마다 그 기사 판정 기록 — 판정이 참인 문장 규칙만 걸림). 판정 기록이 아예 없는
// 문장 규칙 후보는 대기 행을 넣는다(최근 기사부터 UR_VERDICT_REQ_CAP건) — 판정과 그 결과의 팀 행은 다음 수집 때 크롤러가 쓴다.
async function reapplyTeamRules() {
  var tid = myTeamId();
  if (tid == null || !sb) throw new Error('팀이 지정된 계정이 아닙니다');
  if (_newsFillPromise) { try { await _newsFillPromise; } catch (e0) { /* 1단계분만으로 진행 */ } }
  var texts = await loadScreenTexts(true);
  await loadTeamRows();   // 지금 DB 상태와 비교(다른 팀원의 수정·크롤러가 넣은 행 반영)
  if (_teamRowsMode !== 'team') throw new Error('우리 팀 등급을 불러오지 못했습니다');
  var rules = _teamEnabledRules(tid);
  // 옛 공용 파일이 섞였으면(_UR_SENTENCE_FALLBACK) 문장 조건 규칙을 낱말 규칙처럼 계산하게 된다 — 틀린 팀 행을 쓰지 않게 멈춘다
  if (_UR_SENTENCE_FALLBACK && rules.some(function(r) { return !!_urSentenceNorm(r.sentence); }))
    throw new Error('화면 파일이 섞여(옛 긴급도 규칙 파일) AI 확인 조건 규칙을 계산할 수 없습니다 — 새로고침(Ctrl+F5) 뒤 같은 규칙을 한 번 더 저장해 주세요');
  // 판정 기록은 팀 행 다음에 새로 읽는다(더 새것). 못 읽으면 멈춘다 — 빈 판정으로 돌리면 이미 '해당'으로 판정된 기사의
  // 규칙 행까지 안 걸림으로 계산해 풀어 버린다
  var anySent = rules.some(UrgencyRules.hasSentence);
  if (anySent) {
    await loadSentenceVerdicts(true);
    if (!_vdAll) throw new Error('AI 확인 기록을 불러오지 못했습니다');
  }
  var add = [], chg = [], rel = [], pend = [], waiting = 0;
  newsDataCache.forEach(function(n) {
    var key = String(n.id), row = _teamRows[key] || null;
    if (row && (row.source === 'human' || row.source === 'ai')) return;
    var common = n.importance || n.urgency || classifyNewsImportance(n);
    var title = n.title || '', text = UrgencyRules.ruleInputText(texts[key], n.summary);
    var vm = anySent ? _verdictMapFor(key) : {};
    var dec = rules.length ? UrgencyRules.teamRuleDecisionJudged(rules, title, text, common, vm) : null;
    if (dec) {
      var rec = { news_id: n.id, team_id: tid, urgency: dec.level, source: 'rule', rule_id: dec.rule_id };
      if (!row) add.push(rec);
      else if (row.rule_id !== dec.rule_id || row.urgency !== dec.level) chg.push(rec);
    } else if (row && row.source === 'rule') {
      rel.push(n.id);
    }
    if (anySent) {
      var pr = _verdictPendingRows(rules, n, title, text, vm, tid);
      waiting += pr.waiting;
      pr.rows.forEach(function(x) { pend.push({ rec: x, at: n.published_at || n.created_at || '' }); });
    }
  });
  // 1) 해제·바꿈 대상의 규칙 행 지우기 — 200건씩, 지운 행 수 확인(0이면 RLS에 막힌 것, #48)
  var delIds = rel.concat(chg.map(function(r) { return r.news_id; }));
  var deleted = new Set();
  for (var i = 0; i < delIds.length; i += 200) {
    var ids = delIds.slice(i, i + 200);
    var d = await sb.from('team_urgency').delete().in('news_id', ids).eq('team_id', tid).eq('source', 'rule').select('news_id');
    if (d.error) throw new Error('규칙 행 정리 실패: ' + d.error.message);
    if (!d.data || !d.data.length) throw new Error('규칙 행 정리 실패: 지운 행 0건(권한 확인)');
    if (d.data.length < ids.length) console.warn('[팀 규칙] 정리 ' + ids.length + '건 중 ' + d.data.length + '건만 지움 — 그사이 사람 수정으로 바뀐 행은 그대로 둔다');
    d.data.forEach(function(x) { deleted.add(String(x.news_id)); });
  }
  // 2) 새로 걸림 + (지운) 바꿈 넣기 — 500건씩, 모든 행 같은 키(news_id, team_id, urgency, source, rule_id)
  var ins = add.concat(chg.filter(function(r) { return deleted.has(String(r.news_id)); }));
  var inserted = new Set();
  for (var j = 0; j < ins.length; j += 500) {
    (await _teamRuleInsert(ins.slice(j, j + 500))).forEach(function(k) { inserted.add(k); });
  }
  // 3) 문장 조건 대기 행 — 최근 기사부터 UR_VERDICT_REQ_CAP건까지. 실패해도 위 반영은 그대로 두고 알린다
  pend.sort(function(x, y) { return y.at.localeCompare(x.at); });
  var capped = Math.max(0, pend.length - UR_VERDICT_REQ_CAP), requested = 0, reqError = '';
  try { requested = await _verdictRequest(pend.slice(0, UR_VERDICT_REQ_CAP).map(function(x) { return x.rec; })); }
  catch (e5) {
    console.warn('[팀 규칙] AI 문장 판정 요청 실패:', e5);
    reqError = (e5 && e5.message) || String(e5);
  }
  var a = add.filter(function(r) { return inserted.has(String(r.news_id)); }).length;
  var b = chg.filter(function(r) { return inserted.has(String(r.news_id)); }).length;
  var c = rel.filter(function(id) { return deleted.has(String(id)); }).length;
  await loadTeamRows();
  applyTeamOverlay();
  return { added: a, changed: b, released: c, skipped: add.length + chg.length + rel.length - a - b - c,
           requested: requested, waiting: waiting + requested, capped: capped, reqError: reqError };
}

// ════════════════════════════════════════════
//  팀 채점 화면 (#277 S3, 2026-10-04 — 설계 local_docs/팀채점_설계_261004.md §3·§4·§9·§10·§11, Fable 재검토 대기)
//  팀이 세트 기사(최대 20건)마다 「중요·보통·참고·모르겠음」을 답하면 RPC team_grading_score가 우리 팀 규칙이 그 답과 얼마나
//  맞는지 센다. 답은 **운영 등급과 분리** — team_urgency·importance_feedback에 쓰지 않는다(이 화면에 「우리 팀 등급으로 저장」 없음).
//  20건 = 고칠 몫(기사별 결과·틀린 갈래·고칠 안) + 확인용(건수만 — 고칠 때 안 본 기사로 과적합을 잰다, 몫은 slot 칸이라 GRANT 밖).
//  「다시 채점」 = 바꿀 규칙 후보(≤5)를 시험 표(team_grading_trials)에 넣는다 — 운영 규칙은 그대로. 낱말 부분은 여기서 바로(같은
//  매처 _shared/urgency_rules.js), AI 확인 조건은 크롤러가 다음 수집(10분)에 운영과 같은 함수·한 묶음으로 판정한다. 브라우저는 결과를
//  시험 결과 표(team_grading_trial_items)에 20건 모두 쓴다(점수 RPC가 읽음).
//  「적용」 = 마지막 다시 채점 후보를 운영 규칙으로 저장하고 시험을 applied로(applied_rev = {후보 번호: {rule_id, rev}}) — 크롤러가
//  시험 판정을 운영 판정 표로 옮겨 세트 기사의 운영 등급 = 시험 점수(설계 §3-2). 적용·닫기면 세트가 끝나고 확인용이 기사별로 공개된다.
//  권한: 읽기 = 관리자·우리 팀·우리 실장, 답·다시 채점·적용·닫기 = 우리 팀 승인 계정(관문은 RLS·트리거 — 하루 5회·후보 5개·답 잠금).
//  답하기 전에는 그 기사의 지금 팀 등급을 보이지 않는다 — 기준선을 보고 답을 맞추는 닻 효과를 막는다. 사람 이름은 내지 않는다(E7).
//  사내판: 반입 없음(사내 회신 10-03, 설계 §12) — 이 블록은 사내 콘솔이 옮겨 쓰는 함수가 아니다.
// ════════════════════════════════════════════
var GR_ANSWERS = ['긴급', '보통', '참고', '모르겠음'];
var GR_TRIAL_DAILY = 5, GR_CAND_MAX = 5, GR_POLL_MS = 45 * 1000;
var GR_ITEM_COLS = 'set_id,news_id,seq,hit_kind_at_build,common_level_at_build,team_level_at_build,team_source_at_build,rule_id_at_build,rule_sentence_at_build';
var GR_TRIAL_COLS = 'id,set_id,team_id,kind,status,candidates,applied_rev,cost_usd,created_at,judged_at,applied_at,copied_at,note';
var GR_NEWS_COLS = 'id,title,url,source,published_at,created_at,summary,screen_text,urgency';
// 틀린 갈래(DB grading_branch와 같은 코드, 설계 §4-4 + S1 추가분)
var GR_BRANCH = {
  ok_common: { t: '맞음(공통 그대로)', c: 'var(--green)' },
  ok: { t: '맞음(우리 팀 규칙 덕분)', c: 'var(--green)' },
  miss_word: { t: '정답보다 낮게 봄 — 우리 팀 규칙 낱말이 안 걸림', c: '#ef4444' },
  miss_sentence: { t: '정답보다 낮게 봄 — 낱말은 걸렸는데 AI 확인에서 빠짐', c: '#ef4444' },
  rule_level: { t: '정답보다 낮게 봄 — 걸린 규칙의 등급이 낮음', c: '#ef4444' },
  wide_word: { t: '정답보다 높게 봄 — 낱말 규칙이 넓음', c: '#b45309' },
  wide_sentence: { t: '정답보다 높게 봄 — AI 확인 조건이 넓음', c: '#b45309' },
  common_urgent_lowered: { t: '공통 중요를 잘못 내림', c: '#ef4444' },
  common_high: { t: '정답보다 높게 봄 — 규칙 없이 공통 등급이 높음', c: '#b45309' },
  human: { t: '우리 팀이 직접 고친 값과 다름(규칙으로 못 고침)', c: 'var(--text-secondary)' }
};
// #342 채점화면 §5-2 — own 모드(팀 설정 mode='own')에서 뜻이 반대가 되는 화면 문구. DB 값은 그대로, 채점 화면 안에서만
// (「긴급도 설정」 화면의 내림 판별은 그대로 — 그 화면은 mode를 모른다, 알려진 한계)
function _grOwn() { return !!(_gr && _gr.mode === 'own'); }
function _grLowering(r) { return _grOwn() ? false : _urIsLowering(r); }   // own에서 「보통 고정」은 받게 하는 규칙
function _grBranch(code) {
  if (code === 'common_urgent_lowered' && _grOwn()) return { t: '공통 중요인데 우리 규칙에 안 걸려 안 옴', c: '#ef4444' };
  if (code === 'recv_not_urgent') return { t: '받되 급하지 않음(팀 전용 — 관문 규칙은 중요 하나뿐)', c: 'var(--text-secondary)' };
  return GR_BRANCH[code] || { t: code, c: 'inherit' };
}
// 팀 전용 항목 ∧ 예측 중요 ∧ 답 보통 — 어떤 후보로도 맞출 수 없어 「조건이 넓음」으로 오도하지 않게 따로 센다(점수 RPC의 맞음 수는 그대로)
function _grRecvNotUrgent(newsId, level, answer) {
  var n = _gr && _gr.news[newsId];
  return !!(n && n.team_only && level === '긴급' && answer === '보통');
}
// 관문 규칙(§0 정의: 설정 gateIds ∧ 그 팀 ∧ 켜짐 ∧ 문장 있음) — 「놓침-낱말」 제안의 규칙 선택(팀 전용 항목)
function _grGateRules() {
  var g = {};
  ((_gr && _gr.gateIds) || []).forEach(function(x) { g[String(x)] = 1; });
  return _gr ? _teamEnabledRules(_gr.teamId).filter(function(r) { return g[String(r.id)] && UrgencyRules.hasSentence(r); }) : [];
}
var GR_ADVICE = {
  too_few: { t: '적용 판정 보류 — 확인용 답(모르겠음·회색지대 뺀 것)이 6건 미만이라 1건이 17점 넘게 흔듭니다', c: 'var(--text-secondary)' },
  incomplete: { t: '다시 채점이 아직 끝나지 않았습니다 — AI 확인 결과를 기다리는 기사가 있습니다', c: 'var(--text-secondary)' },
  lowered: { t: '적용 권장 안 함 — 확인용에서 공통 중요를 잘못 내립니다', c: '#ef4444' },
  worse: { t: '고칠 몫은 좋아졌을 수 있지만 확인용은 나빠졌습니다 — 정답에만 맞춘 규칙(과적합)일 수 있습니다', c: '#ef4444' },
  recommend: { t: '적용 권장 — 확인용이 기준선 이상이고 공통 중요를 잘못 내리지 않습니다', c: 'var(--green)' },
  neutral: { t: '확인용 1건 나빠짐 — 잡음 범위(적용은 팀 판단)', c: '#b45309' }
};
var GR_STOP = ['관련', '대한', '위한', '통해', '대해', '기반', '위해', '이후', '이전', '지난', '오는', '올해', '내년', '지금', '현재',
               '새로운', '이번', '해당', '추진', '기자', '뉴스', '사진', '오늘', '내일', '어제', '최근', '밝혔다', '나선다', '위해서'];
var _gr = null;              // 열린 세트 상태(_grLoad)
var _grPollTimer = null;
var _grPendingSet = null;    // 딥링크 ?p=grading&set= — 로그인 확정 뒤 연다
var _grPendingAsked = false, _grAuthBooted = false;
var _grTeamBox = null;       // 「긴급도 설정 → 우리 팀」 채점 상자 상태

// ── 우리 팀 탭 「채점」 상자 — 세트 상태 + 내가 아직 안 답한 수(「채점 대기 N건」, 설계 §10-5) ──
function _urGradingRender() {
  var el = document.getElementById('ur-team-grading');
  if (!el) return;
  var tid = myTeamId();
  if (_urTab !== 'team' || tid == null || !sb || !currentUser) { el.style.display = 'none'; el.innerHTML = ''; return; }
  el.style.display = '';
  var key = currentUser.id + '|' + tid;
  if (!_grTeamBox || _grTeamBox.key !== key) {
    var box = _grTeamBox = { key: key, loading: true };
    el.innerHTML = '<div style="font-size:11px;color:var(--text-tertiary)">우리 팀 채점 불러오는 중…</div>';
    (async function() {
      try {
        var s = await sb.from('team_grading_sets').select(GR_SET_COLS).eq('team_id', tid).order('id', { ascending: false }).limit(1);
        if (s.error) throw s.error;
        box.set = (s.data || [])[0] || null;
        if (box.set && (box.set.status === 'open' || box.set.status === 'scored')) {
          var res = await Promise.all([
            sb.from('team_grading_items').select('news_id', { count: 'exact', head: true }).eq('set_id', box.set.id),
            sb.from('team_grading_answers').select('news_id').eq('set_id', box.set.id).eq('user_id', currentUser.id)
          ]);
          if (res[0].error) throw res[0].error;
          if (res[1].error) throw res[1].error;
          box.total = res[0].count || 0; box.mine = (res[1].data || []).length;
        }
      } catch (e) { box.err = (e && e.message) || String(e); }
      box.loading = false;
      if (_grTeamBox === box) _urGradingRender();
    })();
    return;
  }
  var b = _grTeamBox;
  if (b.loading) return;
  var btn = function(label, on, primary) {
    return '<button class="btn' + (primary ? ' btn-primary' : '') + '" style="font-size:11px;padding:2px 10px" onclick="' + on + '">' + label + '</button>';
  };
  var req = btn('새 20건 요청', 'grRequestSet(' + tid + ', this)');
  var s = b.set, html;
  if (b.err) html = '<span style="color:var(--text-tertiary)">📝 우리 팀 채점을 불러오지 못했습니다(' + escHtml(b.err) + ')</span>';
  else if (!s) html = '<span>📝 <b>우리 팀 채점</b> — 기사 20건에 우리 팀 기준 답을 달아 우리 팀 규칙이 맞는지 잽니다. 아직 세트가 없습니다.</span>' + req;
  else if (s.status === 'requested' || s.status === 'building') html = '<span>📝 채점 세트 #' + s.id + ' 만드는 중 — 다음 수집(10분 안)에 기사가 준비됩니다</span>';
  else if (s.status === 'open' || s.status === 'scored') {
    var left = Math.max(0, (b.total || 0) - (b.mine || 0));
    html = '<span>📝 <b style="color:' + (left ? '#b45309' : 'var(--text-primary)') + '">' + (left ? '채점 대기 ' + left + '건' : '내 답 끝') + '</b> · 세트 #' + s.id + ' · ' +
      escHtml(GR_STATUS[s.status]) + '</span>' + btn('채점 열기', 'openGrading(' + s.id + ')', true);
  } else {
    html = '<span style="color:var(--text-secondary)">📝 지난 채점 세트 #' + s.id + ' · ' + escHtml(GR_STATUS[s.status] || s.status) +
      (s.closed_at ? ' · ' + escHtml(_kstYmd(s.closed_at)) : '') + '</span>' +
      (s.status === 'applied' || s.status === 'closed' ? btn('결과 보기', 'openGrading(' + s.id + ')') : '') + req;
  }
  el.innerHTML = '<div style="font-size:11.5px;border:0.5px solid var(--border-secondary);border-radius:var(--radius-md);padding:6px 10px;display:flex;gap:8px;flex-wrap:wrap;align-items:center;line-height:1.6">' + html + '</div>';
}

// ── 열기·닫기·읽기 ──
async function openGrading(setId) {
  setId = Number(setId);
  if (!sb || !setId) return;
  if (!aiReady()) {
    _grPendingSet = setId; _grPendingAsked = false; _grAuthBooted = true;
    _grAuthChanged();
    return;
  }
  var m = document.getElementById('gr-modal');
  if (!m) return;
  m.style.display = 'flex';
  var body = document.getElementById('gr-body');
  if (body && (!_gr || _gr.setId !== setId)) body.innerHTML = '<div style="font-size:12px;color:var(--text-tertiary);padding:14px 0">채점 세트 불러오는 중…</div>';
  try { await _grLoad(setId); }
  catch (e) {
    // 아무것도 쓰지 않고 끝낸다(시험 결과는 읽기가 다 성공한 뒤에만 다시 쓴다 — #342 채점화면 §5-2)
    if (body) body.innerHTML = '<div style="font-size:12px;color:#ef4444;padding:14px 0">채점 세트를 열지 못했습니다: ' + escHtml((e && e.message) || String(e)) +
      ' <button class="btn" style="font-size:11px;padding:2px 10px;margin-left:6px" onclick="openGrading(' + setId + ')">다시 시도</button></div>';
    return;
  }
  _grRender();
  _grPollSchedule();
}
function closeGrading() {
  var m = document.getElementById('gr-modal');
  if (m) m.style.display = 'none';
  if (_grPollTimer) { clearTimeout(_grPollTimer); _grPollTimer = null; }
  _gr = null;
  _grTeamBox = null;   // 우리 팀 탭 상자의 「채점 대기 N건」을 다시 센다
  _urGradingRender();
}
// 로그인 확정 뒤(applyAuthUI 끝·첫 refreshAuthState 뒤) — 딥링크로 받은 세트를 연다. 비로그인이면 로그인 창을 한 번 띄운다(설계 §11-18)
function _grAuthChanged() {
  _grDropOnAuthLoss();
  if (!_grPendingSet || !_grAuthBooted) return;
  if (aiReady()) { var s = _grPendingSet; _grPendingSet = null; openGrading(s); return; }
  if (_grPendingAsked) return;
  _grPendingAsked = true;
  if (!currentUser) { openLoginModal(); _loginNote('채점 화면은 로그인 후 열립니다 — 로그인하면 바로 이어서 엽니다.'); }
  else alert(aiGateMsg());
}
// 로그아웃·계정 바꿈·승인 해제 — 채점 창을 닫고 내용(gr-body·_gr)을 비운다(#342 채점화면 §5-2: 팀 전용 제목·링크가 같은 브라우저의
// 다음 사람에게 남지 않게). 로그인은 됐는데 프로필 조회만 실패한 때(currentProfile null, 일시 오류)는 그대로 둔다 — 인물 화면 #279와 같은 꼴
function _grDropOnAuthLoss() {
  if (!_gr) return;
  var lost = !aiReady() && (!currentUser || currentProfile);
  var swapped = !!currentUser && _gr.userId && _gr.userId !== currentUser.id;
  if (!lost && !swapped) return;
  var m = document.getElementById('gr-modal');
  if (m) m.style.display = 'none';
  var body = document.getElementById('gr-body');
  if (body) body.innerHTML = '';
  var sub = document.getElementById('gr-sub');
  if (sub) sub.textContent = '';
  if (_grPollTimer) { clearTimeout(_grPollTimer); _grPollTimer = null; }
  if (_grScoreTimer) { clearTimeout(_grScoreTimer); _grScoreTimer = null; }
  _gr = null;
  _grTeamBox = null;
}
// 세트 기사 읽기(#342 채점화면 §5-1·§5-2) — RPC team_grading_news가 유일한 길(팀 전용 기사는 news_feed RLS가 가린다).
// 옛 조회 폴백은 「함수 없음」(배포 전)일 때만, 그 밖의 오류는 던진다(화면 오류 + 다시 시도 — 폴백은 팀 전용 기사를 못 읽어 시험 결과를
// 「안 걸림」으로 덮어쓴다). 반환 {news: [...], mode, gateIds}
function _grRpcMissing(err) {
  var code = err && err.code, msg = String((err && err.message) || '');
  return code === 'PGRST202' || code === '42883' || /Could not find the function/i.test(msg);
}
async function _grLoadNews(setId, ids) {
  if (!ids.length) return { news: [], mode: 'follow', gateIds: [] };
  var r = await sb.rpc('team_grading_news', { p_set: setId });
  if (!r.error) {
    var d = r.data || {};
    return { news: d.news || [], mode: d.mode === 'own' ? 'own' : 'follow', gateIds: (d.gate_rule_ids || []).map(String) };
  }
  if (!_grRpcMissing(r.error)) throw r.error;
  var f = await sb.from('news_feed').select(GR_NEWS_COLS).in('id', ids);
  if (f.error) throw f.error;
  return { news: f.data || [], mode: 'follow', gateIds: [] };
}

async function _grLoad(setId) {
  var s = await sb.from('team_grading_sets').select(GR_SET_COLS).eq('id', setId).maybeSingle();
  if (s.error) throw s.error;
  if (!s.data) throw new Error('세트를 찾지 못했습니다 — 다른 팀 세트이거나 권한이 없습니다');
  var set = s.data, tid = Number(set.team_id);
  var it = await sb.from('team_grading_items').select(GR_ITEM_COLS).eq('set_id', setId).order('seq');
  if (it.error) throw it.error;
  var items = it.data || [], ids = items.map(function(x) { return x.news_id; });
  var none = Promise.resolve({ data: [] });
  var q = await Promise.all([
    _grLoadNews(setId, ids).then(function(x) { return { data: x }; }),
    sb.from('team_grading_answers').select('news_id,user_id,answer,updated_at,changed_after_lock').eq('set_id', setId),
    ids.length ? sb.from('urgency_rule_verdicts').select(VERDICT_COLS).in('news_id', ids).eq('team_id', tid) : none,
    sb.from('team_grading_trials').select(GR_TRIAL_COLS).eq('set_id', setId).order('id'),
    sb.from('team_criteria').select('keywords').eq('team_id', tid).maybeSingle()
  ]);
  q.forEach(function(r) { if (r && r.error) throw r.error; });
  await loadUrgencySources(true);   // 지금 규칙(다른 팀원이 바꿨을 수 있다) — 후보 계산·적용 전 비교의 기준
  var news = {}, verd = {}, nl = q[0].data;
  (nl.news || []).forEach(function(n) { news[n.id] = n; });
  (q[2].data || []).forEach(function(v) { (verd[v.news_id] = verd[v.news_id] || []).push(v); });
  var trials = (q[3].data || []).filter(function(t) { return t.kind === 'trial'; });
  var last = trials.length ? trials[trials.length - 1] : null;
  var tvRows = [];
  if (last && last.status !== 'pending') {
    var tv = await sb.from('team_grading_trial_verdicts').select('cand_idx,news_id,verdict,reason,input_kind,reused').eq('trial_id', last.id);
    if (tv.error) throw tv.error;
    tvRows = tv.data || [];
  }
  var prev = _gr && _gr.setId === setId ? _gr : null;
  _gr = {
    setId: setId, set: set, teamId: tid, mine: tid === myTeamId(), items: items, news: news, ans: q[1].data || [],
    userId: currentUser ? currentUser.id : null, mode: nl.mode, gateIds: nl.gateIds,
    hasTeamOnly: items.some(function(x) { return !!(news[x.news_id] && news[x.news_id].team_only); }),
    verdicts: verd, trials: trials, last: last, tvRows: tvRows, tvMap: _grTvMap(tvRows),
    keywords: (q[4].data && q[4].data.keywords) || [], score: null, scoreErr: '', scoreStale: false,
    // 후보 편집기 — 고치던 것이 있으면 그대로, 아니면 마지막 다시 채점 후보(없으면 빈 목록)
    cands: prev && prev.dirty ? prev.cands : (last ? _grClone(last.candidates || []) : []),
    dirty: prev ? prev.dirty : false, impact: prev ? prev.impact : null, msg: prev ? prev.msg : ''
  };
  // 판정이 끝난 다시 채점 — 시험 결과 20건을 AI 확인까지 넣어 다시 쓴다(점수 RPC가 읽음). 세트가 끝났으면 쓰기 불가(정책)이므로 건너뜀
  if (last && last.status === 'judged' && _gr.mine && (set.status === 'open' || set.status === 'scored')) {
    try { await _grWriteTrialItems(last); } catch (e) { _gr.msg = '⚠️ 시험 결과 저장 실패: ' + ((e && e.message) || e); }
  }
  await _grFetchScore();
  // 60일 적중 수(제안 옆 숫자)용 검색 요약 — 화면을 막지 않고 뒤에서(5분 재사용)
  // 결과 칸만 다시 그린다(후보 편집 칸은 건드리지 않음 — 입력 중 포커스를 잃지 않게)
  loadScreenTexts().then(function(t) {
    if (!_gr || _gr.setId !== setId) return;
    _gr.texts = t;
    _gr.items.forEach(function(it) { _grRenderResult(it.news_id); });
  }, function() { /* 저장 요약으로 셈 */ });
}
function _grClone(x) { return JSON.parse(JSON.stringify(x || [])); }
function _grTvMap(rows) {   // {cand_idx: {news_id: bool}}
  var m = {};
  (rows || []).forEach(function(v) { if (typeof v.verdict === 'boolean') (m[v.cand_idx] = m[v.cand_idx] || {})[v.news_id] = v.verdict; });
  return m;
}
async function _grFetchScore() {
  var r = await sb.rpc('team_grading_score', { p_set: _gr.setId, p_trial: _gr.last ? _gr.last.id : null });
  if (r.error) { _gr.score = null; _gr.scoreErr = r.error.message || String(r.error); return; }
  _gr.score = r.data || null; _gr.scoreErr = ''; _gr.scoreStale = false;
}
function _grPollSchedule() {
  if (_grPollTimer) { clearTimeout(_grPollTimer); _grPollTimer = null; }
  if (!_gr || !_gr.last || _gr.last.status !== 'pending') return;
  var sid = _gr.setId, tidl = _gr.last.id;
  _grPollTimer = setTimeout(async function() {
    _grPollTimer = null;
    if (!_gr || _gr.setId !== sid) return;
    var r = await sb.from('team_grading_trials').select('id,status').eq('id', tidl).maybeSingle();
    if (!_gr || _gr.setId !== sid) return;
    if (!r.error && r.data && r.data.status !== 'pending') {
      try { await _grLoad(sid); _gr.msg = r.data.status === 'judged' ? '✅ 다시 채점의 AI 확인이 끝났습니다 — 점수를 새로 셌습니다' : '⚠️ 다시 채점이 실패했습니다 — 아래 메모를 보고 다시 시도하세요'; _grRender(); }
      catch (e) { console.warn('[채점] 다시 읽기 실패:', e); }
    }
    _grPollSchedule();
  }, GR_POLL_MS);
}

// ── 권한(화면 게이트 — 관문은 RLS·트리거) ──
function _grOpen() { return _gr && (_gr.set.status === 'open' || _gr.set.status === 'scored'); }
function _grFinal() { return _gr && (_gr.set.status === 'applied' || _gr.set.status === 'closed'); }
function _grIsGrader() { return !!(_gr && _gr.score && _gr.score.is_grader); }
function _grCanAnswer() { return !!(_gr && _gr.mine && (_gr.set.status === 'open' || (_gr.set.status === 'scored' && _grIsGrader()))); }
function _grCanTrial() { return !!(_gr && _gr.mine && _grOpen()); }

// ── 답 ──
function _grAnsOf(newsId) {   // { mine, known(서로 다른 답 — 모르겠음 뺌), n }
  var me = currentUser ? currentUser.id : '', mine = null, known = {}, n = 0;
  _gr.ans.forEach(function(a) {
    if (a.news_id !== newsId) return;
    n++;
    if (a.user_id === me) mine = a.answer;
    if (a.answer !== '모르겠음') known[a.answer] = 1;
  });
  return { mine: mine, known: Object.keys(known), n: n };
}
async function grAnswer(newsId, ans) {
  if (!_gr || GR_ANSWERS.indexOf(ans) === -1) return;
  if (!_grCanAnswer()) {
    alert(!_gr.mine ? '다른 팀 세트는 보기만 합니다.' : (_grFinal() ? '끝난 세트입니다.' : '첫 다시 채점 뒤에는 답이 잠깁니다 — 대표만 고칠 수 있습니다(정답을 AI 결과에 맞추지 않게).'));
    return;
  }
  var r = await sb.from('team_grading_answers').upsert({ set_id: _gr.setId, news_id: newsId, answer: ans }, { onConflict: 'set_id,news_id,user_id' })
    .select('news_id,user_id,answer,updated_at,changed_after_lock');
  if (r.error) { alert(r.error.code === '42501' ? '답을 저장할 수 없습니다 — 답이 잠겼거나(첫 다시 채점 뒤 대표만) 세트가 끝났습니다.' : '답 저장 실패: ' + r.error.message); return; }
  var row = (r.data || [])[0];
  if (!row) { alert('답이 저장되지 않았습니다(권한 확인).'); return; }
  var me = currentUser.id;
  _gr.ans = _gr.ans.filter(function(a) { return !(a.news_id === newsId && a.user_id === me); }).concat([row]);
  _gr.scoreStale = true;
  _grRenderItem(newsId);
  _grRenderHead();
  _grRenderScore();
  // 점수는 답이 잦아든 뒤 한 번만 다시 센다(연달아 누를 때 RPC를 줄이고, 결과 줄의 「정답」이 곧 내 답으로 바뀌게)
  var sid = _gr.setId;
  if (_grScoreTimer) clearTimeout(_grScoreTimer);
  _grScoreTimer = setTimeout(async function() {
    _grScoreTimer = null;
    if (!_gr || _gr.setId !== sid) return;
    await _grFetchScore();
    if (!_gr || _gr.setId !== sid) return;
    _grRenderHead();
    _grRenderScore();
    _gr.items.forEach(function(it) { _grRenderResult(it.news_id); });
  }, 1500);
}
var _grScoreTimer = null;

// ── 후보 규칙 → 계산 ──
// 후보 하나 → 규칙 행. 아이디 = 기존 규칙 id 또는 'cand_<번호>'(크롤러 team_grading.candidate_rule과 같음).
// 문장 판(sentence_rev): useTrial이면 늘 가짜 판 -(번호+1) — 시험 판정(재사용 포함)으로만 본다. 아니면 기존 규칙과 문장이 같을 때
// 그 규칙의 지금 판(저장된 판정 그대로 — 크롤러도 재사용한다), 바뀌었거나 새 규칙이면 가짜 판(판정 없음 = AI 확인 대기)
function _grCandRule(c, i, useTrial) {
  var r = { id: c.rule_id || ('cand_' + i), team_id: _gr.teamId, position: Number(c.position) || 100, mode: c.mode, level: c.level,
            any_words: c.any_words || [], and_any: c.and_any || [], none_words: c.none_words || [], sentence: c.sentence || '',
            note: c.note || '', enabled: true };
  var base = c.rule_id ? _urRulesById()[c.rule_id] : null;
  r._cand = i;
  r._same = !!base && _urSentenceNorm(r.sentence) === (base.sentence || '');
  r.sentence_rev = (!useTrial && r._same && UrgencyRules.hasSentence(r)) ? (Number(base.sentence_rev) || 0) : -(i + 1);
  r._fresh = UrgencyRules.hasSentence(r) && (useTrial ? false : !r._same);
  return r;
}
// 세트 기사마다 후보를 넣은 우리 팀 등급(설계 §4-2 「시험 점수」) — 크롤러 classify_article과 같은 갈래.
// 공통값·사람 수정은 세트를 만든 때 값(*_at_build) — 규칙 차이만 재기 위해. 다른 팀 규칙 = 지금 켜진 것. tvMap = 시험 판정(없으면 null).
// 반환 {news_id: {level, source('common'|'rule'|'cand'|'human'|'ai'), rule_id, kind, sent, pending}}
function _grEval(cands, tvMap) {
  var tid = _gr.teamId, crs = (cands || []).map(function(c, i) { return _grCandRule(c, i, !!tvMap); });
  var cid = {};
  crs.forEach(function(r) { cid[r.id] = r; });
  var rules = _teamEnabledRules(tid).filter(function(r) { return !cid[r.id]; }).concat(crs).sort(_urRuleCmp), allRules = rules;
  var words = [];
  rules.forEach(function(r) { var v = UrgencyRules.ruleView(r); words = words.concat(v.any); v.groups.forEach(function(g) { words = words.concat(g); }); });
  words = words.concat(_gr.keywords || []).map(function(w) { return String(w).normalize('NFC'); }).filter(Boolean);
  // #342 채점화면 §0·§5-2 — own이면 미적중 = 「참고」, 「규칙이 바꿨나」의 기준값도 「참고」(크롤러 classify_article mode='own'과 같음).
  // 팀 전용 기사(team_only)는 관문 규칙만 먹는다: 설정 gateIds ∧ 그 팀 ∧ 켜짐 ∧ 문장 있음(수집 team_gate_rules와 한 정의) —
  // 관문을 고치는 후보의 문장을 비우면 그 후보는 팀 전용 기사에 안 걸린다(수집도 문장 없는 규칙을 관문으로 치지 않는다), 새 후보는 안 먹는다
  var own = _gr.mode === 'own', gset = {};
  (_gr.gateIds || []).forEach(function(g) { gset[String(g)] = 1; });
  var gateRules = rules.filter(function(r) { return gset[String(r.id)] && Number(r.team_id) === Number(tid) && r.enabled !== false && UrgencyRules.hasSentence(r); });
  var out = {};
  _gr.items.forEach(function(it) {
    var nid = it.news_id, n = _gr.news[nid] || {};
    var common = it.common_level_at_build;
    if (it.team_source_at_build === 'human' || it.team_source_at_build === 'ai') {
      out[nid] = { level: it.team_level_at_build, source: it.team_source_at_build, rule_id: null, kind: it.hit_kind_at_build, sent: false };
      return;
    }
    var tOnly = !!n.team_only, rules = tOnly ? gateRules : allRules;
    var title = n.title || '', text = UrgencyRules.ruleInputText(n.screen_text, n.summary);
    var vm = UrgencyRules.verdictMap(_gr.verdicts[nid] || []);
    if (tvMap) crs.forEach(function(r) {
      var v = tvMap[r._cand] && tvMap[r._cand][nid];
      if (typeof v === 'boolean') { if (!vm[r.id]) vm[r.id] = Object.create(null); vm[r.id][String(r.sentence_rev)] = v; }
    });
    var waiting = UrgencyRules.sentenceCandidates(rules, title, text, vm).filter(function(rid) { return cid[rid] && UrgencyRules.hasSentence(cid[rid]); });
    if (waiting.length) { out[nid] = { pending: true, waitingRule: waiting[0] }; return; }
    var dec = UrgencyRules.teamRuleDecisionJudged(rules, title, text, common, vm);
    if (dec) {
      var dr = cid[dec.rule_id] || _urRulesById()[dec.rule_id];
      out[nid] = { level: dec.level, source: cid[dec.rule_id] ? 'cand' : 'rule', rule_id: dec.rule_id,
                   kind: dec.level !== (own ? '참고' : common) ? 'rule_changed' : 'rule_same', sent: !!dr && UrgencyRules.hasSentence(dr), teamOnly: tOnly };
      return;
    }
    var miss = own ? '참고' : common;
    var fr = null;
    for (var i = 0; i < rules.length && !fr; i++) {
      var r = rules[i];
      if (UrgencyRules.hasSentence(r) && UrgencyRules.sentenceVerdict(vm, r) === false && UrgencyRules.matchUrgencyRules([r], title, text)) fr = r;
    }
    if (fr) { out[nid] = { level: miss, source: 'common', rule_id: fr.id, kind: 'word_hit_false', sent: true, teamOnly: tOnly }; return; }
    var norm = UrgencyRules.normalizeText(title, text);
    out[nid] = { level: miss, source: 'common', rule_id: null, teamOnly: tOnly,
                 kind: tOnly ? 'near' : (words.some(function(w) { return w && norm.indexOf(w) !== -1; }) ? 'near' : 'unrelated'), sent: false };
  });
  return out;
}
// 시험 결과 20건 쓰기 — AI 확인을 기다리는 기사는 빼고(점수 RPC가 「아직 안 끝남」으로 센다). 같은 열쇠는 덮어쓴다
async function _grWriteTrialItems(t) {
  var pred = _grEval(t.candidates || [], t.status === 'judged' ? _grTvMap(_gr.tvRows) : null);
  var rows = [];
  _gr.items.forEach(function(it) {
    var p = pred[it.news_id];
    if (!p || p.pending) return;
    rows.push({ trial_id: t.id, news_id: it.news_id, level_pred: p.level, source_pred: p.source, rule_pred: p.rule_id || null,
                hit_kind_pred: p.kind, rule_sentence_pred: !!p.sent });
  });
  if (!rows.length) return 0;
  var r = await sb.from('team_grading_trial_items').upsert(rows, { onConflict: 'trial_id,news_id' }).select('news_id');
  if (r.error) throw r.error;
  return (r.data || []).length;
}

// ── 그리기 ──
function _grRender() {
  var body = document.getElementById('gr-body');
  if (!body || !_gr) return;
  var sub = document.getElementById('gr-sub');
  if (sub) sub.textContent = _teamName(_gr.teamId) + ' · 세트 #' + _gr.setId;
  body.innerHTML =
    '<div id="gr-head"></div>' +
    '<div id="gr-msg" style="font-size:11.5px;margin:6px 0;line-height:1.6"></div>' +
    '<div id="gr-items"></div>' +
    '<div id="gr-score" style="margin-top:12px"></div>' +
    '<div id="gr-cands" style="margin-top:12px"></div>';
  _grRenderHead();
  _grSetMsg(_gr.msg || '');
  var html = _gr.items.map(function(it) { return '<div id="gr-it-' + escHtml(it.news_id) + '" style="padding:8px 0;border-top:0.5px solid var(--border-tertiary)"></div>'; }).join('');
  document.getElementById('gr-items').innerHTML = html || '<div style="font-size:12px;color:var(--text-tertiary)">세트에 기사가 없습니다.</div>';
  _gr.items.forEach(function(it) { _grRenderItem(it.news_id); });
  _grRenderScore();
  _grRenderCands();
}
function _grSetMsg(text, isErr) {
  if (_gr) _gr.msg = text || '';
  var el = document.getElementById('gr-msg');
  if (!el) return;
  el.style.display = text ? '' : 'none';
  el.style.color = isErr ? '#ef4444' : 'var(--text-secondary)';
  el.textContent = text || '';
}
function _grRenderHead() {
  var el = document.getElementById('gr-head');
  if (!el || !_gr) return;
  var set = _gr.set, me = currentUser ? currentUser.id : '';
  var mine = 0, answered = 0, gray = 0;
  _gr.items.forEach(function(it) {
    var a = _grAnsOf(it.news_id);
    if (a.mine) mine++;
    if (a.n) answered++;
    if (a.known.length >= 2) gray++;
  });
  var sc = _gr.score || {};
  var lines = [
    '<b>' + escHtml(_teamName(_gr.teamId)) + '</b> · ' + escHtml(GR_STATUS[set.status] || set.status) + (set.built_at ? ' · ' + escHtml(_kstYmd(set.built_at)) + ' 만듦' : ''),
    '내 답 <b>' + mine + '/' + _gr.items.length + '</b> · 팀 답이 있는 기사 ' + answered + '건' + (gray ? ' · <span style="color:#b45309">회색지대 ' + gray + '건</span>' : '') +
      ' · 채점 대표: ' + (sc.grader_set ? (sc.is_grader ? '<b>나</b>(내 답이 정답)' : '지정됨(대표 답이 정답)') : '없음(팀원 답이 정답 — 서로 다르면 회색지대)'),
    (set.noise_compared != null
      ? 'AI 흔들림 ' + (set.noise_mismatch || 0) + '/' + set.noise_compared + '건 <span style="color:var(--text-tertiary)">(같은 AI 확인 조건을 한 번 더 판정해 다르게 나온 기사 — 이만큼은 규칙을 고쳐도 쫓지 마세요)</span>'
      : '') + (set.pool_thin ? ' · <span style="color:#b45309">풀 얇음 — 규칙에 걸린 기사가 적어 주제 근처 기사로 채움</span>' : '')
  ].filter(Boolean);
  var guide = _grFinal()
    ? '끝난 세트입니다 — 확인용까지 기사별 결과를 볼 수 있습니다.'
    : (_gr.mine
      ? '기사마다 <b>우리 팀 기준</b>으로 중요·보통·참고를 고르세요(애매하면 「모르겠음」). 답은 우리 팀 규칙이 맞는지 재는 데만 쓰고 <b>기사 등급은 바꾸지 않습니다</b>. ' +
        '답한 기사부터 지금 우리 팀 등급이 보입니다(답하기 전에 보면 그 값에 끌립니다). 기사 절반(고칠 몫)은 기사별 결과·고칠 안을, 나머지(확인용)는 건수만 보여 줍니다.'
      : '다른 팀 세트 — 보기만 합니다.');
  el.innerHTML = '<div style="font-size:11.5px;color:var(--text-secondary);line-height:1.8">' + lines.join('<br>') + '</div>' +
    '<div style="font-size:11px;color:var(--text-tertiary);line-height:1.7;margin-top:4px;padding:6px 8px;border-radius:var(--radius-md);background:var(--bg-secondary)">' + guide + '</div>';
}
// 점수 RPC가 기사별로 준 항목(고칠 몫 — 세트가 끝났거나 관리자면 확인용도) → {news_id: 항목}
function _grScoreItems() {
  var m = {}, sc = _gr && _gr.score;
  if (!sc) return m;
  ['tune', 'check'].forEach(function(k) { ((sc[k] && sc[k].items) || []).forEach(function(x) { x._slot = k; m[x.news_id] = x; }); });
  return m;
}
function _grRenderItem(newsId) {
  var el = document.getElementById('gr-it-' + newsId);
  if (!el || !_gr) return;
  var it = _gr.items.find(function(x) { return x.news_id === newsId; });
  if (!it) return;
  var n = _gr.news[newsId] || {};
  var a = _grAnsOf(newsId), can = _grCanAnswer();
  var btns = GR_ANSWERS.map(function(v) {
    var rr = IMPORTANCE_RULES[v] || { color: 'var(--text-secondary)' };
    var on = a.mine === v;
    return '<span ' + (can ? 'onclick="grAnswer(\'' + escHtml(newsId) + '\',\'' + v + '\')" ' : '') +
      'style="cursor:' + (can ? 'pointer' : 'not-allowed') + ';font-size:11px;padding:2px 9px;border-radius:4px;white-space:nowrap;border:1px solid ' + (on ? rr.color : 'var(--border-secondary)') + ';' +
      'color:' + (on ? '#fff' : 'var(--text-secondary)') + ';background:' + (on ? rr.color : 'transparent') + (can ? '' : ';opacity:.6') + '">' + escHtml(v === '긴급' ? '중요' : v) + '</span>';
  }).join('');
  var others = a.n - (a.mine ? 1 : 0);
  var meta = (others ? '<span style="font-size:10.5px;color:var(--text-tertiary)">팀 답 ' + a.n + '명</span>' : '') +
    (a.known.length >= 2 ? '<span style="font-size:10.5px;color:#b45309" title="두 사람 이상의 답이 달라 점수에서 뺍니다 — 대표가 답하면 대표 답이 정답">회색지대(답 갈림)</span>' : '');
  el.innerHTML =
    '<div style="display:flex;gap:6px;align-items:baseline;flex-wrap:wrap">' +
      '<span style="font-size:10.5px;color:var(--text-muted);min-width:18px">' + it.seq + '</span>' +
      (n.url ? '<a href="' + escHtml(safeUrl(n.url)) + '" target="_blank" rel="noopener" style="font-size:12.5px;color:var(--text-primary);font-weight:600;text-decoration:none">' + escHtml(n.title || '(제목 없음)') + '</a>'
             : '<span style="font-size:12.5px;color:var(--text-primary);font-weight:600">' + escHtml(n.title || '(지워진 기사)') + '</span>') +
      '<span style="font-size:10.5px;color:var(--text-tertiary);white-space:nowrap">' + escHtml(n.source || '') + ' · ' + escHtml(_kstYmd(n.published_at || n.created_at)) + '</span>' +
      (n.team_only ? '<span style="font-size:10px;padding:0 5px;border-radius:4px;border:0.5px solid var(--border-mid);color:var(--text-tertiary);white-space:nowrap" title="우리 팀 검색어로만 모은 기사 — 우리 팀 화면에만 보입니다">팀 전용 수집</span>' : '') +
    '</div>' +
    ((n.summary || n.screen_text) ? '<div style="font-size:11px;color:var(--text-tertiary);line-height:1.5;margin:2px 0 0 24px">' + escHtml(String(n.summary || n.screen_text).replace(/\s+/g, ' ').slice(0, 140)) + '</div>' : '') +
    '<div style="display:flex;gap:4px;align-items:center;flex-wrap:wrap;margin:5px 0 0 24px">' + btns + meta + '</div>' +
    '<div id="gr-res-' + escHtml(newsId) + '" style="margin:4px 0 0 24px;font-size:11px;line-height:1.7"></div>';
  _grRenderResult(newsId);
}
// 기사별 결과 — 점수 RPC가 기사별로 준 기사(고칠 몫 / 끝난 세트·관리자면 확인용도)이고, 내가 답했거나 답할 수 없는 화면일 때만
function _grRenderResult(newsId) {
  var el = document.getElementById('gr-res-' + newsId);
  if (!el || !_gr) return;
  var si = _grScoreItems()[newsId];
  var a = _grAnsOf(newsId);
  if (!a.mine && _grCanAnswer() && !_grFinal()) { el.innerHTML = ''; return; }   // 답하기 전에는 아무것도(닻 효과)
  if (!si) {
    el.innerHTML = _grFinal() || !_gr.score ? '' : '<span style="color:var(--text-muted)">확인용 — 결과는 건수로만(세트를 적용하거나 닫으면 공개)</span>';
    return;
  }
  var it = _gr.items.find(function(x) { return x.news_id === newsId; });
  var rb = _urRulesById();
  var rule = si.rule_id ? rb[si.rule_id] : null;
  var lb = _teamGradeLabel(si.team_level, si.team_source, si.team_source === 'rule' ? rule : null);
  if (_grOwn() && si.team_source === 'common')   // own: 미적중 = 「참고」(공통을 따르지 않는다)
    lb = { text: '우리 팀 규칙에 안 걸림 (참고)', tip: '우리 팀은 자기 규칙에 걸린 기사만 받습니다(own) — 안 걸리면 참고', set: false };
  var lvSpan = function(lv) { var r = IMPORTANCE_RULES[lv] || {}; return '<b style="color:' + (r.color || 'inherit') + '">' + escHtml(_urLvLabel(lv)) + '</b>'; };
  var out = [];
  out.push('<span style="color:var(--text-tertiary)">' + (si._slot === 'check' ? '확인용 · ' : '') + '세트 만들 때 우리 팀</span> ' + lvSpan(si.team_level) +
    ' <span style="color:var(--text-tertiary)" title="' + escHtml(lb.tip) + '">· ' + escHtml(lb.text) + '</span>' +
    (si.answer ? ' <span style="color:var(--text-tertiary)">· 정답</span> ' + lvSpan(si.answer) : (si.gray ? ' <span style="color:#b45309">· 회색지대</span>' : ' <span style="color:var(--text-muted)">· 정답 없음(모르겠음·미답)</span>')));
  if (si.base_branch) {
    var recv = _grRecvNotUrgent(newsId, si.team_level, si.answer);
    var b = _grBranch(recv ? 'recv_not_urgent' : si.base_branch);
    out.push('<span style="color:' + b.c + '">● ' + escHtml(b.t) + '</span>');
    if (_gr.mine && !_grFinal() && si._slot === 'tune' && !recv) {   // 받되 급하지 않음 — 문장·낱말 제안을 내지 않는다
      var sug = _grSuggestHtml(it, si);
      if (sug) out.push(sug);
    }
  }
  if (si.trial_level) {
    var tb = si.trial_branch ? _grBranch(_grRecvNotUrgent(newsId, si.trial_level, si.answer) ? 'recv_not_urgent' : si.trial_branch) : null;
    out.push('<span style="color:var(--text-tertiary)">마지막 다시 채점 →</span> ' + lvSpan(si.trial_level) + (tb ? ' <span style="color:' + tb.c + '">' + escHtml(tb.t) + '</span>' : ''));
  }
  out.push('<span id="gr-pred-' + escHtml(newsId) + '"></span>');
  el.innerHTML = out.join('<br>');
  _grRenderPred(newsId);
}
// 편집 중 후보를 넣으면(낱말 즉시, AI 확인은 시험 뒤) — 고칠 몫·공개 기사만
function _grRenderPred(newsId, pred) {
  var el = document.getElementById('gr-pred-' + newsId);
  if (!el || !_gr) return;
  if (!_gr.cands.length || !_gr.mine || _grFinal()) { el.innerHTML = ''; return; }
  pred = pred || _grEval(_gr.cands, (!_gr.dirty && _gr.last && _gr.last.status === 'judged') ? _gr.tvMap : null);
  var p = pred[newsId], si = _grScoreItems()[newsId];
  if (!p) { el.innerHTML = ''; return; }
  if (p.pending) { el.innerHTML = '<span style="color:var(--accent)">후보를 넣으면 → AI 확인 필요(다시 채점하면 다음 수집에 판정)</span>'; return; }
  var r = IMPORTANCE_RULES[p.level] || {};
  var ok = si && si.answer ? (si.answer === p.level ? ' <span style="color:var(--green)">맞음</span>' : ' <span style="color:#ef4444">틀림</span>') : '';
  el.innerHTML = '<span style="color:var(--accent)">후보를 넣으면 →</span> <b style="color:' + (r.color || 'inherit') + '">' + escHtml(_urLvLabel(p.level)) + '</b>' + ok;
}
function _grRenderPreds() {
  if (!_gr) return;
  var pred = _gr.cands.length ? _grEval(_gr.cands, (!_gr.dirty && _gr.last && _gr.last.status === 'judged') ? _gr.tvMap : null) : null;
  _gr.items.forEach(function(it) { _grRenderPred(it.news_id, pred); });
}

// 틀린 갈래별 고칠 안(설계 §4-4, AI 0) — 고칠 몫 기사에만. 「후보로」 = 그 규칙을 아래 후보 편집기에 넣는다(운영 규칙은 그대로)
function _grSuggestHtml(it, si) {
  var rb = _urRulesById(), br = si.base_branch;
  var rid = si.rule_id || (it && it.rule_id_at_build) || null, rule = rid ? rb[rid] : null;
  var nm = rule ? '「' + escHtml(_urShortName(rule)) + '」' : '';
  var candBtn = function(label, id) {
    return ' <button class="btn" style="font-size:10.5px;padding:1px 7px" data-rid="' + escHtml(id || '') + '" onclick="grAddCand(this.getAttribute(\'data-rid\'))">' + label + '</button>';
  };
  var why = function() {
    if (!rule) return '';
    var vr = (_gr.verdicts[si.news_id] || []).find(function(v) { return v.rule_id === rule.id && Number(v.sentence_rev) === (Number(rule.sentence_rev) || 0) && v.status === 'done'; });
    return vr && vr.reason ? ' <span style="color:var(--text-tertiary)">AI 판단: ' + escHtml(vr.reason) + '</span>' : '';
  };
  var hits = function(r) { var h = _grHits60(r); return h == null ? '' : ' · 최근 60일 낱말 적중 ' + h.toLocaleString('ko-KR') + '건'; };
  if (br === 'miss_word' || br === 'common_high') {
    var sn = _gr.news[si.news_id] || {}, tOnly = !!sn.team_only;
    var ws = _grWordSuggest(sn);
    // 팀 전용 항목은 관문 규칙에만 낱말을 더할 수 있다(다른 규칙·새 규칙은 팀 전용 기사에 안 걸린다 — §5-2). own에선 어느 규칙도 내림이 아님
    var pool = tOnly ? _grGateRules() : _teamEnabledRules(_gr.teamId);
    if (tOnly && !pool.length) return '<span style="color:var(--text-tertiary)">팀 전용 수집 기사 — 관문 규칙(켜짐·AI 확인 조건 있음)이 없어 낱말을 더할 규칙이 없습니다. 운영자에게 알려 주세요.</span>';
    var opts = pool.filter(function(r) { return br === 'miss_word' ? !_grLowering(r) : _grLowering(r); })
      .map(function(r) { return '<option value="' + escHtml(r.id) + '">' + escHtml(_urShortName(r)) + '</option>'; }).join('');
    return '<span style="color:var(--text-secondary)">' + (br === 'miss_word' ? '후보 낱말(누르면 고른 규칙에 더함):' : '내리려면 「무조건 ' + escHtml(_urLvLabel(si.answer || '보통')) + '」 규칙 — 낱말:') + '</span> ' +
      (ws.length ? ws.map(function(w) {
        return '<span data-w="' + escHtml(w) + '" onclick="grAddWord(\'' + escHtml(si.news_id) + '\', this.getAttribute(\'data-w\'))" style="cursor:pointer;display:inline-block;font-size:10.5px;padding:0 6px;margin:1px 2px;border-radius:4px;border:0.5px dashed var(--accent);color:var(--accent)">+ ' + escHtml(w) + '</span>';
      }).join('') : '<span style="color:var(--text-muted)">(제목에서 고를 낱말 없음)</span>') +
      ' <select id="gr-sug-' + escHtml(si.news_id) + '" style="font-size:10.5px;padding:1px 4px;border:0.5px solid var(--border-mid);border-radius:4px;background:var(--bg-secondary);color:var(--text-primary)">' +
        opts + (tOnly ? '' : '<option value="">새 규칙</option>') + '</select>' +
      (br === 'common_high' && !_grOwn() ? '<br><span style="color:var(--text-tertiary)">내림 규칙은 그 기사의 우리 팀 중요 알림을 막습니다 — 적용 전에 「후보 미리보기」로 내려가는 공통 중요 수를 보세요.</span>' : '');
  }
  if (br === 'miss_sentence') return '<span style="color:var(--text-secondary)">' + nm + ' AI 확인 조건이 이 기사를 빼냈습니다.</span>' + why() + candBtn('조건 넓히기 → 후보로', rid);
  if (br === 'rule_level') return '<span style="color:var(--text-secondary)">' + nm + ' 규칙이 걸렸지만 등급이 낮습니다.</span>' + candBtn('등급 올리기 → 후보로', rid);
  if (br === 'wide_word') return '<span style="color:var(--text-secondary)">' + nm + ' 낱말이 넓습니다' + (rule ? hits(rule) : '') + ' — ② 칸(그리고 이 낱말도)으로 좁히거나 AI 확인 조건을 넣으세요.</span>' + candBtn('낱말 좁히기 → 후보로', rid);
  if (br === 'wide_sentence') return '<span style="color:var(--text-secondary)">' + nm + ' AI 확인 조건이 넓습니다.</span>' + why() + candBtn('조건 좁히기 → 후보로', rid);
  if (br === 'common_urgent_lowered') {
    if (si.team_source === 'human') return '<span style="color:var(--text-secondary)">우리 팀이 직접 내린 기사입니다 — 기사 상세에서 「공통값으로 되돌리기」.</span>';
    return '<span style="color:var(--text-secondary)">' + (nm || '우리 팀 규칙') + '이(가) 공통 중요를 내렸습니다 — 그 기사는 우리 팀 구독자에게 중요 알림이 가지 않습니다.</span>' + (rid ? candBtn('규칙 고치기 → 후보로', rid) : '');
  }
  if (br === 'human') return '<span style="color:var(--text-tertiary)">사람이 정한 값이라 규칙으로 고치지 못합니다(기사 상세에서 되돌리면 규칙이 다시 적용).</span>';
  return '';
}
// 규칙 하나의 최근 60일 낱말 적중 수 — 불러온 뉴스(검색 요약을 받아 뒀으면 그것, 아니면 저장 요약). 뉴스가 없으면 null
function _grHits60(rule) {
  if (!newsDataCache.length) return null;
  var cut = Date.now() - 60 * 86400000, t = (_gr && _gr.texts) || {}, n60 = 0;
  newsDataCache.forEach(function(n) {
    var ts = Date.parse(n.published_at || n.created_at || '');
    if (isNaN(ts) || ts < cut) return;
    if (UrgencyRules.matchUrgencyRules([rule], n.title || '', UrgencyRules.ruleInputText(t[String(n.id)], n.summary))) n60++;
  });
  return n60;
}
// 놓친 기사 제목·요약에서 후보 낱말(최대 5) — 우리 팀 규칙 낱말·기준문 키워드에 이미 있는(또는 품은) 것과 흔한 말은 뺀다(AI 0)
function _grWordSuggest(n) {
  var have = [];
  _teamEnabledRules(_gr.teamId).concat(_gr.cands || []).forEach(function(r) {
    var v = UrgencyRules.ruleView(Object.assign({ id: 'x', mode: 'min', level: '보통' }, r));
    have = have.concat(v.any); v.groups.forEach(function(g) { have = have.concat(g); });
  });
  have = have.concat(_gr.keywords || []).map(function(w) { return String(w).replace(/\s+/g, '').toLowerCase(); }).filter(Boolean);
  // 팀 전용 항목은 제목 + 검색 요약(screen_text) — 수집이 관문 낱말을 대 본 글과 같게(#342 채점화면 §5-2)
  var body = n.team_only ? (n.screen_text || '') : (n.summary || '');
  var toks = ((n.title || '') + ' ' + String(body).slice(0, 200)).match(/[가-힣A-Za-z0-9+]{2,}/g) || [];
  var out = [], seen = {};
  toks.forEach(function(w) {
    if (out.length >= 5) return;
    if (/^[가-힣]/.test(w)) w = w.replace(/(으로|에서|부터|까지|로서|로는|로도|에는|에도|이나|이며|이고|로|을|를|이|가|은|는|의|에|과|와|도|만)$/, '');
    if (w.length < 2 || /^[0-9+]+$/.test(w) || GR_STOP.indexOf(w) !== -1) return;
    var k = w.toLowerCase();
    if (seen[k] || have.some(function(h) { return h.indexOf(k) !== -1 || k.indexOf(h) !== -1; })) return;
    seen[k] = 1;
    out.push(w);
  });
  return out;
}

// ── 점수판 ──
function _grRenderScore() {
  var el = document.getElementById('gr-score');
  if (!el || !_gr) return;
  if (_gr.scoreErr) { el.innerHTML = '<div style="font-size:11.5px;color:#ef4444">점수를 세지 못했습니다: ' + escHtml(_gr.scoreErr) + '</div>'; return; }
  var sc = _gr.score;
  if (!sc) { el.innerHTML = ''; return; }
  var t = sc.tune || {}, c = sc.check || {};
  var pct = function(k, d) { return d ? ' <span style="color:var(--text-tertiary)">(' + Math.round(100 * k / d) + '%)</span>' : ''; };
  var trial = sc.trial;
  var row = function(label, o, showTrial) {
    var d = o.denom || 0;
    return '<div><b>' + label + '</b> — 정답 ' + d + '건 중 우리 팀 규칙(만들 때) <b>' + (o.base_match || 0) + '</b>' + pct(o.base_match || 0, d) +
      ' · 공통 등급 ' + (o.common_match || 0) +
      (showTrial && o.trial_match != null ? ' · <span style="color:var(--accent)">마지막 다시 채점 <b>' + o.trial_match + '</b>' + pct(o.trial_match, d) + '</span>' +
        (o.trial_missing ? ' <span style="color:var(--text-tertiary)">(AI 확인 대기 ' + o.trial_missing + '건)</span>' : '') : '') +
      ((o.gray || o.unknown || o.unanswered) ? ' <span style="color:var(--text-tertiary)">· 회색지대 ' + (o.gray || 0) + ' · 모르겠음 ' + (o.unknown || 0) + ' · 미답 ' + (o.unanswered || 0) + '</span>' : '') +
      ((o.base_lowered || o.trial_lowered) ? ' <span style="color:#ef4444">· ' + (_grOwn() ? '공통 중요인데 우리 규칙에 안 걸림 ' : '공통 중요 잘못 내림 ') + (o.base_lowered || 0) + (o.trial_lowered != null ? '→' + o.trial_lowered : '') + '</span>' : '') +
      '</div>';
  };
  var adv = sc.advice ? GR_ADVICE[sc.advice] : null;
  if (adv && sc.advice === 'lowered' && _grOwn()) adv = { t: '적용 권장 안 함 — 후보가 확인용에서 「공통 중요인데 우리 규칙에 안 걸림」을 기준선보다 늘립니다', c: '#ef4444' };
  if (adv && sc.advice === 'recommend' && c.trial_match === c.base_match) adv = { t: '확인용 변화 없음 — 기준선과 같습니다(적용은 팀 판단)', c: 'var(--text-secondary)' };
  var counts = function(m) {
    return Object.keys(m || {}).filter(function(k) { return k !== 'ok' && k !== 'ok_common'; }).map(function(k) { return escHtml(_grBranch(k).t) + ' ' + m[k]; }).join(' · ');
  };
  var tc = counts(t.base_branches);
  // 팀 전용 「받되 급하지 않음」(§5-2) — 점수 RPC의 맞음 수는 그대로, 화면에서만 따로 센다. 팀 전용 「참」(예측 중요)의 절반 이상이면 운영자 물음으로
  var sis = _grScoreItems(), recvN = 0, toTrue = 0;
  Object.keys(sis).forEach(function(k) {
    var s = sis[k], n = _gr.news[k];
    if (!n || !n.team_only || s.team_level !== '긴급') return;
    toTrue++;
    if (_grRecvNotUrgent(k, s.team_level, s.answer)) recvN++;
  });
  var recvLine = recvN ? '<div style="color:var(--text-tertiary)">팀 전용 ' + recvN + '건은 「받되 급하지 않음」으로 따로 셈' +
    (toTrue && recvN * 2 >= toTrue ? ' — 팀 전용 「중요」 예측의 절반 이상입니다. 관문 규칙을 「보통」으로 둘지 운영자에게 알려 주세요.' : '') + '</div>' : '';
  el.innerHTML = '<div style="font-size:12px;font-weight:700;color:var(--text-primary);margin-bottom:4px">점수 ' +
      '<button class="btn" style="font-size:10.5px;padding:1px 8px;margin-left:6px" onclick="grRefreshScore(this)"><i class="ti ti-refresh"></i> 새로 세기</button>' +
      (_gr.scoreStale ? ' <span style="font-size:10.5px;font-weight:400;color:#b45309">답이 바뀌었습니다 — 새로 세기</span>' : '') + '</div>' +
    '<div style="font-size:11.5px;color:var(--text-secondary);line-height:1.8;padding:8px 10px;border:0.5px solid var(--border-secondary);border-radius:var(--radius-md)">' +
      row('고칠 몫', t, !!trial) + row('확인용', c, !!trial) +
      (tc ? '<div style="color:var(--text-tertiary)">고칠 몫 틀린 갈래: ' + tc + '</div>' : '') + recvLine +
      (trial ? '<div style="color:var(--text-tertiary)">마지막 다시 채점 #' + trial.id + ' · ' +
                escHtml(({ pending: 'AI 확인 대기 — 다음 수집(10분 안)', judged: '판정 끝', applied: '적용됨', failed: '실패' })[trial.status] || trial.status) +
                (Number(trial.cost_usd) ? ' · 약 ' + Math.round(Number(trial.cost_usd) * 1400).toLocaleString('ko-KR') + '원' : '') +
                (_gr.last && _gr.last.note ? ' · ' + escHtml(_gr.last.note) : '') + '</div>' : '') +
      (adv ? '<div style="margin-top:4px;color:' + adv.c + ';font-weight:600">' + escHtml(adv.t) + '</div>' : '') +
    '</div>';
}
async function grRefreshScore(btn) {
  if (!_gr) return;
  if (btn) btn.disabled = true;
  try { await _grFetchScore(); } finally { if (btn) btn.disabled = false; }
  _grRenderHead();
  _grRenderScore();
  _gr.items.forEach(function(it) { _grRenderResult(it.news_id); });
}

// ── 후보 편집기(고칠 안) ──
function _grCandFromRule(r) {
  return { rule_id: r.id, note: r.note || '', position: r.position, mode: r.mode, level: r.level,
           any_words: (r.any_words || []).slice(), and_any: _urGroups(r.and_any), none_words: (r.none_words || []).slice(),
           sentence: r.sentence || '', sentence_rev: Number(r.sentence_rev) || 0, enabled: true, _was_off: !r.enabled };
}
function _grNewCand(level, mode) {
  var maxPos = _urRules.filter(function(r) { return r.team_id != null && Number(r.team_id) === _gr.teamId; })
    .reduce(function(m, r) { return Math.max(m, r.position || 0); }, 0);
  return { rule_id: null, note: '', position: maxPos + 10, mode: mode || 'min', level: level || '보통',
           any_words: [], and_any: [], none_words: [], sentence: '', sentence_rev: 0, enabled: true };
}
function grAddCand(ruleId) {
  if (!_grCanTrial()) { alert('열린 우리 팀 세트에서만 후보를 만듭니다.'); return; }
  _grCandsRead();
  var idx = -1;
  if (ruleId) idx = _gr.cands.findIndex(function(c) { return c.rule_id === ruleId; });
  if (idx === -1) {
    if (_gr.cands.length >= GR_CAND_MAX) { alert('한 번에 바꾸는 규칙은 ' + GR_CAND_MAX + '개까지입니다.'); return; }
    var r = ruleId ? _urRulesById()[ruleId] : null;
    if (ruleId && (!r || Number(r.team_id) !== _gr.teamId)) { alert('우리 팀 규칙을 찾지 못했습니다 — 새로고침 뒤 다시.'); return; }
    _gr.cands.push(r ? _grCandFromRule(r) : _grNewCand());
    idx = _gr.cands.length - 1;
    _gr.dirty = true;
  }
  _grRenderCands();
  _grRenderPreds();
  var card = document.getElementById('gr-c-' + idx);
  if (card) try { card.scrollIntoView({ block: 'center', behavior: 'smooth' }); } catch (e) { /* 구형 브라우저 */ }
}
function grAddWord(newsId, word) {
  if (!_grCanTrial() || !word) return;
  _grCandsRead();
  var sel = document.getElementById('gr-sug-' + newsId);
  var rid = sel ? sel.value : '';
  var si = _grScoreItems()[newsId] || {};
  var idx = rid ? _gr.cands.findIndex(function(c) { return c.rule_id === rid; })
                : _gr.cands.findIndex(function(c) { return !c.rule_id && c._from === newsId; });
  if (idx === -1) {
    if (_gr.cands.length >= GR_CAND_MAX) { alert('한 번에 바꾸는 규칙은 ' + GR_CAND_MAX + '개까지입니다.'); return; }
    var r = rid ? _urRulesById()[rid] : null;
    var c = r ? _grCandFromRule(r)
              : _grNewCand(si.answer && si.answer !== '모르겠음' ? si.answer : '보통', si.base_branch === 'common_high' ? 'set' : 'min');
    if (!r) c._from = newsId;
    _gr.cands.push(c);
    idx = _gr.cands.length - 1;
  }
  var cc = _gr.cands[idx];
  if (cc.any_words.indexOf(word) === -1) cc.any_words.push(word);
  _gr.dirty = true;
  _grRenderCands();
  _grRenderPreds();
}
function grRemoveCand(i) {
  _grCandsRead();
  _gr.cands.splice(i, 1);
  _gr.dirty = true;
  _gr.impact = null;
  _grRenderCands();
  _grRenderPreds();
}
// 편집 칸 → 후보 객체(카드가 그려져 있을 때만 — 다시 그리기 전에 부른다)
function _grCandsRead() {
  if (!_gr) return;
  _gr.cands.forEach(function(c, i) {
    var g = function(k) { var e = document.getElementById('gr-c-' + i + '-' + k); return e ? e.value : null; };
    if (g('mode') == null) return;
    c.mode = g('mode'); c.level = g('level');
    c.position = parseInt(g('pos'), 10) || c.position || 100;
    c.any_words = _urSplit(g('any'));
    c.and_any = String(g('and') || '').split('\n').map(_urSplit).filter(function(a) { return a.length; });
    c.none_words = _urSplit(g('none'));
    c.sentence = _urSentenceNorm(g('sent'));
    if (!c.rule_id) c.note = String(g('name') || '').trim();
  });
}
var _grPredTimer = null;
function grCandInput(i) {
  _grCandsRead();
  _gr.dirty = true;
  _gr.impact = null;
  var c = _gr.cands[i], rd = document.getElementById('gr-c-' + i + '-read');
  if (c && rd) rd.innerHTML = _urSentenceHtml(_grCandRule(c, i, false)) + _grCandNote(c, i);
  var imp = document.getElementById('gr-impact'); if (imp) imp.innerHTML = '';
  if (_grPredTimer) clearTimeout(_grPredTimer);
  _grPredTimer = setTimeout(function() { _grPredTimer = null; _grRenderPreds(); _grRenderCandButtons(); }, 250);
}
function _grCandNote(c, i) {
  var r = _grCandRule(c, i, false), notes = [];
  if (c._was_off) notes.push('꺼진 규칙 — 적용하면 켜집니다');
  if (UrgencyRules.hasSentence(r)) notes.push(r._fresh ? 'AI 확인 조건이 바뀜 — 다시 채점하면 세트 기사 중 낱말 걸린 것만 AI가 확인(다음 수집)' : 'AI 확인 조건 그대로 — 저장된 판정을 그대로 씀(AI 호출 없음)');
  if (_grLowering(r)) notes.push('내림 규칙 — 공통 중요를 내리면 그 기사의 우리 팀 중요 알림이 막힙니다');
  // #342 채점화면 §0·§5-2 — 관문 규칙(팀 전용 수집이 쓰는 규칙)은 AI 확인 조건을 비울 수 없다 / 새 규칙은 팀 전용 기사에 안 먹는다
  var gset = {};
  (_gr.gateIds || []).forEach(function(g) { gset[String(g)] = 1; });
  if (c.rule_id && gset[String(c.rule_id)] && !UrgencyRules.hasSentence(r)) notes.push('⚠️ 팀 전용 수집에 쓰는 규칙입니다 — AI 확인 조건을 비우면 팀 전용 수집이 멈춥니다(적용 불가)');
  if (!c.rule_id && _gr.hasTeamOnly) notes.push('새로 만든 규칙은 공통으로 수집된 기사에만 적용됩니다 — 팀 전용 수집에도 쓰려면 운영자에게');
  return notes.length ? '<div style="font-size:10.5px;color:var(--text-tertiary);margin-top:2px">' + notes.map(escHtml).join(' · ') + '</div>' : '';
}
function _grRenderCands() {
  var el = document.getElementById('gr-cands');
  if (!el || !_gr) return;
  if (!_gr.mine || _grFinal()) {
    el.innerHTML = _grFinal() && _gr.last && _gr.last.status === 'applied'
      ? '<div style="font-size:11.5px;color:var(--text-secondary)">이 세트에서 적용한 후보: ' + (_gr.last.candidates || []).map(function(c, i) {
          return escHtml(c.rule_id ? _urShortName(_urRulesById()[c.rule_id] || { id: c.rule_id }) : (c.note || '새 규칙 ' + (i + 1)));
        }).join(', ') + '</div>' : '';
    return;
  }
  if (!_grOpen()) { el.innerHTML = ''; return; }
  var fieldCss = 'width:100%;box-sizing:border-box;padding:4px 6px;font-size:11.5px;border:0.5px solid var(--border-mid);border-radius:4px;background:var(--bg-primary);color:var(--text-primary);font-family:inherit';
  var selCss = 'padding:3px 5px;font-size:11.5px;border:0.5px solid var(--border-mid);border-radius:4px;background:var(--bg-primary);color:var(--text-primary)';
  var ruleOpts = _urRules.filter(function(r) { return r.team_id != null && Number(r.team_id) === _gr.teamId; }).sort(_urRuleCmp)
    .map(function(r) { return '<option value="' + escHtml(r.id) + '">' + escHtml(_urShortName(r) + (r.enabled ? '' : ' (꺼짐)')) + '</option>'; }).join('');
  var cards = _gr.cands.map(function(c, i) {
    var base = c.rule_id ? _urRulesById()[c.rule_id] : null;
    var opt = function(v, label, cur) { return '<option value="' + v + '"' + (cur === v ? ' selected' : '') + '>' + label + '</option>'; };
    var oi = 'oninput="grCandInput(' + i + ')"';
    return '<div id="gr-c-' + i + '" style="margin-top:8px;padding:8px 10px;border:1px solid var(--accent);border-radius:var(--radius-md);background:var(--bg-secondary)">' +
      '<div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap;font-size:12px">' +
        '<b>' + (i + 1) + '. ' + (base ? '「' + escHtml(_urShortName(base)) + '」 고치기' : '새 규칙') + '</b>' +
        (base ? '' : '<input id="gr-c-' + i + '-name" ' + oi + ' placeholder="규칙 이름(20자 안팎)" style="' + fieldCss + ';width:200px">') +
        '<select id="gr-c-' + i + '-mode" onchange="grCandInput(' + i + ')" style="' + selCss + '">' + opt('min', '적어도', c.mode) + opt('set', '무조건', c.mode) + '</select>' +
        '<select id="gr-c-' + i + '-level" onchange="grCandInput(' + i + ')" style="' + selCss + '">' + opt('긴급', '중요', c.level) + opt('보통', '보통', c.level) + opt('참고', '참고', c.level) + '</select>' +
        '<span style="font-size:10.5px;color:var(--text-tertiary)">순서</span><input id="gr-c-' + i + '-pos" type="number" ' + oi + ' style="' + fieldCss + ';width:64px">' +
        '<button class="btn" style="font-size:10.5px;padding:1px 7px;margin-left:auto" onclick="grRemoveCand(' + i + ')">빼기</button>' +
      '</div>' +
      '<div style="font-size:10.5px;color:var(--text-tertiary);margin-top:4px">① 이 낱말 중 하나(쉼표)</div><input id="gr-c-' + i + '-any" ' + oi + ' style="' + fieldCss + '">' +
      '<div style="font-size:10.5px;color:var(--text-tertiary);margin-top:3px">② 이 낱말도(한 줄에 한 묶음)</div><textarea id="gr-c-' + i + '-and" rows="2" ' + oi + ' style="' + fieldCss + ';resize:vertical"></textarea>' +
      '<div style="font-size:10.5px;color:var(--text-tertiary);margin-top:3px">③ 이 낱말은 없을 때</div><input id="gr-c-' + i + '-none" ' + oi + ' style="' + fieldCss + '">' +
      '<div style="font-size:10.5px;color:var(--text-tertiary);margin-top:3px">🤖 AI 확인 조건(선택, 200자)</div><textarea id="gr-c-' + i + '-sent" rows="2" maxlength="200" ' + oi + ' style="' + fieldCss + ';resize:vertical"></textarea>' +
      '<div id="gr-c-' + i + '-read" style="font-size:11px;color:var(--text-secondary);line-height:1.7;margin-top:4px"></div>' +
    '</div>';
  }).join('');
  el.innerHTML = '<div style="font-size:12px;font-weight:700;color:var(--text-primary)">고칠 안 — 바꿀 규칙 후보 <span style="font-weight:400;font-size:11px;color:var(--text-tertiary)">(최대 ' + GR_CAND_MAX + '개 · 운영 규칙은 「적용」 전까지 그대로)</span></div>' +
    '<div style="font-size:11px;color:var(--text-tertiary);line-height:1.6;margin-top:2px">위 기사의 「→ 후보로」·후보 낱말을 누르거나, 규칙을 골라 넣으세요. 낱말을 고치면 고칠 몫 기사의 「후보를 넣으면 →」가 바로 바뀝니다. 점수는 「다시 채점」해야 셉니다.</div>' +
    '<div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap;margin-top:6px">' +
      '<select id="gr-add-rule" style="' + selCss + '">' + ruleOpts + '<option value="">새 규칙</option></select>' +
      '<button class="btn" style="font-size:11px;padding:2px 9px" onclick="grAddCand(document.getElementById(\'gr-add-rule\').value)">후보에 넣기</button>' +
    '</div>' + cards +
    '<div id="gr-impact" style="font-size:11px;line-height:1.7;margin-top:8px"></div>' +
    '<div id="gr-cand-btns" style="display:flex;gap:6px;align-items:center;flex-wrap:wrap;margin-top:8px"></div>';
  // 값은 DOM 속성으로(HTML 조립에 사용자 글을 섞지 않는다)
  _gr.cands.forEach(function(c, i) {
    var set = function(k, v) { var e = document.getElementById('gr-c-' + i + '-' + k); if (e) e.value = v; };
    set('name', c.note || ''); set('pos', c.position);
    set('any', (c.any_words || []).join(', '));
    set('and', _urGroups(c.and_any).map(function(g) { return g.join(', '); }).join('\n'));
    set('none', (c.none_words || []).join(', ')); set('sent', c.sentence || '');
    var rd = document.getElementById('gr-c-' + i + '-read');
    if (rd) rd.innerHTML = _urSentenceHtml(_grCandRule(c, i, false)) + _grCandNote(c, i);
  });
  _grRenderImpact();
  _grRenderCandButtons();
}
// 오늘(KST) 이 세트에서 한 다시 채점 수 — 화면 안내용(한도 관문은 트리거: 팀 전체 세트 합산 하루 5회)
function _grTrialsToday() {
  var today = _kstYmd(new Date().toISOString());
  return (_gr ? _gr.trials : []).filter(function(t) { return _kstYmd(t.created_at) === today; }).length;
}
function _grRenderCandButtons() {
  var el = document.getElementById('gr-cand-btns');
  if (!el || !_gr) return;
  var used = _grTrialsToday(), last = _gr.last;
  var pending = last && last.status === 'pending';
  var canApply = last && last.status === 'judged';
  el.innerHTML =
    '<button class="btn" style="font-size:11.5px" onclick="grImpact(this)"' + (_gr.cands.length ? '' : ' disabled') + '><i class="ti ti-chart-bar"></i> 후보 미리보기(최근 60일)</button>' +
    '<button class="btn btn-primary" style="font-size:11.5px" onclick="grRunTrial(this)"' + (_gr.cands.length && used < GR_TRIAL_DAILY && !pending ? '' : ' disabled') + '>' +
      '<i class="ti ti-player-play"></i> 다시 채점</button>' +
    '<span style="font-size:10.5px;color:var(--text-tertiary)">오늘 ' + used + '/' + GR_TRIAL_DAILY + '회' + (pending ? ' · 마지막 다시 채점이 AI 확인을 기다리는 중' : '') + '</span>' +
    '<span style="flex:1"></span>' +
    '<button class="btn" style="font-size:11.5px" onclick="grApply(this)"' + (canApply ? '' : ' disabled title="판정이 끝난 다시 채점이 있어야 적용합니다"') + '><i class="ti ti-check"></i> 적용</button>' +
    '<button class="btn" style="font-size:11.5px" onclick="grCloseSet(this)"><i class="ti ti-x"></i> 세트 닫기</button>';
}

// 후보 미리보기 — 불러온 뉴스 전체(60일)에 후보를 넣어: 후보별 60일 낱말 적중·넓은 낱말 차단, 우리 팀 등급이 바뀌는 기사,
// 공통 중요를 내리는 기사(설계 §4-4 「미리보기 건수」·§2-4·§8). 판정 기록은 우리 팀 것(받아 둔 것) — AI 0
async function _grImpact(cands) {
  if (_newsFillPromise) { try { await _newsFillPromise; } catch (e0) { /* 1단계분만 */ } }
  if (!newsDataCache.length) throw new Error('불러온 뉴스가 없습니다 — 뉴스 화면을 한 번 연 뒤 다시');
  var texts = await loadScreenTexts();
  if (_gr) _gr.texts = texts;
  var tid = _gr.teamId;
  var crs = cands.map(function(c, i) { return _grCandRule(c, i, false); });
  var cid = {};
  crs.forEach(function(r) { cid[r.id] = r; });
  var rules = _teamEnabledRules(tid).filter(function(r) { return !cid[r.id]; }).concat(crs).sort(_urRuleCmp);
  var anySent = rules.some(UrgencyRules.hasSentence);
  if (anySent) { await loadSentenceVerdicts(); if (!_vdAll) throw new Error('AI 확인 기록을 불러오지 못했습니다' + (_vdError ? '(' + _vdError + ')' : '')); }
  var cut = Date.now() - 60 * 86400000, rb = _urRulesById();
  var out = { per: crs.map(function() { return { hit60: 0 }; }), changed: 0, lowered: 0, pend: 0, list: [] };
  newsDataCache.forEach(function(n) {
    var key = String(n.id), ts = Date.parse(n.published_at || n.created_at || ''), in60 = !isNaN(ts) && ts >= cut;
    var title = n.title || '', text = UrgencyRules.ruleInputText(texts[key], n.summary);
    if (in60) crs.forEach(function(r, i) { if (UrgencyRules.matchUrgencyRules([r], title, text)) out.per[i].hit60++; });
    var row = _teamRowsMode === 'team' ? (_teamRows[key] || null) : null;
    if (row && (row.source === 'human' || row.source === 'ai')) return;
    var common = n._common || n.importance || n.urgency || '참고';
    var vm = anySent ? _verdictMapFor(key) : {};
    var cur = UrgencyRules.effectiveTeamUrgency(common, row, rb).level;
    if (UrgencyRules.sentenceCandidates(rules, title, text, vm).some(function(rid) { return cid[rid] && cid[rid]._fresh; })) { out.pend++; return; }
    var dec = UrgencyRules.teamRuleDecisionJudged(rules, title, text, common, vm);
    var nv = dec ? dec.level : common;
    if (nv !== cur) out.changed++;
    if (in60 && common === '긴급' && nv !== '긴급' && dec && cid[dec.rule_id]) { out.lowered++; if (out.list.length < 30) out.list.push(n); }
  });
  out.per.forEach(function(p, i) {
    var r = crs[i];
    p.wide = !_grLowering(r) && !UrgencyRules.hasSentence(r) && p.hit60 >= UR_WIDE_WORDS_60D;
  });
  return out;
}
async function grImpact(btn) {
  if (!_gr) return;
  _grCandsRead();
  if (btn) btn.disabled = true;
  try { _gr.impact = await _grImpact(_gr.cands); }
  catch (e) { _gr.impact = { error: (e && e.message) || String(e) }; }
  finally { if (btn) btn.disabled = false; }
  _grRenderImpact();
}
function _grRenderImpact() {
  var el = document.getElementById('gr-impact');
  if (!el || !_gr) return;
  var im = _gr.impact;
  if (!im) { el.innerHTML = ''; return; }
  if (im.error) { el.innerHTML = '<span style="color:#ef4444">미리보기 실패: ' + escHtml(im.error) + '</span>'; return; }
  el.innerHTML = '<div style="padding:6px 8px;border:0.5px solid var(--border-secondary);border-radius:var(--radius-md)">' +
    _gr.cands.map(function(c, i) {
      var p = im.per[i] || {};
      return (i + 1) + '번 후보 · 최근 60일 낱말 적중 <b>' + (p.hit60 || 0).toLocaleString('ko-KR') + '건</b>' +
        (p.wide ? ' <span style="color:#ef4444">⛔ 넓음(기준 ' + UR_WIDE_WORDS_60D + '건) — AI 확인 조건을 넣거나 ② 칸으로 좁혀야 적용됩니다</span>' : '');
    }).join('<br>') +
    // own(#342 채점화면 §5-2): 「바뀌는 수」는 공통을 따르는 것을 기준으로 한 수라 숨기고, 내림도 없다 — 걸리는 수(위 줄)만
    (_grOwn()
      ? '<br><span style="color:var(--text-tertiary)">위 적중 수는 공통 수집분·전체 매체 기준입니다' +
          (im.pend ? ' · AI 확인이 필요한 기사 ' + im.pend.toLocaleString('ko-KR') + '건(적용 뒤 판정)' : '') + '</span>'
      : '<br>불러온 기사 중 우리 팀 등급이 바뀌는 기사 <b>' + im.changed.toLocaleString('ko-KR') + '건</b>' +
        (im.pend ? ' · AI 확인이 필요한 기사 ' + im.pend.toLocaleString('ko-KR') + '건(적용 뒤 판정)' : '') +
        '<br><span style="color:' + (im.lowered ? '#b45309' : 'inherit') + '">⬇ 최근 60일 공통 중요를 우리 팀에서 내리는 기사 <b>' + im.lowered + '건</b>' +
          (im.lowered ? ' — 그 기사는 우리 팀 구독자에게 중요 알림이 가지 않습니다' : '') + '</span>') +
    (_gr.hasTeamOnly || _grOwn() ? '<br><span style="color:var(--text-tertiary)">팀 전용 수집 기사는 이 수에 들지 않습니다</span>' : '') +
    (!_grOwn() && im.list.length ? '<details><summary style="cursor:pointer">내려가는 기사 보기</summary>' + im.list.map(function(n) {
      return '<div style="color:var(--text-secondary)">· ' + escHtml((n.published_at || '').slice(5, 10)) + ' ' + escHtml(n.title || '') + '</div>';
    }).join('') + '</details>' : '') +
    '</div>';
}

// ── 다시 채점(시험) ──
async function grRunTrial(btn) {
  if (!_gr || !_grCanTrial()) return;
  _grCandsRead();
  var cands = _gr.cands;
  if (!cands.length) { alert('바꿀 규칙 후보를 하나 이상 넣어 주세요.'); return; }
  var errs = [];
  cands.forEach(function(c, i) {
    var r = _grCandRule(c, i, false);
    var e = UrgencyRules.validateRules([r]);
    if (e.length) errs.push((i + 1) + '번 후보: ' + (r.any_words.length ? e[0] : '① 칸에 낱말을 하나 이상 적어 주세요'));
    if (_urSentenceLen(c.sentence) > 200) errs.push((i + 1) + '번 후보: AI 확인 조건은 200자 이하');
    if (!c.rule_id && !String(c.note || '').trim()) errs.push((i + 1) + '번 새 규칙: 이름을 적어 주세요');
  });
  if (errs.length) { alert(errs.join('\n')); return; }
  var fresh = cands.filter(function(c, i) { return _grCandRule(c, i, false)._fresh; }).length;
  var used = _grTrialsToday();
  if (!confirm('다시 채점합니다 — 운영 규칙은 그대로 두고, 세트 기사에 후보 ' + cands.length + '개를 넣어 봅니다.\n' +
      (fresh ? 'AI 확인 조건이 바뀐 후보 ' + fresh + '개는 다음 수집(10분 안)에 AI가 세트 기사 중 낱말이 걸린 것만 확인합니다(후보당 약 40원 이하).\n' : '낱말만 바뀌어 AI 호출 없이 바로 셉니다.\n') +
      '오늘 ' + (used + 1) + '/' + GR_TRIAL_DAILY + '번째 · ' + (_gr.set.status === 'open' ? '첫 다시 채점부터 답이 잠깁니다(대표만 고침).' : ''))) return;
  var payload = cands.map(function(c) {
    return { rule_id: c.rule_id || null, note: c.rule_id ? '' : String(c.note || '').trim(), position: Number(c.position) || 100,
             mode: c.mode, level: c.level, any_words: c.any_words, and_any: c.and_any, none_words: c.none_words,
             sentence: _urSentenceNorm(c.sentence), sentence_rev: c.rule_id ? (Number(c.sentence_rev) || 0) : 0, enabled: true };
  });
  if (btn) btn.disabled = true;
  var r = await sb.from('team_grading_trials').insert({ set_id: _gr.setId, team_id: _gr.teamId, candidates: payload }).select(GR_TRIAL_COLS);
  if (btn) btn.disabled = false;
  if (r.error) {
    var m = r.error.message || '';
    alert(/DAILY_CAP/.test(m) ? '다시 채점은 팀당 하루 ' + GR_TRIAL_DAILY + '번까지입니다.' :
          /CANDIDATES/.test(m) ? '후보 모양이 맞지 않습니다(한 번에 1~' + GR_CAND_MAX + '개, 조건 200자).' :
          /TRIAL_SET/.test(m) ? '열린 우리 팀 세트에서만 다시 채점할 수 있습니다.' : '다시 채점 실패: ' + m);
    return;
  }
  var t = (r.data || [])[0];
  if (!t) { alert('다시 채점이 저장되지 않았습니다(권한 확인).'); return; }
  _gr.dirty = false;
  try {
    await _grLoad(_gr.setId);           // 새 시험이 마지막 — 세트는 scored(답 잠금)
    var n = await _grWriteTrialItems(_gr.last);
    await _grFetchScore();
    _gr.msg = t.status === 'pending' && fresh
      ? '다시 채점 #' + t.id + ' — 낱말 결과 ' + n + '건은 바로 셌고, AI 확인이 필요한 기사는 다음 수집(10분 안)에 판정합니다. 이 창을 열어 두면 끝나는 대로 다시 셉니다.'
      : '다시 채점 #' + t.id + ' — 결과 ' + n + '건을 셌습니다.';
  } catch (e) {
    _gr.msg = '⚠️ 다시 채점은 저장됐지만 결과를 쓰지 못했습니다: ' + ((e && e.message) || e) + ' — 창을 다시 열면 다시 씁니다.';
  }
  _grRender();
  _grPollSchedule();
}

// ── 적용 ── 마지막 다시 채점 후보를 운영 규칙으로 저장 → 시험 applied(applied_rev) → 우리 팀 기사에 즉시 재적용.
// 막는 것: 판정 안 끝남 · 그사이 우리 팀 규칙이 바뀜(시험이 본 규칙과 다름) · 넓은 낱말 올림(§2-4). 확인 창: 권장 판정·내림(§8)
async function grApply(btn) {
  if (!_gr || !_grCanTrial()) return;
  var t = _gr.last;
  if (!t || t.status !== 'judged') { alert('판정이 끝난 다시 채점이 있어야 적용합니다.'); return; }
  if (_gr.dirty && !confirm('후보를 고친 뒤 아직 다시 채점하지 않았습니다 — 적용은 「마지막으로 다시 채점한 후보」 그대로 저장합니다. 계속할까요?')) return;
  if (btn) btn.disabled = true;
  try {
    await loadUrgencySources(true);
    var since = Date.parse(t.created_at);
    var moved = _urRules.filter(function(r) { return r.team_id != null && Number(r.team_id) === _gr.teamId && r.updated_at && Date.parse(r.updated_at) > since; });
    if (moved.length) {
      alert('다시 채점한 뒤 우리 팀 규칙이 바뀌었습니다(' + moved.map(_urShortName).join(', ') + ') — 지금 규칙으로 다시 채점한 뒤 적용하세요.');
      return;
    }
    var cands = t.candidates || [];
    // 관문 규칙(팀 전용 수집이 쓰는 규칙)의 AI 확인 조건을 비우는 후보는 적용하지 않는다(#342 채점화면 §0·§5-2 —
    // 수집은 문장 없는 규칙을 관문으로 치지 않아 적용하면 팀 전용 수집이 조용히 멈춘다)
    var gset = {};
    (_gr.gateIds || []).forEach(function(g) { gset[String(g)] = 1; });
    var gateEmpty = cands.filter(function(c) { return c.rule_id && gset[String(c.rule_id)] && !UrgencyRules.hasSentence(c); });
    if (gateEmpty.length) { alert('팀 전용 수집에 쓰는 규칙은 AI 확인 조건을 비울 수 없습니다 — 조건을 넣고 다시 채점한 뒤 적용하세요.'); return; }
    var im = await _grImpact(cands);
    var wide = im.per.map(function(p, i) { return p.wide ? (i + 1) + '번 후보(60일 ' + p.hit60 + '건)' : ''; }).filter(Boolean);
    if (wide.length) { alert('⛔ 낱말이 넓은 올림 후보가 있어 적용할 수 없습니다: ' + wide.join(', ') + '\nAI 확인 조건을 넣거나 ② 칸으로 좁힌 뒤 다시 채점하세요.'); return; }
    var sc = _gr.score || {}, adv = sc.advice ? GR_ADVICE[sc.advice] : null;
    var lines = [];
    if (adv) lines.push(adv.t);
    var nUpd = cands.filter(function(c) { return c.rule_id; }).length;
    lines.push('우리 팀 규칙 ' + cands.length + '개를 저장합니다(고치기 ' + nUpd + ' · 새 규칙 ' + (cands.length - nUpd) + ')' +
      (_grOwn() ? '.' : ' — 저장하면 불러온 우리 팀 기사 ' + im.changed + '건의 등급이 바로 바뀝니다.') +
      (im.pend ? '\nAI 확인 조건이 바뀌어 다시 판정할 기사 ' + im.pend.toLocaleString('ko-KR') + '건 — 다음 수집부터 판정해 반영(약 ' + _urWonEst(Math.min(im.pend, UR_VERDICT_REQ_CAP)) + '원, 세트 기사는 다시 채점 결과를 그대로 옮김)' : ''));
    if (!_grOwn() && (cands.some(function(c) { return _urIsLowering(c); }) || im.lowered))   // own엔 내림이 없다(§5-2)
      lines.push('⬇ 최근 60일 공통 중요 ' + im.lowered + '건을 우리 팀에서 내립니다 — 그 기사는 우리 팀 구독자에게 중요 알림이 가지 않습니다.' +
        (cands.some(function(c) { return _urIsLowering(c) && UrgencyRules.hasSentence(c); }) ? ' (AI 확인 조건이 있는 내림 규칙은 알림을 막지 못하고 화면 등급만 내립니다)' : ''));
    lines.push('세트 기사의 AI 확인 결과는 다시 채점 결과 그대로 운영에 옮겨집니다(다음 수집). 적용하면 이 세트는 끝나고 확인용 결과가 공개됩니다.');
    var warn = sc.advice === 'worse' || sc.advice === 'lowered';
    if (!confirm((warn ? '⚠️ ' : '') + lines.join('\n\n') + '\n\n적용할까요?')) return;
    // 저장 — 기존 규칙은 고치기(문장이 같으면 판 그대로, 바뀌면 트리거가 +1), 새 규칙은 넣기(판 0)
    var applied = {}, done = [];
    var ymd = new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(2, 10).replace(/-/g, '');
    for (var i = 0; i < cands.length; i++) {
      var c = cands[i];
      var body = { position: Number(c.position) || 100, mode: c.mode, level: c.level, any_words: c.any_words || [], and_any: c.and_any || [],
                   none_words: c.none_words || [], sentence: _urSentenceNorm(c.sentence), enabled: true };
      var r;
      if (c.rule_id) {
        r = await sb.from('urgency_rules').update(body).eq('id', c.rule_id).eq('team_id', _gr.teamId).select('id,sentence_rev,updated_at');
      } else {
        var id = 'grading_s' + _gr.setId + '_' + (i + 1) + '_' + ymd, base = id, k = 2;
        while (_urRules.some(function(x) { return x.id === id; })) id = base + '_' + (k++);
        r = await sb.from('urgency_rules').insert(Object.assign({ id: id, team_id: _gr.teamId, note: String(c.note || '').trim() || '채점에서 만든 규칙' }, body))
          .select('id,sentence_rev,updated_at');
      }
      if (r.error || !r.data || !r.data.length) {
        alert('규칙 저장 실패(' + (i + 1) + '번 후보): ' + (r.error ? r.error.message : '저장된 행 없음(권한 확인)') +
          (done.length ? '\n이미 저장된 규칙: ' + done.join(', ') + ' — 다시 채점은 적용으로 표시하지 않았습니다(그 규칙의 AI 확인은 평소처럼 새로 판정).' : ''));
        await openGrading(_gr.setId);
        return;
      }
      applied[String(i)] = { rule_id: r.data[0].id, rev: Number(r.data[0].sentence_rev) || 0 };
      done.push(r.data[0].id);
    }
    var u = await sb.from('team_grading_trials').update({ status: 'applied', applied_rev: applied }).eq('id', t.id).select('id,status');
    if (u.error || !u.data || !u.data.length) {
      alert('규칙은 저장됐지만 다시 채점을 적용으로 표시하지 못했습니다: ' + (u.error ? u.error.message : '권한 확인') + ' — 세트 기사의 AI 확인은 평소처럼 새로 판정됩니다.');
    }
    var msg = '✅ 적용했습니다 — 규칙 ' + done.length + '개 저장.';
    try {
      await loadUrgencySources(true);
      var st = await reapplyTeamRules();
      msg += ' 우리 팀 기사 ' + (st.added + st.changed + st.released).toLocaleString('ko-KR') + '건에 바로 반영' +
        (st.waiting ? ' · AI 확인 대기 ' + st.waiting.toLocaleString('ko-KR') + '건(세트 기사는 다시 채점 결과로 옮겨짐)' : '') + '.';
    } catch (e2) { msg += ' 다만 불러온 기사에 바로 반영하지 못했습니다(' + ((e2 && e2.message) || e2) + ') — 「긴급도 설정」에서 규칙을 한 번 더 저장하면 반영합니다.'; }
    _gr.dirty = false;
    await _grLoad(_gr.setId);
    _gr.msg = msg;
    _grRender();
    if (document.getElementById('ur-modal') && document.getElementById('ur-modal').style.display === 'flex') renderUrgencyRules();
  } catch (e) {
    alert('적용 실패: ' + ((e && e.message) || e));
  } finally {
    if (btn) btn.disabled = false;
  }
}
async function grCloseSet(btn) {
  if (!_gr || !_grCanTrial()) return;
  if (!confirm('이 세트를 적용 없이 닫을까요? 닫으면 확인용 결과가 공개되고, 새 세트는 「새 20건 요청」으로 만듭니다(팀은 한 달에 2번).')) return;
  if (btn) btn.disabled = true;
  var r = await sb.from('team_grading_sets').update({ status: 'closed' }).eq('id', _gr.setId).select('id,status');
  if (btn) btn.disabled = false;
  if (r.error || !r.data || !r.data.length) { alert('닫기 실패: ' + (r.error ? r.error.message : '권한 확인')); return; }
  await _grLoad(_gr.setId);
  _gr.msg = '세트를 닫았습니다 — 확인용 결과도 기사별로 보입니다.';
  _grRender();
}

// 목록을 다시 그리지 않고 선택 표시·읽음 점만 제자리에서 바꾼다(§4-3-12).
// 종전에는 클릭마다 renderNewsList()가 필터·정렬(1.4만 건)과 최대 300묶음 HTML(≈0.9MB, 노드 7.5천 개)을 통째로
// 다시 만들었다(실측 PC 65ms, 휴대폰은 수 배). 묶음 계산 자체는 #130 메모로 이미 재사용된다.
// 단건 카드(_renderSingleItem)의 선택 배경 규칙과 같은 값을 쓴다 — 그 규칙을 바꾸면 여기도 같이 바꾼다.
function _markNewsSelectedInPlace(prevId, newId) {
  var list = document.getElementById('news-list');
  if (!list) return;
  function sel(id) { return list.querySelector('.news-item[data-nid="' + String(id).replace(/"/g, '') + '"]'); }
  if (prevId != null && String(prevId) !== String(newId)) {
    var p = sel(prevId);
    if (p) { p.style.background = ''; p.style.borderRadius = ''; }
  }
  var c = sel(newId);
  if (c) { c.style.background = 'var(--bg-secondary)'; c.style.borderRadius = 'var(--radius-md)'; }
  list.querySelectorAll('[data-nid="' + String(newId).replace(/"/g, '') + '"] > .news-dot').forEach(function(d) {
    d.classList.remove('dot-new'); d.classList.add('dot-read');
  });
}

async function showNewsDetail(newsId) {
  var prevSelected = selectedNewsId;
  selectedNewsId = newsId;
  var n = newsDataCache.find(function(x) { return String(x.id) === String(newsId); });
  if (!n) return;

  // 목록 선택 표시 업데이트 — 전체 재렌더 대신 제자리 갱신
  _markNewsSelectedInPlace(prevSelected, newsId);

  var rule   = IMPORTANCE_RULES[n._importance] || IMPORTANCE_RULES['참고'];
  var date   = (n.published_at || n.created_at || '').slice(0, 10);
  var safeU  = safeUrl(n.url);
  var urlBtn = safeU
    ? '<a href="' + safeU + '" target="_blank" class="btn" style="font-size:11px;padding:4px 10px;text-decoration:none;white-space:nowrap"><i class="ti ti-external-link"></i> 원문 보기</a>'
    : '';
  // 잠금·삭제 버튼은 관리자에게만(F1) — 목록 아이콘과 같은 data-admin-only 방식
  var adminDisp = canEditNews() ? '' : 'display:none;';
  var lockBtn = '<button class="btn" data-admin-only id="lock-btn-' + n.id + '" onclick="toggleNewsLock(\'' + n.id + '\')" ' +
    'title="잠금 시 60일이 지나도 삭제되지 않고 AI 자문에서 계속 참조됩니다" ' +
    'style="' + adminDisp + 'font-size:11px;padding:4px 10px;cursor:pointer;white-space:nowrap;' + (n.locked ? 'color:var(--accent)' : '') + '">' +
    (n.locked ? '<i class="ti ti-lock"></i> 잠금됨' : '<i class="ti ti-lock-open"></i> 잠금') + '</button>';
  var delBtn = '<button class="btn" data-admin-only onclick="deleteNewsItem(\'' + n.id + '\')" ' +
    'title="이 기사를 목록에서 영구 삭제합니다 (재수집되지 않음)" ' +
    'style="' + adminDisp + 'font-size:11px;padding:4px 10px;cursor:pointer;color:#d04545;white-space:nowrap">' +
    '<i class="ti ti-trash"></i> 삭제</button>';

  // 등급 고르기 묶음(#250) — 관리자 「공통」(+「우리 팀」) / 팀 계정 「우리 팀 등급」 / 실장 보기만 / 그 밖 종전 잠긴 셀렉터
  var impSel = '<div id="imp-block-' + n.id + '" style="display:flex;flex-direction:column;gap:4px;margin-bottom:8px">' + _impBlockHtml(n) + '</div>';

  var html =
    // 헤더: 중요도 + 제목
    '<div style="border-left:3px solid ' + rule.color + ';padding-left:10px;margin-bottom:14px">' +
      '<div style="display:flex;align-items:center;gap:6px;margin-bottom:6px;flex-wrap:wrap;row-gap:6px">' +
        '<span id="importance-badge-' + n.id + '" style="font-size:11px;font-weight:700;color:' + rule.color + ';background:' + rule.bg + ';padding:2px 8px;border-radius:4px;white-space:nowrap">' + rule.label + '</span>' +
        '<span id="imp-src-' + n.id + '">' + _urgencySourceHtml(n) + '</span>' +
        '<span style="font-size:11px;color:var(--text-tertiary);white-space:nowrap">' + date + '</span>' +
        '<div style="margin-left:auto;display:flex;gap:6px;flex-wrap:wrap;justify-content:flex-end">' + lockBtn + delBtn + urlBtn + '</div>' +
      '</div>' +
      impSel +
      '<div style="font-size:13px;font-weight:600;color:var(--text-primary);line-height:1.55;margin-bottom:4px">' + escHtml(n.title) + '</div>' +
      '<div style="font-size:11px;color:var(--text-secondary)">' + escHtml(n.source || '') + '</div>' +
    '</div>' +

    // 주요 내용 요약 — AI 자동 생성 (스피너로 시작)
    '<div style="margin-bottom:14px">' +
      '<div style="font-size:10px;font-weight:700;color:var(--text-secondary);text-transform:uppercase;letter-spacing:.6px;margin-bottom:7px">● 주요 내용 요약</div>' +
      '<div style="font-size:12px;color:var(--text-primary);padding:9px 12px;background:var(--bg-secondary);border-radius:var(--radius-md);line-height:1.7" id="summary-box-' + n.id + '">' +
        '<div style="display:flex;align-items:center;gap:8px;color:var(--text-secondary)">' +
          '<span style="display:inline-block;width:14px;height:14px;border:2px solid var(--accent);border-top-color:transparent;border-radius:50%;animation:spin 0.8s linear infinite"></span>' +
          '요약 생성 중...' +
        '</div>' +
      '</div>' +
    '</div>' +

    // SKT 영향도 — 자동 분석 (로딩 스피너로 시작)
    '<div style="margin-bottom:14px">' +
      '<div style="font-size:10px;font-weight:700;color:var(--text-secondary);text-transform:uppercase;letter-spacing:.6px;margin-bottom:7px">● SKT 영향도 분석</div>' +
      '<div style="font-size:12px;color:var(--text-primary);padding:10px 12px;background:' + rule.bg + ';border-radius:var(--radius-md);line-height:1.7" id="impact-box-' + n.id + '">' +
        '<div style="display:flex;align-items:center;gap:8px;color:var(--text-secondary)">' +
          '<span style="display:inline-block;width:14px;height:14px;border:2px solid var(--accent);border-top-color:transparent;border-radius:50%;animation:spin 0.8s linear infinite"></span>' +
          'AI 분석 중...' +
        '</div>' +
      '</div>' +
    '</div>' +

    // AI 자문 연동 — 제목을 onclick JS 문자열에 직접 넣지 않고 data-속성으로 전달 (속성 탈출 XSS 차단, #61)
    '<div style="margin-top:14px;padding-top:12px;border-top:1px solid var(--border);display:flex;gap:6px;flex-wrap:wrap">' +
      '<button data-nt="' + escHtml(n.title.slice(0, 50)) + '" onclick="askQ(this.getAttribute(\'data-nt\') + \' SKT 영향 분석해줘\')" class="btn btn-primary" style="flex:1;min-width:180px;font-size:12px;justify-content:center">' +
        '<i class="ti ti-message-2"></i> AI 자문에서 상세 분석' +
      '</button>' +
      // 이슈맵 연동 (2026-08-26) — 연결 시 자동 잠금되어 60일 정리에서 제외된다
      (currentProfile
        ? '<button id="issue-link-btn-' + n.id + '" onclick="linkNewsToIssue(\'' + n.id + '\')" class="btn" ' +
          'title="이 기사를 이슈에 연결합니다. 연결된 기사는 잠금되어 60일이 지나도 보관됩니다" ' +
          'style="font-size:12px;padding:0 14px;white-space:nowrap"><i class="ti ti-sitemap"></i> 이슈에 연결</button>'
        : '') +
    '</div>';

  var panel   = document.getElementById('news-detail-panel');
  var content = document.getElementById('news-detail-content');
  if (panel)   { panel.style.display = 'block'; }
  if (content) { content.innerHTML = html; }

  // 읽음 처리 — 이미 읽은 기사는 다시 쓰지 않고, 쓰기 권한이 있는 승인 계정만 보낸다(§4-3-12).
  // news_feed UPDATE 정책(news_feed_upd_auth)은 authenticated + is_approved_user() 뿐이라, 비로그인·미승인
  // 클릭의 UPDATE 는 오류 없이 0행으로 끝나는 헛요청이었다(실측: 14,049건 중 읽음 463건). aiReady() = 그 정책과 같은 조건.
  if (sb && !n.is_read && aiReady()) {
    sb.from('news_feed').update({ is_read: true }).eq('id', n.id).then(function() {});
  }
  n.is_read = true;

  // content는 목록 조회(select)에서 제외했으므로(초기 전송량 절감, #61) 상세 열람 시 해당 1건만 온디맨드 조회.
  // RAG 자문은 별도 쿼리(select에 content 포함)로 본문을 직접 가져오므로 캐시 슬림화와 무관.
  // 저장된 영향 분석(impact_analysis, #134)도 같은 왕복으로 가져온다 — 있으면 AI를 다시 부르지 않는다.
  if (sb && (n.content === undefined || n.impact_analysis === undefined)) {
    try {
      var cResp = await sb.from('news_feed').select('content,impact_analysis').eq('id', n.id).maybeSingle();
      n.content = (cResp && cResp.data && cResp.data.content) || '';
      n.impact_analysis = (cResp && cResp.data && cResp.data.impact_analysis) || null;
    } catch(e) { n.content = ''; n.impact_analysis = null; }
  }

  // 요약 + 영향도 분석 자동 실행
  summarizeNews(n.id);
  analyzeNewsImpact(n.id);
}

// ── 주요 내용 요약 렌더링 헬퍼 ──────────────────────────────────
function renderSummaryHtml(text) {
  // DB 유래 텍스트(news_feed.summary·impact_analysis)라 반드시 이스케이프 — 저장형 XSS 방지(#191).
  // 요약·영향분석은 순수 텍스트 규약이라 보이는 모양은 그대로다.
  text = escHtml(text || '');
  // 줄바꿈 기준으로 단락 분리, 각 항목을 불릿으로 표시
  var lines = text.split(/\n+/).map(function(l) { return l.trim(); }).filter(function(l) { return l.length > 0; });
  if (lines.length <= 1) {
    // 문장 단위로 분리 (마침표 기준)
    lines = text.replace(/([.!?])\s+/g, '$1\n').split('\n').map(function(l) { return l.trim(); }).filter(function(l) { return l.length > 4; });
  }
  if (lines.length <= 1) {
    return '<p style="margin:0;font-size:12px;line-height:1.8;color:var(--text-primary)">' + text.trim() + '</p>';
  }
  return lines.map(function(line) {
    return '<div style="display:flex;gap:7px;margin-bottom:7px;font-size:12px;line-height:1.75;color:var(--text-primary)">' +
      '<span style="flex-shrink:0;margin-top:5px;width:5px;height:5px;border-radius:50%;background:var(--accent);display:inline-block"></span>' +
      '<span>' + line + '</span>' +
    '</div>';
  }).join('');
}

// ── 주요 내용 요약 (Claude Haiku + Supabase 캐싱) ──────────────
async function summarizeNews(newsId) {
  var n = newsDataCache.find(function(x) { return String(x.id) === String(newsId); });
  if (!n) return;

  var box = document.getElementById('summary-box-' + newsId);
  if (!box) return;

  // ⓪ 텔레그램 주요 뉴스로 나간 기사의 2문장 AI 요약(#298, news_feed.ai_summary — 크롤러가 원문 전문으로 만든 것)이 있으면 먼저.
  //    목록(NEWS_LIST_COLS)·상세 본문 조회에 칸을 더하지 않고 이 한 건만 따로 묻는다 — 사내 콘솔이 이 함수를 감싸 쓰는데 그쪽
  //    데이터엔 이 칸이 없을 수 있다(오류·빈 값 = 종전 흐름 그대로). summary(네이버 요약)는 목록·검색·피드백이 읽는 칸이라 덮지 않는다.
  if (n.ai_summary === undefined && sb) {
    try {
      var aResp = await sb.from('news_feed').select('ai_summary').eq('id', n.id).maybeSingle();
      n.ai_summary = (aResp && !aResp.error && aResp.data && aResp.data.ai_summary) || '';
    } catch(e) { n.ai_summary = ''; }
  }
  if (n.ai_summary && String(n.ai_summary).trim()) {
    box.innerHTML = renderSummaryHtml(String(n.ai_summary).trim());
    return;
  }

  // ① DB에 저장된 요약 있으면 즉시 표시 (API 호출 없음)
  if (n.summary && n.summary.trim().length > 20) {
    box.innerHTML = renderSummaryHtml(n.summary.trim());
    return;
  }

  // ② 본문 준비 — 없으면 CORS 프록시로 원문 직접 수집
  var bodySnippet = (n.content || '').replace(/\s+/g, ' ').trim().slice(0, 3000);

  if (!bodySnippet && n.url) {
    box.innerHTML =
      '<div style="display:flex;align-items:center;gap:8px;color:var(--text-secondary)">' +
        '<span style="display:inline-block;width:14px;height:14px;border:2px solid var(--accent);border-top-color:transparent;border-radius:50%;animation:spin 0.8s linear infinite"></span>' +
        '원문 수집 중...' +
      '</div>';
    bodySnippet = await _fetchArticleBody(n.url);
    if (bodySnippet) n.content = bodySnippet;
    // 수집 성공 시 DB에 저장해 다음번엔 바로 사용 — 승인 계정만(읽음 처리와 같은 조건, #29x).
    // anon은 news_feed 쓰기 권한이 없어(2026-10-10 회수) 비로그인 저장은 403 헛요청·콘솔 오류만 남긴다.
    if (bodySnippet && sb && aiReady()) {
      sb.from('news_feed').update({ content: bodySnippet }).eq('id', n.id).then(function() {});
    }
  }

  if (!bodySnippet) {
    box.innerHTML = '<span style="color:var(--text-tertiary);font-size:11px">원문을 가져오지 못했습니다. 원문 보기를 통해 직접 확인해 주세요.</span>';
    return;
  }

  // 다시 로딩 스피너로 교체
  box.innerHTML =
    '<div style="display:flex;align-items:center;gap:8px;color:var(--text-secondary)">' +
      '<span style="display:inline-block;width:14px;height:14px;border:2px solid var(--accent);border-top-color:transparent;border-radius:50%;animation:spin 0.8s linear infinite"></span>' +
      '요약 생성 중...' +
    '</div>';

  if (!aiReady()) {
    box.innerHTML = '<span style="color:var(--text-tertiary);font-size:11px">' + chEsc(aiGateMsg()) + '</span>';
    return;
  }

  try {
    var userMsg =
      '다음 뉴스를 핵심 포인트 3~5개로 요약하세요.\n' +
      '- 각 포인트를 줄바꿈으로 구분하세요.\n' +
      '- 각 포인트는 1~2문장, 육하원칙(누가/무엇을/왜/어떻게) 포함.\n' +
      '- 불릿 기호(•, -, * 등)는 붙이지 마세요. 순수 텍스트만.\n\n' +
      '제목: ' + n.title + '\n출처: ' + (n.source || '') + '\n날짜: ' + (n.published_at || '').slice(0, 10) +
      '\n\n본문:\n' + bodySnippet;

    var res = await claudeFetch({
      site: 'news_summary',
      method: 'POST',
      // Haiku 5.5(2026-10-17, 모델 전환 판정 §6 #20): 추론 끔, 상한 500 → 700(토큰 ≈ +30 %), 글은 type으로 읽는다
      body: JSON.stringify({
        model: 'claude-haiku-5-5',
        max_tokens: 700,
        thinking: { type: 'disabled' },
        system: '당신은 전파·통신 정책 뉴스를 간결하게 요약하는 전문가입니다. 사실만 기반으로 핵심 포인트를 줄바꿈으로 구분하여 작성하세요. 불릿 기호 없이 텍스트만 출력하세요.',
        messages: [{ role: 'user', content: userMsg }]
      })
    });
    var data = await res.json();
    var summaryText = (data.content || []).filter(function(b) { return b.type === 'text'; })
      .map(function(b) { return b.text || ''; }).join('').trim();

    if (summaryText) {
      box.innerHTML = renderSummaryHtml(summaryText);
      // ② Supabase에 저장 + 로컬 캐시 갱신
      n.summary = summaryText;
      if (sb) { sb.from('news_feed').update({ summary: summaryText }).eq('id', n.id).then(function() {}); }
    } else {
      box.innerHTML = '<span style="color:var(--text-tertiary);font-size:11px">요약 생성 실패 — 원문을 직접 확인해 주세요.</span>';
    }
  } catch(e) {
    console.warn('요약 오류:', e);
    if (box) { box.innerHTML = '<span style="color:var(--text-tertiary);font-size:11px">요약 생성 실패 — 원문을 직접 확인해 주세요.</span>'; }
  }
}

// ── AI 영향도 분석 (Claude Haiku — 빠른 분석) ───────────────
// ── 영향 분석 결과 표시 (저장본·새 분석 공용, #134) ──
// text는 모델 원문(<impact>/<priority> 태그 포함). 저장본이면 "다시 분석" 링크를 붙인다(승인자만 보임).
function _renderImpactBox(box, n, text, fromSaved) {
  if (!box) return;
  var impactM   = text.match(/<impact>([\s\S]*?)<\/impact>/);
  var priorityM = text.match(/<priority>([\s\S]*?)<\/priority>/);
  var impactText   = impactM   ? impactM[1].trim()   : '';
  var priorityText = priorityM ? priorityM[1].trim() : '';
  var rule = IMPORTANCE_RULES[n._importance] || IMPORTANCE_RULES['참고'];
  var html;
  if (impactText) {
    html = renderSummaryHtml(impactText) +
      (priorityText ? '<div style="font-size:11px;color:' + rule.color + ';font-weight:600;margin-top:6px">⚡ ' + escHtml(priorityText) + '</div>' : '');
  } else {
    html = text
      ? renderSummaryHtml(text.trim())
      : '<span style="color:var(--text-tertiary);font-size:11px">분석 결과를 받지 못했습니다 — AI 자문에서 직접 질문해 주세요.</span>';
  }
  if (fromSaved && aiReady()) {
    html += '<div style="margin-top:6px;text-align:right"><span onclick="analyzeNewsImpact(\'' + n.id + '\', true)" ' +
      'style="cursor:pointer;font-size:10px;color:var(--text-muted)" title="저장된 분석을 버리고 새로 분석합니다(AI 호출 1회)">🔄 다시 분석</span></div>';
  }
  box.innerHTML = html;
}

async function analyzeNewsImpact(newsId, force) {
  var n = newsDataCache.find(function(x) { return String(x.id) === String(newsId); });
  if (!n) return;

  var box = document.getElementById('impact-box-' + newsId);

  // ① 저장된 분석이 있으면 그대로 보여준다(AI 호출 0, 비로그인도 열람 가능). 종전엔 열 때마다·사람마다
  //    Haiku를 다시 불렀다 — 첫 열람자가 낸 비용을 반복해서 내는 구조였다(#134).
  if (!force && n.impact_analysis) { _renderImpactBox(box, n, n.impact_analysis, true); return; }
  if (!aiReady()) {
    // 자동 실행 경로라 alert 대신 상자 안에 조용히 안내한다.
    if (box) box.innerHTML = '<span style="color:var(--text-tertiary);font-size:11px">' + chEsc(aiGateMsg()) + '</span>';
    return;
  }

  try {
    var sysMsg = SKT_IMPACT_SYSTEM_PROMPT;
    // 본문이 있으면 최대 2000자까지 포함 — 제목만 줄 때보다 훨씬 정확한 분석 가능
    var bodySnippet = (n.body || n.content || '').replace(/\s+/g, ' ').trim().slice(0, 2000);

    // 본문 없으면 분석 불가 안내
    if (!bodySnippet) {
      if (box) box.innerHTML = '<span style="color:var(--text-tertiary);font-size:11px">원문 본문이 없어 영향도를 분석할 수 없습니다. 원문 보기를 통해 직접 확인해 주세요.</span>';
      return;
    }

    var userMsg = '제목: ' + n.title +
      '\n출처: ' + (n.source || '') +
      '\n날짜: ' + (n.published_at || '').slice(0, 10) +
      (n.summary ? '\n요약: ' + n.summary : '') +
      (bodySnippet ? '\n\n본문:\n' + bodySnippet : '');

    var res = await claudeFetch({
      site: 'news_impact',
      method: 'POST',
      // Haiku 5.5(2026-10-17, 모델 전환 판정 §6 #20): 추론 끔, 상한 800 → 1000, 글은 type으로 읽는다
      body: JSON.stringify({ model: 'claude-haiku-5-5', max_tokens: 1000, thinking: { type: 'disabled' }, system: sysMsg, messages: [{ role: 'user', content: userMsg }] })
    });
    var data = await res.json();

    // API 오류 응답 명시 처리
    if (data.error) {
      throw new Error(data.error.message || 'API 오류');
    }

    var text = (data.content || []).filter(function(b) { return b.type === 'text'; })
      .map(function(b) { return b.text || ''; }).join('');

    _renderImpactBox(box, n, text, false);

    // ② 결과 저장 — 다음 열람(누구든)은 저장본을 본다. 빈 응답은 저장하지 않는다(재시도 여지).
    //    60일 롤링 삭제와 함께 사라지고, 잠금 기사는 분석도 같이 남는다. 실패는 표시에 영향 없음.
    if (text && text.trim() && sb) {
      n.impact_analysis = text;
      sb.from('news_feed').update({ impact_analysis: text, impact_analyzed_at: new Date().toISOString() })
        .eq('id', n.id).then(function(r) { if (r && r.error) console.warn('영향 분석 저장 실패(무시):', r.error.message); });
    }

    // ※ 과거에는 분석의 priority로 긴급도 배지·DB를 자동 덮어썼으나 제거됨 (2026-06-12).
    //    긴급도의 단일 기준은 크롤러 분류 + 담당자 수동 수정(importance_feedback)이며,
    //    영향도 분석은 표시 전용. (자동 덮어쓰기가 담당자 수정을 되돌리는 버그의 원인이었음)
  } catch(e) {
    console.warn('영향도 분석 오류:', e);
    if (box) { box.innerHTML = '<span style="color:var(--text-tertiary);font-size:11px">분석 실패 (' + e.message + ') — AI 자문에서 직접 질문해 주세요.</span>'; }
  }
}


// 구 filterNews 호환용 (혹시 다른 곳에서 호출 시)
function filterNews(el, cat) { filterNewsByImportance(el, cat); }

// ════════════════════════════════════════════
//  법령 DIFF 분석
// ════════════════════════════════════════════
// ── 지식 베이스 문서 목록 (document_chunks 실시간 · 수동정리 목록과 동일 스타일) ──
var _kbDocsLoaded = false;
var _kbDocsRows = [];    // list_kb_documents 원본 캐시 — 검색 재렌더가 DB를 다시 치지 않도록
// 지식베이스 목록의 구버전·시행예정본 표시 토글(기본: 현행본만)
var _kbShowOlder = false, _kbOlderCount = 0, _kbPendingCount = 0;

// ── 지식 목록 이름 검색 (국내 법령·고시 / 실무 안내 공용) ────────────────
// 공백으로 나눈 단어를 모두 포함해야 통과(AND). 매칭 0건인 그룹은 렌더 단계에서 통째로 빠진다.
function kbSearchTerms(inputId) {
  var el = document.getElementById(inputId);
  var v = (el && el.value || '').trim().toLowerCase();
  return v ? v.split(/\s+/).filter(function(t) { return t; }) : [];
}
function kbNameMatches(name, terms) {
  if (!terms.length) return true;
  var s = String(name || '').toLowerCase();
  return terms.every(function(t) { return s.indexOf(t) !== -1; });
}
function kbHighlight(name, terms) {
  var html = escHtml(name);
  if (!terms.length) return html;
  // 긴 단어부터 치환해야 짧은 단어가 <mark> 태그 안쪽을 깨뜨리지 않는다
  terms.slice().sort(function(a, b) { return b.length - a.length; }).forEach(function(t) {
    var re = new RegExp('(' + t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + ')', 'gi');
    html = html.replace(re, '\u0001$1\u0002');
  });
  return html.replace(/\u0001/g, '<mark class="kb-hit">').replace(/\u0002/g, '</mark>');
}
function kbSearchStatus(countId, clearId, inputId, n) {
  var c = document.getElementById(countId), x = document.getElementById(clearId);
  var has = kbSearchTerms(inputId).length > 0;
  if (c) c.textContent = has ? n + '건' : '';
  if (x) x.style.display = has ? 'block' : 'none';
}
function clearKbSearch() {
  var el = document.getElementById('kb-search');
  if (el) { el.value = ''; el.focus(); }
  loadKbDocs();
}
function clearGuideSearch() {
  var el = document.getElementById('guide-search');
  if (el) { el.value = ''; el.focus(); }
  loadGuideDocs();
}

var _KB_GROUPS = [
  // 사업자 이용약관(#312, 문서명 첫 괄호 「(약관)」 — 게이트와 같은 판별). 맨 앞에 둔다 — 아래 '공정거래·표시광고·약관'의 /약관/이나
  // 이름에 든 '번호이동'·'요금' 낱말 그룹에 먼저 묶이지 않게(운영자 결정 D3-보, 2026-10-15). 법령이 아니라 사업자 계약 조건이다.
  ['사업자 이용약관', /^[^(]+\(약관\)/],
  ['전파법 기본 법령', /^전파법/],
  ['주파수 행정규칙', /주파수|할당|공동사용/],
  ['전자파 행정규칙', /전자파/],
  ['적합성평가 행정규칙', /적합성평가|시험기관|상호인정/],
  // '기간통신' 추가 — 「이용약관 인가대상 기간통신서비스와 기간통신사업자」가 '전기통신사업'에
  // 안 걸려(기간≠전기) 아래 공정거래 그룹의 /약관/에 잘못 묶였다. 순서가 아니라 규칙 문제였다.
  ['전기통신사업법 계열', /전기통신사업|이동통신단말장치|기간통신/],
  ['정보통신망법 계열', /정보통신망/],
  ['방송통신발전기본법 계열', /방송통신발전|방송통신설비|방송통신규제|기반시설|멀티미디어|재난/],
  ['지방세법 계열', /지방세/],
  ['무선설비·무선국·기술기준', /기술기준|무선설비|무선국|단말장치|간이무선|항공|해상|우주|선박|아마추어|검사업무/],
  // 2026-08-03 등재분(#69·#71·#74) — 아래 3그룹이 없으면 31개 문서가 전부 '기타 법령·고시'에
  // 뭉쳐 찾을 수 없다. '정보통신망법 계열'(위)이 먼저 매칭되므로 순서상 뒤에 둔다.
  ['AI·데이터·클라우드', /인공지능|지능정보화|데이터 산업진흥|클라우드컴퓨팅/],
  ['정보보호·인증', /정보보호 공시|관리체계 인증|집적정보|안전성 확보조치|보안인증/],
  ['공정거래·표시광고·약관', /전자상거래|표시[·ㆍ]?광고|약관/],
  // '기타'에 57종이 뭉쳐 있던 것을 실무 축으로 분리(2026-08-03). SKT가 가장 자주 찾는
  // 상호접속·도매대가·보편적역무가 흩어져 있던 게 주된 이유. 문서명 매칭이라 추가할 때마다
  // 화면으로 실제 분류 결과를 확인할 것 — '기간통신≠전기통신' 같은 오분류가 쉽게 생긴다.
  ['경쟁·요금 규제', /상호접속|설비등의 제공|도매제공|보편적역무|금지행위|결합판매|국제전화요금|정보제공기준|요금한도|회계분리|회계정리/],
  ['번호·본인확인', /번호관리|번호이동|본인확인|전화번호/],
  ['위치정보·긴급구조', /위치정보|긴급구조/],
  ['무선종사자·전파감시', /무선종사자|전파감시|변경허가/],
  ['개인정보·일반 법령', /개인정보 보호법|방송미디어통신위원회의 설치|국가재정법|국가회계법|부담금관리|정부조직법/]
];

function _kbParseName(raw) {
  var name = String(raw || '').replace(/\.(pdf|md|pptx|txt)$/i, '').replace(/\s*\(\d\)\s*$/, '');
  var dup = /^_중복_/.test(name);
  name = name.replace(/^_중복_/, '');
  var kind = (name.match(/\(([가-힣]*(?:법률|대통령령|총리령|부령|고시|훈령|공고|예규|위원회규칙|연구원규칙))\)/) || [])[1] || '';
  var no = (name.match(/\(제([0-9\-]+)호\)/) || [])[1] || '';
  var date = (name.match(/\((20\d{6})\)/) || [])[1] || '';
  var clean = name
    .replace(/\(([가-힣]*(?:법률|대통령령|총리령|부령|고시|훈령|공고|예규|위원회규칙|연구원규칙))\)/g, '')
    .replace(/\(제[0-9\-]+호\)/g, '')
    .replace(/\(20\d{6}\)/g, '')
    .trim();
  var info = [];
  if (kind || no) info.push((kind ? kind + ' ' : '') + (no ? '제' + no + '호' : ''));
  if (date) info.push(date.slice(0, 4) + '.' + date.slice(4, 6) + '.' + date.slice(6, 8) + ' 시행');
  return { clean: clean || name, info: info.join(' · '), dup: dup };
}

async function loadKbDocs(force) {
  var el = document.getElementById('kb-doc-groups');
  if (!el || !sb) return;
  try {
    // 검색어 입력마다 이 함수가 다시 불리므로 DB는 최초 1회(또는 force)만 조회하고
    // 이후에는 캐시로 다시 그린다. 매 타자마다 RPC를 때리면 목록이 깜빡이고 요금도 낭비된다.
    if (!_kbDocsLoaded || force) {
      var resp = await sb.rpc('list_kb_documents');
      if (resp.error) throw resp.error;
      _kbDocsRows = resp.data || [];
    }
    // 구버전(superseded)·시행예정본(pending)은 기본적으로 감춘다. 이것들까지 나열하면
    // 같은 법령이 2~3개씩 보여 "중복 등재"로 오해된다(실제로는 버전 관리가 정상 동작한 것).
    // 토글로 펼쳐 볼 수 있게 하고, 상단에 건수만 알린다.
    // 이 목록은 '법령·고시'만 보여야 한다. 제외 조건이 ITU-R과 날짜 파일명 둘뿐이라
    // 논문·메모(추가지식)와 보도자료가 섞여 들어왔다 — 제목에 '전자파'가 든 논문이
    // '전자파 행정규칙' 그룹에 끼어 보이는 식이었다. 카테고리로 걸러야 정확하다. (#50)
    // ※ 화면에서만 빼는 것이고 자문 RAG에서는 계속 검색된다(논문·메모는 유용한 근거).
    var all = _kbDocsRows.filter(function(r) {
      if (r.doc_category === 'ITU-R') return false;    // ITU-R 문서 탭
      if (r.doc_category === '추가지식') return false;  // 추가 지식 입력 탭
      if (r.doc_category === '보도자료') return false;  // 정부 보도자료 탭
      if (r.doc_category === '회의록') return false;    // 국회 법안 탭 (과방위 회의록)
      if (r.doc_category === '해외동향') return false;  // 해외 주요 정책 KB 승격분 (자문 참조용, #54)
      // 날짜 파일명(240717…)도 보도자료. '과기정통부_보도자료_2024.md'처럼
      // 접두가 다른 것은 위 카테고리 조건이 잡는다.
      if (/^\d{6}/.test(r.doc_name)) return false;
      return true;
    });
    var older = all.filter(function(r) { return r.status && r.status !== 'current'; });
    var rows = _kbShowOlder ? all : all.filter(function(r) { return !r.status || r.status === 'current'; });
    _kbOlderCount = older.length;
    _kbPendingCount = older.filter(function(r) { return r.status === 'pending'; }).length;
    // 이름 검색 — 표시용 정리 이름(_kbParseName.clean)으로 매칭한다.
    // 원본 doc_name은 '_중복_' 접두·'.pdf' 확장자가 붙어 있어 그걸로 매칭하면 결과가 어긋난다. (배경역사 #41)
    var kbTerms = kbSearchTerms('kb-search');
    var groups = _KB_GROUPS.map(function(g) { return { title: g[0], re: g[1], items: [] }; });
    var etc = { title: '기타 법령·고시', items: [] };
    var matched = 0;
    rows.forEach(function(r) {
      var p = _kbParseName(r.doc_name);
      if (!kbNameMatches(p.clean, kbTerms)) return;
      matched++;
      var item = { p: p, docName: r.doc_name, chunks: r.chunks, embedded: r.embedded > 0, approved: r.approved !== false, status: r.status };
      for (var i = 0; i < groups.length; i++) {
        if (groups[i].re.test(p.clean)) { groups[i].items.push(item); return; }
      }
      etc.items.push(item);
    });
    groups.push(etc);
    var total = 0;
    var html = groups.filter(function(g) { return g.items.length > 0; }).map(function(g, gi) {
      g.items.sort(function(a, b) { return a.p.clean.localeCompare(b.p.clean, 'ko'); });
      total += g.items.length;
      var fileRows = g.items.map(function(it) {
        var badge = it.embedded
          ? ''
          : '<span class="badge" style="background:rgba(245,158,11,.12);color:#b45309" title="backfill_embeddings.py 실행 전 — 키워드 검색만 가능">임베딩 대기</span>';
        if (!it.approved && RagCore.isYakDoc && RagCore.isYakDoc(it.docName)) {
          // 사업자 이용약관(#312-보론2, (D)) — 비공개가 정상 상태다. 승인하면 검색 칸 먹기가 돌아오고 약관 구역은 비워진다(health_watchdog이 본다)
          badge += '<span class="badge" style="background:rgba(59,130,246,.12);color:#1d4ed8" title="자문엔 질문에 약관 낱말이 있을 때만 별도 구역으로 실림 — 승인하지 말 것">약관 질문에만 참조</span>';
        } else if (!it.approved) {
          badge += '<span class="badge" style="background:rgba(220,38,38,.12);color:#b91c1c" title="설정에서 승인 전 — AI 자문 미반영">승인 대기</span>';
        }
        var nameHtml = kbHighlight(it.p.clean, kbTerms);
        var dupTag = it.p.dup ? ' <span style="font-size:10px;color:var(--text-tertiary)">(중복본)</span>' : '';
        if (it.status === 'superseded') {
          dupTag += ' <span class="badge" style="background:rgba(107,114,128,.15);color:#4b5563" title="개정 전 구버전 — 자문 검색에서 제외됨">구버전</span>';
        } else if (it.status === 'pending') {
          dupTag += ' <span class="badge" style="background:rgba(59,130,246,.12);color:#1d4ed8" title="공포됐으나 시행 전 — 시행일 도래 시 자동 승격">시행예정</span>';
        }
        // 클릭 → 원문(조문 전체) 모달. doc_name은 목록 표시명이 아닌 DB 원본값을 넘겨야 조회됨.
        return '<div class="file-item" style="cursor:pointer" title="클릭하면 원문(조문)을 볼 수 있습니다" ' +
          'onclick="openKbDoc(&quot;' + escHtml(it.docName) + '&quot;)">' +
          '<div class="file-icon fi-purple"><i class="ti ti-file-text"></i></div>' +
          '<div style="flex:1;min-width:0"><div class="file-name">' + nameHtml + dupTag + '</div>' +
          '<div class="file-size">' + (it.p.info ? it.p.info + ' · ' : '') + it.chunks + '청크</div></div>' + badge +
          '<i class="ti ti-chevron-right" style="color:var(--text-tertiary);font-size:15px;flex-shrink:0"></i></div>';
      }).join('');
      return '<div class="section-title"' + (gi > 0 ? ' style="margin-top:20px"' : '') + '>' + g.title + ' (' + g.items.length + '종)</div>' +
        '<div class="card" style="cursor:default;margin-bottom:14px">' + fileRows + '</div>';
    }).join('');
    var tot = document.getElementById('kb-total');
    // 총계는 토글과 무관하게 '현행본 수'로 고정 — 토글에 따라 숫자가 출렁이면
    // 문서가 늘거나 준 것으로 오해된다. 감춤 건수는 괄호로 병기.
    if (tot) {
      var curCount = all.filter(function(r) { return !r.status || r.status === 'current'; }).length;
      tot.textContent = curCount + (_kbOlderCount ? ' (+비현행 ' + _kbOlderCount + ')' : '');
    }
    // 감춘 구버전·시행예정본을 알리고 펼칠 수 있게 한다(감췄다는 사실 자체를 숨기지 않는다)
    var note = '';
    if (_kbOlderCount) {
      var sup = _kbOlderCount - _kbPendingCount;
      note = '<div style="font-size:11.5px;color:var(--text-secondary);margin:0 0 12px;padding:8px 10px;'
        + 'background:var(--bg-secondary);border-radius:8px">'
        + (_kbShowOlder ? '구버전·시행예정본을 함께 표시하고 있습니다' :
            '현행본만 표시 중 — 구버전 ' + sup + '건, 시행예정 ' + _kbPendingCount + '건은 감춰져 있습니다')
        + ' <a href="#" onclick="_kbShowOlder=!_kbShowOlder;loadKbDocs(true);return false" '
        + 'style="color:var(--accent);font-weight:600;margin-left:6px">'
        + (_kbShowOlder ? '현행본만 보기' : '모두 보기') + '</a></div>';
    }
    kbSearchStatus('kb-search-count', 'kb-search-clear', 'kb-search', matched);
    var empty = kbTerms.length
      ? '<div style="color:var(--text-secondary);font-size:12px;padding:16px 0">‘' + escHtml(kbTerms.join(' ')) + '’와 일치하는 문서가 없습니다.</div>'
      : '<div style="color:var(--text-secondary);font-size:12px;padding:16px 0">등록된 문서가 없습니다.</div>';
    el.innerHTML = note + (html || empty);
    _kbDocsLoaded = true;
  } catch(e) {
    el.innerHTML = '<div style="color:var(--text-secondary);font-size:12px;padding:16px 0">목록 조회 실패: ' + e.message + '</div>';
  }
}

// ── 실무 안내 탭 (regulatory-kb / kb_documents) ─────────────────────────
// '국내 법령·고시'는 조문 원문(document_chunks), 이 탭은 요약·실무(kb_chunks) 레이어다.
// 자문 답변 하단 '참조 요약·실무' 배지에 뜨는 문서들이 여기에 있다. (배경역사 #41)
// 폴더명이 영문이라 한글 이름표로 옮겨 보여준다 — 운영자가 영문 계열명을 알 이유가 없다.
var _GUIDE_FAMILY_KO = {
  'radio-act': '전파법',
  'telecom-business-act': '전기통신사업법',
  'telecom-facility-standards': '방송통신설비 기술기준',
  'device-technical-standards': '단말장치 기술기준',
  'broadcasting-telecom-development-act': '방송통신발전 기본법',
  'kmcc-act': '방송미디어통신위원회법',
  'network-act': '정보통신망법',
  'privacy-act': '개인정보 보호법',
  'location-info-act': '위치정보법',
  'secret-protection-act': '통신비밀보호법',
  'information-infrastructure': '정보통신기반 보호',
  'disaster-safety': '재난 및 안전관리 기본법',
  'ict-industry-promotion-act': '정보통신산업 진흥법',
  'local-tax-act': '지방세법',
  'charge-management-act': '부담금관리 기본법',
  'national-finance-act': '국가재정법',
  'national-accounting-act': '국가회계법',
  'government-organization-act': '정부조직법'
};
var _GUIDE_SUB_KO = {
  'notices': '하위 고시·지침',
  'wireless-notices': '무선설비·무선국 고시',
  'spectrum-notices': '주파수 고시·공고',
  'conformity-assessment': '적합성평가 고시',
  'emf-notices': '전자파 고시',
  'radio-admin-notices': '전파행정 고시'
};

var _guideLoaded = false;
var _guideRows = [];          // list_kb_guide_docs 캐시 — 검색·접기 재렌더가 DB를 다시 치지 않도록
var _guideScope = 'all';      // 필터 칩: all | crms | laws
var _guideOpen = {};          // 펼친 노드 키 집합
var _guideAllOpen = false;
var _guideInit = false;       // 첫 렌더 여부 — 구획별 맨 위 묶음 자동 펼침용

// path → 계층. CRMS는 2단(분야 > 문서), 법령 요약은 3단(계열 > 하위 묶음 > 문서).
function _guideNodeOf(path) {
  var segs = String(path || '').split('/');
  if (segs[0] === 'procedures' && segs[1] === 'crms') {
    return { sec: 'crms', l1: (segs[2] || '').replace(/_/g, ' '), l1dir: '', l2: '', l2dir: '' };
  }
  if (segs[0] === 'laws') {
    var famDir = segs[1] || '';
    // laws/{계열}/{하위}/{파일}.md — 4조각이면 하위 묶음이 있고, 3조각이면 계열 본문이다
    var subDir = segs.length >= 4 ? (segs[2] || '') : '';
    return {
      sec: 'laws',
      l1: (_GUIDE_FAMILY_KO[famDir] || famDir) + ' 계열', l1dir: famDir,
      l2: subDir ? (_GUIDE_SUB_KO[subDir] || subDir) : '', l2dir: subDir
    };
  }
  return { sec: 'etc', l1: '기타', l1dir: segs[0] || '', l2: '', l2dir: '' };
}

// 목록 표시명 — CRMS 제목의 '중앙전파관리소 업무안내 — {분야} > ' 접두를 뗀다.
// 그룹 머리글이 이미 같은 말을 하므로, 붙여두면 한 줄이 전부 같은 글자로 보인다.
function _guideDisplayName(title) {
  var t = String(title || '').replace(/^중앙전파관리소 업무안내\s*[—-]\s*/, '');
  var gt = t.indexOf(' > ');
  return gt >= 0 ? t.slice(gt + 3) : t;
}

function toggleGuideNode(key) {
  if (_guideOpen[key]) delete _guideOpen[key]; else _guideOpen[key] = 1;
  renderGuideTree();
}
function setGuideScope(scope, el) {
  _guideScope = scope;
  document.querySelectorAll('.guide-chip').forEach(function(c) { c.classList.remove('active'); });
  if (el) el.classList.add('active');
  renderGuideTree();
}
function toggleGuideAll() {
  _guideAllOpen = !_guideAllOpen;
  _guideOpen = {};
  if (_guideAllOpen) {
    _guideRows.forEach(function(r) {
      var n = _guideNodeOf(r.path);
      _guideOpen[n.sec + '|' + n.l1] = 1;
      if (n.l2) _guideOpen[n.sec + '|' + n.l1 + '|' + n.l2] = 1;
    });
  }
  var ic = document.getElementById('guide-expand-icon'), lb = document.getElementById('guide-expand-label');
  if (ic) ic.className = 'ti ' + (_guideAllOpen ? 'ti-chevrons-up' : 'ti-chevrons-down');
  if (lb) lb.textContent = _guideAllOpen ? '모두 접기' : '모두 펼치기';
  renderGuideTree();
}

async function loadGuideDocs(force) {
  var el = document.getElementById('guide-groups');
  if (!el || !sb) return;
  try {
    if (!_guideLoaded || force) {
      // body_md는 203건 합계 681kB라 내려받지 않는다. RPC가 표 포함 여부·청크 수만 계산해 준다.
      var r = await sb.rpc('list_kb_guide_docs');
      if (r.error) throw r.error;
      _guideRows = r.data || [];
      _guideLoaded = true;
      _guideInit = true;   // 첫 렌더에서 각 구획 맨 위 묶음만 펼친다(renderGuideTree가 처리)
    }
    renderGuideTree();
  } catch(e) {
    el.innerHTML = '<div style="color:var(--text-secondary);font-size:12px;padding:16px 0">목록 조회 실패: '
      + escHtml(e && e.message ? e.message : String(e)) + '</div>';
  }
}

function renderGuideTree() {
  var el = document.getElementById('guide-groups');
  if (!el) return;
  var terms = kbSearchTerms('guide-search');

  // 1) 필터(칩 + 검색어) 통과한 문서만 계층 트리로 접는다
  var secs = { crms: { key: 'crms', l1s: [], map: {} }, laws: { key: 'laws', l1s: [], map: {} }, etc: { key: 'etc', l1s: [], map: {} } };
  var nCrms = 0, nLaws = 0, matched = 0;
  _guideRows.forEach(function(row) {
    var n = _guideNodeOf(row.path);
    if (n.sec === 'crms') nCrms++; else if (n.sec === 'laws') nLaws++;
    if (_guideScope !== 'all' && n.sec !== _guideScope) return;
    var name = _guideDisplayName(row.title);
    if (!kbNameMatches(name, terms)) return;
    matched++;
    var S = secs[n.sec];
    if (!S.map[n.l1]) { S.map[n.l1] = { name: n.l1, dir: n.l1dir, docs: [], l2s: [], l2map: {} }; S.l1s.push(S.map[n.l1]); }
    var G = S.map[n.l1];
    var item = { row: row, name: name };
    if (!n.l2) { G.docs.push(item); return; }
    if (!G.l2map[n.l2]) { G.l2map[n.l2] = { name: n.l2, dir: n.l2dir, docs: [] }; G.l2s.push(G.l2map[n.l2]); }
    G.l2map[n.l2].docs.push(item);
  });

  var nc = document.getElementById('guide-n-crms'), nl = document.getElementById('guide-n-laws');
  if (nc) nc.textContent = nCrms;
  if (nl) nl.textContent = nLaws;
  var tot = document.getElementById('guide-total');
  if (tot) tot.textContent = _guideRows.length;
  kbSearchStatus('guide-search-count', 'guide-search-clear', 'guide-search', matched);

  // 2) 그리기 — 검색 중에는 일치한 묶음을 자동으로 펼친다(접힌 채면 결과가 안 보인다)
  var auto = terms.length > 0;
  var html = ['crms', 'laws', 'etc'].map(function(sk) {
    var S = secs[sk];
    if (!S.l1s.length) return '';
    var head = sk === 'crms' ? '중앙전파관리소 업무안내 <em>· 2단</em>'
             : sk === 'laws' ? '법령 요약 <em>· 3단 (회색은 폴더 실제 이름)</em>'
             : '기타';
    S.l1s.sort(function(a, b) {
      var ca = _guideCount(a), cb = _guideCount(b);
      return cb !== ca ? cb - ca : a.name.localeCompare(b.name, 'ko');
    });
    // 첫 화면은 접힌 상태가 기본 — 203건이 쏟아지면 계층이 안 보인다. 다만 구획마다
    // 맨 위 묶음 하나는 펼쳐 둬야 "눌러서 펼치는 목록"임이 바로 드러난다.
    // 정렬 뒤에 정해야 화면 맨 위 묶음과 펼쳐진 묶음이 일치한다.
    if (_guideInit && S.l1s.length) _guideOpen[sk + '|' + S.l1s[0].name] = 1;
    var groups = S.l1s.map(function(g) {
      var k1 = sk + '|' + g.name;
      var open = auto || _guideOpen[k1];
      var rows = '<div class="guide-row l1" onclick="toggleGuideNode(\'' + escHtml(k1) + '\')">' +
        '<i class="ti ti-chevron-' + (open ? 'down' : 'right') + '"></i>' +
        '<span class="guide-label">' + escHtml(g.name) +
        (g.dir ? '<span class="guide-folder">' + escHtml(g.dir) + '</span>' : '') + '</span>' +
        '<span class="guide-count">' + _guideCount(g) + '</span></div>';
      if (open) {
        rows += g.docs.sort(_guideByName).map(function(it) { return _guideDocRow(it, terms, false); }).join('');
        rows += g.l2s.sort(function(a, b) { return b.docs.length - a.docs.length; }).map(function(s2) {
          var k2 = k1 + '|' + s2.name;
          var open2 = auto || _guideOpen[k2];
          var r2 = '<div class="guide-row l2" onclick="toggleGuideNode(\'' + escHtml(k2) + '\')">' +
            '<i class="ti ti-chevron-' + (open2 ? 'down' : 'right') + '"></i>' +
            '<span class="guide-label">' + escHtml(s2.name) +
            (s2.dir ? '<span class="guide-folder">' + escHtml(s2.dir) + '</span>' : '') + '</span>' +
            '<span class="guide-count">' + s2.docs.length + '</span></div>';
          if (open2) r2 += s2.docs.sort(_guideByName).map(function(it) { return _guideDocRow(it, terms, true); }).join('');
          return r2;
        }).join('');
      }
      return rows;
    }).join('');
    return '<div class="guide-sec">' + head + '</div>' +
           '<div class="card" style="cursor:default;padding:0;overflow:hidden">' + groups + '</div>';
  }).join('');

  el.innerHTML = html || '<div style="color:var(--text-secondary);font-size:12px;padding:16px 0">'
    + (terms.length ? '‘' + escHtml(terms.join(' ')) + '’와 일치하는 문서가 없습니다.' : '등록된 문서가 없습니다.') + '</div>';
  _guideInit = false;
}

function _guideByName(a, b) { return a.name.localeCompare(b.name, 'ko'); }

function _guideCount(g) {
  return g.docs.length + g.l2s.reduce(function(a, s) { return a + s.docs.length; }, 0);
}

function _guideDocRow(it, terms, deep) {
  // 청크 0 = 등재만 되고 자문 검색에는 안 잡히는 상태. 반드시 눈에 보여야 한다(무음 실패 방지).
  var badge = it.row.chunks === 0
    ? '<span class="guide-tbl" style="background:rgba(220,38,38,.12);color:#b91c1c" title="본문 청크가 없어 자문 검색에 잡히지 않습니다">청크 없음</span>'
    : (it.row.has_table ? '<span class="guide-tbl" title="수수료표·산정식 등 표가 들어 있습니다">표 포함</span>' : '');
  return '<div class="guide-row l3' + (deep ? ' deep' : '') + '" onclick="openGuideDoc(' + it.row.id + ')"' +
    ' title="' + escHtml(it.row.description || it.row.title) + '">' +
    '<span class="guide-label">' + kbHighlight(it.name, terms) + '</span>' + badge +
    '<i class="ti ti-chevron-right"></i></div>';
}

// 실무 안내 본문 열람 — 조문 모달을 함께 쓰되 조문 검색줄은 감춘다(요약본은 조문 단위가 아니다).
async function openGuideDoc(docId) {
  var modal = document.getElementById('kb-doc-modal');
  var bodyEl = document.getElementById('kb-doc-body');
  var row = document.getElementById('kb-doc-searchrow');
  if (!modal || !sb) return;
  modal.style.display = 'flex';
  if (row) row.style.display = 'none';
  _kbDocArticles = [];
  var meta = _guideRows.filter(function(r) { return r.id === docId; })[0] || {};
  document.getElementById('kb-doc-title').innerHTML = '<i class="ti ti-clipboard-text"></i> ' + escHtml(meta.title || '실무 안내');
  document.getElementById('kb-doc-meta').textContent =
    [meta.concept_type, meta.competent_authority, meta.description].filter(Boolean).join(' · ');
  bodyEl.innerHTML = '<div style="color:var(--text-tertiary);font-size:12px;padding:20px 0;text-align:center">본문을 불러오는 중...</div>';
  try {
    var r = await sb.from('kb_documents').select('body_md').eq('id', docId).limit(1);
    if (r.error) throw r.error;
    var md = (r.data && r.data[0] && r.data[0].body_md) || '';
    bodyEl.innerHTML = md
      ? renderMd(md)
      : '<div style="color:var(--text-tertiary);font-size:12px;padding:20px 0;text-align:center">본문이 비어 있습니다.</div>';
    bodyEl.scrollTop = 0;
  } catch(e) {
    bodyEl.innerHTML = '<div style="color:var(--text-tertiary);font-size:12px;padding:20px 0">본문 조회 실패: '
      + escHtml(e && e.message ? e.message : String(e)) + '</div>';
  }
}

// ── 지식베이스 법령 원문 열람 (목록 클릭 → 전체 조문 모달) ──
// 관계도의 openLawMapDoc은 '앞 6청크 미리보기'라 별도. 여기는 전체 조문 + 조문 검색.
var _kbDocArticles = [];   // [{ art, text }] — 현재 열린 문서의 조문 단위 목록

async function openKbDoc(docName) {
  var modal = document.getElementById('kb-doc-modal');
  var titleEl = document.getElementById('kb-doc-title');
  var metaEl = document.getElementById('kb-doc-meta');
  var bodyEl = document.getElementById('kb-doc-body');
  var searchEl = document.getElementById('kb-doc-search');
  if (!modal || !sb) return;
  modal.style.display = 'flex';
  if (searchEl) searchEl.value = '';
  // 실무 안내(openGuideDoc)가 감춰 놓았을 수 있으므로 조문 검색줄을 되살린다
  var searchRow = document.getElementById('kb-doc-searchrow');
  if (searchRow) searchRow.style.display = 'flex';
  var p = _kbParseName(docName);
  titleEl.innerHTML = '<i class="ti ti-file-text"></i> ' + escHtml(p.clean);
  metaEl.textContent = p.info || '';
  bodyEl.innerHTML = '<div style="color:var(--text-tertiary);font-size:12px;padding:20px 0;text-align:center">원문을 불러오는 중...</div>';
  _kbDocArticles = [];
  try {
    // 전체 청크 — PostgREST max-rows 1000 절단 대비 range 페이지네이션 (지침 가드레일)
    var rows = [], start = 0, PAGE = 1000;
    while (true) {
      var r = await sb.from('document_chunks')
        .select('content,article_no,chunk_index')
        .eq('doc_name', docName)
        .order('chunk_index', { ascending: true })
        .range(start, start + PAGE - 1);
      if (r.error) throw r.error;
      var batch = r.data || [];
      rows = rows.concat(batch);
      if (batch.length < PAGE) break;
      start += PAGE;
    }
    if (!rows.length) {
      bodyEl.innerHTML = '<div style="color:var(--text-tertiary);font-size:12px;padding:20px 0;text-align:center">원문 청크를 찾지 못했습니다.</div>';
      return;
    }
    // 같은 조문이 여러 청크로 쪼개진 경우 하나로 합침 (긴 조문 대응)
    var lawTitle = docName.split('(')[0].replace(/\.(pdf|md|txt)$/i, '').trim();
    rows.forEach(function(c) {
      var art = (c.article_no || '').trim();
      var text = lawmapCleanText(c.content, lawTitle);
      if (!text) return;
      var last = _kbDocArticles[_kbDocArticles.length - 1];
      if (last && art && last.art === art) { last.text += '\n' + text; return; }
      if (last && !art && !last.art) { last.text += '\n' + text; return; }
      _kbDocArticles.push({ art: art, text: text });
    });
    renderKbDocArticles(_kbDocArticles);
  } catch(e) {
    bodyEl.innerHTML = '<div style="color:var(--text-tertiary);font-size:12px;padding:20px 0">원문 조회 실패: ' + escHtml(e && e.message ? e.message : String(e)) + '</div>';
  }
}

function renderKbDocArticles(list) {
  var bodyEl = document.getElementById('kb-doc-body');
  var countEl = document.getElementById('kb-doc-count');
  if (countEl) countEl.textContent = list.length + ' / ' + _kbDocArticles.length + '개 조문';
  if (!list.length) {
    bodyEl.innerHTML = '<div style="color:var(--text-tertiary);font-size:12px;padding:20px 0;text-align:center">검색 결과가 없습니다.</div>';
    return;
  }
  bodyEl.innerHTML = list.map(function(a) {
    // article_no는 문서에 따라 '제38조(...)'/'38조(...)' 두 형태로 저장됨(배경역사 #28) → 표시는 '제'로 통일
    var art = a.art ? a.art.replace(/^(?!제)(?=\d)/, '제') : '';
    // 본문 첫머리가 조문 표기와 겹치면(대부분 그렇다) 헤더와 중복이므로 본문 쪽을 제거
    var text = a.text;
    if (art && text.indexOf(art) === 0) text = text.slice(art.length).replace(/^[\s:·-]+/, '');
    return '<div style="margin-bottom:16px;padding-bottom:14px;border-bottom:0.5px solid var(--border-light)">' +
      (art ? '<div style="font-size:12.5px;font-weight:600;color:var(--text-primary);margin-bottom:5px">' + escHtml(art) + '</div>' : '') +
      '<div style="white-space:pre-wrap">' + escHtml(text) + '</div></div>';
  }).join('');
  bodyEl.scrollTop = 0;
}

function filterKbDocArticles() {
  var q = (document.getElementById('kb-doc-search').value || '').trim();
  if (!q) { renderKbDocArticles(_kbDocArticles); return; }
  // '37조'로 쳐도 '제37조'가 잡히도록 조문번호 질의는 접두 '제'를 보정
  var artQ = q.replace(/^제/, '');
  var lower = q.toLowerCase();
  renderKbDocArticles(_kbDocArticles.filter(function(a) {
    var art = (a.art || '').replace(/^제/, '');
    return art.indexOf(artQ) === 0 || (a.art || '').indexOf(q) >= 0 || a.text.toLowerCase().indexOf(lower) >= 0;
  }));
}

function closeKbDoc() {
  var m = document.getElementById('kb-doc-modal');
  if (m) m.style.display = 'none';
  _kbDocArticles = [];
}

var diffState = { before: null, after: null };  // { text, name }

// ── DIFF 드롭존 UX 보강 (2026-06-12) ──
// 드롭존을 빗나가게 떨어뜨려도 브라우저가 파일을 열며 페이지를 이탈하지 않도록 전역 차단
document.addEventListener('dragover', function(e) { e.preventDefault(); });
document.addEventListener('drop', function(e) { e.preventDefault(); });
// 드롭존 진입 시 하이라이트 + 커서를 '복사'로 고정
['before', 'after'].forEach(function(t) {
  var dz = document.getElementById('drop-' + t);
  if (!dz) return;
  function clear() { dz.style.borderColor = ''; dz.style.background = ''; }
  dz.addEventListener('dragenter', function(e) {
    e.preventDefault();
    dz.style.borderColor = 'var(--accent)';
    dz.style.background = 'rgba(83,74,183,0.07)';
  });
  dz.addEventListener('dragover', function(e) {
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
  });
  dz.addEventListener('dragleave', clear);
  dz.addEventListener('drop', clear);
});

function handleDiffDrop(type, event) {
  event.preventDefault();
  var file = event.dataTransfer && event.dataTransfer.files && event.dataTransfer.files[0];
  if (!file) return;
  _loadDiffFile(type, file);
}

function handleDiffFile(type, input) {
  var file = input.files && input.files[0];
  if (!file) return;
  _loadDiffFile(type, file);
}

async function _loadDiffFile(type, file) {
  var dropEl = document.getElementById('drop-' + type);
  var origHtml = dropEl ? dropEl.innerHTML : '';
  try {
    if (dropEl) {
      dropEl.innerHTML = '<span style="display:inline-block;width:16px;height:16px;border:2px solid var(--accent);border-top-color:transparent;border-radius:50%;animation:spin .8s linear infinite"></span><div style="font-size:11px">읽는 중...</div>';
    }
    var text = await _readFileAsText(file);
    diffState[type] = { text: text, name: file.name };

    if (dropEl) {
      dropEl.classList.add('loaded');
      dropEl.innerHTML =
        '<i class="ti ti-check" style="font-size:18px;color:var(--green)"></i>' +
        '<div style="font-size:11px;font-weight:600;color:var(--green);word-break:break-all;max-width:140px">' + file.name + '</div>' +
        '<div style="font-size:10px;color:var(--text-tertiary)">' + Math.ceil(text.length / 1000) + 'KB · ' + text.split('\n').length + '줄</div>';
    }

    // 두 파일 모두 준비되면 버튼 활성화
    var btn = document.getElementById('diff-analyze-btn');
    if (btn && diffState.before && diffState.after) {
      btn.disabled = false;
      btn.style.opacity = '1';
      btn.innerHTML = '<i class="ti ti-search"></i> 변경사항 분석 시작';
    }
  } catch(e) {
    alert('파일 읽기 실패: ' + e.message);
    if (dropEl) { dropEl.classList.remove('loaded'); dropEl.innerHTML = origHtml; }
  }
}

async function _readFileAsText(file) {
  if (file.name.toLowerCase().endsWith('.pdf')) {
    try { await loadUploadLib('pdfjs'); }
    catch (e) { throw new Error('PDF 파서를 불러오지 못했습니다. 잠시 후 다시 시도하거나 .txt 파일로 변환해 업로드하세요.'); }
    var buf = await file.arrayBuffer();
    var pdf = await pdfjsLib.getDocument({ data: buf }).promise;
    var pages = [];
    for (var i = 1; i <= pdf.numPages; i++) {
      var page = await pdf.getPage(i);
      var content = await page.getTextContent();
      // hasEOL로 원본 줄바꿈 보존 — 페이지 전체가 한 줄로 뭉치면 조문 단위 DIFF가 불가능 (2026-06-12 수정)
      pages.push(content.items.map(function(item) {
        return item.str + (item.hasEOL ? '\n' : ' ');
      }).join(''));
    }
    var full = pages.join('\n');
    // 조문 헤더 앞 줄바꿈 보강 — hasEOL 정보가 없는 PDF 대비
    full = full.replace(/[ \t]+(?=제\d+조(?:의\d+)?\()/g, '\n');
    return full;
  }
  return new Promise(function(resolve, reject) {
    var reader = new FileReader();
    reader.onload  = function(e) { resolve(e.target.result); };
    reader.onerror = function()  { reject(new Error('FileReader 오류')); };
    reader.readAsText(file, 'UTF-8');
  });
}

// ── 조문 단위 DIFF 알고리즘 ──────────────────────────────
function _computeDiff(beforeText, afterText) {
  // 한국 법령 조문 단위로 분리: 제X조, 항 번호, 번호 목록
  function toChunks(text) {
    return text
      .split(/\n(?=제\d+조|제\s*\d+\s*조|[\①-⑳]|[①②③④⑤⑥⑦⑧⑨⑩]|\d+\.\s|[가-힣]\.\s)/)
      .map(function(s) { return s.trim(); })
      .filter(function(s) { return s.length > 5; });
  }
  var bChunks = toChunks(beforeText);
  var aChunks = toChunks(afterText);

  function key(s) { return s.replace(/\s+/g,' ').slice(0,60); }
  var bKeys = new Set(bChunks.map(key));
  var aKeys = new Set(aChunks.map(key));

  var removed  = bChunks.filter(function(c) { return !aKeys.has(key(c)); });
  var added    = aChunks.filter(function(c) { return !bKeys.has(key(c)); });

  // 같은 조문 번호(제n조/제n조의m)끼리 짝지어 '변경'으로 분류
  function artKey(s) {
    var m = s.match(/^제\s*(\d+)\s*조(?:\s*의\s*(\d+))?/);
    return m ? m[1] + (m[2] ? '의' + m[2] : '') : null;
  }
  var changed = [];
  var addedByArt = {};
  added.forEach(function(c) {
    var k = artKey(c);
    if (k && !addedByArt[k]) addedByArt[k] = c;
  });
  var stillRemoved = [];
  removed.forEach(function(c) {
    var k = artKey(c);
    if (k && addedByArt[k]) {
      changed.push({ art: k, before: c, after: addedByArt[k] });
      delete addedByArt[k];
    } else {
      stillRemoved.push(c);
    }
  });
  var changedAfters = new Set(changed.map(function(p){ return p.after; }));
  var stillAdded = added.filter(function(c) { return !changedAfters.has(c); });

  return { changed: changed, removed: stillRemoved, added: stillAdded };
}

// 단어 단위 LCS diff → 변경 부분 하이라이트 HTML 쌍 반환 (너무 길면 null)
function _tokenDiff(a, b) {
  function esc(t) { return t.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;'); }
  var at = a.split(/(\s+)/), bt = b.split(/(\s+)/);
  var n = at.length, m = bt.length;
  if (n * m > 250000) return null;
  var dp = new Array(n + 1);
  for (var i = n; i >= 0; i--) dp[i] = new Array(m + 1).fill(0);
  for (var i = n - 1; i >= 0; i--)
    for (var j = m - 1; j >= 0; j--)
      dp[i][j] = at[i] === bt[j] ? dp[i+1][j+1] + 1 : Math.max(dp[i+1][j], dp[i][j+1]);
  var DEL = '<mark style="background:rgba(239,68,68,.22);color:#991b1b;text-decoration:line-through;border-radius:2px">';
  var ADD = '<mark style="background:rgba(34,197,94,.22);color:#14532d;border-radius:2px">';
  var outB = '', outA = '', i = 0, j = 0;
  while (i < n && j < m) {
    if (at[i] === bt[j]) { outB += esc(at[i]); outA += esc(bt[j]); i++; j++; }
    else if (dp[i+1][j] >= dp[i][j+1]) { outB += at[i].trim() ? DEL + esc(at[i]) + '</mark>' : esc(at[i]); i++; }
    else { outA += bt[j].trim() ? ADD + esc(bt[j]) + '</mark>' : esc(bt[j]); j++; }
  }
  while (i < n) { outB += at[i].trim() ? DEL + esc(at[i]) + '</mark>' : esc(at[i]); i++; }
  while (j < m) { outA += bt[j].trim() ? ADD + esc(bt[j]) + '</mark>' : esc(bt[j]); j++; }
  return { beforeHtml: outB, afterHtml: outA };
}

function _renderDiffView(diffResult) {
  var el = document.getElementById('diff-view');
  if (!el) return;
  var changed = diffResult.changed || [];
  var removed = diffResult.removed;
  var added   = diffResult.added;

  if (changed.length === 0 && removed.length === 0 && added.length === 0) {
    el.innerHTML = '<div style="color:var(--text-secondary);font-size:12px;padding:8px">변경된 조문이 자동 감지되지 않았습니다.<br>조문 형식이 다른 경우 아래 AI 분석 결과를 참고하세요.</div>';
    return;
  }

  function esc(t) { return t.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;'); }
  var html = '';

  // 변경된 조문: 같은 조문 번호 짝 → 단어 단위 하이라이트
  changed.forEach(function(p) {
    var td = _tokenDiff(p.before.slice(0, 1500), p.after.slice(0, 1500));
    var bHtml = td ? td.beforeHtml : esc(p.before.slice(0, 400)) + (p.before.length > 400 ? '…' : '');
    var aHtml = td ? td.afterHtml  : esc(p.after.slice(0, 400))  + (p.after.length > 400 ? '…' : '');
    html += '<div style="background:rgba(245,158,11,.06);border-left:3px solid #f59e0b;padding:6px 10px;margin-bottom:4px;border-radius:0 4px 4px 0">' +
      '<div style="font-size:10px;font-weight:700;color:#d97706;margin-bottom:4px">✎ 변경 — 제' + esc(p.art) + '조</div>' +
      '<div style="font-size:11px;color:var(--text-secondary);white-space:pre-wrap;line-height:1.6;margin-bottom:6px"><span style="font-size:10px;font-weight:700;color:#ef4444">변경 전</span><br>' + bHtml + '</div>' +
      '<div style="font-size:11px;color:var(--text-primary);white-space:pre-wrap;line-height:1.6"><span style="font-size:10px;font-weight:700;color:#16a34a">변경 후</span><br>' + aHtml + '</div>' +
    '</div>';
  });

  removed.forEach(function(c) {
    html += '<div style="background:rgba(239,68,68,.07);border-left:3px solid #ef4444;padding:6px 10px;margin-bottom:4px;border-radius:0 4px 4px 0">' +
      '<div style="font-size:10px;font-weight:700;color:#ef4444;margin-bottom:2px">− 삭제 / 변경 전</div>' +
      '<div style="font-size:11px;color:#7f1d1d;white-space:pre-wrap;line-height:1.6">' + esc(c.slice(0,400)) + (c.length>400?'…':'') + '</div>' +
    '</div>';
  });

  added.forEach(function(c) {
    html += '<div style="background:rgba(34,197,94,.07);border-left:3px solid #22c55e;padding:6px 10px;margin-bottom:4px;border-radius:0 4px 4px 0">' +
      '<div style="font-size:10px;font-weight:700;color:#16a34a;margin-bottom:2px">+ 추가 / 변경 후</div>' +
      '<div style="font-size:11px;color:#14532d;white-space:pre-wrap;line-height:1.6">' + esc(c.slice(0,400)) + (c.length>400?'…':'') + '</div>' +
    '</div>';
  });

  el.innerHTML = html;
}

// ── 메인 분석 함수 ────────────────────────────────────────
async function runDiffAnalysis() {
  if (!diffState.before || !diffState.after) return;
  if (!aiReady()) { alert(aiGateMsg()); return; }

  var btn       = document.getElementById('diff-analyze-btn');
  var resultEl  = document.getElementById('diff-result');
  var aiResultEl = document.getElementById('diff-ai-result');

  if (btn) { btn.disabled = true; btn.style.opacity = '.6'; btn.innerHTML = '<span style="display:inline-block;width:14px;height:14px;border:2px solid #fff;border-top-color:transparent;border-radius:50%;animation:spin .8s linear infinite;vertical-align:middle;margin-right:6px"></span>분석 중...'; }
  if (resultEl)   resultEl.style.display = 'block';
  if (aiResultEl) aiResultEl.innerHTML = '<div style="display:flex;align-items:center;gap:8px;color:var(--text-secondary);padding:12px"><span style="display:inline-block;width:14px;height:14px;border:2px solid var(--accent);border-top-color:transparent;border-radius:50%;animation:spin .8s linear infinite"></span>AI 분석 중 (Claude Sonnet)…</div>';

  try {
    // DIFF 시각화
    var diffResult = _computeDiff(diffState.before.text, diffState.after.text);
    _renderDiffView(diffResult);

    // Claude 호출 — 자동 추출된 변경 조문 전체를 전달 (문서 전체 커버, 4000자 절단 문제 해결)
    var diffParts = [];
    (diffResult.changed || []).forEach(function(p) {
      diffParts.push('[변경 — 제' + p.art + '조]\n(변경 전)\n' + p.before + '\n(변경 후)\n' + p.after);
    });
    diffResult.removed.forEach(function(c) { diffParts.push('[삭제된 조문]\n' + c); });
    diffResult.added.forEach(function(c) { diffParts.push('[신설된 조문]\n' + c); });
    var diffText = diffParts.join('\n\n').slice(0, 24000);

    var sysMsg =
      'SK텔레콤 Comm센터 기술정책팀 전파정책 전문가 수석 위원. ' +
      '개정 전·후 법령 원문을 비교하여 SKT 사업에 미치는 영향을 구조적으로 분석한다. ' +
      '반드시 아래 XML 형식으로만 답변:\n' +
      '<summary>주요 변경사항 요약 (3~5줄, 조문 번호 포함)</summary>\n' +
      '<risks>SKT에 불리한 독소조항 (조문 번호·내용·이유 명시. 없으면 "없음")</risks>\n' +
      '<favorable>SKT에 유리한 조항 (조문 번호·내용·이유 명시. 없으면 "없음")</favorable>\n' +
      '<actions>팀 대응 액션 아이템 (각 항목을 || 로 구분)</actions>\n' +
      '<urgency>즉시대응/금주검토/중장기검토 중 하나</urgency>';

    var userMsg;
    if (diffText) {
      userMsg =
        '[파일명: ' + diffState.before.name + ' → ' + diffState.after.name + ']\n\n' +
        '아래는 두 문서 전체를 조문 단위로 비교해 자동 추출한 변경 사항이다:\n\n' + diffText;
    } else {
      // 자동 diff 미감지 시 원문 발췌 비교로 폴백
      userMsg =
        '[파일명: ' + diffState.before.name + ' → ' + diffState.after.name + ']\n\n' +
        '(조문 단위 자동 비교가 감지되지 않아 원문 발췌를 비교한다)\n\n' +
        '[개정 전]\n' + diffState.before.text.slice(0, 8000) + '\n\n' +
        '[개정 후]\n' + diffState.after.text.slice(0, 8000);
    }

    var res = await claudeFetch({
      site: 'diff_analysis',
      method: 'POST',
      // thinking:disabled — Sonnet 5 적응형 추론이 응답 첫 블록을 빈 thinking 블록으로 만들어 content[0].text가 비어 파싱 실패했음(무음 오류).
      body: JSON.stringify({ model: 'claude-sonnet-5', max_tokens: 4000, thinking: { type: 'disabled' }, system: sysMsg, messages: [{ role: 'user', content: userMsg }] })
    });
    if (!res.ok) {
      var errBody = await res.json().catch(function() { return {}; });
      throw new Error((errBody.error && errBody.error.message) || ('Claude API 오류 (HTTP ' + res.status + ')'));
    }
    var data = await res.json();
    // content[0]을 가정하지 말고 text 블록을 찾아서 사용
    var txtBlock = data.content && data.content.find(function(b) { return b.type === 'text'; });
    var txt = (txtBlock && txtBlock.text) || '';

    var summaryM   = txt.match(/<summary>([\s\S]*?)<\/summary>/);
    var risksM     = txt.match(/<risks>([\s\S]*?)<\/risks>/);
    var favorableM = txt.match(/<favorable>([\s\S]*?)<\/favorable>/);
    var actionsM   = txt.match(/<actions>([\s\S]*?)<\/actions>/);
    var urgencyM   = txt.match(/<urgency>([\s\S]*?)<\/urgency>/);

    var summary   = summaryM   ? summaryM[1].trim()   : '분석 결과를 파싱하지 못했습니다.';
    var risks     = risksM     ? risksM[1].trim()     : '없음';
    var favorable = favorableM ? favorableM[1].trim() : '없음';
    var actions   = actionsM   ? actionsM[1].trim().split('||').map(function(a){return a.trim();}).filter(Boolean) : [];
    var urgency   = urgencyM   ? urgencyM[1].trim()   : '';

    var urgencyColor = urgency === '즉시대응' ? '#ef4444' : urgency === '금주검토' ? '#f59e0b' : '#22c55e';

    var actionsHtml = actions.map(function(a, i) {
      return '<div style="display:flex;align-items:flex-start;gap:8px;padding:7px 0;border-bottom:0.5px solid var(--border-light)">' +
        '<span style="background:var(--accent);color:#fff;border-radius:50%;width:18px;height:18px;min-width:18px;display:inline-flex;align-items:center;justify-content:center;font-size:10px;font-weight:700;margin-top:1px">' + (i+1) + '</span>' +
        '<span style="font-size:12px;line-height:1.6">' + a + '</span>' +
      '</div>';
    }).join('');

    if (aiResultEl) {
      aiResultEl.innerHTML =
        // 헤더: 파일명 + 대응 긴급도
        '<div style="display:flex;align-items:center;gap:8px;margin-bottom:14px;padding-bottom:10px;border-bottom:1px solid var(--border)">' +
          '<span style="font-size:11px;background:rgba(239,68,68,.1);color:#ef4444;padding:2px 8px;border-radius:4px;white-space:nowrap">' + diffState.before.name + '</span>' +
          '<i class="ti ti-arrow-right" style="color:var(--text-tertiary);font-size:13px;flex-shrink:0"></i>' +
          '<span style="font-size:11px;background:rgba(34,197,94,.1);color:#16a34a;padding:2px 8px;border-radius:4px;white-space:nowrap">' + diffState.after.name + '</span>' +
          (urgency ? '<span style="margin-left:auto;font-size:11px;font-weight:700;color:' + urgencyColor + ';background:rgba(0,0,0,.04);padding:2px 8px;border-radius:4px;white-space:nowrap">⚡ ' + urgency + '</span>' : '') +
        '</div>' +

        // 주요 변경사항
        '<div style="margin-bottom:14px">' +
          '<div style="font-size:10px;font-weight:700;color:var(--text-secondary);text-transform:uppercase;letter-spacing:.6px;margin-bottom:7px">● 주요 변경사항</div>' +
          '<div style="font-size:12px;line-height:1.8;color:var(--text-primary)">' + summary.replace(/\n/g,'<br>') + '</div>' +
        '</div>' +

        // 독소조항 (불리)
        (risks !== '없음' && risks ?
          '<div style="margin-bottom:14px;padding:10px 14px;background:rgba(239,68,68,.06);border-radius:var(--radius-md);border-left:3px solid #ef4444">' +
            '<div style="font-size:10px;font-weight:700;color:#ef4444;margin-bottom:6px">⚠ SKT 불리 조항 · 독소조항</div>' +
            '<div style="font-size:12px;line-height:1.8;color:var(--text-primary)">' + risks.replace(/\n/g,'<br>') + '</div>' +
          '</div>' : '') +

        // 유리 조항
        (favorable !== '없음' && favorable ?
          '<div style="margin-bottom:14px;padding:10px 14px;background:rgba(34,197,94,.06);border-radius:var(--radius-md);border-left:3px solid #22c55e">' +
            '<div style="font-size:10px;font-weight:700;color:#16a34a;margin-bottom:6px">✓ SKT 유리 조항</div>' +
            '<div style="font-size:12px;line-height:1.8;color:var(--text-primary)">' + favorable.replace(/\n/g,'<br>') + '</div>' +
          '</div>' : '') +

        // 팀 액션
        (actionsHtml ?
          '<div>' +
            '<div style="font-size:10px;font-weight:700;color:var(--text-secondary);text-transform:uppercase;letter-spacing:.6px;margin-bottom:7px">● 팀 액션 아이템</div>' +
            actionsHtml +
          '</div>' : '') +

        // AI 자문 연동
        '<div style="margin-top:14px;padding-top:12px;border-top:1px solid var(--border)">' +
          '<button onclick="askQ(\'개정된 법령의 SKT 영향을 상세히 분석해줘. 법령명: ' + diffState.after.name.replace(/'/g,"\\'") + '\')" class="btn btn-primary" style="width:100%;font-size:12px;justify-content:center">' +
            '<i class="ti ti-message-2"></i> AI 자문에서 추가 질의' +
          '</button>' +
        '</div>';
    }

  } catch(e) {
    console.warn('DIFF 분석 오류:', e);
    if (aiResultEl) aiResultEl.innerHTML = '<div style="color:#ef4444;font-size:12px;padding:12px">분석 실패: ' + e.message + '</div>';
  } finally {
    if (btn) { btn.disabled = false; btn.style.opacity = '1'; btn.innerHTML = '<i class="ti ti-refresh"></i> 다시 분석'; }
  }
}

// ════════════════════════════════════════════
//  법령 DIFF — 자동 감지 개정 목록 (law_diffs, 2026-08-02)
//  수동 업로드 플로우(_computeDiff/_renderDiffView/runDiffAnalysis)와 별개 —
//  law_diffs 테이블에 쌓인 분석 결과를 읽기만 한다.
// ════════════════════════════════════════════
var _lawDiffsCache = null;
var _lawDiffsLoadPromise = null;   // go('diff')가 잡아두는 로드 Promise — 국회 법안 화면에서 DIFF 딥링크 시 await 용

// enf_date 'YYYYMMDD' → 'YYYY-MM-DD'
function _fmtEnfDate(d) {
  var s = String(d || '');
  return /^\d{8}$/.test(s) ? s.slice(0, 4) + '-' + s.slice(4, 6) + '-' + s.slice(6, 8) : s;
}

// 오늘 날짜(KST) 'YYYY-MM-DD'
function _todayKstStr() {
  return new Date(Date.now() + 9 * 3600000).toISOString().slice(0, 10);
}

// 국회 입법예고(origin='assembly' proposed)의 의견마감(enf_date) 경과 여부
function _lawDiffCommentExpired(r) {
  if (!r || r.diff_kind !== 'proposed' || r.origin !== 'assembly') return false;
  var d = _fmtEnfDate(r.enf_date);
  return /^\d{4}-\d{2}-\d{2}$/.test(d) && d < _todayKstStr();
}

// 목록 행에 붙는 한 줄 요약 — 총괄 요약(summary)의 앞 문장을 잘라 쓴다(국회 법안 목록의 요약 줄과 같은 취지).
function _lawDiffBriefLine(r) {
  var s = (r.summary || '').replace(/\s+/g, ' ').trim();
  if (!s) return '';
  s = s.replace(/^(이|이번|본)\s*(개정안|전부개정안|개정)은\s*/, '');   // 매 항목 반복되는 상투어 제거
  if (s.length > 120) {
    var cut = s.slice(0, 120);
    var p = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('며 '), cut.lastIndexOf(', '));
    s = (p > 60 ? cut.slice(0, p + 1) : cut) + '…';
  }
  return '<div style="margin-top:6px;font-size:11px;line-height:1.5;color:var(--text-secondary)">' +
         '<span style="background:#ede9fe;color:#5b21b6;padding:1px 5px;border-radius:4px;font-size:10px;font-weight:600;margin-right:5px">요약</span>' +
         escHtml(s) + '</div>';
}

function _lawDiffKindBadge(kind, origin) {
  if (kind === 'proposed') {
    if (origin === 'assembly')
      return '<span style="font-size:10px;background:rgba(239,68,68,.12);color:#dc2626;padding:1px 7px;border-radius:4px;white-space:nowrap;font-weight:700">의견제출 가능 · 국회</span>';
    return '<span style="font-size:10px;background:rgba(239,68,68,.12);color:#dc2626;padding:1px 7px;border-radius:4px;white-space:nowrap;font-weight:700">입법예고 · 의견제출 가능</span>';
  }
  // 'replaced'(2026-09-01) = 개정 감지분 자동 교체. 이미 KB의 현행 조문이 바뀐 뒤라
  // 사후 확인용이며, 'promoted'(예정본이 시행됨)와 구분해 보여준다.
  if (kind === 'replaced')
    return '<span style="font-size:10px;background:rgba(245,158,11,.15);color:#b45309;padding:1px 7px;border-radius:4px;white-space:nowrap">현행화 교체</span>';
  return kind === 'promoted'
    ? '<span style="font-size:10px;background:rgba(34,197,94,.12);color:#16a34a;padding:1px 7px;border-radius:4px;white-space:nowrap">개정 시행</span>'
    : '<span style="font-size:10px;background:rgba(59,130,246,.12);color:#2563eb;padding:1px 7px;border-radius:4px;white-space:nowrap">시행예정 개정</span>';
}

// proposed는 enf_date에 의견마감일이 들어온다 — 라벨 구분
function _lawDiffDateLabel(kind) { return kind === 'proposed' ? '의견마감' : '시행일'; }

async function loadLawDiffs(force) {
  var listEl = document.getElementById('diff-auto-list');
  if (!listEl || !sb) return;
  var detailEl = document.getElementById('diff-auto-detail');
  if (detailEl) detailEl.style.display = 'none';
  listEl.style.display = '';

  if (!_lawDiffsCache || force) {
    listEl.innerHTML = '<div style="color:var(--text-secondary);padding:20px;text-align:center;font-size:12px">로딩 중...</div>';
    try {
      var resp = await sb.from('law_diffs')
        .select('law_name, law_no, enf_date, diff_kind, origin, new_doc, summary, impact, urgency, articles, stats, analyzed_at')
        .order('analyzed_at', { ascending: false })
        .limit(50);
      if (resp.error) throw resp.error;
      _lawDiffsCache = resp.data || [];
    } catch (e) {
      listEl.innerHTML = '<div style="color:#f66;padding:20px;text-align:center;font-size:12px">불러오기 실패: ' + escHtml((e && e.message) || String(e)) + '</div>';
      return;
    }
  }

  var rows = _lawDiffsCache;
  if (rows.length === 0) {
    listEl.innerHTML = '<div style="color:var(--text-secondary);padding:20px;text-align:center;font-size:12px">아직 감지된 개정이 없습니다</div>';
    return;
  }

  // 관련도 우선 정렬 (운영자 지시 2026-08-02): ①직접(전파법·전기통신사업법·방발법 계열 —
  // 법령명 포함 매칭이라 시행령·시행규칙·고시도 같은 단계) ②통신 관련 ③기타. 단계 내 최신순.
  var DIFF_TIER1 = ['전파법', '전기통신사업법', '방송통신발전'];
  var DIFF_TIER2 = ['정보통신망', '방송법', '위치정보', '단말기', '정보통신 진흥', '지능정보'];
  function _lawDiffTier(name) {
    name = name || '';
    for (var a = 0; a < DIFF_TIER1.length; a++) if (name.indexOf(DIFF_TIER1[a]) !== -1) return 1;
    for (var b = 0; b < DIFF_TIER2.length; b++) if (name.indexOf(DIFF_TIER2[b]) !== -1) return 2;
    return 3;
  }
  // 단계 우선 정렬 (운영자 지시): 입법예고(의견제출로 개입 가능 — 유일한 대응 구간) →
  // 시행예정(공포됨·준비) → 시행 완료(확정·후속만). 그 안에서 관련도 → 최신순.
  // replaced(현행화 교체)는 이미 반영된 변경이라 promoted 다음 — 의견제출 가능분이 항상 위
  var KIND_ORDER = { proposed: 0, pending: 1, promoted: 2, replaced: 3 };
  rows = rows.slice().sort(function(x, y) {
    var k = (KIND_ORDER[x.diff_kind] !== undefined ? KIND_ORDER[x.diff_kind] : 9)
          - (KIND_ORDER[y.diff_kind] !== undefined ? KIND_ORDER[y.diff_kind] : 9);
    if (k !== 0) return k;
    // proposed 그룹 내: 국회(origin='assembly') 행 중 의견마감 경과분은 하위로
    var e = (_lawDiffCommentExpired(x) ? 1 : 0) - (_lawDiffCommentExpired(y) ? 1 : 0);
    if (e !== 0) return e;
    var t = _lawDiffTier(x.law_name) - _lawDiffTier(y.law_name);
    if (t !== 0) return t;
    return (y.analyzed_at || '').localeCompare(x.analyzed_at || '');
  });
  _lawDiffsCache = rows;   // openLawDiff(idx)가 정렬된 순서 기준으로 조회하도록 캐시 갱신

  var URG_COLOR = { high: '#ef4444', medium: '#f59e0b', low: '#9ca3af' };
  listEl.innerHTML = rows.map(function(r, i) {
    var st = r.stats || {};
    var urgDot = '<span style="display:inline-block;width:8px;height:8px;border-radius:50%;background:'
      + (URG_COLOR[r.urgency] || URG_COLOR.low) + ';flex-shrink:0" title="긴급도: ' + escHtml(r.urgency || 'low') + '"></span>';
    return '<div class="card" style="cursor:pointer;padding:12px 14px;margin-bottom:8px" onclick="openLawDiff(' + i + ')">' +
      '<div style="display:flex;align-items:center;gap:8px;margin-bottom:4px">' +
        urgDot +
        '<span style="flex:1;font-size:12px;font-weight:600;color:var(--text-primary);line-height:1.4">' + escHtml(r.law_name || '') + '</span>' +
        _lawDiffKindBadge(r.diff_kind, r.origin) +
      '</div>' +
      '<div style="display:flex;gap:10px;flex-wrap:wrap;font-size:10px;color:var(--text-muted)">' +
        '<span>변경 ' + (st.modified || 0) + ' · 신설 ' + (st.added || 0) + ' · 삭제 ' + (st.deleted || 0) + '</span>' +
        (r.enf_date ? '<span>' + _lawDiffDateLabel(r.diff_kind) + ' ' + escHtml(_fmtEnfDate(r.enf_date)) + '</span>' : '') +
      '</div>' +
      _lawDiffBriefLine(r) +
    '</div>';
  }).join('');
}

function closeLawDiff() {
  var detailEl = document.getElementById('diff-auto-detail');
  var listEl = document.getElementById('diff-auto-list');
  if (detailEl) detailEl.style.display = 'none';
  if (listEl) listEl.style.display = '';
}

// 조문 변경유형 색 — 기존 _renderDiffView 색 규약(modified 주황/added 초록/deleted 빨강)
var _DIFF_CHANGE_META = {
  modified: { label: '변경', color: '#d97706', bg: 'rgba(245,158,11,.1)' },
  added:    { label: '신설', color: '#16a34a', bg: 'rgba(34,197,94,.1)' },
  deleted:  { label: '삭제', color: '#ef4444', bg: 'rgba(239,68,68,.1)' }
};

function openLawDiff(idx) {
  var row = _lawDiffsCache && _lawDiffsCache[idx];
  var detailEl = document.getElementById('diff-auto-detail');
  var listEl = document.getElementById('diff-auto-list');
  if (!row || !detailEl) return;
  if (listEl) listEl.style.display = 'none';

  var html =
    '<div style="display:flex;align-items:center;gap:8px;margin-bottom:12px;flex-wrap:wrap">' +
      '<button class="btn" style="font-size:11px;padding:3px 10px" onclick="closeLawDiff()"><i class="ti ti-arrow-left"></i> 목록으로</button>' +
      '<span style="font-size:13px;font-weight:600;color:var(--text-primary)">' + escHtml(row.law_name || '') + '</span>' +
      (row.law_no ? '<span style="font-size:11px;color:var(--text-muted)">' + escHtml(row.law_no) + '</span>' : '') +
    '</div>';

  // ① 총괄 카드 — 기존 diff-ai-result 카드 스타일 재사용
  html += '<div class="card" style="cursor:default;padding:16px;margin-bottom:12px">' +
    '<div style="display:flex;align-items:center;gap:8px;margin-bottom:14px;padding-bottom:10px;border-bottom:1px solid var(--border)">' +
      _lawDiffKindBadge(row.diff_kind, row.origin) +
      (row.enf_date ? '<span style="font-size:11px;color:var(--text-secondary)">' + _lawDiffDateLabel(row.diff_kind) + ' ' + escHtml(_fmtEnfDate(row.enf_date)) + '</span>' : '') +
      (row.analyzed_at ? '<span style="margin-left:auto;font-size:10px;color:var(--text-muted)">분석 ' + escHtml(String(row.analyzed_at).slice(0, 10)) + '</span>' : '') +
    '</div>' +
    (row.diff_kind === 'proposed'
      ? '<div style="font-size:11px;color:#dc2626;background:rgba(239,68,68,.07);border-radius:6px;padding:8px 10px;margin-bottom:12px">확정 전 개정<b>안</b> 기준입니다 — 의견제출로 대응 가능한 단계이며, 공포되면 확정본 DIFF로 자동 대체됩니다.</div>'
      : '') +
    '<div style="margin-bottom:14px">' +
      '<div style="font-size:10px;font-weight:700;color:var(--text-secondary);text-transform:uppercase;letter-spacing:.6px;margin-bottom:7px">● 총괄 요약</div>' +
      '<div style="font-size:12px;line-height:1.8;color:var(--text-primary)">' + escHtml(row.summary || '—').replace(/\n/g, '<br>') + '</div>' +
    '</div>' +
    '<div>' +
      '<div style="font-size:10px;font-weight:700;color:var(--text-secondary);text-transform:uppercase;letter-spacing:.6px;margin-bottom:7px">● SKT 영향</div>' +
      '<div style="font-size:12px;line-height:1.8;color:var(--text-primary)">' + escHtml(row.impact || '—').replace(/\n/g, '<br>') + '</div>' +
    '</div>' +
  '</div>';

  // ② 조문 표
  var arts = Array.isArray(row.articles) ? row.articles : [];
  if (arts.length === 0) {
    html += '<div style="color:var(--text-secondary);font-size:12px;padding:14px;background:var(--bg-secondary);border-radius:var(--radius-md)">전부개정 — 조문 표 생략</div>';
  } else {
    var cellStyle = 'font-size:11px;line-height:1.6;vertical-align:top;padding:8px;border-bottom:0.5px solid var(--border-light)';
    var bodyRows = arts.map(function(a) {
      var meta = _DIFF_CHANGE_META[a.change] || { label: a.change || '—', color: 'var(--text-muted)', bg: 'transparent' };
      var bHtml, aHtml;
      // modified는 기존 _tokenDiff 재사용 — <mark> 하이라이트 (null이면 plain, _tokenDiff는 내부 esc)
      if (a.change === 'modified' && a.before && a.after) {
        var td = _tokenDiff(String(a.before).slice(0, 1500), String(a.after).slice(0, 1500));
        if (td) { bHtml = td.beforeHtml; aHtml = td.afterHtml; }
      }
      if (bHtml === undefined) bHtml = escHtml(a.before || '');
      if (aHtml === undefined) aHtml = escHtml(a.after || '');
      return '<tr>' +
        '<td style="' + cellStyle + ';white-space:nowrap;font-weight:600">' + escHtml(a.article_no || '') + '</td>' +
        '<td style="' + cellStyle + ';white-space:nowrap"><span style="font-size:10px;font-weight:700;color:' + meta.color + ';background:' + meta.bg + ';padding:1px 7px;border-radius:4px">' + escHtml(meta.label) + '</span></td>' +
        '<td style="' + cellStyle + ';min-width:220px"><div style="max-height:180px;overflow-y:auto;white-space:pre-wrap">' + bHtml + '</div></td>' +
        '<td style="' + cellStyle + ';min-width:220px"><div style="max-height:180px;overflow-y:auto;white-space:pre-wrap">' + aHtml + '</div></td>' +
        '<td style="' + cellStyle + ';min-width:160px">' + escHtml(a.impact || '') + '</td>' +
      '</tr>';
    }).join('');
    var headCells = ['조문', '변경', '개정 전', '개정 후', '영향'].map(function(h) {
      return '<th style="font-size:10px;font-weight:700;color:var(--text-secondary);text-align:left;padding:8px;border-bottom:1px solid var(--border);white-space:nowrap">' + h + '</th>';
    }).join('');
    html += '<div style="font-size:11px;font-weight:700;color:var(--text-secondary);margin-bottom:8px">● 조문별 변경사항</div>' +
      '<div style="overflow-x:auto;background:var(--bg-secondary);border-radius:var(--radius-md)">' +
        '<table style="width:100%;border-collapse:collapse;min-width:760px">' +
          '<thead><tr>' + headCells + '</tr></thead>' +
          '<tbody>' + bodyRows + '</tbody>' +
        '</table>' +
      '</div>';
  }

  detailEl.innerHTML = html;
  detailEl.style.display = '';
}

// ════════════════════════════════════════════
//  Daily Briefing — Supabase daily_briefings 표시
// ════════════════════════════════════════════


// 비뉴스 섹션(주목 포인트·기술 용어 등) bullet 항목 렌더링
// 마크다운 굵게(**...**) → <strong> (esc 이후 적용 — 우리가 넣는 안전한 태그)
function mdBold(s) { return (s || '').replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>'); }

function renderPlainBulletItem(block) {
  var lines = block.split('\n');
  var out = '';
  var used = {};
  for (var i = 0; i < lines.length; i++) {
    if (used[i]) continue;
    var l = lines[i];
    if (/^• /.test(l)) {
      // 뒤따르는 3줄 안에서 링크를 찾아 제목에 건다(#161-보론18).
      // 다음 항목(•)을 만나면 멈춘다 — 남의 링크를 가져다 쓰지 않도록.
      var u = '';
      for (var k = i + 1; k < Math.min(i + 4, lines.length); k++) {
        if (/^• /.test(lines[k])) break;
        var lm = lines[k].match(/^\s*🔗\s*(\S+)\s*$/);
        if (lm) { u = lm[1]; used[k] = 1; break; }
      }
      // [ID:기사id]는 역저장용 꼬리표 — [그 외 오늘의 움직임]도 이 함수로 그려지므로 여기서도 지운다
      // (뉴스 칸 renderBriefingNewsItem·발송본과 같은 규칙. 빠져 있어 링크 글자에 uuid가 붙어 보였다)
      var body = mdBold(l.replace(/^• /, '').replace(/\s*\[ID:[^\]]+\]/g, ''));
      if (u) body = '<a href="' + u + '" target="_blank" rel="noopener" class="brief-link">' + body + '</a>';
      out += '<div style="font-size:13px;line-height:1.8;padding-left:2px">• ' + body + '</div>';
    } else if (/^\s*⚠️\s*SKT 영향 분석/.test(l)) {
      // 그 외 칸에 실린 긴급 기사에도 영향 분석이 붙는다(add_urgent_analyses) — 본문 글씨로 두면 항목 사이에 큰 문단이 끼어든다
      var an = l.replace(/^\s*⚠️\s*SKT 영향 분석[::]\s*/, '').trim();
      out += '<div style="margin:4px 0 2px 16px;padding:8px 10px;background:rgba(239,68,68,0.06);border-radius:8px;border:1px solid rgba(239,68,68,0.2);font-size:12px;color:var(--text-primary);line-height:1.7"><span style="font-weight:700">⚠️ SKT 영향 분석</span> ' + mdBold(an) + '</div>';
    } else if (/^  → /.test(l)) {
      out += '<div style="font-size:12px;color:var(--text-secondary);padding-left:16px;line-height:1.6">→ ' + mdBold(l.replace(/^  → /, '')) + '</div>';
    } else if (/^  🔗 /.test(l)) {
      // 짝 못 찾은 고아 링크만 링크 줄로 남긴다
      var url = l.replace(/^  🔗 /, '').trim();
      out += '<div style="padding-left:16px;font-size:12px;margin-top:2px"><a href="' + url + '" target="_blank" style="color:var(--accent);text-decoration:none">🔗 원문 보기</a></div>';
    } else if (l.trim()) {
      out += '<div style="font-size:13px;line-height:1.8">' + mdBold(l) + '</div>';
    }
  }
  return '<div style="margin-bottom:6px">' + out + '</div>';
}

// 브리핑 콘텐츠 파싱 — 섹션 순서 보존, 뉴스 섹션만 긴급도 분류
// ※ 분류는 원본(raw) 텍스트로, HTML 출력은 이스케이프 적용
function parseBriefingContent(rawContent, briefingIdx) {
  function esc(s) { return (s||'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;'); }

  var rawLines = (rawContent || '').split('\n');
  var output = [];
  var rawItemLines = [];   // 원본 텍스트 줄 (분류용)
  var itemIdx = 0;
  var urgentCount = 0;
  var urgentItems = [];    // [{elemId, title}] — 분석 트리거에 사용
  var currentSection = 'news';

  function flushItem() {
    if (rawItemLines.length === 0) return;
    var rawBlock = rawItemLines.join('\n');
    if (currentSection === 'news') {
      // 긴급 여부는 브리핑 원문의 🔴(크롤러 긴급도 기반)로만 판정 — 이메일과 항상 일치
      var importance = rawBlock.indexOf('🔴') !== -1 ? '긴급' : '참고';
      var hasStoredAnalysis = rawBlock.indexOf('SKT 영향 분석') !== -1;
      // 렌더링은 이스케이프된 텍스트 기준
      var escBlock = rawItemLines.map(function(l){ return esc(l); }).join('\n');
      output.push(renderBriefingNewsItem(escBlock, importance, briefingIdx, itemIdx));
      if (importance === '긴급') {
        urgentCount++;
        // 저장된 분석이 있으면 즉석 생성 불필요 (구버전 브리핑만 폴백)
        if (!hasStoredAnalysis) {
          var titleRaw = '';
          for (var i = 0; i < rawItemLines.length; i++) {
            if (/^• /.test(rawItemLines[i])) { titleRaw = rawItemLines[i].replace(/^• /, ''); break; }
          }
          urgentItems.push({ elemId: 'bi-' + briefingIdx + '-' + itemIdx, title: titleRaw });
        }
      }
    } else {
      var escBlock = rawItemLines.map(function(l){ return esc(l); }).join('\n');
      output.push(renderPlainBulletItem(escBlock));
    }
    itemIdx++;
    rawItemLines = [];
  }

  for (var li = 0; li < rawLines.length; li++) {
    var line = rawLines[li].replace(/^\s*#{1,6}\s+/, '');  // 마크다운 헤더 기호(#, ##) 제거
    var trimmed = line.trim();

    // 섹션 헤더 [주요 뉴스], [주목 포인트], [기술 용어] 등
    if (/^\[.+\]$/.test(trimmed)) {
      flushItem();
      currentSection = /뉴스|news/i.test(trimmed) ? 'news' : 'other';
      output.push('<div style="font-weight:600;font-size:12px;color:var(--text-secondary);margin:14px 0 8px;letter-spacing:0.04em">' + mdBold(esc(trimmed)) + '</div>');
      continue;
    }
    // 제목 헤더 (📡)
    if (/^📡/.test(line)) {
      flushItem();
      output.push('<div style="font-size:15px;font-weight:700;color:var(--accent);margin:22px 0 12px;padding-top:14px;border-top:1px solid var(--border, #e5e7eb)">' + esc(line) + '</div>');
      continue;
    }
    // bullet 항목 시작
    if (/^• /.test(line)) {
      flushItem();
      rawItemLines.push(line);
      continue;
    }
    // 들여쓰기 줄 — 현재 항목에 추가
    if (/^  /.test(line) && rawItemLines.length > 0) {
      rawItemLines.push(line);
      continue;
    }
    // 빈 줄 — 항목 종료
    if (trimmed === '' && rawItemLines.length > 0) {
      flushItem();
      output.push('<div style="height:4px"></div>');
      continue;
    }
    // 일반 텍스트 / 느슨한 줄 (입법예고 📢·🔴·→·🔗 블록 포함)
    if (rawItemLines.length > 0) {
      rawItemLines.push(line);
    } else if (!trimmed) {
      output.push('<div style="height:4px"></div>');
    } else if (/^🔗\s*\S/.test(trimmed)) {
      var looseUrl = trimmed.replace(/^🔗\s*/, '').trim();
      output.push('<div style="padding-left:18px;font-size:12px;margin-top:2px"><a href="' + esc(looseUrl) + '" target="_blank" rel="noopener" style="color:var(--accent);text-decoration:none">🔗 원문 보기</a></div>');
    } else if (/^→\s/.test(trimmed)) {
      output.push('<div style="font-size:12px;color:var(--text-secondary);padding-left:18px;line-height:1.6;margin-top:2px">' + mdBold(esc(trimmed)) + '</div>');
    } else if (/^📢/.test(trimmed)) {
      output.push('<div style="font-weight:700;font-size:13px;color:var(--accent);margin:14px 0 6px">' + mdBold(esc(trimmed)) + '</div>');
    } else if (/^🔴/.test(trimmed)) {
      output.push('<div style="font-weight:600;font-size:13px;line-height:1.6;margin-top:2px">' + mdBold(esc(trimmed)) + '</div>');
    } else {
      output.push('<div style="font-size:13px;line-height:1.8">' + mdBold(esc(line)) + '</div>');
    }
  }
  flushItem();

  return { html: output.join(''), urgentCount: urgentCount, urgentItems: urgentItems };
}

// 뉴스 항목 1건 HTML 렌더링
function renderBriefingNewsItem(block, importance, briefingIdx, itemIdx) {
  var lines = block.split('\n');
  var titleLine = '';
  var summaryLines = [];
  var linkUrl = '';
  var storedAnalysis = '';

  for (var i = 0; i < lines.length; i++) {
    var l = lines[i];
    if (/^• /.test(l)) {
      titleLine = l.replace(/^• /, '').replace(/\s*\[ID:[^\]]+\]/g, '').replace(/🔴\s*/g, '');
    } else if (/^  🔗 /.test(l)) {
      linkUrl = l.replace(/^  🔗 /, '').trim();
    } else if (/^  → /.test(l)) {
      summaryLines.push(l.replace(/^  → /, '').trim());
    } else if (l.indexOf('SKT 영향 분석') !== -1) {
      storedAnalysis = l.replace(/^\s*⚠️\s*SKT 영향 분석[::]\s*/, '').trim();
    }
  }

  // 제목에 원문 링크를 건다(#161-보론18) — 텔레그램·이메일과 같은 규칙이다.
  // 링크가 없으면 종전대로 글씨만 남긴다.
  var titleInner = linkUrl
    ? '<a href="' + linkUrl + '" target="_blank" rel="noopener" class="brief-link">' + mdBold(titleLine) + '</a>'
    : mdBold(titleLine);
  var titleHtml = '<span data-news-title="1" style="font-weight:500;font-size:13px;line-height:1.6">' + titleInner + '</span>';
  var summaryHtml = summaryLines.map(function(s) {
    return '<div style="font-size:12px;color:var(--text-secondary);padding-left:4px;margin-top:3px;line-height:1.6">→ ' + mdBold(s) + '</div>';
  }).join('');
  // 제목이 링크가 됐으므로 '원문 보기' 줄은 두지 않는다(#161-보론18)
  var linkHtml = '';

  var analysisId = 'bi-' + briefingIdx + '-' + itemIdx;

  if (importance === '긴급') {
    var rule = IMPORTANCE_RULES['긴급'];
    return '<div style="border:2px solid ' + rule.color + ';border-radius:10px;padding:12px 14px;margin-bottom:10px;background:' + rule.bg + '">'
      + '<div style="display:flex;align-items:center;gap:8px;margin-bottom:8px">'
      +   '<span style="background:' + rule.color + ';color:#fff;font-size:10px;font-weight:700;padding:2px 9px;border-radius:5px;flex-shrink:0">중요</span>'
      + '</div>'
      + '<div style="margin-bottom:6px">' + titleHtml + '</div>'
      + summaryHtml
      + linkHtml
      // data-needs-analysis는 **저장된 분석이 없는 항목에만** 붙는다 — 즉석 AI 분석의 유일한 트리거 (#118).
      // 저장 분석이 있는 항목까지 다시 돌리면 방문할 때마다 Haiku 호출이 반복된다.
      + '<div id="' + analysisId + '" data-briefing-analysis="1"' + (storedAnalysis ? '' : ' data-needs-analysis="1"') + ' style="margin-top:10px;padding:10px 12px;background:rgba(239,68,68,0.06);border-radius:8px;border:1px solid rgba(239,68,68,0.2)">'
      +   (storedAnalysis
          ? '<div style="font-size:12px;color:var(--text-primary);line-height:1.7"><span style="font-weight:700">⚠️ SKT 영향 분석</span> ' + mdBold(storedAnalysis) + '</div>'
          : '<div style="display:flex;align-items:center;gap:7px;font-size:12px;color:var(--text-secondary)">'
            + '<span style="display:inline-block;width:12px;height:12px;border:2px solid var(--accent);border-top-color:transparent;border-radius:50%;animation:spin 0.8s linear infinite"></span>'
            + 'AI 영향도 분석 중...'
            + '</div>')
      + '</div>'
      + '</div>';
  }

  // 보통·참고 — 별도 표시 없이 일반 텍스트.
  // 단, 저장된 영향 분석은 🔴가 없어도 그린다. 분석은 코드가 DB 긴급도로 붙이고(add_urgent_analyses)
  // 🔴는 모델이 입력에서 옮겨 적는 것이라 둘이 따로 논다 — 9/16부터 모델이 🔴를 자주 빠뜨려
  // (9/24부터 매일 0개) 저장 분석 107개 중 83개가 이 분기에서 버려졌다(10/7: 5개 → 화면 0개).
  // 「중요」 칸과 즉석 분석(data-needs-analysis)은 그대로 🔴 기준이다 — 여기는 AI를 부르지 않는다.
  var plainAnalysisHtml = storedAnalysis
    ? '<div style="margin-top:6px;padding:8px 10px;background:rgba(239,68,68,0.06);border-radius:8px;border:1px solid rgba(239,68,68,0.2);font-size:12px;color:var(--text-primary);line-height:1.7"><span style="font-weight:700">⚠️ SKT 영향 분석</span> ' + mdBold(storedAnalysis) + '</div>'
    : '';
  return '<div style="padding:6px 0;margin-bottom:6px">'
    + '<div style="margin-bottom:4px">' + titleHtml + '</div>'
    + summaryHtml
    + linkHtml
    + plainAnalysisHtml
    + '</div>';
}

// 긴급 항목 AI 영향도 분석 — DOM 요소를 직접 참조로 받음 (ID 탐색 없음)
async function analyzeBriefingItemEl(el, titleText) {
  if (!el) return;
  if (!aiReady()) {
    el.innerHTML = '<span style="font-size:11px;color:var(--text-secondary)">' + chEsc(aiGateMsg()) + '</span>';
    return;
  }
  try {
    var sysMsg = SKT_IMPACT_SYSTEM_PROMPT;

    // 뉴스 캐시에서 제목 일치 기사를 찾아 본문 보강
    var cached = (typeof newsDataCache !== 'undefined') && newsDataCache.find(function(x) {
      return x.title && titleText && x.title.replace(/\s+/g,'').includes(titleText.replace(/\s+/g,'').slice(0,20));
    });
    // 캐시는 content 없이 로드되므로(#61) 필요 시 해당 1건만 온디맨드 조회
    if (cached && cached.content === undefined && sb) {
      try {
        var cr0 = await sb.from('news_feed').select('content').eq('id', cached.id).maybeSingle();
        cached.content = (cr0 && cr0.data && cr0.data.content) || '';
      } catch(e0) { cached.content = ''; }
    }
    var bodySnippet = cached ? (cached.body || cached.content || '').replace(/\s+/g,' ').trim().slice(0, 2000) : '';
    var userContent = '제목: ' + titleText +
      (cached ? '\n출처: ' + (cached.source||'') + '\n날짜: ' + (cached.published_at||'').slice(0,10) : '') +
      (bodySnippet ? '\n\n본문:\n' + bodySnippet : '');

    var res = await claudeFetch({
      site: 'briefing_item',
      method: 'POST',
      // Haiku 5.5(2026-10-17, 모델 전환 판정 §6 #20): 추론 끔, 상한 800 → 1000, 글은 type으로 읽는다
      body: JSON.stringify({
        model: 'claude-haiku-5-5', max_tokens: 1000, thinking: { type: 'disabled' },
        system: sysMsg,
        messages: [{ role: 'user', content: userContent }]
      })
    });
    if (!res.ok) throw new Error('API ' + res.status);
    var json = await res.json();
    var txt = (json.content || []).filter(function(b) { return b.type === 'text'; })
      .map(function(b) { return b.text || ''; }).join('');
    var impactMatch = txt.match(/<impact>([\s\S]*?)<\/impact>/);
    var priorityMatch = txt.match(/<priority>([\s\S]*?)<\/priority>/);
    var impactText = impactMatch ? impactMatch[1].trim() : '';
    var priorityText = priorityMatch ? priorityMatch[1].trim() : '';
    var priorityColor = { '즉시대응': '#ef4444', '금주검토': '#f59e0b', '동향파악': '#22c55e' };
    var pColor = priorityColor[priorityText] || '#64748b';
    el.innerHTML = ''
      + (priorityText ? '<span style="font-size:10px;font-weight:700;color:#fff;background:' + pColor + ';padding:2px 8px;border-radius:4px;margin-bottom:7px;display:inline-block">' + priorityText + '</span>' : '')
      + (impactText ? '<div style="font-size:12px;color:var(--text-primary);line-height:1.7;margin-top:4px">' + impactText + '</div>' : '<div style="font-size:12px;color:var(--text-secondary)">분석 결과 없음</div>');
  } catch(e) {
    el.innerHTML = '<span style="font-size:11px;color:var(--text-secondary)">분석 실패: ' + e.message + '</span>';
  }
}

// 하위 호환용 (ID 기반) — 기존 호출부에서 사용
async function analyzeBriefingItem(elemId, titleText) {
  var el = document.getElementById(elemId);
  if (!el) { console.warn('[analyzeBriefingItem] elem not found:', elemId); return; }
  return analyzeBriefingItemEl(el, titleText);
}

async function loadBriefing() {
  const listEl = document.getElementById('briefing-list');
  if (!listEl) return;
  if (!sb) {
    listEl.innerHTML = '<div style="color:var(--text-secondary);padding:20px;text-align:center">Supabase 연결이 필요합니다.</div>';
    return;
  }
  listEl.innerHTML = '<div style="color:var(--text-secondary);padding:20px;text-align:center">불러오는 중...</div>';
  try {
    // 브리핑은 DB에서 삭제하지 않고 전량 보관 — 목록도 제한 없이 표시 (하루 1건이라 서버 상한 1000행 = 약 2.7년치)
    const { data, error } = await sb
      .from('daily_briefings')
      .select('*')
      .order('briefing_date', { ascending: false });
    if (error) throw error;
    if (!data || data.length === 0) {
      listEl.innerHTML = '<div style="color:var(--text-secondary);padding:40px;text-align:center">아직 브리핑이 없습니다.<br>매일 06:00에 자동으로 생성됩니다.</div>';
      return;
    }
    // 먼저 전체 파싱 결과를 수집 (elemId 보장)
    var allParsed = data.map(function(b, idx) {
      return parseBriefingContent(b.content, idx);
    });

    listEl.innerHTML = data.map(function(b, idx) {
      const d = new Date(b.briefing_date).toLocaleDateString('ko-KR', {year:'numeric', month:'2-digit', day:'2-digit'});
      const isToday = b.briefing_date === new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0,10);
      const parsed = allParsed[idx];
      const contentHtml = parsed.html;
      const urgentCount = parsed.urgentCount;
      const badgeHtml = isToday ? '<span style="background:var(--accent);color:#fff;font-size:10px;padding:2px 7px;border-radius:10px;margin-left:8px">오늘</span>' : '';
      const urgentBadge = urgentCount > 0
        ? '<span style="background:#ef4444;color:#fff;font-size:10px;font-weight:700;padding:2px 7px;border-radius:10px;margin-left:6px">중요 ' + urgentCount + '건</span>'
        : '';
      const metaHtml = (b.news_count || b.terms_count)
        ? '<span style="color:var(--text-secondary);font-size:11px">뉴스 ' + (b.news_count||0) + '건 · 용어 ' + (b.terms_count||0) + '건</span>'
        : '';
      return '<div class="card" style="margin-bottom:12px;cursor:default">'
        + '<div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:10px;cursor:pointer" onclick="toggleBriefing(\'bf-' + idx + '\')">'
        +   '<div style="display:flex;align-items:center;gap:4px;flex-wrap:wrap">'
        +     '<i class="ti ti-coffee" style="color:var(--accent)"></i>'
        +     '<span style="font-weight:600">' + d + '</span>' + badgeHtml + urgentBadge
        +   '</div>'
        +   '<div style="display:flex;align-items:center;gap:10px">'
        +     metaHtml
        +     '<i class="ti ti-chevron-' + (idx===0?'up':'down') + '" id="chevron-bf-' + idx + '" style="color:var(--text-secondary)"></i>'
        +   '</div>'
        + '</div>'
        + '<div id="bf-' + idx + '" style="display:' + (idx===0?'block':'none') + ';border-top:1px solid var(--border);padding-top:12px">'
        +   contentHtml
        + '</div>'
        + '</div>';
    }).join('');

    // 최신 브리핑(idx=0)의 긴급 항목 AI 분석 — innerHTML 직후 요소 직접 참조
    // (innerHTML 설정은 동기 완료이므로 바로 querySelectorAll 가능)
    var analysisTargets = [];
    // 최신 브리핑(#bf-0) 안에서, 저장된 분석이 **없는** 긴급 항목만(data-needs-analysis).
    // ★ 종전에는 여기서 0건이면 "fallback"으로 목록 전체의 [id^="bi-"]를 훑었다 — 93일치
    //   브리핑의 긴급 항목 146개 전부에 Haiku 영향도 분석이 걸려, 화면을 열 때마다 146회 호출됐다
    //   (2026-09-03 실측: 하루 452회, 브라우저 동시연결 6개가 이 큐에 묶여 다른 화면이 몇십 초 멈춤).
    //   오늘 브리핑의 긴급 항목이 저장 분석을 갖고 있으면 항상 0건이라 매번 fallback으로 떨어졌다.
    //   fallback은 삭제 — 즉석 분석은 최신 브리핑의 미분석 항목에만 건다. (#118)
    var firstBriefingEl = listEl.querySelector('#bf-0');
    if (firstBriefingEl) {
      var urgentDivs = firstBriefingEl.querySelectorAll('[data-needs-analysis]');
      urgentDivs.forEach(function(div) {
        var container = div.parentElement;
        var titleEl = container ? container.querySelector('[data-news-title]') : null;
        var titleText = titleEl ? titleEl.textContent.trim() : '';
        analysisTargets.push({ el: div, title: titleText });
      });
    }
    console.log('[briefing] 즉석 분석 대상(최신 브리핑·미분석 긴급 항목):', analysisTargets.length, '개');
    analysisTargets.forEach(function(item) {
      console.log('[briefing] 분석 시작:', item.el.id || '(no id)', '|', item.title.slice(0, 40));
      analyzeBriefingItemEl(item.el, item.title);
    });

  } catch(e) {
    listEl.innerHTML = '<div style="color:var(--text-secondary);padding:20px;text-align:center">브리핑 로드 실패: ' + e.message + '</div>';
    console.warn('Briefing load error:', e);
  }
}

function toggleBriefing(id) {
  var el = document.getElementById(id);
  var idx = id.replace('bf-','');
  var chevron = document.getElementById('chevron-' + id);
  if (!el) return;
  var isOpen = el.style.display !== 'none';
  el.style.display = isOpen ? 'none' : 'block';
  if (chevron) chevron.className = 'ti ti-chevron-' + (isOpen ? 'down' : 'up');
}

// ════════════════════════════════════════════
//  관리자 인증 — 계정 권한 기반 (2026-08-20, #104)
// ════════════════════════════════════════════
// 종전에는 화면에 별도 관리자 비밀번호(SHA-256 해시 비교)를 두었으나, 로그인 계정에 admin
// 역할이 생기면서 같은 사람에게 두 번 인증을 요구하는 이중 잠금이 됐다. 해시 비교는 서버의
// admin_ok()로 옮겼고(비밀번호 또는 admin 계정 중 하나면 통과), 화면은 역할만 본다.

// 설정 화면 잠금은 **계정 권한**이 정한다 (2026-08-20, #104 5단계).
// 종전에는 별도 관리자 비밀번호를 물었는데, 로그인 계정에 admin 역할이 생긴 뒤로는
// 같은 사람에게 두 번 인증을 요구하는 이중 잠금이 됐다. 관리 RPC도 admin_ok()로
// '비밀번호 또는 admin 계정'을 받으므로, 화면에서 비밀번호를 물을 이유가 없다.
function applySettingsLock() {
  var locked = document.getElementById('settings-locked');
  var unlocked = document.getElementById('settings-unlocked');
  if (!locked || !unlocked) return;
  var ok = isAdminUser();
  locked.style.display = ok ? 'none' : 'flex';
  unlocked.style.display = ok ? 'block' : 'none';
  var msg = document.getElementById('settings-lock-msg');
  if (msg) {
    msg.textContent = !currentUser
      ? '설정은 관리자 계정으로 로그인해야 볼 수 있습니다.'
      : (currentProfile && !currentProfile.approved
          ? '관리자 승인 대기 중입니다.'
          : '이 계정에는 관리자 권한이 없습니다.');
  }
  // 「로그인」 버튼은 로그인 안 했을 때만(F4, 10-04 임시 계정 시험 — 로그인한 팀원에게도 보였다)
  var loginBtn = document.getElementById('settings-login-btn');
  if (loginBtn) loginBtn.style.display = currentUser ? 'none' : '';
  if (ok) {
    switchSettingsTab();   // 설정 탭 — applyAuthUI가 관리자 카드를 다시 보이게 한 뒤에도 지금 탭만 남게
    var spd = document.getElementById('system-prompt-display');
    if (spd) spd.value = SYSTEM_PROMPT;
    loadSettingsFields();
  }
}

// ════════════════════════════════════════════
//  Settings
// ════════════════════════════════════════════
function loadSettingsFields() {
  const cfg = getConfig();
  if (cfg.sbUrl) document.getElementById('inp-sb-url').value = cfg.sbUrl;
  if (cfg.sbKey) document.getElementById('inp-sb-key').value = cfg.sbKey;
  loadPendingApprovals();
  loadLawWatch();
  // 구독자 알림 기준(#252)은 계정 관리가 팀 목록(_acctTeams)을 채운 뒤에 — loadAccountAdmin은 오류를 안에서 삼키므로 늘 이어진다
  if (isAdminUser()) loadAccountAdmin().then(function() { loadSubscriberTeams(); loadTeamCriteria(); });   // 팀별 기준문(#270)도 같은 팀 목록
}

// ── 지식베이스 승인 대기 (업로드 파일 게이트) ──
var _pendingDocs = [];

async function loadPendingApprovals() {
  var listEl = document.getElementById('pending-approval-list');
  var badgeEl = document.getElementById('pending-count-badge');
  if (!listEl) return;
  if (!sb) {
    listEl.innerHTML = '<div style="padding:14px;text-align:center;color:var(--text-secondary);font-size:12px">Supabase 연결 후 표시됩니다.</div>';
    if (badgeEl) badgeEl.textContent = '';
    return;
  }
  listEl.innerHTML = '<div style="padding:14px;text-align:center;color:var(--text-secondary);font-size:12px">불러오는 중...</div>';
  try {
    var resp = await sb.rpc('list_kb_documents');
    if (resp.error) throw resp.error;
    _pendingDocs = (resp.data || []).filter(function(r){ return r.approved === false; });
    if (badgeEl) badgeEl.textContent = _pendingDocs.length ? _pendingDocs.length + '건' : '';
    _stabCount('kb', _pendingDocs.length);
    if (_pendingDocs.length === 0) {
      listEl.innerHTML = '<div style="padding:14px;text-align:center;color:var(--text-secondary);font-size:12px">승인 대기 중인 문서가 없습니다.</div>';
      return;
    }
    listEl.innerHTML = _pendingDocs.map(function(r, i){
      return '<div class="file-item" style="margin-bottom:6px">'
        + '<div class="file-icon" style="background:rgba(245,158,11,.15);color:#b45309"><i class="ti ti-file-alert"></i></div>'
        + '<div style="flex:1;min-width:0"><div class="file-name">' + escHtml(r.doc_name) + '</div>'
        + '<div class="file-size">' + escHtml(r.doc_category || '') + ' · ' + r.chunks + '청크</div></div>'
        + '<button class="btn btn-primary" style="font-size:11px;padding:3px 10px" onclick="approveDoc(' + i + ')"><i class="ti ti-check"></i>승인</button>'
        + '<button class="btn" style="font-size:11px;padding:3px 10px;color:#791F1F;margin-left:6px" onclick="rejectDoc(' + i + ')"><i class="ti ti-trash"></i>삭제</button>'
        + '</div>';
    }).join('');
  } catch(e) {
    listEl.innerHTML = '<div style="padding:14px;color:var(--text-secondary);font-size:12px">목록 조회 실패: ' + escHtml(e.message || String(e)) + '</div>';
  }
}

// ── 법령 현행화 상태 (law_watch) ──
// 감시(law_watch.py)는 GitHub Actions가 매일 돌리고, 여기서는 결과만 읽어 보여준다.
// 실제 현행화는 PC에서 law_sync.py 실행(조문 취득·임베딩이 무거워 브라우저에서 수행하지 않음).
async function loadLawWatch() {
  var listEl = document.getElementById('lawwatch-list');
  var badgeEl = document.getElementById('lawwatch-count-badge');
  if (!listEl) return;
  if (!sb) {
    listEl.innerHTML = '<div style="padding:14px;text-align:center;color:var(--text-secondary);font-size:12px">Supabase 연결 후 표시됩니다.</div>';
    return;
  }
  listEl.innerHTML = '<div style="padding:14px;text-align:center;color:var(--text-secondary);font-size:12px">불러오는 중...</div>';
  try {
    // law_watch = 현행 등재본 감시. 시행예정은 법령당 여러 건일 수 있어 law_pending(1:N)이 정본.
    var res = await Promise.all([
      sb.from('law_watch')
        .select('doc_name,law_name,registered_law_no,registered_enf,latest_law_no,latest_enf,sync_status,watch_status,last_checked_at')
        .neq('watch_status', 'excluded').order('law_name'),
      sb.from('law_pending')
        .select('law_name,law_no,enf_date,sync_state')
        .in('sync_state', ['detected', 'loaded']).order('enf_date')
    ]);
    var r = res[0];
    if (r.error) throw r.error;
    var rows = r.data || [];
    var pend = (res[1] && !res[1].error) ? (res[1].data || []) : [];
    var outdated = rows.filter(function(x){ return x.sync_status === 'outdated'; });
    var unmatched = rows.filter(function(x){ return x.watch_status === 'unmatched'; });
    // 법령별로 묶어 다단 시행을 한 줄에 보여준다
    var byLaw = {};
    pend.forEach(function(p){ (byLaw[p.law_name] = byLaw[p.law_name] || []).push(p); });
    var upcoming = Object.keys(byLaw).sort(function(a, b){
      return byLaw[a][0].enf_date.localeCompare(byLaw[b][0].enf_date);
    }).map(function(k){ return { law_name: k, steps: byLaw[k] }; });
    if (badgeEl) badgeEl.textContent = outdated.length ? outdated.length + '건 개정' : '';
    _stabCount('lawwatch', outdated.length);

    var last = rows.reduce(function(m, x){ return (x.last_checked_at || '') > m ? x.last_checked_at : m; }, '');
    var html = '<div style="font-size:11px;color:var(--text-tertiary);margin-bottom:8px">'
      + '감시 ' + rows.length + '건 · 최신 ' + (rows.length - outdated.length - unmatched.length) + '건'
      + (last ? ' · 최근 점검 ' + new Date(last).toLocaleString('ko-KR', {month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit'}) : '')
      + '</div>';

    function fmtNo(v) { v = v || ''; return /^제/.test(v) ? v : (v ? '제' + v + '호' : '-'); }
    function fmtDate(v) { return v && v.length === 8 ? v.slice(2,4)+'.'+v.slice(4,6)+'.'+v.slice(6,8) : (v || ''); }

    if (outdated.length) {
      html += '<div style="font-size:11.5px;font-weight:600;color:#b45309;margin:8px 0 6px">🔄 개정 감지 — 현행화 필요</div>';
      html += outdated.map(function(x){
        return '<div class="file-item" style="margin-bottom:6px">'
          + '<div class="file-icon" style="background:rgba(245,158,11,.15);color:#b45309"><i class="ti ti-alert-triangle"></i></div>'
          + '<div style="flex:1;min-width:0"><div class="file-name">' + escHtml(x.law_name || x.doc_name) + '</div>'
          + '<div class="file-size">등재 ' + escHtml(fmtNo(x.registered_law_no)) + '(' + fmtDate(x.registered_enf) + ')'
          + ' → <strong style="color:#b45309">' + escHtml(fmtNo(x.latest_law_no)) + '</strong>(' + fmtDate(x.latest_enf) + ' 시행)</div></div>'
          + '</div>';
      }).join('');
    }
    if (upcoming.length) {
      html += '<div style="font-size:11.5px;font-weight:600;color:var(--text-secondary);margin:12px 0 6px">📅 시행 예정 ('
        + pend.length + '건 / 법령 ' + upcoming.length + '건)</div>';
      html += upcoming.map(function(x){
        var steps = x.steps.map(function(s){
          var loaded = s.sync_state === 'loaded';
          return '<span title="' + (loaded ? '조문 등재 완료(pending)' : '미적재 — law_sync.py --pending 필요') + '" style="'
            + (loaded ? '' : 'opacity:.6;') + '"><strong>' + fmtDate(s.enf_date) + '</strong> '
            + escHtml(fmtNo(s.law_no)) + (loaded ? '' : ' <i class="ti ti-download-off"></i>') + '</span>';
        }).join(' <span style="color:var(--text-tertiary)">›</span> ');
        return '<div style="font-size:11.5px;color:var(--text-secondary);padding:3px 0 3px 4px">· '
          + escHtml(x.law_name) + (x.steps.length > 1 ? ' <span style="color:#b45309">' + x.steps.length + '단계</span>' : '')
          + '<div style="padding-left:10px;font-size:11px;color:var(--text-tertiary)">' + steps + '</div></div>';
      }).join('');
    }
    if (unmatched.length) {
      html += '<div style="font-size:11.5px;font-weight:600;color:var(--text-secondary);margin:12px 0 6px">❓ 미매칭 — 수동 확인 (' + unmatched.length + '건)</div>';
      html += unmatched.map(function(x){
        return '<div style="font-size:11px;color:var(--text-tertiary);padding:2px 0 2px 4px">· ' + escHtml((x.law_name || x.doc_name).slice(0, 60)) + '</div>';
      }).join('');
    }
    if (!outdated.length && !upcoming.length && !unmatched.length) {
      html += '<div style="padding:12px;text-align:center;color:var(--text-secondary);font-size:12px">✅ 모든 법령이 현행 상태입니다.</div>';
    }
    listEl.innerHTML = html;
  } catch(e) {
    listEl.innerHTML = '<div style="padding:14px;color:var(--text-secondary);font-size:12px">조회 실패: ' + escHtml(e.message || String(e)) + '</div>';
  }
}

// 관리 조작 전 권한 확인. 관리 RPC는 서버에서 is_admin()만 보므로(비밀번호 인자 폐지, #104)
// 여기서는 "관리자인가"만 확인하고, 통과 시 이어지는 호출에 아무 비밀 값도 넘기지 않는다.
// 이름은 호출부가 많아 유지 — 반환값(truthy/null)이 기존 분기와 그대로 맞물린다.
function _ensureAdminPwd() {
  if (isAdminUser()) return true;
  alert('관리자 계정으로 로그인해야 합니다.');
  return null;
}

function _handleAdminRpcError(err, action) {
  if (err && /AUTH_FAILED/.test(err.message || '')) {
    alert('관리자 권한이 없습니다. 관리자 계정으로 로그인해 주세요.');
  } else {
    alert(action + ' 실패: ' + (err && err.message ? err.message : err));
  }
}

async function approveDoc(idx) {
  var doc = _pendingDocs[idx];
  if (!doc || !sb) return;
  if (!_ensureAdminPwd()) return;
  // RLS로 직접 UPDATE가 막히므로 서버 검증 RPC로 처리
  var res = await sb.rpc('admin_set_kb_approval', { p_doc_name: doc.doc_name, p_approved: true });
  if (res.error) { _handleAdminRpcError(res.error, '승인'); return; }
  _kbDocsLoaded = false;   // KB 목록 재조회 유도
  await loadPendingApprovals();
  var msgs = [];
  // 승인 직후 임베딩 자동 생성 — 실패해도 승인은 유지되고 '임베딩 대기'로 남음(PC 백필 가능)
  try {
    var n = await embedDocChunks(doc.doc_name);
    if (n > 0) msgs.push('의미검색 임베딩 ' + n + '건 자동 생성');
  } catch(e) {
    console.warn('자동 임베딩 실패(임베딩 대기 유지 — PC에서 backfill_embeddings.py로 보완):', e);
    msgs.push('⚠️ 임베딩 자동 생성 실패 — "임베딩 대기"로 남음 (PC 백필로 보완 가능)');
  }
  // 법령·고시는 OKF 요약(kb_documents)까지 자동 생성 — 실패해도 승인·임베딩은 유지 (add_law.py로 보완 가능)
  if (doc.doc_category === '법령' || doc.doc_category === '고시') {
    try {
      var okf = await generateOkfForDoc(doc.doc_name, doc.doc_category);
      msgs.push('OKF 요약 자동 생성: ' + okf.chunks + '청크 (' + okf.path + ')');
      msgs.push('※ Haiku 초안 — 번들 파일은 PC에서 sync_kb_to_bundle.py 실행 시 저장됨');
    } catch(e) {
      console.warn('OKF 자동 생성 실패(자문은 조문 기반으로 정상 동작 — PC add_law.py로 보완 가능):', e);
      msgs.push('⚠️ OKF 요약 생성 실패(' + (e && e.message ? e.message : e) + ') — PC add_law.py로 보완 가능');
    }
  }
  alert('승인 완료' + (msgs.length ? '\n- ' + msgs.join('\n- ') : ''));
  _kbDocsLoaded = false;
}

// ── OKF 요약 자동 생성 (승인 훅) — add_law.py ②단계의 브라우저판 ──
// Haiku가 요약 초안 작성 → 마크다운 청킹 → voyage-law-2 임베딩(Edge Function) → admin RPC로 kb_* 적재.
// 번들(regulatory-kb) 파일은 브라우저가 못 쓰므로 DB에만 존재 — PC의 sync_kb_to_bundle.py가 역동기화.

function _okfNormTitle(t) { return (t || '').replace(/\s*\((구버전|현행)\)\s*/g, '').trim(); }

function _okfSlug(title) {
  var base = _okfNormTitle(title).replace(/[^0-9a-zA-Z가-힣]+/g, '_').replace(/^_+|_+$/g, '').toLowerCase();
  return (base.slice(0, 60) || 'law');
}

// 파일명 관례 "제목(법률)(제21065호)(20260102)" 에서 메타 추출 (없으면 빈 값 → Haiku frontmatter로 보완)
function _okfMetaFromDocName(docName) {
  var name = (docName || '').replace(/\.(pdf|docx|md|pptx)$/i, '');
  var m = name.match(/^(.*?)\(([^()]*(?:법률|대통령령|총리령|부령|고시|훈령|예규|공고|규칙|규정)[^()]*)\)\s*\((제[^()]*호)\)\s*\((\d{8})\)/);
  if (!m) return { title: name.replace(/\([^()]*\)/g, '').trim() || name, law_type: '', law_number: '', enf: '' };
  return { title: m[1].trim(), law_type: m[2].trim(), law_number: m[3].trim(),
           enf: m[4].slice(0, 4) + '-' + m[4].slice(4, 6) + '-' + m[4].slice(6, 8) };
}

// --- ... --- frontmatter 분리 (import_regulatory_kb.split_frontmatter의 JS판 — 키:값 스칼라만)
function _okfSplitFrontmatter(text) {
  var fm = {}, body = text;
  if (text.slice(0, 3) === '---') {
    var end = text.indexOf('\n---', 3);
    if (end !== -1) {
      var block = text.slice(3, end);
      body = text.slice(end + 4).replace(/^\n+/, '');
      block.split('\n').forEach(function(line) {
        if (line.indexOf(':') !== -1 && !/^\s*-/.test(line)) {
          var idx = line.indexOf(':');
          fm[line.slice(0, idx).trim()] = line.slice(idx + 1).trim();
        }
      });
    }
  }
  return { fm: fm, body: body };
}

// 마크다운 헤더 경계 우선 청킹 (import_regulatory_kb.chunk_body와 동일 규칙: 1000자/오버랩100/최소30/제목 접두)
function _okfChunkBody(body, title) {
  var SIZE = 1000, OVERLAP = 100;
  var parts = body.split(/(?=^#{1,3}\s)/m);
  var raw = [];
  parts.forEach(function(p) {
    p = p.trim();
    if (!p) return;
    if (p.length <= SIZE) { raw.push(p); return; }
    var start = 0;
    while (start < p.length) {
      raw.push(p.slice(start, start + SIZE));
      start += SIZE - OVERLAP;
    }
  });
  return raw.filter(function(c) { return c.trim().length >= 30; })
            .map(function(c) { return '[' + title + '] ' + c; });
}

async function generateOkfForDoc(docName, category) {
  if (!aiReady()) throw new Error(aiGateMsg());
  // 1) 조문 청크에서 원문 발췌 (add_law.py와 동일하게 앞부분 최대 18000자)
  var resp = await sb.from('document_chunks')
    .select('chunk_index, content').eq('doc_name', docName)
    .order('chunk_index').limit(60);
  if (resp.error) throw new Error(resp.error.message);
  var lawText = (resp.data || []).map(function(r) { return r.content; }).join('\n').slice(0, 18000);
  if (lawText.length < 200) throw new Error('원문 텍스트 부족');

  var meta = _okfMetaFromDocName(docName);
  var conceptType = (category === '법령') ? 'Law' : 'Notice';
  // 2) Haiku 요약 초안 (add_law.py anthropic_summarize와 동일 프롬프트)
  var sysPrompt = '너는 대한민국 전파·통신 규제 전문가다. 주어진 법령/고시 원문을 바탕으로 ' +
    'OKF 지식베이스용 마크다운 문서를 작성한다. 반드시 아래 형식만 출력(설명 문장 금지):\n' +
    '--- 로 감싼 YAML frontmatter: type, title, description(한 문장), tags(목록), ' +
    'law_type, law_number, enforcement_date, competent_authority, status: current\n' +
    "그 다음 본문 섹션: '# 요약' '# 적용 범위' '# 주요 내용(구조화)' '# 실무 체크리스트' '# Citations'.\n" +
    '요약은 실무자가 이해하기 쉽게, 조문 번호는 본문에 인용하되 과장 없이 사실만.';
  var userMsg = '[메타] title=' + meta.title + ' / law_type=' + meta.law_type +
    ' / law_number=' + meta.law_number + ' / enforcement_date=' + meta.enf +
    ' / concept_type=' + conceptType + ' / competent_authority=\n\n[원문 발췌]\n' + lawText;
  var res = await claudeFetch({
    site: 'okf_generate',
    method: 'POST',
    // Haiku 5.5(2026-10-17, 모델 전환 판정 §6 #22): 적응형 추론 그대로 — 추론도 상한을 쓰고 토큰이 ≈ +30 %라 4096 → 8000
    body: JSON.stringify({ model: 'claude-haiku-5-5', max_tokens: 8000, system: sysPrompt,
      messages: [{ role: 'user', content: userMsg }] })
  });
  var data = await res.json();
  if (!res.ok) throw new Error('Claude API 오류: ' + ((data.error && data.error.message) || res.status));
  var md = (data.content || []).filter(function(b) { return b.type === 'text'; })
    .map(function(b) { return b.text; }).join('').trim();
  md = md.replace(/^```(?:markdown|md)?\s*\n/, '').replace(/\n```\s*$/, '');
  if (md.length < 200) throw new Error('요약 결과가 비정상적으로 짧음');

  var sf = _okfSplitFrontmatter(md);
  var title = meta.title || sf.fm.title || docName;
  var lawType = meta.law_type || sf.fm.law_type || '';
  var lawNumber = meta.law_number || sf.fm.law_number || '';
  var enfDate = meta.enf || sf.fm.enforcement_date || '';
  // 3) 요약 본문 청킹 + voyage-law-2 임베딩 (kb_chunks 저장 모델과 동일 — Edge Function 경유)
  var chunks = _okfChunkBody(sf.body, title);
  if (!chunks.length) throw new Error('요약 청킹 결과 없음');
  var embeddings = [];
  for (var i = 0; i < chunks.length; i += 5) {
    var batch = chunks.slice(i, i + 5);
    var embs = await Promise.all(batch.map(function(c) {
      return sb.functions.invoke('voyage-embed', {
        body: { query: c, model: 'voyage-law-2', input_type: 'document' }
      }).then(function(r2) {
        if (r2.error || !r2.data || !r2.data.embedding) throw new Error('voyage-embed 실패');
        return r2.data.embedding;
      });
    }));
    embs.forEach(function(e) { embeddings.push(e); });
  }
  // 4) admin RPC로 kb_documents/kb_chunks 적재 (동일 path 덮어쓰기 + 구버전 supersede는 RPC가 처리)
  var path = 'laws/web-upload/' + _okfSlug(title) + '.md';
  var r1 = await sb.rpc('admin_upsert_kb_document', {
    p_dedup_key: _okfNormTitle(title) + '|' + lawType, p_title: title,
    p_concept_type: conceptType, p_family: 'web-upload', p_law_type: lawType,
    p_law_number: lawNumber, p_enforcement_date: enfDate,
    p_competent_authority: sf.fm.competent_authority || '', p_path: path,
    p_description: sf.fm.description || '', p_body_md: sf.body
  });
  if (r1.error) { throw new Error(r1.error.message); }
  var vecs = embeddings.map(function(e) { return '[' + e.join(',') + ']'; });
  var r2b = await sb.rpc('admin_insert_kb_chunks', { p_doc_id: r1.data, p_contents: chunks, p_embeddings: vecs });
  if (r2b.error) throw new Error(r2b.error.message);
  return { title: title, chunks: chunks.length, path: path };
}

// 승인된 문서의 embedding NULL 청크를 Edge Function(voyage-embed)으로 채움 (배경역사 #23)
async function embedDocChunks(docName) {
  var resp = await sb.from('document_chunks')
    .select('id, content')
    .eq('doc_name', docName)
    .is('embedding', null)
    .order('id');
  var rows = resp.data || [];
  if (!rows.length) return 0;
  var embeddings = [];
  // Edge Function은 텍스트 1건씩 처리 — 동시 5건으로 순차 배치 (문서 저장용 input_type=document)
  for (var i = 0; i < rows.length; i += 5) {
    var batch = rows.slice(i, i + 5);
    var embs = await Promise.all(batch.map(function(r) {
      return sb.functions.invoke('voyage-embed', {
        body: { query: r.content, model: 'voyage-4-lite', input_type: 'document' }
      }).then(function(res2) {
        if (res2.error || !res2.data || !res2.data.embedding) throw new Error('voyage-embed 실패');
        return res2.data.embedding;
      });
    }));
    embs.forEach(function(e) { embeddings.push(e); });
  }
  // 50건씩 서버 검증 RPC로 저장 (anon 직접 UPDATE는 RLS로 차단되어 있음)
  for (var j = 0; j < rows.length; j += 50) {
    var ids  = rows.slice(j, j + 50).map(function(r) { return r.id; });
    var vecs = embeddings.slice(j, j + 50).map(function(e) { return '[' + e.join(',') + ']'; });
    var r2 = await sb.rpc('admin_update_chunk_embeddings', { p_ids: ids, p_embeddings: vecs });
    if (r2.error) throw new Error(r2.error.message);
  }
  return rows.length;
}

async function rejectDoc(idx) {
  var doc = _pendingDocs[idx];
  if (!doc || !sb) return;
  if (!confirm('"' + doc.doc_name + '" 문서를 삭제할까요?\n청크가 모두 제거되며 되돌릴 수 없습니다.')) return;
  if (!_ensureAdminPwd()) return;
  // 원본 파일(Storage uploads) 정리 (best-effort)
  try {
    var fp = await sb.from('document_chunks').select('file_path').eq('doc_name', doc.doc_name).not('file_path', 'is', null).limit(1);
    if (fp.data && fp.data[0] && fp.data[0].file_path) {
      await sb.storage.from('uploads').remove([fp.data[0].file_path]);
    }
  } catch(se) { console.warn('원본 파일 삭제 실패:', se); }
  // RLS로 직접 DELETE가 막히므로 서버 검증 RPC로 처리
  var res = await sb.rpc('admin_delete_kb_document', { p_doc_name: doc.doc_name });
  if (res.error) { _handleAdminRpcError(res.error, '삭제'); return; }
  _kbDocsLoaded = false;
  await loadPendingApprovals();
}

function loadSettingsUI() { applySettingsLock(); }

async function saveApiKeys() {
  const sbUrl = document.getElementById('inp-sb-url').value.trim();
  const sbKey = document.getElementById('inp-sb-key').value.trim();
  if (!sbUrl || !sbKey) {
    showApiAlert('warn', 'Supabase URL과 Key는 필수입니다.');
    return;
  }
  saveConfig({ sbUrl: sbUrl, sbKey: sbKey });
  sb = null;
  initSupabase();
  await refreshAuthState();
  updateStatusDots();
  // Claude 키는 더 이상 여기서 다루지 않는다 — 서버(Edge Secret)에만 존재하고
  // 모든 AI 호출은 claude-proxy가 대신한다. (#104)
  showApiAlert('ok', '저장 완료.');
}

async function testConnection() {
  if (typeof isAdminUser !== 'function' || !isAdminUser()) { alert('이 기능은 관리자만 사용할 수 있습니다.'); return; }
  const cfg = getConfig();
  const results = [];
  if (sb) {
    try {
      // chat_logs는 anon 조회가 막혀 있어(운영자 전용) 연결 확인용으로 못 쓴다 — 건수 RPC로 대체
      const { error } = await sb.rpc('chat_logs_month_count');
      results.push(error ? 'Supabase X (' + error.message + ')' : 'Supabase 연결 성공');
    } catch(e) { results.push('Supabase X (' + e.message + ')'); }
  } else {
    results.push('Supabase URL/Key 미설정');
  }
  if (aiReady()) {
    try {
      const res = await claudeFetch({
        site: 'conn_test',
        method: 'POST',
        // Haiku로(#153) — Sonnet이면 프록시가 자문 한도 1회를 차감한다(#141 모델명 기준). 연결 확인에 Sonnet은 불필요.
        // Haiku 5.5(2026-10-17, 판정 §6 #23): 추론 끔(상한 10이라 켜 두면 추론이 다 먹는다)
        body: JSON.stringify({ model: 'claude-haiku-5-5', max_tokens: 10, thinking: { type: 'disabled' }, messages: [{ role: 'user', content: 'ping' }] })
      });
      results.push(res.ok ? 'Claude API 연결 성공' : 'Claude API X (HTTP ' + res.status + ')');
    } catch(e) { results.push('Claude API X (' + e.message + ')'); }
  } else {
    results.push('Claude API Key 미설정');
  }

  const ok = results.every(function(r) { return r.includes('성공') || r.includes('미설정'); });
  showApiAlert(ok ? 'ok' : 'warn', results.join(' · '));
  updateStatusDots();
}

function clearApiKeys() {
  if (!confirm('저장된 API 키를 모두 삭제할까요?')) return;
  localStorage.removeItem(CFG_KEY);
  document.getElementById('inp-sb-url').value = '';
  document.getElementById('inp-sb-key').value = '';
  document.getElementById('inp-claude-key').value = '';
  sb = null;
  updateStatusDots();
  showApiAlert('ok', 'API 키가 삭제되었습니다.');
}

function showApiAlert(type, msg) {
  const el = document.getElementById('api-alert');
  if (!el) return;
  el.innerHTML = '<div style="padding:8px 12px;border-radius:6px;font-size:12px;margin-bottom:10px;background:' +
    (type === 'ok' ? '#d1fae5;color:#065f46' : '#fef3c7;color:#92400e') + '">' + msg + '</div>';
}

function updateStatusDots() {
  const cfg = getConfig();
  const sbOk = !!sb;
  const aiOk = aiReady();
  const ragOk = sbOk;

  const sbDot = document.getElementById('sb-dot');
  const aiDot = document.getElementById('ai-dot');
  const ragDot = document.getElementById('rag-dot');
  const sbStatus = document.getElementById('sb-status');
  const aiStatus = document.getElementById('ai-status');
  const ragStatus = document.getElementById('rag-status');

  if (sbDot) sbDot.style.background = sbOk ? 'var(--green)' : '#d1d5db';
  if (aiDot) aiDot.style.background = aiOk ? 'var(--green)' : '#d1d5db';
  if (ragDot) ragDot.style.background = ragOk ? 'var(--green)' : '#d1d5db';
  if (sbStatus) sbStatus.textContent = sbOk ? '데이터베이스 연결됨' : '데이터베이스 미연결';
  // 외부인·비로그인에게 "Claude API 미설정"은 "AI가 꺼져 있나?"로 읽힌다(9/17 심사자 시승 기록). 내부 상태가 아니라
  // 사용자 관점의 말로 쓴다 — 실제 뜻: 브라우저에 키를 두지 않고 로그인 뒤 서버(claude-proxy)를 거친다.
  if (aiStatus) aiStatus.textContent = aiOk ? 'AI 자문 사용 가능' : 'AI 자문: 로그인 후 사용';
  if (ragStatus) ragStatus.textContent = ragOk ? '법령·뉴스 검색 연결됨' : '법령·뉴스 검색';
}

// ════════════════════════════════════════════
//  Navigation
// ════════════════════════════════════════════
// ── 운영 상태 (설정 밑 탭) ───────────────────────────────
function opsAgoText(iso) {
  if (!iso) return '기록 없음';
  var mins = Math.floor((Date.now() - new Date(iso).getTime()) / 60000);
  if (mins < 1) return '방금 전';
  if (mins < 60) return mins + '분 전';
  var hrs = Math.floor(mins / 60);
  if (hrs < 24) return hrs + '시간 ' + (mins % 60) + '분 전';
  return Math.floor(hrs / 24) + '일 ' + (hrs % 24) + '시간 전';
}

function opsRow(label, value, ok, hint) {
  var color = ok === true ? '#16a34a' : (ok === false ? '#dc2626' : '#9ca3af');
  var icon  = ok === true ? '✅' : (ok === false ? '⚠️' : '•');
  return '<div style="display:flex;align-items:center;gap:10px;padding:10px 4px;border-bottom:1px solid #f0f0f0">' +
           '<span style="font-size:15px">' + icon + '</span>' +
           '<div style="flex:1"><div style="font-weight:600;font-size:13px">' + label + '</div>' +
           (hint ? '<div style="font-size:11px;color:#9ca3af">' + hint + '</div>' : '') +
           '</div><div style="font-size:12px;color:' + color + ';font-weight:600;text-align:right">' + value + '</div></div>';
}

// PC 예약작업(정부 공고 체인 등)은 평일 09:30~18:00에만 켜지는 회사 PC가 주(#265), 꺼진 동안은 lampmanH-pc가 가드를 달고
// 대신 돈다(#265-보론2) — 둘 다 죽었을 때 근무시간에만 울리도록 판정은 그대로 근무시간 기준이다. 실제 경과 시간으로 재면
// 밤·주말마다 빨간불이 된다. 근무시간만 센 나이와 임계는 DB가 돌려준다(RPC pc_heartbeat_ages — watchdog_scan·
// health_watchdog.py와 같은 계산). 조회가 안 되면 종전처럼 실제 경과 시간(wallLimitH)으로 본다.
async function pcHeartbeatOk(key, wallIso, wallLimitH) {
  try {
    var resp = await sb.rpc('pc_heartbeat_ages');
    if (resp.error) throw resp.error;
    var row = (resp.data || []).filter(function(x) { return x.key === key; })[0];
    if (row && row.age_h != null) return Number(row.age_h) < Number(row.thresh_h);
  } catch (e) {}
  return wallIso ? ((Date.now() - new Date(wallIso).getTime()) / 3600000 < wallLimitH) : false;
}

async function loadOpsStatus() {
  var el = document.getElementById('ops-status-body');
  if (!el) return;
  if (!sb) { el.innerHTML = '<p style="color:#9ca3af">Supabase 연결 대기 중…</p>'; return; }
  el.innerHTML = '<p style="color:#9ca3af">불러오는 중…</p>';
  try {
    var kstNow = new Date(Date.now() + 9 * 3600000);
    var todayKst = kstNow.toISOString().slice(0, 10);
    var kstHour = kstNow.getUTCHours();

    var r = await Promise.all([
      // origin is null — 이슈맵 보강 옛 기사는 '뉴스 마지막 입력'에서 뺀다(크롤러 고장을 가리지 않게, #236)
      sb.from('news_feed').select('created_at').is('origin', null).order('created_at', { ascending: false }).limit(1),
      sb.from('system_health').select('key,updated_at,note'),
      sb.from('daily_briefings').select('briefing_date,created_at').order('created_at', { ascending: false }).limit(1),
      sb.from('law_amendments').select('created_at').eq('law_type', 'lsAnc').order('created_at', { ascending: false }).limit(1),
      sb.from('assembly_bills').select('created_at').order('created_at', { ascending: false }).limit(1),
      sb.from('news_feed').select('*', { count: 'exact', head: true })
    ]);

    function first(x) { return (x && x.data && x.data[0]) ? x.data[0] : null; }
    var hb = {};
    (r[1].data || []).forEach(function(row){ hb[row.key] = row; });
    function hbTime(k){ return hb[k] ? hb[k].updated_at : null; }
    function hbNote(k){ return hb[k] ? (hb[k].note || '') : ''; }
    var lastNews    = first(r[0]) ? first(r[0]).created_at : null;
    var lastCrawl   = hbTime('last_crawl_run');
    var lastGov     = hbTime('last_gov_notice_run');
    var lastRefetch = hbTime('last_refetch_run');
    var crawlNote   = hbNote('last_crawl_run');
    var briefRow  = first(r[2]);
    var lastLaw   = first(r[3]) ? first(r[3]).created_at : null;
    var lastBill  = first(r[4]) ? first(r[4]).created_at : null;
    var newsCount = (typeof r[5].count === 'number') ? r[5].count : null;

    function hoursAgo(iso) { return iso ? (Date.now() - new Date(iso).getTime()) / 3600000 : Infinity; }
    var crawlerOk = hoursAgo(lastCrawl) < 1.5;
    var govOk = await pcHeartbeatOk('last_gov_notice_run', lastGov, 25);   // 평일 16:30 회사 PC — 근무시간 기준(#265)
    var newsH = hoursAgo(lastNews);
    var briefOk = !!(briefRow && briefRow.briefing_date === todayKst);

    var rows = '';
    rows += opsRow('크롤러 실행 (마지막 실행)', opsAgoText(lastCrawl),
                   lastCrawl ? crawlerOk : null,
                   crawlNote ? ('최근 결과: ' + crawlNote) : '10분마다 자동 실행');
    rows += opsRow('뉴스 마지막 입력', opsAgoText(lastNews),
                   crawlerOk ? true : (newsH < 14 ? true : false),
                   crawlerOk ? '크롤러 정상 — 새 기사 없으면 간격이 벌어져도 정상' : '크롤러 점검 필요할 수 있음');
    rows += opsRow('오늘 모닝 브리핑',
                   briefOk ? ('생성됨 (' + briefRow.briefing_date + ')') : '미생성',
                   briefOk ? true : (kstHour < 9 ? null : false),
                   '매일 06:00 KST');
    rows += opsRow('입법예고·정부고시 크롤러 (마지막 실행)', opsAgoText(lastGov),
                   lastGov ? govOk : null,
                   lastGov ? '회사 PC 16:30, 회사 PC가 꺼진 날은 lampmanH-pc가 17:15에 대신(#265-보론2) · 근무시간 기준 판정 — 새 예고 없어도 정상' : '회사 PC 16:30 스케줄러 (heartbeat 대기)');
    rows += opsRow('└ 입법예고 최근 새 항목', opsAgoText(lastLaw), null, '매칭되는 새 입법예고가 드물어 간격 큼(정상)');
    rows += opsRow('본문 재수집 (마지막 실행)', opsAgoText(lastRefetch), null,
                   lastRefetch ? ('회사 PC 10분마다, 꺼져 있으면 lampmanH-pc가 대신 · 최근 결과: ' + hbNote('last_refetch_run')) : '본문 재수집 (실행 기록 대기)');
    // lampmanH-pc 자동 대체(standby_run.py, #265-보론2) — 회사 PC가 돌았으면 건너뛰고 기록만 남긴다. 10분마다 찍히므로
    // 1시간 넘게 없으면 대체 PC가 멈춘 것(밤·주말 대신 돌 PC가 없음). 워치독 대상은 아니다 — 이 행이 감시 창.
    var lastStandby = hbTime('last_standby_refetch');
    if (lastStandby) {
      var chainNote = hbNote('last_standby_chain');
      rows += opsRow('└ lampmanH-pc 자동 대체 (마지막 확인)', opsAgoText(lastStandby), hoursAgo(lastStandby) < 1,
                     '재수집: ' + hbNote('last_standby_refetch') +
                     (chainNote ? (' · 정부 체인(' + opsAgoText(hbTime('last_standby_chain')) + '): ' + chainNote) : ''));
    }
    // 방미통위 회의 의사일정·위원회 결과 (kmcc_meeting.py, Actions 매시 :17 뉴스 뒤 단계 — #154).
    // watchdog_scan 은 아직 이 키를 안 본다(2주 안정 뒤 추가 검토) — 이 행이 유일한 감시 창이다.
    var lastKmcc = hbTime('last_kmcc_meeting_run');
    rows += opsRow('방미통위 회의·결과 수집 (마지막 실행)', opsAgoText(lastKmcc),
                   lastKmcc ? (hoursAgo(lastKmcc) < 3) : null,
                   lastKmcc ? ('최근 결과: ' + hbNote('last_kmcc_meeting_run')) : 'Actions 매시 (heartbeat 대기)');
    // 법적 용어 정의 재추출 (law_terms_sync.py, law_crawl.yml 11:00 마지막 단계 — #156). watchdog_scan 미감시, 이 행이 감시 창.
    var lastLT = hbTime('last_law_terms_sync');
    rows += opsRow('법적 용어 정의 추출 (마지막 실행)', opsAgoText(lastLT),
                   lastLT ? (hoursAgo(lastLT) < 30 && hbNote('last_law_terms_sync').indexOf('fail=1') < 0) : null,
                   lastLT ? ('최근 결과: ' + hbNote('last_law_terms_sync')) : 'Actions 11:00 law_crawl.yml (heartbeat 대기)');
    rows += opsRow('국회 법안 최근 갱신', opsAgoText(lastBill), null, '매일 10:00');
    rows += opsRow('뉴스 보관 건수', (newsCount != null ? newsCount + '건' : '—'), null, '60일 유지');
    // 오늘 AI 호출 (#152, 관리자만) — 백필·화면 버그로 호출이 폭주해도 재결제 때까지 아무도 몰랐다(#111·#118).
    // 일반(Haiku) 평일 5~30이 정상, 100 초과면 pg_cron이 텔레그램 경보. 토큰은 api_usage(스크립트 기록)에서.
    if (isAdminUser()) {
      try {
        var ai = await sb.rpc('ops_ai_usage_today');
        var a = ai && ai.data;
        if (a && a.ok) {
          var tok = (a.tokens || []).map(function(t) {
            return t.host + ' ' + t.calls + '콜 · 입력 ' + Math.round((t.input_tokens || 0) / 1000) + 'k' +
              (t.cache_read ? ' (캐시 ' + Math.round(t.cache_read / 1000) + 'k)' : '') +
              ' · 출력 ' + Math.round((t.output_tokens || 0) / 1000) + 'k';
          }).join(' / ');
          rows += opsRow('오늘 대시보드 AI 호출', '자문 ' + a.advisory + '회 · 일반 ' + a.general + '회 (어제 ' + a.general_yday + ')',
                         a.general > 100 ? false : true,
                         '일반 평일 5~30 정상 · 100 초과 경보. 스크립트 토큰: ' + (tok || '기록 없음'));
        }
      } catch (e2) { /* 표시용 — 실패해도 패널은 살린다 */ }
    }
    // 봇 지침서 동기화(B-9, #210) — 텔레그램 /ask·인용 검증기는 app_config.system_prompt를, 대시보드는 이 파일을 쓴다.
    // system_prompt.js만 고치고 sync_system_prompt.py를 잊으면 봇만 옛 프롬프트로 돈다(무증상). 행은 RLS로 숨겨져
    // 있어 RPC가 길이·SHA-256만 준다. 같은 대조를 health_watchdog.py(매일 21:30)가 하고 다르면 텔레그램 경고.
    try {
      var sp = await sb.rpc('ops_system_prompt_hash');
      var d = sp && sp.data;
      if (d && typeof SYSTEM_PROMPT === 'string') {
        var buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(SYSTEM_PROMPT));
        var fileHash = Array.from(new Uint8Array(buf)).map(function(b) { return b.toString(16).padStart(2, '0'); }).join('');
        var fileLen = Array.from(SYSTEM_PROMPT).length;   // 코드포인트 수 — DB length()와 같은 기준
        var same = !!(d.ok && d.sha256 === fileHash);
        rows += opsRow('봇 지침서(프롬프트) 동기화',
                       same ? '같음 (' + fileLen.toLocaleString('ko-KR') + '자)'
                            : (d.ok ? '다름 — 파일 ' + fileLen.toLocaleString('ko-KR') + '자 / 봇 ' + (d.len || 0).toLocaleString('ko-KR') + '자' : '봇 지침서 없음'),
                       same,
                       same ? '텔레그램 봇·인용 검증기가 대시보드와 같은 지침서를 씀'
                            : 'python sync_system_prompt.py 실행 필요 (대시보드 캐시가 옛 파일이면 새로고침 후 다시 확인)');
      }
    } catch (e3) { /* 표시용 */ }

    el.innerHTML =
      '<div style="display:flex;align-items:center;gap:8px;margin-bottom:10px">' +
        '<button class="btn" style="font-size:11px;padding:3px 10px" onclick="loadOpsStatus()"><i class="ti ti-refresh"></i> 새로고침</button>' +
        '<span style="font-size:11px;color:#9ca3af;margin-left:auto">' + new Date().toLocaleString('ko-KR') + ' 기준</span>' +
      '</div>' +
      '<div style="background:#fff;border:1px solid #eee;border-radius:8px;padding:4px 14px">' + rows + '</div>' +
      '<div id="ops-kb-quality" style="background:#fff;border:1px solid #eee;border-radius:8px;padding:12px 14px;margin-top:12px">' +
        '<div style="font-weight:700;font-size:13px;margin-bottom:6px">📚 KB 품질</div>' +
        '<p style="color:#9ca3af;font-size:12px;margin:0">불러오는 중…</p>' +
      '</div>' +
      '<p style="font-size:11px;color:#9ca3af;margin-top:10px">※ ✅ 정상 · ⚠️ 점검 권장. "뉴스 마지막 입력"은 새 기사가 없으면 자연히 벌어집니다(크롤러가 정상이면 문제 아님).</p>';
    loadKbQualityCard();   // 별도 비동기 — 하트비트 표시를 늦추지 않음
  } catch (e) {
    el.innerHTML = '<p style="color:#dc2626">불러오기 실패: ' + (e && e.message ? e.message : e) + '</p>';
  }
}

// ── KB 품질 카드 (개선⑫) — 뷰 kb_quality_low_docs·kb_quality_article_parse + 임베딩 누락 count
//    실패해도 이 카드에만 "조회 실패"를 표기하고 운영 상태 패널 전체는 살린다.
//    2026-08-03: 뷰가 '문서 종류별 하한(min_chars)'과 '법령류만 조문 검사'를 이미 적용하므로
//    여기서 다시 2천자 같은 획일 기준으로 거르지 않는다. 뷰가 돌려준 행 = 이미 걸러진 후보.
var KB_LOW_ROWS = [];   // '확인함' 버튼이 doc_name을 인덱스로 참조 (따옴표 이스케이프 사고 방지)

async function loadKbQualityCard() {
  var card = document.getElementById('ops-kb-quality');
  if (!card || !sb) return;
  var head = '<div style="font-weight:700;font-size:13px;margin-bottom:6px">📚 KB 품질</div>';
  try {
    var r = await Promise.all([
      sb.from('kb_quality_low_docs').select('doc_name,doc_category,chars,chunks,doc_kind,min_chars'),
      sb.from('kb_quality_article_parse').select('doc_name,total_chunks,parsed_chunks,parse_pct'),
      sb.from('document_chunks').select('id', { count: 'exact', head: true }).is('embedding', null).eq('status', 'current')
    ]);
    if (r[0].error || r[1].error || r[2].error) throw (r[0].error || r[1].error || r[2].error);
    var lowRows = r[0].data || [];
    var parseRows = r[1].data || [];
    var embMissing = (typeof r[2].count === 'number') ? r[2].count : null;
    KB_LOW_ROWS = lowRows;

    var parseBad = parseRows.filter(function(d) { return (d.parse_pct == null ? 0 : d.parse_pct) < 90; });
    // 뷰가 하위 15행 상한이라 상한 도달 시 실제 건수는 더 많을 수 있음 → '+' 표기
    var lowN = lowRows.length + (lowRows.length >= 15 ? '+' : '');
    var parseN = parseBad.length + (parseBad.length >= 15 ? '+' : '');

    function kbLine(name, right, danger, ackIdx) {
      return '<div style="display:flex;gap:8px;align-items:center;justify-content:space-between;padding:4px 0;border-bottom:1px solid #f5f5f5;font-size:12px">' +
             '<span style="flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:#374151">' + escHtml(name) + '</span>' +
             '<span style="white-space:nowrap;font-weight:600;color:' + (danger ? '#dc2626' : '#6b7280') + '">' + right + '</span>' +
             (ackIdx == null ? '' :
               '<button class="btn" style="font-size:10px;padding:1px 6px;white-space:nowrap" ' +
               'title="사람이 확인해 문제없다고 판단 — 목록에서 제외" ' +
               'onclick="ackKbDoc(' + ackIdx + ')">확인함</button>') +
             '</div>';
    }

    var html = head;
    html += '<div style="font-size:12px;color:#374151;margin-bottom:10px">본문 부실(종류별 하한 미달) <b>' + lowN + '건</b> · 조문 인식 90% 미만 <b>' + parseN + '건</b> · 임베딩 누락 <b>' + (embMissing != null ? embMissing : '—') + '건</b></div>';

    html += '<div style="font-weight:600;font-size:12px;color:#6b7280;margin:8px 0 2px">📉 본문 부실 하위</div>';
    if (!lowRows.length) html += '<div style="font-size:12px;color:#9ca3af;padding:4px 0">해당 없음</div>';
    lowRows.slice(0, 8).forEach(function(d, i) {
      var chars = d.chars || 0;
      var lim = d.min_chars || 2000;
      html += kbLine(d.doc_name + (d.doc_category ? ' (' + d.doc_category + ')' : ''),
                     chars.toLocaleString('ko-KR') + '자 / 하한 ' + lim.toLocaleString('ko-KR') +
                     (d.doc_kind ? ' · ' + d.doc_kind : ''),
                     chars < lim * 0.5, i);
    });

    html += '<div style="font-weight:600;font-size:12px;color:#6b7280;margin:10px 0 2px">📑 조문 인식률 하위 (법령·고시류만)</div>';
    if (!parseRows.length) html += '<div style="font-size:12px;color:#9ca3af;padding:4px 0">해당 없음</div>';
    parseRows.slice(0, 8).forEach(function(d) {
      var pct = Math.round(d.parse_pct == null ? 0 : d.parse_pct);
      html += kbLine(d.doc_name, pct + '% (' + (d.parsed_chunks || 0) + '/' + (d.total_chunks || 0) + ')', pct < 50, null);
    });

    html += '<p style="font-size:11px;color:#9ca3af;margin:8px 0 0">※ 하한은 문서 종류별(법령 2,000 · 고시/공고 300 · 보도자료(.md) 800 · PDF·HWP 업로드 2,000자)로 다릅니다. ' +
            '빨간 항목 = 하한의 절반 미만 / 조문 인식 50% 미만 — 원문 재수집·재분할 권장. 조문 검사는 법제처 명명규칙 문서(공고 제외)에만 적용합니다.</p>';
    card.innerHTML = html;
  } catch (e) {
    card.innerHTML = head + '<p style="color:#dc2626;font-size:12px;margin:0">조회 실패' + (e && e.message ? ' — ' + escHtml(e.message) : '') + '</p>';
  }
}

// '확인함' — 사람이 보고 문제없다고 판단한 문서를 kb_quality_ack 에 등재해 목록에서 제외한다.
// 되돌리려면 SQL 로 delete from kb_quality_ack where doc_name = '…' (대시보드에서는 삭제 불가).
async function ackKbDoc(idx) {
  var d = KB_LOW_ROWS[idx];
  if (!d || !sb) return;
  if (!isAdminUser()) { alert('확인함 처리는 관리자만 할 수 있습니다.'); return; }   // DB 규칙 kb_quality_ack_ins_admin(#226)
  if (!confirm('“' + d.doc_name + '”\n\n문제없음으로 확인 처리하여 KB 품질 목록에서 제외할까요?')) return;
  try {
    var res = await sb.from('kb_quality_ack')
      .insert({ doc_name: d.doc_name, note: '대시보드 확인함 (' + (d.chars || 0) + '자, ' + (d.doc_kind || '') + ')' });
    if (res.error) throw res.error;
    loadKbQualityCard();
  } catch (e) {
    alert('확인함 처리 실패: ' + (e && e.message ? e.message : e));
  }
}

// ── 메뉴 개편(2026-08-03): 페이지 → 좌측 네비 data-nav 매핑. 탭·모바일에서 navEl 없이
//    go()가 호출돼도 좌측 네비 활성 표시가 새 계층에 맞게 동기화되도록 한다.
var PAGE_TO_NAV = {
  news: 'monitor', overseas: 'monitor', issuemap: 'issuemap',
  briefing: 'briefing', terms: 'terms',
  chat: 'chat', lawmap: 'lawmap', feedback: 'chat',
  assembly: 'assembly', minutes: 'minutes', people: 'people',
  lawtrack: 'lawrev', diff: 'lawrev',
  law: 'kb', press: 'kb', guide: 'kb', itu: 'kb', custom: 'kb'
};

// 인물 화면은 승인 계정 전용(#279, 2026-10-04 운영자 결정 A안) — 로그인 없이 보이는 의원별 페이지(AI 발언 요약)가
// 「SKT Comm센터」 제목 아래에서 「SKT가 의원을 관리한다」로 읽힐 수 있어 사외판 노출만 내렸다(수집·회의록 화면·사내판은 그대로).
// 메뉴는 data-login-only로 숨기고, 주소(?p=people)·버튼 어느 경로로 와도 go()가 막는다. 실제 관문은 RLS(people_sel = 승인 계정).
// 로그인 확정 전 딥링크는 기본 화면으로 열고 확정 뒤 이어서 연다(세트 딥링크 §11-18과 같은 처리).
// loadPeople·renderPersonStance 등 인물 함수는 사내 콘솔이 그대로 옮겨 쓰므로(port_console_js.py) 게이트를 그 안에 넣지 않는다.
var _peoplePending = false, _peopleAsked = false, _peopleAuthBooted = false;
function _peopleAuthChanged() {
  if (!_peopleAuthBooted) return;
  if (aiReady()) {
    if (_peoplePending) { _peoplePending = false; go('people'); }
    return;
  }
  // 로그아웃·승인 해제 — 받아 둔 명부를 버리고, 인물 화면에 있었으면 기본 화면(관계도)으로.
  // 로그인은 됐는데 프로필 조회만 실패한 때(일시 오류, currentProfile null)는 화면을 그대로 둔다.
  if (!currentUser || currentProfile) {
    _peopleCache = null;
    var pnl = document.getElementById('panel-people');
    if (pnl && pnl.classList.contains('active')) {
      var pb = document.getElementById('people-body');
      if (pb) pb.innerHTML = '';
      go('lawmap');
    }
  }
  if (!_peoplePending || _peopleAsked) return;
  _peopleAsked = true;
  if (!currentUser) { openLoginModal(); _loginNote('인물 화면은 승인된 계정으로 로그인한 뒤 열립니다 — 로그인하면 바로 이어서 엽니다.'); }
  else { _peoplePending = false; alert(aiGateMsg()); }
}

function go(page, navEl, sourceType) {
  // 운영 상태는 로그인 뒤에만(#177) — 주소·버튼 어느 경로로 와도 설정(로그인) 화면으로 보낸다
  if (page === 'opsstatus' && !currentUser) {
    page = 'settings'; navEl = null;
    setTimeout(function() { alert('운영 상태는 로그인 후 볼 수 있습니다.'); }, 50);
  }
  // 인물은 승인 계정 전용(#279) — 화면을 바꾸지 않고 로그인 창(또는 승인 대기 안내)
  if (page === 'people' && !aiReady()) {
    _peoplePending = true; _peopleAsked = false;
    _peopleAuthChanged();
    return;
  }
  document.querySelectorAll('.panel').forEach(function(p) { p.classList.remove('active'); });
  document.querySelectorAll('.nav-item').forEach(function(n) { n.classList.remove('active'); });
  var panel = document.getElementById('panel-' + page);
  if (panel) panel.classList.add('active');
  var navTarget = (navEl && navEl.classList) ? navEl
    : (PAGE_TO_NAV[page] ? document.querySelector('.nav-item[data-nav="' + PAGE_TO_NAV[page] + '"]') : null);
  if (navTarget && navTarget.classList) navTarget.classList.add('active');

  // 뉴스 소스 타입 설정
  if (page === 'news' && sourceType !== undefined) {
    if (sourceType !== currentNewsSourceType) _newsCheckSelected = true;   // F3 — 정부/언론 전환도 목록이 바뀐다
    currentNewsSourceType = sourceType;
  }

  // 상위 그룹 탭 바 (통합 모니터링 / 법령 개정 추적 / 지식베이스)
  renderGroupTabs(page);

  // 상단 바 제목 업데이트
  var newsTitle = currentNewsSourceType === 'gov' ? '정부 보도자료·공지사항 (최근 60일)' : (currentNewsSourceType === 'media' ? '뉴스 (최근 60일)' : '보도자료·뉴스 (최근 60일)');
  var titles = {home:'대시보드', chat:'AI 자문', diff:'법령 개정 추적 — 조문 DIFF', law:'지식베이스 — 법령·고시', guide:'지식베이스 — 실무 안내', lawmap:'법령 관계도', itu:'지식베이스 — ITU-R', press:'지식베이스 — 보도자료', custom:'지식베이스 — 추가지식', terms:'법적·기술 용어', news:newsTitle, briefing:'Daily Briefing', assembly:'국회 법안', minutes:'과방위 회의록', people:'인물 — 과방위 발언·발의 이력', overseas:'해외 규제동향 (최근 60일)', issuemap:'이슈맵', lawtrack:'법령 개정 추적 — 입법예고·개정 현황', settings:'설정', opsstatus:'운영 상태', feedback:'AI 자문 — 답변 피드백'};
  var ttEl = document.getElementById('topbar-title');
  if (ttEl && titles[page]) ttEl.textContent = titles[page];

  // 모바일 하단 네비 동기화
  var pageTobn = {home:'bn-more', chat:'bn-chat', lawmap:'bn-chat', feedback:'bn-chat', law:'bn-law', guide:'bn-law', itu:'bn-law', press:'bn-law', custom:'bn-law', terms:'bn-monitor', news:'bn-monitor', briefing:'bn-monitor', assembly:'bn-bills', minutes:'bn-bills', people:'bn-bills', overseas:'bn-monitor', issuemap:'bn-monitor', lawtrack:'bn-bills', diff:'bn-bills', settings:'bn-more', opsstatus:'bn-more'};
  if (pageTobn[page]) setBottomNav(pageTobn[page]);

  if (page === 'news') loadNews();
  if (page === 'briefing') loadBriefing();
  if (page === 'settings') loadSettingsUI();
  if (page === 'press') loadPressFromSupabase();
  if (page === 'terms') switchTermsTab(_termsTab);   // 기본 탭 = 법적 용어 정의 (#156)
  if (page === 'law') loadKbDocs();
  if (page === 'guide') loadGuideDocs();
  if (page === 'lawmap') loadLawMap();
  if (page === 'assembly') loadAssemblyBills();
  if (page === 'minutes') loadAssemblyMinutes();
  if (page === 'people') loadPeople();
  if (page === 'overseas') loadOverseasNews();
  if (page === 'issuemap') loadIssueMap();
  if (page === 'lawtrack') loadLawTrack();
  if (page === 'diff') _lawDiffsLoadPromise = loadLawDiffs();   // 국회 법안 → DIFF 딥링크가 await할 수 있게 Promise 보관
  if (page === 'opsstatus') loadOpsStatus();
  if (page === 'feedback') loadFeedbackList();
}

// ════════════════════════════════════════════
//  상위 그룹 탭 바 — 메뉴 개편(2026-08-03) 공용 컴포넌트
//  기존 패널·로드 함수는 무수정: 탭 클릭 = 기존 go() 라우팅 호출
// ════════════════════════════════════════════
var PANEL_GROUP_OF = { news:'monitor', overseas:'monitor', lawtrack:'lawrev', diff:'lawrev', law:'kb', press:'kb', guide:'kb', itu:'kb', custom:'kb', chat:'advisory', feedback:'advisory' };
var GROUP_TABS = {
  // 답변 피드백은 운영자 전용 화면이라 사이드바(9항목)에 올리지 않고 AI 자문의 하위 탭으로 둔다
  // — 메뉴 개편(2026-08-03) 원칙: 하위 화면은 그룹 탭 바로.
  advisory: [
    { key: 'chat',     label: 'AI 자문',    on: "go('chat',null)" },
    { key: 'feedback', label: '답변 피드백', on: "go('feedback',null)" }
  ],
  monitor: [
    { key: 'media',    label: '뉴스',              on: "go('news',null,'media')" },
    { key: 'gov',      label: '정부 보도자료·공지', on: "go('news',null,'gov')" },
    { key: 'overseas', label: '해외 규제동향',      on: "go('overseas',null)" }
  ],
  lawrev: [
    { key: 'lawtrack', label: '입법예고·개정 현황', on: "go('lawtrack',null)" },
    { key: 'diff',     label: '조문 DIFF',          on: "go('diff',null)" }
  ],
  kb: [
    { key: 'law',    label: '법령·고시', on: "go('law',null)" },
    { key: 'press',  label: '보도자료',  on: "go('press',null)" },
    { key: 'guide',  label: '실무 안내', on: "go('guide',null)" },
    { key: 'itu',    label: 'ITU-R',    on: "go('itu',null)" },
    { key: 'custom', label: '추가지식',  on: "go('custom',null)" }
  ]
};

function _activeGroupTabKey(group, page) {
  if (group === 'monitor') return page === 'overseas' ? 'overseas' : (currentNewsSourceType === 'gov' ? 'gov' : 'media');
  return page;
}

function renderGroupTabs(page) {
  var group = PANEL_GROUP_OF[page];
  if (!group) return;
  var panel = document.getElementById('panel-' + page);
  if (!panel) return;
  var bar = (panel.firstElementChild && panel.firstElementChild.classList.contains('group-tabbar'))
    ? panel.firstElementChild : null;
  if (!bar) {
    bar = document.createElement('div');
    bar.className = 'group-tabbar';
    bar.style.cssText = 'display:flex;align-items:center;gap:2px;margin-bottom:14px;border-bottom:1px solid var(--border);overflow-x:auto';
    panel.insertBefore(bar, panel.firstChild);
  }
  var act = _activeGroupTabKey(group, page);
  // 답변 피드백은 관리자 전용이라 비관리자에겐 탭 자체를 노출하지 않는다
  bar.innerHTML = GROUP_TABS[group].filter(function(t) {
    return t.key !== 'feedback' || isAdminUser();
  }).map(function(t) {
    var on = t.key === act;
    return '<div onclick="' + t.on + '" tabindex="0" role="button" aria-pressed="' + (on ? 'true' : 'false') + '" style="padding:7px 14px;font-size:12px;cursor:pointer;white-space:nowrap;margin-bottom:-1px;'
      + (on ? 'color:var(--accent);border-bottom:2px solid var(--accent);font-weight:600'
            : 'color:var(--text-secondary);border-bottom:2px solid transparent')
      + '">' + t.label + '</div>';
  }).join('')
  // AI 자문 화면의 「자문 이력·전체화면」은 탭 바 오른쪽에 — 자문 영역 안에 두면 한 줄을 먹는다(2026-09-19)
  + (page === 'chat'
      ? '<div style="margin-left:auto;display:flex;gap:6px;align-items:center;padding-bottom:4px;flex-shrink:0">'
        + '<button class="btn" onclick="newChat()" title="대화를 비우고 새 주제로 시작 (앞선 질문·답은 자문 이력에 남음)"><i class="ti ti-plus"></i>새 대화</button>'
        + '<button class="btn" onclick="openChatHistory()" title="지난 질문·답변 다시 보기 — 본인 / 팀장은 팀 전체 / 관리자는 모든 사람(#305)"><i class="ti ti-history"></i>자문 이력</button>'
        + '<button class="btn fs-btn" onclick="toggleFullscreen(\'chat-wrap\')" title="이 화면만 전체화면 (Esc로 종료)"><i class="ti ti-maximize"></i>전체화면</button>'
        + '</div>'
      : '');
}

// ════════════════════════════════════════════
//  상단바 상태등 — loadOpsStatus의 system_health 판정을 재사용한 경량 버전
//  임계는 loadOpsStatus와 동일 규약: crawl 1.5h / gov_notice 근무시간 기준(pcHeartbeatOk, #265). 초과·부재 시 빨강.
// ════════════════════════════════════════════
async function refreshOpsLight() {
  var els = document.querySelectorAll('.ops-light');
  if (!els.length || !sb) return;
  var ok = null;
  try {
    var resp = await sb.from('system_health').select('key,updated_at');
    if (resp.error) throw resp.error;
    var hb = {};
    (resp.data || []).forEach(function(row) { hb[row.key] = row.updated_at; });
    var hoursAgo = function(iso) { return iso ? (Date.now() - new Date(iso).getTime()) / 3600000 : Infinity; };
    ok = hoursAgo(hb['last_crawl_run']) < 1.5 && await pcHeartbeatOk('last_gov_notice_run', hb['last_gov_notice_run'], 25);
  } catch (e) { ok = null; }
  els.forEach(function(el) {
    if (ok === null) { el.innerHTML = '⚪ <span>확인중</span>'; el.title = '상태 조회 실패 — 클릭해 운영 상태 확인'; return; }
    el.innerHTML = ok ? '🟢 <span>정상</span>' : '🔴 <span>점검</span>';
    el.title = ok ? '크롤러 정상 실행 중 — 클릭하면 운영 상태' : '크롤러 실행 지연 감지 — 클릭해 운영 상태 확인';
  });
}

function setBottomNav(activeId) {
  document.querySelectorAll('.bottom-nav-item').forEach(function(b) { b.classList.remove('active'); });
  var el = document.getElementById(activeId);
  if (el) el.classList.add('active');
}

function showMobileSubMenu(id) {
  var el = document.getElementById(id);
  if (el) { el.style.display = 'block'; }
}

function closeMobileSubMenu(id) {
  var el = document.getElementById(id);
  if (el) { el.style.display = 'none'; }
}

// ════════════════════════════════════════════
//  보도자료 — Supabase document_chunks 검색
// ════════════════════════════════════════════
let pressData = null;
var currentPressAgency = '전체';  // 지식베이스 보도자료 기관 탭 상태
var PRESS_AGENCY_TABS = ['전체', '과기정통부', '전파연구원', '방통위', '전파관리소', 'ETRI', 'KISDI'];

// doc_name('{기관}_보도자료_{YYYY}.md')에서 기관 슬러그 추출 — 미지의 접두는 그대로 반환(깨지지 않게)
function pressAgencyOf(docName) {
  var name = docName || '';
  var i = name.indexOf('_보도자료_');
  if (i > 0) return name.substring(0, i);
  return '기타';
}

async function loadPressJSON() {
  var listEl = document.getElementById('press-list');
  if (listEl) listEl.innerHTML = '<div style="padding:20px;text-align:center;color:#aaa">로딩 중...</div>';

  if (!sb) { if (listEl) listEl.innerHTML = '<div style="padding:20px;color:#f66">Supabase 미연결</div>'; return; }

  try {
    // 0) 목록 전용 RPC press_index() — '##'로 시작하는 줄만 [doc_name, 줄]로 받아 온다(§4-3-2, #221).
    //    청크 id·줄 순서 그대로라 아래 제목 파싱(정규식·첫 등장 중복 제거)이 종전과 같은 결과를 낸다.
    //    jsonb 한 값으로 받는 이유: 표 반환 RPC도 PostgREST 1,000행 상한에 잘린다(보도자료 1,142줄).
    //    종전 경로(본문 청크 1,141개·1.56MB JSON)는 RPC가 없거나 실패할 때의 폴백으로 남긴다
    //    (사내판 ported.js 의 sb 심에는 이 RPC가 없으므로 폴백이 그대로 동작해야 한다).
    //    ⚠️ 섹션 머리 형식('## YYMMDD 제목')을 바꾸면 DB 함수 press_index·doc_sections도 같이 고칠 것.
    var titleChunks = [];
    var queryErr    = null;
    var pageStart   = 0;
    var viaRpc = false;
    try {
      var ir = await sb.rpc('press_index');
      if (!ir.error && Array.isArray(ir.data) && ir.data.length) {
        titleChunks = ir.data.map(function(r) { return { doc_name: r[0], content: r[1] }; });
        viaRpc = true;
      }
    } catch (e) { /* 폴백 */ }
    // 1) (폴백) 보도자료 전체 청크 조회 — ## YYMMDD 패턴 포함 청크만 ({n} 대신 명시적 반복)
    // 주의: Supabase는 요청당 최대 1,000행이라 .limit(2000)도 1,000에서 잘린다(무정렬이면
    // 어떤 1,000이 올지도 임의 → 최근분 누락). 백필로 6기관 1,100+섹션이 되면서 실제로
    // 발생 — 반드시 order+range 페이징으로 전량 수집 (2026-08-02, #53)
    while (!viaRpc) {
      var resp = await sb
        .from('document_chunks')
        .select('doc_name, content')
        .eq('doc_category', '보도자료')
        // PostgREST의 정규식 연산자는 'match'(~에 해당) — '~'를 그대로 넘기면 PGRST100 파싱 실패로
        // 항상 폴백(전량 6,000+청크·4MB+)에 빠진다. 실측: match는 1,035청크·2요청으로 축소 (#61)
        .filter('content', 'match', '## [0-9][0-9][0-9][0-9][0-9][0-9]')
        .order('id')
        .range(pageStart, pageStart + 999);
      if (resp.error) { queryErr = resp.error; break; }
      titleChunks = titleChunks.concat(resp.data || []);
      if (!resp.data || resp.data.length < 1000) break;
      pageStart += 1000;
    }

    console.log('[보도자료] 쿼리 결과:', titleChunks ? titleChunks.length + '개 청크' : '없음', queryErr || '');

    // 정규식 필터가 지원되지 않으면 doc별 chunk_index=0만 조회 (각 파일 첫 청크에 목차 포함)
    if (queryErr || !titleChunks || titleChunks.length === 0) {
      console.warn('[보도자료] 정규식 필터 실패, chunk_index=0 폴백:', queryErr);
      // 각 doc의 모든 청크를 doc_name 순 정렬로 가져와 2026 포함 보장
      var results = [];
      // chunk_index=0 행만 조회하면 doc당 1행 → 수십 행으로 limit 초과 없음
      var docResp = await sb
        .from('document_chunks')
        .select('doc_name')
        .eq('doc_category', '보도자료')
        .eq('chunk_index', 0)
        .order('doc_name');
      var docNames = (docResp.data || []).map(function(r){ return r.doc_name; });
      for (var di = 0; di < docNames.length; di++) {
        // 문서 하나가 2,000청크를 넘을 수 있어(과기정통부) 여기도 range 페이징
        var docStart = 0;
        while (true) {
          var cr = await sb
            .from('document_chunks')
            .select('doc_name, content')
            .eq('doc_category', '보도자료')
            .eq('doc_name', docNames[di])
            .order('chunk_index')
            .range(docStart, docStart + 999);
          results = results.concat(cr.data || []);
          if (!cr.data || cr.data.length < 1000) break;
          docStart += 1000;
        }
      }
      titleChunks = results;
      console.log('[보도자료] doc별 폴백 결과:', titleChunks.length + '개 청크');
    }

    // 2) 제목 파싱
    var titleMap = {};
    var releases = [];

    titleChunks.forEach(function(chunk) {
      var lines = (chunk.content || '').split('\n');
      lines.forEach(function(line) {
        var m = line.match(/^##\s+(\d{6})\s*(.+)/);
        if (!m) return;
        var yymmdd   = m[1];
        var rawTitle = m[2].trim()
          .replace(/^(석간|조간)\s*/g, '')
          .replace(/^\(보도\)\s*/g,   '')
          .replace(/\s*\(수정\)\s*$/g, '')
          .replace(/^\[.*?\]\s*/g,    '')
          .trim();
        if (!rawTitle || rawTitle.length < 4) return;

        var yy   = parseInt(yymmdd.substring(0, 2), 10);
        var yyyy = '20' + (yy < 10 ? '0' + yy : '' + yy);
        var dateStr = yyyy + '-' + yymmdd.substring(2, 4) + '-' + yymmdd.substring(4, 6);
        var key  = dateStr + '_' + rawTitle.substring(0, 30);
        if (titleMap[key]) return;
        titleMap[key] = true;
        releases.push({ title: rawTitle, date: dateStr, doc_name: chunk.doc_name, agency: pressAgencyOf(chunk.doc_name) });
      });
    });

    releases.sort(function(a, b) { return b.date.localeCompare(a.date); });
    pressData = releases;

    // 3) 통계 — 연도별 건수 (청크가 아닌 보도자료 건수)
    var cnt = { total: releases.length, '2026': 0, '2025': 0, old: 0 };
    releases.forEach(function(r) {
      var y = r.date.substring(0, 4);
      if (y === '2026')      cnt['2026']++;
      else if (y === '2025') cnt['2025']++;
      else                   cnt.old++;
    });

    console.log('[보도자료] 파싱 결과:', cnt);

    var e;
    e = document.getElementById('ps-total'); if (e) e.textContent = cnt.total;
    e = document.getElementById('ps-2026');  if (e) e.textContent = cnt['2026'];
    e = document.getElementById('ps-2025');  if (e) e.textContent = cnt['2025'];
    e = document.getElementById('ps-old');   if (e) e.textContent = cnt.old;

    // stat-sub 텍스트도 "건"으로 (HTML 기본값 유지되므로 생략 가능)

    // 상단 출처 문구 동적 갱신 ("원본 파일 136개" 하드코딩 대체)
    var srcLine = document.getElementById('press-source-line');
    if (srcLine) srcLine.textContent = '보도자료 ' + cnt.total + '건 · 6개 기관 · 매일 17시 자동 수집 · 영구 누적';

    // 기관 탭·검색어 필터를 반영해 렌더
    filterPressList();

  } catch(err) {
    console.error('보도자료 로드 오류:', err);
    if (listEl) listEl.innerHTML = '<div style="padding:20px;color:#f66">오류: ' + (err.message || err) + '</div>';
  }
}

function renderPressList(list) {
  var el = document.getElementById('press-list');
  if (!el) return;

  if (!list || list.length === 0) {
    el.innerHTML = '<div style="padding:20px;text-align:center;color:#aaa">표시할 보도자료가 없습니다.</div>';
    return;
  }

  var groups = {};
  list.forEach(function(item) {
    var y = item.date.substring(0, 4);
    if (!groups[y]) groups[y] = [];
    groups[y].push(item);
  });

  var years = Object.keys(groups).sort(function(a, b) { return b - a; });
  var html = '';

  years.forEach(function(year) {
    var items = groups[year];
    html += '<div style="margin-bottom:20px">';
    html += '<div style="font-size:12px;font-weight:700;color:#888;letter-spacing:1px;' +
            'margin-bottom:8px;padding-bottom:4px;border-bottom:1px solid #2a2a3a">' +
            year + '년 (' + items.length + '건)</div>';
    html += '<div style="display:flex;flex-direction:column;gap:4px">';
    items.forEach(function(item) {
      var dateLabel = item.date.substring(5);
      // onclick 인자: JS 문자열 이스케이프(\\, \') 후 속성 전체를 HTML 이스케이프 — 외부 유래 제목의 속성 탈출·스크립트 주입 차단 (#61)
      var jsTitle = escHtml(String(item.title).replace(/\\/g,'\\\\').replace(/'/g,"\\'"));
      var jsDoc   = escHtml(String(item.doc_name || '').replace(/\\/g,'\\\\').replace(/'/g,"\\'"));
      var agencyTag = item.agency
        ? '<span style="flex-shrink:0;font-size:10px;color:#8888aa;border:1px solid #33334a;border-radius:4px;padding:0 5px;margin-top:2px;white-space:nowrap">' + escHtml(item.agency) + '</span>'
        : '';
      html += '<div class="press-item" ' +
        'style="display:flex;align-items:flex-start;gap:8px;padding:5px 8px;' +
        'border-radius:6px;cursor:pointer;background:#1a1a2a" ' +
        'onclick="openPressDetail(\'' + jsTitle + '\',\'' + item.date + '\',\'' + jsDoc + '\')" ' +
        'onmouseover="this.style.background=\'#22223a\'" ' +
        'onmouseout="this.style.background=\'#1a1a2a\'">' +
        '<span style="flex-shrink:0;font-size:11px;color:#6c757d;width:36px;margin-top:2px">' + dateLabel + '</span>' +
        agencyTag +
        '<span style="font-size:13px;color:#d0d0e0;line-height:1.4">' + escHtml(item.title) + '</span>' +
        '</div>';
    });
    html += '</div></div>';
  });

  el.innerHTML = html;
}


// document_chunks(doc_name)에서 '## YYMMDD 제목' 섹션 하나를 찾아 정리된 텍스트와 원문 URL을 돌려준다.
// 보도자료 상세(openPressDetail)와 회의록 상세(openMinuteDetail)가 공유. (2026-09-04 분리)
// 반환: { text, srcUrl } | null(문서 청크 없음) | { text: null }(섹션 못 찾음)
async function fetchPressSection(title, date, docName) {
  // '2026-01-15' → '260115'
  var yymmdd = date.replace(/-/g, '').substring(2);

  // 0) 그 날짜 섹션만 서버에서 잘라 받는다(doc_sections RPC, §4-3-2, #221) — 문서 전체(최대 1,958청크·2.7MB)를
  //    받지 않는다. RPC가 없거나 0건이면 아래 종전 경로(문서 전체 → 제목 폴백 포함)로 간다.
  var chunks = [];
  try {
    var ds = await sb.rpc('doc_sections', { p_doc: docName, p_ymd: yymmdd });
    if (!ds.error && Array.isArray(ds.data) && ds.data.length) {
      // jsonb 문자열 배열(섹션 순서). 섹션들을 이어 붙이면 아래 분리·제목 대조 로직이 그대로 돈다.
      chunks = ds.data.map(function(s, i) { return { chunk_index: i, content: (i ? '\n' : '') + s }; });
    }
  } catch (e) { /* 폴백 */ }

  // 문서 하나가 2,000청크를 넘을 수 있어(과기정통부 백필) 500 limit → range 페이징 (#53)
  var pageStart = 0;
  var gotSections = chunks.length > 0;   // 폴백 페이징 중에 chunks 가 차도 루프가 끊기지 않도록 별도 플래그
  while (!gotSections) {
    var cr = await sb.from('document_chunks')
      .select('chunk_index, content')
      .eq('doc_name', docName)
      .order('chunk_index')
      .range(pageStart, pageStart + 999);
    if (cr.error) break;
    chunks = chunks.concat(cr.data || []);
    if (!cr.data || cr.data.length < 1000) break;
    pageStart += 1000;
  }

  if (chunks.length === 0) return null;

  // 전체 텍스트 합치기 (청킹은 개행 경계라 join('')이 원문 그대로 복원)
  var fullText = chunks.map(function(c) { return c.content; }).join('');

  // ## YYMMDD 경계로 섹션 분리
  var sections = fullText.split(/(?=^## \d{6})/m);

  // 해당 날짜 + 제목이 함께 맞는 섹션 우선 (같은 날 여러 건이면 날짜만으론 오표시 — #53)
  var titleKey = (title || '').replace(/\s+/g, '').substring(0, 12).toLowerCase();
  var targetSection = null;
  var dateOnlyMatch = null;
  for (var i = 0; i < sections.length; i++) {
    if (!new RegExp('^## ' + yymmdd).test(sections[i])) continue;
    if (!dateOnlyMatch) dateOnlyMatch = sections[i];
    var headerLine = (sections[i].split('\n')[0] || '').replace(/\s+/g, '').toLowerCase();
    if (titleKey && headerLine.indexOf(titleKey) !== -1) {
      targetSection = sections[i];
      break;
    }
  }
  if (!targetSection) targetSection = dateOnlyMatch;

  if (!targetSection) {
    // 제목으로 검색 폴백
    targetSection = sections.find(function(s) {
      return s.toLowerCase().indexOf(title.toLowerCase().substring(0, 10)) !== -1;
    }) || null;
  }

  if (!targetSection) return { text: null, srcUrl: null };

  // 불필요한 이미지 설명, 중복 제목 라인 정리
  var cleaned = targetSection
    .replace(/그림입니다\.\n원본 그림의 이름:[^\n]+\n원본 그림의 크기:[^\n]+/g, '')
    .replace(/^# \d{6}[^\n]*\n/m, '')  // # YYMMDD 중복 제목 제거
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  // 수집 시 저장해 둔 '(원문: URL)' 추출 — 본문에서는 빼고 상단 버튼으로 노출 (#53)
  var srcUrl = null;
  var srcMatch = cleaned.match(/\(원문:\s*(https?:[^\s)]+)\)/);
  if (srcMatch) {
    srcUrl = srcMatch[1];
    cleaned = cleaned.replace(/\(원문:\s*https?:[^\s)]+\)\s*/g, '').trim();
  }

  return { text: cleaned, srcUrl: srcUrl };
}

// 섹션 텍스트의 간단한 마크다운 → HTML 변환 (이스케이프 포함). 보도자료 본문·회의록 발췌 원문 공용.
function pressTextToHtml(cleaned) {
  return cleaned
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/^## (.+)$/gm, '<h3 style="color:var(--accent-purple);font-size:14px;margin:16px 0 6px">$1</h3>')
    .replace(/^### (.+)$/gm, '<h4 style="color:var(--text-primary);font-size:13px;margin:12px 0 4px;font-weight:600">$1</h4>')
    .replace(/^- (.+)$/gm, '<li style="margin:2px 0">$1</li>')
    .replace(/(<li[^>]*>.*<\/li>\n?)+/g, function(m){ return '<ul style="padding-left:20px;margin:6px 0">' + m + '</ul>'; })
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    .replace(/\n/g, '<br>');
}

async function openPressDetail(title, date, docName) {
  var modal  = document.getElementById('press-detail-modal');
  var titleEl = document.getElementById('press-detail-title');
  var dateEl  = document.getElementById('press-detail-date');
  var bodyEl  = document.getElementById('press-detail-body');
  if (!modal) return;

  titleEl.textContent = title;
  dateEl.textContent  = date;
  bodyEl.innerHTML = '<div style="text-align:center;padding:30px;color:#aaa">불러오는 중...</div>';
  modal.style.display = 'flex';

  try {
    var sec = await fetchPressSection(title, date, docName);

    if (!sec) {
      bodyEl.innerHTML = '<div style="color:#f66;padding:20px">내용을 찾을 수 없습니다.</div>';
      return;
    }
    if (sec.text == null) {
      bodyEl.innerHTML = '<div style="color:#f66;padding:20px">해당 보도자료 내용을 찾을 수 없습니다.</div>';
      return;
    }

    var srcUrl = sec.srcUrl;

    // 간단한 마크다운 → HTML 변환
    var html = pressTextToHtml(sec.text);

    if (srcUrl) {
      // 원문 페이지에는 첨부(HWPX/PDF)도 있어 그림·인포그래픽까지 확인 가능 (스킴은 위 정규식이 https?:로 한정)
      html = '<div style="margin-bottom:12px"><a href="' + escHtml(srcUrl)
           + '" target="_blank" rel="noopener" class="btn" style="font-size:12px;text-decoration:none">'
           + '<i class="ti ti-external-link"></i> 원문 보기 (기관 사이트 · 첨부 포함)</a></div>' + html;
    }

    bodyEl.innerHTML = html;

  } catch(e) {
    bodyEl.innerHTML = '<div style="color:#f66;padding:20px">오류: ' + (e.message || e) + '</div>';
  }
}

function closePressDetail() {
  var modal = document.getElementById('press-detail-modal');
  if (modal) modal.style.display = 'none';
}

async function filterPressList() {
  if (!pressData) return;
  var list = pressData;
  // 1) 기관 탭 필터
  if (currentPressAgency !== '전체') {
    list = list.filter(function(item) { return item.agency === currentPressAgency; });
  }
  // 2) 검색어 필터
  var q = (document.getElementById('press-search-input') || {}).value || '';
  if (q.trim()) {
    var lower = q.toLowerCase();
    list = list.filter(function(item) {
      return item.title.toLowerCase().includes(lower) ||
             (item.doc_name || '').toLowerCase().includes(lower) ||
             item.date.includes(lower);
    });
  }
  renderPressList(list);
}

// 지식베이스 보도자료 기관 탭 클릭
function filterPressAgency(el, agency) {
  currentPressAgency = agency;
  document.querySelectorAll('#press-agency-tabs .tag').forEach(function(t) { t.classList.remove('selected'); });
  if (el && el.classList) el.classList.add('selected');
  filterPressList();
}

function loadPressFromSupabase() { loadPressJSON(); }

// ── 수집 키워드 관리 (app_config key='press_keywords') ─────────────
// 보도자료 크롤러가 매일 17시 수집 시 참조하는 키워드 목록을 대시보드에서 편집한다.
var _pressKeywords = [];      // 편집 중인 키워드 배열
var _pkLoaded = false;        // 최초 열림 시 1회만 로드

function togglePressKeywordCard() {
  var body = document.getElementById('pk-body');
  var icon = document.getElementById('pk-toggle-icon');
  if (!body) return;
  var open = body.style.display === 'none';
  body.style.display = open ? 'block' : 'none';
  if (icon) icon.style.transform = open ? 'rotate(180deg)' : '';
  if (open && !_pkLoaded) loadPressKeywords();
}

function _pkShowMsg(text, isError) {
  var el = document.getElementById('pk-msg');
  if (!el) return;
  if (!text) { el.style.display = 'none'; el.textContent = ''; return; }
  el.style.display = 'block';
  el.textContent = text;
  el.style.color = isError ? '#ef4444' : '#22c55e';
}

async function loadPressKeywords() {
  var chipsEl = document.getElementById('pk-chips');
  if (chipsEl) chipsEl.innerHTML = '<span style="font-size:12px;color:var(--text-tertiary)">불러오는 중...</span>';
  _pkShowMsg('');
  if (!sb) { _pkShowMsg('Supabase 미연결 — 키워드를 불러올 수 없습니다.', true); if (chipsEl) chipsEl.innerHTML = ''; return; }
  try {
    var resp = await sb.from('app_config').select('value').eq('key', 'press_keywords').limit(1);
    if (resp.error) throw resp.error;
    var raw = (resp.data && resp.data[0]) ? resp.data[0].value : null;
    var arr = [];
    if (raw) {
      try { arr = JSON.parse(raw); } catch(pe) { console.warn('press_keywords JSON 파싱 실패:', pe); }
    }
    _pressKeywords = Array.isArray(arr) ? arr.filter(function(k) { return typeof k === 'string' && k.trim(); }) : [];
    _pkLoaded = true;
    renderPressKeywordChips();
  } catch(e) {
    if (chipsEl) chipsEl.innerHTML = '';
    _pkShowMsg('키워드 불러오기 실패: ' + (e.message || e), true);
  }
}

function renderPressKeywordChips() {
  var el = document.getElementById('pk-chips');
  if (!el) return;
  if (!_pressKeywords.length) {
    el.innerHTML = '<span style="font-size:12px;color:var(--text-tertiary)">등록된 키워드가 없습니다. 아래에서 추가하세요.</span>';
    return;
  }
  el.innerHTML = _pressKeywords.map(function(kw, i) {
    var safe = kw.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    return '<span class="tag" style="cursor:default;display:inline-flex;align-items:center;gap:5px">' + safe +
      '<span onclick="removePressKeyword(' + i + ')" title="삭제" ' +
      'style="cursor:pointer;font-weight:700;opacity:.6;line-height:1">&times;</span></span>';
  }).join('');
}

function addPressKeyword() {
  var inp = document.getElementById('pk-new-input');
  if (!inp) return;
  var kw = (inp.value || '').trim();
  if (!kw) return;
  if (_pressKeywords.indexOf(kw) !== -1) { _pkShowMsg('이미 있는 키워드입니다: ' + kw, true); return; }
  _pressKeywords.push(kw);
  inp.value = '';
  _pkShowMsg('');
  renderPressKeywordChips();
}

function removePressKeyword(idx) {
  _pressKeywords.splice(idx, 1);
  _pkShowMsg('');
  renderPressKeywordChips();
}

async function savePressKeywords(btn) {
  if (!sb) { _pkShowMsg('Supabase 미연결 — 저장할 수 없습니다.', true); return; }
  // 관리자 전용(#169-보론2). 종전에는 app_config 쓰기 정책이 anon 에 열려 있어 누구나 보도자료
  // 수집 키워드를 덮어쓸 수 있었다. 실제 관문은 app_config UPDATE 정책(is_admin())이고 여기는 안내용.
  if (typeof isAdminUser !== 'function' || !isAdminUser()) {
    _pkShowMsg('보도자료 키워드 수정은 관리자만 할 수 있습니다.', true); return;
  }
  if (btn) btn.disabled = true;
  _pkShowMsg('저장 중...');
  try {
    var resp = await sb.from('app_config').upsert(
      { key: 'press_keywords', value: JSON.stringify(_pressKeywords) },
      { onConflict: 'key' }
    );
    if (resp.error) throw resp.error;
    _pkShowMsg('저장됨 — 다음 수집(매일 17시)부터 적용');
  } catch(e) {
    _pkShowMsg('저장 실패: ' + (e.message || e), true);
  } finally {
    if (btn) btn.disabled = false;
  }
}

// ════════════════════════════════════════════
//  (제거됨 2026-09-09, #141) 기술 용어 자동 추출·상세 백필 — 브라우저 경로 폐지.
//  이제 매일 05:00 KST GitHub Actions(term_extract.yml: term_extract.py → backfill_term_details.py --limit 10)가
//  무인으로 돈다. 브라우저는 용어 관련 AI를 스스로 부르지 않는다(관리자의 '↺ 재생성'만 남음).
// ════════════════════════════════════════════

// ════════════════════════════════════════════
//  추가 지식 — UI 함수 (패널 탭 전환 / 저장 / 목록 렌더)
// ════════════════════════════════════════════
var _editingCustomId = null; // null이면 신규 입력, 숫자면 수정 중인 항목 id

function switchCustomTab(tab) {
  document.getElementById('custom-tab-input').style.display = tab === 'input' ? '' : 'none';
  document.getElementById('custom-tab-list').style.display  = tab === 'list'  ? '' : 'none';
  document.getElementById('ctab-input').classList.toggle('active', tab === 'input');
  document.getElementById('ctab-list').classList.toggle('active',  tab === 'list');
  if (tab === 'list') renderCustomKnowledgeList();
}

function setCustomEditMode(id) {
  _editingCustomId = id;
  var banner = document.getElementById('ck-edit-banner');
  var saveBtn = document.getElementById('ck-save-btn');
  var cancelBtn = document.getElementById('ck-cancel-btn');
  if (id) {
    if (banner) { banner.style.display = ''; banner.textContent = '✏️ 수정 모드 — 내용을 변경한 뒤 저장하세요.'; }
    if (saveBtn) { saveBtn.textContent = '수정 저장'; saveBtn.style.background = '#f59e0b'; }
    if (cancelBtn) cancelBtn.style.display = '';
  } else {
    if (banner) banner.style.display = 'none';
    if (saveBtn) { saveBtn.textContent = '저장하기'; saveBtn.style.background = ''; }
    if (cancelBtn) cancelBtn.style.display = 'none';
    // 폼 초기화
    var t = document.getElementById('ck-title');
    var c = document.getElementById('ck-content');
    var g = document.getElementById('ck-tags');
    var cat = document.getElementById('ck-category');
    if (t) t.value = '';
    if (c) c.value = '';
    if (g) g.value = '';
    if (cat) cat.value = '일반';
  }
}

async function renderCustomKnowledgeList(filterText) {
  var listEl = document.getElementById('custom-list-items');
  if (!listEl) return;
  listEl.innerHTML = '<div style="padding:16px;text-align:center;color:var(--text-secondary);font-size:12px"><i class="ti ti-loader"></i> 불러오는 중...</div>';
  try {
    var ckItems = await loadCustomKnowledgeList();
    var fileItems = await loadCustomFileList();
    var items = ckItems.concat(fileItems).sort(function(a, b) {
      return (b.created_at || '').localeCompare(a.created_at || '');
    });
    if (filterText) {
      var q = filterText.toLowerCase();
      items = items.filter(function(i) {
        var name = (i._type === 'file' ? i.doc_name : i.title) || '';
        return name.toLowerCase().includes(q) || (i.tags || []).join(' ').toLowerCase().includes(q);
      });
    }
    if (items.length === 0) {
      listEl.innerHTML = '<div style="padding:20px;text-align:center;color:var(--text-secondary);font-size:12px">저장된 지식이 없습니다.</div>';
      return;
    }
    listEl.innerHTML = items.map(function(item) {
      if (item._type === 'file') {
        var fdate = (item.created_at || '').slice(0, 10);
        var pending = item.embedded < item.chunks;
        var nameEsc = chEsc(item.doc_name);
        var attrEsc = nameEsc.replace(/"/g, '&quot;');
        var statusBadge = pending
          ? '<span style="font-size:10px;background:#fef3c7;color:#92400e;border-radius:4px;padding:1px 6px">임베딩 대기</span>'
          : '<span style="font-size:10px;background:#dcfce7;color:#166534;border-radius:4px;padding:1px 6px">임베딩 완료</span>';
        // 원본 파일이 보관돼 있으면(file_path) 파일명 클릭 시 다운로드
        var hasFile = !!item.file_path;
        var pathAttr = hasFile ? item.file_path.replace(/"/g, '&quot;') : '';
        var nameHtml = hasFile
          ? '<a href="#" data-path="' + pathAttr + '" data-name="' + attrEsc + '" onclick="onDownloadCustomFile(this.getAttribute(\'data-path\'),this.getAttribute(\'data-name\'));return false;" style="font-size:12px;font-weight:600;color:var(--accent);text-decoration:none;cursor:pointer" title="원본 파일 다운로드">' + nameEsc + ' <i class="ti ti-download" style="font-size:11px"></i></a>'
          : '<span style="font-size:12px;font-weight:600;color:var(--text-primary)" title="원본 파일 미보관 — 텍스트만 저장됨">' + nameEsc + '</span>';
        return '<div style="display:flex;align-items:flex-start;gap:10px;padding:10px 0;border-bottom:0.5px solid var(--border-light)">' +
          '<div style="flex:1;min-width:0">' +
            '<div style="display:flex;align-items:center;gap:6px;margin-bottom:3px">' +
              '<span style="font-size:10px;background:#6366f1;color:#fff;border-radius:4px;padding:1px 6px">📎 파일</span>' +
              nameHtml +
            '</div>' +
            '<div style="font-size:11px;color:var(--text-tertiary)">' + fdate + ' · 청크 ' + item.chunks + '개 · ' + statusBadge + '</div>' +
          '</div>' +
          '<button data-doc="' + attrEsc + '" onclick="onDeleteCustomFile(this.getAttribute(\'data-doc\'),this)" style="background:none;border:none;color:var(--text-tertiary);cursor:pointer;font-size:13px;padding:2px 4px" title="파일 삭제"><i class="ti ti-trash"></i></button>' +
        '</div>';
      }
      var tagsHtml = (item.tags || []).map(function(t) {
        return '<span style="background:var(--bg-tertiary);border-radius:4px;padding:1px 6px;font-size:10px;color:var(--text-secondary)">' + escHtml(t) + '</span>';
      }).join(' ');
      var date = (item.created_at || '').slice(0, 10);
      return '<div style="display:flex;align-items:flex-start;gap:10px;padding:10px 0;border-bottom:0.5px solid var(--border-light)">' +
        '<div style="flex:1;min-width:0">' +
          '<div style="display:flex;align-items:center;gap:6px;margin-bottom:3px">' +
            '<span style="font-size:10px;background:var(--accent);color:#fff;border-radius:4px;padding:1px 6px">' + escHtml(item.category || '일반') + '</span>' +
            '<span style="font-size:12px;font-weight:600;color:var(--text-primary)">' + escHtml(item.title) + '</span>' +
          '</div>' +
          '<div style="font-size:11px;color:var(--text-tertiary)">' + date + (tagsHtml ? ' · ' + tagsHtml : '') + '</div>' +
        '</div>' +
        '<button onclick="onEditCustom(' + item.id + ')" style="background:none;border:none;color:var(--accent);cursor:pointer;font-size:13px;padding:2px 4px;margin-right:2px" title="수정"><i class="ti ti-edit"></i></button>' +
        '<button onclick="onDeleteCustom(' + item.id + ',this)" style="background:none;border:none;color:var(--text-tertiary);cursor:pointer;font-size:13px;padding:2px 4px" title="삭제"><i class="ti ti-trash"></i></button>' +
      '</div>';
    }).join('');
  } catch(e) {
    listEl.innerHTML = '<div style="padding:16px;color:#dc2626;font-size:12px">목록 로드 실패: ' + e.message + '</div>';
  }
}

async function onEditCustom(id) {
  // Supabase에서 해당 항목 전체 내용 불러오기
  try {
    var { data, error } = await sb.from('custom_knowledge')
      .select('id, title, content, category, tags')
      .eq('id', id)
      .single();
    if (error || !data) { alert('항목을 불러올 수 없습니다.'); return; }
    // 입력 탭으로 전환 후 폼에 채워 넣기
    switchCustomTab('input');
    document.getElementById('ck-title').value   = data.title || '';
    document.getElementById('ck-content').value = data.content || '';
    document.getElementById('ck-category').value = data.category || '일반';
    document.getElementById('ck-tags').value    = (data.tags || []).join(', ');
    setCustomEditMode(id);
    // 화면 상단으로 스크롤
    document.getElementById('ck-title').scrollIntoView({ behavior: 'smooth', block: 'center' });
  } catch(e) {
    alert('항목 로드 실패: ' + e.message);
  }
}

async function onSaveCustomKnowledge() {
  var title    = (document.getElementById('ck-title')   || {}).value || '';
  var category = (document.getElementById('ck-category')|| {}).value || '일반';
  var content  = (document.getElementById('ck-content') || {}).value || '';
  var tags     = (document.getElementById('ck-tags')    || {}).value || '';
  var btn      = document.getElementById('ck-save-btn');
  if (!title.trim() || !content.trim()) { alert('제목과 내용을 모두 입력하세요.'); return; }
  var isEdit = !!_editingCustomId;
  btn.disabled = true;
  btn.textContent = isEdit ? '수정 중...' : '저장 중...';
  try {
    if (isEdit) {
      await updateCustomKnowledge(_editingCustomId, title.trim(), content.trim(), category, tags);
    } else {
      await saveCustomKnowledge(title.trim(), content.trim(), category, tags);
    }
    btn.textContent = isEdit ? '✅ 수정됨' : '✅ 저장됨';
    btn.style.background = '#22c55e';
    setCustomEditMode(null); // 수정 모드 해제 + 폼 초기화
    setTimeout(function() { btn.disabled = false; btn.style.background = ''; }, 2000);
  } catch(e) {
    alert((isEdit ? '수정' : '저장') + ' 실패: ' + e.message);
    btn.disabled = false;
    btn.textContent = isEdit ? '수정 저장' : '저장하기';
  }
}

async function onDeleteCustom(id, btn) {
  if (!confirm('이 지식을 삭제하시겠습니까?')) return;
  btn.disabled = true;
  try {
    await deleteCustomKnowledge(id);
    renderCustomKnowledgeList(
      (document.getElementById('ck-list-search') || {}).value || ''
    );
  } catch(e) {
    alert('삭제 실패: ' + e.message);
    btn.disabled = false;
  }
}

// ════════════════════════════════════════════
//  PDF 업로드 — 법령·고시 / 보도자료 → document_chunks
// ════════════════════════════════════════════
let _pdfUploadCtx = 'law'; // 'law' | 'press'

function openPdfUpload(ctx) {
  // 업로드는 승인 계정만(#226, 2026-09-26) — DB 규칙(doc_chunks_ins_approved·uploads_ins_approved)과 같은 조건.
  // 여기서 막지 않으면 비로그인 업로드가 끝까지 진행된 뒤 저장 단계에서야 실패한다.
  if (!aiReady()) {
    alert(currentUser ? '파일 업로드는 승인된 계정만 할 수 있습니다. ' + aiGateMsg()
                      : '파일 업로드는 로그인 후 이용할 수 있습니다. 우측 상단에서 로그인해 주세요.');
    return;
  }
  _pdfUploadCtx = ctx;
  var modal = document.getElementById('pdf-upload-modal');
  var title = document.getElementById('pdf-modal-title');
  var catRow = document.getElementById('pdf-cat-row');
  var dateRow = document.getElementById('pdf-date-row');
  var prog = document.getElementById('pdf-progress');
  var btn = document.getElementById('pdf-upload-btn');
  var label = document.getElementById('pdf-file-label');
  document.getElementById('pdf-doc-name').value = '';
  document.getElementById('pdf-file-input').value = '';
  document.getElementById('pdf-press-date').value = new Date().toISOString().slice(0,10);
  if (prog) prog.style.display = 'none';
  if (btn) { btn.disabled = false; btn.innerHTML = '<i class="ti ti-upload"></i> 업로드'; }
  if (label) label.textContent = 'PDF · MD · Word · PPTX 파일 클릭 선택 또는 드래그';

  if (ctx === 'press') {
    if (title) title.textContent = '정부 보도자료 업로드 (PDF · MD · Word · PPTX)';
    if (catRow) catRow.style.display = 'none';
    if (dateRow) dateRow.style.display = 'none';
  } else if (ctx === 'itu') {
    if (title) title.textContent = 'ITU-R 문서 업로드 (PDF · MD · Word · PPTX)';
    if (catRow) catRow.style.display = 'none';
    if (dateRow) dateRow.style.display = 'none';
  } else {
    // 'custom'(추가 지식) — 법령·고시 업로드 진입점은 없앴다(#52). API(law_sync.py)가
    // 조문 구조를 그대로 가져와 PDF 추출보다 정확하고, PDF로 넣으면 article_no가 어긋난다.
    // API에 없는 예외 문서는 PC에서 upload_law_pdf.py로 넣는다.
    if (title) title.textContent = '추가 지식 파일 업로드 (PDF · MD · Word · PPTX)';
    if (catRow) catRow.style.display = 'none';
    if (dateRow) dateRow.style.display = 'none';
  }
  modal.style.display = 'flex';
}

function closePdfUpload() {
  var modal = document.getElementById('pdf-upload-modal');
  if (modal) modal.style.display = 'none';
}

function handlePdfFileSelect(input) {
  if (!input.files || !input.files[0]) return;
  var files = Array.from(input.files);
  var nameInput = document.getElementById('pdf-doc-name');
  var label = document.getElementById('pdf-file-label');
  if (files.length === 1) {
    var file = files[0];
    if (label) label.textContent = file.name + ' (' + (file.size / 1024).toFixed(0) + ' KB)';
    if (nameInput && !nameInput.value) {
      nameInput.value = file.name.replace(/\.(pdf|md|pptx|docx)$/i, '').replace(/[_-]/g, ' ');
    }
  } else {
    if (label) label.textContent = files.length + '개 파일 선택됨';
    if (nameInput && !nameInput.value) nameInput.value = '(파일명 자동)';
  }
}

async function _extractMdText(file) {
  return new Promise(function(resolve, reject) {
    var reader = new FileReader();
    reader.onload = function(e) { resolve(e.target.result); };
    reader.onerror = reject;
    reader.readAsText(file, 'UTF-8');
  });
}

async function _extractPptxText(file) {
  await loadUploadLib('jszip');   // 실패 시 '… 로드 실패' 오류가 그대로 호출부로 간다
  var arrayBuffer = await file.arrayBuffer();
  var zip = await JSZip.loadAsync(arrayBuffer);
  var slideTexts = [];
  var slideFiles = Object.keys(zip.files)
    .filter(function(name) { return /^ppt\/slides\/slide[0-9]+\.xml$/.test(name); })
    .sort();
  for (var i = 0; i < slideFiles.length; i++) {
    var xml = await zip.files[slideFiles[i]].async('string');
    var text = xml
      .replace(/<a:t>/g, ' ')
      .replace(/<\/a:t>/g, '')
      .replace(/<[^>]+>/g, '')
      .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
      .replace(/\s+/g, ' ').trim();
    if (text.length > 10) slideTexts.push('--- 슬라이드 ' + (i + 1) + ' ---\n' + text);
  }
  return slideTexts.join('\n\n');
}

async function _extractDocxText(file) {
  await loadUploadLib('mammoth');
  var arrayBuffer = await file.arrayBuffer();
  var result = await mammoth.extractRawText({ arrayBuffer: arrayBuffer });
  return (result && result.value) ? result.value : '';
}

function handlePdfDrop(event) {
  event.preventDefault();
  var dz = document.getElementById('pdf-drop-zone');
  if (dz) dz.style.borderColor = 'var(--border-mid)';
  var files = Array.from(event.dataTransfer.files || []);
  var allowed = /\.(pdf|md|pptx|docx)$/i;
  files = files.filter(function(f) { return allowed.test(f.name); });
  if (files.length === 0) {
    alert('PDF · MD · Word(docx) · PPTX 파일만 업로드 가능합니다.');
    return;
  }
  var input = document.getElementById('pdf-file-input');
  // DataTransfer로 file input 설정 (다중 파일 지원)
  var dt = new DataTransfer();
  files.forEach(function(f) { dt.items.add(f); });
  input.files = dt.files;
  handlePdfFileSelect(input);
}

function _setPdfProgress(pct, text) {
  var bar = document.getElementById('pdf-progress-bar');
  var txt = document.getElementById('pdf-progress-text');
  if (bar) bar.style.width = pct + '%';
  if (txt) txt.textContent = text;
}

async function _extractPdfText(file) {
  await loadUploadLib('pdfjs');
  var arrayBuffer = await file.arrayBuffer();
  var loadingTask = pdfjsLib.getDocument({ data: arrayBuffer });
  var pdf = await loadingTask.promise;
  var pages = [];
  for (var i = 1; i <= pdf.numPages; i++) {
    var page = await pdf.getPage(i);
    var tc = await page.getTextContent();
    var pageText = tc.items.map(function(item) { return item.str; }).join(' ');
    pages.push(pageText.trim());
  }
  return pages.join('\n\n');
}

function _chunkText(text) {
  var CHUNK_SIZE = 800;
  var OVERLAP = 100;
  var chunks = [];

  // 조항 경계 기준으로 우선 분할
  var blocks = text.split(/(?=제\d+조)/);
  if (blocks.length < 5) blocks = [text];

  blocks.forEach(function(block) {
    block = block.trim();
    if (!block) return;
    if (block.length <= CHUNK_SIZE) {
      if (block.length > 50) chunks.push(block);
    } else {
      var start = 0;
      while (start < block.length) {
        var chunk = block.slice(start, start + CHUNK_SIZE).trim();
        if (chunk.length > 50) chunks.push(chunk);
        start += CHUNK_SIZE - OVERLAP;
      }
    }
  });
  return chunks;
}

async function doPdfUpload() {
  if (!sb) { alert('Supabase 연결이 필요합니다.'); return; }
  var fileInput = document.getElementById('pdf-file-input');
  var docName = (document.getElementById('pdf-doc-name').value || '').trim();
  var category = _pdfUploadCtx === 'press'
    ? '보도자료'
    : _pdfUploadCtx === 'itu'
    ? 'ITU-R'
    : _pdfUploadCtx === 'custom'
    ? '추가지식'
    : (document.getElementById('pdf-category').value || '고시');
  var pressDate = (document.getElementById('pdf-press-date').value || '');

  if (!fileInput.files || !fileInput.files[0]) { alert('파일을 선택해주세요.'); return; }
  if (!docName && fileInput.files.length === 1) { alert('문서명을 입력해주세요.'); return; }
  if (_pdfUploadCtx === 'press' && !pressDate) { alert('보도자료 날짜를 입력해주세요.'); return; }

  var btn = document.getElementById('pdf-upload-btn');
  var prog = document.getElementById('pdf-progress');
  btn.disabled = true;
  btn.innerHTML = '<i class="ti ti-loader"></i> 처리 중...';
  prog.style.display = 'block';

  var files = Array.from(fileInput.files);
  var totalFiles = files.length;
  var totalChunks = 0;

  try {
    for (var fi = 0; fi < files.length; fi++) {
      var file = files[fi];
      var ext = file.name.split('.').pop().toLowerCase();
      // 다중 파일일 때 doc_name은 파일명(확장자 제거), 단일 파일이면 입력값
      var thisDocName = (totalFiles > 1)
        ? file.name.replace(/\.[^.]+$/, '')
        : (docName || file.name.replace(/\.[^.]+$/, ''));

      var fileProgress = fi / totalFiles;
      var fileProgressEnd = (fi + 1) / totalFiles;

      // 1. 텍스트 추출
      _setPdfProgress(
        Math.round(fileProgress * 80 + 5),
        '(' + (fi+1) + '/' + totalFiles + ') ' + file.name + ' 텍스트 추출 중...'
      );
      var text;
      if (ext === 'pdf') {
        text = await _extractPdfText(file);
        if (text.replace(/\s/g, '').length < 100) {
          throw new Error(file.name + ': 텍스트를 추출할 수 없습니다. 스캔 이미지 PDF이거나 암호화된 파일일 수 있습니다.');
        }
      } else if (ext === 'md') {
        text = await _extractMdText(file);
        if (text.replace(/\s/g, '').length < 10) {
          throw new Error(file.name + ': 내용이 없거나 읽을 수 없는 파일입니다.');
        }
      } else if (ext === 'pptx') {
        text = await _extractPptxText(file);
        if (text.replace(/\s/g, '').length < 10) {
          throw new Error(file.name + ': 텍스트를 추출할 수 없습니다.');
        }
      } else if (ext === 'docx') {
        text = await _extractDocxText(file);
        if (text.replace(/\s/g, '').length < 10) {
          throw new Error(file.name + ': 텍스트를 추출할 수 없습니다. 내용이 없거나 .doc(구버전) 파일일 수 있습니다.');
        }
      } else {
        throw new Error(file.name + ': 지원하지 않는 형식입니다. PDF, MD, Word(docx), PPTX만 가능합니다.');
      }

      // 1-b. 추가지식: 원본 파일을 Storage(uploads)에 보관 → 목록에서 클릭 다운로드
      var thisFilePath = null;
      if (_pdfUploadCtx === 'custom') {
        try {
          var keyBase = file.name.replace(/\.[^.]+$/, '')
            .replace(/[^\x00-\x7F]/g, '')      // 비ASCII 제거 (Storage 키 안전)
            .replace(/[^\w.\-]/g, '_') || 'file';
          thisFilePath = 'custom/' + Date.now() + '_' + keyBase + '.' + ext;
          // upsert:false — 경로에 시각이 붙어 겹치지 않고, 덮어쓰기(UPDATE) 규칙 없이 INSERT 규칙만으로 된다(#226)
          var up = await sb.storage.from('uploads').upload(thisFilePath, file, {
            upsert: false,
            contentType: file.type || undefined
          });
          if (up.error) { console.warn('원본 파일 보관 실패:', up.error.message); thisFilePath = null; }
        } catch(se) { console.warn('원본 파일 보관 예외:', se); thisFilePath = null; }
      }

      // 2. 보도자료 MD 파일: ## YYMMDD 기준으로 보도자료별 청킹
      var allRows = [];
      if (_pdfUploadCtx === 'press' && ext === 'md') {
        // ## 로 시작하는 섹션 분리
        var sections = text.split(/(?=^## )/m).filter(function(s){ return s.trim().length > 0; });
        if (sections.length === 0) sections = [text];
        for (var si = 0; si < sections.length; si++) {
          var sec = sections[si].trim();
          var secChunks = _chunkText(sec);
          for (var ci = 0; ci < secChunks.length; ci++) {
            allRows.push({
              doc_name: thisDocName,
              doc_category: category,
              chunk_index: allRows.length,
              content: secChunks[ci],
              file_path: thisFilePath
            });
          }
        }
      } else {
        // 3. 일반 청킹
        _setPdfProgress(
          Math.round(fileProgress * 80 + 15),
          '(' + (fi+1) + '/' + totalFiles + ') 텍스트 청킹 중...'
        );
        var chunks = _chunkText(text);
        if (chunks.length === 0) throw new Error(file.name + ': 청킹 결과가 없습니다.');
        // 업로드 파일은 '승인 대기'(is_approved=false)로 저장 → 설정에서 승인해야 AI가 참조.
        // (보도자료는 별도 흐름이라 승인 게이트 제외)
        var approvedFlag = (_pdfUploadCtx === 'press');
        allRows = chunks.map(function(c, i) {
          return { doc_name: thisDocName, doc_category: category, chunk_index: i, content: c, file_path: thisFilePath, is_approved: approvedFlag };
        });
      }

      // 4. 기존 동일 문서명 청크 삭제
      _setPdfProgress(
        Math.round(fileProgress * 80 + 20),
        '(' + (fi+1) + '/' + totalFiles + ') 기존 데이터 정리 중...'
      );
      // RLS로 프런트 직접 delete가 막혀 조용히 0건 처리된다 — 그대로 두면 같은 이름으로
      // 재업로드할 때 옛 청크가 남아 중복 누적된다. 관리자 RPC로 지운다. (#48)
      // 관리자 권한이 없으면 정리를 건너뛰되, 중복 위험을 알린다.
      if (isAdminUser()) {
        var _del = await sb.rpc('admin_delete_kb_document', { p_doc_name: thisDocName });
        if (_del.error) console.warn('기존 청크 정리 실패(중복 누적 가능):', _del.error.message);
      } else {
        console.warn('기존 청크 정리 건너뜀 — 같은 문서명이 이미 있으면 청크가 중복될 수 있습니다.');
      }

      // 5. 청크 배치 삽입 (50개씩)
      var BATCH = 50;
      for (var i = 0; i < allRows.length; i += BATCH) {
        // 저장 실패를 확인한다(#226) — 종전에는 결과를 안 봐서 RLS 거부도 '업로드 완료'로 보였다.
        var insRes = await sb.from('document_chunks').insert(allRows.slice(i, i + BATCH));
        if (insRes.error) throw new Error(file.name + ': 청크 저장 실패 — ' + insRes.error.message);
        _setPdfProgress(
          Math.round((fileProgress + (i + BATCH) / allRows.length / totalFiles) * 80 + 10),
          '(' + (fi+1) + '/' + totalFiles + ') 업로드 중... (' + Math.min(i + BATCH, allRows.length) + '/' + allRows.length + '개 청크)'
        );
      }
      totalChunks += allRows.length;

      // 6. 보도자료면 메모리 pressData에도 추가 → 목록 즉시 반영
      if (_pdfUploadCtx === 'press') {
        if (!pressData) pressData = [];
        pressData.unshift({
          id: 'upload_' + Date.now() + '_' + fi,
          title: thisDocName,
          date: pressDate,
          doc_name: thisDocName,
          agency: pressAgencyOf(thisDocName),
          content: text.slice(0, 3000)
        });
      }

      // 7. ITU-R이면 화면 목록에 추가
      //    법령·고시('law')는 업로드 진입점을 없앴다 — API(law_sync.py)가 조문 구조를
      //    그대로 가져와 PDF 추출보다 정확하기 때문. 여기 'law' 분기도 함께 정리. (#52)
      if (_pdfUploadCtx === 'itu') {
        var listEl = document.getElementById('itu-upload-list');
        if (listEl) {
          var item = document.createElement('div');
          item.className = 'card';
          item.style.cssText = 'cursor:default;margin-bottom:10px';
          item.innerHTML = '<div class="file-item">' +
            '<div class="file-icon fi-purple"><i class="ti ti-file-upload"></i></div>' +
            '<div style="flex:1"><div class="file-name">' + thisDocName + '</div>' +
            '<div class="file-size">' + category + ' · 직접 업로드 · ' + allRows.length + '개 청크</div></div>' +
            '<span class="badge badge-teal">최신</span>' +
            '</div>';
          listEl.appendChild(item);
        }
      }
    } // end for files

    // 보도자료 목록 갱신
    if (_pdfUploadCtx === 'press') {
      renderPressList(null);
    }

    _setPdfProgress(100, '완료!');
    setTimeout(function() {
      closePdfUpload();
      var pendingNote = (_pdfUploadCtx === 'press')
        ? ''
        : '\n\n⏳ 승인 대기 상태로 등록되었습니다. 설정 → 승인 대기 문서에서 승인하면 AI 자문 반영 + 의미검색 임베딩까지 자동 생성됩니다.';
      var msg = totalFiles === 1
        ? '✅ "' + (docName || files[0].name.replace(/\.[^.]+$/, '')) + '" 업로드 완료!\n' + totalChunks + '개 청크가 등록되었습니다.' + pendingNote
        : '✅ ' + totalFiles + '개 파일 업로드 완료!\n총 ' + totalChunks + '개 청크가 등록되었습니다.' + pendingNote;
      alert(msg);
    }, 400);

  } catch(e) {
    alert('업로드 실패: ' + (e.message || e));
    btn.disabled = false;
    btn.innerHTML = '<i class="ti ti-upload"></i> 업로드';
    prog.style.display = 'none';
  }
}

// ════════════════════════════════════════════
//  국회 법안 모니터링
// ════════════════════════════════════════════
let assemblyBillsCache = null;
let assemblyFilterMode = '전체';
var _asmDiffCache = null;   // law_diffs 경량 캐시(law_name/diff_kind/origin/new_doc) — '조문 DIFF 보기' 링크 판정용

async function loadAssemblyBills(forceRefresh) {
  if (!sb) return;
  var listEl = document.getElementById('assembly-list');
  if (!listEl) return;

  if (!assemblyBillsCache || forceRefresh) {
    listEl.innerHTML = '<div style="color:var(--text-secondary);padding:20px;text-align:center;font-size:12px">불러오는 중...</div>';
    try {
      var results = await Promise.all([
        sb.from('assembly_bills')
          .select('*')
          .eq('age', 22)
          .order('updated_at', { ascending: false }),
        // 경량 병행 조회 — 실패해도 법안 목록 자체는 뜨도록 에러는 무시하고 링크만 생략
        sb.from('law_diffs').select('law_name,diff_kind,origin,new_doc').limit(200)
      ]);
      if (results[0].error) throw results[0].error;
      assemblyBillsCache = results[0].data || [];
      if (!results[1].error) _asmDiffCache = results[1].data || [];
    } catch(e) {
      listEl.innerHTML = '<div style="color:#f66;padding:20px;text-align:center;font-size:12px">불러오기 실패: ' + e.message + '</div>';
      return;
    }
  }
  renderAssemblyBills(assemblyBillsCache);
}

// 의견등록 가능 판정 — notice_end_dt(YYYY-MM-DD)가 오늘(KST) 이후. 통계 계산부와
// assemblyMatchesFilter 양쪽에서 같은 함수를 써 판정이 갈리지 않게 한다.
function _billCommentOpen(b) {
  return !!(b && b.notice_end_dt && String(b.notice_end_dt).slice(0, 10) >= _todayKstStr());
}

// 법령명 비교용 정규화 — 공백·가운뎃점 제거
function _normLawName(s) { return String(s || '').replace(/[\s·]/g, ''); }

// '전파법 일부개정법률안' → '전파법' (정규화 후). 매칭 실패 시 null.
function _billToLawName(billName) {
  var m = String(billName || '').match(/([가-힣0-9·\s]+?(?:법률|시행령|시행규칙|규정|규칙|고시|법))\s*(?:일부|전부)?\s*개정(?:법률)?\s*안/);
  return m ? _normLawName(m[1]) : null;
}

// 통과 판정 — assemblyStatusLabel/통계와 같은 기준(가결·본회의 통과·공포·정부이송)
function _billIsPassed(p) {
  p = p || '';
  return p.includes('가결') || p === '본회의 통과' || p === '공포' || p === '정부이송';
}
// 폐기 판정 — 대안반영폐기·부결·철회
function _billIsDiscarded(p) {
  p = p || '';
  return p.includes('폐기') || p === '부결' || p === '철회';
}
// 계류 판정 — 통과도 폐기도 아닌 모든 단계(접수·소관위 회부/심사중·위원회 의결·법사위 회부/심사중·본회의 심의).
// 2026-09-04(#122)부터 proc_result가 '접수' 외 단계 라벨을 가지므로 '접수' 문자열 비교로 계류를 세면 안 된다.
function _billIsActive(p) {
  return !_billIsPassed(p) && !_billIsDiscarded(p);
}
// 진행 단계 스트립의 칸 키 (2026-09-09, #139) — 발의 → 회부 → 심사(상정 이후·소위 포함) → 의결(위원회 통과) → 법사위·본회의 → 통과 | 폐기.
// proc_result 라벨(bill_stage.derive_stage)을 7칸으로 접는다. 칸 이름과 카드 라벨이 같은 말을 쓰도록 여기서만 매핑한다.
function _billStageKey(p) {
  p = p || '';
  if (_billIsPassed(p)) return '통과';
  if (_billIsDiscarded(p)) return '폐기';
  if (p === '위원회 의결') return '의결';
  if (p.includes('법사위') || p.includes('본회의')) return '법사위';
  if (p === '소관위 심사중') return '심사';
  if (p === '소관위 회부') return '회부';
  return '접수';
}
// 최근 변경 — 7일 안에 단계가 바뀐 법안(prev_proc_result ≠ proc_result, updated_at 기준).
// 상정처럼 수십 건이 한 번에 바뀌는 날 목록만 봐서는 알 수 없어서 카드에 '이전 → 현재 · 날짜'를 붙인다.
function _billChangedRecently(b, sinceMs) {
  if (!b || !b.prev_proc_result || b.prev_proc_result === b.proc_result) return false;
  var t = b.updated_at ? new Date(b.updated_at).getTime() : 0;
  return !!t && t >= (sinceMs || (Date.now() - 7 * 86400000));
}

// 이 법안 카드에 '조문 DIFF 보기' 링크를 붙일 수 있는가 — _asmDiffCache 기준
// (a) 의견등록 법안: origin='assembly' proposed & new_doc==bill_no
// (b) 통과 법안: 법안명→법령명 추출 후 pending/promoted law_name 매칭
function _billDiffLink(b) {
  if (!_asmDiffCache || !_asmDiffCache.length || !b) return null;
  var i, d;
  if (_billCommentOpen(b) && b.bill_no) {
    var billNo = String(b.bill_no);
    for (i = 0; i < _asmDiffCache.length; i++) {
      d = _asmDiffCache[i];
      if (d.origin === 'assembly' && d.diff_kind === 'proposed' && String(d.new_doc || '') === billNo)
        return { type: 'bill', key: billNo };
    }
  }
  if (_billIsPassed(b.proc_result)) {
    var ln = _billToLawName(b.bill_name);
    if (ln) {
      for (i = 0; i < _asmDiffCache.length; i++) {
        d = _asmDiffCache[i];
        if ((d.diff_kind === 'pending' || d.diff_kind === 'promoted') && _normLawName(d.law_name) === ln)
          return { type: 'law', key: ln };
      }
    }
  }
  return null;
}

// 법안 카드 → 법령 DIFF 상세로 딥링크. go('diff')가 _lawDiffsLoadPromise를 잡아두므로
// 로드 완료를 기다렸다가 정렬된 _lawDiffsCache에서 인덱스를 찾아 연다(실패 시 목록만 표시).
async function openDiffFromAssembly(type, key) {
  go('diff', null);
  try { if (_lawDiffsLoadPromise) await _lawDiffsLoadPromise; } catch (e) {}
  var rows = _lawDiffsCache || [];
  for (var i = 0; i < rows.length; i++) {
    var r = rows[i];
    if (type === 'bill') {
      if (r.origin === 'assembly' && r.diff_kind === 'proposed' && String(r.new_doc || '') === key) { openLawDiff(i); return; }
    } else {
      if ((r.diff_kind === 'pending' || r.diff_kind === 'promoted') && _normLawName(r.law_name) === key) { openLawDiff(i); return; }
    }
  }
}

function filterAssembly(el, mode) {
  // 같은 칸(또는 '단계 이동' 링크)을 다시 누르면 전체 보기 — 상단 '전체 법안' 카드를 없앤 뒤의 필터 해제 수단 (#139)
  assemblyFilterMode = (mode === assemblyFilterMode) ? '전체' : mode;
  if (assemblyBillsCache) renderAssemblyBills(assemblyBillsCache);
}
var ASM_STAGE_NAMES = { '접수':'발의', '회부':'위원회 회부', '심사':'위원회 심사 중', '의결':'위원회 통과', '법사위':'법사위·본회의', '통과':'본회의 통과', '폐기':'폐기·철회' };

function _parseProposeDt(s) {
  if (!s) return null;
  if (s.length === 8) s = s.slice(0,4) + '-' + s.slice(4,6) + '-' + s.slice(6);
  var d = new Date(s);
  return isNaN(d.getTime()) ? null : d;
}

function assemblyStatusLabel(proc) {
  if (!proc || proc === '접수') return { text: '접수', color: '#6b7280' };
  if (proc.includes('가결') || proc === '본회의 통과' || proc === '공포' || proc === '정부이송') return { text: proc, color: '#22c55e' };
  if (proc.includes('폐기') || proc === '부결' || proc === '철회') return { text: proc, color: '#ef4444' };
  if (proc === '위원회 의결') return { text: proc, color: '#0d9488' };   // 위원회 통과·본회의 대기 — '통과'(초록)와 구분되는 청록
  if (proc === '소관위 회부') return { text: proc, color: '#9ca3af' };   // 회부만 된 상태 — 접수와 거의 같은 무게
  if (proc.includes('소관위')) return { text: proc, color: '#3b82f6' };
  if (proc.includes('법사위')) return { text: proc, color: '#8b5cf6' };
  if (proc.includes('본회의')) return { text: proc, color: '#f59e0b' };
  return { text: proc, color: '#6b7280' };
}

function assemblyMatchesFilter(bill) {
  var p = bill.proc_result || '접수';
  if (assemblyFilterMode === '전체') return true;
  if (assemblyFilterMode === '최근') { var d = _parseProposeDt(bill.propose_dt); return !!d && d >= new Date(Date.now() - 7 * 86400000); }
  if (assemblyFilterMode === '의견') return _billCommentOpen(bill);
  if (assemblyFilterMode === '변경') return _billChangedRecently(bill);
  if (assemblyFilterMode.indexOf('stage:') === 0) return _billStageKey(p) === assemblyFilterMode.slice(6);
  // 구 모드(카드가 없어진 뒤에도 외부 링크·상태값으로 들어올 수 있어 남겨 둠)
  if (assemblyFilterMode === '접수') return _billIsActive(p);
  if (assemblyFilterMode === '통과') return _billIsPassed(p);
  if (assemblyFilterMode === '폐기') return _billIsDiscarded(p);
  return true;
}

function renderAssemblyBills(bills) {
  var listEl = document.getElementById('assembly-list');
  if (!listEl) return;

  // 통계
  var now = new Date();
  var weekAgo = new Date(now - 7 * 86400000);
  var totalCount   = bills.length;
  var newCount     = bills.filter(function(b) { var d = _parseProposeDt(b.propose_dt); return d && d >= weekAgo; }).length;
  var commentCount = bills.filter(function(b) { return _billCommentOpen(b); }).length;   // assemblyMatchesFilter('의견')와 동일 판정
  var changedCount = bills.filter(function(b) { return _billChangedRecently(b, weekAgo.getTime()); }).length;
  var stageCounts = { '접수':0, '회부':0, '심사':0, '의결':0, '법사위':0, '통과':0, '폐기':0 };
  bills.forEach(function(b) { stageCounts[_billStageKey(b.proc_result || '')]++; });

  var setVal = function(id, v) { var el = document.getElementById(id); if (el) el.textContent = v; };
  Object.keys(stageCounts).forEach(function(k) { setVal('asm-stage-' + k, stageCounts[k]); });
  // 스트립 아래 줄 — 왼쪽: 선택 상태(전체 N건 / 선택: 칸 이름 · 다시 누르면 전체 보기), 오른쪽: 최근 7일 단계 이동 N건
  var selTxt;
  if (assemblyFilterMode.indexOf('stage:') === 0) selTxt = '선택: ' + (ASM_STAGE_NAMES[assemblyFilterMode.slice(6)] || assemblyFilterMode.slice(6)) + ' · 다시 누르면 전체 보기';
  else if (assemblyFilterMode === '변경') selTxt = '선택: 최근 7일 단계 이동 · 다시 누르면 전체 보기';
  else if (assemblyFilterMode === '의견') selTxt = '선택: 의견등록 가능 · 배지를 다시 누르면 전체 보기';
  else selTxt = '전체 ' + totalCount + '건 · 최근 발의(7일) ' + newCount + '건';
  setVal('asm-foot-sel', selTxt);
  var footChg = document.getElementById('asm-foot-changed');
  if (footChg) { footChg.textContent = '↔ 최근 7일 단계 이동 ' + changedCount + '건'; footChg.classList.toggle('on', assemblyFilterMode === '변경'); }
  // '위원회 회부' 칸의 의견등록 배지 — 상단 '의견등록 가능' 카드와 같은 판정(_billCommentOpen)·같은 수.
  // (회부 정보가 API에 늦게 오는 며칠은 '발의' 칸 법안도 의견등록이 열려 있을 수 있어 칸별로 나누지 않는다)
  var badge = document.getElementById('asm-stage-notice');
  if (badge) { badge.textContent = '의견등록 가능 ' + commentCount + '건'; badge.hidden = commentCount === 0; }

  // 선택된 칸 강조 (상단 카드 줄은 #139에서 제거 — 스트립 칸이 필터 겸용)
  document.querySelectorAll('#assembly-stages .asm-stage').forEach(function(c) {
    c.classList.toggle('on', c.getAttribute('data-mode') === assemblyFilterMode);
  });

  var filtered = bills.filter(assemblyMatchesFilter).slice().sort(function(a, b) {
    // '최근 변경'은 바뀐 순(updated_at 최신순)이 자연스럽다
    if (assemblyFilterMode === '변경') {
      return (b.updated_at ? new Date(b.updated_at).getTime() : 0) - (a.updated_at ? new Date(a.updated_at).getTime() : 0);
    }
    // 의견등록 가능 행은 최상단 — 그 이후는 기존 발의일 최신순 유지
    var ca = _billCommentOpen(a) ? 1 : 0, cb = _billCommentOpen(b) ? 1 : 0;
    if (ca !== cb) return cb - ca;
    var da = _parseProposeDt(a.propose_dt), db = _parseProposeDt(b.propose_dt);
    return (db ? db.getTime() : 0) - (da ? da.getTime() : 0);
  });

  if (filtered.length === 0) {
    listEl.innerHTML = '<div style="color:var(--text-secondary);padding:24px;text-align:center;font-size:12px">해당하는 법안이 없습니다</div>';
    return;
  }

  var html = '<div class="card" style="cursor:default;padding:0;overflow:hidden">';
  filtered.forEach(function(b, i) {
    var sl = assemblyStatusLabel(b.proc_result);
    var kws = (b.matched_keywords || []).slice(0, 3).join(', ');
    var proposeDt = b.propose_dt
      ? (b.propose_dt.length === 8
          ? b.propose_dt.slice(0,4) + '.' + b.propose_dt.slice(4,6) + '.' + b.propose_dt.slice(6)
          : b.propose_dt)
      : '—';
    var isNew = (function() { var d = _parseProposeDt(b.propose_dt); return d && d >= weekAgo; })();
    // 7일 안에 단계가 바뀐 법안은 '이전 → 현재 · M/D 변경'으로 표시 (#139)
    var chg = '';
    if (_billChangedRecently(b, weekAgo.getTime())) {
      var cd = new Date(b.updated_at);
      chg = (cd.getMonth() + 1) + '/' + cd.getDate();
    }
    var borderTop = i === 0 ? '' : 'border-top:1px solid var(--border);';
    // 열린국회정보 API가 LINK_URL을 안 주는 경우 bill_id로 의안정보시스템 상세 URL 구성
    var linkUrl = b.link_url || (b.bill_id ? 'https://likms.assembly.go.kr/bill/billDetail.do?billId=' + encodeURIComponent(b.bill_id) : '');
    var link = linkUrl
      ? '<a href="' + escHtml(linkUrl) + '" target="_blank" rel="noopener" onclick="event.stopPropagation()" style="color:var(--accent);font-size:11px;text-decoration:none;white-space:nowrap"><i class="ti ti-external-link" style="font-size:11px"></i> 의안보기</a>'
      : '';

    // 의견등록 가능 pill — proposed 배지 색 관례(rgba 빨강 배경). notice_url 있으면 새창 링크.
    var commentPill = '';
    if (_billCommentOpen(b)) {
      var endStr = String(b.notice_end_dt).slice(0, 10);
      var dRemain = Math.round((new Date(endStr + 'T00:00:00Z').getTime() - new Date(_todayKstStr() + 'T00:00:00Z').getTime()) / 86400000);
      var pillTxt = '🗳️ 의견등록 ~' + endStr.slice(5) + ' · D-' + dRemain;
      var pillStyle = 'font-size:10px;background:rgba(239,68,68,.12);color:#dc2626;padding:1px 7px;border-radius:99px;flex-shrink:0;font-weight:700;white-space:nowrap';
      commentPill = b.notice_url
        ? '<a href="' + escHtml(b.notice_url) + '" target="_blank" rel="noopener" onclick="event.stopPropagation()" style="' + pillStyle + ';text-decoration:none">' + pillTxt + '</a>'
        : '<span style="' + pillStyle + '">' + pillTxt + '</span>';
    }

    // 조문 DIFF 보기 — 카드 onclick(의안 새창)과 충돌하지 않게 stopPropagation
    var dl = _billDiffLink(b);
    var diffLink = dl
      ? '<a href="javascript:void(0)" onclick="event.stopPropagation();openDiffFromAssembly(\'' + dl.type + '\',\'' + String(dl.key).replace(/['"\\]/g, '') + '\')" style="color:#dc2626;font-size:11px;text-decoration:none;white-space:nowrap"><i class="ti ti-arrows-diff" style="font-size:11px"></i> 조문 DIFF 보기</a>'
      : '';

    html += '<div style="' + borderTop + 'padding:12px 14px' + (linkUrl ? ';cursor:pointer' : '') + '"'
      + (linkUrl ? ' onclick="window.open(\'' + escHtml(linkUrl) + '\',\'_blank\',\'noopener\')"' : '')
      + '>'
      + '<div style="display:flex;align-items:flex-start;gap:8px;margin-bottom:4px">'
      + '<span style="flex:1;font-size:12px;font-weight:600;color:var(--text-primary);line-height:1.4">' + escHtml(b.bill_name) + '</span>'
      + commentPill
      + (isNew ? '<span style="font-size:10px;background:#dcfce7;color:#16a34a;padding:1px 6px;border-radius:99px;flex-shrink:0">신규</span>' : '')
      + '</div>'
      + '<div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">'
      + '<span style="font-size:10px;color:var(--text-muted)">' + escHtml(b.proposer || '—') + '</span>'
      + '<span style="font-size:10px;color:var(--text-muted)">|</span>'
      + '<span style="font-size:10px;color:var(--text-muted)">' + escHtml(b.committee || '—') + '</span>'
      + '<span style="font-size:10px;color:var(--text-muted)">|</span>'
      + '<span style="font-size:10px;color:var(--text-muted)">발의 ' + proposeDt + '</span>'
      + '<span style="margin-left:auto;font-size:10px;white-space:nowrap">'
      + (chg ? '<span style="color:var(--text-muted)">' + escHtml(b.prev_proc_result) + ' → </span>' : '')
      + '<span style="font-weight:600;color:' + sl.color + '">' + escHtml(sl.text) + '</span>'
      + (chg ? '<span style="color:#0d9488;font-weight:600"> · ' + chg + ' 변경</span>' : '')
      + '</span>'
      + '</div>'
      + (b.summary ? '<div class="asm-sum" title="클릭하면 전체 내용을 펼치거나 접습니다" onclick="event.stopPropagation();this.classList.toggle(\'open\')" style="font-size:11px;color:var(--text-secondary);line-height:1.45;margin:6px 0 0">' + escHtml(b.summary) + '</div>' : '')
      + (kws ? '<div style="margin-top:4px;font-size:10px;color:var(--text-muted)">키워드: ' + escHtml(kws) + '</div>' : '')
      + ((link || diffLink) ? '<div style="margin-top:4px;display:flex;gap:12px;align-items:center">' + link + diffLink + '</div>' : '')
      + '</div>';
  });
  html += '</div>';

  html += '<div style="font-size:11px;color:var(--text-muted);margin-top:8px;text-align:right">'
    + filtered.length + '건 표시 (전체 ' + totalCount + '건)</div>';

  listEl.innerHTML = html;
}

// ════════════════════════════════════════════
//  이슈맵 — 중요 이슈의 경과·관련 법령·SKT 영향을 한 화면에 (2026-08-26, P1)
//  단계는 발생 → 현안 → 해소 3단계. 휴면(30일 무활동)·🔥(7일 기사 수)은 단계가 아니라 배지.
//  이슈에 연결된 뉴스는 locked=true가 되어 60일 정리(refetch_content.py)에서 제외된다.
// ════════════════════════════════════════════
var ISSUE_STAGES = {
  '발생': { color:'#3b82f6', bg:'rgba(59,130,246,0.10)',  label:'발생' },
  '현안': { color:'#8b5cf6', bg:'rgba(139,92,246,0.12)',  label:'현안' },
  '해소': { color:'#10b981', bg:'rgba(16,185,129,0.10)',  label:'해소' }
};
var ISSUE_CATEGORIES = ['주파수', '규제·CR', '사업·서비스', '보안·개인정보', '기타'];
// 라벨은 출처를 명시한다 — '뉴스'와 '보도자료'만으로는 언론 보도인지 정부 발표인지 구분되지 않는다
var ISSUE_ITEM_TYPES = {
  news:        { icon:'ti-news',            label:'언론기사' },
  law:         { icon:'ti-scale',           label:'법령' },
  bill:        { icon:'ti-building-bank',   label:'법안' },
  diff:        { icon:'ti-file-diff',       label:'조문 DIFF' },
  press_chunk: { icon:'ti-speakerphone',    label:'정부 보도자료' },
  minutes:     { icon:'ti-microphone',      label:'국회 회의록' },
  briefing:    { icon:'ti-mail',            label:'내부 브리핑' },
  kb_case:     { icon:'ti-history',         label:'과거사례' },
  stakeholder: { icon:'ti-users',           label:'이해관계자' }
};
// 운영 메타는 관리자만 — 정의문의 판정 기준(해당/해당 없음), 링크 상태값, 근거 표기는
// 매시 AI 판정·검증 이력을 위한 것이라 외부 열람자에게는 "내부 작업창"으로 읽힌다(#160).
function _issueIsAdmin() { return typeof isAdminUser === 'function' && isAdminUser(); }

function _issueDefPublic(def) {
  var t = String(def || '').trim();
  if (!t || _issueIsAdmin()) return t;
  return _issueDefHead(t);
}

// 정의문에서 판정 기준 앞부분만 — 목록 카드는 관리자에게도 이것만 두 줄로 보인다(전문은 상세 화면).
function _issueDefHead(def) {
  var t = String(def || '').trim();
  if (!t) return t;
  var marks = ['해당:', '해당 :', '해당없음', '해당 없음', '보도만 해당', '기사만 해당', '만 해당하며', '만 해당한다'];
  var cut = -1;
  marks.forEach(function(m) {
    var k = t.indexOf(m);
    if (k >= 0 && (cut < 0 || k < cut)) cut = k;
  });
  if (cut < 0) return t;
  var head = t.slice(0, cut);
  var end = head.lastIndexOf('.');
  if (end > 20) head = head.slice(0, end + 1);
  return head.trim().replace(/[,·\s]+$/, '');
}

// ── 정의문 표시(#325-보론) ── 저장된 글(자동 연결 AI의 판정 기준문·임베딩 원문)은 그대로 두고 화면에서만 나눈다.
// 개요는 문장마다 한 줄, 관리자에게만 보이는 「해당:」·「해당 없음:」은 제목 줄 + 항목마다 한 줄.

// 괄호(()「」[] 등) 밖에서 isCut이 참인 자리를 끊는다 — 끊은 글자는 앞 조각에 남긴다.
function _issueSplitTop(s, isCut) {
  var out = [], depth = 0, cur = '';
  for (var k = 0; k < s.length; k++) {
    var ch = s.charAt(k);
    if ('(（「『[{'.indexOf(ch) >= 0) depth++;
    else if (')）」』]}'.indexOf(ch) >= 0) depth = Math.max(0, depth - 1);
    cur += ch;
    if (depth === 0 && isCut(s, k)) { if (cur.trim()) out.push(cur.trim()); cur = ''; }
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

// 정의문 = 개요 + 「해당:」 목록 + 「해당 없음:」 목록(10-21 활성 37건 중 35건이 이 꼴). 표지가 없으면 전부 개요.
function _issueDefParts(def) {
  var t = String(def || '').trim();
  var a = t.search(/해당\s*:/), b = t.search(/해당\s*없음\s*:/);
  if (a < 0 && b < 0) return { head: t, inc: '', exc: '' };
  var cut = Math.min(a < 0 ? t.length : a, b < 0 ? t.length : b);
  return {
    head: t.slice(0, cut).trim(),
    inc: a < 0 ? '' : t.slice(a, b > a ? b : t.length).replace(/^해당\s*:\s*/, '').trim(),
    exc: b < 0 ? '' : t.slice(b, a > b ? a : t.length).replace(/^해당\s*없음\s*:\s*/, '').trim()
  };
}

// 목록 글을 항목으로 — 괄호 밖 문장 끝에서 먼저 나누고, 문장 안은 괄호 밖 「, 」·「; 」에서 나눈다(2,321만 같은 숫자 쉼표는 뒤가 공백이 아니라 안 끊긴다).
// 조각이 「…며·…하고·…지만」 같은 이어지는 어미로 끝나면 목록이 아니라 설명 문장이라 그 문장은 한 줄로 둔다
// — 「사고·시정권고」처럼 「고」로 끝나는 명사가 많아 맨 「고」는 어미로 보지 않는다.
var _ISSUE_DEF_CONNECTIVE = /(며|하고|되고|있고|없고|다루고|이고|지만|으나|는데|하여|해서|되어|면서)$/;
function _issueDefItems(txt) {
  var out = [];
  _issueSplitTop(String(txt || '').trim(), function(s, k) {
    return /[.!?]/.test(s.charAt(k)) && /\s/.test(s.charAt(k + 1)) && !/[\d\s]/.test(s.charAt(k - 1) || ' ');
  }).forEach(function(sent) {
    var pieces = _issueSplitTop(sent, function(s, k) {
      return (s.charAt(k) === ',' || s.charAt(k) === ';') && /\s/.test(s.charAt(k + 1));
    }).map(function(x) { return x.replace(/[,;]$/, '').trim(); });
    var prose = pieces.slice(0, -1).some(function(x) { return _ISSUE_DEF_CONNECTIVE.test(x.replace(/\s*\([^()]*\)\s*$/, '')); });
    (pieces.length < 2 || prose ? [sent] : pieces).forEach(function(x) {
      x = x.replace(/\.$/, '').trim();
      if (x) out.push(x);
    });
  });
  return out;
}

function _issueDefHtml(def) {
  var t = _issueDefPublic(def);
  if (!t) return '';
  var p = _issueDefParts(t);
  function rows(arr) {
    if (arr.length < 2) return arr.map(function(x) { return '<div>' + escHtml(x) + '</div>'; }).join('');
    return arr.map(function(x) {
      return '<div style="display:flex;gap:6px"><span style="color:var(--text-tertiary)">·</span><span>' + escHtml(x) + '</span></div>';
    }).join('');
  }
  function list(label, txt) {
    var it = _issueDefItems(txt);
    return it.length ? '<div style="margin-top:6px"><b style="color:var(--text-primary);font-weight:600">' + label + '</b>' + rows(it) + '</div>' : '';
  }
  // 「해당/해당 없음」은 이슈 내용이 아니라 자동 연결 AI의 기준이라 제목은 그 뜻대로 달고 접어 둔다
  // (운영자 결정 10-21 — 펼쳐 두니 「해당 없음」이 이슈와 무관한 사실처럼 읽혔다; 잘못 붙은 기사를 가릴 때만 연다)
  var crit = list('연결하는 기사', p.inc) + list('연결하지 않는 기사', p.exc);
  return '<div style="font-size:12px;color:var(--text-secondary);line-height:1.7">' + rows(_impactSentences(p.head)) +
    (crit ? '<details style="margin-top:6px"><summary style="font-size:11px;color:var(--text-tertiary);cursor:pointer">자동 연결 기준 보기</summary>' + crit + '</details>' : '') +
  '</div>';
}

function _issueLabelPublic(txt) {
  var t = String(txt || '');
  return _issueIsAdmin() ? t : t.replace(/\s*\((?:proposed|pending|promoted|replaced)\)\s*$/i, '');
}

function _issueNotePublic(txt) {
  var t = String(txt || '');
  if (!t || _issueIsAdmin()) return t;
  return t.replace(/\s*\((?:세션[^)]*|KB[^)]*|자동[^)]*|공식 자료[^)]*)\)\s*$/, '').trim();
}

var _issueCache = null;        // [{...issue, _links:[...]}]
var _issueFilter = { stage: null, category: null, q: '' };   // q = 검색어(목록 ↔ 상세를 오가도 유지)
var _issueSearchTimer = null;
var selectedIssueId = null;
var _issueView = 'list';   // list | detail — 새로고침 후 화면 복원용
var _issueTab = null, _issueTabFor = null;   // 상세 탭(impact|timeline|laws|stake|cases)과 그 탭을 고른 이슈 id

function _issueStageBadge(stage, dormant) {
  var s = ISSUE_STAGES[stage] || ISSUE_STAGES['발생'];
  var h = '<span style="font-size:11px;font-weight:700;color:' + s.color + ';background:' + s.bg +
    ';padding:2px 9px;border-radius:10px;white-space:nowrap">' + s.label + '</span>';
  if (dormant) {
    h += '<span title="30일 이상 새 항목 연결이 없어 휴면 상태입니다 (새 항목이 연결되면 자동 해제)" ' +
      'style="font-size:11px;color:var(--text-tertiary);background:rgba(128,128,128,0.12);padding:2px 8px;border-radius:10px;white-space:nowrap">💤 휴면</span>';
  }
  return h;
}

// 최근 7일 사이 연결된 뉴스 건수 — 이슈의 현재 열기(🔥). 단계와 무관한 별도 신호.
function _issueHotCount(iss) {
  var cut = new Date(Date.now() - 7 * 86400000).toISOString().slice(0, 10);
  return (iss._links || []).filter(function(l) {
    return l.item_type === 'news' && l.item_date && l.item_date >= cut;
  }).length;
}

async function loadIssueMap(force) {
  var el = document.getElementById('issuemap-body');
  if (!el || !sb) return;
  if (!_issueCache || force) {
    el.innerHTML = '<div style="color:var(--text-secondary);padding:20px;text-align:center;font-size:12px">불러오는 중...</div>';
    try {
      var resp = await sb.from('issues')
        .select('id,title,definition,category,state,stage,dormant,resolution_kind,proposal_reason,source,impact_summary,impact_history,last_activity_at,created_at')
        .order('last_activity_at', { ascending: false });
      if (resp.error) throw resp.error;
      var issues = resp.data || [];
      // 전량 페이징 — PostgREST는 요청당 1,000행에서 자른다. 링크가 1,000행을 넘은 순간
      // (2026-08-27 실측 1,478행) 오래된 연결이 통째로 사라져 "타임라인이 비었다"로 보였다.
      // .range() 페이징에는 반드시 .order() — 정렬 없는 페이징은 행 누락이 비결정적이다. (#66·#71)
      var links = [];
      for (var _off = 0; _off < 50000; _off += 1000) {
        var lResp = await sb.from('issue_links')
          .select('id,issue_id,item_type,item_id,item_date,title,note,added_by,created_at')
          .order('id').range(_off, _off + 999);
        if (lResp.error) throw lResp.error;
        links = links.concat(lResp.data || []);
        if ((lResp.data || []).length < 1000) break;
      }
      var byIssue = {};
      links.forEach(function(l) { (byIssue[l.issue_id] = byIssue[l.issue_id] || []).push(l); });
      // 화면은 최신순을 전제로 한다(연대기·대표 선정) — 이슈별로 정렬해 종전 동작을 유지
      Object.keys(byIssue).forEach(function(k) {
        byIssue[k].sort(function(a, b) { return String(b.item_date || '').localeCompare(String(a.item_date || '')); });
      });
      issues.forEach(function(i) { i._links = byIssue[i.id] || []; });
      _issueCache = issues;
    } catch (e) {
      el.innerHTML = '<div style="color:#f66;padding:20px;text-align:center;font-size:12px">불러오기 실패: ' + escHtml((e && e.message) || String(e)) + '</div>';
      return;
    }
  }
  renderIssueMapList();
}

function renderIssueMapList() {
  var el = document.getElementById('issuemap-body');
  if (!el) return;
  _issueView = 'list';
  var q = _issueFilter.q || '';
  var h = '';

  // ── 검색 (2026-10-14 운영자 요청 — 이슈가 쌓여 칩만으로는 못 찾는다) ──
  // 글자를 칠 때마다 #issuemap-results만 다시 그린다(입력창까지 다시 그리면 초점이 빠진다).
  // 핸들러는 문자열 oninput이 아니라 아래서 코드로 묶는다 — 사내 콘솔 port_console_js.py는 식별자 참조만 따라가므로
  // 문자열 속 이름은 사내에서 빠진다(setIssueFilter가 그래서 DEFAULT_ENTRIES에 손으로 들어가 있다).
  h += '<div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-bottom:10px">' +
    '<div style="position:relative;flex:1;min-width:200px;max-width:420px">' +
      '<input type="text" id="issuemap-search" value="' + escHtml(q) + '" aria-label="이슈 검색" ' +
        'placeholder="이슈 검색 — 제목·정의·연결된 법령·기사·이해관계자 (공백으로 여러 단어)" ' +
        'style="width:100%;box-sizing:border-box;padding:8px 30px 8px 12px;font-size:12px;border:0.5px solid var(--border-mid);border-radius:var(--radius-md);background:var(--bg-secondary);color:var(--text-primary);font-family:inherit;outline:none"/>' +
      '<span id="issuemap-search-clear" role="button" tabindex="0" aria-label="검색 지우기" title="지우기" ' +
        'style="position:absolute;right:9px;top:50%;transform:translateY(-50%);cursor:pointer;color:var(--text-tertiary);font-size:13px;line-height:1;' + (q ? '' : 'display:none') + '">&#x2715;</span>' +
    '</div>' +
    '<span id="issuemap-search-count" style="font-size:11px;color:var(--text-secondary);white-space:nowrap"></span>' +
  '</div>';

  // ── 필터 칩 + 수동 등록 ──
  var counts = {};
  (_issueCache || []).filter(function(i) { return i.state === 'active' && !i.dormant && i.stage !== '해소'; })
    .forEach(function(i) { counts[i.stage] = (counts[i.stage] || 0) + 1; });
  h += '<div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap;margin-bottom:14px">';
  h += _issueChip('전체', !_issueFilter.stage && !_issueFilter.category, "setIssueFilter(null,null)");
  Object.keys(ISSUE_STAGES).forEach(function(s) {
    if (s === '해소') return;
    h += _issueChip(s + ' ' + (counts[s] || 0), _issueFilter.stage === s, "setIssueFilter('" + s + "',undefined)");
  });
  ISSUE_CATEGORIES.forEach(function(c) {
    h += _issueChip(c, _issueFilter.category === c, "setIssueFilter(undefined,'" + c + "')");
  });
  if (_issueIsAdmin()) h += '<button class="btn" onclick="createIssueManual()" style="margin-left:auto;font-size:11px;padding:4px 10px;white-space:nowrap"><i class="ti ti-plus"></i> 수동 등록</button>';
  h += '</div>';

  h += '<div id="issuemap-results">' + _issueMapResultsHtml() + '</div>';
  el.innerHTML = h;

  var inp = el.querySelector('#issuemap-search');
  if (inp) {
    inp.oninput = function() { _issueSearchInput(this.value); };
    inp.onkeydown = function(ev) { if (ev.key === 'Escape' && this.value) { _issueSearchSet(''); } };
  }
  var clr = el.querySelector('#issuemap-search-clear');
  if (clr) {
    clr.onclick = function() { _issueSearchSet(''); if (inp) inp.focus(); };
    clr.onkeydown = function(ev) { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); this.click(); } };
  }
  _issueSearchCount();
}

// 검색어 → 소문자 낱말 배열(공백 구분, 모두 있어야 일치 — 지식베이스 문서 검색과 같은 규칙)
function _issueSearchWords(q) {
  return String(q || '').toLowerCase().split(/\s+/).filter(Boolean);
}

// 이슈 하나가 검색 낱말에 맞는가. 제목·정의·분야·「#번호」에서 먼저 찾고, 거기 없는 낱말은 연결 항목 제목(법령·기사·
// 이해관계자·사례…)에서 찾는다. 돌려주는 값: null = 불일치, {hint:null} = 이슈 자체에서 일치,
// {hint:'언론기사 「…」'} = 연결 항목으로만 일치(카드에 왜 걸렸는지 한 줄로 보인다).
function _issueSearchHit(i, words) {
  var own = ('#' + i.id + ' ' + (i.title || '') + ' ' + (i.definition || '') + ' ' + (i.category || '')).toLowerCase();
  var left = words.filter(function(w) { return own.indexOf(w) < 0; });
  if (!left.length) return { hint: null };
  var links = i._links || [], picked = [], seen = {};
  for (var k = 0; k < left.length; k++) {
    var w = left[k], found = null;
    for (var j = 0; j < links.length; j++) {
      if (String(links[j].title || '').toLowerCase().indexOf(w) >= 0) { found = links[j]; break; }
    }
    if (!found) return null;
    if (!seen[found.id]) { seen[found.id] = 1; picked.push(found); }
  }
  var txt = picked.slice(0, 2).map(function(l) {
    var ty = ISSUE_ITEM_TYPES[l.item_type];
    var t = _issueLabelPublic(l.title).trim();
    if (t.length > 40) t = t.slice(0, 39) + '…';
    return (ty ? ty.label + ' ' : '') + '「' + t + '」';
  }).join(', ');
  return { hint: txt };
}

var _issueSearchStat = { active: 0, closed: 0 };   // 마지막으로 그린 결과 수(검색 중 건수 표시용)

// 목록 본문(제안 대기 · 활성 카드 · 휴면·해소) — 검색어·칩 필터를 적용해 HTML만 돌려준다
function _issueMapResultsHtml() {
  var all = _issueCache || [];
  var words = _issueSearchWords(_issueFilter.q);
  var hits = {};
  var pass = function(i) {
    if (!words.length) return true;
    var r = _issueSearchHit(i, words);
    if (!r) return false;
    if (r.hint) hits[i.id] = r.hint;
    return true;
  };
  var proposed = all.filter(function(i) { return i.state === 'proposed' && pass(i); });
  var actives  = all.filter(function(i) { return i.state === 'active' && !i.dormant && i.stage !== '해소' && pass(i); });
  var closed   = all.filter(function(i) { return i.state === 'active' && (i.dormant || i.stage === '해소') && pass(i); });

  if (_issueFilter.stage)    actives = actives.filter(function(i) { return i.stage === _issueFilter.stage; });
  if (_issueFilter.category) actives = actives.filter(function(i) { return i.category === _issueFilter.category; });
  _issueSearchStat = { active: actives.length, closed: closed.length };

  var h = '';

  // ── 제안 대기 (관리자 전용) ──
  if (isAdminUser() && proposed.length) {
    h += '<div style="background:rgba(239,158,39,0.10);border-radius:var(--radius-md);padding:12px 14px;margin-bottom:14px">' +
      '<div style="font-size:12px;font-weight:700;color:#b8791a;margin-bottom:9px"><i class="ti ti-bell"></i> 제안된 이슈 ' + proposed.length + '건 — 승인 대기</div>';
    proposed.forEach(function(i) {
      var reason = '';
      var pr = i.proposal_reason || {};
      if (pr.cluster_size) reason = '기사 ' + pr.cluster_size + '건' + (pr.days ? ' · ' + pr.days + '일' : '') + (pr.urgent_count ? ' · 긴급 ' + pr.urgent_count : '');
      else if (pr.signal)  reason = String(pr.signal);
      else if (pr.detail)  reason = String(pr.detail);   // 규제 제안 — 제목이 주제형이라 법령명·의안번호는 여기서 보인다(#231)
      h += '<div style="display:flex;align-items:center;gap:8px;background:var(--bg-secondary);border-radius:var(--radius-md);padding:8px 12px;margin-bottom:6px;flex-wrap:wrap">' +
        '<span style="font-size:12px;flex:1;min-width:160px"><span style="color:var(--text-tertiary);font-size:11px">#' + i.id + '</span> ' + escHtml(i.title) +
          (reason ? ' <span style="font-size:11px;color:var(--text-tertiary)">— ' + escHtml(reason) + '</span>' : '') + '</span>' +
        '<button class="btn" onclick="decideIssue(' + i.id + ',\'approve\')" style="font-size:11px;padding:3px 12px">승인</button>' +
        '<button class="btn" onclick="decideIssue(' + i.id + ',\'reject\')" style="font-size:11px;padding:3px 12px;color:var(--text-secondary)">기각</button>' +
      '</div>';
    });
    h += '</div>';
  }

  // ── 활성 이슈 카드 ──
  if (!actives.length) {
    h += '<div style="color:var(--text-secondary);padding:28px 20px;text-align:center;font-size:12px;line-height:1.8">' +
      (words.length ? '「' + escHtml(String(_issueFilter.q).trim()) + '」에 맞는 활성 이슈가 없습니다.' +
          (closed.length ? '<br>아래 휴면·해소 ' + closed.length + '건에는 있습니다.' : '') :
        all.length ? '조건에 맞는 이슈가 없습니다.' :
        '등록된 이슈가 없습니다.<br>뉴스 상세에서 <b>이슈에 연결</b>하거나 <b>수동 등록</b>으로 첫 이슈를 만들어 보세요.') + '</div>';
  } else {
    h += '<div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(280px,1fr));gap:10px">';
    actives.forEach(function(i) { h += _issueCardHtml(i, hits[i.id]); });
    h += '</div>';
  }

  // ── 휴면·해소 (접힘 — 검색 중이면 펼친다) ──
  if (closed.length) {
    h += '<details' + (words.length ? ' open' : '') + ' style="margin-top:16px;border-top:1px solid var(--border);padding-top:12px">' +
      '<summary style="font-size:12px;color:var(--text-secondary);cursor:pointer">휴면·해소 ' + closed.length + '건' + (words.length ? ' 일치' : ' 보기') + '</summary>' +
      '<div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(280px,1fr));gap:10px;margin-top:10px">' +
      closed.map(function(i) { return _issueCardHtml(i, hits[i.id]); }).join('') + '</div></details>';
  }

  return h;
}

// 입력창 글자 → 150ms 뒤 결과만 다시 그림(뉴스 검색 onNewsSearchInput과 같은 디바운스)
function _issueSearchInput(value) {
  clearTimeout(_issueSearchTimer);
  _issueSearchTimer = setTimeout(function() { _issueSearchSet(value, true); }, 150);
}

// 검색어를 정하고 결과·건수·✕를 갱신한다. fromInput = 입력창에서 온 값(입력창 value는 건드리지 않는다)
function _issueSearchSet(q, fromInput) {
  clearTimeout(_issueSearchTimer);
  _issueFilter.q = String(q || '');
  var el = document.getElementById('issuemap-body');
  if (!el) return;
  var inp = el.querySelector('#issuemap-search');
  if (inp && !fromInput && inp.value !== _issueFilter.q) inp.value = _issueFilter.q;
  var clr = el.querySelector('#issuemap-search-clear');
  if (clr) clr.style.display = _issueFilter.q ? '' : 'none';
  var res = el.querySelector('#issuemap-results');
  if (res) { res.innerHTML = _issueMapResultsHtml(); _issueSearchCount(); }
  else renderIssueMapList();
}

function _issueSearchCount() {
  var c = document.getElementById('issuemap-search-count');
  if (!c) return;
  if (!_issueSearchWords(_issueFilter.q).length) { c.textContent = ''; return; }
  c.textContent = '일치 ' + _issueSearchStat.active + '건' + (_issueSearchStat.closed ? ' · 휴면·해소 ' + _issueSearchStat.closed + '건' : '');
}

function _issueChip(label, on, onclick) {
  return '<span onclick="' + onclick + '" tabindex="0" role="button" style="font-size:11px;padding:4px 11px;border-radius:12px;cursor:pointer;white-space:nowrap;' +
    (on ? 'background:var(--accent);color:#fff' : 'background:var(--bg-secondary);color:var(--text-secondary);border:1px solid var(--border)') +
    '">' + escHtml(label) + '</span>';
}

function setIssueFilter(stage, category) {
  if (stage !== undefined)    _issueFilter.stage = (_issueFilter.stage === stage) ? null : stage;
  if (category !== undefined) _issueFilter.category = (_issueFilter.category === category) ? null : category;
  renderIssueMapList();
}

// hint: 검색이 연결 항목 제목으로만 걸렸을 때 그 항목(_issueSearchHit) — 왜 이 카드가 나왔는지 한 줄
function _issueCardHtml(i, hint) {
  var links = i._links || [];
  var hot   = _issueHotCount(i);
  var last  = (i.last_activity_at || '').slice(5, 10).replace('-', '/');
  var desc  = _issueDefHead(i.definition);
  return '<div onclick="showIssueDetail(' + i.id + ',true)" style="background:var(--bg-secondary);border:1px solid var(--border);border-radius:var(--radius-md);padding:12px 14px;cursor:pointer">' +
    '<div style="display:flex;align-items:center;gap:6px;margin-bottom:6px;flex-wrap:wrap">' +
      _issueStageBadge(i.stage, i.dormant) +
      (i.category ? '<span style="font-size:11px;color:var(--text-tertiary)">' + escHtml(i.category) + '</span>' : '') +
      (hot >= 3 ? '<span style="margin-left:auto;font-size:11px;color:#ef4444;white-space:nowrap">🔥 7일 ' + hot + '건</span>' : '') +
    '</div>' +
    '<div style="font-size:13px;font-weight:600;color:var(--text-primary);line-height:1.5;margin-bottom:2px">' + escHtml(i.title) + '</div>' +
    _issueCardTree(links) +
    (desc ? '<div class="iss-desc">' + escHtml(desc) + '</div>' : '') +
    (hint ? '<div title="' + escHtml(hint) + '" style="font-size:11px;color:var(--accent);margin-top:4px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap"><i class="ti ti-search"></i> 연결 항목 일치: ' + escHtml(hint) + '</div>' : '') +
    '<div style="font-size:11px;color:var(--text-tertiary);margin-top:6px">연결 ' + links.length + '건' +
      (last ? ' · 최근 ' + last : '') + '</div>' +
  '</div>';
}

// ── 목록 카드의 미리보기 관계도 (2026-10-03 운영자 요청) ──
// 이슈에서 세 갈래로 뻗는다: 관련법 / 이해관계자 / 관련 기사. 상세의 renderIssueMiniMap처럼 종류별 묶음
// ("언론기사 573건")으로 그리면 거의 모든 이슈의 구성이 같아 카드 28장이 같은 그림이 된다 — 카드는
// 이름(법령 약칭·기관·최신 기사 제목)을 보여 이슈끼리 구별되게 한다. 이미 받은 _links만 쓴다(추가 조회·AI 0).
// 둥근 그림(SVG) 대신 가지 모양 HTML인 이유: 법령·기관 이름이 길어 SVG 칸에선 잘리고, HTML은 줄을 넘겨 감싼다.
var ISSUE_LAW_SHORT = [
  ['정보통신망 이용촉진 및 정보보호 등에 관한 법률', '정보통신망법'],
  ['전기통신금융사기 피해 방지 및 피해금 환급에 관한 특별법', '통신사기피해환급법'],
  ['전기통신금융사기 피해 방지 및 피해자산 환급에 관한 특별법', '통신사기피해환급법'],   // 같은 법의 개정안 표기
  ['인공지능 발전과 신뢰 기반 조성 등에 관한 기본법', 'AI 기본법'],
  ['인공지능 데이터센터 산업 진흥에 관한 특별법', 'AIDC 특별법'],
  ['표시·광고의 공정화에 관한 법률', '표시광고법'],
  ['독점규제 및 공정거래에 관한 법률', '공정거래법'],
  ['이동통신단말장치 유통구조 개선에 관한 법률', '단통법'],
  ['위치정보의 보호 및 이용 등에 관한 법률', '위치정보법']
];
var ISSUE_ORG_SHORT = [
  ['국회 과학기술정보방송통신위원회', '국회 과방위'],
  ['과학기술정보통신부', '과기정통부'],
  ['개인정보보호위원회', '개인정보위'],
  ['방송미디어통신위원회', '방미통위']
];

function _issueByLinkId(a, b) { return Number(a.id) - Number(b.id); }

// 법령·DIFF 링크 하나 → { name: 약칭(시행령 등 꼬리 유지), st: { rank, label } | null }.
// 국회 개정안과 그 조문 대비 DIFF는 null — 관련법 줄에서 「국회 개정안 N건」으로 따로 센다.
// 상태는 날짜가 이긴다: 링크 제목의 (pending) 표식은 시행일이 지나도 그대로 남는다(#2 실측 — 10-01 시행분이 pending).
// 정식 이름 앞부분을 약칭으로 — 「… 시행령」 같은 꼬리는 그대로 붙는다. 카드 가지와 상세 관계도 노드가 같이 쓴다.
function _issueLawShort(name) {
  for (var k = 0; k < ISSUE_LAW_SHORT.length; k++) {
    if (name.indexOf(ISSUE_LAW_SHORT[k][0]) === 0) return ISSUE_LAW_SHORT[k][1] + name.slice(ISSUE_LAW_SHORT[k][0].length);
  }
  return name;
}

function _issueLawItem(l, today, recentCut) {
  var t = String(l.title || l.item_id || '');
  if (l.item_type === 'bill' || /일부개정법률안|의원안|개정안 조문 대비/.test(t)) return null;
  var name = _issueLawShort(t.replace(/\s*[(（].*$/, '').replace(/\s*[—–].*$/, '')
    .replace(/\s*제\s?\d+\s?조.*$/, '').replace(/\s*개정안?\s*$/, '').trim());
  var st = null;
  if (/proposed/.test(t)) st = { rank: 2, label: '개정 추진' };
  else if (!/replaced/.test(t)) {
    var m = t.match(/(\d{4}-\d{2}-\d{2})\s*시행/);
    var d = m ? m[1] : (l.item_type === 'diff' && /pending|promoted/.test(t) ? String(l.item_date || '') : '');
    if (d) {
      if (d > today) st = { rank: 3, label: '시행 예정' };
      else if (d >= recentCut) st = { rank: 4, label: '최근 시행' };
    } else if (/pending/.test(t)) st = { rank: 3, label: '시행 예정' };
  }
  return { name: name, st: st };
}

// 이해관계자 이름 — 괄호 설명은 떼되, 사람 이름처럼 짧으면(3자 이하) 직함이 정보라 남긴다.
function _issueStakeLabel(t) {
  var s = String(t || '').trim();
  var base = s.replace(/\s*[(（].*$/, '').trim();
  s = base.length >= 4 ? base : s.replace(/\s+([(（])/, '$1');
  ISSUE_ORG_SHORT.forEach(function(p) { s = s.split(p[0]).join(p[1]); });
  return s;
}

function _issueTreeRow(icon, label, body) {
  return '<div class="iss-row"><span class="iss-lb"><i class="ti ' + icon + '"></i> ' + escHtml(label) + '</span>' +
    '<span class="iss-chips">' + body + '</span></div>';
}

function _issueCardTree(links) {
  var today = _todayKstStr();
  var recentCut = new Date(Date.now() + 9 * 3600000 - 60 * 86400000).toISOString().slice(0, 10);
  var byId = (links || []).slice().sort(_issueByLinkId);   // 연결 순서 = 큐레이션 순서(중요한 것이 앞)
  var rows = [];

  // 관련법 — 같은 법은 칩 하나로 합치고(법령·DIFF 여러 건), 지금 움직이는 법(상태 있음)을 앞으로
  var groups = [], byName = {}, bills = 0;
  byId.forEach(function(l) {
    if (l.item_type === 'bill') { bills++; return; }
    if (l.item_type !== 'law' && l.item_type !== 'diff') return;
    var it = _issueLawItem(l, today, recentCut);
    if (!it || !it.name) return;
    var g = byName[it.name];
    if (!g) { g = byName[it.name] = { name: it.name, st: null, ord: groups.length }; groups.push(g); }
    if (it.st && (!g.st || it.st.rank > g.st.rank)) g.st = it.st;
  });
  // 같은 상태끼리는 법률 → 시행령 → 시행규칙 → 고시·기준 순, 그다음 연결 순서
  var lvl = function(n) { return /시행령$/.test(n) ? 1 : /시행규칙$/.test(n) ? 2 : /(법|법률)$/.test(n) ? 0 : 3; };
  groups.sort(function(a, b) {
    return ((b.st ? b.st.rank : 0) - (a.st ? a.st.rank : 0)) || (lvl(a.name) - lvl(b.name)) || (a.ord - b.ord);
  });
  if (groups.length || bills) {
    var lc = groups.slice(0, 3).map(function(g) {
      return '<span class="iss-chip iss-chip-law" title="' + escHtml(g.name + (g.st ? ' · ' + g.st.label : '')) + '">' +
        '<span class="iss-chip-t">' + escHtml(g.name) + '</span>' +
        (g.st ? '<span class="iss-chip-st">' + g.st.label + '</span>' : '') + '</span>';
    });
    if (bills) lc.push('<span class="iss-chip iss-chip-bill"><span class="iss-chip-t">국회 개정안 ' + bills + '건</span></span>');
    if (groups.length > 3) lc.push('<span class="iss-more">+' + (groups.length - 3) + '</span>');
    rows.push(_issueTreeRow('ti-scale', '관련법', lc.join('')));
  }

  // 이해관계자 — 큐레이션 순서 앞 4개(SK텔레콤은 대개 맨 끝에 붙어 있어 자연히 빠지고, 중심인 이슈에선 앞에 있다)
  var sh = byId.filter(function(l) { return l.item_type === 'stakeholder'; });
  if (sh.length) {
    var sc = sh.slice(0, 4).map(function(l) {
      var nm = _issueStakeLabel(l.title || l.item_id);
      return '<span class="iss-chip iss-chip-sh" title="' + escHtml(l.title || l.item_id) + '"><span class="iss-chip-t">' + escHtml(nm) + '</span></span>';
    });
    if (sh.length > 4) sc.push('<span class="iss-more">+' + (sh.length - 4) + '</span>');
    rows.push(_issueTreeRow('ti-users', '이해관계자', sc.join('')));
  }

  // 관련 기사 — 건수 + 가장 최근 기사 제목 한 줄(links는 loadIssueMap에서 최신순 정렬돼 있다)
  var news = (links || []).filter(function(l) { return l.item_type === 'news'; });
  if (news.length) {
    var hl = String(news[0].title || '');
    rows.push(_issueTreeRow('ti-news', '기사 ' + news.length + '건',
      '<span class="iss-news" title="' + escHtml(hl) + '">' + escHtml(hl) + '</span>'));
  }
  return rows.length ? '<div class="iss-tree">' + rows.join('') + '</div>' : '';
}

// ── 이슈 상세 ────────────────────────────────────────────────
// fresh = 목록 카드에서 새로 연 경우 — 같은 이슈라도 탭을 처음(영향 요약)으로 되돌린다.
// 그 밖의 다시 그리기(새로고침·단계 변경·연결 해제·요약 생성·과거 뉴스 보강·기사에서 돌아오기)는 보던 탭을 지킨다.
async function showIssueDetail(issueId, fresh) {
  var i = (_issueCache || []).find(function(x) { return String(x.id) === String(issueId); });
  if (!i) return;
  if (fresh) _issueTabFor = null;
  selectedIssueId = i.id;
  _issueView = 'detail';
  var all = (i._links || []).slice().sort(function(a, b) {
    return String(b.item_date || '').localeCompare(String(a.item_date || ''));
  });
  // 타임라인 대표 선정을 긴급도 우선으로 하기 위한 긴급도 맵(이슈당 1회 조회 후 캐시).
  // issue_links에는 긴급도가 없다 — title 캐시처럼 복사하지 않은 이유는 수정 시 동기화 부담.
  if (!i._urgency && sb) {
    var newsIds = all.filter(function(l) { return l.item_type === 'news'; }).map(function(l) { return l.item_id; });
    i._urgency = {};
    try {
      if (newsIds.length) {
        var ur = await sb.from('news_feed').select('id,urgency').in('id', newsIds);
        (ur.data || []).forEach(function(r) { i._urgency[String(r.id)] = r.urgency; });
      }
    } catch (e) { /* 긴급도 없이도 렌더는 계속 — 대표 선정만 제목 길이 폴백 */ }
  }
  var urgencyOf = function(l) { return (i._urgency && i._urgency[String(l.item_id)]) || ''; };
  var topicLinks = all.filter(function(l) { return l.item_type === 'law_topic'; });

  // 관련 법령의 하위법령(시행령·시행규칙·고시) — 법령 관계도의 위임 엣지에서 파생(운영자 지시 2026-08-26:
  // "이슈에 법만 넣어도 관련 법령에는 시행령도 보여야"). 이슈당 1회 조회 후 캐시.
  // law_graph는 매일 17시 재구축되는 산출물이라 읽기만 한다.
  if (!i._sublaws && sb && !topicLinks.length) {   // 주제 큐레이션이 있으면 통짜 파생은 만들지 않는다
    i._sublaws = {};
    try {
      var lawNames = all.filter(function(l) { return l.item_type === 'law'; })
        .map(function(l) { return String(l.title || '').replace(/\s*[(（].*$/, '').trim(); })
        .filter(function(v, k, arr) { return v && arr.indexOf(v) === k; });
      if (lawNames.length) {
        var nres = await sb.from('law_graph_nodes').select('id,name').in('name', lawNames);
        var idOf = {};
        (nres.data || []).forEach(function(n) { idOf[n.id] = n.name; });
        var ids = Object.keys(idOf);
        if (ids.length) {
          var eres = await sb.from('law_graph_edges').select('source_id,target_id')
            .in('source_id', ids).eq('relation_type', '하위법령');
          var tids = (eres.data || []).map(function(e) { return e.target_id; });
          if (tids.length) {
            var tres = await sb.from('law_graph_nodes').select('id,name,node_type').in('id', tids);
            var tmap = {};
            (tres.data || []).forEach(function(n) { tmap[n.id] = n; });
            (eres.data || []).forEach(function(e) {
              var parent = idOf[e.source_id], child = tmap[e.target_id];
              if (!parent || !child) return;
              var s = i._sublaws[parent] = i._sublaws[parent] || { decree: [], rules: [], noticeCount: 0 };
              if (child.node_type === 'decree') s.decree.push(child.name);
              else if (child.node_type === 'rules') s.rules.push(child.name);
              else s.noticeCount++;   // 고시·행정규칙은 수십 개라 칩 대신 건수+관계도 링크
            });
          }
        }
      }
    } catch (e) { /* 파생 조회 실패 시 기본 칩만 렌더 */ }
  }
  // 과거 사례·이해관계자·법령은 '이 이슈에서 일어난 사건'이 아니라 참조 정보다
  // — 연대기(시간축)와 섞지 않고 각자 섹션으로 뺀다.
  var cases = all.filter(function(l) { return l.item_type === 'kb_case'; });
  var stakeholders = all.filter(function(l) { return l.item_type === 'stakeholder'; });
  var links = all.filter(function(l) {
    return l.item_type !== 'kb_case' && l.item_type !== 'stakeholder' && l.item_type !== 'law'
      && l.item_type !== 'law_topic';
  });
  var admin = isAdminUser();

  // 관계도 주제 큐레이션 가져오기(운영자 지시 2026-08-26) — 법령 관계도가 3단 구조·참조관계를
  // 그리듯, 이슈도 주제 노드의 관계(조문 단위 역할 설명)를 그대로 쓴다. 주제가 연결된 이슈는
  // 이것이 '관련 법령'의 본문이 되고, 통짜 하위법령 파생(전파법 밑 고시 37건 같은)은 생략된다.
  if (topicLinks.length && !i._topicRel && sb) {
    i._topicRel = [];
    try {
      for (var ti = 0; ti < topicLinks.length; ti++) {
        var tn = await sb.from('law_graph_nodes').select('id,name,description')
          .eq('name', topicLinks[ti].item_id).eq('node_type', 'topic').maybeSingle();
        if (!tn.data) continue;
        var te = await sb.from('law_graph_edges').select('source_id,target_id,description')
          .or('source_id.eq.' + tn.data.id + ',target_id.eq.' + tn.data.id);
        var otherIds = (te.data || []).map(function(e) {
          return e.source_id === tn.data.id ? e.target_id : e.source_id;
        });
        var rels = [];
        if (otherIds.length) {
          var on = await sb.from('law_graph_nodes').select('id,name,node_type').in('id', otherIds);
          var omap = {};
          (on.data || []).forEach(function(n) { omap[n.id] = n; });
          (te.data || []).forEach(function(e) {
            var o = omap[e.source_id === tn.data.id ? e.target_id : e.source_id];
            if (o) rels.push({ law: o.name, ntype: o.node_type, desc: e.description || '' });
          });
        }
        i._topicRel.push({ name: tn.data.name, desc: tn.data.description || '', rels: rels });
      }
    } catch (e) { i._topicRel = null; /* 실패 시 통짜 파생으로 폴백 */ }
  }

  var h = '<div style="margin-bottom:12px">' +
    '<span onclick="renderIssueMapList()" tabindex="0" role="button" style="font-size:11px;color:var(--accent);cursor:pointer"><i class="ti ti-arrow-left"></i> 이슈 목록</span>' +
  '</div>';

  // ── 헤더 카드 ──
  h += _issueCardOpen() +
    '<div style="display:flex;align-items:center;gap:6px;margin-bottom:8px;flex-wrap:wrap">' +
      _issueStageBadge(i.stage, i.dormant) +
      (i.category ? '<span style="font-size:11px;color:var(--text-secondary);background:var(--bg-secondary);padding:2px 9px;border-radius:10px">' + escHtml(i.category) + '</span>' : '') +
      (i.resolution_kind ? '<span style="font-size:11px;color:var(--text-tertiary)">· 종결: ' + escHtml(i.resolution_kind) + '</span>' : '') +
      '<span style="margin-left:auto;font-size:11px;color:var(--text-tertiary)"><i class="ti ti-clock"></i> 최근 ' +
        escHtml((i.last_activity_at || '').slice(5, 10).replace('-', '/')) + ' · 연결 ' + all.length + '건</span>' +
    '</div>' +
    '<div style="font-size:17px;font-weight:700;color:var(--text-primary);line-height:1.45;margin-bottom:5px">' + escHtml(i.title) + '</div>' +
    _issueDefHtml(i.definition) +
    (admin ? '<div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap;margin-top:10px;padding-top:10px;border-top:1px solid var(--border)">' +
      '<span style="font-size:11px;color:var(--text-tertiary)">단계 변경</span>' +
      Object.keys(ISSUE_STAGES).map(function(s) {
        return _issueChip(s, i.stage === s, "setIssueStage(" + i.id + ",'" + s + "')");
      }).join('') + '</div>' : '') +
  _issueCardClose();

  // ── 이슈 관계도 카드 — 이슈 중심 1-hop만. 전역 인용망(hairball)은 그리지 않는다. ──
  var mapSvg = renderIssueMiniMap(i, all);
  if (mapSvg) {
    h += _issueCardOpen() +
      _issueSecTitle('ti-sitemap', '이슈 관계도', '직접 연결만 표시, 노드 클릭 시 상세') +
      mapSvg +
    _issueCardClose();
  }

  // ── 관계도 아래 칸은 탭으로 나눈다(2026-10-03 운영자 요청) — 한 줄로 이어 붙이면 연대기가 길 때
  //    결론인 SKT 영향 요약이 맨 아래로 밀려 스크롤로 찾아야 했다. 머리글·관계도는 탭 밖에 두고,
  //    칸마다 문자열을 따로 모아 탭 패널로 감싼다. 패널은 모두 DOM에 두고 표시만 바꾼다 —
  //    숨은 패널 안의 id(issue-archive-result·issue-impact-box)를 보강·요약 생성 함수가 그대로 찾는다.
  var hTop = h, issuePane = {};
  h = '';

  // 연대기 타임라인 카드
  h += _issueCardOpen() +
    '<div style="display:flex;align-items:center;gap:8px;margin-bottom:10px;flex-wrap:wrap">' +
      '<span style="font-size:13px;font-weight:600;color:var(--text-primary)"><i class="ti ti-timeline"></i> 연대기 타임라인</span>' +
      (isAdminUser() ? '<button class="btn" id="issue-archive-btn" onclick="enrichIssueArchive(' + i.id + ')" ' +
        'title="네이버·구글에서 60일 이전 기사를 다시 찾아 이슈에 붙입니다" ' +
        'style="margin-left:auto;font-size:11px;padding:3px 11px"><i class="ti ti-history-toggle"></i> 과거 뉴스 보강</button>' : '') +
    '</div>' +
    '<div id="issue-archive-result"></div>';
  if (!links.length) {
    h += '<div style="font-size:12px;color:var(--text-secondary);padding:14px;background:var(--bg-secondary);border-radius:var(--radius-md);line-height:1.7">' +
      '아직 연결된 항목이 없습니다. 뉴스 상세 화면의 <b>이슈에 연결</b> 버튼으로 기사를 붙이면 여기에 시간순으로 쌓입니다.</div>';
  } else {
    // 같은 날 같은 사건의 보도가 수십 건씩 쌓이므로 (날짜+종류)로 묶어 대표 1건 + '외 N건'으로 접는다.
    // 묶지 않으면 연대기가 아니라 기사 목록이 되어 경과 파악이 불가능해진다.
    // 내부 스크롤을 두지 않는다 — 페이지를 그대로 내려 읽는 편이 연대기 파악에 낫다(운영자 지시).
    h += '<div style="border-left:2px solid var(--border);padding-left:14px">';
    var groups = [], gkey = {};
    links.forEach(function(l) {
      var k = (l.item_date || '?') + '|' + l.item_type;
      if (!gkey[k]) { gkey[k] = { date:l.item_date, type:l.item_type, items:[] }; groups.push(gkey[k]); }
      gkey[k].items.push(l);
    });
    var lastYear = null;
    groups.forEach(function(g) {
      var t = ISSUE_ITEM_TYPES[g.type] || { icon:'ti-point', label:g.type };
      var d = (g.date || '').slice(5).replace('-', '/');
      // 보도자료 아카이브는 2년치라 연도가 섞인다 — 연도가 바뀌는 지점에 구분선
      var yr = (g.date || '').slice(0, 4);
      if (yr && yr !== lastYear) {
        lastYear = yr;
        h += '<div style="font-size:11px;font-weight:700;color:var(--text-secondary);margin:0 0 8px;padding-top:2px">' + yr + '년</div>';
      }
      // 대표: 긴급도 우선(긴급>보통>그외) → 제목 길이 — 하루치 보도 중 가장 무게 있는 기사가 경과의 한 줄이 된다
      var head = g.items.slice().sort(function(a, b) {
        var ua = urgencyOf(a) === '긴급' ? 2 : (urgencyOf(a) === '보통' ? 1 : 0);
        var ub = urgencyOf(b) === '긴급' ? 2 : (urgencyOf(b) === '보통' ? 1 : 0);
        if (ua !== ub) return ub - ua;
        return (b.title || '').length - (a.title || '').length;
      })[0];
      var rest = g.items.filter(function(l) { return l.id !== head.id; });
      h += '<div style="margin-bottom:12px">' +
        '<div style="font-size:11px;color:var(--text-tertiary);margin-bottom:2px">' +
          (d ? d + ' · ' : '') + '<i class="ti ' + t.icon + '"></i> ' + escHtml(t.label) +
          (g.type === 'news' ? ' <i class="ti ti-lock" title="이슈 연결로 영구 보관됩니다"></i>' : '') +
          (_issueIsAdmin() && head.added_by === 'auto' ? ' <span style="color:var(--text-tertiary)">· 자동</span>' : '') +
        '</div>' +
        '<div style="font-size:12px;color:var(--text-primary);line-height:1.6">' +
          '<span onclick="openIssueLinkItem(' + head.id + ')" style="cursor:pointer">' + escHtml(_issueLabelPublic(head.title || head.item_id)) + '</span>' +
          (admin ? ' <span onclick="unlinkIssueItem(' + head.id + ')" title="연결 해제" style="cursor:pointer;color:var(--text-tertiary);font-size:11px">✕</span>' : '') +
        '</div>' +
        (_issueNotePublic(head.note) ? '<div style="font-size:11px;color:var(--text-secondary);line-height:1.6;margin-top:2px">' + escHtml(_issueNotePublic(head.note)) + '</div>' : '');
      if (rest.length) {
        h += '<details style="margin-top:3px"><summary style="font-size:11px;color:var(--text-tertiary);cursor:pointer">외 ' + rest.length + '건</summary>' +
          rest.map(function(l) {
            return '<div style="font-size:11px;color:var(--text-secondary);line-height:1.7;margin-top:3px">' +
              '<span onclick="openIssueLinkItem(' + l.id + ')" style="cursor:pointer">· ' + escHtml(l.title || l.item_id) + '</span>' +
              (admin ? ' <span onclick="unlinkIssueItem(' + l.id + ')" title="연결 해제" style="cursor:pointer;color:var(--text-tertiary)">✕</span>' : '') +
            '</div>';
          }).join('') + '</details>';
      }
      h += '</div>';
    });
    h += '</div>';
  }
  h += _issueCardClose();
  issuePane.timeline = h;
  h = '';

  // 관련 법령 카드 — 그래프가 아니라 칩. 개정 진행 상황을 배지로 함께 보여준다.
  // 주제 큐레이션이 있으면 주제의 법령 목록이 '관련 법령'의 정본(운영자 지시 2026-08-27:
  // "관련된 게 1개가 아니라 3개") — 주제와 겹치는 직접 연결 칩은 숨겨 중복·불일치를 없앤다.
  // DIFF 링크는 개정 진행 배지가 별도 정보라 항상 칩으로 남긴다.
  var lawLinks = all.filter(function(l) { return l.item_type === 'law' || l.item_type === 'diff'; });
  var _topicLawNames = {};
  (i._topicRel || []).forEach(function(tp) { tp.rels.forEach(function(r) { _topicLawNames[r.law] = 1; }); });
  var chipLinks = lawLinks.filter(function(l) {
    if (l.item_type === 'diff') return true;
    var nm = String(l.title || l.item_id).replace(/\s*[(（].*$/, '').trim();
    return !_topicLawNames[nm];
  });
  var hasTopic = (i._topicRel || []).length > 0;
  // 연결된 법령이 없으면 탭째 숨긴다(이해관계자·과거 사례와 같은 규칙)
  var lawCount = chipLinks.length + (i._topicRel || []).reduce(function(s, tp) { return s + tp.rels.length; }, 0);
  if (lawLinks.length || hasTopic) {
    h += _issueCardOpen() + _issueSecTitle('ti-scale', '관련 법령', '');
    // 칩은 줄바꿈을 허용한다 — nowrap이면 긴 법령명+배지가 카드 오른쪽 밖으로 잘렸다(2026-10-03 「…시행 예」)
    if (chipLinks.length) h += '<div style="display:flex;flex-wrap:wrap;gap:6px">' +
      chipLinks.map(function(l) {
        var st = _issueLawState(l);
        var name = String(l.title || l.item_id).replace(/\s*\((proposed|pending|promoted)\)\s*$/, '');
        return '<span onclick="openIssueLinkItem(' + l.id + ')" style="font-size:11px;padding:5px 11px;border-radius:12px;cursor:pointer;max-width:100%;word-break:keep-all;line-height:1.5;' +
          'background:' + st.bg + ';color:' + st.color + '">' + (st.badge ? '<i class="ti ti-alert-triangle"></i> ' : '') + escHtml(name) +
          (st.badge ? ' · ' + escHtml(st.badge) : '') + '</span>';
      }).join('') + '</div>';

    // ① 주제 큐레이션(우선) — 관계도의 주제 노드가 가진 조문 단위 관계를 그대로 렌더.
    //    "전파법 전체의 고시 37건"이 아니라 "이 제도와 관련된 법령과 그 역할"이 나온다.
    (i._topicRel || []).forEach(function(tp) {
      h += '<div style="margin-top:10px;padding:10px 12px;background:var(--bg-secondary);border-radius:var(--radius-md)">' +
        '<div style="font-size:11px;color:var(--text-tertiary);margin-bottom:6px"><i class="ti ti-topology-star-3"></i> 관계도 주제: <b style="color:var(--text-secondary)">' + escHtml(tp.name) + '</b>' +
          ' · <span data-t="' + escHtml(tp.name) + '" onclick="goLawmapTopic(this.getAttribute(\'data-t\'))" style="color:var(--accent);cursor:pointer;text-decoration:underline">관계도에서 보기</span></div>' +
        (tp.desc ? '<div style="font-size:11px;color:var(--text-secondary);line-height:1.6;margin-bottom:7px">' + escHtml(tp.desc) + '</div>' : '') +
        tp.rels.map(function(r) {
          var col = { law:'#2ea060', decree:'#1f9e9e', rules:'#1f9e9e', notice:'#e08a3c' }[r.ntype] || '#888780';
          return '<div style="font-size:11px;line-height:1.7;margin-bottom:4px">' +
            '<span data-law="' + escHtml(r.law) + '" onclick="openLawByName(this.getAttribute(\'data-law\'))" ' +
              'style="color:' + col + ';font-weight:600;cursor:pointer">' + escHtml(r.law) + '</span>' +
            (r.desc ? ' <span style="color:var(--text-secondary)">— ' + escHtml(r.desc) + '</span>' : '') + '</div>';
        }).join('') + '</div>';
    });

    // ② 통짜 하위법령 파생(폴백) — 주제 큐레이션이 없는 이슈에서만.
    //    고시·행정규칙은 법률당 수십 개라 칩 대신 건수만 — 전부 보려면 법령 관계도로.
    Object.keys(i._sublaws || {}).forEach(function(parent) {
      var s = i._sublaws[parent];
      var subs = (s.decree || []).concat(s.rules || []);
      if (!subs.length && !s.noticeCount) return;
      h += '<div style="margin-top:8px;padding-left:10px;border-left:2px solid var(--border);font-size:11px;color:var(--text-tertiary)">' +
        escHtml(parent) + '의 하위법령 · ' +
        subs.slice(0, 4).map(function(nm) {
          return '<span data-law="' + escHtml(nm) + '" onclick="openLawByName(this.getAttribute(\'data-law\'))" ' +
            'style="color:#16807f;background:rgba(31,158,158,0.12);padding:2px 9px;border-radius:10px;cursor:pointer;max-width:100%;word-break:keep-all;display:inline-block;margin:2px 3px 0 0">' +
            escHtml(nm) + '</span>';
        }).join('') +
        (s.noticeCount ? ' <span onclick="go(\'lawmap\',null)" style="cursor:pointer;text-decoration:underline">고시·행정규칙 ' + s.noticeCount + '건 — 법령 관계도에서</span>' : '') +
      '</div>';
    });
    h += _issueCardClose();
    issuePane.laws = h;
  }
  h = '';

  // ── 이해관계자 카드 — 찬반 라벨 없이 '누가 어떤 입장·행동인지' 요지 문장만 (성향 단정어 금지 가드와 동일 철학) ──
  if (stakeholders.length) {
    h += _issueCardOpen() + _issueSecTitle('ti-users', '이해관계자', '입장 요지 — 해석은 원문으로') +
      '<div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(280px,1fr));gap:8px">' +
      stakeholders.map(function(l) {
        return '<div style="background:var(--bg-secondary);border-radius:var(--radius-md);padding:10px 12px">' +
          '<div style="font-size:12px;font-weight:600;color:var(--text-primary)">' + escHtml(l.title || l.item_id) +
            (admin ? ' <span onclick="unlinkIssueItem(' + l.id + ')" title="제거" style="cursor:pointer;color:var(--text-tertiary);font-size:11px">✕</span>' : '') + '</div>' +
          (_issueNotePublic(l.note) ? '<div style="font-size:11px;color:var(--text-secondary);line-height:1.65;margin-top:3px">' + escHtml(_issueNotePublic(l.note)) + '</div>' : '') +
        '</div>';
      }).join('') + '</div>' + _issueCardClose();
    issuePane.stake = h;
  }
  h = '';

  // ── SKT 영향 요약 카드 — 무슨 일 / 왜 중요 / 무엇을 해야 3문 + 근거 [n] ──
  h += _issueCardOpen() +
    '<div style="display:flex;align-items:center;gap:8px;margin-bottom:10px;flex-wrap:wrap">' +
      '<span style="font-size:13px;font-weight:600;color:var(--text-primary)"><i class="ti ti-building-broadcast-tower"></i> SKT 영향 요약</span>' +
      (i.impact_summary && i.impact_summary.generated_at
        ? '<span style="font-size:11px;color:var(--text-tertiary)">' +
            (_issueIsAdmin() ? escHtml((i.impact_summary.model || '').replace(/-\d{8}$/, '')) + ' · ' : '') +
            escHtml(String(i.impact_summary.generated_at).slice(0, 10)) + ' 기준</span>'
        : '') +
      (isAdminUser() ? '<button class="btn" onclick="generateIssueImpact(' + i.id + ')" style="margin-left:auto;font-size:11px;padding:3px 11px">' +
        (i.impact_summary ? '<i class="ti ti-refresh"></i> 다시 생성' : '<i class="ti ti-sparkles"></i> 생성') + '</button>' : '') +
    '</div>' +
    '<div id="issue-impact-box">' + _issueImpactHtml(i, all) + '</div>' +
  _issueCardClose();
  issuePane.impact = h;
  h = '';

  // ── 과거 유사 사례 카드 — 60일 뉴스로는 볼 수 없는 옛 사건. 세션 웹리서치로 KB에 적재한 문서. ──
  if (cases.length) {
    h += _issueCardOpen() + _issueSecTitle('ti-history', '과거 유사 사례', '') +
      '<div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(240px,1fr));gap:8px">' +
      cases.map(function(l) {
        return '<div onclick="openIssueCase(\'' + escHtml(l.item_id) + '\')" style="background:var(--bg-secondary);border-radius:var(--radius-md);padding:10px 12px;cursor:pointer">' +
          '<div style="font-size:12px;font-weight:600;color:var(--text-primary);line-height:1.5">' + escHtml(l.title || l.item_id) + '</div>' +
          '<div style="font-size:11px;color:var(--text-tertiary);margin-top:3px">지식베이스 · 웹 리서치 보강' +
            (admin ? ' <span onclick="event.stopPropagation();unlinkIssueItem(' + l.id + ')" title="연결 해제" style="cursor:pointer">✕</span>' : '') + '</div>' +
        '</div>';
      }).join('') + '</div>' + _issueCardClose();
    issuePane.cases = h;
  }

  // ── 탭 바 + 패널 — 결론(영향 요약)이 먼저, 0건 칸은 탭째 숨긴다 ──
  var tabs = [
    { key:'impact',   label:'영향 요약' },
    { key:'timeline', label:'경과',       n: links.length },
    { key:'laws',     label:'관련 법령',  n: lawCount },
    { key:'stake',    label:'이해관계자', n: stakeholders.length },
    { key:'cases',    label:'과거 사례',  n: cases.length }
  ].filter(function(t) { return issuePane[t.key]; });
  // 다른 이슈(또는 목록에서 새로 연 이슈)는 영향 요약부터 — 요약이 아직 없으면 빈 안내 대신 경과부터.
  if (_issueTabFor !== i.id || !issuePane[_issueTab]) {
    _issueTab = (i.impact_summary && i.impact_summary.what) ? 'impact' : 'timeline';
  }
  _issueTabFor = i.id;
  h = hTop +
    '<div id="issue-tabs" class="issue-tabs" role="tablist">' +
      tabs.map(function(t) {
        var on = t.key === _issueTab;
        return '<button class="guide-chip' + (on ? ' active' : '') + '" role="tab" aria-selected="' + on + '" data-itab-btn="' + t.key + '" ' +
          'onclick="switchIssueTab(\'' + t.key + '\')">' + escHtml(t.label) + (t.n ? '<span>' + t.n + '</span>' : '') + '</button>';
      }).join('') +
    '</div>' +
    '<div id="issue-tab-panes">' +
      tabs.map(function(t) {
        return '<div role="tabpanel" data-itab="' + t.key + '"' + (t.key === _issueTab ? '' : ' style="display:none"') + '>' + issuePane[t.key] + '</div>';
      }).join('') +
    '</div>';

  var el = document.getElementById('issuemap-body');
  if (el) { el.innerHTML = h; _issueScrollTop(el); }
}

// 이슈 상세 탭 전환 — 다시 그리지 않고 표시만 바꾼다.
// 연대기를 내려 읽다가 탭을 누르면 새 칸의 처음이 붙박이 탭 바로 아래에 오게 되감는다
// (탭 바 위의 관계도까지 올리면 새 칸이 화면 밖에 남는다). 아직 탭 위쪽을 보고 있으면 그대로 둔다.
function switchIssueTab(tab) {
  _issueTab = tab;
  document.querySelectorAll('#issue-tab-panes [data-itab]').forEach(function(p) {
    p.style.display = p.getAttribute('data-itab') === tab ? '' : 'none';
  });
  document.querySelectorAll('#issue-tabs [data-itab-btn]').forEach(function(b) {
    var on = b.getAttribute('data-itab-btn') === tab;
    b.classList.toggle('active', on);
    b.setAttribute('aria-selected', on ? 'true' : 'false');
  });
  var bar = document.getElementById('issue-tabs'), panes = document.getElementById('issue-tab-panes');
  var sc = bar && bar.closest ? bar.closest('.content') : null;
  if (!bar || !panes || !sc) return;
  var gap = parseFloat(getComputedStyle(bar).marginBottom) || 0;
  var over = bar.getBoundingClientRect().bottom + gap - panes.getBoundingClientRect().top;
  if (over > 0) sc.scrollTop -= over;
}

async function setIssueStage(issueId, stage) {
  if (!sb || !isAdminUser()) return;
  var i = (_issueCache || []).find(function(x) { return String(x.id) === String(issueId); });
  if (!i || i.stage === stage) return;
  if (stage === '해소' && !confirm('이 이슈를 해소로 전환합니다.\n(해소된 이슈는 이후 사례 아카이브로 적재됩니다)')) return;
  var prev = i.stage;
  i.stage = stage;
  showIssueDetail(issueId);
  try {
    var patch = { stage: stage, updated_at: new Date().toISOString() };
    if (stage === '해소' && !i.resolution_kind) patch.resolution_kind = '자연 소멸';
    var r = await sb.from('issues').update(patch).eq('id', issueId);
    if (r.error) throw r.error;
    if (patch.resolution_kind) i.resolution_kind = patch.resolution_kind;
  } catch (e) {
    i.stage = prev;
    showIssueDetail(issueId);
    alert('단계 변경 실패: ' + ((e && e.message) || e));
  }
}

// 제안 승인/기각/해소 — 서버측 파이프(operator-webhook) 호출. 텔레그램 버튼과 같은 로직
// 한 벌을 쓰므로 두 경로의 동작이 어긋나지 않는다. 승인 시 과거 뉴스 보강도 서버가 수행.
async function decideIssue(issueId, action) {
  if (!sb || !isAdminUser()) return;
  if (action === 'reject' && !confirm('이 제안을 기각합니다. (같은 이슈가 다시 제안되지 않습니다)')) return;
  try {
    var s = await sb.auth.getSession();
    var session = s.data && s.data.session;
    if (!session) throw new Error('로그인이 필요합니다.');
    var base = (getConfig().sbUrl || DEFAULT_SB_URL).replace(/\/+$/, '');
    var res = await fetch(base + '/functions/v1/operator-webhook', {
      method: 'POST',
      headers: { 'Authorization': 'Bearer ' + session.access_token, 'content-type': 'application/json' },
      body: JSON.stringify({ action: action, issue_id: issueId })
    });
    var data = await res.json();
    if (data.error) throw new Error(data.error.message || '처리 실패');
    _issueCache = null;
    await loadIssueMap(true);
    if (data.result) alert(data.result);
  } catch (e) {
    alert('처리 실패: ' + ((e && e.message) || e));
  }
}

async function createIssueManual() {
  if (!sb) return;
  if (!currentProfile) { alert('이슈 등록은 로그인 후 이용할 수 있습니다.'); return; }
  var title = prompt('이슈 제목 (예: SKT 3G 서비스 종료 추진)');
  if (!title || !title.trim()) return;
  var def = prompt('한 줄 정의 — 무엇이 쟁점인가? (생략 가능)') || null;
  var cat = prompt('카테고리 — ' + ISSUE_CATEGORIES.join(' / '), '기타');
  if (cat && ISSUE_CATEGORIES.indexOf(cat) < 0) cat = '기타';
  try {
    var r = await sb.from('issues').insert({
      title: title.trim(), definition: def, category: cat || '기타',
      state: 'active', stage: '발생', source: 'manual'
    }).select('id').single();
    if (r.error) throw r.error;
    _issueCache = null;
    await loadIssueMap(true);
    showIssueDetail(r.data.id);
  } catch (e) {
    alert('등록 실패: ' + ((e && e.message) || e));
  }
}

// 항목 클릭 — 다른 탭으로 튕기지 않고 이슈맵 안에서 상세를 연다(맥락 유지가 이슈맵의 요지).
function _findIssueLink(linkId) {
  var found = null;
  (_issueCache || []).forEach(function(i) {
    (i._links || []).forEach(function(l) { if (String(l.id) === String(linkId)) found = l; });
  });
  return found;
}

function _issueBackBar(label) {
  return '<div style="margin-bottom:12px">' +
    '<span onclick="showIssueDetail(' + selectedIssueId + ')" tabindex="0" role="button" style="font-size:11px;color:var(--accent);cursor:pointer">' +
      '<i class="ti ti-arrow-left"></i> ' + escHtml(label || '이슈로 돌아가기') + '</span></div>';
}

// ── 이슈맵 기사 본문 읽기 보기 (2026-10-07) ─────────────────────
// 저장 본문은 줄바꿈 없는 한 덩어리(연결 기사 2,817건 중 1,365건이 1,500자에서 잘림)에 제목 반복·공유 버튼 글자·
// 사진 설명이 섞여 있다. 화면에서만 다듬는다 — DB 본문은 그대로(자문·요약이 원문을 쓴다). AI 호출 0회.
// ① 머리(기자 줄 앞: 부제·사진 설명)와 본문을 나누고 ② 문장 두세 개씩 문단으로 ③ 지금 보고 있는 이슈의 제목·정의 낱말로
// 문장마다 점수를 매겨 핵심 문장은 배경(NB_REL_STRONG 이상), 관련 문장은 낱말만 굵게(NB_REL_LIGHT 이상) 표시한다.
// 같은 기사라도 어느 이슈에서 열었느냐에 따라 표시가 다르다(표본 105건: 이슈 둘 이상 기사 36건 중 33건이 이슈마다 다름,
// 배경 문장은 기사당 중앙값 16%·상위 10% 38%). 규칙 시험: node tests/issue_news_body.test.js
var _NB_JUNK = [
  /SNS 기사보내기[\s\S]{0,400}?닫기/g,
  /글자크기 설정[\s\S]{0,60}?변경됩니다\.?/g,
  /공유하기(?:\s+(?:X|카카오톡|카카오스토리|페이스북|트위터|복사하기|URL\s?복사|링크\s?복사|답글쓰기|댓글쓰기|밴드|이메일|스크랩|기사스크랩|인쇄|프린트))+/g,
  /(?:입력|수정|승인|등록|기사입력|업데이트|발행일)\s*:?\s*\d{4}[.\-]\s?\d{1,2}[.\-]\s?\d{1,2}\.?(?:\s*\([월화수목금토일]\))?(?:\s*\d{1,2}:\d{2}(?::\d{2})?)?/g,
  /\d{4}-\d{2}-\d{2} \d{2}:\d{2}(?::\d{2})?(?:\s*[ㅣ|│]\s*\d{4}-\d{2}-\d{2} \d{2}:\d{2}(?::\d{2})?)?/g,
  /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g,
  /(?:이전|다음) 기사\s?보기|본문 글씨 (?:줄이기|키우기)|(?:^|\s)advertisement(?=\s)|기사\s?스크랩|프린트하기|인쇄하기|바로가기/g
];
// 본문 뒤 잡음 — 관련기사 목록·저작권 줄부터 끝까지(본문 뒤쪽 70% 안에 나올 때만)
var _NB_TAIL = /\s(?:관련\s?기사|저작권자\s?[©ⓒ(]|Copyright\s?[©ⓒ(]|무단\s?전재|이 기자가 작성한 다른 기사|기자의 다른 기사|많이 본 뉴스|인기 기사)/;
// 기자 줄 — [뉴스토마토 이지은 기자]·(서울=연합뉴스) 홍길동 기자 =·|스마트투데이=최아랑 기자| (방송 원고의 [기자]는 이름이 없어 빠진다)
var _NB_BYLINE = /[\[［【]\s*[^\[\]［］【】\n]{2,30}?기자\s*[\]］】]\s*=?|[|｜]\s*[^|｜\[\]\n]{2,24}?기자\s*[|｜]|\(\s*[가-힣]+\s*=\s*[^)\n]{1,12}\)\s*(?:[가-힣]{2,4}\s+){1,6}기자\s*=|(?:^|\s)[가-힣]{2,4}\s+기자\s*=/g;
// 사진 출처 표시 — 바로 앞의 짧은(「…하고 있다」류) 문장은 사진 설명으로 따로 흐리게
var _NB_PHOTO = /\(\s*(?:사진|이미지|그래픽|자료|출처)\s*[=＝:][^)\n]{0,30}\)|\[\s*(?:사진|이미지|그래픽|자료|출처)\s*(?:제공)?\s*[=＝:][^\]\n]{0,30}\]|(?:사진|이미지|출처)\s*[=＝ㅣ|]\s*[^\s\[\]()]{1,20}(?:\s*기자)?|ⓒ\s*\S+|\d{4}\.\d{1,2}\.\d{1,2}\.?(?=\s|$)|\[연합뉴스\]/g;
var _NB_CAPTION_END = /(?:(?:하고|고|어|아|해|돼|되어|여|며) 있다|모습|전경|사옥|로고|참여사|기념촬영)\.?\s*$/;
var NB_BODY_MAX = 4000;   // 저장 본문 최대 3,379자(2026-10-07 실측) — 넉넉히 다 보여 준다

function _nbNorm(s) { return String(s || '').replace(/[ \t ]+/g, ' ').trim(); }

function _nbSentences(text) {
  // 문장 끝 = 한글 + 마침표·물음표·느낌표(+닫는 따옴표·괄호) 뒤 공백. 숫자 사이 점(3.9조·2026.10.6)은 끊지 않는다.
  return text.replace(/([가-힣][.!?](?:["”’'」』)\]]+)?)\s+/g, '$1\n').split('\n')
    .map(function(s) { return s.trim(); }).filter(Boolean);
}

// 본문 → { lead, leadCut, paras:[[{t, cap}]], cut, junk }
function _newsBodyParts(content, title) {
  var text = String(content || '').slice(0, NB_BODY_MAX).replace(/\r/g, '');
  _NB_JUNK.forEach(function(re) { text = text.replace(re, ' '); });
  var tm = _NB_TAIL.exec(text);
  if (tm && tm.index > text.length * 0.3) text = text.slice(0, tm.index);
  // 머리/본문 나누기 — 앞쪽 절반(최대 700자) 안의 마지막 기자 줄
  var lead = '', cutAt = -1, cutEnd = -1, m;
  _NB_BYLINE.lastIndex = 0;
  while ((m = _NB_BYLINE.exec(text))) {
    if (m.index > Math.min(700, text.length * 0.5)) break;
    cutAt = m.index; cutEnd = m.index + m[0].length;
  }
  if (cutAt >= 0) { lead = text.slice(0, cutAt); text = text.slice(cutEnd); }
  // 제목 반복 지우기 — 목록 제목이 「...」로 잘렸으면 이어지는 낱말 조각도 떼고 화면에서 앞에 …를 붙인다
  var tFull = _nbNorm(title), trunc = /(?:\.\.\.|…)$/.test(tFull);
  var t = tFull.replace(/\s*(?:\.\.\.|…)$/, '');
  if (lead) {
    lead = _nbNorm(lead.replace(/\n+/g, ' '));
    if (t.length >= 8 && lead.indexOf(t) === 0) {
      lead = lead.slice(t.length);
      if (trunc) lead = lead.replace(/^\S{0,8}/, '');
    } else trunc = false;
    lead = _nbNorm(lead.replace(_NB_PHOTO, ' '));
  } else {
    if (t.length >= 8 && _nbNorm(text.slice(0, t.length + 20)).indexOf(t) === 0) {
      // 머리가 없는데 본문이 제목으로 시작 — 줄바꿈이 가까우면 그 줄을, 아니면 제목 글자만 뗀다
      var nl = text.indexOf('\n');
      if (nl > 0 && nl < t.length + 60) text = text.slice(nl + 1);
      else { text = _nbNorm(text).slice(t.length); if (trunc) text = text.replace(/^\S{0,8}/, ''); }
    }
    trunc = false;
  }
  // 문단: 원래 줄바꿈이 있으면 그것으로, 없으면 문장 두세 개(170자 남짓)씩
  var hasNl = /\n/.test(text.trim());
  var blocks = hasNl ? text.split(/\n+/) : [text];
  var paras = [], sentCount = 0, bodyLen = 0;
  blocks.forEach(function(b) {
    b = _nbNorm(b);
    if (!b) return;
    if (t.length >= 8 && b.indexOf(t) === 0 && b.length < t.length + 40) return;   // 줄로 된 제목 반복
    // 사진 출처 표시 자리에서 끊고, 그 앞 짧은 설명 문장을 사진 설명으로
    var segs = [], last = 0, pm;
    _NB_PHOTO.lastIndex = 0;
    while ((pm = _NB_PHOTO.exec(b))) { segs.push({ s: b.slice(last, pm.index), photo: true }); last = pm.index + pm[0].length; }
    segs.push({ s: b.slice(last), photo: false });
    var cur = [], curLen = 0;
    var flush = function() { if (cur.length) paras.push(cur); cur = []; curLen = 0; };
    segs.forEach(function(seg) {
      var ss = _nbSentences(seg.s);
      ss.forEach(function(s, i) {
        if (seg.photo && i === ss.length - 1 && s.length <= 160 && (_NB_CAPTION_END.test(s) || s.length < 40)) {
          flush(); paras.push([{ t: s, cap: true }]); return;
        }
        if (/[가-힣][.!?]["”’'」』)\]]*$/.test(s)) sentCount++;
        cur.push({ t: s });
        curLen += s.length; bodyLen += s.length;
        if (!hasNl && curLen >= 170) flush();
      });
    });
    flush();
  });
  var lastP = paras.length ? paras[paras.length - 1] : null;
  var lastS = lastP ? lastP[lastP.length - 1].t : '';
  return {
    lead: lead,
    leadCut: !!lead && trunc,
    paras: paras,
    // 문장 중간에서 끝나면 「잘림」(저장 본문은 앞부분만인 경우가 많다)
    cut: !!lastS && !/[.!?]["”’'」』)\]]*$/.test(lastS),
    // 사이트 메뉴 글자만 수집됐거나 글자가 깨진 본문 — 끝맺은 한글 문장이 500자에 하나도 안 된다
    junk: bodyLen === 0 || sentCount < Math.max(1, bodyLen / 500)
  };
}

// ── 이슈 관련 문장 찾기 ──
function _nbWordSet(s) { var o = {}; s.split(' ').forEach(function(w) { o[w] = 1; }); return o; }
var _NB_STOP = _nbWordSet('국내 해외 정부 정책 제도 논의 논란 추진 문제 관련 등 및 대한 위한 통한 이슈 쟁점 사안 방안 계획 강화 개선 확대 도입 검토 서비스 구축 사업 시장 업계 기업 국회 의원 통신 이동통신 관리 운영 대응 현황 의혹 조치 기준 정보 규제 체계 이용 이용자 산업 기술 발표 시행 개정 법 법안 영향 신규 지원 전략 동향 경쟁 요구 발생 결과 신청 진행 해당 경우 이후 이전 최근 올해 지난해 내년 가능 필요 내용 여부 둘러싼 이어지는 따른 위해 대해 그리고 또는 이를 이에 있는 하는 것 수 중 후 전 간 내 외 3사 생긴 사건 미국 회사 일부 모두 각종 주요 전반 시대 개편 후속 계기 확산 대책 방침 전환 본격화 차원 협의 참여');
// 같은 대상의 다른 이름 — 이슈 제목은 정식 이름, 기사는 약칭을 쓰는 일이 많다
var _NB_ALIAS = {
  'LG유플러스': ['LGU+', 'LG U+', '엘지유플러스', '유플러스'],
  'SK텔레콤': ['SKT'], 'SKT': ['SK텔레콤'],
  '과학기술정보통신부': ['과기정통부', '과기부'], '과기정통부': ['과학기술정보통신부', '과기부'],
  '방송미디어통신위원회': ['방미통위', '방통위'], '방미통위': ['방송미디어통신위원회', '방통위'],
  '개인정보보호위원회': ['개인정보위', '개보위'],
  '요금': ['통신비', '요금제'], '통신비': ['요금'],
  '저궤도': ['LEO'], '국정감사': ['국감'], '국감': ['국정감사']
};
var _NB_VERBY = /(?:면서|으며|이며|하며|하고|했다|한다|된다|됐다|하는|되는|되면|하면|해서|되어|돼|됐|했|해|며|지|게|던|니다)$/;
var NB_REL_LIGHT = 2, NB_REL_STRONG = 4;

function _nbTokens(s, verbFilter) {
  return String(s || '').replace(/\([^)]*\d{4}[^)]*\)/g, ' ')
    .split(/[^0-9A-Za-z가-힣+]+/)
    .map(function(w) {
      // 조사 떼기 — 덜 뗀 낱말도 기사 쪽 부분 일치로 잡히므로(게이트웨이 → 게이트웨) 넉넉히 뗀다
      if (w.length >= 3 && /[가-힣]$/.test(w)) w = w.replace(/(?:에서|으로|와|과|의|을|를|은|는|이|가|에|로|도|만)$/, '');
      return w;
    })
    .filter(function(w) {
      return w.length >= 2 && !_NB_STOP[w] && !/^\d+[가-힣]?$/.test(w) && !(verbFilter && _NB_VERBY.test(w));
    });
}

// 이슈 → 찾을 낱말 [{t, w, forms}] — 제목 속 따옴표 묶음('모두의 AI') 3점, 제목 낱말 2점, 정의 첫 문장 낱말 1점
function _issueNewsTerms(issue) {
  if (!issue) return [];
  var out = [], seen = {};
  var add = function(w, wt) {
    if (seen[w]) { if (seen[w].w < wt) seen[w].w = wt; return; }
    var o = { t: w, w: wt, forms: [w].concat(_NB_ALIAS[w] || []) };
    seen[w] = o; out.push(o);
  };
  var title = String(issue.title || '');
  var quoted = [];
  title = title.replace(/['‘’"“”「」『』]([^'‘’"“”「」『』]{2,20})['‘’"“”「」『』]/g, function(_, q) { quoted.push(q.trim()); return ' '; });
  quoted.forEach(function(q) { add(q, 3); });
  _nbTokens(title).forEach(function(w) { add(w, 2); });
  var def = String(issue.definition || '');
  var dm = /[가-힣)]\.\s|\s—\s|해당\s*:/.exec(def);
  _nbTokens((dm ? def.slice(0, dm.index + 1) : def).slice(0, 240), true).forEach(function(w) { add(w, 1); });
  return out;
}

function _nbHas(s, form) {
  if (/[A-Za-z]/.test(form)) {
    // 영문은 낱말 경계로만(KT가 SKT 안에서 맞지 않게)
    var re = new RegExp('(^|[^A-Za-z])' + form.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?![A-Za-z])', 'i');
    return re.test(s);
  }
  if (s.indexOf(form) >= 0) return true;
  // 넉 자 합성어는 두 자씩 나뉘어 같은 문장에 있어도 맞음(증거인멸 ↔ 증거를 인멸)
  if (/^[가-힣]{4}$/.test(form)) return s.indexOf(form.slice(0, 2)) >= 0 && s.indexOf(form.slice(2)) >= 0;
  return false;
}

// 문장마다 점수 → rel 2(문장 배경)·1(낱말만 굵게)·0. 그 기사 문장 60% 넘게 나오는 낱말은 기사 전체의 배경이라 빼고 센다.
function _nbMarkRelevant(parts, terms) {
  var sents = [];
  parts.paras.forEach(function(p) { p.forEach(function(s) { if (!s.cap) sents.push(s); }); });
  var res = { strong: 0, light: 0, wide: [] };   // wide = 기사 전반에 나와 뺀 제목 낱말(안내 문구용)
  if (!terms.length || !sents.length) return res;
  var df = terms.map(function(o) {
    return sents.filter(function(s) { return o.forms.some(function(f) { return _nbHas(s.t, f); }); }).length;
  });
  var isWide = terms.map(function(o, i) { return sents.length >= 5 && df[i] / sents.length > 0.6; });
  terms.forEach(function(o, i) { if (isWide[i] && o.w >= 2) res.wide.push(o.t); });
  sents.forEach(function(s) {
    var score = 0, hits = [];
    terms.forEach(function(o, i) {
      if (isWide[i]) return;
      var f = o.forms.filter(function(x) { return _nbHas(s.t, x); });
      if (f.length) { score += o.w; hits = hits.concat(f); }
    });
    s.score = score; s.hits = hits;
    s.rel = score >= NB_REL_STRONG ? 2 : score >= NB_REL_LIGHT ? 1 : 0;
    if (s.rel === 2) res.strong++; else if (s.rel === 1) res.light++;
  });
  return res;
}

// 저장 본문이 다른 기사인 경우(수집기가 옆 기사·추천 기사를 긁어 옴) — 제목 낱말이 넷 이상인데 본문에 하나도 없다.
// 표본 99건(메뉴 글자 본문 제외)에서 정상 기사는 최저 1/8이라 「하나도 없음」만 잡는다.
function _nbTitleMismatch(title, parts) {
  var tk = _nbTokens(String(title || '').replace(/\s*(?:\.\.\.|…)$/, ''));
  if (tk.length < 4) return false;
  var body = parts.lead + ' ' + parts.paras.map(function(p) { return p.map(function(s) { return s.t; }).join(' '); }).join(' ');
  return !tk.some(function(w) { return _nbHas(body, w); });
}

// 맞은 낱말이 든 어절(띄어쓰기 단위, 괄호 앞까지)을 굵게 — 이스케이프는 조각마다
function _nbBoldHtml(text, forms) {
  var rs = [], low = text.toLowerCase();
  (forms || []).forEach(function(f) {
    var pieces = (!/[A-Za-z]/.test(f) && text.indexOf(f) < 0 && /^[가-힣]{4}$/.test(f)) ? [f.slice(0, 2), f.slice(2)] : [f];
    pieces.forEach(function(p) {
      var pl = p.toLowerCase(), i = 0;
      while ((i = low.indexOf(pl, i)) >= 0) {
        var a = i, b = i + p.length;
        if (/[A-Za-z]/.test(p) && (/[A-Za-z]/.test(text.charAt(a - 1)) || /[A-Za-z]/.test(text.charAt(b)))) { i = b; continue; }
        while (a > 0 && /[0-9A-Za-z가-힣+]/.test(text.charAt(a - 1))) a--;
        while (b < text.length && /[0-9A-Za-z가-힣+]/.test(text.charAt(b))) b++;
        rs.push([a, b]); i = b;
      }
    });
  });
  rs.sort(function(x, y) { return x[0] - y[0]; });
  var h = '', at = 0;
  rs.forEach(function(r) {
    if (r[1] <= at) return;
    var a = Math.max(r[0], at);
    h += escHtml(text.slice(at, a)) + '<b style="font-weight:700">' + escHtml(text.slice(a, r[1])) + '</b>';
    at = r[1];
  });
  return h + escHtml(text.slice(at));
}

// 이슈맵에서 연 기사 한 건 — issue는 지금 보고 있는 이슈(_issueCache 행, 없으면 표시 없이 정리만)
function _renderIssueNews(n, issue) {
  var u = safeUrl(n.url);
  var rule = IMPORTANCE_RULES[n.urgency];
  var h = '<div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;font-size:11px;color:var(--text-tertiary);margin-bottom:6px">' +
      '<span>' + escHtml((n.published_at || '').slice(0, 10)) + '</span><span>·</span><span>' + escHtml(n.source || '') + '</span>' +
      (rule ? '<span style="font-size:10px;font-weight:700;color:' + rule.color + ';background:' + rule.bg + ';padding:1px 7px;border-radius:4px;white-space:nowrap">' + rule.label + '</span>'
            : (n.urgency ? '<span>· ' + escHtml(n.urgency) + '</span>' : '')) +
    '</div>' +
    '<div style="font-size:16px;font-weight:700;color:var(--text-primary);line-height:1.5;margin-bottom:12px;max-width:720px;word-break:keep-all">' + escHtml(n.title) + '</div>';

  var parts = _newsBodyParts(n.content, n.title);
  var terms = _issueNewsTerms(issue);
  var rel = n.content && !parts.junk ? _nbMarkRelevant(parts, terms) : { strong: 0, light: 0, wide: [] };
  var mainForms = [];
  terms.forEach(function(o) { if (o.w >= 2) mainForms = mainForms.concat(o.forms); });

  // 이 이슈 기준 표시 안내
  if (issue && n.content && !parts.junk) {
    var it = String(issue.title || '');
    if (it.length > 30) it = it.slice(0, 30) + '…';
    var bits = [];
    if (rel.strong) bits.push('<span style="background:rgba(250,204,21,.32);border-radius:3px;padding:0 6px;color:var(--text-primary)">노란 문장</span> 「' + escHtml(it) + '」 핵심 ' + rel.strong + '곳');
    else if (rel.light) bits.push('「' + escHtml(it) + '」 이슈와 직접 겹치는 문장은 없어 관련 낱말만 굵게 표시');
    if (rel.strong) bits.push('<b style="color:var(--text-primary)">굵은 글씨</b> 관련 낱말');
    // 거의 모든 문장에 나오는 제목 낱말은 문장을 가르지 못해 점수에서 뺀다 — 「표시 없음」이 「관련 없음」으로 읽히지 않게 알린다
    if (rel.wide.length) bits.push('「' + escHtml(rel.wide.slice(0, 3).join('·')) + '」 낱말은 기사 전반에 나와 강조에서 뺐습니다');
    var msg = bits.length ? bits.join(' · ')
      : '본문에서 「' + escHtml(it) + '」 이슈 관련 낱말을 찾지 못했습니다' + (parts.cut ? ' — 저장된 본문은 앞부분뿐이라 원문 뒷부분에 있을 수 있습니다' : '');
    h += '<div style="display:flex;align-items:flex-start;gap:6px;font-size:11px;color:var(--text-secondary);line-height:1.7;margin-bottom:12px">' +
      '<i class="ti ti-highlight" style="font-size:13px;flex-shrink:0;margin-top:1px"></i><span style="flex:1;min-width:0">' + msg + '</span></div>';
  }

  if (n.summary) {
    h += '<div style="background:var(--bg-secondary);border-radius:var(--radius-md);padding:10px 12px;margin-bottom:12px;max-width:720px">' +
      '<div style="font-size:10px;font-weight:700;color:var(--text-secondary);letter-spacing:.4px;margin-bottom:6px">요약</div>' +
      renderSummaryHtml(n.summary) + '</div>';
  }

  if (!n.content) {
    h += '<div style="font-size:12px;color:var(--text-secondary)">저장된 본문이 없습니다 — 「원문 보기」로 확인하세요.</div>';
  } else if (parts.junk) {
    // 메뉴 글자만 수집됐거나 글자가 깨진 본문 — 검색 요약을 대신 보이고 저장 글자는 접어 둔다
    h += '<div style="font-size:12px;color:var(--text-secondary);background:var(--bg-secondary);border-radius:var(--radius-md);padding:10px 12px;margin-bottom:10px;max-width:720px;line-height:1.7">' +
        '<i class="ti ti-alert-circle"></i> 본문을 제대로 가져오지 못했습니다(사이트 메뉴 글자 등만 저장됨). 「원문 보기」로 확인하세요.</div>' +
      (n.screen_text ? '<div style="font-size:13px;color:var(--text-primary);line-height:1.85;margin-bottom:10px;max-width:720px;word-break:keep-all">' +
        '<span style="font-size:10px;font-weight:700;color:var(--text-secondary);margin-right:6px">검색 요약</span>' + _nbBoldHtml(String(n.screen_text), mainForms) + '</div>' : '') +
      '<details style="margin-bottom:6px"><summary style="font-size:11px;color:var(--text-tertiary);cursor:pointer">저장된 글자 그대로 보기</summary>' +
        '<div style="font-size:11px;color:var(--text-tertiary);line-height:1.7;white-space:pre-wrap;word-break:break-all;margin-top:6px">' + escHtml(String(n.content).slice(0, NB_BODY_MAX)) + '</div></details>';
  } else {
    if (_nbTitleMismatch(n.title, parts)) {
      h += '<div style="font-size:12px;color:var(--text-secondary);background:var(--bg-secondary);border-radius:var(--radius-md);padding:10px 12px;margin-bottom:12px;max-width:720px;line-height:1.7">' +
        '<i class="ti ti-alert-circle"></i> 저장된 본문에 제목 낱말이 하나도 없습니다 — 다른 기사의 글이 저장됐을 수 있으니 「원문 보기」로 확인하세요.</div>';
    }
    if (parts.lead) {
      h += '<div style="font-size:12px;color:var(--text-secondary);line-height:1.75;border-left:3px solid var(--border);padding:2px 0 2px 10px;margin-bottom:14px;max-width:720px;word-break:keep-all">' +
        (parts.leadCut ? '…' : '') + _nbBoldHtml(parts.lead, mainForms) + '</div>';
    }
    h += '<div style="max-width:720px;font-size:13px;line-height:1.9;color:var(--text-primary);word-break:keep-all;overflow-wrap:anywhere">';
    parts.paras.forEach(function(p) {
      if (p.length === 1 && p[0].cap) {
        h += '<div style="display:flex;gap:5px;font-size:11px;color:var(--text-tertiary);line-height:1.6;margin:-4px 0 14px">' +
          '<i class="ti ti-photo" style="margin-top:2px"></i><span>' + escHtml(p[0].t) + '</span></div>';
        return;
      }
      h += '<p style="margin:0 0 14px">' + p.map(function(s) {
        var inner = s.rel ? _nbBoldHtml(s.t, s.hits) : escHtml(s.t);
        return s.rel === 2
          ? '<span style="background:rgba(250,204,21,.26);border-radius:3px;padding:1px 0;-webkit-box-decoration-break:clone;box-decoration-break:clone">' + inner + '</span>'
          : inner;
      }).join(' ') + '</p>';
    });
    h += '</div>';
    if (parts.cut) {
      h += '<div style="font-size:11px;color:var(--text-tertiary);margin:-6px 0 4px">… 저장된 본문은 여기까지입니다 — 나머지는 「원문 보기」에서 확인하세요.</div>';
    }
  }

  h += '<div style="margin-top:12px;display:flex;gap:6px;flex-wrap:wrap">' +
      (u ? '<a href="' + u + '" target="_blank" rel="noopener" class="btn" style="font-size:11px;padding:4px 12px;text-decoration:none"><i class="ti ti-external-link"></i> 원문 보기</a>' : '') +
      '<button class="btn" data-nt="' + escHtml(String(n.title).slice(0, 50)) + '" onclick="askQ(this.getAttribute(\'data-nt\') + \' SKT 영향 분석해줘\')" style="font-size:11px;padding:4px 12px"><i class="ti ti-message-2"></i> AI 자문에서 분석</button>' +
    '</div>';
  return h;
}

async function openIssueLinkItem(linkId) {
  var link = _findIssueLink(linkId);
  if (!link || !sb) return;
  if (link.item_type === 'kb_case') { openIssueCase(link.item_id); return; }

  var el = document.getElementById('issuemap-body');
  if (!el) return;
  el.innerHTML = _issueBackBar() + '<div style="color:var(--text-secondary);font-size:12px;padding:20px">불러오는 중...</div>';
  var t = ISSUE_ITEM_TYPES[link.item_type] || { label: link.item_type, icon:'ti-point' };
  var body = '';

  try {
    if (link.item_type === 'news') {
      var r = await sb.from('news_feed').select('title,source,url,summary,content,screen_text,published_at,urgency,category')
        .eq('id', link.item_id).maybeSingle();
      var n = r && r.data;
      if (!n) { body = '<div style="font-size:12px;color:var(--text-secondary)">기사를 찾지 못했습니다(삭제되었을 수 있습니다).</div>'; }
      else {
        var curIssue = (_issueCache || []).filter(function(i) { return String(i.id) === String(link.issue_id); })[0] || null;
        body = _renderIssueNews(n, curIssue);
      }
    } else if (link.item_type === 'press_chunk' || link.item_type === 'minutes') {
      // 청크 1건이 아니라 그 섹션 전체를 보여준다 — 다음 '## ' 섹션을 만나기 전까지 이어붙임
      var c0 = await sb.from('document_chunks').select('doc_name,chunk_index,content').eq('id', link.item_id).maybeSingle();
      if (!c0 || !c0.data) { body = '<div style="font-size:12px;color:var(--text-secondary)">본문을 찾지 못했습니다.</div>'; }
      else {
        var rest = await sb.from('document_chunks').select('chunk_index,content')
          .eq('doc_name', c0.data.doc_name)
          .gt('chunk_index', c0.data.chunk_index)
          .order('chunk_index', { ascending: true }).limit(6);
        var text = c0.data.content;
        (rest && rest.data ? rest.data : []).some(function(c) {
          if (/^##\s/m.test(c.content) && /^##\s/.test(c.content.trimStart())) return true;
          text += c.content;
          return /\n##\s/.test(c.content);
        });
        text = text.replace(/\n##\s[\s\S]*$/, '');   // 다음 섹션 머리가 딸려왔으면 잘라낸다
        body = '<div style="font-size:11px;color:var(--text-tertiary);margin-bottom:8px">' + escHtml(c0.data.doc_name) + '</div>' +
          '<div class="md-body" style="font-size:12px;color:var(--text-primary);line-height:1.85;word-break:break-word">' + renderMd(text) + '</div>';
      }
    } else if (link.item_type === 'diff') {
      var d = await sb.from('law_diffs').select('law_name,law_no,enf_date,diff_kind,origin,summary,impact,urgency,articles,stats')
        .eq('id', link.item_id).maybeSingle();
      var dd = d && d.data;
      if (!dd) { body = '<div style="font-size:12px;color:var(--text-secondary)">개정 정보를 찾지 못했습니다.</div>'; }
      else {
        body = '<div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:8px">' +
            _lawDiffKindBadge(dd.diff_kind, dd.origin) +
            '<span style="font-size:11px;color:var(--text-tertiary)">시행 ' + escHtml(dd.enf_date || '-') + (dd.law_no ? ' · ' + escHtml(dd.law_no) : '') + '</span></div>' +
          '<div style="font-size:15px;font-weight:700;color:var(--text-primary);line-height:1.5;margin-bottom:10px">' + escHtml(dd.law_name) + '</div>' +
          (dd.summary ? '<div style="font-size:12px;color:var(--text-primary);line-height:1.8;margin-bottom:10px">' + escHtml(dd.summary) + '</div>' : '') +
          (dd.impact ? '<div style="font-size:12px;color:var(--text-primary);line-height:1.8;background:var(--bg-secondary);border-radius:var(--radius-md);padding:10px 12px;margin-bottom:10px">' +
            '<b>SKT 영향</b><br>' + escHtml(dd.impact) + '</div>' : '') +
          ((dd.articles && dd.articles.length)
            ? '<div style="font-size:11px;color:var(--text-secondary);margin-bottom:6px">조문 ' + dd.articles.length + '건</div>' +
              dd.articles.slice(0, 12).map(function(a) {
                return '<div style="border-left:2px solid var(--border);padding-left:10px;margin-bottom:8px">' +
                  '<div style="font-size:12px;font-weight:600;color:var(--text-primary)">' + escHtml(a.article_no || '') + ' <span style="font-weight:400;color:var(--text-tertiary)">' + escHtml(a.change || '') + '</span></div>' +
                  (a.impact ? '<div style="font-size:11px;color:var(--text-secondary);line-height:1.7;margin-top:2px">' + escHtml(a.impact) + '</div>' : '') + '</div>';
              }).join('')
            : '');
      }
    } else if (link.item_type === 'law') {
      // item_id = kb_documents.dedup_key — 법령 OKF 요약(적용범위·실무 체크리스트)을 그대로 보여준다
      var kb = await sb.from('kb_documents').select('title,law_type,law_number,enforcement_date,competent_authority,description,body_md')
        .eq('dedup_key', link.item_id).maybeSingle();
      var kd = kb && kb.data;
      body = kd ? _renderKbLawBody(kd)
        : '<div style="font-size:12px;color:var(--text-secondary)">법령 요약을 찾지 못했습니다 — 지식베이스 탭에서 검색해 보세요.</div>';
    } else if (link.item_type === 'bill') {
      var b = await sb.from('assembly_bills').select('bill_name,proposer,committee,proc_result,propose_dt,summary,link_url')
        .eq('bill_no', link.item_id).maybeSingle();
      var bb = b && b.data;
      body = bb
        ? '<div style="font-size:11px;color:var(--text-tertiary);margin-bottom:6px">' + escHtml(bb.propose_dt || '') + ' · ' + escHtml(bb.committee || '') +
            (bb.proc_result ? ' · ' + escHtml(bb.proc_result) : '') + '</div>' +
          '<div style="font-size:15px;font-weight:700;line-height:1.5;margin-bottom:8px">' + escHtml(bb.bill_name) + '</div>' +
          '<div style="font-size:12px;color:var(--text-secondary);margin-bottom:8px">' + escHtml(bb.proposer || '') + '</div>' +
          (bb.summary ? '<div style="font-size:12px;color:var(--text-primary);line-height:1.8">' + escHtml(bb.summary) + '</div>' : '') +
          (safeUrl(bb.link_url) ? '<div style="margin-top:12px"><a href="' + safeUrl(bb.link_url) + '" target="_blank" rel="noopener" class="btn" style="font-size:11px;padding:4px 12px;text-decoration:none"><i class="ti ti-external-link"></i> 의안정보</a></div>' : '')
        : '<div style="font-size:12px;color:var(--text-secondary)">법안 정보를 찾지 못했습니다.</div>';
    } else {
      body = '<div style="font-size:12px;color:var(--text-secondary);line-height:1.8">' + escHtml(link.title || link.item_id) + '</div>';
    }
  } catch (e) {
    body = '<div style="font-size:12px;color:#d04545">불러오기 실패: ' + escHtml((e && e.message) || String(e)) + '</div>';
  }

  el.innerHTML = _issueBackBar() +
    _issueCardOpen() +
      '<div style="font-size:11px;color:var(--text-tertiary);margin-bottom:8px"><i class="ti ' + t.icon + '"></i> ' + escHtml(t.label) + '</div>' +
      body +
    _issueCardClose();
  _issueScrollTop(el);
}

// ── 과거 뉴스 외부 재수집 ────────────────────────────────────
// news_feed는 60일 롤링이라 그 이전 보도가 없다. 네이버·구글에서 다시 찾아 붙인다.
// 연결 여부는 서버(Haiku)가 판정하고, 여기서는 결과와 '제외 N건'을 보여줘 감사할 수 있게 한다.
async function enrichIssueArchive(issueId) {
  if (!sb) return;
  if (typeof isAdminUser !== 'function' || !isAdminUser()) { alert('이 기능은 관리자만 사용할 수 있습니다.'); return; }
  var btn = document.getElementById('issue-archive-btn');
  var box = document.getElementById('issue-archive-result');
  if (btn) { btn.disabled = true; btn.innerHTML = '<i class="ti ti-loader"></i> 검색 중...'; }
  if (box) box.innerHTML = '<div style="font-size:11px;color:var(--text-secondary);padding:8px 0">네이버·구글에서 과거 기사를 찾는 중입니다...</div>';
  try {
    var s = await sb.auth.getSession();
    var session = s.data && s.data.session;
    if (!session) throw new Error('로그인이 필요합니다.');
    var base = (getConfig().sbUrl || DEFAULT_SB_URL).replace(/\/+$/, '');
    var res = await fetch(base + '/functions/v1/news-archive-search', {
      method: 'POST',
      headers: { 'Authorization': 'Bearer ' + session.access_token, 'content-type': 'application/json' },
      body: JSON.stringify({ issue_id: issueId })
    });
    var data = await res.json();
    if (data.error) throw new Error(data.error.message || '보강 실패');
    var n = (data.linked || []).length;
    if (box) {
      box.innerHTML = '<div style="font-size:11px;color:' + (n ? 'var(--text-secondary)' : 'var(--text-tertiary)') + ';padding:8px 10px;background:var(--bg-secondary);border-radius:var(--radius-md);margin-bottom:10px;line-height:1.7">' +
        (n ? '과거 기사 <b>' + n + '건</b>을 연결했습니다(잠금 보관).' : '새로 붙일 과거 기사를 찾지 못했습니다.') +
        ' <span style="color:var(--text-tertiary)">후보 ' + (data.candidates || 0) + '건 검토 · 제외 ' + ((data.excluded || []).length) + '건</span>' +
        ((data.excluded || []).length
          ? '<details style="margin-top:4px"><summary style="font-size:11px;color:var(--text-tertiary);cursor:pointer">제외된 기사 보기</summary>' +
            data.excluded.map(function(e) {
              return '<div style="font-size:11px;color:var(--text-tertiary);margin-top:3px">· ' + escHtml(e.title) + (e.date ? ' (' + escHtml(e.date) + ')' : '') + '</div>';
            }).join('') + '</details>'
          : '') + '</div>';
    }
    if (n) { _issueCache = null; await loadIssueMap(true); showIssueDetail(issueId); }
  } catch (e) {
    if (box) box.innerHTML = '<div style="font-size:11px;color:#d04545;padding:8px 0">보강 실패: ' + escHtml((e && e.message) || String(e)) + '</div>';
  } finally {
    if (btn) { btn.disabled = false; btn.innerHTML = '<i class="ti ti-history-toggle"></i> 과거 뉴스 보강'; }
  }
}

// KB 법령 요약 렌더 — openIssueLinkItem(law)과 openLawByName(하위법령 파생 칩)이 공유
function _renderKbLawBody(kd) {
  return '<div style="font-size:11px;color:var(--text-tertiary);margin-bottom:6px">' + escHtml(kd.law_type || '') +
      (kd.law_number ? ' · ' + escHtml(kd.law_number) : '') +
      (kd.enforcement_date ? ' · 시행 ' + escHtml(kd.enforcement_date) : '') +
      (kd.competent_authority ? ' · ' + escHtml(kd.competent_authority) : '') + '</div>' +
    '<div style="font-size:15px;font-weight:700;line-height:1.5;margin-bottom:10px">' + escHtml(kd.title) + '</div>' +
    (kd.description ? '<div style="font-size:12px;color:var(--text-secondary);line-height:1.7;margin-bottom:10px">' + escHtml(kd.description) + '</div>' : '') +
    (kd.body_md ? '<div class="md-body" style="font-size:12px;color:var(--text-primary);line-height:1.85;word-break:break-word">' + renderMd(kd.body_md) + '</div>' : '');
}

// 하위법령 파생 칩 클릭 — 이름으로 KB 요약을 찾아 이슈맵 안에서 연다. 없으면 법령 관계도로.
async function openLawByName(name) {
  if (!sb || !name) return;
  var el = document.getElementById('issuemap-body');
  if (!el) return;
  el.innerHTML = _issueBackBar() + '<div style="color:var(--text-secondary);font-size:12px;padding:20px">불러오는 중...</div>';
  try {
    var r = await sb.from('kb_documents')
      .select('title,law_type,law_number,enforcement_date,competent_authority,description,body_md')
      .eq('status', 'current').ilike('title', name + '%').limit(1);
    var kd = r.data && r.data[0];
    el.innerHTML = _issueBackBar() + _issueCardOpen() +
      '<div style="font-size:11px;color:var(--text-tertiary);margin-bottom:8px"><i class="ti ti-scale"></i> 하위법령</div>' +
      (kd ? _renderKbLawBody(kd)
          : '<div style="font-size:12px;color:var(--text-secondary);line-height:1.8">' + escHtml(name) + ' — KB 요약이 아직 없습니다. ' +
            '<span onclick="go(\'lawmap\',null)" style="color:var(--accent);cursor:pointer;text-decoration:underline">법령 관계도에서 보기</span></div>') +
      _issueCardClose();
    _issueScrollTop(el);
  } catch (e) {
    el.innerHTML = _issueBackBar() + '<div style="font-size:12px;color:#d04545;padding:20px">불러오기 실패: ' + escHtml((e && e.message) || String(e)) + '</div>';
  }
}

// 이슈 → 법령 관계도의 해당 주제 포커스로 이동. 관계도 데이터 로드를 기다렸다가 선택한다.
async function goLawmapTopic(name) {
  go('lawmap', null);
  for (var t = 0; t < 40; t++) {           // 최대 ~8초 대기 (첫 진입 시 vis-network+데이터 로드)
    if (_lawMapNodes && _lawMapNodes.length) break;
    await new Promise(function(r) { setTimeout(r, 200); });
  }
  var node = (_lawMapNodes || []).find(function(n) { return n.node_type === 'topic' && n.name === name; });
  if (!node) return;
  var sel = document.getElementById('lawmap-topic-select');
  if (sel) sel.value = node.id;
  lawMapSelectTopic(node.id);
}

// 관계도의 묶음 노드(뉴스 N건 등) 클릭 — 해당 종류만 모아 보여준다
function showIssueTypeList(issueId, type) {
  var iss = (_issueCache || []).find(function(x) { return String(x.id) === String(issueId); });
  if (!iss) return;
  var t = ISSUE_ITEM_TYPES[type] || { label:type, icon:'ti-point' };
  var rows = (iss._links || []).filter(function(l) { return l.item_type === type; })
    .sort(function(a, b) { return String(b.item_date || '').localeCompare(String(a.item_date || '')); });
  var el = document.getElementById('issuemap-body');
  if (!el) return;
  el.innerHTML = _issueBackBar() +
    _issueCardOpen() +
      _issueSecTitle(t.icon, t.label + ' ' + rows.length + '건', escHtml(iss.title)) +
      rows.map(function(l) {
        return '<div onclick="openIssueLinkItem(' + l.id + ')" style="padding:8px 0;border-bottom:1px solid var(--border);cursor:pointer">' +
          '<div style="font-size:11px;color:var(--text-tertiary)">' + escHtml((l.item_date || '').replace(/-/g, '/')) + '</div>' +
          '<div style="font-size:12px;color:var(--text-primary);line-height:1.6">' + escHtml(l.title || l.item_id) + '</div></div>';
      }).join('') +
    _issueCardClose();
  _issueScrollTop(el);
}

// ── 상세 화면 카드 셸 ───────────────────────────────────────
// 화면 전환 시 맨 위로 — 실제 스크롤러는 .content(overflow-y:auto)다.
// #issuemap-body는 스크롤 컨테이너가 아니라서 el.scrollTop=0은 아무 일도 하지 않았다
// (목록을 내려 보다 카드를 클릭하면 상세가 중간부터 보이는 버그, 2026-08-26).
function _issueScrollTop(el) {
  if (el) el.scrollTop = 0;
  var c = el && el.closest ? el.closest('.content') : null;
  if (c) c.scrollTop = 0;
  window.scrollTo(0, 0);
}

function _issueCardOpen(inGrid) {
  // 그리드 칸 안에서는 카드가 칸 높이를 채우고, 바깥 여백은 그리드 gap이 담당한다
  return '<div style="background:var(--bg-primary);border:1px solid var(--border);border-radius:12px;padding:14px 16px;' +
    (inGrid ? 'height:100%;box-sizing:border-box' : 'margin-bottom:12px') + '">';
}
// 묶음 노드의 기간 표기. 보도자료 아카이브는 2년치라 연도를 빼면 뉴스(올해)와 구분이 안 된다.
function _issueDateRange(sortedDates) {
  if (!sortedDates || !sortedDates.length) return '';
  var thisYear = String(new Date().getFullYear());
  function fmt(d, withYear) {
    var y = d.slice(0, 4), md = d.slice(5).replace('-', '/');
    return withYear ? y.slice(2) + '년 ' + md : md;
  }
  var a = sortedDates[0], b = sortedDates[sortedDates.length - 1];
  var ya = a.slice(0, 4), yb = b.slice(0, 4);
  if (a === b) return fmt(a, ya !== thisYear);
  // 해를 걸치면 일자까지 쓰면 노드 라벨이 잘린다 — 연.월로 줄인다
  if (ya !== yb) return ya.slice(2) + '.' + a.slice(5, 7) + ' ~ ' + yb.slice(2) + '.' + b.slice(5, 7);
  return (ya !== thisYear ? ya.slice(2) + '년 ' : '') + fmt(a, false) + ' ~ ' + fmt(b, false);
}

// SVG는 자동 줄바꿈이 없어 라벨을 미리 줄여야 한다. 괄호 보충설명을 먼저 떼고, 그래도 길면 「 — 」 뒤 설명을 떼고, 그래도 길면 말줄임.
function _issueMapLabel(s, max) {
  var t = String(s == null ? '' : s).trim();
  var noParen = t.replace(/\s*[(（].*$/, '');
  if (noParen.length >= 4) t = noParen;
  if (t.length > max) {
    var noDash = t.replace(/\s+[—–]\s.*$/, '');
    if (noDash.length >= 4) t = noDash;
  }
  return t.length > max ? t.slice(0, max - 1) + '…' : t;
}

// ── 관계도 개별 노드(법령·DIFF·사례·법안) 이름 ──
// 정식 이름 앞 14자만 남기면 정보통신망법 계열 다섯 노드가 모두 「정보통신망 이용촉진 및 정…」으로 서서
// 법률인지 시행령인지도 알 수 없었다(사내 인계 2026-10-04, 이슈 「개정 정보통신망법 시행」). 그래서
// ① 법령 계열은 약칭(ISSUE_LAW_SHORT)으로 줄이고, 넘치면 앞을 줄여 「시행령」·「개정」 꼬리를 남기며
// ② 같은 카드에서 이름이 겹치면 겹친 것끼리만 시행일·발의 의원(없으면 정식 이름의 끝 낱말)을 붙인다.
// 글자 수가 아니라 폭으로 잰다 — 숫자·공백은 한글의 절반 남짓이라 「정보통신망법 개정 26.10.01」도 상자에 들어간다.
var ISSUE_MAP_NODE_W = 13.6; // 12px 굵은 글씨, 상자 폭 168 — 예전 15자 상한(한글 12 + 공백 2 + …)과 같은 폭
var ISSUE_MAP_TAIL_RE = /\s+((?:시행령|시행규칙)(?:\s+개정안?)?|개정안?)$/;

// 글자 크기 배수로 어림한 폭: 한글·한자·전각·「…」 1, 공백·문장부호 0.3, 그 밖의 영문·숫자 0.6
function _issueMapW(s) {
  var w = 0;
  for (var i = 0; i < s.length; i++) {
    var ch = s.charAt(i);
    w += /[\s.,·:;'"()\[\]~\-]/.test(ch) ? 0.3 : (ch.charCodeAt(0) < 0x2000 ? 0.6 : 1);
  }
  return w;
}

// 폭이 넘치면 앞(head)만 줄이고 꼬리(tail)는 남긴다. 줄인 끝에 한 글자만 매달리면(「전기통신사업법 개…」) 그 조각은 버린다.
function _issueMapFit(head, tail, maxW) {
  var full = tail ? head + ' ' + tail : head;
  if (_issueMapW(full) <= maxW + 0.01) return full;   // 0.01 = 소수 덧셈 오차
  var room = maxW - _issueMapW('…') - (tail ? _issueMapW(' ' + tail) : 0);
  var h = head;
  while (h && _issueMapW(h) > room + 0.01) h = h.slice(0, -1);
  h = h.replace(/[\s·,]+$/, '');
  var sp = Math.max(h.lastIndexOf(' '), h.lastIndexOf('·'));
  if (sp > 0 && h.length - sp - 1 === 1) h = h.slice(0, sp).replace(/[\s·,]+$/, '');
  return h + '…' + (tail ? ' ' + tail : '');
}

function _issueMapBase(n) {
  var t = String(n.label || '').trim();
  var noParen = t.replace(/\s*[(（].*$/, '');
  if (noParen.length >= 4) t = noParen;
  var noDash = t.replace(/\s+[—–]\s.*$/, '');
  if (noDash.length >= 4) t = noDash;
  if (n.type === 'kb_case') return t;
  return _issueLawShort(t).replace(/\s*(일부|전부)개정법률안$/, function(m, k) { return k === '일부' ? ' 개정안' : ' 전부개정안'; });
}

// 겹친 이름을 가를 꼬리 — 법안은 발의 의원, 그 밖에는 시행일(제목의 「YYYY-MM-DD 시행」, 없으면 연결 날짜)
function _issueMapTag(n) {
  var t = String((n.link && n.link.title) || n.label || '');
  var d = (t.match(/(\d{4}-\d{2}-\d{2})\s*시행/) || t.match(/(\d{4}-\d{2}-\d{2})/) || [])[1] ||
    String((n.link && n.link.item_date) || '');
  var dt = /^\d{4}-\d{2}-\d{2}/.test(d) ? d.slice(2, 10).replace(/-/g, '.') : '';
  if (n.type !== 'bill') return dt;
  var who = (t.match(/([가-힣]{2,4})\s?의원/) || [])[1] || '';
  var no = (t.match(/의안\s?(\d{6,8})/) || [])[1] || '';
  return who || dt || (no ? '의안 ' + no : '');
}

function _issueAllDistinct(arr) {
  return arr.every(function(v, i) { return arr.indexOf(v) === i; });
}

// nodes(renderIssueMiniMap의 노드 배열) → 같은 순서의 표시 이름 배열
function _issueMapNodeLabels(nodes) {
  var maxW = ISSUE_MAP_NODE_W;
  var info = nodes.map(function(n) {
    if (!n.link) return null;
    var base = _issueMapBase(n);
    var m = n.type === 'kb_case' ? null : base.match(ISSUE_MAP_TAIL_RE);
    var label = m ? _issueMapFit(base.slice(0, m.index), m[1], maxW) : _issueMapFit(base, '', maxW);
    return { base: base, label: label };
  });
  var groups = {};
  info.forEach(function(x, i) { if (x) (groups[x.label] = groups[x.label] || []).push(i); });
  Object.keys(groups).forEach(function(lb) {
    var idx = groups[lb];
    if (idx.length < 2) return;
    var tags = idx.map(function(i) { return _issueMapTag(nodes[i]); });
    if (tags.every(Boolean) && _issueAllDistinct(tags)) {
      idx.forEach(function(i, k) { info[i].label = _issueMapFit(info[i].base, tags[k], maxW); });
      return;
    }
    for (var nw = 1; nw <= 3; nw++) {
      var cand = idx.map(function(i) {
        var w = info[i].base.split(/\s+/);
        return w.length > nw ? _issueMapFit(w.slice(0, -nw).join(' '), w.slice(-nw).join(' '), maxW) : info[i].label;
      });
      if (_issueAllDistinct(cand)) { idx.forEach(function(i, k) { info[i].label = cand[k]; }); return; }
    }
  });
  return nodes.map(function(n, i) { return info[i] ? info[i].label : _issueMapLabel(n.label, 15); });
}
function _issueCardClose() { return '</div>'; }
function _issueSecTitle(icon, label, hint) {
  return '<div style="font-size:13px;font-weight:600;color:var(--text-primary);margin-bottom:10px">' +
    '<i class="ti ' + icon + '"></i> ' + escHtml(label) +
    (hint ? ' <span style="font-size:11px;font-weight:400;color:var(--text-tertiary)">— ' + escHtml(hint) + '</span>' : '') +
  '</div>';
}

// ── 관련 법령 칩의 개정 진행 배지 ──────────────────────────
// diff 링크의 title에 diff_kind가 들어 있다(예: "전파법 시행령 개정 (proposed)").
// 별도 조회 없이 그 표기를 배지로 바꾼다 — 상세 조회는 칩 클릭 시 DIFF 화면이 담당.
function _issueLawState(l) {
  var t = String(l.title || '');
  if (/proposed/.test(t))  return { badge:'개정안 발의', color:'#b8791a', bg:'rgba(239,158,39,0.14)' };
  if (/pending/.test(t))   return { badge:'시행 예정',   color:'#b8791a', bg:'rgba(239,158,39,0.14)' };
  if (/promoted/.test(t))  return { badge:'시행됨',     color:'#0f7a4f', bg:'rgba(16,185,129,0.12)' };
  return { badge:'', color:'#0f7a4f', bg:'rgba(16,185,129,0.12)' };
}

// ── 이슈 관계도 (정적 SVG 방사형 — renderMiniLawMap과 같은 방식, vis-network 불필요) ──
// 노드는 연결 항목을 종류별로 묶은 것. 개별 기사 40건을 노드로 뿌리면 hairball이 되므로
// '뉴스 N건'처럼 묶음 1개로 표현한다.
// 색은 fill/stroke/text 3벌 — 라이트·다크 양쪽에서 읽히도록 옅은 배경 + 진한 글자로 고정한다.
var ISSUE_MAP_COLORS = {
  issue:       { bg:'rgba(139,92,246,0.16)', bd:'#8b5cf6', tx:'#7c4ddb' },
  law:         { bg:'rgba(46,160,96,0.14)',  bd:'#2ea060', tx:'#1f8a50' },
  diff:        { bg:'rgba(31,158,158,0.14)', bd:'#1f9e9e', tx:'#16807f' },
  bill:        { bg:'rgba(91,127,245,0.14)', bd:'#5b7ff5', tx:'#4a6ee0' },
  kb_case:     { bg:'rgba(216,90,48,0.14)',  bd:'#d85a30', tx:'#c04a24' },
  press_chunk: { bg:'rgba(224,138,60,0.14)', bd:'#e08a3c', tx:'#c07226' },
  minutes:     { bg:'rgba(213,72,106,0.14)', bd:'#d5486a', tx:'#bd3a59' },
  news:        { bg:'rgba(128,128,128,0.14)',bd:'#888780', tx:'#6c6b66' },
  briefing:    { bg:'rgba(128,128,128,0.14)',bd:'#888780', tx:'#6c6b66' }
};
// 노드는 연결 항목을 종류별로 묶은 것. 개별 기사 40건을 노드로 뿌리면 hairball이 되므로
// '뉴스 N건'처럼 묶음 1개로 표현한다. 좌우 3개씩 세로 배치 — 라벨이 길어 방사형보다 읽기 쉽다.
function renderIssueMiniMap(iss, links) {
  var byType = {};
  // law_topic은 상세의 '관계도 주제' 블록이 전담 — 미니맵에 원시 노드로 노출하지 않는다
  (links || []).filter(function(l) { return l.item_type !== 'law_topic'; })
    .forEach(function(l) { (byType[l.item_type] = byType[l.item_type] || []).push(l); });
  var nodes = [];
  // 법령·DIFF·사례는 개별 노드(이름 자체가 정보), 나머지는 종류별 묶음 1개
  ['law', 'diff', 'kb_case', 'bill'].forEach(function(tp) {
    (byType[tp] || []).slice(0, 3).forEach(function(l) {
      var nm = String(l.title || l.item_id).replace(/\s*\((proposed|pending|promoted)\)\s*$/, '');
      var st = (tp === 'diff' || tp === 'law') ? _issueLawState(l) : null;
      nodes.push({ type:tp, label:nm, sub:(st && st.badge) || (ISSUE_ITEM_TYPES[tp] || {}).label || tp, link:l });
    });
    delete byType[tp];
  });
  Object.keys(byType).forEach(function(tp) {
    var t = ISSUE_ITEM_TYPES[tp] || { label:tp };
    var arr = byType[tp];
    var ds = arr.map(function(l) { return l.item_date; }).filter(Boolean).sort();
    var span = _issueDateRange(ds);
    nodes.push({ type:tp, label:t.label + ' ' + arr.length + '건', sub:span, link:null, group:tp });
  });
  if (!nodes.length) return '';
  nodes = nodes.slice(0, 6);
  var disp = _issueMapNodeLabels(nodes);
  nodes.forEach(function(n, k) {
    n.disp = disp[k];
    // 줄인 이름의 전체 — 노드마다 <title>을 달아 마우스를 올리면 보이게 한다
    n.full = n.link ? String(n.link.title || n.link.item_id || '') : n.label + (n.sub ? ' · ' + n.sub : '');
  });

  var BW = 168, BH = 46, W = 700;
  var left = nodes.filter(function(n, k) { return k % 2 === 0; });
  var right = nodes.filter(function(n, k) { return k % 2 === 1; });
  var rows = Math.max(left.length, right.length);
  var H = Math.max(rows * (BH + 26) + 20, 150);
  var cx = W / 2, cy = H / 2;
  var CW = 176, CH = 56;

  function place(list, x) {
    var startY = (H - (list.length * (BH + 26) - 26)) / 2;
    return list.map(function(n, k) { return { n:n, x:x, y:startY + k * (BH + 26) }; });
  }
  var pts = place(left, 8).concat(place(right, W - BW - 8));

  var svg = '<svg viewBox="0 0 ' + W + ' ' + H + '" style="width:100%;height:auto;display:block" role="img">' +
    '<title>' + lmEsc(iss.title) + ' 이슈 관계도</title>';
  // 연결선 먼저 (노드 아래로)
  pts.forEach(function(p) {
    var nodeCx = p.x + BW / 2, nodeCy = p.y + BH / 2;
    var fromX = nodeCx < cx ? p.x + BW : p.x;
    var toX   = nodeCx < cx ? cx - CW / 2 : cx + CW / 2;
    svg += '<line x1="' + fromX + '" y1="' + nodeCy + '" x2="' + toX + '" y2="' + cy + '" stroke="rgba(128,128,128,.45)" stroke-width="1.2"/>';
  });
  pts.forEach(function(p) {
    var c = ISSUE_MAP_COLORS[p.n.type] || ISSUE_MAP_COLORS.news;
    var clickable = p.n.link ? ' onclick="openIssueLinkItem(' + p.n.link.id + ')" style="cursor:pointer"'
      : (p.n.group ? ' onclick="showIssueTypeList(' + iss.id + ',\'' + p.n.group + '\')" style="cursor:pointer"' : '');
    svg += '<g' + clickable + '><title>' + lmEsc(p.n.full) + '</title>' +
      '<rect x="' + p.x + '" y="' + p.y + '" width="' + BW + '" height="' + BH + '" rx="9" fill="' + c.bg + '" stroke="' + c.bd + '" stroke-width="1.2"/>' +
      '<text x="' + (p.x + BW / 2) + '" y="' + (p.y + (p.n.sub ? 20 : 28)) + '" text-anchor="middle" font-size="12" font-weight="600" fill="' + c.tx + '">' +
        lmEsc(p.n.disp) + '</text>' +
      (p.n.sub ? '<text x="' + (p.x + BW / 2) + '" y="' + (p.y + 35) + '" text-anchor="middle" font-size="10" fill="' + c.tx + '" fill-opacity=".8">' +
        lmEsc(_issueMapLabel(p.n.sub, 20)) + '</text>' : '') +
    '</g>';
  });
  var ic = ISSUE_MAP_COLORS.issue;
  svg += '<g><title>' + lmEsc(iss.title) + '</title>' +
    '<rect x="' + (cx - CW / 2) + '" y="' + (cy - CH / 2) + '" width="' + CW + '" height="' + CH + '" rx="11" fill="' + ic.bg + '" stroke="' + ic.bd + '" stroke-width="1.6"/>' +
    '<text x="' + cx + '" y="' + (cy - 2) + '" text-anchor="middle" font-size="13" font-weight="700" fill="' + ic.tx + '">' +
      lmEsc(_issueMapLabel(iss.title, 15)) + '</text>' +
    '<text x="' + cx + '" y="' + (cy + 15) + '" text-anchor="middle" font-size="10" fill="' + ic.tx + '" fill-opacity=".8">이슈 · ' + lmEsc(iss.stage) + '</text>' +
  '</g></svg>';
  return svg;
}

// ── SKT 영향 요약 ───────────────────────────────────────────
// 근거 밖 서술을 막기 위해 연결 항목을 [n] 번호 목록으로 주고, 문장마다 [n] 인용을 강제한다.

// 한 칸을 문장 단위로 나눈다 — 저장 형식은 그대로 두고 화면에서만 한 줄씩 그린다(#325).
// 문장 끝 = 마침표(?!) 뒤가 공백·끝이고 앞이 인용 번호 ']' 또는 숫자·공백 아닌 글자:
// 「다[1][5].」·「다(…)[23].」·「다.」는 끊고 3.5㎓ 같은 소수점은 안 끊는다. 줄바꿈·「·」로 이미 나뉜 글도 받는다.
// 세션 저장 도구(issuemap_tools/ihelp.py impact_sentences)의 문장 수 한도도 같은 규칙으로 센다.
function _impactSentences(txt) {
  var out = [];
  String(txt || '').split(/\n+/).forEach(function(line) {
    line = line.replace(/^\s*[·•\-–]\s*/, '').trim();
    var re = /(?:[^\d\s]|\])[.!?](?=\s|$)/g, start = 0, m;
    while ((m = re.exec(line))) {
      out.push(line.slice(start, m.index + m[0].length).trim());
      start = m.index + m[0].length;
    }
    if (line.slice(start).trim()) out.push(line.slice(start).trim());
  });
  return out.filter(function(x) { return x; });
}

function _issueImpactHtml(iss, links) {
  var s = iss.impact_summary;
  if (!s || !s.what) {
    return '<div style="font-size:12px;color:var(--text-secondary);padding:12px 14px;background:var(--bg-secondary);border-radius:var(--radius-md);line-height:1.7">' +
      (currentProfile ? '아직 생성되지 않았습니다. [생성]을 누르면 연결된 항목만을 근거로 3문 요약을 만듭니다.'
                      : '로그인하면 연결된 항목을 근거로 한 3문 요약을 생성할 수 있습니다.') + '</div>';
  }
  var stale = false;
  try {
    var newest = (links || []).map(function(l) { return l.created_at || ''; }).sort().pop() || '';
    stale = newest && s.generated_at && newest > s.generated_at;
  } catch (e) { /* 비교 불가 시 배지 생략 */ }
  var srcMap = {};
  (s.sources || []).forEach(function(x) { srcMap[String(x.n)] = x; });
  function withCites(txt) {
    return escHtml(String(txt || '')).replace(/\[(\d+)\]/g, function(m, n) {
      var src = srcMap[n];
      if (!src) return '<span style="color:var(--text-tertiary)">' + m + '</span>';
      return '<span onclick="openIssueLinkItem(' + Number(src.link_id || 0) + ')" title="' + escHtml(src.title || '') +
        '" style="color:var(--accent);cursor:pointer;font-size:11px">' + m + '</span>';
    });
  }
  // 칸마다 제목 줄 + 문장마다 「·」 한 줄
  function part(label, txt, last) {
    return '<div' + (last ? '' : ' style="margin-bottom:8px"') + '><b>' + label + '</b>' +
      _impactSentences(txt).map(function(x) {
        return '<div style="display:flex;gap:6px"><span style="color:var(--text-tertiary)">·</span><span>' + withCites(x) + '</span></div>';
      }).join('') + '</div>';
  }
  return (stale && _issueIsAdmin() ? '<div style="font-size:11px;color:#b8791a;margin-bottom:6px">⚠ 요약 생성 이후 새 항목이 연결됐습니다 — 다시 생성하면 반영됩니다.</div>' : '') +
    '<div style="font-size:12px;color:var(--text-primary);padding:12px 14px;background:var(--bg-secondary);border-radius:var(--radius-md);line-height:1.8">' +
      part('무슨 일', s.what) + part('왜 중요', s.why) + part('무엇을 해야', s.action, true) +
    '</div>';
}

async function generateIssueImpact(issueId) {
  var iss = (_issueCache || []).find(function(x) { return String(x.id) === String(issueId); });
  if (!iss || !sb) return;
  if (typeof isAdminUser !== 'function' || !isAdminUser()) { alert('이 기능은 관리자만 사용할 수 있습니다.'); return; }
  var box = document.getElementById('issue-impact-box');
  if (box) box.innerHTML = '<div style="display:flex;align-items:center;gap:8px;color:var(--text-secondary);font-size:12px;padding:12px 14px">' +
    '<span style="display:inline-block;width:14px;height:14px;border:2px solid var(--accent);border-top-color:transparent;border-radius:50%;animation:spin 0.8s linear infinite"></span>영향 요약 생성 중...</div>';

  // 근거 목록 — 종류별로 골라 담되 뉴스는 최신 12건까지(같은 사건 반복이라 더 넣어도 정보량이 안 는다)
  var links = (iss._links || []).slice().sort(function(a, b) {
    return String(b.item_date || '').localeCompare(String(a.item_date || ''));
  });
  var picked = [], newsCount = 0;
  links.forEach(function(l) {
    if (l.item_type === 'news') { if (newsCount >= 12) return; newsCount++; }
    picked.push(l);
  });
  picked = picked.slice(0, 30);
  var srcList = picked.map(function(l, k) {
    var t = ISSUE_ITEM_TYPES[l.item_type] || { label:l.item_type };
    return '[' + (k + 1) + '] ' + t.label + (l.item_date ? ' ' + l.item_date : '') + ': ' + (l.title || l.item_id);
  }).join('\n');

  var userMsg = '다음은 정책 이슈 하나와 그 이슈에 연결된 자료 목록이다.\n\n' +
    '이슈: ' + iss.title + '\n' +
    (iss.definition ? '정의: ' + iss.definition + '\n' : '') +
    '현재 단계: ' + iss.stage + '\n\n' +
    '연결 자료:\n' + srcList + '\n\n' +
    '위 목록만을 근거로 SKT 기술정책팀을 위한 3문 요약을 작성하라.\n' +
    '- <what>무슨 일이 벌어졌는가</what>\n' +
    '- <why>왜 SKT에 중요한가</why>\n' +
    '- <action>무엇을 해야 하는가</action>\n' +
    '각 항목은 2~3문장. **모든 문장 끝에 근거 번호 [n]을 붙여라.** ' +
    '목록에 없는 사실은 쓰지 말고, 목록 밖 번호를 인용하지 마라. 목록으로 알 수 없는 것은 쓰지 않는다.';

  try {
    var res = await claudeFetch({
      site: 'issue_impact',
      method: 'POST',
      body: JSON.stringify({ model: 'claude-sonnet-5', max_tokens: 1200, thinking: { type: 'disabled' },
        system: SKT_IMPACT_SYSTEM_PROMPT, messages: [{ role:'user', content: userMsg }] })
    });
    var data = await res.json();
    if (data.error) throw new Error(data.error.message || 'API 오류');
    var text = (data.content || []).map(function(c) { return c && c.text ? c.text : ''; }).join('');
    function pick(tag) { var m = text.match(new RegExp('<' + tag + '>([\\s\\S]*?)</' + tag + '>')); return m ? m[1].trim() : ''; }
    var what = pick('what'), why = pick('why'), action = pick('action');
    if (!what && !why && !action) throw new Error('형식에 맞는 응답을 받지 못했습니다');

    // 인용 번호를 실제 링크로 되짚을 수 있게 sources에 link_id를 함께 저장한다
    var sources = picked.map(function(l, k) {
      return { n: k + 1, type: l.item_type, link_id: l.id, title: l.title || l.item_id };
    });
    var summary = { what:what, why:why, action:action, sources:sources,
                    model:'claude-sonnet-5', generated_at:new Date().toISOString() };
    var hist = (iss.impact_history || []).slice();
    if (iss.impact_summary && iss.impact_summary.what) hist.unshift(iss.impact_summary);
    hist = hist.slice(0, 5);

    var up = await sb.from('issues').update({ impact_summary: summary, impact_history: hist, updated_at: new Date().toISOString() }).eq('id', iss.id);
    if (up.error) throw up.error;
    iss.impact_summary = summary;
    iss.impact_history = hist;
    showIssueDetail(iss.id);
  } catch (e) {
    if (box) box.innerHTML = '<div style="font-size:12px;color:#d04545;padding:12px 14px;background:var(--bg-secondary);border-radius:var(--radius-md)">생성 실패: ' + escHtml((e && e.message) || String(e)) + '</div>';
  }
}

// 과거 사례 문서 열람 — document_chunks에 흩어진 청크를 이어붙여 원문 복원 (무겹침 청킹 전제)
async function openIssueCase(docName) {
  if (!sb) return;
  var el = document.getElementById('issuemap-body');
  try {
    var r = await sb.from('document_chunks').select('content,chunk_index')
      .eq('doc_name', docName).order('chunk_index', { ascending: true });
    if (r.error) throw r.error;
    var md = (r.data || []).map(function(c) { return c.content; }).join('');
    if (!md) { alert('사례 본문을 찾지 못했습니다.'); return; }
    // 마크다운으로 쓴 문서다 — 표·헤딩·목록을 renderMd로 살린다(그냥 뿌리면 파이프 표가 깨져 보인다)
    el.innerHTML = _issueBackBar() +
      _issueCardOpen() +
        '<div class="md-body" style="font-size:12px;color:var(--text-primary);line-height:1.85;word-break:break-word">' +
          renderMd(md) + '</div>' +
      _issueCardClose();
    _issueScrollTop(el);
  } catch (e) {
    alert('사례 열람 실패: ' + ((e && e.message) || e));
  }
}

async function unlinkIssueItem(linkId) {
  if (!sb || !isAdminUser()) return;
  var owner = null, link = null;
  (_issueCache || []).forEach(function(i) {
    (i._links || []).forEach(function(l) { if (String(l.id) === String(linkId)) { owner = i; link = l; } });
  });
  if (!owner) return;
  // 자동 연결이 쓰는 항목(기사·법안·DIFF)은 해제를 기억한다(#296) — 안 그러면 다음 자동 제안 실행이 같은 항목을
  // 이 이슈에 다시 붙인다(10-06 세션이 되돌린 47건 중 24건 재연결). 기록이 실패하면 해제도 하지 않는다.
  var remember = ['news', 'bill', 'diff'].indexOf(link.item_type) >= 0;
  if (!confirm('이 항목의 연결을 해제합니다.' + (remember ? '\n자동 연결이 이 이슈에 다시 붙이지 않게 기록합니다.' : ''))) return;
  try {
    if (remember) {
      var x = await sb.from('issue_link_excludes').insert({
        issue_id: owner.id, item_type: link.item_type, item_id: String(link.item_id),
        reason: 'dashboard', excluded_by: currentUser ? currentUser.id : null
      });
      if (x.error && x.error.code !== '23505') throw x.error;   // 23505=이미 기록됨
    }
    var r = await sb.from('issue_links').delete().eq('id', linkId);
    if (r.error) throw r.error;
    // 다른 이슈에 연결돼 있지 않은 기사면 잠금 해제 여부를 묻는다 (60일 정리 대상으로 되돌림)
    if (link.item_type === 'news') {
      var still = (_issueCache || []).some(function(i) {
        return i.id !== owner.id && (i._links || []).some(function(l) { return l.item_type === 'news' && l.item_id === link.item_id; });
      });
      if (!still && confirm('이 기사의 잠금도 해제할까요?\n해제하면 60일이 지난 뒤 자동 정리 대상이 됩니다.')) {
        await sb.from('news_feed').update({ locked: false }).eq('id', link.item_id);
      }
    }
    owner._links = (owner._links || []).filter(function(l) { return String(l.id) !== String(linkId); });
    showIssueDetail(owner.id);
  } catch (e) {
    alert('연결 해제 실패: ' + ((e && e.message) || e));
  }
}

// ── 뉴스 상세 → 이슈에 연결 ──────────────────────────────────
async function linkNewsToIssue(newsId) {
  var n = newsDataCache.find(function(x) { return String(x.id) === String(newsId); });
  if (!n || !sb) return;
  if (!_issueCache) { await loadIssueMap(true); }
  var actives = (_issueCache || []).filter(function(i) { return i.state === 'active' && i.stage !== '해소'; });
  if (!actives.length) { alert('먼저 이슈맵 탭에서 이슈를 등록해 주세요.'); return; }
  var msg = '연결할 이슈 번호를 입력하세요\n\n' + actives.map(function(i, idx) {
    return (idx + 1) + '. [' + i.stage + '] ' + i.title;
  }).join('\n');
  var pick = prompt(msg);
  if (!pick) return;
  var iss = actives[parseInt(pick, 10) - 1];
  if (!iss) return;
  try {
    var r = await sb.from('issue_links').insert({
      issue_id: iss.id, item_type: 'news', item_id: String(n.id),
      item_date: (n.published_at || n.created_at || '').slice(0, 10) || null,
      title: n.title, added_by: 'operator'
    });
    if (r.error && r.error.code !== '23505') throw r.error;   // 23505=이미 연결됨
    // 사람이 다시 붙이면 해제 기억(#296)을 푼다 — 남아도 이미 있는 연결엔 영향이 없어 실패는 무시
    var ux = await sb.from('issue_link_excludes').delete()
      .eq('issue_id', iss.id).eq('item_type', 'news').eq('item_id', String(n.id));
    if (ux.error) console.warn('[해제 기록 풀기 실패(무시)]', ux.error);
    // 이슈에 연결된 기사는 영구 보관 (60일 정리 제외)
    if (!n.locked) { await sb.from('news_feed').update({ locked: true }).eq('id', n.id); n.locked = true; }
    await sb.from('issues').update({ last_activity_at: new Date().toISOString() }).eq('id', iss.id);
    _issueCache = null;
    renderNewsList();
    var btn = document.getElementById('issue-link-btn-' + n.id);
    if (btn) btn.innerHTML = '<i class="ti ti-check"></i> ' + escHtml(iss.title.slice(0, 18)) + ' 연결됨';
    var lb = document.getElementById('lock-btn-' + n.id);
    if (lb) { lb.innerHTML = '<i class="ti ti-lock"></i> 잠금됨'; lb.style.color = 'var(--accent)'; }
  } catch (e) {
    alert('연결 실패: ' + ((e && e.message) || e));
  }
}

// ════════════════════════════════════════════
//  인물 프로필 — 과방위 의원·정부/참고인 발언 이력 (2026-08-27)
//  원천: people(명부·AI 요약 캐시) + assembly_speeches + assembly_bills + news_feed(엄격 매칭)
//  열람은 공개, AI 요약 갱신만 로그인(aiReady) — 계정 정책(#104)과 동일.
//  뉴스는 "이름+직함" 정확 구문 매칭만 — 동명이인 오염 방지(운영자 지시: 복잡하면 제외 원칙).
// ════════════════════════════════════════════
var _peopleCache = null;
var _peopleView = 'list';       // list | detail
var selectedPersonId = null;
var _peopleTab = '의원';        // 의원 | 정부·참고인
var _peopleQuery = '';
var _personSpeeches = [];       // 상세에서 쟁점 칩 필터용
var _personTopicFilter = '';
// 상세 탭(2026-10-08 운영자 결정) — 이슈 상세 탭과 같은 칩·붙박이(.issue-tabs)·전환 방식. 요약이 처음, 0건 탭은 숨긴다.
var PERSON_TABS = [['summary', '요약'], ['speeches', '발언'], ['bills', '법안'], ['news', '뉴스']];
var _personTab = 'summary', _personTabFor = null;   // 보고 있는 탭과 그 탭을 고른 인물 id(다른 인물을 열면 요약부터)
// 목록 정렬: 'count' = 관련 발언 많은 순(같으면 가나다) / 'name' = 이름 가나다순. 보는 사람 브라우저에 기억(편의용, 실패해도 기본값).
var _peopleSort = (function() { try { return localStorage.getItem('peopleSort') === 'name' ? 'name' : 'count'; } catch (e) { return 'count'; } })();

function peopleSetSort(s) {
  _peopleSort = s === 'name' ? 'name' : 'count';
  try { localStorage.setItem('peopleSort', _peopleSort); } catch (e) {}
  renderPeopleList();
}

async function loadPeople(force) {
  var el = document.getElementById('people-body');
  if (!el || !sb) return;
  if (_peopleCache && !force) {
    if (_peopleView === 'detail' && selectedPersonId) showPersonDetail(selectedPersonId);
    else renderPeopleList();
    return;
  }
  try {
    var r = await sb.from('people').select('*').order('speech_count', { ascending: false });
    if (r.error) throw r.error;
    _peopleCache = r.data || [];
    if (_peopleView === 'detail' && selectedPersonId) showPersonDetail(selectedPersonId);
    else renderPeopleList();
  } catch (e) {
    el.innerHTML = '<div style="color:#c0392b;padding:20px;font-size:12px">인물 목록을 불러오지 못했습니다: ' + escHtml((e && e.message) || e) + '</div>';
  }
}

function peopleSetTab(t) { _peopleTab = t; renderPeopleList(); }
// 검색은 **결과 영역만** 다시 그린다 (2026-09-21) — 머리줄째 innerHTML로 갈아치우면 입력칸 자체가
// 새로 만들어져 글자마다 포커스가 날아간다(영문은 한 글자만 들어가고, 한글은 조합이 끊겨 아예 못 친다).
// 덤으로 _issueScrollTop이 글자마다 화면을 맨 위로 올리던 것도 사라진다.
// 한글 조합 중에도 그대로 거른다 — 입력칸을 안 건드리므로 조합이 깨지지 않는다.
// (조합 중을 건너뛰면 마지막 음절이 조합 상태로 남아 '최형'을 쳐도 '최'까지만 걸러진다.
//  compositionend는 인라인 속성으로 붙지 않는 이벤트라 그 방식도 안 된다 — 실측 2026-09-21.)
// 낱자 구간('최ㅎ')은 매칭에서 떼고 보므로 '해당 없음'이 스치지 않는다(_peopleResultsHtml).
// 80ms 모아 한 번만 그리는 것은 빠르게 칠 때 240장을 매 글자 다시 그리지 않으려는 것.
var _peopleSearchT = null;
function peopleSearch(v) {
  _peopleQuery = String(v || '').trim();
  clearTimeout(_peopleSearchT);
  _peopleSearchT = setTimeout(function() {
    var box = document.getElementById('people-results');
    if (box) box.innerHTML = _peopleResultsHtml();
    else renderPeopleList();
  }, 80);
}

function _personCard(p) {
  var sub = [p.party, p.position, p.terms].filter(Boolean).join(' · ');
  return '<div style="border:1px solid var(--border);border-radius:10px;padding:11px 14px;cursor:pointer;background:var(--bg-secondary)" onclick="showPersonDetail(' + p.id + ')">' +
    '<div style="display:flex;align-items:baseline;gap:8px;flex-wrap:wrap">' +
      '<b style="font-size:13.5px">' + escHtml(p.name) + '</b>' +
      '<span style="font-size:11px;color:var(--text-secondary)">' + escHtml(sub) + '</span>' +
      (p.stance_summary ? '<span style="font-size:10px;color:var(--accent)">AI 요약</span>' : '') +
    '</div>' +
    '<div style="font-size:11px;color:var(--text-tertiary);margin-top:3px">관련 발언 ' + (p.speech_count || 0) + '건 · ' +
      escHtml(String(p.first_speech || '').slice(0, 7)) + ' ~ ' + escHtml(String(p.last_speech || '').slice(0, 7)) + '</div>' +
  '</div>';
}

// 목록 본문(탭·검색어 반영). 머리줄과 떼어 두어야 검색 중 입력칸을 건드리지 않는다.
function _peopleResultsHtml() {
  var all = _peopleCache || [];
  // 한글 조합 중에는 끝에 낱자가 붙는다('최ㅎ'). 이름에는 절대 없는 글자라 그대로 맞추면
  // 음절이 완성될 때까지 '해당 없음'이 깜빡인다 — 꼬리 낱자는 떼고 맞춘다.
  var q = _peopleQuery.replace(/[\u3131-\u3163]+$/, '');
  var inTab = all.filter(function(p) { return p.kind === _peopleTab && (!q || p.name.indexOf(q) >= 0 || String(p.position || '').indexOf(q) >= 0); });
  // 정렬(2026-09-27 운영자 결정 두 번): 오전에 가나다순으로 바꿨더니 발언 1~2건인 사람이 맨 위에 와서, **기본은 관련 발언 많은 순**
  // (같으면 가나다 — 종전엔 동점끼리 순서가 정해져 있지 않아 새로고침마다 흔들렸다)으로 되돌리고 가나다순은 버튼으로 고른다
  // (peopleSetSort). 현역·지난 대수 모두 같은 정렬. 동명이인은 id로 고정.
  var byName = function(a, b) { return String(a.name || '').localeCompare(String(b.name || ''), 'ko') || (a.id - b.id); };
  var byCount = function(a, b) { return ((b.speech_count || 0) - (a.speech_count || 0)) || byName(a, b); };
  var cmp = _peopleSort === 'name' ? byName : byCount;
  var cur = inTab.filter(function(p) { return p.is_22; }).sort(cmp);
  var past = inTab.filter(function(p) { return !p.is_22; }).sort(cmp);
  var h = '<div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(240px,1fr));gap:8px">' +
    (cur.length ? cur.map(_personCard).join('') : '<div style="font-size:12px;color:var(--text-tertiary);padding:12px">해당 없음</div>') + '</div>';
  if (past.length) {
    h += '<details style="margin-top:14px"><summary style="cursor:pointer;font-size:12px;color:var(--text-secondary)">지난 대수 인물 ' + past.length + '명</summary>' +
      '<div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(240px,1fr));gap:8px;margin-top:8px">' + past.map(_personCard).join('') + '</div></details>';
  }
  return h;
}

function renderPeopleList() {
  var el = document.getElementById('people-body');
  if (!el) return;
  _peopleView = 'list'; selectedPersonId = null;
  var q = _peopleQuery;
  function tabBtn(t, label) {
    var on = _peopleTab === t;
    return '<button class="btn" onclick="peopleSetTab(\'' + t + '\')" style="font-size:12px;padding:4px 14px;' +
      (on ? 'background:var(--accent);color:#fff;border-color:var(--accent)' : '') + '">' + label + '</button>';
  }
  // 정렬 버튼은 '바꿀 쪽'을 적는다 — 지금 발언순이면 「가나다순」, 가나다순이면 「발언 많은 순」
  var sortBtn = '<button class="btn" onclick="peopleSetSort(\'' + (_peopleSort === 'name' ? 'count' : 'name') + '\')" ' +
    'title="목록 정렬 바꾸기" style="font-size:12px;padding:4px 12px;margin-left:auto">' +
    (_peopleSort === 'name' ? '발언 많은 순' : '가나다순') + '</button>';
  var h = '<div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-bottom:10px">' +
    tabBtn('의원', '의원') + tabBtn('정부·참고인', '정부·참고인') + sortBtn +
    '<input type="text" placeholder="이름·직함 검색" value="' + escHtml(q) + '" ' +
      'oninput="peopleSearch(this.value)" ' +
      'style="font-size:12px;padding:5px 10px;border:1px solid var(--border);border-radius:8px;background:var(--bg-secondary);color:var(--text-primary);width:150px">' +
    '</div>' +
    '<div style="font-size:11px;color:var(--text-tertiary);margin-bottom:10px">과방위 회의록 발언자 기준(의원·위원장은 1건부터, 통신사 임원은 전원, 그 밖은 4건 이상) · 관련 발언 = 회의록에서 통신·전파·AI 관련으로 골라 담은 발언 · 현역 = 22대(2024-06~) 발언 존재 · 정당은 활동 당시 소속 · ' +
      (_peopleSort === 'name' ? '이름 가나다순' : '관련 발언 많은 순(같으면 가나다순)') + '</div>';
  h += '<div id="people-results">' + _peopleResultsHtml() + '</div>';
  el.innerHTML = h;
  _issueScrollTop(el);
}

// ── 자격(역할) 구분 (2026-09-13, #166) ─────────────────────────
// 한 사람이 정부 쪽에서 **답변**하다가 의원이 되어 **질의**하는 일이 있다(이진숙 방통위원장 15건 → 과방위원,
// 김현 방통위 부위원장 21건 → 의원 155건). 카드를 둘로 쪼개지 않고 한 카드 안에서 자격을 가른다 —
// "규제기관에 있을 때 이렇게 답했는데 의원이 되어 이렇게 따진다"는 대비 자체가 정보이기 때문이다.
var _MEMBER_POS_SET = ['위원', '위원장', '의원', '위원장대리', '조정위원장', '간사',
                       '소위원장', '소위원장대리', '소위원장직무대리', '위원장직무대리', '반장',
                       // 안건조정위원회 위원장 대행 등 — 없으면 의원이 '정부 측'으로 갈렸다(최민희 2회의, 2026-09-27)
                       '조정위원장직무대행', '위원장직무대행', '소위원장직무대행'];

function _personRoleLabel(pos) {
  pos = String(pos || '').trim();
  if (!pos) return '기타';
  return _MEMBER_POS_SET.indexOf(pos) >= 0 ? '과방위원' : pos;
}

// 발언에서 자격별 구간을 뽑는다 — [{label, from, to, n}], 시작일 순.
function _personRoleSpans(list) {
  var m = {};
  (list || []).forEach(function(s) {
    var k = _personRoleLabel(s.position);
    var d = s.meeting_date || '';
    if (!m[k]) m[k] = { label: k, from: d, to: d, n: 0 };
    m[k].n++;
    if (d) {
      if (!m[k].from || d < m[k].from) m[k].from = d;
      if (!m[k].to || d > m[k].to) m[k].to = d;
    }
  });
  return Object.keys(m).map(function(k) { return m[k]; })
    .sort(function(a, b) { return (a.from || '').localeCompare(b.from || ''); });
}

function _ym(d) { return String(d || '').slice(0, 7); }

// 증인·참고인은 정부 측이 아니다 — 머리글·구간 표시가 '정부 측 답변'으로 뭉뚱그리던 것을 가른다(2026-09-27,
// 요약 재생성 때 진술인·통신사 증인 9명에서 실측).
var _WITNESS_POS_RE = /증인|참고인|진술인|공술인/;
// 회사·단체 직함으로 적힌 민간 출석자도 정부 측이 아니다(2026-10-01 Fable 재검토) — 20·21대 회의록은 통신사 임원을 '증인' 대신
// '주식회사KT대표이사'처럼 직함으로 적기도 해서 황창규·오성목·강국현(KT)·윤상필(KTOA) 머리글이 '정부 측 답변'이었다.
// 공기업·공영방송(한국수력원자력㈜·㈜문화방송)은 피감기관이라 민간 출석자로 보지 않는다.
var _PRIVATE_POS_RE = /주식회사|㈜|\(주\)|연합회|협회|노동조합|대학교|법무법인/;
var _PUBLIC_CORP_POS_RE = /한국수력원자력|문화방송/;
var _STAFF_POS_RE = /전문위원|입법조사관/;
function _isPrivatePos(pos) { pos = String(pos || ''); return _PRIVATE_POS_RE.test(pos) && !_PUBLIC_CORP_POS_RE.test(pos); }
// 공직(정부·피감기관·후보자) 직위인가 — 과방위원·증인류·국회 직원·회사·단체 직함이 아닌 것. 증인 행을 답변 막대에 넣을지 가른다(2026-10-01).
function _isOfficialPos(pos) {
  pos = String(pos || '').trim();
  if (!pos || _MEMBER_POS_SET.indexOf(pos) >= 0 || _WITNESS_POS_RE.test(pos) || _STAFF_POS_RE.test(pos)) return false;
  return !_isPrivatePos(pos);
}
function _personRoleVerb(label) {
  label = String(label || '');
  if (label === '과방위원') return '위원으로 질의';
  if (_WITNESS_POS_RE.test(label) || _isPrivatePos(label)) return '증인·참고인으로 답변';
  // 인사청문 후보자는 아직 정부 측이 아니다 — 분야 막대 이름 '정부·후보자로 답변한 분야'와 같은 구분
  if (label.indexOf('후보자') >= 0) return '후보자로 답변';
  if (_STAFF_POS_RE.test(label)) return '전문위원으로 검토보고';     // 국회 직원(수석전문위원·전문위원)도 정부 측이 아니다
  return '정부 측 답변';
}
// 저장된 요약의 자격 머리글('**[자격 · 기간 · N건 — 동사]**')은 생성 당시 규칙으로 적혀 있다 — 보여 줄 때 끝 동사만 지금 규칙으로 맞춘다
// (동사 규칙을 고칠 때마다 people.stance_summary 를 DB에서 고쳐 쓰지 않도록. 기간·건수는 생성 시점 값 그대로 둔다).
function _personStanceNormalize(text) {
  return String(text || '').replace(/^\*\*\[([^\n]+?) · ([^\n]*?) — [^\]\n]+\]\*\*[ \t]*$/gm, function(_m, label, mid) {
    return '**[' + label + ' · ' + mid + ' — ' + _personRoleVerb(label) + ']**';
  });
}

// 대수 경계(개원일). 자격 띠·월별 흐름의 눈금에 쓴다.
var _DAE_START = [['21대', '2020-05-30'], ['22대', '2024-05-30']];

// 자격 띠(#166 → 2026-09-27 그림으로) — 발언 기간을 가로축으로, 자격마다 한 줄씩 구간 막대를 그린다.
// 정부 쪽에서 답하다 의원이 되어 묻는 사람(김현·이진숙)의 대비를 한눈에 보이게 하려는 것. 대수 경계는 점선.
// 자격이 하나뿐이어도 그린다 — 어느 대수에 활동했는지가 보인다.
// 숫자 두 가지(2026-09-27 운영자 지적 — 이진숙 후보자 '9건'): '관련' = assembly_speeches(통신·전파·AI 관련만 골라 담은 발언),
// '전체' = speech_field_stats(22대 회의록 모든 발언 블록). 전체 쪽에만 있는 자격(예: 이진숙 '증인' 572블록)도 줄로 보인다.
function renderPersonRoles(p, fieldRows) {
  var box = document.getElementById('person-roles');
  if (!box) return;
  var spans = _personRoleSpans(_personSpeeches).filter(function(sp) { return sp.from && sp.to; });
  var byLabel = {};
  spans.forEach(function(sp) { sp.blocks = null; byLabel[sp.label] = sp; });
  (fieldRows || []).forEach(function(r) {
    var k = _personRoleLabel(r.position), d = String(r.meeting_date || '');
    if (!d) return;
    var sp = byLabel[k];
    if (!sp) { sp = byLabel[k] = { label: k, from: d, to: d, n: 0, blocks: 0 }; spans.push(sp); }
    sp.blocks = (sp.blocks || 0) + (r.n_blocks || 0);
    if (d < sp.from) sp.from = d;
    if (d > sp.to) sp.to = d;
  });
  if (!spans.length) { box.innerHTML = ''; return; }
  spans.sort(function(a, b) { return (a.from || '').localeCompare(b.from || ''); });
  var t0 = Date.parse(spans[0].from), t1 = t0;
  spans.forEach(function(sp) { t0 = Math.min(t0, Date.parse(sp.from)); t1 = Math.max(t1, Date.parse(sp.to)); });
  var pad = Math.max(45 * 864e5, (t1 - t0) * 0.03);   // 한 달짜리 구간도 보이게 앞뒤 여유
  t0 -= pad; t1 += pad;
  var pct = function(d) { return Math.max(0, Math.min(100, (Date.parse(d) - t0) / (t1 - t0) * 100)); };
  var ticks = _DAE_START.filter(function(x) { var t = Date.parse(x[1]); return t > t0 && t < t1; }).map(function(x) {
    return '<div style="position:absolute;top:0;bottom:0;left:' + pct(x[1]).toFixed(2) + '%;border-left:1px dashed var(--border-mid)"></div>' +
      '<div style="position:absolute;top:-1px;left:calc(' + pct(x[1]).toFixed(2) + '% + 3px);font-size:9.5px;color:var(--text-tertiary)">' + x[0] + '</div>';
  }).join('');
  var anyBlocks = spans.some(function(sp) { return sp.blocks != null; });
  var rows = spans.map(function(sp) {
    var member = sp.label === '과방위원';
    var l = pct(sp.from), w = Math.max(1.2, pct(sp.to) - l);
    var cnt = '관련 ' + sp.n + '건' + (sp.blocks != null ? ' · 전체 ' + sp.blocks.toLocaleString() + '블록' : '');
    var tip = sp.label + ' · ' + _ym(sp.from) + '~' + _ym(sp.to) + ' · ' + cnt + ' — ' + _personRoleVerb(sp.label);
    return '<div style="display:flex;align-items:center;gap:8px;min-height:30px">' +
      '<div style="flex:0 0 150px;min-width:0;line-height:1.25" title="' + escHtml(tip) + '">' +
        '<div style="font-size:11px;font-weight:700;color:var(--text-primary);white-space:nowrap;overflow:hidden;text-overflow:ellipsis">' + escHtml(sp.label) + '</div>' +
        '<div style="font-size:10px;color:var(--text-tertiary);white-space:nowrap">' + escHtml(cnt) + '</div></div>' +
      '<div style="position:relative;flex:1;height:18px">' +
        '<div title="' + escHtml(tip) + '" style="position:absolute;top:5px;height:8px;border-radius:4px;left:' + l.toFixed(2) + '%;width:' + w.toFixed(2) + '%;background:' +
          (member ? 'var(--accent)' : 'var(--text-tertiary)') + '"></div>' +
      '</div></div>';
  }).join('');
  box.innerHTML = '<div style="margin-top:10px">' +
    '<div style="font-size:11px;color:var(--text-tertiary);margin-bottom:2px">자격 이력' +
      '<span style="margin-left:10px"><span style="display:inline-block;width:12px;height:7px;border-radius:4px;background:var(--accent);vertical-align:1px"></span> 위원으로 질의</span>' +
      '<span style="margin-left:10px"><span style="display:inline-block;width:12px;height:7px;border-radius:4px;background:var(--text-tertiary);vertical-align:1px"></span> 정부·증인 등으로 답변</span></div>' +
    '<div style="position:relative">' +
      '<div style="position:absolute;top:0;bottom:0;left:158px;right:0;pointer-events:none">' + ticks + '</div>' +
      rows +
    '</div>' +
    '<div style="display:flex;justify-content:space-between;margin-left:158px;font-size:9.5px;color:var(--text-tertiary)">' +
      '<span>' + escHtml(_ym(new Date(t0 + pad).toISOString())) + '</span><span>' + escHtml(_ym(new Date(t1 - pad).toISOString())) + '</span></div>' +
    '<div style="font-size:10px;color:var(--text-tertiary);margin-top:4px"><b style="color:var(--text-secondary)">관련</b> = 통신·전파·AI 관련으로 골라 담은 발언' +
      (anyBlocks ? ' · <b style="color:var(--text-secondary)">전체</b> = 22대(2024-06~) 회의록의 모든 발언 블록' : '') + '</div>' +
  '</div>';
}

// 그 인물의 발언 조회 — 동명이인 분리(#169-보론2) 때문에 조인 키와 기간을 따로 본다.
// speaker_key 는 식별자(동명이인은 '김성수#의원' 처럼 접미사가 붙는다)이고,
// 실제 발언자 문자열은 speaker_match, 그 사람의 구간은 speech_from~speech_to 다(없으면 전 구간).
function _personSpeechQuery(p, cols) {
  var q = sb.from('assembly_speeches').select(cols)
    .eq('speaker', p.speaker_match || p.speaker_key);
  if (p.speech_from) q = q.gte('meeting_date', p.speech_from);
  if (p.speech_to)   q = q.lte('meeting_date', p.speech_to);
  // 한도 1000(#262-보론, 2026-09-30) — 상한 해제 소급으로 변재일 414·최형두 322건이 되어 300이면 그림·요약 입력이 잘렸다.
  // PostgREST 최대 행 수도 1000이다. 넘보이면 범위를 넘겨 가며 받을 것(_personFieldQuery와 같은 한도).
  return q.order('meeting_date', { ascending: false }).limit(1000);
}

function _personJobWord(p) {
  // 뉴스 엄격 매칭용 직함 단어 — 의원은 '의원', 정부는 직함에서 추출. 없으면 뉴스 섹션 생략.
  if (p.kind === '의원') return '의원';
  var pos = String(p.position || '');
  var m = ['장관', '차관', '위원장', '실장', '국장', '처장', '원장', '사장'].find(function(w) { return pos.indexOf(w) >= 0; });
  return m || '';
}

async function showPersonDetail(id) {
  var el = document.getElementById('people-body');
  var p = (_peopleCache || []).find(function(x) { return String(x.id) === String(id); });
  if (!el || !p || !sb) return;
  _peopleView = 'detail'; selectedPersonId = p.id; _personTopicFilter = '';
  if (_personTabFor !== p.id) _personTab = 'summary';
  _personTabFor = p.id;
  var sub = [p.party, p.position, p.terms].filter(Boolean).join(' · ');
  // 탭 바·칸 — 머리 카드는 탭 위에 늘 보인다. 요약 말고는 건수를 받은 뒤 _personTabCount가 보이게 한다(0건이면 계속 숨김).
  // 같은 인물을 다시 그릴 때 보던 탭은 불러오는 동안에도 보인다. #person-* id는 사내 콘솔(감싸기·이식)이 그대로 쓰므로 바꾸지 않는다.
  var paneHtml = {
    summary:  '<div id="person-fields"></div><div id="person-stance"></div><div id="person-more"></div>',
    speeches: '<div id="person-monthly"></div><div id="person-topics"></div>' +
              '<div id="person-speeches"><div style="font-size:12px;color:var(--text-tertiary)">발언 이력 불러오는 중...</div></div>',
    bills:    '<div id="person-bills"></div>',
    news:     '<div id="person-news"></div>'
  };
  el.innerHTML =
    '<button class="btn" onclick="renderPeopleList()" style="font-size:12px;padding:4px 12px;margin-bottom:10px"><i class="ti ti-arrow-left"></i> 인물 목록</button>' +
    '<div style="border:1px solid var(--border);border-radius:12px;padding:14px 16px;background:var(--bg-secondary);margin-bottom:10px">' +
      '<div style="display:flex;align-items:baseline;gap:10px;flex-wrap:wrap">' +
        '<b style="font-size:17px">' + escHtml(p.name) + '</b>' +
        '<span style="font-size:12px;color:var(--text-secondary)">' + escHtml(sub) + '</span>' +
        '<span style="font-size:11px;color:var(--text-tertiary)"><b style="color:var(--text-secondary)">통신·전파·AI 관련 발언 ' + (p.speech_count || 0) + '건</b> · ' + escHtml(String(p.first_speech || '')) + ' ~ ' + escHtml(String(p.last_speech || '')) + '</span>' +
      '</div>' +
      '<div id="person-roles"></div>' +
    '</div>' +
    '<div id="person-tabs" class="issue-tabs" role="tablist">' +
      PERSON_TABS.map(function(t) {
        var on = t[0] === _personTab;
        return '<button class="guide-chip' + (on ? ' active' : '') + '" role="tab" aria-selected="' + on + '" data-ptab-btn="' + t[0] + '"' +
          (t[0] === 'summary' || on ? '' : ' style="display:none"') + ' onclick="switchPersonTab(\'' + t[0] + '\')">' + escHtml(t[1]) + '</button>';
      }).join('') +
    '</div>' +
    '<div id="person-tab-panes">' +
      PERSON_TABS.map(function(t) {
        return '<div role="tabpanel" data-ptab="' + t[0] + '"' + (t[0] === _personTab ? '' : ' style="display:none"') + '>' + paneHtml[t[0]] + '</div>';
      }).join('') +
    '</div>';
  _issueScrollTop(el);
  renderPersonStance(p);

  // 발언·분야 집계·법안·뉴스 병렬 로드
  var jobs = [
    _personSpeechQuery(p, 'meeting_date,agenda,topic,summary,position,source_url'),
    _personFieldQuery(p),
    _speechFieldsCfgQuery(),
  ];
  var jw = _personJobWord(p);
  var billsIdx = -1, newsIdx = -1;
  if (p.kind === '의원') {
    billsIdx = jobs.length;
    jobs.push(sb.from('assembly_bills').select('bill_no,bill_name,proposer,proc_result,propose_dt,link_url')
      .or('proposer.ilike.' + p.name + '의원*,proposer.eq.' + p.name)
      .order('propose_dt', { ascending: false }).limit(50));
  }
  if (jw) {
    newsIdx = jobs.length;
    var pat = '*' + p.name + ' ' + jw + '*';
    jobs.push(sb.from('news_feed').select('id,title,url,source,published_at')
      .or('title.ilike.' + pat + ',summary.ilike.' + pat)
      .order('published_at', { ascending: false }).limit(8));
  }
  var rs = await Promise.all(jobs.map(function(j) { return j.then(function(r) { return r; }, function(e) { return { error: e }; }); }));
  // 기다리는 사이 다른 인물을 열었으면 그 인물의 칸(같은 id)에 이 사람 자료를 그리지 않는다
  if (_peopleView !== 'detail' || selectedPersonId !== p.id) return;
  _personSpeeches = (rs[0] && rs[0].data) || [];
  if (rs[2] && rs[2].data) _speechFieldsCfg = _parseSpeechFieldsCfg(rs[2].data);
  renderPersonRoles(p, (rs[1] && rs[1].data) || []);   // 자격 이력은 발언(관련)·분야 집계(전체)가 와야 계산된다
  renderPersonFields(p, (rs[1] && rs[1].data) || []);
  renderPersonTopics(p);
  renderPersonMonthly(p);
  renderPersonSpeeches(p);
  var bills = billsIdx >= 0 ? ((rs[billsIdx] && rs[billsIdx].data) || []) : [];
  var news = newsIdx >= 0 ? ((rs[newsIdx] && rs[newsIdx].data) || []) : [];
  if (billsIdx >= 0) renderPersonBills(p, bills);
  if (newsIdx >= 0) renderPersonNews(p, news);
  // 탭 건수 — 「발언」은 발언 이력 제목과 같은 값(주제 필터 없이 센 내용 발언 수). 진행·단편 발언만 있으면 0건으로 숨긴다.
  var counts = {
    speeches: _personSpeeches.filter(function(s) { return !_isProceduralSpeech(s); }).length,
    bills: bills.length,
    news: news.length
  };
  Object.keys(counts).forEach(function(k) { _personTabCount(k, counts[k]); });
  renderPersonMore(counts.speeches);
  if (_personTab !== 'summary' && !counts[_personTab]) switchPersonTab('summary');
}

// 탭 단추에 건수를 넣고, 0건이면 숨긴다(라벨은 PERSON_TABS)
function _personTabCount(key, n) {
  var b = document.querySelector('#person-tabs [data-ptab-btn="' + key + '"]');
  var t = PERSON_TABS.filter(function(x) { return x[0] === key; })[0];
  if (!b || !t) return;
  b.innerHTML = escHtml(t[1]) + (n ? '<span>' + n + '</span>' : '');
  b.style.display = n ? '' : 'none';
}

// 「요약」 탭 맨 끝의 「원문 발언 보기 →」(2026-10-08 운영자 결정, 완화안 가) — 요약을 원문 발언과 맞춰 보는 길.
// #person-stance 밖의 따로 칸이다(사내판이 renderPersonStance를 감싸 그 칸 안에 덧붙인다). 내용 발언이 0건이면 단추 없음.
function renderPersonMore(n) {
  var box = document.getElementById('person-more');
  if (!box) return;
  box.innerHTML = n
    ? '<div style="margin-top:12px"><button class="btn" onclick="switchPersonTab(\'speeches\')" style="font-size:12px;padding:5px 14px">원문 발언 보기 →</button></div>'
    : '';
}

// 인물 상세 탭 전환 — switchIssueTab과 같은 방식: 다시 그리지 않고 표시만 바꾸고, 내려 읽다가 탭을 누르면
// 새 칸의 처음을 붙박이 탭 바 바로 아래로 되감는다(아직 탭 위쪽을 보고 있으면 그대로). 그래서 주제 필터·대수 토글 상태도 탭을 오가도 남는다.
// switchIssueTab은 사내 이식 목록에 이름으로 올라가 있어 묶지 않고 따로 둔다. 문자열 onclick으로만 불리므로
// 사내 port_console_js.py의 진입 목록에 이 이름이 있어야 사내 콘솔에서 눌린다.
function switchPersonTab(tab) {
  _personTab = tab;
  document.querySelectorAll('#person-tab-panes [data-ptab]').forEach(function(p) {
    p.style.display = p.getAttribute('data-ptab') === tab ? '' : 'none';
  });
  document.querySelectorAll('#person-tabs [data-ptab-btn]').forEach(function(b) {
    var on = b.getAttribute('data-ptab-btn') === tab;
    b.classList.toggle('active', on);
    b.setAttribute('aria-selected', on ? 'true' : 'false');
  });
  var bar = document.getElementById('person-tabs'), panes = document.getElementById('person-tab-panes');
  var sc = bar && bar.closest ? bar.closest('.content') : null;
  if (!bar || !panes || !sc) return;
  var gap = parseFloat(getComputedStyle(bar).marginBottom) || 0;
  var over = bar.getBoundingClientRect().bottom + gap - panes.getBoundingClientRect().top;
  if (over > 0) sc.scrollTop -= over;
}

function _personSec(title, hint) {
  // flex-wrap: 좁은 화면에서 긴 안내문이 제목을 두 줄로 찌그러뜨리지 않게 안내문이 다음 줄로 내려간다(2026-09-27)
  return '<div style="font-size:12.5px;font-weight:700;margin:14px 0 6px;display:flex;flex-wrap:wrap;align-items:baseline;gap:2px 8px">' + title +
    (hint ? '<span style="font-weight:400;font-size:11px;color:var(--text-tertiary)">' + hint + '</span>' : '') + '</div>';
}

function renderPersonStance(p) {
  var box = document.getElementById('person-stance');
  if (!box) return;
  // 발언 요약 생성·갱신은 **관리자만**(운영자 지시 2026-09-08, #135) — Sonnet 호출 + people 행 갱신이라 승인자 전체에 열지 않는다.
  // 제목 '입장 요약' → '발언 요약'(2026-09-27 운영자 결정, 5-16) — 사외판은 무엇을 말했는지까지만, 성향·태도 평가는 하지 않는다.
  // (사내판이 이 함수를 감싸 칸을 덧붙인다 — 함수 이름과 #person-stance 구조(제목줄 + 테두리 상자)를 바꾸면 사내에 알릴 것)
  var canGen = typeof isAdminUser === 'function' ? isAdminUser() : false;
  // 날짜는 현지(KST) 기준 — UTC 문자열 앞 10자를 자르면 새벽에 만든 요약이 전날로 찍힌다(#161 계열)
  var _sd = p.stance_updated_at ? new Date(p.stance_updated_at) : null;
  var _sdTxt = _sd && !isNaN(_sd) ? _sd.getFullYear() + '-' + ('0' + (_sd.getMonth() + 1)).slice(-2) + '-' + ('0' + _sd.getDate()).slice(-2) : '';
  box.innerHTML = _personSec('쟁점별 발언 요약', _sdTxt ? 'AI 생성 · ' + _sdTxt : 'AI 생성') +
    '<div style="border:1px solid var(--border);border-radius:10px;padding:12px 14px;background:var(--bg-secondary)">' +
    (p.stance_summary
      ? '<div class="md-body" style="font-size:12.5px">' + renderMd(_personStanceNormalize(p.stance_summary)) + '</div>'
      : '<div style="font-size:12px;color:var(--text-tertiary)">아직 생성되지 않았습니다.</div>') +
    '<div style="margin-top:8px;font-size:11px;color:var(--text-tertiary)">통신·전파·AI 관련 발언을 쟁점별로 정리한 것입니다. 상임위 질의는 비판조가 관행이므로 실제 취지는 원문 발언으로 확인하세요.' +
    (canGen ? ' <button class="btn" onclick="refreshPersonStance(' + p.id + ')" style="font-size:11px;padding:2px 10px;margin-left:6px">요약 ' + (p.stance_summary ? '갱신' : '생성') + '</button>' : ' (갱신은 관리자만 가능합니다)') +
    '</div></div>';
}

// 관련 발언 주제 묶음(2026-09-27 운영자 승인, 5-16 ②) — assembly_speeches.topic 칩(키워드, 쉼표 구분)을 넷으로 묶는다.
// 칩 조합 문자열('전파, 주파수, 5G')을 그대로 세던 옛 '주요 쟁점' 칩은 조합마다 갈라져 관심사가 안 보였다.
// 'SK텔레콤 언급' 칩은 묶음에 넣지 않는다(그 칩만 있는 발언은 '그 밖'). 방송 칩은 수집 키워드에 없다.
var PERSON_TOPIC_GROUPS = [
  ['AI·디지털', ['AI', '인공지능']],
  ['통신 서비스·요금', ['통신사업', '전기통신', '이동통신', '요금', '알뜰폰', '단말', '단말기유통', '번호이동', '통신품질']],
  ['보안·이용자 보호', ['정보통신망', '사이버', '스팸', '위치정보', '이용자보호', '통신이용자', '재난문자']],
  ['전파·주파수', ['전파', '주파수', '5G', '6G', '무선', '무선국', '기지국', '전자파', '위성통신', '스펙트럼', '기자재', '적합성평가', 'ITU', 'IMT', 'WRC']]
];
var _PERSON_GROUP_NAMES = PERSON_TOPIC_GROUPS.map(function(g) { return g[0]; }).concat(['그 밖']);

function _speechGroups(s) {
  var chips = String((s && s.topic) || '').split(',').map(function(c) { return c.trim(); }).filter(Boolean);
  var out = PERSON_TOPIC_GROUPS.filter(function(g) { return chips.some(function(c) { return g[1].indexOf(c) >= 0; }); })
    .map(function(g) { return g[0]; });
  return out.length ? out : ['그 밖'];
}

function personTopicFilter(i) {
  var t = _PERSON_GROUP_NAMES[i] || '';
  _personTopicFilter = (_personTopicFilter === t) ? '' : t;
  var p = (_peopleCache || []).find(function(x) { return x.id === selectedPersonId; });
  if (p) { renderPersonTopics(p); renderPersonSpeeches(p); }
}

// 월별 발언 흐름(2026-09-27) — 통신·전파·AI 관련 발언(진행 발언 제외)의 달별 건수. 첫 발언 달~마지막 발언 달.
// 사고·국감 시기에 몰렸는지, 꾸준했는지를 보려는 것. 대수 경계는 점선. 막대에 마우스를 올리면 건수.
function renderPersonMonthly(p) {
  var box = document.getElementById('person-monthly');
  if (!box) return;
  var list = _personSpeeches.filter(function(s) { return !_isProceduralSpeech(s) && s.meeting_date; });
  if (list.length < 2) { box.innerHTML = ''; return; }
  var cnt = {};
  list.forEach(function(s) { var k = _ym(s.meeting_date); cnt[k] = (cnt[k] || 0) + 1; });
  var keys = Object.keys(cnt).sort();
  var months = [], y = +keys[0].slice(0, 4), m = +keys[0].slice(5, 7);
  var endY = +keys[keys.length - 1].slice(0, 4), endM = +keys[keys.length - 1].slice(5, 7);
  while (y < endY || (y === endY && m <= endM)) {
    months.push(y + '-' + (m < 10 ? '0' : '') + m);
    if (++m > 12) { m = 1; y++; }
  }
  var max = Math.max.apply(null, keys.map(function(k) { return cnt[k]; }));
  var daeAt = {};
  _DAE_START.forEach(function(x) { daeAt[x[1].slice(0, 7)] = x[0]; });
  var cols = months.map(function(ym, i) {
    var n = cnt[ym] || 0;
    var h = n ? Math.max(6, Math.round(n / max * 100)) : 0;
    var mark = daeAt[ym] ? 'border-left:1px dashed var(--border-mid);' : '';
    return '<div title="' + ym + ' · ' + n + '건" style="flex:1 1 0;min-width:0;height:100%;display:flex;align-items:flex-end;' + mark + '">' +
      (n ? '<div style="width:100%;height:' + h + '%;background:var(--accent);border-radius:3px 3px 0 0;margin:0 0.5px"></div>' : '') + '</div>';
  }).join('');
  // 연도 눈금 — 1월(또는 첫 달)에만. 달이 많으면 2~3년마다.
  var step = months.length > 72 ? 2 : 1;
  var labels = months.map(function(ym, i) {
    var show = (i === 0 || ym.slice(5) === '01') && (+ym.slice(0, 4) % step === 0 || i === 0);
    return '<div style="flex:1 1 0;min-width:0;position:relative">' + (show
      ? '<span style="position:absolute;left:0;white-space:nowrap">' + ym.slice(0, 4) + (i === 0 && ym.slice(5) !== '01' ? '.' + ym.slice(5) : '') + '</span>' : '') + '</div>';
  }).join('');
  var dae = _DAE_START.filter(function(x) { return months.indexOf(x[1].slice(0, 7)) > 0; }).map(function(x) { return x[1].slice(0, 7) + ' ' + x[0] + ' 개원'; });
  box.innerHTML = _personSec('월별 발언 흐름', '통신·전파·AI 관련 발언 ' + list.length + '건 · 가장 많은 달 ' + max + '건' +
      (dae.length ? ' · 점선 = ' + escHtml(dae.join(', ')) : '') + (_personSpeeches.length >= 1000 ? ' · 최근 1000건 기준' : '')) +
    '<div style="border:1px solid var(--border);border-radius:10px;padding:10px 12px 6px;background:var(--bg-secondary)">' +
      '<div style="display:flex;height:64px;border-bottom:1px solid var(--border-mid)">' + cols + '</div>' +
      '<div style="display:flex;height:14px;font-size:9.5px;color:var(--text-tertiary);margin-top:2px">' + labels + '</div>' +
    '</div>';
}

// ── 과방위 발언 분야(#248, 2026-09-27) ───────────────────────────
// speech_field_stats(회의록 **모든** 발언 블록을 낱말 규칙으로 분야별로 센 표 — speech_fields.py, AI 0회)를 인물별로 합친다.
// 위 '관련 발언'(assembly_speeches — 통신·전파·AI 관련만 골라 담은 발언)과 모집단이 달라 이름부터 '회의록 발언 블록 기준'으로 가른다.
// 공개 여부는 app_config.speech_fields_public — 층화 검증 통과 전에는 관리자에게만 '검증 중'으로 보인다.
// 분야 순서·이름은 speech_fields.FIELDS 와 같고 색은 styles.css --sf-1..7(검증된 고정 순서 팔레트).
var SPEECH_FIELDS = ['통신·전파', 'AI·디지털', '보안·개인정보', '방송·미디어', '과학기술·R&D', '원자력·우주', '우정·기타'];
var SPEECH_FIELD_MIN = 30;        // 판정 블록이 이보다 적으면 막대 대신 '발언 적음'
var _speechFieldsCfg = null;      // {public, rules_version, checked_at, note}
var _personFieldRows = [];
var _personFieldDae = '';

function _parseSpeechFieldsCfg(rows) {
  try { return JSON.parse((rows[0] || {}).value || '{}'); } catch (e) { return {}; }
}
function _speechFieldsCfgQuery() {
  if (_speechFieldsCfg) return Promise.resolve({ data: null });
  return sb.from('app_config').select('value').eq('key', 'speech_fields_public').limit(1);
}
function _personFieldQuery(p) {
  var q = sb.from('speech_field_stats')
    .select('meeting_date,position,fields,n_blocks,n_noise,n_chair,n_proc,n_unclassified')
    .eq('speaker', p.speaker_match || p.speaker_key);
  if (p.speech_from) q = q.gte('meeting_date', p.speech_from);
  if (p.speech_to)   q = q.lte('meeting_date', p.speech_to);
  return q.order('meeting_date', { ascending: false }).limit(1000);
}
function _daeOf(d) { d = String(d || ''); return d >= '2024-05-30' ? '22대' : (d >= '2020-05-30' ? '21대' : '20대'); }

function personFieldDae(d) {
  _personFieldDae = (_personFieldDae === d) ? '' : d;
  var p = (_peopleCache || []).find(function(x) { return x.id === selectedPersonId; });
  if (p) renderPersonFields(p, _personFieldRows);
}

function renderPersonFields(p, rows) {
  var box = document.getElementById('person-fields');
  if (!box) return;
  _personFieldRows = rows || [];
  var cfg = _speechFieldsCfg || {};
  var admin = typeof isAdminUser === 'function' && isAdminUser();
  if (!_personFieldRows.length || (cfg.public !== true && !admin)) { box.innerHTML = ''; return; }
  var daes = [];
  _personFieldRows.forEach(function(r) { var d = _daeOf(r.meeting_date); if (daes.indexOf(d) < 0) daes.push(d); });
  daes.sort();
  if (_personFieldDae && daes.indexOf(_personFieldDae) < 0) _personFieldDae = '';
  var use = _personFieldRows.filter(function(r) { return !_personFieldDae || _daeOf(r.meeting_date) === _personFieldDae; });
  // 자격별로 가른다 — 위원·위원장 발언은 '위원으로 질의한 분야', 정부 측은 '정부·후보자로 답변한 분야'(받은 질의와 출석 회의로
  // 정해진다). 이름은 2026-09-27 운영자 지적으로 바꿈('발언 분야'·'답변 분야'로는 차이가 안 보였다). 민간 증인·참고인은 막대 없음(정본 §6).
  // 청문회·현안질의에서는 현직 공직자도 '증인'으로 기록된다 — 공직(정부·후보자) 직위 기록이 따로 있는 사람만 증인 행을 답변 막대에
  // 넣는다(2026-10-01 운영자 결정 2, 김태규 37%·조성은 51%가 빠져 있었다). 공직 기록은 대수 선택과 상관없이 전 발언에서 찾는다
  // (김홍일: 21대 후보자 발언 ↔ 22대는 전부 증인). 회사·대학·단체 직함 행(쿠팡㈜대표이사·대학교 교수)도 민간 출석자라 막대에 넣지 않는다.
  var official = _personFieldRows.concat(_personSpeeches || []).some(function(r) { return _isOfficialPos(r.position); });
  var groups = [['member', '위원으로 질의한 분야', []], ['gov', '정부·후보자로 답변한 분야', []]];
  var witnessIn = 0;
  use.forEach(function(r) {
    var pos = String(r.position || '').trim();
    if (_MEMBER_POS_SET.indexOf(pos) >= 0) groups[0][2].push(r);
    else if (_WITNESS_POS_RE.test(pos)) { if (official) { groups[1][2].push(r); witnessIn += r.n_blocks || 0; } }
    else if (!_isPrivatePos(pos)) groups[1][2].push(r);
  });
  var html = '';
  // 주 자격(의원 = 위원 발언, 정부·참고인 = 답변)은 적어도 그리고, **곁 자격**은 판정이 SPEECH_FIELD_MIN 이상일 때만 그린다 —
  // 몇 건 안 되는 곁 자격이 '발언 적음(0건)' 빈 칸으로 뜨던 것(2026-09-27 최민희 '답변 분야' 0건).
  var primary = p.kind === '의원' ? 'member' : 'gov';
  groups.forEach(function(g) {
    var rs = g[2];
    if (!rs.length) return;
    var sum = {}, judged = 0, chair = 0, proc = 0, unc = 0, noise = 0, from = '', to = '', meetings = {};
    rs.forEach(function(r) {
      Object.keys(r.fields || {}).forEach(function(f) { sum[f] = (sum[f] || 0) + Number(r.fields[f] || 0); });
      chair += r.n_chair || 0; proc += r.n_proc || 0; unc += r.n_unclassified || 0; noise += r.n_noise || 0;
      var d = String(r.meeting_date || '');
      if (d && (!from || d < from)) from = d;
      if (d && (!to || d > to)) to = d;
      meetings[d] = 1;
    });
    SPEECH_FIELDS.forEach(function(f) { judged += sum[f] || 0; });
    if (g[0] !== primary && judged < SPEECH_FIELD_MIN) return;
    var head = g[1];
    // 답변 쪽 묶음이 전부 국회 전문위원 직위면 제목을 바꾼다(2026-10-01 — 수석전문위원 4명의 막대가 '정부·후보자로 답변한 분야'였다)
    var staffOnly = g[0] === 'gov' && rs.every(function(r) { return _STAFF_POS_RE.test(String(r.position || '')); });
    if (staffOnly) head = '전문위원으로 검토보고한 분야';
    var hint = (g[0] === 'gov' ? (staffOnly ? '심사한 안건에 따라 정해진다 · ' : '받은 질의와 출석 회의에 따라 정해진다 · ') : '') +
      (g[0] === 'gov' && witnessIn ? '증인으로 출석한 발언 ' + witnessIn.toLocaleString() + '블록 포함 · ' : '') +
      '과방위 회의록 발언 블록 기준 · 낱말 규칙으로 센 근사치 · ' + escHtml(_ym(from)) + '~' + escHtml(_ym(to)) + ' · 회의 ' + Object.keys(meetings).length + '건' +
      (cfg.public === true ? '' : ' · <b style="color:#b45309">검증 중 — 관리자에게만 보임</b>');
    var out = chair + proc + unc;
    var outLine = '<div style="font-size:11px;color:var(--text-tertiary);margin-top:6px">판정 ' + Math.round(judged) + '건 · 비율 계산에서 뺀 발언 ' + out + '건' +
      ' (사회 ' + chair + ', 의사진행·공방 ' + proc + ', 미분류 ' + unc + ')' + (noise ? ' · 짧은 응답·호명 ' + noise + '건 제외' : '') + '</div>';
    var body;
    if (judged < SPEECH_FIELD_MIN) {
      body = '<div style="font-size:12px;color:var(--text-secondary)">발언 적음(' + Math.round(judged) + '건) — ' + SPEECH_FIELD_MIN + '건 미만은 비율을 그리지 않습니다.</div>';
    } else {
      var segs = SPEECH_FIELDS.map(function(f, i) {
        var v = sum[f] || 0;
        if (!v) return '';
        var pc = v / judged * 100;
        return '<div title="' + escHtml(f) + ' ' + pc.toFixed(1) + '% (' + Math.round(v) + '건)" style="flex:' + v.toFixed(2) + ' 1 0;min-width:2px;background:var(--sf-' + (i + 1) + ')"></div>';
      }).join('');
      var legend = SPEECH_FIELDS.map(function(f, i) {
        var v = sum[f] || 0;
        if (!v) return '';
        var pc = v / judged * 100;
        return '<span style="display:inline-flex;align-items:center;gap:4px;white-space:nowrap' + (pc < 5 ? ';color:var(--text-tertiary)' : '') + '">' +
          '<span style="width:10px;height:10px;border-radius:3px;background:var(--sf-' + (i + 1) + ')"></span>' + escHtml(f) + ' ' +
          (pc < 1 ? '<1' : Math.round(pc)) + '%</span>';
      }).join('');
      body = '<div style="display:flex;gap:2px;height:16px;border-radius:4px;overflow:hidden;background:var(--bg-secondary)">' + segs + '</div>' +
        '<div style="display:flex;flex-wrap:wrap;gap:4px 12px;margin-top:7px;font-size:11.5px;color:var(--text-secondary)">' + legend + '</div>';
    }
    html += _personSec(head, hint) +
      '<div style="border:1px solid var(--border);border-radius:10px;padding:11px 14px;background:var(--bg-secondary)">' + body + outLine + '</div>';
  });
  if (!html) { box.innerHTML = ''; return; }
  var toggle = daes.length > 1
    ? '<div style="display:flex;gap:6px;margin:10px 0 -6px">' + daes.map(function(d) {
        var on = _personFieldDae === d;
        return '<button class="btn" onclick="personFieldDae(\'' + d + '\')" style="font-size:11px;padding:2px 10px;' +
          (on ? 'background:var(--accent);color:#fff;border-color:var(--accent)' : '') + '">' + d + '</button>';
      }).join('') + '<span style="font-size:11px;color:var(--text-tertiary);align-self:center">' + (_personFieldDae ? '' : '전체 대수 합계') + '</span></div>'
    : '';
  box.innerHTML = toggle + html;
}

// 사회·진행 발언 판정 — 회의록에는 "잠깐만 기다려 주십시오, ○○○ 위원님" 같은 진행 발언이
// 섞여 있고, 원문을 저장하지 않는 테이블이라 재요약이 불가능하다(#99). 지우지 않고 접어서
// 내용 발언만 앞에 보인다. (운영자 지적 2026-09-01: "이걸로는 무슨 내용인지 알 수 없다")
var _PROC_RE = /(잠깐만|잠시만|기다려 주|수고하셨|정회|속개|의사진행|나와 계세요|나오세요|자리에 앉|말씀하십시오|다음은\s*\S+\s*위원님|이상입니다)/;
function _isProceduralSpeech(s) {
  var t = String((s && s.summary) || '').trim();
  if (!t) return true;
  if (t.length < 18) return true;              // 한 마디 조각 — 내용을 담기엔 너무 짧다
  return _PROC_RE.test(t) && t.length < 60;    // 진행 문구 + 짧음 (긴 발언은 본론이 이어진다)
}

// 관련 발언 주제 막대 — 묶음별 건수(한 발언이 여러 묶음에 들 수 있다). 누르면 아래 발언 이력을 그 묶음으로 거른다.
// 건수는 내용 발언 기준 — 진행 발언이 "SK텔레콤 언급 11"처럼 부풀리던 것을 막는다.
function renderPersonTopics(p) {
  var box = document.getElementById('person-topics');
  if (!box) return;
  var list = _personSpeeches.filter(function(s) { return !_isProceduralSpeech(s); });
  if (!list.length) { box.innerHTML = ''; return; }
  var cnt = {};
  list.forEach(function(s) { _speechGroups(s).forEach(function(g) { cnt[g] = (cnt[g] || 0) + 1; }); });
  var rows = _PERSON_GROUP_NAMES.map(function(g, i) {
    var n = cnt[g] || 0;
    if (!n) return '';
    var pc = n / list.length * 100, on = _personTopicFilter === g;
    return '<button onclick="personTopicFilter(' + i + ')" title="누르면 이 주제의 발언만" style="display:flex;align-items:center;gap:8px;width:100%;' +
        'padding:3px 6px;border:1px solid ' + (on ? 'var(--accent)' : 'transparent') + ';border-radius:6px;background:none;cursor:pointer;color:inherit;font:inherit;text-align:left">' +
      '<span style="flex:0 0 110px;font-size:11.5px;color:var(--text-secondary)">' + escHtml(g) + '</span>' +
      '<span style="flex:1;height:10px;background:var(--border-light);border-radius:4px;overflow:hidden">' +
        '<span style="display:block;height:100%;width:' + pc.toFixed(1) + '%;background:' + (g === '그 밖' ? 'var(--text-tertiary)' : 'var(--accent)') + ';border-radius:4px"></span></span>' +
      '<span style="flex:0 0 78px;font-size:11px;color:var(--text-secondary);text-align:right">' + n + '건 · ' + Math.round(pc) + '%</span>' +
    '</button>';
  }).join('');
  box.innerHTML = _personSec('관련 발언 주제', '통신·전파·AI 관련 발언 ' + list.length + '건 중 · 한 발언이 여러 주제에 들 수 있음 · 누르면 발언 필터') +
    '<div style="border:1px solid var(--border);border-radius:10px;padding:8px 8px;background:var(--bg-secondary);display:flex;flex-direction:column;gap:2px">' + rows + '</div>';
}

function renderPersonSpeeches(p) {
  var box = document.getElementById('person-speeches');
  if (!box) return;
  var list = _personSpeeches;
  if (_personTopicFilter) list = list.filter(function(s) { return _speechGroups(s).indexOf(_personTopicFilter) >= 0; });
  var proc = list.filter(_isProceduralSpeech);
  list = list.filter(function(s) { return !_isProceduralSpeech(s); });
  var CAP = 100;
  var shown = list.slice(0, CAP);
  function _spRow(s) {
      return '<div style="border:1px solid var(--border);border-radius:8px;padding:8px 12px;font-size:12px;background:var(--bg-secondary)">' +
        '<span style="color:var(--text-tertiary)">' + escHtml(s.meeting_date || '') + '</span>' +
        (s.topic ? ' · <span style="color:var(--accent)">' + escHtml(s.topic) + '</span>' : '') +
        (s.agenda ? ' · <span style="color:var(--text-tertiary)">' + escHtml(String(s.agenda).slice(0, 40)) + '</span>' : '') +
        '<div style="margin-top:3px;color:var(--text-primary)">' + escHtml(s.summary || '') +
        (s.source_url ? ' <a href="' + safeUrl(s.source_url) + '" target="_blank" rel="noopener" style="font-size:11px">원문</a>' : '') + '</div></div>';
  }
  // 자격이 둘 이상이면 구간 머리글로 갈라 놓는다(#166) — 정부 쪽 '답변'과 의원 '질의'가
  // 한 줄로 섞여 있으면 같은 성격의 발언으로 읽힌다. 자격이 하나면 종전처럼 평평한 목록.
  var roleSpans = _personRoleSpans(_personSpeeches);
  var multiRole = roleSpans.length > 1;
  function _spBlock(rows) {
    return '<div style="display:flex;flex-direction:column;gap:6px">' + rows.map(_spRow).join('') + '</div>';
  }
  var listHtml;
  if (!shown.length) {
    listHtml = '<div style="font-size:12px;color:var(--text-tertiary);padding:8px">내용 발언 기록이 없습니다.</div>';
  } else if (!multiRole) {
    listHtml = _spBlock(shown) +
      (list.length > CAP ? '<div style="font-size:11px;color:var(--text-tertiary);padding:4px">외 ' + (list.length - CAP) + '건 — 주제 막대로 좁혀 보세요</div>' : '');
  } else {
    // 최신 자격부터. shown은 이미 날짜 내림차순이라 구간도 역순으로 돈다.
    listHtml = roleSpans.slice().reverse().map(function(sp) {
      var rows = shown.filter(function(s) { return _personRoleLabel(s.position) === sp.label; });
      if (!rows.length) return '';
      return '<div style="margin:10px 0 6px;font-size:11.5px;color:var(--text-secondary);' +
        'border-top:1px solid var(--border);padding-top:8px">' +
        '<b style="color:var(--text-primary)">' + escHtml(sp.label) + '</b> · ' +
        escHtml(_ym(sp.from)) + '~' + escHtml(_ym(sp.to)) + ' · ' + rows.length + '건' +
        ' <span style="color:var(--text-tertiary)">— ' + _personRoleVerb(sp.label) + '</span>' +
        '</div>' + _spBlock(rows);
    }).join('') +
      (list.length > CAP ? '<div style="font-size:11px;color:var(--text-tertiary);padding:4px">외 ' + (list.length - CAP) + '건 — 주제 막대로 좁혀 보세요</div>' : '');
  }
  box.innerHTML = _personSec('발언 이력', list.length + '건' + (_personTopicFilter ? ' — ' + escHtml(_personTopicFilter) : '') + ' · 통신·전파·AI 관련 과방위 회의록 발췌') +
    listHtml +
    (proc.length ? '<details style="margin-top:8px"><summary style="cursor:pointer;font-size:11px;color:var(--text-tertiary)">' +
      '진행·단편 발언 ' + proc.length + '건 (사회·호명 등 내용 없음)</summary>' +
      '<div style="display:flex;flex-direction:column;gap:6px;margin-top:6px;opacity:0.75">' +
      proc.slice(0, 60).map(_spRow).join('') + '</div></details>' : '');
}

function renderPersonBills(p, bills) {
  var box = document.getElementById('person-bills');
  if (!box) return;
  if (!bills.length) { box.innerHTML = ''; return; }
  box.innerHTML = _personSec('대표발의 법안', bills.length + '건 · 통신·전파 관련 수집분') +
    '<div style="display:flex;flex-direction:column;gap:6px">' + bills.map(function(b) {
      var res = b.proc_result || '계류';
      var col = /가결|공포/.test(res) ? '#1f8a50' : (/폐기|철회|부결/.test(res) ? '#c0392b' : 'var(--text-secondary)');
      return '<div style="border:1px solid var(--border);border-radius:8px;padding:8px 12px;font-size:12px;background:var(--bg-secondary)">' +
        (b.link_url ? '<a href="' + safeUrl(b.link_url) + '" target="_blank" rel="noopener">' + escHtml(b.bill_name) + '</a>' : escHtml(b.bill_name)) +
        '<div style="margin-top:2px;font-size:11px;color:var(--text-tertiary)">' + escHtml(b.propose_dt || '') +
        ' · <span style="color:' + col + '">' + escHtml(res) + '</span></div></div>';
    }).join('') + '</div>';
}

function renderPersonNews(p, rows) {
  var box = document.getElementById('person-news');
  if (!box) return;
  if (!rows.length) { box.innerHTML = ''; return; }
  box.innerHTML = _personSec('뉴스 언급', '"' + escHtml(p.name + ' ' + _personJobWord(p)) + '" 정확 구문 일치만 · 최근 60일 + 잠금 기사') +
    '<div style="display:flex;flex-direction:column;gap:6px">' + rows.map(function(n) {
      return '<div style="border:1px solid var(--border);border-radius:8px;padding:8px 12px;font-size:12px;background:var(--bg-secondary)">' +
        '<span style="color:var(--text-tertiary)">' + escHtml(String(n.published_at || '').slice(0, 10)) + '</span> · ' +
        (n.url ? '<a href="' + safeUrl(n.url) + '" target="_blank" rel="noopener">' + escHtml(n.title) + '</a>' : escHtml(n.title)) +
        (n.source ? ' <span style="font-size:11px;color:var(--text-tertiary)">' + escHtml(n.source) + '</span>' : '') + '</div>';
    }).join('') + '</div>';
}

// 요약에 넣을 발언(최대 90건, 날짜 내림차순 유지). 자격이 둘 이상이면 자격마다 최근 발언을 먼저 확보하고(자격당
// 최대 15건, 자격이 많으면 90건을 나눠) 나머지를 최신순으로 채운다. 최근 90건만 자르면 옛 자격(김현 2021년 방통위
// 부위원장 19건, 강도현 증인·실장 시절) 발언이 하나도 안 들어가 머리글 아래를 채울 근거가 없었다(2026-09-27 실측).
function _personStanceRows(all, spans) {
  var CAP = 90;
  if (!spans || spans.length < 2) return all.slice(0, CAP);
  var per = Math.min(15, Math.floor(CAP / spans.length));
  var take = all.map(function() { return false; }), n = 0;
  spans.forEach(function(sp) {
    var k = 0;
    for (var i = 0; i < all.length && k < per; i++) {
      if (!take[i] && _personRoleLabel(all[i].position) === sp.label) { take[i] = true; k++; n++; }
    }
  });
  for (var j = 0; j < all.length && n < CAP; j++) if (!take[j]) { take[j] = true; n++; }
  return all.filter(function(_, i) { return take[i]; });
}

async function refreshPersonStance(id) {
  var p = (_peopleCache || []).find(function(x) { return String(x.id) === String(id); });
  if (!p || !sb) return;
  // 관리자 전용(#135). 화면 게이트는 안내용이고 실제 관문은 people UPDATE 정책(is_admin()).
  if (typeof isAdminUser !== 'function' || !isAdminUser()) { alert('인물 발언 요약 생성·갱신은 관리자만 할 수 있습니다.'); return; }
  var box = document.getElementById('person-stance');
  if (box) box.innerHTML = _personSec('쟁점별 발언 요약', '') +
    '<div style="font-size:12px;color:var(--text-secondary);padding:12px 14px;border:1px solid var(--border);border-radius:10px">' +
    '<span style="display:inline-block;width:13px;height:13px;border:2px solid var(--accent);border-top-color:transparent;border-radius:50%;animation:spin 0.8s linear infinite;vertical-align:-2px;margin-right:6px"></span>요약 생성 중...</div>';
  try {
    // position 까지 받아 자격 구간을 만든다. 요약 본문은 최근 90건만 쓰되(비용), 구간 계산은
    // 전체를 봐야 옛 자격(예: 2021년 방통위 부위원장)이 빠지지 않는다. 최다 발언자 414건(2026-09-30 소급 뒤).
    var r = await _personSpeechQuery(p, 'meeting_date,topic,summary,position');
    var all = r.data || [];
    // 자격이 둘 이상이면(정부·증인일 때 ↔ 국회위원일 때) 자격별로 갈라 쓰게 한다.
    // 머리글은 코드가 만들어 "그대로 쓰라"고 지시한다 — 모델에게 형식을 맡기면 갱신할 때마다
    // 구조가 흔들리고, 실제로 9/13 세션이 손으로 만든 자격 블록이 갱신 한 번에 사라질 상태였다. (#169-보론2)
    var spans = _personRoleSpans(all);
    // 자격이 둘 이상이면 줄마다 자격을 붙인다(#262-보론3, 2026-09-30) — 두 자격의 기간이 겹치는 사람(강도현: 증인 2024-06~2025-05 ↔
    // 제2차관 2024-08~2025-06)은 날짜만으로 어느 머리글 아래인지 가를 수 없어 모델이 짐작했다. 표시는 머리글과 같은 _personRoleLabel.
    var multi = spans.length > 1;
    var used = _personStanceRows(all, spans);
    var rows = used.map(function(s) { return (s.meeting_date || '') + (multi ? ' (' + _personRoleLabel(s.position) + ')' : '') + ' [' + (s.topic || '기타') + '] ' + (s.summary || ''); }).join('\n');
    var latestYm = all.length ? _ym(all[0].meeting_date) : '';
    var capRule = '';
    var heads = [];       // 코드가 만든 자격 머리글 — 저장 전 점검(_personStanceCheck)이 글자 그대로 있는지 본다
    if (spans.length > 1) {
      heads = spans.map(function(sp) {
        var a = _ym(sp.from), b = _ym(sp.to);
        var period = (a === b) ? a : (b === latestYm ? a + '~' : a + '~' + b);
        return { label: sp.label, line: '**[' + sp.label + ' · ' + period + ' · ' + sp.n + '건 — ' + _personRoleVerb(sp.label) + ']**' };
      });
      capRule = '\n\n이 사람은 과방위에 **자격이 둘 이상**으로 출석했다. 아래 머리글을 순서대로 ' +
        '**한 글자도 바꾸지 말고 그대로** 쓰고, 각 머리글 바로 아래에 그 자격의 발언만 근거로 ' +
        '불릿을 달아라. 발언 줄 앞 괄호 속 자격이 머리글의 자격과 같은 것만 그 머리글 아래에 쓴다(날짜로 짐작하지 마라). ' +
        '자격을 섞지 마라(정부 측 답변과 위원 질의는 성격이 다르다). ' +
        '발언이 2건 이하인 자격은 머리글만 두고 불릿 1개로 줄여도 된다.\n' +
        heads.map(function(h) { return h.line; }).join('\n');
    }
    // 지시문 개정(2026-09-27 운영자 결정, 5-16 ①): 'SKT/통신사 별도 불릿' 삭제 — 사외판은 발언 정리까지만(SKT 관점 분석은
    // 사내판 몫). 태도·성향 평가어(비판적·우호적 등)는 모든 주제에서 빼고 '무엇을 말했나'(질의·촉구·요구 등 발언 행위)만.
    var userMsg = '다음은 ' + p.name + ' (' + [p.party, p.position].filter(Boolean).join(' ') + ')의 과방위 발언 요약 목록이다.\n\n' + rows +
      '\n\n위 발언만을 근거로, 통신·전파·AI 정책 관점의 쟁점별 발언 요약을 작성하라.\n' +
      '- 쟁점 3~6개를 골라 "**쟁점명** — 무엇을 묻고 요구·지적·제안·답변했는지 2~3문장 (근거 발언 날짜)" 형식의 불릿으로.\n' +
      '- \'무엇을 말했나\'만 쓴다. 질의·촉구·요구·지적·제안·우려 표명·반대·찬성 같은 발언 행위는 써도 되지만, ' +
      '발언자의 태도·성향을 평가하는 말(비판적·우호적·긍정적·부정적·회의적·강경·옹호·신중론·소극적 등)은 쓰지 마라.\n' +
      '- 특정 회사(통신사 등)만 따로 모은 불릿이나 문단을 만들지 마라. 회사가 나오는 발언은 해당 쟁점 불릿 안에 사실로만 적는다.\n' +
      '- 발언에 없는 입장·의도를 추정하지 말고 단정을 피하라.' + capRule;
    var res = await claudeFetch({
      site: 'person_stance',
      method: 'POST',
      // max_tokens 1000 → 4000(2026-10-01 Fable 재검토): 한글 1자 ≈ 1토큰이라 1000이면 1,000자쯤에서 끊긴다 — 세션이 써 넣은 요약
      // 271명 중 111명이 1,200자를 넘는다(자격이 여럿인 사람은 5,000자대). 이 버튼으로 갱신하면 문장 중간에서 잘린 채 저장됐을 것.
      body: JSON.stringify({ model: 'claude-sonnet-5', max_tokens: 4000, thinking: { type: 'disabled' }, messages: [{ role: 'user', content: userMsg }] })
    });
    var data = await res.json();
    if (data.error) throw new Error(data.error.message || 'API 오류');
    var text = (data.content || []).map(function(c) { return c && c.text ? c.text : ''; }).join('').trim();
    if (!text) throw new Error('빈 응답');
    // 저장 전 점검(2026-10-01) — 세션이 재작성 때 손으로 돌리던 점검(길이 끊김·자격 머리글·근거 날짜·자격-날짜·금지어)을 버튼 경로에도 둔다.
    // 걸리면 저장하지 않고 옛 요약을 그대로 둔다(다시 누르면 된다).
    if (data.stop_reason === 'max_tokens') throw new Error('요약이 길이 상한에서 끊겨 저장하지 않았습니다 — 다시 눌러 보세요');
    var bad = _personStanceCheck(text, used, heads);
    if (bad) throw new Error('자동 점검에 걸려 저장하지 않았습니다(' + bad + ') — 다시 눌러 보세요');
    var now = new Date().toISOString();
    var u = await sb.from('people').update({ stance_summary: text, stance_updated_at: now, updated_at: now }).eq('id', p.id);
    if (u.error) throw u.error;
    p.stance_summary = text; p.stance_updated_at = now;
    renderPersonStance(p);
  } catch (e) {
    if (box) box.innerHTML = _personSec('쟁점별 발언 요약', '') +
      '<div style="font-size:12px;color:#c0392b;padding:10px">생성 실패: ' + escHtml((e && e.message) || e) + '</div>';
    setTimeout(function() { renderPersonStance(p); }, 6000);      // 점검 사유를 읽을 시간(종전 2.5초)
  }
}

// 요약 저장 전 점검 — 걸린 사유(문자열) 또는 ''. used = 모델에 준 발언 행, heads = 코드가 만든 자격 머리글 [{label, line}](자격 하나면 []).
// ① 자격 머리글이 글자 그대로·순서대로 있는가 ② 인용한 날짜(YYYY-MM-DD)가 준 발언 목록에 있는가 ③ 자격이 둘 이상이면 머리글
// 아래 날짜가 그 자격의 발언 날짜인가 ④ 지시문이 금지한 태도 평가어 ⑤ 회사만 모은 불릿 제목. 지시문을 고치면 ④의 낱말도 함께.
var _STANCE_BAN_RE = /비판적|우호적|긍정적|부정적|회의적|강경(?:한|하게|하다|했|론|파|책|\s*(?:대응|입장|기조|발언|태도|노선))|옹호|신중론|소극적/;   // '강경'은 평가 꼴만 — 사람 이름(강경숙·강경화)에 걸리지 않게
var _STANCE_COMPANY_BULLET_RE = /^\s*[-•*]\s*\*\*\s*(?:SK\s*텔레콤|SKT|KT|LG\s*유플러스|LGU\+|통신\s*3사|통신사)(?:\s*[·,\/]\s*(?:SK\s*텔레콤|SKT|KT|LG\s*유플러스|LGU\+))*\s*(?:관련|언급)?\s*(?:발언|질의)?\s*\*\*/m;
function _personStanceCheck(text, used, heads) {
  text = String(text || '');
  var dates = {}, byRole = {};
  (used || []).forEach(function(s) {
    var d = String(s.meeting_date || '').slice(0, 10), k = _personRoleLabel(s.position);
    if (!d) return;
    dates[d] = 1;
    (byRole[k] = byRole[k] || {})[d] = 1;
  });
  var cited = text.match(/20\d\d-\d\d-\d\d/g) || [];
  if (!cited.length) return '근거 날짜가 없음';
  for (var i = 0; i < cited.length; i++) if (!dates[cited[i]]) return '발언 목록에 없는 날짜 ' + cited[i];
  if (heads && heads.length) {
    var pos = -1, cuts = [];
    for (var h = 0; h < heads.length; h++) {
      var at = text.indexOf(heads[h].line, pos + 1);
      if (at < 0) return '자격 머리글이 빠졌거나 바뀜: ' + heads[h].label;
      cuts.push(at); pos = at;
    }
    for (var c = 0; c < heads.length; c++) {
      var part = text.slice(cuts[c] + heads[c].line.length, c + 1 < cuts.length ? cuts[c + 1] : text.length);
      var ds = part.match(/20\d\d-\d\d-\d\d/g) || [], ok = byRole[heads[c].label] || {};
      for (var k2 = 0; k2 < ds.length; k2++) if (!ok[ds[k2]]) return heads[c].label + ' 머리글 아래에 다른 자격의 발언 날짜 ' + ds[k2];
    }
  }
  var ban = text.match(_STANCE_BAN_RE);
  if (ban) return '태도 평가어 「' + ban[0] + '」';
  if (_STANCE_COMPANY_BULLET_RE.test(text)) return '회사만 모은 불릿';
  return '';
}

function escHtml(str) {
  if (!str) return '';
  return String(str).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
}

// 외부·DB 유래 URL을 href 속성에 넣기 전 정화 — http/https만 허용('javascript:' 등 스킴 차단) + HTML 이스케이프
function safeUrl(u) {
  var s = String(u == null ? '' : u).trim();
  return /^https?:\/\//i.test(s) ? escHtml(s) : '';
}

// ════════════════════════════════════════════
//  과방위 회의록 — document_chunks doc_category='회의록' (2026-08-02)
//  doc_name='과방위_회의록_{YYYY}.md', 섹션 '## YYMMDD 제N차 (안건)' 형식.
// ════════════════════════════════════════════
var _assemblyMinutesCache = null;

// 해외 규제동향 — 독립 메뉴 (news_feed category='해외', 2026-08-02 #54)
var _overseasCache = null;
async function loadOverseasNews(force) {
  var el = document.getElementById('overseas-list');
  if (!el || !sb) return;
  if (!_overseasCache || force) {
    el.innerHTML = '<div style="color:var(--text-secondary);padding:20px;text-align:center;font-size:12px">로딩 중...</div>';
    try {
      var resp = await sb.from('news_feed')
        .select('title, source, url, summary, published_at')
        .eq('category', '해외')
        .order('published_at', { ascending: false })
        .limit(100);
      if (resp.error) throw resp.error;
      _overseasCache = resp.data || [];
    } catch (e) {
      el.innerHTML = '<div style="color:#f66;padding:20px;text-align:center;font-size:12px">불러오기 실패: ' + escHtml((e && e.message) || String(e)) + '</div>';
      return;
    }
  }
  var rows = _overseasCache;
  if (rows.length === 0) {
    el.innerHTML = '<div style="color:var(--text-secondary);padding:20px;text-align:center;font-size:12px">수집된 해외 동향이 없습니다 (매일 05:30 수집)</div>';
    return;
  }
  var SRC_COLOR = { FCC: '#2563eb', Ofcom: '#7c3aed', BEREC: '#0891b2', '日총무성': '#dc2626', ITU: '#16a34a' };
  el.innerHTML = rows.map(function(n) {
    var c = SRC_COLOR[n.source] || 'var(--text-muted)';
    return '<div class="card" style="cursor:default;padding:12px 14px;margin-bottom:8px">' +
      '<div style="display:flex;align-items:center;gap:8px;margin-bottom:4px;flex-wrap:wrap">' +
        '<span style="font-size:10px;font-weight:700;color:' + c + ';border:1px solid ' + c + ';padding:0 6px;border-radius:4px;white-space:nowrap">' + escHtml(n.source || '') + '</span>' +
        '<span style="font-size:10px;color:var(--text-muted)">' + escHtml(String(n.published_at || '').slice(0, 10)) + '</span>' +
        (n.url ? '<a href="' + escHtml(n.url) + '" target="_blank" rel="noopener" style="margin-left:auto;font-size:10px;text-decoration:none">원문 <i class="ti ti-external-link"></i></a>' : '') +
      '</div>' +
      '<div style="font-size:12px;font-weight:600;color:var(--text-primary);line-height:1.5;margin-bottom:4px">' + escHtml(n.title || '') + '</div>' +
      (n.summary ? '<div style="font-size:11px;color:var(--text-secondary);line-height:1.6">' + escHtml(n.summary) + '</div>' : '') +
    '</div>';
  }).join('');
}

async function loadAssemblyMinutes(force) {
  var listEl = document.getElementById('assembly-minutes-list');
  if (!listEl || !sb) return;

  if (!_assemblyMinutesCache || force) {
    listEl.innerHTML = '<div style="color:var(--text-secondary);padding:12px;text-align:center;font-size:12px">불러오는 중...</div>';
    try {
      // 0) 목록 전용 RPC minutes_index() — 섹션 합치기·파싱을 서버에서 하고 제목·요약·원문 URL만 받는다(§4-3-2, #221).
      //    종전: 6,396청크·10.1MB JSON(압축 후 ≈3MB)·요청 7회 → 550행·0.2MB(압축 ≈40KB)·요청 1회(실측 2026-09-26).
      //    행은 [doc_name, ymd, title, summary, src_url] (문서명·섹션 순서). RPC가 없거나 실패하면
      //    (사내판 ported.js 심 포함) 아래 종전 경로로 폴백한다.
      //    ⚠️ 아래 폴백의 섹션 규칙('## YYMMDD 제목'·'요약:'·'(원문: URL)')을 바꾸면 DB 함수 minutes_index도 같이 고칠 것.
      var viaRpc = null;
      try {
        var mi = await sb.rpc('minutes_index');
        if (!mi.error && Array.isArray(mi.data) && mi.data.length) viaRpc = mi.data;
      } catch (e0) { /* 폴백 */ }
      if (viaRpc) {
        var mlist = viaRpc.map(function(r) {
          return {
            title: String(r[2] || '').trim(),
            date: '20' + r[1].slice(0, 2) + '-' + r[1].slice(2, 4) + '-' + r[1].slice(4, 6),
            doc_name: r[0],
            // 구버전 수집분의 '# 요약' 접두 중복 표시 방어 (#54) — 종전 경로와 같은 정리
            summary: r[3] ? String(r[3]).replace(/^[#\s]*(요약\s*[:：]?\s*)+/, '').trim() : '',
            src_url: r[4] || null
          };
        });
        mlist.sort(function(a, b) { return b.date.localeCompare(a.date); });
        _assemblyMinutesCache = mlist;
      }
      // 1) (폴백) 회의록 전체 청크를 문서별로 이어붙여 섹션 단위 파싱 (order+range 페이징 — 1,000행 컷 #53).
      // 헤더-청크만 읽으면 '요약:' 줄이 다음 청크에 걸릴 때 놓치므로 전체를 읽는다.
      var chunks = [];
      var pageStart = 0;
      while (!viaRpc) {
        var resp = await sb.from('document_chunks')
          .select('doc_name, chunk_index, content')
          .eq('doc_category', '회의록')
          .order('doc_name').order('chunk_index')
          .range(pageStart, pageStart + 999);
        if (resp.error) throw resp.error;
        chunks = chunks.concat(resp.data || []);
        if (!resp.data || resp.data.length < 1000) break;
        pageStart += 1000;
      }
      var docsMap = {};
      chunks.forEach(function(c) { (docsMap[c.doc_name] = docsMap[c.doc_name] || []).push(c); });
      var minutes = [];
      Object.keys(docsMap).forEach(function(dn) {
        var full = docsMap[dn]
          .sort(function(a, b) { return (a.chunk_index || 0) - (b.chunk_index || 0); })
          .map(function(c) { return c.content || ''; }).join('');
        full.split(/(?=^## \d{6} )/m).forEach(function(s) {
          var m = s.match(/^## (\d{6}) (.+)/);
          if (!m) return;
          var sm = s.slice(0, 900).match(/^요약:\s*(.+)$/m);
          // 구버전 수집분의 '# 요약' 접두 중복 표시 방어 (데이터는 소급 작업이 정리, #54)
          var smText = sm ? sm[1].replace(/^[#\s]*(요약\s*[:：]?\s*)+/, '').trim() : '';
          // '(원문: URL)' 꼬리 = assembly_speeches.source_url 조인 키 (회의록 상세의 발언 요약 조회용)
          var su = s.match(/\(원문:\s*(https?:[^\s)]+)\)/);
          minutes.push({
            title: m[2].trim(),
            date: '20' + m[1].slice(0, 2) + '-' + m[1].slice(2, 4) + '-' + m[1].slice(4, 6),
            doc_name: dn,
            summary: smText,
            src_url: su ? su[1] : null
          });
        });
      });
      minutes.sort(function(a, b) { return b.date.localeCompare(a.date); });
      if (!viaRpc) _assemblyMinutesCache = minutes;
    } catch (e) {
      listEl.innerHTML = '<div style="color:#f66;padding:12px;text-align:center;font-size:12px">회의록 불러오기 실패: ' + escHtml((e && e.message) || String(e)) + '</div>';
      return;
    }
  }

  var minutes = _assemblyMinutesCache;
  if (minutes.length === 0) {
    listEl.innerHTML = '<div style="color:var(--text-secondary);padding:12px;text-align:center;font-size:12px">수집된 회의록이 없습니다(수집기 가동 후 표시)</div>';
    return;
  }

  var html = '<div class="card" style="cursor:default;padding:0;overflow:hidden">';
  minutes.forEach(function(mt, i) {
    html += '<div style="' + (i ? 'border-top:1px solid var(--border);' : '') + 'padding:10px 14px;cursor:pointer" onclick="openAssemblyMinute(' + i + ')">' +
      '<div style="display:flex;gap:10px;align-items:baseline">' +
        '<span style="font-size:11px;color:var(--text-muted);white-space:nowrap">' + mt.date + '</span>' +
        '<span style="font-size:12px;color:var(--text-primary);line-height:1.4">' + escHtml(mt.title) + '</span>' +
      '</div>' +
      (mt.summary
        ? '<div style="font-size:11px;color:var(--text-secondary);line-height:1.5;margin:4px 0 0 76px">' +
            '<span style="font-size:10px;font-weight:700;color:var(--accent-purple);background:rgba(139,92,246,.1);padding:0 5px;border-radius:3px;margin-right:6px">요약</span>' +
            // 자사 언급 접미는 목록에서도 눈에 띄게 굵게 (운영자 지시 2026-09-03)
            escHtml(mt.summary).replace(/\(SK텔레콤 언급\)\s*$/, '<b style="color:var(--accent-purple);font-weight:800">(SK텔레콤 언급)</b>') +
          '</div>'
        : '') +
    '</div>';
  });
  html += '</div>';
  listEl.innerHTML = html;
}

function openAssemblyMinute(idx) {
  var mt = _assemblyMinutesCache && _assemblyMinutesCache[idx];
  if (!mt) return;
  openMinuteDetail(mt);
}

// 회의록 섹션 텍스트 → { summary, when, agendas[], overview[], rawQa } (2026-09-04 구조화 상세)
// 형식: '요약:' 한 줄(없을 수 있음) / '- 일시: …' / '- 안건:' 뒤 두 칸 들여쓴 줄들 /
//       '개요:' 뒤 빈 줄까지의 문단(구버전엔 없음) / '질의·응답:' 이후 발췌 원문
function _parseMinuteSection(text) {
  var lines = text.split('\n');
  var out = { summary: '', when: '', agendas: [], overview: [], rawQa: '' };
  var sm = text.match(/^요약:\s*(.+)$/m);
  if (sm) out.summary = sm[1].replace(/^[#\s]*(요약\s*[:：]?\s*)+/, '').trim();
  var wm = text.match(/^- 일시:\s*(.+)$/m);
  if (wm) out.when = wm[1].trim();
  var i;
  for (i = 0; i < lines.length; i++) {
    if (/^- 안건:\s*$/.test(lines[i])) {
      for (var j = i + 1; j < lines.length && /^  \S/.test(lines[j]); j++) out.agendas.push(lines[j].trim());
      break;
    }
  }
  for (i = 0; i < lines.length; i++) {
    if (/^개요:\s*$/.test(lines[i])) {
      for (var k = i + 1; k < lines.length && lines[k].trim() !== ''; k++) out.overview.push(lines[k].trim());
      break;
    }
  }
  // 구버전(2026-08-14 이전 등록, 2024·2025 문서 다수)은 '관련 발언:' 헤더 + '◾ 이름(직위): 본문' 한 줄 블록
  var qi = text.search(/^질의·응답:/m);
  if (qi < 0) qi = text.search(/^관련 발언:/m);
  out.rawQa = qi >= 0 ? text.slice(qi) : text;
  return out;
}

// SK텔레콤 언급 하이라이트 (2026-09-03 운영자 요구: 회의록에 SK텔레콤이 나오면 반드시 보이게).
// 별도 박스 대신 발췌 원문 흐름 안에서 회사명을 굵게 표시하고, 하단 칩 'SK텔레콤 N곳'으로 순환 이동한다.
// 발췌 원문은 크롤러가 회사 언급 블록을 무조건 보존하므로(신형 ▶/↳/▪, 구형 ◾) 결정적 — AI·DB 변경 없음.
var SKT_TERMS = ['SK텔레콤', 'SK 텔레콤', '에스케이텔레콤', 'SKT', 'sk텔레콤'];

// pressTextToHtml 결과(이스케이프된 HTML)에서 태그 밖 텍스트에만 용어를 <mark class="skt-mark" id="skt-mark-N">로 감싼다.
// 긴 용어부터 치환해 'SK텔레콤' 안의 'SKT' 중복 방지. 굵게만(배경·색 변경 없음) — 운영자 지정.
function _markSkt(html) {
  var terms = SKT_TERMS.slice().sort(function(a, b) { return b.length - a.length; });
  var re = new RegExp(terms.map(function(t) { return t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }).join('|'), 'g');
  var n = 0;
  return String(html || '').split(/(<[^>]*>)/).map(function(part, i) {
    if (i % 2 === 1) return part;   // 태그는 그대로
    return part.replace(re, function(t) {
      return '<mark class="skt-mark" id="skt-mark-' + (n++) + '" style="background:transparent;color:inherit;font-weight:700;padding:0">' + t + '</mark>';
    });
  }).join('');
}
function _countSktMarks(marked) {
  return (String(marked || '').match(/class="skt-mark"/g) || []).length;
}

// 발췌 원문 토글 (버튼 라벨 동기화). force: true=펼침, false=접힘, undefined=반전
function _minuteRawToggle(force) {
  var d = document.getElementById('minute-raw-qa');
  var btn = document.getElementById('minute-raw-toggle');
  if (!d) return;
  var on = (force === undefined) ? d.style.display === 'none' : !!force;
  d.style.display = on ? '' : 'none';
  if (btn) btn.innerHTML = on ? '<i class="ti ti-chevron-up"></i> 발췌 원문 닫기' : '<i class="ti ti-chevron-down"></i> 발췌 원문 보기';
}

// 'SK텔레콤 N곳' 칩·요약 접미 클릭: 발췌 원문을 펼치고 다음 mark로 순환 이동
function _sktJumpNext() {
  var d = document.getElementById('minute-raw-qa');
  if (!d) return;
  var marks = d.querySelectorAll('mark.skt-mark');
  if (!marks.length) return;
  if (d.style.display === 'none') _minuteRawToggle(true);
  var i = parseInt(d.getAttribute('data-skt-idx') || '-1', 10) + 1;
  if (i >= marks.length) i = 0;
  d.setAttribute('data-skt-idx', String(i));
  for (var k = 0; k < marks.length; k++) marks[k].style.outline = (k === i) ? '2px solid var(--accent-purple)' : '';
  marks[i].scrollIntoView({ block: 'center', behavior: 'smooth' });
  var cnt = document.getElementById('minute-skt-count');
  if (cnt) cnt.textContent = 'SK텔레콤 ' + (i + 1) + '/' + marks.length + '곳';
}

// 과방위 회의록 구조화 상세 — 보도자료 모달(#press-detail-modal) 재사용.
// 헤더 → 한 줄 요약 → 회의 개요 → 주요 발언 요약(assembly_speeches, 주제별) → 국회 원문 링크 + 발췌 원문 토글
async function openMinuteDetail(mt) {
  var modal  = document.getElementById('press-detail-modal');
  var titleEl = document.getElementById('press-detail-title');
  var dateEl  = document.getElementById('press-detail-date');
  var bodyEl  = document.getElementById('press-detail-body');
  if (!modal || !mt) return;

  titleEl.textContent = mt.title;
  dateEl.textContent  = mt.date;
  bodyEl.innerHTML = '<div style="text-align:center;padding:30px;color:#aaa">불러오는 중...</div>';
  modal.style.display = 'flex';

  try {
    var sec = await fetchPressSection(mt.title, mt.date, mt.doc_name);
    if (!sec || sec.text == null) {
      bodyEl.innerHTML = '<div style="color:#f66;padding:20px">내용을 찾을 수 없습니다.</div>';
      return;
    }
    var p = _parseMinuteSection(sec.text);
    if (!p.summary && mt.summary) p.summary = mt.summary;

    // 발언 요약 (source_url = '(원문: URL)' 꼬리). 회의당 60행 내외라 단일 조회.
    var srcUrl = sec.srcUrl || mt.src_url || null;
    var speeches = [];
    if (srcUrl) {
      var sr = await sb.from('assembly_speeches')
        .select('speaker, position, topic, summary, chunk_seq, source_url')
        .eq('source_url', srcUrl)
        .order('chunk_seq');
      if (!sr.error && sr.data) speeches = sr.data;
    }

    var SKT = 'SK텔레콤 언급';
    var chip = '<span style="display:inline-block;font-size:10px;color:var(--accent-purple);background:rgba(139,92,246,.1);padding:0 6px;border-radius:3px;margin-left:6px;vertical-align:middle">' + SKT + '</span>';
    var hStyle = 'font-size:13px;font-weight:700;color:var(--text-primary);margin:18px 0 8px;padding-bottom:4px;border-bottom:1px solid var(--border)';

    var html = '';

    // 메타: 일시 / 안건(앞 3건 + 외 N건, 전체는 title 툴팁)
    var meta = [];
    if (p.when) meta.push('<span><i class="ti ti-clock" style="margin-right:3px"></i>' + escHtml(p.when) + '</span>');
    if (p.agendas.length) {
      var shown = p.agendas.slice(0, 3).join(' · ');
      var rest = p.agendas.length - 3;
      meta.push('<span title="' + escHtml(p.agendas.join('\n')) + '"><i class="ti ti-list" style="margin-right:3px"></i>안건: ' + escHtml(shown) + (rest > 0 ? ' <span style="color:var(--text-muted)">외 ' + rest + '건</span>' : '') + '</span>');
    }
    if (meta.length) html += '<div style="display:flex;flex-wrap:wrap;gap:6px 16px;font-size:12px;color:var(--text-secondary);line-height:1.6;margin-bottom:10px">' + meta.join('') + '</div>';

    // 발췌 원문 HTML + SK텔레콤 용어 굵게(mark) — 요약 접미·하단 칩이 건수를 공유 (2026-09-03)
    var rawHtml = _markSkt(pressTextToHtml(p.rawQa));
    var sktCount = _countSktMarks(rawHtml);
    var sktChipStyle = 'display:inline-block;font-size:10px;font-weight:700;color:var(--accent-purple);background:rgba(139,92,246,.1);padding:0 6px;border-radius:3px;cursor:pointer;vertical-align:middle';

    // 한 줄 요약 (목록과 같은 보라 배지). 끝의 '(SK텔레콤 언급)' 접미는 mark가 있으면 클릭해 첫 언급으로 이동
    if (p.summary) {
      var sumBody = p.summary, sumSuffix = '';
      var sfx = sumBody.match(/\s*\(SK텔레콤 언급\)\s*$/);
      if (sfx) { sumBody = sumBody.slice(0, sfx.index).trim(); sumSuffix = '(SK텔레콤 언급)'; }
      html += '<div style="font-size:12px;color:var(--text-secondary);line-height:1.6;margin-bottom:6px">' +
        '<span style="font-size:10px;font-weight:700;color:var(--accent-purple);background:rgba(139,92,246,.1);padding:0 5px;border-radius:3px;margin-right:6px">요약</span>' +
        escHtml(sumBody) +
        (sumSuffix ? (sktCount
          ? ' <span onclick="_sktJumpNext()" title="발췌 원문의 SK텔레콤 언급으로 이동" style="' + sktChipStyle + '">' + sumSuffix + '</span>'
          : ' ' + escHtml(sumSuffix)) : '') +
        '</div>';
    }

    // 회의 개요 — '[주제]' 접두는 굵게
    if (p.overview.length) {
      html += '<div style="' + hStyle + '">회의 개요</div>';
      p.overview.forEach(function(line) {
        var tm = line.match(/^\[([^\]]+)\]\s*(.*)$/);
        html += '<p style="margin:0 0 8px;font-size:13px;line-height:1.7">' +
          (tm ? '<b style="color:var(--text-primary)">[' + escHtml(tm[1]) + ']</b> ' + escHtml(tm[2]) : escHtml(line)) + '</p>';
      });
    }

    // 주요 발언 — topic 첫 키워드(SK텔레콤 언급 제외)로 묶고 건수 내림차순
    if (speeches.length) {
      var groups = {};
      var order = [];
      speeches.forEach(function(r) {
        var kws = String(r.topic || '').split(',').map(function(t) { return t.trim(); }).filter(function(t) { return t && t !== SKT; });
        var g = kws[0] || '기타';
        if (!groups[g]) { groups[g] = []; order.push(g); }
        groups[g].push(r);
      });
      order.sort(function(a, b) { return groups[b].length - groups[a].length; });
      html += '<div style="' + hStyle + '">주요 발언 ' + speeches.length + '건</div>';
      order.forEach(function(g) {
        html += '<div style="font-size:11px;font-weight:700;color:var(--accent-purple);margin:10px 0 4px">' + escHtml(g) + ' <span style="color:var(--text-muted);font-weight:400">' + groups[g].length + '</span></div>';
        groups[g].forEach(function(r) {
          var skt = String(r.topic || '').indexOf(SKT) !== -1;
          html += '<div style="font-size:12px;line-height:1.6;margin:0 0 5px 8px">' +
            '<b style="color:var(--text-primary)">' + escHtml(r.speaker) + '</b>' +
            (r.position ? ' <span style="color:var(--text-muted);font-size:11px">' + escHtml(r.position) + '</span>' : '') +
            (r.summary ? ': ' + escHtml(r.summary) : '') +
            (skt ? chip : '') +
          '</div>';
        });
      });
    }

    // 하단: 국회 원문 + 발췌 원문(질의·응답) — 발언 요약이 없으면 발췌 원문을 바로 펼친다
    //       + 'SK텔레콤 N곳' 칩: 발췌 원문을 펼치고 mark 사이를 순환 이동
    html += '<div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-top:18px;padding-top:12px;border-top:1px solid var(--border)">' +
      (safeUrl(srcUrl) ? '<a href="' + safeUrl(srcUrl) + '" target="_blank" rel="noopener" class="btn" style="font-size:12px;text-decoration:none"><i class="ti ti-external-link"></i> 국회 원문 보기</a>' : '') +
      (speeches.length
        ? '<button type="button" id="minute-raw-toggle" class="btn" style="font-size:12px" onclick="_minuteRawToggle()"><i class="ti ti-chevron-down"></i> 발췌 원문 보기</button>'
        : '<span style="font-size:11px;color:var(--text-muted)">발언 요약이 아직 없어 발췌 원문을 표시합니다</span>') +
      (sktCount
        ? '<span id="minute-skt-count" onclick="_sktJumpNext()" title="클릭할 때마다 다음 SK텔레콤 언급으로 이동" style="' + sktChipStyle + ';font-size:11px;padding:2px 8px">SK텔레콤 ' + sktCount + '곳</span>'
        : '') +
    '</div>' +
    '<div id="minute-raw-qa" style="' + (speeches.length ? 'display:none;' : '') + 'margin-top:10px">' + rawHtml + '</div>';

    bodyEl.innerHTML = html;
  } catch(e) {
    bodyEl.innerHTML = '<div style="color:#f66;padding:20px">오류: ' + escHtml((e && e.message) || String(e)) + '</div>';
  }
}

// ── 발언자별 보기 (assembly_speeches, 2026-08-03) ──────────────
// 회의별 보기(document_chunks 회의록)와 별개 경로. 발언자 단위 구조화 조회.
var _speechesBySpeaker = null;   // { speaker: [rows...] }
var _speakerIndex = null;        // { speaker: { n, variants[] } } — speaker_index() RPC 경로일 때만(§4-3-2)
var _minutesView = 'meeting';

// 발언자 이름 정규화. String.prototype.normalize 가 없는 환경도 죽지 않게 감싼다.
function _nfc(s) {
  s = s || '';
  try { return s.normalize ? s.normalize('NFC') : s; } catch (e) { return s; }
}

// 국정감사 agenda 는 피감기관을 괄호 안에 전부 나열해 121자까지 간다(DB에 이미 절단 저장된 것도 있음).
// 목록에서는 앞 2개만 남기고 접는다. 닫는 괄호가 있어 개수를 셀 수 있을 때만 '외 N개 기관',
// 절단본(…로 끝나 셀 수 없음)은 '등'. 전문은 호출부에서 title 툴팁으로 붙인다.
function _shortAgenda(a) {
  a = String(a || '');
  if (a.length <= 48) return a;
  var i = a.indexOf('(');
  if (i < 0) return a.slice(0, 46) + '…';
  var prefix = a.slice(0, i).trim();
  var rest = a.slice(i + 1).trim();
  var closed = rest.slice(-1) === ')';
  var inner = closed ? rest.slice(0, -1) : rest.replace(/[…\.\s]+$/, '');
  var parts = inner.split(/[·ㆍ・,]/).map(function(s) { return s.trim(); })
                   .filter(function(s) { return s; });
  if (parts.length <= 2) return a.length <= 60 ? a : a.slice(0, 58) + '…';
  var tail = closed ? ' 외 ' + (parts.length - 2) + '개 기관' : ' 등';
  return prefix + ' (' + parts.slice(0, 2).join('·') + tail + ')';
}

// 보기 전환. 'search'는 탭이 아니라 **검색을 실행했을 때만 들어가는 상태**다(2026-09-13) —
// 검색창을 탭 밖 상단으로 올리면서 '원문 검색' 탭을 없앴다. 검색 중에는 두 탭 모두 꺼지고
// 탭 줄 옆에 「'…' 검색 결과 · ✕ 목록으로」 빵조각이 뜬다. ✕는 직전에 보던 탭으로 돌아간다.
var _minutesPrevView = 'meeting';

function switchMinutesView(view) {
  if (view === 'search' && _minutesView !== 'search') _minutesPrevView = _minutesView;
  _minutesView = view;
  var listEl = document.getElementById('assembly-minutes-list');
  var spkEl = document.getElementById('assembly-speakers');
  var schEl = document.getElementById('assembly-search');
  var tabM = document.getElementById('minutes-tab-by-meeting');
  var tabS = document.getElementById('minutes-tab-by-speaker');
  var crumb = document.getElementById('minutes-search-crumb');
  var on = 'cursor:pointer;font-size:12px;padding:5px 12px;border-radius:6px;border:1px solid var(--accent);background:var(--accent);color:#fff';
  var off = 'cursor:pointer;font-size:12px;padding:5px 12px;border-radius:6px;border:1px solid var(--border);background:var(--bg-card);color:var(--text-secondary)';
  if (listEl) listEl.style.display = view === 'meeting' ? '' : 'none';
  if (spkEl) spkEl.style.display = view === 'speaker' ? '' : 'none';
  if (schEl) schEl.style.display = view === 'search' ? '' : 'none';
  if (tabM) tabM.style.cssText = view === 'meeting' ? on : off;
  if (tabS) tabS.style.cssText = view === 'speaker' ? on : off;
  if (crumb && view !== 'search') crumb.style.display = 'none';
  if (view === 'speaker') loadSpeakers();
}

// 검색 결과 상태의 빵조각. 검색어를 보여 주고 ✕로 보던 목록에 돌아간다.
function showMinutesSearchCrumb(text) {
  var crumb = document.getElementById('minutes-search-crumb');
  if (!crumb) return;
  crumb.innerHTML = '“' + escHtml(text) + '” 검색 결과 · ' +
    '<a href="javascript:void(0)" onclick="exitMinutesSearch()" ' +
    'style="color:var(--accent);text-decoration:none">✕ 목록으로</a>';
  crumb.style.display = '';
}

function exitMinutesSearch() {
  var q = document.getElementById('asm-search-q');
  if (q) q.value = '';
  switchMinutesView(_minutesPrevView || 'meeting');
}

// ── 국회 발언 원문 검색 (2026-08-14 #98) ──────────────────────
// DB(assembly_speeches)는 22대·판정 통과분·요지만 담아 "2019년 김성수 의원 무선국" 같은 질의에
// 답하지 못한다. 이 탭은 국회회의록시스템을 **실시간**으로 조회한다(축적 데이터 무관).
// 국회 사이트는 CORS 헤더를 주지 않으므로 반드시 assembly-search Edge Function 을 경유한다.
// 검색·자연어 파싱 로직은 함수 쪽 _shared/assembly_search.ts 한 곳에만 둔다(텔레그램 assem 과 공유).
function _asmHighlight(snippet) {
  // 국회 검색이 붙여주는 <!HS>…<!HE> 강조 마커 → <mark>. 반드시 이스케이프 **뒤에** 치환한다.
  return escHtml(snippet || '')
    .split('&lt;!HS&gt;').join('<mark style="background:rgba(250,204,21,.28);color:inherit;padding:0 2px;border-radius:2px">')
    .split('&lt;!HE&gt;').join('</mark>');
}

async function searchAssemblySpeech() {
  var input = document.getElementById('asm-search-q');
  var out = document.getElementById('asm-search-result');
  if (!input || !out || !sb) return;
  var text = (input.value || '').trim();
  if (!text) { input.focus(); return; }   // 빈 검색은 보던 목록을 덮지 않는다
  switchMinutesView('search');            // 검색창이 탭 밖에 있으므로 실행 시점에 결과 화면으로 전환
  showMinutesSearchCrumb(text);
  out.innerHTML = '<div style="color:var(--text-secondary);padding:20px;text-align:center;font-size:12px">국회 회의록에서 찾는 중...</div>';
  var data;
  try {
    var resp = await sb.functions.invoke('assembly-search', { body: { text: text, limit: 10 } });
    if (resp.error) throw resp.error;
    data = resp.data || {};
    if (data.error) throw new Error(data.error);
  } catch (e) {
    out.innerHTML = '<div style="color:#f66;padding:16px;text-align:center;font-size:12px">검색 실패: ' +
      escHtml((e && e.message) || String(e)) + '</div>';
    return;
  }

  // 해석 결과를 먼저 보여준다 — 자연어 파싱이 빗나갔을 때 사용자가 바로 알아채고 고쳐 쓸 수 있게.
  var p = data.parsed || {};
  var chips = [];
  chips.push(p.speaker ? escHtml(p.speaker) + ' 의원' : '발언자 무관');
  if (p.query) chips.push('“' + escHtml(p.query) + '”');
  if (p.year) chips.push(escHtml(String(p.year)) + '년');
  // 대수는 **실제 검색 범위를 좁힌다**(회기 S_TH/E_TH). 칩에 안 그리면 먹혔는지 무시됐는지 알 수 없다.
  if (p.dae) chips.push(escHtml(String(p.dae)) + '대 국회');
  // 지원 범위(20대~) 밖 대수는 검색어에서 걷어내되 걷어냈다는 사실을 알린다 — 안 그러면
  // '제19대'가 검색어로 나가 무관한 192건이 잡히거나, 조용히 무시돼 19대 자료로 오해한다.
  if (p.daeOut) chips.push('⚠️ ' + escHtml(String(p.daeOut)) + '대는 범위 밖(20대~)');
  if (p.kinds && p.kinds.length) chips.push(escHtml(p.kinds.join('·')));
  // 재시도로 조건을 푼 결과는 '그럴듯한 대량 오답'일 수 있다 — 건수를 신뢰의 근거로 읽지 않게 알린다.
  if (data.retried) chips.push('↻ 조건을 풀어 다시 검색함');
  var head = '<div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap;margin-bottom:10px">' +
    chips.map(function(c) {
      return '<span style="font-size:11px;color:var(--text-secondary);background:var(--bg-secondary);border:0.5px solid var(--border-mid);padding:2px 8px;border-radius:999px">' + c + '</span>';
    }).join('') +
    '</div>';

  // ── 1단: 정리해 둔 발언(assembly_speeches 요지) — 두 단 검색(#132). 첫 페이지에만 붙어 온다.
  var stored = data.stored || null;
  var storedHtml = '';
  if (stored && stored.hits && stored.hits.length) {
    storedHtml =
      // 두 묶음이 왜 같이 오는지 — 결과를 읽기 전에 알아야 하므로 조건 칩 바로 아래 한 줄(운영자 문안, #132)
      '<div style="font-size:11px;color:var(--text-muted);line-height:1.6;margin:-4px 0 12px">' +
        '정리해 둔 발언(요지)과 국회 회의록 원문을 함께 보여드립니다. 요지는 말을 정리해 둔 것이라 다른 낱말로 한 발언도 잡고, ' +
        '원문은 실제 발언 그대로라 요지에서 빠진 말을 잡습니다.' +
      '</div>' +
      '<div style="margin-bottom:14px">' +
        '<div style="display:flex;align-items:center;gap:8px;margin-bottom:6px;flex-wrap:wrap">' +
          '<span style="font-size:12px;font-weight:700;color:var(--text-primary)">📚 정리해 둔 발언</span>' +
          '<span style="font-size:11px;color:var(--text-muted)">' + stored.total + '건 · 통신·전파 관련 요지, 발언자별 · 매일 17:00 갱신</span>' +
        '</div>' +
        '<div style="overflow-x:auto"><table style="width:100%;border-collapse:collapse;font-size:12px">' +
        stored.hits.map(function(s) {
          var who = escHtml((s.speaker || '') + (s.position ? ' ' + _asmShortPos(s.position) : ''));
          return '<tr style="border-top:0.5px solid var(--border)">' +
            '<td style="padding:5px 6px;white-space:nowrap;color:var(--text-muted);vertical-align:top">' + escHtml(s.date || '') + '</td>' +
            '<td style="padding:5px 6px;white-space:nowrap;font-weight:600;vertical-align:top">' + who + '</td>' +
            '<td style="padding:5px 6px;white-space:nowrap;color:var(--text-muted);vertical-align:top;max-width:160px;overflow:hidden;text-overflow:ellipsis" title="' + escHtml(s.topic || '') + '">' + escHtml(s.topic || '') + '</td>' +
            '<td style="padding:5px 6px;line-height:1.6;color:var(--text-secondary)">' + escHtml(s.summary || '') + '</td>' +
            '<td style="padding:5px 6px;white-space:nowrap;vertical-align:top">' +
              (s.url ? '<a href="' + escHtml(s.url) + '" target="_blank" rel="noopener" style="font-size:10px;text-decoration:none">원문 <i class="ti ti-external-link"></i></a>' : '') +
            '</td></tr>';
        }).join('') +
        '</table></div>' +
        (stored.total > stored.hits.length
          ? '<div style="font-size:11px;color:var(--text-muted);padding:6px">… 외 ' + (stored.total - stored.hits.length) + '건 — 연도·의원명을 붙여 좁혀 보세요.</div>'
          : '') +
      '</div>';
  }

  var hits = data.hits || [];
  var liveHead = '<div style="display:flex;align-items:center;gap:8px;margin-bottom:6px;flex-wrap:wrap">' +
    '<span style="font-size:12px;font-weight:700;color:var(--text-primary)">🏛️ 회의록 원문</span>' +
    '<span style="font-size:11px;color:var(--text-muted)">국회회의록시스템 실시간 · 전체 ' + (data.total || 0) + '건' +
    (hits.length && data.total > hits.length ? ' · 최근 ' + hits.length + '건 표시' : '') + '</span></div>';

  if (!hits.length) {
    out.innerHTML = head + storedHtml + liveHead +
      '<div style="color:var(--text-secondary);padding:16px;text-align:center;font-size:12px;line-height:1.7">' +
      (data.notice ? escHtml(data.notice) : '원문 검색 결과가 없습니다.') + '<br>' +
      '<span style="font-size:11px;color:var(--text-muted)">회의록에 나온 낱말 그대로여야 찾힙니다(예: 전파사용료, 무선국 검사). 연도·이름을 빼고 다시 시도해 보세요.</span></div>';
    return;
  }

  var KIND_COLOR = { '국정감사': '#dc2626', '상임위': '#2563eb' };
  out.innerHTML = head + storedHtml + liveHead + hits.map(function(h) {
    var c = KIND_COLOR[h.kind] || 'var(--text-muted)';
    var cmit = (h.committee || '').replace('과학기술정보방송통신위원회', '과방위').replace('미래창조과학방송통신위원회', '미방위');
    return '<div class="card" style="cursor:default;padding:12px 14px;margin-bottom:8px">' +
      '<div style="display:flex;align-items:center;gap:8px;margin-bottom:6px;flex-wrap:wrap">' +
        '<span style="font-size:10px;font-weight:700;color:' + c + ';border:1px solid ' + c + ';padding:0 6px;border-radius:4px;white-space:nowrap">' + escHtml(h.kind || '') + '</span>' +
        '<span style="font-size:11px;color:var(--text-muted)">' + escHtml(h.date || '') + '</span>' +
        '<span style="font-size:11px;color:var(--text-secondary)">' + escHtml(cmit) + '</span>' +
        '<span style="font-size:12px;font-weight:600;color:var(--text-primary)">' + escHtml(h.speaker || '') + '</span>' +
        (h.url ? '<a href="' + escHtml(h.url) + '" target="_blank" rel="noopener" style="margin-left:auto;font-size:10px;text-decoration:none;white-space:nowrap">회의록 원문 <i class="ti ti-external-link"></i></a>' : '') +
      '</div>' +
      // 문맥(발언 전문 + 앞뒤 블록)이 붙어 오면 스니펫(206자 절단본) 대신 그걸 보여준다.
      // 검색 스니펫만으로는 잘린 데다 발언자 필터 탓에 **정부측 답변이 통째로 빠진다**.
      (h.context && h.context.length
        ? '<div style="border-left:2px solid var(--border-mid);padding-left:10px;margin-top:2px">' +
            h.context.map(function(b) {
              var who = escHtml(b.name + (b.pos ? '(' + b.pos + ')' : ''));
              return '<div style="margin-bottom:8px">' +
                '<div style="font-size:11px;font-weight:' + (b.isTarget ? '700;color:var(--text-primary)' : '600;color:var(--text-muted)') + ';margin-bottom:2px">' +
                  (b.isTarget ? '▶ ' : '') + who + '</div>' +
                '<div style="font-size:12px;line-height:1.7;white-space:pre-wrap;color:' +
                  (b.isTarget ? 'var(--text-primary)' : 'var(--text-secondary)') + '">' + escHtml(b.text) + '</div>' +
              '</div>';
            }).join('') +
          '</div>'
        : '<div style="font-size:12px;color:var(--text-secondary);line-height:1.7">' + _asmHighlight(h.snippet) + '</div>') +
      (h.auditOrgs ? '<div style="font-size:10px;color:var(--text-muted);margin-top:6px">피감기관: ' + escHtml(h.auditOrgs.slice(0, 120)) + (h.auditOrgs.length > 120 ? '…' : '') + '</div>' : '') +
    '</div>';
  }).join('') +
  '<div style="font-size:10px;color:var(--text-muted);text-align:center;padding:6px">출처: ' +
    (storedHtml ? '정리해 둔 발언(assembly_speeches, 매일 17:00 갱신) + ' : '') +
    '국회회의록시스템 실시간 검색 · 과방위 상임위·국정감사(20대~현재)</div>';
}

/** 직위 축약(1단 표) — 공용 파일 shortPosition과 같은 규칙. */
function _asmShortPos(pos) {
  return (pos || '')
    .replace('과학기술정보통신부', '과기정통부').replace('방송통신위원회', '방통위')
    .replace('방송미디어통신위원회', '방미통위').replace('한국방송통신전파진흥원', 'KCA')
    .replace('중앙전파관리소', '전파관리소');
}

async function loadSpeakers(force) {
  var sel = document.getElementById('speaker-select');
  var out = document.getElementById('speaker-speeches');
  if (!sel || !sb) return;
  if (_speechesBySpeaker && !force) return;
  sel.innerHTML = '<option value="">불러오는 중...</option>';
  try {
    // 0) 드롭다운은 이름·건수만 있으면 된다 — speaker_index() RPC(§4-3-2, #221): 6,779행·3.4MB → 425행·7.8KB(압축 2.5KB).
    //    RPC는 원표기별 [speaker, 건수]만 주고, 이름 병합(NFC·trim)은 아래 종전 규칙 그대로 여기서 한다.
    //    발언 본문은 발언자를 고를 때 그 사람 것만 받는다(renderSpeakerSpeeches). RPC 실패 시 종전 전량 경로.
    //    people 테이블로 대신하지 않는다 — 248명이라 발언자 425명 중 182명이 빠진다(실측 2026-09-25).
    _speakerIndex = null;
    try {
      var si = await sb.rpc('speaker_index');
      if (!si.error && Array.isArray(si.data) && si.data.length) {
        _speakerIndex = {};
        si.data.forEach(function(r) {
          var k = _nfc(r[0]).trim();
          if (!k) return;
          var e = _speakerIndex[k] || (_speakerIndex[k] = { n: 0, variants: [] });
          e.n += Number(r[1]) || 0;
          e.variants.push(r[0]);   // 원표기 그대로 — 선택 시 .in('speaker', variants)로 조회
        });
      }
    } catch (e0) { _speakerIndex = null; }
    if (_speakerIndex) {
      _speechesBySpeaker = {};   // 이름별 발언은 선택 시 채운다
      // 발언자 목록은 이름 가나다순(2026-09-27 운영자 요청 — 425명에서 사람을 찾는 목록이라). 건수는 이름 옆 괄호에 그대로.
      var inames = Object.keys(_speakerIndex).sort(function(a, b) { return a.localeCompare(b, 'ko'); });
      sel.innerHTML = '<option value="">발언자 선택 (' + inames.length + '명)</option>' +
        inames.map(function(n) {
          return '<option value="' + escHtml(n) + '">' + escHtml(n) + ' (' + _speakerIndex[n].n + ')</option>';
        }).join('');
      if (out) out.innerHTML = '<div style="color:var(--text-secondary);padding:12px;text-align:center;font-size:12px">발언자를 선택하세요</div>';
      return;
    }
    // 1) (폴백) 전량 조회
    var rows = [];
    var pageStart = 0;
    while (true) {
      var resp = await sb.from('assembly_speeches')
        .select('speaker, position, party, meeting_date, agenda, topic, summary, source_url')
        .order('meeting_date', { ascending: false }).order('id')   // 같은 날 발언이 많다 — id로 유일 정렬(#233)
        .range(pageStart, pageStart + 999);
      if (resp.error) throw resp.error;
      rows = rows.concat(resp.data || []);
      if (!resp.data || resp.data.length < 1000) break;
      pageStart += 1000;
    }
    var map = {};
    rows.forEach(function(r) {
      // NFC 정규화 필수 — 회의록 원문의 한자 이름에 CJK 호환 한자가 섞여 있다.
      // 예: 金(U+F90A)成泰 vs 金(U+91D1)成泰 → 정규화 없이는 같은 사람이 드롭다운에 두 번 뜬다.
      // NFC로 호환 한자가 통합되므로 NFKC까지 갈 필요는 없다(실측 확인).
      var k = _nfc(r.speaker).trim();
      if (!k) return;
      (map[k] = map[k] || []).push(r);
    });
    _speechesBySpeaker = map;
    var names = Object.keys(map).sort(function(a, b) { return a.localeCompare(b, 'ko'); });   // 가나다순(위와 같음)
    if (names.length === 0) {
      sel.innerHTML = '<option value="">수집된 발언이 없습니다 (수집기 가동 후 표시)</option>';
      if (out) out.innerHTML = '<div style="color:var(--text-secondary);padding:12px;text-align:center;font-size:12px">수집된 발언이 없습니다</div>';
      return;
    }
    sel.innerHTML = '<option value="">발언자 선택 (' + names.length + '명)</option>' +
      names.map(function(n) {
        return '<option value="' + escHtml(n) + '">' + escHtml(n) + ' (' + map[n].length + ')</option>';
      }).join('');
    if (out) out.innerHTML = '<div style="color:var(--text-secondary);padding:12px;text-align:center;font-size:12px">발언자를 선택하세요</div>';
  } catch (e) {
    sel.innerHTML = '<option value="">불러오기 실패</option>';
    if (out) out.innerHTML = '<div style="color:#f66;padding:12px;text-align:center;font-size:12px">발언 불러오기 실패: ' + escHtml((e && e.message) || String(e)) + '</div>';
  }
}

async function renderSpeakerSpeeches(name) {
  var out = document.getElementById('speaker-speeches');
  if (!out) return;
  name = _nfc(name);   // 맵 키가 NFC라 조회 키도 맞춰야 한다
  // 색인(speaker_index) 경로: 이 사람 발언을 처음 고를 때만 받아 캐시한다(현재 최다 314행이나 소급 적재로
  // 1,000행을 넘을 수 있으니 order+range 페이징 — #53).
  if (name && _speakerIndex && _speakerIndex[name] && _speechesBySpeaker && !_speechesBySpeaker[name]) {
    out.innerHTML = '<div style="color:var(--text-secondary);padding:12px;text-align:center;font-size:12px">불러오는 중...</div>';
    var srows = [];
    for (var sp = 0; ; sp += 1000) {
      var fr = await sb.from('assembly_speeches')
        .select('speaker, position, party, meeting_date, agenda, topic, summary, source_url')
        .in('speaker', _speakerIndex[name].variants)
        .order('meeting_date', { ascending: false }).order('id')
        .range(sp, sp + 999);
      if (fr.error) {
        out.innerHTML = '<div style="color:#f66;padding:12px;text-align:center;font-size:12px">발언 불러오기 실패: ' + escHtml(fr.error.message || String(fr.error)) + '</div>';
        return;
      }
      srows = srows.concat(fr.data || []);
      if (!fr.data || fr.data.length < 1000) break;
    }
    _speechesBySpeaker[name] = srows;
    var selNow = document.getElementById('speaker-select');
    if (selNow && _nfc(selNow.value) !== name) return;   // 받는 사이 다른 사람을 골랐으면 그리지 않는다
  }
  if (!name || !_speechesBySpeaker || !_speechesBySpeaker[name]) {
    out.innerHTML = '<div style="color:var(--text-secondary);padding:12px;text-align:center;font-size:12px">발언자를 선택하세요</div>';
    return;
  }
  var rows = _speechesBySpeaker[name].slice().sort(function(a, b) {
    return String(b.meeting_date || '').localeCompare(String(a.meeting_date || ''));
  });
  var head = '<div style="font-size:12px;color:var(--text-secondary);margin-bottom:8px">' +
    '<b style="color:var(--text-primary)">' + escHtml(name) + '</b>' +
    (rows[0] && rows[0].position ? ' · ' + escHtml(rows[0].position) : '') +
    (rows[0] && rows[0].party ? ' · ' + escHtml(rows[0].party) : '') +
    ' · 발언 ' + rows.length + '건</div>';
  var html = head + '<div class="card" style="cursor:default;padding:0;overflow:hidden">';
  rows.forEach(function(r, i) {
    html += '<div style="' + (i ? 'border-top:1px solid var(--border);' : '') + 'padding:10px 14px">' +
      '<div style="display:flex;gap:10px;align-items:baseline;flex-wrap:wrap">' +
        '<span style="font-size:11px;color:var(--text-muted);white-space:nowrap">' + escHtml(String(r.meeting_date || '').slice(0, 10)) + '</span>' +
        (r.agenda ? '<span title="' + escHtml(r.agenda) + '" style="font-size:12px;color:var(--text-primary);line-height:1.4">' + escHtml(_shortAgenda(r.agenda)) + '</span>' : '') +
        (safeUrl(r.source_url) ? '<a href="' + safeUrl(r.source_url) + '" target="_blank" rel="noopener" style="margin-left:auto;font-size:10px;text-decoration:none;white-space:nowrap">원문 <i class="ti ti-external-link"></i></a>' : '') +
      '</div>' +
      (r.summary ? '<div style="font-size:11px;color:var(--text-secondary);line-height:1.6;margin-top:5px">' + escHtml(r.summary) + '</div>' : '') +
      (r.topic ? '<div style="margin-top:5px">' + r.topic.split(',').map(function(t) {
          t = t.trim(); if (!t) return '';
          return '<span style="display:inline-block;font-size:10px;color:var(--accent-purple);background:rgba(139,92,246,.1);padding:0 6px;border-radius:3px;margin:0 4px 2px 0">' + escHtml(t) + '</span>';
        }).join('') + '</div>' : '') +
    '</div>';
  });
  html += '</div>';
  out.innerHTML = html;
}

// ════════════════════════════════════════════
//  입법예고·법령 개정 타임라인
// ════════════════════════════════════════════

var lawTrackCache = null;
var lawTrackFilterMode = '입법예고중';

async function loadLawTrack(forceRefresh) {
  if (!sb) return;
  var listEl = document.getElementById('lawtrack-list');
  if (!listEl) return;

  if (!lawTrackCache || forceRefresh) {
    listEl.innerHTML = '<div style="color:var(--text-secondary);padding:20px;text-align:center;font-size:12px">불러오는 중...</div>';
    try {
      var resp = await sb
        .from('law_amendments')
        .select('*')
        .order('updated_at', { ascending: false })
        .limit(500);
      if (resp.error) throw resp.error;
      lawTrackCache = resp.data || [];
    } catch(e) {
      listEl.innerHTML = '<div style="color:#f66;padding:20px;text-align:center;font-size:12px">불러오기 실패: ' + e.message + '</div>';
      return;
    }
  }
  renderLawTrack(lawTrackCache);
}

function filterLawTrack(el, mode) {
  lawTrackFilterMode = mode;
  if (lawTrackCache) renderLawTrack(lawTrackCache);
}

function lawTrackTypeLabel(law_type) {
  var map = { lsAnc:'입법예고', bylaw:'시행령', rules:'시행규칙', admrul:'고시' };
  var colors = { lsAnc:'#f59e0b', bylaw:'#3b82f6', rules:'#8b5cf6', admrul:'#6b7280' };
  return { text: map[law_type] || law_type, color: colors[law_type] || '#6b7280' };
}

function fmtLawDate(dt) {
  // YYYYMMDD → YYYY.MM.DD
  if (!dt) return null;
  dt = String(dt).replace(/-/g, '');
  if (dt.length === 8) return dt.slice(0,4) + '.' + dt.slice(4,6) + '.' + dt.slice(6);
  return dt;
}

function lawTrackDetailUrl(r) {
  var id = r.law_id || '', m;
  if ((m = id.match(/^admrul_(\d+)$/))) return 'https://www.law.go.kr/admRulInfoP.do?admRulSeq=' + m[1];
  if ((m = id.match(/^(?:law|bylaw|rules)_(\d+)$/))) return 'https://www.law.go.kr/lsInfoP.do?lsiSeq=' + m[1];
  return r.link_url || '';
}

function renderLawTrack(items) {
  var listEl = document.getElementById('lawtrack-list');
  if (!listEl) return;

  var now = new Date();
  var weekAgo = new Date(now - 7 * 86400000);
  var todayStr = now.toISOString().slice(0,10).replace(/-/g,'');

  var recent90Str = new Date(now - 90 * 86400000).toISOString().slice(0,10).replace(/-/g,'');
  var year1Str    = new Date(now - 365 * 86400000).toISOString().slice(0,10).replace(/-/g,'');
  var _d = function(v) { return String(v || '').replace(/\D/g, ''); };

  // ── 추적 대상 정비: 현행 중복 제거 + 최근 1년 변동분만 표시 ──
  //   · 입법예고(lsAnc)는 개별 유지, 그 외는 같은 법령명에서 공포일 최신 1건만(연혁 중복 제거)
  //   · 표시 대상 = 입법예고 OR 시행예정(미래 시행일) OR 최근 1년 내 공포·개정
  //   ※ 오래전 공포된 현행법(상시 참조용)은 지식베이스 '국내 법령·고시'에서 조회
  var _latest = {};
  (items || []).forEach(function(r) {
    if (r.law_type === 'lsAnc') { _latest['lsAnc::' + (r.law_id || r.law_nm)] = r; return; }
    var k = r.law_nm || r.law_id;
    if (!_latest[k] || _d(r.public_dt) > _d(_latest[k].public_dt)) _latest[k] = r;
  });
  var tracked = Object.keys(_latest).map(function(k) { return _latest[k]; }).filter(function(r) {
    if (r.law_type === 'lsAnc') return true;
    if (_d(r.enf_dt) >= todayStr) return true;          // 시행 예정
    return _d(r.public_dt) >= year1Str;                 // 최근 1년 공포·개정
  });

  function ltFilter(r) {
    if (lawTrackFilterMode === '전체') return true;
    if (lawTrackFilterMode === '입법예고중') return r.law_type === 'lsAnc';
    if (lawTrackFilterMode === '시행예정') return r.enf_dt && r.enf_dt.replace(/\D/g,'') >= todayStr;
    if (lawTrackFilterMode === '신규개정') return _d(r.public_dt) >= recent90Str || (r.prev_public_dt && r.prev_public_dt !== r.public_dt);
    return true;
  }
  var filtered = tracked.filter(ltFilter).slice().sort(function(a, b) {
    // 공포일 최신순(desc), 같거나 없으면 시행일로 보조 정렬
    var pa = _d(a.public_dt), pb = _d(b.public_dt);
    if (pa !== pb) return pb.localeCompare(pa);
    return _d(b.enf_dt).localeCompare(_d(a.enf_dt));
  });

  // 통계 (정비된 추적 대상 기준)
  var ancCount  = tracked.filter(function(r) { return r.law_type === 'lsAnc'; }).length;
  var newCount  = tracked.filter(function(r) { return _d(r.public_dt) >= recent90Str || (r.prev_public_dt && r.prev_public_dt !== r.public_dt); }).length;
  var enfCount  = tracked.filter(function(r) { return r.enf_dt && r.enf_dt.replace(/\D/g,'') >= todayStr; }).length;
  var setV = function(id, v) { var e = document.getElementById(id); if (e) e.textContent = v; };
  setV('lt-total', tracked.length);
  setV('lt-anc',   ancCount);
  setV('lt-new',   newCount);
  setV('lt-enf',   enfCount);

  // 선택된 카드 강조 (필터 버튼 줄 제거 → 카드가 필터 겸용)
  document.querySelectorAll('#lawtrack-stats .stat-card').forEach(function(c) {
    var on = c.getAttribute('data-mode') === lawTrackFilterMode;
    c.style.outline = on ? '2px solid var(--accent)' : '';
    c.style.outlineOffset = on ? '-2px' : '';
  });

  if (filtered.length === 0) {
    listEl.innerHTML = '<div style="color:var(--text-secondary);padding:24px;text-align:center;font-size:12px">해당 항목이 없습니다</div>';
    return;
  }

  var html = '';
  filtered.forEach(function(r) {
    var tl   = lawTrackTypeLabel(r.law_type);
    var kws  = (r.matched_keywords || []).slice(0,3).join(', ');
    var isNew = _d(r.public_dt) >= recent90Str;
    var pubDt = fmtLawDate(r.public_dt);
    var enfDt = fmtLawDate(r.enf_dt);
    var prevDt = fmtLawDate(r.prev_public_dt);
    var isUpdated = prevDt && prevDt !== pubDt;
    var _lturl = lawTrackDetailUrl(r);
    var link = _lturl
      ? '<a href="' + escHtml(_lturl) + '" target="_blank" rel="noopener" style="color:var(--accent);font-size:11px;text-decoration:none"><i class="ti ti-external-link" style="font-size:10px"></i> 상세보기</a>'
      : '';

    // 타임라인 스텝 생성
    // 입법예고(lsAnc): [입법예고 시작] → [의견마감] → [공포·시행 미정]
    //   ※ lsAnc는 enf_dt에 '의견 수렴 마감일'이 저장됨(공포·시행일은 입법예고 시점 미정)
    // 시행령/규칙/고시: [공포] → [시행]
    var steps = [];
    if (r.law_type === 'lsAnc') {
      steps.push({ label:'입법예고',   date: pubDt, done: !!pubDt, icon:'📢' });
      steps.push({ label:'의견마감',   date: enfDt, done: !!(enfDt && enfDt.replace(/\./g,'') <= todayStr), icon:'⏰' });
      steps.push({ label:'공포·시행', date: null,  done: false, icon:'📋' });
    } else {
      steps.push({ label:'공포',  date: pubDt, done: !!pubDt, icon:'📋' });
      steps.push({ label:'시행',  date: enfDt, done: enfDt && enfDt.replace(/\./g,'') <= todayStr, icon:'✅' });
    }

    // 타임라인 HTML
    var tlHtml = '<div style="display:flex;align-items:flex-start;gap:0;margin:10px 0 4px">';
    steps.forEach(function(step, idx) {
      var doneColor = step.done ? 'var(--accent)' : '#d1d5db';
      var dotBg     = step.done ? 'var(--accent)' : 'var(--bg-secondary)';
      var textColor = step.done ? 'var(--text-primary)' : 'var(--text-muted)';
      var connector = idx < steps.length - 1
        ? '<div style="flex:1;height:2px;background:' + doneColor + ';margin-top:7px;min-width:24px"></div>'
        : '';
      tlHtml += '<div style="display:flex;flex-direction:column;align-items:center;min-width:64px">'
        + '<div style="width:14px;height:14px;border-radius:50%;background:' + dotBg + ';border:2px solid ' + doneColor + ';display:flex;align-items:center;justify-content:center;font-size:8px">'
        + (step.done ? '<span style="color:#fff;font-size:8px">✓</span>' : '') + '</div>'
        + '<div style="font-size:10px;font-weight:600;color:' + textColor + ';margin-top:3px;text-align:center">' + step.label + '</div>'
        + '<div style="font-size:9px;color:var(--text-muted);text-align:center;line-height:1.3">' + (step.date || '—') + '</div>'
        + '</div>'
        + connector;
    });
    tlHtml += '</div>';

    html += '<div class="card" style="margin-bottom:10px;padding:12px 14px">'
      // 헤더
      + '<div style="display:flex;align-items:flex-start;gap:8px;margin-bottom:2px">'
      + '<span style="flex:1;font-size:12px;font-weight:600;color:var(--text-primary);line-height:1.4">' + escHtml(r.law_nm) + '</span>'
      + (isNew ? '<span style="font-size:10px;background:#dcfce7;color:#16a34a;padding:1px 6px;border-radius:99px;flex-shrink:0">신규</span>' : '')
      + (isUpdated ? '<span style="font-size:10px;background:#fef3c7;color:#b45309;padding:1px 6px;border-radius:99px;flex-shrink:0">개정</span>' : '')
      + '</div>'
      // 메타
      + '<div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-bottom:2px">'
      + '<span style="font-size:10px;font-weight:600;color:' + tl.color + ';background:' + tl.color + '1a;padding:1px 7px;border-radius:99px">' + tl.text + '</span>'
      + (r.ann_type ? '<span style="font-size:10px;color:var(--text-muted)">' + escHtml(r.ann_type) + '</span>' : '')
      + (kws ? '<span style="font-size:10px;color:var(--text-muted)">키워드: ' + escHtml(kws) + '</span>' : '')
      + '</div>'
      // 개정이유 요약 (AI)
      + (r.summary ? '<div style="font-size:11px;color:var(--text-secondary);line-height:1.45;margin:2px 0 0">' + escHtml(r.summary) + '</div>' : '')
      // 타임라인
      + tlHtml
      // 개정 이력
      + (isUpdated ? '<div style="font-size:10px;color:#b45309;margin-top:2px">이전 공포: ' + prevDt + ' → ' + (pubDt || '—') + '</div>' : '')
      // 링크
      + (link ? '<div style="margin-top:6px">' + link + '</div>' : '')
      + '</div>';
  });

  html += '<div style="font-size:11px;color:var(--text-muted);margin-top:4px;text-align:right">'
    + filtered.length + '건 표시 (전체 ' + items.length + '건)</div>';

  listEl.innerHTML = html;
}

// ════════════════════════════════════════════
//  (제거됨 2026-09-09, #142) 보고서 초안 제안 — 사내 보고서를 외부 서버(Supabase)에 올려 학습하는 구조라
//  운영자 결정으로 기능·테이블(report_*)·스크립트를 삭제했다. 복원하지 않는다(사내 시스템 몫).
// ════════════════════════════════════════════

// ════════════════════════════════════════════
//  법령 관계도 (lawmap) — 주제↔법령 네트워크 그래프
//  데이터: law_graph_nodes / law_graph_edges (Supabase)
//  성장 경로: ①자문 자동 축적(<lawmap> 블록) ②탭 즉석 AI 생성 ③AI 보강 ④인용망 스크립트(build_law_citation_graph.py)
// ════════════════════════════════════════════
var LAWMAP_COLORS = { topic:'#5b7ff5', law:'#2ea060', decree:'#1f9e9e', rules:'#1f9e9e', notice:'#e08a3c', etc:'#d5486a' };
// 'AI로 보강' 버튼 숨김 (2026-09-06 운영자 결정, 배경역사 #125-보론6) — 71주제 전수 검증이 끝나 "빠진 법령 채우기"는 달성됐고,
//  보강 1회가 지어낸 문서명·범위 밖 법령·정의 조항을 붙인 실측(전파사용료). 발표 뒤 "제안 → 사람 승인 → 저장" 형태로 되살릴 때 false로.
//  enrichLawMapTopic() 자체는 남겨 둔다(콘솔 호출 가능).
var LAWMAP_ENRICH_HIDDEN = true;
var LAWMAP_TYPE_LABEL = { topic:'주제', law:'법률', decree:'시행령', rules:'규칙·세칙', notice:'고시·행정규칙', etc:'기타·국제' };

let _lawMapLoaded = false;
let _lawMapNodes = [];
let _lawMapEdges = [];
let _lawMapNet = null;        // vis.Network 인스턴스
let _lawMapFocusId = null;    // 현재 포커스 노드(주제) id — null이면 전체 인용망
let _lawMapShowNotice = false; // 전체 뷰에서 고시·행정규칙 표시 여부 (기본 접힘 — 노드 과반이 고시라 조망 불가)
let _lawMapHiddenCount = 0;    // 접힌 고시 수 (토글 라벨용)
let _visNetLoadPromise = null;

function lmEsc(s) { return String(s == null ? '' : s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;'); }
// vis-network 9는 문자열 title을 innerText로 넣어 HTML이 그대로 보인다(실측) — 꾸민 말풍선은 요소로 넘긴다. html은 lmEsc를 거친 조각만 (#151)
function lmTipEl(html) { var d = document.createElement('div'); d.innerHTML = html; return d; }

function guessLawNodeType(name) {
  if (/시행령$/.test(name)) return 'decree';
  if (/(시행규칙|규칙|세칙)$/.test(name)) return 'rules';
  if (/(고시|공고|훈령|예규|지침|기준)/.test(name)) return 'notice';
  if (/법$/.test(name)) return 'law';
  return 'etc';
}

// 업로드·Word 저장 전용 라이브러리 지연 로드 (§4-3-11) — 종전에는 index.html 이 첫 화면에서 동기 <script>로
// 받았다(압축 전 1.06MB, 압축 후 ≈242KB). 이 셋은 파일 업로드·DIFF 수동 분석·자문 Word 저장에서만 쓰인다.
// 아래 loadVisNetwork 와 같은 방식(프라미스 1개를 기억해 두 번 받지 않음, 실패하면 기억을 지워 재시도 가능).
var UPLOAD_LIBS = {
  pdfjs:   { src: 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js', ready: function() { return typeof pdfjsLib !== 'undefined'; },
             after: function() { pdfjsLib.GlobalWorkerOptions.workerSrc = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js'; } },
  jszip:   { src: 'https://cdnjs.cloudflare.com/ajax/libs/jszip/3.10.1/jszip.min.js', ready: function() { return typeof JSZip !== 'undefined'; } },
  mammoth: { src: 'https://cdn.jsdelivr.net/npm/mammoth@1.8.0/mammoth.browser.min.js', ready: function() { return typeof mammoth !== 'undefined'; } }
};
var _uploadLibPromises = {};
function loadScriptOnce(src) {
  return new Promise(function(resolve, reject) {
    var s = document.createElement('script');
    s.src = src;
    s.onload = function() { resolve(); };
    s.onerror = function() { s.remove(); reject(new Error('라이브러리 로드 실패: ' + src)); };
    document.head.appendChild(s);
  });
}
function loadUploadLib(name) {
  var lib = UPLOAD_LIBS[name];
  if (!lib) return Promise.reject(new Error('알 수 없는 라이브러리: ' + name));
  if (lib.ready()) return Promise.resolve();
  if (_uploadLibPromises[name]) return _uploadLibPromises[name];
  _uploadLibPromises[name] = loadScriptOnce(lib.src).then(function() {
    if (!lib.ready()) throw new Error(name + ' 로드 후에도 전역 객체가 없습니다');
    if (lib.after) lib.after();
  }).catch(function(e) { _uploadLibPromises[name] = null; throw e; });
  return _uploadLibPromises[name];
}

// vis-network 지연 로드 — lawmap 탭 첫 진입 시에만 CDN에서 1회 로드 (다른 탭 성능 무영향)
function loadVisNetwork() {
  if (window.vis && window.vis.Network) return Promise.resolve();
  if (_visNetLoadPromise) return _visNetLoadPromise;
  _visNetLoadPromise = new Promise(function(resolve, reject) {
    // 저장소에 동봉한 사본을 먼저 쓴다 (2026-09-15, #170-보론3). 종전에는 unpkg에서 받아왔는데,
    // 이 파일(약 670KB)이 다 와야 데이터 조회가 시작되는 직렬 구간이라 첫 방문자에게 그대로 대기가 됐다.
    // 외부 CDN은 우리가 못 고치는 변수(지연·차단·버전 삭제)이기도 하다 — 사내판은 아예 못 써서 이미 동봉해 쓴다.
    // 폴백으로 unpkg를 남긴다: `.gitlab-ci.yml` cp 목록에서 이 파일이 빠지면 GitLab Pages에서 404가 나는데,
    // 그때 관계도가 통째로 죽는 대신 느리게라도 뜨게 한다(대신 콘솔에 경고를 남겨 설정 누락을 드러낸다).
    var CDN = 'https://unpkg.com/vis-network@9.1.9/standalone/umd/vis-network.min.js';
    function add(src, onFail) {
      var s = document.createElement('script');
      s.src = src;
      s.onload = function() { resolve(); };
      s.onerror = onFail;
      document.head.appendChild(s);
    }
    add('vendor/vis-network-9.1.9.min.js', function() {
      console.warn('[관계도] 동봉본(vendor/vis-network-9.1.9.min.js) 로드 실패 — .gitlab-ci.yml cp 목록을 확인하세요. CDN으로 폴백합니다.');
      add(CDN, function() { _visNetLoadPromise = null; reject(new Error('vis-network 로드 실패 — 네트워크 상태를 확인하세요')); });
    });
  });
  return _visNetLoadPromise;
}

function setLawMapStatus(html) {
  var el = document.getElementById('lawmap-status');
  if (el) el.innerHTML = html || '';
}

// 고시 접기 토글 — 전체 뷰에서만 노출. 숨긴 사실을 화면에 드러내 '정보가 없다'는 오해를 막는다. (배경역사 #36)
function updateLawMapNoticeToggle(isFullView) {
  var btn = document.getElementById('lawmap-notice-toggle');
  if (!btn) return;
  if (!isFullView) { btn.style.display = 'none'; return; }
  btn.style.display = 'inline-flex';
  if (_lawMapShowNotice) {
    btn.innerHTML = '<i class="ti ti-eye-off"></i> 고시 접기';
    btn.title = '고시·행정규칙을 접어 주제·법령 뼈대만 봅니다';
  } else {
    btn.innerHTML = '<i class="ti ti-eye"></i> 고시 ' + _lawMapHiddenCount + '개 펼치기';
    btn.title = '전체 조망을 위해 고시·행정규칙을 접어 두었습니다. 주제·법령을 클릭하면 접힌 고시도 그대로 보입니다.';
  }
}

function toggleLawMapNotice() {
  _lawMapShowNotice = !_lawMapShowNotice;
  renderLawMapGraph(null);
}

async function loadLawMap(force) {
  var el = document.getElementById('lawmap-graph');
  if (!el || !sb) return;
  if (typeof refreshLawmapPendingBadge === 'function') refreshLawmapPendingBadge();   // 관리자: 검토 대기 N건 (#147)
  if (_lawMapLoaded && !force) { return; }
  if (_lawMapLoading) return _lawMapLoading;   // 진행 중이면 합류 — 겹쳐 부르면 미리 그린 그림을 '불러오는 중'으로 지운다(#255)
  var loadDone;
  _lawMapLoading = new Promise(function(res) { loadDone = res; });
  el.innerHTML = '<div style="color:var(--text-secondary);font-size:12px;padding:16px">불러오는 중...</div>';
  try {
    // 라이브러리와 데이터는 서로 독립이다 — **동시에 시작한다** (2026-09-15, #170-보론4).
    // 종전에는 `await loadVisNetwork()`가 앞에 있어, 라이브러리(689KB)가 다 와야 첫 조회가 나갔다.
    // 실사이트 실측(캐시 없는 첫 방문): 라이브러리 1.30→2.14초 → 그제야 조회 시작 → 데이터 완료 3.45초.
    // 겹쳐 받으면 둘 중 느린 쪽만 기다린다. 그릴 때만 둘 다 필요하므로 아래에서 함께 기다린다.
    var visReady = loadVisNetwork();
    // 서버측 max-rows(1000행) 제한 회피 — 페이지네이션 전체 조회.
    // **페이지를 병렬로 받는다 (2026-09-15, #170-보론3).** 종전에는 앞 페이지 응답을 기다려야 다음 요청이
    // 나가는 순차 루프라, 엣지 3,938행(4페이지)이 왕복 네 번 줄줄이 이어져 2.0초가 걸렸다(실측:
    // 1.16→1.42→1.73→2.03초). 노드 1,322행은 2페이지라 1.2초. 그리기는 0.03초, 자리 잡기 0.3초이므로
    // 첫 화면 대기의 거의 전부가 이 조회였다. 뉴스 목록(#108)에서 같은 문제를 같은 방식으로 이미 고쳤다.
    // count(head, 행 미전송)로 페이지 수를 먼저 정하고 전 페이지를 동시에 쏜다 — 가장 느린 한 번만 기다린다.
    // `order('id')` 필수: 정렬이 없으면 병렬 요청끼리 경계가 어긋나 행이 겹치거나 빠질 수 있다.
    // 총 건수는 **첫 페이지 응답에 얹어서** 받는다(`count:'exact'`) — count만 따로 묻는 왕복을 없앤다.
    // 실측(같은 조건 3회 평균): 순차 1,336ms · count 따로+전부 병렬 1,189ms · 첫 페이지에 count+나머지 병렬 1,093ms.
    var LM_PAGE = 1000, LM_MAX_PAGES = 30;   // 30,000행 안전 상한(현재 엣지 3,938 — 여유 7배)
    async function fetchAllRows(table, cols) {
      var first = await sb.from(table).select(cols, { count: 'exact' }).order('id').range(0, LM_PAGE - 1);
      if (first.error) throw first.error;
      var all = (first.data || []).slice();
      var total = first.count || all.length;
      var pages = Math.ceil(total / LM_PAGE);
      if (pages > LM_MAX_PAGES) {
        // 자르되 조용히 넘어가지 않는다 — 여기 걸리면 상한을 다시 봐야 한다
        console.warn('[관계도] ' + table + ' ' + total + '행이 안전상한(' + (LM_MAX_PAGES * LM_PAGE) + ')을 넘어 일부만 로드합니다');
        pages = LM_MAX_PAGES;
      }
      if (pages <= 1) return all;
      var reqs = [];
      for (var p = 1; p < pages; p++) {
        reqs.push(sb.from(table).select(cols).order('id').range(p * LM_PAGE, p * LM_PAGE + LM_PAGE - 1));
      }
      // Promise.all은 입력 순서를 보존하므로 그대로 이어붙이면 된다.
      // 한 페이지라도 실패하면 throw — 부분 그래프를 정상인 척 그리지 않는다.
      var pagesData = await Promise.all(reqs);
      pagesData.forEach(function(resp) {
        if (resp.error) throw resp.error;
        all = all.concat(resp.data || []);
      });
      return all;
    }
    // 한 번의 왕복으로 노드·엣지를 다 받는다 (2026-09-15, #170-보론6).
    // `lawmap_snapshot()`(RPC, STABLE·SECURITY INVOKER)이 {nodes, edges}를 한 JSON으로 돌려준다 —
    // PostgREST max-rows(1000) 때문에 나눠 받던 6회 왕복이 1회가 된다. 서버 실행 59ms / 1.2MB
    // (anon statement_timeout 3초 대비 여유 50배). RLS는 호출자 권한이라 그대로 적용된다.
    // **폴백을 지우지 말 것**: RPC가 없거나(구 DB) 실패하면 종전 페이지네이션으로 그대로 뜬다.
    async function fetchGraph() {
      try {
        var snap = await sb.rpc('lawmap_snapshot');
        if (!snap.error && snap.data && Array.isArray(snap.data.nodes) && Array.isArray(snap.data.edges)
            && snap.data.nodes.length) {
          return [snap.data.nodes, snap.data.edges];
        }
        console.warn('[관계도] lawmap_snapshot 응답이 비었거나 형식이 달라 페이지네이션으로 폴백합니다', snap.error || '');
      } catch (e) {
        console.warn('[관계도] lawmap_snapshot 호출 실패 — 페이지네이션으로 폴백합니다:', e && e.message ? e.message : e);
      }
      return Promise.all([
        fetchAllRows('law_graph_nodes', 'id,name,node_type,description,doc_name,source'),
        fetchAllRows('law_graph_edges', 'id,source_id,target_id,relation_type,description,source,weight')
      ]);
    }
    var dataReady = fetchGraph();
    // 전체 인용망 좌표 파일(#255, ≈25KB·압축 9KB)도 함께 받는다. 실패해도 관계도는 뜬다(null → 종전 물리 배치) —
    // 다만 조용히 넘기지 않고 경고를 남긴다(.gitlab-ci.yml cp 목록에서 빠지면 gitlab.io에서만 404, #125).
    var posReady = _lawMapPositions ? Promise.resolve(_lawMapPositions) : fetch(window.LAWMAP_POS_URL || 'lawmap_positions.json').then(function(resp) {   // 주소·캐시 번호는 index.html 머리

      if (!resp.ok) throw new Error('HTTP ' + resp.status);
      return resp.json();
    }).catch(function(e) {
      console.warn('[관계도] lawmap_positions.json을 읽지 못해 전체 인용망을 물리 배치로 그립니다:', e && e.message ? e.message : e);
      return null;
    });
    // 미리 그리기(#255): 라이브러리와 좌표 파일만 오면 DB 조회를 기다리지 않고 파일의 부분 그래프로 전체 인용망을 먼저 그린다.
    // 첫 진입(아직 전체 데이터 없음)·전체 인용망일 때만. 실패는 삼킨다 — 아래 본 경로가 종전대로 그리고 오류도 거기서 보인다.
    var dataDone = false;
    dataReady.then(function() { dataDone = true; }, function() {});
    Promise.all([visReady, posReady]).then(function(b) {
      if (_lawMapLoaded || dataDone || _lawMapFocusId || !b[1]) return;
      var pg = lawmapGraphFromFile(b[1].graph);
      if (!pg) return;
      _lawMapPositions = b[1];
      _lawMapPreview = pg;
      renderLawMapGraph(null);
    }).catch(function(e) { console.warn('[관계도] 미리 그리기 실패 — 전체 데이터로 그립니다:', e && e.message ? e.message : e); });
    // 셋을 한 Promise.all로 기다린다 — 따로 await 하면 먼저 실패한 쪽이 던질 때 남은 쪽이
    // '처리되지 않은 거부'로 새어 콘솔에 잡음이 남는다.
    var both = await Promise.all([visReady, dataReady, posReady]);
    _lawMapPositions = both[2] || null;
    var r = both[1];
    var pv = _lawMapPreview;   // 미리 그린 부분 그래프(없으면 null)
    _lawMapPreview = null;
    _lawMapNodes = r[0];
    _lawMapEdges = r[1];
    _lawMapLoaded = true;
    fillLawMapTopicSelect();
    updateLawmapCaption();
    if (_lawMapNodes.length === 0) {
      el.innerHTML = '<div style="color:var(--text-secondary);font-size:12px;padding:16px">아직 관계 데이터가 없습니다. 위 질문창에 주제를 입력해 AI로 생성하거나, AI 자문을 이용하면 자동으로 쌓입니다.</div>';
      return;
    }
    // 기존 포커스가 새 데이터에도 있으면 유지, 없으면 전체 뷰
    if (_lawMapFocusId && !_lawMapNodes.some(function(n) { return n.id === _lawMapFocusId; })) _lawMapFocusId = null;
    // 미리 그린 그림과 전체 데이터의 그림이 같으면 다시 그리지 않는다 — 그새 확대·이동한 화면을 흔들지 않게 (#255)
    if (pv && !_lawMapFocusId && _lawMapNet &&
        lawmapViewSig(lawmapFullView(_lawMapShowNotice, pv.nodes, pv.edges)) === lawmapViewSig(lawmapFullView(_lawMapShowNotice))) {
      if (/전체 연결을 불러오는 중/.test((document.getElementById('lawmap-status') || {}).textContent || '')) setLawMapStatus('');
    } else {
      if (pv) console.info('[관계도] 좌표 파일 이후 연결이 바뀌어 최신 데이터로 다시 그립니다 — 차이가 크면 lawMapExportPositions()로 파일을 다시 뽑을 때입니다');
      renderLawMapGraph(_lawMapFocusId);
    }
  } catch(e) {
    _lawMapPreview = null;
    el.innerHTML = '<div style="color:#dc2626;font-size:12px;padding:16px">관계도 로드 실패: ' + lmEsc(e && e.message ? e.message : e) + '</div>';
  } finally {
    _lawMapLoading = null;
    loadDone();
  }
}

// 관계도 머리말의 규모 숫자 (2026-09-15) — 노드·선 수는 화면에 그린 데이터를 그대로 센다.
// 화면의 노드·선과 숫자가 어긋나면 그 자리에서 틀린 것이 되기 때문이다.
// 다만 **선 하나는 조문 사이 인용 여러 건을 묶은 것**이라(선 굵기 = 그 건수), 선 수만 적으면
// "연결이 3,938건뿐인가"로 읽힌다(운영자 지적). 그래서 선이 담은 조문 단위 건수를 괄호로 함께 적는다:
//   citation 엣지의 weight 합(= 조문끼리 서로 인용한 횟수) + law_delegations(= 조문 단위 위임 쌍).
// law_delegations만 화면 데이터에 없어 count 조회 1회(head, 행 미전송)를 하고 캐시한다. 실패하면 괄호를 뺀다.
var _lawMapDelegCount = null;
async function updateLawmapCaption() {
  var el = document.getElementById('lawmap-caption-stats');
  if (!el) return;
  var topics = 0, docs = 0;
  (_lawMapNodes || []).forEach(function(n) { if (n.node_type === 'topic') topics++; else docs++; });
  var lines = (_lawMapEdges || []).length, cites = 0;
  (_lawMapEdges || []).forEach(function(e) { if (e.source === 'citation') cites += (Number(e.weight) || 1); });
  if (_lawMapDelegCount === null && sb) {
    try {
      var r = await sb.from('law_delegations').select('id', { count: 'exact', head: true });
      _lawMapDelegCount = (r && !r.error && typeof r.count === 'number') ? r.count : 0;
    } catch(e) { _lawMapDelegCount = 0; }
  }
  var articleLinks = cites + (_lawMapDelegCount || 0);
  var f = function(n) { return Number(n).toLocaleString('ko-KR'); };
  // 한 줄 머리말(2026-09-19): 조문 사이 인용·위임 건수는 범례·상세에 있으니 여기서는 뺀다
  el.textContent = '법령·고시 ' + f(docs) + '종 · 연결선 ' + f(lines) + '개'
    + ' · 주제 ' + f(topics) + '개';
}

function fillLawMapTopicSelect() {
  var sel = document.getElementById('lawmap-topic-select');
  if (!sel) return;
  var cur = sel.value;
  var topics = _lawMapNodes.filter(function(n) { return n.node_type === 'topic'; })
    .sort(function(a, b) { return a.name.localeCompare(b.name, 'ko'); });
  var html = '<option value="">전체 인용망</option>';
  topics.forEach(function(t) { html += '<option value="' + t.id + '">' + lmEsc(t.name) + '</option>'; });
  sel.innerHTML = html;
  if (cur && topics.some(function(t) { return t.id === cur; })) sel.value = cur;
}

// 중심 노드의 포커스 서브그래프.
//  · 주제(topic) 포커스: **직접 연결(근거 엣지)만** — 계열 확장 없음 (2026-08-07, #93).
//    종전에는 계열 1단을 확장해 직접 3개짜리 주제(주파수 재할당)가 52노드 헤어볼로 그려졌다
//    (전파법이 이웃에 들어오는 순간 그 아래 고시 49개가 통째로 딸려옴 — 실측 주제 평균 +50).
//    직접 이웃끼리의 계열 선(전파법—시행령)은 아래 엣지 필터가 keep 내부를 다 살리므로 그대로 보인다.
//  · 법령 노드 포커스: 직접 이웃 + 계열(하위법령) 1단 확장 유지 — 전파법 클릭 시 시행령·고시
//    계열을 보는 용도는 살아 있다. ※ 인용 이웃으로 2촌 확장하면 허브 법령을 거쳐 수백 노드로 폭발.
// ── 주제 화면의 법령↔법령 선은 "이 주제의 근거 조문 사이 연결"만 (#148, 2026-09-09) ──
//  종전엔 이웃 법령 사이의 **법령 전체** 인용·위임(전파법→시행령 제20조→제6조… 147건)을 그대로 그려,
//  전파사용료 화면에 전파사용료와 무관한 위임 선이 굵게 나왔다(운영자: "전체 관계를 가져오지 마").
//  조문 단위 보기(lawmap_articles.js lmaBuildModel)가 이미 "근거 조문 사이의 실제 인용·위임"을 계산하므로
//  그 모델을 법령 단위 화면에서도 쓴다: 법령↔법령 선 = 모델의 조문 연결을 법령 쌍으로 묶은 것(굵기 = 연결 수),
//  주제→법령 선 굵기 = 그 법령의 근거 조문 수. 재확인 횟수(weight)는 굵기에서 뺀다.
//  모델이 아직 없으면 주제→법령 선만 먼저 그리고, 대조가 끝나면 다시 그린다(같은 세션 캐시 _lmaCache 공유).
var _lawmapScopedBuilding = {};
function lawmapTopicScopedEdges(topicId, allEdges) {
  var topicEdges = allEdges.filter(function(e) { return e.source_id === topicId || e.target_id === topicId; });
  var model = (typeof _lmaCache !== 'undefined') ? _lmaCache[topicId] : null;
  if (!model) {
    lawmapEnsureTopicModel(topicId);
    return topicEdges.map(function(e) { return Object.assign({}, e, { _w: 1 }); });
  }
  var byLaw = {};
  (model.laws || []).forEach(function(L) { byLaw[L.node.id] = L; });
  var topicNode = _lawMapNodes.find(function(x) { return x.id === topicId; });
  var out = topicEdges.map(function(e) {
    var otherId = e.source_id === topicId ? e.target_id : e.source_id;
    var L = byLaw[otherId];
    var n = L ? Math.max(1, (L.primaries || []).length) : 1;
    var other = _lawMapNodes.find(function(x) { return x.id === otherId; });
    var head = '<b>' + lmEsc(topicNode ? topicNode.name : '주제') + ' → ' + lmEsc(other ? lmaShortLawName(other.name) : '') + '</b> · 근거 조문 ' + n + '개';
    return Object.assign({}, e, { _w: n, _title: head + '<br>' + lmEsc((e.relation_type || '') + (e.description ? ' — ' + e.description : '')) });
  });
  var agg = {};
  (model.edges || []).forEach(function(me) {
    if (!me.from || !me.to || me.kind === 'annex' || me.from.L === me.to.L) return;
    var k = me.from.L.node.id + '>' + me.to.L.node.id;
    if (!agg[k]) agg[k] = { from: me.from.L, to: me.to.L, pairs: [] };
    // lmaAnyLabel: '전문'(조문 체계 없는 고시)·별표는 그대로, 조문은 '제N조' — lmaKeyLabel만 쓰면 '제전문'이 된다(실측)
    var lab = lmaAnyLabel(me.from.key) + (me.para || '') + ' → ' + lmaAnyLabel(me.to.key) + (me.kind === 'deleg' ? '(위임)' : '');
    if (agg[k].pairs.some(function(p) { return p.lab === lab; })) return;
    // 연결 내용(#151): 인용 문장(snippet)은 cite에만 있고 위임(deleg)은 조문 화면과 같은 문구로
    var what = me.snippet ? String(me.snippet)
      : (me.kind === 'deleg' ? (me.viaDesc ? '위임 관계 — 주제 엣지 설명에 적힌 위임 근거(본문에는 조문 인용 없음)' : '위임 관계(본문 인용 없음)') : '');
    agg[k].pairs.push({ lab: lab, what: what, quote: !!me.snippet });
  });
  // 각 법령의 이 주제에서의 역할(law_graph_edges.description) — 끝의 "(제N조…)" 괄호는 조문 줄에 이미 있으므로 뗀다
  function roleOf(L) { return String((L.edge && L.edge.description) || '').replace(/\s*\([^()]*(제\d+조|조\b|위임|인용)[^()]*\)\s*$/, '').trim(); }
  function clip(s, n) { s = String(s || ''); return s.length > n ? s.slice(0, n) + '…' : s; }
  var SHOW_MAX = 4;
  Object.keys(agg).forEach(function(k) {
    var a = agg[k];
    var fromName = lmaShortLawName(a.from.node.name), toName = lmaShortLawName(a.to.node.name);
    // 같은 문장이 여러 조문을 인용하면(방발법 25조① → 전파법 7조·11조) 한 줄로 합친다
    var groups = [];
    a.pairs.forEach(function(p) {
      var g = p.quote && groups.find(function(x) { return x.what === p.what && x.quote; });
      if (g) g.labs.push(p.lab); else groups.push({ labs: [p.lab], what: p.what, quote: p.quote });
    });
    var shown = groups.slice(0, SHOW_MAX), rest = groups.slice(SHOW_MAX);
    var lines = shown.map(function(g) {
      return '• ' + lmEsc(g.labs.join(' · ')) + (g.what ? ' — ' + (g.quote ? '“' + lmEsc(clip(g.what, 140)) + '”' : lmEsc(g.what)) : '');
    });
    if (rest.length) lines.push('<span style="color:#888">외 ' + rest.reduce(function(s, g) { return s + g.labs.length; }, 0) + '건: ' + lmEsc(rest.map(function(g) { return g.labs.join(' · '); }).join(' · ')) + '</span>');
    var roles = [];
    var rf = roleOf(a.from), rt = roleOf(a.to);
    if (rf) roles.push(lmEsc(fromName) + ': ' + lmEsc(rf));
    if (rt) roles.push(lmEsc(toName) + ': ' + lmEsc(rt));
    var title = '<b>' + lmEsc(fromName) + ' → ' + lmEsc(toName) + '</b> · 이 주제의 근거 조문 사이 연결 ' + a.pairs.length + '건<br>' + lines.join('<br>') +
      (roles.length ? '<br><span style="color:#888">' + roles.join('<br>') + '</span>' : '');
    // 노드 카드 연결 목록용(lmEsc를 거쳐 표시되므로 날 문자열)
    var desc = groups.map(function(g) { return g.labs.join(' · ') + (g.what ? (g.quote ? ': “' + clip(g.what, 80) + '”' : ': ' + g.what) : ''); }).join(' / ');
    out.push({
      id: 'scoped:' + k, source_id: a.from.node.id, target_id: a.to.node.id,
      relation_type: '조문 인용', description: desc, source: 'scoped',
      weight: a.pairs.length, _w: a.pairs.length, _title: title
    });
  });
  return out;
}
function lawmapEnsureTopicModel(topicId) {
  if (typeof lmaBuildModel !== 'function' || typeof _lmaCache === 'undefined') return;
  if (_lmaCache[topicId] || _lawmapScopedBuilding[topicId]) return;
  _lawmapScopedBuilding[topicId] = true;
  setLawMapStatus('근거 조문 사이의 연결을 원문과 대조하는 중… (주제→법령 선만 먼저 표시)');
  lmaBuildModel(topicId).then(function(m) {
    _lmaCache[topicId] = m; delete _lawmapScopedBuilding[topicId];
    if (_lawMapFocusId === topicId && !(typeof lmaShouldHandle === 'function' && lmaShouldHandle(topicId))) renderLawMapGraph(topicId);
  }).catch(function(e) {
    delete _lawmapScopedBuilding[topicId];
    console.warn('주제 조문 대조 실패 — 주제→법령 선만 표시:', e);
    setLawMapStatus('법령 사이 조문 연결을 만들지 못해 주제→법령 선만 표시합니다 (' + lmEsc(e && e.message ? e.message : e) + ')');
  });
}

function lawmapNeighborhood(centerId) {
  var keep = new Set([centerId]);
  var centerNode = _lawMapNodes.find(function(n) { return n.id === centerId; });
  var isTopic = !!(centerNode && centerNode.node_type === 'topic');
  var direct = _lawMapEdges.filter(function(e) { return e.source_id === centerId || e.target_id === centerId; });
  // 허브 노드(피인용 수백 건) 포커스 시 강한 엣지 상위 80개만
  if (direct.length > 80) {
    direct = direct.slice().sort(function(a, b) { return (b.weight || 1) - (a.weight || 1); }).slice(0, 80);
  }
  direct.forEach(function(e) { keep.add(e.source_id); keep.add(e.target_id); });
  if (!isTopic) _lawMapEdges.forEach(function(e) {
    if (e.relation_type !== '하위법령') return;
    if (keep.has(e.source_id)) keep.add(e.target_id);
    else if (keep.has(e.target_id)) keep.add(e.source_id);
  });
  var subEdges = _lawMapEdges.filter(function(e) { return keep.has(e.source_id) && keep.has(e.target_id); });
  if (isTopic) subEdges = lawmapTopicScopedEdges(centerId, subEdges);   // #148: 주제 화면은 근거 조문 사이 연결만
  return {
    nodes: _lawMapNodes.filter(function(n) { return keep.has(n.id); }),
    edges: subEdges
  };
}

function lawmapWrapLabel(name) {
  if (name.length <= 10) return name;
  var mid = Math.ceil(name.length / 2);
  var sp = name.indexOf(' ', Math.max(0, mid - 3));
  if (sp !== -1 && sp < name.length - 2) return name.slice(0, sp) + '\n' + name.slice(sp + 1);
  return name.slice(0, mid) + '\n' + name.slice(mid);
}

// 전체 인용망에 그릴 노드·엣지 — renderLawMapGraph(전체 뷰)와 좌표 뽑기(lawMapExportPositions)가 같은 규칙을 쓰도록 한 곳에 둔다 (#255).
// showNotice=false면 고시·행정규칙을 접는다(#36). hidden = 접은 고시 수.
// N·E를 주면 그 데이터로(좌표 파일의 미리 그리기용 부분 그래프), 없으면 전체 데이터(_lawMapNodes·_lawMapEdges)로 거른다.
function lawmapFullView(showNotice, N, E) {
  N = N || _lawMapNodes; E = E || _lawMapEdges;
  var nodes, edges, hidden = 0;
  // 전체 뷰: '전파정책 관련 법'만 — 주제 + 주제·시드에 연결된 법 + 그 법의 계열(하위법령)로 코어를 정하고,
  //   엣지는 시드·주제 엣지 + (코어 내부의 계열·인용)만 표시. 지방세법처럼 세금 감면 조항에서 농지법·축산법 등
  //   타 분야 법을 대량 인용하는 허브의 바깥 인용은 코어 밖이라 제외됨(그 법의 전체 인용은 노드 클릭 시).
  var core = new Set();
  var topicIds = new Set();
  N.forEach(function(n) { if (n.node_type === 'topic') { core.add(n.id); topicIds.add(n.id); } });
  // 주제에 닿은 엣지(seed·ai 등 출처 불문)의 양끝은 코어 — 시드 밖 법령만 근거로 가진 주제(예: 침해사고 신고→정보통신망법)가
  //   엣지 없는 단독 버블로 뜨던 문제 방지. 주제 엣지는 소수라 그래프 폭발 위험 없음.
  E.forEach(function(e) { if (e.source === 'seed' || topicIds.has(e.source_id) || topicIds.has(e.target_id)) { core.add(e.source_id); core.add(e.target_id); } });
  E.forEach(function(e) { if (e.source === 'family' && (core.has(e.source_id) || core.has(e.target_id))) { core.add(e.source_id); core.add(e.target_id); } });
  var keep = new Set();
  E.forEach(function(e) {
    if (e.source === 'seed' || topicIds.has(e.source_id) || topicIds.has(e.target_id)) keep.add(e.id);
    else if (core.has(e.source_id) && core.has(e.target_id)) keep.add(e.id);
  });
  edges = E.filter(function(e) { return keep.has(e.id); });
  var usedIds2 = new Set();
  edges.forEach(function(e) { usedIds2.add(e.source_id); usedIds2.add(e.target_id); });
  nodes = N.filter(function(n) { return usedIds2.has(n.id) || n.node_type === 'topic'; });
  // 전체 뷰에서 고시·행정규칙 접기 — 노드의 절반 이상(96/178)이 고시라 중앙이 뭉개져 조망이 불가능했다.
  // 고시는 '법률→시행령→고시' 말단이라 전체 조망에선 잔가지이고, 주제·법령을 클릭하면 그대로 다 보인다.
  // ★ 단, 근거가 고시뿐인 주제(충전단자 표준화 등 3개)는 통째로 숨기면 엣지 없는 단독 버블이 된다 —
  //   #28에서 이미 고쳤던 회귀라, 그런 주제의 직결 고시는 예외로 남긴다. (배경역사 #36)
  if (!showNotice) {
    var noticeIds = new Set();
    nodes.forEach(function(n) { if (n.node_type === 'notice' || n.node_type === 'etc') noticeIds.add(n.id); });
    var degNoNotice = {};
    edges.forEach(function(e) {
      if (noticeIds.has(e.source_id) || noticeIds.has(e.target_id)) return;
      degNoNotice[e.source_id] = 1; degNoNotice[e.target_id] = 1;
    });
    var orphanTopics = new Set();
    nodes.forEach(function(n) { if (n.node_type === 'topic' && !degNoNotice[n.id]) orphanTopics.add(n.id); });
    var rescued = new Set();
    edges.forEach(function(e) {
      if (orphanTopics.has(e.source_id) && noticeIds.has(e.target_id)) rescued.add(e.target_id);
      if (orphanTopics.has(e.target_id) && noticeIds.has(e.source_id)) rescued.add(e.source_id);
    });
    var hiddenIds = new Set();
    noticeIds.forEach(function(id) { if (!rescued.has(id)) hiddenIds.add(id); });
    hidden = hiddenIds.size;
    if (hiddenIds.size) {
      edges = edges.filter(function(e) { return !hiddenIds.has(e.source_id) && !hiddenIds.has(e.target_id); });
      nodes = nodes.filter(function(n) { return !hiddenIds.has(n.id); });
    }
  }
  return { nodes: nodes, edges: edges, hidden: hidden };
}

// ── 전체 인용망 좌표 파일 lawmap_positions.json (#255, 2026-09-28) ──
// 전체 인용망(노드 ≈150, 고시를 펼치면 ≈280)을 열 때마다 물리 계산(barnesHut 250회)으로 배치하면 그동안 캔버스가 비고
// 그림도 매번 달라진다. 좌표를 한 번 넉넉히 계산해 파일로 두고, 전체 인용망은 그 자리에 물리 계산 없이 바로 그린다.
// 파일에 없는 새 노드(인용망 재구축·주제 추가)만 이웃 곁에 짧게 배치한다(lawmapPlaceNewNodes). 주제·법령 포커스는 종전대로 물리 배치.
// 좌표 키는 노드 id(uuid) — 노드는 지우지 않고 병합만 하므로(#28) 바뀌지 않는다.
// 다시 뽑기: 관계도 화면을 연 브라우저 콘솔에서 lawMapExportPositions() → 내려받은 파일을 저장소 루트에 커밋.
var _lawMapPositions = null;      // { version, generated_at, counts, variants: { folded: {id: [x, y]}, all: {...} } }
var LAWMAP_POS_MIN_COVER = 0.7;   // 지금 노드의 70% 미만만 덮으면 파일을 믿지 않고 종전 물리 배치로 그린다
// 미리 그리기(#255 보완): 파일에는 전체 인용망(펼침)의 노드·선도 들어 있어, DB 조회(0.7~1.2초)를 기다리지 않고 먼저 그린다.
// 전체 데이터가 오면 같은 그림인지 지문(lawmapViewSig)으로 비교해 다를 때만 다시 그린다(노드 자리는 같아 그림이 튀지 않는다).
// 부분 그래프는 _lawMapPreview에만 둔다 — _lawMapNodes에 넣으면 goLawmapTopic 등이 '다 받았다'로 읽는다.
var _lawMapPreview = null;        // {nodes, edges} — 전체 데이터가 오면 null
var _lawMapLoading = null;        // 진행 중인 loadLawMap — 미리 그린 뒤 질문창 등이 두 번째 로드를 겹쳐 그림을 지우지 않게
// 파일의 압축 모양 → 객체. nodes: [id, name, node_type] · edges: [시작 노드 번호, 끝 노드 번호, relation_type, source, weight, description]
// (선 id는 쓰지 않는다 — 인용망 재구축이 선을 새로 만들어 id가 바뀐다)
function lawmapGraphFromFile(g) {
  if (!g || !Array.isArray(g.nodes) || !Array.isArray(g.edges) || !g.nodes.length) return null;
  var nodes = g.nodes.map(function(a) { return { id: a[0], name: a[1], node_type: a[2] }; });
  var edges = [];
  for (var i = 0; i < g.edges.length; i++) {
    var a = g.edges[i], sN = nodes[a[0]], tN = nodes[a[1]];
    if (!sN || !tN) return null;   // 깨진 파일은 쓰지 않는다
    edges.push({ id: 'f' + i, source_id: sN.id, target_id: tN.id, relation_type: a[2], source: a[3], weight: a[4], description: a[5] || '' });
  }
  return { nodes: nodes, edges: edges };
}
function lawmapGraphToFile(v) {
  var idx = {};
  v.nodes.forEach(function(n, i) { idx[n.id] = i; });
  return {
    nodes: v.nodes.map(function(n) { return [n.id, n.name, n.node_type]; }),
    edges: v.edges.map(function(e) { return [idx[e.source_id], idx[e.target_id], e.relation_type || '', e.source || '', e.weight == null ? null : e.weight, e.description || '']; })
  };
}
// 그림에 드러나는 것(노드 이름·종류, 선의 양끝·종류·굵기·말풍선)만 담은 지문
function lawmapViewSig(v) {
  var n = v.nodes.map(function(x) { return x.id + '|' + x.name + '|' + x.node_type; }).sort();
  var e = v.edges.map(function(x) { return x.source_id + '>' + x.target_id + '|' + (x.relation_type || '') + '|' + (x.weight || 1) + '|' + (x.description || ''); }).sort();
  return n.join('\n') + '\n#\n' + e.join('\n');
}
function lawmapBarnesHut() { return { gravitationalConstant: -3000, springLength: 150, springConstant: 0.04, avoidOverlap: 0.4 }; }
function lawmapNodeSize(n) { return n.node_type === 'topic' ? 22 : 12; }
function lmHashAngle(s) {
  var h = 0;
  for (var i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
  return (Math.abs(h) % 360) * Math.PI / 180;
}

// 좌표 없는 노드(ids)를 pos에 채운다(pos를 직접 고침). 이웃 좌표의 평균에서 id로 정한 방향으로 한 칸 떨어뜨리고,
// 이웃도 새 노드면 먼저 놓인 이웃을 기준으로 차례로 놓는다. 놓을 기준이 전혀 없으면 그림 바깥 둘레에 둔다.
// 그다음 새 노드만 60회 짧게 밀고 당긴다(기존 노드는 움직이지 않음). 한 칸 = 기존 좌표의 최근접 거리 중앙값.
function lawmapPlaceNewNodes(pos, ids, edges) {
  if (!ids.length) return;
  var adj = {};
  edges.forEach(function(e) {
    (adj[e.source_id] = adj[e.source_id] || []).push(e.target_id);
    (adj[e.target_id] = adj[e.target_id] || []).push(e.source_id);
  });
  var known = Object.keys(pos);
  var nn = known.map(function(a) {
    var best = Infinity, pa = pos[a];
    known.forEach(function(b) {
      if (a === b) return;
      var dx = pa[0] - pos[b][0], dy = pa[1] - pos[b][1], d = Math.sqrt(dx * dx + dy * dy);
      if (d < best) best = d;
    });
    return best;
  }).filter(isFinite).sort(function(a, b) { return a - b; });
  var SP = Math.min(250, Math.max(40, nn.length ? nn[Math.floor(nn.length / 2)] : 100));
  var minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  known.forEach(function(k) { var p = pos[k]; minX = Math.min(minX, p[0]); maxX = Math.max(maxX, p[0]); minY = Math.min(minY, p[1]); maxY = Math.max(maxY, p[1]); });
  if (!known.length) { minX = maxX = minY = maxY = 0; }
  var cx = (minX + maxX) / 2, cy = (minY + maxY) / 2, R = Math.max(maxX - minX, maxY - minY) / 2;
  var placed = [], pending = ids.slice();
  for (var round = 0; pending.length && round < 50; round++) {
    var next = [];
    pending.forEach(function(id) {
      var nb = (adj[id] || []).filter(function(x) { return pos[x]; });
      if (!nb.length) { next.push(id); return; }
      var sx = 0, sy = 0;
      nb.forEach(function(x) { sx += pos[x][0]; sy += pos[x][1]; });
      var a = lmHashAngle(id);
      pos[id] = [sx / nb.length + Math.cos(a) * SP, sy / nb.length + Math.sin(a) * SP];
      placed.push(id);
    });
    if (next.length === pending.length) break;
    pending = next;
  }
  pending.forEach(function(id, i) {
    var a = 2 * Math.PI * i / pending.length;
    pos[id] = [cx + Math.cos(a) * (R + SP), cy + Math.sin(a) * (R + SP)];
    placed.push(id);
  });
  var all = Object.keys(pos), MIN = SP * 0.9, STEP = SP * 0.25;
  for (var it = 0; it < 60; it++) {
    placed.forEach(function(id) {
      var p = pos[id], fx = 0, fy = 0;
      all.forEach(function(o) {
        if (o === id) return;
        var q = pos[o], dx = p[0] - q[0], dy = p[1] - q[1], d = Math.sqrt(dx * dx + dy * dy);
        if (d >= MIN) return;
        if (d < 0.01) { var a = lmHashAngle(id + o); dx = Math.cos(a); dy = Math.sin(a); d = 1; }
        var f = (MIN - d) * 0.5 / d;
        fx += dx * f; fy += dy * f;
      });
      (adj[id] || []).forEach(function(o) {
        var q = pos[o]; if (!q) return;
        var dx = q[0] - p[0], dy = q[1] - p[1], d = Math.sqrt(dx * dx + dy * dy) || 1;
        if (d <= SP) return;
        var f = (d - SP) * 0.1 / d;
        fx += dx * f; fy += dy * f;
      });
      var s = Math.sqrt(fx * fx + fy * fy);
      if (s > STEP) { fx *= STEP / s; fy *= STEP / s; }
      p[0] += fx; p[1] += fy;
    });
  }
  placed.forEach(function(id) { pos[id] = [Math.round(pos[id][0]), Math.round(pos[id][1])]; });
}

// 전체 인용망 노드의 좌표표 {id: [x, y]} — 파일이 없거나 지금 노드를 충분히 덮지 못하면 null(→ 종전 물리 배치).
function lawmapFixedPositions(nodes, edges, variant) {
  var saved = _lawMapPositions && _lawMapPositions.variants && _lawMapPositions.variants[variant];
  if (!saved || !nodes.length) return null;
  var pos = {}, missing = [];
  nodes.forEach(function(n) {
    var p = saved[n.id];
    if (p && isFinite(p[0]) && isFinite(p[1])) pos[n.id] = [p[0], p[1]]; else missing.push(n.id);
  });
  if (nodes.length - missing.length < nodes.length * LAWMAP_POS_MIN_COVER) {
    console.warn('[관계도] 좌표 파일이 지금 노드 ' + nodes.length + '개 중 ' + (nodes.length - missing.length) +
                 '개만 덮어 물리 배치로 그립니다 — lawMapExportPositions()로 다시 뽑을 때입니다');
    return null;
  }
  if (missing.length) {
    lawmapPlaceNewNodes(pos, missing, edges);
    console.info('[관계도] 좌표 파일에 없는 새 노드 ' + missing.length + '개를 이웃 곁에 배치했습니다' +
                 (missing.length > nodes.length * 0.1 ? ' — 10%를 넘었으니 lawMapExportPositions()로 좌표 파일을 다시 뽑을 때입니다' : ''));
  }
  return pos;
}

// 화면 밖 칸에서 물리 배치를 끝까지 돌려 좌표만 받는다. anchor {id:[x,y]}가 있으면 그 노드는 그 자리에서,
// 나머지는 이웃 곁에서 출발한다(고정은 하지 않는다 — 뼈대를 고정하면 고시가 비집고 들어갈 틈이 없어 44~72쌍이 겹쳤다).
// 모양 옵션은 실제 그리기와 같게 둔다 — 크기(avoidOverlap)와 선 곡선(smooth 'continuous', 기본값 'dynamic'이면
// 선마다 보이지 않는 받침 노드가 물리에 끼어 배치가 달라진다).
function lawmapLayoutOffscreen(nodes, edges, anchor, iterations, seed) {
  return new Promise(function(resolve, reject) {
    var box = document.createElement('div');
    box.style.cssText = 'position:absolute;left:-10000px;top:0;width:1200px;height:800px;visibility:hidden';
    document.body.appendChild(box);
    var start = null;
    if (anchor) {
      // 새로 들어오는 노드(고시)는 뼈대 이웃 곁에서 출발 — 무작위 출발이면 먼 곳에서 끌려오며 뼈대를 가로지른다
      start = {};
      Object.keys(anchor).forEach(function(k) { start[k] = anchor[k].slice(); });
      lawmapPlaceNewNodes(start, nodes.filter(function(n) { return !anchor[n.id]; }).map(function(n) { return n.id; }), edges);
    }
    var vn = nodes.map(function(n) {
      var o = { id: n.id, shape: 'dot', size: lawmapNodeSize(n) };
      if (start && start[n.id]) { o.x = start[n.id][0]; o.y = start[n.id][1]; }
      return o;
    });
    var ve = edges.map(function(e) { return { id: e.id, from: e.source_id, to: e.target_id }; });
    var net = new vis.Network(box, { nodes: new vis.DataSet(vn), edges: new vis.DataSet(ve) }, {
      physics: { barnesHut: lawmapBarnesHut(), stabilization: { iterations: iterations, updateInterval: 100, fit: false }, minVelocity: 0.75 },
      edges: { smooth: { type: 'continuous' } },
      layout: { improvedLayout: false, randomSeed: seed == null ? 7 : seed }
    });
    var timer = setTimeout(function() { cleanup(); reject(new Error('좌표 계산 시간 초과(3분)')); }, 180000);
    function cleanup() { clearTimeout(timer); try { net.destroy(); } catch(e) {} box.remove(); }
    net.once('stabilizationIterationsDone', function() {
      var p = net.getPositions(), out = {};
      Object.keys(p).forEach(function(id) { out[id] = [Math.round(p[id].x), Math.round(p[id].y)]; });
      cleanup();
      resolve(out);
    });
  });
}

// 저장소에 넣을 모양 — id 순으로 한 줄에 하나(파일 차이가 노드 단위로 보이게)
function lawmapPositionsJson(out) {
  var parts = ['{', '  "version": ' + out.version + ',', '  "generated_at": ' + JSON.stringify(out.generated_at) + ',',
               '  "counts": ' + JSON.stringify(out.counts) + ','];
  if (out.graph) {
    parts.push('  "graph": {', '    "nodes": [');
    out.graph.nodes.forEach(function(a, i) { parts.push('      ' + JSON.stringify(a) + (i < out.graph.nodes.length - 1 ? ',' : '')); });
    parts.push('    ],', '    "edges": [');
    out.graph.edges.forEach(function(a, i) { parts.push('      ' + JSON.stringify(a) + (i < out.graph.edges.length - 1 ? ',' : '')); });
    parts.push('    ]', '  },');
  }
  parts.push('  "variants": {');
  var vk = Object.keys(out.variants);
  vk.forEach(function(v, vi) {
    var ids = Object.keys(out.variants[v]).sort();
    parts.push('    ' + JSON.stringify(v) + ': {');
    ids.forEach(function(id, i) { parts.push('      ' + JSON.stringify(id) + ': ' + JSON.stringify(out.variants[v][id]) + (i < ids.length - 1 ? ',' : '')); });
    parts.push('    }' + (vi < vk.length - 1 ? ',' : ''));
  });
  parts.push('  }', '}', '');
  return parts.join('\n');
}

// 좌표 파일 만들기 — 콘솔 전용 도구(버튼 없음). 접힌 뷰(folded)를 넉넉히(기본 2000회) 안정화하고,
// 펼친 뷰(all)는 접힌 뷰 좌표에서 출발해(고시는 이웃 곁) 다시 안정화한다. 결과의 quality.close(노드 지름 30 미만으로 붙은 수)가
// 0이 아니면 seed를 바꿔 다시 뽑는다. 화면이 가려진 창에서는 타이머가 느려져 수십 초 걸린다.
// opts: { iterations, seed, download:false(내려받기 없이 결과만 반환) }
async function lawMapExportPositions(opts) {
  opts = opts || {};
  if (!_lawMapLoaded) await loadLawMap();
  await loadVisNetwork();
  var iters = opts.iterations || 2000;
  var folded = lawmapFullView(false), all = lawmapFullView(true);
  var fpos = await lawmapLayoutOffscreen(folded.nodes, folded.edges, null, iters, opts.seed);
  var apos = await lawmapLayoutOffscreen(all.nodes, all.edges, fpos, iters, opts.seed);
  var out = {
    version: 2, generated_at: new Date().toISOString(),
    counts: { folded: { nodes: folded.nodes.length, edges: folded.edges.length }, all: { nodes: all.nodes.length, edges: all.edges.length } },
    graph: lawmapGraphToFile(all),
    variants: { folded: fpos, all: apos }
  };
  // 파일의 부분 그래프만으로 거른 그림이 전체 데이터로 거른 그림과 같아야 미리 그리기가 맞다 — 두 모양 모두 대조
  var fg = lawmapGraphFromFile(out.graph);
  var graphOk = !!fg && [false, true].every(function(show) {
    return lawmapViewSig(lawmapFullView(show, fg.nodes, fg.edges)) === lawmapViewSig(lawmapFullView(show));
  });
  if (!graphOk) console.error('[관계도] 파일에 넣을 부분 그래프로 거른 그림이 전체 데이터와 다릅니다 — lawmapFullView 규칙을 확인하세요');
  function closePairs(p) {
    var v = Object.keys(p).map(function(k) { return p[k]; }), c = 0;
    v.forEach(function(a, i) { if (v.some(function(b, j) { return i !== j && Math.abs(a[0] - b[0]) < 30 && Math.abs(a[1] - b[1]) < 30 && Math.hypot(a[0] - b[0], a[1] - b[1]) < 30; })) c++; });
    return c;
  }
  out.quality = { folded: { close: closePairs(fpos) }, all: { close: closePairs(apos) }, graph: graphOk ? 'ok' : 'mismatch' };
  out.json = lawmapPositionsJson(out);
  console.info('[관계도] 좌표 뽑기 끝 — 접힘 ' + out.counts.folded.nodes + '개(붙은 노드 ' + out.quality.folded.close + ') · 펼침 ' +
               out.counts.all.nodes + '개(붙은 노드 ' + out.quality.all.close + ')');
  if (opts.download !== false) {
    var a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([out.json], { type: 'application/json' }));
    a.download = 'lawmap_positions.json';
    document.body.appendChild(a); a.click(); a.remove();
  }
  return out;
}

function renderLawMapGraph(focusId) {
  _lawMapFocusId = focusId || null;
  var el = document.getElementById('lawmap-graph');
  if (!el) return;
  // 주제 포커스 + '조문 단위 보기' 켬 → lawmap_articles.js가 그린다 (#125). 실패 시 그쪽에서 _lmaBypass로 여기로 되돌아옴.
  if (typeof lmaShouldHandle === 'function' && lmaShouldHandle(_lawMapFocusId)) { lmaRenderTopic(_lawMapFocusId); return; }
  if (typeof lmaUpdateToggle === 'function') { try { lmaEnsureToggle(); lmaUpdateToggle(); } catch(e) {} }
  var nodes = _lawMapNodes, edges = _lawMapEdges;
  var focusNode = null;
  if (_lawMapFocusId) {
    focusNode = _lawMapNodes.find(function(n) { return n.id === _lawMapFocusId; }) || null;
    var sub = lawmapNeighborhood(_lawMapFocusId);
    nodes = sub.nodes; edges = sub.edges;
  } else {
    var pv = (!_lawMapLoaded && _lawMapPreview) ? _lawMapPreview : null;   // 전체 데이터 전이면 좌표 파일의 부분 그래프로(#255)
    var fv = lawmapFullView(_lawMapShowNotice, pv && pv.nodes, pv && pv.edges);
    nodes = fv.nodes; edges = fv.edges;
    _lawMapHiddenCount = fv.hidden;
  }
  updateLawMapNoticeToggle(!_lawMapFocusId);
  // 보강 버튼: 주제 포커스일 때만 노출
  var enrichBtn = document.getElementById('lawmap-enrich-btn');
  if (enrichBtn) enrichBtn.style.display = (focusNode && focusNode.node_type === 'topic' && !LAWMAP_ENRICH_HIDDEN) ? 'inline-flex' : 'none';

  var css = getComputedStyle(document.documentElement);
  var textColor = (css.getPropertyValue('--text-primary') || '').trim() || '#333';
  var bgColor = (css.getPropertyValue('--bg-primary') || '').trim() || '#fff';
  // 전체 인용망은 좌표 파일 자리에 물리 계산 없이 바로 그린다 (#255). null이면 종전 물리 배치.
  var fixedPos = _lawMapFocusId ? null : lawmapFixedPositions(nodes, edges, _lawMapShowNotice ? 'all' : 'folded');
  var visNodes = nodes.map(function(n) {
    var o = {
      id: n.id,
      label: lawmapWrapLabel(n.name),
      shape: 'dot',
      size: lawmapNodeSize(n),
      color: { background: LAWMAP_COLORS[n.node_type] || '#999', border: 'rgba(0,0,0,0.22)',
               highlight: { background: LAWMAP_COLORS[n.node_type] || '#999', border: textColor } },
      // 라벨에 배경색 외곽선 → 엣지·다른 노드 위에서도 글자가 읽힘
      font: { color: textColor, size: n.node_type === 'topic' ? 15 : 13, strokeWidth: 4, strokeColor: bgColor,
              vadjust: 0, bold: n.node_type === 'topic' }
    };
    if (fixedPos) { o.x = fixedPos[n.id][0]; o.y = fixedPos[n.id][1]; }
    return o;
  });
  var visEdges = edges.map(function(e) {
    return {
      id: e.id, from: e.source_id, to: e.target_id,
      arrows: { to: { enabled: true, scaleFactor: 0.5 } },
      // 굵기(#148): 주제 화면은 _w(근거 조문 수 / 근거 조문 사이 연결 수). 전체 인용망·법령 포커스는 weight(인용 수) 로그 스케일 유지
      width: e._w ? Math.min(0.8 + e._w * 0.6, 5) : Math.min(1 + Math.log((e.weight || 1)) / Math.LN2 * 0.7, 4),
      color: { color: '#8a8f98', opacity: 0.5, highlight: '#5b7ff5' },
      title: e._title ? lmTipEl(e._title) : ((e.relation_type || '') + (e.description ? ' — ' + e.description : '')),
      smooth: { type: 'continuous' }
    };
  });
  el.innerHTML = '';
  var data = { nodes: new vis.DataSet(visNodes), edges: new vis.DataSet(visEdges) };
  var options = {
    physics: fixedPos ? { enabled: false } : {
      barnesHut: lawmapBarnesHut(),
      stabilization: { iterations: 250, updateInterval: 25, fit: true },
      minVelocity: 0.75
    },
    nodes: { scaling: { label: { enabled: true, min: 11, max: 20 } } },
    interaction: { hover: true, tooltipDelay: 120, hideEdgesOnDrag: visNodes.length > 60 },
    layout: { improvedLayout: !fixedPos && visNodes.length <= 120 }
  };
  if (_lawMapNet) { try { _lawMapNet.destroy(); } catch(e) {} }
  _lawMapNet = new vis.Network(el, data, options);
  // 칸 크기가 나중에 바뀌면(flex 레이아웃·넓게 보기·전체화면) 캔버스를 다시 맞춘다 (2026-09-19)
  // — vis-network 는 창 resize 만 듣고 컨테이너 크기 변화는 모른다. 칸만 커지고 그림은 옛 크기로 위에 작게 남았던 것.
  if (!el._lmRO && typeof ResizeObserver !== 'undefined') {
    var _lmT = null;
    el._lmRO = new ResizeObserver(function() {
      clearTimeout(_lmT);
      _lmT = setTimeout(function() {
        if (!_lawMapNet) return;
        // 픽셀로 준다 — % 는 flex 칸에서 풀리지 않을 수 있다(캔버스가 104px 로 남던 실측)
        // 확대 상한 없음 — 주제 하나(노드 6개)도 칸에 꽉 맞게. 1.8 상한은 작은 그래프를 가운데 작게 남겼다(운영자 9/19)
        try { _lawMapNet.setSize(el.clientWidth + 'px', el.clientHeight + 'px'); _lawMapNet.redraw(); _lawMapNet.fit({ animation: false }); } catch(e) {}
      }, 120);
    });
    el._lmRO.observe(el);
  }
  if (fixedPos) {
    // 좌표 파일로 그렸으면 안정화(와 그 이벤트)가 없다 — 바로 칸에 맞춘다 (#255)
    try { _lawMapNet.setSize(el.clientWidth + 'px', el.clientHeight + 'px'); _lawMapNet.fit({ animation: false }); } catch(e) {}
  } else {
    // 안정화가 끝나면 physics를 꺼서 노드가 계속 흔들리지 않게 함 (전체 인용망 '춤추는' 현상 방지)
    _lawMapNet.once('stabilizationIterationsDone', function() {
      try { _lawMapNet.setOptions({ physics: false }); _lawMapNet.setSize(el.clientWidth + 'px', el.clientHeight + 'px'); _lawMapNet.fit({ animation: false }); } catch(e) {}
    });
  }
  _lawMapNet.on('click', function(p) {
    if (!(p.nodes && p.nodes.length)) return;
    var id = p.nodes[0];
    if (!_lawMapLoaded) {
      // 좌표 파일로 미리 그린 동안(#255)은 전체 데이터가 올 때까지 기다렸다 처리한다 — 부분 그래프로 포커스·카드를 열면 연결이 빠져 보인다
      setLawMapStatus('전체 연결을 불러오는 중… 곧 열립니다');
      if (_lawMapLoading) _lawMapLoading.then(function() { if (_lawMapLoaded) lawmapOnNodeClick(id); });
      return;
    }
    lawmapOnNodeClick(id);
  });
}

// 관계도 노드 클릭 처리 — 주제면 주제 포커스, 법령이면 그 법령 중심으로 드릴다운 + 카드 (#255에서 클릭 핸들러에서 분리)
function lawmapOnNodeClick(id) {
  var clicked = _lawMapNodes.find(function(x) { return x.id === id; });
  if (!clicked) return;
  var focusNode = _lawMapFocusId ? _lawMapNodes.find(function(x) { return x.id === _lawMapFocusId; }) : null;
  var inTopicView = !!(focusNode && focusNode.node_type === 'topic');
  if (!inTopicView && clicked.node_type === 'topic') {
    // 전체 인용망에서 주제 노드 클릭 → 주제 포커스로 전환
    var sel = document.getElementById('lawmap-topic-select');
    if (sel) sel.value = id;
    lawMapSelectTopic(id);
    return;
  }
  if (!inTopicView && clicked.node_type !== 'topic' && id !== _lawMapFocusId) {
    // 전체 인용망(또는 법령 포커스)에서 법령 클릭 → 그 법령 중심의 실제 인용·계열 관계로 드릴다운
    renderLawMapGraph(id);
    setLawMapStatus('법령 <b>' + lmEsc(clicked.name) + '</b> — 실제 인용·계열 관계 표시 중 · <a style="cursor:pointer;text-decoration:underline;color:var(--accent, #5b7ff5)" onclick="lawMapSelectTopic(\'\')">← 전체 인용망으로</a>');
  }
  showLawMapNodeDetail(id);
}

function lawMapSelectTopic(id) {
  renderLawMapGraph(id || null);
  if (id) {
    var n = _lawMapNodes.find(function(x) { return x.id === id; });
    setLawMapStatus(n ? '주제 <b>' + lmEsc(n.name) + '</b> — 관련 법령·계열 표시 중' : '');
    if (n) showLawMapNodeDetail(id);
  } else {
    setLawMapStatus('전체 인용망 — 화살표 굵기는 인용·확인 횟수');
    var det = document.getElementById('lawmap-detail');
    if (det) det.innerHTML = '<span style="color:var(--text-secondary)">노드를 클릭하면 설명·주요 내용·근거 조문이 표시됩니다.</span>';
  }
}

// ── 질문 → ①주제 로컬 매칭(비용 0) → ②없으면 AI 생성 제안 ──
// 매칭은 **주제(topic) 노드로만** 한정 — 관계도는 주제 중심이라 법령·고시 노드에 매칭하면
// 질문과 무관한 그래프가 뜬다. '관련·법령·규정' 등 흔한 도메인 단어는 매칭에서 제외(오탐 방지).
var LAWMAP_MATCH_STOP = { '관련':1, '법령':1, '법률':1, '규정':1, '기준':1, '제도':1, '해당':1, '경우':1,
  '어디':1, '무엇':1, '방법':1, '절차':1, '내용':1, '사항':1, '관계':1, '전파':1, '통신':1, '무선':1,
  '주기':1, '대상':1, '요건':1, '현황':1, '개요':1 };

// 주제명을 의미 단어로 분해 (공백·가운뎃점·괄호 기준, 불용어·1글자 제거)
function lawmapTopicWords(name) {
  return name.split(/[\s·,()\/]+/)
    .map(function(w) { return w.replace(/[^가-힣A-Za-z0-9]/g, ''); })
    .filter(function(w) { return w.length >= 2 && !LAWMAP_MATCH_STOP[w]; });
}

async function askLawMap() {
  var input = document.getElementById('lawmap-q');
  var q = (input && input.value || '').trim();
  if (!q) return;
  if (!sb) { setLawMapStatus('⚠️ Supabase 연결이 필요합니다 (설정 탭)'); return; }
  if (!_lawMapLoaded) await loadLawMap();

  // ── "법령명 + 제N조" 질문 (2026-09-05, 배경역사 #124): 주제 단어 매칭이 아니라 그 조문을 근거로 삼는 주제로 간다 ──
  //  "전기통신사업법 37조"가 '통신사업 회계분리'(제49조)에 부분일치로 붙어 엉뚱한 조문을 보여준 사고.
  //  판정은 lawmapMatchQuery(순수 함수 — 도구·시험과 같은 코드), 여기서는 그리기만 한다(#285).
  var res = lawmapMatchQuery(q, _lawMapNodes, _lawMapEdges);
  if (res.mode === 'article') {
    var artQ = res.artQ, lawNode = res.lawNode, hits = res.hits;
    if (hits.length) {
      // 본래 선 먼저(인접 선은 뒤), 그 안에서 그 조문만 콕 찍은(인용 조문 수가 적은) 주제를 앞에 — 재난로밍(제37·38·44조)보다 무선통신시설 공동이용(제37조)
      var first = hits[0].topic;
      var sel0 = document.getElementById('lawmap-topic-select');
      if (sel0) sel0.value = first.id;
      renderLawMapGraph(first.id);
      var others = hits.slice(1).map(function(h) {
        return '<button class="btn" style="font-size:11px;padding:2px 8px" onclick="lawmapGoTopic(\'' + h.topic.id + '\',\'' + lawNode.id + '\')">' + lmEsc(h.topic.name) + (h.adj ? ' (인접)' : '') + '</button>';
      }).join(' ');
      setLawMapStatus('✔ <b>' + lmEsc(lawNode.name) + ' 제' + lmEsc(artQ.key) + '</b>를 근거로 하는 주제: <b>' + lmEsc(first.name) + '</b>' +
        (others ? ' · 같은 조문을 근거로 하는 다른 주제: ' + others : '') + ' — API 호출 없음');
      showLawMapNodeDetail(lawNode.id);   // 주제 맥락의 법령 카드: 🎯 역할 + 📌 제N조 발췌
      return;
    }
    // 이 조문을 근거로 삼는 주제가 없음 → 법령 노드 포커스 + 해당 조문 원문 발췌 (엉뚱한 주제로 가지 않음)
    renderLawMapGraph(lawNode.id);
    setLawMapStatus(lmEsc(lawNode.name) + ' 제' + lmEsc(artQ.key) + '를 근거로 삼는 주제가 아직 없습니다 — 법령 중심 관계와 조문 원문을 표시합니다 · ' +
      '' + _lawmapGenBtnHtml() + '');
    await showLawMapNodeDetail(lawNode.id);
    var docName0 = lawNode.doc_name || null;
    if (!docName0) {
      try { var dq0 = await sb.from('document_chunks').select('doc_name').ilike('doc_name', lawNode.name + '%').limit(1); if (dq0.data && dq0.data.length) docName0 = dq0.data[0].doc_name; } catch(e) {}
    }
    if (docName0) fillLawMapArticle(lawNode, '제' + artQ.key, docName0, lawNode.name, null);
    return;
  }
  // 법령 노드가 관계망에 없거나 조문 질문이 아니면 주제 매칭 결과(res.mode === 'topic') — 법령명 토큰은 매칭에서 제외됨
  var best = res.best, bestScore = res.score;
  if (best && bestScore >= 3) {
    var sel = document.getElementById('lawmap-topic-select');
    if (sel) sel.value = best.id;
    renderLawMapGraph(best.id);
    setLawMapStatus('✔ 기존 주제 매칭 (<b>' + lmEsc(best.name) + '</b>) — API 호출 없음 · 찾던 주제가 아니면 ' + _lawmapGenBtnHtml() + '');
    showLawMapNodeDetail(best.id);
  } else {
    // 엉뚱한 그래프를 그리지 않는다. 다만 **직전 주제 그래프를 그대로 두는 것도 오답 표시**다 —
    // '지원금'을 물었는데 앞서 보던 '위성망 관리'가 남아 그게 답처럼 보였다(2026-09-14).
    // 화면·주제 선택·상세 패널을 모두 비우고 "없다"만 남긴다. (배경역사 #36 계열 — 없는 것을 없다고 보여줄 것)
    var selNone = document.getElementById('lawmap-topic-select');
    if (selNone) selNone.value = '';
    _lawMapFocusId = null;
    if (_lawMapNet) { try { _lawMapNet.destroy(); } catch (e) {} _lawMapNet = null; }
    if (typeof lmaUpdateToggle === 'function') { try { lmaUpdateToggle(); } catch (e) {} }   // '조문 단위로 자세히 보기' 숨김
    updateLawMapNoticeToggle(false);
    var elNone = document.getElementById('lawmap-graph');
    if (elNone) {
      elNone.innerHTML = '<div style="display:flex;flex-direction:column;align-items:center;justify-content:center;' +
        'min-height:280px;height:100%;gap:10px;padding:24px;text-align:center">' +
        '<i class="ti ti-zoom-exclamation" style="font-size:30px;color:var(--text-muted);opacity:.55"></i>' +
        '<div style="font-size:13px;color:var(--text-secondary)">“' + lmEsc(q.slice(0, 30)) + '”에 맞는 주제가 관계망에 없습니다</div>' +
        '<div style="font-size:12px;color:var(--text-muted)">위 목록에서 주제를 고르거나 ' +
        '<a style="cursor:pointer;text-decoration:underline" onclick="lawMapSelectTopic(\'\')">전체 인용망</a>을 보세요</div>' +
        '</div>';
    }
    var detNone = document.getElementById('lawmap-detail');
    if (detNone) detNone.innerHTML = '<span style="color:var(--text-secondary)">노드를 클릭하면 설명·주요 내용·근거 조문이 표시됩니다.</span>';
    setLawMapStatus('“' + lmEsc(q.slice(0, 30)) + '”에 맞는 주제가 관계망에 없습니다 — ' + _lawmapGenBtnHtml() + '');
  }
}

// ── "법령명 + 제N조" 질문 보조 (#124) ──
function lawmapParseArticleQuery(q) {   // "전기통신사업법 37조", "전파법 시행령 제10조의2 …" → {law, key:'37조'|'10조의2'}
  var m = String(q || '').match(/^\s*([가-힣A-Za-z0-9·ㆍ()\s]*?(?:법|법률|령|규칙|고시|규정|기준|지침|분배표))\s*(?:제\s*)?(\d+)\s*조(?:\s*의\s*(\d+))?(?:\s|$|[^\d])/);
  if (!m) return null;
  var law = m[1].replace(/\s+/g, ' ').trim();
  if (law.length < 2) return null;
  return { law: law, key: m[2] + '조' + (m[3] ? '의' + m[3] : '') };
}
function lawmapFindNodeByName(name) {   // 노드명 정규화 일치(가운뎃점·공백 무시), 주제 제외
  return lawmapNodeByName(_lawMapNodes, name);
}
function lawmapNodeByName(nodes, name) {
  var k = lmNormName(name);
  return (nodes || []).find(function(n) { return n.node_type !== 'topic' && lmNormName(n.name) === k; }) || null;
}
// 선 설명 속 조 번호. 「제37조의2~의4」의 뒤 「의N」(m[3])까지 한 매치 — lawmapDescNormRange가 「제23조의2~제23조의4」를 이 꼴로 접는다.
var LAWMAP_DESC_ART_RE = /제\s*(\d+(?:\s*[·ㆍ,~∼\-]\s*\d+)*)\s*조(?:\s*의\s*(\d+)(?:\s*[~∼\-]\s*의\s*(\d+))?)?/g;
// ── 선 설명의 「자기 법령」 조 번호 (#285, 2026-10-06, Fable 판정 Q2 ㄴ·ㄷ — local_docs/관계도_IDC주제_재검토_판정_261006.md) ──
//  선 설명에 적힌 *다른 법령*의 조 번호(「전파법 제37조」·「법 제47조의2」·「등급기준 제2조」)를 그 선 법령의 조로 읽어
//  관계도 전체 주제 선 143개·인용 211개가 허상이었다(무선설비규칙에 없는 제37조로 「기지국 예비전원」이 떴다).
//  조 번호 바로 앞(공백·」 허용)의 낱말이 법령 꼴(…법·법률·령·시행령·시행규칙·규칙·고시·규정·기준·지침·분배표, 「영」은 그 한 글자만)이면
//  다른 법령으로 친다. 예외(자기 법령): ⓐ 낱말이 자기 노드 이름(공백·가운뎃점 뺀 것)의 끝과 같음(「사업법」 in 전기통신사업법)
//  ⓑ 종류 낱말 하나뿐이고 자기 이름이 그 종류로 끝남(「법」·「법률」↔…법/법률, 「시행령」·「영」↔…시행령, 「시행규칙」·「규칙」↔…규칙,
//  「고시」·「규정」·「기준」·「지침」·「분배표」↔ 그 낱말) · 「이 법」·「이 지침」. 「같은 법」·「동법」·「같은 영」은 앞에 든 다른 법을 받는 말이라 다른 법령.
//  가운뎃점·쉼표·물결·①②·제N항·제N호만 사이에 둔 목록(「전파법 제37조·제45조」, 「제23조②·제23조의2」)은 앞 항목 판정을 물려받는다.
//  lawNode(노드 또는 이름)가 없으면 모두 자기 조로 본다(종전 동작 — AI 저장 관문 lawmapVerifyRelation).
//  관계도 '조문 단위 보기'의 lmaBasisKeys(lawmap_articles.js, lawmap_edge_check.py 이식)는 규칙이 다르다(「법 제N조」를 늘 상위법으로 봄) — 합치지 말 것(별도 판정 대상).
var LAWMAP_KIND_WORDS = { '법': ['법', '법률'], '법률': ['법', '법률'], '시행령': ['시행령'], '영': ['시행령'], '시행규칙': ['규칙'], '규칙': ['규칙'],
  '고시': ['고시'], '규정': ['규정'], '기준': ['기준'], '지침': ['지침'], '분배표': ['분배표'] };
var LAWMAP_PREFIX_WORD_RE = /([가-힣A-Za-z0-9]+)[」』]?\s*$/;
var LAWMAP_LAWISH_RE = /(?:법|법률|령|규칙|고시|규정|기준|지침|분배표)$/;
var LAWMAP_LIST_GAP_RE = /^(?:\s*(?:제\s*\d+\s*항|제\s*\d+\s*호|[①-⑳]))*\s*[·ㆍ,~∼\-]\s*$/;
function lawmapDescOwnRefs(desc, lawNode) {   // → [{lo, hi, ui, uiEnd, list, own, prefix, width}] — 설명 속 조 번호 전부(다른 법령 것은 own:false)
  var ownName = typeof lawNode === 'string' ? lawNode : (lawNode && lawNode.name) || '';
  var own = lmNormName(ownName);
  var d = lawmapDescNormRange(desc), out = [], m, prevEnd = -1, prevOwn = true;
  var re = new RegExp(LAWMAP_DESC_ART_RE.source, 'g');
  while ((m = re.exec(d))) {
    var parts = m[1].split(/[·ㆍ,]/).map(function(p) {
      var r = p.split(/[~∼\-]/).map(function(x) { return parseInt(x, 10); });
      return (r.length === 2 && !isNaN(r[0]) && !isNaN(r[1]) && r[0] <= r[1]) ? { lo: r[0], hi: r[1] } : { lo: r[0], hi: r[0] };
    });
    var isOwn = true, prefix = '';
    if (own) {
      var before = d.slice(0, m.index);
      if (prevEnd >= 0 && LAWMAP_LIST_GAP_RE.test(d.slice(prevEnd, m.index))) {
        isOwn = prevOwn;                                       // 목록 — 앞 항목 판정을 물려받음
      } else if (/(?:^|[\s(「『·,])(?:같은|동)\s*(?:법률|법|시행령|영|시행규칙|규칙)(?:\s*(?:시행령|시행규칙))?\s*$/.test(before)) {
        isOwn = false; prefix = '같은 법';                     // 「같은 법」·「동법」·「같은 영」 — 앞에 든 다른 법
      } else if (/(?:^|[\s(「『·,])이\s*(?:법률|법|시행령|영|시행규칙|규칙|고시|규정|기준|지침)\s*$/.test(before)) {
        isOwn = true;                                          // 「이 법」·「이 지침」
      } else {
        var pw = LAWMAP_PREFIX_WORD_RE.exec(before);
        var w = pw ? pw[1] : '';
        if (w && (LAWMAP_LAWISH_RE.test(w) || w === '영')) {
          prefix = w;
          var kinds = LAWMAP_KIND_WORDS[w];
          isOwn = (w.length >= 2 && own.slice(-w.length) === w) ||                                  // ⓐ 자기 이름 끝
            !!(kinds && kinds.some(function(k) { return own.slice(-k.length) === k; }));            // ⓑ 종류 낱말 하나뿐
        }
      }
    }
    var single = parts.length === 1 && parts[0].lo === parts[0].hi;
    var ui = m[2] ? parseInt(m[2], 10) : null, uiEnd = (m[3] && ui !== null) ? parseInt(m[3], 10) : null;
    var width = parts.reduce(function(s, p) { return s + (p.hi - p.lo + 1); }, 0);
    if (single && ui !== null && uiEnd !== null && uiEnd > ui) width = uiEnd - ui + 1;
    out.push({ lo: parts[0].lo, hi: parts[parts.length - 1].hi, parts: parts, ui: ui, uiEnd: uiEnd, list: parts.length > 1, own: isOwn, prefix: prefix, width: width });
    prevEnd = m.index + m[0].length; prevOwn = isOwn;
  }
  return out;
}
function lawmapRefCovers(r, n, ui) {   // 조 번호 하나(r)가 n조(의ui)를 덮나 — ui는 숫자 또는 null
  if (r.list) {   // 「제35·37조」 목록: 종전 규칙 그대로(의N이 있으면 같은 의N만)
    var inList = r.parts.some(function(p) { return n >= p.lo && n <= p.hi; });
    return inList && (ui === null || r.ui === ui);
  }
  var p = r.parts[0];
  if (p.lo === p.hi) {   // 한 조: 「제37조」≠「제37조의2」, 「제23조의2~의4」는 의2~의4
    if (n !== p.lo) return false;
    if (r.ui === null) return ui === null;
    return ui !== null && ui >= r.ui && ui <= (r.uiEnd !== null ? r.uiEnd : r.ui);
  }
  // 범위: 「제35~38조」는 의 없는 조만, 「제35~39조의2」는 35조~39조(그 사이 의N 포함)와 39조의1~의2 (Q2 ㄷ — 종전엔 의2를 범위 전체에 붙여 35·36조를 놓쳤다)
  if (n < p.lo || n > p.hi) return false;
  if (r.ui === null) return ui === null;
  if (ui === null || n < p.hi) return true;
  return ui <= r.ui;
}
function lawmapDescCites(desc, key, lawNode) {   // 설명이 (자기 법령의) 그 조문을 인용하나 — "제37조", "제35~37조", "제35·37조" 인식, 제37조≠제37조의2
  var mm = String(key || '').match(/^(\d+)조(?:의(\d+))?$/);
  if (!mm) return false;
  var n = parseInt(mm[1], 10), ui = mm[2] ? parseInt(mm[2], 10) : null;
  return lawmapDescOwnRefs(desc, lawNode).some(function(r) { return r.own && lawmapRefCovers(r, n, ui); });
}
function lawmapDescNormRange(desc) {   // "제35조~제38조" → "제35~38조" (범위를 한 매치로), "제23조의2~제23조의4" → "제23조의2~의4"
  return String(desc || '').replace(/조\s*([~∼\-])\s*제?\s*(\d+)\s*조/g, '$1$2조')
    .replace(/제\s*(\d+)\s*조\s*의\s*(\d+)\s*([~∼\-])\s*제?\s*(\d+)\s*조\s*의\s*(\d+)/g, function(s, a, u1, t, b, u2) { return a === b ? '제' + a + '조의' + u1 + t + '의' + u2 : s; });
}
function lawmapDescArticleCount(desc, lawNode) {   // 자기 법령 조 인용 수 — 범위는 폭(「제6장, 제35조~제39조의2」 = 5), 다른 법령 조는 안 셈 (Q2-4)
  return lawmapDescOwnRefs(desc, lawNode).reduce(function(s, r) { return s + (r.own ? r.width : 0); }, 0);
}
function lawmapIsAdjacent(desc) {   // 「[인접 제도]」로 시작하는 선(앞에 「[시행예정 — …]」 같은 꺾쇠 표기만 허용) — 설명 중간의 [인접 제도]는 본래 선
  return /^\s*(?:\[[^\]]*\]\s*)*\[인접 제도\]/.test(String(desc || ''));
}
// 「법령명 + 제N조」 → 그 조문을 근거로 삼는 주제 선(정렬됨). 정렬(Q2 (a)): ① 인접 선은 뒤로 ② 자기 조 인용 수 적은 선 먼저(#124) ③ weight 큰 선 먼저
function lawmapArticleHits(lawNode, key, nodes, edges) {
  var hits = [];
  (edges || []).forEach(function(e) {
    if (e.source_id !== lawNode.id && e.target_id !== lawNode.id) return;
    var otherId = e.source_id === lawNode.id ? e.target_id : e.source_id;
    var t = nodes.find(function(x) { return x.id === otherId; });
    if (t && t.node_type === 'topic' && lawmapDescCites(e.description, key, lawNode)) hits.push({ topic: t, edge: e, adj: lawmapIsAdjacent(e.description) });
  });
  hits.sort(function(a, b) {
    return (a.adj ? 1 : 0) - (b.adj ? 1 : 0) ||
      lawmapDescArticleCount(a.edge.description, lawNode) - lawmapDescArticleCount(b.edge.description, lawNode) ||
      (b.edge.weight || 0) - (a.edge.weight || 0);
  });
  return hits;
}
var _lawMapTopicDeg = null;   // {edges, nodes, deg:{노드 id: 주제 선 수}} — 관계도를 다시 받으면 배열이 바뀌어 새로 센다
function lawmapTopicDegree(nodeId, nodes, edges) {
  if (!_lawMapTopicDeg || _lawMapTopicDeg.edges !== edges || _lawMapTopicDeg.nodes !== nodes) {
    var isTopic = {}, deg = {};
    (nodes || []).forEach(function(n) { if (n.node_type === 'topic') isTopic[n.id] = true; });
    (edges || []).forEach(function(e) {
      if (isTopic[e.source_id] === isTopic[e.target_id]) return;
      var lid = isTopic[e.source_id] ? e.target_id : e.source_id;
      deg[lid] = (deg[lid] || 0) + 1;
    });
    _lawMapTopicDeg = { edges: edges, nodes: nodes, deg: deg };
  }
  return _lawMapTopicDeg.deg[nodeId] || 0;
}
// 약칭 법령명(「정보통신망법 46조」) — 노드를 못 찾았거나 찾은 것이 원문 없는 인용 스텁인데 주제 선이 0이면, 자문 인용 검증기의
// 약칭 규칙(CiteVerify.familyMatches — LAW_ALIASES·「약칭 시행령」)으로 주제 선 있는 노드를 다시 찾는다. 하나만 맞을 때만(Q4 (b)).
// 인용망 빌더가 「정보통신망법」 스텁을 매일 다시 만들어 데이터 정리로는 안 된다. CiteVerify가 없는 곳(사내 콘솔)은 종전 동작.
function lawmapAliasNode(lawName, nodes, edges) {
  if (typeof CiteVerify === 'undefined' || !CiteVerify || typeof CiteVerify.familyMatches !== 'function') return null;
  var c = (nodes || []).filter(function(n) {
    return n.node_type !== 'topic' && lawmapTopicDegree(n.id, nodes, edges) > 0 && CiteVerify.familyMatches(n.name, lawName);
  });
  if (c.length === 1) return c[0];
  // 둘 이상이면: 이름 끝 일치가 아니라 약칭 표로 맞은 것이 하나뿐일 때만 그것 — 「망법」은 끝 일치로 「재난안전통신망법」에도 걸린다
  var q = lmNormName(lawName);
  var byAlias = c.filter(function(n) { var k = lmNormName(n.name); return k !== q && k.slice(-q.length) !== q; });
  return byAlias.length === 1 ? byAlias[0] : null;
}
// 주제 이름 낱말 전체(소문자) — 더 긴 낱말 안에 든 짧은 낱말 판정용(Q3 ⓐ). 노드 배열이 바뀌면 다시 만든다.
var _lawMapTopicWordSet = null;
function lawmapTopicWordSet(nodes) {
  if (!_lawMapTopicWordSet || _lawMapTopicWordSet.nodes !== nodes) {
    var seen = {}, words = [];
    (nodes || []).forEach(function(n) {
      if (n.node_type !== 'topic') return;
      lawmapTopicWords(n.name).forEach(function(w) { var k = w.toLowerCase(); if (!seen[k]) { seen[k] = 1; words.push(k); } });
    });
    _lawMapTopicWordSet = { nodes: nodes, words: words };
  }
  return _lawMapTopicWordSet.words;
}
function lawmapWordShadowed(w, qns, words) {   // 질문에서 w가 나온 자리가 모두 더 긴 주제 낱말(W ⊃ w)의 출현 구간 안인가
  var spans = [], i, p;
  words.forEach(function(W) {
    if (W.length <= w.length || W.indexOf(w) === -1) return;
    for (p = qns.indexOf(W); p !== -1; p = qns.indexOf(W, p + 1)) spans.push([p, p + W.length]);
  });
  if (!spans.length) return false;
  for (p = qns.indexOf(w); p !== -1; p = qns.indexOf(w, p + 1)) {
    var at = p;
    if (!spans.some(function(s) { return at >= s[0] && at + w.length <= s[1]; })) return false;
  }
  return true;
}
// 관계도 질문 판정(화면 갱신 없음) — askLawMap과 tools_lawmap_match.js·tests/lawmap_desc.test.js가 같은 함수를 쓴다.
//  → {mode:'article', artQ, lawNode, via:'name'|'alias', hits} 또는 {mode:'topic', best, score, scored}
function lawmapMatchQuery(q, nodes, edges) {
  var artQ = lawmapParseArticleQuery(q);
  if (artQ) {
    var lawNode = lawmapNodeByName(nodes, artQ.law), via = 'name';
    if (!lawNode || (!lawNode.doc_name && lawmapTopicDegree(lawNode.id, nodes, edges) === 0)) {
      var al = lawmapAliasNode(artQ.law, nodes, edges);
      if (al) { lawNode = al; via = 'alias'; }
    }
    if (lawNode) return { mode: 'article', artQ: artQ, lawNode: lawNode, via: via, hits: lawmapArticleHits(lawNode, artQ.key, nodes, edges) };
    // 법령 노드가 관계망에 없으면 아래 일반 주제 매칭으로 (법령명 토큰은 매칭에서 제외됨)
  }
  // 양방향 매칭: ① 주제명의 핵심 단어가 질문에 실제로 들어있어야 함(질문 공백 제거 후 부분일치)
  //             ② 질문 키워드가 주제 설명에 들어가면 가점(동점 해소)
  //  법령명 토큰("전기통신사업법", "전파법 시행령")은 먼저 걷어낸다 — '통신사업'이 '전기통신사업법' 안에 부분일치하는 오탐 차단(#124)
  //  Q3 ⓐ 다른 주제의 더 긴 이름 낱말 안에만 나타난 짧은 낱말은 일치에서 뺀다(「통신시설」 ⊂ 「집적정보통신시설」)
  //  Q3 ⓑⓒ 동점이면 일치한 이름 낱말 길이 합 → 이름 낱말 중 일치 비율 → 목록 순(「데이터센터」 5 > 「AI」 2)
  var qStripped = q.replace(/(^|\s)[가-힣A-Za-z0-9·ㆍ]*(?:법|법률|시행령|시행규칙|규칙|고시)(?=\s|$|\d)/g, '$1 ');
  var qns = qStripped.replace(/\s+/g, '').toLowerCase();
  var kws = extractKeywords(q).filter(function(k) { return !LAWMAP_MATCH_STOP[k]; });
  var allWords = lawmapTopicWordSet(nodes);
  var best = null, bestScore = 0, bestLen = 0, bestRatio = 0, scored = [];
  (nodes || []).filter(function(n) { return n.node_type === 'topic'; }).forEach(function(n) {
    var words = lawmapTopicWords(n.name);
    var nameHits = words.filter(function(w) {
      var lw = w.toLowerCase();
      return qns.indexOf(lw) !== -1 && !lawmapWordShadowed(lw, qns, allWords);
    });
    if (nameHits.length === 0) return;   // 주제의 핵심 단어가 질문에 없으면 후보 아님(오탐 차단)
    var s = nameHits.length * 3;
    var desc = (n.description || '').toLowerCase();
    kws.forEach(function(k) { if (desc.indexOf(k.toLowerCase()) !== -1) s += 1; });
    var len = nameHits.reduce(function(a, w) { return a + w.length; }, 0), ratio = nameHits.length / words.length;
    scored.push({ node: n, score: s, len: len, ratio: ratio, nameHits: nameHits });
    if (s > bestScore || (best && s === bestScore && (len > bestLen || (len === bestLen && ratio > bestRatio)))) {
      best = n; bestScore = s; bestLen = len; bestRatio = ratio;
    }
  });
  return { mode: 'topic', best: best, score: bestScore, scored: scored };
}
function lawmapGoTopic(topicId, nodeId) {   // 상태줄의 "다른 주제" 버튼 — 주제 전환 후 같은 법령 카드 유지
  var sel = document.getElementById('lawmap-topic-select');
  if (sel) sel.value = topicId;
  renderLawMapGraph(topicId);
  showLawMapNodeDetail(nodeId || topicId);
}

// ── AI 호출 공통 (비스트리밍·짧은 JSON) ──
var LAWMAP_GEN_SYSTEM ='당신은 한국 전파·통신 법령 체계 전문가입니다. 질문 주제와 관련된 법령(법률·시행령·시행규칙·고시)과 타 분야 법령(세법 등)까지 포함해 관계도를 JSON으로만 출력합니다. 형식: {"topic":"주제명(2~12자)","description":"주제 한줄 설명","relations":[{"law":"법령 정식명칭","type":"law|decree|rules|notice|etc","relation":"주제와의 관계 한줄","basis":"제N조 등 근거 조문","law_desc":"법령 한줄 설명"}]} — JSON 외 텍스트 금지. relations 최대 8개. basis는 제공된 참고 원문에서 실제로 확인한 조문 번호("제N조", "제N조의M")만 적고, 조문을 특정할 수 없는 법령은 relations에서 빼세요(저장 전에 원문과 대조하므로 없는 조문은 버려집니다). relation은 "관련"·"관련 조문" 같은 일반어 대신 그 조문이 무엇을 규정하는지 한 줄로 쓰세요.';

async function callLawmapAI(userMsg) {
  var cfg = getConfig();
  if (!aiReady()) throw new Error(aiGateMsg());
  var res = await claudeFetch({
    site: 'lawmap_ai',
    method: 'POST',
    // thinking:disabled — Sonnet 5 적응형 추론이 첫 블록을 thinking으로 만들어 비스트리밍 파싱이 깨지는 함정 회피 (지침 do-not)
    body: JSON.stringify({ model: 'claude-sonnet-5', max_tokens: 2500, thinking: { type: 'disabled' }, system: LAWMAP_GEN_SYSTEM, messages: [{ role: 'user', content: userMsg }] })
  });
  if (!res.ok) {
    var err = await res.json().catch(function() { return {}; });
    throw new Error((err.error && err.error.message) || ('API 오류 HTTP ' + res.status));
  }
  var data = await res.json();
  // content[0] 가정 금지 — text 블록을 찾아 사용
  var tb = (data.content || []).find(function(b) { return b.type === 'text'; });
  var text = tb ? tb.text : '';
  var m = text.match(/\{[\s\S]*\}/);
  if (!m) throw new Error('AI 응답에서 JSON을 찾지 못했습니다');
  return JSON.parse(m[0]);
}

/** 'AI로 관계도 생성' 버튼 — 관리자에게만(#141).
 *  종전에는 비관리자에게 "관리자에게 요청해 주세요"라는 문구만 띄웠는데,
 *  ① 로그아웃 상태에서도 같은 문구가 떠 본인이 관리자인데 요청하라는 말로 읽혔고
 *  ② '요청'이라 해 놓고 요청할 방법이 없었다(운영자 지적 2026-09-14).
 *  → 관리자에겐 생성 버튼, 그 외 **모두에게**(비로그인 포함) 요청 버튼을 준다. */
function _lawmapGenBtnHtml() {
  if (typeof isAdminUser === 'function' && isAdminUser()) {
    return '<button class="btn btn-primary" style="font-size:11px;padding:2px 10px" onclick="generateLawMapTopic()"><i class="ti ti-sparkles"></i> AI로 관계도 생성 (1회 과금)</button>';
  }
  return '<button class="btn" style="font-size:11px;padding:2px 10px" onclick="lawmapRequestTopic()"><i class="ti ti-send"></i> 관계도 추가 요청</button>';
}

/** 관계도 추가 요청 — 주제·사유를 남기면 '검토 대기'에 쌓이고 운영자 봇으로 알림이 간다.
 *  **로그인 없이도 보낼 수 있다**(운영자 지시 2026-09-14 — 열람이 공개인데 요청만 막을 이유가 없다).
 *  비로그인 요청은 created_by=null로 들어가고, RLS(lawmap_proposals_ins_anon)가 넣을 수 있는 모양을
 *  못 박고 트리거(limit_anon_lawmap_request)가 시간당 10건·대기 20건으로 막는다.
 *  알림은 DB 트리거(notify_lawmap_request)가 보낸다 — 브라우저는 봇 토큰을 모른다. */
async function lawmapRequestTopic() {
  if (!sb) { setLawMapStatus('⚠️ Supabase 연결이 필요합니다'); return; }
  var q = (document.getElementById('lawmap-q') || {}).value || '';
  var topic = (prompt('어떤 주제의 관계도가 필요하신가요? (2~30자)', String(q).trim().slice(0, 30)) || '').trim();
  if (!topic) return;
  if (topic.length < 2 || topic.length > 30) { alert('주제는 2~30자로 적어 주세요.'); return; }
  var why = (prompt('왜 필요한지 한 줄로 적어 주세요 (선택)', '') || '').trim().slice(0, 300);
  var row = { origin: 'request', topic: topic, question: why || null,
              description: null, relations: [], gate: [], status: 'pending' };
  if (currentUser) {
    row.created_by = currentUser.id;
    row.requester = ((currentProfile && currentProfile.name) || currentUser.email || '').slice(0, 40);
  } else {
    // 비로그인: 누구인지 알 길이 없으므로 자기 기재를 받되, 운영자에게는 '미확인'으로 표시된다.
    var who = (prompt('누구신지 알려주시면 회신에 도움이 됩니다 (선택 · 이름/소속)', '') || '').trim().slice(0, 40);
    row.created_by = null;
    row.requester = who || null;
  }
  setLawMapStatus('요청 보내는 중…');
  var ins = await sb.from('lawmap_proposals').insert(row);
  if (ins.error) { setLawMapStatus('⚠️ 요청 실패: ' + lmEsc(ins.error.message)); return; }
  if (typeof refreshLawmapPendingBadge === 'function') refreshLawmapPendingBadge();
  setLawMapStatus('✅ <b>' + lmEsc(topic) + '</b> 추가 요청을 보냈습니다 — 운영자에게 알림이 갔고, 검토 후 관계도에 반영됩니다');
}

async function generateLawMapTopic() {
  var input = document.getElementById('lawmap-q');
  var q = (input && input.value || '').trim();
  if (!q) return;
  if (typeof isAdminUser !== 'function' || !isAdminUser()) { alert('이 기능은 관리자만 사용할 수 있습니다.'); return; }
  setLawMapStatus('🤖 RAG 근거 수집 + AI 생성 중… (20~40초)');
  try {
    var chunks = await searchKeywords(q);
    var ctx = (chunks || []).slice(0, 8).map(function(c) {
      return '[' + c.doc_name + (c.article_no ? ' ' + c.article_no : '') + ']\n' + (c.content || '').slice(0, 500);
    }).join('\n\n');
    var existingTopics = _lawMapNodes.filter(function(n) { return n.node_type === 'topic'; }).map(function(n) { return n.name; });
    var userMsg = '질문: ' + q +
      '\n\n기존 주제명 목록(같은 의미가 있으면 그대로 재사용): ' + (existingTopics.join(', ') || '(없음)') +
      (ctx ? '\n\n[참고 법령 원문]\n' + ctx : '');
    var data = await callLawmapAI(userMsg);
    // 즉석 생성도 정식 관계도에 바로 넣지 않고 검토 대기로(#147, 2026-09-06 결정 "한 번 생성=확정 아님") — 카드에서 수정·보강 후 승인
    var res = await submitLawmapProposal(data, 'generate', q);
    var okN = ((res && res.gate) || []).filter(function(g) { return g.ok; }).length;
    setLawMapStatus('📝 제안 생성 — 주제 "' + lmEsc(data.topic) + '" 관계 ' + ((data.relations || []).length) + '건(조문 확인 ' + okN + '건). 아래 검토 대기 카드에서 수정·보강 후 승인하세요.');
    await loadLawmapProposals(true);
  } catch(e) {
    setLawMapStatus('⚠️ 생성 실패: ' + lmEsc(e && e.message ? e.message : e));
  }
}

// ════════════════════════════════════════════
//  법령 관계도 — AI 연결 "제안 → 관리자 승인" (#147, 2026-09-09 · 결정은 2026-09-06)
//  AI가 만드는 연결(자문 말미 <lawmap>, 즉석 생성, 보강)은 lawmap_proposals에 검토 대기로 쌓이고,
//  관리자가 관계도 탭 "검토 대기 N건" 카드에서 수정·AI 보강·기각·승인한다. 승인 = saveLawmapData(관문 포함).
//  이슈맵의 제안·승인과 같은 구조. 관문은 "조문이 원문에 있는가"까지만 보므로 근거 적합성·문서 실존·문안은 사람이 본다.
// ════════════════════════════════════════════
var _lawmapProposals = [];
var LAWMAP_REL_TYPES = ['law', 'decree', 'rules', 'notice', 'etc'];

/** 관문 검사만(저장 없음) — 관계별 {law, ok, reason, tag}. DB 조회뿐, AI 비용 0. */
async function lawmapGateCheck(relations) {
  var out = [];
  for (var i = 0; i < (relations || []).length; i++) {
    var rel = relations[i];
    if (!rel || !rel.law) { out.push({ law: '', ok: false, reason: '법령명 없음', tag: '' }); continue; }
    var chk;
    try { chk = await lawmapVerifyRelation(rel); }
    catch(e) { chk = { ok: false, reason: '검증 오류(' + (e && e.message ? e.message : e) + ')' }; }
    out.push({ law: rel.law, ok: !!chk.ok, reason: chk.reason || '', tag: chk.tag || '' });
  }
  return out;
}

/** 제안 제출 — 승인자·관리자 공통. 반환 {id, gate}. */
async function submitLawmapProposal(data, origin, question) {
  if (!sb || !aiReady() || !currentUser) throw new Error('로그인·승인이 필요합니다');
  var rels = (data.relations || []).slice(0, 10).filter(function(r) { return r && r.law; }).map(function(r) {
    return { law: String(r.law || '').trim(), type: LAWMAP_REL_TYPES.indexOf(r.type) >= 0 ? r.type : guessLawNodeType(String(r.law || '')),
             relation: String(r.relation || '').trim(), basis: String(r.basis || '').trim(), law_desc: String(r.law_desc || '').trim() };
  });
  if (!rels.length) throw new Error('관계가 없습니다');
  var gate = await lawmapGateCheck(rels);
  var row = {
    origin: origin || 'advisory',
    question: String(question || '').slice(0, 500),
    topic: String(data.topic || '').trim().slice(0, 60),
    description: data.description ? String(data.description).slice(0, 300) : null,
    relations: rels,
    gate: gate,
    requester: (currentProfile && currentProfile.name) || (currentUser && currentUser.email) || null,
    created_by: currentUser.id
  };
  var r = await sb.from('lawmap_proposals').insert(row).select('id').single();
  if (r.error) throw new Error(r.error.message);
  return { id: r.data.id, gate: gate };
}

/** 관리자: 검토 대기 건수 배지 */
async function refreshLawmapPendingBadge() {
  var btn = document.getElementById('lawmap-pending-btn');
  if (!btn || !sb) return;
  if (!isAdminUser()) { btn.style.display = 'none'; return; }
  try {
    var r = await sb.from('lawmap_proposals').select('id', { count: 'exact', head: true }).eq('status', 'pending');
    var n = r.count || 0;
    btn.style.display = 'inline-flex';
    btn.innerHTML = '<i class="ti ti-inbox"></i> 검토 대기 ' + n + '건';
    btn.style.fontWeight = n ? '700' : '';
    var panel = document.getElementById('lawmap-proposals');
    if (!n && panel && panel.style.display !== 'none') panel.style.display = 'none';
  } catch(e) { console.warn('검토 대기 건수 조회 실패:', e); }
}

async function toggleLawmapProposals() {
  var panel = document.getElementById('lawmap-proposals');
  if (!panel) return;
  if (panel.style.display !== 'none') { panel.style.display = 'none'; return; }
  await loadLawmapProposals(true);
}

async function loadLawmapProposals(show) {
  var panel = document.getElementById('lawmap-proposals');
  if (!panel || !sb || !isAdminUser()) return;
  if (show) panel.style.display = '';
  panel.innerHTML = '<div style="font-size:12px;color:var(--text-secondary);padding:10px">검토 대기 제안을 불러오는 중…</div>';
  // 카드 머리의 「기존 주제 · 선 N개」 표시는 관계도 전체 노드·선으로 정한다 — 아직 안 받았으면 먼저 받는다(실패해도 표시만 빠짐)
  if (!_lawMapLoaded) { try { await loadLawMap(); } catch(e) {} }
  var r = await sb.from('lawmap_proposals').select('*').eq('status', 'pending').order('created_at', { ascending: false }).limit(50);
  if (r.error) { panel.innerHTML = '<div style="font-size:12px;color:#c0392b;padding:10px">불러오기 실패: ' + lmEsc(r.error.message) + '</div>'; return; }
  _lawmapProposals = r.data || [];
  refreshLawmapPendingBadge();
  if (!_lawmapProposals.length) { panel.innerHTML = '<div style="font-size:12px;color:var(--text-secondary);padding:10px">검토 대기 중인 제안이 없습니다.</div>'; return; }
  panel.innerHTML = _lawmapProposals.map(_lawmapProposalCardHtml).join('');
}

var LAWMAP_ORIGIN_LABEL = { advisory: 'AI 자문 답변', generate: 'AI로 관계도 생성', enrich: 'AI 보강', request: '추가 요청', review: '관계도 검토' };

function _lawmapGateBadge(g) {
  if (!g) return '<span style="font-size:10px;color:var(--text-muted)">미검사</span>';
  if (g.ok && !g.tag) return '<span style="font-size:10px;color:#15803d;font-weight:600">조문 확인 ✓</span>';
  if (g.ok && g.tag) return '<span style="font-size:10px;color:#b45309;font-weight:600" title="' + lmEsc(g.reason) + '">KB 미보유 — 법제처 확인 필요</span>';
  return '<span style="font-size:10px;color:#b91c1c;font-weight:600">' + lmEsc(g.reason || '조문 미확인') + '</span>';
}

/** 제안 주제가 이미 있는 주제인지 — 승인(saveLawmapData)이 이름 그대로 같은 주제 노드를 찾으므로 같은 기준(앞뒤 공백만 무시).
 *  관계도 데이터를 아직 못 받았으면 빈 문자열(표시 생략). */
function _lawmapProposalTopicBadge(p, rels) {
  if (!_lawMapLoaded || !_lawMapNodes.length) return '';
  var name = String(p.topic || '').trim();
  var t = _lawMapNodes.find(function(n) { return n.name === name && n.node_type === 'topic'; });
  var sty = 'font-size:10px;font-weight:700;padding:0 6px;border-radius:4px;';
  if (!t) {
    return '<span title="승인하면 이 이름으로 주제가 새로 만들어집니다" style="' + sty + 'color:#b45309;border:1px solid #b45309">새 주제</span>';
  }
  var linked = {};
  _lawMapEdges.forEach(function(e) {
    if (e.source_id === t.id) linked[e.target_id] = 1;
    else if (e.target_id === t.id) linked[e.source_id] = 1;
  });
  var have = Object.keys(linked).length;
  var newN = rels.filter(function(r) {
    var ln = _lawMapNodes.find(function(n) { return n.name === String(r.law || '').trim() && n.node_type !== 'topic'; });
    return !(ln && linked[ln.id]);
  }).length;
  return '<span title="이미 있는 주제에 선을 더하는 제안입니다 — 승인해도 주제는 새로 생기지 않습니다(주제 칸 글자를 바꾸면 새 주제가 됩니다)" style="' + sty + 'color:#15803d;border:1px solid #15803d">기존 주제 · 선 ' + have + '개 + 새 선 ' + newN + '개</span>';
}

function _lawmapProposalCardHtml(p) {
  var rels = Array.isArray(p.relations) ? p.relations : [];
  var gate = Array.isArray(p.gate) ? p.gate : [];
  var when = (p.created_at || '').slice(0, 16).replace('T', ' ');
  var typeSel = function(cur, idx) {
    var labels = { law: '법률', decree: '시행령', rules: '시행규칙', notice: '고시', etc: '기타' };
    return '<select data-pid="' + p.id + '" data-idx="' + idx + '" data-field="type" style="font-size:11px;padding:2px 4px">' +
      LAWMAP_REL_TYPES.map(function(t) { return '<option value="' + t + '"' + (t === cur ? ' selected' : '') + '>' + labels[t] + '</option>'; }).join('') + '</select>';
  };
  var inp = function(field, val, idx, w) {
    return '<input data-pid="' + p.id + '" data-idx="' + idx + '" data-field="' + field + '" value="' + lmEsc(val || '') + '" style="width:' + w + ';font-size:11px;padding:3px 5px;border:0.5px solid var(--border-mid);border-radius:4px;background:var(--bg-secondary);color:var(--text-primary)">';
  };
  var rows = rels.map(function(r, i) {
    return '<tr id="lmp-row-' + p.id + '-' + i + '" style="border-top:0.5px solid var(--border)">' +
      '<td style="padding:4px">' + inp('law', r.law, i, '190px') + '</td>' +
      '<td style="padding:4px">' + typeSel(r.type, i) + '</td>' +
      '<td style="padding:4px">' + inp('relation', r.relation, i, '220px') + '</td>' +
      '<td style="padding:4px">' + inp('basis', r.basis, i, '120px') + '</td>' +
      '<td style="padding:4px;white-space:nowrap">' + _lawmapGateBadge(gate[i]) + '</td>' +
      '<td style="padding:4px"><span onclick="lawmapProposalRemoveRel(\'' + p.id + '\',' + i + ')" title="이 관계 제외" style="cursor:pointer;color:var(--text-muted)">✕</span></td>' +
    '</tr>';
  }).join('');
  return '<div class="card" id="lmp-card-' + p.id + '" style="cursor:default;padding:12px 14px;margin-bottom:10px">' +
    '<div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:6px">' +
      '<span style="font-size:10px;font-weight:700;color:#6366f1;border:1px solid #6366f1;padding:0 6px;border-radius:4px">' + lmEsc(LAWMAP_ORIGIN_LABEL[p.origin] || p.origin) + '</span>' +
      _lawmapProposalTopicBadge(p, rels) +
      '<span style="font-size:11px;color:var(--text-muted)">' + lmEsc(when) + ' · ' + lmEsc(p.requester || '') + '</span>' +
      '<span style="margin-left:auto;font-size:11px;color:var(--text-muted)">관계 ' + rels.length + '건 · 조문 확인 ' + gate.filter(function(g) { return g && g.ok && !g.tag; }).length + '건</span>' +
    '</div>' +
    (p.question ? '<div style="font-size:11px;color:var(--text-secondary);margin-bottom:6px">질문: ' + lmEsc(p.question.slice(0, 160)) + '</div>' : '') +
    '<div style="display:flex;gap:8px;align-items:center;margin-bottom:6px;flex-wrap:wrap">' +
      '<span style="font-size:12px;font-weight:700">주제</span>' + inp('topic', p.topic, -1, '180px') +
      '<span style="font-size:12px;font-weight:700">설명</span>' + inp('description', p.description, -1, '360px') +
    '</div>' +
    '<div style="overflow-x:auto"><table style="border-collapse:collapse;font-size:11px;width:100%"><thead><tr style="color:var(--text-muted)"><th style="text-align:left;padding:4px">법령</th><th style="text-align:left;padding:4px">구분</th><th style="text-align:left;padding:4px">관계 설명</th><th style="text-align:left;padding:4px">근거 조문</th><th style="text-align:left;padding:4px">관문</th><th></th></tr></thead><tbody>' + rows + '</tbody></table></div>' +
    '<div style="display:flex;gap:8px;margin-top:10px;flex-wrap:wrap;align-items:center">' +
      '<button class="btn btn-primary" style="font-size:11px;padding:3px 12px" onclick="lawmapProposalApprove(\'' + p.id + '\')"><i class="ti ti-check"></i> 승인 (수정 내용 반영)</button>' +
      '<button class="btn" style="font-size:11px;padding:3px 10px" onclick="lawmapProposalEnrich(\'' + p.id + '\')" title="Sonnet 1회 — 빠진 법령·관계를 제안에 추가(승인 전)"><i class="ti ti-sparkles"></i> AI로 보강</button>' +
      '<button class="btn" style="font-size:11px;padding:3px 10px" onclick="lawmapProposalRecheck(\'' + p.id + '\')" title="수정한 법령명·조문으로 관문 재검사(비용 0)"><i class="ti ti-refresh"></i> 관문 재검사</button>' +
      '<button class="btn" style="font-size:11px;padding:3px 10px;color:#b91c1c" onclick="lawmapProposalReject(\'' + p.id + '\')"><i class="ti ti-x"></i> 기각</button>' +
      '<span id="lmp-note-' + p.id + '" style="font-size:11px;color:var(--text-secondary)"></span>' +
    '</div>' +
  '</div>';
}

/** 카드의 현재 입력값을 {topic, description, relations}로 모은다(✕로 뺀 행은 제외). */
function _lawmapProposalCollect(pid) {
  var card = document.getElementById('lmp-card-' + pid);
  var p = _lawmapProposals.find(function(x) { return x.id === pid; });
  if (!card || !p) return null;
  var get = function(idx, field) { var el = card.querySelector('[data-idx="' + idx + '"][data-field="' + field + '"]'); return el ? el.value.trim() : ''; };
  var rels = [];
  (p.relations || []).forEach(function(r, i) {
    var row = document.getElementById('lmp-row-' + pid + '-' + i);
    if (!row || row.dataset.removed === '1') return;
    var law = get(i, 'law'); if (!law) return;
    rels.push({ law: law, type: get(i, 'type') || r.type, relation: get(i, 'relation'), basis: get(i, 'basis'), law_desc: r.law_desc || '' });
  });
  return { topic: get(-1, 'topic') || p.topic, description: get(-1, 'description') || p.description || '', relations: rels };
}

function lawmapProposalRemoveRel(pid, idx) {
  var row = document.getElementById('lmp-row-' + pid + '-' + idx);
  if (!row) return;
  row.dataset.removed = row.dataset.removed === '1' ? '0' : '1';
  row.style.opacity = row.dataset.removed === '1' ? '0.35' : '';
  row.style.textDecoration = row.dataset.removed === '1' ? 'line-through' : '';
}

function _lmpNote(pid, html) { var el = document.getElementById('lmp-note-' + pid); if (el) el.innerHTML = html; }

/** 수정한 값으로 관문 재검사 → 제안 행 갱신 → 카드 다시 그림 */
async function lawmapProposalRecheck(pid) {
  if (!isAdminUser()) return;
  var data = _lawmapProposalCollect(pid); if (!data) return;
  _lmpNote(pid, '관문 재검사 중…');
  var gate = await lawmapGateCheck(data.relations);
  var u = await sb.from('lawmap_proposals').update({ topic: data.topic, description: data.description || null, relations: data.relations, gate: gate }).eq('id', pid);
  if (u.error) { _lmpNote(pid, '저장 실패: ' + lmEsc(u.error.message)); return; }
  await loadLawmapProposals(true);
}

/** 승인 — 카드의 수정 내용으로 saveLawmapData(관문 포함) → 정식 관계도 반영 */
async function lawmapProposalApprove(pid) {
  if (!isAdminUser()) { alert('관리자만 승인할 수 있습니다.'); return; }
  var data = _lawmapProposalCollect(pid); if (!data) return;
  if (!data.relations.length) { alert('남은 관계가 없습니다. 기각하거나 관계를 되살려 주세요.'); return; }
  _lmpNote(pid, '승인 처리 중… 원문 대조 후 관계도에 반영합니다');
  try {
    var res = await saveLawmapData({ topic: data.topic, description: data.description, relations: data.relations }, 'ai');
    var savedN = (res.saved || []).length;
    var u = await sb.from('lawmap_proposals').update({
      status: 'approved', decided_at: new Date().toISOString(), decided_by: currentUser.id,
      topic: data.topic, description: data.description || null, relations: data.relations,
      result: { topicId: res.topicId || null, saved: (res.saved || []).map(function(r) { return r.law; }), skipped: res.skipped || [] }
    }).eq('id', pid);
    if (u.error) throw new Error(u.error.message);
    await loadLawMap(true);
    if (res.topicId) {
      var sel = document.getElementById('lawmap-topic-select');
      if (sel) sel.value = res.topicId;
      renderLawMapGraph(res.topicId);
      showLawMapNodeDetail(res.topicId);
    }
    setLawMapStatus('✅ 승인 — 원문 대조 통과 ' + savedN + '건 관계도 반영' + lawmapSkipNote(res.skipped));
    await loadLawmapProposals(true);
  } catch(e) {
    _lmpNote(pid, '승인 실패: ' + lmEsc(e && e.message ? e.message : e));
  }
}

async function lawmapProposalReject(pid) {
  if (!isAdminUser()) return;
  var reason = prompt('기각 사유(선택)');
  if (reason === null) return;
  var u = await sb.from('lawmap_proposals').update({ status: 'rejected', decided_at: new Date().toISOString(), decided_by: currentUser.id, decision_note: reason || null }).eq('id', pid);
  if (u.error) { _lmpNote(pid, '기각 실패: ' + lmEsc(u.error.message)); return; }
  await loadLawmapProposals(true);
}

/** AI 보강(승인 전) — 제안의 관계 목록을 보여주고 빠진 법령·관계만 받아 카드에 합친다. Sonnet 1회(관리자 한도). */
async function lawmapProposalEnrich(pid) {
  if (!isAdminUser()) return;
  var data = _lawmapProposalCollect(pid); if (!data) return;
  _lmpNote(pid, '🔄 AI 보강 중… (20~40초, 1회 과금)');
  try {
    var curLines = data.relations.map(function(r) { return data.topic + ' → ' + r.law + ' : ' + (r.relation || '') + (r.basis ? ' (' + r.basis + ')' : ''); }).join('\n');
    var chunks = await searchKeywords(data.topic);
    var ctx = (chunks || []).slice(0, 6).map(function(c) {
      return '[' + c.doc_name + (c.article_no ? ' ' + c.article_no : '') + ']\n' + (c.content || '').slice(0, 400);
    }).join('\n\n');
    var userMsg = '주제 "' + data.topic + '"의 현재 제안 관계:\n' + (curLines || '(없음)') +
      '\n\n위 목록에서 빠진 관련 법령·관계만 추가로 제시하세요. topic은 반드시 "' + data.topic + '" 그대로 사용하고, 이미 있는 법령은 relations에 넣지 마세요. 정의·목적 조항은 근거로 쓰지 마세요.' +
      (ctx ? '\n\n[참고 법령 원문]\n' + ctx : '');
    var more = await callLawmapAI(userMsg);
    var have = {}; data.relations.forEach(function(r) { have[r.law.replace(/\s+/g, '')] = 1; });
    var added = (more.relations || []).filter(function(r) { return r && r.law && !have[String(r.law).replace(/\s+/g, '')]; }).slice(0, 8).map(function(r) {
      return { law: String(r.law).trim(), type: LAWMAP_REL_TYPES.indexOf(r.type) >= 0 ? r.type : guessLawNodeType(String(r.law)), relation: String(r.relation || '').trim(), basis: String(r.basis || '').trim(), law_desc: String(r.law_desc || '').trim() };
    });
    var rels = data.relations.concat(added);
    var gate = await lawmapGateCheck(rels);
    var u = await sb.from('lawmap_proposals').update({ topic: data.topic, description: data.description || null, relations: rels, gate: gate }).eq('id', pid);
    if (u.error) throw new Error(u.error.message);
    await loadLawmapProposals(true);
    setLawMapStatus('✨ 보강 — 관계 ' + added.length + '건 추가 제안(승인 전). 카드에서 확인 후 승인하세요.');
  } catch(e) {
    _lmpNote(pid, '보강 실패: ' + lmEsc(e && e.message ? e.message : e));
  }
}

// ── 저장 전 검증 관문 (2026-09-05, 배경역사 #123) ──
//  AI가 준 근거 조문이 KB 원문(document_chunks)에 실제로 있는 관계만 새 엣지로 저장한다.
//  2026-09-05 전수 검증에서 주제 엣지 356건 중 214건이 조문 오류·자리표시였고, 그 주범이 여기서
//  검증 없이 저장된 ai 엣지였다. 규칙: 문서 있음+조문 있음 → 저장 / 문서 있음+조문 없음(또는 조문 자체가
//  없음) → 저장 안 함 / 문서가 KB에 없음 → '[원문 KB 미보유 — 미검증]' 꼬리표를 달아 저장(등재 후보로 남김).
//  검증 자체가 실패하면 저장하지 않는다(fail-closed) — 사유는 상태줄·콘솔에 남긴다.
var LAWMAP_UNVERIFIED_TAG = '[원문 KB 미보유 — 미검증]';
function lmNormName(s) { return String(s || '').replace(/\.(pdf|md)$/i, '').replace(/[ㆍ·\s]/g, ''); }   // 가운뎃점 두 표기(·/ㆍ)·공백 무시
async function lawmapFindDoc(lawName) {
  var name = String(lawName || '').trim();
  if (!name || !sb) return null;
  var variants = [name];
  if (name.indexOf('·') >= 0) variants.push(name.replace(/·/g, 'ㆍ'));
  if (name.indexOf('ㆍ') >= 0) variants.push(name.replace(/ㆍ/g, '·'));
  var nrm = lmNormName(name);
  for (var i = 0; i < variants.length; i++) {
    var pats = [variants[i] + '%', '%' + variants[i] + '(%'];   // 뒤쪽은 "(소관부처) 고시명(…)"처럼 부처 접두가 붙은 문서
    for (var p = 0; p < pats.length; p++) {
      var r = await sb.from('document_chunks').select('doc_name').ilike('doc_name', pats[p]).limit(30);
      if (r.error) throw new Error(r.error.message || 'document_chunks 조회 실패');
      // 이름 바로 뒤가 '(' 또는 끝인 문서만('전파법'이 '전파법 시행령'에 붙지 않게), 여러 판이면 최신(문자열 최대)
      var ok = (r.data || []).map(function(x) { return x.doc_name; }).filter(function(d) {
        var nd = lmNormName(d).replace(/^\([^)]*\)/, '');
        return nd === nrm || nd.indexOf(nrm + '(') === 0;
      });
      if (ok.length) return ok.sort().pop();
    }
  }
  return null;
}
async function lawmapDocHasArticles(docName) {
  var r = await sb.from('document_chunks').select('id').eq('doc_name', docName).not('article_no', 'is', null).limit(1);
  if (r.error) throw new Error(r.error.message);
  return !!(r.data && r.data.length);
}
async function lawmapArticleExists(docName, wants) {
  // article_no는 문서마다 '제19조(…)'/'19조(…)' 두 형태 — 양쪽 매칭 (노드 카드 lawmapArtNoMatch와 같은 규칙)
  var ors = [];
  wants.forEach(function(w) {
    ors.push('article_no.eq.' + w, 'article_no.eq.제' + w, 'article_no.ilike."' + w + '(%"', 'article_no.ilike."제' + w + '(%"');
  });
  var r = await sb.from('document_chunks').select('id').eq('doc_name', docName).or(ors.join(',')).limit(1);
  if (r.error) throw new Error(r.error.message);
  return !!(r.data && r.data.length);
}
async function lawmapVerifyRelation(rel) {
  var doc = await lawmapFindDoc(rel.law);
  if (!doc) return { ok: true, tag: LAWMAP_UNVERIFIED_TAG, reason: 'KB 미보유' };
  var w = lawmapArtNums(rel.basis || '');
  if (!w.wants.length) {
    var hasArt = await lawmapDocHasArticles(doc);
    return hasArt ? { ok: false, reason: '근거 조문 번호 없음' } : { ok: true, tag: '', reason: '조문 체계 없는 문서' };
  }
  var found = await lawmapArticleExists(doc, w.wants);
  return found ? { ok: true, tag: '' } : { ok: false, reason: '제' + w.wants[0] + ' 원문에 없음' };
}
function lawmapSkipNote(skipped) {
  if (!skipped || !skipped.length) return '';
  return ' · <span style="color:#b45309">저장 제외 ' + skipped.length + '건: ' +
    skipped.map(function(s) { return lmEsc(s.law) + '(' + lmEsc(s.reason) + ')'; }).join(', ') + '</span>';
}

// ── 저장 (병합 원칙: 기존 노드·엣지 절대 삭제 안 함 — 신규만 추가, 재확인 엣지는 weight+1) ──
//  반환 { topicId, saved:[검증 통과 관계], skipped:[{law, reason}] } — 검증 통과 관계가 없고 주제도 없으면 빈 주제를 만들지 않음
async function saveLawmapData(data, src) {
  if (!sb || !data || !data.topic || !Array.isArray(data.relations)) return {};
  src = src || 'ai';
  // 기존 노드는 이름 길이와 무관하게 찾는다 — 60자 상한은 새로 만들 때만(긴 협정·고시 노드가 이미 있으면 승인 시 선이 소리 없이 빠지던 것, #273-보론3)
  var LAWMAP_NODE_NAME_MAX = 60;
  async function getOrCreateNode(name, type, desc) {
    name = String(name || '').trim();
    if (!name) return null;
    var ex = await sb.from('law_graph_nodes').select('id,description').eq('name', name).maybeSingle();
    if (ex.data && ex.data.id) {
      if (desc && !ex.data.description) {
        try { await sb.from('law_graph_nodes').update({ description: desc }).eq('id', ex.data.id); } catch(e) {}
      }
      return ex.data.id;
    }
    if (name.length > LAWMAP_NODE_NAME_MAX) return null;
    var ins =await sb.from('law_graph_nodes').insert({ name: name, node_type: type, description: desc || null, source: src }).select('id').single();
    if (ins.error) {
      // unique 충돌(동시 생성) 시 재조회
      var again = await sb.from('law_graph_nodes').select('id').eq('name', name).maybeSingle();
      return (again.data && again.data.id) || null;
    }
    return ins.data.id;
  }
  var validTypes = { law:1, decree:1, rules:1, notice:1, etc:1 };
  var rels = data.relations.slice(0, 10).filter(function(r) { return r && r.law; });
  // 저장 전 검증 관문(#123): 근거 조문이 KB 원문에 실제로 있는 관계만 통과
  var verified = [], skipped = [];
  for (var v = 0; v < rels.length; v++) {
    var chk;
    try { chk = await lawmapVerifyRelation(rels[v]); }
    catch(e) { chk = { ok: false, reason: '검증 오류(' + (e && e.message ? e.message : e) + ')' }; }
    if (chk.ok) { rels[v]._tag = chk.tag || ''; verified.push(rels[v]); }
    else skipped.push({ law: rels[v].law, reason: chk.reason || '조문 미확인' });
  }
  if (skipped.length) console.warn('관계도 저장 제외(조문 미확인):', skipped);
  var topicName = String(data.topic || '').trim();
  var exT = await sb.from('law_graph_nodes').select('id').eq('name', topicName).eq('node_type', 'topic').maybeSingle();
  if (!verified.length && !(exT.data && exT.data.id)) return { saved: [], skipped: skipped };
  var topicId = await getOrCreateNode(topicName, 'topic', data.description || null);
  if (!topicId) return { saved: [], skipped: skipped };
  var saved = [];
  for (var i = 0; i < verified.length; i++) {
    var rel = verified[i];
    var t = validTypes[rel.type] ? rel.type : guessLawNodeType(String(rel.law));
    var lawId = await getOrCreateNode(rel.law, t, rel.law_desc || null);
    if (!lawId) {
      skipped.push({ law: rel.law, reason: String(rel.law).trim().length > LAWMAP_NODE_NAME_MAX ? '노드 이름 60자 초과(신규 생성 불가)' : '노드 저장 실패' });
      continue;
    }
    if (lawId === topicId) continue;
    var desc = (rel.relation || '관련') + (rel.basis ? ' (' + rel.basis + ')' : '') + (rel._tag ? ' ' + rel._tag : '');
    var exE = await sb.from('law_graph_edges').select('id,weight').eq('source_id', topicId).eq('target_id', lawId).eq('relation_type', '근거').maybeSingle();
    if (exE.data && exE.data.id) {
      try { await sb.from('law_graph_edges').update({ weight: (exE.data.weight || 1) + 1 }).eq('id', exE.data.id); } catch(e) {}
    } else {
      try { await sb.from('law_graph_edges').insert({ source_id: topicId, target_id: lawId, relation_type: '근거', description: desc, source: src, weight: 1 }); } catch(e) { console.warn('엣지 저장 실패(계속):', e); }
    }
    saved.push(rel);
  }
  return { topicId: topicId, saved: saved, skipped: skipped };
}

// ── AI 보강: 현재 주제 그래프를 통째로 보여주고 "빠진 관계만" 추가 (기존 유지) ──
async function enrichLawMapTopic() {
  var topic = _lawMapFocusId ? _lawMapNodes.find(function(n) { return n.id === _lawMapFocusId; }) : null;
  if (!topic || topic.node_type !== 'topic') { setLawMapStatus('주제를 먼저 선택하세요'); return; }
  setLawMapStatus('🔄 기존 그래프 기준 누락 관계 탐색 중… (20~40초, 1회 과금)');
  try {
    var sub = lawmapNeighborhood(topic.id);
    var curLines = sub.edges.filter(function(e) { return e.source_id === topic.id || e.target_id === topic.id; }).map(function(e) {
      var a = _lawMapNodes.find(function(n) { return n.id === e.source_id; });
      var b = _lawMapNodes.find(function(n) { return n.id === e.target_id; });
      return (a ? a.name : '?') + ' → ' + (b ? b.name : '?') + ' : ' + (e.description || e.relation_type || '');
    }).join('\n');
    var chunks = await searchKeywords(topic.name);
    var ctx = (chunks || []).slice(0, 6).map(function(c) {
      return '[' + c.doc_name + (c.article_no ? ' ' + c.article_no : '') + ']\n' + (c.content || '').slice(0, 400);
    }).join('\n\n');
    var userMsg = '주제 "' + topic.name + '"의 현재 관계도:\n' + (curLines || '(없음)') +
      '\n\n위 그래프에서 빠진 관련 법령·관계만 추가로 제시하세요. topic은 반드시 "' + topic.name + '" 그대로 사용하고, 이미 그래프에 있는 법령은 relations에 넣지 마세요.' +
      (ctx ? '\n\n[참고 법령 원문]\n' + ctx : '');
    var data = await callLawmapAI(userMsg);
    data.topic = topic.name; // 주제명 강제 고정
    var enr = await saveLawmapData(data, 'ai');
    await loadLawMap(true);
    var again = _lawMapNodes.find(function(n) { return n.name === topic.name && n.node_type === 'topic'; });
    if (again) renderLawMapGraph(again.id);
    setLawMapStatus('✨ 보강 완료 — 기존 관계는 유지, 원문 대조 통과 ' + (enr.saved || []).length + '건 추가' + lawmapSkipNote(enr.skipped));
  } catch(e) {
    setLawMapStatus('⚠️ 보강 실패: ' + lmEsc(e && e.message ? e.message : e));
  }
}

// ── 노드 상세 카드: 주제 맥락 인식형 ──
// 주제 포커스 중 법령 노드 클릭 → ① 이 주제에서의 역할 ② 근거 조문 원문 발췌 ③ 현재 그래프 내부 관계만.
// 법령 전체 요약(OKF)은 접힌 상태로만 제공 (주제와 무관한 전체 내용이 쏟아지지 않게)
async function showLawMapNodeDetail(nodeId) {
  var el = document.getElementById('lawmap-detail');
  if (!el) return;
  var n = _lawMapNodes.find(function(x) { return x.id === nodeId; });
  if (!n) return;
  var color = LAWMAP_COLORS[n.node_type] || '#999';

  // 주제 포커스 맥락: 포커스 주제와 이 노드를 잇는 엣지 (역할·근거 조문 출처)
  var focusTopic = null, topicEdge = null;
  if (_lawMapFocusId && _lawMapFocusId !== nodeId) {
    var f = _lawMapNodes.find(function(x) { return x.id === _lawMapFocusId; });
    if (f && f.node_type === 'topic') {
      focusTopic = f;
      topicEdge = _lawMapEdges.find(function(e) {
        return (e.source_id === f.id && e.target_id === nodeId) || (e.target_id === f.id && e.source_id === nodeId);
      }) || null;
    }
  }

  // 연결 관계: 포커스 중이면 화면에 보이는 서브그래프 내부 엣지만 (전체 인용 관계가 쏟아지지 않게)
  var scopeEdges = _lawMapEdges;
  if (_lawMapFocusId) scopeEdges = lawmapNeighborhood(_lawMapFocusId).edges;
  var rels = scopeEdges.filter(function(e) { return e.source_id === nodeId || e.target_id === nodeId; })
    .slice(0, 20)
    .map(function(e) {
      var otherId = e.source_id === nodeId ? e.target_id : e.source_id;
      var other = _lawMapNodes.find(function(x) { return x.id === otherId; });
      if (!other) return '';
      return '<li><b>' + lmEsc(other.name) + '</b> — ' + lmEsc(e.description || e.relation_type || '관련') + '</li>';
    }).join('');

  var html =
    '<div style="font-weight:700;color:var(--text-primary)">' + lmEsc(n.name) +
      ' <span style="font-size:10px;padding:1px 7px;border-radius:999px;background:' + color + '22;border:1px solid ' + color + '66;color:var(--text-secondary)">' + (LAWMAP_TYPE_LABEL[n.node_type] || n.node_type) + '</span></div>';
  if (focusTopic) {
    var roleText = topicEdge
      ? ('에서의 역할: ' + lmEsc(topicEdge.description || topicEdge.relation_type))
      : ' 맥락에서 관련 조문을 표시합니다';   // 직접 관계 엣지 없이 계열로 딸려온 노드
    html += '<div style="margin:5px 0;padding:6px 10px;border-left:3px solid ' + LAWMAP_COLORS.topic + ';background:var(--bg-secondary);border-radius:0 6px 6px 0;font-size:12.5px;color:var(--text-primary)">🎯 <b>' + lmEsc(focusTopic.name) + '</b>' + roleText + '</div>';
  }
  if (n.description) {
    html += '<div style="margin:4px 0 2px;color:var(--text-secondary)">' + lmEsc(n.description) + '</div>';
  }
  if (n.node_type !== 'topic') {
    html += '<div id="lawmap-article" style="margin:6px 0"></div>';   // 📌 근거 조문 발췌 (주제 맥락 있을 때)
    html += '<div id="lawmap-okf" style="margin:6px 0"><span style="font-size:11px;color:var(--text-tertiary)">📖 요약 확인 중…</span></div>';
  }
  html +=
    '<div style="font-size:11px;color:var(--text-tertiary);margin-top:4px">연결 관계' + (_lawMapFocusId ? ' <span style="opacity:.7">(현재 그래프 범위)</span>' : '') + '</div>' +
    '<ul style="margin:2px 0 0 18px;padding:0;font-size:12px;color:var(--text-secondary)">' + (rels || '<li>연결 없음</li>') + '</ul>' +
    '<div style="margin-top:8px;display:flex;gap:6px;flex-wrap:wrap">' +
      '<button class="btn" id="lawmap-doc-btn" style="font-size:11px;padding:3px 10px;display:none"><i class="ti ti-file-text"></i> 원문 보기</button>' +
      '<button class="btn" id="lawmap-chat-btn" style="font-size:11px;padding:3px 10px"><i class="ti ti-message-circle"></i> AI 자문에 질문</button>' +
    '</div>';
  el.innerHTML = html;
  var chatBtn = document.getElementById('lawmap-chat-btn');
  if (chatBtn) chatBtn.addEventListener('click', function() { askLawMapToChat(n.name, n.node_type); });

  if (n.node_type === 'topic') return;

  // 원문 doc_name 확정: 노드 연결 → 없으면 document_chunks에서 이름으로 탐색 (조문 발췌·원문 버튼 공용)
  var docName = n.doc_name || null;
  if (!docName && sb) {
    try {
      var dq = await sb.from('document_chunks').select('doc_name').ilike('doc_name', n.name + '%').limit(1);
      if (dq.data && dq.data.length) docName = dq.data[0].doc_name;
    } catch(e) {}
  }
  var docBtn = document.getElementById('lawmap-doc-btn');
  if (docBtn && docName) {
    docBtn.style.display = 'inline-flex';
    docBtn.addEventListener('click', function() { openLawMapDoc(docName); });
  }
  // 위임 연결(delegation): 이 노드가 시행령·시행규칙이면, 그 상위법에 대한 주제 엣지의 근거 조문을 찾아
  //  전달 → fillLawMapArticle이 "법 제N조"를 인용하는(=위임받는) 하위법령 조문을 정확히 집어냄.
  var parentBasis = '';
  if (focusTopic && /(시행령|시행규칙)$/.test(n.name)) {
    var parentName = n.name.replace(/\s*(시행령|시행규칙)$/, '').trim();
    var parentNode = _lawMapNodes.find(function(x) { return x.name === parentName; });
    if (parentNode) {
      var pe = _lawMapEdges.find(function(e) {
        return (e.source_id === focusTopic.id && e.target_id === parentNode.id) || (e.target_id === focusTopic.id && e.source_id === parentNode.id);
      });
      if (pe && pe.description) parentBasis = pe.description;
    }
  }
  // 주제 포커스면 관련 조문 발췌를 먼저 표시. 법령 전체 요약(OKF)은 펼쳐서 표시.
  if (focusTopic) fillLawMapArticle(n, (topicEdge && topicEdge.description) || '', docName, focusTopic.name, parentBasis, parentBasis ? parentName : null);
  fillLawMapMainContent(n, true);
}

// 조문 발췌 — 추측이 아니라 법령 구조로 정확히 집는다. 우선순위:
//  ① 명시된 조문(엣지 설명의 "제N조", 범위·의M 포함)
//  ② 위임 연결: 시행령·시행규칙이면 상위법의 근거 조문(parentBasis 제N조)을 "법 제N조"로 인용하는 조문
//  ③ 최후 폴백: 법령 내부 키워드+시맨틱 하이브리드 검색
var LAWMAP_ART_BOILER = /(목적|정의|적용\s*범위|다른\s*법령|개정|폐지|경과조치|시행일|약칭|권한의\s*위임|위임[ㆍ·]\s*위탁)/;

// PDF 추출 시 조문 본문에 섞여 들어간 편집 흔적 제거 (표시 전용 — 저장 데이터는 건드리지 않음)
//  · [N페이지] 페이지 구분 표시  · "법제처 N 국가법령정보센터" 쪽 하단 footer
//  · 페이지마다 반복되는 법령명 머리글(예: 단독 줄 "전파법")  · 과다 공백/개행
function lawmapCleanText(s, lawName) {
  var t = String(s == null ? '' : s)
    .replace(/\[\s*\d+\s*페이지\s*\]/g, '')
    .replace(/(?:법제처\s*)?\d*\s*국가법령정보센터/g, '');   // 청킹 경계에서 '법제처'가 잘려도 잡음
  var title = (lawName || '').trim();
  var lines = t.split('\n').filter(function(ln) {
    var v = ln.trim();
    return !(title && v === title);   // 줄 전체가 법령명(반복 머리글)이면 제거
  });
  return lines.join('\n').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}
function lawmapArtNoMatch(c, wants) {
  var aa = (c.article_no || '').replace(/^제/, '');
  return wants.some(function(w) { return aa === w || aa.indexOf(w + '(') === 0; });
}
function lawmapArtNums(basisText, lawNode) {   // "제24~25조", "제24조의2" → 조문 키 배열 — 첫 *자기 법령* 조(lawNode 주면 「전파법 제37조」 같은 다른 법령 조는 건너뜀, #285)
  var r = lawmapDescOwnRefs(basisText, lawNode).filter(function(x) { return x.own; })[0];
  if (!r) return { nums: [], wants: [] };
  var p = r.parts[0], start = p.lo, end = p.hi;
  var ui = (p.lo === p.hi && !r.list) ? r.ui : null;   // 「의N」은 한 조에만(범위·목록은 종전처럼 의 없는 조)
  if (end - start > 4) end = start;
  var nums = [], wants = [start + '조' + (ui !== null ? '의' + ui : '')];
  for (var a = start; a <= end; a++) { nums.push(a); if (a !== start || ui === null) wants.push(a + '조'); }
  return { nums: nums, wants: wants.filter(function(v, i, arr) { return arr.indexOf(v) === i; }) };
}

async function fillLawMapArticle(n, basisText, docName, topicName, parentBasis, parentName) {
  var box = document.getElementById('lawmap-article');
  if (!box || !sb || !docName) return;
  try {
    var r = await sb.from('document_chunks').select('content,article_no,chunk_index')
      .eq('doc_name', docName).order('chunk_index', { ascending: true }).limit(500);
    var all = r.data || [];
    if (!all.length) return;

    var picked = [], mode = '근거', searchMode = 'kw';
    // ① 명시된 조문
    var w1 = lawmapArtNums(basisText, n);
    if (w1.wants.length) all.forEach(function(c) { if (lawmapArtNoMatch(c, w1.wants) && picked.indexOf(c) === -1) picked.push(c); });

    // 위임 연결 후보군: 시행령·시행규칙이 상위법 근거 조문(parentBasis)을 "법 제N조"로 인용하는 조문 집합.
    //  이 집합으로 후보를 '구조적으로' 좁히고(아래 하이브리드가 그 안에서 주제 관련성으로 순위 매김).
    var delegSet = null;
    if (!picked.length && parentBasis) {
      var pnums = lawmapArtNums(parentBasis, parentName || null).nums;
      if (pnums.length) {
        var delegRe = new RegExp('법\\s*제\\s*(?:' + pnums.join('|') + ')\\s*조');
        var cand = {};
        all.forEach(function(c) {
          var art = c.article_no || '';
          if (!art || LAWMAP_ART_BOILER.test(art)) return;
          if (delegRe.test(c.content || '')) cand[art] = true;
        });
        if (Object.keys(cand).length) delegSet = cand;
      }
    }

    // ② 관련 조문 → (위임 후보군이 있으면 그 안에서) 키워드+시맨틱 하이브리드로 순위
    if (!picked.length) {
      mode = '관련';
      var qEl = document.getElementById('lawmap-q');
      var queryText = (topicName || '') + ' ' + (basisText || '') + ' ' + (parentBasis || '') + ' ' + (qEl ? qEl.value : '');

      // (a) 키워드: **조문 단위로 한 번만** 집계(청크 수 편향 제거). 제목 매칭 ×5, 본문 ×1.
      var terms = extractKeywords(queryText).filter(function(k) { return !LAWMAP_MATCH_STOP[k]; });
      lawmapTopicWords(topicName || '').forEach(function(w) { if (terms.indexOf(w) === -1) terms.push(w); });   // 괄호 붙은 낱말(「집적정보통신시설(IDC」) 없이 — 주제 매칭과 같은 낱말 나누기(#285)
      var byArt = {};
      all.forEach(function(c) {
        var art = c.article_no || '';
        if (!art) return;
        var rec = byArt[art] || (byArt[art] = { art: art, chunks: [], body: '', kw: 0, sem: 0, ci: c.chunk_index || 0 });
        rec.chunks.push(c);
        rec.body += ' ' + (c.content || '');
      });
      Object.keys(byArt).forEach(function(k) {
        var rec = byArt[k];
        terms.forEach(function(t) {
          if (rec.art.indexOf(t) !== -1) rec.kw += 5;   // 제목 매칭(조문당 1회)
          if (rec.body.indexOf(t) !== -1) rec.kw += 1;  // 본문 매칭(조문당 1회)
        });
      });

      // (b) 시맨틱: 질의 임베딩 → 문서 한정 pgvector 검색 (실패 시 키워드만)
      try {
        var emb = await getQueryEmbedding(queryText);
        if (emb) {
          var sres = await sb.rpc('match_chunks_semantic_in_doc', { query_embedding: emb, p_doc_name: docName, match_count: 15 });
          (sres.data || []).forEach(function(row) {
            var art = row.article_no || '';
            if (!art || !byArt[art]) return;
            byArt[art].sem = Math.max(byArt[art].sem, row.similarity || 0);   // 조문 내 최고 유사도
          });
          searchMode = 'hybrid';
        }
      } catch(e) { console.warn('관계도 시맨틱 검색 실패(키워드로 진행):', e); }

      // (c) 결합: 키워드 0~1 정규화 + 시맨틱(0~1) 가중합. 총칙·부칙 제외.
      //     위임 후보군(delegSet)이 있으면 그 안에서만 순위 → 구조(위임)로 좁히고 관련성으로 고름.
      var recs = Object.keys(byArt).map(function(k) { return byArt[k]; })
        .filter(function(r) { return !LAWMAP_ART_BOILER.test(r.art) && (!delegSet || delegSet[r.art]); });
      var maxKw = recs.reduce(function(mx, r) { return Math.max(mx, r.kw); }, 0) || 1;
      recs.forEach(function(r) { r.combined = (r.kw / maxKw) * 0.45 + r.sem * 0.55; });
      var arts = recs.filter(function(r) { return r.combined > 0.02; })
        .sort(function(a, b) { return b.combined - a.combined || a.ci - b.ci; });
      if (arts.length) { picked = arts[0].chunks; searchMode = delegSet ? 'deleg' : searchMode; }
    }
    if (!picked.length) return;
    picked.sort(function(x, y) { return (x.chunk_index || 0) - (y.chunk_index || 0); });
    var labels = picked.map(function(c) { return c.article_no; }).filter(function(v, i, arr) { return v && arr.indexOf(v) === i; }).slice(0, 3);
    var text = picked.slice(0, 4).map(function(c) { return (c.article_no ? '【' + c.article_no + '】\n' : '') + lawmapCleanText(c.content, n.name); }).join('\n\n').slice(0, 1400);
    var modeLabel = searchMode === 'deleg' ? '위임 근거+관련성' : (searchMode === 'hybrid' ? '키워드+의미 검색' : '키워드 매칭');
    var title = mode === '근거' ? '📌 근거 조문' : ('📌 관련 조문(' + modeLabel + ')');
    box.innerHTML =
      '<details open><summary style="cursor:pointer;font-size:12px;color:var(--accent, #5b7ff5)">' + title + (labels.length ? ' — ' + lmEsc(labels.join(', ')) : '') + '</summary>' +
      '<div style="margin-top:5px;padding:7px 10px;border-left:3px solid ' + LAWMAP_COLORS.topic + '88;background:var(--bg-secondary);border-radius:0 6px 6px 0;font-size:12px;line-height:1.65;color:var(--text-secondary);white-space:pre-wrap">' +
      lmEsc(text) + (text.length >= 1400 ? '…' : '') + '</div></details>';
  } catch(e) {}
}

// 📖 법령 전체 요약: kb_documents(OKF) → 없으면 노드 설명으로 대체. openByDefault면 펼쳐서 표시.
async function fillLawMapMainContent(n, openByDefault) {
  var box = document.getElementById('lawmap-okf');
  if (!box || !sb) return;
  try {
    var r = await sb.from('kb_documents').select('title,description,body_md').eq('status', 'current').ilike('title', '%' + n.name + '%').limit(1);
    var doc = (r.data && r.data[0]) || null;
    if (doc) {
      var body = (doc.body_md || '').slice(0, 1200);
      box.innerHTML =
        '<details' + (openByDefault ? ' open' : '') + '><summary style="cursor:pointer;font-size:12px;color:var(--accent, #5b7ff5)">📖 법령 전체 요약 보기 (요약 지식베이스)</summary>' +
        '<div style="margin-top:5px;padding:7px 10px;border-left:3px solid ' + (LAWMAP_COLORS[n.node_type] || '#999') + '88;background:var(--bg-secondary);border-radius:0 6px 6px 0;font-size:12px;line-height:1.65;color:var(--text-secondary);white-space:pre-wrap">' +
        (doc.description ? lmEsc(doc.description) + '\n\n' : '') + lmEsc(body) + (doc.body_md && doc.body_md.length > 1200 ? '…' : '') +
        '</div></details>';
    } else {
      box.innerHTML = n.description
        ? '<div style="font-size:10.5px;color:var(--text-tertiary)">ℹ️ 요약 지식베이스(OKF) 미구축 법령 — 위 설명으로 대체 (원문 보기는 가능할 수 있음)</div>'
        : '<div style="font-size:10.5px;color:var(--text-tertiary)">ℹ️ 요약 정보 없음 — 원문 보기 또는 AI 자문을 이용하세요</div>';
    }
  } catch(e) {
    box.innerHTML = '<div style="font-size:10.5px;color:var(--text-tertiary)">주요 내용 조회 실패</div>';
  }
}

// 원문 미리보기 모달 — document_chunks 앞부분 조문
async function openLawMapDoc(docName) {
  var modal = document.getElementById('lawmap-doc-modal');
  var title = document.getElementById('lawmap-doc-title');
  var body = document.getElementById('lawmap-doc-body');
  if (!modal || !sb) return;
  modal.style.display = 'flex';
  title.innerHTML = '<i class="ti ti-file-text"></i> ' + lmEsc(docName);
  body.textContent = '불러오는 중...';
  try {
    var r = await sb.from('document_chunks').select('content,article_no,chunk_index').eq('doc_name', docName).order('chunk_index', { ascending: true }).limit(6);
    var rows = r.data || [];
    if (!rows.length) { body.textContent = '원문 청크를 찾지 못했습니다.'; return; }
    var docTitle = docName.split('(')[0].trim();   // "전파법(법률)(...)" → "전파법"
    body.textContent = rows.map(function(c) { return (c.article_no ? '【' + c.article_no + '】\n' : '') + lawmapCleanText(c.content, docTitle); }).join('\n\n────────\n\n') +
      '\n\n※ 앞부분 ' + rows.length + '개 청크 미리보기 — 전체 원문은 지식 베이스/AI 자문에서 확인';
  } catch(e) {
    body.textContent = '원문 조회 실패: ' + (e && e.message ? e.message : e);
  }
}

function askLawMapToChat(name, nodeType) {
  go('chat', null);
  var inp = document.getElementById('chat-input');
  if (inp) {
    inp.value = nodeType === 'topic'
      ? '"' + name + '" 관련 법령 체계와 실무 절차를 근거 조문과 함께 설명해줘.'
      : '"' + name + '"의 주요 내용과 우리 팀(전파정책) 업무 관련 조항을 설명해줘.';
    inp.focus();
  }
}


// 자문 답변 하단용 정적 SVG 미니 관계도 (주제 중심 방사형, vis-network 불필요)
function renderMiniLawMap(topic, relations) {
  var rels = (relations || []).slice(0, 8);
  if (!rels.length) return '';
  var W = 560, H = rels.length <= 4 ? 210 : 250;
  var cx = W / 2, cy = H / 2, R = Math.min(H / 2 - 40, 88);
  var validTypes = { law:1, decree:1, rules:1, notice:1, etc:1 };
  var svg = '<svg viewBox="0 0 ' + W + ' ' + H + '" style="width:100%;display:block" role="img">' +
    '<defs><marker id="lmArr" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M0 0L10 5L0 10z" fill="rgba(128,128,128,.55)"/></marker></defs>';
  var pts = rels.map(function(r, i) {
    var ang = -Math.PI / 2 + (i * 2 * Math.PI / rels.length);
    return { x: cx + R * Math.cos(ang), y: cy + R * Math.sin(ang) * 0.82, rel: r };
  });
  pts.forEach(function(p) {
    var dx = p.x - cx, dy = p.y - cy, L = Math.sqrt(dx * dx + dy * dy) || 1;
    var x1 = cx + dx / L * 30, y1 = cy + dy / L * 30, x2 = p.x - dx / L * 17, y2 = p.y - dy / L * 17;
    svg += '<line x1="' + x1 + '" y1="' + y1 + '" x2="' + x2 + '" y2="' + y2 + '" stroke="rgba(128,128,128,.5)" stroke-width="1.3" marker-end="url(#lmArr)"/>';
  });
  pts.forEach(function(p) {
    var t = validTypes[p.rel.type] ? p.rel.type : guessLawNodeType(String(p.rel.law || ''));
    var name = String(p.rel.law || '').slice(0, 14);
    svg += '<circle cx="' + p.x + '" cy="' + p.y + '" r="12" fill="' + (LAWMAP_COLORS[t] || '#999') + '" fill-opacity=".9" stroke="rgba(0,0,0,.18)"/>';
    svg += '<text x="' + p.x + '" y="' + (p.y + 24) + '" text-anchor="middle" font-size="10" fill="currentColor">' + lmEsc(name) + '</text>';
  });
  svg += '<circle cx="' + cx + '" cy="' + cy + '" r="26" fill="' + LAWMAP_COLORS.topic + '" fill-opacity=".92" stroke="rgba(0,0,0,.18)"/>';
  svg += '<text x="' + cx + '" y="' + (cy + 4) + '" text-anchor="middle" font-size="11" font-weight="700" fill="#fff">' + lmEsc(String(topic).slice(0, 8)) + '</text>';
  svg += '</svg>';
  return '<div class="lawmap-mini-svg">' + svg + '</div>';
}

// ════════════════════════════════════════════
//  앱 초기화 (DOCX 업로드 지원 — mammoth)
// ════════════════════════════════════════════
// 키보드 접근 — 사이드바 .nav-item·그룹탭(.group-tabbar > div)을 Enter/Space로 실행.
// 전역 위임 리스너 1개(동적 생성 그룹탭도 커버). Space는 preventDefault로 페이지 스크롤 방지.
document.addEventListener('keydown', function(e) {
  if (e.key !== 'Enter' && e.key !== ' ') return;
  var t = e.target;
  if (!t || typeof t.matches !== 'function') return;
  if (t.matches('.nav-item, .group-tabbar > div')) {
    e.preventDefault();
    t.click();
  }
});

document.addEventListener('DOMContentLoaded', function() {
  initSupabase();
  updateStatusDots();
  loadSettingsUI();
  // loadPressJSON()은 진입 시 호출하지 않는다 — 보도자료 탭 진입(go('press') → loadPressFromSupabase)과
  // smartRefresh(panel-press)에서 로드된다. 첫 화면(뉴스)에서 불필요한 대량 조회 제거 (#61)
  // 첫 화면 (2026-09-15, #170) — 기본은 **법령 관계도**다. 뉴스 목록은 어느 AI 도구에나 있어
  // 처음 들어온 사람에게 이 시스템이 무엇인지 드러내지 못한다(운영자 판단, 실적·대외 공유 기준).
  // `?p=<화면>` 또는 `#<화면>`으로 다른 화면을 지정할 수 있다 — 뉴스로 시작하려면 `?p=news`.
  // 허용 값은 PAGE_TO_NAV 키뿐이며, 없는 이름·파싱 실패는 기본값으로 떨어진다(fail-safe).
  // 관계도로 시작하면 뉴스 1만 건 조회(#130)를 하지 않아 첫 화면이 그만큼 빨리 뜬다
  // (뉴스 목록은 go('news')가 그때 불러온다).
  // 2026-09-28 새벽 (#254-보론) gitlab.io에서 관계도가 느려 잠시 뉴스로 바꿨다가, 같은 날 #255(전체 인용망 좌표 파일 +
  // GitLab .gz 미리 압축)로 원인(무압축 다운로드 — 화면 노드는 151개, 물리 배치 0.46초)을 걷어낸 뒤 운영자 결정으로 관계도로 되돌렸다.
  // 기본 화면을 바꾸면 index.html 머리의 '관계도 미리 받기'(#255) 판정도 같이 고친다.
  var DEFAULT_PAGE = 'lawmap';
  var startPage = (function() {
    try {
      var qs = new URLSearchParams(location.search);
      var p = (qs.get('p') || (location.hash || '').replace(/^#/, '') || '').trim();
      // 팀 채점 딥링크(#277 S3) — 구독자 봇 알림의 `?p=grading&set=<id>`. 화면은 뉴스(우리 팀 등급·60일 적중 계산에 뉴스 목록을 쓴다)로
      // 열고, 로그인이 확정되면 채점 창을 띄운다(_grAuthChanged — 비로그인이면 로그인 창, 로그인 뒤 이어서)
      if (p === 'grading') { _grPendingSet = Number(qs.get('set')) || null; return 'news'; }
      // 인물 딥링크(#279) — 승인 계정 전용이라 기본 화면으로 열고, 로그인 확정 뒤 _peopleAuthChanged가 잇는다(비로그인이면 로그인 창)
      if (p === 'people') { _peoplePending = true; return DEFAULT_PAGE; }
      return PAGE_TO_NAV[p] ? p : DEFAULT_PAGE;
    } catch(e) { return DEFAULT_PAGE; }
  })();
  if (startPage === 'news') currentNewsSourceType = 'media';   // go()가 sourceType 없이 불려도 기본은 언론 뉴스
  go(startPage);
  // 로그인 상태를 먼저 확정해야 AI 기능 게이트가 올바로 잠긴다(fail-closed).
  // 세션 복원 전에는 aiReady()가 false이므로, 자동 AI 기능도 이 시점 전에는 돌지 않는다.
  Promise.resolve(refreshAuthState()).catch(function() {}).then(function() {
    _grAuthBooted = true; _grAuthChanged();
    _peopleAuthBooted = true; _peopleAuthChanged();   // 인물 딥링크(#279)
  });
  if (sb) {
    // supabase-js v2 는 구독 즉시 INITIAL_SESSION 을 쏜다(실측 2026-09-25) — 바로 위 직접 호출과 같은 일이라 건너뛴다.
    // TOKEN_REFRESHED(약 1시간마다)는 같은 사람의 토큰만 바뀐 것이라 프로필·한도를 다시 읽지 않는다.
    // 콜백 안에서 곧바로 sb 메서드를 부르지 않고 한 틱 미룬다(공식 문서의 교착 회피 권고).
    // SIGNED_IN 은 로그인 때만이 아니라 페이지 초기화 직후(`_initialize` → `_recoverAndRefresh`)와 탭이 다시 보일 때마다
    // 온다(2.117 소스 확인 2026-09-26) — 이미 불러온 같은 사람이고 승인·활성이면 건너뛴다(운영자 결정). 초기화·로그인 때는
    // 바로 위 직접 호출(또는 로그인 코드의 호출)이 아직 도는 중이라 같은 사람인지 알 수 없으므로, **그 호출이 끝난 뒤** 판단한다.
    // 승인 대기·비활성 계정은 계속 다시 읽어 승인되면 새로고침 없이 풀린다. 사용 중 비활성화·권한 회수는 새로고침 전까지
    // 화면에만 남고, AI 호출은 claude-proxy 가 매번 막는다. (관리자는 갱신 1회마다 설정 화면 자료 — 계정 목록·팀·법령 감시 —
    // 까지 다시 읽으므로 applySettingsLock, 건너뛰는 효과가 크다.)
    sb.auth.onAuthStateChange(function(event, session) {
      if (event === 'INITIAL_SESSION') return;
      var uid = session && session.user ? session.user.id : null;
      setTimeout(function() {
        Promise.resolve(_authRefreshing).catch(function() {}).then(function() {
          var sameUser = !!(uid && currentUser && currentUser.id === uid);
          if (event === 'TOKEN_REFRESHED' && sameUser) return;
          if (event === 'SIGNED_IN' && sameUser && aiReady()) return;
          refreshAuthState();
        });
      }, 0);
    });
  }
  refreshOpsLight();   // 상단바 상태등 — 페이지 로드 시 1회 (이후 smartRefresh마다 갱신)
});

// ── 넓게 보기 / 한 영역 전체화면 (2026-09-06, 배경역사 #126) ──
//  대시보드 프레임은 1100×680 카드(.app)라 프로젝터·큰 모니터에서 작다(운영자). 넓게 보기 = 사이드바 접고 프레임을 화면 크기로,
//  전체화면 = 관계도 그래프(#lawmap-graph) 또는 자문 영역(#chat-wrap)만 Fullscreen API로. 둘 다 기본은 꺼짐, 넓게 보기만 localStorage 기억.
function applyWide(on) {
  document.body.classList.toggle('ui-wide', !!on);
  var b = document.getElementById('ui-wide-btn');
  if (b) b.innerHTML = on ? '<i class="ti ti-arrows-diagonal-minimize-2"></i>원래 크기' : '<i class="ti ti-arrows-horizontal"></i>넓게 보기';
  try { window.dispatchEvent(new Event('resize')); } catch(e) {}
  // 컨테이너 크기가 CSS 전환 뒤에 확정되므로 한 틱 뒤에 다시 맞춘다(바로 fit하면 예전 크기 기준으로 잘려 보임)
  function refit() { if (typeof _lawMapNet !== 'undefined' && _lawMapNet) { try { _lawMapNet.setSize('100%', '100%'); _lawMapNet.redraw(); _lawMapNet.fit({ animation: false, maxZoomLevel: 1.8 }); } catch(e) {} } }
  refit(); setTimeout(refit, 150); setTimeout(refit, 500);
}
function toggleWide() {
  var on = !document.body.classList.contains('ui-wide');
  try { localStorage.setItem('ui_wide', on ? '1' : '0'); } catch(e) {}
  applyWide(on);
}
function toggleFullscreen(id) {
  var el = document.getElementById(id);
  if (!el) return;
  if (document.fullscreenElement) { try { document.exitFullscreen(); } catch(e) {} return; }
  if (!el.requestFullscreen) { alert('이 브라우저는 전체화면을 지원하지 않습니다. 대신 "넓게 보기"와 브라우저 전체화면(F11)을 함께 쓰세요.'); return; }
  if (!el.querySelector('.fs-hint')) { var h = document.createElement('div'); h.className = 'fs-hint'; h.textContent = 'Esc 키로 전체화면 종료 · 휠로 확대·축소'; el.appendChild(h); }
  el.requestFullscreen().catch(function(e) { console.warn('fullscreen 실패:', e); });
}
document.addEventListener('fullscreenchange', function() {
  // 그래프는 크기가 바뀌면 다시 그려야 한다(vis-network는 컨테이너 크기를 스스로 다시 읽지 않는다)
  if (typeof _lawMapNet !== 'undefined' && _lawMapNet) {
    setTimeout(function() { try { _lawMapNet.setSize('100%', '100%'); _lawMapNet.redraw(); _lawMapNet.fit({ animation: false, maxZoomLevel: 1.8 }); } catch(e) {} }, 80);
  }
  document.querySelectorAll('.fs-btn').forEach(function(b) {
    var on = !!document.fullscreenElement;
    b.innerHTML = on ? '<i class="ti ti-minimize"></i>전체화면 종료' : '<i class="ti ti-maximize"></i>전체화면';
  });
});
(function() { try { if (localStorage.getItem('ui_wide') === '1') applyWide(true); } catch(e) {} })();

// ── 약칭 풀이 툴팁(#177) — <abbr class="gl" title="…"> 는 PC에서 마우스를 올리면 브라우저 툴팁이 뜨지만 휴대폰엔 마우스가 없다.
//    탭하면 같은 풀이를 작은 말풍선으로 3초 보여준다. 괄호 풀이 대신 툴팁을 쓰는 이유: 표 셀·메뉴처럼 폭이 정해진 자리에서
//    화면이 깨지지 않게(운영자 결정 2026-09-20).
(function() {
  var tip = null, timer = null;
  function hide() { if (tip) { tip.remove(); tip = null; } if (timer) { clearTimeout(timer); timer = null; } }
  document.addEventListener('click', function(ev) {
    var a = ev.target && ev.target.closest ? ev.target.closest('abbr.gl') : null;
    hide();
    if (!a || !a.title) return;
    tip = document.createElement('div');
    tip.className = 'gl-tip';
    tip.textContent = a.title;
    document.body.appendChild(tip);
    var r = a.getBoundingClientRect();
    tip.style.left = Math.max(8, Math.min(window.innerWidth - tip.offsetWidth - 8, r.left)) + 'px';
    tip.style.top = (r.bottom + 6) + 'px';
    timer = setTimeout(hide, 3000);
  }, true);
})();
