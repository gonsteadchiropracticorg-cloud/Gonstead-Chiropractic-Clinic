"use client"

import React, { useState, useEffect, useMemo } from "react"
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Button } from "@/components/ui/button"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Calendar, Clock, AlertCircle, CheckCircle2, Info, Download } from "lucide-react"
import { type Patient, updatePatient } from "@/lib/data-service"
import { checkAppointmentConflict, getAvailableTimeSlots } from "@/lib/appointment-utils"
import { useToast } from "@/hooks/use-toast"
import { generateAppointmentConfirmationPDF } from "@/lib/pdf-appointment-confirmation"

interface BookNextAppointmentProps {
  patient: Patient
  allPatients: Patient[]
  isOpen: boolean
  onClose: () => void
  onSuccess?: () => void
  isDarkMode?: boolean
}

function formatLocalDateKey(date: Date): string {
  const y = date.getFullYear()
  const m = String(date.getMonth() + 1).padStart(2, '0')
  const d = String(date.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

function parseLocalDateKey(value: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value)
  if (!match) return null
  return new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]), 0, 0, 0, 0)
}

function parseSlotToDate(dateKey: string, slot: string): Date | null {
  const base = parseLocalDateKey(dateKey)
  const timeParts = slot.match(/(\d+):(\d+)\s+(AM|PM)/)
  if (!base || !timeParts) return null

  let hours = parseInt(timeParts[1], 10)
  const minutes = parseInt(timeParts[2], 10)
  const period = timeParts[3]

  if (period === 'PM' && hours !== 12) hours += 12
  if (period === 'AM' && hours === 12) hours = 0

  base.setHours(hours, minutes, 0, 0)
  return base
}

function formatLocalISO(date: Date): string {
  const y = date.getFullYear()
  const m = String(date.getMonth() + 1).padStart(2, '0')
  const d = String(date.getDate()).padStart(2, '0')
  const hh = String(date.getHours()).padStart(2, '0')
  const mm = String(date.getMinutes()).padStart(2, '0')
  return `${y}-${m}-${d}T${hh}:${mm}`
}

export function BookNextAppointment({
  patient,
  allPatients,
  isOpen,
  onClose,
  onSuccess,
  isDarkMode = false
}: BookNextAppointmentProps) {
  const { toast } = useToast()
  const [selectedDate, setSelectedDate] = useState<string>("")
  const [selectedTime, setSelectedTime] = useState<string>("")
  const [availableTimeSlots, setAvailableTimeSlots] = useState<string[]>([])
  const [sessionType, setSessionType] = useState<"in_clinic" | "video">(patient.session_type || "in_clinic")
  const [notes, setNotes] = useState<string>("")
  const [isLoading, setIsLoading] = useState(false)
  const [conflictWarning, setConflictWarning] = useState<string>("")
  const [showSuccessDialog, setShowSuccessDialog] = useState(false)
  const [bookedAppointmentData, setBookedAppointmentData] = useState<{
    date: string
    time: string
    patientSnapshot: Patient
  } | null>(null)

  // Reset form cleanly whenever opened or switched to another patient
  useEffect(() => {
    if (isOpen) {
      setSelectedDate("")
      setSelectedTime("")
      setAvailableTimeSlots([])
      setSessionType(patient.session_type || "in_clinic")
      setNotes("")
      setConflictWarning("")
      setShowSuccessDialog(false)
      setBookedAppointmentData(null)
    }
  }, [isOpen, patient.id, patient.session_type])

  // Generate next 30 calendar days for date selection (excluding Sundays, using local dates)
  const availableDates = useMemo(() => {
    if (!isOpen) return []
    const dates: Array<{ value: string; label: string; dayOfWeek: string }> = []
    const now = new Date()

    for (let offset = 0; offset < 30; offset++) {
      const candidate = new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset, 0, 0, 0, 0)
      if (candidate.getDay() !== 0) {
        dates.push({
          value: formatLocalDateKey(candidate),
          label: candidate.toLocaleDateString('en-US', {
            weekday: 'short',
            month: 'short',
            day: 'numeric',
            year: 'numeric'
          }),
          dayOfWeek: candidate.toLocaleDateString('en-US', { weekday: 'long' })
        })
      }
    }

    return dates
  }, [isOpen])

  // Update available time slots when date changes
  useEffect(() => {
    if (!selectedDate) {
      setAvailableTimeSlots([])
      return
    }
    const date = parseLocalDateKey(selectedDate)
    if (!date) {
      setAvailableTimeSlots([])
      return
    }
    const slots = getAvailableTimeSlots(date, allPatients, { start: 8, end: 18 }, patient.id)
    setAvailableTimeSlots(slots)

    if (selectedTime && !slots.includes(selectedTime)) {
      setSelectedTime("")
    }
  }, [selectedDate, allPatients, patient.id, selectedTime])

  // Check for conflicts when time is selected
  useEffect(() => {
    if (!selectedDate || !selectedTime) {
      setConflictWarning("")
      return
    }
    const parsedDate = parseSlotToDate(selectedDate, selectedTime)
    if (!parsedDate) {
      setConflictWarning("")
      return
    }
    const localISO = formatLocalISO(parsedDate)
    const conflict = checkAppointmentConflict(localISO, allPatients, patient.id)
    setConflictWarning(conflict.hasConflict ? (conflict.message || "Time slot conflict detected") : "")
  }, [selectedDate, selectedTime, allPatients, patient.id])

  const handleBookAppointment = async () => {
    if (!selectedDate || !selectedTime) {
      toast({
        title: "Missing Information",
        description: "Please select both date and time for the appointment",
        variant: "destructive"
      })
      return
    }

    if (conflictWarning) {
      toast({
        title: "Time Conflict",
        description: conflictWarning,
        variant: "destructive"
      })
      return
    }

    setIsLoading(true)

    try {
      const parsedDate = parseSlotToDate(selectedDate, selectedTime)
      if (!parsedDate) {
        throw new Error("Invalid date or time format")
      }
      const nextAppointmentDate = formatLocalISO(parsedDate)

      // Add current appointment to history with full details (avoid mutating props array)
      const currentHistory = Array.isArray(patient.appointment_history) ? [...patient.appointment_history] : []
      const currentAppointmentInHistory = currentHistory.some(
        h => h.appointment_date === patient.appointment_date
      )

      if (!currentAppointmentInHistory && patient.appointment_date) {
        currentHistory.push({
          appointment_date: patient.appointment_date,
          session_type: patient.session_type,
          status: 'completed' as const,
          notes: patient.notes || 'Session completed successfully',
          completed_at: new Date().toISOString(),
          session_number: (patient.sessions_completed || 0) + 1
        })
      }

      const previousSessionsCompleted = patient.sessions_completed || 0
      const previousTotalSessions = patient.total_sessions || 3
      const newSessionsCompleted = previousSessionsCompleted + 1
      const newTotalSessions = Math.max(previousTotalSessions, newSessionsCompleted)
      const derivedStatus: Patient['status'] =
        newSessionsCompleted >= newTotalSessions ? 'completed' : 'confirmed'

      const currentPatientUpdates: Partial<Patient> = {
        appointment_date: nextAppointmentDate,
        sessions_completed: newSessionsCompleted,
        total_sessions: newTotalSessions,
        last_visit: new Date().toISOString(),
        status: derivedStatus,
        session_type: sessionType,
        notes: notes || 'Follow-up appointment scheduled',
        next_appointment_date: nextAppointmentDate,
        next_appointment_notes: notes || 'Follow-up appointment',
        next_appointment_booked_at: new Date().toISOString(),
        appointment_history: currentHistory
      }

      await updatePatient(patient.id, currentPatientUpdates)
      const updatedSnapshot: Patient = { ...patient, ...currentPatientUpdates }

      // Update localStorage for current patient
      try {
        const localPatients = JSON.parse(localStorage.getItem("gonstead_patients") || "[]")
        const localIndex = localPatients.findIndex((p: Patient) => p.id === patient.id)
        if (localIndex !== -1) {
          localPatients[localIndex] = {
            ...localPatients[localIndex],
            ...currentPatientUpdates,
            updated_at: new Date().toISOString()
          }
          localStorage.setItem("gonstead_patients", JSON.stringify(localPatients))
        }
      } catch (e) {
        console.error("Error updating localStorage:", e)
      }

      setBookedAppointmentData({
        date: nextAppointmentDate,
        time: selectedTime,
        patientSnapshot: updatedSnapshot
      })

      try {
        await generateAppointmentConfirmationPDF({
          patient: updatedSnapshot,
          appointmentDate: nextAppointmentDate,
          appointmentTime: selectedTime,
          sessionType: sessionType,
          notes: notes || undefined
        })
        toast({
          title: "📄 Confirmation PDF Downloaded",
          description: `Appointment confirmation for ${patient.name} has been downloaded.`,
        })
      } catch (e) {
        console.error('Auto PDF generation failed, user can download manually:', e)
      }

      setShowSuccessDialog(true)

      toast({
        title: "✅ Appointment Updated & Session Recorded",
        description: `${patient.name}'s appointment moved to ${parsedDate.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })} at ${selectedTime}. Session ${newSessionsCompleted}/${newTotalSessions} completed.`,
      })

      if (onSuccess) onSuccess()
    } catch (error) {
      console.error("Error booking next appointment:", error)
      toast({
        title: "Error",
        description: "Failed to book next appointment. Please try again.",
        variant: "destructive"
      })
    } finally {
      setIsLoading(false)
    }
  }

  const handleDownloadConfirmation = async () => {
    if (!bookedAppointmentData) return

    try {
      await generateAppointmentConfirmationPDF({
        patient: bookedAppointmentData.patientSnapshot,
        appointmentDate: bookedAppointmentData.date,
        appointmentTime: bookedAppointmentData.time,
        sessionType: sessionType,
        notes: notes || undefined
      })

      toast({
        title: "📄 PDF Downloaded",
        description: "Appointment confirmation has been downloaded successfully.",
      })
    } catch (error) {
      console.error("Error generating PDF:", error)
      toast({
        title: "Error",
        description: "Failed to generate PDF. Please try again.",
        variant: "destructive"
      })
    }
  }

  const handleCloseSuccess = () => {
    setShowSuccessDialog(false)
    setBookedAppointmentData(null)
    onClose()
  }

  const currentApptDate = patient.appointment_date ? new Date(patient.appointment_date) : null
  const formattedCurrentAppt =
    currentApptDate && !Number.isNaN(currentApptDate.getTime())
      ? currentApptDate.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
      : 'Not scheduled'

  const selectContentClass = isDarkMode
    ? "bg-gray-800 border-gray-600 text-white"
    : "bg-white border-slate-200 text-slate-900"

  return (
    <>
      <Dialog open={isOpen && !showSuccessDialog} onOpenChange={(open) => { if (!open) onClose() }}>
        <DialogContent className={`max-w-2xl max-h-[92vh] overflow-y-auto ${isDarkMode ? 'bg-gray-800 text-white border-gray-700' : 'bg-white text-slate-900'}`}>
          <DialogHeader className={`sticky top-0 z-10 pb-3 border-b ${isDarkMode ? 'bg-gray-800 border-gray-700' : 'bg-white border-slate-100'}`}>
            <DialogTitle className={`text-xl sm:text-2xl font-bold ${isDarkMode ? 'text-white' : 'text-[#0d5c75]'} flex items-center gap-2 pr-8`}>
              <Calendar className="h-5 w-5 sm:h-6 sm:w-6 shrink-0" />
              Book Next Appointment
            </DialogTitle>
          </DialogHeader>

          <div className="space-y-5 mt-3 pb-2">
            {/* Patient Info Banner */}
            <div className={`p-4 rounded-xl ${isDarkMode ? 'bg-gray-700/80 border-gray-600' : 'bg-blue-50 border-blue-200'} border`}>
              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className={`font-semibold text-base sm:text-lg truncate ${isDarkMode ? 'text-white' : 'text-[#0d5c75]'}`}>
                    {patient.name}
                  </p>
                  <p className={`text-xs sm:text-sm ${isDarkMode ? 'text-gray-300' : 'text-gray-600'}`}>
                    {patient.phone} • Sessions: {patient.sessions_completed || 0}/{patient.total_sessions || 3}
                  </p>
                </div>
                <div className="text-right shrink-0">
                  <p className={`text-xs ${isDarkMode ? 'text-gray-300' : 'text-gray-600'}`}>Current Appointment</p>
                  <p className={`font-medium text-sm ${isDarkMode ? 'text-white' : 'text-gray-800'}`}>
                    {formattedCurrentAppt}
                  </p>
                </div>
              </div>
            </div>

            {/* Date Selection */}
            <div className="space-y-2">
              <Label className={`text-sm font-medium ${isDarkMode ? 'text-white' : 'text-gray-700'}`}>
                Select Date *
              </Label>
              <Select value={selectedDate} onValueChange={setSelectedDate}>
                <SelectTrigger className={`w-full ${isDarkMode ? 'bg-gray-700 border-gray-600 text-white' : 'bg-white text-slate-900'}`}>
                  <SelectValue placeholder="Choose appointment date" />
                </SelectTrigger>
                <SelectContent className={`max-h-72 ${selectContentClass}`}>
                  {availableDates.map((date) => (
                    <SelectItem key={date.value} value={date.value}>
                      {date.label} ({date.dayOfWeek})
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            {/* Time Selection */}
            {selectedDate && (
              <div className="space-y-2">
                <Label className={`text-sm font-medium ${isDarkMode ? 'text-white' : 'text-gray-700'} flex items-center gap-2`}>
                  <Clock className="h-4 w-4" />
                  Select Time *
                </Label>
                <Select value={selectedTime} onValueChange={setSelectedTime}>
                  <SelectTrigger className={`w-full ${isDarkMode ? 'bg-gray-700 border-gray-600 text-white' : 'bg-white text-slate-900'}`}>
                    <SelectValue placeholder={availableTimeSlots.length === 0 ? "No available slots for this date" : "Choose time slot"} />
                  </SelectTrigger>
                  <SelectContent className={`max-h-60 ${selectContentClass}`}>
                    {availableTimeSlots.length === 0 ? (
                      <div className="p-4 text-center text-sm text-gray-500 dark:text-gray-400">
                        No available slots for this date
                      </div>
                    ) : (
                      availableTimeSlots.map((slot) => (
                        <SelectItem key={slot} value={slot}>
                          {slot}
                        </SelectItem>
                      ))
                    )}
                  </SelectContent>
                </Select>

                {availableTimeSlots.length === 0 && (
                  <p className="text-xs text-amber-600 dark:text-amber-400">
                    All remaining slots for this date are unavailable. Please choose another date.
                  </p>
                )}

                {conflictWarning && (
                  <div className="flex items-start gap-2 text-red-600 dark:text-red-300 text-sm mt-2 p-2.5 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800 rounded-lg">
                    <AlertCircle className="h-4 w-4 mt-0.5 flex-shrink-0" />
                    <span>{conflictWarning}</span>
                  </div>
                )}

                {selectedTime && !conflictWarning && (
                  <div className="flex items-start gap-2 text-green-700 dark:text-emerald-300 text-sm mt-2 p-2.5 bg-green-50 dark:bg-emerald-950/40 border border-green-200 dark:border-emerald-800 rounded-lg">
                    <CheckCircle2 className="h-4 w-4 mt-0.5 flex-shrink-0" />
                    <span>Time slot available</span>
                  </div>
                )}
              </div>
            )}

            {/* Session Type */}
            <div className="space-y-2">
              <Label className={`text-sm font-medium ${isDarkMode ? 'text-white' : 'text-gray-700'}`}>
                Session Type
              </Label>
              <Select value={sessionType} onValueChange={(value: "in_clinic" | "video") => setSessionType(value)}>
                <SelectTrigger className={`w-full ${isDarkMode ? 'bg-gray-700 border-gray-600 text-white' : 'bg-white text-slate-900'}`}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent className={selectContentClass}>
                  <SelectItem value="in_clinic">In-Clinic Session</SelectItem>
                  <SelectItem value="video">Video Consultation</SelectItem>
                </SelectContent>
              </Select>
            </div>

            {/* Appointment Notes */}
            <div className="space-y-2">
              <Label className={`text-sm font-medium ${isDarkMode ? 'text-white' : 'text-gray-700'}`}>
                Appointment Notes (Optional)
              </Label>
              <Textarea
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Add any special notes for this appointment (e.g., follow-up goals, specific concerns to address)"
                className={`min-h-[100px] ${isDarkMode ? 'bg-gray-700 border-gray-600 text-white placeholder:text-gray-400' : 'bg-white text-slate-900'}`}
              />
            </div>

            {/* Action Buttons - Sticky Footer */}
            <div className={`flex gap-3 pt-4 pb-2 sticky bottom-0 ${isDarkMode ? 'bg-gray-800 border-gray-700' : 'bg-white border-gray-200'} border-t mt-6 -mx-4 sm:-mx-6 px-4 sm:px-6`}>
              <Button
                type="button"
                variant="outline"
                onClick={onClose}
                className={`flex-1 ${isDarkMode ? 'border-gray-600 text-gray-200 hover:bg-gray-700' : ''}`}
                disabled={isLoading}
              >
                Cancel
              </Button>
              <Button
                type="button"
                onClick={handleBookAppointment}
                disabled={!selectedDate || !selectedTime || !!conflictWarning || isLoading}
                className="flex-1 bg-[#0d5c75] hover:bg-[#0a4a5c] text-white"
              >
                {isLoading ? "Booking..." : "Book Next Appointment"}
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* Success Dialog with PDF Download Option */}
      <Dialog open={showSuccessDialog} onOpenChange={(open) => { if (!open) handleCloseSuccess() }}>
        <DialogContent className={`max-w-md max-h-[90vh] overflow-y-auto ${isDarkMode ? 'bg-gray-800 text-white border-gray-700' : 'bg-white text-slate-900'}`}>
          <DialogHeader>
            <DialogTitle className={`text-xl font-bold ${isDarkMode ? 'text-white' : 'text-[#0d5c75]'} flex items-center gap-2 pr-6`}>
              <CheckCircle2 className="h-6 w-6 text-green-500 shrink-0" />
              Appointment Confirmed!
            </DialogTitle>
          </DialogHeader>

          <div className="space-y-6 mt-4 pb-2">
            <div className={`p-4 rounded-lg ${isDarkMode ? 'bg-green-900/20 border-green-800' : 'bg-green-50 border-green-200'} border`}>
              <p className={`text-sm ${isDarkMode ? 'text-green-200' : 'text-green-800'}`}>
                Your next appointment has been successfully scheduled. Would you like to download a confirmation document?
              </p>
            </div>

            {bookedAppointmentData && (
              <div className="space-y-2">
                <div className={`flex items-center gap-2 text-sm ${isDarkMode ? 'text-gray-300' : 'text-gray-700'}`}>
                  <Calendar className="h-4 w-4 shrink-0" />
                  <span>
                    {new Date(bookedAppointmentData.date).toLocaleDateString('en-US', {
                      weekday: 'long',
                      year: 'numeric',
                      month: 'long',
                      day: 'numeric'
                    })}
                  </span>
                </div>
                <div className={`flex items-center gap-2 text-sm ${isDarkMode ? 'text-gray-300' : 'text-gray-700'}`}>
                  <Clock className="h-4 w-4 shrink-0" />
                  <span>{bookedAppointmentData.time}</span>
                </div>
              </div>
            )}

            <div className="space-y-3">
              <Button
                type="button"
                onClick={handleDownloadConfirmation}
                className="w-full bg-[#0d5c75] hover:bg-[#0a4a5c] text-white flex items-center justify-center gap-2"
              >
                <Download className="h-4 w-4" />
                Download Confirmation PDF
              </Button>

              <Button
                type="button"
                variant="outline"
                onClick={handleCloseSuccess}
                className={`w-full ${isDarkMode ? 'border-gray-600 text-gray-200 hover:bg-gray-700' : ''}`}
              >
                Close
              </Button>
            </div>

            <div className={`flex items-start gap-2 text-xs ${isDarkMode ? 'text-gray-400 bg-gray-700' : 'text-gray-500 bg-gray-50'} p-3 rounded`}>
              <Info className="h-4 w-4 mt-0.5 flex-shrink-0" />
              <p>
                The confirmation PDF includes appointment details, clinic location with QR code, pre-visit instructions, and cancellation policy.
              </p>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </>
  )
}

