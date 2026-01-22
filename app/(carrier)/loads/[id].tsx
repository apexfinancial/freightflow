// app/(carrier)/loads/[id].tsx
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { supabase } from '../../../lib/supabase';

type Load = {
  id: string;
  reference?: string | null;
  status?: string | null;

  origin_city?: string | null;
  origin_state?: string | null;
  origin_zip?: string | null;

  destination_city?: string | null;
  destination_state?: string | null;
  destination_zip?: string | null;

  pickup_date?: string | null;
  delivery_date?: string | null;

  carrier_id?: string | null;

  rate?: number | null;
  distance_miles?: number | null;
  commodity?: string | null;
  weight_lbs?: number | null;

  created_at?: string | null;
  updated_at?: string | null;

  [key: string]: any;
};

type MissingDocRow = {
  doc_type?: string | null;
  type?: string | null;
  message?: string | null;
  reason?: string | null;
  blocks?: string[] | null;
  [key: string]: any;
};

const fmtCityState = (city?: string | null, state?: string | null) => {
  const c = (city || '').trim();
  const s = (state || '').trim();
  if (!c && !s) return 'TBD';
  if (c && s) return `${c}, ${s}`;
  return c || s;
};

const fmtDate = (iso?: string | null) => {
  if (!iso) return '—';
  const m = String(iso).match(/^(\d{4}-\d{2}-\d{2})/);
  return m ? m[1] : String(iso);
};

const badgeLabel = (status?: string | null) => {
  const s = (status || '').toLowerCase().trim();
  return s || 'unknown';
};

const resolveCarrierId = async (): Promise<string> => {
  const { data: sessionData, error: sessionErr } = await supabase.auth.getSession();
  if (sessionErr) throw sessionErr;

  const user = sessionData.session?.user;
  if (!user) throw new Error('Not signed in');

  // Carrier is linked via carrier_users.user_id -> carrier_id
  const { data: cuRows, error: cuErr } = await supabase
    .from('carrier_users')
    .select('carrier_id, created_at')
    .eq('user_id', user.id)
    .order('created_at', { ascending: false })
    .limit(1);

  if (cuErr) throw cuErr;

  const cid = cuRows?.[0]?.carrier_id as string | undefined;
  if (!cid) throw new Error('This account is not linked to a carrier.');
  return cid;
};

export default function CarrierLoadDetailsScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ id?: string }>();

  const loadId = useMemo(() => {
    const raw = params?.id;
    return Array.isArray(raw) ? raw[0] : raw;
  }, [params?.id]);

  const [loading, setLoading] = useState(true);
  const [signingOut, setSigningOut] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [load, setLoad] = useState<Load | null>(null);

  const [carrierId, setCarrierId] = useState<string | null>(null);
  const [missingDocs, setMissingDocs] = useState<string[]>([]);
  const [canClose, setCanClose] = useState<boolean | null>(null);
  const [actionBusy, setActionBusy] = useState(false);

  const fetchCompliance = useCallback(async (cid: string, lid: string) => {
    // can_carrier_close_load(p_carrier_id uuid, p_load_id uuid) -> boolean
    try {
      const { data, error } = await supabase.rpc('can_carrier_close_load', {
        p_carrier_id: cid,
        p_load_id: lid,
      });
      if (error) throw error;
      setCanClose(Boolean(data));
    } catch {
      setCanClose(null);
    }

    // missing_docs_for_carrier(p_carrier_id, p_load_id) -> table (best effort)
    try {
      const { data, error } = await supabase.rpc('missing_docs_for_carrier', {
        p_carrier_id: cid,
        p_load_id: lid,
      });
      if (error) throw error;

      const rows = (Array.isArray(data) ? data : []) as MissingDocRow[];
      const docs = rows
        .map((r) => (r.doc_type || r.type || r.message || r.reason || '').toString().trim())
        .filter(Boolean);

      setMissingDocs(Array.from(new Set(docs)));
    } catch {
      setMissingDocs([]);
    }
  }, []);

  const fetchLoad = useCallback(async () => {
    if (!loadId) {
      setErrorMsg('Missing load id in route.');
      setLoading(false);
      return;
    }

    try {
      setLoading(true);
      setErrorMsg(null);

      const cid = await resolveCarrierId();
      setCarrierId(cid);

      /**
       * ALIGNMENT GUARANTEE:
       * Carrier list shows loads where loads.carrier_id == carrierId.
       * Details must enforce the same rule so list and details never disagree.
       */
      const { data, error } = await supabase
        .from('loads')
        .select('*')
        .eq('id', loadId)
        .eq('carrier_id', cid)
        .maybeSingle();

      if (error) throw error;

      if (!data) {
        setLoad(null);
        setErrorMsg('Load not found or no access.');
        return;
      }

      setLoad(data as Load);
      await fetchCompliance(cid, loadId);
    } catch (e: any) {
      console.error('Carrier load details error:', e?.message || e);
      setLoad(null);
      setErrorMsg(e?.message || 'Load not found or no access.');
    } finally {
      setLoading(false);
    }
  }, [fetchCompliance, loadId]);

  useEffect(() => {
    fetchLoad();
  }, [fetchLoad]);

  const onSignOut = useCallback(async () => {
    try {
      setSigningOut(true);
      await supabase.auth.signOut();
      router.replace('/login');
    } catch (e: any) {
      Alert.alert('Sign out failed', e?.message || 'Please try again.');
    } finally {
      setSigningOut(false);
    }
  }, [router]);

  const statusLower = (load?.status || '').toLowerCase().trim();

  const canAttemptDelivered = useMemo(() => {
    if (!load || !carrierId) return false;
    if (['delivered', 'invoiced'].includes(statusLower)) return false;
    if (canClose === false) return false; // policy would reject delivered if blocked
    return true;
  }, [carrierId, canClose, load, statusLower]);

  const canAttemptClose = useMemo(() => {
    if (!load || !carrierId) return false;
    if (statusLower === 'invoiced') return false;
    if (canClose === false) return false;
    return true;
  }, [carrierId, canClose, load, statusLower]);

  const doUpdateStatus = useCallback(
    async (nextStatus: 'delivered' | 'invoiced') => {
      if (!load || !carrierId) return;

      try {
        setActionBusy(true);

        const { error } = await supabase
          .from('loads')
          .update({ status: nextStatus })
          .eq('id', load.id)
          .eq('carrier_id', carrierId);

        if (error) throw error;
        await fetchLoad();
      } catch (e: any) {
        Alert.alert(
          'Action blocked',
          e?.message ||
            'This action is blocked by compliance rules or you do not have permission for this load.'
        );
      } finally {
        setActionBusy(false);
      }
    },
    [carrierId, fetchLoad, load]
  );

  const onMarkDelivered = useCallback(() => {
    if (canClose === false) {
      Alert.alert(
        'Missing documents',
        'You cannot mark this load Delivered until required documents are uploaded.'
      );
      return;
    }

    Alert.alert('Mark Delivered?', 'This will set the load status to Delivered.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Mark Delivered', onPress: () => doUpdateStatus('delivered') },
    ]);
  }, [canClose, doUpdateStatus]);

  const onCloseLoad = useCallback(() => {
    if (canClose === false) {
      Alert.alert(
        'Blocked by compliance',
        'You cannot close this load yet. Upload the missing documents first.'
      );
      return;
    }

    Alert.alert('Close load?', 'This will move the load to Invoiced/Closed state.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Close Load', onPress: () => doUpdateStatus('invoiced') },
    ]);
  }, [canClose, doUpdateStatus]);

  if (loading) {
    return (
      <SafeAreaView style={styles.safe} edges={['top']}>
        <Stack.Screen options={{ title: 'Load' }} />
        <View style={styles.center}>
          <ActivityIndicator />
          <Text style={styles.centerText}>Loading load…</Text>
        </View>
      </SafeAreaView>
    );
  }

  if (!load) {
    return (
      <SafeAreaView style={styles.safe} edges={['top']}>
        <Stack.Screen options={{ title: 'Load' }} />
        <View style={styles.center}>
          <Text style={styles.centerText}>{errorMsg || 'Load not found or no access.'}</Text>

          <Pressable onPress={() => router.back()} style={styles.backBtn}>
            <Text style={styles.btnOutlineText}>Back</Text>
          </Pressable>

          <Pressable
            onPress={onSignOut}
            disabled={signingOut}
            style={[styles.signOutBtn, signingOut && styles.btnDisabled]}
          >
            <Text style={styles.signOutText}>{signingOut ? 'Signing out…' : 'Sign out'}</Text>
          </Pressable>
        </View>
      </SafeAreaView>
    );
  }

  const origin = fmtCityState(load.origin_city, load.origin_state);
  const dest = fmtCityState(load.destination_city, load.destination_state);
  const showComplianceBlock = canClose === false || missingDocs.length > 0;

  return (
    <SafeAreaView style={styles.safe} edges={['top']}>
      <Stack.Screen
        options={{
          title: 'Load',
          headerLeft: () => (
            <Pressable onPress={() => router.back()} style={styles.headerPill}>
              <Text style={styles.headerPillText}>My Loads</Text>
            </Pressable>
          ),
          headerRight: () => (
            <Pressable onPress={onSignOut} disabled={signingOut} style={styles.headerPillDark}>
              <Text style={styles.headerPillDarkText}>{signingOut ? '…' : 'Sign out'}</Text>
            </Pressable>
          ),
        }}
      />

      <ScrollView contentContainerStyle={styles.container}>
        {showComplianceBlock && (
          <View style={styles.bannerWarn}>
            <Text style={styles.bannerTitle}>Action blocked</Text>
            <Text style={styles.bannerText}>
              Some actions are blocked until required documents are uploaded.
            </Text>

            {missingDocs.length > 0 && (
              <View style={{ marginTop: 10 }}>
                <Text style={styles.bannerSubTitle}>Missing:</Text>
                {missingDocs.slice(0, 6).map((d) => (
                  <Text key={d} style={styles.bannerBullet}>
                    • {d}
                  </Text>
                ))}
                {missingDocs.length > 6 && (
                  <Text style={styles.bannerBullet}>• +{missingDocs.length - 6} more…</Text>
                )}
              </View>
            )}

            {canClose === false && (
              <Text style={[styles.bannerText, { marginTop: 10 }]}>
                Close/Delivered is currently blocked by compliance rules.
              </Text>
            )}
          </View>
        )}

        <View style={styles.card}>
          <View style={styles.rowBetween}>
            <View style={{ flex: 1 }}>
              <Text style={styles.h1}>{load.reference || load.id.slice(0, 6)}</Text>
              <Text style={styles.sub}>{origin}</Text>
              <Text style={styles.subArrow}>→ {dest}</Text>
              <Text style={styles.meta}>
                PU: {fmtDate(load.pickup_date)} • DEL: {fmtDate(load.delivery_date)}
              </Text>
            </View>

            <View style={styles.badge}>
              <Text style={styles.badgeText}>{badgeLabel(load.status)}</Text>
            </View>
          </View>
        </View>

        <View style={styles.card}>
          <Text style={styles.sectionTitle}>Summary</Text>

          <KV label="Load ID" value={load.id} />
          <KV label="Status" value={load.status || '—'} />
          <KV label="Origin" value={origin} />
          <KV label="Destination" value={dest} />
          <KV label="Pickup" value={fmtDate(load.pickup_date)} />
          <KV label="Delivery" value={fmtDate(load.delivery_date)} />

          {typeof load.rate !== 'undefined' && (
            <KV label="Rate" value={load.rate == null ? '—' : `$${Number(load.rate).toLocaleString()}`} />
          )}
          {typeof load.distance_miles !== 'undefined' && (
            <KV
              label="Miles"
              value={load.distance_miles == null ? '—' : `${Number(load.distance_miles).toLocaleString()} mi`}
            />
          )}
          {typeof load.commodity !== 'undefined' && <KV label="Commodity" value={load.commodity || '—'} />}
          {typeof load.weight_lbs !== 'undefined' && (
            <KV
              label="Weight"
              value={load.weight_lbs == null ? '—' : `${Number(load.weight_lbs).toLocaleString()} lbs`}
            />
          )}
        </View>

        <View style={styles.card}>
          <Text style={styles.sectionTitle}>Next actions</Text>

          <Pressable
            onPress={fetchLoad}
            style={[styles.btnOutlineWide, actionBusy && styles.btnDisabled]}
            disabled={actionBusy}
          >
            <Text style={styles.btnOutlineText}>Refresh</Text>
          </Pressable>

          <View style={styles.actionsRow}>
            <Pressable
              onPress={onMarkDelivered}
              disabled={!canAttemptDelivered || actionBusy}
              style={[
                styles.btnPrimary,
                (!canAttemptDelivered || actionBusy) && styles.btnDisabled,
              ]}
            >
              <Text style={styles.btnPrimaryText}>Mark Delivered</Text>
            </Pressable>

            <Pressable
              onPress={onCloseLoad}
              disabled={!canAttemptClose || actionBusy}
              style={[
                styles.btnDark,
                (!canAttemptClose || actionBusy) && styles.btnDisabled,
              ]}
            >
              <Text style={styles.btnDarkText}>Close Load</Text>
            </Pressable>
          </View>

          <Text style={styles.helpText}>
            These buttons are aligned with your RLS rules: if compliance blocks the action server-side, the UI will
            block it too (and the database will still protect you if something changes).
          </Text>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

function KV({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.kvRow}>
      <Text style={styles.kvLabel}>{label}</Text>
      <Text style={styles.kvValue} numberOfLines={2}>
        {value}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: '#f5f5f7' },
  container: { padding: 16, paddingBottom: 32 },

  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24 },
  centerText: { marginTop: 10, color: '#6e6e73', textAlign: 'center' },

  headerPill: {
    paddingVertical: 10,
    paddingHorizontal: 14,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: '#e5e5ea',
    backgroundColor: '#fff',
  },
  headerPillText: { color: '#111827', fontWeight: '800' },

  headerPillDark: {
    paddingVertical: 10,
    paddingHorizontal: 14,
    borderRadius: 999,
    backgroundColor: '#111827',
  },
  headerPillDarkText: { color: '#fff', fontWeight: '800' },

  bannerWarn: {
    backgroundColor: '#fff',
    borderRadius: 16,
    padding: 16,
    borderWidth: 1,
    borderColor: '#f59e0b',
    marginBottom: 14,
  },
  bannerTitle: { fontSize: 16, fontWeight: '900', color: '#92400e' },
  bannerSubTitle: { fontWeight: '900', color: '#92400e', marginBottom: 6 },
  bannerText: { marginTop: 6, color: '#6e6e73', lineHeight: 20, fontWeight: '700' },
  bannerBullet: { color: '#111827', fontWeight: '700', marginTop: 2 },

  card: {
    backgroundColor: '#fff',
    borderRadius: 16,
    padding: 16,
    borderWidth: 1,
    borderColor: '#e5e5ea',
    marginBottom: 14,
  },

  rowBetween: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12 },

  h1: { fontSize: 22, fontWeight: '900', color: '#111827' },
  sub: { marginTop: 8, fontSize: 16, color: '#111827', fontWeight: '700' },
  subArrow: { marginTop: 4, fontSize: 16, color: '#111827', fontWeight: '700' },
  meta: { marginTop: 10, color: '#6e6e73', fontWeight: '700' },

  badge: {
    alignSelf: 'flex-start',
    paddingVertical: 8,
    paddingHorizontal: 12,
    borderRadius: 999,
    backgroundColor: '#f0f0f2',
    borderWidth: 1,
    borderColor: '#e5e5ea',
  },
  badgeText: { fontWeight: '900', color: '#111827', textTransform: 'lowercase' },

  sectionTitle: { fontSize: 16, fontWeight: '900', color: '#111827', marginBottom: 10 },
  helpText: { marginTop: 12, color: '#6e6e73', lineHeight: 20 },

  kvRow: { flexDirection: 'row', paddingVertical: 10, borderTopWidth: 1, borderTopColor: '#f0f0f2' },
  kvLabel: { width: 90, color: '#6e6e73', fontWeight: '800' },
  kvValue: { flex: 1, color: '#111827', fontWeight: '700' },

  btnOutlineWide: {
    marginTop: 4,
    borderRadius: 12,
    paddingVertical: 14,
    borderWidth: 1,
    borderColor: '#111827',
    alignItems: 'center',
    backgroundColor: '#fff',
  },
  btnOutlineText: { color: '#111827', fontWeight: '900' },

  actionsRow: { flexDirection: 'row', gap: 10, marginTop: 12 },

  btnPrimary: {
    flex: 1,
    borderRadius: 12,
    paddingVertical: 14,
    alignItems: 'center',
    backgroundColor: '#111827',
  },
  btnPrimaryText: { color: '#fff', fontWeight: '900' },

  btnDark: {
    flex: 1,
    borderRadius: 12,
    paddingVertical: 14,
    alignItems: 'center',
    backgroundColor: '#0b1220',
  },
  btnDarkText: { color: '#fff', fontWeight: '900' },

  backBtn: {
    marginTop: 14,
    borderRadius: 12,
    paddingVertical: 14,
    paddingHorizontal: 18,
    borderWidth: 1,
    borderColor: '#111827',
    alignItems: 'center',
    backgroundColor: '#fff',
    alignSelf: 'center',
  },

  signOutBtn: {
    marginTop: 12,
    borderRadius: 12,
    paddingVertical: 14,
    paddingHorizontal: 18,
    backgroundColor: '#111827',
    alignItems: 'center',
  },
  signOutText: { color: '#fff', fontWeight: '900' },

  btnDisabled: { opacity: 0.55 },
});
