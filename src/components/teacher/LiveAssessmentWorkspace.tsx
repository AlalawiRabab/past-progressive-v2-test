import { useEffect, useState } from 'react'
import { Check, Circle, X } from 'lucide-react'
import { PRE_POST_QUESTIONS } from '../../lib/assessmentBank'
import { QuestionRenderer } from '../assessment/QuestionRenderer'
import { Button } from '../ui/Button'
import { useLiveAssessment } from '../../hooks/useLiveAssessment'
import { mapSessionRowToLocal, setLiveQuestionIndex } from '../../services/sessions'
import { useSessionStore } from '../../store/sessionStore'
import { stageTitle } from '../../lib/liveLesson'

export type TeacherViewMode = 'share' | 'private'

function markForAnswer(
  answer: { value: string; isCorrect: boolean | null; needsReview: boolean } | undefined,
  shareSafe: boolean,
) {
  if (!answer?.value) {
    return { kind: 'waiting' as const, label: 'Waiting' }
  }
  // Teams Share: show that they answered, never reveal grades on the shared screen.
  if (shareSafe) {
    return { kind: 'answered' as const, label: 'Answered' }
  }
  if (answer.needsReview || answer.isCorrect == null) {
    return { kind: 'answered' as const, label: 'Needs review' }
  }
  if (answer.isCorrect) {
    return { kind: 'correct' as const, label: 'Correct' }
  }
  return { kind: 'incorrect' as const, label: 'Incorrect' }
}

export function LiveAssessmentWorkspace({
  sessionId,
  assessmentType,
  viewMode,
  onViewModeChange,
  activityTitle,
}: {
  sessionId: string
  assessmentType: 'pre' | 'post'
  viewMode: TeacherViewMode
  onViewModeChange: (mode: TeacherViewMode) => void
  activityTitle?: string
}) {
  const setSession = useSessionStore((s) => s.setSession)
  const stage = useSessionStore((s) => s.session?.currentStage)
  const sessionQuestionIndex = useSessionStore((s) => s.session?.questionIndex ?? 0)
  const [index, setIndex] = useState(sessionQuestionIndex)
  const [busy, setBusy] = useState(false)
  const { rows } = useLiveAssessment(sessionId, assessmentType)

  useEffect(() => {
    setIndex(sessionQuestionIndex)
  }, [sessionQuestionIndex])

  const question = PRE_POST_QUESTIONS[Math.min(index, PRE_POST_QUESTIONS.length - 1)]
  const shareSafe = viewMode === 'share'
  const title = activityTitle || stageTitle(stage)

  async function moveQuestion(delta: number) {
    const next = Math.min(PRE_POST_QUESTIONS.length - 1, Math.max(0, index + delta))
    if (next === index) return
    setIndex(next)
    setBusy(true)
    try {
      const updated = await setLiveQuestionIndex(sessionId, next)
      setSession(mapSessionRowToLocal(updated))
    } catch {
      /* keep local index */
    } finally {
      setBusy(false)
    }
  }

  return (
    <div
      className="flex h-[calc(100dvh-5.5rem)] min-h-0 flex-col gap-3 font-[family-name:var(--font-display)]"
      data-testid="live-assessment-workspace"
    >
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h2 className="truncate text-[22px] font-extrabold leading-tight text-[var(--color-text-heading)] sm:text-[26px]">
            {title}
          </h2>
          <p
            className="text-[15px] font-semibold text-[var(--color-text-secondary)]"
            data-testid="teacher-question-number"
          >
            Question {index + 1} / {PRE_POST_QUESTIONS.length}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            size="sm"
            variant={shareSafe ? 'primary' : 'secondary'}
            data-testid="share-safe-mode"
            onClick={() => onViewModeChange('share')}
          >
            Teams Share
          </Button>
          <Button
            size="sm"
            variant={!shareSafe ? 'primary' : 'secondary'}
            data-testid="private-review-mode"
            onClick={() => onViewModeChange('private')}
          >
            Private Marks
          </Button>
          {!shareSafe ? (
            <span
              className="rounded-full border border-[#C45C26]/40 bg-[#FFF0E0] px-2.5 py-1 text-[11px] font-bold text-[#9A4E00]"
              role="alert"
              data-testid="private-review-warning"
            >
              Stop Teams share first
            </span>
          ) : null}
          <Button
            size="sm"
            variant="secondary"
            data-testid="prev-question"
            disabled={busy || index <= 0}
            onClick={() => void moveQuestion(-1)}
          >
            Previous
          </Button>
          <Button
            size="sm"
            data-testid="next-question"
            disabled={busy || index >= PRE_POST_QUESTIONS.length - 1}
            onClick={() => void moveQuestion(1)}
          >
            Send Next Question
          </Button>
        </div>
      </div>

      <div className="grid min-h-0 flex-1 gap-4 lg:grid-cols-[1.15fr_0.85fr]">
        <section className="min-h-0 overflow-auto rounded-[24px] border border-[var(--color-border)] bg-white/95 p-5 shadow-sm">
          <QuestionRenderer
            key={question.id}
            question={question}
            index={index}
            total={PRE_POST_QUESTIONS.length}
            readOnly
            size="classroom"
            hideMeta
          />
        </section>

        <section className="flex min-h-0 flex-col rounded-[24px] border border-[var(--color-border)] bg-white/95 p-4 shadow-sm">
          <h3 className="mb-3 shrink-0 text-[13px] font-extrabold uppercase tracking-[0.12em] text-[#8062B9]">
            Student answers
          </h3>
          <div className="min-h-0 flex-1 space-y-2 overflow-y-auto pr-1">
            {rows.length === 0 ? (
              <p className="text-[16px] text-[var(--color-text-muted)]">Waiting for students…</p>
            ) : (
              rows.map((row) => {
                const answer = row.answers.find((a) => a.questionId === question.id)
                const mark = markForAnswer(answer, shareSafe)
                return (
                  <div
                    key={row.participantId}
                    className="rounded-[16px] bg-[var(--color-cream)] px-3 py-2.5"
                    data-testid="live-student-answer-row"
                    data-mark={mark.kind}
                    data-answer={answer?.value ?? ''}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-[18px] font-bold leading-snug text-[var(--color-text-heading)] sm:text-[20px]">
                          {row.displayName}
                        </p>
                        {answer?.value ? (
                          <p
                            className="mt-1 break-words text-[16px] font-semibold text-[var(--color-text-primary)]"
                            data-testid="live-student-answer-text"
                          >
                            {answer.value}
                          </p>
                        ) : (
                          <p className="mt-1 text-[14px] text-[var(--color-text-muted)]">
                            Waiting for answer…
                          </p>
                        )}
                      </div>
                      <MarkIcon kind={mark.kind} label={mark.label} />
                    </div>
                  </div>
                )
              })
            )}
          </div>
        </section>
      </div>
    </div>
  )
}

function MarkIcon({
  kind,
  label,
}: {
  kind: 'correct' | 'incorrect' | 'waiting' | 'answered'
  label: string
}) {
  if (kind === 'correct') {
    return (
      <span
        className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[var(--color-success-bg)] text-[#216B45]"
        title={label}
        aria-label={label}
      >
        <Check className="h-5 w-5" strokeWidth={3} />
      </span>
    )
  }
  if (kind === 'incorrect') {
    return (
      <span
        className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[var(--color-error-bg)] text-[#8B3A3A]"
        title={label}
        aria-label={label}
      >
        <X className="h-5 w-5" strokeWidth={3} />
      </span>
    )
  }
  if (kind === 'answered') {
    return (
      <span
        className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[var(--color-powder-blue)] text-[#24577A]"
        title={label}
        aria-label={label}
      >
        <Circle className="h-4 w-4 fill-current" />
      </span>
    )
  }
  return (
    <span
      className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#E8E4F0] text-[var(--color-text-muted)]"
      title={label}
      aria-label={label}
    >
      <Circle className="h-4 w-4" strokeWidth={2} />
    </span>
  )
}
