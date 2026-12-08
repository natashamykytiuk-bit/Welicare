// Canary (honeypot) tokens: the one command for managing them.
//
//   npm run canaries -- list                 what's live, and where each is planted
//   npm run canaries -- list --state --project demo-welicare
//                                            ...plus hit counts / lock status from Firestore
//   npm run canaries -- rotate               new values for every canary, bait files rewritten
//   npm run canaries -- reserve --project demo-welicare
//                                            reserves the fake admin's username in Firestore
//
// Why this exists: an attacker who gets hold of a leaked file or pokes at
// the website finds credentials that look real but only exist to be
// noticed. Every canary is defined in ONE place, functions/canaries.json
// (git-ignored along with the bait files: the repo is public, and a
// committed copy would look like a leaked secret and give the bait away),
// which this script writes; the bait files (BAIT_FILES below) are rendered
// from it, so a rotation can never leave a stale copy behind. The Cloud
// Functions read the same JSON to recognise a canary when it's used (see
// functions/canaries.js).
//
// None of these values belong to a real account: the admin has no Firebase
// Auth user at all (so sign-in can never succeed), the email uses the
// reserved .invalid domain (it can't be delivered anywhere), and the tokens
// use a made-up "wlc_" format that no Welicare code accepts.
//
// After `rotate`: run `reserve` against each project (the new admin
// username must be claimed so no real person can register it), then deploy
// functions so they recognise the new values. Old values stop being
// recognised at that deploy, so rotate only when a set is burned.

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const APP_DIR = path.join(__dirname, '..');
const REGISTRY = path.join(APP_DIR, 'functions', 'canaries.json');

// Where the bait lives. Paths are relative to app/. These are the only
// files (besides the registry, the functions that detect canaries and
// their tests) allowed to contain a canary value — tests/canaries.test.js
// greps the codebase to enforce that.
const BAIT_FILES = {
  opsEnv: 'scripts/legacy/ops.env.bak',
  demoExport: 'scripts/legacy/demo-residents.json',
};

// Letters and digits only, like Firestore ids and most API tokens.
const ALNUM = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
function randomAlnum(length) {
  const bytes = crypto.randomBytes(length);
  let out = '';
  for (let i = 0; i < length; i++) out += ALNUM[bytes[i] % ALNUM.length];
  return out;
}
const hex = (bytes) => crypto.randomBytes(bytes).toString('hex');

// Invented people for the fake export. Plausible at a glance; the ids are
// what's actually watched, not the names.
const FAKE_RESIDENTS = [
  { name: 'Edith Marrow', room: '14B' },
  { name: 'Walter Pinsent', room: '22' },
  { name: 'Agnes Holloway', room: '7A' },
];

/** A fresh set of canary values. Pure apart from randomness. */
function generateRegistry(now = new Date()) {
  const suffix = hex(2);
  const canaries = [
    {
      id: 'admin-username',
      kind: 'username',
      value: `ops-admin-${suffix}`,
      plantedIn: [BAIT_FILES.opsEnv, BAIT_FILES.demoExport, '/.env (canaryTrap)'],
      watchedBy: 'resolveSignInEmail, canaryTrap',
    },
    {
      id: 'admin-email',
      kind: 'email',
      value: `ops-admin-${suffix}@welicare-ops.invalid`,
      plantedIn: [BAIT_FILES.opsEnv, BAIT_FILES.demoExport],
      watchedBy: 'canaryTrap',
    },
    {
      id: 'admin-password',
      kind: 'password',
      value: `Wc-${randomAlnum(14)}!`,
      plantedIn: [BAIT_FILES.opsEnv, '/.env (canaryTrap)'],
      watchedBy: 'resolveSignInEmail, canaryTrap',
    },
    {
      id: 'admin-api-token',
      kind: 'token',
      value: `wlc_live_${randomAlnum(32)}`,
      plantedIn: [BAIT_FILES.opsEnv, '/.env (canaryTrap)'],
      watchedBy: 'canaryTrap',
    },
    {
      id: 'internal-api-key',
      kind: 'token',
      value: `wlc_sk_${randomAlnum(40)}`,
      plantedIn: [BAIT_FILES.opsEnv, BAIT_FILES.demoExport, '/.env (canaryTrap)'],
      watchedBy: 'canaryTrap',
    },
    {
      id: 'debug-token',
      kind: 'token',
      value: `dbg_${randomAlnum(24)}`,
      plantedIn: ['canaryTrap error responses (X-Debug-Token header and body)'],
      watchedBy: 'canaryTrap',
    },
    {
      id: 'admin-uid',
      kind: 'uid',
      // The uid the reserved username points at. No Auth user has it.
      value: randomAlnum(28),
      plantedIn: [BAIT_FILES.demoExport, 'usernames/{admin-username} (reserve)'],
      watchedBy: 'canaryTrap',
    },
    {
      id: 'org-id',
      kind: 'orgId',
      value: randomAlnum(20),
      plantedIn: [BAIT_FILES.demoExport, '/api/v1/admin/export (canaryTrap)'],
      watchedBy: 'canaryTrap',
    },
    ...FAKE_RESIDENTS.map((resident, i) => ({
      id: `resident-${i + 1}`,
      kind: 'residentId',
      value: randomAlnum(20),
      label: resident.name,
      room: resident.room,
      plantedIn: [BAIT_FILES.demoExport, '/api/v1/admin/export (canaryTrap)'],
      watchedBy: 'generateSuggestions, canaryTrap',
    })),
  ];
  return {
    _comment:
      'CANARY REGISTRY. Every value here is fake bait (see scripts/canaries.js). ' +
      'Never use one in real code, docs or data. Regenerate with `npm run canaries -- rotate`.',
    rotatedAt: now.toISOString(),
    canaries,
  };
}

const byId = (registry, id) => registry.canaries.find((c) => c.id === id).value;

/** The bait files' contents, rendered from a registry. Pure. */
function renderBait(registry) {
  const v = (id) => byId(registry, id);
  const opsEnv = [
    '# Ops admin access (legacy) - moved to Secret Manager, keep until migration done',
    `# last rotated ${registry.rotatedAt.slice(0, 10)}`,
    'WELICARE_ADMIN_API=https://welicare.ca/api/v1/admin',
    `WELICARE_ADMIN_USERNAME=${v('admin-username')}`,
    `WELICARE_ADMIN_EMAIL=${v('admin-email')}`,
    `WELICARE_ADMIN_PASSWORD=${v('admin-password')}`,
    `WELICARE_ADMIN_API_TOKEN=${v('admin-api-token')}`,
    `WELICARE_INTERNAL_API_KEY=${v('internal-api-key')}`,
    '',
  ].join('\n');
  const demoExport = {
    exportedAt: registry.rotatedAt,
    organization: { id: v('org-id'), name: 'Birchwood Lodge (demo)' },
    admin: { uid: v('admin-uid'), username: v('admin-username'), email: v('admin-email') },
    apiKey: v('internal-api-key'),
    residents: registry.canaries
      .filter((c) => c.kind === 'residentId')
      .map((c) => ({ id: c.value, name: c.label, room: c.room, facilityId: v('org-id') })),
  };
  return {
    [BAIT_FILES.opsEnv]: opsEnv,
    [BAIT_FILES.demoExport]: JSON.stringify(demoExport, null, 2) + '\n',
  };
}

function writeAll(registry) {
  fs.writeFileSync(REGISTRY, JSON.stringify(registry, null, 2) + '\n');
  for (const [rel, contents] of Object.entries(renderBait(registry))) {
    const file = path.join(APP_DIR, rel);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, contents);
  }
}

function readRegistry() {
  return JSON.parse(fs.readFileSync(REGISTRY, 'utf8'));
}

// Firestore access for `reserve` and `list --state`, through the same
// --project rule as the other scripts (never defaults to live data).
function firestoreFor(argv) {
  const { requireProject } = require('./requireProject');
  const projectId = requireProject(argv);
  const fromFunctions = (id) =>
    require(require.resolve(id, { paths: [path.join(APP_DIR, 'functions')] }));
  const { initializeApp } = fromFunctions('firebase-admin/app');
  const { getFirestore } = fromFunctions('firebase-admin/firestore');
  return { projectId, db: getFirestore(initializeApp({ projectId })) };
}

async function main(argv) {
  const command = argv[2];
  if (command === 'rotate') {
    const registry = generateRegistry();
    writeAll(registry);
    console.log(`Rotated ${registry.canaries.length} canaries (${registry.rotatedAt}).`);
    console.log(
      'Next: `npm run canaries -- reserve --project <id>` for each project, then deploy functions.'
    );
    return;
  }
  if (command === 'list') {
    const registry = readRegistry();
    let state = {};
    if (argv.includes('--state')) {
      const { db } = firestoreFor(argv);
      const snap = await db.collection('canaryState').get();
      state = Object.fromEntries(snap.docs.map((d) => [d.id, d.data()]));
    }
    console.log(`Live canaries (rotated ${registry.rotatedAt}):`);
    for (const c of registry.canaries) {
      const s = state[c.id];
      const status = s ? ` [hits: ${s.hits ?? 0}${s.locked ? ', LOCKED' : ''}]` : '';
      // Values are shown in full: they're fake, and the operator needs them
      // to test a canary by hand.
      console.log(`- ${c.id} (${c.kind}): ${c.value}${status}`);
      console.log(`    planted in: ${c.plantedIn.join('; ')}`);
      console.log(`    watched by: ${c.watchedBy}`);
    }
    return;
  }
  if (command === 'reserve') {
    const registry = readRegistry();
    const { projectId, db } = firestoreFor(argv);
    // The same { uid } shape a real claim has, pointing at a uid with no
    // Auth user. Taken, so sign-up refuses the name to a real person; a
    // sign-in with it reaches resolveSignInEmail, which records the hit.
    await db
      .doc(`usernames/${byId(registry, 'admin-username')}`)
      .set({ uid: byId(registry, 'admin-uid') });
    console.log(`Reserved the canary admin username in ${projectId}.`);
    return;
  }
  console.log(
    'Usage: npm run canaries -- <list [--state --project id] | rotate | reserve --project id>'
  );
  process.exitCode = 1;
}

if (require.main === module) {
  main(process.argv).catch((e) => {
    console.error(e);
    process.exit(1);
  });
}

module.exports = { BAIT_FILES, REGISTRY, generateRegistry, renderBait };
