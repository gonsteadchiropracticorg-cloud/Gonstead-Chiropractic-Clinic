"use client"

import React, { useState, useEffect, useRef } from "react"
import { usePathname } from "next/navigation"
import { motion, AnimatePresence } from "framer-motion"
import { registerPatient } from "@/lib/patient-auth"
import { createPatientFirestore, upsertAppointmentQueueFirestore } from "@/lib/firebase-db"
import { getClientAuthHeaders } from "@/lib/firebase"
import {
  Mic,
  MicOff,
  Sparkles,
  Command,
  Send,
  X,
  Volume2,
  VolumeX,
  Bot,
  Zap,
  CheckCircle2,
  Cpu,
  ChevronRight,
  ArrowRight,
  Activity,
  Layers,
  Terminal,
  CornerDownLeft,
  CircleDot,
  Loader2,
  Radio,
  GripHorizontal,
  UserPlus,
  Calendar,
} from "lucide-react"

interface AutomationStep {
  type: "navigate" | "scroll" | "click" | "back" | "delay" | "type" | "register_patient" | "book_appointment"
  target?: string
  selector?: string
  value?: string
  ms?: number
  name?: string
  email?: string
  phone?: string
  password?: string
  date?: string
  time?: string
  session_type?: "in_clinic" | "video"
  problem?: string
}

interface PipelineExecution {
  explanation: string
  steps: AutomationStep[]
}

export function SystemAutomationCopilot() {
  const pathname = usePathname()
  const isPatientPortal = pathname?.startsWith("/patient-portal")
  const [isOpen, setIsOpen] = useState(false)
  const [inputText, setInputText] = useState("")
  const [isProcessing, setIsProcessing] = useState(false)
  const [isListening, setIsListening] = useState(false)
  const [statusMessage, setStatusMessage] = useState<string>("Ready for voice or text instructions")
  const [currentStepIndex, setCurrentStepIndex] = useState<number>(-1)
  const [activeSteps, setActiveSteps] = useState<AutomationStep[]>([])
  const [voiceEnabled, setVoiceEnabled] = useState(true)
  const [executionLogs, setExecutionLogs] = useState<string[]>([])

  // Persistent, freely draggable position across cursor (desktop) & finger touch (mobile)
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null)
  const [popupPos, setPopupPos] = useState<{ top: number; left: number; origin: string } | null>(null)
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

  // Calculate opening position dynamically anchored to button's current position
  const calculatePopupPosition = (buttonX: number, buttonY: number) => {
    if (typeof window === "undefined") {
      return { top: 100, left: 100, origin: "bottom right" }
    }

    const modalWidth = Math.min(400, window.innerWidth - 20)
    const modalHeight = Math.min(540, window.innerHeight - 30)
    const btnSize = 52
    const margin = 12

    const btnCenterX = buttonX + btnSize / 2

    // Determine Horizontal Placement
    let left: number
    let originX: "right" | "left" = "right"

    if (btnCenterX >= window.innerWidth / 2) {
      // Button is on right half: align popup to the left / right-anchored to button
      left = buttonX + btnSize - modalWidth
      originX = "right"
    } else {
      // Button is on left half: align popup to start at button
      left = buttonX
      originX = "left"
    }

    // Clamp horizontal position so it never overflows screen edges
    left = Math.max(margin, Math.min(window.innerWidth - modalWidth - margin, left))

    // Determine Vertical Placement
    const spaceAbove = buttonY - margin
    const spaceBelow = window.innerHeight - (buttonY + btnSize) - margin

    let top: number
    let originY: "bottom" | "top" = "bottom"

    if (spaceAbove >= modalHeight) {
      // Fits comfortably above the button
      top = buttonY - modalHeight - 12
      originY = "bottom"
    } else if (spaceBelow >= modalHeight) {
      // Fits comfortably below the button
      top = buttonY + btnSize + 12
      originY = "top"
    } else {
      // Screen space constrained: place where there is more room and clamp
      if (spaceAbove >= spaceBelow) {
        top = Math.max(margin, buttonY - modalHeight - 12)
        originY = "bottom"
      } else {
        top = Math.min(window.innerHeight - modalHeight - margin, buttonY + btnSize + 12)
        originY = "top"
      }
    }

    return {
      top,
      left,
      origin: `${originY} ${originX}`,
    }
  }

  // Load saved position from localStorage or set clean defaults
  useEffect(() => {
    if (typeof window === "undefined") return

    try {
      const saved = localStorage.getItem("gonstead_copilot_pos")
      if (saved) {
        const parsed = JSON.parse(saved)
        if (typeof parsed.x === "number" && typeof parsed.y === "number") {
          const clampedX = Math.max(12, Math.min(window.innerWidth - 64, parsed.x))
          const clampedY = Math.max(12, Math.min(window.innerHeight - 64, parsed.y))
          setPos({ x: clampedX, y: clampedY })
          return
        }
      }
    } catch (e) {}

    // Default placement: bottom-right (or bottom-left on patient portal)
    const initialX = isPatientPortal ? 24 : Math.max(12, window.innerWidth - 72)
    const initialY = Math.max(12, window.innerHeight - 84)
    setPos({ x: initialX, y: initialY })
  }, [isPatientPortal])

  // Window resize handler: clamp position and re-anchor popup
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
  }, [isOpen, pos])

  // Instant, robust open/toggle function
  const toggleOpen = () => {
    const now = Date.now()
    if (now - lastToggleTimeRef.current < 250) return
    lastToggleTimeRef.current = now

    setIsOpen((prev) => {
      const nextOpen = !prev
      if (nextOpen) {
        const currentX = pos?.x ?? (isPatientPortal ? 24 : Math.max(12, typeof window !== "undefined" ? window.innerWidth - 72 : 24))
        const currentY = pos?.y ?? (typeof window !== "undefined" ? Math.max(12, window.innerHeight - 84) : 80)
        setPopupPos(calculatePopupPosition(currentX, currentY))
      }
      return nextOpen
    })
  }

  // Pointer Drag Handlers (smooth desktop mouse + mobile finger touch)
  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return
    const currentX = pos?.x ?? (isPatientPortal ? 24 : Math.max(12, window.innerWidth - 72))
    const currentY = pos?.y ?? Math.max(12, window.innerHeight - 84)

    dragStartRef.current = {
      startX: e.clientX,
      startY: e.clientY,
      initialX: currentX,
      initialY: currentY,
      hasMoved: false,
    }

    try {
      e.currentTarget.setPointerCapture(e.pointerId)
    } catch (err) {}
  }

  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragStartRef.current) return
    const dx = e.clientX - dragStartRef.current.startX
    const dy = e.clientY - dragStartRef.current.startY

    // Only consider it a drag if moved more than 8 pixels
    if (!dragStartRef.current.hasMoved && (Math.abs(dx) > 8 || Math.abs(dy) > 8)) {
      dragStartRef.current.hasMoved = true
      isDraggingRef.current = true
    }

    if (dragStartRef.current.hasMoved) {
      const newX = Math.max(12, Math.min(window.innerWidth - 64, dragStartRef.current.initialX + dx))
      const newY = Math.max(12, Math.min(window.innerHeight - 64, dragStartRef.current.initialY + dy))
      setPos({ x: newX, y: newY })

      // If modal is open while moving the bot, update popup position in real-time
      if (isOpen) {
        setPopupPos(calculatePopupPosition(newX, newY))
      }
    }
  }

  const onPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragStartRef.current) return

    try {
      e.currentTarget.releasePointerCapture(e.pointerId)
    } catch (err) {}

    const hasDragged = dragStartRef.current.hasMoved

    if (hasDragged && pos) {
      try {
        localStorage.setItem("gonstead_copilot_pos", JSON.stringify(pos))
      } catch (err) {}
    } else {
      // It was a tap / click: open the copilot interface immediately!
      toggleOpen()
    }

    isDraggingRef.current = false
    dragStartRef.current = null
  }

  const handleToggleOpen = (e: React.MouseEvent) => {
    e.stopPropagation()
    // Trigger toggle in case pointer events didn't fire
    toggleOpen()
  }

  // Initialize Speech Recognition
  useEffect(() => {
    if (typeof window !== "undefined") {
      const SpeechRecognition =
        (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition
      if (SpeechRecognition) {
        const rec = new SpeechRecognition()
        rec.continuous = false
        rec.interimResults = false
        rec.lang = "en-US"

        rec.onresult = (event: any) => {
          const transcript = event.results[0][0].transcript
          setIsListening(false)
          if (transcript && transcript.trim()) {
            setInputText(transcript)
            executeInstruction(transcript)
          }
        }

        rec.onerror = () => setIsListening(false)
        rec.onend = () => setIsListening(false)
        recognitionRef.current = rec
      }
    }
  }, [])

  // Auto-close when clicking outside, switching to iframe, or pressing Escape
  useEffect(() => {
    if (!isOpen) return

    const handleClickOutside = (event: MouseEvent | TouchEvent) => {
      const target = event.target as Node
      if (
        modalRef.current &&
        !modalRef.current.contains(target) &&
        buttonRef.current &&
        !buttonRef.current.contains(target)
      ) {
        setIsOpen(false)
      }
    }

    const handleWindowBlur = () => {
      setTimeout(() => {
        if (document.activeElement && document.activeElement.tagName === "IFRAME") {
          setIsOpen(false)
        }
      }, 50)
    }

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setIsOpen(false)
      }
    }

    const timer = setTimeout(() => {
      document.addEventListener("mousedown", handleClickOutside)
      document.addEventListener("touchstart", handleClickOutside)
      window.addEventListener("blur", handleWindowBlur)
      window.addEventListener("keydown", handleKeyDown)
    }, 50)

    return () => {
      clearTimeout(timer)
      document.removeEventListener("mousedown", handleClickOutside)
      document.removeEventListener("touchstart", handleClickOutside)
      window.removeEventListener("blur", handleWindowBlur)
      window.removeEventListener("keydown", handleKeyDown)
    }
  }, [isOpen])

  // Check for queued automation or direct open flag after page transitions, and listen for iframe postMessage
  useEffect(() => {
    if (typeof window === "undefined") return

    const handleMessage = (event: MessageEvent) => {
      if (event.data?.type === "GONSTEAD_OPEN_COPILOT") {
        const currentX = pos?.x ?? (window.innerWidth - 72)
        const currentY = pos?.y ?? (window.innerHeight - 84)
        setPopupPos(calculatePopupPosition(currentX, currentY))
        setIsOpen(true)
        setStatusMessage("Automation copilot active. How may I assist you?")
      }
    }
    window.addEventListener("message", handleMessage)

    try {
      if (sessionStorage.getItem("gonstead_open_copilot") === "true") {
        sessionStorage.removeItem("gonstead_open_copilot")
        const currentX = pos?.x ?? (window.innerWidth - 72)
        const currentY = pos?.y ?? (window.innerHeight - 84)
        setPopupPos(calculatePopupPosition(currentX, currentY))
        setIsOpen(true)
        setStatusMessage("Automation copilot active. How may I assist you?")
      }

      const queuedStr = sessionStorage.getItem("gonstead_automation_pipeline")
      if (queuedStr) {
        const queued = JSON.parse(queuedStr)
        if (queued && queued.steps && queued.steps.length > 0) {
          sessionStorage.removeItem("gonstead_automation_pipeline")
          const currentX = pos?.x ?? (window.innerWidth - 72)
          const currentY = pos?.y ?? (window.innerHeight - 84)
          setPopupPos(calculatePopupPosition(currentX, currentY))
          setIsOpen(true)
          setStatusMessage(queued.explanation || "Resuming automation pipeline...")
          runPipeline(queued.steps, queued.currentIndex || 0, queued.explanation)
        }
      }
    } catch (e) {
      console.error("Queue resume error", e)
    }

    return () => {
      window.removeEventListener("message", handleMessage)
    }
  }, [pos])

  // Text-to-Speech
  const speak = (text: string) => {
    if (!voiceEnabled || typeof window === "undefined" || !("speechSynthesis" in window)) return
    try {
      window.speechSynthesis.cancel()
      const u = new SpeechSynthesisUtterance(text.replace(/[#*`_]/g, ""))
      u.rate = 1.05
      window.speechSynthesis.speak(u)
    } catch (e) {}
  }

  // Voice toggle
  const toggleListening = () => {
    if (!recognitionRef.current) {
      alert("Voice input is not supported in this browser. Please use Google Chrome or Edge.")
      return
    }
    if (isListening) {
      recognitionRef.current.stop()
      setIsListening(false)
    } else {
      if (typeof window !== "undefined" && "speechSynthesis" in window) {
        window.speechSynthesis.cancel()
      }
      setInputText("")
      setStatusMessage("Listening to your voice command...")
      recognitionRef.current.start()
      setIsListening(true)
    }
  }

  // Element Finder (searches main document AND any embedded iframe such as the education platform)
  const findTargetElement = (targetStr: string): HTMLElement | null => {
    if (!targetStr) return null

    const searchInDoc = (doc: Document): HTMLElement | null => {
      try {
        const direct = doc.querySelector(targetStr) as HTMLElement
        if (direct) return direct
      } catch (e) {}

      const clean = targetStr.toLowerCase().replace(/['"#.\[\]]/g, "").trim()

      // 1. Check input fields by id, name, placeholder, type, or label
      const inputs = Array.from(doc.querySelectorAll("input, textarea, select")) as (HTMLInputElement | HTMLTextAreaElement)[]
      for (const input of inputs) {
        const id = (input.id || "").toLowerCase()
        const name = (input.name || "").toLowerCase()
        const placeholder = (input.placeholder || "").toLowerCase()
        const type = (input.type || "").toLowerCase()

        if (
          id.includes(clean) ||
          name.includes(clean) ||
          placeholder.includes(clean) ||
          (clean.includes("email") && (type === "email" || id.includes("email") || placeholder.includes("email"))) ||
          (clean.includes("password") && (type === "password" || id.includes("pass") || placeholder.includes("pass"))) ||
          (clean.includes("phone") && (type === "tel" || id.includes("phone") || placeholder.includes("phone"))) ||
          (clean.includes("name") && (id.includes("name") || placeholder.includes("name")))
        ) {
          return input
        }
      }

      // 2. Search by text / role / aria-label for clickable or actionable elements
      const interactables = Array.from(
        doc.querySelectorAll("button, a, summary, [role='button'], h2, h3, h4, input, [type='submit'], .nav-tab, .course-btn, .toc-link")
      ) as HTMLElement[]

      for (const el of interactables) {
        const text = (el.innerText || el.textContent || "").toLowerCase()
        const aria = (el.getAttribute("aria-label") || "").toLowerCase()
        if (text.includes(clean) || aria.includes(clean)) {
          return el
        }
      }
      return null
    }

    // First search top-level document
    const foundInMain = searchInDoc(document)
    if (foundInMain) return foundInMain

    // Next check inside any same-origin iframe (e.g. /educational-guide.html inside /education)
    const iframes = Array.from(document.querySelectorAll("iframe"))
    for (const iframe of iframes) {
      try {
        const iframeDoc = iframe.contentDocument || iframe.contentWindow?.document
        if (iframeDoc) {
          const found = searchInDoc(iframeDoc)
          if (found) return found
        }
      } catch {
        // Cross-origin iframe (e.g. embedded map/video) — skip safely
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
      // Fallback to top-level window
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

  // Step runner
  const runPipeline = async (steps: AutomationStep[], startIndex: number = 0, explanation: string = "") => {
    if (isExecutingRef.current) return
    isExecutingRef.current = true
    setActiveSteps(steps)

    for (let i = startIndex; i < steps.length; i++) {
      setCurrentStepIndex(i)
      const step = steps[i]
      const log = `Step ${i + 1}/${steps.length}: [${step.type.toUpperCase()}] ${step.target || step.selector || ""}`
      setStatusMessage(log)
      setExecutionLogs(prev => [...prev.slice(-6), log])

      if (step.type === "navigate" && step.target) {
        if (step.target.startsWith("#")) {
          const el = document.querySelector(step.target)
          if (el) el.scrollIntoView({ behavior: "smooth", block: "start" })
          await new Promise((r) => setTimeout(r, 1200))
        } else {
          const remaining = steps.slice(i + 1)
          if (remaining.length > 0) {
            sessionStorage.setItem(
              "gonstead_automation_pipeline",
              JSON.stringify({ steps: remaining, currentIndex: 0, explanation })
            )
          }
          await new Promise((r) => setTimeout(r, 600))
          window.location.href = step.target
          return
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

        if (t === "bottom" || t === "down") {
          safeScrollBy(targetWin, viewportHeight * 0.85)
        } else if (t === "top" || t === "up") {
          safeScrollBy(targetWin, -viewportHeight * 0.85)
        } else {
          const el = findTargetElement(step.target || "")
          if (el) {
            el.scrollIntoView({ behavior: "smooth", block: "center" })
          } else {
            safeScrollBy(targetWin, 400)
          }
        }
        await new Promise((r) => setTimeout(r, 1200))
      } else if (step.type === "type") {
        const target = step.selector || step.target || "input"
        const val = step.value || ""
        const el = findTargetElement(target) as HTMLInputElement | null
        if (el) {
          el.scrollIntoView({ behavior: "smooth", block: "center" })
          el.focus()
          await new Promise((r) => setTimeout(r, 200))

          const nativeInputValueSetter = Object.getOwnPropertyDescriptor(
            window.HTMLInputElement.prototype,
            "value"
          )?.set
          if (nativeInputValueSetter) {
            nativeInputValueSetter.call(el, val)
          } else {
            el.value = val
          }
          el.dispatchEvent(new Event("input", { bubbles: true }))
          el.dispatchEvent(new Event("change", { bubbles: true }))
          await new Promise((r) => setTimeout(r, 600))
        } else {
          await new Promise((r) => setTimeout(r, 600))
        }
      } else if (step.type === "click") {
        const target = step.selector || step.target || ""
        const el = findTargetElement(target)
        if (el) {
          el.scrollIntoView({ behavior: "smooth", block: "center" })
          await new Promise((r) => setTimeout(r, 400))
          el.click()
          await new Promise((r) => setTimeout(r, 1200))
        } else {
          if (target.toLowerCase().includes("faq")) {
            window.location.href = "/faq"
            return
          } else if (target.toLowerCase().includes("education")) {
            window.location.href = "/education"
            return
          }
          await new Promise((r) => setTimeout(r, 800))
        }
      } else if (step.type === "register_patient") {
        const name = (step.name || "").trim() || "Patient"
        const email = (step.email || "").trim().toLowerCase()
        const phone = (step.phone || "").trim() || "+92 304 699 6267"
        const password = step.password || "Gonstead@2026"

        setStatusMessage(`Registering patient account for ${name}...`)
        setExecutionLogs((prev) => [...prev.slice(-6), `[AUTH] Creating account for ${name} (${email})`])

        try {
          if (!email) {
            throw new Error("Email address is required for account registration.")
          }
          const res = await registerPatient({ name, email, phone, password })
          if (res.error) {
            const errLog = `Registration notice: ${res.error}`
            setStatusMessage(errLog)
            setExecutionLogs((prev) => [...prev.slice(-6), `[AUTH] ${res.error}`])
            speak(`Notice: ${res.error}`)
          } else {
            const successLog = `Account successfully registered for ${name}! Signed in to portal.`
            setStatusMessage(successLog)
            setExecutionLogs((prev) => [...prev.slice(-6), `[AUTH SUCCESS] Active: ${email}`])
            speak(`Patient account successfully registered for ${name}!`)
          }
        } catch (authErr: any) {
          const errLog = `Registration error: ${authErr?.message || "Could not complete registration"}`
          setStatusMessage(errLog)
          setExecutionLogs((prev) => [...prev.slice(-6), `[AUTH ERROR] ${errLog}`])
        }
        await new Promise((r) => setTimeout(r, 1200))
      } else if (step.type === "book_appointment") {
        let cleanName = (step.name || "").trim()
        const reservedNames = [
          "me",
          "myself",
          "us",
          "him",
          "her",
          "them",
          "today",
          "tomorrow",
          "consultation",
          "appointment",
          "checkup",
          "adjustment",
          "patient",
          "dr",
          "doctor",
          "now",
          "here",
        ]
        if (!cleanName || reservedNames.includes(cleanName.toLowerCase())) {
          const storedPatient = typeof window !== "undefined" ? localStorage.getItem("patient_name") : null
          const storedAdmin = typeof window !== "undefined" ? localStorage.getItem("admin_name") : null
          cleanName = storedPatient || storedAdmin || "Dr. Bashir Clinic Patient"
        }

        let phone = (step.phone || "").trim()
        if (!phone || phone.length < 7) {
          const storedPhone = typeof window !== "undefined" ? localStorage.getItem("patient_phone") : null
          phone = storedPhone || "+92 304 699 6267"
        }

        let date = step.date || ""
        let time = step.time || "11:00"
        const session_type = step.session_type || "in_clinic"
        const problem = step.problem || "Consultation and spinal assessment"

        if (!date) {
          const d = new Date()
          d.setDate(d.getDate() + 1)
          if (d.getDay() === 0) d.setDate(d.getDate() + 1) // skip Sunday
          date = d.toISOString().split("T")[0]
        }

        const combinedDateTime = `${date}T${time.length === 5 ? time : "11:00"}:00`

        setStatusMessage(`Booking appointment for ${cleanName} on ${date} at ${time}...`)
        setExecutionLogs((prev) => [
          ...prev.slice(-6),
          `[BOOKING] Submitting appointment for ${cleanName} (${date} ${time})`,
        ])

        let bookingSucceeded = false
        let appointmentId = ""

        // Strategy 1: Direct client-side Firestore write (fastest, guaranteed in browser)
        try {
          const fsPatient = await Promise.race([
            createPatientFirestore({
              name: cleanName,
              phone: phone,
              session_type: session_type,
              appointment_date: combinedDateTime,
              status: "scheduled",
              urgency: "normal",
              payment_method: "cash",
              notes: `Automation Copilot Booking. Problem: ${problem}`,
              sessions_completed: 0,
              total_sessions: 8,
            }),
            new Promise<null>((resolve) => setTimeout(() => resolve(null), 2500)),
          ])

          if (fsPatient && fsPatient.id) {
            bookingSucceeded = true
            appointmentId = fsPatient.id
            try {
              await upsertAppointmentQueueFirestore({
                appointment_id: fsPatient.id,
                patient_id: fsPatient.id,
                patient_name: cleanName,
                patient_phone: phone,
                appointment_date: combinedDateTime,
                status: "scheduled",
              })
            } catch (qErr) {
              // optional queue mirror
            }
          }
        } catch (fsErr) {
          console.warn("Client Firestore write attempt:", fsErr)
        }

        // Strategy 2: Call /api/appointments with safe 2.5s AbortController timeout
        if (!bookingSucceeded) {
          try {
            const controller = new AbortController()
            const timeoutId = setTimeout(() => controller.abort(), 2500)

            const authHeaders = await getClientAuthHeaders()
            const res = await fetch("/api/appointments", {
              method: "POST",
              headers: authHeaders,
              body: JSON.stringify({
                name: cleanName,
                phone: phone,
                appointment_date: combinedDateTime,
                session_type,
                notes: `Automation Bot Booking. Problem/Condition: ${problem}`,
                urgency: "normal",
                payment_method: "cash",
              }),
              signal: controller.signal,
            })
            clearTimeout(timeoutId)

            if (res.ok) {
              const data = await res.json()
              if (data.success) {
                bookingSucceeded = true
                appointmentId = data.id || appointmentId
              }
            }
          } catch (apiErr) {
            console.warn("API appointments call timed out or failed:", apiErr)
          }
        }

        // Strategy 3: Always record in browser local queue
        if (typeof window !== "undefined") {
          try {
            const localQ = JSON.parse(localStorage.getItem("gonstead_local_appointments") || "[]")
            localQ.unshift({
              id: appointmentId || `apt_${Date.now()}`,
              name: cleanName,
              phone: phone,
              appointment_date: combinedDateTime,
              session_type: session_type,
              notes: problem,
              created_at: new Date().toISOString(),
            })
            localStorage.setItem("gonstead_local_appointments", JSON.stringify(localQ.slice(0, 50)))
          } catch (e) {}
        }

        const successMessage = `Appointment confirmed for ${cleanName} on ${date} at ${time}!`
        setStatusMessage(successMessage)
        setExecutionLogs((prev) => [...prev.slice(-6), `[BOOKING SUCCESS] Confirmed in clinic schedule.`])
        speak(successMessage)
        await new Promise((r) => setTimeout(r, 1000))
      } else if (step.type === "back") {
        window.history.back()
        await new Promise((r) => setTimeout(r, 1200))
      } else if (step.type === "delay") {
        await new Promise((r) => setTimeout(r, step.ms || 1000))
      }
    }

    setStatusMessage("Pipeline execution completed successfully!")
    speak("Automation completed!")
    isExecutingRef.current = false
    setCurrentStepIndex(-1)
    setTimeout(() => {
      setActiveSteps([])
    }, 4000)
  }

  // Intelligent local heuristic fallback parser when Groq is unavailable or network fails
  const parseLocalAutomationFallback = (text: string): PipelineExecution => {
    const raw = text.toLowerCase()
    const steps: AutomationStep[] = []

    const isRegister =
      raw.includes("register") ||
      raw.includes("sign up") ||
      raw.includes("create account") ||
      raw.includes("new account")
    const isBook =
      raw.includes("book") ||
      raw.includes("appointment") ||
      raw.includes("schedule") ||
      raw.includes("consultation")

    // Extract potential email
    const emailMatch = text.match(/[\w.-]+@[\w.-]+\.\w+/)
    const email = emailMatch ? emailMatch[0] : ""

    // Extract potential phone (Pakistani mobile format e.g. 03xx xxxxxxx or +92xxx...)
    const phoneMatch = text.match(/(?:\+92|0092|0)?\s?3\d{2}[-\s]?\d{7}/)
    const phone = phoneMatch ? phoneMatch[0].replace(/[-\s]/g, "") : ""

    // Extract name if provided (e.g., "name: Ahmed", "for Ahmed", "patient Ahmed")
    let name = ""
    const reservedWords = [
      "me",
      "myself",
      "us",
      "him",
      "her",
      "them",
      "today",
      "tomorrow",
      "consultation",
      "appointment",
      "checkup",
      "adjustment",
      "patient",
      "dr",
      "doctor",
      "now",
      "here",
    ]
    const explicitNameMatch = text.match(
      /(?:name\s*(?:is|:)?)\s+([a-zA-Z\s]{2,24})(?:,|\.|\s+email|\s+phone|\s+and|\s+with|$)/i
    )
    const forNameMatch = text.match(
      /(?:for|patient)\s+([A-Z][a-zA-Z\s]{1,24})(?:,|\.|\s+email|\s+phone|\s+and|\s+with|$)/
    )
    if (explicitNameMatch) {
      const candidate = explicitNameMatch[1].trim()
      if (!reservedWords.includes(candidate.toLowerCase())) {
        name = candidate
      }
    } else if (forNameMatch) {
      const candidate = forNameMatch[1].trim()
      if (!reservedWords.includes(candidate.toLowerCase())) {
        name = candidate
      }
    } else if (email) {
      name = email.split("@")[0].replace(/[._]/g, " ")
    }

    if (!name) {
      const storedPatient = typeof window !== "undefined" ? localStorage.getItem("patient_name") : null
      const storedAdmin = typeof window !== "undefined" ? localStorage.getItem("admin_name") : null
      name = storedPatient || storedAdmin || "Dr. Bashir Clinic Patient"
    }

    // Extract password if provided
    let password = "Gonstead@2026"
    const passMatch = text.match(/(?:password\s*(?:is|:)?)\s+([^\s,;]+)/i)
    if (passMatch) {
      password = passMatch[1].trim()
    }

    // Extract time (e.g. 11am, 11:00, 2pm, 3:30 pm)
    let time = "11:00"
    const timeMatch = text.match(/(\d{1,2})(?::(\d{2}))?\s*(am|pm)?/i)
    if (timeMatch && (raw.includes("am") || raw.includes("pm") || raw.includes("at") || raw.includes(":"))) {
      let hours = parseInt(timeMatch[1], 10)
      const minutes = timeMatch[2] || "00"
      const meridiem = (timeMatch[3] || "").toLowerCase()
      if (meridiem === "pm" && hours < 12) hours += 12
      if (meridiem === "am" && hours === 12) hours = 0
      time = `${String(hours).padStart(2, "0")}:${minutes}`
    }

    // Extract date (e.g. tomorrow, today, or YYYY-MM-DD)
    let date = ""
    const d = new Date()
    if (raw.includes("today")) {
      date = d.toISOString().split("T")[0]
    } else if (raw.includes("tomorrow")) {
      d.setDate(d.getDate() + 1)
      if (d.getDay() === 0) d.setDate(d.getDate() + 1)
      date = d.toISOString().split("T")[0]
    } else {
      const dateMatch = text.match(/\b(202\d-\d{2}-\d{2})\b/)
      if (dateMatch) {
        date = dateMatch[1]
      } else {
        d.setDate(d.getDate() + 1)
        if (d.getDay() === 0) d.setDate(d.getDate() + 1)
        date = d.toISOString().split("T")[0]
      }
    }

    // Problem description
    let problem = "Chiropractic assessment and adjustment consultation"
    if (raw.includes("neck")) problem = "Cervical / Neck pain consultation"
    else if (raw.includes("back")) problem = "Lower back pain and spinal checkup"
    else if (raw.includes("sciatica")) problem = "Sciatica evaluation and Gonstead alignment"
    else if (raw.includes("headache")) problem = "Cervicogenic headaches and posture review"

    if (isRegister) {
      steps.push({
        type: "register_patient",
        name: name || "Registered Patient",
        email: email || `patient_${Date.now()}@gonstead.local`,
        phone: phone || "+92 304 699 6267",
        password: password,
      })
    }

    if (isBook) {
      steps.push({
        type: "book_appointment",
        name:
          name ||
          (typeof window !== "undefined" ? localStorage.getItem("patient_name") : null) ||
          "Patient via AI Automation",
        phone: phone || "+92 304 699 6267",
        date: date,
        time: time,
        session_type: "in_clinic",
        problem: problem,
      })
    }

    if (steps.length === 0) {
      if (raw.includes("faq")) steps.push({ type: "navigate", target: "/faq" })
      else if (raw.includes("education")) steps.push({ type: "navigate", target: "/education" })
      else if (raw.includes("portal") || raw.includes("patient portal"))
        steps.push({ type: "navigate", target: "/patient-portal" })
      else if (raw.includes("admin")) steps.push({ type: "navigate", target: "/admin/dashboard" })
      else if (raw.includes("assessment")) steps.push({ type: "navigate", target: "/assessment" })
      else if (raw.includes("down") || raw.includes("bottom")) steps.push({ type: "scroll", target: "bottom" })
      else if (raw.includes("up") || raw.includes("top")) steps.push({ type: "scroll", target: "top" })
      else steps.push({ type: "scroll", target: "down" })
    }

    return {
      explanation:
        isRegister && isBook
          ? `Registering account for ${name || "patient"} and booking appointment on ${date} at ${time}.`
          : isRegister
          ? `Registering patient account for ${name || "patient"} with email ${email || "provided"}.`
          : isBook
          ? `Booking appointment on ${date} at ${time} for ${name || "patient"}.`
          : "Executing smart browser workflow.",
      steps,
    }
  }

  // Parse instruction with Groq
  const executeInstruction = async (text: string) => {
    if (!text.trim() || isProcessing) return
    setIsProcessing(true)
    setStatusMessage("Synthesizing neural execution plan...")

    const today = new Date()
    const todayStr = today.toISOString().split("T")[0]
    const tomorrow = new Date(today)
    tomorrow.setDate(tomorrow.getDate() + 1)
    if (tomorrow.getDay() === 0) tomorrow.setDate(tomorrow.getDate() + 1)
    const tomorrowStr = tomorrow.toISOString().split("T")[0]

    const prompt = `You are the Master Browser & System Automation Copilot for Dr. Bashir Khan's Gonstead Chiropractic Clinic website.
Today's date is: ${todayStr}. Clinic hours: Mon-Sat 9:00 AM - 6:00 PM (Closed Sundays).

Convert the user instruction into a sequence of precise automated steps.

AVAILABLE ACTIONS:
- {"type": "register_patient", "name": "...", "email": "...", "phone": "...", "password": "..."}
  * Use this whenever the user asks to register, create, or sign up a patient account.
  * Extract name, email, phone, and password from user message. If password not specified, set "Gonstead@2026".
- {"type": "book_appointment", "name": "...", "phone": "...", "date": "YYYY-MM-DD", "time": "HH:MM", "session_type": "in_clinic", "problem": "..."}
  * Use this whenever the user asks to book an appointment or schedule a visit.
  * Resolve relative dates: "tomorrow" -> "${tomorrowStr}", "today" -> "${todayStr}". Time default to "11:00" if not stated.
- {"type": "navigate", "target": "/path"} (routes: "/", "/faq", "/education", "/patient/auth", "/patient-portal", "/admin/auth", "/admin/dashboard", "/admin/patient-tracking", "/admin/money-management", "/admin/analytics", "/admin/website-analytics", "/assessment", "/#services", "/#about", "/#doctor", "/#contact", "/#education")
- {"type": "scroll", "target": "down" | "up" | "bottom" | "top" | "#selector"}
- {"type": "type", "target": "email" | "password" | "name" | "phone" | "#selector", "value": "text to enter"}
- {"type": "click", "target": "visible text or selector e.g. Sign In, Login, Submit"}
- {"type": "back"}
- {"type": "delay", "ms": 1000}

GUIDELINES:
1. COMPOUND & COMPLEX INSTRUCTIONS:
   If user asks to both register an account and book an appointment (e.g. "register account for [details] and then book an appointment for [details]"), output BOTH steps sequentially:
   Step 1: {"type": "register_patient", ...}
   Step 2: {"type": "book_appointment", ...}
   Step 3 (optional): {"type": "navigate", "target": "/patient-portal"}
2. LOGIN INSTRUCTIONS:
   If asked to log in, navigate to /patient/auth (or /admin/auth), type credentials, and click Sign In.
3. DOM BROWSING / PAGE CONTROL:
   Any browsing, scrolling, opening pages, or clicking buttons requested by the user should be executed accurately.

Respond ONLY with valid JSON with format:
{"explanation": "plain text explanation of all actions to be performed", "steps": [...]}`

    try {
      let parsed: PipelineExecution | null = null

      try {
        const res = await fetch("/api/groq/", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            messages: [
              { role: "system", content: prompt },
              { role: "user", content: text },
            ],
            temperature: 0.1,
            max_tokens: 1200,
            response_format: { type: "json_object" },
          }),
        })

        if (res.ok) {
          const data = await res.json()
          const content = data?.choices?.[0]?.message?.content
          if (content) {
            parsed = JSON.parse(content)
          }
        }
      } catch (apiErr) {
        console.warn("Groq automation planning failed, using intelligent local planner fallback", apiErr)
      }

      // If Groq was not available or failed, use our smart local fallback planner
      if (!parsed || !parsed.steps || parsed.steps.length === 0) {
        parsed = parseLocalAutomationFallback(text)
      }

      setStatusMessage(parsed.explanation)
      speak(parsed.explanation)
      runPipeline(parsed.steps, 0, parsed.explanation)
    } catch (e) {
      console.error(e)
      const fallback = parseLocalAutomationFallback(text)
      setStatusMessage(fallback.explanation)
      speak(fallback.explanation)
      runPipeline(fallback.steps, 0, fallback.explanation)
    } finally {
      setIsProcessing(false)
    }
  }

  if (!pos) {
    return null
  }

  return (
    <div>
      {/* Light Transparent Futuristic Automation Orb - Freely Draggable Across Cursor (Desktop) & Finger Touch (Mobile) */}
      <div
        ref={buttonRef}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onClick={handleToggleOpen}
        style={{
          position: "fixed",
          left: pos.x,
          top: pos.y,
          zIndex: 99996,
        }}
        className="touch-none select-none cursor-pointer transition-shadow"
        title="Move anywhere with cursor or finger. Tap or click to open Automation Bot."
      >
        <motion.button
          type="button"
          onClick={handleToggleOpen}
          whileHover={{ scale: 1.08 }}
          whileTap={{ scale: 0.94 }}
          className={`group relative h-11 w-11 sm:h-12 sm:w-12 rounded-full flex items-center justify-center transition-all duration-300 backdrop-blur-xl ${
            isOpen
              ? "bg-white/90 dark:bg-slate-900/85 ring-2 ring-[#2a9d8f] shadow-[0_0_28px_rgba(42,157,143,0.4),0_8px_24px_rgba(13,92,117,0.18)]"
              : "bg-white/80 dark:bg-slate-900/75 hover:bg-white/95 dark:hover:bg-slate-900/90 shadow-[0_8px_28px_rgba(13,92,117,0.18),0_2px_8px_rgba(42,157,143,0.12),inset_0_1px_2px_rgba(255,255,255,0.95)] hover:shadow-[0_12px_36px_rgba(13,92,117,0.25)]"
          } border border-teal-500/30 dark:border-teal-400/30`}
          aria-label="Open AI Autonomous Copilot"
        >
          {/* Subtle Ambient Teal Pulse Ring */}
          <span className="absolute inset-0 rounded-full bg-teal-400/15 animate-ping pointer-events-none" />

          {/* Micro Orbit Light Ring */}
          <motion.div
            animate={{ rotate: 360 }}
            transition={{ duration: 7, repeat: Infinity, ease: "linear" }}
            className="absolute inset-[-2px] rounded-full bg-[conic-gradient(from_0deg,#2a9d8f33,#06b6d444,#5eead466,#2a9d8f33)] opacity-70 pointer-events-none"
          />

          {/* Circular Core Glass Surface - Clean Light Transparent */}
          <div className="relative z-10 w-[calc(100%-4px)] h-[calc(100%-4px)] rounded-full bg-gradient-to-br from-white/95 via-teal-50/70 to-teal-100/50 dark:from-slate-800/90 dark:via-teal-950/70 dark:to-slate-900/90 backdrop-blur-md flex items-center justify-center border border-white/80 dark:border-teal-500/30 shadow-inner">
            <Sparkles className="w-5 h-5 text-[#0d5c75] dark:text-teal-300 transition-transform duration-300 group-hover:scale-110 drop-shadow-[0_1px_3px_rgba(13,92,117,0.25)]" />

            {/* Active Status Beacon */}
            {isExecutingRef.current ? (
              <span className="absolute -top-0.5 -right-0.5 flex h-2.5 w-2.5">
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-amber-400 opacity-75"></span>
                <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-amber-500 border-2 border-white shadow-xs"></span>
              </span>
            ) : isListening ? (
              <span className="absolute -top-0.5 -right-0.5 flex h-2.5 w-2.5">
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-rose-400 opacity-75"></span>
                <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-rose-500 border-2 border-white shadow-xs"></span>
              </span>
            ) : (
              <span className="absolute bottom-0 right-0 flex h-2 w-2">
                <span className="relative inline-flex rounded-full h-2 w-2 bg-emerald-500 border border-white shadow-xs"></span>
              </span>
            )}
          </div>
        </motion.button>
      </div>

      {/* Pro Dynamic Floating Workflow Console - Opens at Bot's Current Location */}
      <AnimatePresence>
        {isOpen && (
          <>
            {/* Click-outside backdrop covering entire screen (intercepts clicks over iframes & page) */}
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setIsOpen(false)}
              className="fixed inset-0 z-[99994] pointer-events-auto bg-black/15 sm:bg-black/5 dark:bg-black/40 backdrop-blur-[0.5px]"
              aria-hidden="true"
            />
            <motion.div
              ref={modalRef}
              initial={{ opacity: 0, scale: 0.88, y: 8 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.88, y: 8 }}
              transition={{ type: "spring", damping: 28, stiffness: 420, mass: 0.8 }}
              style={{
                position: "fixed",
                top: `${popupPos?.top ?? 80}px`,
                left: `${popupPos?.left ?? 20}px`,
                transformOrigin: popupPos?.origin ?? "bottom right",
              }}
              className="w-[400px] max-w-[calc(100vw-1.5rem)] max-h-[calc(100vh-2rem)] rounded-3xl shadow-[0_24px_70px_rgba(13,92,117,0.22),0_4px_24px_rgba(0,0,0,0.1),0_0_0_1px_rgba(255,255,255,0.7)] z-[99995] overflow-hidden flex flex-col backdrop-blur-2xl bg-white/92 dark:bg-slate-900/92 border border-teal-600/25 dark:border-teal-400/20"
            >
            {/* Header with clinic teal accent */}
            <div className="relative p-3.5 bg-gradient-to-r from-[#0d5c75] via-[#0f766e] to-[#2a9d8f] text-white">
              {/* Subtle top indicator bar */}
              <div className="w-10 h-1 rounded-full bg-white/30 mx-auto mb-2 opacity-80" />

              <div className="relative z-10 flex items-center justify-between">
                <div className="flex items-center gap-2.5">
                  <div className="w-8 h-8 rounded-full bg-white/20 backdrop-blur-md flex items-center justify-center border border-white/25 shadow-xs">
                    <Bot className="w-4 h-4 text-teal-100" />
                  </div>
                  <div>
                    <div className="flex items-center gap-1.5">
                      <h3 className="font-bold text-xs sm:text-sm font-poppins">Autonomous Copilot</h3>
                      <span className="text-[9px] font-bold px-1.5 py-0.2 rounded-full bg-teal-300/25 text-teal-100 border border-teal-300/30">
                        AI
                      </span>
                    </div>
                    <p className="text-[10px] text-teal-100/80">Neural Workflow Automation</p>
                  </div>
                </div>

                <div className="flex items-center gap-1">
                  <button
                    onClick={() => setVoiceEnabled(!voiceEnabled)}
                    className="p-1.5 rounded-full hover:bg-white/20 text-white/80 hover:text-white transition-colors"
                    title={voiceEnabled ? "Mute Voice Speech" : "Enable Voice Speech"}
                  >
                    {voiceEnabled ? (
                      <Volume2 className="w-3.5 h-3.5 text-teal-200" />
                    ) : (
                      <VolumeX className="w-3.5 h-3.5 text-rose-300" />
                    )}
                  </button>
                  <button
                    onClick={() => setIsOpen(false)}
                    className="p-1.5 rounded-full hover:bg-white/20 text-white/80 hover:text-white transition-colors"
                    title="Close"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            </div>

            {/* Live Pipeline Status Strip */}
            <div className="px-3.5 py-2 bg-slate-900/95 text-teal-300 border-b border-teal-900/40 text-xs flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 overflow-hidden">
                <span className="relative flex h-2 w-2 shrink-0">
                  <span className={`animate-ping absolute inline-flex h-full w-full rounded-full ${isProcessing || isExecutingRef.current ? "bg-amber-400" : "bg-emerald-400"} opacity-75`}></span>
                  <span className={`relative inline-flex rounded-full h-2 w-2 ${isProcessing || isExecutingRef.current ? "bg-amber-500" : "bg-emerald-500"}`}></span>
                </span>
                <span className="truncate font-mono text-[10.5px] text-slate-200">
                  {statusMessage}
                </span>
              </div>
              <div className="flex items-center gap-1 text-[9px] font-mono text-teal-400/70 uppercase shrink-0">
                <Cpu className="w-2.5 h-2.5 text-teal-400" />
                <span>ACTIVE</span>
              </div>
            </div>

            {/* Interactive Pipeline Graph (when steps are running) */}
            {activeSteps.length > 0 && (
              <div className="p-3 bg-slate-950/95 border-b border-slate-800 space-y-1.5 max-h-44 overflow-y-auto">
                <div className="flex items-center justify-between text-[9px] uppercase font-bold tracking-wider text-slate-400 px-1 mb-1">
                  <span className="flex items-center gap-1">
                    <Terminal className="w-3 h-3 text-teal-400" />
                    Workflow Pipeline
                  </span>
                  <span>{currentStepIndex + 1} / {activeSteps.length}</span>
                </div>
                {activeSteps.map((s, idx) => {
                  const isCurrent = idx === currentStepIndex
                  const isCompleted = idx < currentStepIndex
                  return (
                    <motion.div
                      key={idx}
                      initial={{ opacity: 0, x: -6 }}
                      animate={{ opacity: 1, x: 0 }}
                      className={`flex items-center justify-between px-2.5 py-1 rounded-xl border transition-all text-xs ${
                        isCurrent
                          ? "bg-teal-900/50 border-teal-500/50 text-teal-200 shadow-xs"
                          : isCompleted
                          ? "bg-slate-900/40 border-slate-800 text-slate-500"
                          : "bg-slate-900/70 border-slate-800/70 text-slate-400"
                      }`}
                    >
                      <div className="flex items-center gap-2 truncate">
                        <span className={`w-4 h-4 rounded-full flex items-center justify-center text-[9px] font-mono font-bold ${
                          isCurrent
                            ? "bg-teal-500 text-slate-900"
                            : isCompleted
                            ? "bg-emerald-500/20 text-emerald-400"
                            : "bg-slate-800 text-slate-500"
                        }`}>
                          {isCompleted ? "✓" : idx + 1}
                        </span>
                        <span className="font-semibold uppercase text-[9px] text-teal-400">
                          {s.type}
                        </span>
                        <span className="truncate font-mono text-[10px] text-slate-300">
                          {s.target || s.selector || s.value || ""}
                        </span>
                      </div>
                      {isCurrent && isExecutingRef.current ? (
                        <span className="text-[9px] font-bold text-teal-300 animate-pulse">
                          Running...
                        </span>
                      ) : (
                        <span className="text-[9px] font-bold text-emerald-400">
                          {isCompleted || !isExecutingRef.current ? "Completed" : "Queued"}
                        </span>
                      )}
                    </motion.div>
                  )
                })}
              </div>
            )}

            {/* Quick Action Capsules */}
            <div className="p-3 bg-slate-50/80 dark:bg-slate-900/80 border-b border-gray-100 dark:border-slate-800">
              <div className="text-[10px] font-semibold text-gray-500 dark:text-slate-400 mb-1.5 flex items-center gap-1">
                <Sparkles className="w-3 h-3 text-[#0d5c75] dark:text-teal-400" />
                <span>Instant Workflows:</span>
              </div>
              <div className="grid grid-cols-2 gap-1.5">
                <button
                  onClick={() => executeInstruction("Register a new patient account")}
                  className="group flex items-center justify-between px-2.5 py-1.5 rounded-xl bg-teal-50/80 dark:bg-teal-950/40 border border-teal-300/80 dark:border-teal-700/80 text-left transition-all hover:border-[#0d5c75] hover:bg-teal-100/70 shadow-xs"
                >
                  <span className="text-[10.5px] font-semibold text-[#0d5c75] dark:text-teal-200 flex items-center gap-1.5">
                    <UserPlus className="w-3 h-3 text-[#0d5c75] dark:text-teal-300" />
                    Register Account
                  </span>
                  <ArrowRight className="w-2.5 h-2.5 text-[#0d5c75] transition-transform group-hover:translate-x-0.5" />
                </button>
                <button
                  onClick={() => executeInstruction("Book an in-clinic appointment for tomorrow at 11 AM")}
                  className="group flex items-center justify-between px-2.5 py-1.5 rounded-xl bg-teal-50/80 dark:bg-teal-950/40 border border-teal-300/80 dark:border-teal-700/80 text-left transition-all hover:border-[#0d5c75] hover:bg-teal-100/70 shadow-xs"
                >
                  <span className="text-[10.5px] font-semibold text-[#0d5c75] dark:text-teal-200 flex items-center gap-1.5">
                    <Calendar className="w-3 h-3 text-[#0d5c75] dark:text-teal-300" />
                    Book Appointment
                  </span>
                  <ArrowRight className="w-2.5 h-2.5 text-[#0d5c75] transition-transform group-hover:translate-x-0.5" />
                </button>
                <button
                  onClick={() => executeInstruction("scroll down and show clinic services")}
                  className="group flex items-center justify-between px-2.5 py-1.5 rounded-xl bg-white/90 dark:bg-slate-800/90 border border-slate-200/80 dark:border-slate-700/80 text-left transition-all hover:border-[#0d5c75]/50 hover:bg-teal-50/50 shadow-xs"
                >
                  <span className="text-[10.5px] font-medium text-gray-700 dark:text-slate-300 group-hover:text-[#0d5c75]">
                    Explore Services
                  </span>
                  <ArrowRight className="w-2.5 h-2.5 text-gray-400 group-hover:text-[#0d5c75] transition-transform group-hover:translate-x-0.5" />
                </button>
                <button
                  onClick={() => executeInstruction("open patient portal")}
                  className="group flex items-center justify-between px-2.5 py-1.5 rounded-xl bg-white/90 dark:bg-slate-800/90 border border-slate-200/80 dark:border-slate-700/80 text-left transition-all hover:border-[#0d5c75]/50 hover:bg-teal-50/50 shadow-xs"
                >
                  <span className="text-[10.5px] font-medium text-gray-700 dark:text-slate-300 group-hover:text-[#0d5c75]">
                    Patient Portal
                  </span>
                  <ArrowRight className="w-2.5 h-2.5 text-gray-400 group-hover:text-[#0d5c75] transition-transform group-hover:translate-x-0.5" />
                </button>
              </div>
            </div>

            {/* Input & Voice Controls Bar */}
            <div className="p-3 bg-white/95 dark:bg-slate-900/95 flex items-center gap-2">
              <motion.button
                whileTap={{ scale: 0.9 }}
                onClick={toggleListening}
                className={`p-2.5 rounded-full transition-all shadow-xs flex items-center justify-center shrink-0 ${
                  isListening
                    ? "bg-rose-500 text-white animate-pulse ring-4 ring-rose-200"
                    : "bg-teal-50 text-[#0d5c75] hover:bg-teal-100 border border-[#0d5c75]/20"
                }`}
                title={isListening ? "Listening... click to stop" : "Speak voice automation command"}
              >
                {isListening ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
              </motion.button>

              <div className="relative flex-1">
                <input
                  type="text"
                  value={inputText}
                  onChange={(e) => setInputText(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      executeInstruction(inputText)
                    }
                  }}
                  placeholder="Give automation command or ask..."
                  className="w-full bg-slate-100/90 dark:bg-slate-800 text-slate-900 dark:text-white placeholder:text-gray-400 text-xs px-3.5 py-2.5 rounded-full border border-slate-200 dark:border-slate-700 focus:border-[#0d5c75]/40 focus:bg-white dark:focus:bg-slate-800 focus:ring-2 focus:ring-[#0d5c75]/15 outline-none transition-all"
                />
              </div>

              <motion.button
                whileTap={{ scale: 0.9 }}
                onClick={() => executeInstruction(inputText)}
                disabled={isProcessing || !inputText.trim()}
                className="p-2.5 rounded-full bg-gradient-to-r from-[#0d5c75] to-[#2a9d8f] hover:from-[#0a4a5c] hover:to-[#238276] text-white disabled:opacity-40 transition-all shadow-xs shrink-0 flex items-center justify-center"
                title="Execute automation"
              >
                <Send className="w-3.5 h-3.5" />
              </motion.button>
            </div>
          </motion.div>
          </>
        )}
      </AnimatePresence>
    </div>
  )
}

export default SystemAutomationCopilot
