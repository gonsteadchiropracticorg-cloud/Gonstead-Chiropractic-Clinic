/**
 * Authenticated Firestore REST API helper for Next.js API routes.
 * Uses a caller-supplied Firebase Auth ID token so server routes respect
 * live Firestore Security Rules (`request.auth != null`) without opening
 * unauthenticated gRPC streams from the browser SDK.
 */

import { firebaseConfig } from "./firebase"

type FirestoreValue =
  | { nullValue: null }
  | { booleanValue: boolean }
  | { integerValue: string }
  | { doubleValue: number }
  | { stringValue: string }
  | { arrayValue: { values?: FirestoreValue[] } }
  | { mapValue: { fields?: Record<string, FirestoreValue> } }

export function toFirestoreValue(value: unknown): FirestoreValue {
  if (value === null || value === undefined) {
    return { nullValue: null }
  }
  if (typeof value === "boolean") {
    return { booleanValue: value }
  }
  if (typeof value === "number") {
    if (!Number.isFinite(value)) {
      return { nullValue: null }
    }
    return Number.isInteger(value)
      ? { integerValue: String(value) }
      : { doubleValue: value }
  }
  if (typeof value === "string") {
    return { stringValue: value }
  }
  if (value instanceof Date) {
    return { stringValue: value.toISOString() }
  }
  if (Array.isArray(value)) {
    return {
      arrayValue: {
        values: value
          .filter((item) => item !== undefined)
          .map((item) => toFirestoreValue(item)),
      },
    }
  }
  if (typeof value === "object") {
    const fields: Record<string, FirestoreValue> = {}
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (v !== undefined) {
        fields[k] = toFirestoreValue(v)
      }
    }
    return { mapValue: { fields } }
  }
  return { stringValue: String(value) }
}

export function toFirestoreFields(
  obj: Record<string, unknown>
): Record<string, FirestoreValue> {
  const fields: Record<string, FirestoreValue> = {}
  for (const [key, val] of Object.entries(obj)) {
    if (val !== undefined) {
      fields[key] = toFirestoreValue(val)
    }
  }
  return fields
}

export function fromFirestoreValue(val: Record<string, any> | undefined): unknown {
  if (!val || typeof val !== "object") return null
  if ("nullValue" in val) return null
  if ("booleanValue" in val) return Boolean(val.booleanValue)
  if ("integerValue" in val) return Number(val.integerValue)
  if ("doubleValue" in val) return Number(val.doubleValue)
  if ("stringValue" in val) return String(val.stringValue)
  if ("timestampValue" in val) return String(val.timestampValue)
  if ("arrayValue" in val) {
    const arr = Array.isArray(val.arrayValue?.values) ? val.arrayValue.values : []
    return arr.map((item: Record<string, any>) => fromFirestoreValue(item))
  }
  if ("mapValue" in val) {
    return fromFirestoreFields(val.mapValue?.fields || {})
  }
  return null
}

export function fromFirestoreFields(
  fields: Record<string, Record<string, any>> | undefined
): Record<string, any> {
  const result: Record<string, any> = {}
  if (!fields) return result
  for (const [key, val] of Object.entries(fields)) {
    result[key] = fromFirestoreValue(val)
  }
  return result
}

export function extractBearerToken(authHeader: string | null): string | null {
  if (!authHeader) return null
  const match = authHeader.match(/^Bearer\s+(.+)$/i)
  const token = match?.[1]?.trim()
  return token && token.length > 20 ? token : null
}

export async function writeFirestoreDocWithToken(
  collectionName: string,
  docId: string,
  data: Record<string, unknown>,
  idToken: string
): Promise<{ ok: boolean; status: number; error?: string }> {
  const projectId = firebaseConfig.projectId
  if (!projectId || !idToken) {
    return { ok: false, status: 401, error: "Missing Firebase project ID or auth token" }
  }

  const encodedCollection = encodeURIComponent(collectionName)
  const encodedDocId = encodeURIComponent(docId)
  const url = `https://firestore.googleapis.com/v1/projects/${projectId}/databases/(default)/documents/${encodedCollection}/${encodedDocId}`

  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), 5000)

  try {
    const res = await fetch(url, {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${idToken}`,
      },
      body: JSON.stringify({ fields: toFirestoreFields(data) }),
      signal: controller.signal,
    })

    if (!res.ok) {
      const errBody = await res.json().catch(() => ({}))
      return {
        ok: false,
        status: res.status,
        error: errBody?.error?.message || `Firestore REST write failed (${res.status})`,
      }
    }

    return { ok: true, status: res.status }
  } catch (err: any) {
    return {
      ok: false,
      status: 500,
      error: err?.message || "Firestore REST request error",
    }
  } finally {
    clearTimeout(timeout)
  }
}

export async function listFirestoreCollectionWithToken(
  collectionName: string,
  idToken: string,
  pageSize: number = 100
): Promise<Array<{ id: string; data: Record<string, any> }>> {
  const projectId = firebaseConfig.projectId
  if (!projectId || !idToken) return []

  const encodedCollection = encodeURIComponent(collectionName)
  const url = `https://firestore.googleapis.com/v1/projects/${projectId}/databases/(default)/documents/${encodedCollection}?pageSize=${pageSize}`

  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), 5000)

  try {
    const res = await fetch(url, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${idToken}`,
      },
      signal: controller.signal,
    })

    if (!res.ok) return []

    const json = await res.json().catch(() => ({}))
    const docs = Array.isArray(json.documents) ? json.documents : []
    return docs.map((d: any) => {
      const nameParts = String(d.name || "").split("/")
      const id = nameParts[nameParts.length - 1] || ""
      return {
        id,
        data: fromFirestoreFields(d.fields),
      }
    })
  } catch {
    return []
  } finally {
    clearTimeout(timeout)
  }
}
