/**
 * Pure Firebase Data Service
 * ==========================================
 * Firebase (Firestore + Firebase Auth) is the single primary database and auth engine.
 * No Supabase dependencies or fallbacks.
 */

import { signInWithEmailAndPassword, createUserWithEmailAndPassword, signOut, sendPasswordResetEmail, updateEmail } from "firebase/auth"
import { doc, getDoc } from "firebase/firestore"
import { auth, db } from "./firebase"
import {
  createPatientFirestore,
  getPatientsFirestore,
  updatePatientFirestore,
  deletePatientFirestore,
  getPatientByPhoneFirestore,
  addAuditLogFirestore,
  getAuditLogsFirestore,
  deleteAuditLogFirestore,
  clearAuditLogsFirestore,
  getClinicSettingsFirestore,
  updateClinicSettingsFirestore,
  getStaffAccountsFirestore,
  createStaffAccountFirestore,
  updateStaffAccountFirestore,
  deleteStaffAccountFirestore,
  savePrescriptionFirestore,
  getPrescriptionsFirestore,
  subscribeToPatients,
} from "./firebase-db"

// Export real-time listener directly
export { subscribeToPatients }

// ─── TYPES ───────────────────────────────────────────────────────────────────

export interface Patient {
  id: string
  name: string
  phone: string
  email?: string
  profession?: string
  session_type: "in_clinic" | "video"
  appointment_date: string
  status: "pending" | "confirmed" | "completed" | "cancelled"
  urgency: "normal" | "urgent" | "emergency"
  payment_method: "cash" | "jazzcash" | "easypaisa"
  notes?: string
  medical_history?: string
  sessions_completed: number
  total_sessions?: number
  last_visit?: string
  created_at: string
  updated_at: string
  prescription_generated?: boolean
  prescription_count?: number
  last_prescription_date?: string
  booking_source?: "main_page" | "admin_dashboard"
  demographics?: {
    age?: number
    gender?: string
    occupation?: string
    profession?: string
    emergency_contact?: string
  }
  treatment_plan?: {
    diagnosis?: string
    goals?: string[]
    progress?: string
  }
  prescription?: {
    medications?: string[]
    instructions?: string
    follow_up_date?: string
  }
  next_appointment_date?: string
  next_appointment_notes?: string
  next_appointment_booked_at?: string
  appointment_history?: Array<{
    appointment_date: string
    session_type: string
    status: string
    notes?: string
  }>
}

export interface AdminUser {
  id: string
  email: string
  created_at: string
  last_login?: string
  role: "admin" | "doctor"
}

export interface ClinicSettings {
  id: string
  clinic_name: string
  address: string
  phone: string
  email: string
  website?: string
  coordinates: { lat: number; lng: number }
  map_url: string
  operating_hours: any
  created_at: string
  updated_at: string
}

export interface StaffAccount {
  id: string
  username: string
  display_name?: string
  email?: string
  phone?: string
  role: 'staff' | 'assistant'
  active: boolean
  password?: string
  last_login_at?: string
  created_at: string
  updated_at: string
}

export interface AuditLog {
  id?: string
  action: string
  entity_type?: string
  entity_id?: string
  actor_email?: string
  source?: string
  reversible?: boolean
  meta?: any
  timestamp?: string
}

// ─── AUTHENTICATION (Strict Firebase Auth) ───────────────────────────────────

function clearAdminLocalSession() {
  if (typeof window !== "undefined") {
    localStorage.removeItem("admin_authenticated")
    localStorage.removeItem("admin_email")
  }
}

async function isPatientPortalOnlyUser(uid: string): Promise<boolean> {
  if (!db || !uid) return false
  try {
    const snap = await getDoc(doc(db, "patient_accounts", uid))
    return snap.exists()
  } catch {
    return false
  }
}

function mapFirebaseAuthError(err: any): string {
  const code = err?.code || ""
  switch (code) {
    case "auth/invalid-credential":
    case "auth/wrong-password":
    case "auth/user-not-found":
      return "Invalid admin email or password. Ensure this admin user exists in Firebase Authentication."
    case "auth/invalid-email":
      return "Please enter a valid email address."
    case "auth/user-disabled":
      return "This administrator account has been disabled in Firebase Authentication."
    case "auth/too-many-requests":
      return "Too many failed sign-in attempts. Please wait a few minutes and try again."
    case "auth/operation-not-allowed":
      return "Email/Password sign-in is disabled in Firebase Console -> Authentication -> Sign-in method."
    case "auth/network-request-failed":
      return "Network error while contacting Firebase Authentication. Check your internet connection."
    default:
      return err?.message || "Firebase Authentication failed. Please verify your credentials."
  }
}

export async function signInAdmin(email: string, password: string) {
  const cleanEmail = email.trim()
  const cleanPass = password.trim()

  if (!auth) {
    clearAdminLocalSession()
    return {
      user: null,
      error: new Error("Firebase Authentication is not initialized."),
    }
  }

  try {
    const credential = await signInWithEmailAndPassword(auth, cleanEmail, cleanPass)
    const fbUser = credential.user
    if (!fbUser) {
      clearAdminLocalSession()
      return { user: null, error: new Error("Authentication failed - no Firebase user returned.") }
    }

    if (await isPatientPortalOnlyUser(fbUser.uid)) {
      await signOut(auth).catch(() => {})
      clearAdminLocalSession()
      return {
        user: null,
        error: new Error("Patient Portal accounts cannot access the Admin Portal."),
      }
    }

    const user = {
      id: fbUser.uid,
      email: fbUser.email || cleanEmail,
      created_at: fbUser.metadata?.creationTime || new Date().toISOString(),
    }

    if (typeof window !== "undefined") {
      localStorage.setItem("admin_authenticated", "true")
      localStorage.setItem("admin_email", user.email)
    }

    await addAuditLog({
      action: "sign_in",
      entity_type: "auth",
      actor_email: user.email,
      source: "admin_dashboard",
      reversible: false,
    })

    return { user, error: null }
  } catch (fbErr: any) {
    clearAdminLocalSession()
    const message = mapFirebaseAuthError(fbErr)
    return { user: null, error: new Error(message) }
  }
}

export async function signUpAdmin(email: string, password: string) {
  const cleanEmail = email.trim()
  const cleanPass = password.trim()

  if (!auth) {
    return { user: null, error: new Error("Firebase Authentication is not initialized.") }
  }

  try {
    const credential = await createUserWithEmailAndPassword(auth, cleanEmail, cleanPass)
    return {
      user: {
        id: credential.user.uid,
        email: credential.user.email || cleanEmail,
        created_at: credential.user.metadata?.creationTime || new Date().toISOString(),
      },
      error: null,
    }
  } catch (err: any) {
    console.error("[DataService] Firebase sign up error:", err)
    return { user: null, error: new Error(mapFirebaseAuthError(err)) }
  }
}

export async function getCurrentUser() {
  if (!auth) {
    clearAdminLocalSession()
    return { user: null, error: null }
  }

  try {
    if (typeof auth.authStateReady === "function") {
      await auth.authStateReady()
    }
    const currentUser = auth.currentUser
    if (!currentUser) {
      clearAdminLocalSession()
      return { user: null, error: null }
    }

    if (await isPatientPortalOnlyUser(currentUser.uid)) {
      clearAdminLocalSession()
      return { user: null, error: null }
    }

    const email = currentUser.email || ""
    if (typeof window !== "undefined" && email) {
      localStorage.setItem("admin_authenticated", "true")
      localStorage.setItem("admin_email", email)
    }

    return {
      user: {
        id: currentUser.uid,
        email,
        created_at: currentUser.metadata?.creationTime || new Date().toISOString(),
      },
      error: null,
    }
  } catch (err: any) {
    clearAdminLocalSession()
    return { user: null, error: err }
  }
}

export async function signOutAdmin() {
  const actor =
    auth?.currentUser?.email ||
    (typeof window !== "undefined" ? localStorage.getItem("admin_email") || undefined : undefined)
  clearAdminLocalSession()

  if (auth) {
    try {
      await signOut(auth)
    } catch (err) {
      console.warn("[DataService] Firebase signOut error:", err)
    }
  }

  await addAuditLog({
    action: "sign_out",
    entity_type: "auth",
    actor_email: actor,
    source: "admin_dashboard",
    reversible: false,
  })
  return { error: null }
}

export async function signInStaff(email: string, password: string) {
  return signInAdmin(email, password)
}

export async function createStaffUser(email: string, password: string, role: string = 'staff') {
  return signUpAdmin(email, password)
}

export async function resetStaffPassword(email: string) {
  if (auth) {
    try {
      await sendPasswordResetEmail(auth, email.trim())
      return { error: null }
    } catch (err: any) {
      return { error: err }
    }
  }
  return { error: null }
}

export async function updateStaffEmail(newEmail: string) {
  if (auth?.currentUser) {
    try {
      await updateEmail(auth.currentUser, newEmail.trim())
      return { user: { id: auth.currentUser.uid, email: newEmail }, error: null }
    } catch (err: any) {
      return { user: null, error: err }
    }
  }
  return { user: { id: "staff", email: newEmail }, error: null }
}

export async function deleteStaffAccount() {
  return signOutAdmin()
}

export function processSyncQueue() {
  // Utility stub
  return Promise.resolve()
}

// ─── PATIENTS (Pure Firestore CRUD) ───────────────────────────────────────────

export const createPatient = async (
  patientData: Omit<Patient, "id" | "created_at" | "updated_at">
): Promise<Patient> => {
  const fsPatient = await createPatientFirestore(patientData)
  if (fsPatient) {
    console.log("[DataService] ✅ Patient processed:", fsPatient.id)
    addAuditLog({
      action: 'create',
      entity_type: 'patient',
      entity_id: fsPatient.id,
      actor_email: typeof window !== 'undefined' ? localStorage.getItem('admin_email') || undefined : undefined,
      source: 'admin_dashboard',
      reversible: true,
      meta: { after: fsPatient }
    }).catch(() => {})

    // Always cache in localStorage so it appears immediately everywhere
    if (typeof window !== "undefined") {
      try {
        const existing = JSON.parse(localStorage.getItem("gonstead_patients") || "[]")
        const filtered = existing.filter((p: any) => p.id !== fsPatient.id)
        localStorage.setItem("gonstead_patients", JSON.stringify([fsPatient, ...filtered]))
      } catch {}
    }

    return fsPatient as Patient
  }
  
  // Resilient fallback: ensure patient is never lost
  const now = new Date().toISOString()
  const fallbackPatient: Patient = {
    ...patientData,
    id: `APT-${Date.now()}-${Math.random().toString(36).substr(2, 6)}`,
    created_at: now,
    updated_at: now,
    sessions_completed: patientData.sessions_completed || 0,
    total_sessions: patientData.total_sessions || 8,
    status: patientData.status || "pending",
    urgency: patientData.urgency || "normal",
    session_type: patientData.session_type || "in_clinic",
  }
  if (typeof window !== "undefined") {
    try {
      const existing = JSON.parse(localStorage.getItem("gonstead_patients") || "[]")
      localStorage.setItem("gonstead_patients", JSON.stringify([fallbackPatient, ...existing]))
    } catch {}
  }
  return fallbackPatient
}

export const getPatients = async (): Promise<{ data: Patient[]; error: any }> => {
  try {
    const fsPatients = await getPatientsFirestore()
    console.log("[DataService] ✅ Loaded patients from Firestore:", fsPatients.length)
    return { data: fsPatients as Patient[], error: null }
  } catch (err: any) {
    console.error("[DataService] ❌ Firestore read error:", err)
    return { data: [], error: err }
  }
}

export const updatePatient = async (id: string, updates: Partial<Patient>): Promise<Patient | null> => {
  try {
    const updated = await updatePatientFirestore(id, updates)
    await addAuditLog({
      action: 'update',
      entity_type: 'patient',
      entity_id: id,
      actor_email: typeof window !== 'undefined' ? localStorage.getItem('admin_email') || undefined : undefined,
      source: 'admin_dashboard',
      reversible: true,
      meta: { after: updates }
    })
    return updated as Patient | null
  } catch (err) {
    console.error("[DataService] Update patient error:", err)
    return null
  }
}

export const deletePatient = async (id: string): Promise<void> => {
  try {
    await deletePatientFirestore(id)
    await addAuditLog({
      action: 'delete',
      entity_type: 'patient',
      entity_id: id,
      actor_email: typeof window !== 'undefined' ? localStorage.getItem('admin_email') || undefined : undefined,
      source: 'admin_dashboard',
      reversible: true,
    })
  } catch (err) {
    console.error("[DataService] Delete patient error:", err)
  }
}

export const getPatientByPhone = async (phone: string): Promise<{ data: Patient | null; error: any }> => {
  try {
    const patient = await getPatientByPhoneFirestore(phone)
    return { data: patient as Patient | null, error: null }
  } catch (err) {
    return { data: null, error: err }
  }
}

// ─── AUDIT LOGS ───────────────────────────────────────────────────────────────

export const addAuditLog = async (log: Omit<AuditLog, "id" | "timestamp">): Promise<void> => {
  try {
    await addAuditLogFirestore({
      action: log.action,
      entity_type: log.entity_type ?? "",
      entity_id: log.entity_id,
      actor_email: log.actor_email,
      source: log.source,
      reversible: log.reversible,
      meta: log.meta,
    })
  } catch (err) {
    console.warn("[DataService] Audit log write failed:", err)
  }
}

// ─── CLINIC SETTINGS ─────────────────────────────────────────────────────────

export const getClinicSettings = async (): Promise<{ data: ClinicSettings | null; error: any }> => {
  try {
    const settings = await getClinicSettingsFirestore()
    return { data: settings as ClinicSettings | null, error: null }
  } catch (err) {
    return { data: null, error: err }
  }
}

export const updateClinicSettings = async (settings: Partial<ClinicSettings>): Promise<boolean> => {
  try {
    return await updateClinicSettingsFirestore(settings)
  } catch (err) {
    return false
  }
}

// ─── STAFF ACCOUNTS ───────────────────────────────────────────────────────────

export const getStaffAccounts = async (): Promise<{ data: StaffAccount[]; error: any }> => {
  try {
    const staff = await getStaffAccountsFirestore()
    return { data: staff as StaffAccount[], error: null }
  } catch (err) {
    return { data: [], error: err }
  }
}

export const createStaffAccount = async (
  account: Omit<StaffAccount, "id" | "created_at" | "updated_at">
): Promise<StaffAccount | null> => {
  return createStaffAccountFirestore(account) as Promise<StaffAccount | null>
}

export const updateStaffAccount = async (
  id: string,
  updates: Partial<StaffAccount>
): Promise<boolean> => {
  return updateStaffAccountFirestore(id, updates)
}

export const removeStaffAccount = async (id: string): Promise<boolean> => {
  return deleteStaffAccountFirestore(id)
}

export const getAuditLogs = async (): Promise<{ data: AuditLog[]; error: any }> => {
  try {
    const logs = await getAuditLogsFirestore()
    return { data: logs, error: null }
  } catch (err) {
    return { data: [], error: err }
  }
}

export const undoAuditLog = async (log: AuditLog): Promise<{ ok: boolean; error?: string }> => {
  return { ok: false, error: "Undo operation not supported" }
}

export const deleteAuditLog = async (id: string): Promise<{ ok: boolean; error?: string }> => {
  const success = await deleteAuditLogFirestore(id)
  return { ok: success, error: success ? undefined : "Delete failed" }
}

export const clearAuditLogs = async (): Promise<{ ok: boolean; error?: string }> => {
  const success = await clearAuditLogsFirestore()
  return { ok: success, error: success ? undefined : "Clear failed" }
}

// ─── PRESCRIPTIONS ────────────────────────────────────────────────────────────

export const savePrescription = async (prescriptionData: any) => {
  return savePrescriptionFirestore(prescriptionData)
}

export const getPrescriptions = async () => {
  return getPrescriptionsFirestore()
}
