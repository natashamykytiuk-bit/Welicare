// Unit tests for the honeypot canaries (functions/canaries.js and
// scripts/canaries.js): the registry is well-formed and obviously fake,
// the bait files match it, detection recognises canaries and nothing else,
// and — the safety check — no canary value appears anywhere in the
// codebase except the registry and the bait files.
//
// The end-to-end checks (a hit alerts and blocks, a real user is
// unaffected) are in tests/functions/canaries.functions.test.js; the rules
// keeping the hit log out of clients' reach in tests/rules/.

const fs = require('fs');
const path = require('path');
// canaries.json is git-ignored (see app/.gitignore), so on a fresh clone
// there are no canaries to test until `npm run canaries -- rotate` is run;
// these tests are skipped rather than failing there.
const REGISTRY_FILE = path.join(__dirname, '..', 'functions', 'canaries.json');
const registry = fs.existsSync(REGISTRY_FILE) ? require(REGISTRY_FILE) : { canaries: [] };
const describeIfRegistry = registry.canaries.length ? describe : describe.skip;
const canaries = require('../functions/canaries');
const { BAIT_FILES, generateRegistry, renderBait } = require('../scripts/canaries');

const APP_DIR = path.join(__dirname, '..');
const REPO_DIR = path.join(APP_DIR, '..');
const value = (id) => registry.canaries.find((c) => c.id === id).value;

describeIfRegistry('canary registry', () => {
  it('has unique ids and values, each long enough to never match by accident', () => {
    const ids = registry.canaries.map((c) => c.id);
    const values = registry.canaries.map((c) => c.value.toLowerCase());
    expect(new Set(ids).size).toBe(ids.length);
    expect(new Set(values).size).toBe(values.length);
    for (const v of values) expect(v.length).toBeGreaterThanOrEqual(12);
  });

  it('points at nothing real: undeliverable email, made-up token formats', () => {
    // .invalid is reserved (RFC 2606) and can never be delivered.
    expect(value('admin-email')).toMatch(/@welicare-ops\.invalid$/);
    for (const c of registry.canaries.filter((c) => c.kind === 'token')) {
      expect(c.value).toMatch(/^(wlc_live_|wlc_sk_|dbg_)/);
    }
  });

  it('rotation makes a completely new set', () => {
    const next = generateRegistry();
    const old = new Set(registry.canaries.map((c) => c.value));
    expect(next.canaries.map((c) => c.id)).toEqual(registry.canaries.map((c) => c.id));
    for (const c of next.canaries) expect(old.has(c.value)).toBe(false);
  });

  it('bait files on disk are exactly what the registry renders', () => {
    for (const [rel, contents] of Object.entries(renderBait(registry))) {
      expect(fs.readFileSync(path.join(APP_DIR, rel), 'utf8')).toBe(contents);
    }
  });
});

describeIfRegistry('canary detection', () => {
  it('finds a canary by exact value, case-insensitively', () => {
    expect(canaries.findCanary(value('admin-username').toUpperCase())?.id).toBe('admin-username');
    expect(canaries.findCanaryOfKind('residentId', value('resident-1'))?.id).toBe('resident-1');
    // Right value, wrong kind: not a match for that check.
    expect(canaries.findCanaryOfKind('username', value('resident-1'))).toBeNull();
  });

  it('ignores ordinary values', () => {
    for (const v of ['', null, undefined, 'admin', 'maria.k', 'abc123', 'Bearer xyz']) {
      expect(canaries.findCanary(v)).toBeNull();
    }
    expect(
      canaries.findCanariesIn({ authorization: 'Bearer real-looking-token' }, '/api/x')
    ).toEqual([]);
  });

  it('finds canaries anywhere in a request', () => {
    const found = canaries.findCanariesIn(
      { authorization: `Bearer ${value('admin-api-token')}` },
      '/api/v1/admin/export',
      { apiKey: value('internal-api-key') }
    );
    expect(found.map((c) => c.id).sort()).toEqual(['admin-api-token', 'internal-api-key']);
  });

  it('uses the last X-Forwarded-For address, which callers cannot choose', () => {
    expect(
      canaries.clientIp({ headers: { 'x-forwarded-for': '1.1.1.1, 203.0.113.9' }, ip: '10.0.0.1' })
    ).toBe('203.0.113.9');
    expect(canaries.clientIp({ headers: {}, ip: '10.0.0.1' })).toBe('10.0.0.1');
    expect(canaries.ipHash('203.0.113.9')).toMatch(/^[0-9a-f]{32}$/);
  });
});

describeIfRegistry('incident summary', () => {
  const hits = [
    {
      atMs: 1000,
      ip: '203.0.113.9',
      canaryId: 'admin-username',
      endpoint: 'resolveSignInEmail',
      uid: null,
    },
    {
      atMs: 2000,
      ip: '203.0.113.9',
      canaryId: 'resident-1',
      endpoint: 'generateSuggestions',
      uid: 'u1',
    },
  ];

  it('names the IP, canaries, endpoints and accounts involved', () => {
    const s = canaries.summariseHits(hits);
    expect(s.text).toContain('2 canary hit(s)');
    expect(s.text).toContain('203.0.113.9');
    expect(s.canaries).toEqual(['admin-username', 'resident-1']);
    expect(s.endpoints).toEqual(['resolveSignInEmail', 'generateSuggestions']);
    expect(s.accounts).toEqual(['u1']);
    expect(s.nextStep).toMatch(/reset their password/);
  });

  it('never suggests shutting the app down', () => {
    const prompt = canaries.buildIncidentPrompt(hits);
    expect(prompt).toContain('Do not suggest shutting down the app');
    expect(canaries.summariseHits([hits[0]]).nextStep).toMatch(/needs your approval/);
  });
});

// The grep safety check: every file that contains a canary value must be
// on this list. Anything else would mean a canary leaked into a
// legitimate path (real code, docs, seed data or the UI).
const ALLOWED = new Set([
  'app/functions/canaries.json',
  ...Object.values(BAIT_FILES).map((f) => `app/${f}`),
]);
const SKIP_DIRS = new Set([
  'node_modules',
  '.git',
  'dist',
  '.expo',
  'web-build',
  '.firebase',
  'secrets',
  'Claude outputs',
]);
const TEXT_EXT =
  /\.(js|jsx|ts|tsx|json|md|txt|rules|env|bak|py|yml|yaml|html|css|ipynb|csv)$|^\.env/;

function* walk(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (SKIP_DIRS.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) yield* walk(full);
    else if (TEXT_EXT.test(entry.name) && fs.statSync(full).size < 2_000_000) yield full;
  }
}

describeIfRegistry('canaries appear only in bait and the registry', () => {
  it('no other file in the repo contains a canary value', () => {
    const values = registry.canaries.map((c) => c.value);
    const offenders = [];
    for (const file of walk(REPO_DIR)) {
      const rel = path.relative(REPO_DIR, file).split(path.sep).join('/');
      if (ALLOWED.has(rel)) continue;
      const text = fs.readFileSync(file, 'utf8');
      for (const v of values) if (text.includes(v)) offenders.push(`${rel}: ${v}`);
    }
    expect(offenders).toEqual([]);
  });
});
