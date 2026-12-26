import { Image, type ImageProps } from 'expo-image'
import { useConnection } from '@/state/connection'

/** Loads a Brain file (`/v1/attachments/:id`) with the owner token, or a local/remote URL as-is. */
export function BrainImage({ url, ...rest }: Omit<ImageProps, 'source'> & { url: string }) {
  const client = useConnection((s) => s.client)
  const source = client ? client.fileSource(url) : { uri: url }
  return <Image source={source} contentFit="cover" transition={150} cachePolicy="memory-disk" accessibilityIgnoresInvertColors {...rest} />
}
