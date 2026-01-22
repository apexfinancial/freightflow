import * as Location from 'expo-location';
import * as TaskManager from 'expo-task-manager';
import { supabase } from './supabase';

export const LOCATION_TASK = 'freightflow-location-task';

// Minimal type for task payload (avoids LocationTaskData typing issues)
type LocationTaskPayload = {
  locations: Location.LocationObject[];
};

TaskManager.defineTask(LOCATION_TASK, async ({ data, error }) => {
  try {
    if (error) {
      console.error('LOCATION_TASK error:', error);
      return;
    }

    const payload = data as LocationTaskPayload | undefined;
    const loc = payload?.locations?.[0];
    if (!loc) return;

    const { data: sess } = await supabase.auth.getSession();
    const uid = sess.session?.user?.id;
    if (!uid) return;

    // Pull current tracking state (active load + carrier)
    const { data: state, error: stateErr } = await supabase
      .from('carrier_tracking_state')
      .select('load_id, carrier_id, is_tracking')
      .eq('user_id', uid)
      .maybeSingle();

    if (stateErr) {
      console.error('tracking_state read error:', stateErr);
      return;
    }
    if (!state?.is_tracking || !state.load_id || !state.carrier_id) return;

    const insertPayload = {
      load_id: state.load_id,
      carrier_id: state.carrier_id,
      user_id: uid,
      lat: loc.coords.latitude,
      lng: loc.coords.longitude,
      speed_mps: loc.coords.speed ?? null,
      heading_deg: loc.coords.heading ?? null,
      accuracy_m: loc.coords.accuracy ?? null,
      recorded_at: new Date().toISOString(),
    };

    const { error: insErr } = await supabase.from('load_locations').insert(insertPayload);
    if (insErr) console.error('load_locations insert error:', insErr);
  } catch (e) {
    console.error('LOCATION_TASK exception:', e);
  }
});

export async function startLiveTracking() {
  const fg = await Location.requestForegroundPermissionsAsync();
  if (fg.status !== 'granted') throw new Error('Foreground location permission not granted');

  const bg = await Location.requestBackgroundPermissionsAsync();
  if (bg.status !== 'granted') throw new Error('Background location permission not granted');

  const started = await Location.hasStartedLocationUpdatesAsync(LOCATION_TASK);
  if (started) return;

  await Location.startLocationUpdatesAsync(LOCATION_TASK, {
    accuracy: Location.Accuracy.Balanced,
    timeInterval: 30000,
    distanceInterval: 200,
    pausesUpdatesAutomatically: false,
    foregroundService: {
      notificationTitle: 'FreightFlow Live Tracking',
      notificationBody: 'Sharing location while hauling your active load.',
    },
  });
}

export async function stopLiveTracking() {
  const started = await Location.hasStartedLocationUpdatesAsync(LOCATION_TASK);
  if (!started) return;
  await Location.stopLocationUpdatesAsync(LOCATION_TASK);
}
