import { DurableObject } from 'cloudflare:workers'

export default {
  fetch(request, env) {
    if (new URL(request.url).pathname === '/health') return Response.json({ status: 'ok' })
    if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') {
      return new Response('Expected a WebSocket', { status: 426 })
    }
    const protocol = request.headers.get('Sec-WebSocket-Protocol')
    if (!protocol || !/^crocro\.[A-Za-z0-9_.!~*'%-]{1,72}$/.test(protocol)) {
      return new Response('Invalid room', { status: 400 })
    }
    let roomId
    try {
      roomId = decodeURIComponent(protocol.slice(7))
    } catch {
      return new Response('Invalid room', { status: 400 })
    }
    if (!roomId.trim() || roomId.length > 6) return new Response('Invalid room', { status: 400 })
    return env.ROOMS.getByName(roomId).fetch(request)
  }
}

export class Room extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env)
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('{"type":"ping"}', '{"type":"pong"}'))
  }

  fetch(request) {
    const protocol = request.headers.get('Sec-WebSocket-Protocol')
    const [client, server] = Object.values(new WebSocketPair())
    this.ctx.acceptWebSocket(server)
    server.serializeAttachment({ roomId: decodeURIComponent(protocol.slice(7)) })
    return new Response(null, {
      status: 101, webSocket: client, headers: { 'Sec-WebSocket-Protocol': protocol }
    })
  }

  peer(ws) {
    return this.ctx.getWebSockets().find(other =>
      other !== ws && other.readyState === WebSocket.OPEN && other.deserializeAttachment()?.session
    )
  }

  webSocketMessage(ws, raw) {
    if (typeof raw !== 'string' || raw.length > 65536) return ws.close(1009, 'Invalid frame size')
    let message
    try {
      message = JSON.parse(raw)
    } catch {
      return ws.close(1007, 'Invalid JSON')
    }

    const { roomId, session } = ws.deserializeAttachment()
    const error = reason => ws.send(JSON.stringify({ type: 'error', roomId, data: { message: reason } }))
    if (message?.roomId !== roomId) return error('Invalid room')
    const { type, data } = message
    const peer = this.peer(ws)
    if (!session) {
      if (type !== 'create-room' && type !== 'join-room') return error('Join a room first')
      const current = peer?.deserializeAttachment().session
      if (type === 'create-room' && current) return error('Room already exists')
      if (type === 'join-room' && !current && !message.session) return error('Room not found')
      if (message.session && (typeof message.session !== 'string' || message.session.length !== 36 ||
        (current && current !== message.session))) return error('Room has changed')
      if (peer && this.peer(peer)) return error('Room is full')

      // Attachments survive hibernation. Never resume into a different chat reusing this code.
      const id = current || message.session || crypto.randomUUID()
      ws.serializeAttachment({ roomId, session: id })
      ws.send(JSON.stringify({ type: type === 'create-room' ? 'room-created' : 'room-joined', roomId, session: id }))
      if (peer) {
        const joined = JSON.stringify({ type: 'peer-joined', roomId })
        peer.send(joined)
        ws.send(joined)
      }
      return
    }

    if (!peer) return error('Peer disconnected')
    if (type === 'relay-message' && typeof data?.text === 'string' && typeof data.id === 'string' &&
      Number.isFinite(data.timestamp)) {
      peer.send(JSON.stringify({ type, roomId, data: { id: data.id, text: data.text, timestamp: data.timestamp } }))
    } else if (type === 'signal' && ['offer', 'answer', 'ice-candidate'].includes(data?.type)) {
      peer.send(JSON.stringify({ ...data, roomId }))
    } else {
      error('Invalid message')
    }
  }

  webSocketClose(ws) {
    ws.close()
    if (ws.deserializeAttachment()?.session) {
      this.peer(ws)?.send(JSON.stringify({ type: 'peer-left' }))
    }
  }
}
