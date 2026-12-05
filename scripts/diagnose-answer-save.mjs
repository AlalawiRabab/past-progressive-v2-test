import { chromium } from 'playwright'

const APP = 'http://127.0.0.1:4173/past-progressive/'
const teacherBrowser = await chromium.connectOverCDP('http://127.0.0.1:9222')
const teacher =
  teacherBrowser.contexts()[0].pages().find((p) => /#\/teacher\/command/.test(p.url())) ||
  teacherBrowser.contexts()[0].pages().find((p) => /#\/teacher/.test(p.url()))

if (!/#\/teacher\/command/.test(teacher.url())) {
  await teacher.goto(`${APP}#/teacher/command`)
  await teacher.waitForTimeout(1000)
}

const join = (await teacher.locator('text=/Code\\s+[A-Z0-9]{4,}/i').first().textContent())?.match(
  /([A-Z0-9]{4,})/,
)?.[1]
console.log('join', join)

async function label() {
  return (await teacher.getByTestId('live-lesson-status').innerText()).replace(/\s+/g, ' ')
}
async function click(which) {
  const btn = teacher.getByTestId(which)
  for (let i = 0; i < 25; i += 1) {
    if (!(await btn.isDisabled().catch(() => true))) break
    await teacher.waitForTimeout(200)
  }
  await btn.click({ force: true })
  await teacher.waitForTimeout(1100)
}

for (let i = 0; i < 20; i += 1) {
  const lab = await label()
  if (/memory check/i.test(lab)) break
  if (/secret mission/i.test(lab)) await click('stage-next')
  else await click('stage-prev')
}
console.log('teacherBeforeStudent', await label())
await teacher.getByTestId('live-assessment-workspace').waitFor({ timeout: 20000 })

const sb = await chromium.launch({ channel: 'chrome', headless: false })
const sc = await sb.newContext({ serviceWorkers: 'block', viewport: { width: 390, height: 844 } })
const student = await sc.newPage()
const posts = []
student.on('response', async (r) => {
  if (/assessment_answers|assessment_attempts/i.test(r.url()) && r.request().method() === 'POST') {
    posts.push({ status: r.status(), path: r.url().split('/rest/v1/')[1]?.split('?')[0] })
  }
})

await student.goto(`${APP}#/student/join`)
await student.getByPlaceholder('Sara').fill('ProbeFinal')
await student.getByPlaceholder('ABCD12').fill(join)
await student.locator('form button[type="button"]').first().click()
await student.getByRole('button', { name: /Join Team Workspace/i }).click()
await student.waitForURL(/#\/student\/(lobby|live)/, { timeout: 45000 })
if (/lobby/.test(student.url())) {
  if (await teacher.getByTestId('start-lesson').isVisible().catch(() => false)) {
    await teacher.getByTestId('start-lesson').click({ force: true })
  }
  await student.waitForURL(/#\/student\/live/, { timeout: 25000 })
}

await student.getByTestId('student-question-index').waitFor({ timeout: 30000 })
console.log('teacherAtAnswer', await label())
console.log('studentQ', await student.getByTestId('student-question-index').innerText())
console.log('teacherQ', await teacher.getByTestId('teacher-question-number').innerText().catch(() => 'missing'))
console.log(
  'samePrompt',
  /She ___ reading/i.test(await teacher.getByTestId('question-renderer').innerText()) &&
    /She ___ reading/i.test(await student.getByTestId('question-renderer').innerText()),
)

const t0 = Date.now()
await student.getByTestId('option-was').click({ force: true })
await student.waitForTimeout(3000)
console.log('posts', posts)
console.log(
  'saveStatus',
  await student.getByTestId('answer-save-status').innerText().catch(() => '(none)'),
)

let saw = false
for (let i = 0; i < 25; i += 1) {
  const rows = teacher.locator('[data-testid="live-student-answer-row"]')
  const n = await rows.count()
  let detail = []
  for (let r = 0; r < n; r += 1) {
    const ans = await rows.nth(r).getAttribute('data-answer')
    const text = (await rows.nth(r).innerText()).replace(/\s+/g, ' ')
    detail.push(`${text} => ${ans}`)
    if (/was/i.test(ans || '') && /ProbeFinal/i.test(text)) saw = true
  }
  console.log(`poll${i}`, 'stage=', (await label()).split('Students')[0].trim(), 'rows=', n, detail.join(' | '))
  if (saw) break
  await teacher.waitForTimeout(800)
}
console.log('RESULT_ANSWER_VISIBLE', saw, `${Date.now() - t0}ms`)

// Next question
if (await teacher.getByTestId('next-question').isVisible().catch(() => false)) {
  await teacher.getByTestId('next-question').click({ force: true })
  const nextOk = await Promise.all([
    teacher
      .waitForFunction(
        () =>
          /Question\s*2\s*\//i.test(
            document.querySelector('[data-testid="teacher-question-number"]')?.textContent || '',
          ),
        null,
        { timeout: 12000 },
      )
      .then(() => true)
      .catch(() => false),
    student
      .waitForFunction(
        () =>
          /2\s*\//.test(
            document.querySelector('[data-testid="student-question-index"]')?.textContent || '',
          ),
        null,
        { timeout: 12000 },
      )
      .then(() => true)
      .catch(() => false),
  ])
  console.log('RESULT_NEXT_QUESTION', nextOk[0] && nextOk[1], nextOk)
}

// Missions
for (let i = 0; i < 16; i += 1) {
  const lab = await label()
  if (/mission rooms|four mission/i.test(lab)) break
  if (await teacher.getByTestId('live-mission-mirror').isVisible().catch(() => false)) break
  await click('stage-next')
}
const mirror = await teacher.getByTestId('live-mission-mirror').isVisible().catch(() => false)
const cards = mirror ? await teacher.locator('[data-testid="live-mission-mirror"] > div').count() : 0
console.log('RESULT_MISSION_STAGE', mirror, await label())
console.log('RESULT_FOUR_BOARDS', cards === 4, cards)

await student.waitForTimeout(1500)
const sMission = await student.getByTestId('live-activity-body').innerText().catch(() => '')
console.log('RESULT_STUDENT_MISSION', /Submit Answer|Add Sticky|Skill:/i.test(sMission), sMission.slice(0, 80))

if (await student.locator('textarea').first().isVisible().catch(() => false)) {
  const missionText = `ProbeFinal was writing at ${Date.now()}`
  await student.locator('textarea').first().fill(missionText)
  await student.getByRole('button', { name: /Submit Answer/i }).click({ force: true })
  await student.waitForTimeout(3000)
  let hit = false
  for (let i = 0; i < 20; i += 1) {
    hit =
      (await teacher.locator('[data-testid="mirror-submission"]').filter({ hasText: missionText }).count()) >
      0
    console.log(`missionPoll${i}`, hit)
    if (hit) break
    await teacher.waitForTimeout(800)
  }
  console.log('RESULT_MISSION_SUBMIT', hit, missionText)
} else {
  console.log('RESULT_MISSION_SUBMIT', false, 'no textarea')
}

await sb.close()
process.exit(0)
