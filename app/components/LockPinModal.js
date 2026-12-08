import { Ionicons } from '@expo/vector-icons';
import { doc, getDoc } from 'firebase/firestore';
import { useEffect, useState } from 'react';
import { Modal, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { auth, db } from '../firebaseConfig';
import usePinInput from '../hooks/usePinInput';
import { colors, fonts, radii, nestedRadius } from '../theme';
import { checkPin as checkPinOnServer, isValidPin, profileHasPin } from '../utils/pin';
import { withTimeout } from '../utils/withTimeout';
import LoadError from './LoadError';
import NumberPad from './NumberPad';
import PinDots from './PinDots';

// The PIN check behind the Resident Mode lock feature (see
// contexts/ResidentLockContext.js) — same numpad/card look and the same
// server-side check (verifyPin, via utils/pin.js) as PINEntryScreen, but a plain component
// modal instead of a navigated screen, since locking/unlocking/"let me
// through" checks all need to happen in place on whatever activity screen
// triggered them rather than navigating anywhere.
// How long to wait for the PIN before offering Try again, so a bad
// connection can't leave the lock modal waiting indefinitely.
const PIN_LOAD_TIMEOUT_MS = 10000;

export default function LockPinModal({ visible, onSuccess, onCancel }) {
  // undefined while loading, then whether this account has a PIN at all
  // (the PIN itself never comes to the device).
  const [hasPin, setHasPin] = useState(undefined);
  const [loadError, setLoadError] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const [error, setError] = useState('');
  const [checking, setChecking] = useState(false);

  // Taps are ignored until the saved PIN has loaded — otherwise a correct
  // PIN typed quickly would be judged against nothing and called incorrect.
  const { digits, handleDigit, handleBackspace, clear } = usePinInput({
    onComplete: checkPin,
    disabled: checking || hasPin === undefined,
  });

  // Reset on every open (not just first mount) so a previous attempt's
  // error/digits don't linger into the next time this is triggered.
  useEffect(() => {
    if (!visible) return undefined;
    clear();
    setError('');
    setChecking(false);
    let cancelled = false;
    async function load() {
      const uid = auth.currentUser?.uid;
      setLoadError(false);
      setHasPin(undefined);
      // A failed read must not leave hasPin false — then even the right
      // PIN would be rejected as "Incorrect PIN" and the caregiver could be
      // stuck in locked Resident Mode. Show LoadError with Try again instead.
      try {
        const snap = uid
          ? await withTimeout(getDoc(doc(db, 'users', uid)), PIN_LOAD_TIMEOUT_MS)
          : null;
        if (!cancelled) setHasPin(profileHasPin(snap?.data()));
      } catch (e) {
        console.error('[LockPinModal] failed to load PIN:', e.code, e.message, e);
        if (!cancelled) setLoadError(true);
      }
    }
    load();
    return () => {
      cancelled = true;
    };
  }, [visible, reloadKey, clear]);

  // Called by usePinInput once all four digits are in. The guess is
  // checked by the server, which also counts wrong ones.
  async function checkPin(pin) {
    if (!isValidPin(pin) || !hasPin) {
      setError('Incorrect PIN');
      clear();
      return;
    }

    setChecking(true);
    let verdict = null;
    try {
      verdict = await checkPinOnServer(pin);
    } catch (e) {
      // Offline or a server error: not a wrong PIN. Let them try again
      // rather than leaving the pad disabled.
      console.error('[LockPinModal] could not check PIN:', e?.code, e?.message);
    }
    setChecking(false);
    if (verdict === 'ok') {
      onSuccess();
      return;
    }
    clear();
    setError(
      verdict === 'locked'
        ? 'Too many attempts. Please wait 15 minutes, or use Forgot PIN.'
        : verdict === 'wrong'
          ? 'Incorrect PIN'
          : "Couldn't check the PIN. Please try again."
    );
  }

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onCancel}>
      <View style={styles.container}>
        <View style={styles.backdrop} />
        <View style={styles.centerWrap}>
          <View style={styles.card}>
            <TouchableOpacity
              style={styles.closeButton}
              onPress={onCancel}
              activeOpacity={0.7}
              accessibilityRole="button"
              accessibilityLabel="Close"
              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
            >
              <Ionicons name="close" size={22} color={colors.textPrimary} />
            </TouchableOpacity>

            <Text style={styles.eyebrow}>PIN REQUIRED</Text>
            <Text style={styles.heading} accessibilityRole="header">
              Enter your PIN
            </Text>

            {error ? (
              <Text style={styles.errorBanner} accessibilityRole="alert">
                {error}
              </Text>
            ) : null}

            <PinDots value={digits} />
            {loadError ? (
              <LoadError onRetry={() => setReloadKey((k) => k + 1)} />
            ) : (
              <NumberPad
                onDigit={handleDigit}
                onBackspace={handleBackspace}
                disabled={checking || hasPin === undefined}
              />
            )}
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  backdrop: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: colors.primary,
    opacity: 0.55,
  },
  centerWrap: {
    ...StyleSheet.absoluteFillObject,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
  },
  card: {
    width: '85%',
    maxWidth: 400,
    backgroundColor: colors.surface,
    borderRadius: radii.lg,
    padding: 24,
    paddingTop: 32,
    alignItems: 'center',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.25,
    shadowRadius: 20,
    elevation: 10,
  },
  closeButton: {
    position: 'absolute',
    top: 16,
    right: 16,
    zIndex: 1,
    width: 36,
    height: 36,
    borderRadius: radii.circular,
    alignItems: 'center',
    justifyContent: 'center',
  },
  eyebrow: {
    fontFamily: fonts.sansBold,
    fontSize: 13,
    letterSpacing: 1,
    color: colors.textMuted,
    marginBottom: 8,
  },
  heading: {
    fontFamily: fonts.serifBold,
    fontSize: 26,
    color: colors.textPrimary,
    marginBottom: 24,
    textAlign: 'center',
  },
  errorBanner: {
    fontFamily: fonts.sansRegular,
    backgroundColor: colors.destructiveBackground,
    borderColor: colors.destructive,
    borderWidth: 1,
    borderRadius: nestedRadius(radii.lg, 24),
    color: colors.destructive,
    fontSize: 16,
    padding: 16,
    marginBottom: 16,
    lineHeight: 22,
    width: '100%',
    textAlign: 'center',
  },
});
