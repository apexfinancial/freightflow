// app/(auth)/claim-code.tsx
import { router, useLocalSearchParams } from 'expo-router';
import React, { useMemo, useState } from 'react';
import {
  Alert,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
} from 'react-native';

// ✅ Adjust this import to match your project
import { supabase } from '../../lib/supabase';

type Role = 'carrier' | 'shipper';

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

export default function ClaimCodeScreen() {
  const params = useLocalSearchParams();
  const role = ((params.role as Role) || 'carrier') as Role;

  const [code, setCode] = useState('');
  const [loading, setLoading] = useState(false);

  const canSubmit = useMemo(
    () => normalizeCode(code).length >= 4 && !loading,
    [code, loading]
  );

  async function onClaim() {
    if (!canSubmit) return;

    const normalized = normalizeCode(code);

    setLoading(true);
    try {
      const { data: sessionData, error: sessionError } = await supabase.auth.getSession();
      if (sessionError) throw sessionError;

      const userId = sessionData.session?.user?.id;
      const email = sessionData.session?.user?.email ?? null;

      if (!userId) {
        Alert.alert('Not signed in', 'Please sign in again.');
        router.replace('/login');
        return;
      }

      // 1) Prefer invite_codes (has carrier_id/shipper_id)
      const { data: inviteRow, error: inviteErr } = await supabase
        .from('invite_codes')
        .select('code, role, carrier_id, shipper_id, expires_at, max_uses, used_count, disabled, created_by')
        .eq('code', normalized)
        .maybeSingle<InviteCodeRow>();

      if (inviteErr) {
        console.warn('invite_codes lookup error:', inviteErr.message);
      }

      if (inviteRow?.code) {
        const dbRole = (inviteRow.role ?? '').toLowerCase();

        if (dbRole !== role) {
          Alert.alert('Invalid code', `This code is not for a ${role} account.`);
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
          Alert.alert('Code used', 'This claim code has already been used.');
          return;
        }

        const entityId = role === 'carrier' ? inviteRow.carrier_id : inviteRow.shipper_id;
        if (!entityId) {
          Alert.alert('Invalid code', `This code is not linked to a ${role} record.`);
          return;
        }

        // Link entity row to this auth user
        const table = role === 'carrier' ? 'carriers' : 'shippers';
        const { error: linkErr } = await supabase
          .from(table)
          .update({ user_id: userId })
          .eq('id', entityId);

        if (linkErr) throw linkErr;

        // Update profile role + entity id (+ broker_user_id when available)
        const profileUpdate: any = {
          role,
          updated_at: new Date().toISOString(),
        };
        if (role === 'carrier') profileUpdate.carrier_id = entityId;
        if (role === 'shipper') profileUpdate.shipper_id = entityId;
        if (inviteRow.created_by) profileUpdate.broker_user_id = inviteRow.created_by;

        await supabase.from('profiles').update(profileUpdate).eq('id', userId);

        // Increment used_count
        await supabase
          .from('invite_codes')
          .update({ used_count: usedCount + 1 })
          .eq('code', inviteRow.code);

        router.replace(role === 'carrier' ? '/(carrier)' : '/(shipper)/loads');
        return;
      }

      // 2) Fallback: referral_codes (your broker UI appears to use this)
      const { data: refRow, error: refErr } = await supabase
        .from('referral_codes')
        .select('code, role, created_by, used_by, used_at')
        .eq('code', normalized)
        .maybeSingle<ReferralCodeRow>();

      if (refErr || !refRow?.code) {
        Alert.alert('Invalid code', 'That code was not found.');
        return;
      }

      const dbRole = (refRow.role ?? '').toLowerCase();
      if (dbRole !== role) {
        Alert.alert('Invalid code', `This code is not for a ${role} account.`);
        return;
      }

      if (refRow.used_by || refRow.used_at) {
        Alert.alert('Code used', 'This claim code has already been used.');
        return;
      }

      // referral_codes has no entity_id; create row now and link it
      const table = role === 'carrier' ? 'carriers' : 'shippers';

      const insertPayload: any =
        role === 'carrier'
          ? {
              user_id: userId,
              broker_id: refRow.created_by,
              name: email ?? 'Carrier',
              created_at: new Date().toISOString(),
              updated_at: new Date().toISOString(),
            }
          : {
              user_id: userId,
              broker_id: refRow.created_by,
              name: email ?? 'Shipper',
              created_at: new Date().toISOString(),
              updated_at: new Date().toISOString(),
            };

      const { data: entity, error: insErr } = await supabase
        .from(table)
        .insert(insertPayload)
        .select('id')
        .single();

      if (insErr) throw insErr;

      // Update profile
      const profileUpdate: any = {
        role,
        updated_at: new Date().toISOString(),
      };
      if (role === 'carrier') profileUpdate.carrier_id = entity.id;
      if (role === 'shipper') profileUpdate.shipper_id = entity.id;
      if (refRow.created_by) profileUpdate.broker_user_id = refRow.created_by;

      await supabase.from('profiles').update(profileUpdate).eq('id', userId);

      // Mark referral code used
      await supabase
        .from('referral_codes')
        .update({
          used_by: userId,
          used_at: new Date().toISOString(),
        })
        .eq('code', refRow.code);

      router.replace(role === 'carrier' ? '/(carrier)' : '/(shipper)/loads');
    } catch (e: any) {
      Alert.alert('Claim failed', e?.message ?? 'Unknown error');
    } finally {
      setLoading(false);
    }
  }

  async function onSignOutAndBack() {
    try {
      await supabase.auth.signOut();
    } catch {}
    router.replace('/login');
  }

  return (
    <KeyboardAvoidingView
      style={{ flex: 1, backgroundColor: '#0B1220' }}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <ScrollView contentContainerStyle={{ padding: 20, paddingTop: 48 }}>
        <Text style={{ color: 'white', fontSize: 26, fontWeight: '800' }}>
          Link {role === 'carrier' ? 'Carrier' : 'Shipper'} Account
        </Text>
        <Text style={{ color: 'rgba(255,255,255,0.7)', marginTop: 6 }}>
          Enter the claim code your broker provided to connect you to the correct account.
        </Text>

        <View style={{ marginTop: 22 }}>
          <Text style={{ color: 'rgba(255,255,255,0.85)', marginBottom: 8 }}>
            Claim code
          </Text>
          <TextInput
            value={code}
            onChangeText={setCode}
            autoCapitalize="characters"
            placeholder="e.g., NFDBE3CH"
            placeholderTextColor="rgba(255,255,255,0.35)"
            style={{
              backgroundColor: 'rgba(255,255,255,0.07)',
              borderWidth: 1,
              borderColor: 'rgba(255,255,255,0.12)',
              borderRadius: 14,
              paddingHorizontal: 14,
              paddingVertical: 12,
              color: 'white',
              fontSize: 16,
              letterSpacing: 1,
            }}
          />

          <Pressable
            onPress={onClaim}
            disabled={!canSubmit}
            style={{
              marginTop: 12,
              backgroundColor: canSubmit ? 'white' : 'rgba(255,255,255,0.22)',
              borderRadius: 14,
              paddingVertical: 14,
              alignItems: 'center',
            }}
          >
            <Text style={{ color: '#0B1220', fontSize: 16, fontWeight: '800' }}>
              {loading ? 'Linking…' : 'Link with code'}
            </Text>
          </Pressable>

          <View style={{ marginTop: 10, gap: 8 }}>
            <Pressable onPress={() => router.back()} style={{ alignItems: 'center', paddingVertical: 10 }}>
              <Text style={{ color: 'rgba(255,255,255,0.85)', fontWeight: '800' }}>Back</Text>
            </Pressable>

            <Pressable onPress={onSignOutAndBack} style={{ alignItems: 'center', paddingVertical: 10 }}>
              <Text style={{ color: 'rgba(255,255,255,0.65)', fontWeight: '800' }}>Sign out</Text>
            </Pressable>
          </View>
        </View>

        <View
          style={{
            marginTop: 18,
            padding: 14,
            borderRadius: 14,
            backgroundColor: 'rgba(255,255,255,0.06)',
            borderWidth: 1,
            borderColor: 'rgba(255,255,255,0.10)',
          }}
        >
          <Text style={{ color: 'white', fontWeight: '800' }}>Broker note</Text>
          <Text style={{ color: 'rgba(255,255,255,0.72)', marginTop: 6 }}>
            If you don’t have a code, request one from your broker. Codes attach you to the correct account.
          </Text>
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
