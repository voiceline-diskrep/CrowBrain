import fs from 'fs'
import path from 'path'
import zlib from 'zlib'
import type { ProjectEntry } from '@shared/types'

export const CROWBRAIN_BUNDLE_EXTENSION = 'crowbrain'
export const CROWBRAIN_BUNDLE_VERSION = 1

export interface BundleFileEntry {
  relativePath: string
  mtimeMs: number
  contentBase64: string
}

export interface CrowBrainProjectBundle {
  format: 'crowbrain-project-bundle'
  version: number
  exportedAt: number
  project: {
    id: string
    name: string
    slug?: string
    createdAt: number
    updatedAt?: number
  }
  files: BundleFileEntry[]
}

export interface ExportBundleResult {
  filePath: string
  fileCount: number
}

export interface ImportBundleResult {
  project: CrowBrainProjectBundle['project']
  vaultPath: string
  fileCount: number
}

export interface SmartMergeResult {
  addedFiles: number
  updatedFiles: number
  mergedJsonlFiles: number
  skippedFiles: number
  totalProcessed: number
}

interface SourceFileItem {
  relativePath: string
  mtimeMs: number
  buffer: Buffer
}

function toPosixPath(relPath: string): string {
  return relPath.split(path.sep).join('/')
}

function resolveSafeTarget(baseDir: string, relPath: string): string {
  const normalized = path.normalize(relPath).replace(/^([/\\])+/, '')
  const resolvedBase = path.resolve(baseDir)
  const resolvedTarget = path.resolve(resolvedBase, normalized)
  if (
    resolvedTarget !== resolvedBase &&
    !resolvedTarget.startsWith(`${resolvedBase}${path.sep}`)
  ) {
    throw new Error(`Unsafe relative path in bundle: ${relPath}`)
  }
  return resolvedTarget
}

function collectDirectoryFiles(rootDir: string, currentDir = rootDir): SourceFileItem[] {
  if (!fs.existsSync(currentDir)) {
    return []
  }

  const items: SourceFileItem[] = []
  const entries = fs.readdirSync(currentDir, { withFileTypes: true })

  for (const entry of entries) {
    if (entry.name === '.git' || entry.name === '.DS_Store' || entry.name === 'Thumbs.db') {
      continue
    }

    const fullPath = path.join(currentDir, entry.name)
    if (entry.isDirectory()) {
      items.push(...collectDirectoryFiles(rootDir, fullPath))
    } else if (entry.isFile()) {
      const stat = fs.statSync(fullPath)
      const relativePath = toPosixPath(path.relative(rootDir, fullPath))
      items.push({
        relativePath,
        mtimeMs: stat.mtimeMs,
        buffer: fs.readFileSync(fullPath)
      })
    }
  }

  return items
}

function applyMtime(filePath: string, mtimeMs: number): void {
  if (!Number.isFinite(mtimeMs) || mtimeMs <= 0) {
    return
  }
  const time = new Date(mtimeMs)
  try {
    fs.utimesSync(filePath, time, time)
  } catch {
    // Ignore timestamp errors on filesystems that restrict utimes
  }
}

export function exportProjectBundle(
  project: ProjectEntry,
  outputFilePath: string
): ExportBundleResult {
  const vaultRoot = path.resolve(project.vaultPath)
  const sourceFiles = collectDirectoryFiles(vaultRoot)

  const bundle: CrowBrainProjectBundle = {
    format: 'crowbrain-project-bundle',
    version: CROWBRAIN_BUNDLE_VERSION,
    exportedAt: Date.now(),
    project: {
      id: project.id,
      name: project.name,
      slug: project.slug,
      createdAt: project.createdAt,
      updatedAt: project.updatedAt
    },
    files: sourceFiles.map((item) => ({
      relativePath: item.relativePath,
      mtimeMs: item.mtimeMs,
      contentBase64: item.buffer.toString('base64')
    }))
  }

  const json = JSON.stringify(bundle)
  const compressed = zlib.gzipSync(Buffer.from(json, 'utf-8'))
  const resolvedOut = path.resolve(outputFilePath)
  fs.mkdirSync(path.dirname(resolvedOut), { recursive: true })
  fs.writeFileSync(resolvedOut, compressed)

  return {
    filePath: resolvedOut,
    fileCount: sourceFiles.length
  }
}

export function readProjectBundle(bundleFilePath: string): CrowBrainProjectBundle {
  const resolved = path.resolve(bundleFilePath)
  const raw = fs.readFileSync(resolved)

  let jsonText: string
  try {
    jsonText = zlib.gunzipSync(raw).toString('utf-8')
  } catch {
    // Fallback in case an uncompressed JSON bundle is provided
    jsonText = raw.toString('utf-8')
  }

  const parsed = JSON.parse(jsonText) as Partial<CrowBrainProjectBundle>
  if (
    parsed.format !== 'crowbrain-project-bundle' ||
    typeof parsed.version !== 'number' ||
    !parsed.project ||
    !Array.isArray(parsed.files)
  ) {
    throw new Error('Invalid CrowBrain project bundle file')
  }

  return parsed as CrowBrainProjectBundle
}

export function importProjectBundle(
  bundleFilePath: string,
  targetVaultPath: string
): ImportBundleResult {
  const bundle = readProjectBundle(bundleFilePath)
  const resolvedVault = path.resolve(targetVaultPath)
  fs.mkdirSync(resolvedVault, { recursive: true })

  for (const file of bundle.files) {
    const targetFile = resolveSafeTarget(resolvedVault, file.relativePath)
    fs.mkdirSync(path.dirname(targetFile), { recursive: true })
    fs.writeFileSync(targetFile, Buffer.from(file.contentBase64, 'base64'))
    applyMtime(targetFile, file.mtimeMs)
  }

  return {
    project: bundle.project,
    vaultPath: resolvedVault,
    fileCount: bundle.files.length
  }
}

export function moveProjectDirectory(sourcePath: string, destinationPath: string): void {
  const resolvedSource = path.resolve(sourcePath)
  const resolvedDest = path.resolve(destinationPath)

  if (resolvedSource.toLowerCase() === resolvedDest.toLowerCase()) {
    return
  }

  if (resolvedDest.toLowerCase().startsWith(`${resolvedSource.toLowerCase()}${path.sep}`)) {
    throw new Error('Destination folder cannot be inside the current project folder')
  }

  fs.mkdirSync(resolvedDest, { recursive: true })

  if (fs.existsSync(resolvedSource)) {
    fs.cpSync(resolvedSource, resolvedDest, {
      recursive: true,
      force: true,
      preserveTimestamps: true
    })
    fs.rmSync(resolvedSource, { recursive: true, force: true })
  }
}

function mergeJsonlBuffers(localBuf: Buffer, incomingBuf: Buffer): { buffer: Buffer; changed: boolean } {
  const parseLines = (buf: Buffer): Array<{ key: string; timestamp: number; raw: string }> => {
    const lines = buf
      .toString('utf-8')
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean)

    return lines.map((line) => {
      try {
        const obj = JSON.parse(line) as { id?: unknown; timestamp?: unknown }
        const id = typeof obj.id === 'string' && obj.id.trim() ? obj.id.trim() : null
        const timestamp = typeof obj.timestamp === 'number' ? obj.timestamp : 0
        return {
          key: id ? `id:${id}` : `raw:${line}`,
          timestamp,
          raw: line
        }
      } catch {
        return {
          key: `raw:${line}`,
          timestamp: 0,
          raw: line
        }
      }
    })
  }

  const localItems = parseLines(localBuf)
  const incomingItems = parseLines(incomingBuf)
  const mergedMap = new Map<string, { timestamp: number; raw: string }>()

  for (const item of localItems) {
    mergedMap.set(item.key, { timestamp: item.timestamp, raw: item.raw })
  }

  let hasNew = false
  for (const item of incomingItems) {
    if (!mergedMap.has(item.key)) {
      mergedMap.set(item.key, { timestamp: item.timestamp, raw: item.raw })
      hasNew = true
    }
  }

  if (!hasNew) {
    return { buffer: localBuf, changed: false }
  }

  const sorted = Array.from(mergedMap.values()).sort((a, b) => a.timestamp - b.timestamp)
  const output = `${sorted.map((item) => item.raw).join('\n')}\n`
  return { buffer: Buffer.from(output, 'utf-8'), changed: true }
}

function loadSourceItems(sourcePath: string): SourceFileItem[] {
  const resolved = path.resolve(sourcePath)
  if (!fs.existsSync(resolved)) {
    throw new Error(`Source not found: ${resolved}`)
  }

  const stat = fs.statSync(resolved)
  if (stat.isDirectory()) {
    return collectDirectoryFiles(resolved)
  }

  const bundle = readProjectBundle(resolved)
  return bundle.files.map((file) => ({
    relativePath: file.relativePath,
    mtimeMs: file.mtimeMs,
    buffer: Buffer.from(file.contentBase64, 'base64')
  }))
}

export function smartMergeProjectFromSource(
  targetVaultPath: string,
  sourcePath: string
): SmartMergeResult {
  const resolvedTarget = path.resolve(targetVaultPath)
  const resolvedSource = path.resolve(sourcePath)

  if (resolvedTarget.toLowerCase() === resolvedSource.toLowerCase()) {
    return {
      addedFiles: 0,
      updatedFiles: 0,
      mergedJsonlFiles: 0,
      skippedFiles: 0,
      totalProcessed: 0
    }
  }

  fs.mkdirSync(resolvedTarget, { recursive: true })
  const sourceItems = loadSourceItems(resolvedSource)

  let addedFiles = 0
  let updatedFiles = 0
  let mergedJsonlFiles = 0
  let skippedFiles = 0

  for (const item of sourceItems) {
    const destFile = resolveSafeTarget(resolvedTarget, item.relativePath)
    const existsLocally = fs.existsSync(destFile)

    if (!existsLocally) {
      fs.mkdirSync(path.dirname(destFile), { recursive: true })
      fs.writeFileSync(destFile, item.buffer)
      applyMtime(destFile, item.mtimeMs)
      addedFiles += 1
      continue
    }

    const localBuffer = fs.readFileSync(destFile)
    if (localBuffer.equals(item.buffer)) {
      skippedFiles += 1
      continue
    }

    if (item.relativePath.toLowerCase().endsWith('.jsonl')) {
      const merged = mergeJsonlBuffers(localBuffer, item.buffer)
      if (merged.changed) {
        fs.writeFileSync(destFile, merged.buffer)
        mergedJsonlFiles += 1
      } else {
        skippedFiles += 1
      }
      continue
    }

    const localStat = fs.statSync(destFile)
    if (item.mtimeMs > localStat.mtimeMs) {
      fs.writeFileSync(destFile, item.buffer)
      applyMtime(destFile, item.mtimeMs)
      updatedFiles += 1
    } else {
      skippedFiles += 1
    }
  }

  return {
    addedFiles,
    updatedFiles,
    mergedJsonlFiles,
    skippedFiles,
    totalProcessed: sourceItems.length
  }
}
