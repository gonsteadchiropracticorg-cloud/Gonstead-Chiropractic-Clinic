import { db, storage } from "./firebase"
import { getAllStaffChatMessagesFirestore } from "./firebase-chat-db"

export async function setupChatDatabase(): Promise<boolean> {
  try {
    if (!db) {
      console.warn("[Firebase Chat] Firestore is not initialized")
      return false
    }
    await getAllStaffChatMessagesFirestore()
    console.log("[Firebase Chat] Firestore chat collections and Storage ready:", Boolean(storage))
    return true
  } catch (error) {
    console.error("[Firebase Chat] Verification failed:", error)
    return false
  }
}

export function hasFileData(message: any): boolean {
  return Boolean(message.file_url && message.file_name && message.file_type)
}

export function getFileDisplayInfo(message: any) {
  if (!hasFileData(message)) {
    if (message.message?.includes("📎")) {
      return {
        icon: "📎",
        name: message.message.replace("📎 ", "").split(" (")[0],
        size: "Unknown size",
        type: "unknown",
        url: null,
      }
    }
    if (message.message?.includes("Voice message")) {
      return {
        icon: "🎵",
        name: "Voice message",
        size: "Unknown size",
        type: "audio/webm",
        url: null,
      }
    }
    return null
  }

  return {
    icon: message.file_type?.startsWith("image/")
      ? "🖼️"
      : message.file_type?.startsWith("video/")
        ? "🎥"
        : message.file_type?.startsWith("audio/")
          ? "🎵"
          : message.file_type?.includes("pdf")
            ? "📄"
            : message.file_type?.includes("document")
              ? "📝"
              : message.file_type?.includes("sheet")
                ? "📊"
                : message.file_type?.includes("presentation")
                  ? "📈"
                  : "📎",
    name: message.file_name,
    size: message.file_size,
    type: message.file_type,
    url: message.file_url,
  }
}
