/**
 * Live teacher↔student classroom interaction test.
 * Connects to an already-open Chrome (CDP) where the teacher signs in manually.
 * Never writes credentials to disk. Temp Chrome profile can be deleted after the run.
 *
 * Prerequisite:
 *   Chrome launched with --remote-debugging-port=9222 on the preview teacher URL.
 *
 * Usage:
 *   E2E_APP_URL=http://127.0.0.1:4173/past-progressive/ node scripts/e2e-live-classroom.mjs
 */
import { chromium } from 'playwright'

const APP = (process.env.E2E_APP_URL || 'http://127.0.0.1:4173/past-progressive/').replace(/\/?$/, '/')
const CDP = process.env.E2E_CDP_URL || 'http://127.0.0.1:9222'
const results = []
const log = (name, ok, detail = '') => {
  results.push({ name, status: ok ? 'Passed' : 'Failed', detail })
  console.log(`${ok ? 'PASS' : 'FAIL'} | ${name}${detail ? ' — ' + detail : ''}`)
}

async function clickStageNext(teacher) {
  const next = teacher.getByTestId('stage-next')
  await next.waitFor({ state: 'visible', timeout: 10000 })
  for (let i = 0; i < 20; i += 1) {
    if (!(await next.isDisabled().catch(() => true))) break
    await teacher.waitForTimeout(250)
  }
  if (await next.isDisabled().catch(() => true)) {
    const advance = teacher.getByTestId('stage-advance')
    if (await advance.isVisible().catch(() => false)) {
      await advance.click()
      await teacher.waitForTimeout(900)
      return
    }
    throw new Error('stage-next stayed disabled')
  }
  await next.click()
  await teacher.waitForTimeout(900)
}

async function ensureBanner(page) {
  await page.evaluate(() => {
    const id = 'e2e-teacher-login-banner'
    let el = document.getElementById(id)
    if (!el) {
      el = document.createElement('div')
      el.id = id
      document.body.prepend(el)
    }
    el.textContent =
      'اختبار التفاعل الحي: سجّلي دخول المعلمة في هذه النافذة، أنشئي جلسة، وافتحي Command Center'
    el.style.cssText =
      'position:fixed;z-index:99999;left:0;right:0;top:0;padding:14px 16px;background:#9A4E00;color:#fff;font:700 16px/1.4 sans-serif;text-align:center'
    document.title = 'TEACHER LOGIN FOR LIVE TEST'
  })
}

async function waitTeacherReady(teacher) {
  if (!/past-progressive/.test(teacher.url())) {
    await teacher.goto(`${APP}#/teacher/login`, { waitUntil: 'domcontentloaded' })
  }
  await ensureBanner(teacher).catch(() => null)
  console.log('\n>>> Use THIS Chrome window (orange banner). Sign in as teacher, create/open session. <<<\n')
  console.log('Waiting up to 10 minutes…\n')

  const deadline = Date.now() + 600_000
  while (Date.now() < deadline) {
    await ensureBanner(teacher).catch(() => null)
    const url = teacher.url()
    if (/teacher\/login/.test(url)) {
      await teacher.waitForTimeout(1500)
      continue
    }

    if (!/#\/teacher\/command/.test(url)) {
      if (/#\/teacher\/?$/.test(url) || /#\/teacher\?/.test(url) || /#\/teacher$/.test(url)) {
        const createBtn = teacher.getByRole('button', { name: /Create New Session/i }).first()
        if (await createBtn.isVisible().catch(() => false)) {
          const body = await teacher.locator('body').innerText()
          if (!/Join code:/i.test(body) && !/Code\s+[A-Z0-9]{4,}/i.test(body)) {
            await createBtn.click().catch(() => null)
            await teacher.waitForTimeout(1200)
          }
        }
        const openCmd = teacher.getByRole('link', { name: /Open Command Center|Live Command Center/i }).first()
        if (await openCmd.isVisible().catch(() => false)) {
          await openCmd.click().catch(() => null)
        } else {
          await teacher.goto(`${APP}#/teacher/command`)
        }
        await teacher.waitForTimeout(1200)
      } else if (/#\/teacher\//.test(url) && !/#\/teacher\/command/.test(url)) {
        await teacher.goto(`${APP}#/teacher/command`)
        await teacher.waitForTimeout(1200)
      }
    }

    const status = teacher.getByTestId('live-lesson-status')
    if (await status.isVisible().catch(() => false)) {
      const live = await teacher.evaluate(() => {
        const key = Object.keys(localStorage).find((k) => k.includes('auth-token'))
        if (!key) return false
        try {
          const parsed = JSON.parse(localStorage.getItem(key) || '{}')
          return Boolean(parsed.access_token && Number(parsed.expires_at || 0) * 1000 > Date.now())
        } catch {
          return false
        }
      })
      if (live) return
    }
    await teacher.waitForTimeout(1500)
  }
  throw new Error('Timed out waiting for teacher login + Command Center')
}

async function ensureStartedOnMemoryCheck(teacher) {
  const start = teacher.getByTestId('start-lesson')
  if (await start.isVisible().catch(() => false)) {
    await start.click()
    await teacher.waitForTimeout(800)
  }
  for (let i = 0; i < 14; i += 1) {
    const label = await teacher.getByTestId('live-lesson-status').innerText().catch(() => '')
    if (/memory check/i.test(label)) return label
    if (await teacher.getByTestId('live-assessment-workspace').isVisible().catch(() => false)) {
      return label
    }
    await clickStageNext(teacher)
  }
  await teacher.getByTestId('live-assessment-workspace').waitFor({ timeout: 15000 })
  return teacher.getByTestId('live-lesson-status').innerText()
}

async function goToMissionRooms(teacher) {
  const seen = []
  for (let i = 0; i < 16; i += 1) {
    const label = await teacher.getByTestId('live-lesson-status').innerText().catch(() => '')
    seen.push(label.replace(/\s+/g, ' ').trim())
    if (/four mission rooms|mission rooms/i.test(label)) return label
    if (await teacher.getByTestId('live-mission-mirror').isVisible().catch(() => false)) return label
    await clickStageNext(teacher)
  }
  throw new Error(`Could not reach Four Mission Rooms. Stages seen: ${seen.join(' → ')}`)
}

async function main() {
  const teacherBrowser = await chromium.connectOverCDP(CDP)
  const teacherCtx = teacherBrowser.contexts()[0]
  if (!teacherCtx) throw new Error('No Chrome context on CDP — is Chrome running with --remote-debugging-port=9222?')
  const teacher =
    teacherCtx.pages().find((p) => /past-progressive|teacher/i.test(p.url())) ||
    teacherCtx.pages()[0] ||
    (await teacherCtx.newPage())

  // Independent student browser (separate auth). Never persists storageState.
  const studentBrowser = await chromium.launch({ channel: 'chrome', headless: false })
  const studentCtx = await studentBrowser.newContext({
    serviceWorkers: 'block',
    viewport: { width: 390, height: 844 },
  })
  const student = await studentCtx.newPage()

  try {
    await waitTeacherReady(teacher)
    log('Teacher live session ready', true)

    const joinCode = (await teacher.locator('text=/Code\\s+[A-Z0-9]{4,}/i').first().textContent())
      ?.match(/([A-Z0-9]{4,})/)?.[1]
    if (!joinCode) throw new Error('Join code missing on teacher screen')
    log('Join code captured', true, joinCode)

    const stageLabel = await ensureStartedOnMemoryCheck(teacher)
    log('Teacher on Memory Check / assessment', true, stageLabel)

    const privateBtn = teacher.getByTestId('private-review-mode')
    if (await privateBtn.isVisible().catch(() => false)) await privateBtn.click()

    await student.goto(`${APP}#/student/join`)
    await student.getByPlaceholder('Sara').fill('Noura Live')
    await student.getByPlaceholder('ABCD12').fill(joinCode)
    await student.locator('form button[type="button"]').first().click()
    await student.getByRole('button', { name: /Join Team Workspace/i }).click()
    await student.waitForURL(/#\/student\/(lobby|live)/, { timeout: 45000 })
    if (/lobby/.test(student.url())) {
      const start = teacher.getByTestId('start-lesson')
      if (await start.isVisible().catch(() => false)) await start.click()
      await student.waitForURL(/#\/student\/live/, { timeout: 25000 })
    }
    log('Student joined live lesson', /student\/live/.test(student.url()), student.url())

    for (let i = 0; i < 12; i += 1) {
      const body = await student.getByTestId('live-activity-body').innerText().catch(() => '')
      if (/Pre-Assessment|Live question|She ___ reading/i.test(body)) break
      await clickStageNext(teacher)
    }

    await student.getByTestId('student-question-index').waitFor({ timeout: 20000 })
    const teacherQ = await teacher.getByTestId('question-renderer').innerText()
    const studentQ = await student.getByTestId('question-renderer').innerText()
    const samePrompt = /She ___ reading/i.test(teacherQ) && /She ___ reading/i.test(studentQ)
    log('1. Teacher question appears for student (same content)', samePrompt, 'Q1 prompt match')

    const tAnswer = Date.now()
    await student.getByTestId('option-was').click()
    await student
      .waitForFunction(
        () => {
          const el = document.querySelector('[data-testid="answer-save-status"]')
          return el && /Saved|failed|error/i.test(el.textContent || '')
        },
        null,
        { timeout: 20000 },
      )
      .catch(() => null)
    const save = (await student.getByTestId('answer-save-status').innerText().catch(() => '')) || ''
    log('Student answer saved', /Saved/i.test(save), save || '(no status)')

    await teacher.waitForFunction(
      () => {
        const rows = [...document.querySelectorAll('[data-testid="live-student-answer-row"]')]
        return rows.some((r) => {
          const nameOk = /Noura Live/i.test(r.textContent || '')
          const answer = (r.getAttribute('data-answer') || '').toLowerCase()
          return nameOk && answer.includes('was')
        })
      },
      null,
      { timeout: 20000 },
    )
    const answerMs = Date.now() - tAnswer
    const row = teacher.locator('[data-testid="live-student-answer-row"]', { hasText: 'Noura Live' }).first()
    const answerText = await row.getAttribute('data-answer')
    log(
      '2. Student answer appears immediately for teacher',
      /was/i.test(answerText || ''),
      `${answerMs}ms · ${answerText}`,
    )

    const tNext = Date.now()
    await teacher.getByTestId('next-question').click()
    await Promise.all([
      teacher.waitForFunction(
        () => {
          const el = document.querySelector('[data-testid="teacher-question-number"]')
          return el && /Question\s*2\s*\//i.test(el.textContent || '')
        },
        null,
        { timeout: 12000 },
      ),
      student.waitForFunction(
        () => {
          const el = document.querySelector('[data-testid="student-question-index"]')
          return el && /2\s*\//.test(el.textContent || '')
        },
        null,
        { timeout: 12000 },
      ),
    ])
    const nextMs = Date.now() - tNext
    const tQ2 = await teacher.getByTestId('teacher-question-number').innerText()
    const sQ2 = await student.getByTestId('student-question-index').innerText()
    log('3. Both sides move to next question', /2/.test(tQ2) && /2/.test(sQ2), `${nextMs}ms · ${tQ2} / ${sQ2}`)

    const missionLabel = await goToMissionRooms(teacher)
    log('Teacher launched mission stage', /mission/i.test(missionLabel), missionLabel)

    await student.waitForFunction(
      () => {
        const body = document.querySelector('[data-testid="live-activity-body"]')?.textContent || ''
        return /Skill:|Add Sticky|Submit Answer|whiteboard|mission/i.test(body)
      },
      null,
      { timeout: 20000 },
    )
    const studentMission = await student.getByTestId('live-activity-body').innerText()
    log(
      '4. Same mission appears for student',
      /Submit Answer|Add Sticky|Skill:/i.test(studentMission),
      studentMission.slice(0, 120),
    )

    const missionText = `Noura was writing clues at ${Date.now()}`
    await student.locator('textarea').first().fill(missionText)
    await student.getByRole('button', { name: /Submit Answer/i }).click()
    await student.getByText(/Mission answer submitted|Saved to your team board/i).first().waitFor({
      timeout: 15000,
    })

    await teacher.waitForFunction(
      (expected) => {
        const subs = [...document.querySelectorAll('[data-testid="mirror-submission"]')]
        return subs.some((el) => (el.textContent || '').includes(expected))
      },
      missionText,
      { timeout: 20000 },
    )
    const seen = await teacher.locator('[data-testid="mirror-submission"]').filter({ hasText: missionText }).count()
    log('5. Mission solution appears for teacher', seen > 0, missionText)

    console.log('\n--- Summary ---')
    for (const r of results) console.log(`${r.status}\t${r.name}\t${r.detail}`)
    const failed = results.some((r) => r.status === 'Failed')
    process.exitCode = failed ? 1 : 0
  } finally {
    await studentBrowser.close().catch(() => null)
    // Do not close the teacher's CDP Chrome; leave it for the user.
    // Never write storageState / credentials to disk.
  }
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
