// app/(tabs)/carriers/[id].tsx
import { supabase } from '@/lib/supabase';
import { useIsMountedRef } from '@/lib/supabase/../utils/react';
import { useLocalSearchParams, useRouter } from 'expo-router';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Linking,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

type Role = 'broker' | 'carrier' | 'shipper' | string;

type Profile = {
  id: string; // user id
  role: Role | null;
};

type Carrier = {
  id: string;
  user_id: string | null;
  name: string | null;
  mc_number: string | null;
  dot_number: string | null;
  phone: string | null;
  email: string | null;
  dispatcher: string | null;
  equipment_type: string | null;
  preferred_lanes: string | null;
  notes: string | null;
  created_at?: string | null;
};

const mkCode = (n = 8) => {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let out = '';
  for (let i = 0; i < n; i++) out += alphabet[Math.floor(Math.random() * alphabet.length)];
  return out;
};

export default function CarrierByIdScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ id?: string }>();

  const mountedRef = useIsMountedRef();

  const carrierId = useMemo(
    () => (Array.isArray(params?.id) ? params.id[0] : params?.id),
    [params?.id]
  );

  const [loading, setLoading] = useState(true);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [carrier, setCarrier] = useState<Carrier | null>(null);

  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [inviteSaving, setInviteSaving] = useState(false);

  const isBroker = useMemo(() => (profile?.role || '').toLowerCase() === 'broker', [profile?.role]);
  const isCarrier = useMemo(() => (profile?.role || '').toLowerCase() === 'carrier', [profile?.role]);

  const canEdit = useMemo(() => {
    if (!profile || !carrier) return false;
    if (isBroker) return true;
    if (isCarrier) return carrier.user_id === profile.id; // carrier can only edit their own
    return false;
  }, [carrier, isBroker, isCarrier, profile]);

  const fetchProfileAndCarrier = useCallback(async () => {
    if (!carrierId) {
      Alert.alert('Missing carrier id', 'No carrier id was provided in the route.');
      if (mountedRef.current) setLoading(false);
      return;
    }

    try {
      setLoading(true);

      const { data: sessionData, error: sessionErr } = await supabase.auth.getSession();
      if (sessionErr) throw sessionErr;

      const user = sessionData.session?.user;
      if (!user) {
        router.replace('/login');
        return;
      }

      // NOTE:
      // Using maybeSingle() prevents hard crashes when a profile row doesn't exist yet.
      const { data: profRows, error: profErr } = await supabase
        .from('profiles')
        .select('id, role')
        .eq('id', user.id)
        .limit(1);

      const prof = (profRows && profRows.length > 0) ? profRows[0] : null;
if (profErr) throw profErr;

      // Merge role from profiles with auth metadata fallback (prevents "view-only" when profiles.role is null)
      const roleFromAuth =
        (user as any)?.user_metadata?.role ?? (user as any)?.app_metadata?.role ?? null;

      const resolvedRole = (prof as any)?.role ?? roleFromAuth;
      setProfile({ id: user.id, role: resolvedRole });

// IMPORTANT SECURITY FIX:
      // Carrier users should NOT be able to view unclaimed carrier records (user_id is NULL).
      // Brokers can view any carrier. Carriers can only view their own carrier record.
      const role = (resolvedRole || '').toLowerCase();
      let q = supabase.from('carriers').select('*').eq('id', carrierId);

      if (role === 'carrier') {
        q = q.eq('user_id', user.id);
      }

      // maybeSingle() avoids "Cannot coerce the result to a single JSON object" if
      // the row is missing (no access / not found). We'll show a friendly state instead.
      const { data: carrierRows, error: cErr } = await q.limit(1);
      if (cErr) throw cErr;

      const c = carrierRows && carrierRows.length > 0 ? carrierRows[0] : null;
      setCarrier((c as Carrier) ?? null);
} catch (e: any) {
      console.error('Carrier load error:', e?.message || e);
      Alert.alert('Error', e?.message || 'Failed to load carrier.');
      if (mountedRef.current) setCarrier(null);
    } finally {
      if (mountedRef.current) setLoading(false);
    }
  }, [carrierId, mountedRef, router]);

  useEffect(() => {
    fetchProfileAndCarrier();
  }, [fetchProfileAndCarrier]);

  const openDialer = useCallback(async () => {
    const phone = carrier?.phone?.trim();
    if (!phone) return;
    const url = `tel:${phone}`;
    try {
      await Linking.openURL(url);
    } catch {
      Alert.alert('Unable to call', phone);
    }
  }, [carrier?.phone]);

  const openEmail = useCallback(async () => {
    const email = carrier?.email?.trim();
    if (!email) return;
    const url = `mailto:${email}`;
    try {
      await Linking.openURL(url);
    } catch {
      Alert.alert('Unable to email', email);
    }
  }, [carrier?.email]);

  const onSave = useCallback(async () => {
    if (!carrier || !profile) return;
    if (!canEdit) {
      Alert.alert('No permission', 'You do not have permission to edit this carrier.');
      return;
    }

    try {
      setSaving(true);

      const payload: Partial<Carrier> = {
        name: carrier.name,
        mc_number: carrier.mc_number,
        dot_number: carrier.dot_number,
        phone: carrier.phone,
        email: carrier.email,
        dispatcher: carrier.dispatcher,
        equipment_type: carrier.equipment_type,
        preferred_lanes: carrier.preferred_lanes,
        notes: carrier.notes,
      };

      const { error } = await supabase.from('carriers').update(payload).eq('id', carrier.id);
      if (error) throw error;

      setEditing(false);
      Alert.alert('Saved', 'Carrier updated successfully.');
    } catch (e: any) {
      console.error('Carrier save error:', e?.message || e);
      Alert.alert('Error', e?.message || 'Failed to save carrier.');
    } finally {
      setSaving(false);
    }
  }, [canEdit, carrier, profile]);

  const onGenerateCarrierSignupCode = useCallback(async () => {
    if (!carrier || !profile) return;

    if (!isBroker) {
      Alert.alert('Brokers only', 'Only a broker can generate signup codes.');
      return;
    }

    try {
      setInviteSaving(true);

      const code = mkCode(8);

      /**
       * FIX:
       * Your DB constraint invite_codes_role_check currently allows only:
       *   'carrier', 'shipper', 'broker'
       * It does NOT allow 'carrier_user', which caused the insert failure.
       *
       * So we insert role: 'carrier' here to satisfy the constraint.
       */
      const { error: inviteErr } = await supabase.from('invite_codes').insert({
        code,
        role: 'carrier', // ✅ FIXED (was 'carrier_user')
        created_by: profile.id,
        carrier_id: carrier.id,
      } as any);

      if (inviteErr) {
        console.warn('invite_codes insert failed:', inviteErr);
      }

      // Also insert into referral_codes for backward compatibility (older claim flow)
      const { error: insErr } = await supabase.from('referral_codes').insert({
        code,
        role: 'carrier',
        created_by: profile.id,
      } as any);

      if (insErr) {
        // Still show code even if insert fails (useful for testing), but log why
        console.warn('referral_codes insert failed (showing code anyway):', insErr.message);
      }

      Alert.alert(
        'Carrier Signup Code',
        `Share this code with the carrier:\n\n${code}\n\nThey will log in and enter it on the Carrier Claim screen.`,
        [
          {
            text: 'Go to Claim Screen',
            onPress: () => router.push('/auth/carrier-claim'),
          },
          { text: 'OK' },
        ]
      );
    } catch (e: any) {
      console.error('Generate carrier code error:', e?.message || e);
      Alert.alert('Error', e?.message || 'Failed to generate code.');
    } finally {
      setInviteSaving(false);
    }
  }, [carrier, isBroker, profile, router]);

  const onLinkToCarrierClaim = useCallback(() => {
    router.push('/auth/carrier-claim');
  }, [router]);

  if (loading) {
    return (
      <SafeAreaView style={styles.safe} edges={['top']}>
        <View style={styles.center}>
          <ActivityIndicator />
          <Text style={styles.centerText}>Loading carrier…</Text>
        </View>
      </SafeAreaView>
    );
  }

  if (!carrier) {
    return (
      <SafeAreaView style={styles.safe} edges={['top']}>
        <View style={styles.center}>
          <Text style={styles.centerText}>Carrier not found or no access.</Text>
          <Pressable onPress={() => router.back()} style={styles.btnOutline}>
            <Text style={styles.btnOutlineText}>Back</Text>
          </Pressable>
        </View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.safe} edges={['top']}>
      <ScrollView contentContainerStyle={styles.container}>
        <View style={styles.headerCard}>
          <Text style={styles.name}>{carrier.name || 'Carrier'}</Text>

          <View style={styles.metaRow}>
            <Text style={styles.metaLabel}>Phone:</Text>
            <Text style={styles.metaValue}>{carrier.phone || '—'}</Text>
          </View>

          <View style={styles.metaRow}>
            <Text style={styles.metaLabel}>Email:</Text>
            <Text style={styles.metaValue}>{carrier.email || '—'}</Text>
          </View>

          <View style={styles.metaRow}>
            <Text style={styles.metaLabel}>MC:</Text>
            <Text style={styles.metaValue}>{carrier.mc_number || '—'}</Text>
          </View>

          <View style={styles.metaRow}>
            <Text style={styles.metaLabel}>DOT:</Text>
            <Text style={styles.metaValue}>{carrier.dot_number || '—'}</Text>
          </View>

          <View style={styles.actionsRow}>
            <Pressable onPress={openDialer} disabled={!carrier.phone} style={styles.smallBtn}>
              <Text style={styles.smallBtnText}>Call</Text>
            </Pressable>
            <Pressable onPress={openEmail} disabled={!carrier.email} style={styles.smallBtn}>
              <Text style={styles.smallBtnText}>Email</Text>
            </Pressable>
          </View>
        </View>

        <View style={styles.card}>
          <Text style={styles.sectionTitle}>Details</Text>

          <Field
            label="Dispatcher"
            value={carrier.dispatcher}
            editable={editing}
            onChange={(v) => setCarrier((c) => (c ? { ...c, dispatcher: v } : c))}
          />
          <Field
            label="Equipment Type"
            value={carrier.equipment_type}
            editable={editing}
            onChange={(v) => setCarrier((c) => (c ? { ...c, equipment_type: v } : c))}
          />
          <Field
            label="Preferred Lanes"
            value={carrier.preferred_lanes}
            editable={editing}
            onChange={(v) => setCarrier((c) => (c ? { ...c, preferred_lanes: v } : c))}
          />
          <Field
            label="Notes"
            value={carrier.notes}
            editable={editing}
            multiline
            onChange={(v) => setCarrier((c) => (c ? { ...c, notes: v } : c))}
          />

          <View style={styles.btnRow}>
            {editing ? (
              <>
                <Pressable
                  onPress={() => setEditing(false)}
                  disabled={saving}
                  style={[styles.btnOutline, saving && styles.btnDisabled]}
                >
                  <Text style={styles.btnOutlineText}>Cancel</Text>
                </Pressable>

                <Pressable
                  onPress={onSave}
                  disabled={saving}
                  style={[styles.btnPrimary, saving && styles.btnDisabled]}
                >
                  <Text style={styles.btnPrimaryText}>{saving ? 'Saving…' : 'Save'}</Text>
                </Pressable>
              </>
            ) : (
              <Pressable
                onPress={() => {
                  if (!canEdit) {
                    Alert.alert(
                      'No permission',
                      'Carriers can only edit their own profile after claiming. Brokers can edit all.'
                    );
                    return;
                  }
                  setEditing(true);
                }}
                style={styles.btnPrimary}
              >
                <Text style={styles.btnPrimaryText}>{isBroker ? 'Edit Carrier' : 'Edit My Carrier'}</Text>
              </Pressable>
            )}
          </View>
        </View>

        {isBroker ? (
          <View style={styles.card}>
            <Text style={styles.sectionTitle}>Invite / Claim</Text>
            <Pressable
              onPress={onGenerateCarrierSignupCode}
              disabled={inviteSaving}
              style={[styles.btnOutlineWide, inviteSaving && styles.btnDisabled]}
            >
              <Text style={styles.btnOutlineText}>
                {inviteSaving ? 'Generating…' : 'Generate Invite Code for This Carrier'}
              </Text>
            </Pressable>
          </View>
        ) : (
          <View style={styles.card}>
            <Text style={styles.sectionTitle}>Claim</Text>
            <Pressable onPress={onLinkToCarrierClaim} style={styles.btnOutlineWide}>
              <Text style={styles.btnOutlineText}>Enter Carrier Claim Code</Text>
            </Pressable>
          </View>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

function Field({
  label,
  value,
  editable,
  onChange,
  multiline,
}: {
  label: string;
  value: string | null | undefined;
  editable: boolean;
  onChange: (v: string) => void;
  multiline?: boolean;
}) {
  return (
    <View style={styles.field}>
      <Text style={styles.fieldLabel}>{label}</Text>
      {editable ? (
        <TextInput
          value={value || ''}
          onChangeText={onChange}
          style={[styles.input, multiline && styles.inputMultiline]}
          multiline={!!multiline}
          textAlignVertical={multiline ? 'top' : 'center'}
        />
      ) : (
        <Text style={styles.fieldValue}>{value || '—'}</Text>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: '#f5f5f7' },
  container: { padding: 16, paddingBottom: 32 },

  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24 },
  centerText: { marginTop: 10, color: '#6e6e73' },

  headerCard: {
    backgroundColor: '#fff',
    borderRadius: 16,
    padding: 16,
    borderWidth: 1,
    borderColor: '#e5e5ea',
  },
  name: { fontSize: 22, fontWeight: '800', color: '#111827' },

  metaRow: { flexDirection: 'row', marginTop: 8 },
  metaLabel: { width: 70, color: '#6e6e73', fontWeight: '700' },
  metaValue: { flex: 1, color: '#111827' },

  actionsRow: { flexDirection: 'row', gap: 10, marginTop: 14 },
  smallBtn: {
    paddingVertical: 10,
    paddingHorizontal: 14,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#e5e5ea',
    backgroundColor: '#fafafa',
  },
  smallBtnText: { fontWeight: '800', color: '#111827' },

  card: {
    marginTop: 14,
    backgroundColor: '#fff',
    borderRadius: 16,
    padding: 16,
    borderWidth: 1,
    borderColor: '#e5e5ea',
  },
  sectionTitle: { fontSize: 16, fontWeight: '800', color: '#111827' },

  field: { marginTop: 12 },
  fieldLabel: { color: '#6e6e73', fontWeight: '700', marginBottom: 6 },
  fieldValue: { color: '#111827', paddingVertical: 10 },

  input: {
    borderWidth: 1,
    borderColor: '#e5e5ea',
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: Platform.select({ ios: 12, android: 10, default: 10 }),
    backgroundColor: '#fff',
    color: '#111827',
  },
  inputMultiline: { minHeight: 90 },

  btnRow: { flexDirection: 'row', gap: 10, marginTop: 16 },

  btnPrimary: {
    flex: 1,
    borderRadius: 12,
    paddingVertical: 14,
    backgroundColor: '#111827',
    alignItems: 'center',
  },
  btnPrimaryText: { color: '#fff', fontWeight: '900' },

  btnOutline: {
    flex: 1,
    borderRadius: 12,
    paddingVertical: 14,
    borderWidth: 1,
    borderColor: '#111827',
    alignItems: 'center',
    backgroundColor: '#fff',
  },
  btnOutlineWide: {
    marginTop: 12,
    borderRadius: 12,
    paddingVertical: 14,
    borderWidth: 1,
    borderColor: '#111827',
    alignItems: 'center',
    backgroundColor: '#fff',
  },
  btnOutlineText: { color: '#111827', fontWeight: '900' },

  btnDisabled: { opacity: 0.6 },
});
