/** youtube.com / youtu.be links are added as kind 'youtube' (the Brain fetches the transcript). */
export function isYouTube(url: string): boolean {
  return /^(https?:\/\/)?(www\.|m\.)?(youtube\.com|youtu\.be)\//i.test(url)
}
