// app/(tabs)/alerts/index.tsx
import { useFocusEffect, useRouter } from 'expo-router';
import React, { useCallback, useMemo, useState } from 'react';
import {
  ActionSheetIOS,
  ActivityIndicator,
  Alert,
  FlatList,
  Platform,
  RefreshControl,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { log } from '../../../lib/logger';
import { supabase } from '../../../lib/supabase';

// Matches your current load_alerts schema (plus payload used by SLA alerts)
type LoadAlert = {
  id: string;
  load_id: string;
  title: string | null;
  message: string;
  severity: 'low' | 'medium' | 'high' | string;
  type: string;
  created_at: string;
  is_resolved: boolean;
  resolved_at: string | null;
  payload?: any;

  // Optional load fields (returned by broker_open_alerts RPC)
  load_number?: string | null;
  status?: string | null;
  origin?: string | null;
  destination?: string | null;
  pickup_date?: string | null;     // date
  delivery_date?: string | null;   // date
};

type FilterMode = 'active' | 'resolved' | 'all';

type ViewMode = 'alerts' | 'notifications';

// Minimal in-app notification model for Phase 10.3
type FFNotification = {
  id: string;
  org_id: string;
  load_id: string | null;
  action_id: string | null;
  type: string; // e.g. 'action_created'
  title: string;
  body: string | null;
  severity: 'info' | 'warn' | 'critical' | string;
  dedupe_key: string;
  status: 'unread' | 'read' | 'archived' | string;
  created_at: string;
  read_at: string | null;
  data?: any;
};

export default function AlertsScreen() {
  const router = useRouter();

  const [alerts, setAlerts] = useState<LoadAlert[]>([]);
  const [notifications, setNotifications] = useState<FFNotification[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [resolvingId, setResolvingId] = useState<string | null>(null);
  const [runningScan, setRunningScan] = useState(false);
  const [filter, setFilter] = useState<FilterMode>('active');
  const [view, setView] = useState<ViewMode>('alerts');
  const [markingNotifId, setMarkingNotifId] = useState<string | null>(null);

  const loadAlerts = useCallback(async () => {
    try {
      setLoading(true);

      // ✅ 9.4C: Prefer server-side org-scoped RPC (avoids user_id-only coupling and keeps RLS clean)
      // Falls back to direct table read for older deployments.
      const { data: rpcData, error: rpcErr } = await supabase.rpc('broker_open_alerts', {
        p_limit: 200,
        p_type: null,
      } as any);

      if (!rpcErr && Array.isArray(rpcData)) {
        setAlerts((rpcData as LoadAlert[]) ?? []);
        return;
      }

      // Fallback: user-scoped table read (legacy)
      const {
        data: { user },
      } = await supabase.auth.getUser();
      if (!user) {
        setAlerts([]);
        return;
      }

      const { data, error } = await supabase
        .from('load_alerts')
        .select('id, load_id, title, message, severity, type, created_at, is_resolved, resolved_at, payload')
        .eq('user_id', user.id)
        .order('created_at', { ascending: false })
        .limit(200);

      if (error) {
        log.error('Alerts', 'load error', error);
        setAlerts([]);
        return;
      }

      setAlerts((data as LoadAlert[]) ?? []);
    } finally {
      setLoading(false);
    }
  }, []);

  const loadNotifications = useCallback(async () => {
    // For 10.3 we keep notifications org-scoped and lightweight.
    try {
      setLoading(true);

      // Preferred: security definer RPC (keeps RLS clean)
      const { data: rpcData, error: rpcErr } = await supabase.rpc('list_notifications', {
        p_limit: 200,
      } as any);

      if (!rpcErr && Array.isArray(rpcData)) {
        setNotifications((rpcData as FFNotification[]) ?? []);
        return;
      }

      // Fallback: direct table read (requires RLS policies on notifications)
      const { data, error } = await supabase
        .from('notifications')
        .select('id, org_id, load_id, action_id, type, title, body, severity, dedupe_key, data, status, created_at, read_at')
        .order('created_at', { ascending: false })
        .limit(200);

      if (error) {
        log.error('Alerts', 'notifications load error', error);
        setNotifications([]);
        return;
      }

      setNotifications((data as FFNotification[]) ?? []);
    } finally {
      setLoading(false);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      if (view === 'notifications') {
        loadNotifications();
      } else {
        loadAlerts();
      }
    }, [loadAlerts, loadNotifications, view])
  );

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    if (view === 'notifications') {
      await loadNotifications();
    } else {
      await loadAlerts();
    }
    setRefreshing(false);
  }, [loadAlerts, loadNotifications, view]);

  const counts = useMemo(() => {
    if (view === 'notifications') {
      const total = notifications.length;
      const resolved = notifications.filter((n) => String(n.status ?? '').toLowerCase() === 'read').length;
      const active = total - resolved;
      return { total, active, resolved };
    }
    const total = alerts.length;
    const resolved = alerts.filter((a) => !!a.is_resolved).length;
    const active = total - resolved;
    return { total, active, resolved };
  }, [alerts, notifications, view]);

  const visibleAlerts = useMemo(() => {
    if (filter === 'all') return alerts;
    if (filter === 'resolved') return alerts.filter((a) => !!a.is_resolved);
    return alerts.filter((a) => !a.is_resolved);
  }, [alerts, filter]);

  const visibleNotifications = useMemo(() => {
    const isRead = (n: FFNotification) => String(n.status ?? '').toLowerCase() === 'read';
    if (filter === 'all') return notifications;
    if (filter === 'resolved') return notifications.filter((n) => isRead(n));
    return notifications.filter((n) => !isRead(n));
  }, [notifications, filter]);

  const runSlaScan = useCallback(
    async (dryRun: boolean) => {
      if (runningScan) return;
      setRunningScan(true);
      try {
        // Your Edge Function calls public.ff_run_sla_engine hinting it expects these keys.
        const { data, error } = await supabase.functions.invoke('sla-engine', {
          body: {
            load_id: null,
            max_loads: 200,
            dry_run: dryRun,
          },
        });

        if (error) {
          log.error('Alerts', 'sla-engine invoke error', error);
          Alert.alert('SLA Scan failed', error.message ?? 'Unknown error');
          return;
        }

        // Refresh alerts after scan (non-dry-run should upsert load_alerts)
        Alert.alert('SLA Scan complete', `dry_run: ${String(dryRun)}\nRefreshing alerts...`);
        await loadAlerts();

        // Optional: return data for debugging
        if (data) log.info('Alerts', 'sla-engine result', data);
      } catch (e: any) {
        log.error('Alerts', 'sla scan unexpected error', e);
        Alert.alert('SLA Scan failed', e?.message ?? 'Unknown error');
      } finally {
        setRunningScan(false);
      }
    },
    [loadAlerts, runningScan]
  );

  const resolveAlert = useCallback(
    async (alertId: string) => {
      if (resolvingId) return;
      setResolvingId(alertId);
      try {
        const nowIso = new Date().toISOString();

        // ✅ 9.4C: Resolve via RPC so DB sets fields consistently (is_active / is_resolved / resolved_at)
        // Try a few common argument names to avoid param-name mismatches across iterations.
        const tryRpc = async (args: any) => {
          const { data, error } = await supabase.rpc('resolve_load_alert', args);
          return { data, error };
        };

        let rpcOk = false;
        let lastErr: any = null;

        for (const args of [{ p_alert_id: alertId }, { alert_id: alertId }, { id: alertId }]) {
          const { data, error } = await tryRpc(args as any);
          if (!error) {
            rpcOk = true;
            if (data) log.info('Alerts', 'resolve_load_alert result', data);
            break;
          }
          lastErr = error;
        }

        if (!rpcOk) {
          // Fallback: direct update (legacy)
          const { error } = await supabase
            .from('load_alerts')
            .update({ is_resolved: true, resolved_at: nowIso, resolved: true, is_active: false } as any)
            .eq('id', alertId);

          if (error) {
            const { error: error2 } = await supabase
              .from('load_alerts')
              .update({ is_resolved: true, resolved_at: nowIso } as any)
              .eq('id', alertId);
            if (error2) {
              log.error('Alerts', 'resolve error', error2);
              if (lastErr) log.error('Alerts', 'resolve rpc error', lastErr);
              Alert.alert('Could not resolve', error2.message ?? lastErr?.message ?? 'Unknown error');
              return;
            }
          }
        }

        setAlerts((prev) =>
          prev.map((a) => (a.id === alertId ? { ...a, is_resolved: true, resolved_at: nowIso } : a))
        );
      } finally {
        setResolvingId(null);
      }
    },
    [resolvingId]
  );

  const markNotificationRead = useCallback(
    async (notificationId: string) => {
      if (markingNotifId) return;
      setMarkingNotifId(notificationId);
      try {
        const nowIso = new Date().toISOString();

        // Prefer RPC
        const { error: rpcErr } = await supabase.rpc('mark_notification_read', {
          p_notification_id: notificationId,
        } as any);

        if (rpcErr) {
          // Fallback: direct update
          const { error } = await supabase
            .from('notifications')
            .update({ status: 'read', read_at: nowIso } as any)
            .eq('id', notificationId);
          if (error) {
            log.error('Alerts', 'mark notification read error', error);
            Alert.alert('Could not mark read', error.message ?? 'Unknown error');
            return;
          }
        }

        setNotifications((prev) =>
          prev.map((n) => (n.id === notificationId ? { ...n, status: 'read', read_at: nowIso } : n))
        );
      } finally {
        setMarkingNotifId(null);
      }
    },
    [markingNotifId]
  );

  const openLoad = useCallback(
    (loadId: string, opts?: { alertId?: string; anchor?: string; alertType?: string }) => {
      if (!loadId) return;
      router.push({
        pathname: '/(tabs)/loads/[id]',
        params: {
          id: loadId,
          from: 'alerts',
          alert_id: opts?.alertId ?? undefined,
          anchor: opts?.anchor ?? undefined,
          alertType: opts?.alertType ?? undefined,
        },
      } as any);
    },
    [router]
  );

  const openDocs = useCallback(
    (loadId: string, opts?: { alertId?: string; alertType?: string }) => {
      if (!loadId) return;
      router.push({
        pathname: '/(tabs)/documents',
        params: { load_id: loadId, from: 'alerts', alert_id: opts?.alertId ?? undefined, alertType: opts?.alertType ?? undefined },
      } as any);
    },
    [router]
  );

  const inferAnchor = useCallback((item: LoadAlert) => {
    const p = item.payload ?? {};
    const fromPayload = p?.params?.anchor ?? p?.anchor;
    if (fromPayload) return String(fromPayload);

    const t = String(item.type ?? '').toUpperCase();
    if (t === 'SLA_DOC_OVERDUE') return 'documents';
    if (t === 'LATE_PICKUP' || t === 'LATE_DELIVERY') return 'tracking';
    if (t === 'MARGIN' || t === 'LOW_MARGIN') return 'finance';
    if (t === 'COVERAGE') return 'coverage';
    return 'overview';
  }, []);

  const openSmart = useCallback(
    (item: LoadAlert) => {
      const anchor = inferAnchor(item);
      const t = String(item.type ?? '').toUpperCase();
      if (anchor === 'documents' || t === 'SLA_DOC_OVERDUE') {
        openDocs(item.load_id, { alertId: item.id, alertType: item.type });
        return;
      }
      openLoad(item.load_id, { alertId: item.id, anchor, alertType: item.type });
    },
    [inferAnchor, openDocs, openLoad]
  );

  const showActions = useCallback(
    (item: LoadAlert) => {
      const anchor = inferAnchor(item);
      const options: string[] = ['Open Load', 'Open Documents'];
      const actions: Array<() => void> = [
        () => openLoad(item.load_id, { alertId: item.id, anchor, alertType: item.type }),
        () => openDocs(item.load_id, { alertId: item.id, alertType: item.type }),
      ];

      if (!item.is_resolved) {
        options.push('Resolve');
        actions.push(() => resolveAlert(item.id));
      }

      options.push('Cancel');
      const cancelButtonIndex = options.length - 1;

      if (Platform.OS === 'ios') {
        ActionSheetIOS.showActionSheetWithOptions(
          { options, cancelButtonIndex },
          (buttonIndex) => {
            if (buttonIndex == null) return;
            if (buttonIndex === cancelButtonIndex) return;
            actions[buttonIndex]?.();
          }
        );
      } else {
        Alert.alert(
          'Alert actions',
          undefined,
          [
            { text: 'Open Load', onPress: actions[0] },
            { text: 'Open Documents', onPress: actions[1] },
            ...(item.is_resolved ? [] : [{ text: 'Resolve', onPress: actions[item.is_resolved ? 2 : 2] }]),
            { text: 'Cancel', style: 'cancel' },
          ],
          { cancelable: true }
        );
      }
    },
    [inferAnchor, openDocs, openLoad, resolveAlert]
  );

  const signOut = useCallback(async () => {
    await supabase.auth.signOut();
    router.replace('/login');
  }, [router]);

  const renderHeader = () => (
    <View style={styles.headerWrap}>
      <View style={styles.headerRow}>
        <Text style={styles.headerTitle}>
          {view === 'notifications' ? 'Notifications' : 'Alerts'} ({filter === 'active' ? counts.active : filter === 'resolved' ? counts.resolved : counts.total})
        </Text>
        <TouchableOpacity style={styles.logoutBtn} onPress={signOut}>
          <Text style={styles.logoutText}>Log out</Text>
        </TouchableOpacity>
      </View>

      {/* View toggle */}
      <View style={styles.viewToggleRow}>
        <FilterPill label="Alerts" active={view === 'alerts'} onPress={() => setView('alerts')} />
        <FilterPill label="Notifications" active={view === 'notifications'} onPress={() => setView('notifications')} />
      </View>

      {/* SLA Scan action */}
      {view === 'alerts' ? (
        <>
          <TouchableOpacity
            style={[styles.scanBtn, runningScan && styles.scanBtnDisabled]}
            disabled={runningScan}
            onPress={() => runSlaScan(false)}
          >
            <Text style={styles.scanBtnText}>{runningScan ? 'Running SLA Scan…' : 'Run SLA Scan'}</Text>
          </TouchableOpacity>
          <Text style={styles.scanHint}>Creates/updates missing-doc alerts (Rate Con / POD / Invoice).</Text>
        </>
      ) : (
        <Text style={styles.scanHint}>New notifications are created automatically from your action engine.</Text>
      )}

      {/* Filters */}
      <View style={styles.filtersRow}>
        <FilterPill label={`Active (${counts.active})`} active={filter === 'active'} onPress={() => setFilter('active')} />
        <FilterPill label={`Resolved (${counts.resolved})`} active={filter === 'resolved'} onPress={() => setFilter('resolved')} />
        <FilterPill label={`All (${counts.total})`} active={filter === 'all'} onPress={() => setFilter('all')} />
      </View>
    </View>
  );

  if (loading) {
    return (
      <SafeAreaView style={styles.container}>
        {renderHeader()}
        <View style={styles.center}>
          <ActivityIndicator />
        </View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.container}>
      <FlatList
        data={view === 'notifications' ? (visibleNotifications as any) : (visibleAlerts as any)}
        keyExtractor={(item: any) => item.id}
        ListHeaderComponent={renderHeader}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} />}
        contentContainerStyle={styles.listContent}
        ListEmptyComponent={
          <View style={styles.emptyWrap}>
            <Text style={styles.emptyTitle}>{view === 'notifications' ? 'No notifications' : 'No alerts'}</Text>
            <Text style={styles.emptyHint}>
              {view === 'notifications'
                ? 'Notifications appear automatically when your action engine creates new next actions.'
                : 'Tap “Run SLA Scan” to generate SLA missing-doc alerts.'}
            </Text>
          </View>
        }
        renderItem={({ item }) => {
          if (view === 'notifications') {
            const n = item as FFNotification;
            const sev = String(n.severity ?? '').toLowerCase();
            const sevLabel = sev ? sev.toUpperCase() : 'INFO';
            const sevStyle = sev === 'critical' ? styles.sevHigh : sev === 'warn' ? styles.sevMedium : styles.sevLow;

            const ts = n.created_at ? new Date(n.created_at) : null;
            const tsLabel = ts ? ts.toLocaleString() : '';
            const isRead = String(n.status ?? '').toLowerCase() === 'read';

            return (
              <View style={[styles.card, isRead && styles.cardResolved]}>
                <View style={styles.cardTopRow}>
                  <View style={[styles.sevPill, sevStyle]}>
                    <Text style={styles.sevText}>{sevLabel}</Text>
                  </View>
                  <Text style={styles.timeText}>{tsLabel}</Text>
                </View>

                <Text style={styles.cardTitle}>{n.title ?? 'Notification'}</Text>
                {!!n.body && <Text style={styles.cardMessage}>{n.body}</Text>}

                <View style={styles.actionsRow}>
                  {!!n.load_id ? (
                    <TouchableOpacity style={styles.actionPrimary} onPress={() => openLoad(n.load_id!, { anchor: 'overview' })}>
                      <Text style={styles.actionPrimaryText}>Open Load</Text>
                    </TouchableOpacity>
                  ) : (
                    <View style={{ flex: 1 }} />
                  )}

                  <TouchableOpacity
                    style={[styles.actionSecondary, isRead && styles.actionSecondaryDisabled]}
                    onPress={() => markNotificationRead(n.id)}
                    disabled={isRead || markingNotifId === n.id}
                  >
                    <Text style={styles.actionSecondaryText}>
                      {isRead ? 'Read' : markingNotifId === n.id ? 'Marking…' : 'Mark read'}
                    </Text>
                  </TouchableOpacity>
                </View>
              </View>
            );
          }

          const sev = (item.severity ?? '').toLowerCase();
          const sevLabel = sev === 'high' ? 'HIGH' : sev === 'medium' ? 'MEDIUM' : sev === 'low' ? 'LOW' : String(item.severity ?? '').toUpperCase();
          const sevStyle = sev === 'high' ? styles.sevHigh : sev === 'medium' ? styles.sevMedium : styles.sevLow;

          const ts = item.created_at ? new Date(item.created_at) : null;
          const tsLabel = ts ? ts.toLocaleString() : '';

          return (
            <View style={[styles.card, item.is_resolved && styles.cardResolved]}>
              <View style={styles.cardTopRow}>
                <View style={[styles.sevPill, sevStyle]}>
                  <Text style={styles.sevText}>{sevLabel}</Text>
                </View>
                <Text style={styles.timeText}>{tsLabel}</Text>
              </View>

              <Text style={styles.cardTitle}>{item.title ?? 'Alert'}</Text>
              <Text style={styles.cardMessage}>{item.message ?? ''}</Text>

              {/* ✅ 9.4C: Show load context when RPC returns load fields */}
              {!!(item.origin || item.destination || item.pickup_date || item.delivery_date || item.status || item.load_number) && (
                <View style={styles.metaWrap}>
                  {!!(item.origin || item.destination) && (
                    <Text style={styles.metaText}>
                      {(item.origin ?? '—')} → {(item.destination ?? '—')}
                    </Text>
                  )}
                  {!!(item.pickup_date || item.delivery_date) && (
                    <Text style={styles.metaText}>
                      PU: {item.pickup_date ?? '—'}  •  DEL: {item.delivery_date ?? '—'}
                    </Text>
                  )}
                  {!!(item.load_number || item.status) && (
                    <Text style={styles.metaText}>
                      Load: {item.load_number ?? item.load_id}  •  Status: {item.status ?? '—'}
                    </Text>
                  )}
                </View>
              )}
              <View style={styles.actionsRow}>
                <TouchableOpacity style={styles.actionPrimary} onPress={() => openSmart(item)}>
                  <Text style={styles.actionPrimaryText}>Open Load</Text>
                </TouchableOpacity>

                <TouchableOpacity
                  style={[styles.actionSecondary, item.is_resolved && styles.actionSecondaryDisabled]}
                  onPress={() => resolveAlert(item.id)}
                  disabled={!!item.is_resolved || resolvingId === item.id}
                >
                  <Text style={styles.actionSecondaryText}>
                    {item.is_resolved ? 'Resolved' : resolvingId === item.id ? 'Resolving…' : 'Resolve'}
                  </Text>
                </TouchableOpacity>

                <TouchableOpacity
                  style={styles.actionMore}
                  onPress={() => showActions(item)}
                  accessibilityLabel="More actions"
                >
                  <Text style={styles.actionMoreText}>⋯</Text>
                </TouchableOpacity>
              </View>
            </View>
          );
        }}
      />
    </SafeAreaView>
  );
}

function FilterPill({
  label,
  active,
  onPress,
}: {
  label: string;
  active: boolean;
  onPress: () => void;
}) {
  return (
    <TouchableOpacity style={[styles.filterPill, active && styles.filterPillActive]} onPress={onPress}>
      <Text style={[styles.filterText, active && styles.filterTextActive]}>{label}</Text>
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#f3f4f6' },
  listContent: { padding: 16, paddingBottom: 28 },

  headerWrap: { paddingHorizontal: 16, paddingTop: 10, paddingBottom: 10 },
  headerRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  headerTitle: { fontSize: 28, fontWeight: '800' },
  logoutBtn: {
    borderWidth: 1,
    borderColor: '#d1d5db',
    paddingVertical: 8,
    paddingHorizontal: 14,
    borderRadius: 999,
    backgroundColor: '#fff',
  },
  logoutText: { fontWeight: '700' },

  scanBtn: {
    marginTop: 14,
    backgroundColor: '#0f172a',
    paddingVertical: 14,
    borderRadius: 16,
    alignItems: 'center',
  },
  scanBtnDisabled: { opacity: 0.6 },
  scanBtnText: { color: '#fff', fontWeight: '800', fontSize: 16 },
  scanHint: { marginTop: 8, color: '#6b7280', fontSize: 14 },

  viewToggleRow: { flexDirection: 'row', gap: 10, marginTop: 10 },

  filtersRow: { flexDirection: 'row', gap: 10, marginTop: 12 },
  filterPill: {
    borderWidth: 1,
    borderColor: '#d1d5db',
    paddingVertical: 8,
    paddingHorizontal: 12,
    borderRadius: 999,
    backgroundColor: '#fff',
  },
  filterPillActive: { backgroundColor: '#111827', borderColor: '#111827' },
  filterText: { fontWeight: '700', color: '#111827' },
  filterTextActive: { color: '#fff' },

  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },

  emptyWrap: { padding: 24, alignItems: 'center' },
  emptyTitle: { fontWeight: '800', fontSize: 18, marginBottom: 6 },
  emptyHint: { color: '#6b7280', textAlign: 'center' },

  card: {
    backgroundColor: '#fff',
    borderRadius: 18,
    padding: 16,
    marginBottom: 14,
    borderWidth: 1,
    borderColor: '#e5e7eb',
  },
  cardResolved: { opacity: 0.6 },
  cardTopRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  timeText: { color: '#6b7280' },

  sevPill: {
    borderWidth: 1,
    paddingVertical: 6,
    paddingHorizontal: 12,
    borderRadius: 999,
  },
  sevHigh: { borderColor: '#ef4444' },
  sevMedium: { borderColor: '#f59e0b' },
  sevLow: { borderColor: '#10b981' },
  sevText: { fontWeight: '900', letterSpacing: 0.5 },

  cardTitle: { fontSize: 20, fontWeight: '900', marginTop: 10 },
  cardMessage: { marginTop: 6, fontSize: 15, color: '#111827', lineHeight: 20 },

  actionMore: { marginLeft: 10, paddingHorizontal: 10, paddingVertical: 10, borderRadius: 12, borderWidth: 1, borderColor: '#e5e7eb', backgroundColor: '#fff' },
  actionMoreText: { fontSize: 18, fontWeight: '900', color: '#111827', marginTop: -2 },

  actionsRow: { flexDirection: 'row', gap: 12, marginTop: 14 },
  actionPrimary: {
    flex: 1,
    backgroundColor: '#0f172a',
    paddingVertical: 12,
    borderRadius: 14,
    alignItems: 'center',
  },
  actionPrimaryText: { color: '#fff', fontWeight: '800' },
  actionSecondary: {
    flex: 1,
    borderWidth: 2,
    borderColor: '#111827',
    paddingVertical: 12,
    borderRadius: 14,
    alignItems: 'center',
    backgroundColor: '#f3f4f6',
  },
  actionSecondaryDisabled: { borderColor: '#9ca3af' },
  actionSecondaryText: { fontWeight: '900' },
  // ✅ 9.4C: Load context lines (origin/dest, PU/DEL, load #, status)
  metaWrap: {
    marginTop: 8,
  },
  metaText: {
    fontSize: 12,
    color: '#6b7280',
    marginTop: 2,
  },
});
