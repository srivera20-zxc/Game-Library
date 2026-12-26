// The backlog at a glance, and the gate that keeps unapproved work from starting.
//   node factory/board.mjs               lists every item
//   node factory/board.mjs check GL-001  fails unless the user has approved that item
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const STATUSES = ['proposed', 'approved', 'building', 'done', 'declined']
const NEEDS_APPROVAL = ['approved', 'building', 'done']
const FIELDS = ['title', 'type', 'size', 'value', 'status', 'requests']

const items = readdirSync(join(here, 'backlog')).filter((name) => /^GL-\d{3}\.md$/.test(name)).sort().map((name) => {
  const text = readFileSync(join(here, 'backlog', name), 'utf8').replaceAll('\r\n', '\n')
  const head = /^---\n([\s\S]*?)\n---\n/.exec(text)?.[1] ?? ''
  const fields = Object.fromEntries(head.split('\n').map((line) => /^(\w+):\s*(.*)$/.exec(line)?.slice(1)).filter(Boolean))
  const problems = FIELDS.filter((field) => !fields[field]).map((field) => `no ${field}`)
  if (!STATUSES.includes(fields.status)) problems.push(`unknown status ${fields.status}`)
  if (NEEDS_APPROVAL.includes(fields.status) && !fields.approved) problems.push('not approved by the user')
  if (fields.mockup && !existsSync(join(here, 'mockups', fields.mockup))) problems.push(`no mockup ${fields.mockup}`)
  return { id: name.slice(0, 6), ...fields, problems }
})

const [command, id] = process.argv.slice(2)
if (command === 'check') {
  const item = items.find((other) => other.id === id)
  const ready = item && ['approved', 'building'].includes(item.status) && item.problems.length === 0
  console.log(ready ? `${id} is approved: ${item.approved}` : `STOP. ${id} may not be built: ${item ? item.problems.join(', ') || `its status is ${item.status}` : 'there is no such item'}.`)
  process.exitCode = ready ? 0 : 1
} else {
  for (const status of STATUSES) {
    const group = items.filter((item) => item.status === status)
    if (group.length > 0) console.log(`\n${status.toUpperCase()}`)
    for (const item of group) console.log(`  ${item.id}  ${item.title}  (${item.type}, ${item.size}, value ${item.value})${item.mockup ? '  mockup' : ''}`)
  }
  const broken = items.filter(({ problems }) => problems.length > 0)
  for (const item of broken) console.log(`\nPROBLEM ${item.id}: ${item.problems.join(', ')}`)
  process.exitCode = broken.length > 0 ? 1 : 0
}
