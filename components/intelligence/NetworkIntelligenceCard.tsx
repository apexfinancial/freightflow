import React, { useMemo, useState } from 'react';
import { ActivityIndicator, Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useNetworkIntelligence } from '../../hooks/useNetworkIntelligence';
import { useAiLoadBrief } from '../../hooks/useAiLoadBrief';

type Props = { load: any };

const pill = (label: string, value: string, tone: 'good' | 'warn' | 'bad' | 'neutral' = 'neutral') => {
  const toneStyle =
    tone === 'good' ? styles.pillGood : tone === 'warn' ? styles.pillWarn : tone === 'bad' ? styles.pillBad : styles.pillNeutral;

  return (
    <View style={[styles.pill, toneStyle]}>
      <Text style={styles.pillLabel}>{label}</Text>
      <Text style={styles.pillValue}>{value}</Text>
    </View>
  );
};

const healthTone = (h?: string | null) => {
  const v = (h || '').toLowerCase();
  if (v.includes('critical') || v.includes('bad') || v.includes('red')) return 'bad';
  if (v.includes('warn') || v.includes('watch') || v.includes('yellow') || v.includes('risk')) return 'warn';
  if (v.includes('good') || v.includes('ok') || v.includes('green')) return 'good';
  return 'neutral';
};

export function NetworkIntelligenceCard({ load }: Props) {
  const ni = useNetworkIntelligence(load);
  const ai = useAiLoadBrief(load?.id ?? null);

  const [aiOpen, setAiOpen] = useState(false);
  const [aiMode, setAiMode] = useState<'summary' | 'actions' | 'both'>('both');

  const health = useMemo(() => String(ni.loadInsights?.health ?? ni.loadInsights?.load_health ?? '—'), [ni.loadInsights]);
  const relationship = useMemo(
    () => String(ni.shipperInsights?.relationship_strength ?? ni.loadInsights?.relationship_strength ?? '—'),
    [ni.loadInsights, ni.shipperInsights]
  );

  const exceptionCount = useMemo(() => {
    const v = ni.loadInsights?.exception_count ?? ni.loadInsights?.exceptions ?? 0;
    const n = Number(v);
    return Number.isFinite(n) ? n : 0;
  }, [ni.loadInsights]);

  const docCount = useMemo(() => {
    const v = ni.loadInsights?.doc_count ?? ni.loadInsights?.docs_count ?? 0;
    const n = Number(v);
    return Number.isFinite(n) ? n : 0;
  }, [ni.loadInsights]);

  const carrierGrade = useMemo(
    () => String(ni.carrierInsights?.reliability_grade ?? ni.carrierInsights?.grade ?? '—'),
    [ni.carrierInsights]
  );

  const laneNorm = useMemo(() => {
    const v = ni.laneInsights?.avg_margin_pct ?? ni.laneInsights?.margin_pct_avg ?? null;
    if (v === null || v === undefined || v === '') return '—';
    const n = Number(v);
    if (!Number.isFinite(n)) return '—';
    return `${Math.round(n)}%`;
  }, [ni.laneInsights]);

  const nextAction = useMemo(() => {
    const v = ni.loadInsights?.next_action_hint ?? ni.loadInsights?.next_action ?? null;
    return v ? String(v) : null;
  }, [ni.loadInsights]);

  const openAi = async (mode: 'summary' | 'actions' | 'both') => {
    setAiMode(mode);
    setAiOpen(true);
    await ai.run(mode);
  };

  return (
    <View style={styles.card}>
      <View style={styles.headerRow}>
        <View style={{ flex: 1 }}>
          <Text style={styles.title}>Network Intelligence</Text>
          <Text style={styles.sub}>Deterministic signals now (auditable). AI actions next.</Text>
        </View>
        <Pressable onPress={ni.refetch} style={styles.refreshBtn}>
          <Text style={styles.refreshText}>Refresh</Text>
        </Pressable>
      </View>

      {ni.loading ? (
        <View style={styles.center}>
          <ActivityIndicator />
          <Text style={styles.muted}>Computing insights…</Text>
        </View>
      ) : ni.error ? (
        <View style={styles.center}>
          <Text style={styles.errorTitle}>Intelligence unavailable</Text>
          <Text style={styles.muted}>{ni.error}</Text>
        </View>
      ) : (
        <>
          <View style={styles.pillsRow}>
            {pill('Health', health, healthTone(health) as any)}
            {pill('Relationship', relationship, relationship.toLowerCase().includes('weak') ? 'warn' : 'neutral')}
            {pill('Exceptions', String(exceptionCount), exceptionCount >= 3 ? 'bad' : exceptionCount >= 1 ? 'warn' : 'good')}
            {pill('Docs', String(docCount), docCount === 0 ? 'warn' : 'neutral')}
            {pill('Carrier', carrierGrade, carrierGrade === 'F' ? 'bad' : 'neutral')}
            {pill('Lane norm', laneNorm, 'neutral')}
          </View>

          {nextAction ? (
            <View style={styles.actionBox}>
              <Text style={styles.actionTitle}>Suggested next action</Text>
              <Text style={styles.actionBody}>{nextAction}</Text>
            </View>
          ) : null}

          <View style={styles.aiRow}>
            <Pressable onPress={() => openAi('summary')} style={styles.aiBtn}>
              <Text style={styles.aiBtnText}>AI Summary</Text>
            </Pressable>
            <Pressable onPress={() => openAi('actions')} style={styles.aiBtnPrimary}>
              <Text style={styles.aiBtnPrimaryText}>Next Best Action</Text>
            </Pressable>
          </View>

          <Text style={styles.footer}>
            AI reads your deterministic signals + last 25 timeline events. Output is auditable and non-hallucinatory.
          </Text>
        </>
      )}

      <Modal visible={aiOpen} transparent animationType="fade" onRequestClose={() => setAiOpen(false)}>
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>
                {aiMode === 'summary' ? 'AI Summary' : aiMode === 'actions' ? 'Next Best Action' : 'AI Brief'}
              </Text>
              <Pressable onPress={() => setAiOpen(false)} style={styles.modalClose}>
                <Text style={styles.modalCloseText}>Close</Text>
              </Pressable>
            </View>

            {ai.loading ? (
              <View style={styles.center}>
                <ActivityIndicator />
                <Text style={styles.muted}>Generating…</Text>
              </View>
            ) : ai.error ? (
              <View style={styles.center}>
                <Text style={styles.errorTitle}>AI unavailable</Text>
                <Text style={styles.muted}>{ai.error}</Text>
              </View>
            ) : (
              <ScrollView style={{ maxHeight: 420 }}>
                {ai.data?.urgency ? (
                  <View style={styles.urgencyRow}>
                    <Text style={styles.urgencyLabel}>Urgency</Text>
                    <Text style={styles.urgencyValue}>{String(ai.data.urgency).toUpperCase()}</Text>
                  </View>
                ) : null}

                {Array.isArray(ai.data?.summary_bullets) && ai.data!.summary_bullets!.length ? (
                  <View style={styles.block}>
                    <Text style={styles.blockTitle}>Summary</Text>
                    {ai.data!.summary_bullets!.map((b, i) => (
                      <Text key={i} style={styles.bullet}>• {b}</Text>
                    ))}
                  </View>
                ) : null}

                {Array.isArray(ai.data?.next_best_actions) && ai.data!.next_best_actions!.length ? (
                  <View style={styles.block}>
                    <Text style={styles.blockTitle}>Next best actions</Text>
                    {ai.data!.next_best_actions!.map((b, i) => (
                      <Text key={i} style={styles.bullet}>• {b}</Text>
                    ))}
                  </View>
                ) : null}

                {Array.isArray(ai.data?.watch_items) && ai.data!.watch_items!.length ? (
                  <View style={styles.block}>
                    <Text style={styles.blockTitle}>Watch items</Text>
                    {ai.data!.watch_items!.map((b, i) => (
                      <Text key={i} style={styles.bullet}>• {b}</Text>
                    ))}
                  </View>
                ) : null}

                {ai.data?.broker_notes ? (
                  <View style={styles.block}>
                    <Text style={styles.blockTitle}>Broker notes</Text>
                    <Text style={styles.bodyText}>{ai.data.broker_notes}</Text>
                  </View>
                ) : null}

                {!ai.data ? <Text style={styles.muted}>No AI output yet.</Text> : null}
              </ScrollView>
            )}
          </View>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { borderWidth: 1, borderColor: '#e5e7eb', borderRadius: 14, padding: 12, backgroundColor: '#fff', marginTop: 10 },
  headerRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 10 },
  title: { fontSize: 14, fontWeight: '900', color: '#111827' },
  sub: { marginTop: 4, fontSize: 12, fontWeight: '800', opacity: 0.7 },

  refreshBtn: { paddingHorizontal: 10, paddingVertical: 8, borderRadius: 12, backgroundColor: '#111827' },
  refreshText: { color: '#fff', fontWeight: '900', fontSize: 12 },

  center: { paddingVertical: 10, alignItems: 'center', justifyContent: 'center' },
  muted: { marginTop: 6, opacity: 0.7, fontWeight: '700', textAlign: 'center' },
  errorTitle: { fontWeight: '900' },

  pillsRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 10 },

  pill: {
    borderWidth: 1,
    borderColor: '#e5e7eb',
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 8,
    flexDirection: 'row',
    gap: 6,
    alignItems: 'center',
  },
  pillLabel: { fontSize: 11, fontWeight: '900', opacity: 0.75 },
  pillValue: { fontSize: 11, fontWeight: '900' },

  pillNeutral: { backgroundColor: '#fff' },
  pillGood: { borderColor: '#10b981' },
  pillWarn: { borderColor: '#f59e0b' },
  pillBad: { borderColor: '#ef4444' },

  actionBox: { marginTop: 12, borderWidth: 1, borderColor: '#e5e7eb', borderRadius: 12, padding: 12, backgroundColor: '#fff' },
  actionTitle: { fontWeight: '900', color: '#111827' },
  actionBody: { marginTop: 6, fontWeight: '700', opacity: 0.9 },
  footer: { marginTop: 10, fontSize: 11, fontWeight: '800', opacity: 0.6 },

  aiRow: { flexDirection: 'row', gap: 10, marginTop: 12 },
  aiBtn: { flex: 1, paddingVertical: 10, borderRadius: 12, borderWidth: 1, borderColor: '#e5e7eb', alignItems: 'center' },
  aiBtnText: { fontWeight: '900', color: '#111827' },
  aiBtnPrimary: { flex: 1, paddingVertical: 10, borderRadius: 12, backgroundColor: '#111827', alignItems: 'center' },
  aiBtnPrimaryText: { fontWeight: '900', color: '#fff' },

  modalBackdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.35)', alignItems: 'center', justifyContent: 'center', padding: 16 },
  modalCard: { width: '100%', maxWidth: 560, backgroundColor: '#fff', borderRadius: 16, borderWidth: 1, borderColor: '#e5e7eb', padding: 12 },
  modalHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 },
  modalTitle: { fontWeight: '900', fontSize: 14, color: '#111827' },
  modalClose: { paddingHorizontal: 10, paddingVertical: 8, borderRadius: 12, borderWidth: 1, borderColor: '#e5e7eb' },
  modalCloseText: { fontWeight: '900' },

  urgencyRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 },
  urgencyLabel: { fontWeight: '900', opacity: 0.7 },
  urgencyValue: { fontWeight: '900' },

  block: { marginTop: 10 },
  blockTitle: { fontWeight: '900', color: '#111827', marginBottom: 6 },
  bullet: { fontWeight: '700', opacity: 0.9, marginBottom: 4 },
  bodyText: { fontWeight: '700', opacity: 0.9 },
});
