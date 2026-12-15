# -*- coding: utf-8 -*-
"""
TLS 검사 장비가 있는 PC용 CA 묶음 — certifi + Windows 인증서 저장소 (#348, 2026-12-15)

왜: 회사 PC에 원격접속 프로그램이 연결된 동안은 외부로 나가는 HTTPS를 회사 장비가 풀어 회사 인증서로
    다시 서명한다. 그 루트는 Windows 저장소에는 있지만(그래서 git·브라우저는 된다) httpx·requests가 믿는
    certifi 묶음에는 없어, Supabase·Anthropic·사이트 수집이 전부
    `CERTIFICATE_VERIFY_FAILED … self-signed certificate in certificate chain`으로 죽었다
    (2026-12-14 17:02~23:42 본문 재수집 41회 연속 — Python 3.12여도 실패한다).

무엇: 스위치 파일이 있는 PC에서만, **파이썬 표준 ssl 기본 문맥이 Windows에서 싣는 것과 같은 인증서**
    (저장소 CA·ROOT, 서버 인증 용도)를 certifi 묶음 뒤에 붙인 PEM 파일을 만들고 그 경로를
    SSL_CERT_FILE(httpx)·REQUESTS_CA_BUNDLE(requests)로 넘긴다. certifi를 통째로 품으므로
    검사 장비를 거치지 않을 때도 종전에 통과하던 사이트는 그대로 통과한다.

쓰는 곳: run_hidden.py(예약 작업의 자식 프로세스 환경) · sb_client.py / api_usage.py(import 때 — 세션에서
    손으로 돌리는 스크립트 몫). Deno·Node 도구는 `py -3.12 ca_bundle.py --path`가 찍는 파일을
    DENO_CERT / NODE_EXTRA_CA_CERTS로 준다.

규약:
- 스위치 = 이 폴더의 `.ca_bundle/use_windows_store` 파일(내용 무관, git 무시). 없으면 아무것도 안 한다 —
  Actions(리눅스)와 스위치를 안 켠 PC는 종전 그대로다. 켜기/끄기: `py -3.12 ca_bundle.py --enable` / `--disable`.
- 어떤 예외도 밖으로 내지 않는다(fail-open). 묶음을 못 만들면 환경 변수를 건드리지 않아 종전(certifi)대로 돈다.
- 이미 값이 든 변수는 덮어쓰지 않는다(운영자가 직접 준 값 우선).
- 묶음 파일 이름에 내용 지문을 넣고, 한 번 만든 파일은 다시 쓰지도 지우지도 않는다 — SYSTEM 작업과 사용자
  작업은 보는 저장소가 조금 달라(CurrentUser 몫) 같은 이름을 번갈아 덮어쓰면 읽는 중인 다른 작업이 깨진다.
  저장소나 certifi가 바뀌면 새 지문의 파일이 하나 더 생길 뿐이다(장비 인증서가 갱신돼도 저절로 따라간다).
- 회사 인증서의 이름·지문을 코드·문서에 적지 않는다(저장소가 공개다). 무엇을 믿을지는 그 PC의 Windows
  저장소가 정한다 — git·브라우저·표준 ssl이 그 PC에서 이미 믿는 범위와 같다.
- **이 묶음을 켠다는 것은 검사 장비가 연결을 풀어 보는 것을 받아들인다는 뜻이다**(API 키가 장비를 지나간다 —
  운영자 결정 2026-12-15). 끄면 연결 단계에서 끊겨 키가 실린 요청은 나가지 않는다.
"""
import hashlib
import os
import ssl
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
BUNDLE_DIR = os.path.join(HERE, '.ca_bundle')
SWITCH_NAME = 'use_windows_store'
ENV_KEYS = ('SSL_CERT_FILE', 'REQUESTS_CA_BUNDLE')
WINDOWS_STORES = ('CA', 'ROOT')           # ssl.SSLContext._windows_cert_stores 와 같게
SERVER_AUTH_OID = '1.3.6.1.5.5.7.3.1'     # ssl.Purpose.SERVER_AUTH


def enabled(bundle_dir=None, platform=None) -> bool:
    """Windows이고 스위치 파일이 있을 때만 True."""
    if (platform or sys.platform) != 'win32':
        return False
    return os.path.exists(os.path.join(bundle_dir or BUNDLE_DIR, SWITCH_NAME))


def store_certs(enum=None) -> list:
    """Windows 저장소에서 표준 ssl 기본 문맥(SSLContext.load_default_certs)이 싣는 것과 같은 인증서(DER).

    x509 꼴 · 모든 용도 또는 서버 인증 용도 · OpenSSL이 읽을 수 있는 것만. 중복을 빼고 지문 순으로 돌려준다
    (같은 저장소면 늘 같은 묶음이 나오게)."""
    enum = enum or ssl.enum_certificates
    probe = ssl.SSLContext(ssl.PROTOCOL_TLS_CLIENT)
    found = {}
    for store in WINDOWS_STORES:
        try:
            rows = list(enum(store))
        except PermissionError:
            continue
        for der, encoding, trust in rows:
            if encoding != 'x509_asn':
                continue
            if not (trust is True or SERVER_AUTH_OID in trust):
                continue
            try:
                probe.load_verify_locations(cadata=der)      # 표준 ssl도 못 읽는 인증서는 건너뛴다
            except Exception:
                continue
            found[hashlib.sha256(der).hexdigest()] = der
    return [found[k] for k in sorted(found)]


def build(bundle_dir=None, enum=None, certifi_path=None):
    """(묶음 파일 경로, 더한 장수, 이번에 새로 만들었는지). 더할 인증서가 없으면 (None, 0, False)."""
    bundle_dir = bundle_dir or BUNDLE_DIR
    if certifi_path is None:
        import certifi
        certifi_path = certifi.where()
    with open(certifi_path, 'rb') as f:
        base = f.read()
    ders = store_certs(enum)
    if not ders:
        return None, 0, False
    h = hashlib.sha256(base)
    for der in ders:
        h.update(hashlib.sha256(der).digest())
    path = os.path.join(bundle_dir, 'ca-bundle-%s.pem' % h.hexdigest()[:16])
    if os.path.exists(path):
        return path, len(ders), False
    body = base.rstrip() + ('\n\n# --- Windows certificate store (CA, ROOT): %d certs ---\n' % len(ders)).encode('ascii')
    body += ''.join(ssl.DER_cert_to_PEM_cert(d) for d in ders).encode('ascii')
    os.makedirs(bundle_dir, exist_ok=True)
    tmp = '%s.%d.tmp' % (path, os.getpid())
    with open(tmp, 'wb') as f:
        f.write(body)
    try:
        ssl.create_default_context(cafile=tmp)    # 통째로 읽히는지 — 못 읽는 파일을 넘기면 모든 연결이 죽는다
        os.replace(tmp, path)
    except Exception:
        try:
            os.remove(tmp)
        except OSError:
            pass
        if not os.path.exists(path):              # 다른 프로세스가 같은 내용으로 먼저 만들었으면 그것을 쓴다
            raise
    return path, len(ders), True


def apply_env(env=None, bundle_dir=None, enum=None, certifi_path=None, platform=None) -> str:
    """env(기본: 이 프로세스의 os.environ)의 비어 있는 SSL_CERT_FILE·REQUESTS_CA_BUNDLE에 묶음 경로를 넣는다.

    한 일을 짧은 글로 돌려준다 — '' = 아무것도 안 함(스위치 꺼짐·Windows 아님·이미 값 있음·더할 인증서 없음),
    'built …' = 묶음을 새로 만들어 넣음, 'on …' = 있는 묶음을 넣음, 'fail …' = 실패(변수는 그대로)."""
    env = os.environ if env is None else env
    try:
        if not enabled(bundle_dir, platform):
            return ''
        missing = [k for k in ENV_KEYS if not env.get(k)]
        if not missing:
            return ''
        path, n, created = build(bundle_dir, enum, certifi_path)
        if not path:
            return ''
        for k in missing:
            env[k] = path
        return '%s %s (+%d)' % ('built' if created else 'on', os.path.basename(path), n)
    except Exception as e:                          # noqa: BLE001 — fail-open이 규약
        return 'fail %s: %s' % (type(e).__name__, str(e)[:120])


def _main(argv) -> int:
    try:
        sys.stdout.reconfigure(encoding='utf-8')
    except Exception:
        pass
    cmd = argv[0] if argv else '--status'
    switch = os.path.join(BUNDLE_DIR, SWITCH_NAME)
    if cmd == '--enable':
        os.makedirs(BUNDLE_DIR, exist_ok=True)
        with open(switch, 'a', encoding='ascii'):
            pass
        cmd = '--status'
    elif cmd == '--disable':
        try:
            os.remove(switch)
        except FileNotFoundError:
            pass
        cmd = '--status'
    if cmd == '--path':                             # 다른 도구(Deno·Node)에 줄 경로만 — 꺼져 있으면 빈 출력·rc 1
        if not enabled():
            return 1
        path, _n, _c = build()
        if not path:
            return 1
        print(path)
        return 0
    if cmd != '--status':
        print('usage: ca_bundle.py [--status | --path | --enable | --disable]')
        return 2
    print('스위치(%s): %s' % (os.path.relpath(switch, HERE), '켜짐' if os.path.exists(switch) else '꺼짐'))
    print('플랫폼: %s' % sys.platform)
    for k in ENV_KEYS:
        print('환경 변수 %s: %s' % (k, os.environ.get(k) or '(없음)'))
    if not enabled():
        print('→ 아무것도 하지 않음(종전대로 certifi 묶음)')
        return 0
    try:
        path, n, created = build()
    except Exception as e:                          # noqa: BLE001
        print('→ 묶음 만들기 실패(종전대로 돎): %s: %s' % (type(e).__name__, e))
        return 1
    if not path:
        print('→ Windows 저장소에서 더할 인증서가 없음(종전대로 돎)')
        return 0
    print('→ 묶음: %s (Windows 저장소에서 %d장 더함%s)' % (path, n, ', 이번에 새로 만듦' if created else ''))
    return 0


if __name__ == '__main__':
    sys.exit(_main(sys.argv[1:]))
