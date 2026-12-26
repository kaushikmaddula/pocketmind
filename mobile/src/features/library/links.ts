/** youtube.com / youtu.be links are added as kind 'youtube' (Exa reads any public page text). */
export function isYouTube(url: string): boolean {
  return /^(https?:\/\/)?(www\.|m\.)?(youtube\.com|youtu\.be)\//i.test(url)
}
