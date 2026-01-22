// app/(tabs)/insights.tsx
import { useRouter } from "expo-router";
import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import { AppHeader } from "../../components/AppHeader";
import { supabase } from "../../lib/supabase";

type DashboardMetrics = {
  window_days: number;
  total_loads: number;
  delivered_loads: number;
  on_time_delivery_pct: number | null;
  missing_docs_count: number;
  sla_breaches_open: number;
  margin_alerts_open: number;
  top_risk_loads: Array<{
    load_id: string;
    reference?: string | null;
    status?: string | null;
    origin?: string | null;
    destination?: string | null;
    pickup_date?: string | null;
    delivery_date?: string | null;
    open_alert_count?: number | null;
    last_event_at?: string | null;
    last_event_type?: string | null;
    last_event_message?: string | null;
  }>;
};

type CarrierLeaderboardRow = {
  carrier_id: string;
  carrier_name: string;
  loads_count: number;
  avg_margin: number | null;
  on_time_delivery_pct: number | null;
  offer_acceptance_pct: number | null;
};

type LaneLeaderboardRow = {
  lane_key: string;
  origin_city: string | null;
  origin_state: string | null;
  destination_city: string | null;
  destination_state: string | null;
  loads_count: number;
  avg_margin: number | null;
  on_time_delivery_pct: number | null;
  avg_transit_days: number | null;
};

type RiskLevel = "low" | "medium" | "high" | "critical";

type RiskBatchRow = {
  load_id: string;
  risk_score: number;
  risk_level: RiskLevel | string;
  top_reasons: string[] | null;
  generated_at?: string | null;
  version?: string | null;
};

const WINDOWS = [7, 30, 90, 180] as const;

const safeLower = (v: any) => (typeof v === "string" ? v.toLowerCase() : "");
const riskRank = (lvl?: string | null) => {
  const v = safeLower(lvl);
  if (v === "critical") return 0;
  if (v === "high") return 1;
  if (v === "medium") return 2;
  return 3;
};
const riskShortLabel = (lvl?: string | null) => {
  const v = safeLower(lvl);
  if (v === "critical") return "CRIT";
  if (v === "high") return "HIGH";
  if (v === "medium") return "MED";
  return "LOW";
};

export default function InsightsScreen() {
  const router = useRouter();

  const [windowDays, setWindowDays] = useState<(typeof WINDOWS)[number]>(30);
  const [loading, setLoading] = useState(true);

  const [dashboard, setDashboard] = useState<DashboardMetrics | null>(null);
  const [carriers, setCarriers] = useState<CarrierLeaderboardRow[]>([]);
  const [lanes, setLanes] = useState<LaneLeaderboardRow[]>([]);

  const [laneQuery, setLaneQuery] = useState("");

  // Phase 10.1 Risk (batch)
  const [riskList, setRiskList] = useState<RiskBatchRow[]>([]);
  const [riskByLoad, setRiskByLoad] = useState<Record<string, RiskBatchRow>>({});
  const [riskError, setRiskError] = useState<string | null>(null);

  const fetchAll = useCallback(async () => {
    setLoading(true);
    setRiskError(null);

    try {
      // Dashboard (Phase 9)
      const d = await supabase.rpc("ff_metrics_dashboard", { p_days: windowDays });
      if (d.error) throw d.error;

      // Carrier leaderboard (Phase 9)
      const c = await supabase.rpc("ff_metrics_carrier_leaderboard", {
        p_days: windowDays,
        p_limit: 10,
      });
      if (c.error) throw c.error;

      // Lane leaderboard (Phase 9) (use at least 180d for stability)
      const laneDays = Math.max(windowDays, 180);
      const l = await supabase.rpc("ff_metrics_lane_leaderboard", {
        p_days: laneDays,
        p_limit: 50,
      });
      if (l.error) throw l.error;

      setDashboard(d.data as DashboardMetrics);
      setCarriers((c.data as CarrierLeaderboardRow[]) || []);
      setLanes((l.data as LaneLeaderboardRow[]) || []);

      // =========================
      // Phase 10.1: Risk batch (best-effort; never blocks Insights)
      // =========================
      try {
        // Use the same window for Insights; allow headroom for lane stability on larger windows
        const { data: rdata, error: rerr } = await supabase.rpc("ff_load_risk_batch", {
          p_days: windowDays,
          p_limit: 250,
        });

        if (rerr) {
          console.warn("ff_load_risk_batch error:", rerr);
          setRiskError(rerr.message || "Risk batch failed");
          setRiskList([]);
          setRiskByLoad({});
        } else {
          const rows = (rdata || []) as any[];
          const normalized: RiskBatchRow[] = rows
            .map((x) => ({
              load_id: String(x?.load_id || ""),
              risk_score: typeof x?.risk_score === "number" ? x.risk_score : Number(x?.risk_score ?? 0),
              risk_level: (x?.risk_level ?? "low") as any,
              top_reasons: Array.isArray(x?.top_reasons) ? x.top_reasons : null,
              generated_at: x?.generated_at ?? null,
              version: x?.version ?? null,
            }))
            .filter((x) => !!x.load_id);

          // sort high→low score
          normalized.sort((a, b) => {
            const rr = riskRank(a.risk_level) - riskRank(b.risk_level);
            if (rr !== 0) return rr;
            return (b.risk_score || 0) - (a.risk_score || 0);
          });

          const map: Record<string, RiskBatchRow> = {};
          for (const r of normalized) map[r.load_id] = r;

          setRiskList(normalized);
          setRiskByLoad(map);
        }
      } catch (e: any) {
        console.warn("ff_load_risk_batch exception:", e);
        setRiskError(e?.message || "Risk batch failed");
        setRiskList([]);
        setRiskByLoad({});
      }
    } catch (e: any) {
      console.error("Insights fetch error:", e);
      Alert.alert(
        "Insights error",
        e?.message ||
          "Failed to load insights. Make sure the Phase 9 SQL functions are created and accessible under RLS."
      );
    } finally {
      setLoading(false);
    }
  }, [windowDays]);

  useEffect(() => {
    fetchAll();
  }, [fetchAll]);

  const filteredLanes = useMemo(() => {
    const q = laneQuery.trim().toLowerCase();
    if (!q) return lanes;
    return lanes.filter((x) => {
      const key = (x.lane_key || "").toLowerCase();
      const o = `${x.origin_city || ""} ${x.origin_state || ""}`.toLowerCase();
      const d = `${x.destination_city || ""} ${x.destination_state || ""}`.toLowerCase();
      return key.includes(q) || o.includes(q) || d.includes(q);
    });
  }, [lanes, laneQuery]);

  const openLoad = useCallback(
    (loadId: string) => {
      router.push(`/(tabs)/loads/${loadId}`);
    },
    [router]
  );

  // Risk distribution for the window (counts + avg)
  const riskStats = useMemo(() => {
    const rows = riskList || [];
    let low = 0,
      med = 0,
      high = 0,
      crit = 0;
    let sum = 0;
    let n = 0;

    for (const r of rows) {
      const lvl = safeLower(r.risk_level);
      const s = Number(r.risk_score ?? 0);
      if (!Number.isFinite(s)) continue;
      sum += s;
      n += 1;
      if (lvl === "critical") crit += 1;
      else if (lvl === "high") high += 1;
      else if (lvl === "medium") med += 1;
      else low += 1;
    }

    return {
      low,
      med,
      high,
      crit,
      total: n,
      avg: n ? Math.round((sum / n) * 10) / 10 : null,
    };
  }, [riskList]);

  // Top risk loads list:
  // Prefer risk batch (best), fallback to dashboard.top_risk_loads (open alert count)
  const topRiskItems = useMemo(() => {
    // If we have batch risk, show top 8 by score
    if (riskList?.length) {
      return riskList.slice(0, 8).map((r) => ({
        load_id: r.load_id,
        risk_score: r.risk_score,
        risk_level: r.risk_level,
        top_reasons: r.top_reasons,
      }));
    }

    // Fallback: Phase 9 top_risk_loads (alert-based)
    const fallback = dashboard?.top_risk_loads || [];
    return fallback.slice(0, 8).map((x) => ({
      load_id: x.load_id,
      risk_score: null,
      risk_level: null,
      top_reasons: x.last_event_message ? [x.last_event_message] : null,
    }));
  }, [dashboard?.top_risk_loads, riskList]);

  return (
    <View style={styles.container}>
      <AppHeader title="Insights" subtitle="Scorecards • Risk • Lanes" />

      <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
        {/* Window picker */}
        <View style={styles.pickerRow}>
          {WINDOWS.map((d) => {
            const active = d === windowDays;
            return (
              <TouchableOpacity
                key={d}
                onPress={() => setWindowDays(d)}
                style={[styles.pill, active && styles.pillActive]}
              >
                <Text style={[styles.pillText, active && styles.pillTextActive]}>{d}d</Text>
              </TouchableOpacity>
            );
          })}
          <TouchableOpacity onPress={fetchAll} style={styles.refreshBtn}>
            <Text style={styles.refreshText}>Refresh</Text>
          </TouchableOpacity>
        </View>

        {loading ? (
          <View style={styles.loadingWrap}>
            <ActivityIndicator />
            <Text style={styles.loadingText}>Loading insights…</Text>
          </View>
        ) : (
          <>
            {/* KPI cards (Phase 9) */}
            <View style={styles.grid}>
              <MetricCard label="Loads" value={dashboard?.total_loads ?? 0} />
              <MetricCard label="Delivered" value={dashboard?.delivered_loads ?? 0} />
              <MetricCard
                label="On-time"
                value={
                  dashboard?.on_time_delivery_pct == null ? "—" : `${dashboard.on_time_delivery_pct}%`
                }
              />
              <MetricCard label="Missing docs" value={dashboard?.missing_docs_count ?? 0} />
              <MetricCard label="SLA open" value={dashboard?.sla_breaches_open ?? 0} />
              <MetricCard label="Margin open" value={dashboard?.margin_alerts_open ?? 0} />
            </View>

            {/* Phase 10.1 Risk Distribution */}
            <Section
              title="Risk Distribution"
              subtitle={
                riskError
                  ? `Risk unavailable: ${riskError}`
                  : riskStats.total
                    ? `Window avg score: ${riskStats.avg ?? "—"}`
                    : "No risk data in this window yet."
              }
            >
              <View style={styles.grid}>
                <MetricCard label="Critical" value={riskStats.crit} />
                <MetricCard label="High" value={riskStats.high} />
                <MetricCard label="Medium" value={riskStats.med} />
                <MetricCard label="Low" value={riskStats.low} />
              </View>
            </Section>

            {/* Top Risk Loads */}
            <Section
              title="Top Risk Loads"
              subtitle={riskList?.length ? "Highest risk score (Phase 10.1)" : "Highest open alert counts (fallback)"}
            >
              {topRiskItems?.length ? (
                topRiskItems.map((r) => {
                  // Pull extra info from dashboard list if present (reference/status/origin/destination)
                  const meta = dashboard?.top_risk_loads?.find((x) => x.load_id === r.load_id);
                  const label = meta?.reference?.trim()
                    ? meta.reference
                    : r.load_id.slice(0, 8);

                  const originDest =
                    meta?.origin && meta?.destination ? `${meta.origin} → ${meta.destination}` : "—";

                  const score = typeof r.risk_score === "number" ? r.risk_score : null;
                  const level = r.risk_level ? String(r.risk_level) : null;

                  const chipLabel = score == null ? "—" : `${riskShortLabel(level)} ${score}`;
                  const chipStyle =
                    safeLower(level) === "critical"
                      ? styles.riskChipCritical
                      : safeLower(level) === "high"
                        ? styles.riskChipHigh
                        : safeLower(level) === "medium"
                          ? styles.riskChipMed
                          : styles.riskChipLow;

                  const reason =
                    (r.top_reasons || []).filter(Boolean)[0] ||
                    meta?.last_event_message ||
                    meta?.last_event_type ||
                    null;

                  return (
                    <TouchableOpacity
                      key={r.load_id}
                      style={styles.rowCard}
                      onPress={() => openLoad(r.load_id)}
                    >
                      <View style={styles.rowTop}>
                        <Text style={styles.rowTitle}>
                          {label}
                        </Text>

                        <View style={[styles.riskChip, chipStyle]}>
                          <Text style={styles.riskChipText}>{chipLabel}</Text>
                        </View>
                      </View>

                      <Text style={styles.rowSub}>{originDest}</Text>

                      <Text style={styles.rowMeta}>
                        {meta?.status ? `Status: ${meta.status}` : " "}
                        {meta?.open_alert_count != null ? ` • Alerts: ${meta.open_alert_count}` : ""}
                      </Text>

                      {reason ? (
                        <Text style={styles.rowHint} numberOfLines={2}>
                          {reason}
                        </Text>
                      ) : null}
                    </TouchableOpacity>
                  );
                })
              ) : (
                <EmptyState text="No risky loads found for this window." />
              )}
            </Section>

            {/* Top Carriers */}
            <Section title="Top Carriers" subtitle="Volume + performance">
              {carriers?.length ? (
                carriers.map((c) => (
                  <View key={c.carrier_id} style={styles.rowCard}>
                    <View style={styles.rowTop}>
                      <Text style={styles.rowTitle}>{c.carrier_name}</Text>
                      <Text style={styles.kpiInline}>{c.loads_count} loads</Text>
                    </View>
                    <Text style={styles.rowMeta}>
                      Avg margin: {c.avg_margin == null ? "—" : `$${c.avg_margin}`} • On-time:{" "}
                      {c.on_time_delivery_pct == null ? "—" : `${c.on_time_delivery_pct}%`} •
                      Accept: {c.offer_acceptance_pct == null ? "—" : `${c.offer_acceptance_pct}%`}
                    </Text>
                  </View>
                ))
              ) : (
                <EmptyState text="No carrier metrics yet for this window." />
              )}
            </Section>

            {/* Lane Intelligence */}
            <Section title="Lane Intelligence" subtitle="Search lanes and spot winners">
              <View style={styles.searchWrap}>
                <TextInput
                  value={laneQuery}
                  onChangeText={setLaneQuery}
                  placeholder="Search lane (city, state)…"
                  placeholderTextColor="#7A7A7A"
                  style={styles.searchInput}
                />
              </View>

              {filteredLanes?.length ? (
                filteredLanes.map((l) => (
                  <TouchableOpacity
                    key={l.lane_key}
                    style={styles.rowCard}
                    onPress={() => router.push(`/(tabs)/lane/${encodeURIComponent(l.lane_key)}`)}
                  >
                    <View style={styles.rowTop}>
                      <Text style={styles.rowTitle} numberOfLines={1}>
                        {l.lane_key}
                      </Text>
                      <Text style={styles.kpiInline}>{l.loads_count} loads</Text>
                    </View>
                    <Text style={styles.rowMeta}>
                      Avg margin: {l.avg_margin == null ? "—" : `$${l.avg_margin}`} • On-time:{" "}
                      {l.on_time_delivery_pct == null ? "—" : `${l.on_time_delivery_pct}%`} • Transit:{" "}
                      {l.avg_transit_days == null ? "—" : `${l.avg_transit_days}d`}
                    </Text>
                  </TouchableOpacity>
                ))
              ) : (
                <EmptyState text="No lanes match your search." />
              )}
            </Section>
          </>
        )}
      </ScrollView>
    </View>
  );
}

function Section({
  title,
  subtitle,
  children,
}: {
  title: string;
  subtitle?: string;
  children: React.ReactNode;
}) {
  return (
    <View style={styles.section}>
      <View style={styles.sectionHeader}>
        <Text style={styles.sectionTitle}>{title}</Text>
        {subtitle ? <Text style={styles.sectionSubtitle}>{subtitle}</Text> : null}
      </View>
      {children}
    </View>
  );
}

function MetricCard({ label, value }: { label: string; value: string | number }) {
  return (
    <View style={styles.metricCard}>
      <Text style={styles.metricLabel}>{label}</Text>
      <Text style={styles.metricValue}>{String(value)}</Text>
    </View>
  );
}

function EmptyState({ text }: { text: string }) {
  return (
    <View style={styles.empty}>
      <Text style={styles.emptyText}>{text}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#F7F7F7" },
  content: { padding: 16, paddingBottom: 28 },

  pickerRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    marginBottom: 12,
  },
  pill: {
    paddingVertical: 8,
    paddingHorizontal: 12,
    borderRadius: 999,
    backgroundColor: "#FFFFFF",
    borderWidth: 1,
    borderColor: "#E5E5E5",
  },
  pillActive: { backgroundColor: "#111827", borderColor: "#111827" },
  pillText: { fontSize: 13, color: "#111827", fontWeight: "600" },
  pillTextActive: { color: "#FFFFFF" },

  refreshBtn: {
    marginLeft: "auto",
    paddingVertical: 8,
    paddingHorizontal: 12,
    borderRadius: 10,
    backgroundColor: "#FFFFFF",
    borderWidth: 1,
    borderColor: "#E5E5E5",
  },
  refreshText: { fontSize: 13, fontWeight: "600", color: "#111827" },

  loadingWrap: { paddingVertical: 24, alignItems: "center", gap: 10 },
  loadingText: { color: "#444", fontWeight: "600" },

  grid: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 10,
    marginTop: 8,
    marginBottom: 10,
  },
  metricCard: {
    width: "48%",
    backgroundColor: "#FFFFFF",
    borderRadius: 14,
    padding: 12,
    borderWidth: 1,
    borderColor: "#ECECEC",
  },
  metricLabel: { fontSize: 12, color: "#6B7280", fontWeight: "600" },
  metricValue: { marginTop: 6, fontSize: 20, color: "#111827", fontWeight: "800" },

  section: { marginTop: 14 },
  sectionHeader: { marginBottom: 8 },
  sectionTitle: { fontSize: 16, fontWeight: "800", color: "#111827" },
  sectionSubtitle: { marginTop: 2, fontSize: 12, color: "#6B7280", fontWeight: "600" },

  rowCard: {
    backgroundColor: "#FFFFFF",
    borderRadius: 14,
    padding: 12,
    borderWidth: 1,
    borderColor: "#ECECEC",
    marginBottom: 10,
  },
  rowTop: { flexDirection: "row", alignItems: "center", gap: 10 },
  rowTitle: { flex: 1, fontSize: 14, fontWeight: "800", color: "#111827" },
  rowSub: { marginTop: 6, fontSize: 12, color: "#374151", fontWeight: "600" },
  rowMeta: { marginTop: 6, fontSize: 12, color: "#6B7280", fontWeight: "600" },
  rowHint: { marginTop: 6, fontSize: 12, color: "#4B5563" },

  kpiInline: { fontSize: 12, color: "#111827", fontWeight: "800" },

  searchWrap: {
    backgroundColor: "#FFFFFF",
    borderWidth: 1,
    borderColor: "#ECECEC",
    borderRadius: 14,
    paddingHorizontal: 12,
    paddingVertical: 10,
    marginBottom: 10,
  },
  searchInput: { fontSize: 14, color: "#111827" },

  empty: {
    backgroundColor: "#FFFFFF",
    borderWidth: 1,
    borderColor: "#ECECEC",
    borderRadius: 14,
    padding: 14,
  },
  emptyText: { color: "#6B7280", fontWeight: "600" },

  // Risk chip (small, consistent with your UI)
  riskChip: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
    minWidth: 74,
  },
  riskChipText: { fontSize: 11, fontWeight: "900", color: "#111827" },
  riskChipLow: { backgroundColor: "#FFFFFF", borderColor: "#E5E7EB" },
  riskChipMed: { backgroundColor: "#FFF7ED", borderColor: "#FDBA74" },
  riskChipHigh: { backgroundColor: "#FEF2F2", borderColor: "#FCA5A5" },
  riskChipCritical: { backgroundColor: "#FEE2E2", borderColor: "#EF4444" },
});
