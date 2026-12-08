// Unit tests for the server-side PIN hashing (functions/pinHash.js): new
// PINs get a salted scrypt hash, checks are exact, and an old client-side
// SHA-256 pinHash still matches so existing accounts can be migrated.

const crypto = require('crypto');
const { isValidPin, hashNewPin, pinMatches, legacyPinMatches } = require('../functions/pinHash');

describe('isValidPin', () => {
  it('accepts exactly 4 digits and nothing else', () => {
    expect(isValidPin('0123')).toBe(true);
    expect(isValidPin('123')).toBe(false);
    expect(isValidPin('12345')).toBe(false);
    expect(isValidPin('12a4')).toBe(false);
    expect(isValidPin(1234)).toBe(false);
    expect(isValidPin(undefined)).toBe(false);
  });
});

describe('hashNewPin / pinMatches', () => {
  it('matches the right PIN and not a wrong one', async () => {
    const record = await hashNewPin('4821');
    expect(await pinMatches('4821', record)).toBe(true);
    expect(await pinMatches('4822', record)).toBe(false);
  });

  it('salts every hash, so the same PIN never hashes the same way twice', async () => {
    const a = await hashNewPin('1111');
    const b = await hashNewPin('1111');
    expect(a.salt).not.toBe(b.salt);
    expect(a.hash).not.toBe(b.hash);
  });

  it('never matches a missing or unknown record', async () => {
    expect(await pinMatches('1234', null)).toBe(false);
    expect(await pinMatches('1234', { algo: 'md5', hash: 'x' })).toBe(false);
  });
});

describe('legacyPinMatches', () => {
  const sha = (pin) => crypto.createHash('sha256').update(pin).digest('hex');

  it("matches the app's old SHA-256 pinHash", () => {
    expect(legacyPinMatches('2468', sha('2468'))).toBe(true);
    expect(legacyPinMatches('2468', sha('2468').toUpperCase())).toBe(true);
    expect(legacyPinMatches('2469', sha('2468'))).toBe(false);
  });

  it('never matches a missing or malformed hash', () => {
    expect(legacyPinMatches('2468', undefined)).toBe(false);
    expect(legacyPinMatches('2468', 'abc')).toBe(false);
  });
});
