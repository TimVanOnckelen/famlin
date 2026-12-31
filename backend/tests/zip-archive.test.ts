import { describe, it, expect } from 'vitest'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { Readable, Writable } from 'node:stream'
import yauzl from 'yauzl'
import { ZipArchive } from '../src/services/zipArchive.js'

function collect(archive: ZipArchive): Promise<Buffer> {
  const chunks: Buffer[] = []
  return new Promise((resolve, reject) => {
    archive.on('data', (chunk: Buffer) => chunks.push(chunk))
    archive.on('end', () => resolve(Buffer.concat(chunks)))
    archive.on('error', reject)
  })
}

function readZip(zip: Buffer): Promise<Record<string, string>> {
  return new Promise((resolve, reject) => {
    yauzl.fromBuffer(zip, { lazyEntries: true }, (err, file) => {
      if (err || !file) return reject(err)
      const entries: Record<string, string> = {}
      file.on('entry', (entry: yauzl.Entry) => {
        file.openReadStream(entry, (streamErr, stream) => {
          if (streamErr || !stream) return reject(streamErr)
          const chunks: Buffer[] = []
          stream.on('data', (chunk: Buffer) => chunks.push(chunk))
          stream.on('end', () => {
            entries[entry.fileName] = Buffer.concat(chunks).toString()
            file.readEntry()
          })
        })
      })
      file.on('end', () => resolve(entries))
      file.on('error', reject)
      file.readEntry()
    })
  })
}

async function tempDir(): Promise<string> {
  return fs.mkdtemp(path.join(os.tmpdir(), 'famlin-zip-'))
}

describe('ZipArchive', () => {
  it('writes strings, buffers, streams, files and directories in the order added', async () => {
    const dir = await tempDir()
    await fs.mkdir(path.join(dir, 'tree', 'sub', 'deeper'), { recursive: true })
    await fs.mkdir(path.join(dir, 'tree', 'empty'))
    await fs.writeFile(path.join(dir, 'one.json'), '{"one":1}')
    await fs.writeFile(path.join(dir, 'tree', 'top.txt'), 'top')
    await fs.writeFile(path.join(dir, 'tree', 'sub', 'deeper', 'leaf.txt'), 'leaf')
    await fs.writeFile(path.join(dir, 'tree', 'sub', 'skip.txt'), 'skip')

    const archive = new ZipArchive()
    const zip = collect(archive)
    archive.append('héllo', { name: 'text.txt' })
    archive.append(Buffer.from([0, 1, 2]), { name: 'bytes.bin' })
    archive.append(Readable.from([Buffer.from('str'), Buffer.from('eam')]), { name: 'uploads/stream.txt' })
    archive.file(path.join(dir, 'one.json'), { name: 'data/one.json' })
    archive.directory(path.join(dir, 'tree'), 'uploads/tree', (entry) =>
      entry.name.endsWith('skip.txt') ? false : entry
    )
    archive.append('', { name: 'empty.txt' })
    await archive.finalize()

    const buffer = await zip
    const entries = await readZip(buffer)
    expect(Object.keys(entries)).toEqual([
      'text.txt',
      'bytes.bin',
      'uploads/stream.txt',
      'data/one.json',
      'uploads/tree/sub/deeper/leaf.txt',
      'uploads/tree/top.txt',
      'empty.txt',
    ])
    expect(entries['text.txt']).toBe('héllo')
    expect(entries['uploads/stream.txt']).toBe('stream')
    expect(entries['data/one.json']).toBe('{"one":1}')
    expect(entries['uploads/tree/sub/deeper/leaf.txt']).toBe('leaf')

    // Also readable by an ordinary unzip tool, where one is installed.
    const zipPath = path.join(dir, 'out.zip')
    await fs.writeFile(zipPath, buffer)
    try {
      execFileSync('unzip', ['-tq', zipPath], { stdio: 'pipe' })
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err
    }
    await fs.rm(dir, { recursive: true, force: true })
  })

  it('fails with the error of a file that cannot be read', async () => {
    const archive = new ZipArchive()
    const zip = collect(archive)
    archive.file(path.join(os.tmpdir(), 'famlin-zip-does-not-exist'), { name: 'missing.txt' })
    const finalized = archive.finalize()
    await expect(zip).rejects.toThrow(/ENOENT/)
    await expect(finalized).rejects.toThrow(/ENOENT/)
    expect(archive.destroyed).toBe(true)
  })

  it('stops quietly on abort, also when nobody reads it, and ignores later entries', async () => {
    const archive = new ZipArchive()
    archive.pipe(new Writable({ highWaterMark: 1, write: () => {} }))
    archive.append(Readable.from([Buffer.alloc(1024 * 1024)]), { name: 'big.bin' })
    const finalized = archive.finalize()
    archive.abort()
    await expect(finalized).resolves.toBeUndefined()
    expect(archive.destroyed).toBe(true)
    archive.append('late', { name: 'late.txt' })
    archive.abort()
    await expect(archive.finalize()).resolves.toBeUndefined()
  })
})
