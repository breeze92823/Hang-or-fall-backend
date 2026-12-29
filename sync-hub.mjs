// Copies the hub's shared config, layout and protocol from the client. Run after changing them.
import { cpSync, readdirSync, rmSync } from 'node:fs'
const from = new URL('../Hang-or-fall/src/hub/shared/', import.meta.url)
const to = new URL('./src/hub/shared/', import.meta.url)
rmSync(to, { recursive: true, force: true })
cpSync(from, to, { recursive: true })
console.log('synced', readdirSync(to).join(', '))
