// app/(tabs)/_layout.tsx
import { onQueueChanged } from '@/lib/queueEvents';
import { supabase } from '@/lib/supabase';
import { Ionicons } from '@expo/vector-icons';
import { Tabs, usePathname, useRouter } from 'expo-router';
import React, { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, View } from 'react-native';

type Role =
  | 'admin'
  | 'broker'
  | 'dispatcher'
  | 'carrier'
  | 'shipper'
  | 'carrier_user'
  | 'shipper_user'
  | string;

const normRole = (r: any): Role => String(r ?? '').trim().toLowerCase();

export default function TabsLayout() {
  const router = useRouter();
  const pathname = usePathname();

  const [role, setRole] = useState<Role | null>(null);
  const [loading, setLoading] = useState(true);

  // Phase 11 Step 4E — Queue badge count (open actions)
  const [queueCount, setQueueCount] = useState<number>(0);

  const isBroker = role === 'broker' || role === 'admin' || role === 'dispatcher';

  // ✅ Accept BOTH role styles so you don't get stuck after claim changes role naming
  const isCarrier = role === 'carrier' || role === 'carrier_user';
  const isShipper = role === 'shipper' || role === 'shipper_user';

  const canSeeLoads = useMemo(() => isBroker || isCarrier || isShipper, [isBroker, isCarrier, isShipper]);

  useEffect(() => {
    let cancelled = false;
    let timer: number | null = null;
    let unsub: (() => void) | null = null;

    const run = async () => {
      try {
        if (!canSeeLoads) {
          if (!cancelled) setQueueCount(0);
          return;
        }

        const { data: sessionData } = await supabase.auth.getSession();
        if (!sessionData.session) {
          if (!cancelled) setQueueCount(0);
          return;
        }

        // RLS-scoped: counts only actions visible in this org
        const { count, error } = await supabase
          .from('action_queue')
          .select('id', { count: 'exact', head: true })
          .is('resolved_at', null);

        if (error) throw error;
        if (!cancelled) setQueueCount(typeof count === 'number' ? count : 0);
      } catch (e) {
        // Don't break navigation for badge failures
        console.warn('[QueueBadge] count failed', e);
        if (!cancelled) setQueueCount(0);
      }
    };

    run();
    // Immediate refresh when queue mutates (AI gen / resolve)
    unsub = onQueueChanged(run);
    // Poll lightly while user navigates (keeps badge fresh after resolve / AI gen)
    timer = setInterval(run, 20000) as unknown as number;

    return () => {
      cancelled = true;
      if (timer) clearInterval(timer);
      if (unsub) unsub();
    };
  }, [canSeeLoads]);
  const canSeeCarriers = useMemo(() => isBroker, [isBroker]);
  const canSeeShippers = useMemo(() => isBroker, [isBroker]);
  const canSeeDocuments = useMemo(() => isBroker || isCarrier, [isBroker, isCarrier]);
  const canSeeAlerts = useMemo(() => isBroker, [isBroker]);

  const homeRoute = useMemo(() => '/loads', []);

  const routeToClaim = () => {
    // Must match your other screens that push "/auth/carrier-claim"
    router.replace('/auth/carrier-claim');
  };

  useEffect(() => {
    let cancelled = false;

    // ✅ Failsafe: never allow infinite loading due to a hung promise
    const timer = setTimeout(() => {
      if (cancelled) return;
      console.warn('[TabsLayout] hydrate timeout; releasing loading state');
      setLoading(false);
      // Don’t hard-navigate here (could cause loops); just let Tabs render.
    }, 10000);

    const hydrate = async () => {
      try {
        setLoading(true);

        const { data: sessionData, error: sessionError } = await supabase.auth.getSession();
        if (sessionError) throw sessionError;

        const user = sessionData.session?.user ?? null;

        if (!user) {
          if (!cancelled) {
            setRole(null);
            setLoading(false);
            router.replace('/login');
          }
          return;
        }

        const { data: prof, error: profErr } = await supabase
          .from('profiles')
          .select('role')
          .eq('id', user.id)
          .maybeSingle();

        if (profErr) throw profErr;

        const r = normRole(prof?.role);

        if (cancelled) return;

        if (!r) {
          setRole(null);
          setLoading(false);
          routeToClaim();
          return;
        }

        setRole(r);
        setLoading(false);
      } catch (e) {
        console.error('TabsLayout hydrate error:', e);
        if (!cancelled) {
          setRole(null);
          setLoading(false);
          router.replace('/login');
        }
      }
    };

    hydrate();

    const { data: sub } = supabase.auth.onAuthStateChange(async (_event, session) => {
      if (cancelled) return;

      const user = session?.user ?? null;
      if (!user) {
        setRole(null);
        setLoading(false);
        return;
      }

      try {
        setLoading(true);

        const { data: prof, error: profErr } = await supabase
          .from('profiles')
          .select('role')
          .eq('id', user.id)
          .maybeSingle();

        if (profErr) throw profErr;

        const r = normRole(prof?.role);
        if (!r) {
          setRole(null);
          setLoading(false);
          routeToClaim();
          return;
        }

        setRole(r);
      } catch (e) {
        console.error('Role refresh error:', e);
        setRole(null);
        routeToClaim();
      } finally {
        setLoading(false);
      }
    });

    return () => {
      cancelled = true;
      clearTimeout(timer);
      sub?.subscription?.unsubscribe?.();
    };
  }, [router]);

  const startsWithAny = (p: string | null | undefined, prefixes: string[]) => {
    const s = (p || '').toLowerCase();
    return prefixes.some((pref) => s.startsWith(pref));
  };

  useEffect(() => {
    if (loading) return;
    if (!role) return;

    if (startsWithAny(pathname, ['/alerts', '/(tabs)/alerts']) && !canSeeAlerts) router.replace(homeRoute);
    if (startsWithAny(pathname, ['/carriers', '/(tabs)/carriers']) && !canSeeCarriers) router.replace(homeRoute);
    if (startsWithAny(pathname, ['/shippers', '/(tabs)/shippers']) && !canSeeShippers) router.replace(homeRoute);
    if (startsWithAny(pathname, ['/documents', '/(tabs)/documents']) && !canSeeDocuments) router.replace(homeRoute);
    if (startsWithAny(pathname, ['/loads', '/(tabs)/loads']) && !canSeeLoads) router.replace(homeRoute);
  }, [pathname, role, loading, canSeeAlerts, canSeeCarriers, canSeeShippers, canSeeDocuments, canSeeLoads, homeRoute, router]);

  // ✅ Avoid "blank screen" during loading — show a tiny spinner instead
  if (loading) {
    return (
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
        <ActivityIndicator />
      </View>
    );
  }

  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarShowLabel: true,
      }}
    >
      <Tabs.Screen
        name="loads"
        options={{
          title: 'Loads',
          href: canSeeLoads ? undefined : null,
          tabBarIcon: ({ color, size }) => <Ionicons name="cube-outline" size={size} color={color} />,
        }}
      />

      <Tabs.Screen
        name="insights"
        options={{
         title: "Insights",
         href: isBroker ? undefined : null,
         tabBarIcon: ({ color, size }) => (
       <Ionicons name="stats-chart-outline" size={size} color={color} />
        ),
        }}
     />

      <Tabs.Screen
        name="contacts"
        options={{
          title: "Contacts",
          tabBarIcon: ({ color, size }) => (
            <Ionicons name="people-outline" size={size} color={color} />
          ),
          href: isBroker ? "/contacts" : null,
        }}
      />

      <Tabs.Screen
        
        name="documents"
        options={{
          title: 'Docs',
          href: canSeeDocuments ? undefined : null,
          tabBarIcon: ({ color, size }) => <Ionicons name="document-text-outline" size={size} color={color} />,
        }}
      />

      <Tabs.Screen
        name="carriers"
        options={{
          title: 'Carriers',
          href: canSeeCarriers ? undefined : null,
          tabBarIcon: ({ color, size }) => <Ionicons name="car-outline" size={size} color={color} />,
        }}
      />

      <Tabs.Screen
        name="shippers"
        options={{
          title: 'Shippers',
          href: canSeeShippers ? undefined : null,
          tabBarIcon: ({ color, size }) => <Ionicons name="business-outline" size={size} color={color} />,
        }}
      />

      
      <Tabs.Screen
        name="queue/index"
        options={{
          title: 'Queue',
          href: canSeeLoads ? undefined : null,
          tabBarBadge: queueCount > 0 ? queueCount : undefined,
          tabBarBadgeStyle: { minWidth: 18 },
          tabBarIcon: ({ color, size }) => <Ionicons name="list-outline" size={size} color={color} />,
        }}
      />

<Tabs.Screen
        name="alerts/index"
        options={{
          title: 'Alerts',
          href: canSeeAlerts ? undefined : null,
          tabBarIcon: ({ color, size }) => <Ionicons name="alert-circle-outline" size={size} color={color} />,
        }}
      />
    </Tabs>
  );
}
