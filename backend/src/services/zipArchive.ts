import fs from 'node:fs'
import path from 'node:path'
import { PassThrough, type Readable } from 'node:stream'
import yazl from 'yazl'

// Entries are stored, not compressed: exports are mostly photos and videos,
// which don't shrink.
const STORED = { compress: false }

/** What a `directory()` filter is given: the file's path relative to the directory. */
export interface DirectoryEntry {
  name: string
}

/**
 * A zip archive as a readable stream. Entries are written in the order they
 * were added, one at a time, so a stream source is only read once its turn
 * comes. Read (or pipe) the archive and call `finalize()` after the last entry.
 *
 * A failing entry destroys the archive with that error. Stream sources are
 * not watched for errors: whoever appends one handles its `'error'`.
 */
export class ZipArchive extends PassThrough {
  private readonly zip = new yazl.ZipFile()
  private finalized: Promise<void> | null = null

  constructor() {
    super()
    this.zip.on('error', (err: Error) => this.destroy(err))
    this.zip.outputStream.pipe(this)
  }

  /** Adds an entry from memory or from a stream. */
  append(source: string | Buffer | Readable, entry: { name: string }): void {
    if (this.destroyed) return
    if (typeof source === 'string' || Buffer.isBuffer(source)) {
      this.zip.addBuffer(Buffer.isBuffer(source) ? source : Buffer.from(source), entry.name, STORED)
    } else {
      this.zip.addReadStream(source, entry.name, STORED)
    }
  }

  /** Adds a file from disk. */
  file(filePath: string, entry: { name: string }): void {
    if (this.destroyed) return
    this.zip.addFile(filePath, entry.name, STORED)
  }

  /**
   * Adds every file under `dir`, at `prefix/<relative path>`. `filter` may
   * return `false` to leave a file out.
   */
  directory(dir: string, prefix: string, filter?: (entry: DirectoryEntry) => DirectoryEntry | false): void {
    const files = fs
      .readdirSync(dir, { recursive: true, withFileTypes: true })
      .filter((item) => item.isFile())
      .map((item) => path.relative(dir, path.join(item.parentPath, item.name)))
      .sort()
    for (const relative of files) {
      if (filter && filter({ name: relative }) === false) continue
      this.file(path.join(dir, relative), { name: path.posix.join(prefix, ...relative.split(path.sep)) })
    }
  }

  /**
   * Closes the archive: no entry can be added afterwards. Resolves once the
   * whole archive has been read, or it was aborted; rejects if it failed.
   */
  finalize(): Promise<void> {
    this.finalized ??= new Promise((resolve, reject) => {
      if (this.destroyed) return resolve()
      this.once('end', resolve)
      this.once('error', reject)
      this.once('close', resolve)
      this.zip.end()
    })
    return this.finalized
  }

  /** Stops the archive without an error, e.g. when its reader has gone away. */
  abort(): void {
    this.destroy()
  }

  override _destroy(err: Error | null, callback: (error?: Error | null) => void): void {
    this.zip.outputStream.unpipe(this)
    // yazl keeps writing into its output stream; without a reader or an
    // 'error' listener that would buffer without limit or throw.
    this.zip.outputStream.on('error', () => {})
    this.zip.outputStream.resume()
    super._destroy(err, callback)
  }
}

/** The archive type the export builders hand out. */
export type Archiver = ZipArchive
