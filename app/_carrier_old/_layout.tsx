import { Stack } from 'expo-router';

export default function CarrierLayout() {
  return (
    <Stack screenOptions={{ headerShown: false }}>
      {/* screens under app/(carrier)/... will render here */}
    </Stack>
  );
}
