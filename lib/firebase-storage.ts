import { ref, uploadBytes, getDownloadURL, deleteObject } from "firebase/storage"
import { collection, doc, setDoc, getDoc, getDocs, deleteDoc, query, where, orderBy } from "firebase/firestore"
import { storage, db } from "./firebase"

export interface FirebaseStoredMedia {
  id: string
  name: string
  type: "voice" | "video" | "image" | "file"
  mimeType: string
  size: number
  url: string
  path: string
  duration?: number
  thumbnail?: string
  userId: string
  createdAt: string
  expiresAt?: string
}

const MEDIA_COLLECTION = "media_files"

function readFileAsDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onloadend = () => resolve(String(reader.result || ""))
    reader.onerror = () => reject(new Error("Failed to read file as data URL"))
    reader.readAsDataURL(blob)
  })
}

/**
 * Upload a File/Blob to Firebase Storage and return its download URL and path.
 * Falls back to inline data URL when under 512KB if Firebase Storage is unreachable in browser.
 */
export async function uploadToFirebaseStorage(
  file: Blob | File,
  path: string,
  contentType?: string,
): Promise<{ url: string; path: string }> {
  if (storage) {
    try {
      const storageRef = ref(storage, path)
      const metadata = contentType ? { contentType } : undefined
      await Promise.race([
        uploadBytes(storageRef, file, metadata),
        new Promise((_, reject) => setTimeout(() => reject(new Error("Storage upload timeout")), 8000)),
      ])
      const url = await getDownloadURL(storageRef)
      return { url, path }
    } catch (err) {
      console.warn("[Firebase Storage] Upload fallback check:", err)
      if (typeof FileReader !== "undefined" && file.size <= 512 * 1024) {
        const dataUrl = await readFileAsDataUrl(file)
        return { url: dataUrl, path }
      }
      throw err
    }
  }

  if (typeof FileReader !== "undefined" && file.size <= 512 * 1024) {
    const dataUrl = await readFileAsDataUrl(file)
    return { url: dataUrl, path }
  }
  throw new Error("Firebase Storage is not initialized")
}

export async function deleteFromFirebaseStorage(path: string): Promise<void> {
  if (!storage || !path) return
  const storageRef = ref(storage, path)
  await deleteObject(storageRef)
}

export async function saveMediaMetadataFirestore(mediaFile: FirebaseStoredMedia): Promise<void> {
  if (!db) return
  await setDoc(doc(db, MEDIA_COLLECTION, mediaFile.id), mediaFile, { merge: true })
}

export async function getMediaMetadataFirestore(id: string): Promise<FirebaseStoredMedia | null> {
  if (!db) return null
  const snap = await getDoc(doc(db, MEDIA_COLLECTION, id))
  return snap.exists() ? (snap.data() as FirebaseStoredMedia) : null
}

export async function getUserMediaMetadataFirestore(userId: string): Promise<FirebaseStoredMedia[]> {
  if (!db) return []
  const q = query(collection(db, MEDIA_COLLECTION), where("userId", "==", userId), orderBy("createdAt", "desc"))
  const snap = await getDocs(q)
  return snap.docs.map((d) => d.data() as FirebaseStoredMedia)
}

export async function deleteMediaMetadataFirestore(id: string): Promise<void> {
  if (!db) return
  await deleteDoc(doc(db, MEDIA_COLLECTION, id))
}
