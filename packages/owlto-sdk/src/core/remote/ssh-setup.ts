import { spawn } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { appendFile, chmod, mkdir, readdir, stat } from 'node:fs/promises'
import { createConnection } from 'node:net'
import { basename, join } from 'node:path'
import { z } from 'zod'
import type { RemotePaired } from '../../shared/remote.js'
import {
  idleSshSetup,
  type SshSetupErrorCode,
  type SshSetupHostKey,
  type SshSetupPackages,
  type SshSetupState,
  type SshSetupStepId,
  sshSetupStartSchema
} from '../../shared/ssh-setup.js'
import { OwltoError } from '../app/errors.js'
import {
  AGENT_SCRIPT,
  addressHost,
  CHECKSUM_SCRIPT,
  callCommand,
  classifySshFailure,
  daemonCommand,
  darwinArch,
  INSTALL_SCRIPT,
  isLocalNetworkHost,
  isNoRoute,
  keyscanLines,
  launchdLabel,
  launchdPlist,
  newestPackage,
  PREFLIGHT_SCRIPT,
  PROBE_SCRIPT,
  pairingAddresses,
  parsePackageName,
  parsePreflight,
  parseProbe,
  parseSshConfig,
  portBlocker,
  preflightNotes,
  REMOTE_ACCESS_PORT,
  type SshProbe,
  STOP_COMMAND,
  shellQuote,
  sshOptions,
  unwrapCall,
  WAIT_SCRIPT,
  WRITE_FILE_SCRIPT
} from './ssh-setup-scripts.js'

/** The system's OpenSSH tools; never a JavaScript SSH client. */
const SSH = '/usr/bin/ssh'
const SCP = '/usr/bin/scp'
const SSH_KEYSCAN = '/usr/bin/ssh-keyscan'
const SSH_KEYGEN = '/usr/bin/ssh-keygen'
const COMMAND_TIMEOUT_MS = 90_000
const UPLOAD_TIMEOUT_MS = 20 * 60_000
const DETAIL_LIMIT = 600
const TOUCH_TIMEOUT_MS = 4000
/** Pairing failures that mean "nobody answered at this address", so the next one is tried. */
const UNANSWERED = new Set<string>(['remote_unreachable', 'remote_timeout'])

export type SshRunResult = { code: number | null; stdout: string; stderr: string }
export type SshRunner = (
  command: string,
  args: string[],
  options: { input?: string; signal: AbortSignal; timeoutMs: number }
) => Promise<SshRunResult>

export type SshSetupDeps = {
  /** Runs one local command; tests replace it with a fake Mac. */
  run?: SshRunner
  home: () => string
  /**
   * Where the packages a setup uses unless the user chooses one are: in the app's resources, or
   * where a checkout builds them; null for none.
   */
  packagesDir: () => { dir: string; source: SshSetupPackages['source'] } | null
  /** This app's version, which its packages should match. */
  appVersion?: () => string
  pair: (input: { address: string; code: string }) => Promise<RemotePaired>
  removeDevice: (deviceId: string) => void
  localDeviceId: () => string
  changed: (state: SshSetupState) => void
  /** Hashes a local file; tests pass a fixed one. */
  sha256?: (path: string) => Promise<string>
  listDir?: (dir: string) => Promise<Array<{ name: string; modifiedMs: number }>>
  appendKnownHosts?: (lines: string[]) => Promise<void>
  sleep?: (ms: number) => Promise<void>
  /** This app's name as System Settings → Privacy & Security → Local Network lists it. */
  appName?: () => string
  /**
   * Opens one connection to a local-network host from this process and returns the system's
   * error code, or null when it connected. Tests pass a fake.
   */
  touchLocalNetwork?: (host: string, port: number) => Promise<string | null>
}

/** A setup that stops with a reason the renderer words. */
class SetupError extends Error {
  constructor(
    readonly code: SshSetupErrorCode,
    readonly detail: string | null = null
  ) {
    super(code)
  }
}
class Canceled extends Error {}

function tail(text: string): string | null {
  const trimmed = text.trim()
  return trimmed ? trimmed.slice(-DETAIL_LIMIT) : null
}

export const nodeSshRunner: SshRunner = (command, args, { input, signal, timeoutMs }) =>
  new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: ['pipe', 'pipe', 'pipe'], signal })
    let stdout = ''
    let stderr = ''
    const timer = setTimeout(() => child.kill('SIGTERM'), timeoutMs)
    child.stdout.on('data', (chunk) => {
      stdout += chunk
    })
    child.stderr.on('data', (chunk) => {
      stderr += chunk
    })
    child.on('error', (error) => {
      clearTimeout(timer)
      if (signal.aborted) reject(new Canceled())
      else reject(error)
    })
    child.on('close', (code) => {
      clearTimeout(timer)
      if (signal.aborted) reject(new Canceled())
      else resolve({ code, stdout, stderr })
    })
    child.stdin.on('error', () => {})
    child.stdin.end(input ?? '')
  })

/**
 * macOS asks for Local Network permission only when a long-lived process of the app reaches the
 * local network; it does not ask for the short-lived ssh the app starts, which then just fails
 * with EHOSTUNREACH (Apple TN3179). So this process connects to the SSH port once first, to
 * raise the prompt, and the answer also tells whether the permission is missing.
 */
export function touchLocalNetwork(host: string, port: number): Promise<string | null> {
  return new Promise((resolve) => {
    const socket = createConnection({ host, port })
    const finish = (code: string | null) => {
      clearTimeout(timer)
      socket.destroy()
      resolve(code)
    }
    const timer = setTimeout(() => finish('ETIMEDOUT'), TOUCH_TIMEOUT_MS)
    socket.once('connect', () => finish(null))
    socket.once('error', (error: NodeJS.ErrnoException) => finish(error.code ?? 'error'))
  })
}

function fileSha256(path: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = createHash('sha256')
    createReadStream(path)
      .on('data', (chunk) => hash.update(chunk))
      .on('error', reject)
      .on('end', () => resolve(hash.digest('hex')))
  })
}

async function listFiles(dir: string): Promise<Array<{ name: string; modifiedMs: number }>> {
  const names = await readdir(dir).catch(() => [])
  const files = await Promise.all(
    names.map(async (name) => {
      const info = await stat(join(dir, name)).catch(() => null)
      return info?.isFile() ? { name, modifiedMs: info.mtimeMs } : null
    })
  )
  return files.filter((file) => file !== null)
}

type Run = {
  input: ReturnType<typeof sshSetupStartSchema.parse>
  abort: AbortController
  /** Settles the host-key question; set while the state is `confirm-host`. */
  answer: ((trust: boolean) => void) | null
  sshHost: string | null
}

/**
 * Add device → Mac over SSH, ported from owlto-tools/ssh-add-mac.sh: log in with the user's
 * key, check the Mac, upload and install owlto-server, keep it running under launchd, pair,
 * and compare the safety digits over SSH. One setup at a time; the renderer follows `state`.
 */
export class SshSetupService {
  private state: SshSetupState = idleSshSetup()
  private packages: SshSetupPackages | null = null
  private run: Run | null = null
  private readonly exec: SshRunner
  private readonly sleep: (ms: number) => Promise<void>

  constructor(private readonly deps: SshSetupDeps) {
    this.exec = deps.run ?? nodeSshRunner
    this.sleep = deps.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)))
  }

  /** The setup, with what the renderer needs to word it for this app. */
  snapshot(): SshSetupState {
    return {
      ...this.state,
      appName: this.deps.appName?.() ?? null,
      defaultPackages: this.packages
    }
  }

  /** Looks for the default packages again; the renderer asks before it shows the form. */
  async refreshPackages(): Promise<void> {
    const location = this.deps.packagesDir()
    if (!location) {
      this.packages = null
      return
    }
    const files = await (this.deps.listDir ?? listFiles)(location.dir)
    const packages = (['arm64', 'x64'] as const).flatMap((arch) => {
      const name = newestPackage(files, arch)
      const parsed = name ? parsePackageName(name) : null
      return parsed ? [parsed] : []
    })
    const version = this.deps.appVersion?.()
    this.packages = packages.length
      ? {
          source: location.source,
          packages,
          versionMismatch: version !== undefined && packages.some((p) => p.version !== version)
        }
      : null
  }

  /** Checks the input here: it comes from the renderer, password included. */
  start(raw: unknown): SshSetupState {
    if (this.run) throw new OwltoError('request_unavailable', 'A setup is already running.')
    const input = sshSetupStartSchema.parse(raw)
    const run: Run = { input, abort: new AbortController(), answer: null, sshHost: null }
    this.run = run
    this.state = { ...idleSshSetup(), status: 'running', target: input.target, mode: input.mode }
    this.emit()
    void this.execute(run)
    return this.snapshot()
  }

  /** The user's answer to the other Mac's host key. */
  trustHost(trust: boolean): SshSetupState {
    this.run?.answer?.(trust)
    return this.snapshot()
  }

  /** Stops a running setup, or clears a finished one. */
  cancel(): SshSetupState {
    if (this.run) {
      this.run.abort.abort()
      this.run.answer?.(false)
    } else {
      this.state = idleSshSetup()
      this.emit()
    }
    return this.snapshot()
  }

  /** Stops a running setup when Owlto quits, also one waiting on the host key. */
  close(): void {
    this.run?.abort.abort()
    this.run?.answer?.(false)
  }

  private emit(): void {
    this.deps.changed(this.snapshot())
  }

  private step(
    id: SshSetupStepId,
    status: SshSetupState['steps'][number]['status'],
    detail?: string | null
  ): void {
    this.state = {
      ...this.state,
      steps: this.state.steps.map((step) =>
        step.id === id ? { id, status, detail: detail === undefined ? step.detail : detail } : step
      )
    }
    this.emit()
  }

  private async execute(run: Run): Promise<void> {
    const controlPath = join(this.deps.home(), '.ssh', `owlto-${randomBytes(4).toString('hex')}-%C`)
    let current: SshSetupStepId = 'connect'
    const begin = (id: SshSetupStepId) => {
      current = id
      this.step(id, 'running')
    }
    try {
      await mkdir(join(this.deps.home(), '.ssh'), { recursive: true, mode: 0o700 })
      const ssh = new SshSession(this.exec, run.input.target, controlPath, run.abort.signal)

      begin('connect')
      await this.connect(run, ssh)
      this.step('connect', 'done', run.sshHost)

      begin('probe')
      const probe = parseProbe((await ssh.script(PROBE_SCRIPT)).stdout)
      if (!probe) throw new SetupError('ssh_failed', 'The probe printed nothing.')
      if (probe.os !== 'Darwin') throw new SetupError('not_mac', probe.os)
      const arch = darwinArch(probe.arch)
      if (!arch) throw new SetupError('unsupported_arch', probe.arch)
      this.step(
        'probe',
        'done',
        [probe.user, probe.arch, probe.macos && `macOS ${probe.macos}`].filter(Boolean).join(' · ')
      )

      begin('preflight')
      const preflight = parsePreflight((await ssh.script(PREFLIGHT_SCRIPT)).stdout)
      const blocker = portBlocker(preflight)
      if (blocker) throw new SetupError('port_taken', blocker)
      this.state = { ...this.state, notes: preflightNotes(preflight) }
      this.step(
        'preflight',
        'done',
        preflight.installed ? `owlto-server ${preflight.installed}` : null
      )

      const pkg = await this.findPackage(run, arch)
      let version: string
      if (pkg && pkg.version !== preflight.installed) {
        version = pkg.version
        begin('upload')
        const remote = `/tmp/owlto-server-${randomBytes(6).toString('hex')}.tgz`
        const sum = await (this.deps.sha256 ?? fileSha256)(pkg.path)
        await ssh.upload(pkg.path, remote)
        const checked = await ssh.script(CHECKSUM_SCRIPT, [remote, sum], { allowFail: true })
        if (!checked.stdout.includes('sha256-ok')) throw new SetupError('checksum')
        this.step('upload', 'done', basename(pkg.path))

        begin('install')
        const installed = await ssh.script(INSTALL_SCRIPT, [remote, version], { allowFail: true })
        if (installed.code !== 0)
          throw new SetupError('install_failed', tail(installed.stderr || installed.stdout))
        this.step('install', 'done', version)
      } else if (preflight.installed) {
        version = preflight.installed
        this.step('upload', 'skipped')
        this.step('install', 'skipped', version)
      } else {
        throw new SetupError('no_package', arch)
      }

      begin('launch')
      await this.launch(run, ssh, probe)
      this.step('launch', 'done', run.input.mode === 'daemon' ? 'LaunchDaemon' : 'LaunchAgent')

      begin('pair')
      const access = hostOverview(
        (await ssh.command(callCommand('remote-set-access', true))).stdout
      )
      if (access.listenError) throw new SetupError('access_failed', access.listenError)
      const host = hostOverview((await ssh.command(callCommand('remote-start-pairing'))).stdout)
      const code = host.pairing?.code
      if (!code) throw new SetupError('pair_failed', 'The other Mac showed no code.')
      const { paired, address } = await this.pair(host, code, run)
      this.step('pair', 'done', address)

      begin('verify')
      await this.verify(ssh, host.deviceId, paired)
      this.step('verify', 'done', paired.safetyCode)
      this.state = {
        ...this.state,
        status: 'done',
        result: {
          deviceId: paired.deviceId,
          name: paired.name,
          safetyCode: paired.safetyCode,
          version,
          address
        }
      }
      this.emit()
      await ssh.closeMaster()
    } catch (error) {
      this.fail(current, run, error)
      void new SshSession(
        this.exec,
        run.input.target,
        controlPath,
        new AbortController().signal
      ).closeMaster()
    } finally {
      // The password lives only as long as the run.
      run.input.sudoPassword = undefined
      if (this.run === run) this.run = null
    }
  }

  private fail(step: SshSetupStepId, run: Run, error: unknown): void {
    if (run.abort.signal.aborted || error instanceof Canceled) {
      this.step(step, 'failed')
      this.state = { ...this.state, status: 'canceled', hostKey: null }
    } else {
      const reason =
        error instanceof SetupError
          ? { code: error.code, detail: error.detail }
          : {
              code: 'ssh_failed' as const,
              detail: tail(error instanceof Error ? error.message : String(error))
            }
      this.step(step, 'failed')
      this.state = { ...this.state, status: 'failed', hostKey: null, error: reason }
    }
    this.emit()
  }

  /** Logs in once; on an unknown host key, asks the user to compare its fingerprint first. */
  private async connect(run: Run, ssh: SshSession): Promise<void> {
    const config = await this.exec(SSH, ['-G', run.input.target], {
      signal: run.abort.signal,
      timeoutMs: COMMAND_TIMEOUT_MS
    })
    const resolved = parseSshConfig(config.stdout)
    run.sshHost = resolved?.host ?? null
    const local = resolved !== null && !resolved.proxied && isLocalNetworkHost(resolved.host)
    if (local) {
      const failure = await (this.deps.touchLocalNetwork ?? touchLocalNetwork)(
        resolved.host,
        resolved.port
      )
      if (run.abort.signal.aborted) throw new Canceled()
      if (failure === 'EHOSTUNREACH')
        throw new SetupError(
          'local_network',
          `connect EHOSTUNREACH ${resolved.host} port ${resolved.port}`
        )
    }
    const failed = (stderr: string): SetupError => {
      const reason = classifySshFailure(stderr) ?? 'ssh_failed'
      return new SetupError(
        reason === 'unreachable' && local && isNoRoute(stderr) ? 'local_network' : reason,
        tail(stderr)
      )
    }
    const first = await ssh.command('true', { allowFail: true, multiplex: false })
    if (first.code === 0) return
    if (classifySshFailure(first.stderr)) throw failed(first.stderr)
    if (!resolved) throw new SetupError('host_key_unavailable', tail(first.stderr))
    const scan = await this.exec(
      SSH_KEYSCAN,
      ['-T', '5', '-p', String(resolved.port), '-t', 'ed25519,ecdsa,rsa', resolved.host],
      { signal: run.abort.signal, timeoutMs: COMMAND_TIMEOUT_MS }
    )
    const lines = keyscanLines(scan.stdout)
    if (!lines.length) throw new SetupError('host_key_unavailable', tail(scan.stderr))
    const prints = await this.exec(SSH_KEYGEN, ['-l', '-f', '-'], {
      input: `${lines.join('\n')}\n`,
      signal: run.abort.signal,
      timeoutMs: COMMAND_TIMEOUT_MS
    })
    const hostKey: SshSetupHostKey = {
      host: resolved.host,
      port: resolved.port,
      fingerprints: prints.stdout
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean)
    }
    const trusted = await new Promise<boolean>((resolve) => {
      run.answer = resolve
      this.state = { ...this.state, status: 'confirm-host', hostKey }
      this.emit()
    })
    run.answer = null
    if (run.abort.signal.aborted) throw new Canceled()
    if (!trusted) throw new SetupError('host_key_rejected')
    this.state = { ...this.state, status: 'running', hostKey: null }
    this.emit()
    await (this.deps.appendKnownHosts ?? ((added) => this.appendKnownHosts(added)))(lines)
    const second = await ssh.command('true', { allowFail: true, multiplex: false })
    if (second.code !== 0) throw failed(second.stderr)
  }

  private async appendKnownHosts(lines: string[]): Promise<void> {
    const file = join(this.deps.home(), '.ssh', 'known_hosts')
    await appendFile(file, `${lines.join('\n')}\n`, { mode: 0o600 })
    await chmod(file, 0o600).catch(() => {})
  }

  /** The package the user chose, or the newest one built from this checkout. */
  private async findPackage(
    run: Run,
    arch: 'arm64' | 'x64'
  ): Promise<{ path: string; version: string } | null> {
    const chosen = run.input.packagePath
    if (chosen) {
      const parsed = parsePackageName(basename(chosen))
      if (!parsed) throw new SetupError('no_package', arch)
      if (parsed.arch !== arch) throw new SetupError('package_arch', `${parsed.arch} → ${arch}`)
      return { path: chosen, version: parsed.version }
    }
    const dir = this.deps.packagesDir()?.dir
    if (!dir) return null
    const name = newestPackage(await (this.deps.listDir ?? listFiles)(dir), arch)
    const parsed = name ? parsePackageName(name) : null
    return name && parsed ? { path: join(dir, name), version: parsed.version } : null
  }

  private async launch(run: Run, ssh: SshSession, probe: SshProbe): Promise<void> {
    const label = launchdLabel(probe.user)
    const plist = launchdPlist({ label, home: probe.home, user: probe.user, mode: run.input.mode })
    await ssh.command(STOP_COMMAND, { allowFail: true })
    if (run.input.mode === 'daemon') {
      const staged = `/tmp/${label}.plist`
      await ssh.script(WRITE_FILE_SCRIPT, [staged], { input: plist })
      const installed = await ssh.command(daemonCommand(staged, label), {
        input: `${run.input.sudoPassword ?? ''}\n`,
        allowFail: true
      })
      run.input.sudoPassword = undefined
      if (installed.code !== 0) throw new SetupError('sudo_failed', tail(installed.stderr))
    } else {
      const dest = `${probe.home}/Library/LaunchAgents/${label}.plist`
      await ssh.script(WRITE_FILE_SCRIPT, [dest], { input: plist })
      const loaded = await ssh.script(AGENT_SCRIPT, [dest, label], { allowFail: true })
      if (loaded.code !== 0) throw new SetupError('agent_session', tail(loaded.stderr))
    }
    const ready = await ssh.script(WAIT_SCRIPT, [], { allowFail: true })
    if (ready.code !== 0)
      throw new SetupError('server_not_ready', tail(ready.stdout || ready.stderr))
  }

  /** Pairs at the first address of the other Mac that answers. */
  private async pair(
    host: HostOverview,
    code: string,
    run: Run
  ): Promise<{ paired: RemotePaired; address: string }> {
    const addresses = pairingAddresses(host.addresses, run.sshHost, host.port ?? REMOTE_ACCESS_PORT)
    let last: unknown = null
    let blocked = false
    for (const address of addresses) {
      if (run.abort.signal.aborted) throw new Canceled()
      try {
        return { paired: await this.deps.pair({ address, code }), address }
      } catch (error) {
        last = error
        blocked =
          error instanceof OwltoError &&
          error.code === 'remote_unreachable' &&
          isNoRoute(error.message) &&
          isLocalNetworkHost(addressHost(address))
        // A wrong code would fail at every address; only an address that does not answer moves on.
        if (!(error instanceof OwltoError) || !UNANSWERED.has(error.code)) break
      }
    }
    const reason =
      last instanceof OwltoError
        ? `${last.code}: ${last.message}`
        : last instanceof Error
          ? last.message
          : ''
    throw new SetupError(
      blocked ? 'local_network' : 'pair_failed',
      tail(`${reason} (${addresses.join(', ')})`)
    )
  }

  /**
   * Both Macs show the same six digits only when nothing sits between them. The other Mac's
   * come over SSH, which its key already authenticated, so the user need not read them out.
   */
  private async verify(ssh: SshSession, hostDeviceId: string, paired: RemotePaired): Promise<void> {
    const me = this.deps.localDeviceId()
    let justPaired: HostOverview['justPaired'] = null
    for (let attempt = 0; attempt < 10 && !justPaired; attempt++) {
      if (attempt) await this.sleep(500)
      const overview = hostOverview((await ssh.command(callCommand('remote-overview'))).stdout)
      justPaired = overview.justPaired?.deviceId === me ? overview.justPaired : null
    }
    const matches =
      justPaired !== null &&
      justPaired.safetyCode === paired.safetyCode &&
      paired.deviceId === hostDeviceId
    if (!matches) {
      this.deps.removeDevice(paired.deviceId)
      await ssh.command(callCommand('remote-revoke-client', me), { allowFail: true })
      throw new SetupError(
        'safety_mismatch',
        justPaired ? `${justPaired.safetyCode} ≠ ${paired.safetyCode}` : null
      )
    }
    await ssh.command(callCommand('remote-dismiss-just-paired'), { allowFail: true })
  }
}

/** What the other Mac's `owlto call remote-*` replies hold that the setup reads. */
const hostOverviewSchema = z.object({
  deviceId: z.string().min(1),
  port: z.number().int().positive().optional(),
  listenError: z.string().nullable().optional(),
  addresses: z.array(z.object({ host: z.string().min(1), recommended: z.boolean() })).default([]),
  pairing: z
    .object({ code: z.string().min(1) })
    .nullable()
    .optional(),
  justPaired: z.object({ deviceId: z.string(), safetyCode: z.string() }).nullable().optional()
})
type HostOverview = z.infer<typeof hostOverviewSchema>

/** Reads one `owlto call` reply on the other Mac as its remote overview. */
function hostOverview(text: string): HostOverview {
  const parsed = hostOverviewSchema.safeParse(unwrapCall(text))
  if (!parsed.success)
    throw new SetupError('pair_failed', 'The other Mac sent an unexpected reply.')
  return parsed.data
}

/** One SSH destination over a shared connection. */
class SshSession {
  constructor(
    private readonly exec: SshRunner,
    private readonly target: string,
    private readonly controlPath: string,
    private readonly signal: AbortSignal
  ) {}

  /** Runs one remote shell line; fails with the step's SSH reason unless `allowFail`. */
  async command(
    line: string,
    options: { input?: string; allowFail?: boolean; multiplex?: boolean; timeoutMs?: number } = {}
  ): Promise<SshRunResult> {
    const base =
      options.multiplex === false
        ? ['-o', 'BatchMode=yes', '-o', 'ConnectTimeout=10']
        : sshOptions(this.controlPath)
    const result = await this.exec(SSH, [...base, '--', this.target, line], {
      input: options.input,
      signal: this.signal,
      timeoutMs: options.timeoutMs ?? COMMAND_TIMEOUT_MS
    })
    if (result.code !== 0 && !options.allowFail) {
      throw new SetupError(
        classifySshFailure(result.stderr) ?? 'ssh_failed',
        tail(result.stderr || result.stdout)
      )
    }
    return result
  }

  /** Runs a script with `/bin/sh -c`, its arguments quoted, leaving stdin free for input. */
  script(
    body: string,
    args: string[] = [],
    options: { input?: string; allowFail?: boolean } = {}
  ): Promise<SshRunResult> {
    const line = ['/bin/sh', '-c', shellQuote(body), 'sh', ...args.map(shellQuote)].join(' ')
    return this.command(line, options)
  }

  async upload(local: string, remote: string): Promise<void> {
    const result = await this.exec(
      SCP,
      ['-q', ...sshOptions(this.controlPath), '--', local, `${this.target}:${remote}`],
      { signal: this.signal, timeoutMs: UPLOAD_TIMEOUT_MS }
    )
    if (result.code !== 0) {
      throw new SetupError(classifySshFailure(result.stderr) ?? 'ssh_failed', tail(result.stderr))
    }
  }

  async closeMaster(): Promise<void> {
    await this.exec(
      SSH,
      ['-o', `ControlPath=${this.controlPath}`, '-O', 'exit', '--', this.target],
      {
        signal: this.signal,
        timeoutMs: 10_000
      }
    ).catch(() => {})
  }
}
