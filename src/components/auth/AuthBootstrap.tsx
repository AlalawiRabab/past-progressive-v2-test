import { useEffect } from 'react'
import { tryGetSupabase } from '../../lib/supabase'
import { restoreStudentMembership } from '../../services/studentSession'
import { useSessionStore } from '../../store/sessionStore'

/**
 * Restores teacher or student local session from Supabase Auth + DB membership.
 * Students: never treat zustand alone as SSOT — re-bind to session_participants.
 */
export function AuthBootstrap() {
  const setParticipant = useSessionStore((s) => s.setParticipant)
  const setSession = useSessionStore((s) => s.setSession)

  useEffect(() => {
    const supabase = tryGetSupabase()
    if (!supabase) return

    let cancelled = false

    async function hydrateFromAuth() {
      const { data: sessionData } = await supabase!.auth.getSession()
      const user = sessionData.session?.user
      if (cancelled) return

      // Stale zustand teacher/student must not outlive a missing Supabase session.
      if (!user) {
        const local = useSessionStore.getState().participant
        if (local?.role === 'teacher') {
          useSessionStore.getState().clearLocalSession()
        }
        return
      }

      const { data: profile } = await supabase!
        .from('profiles')
        .select('role, display_name')
        .eq('id', user.id)
        .maybeSingle()

      if (cancelled) return

      if (profile?.role === 'teacher') {
        setParticipant({
          id: user.id,
          displayName: profile.display_name ?? user.email ?? 'Teacher',
          role: 'teacher',
        })
        return
      }

      // Student / observer anonymous users have no teacher profile row.
      if (useSessionStore.getState().participant?.role === 'teacher') return

      const restored = await restoreStudentMembership(user.id)
      if (cancelled || !restored) return
      setSession(restored.session)
      setParticipant(restored.participant)
    }

    void hydrateFromAuth()

    const { data: sub } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === 'SIGNED_OUT' || !session?.user) {
        const local = useSessionStore.getState().participant
        if (local?.role === 'teacher') {
          useSessionStore.getState().clearLocalSession()
        }
        return
      }
      void hydrateFromAuth()
    })

    return () => {
      cancelled = true
      sub.subscription.unsubscribe()
    }
  }, [setParticipant, setSession])

  return null
}
