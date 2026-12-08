import { Ionicons } from '@expo/vector-icons';
import { EmailAuthProvider, reauthenticateWithCredential } from 'firebase/auth';
import { doc, getDoc, updateDoc } from 'firebase/firestore';
import { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import BackButton from '../components/BackButton';
import LoadError from '../components/LoadError';
import Dropdown from '../components/Dropdown';
import { auth, db } from '../firebaseConfig';
import { colors, fonts, radii, nestedRadius } from '../theme';
import { fetchInviteCode, regenerateInviteCode } from '../utils/inviteCode';
import { ORG_TYPES, PROVINCES } from '../utils/organizationOptions';
import {
  callDeleteOrganization,
  callListOrgMembers,
  callTransferOrgAdmin,
} from '../utils/orgMembers';

// Reached from Settings' "Organizational Settings" row (Administrators
// only). A starter version: edit the organization's name/type/location,
// see its invite code, choose what volunteers may see (Manage Volunteer
// Permissions), hand the organization to another member, and delete the
// organization outright.
//
// Everything starts read-only: the pencil next to "Organization details"
// asks for the password before editing, transfer and delete appear.
//
// Editing is allowed only for the org's own admin (createdBy/adminId) —
// firestore.rules only lets createdBy update the org doc, so another
// Administrator in the same facility sees the details read-only rather
// than a form that would fail on save.
//
// Deleting goes through the deleteOrganization Cloud Function, since it
// has to remove every resident in the facility and clear orgId from other
// members' user docs, which the client can't do under the rules.
export default function OrganizationAdminScreen({ navigation }) {
  // undefined while loading, null if the user has no organization
  const [org, setOrg] = useState(undefined);
  const [orgId, setOrgId] = useState(null);
  const [isOrgAdmin, setIsOrgAdmin] = useState(false);

  const [name, setName] = useState('');
  const [type, setType] = useState('');
  const [province, setProvince] = useState('');
  const [city, setCity] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState(false);

  // Details are read-only until the admin taps the pencil and re-enters
  // their password — so a shared, signed-in iPad can't be used to rename
  // or delete the organization. Unlocking also reveals Transfer
  // administrator and Delete organization, which are even more sensitive.
  const [unlocked, setUnlocked] = useState(false);
  const [showUnlock, setShowUnlock] = useState(false);
  const [password, setPassword] = useState('');
  const [unlocking, setUnlocking] = useState(false);
  const [unlockError, setUnlockError] = useState('');
  const editing = isOrgAdmin && unlocked;

  // Delete confirmation is inline (type the org's name) rather than an
  // Alert, because Alert buttons don't fire on web.
  const [showDelete, setShowDelete] = useState(false);
  const [confirmName, setConfirmName] = useState('');
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState('');

  // Invite code, plus "Replace with a new code" — which revokes the old
  // code server-side (regenerateInviteCode) so it stops working for new
  // people, e.g. after it was shared too widely.
  const [inviteCode, setInviteCode] = useState(null);
  const [regenerating, setRegenerating] = useState(false);
  const [codeNote, setCodeNote] = useState('');

  // Transfer administrator: members are fetched only when the section is
  // opened (via listOrgMembers, since the rules don't let the app read other
  // users' docs), then one is picked and confirmed inline.
  const [members, setMembers] = useState(null); // null = not loaded yet
  const [membersLoading, setMembersLoading] = useState(false);
  const [transferTo, setTransferTo] = useState(null);
  const [transferring, setTransferring] = useState(false);
  const [transferError, setTransferError] = useState('');
  const [permissionSaving, setPermissionSaving] = useState(false);
  const [permissionError, setPermissionError] = useState('');

  // Load failure → LoadError with Try again (reloadKey re-runs the load)
  // instead of a spinner that never stops.
  const [loadError, setLoadError] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let cancelled = false;
    async function loadOrg() {
      const uid = auth.currentUser?.uid;
      if (!uid) return;
      setLoadError(false);
      let id;
      let orgSnap;
      try {
        const userSnap = await getDoc(doc(db, 'users', uid));
        id = userSnap.data()?.orgId;
        if (id) orgSnap = await getDoc(doc(db, 'organizations', id));
      } catch (e) {
        console.error(
          '[OrganizationalSettings] failed to load organization:',
          e.code,
          e.message,
          e
        );
        if (!cancelled) setLoadError(true);
        return;
      }
      if (!id) {
        if (!cancelled) setOrg(null);
        return;
      }
      if (cancelled) return;
      const data = orgSnap.data() ?? null;
      setOrgId(id);
      setOrg(data);
      // Not on the org doc — see fetchInviteCode.
      fetchInviteCode(id).then((code) => {
        if (!cancelled) setInviteCode(code);
      });
      setIsOrgAdmin(!!data && (data.createdBy === uid || data.adminId === uid));
      setName(data?.name ?? '');
      setType(data?.type ?? '');
      setProvince(data?.province ?? '');
      setCity(data?.city ?? '');
    }
    loadOrg();
    return () => {
      cancelled = true;
    };
  }, [reloadKey]);

  const hasChanges =
    !!org &&
    (name.trim() !== (org.name ?? '') ||
      type !== (org.type ?? '') ||
      province !== (org.province ?? '') ||
      city.trim() !== (org.city ?? ''));

  // Re-authenticates against Firebase Auth rather than comparing locally —
  // the password never touches Firestore, and this is the same check
  // DeleteAccountScreen uses.
  async function handleUnlock() {
    if (!password || unlocking) return;
    setUnlockError('');
    setUnlocking(true);
    try {
      const user = auth.currentUser;
      await reauthenticateWithCredential(user, EmailAuthProvider.credential(user.email, password));
      setUnlocked(true);
      setShowUnlock(false);
      setPassword('');
    } catch (e) {
      if (e.code === 'auth/wrong-password' || e.code === 'auth/invalid-credential') {
        setUnlockError('That password is incorrect.');
      } else if (e.code === 'auth/too-many-requests') {
        setUnlockError('Too many attempts. Please wait a few minutes and try again.');
      } else {
        console.error('Unlock error:', e.code, e.message, e);
        setUnlockError('Something went wrong. Please try again.');
      }
    } finally {
      setUnlocking(false);
    }
  }

  function cancelUnlock() {
    setShowUnlock(false);
    setPassword('');
    setUnlockError('');
  }

  // Leaves edit mode, throwing away unsaved changes and closing any open
  // transfer/delete confirmation, so the next edit needs the password again.
  function stopEditing() {
    setUnlocked(false);
    setName(org?.name ?? '');
    setType(org?.type ?? '');
    setProvince(org?.province ?? '');
    setCity(org?.city ?? '');
    setError('');
    setShowDelete(false);
    setConfirmName('');
    setTransferTo(null);
  }

  async function handleSave() {
    setError('');
    setSuccess(false);
    if (!name.trim()) {
      setError('Organization name cannot be empty.');
      return;
    }
    setSaving(true);
    try {
      const updates = { name: name.trim(), type, province, city: city.trim() };
      await updateDoc(doc(db, 'organizations', orgId), updates);
      setOrg((prev) => ({ ...prev, ...updates }));
      setSuccess(true);
      // Saving finishes the edit — lock again so the next change needs
      // the password too.
      setUnlocked(false);
    } catch (e) {
      console.error('Org update error:', e.code, e.message, e);
      setError('Something went wrong. Please try again.');
    } finally {
      setSaving(false);
    }
  }

  async function handleRegenerateCode() {
    setCodeNote('');
    setRegenerating(true);
    try {
      setInviteCode(await regenerateInviteCode(orgId));
      setCodeNote(
        'New code created. The old code no longer works; people who already joined are unaffected.'
      );
    } catch (e) {
      console.error('Regenerate code error:', e.code, e.message, e);
      setCodeNote("Couldn't create a new code. Please try again.");
    } finally {
      setRegenerating(false);
    }
  }

  async function loadMembers() {
    setTransferError('');
    setMembersLoading(true);
    try {
      const result = await callListOrgMembers({ orgId });
      setMembers(result.data.members);
    } catch (e) {
      console.error('List members error:', e.code, e.message, e);
      setTransferError("Couldn't load your organization's members. Please try again.");
    } finally {
      setMembersLoading(false);
    }
  }

  // The server only allows transfer/delete within a few minutes of typing
  // the password (see requireRecentLogin in functions/authChecks.js). If the
  // unlock was longer ago than that, lock again and show the password
  // prompt, so the caregiver just re-enters it — nothing was changed.
  function isStaleLogin(e) {
    return e?.details?.reason === 'requires-recent-login';
  }
  function askForPasswordAgain() {
    stopEditing();
    setUnlockError('For your security, please enter your password again and retry.');
    setShowUnlock(true);
  }

  // Manage Volunteer Permissions. Stored on the org doc as
  // volunteerPermissions.canViewLifeStories; firestore.rules read it when a
  // volunteer asks for a resident's life story, so this switch is what
  // actually grants or removes access (not just what the app shows). Off
  // unless an administrator turns it on. Saves immediately, flipping the
  // switch first and reverting it if the save fails.
  const volunteersCanViewLifeStories = org?.volunteerPermissions?.canViewLifeStories === true;
  async function handleToggleVolunteerLifeStories(value) {
    setPermissionError('');
    setPermissionSaving(true);
    const previous = org?.volunteerPermissions;
    setOrg((prev) => ({ ...prev, volunteerPermissions: { canViewLifeStories: value } }));
    try {
      await updateDoc(doc(db, 'organizations', orgId), {
        volunteerPermissions: { canViewLifeStories: value },
      });
    } catch (e) {
      console.error(
        '[OrganizationalSettings] failed to save volunteer permissions:',
        e.code,
        e.message,
        e
      );
      setOrg((prev) => ({ ...prev, volunteerPermissions: previous }));
      setPermissionError("We couldn't save that change. Please try again.");
    } finally {
      setPermissionSaving(false);
    }
  }

  async function handleTransfer() {
    setTransferError('');
    setTransferring(true);
    try {
      await callTransferOrgAdmin({ orgId, newAdminUid: transferTo.uid });
      // This person is no longer the org's owner, so drop straight into
      // the read-only view rather than leaving a form that can't save.
      setIsOrgAdmin(false);
      setOrg((prev) => ({ ...prev, createdBy: transferTo.uid, adminId: transferTo.uid }));
      setTransferTo(null);
    } catch (e) {
      console.error('Transfer admin error:', e.code, e.message, e);
      if (isStaleLogin(e)) {
        askForPasswordAgain();
        return;
      }
      setTransferError(
        'Something went wrong and the administrator was not changed. Please try again.'
      );
    } finally {
      setTransferring(false);
    }
  }

  async function handleDelete() {
    setDeleteError('');
    setDeleting(true);
    try {
      await callDeleteOrganization({ orgId });
      // The admin no longer has an org, so send them to the same
      // join/create step App.js routes to for an Administrator without one.
      navigation.reset({ index: 0, routes: [{ name: 'JoinCreateOrganization' }] });
    } catch (e) {
      console.error('Org delete error:', e.code, e.message, e);
      if (isStaleLogin(e)) {
        setDeleting(false);
        askForPasswordAgain();
        return;
      }
      setDeleteError(
        'Something went wrong and the organization was not deleted. Please try again.'
      );
      setDeleting(false);
    }
  }

  if (loadError) {
    return (
      <View style={[styles.flex, styles.content]}>
        <BackButton navigation={navigation} />
        <LoadError onRetry={() => setReloadKey((k) => k + 1)} />
      </View>
    );
  }

  if (org === undefined) {
    return (
      <View style={[styles.flex, styles.centered]}>
        <ActivityIndicator size="large" color={colors.primary} />
      </View>
    );
  }

  return (
    <KeyboardAvoidingView
      style={styles.flex}
      behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
    >
      <ScrollView
        style={styles.flex}
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
      >
        <BackButton navigation={navigation} />
        <Text style={styles.heading} accessibilityRole="header">
          Organizational Settings
        </Text>

        {!org ? (
          <Text style={styles.body}>You are not part of an organization yet.</Text>
        ) : (
          <>
            {inviteCode ? (
              <>
                <Text style={styles.label}>Invite code</Text>
                <Text style={styles.currentValue} selectable>
                  {inviteCode}
                </Text>
                {/* Revoking is behind the same password unlock as the
                    other admin actions below. */}
                {editing ? (
                  <View style={styles.codeActions}>
                    {codeNote ? <Text style={styles.codeNote}>{codeNote}</Text> : null}
                    <TouchableOpacity
                      onPress={handleRegenerateCode}
                      disabled={regenerating}
                      accessibilityRole="button"
                      accessibilityLabel="Replace invite code with a new one"
                    >
                      <Text style={styles.sectionLink}>
                        {regenerating ? 'Creating new code…' : 'Replace with a new code'}
                      </Text>
                    </TouchableOpacity>
                  </View>
                ) : null}
              </>
            ) : null}

            {!isOrgAdmin ? (
              <Text style={styles.body}>
                Only the administrator who created this organization can change its details.
              </Text>
            ) : null}

            {/* Section header with the pencil. Details start read-only
                even for the org's admin; the pencil asks for the password
                first (see handleUnlock). */}
            <View style={styles.sectionHeader}>
              <Text style={[styles.label, styles.sectionHeaderLabel]}>Organization details</Text>
              {isOrgAdmin && !editing && !showUnlock ? (
                <TouchableOpacity
                  onPress={() => {
                    setShowUnlock(true);
                    setSuccess(false);
                  }}
                  style={styles.editButton}
                  accessibilityRole="button"
                  accessibilityLabel="Edit organization details"
                  hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                >
                  <Ionicons name="pencil" size={20} color={colors.primary} />
                  <Text style={styles.editButtonText}>Edit</Text>
                </TouchableOpacity>
              ) : null}
            </View>

            {showUnlock ? (
              <View style={styles.sectionCard}>
                <Text style={styles.dangerText}>
                  Enter your password to edit this organization.
                </Text>
                {unlockError ? (
                  <Text style={[styles.errorBanner, styles.inCard]} accessibilityRole="alert">
                    {unlockError}
                  </Text>
                ) : null}
                <TextInput
                  style={[styles.input, styles.inCard]}
                  value={password}
                  onChangeText={setPassword}
                  placeholder="Password"
                  placeholderTextColor={colors.textMuted}
                  secureTextEntry
                  autoCapitalize="none"
                  autoComplete="current-password"
                  autoFocus
                  onSubmitEditing={handleUnlock}
                  accessibilityLabel="Password"
                />
                <TouchableOpacity
                  style={[
                    styles.button,
                    styles.inCard,
                    (!password || unlocking) && styles.buttonDisabled,
                  ]}
                  onPress={handleUnlock}
                  disabled={!password || unlocking}
                  activeOpacity={0.85}
                  accessibilityRole="button"
                  accessibilityLabel="Unlock editing"
                >
                  <Text style={styles.buttonText}>{unlocking ? 'Checking…' : 'Continue'}</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  onPress={cancelUnlock}
                  disabled={unlocking}
                  accessibilityRole="button"
                  accessibilityLabel="Cancel"
                >
                  <Text style={styles.cancelLink}>Cancel</Text>
                </TouchableOpacity>
              </View>
            ) : null}

            {error ? (
              <Text style={styles.errorBanner} accessibilityRole="alert">
                {error}
              </Text>
            ) : null}
            {success ? <Text style={styles.successBanner}>Organization details saved.</Text> : null}

            <Text style={styles.label}>Organization name</Text>
            <TextInput
              style={[styles.input, !editing && styles.inputReadOnly]}
              value={name}
              onChangeText={(v) => {
                setName(v);
                setSuccess(false);
              }}
              editable={editing}
              placeholder="Organization name"
              placeholderTextColor={colors.textMuted}
              accessibilityLabel="Organization name"
            />

            {/* Dropdowns swapped for plain text when read-only, since
                Dropdown has no disabled state of its own. */}
            <Text style={styles.label}>Organization type</Text>
            {editing ? (
              <Dropdown
                label="Organization type"
                value={type}
                onValueChange={(v) => {
                  setType(v);
                  setSuccess(false);
                }}
                options={ORG_TYPES}
                placeholder="Select type…"
                accessibilityLabel="Organization type"
              />
            ) : (
              <Text style={styles.currentValue}>{type || '—'}</Text>
            )}

            <Text style={styles.label}>Province/Territory</Text>
            {editing ? (
              <Dropdown
                label="Province/Territory"
                value={province}
                onValueChange={(v) => {
                  setProvince(v);
                  setSuccess(false);
                }}
                options={PROVINCES}
                placeholder="Select province/territory…"
                accessibilityLabel="Province or territory"
              />
            ) : (
              <Text style={styles.currentValue}>{province || '—'}</Text>
            )}

            <Text style={styles.label}>City</Text>
            <TextInput
              style={[styles.input, !editing && styles.inputReadOnly]}
              value={city}
              onChangeText={(v) => {
                setCity(v);
                setSuccess(false);
              }}
              editable={editing}
              placeholder="City"
              placeholderTextColor={colors.textMuted}
              accessibilityLabel="City"
            />

            {editing ? (
              <>
                <TouchableOpacity
                  style={[styles.button, (!hasChanges || saving) && styles.buttonDisabled]}
                  onPress={handleSave}
                  disabled={!hasChanges || saving}
                  activeOpacity={0.85}
                  accessibilityRole="button"
                  accessibilityLabel={saving ? 'Saving…' : 'Save changes'}
                >
                  <Text style={styles.buttonText}>{saving ? 'Saving…' : 'Save changes'}</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  onPress={stopEditing}
                  disabled={saving}
                  accessibilityRole="button"
                  accessibilityLabel="Cancel editing"
                >
                  <Text style={styles.cancelLink}>Cancel</Text>
                </TouchableOpacity>

                <Text style={[styles.label, styles.sectionGap]}>Manage volunteer permissions</Text>
                <View style={styles.sectionCard}>
                  <View style={styles.switchRow}>
                    <View style={styles.switchText}>
                      <Text style={styles.memberName}>Volunteers can view life stories</Text>
                      <Text style={styles.switchHelp}>
                        {volunteersCanViewLifeStories
                          ? 'Volunteers see residents’ life stories (family, career, memories) as well as names and activities.'
                          : 'Volunteers see residents’ names and activities only. Life stories stay with the care team.'}
                      </Text>
                    </View>
                    <Switch
                      value={volunteersCanViewLifeStories}
                      onValueChange={handleToggleVolunteerLifeStories}
                      disabled={permissionSaving}
                      trackColor={{ true: colors.primary, false: colors.border }}
                      accessibilityLabel="Volunteers can view life stories"
                    />
                  </View>
                  {permissionError ? (
                    <Text style={[styles.errorBanner, styles.inCard]} accessibilityRole="alert">
                      {permissionError}
                    </Text>
                  ) : null}
                </View>

                <Text style={[styles.label, styles.sectionGap]}>Transfer administrator</Text>
                <View style={styles.sectionCard}>
                  <Text style={styles.dangerText}>
                    Make another member the administrator of this organization. They'll be able to
                    edit or delete it; you'll keep your Administrator role but won't be able to
                    change these settings. You need to do this before deleting your account if
                    you're the only administrator.
                  </Text>
                  {transferError ? (
                    <Text style={[styles.errorBanner, styles.inCard]} accessibilityRole="alert">
                      {transferError}
                    </Text>
                  ) : null}
                  {members === null ? (
                    <TouchableOpacity
                      onPress={loadMembers}
                      disabled={membersLoading}
                      accessibilityRole="button"
                      accessibilityLabel="Choose a new administrator"
                    >
                      <Text style={styles.sectionLink}>
                        {membersLoading ? 'Loading members…' : 'Choose a new administrator'}
                      </Text>
                    </TouchableOpacity>
                  ) : members.length === 0 ? (
                    <Text style={styles.body}>
                      There's nobody else in this organization yet. Share the invite code above so
                      someone can join first.
                    </Text>
                  ) : transferTo ? (
                    <>
                      <Text style={styles.dangerText}>
                        Make {transferTo.name} the administrator of{' '}
                        {org.name || 'this organization'}?
                      </Text>
                      <TouchableOpacity
                        style={[
                          styles.button,
                          styles.inCard,
                          transferring && styles.buttonDisabled,
                        ]}
                        onPress={handleTransfer}
                        disabled={transferring}
                        activeOpacity={0.85}
                        accessibilityRole="button"
                        accessibilityLabel={`Make ${transferTo.name} administrator`}
                      >
                        <Text style={styles.buttonText}>
                          {transferring ? 'Transferring…' : `Make ${transferTo.name} administrator`}
                        </Text>
                      </TouchableOpacity>
                      <TouchableOpacity
                        onPress={() => setTransferTo(null)}
                        disabled={transferring}
                        accessibilityRole="button"
                        accessibilityLabel="Cancel"
                      >
                        <Text style={styles.cancelLink}>Cancel</Text>
                      </TouchableOpacity>
                    </>
                  ) : (
                    members.map((m, i) => (
                      <TouchableOpacity
                        key={m.uid}
                        style={[styles.memberRow, i < members.length - 1 && styles.memberRowBorder]}
                        onPress={() => setTransferTo(m)}
                        accessibilityRole="button"
                        accessibilityLabel={`${m.name}, ${m.role || 'no role'}`}
                      >
                        <Text style={styles.memberName}>{m.name}</Text>
                        <Text style={styles.memberRole}>{m.role || '—'}</Text>
                      </TouchableOpacity>
                    ))
                  )}
                </View>

                <Text style={[styles.label, styles.dangerLabel]}>Danger zone</Text>
                <View style={styles.dangerCard}>
                  {!showDelete ? (
                    <TouchableOpacity
                      onPress={() => setShowDelete(true)}
                      accessibilityRole="button"
                      accessibilityLabel="Delete organization"
                    >
                      <Text style={styles.dangerLink}>Delete organization</Text>
                    </TouchableOpacity>
                  ) : (
                    <>
                      <Text style={styles.dangerText}>
                        This permanently deletes {org.name || 'this organization'}, every resident
                        in it (including their life stories) and its music library. Members keep
                        their accounts but will need to join or create a new organization. This
                        can't be undone.
                      </Text>
                      {deleteError ? (
                        <Text style={[styles.errorBanner, styles.inCard]} accessibilityRole="alert">
                          {deleteError}
                        </Text>
                      ) : null}
                      <Text style={styles.label}>Type the organization's name to confirm</Text>
                      <TextInput
                        style={[styles.input, styles.inCard]}
                        value={confirmName}
                        onChangeText={setConfirmName}
                        placeholder={org.name ?? ''}
                        placeholderTextColor={colors.textMuted}
                        autoCapitalize="none"
                        accessibilityLabel="Type the organization's name to confirm"
                      />
                      {/* Compared against the saved name (org.name), not
                          the edit field, so unsaved edits can't change what
                          has to be typed. */}
                      <TouchableOpacity
                        style={[
                          styles.button,
                          styles.inCard,
                          styles.buttonDestructive,
                          (confirmName.trim() !== (org.name ?? '').trim() || deleting) &&
                            styles.buttonDisabled,
                        ]}
                        onPress={handleDelete}
                        disabled={confirmName.trim() !== (org.name ?? '').trim() || deleting}
                        activeOpacity={0.85}
                        accessibilityRole="button"
                        accessibilityLabel={
                          deleting ? 'Deleting organization…' : 'Permanently delete organization'
                        }
                      >
                        <Text style={styles.buttonText}>
                          {deleting ? 'Deleting…' : 'Permanently delete organization'}
                        </Text>
                      </TouchableOpacity>
                      <TouchableOpacity
                        onPress={() => {
                          setShowDelete(false);
                          setConfirmName('');
                          setDeleteError('');
                        }}
                        disabled={deleting}
                        accessibilityRole="button"
                        accessibilityLabel="Cancel"
                      >
                        <Text style={styles.cancelLink}>Cancel</Text>
                      </TouchableOpacity>
                    </>
                  )}
                </View>
              </>
            ) : null}
          </>
        )}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, backgroundColor: colors.background },
  centered: { alignItems: 'center', justifyContent: 'center' },
  content: { padding: 24, paddingTop: 24, paddingBottom: 48 },
  heading: {
    fontFamily: fonts.serifBold,
    fontSize: 26,
    color: colors.textPrimary,
    marginBottom: 24,
  },
  body: {
    fontFamily: fonts.sansRegular,
    fontSize: 18,
    color: colors.textMuted,
    lineHeight: 26,
    marginBottom: 24,
  },
  errorBanner: {
    fontFamily: fonts.sansRegular,
    backgroundColor: colors.destructiveBackground,
    borderColor: colors.destructive,
    borderWidth: 1,
    borderRadius: radii.sm,
    color: colors.destructive,
    fontSize: 16,
    padding: 16,
    marginBottom: 24,
    lineHeight: 22,
  },
  successBanner: {
    fontFamily: fonts.sansRegular,
    backgroundColor: colors.mistBackground,
    borderColor: colors.primary,
    borderWidth: 1,
    borderRadius: radii.sm,
    color: colors.primary,
    fontSize: 16,
    padding: 16,
    marginBottom: 24,
    lineHeight: 22,
  },
  label: {
    fontFamily: fonts.sansBold,
    fontSize: 13,
    color: colors.primary,
    textTransform: 'uppercase',
    letterSpacing: 0.8,
    marginBottom: 8,
  },
  currentValue: {
    fontFamily: fonts.sansRegular,
    backgroundColor: colors.mistBackground,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radii.sm,
    paddingHorizontal: 16,
    paddingVertical: 16,
    fontSize: 16,
    color: colors.textMuted,
    marginBottom: 24,
    minHeight: 56,
  },
  input: {
    fontFamily: fonts.sansRegular,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    borderRadius: radii.sm,
    paddingHorizontal: 16,
    paddingVertical: 16,
    fontSize: 16,
    color: colors.textPrimary,
    marginBottom: 24,
    minHeight: 56,
  },
  inputReadOnly: { backgroundColor: colors.mistBackground, color: colors.textMuted },
  button: {
    backgroundColor: colors.primary,
    borderRadius: radii.sm,
    paddingVertical: 16,
    alignItems: 'center',
    minHeight: 56,
    justifyContent: 'center',
    marginTop: 8,
    marginBottom: 24,
  },
  buttonDestructive: { backgroundColor: colors.destructive },
  buttonDisabled: { opacity: 0.5 },
  buttonText: {
    fontFamily: fonts.sansBold,
    color: colors.white,
    fontSize: 17,
  },
  sectionGap: { marginTop: 16 },
  switchRow: { flexDirection: 'row', alignItems: 'center', gap: 16 },
  switchText: { flex: 1, gap: 4 },
  switchHelp: {
    fontFamily: fonts.sansRegular,
    fontSize: 15,
    color: colors.textMuted,
    lineHeight: 21,
  },
  codeActions: { marginTop: -8, marginBottom: 24, gap: 8 },
  codeNote: {
    fontFamily: fonts.sansRegular,
    fontSize: 15,
    color: colors.textMuted,
    lineHeight: 21,
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 8,
  },
  sectionHeaderLabel: { marginBottom: 0 },
  // 44pt min target around a small icon + label.
  editButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    minHeight: 44,
    paddingHorizontal: 8,
  },
  editButtonText: { fontFamily: fonts.sansBold, fontSize: 15, color: colors.primary },
  sectionCard: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radii.sm,
    backgroundColor: colors.surface,
    padding: 16,
    marginBottom: 8,
  },
  sectionLink: { fontFamily: fonts.sansBold, fontSize: 16, color: colors.primary },
  // 48pt min rows — easy targets for older staff on a shared iPad.
  memberRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    minHeight: 48,
    paddingVertical: 8,
  },
  memberRowBorder: { borderBottomWidth: 1, borderBottomColor: colors.border },
  memberName: {
    fontFamily: fonts.sansBold,
    fontSize: 16,
    color: colors.textPrimary,
    flexShrink: 1,
  },
  memberRole: {
    fontFamily: fonts.sansRegular,
    fontSize: 15,
    color: colors.textMuted,
    marginLeft: 8,
  },
  dangerLabel: { color: colors.destructive, marginTop: 16 },
  dangerCard: {
    borderWidth: 1,
    borderColor: colors.destructive,
    borderRadius: radii.sm,
    padding: 16,
  },
  dangerLink: { fontFamily: fonts.sansBold, fontSize: 16, color: colors.destructive },
  dangerText: {
    fontFamily: fonts.sansRegular,
    fontSize: 16,
    color: colors.textPrimary,
    lineHeight: 23,
    marginBottom: 16,
  },
  cancelLink: {
    fontFamily: fonts.sansBold,
    fontSize: 16,
    color: colors.primary,
    textAlign: 'center',
  },
  // Corner radius for rounded controls sitting inside a card, so their
  // corners stay concentric with the card's (see nestedRadius in theme.js).
  inCard: { borderRadius: nestedRadius(radii.sm, 17) },
});
