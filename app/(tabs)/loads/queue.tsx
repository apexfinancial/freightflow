// app/(tabs)/loads/queue.tsx
import { useLocalSearchParams, useRouter } from 'expo-router';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Modal,
  Pressable,
  RefreshControl,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { AppHeader } from '../../../components/AppHeader';
import { supabase } from '../../../lib/supabase';

type LoadRow = {
  id: string;
  reference: string | null;
  origin_city: string | null;
  origin_state: string | null;
  destination_city: string | null;
  destination_state: string | null;
  status: string | null;
  pickup_date?: string | null;
  delivery_date?: string | null;
  created_at: string | null;
  revenue?: number | null;
  cost?: number | null;

  // Added for bulk actions / guardrails (safe if null)
  carrier_id?: string | null;
  tracking_enabled?: boolean | null;
};

type DocFlagsRow = {
  load_id: string;
  has_pod?: boolean | null;
  has_rate_con?: boolean | null;
  has_invoice?: boolean | null;
};

type AlertRow = {
  id: string;
  load_id: string;
  severity?: string | null;
  is_resolved?: boolean | null;
  title?: string | null;
  message?: string | null;
  created_at?: string | null;
};

type RiskLevel = 'low' | 'medium' | 'high' | 'critical';

type RiskRow = {
  load_id: string;
  risk_score?: number | null;
  risk_level?: RiskLevel | string | null;
  top_reasons?: string[] | null;
  generated_at?: string | null;
  version?: string | null;
};

type QueueType = 'all' | 'blocked' | 'at_risk' | 'missing_docs' | 'ready_to_close' | 'in_transit' | 'alerts';

const safeLower = (v: any) => (typeof v === 'string' ? v.toLowerCase() : '');
const normalizeStatus = (s: string | null | undefined) =>
  String(s ?? '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '_');

const fmtCityState = (c?: string | null, s?: string | null) => {
  const a = (c || '').trim();
  const b = (s || '').trim();
  if (a && b) return `${a}, ${b}`;
  return a || b || '—';
};

const parseDate = (iso: string | null | undefined) => {
  if (!iso) return null;
  const d = new Date(iso);
  return isNaN(d.getTime()) ? null : d;
};

const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate());

const severityRank = (s?: string | null) => {
  const v = safeLower(s);
  if (v === 'critical' || v === 'danger') return 0;
  if (v === 'warn' || v === 'warning') return 1;
  return 2;
};

const riskRank = (lvl?: string | null) => {
  const v = safeLower(lvl);
  if (v === 'critical') return 0;
  if (v === 'high') return 1;
  if (v === 'medium') return 2;
  return 3;
};

const riskShortLabel = (lvl?: string | null) => {
  const v = safeLower(lvl);
  if (v === 'critical') return 'CRIT';
  if (v === 'high') return 'HIGH';
  if (v === 'medium') return 'MED';
  return 'LOW';
};

type DocType = 'pod' | 'rate_con' | 'invoice';

const QUEUE_TABS: { key: QueueType; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 'blocked', label: 'Blocked' },
  { key: 'at_risk', label: 'At Risk' },
  { key: 'missing_docs', label: 'Needs Docs' },
  { key: 'ready_to_close', label: 'Ready to Close' },
  { key: 'in_transit', label: 'In Transit' },
  { key: 'alerts', label: 'Alerts' },
];

export default function LoadsQueueScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ type?: string }>();

  const parseQueueType = useCallback((raw?: string): QueueType => {
    const t = safeLower(raw);
    if (
      t === 'all' ||
      t === 'blocked' ||
      t === 'at_risk' ||
      t === 'missing_docs' ||
      t === 'ready_to_close' ||
      t === 'in_transit' ||
      t === 'alerts'
    ) {
      return t as QueueType;
    }
    return 'all';
  }, []);

  const [queueType, setQueueType] = useState<QueueType>(() => parseQueueType(params?.type));

  useEffect(() => {
    setQueueType(parseQueueType(params?.type));
  }, [params?.type, parseQueueType]);

  const title = useMemo(() => {
    if (queueType === 'all') return 'Loads';
    if (queueType === 'blocked') return 'Blocked Queue';
    if (queueType === 'missing_docs') return 'Needs Docs Queue';
    if (queueType === 'ready_to_close') return 'Ready to Close Queue';
    if (queueType === 'in_transit') return 'In Transit Queue';
    if (queueType === 'alerts') return 'Alerts Queue';
    return 'At Risk Queue';
  }, [queueType]);

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const [loads, setLoads] = useState<LoadRow[]>([]);
  const [docFlagsByLoad, setDocFlagsByLoad] = useState<Record<string, DocFlagsRow>>({});
  const [alerts, setAlerts] = useState<AlertRow[]>([]);
  const [riskByLoad, setRiskByLoad] = useState<Record<string, RiskRow>>({});

  // =========================
  // Bulk actions state
  // =========================
  const [selectMode, setSelectMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);

  const [docsModalOpen, setDocsModalOpen] = useState(false);
  const [docsRequested, setDocsRequested] = useState<Record<DocType, boolean>>({
    pod: true,
    rate_con: true,
    invoice: false,
  });

  const clearSelection = useCallback(() => {
    setSelectMode(false);
    setSelectedIds([]);
    setDocsModalOpen(false);
  }, []);

  const toggleSelected = useCallback((id: string) => {
    setSelectedIds((prev) => {
      const s = new Set(prev);
      if (s.has(id)) s.delete(id);
      else s.add(id);
      return Array.from(s);
    });
  }, []);

  const enterSelectModeWith = useCallback((id: string) => {
    setSelectMode(true);
    setSelectedIds((prev) => {
      if (prev.includes(id)) return prev;
      return [id, ...prev];
    });
  }, []);

  const goCreateLoad = useCallback(() => {
    router.push('/(tabs)/loads/new');
  }, [router]);

  // =========================
  // Data fetch
  // =========================
  const fetchAll = useCallback(async () => {
    setLoading(true);

    try {
      // Loads (include carrier_id + tracking_enabled for bulk tracking action)
      const { data: loadsData, error: loadsErr } = await supabase
        .from('loads')
        .select(
          'id,reference,origin_city,origin_state,destination_city,destination_state,status,pickup_date,delivery_date,created_at,revenue,cost,carrier_id,tracking_enabled'
        )
        .order('created_at', { ascending: false })
        .limit(250);

      if (loadsErr) throw loadsErr;

      const l = (loadsData || []) as LoadRow[];
      setLoads(l);

      const ids = l.map((x) => x.id).filter(Boolean);

      if (!ids.length) {
        setDocFlagsByLoad({});
        setAlerts([]);
        setRiskByLoad({});
        return;
      }

      // Doc flags
      const { data: flagsData, error: flagsErr } = await supabase
        .from('load_doc_flags')
        .select('load_id,has_pod,has_rate_con,has_invoice')
        .in('load_id', ids);

      if (flagsErr) throw flagsErr;

      const map: Record<string, DocFlagsRow> = {};
      (flagsData || []).forEach((r: any) => {
        map[String(r.load_id)] = r as DocFlagsRow;
      });
      setDocFlagsByLoad(map);

      // Unresolved alerts
      const { data: alertData, error: alertErr } = await supabase
        .from('load_alerts')
        .select('id,load_id,severity,is_resolved,title,message,created_at')
        .eq('is_resolved', false)
        .order('created_at', { ascending: false })
        .limit(400);

      if (alertErr) throw alertErr;

      setAlerts((alertData || []) as AlertRow[]);

      // =========================
      // Phase 10.1: Risk batch (best-effort; never blocks queue)
      // =========================
      try {
        // Use "days" based on how much queue history you pull (250 most recent)
        const { data: riskData, error: riskErr } = await supabase.rpc('ff_load_risk_batch', {
          p_days: 45,
          p_limit: 250,
        });

        if (riskErr) {
          // Don't throw — queue must still load
          console.warn('ff_load_risk_batch error', riskErr);
          setRiskByLoad({});
        } else {
          const rmap: Record<string, RiskRow> = {};
          (riskData || []).forEach((r: any) => {
            const id = String(r?.load_id || '');
            if (!id) return;
            rmap[id] = {
              load_id: id,
              risk_score: typeof r?.risk_score === 'number' ? r.risk_score : Number(r?.risk_score ?? 0),
              risk_level: (r?.risk_level ?? 'low') as any,
              top_reasons: Array.isArray(r?.top_reasons) ? r.top_reasons : null,
              generated_at: r?.generated_at ?? null,
              version: r?.version ?? null,
            };
          });
          setRiskByLoad(rmap);
        }
      } catch (e) {
        // best-effort
        console.warn('ff_load_risk_batch exception', e);
        setRiskByLoad({});
      }
    } catch (e: any) {
      Alert.alert('Queue', e?.message || 'Failed to load queue.');
      setLoads([]);
      setDocFlagsByLoad({});
      setAlerts([]);
      setRiskByLoad({});
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchAll();
  }, [fetchAll]);

  const today = useMemo(() => startOfDay(new Date()), []);

  const unresolvedByLoad = useMemo(() => {
    const map: Record<string, AlertRow[]> = {};
    for (const a of alerts) {
      const id = String(a.load_id || '');
      if (!id) continue;
      if (!map[id]) map[id] = [];
      map[id].push(a);
    }
    return map;
  }, [alerts]);

  const rowReason = useCallback(
    (l: LoadRow): string => {
      const s = normalizeStatus(l.status);
      const flags = docFlagsByLoad[l.id];
      const hasPod = !!flags?.has_pod;
      const hasRC = !!flags?.has_rate_con;
      const hasInv = !!flags?.has_invoice;

      const loadAlerts = unresolvedByLoad[l.id] || [];
      const critical = loadAlerts.find((a) => severityRank(a.severity) === 0);

      if (queueType === 'alerts' && loadAlerts.length) {
        const top = loadAlerts.slice().sort((a, b) => severityRank(a.severity) - severityRank(b.severity))[0];
        return top?.title || top?.message || 'Unresolved alert';
      }

      if (critical) return critical.title || critical.message || 'Critical alert';

      if (queueType === 'ready_to_close') {
        if (s === 'delivered' && hasPod && hasRC) return 'Delivered + POD + Rate Con → ready to invoice';
        if (s === 'invoiced' && hasPod && hasInv) return 'Invoiced + POD + Invoice → ready to pay';
      }

      if (queueType === 'missing_docs') {
        if (!hasRC && ['covered', 'dispatched', 'in_transit', 'delivered', 'invoiced', 'paid'].includes(s))
          return 'Missing Rate Con';
        if (!hasPod && ['delivered', 'invoiced', 'paid'].includes(s)) return 'Missing POD';
        if (!hasInv && ['invoiced', 'paid'].includes(s)) return 'Missing Invoice';
      }

      if (queueType === 'at_risk') {
        const r = riskByLoad[l.id];
        const rr = riskRank(r?.risk_level ?? null);
        if (rr <= 1) {
          const reason = (r?.top_reasons || []).filter(Boolean)[0];
          return reason ? `High risk: ${reason}` : 'High risk score';
        }
      }

      // at_risk default (existing behavior)
      const del = parseDate(l.delivery_date);
      if (s === 'in_transit' && del && startOfDay(del) < today) return 'Past due delivery date';
      if (s === 'delivered' && !hasPod) return 'Delivered but missing POD';
      return 'Needs attention';
    },
    [docFlagsByLoad, queueType, riskByLoad, today, unresolvedByLoad]
  );

  const filtered = useMemo(() => {
    const list = loads.slice();

    const out = list.filter((l) => {
      const s = normalizeStatus(l.status);
      const flags = docFlagsByLoad[l.id];
      const hasPod = !!flags?.has_pod;
      const hasRC = !!flags?.has_rate_con;
      const hasInv = !!flags?.has_invoice;

      const loadAlerts = unresolvedByLoad[l.id] || [];
      const hasCritical = loadAlerts.some((a) => severityRank(a.severity) === 0);

      const r = riskByLoad[l.id];
      const isHighRisk = riskRank(r?.risk_level ?? null) <= 1; // high or critical

      // "All" shows every load (default tab)
      if (queueType === 'all') return true;

      // Blocked = missing required docs for stage OR missing carrier after covered
      if (queueType === 'blocked') {
        const moving = ['covered', 'dispatched', 'in_transit', 'delivered', 'invoiced', 'paid'].includes(s);
        const missRC = moving && !hasRC;
        const missPod = !hasPod && ['delivered', 'invoiced', 'paid'].includes(s);
        const missInv = !hasInv && ['invoiced', 'paid'].includes(s);
        const needsCarrier = ['covered', 'dispatched', 'in_transit', 'delivered', 'invoiced', 'paid'].includes(s) && !l.carrier_id;
        return needsCarrier || missRC || missPod || missInv || hasCritical;
      }

      // In Transit queue
      if (queueType === 'in_transit') {
        return s === 'in_transit' || s === 'dispatched';
      }

      if (queueType === 'alerts') return loadAlerts.length > 0;

      if (queueType === 'ready_to_close') {
        const readyInvoice = s === 'delivered' && hasPod && hasRC;
        const readyPay = s === 'invoiced' && hasPod && hasInv;
        return readyInvoice || readyPay;
      }

      if (queueType === 'missing_docs') {
        const moving = ['covered', 'dispatched', 'in_transit', 'delivered', 'invoiced', 'paid'].includes(s);
        if (!moving) return false;
        const missRC = !hasRC;
        const missPod = !hasPod && ['delivered', 'invoiced', 'paid'].includes(s);
        const missInv = !hasInv && ['invoiced', 'paid'].includes(s);
        return missRC || missPod || missInv;
      }

      // at_risk (existing rules + Phase 10.1 risk)
      const del = parseDate(l.delivery_date);
      const overdueDelivery = s === 'in_transit' && del && startOfDay(del) < today;
      const deliveredMissingPod = s === 'delivered' && !hasPod;

      return hasCritical || overdueDelivery || deliveredMissingPod || isHighRisk;
    });

    // sorting: alerts severity/date, else most recent first
    out.sort((a, b) => {
      const aAlerts = unresolvedByLoad[a.id] || [];
      const bAlerts = unresolvedByLoad[b.id] || [];

      if (queueType === 'alerts' || queueType === 'at_risk') {
        // Prefer critical alerts first
        const ar = aAlerts.length ? severityRank(aAlerts[0]?.severity) : 9;
        const br = bAlerts.length ? severityRank(bAlerts[0]?.severity) : 9;
        if (ar !== br) return ar - br;

        // Then higher risk first (if present)
        const arisk = riskRank(riskByLoad[a.id]?.risk_level ?? null);
        const brisk = riskRank(riskByLoad[b.id]?.risk_level ?? null);
        if (arisk !== brisk) return arisk - brisk;

        const ascore = Number(riskByLoad[a.id]?.risk_score ?? -1);
        const bscore = Number(riskByLoad[b.id]?.risk_score ?? -1);
        if (ascore !== bscore) return bscore - ascore;
      }

      const ad = parseDate(a.created_at)?.getTime() ?? 0;
      const bd = parseDate(b.created_at)?.getTime() ?? 0;
      return bd - ad;
    });

    return out;
  }, [docFlagsByLoad, loads, queueType, riskByLoad, today, unresolvedByLoad]);

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    try {
      await fetchAll();
    } finally {
      setRefreshing(false);
    }
  }, [fetchAll]);

  // =========================
  // Bulk actions
  // =========================
  const bulkResolveAlerts = useCallback(async () => {
    if (!selectedIds.length) return;
    try {
      const { error } = await supabase
        .from('load_alerts')
        .update({ is_resolved: true })
        .in('load_id', selectedIds)
        .eq('is_resolved', false);

      if (error) throw error;

      Alert.alert('Resolved', `Resolved alerts for ${selectedIds.length} load(s).`);
      clearSelection();
      await fetchAll();
    } catch (e: any) {
      Alert.alert('Resolve Alerts', e?.message || 'Failed to resolve alerts.');
    }
  }, [clearSelection, fetchAll, selectedIds]);

  const bulkEnableTracking = useCallback(async () => {
    if (!selectedIds.length) return;

    // Only attempt on loads that appear not already enabled (best-effort; doesn't block)
    const targets = loads.filter((l) => selectedSet.has(l.id) && !l.tracking_enabled);
    if (!targets.length) {
      Alert.alert('Enable Tracking', 'No selected loads need tracking enabled.');
      return;
    }

    try {
      const { error } = await supabase.from('loads').update({ tracking_enabled: true }).in(
        'id',
        targets.map((t) => t.id)
      );

      if (error) throw error;

      Alert.alert('Tracking', `Enabled tracking for ${targets.length} load(s).`);
      clearSelection();
      await fetchAll();
    } catch (e: any) {
      Alert.alert('Enable Tracking', e?.message || 'Failed to enable tracking.');
    }
  }, [clearSelection, fetchAll, loads, selectedIds.length, selectedSet]);

  const insertEventAndNoteForLoad = useCallback(
    async (loadId: string, docs: DocType[], userId: string | null) => {
      const nowIso = new Date().toISOString();
      const docStr = docs.join(',');

      // 1) Structured event (best-effort for schema differences)
      const eventPayloads = [
        // Common patterns
        { load_id: loadId, type: 'doc_request', payload: { requested_docs: docs, bulk: true }, created_at: nowIso, created_by: userId },
        { load_id: loadId, event_type: 'doc_request', event_payload: { requested_docs: docs, bulk: true }, created_at: nowIso, created_by: userId },
        { related_load_id: loadId, type: 'doc_request', payload: { requested_docs: docs, bulk: true }, created_at: nowIso, created_by: userId },
      ];

      let eventInserted = false;
      for (const p of eventPayloads) {
        const { error } = await supabase.from('load_events').insert(p as any);
        if (!error) {
          eventInserted = true;
          break;
        }
      }

      // 2) Human note (best-effort)
      const noteText = `Requested docs (${docs.map((d) => (d === 'rate_con' ? 'Rate Con' : d.toUpperCase())).join(', ')}) from carrier (bulk).`;
      const notePayloads = [
        { load_id: loadId, note: noteText, created_at: nowIso, created_by: userId },
        { load_id: loadId, body: noteText, created_at: nowIso, created_by: userId },
        { related_load_id: loadId, note: noteText, created_at: nowIso, created_by: userId },
      ];

      let noteInserted = false;
      for (const p of notePayloads) {
        const { error } = await supabase.from('load_notes').insert(p as any);
        if (!error) {
          noteInserted = true;
          break;
        }
      }

      
      // Timeline: doc request (best-effort, non-blocking)
      try {
        await supabase.rpc('ff_timeline_add_event', {
          p_entity_type: 'load',
          p_entity_id: loadId,
          p_load_id: loadId,
          p_event_type: 'task',
          p_title: `Requested docs (${docs.map((d) => (d === 'rate_con' ? 'Rate Con' : d.toUpperCase())).join(', ')})`,
          p_body: 'Bulk request from Queue',
          p_metadata: { requested_docs: docs, bulk: true, source: 'queue' },
          p_is_private: true,
          p_is_pinned: false,
        });
      } catch (e) {
        console.warn('timeline bulk doc request write failed', e);
      }

      return { eventInserted, noteInserted, docStr };
    },
    []
  );

  const bulkRequestDocs = useCallback(async () => {
    if (!selectedIds.length) return;

    const docs = (Object.keys(docsRequested) as DocType[]).filter((k) => docsRequested[k]);
    if (!docs.length) {
      Alert.alert('Request Docs', 'Select at least one doc type.');
      return;
    }

    try {
      const { data } = await supabase.auth.getUser();
      const userId = data?.user?.id ?? null;

      // Run sequentially to keep things simple and avoid rate-limits
      let okCount = 0;
      for (const id of selectedIds) {
        const r = await insertEventAndNoteForLoad(id, docs, userId);
        // Count success if at least one insert works (event OR note)
        if (r.eventInserted || r.noteInserted) okCount += 1;
      }

      Alert.alert('Requested', `Requested docs for ${okCount}/${selectedIds.length} load(s).`);
      setDocsModalOpen(false);
      clearSelection();
      await fetchAll();
    } catch (e: any) {
      Alert.alert('Request Docs', e?.message || 'Failed to create doc requests.');
    }
  }, [clearSelection, docsRequested, fetchAll, insertEventAndNoteForLoad, selectedIds]);

  // =========================
  // Render row
  // =========================
  const renderItem = useCallback(
    ({ item }: { item: LoadRow }) => {
      const origin = fmtCityState(item.origin_city, item.origin_state);
      const dest = fmtCityState(item.destination_city, item.destination_state);
      const status = (item.status || '—').toString();

      const reason = rowReason(item);
      const isSelected = selectedSet.has(item.id);

      const r = riskByLoad[item.id];
      const score = typeof r?.risk_score === 'number' ? r.risk_score : Number(r?.risk_score ?? 0);
      const level = (r?.risk_level ?? 'low') as string;

      const showRisk = !!r && !Number.isNaN(score);
      const chipLabel = `${riskShortLabel(level)} ${score}`;

      const chipStyle =
        safeLower(level) === 'critical'
          ? styles.riskChipCritical
          : safeLower(level) === 'high'
            ? styles.riskChipHigh
            : safeLower(level) === 'medium'
              ? styles.riskChipMed
              : styles.riskChipLow;

      return (
        <Pressable
          onPress={() => {
            if (selectMode) {
              toggleSelected(item.id);
              return;
            }
            router.push({
              pathname: '/(tabs)/loads/[id]',
              params: { id: item.id },
            });
          }}
          onLongPress={() => {
            if (!selectMode) enterSelectModeWith(item.id);
            else toggleSelected(item.id);
          }}
          delayLongPress={250}
          style={({ pressed }) => [
            styles.card,
            pressed && styles.cardPressed,
            selectMode && isSelected && styles.cardSelected,
          ]}
        >
          <View style={styles.rowBetween}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
              {selectMode ? (
                <View style={[styles.checkbox, isSelected && styles.checkboxOn]}>
                  <Text style={[styles.checkboxText, isSelected && styles.checkboxTextOn]}>
                    {isSelected ? '✓' : ''}
                  </Text>
                </View>
              ) : null}

              <Text style={styles.ref}>{item.reference || 'Load'}</Text>
            </View>

            <View style={styles.rightMeta}>
              {showRisk ? (
                <View style={[styles.riskChip, chipStyle]}>
                  <Text style={styles.riskChipText}>{chipLabel}</Text>
                </View>
              ) : null}
              <Text style={styles.status}>{status}</Text>
            </View>
          </View>

          <Text style={styles.lane}>
            {origin} → {dest}
          </Text>

          <Text style={styles.reason}>{reason}</Text>
        </Pressable>
      );
    },
    [enterSelectModeWith, riskByLoad, router, rowReason, selectMode, selectedSet, toggleSelected]
  );

  return (
    <View style={{ flex: 1 }}>
      <AppHeader title={title} />

      {/* Queue tabs */}
      <FlatList
        data={QUEUE_TABS}
        horizontal
        keyExtractor={(t) => t.key}
        showsHorizontalScrollIndicator={false}
        style={styles.tabsList}
        contentContainerStyle={styles.tabsRow}
        renderItem={({ item }) => {
          const active = queueType === item.key;
          return (
            <Pressable
              onPress={() => {
                setQueueType(item.key);
                router.setParams({ type: item.key });
              }}
              style={[styles.tabChip, active && styles.tabChipActive]}
            >
              <Text style={[styles.tabChipText, active && styles.tabChipTextActive]}>{item.label}</Text>
            </Pressable>
          );
        }}
      />

      {/* Controls */}
      <View style={styles.topControls}>
        {selectMode ? (
          <>
            <Text style={styles.selectedCount}>Selected: {selectedIds.length}</Text>
            <Pressable onPress={clearSelection} style={styles.btnGhost}>
              <Text style={styles.btnGhostText}>Cancel</Text>
            </Pressable>
          </>
        ) : (
          <>
            <Text style={styles.hint}>Tip: Long-press a load to bulk select</Text>

            <View style={styles.topActions}>
              <Pressable onPress={goCreateLoad} style={styles.btnGhost}>
                <Text style={styles.btnGhostText}>New Load</Text>
              </Pressable>

              <Pressable
                onPress={() => {
                  setSelectMode(true);
                  setSelectedIds([]);
                }}
                style={styles.btnPrimary}
              >
                <Text style={styles.btnPrimaryText}>Select</Text>
              </Pressable>
            </View>
          </>
        )}
      </View>

      {loading ? (
        <View style={styles.center}>
          <ActivityIndicator />
          <Text style={{ marginTop: 10 }}>Loading…</Text>
        </View>
      ) : (
        <>
          <FlatList
            data={filtered}
            keyExtractor={(i) => i.id}
            renderItem={renderItem}
            contentContainerStyle={{ padding: 14, paddingBottom: selectMode ? 140 : 28 }}
            ListEmptyComponent={
              <View style={styles.center}>
                <Text style={{ fontWeight: '800' }}>All clear 🎉</Text>
                <Text style={{ marginTop: 6, opacity: 0.7 }}>No items in this queue.</Text>
              </View>
            }
            refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} />}
          />

          {/* Bulk Action Bar */}
          {selectMode ? (
            <View style={styles.bulkBar}>
              <View style={{ flex: 1 }}>
                <Text style={styles.bulkTitle}>Bulk actions</Text>
                <Text style={styles.bulkSubtitle}>Applies to {selectedIds.length} selected load(s)</Text>
              </View>

              <Pressable
                onPress={bulkResolveAlerts}
                disabled={!selectedIds.length}
                style={[styles.bulkBtn, !selectedIds.length && styles.bulkBtnDisabled]}
              >
                <Text style={styles.bulkBtnText}>Resolve Alerts</Text>
              </Pressable>

              <Pressable
                onPress={bulkEnableTracking}
                disabled={!selectedIds.length}
                style={[styles.bulkBtn, !selectedIds.length && styles.bulkBtnDisabled]}
              >
                <Text style={styles.bulkBtnText}>Enable Tracking</Text>
              </Pressable>

              <Pressable
                onPress={() => setDocsModalOpen(true)}
                disabled={!selectedIds.length}
                style={[styles.bulkBtnDark, !selectedIds.length && styles.bulkBtnDisabled]}
              >
                <Text style={styles.bulkBtnDarkText}>Request Docs</Text>
              </Pressable>
            </View>
          ) : null}

          {/* Request Docs Modal */}
          <Modal visible={docsModalOpen} transparent animationType="slide" onRequestClose={() => setDocsModalOpen(false)}>
            <View style={styles.modalBackdrop}>
              <View style={styles.modalCard}>
                <Text style={styles.modalTitle}>Request Docs</Text>
                <Text style={styles.modalSub}>Creates BOTH: load_events + load_notes (bulk)</Text>

                {(['pod', 'rate_con', 'invoice'] as DocType[]).map((t) => {
                  const on = docsRequested[t];
                  const label = t === 'rate_con' ? 'Rate Con' : t.toUpperCase();
                  return (
                    <Pressable
                      key={t}
                      onPress={() => setDocsRequested((p) => ({ ...p, [t]: !p[t] }))}
                      style={[styles.modalRow, on && styles.modalRowOn]}
                    >
                      <Text style={styles.modalRowText}>{label}</Text>
                      <Text style={styles.modalRowText}>{on ? '✓' : ''}</Text>
                    </Pressable>
                  );
                })}

                <View style={styles.modalActions}>
                  <Pressable onPress={() => setDocsModalOpen(false)} style={styles.btnGhost}>
                    <Text style={styles.btnGhostText}>Cancel</Text>
                  </Pressable>

                  <Pressable onPress={bulkRequestDocs} style={styles.btnPrimary}>
                    <Text style={styles.btnPrimaryText}>Create Requests</Text>
                  </Pressable>
                </View>
              </View>
            </View>
          </Modal>
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },

  tabsList: { maxHeight: 56 },
  tabsRow: { paddingHorizontal: 14, paddingTop: 10, paddingBottom: 6, gap: 8 as any, alignItems: 'center' },
  tabChip: {
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: '#e5e7eb',
    backgroundColor: '#fff',
    alignSelf: 'center',
    minHeight: 40,
    justifyContent: 'center',
    flexGrow: 0,
    flexShrink: 0,
  },
  tabChipActive: { backgroundColor: '#111827', borderColor: '#111827' },
  tabChipText: {
    fontSize: 13,
    lineHeight: 16,
    fontWeight: '900',
    opacity: 0.85,
    includeFontPadding: false,
    textAlignVertical: 'center',
  },
  tabChipTextActive: { color: '#fff', opacity: 1 },

  topControls: {
    paddingHorizontal: 14,
    paddingTop: 8,
    paddingBottom: 10,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10 as any,
  },
  topActions: { flexDirection: 'row', alignItems: 'center', gap: 10 as any },

  hint: { opacity: 0.7, fontSize: 12 },
  selectedCount: { fontSize: 13, fontWeight: '900' },

  btnPrimary: {
    backgroundColor: '#111827',
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderRadius: 10,
  },
  btnPrimaryText: { color: '#fff', fontWeight: '900' },

  btnGhost: {
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#e5e7eb',
    backgroundColor: '#fff',
  },
  btnGhostText: { fontWeight: '900' },

  card: {
    backgroundColor: '#fff',
    borderRadius: 16,
    padding: 14,
    marginBottom: 12,
    borderWidth: 1,
    borderColor: '#eee',
  },
  cardPressed: { opacity: 0.85 },
  cardSelected: { borderColor: '#111827' },

  rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  ref: { fontSize: 16, fontWeight: '900' },

  rightMeta: { flexDirection: 'row', alignItems: 'center', gap: 8 as any },
  status: { fontSize: 12, fontWeight: '800', opacity: 0.7 },

  riskChip: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    minWidth: 74,
  },
  riskChipText: { fontSize: 11, fontWeight: '900' },
  riskChipLow: { backgroundColor: '#fff', borderColor: '#e5e7eb' },
  riskChipMed: { backgroundColor: '#fff7ed', borderColor: '#fdba74' },
  riskChipHigh: { backgroundColor: '#fef2f2', borderColor: '#fca5a5' },
  riskChipCritical: { backgroundColor: '#fee2e2', borderColor: '#ef4444' },

  lane: { marginTop: 8, fontWeight: '700' },
  reason: { marginTop: 8, opacity: 0.75, fontWeight: '700' },

  checkbox: {
    width: 22,
    height: 22,
    borderRadius: 11,
    borderWidth: 2,
    borderColor: '#cbd5e1',
    alignItems: 'center',
    justifyContent: 'center',
  },
  checkboxOn: { borderColor: '#111827', backgroundColor: '#111827' },
  checkboxText: { fontSize: 14, fontWeight: '900', color: 'transparent' },
  checkboxTextOn: { color: '#fff' },

  bulkBar: {
    position: 'absolute',
    left: 12,
    right: 12,
    bottom: 12,
    borderRadius: 18,
    padding: 12,
    borderWidth: 1,
    borderColor: '#e5e7eb',
    backgroundColor: '#fff',
    gap: 10 as any,
  },
  bulkTitle: { fontWeight: '900', fontSize: 14 },
  bulkSubtitle: { opacity: 0.7, marginTop: 2, fontWeight: '700' },

  bulkBtn: {
    borderRadius: 12,
    paddingVertical: 10,
    paddingHorizontal: 12,
    borderWidth: 1,
    borderColor: '#e5e7eb',
    backgroundColor: '#fff',
    alignItems: 'center',
  },
  bulkBtnText: { fontWeight: '900' },

  bulkBtnDark: {
    borderRadius: 12,
    paddingVertical: 10,
    paddingHorizontal: 12,
    backgroundColor: '#111827',
    alignItems: 'center',
  },
  bulkBtnDarkText: { fontWeight: '900', color: '#fff' },

  bulkBtnDisabled: { opacity: 0.4 },

  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.45)',
    justifyContent: 'flex-end',
  },
  modalCard: {
    backgroundColor: '#fff',
    padding: 14,
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
  },
  modalTitle: { fontSize: 16, fontWeight: '900' },
  modalSub: { marginTop: 6, opacity: 0.7, fontWeight: '700' },

  modalRow: {
    marginTop: 12,
    borderWidth: 1,
    borderColor: '#e5e7eb',
    borderRadius: 12,
    paddingVertical: 12,
    paddingHorizontal: 12,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  modalRowOn: { borderColor: '#111827' },
  modalRowText: { fontWeight: '900' },

  modalActions: {
    marginTop: 14,
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: 10 as any,
  },
});
