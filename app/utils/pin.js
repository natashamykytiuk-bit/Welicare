import { httpsCallable } from 'firebase/functions';
import { functions } from '../firebaseConfig';

// The PIN that guards staff and family modes is set and checked by Cloud
// Functions (functions/pin.js), never on the device: the hash lives where
// the app can't read it, and wrong guesses are counted on the server, so
// reopening the PIN screen doesn't reset them. These are the app's two
// ways in.
const callSetPin = httpsCallable(functions, 'setPin');
const callVerifyPin = httpsCallable(functions, 'verifyPin');

// A PIN must be exactly 4 digits (functions/pinHash.js checks the same).
export function isValidPin(pin) {
  return /^\d{4}$/.test(pin);
}

// Whether this users/{uid} doc has a PIN. hasPin is set by setPin; pinHash
// is the field accounts set up before the move to the server still carry
// until their first correct entry migrates it (verifyPin).
export function profileHasPin(userData) {
  return !!(userData?.hasPin || userData?.pinHash);
}

// Saves a new PIN. Changing an existing one is refused with
// functions/failed-precondition unless the password was entered in the last
// few minutes (ForgotPinScreen does that first).
export async function savePin(pin) {
  await callSetPin({ pin });
}

// Checks a PIN guess. Resolves to 'ok', 'wrong', or 'locked' (too many wrong
// guesses for now — the server says so with resource-exhausted). Any other
// failure (offline, server error) is thrown, so a screen never mistakes "the
// check couldn't be made" for a wrong PIN.
export async function checkPin(pin) {
  try {
    const result = await callVerifyPin({ pin });
    return result?.data?.ok ? 'ok' : 'wrong';
  } catch (e) {
    if (e?.code === 'functions/resource-exhausted') return 'locked';
    throw e;
  }
}
