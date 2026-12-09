import { type NextRequest, NextResponse } from "next/server"
import {
  extractBearerToken,
  listFirestoreCollectionWithToken,
  writeFirestoreDocWithToken,
} from "@/lib/firestore-rest"

// Business hours constants
const BUSINESS_HOURS_START = 9 // 9:00 AM
const BUSINESS_HOURS_END = 18 // 6:00 PM
const APPOINTMENT_GAP_MINUTES = 40
const SLOT_DURATION_MINUTES = 30
const LUNCH_BREAK_START = 13 // 1:00 PM
const LUNCH_BREAK_END = 14 // 2:00 PM

// Mock database - in production, replace with real database
const mockAppointments: Array<{
  id: string;
  datetime: string;
  duration: number;
  patientName: string;
  phone: string;
}> = [
  { id: "1", datetime: "2025-07-22T11:00:00", duration: 60, patientName: "Ahmad Hassan", phone: "03001234567" },
  { id: "2", datetime: "2025-07-22T14:30:00", duration: 45, patientName: "Fatima Ali", phone: "03119876543" },
  { id: "3", datetime: "2025-07-23T10:00:00", duration: 30, patientName: "Muhammad Khan", phone: "03451234567" },
  { id: "4", datetime: "2025-07-23T15:30:00", duration: 60, patientName: "Aisha Malik", phone: "03335678901" },
]

// Function to get all appointments from Firestore (when caller provides a Firebase ID token)
async function getAllAppointments(idToken?: string | null) {
  try {
    if (!idToken) {
      return mockAppointments
    }

    const docs = await listFirestoreCollectionWithToken("patients", idToken)
    const firestoreAppointments = docs
      .filter((d) => d.data?.appointment_date || d.data?.appointmentDate)
      .map((d) => ({
        id: d.id,
        datetime: String(d.data.appointment_date || d.data.appointmentDate),
        duration: 60,
        patientName: String(d.data.name || d.data.patient_name || "Unnamed Patient"),
        phone: String(d.data.phone || ""),
      }))

    return [...firestoreAppointments, ...mockAppointments]
  } catch (error) {
    console.error('Error in getAllAppointments:', error)
    return mockAppointments
  }
}

// Validation functions
function isBusinessHours(datetime: string): boolean {
  const appointmentTime = new Date(datetime)
  const hour = appointmentTime.getHours()
  return hour >= BUSINESS_HOURS_START && hour < BUSINESS_HOURS_END
}

function isSunday(datetime: string): boolean {
  const appointmentTime = new Date(datetime)
  return appointmentTime.getDay() === 0
}

function hasMinimumGap(datetime: string, existingAppointments: typeof mockAppointments): boolean {
  const newAppointmentTime = new Date(datetime)
  
  for (const appointment of existingAppointments) {
    const existingTime = new Date(appointment.datetime)
    const timeDifferenceMinutes = Math.abs(newAppointmentTime.getTime() - existingTime.getTime()) / (1000 * 60)
    
    if (timeDifferenceMinutes < APPOINTMENT_GAP_MINUTES) {
      return false
    }
  }
  
  return true
}

// Generate smart alternative time suggestions
function getSmartAlternatives(requestedDateTime: string, maxAlternatives: number = 5): Array<{
  time: string;
  datetime: string;
  date: string;
  dayName: string;
  timeDifference: string;
}> {
  const requestedTime = new Date(requestedDateTime)
  const alternatives: Array<{
    time: string;
    datetime: string;
    date: string;
    dayName: string;
    timeDifference: string;
    score: number;
  }> = []
  
  // Search within a 7-day window from requested date
  const searchDays = 7
  const dayNames = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
  
  for (let dayOffset = 0; dayOffset <= searchDays; dayOffset++) {
    const searchDate = new Date(requestedTime)
    searchDate.setDate(requestedTime.getDate() + dayOffset)
    
    // Skip Sundays
    if (searchDate.getDay() === 0) continue
    
    const dateString = searchDate.toISOString().split('T')[0]
    const availableSlots = getAvailableSlots(dateString)
    
    for (const slot of availableSlots) {
      if (!slot.available) continue
      
      const slotTime = new Date(slot.datetime)
      const timeDiffMinutes = Math.abs(slotTime.getTime() - requestedTime.getTime()) / (1000 * 60)
      
      // Calculate preference score (lower is better)
      let score = timeDiffMinutes
      
      // Prefer same day
      if (dayOffset === 0) score -= 1000
      
      // Prefer similar time of day
      const requestedHour = requestedTime.getHours()
      const slotHour = slotTime.getHours()
      const hourDiff = Math.abs(slotHour - requestedHour)
      score += hourDiff * 60
      
      // Format time difference
      let timeDifference = ""
      if (dayOffset === 0) {
        if (timeDiffMinutes < 60) {
          timeDifference = `${Math.round(timeDiffMinutes)} minutes from your preferred time`
        } else {
          timeDifference = `${Math.round(timeDiffMinutes / 60)} hours from your preferred time`
        }
      } else if (dayOffset === 1) {
        timeDifference = "Next day - same time"
      } else {
        timeDifference = `${dayOffset} days later`
      }
      
      alternatives.push({
        time: slot.time,
        datetime: slot.datetime,
        date: searchDate.toLocaleDateString('en-US', { 
          weekday: 'long', 
          year: 'numeric', 
          month: 'long', 
          day: 'numeric' 
        }),
        dayName: dayNames[searchDate.getDay()],
        timeDifference,
        score
      })
    }
  }
  
  // Sort by preference score and return top alternatives
  return alternatives
    .sort((a, b) => a.score - b.score)
    .slice(0, maxAlternatives)
    .map(({ score, ...rest }) => rest)
}

function validateAppointmentTime(datetime: string): { 
  valid: boolean; 
  error?: string;
  alternatives?: Array<{
    time: string;
    datetime: string;
    date: string;
    dayName: string;
    timeDifference: string;
  }>;
} {
  // Check if Sunday
  if (isSunday(datetime)) {
    const alternatives = getSmartAlternatives(datetime)
    return { 
      valid: false, 
      error: "Clinic is closed on Sundays. Please select Monday through Saturday.",
      alternatives 
    }
  }
  
  // Check business hours
  if (!isBusinessHours(datetime)) {
    const alternatives = getSmartAlternatives(datetime)
    return { 
      valid: false, 
      error: "Selected time is outside business hours (9:00 AM - 6:00 PM).",
      alternatives 
    }
  }
  
  // Check minimum gap
  if (!hasMinimumGap(datetime, mockAppointments)) {
    const alternatives = getSmartAlternatives(datetime)
    return { 
      valid: false, 
      error: "This time slot conflicts with existing appointments. Please select a time with at least 40 minutes gap.",
      alternatives 
    }
  }
  
  return { valid: true }
}

export async function POST(request: NextRequest) {
  // Add CORS headers for mobile browsers - must be set BEFORE any async operations
  const corsHeaders = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Access-Control-Max-Age': '86400', // 24 hours
  }

  try {
    const appointmentData = await request.json()
    
    // Validate required fields
    if (!appointmentData.name || !appointmentData.phone || !appointmentData.appointment_date) {
      return NextResponse.json(
        { success: false, error: "Missing required fields: name, phone, or appointment_date" },
        { status: 400, headers: corsHeaders }
      )
    }

    // Validate appointment time (with optional auto-resolution for Automation Copilot)
    let resolvedDateTime = appointmentData.appointment_date
    let slotAdjusted = false
    let adjustedNote: string | undefined

    const validation = validateAppointmentTime(resolvedDateTime)
    if (!validation.valid) {
      if (appointmentData.autoResolveSlot && validation.alternatives && validation.alternatives.length > 0) {
        const alt = validation.alternatives[0]
        resolvedDateTime = alt.datetime
        slotAdjusted = true
        adjustedNote = `Requested slot was unavailable; booked nearest open slot (${alt.time}).`
      } else {
        return NextResponse.json(
          { 
            success: false, 
            error: validation.error,
            alternatives: validation.alternatives || [],
            suggestedMessage: validation.alternatives?.length ? 
              "Here are some available appointment times close to your preferred choice:" : 
              "Please select a different date and time."
          },
          { status: 400, headers: corsHeaders }
        )
      }
    }
    appointmentData.appointment_date = resolvedDateTime

    const idToken = extractBearerToken(request.headers.get("authorization"))
    const appointmentId = `apt_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`
    const nowIso = new Date().toISOString()
    let persistedToFirestore = false

    // Persist to Firestore via authenticated REST API when caller provides a Firebase ID token
    if (idToken) {
      const patientPayload: Record<string, unknown> = {
        id: appointmentId,
        name: appointmentData.name,
        patient_name: appointmentData.name,
        full_name: appointmentData.name,
        phone: appointmentData.phone,
        email: appointmentData.email || undefined,
        session_type: appointmentData.session_type || "in_clinic",
        appointment_date: appointmentData.appointment_date,
        status: "pending",
        urgency: appointmentData.urgency || "normal",
        payment_method: appointmentData.payment_method || "cash",
        notes: appointmentData.notes || "",
        sessions_completed: 0,
        total_sessions: 8,
        created_at: nowIso,
        updated_at: nowIso,
      }

      const patientWrite = await writeFirestoreDocWithToken(
        "patients",
        appointmentId,
        patientPayload,
        idToken
      )

      if (patientWrite.ok) {
        persistedToFirestore = true
        await writeFirestoreDocWithToken(
          "appointment_queue",
          appointmentId,
          {
            appointment_id: appointmentId,
            patient_id: appointmentId,
            patient_name: appointmentData.name,
            patient_phone: appointmentData.phone,
            appointment_date: appointmentData.appointment_date,
            status: "scheduled",
            updated_at: nowIso,
          },
          idToken
        )
      }
    }

    // Add to in-memory schedule cache for immediate slot conflict checks
    mockAppointments.push({
      id: appointmentId,
      datetime: appointmentData.appointment_date,
      duration: 60,
      patientName: appointmentData.name,
      phone: appointmentData.phone
    })

    console.log("✅ New appointment saved to database:", {
      id: appointmentId,
      ...appointmentData,
      timestamp: new Date().toISOString(),
      validationPassed: true
    })

    // Note: Local IndexedDB sync happens on client-side after successful response
    // Client should save to IndexedDB when it receives the appointment ID

    // Log notification
    console.log(`📩 Appointment notification - Patient: ${appointmentData.name}, Phone: ${appointmentData.phone}, Time: ${appointmentData.appointment_date}`)
    
    // Simulate WhatsApp notification
    console.log(`📱 WhatsApp notification sent to Dr. Bashir Khan about new appointment for ${appointmentData.name}`)

    return NextResponse.json({
      success: true,
      id: appointmentId,
      persistedToFirestore,
      slotAdjusted,
      adjustedNote,
      message: "Appointment booked successfully with smart scheduling validation",
      appointmentDetails: {
        id: appointmentId,
        patientName: appointmentData.name,
        phone: appointmentData.phone,
        datetime: appointmentData.appointment_date,
        sessionType: appointmentData.session_type,
        urgency: appointmentData.urgency,
        notes: appointmentData.notes
      }
    }, { headers: corsHeaders })
    
  } catch (error: any) {
    console.error("❌ Appointment booking error:", error)
    const corsHeaders = {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization',
      'Access-Control-Max-Age': '86400',
    }
    return NextResponse.json(
      { 
        success: false, 
        error: "Internal server error. Please try again later.",
        details: error?.message || 'Unknown error',
        timestamp: new Date().toISOString()
      },
      { 
        status: 500,
        headers: corsHeaders
      }
    )
  }
}

// Handle OPTIONS request for CORS preflight
export async function OPTIONS(request: NextRequest) {
  return new NextResponse(null, {
    status: 204, // No Content - standard for OPTIONS
    headers: {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Requested-With',
      'Access-Control-Max-Age': '86400', // Cache preflight for 24 hours
    },
  })
}

export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url)
    const date = searchParams.get('date')
    const idToken = extractBearerToken(request.headers.get("authorization"))
    
    // Get all appointments (Firestore when authenticated + schedule cache)
    const allAppointments = await getAllAppointments(idToken)
    
    // If date is provided, return available slots for that date
    if (date) {
      const availableSlots = await getAvailableSlotsAsync(date, idToken)
      const bookedSlots = await getBookedSlotsAsync(date, idToken)
      return NextResponse.json({
        success: true,
        date: date,
        availableSlots: availableSlots,
        bookedSlots: bookedSlots,
        businessHours: {
          start: BUSINESS_HOURS_START,
          end: BUSINESS_HOURS_END,
          slotDuration: SLOT_DURATION_MINUTES,
          minimumGap: APPOINTMENT_GAP_MINUTES
        }
      })
    }
    
    // Return all appointments
    return NextResponse.json({
      success: true,
      appointments: allAppointments,
      businessHours: {
        start: BUSINESS_HOURS_START,
        end: BUSINESS_HOURS_END,
        slotDuration: SLOT_DURATION_MINUTES,
        minimumGap: APPOINTMENT_GAP_MINUTES
      }
    })
  } catch (error) {
    console.error("❌ Error fetching appointments:", error)
    return NextResponse.json(
      { success: false, error: "Failed to fetch appointments" },
      { status: 500 }
    )
  }
}

// Helper function to get available slots for a specific date
function getAvailableSlots(dateStr: string): Array<{ time: string; datetime: string; available: boolean }> {
  const date = new Date(dateStr)
  const slots: Array<{ time: string; datetime: string; available: boolean }> = []
  
  // Skip Sundays
  if (date.getDay() === 0) {
    return slots
  }
  
  const dateString = date.toISOString().split('T')[0]
  
  for (let hour = BUSINESS_HOURS_START; hour < BUSINESS_HOURS_END; hour++) {
    // Skip lunch break
    if (hour >= LUNCH_BREAK_START && hour < LUNCH_BREAK_END) {
      continue
    }
    
    for (let minute = 0; minute < 60; minute += SLOT_DURATION_MINUTES) {
      const timeStr = `${hour.toString().padStart(2, '0')}:${minute.toString().padStart(2, '0')}`
      const datetime = `${dateString}T${timeStr}:00`
      
      const isAvailable = hasMinimumGap(datetime, mockAppointments)
      const displayTime = formatTimeDisplay(hour, minute)
      
      slots.push({
        time: displayTime,
        datetime: datetime,
        available: isAvailable
      })
    }
  }
  
  return slots
}

// Helper function to get booked slots for a specific date
function getBookedSlots(dateStr: string): Array<{ time: string; datetime: string; patientName: string }> {
  const date = new Date(dateStr)
  const dateString = date.toISOString().split('T')[0]
  
  return mockAppointments
    .filter(appointment => appointment.datetime.startsWith(dateString))
    .map(appointment => {
      const time = new Date(appointment.datetime)
      return {
        time: formatTimeDisplay(time.getHours(), time.getMinutes()),
        datetime: appointment.datetime,
        patientName: appointment.patientName
      }
    })
}

// Helper function to format time for display (12-hour format with clear AM/PM)
function formatTimeDisplay(hour: number, minute: number): string {
  const period = hour >= 12 ? 'PM' : 'AM'
  const displayHour = hour > 12 ? hour - 12 : hour === 0 ? 12 : hour
  return `${displayHour}:${minute.toString().padStart(2, '0')} ${period}`
}

// Async helper function to get available slots for a specific date
async function getAvailableSlotsAsync(dateStr: string, idToken?: string | null): Promise<Array<{ time: string; datetime: string; available: boolean }>> {
  const date = new Date(dateStr)
  const slots: Array<{ time: string; datetime: string; available: boolean }> = []
  
  // Skip Sundays
  if (date.getDay() === 0) {
    return slots
  }
  
  // Get all appointments to check conflicts
  const allAppointments = await getAllAppointments(idToken)
  const dateString = date.toISOString().split('T')[0]
  
  for (let hour = BUSINESS_HOURS_START; hour < BUSINESS_HOURS_END; hour++) {
    // Skip lunch break
    if (hour >= LUNCH_BREAK_START && hour < LUNCH_BREAK_END) {
      continue
    }
    
    for (let minute = 0; minute < 60; minute += SLOT_DURATION_MINUTES) {
      const timeStr = `${hour.toString().padStart(2, '0')}:${minute.toString().padStart(2, '0')}`
      const datetime = `${dateString}T${timeStr}:00`
      
      const isAvailable = hasMinimumGap(datetime, allAppointments)
      const displayTime = formatTimeDisplay(hour, minute)
      
      slots.push({
        time: displayTime,
        datetime: datetime,
        available: isAvailable
      })
    }
  }
  
  return slots
}

// Async helper function to get booked slots for a specific date
async function getBookedSlotsAsync(dateStr: string, idToken?: string | null): Promise<Array<{ time: string; datetime: string; patientName: string }>> {
  const date = new Date(dateStr)
  const dateString = date.toISOString().split('T')[0]
  
  const allAppointments = await getAllAppointments(idToken)
  
  return allAppointments
    .filter(appointment => appointment.datetime.startsWith(dateString))
    .map(appointment => {
      const time = new Date(appointment.datetime)
      return {
        time: formatTimeDisplay(time.getHours(), time.getMinutes()),
        datetime: appointment.datetime,
        patientName: appointment.patientName
      }
    })
}

// Helper function to format date for display
function formatDateDisplay(date: Date): string {
  return date.toLocaleDateString('en-US', { 
    weekday: 'long', 
    year: 'numeric', 
    month: 'long', 
    day: 'numeric' 
  })
}
