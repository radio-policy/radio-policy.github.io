# -*- coding: utf-8 -*-
"""ca_bundle.py(#348) — 회사 PC의 TLS 검사 장비용 CA 묶음. 네트워크·실제 Windows 저장소 없이 돈다."""
import os
import re
import ssl
import sys
import tempfile
import unittest

HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, HERE)

import ca_bundle  # noqa: E402

PEM_RE = re.compile(r'-----BEGIN CERTIFICATE-----.*?-----END CERTIFICATE-----', re.S)
CLIENT_AUTH_OID = '1.3.6.1.5.5.7.3.2'


def _certifi_pems():
    import certifi
    with open(certifi.where(), encoding='utf-8') as f:
        return PEM_RE.findall(f.read())


class CaBundleCase(unittest.TestCase):
    def setUp(self):
        pems = _certifi_pems()
        self.assertGreater(len(pems), 20)
        self.tmp = tempfile.TemporaryDirectory()
        self.dir = os.path.join(self.tmp.name, '.ca_bundle')
        # 작은 가짜 certifi(앞 5장) — 시험을 빠르게
        self.base_path = os.path.join(self.tmp.name, 'base.pem')
        with open(self.base_path, 'w', encoding='ascii') as f:
            f.write('# fake certifi\n' + '\n'.join(pems[:5]) + '\n')
        # '저장소'에 있다고 칠 인증서 — certifi의 다른 장을 DER로
        self.der = [ssl.PEM_cert_to_DER_cert(p) for p in pems[10:14]]

    def tearDown(self):
        self.tmp.cleanup()

    def _switch_on(self):
        os.makedirs(self.dir, exist_ok=True)
        open(os.path.join(self.dir, ca_bundle.SWITCH_NAME), 'w').close()

    def _enum(self, root_rows, ca_rows=()):
        calls = []

        def enum(store):
            calls.append(store)
            return list(root_rows) if store == 'ROOT' else list(ca_rows)
        enum.calls = calls
        return enum

    def _apply(self, env, enum, platform='win32'):
        return ca_bundle.apply_env(env, bundle_dir=self.dir, enum=enum,
                                   certifi_path=self.base_path, platform=platform)

    def _files(self):
        return sorted(f for f in os.listdir(self.dir) if f.endswith('.pem')) if os.path.isdir(self.dir) else []

    # ── 꺼져 있으면 아무것도 안 한다 ──
    def test_no_switch_is_noop(self):
        enum = self._enum([(self.der[0], 'x509_asn', True)])
        env = {}
        self.assertEqual(self._apply(env, enum), '')
        self.assertEqual(env, {})
        self.assertEqual(enum.calls, [])            # 저장소를 읽지도 않는다
        self.assertEqual(self._files(), [])

    def test_non_windows_is_noop_even_with_switch(self):
        self._switch_on()
        enum = self._enum([(self.der[0], 'x509_asn', True)])
        env = {}
        self.assertEqual(self._apply(env, enum, platform='linux'), '')
        self.assertEqual(env, {})
        self.assertEqual(enum.calls, [])

    # ── 켜면 certifi + 저장소 묶음 ──
    def test_builds_bundle_and_sets_both_vars(self):
        self._switch_on()
        enum = self._enum(
            [(self.der[0], 'x509_asn', True),                       # 모든 용도
             (self.der[1], 'x509_asn', {ca_bundle.SERVER_AUTH_OID}),  # 서버 인증
             (self.der[2], 'x509_asn', {CLIENT_AUTH_OID}),          # 서버 인증 아님 → 뺌
             (b'not a certificate', 'x509_asn', True),             # 못 읽는 것 → 뺌
             (self.der[3], 'pkcs_7_asn', True)],                    # x509 꼴 아님 → 뺌
            ca_rows=[(self.der[0], 'x509_asn', True)])              # CA 저장소와 겹침 → 한 번만
        env = {}
        note = self._apply(env, enum)
        self.assertTrue(note.startswith('built ca-bundle-'), note)
        self.assertIn('(+2)', note)
        self.assertEqual(sorted(enum.calls), ['CA', 'ROOT'])
        path = env['SSL_CERT_FILE']
        self.assertEqual(env['REQUESTS_CA_BUNDLE'], path)
        self.assertEqual(os.path.dirname(path), self.dir)
        with open(path, encoding='utf-8') as f:
            text = f.read()
        self.assertEqual(len(PEM_RE.findall(text)), 5 + 2)          # certifi 통째 + 저장소 2장
        self.assertTrue(text.startswith('# fake certifi'))          # certifi가 앞, 그대로
        got = {ssl.PEM_cert_to_DER_cert(p) for p in PEM_RE.findall(text)[5:]}
        self.assertEqual(got, {self.der[0], self.der[1]})
        ssl.create_default_context(cafile=path)                     # OpenSSL이 통째로 읽는다

    def test_second_call_reuses_file_without_rewriting(self):
        self._switch_on()
        enum = self._enum([(self.der[0], 'x509_asn', True)])
        env1 = {}
        self.assertTrue(self._apply(env1, enum).startswith('built '))
        path = env1['SSL_CERT_FILE']
        os.utime(path, (1_000_000_000, 1_000_000_000))              # 다시 쓰면 바뀔 표지
        env2 = {}
        note = self._apply(env2, enum)
        self.assertTrue(note.startswith('on '), note)
        self.assertEqual(env2['SSL_CERT_FILE'], path)
        self.assertEqual(int(os.path.getmtime(path)), 1_000_000_000)
        self.assertEqual(len(self._files()), 1)
        self.assertEqual([f for f in os.listdir(self.dir) if f.endswith('.tmp')], [])

    def test_store_change_makes_new_file_and_keeps_old(self):
        self._switch_on()
        env1, env2 = {}, {}
        self._apply(env1, self._enum([(self.der[0], 'x509_asn', True)]))
        self._apply(env2, self._enum([(self.der[0], 'x509_asn', True), (self.der[1], 'x509_asn', True)]))
        self.assertNotEqual(env1['SSL_CERT_FILE'], env2['SSL_CERT_FILE'])
        self.assertEqual(len(self._files()), 2)                     # 옛 파일은 지우지 않는다(읽는 중일 수 있다)

    def test_same_store_in_any_order_gives_same_file(self):
        self._switch_on()
        env1, env2 = {}, {}
        self._apply(env1, self._enum([(self.der[0], 'x509_asn', True), (self.der[1], 'x509_asn', True)]))
        self._apply(env2, self._enum([(self.der[1], 'x509_asn', True)], ca_rows=[(self.der[0], 'x509_asn', True)]))
        self.assertEqual(env1['SSL_CERT_FILE'], env2['SSL_CERT_FILE'])

    # ── 이미 든 값은 덮어쓰지 않는다 ──
    def test_existing_values_are_kept(self):
        self._switch_on()
        enum = self._enum([(self.der[0], 'x509_asn', True)])
        env = {'SSL_CERT_FILE': 'X:/mine.pem'}
        self._apply(env, enum)
        self.assertEqual(env['SSL_CERT_FILE'], 'X:/mine.pem')
        self.assertTrue(env['REQUESTS_CA_BUNDLE'].endswith('.pem'))
        both = {'SSL_CERT_FILE': 'a', 'REQUESTS_CA_BUNDLE': 'b'}
        enum2 = self._enum([(self.der[0], 'x509_asn', True)])
        self.assertEqual(self._apply(both, enum2), '')
        self.assertEqual(both, {'SSL_CERT_FILE': 'a', 'REQUESTS_CA_BUNDLE': 'b'})
        self.assertEqual(enum2.calls, [])                           # 자식 프로세스는 저장소를 다시 읽지 않는다

    # ── 실패해도 종전대로(fail-open) ──
    def test_failure_leaves_env_untouched(self):
        self._switch_on()

        def boom(store):
            raise RuntimeError('store unavailable')
        env = {}
        note = self._apply(env, boom)
        self.assertTrue(note.startswith('fail RuntimeError'), note)
        self.assertEqual(env, {})

    def test_missing_certifi_file_is_fail_open(self):
        self._switch_on()
        env = {}
        note = ca_bundle.apply_env(env, bundle_dir=self.dir, enum=self._enum([(self.der[0], 'x509_asn', True)]),
                                   certifi_path=os.path.join(self.tmp.name, 'nope.pem'), platform='win32')
        self.assertTrue(note.startswith('fail '), note)
        self.assertEqual(env, {})

    def test_empty_store_is_noop(self):
        self._switch_on()
        env = {}
        self.assertEqual(self._apply(env, self._enum([])), '')
        self.assertEqual(env, {})
        self.assertEqual(self._files(), [])

    def test_permission_error_on_one_store_uses_the_other(self):
        self._switch_on()

        def enum(store):
            if store == 'CA':
                raise PermissionError('denied')
            return [(self.der[0], 'x509_asn', True)]
        env = {}
        self.assertIn('(+1)', self._apply(env, enum))


class CaBundleWiringCase(unittest.TestCase):
    """쓰는 곳이 빠지거나, 실패가 본작업을 죽이는 꼴로 바뀌지 않게."""

    def _src(self, name):
        with open(os.path.join(HERE, name), encoding='utf-8') as f:
            return f.read()

    def test_run_hidden_passes_bundle_to_child_and_never_dies_on_it(self):
        src = self._src('run_hidden.py')
        self.assertIn('ca_bundle.apply_env(env)', src)
        i = src.index('import ca_bundle')
        self.assertIn('try:', src[max(0, i - 80):i])
        self.assertLess(i, src.index('subprocess.run('))            # 자식을 띄우기 전에 환경에 넣는다

    def test_shared_modules_apply_it_on_import_guarded(self):
        for name in ('sb_client.py', 'api_usage.py'):
            src = self._src(name)
            m = re.search(r'try:\n\s+import ca_bundle as _ca_bundle\n\s+_ca_bundle\.apply_env\(\)\nexcept Exception:', src)
            self.assertIsNotNone(m, name)

    def test_bundle_dir_is_git_ignored(self):
        lines = [ln.strip() for ln in self._src('.gitignore').splitlines()]
        self.assertIn('.ca_bundle/', lines)

    def test_module_names_no_specific_certificate(self):
        # 공개 저장소다 — 회사 인증서의 지문(16진 40·64자)을 코드에 적지 않는다
        self.assertIsNone(re.search(r'\b[0-9A-Fa-f]{40}\b', self._src('ca_bundle.py')))

    def test_default_paths(self):
        self.assertEqual(ca_bundle.BUNDLE_DIR, os.path.join(HERE, '.ca_bundle'))
        self.assertEqual(ca_bundle.ENV_KEYS, ('SSL_CERT_FILE', 'REQUESTS_CA_BUNDLE'))
        self.assertEqual(tuple(ssl.SSLContext._windows_cert_stores), ca_bundle.WINDOWS_STORES)


if __name__ == '__main__':
    unittest.main()
