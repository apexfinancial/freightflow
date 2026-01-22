// app/_layout.tsx
import { Stack } from 'expo-router';

export default function RootLayout() {
  return (
    <Stack screenOptions={{ headerShown: false }} initialRouteName="boot">
      <Stack.Screen name="boot" />
      <Stack.Screen name="index" />
      <Stack.Screen name="login" />
      <Stack.Screen name="sign-up" />
      <Stack.Screen name="forgot-password" />
      <Stack.Screen name="profile" />
      <Stack.Screen name="auth" />

      {/* Role / group stacks */}
      <Stack.Screen name="(tabs)" />
      <Stack.Screen name="(carrier)" />
      <Stack.Screen name="(shipper)" />

      {/* Legacy path kept to avoid breaking older links */}
      <Stack.Screen name="shipper" />
    </Stack>
  );
}
