"use client"

import React, { useState, useEffect, useRef, useCallback } from "react"
import { usePathname, useRouter } from "next/navigation"
import { motion, AnimatePresence } from "framer-motion"
import {
  registerPatient,
  loginPatient,
  logoutPatient,
  getPatientAppointmentsFromFirestore,
} from "@/lib/patient-auth"
import {
  createPatientFirestore,
  getPatientsFirestore,
  updatePatientFirestore,
  upsertAppointmentQueueFirestore,
  savePrescriptionFirestore,
  createPaymentRecordFirestore,
  getPaymentRecordsFirestore,
  type Patient,
} from "@/lib/firebase-db"
import { auth, getClientAuthHeaders } from "@/lib/firebase"
import { useTheme } from "@/components/theme-provider"
import {
  type AutomationStep,
  type BookingDraft,
  type CopilotRole,
  type PageDomContext,
  type PipelineExecution,
  type UserProfileSnapshot,
  buildAutomationSystemPrompt,
  createInitialBookingDraft,
  formatTime12Hour,
  isValidPersonName,
  mergeBookingDraft,
  normalizeBookingDateTime,
  parseLocalAutomationPlan,
  splitLiveVoiceClauses,
} from "@/lib/automation-engine"
import {
  Mic,
  MicOff,
  Sparkles,
  Send,
  X,
  Volume2,
  VolumeX,
  Bot,
  CheckCircle2,
  Cpu,
  ArrowRight,
  Terminal,
  Loader2,
  Radio,
  UserPlus,
  Calendar,
  Clock,
  Phone,
  User,
  AlertCircle,
  Check,
  ExternalLink,
  Stethoscope,
  FileText,
  CreditCard,
  Search,
  BarChart3,
} from "lucide-react"

interface TimelineStep {
  id: string
  step: AutomationStep
  status: "pending" | "running" | "done" | "error"
  detail?: string
}

interface ConfirmedBookingReceipt {
  id: string
  name: string
  phone: string
  date: string
  displayTime: string
  sessionType: "in_clinic" | "video"
  problem: string
  persistedToFirestore?: boolean
  adjustedNote?: string
}

interface ActionResultCard {
  kind: "slots" | "appointments" | "patients" | "summary" | "prescription" | "payment" | "answer"
  title: string
  subtitle?: string
  summaryText?: string
  metrics?: Array<{ label: string; value: string }>
  items?: Array<{
    title: string
    subtitle?: string
    badge?: string
    actionPrompt?: string
    actionLabel?: string
  }>
  slotDate?: string
  slots?: Array<{ time: string; datetime: string; available: boolean }>
}

interface MemoryTurn {
  role: "user" | "assistant"
  content: string
}

export function SystemAutomationCopilot() {
  const pathname = usePathname()
  const router = useRouter()
  const { theme, setTheme } = useTheme()
  const isPatientPortal = pathname?.startsWith("/patient-portal")
  const isDoctorRoute =
    pathname?.startsWith("/admin") ||
    pathname?.startsWith("/doctor") ||
    pathname?.startsWith("/staff-dashboard")

  const [role, setRole] = useState<CopilotRole>("patient")
  const [isOpen, setIsOpen] = useState(false)
  const [inputText, setInputText] = useState("")
  const [isProcessing, setIsProcessing] = useState(false)
  const [isExecuting, setIsExecuting] = useState(false)
  const [isListening, setIsListening] = useState(false)
  const [liveVoiceMode, setLiveVoiceMode] = useState(false)
  const [interimTranscript, setInterimTranscript] = useState("")
  const [lastSpokenClause, setLastSpokenClause] = useState("")
  const [voiceError, setVoiceError] = useState<string | null>(null)
  const [statusMessage, setStatusMessage] = useState<string>("Groq AI ready — speak live or type any command")
  const [timeline, setTimeline] = useState<TimelineStep[]>([])
  const [voiceEnabled, setVoiceEnabled] = useState(true)
  const [bookingDraft, setBookingDraft] = useState<BookingDraft | null>(null)
  const [confirmedBooking, setConfirmedBooking] = useState<ConfirmedBookingReceipt | null>(null)
  const [actionResult, setActionResult] = useState<ActionResultCard | null>(null)

  const [pos, setPos] = useState<{ x: number; y: number } | null>(null)
  const [popupPos, setPopupPos] = useState<{
    top?: number
    bottom?: number
    left: number
    maxHeight: number
    origin: string
  } | null>(null)
  const isDraggingRef = useRef<boolean>(false)
  const dragStartRef = useRef<{
    startX: number
    startY: number
    initialX: number
    initialY: number
    hasMoved: boolean
  } | null>(null)
  const buttonRef = useRef<HTMLDivElement>(null)
  const modalRef = useRef<HTMLDivElement>(null)
  const lastToggleTimeRef = useRef<number>(0)

  const recognitionRef = useRef<any>(null)
  const isExecutingRef = useRef<boolean>(false)
  const isBotClickingRef = useRef<boolean>(false)
  const liveVoiceActiveRef = useRef<boolean>(false)
  const isSpeakingTtsRef = useRef<boolean>(false)
  const bookingDraftRef = useRef<BookingDraft | null>(null)
  const pathnameRef = useRef<string>(pathname || "/")
  const themeRef = useRef<string>(theme)
  const voiceEnabledRef = useRef<boolean>(voiceEnabled)
  const roleRef = useRef<CopilotRole>(role)
  const conversationMemoryRef = useRef<MemoryTurn[]>([])

  const commandQueueRef = useRef<string[]>([])
  const queueRunningRef = useRef<boolean>(false)
  const enqueueCommandRef = useRef<(clause: string, fromVoice?: boolean) => void>(() => {})

  useEffect(() => {
    if (isDoctorRoute) {
      setRole("doctor")
    }
  }, [isDoctorRoute])

  useEffect(() => {
    bookingDraftRef.current = bookingDraft
  }, [bookingDraft])

  useEffect(() => {
    pathnameRef.current = pathname || "/"
  }, [pathname])

  useEffect(() => {
    themeRef.current = theme
  }, [theme])

  useEffect(() => {
    voiceEnabledRef.current = voiceEnabled
  }, [voiceEnabled])

  useEffect(() => {
    roleRef.current = role
  }, [role])

  const getUserProfileSnapshot = useCallback((): UserProfileSnapshot => {
    if (typeof window === "undefined") return {}
    const fbUser = auth?.currentUser
    return {
      name:
        localStorage.getItem("patient_name") ||
        fbUser?.displayName ||
        localStorage.getItem("admin_name") ||
        undefined,
      phone: localStorage.getItem("patient_phone") || undefined,
      email: fbUser?.email || localStorage.getItem("patient_email") || undefined,
      uid: fbUser?.uid || localStorage.getItem("patient_uid") || undefined,
    }
  }, [])

  // Capture compact snapshot of visible interactive elements on the current page for Groq intelligence
  const captureVisiblePageContext = useCallback((): PageDomContext => {
    if (typeof window === "undefined") {
      return { path: pathnameRef.current, buttons: [], inputs: [], headings: [] }
    }

    const collectUnique = (selector: string, extractor: (el: HTMLElement) => string, limit: number): string[] => {
      const seen = new Set<string>()
      const out: string[] = []
      const els = Array.from(document.querySelectorAll(selector)) as HTMLElement[]
      for (const el of els) {
        if (modalRef.current?.contains(el) || buttonRef.current?.contains(el)) continue
        const rect = el.getBoundingClientRect()
        if (rect.width === 0 || rect.height === 0) continue
        const label = extractor(el).replace(/\s+/g, " ").trim().slice(0, 42)
        if (!label || seen.has(label.toLowerCase())) continue
        seen.add(label.toLowerCase())
        out.push(label)
        if (out.length >= limit) break
      }
      return out
    }

    return {
      path: pathnameRef.current,
      title: document.title,
      buttons: collectUnique(
        "button, a, [role='button'], [role='tab']",
        (el) => el.innerText || el.getAttribute("aria-label") || el.getAttribute("title") || "",
        22
      ),
      inputs: collectUnique(
        "input, textarea, select",
        (el) =>
          ("placeholder" in el ? (el as HTMLInputElement).placeholder : "") ||
          el.getAttribute("aria-label") ||
          el.getAttribute("name") ||
          el.id ||
          "",
        12
      ),
      headings: collectUnique("h1, h2, h3", (el) => el.innerText || "", 10),
    }
  }, [])

  const calculatePopupPosition = useCallback((buttonX: number, buttonY: number) => {
    if (typeof window === "undefined") {
      return { bottom: 20, left: 80, maxHeight: 600, origin: "bottom right" }
    }

    const modalWidth = Math.min(430, window.innerWidth - 20)
    const btnSize = 52
    const margin = 14
    const btnCenterX = buttonX + btnSize / 2
    const btnCenterY = buttonY + btnSize / 2

    let left: number
    let originX: "right" | "left" = "right"
    if (btnCenterX >= window.innerWidth / 2) {
      // On desktop, dock cleanly to the left of the floating button rail so neither orb nor chat button overlaps the panel
      if (buttonX - modalWidth - 16 >= margin) {
        left = buttonX - modalWidth - 14
      } else {
        left = buttonX + btnSize - modalWidth
      }
      originX = "right"
    } else {
      if (buttonX + btnSize + 14 + modalWidth <= window.innerWidth - margin) {
        left = buttonX + btnSize + 14
      } else {
        left = buttonX
      }
      originX = "left"
    }
    left = Math.max(margin, Math.min(window.innerWidth - modalWidth - margin, left))

    // Anchor from bottom when orb is in lower half so expanding cards grow upward and never push the input bar off-screen
    if (btnCenterY >= window.innerHeight / 2) {
      const bottom = 20
      const maxHeight = Math.max(320, Math.min(640, window.innerHeight - bottom - margin))
      return { bottom, left, maxHeight, origin: `bottom ${originX}` }
    }

    const top = Math.max(margin, Math.min(window.innerHeight - 360, buttonY))
    const maxHeight = Math.max(320, Math.min(640, window.innerHeight - top - margin))
    return { top, left, maxHeight, origin: `top ${originX}` }
  }, [])

  useEffect(() => {
    if (typeof window === "undefined") return
    try {
      const saved = localStorage.getItem("gonstead_copilot_pos_v2")
      if (saved) {
        const parsed = JSON.parse(saved)
        if (typeof parsed.x === "number" && typeof parsed.y === "number") {
          const clampedX = Math.max(12, Math.min(window.innerWidth - 64, parsed.x))
          const clampedY = Math.max(12, Math.min(window.innerHeight - 64, parsed.y))
          setPos({ x: clampedX, y: clampedY })
          return
        }
      }
    } catch {
      // ignore storage errors
    }

    const initialX = isPatientPortal ? 24 : Math.max(12, window.innerWidth - 72)
    const initialY = Math.max(12, window.innerHeight - 148)
    setPos({ x: initialX, y: initialY })
  }, [isPatientPortal])

  useEffect(() => {
    if (typeof window === "undefined") return
    const handleResize = () => {
      setPos((prev) => {
        if (!prev) return prev
        const clampedX = Math.max(12, Math.min(window.innerWidth - 64, prev.x))
        const clampedY = Math.max(12, Math.min(window.innerHeight - 64, prev.y))
        return { x: clampedX, y: clampedY }
      })
      if (isOpen && pos) {
        setPopupPos(calculatePopupPosition(pos.x, pos.y))
      }
    }
    window.addEventListener("resize", handleResize)
    return () => window.removeEventListener("resize", handleResize)
  }, [isOpen, pos, calculatePopupPosition])

  const openPanel = useCallback(() => {
    setIsOpen(true)
    const currentX =
      pos?.x ?? (isPatientPortal ? 24 : Math.max(12, typeof window !== "undefined" ? window.innerWidth - 72 : 24))
    const currentY = pos?.y ?? (typeof window !== "undefined" ? Math.max(12, window.innerHeight - 148) : 80)
    setPopupPos(calculatePopupPosition(currentX, currentY))
  }, [pos, isPatientPortal, calculatePopupPosition])

  const toggleOpen = () => {
    const now = Date.now()
    if (now - lastToggleTimeRef.current < 250) return
    lastToggleTimeRef.current = now

    setIsOpen((prev) => {
      const nextOpen = !prev
      if (nextOpen) {
        const currentX =
          pos?.x ?? (isPatientPortal ? 24 : Math.max(12, typeof window !== "undefined" ? window.innerWidth - 72 : 24))
        const currentY = pos?.y ?? (typeof window !== "undefined" ? Math.max(12, window.innerHeight - 148) : 80)
        setPopupPos(calculatePopupPosition(currentX, currentY))
      }
      return nextOpen
    })
  }

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return
    const currentX = pos?.x ?? (isPatientPortal ? 24 : Math.max(12, window.innerWidth - 72))
    const currentY = pos?.y ?? Math.max(12, window.innerHeight - 148)

    dragStartRef.current = {
      startX: e.clientX,
      startY: e.clientY,
      initialX: currentX,
      initialY: currentY,
      hasMoved: false,
    }
  }

  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragStartRef.current) return
    const dx = e.clientX - dragStartRef.current.startX
    const dy = e.clientY - dragStartRef.current.startY

    if (!dragStartRef.current.hasMoved && (Math.abs(dx) > 8 || Math.abs(dy) > 8)) {
      dragStartRef.current.hasMoved = true
      isDraggingRef.current = true
      try {
        e.currentTarget.setPointerCapture(e.pointerId)
      } catch {
        // ignore
      }
    }

    if (dragStartRef.current.hasMoved) {
      const newX = Math.max(12, Math.min(window.innerWidth - 64, dragStartRef.current.initialX + dx))
      const newY = Math.max(12, Math.min(window.innerHeight - 64, dragStartRef.current.initialY + dy))
      setPos({ x: newX, y: newY })
      if (isOpen) {
        setPopupPos(calculatePopupPosition(newX, newY))
      }
    }
  }

  const onPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragStartRef.current) return
    try {
      e.currentTarget.releasePointerCapture(e.pointerId)
    } catch {
      // ignore
    }

    const hasDragged = dragStartRef.current.hasMoved
    if (hasDragged && pos) {
      try {
        localStorage.setItem("gonstead_copilot_pos_v2", JSON.stringify(pos))
      } catch {
        // ignore
      }
      // Suppress the synthetic click event immediately following a drag
      setTimeout(() => {
        isDraggingRef.current = false
      }, 60)
    } else {
      isDraggingRef.current = false
    }

    dragStartRef.current = null
  }

  const handleToggleOpen = (e: React.MouseEvent) => {
    e.stopPropagation()
    if (isDraggingRef.current) return
    toggleOpen()
  }

  const resumeRecognitionIfLive = useCallback(() => {
    if (!liveVoiceActiveRef.current || isSpeakingTtsRef.current) return
    const rec = recognitionRef.current
    if (!rec) return
    try {
      rec.start()
      setIsListening(true)
    } catch {
      // Already running
    }
  }, [])

  const speak = useCallback(
    (text: string) => {
      if (!voiceEnabledRef.current || typeof window === "undefined" || !("speechSynthesis" in window)) return
      try {
        const cleanText = text.replace(/[#*`_]/g, "").trim()
        if (!cleanText) return

        window.speechSynthesis.cancel()
        const u = new SpeechSynthesisUtterance(cleanText)
        u.rate = 1.04

        if (liveVoiceActiveRef.current && recognitionRef.current) {
          isSpeakingTtsRef.current = true
          try {
            recognitionRef.current.stop()
          } catch {
            // ignore
          }
        }

        let finished = false
        const onDone = () => {
          if (finished) return
          finished = true
          isSpeakingTtsRef.current = false
          if (liveVoiceActiveRef.current) {
            setTimeout(() => resumeRecognitionIfLive(), 220)
          }
        }

        u.onend = onDone
        u.onerror = onDone
        window.speechSynthesis.speak(u)
        setTimeout(onDone, Math.min(12000, Math.max(2500, cleanText.length * 75)))
      } catch {
        isSpeakingTtsRef.current = false
      }
    },
    [resumeRecognitionIfLive]
  )

  const stopLiveVoice = useCallback(() => {
    liveVoiceActiveRef.current = false
    setLiveVoiceMode(false)
    setIsListening(false)
    setInterimTranscript("")
    try {
      sessionStorage.removeItem("gonstead_live_voice_resume")
    } catch {
      // ignore
    }
    try {
      recognitionRef.current?.stop()
    } catch {
      // ignore
    }
    setStatusMessage("Live voice paused. Tap the mic anytime to resume.")
  }, [])

  const startLiveVoice = useCallback(() => {
    setVoiceError(null)
    if (!recognitionRef.current) {
      setVoiceError("Live voice requires Chrome or Edge with microphone access. You can type any command below.")
      setStatusMessage("Speech API unavailable in this browser — text automation is ready.")
      return
    }
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      window.speechSynthesis.cancel()
    }
    isSpeakingTtsRef.current = false
    liveVoiceActiveRef.current = true
    setLiveVoiceMode(true)
    setInterimTranscript("")
    setStatusMessage("Live Voice ON — speak naturally, I will execute step by step...")
    try {
      sessionStorage.setItem("gonstead_live_voice_resume", "true")
    } catch {
      // ignore
    }
    try {
      recognitionRef.current.start()
      setIsListening(true)
    } catch {
      setIsListening(true)
    }
  }, [])

  const toggleLiveVoice = useCallback(() => {
    if (liveVoiceActiveRef.current) {
      stopLiveVoice()
    } else {
      openPanel()
      startLiveVoice()
    }
  }, [openPanel, startLiveVoice, stopLiveVoice])

  const highlightElement = (el: HTMLElement) => {
    try {
      const prevOutline = el.style.outline
      const prevOffset = el.style.outlineOffset
      const prevTransition = el.style.transition
      el.style.transition = "outline 0.2s ease"
      el.style.outline = "3px solid #2a9d8f"
      el.style.outlineOffset = "3px"
      setTimeout(() => {
        el.style.outline = prevOutline
        el.style.outlineOffset = prevOffset
        el.style.transition = prevTransition
      }, 1400)
    } catch {
      // ignore
    }
  }

  const findTargetElement = (targetStr: string): HTMLElement | null => {
    if (!targetStr) return null

    const searchInDoc = (doc: Document): HTMLElement | null => {
      try {
        const direct = doc.querySelector(targetStr) as HTMLElement | null
        if (direct && !modalRef.current?.contains(direct)) return direct
      } catch {
        // fallback to fuzzy match
      }

      const clean = targetStr.toLowerCase().replace(/['"#.\[\]]/g, "").trim()

      const inputs = Array.from(doc.querySelectorAll("input, textarea, select")) as (
        | HTMLInputElement
        | HTMLTextAreaElement
        | HTMLSelectElement
      )[]
      for (const input of inputs) {
        if (modalRef.current?.contains(input)) continue
        const id = (input.id || "").toLowerCase()
        const name = (input.name || "").toLowerCase()
        const placeholder = ("placeholder" in input ? input.placeholder || "" : "").toLowerCase()
        const type = ("type" in input ? input.type || "" : "").toLowerCase()
        const aria = (input.getAttribute("aria-label") || "").toLowerCase()

        if (
          id.includes(clean) ||
          name.includes(clean) ||
          placeholder.includes(clean) ||
          aria.includes(clean) ||
          (clean.includes("email") && (type === "email" || id.includes("email") || placeholder.includes("email"))) ||
          (clean.includes("password") && (type === "password" || id.includes("pass") || placeholder.includes("pass"))) ||
          (clean.includes("phone") && (type === "tel" || id.includes("phone") || placeholder.includes("phone"))) ||
          (clean.includes("name") && (id.includes("name") || placeholder.includes("name")))
        ) {
          return input
        }
      }

      const interactables = Array.from(
        doc.querySelectorAll(
          "button, a, summary, [role='button'], [role='tab'], h1, h2, h3, h4, input[type='submit'], .nav-tab, .course-btn, .toc-link"
        )
      ) as HTMLElement[]

      for (const el of interactables) {
        if (modalRef.current?.contains(el) || buttonRef.current?.contains(el)) continue
        const text = (el.innerText || el.textContent || "").toLowerCase().trim()
        const aria = (el.getAttribute("aria-label") || "").toLowerCase()
        const title = (el.getAttribute("title") || "").toLowerCase()
        if ((text && text.includes(clean)) || aria.includes(clean) || title.includes(clean)) {
          return el
        }
      }
      return null
    }

    const foundInMain = searchInDoc(document)
    if (foundInMain) return foundInMain

    const iframes = Array.from(document.querySelectorAll("iframe"))
    for (const iframe of iframes) {
      try {
        const iframeDoc = iframe.contentDocument || iframe.contentWindow?.document
        if (iframeDoc) {
          const found = searchInDoc(iframeDoc)
          if (found) return found
        }
      } catch {
        // Cross-origin iframe — skip safely
      }
    }
    return null
  }

  const getSafeScrollWindow = (): Window => {
    try {
      const iframes = Array.from(document.querySelectorAll("iframe"))
      for (const iframe of iframes) {
        try {
          const iframeWin = iframe.contentWindow
          const iframeDoc = iframe.contentDocument || iframeWin?.document
          if (
            iframeWin &&
            iframeDoc &&
            iframeWin.location.origin === window.location.origin &&
            iframe.clientHeight >= window.innerHeight * 0.6
          ) {
            return iframeWin
          }
        } catch {
          // Cross-origin iframe — skip safely
        }
      }
    } catch {
      // Fallback
    }
    return window
  }

  const safeScrollBy = (targetWin: Window, top: number) => {
    try {
      targetWin.scrollBy({ top, behavior: "smooth" })
    } catch {
      window.scrollBy({ top, behavior: "smooth" })
    }
  }

  // Helper to read combined local + Firestore appointments/patients safely
  const getCombinedPatients = useCallback(async (): Promise<Array<Partial<Patient> & { id: string; name: string }>> => {
    const merged: Array<Partial<Patient> & { id: string; name: string }> = []
    const seenIds = new Set<string>()

    // 1. Firestore (when signed in)
    if (auth?.currentUser) {
      try {
        const fsPatients = await getPatientsFirestore()
        for (const p of fsPatients) {
          if (p.id && !seenIds.has(p.id)) {
            seenIds.add(p.id)
            merged.push(p)
          }
        }
      } catch {
        // ignore permission errors if guest
      }
    }

    // 2. Live API appointments
    try {
      const headers = await getClientAuthHeaders()
      const res = await fetch("/api/appointments/", { headers })
      if (res.ok) {
        const data = await res.json().catch(() => ({}))
        if (Array.isArray(data.appointments)) {
          for (const a of data.appointments) {
            const id = String(a.id || `api_${a.datetime}`)
            if (!seenIds.has(id)) {
              seenIds.add(id)
              merged.push({
                id,
                name: String(a.patientName || "Patient"),
                phone: String(a.phone || ""),
                appointment_date: String(a.datetime || ""),
                status: "pending",
              })
            }
          }
        }
      }
    } catch {
      // ignore
    }

    // 3. Browser local appointments
    if (typeof window !== "undefined") {
      try {
        const localApts = JSON.parse(localStorage.getItem("gonstead_local_appointments") || "[]")
        if (Array.isArray(localApts)) {
          for (const l of localApts) {
            const id = String(l.id || `local_${l.created_at}`)
            if (!seenIds.has(id)) {
              seenIds.add(id)
              merged.push({
                id,
                name: String(l.name || "Patient"),
                phone: String(l.phone || ""),
                email: l.email,
                appointment_date: String(l.appointment_date || ""),
                appointment_time: l.appointment_time,
                session_type: l.session_type,
                status: l.status || "pending",
                notes: l.notes,
              })
            }
          }
        }
      } catch {
        // ignore
      }
    }

    return merged
  }, [])

  const performAppointmentBooking = useCallback(
    async (params: {
      name?: string
      phone?: string
      email?: string
      date?: string
      time?: string
      session_type?: "in_clinic" | "video"
      problem?: string
    }): Promise<ConfirmedBookingReceipt> => {
      const profile = getUserProfileSnapshot()
      const cleanName = isValidPersonName(params.name)
        ? params.name!.trim()
        : isValidPersonName(profile.name)
        ? profile.name!.trim()
        : "Clinic Patient"

      const rawPhone = (params.phone || "").trim()
      const phone =
        rawPhone.replace(/\D/g, "").length >= 9
          ? rawPhone
          : profile.phone && profile.phone.replace(/\D/g, "").length >= 9
          ? profile.phone
          : "+92 304 699 6267"

      const email = (params.email || profile.email || "").trim()
      const sessionType: "in_clinic" | "video" = params.session_type === "video" ? "video" : "in_clinic"
      const problem = (params.problem || "Gonstead spinal assessment and consultation").trim()

      const normalized = normalizeBookingDateTime(params.date, params.time)
      let finalDate = normalized.date
      let finalTime = normalized.time
      let finalDisplayTime = normalized.displayTime
      let adjustedNote = normalized.adjustedNote
      let combinedDateTime = `${finalDate}T${finalTime}:00`

      let appointmentId = ""
      let persistedToFirestore = false

      try {
        const authHeaders = await getClientAuthHeaders()
        const controller = new AbortController()
        const timeoutId = setTimeout(() => controller.abort(), 10000)
        try {
          const res = await fetch("/api/appointments/", {
            method: "POST",
            headers: authHeaders,
            body: JSON.stringify({
              name: cleanName,
              phone,
              email: email || undefined,
              appointment_date: combinedDateTime,
              session_type: sessionType,
              notes: `Automation Copilot Booking. Condition: ${problem}`,
              urgency: "normal",
              payment_method: "cash",
              autoResolveSlot: true,
            }),
            signal: controller.signal,
          })
          const data = await res.json().catch(() => ({}))
          if (res.ok && data?.success) {
            appointmentId = data.id || `apt_${Date.now()}`
            persistedToFirestore = Boolean(data.persistedToFirestore)
            const resolvedDt = data.appointmentDetails?.datetime
            if (resolvedDt && typeof resolvedDt === "string") {
              combinedDateTime = resolvedDt
              const [dPart, tPart] = resolvedDt.split("T")
              if (dPart) finalDate = dPart
              if (tPart) {
                finalTime = tPart.slice(0, 5)
                finalDisplayTime = formatTime12Hour(finalTime)
              }
            }
            if (data.adjustedNote) {
              adjustedNote = data.adjustedNote
            }
          }
        } finally {
          clearTimeout(timeoutId)
        }
      } catch (apiErr) {
        console.warn("[Copilot] /api/appointments/ notice:", apiErr)
      }

      if (!persistedToFirestore && auth?.currentUser) {
        try {
          const fsPatient = await createPatientFirestore({
            name: cleanName,
            phone,
            email: email || undefined,
            uid: auth.currentUser.uid,
            session_type: sessionType,
            appointment_date: finalDate,
            appointment_time: finalDisplayTime,
            status: "pending",
            urgency: "normal",
            payment_method: "cash",
            notes: `Automation Copilot Booking. Condition: ${problem}`,
            sessions_completed: 0,
            total_sessions: 8,
          } as any)

          if (fsPatient?.id) {
            appointmentId = appointmentId || fsPatient.id
            persistedToFirestore = true
            try {
              await upsertAppointmentQueueFirestore({
                appointment_id: fsPatient.id,
                patient_id: fsPatient.id,
                patient_name: cleanName,
                patient_phone: phone,
                appointment_date: combinedDateTime,
                status: "scheduled",
              })
            } catch {
              // optional queue mirror
            }
          }
        } catch (fsErr) {
          console.warn("[Copilot] Client Firestore write notice:", fsErr)
        }
      }

      if (!appointmentId) {
        appointmentId = `apt_${Date.now()}`
      }

      if (typeof window !== "undefined") {
        try {
          const localQ = JSON.parse(localStorage.getItem("gonstead_local_appointments") || "[]")
          localQ.unshift({
            id: appointmentId,
            name: cleanName,
            phone,
            email: email || undefined,
            appointment_date: combinedDateTime,
            appointment_time: finalDisplayTime,
            session_type: sessionType,
            notes: problem,
            status: "pending",
            created_at: new Date().toISOString(),
          })
          localStorage.setItem("gonstead_local_appointments", JSON.stringify(localQ.slice(0, 50)))
          if (roleRef.current === "patient") {
            if (!localStorage.getItem("patient_name") && isValidPersonName(cleanName)) {
              localStorage.setItem("patient_name", cleanName)
            }
            if (!localStorage.getItem("patient_phone") && phone.replace(/\D/g, "").length >= 9) {
              localStorage.setItem("patient_phone", phone)
            }
          }
          window.dispatchEvent(
            new CustomEvent("gonstead:appointment-booked", {
              detail: {
                id: appointmentId,
                name: cleanName,
                phone,
                date: finalDate,
                time: finalDisplayTime,
                sessionType,
                problem,
              },
            })
          )
        } catch {
          // ignore
        }
      }

      return {
        id: appointmentId,
        name: cleanName,
        phone,
        date: finalDate,
        displayTime: finalDisplayTime,
        sessionType,
        problem,
        persistedToFirestore,
        adjustedNote,
      }
    },
    [getUserProfileSnapshot]
  )

  const getStepDisplayLabel = (step: AutomationStep): string => {
    if (step.label) return step.label
    switch (step.type) {
      case "navigate":
        return `Open ${step.target || "/"}`
      case "scroll":
        return `Scroll ${step.target || "down"}`
      case "click":
        return `Click ${step.target || step.selector || "element"}`
      case "type":
        return `Type into ${step.target || step.selector || "field"}`
      case "submit":
        return "Submit form"
      case "set_theme":
        return `Theme: ${step.theme || "toggle"}`
      case "set_role":
        return `Switch to ${step.role === "doctor" ? "Doctor" : "Patient"} Mode`
      case "open_chatbot":
        return "Open Medical Chatbot"
      case "register_patient":
        return `Register ${step.name || "account"}`
      case "login_patient":
        return `Sign in ${step.email || ""}`
      case "logout_patient":
        return "Sign out"
      case "book_appointment":
        return `Book appointment for ${step.name || "patient"}`
      case "update_booking_draft":
        return "Update live booking draft"
      case "confirm_booking":
        return "Confirm booking"
      case "cancel_booking_draft":
        return "Cancel booking draft"
      case "check_available_slots":
        return `Check open slots (${step.date || "tomorrow"})`
      case "list_my_appointments":
        return "Load your appointments"
      case "reschedule_appointment":
        return `Reschedule to ${step.date || ""} ${step.time || ""}`
      case "cancel_appointment":
        return "Cancel appointment"
      case "clinic_summary":
        return "Load clinic summary"
      case "search_patients":
        return `Find patient: ${step.query || ""}`
      case "update_appointment_status":
        return `Mark ${step.name || "appointment"} ${step.status || "completed"}`
      case "add_clinical_note":
        return `Save clinical note for ${step.name || "patient"}`
      case "create_prescription":
        return `Create prescription for ${step.name || "patient"}`
      case "record_payment":
        return `Record ${step.amount || 0} PKR payment`
      case "speak":
        return "Groq AI Response"
      case "back":
        return "Go back"
      case "forward":
        return "Go forward"
      case "reload":
        return "Reload page"
      case "delay":
        return `Wait ${step.ms || 800}ms`
      default:
        return step.type
    }
  }

  const runPipeline = useCallback(
    async (steps: AutomationStep[], startIndex: number = 0, explanation: string = "") => {
      if (isExecutingRef.current) return
      isExecutingRef.current = true
      setIsExecuting(true)

      const initialTimeline: TimelineStep[] = steps.map((step, idx) => ({
        id: `step_${Date.now()}_${idx}`,
        step,
        status: idx < startIndex ? "done" : "pending",
      }))
      setTimeline(initialTimeline)

      const markStep = (index: number, status: TimelineStep["status"], detail?: string) => {
        setTimeline((prev) =>
          prev.map((item, i) => (i === index ? { ...item, status, detail: detail ?? item.detail } : item))
        )
      }

      try {
        for (let i = startIndex; i < steps.length; i++) {
          const step = steps[i]
          const label = getStepDisplayLabel(step)
          markStep(i, "running")
          setStatusMessage(`Step ${i + 1}/${steps.length}: ${label}`)

          if (step.type === "set_role" && step.role) {
            setRole(step.role)
            roleRef.current = step.role
            markStep(i, "done", `${step.role === "doctor" ? "Doctor" : "Patient"} Mode active`)
          } else if (step.type === "navigate" && step.target) {
            const target = step.target.trim()
            if (target.startsWith("#")) {
              const el = document.querySelector(target) as HTMLElement | null
              if (el) {
                el.scrollIntoView({ behavior: "smooth", block: "start" })
                highlightElement(el)
              }
              markStep(i, "done", `Scrolled to ${target}`)
              if (i < steps.length - 1) await new Promise((r) => setTimeout(r, 600))
            } else if (target.startsWith("/#") && (pathnameRef.current === "/" || pathnameRef.current === "")) {
              const hashId = target.slice(1)
              const el = document.querySelector(hashId) as HTMLElement | null
              if (el) {
                el.scrollIntoView({ behavior: "smooth", block: "start" })
                highlightElement(el)
                markStep(i, "done", `Scrolled to ${hashId}`)
              } else {
                markStep(i, "done", target)
              }
              if (i < steps.length - 1) await new Promise((r) => setTimeout(r, 600))
            } else {
              const remaining = steps.slice(i + 1)
              if (remaining.length > 0) {
                try {
                  sessionStorage.setItem(
                    "gonstead_automation_pipeline",
                    JSON.stringify({ steps: remaining, currentIndex: 0, explanation })
                  )
                } catch {
                  // ignore
                }
              }
              markStep(i, "done", `Opening ${target}`)
              await new Promise((r) => setTimeout(r, 200))
              const normalizedTarget =
                target.startsWith("/") && !target.includes("#") && !target.includes("?") && !target.endsWith("/")
                  ? `${target}/`
                  : target
              const prevPath = window.location.pathname
              router.push(normalizedTarget)
              setTimeout(() => {
                if (
                  normalizedTarget.startsWith("/") &&
                  !normalizedTarget.includes("#") &&
                  window.location.pathname === prevPath
                ) {
                  window.location.assign(normalizedTarget)
                }
              }, 1500)
              if (remaining.length > 0) return
              await new Promise((r) => setTimeout(r, 500))
            }
          } else if (step.type === "scroll") {
            const t = (step.target || "down").toLowerCase()
            const targetWin = getSafeScrollWindow()
            let viewportHeight = window.innerHeight
            try {
              viewportHeight = targetWin.innerHeight || window.innerHeight
            } catch {
              viewportHeight = window.innerHeight
            }

            if (t === "bottom") {
              try {
                targetWin.scrollTo({ top: document.documentElement.scrollHeight, behavior: "smooth" })
              } catch {
                window.scrollTo({ top: document.documentElement.scrollHeight, behavior: "smooth" })
              }
            } else if (t === "down") {
              safeScrollBy(targetWin, viewportHeight * 0.85)
            } else if (t === "top") {
              try {
                targetWin.scrollTo({ top: 0, behavior: "smooth" })
              } catch {
                window.scrollTo({ top: 0, behavior: "smooth" })
              }
            } else if (t === "up") {
              safeScrollBy(targetWin, -viewportHeight * 0.85)
            } else {
              const el = findTargetElement(step.target || "")
              if (el) {
                el.scrollIntoView({ behavior: "smooth", block: "center" })
                highlightElement(el)
              } else {
                safeScrollBy(targetWin, 450)
              }
            }
            markStep(i, "done")
            if (i < steps.length - 1) await new Promise((r) => setTimeout(r, 600))
          } else if (step.type === "type") {
            const target = step.selector || step.target || "input"
            const val = step.value || ""
            const el = findTargetElement(target) as
              | HTMLInputElement
              | HTMLTextAreaElement
              | HTMLSelectElement
              | null
            if (el) {
              el.scrollIntoView({ behavior: "smooth", block: "center" })
              highlightElement(el)
              el.focus()
              await new Promise((r) => setTimeout(r, 120))

              if (el instanceof HTMLSelectElement) {
                const matchOpt = Array.from(el.options).find(
                  (o) =>
                    o.value.toLowerCase().includes(val.toLowerCase()) ||
                    o.text.toLowerCase().includes(val.toLowerCase())
                )
                if (matchOpt) el.value = matchOpt.value
              } else if (el instanceof HTMLTextAreaElement) {
                const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value")?.set
                if (setter) setter.call(el, val)
                else el.value = val
              } else {
                const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")?.set
                if (setter) setter.call(el, val)
                else el.value = val
              }
              el.dispatchEvent(new Event("input", { bubbles: true }))
              el.dispatchEvent(new Event("change", { bubbles: true }))
              markStep(i, "done", `Filled "${val.slice(0, 24)}"`)
            } else {
              markStep(i, "error", `Field "${target}" not found on this page`)
            }
            if (i < steps.length - 1) await new Promise((r) => setTimeout(r, 350))
          } else if (step.type === "click") {
            const target = step.selector || step.target || ""
            const el = findTargetElement(target)
            if (el) {
              el.scrollIntoView({ behavior: "smooth", block: "center" })
              highlightElement(el)
              await new Promise((r) => setTimeout(r, 200))
              isBotClickingRef.current = true
              el.click()
              setTimeout(() => {
                isBotClickingRef.current = false
              }, 120)
              markStep(i, "done", `Clicked "${target}"`)
            } else {
              markStep(i, "error", `"${target}" not visible on this page`)
            }
            if (i < steps.length - 1) await new Promise((r) => setTimeout(r, 450))
          } else if (step.type === "submit") {
            const submitBtn = document.querySelector(
              "main button[type='submit'], form button[type='submit']"
            ) as HTMLElement | null
            if (submitBtn && !modalRef.current?.contains(submitBtn)) {
              highlightElement(submitBtn)
              isBotClickingRef.current = true
              submitBtn.click()
              setTimeout(() => {
                isBotClickingRef.current = false
              }, 120)
              markStep(i, "done", "Form submitted")
            } else {
              const form = document.querySelector("main form, form") as HTMLFormElement | null
              if (form && !modalRef.current?.contains(form)) {
                form.requestSubmit()
                markStep(i, "done", "Form submitted")
              } else {
                markStep(i, "error", "No active form found")
              }
            }
          } else if (step.type === "set_theme") {
            const desired =
              step.theme === "dark"
                ? "dark"
                : step.theme === "light"
                ? "light"
                : themeRef.current === "dark"
                ? "light"
                : "dark"
            setTheme(desired)
            markStep(i, "done", `Switched to ${desired} mode`)
          } else if (step.type === "open_chatbot") {
            const chatBtn = document.querySelector(
              'button[aria-label*="Open Chat" i], button[aria-label*="chat" i]'
            ) as HTMLElement | null
            if (chatBtn && !modalRef.current?.contains(chatBtn)) {
              isBotClickingRef.current = true
              chatBtn.click()
              setTimeout(() => {
                isBotClickingRef.current = false
              }, 120)
              markStep(i, "done", "Chatbot opened")
            } else {
              markStep(i, "error", "Chatbot button not found")
            }
          } else if (step.type === "register_patient") {
            const name = (step.name || "").trim() || "Patient"
            const email = (step.email || "").trim().toLowerCase()
            const phone = (step.phone || "").trim() || "+92 304 699 6267"
            const password = step.password || "Gonstead@2026"
            try {
              if (!email) throw new Error("Email address is required.")
              const res = await registerPatient({ name, email, phone, password })
              if (res.error) {
                markStep(i, "error", res.error)
                speak(`Notice: ${res.error}`)
              } else {
                markStep(i, "done", `Signed in as ${email}`)
                speak(`Patient account registered for ${name}.`)
              }
            } catch (authErr: any) {
              markStep(i, "error", authErr?.message || "Registration failed")
            }
          } else if (step.type === "login_patient") {
            const email = (step.email || "").trim().toLowerCase()
            const password = step.password || ""
            if (!email || !password) {
              markStep(i, "error", "Email and password required")
              router.push("/patient/auth/")
            } else {
              const res = await loginPatient(email, password)
              if (res.error) {
                markStep(i, "error", res.error)
                speak(`Sign in failed: ${res.error}`)
              } else {
                markStep(i, "done", `Signed in as ${email}`)
                speak("Signed in to your patient account.")
              }
            }
          } else if (step.type === "logout_patient") {
            await logoutPatient()
            markStep(i, "done", "Signed out")
            speak("You have been signed out.")
          } else if (step.type === "check_available_slots") {
            const norm = normalizeBookingDateTime(step.date || "tomorrow")
            try {
              const headers = await getClientAuthHeaders()
              const res = await fetch(`/api/appointments/?date=${encodeURIComponent(norm.date)}`, { headers })
              const data = await res.json().catch(() => ({}))
              const slots = Array.isArray(data.availableSlots)
                ? data.availableSlots.filter((s: any) => s.available)
                : []
              setActionResult({
                kind: "slots",
                title: `Available Slots — ${norm.date}`,
                subtitle: `${slots.length} open time slots (tap any to book immediately)`,
                slotDate: norm.date,
                slots: slots.slice(0, 12),
              })
              markStep(i, "done", `${slots.length} open slots`)
              const msg =
                slots.length > 0
                  ? `Found ${slots.length} open slots on ${norm.date}, starting at ${slots[0].time}.`
                  : `No open slots found on ${norm.date}.`
              setStatusMessage(msg)
              speak(msg)
            } catch {
              markStep(i, "error", "Could not fetch slots")
            }
          } else if (step.type === "list_my_appointments") {
            const profile = getUserProfileSnapshot()
            let list: Array<Partial<Patient> & { id: string; name: string }> = []
            if (auth?.currentUser) {
              try {
                list = await getPatientAppointmentsFromFirestore(
                  profile.email || "",
                  profile.phone || "",
                  profile.uid || "",
                  profile.name || ""
                )
              } catch {
                // ignore
              }
            }
            if (list.length === 0 && typeof window !== "undefined") {
              try {
                const localApts = JSON.parse(localStorage.getItem("gonstead_local_appointments") || "[]")
                if (Array.isArray(localApts)) list = localApts
              } catch {
                // ignore
              }
            }
            setActionResult({
              kind: "appointments",
              title: "Your Scheduled Appointments",
              subtitle: list.length > 0 ? `${list.length} appointment(s) found` : "No appointments booked yet",
              items: list.slice(0, 5).map((a: any) => ({
                title: `${a.name || "Patient"} — ${(a.appointment_date || "").slice(0, 10)} ${a.appointment_time || ""}`,
                subtitle: a.notes || a.session_type || "In-clinic consultation",
                badge: String(a.status || "pending").toUpperCase(),
              })),
            })
            markStep(i, "done", `${list.length} found`)
            const msg =
              list.length > 0
                ? `You have ${list.length} appointment on record. Your next visit is on ${String(list[0].appointment_date || "").slice(0, 10)}.`
                : "You have no scheduled appointments yet. Say 'book an appointment for myself' to schedule one."
            setStatusMessage(msg)
            speak(msg)
          } else if (step.type === "reschedule_appointment") {
            const norm = normalizeBookingDateTime(step.date || "tomorrow", step.time || "11:00")
            const all = await getCombinedPatients()
            const targetName = (step.name || getUserProfileSnapshot().name || "").toLowerCase()
            const target =
              (targetName ? all.find((p) => (p.name || "").toLowerCase().includes(targetName)) : null) || all[0]

            if (target) {
              if (auth?.currentUser) {
                await updatePatientFirestore(target.id, {
                  appointment_date: norm.date,
                  appointment_time: norm.displayTime,
                } as any)
              }
              if (typeof window !== "undefined") {
                try {
                  const localQ = JSON.parse(localStorage.getItem("gonstead_local_appointments") || "[]")
                  const updatedQ = localQ.map((item: any) =>
                    item.id === target.id
                      ? { ...item, appointment_date: `${norm.date}T${norm.time}:00`, appointment_time: norm.displayTime }
                      : item
                  )
                  localStorage.setItem("gonstead_local_appointments", JSON.stringify(updatedQ))
                } catch {
                  // ignore
                }
              }
              setActionResult({
                kind: "appointments",
                title: "Appointment Rescheduled",
                subtitle: `${target.name} moved to ${norm.date} at ${norm.displayTime}`,
                items: [
                  {
                    title: target.name,
                    subtitle: `New time: ${norm.date} at ${norm.displayTime}`,
                    badge: "RESCHEDULED",
                  },
                ],
              })
              markStep(i, "done", `${norm.date} ${norm.displayTime}`)
              speak(`Rescheduled ${target.name}'s appointment to ${norm.date} at ${norm.displayTime}.`)
            } else {
              markStep(i, "error", "No appointment found to reschedule")
              speak("I could not find an active appointment to reschedule.")
            }
          } else if (step.type === "cancel_appointment") {
            const all = await getCombinedPatients()
            const targetName = (step.name || getUserProfileSnapshot().name || "").toLowerCase()
            const target =
              (targetName ? all.find((p) => (p.name || "").toLowerCase().includes(targetName)) : null) || all[0]

            if (target) {
              if (auth?.currentUser) {
                await updatePatientFirestore(target.id, { status: "cancelled" } as any)
              }
              if (typeof window !== "undefined") {
                try {
                  const localQ = JSON.parse(localStorage.getItem("gonstead_local_appointments") || "[]")
                  const updatedQ = localQ.map((item: any) =>
                    item.id === target.id ? { ...item, status: "cancelled" } : item
                  )
                  localStorage.setItem("gonstead_local_appointments", JSON.stringify(updatedQ))
                } catch {
                  // ignore
                }
              }
              setActionResult({
                kind: "appointments",
                title: "Appointment Cancelled",
                subtitle: `Cancelled booking for ${target.name}`,
                items: [{ title: target.name, subtitle: `ID: ${target.id}`, badge: "CANCELLED" }],
              })
              markStep(i, "done", `Cancelled ${target.name}`)
              speak(`Cancelled the appointment for ${target.name}.`)
            } else {
              markStep(i, "error", "No appointment found to cancel")
            }
          } else if (step.type === "clinic_summary") {
            const all = await getCombinedPatients()
            const todayIso = new Date().toISOString().split("T")[0]
            const todayCount = all.filter((p) => String(p.appointment_date || "").startsWith(todayIso)).length
            const completedCount = all.filter((p) => String(p.status || "").toLowerCase() === "completed").length
            const pendingCount = all.filter((p) => String(p.status || "pending").toLowerCase() === "pending").length

            let totalRevenue = 0
            if (auth?.currentUser) {
              try {
                const pays = await getPaymentRecordsFirestore(200, 0)
                totalRevenue = pays.items.reduce((sum, r) => sum + (Number(r.amount) || 0), 0)
              } catch {
                // ignore
              }
            }
            if (typeof window !== "undefined") {
              try {
                const localPays = JSON.parse(localStorage.getItem("gonstead_local_payments") || "[]")
                if (Array.isArray(localPays) && totalRevenue === 0) {
                  totalRevenue = localPays.reduce((sum: number, r: any) => sum + (Number(r.amount) || 0), 0)
                }
              } catch {
                // ignore
              }
            }

            setActionResult({
              kind: "summary",
              title: "Doctor Clinic Overview",
              subtitle: `Live status for Dr. Bashir Khan's Clinic (${todayIso})`,
              metrics: [
                { label: "Total Patients", value: String(all.length) },
                { label: "Today's Visits", value: String(todayCount) },
                { label: "Pending", value: String(pendingCount) },
                { label: "Completed", value: String(completedCount) },
                { label: "Recorded Revenue", value: `PKR ${totalRevenue.toLocaleString()}` },
              ],
              items: all.slice(0, 4).map((p) => ({
                title: p.name,
                subtitle: `${String(p.appointment_date || "").slice(0, 16).replace("T", " ")} • ${p.phone || ""}`,
                badge: String(p.status || "pending").toUpperCase(),
                actionPrompt: `Mark ${p.name} appointment as completed`,
                actionLabel: "Complete",
              })),
            })
            markStep(i, "done", `${all.length} records loaded`)
            speak(
              `Clinic summary ready. You have ${all.length} total appointments on schedule, ${pendingCount} pending and ${completedCount} completed.`
            )
          } else if (step.type === "search_patients") {
            const q = (step.query || step.name || "").trim().toLowerCase()
            const all = await getCombinedPatients()
            const matches = q
              ? all.filter(
                  (p) =>
                    (p.name || "").toLowerCase().includes(q) ||
                    (p.phone || "").toLowerCase().includes(q) ||
                    (p.notes || "").toLowerCase().includes(q)
                )
              : all.slice(0, 6)

            setActionResult({
              kind: "patients",
              title: `Patient Search: "${step.query || step.name || "All"}"`,
              subtitle: `${matches.length} matching patient record(s)`,
              items: matches.slice(0, 6).map((p) => ({
                title: p.name,
                subtitle: `${p.phone || "No phone"} • ${String(p.appointment_date || "").slice(0, 16).replace("T", " ")}`,
                badge: String(p.status || "pending").toUpperCase(),
                actionPrompt: `Write a prescription for ${p.name}: Gonstead spinal adjustment and postural rehab`,
                actionLabel: "Prescribe",
              })),
            })
            markStep(i, "done", `${matches.length} found`)
            speak(
              matches.length > 0
                ? `Found ${matches.length} matching patient records. Top match is ${matches[0].name}.`
                : `No patient records matched ${step.query || "your query"}.`
            )
          } else if (step.type === "update_appointment_status") {
            const desiredStatus = step.status || "completed"
            const all = await getCombinedPatients()
            const q = (step.name || "").toLowerCase()
            const match = (q ? all.find((p) => (p.name || "").toLowerCase().includes(q)) : null) || all[0]

            if (match) {
              if (auth?.currentUser) {
                await updatePatientFirestore(match.id, { status: desiredStatus } as any)
              }
              if (typeof window !== "undefined") {
                try {
                  const localQ = JSON.parse(localStorage.getItem("gonstead_local_appointments") || "[]")
                  const updatedQ = localQ.map((item: any) =>
                    item.id === match.id ? { ...item, status: desiredStatus } : item
                  )
                  localStorage.setItem("gonstead_local_appointments", JSON.stringify(updatedQ))
                } catch {
                  // ignore
                }
              }
              setActionResult({
                kind: "patients",
                title: "Appointment Status Updated",
                subtitle: `${match.name} marked as ${desiredStatus.toUpperCase()}`,
                items: [{ title: match.name, subtitle: `ID: ${match.id}`, badge: desiredStatus.toUpperCase() }],
              })
              markStep(i, "done", `${match.name} -> ${desiredStatus}`)
              speak(`Updated ${match.name}'s appointment status to ${desiredStatus}.`)
            } else {
              markStep(i, "error", "Patient not found")
            }
          } else if (step.type === "add_clinical_note") {
            const note = (step.clinicalNote || step.value || "").trim()
            const all = await getCombinedPatients()
            const q = (step.name || "").toLowerCase()
            const match = (q ? all.find((p) => (p.name || "").toLowerCase().includes(q)) : null) || all[0]

            if (match && note) {
              const combinedNote = match.notes ? `${match.notes} | Dr. Note: ${note}` : `Dr. Note: ${note}`
              const nextSessions = step.incrementSession
                ? (Number(match.sessions_completed) || 0) + 1
                : match.sessions_completed
              if (auth?.currentUser) {
                await updatePatientFirestore(match.id, {
                  notes: combinedNote,
                  ...(nextSessions !== undefined ? { sessions_completed: nextSessions } : {}),
                } as any)
              }
              setActionResult({
                kind: "patients",
                title: `Clinical Note Saved — ${match.name}`,
                summaryText: note,
                subtitle: step.incrementSession ? "Session progress incremented" : "Added to patient clinical chart",
              })
              markStep(i, "done", `Saved for ${match.name}`)
              speak(`Clinical note saved for ${match.name}.`)
            } else {
              markStep(i, "error", "Could not save clinical note")
            }
          } else if (step.type === "create_prescription") {
            const patientName = (step.name || "Clinic Patient").trim()
            const rxPayload = {
              id: `rx_${Date.now()}`,
              patient_name: patientName,
              patient_phone: step.phone || "",
              doctor_name: "Dr. Bashir Khan (Gonstead Specialist V)",
              diagnosis: step.diagnosis || "Spinal subluxation / musculoskeletal pain",
              adjustments: step.adjustments || "Specific Gonstead spinal adjustment",
              exercises: step.exercises || "Core stabilization & ergonomic posture breaks",
              advice: step.advice || "Apply ice therapy 15 mins twice daily; avoid heavy lifting for 48 hours.",
              follow_up: step.followUp || "1 week",
              created_at: new Date().toISOString(),
            }

            let savedToCloud = false
            if (auth?.currentUser) {
              const saved = await savePrescriptionFirestore(rxPayload)
              savedToCloud = Boolean(saved)
            }
            if (typeof window !== "undefined") {
              try {
                const list = JSON.parse(localStorage.getItem("gonstead_local_prescriptions") || "[]")
                list.unshift(rxPayload)
                localStorage.setItem("gonstead_local_prescriptions", JSON.stringify(list.slice(0, 50)))
              } catch {
                // ignore
              }
            }

            setActionResult({
              kind: "prescription",
              title: `Digital Prescription — ${patientName}`,
              subtitle: `${rxPayload.id} • ${savedToCloud ? "Synced to Firestore" : "Saved in Clinic Session"}`,
              items: [
                { title: "Diagnosis", subtitle: rxPayload.diagnosis },
                { title: "Gonstead Adjustment", subtitle: rxPayload.adjustments },
                { title: "Exercises & Home Care", subtitle: rxPayload.exercises },
                { title: "Follow-Up", subtitle: rxPayload.follow_up, badge: "ISSUED" },
              ],
            })
            markStep(i, "done", `Issued ${rxPayload.id.slice(-6)}`)
            speak(`Digital prescription created for ${patientName} with follow-up in ${rxPayload.follow_up}.`)
          } else if (step.type === "record_payment") {
            const amount = Number(step.amount) > 0 ? Number(step.amount) : 3000
            const method = step.paymentMethod || "cash"
            const patientName = (step.name || "Clinic Patient").trim()
            const serviceType = step.serviceType || "Gonstead Chiropractic Session"
            const txId = `PAY_${Date.now().toString(36).toUpperCase()}`

            let savedToCloud = false
            if (auth?.currentUser) {
              const created = await createPaymentRecordFirestore({
                transaction_id: txId,
                payment_method: method,
                amount,
                currency: "PKR",
                status: "completed",
                service_type: serviceType,
                payment_date: new Date().toISOString(),
                notes: `Recorded via Automation Copilot for ${patientName}`,
                metadata: { patientName },
              })
              savedToCloud = Boolean(created)
            }
            if (typeof window !== "undefined") {
              try {
                const list = JSON.parse(localStorage.getItem("gonstead_local_payments") || "[]")
                list.unshift({
                  transaction_id: txId,
                  patientName,
                  amount,
                  paymentMethod: method,
                  serviceType,
                  status: "completed",
                  created_at: new Date().toISOString(),
                })
                localStorage.setItem("gonstead_local_payments", JSON.stringify(list.slice(0, 50)))
              } catch {
                // ignore
              }
            }

            setActionResult({
              kind: "payment",
              title: `Payment Recorded — PKR ${amount.toLocaleString()}`,
              subtitle: `${txId} • ${savedToCloud ? "Synced to Firestore" : "Saved in Clinic Ledger"}`,
              metrics: [
                { label: "Patient", value: patientName },
                { label: "Method", value: method.toUpperCase() },
                { label: "Amount", value: `PKR ${amount.toLocaleString()}` },
                { label: "Status", value: "COMPLETED" },
              ],
            })
            markStep(i, "done", `PKR ${amount.toLocaleString()} (${method})`)
            speak(`Recorded ${method} payment of ${amount} rupees for ${patientName}.`)
          } else if (step.type === "update_booking_draft") {
            const base = bookingDraftRef.current?.active
              ? bookingDraftRef.current
              : createInitialBookingDraft(roleRef.current === "doctor" ? undefined : getUserProfileSnapshot())
            const merged = mergeBookingDraft(base, {
              name: step.name,
              phone: step.phone,
              email: step.email,
              date: step.date,
              time: step.time,
              session_type: step.session_type,
              problem: step.problem,
            })
            bookingDraftRef.current = merged.draft
            setBookingDraft(merged.draft)
            setConfirmedBooking(null)

            if (merged.isReadyToBook) {
              markStep(i, "done", "All details ready — booking now...")
              const receipt = await performAppointmentBooking(merged.draft)
              bookingDraftRef.current = null
              setBookingDraft(null)
              setConfirmedBooking(receipt)
              const confirmMsg = `Appointment confirmed for ${receipt.name} on ${receipt.date} at ${receipt.displayTime}.`
              setStatusMessage(confirmMsg)
              speak(confirmMsg)
            } else {
              markStep(i, "done", `Waiting for ${merged.missingFields.join(" and ")}`)
            }
          } else if (step.type === "confirm_booking") {
            const draft = bookingDraftRef.current
            if (draft && isValidPersonName(draft.name) && draft.phone.replace(/\D/g, "").length >= 9) {
              const receipt = await performAppointmentBooking(draft)
              bookingDraftRef.current = null
              setBookingDraft(null)
              setConfirmedBooking(receipt)
              markStep(i, "done", `Confirmed #${receipt.id.slice(-6)}`)
              const msg = `Appointment confirmed for ${receipt.name} on ${receipt.date} at ${receipt.displayTime}.`
              setStatusMessage(msg)
              speak(msg)
            } else {
              markStep(i, "error", "Need name and phone before confirming")
              speak("Please provide your name and phone number first so I can confirm your appointment.")
            }
          } else if (step.type === "cancel_booking_draft") {
            bookingDraftRef.current = null
            setBookingDraft(null)
            markStep(i, "done", "Draft cleared")
          } else if (step.type === "book_appointment") {
            const receipt = await performAppointmentBooking({
              name: step.name,
              phone: step.phone,
              email: step.email,
              date: step.date,
              time: step.time,
              session_type: step.session_type,
              problem: step.problem,
            })
            bookingDraftRef.current = null
            setBookingDraft(null)
            setConfirmedBooking(receipt)
            markStep(i, "done", `${receipt.date} ${receipt.displayTime}`)
            const successMsg = receipt.adjustedNote
              ? `Appointment booked for ${receipt.name} on ${receipt.date} at ${receipt.displayTime}. ${receipt.adjustedNote}`
              : `Appointment confirmed for ${receipt.name} on ${receipt.date} at ${receipt.displayTime}.`
            setStatusMessage(successMsg)
            speak(successMsg)
          } else if (step.type === "speak") {
            if (step.message) {
              setStatusMessage(step.message)
              setActionResult({
                kind: "answer",
                title: "Groq AI Assistant",
                summaryText: step.message,
              })
              speak(step.message)
            }
            markStep(i, "done")
          } else if (step.type === "back") {
            window.history.back()
            markStep(i, "done")
          } else if (step.type === "forward") {
            window.history.forward()
            markStep(i, "done")
          } else if (step.type === "reload") {
            markStep(i, "done")
            window.location.reload()
            return
          } else if (step.type === "delay") {
            await new Promise((r) => setTimeout(r, step.ms || 800))
            markStep(i, "done")
          }
        }
      } finally {
        isExecutingRef.current = false
        setIsExecuting(false)
      }
    },
    [getCombinedPatients, getUserProfileSnapshot, performAppointmentBooking, router, setTheme, speak]
  )

  // Execute a prompt or spoken clause using Groq AI (with multi-turn memory + DOM context + smart fallback)
  const executeSingleInstruction = useCallback(
    async (text: string, fromVoice: boolean = false) => {
      const cleaned = text.trim()
      if (!cleaned) return

      if (fromVoice && /\b(stop\s+listening|turn\s+off\s+(?:live\s+)?voice|mute\s+mic)\b/i.test(cleaned)) {
        stopLiveVoice()
        return
      }

      setIsProcessing(true)
      setStatusMessage(fromVoice ? `Live voice: "${cleaned}"` : `Groq AI planning: "${cleaned}"`)

      const now = new Date()
      const todayStr = now.toISOString().split("T")[0]
      const tomorrow = new Date(now)
      tomorrow.setDate(tomorrow.getDate() + 1)
      if (tomorrow.getDay() === 0) tomorrow.setDate(tomorrow.getDate() + 1)
      const tomorrowStr = tomorrow.toISOString().split("T")[0]

      const profile = getUserProfileSnapshot()
      const currentDraft = bookingDraftRef.current
      const currentRole = roleRef.current

      const localPlan = parseLocalAutomationPlan(cleaned, currentDraft, profile, now, currentRole)

      // Instant fast-path ONLY for low-latency live-voice navigation/draft-field micro-steps
      const isInstantLiveVoiceMicroStep =
        fromVoice &&
        localPlan.steps.length === 1 &&
        ["update_booking_draft", "book_appointment", "confirm_booking", "cancel_booking_draft", "scroll", "set_theme", "back", "forward"].includes(
          localPlan.steps[0].type
        )

      let parsed: PipelineExecution | null = isInstantLiveVoiceMicroStep ? localPlan : null

      if (!parsed) {
        try {
          const domCtx = captureVisiblePageContext()
          const systemPrompt = buildAutomationSystemPrompt(
            todayStr,
            tomorrowStr,
            pathnameRef.current,
            currentDraft,
            profile,
            currentRole,
            domCtx
          )

          const recentMemory = conversationMemoryRef.current.slice(-6)
          const res = await fetch("/api/groq/", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              messages: [
                { role: "system", content: systemPrompt },
                ...recentMemory,
                { role: "user", content: cleaned },
              ],
              temperature: 0.15,
              max_tokens: 1800,
              response_format: { type: "json_object" },
            }),
          })

          if (res.ok) {
            const data = await res.json()
            const content = data?.choices?.[0]?.message?.content
            if (content) {
              const json = JSON.parse(content)
              if (json && Array.isArray(json.steps) && json.steps.length > 0) {
                parsed = json
              }
            }
          }
        } catch (apiErr) {
          console.warn("[Copilot] Groq planner fallback:", apiErr)
        }
      }

      if (!parsed || !parsed.steps || parsed.steps.length === 0) {
        parsed = localPlan
      }

      // Guard against placeholder names in book_appointment
      parsed.steps = parsed.steps.map((s) => {
        if (s.type === "book_appointment") {
          const effectiveName = isValidPersonName(s.name)
            ? s.name
            : isValidPersonName(currentDraft?.name)
            ? currentDraft!.name
            : currentRole === "patient" && isValidPersonName(profile.name)
            ? profile.name
            : undefined
          const effectivePhone =
            s.phone && s.phone.replace(/\D/g, "").length >= 9
              ? s.phone
              : currentDraft?.phone && currentDraft.phone.replace(/\D/g, "").length >= 9
              ? currentDraft.phone
              : currentRole === "patient" && profile.phone && profile.phone.replace(/\D/g, "").length >= 9
              ? profile.phone
              : undefined

          if (!effectiveName || !effectivePhone) {
            return {
              ...s,
              type: "update_booking_draft",
              name: effectiveName,
              phone: effectivePhone,
            }
          }
          return { ...s, name: effectiveName, phone: effectivePhone }
        }
        return s
      })

      // Update multi-turn Groq conversation memory
      conversationMemoryRef.current = [
        ...conversationMemoryRef.current.slice(-8),
        { role: "user", content: cleaned },
        {
          role: "assistant",
          content: JSON.stringify({
            explanation: parsed.explanation,
            steps: parsed.steps.map((s) => ({ type: s.type, name: s.name, target: s.target, date: s.date, time: s.time })),
          }),
        },
      ]

      setIsProcessing(false)
      setStatusMessage(parsed.explanation)

      const selfSpeakingSteps = new Set([
        "book_appointment",
        "confirm_booking",
        "speak",
        "check_available_slots",
        "list_my_appointments",
        "clinic_summary",
        "search_patients",
        "create_prescription",
        "record_payment",
        "update_appointment_status",
        "add_clinical_note",
        "reschedule_appointment",
        "cancel_appointment",
      ])
      const willSpeakInStep = parsed.steps.some((s) => selfSpeakingSteps.has(s.type))
      if (!willSpeakInStep && parsed.explanation) {
        speak(parsed.explanation)
      }

      await runPipeline(parsed.steps, 0, parsed.explanation)
    },
    [captureVisiblePageContext, getUserProfileSnapshot, runPipeline, speak, stopLiveVoice]
  )

  const drainCommandQueue = useCallback(async () => {
    if (queueRunningRef.current) return
    queueRunningRef.current = true
    try {
      while (commandQueueRef.current.length > 0) {
        const nextItem = commandQueueRef.current.shift()
        if (!nextItem) continue
        const isVoice = nextItem.startsWith("__VOICE__:")
        const rawClause = isVoice ? nextItem.slice("__VOICE__:".length) : nextItem
        await executeSingleInstruction(rawClause, isVoice)
      }
    } finally {
      queueRunningRef.current = false
    }
  }, [executeSingleInstruction])

  const enqueueInstruction = useCallback(
    (rawText: string, fromVoice: boolean = false) => {
      const clauses = splitLiveVoiceClauses(rawText)
      if (clauses.length === 0) return
      for (const clause of clauses) {
        commandQueueRef.current.push(fromVoice ? `__VOICE__:${clause}` : clause)
      }
      drainCommandQueue()
    },
    [drainCommandQueue]
  )

  useEffect(() => {
    enqueueCommandRef.current = enqueueInstruction
  }, [enqueueInstruction])

  const handleManualSubmit = () => {
    const val = inputText.trim()
    if (!val) return
    setInputText("")
    enqueueInstruction(val, false)
  }

  // Initialize Continuous Real-Time SpeechRecognition
  useEffect(() => {
    if (typeof window === "undefined") return

    const SpeechRecognition =
      (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition

    if (SpeechRecognition) {
      const rec = new SpeechRecognition()
      rec.continuous = true
      rec.interimResults = true
      rec.maxAlternatives = 1
      rec.lang = "en-US"

      rec.onresult = (event: any) => {
        if (isSpeakingTtsRef.current) return

        let liveInterim = ""
        const finalPieces: string[] = []

        for (let i = event.resultIndex; i < event.results.length; i++) {
          const result = event.results[i]
          const transcript = (result[0]?.transcript || "").trim()
          if (!transcript) continue
          if (result.isFinal) {
            finalPieces.push(transcript)
          } else {
            liveInterim += (liveInterim ? " " : "") + transcript
          }
        }

        setInterimTranscript(liveInterim)

        if (finalPieces.length > 0) {
          const completedPhrase = finalPieces.join(" ").trim()
          if (completedPhrase) {
            setLastSpokenClause(completedPhrase)
            setInterimTranscript("")
            enqueueCommandRef.current(completedPhrase, true)
          }
        }
      }

      rec.onerror = (event: any) => {
        const errCode = event?.error
        if (errCode === "not-allowed" || errCode === "service-not-allowed") {
          liveVoiceActiveRef.current = false
          setLiveVoiceMode(false)
          setIsListening(false)
          setVoiceError("Microphone permission was denied. Allow mic access in your browser bar to use Live Voice.")
        } else if (errCode === "no-speech" || errCode === "aborted") {
          // Normal pause — onend restarts automatically
        } else {
          setVoiceError(`Voice notice: ${errCode || "microphone paused"}`)
        }
      }

      rec.onend = () => {
        setIsListening(false)
        if (liveVoiceActiveRef.current && !isSpeakingTtsRef.current) {
          setTimeout(() => resumeRecognitionIfLive(), 200)
        }
      }

      recognitionRef.current = rec
    }

    const handleLiveTranscriptEvent = (evt: Event) => {
      const detail = (evt as CustomEvent<{ text?: string; isFinal?: boolean }>).detail
      if (!detail?.text) return
      if (detail.isFinal) {
        setInterimTranscript("")
        setLastSpokenClause(detail.text)
        enqueueCommandRef.current(detail.text, true)
      } else {
        setInterimTranscript(detail.text)
      }
    }

    window.addEventListener("gonstead:live-voice-transcript", handleLiveTranscriptEvent)

    return () => {
      window.removeEventListener("gonstead:live-voice-transcript", handleLiveTranscriptEvent)
      liveVoiceActiveRef.current = false
      try {
        recognitionRef.current?.stop()
      } catch {
        // ignore
      }
    }
  }, [resumeRecognitionIfLive])

  useEffect(() => {
    if (!isOpen) return

    const handleClickOutside = (event: MouseEvent | TouchEvent) => {
      if (isBotClickingRef.current) return
      const target = event.target as Node
      if (
        modalRef.current &&
        !modalRef.current.contains(target) &&
        buttonRef.current &&
        !buttonRef.current.contains(target)
      ) {
        if (!liveVoiceActiveRef.current) {
          setIsOpen(false)
        }
      }
    }

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setIsOpen(false)
    }

    const timer = setTimeout(() => {
      document.addEventListener("mousedown", handleClickOutside)
      document.addEventListener("touchstart", handleClickOutside)
      window.addEventListener("keydown", handleKeyDown)
    }, 50)

    return () => {
      clearTimeout(timer)
      document.removeEventListener("mousedown", handleClickOutside)
      document.removeEventListener("touchstart", handleClickOutside)
      window.removeEventListener("keydown", handleKeyDown)
    }
  }, [isOpen])

  useEffect(() => {
    if (typeof window === "undefined" || !pos) return

    const handleMessage = (event: MessageEvent) => {
      if (event.data?.type === "GONSTEAD_OPEN_COPILOT") {
        openPanel()
        setStatusMessage("Groq Automation Copilot active. Speak live or type any command.")
      }
    }
    window.addEventListener("message", handleMessage)

    try {
      if (sessionStorage.getItem("gonstead_open_copilot") === "true") {
        sessionStorage.removeItem("gonstead_open_copilot")
        openPanel()
      }

      const queuedStr = sessionStorage.getItem("gonstead_automation_pipeline")
      if (queuedStr) {
        const queued = JSON.parse(queuedStr)
        if (queued?.steps?.length > 0) {
          sessionStorage.removeItem("gonstead_automation_pipeline")
          openPanel()
          setStatusMessage(queued.explanation || "Continuing automation steps...")
          runPipeline(queued.steps, queued.currentIndex || 0, queued.explanation)
        }
      }

      if (sessionStorage.getItem("gonstead_live_voice_resume") === "true" && !liveVoiceActiveRef.current) {
        startLiveVoice()
      }
    } catch {
      // ignore
    }

    return () => {
      window.removeEventListener("message", handleMessage)
    }
  }, [pos, openPanel, runPipeline, startLiveVoice])

  const handleConfirmDraftClick = async () => {
    if (!bookingDraft) return
    const merged = mergeBookingDraft(bookingDraft, {})
    if (!merged.isReadyToBook) {
      setStatusMessage(`Please enter ${merged.missingFields.join(" and ")} to confirm your booking.`)
      return
    }
    await runPipeline(
      [
        {
          type: "book_appointment",
          label: `Confirm booking for ${bookingDraft.name}`,
          name: bookingDraft.name,
          phone: bookingDraft.phone,
          email: bookingDraft.email || undefined,
          date: bookingDraft.date,
          time: bookingDraft.time,
          session_type: bookingDraft.session_type,
          problem: bookingDraft.problem,
        },
      ],
      0,
      `Confirming appointment for ${bookingDraft.name}`
    )
  }

  if (!pos) return null

  return (
    <div>
      {/* Draggable Floating Automation Orb */}
      <div
        ref={buttonRef}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        style={{
          position: "fixed",
          left: pos.x,
          top: pos.y,
          zIndex: 100000,
        }}
        className="touch-none select-none cursor-pointer transition-shadow"
        title="Groq Automation Copilot — Doctor & Patient Control"
      >
        <motion.button
          type="button"
          onClick={handleToggleOpen}
          whileHover={{ scale: 1.08 }}
          whileTap={{ scale: 0.94 }}
          className={`group relative h-11 w-11 sm:h-12 sm:w-12 rounded-full flex items-center justify-center transition-all duration-300 backdrop-blur-xl ${
            liveVoiceMode
              ? "bg-rose-500/95 ring-4 ring-rose-400/50 shadow-[0_0_28px_rgba(244,63,94,0.55)]"
              : isOpen
              ? "bg-white/95 dark:bg-slate-900/90 ring-2 ring-[#2a9d8f] shadow-[0_0_28px_rgba(42,157,143,0.4),0_8px_24px_rgba(13,92,117,0.18)]"
              : "bg-white/90 dark:bg-slate-900/85 hover:bg-white dark:hover:bg-slate-900 shadow-[0_8px_28px_rgba(13,92,117,0.22),0_2px_8px_rgba(42,157,143,0.15)]"
          } border border-teal-500/40 dark:border-teal-400/35`}
          aria-label="Open AI Autonomous Copilot"
        >
          <span
            className={`absolute inset-0 rounded-full animate-ping pointer-events-none ${
              liveVoiceMode ? "bg-rose-400/35" : "bg-teal-400/15"
            }`}
          />
          <motion.div
            animate={{ rotate: 360 }}
            transition={{ duration: 7, repeat: Infinity, ease: "linear" }}
            className="absolute inset-[-2px] rounded-full bg-[conic-gradient(from_0deg,#2a9d8f44,#06b6d455,#5eead477,#2a9d8f44)] opacity-75 pointer-events-none"
          />
          <div
            className={`relative z-10 w-[calc(100%-4px)] h-[calc(100%-4px)] rounded-full backdrop-blur-md flex items-center justify-center border shadow-inner ${
              liveVoiceMode
                ? "bg-gradient-to-br from-rose-500 to-rose-600 border-rose-300/60 text-white"
                : "bg-gradient-to-br from-white/95 via-teal-50/80 to-teal-100/60 dark:from-slate-800/90 dark:via-teal-950/70 dark:to-slate-900/90 border-white/80 dark:border-teal-500/30"
            }`}
          >
            {liveVoiceMode ? (
              <Mic className="w-5 h-5 text-white animate-pulse" />
            ) : (
              <Sparkles className="w-5 h-5 text-[#0d5c75] dark:text-teal-300 transition-transform duration-300 group-hover:scale-110" />
            )}

            {isExecuting || isProcessing ? (
              <span className="absolute -top-0.5 -right-0.5 flex h-2.5 w-2.5">
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-amber-400 opacity-75" />
                <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-amber-500 border-2 border-white" />
              </span>
            ) : liveVoiceMode ? (
              <span className="absolute -top-0.5 -right-0.5 flex h-2.5 w-2.5">
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-rose-300 opacity-90" />
                <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-white border border-rose-500" />
              </span>
            ) : (
              <span className="absolute bottom-0 right-0 flex h-2 w-2">
                <span className="relative inline-flex rounded-full h-2 w-2 bg-emerald-500 border border-white" />
              </span>
            )}
          </div>
        </motion.button>
      </div>

      {/* Automation Copilot Console */}
      <AnimatePresence>
        {isOpen && (
          <motion.div
            ref={modalRef}
            initial={{ opacity: 0, scale: 0.9, y: 8 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.9, y: 8 }}
            transition={{ type: "spring", damping: 28, stiffness: 420, mass: 0.8 }}
            style={{
              position: "fixed",
              ...(typeof popupPos?.bottom === "number"
                ? { bottom: `${popupPos.bottom}px` }
                : { top: `${popupPos?.top ?? 20}px` }),
              left: `${popupPos?.left ?? 20}px`,
              maxHeight: `${popupPos?.maxHeight ?? 620}px`,
              transformOrigin: popupPos?.origin ?? "bottom right",
            }}
            className="w-[420px] max-w-[calc(100vw-1.5rem)] rounded-3xl shadow-[0_24px_70px_rgba(13,92,117,0.24),0_4px_24px_rgba(0,0,0,0.12),0_0_0_1px_rgba(255,255,255,0.7)] z-[100001] overflow-hidden flex flex-col backdrop-blur-2xl bg-white/95 dark:bg-slate-900/95 border border-teal-600/25 dark:border-teal-400/25"
          >
            {/* Header + Patient / Doctor Mode Switcher */}
            <div className="relative p-3.5 bg-gradient-to-r from-[#0d5c75] via-[#0f766e] to-[#2a9d8f] text-white shrink-0 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2.5">
                  <div className="w-8 h-8 rounded-full bg-white/20 backdrop-blur-md flex items-center justify-center border border-white/25">
                    {role === "doctor" ? (
                      <Stethoscope className="w-4 h-4 text-teal-100" />
                    ) : (
                      <Bot className="w-4 h-4 text-teal-100" />
                    )}
                  </div>
                  <div>
                    <h3 className="font-bold text-xs sm:text-sm font-poppins leading-tight">
                      Groq Automation Copilot
                    </h3>
                    <p className="text-[10px] text-teal-100/85">
                      {role === "doctor"
                        ? "Acting on behalf of Doctor & Clinic"
                        : "Acting on behalf of Patient"}
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={toggleLiveVoice}
                    data-testid="live-voice-toggle"
                    className={`px-2.5 py-1 rounded-full text-[10px] font-semibold flex items-center gap-1 transition-all border ${
                      liveVoiceMode
                        ? "bg-rose-500 text-white border-rose-300 shadow-sm animate-pulse"
                        : "bg-white/15 hover:bg-white/25 text-white border-white/25"
                    }`}
                    title={liveVoiceMode ? "Stop Live Voice Mode" : "Start Live Voice (step-by-step while speaking)"}
                  >
                    <Radio className="w-3 h-3" />
                    <span>{liveVoiceMode ? "Live ON" : "Live Voice"}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setVoiceEnabled(!voiceEnabled)}
                    className="p-1.5 rounded-full hover:bg-white/20 text-white/85 hover:text-white transition-colors"
                    title={voiceEnabled ? "Mute voice readout" : "Enable voice readout"}
                    aria-label={voiceEnabled ? "Mute voice readout" : "Enable voice readout"}
                  >
                    {voiceEnabled ? (
                      <Volume2 className="w-3.5 h-3.5 text-teal-100" />
                    ) : (
                      <VolumeX className="w-3.5 h-3.5 text-rose-200" />
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => setIsOpen(false)}
                    className="p-1.5 rounded-full hover:bg-white/20 text-white/85 hover:text-white transition-colors"
                    title="Close"
                    aria-label="Close Automation Copilot"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              {/* Clean Role Switcher: Patient vs Doctor */}
              <div className="grid grid-cols-2 gap-1 p-0.5 rounded-xl bg-black/20 border border-white/15">
                <button
                  type="button"
                  data-testid="role-patient-btn"
                  onClick={() => setRole("patient")}
                  className={`py-1 px-2 rounded-lg text-[10.5px] font-semibold flex items-center justify-center gap-1.5 transition-all ${
                    role === "patient"
                      ? "bg-white text-[#0d5c75] shadow-xs"
                      : "text-teal-50/85 hover:text-white"
                  }`}
                >
                  <User className="w-3 h-3" />
                  <span>Patient Mode</span>
                </button>
                <button
                  type="button"
                  data-testid="role-doctor-btn"
                  onClick={() => setRole("doctor")}
                  className={`py-1 px-2 rounded-lg text-[10.5px] font-semibold flex items-center justify-center gap-1.5 transition-all ${
                    role === "doctor"
                      ? "bg-white text-[#0d5c75] shadow-xs"
                      : "text-teal-50/85 hover:text-white"
                  }`}
                >
                  <Stethoscope className="w-3 h-3" />
                  <span>Doctor Mode</span>
                </button>
              </div>
            </div>

            {/* Live Status Strip */}
            <div className="px-3.5 py-2 bg-slate-900 text-teal-300 border-b border-teal-900/40 text-xs flex items-center justify-between gap-2 shrink-0">
              <div className="flex items-center gap-2 overflow-hidden">
                <span className="relative flex h-2 w-2 shrink-0">
                  <span
                    className={`animate-ping absolute inline-flex h-full w-full rounded-full opacity-75 ${
                      liveVoiceMode
                        ? "bg-rose-400"
                        : isProcessing || isExecuting
                        ? "bg-amber-400"
                        : "bg-emerald-400"
                    }`}
                  />
                  <span
                    className={`relative inline-flex rounded-full h-2 w-2 ${
                      liveVoiceMode
                        ? "bg-rose-500"
                        : isProcessing || isExecuting
                        ? "bg-amber-500"
                        : "bg-emerald-500"
                    }`}
                  />
                </span>
                <span className="truncate font-mono text-[10.5px] text-slate-200" data-testid="copilot-status">
                  {statusMessage}
                </span>
              </div>
              <div className="flex items-center gap-1 text-[9px] font-mono text-teal-400/80 uppercase shrink-0">
                <Cpu className="w-2.5 h-2.5" />
                <span>{isProcessing || isExecuting ? "GROQ" : liveVoiceMode ? "LIVE" : "READY"}</span>
              </div>
            </div>

            {/* Scrollable Body */}
            <div className="overflow-y-auto flex-1 divide-y divide-slate-200/70 dark:divide-slate-800">
              {/* Live Voice Streaming Transcript Banner */}
              {(liveVoiceMode || interimTranscript || voiceError) && (
                <div
                  className="px-3.5 py-2.5 bg-gradient-to-r from-rose-50 via-white to-teal-50/60 dark:from-rose-950/30 dark:via-slate-900 dark:to-teal-950/20"
                  data-testid="live-voice-panel"
                >
                  {voiceError ? (
                    <div className="flex items-start gap-2 text-[11px] text-rose-700 dark:text-rose-300">
                      <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                      <span>{voiceError}</span>
                    </div>
                  ) : (
                    <div className="space-y-1">
                      <div className="flex items-center justify-between">
                        <span className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-rose-600 dark:text-rose-400">
                          <span className="inline-flex gap-0.5 items-end h-3">
                            <span className="w-0.5 bg-rose-500 rounded-full animate-bounce h-2" />
                            <span className="w-0.5 bg-rose-500 rounded-full animate-bounce h-3 [animation-delay:120ms]" />
                            <span className="w-0.5 bg-rose-500 rounded-full animate-bounce h-1.5 [animation-delay:240ms]" />
                          </span>
                          {isListening ? "Listening Live — Speak Step by Step" : "Live Voice Active"}
                        </span>
                        <button
                          type="button"
                          onClick={stopLiveVoice}
                          className="text-[10px] font-semibold text-slate-500 hover:text-rose-600"
                        >
                          Stop
                        </button>
                      </div>
                      <p
                        className="text-xs text-slate-800 dark:text-slate-100 min-h-[18px] italic"
                        data-testid="live-voice-transcript"
                      >
                        {interimTranscript
                          ? `"${interimTranscript}..."`
                          : lastSpokenClause
                          ? `Last step: "${lastSpokenClause}"`
                          : role === "doctor"
                          ? 'Try: "Show clinic summary" or "Write a prescription for Ahmed Khan"'
                          : 'Try: "Book an appointment for myself tomorrow at 3 PM"'}
                      </p>
                    </div>
                  )}
                </div>
              )}

              {/* Confirmed Appointment Receipt Card */}
              {confirmedBooking && (
                <div
                  className="p-3.5 bg-emerald-50/90 dark:bg-emerald-950/30 space-y-2"
                  data-testid="booking-confirmed-card"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <div className="w-7 h-7 rounded-full bg-emerald-600 text-white flex items-center justify-center shrink-0">
                        <CheckCircle2 className="w-4 h-4" />
                      </div>
                      <div>
                        <p className="text-xs font-bold text-emerald-900 dark:text-emerald-200">
                          Appointment Confirmed
                        </p>
                        <p className="text-[10px] font-mono text-emerald-700 dark:text-emerald-400">
                          ID: {confirmedBooking.id}
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setConfirmedBooking(null)}
                      className="text-emerald-700/70 hover:text-emerald-900 dark:text-emerald-400 p-0.5"
                      aria-label="Dismiss confirmation"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  <div className="grid grid-cols-2 gap-1.5 text-[11px] bg-white/80 dark:bg-slate-900/70 rounded-xl p-2.5 border border-emerald-200 dark:border-emerald-800/60">
                    <div className="flex items-center gap-1.5 text-slate-700 dark:text-slate-200 truncate">
                      <User className="w-3 h-3 text-[#0d5c75] shrink-0" />
                      <span className="truncate font-semibold">{confirmedBooking.name}</span>
                    </div>
                    <div className="flex items-center gap-1.5 text-slate-700 dark:text-slate-200 truncate">
                      <Phone className="w-3 h-3 text-[#0d5c75] shrink-0" />
                      <span className="truncate">{confirmedBooking.phone}</span>
                    </div>
                    <div className="flex items-center gap-1.5 text-slate-700 dark:text-slate-200">
                      <Calendar className="w-3 h-3 text-[#2a9d8f] shrink-0" />
                      <span>{confirmedBooking.date}</span>
                    </div>
                    <div className="flex items-center gap-1.5 text-slate-700 dark:text-slate-200">
                      <Clock className="w-3 h-3 text-[#2a9d8f] shrink-0" />
                      <span>{confirmedBooking.displayTime}</span>
                    </div>
                  </div>

                  <p className="text-[10.5px] text-emerald-900/90 dark:text-emerald-200/90">
                    <span className="font-semibold">
                      {confirmedBooking.sessionType === "video" ? "Video Consultation" : "In-Clinic Visit"}:
                    </span>{" "}
                    {confirmedBooking.problem}
                  </p>
                  {confirmedBooking.adjustedNote && (
                    <p className="text-[10px] text-amber-800 dark:text-amber-300 bg-amber-100/70 dark:bg-amber-950/40 px-2 py-1 rounded-lg">
                      {confirmedBooking.adjustedNote}
                    </p>
                  )}

                  <div className="flex items-center gap-2 pt-0.5">
                    <button
                      type="button"
                      onClick={() => router.push("/patient-portal/")}
                      className="flex-1 py-1.5 px-2.5 rounded-lg bg-[#0d5c75] hover:bg-[#0a4a5e] text-white text-[11px] font-semibold flex items-center justify-center gap-1.5 transition-colors"
                    >
                      <span>Open Patient Portal</span>
                      <ExternalLink className="w-3 h-3" />
                    </button>
                  </div>
                </div>
              )}

              {/* Rich Structured Action Result Card (Doctor & Patient Tools) */}
              {actionResult && (
                <div
                  className="p-3.5 bg-slate-50/95 dark:bg-slate-900/90 space-y-2"
                  data-testid="action-result-card"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <p className="text-xs font-bold text-[#0d5c75] dark:text-teal-300">{actionResult.title}</p>
                      {actionResult.subtitle && (
                        <p className="text-[10px] text-slate-500 dark:text-slate-400">{actionResult.subtitle}</p>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => setActionResult(null)}
                      className="text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 p-0.5"
                      aria-label="Close result"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  {actionResult.summaryText && (
                    <p className="text-[11.5px] leading-relaxed text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800/80 p-2.5 rounded-xl border border-slate-200/80 dark:border-slate-700">
                      {actionResult.summaryText}
                    </p>
                  )}

                  {actionResult.metrics && actionResult.metrics.length > 0 && (
                    <div className="grid grid-cols-2 gap-1.5">
                      {actionResult.metrics.map((m, idx) => (
                        <div
                          key={idx}
                          className="px-2.5 py-1.5 rounded-xl bg-white dark:bg-slate-800/80 border border-slate-200/80 dark:border-slate-700"
                        >
                          <p className="text-[9.5px] uppercase tracking-wider text-slate-400 font-semibold">
                            {m.label}
                          </p>
                          <p className="text-xs font-bold text-slate-900 dark:text-white">{m.value}</p>
                        </div>
                      ))}
                    </div>
                  )}

                  {actionResult.slots && actionResult.slots.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {actionResult.slots.map((slot, idx) => (
                        <button
                          key={idx}
                          type="button"
                          onClick={() =>
                            enqueueInstruction(
                              `Book an appointment for myself on ${actionResult.slotDate} at ${slot.time}`,
                              false
                            )
                          }
                          className="px-2.5 py-1 rounded-lg text-[10.5px] font-semibold bg-teal-50 dark:bg-teal-950/60 text-[#0d5c75] dark:text-teal-200 border border-teal-300/80 dark:border-teal-700 hover:bg-[#0d5c75] hover:text-white transition-colors"
                        >
                          {slot.time}
                        </button>
                      ))}
                    </div>
                  )}

                  {actionResult.items && actionResult.items.length > 0 && (
                    <div className="space-y-1.5">
                      {actionResult.items.map((item, idx) => (
                        <div
                          key={idx}
                          className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-xl bg-white dark:bg-slate-800/80 border border-slate-200/80 dark:border-slate-700"
                        >
                          <div className="min-w-0">
                            <p className="text-[11px] font-semibold text-slate-800 dark:text-slate-100 truncate">
                              {item.title}
                            </p>
                            {item.subtitle && (
                              <p className="text-[10px] text-slate-500 dark:text-slate-400 truncate">
                                {item.subtitle}
                              </p>
                            )}
                          </div>
                          <div className="flex items-center gap-1.5 shrink-0">
                            {item.badge && (
                              <span className="text-[9px] font-bold px-1.5 py-0.5 rounded-md bg-teal-100/80 dark:bg-teal-900/50 text-[#0d5c75] dark:text-teal-300">
                                {item.badge}
                              </span>
                            )}
                            {item.actionPrompt && item.actionLabel && (
                              <button
                                type="button"
                                onClick={() => enqueueInstruction(item.actionPrompt!, false)}
                                className="text-[9.5px] font-semibold px-2 py-0.5 rounded-md bg-[#0d5c75] text-white hover:bg-[#0a4a5e]"
                              >
                                {item.actionLabel}
                              </button>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {/* Interactive Live Booking Draft Card */}
              {bookingDraft?.active && (
                <div
                  className="p-3.5 bg-teal-50/75 dark:bg-teal-950/25 space-y-2.5"
                  data-testid="booking-draft-card"
                >
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-bold text-[#0d5c75] dark:text-teal-300 flex items-center gap-1.5">
                      <Calendar className="w-3.5 h-3.5" />
                      Live Appointment Draft
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        bookingDraftRef.current = null
                        setBookingDraft(null)
                      }}
                      className="text-[10px] text-slate-500 hover:text-rose-600"
                    >
                      Cancel
                    </button>
                  </div>

                  <p className="text-[10.5px] text-slate-600 dark:text-slate-300">
                    Speak step-by-step (e.g. &ldquo;My name is Ali Khan&rdquo;, &ldquo;My phone is 0304 1234567&rdquo;) or edit below:
                  </p>

                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="block text-[9.5px] font-semibold uppercase text-slate-500 mb-0.5">
                        Full Name {!isValidPersonName(bookingDraft.name) && <span className="text-rose-500">*</span>}
                      </label>
                      <input
                        type="text"
                        value={bookingDraft.name}
                        onChange={(e) => {
                          const next = { ...bookingDraft, name: e.target.value }
                          bookingDraftRef.current = next
                          setBookingDraft(next)
                        }}
                        placeholder="Say or type name"
                        className="w-full px-2.5 py-1.5 text-xs rounded-lg bg-white dark:bg-slate-900 border border-teal-300/80 dark:border-teal-700 text-slate-900 dark:text-white outline-none focus:ring-2 focus:ring-[#2a9d8f]/30"
                      />
                    </div>
                    <div>
                      <label className="block text-[9.5px] font-semibold uppercase text-slate-500 mb-0.5">
                        Phone {bookingDraft.phone.replace(/\D/g, "").length < 9 && <span className="text-rose-500">*</span>}
                      </label>
                      <input
                        type="tel"
                        value={bookingDraft.phone}
                        onChange={(e) => {
                          const next = { ...bookingDraft, phone: e.target.value }
                          bookingDraftRef.current = next
                          setBookingDraft(next)
                        }}
                        placeholder="0304 699 6267"
                        className="w-full px-2.5 py-1.5 text-xs rounded-lg bg-white dark:bg-slate-900 border border-teal-300/80 dark:border-teal-700 text-slate-900 dark:text-white outline-none focus:ring-2 focus:ring-[#2a9d8f]/30"
                      />
                    </div>
                    <div>
                      <label className="block text-[9.5px] font-semibold uppercase text-slate-500 mb-0.5">
                        Date
                      </label>
                      <input
                        type="date"
                        value={bookingDraft.date}
                        onChange={(e) => {
                          const next = { ...bookingDraft, date: e.target.value }
                          bookingDraftRef.current = next
                          setBookingDraft(next)
                        }}
                        className="w-full px-2.5 py-1.5 text-xs rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-white outline-none"
                      />
                    </div>
                    <div>
                      <label className="block text-[9.5px] font-semibold uppercase text-slate-500 mb-0.5">
                        Time ({bookingDraft.displayTime})
                      </label>
                      <input
                        type="time"
                        value={bookingDraft.time}
                        onChange={(e) => {
                          const norm = normalizeBookingDateTime(bookingDraft.date, e.target.value)
                          const next = { ...bookingDraft, time: norm.time, displayTime: norm.displayTime }
                          bookingDraftRef.current = next
                          setBookingDraft(next)
                        }}
                        className="w-full px-2.5 py-1.5 text-xs rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-white outline-none"
                      />
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={handleConfirmDraftClick}
                    disabled={isExecuting}
                    className="w-full py-2 px-3 rounded-xl bg-gradient-to-r from-[#0d5c75] to-[#2a9d8f] hover:from-[#0a4a5e] hover:to-[#228579] text-white text-xs font-semibold flex items-center justify-center gap-1.5 shadow-sm disabled:opacity-50"
                  >
                    <Check className="w-3.5 h-3.5" />
                    <span>Confirm Appointment ({bookingDraft.date} at {bookingDraft.displayTime})</span>
                  </button>
                </div>
              )}

              {/* Live Step-by-Step Pipeline Timeline */}
              {timeline.length > 0 && (
                <div className="p-3 bg-slate-950/95 space-y-1.5 max-h-40 overflow-y-auto" data-testid="copilot-timeline">
                  <div className="flex items-center justify-between text-[9px] uppercase font-bold tracking-wider text-slate-400 px-1 mb-1">
                    <span className="flex items-center gap-1">
                      <Terminal className="w-3 h-3 text-teal-400" />
                      Live Step Execution
                    </span>
                    <span>
                      {timeline.filter((t) => t.status === "done").length} / {timeline.length}
                    </span>
                  </div>
                  {timeline.map((item, idx) => (
                    <motion.div
                      key={item.id}
                      initial={{ opacity: 0, x: -6 }}
                      animate={{ opacity: 1, x: 0 }}
                      className={`flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-xl border text-xs ${
                        item.status === "running"
                          ? "bg-teal-900/50 border-teal-500/60 text-teal-100"
                          : item.status === "done"
                          ? "bg-slate-900/60 border-emerald-800/50 text-slate-300"
                          : item.status === "error"
                          ? "bg-rose-950/40 border-rose-700/60 text-rose-200"
                          : "bg-slate-900/40 border-slate-800 text-slate-400"
                      }`}
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <span
                          className={`w-4 h-4 rounded-full flex items-center justify-center text-[9px] font-bold shrink-0 ${
                            item.status === "running"
                              ? "bg-teal-400 text-slate-950"
                              : item.status === "done"
                              ? "bg-emerald-500/25 text-emerald-400"
                              : item.status === "error"
                              ? "bg-rose-500/25 text-rose-300"
                              : "bg-slate-800 text-slate-500"
                          }`}
                        >
                          {item.status === "done" ? "✓" : item.status === "error" ? "!" : idx + 1}
                        </span>
                        <div className="truncate">
                          <span className="font-medium text-[11px]">{getStepDisplayLabel(item.step)}</span>
                          {item.detail && (
                            <span className="ml-1.5 font-mono text-[9.5px] text-slate-400">
                              — {item.detail}
                            </span>
                          )}
                        </div>
                      </div>
                      <span className="shrink-0 text-[9px] font-bold uppercase">
                        {item.status === "running" ? (
                          <Loader2 className="w-3 h-3 animate-spin text-teal-300" />
                        ) : item.status === "done" ? (
                          <span className="text-emerald-400">Done</span>
                        ) : item.status === "error" ? (
                          <span className="text-rose-400">Notice</span>
                        ) : (
                          <span className="text-slate-500">Next</span>
                        )}
                      </span>
                    </motion.div>
                  ))}
                </div>
              )}

              {/* Role-Aware Quick Actions */}
              <div className="p-3 bg-slate-50/80 dark:bg-slate-900/80">
                <div className="text-[10px] font-semibold text-gray-500 dark:text-slate-400 mb-1.5 flex items-center gap-1">
                  <Sparkles className="w-3 h-3 text-[#0d5c75] dark:text-teal-400" />
                  <span>{role === "doctor" ? "Doctor & Clinic Actions" : "Patient Actions"}</span>
                </div>

                {role === "doctor" ? (
                  <div className="grid grid-cols-2 gap-1.5">
                    <button
                      type="button"
                      onClick={() => enqueueInstruction("Show clinic summary", false)}
                      className="group flex items-center justify-between px-2.5 py-1.5 rounded-xl bg-teal-50/90 dark:bg-teal-950/40 border border-teal-300/80 dark:border-teal-700/80 text-left transition-all hover:border-[#0d5c75]"
                    >
                      <span className="text-[10.5px] font-semibold text-[#0d5c75] dark:text-teal-200 flex items-center gap-1.5">
                        <BarChart3 className="w-3 h-3 shrink-0" />
                        Clinic Summary
                      </span>
                      <ArrowRight className="w-2.5 h-2.5 text-[#0d5c75]" />
                    </button>
                    <button
                      type="button"
                      onClick={() => enqueueInstruction("Find patient Bashir", false)}
                      className="group flex items-center justify-between px-2.5 py-1.5 rounded-xl bg-white dark:bg-slate-800/90 border border-slate-200 dark:border-slate-700 text-left transition-all hover:border-[#0d5c75]/50"
                    >
                      <span className="text-[10.5px] font-medium text-gray-700 dark:text-slate-300 flex items-center gap-1.5">
                        <Search className="w-3 h-3 shrink-0" />
                        Find Patients
                      </span>
                      <ArrowRight className="w-2.5 h-2.5 text-gray-400" />
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        enqueueInstruction(
                          "Write a prescription for Ahmed Khan: L4-L5 Gonstead adjustment and postural exercises",
                          false
                        )
                      }
                      className="group flex items-center justify-between px-2.5 py-1.5 rounded-xl bg-white dark:bg-slate-800/90 border border-slate-200 dark:border-slate-700 text-left transition-all hover:border-[#0d5c75]/50"
                    >
                      <span className="text-[10.5px] font-medium text-gray-700 dark:text-slate-300 flex items-center gap-1.5">
                        <FileText className="w-3 h-3 shrink-0" />
                        Issue Prescription
                      </span>
                      <ArrowRight className="w-2.5 h-2.5 text-gray-400" />
                    </button>
                    <button
                      type="button"
                      onClick={() => enqueueInstruction("Record cash payment of 3000 for Ahmed Khan", false)}
                      className="group flex items-center justify-between px-2.5 py-1.5 rounded-xl bg-white dark:bg-slate-800/90 border border-slate-200 dark:border-slate-700 text-left transition-all hover:border-[#0d5c75]/50"
                    >
                      <span className="text-[10.5px] font-medium text-gray-700 dark:text-slate-300 flex items-center gap-1.5">
                        <CreditCard className="w-3 h-3 shrink-0" />
                        Record Payment
                      </span>
                      <ArrowRight className="w-2.5 h-2.5 text-gray-400" />
                    </button>
                  </div>
                ) : (
                  <div className="grid grid-cols-2 gap-1.5">
                    <button
                      type="button"
                      onClick={() => enqueueInstruction("Book an appointment for myself tomorrow at 11 AM", false)}
                      className="group flex items-center justify-between px-2.5 py-1.5 rounded-xl bg-teal-50/90 dark:bg-teal-950/40 border border-teal-300/80 dark:border-teal-700/80 text-left transition-all hover:border-[#0d5c75]"
                    >
                      <span className="text-[10.5px] font-semibold text-[#0d5c75] dark:text-teal-200 flex items-center gap-1.5">
                        <Calendar className="w-3 h-3 shrink-0" />
                        Book For Myself
                      </span>
                      <ArrowRight className="w-2.5 h-2.5 text-[#0d5c75]" />
                    </button>
                    <button
                      type="button"
                      onClick={() => enqueueInstruction("Check available time slots for tomorrow", false)}
                      className="group flex items-center justify-between px-2.5 py-1.5 rounded-xl bg-white dark:bg-slate-800/90 border border-slate-200 dark:border-slate-700 text-left transition-all hover:border-[#0d5c75]/50"
                    >
                      <span className="text-[10.5px] font-medium text-gray-700 dark:text-slate-300 flex items-center gap-1.5">
                        <Clock className="w-3 h-3 shrink-0" />
                        Open Slots
                      </span>
                      <ArrowRight className="w-2.5 h-2.5 text-gray-400" />
                    </button>
                    <button
                      type="button"
                      onClick={() => enqueueInstruction("Show my appointments", false)}
                      className="group flex items-center justify-between px-2.5 py-1.5 rounded-xl bg-white dark:bg-slate-800/90 border border-slate-200 dark:border-slate-700 text-left transition-all hover:border-[#0d5c75]/50"
                    >
                      <span className="text-[10.5px] font-medium text-gray-700 dark:text-slate-300 flex items-center gap-1.5">
                        <UserPlus className="w-3 h-3 shrink-0" />
                        My Appointments
                      </span>
                      <ArrowRight className="w-2.5 h-2.5 text-gray-400" />
                    </button>
                    <button
                      type="button"
                      onClick={() => enqueueInstruction("Open spinal assessment", false)}
                      className="group flex items-center justify-between px-2.5 py-1.5 rounded-xl bg-white dark:bg-slate-800/90 border border-slate-200 dark:border-slate-700 text-left transition-all hover:border-[#0d5c75]/50"
                    >
                      <span className="text-[10.5px] font-medium text-gray-700 dark:text-slate-300">
                        Spinal Assessment
                      </span>
                      <ArrowRight className="w-2.5 h-2.5 text-gray-400" />
                    </button>
                  </div>
                )}
              </div>
            </div>

            {/* Input & Live Voice Mic Bar */}
            <div className="p-3 bg-white dark:bg-slate-900 border-t border-slate-200/80 dark:border-slate-800 flex items-center gap-2 shrink-0">
              <motion.button
                type="button"
                whileTap={{ scale: 0.9 }}
                onClick={toggleLiveVoice}
                className={`p-2.5 rounded-full transition-all flex items-center justify-center shrink-0 ${
                  liveVoiceMode
                    ? "bg-rose-500 text-white animate-pulse ring-4 ring-rose-200 dark:ring-rose-900/60"
                    : "bg-teal-50 dark:bg-teal-950/60 text-[#0d5c75] dark:text-teal-300 hover:bg-teal-100 border border-[#0d5c75]/20"
                }`}
                title={liveVoiceMode ? "Live Voice ON — tap to stop" : "Start Live Voice (step-by-step while speaking)"}
                aria-label={liveVoiceMode ? "Stop live voice" : "Start live voice"}
              >
                {liveVoiceMode ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
              </motion.button>

              <div className="relative flex-1">
                <input
                  type="text"
                  data-testid="copilot-prompt-input"
                  value={inputText}
                  onChange={(e) => setInputText(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") handleManualSubmit()
                  }}
                  placeholder={
                    role === "doctor"
                      ? "Doctor command: summary, prescription, payment..."
                      : "Patient command: book, check slots, navigate..."
                  }
                  className="w-full bg-slate-100/90 dark:bg-slate-800 text-slate-900 dark:text-white placeholder:text-gray-400 text-xs px-3.5 py-2.5 rounded-full border border-slate-200 dark:border-slate-700 focus:border-[#0d5c75]/50 focus:bg-white dark:focus:bg-slate-800 focus:ring-2 focus:ring-[#0d5c75]/15 outline-none transition-all"
                />
              </div>

              <motion.button
                type="button"
                data-testid="copilot-send-btn"
                whileTap={{ scale: 0.9 }}
                onClick={handleManualSubmit}
                disabled={isProcessing || !inputText.trim()}
                className="p-2.5 rounded-full bg-gradient-to-r from-[#0d5c75] to-[#2a9d8f] hover:from-[#0a4a5c] hover:to-[#238276] text-white disabled:opacity-40 transition-all shrink-0 flex items-center justify-center"
                title="Run command"
                aria-label="Run command"
              >
                <Send className="w-3.5 h-3.5" />
              </motion.button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}

export default SystemAutomationCopilot
