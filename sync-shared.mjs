// Copies the rules shared with the client (../Hang-or-fall/src/shared). Run after changing them.
import { cpSync, readdirSync, rmSync } from 'node:fs'
const from = new URL('../Hang-or-fall/src/shared/', import.meta.url)
const to = new URL('./src/shared/', import.meta.url)
rmSync(to, { recursive: true, force: true })
cpSync(from, to, { recursive: true })
console.log('synced', readdirSync(to).join(', '))
