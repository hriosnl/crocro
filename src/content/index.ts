import { createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import browser from 'webextension-polyfill'
import App from '../popup/App'
import styles from '../popup/App.css?inline'

let host: HTMLDivElement | null = null
let root: Root | null = null

function hideUI() {
  root?.unmount()
  root = null
  host?.remove()
  host = null
}

function showUI() {
  if (host) return
  host = document.createElement('div')
  host.id = 'crocro-chat-host'
  Object.assign(host.style, {
    all: 'initial',
    position: 'fixed',
    top: '20px',
    right: '20px',
    width: '350px',
    height: '500px',
    zIndex: '2147483647',
    borderRadius: '20px',
    boxShadow: '0 12px 50px #41102c30, 0 0 0 1px #41102c12',
    backgroundColor: 'white',
    overflow: 'hidden',
    resize: 'both',
    minWidth: '300px',
    minHeight: '400px',
    maxWidth: 'min(500px, 100vw - 40px)',
    maxHeight: 'min(700px, 100vh - 40px)'
  })
  const shadow = host.attachShadow({ mode: 'closed' })
  const style = document.createElement('style')
  style.textContent = styles
  const container = document.createElement('div')
  container.style.height = '100%'
  shadow.append(style, container)
  document.body.appendChild(host)
  root = createRoot(container)
  root.render(createElement(App, { onClose: hideUI }))
}

function toggleUI() {
  if (host) hideUI()
  else showUI()
}

document.addEventListener('keydown', (event) => {
  if (event.isTrusted && (event.ctrlKey || event.metaKey) && event.shiftKey && event.key === 'C') {
    event.preventDefault()
    toggleUI()
  }
})

browser.runtime.onMessage.addListener(({ type, payload }) => {
  switch (type) {
    case 'TOGGLE_UI':
      toggleUI()
      break
    case 'SHOW_UI':
      showUI()
      break
    case 'HIDE_UI':
      hideUI()
      break
    case 'MESSAGE_RECEIVED':
      if (document.hidden && 'Notification' in window && Notification.permission === 'granted') {
        new Notification('New message', {
          body: payload.text,
          icon: browser.runtime.getURL('icons/icon-48.png')
        })
      }
      break
  }
})

const prefix = '#crocro-join:'
if (location.hash.startsWith(prefix)) {
  try {
    const roomId = decodeURIComponent(location.hash.slice(prefix.length)).trim()
    if (roomId && roomId.length <= 6) {
      showUI()
      browser.runtime.sendMessage({ type: 'JOIN_ROOM', payload: { roomId } })
    }
  } catch {
    console.warn('Invalid Crocro room link')
  }
}
