"use client"

import React, { useState, useEffect, useCallback } from 'react'
import {
  markMessagesReadFirestore,
  subscribeStaffChatMessagesFirestore,
} from '@/lib/firebase-chat-db'

interface ChatNotificationBadgeProps {
  currentUserId: string
  currentUserRole: 'admin' | 'staff'
  className?: string
}

export default function ChatNotificationBadge({
  currentUserId,
  className = ""
}: ChatNotificationBadgeProps) {
  const [unreadCount, setUnreadCount] = useState(0)
  const [isVisible, setIsVisible] = useState(false)

  useEffect(() => {
    const unsubscribe = subscribeStaffChatMessagesFirestore((msgs) => {
      const unread = msgs.filter(
        (m) =>
          !m.read &&
          !m.is_deleted &&
          m.sender_id !== currentUserId &&
          (!m.message_type || ['text', 'file', 'call'].includes(m.message_type)),
      )
      setUnreadCount(unread.length)
      setIsVisible(unread.length > 0)
    })

    return () => {
      unsubscribe()
    }
  }, [currentUserId])

  const markAllAsRead = useCallback(async () => {
    try {
      setUnreadCount(0)
      setIsVisible(false)
      await markMessagesReadFirestore([])
    } catch (error) {
      console.error('Error marking messages as read:', error)
    }
  }, [])

  React.useImperativeHandle(React.createRef(), () => ({
    markAllAsRead
  }))

  if (!isVisible || unreadCount === 0) {
    return null
  }

  return (
    <div
      className={`absolute -top-1 -right-1 z-20 ${className}`}
      style={{ animation: 'badgePulse 2s infinite' }}
    >
      <div
        className="absolute inset-0 bg-red-500/30 rounded-full blur-sm"
        style={{ transform: 'scale(1.2)' }}
      />
      <div
        className="relative bg-gradient-to-br from-red-500 to-red-600 text-white text-xs font-bold rounded-full min-w-[18px] h-5 flex items-center justify-center border border-white/20 shadow-md"
        style={{
          boxShadow: '0 2px 8px rgba(239, 68, 68, 0.4), 0 0 0 1px rgba(255, 255, 255, 0.1)',
          fontSize: unreadCount > 99 ? '10px' : '11px',
          padding: unreadCount > 99 ? '0 3px' : '0',
          minWidth: unreadCount > 99 ? '20px' : '18px'
        }}
      >
        {unreadCount > 99 ? '99+' : unreadCount}
      </div>
    </div>
  )
}
