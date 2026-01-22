import { Stack, router } from 'expo-router';
import React, { useCallback, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, StyleSheet, Text, View } from 'react-native';

import { supabase } from '../../lib/supabase';

function HeaderSignOutButton() {
  const [busy, setBusy] = useState(false);

  const signOut = useCallback(async () => {
    if (busy) return;
    setBusy(true);
    try {
      // 1) Normal sign out
      const { error } = await supabase.auth.signOut();
      if (error) {
        // try one more time
        await supabase.auth.signOut();
      }

      // 2) Hard reset local session (best-effort)
      try {
        // @ts-ignore - setSession may not be present depending on supabase-js version
        await supabase.auth.setSession({ access_token: '', refresh_token: '' });
      } catch {}

      // 3) Force route back to login
      router.replace('/login');
    } catch (e: any) {
      Alert.alert('Sign out failed', e?.message ?? 'Unable to sign out. Please try again.');
    } finally {
      setBusy(false);
    }
  }, [busy]);

  return (
    <Pressable onPress={signOut} style={({ pressed }) => [styles.btn, pressed && styles.btnPressed]}>
      {busy ? (
        <View style={styles.row}>
          <ActivityIndicator size="small" color="#fff" />
          <Text style={styles.btnText}>Signing out…</Text>
        </View>
      ) : (
        <Text style={styles.btnText}>Sign out</Text>
      )}
    </Pressable>
  );
}

export default function CarrierLayout() {
  return (
    <Stack
      screenOptions={{
        headerShown: true,

        // ✅ Keep header NOT transparent so screens never render under the notch/status bar
        headerShadowVisible: false,
        headerStyle: { backgroundColor: '#fff' },
        contentStyle: { backgroundColor: '#f5f5f7' },

        // ✅ Global sign out for ALL carrier screens
        headerRight: () => <HeaderSignOutButton />,

        // ✅ Role-aware title (base)
        headerTitle: 'Carrier',
      }}
    >
      {/* Optional: give nicer titles on specific screens without changing screen logic */}
      <Stack.Screen name="home" options={{ headerTitle: 'My Loads' }} />
      <Stack.Screen name="index" options={{ headerTitle: 'Carrier' }} />
      <Stack.Screen name="loads/[id]" options={{ headerTitle: 'Load' }} />
    </Stack>
  );
}

const styles = StyleSheet.create({
  btn: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 999,
    backgroundColor: '#111827',
  },
  btnPressed: { opacity: 0.9 },
  btnText: { color: '#fff', fontWeight: '900', fontSize: 12 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
});
