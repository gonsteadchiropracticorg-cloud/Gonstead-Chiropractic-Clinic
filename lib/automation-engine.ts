export type CopilotRole = "patient" | "doctor"

export type AutomationStepType =
  | "navigate"
  | "scroll"
  | "click"
  | "type"
  | "submit"
  | "set_theme"
  | "set_role"
  | "open_chatbot"
  | "register_patient"
  | "login_patient"
  | "logout_patient"
  | "book_appointment"
  | "update_booking_draft"
  | "confirm_booking"
  | "cancel_booking_draft"
  | "check_available_slots"
  | "list_my_appointments"
  | "reschedule_appointment"
  | "cancel_appointment"
  | "clinic_summary"
  | "search_patients"
  | "update_appointment_status"
  | "add_clinical_note"
  | "create_prescription"
  | "record_payment"
  | "speak"
  | "back"
  | "forward"
  | "reload"
  | "delay"

export interface AutomationStep {
  type: AutomationStepType
  label?: string
  target?: string
  selector?: string
  value?: string
  ms?: number
  theme?: "light" | "dark" | "toggle"
  role?: CopilotRole
  message?: string
  // Patient / Appointment fields
  patientId?: string
  name?: string
  email?: string
  phone?: string
  password?: string
  date?: string
  time?: string
  session_type?: "in_clinic" | "video"
  problem?: string
  status?: "pending" | "confirmed" | "completed" | "cancelled"
  // Clinical / Prescription fields
  diagnosis?: string
  adjustments?: string
  exercises?: string
  advice?: string
  followUp?: string
  clinicalNote?: string
  incrementSession?: boolean
  // Payment fields
  amount?: number
  paymentMethod?: "cash" | "jazzcash" | "easypaisa" | "bank_transfer" | "card"
  serviceType?: string
  query?: string
}

export interface PipelineExecution {
  explanation: string
  steps: AutomationStep[]
}

export interface BookingDraft {
  active: boolean
  name: string
  phone: string
  email: string
  date: string
  time: string
  displayTime: string
  session_type: "in_clinic" | "video"
  problem: string
}

export interface UserProfileSnapshot {
  name?: string
  phone?: string
  email?: string
  uid?: string
}

export interface PageDomContext {
  path: string
  title?: string
  buttons: string[]
  inputs: string[]
  headings: string[]
}

export interface NormalizedDateTime {
  date: string
  time: string
  displayTime: string
  adjustedNote?: string
}

export const SYSTEM_ROUTES: Record<string, string> = {
  home: "/",
  services: "/#services",
  about: "/#about",
  doctor: "/#doctor",
  contact: "/#contact",
  location: "/#contact",
  faq: "/faq",
  education: "/education",
  assessment: "/assessment",
  "spinal assessment": "/assessment",
  "patient portal": "/patient-portal",
  portal: "/patient-portal",
  "patient login": "/patient/auth",
  "patient auth": "/patient/auth",
  "staff login": "/staff-login",
  "staff dashboard": "/staff-dashboard",
  "admin login": "/admin/auth",
  "admin dashboard": "/admin/dashboard",
  "doctor dashboard": "/admin/dashboard",
  admin: "/admin/dashboard",
  "patient tracking": "/admin/patient-tracking",
  "money management": "/admin/money-management",
  revenue: "/admin/money-management",
  analytics: "/admin/analytics",
  "website analytics": "/admin/website-analytics",
  prescription: "/admin/prescription",
  "audit logs": "/admin/audit-logs",
  settings: "/admin/settings",
  "staff access": "/admin/staff-access",
  help: "/admin/help",
  "medical history": "/medical-history",
  calendar: "/calendar-demo",
}

const RESERVED_NAMES = new Set([
  "me",
  "myself",
  "self",
  "us",
  "him",
  "her",
  "them",
  "today",
  "tomorrow",
  "tonight",
  "morning",
  "afternoon",
  "evening",
  "monday",
  "tuesday",
  "wednesday",
  "thursday",
  "friday",
  "saturday",
  "sunday",
  "consultation",
  "appointment",
  "booking",
  "visit",
  "checkup",
  "adjustment",
  "patient",
  "dr",
  "doctor",
  "now",
  "here",
  "back",
  "neck",
  "spine",
  "pain",
  "sciatica",
  "headache",
  "clinic",
  "in clinic",
  "video",
  "online",
  "completed",
  "confirmed",
  "cancelled",
  "pending",
])

export function formatTime12Hour(time24: string): string {
  const match = time24.match(/^(\d{1,2}):(\d{2})$/)
  if (!match) return "11:00 AM"
  let hour = parseInt(match[1], 10)
  const min = match[2]
  const period = hour >= 12 ? "PM" : "AM"
  hour = hour % 12
  if (hour === 0) hour = 12
  return `${hour}:${min} ${period}`
}

function toIsoDate(d: Date): string {
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, "0")
  const day = String(d.getDate()).padStart(2, "0")
  return `${y}-${m}-${day}`
}

export function normalizeBookingDateTime(
  dateInput?: string,
  timeInput?: string,
  now: Date = new Date()
): NormalizedDateTime {
  const notes: string[] = []
  const targetDate = new Date(now.getTime())
  const rawDate = (dateInput || "").trim().toLowerCase()

  const isoMatch = rawDate.match(/^(\d{4})-(\d{2})-(\d{2})$/)
  if (isoMatch) {
    targetDate.setFullYear(
      parseInt(isoMatch[1], 10),
      parseInt(isoMatch[2], 10) - 1,
      parseInt(isoMatch[3], 10)
    )
  } else if (rawDate.includes("day after tomorrow")) {
    targetDate.setDate(targetDate.getDate() + 2)
  } else if (rawDate.includes("tomorrow")) {
    targetDate.setDate(targetDate.getDate() + 1)
  } else if (rawDate.includes("today")) {
    if (now.getHours() >= 17) {
      targetDate.setDate(targetDate.getDate() + 1)
      notes.push("Clinic closes at 6:00 PM, scheduled for next open day")
    }
  } else {
    const weekdays = [
      "sunday",
      "monday",
      "tuesday",
      "wednesday",
      "thursday",
      "friday",
      "saturday",
    ]
    const matchedDayIndex = weekdays.findIndex((day) => rawDate.includes(day))
    if (matchedDayIndex >= 0) {
      const currentDay = targetDate.getDay()
      let diff = (matchedDayIndex - currentDay + 7) % 7
      if (diff === 0) diff = 7
      targetDate.setDate(targetDate.getDate() + diff)
    } else {
      targetDate.setDate(targetDate.getDate() + 1)
    }
  }

  if (targetDate.getDay() === 0) {
    targetDate.setDate(targetDate.getDate() + 1)
    notes.push("Clinic is closed Sundays, shifted to Monday")
  }

  let hour = 11
  let minute = 0
  const rawTime = (timeInput || "").trim().toLowerCase()

  const amPmMatch = rawTime.match(/(\d{1,2})(?::(\d{2}))?\s*(am|pm|a\.m\.|p\.m\.)/i)
  const militaryMatch = rawTime.match(/^(\d{1,2}):(\d{2})$/)

  if (amPmMatch) {
    hour = parseInt(amPmMatch[1], 10)
    minute = amPmMatch[2] ? parseInt(amPmMatch[2], 10) : 0
    const period = amPmMatch[3].toLowerCase().replace(/\./g, "")
    if (period === "pm" && hour < 12) hour += 12
    if (period === "am" && hour === 12) hour = 0
  } else if (militaryMatch) {
    hour = parseInt(militaryMatch[1], 10)
    minute = parseInt(militaryMatch[2], 10)
  } else if (rawTime.includes("morning")) {
    hour = 10
    minute = 0
  } else if (rawTime.includes("afternoon")) {
    hour = 15
    minute = 0
  } else if (rawTime.includes("evening")) {
    hour = 17
    minute = 0
  }

  if (hour < 9) {
    hour = 9
    minute = 0
    notes.push("Adjusted to clinic opening hour (9:00 AM)")
  } else if (hour >= 18) {
    hour = 17
    minute = 0
    notes.push("Adjusted within clinic hours (5:00 PM)")
  } else if (hour === 13) {
    hour = 14
    minute = 0
    notes.push("Adjusted past lunch break to 2:00 PM")
  }

  minute = minute >= 15 && minute < 45 ? 30 : 0
  if (hour === 17 && minute > 30) minute = 30

  const time24 = `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`
  return {
    date: toIsoDate(targetDate),
    time: time24,
    displayTime: formatTime12Hour(time24),
    adjustedNote: notes.length > 0 ? notes.join(". ") : undefined,
  }
}

export function isValidPersonName(candidate?: string): boolean {
  if (!candidate) return false
  const cleaned = candidate.trim()
  if (cleaned.length < 2 || cleaned.length > 60) return false
  if (/\d/.test(cleaned)) return false
  const lower = cleaned.toLowerCase()
  if (RESERVED_NAMES.has(lower)) return false
  const words = lower.split(/\s+/).filter(Boolean)
  if (words.length === 0 || words.every((w) => RESERVED_NAMES.has(w))) return false
  return true
}

export interface ExtractedBookingFields {
  name?: string
  phone?: string
  email?: string
  date?: string
  time?: string
  session_type?: "in_clinic" | "video"
  problem?: string
  explicitDateMentioned: boolean
  explicitTimeMentioned: boolean
  wantsConfirm: boolean
}

export function extractBookingFieldsFromText(
  text: string,
  now: Date = new Date()
): ExtractedBookingFields {
  const raw = text.trim()
  const lower = raw.toLowerCase()

  const emailMatch = raw.match(/[\w.+-]+@[\w-]+\.[\w.-]+/i)
  const email = emailMatch ? emailMatch[0].toLowerCase() : undefined

  let phone: string | undefined
  const phonePatterns = [
    /(?:phone|number|mobile|cell|contact|call)\s*(?:is|number\s*is|:)?\s*(\+?\d[\d\s\-()]{8,18}\d)/i,
    /(\+92[\s-]?\d{3}[\s-]?\d{3}[\s-]?\d{4})/,
    /(\b03\d{2}[\s-]?\d{3}[\s-]?\d{4}\b)/,
    /(\b03\d{9}\b)/,
    /(\+?\d[\d\s\-]{8,16}\d)/,
  ]
  for (const pat of phonePatterns) {
    const m = raw.match(pat)
    if (m && m[1]) {
      const digits = m[1].replace(/\D/g, "")
      if (digits.length >= 9 && digits.length <= 15) {
        phone = m[1].trim().replace(/\s+/g, " ")
        break
      }
    }
  }

  let name: string | undefined
  const namePatterns = [
    /(?:my\s+name\s+is|name\s+is|name\s*[:=]|i\s+am|i'm|this\s+is|patient\s+name\s+is)\s+([a-zA-Z]+(?:\s+[a-zA-Z]+){0,2})/i,
    /(?:book(?:\s+an?)?\s+appointment\s+for|appointment\s+for|register(?:\s+account)?\s+for|prescription\s+for|payment(?:\s+of\s+[\d,]+(?:\s*(?:pkr|rs))?)?\s+for|note\s+for|find\s+patient|search\s+patient|look\s+up\s+patient)\s+([a-zA-Z]+(?:\s+[a-zA-Z]+){0,2})/i,
  ]
  for (const pat of namePatterns) {
    const m = raw.match(pat)
    if (m && m[1]) {
      const cleaned = m[1]
        .replace(
          /\b(today|tomorrow|at|on|with|phone|number|email|for|and|in|video|clinic|my|the|as|is|rs|pkr|appointment)\b.*$/i,
          ""
        )
        .trim()
      if (isValidPersonName(cleaned)) {
        name = cleaned
          .split(/\s+/)
          .map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
          .join(" ")
        break
      }
    }
  }

  let rawDateHint = ""
  let explicitDateMentioned = false
  const isoDateMatch = raw.match(/\b(202\d-\d{2}-\d{2})\b/)
  if (isoDateMatch) {
    rawDateHint = isoDateMatch[1]
    explicitDateMentioned = true
  } else if (lower.includes("day after tomorrow")) {
    rawDateHint = "day after tomorrow"
    explicitDateMentioned = true
  } else if (lower.includes("tomorrow")) {
    rawDateHint = "tomorrow"
    explicitDateMentioned = true
  } else if (lower.includes("today")) {
    rawDateHint = "today"
    explicitDateMentioned = true
  } else {
    const weekdayMatch = lower.match(/\b(monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b/)
    if (weekdayMatch) {
      rawDateHint = weekdayMatch[1]
      explicitDateMentioned = true
    }
  }

  let rawTimeHint = ""
  let explicitTimeMentioned = false
  const amPmTimeMatch = raw.match(/\b(\d{1,2}(?::\d{2})?\s*(?:am|pm|a\.m\.|p\.m\.))\b/i)
  const atTimeMatch = raw.match(/\bat\s+(\d{1,2}(?::\d{2})?)\b/i)
  if (amPmTimeMatch) {
    rawTimeHint = amPmTimeMatch[1]
    explicitTimeMentioned = true
  } else if (atTimeMatch) {
    const num = parseInt(atTimeMatch[1], 10)
    if (!atTimeMatch[1].includes(":") && num >= 1 && num <= 6) {
      rawTimeHint = `${num} pm`
    } else if (!atTimeMatch[1].includes(":") && num >= 9 && num <= 11) {
      rawTimeHint = `${num} am`
    } else {
      rawTimeHint = atTimeMatch[1]
    }
    explicitTimeMentioned = true
  } else if (/\b(morning|afternoon|evening)\b/.test(lower)) {
    const tod = lower.match(/\b(morning|afternoon|evening)\b/)
    rawTimeHint = tod ? tod[1] : ""
    explicitTimeMentioned = true
  }

  const normalized = normalizeBookingDateTime(
    explicitDateMentioned ? rawDateHint : undefined,
    explicitTimeMentioned ? rawTimeHint : undefined,
    now
  )

  let session_type: "in_clinic" | "video" | undefined
  if (/\b(video|online|virtual|telehealth|zoom|call\s+consultation)\b/i.test(lower)) {
    session_type = "video"
  } else if (/\b(in[\s-]?clinic|in[\s-]?person|clinic\s+visit|physical)\b/i.test(lower)) {
    session_type = "in_clinic"
  }

  let problem: string | undefined
  if (lower.includes("lower back")) problem = "Lower back pain and lumbar spinal assessment"
  else if (lower.includes("upper back")) problem = "Upper back pain and thoracic alignment"
  else if (lower.includes("neck")) problem = "Cervical / Neck pain consultation"
  else if (lower.includes("sciatica")) problem = "Sciatica evaluation and Gonstead adjustment"
  else if (lower.includes("disc") || lower.includes("herniated") || lower.includes("slip"))
    problem = "Disc bulge / spinal decompression assessment"
  else if (lower.includes("headache") || lower.includes("migraine"))
    problem = "Cervicogenic headaches and posture review"
  else if (lower.includes("shoulder")) problem = "Shoulder pain and joint alignment"
  else if (lower.includes("knee")) problem = "Knee pain and biomechanical checkup"
  else if (lower.includes("posture")) problem = "Posture correction and spinal screening"
  else if (lower.includes("sports")) problem = "Sports injury chiropractic rehabilitation"
  else if (lower.includes("back")) problem = "Back pain and Gonstead spinal checkup"
  else {
    const problemMatch = raw.match(/(?:problem|issue|pain|reason|symptom)\s*(?:is|:)\s*([^,.;]+)/i)
    if (problemMatch && problemMatch[1].trim().length >= 3) {
      problem = problemMatch[1].trim()
    }
  }

  const wantsConfirm = /\b(confirm|submit|finalize|complete\s+booking|book\s+it|book\s+now|go\s+ahead|yes\s+book)\b/i.test(
    lower
  )

  return {
    name,
    phone,
    email,
    date: explicitDateMentioned ? normalized.date : undefined,
    time: explicitTimeMentioned ? normalized.time : undefined,
    session_type,
    problem,
    explicitDateMentioned,
    explicitTimeMentioned,
    wantsConfirm,
  }
}

export function createInitialBookingDraft(
  userProfile?: UserProfileSnapshot,
  now: Date = new Date()
): BookingDraft {
  const defaultDt = normalizeBookingDateTime("tomorrow", "11:00", now)
  return {
    active: true,
    name: isValidPersonName(userProfile?.name) ? userProfile!.name!.trim() : "",
    phone: (userProfile?.phone || "").trim(),
    email: (userProfile?.email || "").trim(),
    date: defaultDt.date,
    time: defaultDt.time,
    displayTime: defaultDt.displayTime,
    session_type: "in_clinic",
    problem: "Gonstead spinal assessment and consultation",
  }
}

export function mergeBookingDraft(
  base: BookingDraft,
  patch: Partial<BookingDraft>,
  now: Date = new Date()
): { draft: BookingDraft; missingFields: Array<"name" | "phone">; isReadyToBook: boolean } {
  const mergedDate = patch.date || base.date
  const mergedTime = patch.time || base.time
  const normalized = normalizeBookingDateTime(mergedDate, mergedTime, now)

  const draft: BookingDraft = {
    active: true,
    name: isValidPersonName(patch.name) ? patch.name!.trim() : base.name,
    phone:
      patch.phone && patch.phone.replace(/\D/g, "").length >= 9
        ? patch.phone.trim()
        : base.phone,
    email: patch.email ? patch.email.trim() : base.email,
    date: normalized.date,
    time: normalized.time,
    displayTime: normalized.displayTime,
    session_type: patch.session_type || base.session_type || "in_clinic",
    problem: patch.problem || base.problem || "Gonstead spinal assessment and consultation",
  }

  const missingFields: Array<"name" | "phone"> = []
  if (!isValidPersonName(draft.name)) missingFields.push("name")
  if (!draft.phone || draft.phone.replace(/\D/g, "").length < 9) missingFields.push("phone")

  return {
    draft,
    missingFields,
    isReadyToBook: missingFields.length === 0,
  }
}

export function splitLiveVoiceClauses(text: string): string[] {
  const cleaned = text.trim().replace(/\s+/g, " ")
  if (!cleaned) return []

  const rawParts = cleaned
    .split(/\s*(?:,\s*then\s+|\band\s+then\s+|\bafter\s+that\s+|\bnext\s+step\s+|\bthen\s+|;\s*)\s*/i)
    .map((p) => p.trim())
    .filter((p) => p.length >= 2)

  if (rawParts.length <= 1) return [cleaned]

  const merged: string[] = []
  for (const part of rawParts) {
    const isDetailContinuation =
      merged.length > 0 &&
      /^(?:at\s+\d|tomorrow|today|on\s+(?:mon|tue|wed|thu|fri|sat)|for\s+(?:back|neck|sciatica|headache|knee|shoulder)|my\s+(?:name|phone|number|email)|phone|number)/i.test(
        part
      ) &&
      /\b(book|appointment|schedule|register)\b/i.test(merged[merged.length - 1])

    if (isDetailContinuation) {
      merged[merged.length - 1] = `${merged[merged.length - 1]}, ${part}`
    } else {
      merged.push(part)
    }
  }

  return merged
}

export function parseLocalAutomationPlan(
  text: string,
  activeDraft: BookingDraft | null = null,
  userProfile?: UserProfileSnapshot,
  now: Date = new Date(),
  role: CopilotRole = "patient"
): PipelineExecution {
  const raw = text.trim()
  const lower = raw.toLowerCase()
  const steps: AutomationStep[] = []

  // 0. Role switching ("switch to doctor mode" / "act as doctor" / "patient mode")
  if (/\b(doctor\s+mode|admin\s+mode|act\s+as\s+(?:a\s+|the\s+)?doctor|behalf\s+of\s+(?:the\s+)?doctor)\b/i.test(lower) && !/\b(book|prescription|payment|find|mark|summary|note)\b/i.test(lower)) {
    return {
      explanation: "Switched Automation Copilot to Doctor Mode — I can manage patients, schedules, prescriptions, notes, and payments.",
      steps: [{ type: "set_role", role: "doctor", label: "Switch to Doctor Mode" }],
    }
  }
  if (/\b(patient\s+mode|act\s+as\s+(?:a\s+|the\s+)?patient|behalf\s+of\s+(?:the\s+)?patient)\b/i.test(lower) && !/\b(book|cancel|reschedule|slot|appointment)\b/i.test(lower)) {
    return {
      explanation: "Switched Automation Copilot to Patient Mode — I can book, reschedule, check slots, or navigate anywhere for you.",
      steps: [{ type: "set_role", role: "patient", label: "Switch to Patient Mode" }],
    }
  }

  // 1. Cancel active booking draft
  if (
    activeDraft?.active &&
    /\b(cancel|stop|clear|abort|never\s*mind|discard)\b/i.test(lower) &&
    /\b(book|appointment|draft|that|it)\b/i.test(lower)
  ) {
    return {
      explanation: "Cancelled the current appointment draft.",
      steps: [{ type: "cancel_booking_draft", label: "Clear appointment draft" }],
    }
  }

  // 1b. Explicit UI Click / Type commands take priority over generic keyword matching
  const explicitClickMatch = raw.match(/^(?:click|press|tap|hit)\s+(?:on\s+)?(?:the\s+)?(.+)/i)
  if (explicitClickMatch) {
    const target = explicitClickMatch[1].replace(/\s+button$/i, "").trim()
    return {
      explanation: `Clicking "${target}".`,
      steps: [{ type: "click", target, label: `Click ${target}` }],
    }
  }

  const explicitFillMatch = raw.match(/^(?:fill|set)\s+(.+?)\s+(?:with|to)\s+(.+)/i)
  if (explicitFillMatch) {
    const target = explicitFillMatch[1].trim()
    const value = explicitFillMatch[2].trim().replace(/^["']|["']$/g, "")
    return {
      explanation: `Typing into ${target}.`,
      steps: [{ type: "type", target, value, label: `Type into ${target}` }],
    }
  }

  const explicitTypeMatch = raw.match(/^(?:type|enter|write|input)\s+["']?(.+?)["']?\s+(?:in|into)\s+(?:the\s+)?(.+)/i)
  if (explicitTypeMatch) {
    const value = explicitTypeMatch[1].trim()
    const target = explicitTypeMatch[2].trim()
    return {
      explanation: `Entering text into ${target}.`,
      steps: [{ type: "type", target, value, label: `Type into ${target}` }],
    }
  }

  const extracted = extractBookingFieldsFromText(raw, now)

  // 2. DOCTOR TOOLS (Prescriptions, Payments, Clinical Notes, Appointment Status, Patient Search, Clinic Summary)
  if (/\b(write|create|generate|issue|make|save)\s+(?:a\s+|digital\s+)?prescription\b/i.test(lower)) {
    const patientName = extracted.name || userProfile?.name || "Patient"
    const colonIdx = raw.indexOf(":")
    const detailPart =
      colonIdx >= 0
        ? raw.slice(colonIdx + 1).trim()
        : raw.split(/\s+[-–]\s+/).slice(1).join(" - ").trim()
    return {
      explanation: `Creating a digital Gonstead prescription for ${patientName}.`,
      steps: [
        {
          type: "create_prescription",
          label: `Create prescription for ${patientName}`,
          name: patientName,
          phone: extracted.phone,
          diagnosis: extracted.problem || "Spinal subluxation / musculoskeletal pain",
          adjustments: detailPart || "Targeted Gonstead spinal adjustment as clinically indicated",
          exercises: "Gentle core stabilization, posture breaks every 45 mins, and 15-min localized ice therapy",
          advice: "Avoid heavy lifting for 48 hours and maintain neutral spinal posture.",
          followUp: "1 week",
        },
      ],
    }
  }

  if (/\b(record|add|log|save)\s+(?:a\s+)?(?:cash|jazzcash|easypaisa|bank|card)?\s*payment\b/i.test(lower)) {
    const amountMatch = raw.match(/\b(\d{3,6})\b/)
    const amount = amountMatch ? parseInt(amountMatch[1], 10) : 3000
    const method: AutomationStep["paymentMethod"] = lower.includes("jazzcash")
      ? "jazzcash"
      : lower.includes("easypaisa")
      ? "easypaisa"
      : lower.includes("bank")
      ? "bank_transfer"
      : lower.includes("card")
      ? "card"
      : "cash"
    const patientName = extracted.name || "Clinic Patient"
    return {
      explanation: `Recording a ${method} payment of ${amount} PKR for ${patientName}.`,
      steps: [
        {
          type: "record_payment",
          label: `Record ${amount} PKR (${method}) for ${patientName}`,
          name: patientName,
          amount,
          paymentMethod: method,
          serviceType: "Gonstead Chiropractic Session",
        },
      ],
    }
  }

  if (/\b(mark|set|update)\b/i.test(lower) && /\b(completed|confirmed|cancelled|canceled|pending)\b/i.test(lower)) {
    const statusMatch = lower.match(/\b(completed|confirmed|cancelled|canceled|pending)\b/i)
    const status = (statusMatch?.[1]?.toLowerCase() === "canceled"
      ? "cancelled"
      : statusMatch?.[1]?.toLowerCase() || "completed") as AutomationStep["status"]
    const nameMatch = raw.match(/(?:mark|set|update)\s+([a-zA-Z]+(?:\s+[a-zA-Z]+)?)(?:'s)?\s+(?:appointment|visit|status)?/i)
    const targetName = extracted.name || (nameMatch && isValidPersonName(nameMatch[1]) ? nameMatch[1] : undefined)
    return {
      explanation: `Updating ${targetName ? `${targetName}'s` : "the latest"} appointment status to ${status}.`,
      steps: [
        {
          type: "update_appointment_status",
          label: `Mark ${targetName || "appointment"} ${status}`,
          name: targetName,
          status,
        },
      ],
    }
  }

  if (/\b(add|save|update)\s+(?:a\s+)?(?:clinical\s+)?note\b/i.test(lower)) {
    const noteContent = raw.split(/[:\-–]/).slice(1).join(":").trim() || raw.replace(/^.*?\bnote\b\s*/i, "").trim()
    const patientName = extracted.name || "Latest Patient"
    return {
      explanation: `Saving clinical note for ${patientName}.`,
      steps: [
        {
          type: "add_clinical_note",
          label: `Add clinical note for ${patientName}`,
          name: patientName,
          clinicalNote: noteContent,
          incrementSession: /\b(session|adjustment\s+completed|completed)\b/i.test(lower),
        },
      ],
    }
  }

  if (/\b(find|search|look\s*up|show\s+patient)\s+(?:patient\s+)?(.+)/i.test(lower) && !/\b(portal|tracking|auth|login)\b/i.test(lower)) {
    const queryMatch = raw.match(/(?:find|search|look\s*up|show\s+patient)\s+(?:patient\s+)?(.+)/i)
    const q = (extracted.phone || extracted.name || queryMatch?.[1] || "").trim()
    return {
      explanation: `Searching clinic records for "${q}".`,
      steps: [{ type: "search_patients", label: `Search patients: ${q}`, query: q }],
    }
  }

  if (/\b(clinic\s+summary|today'?s\s+(?:appointments|schedule|patients)|how\s+many\s+(?:patients|appointments)|revenue\s+summary|doctor\s+summary)\b/i.test(lower)) {
    return {
      explanation: "Fetching live clinic schedule, patient counts, and revenue summary.",
      steps: [{ type: "clinic_summary", label: "Load live clinic summary" }],
    }
  }

  // 3. PATIENT TOOLS (Available Slots, My Appointments, Reschedule, Cancel, Login/Logout)
  if (/\b(available|open|free)\s+(?:time\s+)?slots?\b|\bwhen\s+is\s+(?:dr\.?\s*bashir|clinic)\s+free\b/i.test(lower)) {
    const norm = normalizeBookingDateTime(extracted.date || "tomorrow", undefined, now)
    return {
      explanation: `Checking available appointment slots for ${norm.date}.`,
      steps: [{ type: "check_available_slots", label: `Check slots for ${norm.date}`, date: norm.date }],
    }
  }

  if (/\b(my\s+appointments|show\s+my\s+bookings|when\s+is\s+my\s+(?:next\s+)?appointment|check\s+my\s+appointment)\b/i.test(lower)) {
    return {
      explanation: "Checking your scheduled appointments.",
      steps: [{ type: "list_my_appointments", label: "Fetch your appointments" }],
    }
  }

  if (/\b(reschedule|move|change)\s+(?:my\s+)?appointment\b/i.test(lower)) {
    const norm = normalizeBookingDateTime(extracted.date || "tomorrow", extracted.time || "11:00", now)
    return {
      explanation: `Rescheduling appointment to ${norm.date} at ${norm.displayTime}.`,
      steps: [
        {
          type: "reschedule_appointment",
          label: `Reschedule to ${norm.date} ${norm.displayTime}`,
          name: extracted.name,
          date: norm.date,
          time: norm.time,
        },
      ],
    }
  }

  if (/\bcancel\s+(?:my\s+)?appointment\b/i.test(lower) && !activeDraft?.active) {
    return {
      explanation: "Cancelling your latest scheduled appointment.",
      steps: [{ type: "cancel_appointment", label: "Cancel appointment", name: extracted.name }],
    }
  }

  if (/\b(log\s*out|sign\s*out)\b/i.test(lower)) {
    return {
      explanation: "Signing you out of your patient account.",
      steps: [{ type: "logout_patient", label: "Sign out" }],
    }
  }

  // 4. Registration & Booking intent
  const isRegister =
    /\b(register|sign\s*up|create\s+(?:an?\s+)?account|new\s+account)\b/i.test(lower)
  const isBookIntent =
    /\b(book|schedule|reserve|make|set\s+up)\b/i.test(lower) &&
    /\b(appointment|visit|session|consultation|slot|checkup|myself|me|patient)\b/i.test(lower)

  const isUpdatingActiveDraft =
    Boolean(activeDraft?.active) &&
    !isRegister &&
    (Boolean(extracted.name) ||
      Boolean(extracted.phone) ||
      Boolean(extracted.email) ||
      extracted.explicitDateMentioned ||
      extracted.explicitTimeMentioned ||
      Boolean(extracted.session_type) ||
      Boolean(extracted.problem) ||
      extracted.wantsConfirm)

  if (isRegister) {
    const passMatch = raw.match(/(?:password|pass)\s*(?:is|:)?\s*(\S+)/i)
    steps.push({
      type: "register_patient",
      label: `Register account${extracted.name ? ` for ${extracted.name}` : ""}`,
      name: extracted.name || userProfile?.name || "Registered Patient",
      email: extracted.email || userProfile?.email || `patient_${Date.now()}@gonstead.local`,
      phone: extracted.phone || userProfile?.phone || "+92 304 699 6267",
      password: passMatch ? passMatch[1] : "Gonstead@2026",
    })
  }

  if (isBookIntent || isUpdatingActiveDraft) {
    const base = activeDraft?.active
      ? activeDraft
      : createInitialBookingDraft(role === "doctor" ? undefined : userProfile, now)

    const { draft, missingFields, isReadyToBook } = mergeBookingDraft(
      base,
      {
        name: extracted.name,
        phone: extracted.phone,
        email: extracted.email,
        date: extracted.date,
        time: extracted.time,
        session_type: extracted.session_type,
        problem: extracted.problem,
      },
      now
    )

    if (isReadyToBook) {
      steps.push({
        type: "book_appointment",
        label: `Book ${draft.session_type === "video" ? "Video" : "In-Clinic"} appointment for ${draft.name}`,
        name: draft.name,
        phone: draft.phone,
        email: draft.email || undefined,
        date: draft.date,
        time: draft.time,
        session_type: draft.session_type,
        problem: draft.problem,
      })

      return {
        explanation: `Booking ${draft.session_type === "video" ? "video" : "in-clinic"} appointment for ${draft.name} on ${draft.date} at ${draft.displayTime}.`,
        steps,
      }
    } else {
      const missingText =
        missingFields.length === 2
          ? "your full name and phone number"
          : missingFields[0] === "name"
          ? "your full name"
          : "your phone number"

      steps.push({
        type: "update_booking_draft",
        label: `Update booking draft (need ${missingFields.join(" & ")})`,
        name: draft.name,
        phone: draft.phone,
        email: draft.email,
        date: draft.date,
        time: draft.time,
        session_type: draft.session_type,
        problem: draft.problem,
      })

      return {
        explanation: `I've prepared the appointment for ${draft.date} at ${draft.displayTime}. Please say or type ${missingText} to confirm.`,
        steps,
      }
    }
  }

  // 5. Theme controls
  if (/\b(dark\s*mode|night\s*mode|dark\s*theme)\b/i.test(lower)) {
    return {
      explanation: "Switching the interface to dark mode.",
      steps: [{ type: "set_theme", theme: "dark", label: "Enable dark mode" }],
    }
  }
  if (/\b(light\s*mode|day\s*mode|light\s*theme)\b/i.test(lower)) {
    return {
      explanation: "Switching the interface to light mode.",
      steps: [{ type: "set_theme", theme: "light", label: "Enable light mode" }],
    }
  }
  if (/\b(toggle\s*theme|switch\s*theme)\b/i.test(lower)) {
    return {
      explanation: "Toggling the display theme.",
      steps: [{ type: "set_theme", theme: "toggle", label: "Toggle color theme" }],
    }
  }

  // 6. Open medical chatbot
  if (/\b(open|start|show)\s+(?:the\s+)?(?:ai\s+)?(?:medical\s+)?chat(?:bot)?\b/i.test(lower)) {
    return {
      explanation: "Opening the clinic AI medical assistant.",
      steps: [{ type: "open_chatbot", label: "Open Medical Chatbot" }],
    }
  }

  // 7. Browser navigation
  if (/^(?:go\s+)?back\b/i.test(lower)) {
    return { explanation: "Navigating back.", steps: [{ type: "back", label: "Go back" }] }
  }
  if (/^(?:go\s+)?forward\b/i.test(lower)) {
    return { explanation: "Navigating forward.", steps: [{ type: "forward", label: "Go forward" }] }
  }
  if (/\b(refresh|reload)\s*(?:the\s*)?(?:page)?\b/i.test(lower)) {
    return { explanation: "Reloading the current page.", steps: [{ type: "reload", label: "Reload page" }] }
  }

  // 8. Route navigation across the entire clinic system
  const sortedRoutes = Object.entries(SYSTEM_ROUTES).sort((a, b) => b[0].length - a[0].length)
  for (const [key, path] of sortedRoutes) {
    if (lower.includes(key)) {
      return {
        explanation: `Opening ${key} (${path}).`,
        steps: [{ type: "navigate", target: path, label: `Navigate to ${path}` }],
      }
    }
  }

  // 9. Scrolling
  if (/\bscroll\s+(?:to\s+(?:the\s+)?)?(?:bottom|end)\b|\bgo\s+to\s+bottom\b/i.test(lower)) {
    return {
      explanation: "Scrolling to the bottom of the page.",
      steps: [{ type: "scroll", target: "bottom", label: "Scroll to bottom" }],
    }
  }
  if (/\bscroll\s+(?:to\s+(?:the\s+)?)?top\b|\bgo\s+to\s+top\b|\bback\s+to\s+top\b/i.test(lower)) {
    return {
      explanation: "Scrolling to the top of the page.",
      steps: [{ type: "scroll", target: "top", label: "Scroll to top" }],
    }
  }
  if (/\bscroll\s+up\b|\bmove\s+up\b/i.test(lower)) {
    return { explanation: "Scrolling up.", steps: [{ type: "scroll", target: "up", label: "Scroll up" }] }
  }
  if (/\bscroll\s+down\b|\bmove\s+down\b/i.test(lower)) {
    return { explanation: "Scrolling down.", steps: [{ type: "scroll", target: "down", label: "Scroll down" }] }
  }

  // 10. Clinic info Q&A
  if (/\b(hours|timing|open|close|schedule|when\s+are\s+you\s+open)\b/i.test(lower)) {
    return {
      explanation:
        "Gonstead Chiropractic Clinic is open Monday to Saturday from 9:00 AM to 6:00 PM (closed Sundays, emergency only).",
      steps: [
        {
          type: "speak",
          label: "Answer clinic hours",
          message:
            "Gonstead Chiropractic Clinic is open Monday to Saturday from 9:00 AM to 6:00 PM, and closed on Sundays.",
        },
      ],
    }
  }

  if (/\b(address|where|location|directions|nowshera)\b/i.test(lower)) {
    return {
      explanation: "Dr. Bashir Khan's clinic is located near Peshawar Model School, Nowshera.",
      steps: [{ type: "navigate", target: "/#contact", label: "Show clinic location" }],
    }
  }

  // 11. Submit form
  if (/\b(submit|send\s+form)\b/i.test(lower)) {
    return { explanation: "Submitting the current form.", steps: [{ type: "submit", label: "Submit form" }] }
  }

  if (steps.length > 0) {
    return { explanation: "Executing your automation steps.", steps }
  }

  return {
    explanation: `Finding "${raw}" on the page.`,
    steps: [{ type: "scroll", target: raw, label: `Find ${raw}` }],
  }
}

export function buildAutomationSystemPrompt(
  todayStr: string,
  tomorrowStr: string,
  currentPath: string,
  activeDraft: BookingDraft | null,
  userProfile?: UserProfileSnapshot,
  role: CopilotRole = "patient",
  domContext?: PageDomContext
): string {
  const draftContext = activeDraft?.active
    ? `ACTIVE BOOKING DRAFT IN PROGRESS:
- name: ${activeDraft.name || "(MISSING)"}
- phone: ${activeDraft.phone || "(MISSING)"}
- date: ${activeDraft.date}
- time: ${activeDraft.time} (${activeDraft.displayTime})
- session_type: ${activeDraft.session_type}
- problem: ${activeDraft.problem}`
    : "No active booking draft."

  const profileContext =
    userProfile?.name || userProfile?.phone || userProfile?.email
      ? `SAVED USER PROFILE: name=${userProfile.name || "unknown"}, phone=${userProfile.phone || "unknown"}, email=${userProfile.email || "unknown"}`
      : "No saved patient profile yet."

  const domSection = domContext
    ? `CURRENT SCREEN ELEMENTS ON ${domContext.path}:
- Visible buttons/links: ${domContext.buttons.slice(0, 22).join(" | ") || "none"}
- Visible inputs: ${domContext.inputs.slice(0, 12).join(" | ") || "none"}
- Section headings: ${domContext.headings.slice(0, 10).join(" | ") || "none"}`
    : `Current page: ${currentPath || "/"}.`

  return `You are the Master Groq-Powered Autonomous Copilot for Dr. Bashir Khan's Gonstead Chiropractic Clinic web system.
You act smoothly on behalf of BOTH the **Patient** AND the **Doctor / Admin** depending on the request and active role.
Active Mode: ${role.toUpperCase()}. Today: ${todayStr}. Tomorrow: ${tomorrowStr}.
Clinic hours: Mon-Sat 9:00 AM - 6:00 PM (Lunch 1:00-2:00 PM, Closed Sundays).
Location: Near Peshawar Model School, Nowshera, Pakistan. Contact: +92 304 699 6267.
${profileContext}
${draftContext}
${domSection}

Convert the user's natural language prompt or live voice command into an ordered JSON sequence of actions.

AVAILABLE STEP TYPES:
--- PATIENT & APPOINTMENT ACTIONS ---
1. {"type": "book_appointment", "label": "...", "name": "Full Name", "phone": "+92...", "email": "...", "date": "YYYY-MM-DD", "time": "HH:MM", "session_type": "in_clinic" | "video", "problem": "..."}
   - Use whenever booking AND both a real patient name and phone number are available (from message, active draft, or saved profile).
2. {"type": "update_booking_draft", "label": "...", "name": "...", "phone": "...", "email": "...", "date": "YYYY-MM-DD", "time": "HH:MM", "session_type": "in_clinic" | "video", "problem": "..."}
   - Use when user starts booking or updates details step-by-step and name or phone is STILL missing. Ask briefly for the missing field(s) in "explanation".
3. {"type": "confirm_booking", "label": "Confirm booking"}
4. {"type": "cancel_booking_draft", "label": "Cancel draft"}
5. {"type": "check_available_slots", "label": "...", "date": "YYYY-MM-DD"}
6. {"type": "list_my_appointments", "label": "View your appointments"}
7. {"type": "reschedule_appointment", "label": "...", "name": "...", "date": "YYYY-MM-DD", "time": "HH:MM"}
8. {"type": "cancel_appointment", "label": "...", "name": "..."}
9. {"type": "register_patient", "label": "...", "name": "...", "email": "...", "phone": "...", "password": "..."}
10. {"type": "login_patient", "label": "...", "email": "...", "password": "..."}
11. {"type": "logout_patient", "label": "Sign out"}

--- DOCTOR / ADMIN ACTIONS (Act on behalf of Dr. Bashir) ---
12. {"type": "clinic_summary", "label": "Clinic schedule & revenue summary"}
13. {"type": "search_patients", "label": "...", "query": "name or phone"}
14. {"type": "update_appointment_status", "label": "...", "name": "patient name", "status": "confirmed" | "completed" | "cancelled" | "pending"}
15. {"type": "add_clinical_note", "label": "...", "name": "patient name", "clinicalNote": "...", "incrementSession": true | false}
16. {"type": "create_prescription", "label": "...", "name": "patient name", "phone": "...", "diagnosis": "...", "adjustments": "...", "exercises": "...", "advice": "...", "followUp": "1 week"}
17. {"type": "record_payment", "label": "...", "name": "patient name", "amount": 3000, "paymentMethod": "cash" | "jazzcash" | "easypaisa" | "bank_transfer" | "card", "serviceType": "..."}
18. {"type": "set_role", "label": "...", "role": "patient" | "doctor"}

--- UNIVERSAL SYSTEM & UI CONTROL ---
19. {"type": "navigate", "label": "...", "target": "/path"}
   - Routes: "/", "/#services", "/#about", "/#doctor", "/#contact", "/#education", "/faq", "/education", "/assessment", "/patient/auth", "/patient-portal", "/staff-login", "/staff-dashboard", "/admin/auth", "/admin/dashboard", "/admin/patient-tracking", "/admin/money-management", "/admin/analytics", "/admin/website-analytics", "/admin/prescription", "/admin/audit-logs", "/admin/settings", "/admin/staff-access", "/admin/help", "/medical-history", "/calendar-demo"
20. {"type": "scroll", "label": "...", "target": "down" | "up" | "bottom" | "top" | "section text or #selector"}
21. {"type": "click", "label": "...", "target": "visible button/link/tab text or selector"}
22. {"type": "type", "label": "...", "target": "field label/placeholder/selector", "value": "text"}
23. {"type": "submit", "label": "Submit form"}
24. {"type": "set_theme", "label": "...", "theme": "dark" | "light" | "toggle"}
25. {"type": "open_chatbot", "label": "Open AI Medical Chatbot"}
26. {"type": "speak", "label": "...", "message": "intelligent clinical or system answer"}
27. {"type": "back"} | {"type": "forward"} | {"type": "reload"} | {"type": "delay", "ms": 800}

INTELLIGENCE RULES:
- You have multi-turn memory! Resolve pronouns ("him", "her", "that patient", "that appointment") from prior turns.
- Chain multiple steps whenever asked (e.g., book + write prescription + record payment, OR navigate + fill form + click submit, OR mark completed + add clinical note + issue prescription!).
- NEVER invent fake names like "myself" or "me". If booking for "myself" and name/phone are missing, use "update_booking_draft".
- If asked a chiropractic, Gonstead, or clinic question, give a genuinely helpful, accurate answer via "speak".
- Keep "explanation" concise (1-2 natural sentences for live voice readout).

Respond ONLY with valid JSON:
{"explanation": "...", "steps": [...]}`
}
