// components/AppHeader.tsx
import { useRouter } from 'expo-router';
import React, { useEffect, useRef } from 'react';
import {
  Alert,
  Animated,
  SafeAreaView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { supabase } from '../lib/supabase';

type AppHeaderProps = {
  title: string;
  subtitle?: string;
  primaryActionLabel?: string;
  onPrimaryActionPress?: () => void;
  secondaryActionLabel?: string;
  onSecondaryActionPress?: () => void;
  showSearch?: boolean;
  searchPlaceholder?: string;
  searchValue?: string;
  onChangeSearch?: (text: string) => void;
  showSignOut?: boolean;
  signOutRedirectTo?: string;
};

export const AppHeader: React.FC<AppHeaderProps> = ({
  title,
  subtitle,
  primaryActionLabel,
  onPrimaryActionPress,
  secondaryActionLabel,
  onSecondaryActionPress,
  showSearch,
  searchPlaceholder,
  searchValue,
  onChangeSearch,
  showSignOut = true,
  signOutRedirectTo = '/login',
}) => {
  const router = useRouter();
  const anim = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    Animated.timing(anim, {
      toValue: 1,
      duration: 250,
      useNativeDriver: true,
    }).start();
  }, [anim]);

  const translateY = anim.interpolate({
    inputRange: [0, 1],
    outputRange: [-8, 0],
  });

  const opacity = anim;

  const onSignOut = async () => {
    try {
      const { error } = await supabase.auth.signOut();
      if (error) throw error;
      router.replace(signOutRedirectTo as any);
    } catch (e: any) {
      Alert.alert('Sign out failed', e?.message ?? 'Unable to sign out.');
    }
  };

  return (
    <SafeAreaView style={styles.safeArea}>
      <Animated.View
        style={[
          styles.container,
          { transform: [{ translateY }], opacity },
        ]}
      >
        <View style={styles.topRow}>
          <View style={{ flexShrink: 1 }}>
            <Text style={styles.title} numberOfLines={1}>{title}</Text>
            {subtitle ? <Text style={styles.subtitle}>{subtitle}</Text> : null}
          </View>

          <View style={styles.rightRow}>
            {(primaryActionLabel || secondaryActionLabel) && (
              <View style={styles.actionsRow}>
                {secondaryActionLabel && (
                  <TouchableOpacity
                    onPress={onSecondaryActionPress}
                    style={styles.secondaryButton}
                  >
                    <Text style={styles.secondaryButtonText}>
                      {secondaryActionLabel}
                    </Text>
                  </TouchableOpacity>
                )}
                {primaryActionLabel && (
                  <TouchableOpacity
                    onPress={onPrimaryActionPress}
                    style={styles.primaryButton}
                  >
                    <Text style={styles.primaryButtonText}>
                      {primaryActionLabel}
                    </Text>
                  </TouchableOpacity>
                )}
              </View>
            )}

            {showSignOut && (
              <TouchableOpacity onPress={onSignOut} style={styles.signOutBtn}>
                <Text style={styles.signOutText}>Log out</Text>
              </TouchableOpacity>
            )}
          </View>
        </View>

        {showSearch && (
          <TextInput
            style={styles.searchInput}
            placeholder={searchPlaceholder}
            value={searchValue}
            onChangeText={onChangeSearch}
            placeholderTextColor="#8e8e93"
          />
        )}
      </Animated.View>
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  safeArea: { backgroundColor: '#f5f5f7' },
  container: {
    paddingTop: 4,
    paddingHorizontal: 16,
    paddingBottom: 10,
    backgroundColor: '#f5f5f7',
    borderBottomWidth: 0.5,
    borderColor: '#d2d2d7',
  },
  topRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  rightRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginLeft: 10,
  },
  title: { fontSize: 24, fontWeight: '700' },
  subtitle: { fontSize: 13, color: '#6e6e73', marginTop: 2 },
  actionsRow: { flexDirection: 'row', alignItems: 'center', marginLeft: 8 },
  secondaryButton: {
    borderRadius: 999,
    borderWidth: 1,
    borderColor: '#000',
    paddingHorizontal: 12,
    paddingVertical: 6,
    marginRight: 8,
  },
  secondaryButtonText: { fontSize: 12, fontWeight: '500' },
  primaryButton: {
    borderRadius: 999,
    backgroundColor: '#000',
    paddingHorizontal: 14,
    paddingVertical: 7,
  },
  primaryButtonText: { fontSize: 13, fontWeight: '600', color: '#fff' },
  signOutBtn: {
    marginLeft: 10,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: '#d2d2d7',
    backgroundColor: '#fff',
    paddingHorizontal: 12,
    paddingVertical: 7,
  },
  signOutText: { fontSize: 12, fontWeight: '800', color: '#111827' },
  searchInput: {
    marginTop: 10,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: '#c7c7cc',
    backgroundColor: '#ffffff',
    paddingHorizontal: 14,
    paddingVertical: 8,
    fontSize: 14,
  },
});
