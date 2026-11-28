import { NextRequest, NextResponse } from "next/server"
import { createUserWithEmailAndPassword, signOut } from "firebase/auth"
import {
  getStaffAccountsFirestore,
  createStaffAccountFirestore,
  updateStaffAccountFirestore,
  deleteStaffAccountFirestore,
  addAuditLogFirestore,
} from "@/lib/firebase-db"
import { getSecondaryAuth } from "@/lib/firebase"
import { hashStaffPassword } from "@/lib/staff-crypto"
import { verifyAuth, unauthorizedResponse } from "@/lib/auth-helper"

async function provisionFirebaseStaffUser(email: string, password: string) {
  const cleanEmail = email.trim().toLowerCase()
  if (!cleanEmail || !password) return
  const workerAuth = getSecondaryAuth()
  if (!workerAuth) return
  try {
    await createUserWithEmailAndPassword(workerAuth, cleanEmail, password)
    await signOut(workerAuth).catch(() => {})
  } catch (err: any) {
    if (err?.code !== "auth/email-already-in-use") {
      console.warn("[Staff API] Firebase Auth user provisioning note:", err?.code || err?.message)
    }
  }
}

// GET - Fetch all staff accounts from Firestore (redacting password hashes)
export async function GET() {
  try {
    const raw = await getStaffAccountsFirestore()
    const data = raw.map(({ password: _redacted, ...safe }) => safe)
    return NextResponse.json({ data })
  } catch (error: any) {
    console.error("GET /api/staff error:", error)
    return NextResponse.json({ error: error.message || "Failed to fetch staff accounts" }, { status: 500 })
  }
}

// POST - Create new staff account in Firestore (protected by Firebase ID token)
export async function POST(req: NextRequest) {
  const authResult = await verifyAuth(req)
  if (!authResult.authenticated) {
    return unauthorizedResponse(authResult.error)
  }

  try {
    const body = await req.json()
    const { password, ...accountData } = body

    if (!accountData.username || typeof password !== "string" || !password.trim()) {
      return NextResponse.json({ error: "Username and password are required" }, { status: 400 })
    }

    const existingStaff = await getStaffAccountsFirestore()
    const duplicate = existingStaff.find(
      (s) =>
        s.username.toLowerCase() === accountData.username.toLowerCase() ||
        (accountData.email && s.email && s.email.toLowerCase() === accountData.email.toLowerCase()),
    )

    if (duplicate) {
      return NextResponse.json(
        { error: "Staff username or email already exists. Please choose another." },
        { status: 409 },
      )
    }

    const cleanPassword = password.trim()
    const staffId = accountData.id || `staff_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`
    const hashedPassword = hashStaffPassword(cleanPassword)

    if (accountData.email) {
      await provisionFirebaseStaffUser(accountData.email, cleanPassword)
    }

    const newStaff = await createStaffAccountFirestore({
      id: staffId,
      username: accountData.username,
      display_name: accountData.display_name || accountData.username,
      email: accountData.email || "",
      phone: accountData.phone || "",
      role: accountData.role || "staff",
      active: accountData.active !== undefined ? accountData.active : true,
      password: hashedPassword,
    })

    if (!newStaff) {
      return NextResponse.json({ error: "Failed to create staff account in Firestore" }, { status: 500 })
    }

    await addAuditLogFirestore({
      action: "create_staff",
      entity_type: "staff",
      entity_id: staffId,
      actor_email: authResult.user?.email,
      source: "admin_dashboard",
      meta: { username: accountData.username, role: accountData.role },
    })

    const { password: _redacted, ...safe } = newStaff
    return NextResponse.json({ success: true, data: safe })
  } catch (error: any) {
    console.error("POST /api/staff error:", error)
    return NextResponse.json({ error: error.message || "Failed to create staff account" }, { status: 500 })
  }
}

// PATCH - Update staff account in Firestore (protected by Firebase ID token)
export async function PATCH(req: NextRequest) {
  const authResult = await verifyAuth(req)
  if (!authResult.authenticated) {
    return unauthorizedResponse(authResult.error)
  }

  try {
    const body = await req.json()
    const { id, password, ...updates } = body

    if (!id) {
      return NextResponse.json({ error: "Staff ID is required" }, { status: 400 })
    }

    const payload: any = { ...updates }
    if (typeof password === "string" && password.trim().length > 0) {
      const cleanPassword = password.trim()
      payload.password = hashStaffPassword(cleanPassword)
      if (updates.email) {
        await provisionFirebaseStaffUser(updates.email, cleanPassword)
      }
    }

    const ok = await updateStaffAccountFirestore(id, payload)
    if (!ok) {
      return NextResponse.json({ error: "Failed to update staff account" }, { status: 500 })
    }

    await addAuditLogFirestore({
      action: "update_staff",
      entity_type: "staff",
      entity_id: id,
      actor_email: authResult.user?.email,
      source: "admin_dashboard",
      meta: { updates: Object.keys(payload) },
    })

    const { password: _redacted, ...safe } = payload
    return NextResponse.json({ success: true, data: { id, ...safe } })
  } catch (error: any) {
    console.error("PATCH /api/staff error:", error)
    return NextResponse.json({ error: error.message || "Failed to update staff account" }, { status: 500 })
  }
}

// DELETE - Remove staff account from Firestore (protected by Firebase ID token)
export async function DELETE(req: NextRequest) {
  const authResult = await verifyAuth(req)
  if (!authResult.authenticated) {
    return unauthorizedResponse(authResult.error)
  }

  try {
    const { searchParams } = new URL(req.url)
    const id = searchParams.get("id")

    if (!id) {
      return NextResponse.json({ error: "Staff ID is required" }, { status: 400 })
    }

    const ok = await deleteStaffAccountFirestore(id)
    if (!ok) {
      return NextResponse.json({ error: "Failed to delete staff account" }, { status: 500 })
    }

    await addAuditLogFirestore({
      action: "delete_staff",
      entity_type: "staff",
      entity_id: id,
      actor_email: authResult.user?.email,
      source: "admin_dashboard",
    })

    return NextResponse.json({ success: true })
  } catch (error: any) {
    console.error("DELETE /api/staff error:", error)
    return NextResponse.json({ error: error.message || "Failed to delete staff account" }, { status: 500 })
  }
}
