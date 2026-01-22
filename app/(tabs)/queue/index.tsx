// app/(tabs)/queue/index.tsx
import { emitQueueChanged } from '@/lib/queueEvents';
import { supabase } from '@/lib/supabase';
import { useRouter } from 'expo-router';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, FlatList, Pressable, RefreshControl, Text, View } from 'react-native';

type ActionRow = {
  id: string;
  created_at: string;
  load_id: string;
  type: string | null;
  title: string | null;
  priority: number | null;
  due_at: string | null;
  reasons: string[] | null;
  resolved_at?: string | null;
};

function safeArr(v: any): string[] {
  if (Array.isArray(v)) return v.map((x) => String(x));
  return [];
}

function priorityLabel(p: number | null | undefined) {
  const n = Number(p);
  if (!Number.isFinite(n)) return '—';
  // Your current AI uses 1 = most important. Keep this stable.
  if (n <= 1) return 'P1';
  if (n === 2) return 'P2';
  if (n === 3) return 'P3';
  return `P${Math.min(9, Math.max(1, Math.round(n)))}`;
}

function typeLabel(t: string | null | undefined) {
  const x = String(t ?? '').trim();
  if (!x) return 'General';
  return x.replace(/_/g, ' ');
}

export default function QueueScreen() {
  const router = useRouter();
  const [rows, setRows] = useState<ActionRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const fetchQueue = useCallback(async () => {
    setError(null);
    const { data, error } = await supabase
      .from('action_queue')
      .select('id, created_at, load_id, type, title, priority, due_at, reasons, resolved_at')
      .is('resolved_at', null)
      // priority: smaller number = more urgent in your current AI outputs
      .order('priority', { ascending: true, nullsFirst: false })
      .order('created_at', { ascending: false })
      .limit(200);

    if (error) {
      setError(error.message);
      return;
    }
    setRows((data ?? []) as any);
  }, []);

  useEffect(() => {
    let mounted = true;
    (async () => {
      try {
        if (!mounted) return;
        setLoading(true);
        await fetchQueue();
      } finally {
        if (mounted) setLoading(false);
      }
    })();
    return () => {
      mounted = false;
    };
  }, [fetchQueue]);

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    try {
      await fetchQueue();
    } finally {
      setRefreshing(false);
    }
  }, [fetchQueue]);

  const resolveAction = useCallback(
    async (id: string) => {
      // Optimistic UI
      setRows((prev) => prev.filter((r) => r.id !== id));

      // Prefer RPC (if you created it); fallback to direct update
      const rpc = await supabase.rpc('resolve_action_queue_item', { p_id: id });
      if (rpc.error) {
        const upd = await supabase.from('action_queue').update({ resolved_at: new Date().toISOString() }).eq('id', id);
        if (upd.error) {
          // Rollback if needed
          await fetchQueue();
          setError(upd.error.message);
        }
      }
      emitQueueChanged();
    },
    [fetchQueue],
  );

  const goToLoad = useCallback(
    (loadId: string) => {
      // Route to /(tabs)/loads/[id]
      router.push({
        pathname: '/(tabs)/loads/[id]' as any,
        params: { id: loadId } as any,
      });
    },
    [router],
  );

  const emptyText = useMemo(() => {
    if (loading) return '';
    if (error) return '';
    return 'No open actions 🎉';
  }, [loading, error]);

  return (
    <View style={styles.screen}>
      <View style={styles.header}>
        <Text style={styles.title}>Queue</Text>
        <Text style={styles.subtitle}>Open actions across your org</Text>
      </View>

      {loading ? (
        <View style={styles.center}>
          <ActivityIndicator />
          <Text style={styles.muted}>Loading…</Text>
        </View>
      ) : null}

      {error ? (
        <View style={styles.errorBox}>
          <Text style={styles.errorTitle}>Couldn’t load queue</Text>
          <Text style={styles.errorText}>{error}</Text>
          <Pressable onPress={fetchQueue} style={styles.retryBtn}>
            <Text style={styles.retryText}>Retry</Text>
          </Pressable>
        </View>
      ) : null}

      <FlatList
        data={rows}
        keyExtractor={(item) => item.id}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} />}
        contentContainerStyle={[styles.listContent, rows.length === 0 && styles.listEmpty]}
        ListEmptyComponent={rows.length === 0 ? <Text style={styles.empty}>{emptyText}</Text> : null}
        renderItem={({ item }) => {
          const reasons = safeArr(item.reasons);
          return (
            <Pressable onPress={() => goToLoad(item.load_id)} style={styles.card}>
              <View style={styles.rowBetween}>
                <Text style={styles.pill}>{priorityLabel(item.priority)}</Text>
                <Text style={styles.type}>{typeLabel(item.type)}</Text>
              </View>

              <Text style={styles.cardTitle} numberOfLines={2}>
                {item.title || 'Untitled action'}
              </Text>

              {reasons.length ? (
                <Text style={styles.reasons} numberOfLines={3}>
                  {reasons.join(' • ')}
                </Text>
              ) : (
                <Text style={styles.reasons} numberOfLines={2}>
                  —
                </Text>
              )}

              <View style={styles.footerRow}>
                <Text style={styles.loadHint} numberOfLines={1}>
                  Load: {item.load_id}
                </Text>

                <Pressable onPress={() => resolveAction(item.id)} style={styles.resolveBtn}>
                  <Text style={styles.resolveText}>Resolve</Text>
                </Pressable>
              </View>
            </Pressable>
          );
        }}
      />
    </View>
  );
}

const styles: any = {
  screen: { flex: 1, backgroundColor: '#fff' },
  header: { paddingHorizontal: 16, paddingTop: 16, paddingBottom: 10 },
  title: { fontSize: 22, fontWeight: '700' },
  subtitle: { marginTop: 4, color: '#6b7280' },

  center: { paddingTop: 24, alignItems: 'center', gap: 8 },

  errorBox: {
    marginHorizontal: 16,
    marginBottom: 10,
    padding: 12,
    borderRadius: 12,
    backgroundColor: '#fef2f2',
    borderWidth: 1,
    borderColor: '#fecaca',
  },
  errorTitle: { fontWeight: '700', marginBottom: 4, color: '#991b1b' },
  errorText: { color: '#7f1d1d' },
  retryBtn: {
    marginTop: 10,
    alignSelf: 'flex-start',
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 10,
    backgroundColor: '#2563eb',
  },
  retryText: { color: '#fff', fontWeight: '700' },

  listContent: { paddingHorizontal: 16, paddingBottom: 24 },
  listEmpty: { flexGrow: 1, justifyContent: 'center' },
  empty: { textAlign: 'center', color: '#6b7280' },

  card: {
    padding: 12,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#e5e7eb',
    backgroundColor: '#fff',
    marginBottom: 10,
  },
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  pill: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
    backgroundColor: '#111827',
    color: '#fff',
    fontWeight: '700',
    overflow: 'hidden',
  },
  type: { color: '#6b7280', fontWeight: '600' },
  cardTitle: { marginTop: 8, fontSize: 16, fontWeight: '700', color: '#111827' },
  reasons: { marginTop: 6, color: '#374151' },
  footerRow: { marginTop: 10, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 },
  loadHint: { flex: 1, color: '#6b7280', fontSize: 12 },
  resolveBtn: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 10,
    backgroundColor: '#10b981',
  },
  resolveText: { color: '#fff', fontWeight: '800' },
};
