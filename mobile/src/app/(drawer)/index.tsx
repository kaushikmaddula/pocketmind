import { Redirect } from 'expo-router'

/** The app opens on a new chat (like v1's "/"). */
export default function Index() {
  return <Redirect href={{ pathname: '/c/[id]', params: { id: 'new' } }} />
}
