// End-to-end tests for the server-side PIN (functions/pin.js) against the
// emulators: setPin stores a salted hash the app can't see, verifyPin
// answers right/wrong, wrong guesses are counted on the server until it
// refuses, a new PIN clears that count, and an account still carrying the
// old client-side pinHash is migrated on its first correct entry.
//
// Run with `npm run test:functions` (Auth, Firestore and Functions
// emulators under "demo-welicare", which can never reach real data).

const crypto = require('crypto');
const path = require('path');
const { initializeApp } = require('firebase/app');
const {
  connectAuthEmulator,
  createUserWithEmailAndPassword,
  getAuth,
  signOut,
} = require('firebase/auth');
const { connectFunctionsEmulator, getFunctions, httpsCallable } = require('firebase/functions');

const fromFunctions = (id) =>
  require(require.resolve(id, { paths: [path.join(__dirname, '..', '..', 'functions')] }));
const { initializeApp: initializeAdminApp, deleteApp } = fromFunctions('firebase-admin/app');
const { getFirestore } = fromFunctions('firebase-admin/firestore');

const PROJECT = 'demo-welicare';
let adminApp;
let adminDb;
let auth;
let functions;
let userCount = 0;

beforeAll(async () => {
  if (!process.env.FIRESTORE_EMULATOR_HOST || !process.env.FIREBASE_AUTH_EMULATOR_HOST) {
    throw new Error('Run these through `npm run test:functions` so the emulators are running.');
  }
  adminApp = initializeAdminApp({ projectId: PROJECT }, 'pin-tests');
  adminDb = getFirestore(adminApp);
  const app = initializeApp({ projectId: PROJECT, apiKey: 'fake-key-for-emulator' }, 'pin-tests');
  auth = getAuth(app);
  connectAuthEmulator(auth, `http://${process.env.FIREBASE_AUTH_EMULATOR_HOST}`, {
    disableWarnings: true,
  });
  // The Functions emulator's port, asked of the emulator hub (which
  // emulators:exec announces), so this also works on non-default ports.
  let host = '127.0.0.1';
  let port = 5001;
  if (process.env.FIREBASE_EMULATOR_HUB) {
    const list = await (
      await fetch(`http://${process.env.FIREBASE_EMULATOR_HUB}/emulators`)
    ).json();
    if (list.functions) ({ host, port } = list.functions);
  }
  functions = getFunctions(app, 'northamerica-northeast1');
  connectFunctionsEmulator(functions, host, port);
});

afterAll(async () => {
  await signOut(auth);
  await deleteApp(adminApp);
});

/** Signs up a fresh test user with the given users/{uid} data; returns uid. */
async function newUser(data = { role: 'Caregiver' }) {
  await signOut(auth);
  userCount += 1;
  const { user } = await createUserWithEmailAndPassword(
    auth,
    `pin-${Date.now()}-${userCount}@example.test`,
    'test-password'
  );
  await adminDb.doc(`users/${user.uid}`).set(data);
  return user.uid;
}

const call = (name, data) => httpsCallable(functions, name)(data);
const verify = async (pin) => (await call('verifyPin', { pin })).data.ok;
const errorCode = (promise) =>
  promise.then(
    () => 'ok',
    (e) => e.code
  );

describe('setPin', () => {
  it('stores a salted hash server-side and marks the profile, never the PIN itself', async () => {
    const uid = await newUser();
    await call('setPin', { pin: '4821' });

    const profile = (await adminDb.doc(`users/${uid}`).get()).data();
    expect(profile.hasPin).toBe(true);
    expect(profile).not.toHaveProperty('pinHash');
    const secret = (await adminDb.doc(`pinSecrets/${uid}`).get()).data();
    expect(secret.algo).toBe('scrypt');
    expect(JSON.stringify(secret)).not.toContain('4821');
  });

  it('refuses anything but 4 digits', async () => {
    await newUser();
    expect(await errorCode(call('setPin', { pin: '12' }))).toBe('functions/invalid-argument');
    expect(await errorCode(call('setPin', { pin: 1234 }))).toBe('functions/invalid-argument');
  });
});

describe('verifyPin', () => {
  it('answers right and wrong guesses', async () => {
    await newUser();
    await call('setPin', { pin: '1357' });
    expect(await verify('1357')).toBe(true);
    expect(await verify('1358')).toBe(false);
  });

  it('refuses after 10 wrong guesses, even the right PIN, until a new PIN is set', async () => {
    const uid = await newUser();
    await call('setPin', { pin: '2468' });
    for (let i = 0; i < 10; i += 1) expect(await verify('0000')).toBe(false);
    expect(await errorCode(call('verifyPin', { pin: '2468' }))).toBe(
      'functions/resource-exhausted'
    );
    expect((await adminDb.doc(`rateLimits/pin_${uid}`).get()).data().count).toBe(10);

    // Forgot PIN: a fresh sign-in (this test user's is seconds old) lets
    // setPin change it, which also clears the count.
    await call('setPin', { pin: '9753' });
    expect(await verify('9753')).toBe(true);
  });

  it('migrates an old client-side pinHash on the first correct entry', async () => {
    const legacy = crypto.createHash('sha256').update('8642').digest('hex');
    const uid = await newUser({ role: 'Caregiver', pinHash: legacy });
    expect(await verify('1111')).toBe(false);
    expect((await adminDb.doc(`users/${uid}`).get()).data().pinHash).toBe(legacy);

    expect(await verify('8642')).toBe(true);
    const profile = (await adminDb.doc(`users/${uid}`).get()).data();
    expect(profile.hasPin).toBe(true);
    expect(profile).not.toHaveProperty('pinHash');
    expect((await adminDb.doc(`pinSecrets/${uid}`).get()).exists).toBe(true);
    expect(await verify('8642')).toBe(true);
  });
});
