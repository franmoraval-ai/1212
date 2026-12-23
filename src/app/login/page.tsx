"use client"

import { useState, useEffect } from "react"
import Image from "next/image"
import { useRouter } from "next/navigation"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Eye, EyeOff, Shield } from "lucide-react"
import { useSupabase } from "@/supabase"
import { useToast } from "@/hooks/use-toast"
import { mapPasswordProviderError, validateStrongPassword } from "@/lib/password-policy"
import { getDefaultDashboardRoute } from "@/lib/default-dashboard-route"
import { LoginEnrollmentQr } from "@/components/login-enrollment-qr"

export default function LoginPage() {
  const [isRecoveryMode, setIsRecoveryMode] = useState(false)
  const [hasCheckedRecoveryLink, setHasCheckedRecoveryLink] = useState(false)
  const [email, setEmail] = useState("")
  const [password, setPassword] = useState("")
  const [confirmPassword, setConfirmPassword] = useState("")
  const [showPassword, setShowPassword] = useState(false)
  const [showConfirmPassword, setShowConfirmPassword] = useState(false)
  const [loading, setLoading] = useState(false)
  const router = useRouter()
  const { supabase, user, isUserLoading } = useSupabase()
  const { toast } = useToast()

  // En recuperación de clave no redirigir al dashboard automáticamente.
  useEffect(() => {
    if (hasCheckedRecoveryLink && !isUserLoading && user && !isRecoveryMode) {
      setLoading(false)
      router.replace(getDefaultDashboardRoute(user))
    }
  }, [hasCheckedRecoveryLink, isUserLoading, user, router, isRecoveryMode])

  useEffect(() => {
    if (typeof window === "undefined") return

    const hash = window.location.hash.startsWith("#")
      ? window.location.hash.slice(1)
      : window.location.hash
    const hashParams = new URLSearchParams(hash)
    const type = hashParams.get("type")
    const searchParams = new URLSearchParams(window.location.search)
    const recoveryError = searchParams.get("recovery_error")

    if (type === "recovery" || searchParams.get("recovery") === "1") {
      setIsRecoveryMode(true)
      toast({ title: "Recuperación activa", description: "Defina su nueva clave para continuar." })
    } else if (recoveryError) {
      toast({
        title: "Enlace no válido",
        description: "El enlace de recuperación venció o ya fue utilizado. Solicite uno nuevo.",
        variant: "destructive",
      })
    }
    setHasCheckedRecoveryLink(true)

    const { data: { subscription } } = supabase.auth.onAuthStateChange((event) => {
      if (event === "PASSWORD_RECOVERY") {
        setIsRecoveryMode(true)
      }
    })

    return () => subscription.unsubscribe()
  }, [supabase.auth, toast])

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault()
    setLoading(true)

    const normalizedEmail = email.trim().toLowerCase()

    try {
      const response = await fetch("/api/auth/login", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ email: normalizedEmail, password }),
      })

      const result = await response.json().catch(() => null)
      if (!response.ok) {
        throw new Error(String(result?.error ?? "No se pudo iniciar sesión."))
      }

      const accessToken = String(result?.session?.access_token ?? "")
      const refreshToken = String(result?.session?.refresh_token ?? "")
      if (!accessToken || !refreshToken) {
        throw new Error("La sesión no se pudo establecer. Intente nuevamente.")
      }

      const { error } = await supabase.auth.setSession({
        access_token: accessToken,
        refresh_token: refreshToken,
      })
      if (error) throw error

      toast({
        title: "ACCESO AUTORIZADO",
        description: "Redirigiendo al panel...",
      })

      router.replace("/")
      router.refresh()
    } catch (err: any) {
      toast({
        title: "FALLO DE AUTENTICACIÓN",
        description: err.message || "Credenciales inválidas.",
        variant: "destructive"
      })
      setLoading(false)
    }
  }

  const handleRecoveryUpdate = async (e: React.FormEvent) => {
    e.preventDefault()
    setLoading(true)

    const validation = validateStrongPassword(password)
    if (!validation.ok) {
      toast({ title: "CLAVE NO VALIDA", description: validation.message, variant: "destructive" })
      setLoading(false)
      return
    }

    if (password !== confirmPassword) {
      toast({ title: "NO COINCIDE", description: "La confirmación de clave no coincide.", variant: "destructive" })
      setLoading(false)
      return
    }

    try {
      const { data } = await supabase.auth.getSession()
      const accessToken = String(data.session?.access_token ?? "").trim()

      const response = await fetch("/api/auth/update-password", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
        },
        credentials: "include",
        body: JSON.stringify({ password }),
      })

      const result = await response.json().catch(() => null)
      if (!response.ok) throw new Error(String(result?.error ?? "No se pudo actualizar la clave."))

      await supabase.auth.signOut().catch(() => undefined)
      const logoutResponse = await fetch("/api/auth/logout", {
        method: "POST",
        credentials: "include",
      })
      if (!logoutResponse.ok) {
        throw new Error("La clave se actualizó, pero no se pudo cerrar la sesión de recuperación. Recargue la página antes de ingresar.")
      }
      toast({ title: "CLAVE ACTUALIZADA", description: "Ya puede ingresar al sistema con su nueva clave." })
      setIsRecoveryMode(false)
      setPassword("")
      setConfirmPassword("")
      setShowPassword(false)
      setShowConfirmPassword(false)
      router.replace("/login")
      router.refresh()
    } catch (err: any) {
      toast({ title: "ERROR", description: mapPasswordProviderError(err?.message), variant: "destructive" })
    } finally {
      setLoading(false)
    }
  }

  const handleForgotPassword = async () => {
    if (!email) {
      toast({ title: "Correo requerido", description: "Ingrese su correo para recuperar la clave.", variant: "destructive" })
      return
    }

    setLoading(true)
    try {
      const redirectTo = typeof window !== "undefined"
        ? `${window.location.origin}/auth/callback`
        : undefined
      const response = await fetch("/api/auth/recover", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ email: email.trim().toLowerCase(), redirectTo }),
      })

      const result = await response.json().catch(() => null)
      if (!response.ok) throw new Error(String(result?.error ?? "No se pudo enviar el correo de recuperacion."))

      toast({ title: "Correo enviado", description: "Revise su correo para cambiar la clave." })
    } catch (err: any) {
      toast({ title: "Error", description: err.message || "No se pudo enviar el correo de recuperacion.", variant: "destructive" })
    } finally {
      setLoading(false)
    }
  }

  return (
    <main className="relative flex min-h-screen items-center justify-center overflow-hidden bg-[#080808] p-4 sm:p-8">
      <div className="absolute inset-0 bg-[radial-gradient(circle_at_20%_20%,rgba(245,158,11,0.10),transparent_35%),radial-gradient(circle_at_85%_80%,rgba(30,58,138,0.14),transparent_36%)]" />
      <div className="relative z-10 grid w-full max-w-5xl overflow-hidden rounded-2xl border border-white/10 bg-[#0d0d0d]/90 shadow-[0_35px_100px_rgba(0,0,0,0.65)] backdrop-blur-xl lg:grid-cols-[1.05fr_0.95fr]">
        <section className="hidden min-h-[650px] flex-col justify-between border-r border-white/10 bg-black/25 p-12 lg:flex">
          <div className="flex items-center gap-4">
            <Image
              src="/brand-logo.png"
              alt="Los Halcones del Oriente"
              width={64}
              height={64}
              priority
              className="size-16 rounded-xl border border-amber-300/40 object-cover shadow-[0_0_32px_rgba(245,158,11,0.18)]"
            />
            <div>
              <p className="text-sm font-black uppercase tracking-[0.15em] text-white">Los Halcones</p>
              <p className="mt-1 text-[10px] font-bold uppercase tracking-[0.2em] text-primary/75">Mando y control operativo</p>
            </div>
          </div>
          <div className="max-w-md space-y-5">
            <p className="text-[10px] font-black uppercase tracking-[0.24em] text-primary">HO Seguridad</p>
            <h1 className="text-4xl font-black leading-tight tracking-tight text-white">
              Operación segura.<br />Decisiones a tiempo.
            </h1>
            <p className="text-sm leading-7 text-white/50">
              Acceso protegido a rondas, supervisión, personal y control operativo desde un solo lugar.
            </p>
          </div>
          <div className="flex items-center gap-3 text-white/35">
            <Shield className="size-4 text-primary/60" />
            <span className="text-[9px] font-bold uppercase tracking-[0.2em]">Sesión cifrada y permisos por nivel</span>
          </div>
        </section>

        <section className="flex flex-col justify-center p-6 sm:p-10 lg:p-12">
          <div className="mb-8 flex items-center gap-3 lg:hidden">
            <Image
              src="/brand-logo.png"
              alt="Los Halcones del Oriente"
              width={52}
              height={52}
              priority
              className="size-12 rounded-lg border border-amber-300/40 object-cover"
            />
            <div>
              <p className="text-sm font-black uppercase text-white">Los Halcones</p>
              <p className="text-[9px] font-bold uppercase tracking-[0.18em] text-primary/70">Mando y control</p>
            </div>
          </div>
          <div className="mb-7 space-y-2">
            <p className="text-[10px] font-black uppercase tracking-[0.2em] text-primary">Acceso seguro</p>
            <h2 className="text-2xl font-black tracking-tight text-white">
              {isRecoveryMode ? "Actualice su clave" : "Ingrese a su operación"}
            </h2>
            <p className="text-sm leading-6 text-white/45">
              {isRecoveryMode
                ? "Defina una clave nueva para continuar."
                : "Use las credenciales asignadas por su administrador."}
            </p>
          </div>

          <form onSubmit={isRecoveryMode ? handleRecoveryUpdate : handleLogin} className="space-y-5">
          {isRecoveryMode && (
            <div className="rounded-lg border border-primary/25 bg-primary/10 p-3 text-center">
              <span className="text-[10px] font-black uppercase tracking-wider text-primary">Modo recuperación de clave</span>
            </div>
          )}

          {!isRecoveryMode && (
          <div className="space-y-2">
            <Label htmlFor="email" className="text-[10px] font-black uppercase tracking-widest text-[#F59E0B]">Correo</Label>
            <Input 
              id="email" 
              type="email" 
              placeholder="CORREO ASOCIADO A SU CUENTA"
              required
              className="h-12 border-white/10 bg-black/35 text-white focus:border-primary/60"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </div>
          )}
          
          <div className="space-y-2">
            <Label htmlFor="pass" className="text-[10px] font-black uppercase tracking-widest text-[#F59E0B]">{isRecoveryMode ? "Nueva Clave" : "Clave de Operación"}</Label>
            <div className="relative">
              <Input
                id="pass"
                type={showPassword ? "text" : "password"}
                autoComplete={isRecoveryMode ? "new-password" : "current-password"}
                placeholder={isRecoveryMode ? "Minimo 8 caracteres" : "••••••••"}
                required
                className="h-12 border-white/10 bg-black/35 pr-12 text-white focus:border-primary/60"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
              <button
                type="button"
                onClick={() => setShowPassword((visible) => !visible)}
                aria-label={showPassword ? "Ocultar clave" : "Mostrar clave"}
                title={showPassword ? "Ocultar clave" : "Mostrar clave"}
                className="absolute inset-y-0 right-0 flex w-12 items-center justify-center text-white/45 transition-colors hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#F59E0B]"
              >
                {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>
          </div>

          {isRecoveryMode && (
            <div className="space-y-2">
              <Label htmlFor="confirmPass" className="text-[10px] font-black uppercase tracking-widest text-[#F59E0B]">Confirmar Clave</Label>
              <div className="relative">
                <Input
                  id="confirmPass"
                  type={showConfirmPassword ? "text" : "password"}
                  autoComplete="new-password"
                  placeholder="Repita la nueva clave"
                  required
                  className="h-12 border-white/10 bg-black/35 pr-12 text-white focus:border-primary/60"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                />
                <button
                  type="button"
                  onClick={() => setShowConfirmPassword((visible) => !visible)}
                  aria-label={showConfirmPassword ? "Ocultar confirmación de clave" : "Mostrar confirmación de clave"}
                  title={showConfirmPassword ? "Ocultar confirmación de clave" : "Mostrar confirmación de clave"}
                  className="absolute inset-y-0 right-0 flex w-12 items-center justify-center text-white/45 transition-colors hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#F59E0B]"
                >
                  {showConfirmPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            </div>
          )}

          <Button 
            type="submit" 
            disabled={loading}
            className="h-12 w-full bg-primary font-black uppercase tracking-[0.14em] text-black hover:bg-primary/90"
          >
            {loading ? "PROCESANDO..." : isRecoveryMode ? "ACTUALIZAR CLAVE" : "INGRESAR AL SISTEMA"}
          </Button>

          {!isRecoveryMode && (
          <div className="flex flex-col gap-3 pt-1 text-center">
            <LoginEnrollmentQr />
            <button
              type="button"
              onClick={handleForgotPassword}
              disabled={loading}
              className="text-[9px] font-black text-muted-foreground hover:text-white uppercase tracking-widest transition-colors disabled:opacity-50"
            >
              ¿OLVIDÓ SU CLAVE TÁCTICA?
            </button>
          </div>
          )}
          </form>
        </section>
      </div>
    </main>
  )
}