// lib/notifications.ts
import * as Notifications from 'expo-notifications';
import { supabase } from './supabase';

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowAlert: true,
    shouldPlaySound: true,
    shouldSetBadge: false,

    // ✅ required by newer expo-notifications types
    shouldShowBanner: true,
    shouldShowList: true,
  }),
});

let lastNotifiedAtByLoad: Record<string, string> = {};

export async function maybeNotifyNewAlerts(loadId: string) {
  try {
    if (!loadId) return;

    const since = lastNotifiedAtByLoad[loadId] ?? null;

    let query = supabase
      .from('load_alerts')
      .select('id, load_id, title, message, created_at, is_active')
      .eq('load_id', loadId)
      .eq('is_active', true)
      .order('created_at', { ascending: false })
      .limit(1);

    if (since) query = query.gt('created_at', since);

    const { data, error } = await query;
    if (error || !data || data.length === 0) return;

    lastNotifiedAtByLoad[loadId] = data[0].created_at;

    await Notifications.scheduleNotificationAsync({
      content: {
        title: data[0].title || 'Load Alert',
        body: data[0].message || 'New alert triggered.',
      },
      trigger: null, // immediate local notification
    });
  } catch {
    // fail silently
  }
}
