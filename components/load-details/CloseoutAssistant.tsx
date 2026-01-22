import React, { useMemo, useState } from 'react';
import { Alert, Modal, Pressable, Text, TouchableOpacity, View } from 'react-native';

export type ActionGate = { allowed: true } | { allowed: false; reason: string };

export type NextBestAction = {
  key: string | null;
  title: string;
  cta: string;
  reason: string;
  details?: string[];
  disabled?: boolean;
  disabledReason?: string;
} | null;

export type DocFlagsLike = {
  has_pod?: boolean | null;
  has_rate_con?: boolean | null;
  has_invoice?: boolean | null;
} | null;

export function CloseoutAssistant(props: {
  nextBest: NextBestAction;
  docFlags: DocFlagsLike;
  deliverGate: ActionGate;
  invoiceGate: ActionGate;
  payGate: ActionGate;
  onRunNextBestAction: (key: any) => Promise<void> | void;
  onRunCloseout: (action: 'deliver' | 'invoice' | 'pay') => Promise<void> | void;
  styles: any;
}) {
  const { nextBest, docFlags, deliverGate, invoiceGate, payGate, onRunNextBestAction, onRunCloseout, styles } = props;
  const [showWhy, setShowWhy] = useState(false);

  const flags = useMemo(() => {
    const hasPod = !!(docFlags as any)?.has_pod;
    const hasRateCon = !!(docFlags as any)?.has_rate_con;
    const hasInvoice = !!(docFlags as any)?.has_invoice;
    return { hasPod, hasRateCon, hasInvoice };
  }, [docFlags]);

  if (!nextBest) return null;

  return (
    <>
      {/* ✅ Step 3: Closeout Assistant (Next Best Action + required docs) */}
      <View style={styles.cardCompact}>
        <View style={styles.timelineHeader}>
          <Text style={styles.cardTitle}>Closeout Assistant</Text>
          <TouchableOpacity style={styles.outlineButton} onPress={() => setShowWhy(true)}>
            <Text style={styles.outlineButtonText}>Why?</Text>
          </TouchableOpacity>
        </View>

        <View style={styles.flagsRow}>
          <View style={[styles.flagPill, flags.hasPod ? styles.flagPillOk : styles.flagPillBad]}>
            <Text style={styles.flagPillText}>POD {flags.hasPod ? '✓' : '—'}</Text>
          </View>
          <View style={[styles.flagPill, flags.hasRateCon ? styles.flagPillOk : styles.flagPillBad]}>
            <Text style={styles.flagPillText}>Rate Con {flags.hasRateCon ? '✓' : '—'}</Text>
          </View>
          <View style={[styles.flagPill, flags.hasInvoice ? styles.flagPillOk : styles.flagPillBad]}>
            <Text style={styles.flagPillText}>Invoice {flags.hasInvoice ? '✓' : '—'}</Text>
          </View>
        </View>

        <Text style={styles.nextTitle}>{nextBest.title}</Text>
        <Text style={styles.nextReason}>{nextBest.reason}</Text>

        <View style={styles.rowBetween}>
          <TouchableOpacity
            style={[styles.primaryButton, nextBest.disabled ? styles.primaryButtonDisabled : null]}
            disabled={!!nextBest.disabled}
            onPress={() => onRunNextBestAction(nextBest.key)}
          >
            <Text style={styles.primaryButtonText}>{nextBest.cta}</Text>
          </TouchableOpacity>

          {nextBest.disabled ? (
            <Text style={styles.nextDisabled}>{nextBest.disabledReason || 'Blocked'}</Text>
          ) : null}
        </View>

        <View style={styles.closeoutBtnsRow}>
          <TouchableOpacity
            style={[styles.smallBtn, !deliverGate.allowed ? styles.smallBtnDisabled : null]}
            disabled={!deliverGate.allowed}
            onPress={() => onRunCloseout('deliver')}
          >
            <Text style={styles.smallBtnText}>Mark Delivered</Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[styles.smallBtn, !invoiceGate.allowed ? styles.smallBtnDisabled : null]}
            disabled={!invoiceGate.allowed}
            onPress={() => onRunCloseout('invoice')}
          >
            <Text style={styles.smallBtnText}>Invoice</Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[styles.smallBtn, !payGate.allowed ? styles.smallBtnDisabled : null]}
            disabled={!payGate.allowed}
            onPress={() => onRunCloseout('pay')}
          >
            <Text style={styles.smallBtnText}>Pay Carrier</Text>
          </TouchableOpacity>
        </View>
      </View>

      {/* ✅ Step 3: Next Best Action explanation */}
      <Modal visible={showWhy} transparent animationType="fade" onRequestClose={() => setShowWhy(false)}>
        <Pressable style={styles.modalBackdrop} onPress={() => setShowWhy(false)}>
          <Pressable style={styles.modalCard} onPress={() => {}}>
            <Text style={styles.modalTitle}>Next Best Action</Text>
            <Text style={styles.modalSubtitle}>
              This is a helper recommendation based on the load's status and required documents.
            </Text>

            {nextBest?.details?.length ? (
              <View style={{ marginTop: 10 }}>
                {nextBest.details.map((d: string, i: number) => (
                  <Text key={i} style={styles.modalBullet}>• {d}</Text>
                ))}
              </View>
            ) : null}

            <View style={styles.modalBtnRow}>
              <TouchableOpacity style={styles.outlineButton} onPress={() => setShowWhy(false)}>
                <Text style={styles.outlineButtonText}>Close</Text>
              </TouchableOpacity>
            </View>
          </Pressable>
        </Pressable>
      </Modal>
    </>
  );
}
