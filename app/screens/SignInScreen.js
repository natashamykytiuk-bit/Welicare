import { sendEmailVerification, signInWithEmailAndPassword, signOut } from 'firebase/auth';
import { httpsCallable } from 'firebase/functions';
import { useState } from 'react';
import {
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
} from 'react-native';
import BackButton from '../components/BackButton';
import PasswordField from '../components/PasswordField';
import { auth, functions } from '../firebaseConfig';
import { colors, fonts, radii } from '../theme';

// Maps Firebase Auth error codes to messages a user can actually act on,
// instead of showing a generic "something went wrong" for everything.
const callResolveSignInEmail = httpsCallable(functions, 'resolveSignInEmail');

function getAuthErrorMessage(code) {
  switch (code) {
    case 'auth/invalid-email':
      return 'Please enter a valid email address.';
    case 'auth/user-not-found':
    case 'auth/wrong-password':
    case 'auth/invalid-credential':
      return 'Incorrect email or password.';
    case 'auth/too-many-requests':
    case 'functions/resource-exhausted': // username look-ups are rate-limited
      return 'Too many failed attempts. Please try again later.';
    default:
      return 'Something went wrong. Please try again.';
  }
}

export default function SignInScreen({ navigation }) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [unverified, setUnverified] = useState(false);
  const [resending, setResending] = useState(false);
  const [resendSent, setResendSent] = useState(false);

  // The "Email or Username" field accepts either — an "@" means it's an
  // email already. For a username, the resolveSignInEmail Cloud Function
  // checks the username AND the password and only then returns the
  // account's email, which signInWithEmailAndPassword needs. (It used to
  // return the email for a username alone, which let anyone look up a
  // person's email address from their username.)
  // null if the username doesn't exist or the password is wrong — the
  // function doesn't say which, and the caller shows the same "incorrect
  // email or password" message either way.
  async function resolveEmail(value, passwordValue) {
    const trimmed = value.trim();
    if (trimmed.includes('@')) return trimmed;
    try {
      const result = await callResolveSignInEmail({
        username: trimmed,
        password: passwordValue,
      });
      return result.data.email ?? null;
    } catch (e) {
      if (e.code === 'functions/resource-exhausted') throw e; // rate limited — say so
      if (e.code === 'functions/not-found') return null;
      throw e;
    }
  }

  async function handleSignIn() {
    setError('');
    setUnverified(false);
    setResendSent(false);
    if (!email || !password) {
      setError('Please enter your email and password.');
      return;
    }
    setLoading(true);
    try {
      const resolvedEmail = await resolveEmail(email, password);
      if (!resolvedEmail) {
        setError(getAuthErrorMessage('auth/invalid-credential'));
        return;
      }
      const credential = await signInWithEmailAndPassword(auth, resolvedEmail, password);
      if (!credential.user.emailVerified) {
        // Option A: unverified users are blocked entirely, not just
        // nudged — sign them back out so no session survives on device.
        await signOut(auth);
        setUnverified(true);
        setError(
          'Please verify your email before signing in. Check your inbox for the verification link.'
        );
        return;
      }
      // On success, App.js's onAuthStateChanged listener picks up the
      // signed-in user automatically — no manual navigation needed here.
    } catch (e) {
      setError(getAuthErrorMessage(e.code));
    } finally {
      setLoading(false);
    }
  }

  async function handleResend() {
    setError('');
    setResendSent(false);
    setResending(true);
    try {
      // sendEmailVerification needs a live user object, and this screen
      // doesn't have one (we sign out unverified users immediately) — so
      // sign in again just long enough to resend, then sign back out.
      const resolvedEmail = await resolveEmail(email, password);
      if (!resolvedEmail) {
        setError(getAuthErrorMessage('auth/invalid-credential'));
        return;
      }
      const credential = await signInWithEmailAndPassword(auth, resolvedEmail, password);
      await sendEmailVerification(credential.user);
      await signOut(auth);
      setResendSent(true);
    } catch (e) {
      setError(getAuthErrorMessage(e.code));
    } finally {
      setResending(false);
    }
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
          Welcome back
        </Text>
        <Text style={styles.subheading}>Sign in to continue</Text>

        {error ? (
          <Text style={styles.errorBanner} accessibilityRole="alert">
            {error}
          </Text>
        ) : null}

        {resendSent ? (
          <Text style={styles.successBanner}>
            Verification email sent again. Please check your inbox.
          </Text>
        ) : null}

        {unverified ? (
          <TouchableOpacity
            style={[styles.secondaryButton, resending && styles.buttonDisabled]}
            onPress={handleResend}
            disabled={resending}
            activeOpacity={0.85}
            accessibilityRole="button"
            accessibilityLabel={resending ? 'Resending…' : 'Resend verification email'}
          >
            <Text style={styles.secondaryButtonText}>
              {resending ? 'Resending…' : 'Resend verification email'}
            </Text>
          </TouchableOpacity>
        ) : null}

        <Text style={styles.label}>Email or Username</Text>
        <TextInput
          style={styles.input}
          placeholder="Email or username"
          placeholderTextColor={colors.textMuted}
          autoCapitalize="none"
          autoComplete="username"
          value={email}
          onChangeText={setEmail}
          accessibilityLabel="Email or username"
        />

        <Text style={styles.label}>Password</Text>
        <PasswordField
          placeholder="Your password"
          autoComplete="password"
          value={password}
          onChangeText={setPassword}
          accessibilityLabel="Password"
          // Pressing Enter/Return in the password field acts like tapping
          // "Sign in"; skipped while a sign-in is already in flight so a
          // double press can't fire two requests.
          returnKeyType="go"
          onSubmitEditing={() => {
            if (!loading) handleSignIn();
          }}
        />

        <TouchableOpacity
          style={[styles.button, loading && styles.buttonDisabled]}
          onPress={handleSignIn}
          disabled={loading}
          activeOpacity={0.85}
          accessibilityRole="button"
          accessibilityLabel={loading ? 'Signing in…' : 'Sign in'}
        >
          <Text style={styles.buttonText}>{loading ? 'Signing In…' : 'Sign In'}</Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={styles.switchLink}
          onPress={() =>
            // Only prefill when it's actually an email — ForgotPasswordScreen
            // needs a real email address, and this field now also accepts a
            // username, which wouldn't be a valid prefill there.
            navigation.navigate('ForgotPassword', email.includes('@') ? { email } : undefined)
          }
          accessibilityRole="link"
        >
          <Text style={styles.switchLinkText}>Forgot password?</Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={styles.switchLink}
          onPress={() => navigation.navigate('SignUp')}
          accessibilityRole="link"
        >
          <Text style={styles.switchLinkText}>
            Don't have an account? <Text style={styles.switchLinkBold}>Create one</Text>
          </Text>
        </TouchableOpacity>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, backgroundColor: colors.background },
  content: { padding: 24, paddingTop: 24, paddingBottom: 48 },
  heading: {
    fontFamily: fonts.serifBold,
    fontSize: 30,
    color: colors.textPrimary,
    marginBottom: 4,
  },
  subheading: {
    fontFamily: fonts.sansRegular,
    fontSize: 16,
    color: colors.textMuted,
    marginBottom: 32,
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
  label: {
    fontFamily: fonts.sansBold,
    fontSize: 13,
    color: colors.primary,
    textTransform: 'uppercase',
    letterSpacing: 0.8,
    marginBottom: 8,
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
  button: {
    backgroundColor: colors.primary,
    borderRadius: radii.sm,
    paddingVertical: 16,
    alignItems: 'center',
    marginTop: 8,
    marginBottom: 24,
    minHeight: 56,
    justifyContent: 'center',
  },
  secondaryButton: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radii.sm,
    paddingVertical: 16,
    alignItems: 'center',
    marginBottom: 24,
    minHeight: 56,
    justifyContent: 'center',
  },
  secondaryButtonText: {
    fontFamily: fonts.sansBold,
    color: colors.primary,
    fontSize: 17,
    letterSpacing: 0.2,
  },
  buttonDisabled: { opacity: 0.5 },
  buttonText: {
    fontFamily: fonts.sansBold,
    color: colors.white,
    fontSize: 17,
    letterSpacing: 0.2,
  },
  switchLink: {
    alignItems: 'center',
    paddingVertical: 8,
  },
  switchLinkText: {
    fontFamily: fonts.sansRegular,
    color: colors.textMuted,
    fontSize: 15,
  },
  switchLinkBold: {
    fontFamily: fonts.sansBold,
    color: colors.primary,
  },
});
