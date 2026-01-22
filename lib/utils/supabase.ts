import { withTimeout } from './async';
export async function runQuery<T>(queryPromise: Promise<any>, ms = 12000, label = 'query'): Promise<{data: T|null; error:any}> {
  const res = (await withTimeout(queryPromise as any, ms, label)) as any;
  const data = (res && 'data' in res) ? (res.data as T | null) : null;
  const error = (res && 'error' in res) ? res.error : null;
  return { data, error };
}
