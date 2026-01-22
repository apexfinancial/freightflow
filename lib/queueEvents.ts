// lib/queueEvents.ts
// Tiny in-app pub/sub to refresh the Queue tab badge immediately after mutations.
// Expo-friendly, no dependencies.

type Listener = () => void;

const listeners = new Set<Listener>();

export function emitQueueChanged(): void {
  for (const cb of Array.from(listeners)) {
    try {
      cb();
    } catch {
      // ignore listener errors
    }
  }
}

export function onQueueChanged(cb: Listener): () => void {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}
