// hooks/useSlaEngine.ts
import { useCallback, useState } from "react";
import { runSlaEngine } from "../lib/slaEngine";

export function useSlaEngine() {
  const [loading, setLoading] = useState(false);
  const [lastResult, setLastResult] = useState<any>(null);
  const [error, setError] = useState<string | null>(null);

  const run = useCallback(async (payload: Record<string, any> = {}) => {
    setLoading(true);
    setError(null);
    try {
      const res = await runSlaEngine(payload);
      setLastResult(res);
      return res;
    } catch (e: any) {
      const msg = e?.message ?? "SLA engine failed";
      setError(msg);
      throw e;
    } finally {
      setLoading(false);
    }
  }, []);

  return { run, loading, lastResult, error };
}
