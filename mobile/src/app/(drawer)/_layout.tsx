import { Drawer } from 'expo-router/drawer'
import { useWindowDimensions } from 'react-native'
import { HistoryDrawer } from '@/features/history/history-drawer'
import { useTheme } from '@/theme'

/** Chats live in a left drawer over the chat screen (v1's slide-over history). */
export default function DrawerLayout() {
  const { c } = useTheme()
  const { width } = useWindowDimensions()
  return (
    <Drawer
      drawerContent={(props) => <HistoryDrawer navigation={props.navigation} />}
      screenOptions={{
        headerShown: false,
        drawerType: 'front',
        overlayColor: c.overlay,
        swipeEdgeWidth: 40,
        drawerStyle: { width: Math.min(352, width * 0.86), backgroundColor: c.surface },
      }}
    >
      <Drawer.Screen name="index" options={{ title: 'PocketMind' }} />
      <Drawer.Screen name="c/[id]" options={{ title: 'Chat' }} />
    </Drawer>
  )
}
