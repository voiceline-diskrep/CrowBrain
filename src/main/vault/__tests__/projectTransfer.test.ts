import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, describe, expect, it } from 'vitest'
import type { ProjectEntry } from '@shared/types'
import {
  exportProjectBundle,
  importProjectBundle,
  moveProjectDirectory,
  smartMergeProjectFromSource
} from '../ProjectTransfer'

const tempDirs: string[] = []

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

function writeFileWithTime(filePath: string, content: string, mtimeMs: number): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true })
  fs.writeFileSync(filePath, content, 'utf-8')
  const date = new Date(mtimeMs)
  fs.utimesSync(filePath, date, date)
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

describe('ProjectTransfer', () => {
  it('exports and imports a complete project bundle including logs, backups, branches, and system map', () => {
    const sourceVault = makeTempDir('cb-export-src-')
    const exportDir = makeTempDir('cb-export-out-')
    const importVault = makeTempDir('cb-import-dest-')

    writeFileWithTime(path.join(sourceVault, 'system-map.md'), '# System Map\nCore architecture', 1000)
    writeFileWithTime(path.join(sourceVault, 'branches', 'auth.md'), '# Auth\nJWT flow', 2000)
    writeFileWithTime(
      path.join(sourceVault, 'logs', '2026-12-07.jsonl'),
      `${JSON.stringify({ id: 'log-1', timestamp: 100, title: 'Init' })}\n`,
      3000
    )
    writeFileWithTime(
      path.join(sourceVault, 'backups', '2026-12-07.jsonl'),
      `${JSON.stringify({ id: 'msg-1', timestamp: 150, message: 'Hello' })}\n`,
      4000
    )

    const project: ProjectEntry = {
      id: 'proj-1',
      name: 'Travel App',
      slug: 'travel-app',
      vaultPath: sourceVault,
      createdAt: 1000
    }

    const bundlePath = path.join(exportDir, 'travel-app.crowbrain')
    const exported = exportProjectBundle(project, bundlePath)
    expect(exported.fileCount).toBe(4)
    expect(fs.existsSync(bundlePath)).toBe(true)

    const imported = importProjectBundle(bundlePath, importVault)
    expect(imported.project.name).toBe('Travel App')
    expect(imported.fileCount).toBe(4)
    expect(fs.readFileSync(path.join(importVault, 'system-map.md'), 'utf-8')).toContain('Core architecture')
    expect(fs.readFileSync(path.join(importVault, 'branches', 'auth.md'), 'utf-8')).toContain('JWT flow')
    expect(fs.readFileSync(path.join(importVault, 'logs', '2026-12-07.jsonl'), 'utf-8')).toContain('log-1')
    expect(fs.readFileSync(path.join(importVault, 'backups', '2026-12-07.jsonl'), 'utf-8')).toContain('msg-1')
  })

  it('moves a project directory to a new location and rejects moving into a subfolder of itself', () => {
    const src = makeTempDir('cb-move-src-')
    const destParent = makeTempDir('cb-move-dest-')
    const dest = path.join(destParent, 'moved-project')

    writeFileWithTime(path.join(src, 'branches', 'ui.md'), '# UI Branch', 5000)

    expect(() => moveProjectDirectory(src, path.join(src, 'nested'))).toThrow()

    moveProjectDirectory(src, dest)
    expect(fs.existsSync(src)).toBe(false)
    expect(fs.readFileSync(path.join(dest, 'branches', 'ui.md'), 'utf-8')).toBe('# UI Branch')
  })

  it('smart-merges logs, backups, and newer notes from an external folder or bundle without losing local entries', () => {
    const localVault = makeTempDir('cb-local-')
    const ssdVault = makeTempDir('cb-ssd-')
    const bundleDir = makeTempDir('cb-bundle-')

    // Local has log-1, newer local-note.md, older shared.md
    writeFileWithTime(
      path.join(localVault, 'logs', '2026-12-07.jsonl'),
      `${JSON.stringify({ id: 'log-1', timestamp: 100, title: 'PC work' })}\n`,
      1000
    )
    writeFileWithTime(path.join(localVault, 'branches', 'local-newer.md'), 'PC newer content', 9000)
    writeFileWithTime(path.join(localVault, 'branches', 'shared.md'), 'Old PC version', 2000)

    // SSD has log-1 (duplicate) + log-2 (new), older local-newer.md, newer shared.md, plus new laptop-only.md
    writeFileWithTime(
      path.join(ssdVault, 'logs', '2026-12-07.jsonl'),
      [
        JSON.stringify({ id: 'log-1', timestamp: 100, title: 'PC work' }),
        JSON.stringify({ id: 'log-2', timestamp: 200, title: 'Laptop vacation work' })
      ].join('\n') + '\n',
      5000
    )
    writeFileWithTime(path.join(ssdVault, 'branches', 'local-newer.md'), 'Stale laptop copy', 3000)
    writeFileWithTime(path.join(ssdVault, 'branches', 'shared.md'), 'Updated laptop version', 8000)
    writeFileWithTime(path.join(ssdVault, 'branches', 'laptop-only.md'), 'New branch from laptop', 7000)

    const result = smartMergeProjectFromSource(localVault, ssdVault)
    expect(result.addedFiles).toBe(1) // laptop-only.md
    expect(result.updatedFiles).toBe(1) // shared.md
    expect(result.mergedJsonlFiles).toBe(1) // 2026-12-07.jsonl
    expect(result.skippedFiles).toBe(1) // local-newer.md kept because local is newer

    expect(fs.readFileSync(path.join(localVault, 'branches', 'local-newer.md'), 'utf-8')).toBe('PC newer content')
    expect(fs.readFileSync(path.join(localVault, 'branches', 'shared.md'), 'utf-8')).toBe('Updated laptop version')
    expect(fs.readFileSync(path.join(localVault, 'branches', 'laptop-only.md'), 'utf-8')).toBe('New branch from laptop')

    const mergedLogs = fs
      .readFileSync(path.join(localVault, 'logs', '2026-12-07.jsonl'), 'utf-8')
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line) as { id: string })
    expect(mergedLogs.map((l) => l.id)).toEqual(['log-1', 'log-2'])

    // Also test smart-merge from an exported .crowbrain bundle
    const laptopBundlePath = path.join(bundleDir, 'laptop.crowbrain')
    writeFileWithTime(
      path.join(ssdVault, 'logs', '2026-12-07.jsonl'),
      JSON.stringify({ id: 'log-3', timestamp: 300, title: 'Third log' }) + '\n',
      9500
    )
    exportProjectBundle(
      { id: 'p1', name: 'Test', vaultPath: ssdVault, createdAt: 1000 },
      laptopBundlePath
    )

    const bundleMerge = smartMergeProjectFromSource(localVault, laptopBundlePath)
    expect(bundleMerge.mergedJsonlFiles).toBe(1)
    const afterBundleLogs = fs
      .readFileSync(path.join(localVault, 'logs', '2026-12-07.jsonl'), 'utf-8')
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line) as { id: string })
    expect(afterBundleLogs.map((l) => l.id)).toEqual(['log-1', 'log-2', 'log-3'])
  })
})
