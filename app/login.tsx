// app/login.tsx
import { Link, router } from 'expo-router';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
} from 'react-native';

// ✅ Adjust this import to match your project structure
import { supabase } from '../lib/supabase';

/**
 * IMPORTANT:
 * ❌ Do NOT call `await supabase.auth.signOut()` at the module level.
 * That will crash native (Expo Go / iOS) with a non-std C++ exception.
 *
 * ✅ If you want to force logout for testing, do it safely in a useEffect
 * or behind a button press.
 */
export default function LoginScreen() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);

  // 🔧 DEV ONLY: set to true if you want to force logout when login screen mounts
  const FORCE_LOGOUT_ON_MOUNT = false;
  const ranLogoutRef = useRef(false);

  useEffect(() => {
    if (!FORCE_LOGOUT_ON_MOUNT) return;
    if (ranLogoutRef.current) return;
    ranLogoutRef.current = true;

    (async () => {
      try {
        await supabase.auth.signOut();
      } catch (e) {
        // Ignore errors here — dev only
        console.log('Dev signOut error (ignored):', e);
      }
    })();
  }, []);

  const canSubmit = useMemo(() => {
    return email.trim().length > 3 && password.length >= 6 && !loading;
  }, [email, password, loading]);

  async function onSignIn() {
    if (!canSubmit) return;

    setLoading(true);
    try {
      const { data, error } = await supabase.auth.signInWithPassword({
        email: email.trim(),
        password,
      });

      if (error) {
        Alert.alert('Sign in failed', error.message);
        return;
      }

      if (data.session) {
        // index.tsx will handle role-based routing
        router.replace('/boot');
      }
    } catch (e: any) {
      Alert.alert('Sign in failed', e?.message ?? 'Unknown error');
    } finally {
      setLoading(false);
    }
  }

  // 🧪 Optional dev-only manual sign out button
  async function onDevSignOut() {
    try {
      await supabase.auth.signOut();
      router.replace('/login');
    } catch (e: any) {
      Alert.alert('Sign out failed', e?.message ?? 'Unknown error');
    }
  }

  return (
    <KeyboardAvoidingView
      style={{ flex: 1, backgroundColor: '#0B1220' }}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <ScrollView contentContainerStyle={{ padding: 20, paddingTop: 56 }}>
        <Text style={{ color: 'white', fontSize: 28, fontWeight: '800' }}>
          FreightFlow
        </Text>
        <Text style={{ color: 'rgba(255,255,255,0.7)', marginTop: 6 }}>
          Sign in to manage loads, carriers, shippers, documents, and tracking.
        </Text>

        <View style={{ marginTop: 24, gap: 12 }}>
          <View>
            <Text style={{ color: 'rgba(255,255,255,0.85)', marginBottom: 8 }}>
              Email
            </Text>
            <TextInput
              value={email}
              onChangeText={setEmail}
              autoCapitalize="none"
              keyboardType="email-address"
              placeholder="you@company.com"
              placeholderTextColor="rgba(255,255,255,0.35)"
              style={{
                backgroundColor: 'rgba(255,255,255,0.07)',
                borderWidth: 1,
                borderColor: 'rgba(255,255,255,0.12)',
                borderRadius: 14,
                paddingHorizontal: 14,
                paddingVertical: 12,
                color: 'white',
                fontSize: 16,
              }}
            />
          </View>

          <View>
            <Text style={{ color: 'rgba(255,255,255,0.85)', marginBottom: 8 }}>
              Password
            </Text>
            <TextInput
              value={password}
              onChangeText={setPassword}
              secureTextEntry
              placeholder="••••••••"
              placeholderTextColor="rgba(255,255,255,0.35)"
              style={{
                backgroundColor: 'rgba(255,255,255,0.07)',
                borderWidth: 1,
                borderColor: 'rgba(255,255,255,0.12)',
                borderRadius: 14,
                paddingHorizontal: 14,
                paddingVertical: 12,
                color: 'white',
                fontSize: 16,
              }}
            />
          </View>

          <Pressable
            onPress={onSignIn}
            disabled={!canSubmit}
            style={{
              marginTop: 6,
              backgroundColor: canSubmit ? 'white' : 'rgba(255,255,255,0.22)',
              borderRadius: 14,
              paddingVertical: 14,
              alignItems: 'center',
            }}
          >
            <Text style={{ color: '#0B1220', fontSize: 16, fontWeight: '800' }}>
              {loading ? 'Signing in…' : 'Sign in'}
            </Text>
          </Pressable>

          <View
            style={{
              flexDirection: 'row',
              justifyContent: 'center',
              marginTop: 8,
            }}
          >
            <Text style={{ color: 'rgba(255,255,255,0.7)' }}>
              New here?{' '}
            </Text>
            <Link href="/sign-up" asChild>
              <Pressable>
                <Text style={{ color: 'white', fontWeight: '800' }}>
                  Create account
                </Text>
              </Pressable>
            </Link>
          </View>

          {/* 🧪 DEV ONLY — remove anytime */}
          <Pressable
            onPress={onDevSignOut}
            style={{ alignItems: 'center', paddingVertical: 10 }}
          >
            <Text style={{ color: 'rgba(255,255,255,0.55)', fontWeight: '800' }}>
              Dev: Sign out
            </Text>
          </Pressable>
        </View>

        <Text
          style={{
            color: 'rgba(255,255,255,0.5)',
            marginTop: 28,
            fontSize: 12,
            textAlign: 'center',
          }}
        >
          By continuing, you agree to your organization&apos;s policies and
          FreightFlow terms.
        </Text>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
