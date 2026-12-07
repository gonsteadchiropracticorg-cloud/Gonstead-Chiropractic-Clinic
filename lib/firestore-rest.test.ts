import test from "node:test"
import assert from "node:assert/strict"
import {
  toFirestoreFields,
  fromFirestoreFields,
  extractBearerToken,
} from "./firestore-rest"

test("toFirestoreFields and fromFirestoreFields round-trip appointment payloads", () => {
  const payload = {
    id: "apt_123",
    name: "Ali Khan",
    phone: "03001234567",
    sessions_completed: 0,
    total_sessions: 8,
    rating: 4.5,
    active: true,
    notes: "",
    optional_ignored: undefined,
    nullable_field: null,
    tags: ["gonstead", "cervical"],
    meta: { source: "portal", count: 2 },
  }

  const encoded = toFirestoreFields(payload)
  assert.equal("optional_ignored" in encoded, false)
  assert.deepEqual(encoded.sessions_completed, { integerValue: "0" })
  assert.deepEqual(encoded.rating, { doubleValue: 4.5 })
  assert.deepEqual(encoded.active, { booleanValue: true })
  assert.deepEqual(encoded.nullable_field, { nullValue: null })

  const decoded = fromFirestoreFields(encoded as Record<string, Record<string, any>>)
  assert.equal(decoded.id, "apt_123")
  assert.equal(decoded.name, "Ali Khan")
  assert.equal(decoded.sessions_completed, 0)
  assert.equal(decoded.total_sessions, 8)
  assert.equal(decoded.rating, 4.5)
  assert.equal(decoded.active, true)
  assert.equal(decoded.nullable_field, null)
  assert.deepEqual(decoded.tags, ["gonstead", "cervical"])
  assert.deepEqual(decoded.meta, { source: "portal", count: 2 })
})

test("extractBearerToken parses valid Bearer tokens and ignores missing or short headers", () => {
  assert.equal(extractBearerToken(null), null)
  assert.equal(extractBearerToken(""), null)
  assert.equal(extractBearerToken("Basic abcdefghijklmnopqrstuvwxyz"), null)
  assert.equal(extractBearerToken("Bearer short"), null)

  const sampleJwt = "eyJhbGciOiJSUzI1NiIsInR5cCI6IkpXVCJ9.sample_payload.signature"
  assert.equal(extractBearerToken(`Bearer ${sampleJwt}`), sampleJwt)
  assert.equal(extractBearerToken(`bearer   ${sampleJwt}  `), sampleJwt)
})
