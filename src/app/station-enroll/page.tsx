"use client"

import { Suspense, useEffect, useState } from "react"
import { useRouter, useSearchParams } from "next/navigation"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { useSupabase, useUser } from "@/supabase"

type Enrollment = {
  operationName: string
  postName: string
  deviceLabel: string
  officerName: string
  officerEmail: string
  expiresAt: string
}

function StationEnrollContent() {
  const searchParams = useSearchParams()
  const router = useRouter()
  const token = String(searchParams.get("token") ?? "").trim()
  const { supabase } = useSupabase()
  const { user, isUserLoading } = useUser()
  const [enrollment, setEnrollment] = useState<Enrollment | null>(null)
  const [error, setError] = useState("")
  const [email, setEmail] = useState("")
  const [password, setPassword] = useState("")
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (!token) {
      setError("El código de vinculación no está presente.")
      return
    }
    void fetch(`/api/station-device/enroll?token=${encodeURIComponent(token)}`, { cache: "no-store" })
      .then(async (response) => {
        const body = await response.json().catch(() => ({}))
        if (!response.ok) throw new Error(String(body.error ?? "Invitación no disponible."))
        setEnrollment(body.enrollment ?? null)
        setEmail(String(body.enrollment?.officerEmail ?? ""))
      })
      .catch((nextError) => setError(nextError instanceof Error ? nextError.message : "Invitación no disponible."))
  }, [token])

  const login = async () => {
    setBusy(true)
    setError("")
    try {
      const response = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: email.trim().toLowerCase(), password }),
      })
      const body = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(String(body.error ?? "No se pudo iniciar sesión."))
      const { error: sessionError } = await supabase.auth.setSession({
        access_token: body.session?.access_token,
        refresh_token: body.session?.refresh_token,
      })
      if (sessionError) throw sessionError
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : "No se pudo iniciar sesión.")
    } finally {
      setBusy(false)
    }
  }

  const consume = async () => {
    setBusy(true)
    setError("")
    try {
      const { data: session } = await supabase.auth.getSession()
      const response = await fetch("/api/station-device/enroll/consume", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${session.session?.access_token ?? ""}`,
        },
        body: JSON.stringify({ token }),
      })
      const body = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(String(body.error ?? "No se pudo vincular el celular."))
      router.replace("/station")
      router.refresh()
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : "No se pudo vincular el celular.")
      setBusy(false)
    }
  }

  return (
    <main className="min-h-screen bg-[#080808] p-4 flex items-center justify-center">
      <Card className="w-full max-w-md border-white/10 bg-black text-white">
        <CardHeader>
          <CardTitle className="text-xl font-black uppercase">Vincular celular al puesto</CardTitle>
        </CardHeader>
        <CardContent className="space-y-5">
          {error ? <p className="rounded border border-red-400/30 bg-red-400/10 p-3 text-sm text-red-200">{error}</p> : null}
          {!enrollment ? (
            <p className="text-sm text-white/60">{error ? "No se puede continuar." : "Validando invitación..."}</p>
          ) : (
            <>
              <div className="rounded border border-cyan-400/20 bg-cyan-400/10 p-4 space-y-1">
                <p className="text-[10px] font-black uppercase text-cyan-200">{enrollment.operationName}</p>
                <p className="text-lg font-black uppercase">{enrollment.postName}</p>
                <p className="text-sm text-white/65">Dispositivo: {enrollment.deviceLabel}</p>
                <p className="text-sm text-white/65">Cuenta L1: {enrollment.officerName || enrollment.officerEmail}</p>
                <p className="text-[10px] uppercase text-white/45">Vence: {new Date(enrollment.expiresAt).toLocaleString()}</p>
              </div>

              {isUserLoading ? (
                <p className="text-sm text-white/55">Verificando sesión...</p>
              ) : !user ? (
                <div className="space-y-3">
                  <div className="space-y-1">
                    <Label>Correo L1 autorizado</Label>
                    <Input value={email} onChange={(event) => setEmail(event.target.value)} autoComplete="username" />
                  </div>
                  <div className="space-y-1">
                    <Label>Clave</Label>
                    <Input type="password" value={password} onChange={(event) => setPassword(event.target.value)} autoComplete="current-password" />
                  </div>
                  <Button className="w-full bg-primary text-black font-black uppercase" onClick={() => void login()} disabled={busy}>
                    {busy ? "Ingresando..." : "Ingresar con cuenta L1"}
                  </Button>
                </div>
              ) : (
                <div className="space-y-3">
                  <p className="text-sm text-white/65">
                    Sesión actual: <strong>{user.email}</strong>
                  </p>
                  <Button className="w-full bg-primary text-black font-black uppercase" onClick={() => void consume()} disabled={busy}>
                    {busy ? "Vinculando..." : "Confirmar y vincular este celular"}
                  </Button>
                </div>
              )}
            </>
          )}
        </CardContent>
      </Card>
    </main>
  )
}

export default function StationEnrollPage() {
  return (
    <Suspense fallback={<main className="min-h-screen bg-[#080808]" />}>
      <StationEnrollContent />
    </Suspense>
  )
}
