import {
  collection,
  doc,
  setDoc,
  addDoc,
  getDocs,
  updateDoc,
  deleteDoc,
  query,
  orderBy,
  onSnapshot,
  arrayUnion,
  type Unsubscribe,
} from "firebase/firestore"
import { db } from "./firebase"

export const STAFF_CHAT_COLLECTION = "staff_chat_messages"
export const USER_STATUS_COLLECTION = "user_status"

export interface FirestoreUserStatus {
  user_id: string
  user_name: string
  user_role: string
  is_online: boolean
  last_seen: string
  updated_at?: string
  latitude?: number | null
  longitude?: number | null
  location_accuracy_meters?: number | null
  location_updated_at?: string | null
  share_location?: boolean | null
}

export interface FirestoreStaffChatMessage {
  id: string
  sender_id: string
  sender_name: string
  sender_role: "admin" | "staff"
  receiver_id?: string
  receiver_role?: "admin" | "staff"
  message: string
  message_type?: "text" | "system" | "notification" | "file" | "call"
  chat_type?: "individual" | "group"
  read: boolean
  read_at?: string
  delivered?: boolean
  delivered_at?: string
  created_at: string
  updated_at?: string
  expires_at?: string
  edited?: boolean
  edited_at?: string
  original_message?: string | null
  is_deleted?: boolean
  deleted_by?: string
  deleted_at?: string
  deleted_for?: string[]
  file_url?: string
  file_name?: string
  file_size?: number
  file_type?: string
  media_url?: string
  media_type?: "voice" | "video" | "image" | "file"
  media_name?: string
  media_size?: number
  media_duration?: number
  call_type?: "voice" | "video"
  call_duration?: number
  call_status?: "missed" | "incoming" | "outgoing" | "completed"
}

function stripUndefined<T extends Record<string, any>>(obj: T): Record<string, any> {
  return Object.fromEntries(Object.entries(obj).filter(([, v]) => v !== undefined))
}

export async function upsertUserStatusFirestore(payload: FirestoreUserStatus): Promise<void> {
  if (!db || !payload.user_id) return
  await setDoc(doc(db, USER_STATUS_COLLECTION, payload.user_id), stripUndefined(payload), { merge: true })
}

export async function getAllUserStatusesFirestore(): Promise<FirestoreUserStatus[]> {
  if (!db) return []
  const snap = await getDocs(collection(db, USER_STATUS_COLLECTION))
  return snap.docs.map((d) => ({ user_id: d.id, ...d.data() }) as FirestoreUserStatus)
}

export function subscribeAllUserStatusesFirestore(
  callback: (statuses: FirestoreUserStatus[]) => void,
): Unsubscribe {
  if (!db) return () => {}
  return onSnapshot(
    collection(db, USER_STATUS_COLLECTION),
    (snap) => {
      callback(snap.docs.map((d) => ({ user_id: d.id, ...d.data() }) as FirestoreUserStatus))
    },
    (err) => console.warn("[Firestore Chat] User status subscription error:", err),
  )
}

export async function getAllStaffChatMessagesFirestore(): Promise<FirestoreStaffChatMessage[]> {
  if (!db) return []
  const q = query(collection(db, STAFF_CHAT_COLLECTION), orderBy("created_at", "asc"))
  const snap = await getDocs(q)
  return snap.docs.map((d) => ({ id: d.id, ...d.data() }) as FirestoreStaffChatMessage)
}

export function subscribeStaffChatMessagesFirestore(
  callback: (messages: FirestoreStaffChatMessage[]) => void,
): Unsubscribe {
  if (!db) return () => {}
  const q = query(collection(db, STAFF_CHAT_COLLECTION), orderBy("created_at", "asc"))
  return onSnapshot(
    q,
    (snap) => {
      callback(snap.docs.map((d) => ({ id: d.id, ...d.data() }) as FirestoreStaffChatMessage))
    },
    (err) => console.warn("[Firestore Chat] Messages subscription error:", err),
  )
}

export async function createStaffChatMessageFirestore(
  message: Omit<FirestoreStaffChatMessage, "id"> & { id?: string },
): Promise<FirestoreStaffChatMessage> {
  const now = message.created_at || new Date().toISOString()
  if (!db) {
    return {
      ...message,
      id: message.id || `msg_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
      created_at: now,
    }
  }
  const cleanPayload = stripUndefined({ ...message, created_at: now })
  if (message.id) {
    const refDoc = doc(db, STAFF_CHAT_COLLECTION, message.id)
    await setDoc(refDoc, cleanPayload, { merge: true })
    return { ...cleanPayload, id: message.id } as FirestoreStaffChatMessage
  }
  const added = await addDoc(collection(db, STAFF_CHAT_COLLECTION), cleanPayload)
  return { ...cleanPayload, id: added.id } as FirestoreStaffChatMessage
}

export async function updateStaffChatMessageFirestore(
  id: string,
  updates: Partial<FirestoreStaffChatMessage>,
): Promise<void> {
  if (!db || !id) return
  await updateDoc(doc(db, STAFF_CHAT_COLLECTION, id), stripUndefined(updates))
}

export async function markChatMessageDeletedForUserFirestore(id: string, userId: string): Promise<void> {
  if (!db || !id || !userId) return
  await updateDoc(doc(db, STAFF_CHAT_COLLECTION, id), {
    deleted_for: arrayUnion(userId),
  })
}

export async function deleteStaffChatMessageFirestore(id: string): Promise<void> {
  if (!db || !id) return
  await deleteDoc(doc(db, STAFF_CHAT_COLLECTION, id))
}

export async function markMessagesReadFirestore(messageIds: string[]): Promise<void> {
  if (!db || messageIds.length === 0) return
  const now = new Date().toISOString()
  await Promise.all(
    messageIds.map((id) =>
      updateDoc(doc(db, STAFF_CHAT_COLLECTION, id), { read: true, read_at: now }).catch(() => {}),
    ),
  )
}

export async function clearAllStaffChatMessagesFirestore(): Promise<number> {
  if (!db) return 0
  const snap = await getDocs(collection(db, STAFF_CHAT_COLLECTION))
  await Promise.all(snap.docs.map((d) => deleteDoc(d.ref)))
  return snap.size
}
