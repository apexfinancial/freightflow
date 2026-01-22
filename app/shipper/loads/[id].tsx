// app/shipper/load/[id].tsx
import { useLocalSearchParams, useRouter } from 'expo-router';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Linking,
  Platform,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';

import { supabase } from '../../../lib/supabase';

import { NetworkIntelligenceCard } from '../../../components/intelligence/NetworkIntelligenceCard';

type LoadRow = {
  id: string;
  reference?: string | null;

  shipper_id?: string | null;

  origin_city?: string | null;
  origin_state?: string | null;
  destination_city?: string | null;
  destination_state?: string | null;

  status?: string | null;
  pickup_date?: string | null;
  delivery_date?: string | null;

  // optional if present
  carrier_name?: string | null;
  shipper_name?: string | null;

  notes?: string | null;

  // ✅ shipper-editable fields (per RLS/trigger)
  shipper_notes?: string | null;
  delivery_instructions?: string | null;

  // Optional “tracking”
  current_lat?: number | null;
  current_lng?: number | null;
  last_location_at?: string | null;
};

type ShipperRow = { id: string; user_id: string };

const fmtCityState = (c?: string | null, s?: string | null) => {
  const a = (c || '').trim();
  const b = (s || '').trim();
  if (a && b) return `${a}, ${b}`;
  return a || b || '—';
};

const fmtDateTime = (iso?: string | null) => {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString();
};

const statusLabel = (s?: string | null) => (s ? s : 'unknown');

const clean = (v: string) => {
  const t = v.trim();
  return t.length ? t : null;
};

export default function ShipperLoadDetailScreen() {
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string }>();

  const loadId = useMemo(() => (typeof id === 'string' ? id : ''), [id]);

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const [shipperId, setShipperId] = useState<string | null>(null);
  const [load, setLoad] = useState<LoadRow | null>(null);

  // ✅ editable form state
  const [editShipperNotes, setEditShipperNotes] = useState('');
  const [editDeliveryInstructions, setEditDeliveryInstructions] = useState('');
  const [saving, setSaving] = useState(false);

  const getAuthedUserId = async (): Promise<string | null> => {
    const { data, error } = await supabase.auth.getSession();
    if (error) {
      console.error('getSession error:', error);
      return null;
    }
    return data.session?.user?.id ?? null;
  };

  const fetchShipperId = useCallback(async (): Promise<string | null> => {
    const userId = await getAuthedUserId();
    if (!userId) return null;

    const { data: shipper, error } = await supabase
      .from('shippers')
      .select('id,user_id')
      .eq('user_id', userId)
      .maybeSingle<ShipperRow>();

    if (error) {
      console.error('shipper fetch error:', error);
      return null;
    }
    return shipper?.id ?? null;
  }, []);

  const fetchLoad = useCallback(
    async (shipperIdValue: string | null) => {
      if (!loadId) return;

      const { data, error } = await supabase
        .from('loads')
        .select(
          [
            'id',
            'reference',
            'shipper_id',
            'origin_city',
            'origin_state',
            'destination_city',
            'destination_state',
            'status',
            'pickup_date',
            'delivery_date',
            'carrier_name',
            'shipper_name',
            'notes',
            // ✅ include shipper-editable fields
            'shipper_notes',
            'delivery_instructions',
            // tracking (optional)
            'current_lat',
            'current_lng',
            'last_location_at',
          ].join(',')
        )
        .eq('id', loadId)
        .maybeSingle<LoadRow>();

      if (error) {
        console.error('load fetch error:', error);
        Alert.alert('Error', 'Could not load this shipment.');
        setLoad(null);
        return;
      }

      if (!data?.id) {
        setLoad(null);
        Alert.alert('Not found', 'This load does not exist.');
        return;
      }

      // Basic authorization guard: shipper can only view their loads
      if (shipperIdValue && data.shipper_id && data.shipper_id !== shipperIdValue) {
        setLoad(null);
        Alert.alert('Access denied', 'This load is not assigned to your shipper account.');
        return;
      }

      setLoad(data);

      // ✅ hydrate edit fields from DB
      setEditShipperNotes(data.shipper_notes ?? '');
      setEditDeliveryInstructions(data.delivery_instructions ?? '');
    },
    [loadId]
  );

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const sid = await fetchShipperId();
      setShipperId(sid);

      if (!sid) {
        setLoad(null);
        Alert.alert(
          'No shipper profile found',
          'Ask your broker/admin to link this login to a shipper profile.'
        );
        return;
      }

      await fetchLoad(sid);
    } finally {
      setLoading(false);
    }
  }, [fetchLoad, fetchShipperId]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    try {
      const sid = shipperId ?? (await fetchShipperId());
      setShipperId(sid);
      await fetchLoad(sid);
    } finally {
      setRefreshing(false);
    }
  }, [fetchLoad, fetchShipperId, shipperId]);

  const openMaps = async () => {
    if (!load?.current_lat || !load?.current_lng) {
      Alert.alert('No location yet', 'This load does not have a live location update.');
      return;
    }

    const lat = load.current_lat;
    const lng = load.current_lng;
    const label = encodeURIComponent(load.reference || 'Load location');
    const url = `https://www.google.com/maps/search/?api=1&query=${lat},${lng}(${label})`;
    const can = await Linking.canOpenURL(url);
    if (!can) {
      Alert.alert('Cannot open maps', 'Your device cannot open the maps link.');
      return;
    }
    Linking.openURL(url);
  };

  const saveShipperFields = async () => {
    if (!loadId) return;
    if (saving) return;

    setSaving(true);
    try {
      const payload = {
        shipper_notes: clean(editShipperNotes),
        delivery_instructions: clean(editDeliveryInstructions),
      };

      const { error } = await supabase.from('loads').update(payload).eq('id', loadId);

      if (error) {
        console.error('shipper update error:', error);
        Alert.alert(
          'Save failed',
          error.message ||
            'Could not save. If this persists, your broker may need to enable shipper edit permissions.'
        );
        return;
      }

      Alert.alert('Saved', 'Your notes and delivery instructions were saved.');
      // refresh local load
      const sid = shipperId ?? (await fetchShipperId());
      setShipperId(sid);
      await fetchLoad(sid);
    } finally {
      setSaving(false);
    }
  };

  const hasLive = !!(load?.current_lat && load?.current_lng);

  if (loading) {
    return (
      <View style={styles.center}>
        <ActivityIndicator />
        <Text style={styles.centerText}>Loading shipment…</Text>
      </View>
    );
  }

  if (!load) {
    return (
      <View style={styles.container}>
        <View style={styles.headerRow}>
          <TouchableOpacity onPress={() => router.back()} style={styles.backBtn}>
            <Text style={styles.backText}>← Back</Text>
          </TouchableOpacity>
        </View>

        <View style={{ padding: 14 }}>
          <View style={styles.card}>
            <Text style={styles.cardTitle}>Shipment unavailable</Text>
            <Text style={styles.cardBody}>
              You may not have access, or the load was removed.
            </Text>
          </View>
        </View>
      </View>
    );
  }

  const lane = `${fmtCityState(load.origin_city, load.origin_state)} → ${fmtCityState(
    load.destination_city,
    load.destination_state
  )}`;

  return (
    <KeyboardAvoidingView
      style={styles.container}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      keyboardVerticalOffset={Platform.OS === 'ios' ? 80 : 0}
    >
      <View style={styles.headerRow}>
        <TouchableOpacity onPress={() => router.back()} style={styles.backBtn}>
          <Text style={styles.backText}>← Back</Text>
        </TouchableOpacity>
        <View style={styles.statusPill}>
          <Text style={styles.statusText}>{statusLabel(load.status)}</Text>
        </View>
      </View>

      <ScrollView
        style={{ flex: 1 }}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} />}
        contentContainerStyle={{ padding: 14, paddingBottom: 30 }}
      >
        <View style={styles.card}>
          <Text style={styles.title}>
            {load.reference?.trim() ? load.reference : 'Unnamed load'}
          </Text>
          <Text style={styles.lane}>{lane}</Text>

          <View style={styles.metaRow}>
            <Text style={styles.meta}>Pickup: {fmtDateTime(load.pickup_date)}</Text>
            <Text style={styles.meta}>Delivery: {fmtDateTime(load.delivery_date)}</Text>
          </View>

          {!!load.carrier_name?.trim() && (
            <Text style={styles.meta2}>Carrier: {load.carrier_name}</Text>
          )}

          {!!load.shipper_name?.trim() && (
            <Text style={styles.meta2}>Shipper: {load.shipper_name}</Text>
          )}
        </View>

        <View style={styles.card}>
          <Text style={styles.cardTitle}>Delivery instructions (shipper)</Text>
          <Text style={styles.cardBody}>
            Add gate codes, receiving hours, appointment requirements, dock instructions, etc.
          </Text>

          <TextInput
            value={editDeliveryInstructions}
            onChangeText={setEditDeliveryInstructions}
            placeholder="Enter delivery instructions…"
            placeholderTextColor="#6b7280"
            multiline
            style={styles.textArea}
          />
        </View>

        <View style={styles.card}>
          <Text style={styles.cardTitle}>Notes (shipper)</Text>
          <Text style={styles.cardBody}>
            Use this for any additional instructions your broker/carrier should see.
          </Text>

          <TextInput
            value={editShipperNotes}
            onChangeText={setEditShipperNotes}
            placeholder="Add notes…"
            placeholderTextColor="#6b7280"
            multiline
            style={styles.textArea}
          />

          <TouchableOpacity
            style={[styles.primaryBtn, saving && styles.disabledBtn]}
            onPress={saveShipperFields}
            disabled={saving}
            activeOpacity={0.85}
          >
            <Text style={styles.primaryBtnText}>{saving ? 'Saving…' : 'Save'}</Text>
          </TouchableOpacity>
        </View>

        <View style={styles.card}>
          <Text style={styles.cardTitle}>Live tracking</Text>
          <Text style={styles.cardBody}>
            {hasLive
              ? `Last update: ${fmtDateTime(load.last_location_at)}`
              : 'No live location updates yet.'}
          </Text>

          <TouchableOpacity
            style={[styles.outlineBtn, !hasLive && styles.disabledBtn]}
            onPress={openMaps}
            disabled={!hasLive}
            activeOpacity={0.85}
          >
            <Text style={styles.outlineBtnText}>
              {hasLive ? 'Open current location in Maps' : 'Location not available'}
            </Text>
          </TouchableOpacity>

          {hasLive && (
            <Text style={styles.smallNote}>
              Coordinates: {load.current_lat}, {load.current_lng}
            </Text>
          )}
        </View>

        {!!load.notes?.trim() && (
          <View style={styles.card}>
            <Text style={styles.cardTitle}>Broker notes</Text>
            <Text style={styles.cardBody}>{load.notes}</Text>
          </View>
        )}

        <View style={styles.card}>
          <Text style={styles.cardTitle}>Need help?</Text>
          <Text style={styles.cardBody}>
            If you need changes to dates, destination, carrier assignment, or pricing, contact your
            broker.
          </Text>
        </View>
      
              {/* =========================
                  Network Intelligence (Hybrid)
                  ========================= */}
              <NetworkIntelligenceCard load={load} />

            </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#fff' },

  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  centerText: { marginTop: 10, fontSize: 13, color: '#6b7280' },

  headerRow: {
    paddingTop: 14,
    paddingHorizontal: 14,
    paddingBottom: 8,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },

  backBtn: {
    borderWidth: 1,
    borderColor: '#e5e7eb',
    borderRadius: 12,
    paddingHorizontal: 10,
    paddingVertical: 8,
    backgroundColor: '#fff',
  },
  backText: { fontSize: 13, fontWeight: '800', color: '#111827' },

  statusPill: {
    borderWidth: 1,
    borderColor: '#e5e7eb',
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 6,
    backgroundColor: '#f9fafb',
  },
  statusText: { fontSize: 12, fontWeight: '800', color: '#111827' },

  card: {
    borderWidth: 1,
    borderColor: '#e5e7eb',
    borderRadius: 14,
    padding: 12,
    backgroundColor: '#fff',
    marginBottom: 10,
  },

  title: { fontSize: 18, fontWeight: '900', color: '#111827' },
  lane: { marginTop: 6, fontSize: 13, fontWeight: '700', color: '#111827' },

  metaRow: { marginTop: 10, flexDirection: 'row', justifyContent: 'space-between', gap: 10 },
  meta: { fontSize: 12, color: '#6b7280', flex: 1 },

  meta2: { marginTop: 8, fontSize: 12, color: '#374151' },

  cardTitle: { fontSize: 14, fontWeight: '900', color: '#111827' },
  cardBody: { marginTop: 6, fontSize: 13, color: '#374151' },

  textArea: {
    marginTop: 10,
    minHeight: 110,
    borderWidth: 1,
    borderColor: '#e5e7eb',
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
    color: '#111827',
    backgroundColor: '#fff',
    textAlignVertical: 'top',
  },

  primaryBtn: {
    marginTop: 12,
    borderRadius: 12,
    paddingVertical: 12,
    paddingHorizontal: 12,
    backgroundColor: '#111827',
    alignItems: 'center',
  },
  primaryBtnText: { color: '#fff', fontSize: 13, fontWeight: '900' },

  outlineBtn: {
    marginTop: 10,
    borderRadius: 12,
    paddingVertical: 12,
    paddingHorizontal: 12,
    borderWidth: 1,
    borderColor: '#e5e7eb',
    backgroundColor: '#fff',
    alignItems: 'center',
  },
  outlineBtnText: { color: '#111827', fontSize: 13, fontWeight: '900' },

  disabledBtn: { opacity: 0.55 },

  smallNote: { marginTop: 8, fontSize: 11, color: '#6b7280' },
});
