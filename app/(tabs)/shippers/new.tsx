// app/(tabs)/shippers/new.tsx
import { useRouter } from 'expo-router';
import React, { useMemo, useState } from 'react';
import {
  Alert,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { supabase } from '../../../lib/supabase';

const clean = (v: string) => {
  const t = (v ?? '').trim();
  return t.length ? t : null;
};

const normalizeEmail = (v: string) => {
  const t = (v ?? '').trim().toLowerCase();
  return t.length ? t : null;
};

const normalizePhone = (v: string) => {
  // keep digits + plus
  const t = (v ?? '').replace(/[^\d+]/g, '').trim();
  return t.length ? t : null;
};

export default function NewShipperScreen() {
  const router = useRouter();

  const [name, setName] = useState('');
  const [company, setCompany] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [address, setAddress] = useState('');
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);

  const requiredName = useMemo(() => {
    const cleanName = (name ?? '').trim();
    const cleanCompany = (company ?? '').trim();
    return cleanName || cleanCompany || '';
  }, [name, company]);

  const save = async () => {
    const cleanName = (name ?? '').trim();
    const cleanCompany = (company ?? '').trim();

    // ✅ Your DB requires shippers.name NOT NULL
    // Allow company-only entries by falling back to company.
    const required = cleanName || cleanCompany;
    if (!required) {
      Alert.alert('Required', 'At least a shipper/customer name or company is required.');
      return;
    }

    try {
      setSaving(true);

      // ✅ Ensure we have an auth session (helps explain RLS failures clearly)
      const { data: sessionData, error: sessionError } = await supabase.auth.getSession();
      if (sessionError) {
        Alert.alert('Auth Error', sessionError.message);
        return;
      }
      if (!sessionData.session?.user) {
        Alert.alert('Not signed in', 'Please sign in again and try saving the shipper.');
        return;
      }

      // ✅ Map UI fields to your actual DB columns.
      // DO NOT set user_id manually because your table default is auth.uid().
      const payload = {
        // Required column in your schema:
        name: required,

        // Optional columns that exist in your schema:
        company: cleanCompany || null,
        phone: normalizePhone(phone),
        email: normalizeEmail(email),
        address: clean(address),
        notes: clean(notes),

        // These also exist in your schema (safe to populate for future use):
        contact_name: cleanName || null,
        company_name: cleanCompany || null,
      };

      const { error } = await supabase.from('shippers').insert(payload).select('id').single();

      if (error) {
        const msg = (error as any)?.message || 'Failed to save shipper.';
        const code = (error as any)?.code ? `\n\nCode: ${(error as any).code}` : '';
        Alert.alert('Error', `${msg}${code}`);
        return;
      }

      // ✅ Back to list
      router.replace('/(tabs)/shippers');
      // Or go to detail page:
      // router.replace(`/(tabs)/shippers/${data.id}`);
    } catch (err: any) {
      console.error('Shipper save error', err);
      Alert.alert('Error', err?.message ?? 'Unexpected error saving shipper.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: '#f5f5f7' }} edges={['top']}>
      <KeyboardAvoidingView
        style={{ flex: 1, backgroundColor: '#f5f5f7' }}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        keyboardVerticalOffset={Platform.OS === 'ios' ? 80 : 0}
      >
        <ScrollView
          style={{ flex: 1, backgroundColor: '#f5f5f7' }}
          contentContainerStyle={{ padding: 16, paddingBottom: 32 }}
          keyboardShouldPersistTaps="handled"
        >
          <View style={styles.card}>
            <Text style={styles.title}>New Shipper</Text>
            <Text style={styles.subtitle}>
              Save customer / shipper details so you can re-use them on future loads.
            </Text>

            <Text style={styles.label}>Shipper / customer name</Text>
            <TextInput
              style={[styles.input, saving && styles.inputDisabled]}
              placeholder="Acme Foods"
              value={name}
              onChangeText={setName}
              editable={!saving}
              returnKeyType="next"
              autoCapitalize="words"
              autoCorrect={false}
              textContentType="name"
            />

            <Text style={styles.label}>Company (optional)</Text>
            <TextInput
              style={[styles.input, saving && styles.inputDisabled]}
              placeholder="Parent company, if different"
              value={company}
              onChangeText={setCompany}
              editable={!saving}
              returnKeyType="next"
              autoCapitalize="words"
              autoCorrect={false}
            />

            <Text style={styles.label}>Phone</Text>
            <TextInput
              style={[styles.input, saving && styles.inputDisabled]}
              placeholder="(555) 123-4567"
              value={phone}
              onChangeText={setPhone}
              editable={!saving}
              keyboardType="phone-pad"
              autoComplete="tel"
              textContentType="telephoneNumber"
              returnKeyType="next"
            />

            <Text style={styles.label}>Email</Text>
            <TextInput
              style={[styles.input, saving && styles.inputDisabled]}
              placeholder="shipping@example.com"
              autoCapitalize="none"
              value={email}
              onChangeText={setEmail}
              editable={!saving}
              keyboardType="email-address"
              autoComplete="email"
              textContentType="emailAddress"
              returnKeyType="next"
            />

            <Text style={styles.label}>Address</Text>
            <TextInput
              style={[styles.input, saving && styles.inputDisabled]}
              placeholder="Street, city, state, zip"
              value={address}
              onChangeText={setAddress}
              editable={!saving}
              autoCapitalize="words"
              returnKeyType="next"
            />

            <Text style={styles.label}>Notes</Text>
            <TextInput
              style={[
                styles.input,
                { height: 90, textAlignVertical: 'top' },
                saving && styles.inputDisabled,
              ]}
              placeholder="Dock hours, appointment rules, FCFS vs appt, etc."
              multiline
              value={notes}
              onChangeText={setNotes}
              editable={!saving}
            />

            <View style={styles.footerRow}>
              <TouchableOpacity
                style={[styles.cancelButton, saving && styles.buttonDisabled]}
                onPress={() => router.back()}
                disabled={saving}
              >
                <Text style={styles.cancelText}>Cancel</Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={[styles.saveButton, saving && styles.buttonDisabled]}
                onPress={save}
                disabled={saving}
              >
                <Text style={styles.saveText}>
                  {saving ? 'Saving...' : requiredName ? 'Save Shipper' : 'Enter a name'}
                </Text>
              </TouchableOpacity>
            </View>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: '#ffffff',
    borderRadius: 16,
    padding: 16,
    borderWidth: 1,
    borderColor: '#e5e5ea',
  },
  title: { fontSize: 24, fontWeight: '700', marginBottom: 4 },
  subtitle: { fontSize: 13, color: '#6e6e73', marginBottom: 16 },
  label: { fontSize: 14, fontWeight: '500', marginTop: 12, marginBottom: 4 },
  input: {
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#d2d2d7',
    paddingHorizontal: 12,
    paddingVertical: 10,
    backgroundColor: '#ffffff',
  },
  inputDisabled: {
    opacity: 0.7,
  },
  footerRow: { flexDirection: 'row', marginTop: 20 },
  cancelButton: {
    flex: 1,
    marginRight: 8,
    borderRadius: 999,
    backgroundColor: '#e5e5ea',
    paddingVertical: 12,
    alignItems: 'center',
  },
  cancelText: { color: '#3a3a3c', fontWeight: '600' },
  saveButton: {
    flex: 1,
    marginLeft: 8,
    borderRadius: 999,
    backgroundColor: '#007aff',
    paddingVertical: 12,
    alignItems: 'center',
  },
  saveText: { color: '#fff', fontWeight: '600' },
  buttonDisabled: {
    opacity: 0.7,
  },
});
