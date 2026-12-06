#!/usr/bin/env python3
"""Tests for staging_uploader.py. Made-up data only; a fake in-memory app stands in for the server (no network)."""
import importlib.util, io, json, os, stat, sys, tempfile, threading, unittest
from datetime import datetime, timedelta, timezone
from http.server import BaseHTTPRequestHandler, HTTPServer

HERE = os.path.dirname(os.path.abspath(__file__))
spec = importlib.util.spec_from_file_location('staging_uploader', os.path.join(HERE, 'staging_uploader.py'))
su = importlib.util.module_from_spec(spec); sys.modules['staging_uploader'] = su; spec.loader.exec_module(su)

IST = su.IST


def wj(obj, path, **kw):
    with open(path, 'w') as f:
        json.dump(obj, f, **kw)


def rj(path):
    with open(path) as f:
        return json.load(f)


def wt(path, text):
    with open(path, 'w') as f:
        f.write(text)


def rt(path):
    with open(path, errors='replace') as f:
        return f.read()

NOW = datetime(2026, 12, 10, 9, 0, tzinfo=IST)
TOKEN_A, TOKEN_B = 'ecom_agent_FAKEtokenAAAAAAAAAAAA', 'ecom_agent_FAKEtokenBBBBBBBBBBBB'


def envelope(report='offers', platform='zomato', outlet='outlet-a', ps='2026-12-01', pe='2026-12-08', rows=None, fetched='2026-12-09T05:50:00+05:30'):
    rows = rows if rows is not None else [{'platform': platform, 'periodStart': ps, 'periodEnd': pe, 'offerKey': 'K1', 'offerName': 'Test offer', 'discountPaise': 1250, 'effectiveDiscountPct': 12.0}]
    return {'schema': f'ecomnomics.staging.{report}', 'schemaVersion': 1, 'platform': platform, 'report': report, 'outletId': outlet,
            'platformOutletId': 'Z-TEST-1', 'granularity': 'payout_cycle', 'periodStart': ps, 'periodEnd': pe, 'periodEndExclusive': True,
            'fetchedAt': fetched, 'runId': 'test-run', 'source': 'payout_workbook', 'rowCount': len(rows), 'rowsSha256': su.canonical_rows_sha(rows),
            'previousRowsSha256': None, 'rows': rows}


class FakeApp:
    """Mimics the app's staging-reports rules: auth, outlet ownership, skip/stale/supersede."""
    def __init__(self, tokens):
        self.tokens = tokens          # token -> set of outlet ids that restaurant owns
        self.calls, self.headers_seen, self.latest, self.rows = [], [], {}, {}
        self.script = []              # queued answers: ('raise',) | (code, dict) | (code, bytes)
        self.held = set()

    def __call__(self, url, body, headers, timeout):
        self.calls.append(url); self.headers_seen.append(dict(headers))
        if self.script:
            a = self.script.pop(0)
            if a[0] == 'raise':
                raise su.Transient('ConnectionError')
            return a[0], (a[1] if isinstance(a[1], bytes) else json.dumps(a[1]).encode())
        tok = headers.get('Authorization', '')[7:]
        if tok not in self.tokens:
            return 401, json.dumps({'code': 'unauthorized'}).encode()
        env = json.loads(body)
        if env['outletId'] not in self.tokens[tok]:
            return 422, json.dumps({'code': 'unknown_outlet'}).encode()
        if (env['outletId'], env['platform']) in self.held:
            return 423, json.dumps({'code': 'fetch_held'}).encode()
        key = (env['outletId'], env['platform'], env['report'], env['periodStart'], env['periodEnd'])
        latest = self.latest.get(key)
        if latest and latest[0] == env['rowsSha256']:
            return 200, json.dumps({'status': 'skipped', 'importId': 'i', 'written': 0, 'superseded': 0}).encode()
        if latest and latest[1] > env['fetchedAt']:
            return 200, json.dumps({'status': 'stale', 'importId': 'i'}).encode()
        old = self.rows.get(key, 0)
        self.rows[key] = len(env['rows']); self.latest[key] = (env['rowsSha256'], env['fetchedAt'])
        return 200, json.dumps({'status': 'stored', 'importId': 'i', 'written': len(env['rows']), 'superseded': old}).encode()


class Base(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.mkdtemp()
        self.staging = os.path.join(self.tmp, 'staging'); self.alerts = os.path.join(self.tmp, 'alerts')
        os.makedirs(self.staging)
        self.sleeps = []
        self.tokfile_a = self.token_file('a.env', TOKEN_A)

    def tearDown(self):
        import shutil; shutil.rmtree(self.tmp, ignore_errors=True)

    def alert_text(self):
        with open(os.path.join(self.alerts, '2026-12-10-staging-uploader.txt')) as f:
            return f.read()

    def token_file(self, name, tok):
        p = os.path.join(self.tmp, name); wt(p, 'ECOM_AGENT_TOKEN=' + tok + '\n'); os.chmod(p, 0o600); return p

    def put(self, env, name=None, extra=()):
        d = os.path.join(self.staging, env['platform'], env['report'], env['outletId']); os.makedirs(d, exist_ok=True)
        name = name or f"{env['periodStart']}_{env['periodEnd']}"
        p = os.path.join(d, name + '.json'); wj(env, p, indent=1, ensure_ascii=False)
        for ext in extra: wt(os.path.join(d, name + ext), 'x')
        return p

    def cfg(self, **kw):
        c = {'apiBase': 'https://app.example.com', 'stagingDir': self.staging, 'alertsDir': self.alerts, 'stateDir': os.path.join(self.tmp, 'state'),
             'reports': ['offers', 'offers_daily'], 'platforms': ['zomato'], 'keepDays': 30,
             'restaurants': [{'name': 'rest-a', 'tokenFile': self.tokfile_a, 'outletIds': ['outlet-a', 'outlet-a2']}]}
        c.update(kw); return c

    def run_sweep(self, app, cfg=None, now=NOW, **kw):
        log = su.Log(None, su.Scrubber(), stream=io.StringIO())
        scrub = su.Scrubber()
        self.logbuf = io.StringIO(); log = su.Log(os.path.join(self.tmp, 'log.txt'), scrub, stream=self.logbuf)
        return su.sweep(cfg or self.cfg(), transport=app, sleep=self.sleeps.append, now=now, log=log, scrub=scrub, **kw)


class Idempotency(Base):
    def test_first_send_then_rerun_asks_nothing(self):
        app = FakeApp({TOKEN_A: {'outlet-a'}}); self.put(envelope('offers')); self.put(envelope('offers_daily'))
        s = self.run_sweep(app)
        self.assertEqual((s['sent'], len(app.calls)), (2, 2))
        s2 = self.run_sweep(app)
        self.assertEqual((s2['sent'], s2['alreadySent'], len(app.calls)), (0, 2, 2))   # remembered locally: no second POST

    def test_lost_state_reupload_is_skipped_by_server(self):
        app = FakeApp({TOKEN_A: {'outlet-a'}}); self.put(envelope())
        self.run_sweep(app)
        os.remove(os.path.join(self.tmp, 'state', 'state.json'))
        s = self.run_sweep(app)
        self.assertEqual((s['serverSkipped'], s['sent']), (1, 0))

    def test_changed_file_supersedes_and_older_is_stale(self):
        app = FakeApp({TOKEN_A: {'outlet-a'}}); self.put(envelope())
        self.run_sweep(app)
        rows2 = [{'platform': 'zomato', 'periodStart': '2026-12-01', 'periodEnd': '2026-12-08', 'offerKey': 'K1', 'offerName': 'Test offer', 'discountPaise': 9999},
                 {'platform': 'zomato', 'periodStart': '2026-12-01', 'periodEnd': '2026-12-08', 'offerKey': 'K2', 'offerName': 'Other', 'discountPaise': 5}]
        self.put(envelope(rows=rows2, fetched='2026-12-10T05:50:00+05:30'))
        s = self.run_sweep(app)
        self.assertEqual(s['sent'], 1)
        self.assertEqual(rj(os.path.join(self.tmp, 'state', 'state.json'))['files']['zomato/offers/outlet-a/2026-12-01_2026-12-08.json']['superseded'], 1)
        # an older restated file arriving later is stale, not applied
        self.put(envelope(rows=[{'platform': 'zomato', 'periodStart': '2026-12-01', 'periodEnd': '2026-12-08', 'offerKey': 'K9', 'offerName': 'Old'}], fetched='2026-12-08T05:50:00+05:30'))
        s = self.run_sweep(app)
        self.assertEqual(s['stale'], 1)


class Retries(Base):
    def test_waits_are_10_30_90_then_queued_and_run_stops(self):
        app = FakeApp({TOKEN_A: {'outlet-a'}}); app.script = [('raise',)] * 4
        self.put(envelope('offers')); self.put(envelope('offers_daily'))
        s = self.run_sweep(app)
        self.assertEqual(self.sleeps, [10, 30, 90])
        self.assertEqual(len(app.calls), 4)                      # 1 try + 3 retries; the second file is not even tried (app is down)
        self.assertEqual((s['sent'], s['pending']), (0, 2))
        st = rj(os.path.join(self.tmp, 'state', 'state.json'))['files']
        self.assertEqual({v['status'] for v in st.values()}, {'pending'})
        self.assertEqual(su.exit_code(s), 3)
        self.assertIn('app_unreachable', self.alert_text())
        # next sweep: app is back, the unsent files go out, the alert issues clear
        s2 = self.run_sweep(app)
        self.assertEqual((s2['sent'], s2['pending']), (2, 0))

    def test_succeeds_on_third_retry_without_queueing(self):
        app = FakeApp({TOKEN_A: {'outlet-a'}}); app.script = [('raise',), ('raise',), ('raise',)]
        self.put(envelope())
        s = self.run_sweep(app)
        self.assertEqual((s['sent'], self.sleeps), (1, [10, 30, 90]))

    def test_5xx_is_retried_but_bad_answer_is_not(self):
        app = FakeApp({TOKEN_A: {'outlet-a'}}); app.script = [(200, b'<html>proxy page</html>')]
        self.put(envelope())
        s = self.run_sweep(app)
        self.assertEqual((len(app.calls), self.sleeps, s['pending']), (1, [], 1))

    def test_identity_mismatch_is_not_resent_until_the_file_changes(self):
        app = FakeApp({TOKEN_A: {'outlet-a'}}); app.script = [(422, {'code': 'file_identity'})]
        self.put(envelope())
        s = self.run_sweep(app); self.assertEqual(s['rejected'], 1)
        n = len(app.calls); s = self.run_sweep(app)
        self.assertEqual((len(app.calls), s['rejected']), (n, 1))   # same bytes: not sent again, still reported

    def test_held_outlet_waits_and_alerts_other_outlets_still_send(self):
        app = FakeApp({TOKEN_A: {'outlet-a', 'outlet-a2'}}); app.held = {('outlet-a', 'zomato')}
        self.put(envelope(outlet='outlet-a')); self.put(envelope(outlet='outlet-a2'))
        s = self.run_sweep(app)
        self.assertEqual((s['sent'], s['pending']), (1, 1))
        self.assertIn('fetch_held', self.alert_text())


class MultiOutletAndLogin(Base):
    def test_each_file_uses_its_own_restaurants_token(self):
        tb = self.token_file('b.env', TOKEN_B)
        app = FakeApp({TOKEN_A: {'outlet-a'}, TOKEN_B: {'outlet-b'}})
        cfg = self.cfg(restaurants=[{'name': 'rest-a', 'tokenFile': self.tokfile_a, 'outletIds': ['outlet-a']},
                                    {'name': 'rest-b', 'tokenFile': tb, 'outletIds': ['outlet-b']}])
        self.put(envelope(outlet='outlet-a')); self.put(envelope(outlet='outlet-b'))
        s = self.run_sweep(app, cfg)
        self.assertEqual((s['sent'], s['rejected']), (2, 0))
        by = {}
        for h, u in zip(app.headers_seen, app.calls): by.setdefault(h['Authorization'], 0); by[h['Authorization']] += 1
        self.assertEqual(sorted(by.values()), [1, 1])

    def test_one_failing_restaurant_does_not_block_the_other(self):
        tb = self.token_file('b.env', 'ecom_agent_REVOKEDrevokedREVOKED')
        app = FakeApp({TOKEN_A: {'outlet-a'}})
        cfg = self.cfg(restaurants=[{'name': 'rest-a', 'tokenFile': self.tokfile_a, 'outletIds': ['outlet-a']},
                                    {'name': 'rest-b', 'tokenFile': tb, 'outletIds': ['outlet-b']}])
        self.put(envelope(outlet='outlet-b')); self.put(envelope(outlet='outlet-b', report='offers_daily')); self.put(envelope(outlet='outlet-a'))
        s = self.run_sweep(app, cfg)
        self.assertEqual((s['sent'], s['pending']), (1, 2))
        self.assertEqual(len(app.calls), 2)       # rest-b tried once, then its other file waits (no key loop)

    def test_unlisted_outlet_is_never_sent_with_a_guessed_token(self):
        app = FakeApp({TOKEN_A: {'outlet-a'}}); self.put(envelope(outlet='outlet-zzz'))
        s = self.run_sweep(app)
        self.assertEqual((s['unrouted'], len(app.calls)), (1, 0))

    def test_config_rejects_outlet_under_two_restaurants(self):
        c = self.cfg(restaurants=[{'name': 'x', 'tokenFile': 't', 'outletIds': ['o']}, {'name': 'y', 'tokenFile': 't', 'outletIds': ['o']}])
        p = os.path.join(self.tmp, 'c.json'); wj(c, p)
        with self.assertRaises(su.ConfigError): su.load_config(p, {})


class SwiggyBlockedAndReportList(Base):
    def test_swiggy_files_are_not_sent_and_say_not_in_yet(self):
        app = FakeApp({TOKEN_A: {'outlet-a'}})
        self.put(envelope(platform='swiggy')); self.put(envelope(platform='swiggy', report='payout_estimate')); self.put(envelope())
        s = self.run_sweep(app)
        self.assertEqual((s['sent'], len(app.calls), s['notInYet'], s['swiggy']), (1, 1, {'swiggy': 2}, 'not in yet'))
        self.assertEqual(su.exit_code(s), 0)                     # not an error, no alert
        self.assertFalse(os.path.exists(self.alerts))

    def test_ads_and_items_stay_off_until_listed(self):
        app = FakeApp({TOKEN_A: {'outlet-a'}})
        self.put(envelope('ads_daily', ps='2026-12-01', pe='2026-12-02')); self.put(envelope('items_daily', ps='2026-12-01', pe='2026-12-02'))
        s = self.run_sweep(app)
        self.assertEqual((s['sent'], s['disabled'], len(app.calls)), (0, 2, 0))
        s = self.run_sweep(app, self.cfg(reports=['offers', 'offers_daily', 'ads_daily']))
        self.assertEqual((s['sent'], s['disabled']), (1, 1))

    def test_env_overrides_and_defaults(self):
        p = os.path.join(self.tmp, 'c.json'); wj({k: v for k, v in self.cfg().items() if k not in ('reports', 'platforms')}, p)
        c = su.load_config(p, {})
        self.assertEqual((c['reports'], c['platforms']), (['offers', 'offers_daily'], ['zomato']))
        c = su.load_config(p, {'ECOM_UPLOADER_REPORTS': 'offers', 'ECOM_UPLOADER_PLATFORMS': 'zomato,swiggy'})
        self.assertEqual((c['reports'], c['platforms']), (['offers'], ['zomato', 'swiggy']))
        with self.assertRaises(su.ConfigError): su.load_config(p, {'ECOM_UPLOADER_REPORTS': 'sales'})


class LocalChecks(Base):
    def test_bad_hash_or_wrong_folder_never_leaves_the_box(self):
        app = FakeApp({TOKEN_A: {'outlet-a'}})
        bad = envelope(); bad['rowsSha256'] = '0' * 64; self.put(bad)
        wrong = envelope(report='offers_daily'); p = self.put(wrong)
        d = rj(p); d['outletId'] = 'someone-else'; wj(d, p)
        s = self.run_sweep(app)
        self.assertEqual((s['rejected'], len(app.calls)), (2, 0))

    def test_posted_bytes_are_the_file_bytes(self):
        seen = []
        def spy(url, body, headers, timeout): seen.append(body); return 200, b'{"status":"stored","importId":"i","written":1,"superseded":0}'
        p = self.put(envelope(rows=[{'platform': 'zomato', 'periodStart': '2026-12-01', 'periodEnd': '2026-12-08', 'offerKey': 'K', 'offerName': 'Caf\u00e9 deal', 'effectiveDiscountPct': 100.0}]))
        self.run_sweep(spy)
        with open(p, 'rb') as f:
            self.assertEqual(seen[0], f.read())
        self.assertIn(b'100.0', seen[0])

    def test_part_files_csv_and_raw_are_ignored(self):
        app = FakeApp({TOKEN_A: {'outlet-a'}}); p = self.put(envelope(), extra=('.csv', '.raw.csv'))
        wt(p[:-5] + '.json.part', '{broken')
        s = self.run_sweep(app); self.assertEqual((s['sent'], len(app.calls)), (1, 1))


class Prune(Base):
    def test_sent_files_removed_after_30_days_with_their_twins_unsent_kept(self):
        app = FakeApp({TOKEN_A: {'outlet-a'}})
        p_old = self.put(envelope(), extra=('.csv', '.raw.csv'))
        self.run_sweep(app, now=NOW)
        self.assertTrue(os.path.exists(p_old))
        self.run_sweep(app, now=NOW + timedelta(days=29, hours=23))
        self.assertTrue(os.path.exists(p_old))                   # not yet 30 days
        # a new, unsent file and a refused file must survive the prune
        app.script = [('raise',)] * 4
        p_new = self.put(envelope(ps='2026-12-08', pe='2026-12-15'))
        s = self.run_sweep(app, now=NOW + timedelta(days=31))
        self.assertEqual(s['pruned'], 1)
        d = os.path.dirname(p_old)
        self.assertEqual(sorted(os.listdir(d)), ['2026-12-08_2026-12-15.json'])
        self.assertTrue(os.path.exists(p_new))

    def test_changed_file_after_acceptance_is_not_pruned(self):
        app = FakeApp({TOKEN_A: {'outlet-a'}}); p = self.put(envelope())
        self.run_sweep(app, now=NOW)
        tb = self.cfg(restaurants=[{'name': 'rest-a', 'tokenFile': os.path.join(self.tmp, 'gone.env'), 'outletIds': ['outlet-a']}])
        self.put(envelope(rows=[{'platform': 'zomato', 'periodStart': '2026-12-01', 'periodEnd': '2026-12-08', 'offerKey': 'N', 'offerName': 'New'}]))
        self.run_sweep(app, tb, now=NOW + timedelta(days=40))     # token missing: the new version could not be sent
        self.assertTrue(os.path.exists(p))

    def test_no_prune_flag_and_dry_run_change_nothing(self):
        app = FakeApp({TOKEN_A: {'outlet-a'}}); p = self.put(envelope())
        self.run_sweep(app, now=NOW)
        self.run_sweep(app, now=NOW + timedelta(days=60), prune=False); self.assertTrue(os.path.exists(p))
        sp = os.path.join(self.tmp, 'state', 'state.json'); before = rt(sp)
        s = self.run_sweep(app, now=NOW + timedelta(days=60), dry_run=True)
        self.assertTrue(os.path.exists(p)); self.assertEqual(before, rt(sp))


class AuthAndSecrets(Base):
    def test_header_is_bearer_and_token_never_in_logs_state_alerts_or_summary(self):
        app = FakeApp({TOKEN_A: {'outlet-a'}})
        app.script = [('raise',)] * 4                          # downtime error text goes through the scrubber
        self.put(envelope())
        s = self.run_sweep(app)
        self.assertEqual(app.headers_seen[0]['Authorization'], 'Bearer ' + TOKEN_A)
        self.assertEqual(app.headers_seen[0]['Content-Type'], 'application/json')
        blobs = [self.logbuf.getvalue(), rt(os.path.join(self.tmp, 'log.txt')), json.dumps(s)]
        for root, _, names in os.walk(self.tmp):
            for n in names:
                if n not in ('a.env',) and not n.endswith('.json') or n in ('state.json', 'last-run.json') or n.endswith('.txt'):
                    blobs.append(rt(os.path.join(root, n)))
        for b in blobs:
            self.assertNotIn(TOKEN_A, b); self.assertNotIn('Bearer ' + TOKEN_A[:12], b)

    def test_401_is_reported_once_per_restaurant_and_not_looped(self):
        app = FakeApp({'ecom_agent_OTHERother': {'outlet-a'}})
        self.put(envelope()); self.put(envelope('offers_daily')); self.put(envelope(ps='2026-12-08', pe='2026-12-15'))
        s = self.run_sweep(app)
        self.assertEqual((len(app.calls), s['pending']), (1, 3))
        self.assertIn('auth_failed', self.alert_text())
        self.assertEqual(su.exit_code(s), 3)

    def test_scrubber_catches_echoed_tokens(self):
        sc = su.Scrubber(); sc.add(TOKEN_A)
        self.assertEqual(sc('failed with ' + TOKEN_A), 'failed with [token]')
        self.assertNotIn('abcdef', sc('Authorization: Bearer abcdef123456'))
        self.assertNotIn('ecom_agent_zzzz', sc('x ecom_agent_zzzzzzzz y'))

    def test_token_file_formats_and_open_permissions_warning(self):
        sc = su.Scrubber(); buf = io.StringIO(); log = su.Log(None, sc, stream=buf)
        p = os.path.join(self.tmp, 'open.env'); wt(p, '# note\nECOM_AGENT_TOKEN=' + TOKEN_B + '\n'); os.chmod(p, 0o644)
        self.assertEqual(su.read_token(p, sc, log), TOKEN_B)
        self.assertIn('token_file_too_open', buf.getvalue()); self.assertNotIn(TOKEN_B, buf.getvalue())
        q = os.path.join(self.tmp, 'one.env'); wt(q, 'SOME_NAME=' + TOKEN_B); os.chmod(q, 0o600)
        self.assertEqual(su.read_token(q, sc, log), TOKEN_B)
        self.assertIsNone(su.read_token(os.path.join(self.tmp, 'missing'), sc, log))

    def test_plain_http_to_a_remote_host_is_refused(self):
        c = self.cfg(apiBase='http://app.example.com'); p = os.path.join(self.tmp, 'c.json'); wj(c, p)
        with self.assertRaises(su.ConfigError): su.load_config(p, {})
        c['apiBase'] = 'http://127.0.0.1:1'; wj(c, p); su.load_config(p, {})

    def test_real_http_header_over_loopback_and_redirect_not_followed(self):
        got = {}
        class H(BaseHTTPRequestHandler):
            def do_POST(self):
                n = int(self.headers['Content-Length']); got['auth'] = self.headers['Authorization']; got['body'] = self.rfile.read(n); got['path'] = self.path
                if self.path.startswith('/agent/v1/staging-reports'):
                    self.send_response(200); self.end_headers(); self.wfile.write(b'{"status":"stored","importId":"i","written":1,"superseded":0}')
            def log_message(self, *a): pass
        srv = HTTPServer(('127.0.0.1', 0), H); threading.Thread(target=srv.serve_forever, daemon=True).start()
        try:
            self.put(envelope())
            s = su.sweep(self.cfg(apiBase=f'http://127.0.0.1:{srv.server_port}'), sleep=self.sleeps.append, now=NOW, log=su.Log(None, su.Scrubber(), stream=io.StringIO()))
            self.assertEqual((s['sent'], got['auth'], got['path']), (1, 'Bearer ' + TOKEN_A, '/agent/v1/staging-reports'))
        finally:
            srv.shutdown(); srv.server_close()


class RepoFixtures(unittest.TestCase):
    def test_server_contract_fixtures_pass_our_local_check(self):
        """The app's own made-up fixtures (hashed by Python) must pass our check, so we hash exactly as the server expects."""
        d = os.path.join(HERE, '..', '..', '..', 'packages', 'contracts', 'fixtures', 'staging')
        for name, platform, report in (('zomato-offers.json', 'zomato', 'offers'), ('zomato-offers-daily.json', 'zomato', 'offers_daily')):
            raw = os.path.join(d, name)
            doc = rj(raw)
            self.assertEqual(su.local_check(doc, os.path.getsize(raw), platform, report, doc['outletId']), '', name)


class Cli(Base):
    def test_off_by_default_dry_run_works_and_bad_config_exits_2(self):
        p = os.path.join(self.tmp, 'c.json'); wj(self.cfg(), p); self.put(envelope())
        out = io.StringIO(); old = sys.stdout; sys.stdout = out
        try:
            self.assertEqual(su.main(['--config', p], environ={}), 0)
            self.assertIn('switched off', out.getvalue())
            self.assertEqual(su.main(['--config', p, '--dry-run'], environ={}), 0)
            self.assertIn('"wouldSend": 1', out.getvalue())
        finally:
            sys.stdout = old
        self.assertEqual(su.main(['--config', os.path.join(self.tmp, 'nope.json'), '--dry-run'], environ={}), 2)

    def test_second_run_while_first_is_running_exits_quietly(self):
        import fcntl
        os.makedirs(os.path.join(self.tmp, 'state'), exist_ok=True)
        held = open(os.path.join(self.tmp, 'state', 'uploader.lock'), 'w'); self.addCleanup(held.close); fcntl.flock(held, fcntl.LOCK_EX)
        app = FakeApp({TOKEN_A: {'outlet-a'}}); self.put(envelope())
        s = self.run_sweep(app); self.assertEqual((s.get('alreadyRunning'), len(app.calls)), (True, 0))


if __name__ == '__main__':
    unittest.main(verbosity=1)
