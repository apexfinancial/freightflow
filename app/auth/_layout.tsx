// app/(auth)/_layout.tsx
import { Stack } from 'expo-router';
import React from 'react';

export default function AuthLayout() {
  return (
    <Stack
      screenOptions={{
        headerShown: false,
        animation: 'fade',
      }}
    >
      {/* NOTE: login and sign-up are at /app/login.tsx and /app/sign-up.tsx */}
      <Stack.Screen name="claim-code" />
    </Stack>
  );
}
