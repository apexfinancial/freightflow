import { supabase } from "@/lib/supabase";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useEffect, useMemo, useState } from "react";
import { ActivityIndicator, ScrollView, StyleSheet, Text, TouchableOpacity, View } from "react-native";

type RiskLevel = "low" | "medium" | "high" | "critical";

const safeLower = (v: any) => (typeof v === "string" ? v.toLowerCase() : "");
const riskShortLabel = (lvl?: string | null) => {
  const v = safeLower(lvl);
  if (v === "critical") return "CRIT";
  if (v === "high") return "HIGH";
  if (v === "medium") return "MED";
  return "LOW";
};

export default function LaneDetailScreen() {
  const { key } = useLocalSearchParams<{ key: string }>();
  const router = useRouter();

  const [loading, setLoading] = useState(true);
  const [data, setData] = useState<any>(null);
  const [error, setError] = useState<string | null>(null);

  // Phase 10.1: per-recent-load risk (best-effort)
  const [riskByLoad, setRiskByLoad] = useState<Record<string, { score: number; level: string; reasons?: string[] }>>(
    {}
  );

  const DAYS = 180;
  const CARRIERS = 20;
  const RECENT = 10;

  useEffect(() => {
    if (!key) return;

    const fetchLane = async () => {
      setLoading(true);
      setError(null);

      const { data, error } = await supabase.rpc("ff_metrics_lane_detail", {
        p_lane_key: key,
        p_days: DAYS,
        p_carriers: CARRIERS,
        p_recent: RECENT,
      });

      if (error) {
        console.error("Lane detail fetch error", error);
        setError(error.message);
        setData(null);
        setRiskByLoad({});
        setLoading(false);
        return;
      }

      setData(data);

      // Best-effort risk for recent loads (small list => ok to call individually)
      try {
        const recentLoads: any[] = data?.recent_loads || [];
        const ids = recentLoads.map((x) => String(x?.load_id || "")).filter(Boolean);

        if (!ids.length) {
          setRiskByLoad({});
          setLoading(false);
          return;
        }

        const results = await Promise.all(
          ids.map(async (id) => {
            const r = await supabase.rpc("ff_load_risk", { p_load_id: id });
            if (r.error) return { id, ok: false as const, error: r.error };
            const payload = r.data as any;

            const score = Number(payload?.risk_score ?? 0);
            const level = String(payload?.risk_level ?? "low");
            const reasons =
              Array.isArray(payload?.components) && payload.components.length
                ? payload.components
                    .map((c: any) => c?.label)
                    .filter(Boolean)
                    .slice(0, 2)
                : Array.isArray(payload?.signals?.missing_docs)
                  ? payload.signals.missing_docs.map((d: string) => `Missing ${String(d).toUpperCase()}`).slice(0, 2)
                  : [];

            return { id, ok: true as const, score, level, reasons };
          })
        );

        const map: Record<string, { score: number; level: string; reasons?: string[] }> = {};
        for (const x of results) {
          if (!x.ok) continue;
          map[x.id] = { score: x.score, level: x.level, reasons: x.reasons };
        }
        setRiskByLoad(map);
      } catch (e) {
        console.warn("Lane recent load risk fetch failed:", e);
        setRiskByLoad({});
      }

      setLoading(false);
    };

    fetchLane();
  }, [key]);

  const summary = data?.summary || {};
  const carriers = data?.top_carriers || [];
  const loads = data?.recent_loads || [];

  const recentRiskStats = useMemo(() => {
    const ids = (loads || []).map((l: any) => String(l?.load_id || "")).filter(Boolean);
    if (!ids.length) return { avg: null as number | null, high: 0, crit: 0, total: 0 };

    let sum = 0;
    let n = 0;
    let high = 0;
    let crit = 0;

    for (const id of ids) {
      const r = riskByLoad[id];
      if (!r) continue;
      const s = Number(r.score ?? 0);
      if (!Number.isFinite(s)) continue;
      sum += s;
      n += 1;
      const lvl = safeLower(r.level);
      if (lvl === "critical") crit += 1;
      else if (lvl === "high") high += 1;
    }

    return { avg: n ? Math.round((sum / n) * 10) / 10 : null, high, crit, total: n };
  }, [loads, riskByLoad]);

  if (loading) {
    return (
      <View style={styles.center}>
        <ActivityIndicator size="large" />
      </View>
    );
  }

  if (error) {
    return (
      <View style={styles.center}>
        <Text style={styles.error}>{error}</Text>
      </View>
    );
  }

  return (
    <ScrollView contentContainerStyle={styles.container}>
      <Text style={styles.title}>{key}</Text>

      <View style={styles.grid}>
        <Stat label="Loads" value={summary.loads_count} />
        <Stat label="Avg Margin" value={summary.avg_margin ? `$${summary.avg_margin}` : "—"} />
        <Stat label="On-time %" value={summary.on_time_delivery_pct ?? "—"} />
        <Stat label="Avg Transit" value={summary.avg_transit_days ?? "—"} />
      </View>

      {/* Phase 10.1: small lane risk summary from recent loads */}
      <View style={styles.riskWrap}>
        <Text style={styles.riskTitle}>Recent Load Risk (last {RECENT})</Text>
        <Text style={styles.riskMeta}>
          Avg: {recentRiskStats.avg == null ? "—" : recentRiskStats.avg} • High: {recentRiskStats.high} • Critical:{" "}
          {recentRiskStats.crit}
        </Text>
      </View>

      <Section title="Top Carriers">
        {carriers.length ? (
          carriers.map((c: any) => (
            <View key={c.carrier_id} style={styles.card}>
              <Text style={styles.bold}>{c.carrier_name}</Text>
              <Text style={styles.meta}>
                {c.loads_count} loads • ${c.avg_margin} avg margin • {c.on_time_delivery_pct}% on-time
              </Text>
            </View>
          ))
        ) : (
          <Text style={styles.empty}>No carrier data.</Text>
        )}
      </Section>

      <Section title="Recent Loads">
        {loads.length ? (
          loads.map((l: any) => {
            const rid = String(l.load_id || "");
            const r = riskByLoad[rid];
            const level = r?.level ?? "low";
            const score = typeof r?.score === "number" ? r.score : Number(r?.score ?? 0);

            const chipStyle =
              safeLower(level) === "critical"
                ? styles.riskChipCritical
                : safeLower(level) === "high"
                  ? styles.riskChipHigh
                  : safeLower(level) === "medium"
                    ? styles.riskChipMed
                    : styles.riskChipLow;

            const reason = (r?.reasons || []).filter(Boolean)[0] || null;

            return (
              <TouchableOpacity
                key={l.load_id}
                style={styles.card}
                onPress={() =>
                  router.push({
                    pathname: "/(tabs)/loads/[id]",
                    params: { id: l.load_id },
                  })
                }
              >
                <View style={styles.rowTop}>
                  <Text style={[styles.bold, { flex: 1 }]} numberOfLines={1}>
                    {l.reference}
                  </Text>

                  {r ? (
                    <View style={[styles.riskChip, chipStyle]}>
                      <Text style={styles.riskChipText}>
                        {riskShortLabel(level)} {Number.isFinite(score) ? score : "—"}
                      </Text>
                    </View>
                  ) : null}
                </View>

                <Text style={styles.meta}>
                  {l.origin} → {l.destination}
                </Text>

                <Text style={styles.meta}>
                  Status: {l.status} • Margin: ${l.margin} • Alerts: {l.open_alert_count}
                </Text>

                {reason ? (
                  <Text style={styles.riskReason} numberOfLines={2}>
                    {reason}
                  </Text>
                ) : null}
              </TouchableOpacity>
            );
          })
        ) : (
          <Text style={styles.empty}>No recent loads.</Text>
        )}
      </Section>
    </ScrollView>
  );
}

function Stat({ label, value }: { label: string; value: any }) {
  return (
    <View style={styles.stat}>
      <Text style={styles.statValue}>{value ?? "—"}</Text>
      <Text style={styles.statLabel}>{label}</Text>
    </View>
  );
}

function Section({ title, children }: { title: string; children: any }) {
  return (
    <View style={styles.section}>
      <Text style={styles.sectionTitle}>{title}</Text>
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { padding: 16 },
  center: { flex: 1, alignItems: "center", justifyContent: "center" },
  title: { fontSize: 20, fontWeight: "700", marginBottom: 16 },
  grid: {
    flexDirection: "row",
    flexWrap: "wrap",
    justifyContent: "space-between",
    marginBottom: 16,
  },
  stat: {
    width: "48%",
    backgroundColor: "#f2f2f2",
    borderRadius: 12,
    padding: 12,
    marginBottom: 12,
  },
  statValue: { fontSize: 18, fontWeight: "700" },
  statLabel: { color: "#666", marginTop: 4 },

  riskWrap: {
    backgroundColor: "#ffffff",
    borderRadius: 12,
    padding: 12,
    borderWidth: 1,
    borderColor: "#ececec",
    marginBottom: 20,
  },
  riskTitle: { fontSize: 13, fontWeight: "800", color: "#111827" },
  riskMeta: { marginTop: 6, fontSize: 12, fontWeight: "600", color: "#6B7280" },

  section: { marginBottom: 24 },
  sectionTitle: { fontSize: 16, fontWeight: "700", marginBottom: 8 },
  card: {
    backgroundColor: "#f7f7f7",
    borderRadius: 12,
    padding: 12,
    marginBottom: 10,
  },
  rowTop: { flexDirection: "row", alignItems: "center", gap: 10 },
  bold: { fontWeight: "600" },
  meta: { color: "#666", marginTop: 2 },
  empty: { color: "#999", fontStyle: "italic" },
  error: { color: "red" },

  riskReason: { marginTop: 6, color: "#374151", fontWeight: "600" },

  riskChip: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
    minWidth: 74,
    backgroundColor: "#fff",
  },
  riskChipText: { fontSize: 11, fontWeight: "900", color: "#111827" },
  riskChipLow: { borderColor: "#e5e7eb" },
  riskChipMed: { backgroundColor: "#fff7ed", borderColor: "#fdba74" },
  riskChipHigh: { backgroundColor: "#fef2f2", borderColor: "#fca5a5" },
  riskChipCritical: { backgroundColor: "#fee2e2", borderColor: "#ef4444" },
});
