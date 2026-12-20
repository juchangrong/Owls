// Packs a built server (dist/) for macOS, one tarball per architecture, with its production
// node_modules and the official Node runtime from nodejs.org (checked against its SHA256SUMS):
//   release/owlto-server-<version>-darwin-<arch>.tar.gz and a .sha256 beside it.
// The desktop app ships these so Add device → Mac over SSH can install the server on another
// Mac. Run `pnpm build` first. Both architectures pack on either Mac: pnpm picks each one's
// optional native packages (such as @libsql/darwin-<arch>) by --cpu and --os.
//
//   node scripts/package-darwin.mjs [--arch=arm64,x64] [--node=v24.14.1]
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ARCHES = ['arm64', 'x64']
/** owlto-server uses node:sqlite and other APIs from this Node on. */
const MIN_NODE = [22, 16]

if (process.platform !== 'darwin') throw new Error('Package the darwin server on macOS.')

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const dist = join(root, 'dist')
const release = join(root, 'release')
const { version } = JSON.parse(readFileSync(resolve(root, '../owlto-client/package.json'), 'utf8'))

function option(name, fallback) {
  const prefix = `--${name}=`
  const arg = process.argv.slice(2).find((value) => value.startsWith(prefix))
  return arg ? arg.slice(prefix.length) : fallback
}

const arches = option('arch', ARCHES.join(','))
  .split(',')
  .map((arch) => arch.trim())
  .filter(Boolean)
for (const arch of arches) if (!ARCHES.includes(arch)) throw new Error(`No darwin-${arch} package.`)
const nodeVersion = option('node', process.version)
const [major, minor] = nodeVersion.replace(/^v/, '').split('.').map(Number)
if (
  !/^v\d+\.\d+\.\d+$/.test(nodeVersion) ||
  major < MIN_NODE[0] ||
  (major === MIN_NODE[0] && minor < MIN_NODE[1])
)
  throw new Error(`Node ${nodeVersion} is not a release from ${MIN_NODE.join('.')} on.`)
for (const file of ['owlto.mjs', 'browser-host.mjs', 'migrations', 'web/index.html'])
  if (!existsSync(join(dist, file)))
    throw new Error(`dist/${file} is missing; run pnpm build first.`)

function sha256(file) {
  return createHash('sha256').update(readFileSync(file)).digest('hex')
}

/** Downloads once into release/.node, then checks every file against the published sums. */
async function nodeRuntime(arch) {
  const cache = join(release, '.node', nodeVersion)
  mkdirSync(cache, { recursive: true })
  const base = `https://nodejs.org/dist/${nodeVersion}`
  const download = async (name) => {
    const file = join(cache, name)
    if (existsSync(file)) return file
    const response = await fetch(`${base}/${name}`)
    if (!response.ok) throw new Error(`${base}/${name} returned ${response.status}.`)
    writeFileSync(`${file}.part`, Buffer.from(await response.arrayBuffer()))
    cpSync(`${file}.part`, file)
    rmSync(`${file}.part`)
    return file
  }
  const name = `node-${nodeVersion}-darwin-${arch}.tar.gz`
  const sums = readFileSync(await download('SHASUMS256.txt'), 'utf8')
  const expected = sums
    .split('\n')
    .map((line) => line.trim().split(/\s+/))
    .find(([, file]) => file === name)?.[0]
  if (!expected) throw new Error(`SHASUMS256.txt for ${nodeVersion} lists no ${name}.`)
  const archive = await download(name)
  if (sha256(archive) !== expected) {
    rmSync(archive)
    throw new Error(`${name} does not match its published SHA-256.`)
  }
  return { archive, entry: `node-${nodeVersion}-darwin-${arch}/bin/node` }
}

async function pack(arch) {
  const work = mkdtempSync(join(tmpdir(), `owlto-server-darwin-${arch}-`))
  try {
    // Production dependencies for that Mac. Install scripts stay off: the one native addon in
    // the tree, better-sqlite3, is never loaded on the server (it uses node:sqlite).
    const deployed = join(work, 'deploy')
    execFileSync(
      'pnpm',
      [
        '--filter',
        'owlto-server',
        'deploy',
        '--prod',
        '--legacy',
        '--ignore-scripts',
        `--cpu=${arch}`,
        '--os=darwin',
        deployed
      ],
      { cwd: root, stdio: 'inherit' }
    )
    const libsql = join(deployed, 'node_modules', '@libsql')
    if (existsSync(libsql)) {
      const natives = readdirSync(libsql).filter((name) => name.startsWith('darwin-'))
      if (natives.join() !== `darwin-${arch}`)
        throw new Error(
          `@libsql natives for darwin-${arch}: found ${natives.join(', ') || 'none'}.`
        )
    }

    const name = 'owlto-server'
    const out = join(work, name)
    mkdirSync(join(out, 'dist'), { recursive: true })
    mkdirSync(join(out, 'runtime'), { recursive: true })
    for (const entry of ['bin', 'node_modules', 'package.json', 'README.md'])
      cpSync(join(deployed, entry), join(out, entry), { recursive: true, verbatimSymlinks: true })
    for (const entry of ['owlto.mjs', 'browser-host.mjs', 'migrations', 'web'])
      cpSync(join(dist, entry), join(out, 'dist', entry), { recursive: true })
    // deploy links the package to its own source folder; that link would point off the archive.
    rmSync(join(out, 'node_modules', name), { recursive: true, force: true })

    const runtime = await nodeRuntime(arch)
    execFileSync('tar', ['-xzf', runtime.archive, '-C', work, runtime.entry])
    cpSync(join(work, runtime.entry), join(out, 'runtime', 'node'))
    // nodejs.org signs its macOS binaries; a broken one fails here, not on the other Mac.
    execFileSync('/usr/bin/codesign', ['--verify', join(out, 'runtime', 'node')])

    mkdirSync(release, { recursive: true })
    const tarball = join(release, `owlto-server-${version}-darwin-${arch}.tar.gz`)
    execFileSync('tar', ['-czf', tarball, '-C', work, name], { stdio: 'inherit' })
    writeFileSync(`${tarball}.sha256`, `${sha256(tarball)}  ${basename(tarball)}\n`)
    console.log(`Packed ${tarball} (Node ${nodeVersion})`)
  } finally {
    rmSync(work, { recursive: true, force: true })
  }
}

for (const arch of arches) await pack(arch)
