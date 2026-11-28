import { NextRequest, NextResponse } from "next/server"
import { createUserWithEmailAndPassword, signInWithEmailAndPassword, signOut } from "firebase/auth"
import {
  getStaffAccountsFirestore,
  updateStaffAccountFirestore,
  addAuditLogFirestore,
} from "@/lib/firebase-db"
import { getSecondaryAuth } from "@/lib/firebase"
import { hashStaffPassword, verifyStaffPassword } from "@/lib/staff-crypto"

// POST /api/staff/login
// Validates staff credentials against Firebase Auth (when provisioned) + hashed Firestore staff_accounts.
export async function POST(req: NextRequest) {
  try {
    const body = await req.json()
    const password = typeof body?.password === "string" ? body.password.trim() : ""
    const identifierRaw =
      typeof body?.username === "string"
        ? body.username
        : typeof body?.email === "string"
          ? body.email
          : typeof body?.identifier === "string"
            ? body.identifier
            : ""
    const identifier = identifierRaw.trim().toLowerCase()

    if (!identifier || !password) {
      return NextResponse.json(
        { error: "Username/email and password are required" },
        { status: 400 },
      )
    }

    const staffList = await getStaffAccountsFirestore()
    const staff = staffList.find(
      (s) =>
        (s.username.toLowerCase() === identifier ||
          (s.email && s.email.toLowerCase() === identifier)) &&
        s.active,
    )

    if (!staff) {
      return NextResponse.json(
        { error: "Invalid username/email or inactive staff account" },
        { status: 401 },
      )
    }

    const workerAuth = getSecondaryAuth()
    let isPasswordValid = false
    let needsRehash = false

    // 1) Try Firebase Auth verification first when staff email is registered
    if (workerAuth && staff.email && staff.email.includes("@")) {
      try {
        await signInWithEmailAndPassword(workerAuth, staff.email.trim().toLowerCase(), password)
        await signOut(workerAuth).catch(() => {})
        isPasswordValid = true
      } catch (fbErr: any) {
        if (
          fbErr?.code === "auth/wrong-password" ||
          fbErr?.code === "auth/invalid-credential"
        ) {
          // Only fall back to Firestore hash if password isn't synced in Firebase yet
          const localCheck = verifyStaffPassword(password, staff.password)
          if (localCheck.valid && localCheck.needsRehash) {
            isPasswordValid = true
            needsRehash = true
          }
        } else if (fbErr?.code === "auth/user-not-found") {
          const localCheck = verifyStaffPassword(password, staff.password)
          isPasswordValid = localCheck.valid
          needsRehash = localCheck.needsRehash
          if (isPasswordValid) {
            await createUserWithEmailAndPassword(
              workerAuth,
              staff.email.trim().toLowerCase(),
              password,
            ).catch(() => {})
            await signOut(workerAuth).catch(() => {})
          }
        }
      }
    }

    // 2) Username-only or fallback hashed verification
    if (!isPasswordValid) {
      const check = verifyStaffPassword(password, staff.password)
      isPasswordValid = check.valid
      needsRehash = check.needsRehash
    }

    if (!isPasswordValid) {
      return NextResponse.json(
        { error: "Invalid username/email or password" },
        { status: 401 },
      )
    }

    const now = new Date().toISOString()
    const updates: Record<string, any> = { last_login_at: now }
    if (needsRehash) {
      updates.password = hashStaffPassword(password)
    }
    await updateStaffAccountFirestore(staff.id, updates)

    await addAuditLogFirestore({
      action: "staff_login",
      entity_type: "staff",
      entity_id: staff.id,
      actor_email: staff.email || staff.username,
      source: "staff_login_page",
      meta: { username: staff.username, login_at: now },
    })

    const safe = {
      id: staff.id,
      username: staff.username,
      display_name: staff.display_name || staff.username,
      role: staff.role || "staff",
      active: true,
    }

    return NextResponse.json({ success: true, data: safe })
  } catch (error: any) {
    console.error("Unexpected staff login error:", error)
    return NextResponse.json({ error: "Authentication failed. Please try again." }, { status: 500 })
  }
}
