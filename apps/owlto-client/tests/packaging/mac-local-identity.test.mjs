import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import identity from '../../scripts/mac-local-identity.cjs'

const ELECTRON_UUID = Buffer.from('4c4c44e455553144a1dc03dd9b4edaaf', 'hex')

/** A minimal 64-bit Mach-O image: a header, one LC_SEGMENT_64 stub, and an LC_UUID. */
function thinImage(uuid) {
  const image = Buffer.alloc(32 + 16 + 24)
  image.writeUInt32LE(0xfeedfacf, 0)
  image.writeUInt32LE(2, 16)
  image.writeUInt32LE(16 + 24, 20)
  image.writeUInt32LE(0x19, 32)
  image.writeUInt32LE(16, 36)
  image.writeUInt32LE(0x1b, 48)
  image.writeUInt32LE(24, 52)
  uuid.copy(image, 56)
  return image
}

/** A universal file holding two images at 4 KiB-aligned offsets. */
function fatFile(first, second) {
  const file = Buffer.alloc(0x3000)
  file.writeUInt32BE(0xcafebabe, 0)
  file.writeUInt32BE(2, 4)
  for (const [index, image, offset] of [
    [0, first, 0x1000],
    [1, second, 0x2000]
  ]) {
    const entry = 8 + index * 20
    file.writeUInt32BE(offset, entry + 8)
    file.writeUInt32BE(image.length, entry + 12)
    image.copy(file, offset)
  }
  return file
}

async function withFile(contents, check) {
  const directory = await mkdtemp(join(tmpdir(), 'owlto-local-identity-'))
  try {
    const file = join(directory, 'Owlto Debug')
    await writeFile(file, contents)
    await check(file)
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
}

test('a local build gets its own main-executable UUID, the same on every build', async () => {
  await withFile(thinImage(ELECTRON_UUID), async (file) => {
    const [first] = identity.rewriteMachOUuid(file, 'dev.owlto.app.debug')
    assert.notEqual(first, ELECTRON_UUID.toString('hex'))
    // Version 5, RFC 4122 variant.
    assert.equal(first[12], '5')
    assert.match(first[16], /[89ab]/)
    const written = await readFile(file)
    assert.equal(written.subarray(56, 72).toString('hex'), first)
    // Only the UUID changed.
    assert.deepEqual(written.subarray(0, 56), thinImage(ELECTRON_UUID).subarray(0, 56))
  })
  // Another build of the same bundle id gets the same UUID; another bundle id does not.
  const again = []
  for (const seed of ['dev.owlto.app.debug', 'dev.owlto.app.debug', 'dev.owlto.app'])
    await withFile(thinImage(ELECTRON_UUID), async (file) => {
      again.push(identity.rewriteMachOUuid(file, seed)[0])
    })
  assert.equal(again[0], again[1])
  assert.notEqual(again[0], again[2])
})

test('every image of a universal executable gets a UUID of its own', async () => {
  await withFile(fatFile(thinImage(ELECTRON_UUID), thinImage(ELECTRON_UUID)), async (file) => {
    const uuids = identity.rewriteMachOUuid(file, 'dev.owlto.app.debug')
    assert.equal(uuids.length, 2)
    assert.notEqual(uuids[0], uuids[1])
    const written = await readFile(file)
    assert.equal(written.subarray(0x1000 + 56, 0x1000 + 72).toString('hex'), uuids[0])
    assert.equal(written.subarray(0x2000 + 56, 0x2000 + 72).toString('hex'), uuids[1])
  })
})

test('a file that is not a 64-bit Mach-O is refused, not rewritten', async () => {
  const text = Buffer.from('#!/bin/sh\necho not a binary\n')
  await withFile(text, async (file) => {
    assert.throws(() => identity.rewriteMachOUuid(file, 'dev.owlto.app.debug'), /Mach-O/)
    assert.deepEqual(await readFile(file), text)
  })
})
