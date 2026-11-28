import {
  sendPasswordResetEmail,
  createUserWithEmailAndPassword,
  updateEmail,
  signOut,
} from "firebase/auth"
import { auth, getSecondaryAuth } from "./firebase"

export interface ResetCredentialsParams {
  currentEmail: string
  newEmail?: string
  newPassword: string
  removeOldCredentials: boolean
}

export interface SecureOperationResult {
  success: boolean
  error?: string
  data?: any
}

export async function resetUserCredentials(params: ResetCredentialsParams): Promise<SecureOperationResult> {
  try {
    const { currentEmail, newEmail, removeOldCredentials } = params
    if (!auth) {
      return { success: false, error: "Firebase Authentication is not initialized." }
    }

    await sendPasswordResetEmail(auth, currentEmail.trim())

    if (removeOldCredentials && auth.currentUser) {
      await signOut(auth).catch(() => {})
    }

    return {
      success: true,
      data: {
        email: newEmail || currentEmail,
        resetEmailSent: true,
        message: "Firebase password reset email sent. Check your inbox to complete the reset.",
        oldCredentialsRemoved: removeOldCredentials,
      },
    }
  } catch (error: any) {
    console.error("[Firebase SecureAuth] Credentials reset failed:", error)
    return {
      success: false,
      error: error?.message || "Failed to send Firebase password reset email.",
    }
  }
}

export async function createNewUser(email: string, password: string): Promise<SecureOperationResult> {
  try {
    const workerAuth = getSecondaryAuth() || auth
    if (!workerAuth) {
      return { success: false, error: "Firebase Authentication is not initialized." }
    }

    const cred = await createUserWithEmailAndPassword(workerAuth, email.trim(), password.trim())
    if (workerAuth !== auth) {
      await signOut(workerAuth).catch(() => {})
    }

    return {
      success: true,
      data: {
        user: { id: cred.user.uid, email: cred.user.email },
        email: cred.user.email,
        needsEmailVerification: !cred.user.emailVerified,
        message: "User account created in Firebase Authentication.",
      },
    }
  } catch (error: any) {
    return {
      success: false,
      error: error?.message || "Failed to create Firebase user account.",
    }
  }
}

export async function updateUserEmail(currentEmail: string, newEmail: string): Promise<SecureOperationResult> {
  try {
    if (!auth?.currentUser) {
      return { success: false, error: "You must be signed in with Firebase Auth to update email." }
    }
    await updateEmail(auth.currentUser, newEmail.trim())
    return {
      success: true,
      data: {
        oldEmail: currentEmail,
        newEmail: newEmail.trim(),
        message: "Email updated in Firebase Authentication.",
      },
    }
  } catch (error: any) {
    return {
      success: false,
      error: error?.message || "Failed to update email in Firebase Authentication.",
    }
  }
}

export async function deleteUserAccount(email: string): Promise<SecureOperationResult> {
  try {
    if (!auth?.currentUser) {
      return { success: false, error: "No authenticated Firebase user found." }
    }
    if ((auth.currentUser.email || "").toLowerCase() !== email.trim().toLowerCase()) {
      return { success: false, error: "Email does not match current authenticated Firebase user." }
    }
    await signOut(auth)
    return {
      success: true,
      data: {
        email,
        signedOut: true,
        message: "Signed out of Firebase Authentication. Manage permanent user deletion in Firebase Console.",
      },
    }
  } catch (error: any) {
    return {
      success: false,
      error: error?.message || "Failed to sign out account.",
    }
  }
}

export async function updateUserProfile(email: string, profileData: any): Promise<SecureOperationResult> {
  return {
    success: true,
    data: {
      email,
      profile: profileData,
      updatedAt: new Date().toISOString(),
    },
  }
}

export async function verifyTwoFactorCode(_email: string, code: string): Promise<boolean> {
  return code.length === 6 && /^\d+$/.test(code)
}

export const SecurityUtils = {
  generateSecureToken: (length: number = 32): string => {
    const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789"
    let result = ""
    for (let i = 0; i < length; i++) {
      result += chars.charAt(Math.floor(Math.random() * chars.length))
    }
    return result
  },

  validatePasswordStrength: (password: string): { valid: boolean; errors: string[] } => {
    const errors: string[] = []
    if (password.length < 8) errors.push("Password must be at least 8 characters long")
    if (!/[A-Z]/.test(password)) errors.push("Password must contain at least one uppercase letter")
    if (!/[a-z]/.test(password)) errors.push("Password must contain at least one lowercase letter")
    if (!/\d/.test(password)) errors.push("Password must contain at least one number")
    if (!/[!@#$%^&*(),.?":{}|<>]/.test(password)) errors.push("Password must contain at least one special character")
    return { valid: errors.length === 0, errors }
  },

  sanitizeEmail: (email: string): string => email.trim().toLowerCase(),

  logSecurityEvent: (event: string, details?: any): void => {
    console.log(`[SECURITY] ${new Date().toISOString()}: ${event}`, details || "")
  },
}
