import { afterEach, expect, it, vi } from 'vitest'
import { SignalingClient } from './signaling'

class TestSocket {
  static OPEN = 1
  readyState = 1
  frames: { type: string, roomId?: string }[] = []
  onopen!: () => void
  onmessage!: (event: {data: string}) => void
  onclose!: (event: {code: number, wasClean: boolean}) => void
  constructor() {
    sockets.push(this)
    queueMicrotask(() => this.onopen())
  }
  send(frame: string) {
    this.frames.push(JSON.parse(frame))
  }
  receive(type: string) {
    this.onmessage({ data: JSON.stringify({ type, roomId: 'TEST01' }) })
  }
  close(code = 1006) {
    this.readyState = 3
    this.onclose({ code, wasClean: code === 1000 })
  }
}

const sockets: TestSocket[] = []
const currentSocket = () => sockets[sockets.length - 1]

afterEach(() => {
  sockets.length = 0
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

it('requires a room code before opening a socket', async () => {
  vi.stubGlobal('WebSocket', TestSocket)
  const client = new SignalingClient('wss://example.invalid')
  for (const code of ['', '   ', 'TOOLONG']) {
    await expect(client.createRoom(code)).rejects.toThrow(/room code/)
    await expect(client.joinRoom(code)).rejects.toThrow(/room code/)
  }
  expect(sockets).toHaveLength(0)
})

it('rejoins before resuming relay traffic and cancels retries when leaving', async () => {
  vi.useFakeTimers()
  vi.stubGlobal('WebSocket', TestSocket)
  const client = new SignalingClient('wss://example.invalid')
  const joined = client.joinRoom('TEST01')
  await vi.advanceTimersByTimeAsync(0)
  currentSocket().receive('room-joined')
  await joined
  currentSocket().close()
  await vi.advanceTimersByTimeAsync(1000)
  expect(currentSocket().frames).toMatchObject([{ type: 'join-room', roomId: 'TEST01' }])
  expect(client.sendRelayMessage({ text: 'early' })).toBe(false)
  currentSocket().receive('room-joined')
  expect(client.sendRelayMessage({ text: 'after idle' })).toBe(true)
  expect(currentSocket().frames[1].type).toBe('relay-message')
  currentSocket().close()
  const lastSocket = currentSocket()
  client.disconnect()
  await vi.advanceTimersByTimeAsync(60000)
  expect(currentSocket()).toBe(lastSocket)
})

it('keeps an idle room alive and replaces a socket that stops answering', async () => {
  vi.useFakeTimers()
  vi.stubGlobal('WebSocket', TestSocket)
  const client = new SignalingClient('wss://example.invalid')
  const created = client.createRoom('TEST01')
  await vi.advanceTimersByTimeAsync(0)
  currentSocket().receive('room-created')
  await created
  const first = currentSocket()
  await vi.advanceTimersByTimeAsync(20000)
  expect(first.frames[1]).toEqual({ type: 'ping' })
  first.receive('pong')
  await vi.advanceTimersByTimeAsync(20000)
  expect(first.frames[2]).toEqual({ type: 'ping' })
  await vi.advanceTimersByTimeAsync(21000)
  expect(currentSocket()).not.toBe(first)
  expect(currentSocket().frames[0]).toMatchObject({ type: 'join-room', roomId: 'TEST01' })
  client.disconnect()
})
