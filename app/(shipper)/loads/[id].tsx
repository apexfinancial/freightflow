import { useLocalSearchParams, useRouter } from 'expo-router';
import React, { useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Linking,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { supabase } from '../../../lib/supabase';

type LoadRow = {
  id: string;

  reference?: string | null;
  status?: string | null;

  origin?: string | null;
  destination?: string | null;

  origin_city?: string | null;
  origin_state?: string | null;
  destination_city?: string | null;
  destination_state?: string | null;

  pickup_date?: string | null;
  pickup_time?: string | null;
  delivery_date?: string | null;

  equipment_type?: string | null;
  weight_lbs?: number | null;

  tracking_enabled?: boolean | null;

  notes?: string | null;
  shipper_notes?: string | null;
  delivery_instructions?: string | null;

  created_at?: string | null;
};

type LastPing = {
  lat: number;
  lng: number;
  recorded_at: string | null;
  heading?: number | null;
  speed_mph?: number | null;
};

const isUuid = (v: string) =>
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(v);

const niceStatus = (s?: string | null) => {
  const v = (s ?? '').trim().toLowerCase();
  if (!v) return 'unknown';
  return v.replace(/_/g, ' ');
};

const cityState = (city?: string | null, st?: string | null) => [city, st].filter(Boolean).join(', ');

export default function ShipperLoadDetailScreen() {
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id?: string }>();

  const rawId = useMemo(() => (id ? String(id) : ''), [id]);
  const loadId = useMemo(() => (rawId && isUuid(rawId) ? rawId : ''), [rawId]);

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const [shipperId, setShipperId] = useState<string | null>(null);
  const [load, setLoad] = useState<LoadRow | null>(null);

  // Tracking
  const [lastPing, setLastPing] = useState<LastPing | null>(null);

  const resolveShipperId = async () => {
    const { data: sessionData, error: sessErr } = await supabase.auth.getSession();
    if (sessErr) throw sessErr;

    const user = sessionData.session?.user;
    if (!user) throw new Error('Not signed in');

    const { data, error } = await supabase
      .from('shipper_users')
      .select('shipper_id')
      .eq('user_id', user.id)
      .order('created_at', { ascending: false })
      .limit(1);

    if (error) throw error;

    const sid = (data?.[0]?.shipper_id as string | undefined) ?? null;
    if (!sid) throw new Error('This account is not linked to a shipper. Ask your broker for an invite code.');
    return sid;
  };

  const fetchLoad = async (sid: string) => {
    const { data, error } = await supabase
      .from('loads')
      .select(
        `
        id,
        reference,
        status,
        origin,
        destination,
        origin_city,
        origin_state,
        destination_city,
        destination_state,
        pickup_date,
        pickup_time,
        delivery_date,
        equipment_type,
        weight_lbs,
        tracking_enabled,
        shipper_notes,
        delivery_instructions,
        notes,
        created_at,
        shipper_id
      `
      )
      .eq('id', loadId)
      .eq('shipper_id', sid)
      .single();

    if (error) throw error;

    const { shipper_id: _ignore, ...rest } = data as any;
    setLoad(rest as LoadRow);
  };

  const fetchLastPing = async () => {
    const { data, error } = await supabase
      .from('load_tracking_pings')
      .select('lat,lng,recorded_at,heading,speed_mph')
      .eq('load_id', loadId)
      .order('recorded_at', { ascending: false })
      .limit(1);

    if (error) {
      console.error('fetchLastPing error:', error);
      setLastPing(null);
      return;
    }

    setLastPing(((data ?? [])[0] as any) ?? null);
  };

  const loadAll = async () => {
    if (!loadId) {
      setLoading(false);
      setLoad(null);
      return;
    }

    try {
      if (!refreshing) setLoading(true);

      const sid = await resolveShipperId();
      setShipperId(sid);

      await fetchLoad(sid);
      await fetchLastPing();
    } catch (e: any) {
      const msg = e?.message ?? 'Unable to load this load.';
      Alert.alert('Load', msg);
      setLoad(null);
      setLastPing(null);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  };

  useEffect(() => {
    loadAll();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loadId]);

  const onRefresh = () => {
    setRefreshing(true);
    loadAll();
  };

  if (loading && !refreshing) {
    return (
      <View style={styles.center}>
        <ActivityIndicator />
        <Text style={styles.sub}>Loading load details…</Text>
      </View>
    );
  }

  if (!load) {
    return (
      <ScrollView
        style={styles.screen}
        contentContainerStyle={{ padding: 16 }}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} />}
      >
        <View style={styles.card}>
          <Text style={styles.title}>Load not available</Text>
          <Text style={styles.sub}>This load may not exist, or it may not belong to your shipper account.</Text>

          <TouchableOpacity style={styles.btn} onPress={() => router.back()}>
            <Text style={styles.btnText}>Back</Text>
          </TouchableOpacity>
        </View>
      </ScrollView>
    );
  }

  const origin =
    cityState(load.origin_city, load.origin_state) ||
    (load.origin ? String(load.origin) : '') ||
    'Origin TBD';

  const dest =
    cityState(load.destination_city, load.destination_state) ||
    (load.destination ? String(load.destination) : '') ||
    'Destination TBD';

  const status = niceStatus(load.status);

  const instructions = load.delivery_instructions ?? load.shipper_notes ?? load.notes ?? null;

  const openInMaps = () => {
    if (!lastPing) return;
    const url = `https://www.google.com/maps?q=${lastPing.lat},${lastPing.lng}`;
    Linking.openURL(url).catch(() => {
      Alert.alert('Maps', 'Could not open maps on this device.');
    });
  };


  // =====================
  // PHASE 1 STEP 3 — Non‑blocking render
  // Core load data must exist to render the screen, but offers/timeline/docs should never block the UI.
  // (Placed here AFTER hooks so we never prevent useEffect/hydration from running.)
  // =====================
  if (!load && loading) {
    return (
      <SafeAreaView style={styles.safe} edges={['top']}>
        <View style={[styles.screen, { justifyContent: 'center', alignItems: 'center', padding: 20 }]}>
          <ActivityIndicator />
          <Text style={{ marginTop: 12, fontWeight: '800' }}>Loading load…</Text>
          <Text style={{ marginTop: 6, color: '#6b7280', textAlign: 'center' }}>
            Getting the core load details. Documents, offers, and timeline will load next.
          </Text>
        </View>
      </SafeAreaView>
    );
  }

  if (!load && !loading) {
    return (
      <SafeAreaView style={styles.safe} edges={['top']}>
        <View style={[styles.screen, { justifyContent: 'center', alignItems: 'center', padding: 20 }]}>
          <Text style={{ fontSize: 16, fontWeight: '900', marginBottom: 8 }}>Load unavailable</Text>
          <Text style={{ color: '#6b7280', textAlign: 'center', marginBottom: 16 }}>
            We couldn’t load this record right now. Try again.
          </Text>
          <Pressable
            onPress={() => fetchLoad(rawId)}
            style={{ backgroundColor: '#111827', paddingVertical: 10, paddingHorizontal: 14, borderRadius: 12 }}
          >
            <Text style={{ color: '#fff', fontWeight: '900' }}>Retry</Text>
          </Pressable>
        </View>
      </SafeAreaView>
    );
  }


  return (
    <ScrollView
      style={styles.screen}
      contentContainerStyle={{ padding: 16, paddingBottom: 32 }}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} />}
    >
      <View style={styles.headerRow}>
        <TouchableOpacity style={styles.backPill} onPress={() => router.back()}>
          <Text style={styles.backPillText}>Back</Text>
        </TouchableOpacity>

        <View style={styles.badge}>
          <Text style={styles.badgeText}>{status}</Text>
        </View>
      </View>

      <View style={styles.card}>
        <Text style={styles.title}>{load.reference ?? 'Load'}</Text>
        {!!shipperId && <Text style={styles.meta}>Shipper portal</Text>}

        <View style={styles.section}>
          <Text style={styles.sectionTitle}>Route</Text>
          <Text style={styles.line}>{origin}</Text>
          <Text style={styles.line}>→ {dest}</Text>
        </View>

        <View style={styles.section}>
          <Text style={styles.sectionTitle}>Dates</Text>
          <Text style={styles.line}>
            Pickup: <Text style={styles.strong}>{load.pickup_date ?? 'TBD'}</Text>
            {load.pickup_time ? <Text style={styles.strong}> {'  '}@ {load.pickup_time}</Text> : null}
          </Text>
          <Text style={styles.line}>
            Delivery: <Text style={styles.strong}>{load.delivery_date ?? 'TBD'}</Text>
          </Text>
        </View>

        {(load.equipment_type || typeof load.weight_lbs === 'number') ? (
          <View style={styles.section}>
            <Text style={styles.sectionTitle}>Shipment</Text>
            {load.equipment_type ? (
              <Text style={styles.line}>
                Equipment: <Text style={styles.strong}>{load.equipment_type}</Text>
              </Text>
            ) : null}
            {typeof load.weight_lbs === 'number' ? (
              <Text style={styles.line}>
                Weight: <Text style={styles.strong}>{load.weight_lbs.toLocaleString()} lbs</Text>
              </Text>
            ) : null}
          </View>
        ) : null}

        <View style={styles.section}>
          <Text style={styles.sectionTitle}>Live Tracking</Text>

          <Text style={styles.line}>
            Tracking: <Text style={styles.strong}>{load.tracking_enabled ? 'ON' : 'OFF'}</Text>
          </Text>

          {load.tracking_enabled ? (
            lastPing ? (
              <>
                <Text style={styles.line}>
                  Last ping: <Text style={styles.strong}>{lastPing.recorded_at ?? 'Unknown'}</Text>
                </Text>
                <Text style={styles.line}>
                  Location:{' '}
                  <Text style={styles.strong}>
                    {lastPing.lat.toFixed(5)}, {lastPing.lng.toFixed(5)}
                  </Text>
                </Text>

                <TouchableOpacity style={styles.mapBtn} onPress={openInMaps}>
                  <Text style={styles.mapBtnText}>Open in Maps</Text>
                </TouchableOpacity>
              </>
            ) : (
              <Text style={styles.line}>No pings yet (driver hasn’t started tracking).</Text>
            )
          ) : (
            <Text style={styles.line}>Tracking is not enabled for this load.</Text>
          )}
        </View>

        {instructions ? (
          <View style={styles.section}>
            <Text style={styles.sectionTitle}>Notes / Instructions</Text>
            <Text style={styles.note}>{instructions}</Text>
          </View>
        ) : null}
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#f5f5f7' },
  center: { flex: 1, justifyContent: 'center', alignItems: 'center', backgroundColor: '#f5f5f7' },

  headerRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 12,
  },
  backPill: {
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 10,
    backgroundColor: '#e5e5ea',
  },
  backPillText: { color: '#111827', fontWeight: '800', fontSize: 12 },

  badge: {
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderWidth: 1,
    borderColor: '#111827',
    backgroundColor: '#fff',
  },
  badgeText: { fontSize: 12, fontWeight: '900', color: '#111827' },

  card: {
    backgroundColor: '#fff',
    borderRadius: 16,
    padding: 16,
    borderWidth: 1,
    borderColor: '#e5e5ea',
  },
  title: { fontSize: 20, fontWeight: '900', color: '#111827' },
  meta: { marginTop: 4, fontSize: 12, color: '#6b7280' },
  sub: { marginTop: 8, fontSize: 13, color: '#6b7280', textAlign: 'center' },

  section: { marginTop: 16 },
  sectionTitle: { fontSize: 13, fontWeight: '900', color: '#111827', marginBottom: 6 },
  line: { fontSize: 13, color: '#111827', marginTop: 4 },
  strong: { fontWeight: '900' },

  note: {
    marginTop: 6,
    fontSize: 13,
    color: '#111827',
    lineHeight: 18,
  },

  mapBtn: {
    marginTop: 10,
    borderRadius: 12,
    backgroundColor: '#111827',
    paddingVertical: 10,
    alignItems: 'center',
  },
  mapBtnText: { color: '#fff', fontWeight: '900' },

  btn: {
    marginTop: 14,
    backgroundColor: '#111827',
    paddingVertical: 12,
    borderRadius: 12,
    alignItems: 'center',
  },
  btnText: { color: '#fff', fontWeight: '900' },
});
