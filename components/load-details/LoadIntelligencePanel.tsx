import React from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';

type Tone = 'good' | 'warn' | 'bad' | string;

export type LoadIntelligenceAction = {
  key: string;
  text: string;
  tone: 'good' | 'warn' | 'bad';
};

export type LoadIntelligenceDocsSummary = {
  supported: boolean;
  has_rate_con?: boolean;
  has_bol?: boolean;
  has_pod?: boolean;
  has_invoice?: boolean;
};

type Props = {
  tier: Tone;
  tierTone: Tone;
  statusLine: string;

  brokerValue: string;
  totalCostValue: string;
  marginValue: string;

  docsSummary: LoadIntelligenceDocsSummary;
  actions: LoadIntelligenceAction[];

  onOpenAlerts: () => void;
  onOpenDocs: () => void;
  onOpenMarginFix: () => void;

  reasons?: string[] | null;
};

export default function LoadIntelligencePanel(props: Props) {
  const {
    tier,
    tierTone,
    statusLine,
    brokerValue,
    totalCostValue,
    marginValue,
    docsSummary,
    actions,
    onOpenAlerts,
    onOpenDocs,
    onOpenMarginFix,
    reasons,
  } = props;

  if (!tier || !statusLine) return null;

  const badgeStyle =
    tierTone === 'good' ? styles.badgeGood : tierTone === 'warn' ? styles.badgeWarn : styles.badgeBad;

  const actionToneStyle = (t: 'good' | 'warn' | 'bad') =>
    t === 'good' ? styles.liActionGood : t === 'warn' ? styles.liActionWarn : styles.liActionBad;

  return (
    <View style={styles.liCard}>
      <View style={styles.liHeader}>
        <View style={{ flex: 1 }}>
          <Text style={styles.liTitle}>Load Intelligence</Text>
          <Text style={styles.liSub}>{statusLine}</Text>
        </View>
        <View style={[styles.liBadge, badgeStyle]}>
          <Text style={styles.liBadgeText}>{String(tier)}</Text>
        </View>
      </View>

      <View style={styles.liGrid}>
        <View style={styles.liStat}>
          <Text style={styles.liStatLabel}>Broker</Text>
          <Text style={styles.liStatValue}>{brokerValue}</Text>
        </View>
        <View style={styles.liStat}>
          <Text style={styles.liStatLabel}>Total Cost</Text>
          <Text style={styles.liStatValue}>{totalCostValue}</Text>
        </View>
        <View style={styles.liStat}>
          <Text style={styles.liStatLabel}>Margin</Text>
          <Text style={styles.liStatValue}>{marginValue}</Text>
        </View>
      </View>

      <View style={styles.liRow}>
        <Text style={styles.liRowLabel}>Docs</Text>
        <View style={styles.liChips}>
          <View
            style={[
              styles.liChip,
              docsSummary.supported && docsSummary.has_rate_con ? styles.liChipOn : styles.liChipOff,
            ]}
          >
            <Text style={styles.liChipText}>Rate Con</Text>
          </View>
          <View
            style={[
              styles.liChip,
              docsSummary.supported && docsSummary.has_bol ? styles.liChipOn : styles.liChipOff,
            ]}
          >
            <Text style={styles.liChipText}>BOL</Text>
          </View>
          <View
            style={[
              styles.liChip,
              docsSummary.supported && docsSummary.has_pod ? styles.liChipOn : styles.liChipOff,
            ]}
          >
            <Text style={styles.liChipText}>POD</Text>
          </View>
          <View
            style={[
              styles.liChip,
              docsSummary.supported && docsSummary.has_invoice ? styles.liChipOn : styles.liChipOff,
            ]}
          >
            <Text style={styles.liChipText}>Invoice</Text>
          </View>
        </View>
      </View>

      <View style={styles.liActions}>
        {actions.map((a) => (
          <View key={a.key} style={[styles.liAction, actionToneStyle(a.tone)]}>
            <Text style={styles.liActionText}>• {a.text}</Text>
          </View>
        ))}
      </View>

      <View style={styles.liButtons}>
        <TouchableOpacity style={styles.liBtn} onPress={onOpenAlerts}>
          <Text style={styles.liBtnText}>Open Alerts</Text>
        </TouchableOpacity>

        <TouchableOpacity style={[styles.liBtn, styles.liBtnOutline]} onPress={onOpenDocs}>
          <Text style={[styles.liBtnText, styles.liBtnOutlineText]}>Upload Docs</Text>
        </TouchableOpacity>

        <TouchableOpacity style={[styles.liBtn, styles.liBtnOutline]} onPress={onOpenMarginFix}>
          <Text style={[styles.liBtnText, styles.liBtnOutlineText]}>Margin Fix</Text>
        </TouchableOpacity>
      </View>

      {reasons?.length ? (
        <View style={styles.liFoot}>
          <Text style={styles.liFootTitle}>Key drivers</Text>
          {reasons.slice(0, 3).map((r, i) => (
            <Text key={String(i)} style={styles.liFootText}>
              • {r}
            </Text>
          ))}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  liCard: {
    borderWidth: 1,
    borderColor: '#e9eef5',
    backgroundColor: '#ffffff',
    borderRadius: 16,
    padding: 14,
    marginTop: 12,
  },
  liHeader: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  liTitle: { fontSize: 15, fontWeight: '900', color: '#111827' },
  liSub: { marginTop: 2, fontSize: 12, color: '#6b7280', fontWeight: '700' },

  liBadge: { paddingHorizontal: 10, paddingVertical: 6, borderRadius: 999, borderWidth: 1 },
  liBadgeText: { fontSize: 12, fontWeight: '900', color: '#111827' },

  badgeGood: { backgroundColor: '#ecfdf5', borderColor: '#34d399' },
  badgeWarn: { backgroundColor: '#fffbeb', borderColor: '#f59e0b' },
  badgeBad: { backgroundColor: '#fef2f2', borderColor: '#f87171' },

  liGrid: { flexDirection: 'row', gap: 10, marginTop: 12 },
  liStat: { flex: 1, borderRadius: 12, borderWidth: 1, borderColor: '#eef2f7', padding: 10 },
  liStatLabel: { fontSize: 12, color: '#6b7280', fontWeight: '800' },
  liStatValue: { marginTop: 4, fontSize: 13, color: '#111827', fontWeight: '900' },

  liRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 12 },
  liRowLabel: { fontSize: 12, color: '#6b7280', fontWeight: '800' },
  liChips: { flexDirection: 'row', gap: 8, flexWrap: 'wrap', justifyContent: 'flex-end' },
  liChip: { paddingHorizontal: 10, paddingVertical: 6, borderRadius: 999, borderWidth: 1 },
  liChipOn: { backgroundColor: '#ecfdf5', borderColor: '#34d399' },
  liChipOff: { backgroundColor: '#f3f4f6', borderColor: '#e5e7eb' },
  liChipText: { fontSize: 12, fontWeight: '800', color: '#111827' },

  liActions: { marginTop: 12, gap: 8 },
  liAction: { borderRadius: 12, paddingVertical: 8, paddingHorizontal: 10, borderWidth: 1 },
  liActionText: { fontSize: 12, color: '#111827', fontWeight: '800' },
  liActionGood: { borderColor: '#34d399', backgroundColor: '#ecfdf5' },
  liActionWarn: { borderColor: '#f59e0b', backgroundColor: '#fffbeb' },
  liActionBad: { borderColor: '#f87171', backgroundColor: '#fef2f2' },

  liButtons: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginTop: 12 },
  liBtn: { paddingHorizontal: 12, paddingVertical: 10, borderRadius: 12, backgroundColor: '#111827' },
  liBtnText: { color: '#ffffff', fontWeight: '900', fontSize: 12 },
  liBtnOutline: { backgroundColor: '#ffffff', borderWidth: 1, borderColor: '#e5e7eb' },
  liBtnOutlineText: { color: '#111827' },

  liFoot: { marginTop: 12, borderTopWidth: 1, borderTopColor: '#eef2f7', paddingTop: 10 },
  liFootTitle: { fontSize: 12, color: '#111827', fontWeight: '900' },
  liFootText: { marginTop: 6, fontSize: 12, color: '#374151', fontWeight: '700' },
});
