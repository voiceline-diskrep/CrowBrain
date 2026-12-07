import fs from 'fs'
import path from 'path'
import type { UpdateCheckResult, UpdateDownloadProgress } from '@shared/types'

interface ParsedVersion {
  major: number
  minor: number
  patch: number
  prerelease: string
}

function parseSemver(version: string): ParsedVersion | null {
  const cleaned = version.trim().replace(/^v/i, '').split('+')[0]
  if (!cleaned) return null

  const dashIndex = cleaned.indexOf('-')
  const core = dashIndex === -1 ? cleaned : cleaned.slice(0, dashIndex)
  const prerelease = dashIndex === -1 ? '' : cleaned.slice(dashIndex + 1)

  const parts = core.split('.')
  if (parts.length === 0 || parts.length > 3) return null

  const nums = parts.map((p) => {
    if (!/^\d+$/.test(p)) return Number.NaN
    return Number.parseInt(p, 10)
  })

  if (nums.some((n) => Number.isNaN(n))) return null

  return {
    major: nums[0] ?? 0,
    minor: nums[1] ?? 0,
    patch: nums[2] ?? 0,
    prerelease
  }
}

export function isNewerVersion(current: string, latest: string): boolean {
  const cur = parseSemver(current)
  const lat = parseSemver(latest)
  if (!cur || !lat) return false

  if (lat.major !== cur.major) return lat.major > cur.major
  if (lat.minor !== cur.minor) return lat.minor > cur.minor
  if (lat.patch !== cur.patch) return lat.patch > cur.patch

  if (cur.prerelease && !lat.prerelease) return true
  if (!cur.prerelease && lat.prerelease) return false
  if (cur.prerelease && lat.prerelease) return lat.prerelease > cur.prerelease

  return false
}

interface GitHubReleaseAsset {
  name?: string
  browser_download_url?: string
  size?: number
}

interface GitHubReleaseResponse {
  tag_name?: string
  html_url?: string
  body?: string
  published_at?: string
  assets?: GitHubReleaseAsset[]
}

export function selectPlatformAsset(
  assets: GitHubReleaseAsset[] | undefined,
  platform: NodeJS.Platform = process.platform
): { downloadUrl: string; assetName: string; assetSize?: number } | null {
  if (!Array.isArray(assets) || assets.length === 0) return null

  const valid = assets.filter(
    (a): a is Required<Pick<GitHubReleaseAsset, 'name' | 'browser_download_url'>> & GitHubReleaseAsset =>
      typeof a.name === 'string' &&
      a.name.length > 0 &&
      typeof a.browser_download_url === 'string' &&
      /^https:\/\//i.test(a.browser_download_url)
  )

  if (valid.length === 0) return null

  const matchers: Array<(name: string) => boolean> =
    platform === 'win32'
      ? [(n) => /\.exe$/i.test(n) && !/\.blockmap$/i.test(n)]
      : platform === 'darwin'
        ? [(n) => /\.dmg$/i.test(n), (n) => /\.zip$/i.test(n)]
        : [(n) => /\.AppImage$/i.test(n), (n) => /\.deb$/i.test(n)]

  for (const matcher of matchers) {
    const found = valid.find((a) => matcher(a.name))
    if (found) {
      return {
        downloadUrl: found.browser_download_url,
        assetName: found.name,
        assetSize: typeof found.size === 'number' ? found.size : undefined
      }
    }
  }

  return null
}

export async function checkForUpdates(
  currentVersion: string,
  repo = 'voiceline-diskrep/CrowBrain'
): Promise<UpdateCheckResult> {
  const fallbackUrl = `https://github.com/${repo}/releases`
  const baseResult: UpdateCheckResult = {
    currentVersion,
    latestVersion: currentVersion,
    hasUpdate: false,
    releaseUrl: fallbackUrl,
    releaseNotes: '',
    publishedAt: ''
  }

  try {
    const response = await fetch(`https://api.github.com/repos/${repo}/releases/latest`, {
      headers: {
        'User-Agent': 'CrowBrain',
        Accept: 'application/vnd.github+json'
      }
    })

    if (response.status === 404) {
      return baseResult
    }

    if (!response.ok) {
      return {
        ...baseResult,
        error: `GitHub API returned status ${response.status}`
      }
    }

    const data = (await response.json()) as GitHubReleaseResponse
    const rawTag = data.tag_name ?? currentVersion
    const latestVersion = rawTag.replace(/^v/i, '')
    const hasUpdate = isNewerVersion(currentVersion, rawTag)
    const asset = selectPlatformAsset(data.assets)

    return {
      currentVersion,
      latestVersion,
      hasUpdate,
      releaseUrl: data.html_url ?? fallbackUrl,
      releaseNotes: data.body ?? '',
      publishedAt: data.published_at ?? '',
      ...(asset ? asset : {})
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unknown error checking for updates'
    return {
      ...baseResult,
      error: message
    }
  }
}

export async function downloadUpdateAsset(
  downloadUrl: string,
  assetName: string | undefined,
  targetDir: string,
  onProgress?: (progress: UpdateDownloadProgress) => void
): Promise<{ filePath: string }> {
  if (!/^https:\/\//i.test(downloadUrl)) {
    throw new Error('Update download URL must use HTTPS.')
  }

  const safeName = path.basename(assetName || 'CrowBrain-Setup.exe').replace(/[^\w.\-]/g, '_')
  fs.mkdirSync(targetDir, { recursive: true })
  const destPath = path.join(targetDir, safeName)
  const tempPath = `${destPath}.downloading`

  const response = await fetch(downloadUrl, {
    headers: {
      'User-Agent': 'CrowBrain'
    },
    redirect: 'follow'
  })

  if (!response.ok || !response.body) {
    throw new Error(`Failed to download update (HTTP ${response.status})`)
  }

  const totalBytes = Number(response.headers.get('content-length') ?? 0)
  let downloadedBytes = 0
  let lastEmit = 0

  const writer = fs.createWriteStream(tempPath)
  const reader = response.body.getReader()

  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      if (value) {
        downloadedBytes += value.byteLength
        if (!writer.write(value)) {
          await new Promise<void>((resolve) => writer.once('drain', resolve))
        }
        const now = Date.now()
        if (now - lastEmit >= 120) {
          lastEmit = now
          const percent =
            totalBytes > 0 ? Math.min(99, Math.round((downloadedBytes / totalBytes) * 100)) : 0
          onProgress?.({
            status: 'downloading',
            percent,
            downloadedBytes,
            totalBytes
          })
        }
      }
    }

    await new Promise<void>((resolve, reject) => {
      writer.on('error', reject)
      writer.end(resolve)
    })

    if (fs.existsSync(destPath)) {
      fs.rmSync(destPath, { force: true })
    }
    fs.renameSync(tempPath, destPath)

    onProgress?.({
      status: 'ready',
      percent: 100,
      downloadedBytes,
      totalBytes: totalBytes || downloadedBytes,
      filePath: destPath
    })

    return { filePath: destPath }
  } catch (err) {
    writer.destroy()
    if (fs.existsSync(tempPath)) {
      fs.rmSync(tempPath, { force: true })
    }
    const message = err instanceof Error ? err.message : 'Download failed'
    onProgress?.({
      status: 'error',
      percent: 0,
      downloadedBytes,
      totalBytes,
      error: message
    })
    throw err
  }
}
