// app/(tabs)/documents/new.tsx
import * as DocumentPicker from 'expo-document-picker';
import { useLocalSearchParams, useRouter } from 'expo-router';
import React, { useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { AppHeader } from '../../../components/AppHeader';
import { supabase } from '../../../lib/supabase';

// ✅ Expanded to support carrier compliance docs too
type DocType =
  | 'pod'
  | 'bol'
  | 'rate_con'
  | 'invoice'
  | 'w9'
  | 'rate_agreement'
  | 'insurance'
  | 'other';

const TYPE_OPTIONS: { key: DocType; label: string }[] = [
  // Load docs
  { key: 'pod', label: 'POD' },
  { key: 'bol', label: 'BOL' },
  { key: 'rate_con', label: 'Rate Con' },
  { key: 'invoice', label: 'Invoice' },

  // Carrier compliance docs
  { key: 'w9', label: 'W9' },
  { key: 'rate_agreement', label: 'Rate Agreement' },
  { key: 'insurance', label: 'Insurance' },

  { key: 'other', label: 'Other' },
];

const isDocType = (v: any): v is DocType => {
  let s = String(v ?? '').trim().toLowerCase();
  if (s === 'ratecon' || s === 'ratecon_pdf') s = 'rate_con';
  return TYPE_OPTIONS.some((o) => o.key === s);
};

export default function NewDocumentScreen() {
  const router = useRouter();

  // ✅ NEW: carrierId + optional type preselect
  const params = useLocalSearchParams<{
    loadId?: string;
    carrierId?: string;
    type?: string;
    returnTo?: string;
  }>();

  const loadId = useMemo(() => (params.loadId ? String(params.loadId) : undefined), [params.loadId]);
  const carrierId = useMemo(() => (params.carrierId ? String(params.carrierId) : undefined), [params.carrierId]);

  const [role, setRole] = useState<string | null>(null);
  const isCarrierUser = useMemo(() => {
    const r = String(role ?? '').toLowerCase();
    return r === 'carrier' || r === 'carrier_user';
  }, [role]);
  const isShipperUser = useMemo(() => {
    const r = String(role ?? '').toLowerCase();
    return r === 'shipper' || r === 'shipper_user';
  }, [role]);

  useEffect(() => {
    let cancelled = false;
    const hydrateRole = async () => {
      try {
        const { data: sessionData, error: sessionError } = await supabase.auth.getSession();
        if (sessionError) throw sessionError;
        const userId = sessionData.session?.user?.id;
        if (!userId) {
          if (!cancelled) setRole(null);
          return;
        }
        const { data: profile, error: profileError } = await supabase
          .from('profiles')
          .select('role')
          .eq('id', userId)
          .maybeSingle();
        if (profileError) throw profileError;
        if (!cancelled) setRole(String(profile?.role ?? '').toLowerCase());
      } catch (e) {
        console.error('hydrateRole error:', e);
        if (!cancelled) setRole(null);
      }
    };
    hydrateRole();
    return () => {
      cancelled = true;
    };
  }, []);

  // Carriers/Shippers must upload documents tied to a specific load.
  useEffect(() => {
    if (!role) return;
    if ((isCarrierUser || isShipperUser) && !loadId) {
      Alert.alert(
        'Select a load',
        'Carriers and shippers must upload documents from a specific load.',
        [{ text: 'OK', onPress: () => router.replace('/(tabs)/loads') }]
      );
    }
  }, [role, isCarrierUser, isShipperUser, loadId, router]);

  const preType = useMemo(() => (params.type ? String(params.type) : undefined), [params.type]);

  const [name, setName] = useState('');
  const [type, setType] = useState<DocType>('pod');
  const [notes, setNotes] = useState('');
  const [selectedFile, setSelectedFile] =
    useState<DocumentPicker.DocumentPickerAsset | null>(null);
  const [uploading, setUploading] = useState(false);

  // ✅ If the route provides ?type=w9 etc, auto-select it
  useEffect(() => {
    if (!preType) return;
    let t = String(preType).toLowerCase().trim();
    if (t === 'ratecon' || t === 'ratecon_pdf') t = 'rate_con';
    if (isDocType(t)) {
      setType(t as DocType);
    }
  }, [preType]);

  const handlePickFile = async () => {
    try {
      const result = await DocumentPicker.getDocumentAsync({
        copyToCacheDirectory: true,
        multiple: false,
      });

      if (result.canceled) return;

      const asset = result.assets?.[0];
      if (!asset) return;

      setSelectedFile(asset);
      if (!name && asset.name) {
        setName(asset.name);
      }
    } catch (err) {
      console.error('Error picking document', err);
      Alert.alert('Error', 'Could not open the file picker.');
    }
  };

  const handleSave = async () => {
    if (!selectedFile) {
      Alert.alert('Missing file', 'Please choose a file first.');
      return;
    }

    if (!name.trim()) {
      Alert.alert('Name required', 'Please give this document a name.');
      return;
    }

    // ✅ Guard: if neither loadId nor carrierId exists, this is still allowed (general docs)
    // but if you want to force attachment later we can.

    setUploading(true);

    try {
      // ✅ Ensure we have an authenticated user (required for Storage RLS)
      const { data: sessionData, error: sessionError } = await supabase.auth.getSession();
      if (sessionError) {
        console.error('getSession error:', sessionError);
      }
      const userId = sessionData?.session?.user?.id;

      if (!userId) {
        Alert.alert('Not authenticated', 'Please log in again.');
        setUploading(false);
        return;
      }
      const fileUri = selectedFile.uri;
      const fileName = selectedFile.name || 'document';

      const fileExt = fileName.includes('.') ? fileName.split('.').pop() : 'bin';

      const scope = carrierId
        ? `carriers/${carrierId}`
        : loadId
        ? `loads/${loadId}`
        : 'general';

      // ✅ Storage RLS requires first folder segment = auth.uid()
      const path = `${userId}/${scope}/${Date.now()}-${Math.random().toString(36).slice(2)}.${fileExt}`;

      const contentType =
        // @ts-ignore
        selectedFile.mimeType || 'application/octet-stream';

      const file = {
        uri: fileUri,
        name: fileName,
        type: contentType,
      } as any;

      const { error: uploadError } = await supabase.storage
        .from('documents')
        .upload(path, file, {
          cacheControl: '3600',
          upsert: false,
        });

      if (uploadError) {
        console.error('Upload error', uploadError);
        Alert.alert('Upload failed', 'Could not upload the file. Please try again.');
        setUploading(false);
        return;
      }

      // ✅ NEW: supports linking to load OR carrier
      const { error: insertError } = await supabase.from('documents').insert({
        name: name.trim(),
        type,
        bucket: 'documents',
        path, // main path field
        file_path: path, // your existing NOT NULL column
        mime_type: contentType,
        size_bytes: selectedFile.size ?? null,
        notes: notes.trim() || null,

        // links
        load_id: loadId ?? null,
        carrier_id: carrierId ?? null,
      });

      if (insertError) {
        console.error('Insert error', insertError);
        Alert.alert('Save failed', 'File uploaded but document record could not be saved.');
        setUploading(false);
        return;
      }

      setUploading(false);

      const returnTo = params.returnTo ? String(params.returnTo) : '';
      if (returnTo) {
        router.replace(returnTo as any);
      } else {
        router.back();
      }
    } catch (err) {
      console.error('Unexpected error', err);
      Alert.alert('Error', 'Something went wrong saving the document.');
      setUploading(false);
    }
  };

  const subtitle = carrierId
    ? 'This document will be linked to the selected carrier.'
    : loadId
    ? 'This document will be linked to the selected load.'
    : 'Upload PODs, BOLs, rate cons, invoices, carrier docs, and more.';

  return (
    <View style={styles.screen}>
      <AppHeader title="New Document" subtitle={subtitle} />

      <ScrollView
        style={styles.form}
        contentContainerStyle={styles.formContent}
        keyboardShouldPersistTaps="handled"
      >
        {/* Type selector */}
        <Text style={styles.label}>Document type</Text>
        <View style={styles.typeRow}>
          {TYPE_OPTIONS.map((option) => (
            <TouchableOpacity
              key={option.key}
              style={[
                styles.typeChip,
                type === option.key && styles.typeChipActive,
              ]}
              onPress={() => setType(option.key)}
            >
              <Text
                style={[
                  styles.typeChipText,
                  type === option.key && styles.typeChipTextActive,
                ]}
              >
                {option.label}
              </Text>
            </TouchableOpacity>
          ))}
        </View>

        {/* Name */}
        <Text style={styles.label}>Name</Text>
        <TextInput
          style={styles.input}
          placeholder="e.g. W9 – ABC Trucking"
          placeholderTextColor="#9ca3af"
          value={name}
          onChangeText={setName}
        />

        {/* Notes */}
        <Text style={styles.label}>Notes (optional)</Text>
        <TextInput
          style={[styles.input, styles.notesInput]}
          placeholder="Any notes you want to keep with this document."
          placeholderTextColor="#9ca3af"
          value={notes}
          onChangeText={setNotes}
          multiline
        />

        {/* File picker */}
        <Text style={styles.label}>File</Text>
        <TouchableOpacity style={styles.fileButton} onPress={handlePickFile}>
          <Text style={styles.fileButtonText}>
            {selectedFile ? selectedFile.name || 'Selected file' : 'Choose file'}
          </Text>
        </TouchableOpacity>

        {/* Save button */}
        <TouchableOpacity
          style={[styles.saveButton, uploading && styles.saveButtonDisabled]}
          onPress={handleSave}
          disabled={uploading}
        >
          {uploading ? (
            <ActivityIndicator color="#fff" />
          ) : (
            <Text style={styles.saveButtonText}>Save Document</Text>
          )}
        </TouchableOpacity>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: '#f5f5f7',
  },
  form: {
    flex: 1,
  },
  formContent: {
    paddingHorizontal: 16,
    paddingBottom: 32,
    paddingTop: 12,
  },
  label: {
    fontSize: 14,
    fontWeight: '500',
    marginBottom: 6,
    marginTop: 12,
  },
  input: {
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#d1d5db',
    backgroundColor: '#fff',
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
  },
  notesInput: {
    minHeight: 80,
    textAlignVertical: 'top',
  },
  typeRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    marginBottom: 4,
  },
  typeChip: {
    borderRadius: 999,
    borderWidth: 1,
    borderColor: '#000',
    paddingHorizontal: 14,
    paddingVertical: 6,
    marginRight: 8,
    marginBottom: 8,
    backgroundColor: '#fff',
  },
  typeChipActive: {
    backgroundColor: '#000',
  },
  typeChipText: {
    fontSize: 13,
    color: '#111827',
  },
  typeChipTextActive: {
    color: '#fff',
    fontWeight: '600',
  },
  fileButton: {
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#111827',
    backgroundColor: '#111827',
    paddingHorizontal: 16,
    paddingVertical: 12,
    marginTop: 4,
  },
  fileButtonText: {
    color: '#fff',
    fontWeight: '600',
    fontSize: 14,
    textAlign: 'center',
  },
  saveButton: {
    marginTop: 24,
    borderRadius: 999,
    backgroundColor: '#111827',
    paddingVertical: 14,
    alignItems: 'center',
  },
  saveButtonDisabled: {
    opacity: 0.6,
  },
  saveButtonText: {
    color: '#fff',
    fontWeight: '700',
    fontSize: 15,
  },
});
