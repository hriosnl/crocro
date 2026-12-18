import browser from 'webextension-polyfill'
import { SignalingClient } from '../lib/signaling'
import { StorageManager } from '../lib/storage'
import { RTCManager } from '../lib/rtc'

const signalingUrl = import.meta.env.VITE_SIGNALING_URL || 'ws://localhost:8080'

interface ExtensionMessage {
  type: string
  payload?: any
}

class BackgroundService {
  private signalingClient: SignalingClient | null = null
  private rtcManager: RTCManager | null = null
  private storage: StorageManager
  private currentRoomId: string | null = null
  private openingRoom = false
  private popupPorts = new Set<browser.Runtime.Port>()
  private isRoomInitiator: boolean = false
  private pendingMessages: any[] = []
  private isRelayConnected: boolean = false
  private readonly ready: Promise<void>

  constructor() {
    this.storage = new StorageManager()
    this.ready = this.restoreRoom().catch(() => console.error('Could not restore active room'))
    this.initializeExtension()
  }

  private async restoreRoom() {
    if (!browser.storage.session) return
    const { activeRoom } = await browser.storage.session.get('activeRoom')
    if (!activeRoom) return
    const { roomId, session, isInitiator } = activeRoom
    if (typeof roomId !== 'string' || !roomId.trim() || roomId.length > 6 ||
        typeof session !== 'string' || session.length !== 36 || typeof isInitiator !== 'boolean') {
      await browser.storage.session.remove('activeRoom')
      return
    }
    this.currentRoomId = roomId
    this.isRoomInitiator = isInitiator
    this.signalingClient = new SignalingClient(signalingUrl)
    this.initializeSignaling()
    this.signalingClient.resumeRoom(roomId, session)
    await this.initializeRTC()
  }

  private async saveActiveRoom() {
    const session = this.signalingClient?.sessionId
    if (!this.currentRoomId || !session) return
    await browser.storage.session?.set({
      activeRoom: { roomId: this.currentRoomId, session, isInitiator: this.isRoomInitiator }
    }).catch(() => console.error('Could not save active room'))
  }

  private async initializeExtension() {
    browser.runtime.onMessage.addListener(this.handleMessage.bind(this))
    browser.runtime.onConnect.addListener(this.handleConnection.bind(this))
    
    console.log('Crocro background service initialized')
  }

  private handleConnection(port: browser.Runtime.Port) {
    console.log('Port connected:', port.name)
    
    if (port.name === 'popup') {
      this.popupPorts.add(port)
      port.onDisconnect.addListener(() => {
        this.popupPorts.delete(port)
      })
      
      this.ready.then(() => {
        if (!this.popupPorts.has(port)) return
        port.postMessage({ type: 'ROOM_CHANGED', payload: this.getConnectionStatus() })
        this.handlePopupConnection(port)
      })
    }
    
    port.onMessage.addListener(async (message: ExtensionMessage) => {
      const response = await this.handleMessage(message, port.sender!, () => {})
      if (response) {
        port.postMessage(response)
      }
    })
  }

  private async handleMessage(
    message: ExtensionMessage, 
    _sender: browser.Runtime.MessageSender,
    _sendResponse: (response?: any) => void
  ): Promise<any> {
    console.log('Background received message:', message.type)

    try {
      await this.ready
      switch (message.type) {
        case 'CREATE_ROOM':
        case 'JOIN_ROOM':
          return await this.enterRoom(message.payload?.roomId, message.type === 'CREATE_ROOM')

        case 'SEND_MESSAGE':
          return await this.sendMessage(message.payload.text)
        
        case 'GET_MESSAGES':
          return await this.getMessages()
        
        case 'GET_SESSIONS':
          return await this.getSessions()
        
        case 'DELETE_SESSION':
          return await this.deleteSessionById(message.payload.roomId)
        
        case 'LEAVE_ROOM':
          return await this.leaveRoom()
        
        case 'SET_TYPING':
          return await this.setTyping(message.payload.isTyping)
        
        case 'GET_CONNECTION_STATUS':
          return this.getConnectionStatus()
        
        case 'GET_RTC_CONNECTION_STATE':
          return this.getRTCConnectionState()
        
        case 'GET_PENDING_MESSAGES':
          return this.getPendingMessages()
        
        case 'SAVE_INCOMING_MESSAGE':
          return await this.saveIncomingMessage(message.payload)
        
        default:
          console.warn('Unknown message type:', message.type)
          return { error: 'Unknown message type' }
      }
    } catch (error) {
      console.error('Error handling message:', error)
      return { error: error instanceof Error ? error.message : 'Unknown error' }
    }
  }

  private async enterRoom(roomId: string, create: boolean) {
    if (this.currentRoomId) return { error: 'Leave the current room first.' }
    if (this.openingRoom) return { error: 'Already opening a room.' }
    this.openingRoom = true
    try {
      this.signalingClient = new SignalingClient(signalingUrl)
      if (create) await this.signalingClient.createRoom(roomId)
      else await this.signalingClient.joinRoom(roomId)

      this.currentRoomId = roomId
      this.isRoomInitiator = create
      this.initializeSignaling()
      await this.saveActiveRoom()
      await this.initializeRTC()
      await this.storage.saveSession({ roomId, createdAt: Date.now(), type: create ? 'creator' : 'joiner' })
      this.notifyRoomChange()
      return create ? { roomId } : { success: true }
    } catch (error) {
      if (this.currentRoomId) await this.leaveRoom()
      return { error: error instanceof Error ? error.message : 'Failed to open room' }
    } finally {
      this.openingRoom = false
    }
  }

  private initializeSignaling() {
    if (!this.signalingClient || !this.currentRoomId) return

    // Firefox counts extension API activity, while Chrome counts the WebSocket ping itself.
    if (typeof browser.runtime.getBrowserInfo === 'function') {
      this.signalingClient.onHeartbeat = () => this.saveActiveRoom()
    }
    this.signalingClient.onSessionEnded = () => {
      this.leaveRoom().catch(() => console.error('Could not clear expired room'))
    }
    this.signalingClient.onDisconnected = () => {
      this.isRelayConnected = false
      this.notifyConnectionStateChange(this.getConnectionStatus().status)
    }
    this.signalingClient.onSignal = signal => this.handleRTCSignal(signal)

    // Set up relay message handling for when WebRTC is not available
    this.signalingClient.onMessage = async (message: any) => {
      console.log('Background received relay message:', message)
      await this.handleIncomingMessage(message)
    }

    console.log('Signaling setup complete, waiting for peer connection...')
  }

  private async initializeRTC() {
    // Check if WebRTC APIs are available in this context
    if (typeof RTCPeerConnection === 'undefined') {
      console.log('WebRTC APIs not available in background service worker, using relay-only mode')
      this.rtcManager = null
      return
    }

    if (this.rtcManager) {
      console.log('Cleaning up existing RTC manager')
      this.rtcManager.close()
      this.rtcManager = null
    }

    try {
      // Get RTC configuration
      const config = this.getRTCConfig()
      this.rtcManager = new RTCManager(config)
      
      // Set up RTC event handlers
      this.rtcManager.onMessage = (message) => {
        this.handleIncomingRTCMessage(message)
      }

      this.rtcManager.onConnectionStateChange = (state) => {
        console.log('Background RTC connection state changed:', state)
        this.notifyConnectionStateChange(this.getConnectionStatus().status)
        
        // If connected, try sending any queued messages
        if (state === 'connected' && this.pendingMessages.length > 0) {
          this.sendQueuedMessages()
        }
      }

      this.rtcManager.onSignal = (signal) => {
        // Send signal to signaling server
        if (this.signalingClient) {
          this.signalingClient.sendSignal(signal)
        }
      }

      // If we're the initiator, start WebRTC immediately
      if (this.isRoomInitiator) {
        console.log('Initializing WebRTC as initiator (creator)')
        await this.rtcManager.initialize(true)
      }

      console.log('Background RTC manager initialized')
    } catch (error) {
      console.error('Failed to initialize WebRTC in background, falling back to relay-only:', error)
      this.rtcManager = null
    }
  }

  private handlePopupConnection(port: browser.Runtime.Port) {
    // When popup reconnects, send pending messages if any
    if (this.pendingMessages.length > 0) {
      console.log('Sending', this.pendingMessages.length, 'pending messages to popup')
      for (const message of this.pendingMessages) {
        port.postMessage({
          type: 'PENDING_MESSAGE',
          payload: message
        })
      }
      this.pendingMessages = []
    }
  }

  private async handleRTCSignal(signal: any): Promise<void> {
    console.log('Background handling RTC signal:', signal.type)
    
    if (signal.type === 'peer-left') {
      this.isRelayConnected = false
      this.notifyConnectionStateChange(this.getConnectionStatus().status)
      return
    }

    if (signal.type === 'peer-joined') {
      this.isRelayConnected = true
      this.notifyConnectionStateChange('connected')
      if (this.rtcManager?.isConnected()) return

      // Still try WebRTC in parallel (it can upgrade the connection if successful)
      if (this.isRoomInitiator && this.rtcManager) {
        setTimeout(() => {
          if (this.rtcManager) {
            console.log('Initializing WebRTC as initiator:', this.isRoomInitiator)
            this.rtcManager.initialize(this.isRoomInitiator)
          }
        }, 100)
      }
    } else if (!this.rtcManager) {
      return
    } else if (signal.type === 'peer-reconnected') {
      console.log('Peer reconnected, signal data:', signal)
      const peerWasInitiator = signal.isInitiator || signal.data?.isInitiator
      
      // If the peer that reconnected was not the initiator (joiner reconnected), 
      // and we are the initiator, we should reinitialize to send a fresh offer
      if (peerWasInitiator === false && this.isRoomInitiator && this.rtcManager) {
        console.log('Joiner reconnected, re-initializing WebRTC as initiator')
        setTimeout(() => {
          if (this.rtcManager) {
            this.rtcManager.initialize(this.isRoomInitiator)
          }
        }, 100)
      }
    } else if (signal.type === 'offer') {
      console.log('Received offer signal, rtcManager exists:', !!this.rtcManager)
      
      // Initialize WebRTC for joiner when offer arrives
      if (!this.rtcManager) {
        console.log('Creating new RTCManager for joiner')
        await this.initializeRTC()
      }
      
      if (this.rtcManager) {
        const currentState = this.rtcManager.getConnectionState()
        console.log('RTCManager state:', currentState)
        
        if (currentState === 'new' || currentState === 'closed' || currentState === 'disconnected') {
          console.log('Re-initializing RTCManager as joiner')
          await this.rtcManager.initialize(false)
        }
        
        // Forward offer to RTC manager
        await this.rtcManager.handleSignal(signal)
      }
    } else if (this.rtcManager) {
      // Forward other WebRTC signals to RTC manager
      console.log('Forwarding signal to RTC manager:', signal.type)
      this.rtcManager.handleSignal(signal)
    }
  }

  private getRTCConfig() {
    const stunServers = JSON.parse(import.meta.env.VITE_STUNS || '[\"stun:stun.l.google.com:19302\"]')
    const turnServers = JSON.parse(import.meta.env.VITE_TURNS || '[]')
    
    return {
      stunServers,
      turnServers,
      turnUsername: import.meta.env.VITE_TURN_USERNAME,
      turnPassword: import.meta.env.VITE_TURN_PASSWORD
    }
  }

  private async handleIncomingRTCMessage(message: any) {
    if (!this.currentRoomId) return
    
    const incomingMessage = {
      ...message,
      from: 'peer' as const,
      roomId: this.currentRoomId
    }
    
    await this.storage.saveMessage(incomingMessage)
    
    // Forward to popup if connected
    if (this.popupPorts.size) {
      for (const port of this.popupPorts) port.postMessage({
        type: 'RTC_MESSAGE_RECEIVED',
        payload: incomingMessage
      })
    } else {
      // Queue for when popup connects
      this.pendingMessages.push(incomingMessage)
    }
    
    this.notifyMessageReceived(incomingMessage)
  }

  private async sendQueuedMessages() {
    if (!this.rtcManager || !this.rtcManager.isConnected()) return
    
    console.log('Sending queued messages via WebRTC')
    // Note: Queued outgoing messages are handled by the storage system
    // This method is for ensuring pending incoming messages are delivered to popup
  }

  private getRTCConnectionState() {
    return {
      connected: this.rtcManager?.isConnected() || false,
      connectionState: this.rtcManager?.getConnectionState() || 'disconnected',
      dataChannelState: this.rtcManager?.getDataChannelState() || null
    }
  }

  private getPendingMessages() {
    return { messages: this.pendingMessages }
  }

  private async getSessions(): Promise<{ sessions: any[] }> {
    try {
      const sessions = await this.storage.getAllSessions()
      return { sessions }
    } catch (error) {
      console.error('Error getting sessions:', error)
      return { sessions: [] }
    }
  }

  private async deleteSessionById(roomId: string): Promise<{ success: boolean }> {
    try {
      await this.storage.deleteSession(roomId)
      return { success: true }
    } catch (error) {
      console.error('Error deleting session:', error)
      return { success: false }
    }
  }

  private async saveIncomingMessage(message: any): Promise<{ success: boolean }> {
    if (!this.currentRoomId) {
      return { success: false }
    }

    try {
      const incomingMessage = {
        ...message,
        from: 'peer' as const,
        roomId: this.currentRoomId
      }
      
      await this.storage.saveMessage(incomingMessage)
      this.notifyMessageReceived(incomingMessage)
      return { success: true }
    } catch (error) {
      console.error('Error saving incoming message:', error)
      return { success: false }
    }
  }

  private async sendMessage(text: string): Promise<{ success: boolean } | { error: string }> {
    if (!this.currentRoomId) {
      return { error: 'Not connected to a room' }
    }

    try {
      const message = {
        id: crypto.randomUUID(),
        roomId: this.currentRoomId,
        text,
        timestamp: Date.now(),
        from: 'self' as const
      }

      const sentDirectly = this.rtcManager?.isConnected() && await this.rtcManager.sendMessage(message)
      if (!sentDirectly && (!this.isRelayConnected || !this.signalingClient?.sendRelayMessage(message))) {
        return { error: 'Waiting for the other person to reconnect. Please try again.' }
      }

      await this.storage.saveMessage(message)
      this.notifyMessageSent()
      return { success: true }
    } catch (error) {
      console.error('Error sending message:', error)
      return { error: error instanceof Error ? error.message : 'Failed to send message' }
    }
  }

  private async handleIncomingMessage(message: any) {
    if (!this.currentRoomId) return
    
    const incomingMessage = {
      ...message,
      from: 'peer' as const,
      roomId: this.currentRoomId
    }
    
    await this.storage.saveMessage(incomingMessage)
    
    // If we receive a relay message and we're not already marked as relay connected, mark as connected
    if (!this.isRelayConnected) {
      console.log('Received relay message, marking relay connection as active')
      this.isRelayConnected = true
      this.notifyConnectionStateChange('connected')
    }
    
    // Forward to popup if connected
    for (const port of this.popupPorts) {
      port.postMessage({ type: 'RELAY_MESSAGE_RECEIVED', payload: incomingMessage })
    }
    
    this.notifyMessageReceived(incomingMessage)
  }

  private async getMessages(): Promise<{ messages: any[] }> {
    if (!this.currentRoomId) {
      return { messages: [] }
    }

    const messages = await this.storage.getMessages(this.currentRoomId)
    return { messages }
  }

  private async leaveRoom(): Promise<{ success: boolean }> {
    // Close WebRTC connection managed by background
    if (this.rtcManager) {
      this.rtcManager.close()
      this.rtcManager = null
    }

    if (this.signalingClient) {
      this.signalingClient.disconnect()
      this.signalingClient = null
    }

    this.currentRoomId = null
    this.isRoomInitiator = false
    this.isRelayConnected = false
    this.pendingMessages = []
    try {
      await browser.storage.session?.remove('activeRoom')
    } finally {
      this.notifyRoomChange()
    }
    return { success: true }
  }

  private async setTyping(isTyping: boolean): Promise<{ success: boolean }> {
    // Send typing indicator via WebRTC managed by background
    if (this.rtcManager && this.rtcManager.isConnected()) {
      await this.rtcManager.sendTypingIndicator(isTyping)
    }
    return { success: true }
  }

  private getConnectionStatus() {
    const signalingConnected = this.signalingClient?.getConnectionState() === 'connected'
    const webrtcConnected = this.rtcManager?.isConnected() || false
    const webrtcState = this.rtcManager?.getConnectionState() || 'disconnected'
    
    // Use relay connection status as fallback regardless of WebRTC availability
    const effectivelyConnected = webrtcConnected || this.isRelayConnected
    const effectiveState = webrtcConnected ? webrtcState : (this.isRelayConnected ? 'connected' : 'connecting')
    
    let status = 'disconnected'
    if (effectivelyConnected) {
      status = 'connected'
    } else if (this.currentRoomId) {
      status = 'connecting'
    }
    
    return {
      connected: effectivelyConnected,
      roomId: this.currentRoomId,
      connectionState: effectiveState,
      signaling: signalingConnected,
      status: status,
      isInitiator: this.isRoomInitiator
    }
  }

  private notifyMessageSent() {
    for (const port of this.popupPorts) port.postMessage({ type: 'MESSAGE_SENT' })
  }

  private notifyMessageReceived(message: any) {
    this.broadcastToUI('MESSAGE_RECEIVED', message)
  }

  private notifyRoomChange() {
    const payload = this.getConnectionStatus()
    for (const port of this.popupPorts) port.postMessage({ type: 'ROOM_CHANGED', payload })
  }

  private notifyConnectionStateChange(state: string) {
    for (const port of this.popupPorts) {
      port.postMessage({ type: 'CONNECTION_STATE_CHANGED', payload: { state } })
    }
  }

  private async broadcastToUI(type: string, payload: any) {
    try {
      const tabs = await browser.tabs.query({ active: true })
      for (const tab of tabs) {
        if (tab.id) {
          browser.tabs.sendMessage(tab.id, { type, payload }).catch(() => {
            // Ignore errors for tabs without content script
          })
        }
      }
    } catch (error) {
      console.warn('Failed to broadcast to UI:', error)
    }
  }
}

new BackgroundService()
