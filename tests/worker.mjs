// Run with Node 24+ while Wrangler is serving the Worker locally.
import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'
import { SignalingClient } from '../src/lib/signaling.ts'

const url = process.argv[2] || 'ws://127.0.0.1:8787'
const a = new SignalingClient(url)
const b = new SignalingClient(url)
const third = new SignalingClient(url)
const received = []
b.onMessage = message => received.push(message.text)

async function until(check) {
  for (let i = 0; i < 250 && !check(); i++) await delay(20)
  assert.ok(check())
}

try {
  let connections = 0
  a.onSignal = event => {
    if (event.type === 'peer-joined') connections++
  }
  const start = performance.now()
  const room = await a.createRoom(crypto.randomUUID().slice(0, 6).toUpperCase())
  await b.joinRoom(room)
  await until(() => connections === 1)
  console.log('Two peers joined in', Math.round(performance.now() - start), 'ms')
  await assert.rejects(third.joinRoom(room), /full/)
  await assert.rejects(third.createRoom(room), /exists/)
  const send = text => a.sendRelayMessage({ id: crypto.randomUUID(), text, timestamp: Date.now() })
  const paragraphs = 'First line\nSecond line\n\nNext paragraph'
  assert.ok(send(paragraphs))
  await until(() => received.length === 1)
  await delay(Number(process.env.IDLE_MS || 25000))
  const idle = performance.now()
  assert.equal(connections, 1)
  assert.ok(send('after idle'))
  await until(() => received.length === 2)
  console.log('First message after idle arrived within', Math.ceil(performance.now() - idle), 'ms')
  a.ws.close(4001)
  await until(() => connections === 2)
  assert.ok(send('after reconnect'))
  await until(() => received.length === 3)
  a.ws.close(4001)
  b.ws.close(4001)
  await until(() => connections === 3)
  assert.ok(send('after both reconnect'))
  await until(() => received.length === 4)
  assert.deepEqual(received, [paragraphs, 'after idle', 'after reconnect', 'after both reconnect'])
  b.disconnect()
  let rejected = false
  third.onSessionEnded = () => { rejected = true }
  third.resumeRoom(room, crypto.randomUUID())
  await until(() => rejected)
  assert.equal(third.getConnectionState(), 'disconnected')
  console.log('Room limits and reconnects passed')
} finally {
  for (const client of [a, b, third]) client.disconnect()
}
