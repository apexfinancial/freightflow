// app/(carrier)/loads/[id].tsx
import * as Location from 'expo-location';
import { useLocalSearchParams, useRouter } from 'expo-router';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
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
  carrier_id?: string | null;
};

const isUuid = (v: string) =>
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(v);

const cs = (city?: string | null, st?: string | null) => [city, st].filter(Boolean).join(', ');

const niceStatus = (s?: string | null) => {
  const v = (s ?? '').trim().toLowerCase();
  return v ? v.replace(/_/g, ' ') : 'unknown';
};

export default function CarrierLoadDetailScreen() {
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id?: string }>();

  const rawId = useMemo(() => (id ? String(id) : ''), [id]);
  const loadId = useMemo(() => (rawId && isUuid(rawId) ? rawId : ''), [rawId]);

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [load, setLoad] = useState<LoadRow | null>(null);

  const [trackingRunning, setTrackingRunning] = useState(false);
  const pingTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const stopTimer = () => {
    if (pingTimerRef.current) {
      clearInterval(pingTimerRef.current);
      pingTimerRef.current = null;
    }
  };

  const resolveCarrierId = async (): Promise<string> => {
    const { data: sessionData, error: sessErr } = await supabase.auth.getSession();
    if (sessErr) throw sessErr;

    const user = sessionData.session?.user;
    if (!user) throw new Error('Not signed in');

    const { data, error } = await supabase
      .from('carrier_users')
      .select('carrier_id')
      .eq('user_id', user.id)
      .order('created_at', { ascending: false })
      .limit(1);

    if (error) throw error;

    const cid = (data?.[0]?.carrier_id as string | undefined) ?? null;
    if (!cid) throw new Error('This account is not linked to a carrier.');
    return cid;
  };

  const fetchLoad = async (carrierId: string) => {
    if (!loadId) throw new Error('Invalid load id');

    const { data, error } = await supabase
      .from('loads')
      .select(
        `
        id,
        reference,
        status,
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
        carrier_id
      `
      )
      .eq('id', loadId)
      .eq('carrier_id', carrierId)
      .single();

    if (error) throw error;

    setLoad(data as any);
  };

  const loadAll = async () => {
    if (!loadId) {
      setLoading(false);
      setLoad(null);
      return;
    }

    try {
      if (!refreshing) setLoading(true);

      const carrierId = await resolveCarrierId();
      await fetchLoad(carrierId);
    } catch (e: any) {
      Alert.alert('Carrier Load', e?.message ?? 'Unable to load this load.');
      setLoad(null);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  };

  useEffect(() => {
    loadAll();
    return () => stopTimer();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loadId]);

  const onRefresh = () => {
    setRefreshing(true);
    loadAll();
  };

  const submitPingOnce = async () => {
    if (!loadId) throw new Error('Invalid load id');

    const perm = await Location.requestForegroundPermissionsAsync();
    if (perm.status !== 'granted') throw new Error('Location permission not granted.');

    const pos = await Location.getCurrentPositionAsync({
      accuracy: Location.Accuracy.Balanced,
    });

    const lat = pos.coords.latitude;
    const lng = pos.coords.longitude;

    const heading = (pos.coords.heading ?? null) as number | null;
    const speed_mps = (pos.coords.speed ?? null) as number | null;
    const speed_mph = speed_mps == null ? null : speed_mps * 2.236936;

    // This RPC must exist in Supabase:
    // submit_tracking_ping(p_load_id uuid, p_lat numeric, p_lng numeric, p_heading numeric, p_speed_mph numeric)
    const { error } = await supabase.rpc('submit_tracking_ping', {
      p_load_id: loadId,
      p_lat: lat,
      p_lng: lng,
      p_heading: heading,
      p_speed_mph: speed_mph,
    });

    if (error) throw error;
  };

  const startTracking = async () => {
    if (!load) return;

    if (!load.tracking_enabled) {
      Alert.alert('Tracking is OFF', 'Your broker has not enabled tracking for this load.');
      return;
    }

    try {
      setTrackingRunning(true);

      // Immediate ping
      await submitPingOnce();

      // Foreground ping loop (every 20 seconds)
      stopTimer();
      pingTimerRef.current = setInterval(() => {
        submitPingOnce().catch((e) => console.error('ping error:', e));
      }, 20000);

      Alert.alert('Tracking started', 'Keep the app open while tracking is running.');
    } catch (e: any) {
      setTrackingRunning(false);
      stopTimer();
      Alert.alert('Tracking failed', e?.message ?? 'Unable to start tracking.');
    }
  };

  const stopTracking = () => {
    setTrackingRunning(false);
    stopTimer();
    Alert.alert('Tracking stopped', 'Location pings stopped.');
  };

  if (loading && !refreshing) {
    return (
      <View style={styles.center}>
        <ActivityIndicator />
        <Text style={styles.sub}>Loading load…</Text>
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
          <Text style={styles.sub}>
            This load may not exist, or it may not be assigned to your carrier account.
          </Text>

          <TouchableOpacity style={styles.btn} onPress={() => router.back()}>
            <Text style={styles.btnText}>Back</Text>
          </TouchableOpacity>
        </View>
      </ScrollView>
    );
  }

  const origin = cs(load.origin_city, load.origin_state) || 'Origin TBD';
  const dest = cs(load.destination_city, load.destination_state) || 'Destination TBD';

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
          <Text style={styles.badgeText}>{niceStatus(load.status)}</Text>
        </View>
      </View>

      <View style={styles.card}>
        <Text style={styles.title}>{load.reference ?? 'Load'}</Text>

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
            Load tracking is <Text style={styles.strong}>{load.tracking_enabled ? 'ENABLED' : 'DISABLED'}</Text>
          </Text>

          {!trackingRunning ? (
            <TouchableOpacity style={styles.primaryBtn} onPress={startTracking}>
              <Text style={styles.primaryText}>Start Tracking</Text>
            </TouchableOpacity>
          ) : (
            <TouchableOpacity style={styles.stopBtn} onPress={stopTracking}>
              <Text style={styles.stopText}>Stop Tracking</Text>
            </TouchableOpacity>
          )}

          <Text style={styles.hint}>
            Foreground tracking only (while the app is open). We can add true background tracking next.
          </Text>
        </View>
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#f5f5f7' },
  center: { flex: 1, backgroundColor: '#f5f5f7', justifyContent: 'center', alignItems: 'center' },

  headerRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 },
  backPill: { borderRadius: 999, paddingHorizontal: 12, paddingVertical: 10, backgroundColor: '#e5e5ea' },
  backPillText: { fontWeight: '900', color: '#111827', fontSize: 12 },

  badge: {
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderWidth: 1,
    borderColor: '#111827',
    backgroundColor: '#fff',
  },
  badgeText: { fontSize: 12, fontWeight: '900', color: '#111827' },

  card: { backgroundColor: '#fff', borderRadius: 16, padding: 16, borderWidth: 1, borderColor: '#e5e5ea' },
  title: { fontSize: 20, fontWeight: '900', color: '#111827' },
  sub: { marginTop: 8, fontSize: 13, color: '#6b7280', textAlign: 'center' },

  section: { marginTop: 16 },
  sectionTitle: { fontSize: 13, fontWeight: '900', color: '#111827', marginBottom: 6 },
  line: { fontSize: 13, color: '#111827', marginTop: 4 },
  strong: { fontWeight: '900' },

  primaryBtn: { marginTop: 10, borderRadius: 12, backgroundColor: '#111827', paddingVertical: 12, alignItems: 'center' },
  primaryText: { color: '#fff', fontWeight: '900' },

  stopBtn: {
    marginTop: 10,
    borderRadius: 12,
    backgroundColor: '#fff',
    borderWidth: 1,
    borderColor: '#111827',
    paddingVertical: 12,
    alignItems: 'center',
  },
  stopText: { color: '#111827', fontWeight: '900' },

  hint: { marginTop: 10, fontSize: 12, color: '#6b7280' },

  btn: { marginTop: 14, backgroundColor: '#111827', paddingVertical: 12, borderRadius: 12, alignItems: 'center' },
  btnText: { color: '#fff', fontWeight: '900' },
});
