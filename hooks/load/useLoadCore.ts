import { Alert } from 'react-native';
import { log } from '../../lib/logger';
import type { LoadRow } from '../../lib/types/db';

type SupabaseLike = any;

const withTimeout = async <T,>(p: Promise<T>, ms = 12000, label = 'request'): Promise<T> => {
  let t: any;
  const timeout = new Promise<T>((_, reject) => {
    t = setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms);
  });
  try {
    return await Promise.race([p, timeout]);
  } finally {
    clearTimeout(t);
  }
};

export function createLoadCore(opts: {
  supabase: SupabaseLike;
  rawId: string;
  isUuid: (v: string) => boolean;

  setLoad?: (v: LoadRow) => void;
  setLoading?: (v: boolean) => void;
}) {
  const { supabase, rawId, isUuid, setLoad, setLoading } = opts;

  const fetchLoad = async (loadId?: string) => {
    log.debug('LoadCore', 'fetchLoad start', { loadId: loadId ?? rawId });
    const id = (loadId ?? rawId ?? '').trim();
    if (!id || !isUuid(id)) return;

    setLoading?.(true);
    try {
      const q = supabase
        .from('loads')
        .select(`
          *,
          carriers(*),
          shippers(*)
        `)
        .eq('id', id)
        .single();

      const res = (await withTimeout(q as any, 12000, 'loads')) as any;
      const { data, error } = res as { data: LoadRow | null; error: any };

      if (error) {
        log.error('LoadCore', 'fetchLoad error', error);
        Alert.alert('Error', error.message || 'Unable to fetch load.');
        return;
      }

      if (data) setLoad?.(data);
    } catch (e: any) {
      log.error('LoadCore', 'fetchLoad exception', e);
      Alert.alert('Error', e?.message || 'Unable to fetch load.');
    } finally {
      setLoading?.(false);
    }
  };

  return { fetchLoad };
}
