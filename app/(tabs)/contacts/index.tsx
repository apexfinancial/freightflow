// app/(tabs)/contacts/index.tsx
import { useRouter } from 'expo-router';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Pressable,
  RefreshControl,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { supabase } from '../../../lib/supabase';

type ContactRow = {
  id: string;
  name: string | null;
  company: string | null;
  phone: string | null;
  email: string | null;
  role_category: string | null;
  is_primary: boolean | null;
  after_hours: boolean | null;
  notes: string | null;
  created_at: string;
  updated_at: string | null;
};

function formatLine(a?: string | null, b?: string | null) {
  const aa = (a || '').trim();
  const bb = (b || '').trim();
  if (aa && bb) return `${aa} • ${bb}`;
  return aa || bb || '';
}

export default function ContactsIndex() {
  const router = useRouter();
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [rows, setRows] = useState<ContactRow[]>([]);

  const emptyText = useMemo(() => {
    if (loading) return '';
    return 'No contacts yet. Add your first one.';
  }, [loading]);

  const fetchContacts = useCallback(async () => {
    const { data: session } = await supabase.auth.getSession();
    if (!session.session?.user) {
      setRows([]);
      setLoading(false);
      return;
    }

    const { data, error } = await supabase
      .from('contacts')
      .select('id,name,company,phone,email,role_category,is_primary,after_hours,notes,created_at,updated_at')
      .order('created_at', { ascending: false })
      .limit(200);

    if (error) {
      console.error('[Contacts] fetch error', error);
      Alert.alert('Contacts', error.message);
      return;
    }

    setRows((data as ContactRow[]) || []);
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        setLoading(true);
        await fetchContacts();
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [fetchContacts]);

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    try {
      await fetchContacts();
    } finally {
      setRefreshing(false);
    }
  }, [fetchContacts]);

  const renderItem = useCallback(({ item }: { item: ContactRow }) => {
    return (
      <View style={styles.card}>
        <View style={styles.nameRow}>
          <Text style={styles.name}>{item.name || 'Untitled contact'}</Text>
          {item.is_primary ? <Text style={styles.badge}>Primary</Text> : null}
          {item.after_hours ? <Text style={styles.badgeAlt}>After hours</Text> : null}
        </View>
        {!!(item.role_category || formatLine(item.company, item.phone)) && (
          <Text style={styles.meta}>
            {[item.role_category, formatLine(item.company, item.phone)].filter(Boolean).join(' • ')}
          </Text>
        )}
        {!!item.email && <Text style={styles.meta}>{item.email}</Text>}
        {!!item.notes && <Text style={styles.notes}>{item.notes}</Text>}
      </View>
    );
  }, []);

  return (
    <View style={styles.container}>
      <View style={styles.headerRow}>
        <Text style={styles.headerTitle}>Contacts</Text>
        <Pressable
          onPress={() => router.push('/contacts/new')}
          style={({ pressed }) => [styles.addBtn, pressed && { opacity: 0.7 }]}
        >
          <Text style={styles.addBtnText}>+ New</Text>
        </Pressable>
      </View>

      {loading ? (
        <View style={styles.loadingWrap}>
          <ActivityIndicator />
        </View>
      ) : (
        <FlatList
          data={rows}
          keyExtractor={(it) => it.id}
          renderItem={renderItem}
          contentContainerStyle={rows.length ? styles.listContent : styles.emptyContent}
          ListEmptyComponent={<Text style={styles.emptyText}>{emptyText}</Text>}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} />}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, padding: 16 },
  headerRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 },
  headerTitle: { fontSize: 22, fontWeight: '700' },
  addBtn: { paddingHorizontal: 12, paddingVertical: 8, borderRadius: 10, borderWidth: 1 },
  addBtnText: { fontSize: 14, fontWeight: '600' },
  loadingWrap: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  listContent: { paddingBottom: 24 },
  emptyContent: { flexGrow: 1, alignItems: 'center', justifyContent: 'center' },
  emptyText: { opacity: 0.7 },
  card: { borderWidth: 1, borderRadius: 14, padding: 12, marginBottom: 10 },
  nameRow: { flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
  name: { fontSize: 16, fontWeight: '700' },
  badge: { borderWidth: 1, paddingHorizontal: 8, paddingVertical: 3, borderRadius: 999, fontSize: 12, fontWeight: '700' },
  badgeAlt: { borderWidth: 1, paddingHorizontal: 8, paddingVertical: 3, borderRadius: 999, fontSize: 12, fontWeight: '700', opacity: 0.85 },
  meta: { marginTop: 2, opacity: 0.8 },
  notes: { marginTop: 6, opacity: 0.9 },
});
