// Canary (honeypot) detection: recognising a planted fake credential when
// someone tries to use it, and recording that as a "hit".
//
// The canaries themselves are defined in canaries.json, written by
// `npm run canaries -- rotate` (scripts/canaries.js explains each one and
// where it's planted). No legitimate flow uses any of them, so ANY use is
// an attacker who found the bait — there are no false positives to tune.
//
// What a hit does (recordCanaryHit):
// - one doc in canaryHits/* — the tamper-resistant log. firestore.rules
//   refuse every client read and write, so only Cloud Functions (Admin
//   SDK) can add to it and nobody can delete from inside the app;
// - flags the caller's IP in canaryBlocks/* for BLOCK_MS: canaryTrap then
//   refuses it outright and resolveSignInEmail gives it a much smaller
//   attempt limit (a rate limit, not a block, since a care home's staff
//   may share one public address with whoever is attacking from it);
// - marks the targeted canary locked in canaryState/* (it's fake, so
//   locking it costs nothing and shows the operator it's burned);
// - revokes the refresh tokens of the Firebase account that made the call,
//   if any — the session involved. That signs it out everywhere; it does
//   not disable the account, so a real person whose session was stolen can
//   sign straight back in;
// - writes one CRITICAL structured log line (the alert, see canaryTrap.js
//   for the AI summary that follows).
//
// Deliberately NOT done automatically: blocking an IP across the whole
// app, disabling accounts or shutting anything down. Those need the
// owner's approval (the incident summary suggests the next step instead).
//
// Like rateLimit.js, this file doesn't load firebase-functions, so the
// pure parts are unit-tested directly (tests/canaries.test.js).

const { createHash } = require('crypto');
// canaries.json is git-ignored (the repo is public, and a committed list
// would give the bait away), so a fresh clone has none until
// `npm run canaries -- rotate` is run. Without it nothing is a canary:
// every check below simply finds no match, and real flows are unaffected.
function loadRegistry() {
  try {
    return require('./canaries.json');
  } catch {
    console.warn('[canary] functions/canaries.json missing: canary detection is off.');
    return { canaries: [] };
  }
}
const registry = loadRegistry();

// How long a canary hit flags an IP address.
const BLOCK_MS = 24 * 60 * 60 * 1000;
// resolveSignInEmail's per-IP limit (per 15 minutes) for a flagged address,
// instead of the usual 20. Low enough to stop password guessing, high
// enough that a real person sharing the address can still sign in.
const FLAGGED_SIGNIN_MAX = 3;

// value → canary, for exact matching. Built once per instance.
const BY_VALUE = new Map(registry.canaries.map((c) => [c.value.toLowerCase(), c]));

/** The canary with exactly this value (case-insensitive), or null. */
function findCanary(value) {
  if (typeof value !== 'string' || !value) return null;
  return BY_VALUE.get(value.trim().toLowerCase()) ?? null;
}

/** The canary of a given kind with this value, or null. */
function findCanaryOfKind(kind, value) {
  const c = findCanary(value);
  return c && c.kind === kind ? c : null;
}

const canaryValue = (id) => registry.canaries.find((c) => c.id === id)?.value ?? null;

/**
 * Every canary value found anywhere in a request: headers, path, query
 * and body. Canaries are long random strings, so a substring search can't
 * match real traffic by accident. Returns the distinct canaries found.
 */
function findCanariesIn(...parts) {
  const text = parts
    .map((p) => (typeof p === 'string' ? p : JSON.stringify(p ?? '')))
    .join('\n')
    .toLowerCase();
  // Skip anything shorter than 12 characters so a short value could never
  // collide with ordinary text (all current values are longer).
  return registry.canaries.filter(
    (c) => c.value.length >= 12 && text.includes(c.value.toLowerCase())
  );
}

// The caller's IP: the LAST X-Forwarded-For entry (the one Google's front
// end appended; earlier ones are caller-chosen) — same reasoning as
// clientKey in contactRequest.js. rawRequest.ip is the emulator fallback.
function clientIp(rawRequest) {
  const forwarded = rawRequest?.headers?.['x-forwarded-for'];
  return (
    (typeof forwarded === 'string' && forwarded.split(',').pop().trim()) ||
    rawRequest?.ip ||
    'unknown'
  );
}

// Doc ids are a hash of the IP, so an address can't break a doc path.
const ipHash = (ip) => createHash('sha256').update(`canary:${ip}`).digest('hex').slice(0, 32);

/** Whether this IP has hit a canary in the last BLOCK_MS. */
async function isIpFlagged(db, ip) {
  const data = (await db.doc(`canaryBlocks/${ipHash(ip)}`).get()).data();
  return !!data && typeof data.until === 'number' && data.until > Date.now();
}

/**
 * Records one canary use and runs the automatic containment described at
 * the top of this file. Never throws: a failure is logged, and the caller
 * goes on to refuse the request exactly as it would have anyway.
 *
 * @param {FirebaseFirestore.Firestore} db
 * @param {{ revokeRefreshTokens: (uid: string) => Promise<void> } | null} auth
 * @param {{ canary: object, endpoint: string, attempted: string,
 *           rawRequest?: object, uid?: string|null }} hit
 */
async function recordCanaryHit(db, auth, { canary, endpoint, attempted, rawRequest, uid = null }) {
  try {
    const { FieldValue } = require('firebase-admin/firestore');
    const ip = clientIp(rawRequest);
    const hash = ipHash(ip);
    const userAgent = String(rawRequest?.headers?.['user-agent'] ?? '').slice(0, 300);

    // Revoke first, so the hit doc can say whether it worked. Never for a
    // uid that is itself a canary (it has no Auth user).
    let sessionRevoked = false;
    if (uid && auth && !findCanary(uid)) {
      try {
        await auth.revokeRefreshTokens(uid);
        sessionRevoked = true;
      } catch (e) {
        console.error('[canary] could not revoke session for', uid, e?.message);
      }
    }

    const entry = {
      at: FieldValue.serverTimestamp(),
      atMs: Date.now(),
      ip,
      ipHash: hash,
      userAgent,
      endpoint: String(endpoint).slice(0, 300),
      canaryId: canary.id,
      canaryKind: canary.kind,
      // What was tried, in words — never the submitted password or token
      // itself (a canary value is known anyway; anything else could be a
      // real secret the attacker also tried).
      attempted: String(attempted).slice(0, 300),
      uid,
      sessionRevoked,
    };
    const batch = db.batch();
    batch.set(db.collection('canaryHits').doc(), entry);
    batch.set(
      db.doc(`canaryBlocks/${hash}`),
      { ip, until: Date.now() + BLOCK_MS, hits: FieldValue.increment(1), lastCanaryId: canary.id },
      { merge: true }
    );
    batch.set(
      db.doc(`canaryState/${canary.id}`),
      { locked: true, lockedAt: FieldValue.serverTimestamp(), hits: FieldValue.increment(1) },
      { merge: true }
    );
    await batch.commit();

    // The alert. severity CRITICAL makes Cloud Logging show it as such; a
    // log-based alert policy on `jsonPayload.alert = "welicare-canary"`
    // emails the owner (scripts/setupCanaryAlert.js).
    console.error(
      JSON.stringify({
        severity: 'CRITICAL',
        alert: 'welicare-canary',
        message: `Canary "${canary.id}" used at ${entry.endpoint} from ${ip}`,
        ...entry,
        at: new Date(entry.atMs).toISOString(),
      })
    );
  } catch (e) {
    console.error('[canary] could not record hit on', canary?.id, e);
  }
}

/**
 * A plain-text incident summary built from hits alone, used when the AI
 * summary isn't available (and as the facts the AI is given). Pure.
 */
function summariseHits(hits) {
  const ips = [...new Set(hits.map((h) => h.ip))];
  const canaries = [...new Set(hits.map((h) => h.canaryId))];
  const endpoints = [...new Set(hits.map((h) => h.endpoint))];
  const accounts = [...new Set(hits.map((h) => h.uid).filter(Boolean))];
  const times = hits.map((h) => h.atMs).filter((t) => typeof t === 'number');
  const first = times.length ? new Date(Math.min(...times)).toISOString() : 'unknown';
  const last = times.length ? new Date(Math.max(...times)).toISOString() : 'unknown';
  const lines = [
    `${hits.length} canary hit(s) between ${first} and ${last}.`,
    `IP address(es): ${ips.join(', ')}.`,
    `Canaries used: ${canaries.join(', ')}.`,
    `Endpoints hit: ${endpoints.join(', ')}.`,
  ];
  if (accounts.length) {
    lines.push(
      `Signed-in account(s) involved (sessions revoked): ${accounts.join(', ')}. ` +
        'Treat these accounts as compromised.'
    );
  }
  // The default next step depends on what was touched: a real account
  // means its credentials leaked; otherwise the bait itself was found.
  const nextStep = accounts.length
    ? 'Contact the account owner(s), reset their password, and review their recent activity in the audit log.'
    : 'Find where the attacker found the bait (repository, backup or website), then rotate canaries with `npm run canaries -- rotate`. If hits continue, consider blocking the IP at the edge (needs your approval).';
  return { text: lines.join('\n'), nextStep, ips, canaries, endpoints, accounts };
}

/** The prompt asking the model for a short incident summary. Pure. */
function buildIncidentPrompt(hits) {
  const facts = hits.map((h) => ({
    at: typeof h.atMs === 'number' ? new Date(h.atMs).toISOString() : null,
    ip: h.ip,
    userAgent: h.userAgent,
    endpoint: h.endpoint,
    canary: h.canaryId,
    attempted: h.attempted,
    accountInvolved: !!h.uid,
  }));
  return [
    'You are a security assistant for a small healthcare app. Fake "canary" credentials',
    'were planted where attackers look; no real user ever uses them. These hits were recorded:',
    JSON.stringify(facts, null, 2),
    '',
    'In under 120 words: summarise what the attacker did (IP, canaries, endpoints, order),',
    'what they probably found, and suggest ONE next containment step for the owner.',
    'Automatic actions already taken: IP flagged for 24h, session revoked, canary locked.',
    'Do not suggest shutting down the app. Plain text only.',
  ].join('\n');
}

module.exports = {
  hasRegistry: registry.canaries.length > 0,
  BLOCK_MS,
  FLAGGED_SIGNIN_MAX,
  findCanary,
  findCanaryOfKind,
  findCanariesIn,
  canaryValue,
  clientIp,
  ipHash,
  isIpFlagged,
  recordCanaryHit,
  summariseHits,
  buildIncidentPrompt,
};
