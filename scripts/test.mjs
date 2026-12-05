import { readdirSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { spawnSync } from 'node:child_process'

function collectTests(dir, out) {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry)
    const stat = statSync(full)
    if (stat.isDirectory()) {
      collectTests(full, out)
    } else if (entry.endsWith('.test.ts')) {
      out.push(full)
    }
  }
}

const files = [resolve('firestore.rules.test.ts')]
collectTests(resolve('src'), files)
files.sort()

const result = spawnSync(process.execPath, ['--import', 'tsx', '--test', ...files], {
  stdio: 'inherit',
})

process.exit(result.status ?? 1)
