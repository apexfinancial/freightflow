// app/(tabs)/loads/new.tsx
import { useFocusEffect } from '@react-navigation/native';
import { useRouter } from 'expo-router';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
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
import { supabase } from '../../../lib/supabase';

type CarrierMini = { id: string; name: string | null };
type ShipperMini = {
  id: string;
  name: string | null;
  company: string | null;
  company_name?: string | null;
};

const bestShipperLabel = (s: ShipperMini) =>
  s.name || s.company || s.company_name || 'Unnamed shipper';

const clean = (v: string) => {
  const t = (v ?? '').trim();
  return t.length ? t : null;
};

const toMoney = (v: string) => {
  const n = parseFloat((v ?? '').replace(/[^0-9.]/g, ''));
  return Number.isFinite(n) ? n : 0;
};

// ✅ Must match your DB constraint values exactly
// ✅ Canonical lifecycle statuses (matches loads/[id].tsx + loads/index.tsx)
const LOAD_STATUSES = [
  'draft',
  'posted',
  'covered',
  'dispatched',
  'in_transit',
  'delivered',
  'invoiced',
  'paid',
  'cancelled',
] as const;

const DEFAULT_STATUS: (typeof LOAD_STATUSES)[number] = 'draft';

export default function NewLoadScreen() {
  const router = useRouter();

  const [reference, setReference] = useState('');
  const [origin, setOrigin] = useState('');
  const [destination, setDestination] = useState('');
  const [revenue, setRevenue] = useState('0');
  const [cost, setCost] = useState('0');
  const [pickupDate, setPickupDate] = useState('');
  const [deliveryDate, setDeliveryDate] = useState('');
  const [notes, setNotes] = useState('');

  const [carriers, setCarriers] = useState<CarrierMini[]>([]);
  const [shippers, setShippers] = useState<ShipperMini[]>([]);
  const [selectedCarrier, setSelectedCarrier] = useState<CarrierMini | null>(null);
  const [selectedShipper, setSelectedShipper] = useState<ShipperMini | null>(null);

  const [loadingLists, setLoadingLists] = useState(false);
  const [saving, setSaving] = useState(false);

  const profit = useMemo(() => {
    const r = toMoney(revenue);
    const c = toMoney(cost);
    return r - c;
  }, [revenue, cost]);

  const fetchLists = useCallback(async () => {
    try {
      setLoadingLists(true);

      // ✅ Always get session/user (prevents AuthSessionMissingError + supports RLS)
      const { data: sessionData, error: sessionError } = await supabase.auth.getSession();
      if (sessionError) {
        console.error('getSession error:', sessionError);
        return;
      }
      const userId = sessionData.session?.user?.id;
      if (!userId) {
        setCarriers([]);
        setShippers([]);
        return;
      }

      // Carriers: user scoped
      const carRes = await supabase
        .from('carriers')
        .select('id, name')
        .eq('user_id', userId)
        .order('name', { ascending: true });

      if (!carRes.error && carRes.data) {
        setCarriers(carRes.data as CarrierMini[]);
        if (selectedCarrier?.id) {
          const still = carRes.data.find((c) => c.id === selectedCarrier.id) as
            | CarrierMini
            | undefined;
          if (!still) setSelectedCarrier(null);
        }
      } else if (carRes.error) {
        console.error('fetch carriers error:', carRes.error);
      }

      // Shippers: select company_name if present; fallback if not in schema cache
      const shipRes = await supabase
        .from('shippers')
        .select('id, name, company, company_name, user_id')
        .eq('user_id', userId)
        .order('created_at', { ascending: false });

      if (!shipRes.error && shipRes.data) {
        setShippers(shipRes.data as ShipperMini[]);
        if (selectedShipper?.id) {
          const still = shipRes.data.find((s) => s.id === selectedShipper.id) as
            | ShipperMini
            | undefined;
          if (!still) setSelectedShipper(null);
        }
      } else if (shipRes.error) {
        console.error('fetch shippers error:', shipRes.error);

        const fallback = await supabase
          .from('shippers')
          .select('id, name, company, user_id')
          .eq('user_id', userId)
          .order('created_at', { ascending: false });

        if (!fallback.error && fallback.data) {
          setShippers(fallback.data as ShipperMini[]);
        } else if (fallback.error) {
          console.error('fetch shippers fallback error:', fallback.error);
        }
      }
    } finally {
      setLoadingLists(false);
    }
  }, [selectedCarrier?.id, selectedShipper?.id]);

  useEffect(() => {
    fetchLists();
  }, [fetchLists]);

  // ✅ Refresh lists when returning from /carriers/new or /shippers/new
  useFocusEffect(
    useCallback(() => {
      fetchLists();
    }, [fetchLists])
  );

  const handleSave = async () => {
    if (saving) return;

    if (!origin.trim() || !destination.trim()) {
      Alert.alert('Missing info', 'Origin and destination are required.');
      return;
    }

    try {
      setSaving(true);

      // ✅ Ensure session exists before insert (keeps behavior consistent)
      const { data: sessionData, error: sessionError } = await supabase.auth.getSession();
      if (sessionError) {
        Alert.alert('Auth Error', sessionError.message);
        return;
      }
      if (!sessionData.session?.user) {
        Alert.alert('Not signed in', 'Please sign in again and try saving the load.');
        return;
      }

      const [originCityRaw, originStateRaw] = origin.split(',').map((s) => s.trim());
      const [destCityRaw, destStateRaw] = destination.split(',').map((s) => s.trim());

      const payload: any = {
        reference: clean(reference),
        origin_city: clean(originCityRaw ?? ''),
        origin_state: clean(originStateRaw ?? ''),
        destination_city: clean(destCityRaw ?? ''),
        destination_state: clean(destStateRaw ?? ''),
        revenue: toMoney(revenue),
        cost: toMoney(cost),
        pickup_date: clean(pickupDate),
        delivery_date: clean(deliveryDate),
        notes: clean(notes),

        // ✅ FIX: Must match loads_status_check allowed values
        status: DEFAULT_STATUS,

        carrier_id: selectedCarrier?.id ?? null,
        shipper_id: selectedShipper?.id ?? null,
      };

      const { error } = await supabase.from('loads').insert(payload);

      if (error) {
        const code = (error as any)?.code ? `\n\nCode: ${(error as any).code}` : '';
        Alert.alert('Error', `${error.message}${code}`);
        return;
      }

      router.back();
    } catch (err: any) {
      console.error('Load save error', err);
      Alert.alert('Error', err?.message ?? 'Unexpected error saving load.');
    } finally {
      setSaving(false);
    }
  };

  const openNewCarrier = () => router.push('/(tabs)/carriers/new');
  const openNewShipper = () => router.push('/(tabs)/shippers/new');

  const cycleCarrier = () => {
    if (!carriers.length) return;
    const idx = carriers.findIndex((c) => c.id === selectedCarrier?.id);
    const next = carriers[(idx + 1 + carriers.length) % carriers.length];
    setSelectedCarrier(next ?? null);
  };

  const cycleShipper = () => {
    if (!shippers.length) return;
    const idx = shippers.findIndex((s) => s.id === selectedShipper?.id);
    const next = shippers[(idx + 1 + shippers.length) % shippers.length];
    setSelectedShipper(next ?? null);
  };

  return (
    <KeyboardAvoidingView
      style={{ flex: 1, backgroundColor: '#f5f5f7' }}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <ScrollView contentContainerStyle={styles.container} keyboardShouldPersistTaps="handled">
        <View style={styles.card}>
          <Text style={styles.title}>New Load</Text>
          <Text style={styles.subtitle}>
            Tie every load to a saved carrier and shipper so you never re-type details.
          </Text>

          <Text style={styles.label}>Load #</Text>
          <TextInput
            style={[styles.input, saving && styles.inputDisabled]}
            placeholder="Optional load / reference number"
            value={reference}
            onChangeText={setReference}
            editable={!saving}
          />

          <Text style={styles.sectionLabel}>Origin</Text>
          <TextInput
            style={[styles.input, saving && styles.inputDisabled]}
            placeholder="City, ST"
            value={origin}
            onChangeText={setOrigin}
            editable={!saving}
          />

          <Text style={styles.sectionLabel}>Destination</Text>
          <TextInput
            style={[styles.input, saving && styles.inputDisabled]}
            placeholder="City, ST"
            value={destination}
            onChangeText={setDestination}
            editable={!saving}
          />

          {/* Carrier select */}
          <Text style={styles.sectionLabel}>Carrier</Text>
          <TouchableOpacity style={styles.selector} onPress={cycleCarrier} disabled={saving}>
            <Text style={[styles.selectorText, selectedCarrier ? styles.selectorTextSelected : null]}>
              {selectedCarrier
                ? selectedCarrier.name || 'Unnamed carrier'
                : carriers.length
                ? loadingLists
                  ? 'Loading carriers…'
                  : 'Tap to cycle carriers'
                : 'No carriers yet – add one below'}
            </Text>
          </TouchableOpacity>
          <TouchableOpacity style={[styles.newButton, saving && styles.buttonDisabled]} onPress={openNewCarrier} disabled={saving}>
            <Text style={styles.newButtonText}>+ New Carrier</Text>
          </TouchableOpacity>

          {/* Shipper select */}
          <Text style={styles.sectionLabel}>Shipper / Customer</Text>
          <TouchableOpacity style={styles.selector} onPress={cycleShipper} disabled={saving}>
            <Text style={[styles.selectorText, selectedShipper ? styles.selectorTextSelected : null]}>
              {selectedShipper
                ? bestShipperLabel(selectedShipper)
                : shippers.length
                ? loadingLists
                  ? 'Loading shippers…'
                  : 'Tap to cycle shippers'
                : 'No shippers yet – add one below'}
            </Text>
          </TouchableOpacity>
          <TouchableOpacity style={[styles.newButton, saving && styles.buttonDisabled]} onPress={openNewShipper} disabled={saving}>
            <Text style={styles.newButtonText}>+ New Shipper</Text>
          </TouchableOpacity>

          {/* Revenue & Cost */}
          <View style={styles.row}>
            <View style={{ flex: 1, marginRight: 8 }}>
              <Text style={styles.sectionLabel}>Revenue ($)</Text>
              <TextInput
                style={[styles.input, saving && styles.inputDisabled]}
                keyboardType="decimal-pad"
                value={revenue}
                onChangeText={setRevenue}
                editable={!saving}
              />
            </View>
            <View style={{ flex: 1, marginLeft: 8 }}>
              <Text style={styles.sectionLabel}>Cost ($)</Text>
              <TextInput
                style={[styles.input, saving && styles.inputDisabled]}
                keyboardType="decimal-pad"
                value={cost}
                onChangeText={setCost}
                editable={!saving}
              />
            </View>
          </View>

          <View style={styles.profitBar}>
            <Text style={styles.profitLabel}>Estimated Profit</Text>
            <Text style={[styles.profitValue, { color: profit >= 0 ? '#0a0' : '#c00' }]}>
              ${profit.toFixed(2)}
            </Text>
          </View>

          <Text style={styles.sectionLabel}>Pickup date</Text>
          <TextInput
            style={[styles.input, saving && styles.inputDisabled]}
            placeholder="YYYY-MM-DD"
            value={pickupDate}
            onChangeText={setPickupDate}
            editable={!saving}
            autoCapitalize="none"
          />

          <Text style={styles.sectionLabel}>Delivery date</Text>
          <TextInput
            style={[styles.input, saving && styles.inputDisabled]}
            placeholder="YYYY-MM-DD"
            value={deliveryDate}
            onChangeText={setDeliveryDate}
            editable={!saving}
            autoCapitalize="none"
          />

          <Text style={styles.sectionLabel}>Notes</Text>
          <TextInput
            style={[styles.input, { height: 90, textAlignVertical: 'top' }, saving && styles.inputDisabled]}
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
              onPress={handleSave}
              disabled={saving}
            >
              <Text style={styles.saveText}>{saving ? 'Saving…' : 'Save Load'}</Text>
            </TouchableOpacity>
          </View>
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  container: { padding: 16 },
  card: {
    backgroundColor: '#ffffff',
    borderRadius: 16,
    padding: 16,
    borderWidth: 1,
    borderColor: '#e5e5ea',
  },
  title: { fontSize: 24, fontWeight: '700', marginBottom: 4 },
  subtitle: { fontSize: 13, color: '#6e6e73', marginBottom: 16 },
  label: { fontSize: 14, fontWeight: '500', marginBottom: 4 },
  sectionLabel: { fontSize: 14, fontWeight: '500', marginTop: 12, marginBottom: 4 },
  input: {
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#d2d2d7',
    paddingHorizontal: 12,
    paddingVertical: 10,
    backgroundColor: '#ffffff',
  },
  inputDisabled: { opacity: 0.7 },
  selector: {
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#d2d2d7',
    paddingHorizontal: 12,
    paddingVertical: 10,
    backgroundColor: '#ffffff',
  },
  selectorText: { color: '#8e8e93' },
  selectorTextSelected: { color: '#111' },
  newButton: {
    marginTop: 8,
    borderRadius: 999,
    backgroundColor: '#007aff',
    paddingVertical: 10,
    paddingHorizontal: 16,
    alignSelf: 'flex-start',
  },
  newButtonText: { color: '#fff', fontWeight: '600' },
  row: { flexDirection: 'row', marginTop: 12 },
  profitBar: {
    marginTop: 12,
    borderRadius: 10,
    backgroundColor: '#e6f0ff',
    paddingHorizontal: 12,
    paddingVertical: 10,
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  profitLabel: { color: '#007aff', fontWeight: '600' },
  profitValue: { fontWeight: '700' },
  footerRow: {
    flexDirection: 'row',
    marginTop: 20,
    justifyContent: 'space-between',
  },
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
  buttonDisabled: { opacity: 0.7 },
});
