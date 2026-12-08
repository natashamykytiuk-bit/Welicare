// Firestore security-rules tests for facility-scoped residents. Unlike the
// app tests, nothing is mocked: @firebase/rules-unit-testing loads the real
// firestore.rules into the local Firestore emulator and we try reads and
// writes as different users.
//
// Run with `npm run test:rules` — it starts the emulator (project
// "demo-welicare", which can never reach real data), runs this file, and
// shuts the emulator down.
//
// Pattern for each test:
//   const db = as('some-uid');                       // pick who is asking
//   await assertSucceeds(getDoc(doc(db, ...)));      // should be allowed
//   await assertFails(updateDoc(doc(db, ...), ...)); // should be denied
// Test data is written with rules switched off (seed()), so setup never
// depends on the rules being tested.

const fs = require('fs');
const path = require('path');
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
  query,
  setDoc,
  serverTimestamp,
  setLogLevel,
  updateDoc,
  where,
  writeBatch,
  deleteField,
} = require('firebase/firestore');

let env;

// Two facilities, a user of every role in facility A, and one caregiver in
// facility B who should never see A's residents.
const USERS = {
  adminA: { role: 'Administrator', orgId: 'orgA' },
  caregiverA: { role: 'Caregiver', orgId: 'orgA' },
  volunteerA: { role: 'Volunteer', orgId: 'orgA' },
  familyA: { role: 'Family Caregiver', orgId: 'orgA' },
  caregiverB: { role: 'Caregiver', orgId: 'orgB' },
};

/** Firestore as seen by a signed-in user (or signed-out if uid is null). */
// Test users have a verified email unless a test asks otherwise — the
// rules require email_verified for resident, library and org data.
// signedInSecondsAgo sets auth_time, the moment the password was last
// entered (only the PIN rule looks at it).
function as(uid, { verified = true, signedInSecondsAgo = 0 } = {}) {
  return uid
    ? env
        .authenticatedContext(uid, {
          email_verified: verified,
          auth_time: Math.floor(Date.now() / 1000) - signedInSecondsAgo,
        })
        .firestore()
    : env.unauthenticatedContext().firestore();
}

/** Writes test data with rules disabled, so setup can't be blocked by them. */
async function seed() {
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    for (const [uid, data] of Object.entries(USERS)) {
      await setDoc(doc(db, 'users', uid), data);
    }
    // The two facilities themselves — new residents and library entries are
    // only accepted for an organization that exists and isn't being deleted.
    await setDoc(doc(db, 'organizations', 'orgA'), {
      name: 'Maple',
      createdBy: 'adminA',
      adminId: 'adminA',
      isPersonal: false,
    });
    await setDoc(doc(db, 'organizations', 'orgB'), {
      name: 'Oak',
      createdBy: 'caregiverB',
      adminId: 'caregiverB',
      isPersonal: false,
    });
    // Created by caregiverA, only assigned to them.
    await setDoc(doc(db, 'residents', 'residentA'), {
      name: 'Ann',
      caregiverId: 'caregiverA',
      createdBy: 'caregiverA',
      facilityId: 'orgA',
      assignedCaregivers: ['caregiverA'],
      lifeStory: null,
    });
    // Assigned to the family member, to check what an assigned Family
    // Caregiver can do.
    await setDoc(doc(db, 'residents', 'residentFamily'), {
      name: 'Fay',
      caregiverId: 'caregiverA',
      createdBy: 'caregiverA',
      facilityId: 'orgA',
      assignedCaregivers: ['caregiverA', 'familyA'],
      lifeStory: null,
    });
    await setDoc(doc(db, 'residents', 'residentB'), {
      name: 'Bob',
      caregiverId: 'caregiverB',
      createdBy: 'caregiverB',
      facilityId: 'orgB',
      assignedCaregivers: ['caregiverB'],
      lifeStory: null,
    });
  });
}

beforeAll(async () => {
  // Every denied write is also logged by the Firestore SDK as a warning;
  // those are the expected failures, so keep the test output readable.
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
  await seed();
});

afterAll(async () => {
  await env.cleanup();
});

describe('own facility', () => {
  it('a caregiver can read residents in their own facility, assigned or not', async () => {
    await assertSucceeds(getDoc(doc(as('adminA'), 'residents', 'residentA')));
    await assertSucceeds(getDoc(doc(as('volunteerA'), 'residents', 'residentA')));
  });

  it('can list their facility’s residents (My Residents query)', async () => {
    const q = query(collection(as('caregiverA'), 'residents'), where('facilityId', '==', 'orgA'));
    await assertSucceeds(getDocs(q));
  });

  it('a caregiver or admin can edit profile fields of any resident in the facility', async () => {
    await assertSucceeds(
      updateDoc(doc(as('adminA'), 'residents', 'residentA'), {
        name: 'Annie',
        preferredName: 'Annie',
        hasLifeStory: true,
      })
    );
  });

  it('can create a resident in their own facility', async () => {
    await assertSucceeds(
      addDoc(collection(as('caregiverA'), 'residents'), {
        name: 'New',
        caregiverId: 'caregiverA',
        createdBy: 'caregiverA',
        facilityId: 'orgA',
        assignedCaregivers: ['caregiverA'],
      })
    );
  });

  it('nobody can change ownership or facility fields, even the creator', async () => {
    const db = as('caregiverA');
    await assertFails(updateDoc(doc(db, 'residents', 'residentA'), { facilityId: 'orgB' }));
    await assertFails(updateDoc(doc(db, 'residents', 'residentA'), { createdBy: 'someoneElse' }));
    await assertFails(
      updateDoc(doc(db, 'residents', 'residentA'), { assignedCaregivers: ['caregiverA', 'x'] })
    );
  });
});

describe('idempotent resident creation (AddResidentScreen)', () => {
  const newResident = (createdAt) => ({
    name: 'New',
    caregiverId: 'caregiverA',
    createdBy: 'caregiverA',
    facilityId: 'orgA',
    assignedCaregivers: ['caregiverA'],
    hasLifeStory: false,
    musicProvider: 'youtube',
    createdAt,
  });

  it('setDoc to a new pre-generated id is allowed (a create)', async () => {
    await assertSucceeds(setDoc(doc(as('caregiverA'), 'residents', 'pregen1'), newResident(1)));
  });

  // Why the screen checks the server before retrying: if the first attempt
  // already landed, a second full setDoc is an *update* that rewrites
  // non-profile fields (createdAt etc.), which the rules refuse. The screen
  // treats "already exists" as success instead of writing again.
  it('a second full setDoc on the same id is refused once it exists', async () => {
    const db = as('caregiverA');
    await assertSucceeds(setDoc(doc(db, 'residents', 'pregen2'), newResident(1)));
    await assertFails(setDoc(doc(db, 'residents', 'pregen2'), newResident(2)));
  });
});

describe('changing a username (ChangeUsernameScreen batch)', () => {
  // The screen claims the new name, updates the profile and releases the old
  // name in one writeBatch. These check the real rules allow that batch, and
  // that a clash rejects the WHOLE batch (nothing half-applied).
  async function seedUsername(key, uid) {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'usernames', key), { uid });
    });
  }
  function changeBatch(db, uid, newKey, oldKey) {
    const batch = writeBatch(db);
    batch.set(doc(db, 'usernames', newKey), { uid });
    batch.update(doc(db, 'users', uid), { username: newKey });
    batch.delete(doc(db, 'usernames', oldKey));
    return batch.commit();
  }

  it('the batch is allowed for your own names', async () => {
    await seedUsername('old.name', 'caregiverA');
    await assertSucceeds(changeBatch(as('caregiverA'), 'caregiverA', 'new.name', 'old.name'));
  });

  it('a taken name rejects the whole batch — the old name stays claimed', async () => {
    await seedUsername('old.name', 'caregiverA');
    await seedUsername('taken', 'caregiverB');
    await assertFails(changeBatch(as('caregiverA'), 'caregiverA', 'taken', 'old.name'));
    await env.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      expect((await getDoc(doc(db, 'usernames', 'old.name'))).exists()).toBe(true);
      expect((await getDoc(doc(db, 'usernames', 'taken'))).data().uid).toBe('caregiverB');
      expect((await getDoc(doc(db, 'users', 'caregiverA'))).data().username).toBeUndefined();
    });
  });

  it("you can't release someone else's name inside the batch", async () => {
    await seedUsername('their.name', 'caregiverB');
    await assertFails(changeBatch(as('caregiverA'), 'caregiverA', 'fresh.name', 'their.name'));
  });
});

describe('personal organization batch (createPersonalOrganization)', () => {
  // Creating a personal org and pointing your orgId at it happen in one
  // writeBatch. The users rule checks the org with getAfter, which sees the
  // org the same batch creates — these confirm that works, and that the
  // batch still can't be used to link yourself to someone else's org.
  function personalOrgBatch(db, uid, orgId, orgData) {
    const batch = writeBatch(db);
    batch.set(doc(db, 'organizations', orgId), orgData);
    batch.set(doc(db, 'users', uid), { orgId }, { merge: true });
    return batch.commit();
  }
  // Exactly what createPersonalOrganization (utils/inviteCode.js) writes.
  const personal = (uid) => ({
    name: null,
    type: null,
    province: null,
    city: null,
    isPersonal: true,
    createdBy: uid,
    adminId: uid,
    createdAt: serverTimestamp(),
  });

  // familyNew has just signed up: a profile, and no organization yet.
  beforeEach(async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'users', 'familyNew'), { role: 'Family Caregiver' });
    });
  });

  it('creating your personal org and linking to it in one batch is allowed', async () => {
    await assertSucceeds(
      personalOrgBatch(as('familyNew'), 'familyNew', 'newPersonal', personal('familyNew'))
    );
  });

  // It runs during sign-up, before the email address is confirmed.
  it('works before the email address is verified', async () => {
    await assertSucceeds(
      personalOrgBatch(
        as('familyNew', { verified: false }),
        'familyNew',
        'newPersonal',
        personal('familyNew')
      )
    );
  });

  it("can't create an org in someone else's name and link to it", async () => {
    await assertFails(
      personalOrgBatch(as('familyNew'), 'familyNew', 'fakeOrg', personal('caregiverB'))
    );
  });

  it('a failed batch writes neither the org nor the link', async () => {
    // A real (non-personal) org can't be created from the app, so this
    // batch is refused — and the user must still have no organization.
    await assertFails(
      personalOrgBatch(as('familyNew'), 'familyNew', 'realOrg', {
        ...personal('familyNew'),
        isPersonal: false,
      })
    );
    await env.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      expect((await getDoc(doc(db, 'organizations', 'realOrg'))).exists()).toBe(false);
      expect((await getDoc(doc(db, 'users', 'familyNew'))).data().orgId).toBeUndefined();
    });
  });

  // Only the fields the app writes, so no contact details (security review
  // #1), no invite code, and nothing oversized.
  it('refuses a personal org with an email, an invite code, or an oversized name', async () => {
    const attempt = (extra) =>
      personalOrgBatch(as('familyNew'), 'familyNew', 'badOrg', {
        ...personal('familyNew'),
        ...extra,
      });
    await assertFails(attempt({ email: 'fam@example.test' }));
    await assertFails(attempt({ inviteCode: 'ABCD-EFGH' }));
    await assertFails(attempt({ notes: 'anything else' }));
    await assertFails(attempt({ name: 'x'.repeat(201) }));
    await assertFails(attempt({ createdAt: new Date('2020-01-01') }));
  });

  // One per account: an org must be created together with pointing your
  // orgId at it, and only while you have no organization.
  it("can't create an organization without linking to it", async () => {
    await assertFails(
      setDoc(doc(as('familyNew'), 'organizations', 'loose'), personal('familyNew'))
    );
  });

  it("can't create a second organization once you have one", async () => {
    await assertSucceeds(
      personalOrgBatch(as('familyNew'), 'familyNew', 'first', personal('familyNew'))
    );
    await assertFails(
      personalOrgBatch(as('familyNew'), 'familyNew', 'second', personal('familyNew'))
    );
    // Nor someone who already belongs to a facility.
    await assertFails(personalOrgBatch(as('familyA'), 'familyA', 'another', personal('familyA')));
  });

  it('still refuses linking to an existing org you did not create', async () => {
    await assertFails(updateDoc(doc(as('familyA'), 'users', 'familyA'), { orgId: 'orgB' }));
  });
});

describe('the PIN is server-only (security fix)', () => {
  // The PIN is set and checked by the setPin / verifyPin Cloud Functions
  // (functions/pin.js). The app may not write it at all — not even with a
  // fresh password — and can't reach its hash in pinSecrets/*.
  const me = (opts) => doc(as('caregiverA', opts), 'users', 'caregiverA');

  it('the app cannot set, change or remove pinHash or hasPin', async () => {
    await assertFails(setDoc(me({ signedInSecondsAgo: 60 }), { pinHash: 'h' }, { merge: true }));
    await assertFails(setDoc(me({ signedInSecondsAgo: 60 }), { hasPin: true }, { merge: true }));
    await env.withSecurityRulesDisabled(async (ctx) => {
      await updateDoc(doc(ctx.firestore(), 'users', 'caregiverA'), {
        pinHash: 'old',
        hasPin: true,
      });
    });
    await assertFails(updateDoc(me({ signedInSecondsAgo: 60 }), { pinHash: deleteField() }));
    await assertFails(updateDoc(me({ signedInSecondsAgo: 60 }), { hasPin: false }));
  });

  it("nobody can read or write another's — or their own — pinSecrets", async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'pinSecrets', 'caregiverA'), { hash: 'x' });
    });
    await assertFails(getDoc(doc(as('caregiverA'), 'pinSecrets', 'caregiverA')));
    await assertFails(setDoc(doc(as('caregiverA'), 'pinSecrets', 'caregiverA'), { hash: 'y' }));
  });

  it('other profile changes still work', async () => {
    await assertSucceeds(updateDoc(me({ signedInSecondsAgo: 60 * 60 }), { fullName: 'Cara' }));
  });
});

describe('usernames are 3–30 plain ASCII characters (security fix)', () => {
  // Look-alike Unicode names (a Cyrillic "а" in "jane.doe") are refused on
  // the server, not just by the app's own check.
  const me = () => doc(as('caregiverA'), 'users', 'caregiverA');

  it('a plain username can be set', async () => {
    await assertSucceeds(updateDoc(me(), { username: 'jane.doe_2' }));
  });

  it('look-alike, too short and too long usernames are refused', async () => {
    await assertFails(updateDoc(me(), { username: 'jаne.doe' }));
    await assertFails(updateDoc(me(), { username: 'jane doe' }));
    await assertFails(updateDoc(me(), { username: 'jd' }));
    await assertFails(updateDoc(me(), { username: 'a'.repeat(31) }));
  });

  it('a look-alike username claim is refused even if the profile has it', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await updateDoc(doc(ctx.firestore(), 'users', 'caregiverA'), { username: 'jаne.doe' });
    });
    await assertFails(
      setDoc(doc(as('caregiverA'), 'usernames', 'jаne.doe'), { uid: 'caregiverA' })
    );
  });
});

describe('reading an organization (security fix)', () => {
  // An organization's doc (name, city, settings) is for its own people: an
  // id alone used to be enough for any signed-in user.
  const org = (uid, id = 'orgA') => doc(as(uid), 'organizations', id);

  it('members and the creator can read their own organization', async () => {
    await assertSucceeds(getDoc(org('adminA')));
    await assertSucceeds(getDoc(org('caregiverA')));
    await assertSucceeds(getDoc(org('volunteerA')));
    await assertSucceeds(getDoc(org('familyA')));
  });

  it("someone from another organization can't, even knowing the id", async () => {
    await assertFails(getDoc(org('caregiverB')));
    await assertFails(getDoc(org('adminA', 'orgB')));
  });

  it("someone with no organization can't", async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'users', 'loner'), { role: 'Volunteer' });
    });
    await assertFails(getDoc(org('loner')));
  });
});

describe('music library add (MusicLibraryScreen)', () => {
  // The Add form picks the entry's id up front and every save from it uses
  // setDoc on that id. These confirm the rules allow both the first save
  // (a create) and a repeat save on the same id (an update), so a retry
  // after an uncertain save overwrites instead of adding a duplicate.
  const entry = (title) => ({
    videoId: 'abc123',
    title,
    artist: 'Patsy Cline',
    genres: ['Country'],
    decade: '1960s',
    facilityId: 'orgA',
  });

  it('first save to a new id is allowed', async () => {
    await assertSucceeds(
      setDoc(doc(as('caregiverA'), 'musicLibrary', 'orgA_abc123'), entry('Crazy'))
    );
  });

  it('a repeat save to the same id overwrites it (no duplicate)', async () => {
    const db = as('caregiverA');
    await assertSucceeds(setDoc(doc(db, 'musicLibrary', 'orgA_abc123'), entry('Crazy')));
    await assertSucceeds(setDoc(doc(db, 'musicLibrary', 'orgA_abc123'), entry('Crazy')));
    await env.withSecurityRulesDisabled(async (ctx) => {
      const snap = await getDocs(
        query(collection(ctx.firestore(), 'musicLibrary'), where('videoId', '==', 'abc123'))
      );
      expect(snap.size).toBe(1);
    });
  });

  // The duplicate check (findLibraryEntryByVideoId) queries by facilityId
  // AND videoId; it has to satisfy the same list rules as the library screen.
  it('the duplicate-check query is allowed for your org and the global list', async () => {
    const db = as('caregiverA');
    const byVideo = (facility) =>
      getDocs(
        query(
          collection(db, 'musicLibrary'),
          where('facilityId', '==', facility),
          where('videoId', '==', 'abc123')
        )
      );
    await assertSucceeds(byVideo('orgA'));
    await assertSucceeds(byVideo('global'));
    await assertFails(byVideo('orgB'));
  });

  // Security fix: an entry's facilityId and videoId can never change, so a
  // facility entry can't be pushed into the curated "global" list (or
  // another org) by editing it; only the form's editable fields may change.
  it('editing may change title/artist/genres/decade', async () => {
    const db = as('caregiverA');
    await assertSucceeds(setDoc(doc(db, 'musicLibrary', 'orgA_abc123'), entry('Crazy')));
    await assertSucceeds(
      updateDoc(doc(db, 'musicLibrary', 'orgA_abc123'), { title: 'Crazy (Live)', decade: '1950s' })
    );
  });

  it('cannot move an entry into the global library or another org', async () => {
    const db = as('caregiverA');
    await assertSucceeds(setDoc(doc(db, 'musicLibrary', 'orgA_abc123'), entry('Crazy')));
    await assertFails(updateDoc(doc(db, 'musicLibrary', 'orgA_abc123'), { facilityId: 'global' }));
    await assertFails(updateDoc(doc(db, 'musicLibrary', 'orgA_abc123'), { facilityId: 'orgB' }));
  });

  it('cannot turn an entry into a different video or add unknown fields', async () => {
    const db = as('caregiverA');
    await assertSucceeds(setDoc(doc(db, 'musicLibrary', 'orgA_abc123'), entry('Crazy')));
    await assertFails(updateDoc(doc(db, 'musicLibrary', 'orgA_abc123'), { videoId: 'other' }));
    await assertFails(updateDoc(doc(db, 'musicLibrary', 'orgA_abc123'), { featured: true }));
  });

  it('volunteers still cannot add to the library', async () => {
    await assertFails(setDoc(doc(as('volunteerA'), 'musicLibrary', 'm3'), entry('Crazy')));
  });
});

describe('resident creation schema (security fix)', () => {
  // The whole new resident is validated: createdBy must be the creator,
  // assignedCaregivers must be exactly [creator], and no unknown fields.
  const base = {
    name: 'New',
    caregiverId: 'caregiverA',
    createdBy: 'caregiverA',
    facilityId: 'orgA',
    assignedCaregivers: ['caregiverA'],
  };
  const create = (data) => setDoc(doc(as('caregiverA'), 'residents', 'schema1'), data);

  it('the normal AddResident shape is allowed', async () => {
    await assertSucceeds(create({ ...base, hasLifeStory: false, musicProvider: 'youtube' }));
  });

  it('cannot forge who created it', async () => {
    await assertFails(create({ ...base, createdBy: 'caregiverB' }));
  });

  it('cannot pre-assign other people', async () => {
    await assertFails(create({ ...base, assignedCaregivers: ['caregiverA', 'caregiverB'] }));
    await assertFails(create({ ...base, assignedCaregivers: [] }));
  });

  it('cannot add fields the app never writes', async () => {
    await assertFails(create({ ...base, isAdminApproved: true }));
  });
});

describe('life stories and Manage Volunteer Permissions', () => {
  // The life story lives in residents/{id}/private/lifeStory so it can have
  // stricter rules than the resident's name and activity info. Volunteers
  // only see it when their organization's switch
  // (volunteerPermissions.canViewLifeStories) is on; they never edit it.
  const lifeStoryDoc = (db, id = 'residentA') => doc(db, 'residents', id, 'private', 'lifeStory');

  async function setVolunteerSwitch(on) {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'organizations', 'orgA'), {
        name: 'Maple',
        isPersonal: false,
        createdBy: 'adminA',
        adminId: 'adminA',
        ...(on === undefined ? {} : { volunteerPermissions: { canViewLifeStories: on } }),
      });
    });
  }

  beforeEach(async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(lifeStoryDoc(ctx.firestore()), {
        career: 'Farmer',
        happiestMemory: 'Wedding day',
      });
    });
  });

  it('by default a volunteer sees the resident but not the life story', async () => {
    await setVolunteerSwitch(undefined); // never set → off
    await assertSucceeds(getDoc(doc(as('volunteerA'), 'residents', 'residentA')));
    await assertFails(getDoc(lifeStoryDoc(as('volunteerA'))));
  });

  it('a volunteer still cannot see it when the switch is off', async () => {
    await setVolunteerSwitch(false);
    await assertFails(getDoc(lifeStoryDoc(as('volunteerA'))));
  });

  it('a volunteer can see it once the organization allows it', async () => {
    await setVolunteerSwitch(true);
    await assertSucceeds(getDoc(lifeStoryDoc(as('volunteerA'))));
  });

  it('a volunteer can never edit a life story, even when allowed to see it', async () => {
    await setVolunteerSwitch(true);
    await assertFails(setDoc(lifeStoryDoc(as('volunteerA')), { career: 'Changed' }));
  });

  it('caregivers and admins in the facility can read and edit it', async () => {
    await assertSucceeds(getDoc(lifeStoryDoc(as('caregiverA'))));
    await assertSucceeds(setDoc(lifeStoryDoc(as('adminA')), { career: 'Teacher' }));
  });

  it("another facility's staff and signed-out users cannot read it", async () => {
    await assertFails(getDoc(lifeStoryDoc(as('caregiverB'))));
    await assertFails(getDoc(lifeStoryDoc(as(null))));
  });

  it('the old lifeStory field can no longer be written onto the resident', async () => {
    await assertFails(
      updateDoc(doc(as('caregiverA'), 'residents', 'residentA'), { lifeStory: { career: 'x' } })
    );
  });

  it('residents not migrated yet can still be updated (e.g. favourites)', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await updateDoc(doc(ctx.firestore(), 'residents', 'residentA'), {
        lifeStory: { career: 'Old place' },
      });
    });
    await assertSucceeds(
      updateDoc(doc(as('caregiverA'), 'residents', 'residentA'), { favouriteMusicVideoIds: ['v'] })
    );
  });

  it('saving moves the life story: private doc + resident flags + old field removed, in one batch', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await updateDoc(doc(ctx.firestore(), 'residents', 'residentA'), {
        lifeStory: { career: 'Old place' },
      });
    });
    const db = as('caregiverA');
    const batch = writeBatch(db);
    batch.set(lifeStoryDoc(db), { career: 'Farmer', preferredName: 'Annie' });
    batch.update(doc(db, 'residents', 'residentA'), {
      name: 'Ann',
      preferredName: 'Annie',
      hasLifeStory: true,
      lifeStory: deleteField(),
    });
    await assertSucceeds(batch.commit());
  });

  it('only the organization owner can flip the switch, and only to true/false', async () => {
    await setVolunteerSwitch(false);
    const org = (uid) => doc(as(uid), 'organizations', 'orgA');
    await assertSucceeds(
      updateDoc(org('adminA'), { volunteerPermissions: { canViewLifeStories: true } })
    );
    await assertFails(
      updateDoc(org('caregiverA'), { volunteerPermissions: { canViewLifeStories: false } })
    );
    await assertFails(
      updateDoc(org('volunteerA'), { volunteerPermissions: { canViewLifeStories: true } })
    );
    await assertFails(
      updateDoc(org('adminA'), { volunteerPermissions: { canViewLifeStories: 'yes' } })
    );
    await assertFails(
      updateDoc(org('adminA'), {
        volunteerPermissions: { canViewLifeStories: true, canEdit: true },
      })
    );
  });

  // Deleting goes through the deleteResident Cloud Function, which also
  // removes photos and files the app can't reach — so the app's own delete
  // is refused even for the facility's administrator.
  it('nobody can delete a resident or its life story from the app, not even the admin', async () => {
    const db = as('adminA');
    const batch = writeBatch(db);
    batch.delete(lifeStoryDoc(db));
    batch.delete(doc(db, 'residents', 'residentA'));
    await assertFails(batch.commit());
    await assertFails(deleteDoc(lifeStoryDoc(db)));
  });
});

describe('verified email (security fix)', () => {
  // Signed in but email not verified yet: the app signs these users out,
  // and the rules now refuse them too, so the check isn't interface-only.
  const unverified = () => as('caregiverA', { verified: false });

  it('cannot read or edit residents', async () => {
    await assertFails(getDoc(doc(unverified(), 'residents', 'residentA')));
    await assertFails(
      getDocs(query(collection(unverified(), 'residents'), where('facilityId', '==', 'orgA')))
    );
    await assertFails(updateDoc(doc(unverified(), 'residents', 'residentA'), { name: 'x' }));
  });

  it('cannot read the music library', async () => {
    await assertFails(
      getDocs(query(collection(unverified(), 'musicLibrary'), where('facilityId', '==', 'global')))
    );
  });

  it('can still do the sign-up steps (own profile)', async () => {
    await assertSucceeds(getDoc(doc(unverified(), 'users', 'caregiverA')));
  });
});

describe('usernames hold no email and match your profile (security fix)', () => {
  // usernames/{name} is publicly readable (for availability checks), so it
  // may only contain the account id, and you can only claim the username
  // that's on your own profile — one real username per account.
  async function setProfileUsername(uid, username) {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await updateDoc(doc(ctx.firestore(), 'users', uid), { username });
    });
  }

  it('claiming your own profile username with only { uid } is allowed', async () => {
    await setProfileUsername('caregiverA', 'Ann.Smith');
    await assertSucceeds(
      setDoc(doc(as('caregiverA'), 'usernames', 'ann.smith'), { uid: 'caregiverA' })
    );
  });

  it('storing an email in the public username record is refused', async () => {
    await setProfileUsername('caregiverA', 'ann.smith');
    await assertFails(
      setDoc(doc(as('caregiverA'), 'usernames', 'ann.smith'), {
        uid: 'caregiverA',
        email: 'someone-else@example.test',
      })
    );
  });

  it("claiming a username that isn't on your profile is refused", async () => {
    await setProfileUsername('caregiverA', 'ann.smith');
    await assertFails(
      setDoc(doc(as('caregiverA'), 'usernames', 'extra.name'), { uid: 'caregiverA' })
    );
  });
});

describe('movie library (its own collection and rules)', () => {
  const movie = (overrides = {}) => ({
    videoId: 'casablanca1',
    title: 'Casablanca',
    channelTitle: 'Classic Movies',
    thumbnailUrl: 'https://img.youtube.com/vi/casablanca1/mqdefault.jpg',
    genres: ['Drama'],
    decade: '1940s',
    facilityId: 'orgA',
    ...overrides,
  });
  const ref = (uid, id = 'orgA_casablanca1') => doc(as(uid), 'movieLibrary', id);

  it('caregivers and admins can add movies to their own organization', async () => {
    await assertSucceeds(setDoc(ref('caregiverA'), movie()));
    await assertSucceeds(
      setDoc(ref('adminA', 'orgA_raininginX1'), movie({ videoId: 'raininginX1' }))
    );
  });

  it('volunteers and family members cannot add movies', async () => {
    await assertFails(setDoc(ref('volunteerA'), movie()));
    await assertFails(setDoc(ref('familyA'), movie()));
  });

  it("can't add to another organization or the global list, or add an artist", async () => {
    await assertFails(setDoc(ref('caregiverA'), movie({ facilityId: 'orgB' })));
    await assertFails(setDoc(ref('caregiverA'), movie({ facilityId: 'global' })));
    await assertFails(setDoc(ref('caregiverA'), movie({ artist: 'Humphrey Bogart' })));
  });

  it('editing may change title/genres/decade, never the organization or video', async () => {
    await assertSucceeds(setDoc(ref('caregiverA'), movie()));
    await assertSucceeds(
      updateDoc(ref('caregiverA'), { title: 'Casablanca (1942)', decade: '1940s' })
    );
    await assertFails(updateDoc(ref('caregiverA'), { facilityId: 'global' }));
    await assertFails(updateDoc(ref('caregiverA'), { videoId: 'other' }));
  });

  it('members of the organization can read it; other organizations cannot', async () => {
    await assertSucceeds(setDoc(ref('caregiverA'), movie()));
    await assertSucceeds(getDoc(ref('volunteerA')));
    await assertFails(getDoc(ref('caregiverB')));
  });

  it('a resident’s movie approvals and favourites can be saved', async () => {
    await assertSucceeds(
      updateDoc(doc(as('caregiverA'), 'residents', 'residentA'), {
        selectedMovieVideoIds: ['casablanca1'],
        favouriteMovieVideoIds: ['casablanca1'],
      })
    );
  });
});

describe('organization being deleted (security fix)', () => {
  // deleteOrganization marks the org status: 'deleting' first; from then on
  // nothing new may be added to it, so cleanup can't miss anything.
  beforeEach(async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await updateDoc(doc(ctx.firestore(), 'organizations', 'orgA'), { status: 'deleting' });
    });
  });

  it('refuses new residents', async () => {
    await assertFails(
      setDoc(doc(as('caregiverA'), 'residents', 'late'), {
        name: 'Late',
        caregiverId: 'caregiverA',
        createdBy: 'caregiverA',
        facilityId: 'orgA',
        assignedCaregivers: ['caregiverA'],
      })
    );
  });

  it('refuses new music and movie entries', async () => {
    const entry = {
      videoId: 'v',
      title: 'T',
      genres: ['Drama'],
      decade: '1950s',
      facilityId: 'orgA',
    };
    await assertFails(setDoc(doc(as('caregiverA'), 'musicLibrary', 'late'), entry));
    await assertFails(setDoc(doc(as('caregiverA'), 'movieLibrary', 'late'), entry));
  });

  it('an administrator cannot mark or unmark it themselves', async () => {
    await assertFails(updateDoc(doc(as('adminA'), 'organizations', 'orgA'), { status: 'active' }));
  });
});

describe('leaving an organization (security fix)', () => {
  // Only the server may clear someone's organization link (Manage Users →
  // Remove, or deleting the org) — otherwise a member could leave on their
  // own, keep access to residents they created, and join another facility.
  it('a user cannot clear their own orgId', async () => {
    await assertFails(
      updateDoc(doc(as('caregiverA'), 'users', 'caregiverA'), { orgId: deleteField() })
    );
  });

  it('other profile edits still work', async () => {
    await assertSucceeds(
      updateDoc(doc(as('caregiverA'), 'users', 'caregiverA'), { fullName: 'C. A.' })
    );
  });
});

describe('other facility', () => {
  it('cannot read a resident from another facility', async () => {
    await assertFails(getDoc(doc(as('caregiverB'), 'residents', 'residentA')));
  });

  it('cannot list another facility’s residents', async () => {
    const q = query(collection(as('caregiverB'), 'residents'), where('facilityId', '==', 'orgA'));
    await assertFails(getDocs(q));
  });

  it('cannot edit or delete a resident from another facility', async () => {
    const db = as('caregiverB');
    await assertFails(updateDoc(doc(db, 'residents', 'residentA'), { name: 'Hacked' }));
    await assertFails(deleteDoc(doc(db, 'residents', 'residentA')));
  });

  it('cannot create a resident inside another facility', async () => {
    await assertFails(
      addDoc(collection(as('caregiverB'), 'residents'), {
        name: 'Planted',
        caregiverId: 'caregiverB',
        createdBy: 'caregiverB',
        facilityId: 'orgA',
        assignedCaregivers: ['caregiverB'],
      })
    );
  });
});

describe('unauthenticated', () => {
  it('is denied every read and write', async () => {
    const db = as(null);
    await assertFails(getDoc(doc(db, 'residents', 'residentA')));
    await assertFails(
      getDocs(query(collection(db, 'residents'), where('facilityId', '==', 'orgA')))
    );
    await assertFails(updateDoc(doc(db, 'residents', 'residentA'), { name: 'x' }));
    await assertFails(
      addDoc(collection(db, 'residents'), { name: 'x', caregiverId: 'x', facilityId: null })
    );
  });
});

describe('role restrictions the rules enforce today', () => {
  it('no role can delete a resident from the app (deleteResident does it server-side)', async () => {
    await assertFails(deleteDoc(doc(as('caregiverA'), 'residents', 'residentA')));
    await assertFails(deleteDoc(doc(as('adminA'), 'residents', 'residentA')));
  });

  it('a Volunteer in the facility can read but not edit a resident they are not assigned to', async () => {
    const db = as('volunteerA');
    await assertSucceeds(getDoc(doc(db, 'residents', 'residentA')));
    await assertFails(updateDoc(doc(db, 'residents', 'residentA'), { name: 'x' }));
  });

  it('a Family Caregiver cannot edit residents they are not assigned to', async () => {
    await assertFails(updateDoc(doc(as('familyA'), 'residents', 'residentA'), { name: 'x' }));
  });

  // Owner decision, Oct 2026 (replaces the Sept 2026 one): once a resident
  // is in a facility, family are view-only — the facility's caregivers and
  // administrators keep the profile. See 'who may create and edit residents'.
  it("a Family Caregiver linked to a facility resident cannot edit that resident's profile", async () => {
    await assertFails(
      updateDoc(doc(as('familyA'), 'residents', 'residentFamily'), { preferredName: 'Fay' })
    );
    await assertFails(
      setDoc(doc(as('familyA'), 'residents', 'residentFamily', 'private', 'lifeStory'), {
        career: 'Teacher',
      })
    );
  });

  it('a user cannot change their own role', async () => {
    await assertFails(
      updateDoc(doc(as('volunteerA'), 'users', 'volunteerA'), { role: 'Administrator' })
    );
  });

  it('a user cannot point their orgId at another organization', async () => {
    await assertFails(updateDoc(doc(as('caregiverB'), 'users', 'caregiverB'), { orgId: 'orgA' }));
  });
});

// Security finding #1: a relative who joined the facility must only see the
// residents they're linked to, and only staff may use "Select from
// [Organization]" to add themselves to a resident.
describe('family members see only linked residents (security fix)', () => {
  it('a Family Caregiver cannot read an unlinked resident in their facility', async () => {
    await assertFails(getDoc(doc(as('familyA'), 'residents', 'residentA')));
  });

  it('a Family Caregiver can still read a resident they are assigned to', async () => {
    await assertSucceeds(getDoc(doc(as('familyA'), 'residents', 'residentFamily')));
    const q = query(
      collection(as('familyA'), 'residents'),
      where('assignedCaregivers', 'array-contains', 'familyA')
    );
    await assertSucceeds(getDocs(q));
  });

  // A resident the family member added in their own family (personal)
  // organization stays theirs to read and edit through createdBy, for as
  // long as it hasn't been moved into a facility.
  it('a Family Caregiver keeps residents in their family organization', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'organizations', 'personalFamilyA'), {
        name: null,
        isPersonal: true,
        createdBy: 'familyA',
        adminId: 'familyA',
      });
      await setDoc(doc(ctx.firestore(), 'residents', 'residentPersonal'), {
        name: 'Mum',
        caregiverId: 'familyA',
        createdBy: 'familyA',
        facilityId: 'personalFamilyA',
        assignedCaregivers: ['familyA'],
      });
    });
    const db = as('familyA');
    await assertSucceeds(getDoc(doc(db, 'residents', 'residentPersonal')));
    await assertSucceeds(
      getDocs(query(collection(db, 'residents'), where('createdBy', '==', 'familyA')))
    );
    await assertSucceeds(
      updateDoc(doc(db, 'residents', 'residentPersonal'), { preferredName: 'Mum' })
    );
  });

  it('a Family Caregiver cannot list the whole facility', async () => {
    const q = query(collection(as('familyA'), 'residents'), where('facilityId', '==', 'orgA'));
    await assertFails(getDocs(q));
  });

  it('a Family Caregiver cannot read an unlinked resident’s life story', async () => {
    await env.withSecurityRulesDisabled((ctx) =>
      setDoc(doc(ctx.firestore(), 'residents', 'residentA', 'private', 'lifeStory'), {
        career: 'Nurse',
      })
    );
    await assertFails(getDoc(doc(as('familyA'), 'residents', 'residentA', 'private', 'lifeStory')));
  });

  const selfAssign = (uid) =>
    updateDoc(doc(as(uid), 'residents', 'residentA'), {
      assignedCaregivers: ['caregiverA', uid],
    });

  it('Family Caregivers and Volunteers cannot add themselves to a resident', async () => {
    await assertFails(selfAssign('familyA'));
    await assertFails(selfAssign('volunteerA'));
  });

  it('Caregivers and Administrators can add themselves to a resident', async () => {
    await assertSucceeds(selfAssign('adminA'));
  });
});

// Security review #5: the rules check field types and sizes, so a direct
// caller can't store data the screens don't expect.
describe('field validation (security fix)', () => {
  const lifeStoryDoc = (uid) => doc(as(uid), 'residents', 'residentA', 'private', 'lifeStory');

  it('refuses a resident name that is not a non-empty string', async () => {
    const db = as('caregiverA');
    await assertFails(updateDoc(doc(db, 'residents', 'residentA'), { name: 42 }));
    await assertFails(updateDoc(doc(db, 'residents', 'residentA'), { name: '' }));
    await assertFails(updateDoc(doc(db, 'residents', 'residentA'), { name: 'x'.repeat(201) }));
    await assertSucceeds(updateDoc(doc(db, 'residents', 'residentA'), { name: 'Annie' }));
  });

  it('refuses wrongly typed resident profile fields', async () => {
    const db = as('caregiverA');
    await assertFails(updateDoc(doc(db, 'residents', 'residentA'), { hasLifeStory: 'yes' }));
    await assertFails(
      updateDoc(doc(db, 'residents', 'residentA'), { selectedMusicVideoIds: 'abc' })
    );
    await assertSucceeds(
      updateDoc(doc(db, 'residents', 'residentA'), { selectedMusicVideoIds: ['abc123'] })
    );
  });

  it('accepts a life story shaped like BuildProfileScreen saves it', async () => {
    await assertSucceeds(
      setDoc(lifeStoryDoc('caregiverA'), {
        preferredName: 'Annie',
        age: '80-90',
        hasChildren: true,
        childrenDetails: 'Two',
        hobbies: ['Reading'],
        career: null,
      })
    );
  });

  it('accepts people lists up to their length limit', async () => {
    const person = (i) => ({ name: `Person ${i}`, notes: '', okToTalkAbout: true });
    const full = Array.from({ length: 20 }, (_, i) => person(i));
    await assertSucceeds(
      setDoc(lifeStoryDoc('caregiverA'), {
        hasChildren: true,
        childrenList: full,
        grandchildrenList: full,
        importantPeopleList: full,
      })
    );
    await assertSucceeds(setDoc(lifeStoryDoc('caregiverA'), { childrenList: [] }));
    await assertFails(setDoc(lifeStoryDoc('caregiverA'), { childrenList: [...full, person(20)] }));
    await assertFails(setDoc(lifeStoryDoc('caregiverA'), { childrenList: 'Ruth' }));
  });

  it('refuses life stories with unknown keys or wrong types', async () => {
    await assertFails(setDoc(lifeStoryDoc('caregiverA'), { hobbies: 42 }));
    await assertFails(setDoc(lifeStoryDoc('caregiverA'), { hasChildren: 'yes' }));
    await assertFails(setDoc(lifeStoryDoc('caregiverA'), { career: 'x'.repeat(2001) }));
    await assertFails(setDoc(lifeStoryDoc('caregiverA'), { somethingElse: 'x' }));
  });

  const song = (overrides) => ({
    videoId: 'abc123',
    title: 'Crazy',
    genres: ['Country'],
    decade: '1960s',
    facilityId: 'orgA',
    ...overrides,
  });

  it('refuses malformed music library entries', async () => {
    const db = as('caregiverA');
    await assertFails(setDoc(doc(db, 'musicLibrary', 'orgA_abc123'), song({ title: 7 })));
    await assertFails(setDoc(doc(db, 'musicLibrary', 'bad2'), song({ videoId: '../x?y' })));
    await assertFails(setDoc(doc(db, 'musicLibrary', 'orgA_abc123'), song({ genres: 'Country' })));
    await assertFails(setDoc(doc(db, 'musicLibrary', 'orgA_abc123'), song({ extra: true })));
  });

  it('refuses malformed movie library entries and edits', async () => {
    const db = as('caregiverA');
    await assertFails(setDoc(doc(db, 'movieLibrary', 'orgA_abc123'), song({ title: '' })));
    await assertSucceeds(setDoc(doc(db, 'movieLibrary', 'orgA_abc123'), song({})));
    await assertFails(updateDoc(doc(db, 'movieLibrary', 'orgA_abc123'), { decade: 1960 }));
  });
});

// Security review #6: new library entries use the fixed id
// {facilityId}_{videoId}, so the same video can't be added twice.
describe('library entries have one fixed id per video (security fix)', () => {
  const song = {
    videoId: 'abc123',
    title: 'Crazy',
    genres: [],
    decade: '1960s',
    facilityId: 'orgA',
  };

  it('refuses a new entry under any other id', async () => {
    const db = as('caregiverA');
    await assertFails(setDoc(doc(db, 'musicLibrary', 'randomId'), song));
    await assertFails(setDoc(doc(db, 'movieLibrary', 'randomId'), song));
    await assertSucceeds(setDoc(doc(db, 'musicLibrary', 'orgA_abc123'), song));
  });

  // The add transaction reads the fixed id first, to see if it's taken.
  it('lets members check whether an entry exists in their own library only', async () => {
    await assertSucceeds(getDoc(doc(as('caregiverA'), 'musicLibrary', 'orgA_abc123')));
    await assertSucceeds(getDoc(doc(as('caregiverA'), 'movieLibrary', 'orgA_abc123')));
    await assertFails(getDoc(doc(as('caregiverB'), 'musicLibrary', 'orgA_abc123')));
  });
});

// Review item "users can grant themselves administrator": changing `role`
// on your own profile was always refused, but deleting the whole profile
// and creating it again with a new role used to work. (The role chosen at
// sign-up is still the person's own choice — that part is a separate,
// open decision.)
describe('recreating your profile (security fix)', () => {
  // Closed: the app can no longer delete a profile at all, so it can't be
  // created again with a different role. deleteAccount (a Cloud Function)
  // is the only way a profile goes away.
  it("a Volunteer can't delete their profile to recreate it as an Administrator", async () => {
    const db = as('volunteerA');
    await assertFails(updateDoc(doc(db, 'users', 'volunteerA'), { role: 'Administrator' }));
    await assertFails(deleteDoc(doc(db, 'users', 'volunteerA')));
    await assertFails(setDoc(doc(db, 'users', 'volunteerA'), { role: 'Administrator' }));
  });

  // The other half of the same hole: dropping the profile dropped the
  // organization link, while the person stayed on residents'
  // assignedCaregivers lists — out of the facility, still reading its
  // residents, and invisible to its administrator.
  it("a caregiver can't shed their organization by deleting their profile", async () => {
    await assertFails(deleteDoc(doc(as('caregiverA'), 'users', 'caregiverA')));
  });

  // Sign-up (SignUpScreen.writeProfile) writes the profile and the username
  // claim in one batch, which is why it never needs to delete a profile.
  it('sign-up saves the profile and its username claim in one batch', async () => {
    const db = as('newPerson');
    const batch = writeBatch(db);
    batch.set(doc(db, 'users', 'newPerson'), { role: 'Caregiver', username: 'New.Person' });
    batch.set(doc(db, 'usernames', 'new.person'), { uid: 'newPerson' });
    await assertSucceeds(batch.commit());
  });

  it('a taken username refuses the whole sign-up batch, leaving no profile behind', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'usernames', 'new.person'), { uid: 'someoneElse' });
    });
    const db = as('newPerson');
    const batch = writeBatch(db);
    batch.set(doc(db, 'users', 'newPerson'), { role: 'Caregiver', username: 'New.Person' });
    batch.set(doc(db, 'usernames', 'new.person'), { uid: 'newPerson' });
    await assertFails(batch.commit());
    await env.withSecurityRulesDisabled(async (ctx) => {
      expect((await getDoc(doc(ctx.firestore(), 'users', 'newPerson'))).exists()).toBe(false);
    });
  });
});

// Review item: caregiver-controlled safety notes ("topics to avoid"),
// residents/{id}/private/safety. Everyone linked may read them (volunteers
// included — they run sessions); only Caregivers/Administrators may write.
describe('safety notes (topics to avoid)', () => {
  const notes = (uid, text = 'No water activities') => ({
    topicsToAvoid: text,
    updatedBy: uid,
  });
  const ref = (uid, residentId = 'residentA') =>
    doc(as(uid), 'residents', residentId, 'private', 'safety');

  it('caregivers and admins in the facility can write them', async () => {
    await assertSucceeds(setDoc(ref('caregiverA'), notes('caregiverA')));
    await assertSucceeds(setDoc(ref('adminA'), notes('adminA')));
  });

  it('volunteers and family members cannot write them', async () => {
    await assertFails(setDoc(ref('volunteerA'), notes('volunteerA')));
    await assertFails(setDoc(ref('familyA', 'residentFamily'), notes('familyA')));
  });

  it('volunteers can read them even without life-story access', async () => {
    await env.withSecurityRulesDisabled((ctx) =>
      setDoc(doc(ctx.firestore(), 'residents', 'residentA', 'private', 'safety'), notes('adminA'))
    );
    await assertSucceeds(getDoc(ref('volunteerA')));
    await assertFails(getDoc(ref('caregiverB')));
  });

  it('refuses other fields, over-long notes, or a forged author', async () => {
    await assertFails(setDoc(ref('caregiverA'), { ...notes('caregiverA'), extra: 1 }));
    await assertFails(setDoc(ref('caregiverA'), notes('caregiverA', 'x'.repeat(2001))));
    await assertFails(setDoc(ref('caregiverA'), notes('adminA')));
  });

  it('life-story rules no longer apply to the safety doc, or vice versa', async () => {
    // A life-story-shaped write to "safety" is refused (wrong fields)…
    await assertFails(setDoc(ref('caregiverA'), { career: 'Teacher' }));
    // …and safety-shaped fields can't be written into the life story.
    await assertFails(
      setDoc(
        doc(as('caregiverA'), 'residents', 'residentA', 'private', 'lifeStory'),
        notes('caregiverA')
      )
    );
  });
});

// Review item: activity log. Only that organization's Administrators may
// read it, and nobody may write it from the app.
describe('activity log (auditLog)', () => {
  beforeEach(() =>
    env.withSecurityRulesDisabled((ctx) =>
      setDoc(doc(ctx.firestore(), 'auditLog', 'e1'), { orgId: 'orgA', action: 'member.joined' })
    )
  );

  it('administrators of the organization can read it', async () => {
    await assertSucceeds(getDoc(doc(as('adminA'), 'auditLog', 'e1')));
    await assertSucceeds(
      getDocs(query(collection(as('adminA'), 'auditLog'), where('orgId', '==', 'orgA')))
    );
  });

  it('other roles and other organizations cannot', async () => {
    await assertFails(getDoc(doc(as('caregiverA'), 'auditLog', 'e1')));
    await assertFails(getDoc(doc(as('caregiverB'), 'auditLog', 'e1')));
  });

  it('nobody can write or delete entries from the app', async () => {
    await assertFails(setDoc(doc(as('adminA'), 'auditLog', 'e2'), { orgId: 'orgA' }));
    await assertFails(deleteDoc(doc(as('adminA'), 'auditLog', 'e1')));
  });
});

describe('family members linked by a family code (familyMembers)', () => {
  // residentCoded: familyA is on familyMembers only (as redeemFamilyCode
  // leaves it) — never on assignedCaregivers.
  beforeEach(() =>
    env.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      await setDoc(doc(db, 'residents', 'residentCoded'), {
        name: 'Cora',
        caregiverId: 'caregiverA',
        createdBy: 'caregiverA',
        facilityId: 'orgA',
        assignedCaregivers: ['caregiverA'],
        familyMembers: ['familyA'],
      });
      await setDoc(doc(db, 'residents', 'residentCoded', 'private', 'lifeStory'), {
        grewUpIn: 'Red Deer',
      });
      await setDoc(doc(db, 'familyCodes', 'ABCD-2345'), { residentId: 'residentCoded' });
    })
  );

  it('can read the resident and its life story', async () => {
    await assertSucceeds(getDoc(doc(as('familyA'), 'residents', 'residentCoded')));
    await assertSucceeds(
      getDoc(doc(as('familyA'), 'residents', 'residentCoded', 'private', 'lifeStory'))
    );
  });

  it('can list their linked residents (familyMembers array-contains query)', async () => {
    const q = query(
      collection(as('familyA'), 'residents'),
      where('familyMembers', 'array-contains', 'familyA')
    );
    const snap = await assertSucceeds(getDocs(q));
    expect(snap.docs.map((d) => d.id)).toEqual(['residentCoded']);
  });

  it('cannot run the query for someone else', async () => {
    const q = query(
      collection(as('caregiverB'), 'residents'),
      where('familyMembers', 'array-contains', 'familyA')
    );
    await assertFails(getDocs(q));
  });

  it('cannot edit the resident or its life story (view-only)', async () => {
    await assertFails(
      updateDoc(doc(as('familyA'), 'residents', 'residentCoded'), { name: 'Changed' })
    );
    await assertFails(
      setDoc(doc(as('familyA'), 'residents', 'residentCoded', 'private', 'lifeStory'), {
        grewUpIn: 'Changed',
      })
    );
  });

  it('nobody can change familyMembers from the app, not even staff', async () => {
    await assertFails(
      updateDoc(doc(as('familyA'), 'residents', 'residentA'), { familyMembers: ['familyA'] })
    );
    await assertFails(
      updateDoc(doc(as('caregiverA'), 'residents', 'residentA'), { familyMembers: ['familyA'] })
    );
  });

  it('family codes are server-only', async () => {
    await assertFails(getDoc(doc(as('familyA'), 'familyCodes', 'ABCD-2345')));
    await assertFails(getDoc(doc(as('adminA'), 'familyCodes', 'ABCD-2345')));
    await assertFails(
      setDoc(doc(as('familyA'), 'familyCodes', 'WXYZ-2345'), { residentId: 'residentA' })
    );
  });

  it('a family member who is not linked still sees nothing', async () => {
    await assertFails(getDoc(doc(as('familyA'), 'residents', 'residentA')));
  });
});

// Owner decisions, Oct 2026: who may create a resident and change the
// profile (name, life story, profile photo, music/movie picks, archive).
//   - Caregivers and Administrators: residents in their own facility.
//   - Family Caregivers: only residents they added that are still at home
//     (no organization, or their family organization) — view-only once the
//     resident is in a facility.
//   - Volunteers: never, not even a resident they created or are assigned to.
// Favourites (the hearts) stay open to everyone linked to the resident.
describe('who may create and edit residents', () => {
  // familyHome has a family (personal) organization, as sign-up gives every
  // Family Caregiver; familyNoOrg skipped that step and has none.
  beforeEach(() =>
    env.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      await setDoc(doc(db, 'users', 'familyHome'), { role: 'Family Caregiver', orgId: 'famOrg' });
      await setDoc(doc(db, 'users', 'familyNoOrg'), { role: 'Family Caregiver' });
      await setDoc(doc(db, 'organizations', 'famOrg'), {
        name: null,
        isPersonal: true,
        createdBy: 'familyHome',
        adminId: 'familyHome',
      });
      await setDoc(doc(db, 'residents', 'residentHome'), {
        name: 'Dad',
        caregiverId: 'familyHome',
        createdBy: 'familyHome',
        facilityId: 'famOrg',
        assignedCaregivers: ['familyHome'],
      });
      await setDoc(doc(db, 'residents', 'residentNoOrg'), {
        name: 'Gran',
        caregiverId: 'familyNoOrg',
        createdBy: 'familyNoOrg',
        facilityId: null,
        assignedCaregivers: ['familyNoOrg'],
      });
      // A resident a volunteer created back when the rules allowed it.
      await setDoc(doc(db, 'residents', 'residentVol'), {
        name: 'Val',
        caregiverId: 'volunteerA',
        createdBy: 'volunteerA',
        facilityId: 'orgA',
        assignedCaregivers: ['volunteerA'],
      });
      // As approveResidentMove leaves a resident that moved into orgA: the
      // family member is on familyMembers, no longer the creator.
      await setDoc(doc(db, 'residents', 'residentMoved'), {
        name: 'Mo',
        caregiverId: 'adminA',
        createdBy: 'adminA',
        facilityId: 'orgA',
        assignedCaregivers: [],
        familyMembers: ['familyHome'],
      });
    })
  );

  const newResident = (uid, facilityId) => ({
    name: 'New',
    caregiverId: uid,
    createdBy: uid,
    facilityId,
    assignedCaregivers: [uid],
  });
  const create = (uid, facilityId) =>
    addDoc(collection(as(uid), 'residents'), newResident(uid, facilityId));
  const lifeStory = (uid, id) => doc(as(uid), 'residents', id, 'private', 'lifeStory');

  describe('creating', () => {
    it('a Volunteer cannot, in their facility or outside one', async () => {
      await assertFails(create('volunteerA', 'orgA'));
      await assertFails(create('volunteerA', null));
    });

    it('Caregivers and Administrators can, in their own facility only', async () => {
      await assertSucceeds(create('caregiverA', 'orgA'));
      await assertSucceeds(create('adminA', 'orgA'));
      await assertFails(create('caregiverA', 'orgB'));
      // Never facility-less: staff residents must belong to a facility.
      await assertFails(create('caregiverA', null));
      await assertFails(create('adminA', null));
    });

    it('a Family Caregiver can, at home: in their family organization or in none', async () => {
      await assertSucceeds(create('familyHome', 'famOrg'));
      await assertSucceeds(create('familyHome', null));
      await assertSucceeds(create('familyNoOrg', null));
    });

    it('a Family Caregiver cannot create inside a facility', async () => {
      // familyA's orgId is a real facility (an account from before family
      // members stopped joining organizations).
      await assertFails(create('familyA', 'orgA'));
      await assertFails(create('familyHome', 'orgA'));
    });
  });

  describe('editing the profile', () => {
    it('a Volunteer cannot, even for a resident they created and are assigned to', async () => {
      const resident = doc(as('volunteerA'), 'residents', 'residentVol');
      await assertSucceeds(getDoc(resident));
      await assertFails(updateDoc(resident, { name: 'Changed' }));
      await assertFails(updateDoc(resident, { preferredName: 'V' }));
      await assertFails(updateDoc(resident, { selectedMusicVideoIds: ['v'] }));
      await assertFails(updateDoc(resident, { archived: true }));
      await assertFails(updateDoc(resident, { photoPath: 'residents/residentVol/profile.jpg' }));
      await assertFails(setDoc(lifeStory('volunteerA', 'residentVol'), { career: 'x' }));
    });

    it('Caregivers and Administrators can, for any resident in their facility', async () => {
      await assertSucceeds(
        updateDoc(doc(as('caregiverA'), 'residents', 'residentVol'), { name: 'Valerie' })
      );
      await assertSucceeds(setDoc(lifeStory('adminA', 'residentVol'), { career: 'Baker' }));
      await assertSucceeds(
        updateDoc(doc(as('adminA'), 'residents', 'residentMoved'), { selectedMovieVideoIds: ['m'] })
      );
    });

    it('a Family Caregiver can, for their own at-home resident', async () => {
      await assertSucceeds(
        updateDoc(doc(as('familyHome'), 'residents', 'residentHome'), {
          name: 'Dad',
          preferredName: 'Pops',
          selectedMusicVideoIds: ['v'],
        })
      );
      await assertSucceeds(setDoc(lifeStory('familyHome', 'residentHome'), { career: 'Welder' }));
      // No organization at all.
      await assertSucceeds(
        updateDoc(doc(as('familyNoOrg'), 'residents', 'residentNoOrg'), { name: 'Granny' })
      );
      await assertSucceeds(setDoc(lifeStory('familyNoOrg', 'residentNoOrg'), { career: 'Nurse' }));
    });

    it("a Family Caregiver cannot edit another family's at-home resident", async () => {
      await assertFails(getDoc(doc(as('familyNoOrg'), 'residents', 'residentHome')));
      await assertFails(
        updateDoc(doc(as('familyNoOrg'), 'residents', 'residentHome'), { name: 'x' })
      );
    });

    it('a Family Caregiver is view-only once their resident has moved into a facility', async () => {
      const resident = doc(as('familyHome'), 'residents', 'residentMoved');
      await assertSucceeds(getDoc(resident));
      await assertFails(updateDoc(resident, { name: 'Changed' }));
      await assertFails(updateDoc(resident, { archived: true }));
      await assertFails(setDoc(lifeStory('familyHome', 'residentMoved'), { career: 'x' }));
    });

    it('even as the creator, a Family Caregiver cannot edit a resident that is in a facility', async () => {
      // residentHome is still created by familyHome, but now sits in orgA.
      await env.withSecurityRulesDisabled((ctx) =>
        updateDoc(doc(ctx.firestore(), 'residents', 'residentHome'), { facilityId: 'orgA' })
      );
      await assertFails(
        updateDoc(doc(as('familyHome'), 'residents', 'residentHome'), { name: 'Changed' })
      );
      await assertFails(setDoc(lifeStory('familyHome', 'residentHome'), { career: 'x' }));
    });

    it('nobody can move a resident or start a move request from the app', async () => {
      const resident = doc(as('familyHome'), 'residents', 'residentHome');
      await assertFails(updateDoc(resident, { facilityId: 'orgA' }));
      await assertFails(updateDoc(resident, { pendingFacilityId: 'orgA' }));
      await assertFails(
        updateDoc(doc(as('adminA'), 'residents', 'residentHome'), { facilityId: 'orgA' })
      );
    });
  });

  describe('favourites', () => {
    const heart = (uid, id) =>
      updateDoc(doc(as(uid), 'residents', id), {
        favouriteMusicVideoIds: ['v'],
        favouriteMovieVideoIds: ['m'],
      });

    it('anyone linked to the resident can change them, volunteers and view-only family included', async () => {
      await assertSucceeds(heart('volunteerA', 'residentA'));
      await assertSucceeds(heart('familyHome', 'residentMoved'));
      await assertSucceeds(heart('familyA', 'residentFamily'));
      await assertSucceeds(heart('caregiverA', 'residentA'));
      await assertSucceeds(heart('familyHome', 'residentHome'));
    });

    it('but nothing else can ride along with them', async () => {
      await assertFails(
        updateDoc(doc(as('volunteerA'), 'residents', 'residentA'), {
          favouriteMusicVideoIds: ['v'],
          name: 'Changed',
        })
      );
    });

    it('people not linked to the resident cannot', async () => {
      await assertFails(heart('caregiverB', 'residentA'));
      await assertFails(heart('familyA', 'residentA'));
    });
  });

  describe('archiving', () => {
    const archive = (uid, id, archived = true) =>
      updateDoc(doc(as(uid), 'residents', id), {
        archived,
        archivedAt: archived ? serverTimestamp() : deleteField(),
      });

    it('Caregivers and Administrators can archive and restore in their facility', async () => {
      await assertSucceeds(archive('caregiverA', 'residentA'));
      await assertSucceeds(archive('adminA', 'residentA', false));
    });

    it('a Family Caregiver can archive and restore their own at-home resident', async () => {
      await assertSucceeds(archive('familyHome', 'residentHome'));
      await assertSucceeds(archive('familyHome', 'residentHome', false));
    });

    it('Volunteers, view-only family and other facilities cannot', async () => {
      await assertFails(archive('volunteerA', 'residentA'));
      await assertFails(archive('familyHome', 'residentMoved'));
      await assertFails(archive('caregiverB', 'residentA'));
    });

    it('archived must be true or false', async () => {
      await assertFails(
        updateDoc(doc(as('caregiverA'), 'residents', 'residentA'), { archived: 'yes' })
      );
    });
  });
});
