import { Ionicons } from '@expo/vector-icons';
import { useState } from 'react';
import { StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { colors, fonts, radii } from '../theme';

// A password TextInput with a show/hide eye icon and an optional inline
// error message below it. Used on both SignInScreen and SignUpScreen.
export default function PasswordField({
  value,
  onChangeText,
  placeholder,
  autoComplete,
  accessibilityLabel,
  error,
  // Optional: lets a form submit when the user presses Enter/Return in the
  // field (e.g. SignInScreen signs in without needing to tap the button).
  onSubmitEditing,
  returnKeyType,
}) {
  const [visible, setVisible] = useState(false);

  return (
    <View>
      <View style={[styles.wrapper, error && styles.wrapperError]}>
        <TextInput
          style={styles.input}
          placeholder={placeholder}
          placeholderTextColor={colors.textMuted}
          secureTextEntry={!visible}
          autoCapitalize="none"
          autoComplete={autoComplete}
          value={value}
          onChangeText={onChangeText}
          accessibilityLabel={accessibilityLabel}
          onSubmitEditing={onSubmitEditing}
          returnKeyType={returnKeyType}
        />
        <TouchableOpacity
          onPress={() => setVisible((v) => !v)}
          style={styles.eyeButton}
          activeOpacity={0.7}
          accessibilityRole="button"
          accessibilityLabel={visible ? 'Hide password' : 'Show password'}
          hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
        >
          <Ionicons name={visible ? 'eye-off' : 'eye'} size={21} color={colors.textMuted} />
        </TouchableOpacity>
      </View>
      {error ? (
        <Text style={styles.errorText} accessibilityRole="alert">
          {error}
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrapper: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    borderRadius: radii.sm,
    marginBottom: 24,
    minHeight: 56,
  },
  wrapperError: {
    borderColor: colors.destructive,
    marginBottom: 4,
  },
  input: {
    flex: 1,
    fontFamily: fonts.sansRegular,
    paddingHorizontal: 16,
    paddingVertical: 16,
    fontSize: 16,
    color: colors.textPrimary,
  },
  eyeButton: {
    paddingHorizontal: 16,
  },
  errorText: {
    fontFamily: fonts.sansRegular,
    color: colors.destructive,
    fontSize: 13,
    marginBottom: 16,
    marginLeft: 0,
  },
});
