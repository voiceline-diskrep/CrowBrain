import { describe, it, expect } from 'vitest'
import { isNewerVersion, selectPlatformAsset } from '../updater'

describe('isNewerVersion', () => {
  it('detects patch version increments', () => {
    expect(isNewerVersion('0.0.1', '0.0.2')).toBe(true)
    expect(isNewerVersion('0.1.0', '0.1.1')).toBe(true)
    expect(isNewerVersion('0.0.2', '0.0.1')).toBe(false)
  })

  it('detects minor version increments', () => {
    expect(isNewerVersion('0.1.0', '0.2.0')).toBe(true)
    expect(isNewerVersion('0.1.9', '0.2.0')).toBe(true)
    expect(isNewerVersion('0.2.0', '0.1.9')).toBe(false)
  })

  it('detects major version increments', () => {
    expect(isNewerVersion('0.9.9', '1.0.0')).toBe(true)
    expect(isNewerVersion('1.0.0', '2.0.0')).toBe(true)
    expect(isNewerVersion('2.0.0', '1.9.9')).toBe(false)
  })

  it('returns false for equal versions', () => {
    expect(isNewerVersion('0.1.0', '0.1.0')).toBe(false)
    expect(isNewerVersion('1.2.3', '1.2.3')).toBe(false)
  })

  it('handles v prefix cleanly', () => {
    expect(isNewerVersion('0.1.0', 'v0.2.0')).toBe(true)
    expect(isNewerVersion('v0.1.0', '0.2.0')).toBe(true)
    expect(isNewerVersion('v0.1.0', 'v0.1.0')).toBe(false)
    expect(isNewerVersion('V0.0.1', 'V0.0.2')).toBe(true)
  })

  it('handles prerelease versions and invalid inputs', () => {
    expect(isNewerVersion('1.0.0-alpha', '1.0.0')).toBe(true)
    expect(isNewerVersion('1.0.0', '1.0.0-alpha')).toBe(false)
    expect(isNewerVersion('invalid', '0.1.0')).toBe(false)
    expect(isNewerVersion('0.1.0', 'invalid')).toBe(false)
  })
})

describe('selectPlatformAsset', () => {
  it('selects the Windows exe installer and ignores blockmaps', () => {
    const asset = selectPlatformAsset(
      [
        {
          name: 'CrowBrain-Setup-0.8.0.exe.blockmap',
          browser_download_url: 'https://github.com/example/CrowBrain-Setup-0.8.0.exe.blockmap',
          size: 1000
        },
        {
          name: 'CrowBrain-Setup-0.8.0.exe',
          browser_download_url: 'https://github.com/example/CrowBrain-Setup-0.8.0.exe',
          size: 100000000
        }
      ],
      'win32'
    )
    expect(asset).toEqual({
      assetName: 'CrowBrain-Setup-0.8.0.exe',
      downloadUrl: 'https://github.com/example/CrowBrain-Setup-0.8.0.exe',
      assetSize: 100000000
    })
  })

  it('rejects non-HTTPS download URLs', () => {
    const asset = selectPlatformAsset(
      [
        {
          name: 'CrowBrain-Setup-0.8.0.exe',
          browser_download_url: 'http://insecure.example/CrowBrain-Setup-0.8.0.exe'
        }
      ],
      'win32'
    )
    expect(asset).toBeNull()
  })
})
