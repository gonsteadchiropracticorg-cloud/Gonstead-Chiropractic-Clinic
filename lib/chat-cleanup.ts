import { deleteStaffChatMessageFirestore, getAllStaffChatMessagesFirestore } from "./firebase-chat-db"

// Auto-delete expired chat messages (older than 24 hours) in Firestore
export async function deleteExpiredMessages() {
  try {
    const nowIso = new Date().toISOString()
    const messages = await getAllStaffChatMessagesFirestore()
    const expired = messages.filter((m) => m.expires_at && m.expires_at < nowIso)
    await Promise.all(expired.map((m) => deleteStaffChatMessageFirestore(m.id)))
    return { success: true, deletedCount: expired.length }
  } catch (error) {
    console.error("[Firestore Chat Cleanup] Error deleting expired messages:", error)
    return { success: false, error }
  }
}

export function scheduleAutoDelete() {
  deleteExpiredMessages()
  const interval = setInterval(deleteExpiredMessages, 60 * 60 * 1000)
  if (typeof window !== "undefined") {
    window.addEventListener("beforeunload", () => clearInterval(interval))
  }
  return interval
}

export async function manualCleanup() {
  return deleteExpiredMessages()
}
