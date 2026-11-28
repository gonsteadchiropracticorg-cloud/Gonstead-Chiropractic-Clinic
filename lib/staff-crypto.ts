import { randomBytes, scryptSync, timingSafeEqual } from "crypto"

const SCRYPT_PREFIX = "scrypt:"

/** Hash a staff password with per-user salt using Node crypto.scryptSync. */
export function hashStaffPassword(password: string): string {
  const salt = randomBytes(16).toString("hex")
  const derived = scryptSync(password.trim(), salt, 64).toString("hex")
  return `${SCRYPT_PREFIX}${salt}:${derived}`
}

/** Verify a candidate password against either a scrypt hash or legacy plaintext password. */
export function verifyStaffPassword(
  password: string,
  storedPassword: string | undefined,
): { valid: boolean; needsRehash: boolean } {
  if (!storedPassword) return { valid: false, needsRehash: false }
  const cleanCandidate = password.trim()
  if (storedPassword.startsWith(SCRYPT_PREFIX)) {
    const [, salt, hexHash] = storedPassword.split(":")
    if (!salt || !hexHash) return { valid: false, needsRehash: false }
    const expected = Buffer.from(hexHash, "hex")
    const actual = scryptSync(cleanCandidate, salt, 64)
    if (expected.length !== actual.length) return { valid: false, needsRehash: false }
    return { valid: timingSafeEqual(expected, actual), needsRehash: false }
  }
  return {
    valid: storedPassword.trim() === cleanCandidate,
    needsRehash: storedPassword.trim() === cleanCandidate,
  }
}
