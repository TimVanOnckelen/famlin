import { describe, it, expect } from 'vitest'
import { NTFY_TOPIC_PATTERN, ntfyServerHost, ntfySubscribeLink, ntfyTopicFromBytes, ntfyTopicUrl } from '../ntfy'

describe('ntfy helpers', () => {
  it('builds a valid, prefixed topic from random bytes', () => {
    const bytes = new Uint8Array(20).map((_, i) => i * 13)
    const topic = ntfyTopicFromBytes(bytes)
    expect(topic).toMatch(/^famlin-[a-z0-9]{20}$/)
    expect(NTFY_TOPIC_PATTERN.test(topic)).toBe(true)
    expect(() => ntfyTopicFromBytes(new Uint8Array(4))).toThrow()
  })

  it('links to the topic on the server and in the ntfy app', () => {
    expect(ntfyTopicUrl('https://ntfy.sh/', 'famlin-abc')).toBe('https://ntfy.sh/famlin-abc')
    expect(ntfySubscribeLink('https://ntfy.sh', 'famlin-abc')).toBe('ntfy://ntfy.sh/famlin-abc')
    expect(ntfySubscribeLink('http://192.168.1.5:8080/ntfy/', 'famlin-abc')).toBe(
      'ntfy://192.168.1.5:8080/ntfy/famlin-abc?secure=false'
    )
    expect(ntfySubscribeLink('not a url', 'x')).toBeNull()
    expect(ntfyServerHost('https://ntfy.example.com/')).toBe('ntfy.example.com')
  })
})
