// Firestore security-rules tests for the honeypot collections
// (functions/canaries.js): canaryHits (the tamper-resistant hit log),
// canaryIncidents, canaryBlocks and canaryState. Only Cloud Functions
// write them, so every client read, create, update and delete is refused,
// for signed-out visitors and signed-in Administrators alike — an attacker
// inside an account can neither see they were caught nor erase the record.
// Also checks the reserved canary username can't be claimed by a real user.
//
// Run with `npm run test:rules`.

const fs = require('fs');
const path = require('path');
// canaries.json is git-ignored (see app/.gitignore), so on a fresh clone
// there are no canaries to test until `npm run canaries -- rotate` is run;
// these tests are skipped rather than failing there.
const REGISTRY_FILE = path.join(__dirname, '../..', 'functions', 'canaries.json');
const registry = fs.existsSync(REGISTRY_FILE) ? require(REGISTRY_FILE) : { canaries: [] };
const describeIfRegistry = registry.canaries.length ? describe : describe.skip;
const {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
} = require('@firebase/rules-unit-testing');
const {
  addDoc,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  setDoc,
  setLogLevel,
} = require('firebase/firestore');

const canary = (id) => registry.canaries.find((c) => c.id === id).value;
const COLLECTIONS = ['canaryHits', 'canaryIncidents', 'canaryBlocks', 'canaryState'];
let env;

/** Firestore as a signed-in, email-verified user, or signed out for null. */
function as(uid) {
  return uid
    ? env.authenticatedContext(uid, { email_verified: true }).firestore()
    : env.unauthenticatedContext().firestore();
}

beforeAll(async () => {
  setLogLevel('silent');
  env = await initializeTestEnvironment({
    projectId: 'demo-welicare',
    firestore: {
      rules: fs.readFileSync(path.join(__dirname, '..', '..', 'firestore.rules'), 'utf8'),
    },
  });
});

beforeEach(async () => {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, 'users', 'adminA'), {
      role: 'Administrator',
      orgId: 'orgA',
      username: canary('admin-username'),
    });
    for (const name of COLLECTIONS) await setDoc(doc(db, name, 'x'), { ip: '203.0.113.9' });
    // What `npm run canaries -- reserve` writes.
    await setDoc(doc(db, 'usernames', canary('admin-username')), { uid: canary('admin-uid') });
  });
});

afterAll(async () => {
  await env.cleanup();
});

describeIfRegistry.each(COLLECTIONS)('%s', (name) => {
  test.each([null, 'adminA'])('client %p cannot read, list, add, change or delete', async (uid) => {
    const db = as(uid);
    await assertFails(getDoc(doc(db, name, 'x')));
    await assertFails(getDocs(collection(db, name)));
    await assertFails(addDoc(collection(db, name), { ip: '1.2.3.4' }));
    await assertFails(setDoc(doc(db, name, 'x'), { ip: '1.2.3.4' }));
    await assertFails(deleteDoc(doc(db, name, 'x')));
  });
});

describeIfRegistry('reserved canary username', () => {
  test('is visible as taken, like any claimed username', async () => {
    await assertSucceeds(getDoc(doc(as(null), 'usernames', canary('admin-username'))));
  });

  test('a real user cannot claim or release it, even with it on their profile', async () => {
    await assertFails(
      setDoc(doc(as('adminA'), 'usernames', canary('admin-username')), { uid: 'adminA' })
    );
    await assertFails(deleteDoc(doc(as('adminA'), 'usernames', canary('admin-username'))));
  });
});
