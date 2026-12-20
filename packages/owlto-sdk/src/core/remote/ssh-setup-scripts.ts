import type { SshSetupErrorCode, SshSetupMode, SshSetupNote } from '../../shared/ssh-setup.js'

/**
 * The shell side of Add device → Mac over SSH: the scripts this Mac runs on the other one and
 * the parsers for what they print. Pure, so the service and its tests share them.
 */

/** The port owlto-server and the desktop app's remote access listen on. */
export const REMOTE_ACCESS_PORT = 47320
/** Where the server lives on the other Mac, relative to its home folder. */
export const INSTALL_DIR = 'Library/Application Support/Owlto Server'
export const LOG_DIR = 'Library/Logs/Owlto Server'
/** The CLI wrapper, with its own data root so it never touches the desktop app's ~/.owlto. */
export const WRAPPER = '.local/bin/owlto'
export const SERVER_DATA_ROOT = '.owlto-server'

/** Quotes one word for a POSIX shell; ssh joins its command arguments into one shell line. */
export function shellQuote(value: string): string {
  return /^[A-Za-z0-9_./:=@%+-]+$/.test(value) ? value : `'${value.replaceAll("'", `'\\''`)}'`
}

/**
 * Options for every ssh and scp call: never prompt (keys only), give up on dead hosts, and
 * share one connection across the steps.
 */
export function sshOptions(controlPath: string): string[] {
  return [
    '-o',
    'BatchMode=yes',
    '-o',
    'ConnectTimeout=10',
    '-o',
    'ServerAliveInterval=15',
    '-o',
    'ControlMaster=auto',
    '-o',
    `ControlPath=${controlPath}`,
    '-o',
    'ControlPersist=120'
  ]
}

/** What a failed ssh call printed, sorted into the reasons the user can act on. */
export function classifySshFailure(
  stderr: string
): Extract<
  SshSetupErrorCode,
  'host_key_changed' | 'key_login' | 'unreachable' | 'ssh_failed'
> | null {
  // A changed key also prints "Host key verification failed", so it is checked first: this
  // one is never offered for trust.
  if (/REMOTE HOST IDENTIFICATION HAS CHANGED/i.test(stderr)) return 'host_key_changed'
  if (/Host key verification failed/i.test(stderr)) return null
  if (/Permission denied|Too many authentication failures/i.test(stderr)) return 'key_login'
  if (
    /Could not resolve hostname|Connection refused|Connection timed out|Operation timed out|No route to host|Network is unreachable|Connection closed by|Connection reset/i.test(
      stderr
    )
  )
    return 'unreachable'
  return 'ssh_failed'
}

/**
 * `ssh -G` prints the resolved config: the host and port it would connect to, and whether a
 * ProxyJump or ProxyCommand stands in between (then this Mac never dials that host itself).
 */
export function parseSshConfig(
  text: string
): { host: string; port: number; proxied: boolean } | null {
  let host: string | null = null
  let port = 22
  let proxied = false
  for (const line of text.split('\n')) {
    const [key, value] = line.trim().split(/\s+/, 2)
    if (key === 'hostname' && value) host = value
    if (key === 'port' && value && /^\d+$/.test(value)) port = Number(value)
    if ((key === 'proxyjump' || key === 'proxycommand') && value && value !== 'none') proxied = true
  }
  return host ? { host, port, proxied } : null
}

/**
 * Hosts macOS's Local Network privacy covers: private and link-local addresses and `.local`
 * names. Without that permission a connection there fails as "No route to host" (EHOSTUNREACH),
 * from the app and from any ssh it starts, while Terminal still gets through.
 */
export function isLocalNetworkHost(host: string): boolean {
  const bare = host
    .replace(/^\[|\]$/g, '')
    .replace(/%.*$/, '')
    .replace(/\.$/, '')
    .toLowerCase()
  if (bare.endsWith('.local')) return true
  const v4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(bare)
  if (v4) {
    const [a, b] = [Number(v4[1]), Number(v4[2])]
    return (
      a === 10 ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 169 && b === 254)
    )
  }
  // fe80::/10 is link-local, fc00::/7 unique local.
  return bare.includes(':') && /^(fe[89ab][0-9a-f]|f[cd][0-9a-f]{2}):/.test(bare)
}

/** What macOS prints when a connection to the local network is refused for privacy. */
export function isNoRoute(text: string): boolean {
  return /No route to host|EHOSTUNREACH/i.test(text)
}

/** The host of a `host:port` or `[v6]:port` pairing address. */
export function addressHost(address: string): string {
  const v6 = /^\[([^\]]+)\]:\d+$/.exec(address)
  if (v6) return v6[1]
  return address.replace(/:\d+$/, '')
}

/** `ssh-keyscan` lines worth keeping: real keys, not its `#` comments. */
export function keyscanLines(text: string): string[] {
  return text
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('#'))
    .sort()
}

export const PROBE_SCRIPT = `uname -s; uname -m; sw_vers -productVersion 2>/dev/null || echo -; id -un; echo "$HOME"`

export type SshProbe = {
  os: string
  arch: string
  macos: string | null
  user: string
  home: string
}

export function parseProbe(text: string): SshProbe | null {
  const [os, arch, macos, user, home] = text.split('\n').map((line) => line.trim())
  if (!os || !arch || !user || !home) return null
  return { os, arch, macos: macos && macos !== '-' ? macos : null, user, home }
}

/** The package name's arch for `uname -m`, or null for a CPU without a darwin package. */
export function darwinArch(uname: string): 'arm64' | 'x64' | null {
  if (uname === 'arm64') return 'arm64'
  if (uname === 'x86_64') return 'x64'
  return null
}

/** Prints `key=value` lines: disk, who holds the port, what is installed, hints. */
export const PREFLIGHT_SCRIPT = `
echo "free_mb=$(df -Pk "$HOME" | awk 'NR==2{print int($4/1024)}')"
[ -e "$HOME/.owlto" ] && echo desktop_data_root=yes || echo desktop_data_root=no
owner=$(lsof -nP -iTCP:${REMOTE_ACCESS_PORT} -sTCP:LISTEN 2>/dev/null | awk 'NR==2{print $1}')
echo "port=\${owner:-free}"
INST="$HOME/${INSTALL_DIR}"
[ -L "$INST/current" ] && echo "installed=$(basename "$(readlink "$INST/current")")" || echo installed=none
for b in git claude codex; do p=$(/bin/zsh -lc "command -v $b" 2>/dev/null) && echo "tool_$b=$p" || echo "tool_$b=missing"; done
echo "sleep=$(pmset -g 2>/dev/null | awk '$1=="sleep"{print $2}')"
fw=/usr/libexec/ApplicationFirewall/socketfilterfw
# "Firewall has block all state set to enabled." (older macOS: "Block all ENABLED!")
[ -x $fw ] && $fw --getblockall 2>/dev/null | grep -qiE 'set to enabled|block all enabled' && echo blockall=on || echo blockall=off
`

export type SshPreflight = {
  freeMb: number | null
  desktopDataRoot: boolean
  /** The command that listens on the remote access port; null when it is free. */
  portOwner: string | null
  installed: string | null
  /** Each tool's path on the login shell's PATH; null when missing. */
  tools: Record<string, string | null>
  sleep: string | null
  blockAll: boolean
}

export function parsePreflight(text: string): SshPreflight {
  const values = new Map<string, string>()
  for (const line of text.split('\n')) {
    const at = line.indexOf('=')
    if (at > 0) values.set(line.slice(0, at).trim(), line.slice(at + 1).trim())
  }
  const tools: Record<string, string | null> = {}
  for (const [key, value] of [...values].sort(([a], [b]) => a.localeCompare(b))) {
    if (key.startsWith('tool_')) tools[key.slice(5)] = value && value !== 'missing' ? value : null
  }
  const free = values.get('free_mb')
  const port = values.get('port')
  const installed = values.get('installed')
  return {
    freeMb: free && /^\d+$/.test(free) ? Number(free) : null,
    desktopDataRoot: values.get('desktop_data_root') === 'yes',
    portOwner: port && port !== 'free' ? port : null,
    installed: installed && installed !== 'none' ? installed : null,
    tools,
    sleep: values.get('sleep') || null,
    blockAll: values.get('blockall') === 'on'
  }
}

/**
 * Who else holds the remote access port. owlto-server runs on the bundled `node`, so a node
 * listener is an earlier install that the setup replaces; anything else (usually the Owlto
 * desktop app with remote access on) stops it.
 */
export function portBlocker(preflight: SshPreflight): string | null {
  const owner = preflight.portOwner
  return owner && owner !== 'node' ? owner : null
}

export function preflightNotes(preflight: SshPreflight): SshSetupNote[] {
  const notes: SshSetupNote[] = []
  if (preflight.sleep !== null && preflight.sleep !== '0') notes.push({ code: 'sleep' })
  const missing = Object.entries(preflight.tools)
    .filter(([, path]) => path === null)
    .map(([tool]) => tool)
  if (missing.length) notes.push({ code: 'missing_tools', tools: missing })
  if (preflight.blockAll) notes.push({ code: 'firewall_block_all' })
  if (preflight.freeMb !== null && preflight.freeMb < 1024)
    notes.push({ code: 'low_disk', freeMb: preflight.freeMb })
  if (preflight.desktopDataRoot) notes.push({ code: 'desktop_app' })
  return notes
}

const PACKAGE_NAME = /^owlto-server-(.+)-darwin-(arm64|x64)\.tar\.gz$/

/** The version and arch an owlto-server darwin package's file name gives; null for others. */
export function parsePackageName(name: string): { version: string; arch: 'arm64' | 'x64' } | null {
  const match = PACKAGE_NAME.exec(name)
  return match?.[1] && match[2] ? { version: match[1], arch: match[2] as 'arm64' | 'x64' } : null
}

/** The newest package for one arch among a folder's files. */
export function newestPackage(
  files: Array<{ name: string; modifiedMs: number }>,
  arch: 'arm64' | 'x64'
): string | null {
  const matching = files
    .filter((file) => parsePackageName(file.name)?.arch === arch)
    .sort((a, b) => b.modifiedMs - a.modifiedMs || b.name.localeCompare(a.name))
  return matching[0]?.name ?? null
}

/** Checks the uploaded package ($1) against its SHA-256 ($2); removes it when it differs. */
export const CHECKSUM_SCRIPT = `
got=$(shasum -a 256 "$1" | cut -d' ' -f1)
if [ "$got" = "$2" ]; then echo sha256-ok; else rm -f "$1"; echo sha256-mismatch; exit 5; fi
`

/**
 * Unpacks the uploaded package ($1) as version $2, points `current` at it, and writes the CLI
 * wrapper. Prints the CLI's first help line.
 */
export const INSTALL_SCRIPT = `
set -e
INST="$HOME/${INSTALL_DIR}"
rm -rf "$INST/versions/$2.new"
mkdir -p "$INST/versions/$2.new" "$HOME/.local/bin" "$HOME/${LOG_DIR}"
tar -xzf "$1" -C "$INST/versions/$2.new"
rm -f "$1"
rm -rf "$INST/versions/$2"
mv "$INST/versions/$2.new" "$INST/versions/$2"
ln -sfn "$INST/versions/$2" "$INST/current"
cat >"$HOME/${WRAPPER}" <<'WRAPPER'
#!/bin/sh
# Owlto server CLI: bundled Node and its own data root (never ~/.owlto, the desktop app's).
R="$HOME/${INSTALL_DIR}/current/owlto-server"
exec "$R/runtime/node" --disable-warning=ExperimentalWarning "$R/bin/owlto.mjs" --data-root "$HOME/${SERVER_DATA_ROOT}" "$@"
WRAPPER
chmod +x "$HOME/${WRAPPER}"
"$HOME/${WRAPPER}" --help | head -1
`

/** One label per user, so two accounts on one Mac each run their own server. */
export function launchdLabel(user: string): string {
  return `dev.owlto.server.${user.replace(/[^A-Za-z0-9_.-]/g, '_')}`
}

function xml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
}

/** The launchd job that runs `owlto serve` and restarts it when it exits. */
export function launchdPlist(input: {
  label: string
  home: string
  user: string
  mode: SshSetupMode
}): string {
  const home = xml(input.home)
  const log = `${home}/${LOG_DIR}/owlto.log`
  const lines = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">',
    '<plist version="1.0"><dict>',
    `  <key>Label</key><string>${xml(input.label)}</string>`,
    `  <key>ProgramArguments</key><array><string>${home}/${WRAPPER}</string><string>serve</string></array>`,
    `  <key>EnvironmentVariables</key><dict><key>HOME</key><string>${home}</string></dict>`,
    `  <key>WorkingDirectory</key><string>${home}</string>`,
    '  <key>RunAtLoad</key><true/>',
    '  <key>KeepAlive</key><true/>',
    '  <key>ThrottleInterval</key><integer>10</integer>',
    '  <key>ProcessType</key><string>Interactive</string>',
    `  <key>StandardOutPath</key><string>${log}</string>`,
    `  <key>StandardErrorPath</key><string>${log}</string>`
  ]
  // A LaunchDaemon runs as root unless it names the user.
  if (input.mode === 'daemon')
    lines.push(`  <key>UserName</key><string>${xml(input.user)}</string>`)
  lines.push('</dict></plist>', '')
  return lines.join('\n')
}

/** Writes stdin to the file $1, creating its folder; for the plist. */
export const WRITE_FILE_SCRIPT = `mkdir -p "$(dirname "$1")" && cat >"$1"`

/** Loads the LaunchAgent at $1 (label $2) into the user's login session. */
export const AGENT_SCRIPT = `
launchctl bootout "gui/$(id -u)/$2" 2>/dev/null
launchctl bootstrap "gui/$(id -u)" "$1"
`

/**
 * The command that installs the LaunchDaemon from a staged plist as root. The password
 * arrives on stdin, for `sudo -S`, and is never written anywhere.
 */
export function daemonCommand(staged: string, label: string): string {
  const dest = `/Library/LaunchDaemons/${label}.plist`
  const inner = [
    `launchctl bootout system/${label} 2>/dev/null`,
    `install -m 644 -o root -g wheel ${shellQuote(staged)} ${dest}`,
    `rm -f ${shellQuote(staged)}`,
    `launchctl bootstrap system ${dest}`
  ].join('; ')
  return `sudo -S -k -p '' /bin/sh -c ${shellQuote(inner)}`
}

/** Waits up to ~40 s for the server to answer; prints its status or the log's tail. */
export const WAIT_SCRIPT = `
i=0
until "$HOME/${WRAPPER}" status >/dev/null 2>&1; do
  i=$((i+1))
  if [ $i -gt 40 ]; then tail -20 "$HOME/${LOG_DIR}/owlto.log" 2>/dev/null; exit 7; fi
  sleep 1
done
"$HOME/${WRAPPER}" status
`

/** Stops a server started by hand or an earlier setup; fine when none runs. */
export const STOP_COMMAND = `"$HOME"/${WRAPPER} stop >/dev/null 2>&1 || true`

/** The remote command for one `owlto call`, its input as JSON. */
export function callCommand(method: string, input?: unknown): string {
  const words = [`"$HOME"/${WRAPPER}`, 'call', shellQuote(method)]
  if (input !== undefined) words.push(shellQuote(JSON.stringify(input)))
  return words.join(' ')
}

/** `owlto call` prints a reply, `{ok, value}` or `{ok: false, error}`: the value, or throws. */
export function unwrapCall(text: string): unknown {
  let reply: unknown
  try {
    reply = JSON.parse(text.trim())
  } catch {
    throw new Error(`Unexpected reply from owlto: ${text.trim().slice(0, 200)}`)
  }
  if (reply && typeof reply === 'object' && 'ok' in reply) {
    if (reply.ok === true && 'value' in reply) return reply.value
    const error = 'error' in reply ? reply.error : null
    const message =
      error && typeof error === 'object' && 'message' in error && typeof error.message === 'string'
        ? error.message
        : 'owlto call failed.'
    throw new Error(message)
  }
  return reply
}

/** The addresses to try for pairing: recommended ones, then the SSH host, then the rest. */
export function pairingAddresses(
  addresses: Array<{ host: string; recommended: boolean }>,
  sshHost: string | null,
  port: number
): string[] {
  const hosts = [
    ...addresses.filter((address) => address.recommended).map((address) => address.host),
    ...(sshHost ? [sshHost] : []),
    ...addresses.filter((address) => !address.recommended).map((address) => address.host)
  ]
  return [...new Set(hosts)].map((host) =>
    host.includes(':') ? `[${host}]:${port}` : `${host}:${port}`
  )
}
