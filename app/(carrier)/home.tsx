import { Stack, useRouter } from 'expo-router';
import React, { useEffect, useMemo, useState } from 'react';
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
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { supabase } from '../../lib/supabase';

/* =======================
   Types
======================= */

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

/* =======================
   Helpers
======================= */

const niceStatus = (s?: string | null) =>
  (s ?? 'unknown').toLowerCase().replace(/_/g, ' ');

const cs = (c?: string | null, s?: string | null) =>
  [c, s].filter(Boolean).join(', ');

/**
 * Wraps Supabase calls so they can’t hang forever
 * (prevents infinite spinners)
 */
async function withTimeout<T>(
  p: PromiseLike<T>,
  ms: number,
  label: string
): Promise<T> {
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

/* =======================
   Screen
======================= */

export default function CarrierHomeScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [carrierId, setCarrierId] = useState<string | null>(null);
  const [loads, setLoads] = useState<LoadMini[]>([]);
  const [signingOut, setSigningOut] = useState(false);

  // Safe-area-aware padding (prevents top text being cut off)
  const headerTopPad = useMemo(() => Math.max(insets.top, 0) + 8, [insets.top]);

  /* =======================
     Data loading
  ======================= */

  const resolveCarrierId = async () => {
    const sessionRes = await withTimeout(
      supabase.auth.getSession(),
      8000,
      'auth.getSession'
    );

    const user = (sessionRes as any)?.data?.session?.user;
    if (!user) throw new Error('Not signed in');

    const cuRes = await withTimeout(
      supabase
        .from('carrier_users')
        .select('carrier_id,created_at')
        .eq('user_id', user.id)
        .order('created_at', { ascending: false })
        .limit(1) as any,
      8000,
      'carrier_users.select'
    );

    const cid = (cuRes as any)?.data?.[0]?.carrier_id ?? null;
    if (!cid) throw new Error('This account is not linked to a carrier.');
    return cid as string;
  };

  const fetchLoads = async (cid: string) => {
    const loadsRes = await withTimeout(
      supabase
        .from('loads')
        .select(
          'id,reference,status,origin_city,origin_state,destination_city,destination_state,pickup_date,delivery_date,tracking_enabled'
        )
        .eq('carrier_id', cid)
        .order('created_at', { ascending: false }) as any,
      12000,
      'loads.select(carrier)'
    );

    setLoads((loadsRes as any)?.data ?? []);
  };

  const loadAll = async () => {
    try {
      if (!refreshing) setLoading(true);

      const cid = await resolveCarrierId();
      setCarrierId(cid);

      await fetchLoads(cid);
    } catch (e: any) {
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

  /* =======================
     Sign out
  ======================= */

  const signOut = async () => {
    if (signingOut) return;

    setSigningOut(true);
    try {
      await withTimeout(supabase.auth.signOut(), 8000, 'auth.signOut');
      setLoads([]);
      setCarrierId(null);
      router.replace('/login');
    } catch (e: any) {
      Alert.alert('Sign out failed', e?.message ?? 'Could not sign out.');
    } finally {
      setSigningOut(false);
    }
  };

  /* =======================
     Render
  ======================= */

  if (loading && !refreshing) {  return (
      <View style={styles.center}>
        <ActivityIndicator />
        <Text style={styles.sub}>Loading loads…</Text>
      </View>
    );
  }

  return (
    <>
      <Stack.Screen options={{ headerShown: false }} />
      <SafeAreaView style={styles.screen} edges={['top']}>
      {/* Header */}
      <View style={[styles.header, { paddingTop: headerTopPad }]}>
        <View style={styles.headerRow}>
          <View style={{ flex: 1 }}>
            <Text style={styles.title} numberOfLines={1}>
              My Loads
            </Text>
            <Text style={styles.sub}>
              {carrierId ? `${loads.length} load${loads.length === 1 ? '' : 's'}` : ''}
            </Text>
          </View>

          {/* ✅ Always visible on main screen */}
          <TouchableOpacity
            style={[styles.signOutBtn, signingOut && { opacity: 0.6 }]}
            onPress={signOut}
            disabled={signingOut}
          >
            <Text style={styles.signOutText}>
              {signingOut ? 'Signing out…' : 'Sign out'}
            </Text>
          </TouchableOpacity>
        </View>
      </View>

      {/* Loads list */}
      <FlatList
        data={loads}
        keyExtractor={(x) => x.id}
        contentContainerStyle={{ padding: 16, paddingBottom: 32 }}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={onRefresh} />
        }
        renderItem={({ item }) => {
          const origin = cs(item.origin_city, item.origin_state) || 'Origin TBD';
          const dest =
            cs(item.destination_city, item.destination_state) || 'Destination TBD';

          return (
            <TouchableOpacity
              style={styles.card}
              onPress={() =>
                router.push({
                  pathname: '/(carrier)/loads/[id]' as any,
                  params: { id: item.id },
                })
              }
            >
              <View style={styles.rowBetween}>
                <Text style={styles.ref} numberOfLines={1}>
                  {item.reference ?? 'Load'}
                </Text>
                <Text style={styles.badge} numberOfLines={1}>
                  {niceStatus(item.status)}
                  {item.tracking_enabled ? ' • tracking' : ''}
                </Text>
              </View>

              <Text style={styles.line} numberOfLines={1}>
                {origin}
              </Text>
              <Text style={styles.line} numberOfLines={1}>
                → {dest}
              </Text>

              {item.pickup_date || item.delivery_date ? (
                <Text style={styles.meta} numberOfLines={1}>
                  {item.pickup_date ? `PU: ${item.pickup_date}` : ''}
                  {item.pickup_date && item.delivery_date ? '  •  ' : ''}
                  {item.delivery_date ? `DEL: ${item.delivery_date}` : ''}
                </Text>
              ) : null}
            </TouchableOpacity>
          );
        }}
        ListEmptyComponent={
          <Text style={styles.empty}>No loads assigned yet.</Text>
        }
      />
    </SafeAreaView>
    </>
  );
}

/* =======================
   Styles
======================= */

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#f5f5f7' },

  header: { paddingHorizontal: 16, paddingBottom: 8 },
  headerRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },

  title: { fontSize: 24, fontWeight: '900', color: '#111827' },
  sub: { marginTop: 4, fontSize: 13, color: '#6b7280' },

  signOutBtn: {
    backgroundColor: '#111827',
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 999,
  },
  signOutText: { color: '#fff', fontWeight: '900' },

  center: {
    flex: 1,
    backgroundColor: '#f5f5f7',
    justifyContent: 'center',
    alignItems: 'center',
  },

  card: {
    backgroundColor: '#fff',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#e5e5ea',
    padding: 12,
    marginBottom: 12,
  },
  rowBetween: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 10,
  },
  ref: { flex: 1, fontSize: 15, fontWeight: '900', color: '#111827' },
  badge: { fontSize: 12, fontWeight: '800', color: '#111827' },
  line: { marginTop: 6, fontSize: 13, color: '#111827' },
  meta: { marginTop: 8, fontSize: 12, color: '#6b7280' },

  empty: {
    textAlign: 'center',
    marginTop: 40,
    fontSize: 14,
    color: '#6b7280',
  },
});
