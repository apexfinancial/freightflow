// app/(tabs)/contacts/new.tsx
import { useRouter } from 'expo-router';
import React, { useCallback, useState } from 'react';
import {
  Alert,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { supabase } from '../../../lib/supabase';

export default function ContactsNew() {
  const router = useRouter();
  const [saving, setSaving] = useState(false);
  const [name, setName] = useState('');
  const [company, setCompany] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [roleCategory, setRoleCategory] = useState('');
  const [isPrimary, setIsPrimary] = useState(false);
  const [afterHours, setAfterHours] = useState(false);
  const [notes, setNotes] = useState('');

  const onSave = useCallback(async () => {
    const cleanName = name.trim();
    if (!cleanName) {
      Alert.alert('Contact', 'Name is required.');
      return;
    }

    setSaving(true);
    try {
      // Fetch org id in-session so INSERT satisfies RLS WITH CHECK even if the table
      // doesn't have a DEFAULT/trigger that stamps organization_id.
      const { data: orgId, error: orgErr } = await supabase.rpc('current_org_id');
      if (orgErr) {
        console.error('[Contacts] current_org_id error', orgErr);
        Alert.alert('Contact', orgErr.message);
        return;
      }
      if (!orgId) {
        Alert.alert('Contact', 'You do not have an organization assigned yet.');
        return;
      }

      const { error } = await supabase
        .from('contacts')
        .insert({
          name: cleanName,
          organization_id: orgId,
          company: company.trim() || null,
          phone: phone.trim() || null,
          email: email.trim() || null,
          role_category: roleCategory.trim() || null,
          is_primary: isPrimary,
          after_hours: afterHours,
          notes: notes.trim() || null,
        });

      if (error) {
        console.error('[Contacts] insert error', error);
        Alert.alert('Contact', error.message);
        return;
      }

      router.back();
    } finally {
      setSaving(false);
    }
  }, [afterHours, company, email, isPrimary, name, notes, phone, roleCategory, router]);

  return (
    <KeyboardAvoidingView
      style={styles.container}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      keyboardVerticalOffset={Platform.OS === 'ios' ? 84 : 0}
    >
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <Text style={styles.title}>New contact</Text>

        <Text style={styles.label}>Name</Text>
        <TextInput value={name} onChangeText={setName} style={styles.input} placeholder="Jane Doe" />

        <Text style={styles.label}>Company</Text>
        <TextInput value={company} onChangeText={setCompany} style={styles.input} placeholder="Acme Logistics" />

        <Text style={styles.label}>Phone</Text>
        <TextInput value={phone} onChangeText={setPhone} style={styles.input} placeholder="555-555-5555" />

        <Text style={styles.label}>Email</Text>
        <TextInput
          value={email}
          onChangeText={setEmail}
          style={styles.input}
          placeholder="name@company.com"
          autoCapitalize="none"
        />

        
        <Text style={styles.label}>Role (optional)</Text>
        <TextInput
          value={roleCategory}
          onChangeText={setRoleCategory}
          style={styles.input}
          placeholder="dispatch, billing, dock, etc."
          autoCapitalize="none"
        />

        <View style={styles.toggleRow}>
          <Pressable
            onPress={() => setIsPrimary((v) => !v)}
            style={({ pressed }) => [
              styles.togglePill,
              isPrimary && styles.togglePillOn,
              pressed && { opacity: 0.85 },
            ]}
          >
            <Text style={[styles.toggleText, isPrimary && styles.toggleTextOn]}>Primary</Text>
          </Pressable>

          <Pressable
            onPress={() => setAfterHours((v) => !v)}
            style={({ pressed }) => [
              styles.togglePill,
              afterHours && styles.togglePillOn,
              pressed && { opacity: 0.85 },
            ]}
          >
            <Text style={[styles.toggleText, afterHours && styles.toggleTextOn]}>After hours</Text>
          </Pressable>
        </View>

        <Text style={styles.label}>Notes</Text>
        <TextInput
          value={notes}
          onChangeText={setNotes}
          style={[styles.input, styles.textArea]}
          placeholder="Dispatcher details, preferred lanes, etc."
          multiline
        />

        <Pressable
          onPress={onSave}
          disabled={saving}
          style={({ pressed }) => [styles.saveBtn, pressed && { opacity: 0.7 }, saving && { opacity: 0.5 }]}
        >
          <Text style={styles.saveText}>{saving ? 'Saving…' : 'Save contact'}</Text>
        </Pressable>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  content: { padding: 16, paddingBottom: 28 },
  title: { fontSize: 22, fontWeight: '700', marginBottom: 12 },
  label: { fontSize: 12, fontWeight: '700', opacity: 0.75, marginTop: 10, marginBottom: 6 },
  input: { borderWidth: 1, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 10 },
  textArea: { minHeight: 90, textAlignVertical: 'top' },
  saveBtn: { marginTop: 16, borderWidth: 1, borderRadius: 14, paddingVertical: 12, alignItems: 'center' },
  saveText: { fontSize: 14, fontWeight: '700' },
});
