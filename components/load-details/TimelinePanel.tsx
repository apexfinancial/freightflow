import React from 'react';
import { ActivityIndicator, Text, TouchableOpacity, View } from 'react-native';

export function TimelinePanel(props: {
  styles: any;
  // Status history
  historyLoading: boolean;
  onRefreshHistory: () => void;
  statusHistory: any[];
  formatWhen: (ts: any) => string;
  // Timeline / events
  eventsLoading: boolean;
  onRefreshEvents: () => void;
  events: any[];
  // Status chips
  STATUS_OPTIONS: string[];
  STATUS_LABELS: Record<string, string>;
  currentStatus: string;
  savingStatus: boolean;
  onUpdateStatus: (nextStatus: string) => Promise<void> | void;
}) {
  const {
    styles,
    historyLoading,
    onRefreshHistory,
    statusHistory,
    formatWhen,
    eventsLoading,
    onRefreshEvents,
    events,
    STATUS_OPTIONS,
    STATUS_LABELS,
    currentStatus,
    savingStatus,
    onUpdateStatus,
  } = props;

  return (
    <>
      {/* ✅ PHASE 1: Status History */}
      <View style={styles.card}>
        <View style={styles.timelineHeader}>
          <Text style={styles.cardTitle}>Status History</Text>
          <TouchableOpacity style={styles.outlineButton} onPress={onRefreshHistory} disabled={historyLoading}>
            <Text style={styles.outlineButtonText}>{historyLoading ? 'Refreshing…' : 'Refresh'}</Text>
          </TouchableOpacity>
        </View>

        {historyLoading ? (
          <View style={{ marginTop: 6 }}>
            <ActivityIndicator size="small" />
          </View>
        ) : statusHistory.length === 0 ? (
          <Text style={styles.emptyText}>No status history yet.</Text>
        ) : (
          statusHistory.map((h: any) => (
            <View key={h.id} style={styles.eventRow}>
              <View style={styles.eventDot} />
              <View style={{ flex: 1 }}>
                <Text style={styles.eventTitle}>{h.message || h.status}</Text>
                <Text style={styles.eventMeta}>
                  {String(h.status || '').toUpperCase()} • {formatWhen(h.created_at)}
                </Text>
              </View>
            </View>
          ))
        )}
      </View>

      {/* Timeline */}
      <View style={styles.card}>
        <View style={styles.timelineHeader}>
          <Text style={styles.cardTitle}>Timeline</Text>
          <TouchableOpacity style={styles.outlineButton} onPress={onRefreshEvents} disabled={eventsLoading}>
            <Text style={styles.outlineButtonText}>{eventsLoading ? 'Refreshing…' : 'Refresh'}</Text>
          </TouchableOpacity>
        </View>

        {eventsLoading ? (
          <View style={{ marginTop: 6 }}>
            <ActivityIndicator size="small" />
          </View>
        ) : events.length === 0 ? (
          <Text style={styles.emptyText}>No activity yet.</Text>
        ) : (
          events.map((ev: any) => (
            <View key={ev.id} style={styles.eventRow}>
              <View style={styles.eventDot} />
              <View style={{ flex: 1 }}>
                <Text style={styles.eventTitle}>{ev.message || ev.type}</Text>
                <Text style={styles.eventMeta}>
                  {String(ev.type || '').toUpperCase()} • {formatWhen(ev.created_at)}
                </Text>
              </View>
            </View>
          ))
        )}
      </View>

      {/* Status chips */}
      <View style={styles.card}>
        <Text style={styles.cardTitle}>Status</Text>
        <View style={styles.statusRow}>
          {STATUS_OPTIONS.map((opt) => {
            const active = opt === currentStatus;
            return (
              <TouchableOpacity
                key={opt}
                style={[styles.statusChip, active ? styles.statusChipActive : null]}
                onPress={() => onUpdateStatus(opt)}
                disabled={savingStatus}
              >
                <Text style={[styles.statusChipText, active ? styles.statusChipTextActive : null]}>
                  {STATUS_LABELS[opt] ?? opt}
                </Text>
              </TouchableOpacity>
            );
          })}
        </View>
      </View>
    </>
  );
}
