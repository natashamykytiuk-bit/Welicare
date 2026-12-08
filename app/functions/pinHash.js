// Hashing and checking the 4-digit PIN that guards staff and family modes.
//
// A 4-digit PIN has only 10,000 possible values, so any fast hash of it
// (the old unsalted SHA-256 the app stored on users/{uid}.pinHash) is
// reversed instantly by trying them all. Two things fix that together:
// - the hash lives in pinSecrets/{uid}, which the app can't read
//   (firestore.rules has no rule for it), so there's nothing to try
//   offline;
// - wrong guesses are counted on the server (functions/pin.js), so they
//   can't be reset by reopening a screen.
// scrypt with a per-PIN random salt is the extra layer in case the
// database itself ever leaks: it makes each guess slow and stops one
// precomputed table from covering every account.
//
// Like rateLimit.js, this file doesn't load firebase-functions, so it can
// be unit-tested without the Functions emulator (tests/pinHash.test.js).

const crypto = require('crypto');
const { promisify } = require('util');

const scrypt = promisify(crypto.scrypt);

// scrypt cost settings. N=2^15 takes tens of milliseconds per check: too
// slow to try many guesses, unnoticeable for one person entering a PIN.
// maxmem is raised because Node's default (32 MiB) is just under what
// N=2^15, r=8 needs (128 * N * r bytes = 32 MiB).
const SCRYPT_PARAMS = { N: 2 ** 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
const KEY_LENGTH = 32;

// A PIN must be exactly 4 digits — the same rule as utils/pin.js in the app.
function isValidPin(pin) {
  return typeof pin === 'string' && /^\d{4}$/.test(pin);
}

// Hashes a new PIN for pinSecrets/{uid}. The params are stored alongside
// the hash so they can be raised later without breaking existing PINs.
async function hashNewPin(pin) {
  const salt = crypto.randomBytes(16);
  const hash = await scrypt(pin, salt, KEY_LENGTH, SCRYPT_PARAMS);
  return {
    algo: 'scrypt',
    salt: salt.toString('base64'),
    hash: hash.toString('base64'),
    N: SCRYPT_PARAMS.N,
    r: SCRYPT_PARAMS.r,
    p: SCRYPT_PARAMS.p,
  };
}

// True if `pin` matches a record made by hashNewPin. Compared with
// timingSafeEqual so the time taken doesn't reveal how close a guess was.
async function pinMatches(pin, record) {
  if (!record || record.algo !== 'scrypt' || typeof record.hash !== 'string') return false;
  const expected = Buffer.from(record.hash, 'base64');
  const actual = await scrypt(pin, Buffer.from(record.salt, 'base64'), expected.length, {
    N: record.N,
    r: record.r,
    p: record.p,
    maxmem: SCRYPT_PARAMS.maxmem,
  });
  return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
}

// True if `pin` matches an old users/{uid}.pinHash: lowercase hex SHA-256,
// as utils/pin.js used to make it. Only used once per account, to move it
// over to pinSecrets on its first correct entry (see verifyPin).
function legacyPinMatches(pin, legacyHash) {
  if (typeof legacyHash !== 'string' || !/^[0-9a-f]{64}$/i.test(legacyHash)) return false;
  const expected = Buffer.from(legacyHash.toLowerCase(), 'hex');
  const actual = crypto.createHash('sha256').update(pin).digest();
  return crypto.timingSafeEqual(actual, expected);
}

module.exports = { isValidPin, hashNewPin, pinMatches, legacyPinMatches };
