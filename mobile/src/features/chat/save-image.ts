import type { Attachment } from '@shared/protocol'
import { File, Paths } from 'expo-file-system'
import { Asset, requestPermissionsAsync } from 'expo-media-library'
import * as Sharing from 'expo-sharing'
import { getClient } from '@/state/connection'

/** Local copy of a Brain image (downloads with the owner token; local files are used as-is). */
export async function localCopy(image: Attachment): Promise<string> {
  const source = getClient().fileSource(image.url)
  if (source.uri.startsWith('file:')) return source.uri
  const ext = image.mime.includes('png') ? 'png' : image.mime.includes('webp') ? 'webp' : 'jpg'
  const target = new File(Paths.cache, `pm-${image.id}.${ext}`)
  if (target.exists) return target.uri
  const file = await File.downloadFileAsync(source.uri, target, { headers: source.headers })
  return file.uri
}

export async function saveToPhotos(image: Attachment): Promise<void> {
  const perm = await requestPermissionsAsync(true)
  if (!perm.granted) throw new Error('Allow PocketMind to add photos in Settings → Privacy → Photos.')
  await Asset.create(await localCopy(image))
}

export async function shareImage(image: Attachment): Promise<void> {
  const uri = await localCopy(image)
  await Sharing.shareAsync(uri, { mimeType: image.mime, UTI: image.mime.includes('png') ? 'public.png' : 'public.jpeg' })
}
