// Chat Synchronization Service - Syncs local chat cache with Firebase Firestore
import {
  createStaffChatMessageFirestore,
  deleteStaffChatMessageFirestore,
  getAllStaffChatMessagesFirestore,
  markChatMessageDeletedForUserFirestore,
  updateStaffChatMessageFirestore,
  upsertUserStatusFirestore,
} from "./firebase-chat-db"
import { chatLocalStorage, LocalChatMessage } from "./chat-local-storage"

export interface SyncResult {
  success: number
  failed: number
  conflicts: number
  errors: string[]
}

export interface SyncOptions {
  autoCleanup?: boolean
  conflictResolution?: "local" | "remote" | "merge"
}

class ChatSyncService {
  private static instance: ChatSyncService
  private isSyncing = false
  private syncInterval: NodeJS.Timeout | null = null

  public static getInstance(): ChatSyncService {
    if (!ChatSyncService.instance) {
      ChatSyncService.instance = new ChatSyncService()
    }
    return ChatSyncService.instance
  }

  constructor() {
    if (typeof window !== "undefined") {
      this.startAutoSync()
    }
  }

  startAutoSync(): void {
    if (this.syncInterval) clearInterval(this.syncInterval)
    this.syncInterval = setInterval(() => {
      if (typeof navigator !== "undefined" && navigator.onLine) {
        this.performSync()
      }
    }, 30000)
  }

  stopAutoSync(): void {
    if (this.syncInterval) {
      clearInterval(this.syncInterval)
      this.syncInterval = null
    }
  }

  async performSync(options: SyncOptions = {}): Promise<SyncResult> {
    if (this.isSyncing) {
      return { success: 0, failed: 0, conflicts: 0, errors: ["Sync already in progress"] }
    }
    this.isSyncing = true
    const result: SyncResult = { success: 0, failed: 0, conflicts: 0, errors: [] }

    try {
      await this.uploadPendingMessages(result)
      await this.downloadNewMessages(result)
      await this.syncDeletedMessages(result)
      if (options.autoCleanup !== false) {
        await this.autoCleanupExpiredMessages()
      }
      await this.updateOnlineStatus()
    } catch (error) {
      result.errors.push(error instanceof Error ? error.message : "Unknown sync error")
    } finally {
      this.isSyncing = false
    }

    return result
  }

  private async uploadPendingMessages(result: SyncResult): Promise<void> {
    const syncQueue = chatLocalStorage.getSyncQueue()
    for (const message of syncQueue) {
      try {
        const created = await createStaffChatMessageFirestore({
          sender_id: message.sender_id,
          sender_name: message.sender_name,
          sender_role: message.sender_role as "admin" | "staff",
          receiver_id: message.receiver_id,
          receiver_role: message.receiver_role as "admin" | "staff",
          message: message.message || "",
          read: message.read,
          delivered: message.delivered,
          created_at: message.created_at,
          expires_at: message.expires_at,
          chat_type: message.chat_type,
        })
        await this.updateLocalMessage(message.id, { id: created.id, local_only: false })
        result.success++
      } catch (error) {
        result.failed++
        result.errors.push(`Failed to upload message ${message.id}: ${error}`)
      }
    }
  }

  private async downloadNewMessages(result: SyncResult): Promise<void> {
    try {
      const lastSync =
        localStorage.getItem("chat_last_sync") || new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString()
      const messages = await getAllStaffChatMessagesFirestore()
      for (const message of messages.filter((m) => m.created_at >= lastSync)) {
        try {
          await this.saveMessageToLocal(message)
          result.success++
        } catch (error) {
          result.failed++
          result.errors.push(`Failed to save message ${message.id}: ${error}`)
        }
      }
      localStorage.setItem("chat_last_sync", new Date().toISOString())
    } catch (error) {
      result.errors.push(`Failed to download messages: ${error}`)
    }
  }

  private async syncDeletedMessages(result: SyncResult): Promise<void> {
    const deletedMessages = chatLocalStorage.getDeletedMessages()
    for (const messageId of deletedMessages) {
      try {
        await deleteStaffChatMessageFirestore(messageId)
        result.success++
      } catch (error) {
        result.failed++
        result.errors.push(`Failed to delete message ${messageId}: ${error}`)
      }
    }
    if (deletedMessages.size > 0) {
      chatLocalStorage.clearDeletedMessages(Array.from(deletedMessages))
    }
  }

  private async autoCleanupExpiredMessages(): Promise<void> {
    try {
      const cutoff = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString()
      const messages = await getAllStaffChatMessagesFirestore()
      await Promise.all(
        messages.filter((m) => m.created_at < cutoff).map((m) => deleteStaffChatMessageFirestore(m.id)),
      )
    } catch (error) {
      console.error("[ChatSync] Auto-cleanup failed:", error)
    }
  }

  private async updateOnlineStatus(): Promise<void> {
    try {
      const userId = localStorage.getItem("current_user_id")
      const userName = localStorage.getItem("current_user_name")
      const userRole = localStorage.getItem("current_user_role")
      if (userId && userName && userRole) {
        await upsertUserStatusFirestore({
          user_id: userId,
          user_name: userName,
          user_role: userRole,
          is_online: true,
          last_seen: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        })
      }
    } catch (error) {
      console.error("[ChatSync] Failed to update online status:", error)
    }
  }

  private async saveMessageToLocal(message: any): Promise<void> {
    const localMessage: LocalChatMessage = {
      ...message,
      deleted_for: message.deleted_for || [],
      edited: message.edited || false,
      edited_at: message.edited_at,
      original_message: message.original_message,
      local_only: false,
    }
    const conversationId =
      message.chat_type === "group"
        ? "group-chat"
        : message.sender_id === localStorage.getItem("current_user_id")
          ? message.receiver_id
          : message.sender_id
    chatLocalStorage.addMessage(conversationId, localMessage)
  }

  private async updateLocalMessage(messageId: string, updates: Partial<LocalChatMessage>): Promise<void> {
    chatLocalStorage.updateMessage(messageId, updates)
  }

  async editMessage(messageId: string, newMessage: string): Promise<boolean> {
    try {
      const now = new Date().toISOString()
      await updateStaffChatMessageFirestore(messageId, {
        message: newMessage,
        edited: true,
        edited_at: now,
        original_message: null,
      })
      chatLocalStorage.updateMessage(messageId, { message: newMessage, edited: true, edited_at: now })
      return true
    } catch (error) {
      console.error("[ChatSync] Failed to edit message:", error)
      return false
    }
  }

  async deleteMessageForUser(messageId: string, userId: string): Promise<boolean> {
    try {
      await markChatMessageDeletedForUserFirestore(messageId, userId)
      chatLocalStorage.deleteMessageForUser(messageId, userId)
      return true
    } catch (error) {
      console.error("[ChatSync] Failed to delete message for user:", error)
      return false
    }
  }

  async deleteMessageForEveryone(messageId: string): Promise<boolean> {
    try {
      await deleteStaffChatMessageFirestore(messageId)
      chatLocalStorage.deleteMessageForEveryone(messageId)
      return true
    } catch (error) {
      console.error("[ChatSync] Failed to delete message for everyone:", error)
      return false
    }
  }

  async clearConversation(userId: string): Promise<boolean> {
    try {
      const currentUserId = localStorage.getItem("current_user_id") || ""
      const messages = await getAllStaffChatMessagesFirestore()
      const targetIds = messages
        .filter(
          (m) =>
            (m.sender_id === userId && m.receiver_id === currentUserId) ||
            (m.sender_id === currentUserId && m.receiver_id === userId),
        )
        .map((m) => m.id)
      await Promise.all(
        targetIds.map((id) => markChatMessageDeletedForUserFirestore(id, currentUserId).catch(() => {})),
      )
      chatLocalStorage.clearConversation(userId)
      return true
    } catch (error) {
      console.error("[ChatSync] Failed to clear conversation:", error)
      return false
    }
  }

  getSyncStatus(): {
    isOnline: boolean
    isSyncing: boolean
    lastSync: string | null
    pendingMessages: number
  } {
    return {
      isOnline: typeof navigator !== "undefined" ? navigator.onLine : false,
      isSyncing: this.isSyncing,
      lastSync: typeof localStorage !== "undefined" ? localStorage.getItem("chat_last_sync") : null,
      pendingMessages: chatLocalStorage.getSyncQueue().length,
    }
  }

  async forceSync(): Promise<SyncResult> {
    return this.performSync()
  }

  destroy(): void {
    this.stopAutoSync()
  }
}

export const chatSyncService = ChatSyncService.getInstance()
