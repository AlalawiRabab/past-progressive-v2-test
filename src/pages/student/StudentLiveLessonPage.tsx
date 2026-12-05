import { useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { AppShell } from '../../components/layout/AppShell'
import { Button } from '../../components/ui/Button'
import { Card, CardContent, CardHeader, CardTitle } from '../../components/ui/Card'
import { ConnectionStatus } from '../../components/ui/ConnectionStatus'
import { TeamBadge } from '../../components/teams/TeamBadge'
import { MissionBell } from '../../components/missions/MissionBell'
import { TeamDiscussionPanel } from '../../components/missions/TeamDiscussionPanel'
import { TeamSignalsBar } from '../../components/missions/TeamSignalsBar'
import { TimeMachine } from '../../components/lesson/TimeMachine'
import { GrammarCode } from '../../components/lesson/GrammarCode'
import { GrammarTransformer } from '../../components/lesson/GrammarTransformer'
import { CrackTheCase } from '../../components/lesson/CrackTheCase'
import { LearningObjectives } from '../../components/lesson/LearningObjectives'
import { QuestionRenderer } from '../../components/assessment/QuestionRenderer'
import { DEFAULT_SCHOOL_META } from '../../lib/lesson'
import { PRE_POST_QUESTIONS } from '../../lib/assessmentBank'
import { activityTypeForStage, stageTitle } from '../../lib/liveLesson'
import { TEAM_THEMES } from '../../lib/teams'
import { useSessionRealtime } from '../../hooks/useSessionRealtime'
import { useTimersRealtime } from '../../hooks/useTimersRealtime'
import { useWhiteboardRealtime } from '../../hooks/useWhiteboardRealtime'
import { useSessionStore } from '../../store/sessionStore'
import { saveAnswerProgress, startAttempt, submitAttempt } from '../../services/assessments'
import { acknowledgeStage } from '../../services/stageAck'
import { formatTimer } from '../../services/timers'
import { tryGetSupabase } from '../../lib/supabase'

/**
 * Teacher-led student surface: renders ONLY the activity for the current shared stage.
 * No independent stage navigation.
 */
export function StudentLiveLessonPage() {
  const navigate = useNavigate()
  const session = useSessionStore((s) => s.session)
  const participant = useSessionStore((s) => s.participant)
  const { syncStatus } = useSessionRealtime(session?.id)
  const { timers } = useTimersRealtime(session?.id)

  useEffect(() => {
    if (!session || !participant || participant.role !== 'student') {
      navigate('/student/join', { replace: true })
      return
    }
    if (session.status === 'waiting' || session.status === 'draft') {
      navigate('/student/lobby', { replace: true })
    }
  }, [session, participant, navigate])

  // Acknowledge rendered stage so teacher can see real sync (requires APPLY_009).
  useEffect(() => {
    if (!session || !participant || participant.role !== 'student') return
    if (session.status !== 'active') return
    void acknowledgeStage({
      participantId: participant.id,
      stage: session.currentStage,
      stageRevision: session.stageRevision ?? 0,
      activity: activityTypeForStage(session.currentStage),
    })
  }, [
    session?.id,
    session?.currentStage,
    session?.stageRevision,
    session?.status,
    participant?.id,
    participant?.role,
    session,
    participant,
  ])

  if (!session || !participant?.teamKey) return null

  if (session.status === 'paused') {
    return (
      <AppShell title="Lesson Paused" subtitle="Please wait for your teacher">
        <Card>
          <CardContent className="space-y-2 pt-5 text-center">
            <p className="text-lg font-bold">Your teacher paused the lesson.</p>
            <p className="text-sm text-[var(--color-text-secondary)]">Stay on this page.</p>
            <ConnectionStatus status={syncStatus} />
          </CardContent>
        </Card>
      </AppShell>
    )
  }

  const team = TEAM_THEMES[participant.teamKey]
  const activity = activityTypeForStage(session.currentStage)
  const teamTimer = timers.find((t) => t.scope === 'team' && t.team_key === participant.teamKey)
  const closed = Boolean(session.activityClosed)

  return (
    <AppShell
      title={stageTitle(session.currentStage)}
      subtitle={`${team.name} · ${session.joinCode}`}
      actions={
        <div className="flex max-w-[55vw] flex-wrap items-center justify-end gap-2">
          <ConnectionStatus status={syncStatus} />
          <TeamBadge teamKey={participant.teamKey} compact />
        </div>
      }
    >
      <div className="mx-auto w-full max-w-3xl space-y-4 overflow-x-clip">
        <div
          className="rounded-[24px] border border-white p-4 shadow-[var(--shadow-card)]"
          style={{ background: team.background }}
          data-testid="live-activity-banner"
        >
          <h2 className="break-words text-2xl font-extrabold text-[var(--color-text-heading)]">
            {stageTitle(session.currentStage)}
          </h2>
          <p className="mt-1 text-sm text-[var(--color-text-secondary)]">
            Answer here — your teacher sees your work live.
          </p>
          {teamTimer ? (
            <p className="mt-2 text-lg font-extrabold" style={{ color: team.accent }}>
              Timer {formatTimer(teamTimer.remaining)}
            </p>
          ) : null}
        </div>

        {closed ? (
          <Card>
            <CardContent className="pt-5 text-sm font-semibold text-[#7A5B00]">
              This activity is closed by your teacher. Your saved work is kept.
            </CardContent>
          </Card>
        ) : null}

        <div key={`${session.currentStage}-${session.stageRevision ?? 0}`} data-testid="live-activity-body">
          {activity === 'story' ? <StoryActivity /> : null}
          {activity === 'pre_assessment' ? <AssessmentEmbed type="pre" /> : null}
          {activity === 'grammar' && session.currentStage === 'time_machine' ? <TimeMachine /> : null}
          {activity === 'grammar' && session.currentStage === 'grammar_code' ? <GrammarCode /> : null}
          {activity === 'grammar' && session.currentStage === 'grammar_transformer' ? (
            <GrammarTransformer />
          ) : null}
          {activity === 'team_mission' ? (
            <TeamMissionActivity closed={closed} />
          ) : null}
          {activity === 'team_whiteboard' ? <TeamWhiteboardActivity closed={closed} /> : null}
          {activity === 'clue_mystery' ? <CrackTheCase sessionId={session.id} /> : null}
          {activity === 'post_assessment' ? <AssessmentEmbed type="post" /> : null}
          {activity === 'self_assessment' ? <PassportEmbed /> : null}
          {activity === 'celebration' ? (
            <Card>
              <CardHeader>
                <CardTitle>Celebration</CardTitle>
              </CardHeader>
              <CardContent>
                <p>Great work, detectives! Wait for your teacher&apos;s awards.</p>
              </CardContent>
            </Card>
          ) : null}
        </div>
      </div>
    </AppShell>
  )
}

function StoryActivity() {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Story Introduction</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        <p className="whitespace-pre-line break-words text-[var(--color-text-primary)]">
          {DEFAULT_SCHOOL_META.openingMessage}
        </p>
        <details className="rounded-[16px] bg-[var(--color-cream)] p-3 text-sm">
          <summary className="cursor-pointer font-semibold">Learning objectives (optional)</summary>
          <div className="mt-2">
            <LearningObjectives />
          </div>
        </details>
      </CardContent>
    </Card>
  )
}

function AssessmentEmbed({ type }: { type: 'pre' | 'post' }) {
  const session = useSessionStore((s) => s.session)
  const participant = useSessionStore((s) => s.participant)
  const closed = Boolean(session?.activityClosed)
  const questionIndex = Math.min(
    Math.max(0, session?.questionIndex ?? 0),
    PRE_POST_QUESTIONS.length - 1,
  )
  const question = PRE_POST_QUESTIONS[questionIndex]
  const [answers, setAnswers] = useState<Record<string, string>>({})
  const [attemptId, setAttemptId] = useState<string | null>(null)
  const [saveStatus, setSaveStatus] = useState<string | null>(null)
  const [result, setResult] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  async function ensureAttempt() {
    if (!session || !participant || attemptId) return attemptId
    const attempt = await startAttempt({
      sessionId: session.id,
      participantId: participant.id,
      assessmentType: type,
    })
    setAttemptId(attempt.id as string)
    return attempt.id as string
  }

  async function onAnswerChange(value: string) {
    if (!session || !participant || closed) return
    setAnswers((prev) => ({ ...prev, [question.id]: value }))
    setSaveStatus('Saving…')
    try {
      const id = (await ensureAttempt())!
      await saveAnswerProgress({ attemptId: id, questionId: question.id, value })
      setSaveStatus('Saved')
    } catch (err) {
      setSaveStatus(err instanceof Error ? err.message : 'Save failed')
    }
  }

  async function onSubmit() {
    if (!session || !participant || closed) return
    setBusy(true)
    setResult(null)
    try {
      const id = (await ensureAttempt())!
      const saved = await submitAttempt({ attemptId: id, answers })
      setResult(
        `Submitted. Auto score: ${saved.score}/${saved.max_score} (${Number(saved.percent).toFixed(0)}%).`,
      )
    } catch (err) {
      setResult(err instanceof Error ? err.message : 'Submit failed')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>{type === 'pre' ? 'Pre-Assessment' : 'Post-Assessment'}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <QuestionRenderer
          key={`${type}-${question.id}-${questionIndex}`}
          question={question}
          index={questionIndex}
          total={PRE_POST_QUESTIONS.length}
          value={answers[question.id] ?? ''}
          closed={closed}
          onChange={(value) => void onAnswerChange(value)}
        />
        <p className="text-[10px] text-[var(--color-text-muted)]" data-testid="student-question-index">
          Live question {questionIndex + 1} / {PRE_POST_QUESTIONS.length}
        </p>
        {saveStatus ? (
          <p className="text-xs text-[var(--color-text-muted)]" data-testid="answer-save-status">
            {saveStatus}
          </p>
        ) : null}
        <Button disabled={busy || closed} onClick={() => void onSubmit()}>
          {busy ? 'Saving…' : 'Submit Assessment'}
        </Button>
        {result ? (
          <p className="rounded-[16px] bg-[var(--color-success-bg)] px-3 py-2 text-sm text-[#216B45]">
            {result}
          </p>
        ) : null}
      </CardContent>
    </Card>
  )
}

function PassportEmbed() {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Learning Passport</CardTitle>
      </CardHeader>
      <CardContent className="space-y-2 text-sm text-[var(--color-text-secondary)]">
        <p>Reflect on what you learned today. Your teacher will guide the next step.</p>
        <p className="font-semibold text-[var(--color-text-heading)]">
          Stay on this screen — do not leave the live lesson.
        </p>
      </CardContent>
    </Card>
  )
}

function TeamMissionActivity({ closed }: { closed: boolean }) {
  const session = useSessionStore((s) => s.session)!
  const participant = useSessionStore((s) => s.participant)!
  const team = TEAM_THEMES[participant.teamKey!]
  const [answer, setAnswer] = useState('')
  const [status, setStatus] = useState<string | null>(null)
  const {
    items,
    teams,
    locks,
    syncStatus,
    saveStatus,
    addCard,
  } = useWhiteboardRealtime(session.id, {
    teacherView: false,
    teamKey: participant.teamKey,
  })
  const teamId = teams[participant.teamKey!]?.id
  const sectionItems = useMemo(
    () => items.filter((item) => item.team_id === teamId),
    [items, teamId],
  )
  const locked = Boolean(locks[participant.teamKey!]) || closed

  async function addNote() {
    if (!answer.trim() || locked) return
    setStatus(null)
    try {
      await addCard(participant.teamKey!, answer.trim(), participant.id)
      setAnswer('')
      setStatus('Saved to your team board.')
    } catch (err) {
      setStatus(err instanceof Error ? err.message : 'Save failed')
    }
  }

  async function submitMission() {
    if (!answer.trim() || locked) return
    setStatus(null)
    try {
      const supabase = tryGetSupabase()
      if (!supabase) throw new Error('Supabase is not configured.')
      const { data: teamRow, error: teamError } = await supabase
        .from('teams')
        .select('id')
        .eq('session_id', session.id)
        .eq('team_key', participant.teamKey)
        .maybeSingle()
      if (teamError) throw teamError
      if (!teamRow) throw new Error('Team not found')
      const { error } = await supabase.from('team_submissions').insert({
        session_id: session.id,
        team_id: teamRow.id,
        team_key: participant.teamKey,
        stage_id: session.currentStage,
        activity_key: 'main',
        content: { text: answer.trim() },
        status: 'submitted',
        is_shared_public: false,
        created_by: participant.id,
      })
      if (error) throw error
      setStatus('Mission answer submitted.')
      setAnswer('')
    } catch (err) {
      setStatus(err instanceof Error ? err.message : 'Submit failed')
    }
  }

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader>
          <CardTitle>{team.mission}</CardTitle>
        </CardHeader>
        <CardContent className="space-y-2 text-sm">
          <p className="font-semibold" style={{ color: team.accent }}>
            Skill: {team.skill}
          </p>
          <p className="text-[var(--color-text-secondary)]">
            Write Past Progressive sentences for your team mission. Only your team board is shown.
          </p>
          <ul className="list-disc space-y-1 pl-5 text-[var(--color-text-secondary)]">
            <li>Add sticky notes on your team whiteboard below.</li>
            <li>Request help if you need the teacher.</li>
            <li>Ring Mission Completed when your team finishes.</li>
          </ul>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Team Whiteboard</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="flex flex-wrap gap-2 text-xs font-semibold">
            <ConnectionStatus status={syncStatus} />
            <span>{saveStatus === 'saved' ? 'All Changes Saved' : saveStatus}</span>
            <span>{locked ? 'Locked' : 'Open'}</span>
          </div>
          <div className="relative min-h-[180px] rounded-[16px] bg-[var(--color-cream)] p-3">
            {sectionItems.map((item) => (
              <div
                key={item.id}
                className="mb-2 max-w-full break-words rounded-[12px] bg-[#FFF3BF] px-3 py-2 text-sm"
                data-testid="live-sticky"
              >
                {String(item.content?.text ?? '')}
              </div>
            ))}
            {sectionItems.length === 0 ? (
              <p className="text-sm text-[var(--color-text-muted)]">No cards yet.</p>
            ) : null}
          </div>
          <textarea
            className="min-h-24 w-full max-w-full rounded-[16px] border border-[var(--color-border)] p-3 text-sm"
            value={answer}
            disabled={locked}
            onChange={(e) => setAnswer(e.target.value)}
            placeholder="Example: Sara was reading a mystery book."
          />
          <div className="flex flex-wrap gap-2">
            <Button disabled={locked || !answer.trim()} onClick={() => void addNote()}>
              Add Sticky
            </Button>
            <Button variant="secondary" disabled={locked || !answer.trim()} onClick={() => void submitMission()}>
              Submit Answer
            </Button>
          </div>
          {status ? <p className="text-sm text-[var(--color-text-secondary)]">{status}</p> : null}
        </CardContent>
      </Card>

      <TeamDiscussionPanel
        sessionId={session.id}
        teamKey={participant.teamKey!}
        teamId={teamId}
        displayName={participant.displayName}
        senderRole="student"
      />

      <div className="grid gap-4">
        <TeamSignalsBar teamKey={participant.teamKey!} sessionId={session.id} />
        <MissionBell teamKey={participant.teamKey!} sessionId={session.id} />
      </div>
    </div>
  )
}

function TeamWhiteboardActivity({ closed }: { closed: boolean }) {
  return <TeamMissionActivity closed={closed} />
}

