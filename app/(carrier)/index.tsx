// app/(carrier)/index.tsx
import React, { useEffect } from "react";
import { ActivityIndicator, SafeAreaView, StyleSheet, Text, View } from "react-native";
import { useRouter } from "expo-router";
import { supabase } from "../../lib/supabase";

/**
 * Carrier root route.
 * Goal: never render broker UI here.
 *
 * Behavior:
 * - If not signed in -> /login
 * - If signed in -> /(carrier)/loads
 *
 * This keeps navigation consistent:
 *   /carrier            -> /(carrier)/loads
 *   /carrier/loads      -> list
 *   /carrier/loads/:id  -> details
 */
export default function CarrierIndex() {
  const router = useRouter();

  useEffect(() => {
    let cancelled = false;

    const run = async () => {
      try {
        const { data, error } = await supabase.auth.getUser();
        if (cancelled) return;

        if (error || !data?.user) {
          router.replace("/login");
          return;
        }

        router.replace("/(carrier)/loads");
      } catch {
        if (!cancelled) router.replace("/login");
      }
    };

    run();

    return () => {
      cancelled = true;
    };
  }, [router]);

  return (
    <SafeAreaView style={styles.container}>
      <View style={styles.center}>
        <ActivityIndicator />
        <Text style={styles.text}>Opening your loads…</Text>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#fff" },
  center: { flex: 1, alignItems: "center", justifyContent: "center", gap: 10 },
  text: { color: "#6B7280", fontWeight: "600" },
});
