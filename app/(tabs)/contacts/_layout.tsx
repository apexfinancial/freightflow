// app/(tabs)/contacts/_layout.tsx
import { Stack } from 'expo-router';
import React from 'react';

export default function ContactsLayout() {
  return (
    <Stack
      screenOptions={{
        headerShown: true,
        title: 'Contacts',
      }}
    />
  );
}
