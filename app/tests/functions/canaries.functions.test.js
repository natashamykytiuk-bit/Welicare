// End-to-end tests for the honeypot (functions/canaries.js, canaryTrap.js)
// against the emulators: each canary fails, a hit is logged, the owner
// alert (canaryIncidents + CRITICAL log) is produced, the attacker's IP is
// flagged and their session revoked — and a real user signing in, even
// from the same flagged address, still gets in.
//
// Run with `npm run test:functions` (Auth, Firestore and Functions
// emulators under "demo-welicare", which can never reach real data).
//
// Requests are sent with raw fetch rather than the client SDK so each can
// carry its own X-Forwarded-For (the attacker's / real user's address) and
// User-Agent, the way they'd arrive through Google's front end.

const fs = require('fs');
const path = require('path');
// canaries.json is git-ignored (see app/.gitignore), so on a fresh clone
// there are no canaries to test until `npm run canaries -- rotate` is run;
// these tests are skipped rather than failing there.
const REGISTRY_FILE = path.join(__dirname, '../..', 'functions', 'canaries.json');
const registry = fs.existsSync(REGISTRY_FILE) ? require(REGISTRY_FILE) : { canaries: [] };
const describeIfRegistry = registry.canaries.length ? describe : describe.skip;
const { ipHash } = require('../../functions/canaries');

const fromFunctions = (id) =>
  require(require.resolve(id, { paths: [path.join(__dirname, '..', '..', 'functions')] }));
const { initializeApp: initializeAdminApp, deleteApp } = fromFunctions('firebase-admin/app');
const { getFirestore } = fromFunctions('firebase-admin/firestore');

const PROJECT = 'demo-welicare';
const REGION = 'northamerica-northeast1';
const canary = (id) => registry.canaries.find((c) => c.id === id).value;
// Documentation-range addresses (RFC 5737): never real.
const ATTACKER_IP = '203.0.113.66';
const SIGNIN_ATTACKER_IP = '203.0.113.77';
const REAL_USER_IP = '198.51.100.10';

let adminApp;
let db;
let functionsBase;
let authBase;

beforeAll(async () => {
  if (!process.env.FIRESTORE_EMULATOR_HOST || !process.env.FIREBASE_AUTH_EMULATOR_HOST) {
    throw new Error('Run these through `npm run test:functions` so the emulators are running.');
  }
  adminApp = initializeAdminApp({ projectId: PROJECT }, 'canary-tests');
  db = getFirestore(adminApp);
  // The Functions emulator's port, asked of the emulator hub (which
  // emulators:exec announces), so this also works on non-default ports.
  let functionsHost = '127.0.0.1:5001';
  if (process.env.FIREBASE_EMULATOR_HUB) {
    const list = await (
      await fetch(`http://${process.env.FIREBASE_EMULATOR_HUB}/emulators`)
    ).json();
    if (list.functions) functionsHost = `${list.functions.host}:${list.functions.port}`;
  }
  functionsBase = `http://${functionsHost}/${PROJECT}/${REGION}`;
  authBase = `http://${process.env.FIREBASE_AUTH_EMULATOR_HOST}/identitytoolkit.googleapis.com/v1`;
});

afterAll(async () => {
  await deleteApp(adminApp);
});

/** A request to the canaryTrap HTTP function. */
function trap(urlPath, { ip, headers = {} } = {}) {
  return fetch(`${functionsBase}/canaryTrap${urlPath}`, {
    headers: { 'x-forwarded-for': ip, 'user-agent': 'sqlmap/1.8 (test)', ...headers },
  });
}

/** A callable function, called the way the client SDK does it. */
async function callable(name, data, { ip, idToken } = {}) {
  const res = await fetch(`${functionsBase}/${name}`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-forwarded-for': ip,
      'user-agent': 'canary-test',
      ...(idToken ? { authorization: `Bearer ${idToken}` } : {}),
    },
    body: JSON.stringify({ data }),
  });
  return res.json();
}

/** Auth emulator admin call (the "owner" token is its admin credential). */
async function authAdmin(method, body) {
  const res = await fetch(`${authBase}/projects/${PROJECT}/accounts:${method}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer owner' },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`Auth emulator ${method} failed: ${await res.text()}`);
  return res.json();
}

/** A verified email/password account; returns { uid, idToken }. */
async function newAccount(email, password) {
  const res = await fetch(`${authBase}/accounts:signUp?key=fake`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password, returnSecureToken: true }),
  });
  const { localId } = await res.json();
  await authAdmin('update', { localId, emailVerified: true });
  // A fresh sign-in so the ID token carries email_verified: true.
  const signIn = await fetch(`${authBase}/accounts:signInWithPassword?key=fake`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password, returnSecureToken: true }),
  });
  return { uid: localId, idToken: (await signIn.json()).idToken };
}

const validSince = async (uid) =>
  (await authAdmin('lookup', { localId: [uid] })).users[0].validSince;

const hitsFrom = async (ip) =>
  (await db.collection('canaryHits').where('ip', '==', ip).get()).docs.map((d) => d.data());

/** Polls until fn() returns something truthy (for the Firestore trigger). */
async function eventually(fn, timeoutMs = 30000) {
  const end = Date.now() + timeoutMs;
  for (;;) {
    const result = await fn();
    if (result) return result;
    if (Date.now() > end) throw new Error('timed out waiting');
    await new Promise((r) => setTimeout(r, 500));
  }
}

describeIfRegistry('canaryTrap: bait endpoints', () => {
  test('a probe gets bait but is not logged as a hit', async () => {
    const res = await trap('/.env', { ip: ATTACKER_IP });
    expect(res.status).toBe(200);
    expect(await res.text()).toContain(canary('admin-api-token'));
    expect(await hitsFrom(ATTACKER_IP)).toEqual([]);
  });

  test('error responses leak the debug-token canary', async () => {
    const res = await trap('/api/v1/admin/export', { ip: ATTACKER_IP });
    expect(res.status).toBe(401);
    expect(res.headers.get('x-debug-token')).toBe(canary('debug-token'));
  });

  test('replaying a canary token fails, is logged, locks the canary and flags the IP', async () => {
    const res = await trap('/api/v1/admin/export', {
      ip: ATTACKER_IP,
      headers: { authorization: `Bearer ${canary('admin-api-token')}` },
    });
    // Fails authorisation, and grants nothing.
    expect(res.status).toBe(403);

    const [hit] = await hitsFrom(ATTACKER_IP);
    expect(hit).toMatchObject({
      ip: ATTACKER_IP,
      canaryId: 'admin-api-token',
      userAgent: 'sqlmap/1.8 (test)',
      endpoint: 'canaryTrap GET /api/v1/admin/export',
    });
    expect(hit.at).toBeTruthy();
    expect(hit.attempted).toMatch(/admin-api-token/);

    expect((await db.doc('canaryState/admin-api-token').get()).data()).toMatchObject({
      locked: true,
    });
    const block = (await db.doc(`canaryBlocks/${ipHash(ATTACKER_IP)}`).get()).data();
    expect(block.until).toBeGreaterThan(Date.now());

    // Every other canary token fails too.
    for (const id of ['internal-api-key', 'debug-token']) {
      const again = await trap('/api/v1/admin/users', {
        ip: '203.0.113.99',
        headers: { 'x-api-key': canary(id) },
      });
      expect(again.status).toBe(403);
    }
  });

  test('the flagged IP is then refused everywhere on the trap', async () => {
    expect((await trap('/.env', { ip: ATTACKER_IP })).status).toBe(403);
  });

  test('the owner alert (incident summary with next step) is written', async () => {
    const incident = await eventually(async () =>
      (await db.doc(`canaryIncidents/${ipHash(ATTACKER_IP)}`).get()).data()
    );
    expect(incident.summary).toContain(ATTACKER_IP);
    expect(incident.canaries).toContain('admin-api-token');
    expect(incident.suggestedNextStep).toMatch(/rotate canaries/);
    expect(incident.widerContainment).toBe('needs owner approval');
  });
});

describeIfRegistry('resolveSignInEmail: the fake admin', () => {
  beforeAll(async () => {
    // What `npm run canaries -- reserve` writes.
    await db.doc(`usernames/${canary('admin-username')}`).set({ uid: canary('admin-uid') });
  });

  test('canary username + bait password fails like any wrong login, and is logged', async () => {
    const reply = await callable(
      'resolveSignInEmail',
      { username: canary('admin-username'), password: canary('admin-password') },
      { ip: SIGNIN_ATTACKER_IP }
    );
    expect(reply.error?.status).toBe('NOT_FOUND');
    expect(reply.result).toBeUndefined();

    const [hit] = await hitsFrom(SIGNIN_ATTACKER_IP);
    expect(hit).toMatchObject({ canaryId: 'admin-username', endpoint: 'resolveSignInEmail' });
    expect(hit.attempted).toMatch(/bait password/);
    // The password itself is never stored.
    expect(JSON.stringify(hit)).not.toContain(canary('admin-password'));
  });

  test('the canary account cannot sign in through Firebase Auth either', async () => {
    const res = await fetch(`${authBase}/accounts:signInWithPassword?key=fake`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: canary('admin-email'), password: canary('admin-password') }),
    });
    expect(res.ok).toBe(false);
  });
});

describeIfRegistry('a real user is not affected', () => {
  const email = 'canary-real-user@example.com';
  const password = 'real-user-test-pass-1';
  let real;

  beforeAll(async () => {
    real = await newAccount(email, password);
    await db.doc(`users/${real.uid}`).set({ username: 'realcarer', fullName: 'Real Carer' });
    await db.doc('usernames/realcarer').set({ uid: real.uid });
  });

  test('signs in by username from their own address', async () => {
    const reply = await callable(
      'resolveSignInEmail',
      { username: 'realcarer', password },
      { ip: REAL_USER_IP }
    );
    expect(reply.result).toEqual({ email });
  });

  test('still signs in from the attacker-flagged address (rate-limited, not blocked)', async () => {
    const reply = await callable(
      'resolveSignInEmail',
      { username: 'realcarer', password },
      { ip: SIGNIN_ATTACKER_IP }
    );
    expect(reply.result).toEqual({ email });
  });

  test('their session was never revoked and no hit names them', async () => {
    const hits = (await db.collection('canaryHits').get()).docs.map((d) => d.data());
    expect(hits.some((h) => h.uid === real.uid)).toBe(false);
    const before = await validSince(real.uid);
    await callable('resolveSignInEmail', { username: 'realcarer', password }, { ip: REAL_USER_IP });
    expect(await validSince(real.uid)).toBe(before);
  });
});

describeIfRegistry('generateSuggestions: canary resident', () => {
  test('is refused, logged, and the calling session is revoked', async () => {
    const attacker = await newAccount('canary-attacker@example.com', 'attacker-test-pass-1');
    const before = await validSince(attacker.uid);
    // validSince has one-second resolution.
    await new Promise((r) => setTimeout(r, 1100));

    const reply = await callable(
      'generateSuggestions',
      { kind: 'conversation', residentId: canary('resident-1') },
      { ip: '203.0.113.88', idToken: attacker.idToken }
    );
    expect(reply.error?.status).toBe('PERMISSION_DENIED');

    const [hit] = await hitsFrom('203.0.113.88');
    expect(hit).toMatchObject({ canaryId: 'resident-1', uid: attacker.uid, sessionRevoked: true });
    expect(Number(await validSince(attacker.uid))).toBeGreaterThan(Number(before));
  });
});
