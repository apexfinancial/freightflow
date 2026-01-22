import React from 'react';
import {
  ActivityIndicator,
  Modal,
  Pressable,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';

export function DocumentsPanel(props: {
  styles: any;
  canUploadDocs: boolean;
  onPressAddDoc: () => void;
  docsLoading: boolean;
  documents: any[];
  TYPE_LABELS: Record<string, string>;
  onOpenDoc: (doc: any) => void;
  showDocTypePicker: boolean;
  setShowDocTypePicker: (v: boolean) => void;
  selectedDocType: string;
  setSelectedDocType: (t: string) => void;
  CARRIER_UPLOAD_DOC_TYPES: string[];
  DOC_TYPE_LABEL: Record<string, string>;
  onPickAndUpload: () => Promise<void> | void;
}) {
  const {
    styles,
    canUploadDocs,
    onPressAddDoc,
    docsLoading,
    documents,
    TYPE_LABELS,
    onOpenDoc,
    showDocTypePicker,
    setShowDocTypePicker,
    selectedDocType,
    setSelectedDocType,
    CARRIER_UPLOAD_DOC_TYPES,
    DOC_TYPE_LABEL,
    onPickAndUpload,
  } = props;

  return (
    <>
      {/* Documents */}
      <View style={styles.card}>
        <View style={styles.docsHeaderRow}>
          <Text style={styles.cardTitle}>Documents for this load</Text>
          {canUploadDocs ? (
            <TouchableOpacity style={styles.addDocButton} onPress={onPressAddDoc}>
              <Text style={styles.addDocButtonText}>+ Add Document</Text>
            </TouchableOpacity>
          ) : null}
        </View>

        {docsLoading ? (
          <View style={styles.docsLoadingRow}>
            <ActivityIndicator size="small" />
          </View>
        ) : documents.length === 0 ? (
          <Text style={styles.emptyDocsText}>No documents linked to this load yet.</Text>
        ) : (
          documents.map((doc) => {
            const typeKey = (doc.type || '').toLowerCase();
            const label = TYPE_LABELS[typeKey] ?? 'Document';
            const created = doc.created_at ? new Date(doc.created_at) : null;
            const createdLabel = created ? created.toLocaleDateString() : '';

            return (
              <TouchableOpacity key={doc.id} style={styles.docRow} onPress={() => onOpenDoc(doc)}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.docTitle}>{label}</Text>
                  {createdLabel ? <Text style={styles.docMeta}>{createdLabel}</Text> : null}
                </View>
                <Text style={styles.docChevron}>›</Text>
              </TouchableOpacity>
            );
          })
        )}
      </View>

      {/* ✅ Document Type Picker (Carrier/Broker Upload) */}
      <Modal
        visible={showDocTypePicker}
        transparent
        animationType="fade"
        onRequestClose={() => setShowDocTypePicker(false)}
      >
        <Pressable style={styles.modalBackdrop} onPress={() => setShowDocTypePicker(false)}>
          <Pressable style={styles.modalCard} onPress={() => {}}>
            <Text style={styles.modalTitle}>Upload Document</Text>
            <Text style={styles.modalSubtitle}>Choose document type then select a file.</Text>

            <View style={{ marginTop: 10 }}>
              {CARRIER_UPLOAD_DOC_TYPES.map((t) => {
                const active = selectedDocType === t;
                return (
                  <TouchableOpacity
                    key={t}
                    style={[styles.docTypeRow, active ? styles.docTypeRowActive : null]}
                    onPress={() => setSelectedDocType(t)}
                  >
                    <Text style={[styles.docTypeText, active ? styles.docTypeTextActive : null]}>
                      {DOC_TYPE_LABEL[t] ?? t}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>

            <View style={styles.modalBtnRow}>
              <TouchableOpacity style={styles.outlineButton} onPress={() => setShowDocTypePicker(false)}>
                <Text style={styles.outlineButtonText}>Cancel</Text>
              </TouchableOpacity>

              <TouchableOpacity style={styles.primaryButton} onPress={onPickAndUpload}>
                <Text style={styles.primaryButtonText}>Choose File</Text>
              </TouchableOpacity>
            </View>
          </Pressable>
        </Pressable>
      </Modal>
    </>
  );
}
