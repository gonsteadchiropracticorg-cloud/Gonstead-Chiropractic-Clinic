import test from "node:test"
import assert from "node:assert/strict"
import {
  normalizeBookingDateTime,
  extractBookingFieldsFromText,
  splitLiveVoiceClauses,
  createInitialBookingDraft,
  mergeBookingDraft,
  parseLocalAutomationPlan,
  buildAutomationSystemPrompt,
} from "./automation-engine"

test("normalizeBookingDateTime skips Sunday and lunch break and formats 12h time", () => {
  const saturday = new Date(2026, 11, 5, 10, 0, 0)
  const res = normalizeBookingDateTime("tomorrow", "1:30 pm", saturday)
  assert.equal(res.date, "2026-12-07")
  assert.equal(res.time, "14:00")
  assert.equal(res.displayTime, "2:00 PM")
  assert.ok(res.adjustedNote?.includes("Sunday"))
  assert.ok(res.adjustedNote?.includes("lunch"))
})

test("extractBookingFieldsFromText parses self-booking details without treating 'myself' as a name", () => {
  const mon = new Date(2026, 11, 7, 10, 0, 0)
  const selfOnly = extractBookingFieldsFromText("book an appointment for myself tomorrow at 3 pm for neck pain", mon)
  assert.equal(selfOnly.name, undefined)
  assert.equal(selfOnly.date, "2026-12-08")
  assert.equal(selfOnly.time, "15:00")
  assert.ok(selfOnly.problem?.toLowerCase().includes("neck"))

  const full = extractBookingFieldsFromText(
    "book an appointment for myself, my name is Bashir Khan, phone 0304 699 6267, tomorrow at 2:30 PM for lower back pain",
    mon
  )
  assert.equal(full.name, "Bashir Khan")
  assert.equal(full.phone, "0304 699 6267")
  assert.equal(full.date, "2026-12-08")
  assert.equal(full.time, "14:30")
  assert.ok(full.problem?.toLowerCase().includes("lower back"))
})

test("splitLiveVoiceClauses splits chained commands while keeping booking details intact", () => {
  const chained = splitLiveVoiceClauses("open services and then scroll down then go to faq")
  assert.deepEqual(chained, ["open services", "scroll down", "go to faq"])

  const booking = splitLiveVoiceClauses(
    "book an appointment for myself then tomorrow at 3 pm then my name is Ali Khan"
  )
  assert.equal(booking.length, 1)
  assert.ok(booking[0].includes("Ali Khan"))
})

test("step-by-step live voice booking accumulates draft across spoken clauses and books when complete", () => {
  const mon = new Date(2026, 11, 7, 10, 0, 0)

  const p1 = parseLocalAutomationPlan("book an appointment for myself tomorrow at 4 pm", null, undefined, mon)
  assert.equal(p1.steps[0].type, "update_booking_draft")
  assert.equal(p1.steps[0].time, "16:00")

  const d1 = createInitialBookingDraft(undefined, mon)
  const m1 = mergeBookingDraft(d1, { date: p1.steps[0].date, time: p1.steps[0].time }, mon)
  assert.equal(m1.isReadyToBook, false)
  assert.deepEqual(m1.missingFields, ["name", "phone"])

  const p2 = parseLocalAutomationPlan("my name is Tariq Mahmood", m1.draft, undefined, mon)
  assert.equal(p2.steps[0].type, "update_booking_draft")
  assert.equal(p2.steps[0].name, "Tariq Mahmood")

  const m2 = mergeBookingDraft(m1.draft, { name: p2.steps[0].name }, mon)
  assert.deepEqual(m2.missingFields, ["phone"])

  const p3 = parseLocalAutomationPlan("my phone is 0312 555 6677 for sciatica", m2.draft, undefined, mon)
  assert.equal(p3.steps[0].type, "book_appointment")
  assert.equal(p3.steps[0].name, "Tariq Mahmood")
  assert.equal(p3.steps[0].phone, "0312 555 6677")
  assert.equal(p3.steps[0].time, "16:00")
  assert.ok(p3.steps[0].problem?.toLowerCase().includes("sciatica"))
})

test("parseLocalAutomationPlan handles Doctor and Patient system workflows", () => {
  const mon = new Date(2026, 11, 7, 10, 0, 0)

  // Patient workflows
  const slots = parseLocalAutomationPlan("check available time slots for tomorrow", null, undefined, mon)
  assert.equal(slots.steps[0].type, "check_available_slots")
  assert.equal(slots.steps[0].date, "2026-12-08")

  const myApts = parseLocalAutomationPlan("show my appointments", null, undefined, mon)
  assert.equal(myApts.steps[0].type, "list_my_appointments")

  const resched = parseLocalAutomationPlan("reschedule my appointment to friday at 3 pm", null, undefined, mon)
  assert.equal(resched.steps[0].type, "reschedule_appointment")
  assert.equal(resched.steps[0].time, "15:00")

  const cancel = parseLocalAutomationPlan("cancel my appointment", null, undefined, mon)
  assert.equal(cancel.steps[0].type, "cancel_appointment")

  // Doctor workflows
  const summary = parseLocalAutomationPlan("show clinic summary", null, undefined, mon, "doctor")
  assert.equal(summary.steps[0].type, "clinic_summary")

  const search = parseLocalAutomationPlan("find patient Bashir Khan", null, undefined, mon, "doctor")
  assert.equal(search.steps[0].type, "search_patients")
  assert.equal(search.steps[0].query, "Bashir Khan")

  const statusUpd = parseLocalAutomationPlan("mark Ahmed Khan appointment as completed", null, undefined, mon, "doctor")
  assert.equal(statusUpd.steps[0].type, "update_appointment_status")
  assert.equal(statusUpd.steps[0].status, "completed")

  const rx = parseLocalAutomationPlan(
    "write a prescription for Ahmed Khan: L4-L5 Gonstead adjustment and ice therapy",
    null,
    undefined,
    mon,
    "doctor"
  )
  assert.equal(rx.steps[0].type, "create_prescription")
  assert.equal(rx.steps[0].name, "Ahmed Khan")
  assert.ok(rx.steps[0].adjustments?.includes("L4-L5"))

  const pay = parseLocalAutomationPlan(
    "record cash payment of 3500 for Ahmed Khan",
    null,
    undefined,
    mon,
    "doctor"
  )
  assert.equal(pay.steps[0].type, "record_payment")
  assert.equal(pay.steps[0].amount, 3500)
  assert.equal(pay.steps[0].paymentMethod, "cash")
})

test("buildAutomationSystemPrompt embeds active role and live DOM context for smarter Groq planning", () => {
  const prompt = buildAutomationSystemPrompt(
    "2026-12-09",
    "2026-12-10",
    "/admin/dashboard",
    null,
    { name: "Dr. Bashir" },
    "doctor",
    {
      path: "/admin/dashboard",
      buttons: ["Add Patient", "Export CSV"],
      inputs: ["Search patients"],
      headings: ["Clinic Overview"],
    }
  )
  assert.ok(prompt.includes("Active Mode: DOCTOR"))
  assert.ok(prompt.includes("Add Patient"))
  assert.ok(prompt.includes("create_prescription"))
  assert.ok(prompt.includes("record_payment"))
})
