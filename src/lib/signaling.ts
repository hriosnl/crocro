interface SignalMessage {
  type: 'offer' | 'answer' | 'ice-candidate' | 'peer-joined' | 'peer-left' | 'peer-reconnected'
  roomId?: string
  data?: unknown
}

export class SignalingClient {
  private ws: WebSocket | null = null
  private urls: string[]
  private roomId = ''
  private session?: string
  private joined = false
  private reconnectTimer?: ReturnType<typeof setTimeout>
  private retryDelay = 1000

  onSignal: ((signal: SignalMessage) => void) | null = null
  onMessage: ((message: unknown) => void) | null = null
  onDisconnected: (() => void) | null = null
  onSessionEnded: (() => void) | null = null
  onHeartbeat: (() => void) | null = null

  constructor(url: string) {
    this.urls = ['ws://localhost:8080', 'wss://localhost:8443'].includes(url)
      ? ['wss://localhost:8443', 'ws://localhost:8080']
      : [url]
  }

  async createRoom(roomId: string): Promise<string> {
    await this.connect(roomId, 'create-room')
    return roomId
  }

  async joinRoom(roomId: string): Promise<void> {
    await this.connect(roomId, 'join-room')
  }

  get sessionId() {
    return this.session
  }

  resumeRoom(roomId: string, session: string) {
    this.session = session
    this.joinRoom(roomId).catch(() => this.scheduleReconnect())
  }

  private connect(roomId: string, action: 'create-room' | 'join-room', index = 0): Promise<void> {
    if (typeof roomId !== 'string' || !roomId.trim() || roomId.length > 6) {
      throw new Error('Enter a room code of up to 6 characters.')
    }
    this.roomId = roomId
    // Route the upgrade without exposing room codes in access log URLs.
    const protocol = 'crocro.' + encodeURIComponent(roomId).replace(/\(/g, '%28').replace(/\)/g, '%29')
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(this.urls[index], protocol)
      this.ws = ws
      let opened = false
      let awaitingPong = false
      let heartbeat: ReturnType<typeof setInterval>
      const timeout = setTimeout(() => ws.close(4000, 'Connection timeout'), 15000)

      ws.onopen = () => {
        if (ws !== this.ws) return
        opened = true
        ws.send(JSON.stringify({ type: action, roomId, session: this.session }))
      }
      ws.onmessage = event => {
        if (ws !== this.ws) return
        let message
        try {
          message = JSON.parse(event.data)
        } catch {
          ws.close(4000, 'Invalid response')
          return
        }
        if (!this.joined && this.session && (
          (message?.type === 'error' && message.data?.message === 'Room has changed') ||
          (['room-joined', 'room-created'].includes(message?.type) && message.session !== this.session)
        )) {
          this.disconnect()
          this.onSessionEnded?.()
          reject(new Error('Room has changed'))
          return
        }
        if (message?.type === 'pong') {
          awaitingPong = false
        } else if (message?.type === 'error') {
          if (!this.joined) {
            reject(new Error(message.data?.message || 'Could not enter room'))
            ws.close()
          } else {
            this.onSignal?.({ type: 'peer-left' })
          }
        } else if (!this.joined) {
          if (message?.roomId !== roomId || !['room-created', 'room-joined'].includes(message.type)) return
          clearTimeout(timeout)
          this.joined = true
          this.session = message.session
          this.retryDelay = 1000
          // Chrome can suspend a background worker after 30 seconds of inactivity.
          heartbeat = setInterval(() => {
            if (awaitingPong) return ws.close(4000, 'Heartbeat timeout')
            if (ws.readyState === WebSocket.OPEN) {
              ws.send('{"type":"ping"}')
              awaitingPong = true
              this.onHeartbeat?.()
            }
          }, 20000)
          resolve()
        } else if (message?.type === 'relay-message') {
          this.onMessage?.(message.data)
        } else if (message && ['offer', 'answer', 'ice-candidate', 'peer-joined', 'peer-left', 'peer-reconnected'].includes(message.type)) {
          this.onSignal?.(message)
        }
      }
      ws.onclose = () => {
        clearTimeout(timeout)
        clearInterval(heartbeat)
        if (ws !== this.ws) return reject(new Error('Disconnected'))
        this.ws = null
        if (!opened && this.urls[index + 1]) {
          resolve(this.connect(roomId, action, index + 1))
        } else if (this.joined) {
          this.joined = false
          this.onDisconnected?.()
          this.scheduleReconnect()
        } else {
          reject(new Error('Could not connect to chat server'))
        }
      }
    })
  }

  private scheduleReconnect() {
    if (!this.roomId) return
    this.reconnectTimer = setTimeout(() => {
      this.joinRoom(this.roomId).catch(() => this.scheduleReconnect())
    }, this.retryDelay)
    this.retryDelay = Math.min(this.retryDelay * 2, 10000)
  }

  disconnect(): void {
    clearTimeout(this.reconnectTimer)
    const ws = this.ws
    this.ws = null
    this.roomId = ''
    this.session = undefined
    this.joined = false
    ws?.close(1000, 'Normal closure')
  }

  sendSignal(signal: unknown): void {
    this.send('signal', signal)
  }

  sendRelayMessage(message: unknown): boolean {
    return this.send('relay-message', message)
  }

  private send(type: string, data: unknown): boolean {
    if (!this.joined || this.ws?.readyState !== WebSocket.OPEN) return false
    this.ws.send(JSON.stringify({ type, roomId: this.roomId, data }))
    return true
  }

  getConnectionState() {
    if (this.joined && this.ws?.readyState === WebSocket.OPEN) return 'connected'
    return this.roomId ? 'connecting' : 'disconnected'
  }
}
