import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect } from '@react-navigation/native';
import { collection, doc, getDoc, getDocs, query, where } from 'firebase/firestore';
import { useCallback, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  SafeAreaView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import BackButton from '../components/BackButton';
import ResidentAvatar from '../components/ResidentAvatar';
import { auth, db } from '../firebaseConfig';
import { colors, fonts, radii, nestedRadius } from '../theme';
import { residentHasLifeStory } from '../utils/residentLifeStory';
import { setResidentArchived, splitArchived } from '../utils/residentManagement';
import { withTimeout } from '../utils/withTimeout';

const LOAD_TIMEOUT_MS = 10000;

// Caregiver Mode's "My Residents" — reached from CaregiverModeScreen.
// Shows every resident in the caregiver's organization (facilityId match),
// not just the ones on their own Resident Mode list, so staff can keep any
// resident's name and life story up to date. Tapping a resident opens
// ResidentProfileScreen (their profile, with Edit life story / Safety
// notes, and their engagement time per activity).
//
// Saving works for any resident in the org because firestore.rules lets a
// Caregiver/Administrator in the same facility update `name` and
// `lifeStory` (only those fields) even when they aren't assigned.
//
// A caregiver with no organization (skipped that onboarding step) falls
// back to the residents they're assigned to, since there's no facility to
// list.
//
// Volunteer Mode's "My Residents" (VolunteerResidentsScreen) renders this
// same screen with viewOnly: volunteers may list their facility's residents
// too (seesWholeFacility in firestore.rules), and only the wording changes —
// what they can't edit is decided on ResidentProfileScreen and by the rules.
//
// Archived residents (archived: true — see utils/residentManagement.js) are
// kept out of the main list and shown underneath in an "Archived" section
// with a Restore button, so archiving is never a dead end. Volunteers
// (viewOnly) don't see that section at all: they can't restore anyone, and
// an archived resident isn't someone they'd be visiting.
export default function CaregiverResidentsScreen({ navigation, viewOnly = false }) {
  const [residents, setResidents] = useState([]);
  const [archivedResidents, setArchivedResidents] = useState([]);
  // id of the resident being restored, so only its button shows progress.
  const [restoringId, setRestoringId] = useState(null);
  const [orgName, setOrgName] = useState('');
  const [hasOrg, setHasOrg] = useState(true);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const loadResidents = useCallback(async () => {
    const uid = auth.currentUser?.uid;
    if (!uid) return;
    setError('');
    try {
      const userSnap = await getDoc(doc(db, 'users', uid));
      const orgId = userSnap.data()?.orgId;
      setHasOrg(!!orgId);
      if (orgId) {
        const orgSnap = await getDoc(doc(db, 'organizations', orgId));
        setOrgName(orgSnap.data()?.name ?? '');
      }
      // Two different query shapes because each has to match its own
      // `allow list` rule on its own (see the residents rules).
      const q = orgId
        ? query(collection(db, 'residents'), where('facilityId', '==', orgId))
        : query(collection(db, 'residents'), where('assignedCaregivers', 'array-contains', uid));
      const snapshot = await withTimeout(
        getDocs(q),
        LOAD_TIMEOUT_MS,
        'Loading residents is taking longer than expected. Please check your connection and try again.'
      );
      const list = snapshot.docs
        .map((d) => ({ id: d.id, ...d.data() }))
        .sort((a, b) => (a.name ?? '').localeCompare(b.name ?? ''));
      const { active, archived } = splitArchived(list);
      setResidents(active);
      setArchivedResidents(archived);
    } catch (e) {
      console.error('[CaregiverResidents] failed to load residents:', e.code, e.message, e);
      setError(e.code ? 'Could not load residents. Please try again.' : e.message);
    } finally {
      setLoading(false);
    }
  }, []);

  // Reload on focus so a name edited in BuildProfile shows up straight away
  // when coming back — same pattern as ResidentModeScreen.
  useFocusEffect(
    useCallback(() => {
      loadResidents();
    }, [loadResidents])
  );

  // Restore puts the resident straight back in the main list (and in
  // Resident Mode); the reload moves them between the two sections.
  async function handleRestore(resident) {
    setRestoringId(resident.id);
    setError('');
    try {
      await setResidentArchived(resident.id, false);
      await loadResidents();
    } catch (e) {
      console.error('[CaregiverResidents] failed to restore resident:', e.code, e.message, e);
      setError('Could not restore this resident. Please try again.');
    } finally {
      setRestoringId(null);
    }
  }

  const showArchived = !viewOnly && archivedResidents.length > 0;

  return (
    <SafeAreaView style={styles.flex}>
      <View style={styles.content}>
        <View style={styles.headerRow}>
          <BackButton navigation={navigation} />
          <TouchableOpacity
            onPress={() => navigation.navigate('Settings')}
            accessibilityRole="button"
            accessibilityLabel="Settings"
            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
          >
            <Ionicons name="settings-outline" size={24} color={colors.textMuted} />
          </TouchableOpacity>
        </View>
        <Text style={styles.heading} accessibilityRole="header">
          My Residents
        </Text>
        <Text style={styles.body}>
          {hasOrg
            ? `Everyone at ${orgName || 'your organization'}. Tap a resident to see their profile and activity.`
            : 'Residents on your list. Tap a resident to see their profile and activity.'}
        </Text>

        {error ? (
          <Text style={styles.errorBanner} accessibilityRole="alert">
            {error}
          </Text>
        ) : null}

        {loading ? (
          <ActivityIndicator size="large" color={colors.primary} style={styles.loading} />
        ) : residents.length === 0 && !showArchived && !error ? (
          <Text style={styles.emptyText}>
            {viewOnly
              ? 'No residents yet. Once your organization adds residents, they’ll appear here.'
              : 'No residents yet. Add one from Resident Mode and they’ll appear here.'}
          </Text>
        ) : (
          <FlatList
            data={residents}
            keyExtractor={(item) => item.id}
            contentContainerStyle={styles.list}
            ListFooterComponent={
              showArchived ? (
                <View style={styles.archivedSection}>
                  <Text style={styles.archivedHeading}>Archived</Text>
                  <Text style={styles.archivedBody}>
                    Hidden from Resident Mode. Nothing has been deleted.
                  </Text>
                  {archivedResidents.map((item) => (
                    <View key={item.id} style={styles.row}>
                      <TouchableOpacity
                        style={styles.archivedRowMain}
                        onPress={() =>
                          navigation.navigate('ResidentProfile', { residentId: item.id, viewOnly })
                        }
                        activeOpacity={0.8}
                        accessibilityRole="button"
                        accessibilityLabel={`${item.name || 'Unnamed resident'}, archived. Open profile`}
                      >
                        <ResidentAvatar
                          name={item.name}
                          photoPath={item.photoPath}
                          photoUpdatedAt={item.photoUpdatedAt}
                          size={44}
                        />
                        <Text style={[styles.rowName, styles.rowText]} numberOfLines={1}>
                          {item.name || 'Unnamed resident'}
                        </Text>
                      </TouchableOpacity>
                      <TouchableOpacity
                        style={styles.restoreButton}
                        onPress={() => handleRestore(item)}
                        disabled={restoringId !== null}
                        activeOpacity={0.85}
                        accessibilityRole="button"
                        accessibilityLabel={`Restore ${item.name || 'resident'}`}
                      >
                        <Text style={styles.restoreButtonText}>
                          {restoringId === item.id ? 'Restoring…' : 'Restore'}
                        </Text>
                      </TouchableOpacity>
                    </View>
                  ))}
                </View>
              ) : null
            }
            renderItem={({ item }) => {
              const profileStarted = residentHasLifeStory(item);
              return (
                <TouchableOpacity
                  style={styles.row}
                  onPress={() =>
                    navigation.navigate('ResidentProfile', { residentId: item.id, viewOnly })
                  }
                  activeOpacity={0.8}
                  accessibilityRole="button"
                  accessibilityLabel={`${item.name}, ${profileStarted ? 'profile started' : 'profile not started'}. Open profile`}
                >
                  <ResidentAvatar
                    name={item.name}
                    photoPath={item.photoPath}
                    photoUpdatedAt={item.photoUpdatedAt}
                    size={44}
                  />
                  <View style={styles.rowText}>
                    <Text style={styles.rowName} numberOfLines={1}>
                      {item.name || 'Unnamed resident'}
                    </Text>
                    {/* Flags residents whose questionnaire is still empty,
                        so staff can see at a glance who needs one. */}
                    <Text style={[styles.rowStatus, !profileStarted && styles.rowStatusTodo]}>
                      {profileStarted ? 'Life story started' : 'Life story not started'}
                    </Text>
                  </View>
                  {/* Safety notes (topics to avoid) — its own button, since
                      tapping the row opens the life-story form. */}
                  <TouchableOpacity
                    style={styles.safetyButton}
                    onPress={() =>
                      navigation.navigate('ResidentSafety', { residentId: item.id, viewOnly })
                    }
                    activeOpacity={0.7}
                    accessibilityRole="button"
                    accessibilityLabel={`Safety notes for ${item.name || 'resident'}`}
                    hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                  >
                    <Ionicons name="shield-checkmark-outline" size={22} color={colors.primary} />
                  </TouchableOpacity>
                  <Ionicons name="chevron-forward" size={22} color={colors.primary} />
                </TouchableOpacity>
              );
            }}
          />
        )}
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safetyButton: { paddingHorizontal: 10, marginRight: 4 },
  flex: { flex: 1, backgroundColor: colors.background },
  content: { flex: 1, padding: 28, paddingTop: 24 },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  heading: {
    fontFamily: fonts.serifBold,
    fontSize: 26,
    color: colors.textPrimary,
    marginBottom: 8,
  },
  body: {
    fontFamily: fonts.sansRegular,
    fontSize: 16,
    color: colors.textMuted,
    marginBottom: 20,
    lineHeight: 22,
  },
  errorBanner: {
    fontFamily: fonts.sansRegular,
    backgroundColor: colors.destructiveBackground,
    borderColor: colors.destructive,
    borderWidth: 1,
    borderRadius: radii.sm,
    color: colors.destructive,
    fontSize: 15,
    padding: 14,
    marginBottom: 20,
    lineHeight: 21,
  },
  loading: { marginTop: 40 },
  emptyText: {
    fontFamily: fonts.sansRegular,
    fontSize: 16,
    color: colors.textMuted,
    lineHeight: 22,
    marginTop: 20,
  },
  list: { paddingBottom: 24 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    backgroundColor: colors.surface,
    borderRadius: radii.sm,
    borderWidth: 1,
    borderColor: colors.border,
    padding: 14,
    marginBottom: 12,
    minHeight: 64,
  },
  avatar: {
    width: 44,
    height: 44,
    borderRadius: radii.circular,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarText: {
    fontFamily: fonts.sansBold,
    fontSize: 15,
    color: colors.white,
  },
  rowText: { flex: 1 },
  rowName: {
    fontFamily: fonts.sansBold,
    fontSize: 17,
    color: colors.textPrimary,
  },
  rowStatus: {
    fontFamily: fonts.sansRegular,
    fontSize: 14,
    color: colors.textMuted,
    marginTop: 2,
  },
  // Error red, so residents still missing a life story stand out in the list.
  rowStatusTodo: { color: colors.destructive },
  archivedSection: { marginTop: 20 },
  archivedHeading: {
    fontFamily: fonts.sansBold,
    fontSize: 13,
    color: colors.primary,
    textTransform: 'uppercase',
    letterSpacing: 0.8,
    marginBottom: 4,
  },
  archivedBody: {
    fontFamily: fonts.sansRegular,
    fontSize: 15,
    color: colors.textMuted,
    marginBottom: 12,
    lineHeight: 21,
  },
  archivedRowMain: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 14 },
  // 48pt target, like the other secondary actions.
  restoreButton: {
    minHeight: 48,
    justifyContent: 'center',
    paddingHorizontal: 16,
    borderRadius: nestedRadius(radii.sm, 17),
    borderWidth: 1,
    borderColor: colors.primary,
  },
  restoreButtonText: { fontFamily: fonts.sansBold, fontSize: 16, color: colors.primary },
});
