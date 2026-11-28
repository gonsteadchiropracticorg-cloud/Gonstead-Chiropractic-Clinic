import {
  uploadToFirebaseStorage,
  deleteFromFirebaseStorage,
} from "./firebase-storage"

export interface FileUploadResult {
  url: string
  fileName: string
  fileSize: number
  fileType: string
  path: string
}

export class FileStorageService {
  // Upload file to Firebase Storage
  static async uploadFile(
    file: File,
    bucket: string = "chat-files",
    folder: string = "general",
  ): Promise<FileUploadResult> {
    try {
      const fileExt = file.name.split(".").pop() || "bin"
      const fileName = `${Date.now()}-${Math.random().toString(36).substring(2)}.${fileExt}`
      const filePath = `${bucket}/${folder}/${fileName}`

      const { url, path } = await uploadToFirebaseStorage(file, filePath, file.type)
      return {
        url,
        fileName: file.name,
        fileSize: file.size,
        fileType: file.type,
        path,
      }
    } catch (error) {
      console.error("[Firebase Storage] File upload error:", error)
      throw new Error(`Failed to upload file: ${error instanceof Error ? error.message : "Unknown error"}`)
    }
  }

  // Delete file from Firebase Storage
  static async deleteFile(
    filePath: string,
    bucket: string = "chat-files",
  ): Promise<void> {
    try {
      const resolvedPath = filePath.startsWith(`${bucket}/`) ? filePath : `${bucket}/${filePath}`
      await deleteFromFirebaseStorage(resolvedPath)
    } catch (error) {
      console.error("[Firebase Storage] Error deleting file:", error)
      throw new Error("Failed to delete file")
    }
  }

  static getFileTypeCategory(fileType: string): "image" | "video" | "audio" | "document" | "other" {
    if (fileType.startsWith("image/")) return "image"
    if (fileType.startsWith("video/")) return "video"
    if (fileType.startsWith("audio/")) return "audio"
    if (
      fileType.includes("pdf") ||
      fileType.includes("document") ||
      fileType.includes("text") ||
      fileType.includes("sheet") ||
      fileType.includes("presentation")
    ) {
      return "document"
    }
    return "other"
  }

  static formatFileSize(bytes: number): string {
    if (bytes === 0) return "0 Bytes"
    const k = 1024
    const sizes = ["Bytes", "KB", "MB", "GB"]
    const i = Math.floor(Math.log(bytes) / Math.log(k))
    return parseFloat((bytes / Math.pow(k, i)).toFixed(1)) + " " + sizes[i]
  }

  static isValidFileType(fileType: string): boolean {
    const allowedTypes = [
      "image/jpeg",
      "image/png",
      "image/gif",
      "image/webp",
      "image/svg+xml",
      "video/mp4",
      "video/webm",
      "video/ogg",
      "video/quicktime",
      "audio/mp3",
      "audio/wav",
      "audio/ogg",
      "audio/webm",
      "audio/mpeg",
      "application/pdf",
      "text/plain",
      "application/msword",
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      "application/vnd.ms-excel",
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "application/vnd.ms-powerpoint",
      "application/vnd.openxmlformats-officedocument.presentationml.presentation",
      "application/zip",
      "application/x-rar-compressed",
    ]
    return allowedTypes.includes(fileType)
  }

  static getFileIcon(fileType: string): string {
    const category = this.getFileTypeCategory(fileType)
    switch (category) {
      case "image":
        return "🖼️"
      case "video":
        return "🎥"
      case "audio":
        return "🎵"
      case "document":
        return "📄"
      default:
        return "📎"
    }
  }
}

export async function ensureStorageBucket(_bucketName: string = "chat-files"): Promise<void> {
  // Firebase Storage organizes uploads by path prefix and does not require bucket pre-creation.
}
