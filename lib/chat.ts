import {
  createStaffChatMessageFirestore,
  getAllStaffChatMessagesFirestore,
  markMessagesReadFirestore,
  subscribeStaffChatMessagesFirestore,
  type FirestoreStaffChatMessage,
} from "./firebase-chat-db"

export interface ChatMessage {
  id: string
  sender_id: string
  sender_name: string
  sender_role: "admin" | "staff"
  receiver_id: string
  receiver_role: "admin" | "staff"
  message: string
  created_at: string
  read: boolean
}

export interface ChatRoom {
  id: string
  participant1_id: string
  participant1_role: "admin" | "staff"
  participant2_id: string
  participant2_role: "admin" | "staff"
  last_message?: string
  last_message_time?: string
  unread_count?: number
}

function toChatMessage(m: FirestoreStaffChatMessage): ChatMessage {
  return {
    id: m.id,
    sender_id: m.sender_id,
    sender_name: m.sender_name,
    sender_role: m.sender_role,
    receiver_id: m.receiver_id || "",
    receiver_role: m.receiver_role || "staff",
    message: m.message,
    created_at: m.created_at,
    read: m.read,
  }
}

export const sendMessage = async (
  senderId: string,
  senderName: string,
  senderRole: "admin" | "staff",
  receiverId: string,
  receiverRole: "admin" | "staff",
  message: string,
) => {
  try {
    const created = await createStaffChatMessageFirestore({
      sender_id: senderId,
      sender_name: senderName,
      sender_role: senderRole,
      receiver_id: receiverId,
      receiver_role: receiverRole,
      message: message.trim(),
      read: false,
      delivered: true,
      created_at: new Date().toISOString(),
    })
    return { data: toChatMessage(created), error: null }
  } catch (error) {
    console.error("[Firestore Chat] Send message error:", error)
    return { data: null, error }
  }
}

export const getMessages = async (userId1: string, userId2: string) => {
  try {
    const all = await getAllStaffChatMessagesFirestore()
    const filtered = all
      .filter(
        (m) =>
          (m.sender_id === userId1 && m.receiver_id === userId2) ||
          (m.sender_id === userId2 && m.receiver_id === userId1),
      )
      .map(toChatMessage)
    return { data: filtered, error: null }
  } catch (error) {
    console.error("[Firestore Chat] Get messages error:", error)
    return { data: [], error }
  }
}

export const markMessagesAsRead = async (senderId: string, receiverId: string) => {
  try {
    const all = await getAllStaffChatMessagesFirestore()
    const unreadIds = all
      .filter((m) => m.sender_id === senderId && m.receiver_id === receiverId && !m.read)
      .map((m) => m.id)
    await markMessagesReadFirestore(unreadIds)
    return { error: null }
  } catch (error) {
    console.error("[Firestore Chat] Mark messages read error:", error)
    return { error }
  }
}

export const getUnreadCount = async (userId: string, userRole: "admin" | "staff") => {
  try {
    const all = await getAllStaffChatMessagesFirestore()
    const count = all.filter(
      (m) => m.receiver_id === userId && m.receiver_role === userRole && !m.read,
    ).length
    return { data: count, error: null }
  } catch (error) {
    console.error("[Firestore Chat] Get unread count error:", error)
    return { data: 0, error }
  }
}

export const subscribeToMessages = (userId: string, callback: (message: ChatMessage) => void) => {
  const seen = new Set<string>()
  let initialLoaded = false
  const unsubscribe = subscribeStaffChatMessagesFirestore((msgs) => {
    if (!initialLoaded) {
      msgs.forEach((m) => seen.add(m.id))
      initialLoaded = true
      return
    }
    msgs.forEach((m) => {
      if (!seen.has(m.id) && m.receiver_id === userId) {
        seen.add(m.id)
        callback(toChatMessage(m))
      }
    })
  })
  return { unsubscribe }
}

export const getChatRooms = async (userId: string, userRole: "admin" | "staff") => {
  try {
    const all = await getAllStaffChatMessagesFirestore()
    const sorted = [...all].sort(
      (a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime(),
    )
    const rooms = new Map<string, ChatRoom>()

    sorted.forEach((message) => {
      if (message.sender_id !== userId && message.receiver_id !== userId) return
      const otherUserId = message.sender_id === userId ? message.receiver_id || "" : message.sender_id
      const otherUserRole =
        message.sender_id === userId ? message.receiver_role || "staff" : message.sender_role
      if (!otherUserId) return

      if (!rooms.has(otherUserId)) {
        rooms.set(otherUserId, {
          id: otherUserId,
          participant1_id: userId,
          participant1_role: userRole,
          participant2_id: otherUserId,
          participant2_role: otherUserRole,
          last_message: message.message,
          last_message_time: message.created_at,
          unread_count: message.receiver_id === userId && !message.read ? 1 : 0,
        })
      } else {
        const room = rooms.get(otherUserId)!
        if (message.receiver_id === userId && !message.read) {
          room.unread_count = (room.unread_count || 0) + 1
        }
      }
    })

    return { data: Array.from(rooms.values()), error: null }
  } catch (error) {
    console.error("[Firestore Chat] Get chat rooms error:", error)
    return { data: [], error }
  }
}
