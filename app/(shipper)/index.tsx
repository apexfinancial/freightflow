import { useRouter } from 'expo-router';
import React, { useEffect, useState } from 'react';
import { ActivityIndicator, Alert, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { supabase } from '../../lib/supabase';

export default function ShipperGate() {
  const router = useRouter();
  const [loading, setLoading] = useState(true);
  const [shipperId, setShipperId] = useState<string | null>(null);

  const load = async () => {
    try {
      setLoading(true);

      const { data: sessionData, error: sessErr } = await supabase.auth.getSession();
      if (sessErr) throw sessErr;

      const user = sessionData.session?.user;
      if (!user) {
        router.replace('/auth/shipper-login' as any);
        return;
      }

      const { data, error } = await supabase
        .from('shipper_users')
        .select('shipper_id')
        .eq('user_id', user.id)
        .order('created_at', { ascending: false })
        .limit(1);

      if (error) throw error;

      const sid = data?.[0]?.shipper_id ?? null;
      setShipperId(sid);

      if (sid) {
        router.replace({ pathname: '/(shipper)/home' as any, params: { shipper_id: sid } });
      }
    } catch (e: any) {
      Alert.alert('Error', e?.message ?? 'Unable to load shipper profile.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (loading) {
    return (
      <View style={styles.center}>
        <ActivityIndicator />
        <Text style={styles.sub}>Loading shipper portal…</Text>
      </View>
    );
  }

  if (!shipperId) {
    return (
      <View style={styles.center}>
        <Text style={styles.title}>Not linked to a shipper</Text>
        <Text style={styles.sub}>
          Your account is not attached to a shipper profile yet. Ask your broker for an invite code and claim it.
        </Text>

        <TouchableOpacity
          style={styles.btn}
          onPress={() => router.push('/auth/shipper-signup' as any)}
        >
          <Text style={styles.btnText}>Enter Invite Code</Text>
        </TouchableOpacity>
      </View>
    );
  }

  return null;
}

const styles = StyleSheet.create({
  center: { flex: 1, backgroundColor: '#f5f5f7', justifyContent: 'center', alignItems: 'center', padding: 16 },
  title: { fontSize: 18, fontWeight: '800', color: '#111827', textAlign: 'center' },
  sub: { marginTop: 8, fontSize: 13, color: '#6b7280', textAlign: 'center' },
  btn: { marginTop: 16, backgroundColor: '#111827', paddingVertical: 12, paddingHorizontal: 14, borderRadius: 12 },
  btnText: { color: '#fff', fontWeight: '900' },
});
