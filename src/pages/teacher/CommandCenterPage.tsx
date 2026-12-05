import { useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  Bell,
  ChevronLeft,
  ChevronRight,
  Pause,
  Play,
  Volume2,
  VolumeX,
} from 'lucide-react'
import { AppShell } from '../../components/layout/AppShell'
import { Button } from '../../components/ui/Button'
import { Card, CardContent } from '../../components/ui/Card'
import { ConnectionStatus } from '../../components/ui/ConnectionStatus'
import { TeamBadge } from '../../components/teams/TeamBadge'
import { DEFAULT_LESSON_STAGES } from '../../lib/lesson'
import { TEAM_ORDER, TEAM_THEMES, type TeamKey } from '../../lib/teams'
import { useSessionStore } from '../../store/sessionStore'
import {
  loadLatestTeacherSession,
  mapSessionRowToLocal,
  setActivityClosed,
  setSessionStage,
  startLesson,
  updateSessionStatus,
} from '../../services/sessions'
import { activityTypeForStage, stageTitle } from '../../lib/liveLesson'
import {
  LiveAssessmentWorkspace,
  type TeacherViewMode,
} from '../../components/teacher/LiveAssessmentWorkspace'
import { StudentLivePreview } from '../../components/teacher/StudentLivePreview'
import { useLiveMirror } from '../../hooks/useLiveMirror'
import { useSessionRealtime } from '../../hooks/useSessionRealtime'
import { useStageAcknowledgements } from '../../hooks/useStageAcknowledgements'
import { unlockAudio } from '../../lib/audio'
import { tryGetSupabase } from '../../lib/supabase'
import { ErrorBoundary } from '../../components/system/ErrorBoundary'
import { useCompletionBell } from '../../hooks/useCompletionBell'
import { setSectionLock } from '../../services/whiteboard'

export function CommandCenterPage() {
  return (
    <ErrorBoundary label="Command Center">
      <CommandCenterInner />
    </ErrorBoundary>
  )
}

function CommandCenterInner() {
  const navigate = useNavigate()
  const session = useSessionStore((s) => s.session)
  const setStage = useSessionStore((s) => s.setStage)
  const setSession = useSessionStore((s) => s.setSession)
  const [soundsEnabled, setSoundsEnabled] = useState(false)
  const [selectedTeam, setSelectedTeam] = useState(TEAM_ORDER[0])
  const [teacherViewMode, setTeacherViewMode] = useState<TeacherViewMode>('share')
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<string | null>(null)
  const [persistReady, setPersistReady] = useState(() => useSessionStore.persist.hasHydrated())
  const [hydrating, setHydrating] = useState(!session)

  const { syncStatus: sessionSync, refresh: resyncSession } = useSessionRealtime(session?.id)
  const { teams: liveTeams, syncStatus: mirrorSync } = useLiveMirror(session?.id)
  const { rows: ackRows, syncedCount, totalStudents } = useStageAcknowledgements(
    session?.id,
    session?.currentStage,
    session?.stageRevision,
  )
  const { latest: completionAlert, dismiss } = useCompletionBell(session?.id, soundsEnabled)
  const activityType = activityTypeForStage(session?.currentStage)
  const isAssessment =
    activityType === 'pre_assessment' || activityType === 'post_assessment'
  const isTeamStage =
    activityType === 'team_mission' ||
    activityType === 'team_whiteboard' ||
    activityType === 'clue_mystery'

  useEffect(() => {
    if (useSessionStore.persist.hasHydrated()) {
      setPersistReady(true)
      return
    }
    return useSessionStore.persist.onFinishHydration(() => setPersistReady(true))
  }, [])

  useEffect(() => {
    if (!persistReady) return
    if (session) {
      setHydrating(false)
      return
    }
    let cancelled = false
    setHydrating(true)
    void loadLatestTeacherSession()
      .then((latest) => {
        if (cancelled || !latest) return
        setSession(mapSessionRowToLocal(latest))
      })
      .catch(() => undefined)
      .finally(() => {
        if (!cancelled) setHydrating(false)
      })
    return () => {
      cancelled = true
    }
  }, [persistReady, session, setSession])

  const stageIndex = useMemo(() => {
    if (!session?.currentStage) return 0
    const idx = DEFAULT_LESSON_STAGES.findIndex((s) => s.id === session.currentStage)
    return idx >= 0 ? idx : 0
  }, [session?.currentStage])

  const joinedCount = useMemo(
    () => liveTeams.reduce((sum, t) => sum + t.memberNames.length, 0),
    [liveTeams],
  )

  if (!persistReady || !session) {
    return (
      <AppShell title="Teacher Live Classroom">
        <Card>
          <CardContent className="space-y-3 pt-5" data-testid="command-empty-state">
            <p>
              {!persistReady || hydrating
                ? 'Restoring your latest session…'
                : 'Create or resume a session from the Teacher Dashboard first.'}
            </p>
            {persistReady && !hydrating ? (
              <Button onClick={() => navigate('/teacher')} data-testid="command-go-dashboard">
                Go to Dashboard
              </Button>
            ) : null}
          </CardContent>
        </Card>
      </AppShell>
    )
  }

  async function moveStage(delta: number) {
    const next = DEFAULT_LESSON_STAGES[stageIndex + delta]
    if (!next || !session) return
    setBusy(true)
    setNote(null)
    try {
      const updated = await setSessionStage(session.id, next.id)
      const mapped = mapSessionRowToLocal(updated)
      setStage(next.id)
      setSession(mapped)
      setNote(`Students → ${next.title}`)
    } catch (err) {
      setNote(err instanceof Error ? err.message : 'Could not change stage')
    } finally {
      setBusy(false)
    }
  }

  async function handleStartLesson() {
    if (!session) return
    setBusy(true)
    setNote(null)
    try {
      const first = DEFAULT_LESSON_STAGES[0]?.id ?? 'secret_mission'
      const updated = await startLesson(session.id, first)
      setSession(mapSessionRowToLocal(updated))
      setNote('Lesson started')
    } catch (err) {
      setNote(err instanceof Error ? err.message : 'Could not start lesson')
    } finally {
      setBusy(false)
    }
  }

  async function togglePause() {
    if (!session) return
    const nextStatus = session.status === 'paused' ? 'active' : 'paused'
    setBusy(true)
    try {
      const updated = await updateSessionStatus(session.id, nextStatus)
      setSession({ ...session, ...mapSessionRowToLocal(updated) })
    } catch (err) {
      setNote(err instanceof Error ? err.message : 'Could not update status')
    } finally {
      setBusy(false)
    }
  }

  async function toggleActivityClosed() {
    if (!session) return
    setBusy(true)
    try {
      const next = !session.activityClosed
      const updated = await setActivityClosed(session.id, next)
      setSession(mapSessionRowToLocal(updated))
    } catch (err) {
      setNote(err instanceof Error ? err.message : 'Could not update activity lock')
    } finally {
      setBusy(false)
    }
  }

  async function acknowledgeSignal(signalId: string, response: string) {
    const supabase = tryGetSupabase()
    if (!supabase) return
    const { error } = await supabase
      .from('team_signals')
      .update({ teacher_response: response, responded_at: new Date().toISOString() })
      .eq('id', signalId)
    if (error) {
      setNote(error.message)
      return
    }
    setNote(`Responded: ${response}`)
  }

  async function lockTeamBoard(teamKey: TeamKey, locked: boolean) {
    if (!session) return
    try {
      await setSectionLock(session.id, teamKey, locked)
    } catch (err) {
      setNote(err instanceof Error ? err.message : 'Could not update lock')
    }
  }

  const syncBadge = (
    <ConnectionStatus
      status={
        sessionSync === 'live' && mirrorSync === 'live'
          ? 'live'
          : sessionSync === 'synchronizing' || mirrorSync === 'synchronizing'
            ? 'synchronizing'
            : sessionSync !== 'live'
              ? sessionSync
              : mirrorSync
      }
    />
  )

  const stageNav = (
    <div className="flex items-center gap-1">
      {session.status === 'waiting' || session.status === 'draft' ? (
        <Button size="sm" data-testid="start-lesson" disabled={busy} onClick={() => void handleStartLesson()}>
          <Play className="h-4 w-4" /> Start
        </Button>
      ) : null}
      <Button
        variant="ghost"
        size="sm"
        data-testid="stage-prev"
        aria-label="Previous stage"
        disabled={busy || stageIndex <= 0 || session.status === 'waiting'}
        onClick={() => void moveStage(-1)}
      >
        <ChevronLeft className="h-4 w-4" />
      </Button>
      <Button
        variant="ghost"
        size="sm"
        data-testid="stage-next"
        aria-label="Next stage"
        disabled={
          busy || stageIndex >= DEFAULT_LESSON_STAGES.length - 1 || session.status === 'waiting'
        }
        onClick={() => void moveStage(1)}
      >
        <ChevronRight className="h-4 w-4" />
      </Button>
    </div>
  )

  // ── Assessment: question + marks only (replaces entire stage chrome) ──
  if (isAssessment) {
    return (
      <div className="min-h-dvh">
        <AppShell
          title="Teacher Live Classroom"
          subtitle={`Code ${session.joinCode}`}
          showConnection={false}
          dense
          actions={
            <div className="flex items-center gap-2">
              {syncBadge}
              {stageNav}
            </div>
          }
        >
          <div data-testid="live-lesson-status" className="sr-only">
            {stageTitle(session.currentStage)}
          </div>
          <LiveAssessmentWorkspace
            sessionId={session.id}
            assessmentType={activityType === 'post_assessment' ? 'post' : 'pre'}
            viewMode={teacherViewMode}
            onViewModeChange={setTeacherViewMode}
            activityTitle={stageTitle(session.currentStage)}
          />
        </AppShell>
      </div>
    )
  }

  return (
    <div className="min-h-dvh">
      <AppShell
        title="Teacher Live Classroom"
        subtitle={`Code ${session.joinCode} · ${stageTitle(session.currentStage)}`}
        showConnection={false}
        actions={
          <div className="flex items-center gap-2">
            {syncBadge}
            {isTeamStage ? (
              <Button
                variant={soundsEnabled ? 'primary' : 'secondary'}
                size="sm"
                data-testid="enable-classroom-sounds"
                onClick={() => {
                  if (soundsEnabled) {
                    setSoundsEnabled(false)
                    return
                  }
                  unlockAudio()
                  setSoundsEnabled(true)
                }}
              >
                {soundsEnabled ? <Volume2 className="h-4 w-4" /> : <VolumeX className="h-4 w-4" />}
              </Button>
            ) : null}
            {stageNav}
            <Button variant="ghost" size="sm" disabled={busy} onClick={() => void togglePause()}>
              {session.status === 'paused' ? <Play className="h-4 w-4" /> : <Pause className="h-4 w-4" />}
            </Button>
            {isTeamStage ? (
              <Button
                variant="ghost"
                size="sm"
                data-testid="close-activity"
                disabled={busy || session.status === 'waiting'}
                onClick={() => void toggleActivityClosed()}
              >
                {session.activityClosed ? 'Open' : 'Close'}
              </Button>
            ) : null}
            <Button
              variant="ghost"
              size="sm"
              data-testid="resync-lesson"
              disabled={busy}
              onClick={() => void resyncSession()}
            >
              Resync
            </Button>
          </div>
        }
      >
        <div data-testid="live-lesson-status" className="mb-4">
          <p className="text-[22px] font-extrabold text-[var(--color-text-heading)]">
            {stageTitle(session.currentStage)}
          </p>
          <p className="text-sm text-[var(--color-text-secondary)]">
            Students {joinedCount}
            {totalStudents > 0 ? ` · Synced ${syncedCount}/${totalStudents}` : ''}
          </p>
        </div>

        {note ? (
          <p className="mb-4 rounded-[16px] bg-[var(--color-info-bg)] px-3 py-2 text-sm text-[#24577A]">
            {note}
          </p>
        ) : null}

        {completionAlert && isTeamStage ? (
          <div
            className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-[20px] border-4 border-[#E8C96A] bg-[#FFFDF8] px-4 py-3"
            data-testid="completion-alert"
            role="alert"
          >
            <div className="flex items-center gap-3">
              <Bell className="h-6 w-6 text-[#B08900]" />
              <p className="font-extrabold text-[var(--color-text-heading)]">
                {TEAM_THEMES[completionAlert.teamKey].name} completed the mission
              </p>
            </div>
            <Button size="sm" variant="ghost" onClick={dismiss}>
              Dismiss
            </Button>
          </div>
        ) : null}

        {isTeamStage ? (
          <div className="space-y-4">
            <p className="text-sm text-[var(--color-text-secondary)]">
              Same mission content is live for students. Watch their stickies and submitted work below.
            </p>
            <div className="grid gap-4 md:grid-cols-2" data-testid="live-mission-mirror">
              {TEAM_ORDER.map((teamKey) => {
                const team = TEAM_THEMES[teamKey]
                const Icon = team.icon
                const live = liveTeams.find((t) => t.teamKey === teamKey)
                return (
                  <div
                    key={teamKey}
                    className="rounded-[28px] border border-white/80 p-4 text-left shadow-[var(--shadow-card)]"
                    style={{
                      background: team.background,
                      boxShadow: live?.completedAt
                        ? '0 0 0 4px #E8C96A'
                        : live?.signal
                          ? '0 0 0 4px #F0C674'
                          : undefined,
                    }}
                  >
                    <button
                      type="button"
                      className="w-full text-left"
                      onClick={() => setSelectedTeam(teamKey)}
                    >
                      <div className="mb-3 flex items-center justify-between">
                        <TeamBadge teamKey={teamKey} />
                        <Bell className="h-4 w-4" style={{ color: team.accent }} />
                      </div>
                      <div className="mb-2 inline-flex h-10 w-10 items-center justify-center rounded-2xl bg-white/80">
                        <Icon className="h-5 w-5" style={{ color: team.accent }} />
                      </div>
                      <p className="font-bold text-[var(--color-text-heading)]">{team.mission}</p>
                      <p className="mt-1 text-sm text-[var(--color-text-secondary)]">
                        {(live?.memberNames ?? []).join(', ') || 'No students yet'}
                        {live?.whiteboardLocked ? ' · Locked' : ''}
                      </p>
                    </button>

                    {live?.submission?.content ? (
                      <div className="mt-3 rounded-[16px] bg-white/90 p-3">
                        <p className="text-[11px] font-bold uppercase tracking-[0.08em] text-[var(--color-text-muted)]">
                          Submitted answer
                        </p>
                        <p
                          className="mt-1 break-words text-sm font-semibold text-[var(--color-text-heading)]"
                          data-testid="mirror-submission"
                        >
                          {String(
                            (live.submission.content as { text?: string }).text ??
                              JSON.stringify(live.submission.content),
                          )}
                        </p>
                      </div>
                    ) : (
                      <p className="mt-3 text-xs text-[var(--color-text-muted)]">
                        Waiting for mission submission…
                      </p>
                    )}

                    <div className="mt-3 max-h-44 space-y-1 overflow-y-auto rounded-[16px] bg-white/90 p-2">
                      {(live?.boardItems ?? []).length === 0 ? (
                        <p className="text-xs text-[var(--color-text-muted)]">Waiting for stickies…</p>
                      ) : (
                        (live?.boardItems ?? []).map((item) => (
                          <p
                            key={item.id}
                            className="rounded-[10px] bg-[#FFF3BF] px-2 py-1 text-xs font-medium text-[var(--color-text-heading)]"
                            data-testid="mirror-sticky"
                          >
                            {item.text || '(empty)'}
                          </p>
                        ))
                      )}
                    </div>

                    {live?.signal && !live.signal.teacher_response ? (
                      <div className="mt-2 flex flex-wrap gap-1">
                        {['Acknowledge', 'I Am Coming', 'Please Wait', 'Grant Extra Time'].map(
                          (label) => (
                            <button
                              key={label}
                              type="button"
                              className="rounded-full bg-white px-2 py-0.5 text-[10px] font-bold"
                              onClick={() => void acknowledgeSignal(live.signal!.id, label)}
                            >
                              {label}
                            </button>
                          ),
                        )}
                      </div>
                    ) : null}

                    <div className="mt-3">
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => void lockTeamBoard(teamKey, !(live?.whiteboardLocked))}
                      >
                        {live?.whiteboardLocked ? 'Unlock board' : 'Lock board'}
                      </Button>
                    </div>
                  </div>
                )
              })}
            </div>
            <Button disabled={busy} onClick={() => void moveStage(1)}>
              Send next activity <ChevronRight className="h-4 w-4" />
            </Button>
          </div>
        ) : (
          <div className="space-y-4">
            <StudentLivePreview
              stage={session.currentStage}
              stageRevision={session.stageRevision}
              questionIndex={session.questionIndex ?? 0}
              focusAck={ackRows[0] ?? null}
              teamKey={selectedTeam}
            />
            <Button
              data-testid="stage-advance"
              disabled={busy || stageIndex >= DEFAULT_LESSON_STAGES.length - 1}
              onClick={() => void moveStage(1)}
            >
              Send to students <ChevronRight className="h-4 w-4" />
            </Button>
          </div>
        )}
      </AppShell>
    </div>
  )
}
