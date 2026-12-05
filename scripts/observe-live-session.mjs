/**
 * Drive already-open CDP Chrome. Never closes the browser.
 * No platform code changes. No credential storage.
 */
import { chromium } from 'playwright'

const APP = 'http://127.0.0.1:4173/past-progressive/'
const CDP = 'http://127.0.0.1:9222'
const results = []
const log = (name, ok, detail = '') => {
  results.push({ name, status: ok ? 'Passed' : 'Failed', detail })
  console.log(`${ok ? 'PASS' : 'FAIL'} | ${name}${detail ? ' — ' + detail : ''}`)
}

async function stripBanner(page) {
  await page
    .evaluate(() => document.getElementById('e2e-teacher-login-banner')?.remove())
    .catch(() => null)
}

async function stageLabel(teacher) {
  return (await teacher.getByTestId('live-lesson-status').innerText()).replace(/\s+/g, ' ').trim()
}

async function clickStage(teacher, which) {
  const btn = teacher.getByTestId(which === 'prev' ? 'stage-prev' : 'stage-next')
  await btn.waitFor({ state: 'visible', timeout: 15000 })
  for (let i = 0; i < 30; i += 1) {
    if (!(await btn.isDisabled().catch(() => true))) break
    await teacher.waitForTimeout(200)
  }
  if (await btn.isDisabled().catch(() => true)) {
    if (which === 'next') {
      const advance = teacher.getByTestId('stage-advance')
      if (await advance.isVisible().catch(() => false)) {
        await advance.click({ force: true })
        await teacher.waitForTimeout(1000)
        return
      }
    }
    throw new Error(`${which} disabled`)
  }
  await btn.click({ force: true })
  await teacher.waitForTimeout(1000)
}

async function main() {
  const browser = await chromium.connectOverCDP(CDP)
  const ctx = browser.contexts()[0]
  const teacher = ctx.pages().find((p) => /#\/teacher/.test(p.url()))
  if (!teacher) throw new Error('Teacher page missing on CDP')
  let student

  await stripBanner(teacher)
  if (!/#\/teacher\/command/.test(teacher.url())) {
    await teacher.goto(`${APP}#/teacher/command`, { waitUntil: 'domcontentloaded' })
    await teacher.waitForTimeout(1000)
  }
  await stripBanner(teacher)
  await teacher.getByTestId('live-lesson-status').waitFor({ timeout: 20000 })

  const joinCode = (await teacher.locator('text=/Code\\s+[A-Z0-9]{4,}/i').first().textContent())
    ?.match(/([A-Z0-9]{4,})/)?.[1]
  log('Teacher session', Boolean(joinCode), joinCode || 'missing')

  // Separate browser required: same Chrome profile cannot hold teacher + student auth.
  const studentBrowser = await chromium.launch({ channel: 'chrome', headless: false })
  const studentCtx = await studentBrowser.newContext({
    serviceWorkers: 'block',
    viewport: { width: 390, height: 844 },
  })
  student = await studentCtx.newPage()
  await student.goto(`${APP}#/student/join`)
  await student.getByPlaceholder('Sara').fill('Auto Probe')
  await student.getByPlaceholder('ABCD12').fill(joinCode)
  await student.locator('form button[type="button"]').first().click()
  await student.getByRole('button', { name: /Join Team Workspace/i }).click()
  await student.waitForURL(/#\/student\/(lobby|live)/, { timeout: 45000 })
  log('Student page', /student\/(lobby|live)/.test(student.url()), student.url())

  const start = teacher.getByTestId('start-lesson')
  if (await start.isVisible().catch(() => false)) {
    await start.click({ force: true })
    await teacher.waitForTimeout(1200)
  }
  if (/lobby/.test(student.url())) {
    await student.waitForURL(/#\/student\/live/, { timeout: 25000 })
  }

  // Navigate to Memory Check (prev first if past it, else next).
  let label = await stageLabel(teacher)
  if (!/memory check/i.test(label)) {
    for (let i = 0; i < 16; i += 1) {
      label = await stageLabel(teacher)
      if (/memory check/i.test(label)) break
      // If we are after memory check, go prev; if before, go next.
      const orderHint = /passport|awards|final assessment|crack|whiteboard|mission|grammar|time machine/i.test(
        label,
      )
      try {
        await clickStage(teacher, orderHint ? 'prev' : 'next')
      } catch {
        await clickStage(teacher, orderHint ? 'next' : 'prev')
      }
    }
  }
  label = await stageLabel(teacher)
  if (!/memory check/i.test(label)) {
    for (let i = 0; i < 14; i += 1) {
      label = await stageLabel(teacher)
      if (/memory check/i.test(label)) break
      await clickStage(teacher, 'next')
    }
  }
  label = await stageLabel(teacher)
  log('Memory Check stage', /memory check/i.test(label), label)

  await teacher.getByTestId('live-assessment-workspace').waitFor({ timeout: 20000 })
  await teacher.getByTestId('private-review-mode').click({ force: true }).catch(() => null)

  for (let i = 0; i < 30; i += 1) {
    const body = await student.getByTestId('live-activity-body').innerText().catch(() => '')
    if (/Pre-Assessment|Live question|She ___ reading/i.test(body)) break
    await teacher.waitForTimeout(400)
  }
  await student.getByTestId('student-question-index').waitFor({ timeout: 20000 })

  const tQ = await teacher.getByTestId('question-renderer').innerText()
  const sQ = await student.getByTestId('question-renderer').innerText()
  log(
    '1. Same question on teacher and student',
    /She ___ reading/i.test(tQ) && /She ___ reading/i.test(sQ),
    'Q1 prompt',
  )

  const t0 = Date.now()
  await student.getByTestId('option-was').click({ force: true })
  await student
    .waitForFunction(() => {
      const el = document.querySelector('[data-testid="answer-save-status"]')
      return el && /Saved|failed|error/i.test(el.textContent || '')
    }, null, { timeout: 20000 })
    .catch(() => null)
  const save = (await student.getByTestId('answer-save-status').innerText().catch(() => '')) || ''
  log('Student save status', /Saved/i.test(save), save || '(empty)')

  await teacher.waitForFunction(() => {
    return [...document.querySelectorAll('[data-testid="live-student-answer-row"]')].some((r) =>
      (r.getAttribute('data-answer') || '').toLowerCase().includes('was'),
    )
  }, null, { timeout: 20000 })

  let answerText = ''
  const rows = teacher.locator('[data-testid="live-student-answer-row"]')
  const n = await rows.count()
  for (let i = 0; i < n; i += 1) {
    const a = await rows.nth(i).getAttribute('data-answer')
    if (/was/i.test(a || '')) answerText = a
  }
  log(
    '2. Teacher sees student answer live',
    /was/i.test(answerText || ''),
    `${Date.now() - t0}ms · ${answerText}`,
  )

  await teacher.getByTestId('next-question').click({ force: true })
  await Promise.all([
    teacher.waitForFunction(
      () =>
        /Question\s*2\s*\//i.test(
          document.querySelector('[data-testid="teacher-question-number"]')?.textContent || '',
        ),
      null,
      { timeout: 12000 },
    ),
    student.waitForFunction(
      () =>
        /2\s*\//.test(
          document.querySelector('[data-testid="student-question-index"]')?.textContent || '',
        ),
      null,
      { timeout: 12000 },
    ),
  ])
  log(
    '3. Both move to next question',
    true,
    `${await teacher.getByTestId('teacher-question-number').innerText()} / ${await student.getByTestId('student-question-index').innerText()}`,
  )

  const seen = []
  for (let i = 0; i < 16; i += 1) {
    label = await stageLabel(teacher)
    seen.push(label.split('Students')[0].trim())
    if (/mission rooms|four mission/i.test(label)) break
    if (await teacher.getByTestId('live-mission-mirror').isVisible().catch(() => false)) break
    await clickStage(teacher, 'next')
  }
  const mirror = await teacher.getByTestId('live-mission-mirror').isVisible().catch(() => false)
  log('4. Teacher Four Mission Rooms', mirror, seen.filter(Boolean).slice(-4).join(' → '))
  const cards = mirror
    ? await teacher.locator('[data-testid="live-mission-mirror"] > div').count()
    : 0
  log('4c. Four boards visible', cards === 4, `cards=${cards}`)

  await student
    .waitForFunction(() => {
      const body = document.querySelector('[data-testid="live-activity-body"]')?.textContent || ''
      return /Submit Answer|Add Sticky|Skill:/i.test(body)
    }, null, { timeout: 20000 })
    .catch(() => null)
  const sMission = await student.getByTestId('live-activity-body').innerText().catch(() => '')
  log(
    '4b. Student sees mission',
    /Submit Answer|Add Sticky|Skill:/i.test(sMission),
    sMission.slice(0, 100),
  )

  const missionText = `Probe was investigating at ${Date.now()}`
  if (await student.locator('textarea').first().isVisible().catch(() => false)) {
    await student.locator('textarea').first().fill(missionText)
    await student.getByRole('button', { name: /Submit Answer/i }).click({ force: true })
    await student
      .getByText(/Mission answer submitted|Saved to your team board/i)
      .first()
      .waitFor({ timeout: 15000 })
      .catch(() => null)
    await teacher
      .waitForFunction(
        (expected) =>
          [...document.querySelectorAll('[data-testid="mirror-submission"]')].some((el) =>
            (el.textContent || '').includes(expected),
          ),
        missionText,
        { timeout: 20000 },
      )
      .catch(() => null)
    const hit = await teacher
      .locator('[data-testid="mirror-submission"]')
      .filter({ hasText: missionText })
      .count()
    log('5. Mission solution to teacher', hit > 0, missionText)
  } else {
    log('5. Mission solution to teacher', false, 'student textarea missing')
  }

  console.log('\n--- Summary ---')
  for (const r of results) console.log(`${r.status}\t${r.name}\t${r.detail}`)
  await studentBrowser.close().catch(() => null)
  // Keep CDP teacher Chrome open.
  process.exit(results.some((r) => r.status === 'Failed') ? 1 : 0)
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
