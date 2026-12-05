import { useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import {
  LayoutDashboard,
  MonitorPlay,
  Presentation,
  QrCode,
  Settings,
  Users,
  ClipboardCheck,
} from 'lucide-react'
import { AppShell } from '../../components/layout/AppShell'
import { Button } from '../../components/ui/Button'
import { Card, CardContent, CardHeader, CardTitle } from '../../components/ui/Card'
import { DEFAULT_LESSON_STAGES, DEFAULT_SCHOOL_META } from '../../lib/lesson'
import { isSupabaseConfigured, tryGetSupabase } from '../../lib/supabase'
import { useSessionStore } from '../../store/sessionStore'
import { createLessonSession, loadLatestTeacherSession } from '../../services/sessions'
import type { LessonStageId } from '../../lib/lesson'

const navItems = [
  { to: '/teacher/command', label: 'Live Command Center', icon: MonitorPlay },
  { to: '/teacher/mirror', label: 'Live Mission Mirror', icon: LayoutDashboard },
  { to: '/teacher/whiteboard', label: 'Live Whiteboard', icon: ClipboardCheck },
  { to: '/teacher/presentation', label: 'Presentation Mode', icon: Presentation },
  { to: '/teacher/observers', label: 'Observer Evaluation', icon: QrCode },
  { to: '/teacher/students', label: 'Students & Teams', icon: Users },
  { to: '/teacher/content-studio', label: 'Lesson Content Studio', icon: Settings },
]

export function TeacherDashboardPage() {
  const navigate = useNavigate()
  const participant = useSessionStore((s) => s.participant)
  const session = useSessionStore((s) => s.session)
  const setSession = useSessionStore((s) => s.setSession)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    async function guard() {
      if (!participant || participant.role !== 'teacher') {
        navigate('/teacher/login')
        return
      }
      const supabase = tryGetSupabase()
      if (!supabase) return
      const { data } = await supabase.auth.getSession()
      if (cancelled) return
      if (!data.session?.user) {
        useSessionStore.getState().clearLocalSession()
        navigate('/teacher/login')
      }
    }
    void guard()
    return () => {
      cancelled = true
    }
  }, [participant, navigate])

  useEffect(() => {
    if (!participant || participant.role !== 'teacher' || session) return
    void loadLatestTeacherSession()
      .then((latest) => {
        if (!latest) return
        setSession({
          id: latest.id,
          joinCode: latest.join_code,
          title: latest.title,
          status: latest.status,
          paceMode: latest.pace_mode,
          currentStage: latest.current_stage as LessonStageId,
          teacherName: participant.displayName,
        })
      })
      .catch(() => undefined)
  }, [participant, session, setSession])

  async function handleCreateSession() {
    if (!isSupabaseConfigured) {
      setMessage('Configure Supabase before creating a live session.')
      return
    }
    setBusy(true)
    setMessage(null)
    try {
      const created = await createLessonSession({
        title: DEFAULT_SCHOOL_META.lessonTitle,
        durationMinutes: DEFAULT_SCHOOL_META.lessonDurationMinutes,
      })
      setSession({
        id: created.id,
        joinCode: created.join_code,
        title: created.title,
        status: created.status,
        paceMode: created.pace_mode,
        currentStage: created.current_stage as never,
        teacherName: participant?.displayName,
      })
      setMessage(`Session created. Join code: ${created.join_code}`)
    } catch (err) {
      setMessage(err instanceof Error ? err.message : 'Failed to create session')
    } finally {
      setBusy(false)
    }
  }

  async function handleSignOut() {
    const supabase = tryGetSupabase()
    if (supabase) await supabase.auth.signOut()
    useSessionStore.getState().clearLocalSession()
    navigate('/teacher/login')
  }

  return (
    <AppShell
      title="Teacher Control Center"
      subtitle={session ? `Code ${session.joinCode} · ${session.title}` : 'No active session'}
      actions={
        <Button variant="secondary" size="sm" onClick={handleSignOut}>
          Sign out
        </Button>
      }
    >
      <div className="grid gap-6 lg:grid-cols-[1.2fr_0.8fr]">
        <Card>
          <CardHeader>
            <CardTitle>Quick Start</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <p className="text-sm text-[var(--color-text-secondary)]">
              Create a session, share the join code with students, then open the Live Classroom
              Command Center for Microsoft Teams.
            </p>
            <div className="flex flex-wrap gap-3">
              <Button onClick={handleCreateSession} disabled={busy}>
                {busy ? 'Creating…' : 'Create New Session'}
              </Button>
              <Button
                variant="secondary"
                disabled={!session}
                onClick={() => navigate('/teacher/command')}
              >
                Open Command Center
              </Button>
            </div>
            {message ? (
              <p className="rounded-[16px] bg-[var(--color-info-bg)] px-3 py-2 text-sm text-[#24577A]">
                {message}
              </p>
            ) : null}
            {session ? (
              <div className="rounded-[20px] bg-[var(--color-lavender-mist)] p-4">
                <p className="text-sm font-bold text-[var(--color-text-heading)]">Active Session</p>
                <p className="mt-1 text-3xl font-extrabold tracking-[0.2em] text-[#8062B9]">
                  {session.joinCode}
                </p>
                <p className="mt-2 text-sm text-[var(--color-text-secondary)]">
                  Stage: {session.currentStage.replaceAll('_', ' ')} · Status: {session.status}
                </p>
              </div>
            ) : null}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Lesson Timeline</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2">
            {DEFAULT_LESSON_STAGES.map((stage) => (
              <div
                key={stage.id}
                className="flex items-center justify-between rounded-[16px] bg-[var(--color-cream)] px-3 py-2 text-sm"
              >
                <span className="font-semibold text-[var(--color-text-heading)]">
                  {stage.order}. {stage.title}
                </span>
                <span className="text-[var(--color-text-muted)]">{stage.defaultMinutes} min</span>
              </div>
            ))}
          </CardContent>
        </Card>
      </div>

      <section className="mt-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        {navItems.map((item) => {
          const Icon = item.icon
          return (
            <Link key={item.to} to={item.to}>
              <Card className="h-full transition hover:-translate-y-0.5 hover:shadow-[var(--shadow-soft)]">
                <CardContent className="flex items-center gap-3 pt-5">
                  <span className="inline-flex h-11 w-11 items-center justify-center rounded-2xl bg-[var(--color-powder-blue)]">
                    <Icon className="h-5 w-5 text-[#407DAA]" />
                  </span>
                  <span className="font-bold text-[var(--color-text-heading)]">{item.label}</span>
                </CardContent>
              </Card>
            </Link>
          )
        })}
      </section>
    </AppShell>
  )
}
