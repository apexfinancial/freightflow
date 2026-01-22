// app/sign-up.tsx
import { router } from 'expo-router';
import React, { useMemo, useState } from 'react';
import { Alert, KeyboardAvoidingView, Platform, Pressable, ScrollView, Text, TextInput, View } from 'react-native';

// ✅ Adjust this import to match your project
import { supabase } from '../lib/supabase';

type Role = 'broker' | 'carrier' | 'shipper';

function RolePill({ label, active, onPress }: { label: string; active: boolean; onPress: () => void }) {
  return (
    <Pressable
      onPress={onPress}
      style={{
        flex: 1,
        paddingVertical: 10,
        borderRadius: 999,
        backgroundColor: active ? 'white' : 'rgba(255,255,255,0.07)',
        borderWidth: 1,
        borderColor: active ? 'rgba(255,255,255,0.85)' : 'rgba(255,255,255,0.12)',
        alignItems: 'center',
      }}
    >
      <Text style={{ color: active ? '#0B1220' : 'rgba(255,255,255,0.85)', fontWeight: '800' }}>{label}</Text>
    </Pressable>
  );
}

export default function SignUpScreen() {
  const [role, setRole] = useState<Role>('broker');

  const [fullName, setFullName] = useState('');
  const [company, setCompany] = useState(''); // UI-only for now (broker can set later)
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');

  const [loading, setLoading] = useState(false);

  const canSubmit = useMemo(() => {
    return fullName.trim().length >= 2 && email.trim().length > 3 && password.length >= 6 && !loading;
  }, [fullName, email, password, loading]);

  async function ensureProfile(userId: string) {
    /**
     * IMPORTANT:
     * Your public.profiles table does NOT have a company_name column.
     * Attempting to upsert company_name causes:
     * "could not find the 'company_name' column of 'profiles' in the schema cache"
     *
     * So we only upsert columns that exist: id, full_name, role, updated_at.
     * This keeps your DB trigger optional (harmless upsert even if trigger already created the row).
     */
    const { error } = await supabase
      .from('profiles')
      .upsert(
        {
          id: userId,
          full_name: fullName.trim(),
          role,
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'id' }
      );

    if (error) throw error;
  }

  async function onCreateAccount() {
    if (!canSubmit) return;

    setLoading(true);
    try {
      const { data, error } = await supabase.auth.signUp({
        email: email.trim(),
        password,
        options: {
          // Keep metadata minimal & aligned with your DB trigger/profile schema.
          // Do NOT include company_name since profiles doesn't have it.
          data: { role, full_name: fullName.trim() },
        },
      });

      if (error) {
        Alert.alert('Create account failed', error.message);
        return;
      }

      const userId = data.user?.id;
      if (!userId) {
        Alert.alert('Create account', 'No user returned from Supabase.');
        return;
      }

      // Ensure a profile exists (prevents "unexpected_failure" when triggers are flaky / removed)
      await ensureProfile(userId);

      if (role === 'broker') {
        // Brokers go straight into the app
        router.replace('/boot');
        return;
      }

      // Carrier/Shipper must claim a code to link to a broker org/account
      router.replace({
        pathname: '/auth/claim-code',
        params: { role },
      });
    } catch (e: any) {
      Alert.alert('Create account failed', e?.message ?? 'Unknown error');
    } finally {
      setLoading(false);
    }
  }

  return (
    <KeyboardAvoidingView
      style={{ flex: 1, backgroundColor: '#0B1220' }}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <ScrollView contentContainerStyle={{ padding: 20, paddingTop: 48 }}>
        <Text style={{ color: 'white', fontSize: 26, fontWeight: '800' }}>Create account</Text>
        <Text style={{ color: 'rgba(255,255,255,0.7)', marginTop: 6 }}>
          Pick your role first. Brokers enter immediately. Carriers and shippers will link with a claim code after signup.
        </Text>

        <View style={{ flexDirection: 'row', gap: 10, marginTop: 16 }}>
          <RolePill label="Broker" active={role === 'broker'} onPress={() => setRole('broker')} />
          <RolePill label="Carrier" active={role === 'carrier'} onPress={() => setRole('carrier')} />
          <RolePill label="Shipper" active={role === 'shipper'} onPress={() => setRole('shipper')} />
        </View>

        <View style={{ marginTop: 20, gap: 12 }}>
          <View>
            <Text style={{ color: 'rgba(255,255,255,0.85)', marginBottom: 8 }}>Full name</Text>
            <TextInput
              value={fullName}
              onChangeText={setFullName}
              placeholder="Justin Farmer"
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
              Company {role === 'broker' ? '(optional)' : '(optional — broker will set this later)'}
            </Text>
            <TextInput
              value={company}
              onChangeText={setCompany}
              placeholder="Magnolia Shores Logistics"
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
            <Text style={{ color: 'rgba(255,255,255,0.85)', marginBottom: 8 }}>Email</Text>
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
            <Text style={{ color: 'rgba(255,255,255,0.85)', marginBottom: 8 }}>Password</Text>
            <TextInput
              value={password}
              onChangeText={setPassword}
              secureTextEntry
              placeholder="At least 6 characters"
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
            onPress={onCreateAccount}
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
              {loading ? 'Creating…' : `Create ${role} account`}
            </Text>
          </Pressable>

          <Pressable onPress={() => router.back()} style={{ alignItems: 'center', paddingVertical: 10 }}>
            <Text style={{ color: 'rgba(255,255,255,0.85)', fontWeight: '800' }}>Back to sign in</Text>
          </Pressable>
        </View>

        <View
          style={{
            marginTop: 18,
            padding: 14,
            borderRadius: 14,
            backgroundColor: 'rgba(255,255,255,0.06)',
            borderWidth: 1,
            borderColor: 'rgba(255,255,255,0.10)',
          }}
        >
          <Text style={{ color: 'white', fontWeight: '800' }}>What happens next?</Text>
          {role === 'broker' ? (
            <Text style={{ color: 'rgba(255,255,255,0.72)', marginTop: 6 }}>
              You’ll go straight into FreightFlow. You can create claim codes to invite carriers and shippers.
            </Text>
          ) : (
            <Text style={{ color: 'rgba(255,255,255,0.72)', marginTop: 6 }}>
              After signup, you’ll enter a claim code provided by your broker to link your account.
            </Text>
          )}
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
