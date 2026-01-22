// app/(tabs)/documents/index.tsx
import * as Linking from "expo-linking";
import { useLocalSearchParams, useRouter } from "expo-router";
import React, { useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Pressable,
  StyleSheet,
  Text,
  View
} from "react-native";
import { supabase } from "../../../lib/supabase";

type DocumentRow = {
  id: string;
  name: string | null;
  description: string | null;
  notes: string | null;
  type: string | null;
  created_at: string | null;
  updated_at: string | null;

  bucket?: string | null; // if you use this (optional)
  path?: string | null; // if you use this (optional)
  file_path?: string | null; // legacy (optional)
  url?: string | null; // legacy (optional)

  load_id?: string | null;
  carrier_id?: string | null;
  shipper_id?: string | null;
  broker_id?: string | null;
  user_id?: string | null;

  size_bytes?: number | null;
  mime_type?: string | null;
};

function formatDate(iso: string | null | undefined) {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleDateString();
}

function safeFileName(name: string) {
  return name.replace(/[^\w.\- ]+/g, "_").trim();
}

async function openUrl(url: string) {
  const can = await Linking.canOpenURL(url);
  if (!can) {
    Alert.alert("Unable to open", "No app can open this link.");
    return;
  }
  await Linking.openURL(url);
}

async function getSignedUrlForDoc(doc: DocumentRow) {
  // Supports BOTH patterns:
  // 1) doc.url already present
  // 2) doc.bucket + doc.path (preferred)
  // 3) doc.file_path (legacy) — assumes same bucket name if you keep it there
  if (doc.url) return doc.url;

  const bucket = doc.bucket || "load_files"; // <-- adjust if your bucket name differs
  const path = doc.path || doc.file_path;

  if (!path) return null;

  // Create a short-lived signed URL
  const { data, error } = await supabase.storage
    .from(bucket)
    .createSignedUrl(path, 60 * 10); // 10 minutes

  if (error) {
    console.error("createSignedUrl error:", error);
    return null;
  }
  return data?.signedUrl ?? null;
}

export default function DocumentsIndex() {

  // ✅ 9.4D: allow opening Documents scoped to a specific load (from Alerts / Load)
  const router = useRouter();
  const params = useLocalSearchParams<{ load_id?: string; from?: string; alert_id?: string; alertType?: string }>();
  const scopedLoadId = useMemo(() => {
    const v: any = (params as any)?.load_id;
    if (!v) return null;
    return Array.isArray(v) ? (v[0] ?? null) : String(v);
  }, [params]);

  const [docs, setDocs] = useState<DocumentRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  // Simple search/filter (kept minimal to avoid regressions)
  const [query, setQuery] = useState("");

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return docs;
    return docs.filter((d) => {
      const hay = [
        d.name,
        d.description,
        d.notes,
        d.type,
        d.mime_type,
        d.path,
        d.file_path,
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      return hay.includes(q);
    });
  }, [docs, query]);

  const fetchDocs = async () => {
    try {
      const { data: sessData } = await supabase.auth.getSession();
      const uid = sessData.session?.user?.id;
      if (!uid) {
        setDocs([]);
        return;
      }

      // NOTE:
      // This query assumes you already have RLS policies limiting visibility
      // appropriately for broker/carrier/shipper roles.
      let q = supabase
        .from("documents")
        .select(
          `
          id,
          name,
          description,
          notes,
          type,
          created_at,
          updated_at,
          url,
          bucket,
          path,
          file_path,
          load_id,
          carrier_id,
          shipper_id,
          broker_id,
          user_id,
          size_bytes,
          mime_type
        `
        );

      // ✅ 9.4D: scope to a single load when provided via route params
      if (scopedLoadId) {
        q = q.eq("load_id", scopedLoadId);
      }

      const { data, error } = await q.order("created_at", { ascending: false });
if (error) throw error;

      setDocs((data ?? []) as DocumentRow[]);
    } catch (e: any) {
      console.error("fetchDocs error:", e);
      Alert.alert("Error", e?.message ?? "Failed to load documents.");
      setDocs([]);
    }
  };

  useEffect(() => {
    (async () => {
      setLoading(true);
      await fetchDocs();
      setLoading(false);
    })();
  }, []);

  const onRefresh = async () => {
    setRefreshing(true);
    await fetchDocs();
    setRefreshing(false);
  };

  const onOpen = async (doc: DocumentRow) => {
    const signed = await getSignedUrlForDoc(doc);
    if (!signed) {
      Alert.alert(
        "Missing file location",
        "This document row doesn’t have a URL/path to open."
      );
      return;
    }
    await openUrl(signed);
  };

  const renderItem = ({ item }: { item: DocumentRow }) => {
    const title = item.name || "Untitled document";
    const sub = [
      item.type ? item.type.toUpperCase() : null,
      item.mime_type ? item.mime_type : null,
      item.created_at ? `Created ${formatDate(item.created_at)}` : null,
    ]
      .filter(Boolean)
      .join(" • ");

    return (
      <View style={styles.card}>
        <Text style={styles.title}>{title}</Text>
        {!!sub && <Text style={styles.sub}>{sub}</Text>}

        {!!item.description && (
          <Text style={styles.body} numberOfLines={3}>
            {item.description}
          </Text>
        )}

        {!!item.notes && (
          <Text style={styles.notes} numberOfLines={3}>
            Notes: {item.notes}
          </Text>
        )}

        <View style={styles.row}>
          <Pressable style={styles.btn} onPress={() => onOpen(item)}>
            <Text style={styles.btnText}>Open</Text>
          </Pressable>
        </View>
      </View>
    );
  };

  if (loading) {
    return (
      <View style={styles.center}>
        <ActivityIndicator />
        <Text style={styles.centerText}>Loading documents…</Text>
      </View>
    );
  }

  return (
    <View style={styles.container}>

      {!!scopedLoadId && (
        <View style={styles.scopeBanner}>
          <Text style={styles.scopeTitle}>Showing documents for this load</Text>
          <Text style={styles.scopeSub}>Load ID: {scopedLoadId}</Text>
          <Pressable onPress={() => router.back()} style={styles.scopeBtn}>
            <Text style={styles.scopeBtnText}>Back</Text>
          </Pressable>
        </View>
      )}


      {/* Lightweight header to avoid importing new UI components (no regression) */}
      <View style={styles.header}>
        <Text style={styles.h1}>Documents</Text>
        <Text style={styles.h2}>
          View and open load/carrier/shipper documents.
        </Text>

        <View style={styles.searchBox}>
          <Text style={styles.searchLabel}>Search:</Text>
          <Pressable
            style={styles.searchPill}
            onPress={() => {
              Alert.prompt?.(
                "Search documents",
                "Type a keyword to filter documents.",
                (txt) => setQuery(txt ?? ""),
                "plain-text",
                query
              );
            }}
          >
            <Text style={styles.searchText}>
              {query ? query : "Tap to search"}
            </Text>
          </Pressable>
          {!!query && (
            <Pressable style={styles.clearBtn} onPress={() => setQuery("")}>
              <Text style={styles.clearText}>Clear</Text>
            </Pressable>
          )}
        </View>

        <Pressable style={styles.refreshBtn} onPress={onRefresh}>
          <Text style={styles.refreshText}>
            {refreshing ? "Refreshing…" : "Refresh"}
          </Text>
        </Pressable>
      </View>

      <FlatList
        data={filtered}
        keyExtractor={(i) => i.id}
        renderItem={renderItem}
        contentContainerStyle={{ padding: 16 }}
        ListEmptyComponent={
          <Text style={styles.empty}>No documents found.</Text>
        }
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#f5f5f7" },
  center: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    padding: 16,
  },
  centerText: { marginTop: 10, color: "#6b7280" },

  header: {
    paddingTop: 16,
    paddingHorizontal: 16,
    paddingBottom: 10,
  },
  h1: { fontSize: 26, fontWeight: "800", color: "#111827" },
  h2: { marginTop: 4, color: "#6b7280" },

  searchBox: {
    marginTop: 12,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  searchLabel: { fontWeight: "700", color: "#111827" },
  searchPill: {
    flex: 1,
    borderWidth: 1,
    borderColor: "#e5e7eb",
    backgroundColor: "#fff",
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  searchText: { color: "#111827" },
  clearBtn: {
    paddingHorizontal: 10,
    paddingVertical: 10,
  },
  clearText: { color: "#2563eb", fontWeight: "700" },

  refreshBtn: {
    marginTop: 10,
    alignSelf: "flex-start",
    borderWidth: 1,
    borderColor: "#e5e7eb",
    backgroundColor: "#fff",
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  refreshText: { fontWeight: "700", color: "#111827" },

  card: {
    backgroundColor: "#fff",
    borderRadius: 16,
    padding: 14,
    marginBottom: 12,
    borderWidth: 1,
    borderColor: "#e5e7eb",
  },
  title: { fontSize: 16, fontWeight: "800", color: "#111827" },
  sub: { marginTop: 4, color: "#6b7280" },
  body: { marginTop: 8, color: "#374151" },
  notes: { marginTop: 8, color: "#4b5563" },

  scopeBanner: {
    marginTop: 12,
    padding: 12,
    borderRadius: 14,
    backgroundColor: "#eef2ff",
    borderWidth: 1,
    borderColor: "#c7d2fe",
  },
  scopeTitle: { fontSize: 15, fontWeight: "800", color: "#111827" },
  scopeSub: { marginTop: 4, color: "#374151" },
  scopeBtn: {
    marginTop: 10,
    alignSelf: "flex-start",
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 10,
    backgroundColor: "#111827",
  },
  scopeBtnText: { color: "#fff", fontWeight: "800" },


  row: { marginTop: 12, flexDirection: "row", gap: 10 },
  btn: {
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 10,
    backgroundColor: "#111827",
  },
  btnText: { color: "#fff", fontWeight: "800" },

  empty: { textAlign: "center", marginTop: 40, color: "#6b7280" },
});
