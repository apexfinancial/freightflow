import React, { useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { TimelineEvent, TimelineFilter, useTimeline } from '../../hooks/useTimeline';

const CHIP: { key: TimelineFilter; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 'note', label: 'Notes' },
  { key: 'task', label: 'Tasks' },
  { key: 'document_added', label: 'Docs' },
  { key: 'status', label: 'Status' },
  { key: 'exception', label: 'Exceptions' },
  { key: 'ai_summary', label: 'AI' },
];

const fmtTime = (iso?: string | null) => {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString();
};

export function TimelineList({ loadId, refreshToken }: { loadId: string; refreshToken?: number }) {
  const { loading, refreshing, error, events, filter, setFilter, refresh, addNote } = useTimeline(loadId, refreshToken);

  const [noteOpen, setNoteOpen] = useState(false);
  const [noteTitle, setNoteTitle] = useState('');
  const [noteBody, setNoteBody] = useState('');
  const [notePrivate, setNotePrivate] = useState(true);
  const [saving, setSaving] = useState(false);

  const empty = useMemo(() => !loading && !events.length, [events.length, loading]);

  const save = async () => {
    if (!noteTitle.trim() && !noteBody.trim()) {
      Alert.alert('Note', 'Add a title or body.');
      return;
    }
    setSaving(true);
    try {
      const title = noteTitle.trim() || 'Note';
      const body = noteBody.trim() ? noteBody.trim() : null;
      const r = await addNote(title, body, notePrivate);
      if (!r.ok) {
        Alert.alert('Note', r.error || 'Failed to add note.');
        return;
      }
      setNoteOpen(false);
      setNoteTitle('');
      setNoteBody('');
      setNotePrivate(true);
    } finally {
      setSaving(false);
    }
  };

  const renderItem = ({ item }: { item: TimelineEvent }) => {
    const isPriv = !!item.is_private;
    const pinned = !!item.is_pinned;

    // Render rich AI brief content stored in metadata (json/jsonb serialized)
    let aiMeta: any = null;
    if (item.event_type === 'ai_summary' && item.metadata) {
      try {
        aiMeta = typeof item.metadata === 'string' ? JSON.parse(item.metadata) : (item.metadata as any);
      } catch {
        aiMeta = null;
      }
    }

    return (
      <View style={styles.eventCard}>
        <View style={styles.eventTopRow}>
          <View style={{ flex: 1 }}>
            <Text style={styles.eventTitle} numberOfLines={2}>
              {item.title || 'Event'}
            </Text>
            <Text style={styles.eventMeta}>
              {fmtTime(item.created_at)} • {String(item.event_type || 'event')}
              {isPriv ? ' • Private' : ''}
              {pinned ? ' • Pinned' : ''}
            </Text>
          </View>
        </View>

        {!!item.body?.trim() && <Text style={styles.eventBody}>{item.body}</Text>}

        {!!aiMeta && (
          <View style={styles.aiBox}>
            {!!aiMeta.broker_notes && <Text style={[styles.eventBody, { marginTop: 0 }]}>{aiMeta.broker_notes}</Text>}

            {Array.isArray(aiMeta.summary_bullets) && aiMeta.summary_bullets.length > 0 && (
              <View style={{ marginTop: 8 }}>
                {aiMeta.summary_bullets.map((b: string, i: number) => (
                  <Text key={`${item.id}-b-${i}`} style={styles.aiBullet}>
                    • {String(b)}
                  </Text>
                ))}
              </View>
            )}

            <Text style={styles.aiMetaText}>
              Model: {aiMeta.model || 'AI'} • Timeline events: {aiMeta.timeline_count ?? 0}
            </Text>
          </View>
        )}
      </View>
    );
  };

  return (
    <View style={{ flex: 1 }}>
      <View style={styles.topRow}>
        <FlatList
          data={CHIP}
          horizontal
          keyExtractor={(c) => c.key}
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.chipsRow}
          renderItem={({ item }) => {
            const active = filter === item.key;
            return (
              <Pressable onPress={() => setFilter(item.key)} style={[styles.chip, active && styles.chipOn]}>
                <Text style={[styles.chipText, active && styles.chipTextOn]}>{item.label}</Text>
              </Pressable>
            );
          }}
        />

        <Pressable onPress={() => setNoteOpen(true)} style={styles.addBtn}>
          <Text style={styles.addBtnText}>+ Note</Text>
        </Pressable>
      </View>

      {loading ? (
        <View style={styles.center}>
          <ActivityIndicator />
          <Text style={{ marginTop: 8, opacity: 0.7 }}>Loading timeline…</Text>
        </View>
      ) : error ? (
        <View style={styles.center}>
          <Text style={{ fontWeight: '900' }}>Timeline</Text>
          <Text style={{ marginTop: 6, opacity: 0.7, textAlign: 'center' }}>{error}</Text>
          <Pressable onPress={refresh} style={[styles.addBtn, { marginTop: 12 }]}>
            <Text style={styles.addBtnText}>Retry</Text>
          </Pressable>
        </View>
      ) : empty ? (
        <View style={styles.center}>
          <Text style={{ fontWeight: '900' }}>No timeline events yet</Text>
          <Text style={{ marginTop: 6, opacity: 0.7, textAlign: 'center' }}>
            Status changes, documents, alerts, and notes will show up here.
          </Text>
        </View>
      ) : (
        <FlatList
          data={events}
          keyExtractor={(e) => e.id}
          renderItem={renderItem}
          refreshing={refreshing}
          onRefresh={refresh}
          contentContainerStyle={{ paddingBottom: 6 }}
        />
      )}

      <Modal visible={noteOpen} transparent animationType="slide" onRequestClose={() => setNoteOpen(false)}>
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>Add note</Text>

            <TextInput
              value={noteTitle}
              onChangeText={setNoteTitle}
              placeholder="Title (optional)"
              placeholderTextColor="#6b7280"
              style={styles.input}
            />

            <TextInput
              value={noteBody}
              onChangeText={setNoteBody}
              placeholder="Write the note…"
              placeholderTextColor="#6b7280"
              multiline
              style={styles.textArea}
            />

            <Pressable
              onPress={() => setNotePrivate((p) => !p)}
              style={[styles.privacyRow, notePrivate && styles.privacyRowOn]}
            >
              <Text style={styles.privacyText}>{notePrivate ? 'Private (broker-only)' : 'Shared (visible to others)'}</Text>
              <Text style={styles.privacyText}>{notePrivate ? '✓' : ''}</Text>
            </Pressable>

            <View style={styles.modalActions}>
              <Pressable onPress={() => setNoteOpen(false)} style={styles.btnGhost} disabled={saving}>
                <Text style={styles.btnGhostText}>Cancel</Text>
              </Pressable>
              <Pressable onPress={save} style={[styles.btnPrimary, saving && styles.btnDisabled]} disabled={saving}>
                <Text style={styles.btnPrimaryText}>{saving ? 'Saving…' : 'Save'}</Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  center: { padding: 14, alignItems: 'center', justifyContent: 'center' },

  topRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 2 },
  chipsRow: { paddingVertical: 6, gap: 8 },

  chip: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: '#e5e7eb',
    backgroundColor: '#fff',
  },
  chipOn: { backgroundColor: '#111827', borderColor: '#111827' },
  chipText: { fontSize: 12, fontWeight: '900', opacity: 0.85 },
  chipTextOn: { color: '#fff', opacity: 1 },

  addBtn: {
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderRadius: 12,
    backgroundColor: '#111827',
    alignItems: 'center',
    justifyContent: 'center',
  },
  addBtnText: { color: '#fff', fontWeight: '900', fontSize: 12 },

  eventCard: {
    borderWidth: 1,
    borderColor: '#e5e7eb',
    borderRadius: 14,
    padding: 12,
    backgroundColor: '#fff',
    marginTop: 10,
  },
  eventTopRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 },
  eventTitle: { fontSize: 14, fontWeight: '900', color: '#111827' },
  eventMeta: { marginTop: 4, fontSize: 11, fontWeight: '800', opacity: 0.65 },
  eventBody: { marginTop: 10, fontSize: 13, fontWeight: '700', opacity: 0.9, color: '#111827' },

  // AI summary rendering (stored in timeline_events.metadata)
  aiBox: {
    marginTop: 10,
    padding: 10,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#e5e7eb',
    backgroundColor: '#f9fafb',
  },
  aiBullet: { marginTop: 6, marginLeft: 4, fontSize: 13, fontWeight: '700', color: '#111827', opacity: 0.92 },
  aiMetaText: { marginTop: 10, fontSize: 11, fontWeight: '800', opacity: 0.65 },

  modalBackdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.45)', justifyContent: 'flex-end' },
  modalCard: { backgroundColor: '#fff', padding: 14, borderTopLeftRadius: 20, borderTopRightRadius: 20 },
  modalTitle: { fontSize: 16, fontWeight: '900' },
  input: {
    marginTop: 12,
    borderWidth: 1,
    borderColor: '#e5e7eb',
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
    fontWeight: '700',
    color: '#111827',
  },
  textArea: {
    marginTop: 12,
    minHeight: 110,
    borderWidth: 1,
    borderColor: '#e5e7eb',
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
    fontWeight: '700',
    color: '#111827',
    textAlignVertical: 'top',
  },

  privacyRow: {
    marginTop: 12,
    borderWidth: 1,
    borderColor: '#e5e7eb',
    borderRadius: 12,
    paddingVertical: 12,
    paddingHorizontal: 12,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  privacyRowOn: { borderColor: '#111827' },
  privacyText: { fontWeight: '900', color: '#111827' },

  modalActions: { marginTop: 14, flexDirection: 'row', justifyContent: 'space-between', gap: 10 },
  btnGhost: {
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#e5e7eb',
    backgroundColor: '#fff',
    flex: 1,
    alignItems: 'center',
  },
  btnGhostText: { fontWeight: '900' },
  btnPrimary: { backgroundColor: '#111827', paddingHorizontal: 12, paddingVertical: 10, borderRadius: 12, flex: 1, alignItems: 'center' },
  btnPrimaryText: { color: '#fff', fontWeight: '900' },
  btnDisabled: { opacity: 0.6 },
});
