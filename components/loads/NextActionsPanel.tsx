import { useActionQueue } from "@/hooks/useActionQueue";
import React, { useMemo, useState } from "react";
import { ActivityIndicator, Pressable, Text, View } from "react-native";

export function NextActionsPanel({ loadId }: { loadId: string }) {
  const { actions, loading, error, refreshing, refetch, completeAction } =
    useActionQueue(loadId);

  const [busyId, setBusyId] = useState<string | null>(null);

  const top = useMemo(() => actions.slice(0, 6), [actions]);

  return (
    <View style={{ marginTop: 12, padding: 12, borderRadius: 12, borderWidth: 1 }}>
      <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
        <Text style={{ fontSize: 16, fontWeight: "800" }}>Next Actions</Text>

        <Pressable onPress={refetch} disabled={refreshing || loading}>
          <Text style={{ fontSize: 12, opacity: refreshing || loading ? 0.5 : 1 }}>
            {refreshing ? "Refreshing…" : "Refresh"}
          </Text>
        </Pressable>
      </View>

      {loading ? (
        <View style={{ paddingVertical: 12 }}>
          <ActivityIndicator />
        </View>
      ) : error ? (
        <View style={{ marginTop: 10 }}>
          <Text style={{ opacity: 0.8 }}>{error}</Text>
        </View>
      ) : top.length === 0 ? (
        <View style={{ marginTop: 10 }}>
          <Text style={{ opacity: 0.8 }}>No actions right now.</Text>
        </View>
      ) : (
        <View style={{ marginTop: 10, gap: 10 }}>
          {top.map((a) => (
            <View key={a.id} style={{ padding: 10, borderRadius: 10, borderWidth: 1 }}>
              <View
                style={{
                  flexDirection: "row",
                  justifyContent: "space-between",
                  alignItems: "center",
                  gap: 8,
                }}
              >
                <View style={{ flex: 1 }}>
                  <Text style={{ fontWeight: "800" }}>{a.title || "Next action"}</Text>

                  {!!a.due_at && (
                    <Text style={{ fontSize: 12, opacity: 0.7, marginTop: 2 }}>
                      Due: {new Date(a.due_at).toLocaleString()}
                    </Text>
                  )}
                </View>

                <Pressable
                  onPress={async () => {
                    try {
                      setBusyId(a.id);
                      await completeAction(a.id);
                    } finally {
                      setBusyId(null);
                    }
                  }}
                  disabled={busyId === a.id}
                  style={{
                    paddingHorizontal: 10,
                    paddingVertical: 8,
                    borderRadius: 10,
                    borderWidth: 1,
                    opacity: busyId === a.id ? 0.6 : 1,
                  }}
                >
                  <Text style={{ fontWeight: "800" }}>
                    {busyId === a.id ? "Done…" : "Complete"}
                  </Text>
                </Pressable>
              </View>

              {a.reasonsText?.length ? (
                <View style={{ marginTop: 8, gap: 4 }}>
                  <Text style={{ fontSize: 12, opacity: 0.75, fontWeight: "800" }}>
                    Why:
                  </Text>
                  {a.reasonsText.slice(0, 4).map((r: string, idx: number) => (
                    <Text key={idx} style={{ fontSize: 12, opacity: 0.75 }}>
                      • {r}
                    </Text>
                  ))}
                </View>
              ) : null}
            </View>
          ))}
        </View>
      )}
    </View>
  );
}
