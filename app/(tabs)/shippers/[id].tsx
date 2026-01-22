// app/(tabs)/shippers/[id].tsx
import { supabase } from '@/lib/supabase';
import { useIsMountedRef } from '@/lib/supabase/../utils/react';
import { useLocalSearchParams, useRouter } from 'expo-router';
import React, { useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

type Role = 'broker' | 'carrier' | 'shipper' | string;

type Shipper = {
  id: string;
  user_id: string | null;
  name: string | null;
  phone: string | null;
  email: string | null;
  notes: string | null;
};

export default function ShipperByIdScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ id?: string }>();

  const mountedRef = useIsMountedRef();

  const shipperId = useMemo(
  () => (Array.isArray(params?.id) ? params.id[0] : params?.id),
  [params?.id]
);

  const [loading, setLoading] = useState(true);
  const [shipper, setShipper] = useState<Shipper | null>(null);
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const run = async () => {
      try {
        if (!shipperId) return;

        const { data, error } = await supabase
          .from('shippers')
          .select('id,user_id,name,phone,email,notes')
          .eq('id', shipperId)
          .single();

        if (error) throw error;
        setShipper(data as Shipper);
      } catch (e: any) {
        Alert.alert('Error', e?.message ?? 'Failed to load shipper');
      } finally {
        if (mountedRef.current) setLoading(false);
      }
    };

    run();
  }, [shipperId]);

  const saveShipper = async () => {
    if (!shipper) return;
    try {
      setSaving(true);

      const { error } = await supabase
        .from('shippers')
        .update({
          name: shipper.name,
          phone: shipper.phone,
          email: shipper.email,
          notes: shipper.notes,
        })
        .eq('id', shipper.id);

      if (error) throw error;
      setEditing(false);
      Alert.alert('Saved', 'Shipper updated');
    } catch (e: any) {
      Alert.alert('Save failed', e?.message ?? 'Unknown error');
    } finally {
      setSaving(false);
    }
  };

  const generateShipperInvite = async () => {
    try {
      const { data, error } = await supabase.rpc('generate_shipper_invite_code', { p_shipper_id: shipperId });

      if (error) throw error;
      const code = typeof data === 'string' ? data : String((data as any).code ?? data);

      Alert.alert('Shipper Invite Code', code);
    } catch (e: any) {
      Alert.alert('Invite failed', e?.message ?? 'Unknown error');
    }
  };

  if (loading) {
    return (
      <SafeAreaView style={styles.safe} edges={['top']}>
        <View style={styles.center}>
          <ActivityIndicator />
        </View>
      </SafeAreaView>
    );
  }

  if (!shipper) {
    return (
      <SafeAreaView style={styles.safe} edges={['top']}>
        <View style={styles.center}>
          <Text>Shipper not found.</Text>
        </View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.safe} edges={['top']}>
      <ScrollView contentContainerStyle={styles.container}>
        <View style={styles.card}>
          <Text style={styles.title}>{shipper.name || 'Shipper'}</Text>

          {editing ? (
            <>
              <TextInput
                style={styles.input}
                value={shipper.name ?? ''}
                onChangeText={(v) => setShipper({ ...shipper, name: v })}
                placeholder="Name"
                editable={!saving}
              />
              <TextInput
                style={styles.input}
                value={shipper.phone ?? ''}
                onChangeText={(v) => setShipper({ ...shipper, phone: v })}
                placeholder="Phone"
                editable={!saving}
              />
              <TextInput
                style={styles.input}
                value={shipper.email ?? ''}
                onChangeText={(v) => setShipper({ ...shipper, email: v })}
                placeholder="Email"
                editable={!saving}
                autoCapitalize="none"
              />
              <TextInput
                style={[styles.input, { minHeight: 90, textAlignVertical: 'top' }]}
                value={shipper.notes ?? ''}
                onChangeText={(v) => setShipper({ ...shipper, notes: v })}
                placeholder="Notes"
                multiline
                editable={!saving}
              />
            </>
          ) : (
            <>
              <Text style={styles.meta}>Phone: {shipper.phone || '—'}</Text>
              <Text style={styles.meta}>Email: {shipper.email || '—'}</Text>
              <Text style={styles.meta}>Notes: {shipper.notes || '—'}</Text>
            </>
          )}
        </View>

        <TouchableOpacity
          style={[styles.primaryBtn, saving && styles.btnDisabled]}
          onPress={() => (editing ? saveShipper() : setEditing(true))}
          disabled={saving}
        >
          <Text style={styles.primaryBtnText}>{editing ? (saving ? 'Saving…' : 'Save') : 'Edit Shipper'}</Text>
        </TouchableOpacity>

        <TouchableOpacity style={styles.secondaryBtn} onPress={generateShipperInvite} disabled={saving}>
          <Text style={[styles.secondaryBtnText, saving && styles.secondaryBtnTextDisabled]}>
            Generate Invite Code for This Shipper
          </Text>
        </TouchableOpacity>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: '#f5f5f7' },
  container: { padding: 14, paddingTop: 12, paddingBottom: 40 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  card: {
    backgroundColor: '#fff',
    borderRadius: 14,
    padding: 14,
    borderWidth: 1,
    borderColor: '#e5e5ea',
    marginBottom: 12,
  },
  title: { fontSize: 18, fontWeight: '800', marginBottom: 8, color: '#111827' },
  meta: { fontSize: 13, marginTop: 4, color: '#111827' },
  input: {
    borderWidth: 1,
    borderColor: '#e5e5ea',
    borderRadius: 10,
    padding: 10,
    marginTop: 8,
    backgroundColor: '#fff',
    color: '#111827',
  },
  primaryBtn: {
    backgroundColor: '#111827',
    paddingVertical: 12,
    borderRadius: 12,
    alignItems: 'center',
    marginBottom: 10,
  },
  primaryBtnText: { color: '#fff', fontWeight: '800' },
  secondaryBtn: {
    borderWidth: 1,
    borderColor: '#111827',
    paddingVertical: 12,
    borderRadius: 12,
    alignItems: 'center',
    backgroundColor: '#fff',
  },
  secondaryBtnText: { color: '#111827', fontWeight: '800' },
  secondaryBtnTextDisabled: { opacity: 0.7 },
  btnDisabled: { opacity: 0.7 },
});
