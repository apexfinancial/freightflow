import { useEffect, useRef } from 'react';

// Prevents setState after unmount (Phase 1 Step 4)
export function useIsMountedRef() {
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);
  return mountedRef;
}
