"use client"

import React, { useState } from 'react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Database, MessageCircle, CheckCircle, AlertCircle } from 'lucide-react'
import { setupChatDatabase } from '@/lib/database-setup'

export default function SetupChat() {
  const [status, setStatus] = useState<'idle' | 'checking' | 'ready' | 'error'>('idle')

  const handleVerifyFirebase = async () => {
    setStatus('checking')
    const ok = await setupChatDatabase()
    setStatus(ok ? 'ready' : 'error')
  }

  return (
    <div className="min-h-screen bg-gradient-to-br from-emerald-50 via-teal-50 to-cyan-100 p-8">
      <div className="max-w-4xl mx-auto">
        <div className="text-center mb-8">
          <div className="flex items-center justify-center space-x-3 mb-4">
            <MessageCircle className="h-8 w-8 text-emerald-600" />
            <h1 className="text-3xl font-bold text-gray-900">Firebase Chat System Setup</h1>
          </div>
          <p className="text-gray-600">Verify Cloud Firestore collections and Firebase Storage connectivity for real-time clinic chat</p>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-8">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center space-x-2">
                <Database className="h-5 w-5" />
                <span>Firebase Setup Instructions</span>
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="flex items-start space-x-3">
                <div className="bg-emerald-100 p-2 rounded-full mt-1">
                  <span className="text-emerald-600 font-semibold">1</span>
                </div>
                <div>
                  <h3 className="font-semibold">Open Firebase Console</h3>
                  <p className="text-sm text-gray-600">Select the gonstead-chiropractic-clinic project in Firebase Console</p>
                </div>
              </div>

              <div className="flex items-start space-x-3">
                <div className="bg-emerald-100 p-2 rounded-full mt-1">
                  <span className="text-emerald-600 font-semibold">2</span>
                </div>
                <div>
                  <h3 className="font-semibold">Enable Cloud Firestore &amp; Storage</h3>
                  <p className="text-sm text-gray-600">Ensure Firestore collections (patient_chats, staff_chat_messages, user_status) and Firebase Storage are enabled</p>
                </div>
              </div>

              <div className="flex items-start space-x-3">
                <div className="bg-emerald-100 p-2 rounded-full mt-1">
                  <span className="text-emerald-600 font-semibold">3</span>
                </div>
                <div>
                  <h3 className="font-semibold">Verify Live Connection</h3>
                  <p className="text-sm text-gray-600">Run the Firestore connectivity check or test messaging from the dashboards</p>
                </div>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center justify-between">
                <div className="flex items-center space-x-2">
                  <Database className="h-5 w-5" />
                  <span>Firestore Connectivity Check</span>
                </div>
                <Button onClick={handleVerifyFirebase} variant="outline" size="sm" disabled={status === 'checking'}>
                  {status === 'checking' ? 'Checking...' : 'Test Connection'}
                </Button>
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="bg-gray-900 text-gray-100 p-4 rounded-lg text-sm font-mono space-y-1">
                <p>Collections: patient_chats, staff_chat_messages, user_status, media_files</p>
                <p>Storage Paths: chat-files/*, chat-media/*, treatment-notes/*</p>
                <p>Status: {status.toUpperCase()}</p>
              </div>
              {status === 'ready' && (
                <div className="flex items-center gap-2 text-emerald-700 text-sm font-medium">
                  <CheckCircle className="h-4 w-4" />
                  <span>Connected to Firebase Firestore successfully.</span>
                </div>
              )}
              {status === 'error' && (
                <div className="flex items-center gap-2 text-amber-700 text-sm font-medium">
                  <AlertCircle className="h-4 w-4" />
                  <span>Check Firebase Firestore rules or internet connectivity.</span>
                </div>
              )}
            </CardContent>
          </Card>
        </div>

        <Card className="mt-8">
          <CardHeader>
            <CardTitle>Quick Access</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <Button
                onClick={() => window.open('https://console.firebase.google.com', '_blank')}
                className="w-full"
              >
                <Database className="h-4 w-4 mr-2" />
                Open Firebase Console
              </Button>
              <Button
                onClick={() => window.open('/staff-dashboard', '_blank')}
                variant="outline"
                className="w-full"
              >
                <MessageCircle className="h-4 w-4 mr-2" />
                Test Staff Chat
              </Button>
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  )
}
