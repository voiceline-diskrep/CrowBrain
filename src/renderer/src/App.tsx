import { useCallback, useEffect, useRef, useState } from 'react'
import type { ReactElement } from 'react'
import { Download, ExternalLink, Folder, FileArchive, X } from 'lucide-react'
import type {
  AppSettings,
  CustomThemeTokens,
  GitSyncStatus,
  SyncStatus,
  UpdateCheckResult,
  UpdateDownloadProgress,
  VaultNote
} from '@shared/types'
import { BackupsView } from './components/BackupsView'
import { BranchesView } from './components/BranchesView'
import { LogsView } from './components/LogsView'
import { McpConnectView } from './components/McpConnectView'
import { RulesView } from './components/RulesView'
import { SettingsView } from './components/SettingsView'
import { Sidebar } from './components/Sidebar'
import { SystemMapView } from './components/SystemMapView'
import type { NavTab } from './components/types'

const DEFAULT_CUSTOM_THEME: CustomThemeTokens = {
  background: '#0a0a0a',
  surface: '#121212',
  surfaceAlt: '#1c1c1e',
  border: '#2a2a2d',
  text: '#f4f4f5',
  textMuted: '#8e8e93',
  accent: '#e4e4e7',
  accentText: '#0a0a0a'
}

const DEFAULT_SETTINGS: AppSettings = {
  vaultPath: '',
  projects: [],
  activeProjectId: 'default',
  theme: 'dark',
  customTheme: DEFAULT_CUSTOM_THEME,
  animationSpeed: 'normal',
  mcpPort: 3345,
  checkUpdatesOnStartup: false,
  googleDrive: {
    clientId: '',
    clientSecret: '',
    autoSync: true,
    syncIntervalSeconds: 60
  },
  gitSync: {
    repoUrl: '',
    branch: 'main',
    syncRootPath: '',
    autoSync: false,
    syncIntervalSeconds: 60
  }
}

const CUSTOM_CSS_VARS: Array<[string, keyof CustomThemeTokens]> = [
  ['--cb-bg', 'background'],
  ['--cb-surface', 'surface'],
  ['--cb-surface-alt', 'surfaceAlt'],
  ['--cb-border', 'border'],
  ['--cb-text', 'text'],
  ['--cb-text-muted', 'textMuted'],
  ['--cb-accent', 'accent'],
  ['--cb-accent-text', 'accentText']
]

export function App(): ReactElement {
  const [activeTab, setActiveTab] = useState<NavTab>('branches')
  const [settings, setSettings] = useState<AppSettings>(DEFAULT_SETTINGS)
  const [notes, setNotes] = useState<VaultNote[]>([])
  const [selectedNotePath, setSelectedNotePath] = useState<string | null>(null)
  const [mcpRunning, setMcpRunning] = useState<boolean>(false)
  const [mcpPort, setMcpPort] = useState<number>(3345)
  const [appVersion, setAppVersion] = useState<string>('0.8.0')
  const [syncStatus, setSyncStatus] = useState<SyncStatus>({ connected: false, state: 'idle' })
  const [gitSyncStatus, setGitSyncStatus] = useState<GitSyncStatus>({
    configured: false,
    state: 'idle'
  })
  const [availableUpdate, setAvailableUpdate] = useState<UpdateCheckResult | null>(null)
  const [updateProgress, setUpdateProgress] = useState<UpdateDownloadProgress | null>(null)
  const [backupsRevision, setBackupsRevision] = useState<number>(0)
  const [logsRevision, setLogsRevision] = useState<number>(0)
  const [projectNotice, setProjectNotice] = useState<{ kind: 'info' | 'error'; text: string } | null>(null)
  const [updatingProjectId, setUpdatingProjectId] = useState<string | null>(null)
  const activeProjectIdRef = useRef<string>(settings.activeProjectId)

  useEffect(() => {
    activeProjectIdRef.current = settings.activeProjectId
  }, [settings.activeProjectId])

  const refreshNotes = useCallback(async () => {
    try {
      const list = await window.crowbrain.getNotes()
      setNotes(list)
    } catch (err) {
      console.error('Failed to load vault notes:', err)
    }
  }, [])

  const refreshStatus = useCallback(async () => {
    try {
      const status = await window.crowbrain.getStatus()
      setMcpRunning(status.mcpRunning)
      setMcpPort(status.mcpPort)
    } catch (err) {
      console.error('Failed to load status:', err)
    }
  }, [])

  useEffect(() => {
    let mounted = true
    async function init(): Promise<void> {
      try {
        const [loadedSettings, loadedVersion, loadedSync, loadedGitSync] = await Promise.all([
          window.crowbrain.getSettings(),
          window.crowbrain.getVersion(),
          window.crowbrain.getSyncStatus(),
          window.crowbrain.getGitSyncStatus()
        ])
        if (!mounted) return
        setSettings(loadedSettings)
        setAppVersion(loadedVersion)
        setSyncStatus(loadedSync)
        setGitSyncStatus(loadedGitSync)
      } catch (err) {
        console.error('Failed to initialize settings:', err)
      }
      await Promise.all([refreshNotes(), refreshStatus()])
    }
    void init()
    const unsubscribeSync = window.crowbrain.onSyncStatus((nextStatus) => {
      setSyncStatus(nextStatus)
      if (nextStatus.state === 'idle' && nextStatus.lastSyncedAt) {
        void window.crowbrain.getSettings().then(setSettings)
        void refreshNotes()
      }
    })
    const unsubscribeGitSync = window.crowbrain.onGitSyncStatus((nextStatus) => {
      setGitSyncStatus(nextStatus)
      if (nextStatus.state === 'idle' && nextStatus.lastSyncedAt) {
        void window.crowbrain.getSettings().then(setSettings)
        void refreshNotes()
      }
    })
    const unsubscribeVaultChange = window.crowbrain.onVaultChange((event) => {
      if (event.projectId !== activeProjectIdRef.current) return
      if (event.kind === 'backups') {
        setBackupsRevision((r) => r + 1)
      } else if (event.kind === 'logs') {
        setLogsRevision((r) => r + 1)
      } else {
        void refreshNotes()
      }
    })
    const unsubscribeUpdate = window.crowbrain.onUpdateAvailable((result) => {
      if (result.hasUpdate) {
        setAvailableUpdate(result)
      }
    })
    const unsubscribeUpdateProgress = window.crowbrain.onUpdateProgress((progress) => {
      setUpdateProgress(progress)
    })
    return () => {
      mounted = false
      unsubscribeSync()
      unsubscribeGitSync()
      unsubscribeVaultChange()
      unsubscribeUpdate()
      unsubscribeUpdateProgress()
    }
  }, [refreshNotes, refreshStatus])

  // Apply theme and animation attributes + custom CSS variables
  useEffect(() => {
    const root = document.documentElement
    root.setAttribute('data-theme', settings.theme)
    root.setAttribute('data-animation', settings.animationSpeed)

    if (settings.theme === 'custom') {
      for (const [cssVar, tokenKey] of CUSTOM_CSS_VARS) {
        root.style.setProperty(cssVar, settings.customTheme[tokenKey])
      }
    } else {
      for (const [cssVar] of CUSTOM_CSS_VARS) {
        root.style.removeProperty(cssVar)
      }
    }
  }, [settings.theme, settings.customTheme, settings.animationSpeed])

  const handleUpdateSettings = async (partial: Partial<AppSettings>): Promise<void> => {
    try {
      const updated = await window.crowbrain.setSettings(partial)
      setSettings(updated)
      if (typeof partial.mcpPort === 'number') {
        await refreshStatus()
      }
    } catch (err) {
      console.error('Failed to update settings:', err)
    }
  }

  const handleSelectVaultDirectory = async (): Promise<void> => {
    try {
      const selected = await window.crowbrain.selectVaultDirectory()
      if (selected) {
        const updated = await window.crowbrain.getSettings()
        setSettings(updated)
        setSelectedNotePath(null)
        await Promise.all([refreshNotes(), refreshStatus()])
      }
    } catch (err) {
      console.error('Failed to select vault directory:', err)
    }
  }

  const handleCreateProject = async (name: string): Promise<void> => {
    try {
      const updated = await window.crowbrain.createProject(name)
      setSettings(updated)
      setSelectedNotePath(null)
      await Promise.all([refreshNotes(), refreshStatus()])
    } catch (err) {
      console.error('Failed to create project:', err)
    }
  }

  const handleSwitchProject = async (projectId: string): Promise<void> => {
    if (projectId === settings.activeProjectId) return
    try {
      const updated = await window.crowbrain.switchProject(projectId)
      setSettings(updated)
      setSelectedNotePath(null)
      await Promise.all([refreshNotes(), refreshStatus()])
    } catch (err) {
      console.error('Failed to switch project:', err)
    }
  }

  const handleRenameProject = async (projectId: string, newName: string): Promise<void> => {
    try {
      const updated = await window.crowbrain.renameProject(projectId, newName)
      setSettings(updated)
    } catch (err) {
      console.error('Failed to rename project:', err)
    }
  }

  const handleDownloadUpdate = useCallback(async (update: UpdateCheckResult): Promise<void> => {
    if (!update.downloadUrl) return
    setUpdateProgress({
      status: 'downloading',
      percent: 0,
      downloadedBytes: 0,
      totalBytes: update.assetSize ?? 0
    })
    const res = await window.crowbrain.downloadUpdate(update.downloadUrl, update.assetName)
    if (!res.ok) {
      setUpdateProgress({
        status: 'error',
        percent: 0,
        downloadedBytes: 0,
        totalBytes: 0,
        error: res.error ?? 'Failed to download update.'
      })
    } else if (res.filePath) {
      setUpdateProgress({
        status: 'ready',
        percent: 100,
        downloadedBytes: update.assetSize ?? 0,
        totalBytes: update.assetSize ?? 0,
        filePath: res.filePath
      })
    }
  }, [])

  const handleInstallUpdate = useCallback(async (filePath: string): Promise<void> => {
    const res = await window.crowbrain.installUpdate(filePath)
    if (!res.ok) {
      setUpdateProgress({
        status: 'error',
        percent: 0,
        downloadedBytes: 0,
        totalBytes: 0,
        error: res.error ?? 'Failed to launch installer.'
      })
    }
  }, [])

  const handleDeleteProject = async (projectId: string): Promise<void> => {
    try {
      const updated = await window.crowbrain.deleteProject(projectId)
      setSettings(updated)
      setSelectedNotePath(null)
      await Promise.all([refreshNotes(), refreshStatus()])
    } catch (err) {
      console.error('Failed to delete project:', err)
    }
  }

  const handleTogglePinProject = async (projectId: string): Promise<void> => {
    try {
      const updated = await window.crowbrain.togglePinProject(projectId)
      setSettings(updated)
    } catch (err) {
      console.error('Failed to toggle pin:', err)
    }
  }

  const handleExportProject = async (projectId: string): Promise<void> => {
    try {
      const res = await window.crowbrain.exportProject(projectId)
      if (res.canceled) return
      if (res.error) {
        setProjectNotice({ kind: 'error', text: res.error })
        return
      }
      setProjectNotice({
        kind: 'info',
        text: `Exported "${res.projectName ?? 'Project'}" (${res.fileCount ?? 0} files) to ${res.filePath}`
      })
    } catch (err) {
      setProjectNotice({
        kind: 'error',
        text: `Failed to export project: ${err instanceof Error ? err.message : String(err)}`
      })
    }
  }

  const handleImportProject = async (): Promise<void> => {
    try {
      const res = await window.crowbrain.importProject()
      if (res.canceled) return
      if (res.error) {
        setProjectNotice({ kind: 'error', text: res.error })
        return
      }
      if (res.settings) {
        setSettings(res.settings)
      }
      setSelectedNotePath(null)
      await Promise.all([refreshNotes(), refreshStatus()])
      setBackupsRevision((prev) => prev + 1)
      setLogsRevision((prev) => prev + 1)
      setProjectNotice({
        kind: 'info',
        text: `Imported "${res.projectName ?? 'Project'}" (${res.fileCount ?? 0} files) to ${res.filePath}`
      })
    } catch (err) {
      setProjectNotice({
        kind: 'error',
        text: `Failed to import project: ${err instanceof Error ? err.message : String(err)}`
      })
    }
  }

  const handleMoveProject = async (projectId: string): Promise<void> => {
    try {
      const res = await window.crowbrain.moveProject(projectId)
      if (res.canceled) return
      if (res.error) {
        setProjectNotice({ kind: 'error', text: res.error })
        return
      }
      if (res.settings) {
        setSettings(res.settings)
      }
      await Promise.all([refreshNotes(), refreshStatus()])
      setProjectNotice({
        kind: 'info',
        text: `Moved "${res.projectName ?? 'Project'}" to ${res.filePath}`
      })
    } catch (err) {
      setProjectNotice({
        kind: 'error',
        text: `Failed to move project: ${err instanceof Error ? err.message : String(err)}`
      })
    }
  }

  const handleUpdateProjectFromSource = async (
    projectId: string,
    sourceMode: 'folder' | 'file'
  ): Promise<void> => {
    setUpdatingProjectId(null)
    try {
      const res = await window.crowbrain.updateProjectFromSource(projectId, sourceMode)
      if (res.canceled) return
      if (res.error) {
        setProjectNotice({ kind: 'error', text: res.error })
        return
      }
      if (res.settings) {
        setSettings(res.settings)
      }
      await Promise.all([refreshNotes(), refreshStatus()])
      setBackupsRevision((prev) => prev + 1)
      setLogsRevision((prev) => prev + 1)
      const s = res.mergeSummary
      setProjectNotice({
        kind: 'info',
        text: s
          ? `Updated "${res.projectName ?? 'Project'}": ${s.addedFiles} added, ${s.updatedFiles} updated, ${s.mergedJsonlFiles} log/backup files merged.`
          : `Updated "${res.projectName ?? 'Project'}".`
      })
    } catch (err) {
      setProjectNotice({
        kind: 'error',
        text: `Failed to update project: ${err instanceof Error ? err.message : String(err)}`
      })
    }
  }

  const handleSelectGitSyncRoot = async (): Promise<void> => {
    try {
      const selected = await window.crowbrain.selectGitSyncRoot()
      if (selected) {
        const updated = await window.crowbrain.getSettings()
        setSettings(updated)
      }
    } catch (err) {
      console.error('Failed to select projects root folder:', err)
    }
  }

  const handleSelectNoteFromSidebar = (note: VaultNote): void => {
    const normalized = note.path.replace(/\\/g, '/')
    if (normalized === 'system-map.md') {
      setActiveTab('system-map')
      return
    }
    if (normalized.startsWith('rules/')) {
      setActiveTab('rules')
      return
    }
    setSelectedNotePath(note.path)
    setActiveTab('branches')
  }

  return (
    <div
      className="h-screen w-screen flex overflow-hidden cb-transition"
      style={{
        backgroundColor: 'var(--cb-bg)',
        color: 'var(--cb-text)'
      }}
    >
      <Sidebar
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        projects={settings.projects}
        activeProjectId={settings.activeProjectId}
        onSelectProject={(id) => void handleSwitchProject(id)}
        onCreateProject={(name) => void handleCreateProject(name)}
        onRenameProject={(id, name) => void handleRenameProject(id, name)}
        onDeleteProject={(id) => void handleDeleteProject(id)}
        onTogglePinProject={(id) => void handleTogglePinProject(id)}
        onExportProject={(id) => void handleExportProject(id)}
        onImportProject={() => void handleImportProject()}
        onMoveProject={(id) => void handleMoveProject(id)}
        onUpdateProject={(id) => setUpdatingProjectId(id)}
        notes={notes}
        selectedNotePath={selectedNotePath}
        onSelectNote={handleSelectNoteFromSidebar}
        mcpRunning={mcpRunning}
        mcpPort={mcpPort}
      />

      <main className="flex-1 min-w-0 h-full flex flex-col overflow-hidden">
        {projectNotice && (
          <div
            className="px-4 py-2 flex items-center justify-between gap-3 text-xs shrink-0"
            style={{
              backgroundColor: 'var(--cb-surface-alt)',
              borderBottom: '1px solid var(--cb-border)',
              color: projectNotice.kind === 'error' ? '#ef4444' : 'var(--cb-text)'
            }}
          >
            <span className="truncate">{projectNotice.text}</span>
            <button
              type="button"
              onClick={() => setProjectNotice(null)}
              className="p-0.5 rounded opacity-70 hover:opacity-100 cursor-pointer shrink-0"
            >
              <X size={13} />
            </button>
          </div>
        )}
        {availableUpdate && (
          <div
            className="px-4 py-2 flex items-center justify-between gap-3 text-xs shrink-0"
            style={{
              backgroundColor: 'var(--cb-surface-alt)',
              borderBottom: '1px solid var(--cb-border)',
              color: 'var(--cb-text)'
            }}
          >
            <div className="flex items-center gap-2 min-w-0">
              <Download size={13} className="shrink-0" />
              <span className="truncate">
                {updateProgress?.status === 'downloading'
                  ? `Downloading v${availableUpdate.latestVersion} (${updateProgress.percent}%)`
                  : updateProgress?.status === 'ready'
                    ? `v${availableUpdate.latestVersion} is ready to install`
                    : updateProgress?.status === 'error'
                      ? `Update download failed: ${updateProgress.error ?? 'Unknown error'}`
                      : `Update available: v${availableUpdate.latestVersion} (current v${availableUpdate.currentVersion})`}
              </span>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              {updateProgress?.status === 'ready' && updateProgress.filePath ? (
                <button
                  type="button"
                  onClick={() => void handleInstallUpdate(updateProgress.filePath!)}
                  className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded font-medium cursor-pointer"
                  style={{
                    backgroundColor: 'var(--cb-accent)',
                    color: 'var(--cb-accent-text)'
                  }}
                >
                  <Download size={11} />
                  <span>Install & Restart</span>
                </button>
              ) : updateProgress?.status === 'downloading' ? (
                <div
                  className="w-24 h-1.5 rounded overflow-hidden"
                  style={{ backgroundColor: 'var(--cb-border)' }}
                >
                  <div
                    className="h-full transition-all"
                    style={{
                      width: `${updateProgress.percent}%`,
                      backgroundColor: 'var(--cb-accent)'
                    }}
                  />
                </div>
              ) : availableUpdate.downloadUrl ? (
                <button
                  type="button"
                  onClick={() => void handleDownloadUpdate(availableUpdate)}
                  className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded font-medium cursor-pointer"
                  style={{
                    backgroundColor: 'var(--cb-accent)',
                    color: 'var(--cb-accent-text)'
                  }}
                >
                  <Download size={11} />
                  <span>Download Update</span>
                </button>
              ) : (
                availableUpdate.releaseUrl && (
                  <a
                    href={availableUpdate.releaseUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded font-medium"
                    style={{
                      backgroundColor: 'var(--cb-accent)',
                      color: 'var(--cb-accent-text)'
                    }}
                  >
                    <span>Download</span>
                    <ExternalLink size={11} />
                  </a>
                )
              )}
              <button
                type="button"
                onClick={() => setAvailableUpdate(null)}
                title="Dismiss"
                className="p-0.5 rounded cursor-pointer opacity-70 hover:opacity-100"
              >
                <X size={13} />
              </button>
            </div>
          </div>
        )}
        <div key={activeTab} className="flex-1 min-h-0 cb-view-enter">
          {activeTab === 'branches' && (
            <BranchesView
              key={settings.activeProjectId}
              notes={notes}
              selectedNotePath={selectedNotePath}
              onSelectNotePath={setSelectedNotePath}
              onRefreshNotes={refreshNotes}
            />
          )}

          {activeTab === 'backups' && (
            <BackupsView key={settings.activeProjectId} refreshSignal={backupsRevision} />
          )}

          {activeTab === 'logs' && (
            <LogsView key={settings.activeProjectId} refreshSignal={logsRevision} />
          )}

          {activeTab === 'system-map' && (
            <SystemMapView key={settings.activeProjectId} onRefreshNotes={refreshNotes} />
          )}

          {activeTab === 'rules' && (
            <RulesView key={settings.activeProjectId} onRefreshNotes={refreshNotes} />
          )}

          {activeTab === 'mcp' && (
            <McpConnectView
              mcpRunning={mcpRunning}
              mcpPort={mcpPort}
              projects={settings.projects}
              onRefreshStatus={refreshStatus}
            />
          )}

          {activeTab === 'settings' && (
            <SettingsView
              settings={settings}
              appVersion={appVersion}
              syncStatus={syncStatus}
              gitSyncStatus={gitSyncStatus}
              updateProgress={updateProgress}
              onUpdateSettings={handleUpdateSettings}
              onSelectVaultDirectory={handleSelectVaultDirectory}
              onSelectGitSyncRoot={handleSelectGitSyncRoot}
              onDownloadUpdate={handleDownloadUpdate}
              onInstallUpdate={handleInstallUpdate}
            />
          )}
        </div>
      </main>

      {updatingProjectId && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
          onClick={() => setUpdatingProjectId(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm rounded-lg p-4 shadow-xl space-y-3 cb-modal-enter"
            style={{
              backgroundColor: 'var(--cb-surface)',
              border: '1px solid var(--cb-border)',
              color: 'var(--cb-text)'
            }}
          >
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold">
                Update &ldquo;
                {settings.projects.find((p) => p.id === updatingProjectId)?.name ?? 'Project'}
                &rdquo;
              </h3>
              <button
                type="button"
                onClick={() => setUpdatingProjectId(null)}
                className="p-1 rounded opacity-70 hover:opacity-100 cursor-pointer"
              >
                <X size={14} />
              </button>
            </div>
            <p className="text-xs leading-relaxed" style={{ color: 'var(--cb-text-muted)' }}>
              Smart-merges logs, message backups, branches, and newer notes from your external drive
              or exported bundle without losing local entries.
            </p>
            <div className="grid grid-cols-1 gap-2 pt-1">
              <button
                type="button"
                onClick={() => void handleUpdateProjectFromSource(updatingProjectId, 'folder')}
                className="flex items-center gap-2.5 px-3 py-2.5 rounded-md text-xs font-medium text-left cursor-pointer cb-transition hover:opacity-90"
                style={{
                  backgroundColor: 'var(--cb-surface-alt)',
                  border: '1px solid var(--cb-border)',
                  color: 'var(--cb-text)'
                }}
              >
                <Folder size={15} className="shrink-0" />
                <div>
                  <div>Select Folder on External Drive / SSD</div>
                  <div className="text-[11px]" style={{ color: 'var(--cb-text-muted)' }}>
                    Merge directly from a project vault folder
                  </div>
                </div>
              </button>
              <button
                type="button"
                onClick={() => void handleUpdateProjectFromSource(updatingProjectId, 'file')}
                className="flex items-center gap-2.5 px-3 py-2.5 rounded-md text-xs font-medium text-left cursor-pointer cb-transition hover:opacity-90"
                style={{
                  backgroundColor: 'var(--cb-surface-alt)',
                  border: '1px solid var(--cb-border)',
                  color: 'var(--cb-text)'
                }}
              >
                <FileArchive size={15} className="shrink-0" />
                <div>
                  <div>Select .crowbrain Bundle File</div>
                  <div className="text-[11px]" style={{ color: 'var(--cb-text-muted)' }}>
                    Merge from an exported project file
                  </div>
                </div>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

export default App
