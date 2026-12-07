// Server-side AI credentials provider (never hardcode secret keys in source code)
export const DEFAULT_GROQ_MODEL =
  (typeof process !== "undefined" && process.env?.GROQ_MODEL?.trim()) ||
  "openai/gpt-oss-20b"

export const GROQ_API_BASE = "https://api.groq.com/openai/v1/chat/completions"

function isValidGroqKey(value: string | undefined): value is string {
  if (!value) return false
  const trimmed = value.trim()
  return /^gsk_[A-Za-z0-9_-]{30,}$/.test(trimmed)
}

function readGroqKeyFromEnvLocal(): string {
  if (typeof window !== "undefined") return ""
  try {
    // Dynamic require keeps fs strictly server-only
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const fs = require("fs") as typeof import("fs")
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const path = require("path") as typeof import("path")
    const envPath = path.join(process.cwd(), ".env.local")
    if (!fs.existsSync(envPath)) return ""
    const content = fs.readFileSync(envPath, "utf8")
    for (const line of content.split(/\r?\n/)) {
      const trimmed = line.trim()
      if (!trimmed || trimmed.startsWith("#")) continue
      const match = trimmed.match(/^(?:GROQ_API_KEY|GONSTEADCHIROPRACTIC_API_KEY)\s*=\s*(.+)$/)
      if (match) {
        const candidate = match[1].trim().replace(/^["']|["']$/g, "")
        if (isValidGroqKey(candidate)) {
          return candidate
        }
      }
    }
  } catch {
    // Ignore file read errors in restricted runtimes
  }
  return ""
}

export function getGroqApiKey(): string {
  if (typeof process !== "undefined" && process.env) {
    if (isValidGroqKey(process.env.GROQ_API_KEY)) {
      return process.env.GROQ_API_KEY.trim()
    }
    if (isValidGroqKey(process.env.GONSTEADCHIROPRACTIC_API_KEY)) {
      return process.env.GONSTEADCHIROPRACTIC_API_KEY.trim()
    }
  }
  return readGroqKeyFromEnvLocal()
}
