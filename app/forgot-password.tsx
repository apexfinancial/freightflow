// app/forgot-password.tsx
import { useRouter } from 'expo-router';
import React, { useState } from 'react';
import { Alert, StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { supabase } from '../lib/supabase';

export default function ForgotPasswordScreen() {
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [loading, setLoading] = useState(false);

  const onSend = async () => {
    if (loading) return;
    const e = email.trim().toLowerCase();
    if (!e) {
      Alert.alert('Missing info', 'Enter your email.');
      return;
    }

    setLoading(true);
    try {
      const { error } = await supabase.auth.resetPasswordForEmail(e);
      if (error) throw error;
      Alert.alert('Email sent', 'Check your email for a password reset link.');
      router.replace('/login');
    } catch (err: any) {
      Alert.alert('Error', err?.message ?? 'Unable to send reset email.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <View style={styles.container}>
      <Text style={styles.title}>Reset password</Text>
      <Text style={styles.subtitle}>We’ll email you a reset link.</Text>

      <Text style={styles.label}>Email</Text>
      <TextInput
        style={styles.input}
        value={email}
        onChangeText={setEmail}
        placeholder="you@email.com"
        autoCapitalize="none"
        autoCorrect={false}
        keyboardType="email-address"
      />

      <TouchableOpacity style={[styles.button, loading && { opacity: 0.6 }]} onPress={onSend} disabled={loading}>
        <Text style={styles.buttonText}>{loading ? 'Sending…' : 'Send reset link'}</Text>
      </TouchableOpacity>

      <TouchableOpacity style={{ marginTop: 14 }} onPress={() => router.replace('/login')}>
        <Text style={styles.link}>Back to sign in</Text>
      </TouchableOpacity>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, padding: 20, justifyContent: 'center', backgroundColor: '#fff' },
  title: { fontSize: 26, fontWeight: '900', color: '#111827', textAlign: 'center' },
  subtitle: { marginTop: 6, fontSize: 14, color: '#6b7280', textAlign: 'center', marginBottom: 18 },
  label: { marginTop: 12, fontSize: 12, fontWeight: '800', color: '#111827' },
  input: {
    marginTop: 6,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#e5e5ea',
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 16,
    backgroundColor: '#fff',
  },
  button: {
    marginTop: 18,
    backgroundColor: '#111827',
    paddingVertical: 12,
    borderRadius: 12,
    alignItems: 'center',
  },
  buttonText: { color: '#fff', fontSize: 16, fontWeight: '900' },
  link: { color: '#007aff', fontSize: 14, fontWeight: '800', textAlign: 'center' },
});
