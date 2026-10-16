/**
 * Attachments: camera, photo library and files. Images are resized (longest side ≤ 1600 px, JPEG 0.8)
 * before upload, like v1's prepareImage, so a 12 MP photo becomes ~300 KB.
 */
import * as DocumentPicker from 'expo-document-picker'
import { SaveFormat, ImageManipulator } from 'expo-image-manipulator'
import * as ImagePicker from 'expo-image-picker'
import { Alert, Linking } from 'react-native'
import type { UploadFile } from '@/api/transport'

export const MAX_IMAGE_SIDE = 1600
export const MAX_FILE_BYTES = 25 * 1024 * 1024

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`
  return `${(n / 1024 / 1024).toFixed(1)} MB`
}

/** Target size that fits within max×max, keeping the aspect ratio (never upscales). */
export function fitWithin(width: number, height: number, max = MAX_IMAGE_SIDE): { width: number; height: number } {
  if (width <= max && height <= max) return { width, height }
  const scale = max / Math.max(width, height)
  return { width: Math.round(width * scale), height: Math.round(height * scale) }
}

async function resize(asset: { uri: string; width: number; height: number; fileName?: string | null }): Promise<UploadFile> {
  const target = fitWithin(asset.width, asset.height)
  const ctx = ImageManipulator.manipulate(asset.uri)
  if (target.width !== asset.width) ctx.resize({ width: target.width })
  const image = await ctx.renderAsync()
  const result = await image.saveAsync({ compress: 0.8, format: SaveFormat.JPEG })
  const base = (asset.fileName ?? 'photo').replace(/\.[^.]+$/, '')
  let size = 0
  try {
    const { File } = require('expo-file-system') as typeof import('expo-file-system')
    size = new File(result.uri).size ?? 0
  } catch {
    size = 0
  }
  return { uri: result.uri, name: `${base}.jpg`, mime: 'image/jpeg', size, width: result.width, height: result.height }
}

function denied(what: string) {
  Alert.alert(`Allow ${what}`, `PocketMind needs access to your ${what} to attach it. You can allow it in Settings.`, [
    { text: 'Not now', style: 'cancel' },
    { text: 'Open Settings', onPress: () => void Linking.openSettings() },
  ])
}

export async function takePhoto(): Promise<UploadFile[]> {
  const perm = await ImagePicker.requestCameraPermissionsAsync()
  if (!perm.granted) {
    denied('camera')
    return []
  }
  const res = await ImagePicker.launchCameraAsync({ mediaTypes: ['images'], quality: 1 })
  if (res.canceled) return []
  return Promise.all(res.assets.map(resize))
}

export async function pickPhotos(): Promise<UploadFile[]> {
  // the iOS photo picker runs out of process and needs no library permission
  const res = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], allowsMultipleSelection: true, selectionLimit: 6, quality: 1 })
  if (res.canceled) return []
  return Promise.all(res.assets.map(resize))
}

export async function pickFiles(): Promise<{ files: UploadFile[]; skipped: string[] }> {
  const res = await DocumentPicker.getDocumentAsync({ type: ['application/pdf', 'text/*', 'application/json', 'text/csv', 'image/*', '*/*'], multiple: true, copyToCacheDirectory: true })
  if (res.canceled) return { files: [], skipped: [] }
  const files: UploadFile[] = []
  const skipped: string[] = []
  for (const a of res.assets) {
    if ((a.size ?? 0) > MAX_FILE_BYTES) {
      skipped.push(`${a.name} is larger than 25 MB`)
      continue
    }
    if (a.mimeType?.startsWith('image/')) {
      try {
        const { Image } = require('react-native') as typeof import('react-native')
        const dims = await new Promise<{ width: number; height: number }>((resolve, reject) => Image.getSize(a.uri, (width, height) => resolve({ width, height }), reject))
        files.push(await resize({ uri: a.uri, ...dims, fileName: a.name }))
        continue
      } catch {
        // fall through and send the original
      }
    }
    files.push({ uri: a.uri, name: a.name, mime: a.mimeType ?? 'application/octet-stream', size: a.size ?? 0 })
  }
  return { files, skipped }
}
