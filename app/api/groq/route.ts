import { NextRequest, NextResponse } from "next/server"
import { DEFAULT_GROQ_MODEL, GROQ_API_BASE, getGroqApiKey } from "@/lib/ai-config"

const RATE_WINDOW_MS = 60_000
const RATE_MAX = 30
const rateMap = new Map<string, { count: number; resetAt: number }>()

function checkRateLimit(ip: string): boolean {
  const now = Date.now()
  const existing = rateMap.get(ip)
  if (!existing || now > existing.resetAt) {
    rateMap.set(ip, { count: 1, resetAt: now + RATE_WINDOW_MS })
    return true
  }
  if (existing.count >= RATE_MAX) {
    return false
  }
  existing.count += 1
  return true
}

type ChatMessage = {
  role: "system" | "user" | "assistant"
  content: string
}

export async function POST(req: NextRequest) {
  try {
    const ip =
      req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
      req.headers.get("x-real-ip") ||
      "unknown"

    if (!checkRateLimit(ip)) {
      return NextResponse.json(
        { error: "Too many AI requests. Please wait a moment and try again." },
        { status: 429 }
      )
    }

    const apiKey = getGroqApiKey()
    if (!apiKey) {
      return NextResponse.json(
        { error: "Groq API key is not configured on the server." },
        { status: 503 }
      )
    }

    const body = await req.json().catch(() => null)
    if (!body || !Array.isArray(body.messages) || body.messages.length === 0) {
      return NextResponse.json(
        { error: "Invalid request: messages array is required." },
        { status: 400 }
      )
    }

    const allowedRoles = new Set(["system", "user", "assistant"])
    const sanitizedMessages: ChatMessage[] = body.messages
      .slice(0, 20)
      .filter(
        (m: any) =>
          m &&
          typeof m.role === "string" &&
          allowedRoles.has(m.role) &&
          typeof m.content === "string" &&
          m.content.trim().length > 0
      )
      .map((m: any) => ({
        role: m.role as "system" | "user" | "assistant",
        content: m.content.slice(0, 12000),
      }))

    if (sanitizedMessages.length === 0) {
      return NextResponse.json(
        { error: "No valid chat messages provided." },
        { status: 400 }
      )
    }

    const temperature =
      typeof body.temperature === "number" &&
      body.temperature >= 0 &&
      body.temperature <= 1.5
        ? body.temperature
        : 0.4

    // Reasoning models (e.g. openai/gpt-oss-20b) consume tokens for internal reasoning,
    // so ensure enough budget to always produce the final message content.
    const requestedTokens =
      typeof body.max_tokens === "number" && body.max_tokens > 0
        ? Math.min(body.max_tokens, 4096)
        : 1200
    const maxTokens = Math.max(requestedTokens, 1200)

    const groqPayload: Record<string, unknown> = {
      model: DEFAULT_GROQ_MODEL,
      messages: sanitizedMessages,
      temperature,
      max_tokens: maxTokens,
    }

    if (
      body.response_format &&
      typeof body.response_format === "object" &&
      body.response_format.type === "json_object"
    ) {
      groqPayload.response_format = { type: "json_object" }
    }

    const groqRes = await fetch(GROQ_API_BASE, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify(groqPayload),
      signal: AbortSignal.timeout(20000),
    })

    const data = await groqRes.json().catch(() => ({}))
    if (!groqRes.ok) {
      console.warn("[/api/groq] Upstream error:", groqRes.status, data?.error?.message || "")
      return NextResponse.json(
        {
          error: data?.error?.message || "Groq AI request failed",
        },
        { status: groqRes.status }
      )
    }

    return NextResponse.json(data, {
      headers: {
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "no-store",
      },
    })
  } catch (err: any) {
    console.error("[/api/groq] Proxy error:", err?.message || err)
    return NextResponse.json(
      { error: "AI service temporarily unavailable." },
      { status: 500 }
    )
  }
}
