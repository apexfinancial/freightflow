// app/shipper/loads.tsx
import { useFocusEffect } from '@react-navigation/native';
import { useRouter } from 'expo-router';
import React, { useCallback, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { supabase } from '../../lib/supabase';

type LoadRow = {
  id: string;
  reference?: string | null;

  origin_city?: string | null;
  origin_state?: string | null;
  destination_city?: string | null;
  destination_state?: string | null;

  status?: string | null;

  pickup_date?: string | null;
  delivery_date?: string | null;

  carrier_name?: string | null;

  shipper_notes?: string | null;
  delivery_instructions?: string | null;
};

type ShipperRow = {
  id: string;
  user_id: string;
  name?: string | null;
  company?: string | null;
  company_name?: string | null;
};

const fmtCityState = (c?: string | null, s?: string | null) => {
  const a = (c || '').trim();
  const b = (s || '').trim();
  if (a && b) return `${a}, ${b}`;
  return a || b || '—';
};

const fmtDate = (iso?: string | null) => {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString();
};

const labelStatus = (s?: string | null) => (s ? s : 'unknown');
const hasText = (v?: string | null) => !!(v && v.trim().length);

async function withTimeout<T>(p: PromiseLike<T>, ms: number, label: string): Promise<T> {
  let t: any;
  const timeout = new Promise<never>((_, reject) => {
    t = setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms);
  });
  try {
    return (await Promise.race([Promise.resolve(p), timeout])) as T;
  } finally {
    clearTimeout(t);
  }
}

export default function ShipperLoadsScreen() {
  const router = useRouter();

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const [shipperId, setShipperId] = useState<string | null>(null);
  const [shipperLabel, setShipperLabel] = useState<string>('My Loads');

  const [loads, setLoads] = useState<LoadRow[]>([]);
  const [query, setQuery] = useState('');

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return loads;

    return loads.filter((l) => {
      const ref = (l.reference || '').toLowerCase();
      const o = fmtCityState(l.origin_city, l.origin_state).toLowerCase();
      const d = fmtCityState(l.destination_city, l.destination_state).toLowerCase();
      const st = (l.status || '').toLowerCase();
      const carr = (l.carrier_name || '').toLowerCase();

      const sn = (l.shipper_notes || '').toLowerCase();
      const di = (l.delivery_instructions || '').toLowerCase();

      return (
        ref.includes(q) ||
        o.includes(q) ||
        d.includes(q) ||
        st.includes(q) ||
        carr.includes(q) ||
        sn.includes(q) ||
        di.includes(q)
      );
    });
  }, [loads, query]);

  const getAuthedUserId = async (): Promise<string | null> => {
    console.log('[ShipperLoads] 1) getSession...');
    const sessRes = await withTimeout(supabase.auth.getSession(), 8000, 'auth.getSession');
    const err = (sessRes as any)?.error;
    if (err) {
      console.error('getSession error:', err);
      return null;
    }
    return (sessRes as any)?.data?.session?.user?.id ?? null;
  };

  const loadShipperAndLoads = useCallback(async () => {
    setLoading(true);
    try {
      const userId = await getAuthedUserId();
      if (!userId) {
        setShipperId(null);
        setLoads([]);
        Alert.alert('Not logged in', 'Please log in as a shipper.');
        return;
      }

      console.log('[ShipperLoads] 2) fetch shipper profile...');
      const shipperRes = await withTimeout(
        (supabase
          .from('shippers')
          .select('id,user_id,name,company,company_name')
          .eq('user_id', userId)
          .maybeSingle<ShipperRow>() as any) as PromiseLike<any>,
        8000,
        'shippers.select'
      );

      const shipperErr = (shipperRes as any)?.error;
      const shipper = (shipperRes as any)?.data as ShipperRow | null;

      if (shipperErr) {
        console.error('shipper fetch error:', shipperErr);
        Alert.alert('Error', 'Could not load shipper profile.');
        setShipperId(null);
        setLoads([]);
        return;
      }

      if (!shipper?.id) {
        setShipperId(null);
        setLoads([]);
        Alert.alert(
          'No shipper profile found',
          'Ask your broker/admin to create a shipper profile for this login.'
        );
        return;
      }

      setShipperId(shipper.id);
      setShipperLabel(shipper.company_name || shipper.company || shipper.name || 'My Loads');

      console.log('[ShipperLoads] 3) fetch loads...');
      const loadsRes = await withTimeout(
        (supabase
          .from('loads')
          .select(
            [
              'id',
              'reference',
              'origin_city',
              'origin_state',
              'destination_city',
              'destination_state',
              'status',
              'pickup_date',
              'delivery_date',
              'carrier_name',
              'shipper_notes',
              'delivery_instructions',
            ].join(',')
          )
          .eq('shipper_id', shipper.id)
          .order('pickup_date', { ascending: true })
          .returns<LoadRow[]>() as any) as PromiseLike<any>,
        12000,
        'loads.select(shipper)'
      );

      const loadsErr = (loadsRes as any)?.error;
      const loadRows = ((loadsRes as any)?.data ?? []) as LoadRow[];

      if (loadsErr) {
        console.error('loads fetch error:', loadsErr);
        Alert.alert('Error', 'Could not load your loads.');
        setLoads([]);
        return;
      }

      setLoads(loadRows || []);
      console.log('[ShipperLoads] 4) done');
    } catch (e: any) {
      console.error('[ShipperLoads] error:', e?.message || e);
      Alert.alert('Error', e?.message || 'Could not load your loads.');
      setLoads([]);
      setShipperId(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      loadShipperAndLoads();
    }, [loadShipperAndLoads])
  );

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    try {
      await loadShipperAndLoads();
    } finally {
      setRefreshing(false);
    }
  }, [loadShipperAndLoads]);

  const openLoad = (id: string) => {
    router.push(`/shipper/load/${id}`);
  };

  const badgeText = (l: LoadRow) => {
    const hasInstr = hasText(l.delivery_instructions);
    const hasNotes = hasText(l.shipper_notes);

    if (hasInstr && hasNotes) return 'Instructions + Notes';
    if (hasInstr) return 'Instructions';
    if (hasNotes) return 'Notes';
    return '';
  };

  return (
    <View style={styles.container}>
      <View style={styles.header}>
        <Text style={styles.title}>{shipperLabel}</Text>
        <Text style={styles.subtitle}>Track and view your shipments</Text>
      </View>

      <View style={styles.searchWrap}>
        <TextInput
          value={query}
          onChangeText={setQuery}
          placeholder="Search by reference, lane, status, carrier, notes…"
          placeholderTextColor="#6b7280"
          style={styles.search}
          autoCapitalize="none"
          autoCorrect={false}
        />
      </View>

      {loading ? (
        <View style={styles.center}>
          <ActivityIndicator />
          <Text style={styles.centerText}>Loading loads…</Text>
        </View>
      ) : (
        <ScrollView
          style={{ flex: 1 }}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} />}
          contentContainerStyle={{ padding: 14, paddingBottom: 30 }}
        >
          {!shipperId ? (
            <View style={styles.card}>
              <Text style={styles.cardTitle}>No shipper access</Text>
              <Text style={styles.cardBody}>
                This login is not linked to a shipper profile yet.
              </Text>
            </View>
          ) : filtered.length === 0 ? (
            <View style={styles.card}>
              <Text style={styles.cardTitle}>No loads found</Text>
              <Text style={styles.cardBody}>
                {query.trim() ? 'Try a different search.' : 'You don’t have any loads assigned yet.'}
              </Text>
            </View>
          ) : (
            filtered.map((l) => {
              const badge = badgeText(l);

              return (
                <TouchableOpacity
                  key={l.id}
                  onPress={() => openLoad(l.id)}
                  activeOpacity={0.85}
                  style={styles.loadCard}
                >
                  <View style={styles.rowBetween}>
                    <Text style={styles.ref}>
                      {l.reference?.trim() ? l.reference : 'Unnamed load'}
                    </Text>

                    <View style={styles.rightPills}>
                      {!!badge && (
                        <View style={styles.infoPill}>
                          <Text style={styles.infoText}>{badge}</Text>
                        </View>
                      )}

                      <View style={styles.statusPill}>
                        <Text style={styles.statusText}>{labelStatus(l.status)}</Text>
                      </View>
                    </View>
                  </View>

                  <Text style={styles.lane}>
                    {fmtCityState(l.origin_city, l.origin_state)} →{' '}
                    {fmtCityState(l.destination_city, l.destination_state)}
                  </Text>

                  <View style={styles.metaRow}>
                    <Text style={styles.meta}>Pickup: {fmtDate(l.pickup_date)}</Text>
                    <Text style={styles.meta}>Delivery: {fmtDate(l.delivery_date)}</Text>
                  </View>

                  {!!l.carrier_name?.trim() && (
                    <Text style={styles.carrier}>Carrier: {l.carrier_name}</Text>
                  )}

                  <Text style={styles.openHint}>Open →</Text>
                </TouchableOpacity>
              );
            })
          )}
        </ScrollView>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#fff' },

  header: { paddingTop: 14, paddingHorizontal: 14, paddingBottom: 8 },
  title: { fontSize: 22, fontWeight: '900', color: '#111827' },
  subtitle: { marginTop: 4, fontSize: 13, color: '#6b7280' },

  searchWrap: { paddingHorizontal: 14, paddingBottom: 8 },
  search: {
    borderWidth: 1,
    borderColor: '#e5e7eb',
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
    color: '#111827',
    backgroundColor: '#fff',
  },

  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  centerText: { marginTop: 10, fontSize: 13, color: '#6b7280' },

  card: {
    borderWidth: 1,
    borderColor: '#e5e7eb',
    borderRadius: 14,
    padding: 12,
    backgroundColor: '#fff',
  },
  cardTitle: { fontSize: 14, fontWeight: '800', color: '#111827' },
  cardBody: { marginTop: 6, fontSize: 13, color: '#374151' },

  loadCard: {
    borderWidth: 1,
    borderColor: '#e5e7eb',
    borderRadius: 14,
    padding: 12,
    backgroundColor: '#fff',
    marginBottom: 10,
  },

  rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 },

  ref: { fontSize: 15, fontWeight: '900', color: '#111827', flex: 1 },

  rightPills: { flexDirection: 'row', alignItems: 'center', gap: 8 },

  infoPill: {
    borderWidth: 1,
    borderColor: '#dbeafe',
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 5,
    backgroundColor: '#eff6ff',
  },
  infoText: { fontSize: 11, fontWeight: '900', color: '#111827' },

  statusPill: {
    borderWidth: 1,
    borderColor: '#e5e7eb',
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 5,
    backgroundColor: '#f9fafb',
  },
  statusText: { fontSize: 12, fontWeight: '800', color: '#111827' },

  lane: { marginTop: 8, fontSize: 13, fontWeight: '700', color: '#111827' },

  metaRow: { marginTop: 8, flexDirection: 'row', justifyContent: 'space-between', gap: 10 },
  meta: { fontSize: 12, color: '#6b7280' },

  carrier: { marginTop: 8, fontSize: 12, color: '#374151' },

  openHint: { marginTop: 10, fontSize: 12, fontWeight: '800', color: '#007aff' },
});
