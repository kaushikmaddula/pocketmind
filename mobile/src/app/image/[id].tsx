import * as Haptics from 'expo-haptics'
import { router, useLocalSearchParams } from 'expo-router'
import { useState } from 'react'
import { ScrollView, useWindowDimensions, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { BrainImage } from '@/components/brain-image'
import { IconButton } from '@/components/button'
import { AppText } from '@/components/text'
import { toast } from '@/components/toast'
import { saveToPhotos, shareImage } from '@/features/chat/save-image'
import { useViewer } from '@/features/chat/viewer-store'

/** Full-screen image viewer: pinch to zoom, save to Photos, share. */
export default function ImageViewer() {
  const { id } = useLocalSearchParams<{ id: string }>()
  const image = useViewer((s) => (id ? s.images[id] : undefined))
  const insets = useSafeAreaInsets()
  const { width, height } = useWindowDimensions()
  const [busy, setBusy] = useState<'save' | 'share' | null>(null)

  const run = async (kind: 'save' | 'share') => {
    if (!image) return
    setBusy(kind)
    try {
      if (kind === 'save') {
        await saveToPhotos(image)
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success)
        toast('Saved to Photos', 'success')
      } else await shareImage(image)
    } catch (err) {
      toast(err instanceof Error ? err.message : "Couldn't do that", 'error')
    } finally {
      setBusy(null)
    }
  }

  return (
    <View style={{ flex: 1, backgroundColor: '#000000' }}>
      {image ? (
        <ScrollView maximumZoomScale={4} minimumZoomScale={1} centerContent bouncesZoom showsHorizontalScrollIndicator={false} showsVerticalScrollIndicator={false} contentContainerStyle={{ width, height, alignItems: 'center', justifyContent: 'center' }}>
          <BrainImage url={image.url} contentFit="contain" style={{ width, height: height - insets.top - insets.bottom }} accessibilityLabel={image.name} />
        </ScrollView>
      ) : (
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
          <AppText style={{ color: '#ffffff' }}>This image isn’t available any more.</AppText>
        </View>
      )}
      <View style={{ position: 'absolute', top: insets.top + 4, left: 8, right: 8, flexDirection: 'row', justifyContent: 'space-between' }}>
        <IconButton label="Close" icon="xmark" color="#ffffff" style={{ backgroundColor: 'rgba(0,0,0,0.45)' }} onPress={() => router.back()} />
        {image ? (
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <IconButton label="Save to Photos" icon="square.and.arrow.down" color="#ffffff" disabled={!!busy} style={{ backgroundColor: 'rgba(0,0,0,0.45)' }} onPress={() => void run('save')} />
            <IconButton label="Share" icon="square.and.arrow.up" color="#ffffff" disabled={!!busy} style={{ backgroundColor: 'rgba(0,0,0,0.45)' }} onPress={() => void run('share')} />
          </View>
        ) : null}
      </View>
    </View>
  )
}
