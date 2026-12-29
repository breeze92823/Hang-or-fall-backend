// Every test file at the same time, each with its own server port: `npm run test:fast`.
import { spawn } from 'node:child_process'
import { readdirSync } from 'node:fs'
const files = readdirSync('test').filter((f) => f.endsWith('.test.ts'))
const runs = files.map((f, i) => new Promise((done) => {
  let out = ''
  const p = spawn(process.execPath, ['node_modules/mocha/bin/mocha.js', '-r', 'tsx', `test/${f}`, '--exit', '--timeout', '15000'], { env: { ...process.env, HUB_NO_DEV_FILE: '1', TEST_PORT: String(2570 + i * 3) } })
  for (const s of [p.stdout, p.stderr]) s.on('data', (d) => { out += d })
  p.on('close', (code) => done({ f, code, out }))
}))
let bad = 0
for (const { f, code, out } of await Promise.all(runs)) {
  const n = /(\d+) passing/.exec(out)?.[1] ?? 0
  console.log(`${code ? 'FAIL' : 'ok  '} ${f}: ${n} passing`)
  if (code) { bad++; console.log(out.slice(Math.max(0, out.indexOf(' passing') - 4)).split('\n').filter((l) => !/not registered/.test(l)).slice(0, 90).join('\n').slice(0, 7000)) }
}
process.exit(bad ? 1 : 0)
