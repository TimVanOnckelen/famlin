import { Directory, File, Paths } from 'expo-file-system'
import * as Sharing from 'expo-sharing'
import { getUploadUrl } from '@famlin/api-client'

function originalsDirectory() {
  return new Directory(Paths.cache, 'immich-original')
}

export function removeDownloadedOriginals() {
  try {
    const directory = originalsDirectory()
    if (directory.exists) directory.delete()
  } catch {
    // Nothing to remove; the OS clears the cache anyway.
  }
}

/** Downloads an untouched original to a temp file and opens the share sheet.
 * The previous one is removed first rather than right after sharing, since
 * Android's share target may still be reading it when shareAsync returns. */
export async function shareOriginal(originalUrl: string) {
  removeDownloadedOriginals()
  const directory = originalsDirectory()
  directory.create()
  // A directory destination, so the native downloader names the file: the
  // download gives us no response headers to build a name from. iOS keeps the
  // server's name. Some Android versions can't parse it and use "original"
  // with the extension of the Content-Type.
  const file = await File.downloadFileAsync(getUploadUrl(originalUrl), directory)
  if (!(await Sharing.isAvailableAsync())) throw new Error('Sharing is not available')
  await Sharing.shareAsync(file.uri)
}
