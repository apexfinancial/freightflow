// app/(tabs)/loads/dashboard.tsx
import { useRouter } from 'expo-router';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { AppHeader } from '../../../components/AppHeader';
import { supabase } from '../../../lib/supabase';

type LoadRow = {
  id: string;
  revenue?: number | null;
  cost?: number | null;
  status?: string | null;
  pickup_date?: string | null;
  delivery_date?: string | null;
  created_at?: string | null;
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

type RangeKey = 'week' | 'month' | 'all';

const normalizeStatus = (s: string | null | undefined) =>
  String(s ?? '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '_');

const isSameDay = (a: Date, b: Date) =>
  a.getFullYear() === b.getFullYear() &&
  a.getMonth() === b.getMonth() &&
  a.getDate() === b.getDate();

const parseDate = (iso: string | null | undefined) => {
  if (!iso) return null;
  const d = new Date(iso);
  return isNaN(d.getTime()) ? null : d;
};

const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate());

const RangeChip: React.FC<{
  label: string;
  active: boolean;
  onPress: () => void;
}> = ({ label, active, onPress }) => (
  <TouchableOpacity
    onPress={onPress}
    style={[styles.rangeChip, active && styles.rangeChipActive]}
  >
    <Text style={[styles.rangeChipText, active && styles.rangeChipTextActive]}>
      {label}
    </Text>
  </TouchableOpacity>
);

const KpiCard: React.FC<{ label: string; value: string }> = ({ label, value }) => (
  <View style={styles.kpiCard}>
    <Text style={styles.kpiLabel}>{label}</Text>
    <Text style={styles.kpiValue}>{value}</Text>
  </View>
);

const StatusCard: React.FC<{ label: string; count: number }> = ({ label, count }) => (
  <View style={styles.statusCard}>
    <Text style={styles.statusLabel}>{label}</Text>
    <Text style={styles.statusCount}>{count}</Text>
  </View>
);

const HubCard: React.FC<{
  title: string;
  value: string;
  subtitle: string;
  tone?: 'neutral' | 'warn' | 'danger' | 'good';
  onPress?: () => void;
}> = ({ title, value, subtitle, tone = 'neutral', onPress }) => (
  <TouchableOpacity
    onPress={onPress}
    disabled={!onPress}
    style={[
      styles.hubCard,
      tone === 'warn' && styles.hubCardWarn,
      tone === 'danger' && styles.hubCardDanger,
      tone === 'good' && styles.hubCardGood,
      !onPress && { opacity: 0.95 },
    ]}
    activeOpacity={0.85}
  >
    <Text style={styles.hubTitle}>{title}</Text>
    <Text style={styles.hubValue}>{value}</Text>
    <Text style={styles.hubSub}>{subtitle}</Text>
  </TouchableOpacity>
);

export default function RevenueDashboardScreen() {
  const router = useRouter();
  const [loads, setLoads] = useState<LoadRow[]>([]);
  const [docFlagsByLoad, setDocFlagsByLoad] = useState<Record<string, DocFlagsRow>>({});
  const [alerts, setAlerts] = useState<AlertRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [signalsLoading, setSignalsLoading] = useState(false);
  const [range, setRange] = useState<RangeKey>('all');

  const [role, setRole] = useState<string | null>(null);

  const isBroker = useMemo(() => {
    const r = String(role ?? '').toLowerCase();
    return r === 'broker' || r === 'admin' || r === 'dispatcher';
  }, [role]);

  useEffect(() => {
    let cancelled = false;

    const hydrateRole = async () => {
      try {
        const { data: auth } = await supabase.auth.getUser();
        const userId = auth?.user?.id;

        if (!userId) {
          if (!cancelled) {
            setRole(null);
            router.replace('/login');
          }
          return;
        }

        const { data: profile, error: profileError } = await supabase
          .from('profiles')
          .select('role')
          .eq('id', userId)
          .maybeSingle();

        if (profileError) throw profileError;

        if (!cancelled) setRole(profile?.role ?? null);
      } catch {
        if (!cancelled) setRole(null);
      }
    };

    hydrateRole();
    return () => {
      cancelled = true;
    };
  }, [router]);

  const fetchLoads = useCallback(async () => {
    setLoading(true);

    const { data, error } = await supabase
      .from('loads')
      .select('id,revenue,cost,status,pickup_date,delivery_date,created_at')
      .order('created_at', { ascending: false })
      .limit(250);

    if (error) {
      Alert.alert('Loads error', error.message || 'Failed to load loads.');
      setLoads([]);
      setLoading(false);
      return;
    }

    setLoads((data || []) as LoadRow[]);
    setLoading(false);
  }, []);

  const fetchSignals = useCallback(async (loadIds: string[]) => {
    if (!loadIds.length) {
      setDocFlagsByLoad({});
      setAlerts([]);
      return;
    }

    setSignalsLoading(true);

    try {
      // 1) Doc flags for visible loads
      const { data: flagsData, error: flagsErr } = await supabase
        .from('load_doc_flags')
        .select('load_id,has_pod,has_rate_con,has_invoice')
        .in('load_id', loadIds);

      if (flagsErr) throw flagsErr;

      const map: Record<string, DocFlagsRow> = {};
      (flagsData || []).forEach((r: any) => {
        map[String(r.load_id)] = r as DocFlagsRow;
      });
      setDocFlagsByLoad(map);

      // 2) Most recent unresolved alerts (for dashboard signals)
      const { data: alertData, error: alertErr } = await supabase
        .from('load_alerts')
        .select('id,load_id,severity,is_resolved,title,message,created_at')
        .eq('is_resolved', false)
        .order('created_at', { ascending: false })
        .limit(200);

      if (alertErr) throw alertErr;

      setAlerts((alertData || []) as AlertRow[]);
    } catch (e: any) {
      Alert.alert('Dashboard signals', e?.message || 'Failed to load dashboard signals.');
    } finally {
      setSignalsLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchLoads();
  }, [fetchLoads]);

  // Refresh signals whenever loads change
  useEffect(() => {
    const ids = loads.map((l) => l.id).filter(Boolean);
    fetchSignals(ids);
  }, [loads, fetchSignals]);

  const filteredLoads = useMemo(() => {
    if (range === 'all') return loads;

    const now = new Date();
    const start = new Date(now);
    if (range === 'week') start.setDate(now.getDate() - 7);
    if (range === 'month') start.setDate(now.getDate() - 30);

    return loads.filter((l) => {
      const d = parseDate(l.created_at) ?? parseDate(l.pickup_date) ?? parseDate(l.delivery_date);
      return d ? d >= start : true;
    });
  }, [loads, range]);

  const metrics = useMemo(() => {
    const filtered = filteredLoads;
    const statusCounts = {
      open: 0,
      booked: 0,
      in_transit: 0,
      delivered: 0,
      cancelled: 0,
      other: 0,
    };

    let totalRevenue = 0;
    let totalCost = 0;

    for (const l of filtered) {
      totalRevenue += Number(l.revenue || 0);
      totalCost += Number(l.cost || 0);

      const s = normalizeStatus(l.status);
      if (s === 'open') statusCounts.open += 1;
      else if (s === 'booked') statusCounts.booked += 1;
      else if (s === 'in_transit') statusCounts.in_transit += 1;
      else if (s === 'delivered') statusCounts.delivered += 1;
      else if (s === 'cancelled' || s === 'canceled') statusCounts.cancelled += 1;
      else statusCounts.other += 1;
    }

    const profit = totalRevenue - totalCost;
    const margin = totalRevenue > 0 ? (profit / totalRevenue) * 100 : 0;

    return { totalRevenue, totalCost, profit, margin, count: filtered.length, statusCounts };
  }, [filteredLoads]);

  const currency = (value: number) =>
    new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: 'USD',
      maximumFractionDigits: 0,
    }).format(value);

  // =============================
  // Command Center signals (Step 4)
  // =============================
  const today = useMemo(() => startOfDay(new Date()), []);

  const unresolvedBySeverity = useMemo(() => {
    const out = { critical: 0, warn: 0, info: 0, other: 0 };
    for (const a of alerts) {
      const sev = String(a.severity ?? '').toLowerCase();
      if (sev === 'critical') out.critical += 1;
      else if (sev === 'warn' || sev === 'warning') out.warn += 1;
      else if (sev === 'info') out.info += 1;
      else out.other += 1;
    }
    return out;
  }, [alerts]);

  const missingDocs = useMemo(() => {
    let missingPod = 0;
    let missingRateCon = 0;
    let missingInvoice = 0;

    const examples: { id: string; why: string }[] = [];

    for (const l of filteredLoads) {
      const f = docFlagsByLoad[l.id];
      const hasPod = !!f?.has_pod;
      const hasRate = !!f?.has_rate_con;
      const hasInv = !!f?.has_invoice;

      // Only count paperwork gaps once loads are moving
      const status = normalizeStatus(l.status);
      const moving = ['booked', 'in_transit', 'delivered', 'invoiced', 'paid'].includes(status);

      if (!moving) continue;

      if (!hasPod) missingPod += 1;
      if (!hasRate) missingRateCon += 1;
      if (status === 'invoiced' && !hasInv) missingInvoice += 1;

      if (examples.length < 6) {
        const whyParts: string[] = [];
        if (!hasPod) whyParts.push('POD');
        if (!hasRate) whyParts.push('Rate Con');
        if (status === 'invoiced' && !hasInv) whyParts.push('Invoice');
        if (whyParts.length) examples.push({ id: l.id, why: `Missing: ${whyParts.join(', ')}` });
      }
    }

    return { missingPod, missingRateCon, missingInvoice, examples };
  }, [filteredLoads, docFlagsByLoad]);

  const loadsAtRisk = useMemo(() => {
    const risk: { id: string; why: string }[] = [];

    const criticalLoadIds = new Set(
      alerts
        .filter((a) => String(a.severity ?? '').toLowerCase() === 'critical')
        .map((a) => String(a.load_id))
    );

    for (const l of filteredLoads) {
      const status = normalizeStatus(l.status);
      const f = docFlagsByLoad[l.id];
      const hasPod = !!f?.has_pod;

      // Rule A: critical unresolved alert
      if (criticalLoadIds.has(l.id)) {
        risk.push({ id: l.id, why: 'Critical alert needs attention' });
        continue;
      }

      // Rule B: in transit past delivery date
      const del = parseDate(l.delivery_date);
      if (status === 'in_transit' && del && del < today) {
        risk.push({ id: l.id, why: 'Past delivery date (in transit)' });
        continue;
      }

      // Rule C: delivered but missing POD
      if (status === 'delivered' && !hasPod) {
        risk.push({ id: l.id, why: 'Delivered but POD missing' });
        continue;
      }
    }

    return risk.slice(0, 8);
  }, [filteredLoads, alerts, docFlagsByLoad, today]);

  const readyToClose = useMemo(() => {
    const ready: { id: string; why: string }[] = [];
    for (const l of filteredLoads) {
      const status = normalizeStatus(l.status);
      const f = docFlagsByLoad[l.id];
      const hasPod = !!f?.has_pod;
      const hasRate = !!f?.has_rate_con;
      const hasInv = !!f?.has_invoice;

      // Delivered + paperwork -> invoice
      if (status === 'delivered' && hasPod && hasRate) {
        ready.push({ id: l.id, why: 'Ready to invoice' });
        continue;
      }

      // Invoiced + docs -> pay
      if (status === 'invoiced' && hasInv && hasPod) {
        ready.push({ id: l.id, why: 'Ready to pay carrier' });
        continue;
      }
    }
    return ready.slice(0, 8);
  }, [filteredLoads, docFlagsByLoad]);

  const openLoad = (id: string) => router.push(`/loads/${id}`);

  if (!isBroker) {
    return (
      <View style={{ flex: 1 }}>
        <AppHeader title="Dashboard" subtitle="Broker tools" />
        <View style={{ padding: 16 }}>
          <Text style={{ color: '#6e6e73' }}>
            This dashboard is broker-only. Switch to a broker/admin account to view command-center
            insights.
          </Text>
        </View>
      </View>
    );
  }

  return (
    <View style={{ flex: 1 }}>
      <AppHeader title="Dashboard" subtitle="Command Center" />

      {loading ? (
        <View style={styles.center}>
          <ActivityIndicator />
          <Text style={{ marginTop: 8, color: '#6e6e73' }}>Loading dashboard…</Text>
        </View>
      ) : (
        <ScrollView contentContainerStyle={styles.container}>
          {/* Range filter */}
          <View style={styles.section}>
            <Text style={styles.sectionTitle}>Revenue Overview</Text>
            <View style={styles.rangeRow}>
              <RangeChip label="All" active={range === 'all'} onPress={() => setRange('all')} />
              <RangeChip label="Last 7 Days" active={range === 'week'} onPress={() => setRange('week')} />
              <RangeChip label="Last 30 Days" active={range === 'month'} onPress={() => setRange('month')} />
            </View>
          </View>

          {/* KPI cards */}
          <View style={styles.cardsRow}>
            <KpiCard label="Revenue" value={currency(metrics.totalRevenue)} />
            <KpiCard label="Cost" value={currency(metrics.totalCost)} />
          </View>
          <View style={styles.cardsRow}>
            <KpiCard label="Profit" value={currency(metrics.profit)} />
            <KpiCard label="Margin" value={`${metrics.margin.toFixed(1)}%`} />
          </View>

          {/* Status counts */}
          <View style={styles.section}>
            <Text style={styles.sectionTitle}>Load Status</Text>
            <View style={styles.statusGrid}>
              <StatusCard label="Open" count={metrics.statusCounts.open} />
              <StatusCard label="Booked" count={metrics.statusCounts.booked} />
              <StatusCard label="In Transit" count={metrics.statusCounts.in_transit} />
              <StatusCard label="Delivered" count={metrics.statusCounts.delivered} />
              <StatusCard label="Cancelled" count={metrics.statusCounts.cancelled} />
              <StatusCard label="Other" count={metrics.statusCounts.other} />
            </View>
          </View>

          {/* Command Center */}
          <View style={styles.section}>
            <View style={styles.rowBetween}>
              <Text style={styles.sectionTitle}>Command Center</Text>
              {signalsLoading ? <ActivityIndicator /> : null}
            </View>

            <View style={styles.hubRow}>
              <HubCard
                title="At Risk"
                value={`${loadsAtRisk.length}`}
                subtitle={
                  unresolvedBySeverity.critical
                    ? `${unresolvedBySeverity.critical} critical alerts`
                    : 'No critical alerts'
                }
                tone={loadsAtRisk.length ? 'danger' : 'good'}
                onPress={() => router.push({ pathname: '/(tabs)/loads/queue', params: { type: 'at_risk' } })}
              />
              <HubCard
                title="Missing Docs"
                value={`${missingDocs.missingPod + missingDocs.missingRateCon + missingDocs.missingInvoice}`}
                subtitle={`POD ${missingDocs.missingPod} • RC ${missingDocs.missingRateCon} • Inv ${missingDocs.missingInvoice}`}
                tone={missingDocs.missingPod + missingDocs.missingRateCon + missingDocs.missingInvoice ? 'warn' : 'good'}
                onPress={() => router.push({ pathname: '/(tabs)/loads/queue', params: { type: 'missing_docs' } })}
              />
            </View>

            <View style={styles.hubRow}>
              <HubCard
                title="Ready to Close"
                value={`${readyToClose.length}`}
                subtitle={readyToClose.length ? 'Invoice / Pay ready' : 'Nothing ready yet'}
                tone={readyToClose.length ? 'good' : 'neutral'}
                onPress={() => router.push({ pathname: '/(tabs)/loads/queue', params: { type: 'ready_to_close' } })}
              />
              <HubCard
                title="Unresolved Alerts"
                value={`${alerts.length}`}
                subtitle={`Critical ${unresolvedBySeverity.critical} • Warn ${unresolvedBySeverity.warn}`}
                tone={alerts.length ? 'warn' : 'good'}
                onPress={() => router.push({ pathname: '/(tabs)/loads/queue', params: { type: 'alerts' } })}
              />
            </View>
          </View>

          {/* Quick lists */}
          <View style={styles.section}>
            <Text style={styles.sectionTitle}>Top Focus</Text>

            {loadsAtRisk.length ? (
              <View style={styles.listCard}>
                <Text style={styles.listTitle}>At Risk</Text>
                {loadsAtRisk.map((r) => (
                  <TouchableOpacity key={r.id} style={styles.listRow} onPress={() => openLoad(r.id)}>
                    <Text style={styles.listId}>#{r.id.slice(0, 8)}</Text>
                    <Text style={styles.listWhy}>{r.why}</Text>
                  </TouchableOpacity>
                ))}
                <TouchableOpacity style={styles.linkRow} onPress={() => router.push('/alerts')}>
                  <Text style={styles.linkText}>Open Alerts</Text>
                </TouchableOpacity>
              </View>
            ) : null}

            {readyToClose.length ? (
              <View style={styles.listCard}>
                <Text style={styles.listTitle}>Ready to Close</Text>
                {readyToClose.map((r) => (
                  <TouchableOpacity key={r.id} style={styles.listRow} onPress={() => openLoad(r.id)}>
                    <Text style={styles.listId}>#{r.id.slice(0, 8)}</Text>
                    <Text style={styles.listWhy}>{r.why}</Text>
                  </TouchableOpacity>
                ))}
              </View>
            ) : null}

            {missingDocs.examples.length ? (
              <View style={styles.listCard}>
                <Text style={styles.listTitle}>Missing Docs</Text>
                {missingDocs.examples.map((r) => (
                  <TouchableOpacity key={r.id} style={styles.listRow} onPress={() => openLoad(r.id)}>
                    <Text style={styles.listId}>#{r.id.slice(0, 8)}</Text>
                    <Text style={styles.listWhy}>{r.why}</Text>
                  </TouchableOpacity>
                ))}
                <TouchableOpacity style={styles.linkRow} onPress={() => router.push('/documents')}>
                  <Text style={styles.linkText}>Open Documents</Text>
                </TouchableOpacity>
              </View>
            ) : null}
          </View>

          <View style={{ height: 28 }} />
        </ScrollView>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    padding: 16,
    paddingBottom: 24,
  },
  center: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },

  section: {
    marginBottom: 16,
  },
  sectionTitle: {
    fontSize: 16,
    fontWeight: '800',
    marginBottom: 10,
  },

  rangeRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8 as any,
  },
  rangeChip: {
    paddingVertical: 8,
    paddingHorizontal: 12,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: '#e5e5ea',
    backgroundColor: '#fff',
  },
  rangeChipActive: {
    backgroundColor: '#111827',
    borderColor: '#111827',
  },
  rangeChipText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#111827',
  },
  rangeChipTextActive: {
    color: '#fff',
  },

  cardsRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginBottom: 12,
  },
  kpiCard: {
    width: '48%',
    backgroundColor: '#fff',
    borderRadius: 12,
    padding: 12,
    borderWidth: 1,
    borderColor: '#e5e5ea',
  },
  kpiLabel: {
    fontSize: 13,
    color: '#6e6e73',
    marginBottom: 6,
  },
  kpiValue: {
    fontSize: 20,
    fontWeight: '800',
  },

  statusGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    rowGap: 10,
  },
  statusCard: {
    width: '48%',
    backgroundColor: '#fff',
    borderRadius: 12,
    padding: 12,
    borderWidth: 1,
    borderColor: '#e5e5ea',
  },
  statusLabel: {
    fontSize: 13,
    color: '#6e6e73',
    marginBottom: 4,
  },
  statusCount: {
    fontSize: 18,
    fontWeight: '800',
  },

  rowBetween: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },

  hubRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginBottom: 12,
  },
  hubCard: {
    width: '48%',
    backgroundColor: '#fff',
    borderRadius: 14,
    padding: 12,
    borderWidth: 1,
    borderColor: '#e5e5ea',
  },
  hubCardWarn: {
    borderColor: '#f59e0b',
  },
  hubCardDanger: {
    borderColor: '#ef4444',
  },
  hubCardGood: {
    borderColor: '#10b981',
  },
  hubTitle: {
    fontSize: 13,
    color: '#6e6e73',
    marginBottom: 4,
    fontWeight: '700',
  },
  hubValue: {
    fontSize: 22,
    fontWeight: '900',
    marginBottom: 4,
  },
  hubSub: {
    fontSize: 12,
    color: '#374151',
  },

  listCard: {
    backgroundColor: '#fff',
    borderRadius: 14,
    padding: 12,
    borderWidth: 1,
    borderColor: '#e5e5ea',
    marginBottom: 12,
  },
  listTitle: {
    fontSize: 14,
    fontWeight: '900',
    marginBottom: 8,
  },
  listRow: {
    paddingVertical: 10,
    borderTopWidth: 1,
    borderTopColor: '#f2f2f7',
  },
  listId: {
    fontSize: 12,
    fontWeight: '900',
    color: '#111827',
    marginBottom: 2,
  },
  listWhy: {
    fontSize: 12,
    color: '#374151',
  },
  linkRow: {
    paddingTop: 10,
  },
  linkText: {
    fontSize: 12,
    fontWeight: '900',
    color: '#2563eb',
  },
});
