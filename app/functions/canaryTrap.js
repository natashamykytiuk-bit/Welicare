// The honeypot endpoints and the incident summariser.
//
// canaryTrap — an HTTP function behind the website's hosting rewrites
// (firebase.json) for paths attackers probe first: /.env, /api/**,
// /backup/**. The real website has no such paths, so nobody legitimate
// ever reaches it. It serves bait (a fake .env built from canaries.json)
// and fake error responses that leak a fake debug token, and records a hit
// (canaries.js) whenever a request carries any canary value.
// - Probes that carry no canary (scanners hitting /.env) are only logged
//   to Cloud Logging, not to Firestore, so internet background noise
//   can't run up writes or bury real alerts.
// - A flagged IP (one that already used a canary) gets 403 for everything.
//
// onCanaryHit — runs for each new canaryHits/* doc: gathers that IP's
// recent hits and writes canaryIncidents/{ipHash}, a summary of the attack
// plus a suggested next containment step, from the AI model (via ai.js's
// callModel) or, if that's unavailable, from summariseHits. It then logs
// the summary as a CRITICAL "welicare-canary" alert line.
//
// Owner notification: a Cloud Monitoring log-based alert policy on the
// CRITICAL jsonPayload.alert="welicare-canary" lines emails the owner (at
// most once per 5 minutes). It lives outside the app, so it keeps working
// if these functions fail; set it up with `npm run canary-alert` (see
// scripts/setupCanaryAlert.js).

const { onRequest } = require('firebase-functions/v2/https');
const { onDocumentCreated } = require('firebase-functions/v2/firestore');
const { getAdmin } = require('./shared');
const { enforceLimits, HOUR_MS } = require('./rateLimit');
const {
  hasRegistry,
  findCanariesIn,
  canaryValue,
  clientIp,
  ipHash,
  isIpFlagged,
  recordCanaryHit,
  summariseHits,
  buildIncidentPrompt,
} = require('./canaries');

// At most this many hits per IP per hour reach Firestore; beyond that an
// attacker hammering the trap is already flagged, alerted on and blocked,
// and more docs would only cost money.
const MAX_RECORDED_HITS_PER_HOUR = 30;
// How often (per IP) the AI model is asked for a fresh summary; hits in
// between get the plain summary, so a flood can't run up AI costs.
const AI_SUMMARY_EVERY_MS = 10 * 60 * 1000;

// The bait served at /.env. Shaped like the real thing an attacker hopes
// for; every value is a canary.
function fakeEnv() {
  return [
    'NODE_ENV=production',
    'WELICARE_ADMIN_API=https://welicare.ca/api/v1/admin',
    `WELICARE_ADMIN_USERNAME=${canaryValue('admin-username')}`,
    `WELICARE_ADMIN_PASSWORD=${canaryValue('admin-password')}`,
    `WELICARE_ADMIN_API_TOKEN=${canaryValue('admin-api-token')}`,
    `WELICARE_INTERNAL_API_KEY=${canaryValue('internal-api-key')}`,
    '',
  ].join('\n');
}

// A "leaky" error, the kind a misconfigured server returns: it carries a
// debug token (a canary) to see whether the attacker replays it.
function leakyError(res, status, error) {
  res.set('X-Debug-Token', canaryValue('debug-token'));
  res.status(status).json({
    error,
    debug: { token: canaryValue('debug-token'), hint: 'send as X-Debug-Token for verbose errors' },
  });
}

exports.canaryTrap = onRequest({ maxInstances: 2 }, async (req, res) => {
  // No registry deployed (see canaries.js): there's no bait to serve, so
  // behave like any missing page.
  if (!hasRegistry) {
    res.status(404).send('Not found');
    return;
  }
  const db = getAdmin().firestore();
  const ip = clientIp(req);
  const endpoint = `${req.method} ${req.path}`;

  // A flagged IP still has its request checked for canaries below (more
  // bait replayed is worth recording, within the hourly cap), but always
  // gets 403. The response is sent last: Cloud Run may stop giving the
  // instance CPU once a response has gone out.
  const flagged = await isIpFlagged(db, ip).catch(() => false);

  const found = findCanariesIn(req.headers, req.originalUrl, req.body);
  if (found.length) {
    let underCap = true;
    try {
      await enforceLimits(db, [
        {
          id: `canaryhit_${ipHash(ip)}`,
          max: MAX_RECORDED_HITS_PER_HOUR,
          windowMs: HOUR_MS,
          message: 'cap',
        },
      ]);
    } catch (e) {
      if (!e?.rateLimited) console.error('[canaryTrap] hit cap check failed', e);
      underCap = !e?.rateLimited;
    }
    if (underCap) {
      for (const canary of found.slice(0, 3)) {
        await recordCanaryHit(db, getAdmin().auth(), {
          canary,
          endpoint: `canaryTrap ${endpoint}`,
          attempted: `${req.method} ${req.path} presenting the ${canary.kind} canary "${canary.id}"`,
          rawRequest: req,
        });
      }
    }
  } else {
    // A probe with no canary: Cloud Logging only (see top of file).
    console.warn(
      JSON.stringify({
        severity: 'WARNING',
        alert: 'welicare-canary-probe',
        endpoint,
        ip,
        userAgent: String(req.headers['user-agent'] ?? '').slice(0, 300),
      })
    );
  }
  if (flagged) {
    res.status(403).json({ error: 'forbidden' });
  } else if (found.length) {
    // The canary "account" is locked (canaryState) — say so, like a real
    // API would, rather than revealing it was a trap.
    res.status(403).json({ error: 'account_locked' });
  } else if (req.path === '/.env') {
    res.type('text/plain').send(fakeEnv());
  } else if (req.path.startsWith('/api/')) {
    leakyError(res, 401, 'invalid_token');
  } else {
    leakyError(res, 404, 'not_found');
  }
});

exports.onCanaryHit = onDocumentCreated(
  { document: 'canaryHits/{hitId}', secrets: ['ANTHROPIC_API_KEY'] },
  async (event) => {
    const hit = event.data?.data();
    if (!hit?.ipHash) return;
    const db = getAdmin().firestore();
    const since = Date.now() - 24 * HOUR_MS;
    // One equality filter only, so no composite index is needed; the
    // time window is applied here.
    const snap = await db.collection('canaryHits').where('ipHash', '==', hit.ipHash).get();
    const hits = snap.docs
      .map((d) => d.data())
      .filter((h) => (h.atMs ?? 0) >= since)
      .sort((a, b) => a.atMs - b.atMs);
    const plain = summariseHits(hits.length ? hits : [hit]);

    const incidentRef = db.doc(`canaryIncidents/${hit.ipHash}`);
    const previous = (await incidentRef.get()).data();
    let aiSummary = previous?.aiSummary ?? null;
    let aiAtMs = previous?.aiAtMs ?? 0;
    // Skipped in the emulator: there's no API key there, and tests must
    // never reach the real provider.
    if (process.env.FUNCTIONS_EMULATOR !== 'true' && Date.now() - aiAtMs > AI_SUMMARY_EVERY_MS) {
      try {
        const { callModel } = require('./ai');
        aiSummary = (
          await callModel('You summarise security incidents briefly.', buildIncidentPrompt(hits))
        ).slice(0, 2000);
        aiAtMs = Date.now();
      } catch (e) {
        console.error('[onCanaryHit] AI summary unavailable, using the plain one', e?.message);
      }
    }

    const { FieldValue } = require('firebase-admin/firestore');
    await incidentRef.set(
      {
        ip: hit.ip,
        hitCount: hits.length,
        summary: plain.text,
        suggestedNextStep: plain.nextStep,
        aiSummary,
        aiAtMs,
        canaries: plain.canaries,
        endpoints: plain.endpoints,
        accounts: plain.accounts,
        // Anything wider than the automatic steps (edge IP block, disabling
        // a real account, taking the app offline) waits for the owner.
        widerContainment: 'needs owner approval',
        updatedAt: FieldValue.serverTimestamp(),
      },
      { merge: true }
    );
    console.error(
      JSON.stringify({
        severity: 'CRITICAL',
        alert: 'welicare-canary',
        message: `Canary incident from ${hit.ip}: ${hits.length} hit(s)`,
        summary: aiSummary ?? plain.text,
        suggestedNextStep: plain.nextStep,
      })
    );
  }
);
