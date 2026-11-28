import { NextRequest, NextResponse } from "next/server"
import { randomUUID } from "crypto"
import { collection, doc, getDocs, query, setDoc, updateDoc, where } from "firebase/firestore"
import { db } from "@/lib/firebase"

const COLLECTION_NAME = "device_sessions"

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization",
}

export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url)
    const staff_id = searchParams.get("staff_id")

    if (!staff_id) {
      return NextResponse.json({ error: "staff_id is required" }, { status: 400, headers: corsHeaders })
    }

    if (!db) {
      return NextResponse.json([], { headers: corsHeaders })
    }

    const q = query(
      collection(db, COLLECTION_NAME),
      where("staff_id", "==", staff_id),
      where("is_active", "==", true),
    )
    const snapshot = await getDocs(q)
    const sessions = snapshot.docs
      .map((d) => ({ id: d.id, ...d.data() }) as Record<string, any>)
      .sort((a, b) => new Date(b.last_activity || 0).getTime() - new Date(a.last_activity || 0).getTime())

    return NextResponse.json(sessions, { headers: corsHeaders })
  } catch (error) {
    console.error("[Firestore] Device sessions fetch error:", error)
    return NextResponse.json({ error: "Failed to fetch device sessions" }, { status: 500, headers: corsHeaders })
  }
}

export async function POST(request: NextRequest) {
  try {
    const { staff_id, session_id, device_fingerprint, device_info, location_data } = await request.json()
    const resolvedSessionId = session_id || randomUUID()
    const now = new Date().toISOString()
    const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString()

    const payload = {
      id: resolvedSessionId,
      staff_id,
      session_id: resolvedSessionId,
      device_fingerprint,
      device_info,
      location_data,
      is_active: true,
      last_activity: now,
      created_at: now,
      expires_at: expiresAt,
    }

    if (db) {
      if (device_fingerprint) {
        const existingQ = query(
          collection(db, COLLECTION_NAME),
          where("device_fingerprint", "==", device_fingerprint),
          where("is_active", "==", true),
        )
        const existingSnap = await getDocs(existingQ)
        await Promise.all(
          existingSnap.docs.map((d) => updateDoc(d.ref, { is_active: false }).catch(() => {})),
        )
      }

      await setDoc(doc(db, COLLECTION_NAME, resolvedSessionId), payload, { merge: true })
    }

    return NextResponse.json(payload, { status: 201, headers: corsHeaders })
  } catch (error) {
    console.error("[Firestore] Device session creation error:", error)
    return NextResponse.json({ error: "Failed to create device session" }, { status: 500, headers: corsHeaders })
  }
}

export async function DELETE(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url)
    const session_id = searchParams.get("session_id")

    if (!session_id) {
      return NextResponse.json({ error: "session_id is required" }, { status: 400, headers: corsHeaders })
    }

    if (db) {
      const q = query(collection(db, COLLECTION_NAME), where("session_id", "==", session_id))
      const snapshot = await getDocs(q)
      await Promise.all(snapshot.docs.map((d) => updateDoc(d.ref, { is_active: false })))
    }

    return NextResponse.json({ session_id, is_active: false }, { headers: corsHeaders })
  } catch (error) {
    console.error("[Firestore] Session deactivation error:", error)
    return NextResponse.json({ error: "Failed to deactivate session" }, { status: 500, headers: corsHeaders })
  }
}

export async function OPTIONS() {
  return new NextResponse(null, { status: 200, headers: corsHeaders })
}
