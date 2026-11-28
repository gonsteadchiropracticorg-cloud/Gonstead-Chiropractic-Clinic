// Media Storage Service - Integrates with Firebase Storage & Firestore metadata
import { collection, deleteDoc, doc, getDocs } from "firebase/firestore"
import { db } from "./firebase"
import {
  uploadToFirebaseStorage,
  deleteFromFirebaseStorage,
  saveMediaMetadataFirestore,
  getMediaMetadataFirestore,
  getUserMediaMetadataFirestore,
  deleteMediaMetadataFirestore,
} from "./firebase-storage"

export interface MediaFile {
  id: string
  name: string
  type: "voice" | "video" | "image" | "file"
  mimeType: string
  size: number
  url: string
  path?: string
  duration?: number
  thumbnail?: string
  userId: string
  createdAt: string
  expiresAt?: string
}

export interface UploadProgress {
  loaded: number
  total: number
  percentage: number
}

class MediaStorageService {
  private static instance: MediaStorageService
  private readonly BUCKET_NAME = "chat-media"
  private readonly MAX_FILE_SIZE = 100 * 1024 * 1024 // 100MB
  private readonly ALLOWED_MIME_TYPES = {
    image: ["image/jpeg", "image/png", "image/gif", "image/webp"],
    video: ["video/mp4", "video/webm", "video/quicktime", "video/x-msvideo"],
    audio: ["audio/webm", "audio/ogg", "audio/wav", "audio/mpeg"],
    document: [
      "application/pdf",
      "text/plain",
      "application/msword",
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    ],
  }

  public static getInstance(): MediaStorageService {
    if (!MediaStorageService.instance) {
      MediaStorageService.instance = new MediaStorageService()
    }
    return MediaStorageService.instance
  }

  validateFile(file: File): { valid: boolean; error?: string } {
    if (file.size > this.MAX_FILE_SIZE) {
      return {
        valid: false,
        error: `File size exceeds ${this.formatFileSize(this.MAX_FILE_SIZE)} limit`,
      }
    }
    const isAllowed = Object.values(this.ALLOWED_MIME_TYPES).some((types) => types.includes(file.type))
    if (!isAllowed) {
      return { valid: false, error: "File type not supported" }
    }
    return { valid: true }
  }

  getMediaType(mimeType: string): "voice" | "video" | "image" | "file" {
    if (this.ALLOWED_MIME_TYPES.image.includes(mimeType)) return "image"
    if (this.ALLOWED_MIME_TYPES.video.includes(mimeType)) return "video"
    if (this.ALLOWED_MIME_TYPES.audio.includes(mimeType)) return "voice"
    return "file"
  }

  generateFileName(file: File, userId: string): string {
    const timestamp = Date.now()
    const randomString = Math.random().toString(36).substring(2, 8)
    const extension = file.name.split(".").pop() || "bin"
    return `${this.BUCKET_NAME}/${userId}/${timestamp}-${randomString}.${extension}`
  }

  async uploadFile(
    file: File,
    userId: string,
    onProgress?: (progress: UploadProgress) => void,
  ): Promise<MediaFile> {
    const validation = this.validateFile(file)
    if (!validation.valid) {
      throw new Error(validation.error)
    }

    const storagePath = this.generateFileName(file, userId)
    const mediaType = this.getMediaType(file.type)
    const mediaId = `media_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`

    onProgress?.({ loaded: 0, total: file.size, percentage: 10 })

    const { url } = await uploadToFirebaseStorage(file, storagePath, file.type)
    onProgress?.({ loaded: file.size, total: file.size, percentage: 100 })

    let thumbnail: string | undefined
    if (mediaType === "video") {
      thumbnail = await this.generateVideoThumbnail(url).catch(() => undefined)
    }

    let duration: number | undefined
    if (mediaType === "voice" || mediaType === "video") {
      duration = await this.getMediaDuration(url, mediaType).catch(() => undefined)
    }

    const mediaFile: MediaFile = {
      id: mediaId,
      name: file.name,
      type: mediaType,
      mimeType: file.type,
      size: file.size,
      url,
      path: storagePath,
      duration,
      thumbnail,
      userId,
      createdAt: new Date().toISOString(),
      expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
    }

    await saveMediaMetadataFirestore({ ...mediaFile, path: storagePath }).catch(() => {})
    return mediaFile
  }

  async uploadVoiceRecording(
    audioBlob: Blob,
    userId: string,
    duration: number,
    onProgress?: (progress: UploadProgress) => void,
  ): Promise<MediaFile> {
    const voiceFile = new File([audioBlob], "voice.webm", { type: "audio/webm" })
    const storagePath = this.generateFileName(voiceFile, userId)
    const mediaId = `voice_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`

    onProgress?.({ loaded: 0, total: audioBlob.size, percentage: 15 })
    const { url } = await uploadToFirebaseStorage(audioBlob, storagePath, "audio/webm")
    onProgress?.({ loaded: audioBlob.size, total: audioBlob.size, percentage: 100 })

    const mediaFile: MediaFile = {
      id: mediaId,
      name: `Voice message ${new Date().toLocaleTimeString()}`,
      type: "voice",
      mimeType: "audio/webm",
      size: audioBlob.size,
      url,
      path: storagePath,
      duration,
      userId,
      createdAt: new Date().toISOString(),
      expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
    }

    await saveMediaMetadataFirestore({ ...mediaFile, path: storagePath }).catch(() => {})
    return mediaFile
  }

  async downloadFile(mediaFile: MediaFile): Promise<void> {
    const response = await fetch(mediaFile.url)
    if (!response.ok) throw new Error("Download failed")
    const blob = await response.blob()
    const downloadUrl = URL.createObjectURL(blob)
    const link = document.createElement("a")
    link.href = downloadUrl
    link.download = mediaFile.name
    document.body.appendChild(link)
    link.click()
    document.body.removeChild(link)
    URL.revokeObjectURL(downloadUrl)
  }

  async deleteFile(mediaFile: MediaFile): Promise<void> {
    if (mediaFile.path) {
      await deleteFromFirebaseStorage(mediaFile.path).catch(() => {})
    }
    await deleteMediaMetadataFirestore(mediaFile.id).catch(() => {})
  }

  async getMediaFile(id: string): Promise<MediaFile | null> {
    return getMediaMetadataFirestore(id).catch(() => null)
  }

  async getUserMediaFiles(userId: string): Promise<MediaFile[]> {
    return getUserMediaMetadataFirestore(userId).catch(() => [])
  }

  async cleanupExpiredFiles(): Promise<void> {
    if (!db) return
    try {
      const nowIso = new Date().toISOString()
      const snap = await getDocs(collection(db, "media_files"))
      const expiredDocs = snap.docs.filter((d) => {
        const exp = d.data()?.expiresAt as string | undefined
        return Boolean(exp && exp < nowIso)
      })
      await Promise.all(
        expiredDocs.map(async (d) => {
          const data = d.data() as MediaFile
          if (data.path) await deleteFromFirebaseStorage(data.path).catch(() => {})
          await deleteDoc(doc(db, "media_files", d.id))
        }),
      )
    } catch (error) {
      console.error("[MediaStorage] Cleanup failed:", error)
    }
  }

  private async generateVideoThumbnail(videoUrl: string): Promise<string> {
    return new Promise((resolve, reject) => {
      const video = document.createElement("video")
      video.src = videoUrl
      video.crossOrigin = "anonymous"
      video.onloadeddata = () => {
        video.currentTime = 1
      }
      video.onseeked = () => {
        const canvas = document.createElement("canvas")
        canvas.width = video.videoWidth
        canvas.height = video.videoHeight
        const ctx = canvas.getContext("2d")
        if (ctx) {
          ctx.drawImage(video, 0, 0, canvas.width, canvas.height)
          resolve(canvas.toDataURL("image/jpeg", 0.8))
        } else {
          reject(new Error("Failed to generate thumbnail"))
        }
      }
      video.onerror = () => reject(new Error("Failed to load video for thumbnail"))
    })
  }

  private async getMediaDuration(mediaUrl: string, mediaType: "voice" | "video"): Promise<number> {
    return new Promise((resolve, reject) => {
      const media = mediaType === "video" ? document.createElement("video") : document.createElement("audio")
      media.src = mediaUrl
      media.preload = "metadata"
      media.onloadedmetadata = () => resolve(media.duration)
      media.onerror = () => reject(new Error("Failed to load media metadata"))
    })
  }

  private formatFileSize(bytes: number): string {
    if (bytes === 0) return "0 Bytes"
    const k = 1024
    const sizes = ["Bytes", "KB", "MB", "GB"]
    const i = Math.floor(Math.log(bytes) / Math.log(k))
    return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + " " + sizes[i]
  }

  async initializeStorage(): Promise<void> {
    // Firebase Storage and Firestore collections initialize on demand.
  }
}

export const mediaStorage = MediaStorageService.getInstance()
