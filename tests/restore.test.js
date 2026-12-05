import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, rmSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { spawnSync } from 'node:child_process'
import { Store } from '../server/store.js'
import { emptyWorkspace } from '../server/model.js'

test('JSON recovery validates before creating the database and preserves existing workspaces', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'switchboard-recovery-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const file = join(dir, 'copy.json'),
    target = join(dir, 'recovered')
  const restore = () =>
    spawnSync(process.execPath, ['server/restore.js', file, target], { encoding: 'utf8' })
  writeFileSync(file, JSON.stringify({ format: 'switchboard-backup-v1', data: {} }))
  assert.notEqual(restore().status, 0)
  assert.equal(existsSync(join(target, 'personal.sqlite')), false)
  const data = emptyWorkspace()
  data.profile.name = 'Recovery test'
  writeFileSync(file, JSON.stringify({ format: 'switchboard-backup-v1', data }))
  assert.equal(restore().status, 0)
  assert.notEqual(restore().status, 0)
  const db = new Store(join(target, 'personal.sqlite'))
  try {
    assert.deepEqual(db.read().data, data)
  } finally {
    db.close()
  }
})
