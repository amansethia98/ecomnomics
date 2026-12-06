#!/usr/bin/env python3
"""Send staged fetch-job files to the app's POST /agent/v1/staging-reports.

The private fetch job (not in this repository) writes one JSON envelope per outlet, report and
period under <staging>/<platform>/<report>/<outletId>/<name>.json. This script is the missing step:
it sweeps that folder and uploads the files, safely and more than once if needed. It never starts a
browser, never logs in, never reads a platform credential and never touches the fetch lock.

Safe to run as often as you like: the server skips rows it already has, and this script remembers
what was accepted (state file) so it does not even ask twice. Standard library only.

Exit codes: 0 all good (or switched off), 2 bad config, 3 something is waiting, was refused or needs a person.
"""
import argparse, contextlib, fcntl, hashlib, json, os, re, shutil, sys, time, urllib.error, urllib.request
from datetime import datetime, timedelta, timezone

IST = timezone(timedelta(hours=5, minutes=30))
STATE_VERSION = 1
MAX_BODY_BYTES = 8 * 1024 * 1024      # the app's cap for one staged file
MAX_ROWS = 50_000
RETRY_WAITS = (10, 30, 90)            # seconds before retry 1, 2, 3 (so up to 4 tries per file per run)
ALL_REPORTS = ('offers', 'offers_daily', 'ads_daily', 'items_daily', 'payout_estimate')
DEFAULT_REPORTS = ('offers', 'offers_daily')   # first ship; the rest are off until the config lists them
DEFAULT_PLATFORMS = ('zomato',)                # Swiggy is "not in yet"
DONE = ('sent', 'skipped', 'stale')            # server accepted or already had it
# 4xx answers that will not change if we send the same bytes again
PERMANENT = {'file_identity', 'hash_mismatch', 'unsupported_report', 'unsupported_schema_version', 'invalid_rows', 'invalid_body'}
NEEDS_SETUP = {'unknown_outlet', 'missing_platform_id'}   # an admin has to link the outlet; retried every sweep


class ConfigError(Exception):
    pass


class Transient(Exception):
    """Connection error, timeout or 5xx: worth retrying."""


# ---------------------------------------------------------------- logging that can never carry a token
class Scrubber:
    PATTERNS = (re.compile(r'Bearer\s+\S+', re.I), re.compile(r'ecom_agent_[A-Za-z0-9_\-]+'))

    def __init__(self):
        self.secrets = set()

    def add(self, value):
        if value and len(value) >= 6:
            self.secrets.add(value)

    def __call__(self, text):
        text = str(text)
        for s in sorted(self.secrets, key=len, reverse=True):
            text = text.replace(s, '[token]')
        for p in self.PATTERNS:
            text = p.sub('[token]', text)
        return text


class Log:
    def __init__(self, path, scrub, stream=None):
        self.path, self.scrub, self.stream = path, scrub, stream if stream is not None else sys.stderr

    def event(self, name, **kw):
        line = self.scrub(json.dumps({'at': datetime.now(IST).isoformat(timespec='seconds'), 'event': name, **kw}, default=str, ensure_ascii=False))
        if self.stream:
            print(line, file=self.stream)
        if self.path:
            try:
                with open(self.path, 'a', encoding='utf-8') as f:
                    f.write(line + '\n')
            except OSError:
                pass


# ---------------------------------------------------------------- config
def _read(path, mode='r'):
    with open(path, mode, **({} if 'b' in mode else {'encoding': 'utf-8'})) as f:
        return f.read()


def load_config(path, environ=None):
    env = os.environ if environ is None else environ
    cfg = {}
    if path:
        try:
            cfg = json.loads(_read(path))
        except (OSError, ValueError) as e:
            raise ConfigError(f'cannot read config: {type(e).__name__}')
    cfg = dict(cfg)
    cfg['apiBase'] = (env.get('ECOM_API') or cfg.get('apiBase') or '').rstrip('/')
    cfg['stagingDir'] = env.get('ECOM_STAGING_DIR') or cfg.get('stagingDir') or ''
    if not cfg['apiBase']:
        raise ConfigError('apiBase (or ECOM_API) is not set')
    if not cfg['stagingDir']:
        raise ConfigError('stagingDir (or ECOM_STAGING_DIR) is not set')
    if not re.match(r'^https://', cfg['apiBase']) and not re.match(r'^http://(localhost|127\.0\.0\.1)(:\d+)?(/|$)', cfg['apiBase']):
        raise ConfigError('apiBase must be https (plain http only for localhost): the token is never sent in clear text')
    cfg['stateDir'] = cfg.get('stateDir') or os.path.join(os.path.dirname(os.path.abspath(cfg['stagingDir'])), 'uploader-state')
    cfg['alertsDir'] = cfg.get('alertsDir') or ''
    cfg['keepDays'] = int(cfg.get('keepDays', 30))
    for key, env_name, default in (('reports', 'ECOM_UPLOADER_REPORTS', DEFAULT_REPORTS), ('platforms', 'ECOM_UPLOADER_PLATFORMS', DEFAULT_PLATFORMS)):
        raw = env.get(env_name)
        vals = [x.strip() for x in raw.split(',') if x.strip()] if raw is not None else cfg.get(key, list(default))
        cfg[key] = list(vals)
    bad = [r for r in cfg['reports'] if r not in ALL_REPORTS]
    if bad:
        raise ConfigError('unknown report kind in the reports list: ' + ', '.join(bad))
    bad = [p for p in cfg['platforms'] if p not in ('zomato', 'swiggy')]
    if bad:
        raise ConfigError('unknown platform in the platforms list: ' + ', '.join(bad))
    rests = cfg.get('restaurants') or []
    if not rests:
        raise ConfigError('restaurants is empty')
    seen = {}
    for r in rests:
        if not r.get('tokenFile') or not r.get('outletIds'):
            raise ConfigError('each restaurant needs tokenFile and outletIds')
        for oid in r['outletIds']:
            if oid in seen:
                raise ConfigError('an outlet id is listed under two restaurants')
            seen[oid] = r
        r.setdefault('name', 'restaurant')
    if '*' in seen and len(rests) > 1:
        raise ConfigError('"*" for outletIds is only allowed with a single restaurant')
    cfg['restaurants'] = rests
    return cfg


def read_token(path, scrub, log):
    """Token file is KEY=VALUE (ECOM_AGENT_TOKEN=...), the same file the fetch job already uses. Value is never printed."""
    try:
        mode = os.stat(path).st_mode & 0o777
        text = _read(path)
    except OSError:
        return None
    if mode & 0o077:
        log.event('token_file_too_open', note='the token file can be read by other users; run chmod 600 on it')
    value = None
    for line in text.splitlines():
        if '=' in line and not line.lstrip().startswith('#'):
            k, v = line.split('=', 1)
            if k.strip() == 'ECOM_AGENT_TOKEN':
                value = v.strip()
                break
    if value is None and text.count('=') >= 1 and len(text.strip().splitlines()) == 1:
        value = text.split('=', 1)[1].strip()
    if value:
        scrub.add(value)
    return value or None


# ---------------------------------------------------------------- transport
class _NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *a, **k):
        return None


def http_transport(url, body, headers, timeout=120):
    """Returns (status, bytes). Connection problems and 5xx raise Transient. A redirect is returned as-is (never followed)."""
    req = urllib.request.Request(url, data=body, headers=headers, method='POST')
    opener = urllib.request.build_opener(_NoRedirect)
    try:
        with opener.open(req, timeout=timeout) as r:
            return r.status, r.read()
    except urllib.error.HTTPError as e:
        data = e.read() if hasattr(e, 'read') else b''
        if e.code >= 500 or e.code in (408, 429):
            raise Transient(f'HTTP {e.code}')
        return e.code, data
    except (urllib.error.URLError, TimeoutError, ConnectionError, OSError) as e:
        raise Transient(type(e).__name__)


def post_with_retries(transport, url, body, headers, sleep, waits=RETRY_WAITS):
    last = None
    for i in range(len(waits) + 1):
        try:
            return transport(url, body, headers, 120)
        except Transient as e:
            last = e
            if i < len(waits):
                sleep(waits[i])
    raise last


# ---------------------------------------------------------------- local checks
def canonical_rows_sha(rows):
    return hashlib.sha256(json.dumps(rows, sort_keys=True, ensure_ascii=False).encode('utf-8')).hexdigest()


def local_check(doc, raw_len, platform, report, outlet_dir):
    """Returns '' when fine, else a short reason. Same checks the server makes, so a bad file never leaves the box."""
    if raw_len > MAX_BODY_BYTES:
        return 'file_too_large'
    if not isinstance(doc, dict) or not isinstance(doc.get('rows'), list):
        return 'not_an_envelope'
    if doc.get('schemaVersion') != 1:
        return 'unsupported_schema_version'
    if doc.get('schema') != f'ecomnomics.staging.{report}' or doc.get('report') != report:
        return 'report_mismatch'
    if doc.get('platform') != platform:
        return 'platform_mismatch'
    if str(doc.get('outletId')) != outlet_dir:
        return 'outlet_folder_mismatch'
    ps, pe = doc.get('periodStart'), doc.get('periodEnd')
    if not (isinstance(ps, str) and isinstance(pe, str) and pe > ps):
        return 'bad_period'
    if doc.get('rowCount') != len(doc['rows']) or len(doc['rows']) > MAX_ROWS:
        return 'row_count_mismatch'
    if canonical_rows_sha(doc['rows']) != doc.get('rowsSha256'):
        return 'hash_mismatch'
    return ''


# ---------------------------------------------------------------- state
def load_state(path):
    try:
        st = json.loads(_read(path))
        if st.get('version') == STATE_VERSION and isinstance(st.get('files'), dict):
            return st
    except (OSError, ValueError):
        pass
    return {'version': STATE_VERSION, 'files': {}}


def save_state(path, st):
    tmp = path + '.part'
    with open(tmp, 'w', encoding='utf-8') as f:
        json.dump(st, f, indent=1, sort_keys=True)
    os.replace(tmp, path)


def list_files(staging):
    """Yield (platform, report, outletDir, relpath, abspath). Ignores .part, .csv and .raw files."""
    out = []
    if not os.path.isdir(staging):
        return out
    for platform in sorted(os.listdir(staging)):
        for report in sorted(os.listdir(os.path.join(staging, platform))) if os.path.isdir(os.path.join(staging, platform)) else []:
            rdir = os.path.join(staging, platform, report)
            for outlet in sorted(os.listdir(rdir)) if os.path.isdir(rdir) else []:
                odir = os.path.join(rdir, outlet)
                for name in sorted(os.listdir(odir)) if os.path.isdir(odir) else []:
                    if name.endswith('.json') and not name.endswith('.json.part'):
                        out.append((platform, report, outlet, os.path.join(platform, report, outlet, name), os.path.join(odir, name)))
    return out


def route(cfg, outlet_id):
    for r in cfg['restaurants']:
        if outlet_id in r['outletIds']:
            return r
    for r in cfg['restaurants']:
        if '*' in r['outletIds']:
            return r
    return None


# ---------------------------------------------------------------- the sweep
def sweep(cfg, transport=http_transport, sleep=time.sleep, now=None, dry_run=False, prune=True, log=None, scrub=None):
    now = now or datetime.now(IST)
    scrub = scrub or Scrubber()
    os.makedirs(cfg['stateDir'], exist_ok=True)
    log = log or Log(os.path.join(cfg['stateDir'], 'uploader.log'), scrub)
    summary = {'sent': 0, 'serverSkipped': 0, 'stale': 0, 'alreadySent': 0, 'pending': 0, 'rejected': 0, 'unrouted': 0,
               'disabled': 0, 'pruned': 0, 'notInYet': {}, 'wouldSend': 0, 'issues': []}
    lock = open(os.path.join(cfg['stateDir'], 'uploader.lock'), 'w')
    try:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except OSError:
        lock.close()
        log.event('already_running')
        summary['alreadyRunning'] = True
        return summary
    try:
        return _sweep_locked(cfg, summary, transport, sleep, now, dry_run, prune, log, scrub)
    finally:
        lock.close()


def _sweep_locked(cfg, summary, transport, sleep, now, dry_run, prune, log, scrub):
    state_path = os.path.join(cfg['stateDir'], 'state.json')
    state = load_state(state_path)
    files = state['files']
    tokens = {}
    for r in cfg['restaurants']:
        tokens[r['name']] = read_token(r['tokenFile'], scrub, log)
    auth_failed, down, held = set(), False, set()

    def issue(kind, rel, detail=''):
        summary['issues'].append({'kind': kind, 'file': rel, 'detail': scrub(detail)})

    for platform, report, outlet, rel, path in list_files(cfg['stagingDir']):
        if platform not in cfg['platforms']:
            summary['notInYet'][platform] = summary['notInYet'].get(platform, 0) + 1
            continue
        if report not in cfg['reports']:
            summary['disabled'] += 1
            continue
        try:
            raw = _read(path, 'rb')
            doc = json.loads(raw)
        except (OSError, ValueError):
            summary['rejected'] += 1; issue('unreadable_file', rel); continue
        rec = files.get(rel) or {}
        why = local_check(doc, len(raw), platform, report, outlet)
        sha = doc.get('rowsSha256') if isinstance(doc, dict) else None
        if why:
            summary['rejected'] += 1; issue('local_check_failed', rel, why)
            files[rel] = {**rec, 'rowsSha256': sha, 'status': 'rejected_local', 'reason': why, 'attempts': rec.get('attempts', 0)}
            log.event('local_check_failed', file=rel, reason=why)
            continue
        if rec.get('rowsSha256') == sha and rec.get('status') in DONE:
            summary['alreadySent'] += 1; continue
        if rec.get('rowsSha256') == sha and rec.get('status') == 'rejected_server':
            summary['rejected'] += 1; issue('refused_by_app', rel, rec.get('reason', '')); continue   # same bytes will be refused again
        rest = route(cfg, outlet)
        if rest is None:
            summary['unrouted'] += 1; issue('outlet_not_in_config', rel); continue
        if dry_run:
            summary['wouldSend'] += 1; log.event('would_send', file=rel, restaurant=rest['name']); continue
        token = tokens.get(rest['name'])
        if not token:
            summary['pending'] += 1; issue('token_missing', rel, rest['name']); continue
        if down or rest['name'] in auth_failed or (outlet, platform) in held:
            summary['pending'] += 1; files[rel] = {**rec, 'rowsSha256': sha, 'status': 'pending', 'attempts': rec.get('attempts', 0)}; continue
        headers = {'Authorization': 'Bearer ' + token, 'Content-Type': 'application/json'}
        rec = {**rec, 'rowsSha256': sha, 'attempts': rec.get('attempts', 0) + 1, 'lastAttemptAt': now.isoformat(timespec='seconds')}
        try:
            code, body = post_with_retries(transport, cfg['apiBase'] + '/agent/v1/staging-reports', raw, headers, sleep)
        except Transient as e:
            down = True
            summary['pending'] += 1; issue('app_unreachable', rel, str(e))
            files[rel] = {**rec, 'status': 'pending', 'lastError': scrub(str(e))}
            log.event('app_unreachable', file=rel, error=str(e), attempts=rec['attempts'])
            continue
        try:
            data = json.loads(body) if body else {}
            if not isinstance(data, dict):
                raise ValueError
        except ValueError:
            summary['pending'] += 1; issue('answer_not_json', rel, f'HTTP {code}')
            files[rel] = {**rec, 'status': 'pending', 'lastError': f'HTTP {code} not JSON'}
            log.event('answer_not_json', file=rel, http=code)
            continue
        err = data.get('code')
        if code == 200 and data.get('status') in ('stored', 'skipped', 'stale'):
            st = {'stored': 'sent', 'skipped': 'skipped', 'stale': 'stale'}[data['status']]
            summary[{'sent': 'sent', 'skipped': 'serverSkipped', 'stale': 'stale'}[st]] += 1
            files[rel] = {**rec, 'status': st, 'sentAt': now.isoformat(timespec='seconds'), 'importId': data.get('importId'),
                          'written': data.get('written'), 'superseded': data.get('superseded'), 'lastError': None}
            log.event('uploaded', file=rel, result=data['status'], written=data.get('written'), superseded=data.get('superseded'), overlap=bool(data.get('overlap')))
            if data.get('overlap'):
                issue('overlap_note', rel, data.get('reason') or 'overlapping payout cycles')
        elif code == 401:
            auth_failed.add(rest['name']); summary['pending'] += 1; issue('auth_failed', rel, rest['name'])
            files[rel] = {**rec, 'status': 'pending', 'lastError': 'unauthorized'}
            log.event('auth_failed', restaurant=rest['name'])
        elif code == 423 or err == 'fetch_held':
            held.add((outlet, platform)); summary['pending'] += 1; issue('fetch_held', rel)
            files[rel] = {**rec, 'status': 'pending', 'lastError': 'fetch_held'}
            log.event('fetch_held', file=rel)
        elif err in NEEDS_SETUP:
            summary['pending'] += 1; issue('needs_setup', rel, err)
            files[rel] = {**rec, 'status': 'pending', 'lastError': err}
        elif 400 <= code < 500:
            summary['rejected'] += 1; issue('refused_by_app', rel, f'{code} {err or ""}')
            files[rel] = {**rec, 'status': 'rejected_server', 'reason': f'{code} {err or ""}'.strip(), 'lastError': err}
            log.event('refused_by_app', file=rel, http=code, code=err)
        else:   # redirect or anything odd
            summary['pending'] += 1; issue('unexpected_answer', rel, f'HTTP {code}')
            files[rel] = {**rec, 'status': 'pending', 'lastError': f'HTTP {code}'}
    if prune and not dry_run:
        summary['pruned'] = prune_old(cfg, state, now, log)
    if not dry_run:
        save_state(state_path, state)
    summary['platformsNotIn'] = sorted(summary['notInYet'])
    summary['swiggy'] = 'not in yet' if 'swiggy' not in cfg['platforms'] else 'enabled'
    if not dry_run:
        write_alert(cfg, summary, now)
        with open(os.path.join(cfg['stateDir'], 'last-run.json'), 'w', encoding='utf-8') as f:
            json.dump({'at': now.isoformat(timespec='seconds'), **summary}, f, indent=1, sort_keys=True)
    return summary


def prune_old(cfg, state, now, log):
    """Delete accepted files (and their .csv/.raw twins) once they have been accepted for keepDays. Never touches unsent or refused files."""
    cutoff = now - timedelta(days=cfg['keepDays'])
    n = 0
    for rel, rec in list(state['files'].items()):
        if rec.get('status') not in DONE or not rec.get('sentAt'):
            continue
        try:
            if datetime.fromisoformat(rec['sentAt']) > cutoff:
                continue
        except ValueError:
            continue
        path = os.path.join(cfg['stagingDir'], rel)
        try:   # a file that changed since it was accepted is a newer, unsent version: keep it
            if json.loads(_read(path)).get('rowsSha256') != rec.get('rowsSha256'):
                continue
        except (OSError, ValueError):
            pass
        d = os.path.dirname(path)
        stem = os.path.basename(path)[:-len('.json')]
        if os.path.isdir(d):
            for name in os.listdir(d):
                if name in (stem + '.json', stem + '.csv') or name.startswith(stem + '.raw'):
                    try:
                        os.remove(os.path.join(d, name))
                    except OSError:
                        pass
        try:
            os.rmdir(d)
        except OSError:
            pass
        del state['files'][rel]
        n += 1
        log.event('pruned', file=rel)
    return n


def write_alert(cfg, summary, now):
    if not cfg['alertsDir'] or not summary['issues']:
        return
    os.makedirs(cfg['alertsDir'], exist_ok=True)
    lines = [f'Offers uploader ({now:%d %b %Y %H:%M} IST): {len(summary["issues"])} thing(s) need a look.', '']
    words = {'app_unreachable': 'The app did not answer after 4 tries (10, 30 and 90 seconds apart). Files are kept and will be sent on the next run.',
             'auth_failed': 'The app refused the restaurant key. Someone has to check or replace that key; retrying will not help.',
             'fetch_held': 'The app has paused fetching for this outlet and platform. An admin has to clear the hold.',
             'refused_by_app': 'The app refused this file. The same file will not be sent again; a new fetch is needed.',
             'local_check_failed': 'The file failed our own check, so it was not sent.',
             'needs_setup': 'The outlet is not linked in the app yet (or has no platform id). It will retry every run.',
             'outlet_not_in_config': 'This outlet is not listed under any restaurant in the uploader config.',
             'token_missing': 'The restaurant key file is missing or empty.',
             'answer_not_json': 'The app answered with something that is not data (a web page?). Check the proxy route for /agent/v1/.',
             'unreadable_file': 'The file could not be read.', 'unexpected_answer': 'The app gave an unexpected answer.',
             'overlap_note': 'Stored, with overlapping payout cycles noted by the app (for information).'}
    for kind in sorted({i['kind'] for i in summary['issues']}):
        items = [i for i in summary['issues'] if i['kind'] == kind]
        lines.append(f'- {words.get(kind, kind)} [{kind}, {len(items)} file(s)]')
        for i in items[:5]:
            lines.append(f'    {i["file"]}' + (f' [{i["detail"]}]' if i['detail'] else ''))
    with open(os.path.join(cfg['alertsDir'], f'{now:%Y-%m-%d}-staging-uploader.txt'), 'w', encoding='utf-8') as f:
        f.write('\n'.join(lines) + '\n')


def exit_code(summary):
    bad = [i for i in summary['issues'] if i['kind'] != 'overlap_note']
    return 3 if bad else 0


def main(argv=None, environ=None, transport=http_transport, sleep=time.sleep):
    env = os.environ if environ is None else environ
    ap = argparse.ArgumentParser(description=__doc__.split('\n')[0])
    ap.add_argument('--config', default=env.get('ECOM_UPLOADER_CONFIG'))
    ap.add_argument('--dry-run', action='store_true', help='list what would be sent; no network, no state or file changes')
    ap.add_argument('--no-prune', action='store_true')
    a = ap.parse_args(argv)
    if str(env.get('ECOM_UPLOADER', '')).lower() not in ('1', 'on', 'true', 'yes') and not a.dry_run:
        print('staging uploader is switched off (set ECOM_UPLOADER=on to send)'); return 0
    try:
        cfg = load_config(a.config, env)
    except ConfigError as e:
        print('config error: ' + str(e), file=sys.stderr); return 2
    s = sweep(cfg, transport=transport, sleep=sleep, dry_run=a.dry_run, prune=not a.no_prune)
    print(json.dumps({k: v for k, v in s.items() if k != 'issues'}, sort_keys=True))
    return exit_code(s)


if __name__ == '__main__':
    sys.exit(main())
