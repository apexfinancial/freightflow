export const withTimeout = async <T,>(p: Promise<T>, ms = 12000, label = 'request'): Promise<T> => {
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

export const errorMessage = (err: any, fallback = 'Something went wrong') => {
  if (!err) return fallback;
  if (typeof err === 'string') return err;
  if (err?.message) return err.message;
  if (err?.error?.message) return err.error.message;
  try { return JSON.stringify(err); } catch { return fallback; }
};
