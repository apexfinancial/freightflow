import React from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';

export type LoadAlertRow = {
  id: string;
  load_id: string;
  severity: string | null;
  title: string | null;
  message: string | null;
  is_active?: boolean | null;
  resolved_at?: string | null;
  created_at: string;
};

const tone = (sev?: string | null) => {
  const s = (sev || '').toLowerCase();
  if (s === 'critical') return { bg: '#FDE8E8', bd: '#b91c1c', tx: '#7f1d1d' };
  if (s === 'high') return { bg: '#FFF1F2', bd: '#fb7185', tx: '#7f1d1d' };
  if (s === 'medium') return { bg: '#FFF6E5', bd: '#f59e0b', tx: '#7c2d12' };
  return { bg: '#EEF2FF', bd: '#6366f1', tx: '#1f2937' };
};

export function LoadAlertsCard({
  alerts,
  onResolve,
}: {
  alerts: LoadAlertRow[];
  onResolve?: (alertId: string) => void;
}) {
  const active = alerts.filter((a) => {
    if (typeof a.is_active === 'boolean') return a.is_active;
    return !a.resolved_at;
  });

  if (active.length === 0) return null;

  // Banner = highest severity first
  const sortRank = (sev?: string | null) => {
    const s = (sev || '').toLowerCase();
    if (s === 'critical') return 4;
    if (s === 'high') return 3;
    if (s === 'medium') return 2;
    return 1;
  };

  const banner = [...active].sort((a, b) => sortRank(b.severity) - sortRank(a.severity))[0];
  const t = tone(banner.severity);

  return (
    <View style={[styles.card, { backgroundColor: t.bg, borderColor: t.bd }]}>
      <View style={styles.bannerRow}>
        <Text style={[styles.bannerTitle, { color: t.tx }]} numberOfLines={1}>
          {banner.title || 'Alert'}
        </Text>
        <View style={styles.badge}>
          <Text style={styles.badgeText}>{(banner.severity || 'info').toUpperCase()}</Text>
        </View>
      </View>

      {banner.message ? (
        <Text style={[styles.bannerMessage, { color: t.tx }]} numberOfLines={3}>
          {banner.message}
        </Text>
      ) : null}

      {/* list */}
      {active.length > 1 ? (
        <Text style={[styles.moreText, { color: t.tx }]}>+ {active.length - 1} more alert(s)</Text>
      ) : null}

      {/* optional resolve buttons */}
      {onResolve ? (
        <View style={styles.actions}>
          {active.slice(0, 3).map((a) => (
            <TouchableOpacity key={a.id} style={styles.resolveBtn} onPress={() => onResolve(a.id)}>
              <Text style={styles.resolveText}>Resolve</Text>
            </TouchableOpacity>
          ))}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    borderRadius: 14,
    borderWidth: 1,
    padding: 12,
    marginBottom: 12,
  },
  bannerRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  bannerTitle: { fontSize: 14, fontWeight: '900' },
  bannerMessage: { marginTop: 6, fontSize: 12, fontWeight: '700' },
  badge: {
    borderRadius: 999,
    backgroundColor: '#111827',
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  badgeText: { color: '#fff', fontWeight: '900', fontSize: 10 },
  moreText: { marginTop: 8, fontSize: 11, fontWeight: '800' },
  actions: { flexDirection: 'row', gap: 8, marginTop: 10, flexWrap: 'wrap' },
  resolveBtn: {
    borderRadius: 999,
    backgroundColor: '#111827',
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  resolveText: { color: '#fff', fontWeight: '900', fontSize: 12 },
});
