import { useRouter } from 'expo-router';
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
import { supabase } from '../../lib/supabase';

type LoadRow = {
  id: string;
  reference?: string | null;
  status?: string | null;

  origin_city?: string | null;
  origin_state?: string | null;
  destination_city?: string | null;
  destination_state?: string | null;

  pickup_date?: string | null;
  delivery_date?: string | null;

  created_at?: string | null;
};

const niceStatus = (s?: string | null) => {
  const v = (s ?? '').trim().toLowerCase();
  if (!v) return 'unknown';
  return v.replace(/_/g, ' ');
};

const cityState = (city?: string | null, st?: string | null) =>
  [city, st].filter(Boolean).join(', ');

export default function ShipperHomeScreen() {
  const router = useRouter();

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const [shipperId, setShipperId] = useState<string | null>(null);
  const [loads, setLoads] = useState<LoadRow[]>([]);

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

  const fetchLoads = async (sid: string) => {
    const { data, error } = await supabase
      .from('loads')
      .select(
        'id, reference, status, origin_city, origin_state, destination_city, destination_state, pickup_date, delivery_date, created_at'
      )
      .eq('shipper_id', sid)
      .order('created_at', { ascending: false });

    if (error) throw error;

    setLoads((data ?? []) as LoadRow[]);
  };

  const loadAll = async () => {
    try {
      setLoading(true);
      const sid = await resolveShipperId();
      setShipperId(sid);
      await fetchLoads(sid);
    } catch (e: any) {
      Alert.alert('Shipper Portal', e?.message ?? 'Unable to load shipper dashboard.');
      setLoads([]);
      setShipperId(null);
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

  const headerSubtitle = useMemo(() => {
    if (!shipperId) return '';
    return `${loads.length} load${loads.length === 1 ? '' : 's'}`;
  }, [shipperId, loads.length]);

  const renderItem = ({ item }: { item: LoadRow }) => {
    const origin = cityState(item.origin_city, item.origin_state) || 'Origin TBD';
    const dest = cityState(item.destination_city, item.destination_state) || 'Destination TBD';
    const status = niceStatus(item.status);

    return (
      <TouchableOpacity
        style={styles.card}
        onPress={() => {
          // If you build shipper load detail later:
          // router.push({ pathname: '/(shipper)/loads/[id]' as any, params: { id: item.id } });

          // For now, you can simply do nothing or show a message.
          Alert.alert('Load', `Open load detail for ${item.reference ?? item.id}`);
        }}
      >
        <View style={styles.rowBetween}>
          <Text style={styles.refText}>{item.reference ?? 'Load'}</Text>
          <View style={styles.badge}>
            <Text style={styles.badgeText}>{status}</Text>
          </View>
        </View>

        <Text style={styles.routeText}>{origin}</Text>
        <Text style={styles.routeText}>→ {dest}</Text>

        {(item.pickup_date || item.delivery_date) ? (
          <Text style={styles.metaText}>
            {item.pickup_date ? `PU: ${item.pickup_date}` : ''}{item.pickup_date && item.delivery_date ? '  •  ' : ''}
            {item.delivery_date ? `DEL: ${item.delivery_date}` : ''}
          </Text>
        ) : null}
      </TouchableOpacity>
    );
  };

  if (loading && !refreshing) {
    return (
      <View style={styles.center}>
        <ActivityIndicator />
        <Text style={styles.sub}>Loading your loads…</Text>
      </View>
    );
  }

  return (
    <View style={styles.screen}>
      <View style={styles.header}>
        <Text style={styles.title}>My Loads</Text>
        <Text style={styles.sub}>{headerSubtitle}</Text>
      </View>

      <FlatList
        data={loads}
        keyExtractor={(x) => x.id}
        renderItem={renderItem}
        contentContainerStyle={{ padding: 16, paddingBottom: 32 }}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} />}
        ListEmptyComponent={
          <Text style={styles.empty}>No loads yet. Your broker will assign loads to your shipper profile.</Text>
        }
      />
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#f5f5f7' },
  header: { paddingTop: 18, paddingHorizontal: 16, paddingBottom: 8 },
  title: { fontSize: 24, fontWeight: '900', color: '#111827' },
  sub: { marginTop: 4, fontSize: 13, color: '#6b7280' },

  center: { flex: 1, justifyContent: 'center', alignItems: 'center', backgroundColor: '#f5f5f7' },

  card: {
    backgroundColor: '#fff',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#e5e5ea',
    padding: 12,
    marginBottom: 12,
  },
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },

  refText: { fontSize: 15, fontWeight: '800', color: '#111827' },

  badge: {
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderWidth: 1,
    borderColor: '#111827',
    backgroundColor: '#fff',
  },
  badgeText: { fontSize: 12, fontWeight: '800', color: '#111827' },

  routeText: { marginTop: 6, fontSize: 13, color: '#111827' },
  metaText: { marginTop: 8, fontSize: 12, color: '#6b7280' },

  empty: { textAlign: 'center', marginTop: 40, paddingHorizontal: 24, fontSize: 14, color: '#6b7280' },
});
