import { useEffect, useRef, useState } from "react";
import browser from "webextension-polyfill";
import { Icon, PaperPlane } from "./Icons";

interface Message {
  id: string;
  text: string;
  timestamp: number;
  from: "self" | "peer";
  delivered?: boolean;
  read?: boolean;
}

interface Session {
  roomId: string;
  createdAt: number;
  type: "creator" | "joiner";
  peerDisplayName?: string;
}

type Action = "join" | "create" | "rejoin";
const logo = browser.runtime.getURL("icons/icon-128.png");

function RoomForm({
  action,
  busy,
  enter,
}: {
  action: "join" | "create";
  busy: Action | null;
  enter: (action: Action, code: string) => void;
}) {
  const [code, setCode] = useState("");
  const join = action === "join";
  const title = join ? "Join a room" : "Create a room";
  return (
    <form
      className={action}
      aria-label={title}
      onSubmit={(event) => {
        event.preventDefault();
        enter(action, code.trim());
      }}
    >
      <h2>
        <label htmlFor={action}>{title}</label>
      </h2>
      {join && (
        <>
          <p>Enter the code you received.</p>
          <PaperPlane />
        </>
      )}
      <div className="code-field">
        <Icon name="hash" />
        <input
          id={action}
          aria-label={join ? "Room code to join" : "New room code"}
          placeholder={join ? "Enter room code" : "Choose a room code"}
          autoComplete="off"
          spellCheck={false}
          required
          maxLength={6}
          value={code}
          onChange={(event) => setCode(event.target.value.toUpperCase())}
          aria-invalid={code.length > 6}
          disabled={!!busy}
        />
        <span aria-hidden="true">{code.length}/6</span>
      </div>
      <button
        className={join ? "primary" : "secondary"}
        disabled={!!busy || !code.trim() || code.length > 6}
      >
        {join ? (
          <>
            {busy === action ? "Joining…" : "Join room"} <Icon name="arrow" />
          </>
        ) : (
          <>
            <Icon name="plus" /> {busy === action ? "Creating…" : "Create room"}
          </>
        )}
      </button>
    </form>
  );
}

export default function App({ onClose }: { onClose?: () => void }) {
  const [roomId, setRoomId] = useState("");
  const [connected, setConnected] = useState(false);
  const [showRooms, setShowRooms] = useState(false);
  const [sessions, setSessions] = useState<Session[]>([]);
  const [messages, setMessages] = useState<Message[]>([]);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState<Action | null>(null);
  const [error, setError] = useState("");
  const [copied, setCopied] = useState("");
  const log = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let port: browser.Runtime.Port;
    let reconnectTimer: number | undefined;
    let activeRoom = "";
    async function loadMessages() {
      const requestedRoom = activeRoom;
      try {
        const response = await browser.runtime.sendMessage({
          type: "GET_MESSAGES",
        });
        if (requestedRoom === activeRoom && response.messages)
          setMessages(response.messages);
      } catch {
        setError("Couldn’t load messages.");
      }
    }
    function connect() {
      port = browser.runtime.connect({ name: "popup" });
      port.onMessage.addListener(({ type, payload }) => {
        switch (type) {
          case "ROOM_CHANGED":
            if (activeRoom !== payload.roomId) setDraft("");
            activeRoom = payload.roomId || "";
            setRoomId(activeRoom);
            setConnected(payload.connected);
            setMessages([]);
            setError("");
            setShowRooms(false);
            if (payload.roomId) loadMessages();
            break;
          case "CONNECTION_STATE_CHANGED":
            setConnected(payload.state === "connected");
            break;
          case "MESSAGE_RECEIVED":
          case "MESSAGE_SENT":
          case "RTC_MESSAGE_RECEIVED":
          case "RELAY_MESSAGE_RECEIVED":
          case "PENDING_MESSAGE":
            loadMessages();
            break;
        }
      });
      port.onDisconnect.addListener(() => {
        setConnected(false);
        if (browser.runtime.id)
          reconnectTimer = window.setTimeout(connect, 500);
      });
    }
    connect();
    return () => {
      window.clearTimeout(reconnectTimer);
      port.disconnect();
    };
  }, []);

  useEffect(() => {
    if (log.current) log.current.scrollTop = log.current.scrollHeight;
  }, [messages]);

  async function enter(action: Action, code: string) {
    if (busy || !code || code.length > 6) return;
    setBusy(action);
    setError("");
    try {
      const payload = { roomId: code };
      const type = action === "join" ? "JOIN_ROOM" : "CREATE_ROOM";
      let result = await browser.runtime.sendMessage({ type, payload });
      // A saved room may still be open on the other person's device.
      if (action === "rejoin" && !result.roomId) {
        result = await browser.runtime.sendMessage({
          type: "JOIN_ROOM",
          payload,
        });
      }
      if (!result.success && !result.roomId)
        setError(result.error || "Couldn’t open this room.");
    } catch {
      setError("Couldn’t reach Crocro. Try again.");
    } finally {
      setBusy(null);
    }
  }

  async function toggleRooms() {
    setError("");
    if (!showRooms) {
      try {
        const result = await browser.runtime.sendMessage({
          type: "GET_SESSIONS",
        });
        setSessions(result.sessions);
      } catch {
        setError("Couldn’t load saved rooms.");
        return;
      }
    }
    setShowRooms(!showRooms);
  }

  async function deleteSession(id: string) {
    if (!confirm(`Delete room ${id} and its messages from this browser?`))
      return;
    try {
      const result = await browser.runtime.sendMessage({
        type: "DELETE_SESSION",
        payload: { roomId: id },
      });
      if (!result.success) throw new Error();
      setSessions((list) => list.filter((session) => session.roomId !== id));
      setError("");
    } catch {
      setError("Couldn’t delete this room.");
    }
  }

  async function sendMessage() {
    if (!draft.trim() || !connected) return;
    try {
      const result = await browser.runtime.sendMessage({
        type: "SEND_MESSAGE",
        payload: { text: draft },
      });
      if (result.success) {
        setDraft((value) => (value === draft ? "" : value));
        setError("");
      } else {
        setError(result.error || "Couldn’t send message.");
      }
    } catch {
      setError("Couldn’t send message.");
    }
  }

  async function leaveRoom() {
    try {
      const result = await browser.runtime.sendMessage({ type: "LEAVE_ROOM" });
      if (!result.success) throw new Error();
    } catch {
      setError("Couldn’t leave the room.");
    }
  }

  async function copy(text: string, id: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(id);
      setTimeout(() => setCopied(""), 1500);
    } catch {
      setError("Couldn’t copy to the clipboard.");
    }
  }

  const close = onClose && (
    <button className="icon-button" aria-label="Close Crocro" onClick={onClose}>
      <Icon name="close" />
    </button>
  );
  const alert = error && (
    <p className="error" role="alert">
      {error}
    </p>
  );

  if (roomId) {
    return (
      <div className="app chat">
        <header>
          <img src={logo} alt="Crocro" />
          <div className="room-title">
            <button onClick={() => copy(roomId, "room")} title="Copy room code">
              {roomId} <Icon name={copied === "room" ? "check" : "copy"} />
            </button>
            <p className={connected ? "online" : "waiting"} role="status">
              {connected ? "Connected" : "Waiting to connect"}
            </p>
          </div>
          {onClose && (
            <button
              className="share"
              onClick={() =>
                copy(
                  location.origin +
                    location.pathname +
                    "#crocro-join:" +
                    encodeURIComponent(roomId),
                  "link",
                )
              }
            >
              {copied === "link" ? "Copied" : "Copy link"}
            </button>
          )}
          <button className="nav" onClick={leaveRoom}>
            <Icon name="leave" /> Leave
          </button>
          {close}
        </header>
        <div
          className="messages"
          ref={log}
          role="log"
          aria-label="Chat messages"
        >
          {!messages.length && (
            <div className="empty">
              <PaperPlane />
              <h2>{connected ? "Say hello!" : "Your room is ready"}</h2>
              <p>
                {connected
                  ? "Send your first message below."
                  : "Share this code to start chatting."}
              </p>
              {!connected && (
                <button
                  className="secondary"
                  onClick={() => copy(roomId, "room")}
                >
                  {roomId} <Icon name={copied === "room" ? "check" : "copy"} />
                </button>
              )}
            </div>
          )}
          {messages.map((message) => (
            <div key={message.id} className={`message ${message.from}`}>
              <div className="bubble">
                {message.text}
                <button
                  className="copy"
                  aria-label="Copy message"
                  title="Copy message"
                  onClick={() => copy(message.text, message.id)}
                >
                  <Icon name={copied === message.id ? "check" : "copy"} />
                </button>
              </div>
              <div className="meta">
                {new Date(message.timestamp).toLocaleTimeString([], {
                  hour: "2-digit",
                  minute: "2-digit",
                })}
                {message.from === "self" && (
                  <span>
                    {message.read ? "✓✓" : message.delivered ? "✓" : "◷"}
                  </span>
                )}
              </div>
            </div>
          ))}
        </div>
        {alert}
        <form
          className="composer"
          onSubmit={(event) => {
            event.preventDefault();
            sendMessage();
          }}
        >
          <textarea
            aria-label="Message"
            title="Shift+Enter for a new line, Enter to send"
            rows={Math.min(5, draft.split("\n").length)}
            placeholder="Type a message…"
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              if (
                event.key !== "Enter" ||
                event.shiftKey ||
                event.nativeEvent.isComposing
              )
                return;
              event.preventDefault();
              if (!event.repeat) event.currentTarget.form?.requestSubmit();
            }}
            disabled={!connected}
          />
          <button
            className="primary"
            aria-label="Send message"
            disabled={!draft.trim() || !connected}
          >
            <Icon name="send" />
          </button>
        </form>
      </div>
    );
  }

  return (
    <div className="app">
      <header>
        <img src={logo} alt="" />
        <h1>Crocro</h1>
        <button className="nav" onClick={toggleRooms} disabled={!!busy}>
          <Icon name={showRooms ? "home" : "history"} />{" "}
          {showRooms ? "Home" : "My rooms"}
        </button>
        {close}
      </header>
      {showRooms ? (
        <main className="rooms">
          <h2>My rooms</h2>
          {!sessions.length && (
            <div className="empty">
              <PaperPlane />
              <h3>No saved rooms yet</h3>
              <p>Rooms you join or create will appear here.</p>
            </div>
          )}
          {sessions.map((session) => (
            <div key={session.roomId} className="session">
              <div>
                <h3>{session.roomId}</h3>
                <p>
                  {session.type === "creator" ? "Created" : "Joined"}{" "}
                  {new Date(session.createdAt).toLocaleDateString()}
                </p>
                {session.peerDisplayName && (
                  <p>With {session.peerDisplayName}</p>
                )}
              </div>
              <button
                className="secondary"
                onClick={() => enter("rejoin", session.roomId)}
                disabled={!!busy}
              >
                Rejoin
              </button>
              <button
                className="icon-button"
                aria-label={`Delete room ${session.roomId}`}
                title="Delete room"
                onClick={() => deleteSession(session.roomId)}
                disabled={!!busy}
              >
                <Icon name="trash" />
              </button>
            </div>
          ))}
        </main>
      ) : (
        <main className="setup" onInput={() => setError("")}>
          <RoomForm action="join" busy={busy} enter={enter} />
          <div className="divider">or</div>
          <RoomForm action="create" busy={busy} enter={enter} />
        </main>
      )}
      {alert || (
        <footer>
          <Icon name="lock" /> Private chat for CC &amp; Roro
        </footer>
      )}
    </div>
  );
}
