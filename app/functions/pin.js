// The PIN that guards staff and family modes, set and checked on the server.
//
// It used to be checked on the device: the app read users/{uid}.pinHash (an
// unsalted SHA-256 of 4 digits) and compared it locally, with the attempt
// limit kept in screen state. So anyone at a signed-in device could reopen
// the PIN screen for unlimited guesses, or read the hash and reverse it in
// a moment. Now:
// - setPin stores a salted scrypt hash in pinSecrets/{uid}, which the app
//   can't read or write (no rule for it in firestore.rules), and sets
//   users/{uid}.hasPin so onboarding knows a PIN exists;
// - verifyPin checks a guess there and counts wrong ones in
//   rateLimits/pin_{uid}, which the app can't reset either.
// Pure hashing lives in pinHash.js (unit-tested without the emulator).

const { onCall, HttpsError } = require('firebase-functions/v2/https');
const { requireRecentLogin } = require('./authChecks');
const { getAdmin } = require('./shared');
const { isValidPin, hashNewPin, pinMatches, legacyPinMatches } = require('./pinHash');

// Wrong guesses allowed per window. 10 per 15 minutes is ~1,000 a day, so
// guessing one of 10,000 PINs takes days and shows up in rateLimits. It's
// kept above a handful on purpose: a resident tapping the lock pad must not
// lock the caregiver out for long, and Forgot PIN (password + setPin)
// clears the counter at once.
const PIN_MAX_FAILURES = 10;
const PIN_WINDOW_MS = 15 * 60 * 1000;

function requireSignedIn(request) {
  if (!request.auth) throw new HttpsError('unauthenticated', 'You must be signed in.');
  return request.auth.uid;
}

// Sets (or changes) the caller's PIN. The first PIN can be set at any time
// — onboarding can reach PINSetupScreen long after sign-in — but changing an
// existing one needs the password entered in the last 5 minutes
// (requireRecentLogin), which ForgotPinScreen does first. Otherwise anyone
// holding a signed-in device could just set a new PIN. Same rule the
// Firestore rules used to enforce on pinHash.
exports.setPin = onCall(async (request) => {
  const uid = requireSignedIn(request);
  const pin = request.data?.pin;
  if (!isValidPin(pin)) throw new HttpsError('invalid-argument', 'A PIN must be 4 digits.');
  const db = getAdmin().firestore();
  const { FieldValue } = require('firebase-admin/firestore');
  const userRef = db.doc(`users/${uid}`);
  const secretRef = db.doc(`pinSecrets/${uid}`);

  const [user, secret] = await Promise.all([userRef.get(), secretRef.get()]);
  if (!user.exists) throw new HttpsError('failed-precondition', 'Your profile is not set up yet.');
  const hasPinAlready = secret.exists || !!user.data().pinHash;
  if (hasPinAlready) requireRecentLogin(request);

  // Hashed before the batch: scrypt is slow and needn't hold anything open.
  const record = await hashNewPin(pin);
  const batch = db.batch();
  batch.set(secretRef, { ...record, updatedAt: FieldValue.serverTimestamp() });
  // pinHash is the old client-readable field; it goes as soon as there's a
  // server-side PIN to replace it.
  batch.update(userRef, { hasPin: true, pinHash: FieldValue.delete() });
  // A fresh PIN starts with a clean slate of guesses, so a caregiver locked
  // out by wrong taps can get back in through Forgot PIN right away.
  batch.delete(db.doc(`rateLimits/pin_${uid}`));
  await batch.commit();
  return { ok: true };
});

// Checks a PIN guess for the caller. Answers { ok: true | false } for a
// right or wrong PIN, and refuses with resource-exhausted once
// PIN_MAX_FAILURES wrong guesses have been made in the window. Only wrong
// guesses count, and a right one clears them.
exports.verifyPin = onCall(async (request) => {
  const uid = requireSignedIn(request);
  const pin = request.data?.pin;
  const db = getAdmin().firestore();
  const { FieldValue } = require('firebase-admin/firestore');
  const limitRef = db.doc(`rateLimits/pin_${uid}`);
  const tooMany = new HttpsError(
    'resource-exhausted',
    'Too many incorrect attempts. Please wait 15 minutes, or use Forgot PIN.',
    { reason: 'rate-limited' }
  );

  // Refuse before checking anything once the limit is reached, so a
  // locked-out caller learns nothing more from further guesses.
  const now = Date.now();
  const limit = (await limitRef.get()).data();
  const inWindow = !!limit && now - limit.windowStart < PIN_WINDOW_MS;
  if (inWindow && limit.count >= PIN_MAX_FAILURES) throw tooMany;

  let ok = false;
  if (isValidPin(pin)) {
    const secret = (await db.doc(`pinSecrets/${uid}`).get()).data();
    if (secret) {
      ok = await pinMatches(pin, secret);
    } else {
      // An account set up before this change still has the old pinHash on
      // its profile. A correct entry moves it to pinSecrets and deletes the
      // readable copy, so each account migrates the first time it's used.
      const legacy = (await db.doc(`users/${uid}`).get()).data()?.pinHash;
      if (legacyPinMatches(pin, legacy)) {
        ok = true;
        const record = await hashNewPin(pin);
        const batch = db.batch();
        batch.set(db.doc(`pinSecrets/${uid}`), {
          ...record,
          updatedAt: FieldValue.serverTimestamp(),
        });
        batch.update(db.doc(`users/${uid}`), { hasPin: true, pinHash: FieldValue.delete() });
        await batch.commit();
      }
    }
  }

  if (ok) {
    if (limit) await limitRef.delete();
    return { ok: true };
  }
  // Counted in a transaction so simultaneous guesses can't all slip in
  // under the limit on the same stale count.
  await db.runTransaction(async (tx) => {
    const t = Date.now();
    const data = (await tx.get(limitRef)).data();
    const fresh = !!data && t - data.windowStart < PIN_WINDOW_MS;
    const count = fresh ? data.count : 0;
    if (count >= PIN_MAX_FAILURES) throw tooMany;
    tx.set(limitRef, { windowStart: fresh ? data.windowStart : t, count: count + 1 });
  });
  return { ok: false };
});
