// app/(tabs)/lane/[laneKey].tsx
import { useLocalSearchParams, useRouter } from "expo-router";
import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
    ActivityIndicator,
    Alert,
    ScrollView,
    StyleSheet,
    Text,
    TouchableOpacity,
    View,
} from "react-native";
import { AppHeader } from "../../../components/AppHeader";
import { supabase } from "../../../lib/supabase";

type LaneDetailResponse = {
  lane_key: string;
  window_days: number;
  summary: {
    loads_count: number;
    avg_margin: number | null;
    on_time_delivery_pct: number | null;
    avg_transit_days: number | null;
  };
  top_carriers: Array<{
    carrier_id: string;
    carrier_name: string;
    loads_count: number;
    avg_margin: number | null;
    on_time_delivery_pct: number | null;
  }>;
  recent_loads: Array<{
    load_id: string;
    reference?: string | null;
    status?: string | null;
    pickup_date?: string | null;
    delivery_date?: string | null;
    delivered_at?: string | null;
    margin?: number | null;
    open_alert_count?: number | null;
    origin?: string | null;
    destination?: string | null;
  }>;
};

const WINDOWS = [30, 90, 180] as const;

export default function LaneDetailScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ laneKey?: string }>();

  const laneKey = useMemo(() => {
    const raw = params.laneKey ? String(params.laneKey) : "";
    // We push using encodeURIComponent, so decode here
    try {
      return decodeURIComponent(raw);
    } catch {
      return raw;
    }
  }, [params.laneKey]);

  const [windowDays, setWindowDays] = useState<(typeof WINDOWS)[number]>(180);
  const [loading, setLoading] = useState(true);
  const [data, setData] = useState<LaneDetailResponse | null>(null);

  const fetchLane = useCallback(async () => {
    if (!laneKey) return;
    setLoading(true);
    try {
      const res = await supabase.rpc("ff_metrics_lane_detail", {
        p_lane_key: laneKey,
        p_days: windowDays,
        p_recent: 20,
        p_carriers: 10,
      });
      if (res.error) throw res.error;

      setData(res.data as LaneDetailResponse);
    } catch (e: any) {
      console.error("Lane detail fetch error:", e);
      Alert.alert(
        "Lane details error",
        e?.message || "Failed to load lane details."
      );
    } finally {
      setLoading(false);
    }
  }, [laneKey, windowDays]);

  useEffect(() => {
    fetchLane();
  }, [fetchLane]);

  const openLoad = useCallback(
    (loadId: string) => router.push(`/(tabs)/loads/${loadId}`),
    [router]
  );

  return (
    <View style={styles.container}>
      <AppHeader title="Lane" subtitle={laneKey || "—"} />

      <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
        {/* Window selector */}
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

          <TouchableOpacity onPress={fetchLane} style={styles.refreshBtn}>
            <Text style={styles.refreshText}>Refresh</Text>
          </TouchableOpacity>
        </View>

        {loading ? (
          <View style={styles.loadingWrap}>
            <ActivityIndicator />
            <Text style={styles.loadingText}>Loading lane intelligence…</Text>
          </View>
        ) : (
          <>
            {/* Summary cards */}
            <View style={styles.grid}>
              <MetricCard label="Loads" value={data?.summary?.loads_count ?? 0} />
              <MetricCard
                label="Avg margin"
                value={data?.summary?.avg_margin == null ? "—" : `$${data.summary.avg_margin}`}
              />
              <MetricCard
                label="On-time"
                value={
                  data?.summary?.on_time_delivery_pct == null
                    ? "—"
                    : `${data.summary.on_time_delivery_pct}%`
                }
              />
              <MetricCard
                label="Transit"
                value={data?.summary?.avg_transit_days == null ? "—" : `${data.summary.avg_transit_days}d`}
              />
            </View>

            {/* Top carriers */}
            <Section title="Top Carriers on this Lane" subtitle="Ranked by volume + performance">
              {data?.top_carriers?.length ? (
                data.top_carriers.map((c) => (
                  <View key={c.carrier_id} style={styles.rowCard}>
                    <View style={styles.rowTop}>
                      <Text style={styles.rowTitle}>{c.carrier_name}</Text>
                      <Text style={styles.kpiInline}>{c.loads_count} loads</Text>
                    </View>
                    <Text style={styles.rowMeta}>
                      Avg margin: {c.avg_margin == null ? "—" : `$${c.avg_margin}`} • On-time:{" "}
                      {c.on_time_delivery_pct == null ? "—" : `${c.on_time_delivery_pct}%`}
                    </Text>
                  </View>
                ))
              ) : (
                <EmptyState text="No carrier stats found for this lane/window yet." />
              )}
            </Section>

            {/* Recent loads */}
            <Section title="Recent Loads" subtitle="Tap to open load details">
              {data?.recent_loads?.length ? (
                data.recent_loads.map((l) => (
                  <TouchableOpacity
                    key={l.load_id}
                    style={styles.rowCard}
                    onPress={() => openLoad(l.load_id)}
                  >
                    <View style={styles.rowTop}>
                      <Text style={styles.rowTitle}>
                        {l.reference?.trim() ? l.reference : l.load_id.slice(0, 8)}
                      </Text>

                      <View style={styles.badge}>
                        <Text style={styles.badgeText}>{l.open_alert_count ?? 0}</Text>
                      </View>
                    </View>

                    <Text style={styles.rowSub}>
                      {(l.origin || "—")} → {(l.destination || "—")}
                    </Text>

                    <Text style={styles.rowMeta}>
                      {l.status ? `Status: ${l.status}` : " "}
                      {l.margin != null ? ` • Margin: $${l.margin}` : ""}
                    </Text>
                  </TouchableOpacity>
                ))
              ) : (
                <EmptyState text="No recent loads found for this lane/window." />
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

  badge: {
    minWidth: 34,
    paddingVertical: 4,
    paddingHorizontal: 8,
    borderRadius: 999,
    backgroundColor: "#111827",
    alignItems: "center",
    justifyContent: "center",
  },
  badgeText: { color: "#FFFFFF", fontWeight: "900", fontSize: 12 },

  kpiInline: { fontSize: 12, color: "#111827", fontWeight: "800" },

  empty: {
    backgroundColor: "#FFFFFF",
    borderWidth: 1,
    borderColor: "#ECECEC",
    borderRadius: 14,
    padding: 14,
  },
  emptyText: { color: "#6B7280", fontWeight: "600" },
});
