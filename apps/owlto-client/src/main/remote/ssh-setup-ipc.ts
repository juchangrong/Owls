import { existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import type { IpcHandle } from '@owlto/sdk/core/app/rpc.js'
import type { RemoteService } from '@owlto/sdk/core/remote/service.js'
import { SshSetupService } from '@owlto/sdk/core/remote/ssh-setup.js'
import type { SshSetupPackages, SshSetupState } from '@owlto/sdk/shared/ssh-setup.js'
import { app, type BrowserWindow, dialog } from 'electron'
import { z } from 'zod'

/**
 * The owlto-server darwin packages a setup uses unless the user chooses one: the ones the Mac
 * app ships in Resources/owlto-server (build-mac.mjs), or, run from a checkout, the ones
 * owlto-server's package:darwin builds there.
 */
function defaultPackagesDir(): { dir: string; source: SshSetupPackages['source'] } | null {
  const location = app.isPackaged
    ? { dir: join(process.resourcesPath, 'owlto-server'), source: 'bundled' as const }
    : {
        dir: resolve(app.getAppPath(), '..', 'owlto-server', 'release'),
        source: 'checkout' as const
      }
  return existsSync(location.dir) ? location : null
}

/**
 * The name System Settings → Privacy & Security → Local Network lists this app under: its
 * bundle name when packaged; a dev run is the Electron bundle.
 */
function localNetworkAppName(): string {
  return app.isPackaged ? app.getName() : 'Electron'
}

/** The `remote-ssh-setup-*` channels behind Add device → Mac over SSH; the Mac app only. */
export function registerSshSetupIpc(
  handle: IpcHandle,
  remote: RemoteService,
  getWindow: () => BrowserWindow | null
): SshSetupService {
  const setup = new SshSetupService({
    home: () => app.getPath('home'),
    packagesDir: defaultPackagesDir,
    appVersion: () => app.getVersion(),
    appName: localNetworkAppName,
    pair: (input) => remote.pair(input),
    removeDevice: (deviceId) => void remote.removeDevice(deviceId),
    localDeviceId: () => remote.overview().deviceId,
    changed: (state: SshSetupState) => {
      const window = getWindow()
      if (window && !window.isDestroyed())
        window.webContents.send('owlto:remote-ssh-setup-changed', state)
    }
  })
  handle('remote-ssh-setup-state', async () => {
    await setup.refreshPackages()
    return setup.snapshot()
  })
  // The input, the password included, is checked by the service and never logged.
  handle('remote-ssh-setup-start', (input) => setup.start(input))
  handle('remote-ssh-setup-trust-host', (input) => setup.trustHost(z.boolean().parse(input)))
  handle('remote-ssh-setup-cancel', () => setup.cancel())
  handle('remote-ssh-setup-pick-package', async () => {
    const window = getWindow()
    const options: Electron.OpenDialogOptions = {
      defaultPath: app.getPath('downloads'),
      properties: ['openFile'],
      filters: [{ name: 'owlto-server', extensions: ['gz', 'tgz'] }]
    }
    const result = window
      ? await dialog.showOpenDialog(window, options)
      : await dialog.showOpenDialog(options)
    return result.canceled || !result.filePaths[0] ? null : result.filePaths[0]
  })
  return setup
}
