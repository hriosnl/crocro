# Crocro - Cross-Browser Chat Extension

A private, real-time messaging extension for Chrome and Firefox that enables secure communication between two people using WebRTC when available and a WebSocket relay on Cloudflare Workers.

## Features

- **Cross-browser compatibility**: Works on both Chrome and Firefox
- **Real-time messaging**: WebSocket relay while direct WebRTC is unavailable
- **Idle connections** stay open during Durable Object hibernation
- **Instant connection**: No complex WebRTC negotiation delays
- **Local storage**: IndexedDB for message history and session persistence
- **Responsive UI**: Clean, modern interface built with React
- **Room-based**: Choose a room code of up to 6 characters
- **Smart fallbacks**: Automatic protocol switching (WSS/WS) for different browsers

## Architecture

```
/crocro
  /src
    /background     # Service worker for signaling and messaging
    /content        # Content script for UI injection
    /popup          # React popup interface
    /options        # Settings page
    /lib            # Core libraries (signaling, WebRTC, storage)
    /assets         # Icons and static resources
  /worker           # Cloudflare WebSocket signaling and relay, one Durable Object per room
  /server           # Optional local Node.js relay
  /tests            # Playwright E2E tests
```

## Quick Start (Local Development)

Use Node.js 24+ and npm. From the project root, start the local Cloudflare emulator.

```sh
npm ci
npx wrangler@4 dev --config worker/wrangler.jsonc --local --port 8787
```

In a second terminal, build for your browser. Each command replaces `dist/`.

```sh
VITE_SIGNALING_URL=ws://127.0.0.1:8787 npm run build:chrome
VITE_SIGNALING_URL=ws://127.0.0.1:8787 npm run build:firefox
```

**Load in Chrome:**
1. Open `chrome://extensions/`
2. Enable "Developer mode" 
3. Click "Load unpacked" → Select `dist/` directory

**Load in Firefox:**
1. Open `about:debugging#/runtime/this-firefox`
2. Click "Load Temporary Add-on" → Select any file in `dist/`

### Test locally
1. Open the extension, enter a new code, and click "Create room".
2. In a second browser, enter the same code and click "Join room".
3. Start chatting instantly!

---

## Deploy on Cloudflare Workers Free

Use a Workers Free account with a workers.dev subdomain. The Worker uses a SQLite-backed Durable Object per room. It stores membership on WebSocket attachments and keeps no server-side message history. The [free plan has daily limits](https://developers.cloudflare.com/durable-objects/platform/pricing/). Exceeding a limit can interrupt chat until the quota resets.

```sh
npx wrangler@4 login
npx wrangler@4 deploy --config worker/wrangler.jsonc
```

Set `VITE_SIGNALING_URL` in `.env.production.local` to the deployed URL with a `wss://` prefix. For example, use `VITE_SIGNALING_URL=wss://crocro-chat.example.workers.dev`. This local file stays out of Git. Rebuild both extensions with `npm run package`. Both people need builds using the same relay.

Run the client tests with `npm test -- --run src`. Test the full room flow with `node tests/worker.mjs` against the local emulator, or pass your deployed WebSocket URL as the first argument. Set `IDLE_MS=180000` to test a three-minute pause.

## 📦 Distributing to Friends

### Method 1: Send Built Files
1. Run `npm run build:chrome` or `npm run build:firefox` for the recipient’s browser.
2. Zip the `dist/` folder
3. Send to friends with loading instructions above

### Method 2: GitHub Releases
1. Tag your version: `git tag v1.0.0`
2. Push to GitHub: `git push origin v1.0.0`
3. Create a Release on GitHub with the built files
4. Friends can download from Releases page

### Method 3: Browser Stores (Future)
- Package extensions: `npm run package`  
- Submit `artifacts/crocro-chrome.zip` to Chrome Web Store
- Submit `artifacts/crocro-firefox.zip` to Firefox Add-ons

---

## 🔧 Configuration

Environment variables (`.env`):
```bash
VITE_SIGNALING_URL=wss://your-server.com
VITE_STUNS=["stun:stun.l.google.com:19302"]
VITE_TURNS=[]
VITE_TURN_USERNAME=""  
VITE_TURN_PASSWORD=""
```

## Development Commands

- `npm run build` - Production build
- `npm run typecheck` - TypeScript checking
- `npm run test:e2e` - E2E tests
- `npm run lint` - ESLint

### Connection behavior

The Worker routes each WebSocket to a room using the requested subprotocol. It handles heartbeat replies during hibernation. Crocro keeps the active room and its session identifier in browser session storage so it can rejoin the same chat if the extension background restarts. Automatic recovery stops if the code belongs to a different chat. Clicking **Leave** clears the active session. After a full browser restart, select a saved room from **My rooms**. Messages sent while a peer is offline are not queued on the server.

The Worker exposes `/health` for availability checks. The original Node.js relay can still run locally with `cd server && npm ci && npm run dev` and `VITE_SIGNALING_URL=ws://localhost:8080`.

## Security & Privacy

Anyone with the room code can join an available spot. Share codes privately. The relay can read relayed messages even over WSS. Chat history stays in the browser’s IndexedDB.

## Troubleshooting

**"Connecting..." stuck**: Refresh extension, check server is running
**Connection failed**: Verify server URL in `.env` and rebuild extension  
**Certificate errors**: Accept self-signed certificates in development
**Cross-browser issues**: Use relay mode (current setup) for reliability

## Technical Details

- **Relay Mode**: WebSocket connections to your server (current implementation)
- **WebRTC**: Direct peer-to-peer when available
- **Storage**: IndexedDB for local message history
- **Manifest V3**: Compatible service worker architecture

## License

MIT License - see LICENSE file for details.
