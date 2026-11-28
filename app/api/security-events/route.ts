import { NextRequest, NextResponse } from "next/server"
import { randomUUID } from "crypto"
import { collection, doc, getDocs, query, setDoc, where } from "firebase/firestore"
import { db } from "@/lib/firebase"
import type { SecurityEvent } from "@/lib/device-security"

const COLLECTION_NAME = "security_events"

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization",
}

export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url)
    const staff_id = searchParams.get("staff_id")
    const limitNum = Number(searchParams.get("limit") || "50")
    const offsetNum = Number(searchParams.get("offset") || "0")

    if (!staff_id) {
      return NextResponse.json({ error: "staff_id is required" }, { status: 400, headers: corsHeaders })
    }

    if (!db) {
      return NextResponse.json([], { headers: corsHeaders })
    }

    const q = query(collection(db, COLLECTION_NAME), where("staff_id", "==", staff_id))
    const snapshot = await getDocs(q)
    const events = snapshot.docs
      .map((d) => ({ id: d.id, ...d.data() }) as Record<string, any>)
      .sort((a, b) => new Date(b.timestamp || 0).getTime() - new Date(a.timestamp || 0).getTime())
      .slice(offsetNum, offsetNum + limitNum)

    return NextResponse.json(events, { headers: corsHeaders })
  } catch (error) {
    console.error("[Firestore] Security events GET error:", error)
    return NextResponse.json({ error: "Internal server error" }, { status: 500, headers: corsHeaders })
  }
}

export async function POST(request: NextRequest) {
  try {
    const securityEvent: SecurityEvent = await request.json()
    const eventId = securityEvent.id || randomUUID()
    const payload = {
      ...securityEvent,
      id: eventId,
      created_at: new Date().toISOString(),
    }

    if (db) {
      await setDoc(doc(db, COLLECTION_NAME, eventId), payload, { merge: true })
    }

    if (securityEvent.risk_score > 50) {
      console.log("[SECURITY ALERT]", {
        staff_id: securityEvent.staff_id,
        risk_score: securityEvent.risk_score,
        alerts: securityEvent.alerts,
        timestamp: securityEvent.timestamp,
      })
    }

    return NextResponse.json(payload, { status: 201, headers: corsHeaders })
  } catch (error) {
    console.error("[Firestore] Security events POST error:", error)
    return NextResponse.json({ error: "Internal server error" }, { status: 500, headers: corsHeaders })
  }
}

export async function OPTIONS() {
  return new NextResponse(null, { status: 200, headers: corsHeaders })
}
