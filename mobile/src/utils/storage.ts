import { Platform } from 'react-native'
import AsyncStorage from '@react-native-async-storage/async-storage'
import * as SecureStore from 'expo-secure-store'
import type { StorageAdapter } from '@famlin/api-client'

const TOKEN_KEY = 'famlin_token'
const SERVER_URL_KEY = 'famlin_server_url'
const LANGUAGE_KEY = 'famlin_language'
const PUSH_TOKEN_KEY = 'famlin_push_token'
const DEVICE_INSTALL_ID_KEY = 'famlin_device_install_id'
const DEVICE_REPORT_KEY = 'famlin_device_report'
const CACHED_USER_KEY = 'famlin_cached_user'

export async function getItem(key: string): Promise<string | null> {
  if (Platform.OS === 'web') {
    return AsyncStorage.getItem(key)
  }
  return SecureStore.getItemAsync(key)
}

export async function setItem(key: string, value: string): Promise<void> {
  if (Platform.OS === 'web') {
    return AsyncStorage.setItem(key, value)
  }
  // The keychain's default is only readable while the phone is unlocked, but
  // waiting posts are also sent in the background with the screen locked
  // (utils/outboxBackgroundTask.ts). iOS only; items saved by an older
  // version move over at the next write (the session: every launch).
  return SecureStore.setItemAsync(key, value, { keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK })
}

export async function deleteItem(key: string): Promise<void> {
  if (Platform.OS === 'web') {
    return AsyncStorage.removeItem(key)
  }
  return SecureStore.deleteItemAsync(key)
}

export async function getToken(): Promise<string | null> {
  return getItem(TOKEN_KEY)
}

export async function setToken(value: string): Promise<void> {
  return setItem(TOKEN_KEY, value)
}

export async function deleteToken(): Promise<void> {
  return deleteItem(TOKEN_KEY)
}

export async function getServerUrl(): Promise<string | null> {
  return getItem(SERVER_URL_KEY)
}

export async function setServerUrl(value: string): Promise<void> {
  return setItem(SERVER_URL_KEY, value)
}

export async function deleteServerUrl(): Promise<void> {
  return deleteItem(SERVER_URL_KEY)
}

export async function getLanguage(): Promise<string | null> {
  return getItem(LANGUAGE_KEY)
}

export async function setLanguage(value: string): Promise<void> {
  return setItem(LANGUAGE_KEY, value)
}

export async function deleteLanguage(): Promise<void> {
  return deleteItem(LANGUAGE_KEY)
}

export async function getPushToken(): Promise<string | null> {
  return getItem(PUSH_TOKEN_KEY)
}

export async function setPushToken(value: string): Promise<void> {
  return setItem(PUSH_TOKEN_KEY, value)
}

export async function deletePushToken(): Promise<void> {
  return deleteItem(PUSH_TOKEN_KEY)
}

export async function getDeviceInstallId(): Promise<string | null> {
  return getItem(DEVICE_INSTALL_ID_KEY)
}

export async function setDeviceInstallId(value: string): Promise<void> {
  return setItem(DEVICE_INSTALL_ID_KEY, value)
}

export async function getDeviceReport(): Promise<string | null> {
  return getItem(DEVICE_REPORT_KEY)
}

export async function setDeviceReport(value: string): Promise<void> {
  return setItem(DEVICE_REPORT_KEY, value)
}

export async function deleteDeviceReport(): Promise<void> {
  return deleteItem(DEVICE_REPORT_KEY)
}

// The signed-in profile as last fetched, so a launch without a connection
// can open the app on the cached feed instead of the login screen (see
// App.tsx's bootstrap). Bound to the server it came from. In AsyncStorage,
// not SecureStore: it holds no credential, and SecureStore warns past 2 KB.
export interface CachedUser<T> {
  serverUrl: string
  user: T
}

export async function getCachedUser<T>(): Promise<CachedUser<T> | null> {
  try {
    const raw = await AsyncStorage.getItem(CACHED_USER_KEY)
    return raw ? (JSON.parse(raw) as CachedUser<T>) : null
  } catch {
    return null
  }
}

export async function setCachedUser<T>(value: CachedUser<T>): Promise<void> {
  await AsyncStorage.setItem(CACHED_USER_KEY, JSON.stringify(value)).catch(() => {})
}

export async function deleteCachedUser(): Promise<void> {
  await AsyncStorage.removeItem(CACHED_USER_KEY).catch(() => {})
}

// Adapts these primitives to @famlin/api-client's StorageAdapter port, so the
// shared client/auth store can read/write the session token and server URL
// without importing anything React-Native-specific themselves.
export const mobileStorageAdapter: StorageAdapter = {
  getItem,
  setItem,
  removeItem: deleteItem,
}
