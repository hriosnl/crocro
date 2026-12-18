import { afterEach, expect, it, vi } from 'vitest'

const memory: Record<string, unknown> = {}
let send: (message: { type: string, payload?: { roomId: string } }) => Promise<{ roomId?: string, success?: boolean }>
const session = {
  get: vi.fn(async () => ({ ...memory })),
  set: vi.fn(async (values: object) => { Object.assign(memory, values) }),
  remove: vi.fn(async (key: string) => { delete memory[key] })
}
vi.mock('webextension-polyfill', () => ({
  default: {
    runtime: {
      onMessage: { addListener: (fn: typeof send) => { send = fn } },
      onConnect: { addListener: vi.fn() },
      getBrowserInfo: vi.fn()
    },
    storage: { session }
  }
}))
vi.mock('../lib/storage', () => ({
  StorageManager: class { async saveSession() {} }
}))

const token = '00000000-0000-4000-8000-000000000001'
const requests: { type: string, session?: string }[] = []
class Socket {
  static OPEN = 1
  readyState = 1
  onopen!: () => void
  onmessage!: (event: { data: string }) => void
  constructor() { queueMicrotask(() => this.onopen()) }
  send(raw: string) {
    const frame = JSON.parse(raw)
    requests.push(frame)
    if (frame.type === 'ping') return
    if (frame.session && frame.session !== token) {
      this.onmessage({ data: JSON.stringify({ type: 'error', data: { message: 'Room has changed' } }) })
      return
    }
    const type = frame.type === 'create-room' ? 'room-created' : 'room-joined'
    this.onmessage({ data: JSON.stringify({ type, roomId: frame.roomId, session: token }) })
  }
  close() { this.readyState = 3 }
}

async function startBackground() {
  vi.clearAllTimers()
  vi.resetModules()
  await import('./index')
}

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.clearAllMocks()
  requests.length = 0
  delete memory.activeRoom
})

it('restores the same room after Firefox unloads the background until Leave is clicked', async () => {
  vi.useFakeTimers()
  vi.stubGlobal('WebSocket', Socket)
  await startBackground()
  const status = () => send({ type: 'GET_CONNECTION_STATUS' })
  await send({ type: 'CREATE_ROOM', payload: { roomId: 'TEST01' } })
  expect((await status()).roomId).toBe('TEST01')

  await startBackground()
  expect((await status()).roomId).toBe('TEST01')
  expect(requests[1]).toMatchObject({ type: 'join-room', session: token })
  await vi.advanceTimersByTimeAsync(20000)
  expect(session.set).toHaveBeenCalledTimes(2)

  await send({ type: 'LEAVE_ROOM' })
  await vi.advanceTimersByTimeAsync(60000)
  expect(memory.activeRoom).toBeUndefined()
  await startBackground()
  expect((await status()).roomId).toBeNull()
  expect(requests.map(frame => frame.type)).toEqual(['create-room', 'join-room', 'ping'])
})

it('stops reconnecting when another chat has reused the code', async () => {
  vi.useFakeTimers()
  vi.stubGlobal('WebSocket', Socket)
  memory.activeRoom = { roomId: 'TEST01', session: crypto.randomUUID(), isInitiator: false }
  await startBackground()
  await vi.advanceTimersByTimeAsync(60000)
  expect(requests).toHaveLength(1)
  expect(memory.activeRoom).toBeUndefined()
  expect((await send({ type: 'GET_CONNECTION_STATUS' })).roomId).toBeNull()
})
