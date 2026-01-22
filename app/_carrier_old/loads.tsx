import { useRouter } from 'expo-router';
import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  FlatList,
  RefreshControl,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { supabase } from '../../lib/supabase';

type LoadMini = {
  id: string;
  reference?: string | null;
  status?: string | null;
  origin_city?: string | null;
  origin_state?: string | null;
  destination_city?: string | null;
  destination_state?: string | null;
  pickup_date?: string | null;
  delivery_date?: string | null;
  tracking_enabled?: boolean | null;
};

const niceStatus = (s?: string | null) => (s ?? 'unknown').toLowerCase().replace(/_/g, ' ');
const cs = (c?: string | null, s?: string | null) => [c, s].filter(Boolean).join(', ');

/** Works with Supabase builders (PromiseLike) */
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

export default function CarrierHomeScreen() {
  const router = useRouter();
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [carrierId, setCarrierId] = useState<string | null>(null);
  const [loads, setLoads] = useState<LoadMini[]>([]);

  const resolveCarrierId = async () => {
    console.log('[CarrierLoads] 1) getSession...');
    const sessionRes = await withTimeout(supabase.auth.getSession(), 8000, 'auth.getSession');
    const sessErr = (sessionRes as any)?.error;
    if (sessErr) throw sessErr;

    const user = (sessionRes as any)?.data?.session?.user;
    if (!user) throw new Error('Not signed in');

    console.log('[CarrierLoads] 2) carrier_users lookup...');
    const cuRes = await withTimeout(
      (supabase
        .from('carrier_users')
        .select('carrier_id,created_at')
        .eq('user_id', user.id)
        .order('created_at', { ascending: false })
        .limit(1) as any) as PromiseLike<any>,
      8000,
      'carrier_users.select'
    );

    const error = (cuRes as any)?.error;
    if (error) throw error;

    const data = (cuRes as any)?.data as any[] | null;
    const cid = (data?.[0]?.carrier_id as string | undefined) ?? null;
    if (!cid) throw new Error('This account is not linked to a carrier.');
    return cid;
  };

  const fetchLoads = async (cid: string) => {
    console.log('[CarrierLoads] 3) loads query...');
    const loadsRes = await withTimeout(
      (supabase
        .from('loads')
        .select(
          'id,reference,status,origin_city,origin_state,destination_city,destination_state,pickup_date,delivery_date,tracking_enabled'
        )
        .eq('carrier_id', cid)
        .order('created_at', { ascending: false }) as any) as PromiseLike<any>,
      12000,
      'loads.select(carrier)'
    );

    const error = (loadsRes as any)?.error;
    if (error) throw error;

    setLoads(((loadsRes as any)?.data ?? []) as LoadMini[]);
  };

  const loadAll = async () => {
    try {
      if (!refreshing) setLoading(true);

      const cid = await resolveCarrierId();
      setCarrierId(cid);

      await fetchLoads(cid);

      console.log('[CarrierLoads] 4) done');
    } catch (e: any) {
      console.error('[CarrierLoads] error:', e?.message || e);
      Alert.alert('Carrier', e?.message ?? 'Unable to load carrier loads.');
      setLoads([]);
      setCarrierId(null);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  };

  useEffect(() => {
    loadAll();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const onRefresh = () => {
    setRefreshing(true);
    loadAll();
  };

  if (loading && !refreshing) {
    return (
      <View style={styles.center}>
        <ActivityIndicator />
        <Text style={styles.sub}>Loading loads…</Text>
      </View>
    );
  }

  return (
    <View style={styles.screen}>
      <View style={styles.header}>
        <Text style={styles.title}>My Loads</Text>
        <Text style={styles.sub}>
          {carrierId ? `${loads.length} load${loads.length === 1 ? '' : 's'}` : ''}
        </Text>
      </View>

      <FlatList
        data={loads}
        keyExtractor={(x) => x.id}
        contentContainerStyle={{ padding: 16, paddingBottom: 32 }}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} />}
        renderItem={({ item }) => {
          const origin = cs(item.origin_city, item.origin_state) || 'Origin TBD';
          const dest = cs(item.destination_city, item.destination_state) || 'Destination TBD';

          return (
            <TouchableOpacity
              style={styles.card}
              onPress={() =>
                router.push({ pathname: '/(carrier)/loads/[id]' as any, params: { id: item.id } })
              }
            >
              <View style={styles.rowBetween}>
                <Text style={styles.ref}>{item.reference ?? 'Load'}</Text>
                <Text style={styles.badge}>
                  {niceStatus(item.status)}
                  {item.tracking_enabled ? ' • tracking' : ''}
                </Text>
              </View>
              <Text style={styles.line}>{origin}</Text>
              <Text style={styles.line}>→ {dest}</Text>
              {item.pickup_date || item.delivery_date ? (
                <Text style={styles.meta}>
                  {item.pickup_date ? `PU: ${item.pickup_date}` : ''}
                  {item.pickup_date && item.delivery_date ? '  •  ' : ''}
                  {item.delivery_date ? `DEL: ${item.delivery_date}` : ''}
                </Text>
              ) : null}
            </TouchableOpacity>
          );
        }}
        ListEmptyComponent={<Text style={styles.empty}>No loads assigned yet.</Text>}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#f5f5f7' },
  header: { paddingTop: 18, paddingHorizontal: 16, paddingBottom: 8 },
  title: { fontSize: 24, fontWeight: '900', color: '#111827' },
  sub: { marginTop: 4, fontSize: 13, color: '#6b7280' },
  center: { flex: 1, backgroundColor: '#f5f5f7', justifyContent: 'center', alignItems: 'center' },

  card: {
    backgroundColor: '#fff',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#e5e5ea',
    padding: 12,
    marginBottom: 12,
  },
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  ref: { fontSize: 15, fontWeight: '900', color: '#111827' },
  badge: { fontSize: 12, fontWeight: '800', color: '#111827' },
  line: { marginTop: 6, fontSize: 13, color: '#111827' },
  meta: { marginTop: 8, fontSize: 12, color: '#6b7280' },
  empty: { textAlign: 'center', marginTop: 40, fontSize: 14, color: '#6b7280' },
});
