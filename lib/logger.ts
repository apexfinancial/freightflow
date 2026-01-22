// FreightFlow logger (Phase 1 Step 5B)
// Goals:
// 1) Consistent prefixes + levels
// 2) Disable noisy logs in production
// 3) Keep a small in-memory ring buffer for quick diagnostics
//
// Usage:
//   import { log } from '../lib/logger';
//   log.info('Loads', 'fetchLoads start', { userId });
//   log.error('Docs', 'upload failed', err);
//
// Tags should be short feature names: Boot, Loads, LoadDetails, Docs, Offers, Timeline, Carriers, Shippers, Auth

type Level = 'debug' | 'info' | 'warn' | 'error';

type LogEntry = {
  ts: number;
  level: Level;
  tag: string;
  msg: string;
  data?: any;
};

const MAX_ENTRIES = 250;
const buffer: LogEntry[] = [];

function push(entry: LogEntry) {
  buffer.push(entry);
  if (buffer.length > MAX_ENTRIES) buffer.splice(0, buffer.length - MAX_ENTRIES);
}

function nowISO(ts: number) {
  try {
    return new Date(ts).toISOString();
  } catch {
    return String(ts);
  }
}

// Change this if you want ALWAYS-ON debug logging for TestFlight / internal builds.
// In RN, __DEV__ is true for dev builds; false for production bundles.
const ENABLE_DEBUG = typeof __DEV__ !== 'undefined' ? __DEV__ : true;

function safeSerialize(x: any) {
  if (x == null) return x;
  if (x instanceof Error) return { name: x.name, message: x.message, stack: x.stack };
  // Supabase errors sometimes have nested objects
  if (typeof x === 'object') {
    try {
      return JSON.parse(JSON.stringify(x));
    } catch {
      return String(x);
    }
  }
  return x;
}

function emit(level: Level, tag: string, msg: string, data?: any) {
  const ts = Date.now();
  const entry: LogEntry = { ts, level, tag, msg, data: data === undefined ? undefined : safeSerialize(data) };
  push(entry);

  // Production: keep warn/error; Dev: allow all
  const shouldPrint = ENABLE_DEBUG || level === 'warn' || level === 'error';
  if (!shouldPrint) return;

  const prefix = `[${tag}]`;
  const stamp = nowISO(ts);

  // Keep console usage (so logs still show up in Metro / device logs)
  if (level === 'debug') console.log(prefix, stamp, msg, entry.data ?? '');
  else if (level === 'info') console.log(prefix, stamp, msg, entry.data ?? '');
  else if (level === 'warn') console.warn(prefix, stamp, msg, entry.data ?? '');
  else console.error(prefix, stamp, msg, entry.data ?? '');
}

export const log = {
  debug: (tag: string, msg: string, data?: any) => emit('debug', tag, msg, data),
  info: (tag: string, msg: string, data?: any) => emit('info', tag, msg, data),
  warn: (tag: string, msg: string, data?: any) => emit('warn', tag, msg, data),
  error: (tag: string, msg: string, data?: any) => emit('error', tag, msg, data),
  // Read-only access for a future Diagnostics screen
  getRecent: () => buffer.slice().reverse(),
  clear: () => {
    buffer.splice(0, buffer.length);
  },
};
