import { supabase } from '@/lib/supabase';
import { useLocalSearchParams, useRouter } from 'expo-router';
import React, { useMemo, useState } from 'react';
import { Alert, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

type InviteCodeRow = {
  code: string;
  role: string | null;
  carrier_id: string | null;
  shipper_id: string | null;
  expires_at: string | null;
  max_uses: number | null;
  used_count: number | null;
  disabled: boolean | null;
  created_by: string | null;
};

type ReferralCodeRow = {
  code: string;
  role: string | null;
  created_by: string | null;
  used_by?: string | null;
  used_at?: string | null;
};

function normalizeCode(input: string) {
  return (input ?? '').trim().toUpperCase();
}

function isExpired(expiresAt?: string | null) {
  if (!expiresAt) return false;
  const t = Date.parse(expiresAt);
  if (Number.isNaN(t)) return false;
  return t < Date.now();
}

/**
 * Carrier Claim Screen
 *
 * Supports BOTH:
 * - invite_codes (preferred) where carrier_id exists
 * - referral_codes (fallback) where we create carrier row on claim
 */
export default function CarrierClaimScreen() {
  const router = useRouter();

  const params = useLocalSearchParams<{ code?: string }>();
  const initialCode = useMemo(() => {
    const raw = params?.code;
    const v = Array.isArray(raw) ? raw[0] : raw;
    return (v || '').toString();
  }, [params?.code]);

  const [code, setCode] = useState(initialCode);
  const [loading, setLoading] = useState(false);

  const onClaim = async () => {
    const normalized = normalizeCode(code);

    if (!normalized) {
      Alert.alert('Missing code', 'Please enter the carrier signup code.');
      return;
    }

    try {
      setLoading(true);

      const { data: sessionData, error: sessionErr } = await supabase.auth.getSession();
      if (sessionErr) throw sessionErr;

      const user = sessionData.session?.user;
      if (!user) {
        Alert.alert('Not signed in', 'Please log in again.');
        router.replace('/login');
        return;
      }

      // 1) Try invite_codes first (this table has carrier_id/shipper_id)
      const { data: inviteRow, error: inviteErr } = await supabase
        .from('invite_codes')
        .select('code, role, carrier_id, shipper_id, expires_at, max_uses, used_count, disabled, created_by')
        .eq('code', normalized)
        .maybeSingle<InviteCodeRow>();

      if (inviteErr) {
        // If invite_codes table doesn't exist or permissions block, we still try referral_codes below.
        console.warn('invite_codes lookup error:', inviteErr.message);
      }

      if (inviteRow?.code) {
        const role = (inviteRow.role ?? '').toLowerCase();

        if (role !== 'carrier') {
          Alert.alert('Invalid code', 'This code is not for a carrier account.');
          return;
        }

        if (inviteRow.disabled) {
          Alert.alert('Code disabled', 'This code has been disabled.');
          return;
        }

        if (isExpired(inviteRow.expires_at)) {
          Alert.alert('Code expired', 'This code has expired.');
          return;
        }

        const usedCount = inviteRow.used_count ?? 0;
        const maxUses = inviteRow.max_uses ?? 1;
        if (usedCount >= maxUses) {
          Alert.alert('Code used', 'This signup code has already been used.');
          return;
        }

        if (!inviteRow.carrier_id) {
          Alert.alert('Invalid code', 'This code is not linked to a carrier record.');
          return;
        }

        // Link carrier row to this auth user
        const { error: upCarrierErr } = await supabase
          .from('carriers')
          .update({ user_id: user.id })
          .eq('id', inviteRow.carrier_id);

        if (upCarrierErr) throw upCarrierErr;

        // Update profile role + carrier_id (+ broker_user_id if available)
        const profileUpdate: any = {
          role: 'carrier',
          carrier_id: inviteRow.carrier_id,
          updated_at: new Date().toISOString(),
        };
        if (inviteRow.created_by) profileUpdate.broker_user_id = inviteRow.created_by;

        await supabase.from('profiles').update(profileUpdate).eq('id', user.id);

        // Increment used_count
        await supabase
          .from('invite_codes')
          .update({ used_count: usedCount + 1 })
          .eq('code', inviteRow.code);

        Alert.alert('Success', 'Your carrier account has been linked.', [
          { text: 'Continue', onPress: () => router.replace('/(carrier)') },
        ]);
        return;
      }

      // 2) Fallback: referral_codes (your broker UI is writing codes here)
      const { data: refRow, error: refErr } = await supabase
        .from('referral_codes')
        .select('code, role, created_by, used_by, used_at')
        .eq('code', normalized)
        .maybeSingle<ReferralCodeRow>();

      if (refErr || !refRow?.code) {
        Alert.alert('Invalid code', 'That code was not found.');
        return;
      }

      const role = (refRow.role ?? '').toLowerCase();
      if (role !== 'carrier') {
        Alert.alert('Invalid code', 'This code is not for a carrier account.');
        return;
      }

      if (refRow.used_by || refRow.used_at) {
        Alert.alert('Code used', 'This signup code has already been used.');
        return;
      }

      // Create a carrier row on claim (since referral_codes doesn't have carrier_id)
      const { data: newCarrier, error: insCarrierErr } = await supabase
        .from('carriers')
        .insert({
          user_id: user.id,
          broker_id: refRow.created_by, // broker who generated the code
          name: user.email ?? 'Carrier',
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        })
        .select('id')
        .single();

      if (insCarrierErr) throw insCarrierErr;

      // Update profile role + carrier_id + broker_user_id
      const profileUpdate: any = {
        role: 'carrier',
        carrier_id: newCarrier.id,
        updated_at: new Date().toISOString(),
      };
      if (refRow.created_by) profileUpdate.broker_user_id = refRow.created_by;

      await supabase.from('profiles').update(profileUpdate).eq('id', user.id);

      // Mark referral code as used
      await supabase
        .from('referral_codes')
        .update({
          used_by: user.id,
          used_at: new Date().toISOString(),
        })
        .eq('code', refRow.code);

      Alert.alert('Success', 'Your carrier account has been linked.', [
        { text: 'Continue', onPress: () => router.replace('/(carrier)') },
      ]);
    } catch (e: any) {
      console.error('Carrier claim error:', e?.message || e);
      Alert.alert('Error', e?.message || 'Failed to claim carrier account.');
    } finally {
      setLoading(false);
    }
  };

  const onSignOut = async () => {
    await supabase.auth.signOut();
    router.replace('/login');
  };

  return (
    <SafeAreaView style={styles.safe} edges={['top']}>
      <View style={styles.container}>
        <Text style={styles.title}>Carrier Account Setup</Text>
        <Text style={styles.subtitle}>
          Enter the signup code provided by your broker to link your carrier account.
        </Text>

        <TextInput
          value={code}
          onChangeText={setCode}
          placeholder="Enter signup code"
          autoCapitalize="characters"
          style={styles.input}
        />

        <Pressable
          onPress={onClaim}
          disabled={loading}
          style={({ pressed }) => [
            styles.primaryBtn,
            pressed && styles.btnPressed,
            loading && styles.btnDisabled,
          ]}
        >
          <Text style={styles.primaryBtnText}>
            {loading ? 'Linking…' : 'Link carrier account'}
          </Text>
        </Pressable>

        <Pressable
          onPress={onSignOut}
          style={({ pressed }) => [styles.signOutBtn, pressed && styles.btnPressed]}
        >
          <Text style={styles.signOutText}>Sign out</Text>
        </Pressable>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: '#f5f5f7' },
  container: { padding: 20 },
  title: { fontSize: 22, fontWeight: '800', color: '#111827' },
  subtitle: { marginTop: 8, fontSize: 14, color: '#6e6e73' },

  input: {
    marginTop: 20,
    borderWidth: 1,
    borderColor: '#e5e5ea',
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontSize: 15,
    backgroundColor: '#fff',
    color: '#111827',
  },

  primaryBtn: {
    marginTop: 20,
    borderRadius: 12,
    paddingVertical: 14,
    backgroundColor: '#111827',
    alignItems: 'center',
  },
  primaryBtnText: { color: '#fff', fontSize: 15, fontWeight: '800' },

  signOutBtn: {
    marginTop: 22,
    alignItems: 'center',
    paddingVertical: 10,
  },
  signOutText: {
    color: '#dc2626',
    fontWeight: '700',
    fontSize: 14,
  },

  btnPressed: { opacity: 0.85 },
  btnDisabled: { opacity: 0.6 },
});
