// app/(carrier)/loads/index.tsx
import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  FlatList,
  Pressable,
  RefreshControl,
  SafeAreaView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { useRouter } from "expo-router";

// ✅ NOTE: your Supabase client is at /lib/supabase.ts (project root)
// This file lives at app/(carrier)/loads/index.tsx, so we go up 3 levels:
import { supabase } from "../../../lib/supabase";

type LoadRow = {
  id: string;
  status?: string | null;
  reference_number?: string | null;

  pickup_at?: string | null;
  delivery_at?: string | null;

  origin_city?: string | null;
  origin_state?: string | null;
  destination_city?: string | null;
  destination_state?: string | null;

  shipper_name?: string | null;
};

type CarrierCompliance = {
  carrier_id: string;
  insurance_valid: boolean;
  insurance_expired: boolean;
  has_w9: boolean;
  has_rate_agreement: boolean;
  has_insurance_doc: boolean;
};

function formatDateTime(iso?: string | null) {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleString();
}

function getMissingCount(flags: CarrierCompliance | null) {
  if (!flags) return 0;
  const missing =
    (flags.insurance_valid ? 0 : 1) +
    (flags.has_w9 ? 0 : 1) +
    (flags.has_rate_agreement ? 0 : 1) +
    (flags.has_insurance_doc ? 0 : 1);
  return missing;
}

async function getMyCarrierId(): Promise<string | null> {
  // carrier_users: (user_id, carrier_id)
  const { data, error } = await supabase
    .from("carrier_users")
    .select("carrier_id")
    .eq("user_id", (await supabase.auth.getUser()).data.user?.id ?? "")
    .limit(1)
    .maybeSingle();

  if (error) return null;
  return data?.carrier_id ?? null;
}

export default function CarrierLoadsIndex() {
  const router = useRouter();

  const [carrierId, setCarrierId] = useState<string | null>(null);
  const [loads, setLoads] = useState<LoadRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const [query, setQuery] = useState(""); // optional if you add a search UI later

  // cache compliance by carrierId (one per carrier in your flow)
  const [carrierCompliance, setCarrierCompliance] = useState<CarrierCompliance | null>(null);
  const missingCount = useMemo(() => getMissingCount(carrierCompliance), [carrierCompliance]);

  const loadCompliance = useCallback(
    async (cid: string) => {
      // carrier_compliance_flags is a VIEW (read-only)
      const { data, error } = await supabase
        .from("carrier_compliance_flags")
        .select("carrier_id, insurance_valid, insurance_expired, has_w9, has_rate_agreement, has_insurance_doc")
        .eq("carrier_id", cid)
        .maybeSingle();

      if (!error && data) setCarrierCompliance(data as CarrierCompliance);
    },
    []
  );

  const load = useCallback(
    async (opts?: { refresh?: boolean }) => {
      const isRefresh = !!opts?.refresh;
      setLoading(!isRefresh);
      setRefreshing(isRefresh);

      try {
        const cid = carrierId ?? (await getMyCarrierId());
        if (!cid) {
          setLoads([]);
          return;
        }
        if (!carrierId) setCarrierId(cid);

        // Loads assigned to this carrier
        const { data, error } = await supabase
          .from("loads")
          .select(
            "id, status, reference_number, pickup_at, delivery_at, origin_city, origin_state, destination_city, destination_state, shipper_name"
          )
          .eq("carrier_id", cid)
          .order("pickup_at", { ascending: false });

        if (error) throw error;

        const rows = (data ?? []) as LoadRow[];
        setLoads(rows);

        // Compliance is independent of loads; fetch once
        await loadCompliance(cid);
      } catch (e) {
        // keep UI stable even if query fails
        setLoads([]);
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [carrierId, loadCompliance]
  );

  useEffect(() => {
    load();
  }, [load]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return loads;

    return loads.filter((l) => {
      const hay = [
        l.reference_number,
        l.status,
        l.shipper_name,
        l.origin_city,
        l.origin_state,
        l.destination_city,
        l.destination_state,
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      return hay.includes(q);
    });
  }, [loads, query]);

  const renderItem = useCallback(
    ({ item }: { item: LoadRow }) => {
      const title =
        item.reference_number?.trim() ||
        `${item.origin_city ?? ""}${item.origin_state ? ", " + item.origin_state : ""} → ${
          item.destination_city ?? ""
        }${item.destination_state ? ", " + item.destination_state : ""}`.trim();

      return (
        <Pressable
          style={({ pressed }) => [styles.card, pressed && styles.cardPressed]}
          onPress={() => router.push(`/(carrier)/loads/${item.id}`)}
        >
          <View style={styles.cardTopRow}>
            <Text style={styles.title} numberOfLines={1}>
              {title || "Load"}
            </Text>

            {!!item.status && (
              <View style={styles.badge}>
                <Text style={styles.badgeText}>{String(item.status).toUpperCase()}</Text>
              </View>
            )}
          </View>

          <View style={styles.metaRow}>
            <Text style={styles.metaText} numberOfLines={1}>
              Pickup: {formatDateTime(item.pickup_at) || "—"}
            </Text>
            <Text style={styles.metaText} numberOfLines={1}>
              Delivery: {formatDateTime(item.delivery_at) || "—"}
            </Text>
          </View>

          {missingCount > 0 && (
            <View style={styles.complianceChipRow}>
              <View style={styles.complianceChip}>
                <Text style={styles.complianceChipText}>Compliance: {missingCount} missing</Text>
              </View>
            </View>
          )}
        </Pressable>
      );
    },
    [missingCount, router]
  );

  return (
    <SafeAreaView style={styles.container}>
      <View style={styles.header}>
        <Text style={styles.headerTitle}>My Loads</Text>
        {missingCount > 0 ? (
          <Text style={styles.headerSubTitle}>
            Upload missing docs to unlock actions ({missingCount} missing).
          </Text>
        ) : (
          <Text style={styles.headerSubTitle}>All compliance docs on file.</Text>
        )}
      </View>

      {loading ? (
        <View style={styles.center}>
          <ActivityIndicator />
          <Text style={styles.subtle}>Loading loads…</Text>
        </View>
      ) : (
        <FlatList
          data={filtered}
          keyExtractor={(item) => item.id}
          renderItem={renderItem}
          contentContainerStyle={filtered.length ? styles.list : styles.emptyList}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => load({ refresh: true })} />}
          ListEmptyComponent={
            <View style={styles.center}>
              <Text style={styles.emptyTitle}>No loads assigned</Text>
              <Text style={styles.subtle}>Only loads assigned to your carrier appear here.</Text>
            </View>
          }
        />
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#F8FAFC" },

  header: { paddingHorizontal: 16, paddingTop: 12, paddingBottom: 10 },
  headerTitle: { fontSize: 24, fontWeight: "900", color: "#0F172A" },
  headerSubTitle: { marginTop: 4, color: "#475569" },

  list: { paddingHorizontal: 12, paddingBottom: 16 },
  emptyList: { flexGrow: 1, paddingHorizontal: 12, paddingBottom: 16 },

  card: {
    backgroundColor: "#FFFFFF",
    borderRadius: 14,
    padding: 14,
    marginVertical: 8,
    borderWidth: 1,
    borderColor: "#E2E8F0",
  },
  cardPressed: { opacity: 0.85 },

  cardTopRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 10 },
  title: { flex: 1, fontSize: 16, fontWeight: "800", color: "#0F172A" },

  badge: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 999,
    backgroundColor: "#F1F5F9",
  },
  badgeText: { fontSize: 12, fontWeight: "900", color: "#0F172A" },

  metaRow: { marginTop: 10, flexDirection: "row", justifyContent: "space-between", gap: 12 },
  metaText: { flex: 1, color: "#334155" },

  complianceChipRow: { marginTop: 10, flexDirection: "row" },
  complianceChip: {
    alignSelf: "flex-start",
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 999,
    backgroundColor: "rgba(220, 38, 38, 0.10)",
    borderWidth: 1,
    borderColor: "rgba(220, 38, 38, 0.25)",
  },
  complianceChipText: { fontSize: 12, fontWeight: "800", color: "#991B1B" },

  center: { flex: 1, alignItems: "center", justifyContent: "center", gap: 8 },
  subtle: { color: "#64748B" },
  emptyTitle: { fontSize: 16, fontWeight: "900", color: "#0F172A" },
});
