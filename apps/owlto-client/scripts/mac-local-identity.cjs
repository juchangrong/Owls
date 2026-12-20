const { createHash } = require('node:crypto')
const { execFileSync } = require('node:child_process')
const { readFileSync, writeFileSync } = require('node:fs')
const path = require('node:path')

const MH_MAGIC_64 = 0xfeedfacf
const MH_CIGAM_64 = 0xcffaedfe
const FAT_MAGIC = 0xcafebabe
const FAT_MAGIC_64 = 0xcafebabf
const LC_UUID = 0x1b

/** The LC_UUID offsets in one thin 64-bit Mach-O image that starts at `base`. */
function uuidOffsetsInImage(buffer, base) {
  const magic = buffer.readUInt32LE(base)
  if (magic !== MH_MAGIC_64) {
    throw new Error(
      magic === MH_CIGAM_64 ? 'Big-endian Mach-O is not supported.' : 'Not a 64-bit Mach-O image.'
    )
  }
  const commands = buffer.readUInt32LE(base + 16)
  const offsets = []
  let cursor = base + 32
  for (let index = 0; index < commands; index++) {
    const command = buffer.readUInt32LE(cursor)
    const size = buffer.readUInt32LE(cursor + 4)
    if (command === LC_UUID) offsets.push(cursor + 8)
    cursor += size
  }
  return offsets
}

/** The LC_UUID offsets of every image in a thin or universal Mach-O file. */
function uuidOffsets(buffer) {
  const magic = buffer.readUInt32BE(0)
  if (magic !== FAT_MAGIC && magic !== FAT_MAGIC_64) return uuidOffsetsInImage(buffer, 0)
  const wide = magic === FAT_MAGIC_64
  const count = buffer.readUInt32BE(4)
  const offsets = []
  for (let index = 0; index < count; index++) {
    const entry = 8 + index * (wide ? 32 : 20)
    const base = wide ? Number(buffer.readBigUInt64BE(entry + 8)) : buffer.readUInt32BE(entry + 8)
    offsets.push(...uuidOffsetsInImage(buffer, base))
  }
  return offsets
}

/**
 * Gives an executable a UUID of its own, the same for every build of one bundle id. Every
 * Electron app starts from Electron's binary and so shares its LC_UUID, and macOS's Local
 * Network privacy tells apps apart by that UUID (Apple TN3179): a local build would otherwise
 * be taken for stock Electron or for the released Owlto. Returns the new UUIDs.
 */
function rewriteMachOUuid(file, seed) {
  const buffer = readFileSync(file)
  const offsets = uuidOffsets(buffer)
  if (!offsets.length) throw new Error(`${file} has no LC_UUID.`)
  const written = offsets.map((offset, index) => {
    const uuid = createHash('sha256')
      .update(`${seed}\0${index}\0`)
      .update(buffer.subarray(offset, offset + 16))
      .digest()
      .subarray(0, 16)
    // An RFC 4122 name-based UUID: version 5, variant 10.
    uuid[6] = (uuid[6] & 0x0f) | 0x50
    uuid[8] = (uuid[8] & 0x3f) | 0x80
    uuid.copy(buffer, offset)
    return uuid.toString('hex')
  })
  writeFileSync(file, buffer)
  return written
}

/**
 * A local build is not signed by electron-builder. Its main executable comes out with Electron's
 * linker signature, which names it `Electron` and binds no Info.plist, so the system does not
 * know the app by its bundle id. This gives the main executable its own UUID, then signs the
 * outer bundle ad hoc with the bundle id; the frameworks and helpers keep their own signatures.
 */
function prepareLocalMacIdentity(appPath, { appId, executableName }) {
  const executable = path.join(appPath, 'Contents', 'MacOS', executableName)
  const uuids = rewriteMachOUuid(executable, appId)
  execFileSync('/usr/bin/codesign', ['--force', '--sign', '-', '--identifier', appId, appPath], {
    stdio: 'inherit'
  })
  execFileSync('/usr/bin/codesign', ['--verify', '--strict', appPath], { stdio: 'inherit' })
  console.log(`Local identity: ${appId}, main executable UUID ${uuids.join(', ')}`)
}

module.exports = { prepareLocalMacIdentity, rewriteMachOUuid, uuidOffsets }
