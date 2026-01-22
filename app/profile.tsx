import { router } from 'expo-router';
import React, { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, StyleSheet, Text, View } from 'react-native';

// Adjust this import if your supabase client lives elsewhere.
import { supabase } from '../lib/supabase';

export default function ProfileScreen() {
  const [signingOut, setSigningOut] = useState(false);
  const [email, setEmail] = useState<string | null>(null);

  useEffect(() => {
    // Show who is logged in (handy for debugging role switching)
    supabase.auth.getUser().then(({ data }) => {
      setEmail(data.user?.email ?? null);
    });
  }, []);

  const hardRedirectToLogin = useCallback(() => {
    // Use replace to avoid back button returning to protected screens
    router.replace('/login');
  }, []);

  const handleSignOut = useCallback(async () => {
    if (signingOut) return;

    setSigningOut(true);
    try {
      console.log('[Auth] signOut: start');

      // 1) Try the standard sign out
      const { error } = await supabase.auth.signOut();
      if (error) {
        // Some users hit intermittent "session not found" or network errors here.
        // We treat it as non-fatal and continue to force-clear local state.
        console.warn('[Auth] signOut error (non-fatal):', error.message);
      }

      // 2) Force-clear any cached session locally
      // This prevents "can’t logout" loops where the client keeps a stale session.
      try {
        // setSession requires tokens; clearing with empty tokens is a safe local reset in practice.
        await supabase.auth.setSession({ access_token: '', refresh_token: '' } as any);
      } catch (e: any) {
        console.warn('[Auth] setSession clear skipped:', e?.message || e);
      }

      // 3) Double-check user is gone; if not, redirect anyway (route guards should re-check session)
      const { data: userAfter } = await supabase.auth.getUser();
      if (userAfter?.user) {
        console.warn('[Auth] user still present after signOut; forcing redirect anyway.');
      }

      console.log('[Auth] signOut: done');
      hardRedirectToLogin();
    } catch (e: any) {
      console.error('[Auth] signOut failed:', e?.message || e);
      Alert.alert('Sign out failed', e?.message || 'Please try again.');
    } finally {
      setSigningOut(false);
    }
  }, [hardRedirectToLogin, signingOut]);

  return (
    <View style={styles.container}>
      <Text style={styles.title}>Profile</Text>
      <Text style={styles.sub}>{email ? `Signed in as ${email}` : 'Signed in'}</Text>

      <View style={{ height: 18 }} />

      <Pressable
        onPress={handleSignOut}
        disabled={signingOut}
        style={({ pressed }) => [
          styles.button,
          signingOut && styles.buttonDisabled,
          pressed && !signingOut ? styles.buttonPressed : null,
        ]}
      >
        {signingOut ? (
          <View style={styles.row}>
            <ActivityIndicator />
            <Text style={[styles.buttonText, { marginLeft: 10 }]}>Signing out…</Text>
          </View>
        ) : (
          <Text style={styles.buttonText}>Sign out</Text>
        )}
      </Pressable>

      <Text style={styles.help}>
        If you still get stuck, restart the app after signing out. The session should now be cleared.
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, padding: 20, justifyContent: 'center', backgroundColor: '#fff' },
  title: { fontSize: 28, fontWeight: '900', color: '#111827', textAlign: 'center' },
  sub: { marginTop: 8, fontSize: 13, color: '#6b7280', textAlign: 'center' },

  button: {
    backgroundColor: '#111827',
    paddingVertical: 14,
    paddingHorizontal: 16,
    borderRadius: 14,
    alignItems: 'center',
  },
  buttonPressed: { opacity: 0.92, transform: [{ scale: 0.99 }] },
  buttonDisabled: { opacity: 0.7 },

  buttonText: { color: '#fff', fontSize: 16, fontWeight: '900' },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center' },

  help: {
    marginTop: 14,
    fontSize: 12,
    color: '#6b7280',
    textAlign: 'center',
    lineHeight: 18,
  },
});
