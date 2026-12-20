import { z } from 'zod'

/**
 * Add device → Mac over SSH: this Mac logs in to another Mac with the user's SSH key, installs
 * the headless owlto-server there, keeps it running under launchd, and pairs with it. Only the
 * Mac app runs it; the steps go in this order.
 */
export const SSH_SETUP_STEPS = [
  'connect',
  'probe',
  'preflight',
  'upload',
  'install',
  'launch',
  'pair',
  'verify'
] as const
export type SshSetupStepId = (typeof SSH_SETUP_STEPS)[number]
export type SshSetupStepStatus = 'pending' | 'running' | 'done' | 'failed' | 'skipped'
export type SshSetupStep = {
  id: SshSetupStepId
  status: SshSetupStepStatus
  /** A short fact the step found, such as `arm64 · macOS 15.5`; null for none. */
  detail: string | null
}

/**
 * How the other Mac keeps owlto-server running: a LaunchDaemon starts at boot and needs that
 * Mac's administrator password once; a LaunchAgent needs no password but runs only while the
 * user is logged in on that Mac's screen.
 */
export const SSH_SETUP_MODES = ['daemon', 'agent'] as const
export type SshSetupMode = (typeof SSH_SETUP_MODES)[number]

/**
 * An SSH destination: `user@host`, a host, an IP, or a Host alias from ~/.ssh/config. It goes
 * to ssh as one argument, so it may not start with `-` (an option) or hold spaces.
 */
export const sshTargetSchema = z
  .string()
  .trim()
  .min(1)
  .max(255)
  .regex(/^[A-Za-z0-9_.@%:[\]-]+$/, 'Not an SSH destination.')
  .refine((target) => !target.startsWith('-'), 'Not an SSH destination.')

export const sshSetupStartSchema = z
  .object({
    target: sshTargetSchema,
    mode: z.enum(SSH_SETUP_MODES),
    /** The other Mac's administrator password, for the LaunchDaemon only; never stored. */
    sudoPassword: z.string().max(1024).optional(),
    /** An owlto-server darwin package the user chose; null to use the newest one found. */
    packagePath: z.string().min(1).max(4096).nullable().optional()
  })
  .strict()
  .refine((input) => input.mode === 'agent' || Boolean(input.sudoPassword), {
    message: 'The LaunchDaemon needs the other Mac’s password.',
    path: ['sudoPassword']
  })
export type SshSetupStart = z.input<typeof sshSetupStartSchema>

/** Why a setup stopped; the renderer words each one. */
export type SshSetupErrorCode =
  | 'ssh_failed'
  | 'key_login'
  | 'unreachable'
  /** "No route to host" on the local network: likely macOS's Local Network permission. */
  | 'local_network'
  | 'host_key_changed'
  | 'host_key_rejected'
  | 'host_key_unavailable'
  | 'not_mac'
  | 'unsupported_arch'
  | 'no_package'
  | 'package_arch'
  | 'checksum'
  | 'install_failed'
  | 'port_taken'
  | 'sudo_failed'
  | 'agent_session'
  | 'server_not_ready'
  | 'access_failed'
  | 'pair_failed'
  | 'safety_mismatch'

/** Hints from the preflight that do not stop the setup. */
export type SshSetupNote =
  | { code: 'sleep' }
  | { code: 'missing_tools'; tools: string[] }
  | { code: 'firewall_block_all' }
  | { code: 'low_disk'; freeMb: number }
  | { code: 'desktop_app' }

export type SshSetupHostKey = {
  host: string
  port: number
  /** `ssh-keygen -l` lines, such as `256 SHA256:… host (ED25519)`. */
  fingerprints: string[]
}

export type SshSetupResult = {
  deviceId: string
  name: string
  /** The six digits both Macs showed, compared over SSH. */
  safetyCode: string
  version: string
  address: string
}

/**
 * The owlto-server packages a setup uses unless the user chooses one: the ones the Mac app ships
 * (`bundled`), or, run from a checkout, the ones built there (`checkout`).
 */
export type SshSetupPackages = {
  source: 'bundled' | 'checkout'
  /** The newest per architecture, sorted by architecture. */
  packages: Array<{ version: string; arch: 'arm64' | 'x64' }>
  /** Whether one is for another Owlto version than this app; it should not happen. */
  versionMismatch: boolean
}

export type SshSetupState = {
  /** `confirm-host` waits for the user to accept the other Mac's host key. */
  status: 'idle' | 'running' | 'confirm-host' | 'done' | 'failed' | 'canceled'
  target: string | null
  mode: SshSetupMode | null
  steps: SshSetupStep[]
  hostKey: SshSetupHostKey | null
  notes: SshSetupNote[]
  result: SshSetupResult | null
  error: { code: SshSetupErrorCode; detail: string | null } | null
  /** This app's name as System Settings → Privacy & Security → Local Network lists it. */
  appName: string | null
  /** Null when there are none: the user chooses a package. */
  defaultPackages: SshSetupPackages | null
}

export function idleSshSetup(): SshSetupState {
  return {
    status: 'idle',
    target: null,
    mode: null,
    steps: SSH_SETUP_STEPS.map((id) => ({ id, status: 'pending', detail: null })),
    hostKey: null,
    notes: [],
    result: null,
    error: null,
    appName: null,
    defaultPackages: null
  }
}
