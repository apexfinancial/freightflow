// app/(tabs)/carriers/new.tsx
import { useRouter } from 'expo-router';
import React, { useState } from 'react';
import {
  Alert,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { supabase } from '../../../lib/supabase';

export default function NewCarrierScreen() {
  const router = useRouter();
  const [name, setName] = useState('');
  const [mc, setMc] = useState('');
  const [dot, setDot] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [dispatcher, setDispatcher] = useState('');
  const [homeCity, setHomeCity] = useState('');
  const [homeState, setHomeState] = useState('');
  const [equipmentTypesText, setEquipmentTypesText] = useState('');
  const [equipment, setEquipment] = useState('');
  const [lanes, setLanes] = useState('');
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);

  const parseList = (v: string) =>
    v
      .split(',')
      .map((s) => s.trim())
      .filter((s) => s.length > 0);

  const save = async () => {
    const cleanName = name.trim();
    if (!cleanName) {
      Alert.alert('Required', 'Carrier name is required.');
      return;
    }

    try {
      setSaving(true);

      // ✅ Get session/user (helps RLS + avoids AuthSessionMissingError)
      const { data: sessionData, error: sessionError } = await supabase.auth.getSession();
      if (sessionError) {
        console.error('getSession error:', sessionError);
        Alert.alert('Auth Error', sessionError.message);
        return;
      }

      const userId = sessionData.session?.user?.id;
      if (!userId) {
        Alert.alert('Not signed in', 'Please sign in again and try saving the carrier.');
        return;
      }

      const payload = {
        user_id: userId,
        name: cleanName,
        mc_number: mc.trim() || null,
        dot_number: dot.trim() || null,
        phone: phone.trim() || null,
        email: email.trim() || null,
        dispatcher: dispatcher.trim() || null,
        home_city: homeCity.trim() || null,
        home_state: homeState.trim() || null,
        equipment_types: parseList(equipmentTypesText),
        equipment_type: equipment.trim() || null,
        preferred_lanes: lanes.trim() || null,
        notes: notes.trim() || null,
      };

      // ✅ Return the inserted row id
      const { data, error } = await supabase
        .from('carriers')
        .insert(payload)
        .select('id')
        .single();

      console.log('carrier insert result:', { data, error });

      if (error) {
        Alert.alert('Error', error.message);
        return;
      }

      if (!data?.id) {
        Alert.alert('Error', 'Carrier saved but no ID was returned.');
        return;
      }

      // ✅ Best UX: go directly to the new carrier detail page
      router.replace({
        pathname: '/(tabs)/carriers/[id]',
        params: { id: data.id },
      });
    } catch (err: any) {
      console.error('Carrier save error (thrown):', err);
      Alert.alert('Error', err?.message ?? 'Unexpected error saving carrier.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: '#f5f5f7' }}
      contentContainerStyle={{ padding: 16, paddingBottom: 32 }}
    >
      <View style={styles.card}>
        <Text style={styles.title}>New Carrier</Text>
        <Text style={styles.subtitle}>
          Store key carrier details so you can book them on loads quickly.
        </Text>

        <Text style={styles.label}>Carrier name</Text>
        <TextInput
          style={styles.input}
          placeholder="ABC Trucking LLC"
          value={name}
          onChangeText={setName}
        />

        <View style={styles.row}>
          <View style={{ flex: 1, marginRight: 8 }}>
            <Text style={styles.label}>MC #</Text>
            <TextInput
              style={styles.input}
              placeholder="MC 123456"
              value={mc}
              onChangeText={setMc}
            />
          </View>
          <View style={{ flex: 1, marginLeft: 8 }}>
            <Text style={styles.label}>DOT #</Text>
            <TextInput
              style={styles.input}
              placeholder="DOT 1234567"
              value={dot}
              onChangeText={setDot}
            />
          </View>
        </View>

        <Text style={styles.label}>Phone</Text>
        <TextInput
          style={styles.input}
          placeholder="(555) 123-4567"
          value={phone}
          onChangeText={setPhone}
        />

        <Text style={styles.label}>Email</Text>
        <TextInput
          style={styles.input}
          placeholder="dispatch@example.com"
          value={email}
          onChangeText={setEmail}
          autoCapitalize="none"
        />

        <Text style={styles.label}>Dispatcher / main contact</Text>
        <TextInput
          style={styles.input}
          placeholder="John Doe"
          value={dispatcher}
          onChangeText={setDispatcher}
        />

        <Text style={styles.label}>Home city</Text>
        <TextInput
          style={styles.input}
          placeholder="Mobile"
          value={homeCity}
          onChangeText={setHomeCity}
        />

        <Text style={styles.label}>Home state</Text>
        <TextInput
          style={styles.input}
          placeholder="AL"
          value={homeState}
          onChangeText={setHomeState}
          autoCapitalize="characters"
        />

        <Text style={styles.label}>Equipment types (comma-separated)</Text>
        <TextInput
          style={styles.input}
          placeholder="Dry van, Reefer, Flatbed"
          value={equipmentTypesText}
          onChangeText={setEquipmentTypesText}
        />

        <Text style={styles.label}>Equipment type</Text>
        <TextInput
          style={styles.input}
          placeholder="Dry van, reefer, flatbed, etc."
          value={equipment}
          onChangeText={setEquipment}
        />

        <Text style={styles.label}>Preferred lanes</Text>
        <TextInput
          style={styles.input}
          placeholder="TX → GA, Southeast regional, etc."
          value={lanes}
          onChangeText={setLanes}
        />

        <Text style={styles.label}>Notes</Text>
        <TextInput
          style={[styles.input, { height: 90, textAlignVertical: 'top' }]}
          placeholder="Payment terms, insurance quirks, after-hours contacts, etc."
          multiline
          value={notes}
          onChangeText={setNotes}
        />

        <View style={styles.footerRow}>
          <TouchableOpacity
            style={styles.cancelButton}
            onPress={() => router.back()}
            disabled={saving}
          >
            <Text style={styles.cancelText}>Cancel</Text>
          </TouchableOpacity>

          <TouchableOpacity style={styles.saveButton} onPress={save} disabled={saving}>
            <Text style={styles.saveText}>{saving ? 'Saving...' : 'Save Carrier'}</Text>
          </TouchableOpacity>
        </View>
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: '#f5f5f7',
    borderRadius: 16,
    padding: 16,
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
  row: { flexDirection: 'row' },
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
});
