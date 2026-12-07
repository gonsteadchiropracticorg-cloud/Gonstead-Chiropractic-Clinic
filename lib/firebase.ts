import { initializeApp, getApps, getApp, FirebaseApp } from "firebase/app"
import { getFirestore, Firestore } from "firebase/firestore"
import { getAuth, Auth } from "firebase/auth"
import { getStorage, FirebaseStorage } from "firebase/storage"
import { getAnalytics, isSupported, Analytics } from "firebase/analytics"

function resolveFirebasePublicValue(envValue: string | undefined, fallback: string): string {
  const trimmed = envValue?.trim()
  if (
    !trimmed ||
    trimmed.startsWith("NEXT_PUBLIC_") ||
    trimmed.startsWith("your_") ||
    trimmed.includes("placeholder") ||
    trimmed.endsWith("_local") ||
    trimmed.endsWith("dot_local")
  ) {
    return fallback
  }
  return trimmed
}

const firebaseConfig = {
  apiKey: resolveFirebasePublicValue(process.env.NEXT_PUBLIC_FIREBASE_API_KEY, "AIzaSyCGw0Fvo-QO9PCvtXOiOSGFMJI4dDJK32I"),
  authDomain: resolveFirebasePublicValue(process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN, "gonstead-chiropractic-clinic.firebaseapp.com"),
  databaseURL: resolveFirebasePublicValue(process.env.NEXT_PUBLIC_FIREBASE_DATABASE_URL, "https://gonstead-chiropractic-clinic-default-rtdb.asia-southeast1.firebasedatabase.app"),
  projectId: resolveFirebasePublicValue(process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID, "gonstead-chiropractic-clinic"),
  storageBucket: resolveFirebasePublicValue(process.env.NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET, "gonstead-chiropractic-clinic.firebasestorage.app"),
  messagingSenderId: resolveFirebasePublicValue(process.env.NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID, "473167186593"),
  appId: resolveFirebasePublicValue(process.env.NEXT_PUBLIC_FIREBASE_APP_ID, "1:473167186593:web:69026d84215afa8fa83ee0"),
  measurementId: resolveFirebasePublicValue(process.env.NEXT_PUBLIC_FIREBASE_MEASUREMENT_ID, "G-DE9FB4M1EK"),
}

let app: FirebaseApp | null = null
let db: Firestore | null = null
let auth: Auth | null = null
let storage: FirebaseStorage | null = null
let analytics: Analytics | null = null

try {
  if (firebaseConfig.apiKey && firebaseConfig.projectId) {
    app = getApps().length === 0 ? initializeApp(firebaseConfig) : getApp()
    db = getFirestore(app)
    auth = getAuth(app)
    storage = getStorage(app)
    if (typeof window !== "undefined") {
      isSupported().then((supported) => {
        if (supported && app) {
          analytics = getAnalytics(app)
        }
      }).catch(() => {})
    }
    console.log("[Firebase] ✅ Firebase initialized successfully for project:", firebaseConfig.projectId)
  } else {
    console.warn("[Firebase] ⚠️ Firebase config missing apiKey or projectId. Firestore will be disabled.")
  }
} catch (error) {
  console.error("[Firebase] ❌ Firebase initialization error:", error)
}

export function getSecondaryAuth(): Auth | null {
  try {
    if (!firebaseConfig.apiKey || !firebaseConfig.projectId) return null
    const existing = getApps().find((a) => a.name === "worker-auth")
    const secondaryApp = existing || initializeApp(firebaseConfig, "worker-auth")
    return getAuth(secondaryApp)
  } catch (err) {
    console.warn("[Firebase] Secondary auth init error:", err)
    return null
  }
}

export async function getClientAuthHeaders(): Promise<Record<string, string>> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
  }
  if (typeof window === "undefined" || !auth) return headers
  try {
    if (typeof (auth as any).authStateReady === "function") {
      await Promise.race([
        (auth as any).authStateReady(),
        new Promise((resolve) => setTimeout(resolve, 1000)),
      ])
    }
    const user = auth.currentUser
    if (user) {
      const token = await user.getIdToken()
      if (token) {
        headers.Authorization = `Bearer ${token}`
      }
    }
  } catch {
    // Proceed without auth header if token fetch is unavailable
  }
  return headers
}

export { firebaseConfig, app, db, auth, storage, analytics }
export default app
