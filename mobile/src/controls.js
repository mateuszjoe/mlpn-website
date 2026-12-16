import React from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';

export const colors = {
  navy: '#102B3A', deep: '#123843', gold: '#EDC66F', paper: '#FFFFFF',
  base: '#F1F4F3', ink: '#172E3D', muted: '#4E6571', line: '#D5DFE1',
  teal: '#175D5D', pale: '#E8F2EF', error: '#8D332B',
};

export function Action({ label, onPress, secondary = false, disabled = false, busy = false }) {
  return (
    <Pressable accessibilityRole="button" accessibilityState={{ disabled: disabled || busy, busy }}
      disabled={disabled || busy} onPress={onPress}
      style={({ pressed }) => [styles.action, secondary && styles.secondary, (disabled || busy) && styles.disabled, pressed && styles.pressed]}>
      {busy && <ActivityIndicator size="small" color={secondary ? colors.ink : colors.paper} />}
      <Text style={[styles.label, secondary && styles.secondaryText]}>{label}</Text>
    </Pressable>
  );
}

export function ErrorText({ children }) {
  return children ? <Text accessibilityRole="alert" style={styles.error}>{children}</Text> : null;
}

export function Loading({ label }) {
  return <View style={styles.loading} accessibilityLiveRegion="polite">
    <ActivityIndicator size="small" color={colors.teal} />
    <Text style={styles.loadingText}>{label}</Text>
  </View>;
}

const styles = StyleSheet.create({
  action: { minHeight: 48, paddingVertical: 11, paddingHorizontal: 15, backgroundColor: colors.teal,
    borderRadius: 10, borderWidth: 1, borderColor: colors.teal, alignItems: 'center', justifyContent: 'center',
    flexDirection: 'row', gap: 8 },
  secondary: { backgroundColor: colors.paper, borderColor: colors.line },
  label: { color: colors.paper, fontSize: 16, fontWeight: '700', textAlign: 'center', flexShrink: 1 },
  secondaryText: { color: colors.ink }, disabled: { opacity: 0.6 }, pressed: { opacity: 0.78 },
  error: { color: colors.error, fontSize: 15, lineHeight: 21, fontWeight: '500' },
  loading: { flexDirection: 'row', alignItems: 'center', gap: 9, paddingVertical: 5 },
  loadingText: { color: colors.muted, fontSize: 15, flexShrink: 1 },
});
