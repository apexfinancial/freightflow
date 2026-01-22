// app/(tabs)/shippers/index.tsx
import { AppHeader } from '@/components/AppHeader';
import { supabase } from '@/lib/supabase';
import { useIsMountedRef } from '@/lib/utils/react';
import * as Clipboard from 'expo-clipboard';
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
import { SafeAreaView } from 'react-native-safe-area-context';

type ShipperRow = {
  id: string;
  name: string | null;
  company: string | null;
  phone: string | null;
  email: string | null;
  address: string | null;
  notes: string | null;
  created_at?: string | null;
  user_id?: string | null;
};

const bestShipperLabel = (s: ShipperRow) => s.name || s.company || 'Unnamed shipper';

export default function ShippersIndexScreen() {
  const router = useRouter();
  const mountedRef = useIsMountedRef();
  const [shippers, setShippers] = useState<ShipperRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [search, setSearch] = useState('');
  const [generatingCode, setGeneratingCode] = useState(false);

  const fetchShippers = async () => {
    try {
      if (!refreshing) setLoading(true);

      const { data: sessionData } = await supabase.auth.getSession();
      const userId = sessionData.session?.user?.id;
      if (!userId) {
        if (mountedRef.current) setShippers([]);
        return;
      }

      const { data, error } = await supabase
        .from('shippers')
        .select('id, name, company, phone, email, address, notes, created_at, user_id')
        .order('created_at', { ascending: false });

      if (error) throw error;
      if (mountedRef.current) setShippers((data ?? []) as ShipperRow[]);
    } catch (e: any) {
      Alert.alert('Error', e?.message ?? 'Failed to load shippers');
    } finally {
      if (mountedRef.current) setLoading(false);
      if (mountedRef.current) setRefreshing(false);
    }
  };

  useEffect(() => {
    fetchShippers();
  }, []);

  const onRefresh = () => {
    setRefreshing(true);
    fetchShippers();
  };

  const filtered = useMemo(() => {
    if (!search.trim()) return shippers;
    const q = search.toLowerCase();

    return shippers.filter((s) =>
      [s.name, s.company, s.phone, s.email, s.address, s.notes]
        .filter(Boolean)
        .join(' ')
        .toLowerCase()
        .includes(q)
    );
  }, [shippers, search]);

  const generateGeneralShipperCode = async () => {
    try {
      setGeneratingCode(true);

      const { data, error } = await supabase.rpc('generate_referral_code', {
        p_role: 'shipper',
      });

      if (error) throw error;

      const code = typeof data === 'string' ? data : String((data as any).code ?? data);
      await Clipboard.setStringAsync(code);

      Alert.alert('Shipper Invite Code', code);
    } catch (e: any) {
      Alert.alert('Could not generate code', e?.message ?? 'Unknown error');
    } finally {
      setGeneratingCode(false);
    }
  };

  const renderRow = ({ item }: { item: ShipperRow }) => (
    <TouchableOpacity
      style={styles.row}
      onPress={() =>
        router.push({
          pathname: '/(tabs)/shippers/[id]' as any,
          params: { id: item.id },
        })
      }
    >
      <Text style={styles.rowTitle}>{bestShipperLabel(item)}</Text>
      {!!item.email && <Text style={styles.rowSub}>{item.email}</Text>}
      {!!item.phone && <Text style={styles.rowSub}>{item.phone}</Text>}
    </TouchableOpacity>
  );

  if (loading && !refreshing) {
    return (
      <SafeAreaView style={styles.safe} edges={['top']}>
        <View style={styles.fullCenter}>
          <ActivityIndicator />
        </View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.safe} edges={['top']}>
      <View style={styles.screen}>
        <AppHeader
          title="Shippers"
          subtitle="Manage your customers & shipping locations."
          primaryActionLabel="+ New"
          onPrimaryActionPress={() => router.push('/(tabs)/shippers/new')}
          secondaryActionLabel={generatingCode ? 'Generating…' : 'Invite'}
          onSecondaryActionPress={generateGeneralShipperCode}
          showSearch
          searchPlaceholder="Search by name, company, phone, email..."
          searchValue={search}
          onChangeSearch={setSearch}
        />

        <FlatList
          data={filtered}
          keyExtractor={(item) => item.id}
          renderItem={renderRow}
          contentContainerStyle={{ padding: 16, paddingBottom: 32 }}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} />}
          ListEmptyComponent={
            <Text style={styles.emptyText}>
              No shippers yet. Tap "+ New" or use Invite to generate a code.
            </Text>
          }
        />
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: '#f5f5f7' },
  screen: { flex: 1, backgroundColor: '#f5f5f7' },
  fullCenter: { flex: 1, justifyContent: 'center', alignItems: 'center' },
  row: {
    backgroundColor: '#fff',
    borderRadius: 12,
    padding: 12,
    marginBottom: 12,
    borderWidth: 1,
    borderColor: '#e5e5ea',
  },
  rowTitle: { fontSize: 16, fontWeight: '600', color: '#111827' },
  rowSub: { marginTop: 4, fontSize: 13, color: '#555' },
  emptyText: { textAlign: 'center', marginTop: 32, fontSize: 14, color: '#777' },
});