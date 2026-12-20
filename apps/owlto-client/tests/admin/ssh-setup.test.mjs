import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

const require = createRequire(import.meta.url)
const { OwltoError, SshSetupService, sshSetupScripts, sshSetupStartSchema, sshTargetSchema } =
  require('../../out/main/app/runtime.js')
const {
  addressHost,
  classifySshFailure,
  isLocalNetworkHost,
  isNoRoute,
  launchdPlist,
  newestPackage,
  pairingAddresses,
  parsePackageName,
  parsePreflight,
  parseSshConfig,
  portBlocker,
  preflightNotes,
  shellQuote,
  unwrapCall
} = sshSetupScripts

test('SSH targets are one ssh argument, never an option', () => {
  for (const target of ['me@192.168.1.20', 'mini', 'me@mini.local', 'me@[fe80::1%en0]'])
    assert.equal(sshTargetSchema.safeParse(target).success, true, target)
  for (const target of ['-oProxyCommand=touch /tmp/x', 'me@host; rm -rf ~', 'a b', ''])
    assert.equal(sshTargetSchema.safeParse(target).success, false, target)
})

test('the LaunchDaemon needs a password, the LaunchAgent does not', () => {
  assert.equal(sshSetupStartSchema.safeParse({ target: 'mini', mode: 'daemon' }).success, false)
  assert.equal(
    sshSetupStartSchema.safeParse({ target: 'mini', mode: 'daemon', sudoPassword: 'pw' }).success,
    true
  )
  assert.equal(sshSetupStartSchema.safeParse({ target: 'mini', mode: 'agent' }).success, true)
})

test('preflight output parses into facts, blockers, and notes', () => {
  const preflight = parsePreflight(
    [
      'free_mb=512',
      'desktop_data_root=yes',
      'port=Owlto',
      'installed=2026.12.1800',
      'tool_git=/usr/bin/git',
      'tool_claude=missing',
      'tool_codex=missing',
      'sleep=1',
      'blockall=on'
    ].join('\n')
  )
  assert.equal(preflight.freeMb, 512)
  assert.equal(preflight.installed, '2026.12.1800')
  assert.deepEqual(preflight.tools, { claude: null, codex: null, git: '/usr/bin/git' })
  assert.equal(portBlocker(preflight), 'Owlto')
  assert.deepEqual(
    preflightNotes(preflight).map((note) => note.code),
    ['sleep', 'missing_tools', 'firewall_block_all', 'low_disk', 'desktop_app']
  )
  // An earlier owlto-server (node) on the port is replaced, not a blocker.
  assert.equal(portBlocker(parsePreflight('port=node')), null)
  const clean = parsePreflight('port=free\ninstalled=none\nsleep=0\nblockall=off\nfree_mb=90000')
  assert.equal(portBlocker(clean), null)
  assert.equal(clean.installed, null)
  assert.deepEqual(preflightNotes(clean), [])
})

test('owlto call replies unwrap to their value or throw their message', () => {
  assert.deepEqual(unwrapCall('{"ok":true,"value":{"a":1}}\n'), { a: 1 })
  assert.throws(
    () => unwrapCall('{"ok":false,"error":{"code":"x","message":"Port taken"}}'),
    /Port taken/
  )
  assert.throws(() => unwrapCall('owlto: No Owlto server is running.'), /Unexpected reply/)
})

test('the launchd plist names the user only for a LaunchDaemon, and escapes XML', () => {
  const daemon = launchdPlist({
    label: 'dev.owlto.server.me',
    home: '/Users/me&co',
    user: 'me',
    mode: 'daemon'
  })
  assert.match(daemon, /<key>UserName<\/key><string>me<\/string>/)
  assert.match(daemon, /\/Users\/me&amp;co\/\.local\/bin\/owlto/)
  assert.match(daemon, /<key>KeepAlive<\/key><true\/>/)
  const agent = launchdPlist({
    label: 'dev.owlto.server.me',
    home: '/Users/me',
    user: 'me',
    mode: 'agent'
  })
  assert.doesNotMatch(agent, /UserName/)
})

test('the newest package for the right chip wins', () => {
  const files = [
    { name: 'owlto-server-2026.12.1700-darwin-arm64.tar.gz', modifiedMs: 1 },
    { name: 'owlto-server-2026.12.1800-darwin-arm64.tar.gz', modifiedMs: 2 },
    { name: 'owlto-server-2026.12.1900-darwin-x64.tar.gz', modifiedMs: 3 },
    { name: 'owlto-server-2026.12.1800-darwin-arm64.tar.gz.sha256', modifiedMs: 4 }
  ]
  assert.equal(newestPackage(files, 'arm64'), 'owlto-server-2026.12.1800-darwin-arm64.tar.gz')
  assert.equal(newestPackage(files, 'x64'), 'owlto-server-2026.12.1900-darwin-x64.tar.gz')
  assert.deepEqual(parsePackageName('owlto-server-2026.12.1800-darwin-x64.tar.gz'), {
    version: '2026.12.1800',
    arch: 'x64'
  })
  assert.equal(parsePackageName('owlto-server-2026.12.1800-linux-x64.tar.gz'), null)
})

test('ssh failures map to what the user can do about them', () => {
  assert.equal(
    classifySshFailure(
      '@@@ WARNING: REMOTE HOST IDENTIFICATION HAS CHANGED! @@@\nHost key verification failed.'
    ),
    'host_key_changed'
  )
  assert.equal(classifySshFailure('Host key verification failed.'), null)
  assert.equal(classifySshFailure('me@mini: Permission denied (publickey,password).'), 'key_login')
  assert.equal(
    classifySshFailure('ssh: Could not resolve hostname nowhere: nodename nor servname'),
    'unreachable'
  )
  assert.equal(classifySshFailure('something else'), 'ssh_failed')
})

test('pairing tries recommended addresses, then the SSH host, then the rest', () => {
  assert.deepEqual(
    pairingAddresses(
      [
        { host: '192.168.64.1', recommended: false },
        { host: '192.168.1.20', recommended: true }
      ],
      '192.168.1.20',
      47320
    ),
    ['192.168.1.20:47320', '192.168.64.1:47320']
  )
  assert.equal(shellQuote("it's"), `'it'\\''s'`)
  assert.equal(shellQuote('/tmp/a.tgz'), '/tmp/a.tgz')
})

test('local-network hosts are the ones macOS Local Network privacy covers', () => {
  for (const host of [
    '10.0.0.186',
    '172.16.0.1',
    '172.31.255.254',
    '192.168.1.20',
    '169.254.10.1',
    'mini.local',
    'Mini.Local.',
    'fe80::1%en0',
    '[fe80::1]',
    'fd12:3456::1'
  ])
    assert.equal(isLocalNetworkHost(host), true, host)
  for (const host of [
    '172.32.0.1',
    '172.15.0.1',
    '8.8.8.8',
    '100.101.102.103',
    'mini.tailnet.ts.net',
    'example.com',
    '2001:db8::1',
    'localhost'
  ])
    assert.equal(isLocalNetworkHost(host), false, host)
  assert.equal(isNoRoute('ssh: connect to host 10.0.0.186 port 22: No route to host'), true)
  assert.equal(isNoRoute('EHOSTUNREACH'), true)
  assert.equal(isNoRoute('Connection refused'), false)
  assert.equal(addressHost('10.0.0.186:47320'), '10.0.0.186')
  assert.equal(addressHost('[fe80::1%en0]:47320'), 'fe80::1%en0')
  assert.equal(addressHost('mini.local:47320'), 'mini.local')
  assert.deepEqual(parseSshConfig('hostname 10.0.0.186\nport 2222\n'), {
    host: '10.0.0.186',
    port: 2222,
    proxied: false
  })
  assert.equal(parseSshConfig('hostname mini\nproxyjump bastion\n').proxied, true)
  assert.equal(parseSshConfig('hostname mini\nproxycommand none\n').proxied, false)
})

/** A Mac reachable over SSH, answering each command the setup sends. */
function fakeMac({
  justPairedCode = '123456',
  hostKeyKnown = true,
  sleep = 0,
  sshHost = '192.168.1.20'
} = {}) {
  const calls = []
  let knownHost = hostKeyKnown
  const reply = (value) => ({
    code: 0,
    stdout: `${JSON.stringify({ ok: true, value })}\n`,
    stderr: ''
  })
  const host = {
    deviceId: 'host-1',
    port: 47320,
    listenError: null,
    addresses: [{ host: '192.168.1.20', interface: 'en0', recommended: true }],
    pairing: { code: 'ABCDEFGH' }
  }
  const run = async (command, args, { input }) => {
    calls.push({ command, args, input })
    const line = args.at(-1)
    if (command.endsWith('ssh-keyscan'))
      return { code: 0, stdout: '192.168.1.20 ssh-ed25519 AAAAkey\n', stderr: '' }
    if (command.endsWith('ssh-keygen'))
      return { code: 0, stdout: '256 SHA256:abc 192.168.1.20 (ED25519)\n', stderr: '' }
    if (command.endsWith('scp')) return { code: 0, stdout: '', stderr: '' }
    if (args[0] === '-G') return { code: 0, stdout: `hostname ${sshHost}\nport 22\n`, stderr: '' }
    if (args.includes('-O')) return { code: 0, stdout: '', stderr: '' }
    if (line === 'true')
      return knownHost
        ? { code: 0, stdout: '', stderr: '' }
        : { code: 255, stdout: '', stderr: 'Host key verification failed.\n' }
    if (line.includes('uname -s'))
      return { code: 0, stdout: 'Darwin\narm64\n15.5\nme\n/Users/me\n', stderr: '' }
    if (line.includes('free_mb'))
      return {
        code: 0,
        stdout: `free_mb=90000\ndesktop_data_root=no\nport=free\ninstalled=none\ntool_git=/usr/bin/git\nsleep=${sleep}\nblockall=off\n`,
        stderr: ''
      }
    if (line.includes('shasum -a 256')) return { code: 0, stdout: 'sha256-ok\n', stderr: '' }
    if (line.includes('tar -xzf')) return { code: 0, stdout: 'Owlto 2026.12.1800\n', stderr: '' }
    if (line.includes('sudo -S')) return { code: 0, stdout: '', stderr: '' }
    if (line.includes('launchctl bootstrap')) return { code: 0, stdout: '', stderr: '' }
    if (line.includes('cat >')) return { code: 0, stdout: '', stderr: '' }
    if (line.includes(' stop ')) return { code: 0, stdout: '', stderr: '' }
    if (line.includes('until'))
      return { code: 0, stdout: 'Owlto 2026.12.1800, pid 1\n', stderr: '' }
    if (line.includes('call remote-set-access')) return reply(host)
    if (line.includes('call remote-start-pairing')) return reply(host)
    if (line.includes('call remote-overview'))
      return reply({
        ...host,
        justPaired: { deviceId: 'me-1', name: 'This Mac', safetyCode: justPairedCode }
      })
    if (
      line.includes('call remote-dismiss-just-paired') ||
      line.includes('call remote-revoke-client')
    )
      return reply(host)
    return { code: 1, stdout: '', stderr: `unexpected: ${line}` }
  }
  return {
    calls,
    run,
    trust: () => {
      knownHost = true
    }
  }
}

function setup(mac, overrides = {}) {
  const home = mkdtempSync(join(tmpdir(), 'owlto-ssh-setup-'))
  const states = []
  const removed = []
  const paired = []
  const appended = []
  let settle
  const finished = new Promise((resolve) => {
    settle = resolve
  })
  const service = new SshSetupService({
    run: mac.run,
    home: () => home,
    packagesDir: () => ({ dir: '/repo/apps/owlto-server/release', source: 'checkout' }),
    touchLocalNetwork: async () => null,
    listDir: async () => [{ name: 'owlto-server-2026.12.1800-darwin-arm64.tar.gz', modifiedMs: 1 }],
    sha256: async () => 'f'.repeat(64),
    sleep: async () => {},
    appendKnownHosts: async (lines) => {
      appended.push(...lines)
      mac.trust()
    },
    pair: async (input) => {
      paired.push(input)
      return {
        deviceId: 'host-1',
        name: 'Mac mini',
        address: input.address,
        relay: false,
        mailbox: null,
        via: 'direct',
        pairedAt: '',
        status: 'online',
        lastSeenAt: null,
        safetyCode: '123456'
      }
    },
    removeDevice: (deviceId) => removed.push(deviceId),
    localDeviceId: () => 'me-1',
    changed: (state) => {
      states.push(state)
      if (['done', 'failed', 'canceled'].includes(state.status)) settle(state)
    },
    ...overrides
  })
  return {
    service,
    states,
    removed,
    paired,
    appended,
    finished,
    cleanup: () => rmSync(home, { recursive: true, force: true })
  }
}

test('a LaunchDaemon setup installs, pairs, and compares the digits over SSH', async () => {
  const mac = fakeMac({ sleep: 1 })
  const run = setup(mac)
  try {
    run.service.start({ target: 'me@mini', mode: 'daemon', sudoPassword: 's3cret' })
    const state = await run.finished
    assert.equal(state.status, 'done', JSON.stringify(state.error))
    assert.deepEqual(state.result, {
      deviceId: 'host-1',
      name: 'Mac mini',
      safetyCode: '123456',
      version: '2026.12.1800',
      address: '192.168.1.20:47320'
    })
    assert.deepEqual(
      state.steps.map((step) => step.status),
      ['done', 'done', 'done', 'done', 'done', 'done', 'done', 'done']
    )
    assert.deepEqual(state.notes, [{ code: 'sleep' }])
    assert.deepEqual(run.paired, [{ address: '192.168.1.20:47320', code: 'ABCDEFGH' }])
    // The password goes to sudo on stdin, and nowhere else.
    const withPassword = mac.calls.filter(
      (call) => call.input?.includes('s3cret') || call.args.some((arg) => arg.includes('s3cret'))
    )
    assert.equal(withPassword.length, 1)
    assert.equal(withPassword[0].input, 's3cret\n')
    assert.match(withPassword[0].args.at(-1), /^sudo -S -k -p '' /)
    assert.equal(JSON.stringify(run.states).includes('s3cret'), false)
    // Every ssh call keeps the target as one argument after `--`.
    for (const call of mac.calls.filter((c) => c.command === '/usr/bin/ssh' && c.args[0] !== '-G'))
      assert.equal(call.args[call.args.indexOf('--') + 1], 'me@mini')
    assert.ok(
      mac.calls.some((call) => call.args.at(-1)?.includes('call remote-dismiss-just-paired'))
    )
    assert.deepEqual(run.removed, [])
  } finally {
    run.cleanup()
  }
})

test('an unknown host key waits for the user, and trusting it continues', async () => {
  const mac = fakeMac({ hostKeyKnown: false })
  const run = setup(mac)
  try {
    run.service.start({ target: 'me@mini', mode: 'agent' })
    while (run.service.snapshot().status !== 'confirm-host')
      await new Promise((r) => setTimeout(r, 5))
    assert.deepEqual(run.service.snapshot().hostKey, {
      host: '192.168.1.20',
      port: 22,
      fingerprints: ['256 SHA256:abc 192.168.1.20 (ED25519)']
    })
    run.service.trustHost(true)
    const state = await run.finished
    assert.equal(state.status, 'done', JSON.stringify(state.error))
    assert.deepEqual(run.appended, ['192.168.1.20 ssh-ed25519 AAAAkey'])
    assert.ok(mac.calls.some((call) => call.args.at(-1)?.includes('launchctl bootstrap')))
    assert.equal(
      mac.calls.some((call) => call.args.at(-1)?.includes('sudo')),
      false
    )
  } finally {
    run.cleanup()
  }
})

test('rejecting the host key stops before anything is installed', async () => {
  const mac = fakeMac({ hostKeyKnown: false })
  const run = setup(mac)
  try {
    run.service.start({ target: 'me@mini', mode: 'agent' })
    while (run.service.snapshot().status !== 'confirm-host')
      await new Promise((r) => setTimeout(r, 5))
    run.service.trustHost(false)
    const state = await run.finished
    assert.equal(state.status, 'failed')
    assert.equal(state.error.code, 'host_key_rejected')
    assert.deepEqual(run.appended, [])
    assert.equal(
      mac.calls.some((call) => call.command === '/usr/bin/scp'),
      false
    )
  } finally {
    run.cleanup()
  }
})

test('different safety digits remove the pairing on both Macs', async () => {
  const mac = fakeMac({ justPairedCode: '999999' })
  const run = setup(mac)
  try {
    run.service.start({ target: 'me@mini', mode: 'agent' })
    const state = await run.finished
    assert.equal(state.status, 'failed')
    assert.equal(state.error.code, 'safety_mismatch')
    assert.deepEqual(run.removed, ['host-1'])
    assert.ok(mac.calls.some((call) => call.args.at(-1)?.includes('call remote-revoke-client')))
  } finally {
    run.cleanup()
  }
})

test('an address that does not answer moves on; a wrong code stops', async () => {
  const tried = []
  const unanswered = setup(fakeMac({ sshHost: 'mini.tailnet.ts.net' }), {
    pair: async (input) => {
      tried.push(input.address)
      throw new OwltoError('remote_unreachable', 'EHOSTUNREACH')
    }
  })
  try {
    unanswered.service.start({ target: 'me@mini', mode: 'agent' })
    const state = await unanswered.finished
    assert.equal(state.error.code, 'pair_failed')
    assert.deepEqual(tried, ['192.168.1.20:47320', 'mini.tailnet.ts.net:47320'])
    assert.match(state.error.detail, /remote_unreachable: EHOSTUNREACH/)
  } finally {
    unanswered.cleanup()
  }
  tried.length = 0
  const wrongCode = setup(fakeMac({ sshHost: 'mini.tailnet.ts.net' }), {
    pair: async (input) => {
      tried.push(input.address)
      throw new OwltoError('remote_pairing_failed', 'bad code')
    }
  })
  try {
    wrongCode.service.start({ target: 'me@mini', mode: 'agent' })
    const state = await wrongCode.finished
    assert.equal(state.error.code, 'pair_failed')
    assert.deepEqual(tried, ['192.168.1.20:47320'])
  } finally {
    wrongCode.cleanup()
  }
})

test('a Mac without the key, or another OS, fails with its own reason', async () => {
  const locked = fakeMac()
  const run = setup({
    ...locked,
    run: async (command, args, options) =>
      args.at(-1) === 'true'
        ? { code: 255, stdout: '', stderr: 'me@mini: Permission denied (publickey).\n' }
        : locked.run(command, args, options)
  })
  try {
    run.service.start({ target: 'me@mini', mode: 'agent' })
    const state = await run.finished
    assert.equal(state.error.code, 'key_login')
    assert.equal(state.steps[0].status, 'failed')
  } finally {
    run.cleanup()
  }
  const linux = fakeMac()
  const other = setup({
    ...linux,
    run: async (command, args, options) =>
      args.at(-1)?.includes('uname -s')
        ? { code: 0, stdout: 'Linux\nx86_64\n-\nme\n/home/me\n', stderr: '' }
        : linux.run(command, args, options)
  })
  try {
    other.service.start({ target: 'me@box', mode: 'agent' })
    const state = await other.finished
    assert.equal(state.error.code, 'not_mac')
    assert.equal(state.error.detail, 'Linux')
  } finally {
    other.cleanup()
  }
})

test('a local-network Mac macOS keeps Owlto from reaching gets the Local Network hint', async () => {
  // This process connects once first, so macOS can ask; a refusal stops before ssh runs.
  const touched = []
  const refusedMac = fakeMac({ sshHost: '10.0.0.186' })
  const refused = setup(refusedMac, {
    appName: () => 'Owlto Debug',
    touchLocalNetwork: async (host, port) => {
      touched.push(`${host}:${port}`)
      return 'EHOSTUNREACH'
    }
  })
  try {
    refused.service.start({ target: 'me@10.0.0.186', mode: 'agent' })
    const state = await refused.finished
    assert.equal(state.error.code, 'local_network')
    assert.match(state.error.detail, /EHOSTUNREACH 10\.0\.0\.186 port 22/)
    assert.equal(state.appName, 'Owlto Debug')
    assert.deepEqual(touched, ['10.0.0.186:22'])
    assert.equal(
      refusedMac.calls.some((call) => call.args.at(-1) === 'true'),
      false
    )
  } finally {
    refused.cleanup()
  }
  // ssh's own "No route to host": the hint on the local network, the plain reason elsewhere.
  for (const [sshHost, code, touches] of [
    ['192.168.1.20', 'local_network', 1],
    ['203.0.113.5', 'unreachable', 0]
  ]) {
    const mac = fakeMac({ sshHost })
    let count = 0
    const run = setup(
      {
        ...mac,
        run: async (command, args, options) =>
          args.at(-1) === 'true'
            ? {
                code: 255,
                stdout: '',
                stderr: `ssh: connect to host ${sshHost} port 22: No route to host\n`
              }
            : mac.run(command, args, options)
      },
      {
        touchLocalNetwork: async () => {
          count++
          return null
        }
      }
    )
    try {
      run.service.start({ target: `me@${sshHost}`, mode: 'agent' })
      const state = await run.finished
      assert.equal(state.error.code, code, sshHost)
      assert.equal(count, touches, sshHost)
    } finally {
      run.cleanup()
    }
  }
  // Pairing refused the same way on a local address.
  const blocked = setup(fakeMac(), {
    pair: async () => {
      throw new OwltoError('remote_unreachable', 'EHOSTUNREACH')
    }
  })
  try {
    blocked.service.start({ target: 'me@mini', mode: 'agent' })
    const state = await blocked.finished
    assert.equal(state.error.code, 'local_network')
    assert.equal(state.steps[6].status, 'failed')
  } finally {
    blocked.cleanup()
  }
})

test('the default packages are the newest per chip, and say where they come from', async () => {
  const none = setup(fakeMac(), { packagesDir: () => null, appName: () => 'Owlto' })
  try {
    await none.service.refreshPackages()
    assert.equal(none.service.snapshot().defaultPackages, null)
    assert.equal(none.service.snapshot().appName, 'Owlto')
  } finally {
    none.cleanup()
  }
  const listed = []
  const bundled = setup(fakeMac(), {
    packagesDir: () => ({ dir: '/Owlto.app/Contents/Resources/owlto-server', source: 'bundled' }),
    appVersion: () => '2026.12.1800',
    listDir: async (dir) => {
      listed.push(dir)
      return [
        { name: 'owlto-server-2026.12.1800-darwin-x64.tar.gz', modifiedMs: 2 },
        { name: 'owlto-server-2026.12.1800-darwin-x64.tar.gz.sha256', modifiedMs: 2 },
        { name: 'owlto-server-2026.12.1800-darwin-arm64.tar.gz', modifiedMs: 1 },
        { name: 'owlto-server-2026.12.1800-linux-x64.tar.gz', modifiedMs: 3 }
      ]
    }
  })
  try {
    // Nothing is known until the renderer asks; then both chips, in a fixed order.
    assert.equal(bundled.service.snapshot().defaultPackages, null)
    await bundled.service.refreshPackages()
    assert.deepEqual(bundled.service.snapshot().defaultPackages, {
      source: 'bundled',
      packages: [
        { version: '2026.12.1800', arch: 'arm64' },
        { version: '2026.12.1800', arch: 'x64' }
      ],
      versionMismatch: false
    })
    assert.deepEqual(listed, ['/Owlto.app/Contents/Resources/owlto-server'])
  } finally {
    bundled.cleanup()
  }
  const stale = setup(fakeMac(), { appVersion: () => '2027.1.100' })
  try {
    await stale.service.refreshPackages()
    const defaults = stale.service.snapshot().defaultPackages
    assert.equal(defaults.source, 'checkout')
    assert.deepEqual(defaults.packages, [{ version: '2026.12.1800', arch: 'arm64' }])
    assert.equal(defaults.versionMismatch, true)
  } finally {
    stale.cleanup()
  }
})

test('a Mac whose chip has no default package asks for one', async () => {
  const mac = fakeMac()
  const run = setup(
    {
      ...mac,
      run: async (command, args, options) =>
        args.at(-1)?.includes('uname -s')
          ? { code: 0, stdout: 'Darwin\nx86_64\n15.5\nme\n/Users/me\n', stderr: '' }
          : mac.run(command, args, options)
    },
    {}
  )
  try {
    run.service.start({ target: 'me@mini', mode: 'agent' })
    const state = await run.finished
    assert.equal(state.error.code, 'no_package')
    assert.equal(state.error.detail, 'x64')
  } finally {
    run.cleanup()
  }
})

test('one setup at a time, and stopping it ends as canceled', async () => {
  const mac = fakeMac({ hostKeyKnown: false })
  const run = setup(mac)
  try {
    run.service.start({ target: 'me@mini', mode: 'agent' })
    assert.throws(() => run.service.start({ target: 'me@mini', mode: 'agent' }), /already running/)
    while (run.service.snapshot().status !== 'confirm-host')
      await new Promise((r) => setTimeout(r, 5))
    run.service.cancel()
    const state = await run.finished
    assert.equal(state.status, 'canceled')
    assert.equal(run.service.cancel().status, 'idle')
  } finally {
    run.cleanup()
  }
})
