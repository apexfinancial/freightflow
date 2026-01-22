// app/(tabs)/contacts/[id].tsx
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
import { AppHeader } from '../../../components/AppHeader';
import { supabase } from '../../../lib/supabase';

type ContactType = 'shipper' | 'carrier' | 'internal';

type ContactRow = {
  id: string;
  name: string | null;
  company: string | null;
  phone: string | null;
  email: string | null;
  notes: string | null;
  created_at: string;
  updated_at?: string | null;

  contact_type?: ContactType | null;
  role?: string | null;
  shipper_id?: string | null;
  carrier_id?: string | null;
};

type MiniRow = { id: string; name: string | null; company_name?: string | null; company?: string | null };

export default function ContactDetailScreen() {
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string }>();

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const [row, setRow] = useState<ContactRow | null>(null);

  // form fields
  const [name, setName] = useState('');
  const [company, setCompany] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [notes, setNotes] = useState('');

  const [contactType, setContactType] = useState<ContactType>('internal');
  const [contactRole, setContactRole] = useState('');
  const [shipperId, setShipperId] = useState<string | null>(null);
  const [carrierId, setCarrierId] = useState<string | null>(null);

  const [shipperRows, setShipperRows] = useState<MiniRow[]>([]);
  const [carrierRows, setCarrierRows] = useState<MiniRow[]>([]);
  const [shipperSearch, setShipperSearch] = useState('');
  const [carrierSearch, setCarrierSearch] = useState('');
  const [loadingEntities, setLoadingEntities] = useState(false);

  const pickedShipper = useMemo(
    () => shipperRows.find((s) => s.id === shipperId) ?? null,
    [shipperRows, shipperId]
  );
  const pickedCarrier = useMemo(
    () => carrierRows.find((c) => c.id === carrierId) ?? null,
    [carrierRows, carrierId]
  );

  const filteredShippers = useMemo(() => {
    const q = shipperSearch.trim().toLowerCase();
    if (!q) return shipperRows;
    return shipperRows.filter((r) => {
      const hay = `${r.name ?? ''} ${r.company_name ?? ''} ${r.company ?? ''}`.toLowerCase();
      return hay.includes(q);
    });
  }, [shipperRows, shipperSearch]);

  const filteredCarriers = useMemo(() => {
    const q = carrierSearch.trim().toLowerCase();
    if (!q) return carrierRows;
    return carrierRows.filter((r) => {
      const hay = `${r.name ?? ''} ${r.company_name ?? ''}`.toLowerCase();
      return hay.includes(q);
    });
  }, [carrierRows, carrierSearch]);

  useEffect(() => {
    if (!id) return;

    let cancelled = false;

    const load = async () => {
      setLoading(true);
      try {
        const { data, error } = await supabase
          .from('contacts')
          .select('id,name,company,phone,email,notes,created_at,updated_at,contact_type,role,shipper_id,carrier_id')
          .eq('id', id)
          .single();

        if (error) throw error;

        if (cancelled) return;

        const c = (data ?? null) as any as ContactRow;
        setRow(c);

        setName(c?.name ?? '');
        setCompany(c?.company ?? '');
        setPhone(c?.phone ?? '');
        setEmail(c?.email ?? '');
        setNotes(c?.notes ?? '');

        const t = (c?.contact_type ?? 'internal') as ContactType;
        setContactType(t);
        setContactRole(c?.role ?? '');
        setShipperId(c?.shipper_id ?? null);
        setCarrierId(c?.carrier_id ?? null);
      } catch (e: any) {
        Alert.alert('Load failed', e?.message ?? 'Unknown error');
        router.back();
      } finally {
        setLoading(false);
      }
    };

    load();

    return () => {
      cancelled = true;
    };
  }, [id]);

  useEffect(() => {
    let cancelled = false;

    const loadEntities = async () => {
      setLoadingEntities(true);
      try {
        const [{ data: shippers, error: shipperErr }, { data: carriers, error: carrierErr }] =
          await Promise.all([
            supabase
              .from('shippers')
              .select('id,name,company_name,company')
              .order('created_at', { ascending: false })
              .limit(100),
            supabase
              .from('carriers')
              .select('id,name,company_name')
              .order('created_at', { ascending: false })
              .limit(100),
          ]);

        if (shipperErr) throw shipperErr;
        if (carrierErr) throw carrierErr;

        if (!cancelled) {
          setShipperRows((shippers ?? []) as any);
          setCarrierRows((carriers ?? []) as any);
        }
      } catch (e: any) {
        if (!cancelled) console.warn('Failed to load entities for contact linking:', e?.message ?? e);
      } finally {
        if (!cancelled) setLoadingEntities(false);
      }
    };

    loadEntities();

    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    // keep links sane if user changes type
    if (contactType !== 'shipper') setShipperId(null);
    if (contactType !== 'carrier') setCarrierId(null);
  }, [contactType]);

  const canSave = useMemo(() => {
    if (!name.trim()) return false;
    if (contactType === 'shipper' && !shipperId) return false;
    if (contactType === 'carrier' && !carrierId) return false;
    return true;
  }, [name, contactType, shipperId, carrierId]);

  const save = async () => {
    if (!id) return;
    if (saving) return;
    if (!canSave) {
      Alert.alert('Missing info', 'Please fill required fields.');
      return;
    }

    setSaving(true);
    try {
      const payload: any = {
        name: name.trim(),
        company: company.trim() || null,
        phone: phone.trim() || null,
        email: email.trim() || null,
        notes: notes.trim() || null,

        contact_type: contactType,
        role: contactRole.trim() || null,
        shipper_id: contactType === 'shipper' ? shipperId : null,
        carrier_id: contactType === 'carrier' ? carrierId : null,
        updated_at: new Date().toISOString(),
      };

      const { error } = await supabase.from('contacts').update(payload).eq('id', id);
      if (error) throw error;

      Alert.alert('Saved', 'Contact updated.');
      router.back();
    } catch (e: any) {
      Alert.alert('Save failed', e?.message ?? 'Unknown error');
    } finally {
      setSaving(false);
    }
  };

  const remove = async () => {
    if (!id) return;
    Alert.alert('Delete contact?', 'This will permanently remove the contact.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: async () => {
          try {
            const { error } = await supabase.from('contacts').delete().eq('id', id);
            if (error) throw error;
            Alert.alert('Deleted', 'Contact removed.');
            router.replace('/contacts');
          } catch (e: any) {
            Alert.alert('Delete failed', e?.message ?? 'Unknown error');
          }
        },
      },
    ]);
  };

  if (loading) {
    return (
      <View style={styles.container}>
        <AppHeader title="Contact" />
        <View style={styles.center}>
          <ActivityIndicator />
          <Text style={styles.centerText}>Loading…</Text>
        </View>
      </View>
    );
  }

  if (!row) return null;

  return (
    <View style={styles.container}>
      <AppHeader title="Contact" />
      <ScrollView contentContainerStyle={styles.content}>
        <Text style={styles.sectionTitle}>Basics</Text>

        <Text style={styles.label}>Name *</Text>
        <TextInput style={styles.input} value={name} onChangeText={setName} placeholderTextColor="#7c7c88" />

        <Text style={styles.label}>Company</Text>
        <TextInput style={styles.input} value={company} onChangeText={setCompany} placeholderTextColor="#7c7c88" />

        <Text style={styles.label}>Phone</Text>
        <TextInput style={styles.input} value={phone} onChangeText={setPhone} placeholderTextColor="#7c7c88" />

        <Text style={styles.label}>Email</Text>
        <TextInput
          style={styles.input}
          value={email}
          onChangeText={setEmail}
          placeholderTextColor="#7c7c88"
          autoCapitalize="none"
        />

        <Text style={styles.sectionTitle}>Linking</Text>

        <View style={styles.chipRow}>
          {(['internal', 'shipper', 'carrier'] as ContactType[]).map((t) => {
            const active = t === contactType;
            return (
              <TouchableOpacity
                key={t}
                style={[styles.chip, active ? styles.chipActive : styles.chipInactive]}
                onPress={() => setContactType(t)}
              >
                <Text style={[styles.chipText, active ? styles.chipTextActive : styles.chipTextInactive]}>
                  {t === 'internal' ? 'Internal' : t === 'shipper' ? 'Shipper' : 'Carrier'}
                </Text>
              </TouchableOpacity>
            );
          })}
        </View>

        <Text style={styles.label}>Role / Department</Text>
        <TextInput
          style={styles.input}
          value={contactRole}
          onChangeText={setContactRole}
          placeholder="Billing / Dispatcher / Dock / Safety"
          placeholderTextColor="#7c7c88"
        />

        {contactType === 'shipper' ? (
          <View style={styles.pickerBlock}>
            <Text style={styles.label}>Linked Shipper *</Text>
            {!!pickedShipper && (
              <View style={styles.picked}>
                <Text style={styles.pickedTitle}>{pickedShipper.name ?? 'Unnamed shipper'}</Text>
                <Text style={styles.pickedSub}>{pickedShipper.company_name ?? pickedShipper.company ?? ''}</Text>
                <TouchableOpacity onPress={() => setShipperId(null)}>
                  <Text style={styles.pickedClear}>Clear</Text>
                </TouchableOpacity>
              </View>
            )}

            <TextInput
              style={styles.input}
              value={shipperSearch}
              onChangeText={setShipperSearch}
              placeholder={loadingEntities ? 'Loading shippers…' : 'Search shipper…'}
              placeholderTextColor="#7c7c88"
            />

            <View style={styles.listBox}>
              {filteredShippers.slice(0, 20).map((s) => (
                <TouchableOpacity key={s.id} style={styles.listItem} onPress={() => setShipperId(s.id)}>
                  <Text style={styles.listTitle}>{s.name ?? 'Unnamed shipper'}</Text>
                  {!!(s.company_name ?? s.company) && (
                    <Text style={styles.listSub}>{(s.company_name ?? s.company) as any}</Text>
                  )}
                </TouchableOpacity>
              ))}
              {filteredShippers.length === 0 && <Text style={styles.emptyText}>No shippers found.</Text>}
            </View>
          </View>
        ) : null}

        {contactType === 'carrier' ? (
          <View style={styles.pickerBlock}>
            <Text style={styles.label}>Linked Carrier *</Text>
            {!!pickedCarrier && (
              <View style={styles.picked}>
                <Text style={styles.pickedTitle}>{pickedCarrier.name ?? 'Unnamed carrier'}</Text>
                <Text style={styles.pickedSub}>{pickedCarrier.company_name ?? ''}</Text>
                <TouchableOpacity onPress={() => setCarrierId(null)}>
                  <Text style={styles.pickedClear}>Clear</Text>
                </TouchableOpacity>
              </View>
            )}

            <TextInput
              style={styles.input}
              value={carrierSearch}
              onChangeText={setCarrierSearch}
              placeholder={loadingEntities ? 'Loading carriers…' : 'Search carrier…'}
              placeholderTextColor="#7c7c88"
            />

            <View style={styles.listBox}>
              {filteredCarriers.slice(0, 20).map((s) => (
                <TouchableOpacity key={s.id} style={styles.listItem} onPress={() => setCarrierId(s.id)}>
                  <Text style={styles.listTitle}>{s.name ?? 'Unnamed carrier'}</Text>
                  {!!s.company_name && <Text style={styles.listSub}>{s.company_name}</Text>}
                </TouchableOpacity>
              ))}
              {filteredCarriers.length === 0 && <Text style={styles.emptyText}>No carriers found.</Text>}
            </View>
          </View>
        ) : null}

        <Text style={styles.sectionTitle}>Notes</Text>
        <TextInput
          style={[styles.input, { height: 90, textAlignVertical: 'top' }]}
          value={notes}
          onChangeText={setNotes}
          placeholder="Optional notes"
          placeholderTextColor="#7c7c88"
          multiline
        />

        <TouchableOpacity
          style={[styles.saveBtn, { opacity: saving || !canSave ? 0.6 : 1 }]}
          onPress={save}
          disabled={saving || !canSave}
        >
          {saving ? <ActivityIndicator /> : <Text style={styles.saveBtnText}>Save</Text>}
        </TouchableOpacity>

        <TouchableOpacity style={styles.dangerBtn} onPress={remove}>
          <Text style={styles.dangerBtnText}>Delete Contact</Text>
        </TouchableOpacity>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#0b0b10' },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 10 },
  centerText: { color: '#b5b5c0' },
  content: { padding: 16, paddingBottom: 40 },
  sectionTitle: { marginTop: 10, marginBottom: 8, color: '#fff', fontSize: 16, fontWeight: '900' },
  label: { color: '#b5b5c0', marginTop: 12, marginBottom: 6, fontWeight: '700' },
  input: {
    borderWidth: 1,
    borderColor: '#2a2a34',
    backgroundColor: '#12121a',
    color: '#fff',
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 10,
  },
  chipRow: { flexDirection: 'row', gap: 10, marginTop: 8, marginBottom: 6 },
  chip: { paddingVertical: 8, paddingHorizontal: 12, borderRadius: 999, borderWidth: 1 },
  chipActive: { backgroundColor: '#1f3fff', borderColor: '#1f3fff' },
  chipInactive: { backgroundColor: '#0b0b10', borderColor: '#2a2a34' },
  chipText: { fontWeight: '800' },
  chipTextActive: { color: '#fff' },
  chipTextInactive: { color: '#b5b5c0' },
  pickerBlock: { marginTop: 10 },
  listBox: { marginTop: 10, borderWidth: 1, borderColor: '#2a2a34', borderRadius: 12, overflow: 'hidden' },
  listItem: { padding: 12, borderTopWidth: 1, borderTopColor: '#1a1a24', backgroundColor: '#0f0f16' },
  listTitle: { color: '#fff', fontWeight: '800' },
  listSub: { color: '#b5b5c0', marginTop: 2 },
  emptyText: { color: '#b5b5c0', padding: 12 },
  picked: { padding: 12, borderRadius: 12, backgroundColor: '#0f0f16', borderWidth: 1, borderColor: '#2a2a34' },
  pickedTitle: { color: '#fff', fontWeight: '900' },
  pickedSub: { color: '#b5b5c0', marginTop: 2 },
  pickedClear: { color: '#ffb3b3', marginTop: 8, fontWeight: '800' },
  saveBtn: { marginTop: 18, borderRadius: 12, paddingVertical: 14, alignItems: 'center', backgroundColor: '#1f3fff' },
  saveBtnText: { color: '#fff', fontWeight: '800' },
  dangerBtn: {
    marginTop: 12,
    borderRadius: 12,
    paddingVertical: 14,
    alignItems: 'center',
    backgroundColor: '#2a1212',
    borderWidth: 1,
    borderColor: '#5a2222',
  },
  dangerBtnText: { color: '#ffb3b3', fontWeight: '900' },
});
