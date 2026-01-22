// app/(tabs)/carriers/index.tsx
import { useRouter } from 'expo-router';
import React, { useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  RefreshControl,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { AppHeader } from '@/components/AppHeader';
import { supabase } from '@/lib/supabase';
import { useIsMountedRef } from '@/lib/utils/react';

type CarrierRow = {
  id: string;
  name: string | null;
  mc_number: string | null;
  dot_number: string | null;
  phone: string | null;
  email: string | null;
  dispatcher: string | null;
  home_city?: string | null;
  home_state?: string | null;
  equipment_type: string | null;
  preferred_lanes: string | null;
  notes: string | null;
  created_at?: string | null;

  score?: number | null;
  grade?: string | null;
};

type CarrierScoreRow = {
  carrier_id: string;
  score: number | null;
  grade: string | null;
};

export default function CarriersIndexScreen() {
  const router = useRouter();
  const mountedRef = useIsMountedRef();
  const [carriers, setCarriers] = useState<CarrierRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [search, setSearch] = useState('');

  const fetchCarriers = async () => {
    try {
      if (!refreshing) setLoading(true);

      const { data: sessionData, error: sessionError } = await supabase.auth.getSession();
      if (sessionError) {
        console.error('getSession error:', sessionError);
        if (mountedRef.current) setCarriers([]);
        return;
      }

      const userId = sessionData.session?.user?.id;
      if (!userId) {
        if (mountedRef.current) setCarriers([]);
        return;
      }

      const { data: carrierRows, error: carrierErr } = await supabase
        .from('carriers')
        .select(
          'id,name,mc_number,dot_number,phone,email,dispatcher,home_city,home_state,equipment_type,preferred_lanes,notes,created_at'
        )
        .eq('user_id', userId)
        .order('created_at', { ascending: false });

      if (carrierErr) {
        console.error('fetchCarriers(carriers) error:', carrierErr);
        if (mountedRef.current) setCarriers([]);
        return;
      }

      const base = (carrierRows ?? []) as CarrierRow[];

      const ids = base.map((c) => c.id).filter(Boolean);
      let scoreMap: Record<string, CarrierScoreRow> = {};

      if (ids.length) {
        const { data: scoreRows, error: scoreErr } = await supabase
          .from('carrier_scores')
          .select('carrier_id,score,grade')
          .eq('user_id', userId)
          .in('carrier_id', ids);

        if (!scoreErr) {
          (scoreRows ?? []).forEach((r: any) => {
            scoreMap[String(r.carrier_id)] = {
              carrier_id: String(r.carrier_id),
              score: r.score != null ? Number(r.score) : null,
              grade: r.grade ?? null,
            };
          });
        }
      }

      const merged = base.map((c) => {
        const s = scoreMap[c.id];
        return { ...c, score: s?.score ?? null, grade: s?.grade ?? null };
      });

      if (mountedRef.current) setCarriers(merged);
    } finally {
      if (mountedRef.current) setLoading(false);
      if (mountedRef.current) setRefreshing(false);
    }
  };

  useEffect(() => {
    fetchCarriers();
  }, []);

  const onRefresh = () => {
    setRefreshing(true);
    fetchCarriers();
  };

  const filtered = useMemo(() => {
    if (!search.trim()) return carriers;
    const q = search.toLowerCase();

    return carriers.filter((c) =>
      [
        c.name,
        c.mc_number,
        c.dot_number,
        c.dispatcher,
        c.home_city,
        c.home_state,
        c.phone,
        c.email,
        c.preferred_lanes,
        c.equipment_type,
        c.notes,
        c.grade,
        c.score != null ? String(c.score) : null,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase()
        .includes(q)
    );
  }, [carriers, search]);

  const scoreTone = (score?: number | null) => {
    if (score == null) return 'neutral';
    if (score >= 80) return 'good';
    if (score >= 60) return 'ok';
    return 'bad';
  };

  const renderRow = ({ item }: { item: CarrierRow }) => {
    const title = item.name || 'Unnamed carrier';
    const line1 = [item.dispatcher, item.phone].filter(Boolean).join(' • ');
    const line2 = [item.preferred_lanes, item.equipment_type].filter(Boolean).join(' • ');

    const tone = scoreTone(item.score);
    const pillStyle =
      tone === 'good'
        ? styles.scorePillGood
        : tone === 'ok'
        ? styles.scorePillOk
        : tone === 'bad'
        ? styles.scorePillBad
        : styles.scorePillNeutral;

    const scoreLabel =
      item.score == null
        ? 'Score —'
        : `Score ${Math.round(item.score)}${item.grade ? ` • ${item.grade}` : ''}`;

    return (
      <TouchableOpacity
        style={styles.row}
        onPress={() =>
          router.push({
            pathname: '/(tabs)/carriers/[id]' as any,
            params: { id: item.id },
          })
        }
      >
        <View style={styles.rowTop}>
          <Text style={styles.rowTitle}>{title}</Text>
          <View style={[styles.scorePill, pillStyle]}>
            <Text style={styles.scorePillText}>{scoreLabel}</Text>
          </View>
        </View>

        {!!line1 && <Text style={styles.rowSub}>{line1}</Text>}
        {!!line2 && <Text style={styles.rowSub}>{line2}</Text>}
      </TouchableOpacity>
    );
  };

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
          title="Carriers"
          subtitle="Manage your carrier partners & lanes."
          primaryActionLabel="+ New"
          onPrimaryActionPress={() => router.push('/(tabs)/carriers/new')}
          showSearch
          searchPlaceholder="Search by name, MC/DOT, contact, phone, lanes..."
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
              No carriers yet. Tap "+ New" to add your first one.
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
  rowTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  rowTitle: { fontSize: 16, fontWeight: '600', flex: 1, paddingRight: 10 },
  rowSub: { marginTop: 4, fontSize: 13, color: '#555' },

  scorePill: {
    paddingVertical: 4,
    paddingHorizontal: 8,
    borderRadius: 999,
    borderWidth: 1,
  },
  scorePillText: { fontSize: 12, fontWeight: '700' },
  scorePillGood: { backgroundColor: '#E7F8EE', borderColor: '#059669' },
  scorePillOk: { backgroundColor: '#FFF6E5', borderColor: '#f59e0b' },
  scorePillBad: { backgroundColor: '#FDE8E8', borderColor: '#b91c1c' },
  scorePillNeutral: { backgroundColor: '#fff', borderColor: '#111827' },

  emptyText: {
    textAlign: 'center',
    marginTop: 32,
    fontSize: 14,
    color: '#777',
  },
});