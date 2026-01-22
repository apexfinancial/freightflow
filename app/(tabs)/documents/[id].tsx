// app/(tabs)/loads/[id].tsx
import { useLocalSearchParams, useRouter } from 'expo-router';
import React, { useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { supabase } from '../../../lib/supabase';

type LoadRow = {
  id: string;
  load_number?: string | null;
  status?: string | null;
  origin_city?: string | null;
  origin_state?: string | null;
  dest_city?: string | null;
  dest_state?: string | null;
  pickup_date?: string | null;
  delivery_date?: string | null;
  rate_customer?: number | null;
  rate_carrier?: number | null;
  margin?: number | null;
  notes?: string | null;
  carrier_id?: string | null;
  shipper_id?: string | null;
};

type DocRow = {
  id: string;
  load_id?: string | null;
  title?: string | null;
  file_path?: string | null;
  doc_type?: string | null;
  created_at?: string | null;
};

const isUuid = (v: string) =>
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(v);

export default function LoadDetailScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ id?: string | string[] }>();

  // Normalize id param
  const id = useMemo(() => {
    const raw = params?.id;
    if (!raw) return '';
    if (Array.isArray(raw)) return raw[0] ?? '';
    return String(raw);
  }, [params?.id]);

  const [loading, setLoading] = useState(true);
  const [load, setLoad] = useState<LoadRow | null>(null);
  const [docsLoading, setDocsLoading] = useState(false);
  const [docs, setDocs] = useState<DocRow[]>([]);

  // ✅ Hard guard: never query DB with non-UUID IDs (like "index")
  useEffect(() => {
    if (!id) return;
    if (!isUuid(id)) {
      console.warn('Invalid load id param:', id);
      // Avoid loops: send user back to loads list
      router.replace('/(tabs)/loads');
    }
  }, [id, router]);

  const fetchLoad = async () => {
    if (!id || !isUuid(id)) return;

    setLoading(true);
    const { data, error } = await supabase
      .from('loads')
      .select('*')
      .eq('id', id)
      .single();

    if (error || !data) {
      console.error('Error loading load', error);
      Alert.alert('Error', 'Unable to load load.');
      setLoading(false);
      return;
    }

    setLoad(data as LoadRow);
    setLoading(false);
  };

  const fetchDocs = async () => {
    if (!id || !isUuid(id)) return;

    setDocsLoading(true);

    // NOTE: adjust select list to match your documents schema.
    // Using safe columns you likely have (id, load_id, title, file_path, created_at)
    const { data, error } = await supabase
      .from('documents')
      .select('id, load_id, title, file_path, created_at')
      .eq('load_id', id)
      .order('created_at', { ascending: false });

    if (error) {
      console.error('Error loading documents for load', error);
      setDocsLoading(false);
      return;
    }

    setDocs((data ?? []) as DocRow[]);
    setDocsLoading(false);
  };

  useEffect(() => {
    if (!id || !isUuid(id)) return;
    fetchLoad();
    fetchDocs();
  }, [id]);

  if (!id) {
    return (
      <View style={styles.center}>
        <Text style={styles.muted}>No load selected.</Text>
        <TouchableOpacity style={styles.primaryBtn} onPress={() => router.replace('/(tabs)/loads')}>
          <Text style={styles.primaryBtnText}>Back to Loads</Text>
        </TouchableOpacity>
      </View>
    );
  }

  if (loading || !load) {
    return (
      <View style={styles.center}>
        <ActivityIndicator />
        <Text style={styles.muted}>&nbsp;Loading load…</Text>
      </View>
    );
  }

  return (
    <ScrollView style={styles.screen} contentContainerStyle={{ padding: 16, paddingBottom: 32 }}>
      <View style={styles.card}>
        <Text style={styles.title}>Load Details</Text>
        <Text style={styles.sub}>
          {load.origin_city ?? ''} {load.origin_state ?? ''} → {load.dest_city ?? ''}{' '}
          {load.dest_state ?? ''}
        </Text>

        <View style={styles.kvRow}>
          <Text style={styles.k}>Status</Text>
          <Text style={styles.v}>{load.status ?? '—'}</Text>
        </View>

        <View style={styles.kvRow}>
          <Text style={styles.k}>Load #</Text>
          <Text style={styles.v}>{load.load_number ?? '—'}</Text>
        </View>

        <View style={styles.kvRow}>
          <Text style={styles.k}>Customer Rate</Text>
          <Text style={styles.v}>
            {typeof load.rate_customer === 'number' ? `$${load.rate_customer.toFixed(2)}` : '—'}
          </Text>
        </View>

        <View style={styles.kvRow}>
          <Text style={styles.k}>Carrier Pay</Text>
          <Text style={styles.v}>
            {typeof load.rate_carrier === 'number' ? `$${load.rate_carrier.toFixed(2)}` : '—'}
          </Text>
        </View>

        <View style={styles.kvRow}>
          <Text style={styles.k}>Margin</Text>
          <Text style={styles.v}>
            {typeof load.margin === 'number' ? `$${load.margin.toFixed(2)}` : '—'}
          </Text>
        </View>

        <TouchableOpacity
          style={[styles.primaryBtn, { marginTop: 12 }]}
          onPress={() => router.push('/(tabs)/documents/new')}
        >
          <Text style={styles.primaryBtnText}>+ Upload Document</Text>
        </TouchableOpacity>
      </View>

      <View style={styles.card}>
        <Text style={styles.title}>Documents</Text>
        {docsLoading ? (
          <View style={{ paddingVertical: 12 }}>
            <ActivityIndicator />
          </View>
        ) : docs.length === 0 ? (
          <Text style={styles.muted}>No documents attached to this load yet.</Text>
        ) : (
          docs.map(d => (
            <View key={d.id} style={styles.docRow}>
              <Text style={styles.docTitle}>{d.title || 'Document'}</Text>
              <Text style={styles.docSub} numberOfLines={1}>
                {d.file_path || '—'}
              </Text>
            </View>
          ))
        )}
      </View>

      <TouchableOpacity style={styles.secondaryBtn} onPress={() => router.replace('/(tabs)/loads')}>
        <Text style={styles.secondaryBtnText}>Back to Loads</Text>
      </TouchableOpacity>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#f5f5f7' },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 16 },
  muted: { color: '#6e6e73', marginTop: 8 },
  card: {
    backgroundColor: '#fff',
    borderRadius: 16,
    padding: 16,
    borderWidth: 1,
    borderColor: '#e5e5ea',
    marginBottom: 12,
  },
  title: { fontSize: 18, fontWeight: '700' },
  sub: { marginTop: 6, color: '#6e6e73' },
  kvRow: { flexDirection: 'row', justifyContent: 'space-between', marginTop: 10 },
  k: { color: '#6e6e73' },
  v: { fontWeight: '600' },
  primaryBtn: {
    borderRadius: 999,
    backgroundColor: '#007aff',
    paddingVertical: 12,
    alignItems: 'center',
  },
  primaryBtnText: { color: '#fff', fontWeight: '700' },
  secondaryBtn: {
    marginTop: 8,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: '#000',
    paddingVertical: 10,
    alignItems: 'center',
  },
  secondaryBtnText: { fontWeight: '600' },
  docRow: {
    marginTop: 10,
    padding: 12,
    borderRadius: 12,
    backgroundColor: '#f9f9fb',
    borderWidth: 1,
    borderColor: '#e5e5ea',
  },
  docTitle: { fontWeight: '700' },
  docSub: { marginTop: 4, color: '#6e6e73' },
});
