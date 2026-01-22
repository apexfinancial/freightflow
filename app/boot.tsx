// app/boot.tsx
import type { Session } from '@supabase/supabase-js';
import { router, useLocalSearchParams } from 'expo-router';
import React, { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Text, View } from 'react-native';
import { log } from '../lib/logger';
import { routeToClaimCode, routeToHomeByRole, routeToLogin } from '../lib/navigation';
import { supabase } from '../lib/supabase';

type ProfileRow = {
  id: string;
  role?: 'broker' | 'shipper' | 'carrier' | string | null;
  carrier_id?: string | null;
  shipper_id?: string | null;
};

export default function Boot() {
  const params = useLocalSearchParams();
  const [loading, setLoading] = useState(true);
  const settledRef = useRef(false);

  useEffect(() => {
    let mounted = true;

    const settle = (fn: () => void) => {
      if (!mounted || settledRef.current) return;
      settledRef.current = true;
      fn();
      if (mounted) setLoading(false);
    };

    const run = async () => {
      log.info('Boot', 'hydrate start');
      try {
        const { data: sessionData } = await supabase.auth.getSession();
        const session: Session | null = sessionData.session ?? null;

        // Not logged in
        if (!session?.user?.id) {
          log.warn('Boot', 'routing to /login');
        settle(() => routeToLogin(router));
          return;
        }

        const userId = session.user.id;

        // Prefer profiles.role
        const { data: profile } = await supabase
          .from('profiles')
          .select('id, role, carrier_id, shipper_id')
          .eq('id', userId)
          .maybeSingle<ProfileRow>();

        const role = (profile?.role ?? '').toLowerCase();

        // If carrier/shipper but not linked yet -> claim code
        const hasCarrierLink = !!profile?.carrier_id;
        const hasShipperLink = !!profile?.shipper_id;

        if (role === 'carrier' && !hasCarrierLink) {
          settle(() =>
            routeToClaimCode(router, 'carrier')
          );
          return;
        }
        if (role === 'shipper' && !hasShipperLink) {
          settle(() =>
            routeToClaimCode(router, 'shipper')
          );
          return;
        }

        // Normal role routing
        if (role === 'broker') {
          settle(() => routeToHomeByRole(router, 'broker'));
          return;
        }
        if (role === 'carrier') {
          settle(() => routeToHomeByRole(router, 'carrier'));
          return;
        }
        if (role === 'shipper') {
          settle(() => routeToHomeByRole(router, 'shipper'));
          return;
        }

        // Fallback detection if profiles.role missing
        const [{ data: shipper }, { data: carrier }] = await Promise.all([
          supabase.from('shippers').select('id,user_id').eq('user_id', userId).maybeSingle(),
          supabase.from('carriers').select('id,user_id').eq('user_id', userId).maybeSingle(),
        ]);

        if (carrier?.id) {
          settle(() => routeToHomeByRole(router, 'carrier'));
          return;
        }
        if (shipper?.id) {
          settle(() => routeToHomeByRole(router, 'shipper'));
          return;
        }

        // Default to broker
        settle(() => routeToHomeByRole(router, 'broker'));
      } catch (e: any) {
        log.error('Boot', '[Boot] hydrate error:', e);
        log.warn('Boot', 'routing to /login');
        settle(() => routeToLogin(router));
      } finally {
        // Never get stuck on the boot screen
        if (mounted && !settledRef.current) {
          setLoading(false);
        }
      }
    };

    run();

    return () => {
      mounted = false;
    };
  }, []);

  if (loading) {
    // Optional debug display if you want to see params.stage/detail
    const stage = String(params.stage ?? '');
    const detail = String(params.detail ?? '');

    return (
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24 }}>
        <ActivityIndicator />
        {(stage || detail) ? (
          <View style={{ marginTop: 14 }}>
            <Text>stage: {stage}</Text>
            <Text>detail: {detail}</Text>
          </View>
        ) : null}
      </View>
    );
  }

  return null;
}
