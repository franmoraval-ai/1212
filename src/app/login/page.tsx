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

const ALLOWED_EMAIL_DOMAINS = ["gmail.com", "hoseguridacr.com", "hoseguridad.com"]

const isAllowedDomain = (email: string) => {
  const domain = email.toLowerCase().split("@")[1] ?? ""
  return ALLOWED_EMAIL_DOMAINS.includes(domain)
}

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

    if (normalizedEmail && !isAllowedDomain(normalizedEmail)) {
      toast({
        title: "ACCESO DENEGADO",
        description: "Dominios permitidos: gmail.com, hoseguridacr.com, hoseguridad.com.",
        variant: "destructive"
      })
      setLoading(false)
      return
    }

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

    if (!isAllowedDomain(email)) {
      toast({
        title: "ACCESO DENEGADO",
        description: "Dominios permitidos: gmail.com, hoseguridacr.com, hoseguridad.com.",
        variant: "destructive"
      })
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
    <div className="min-h-screen bg-[#0A0A0A] flex flex-col items-center justify-center p-4 relative overflow-hidden">
      <div className="absolute top-0 left-0 w-full h-full bg-[radial-gradient(circle_at_50%_40%,rgba(245,158,11,0.05)_0%,transparent_70%)]" />
      
      <div className="w-full max-w-md z-10 space-y-12">
        <div className="flex flex-col items-center space-y-6">
          <Image
            src="/brand-logo.png"
            alt="Los Halcones del Oriente"
            width={176}
            height={176}
            priority
            className="size-36 sm:size-44 rounded border border-amber-300/50 object-cover shadow-[0_0_44px_rgba(245,158,11,0.22)]"
          />
          <div className="text-center space-y-1">
            <h1 className="text-3xl sm:text-4xl font-black text-white italic uppercase">
              LOS HALCONES DEL ORIENTE
            </h1>
            <div className="flex items-center justify-center gap-2">
              <span className="badge-nivel-4">NIVEL 4</span>
              <span className="text-[10px] font-bold text-muted-foreground uppercase tracking-[0.2em]">HO SEGURIDAD · MANDO CENTRAL</span>
            </div>
          </div>
        </div>

        <form onSubmit={isRecoveryMode ? handleRecoveryUpdate : handleLogin} className="space-y-6 bg-[#111111]/80 backdrop-blur-xl p-10 rounded border border-white/5 shadow-2xl">
          {isRecoveryMode && (
            <div className="rounded border border-primary/30 bg-primary/10 p-3 text-center">
              <span className="text-[10px] font-black uppercase tracking-wider text-primary">Modo recuperación de clave</span>
            </div>
          )}

          {!isRecoveryMode && (
          <div className="space-y-2">
            <Label htmlFor="email" className="text-[10px] font-black uppercase tracking-widest text-[#F59E0B]">Correo</Label>
            <Input 
              id="email" 
              type="email" 
              placeholder="USUARIO@GMAIL.COM" 
              required
              className="bg-black/50 border-white/10 h-14 text-white font-bold uppercase focus:border-[#F59E0B] transition-colors"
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
                className="bg-black/50 border-white/10 h-14 pr-12 text-white font-bold focus:border-[#F59E0B] transition-colors"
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
                  className="bg-black/50 border-white/10 h-14 pr-12 text-white font-bold focus:border-[#F59E0B] transition-colors"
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
            className="w-full h-14 bg-[#F59E0B] hover:bg-[#D97706] text-black font-black uppercase tracking-[0.2em] italic shadow-[0_0_30px_rgba(245,158,11,0.2)]"
          >
            {loading ? "PROCESANDO..." : isRecoveryMode ? "ACTUALIZAR CLAVE" : "INGRESAR AL SISTEMA"}
          </Button>

          {!isRecoveryMode && (
          <div className="flex flex-col gap-3 pt-4 text-center">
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

        <div className="flex items-center justify-center gap-6 opacity-30">
          <Shield className="w-5 h-5 text-white" />
          <div className="w-px h-4 bg-white/20" />
          <span className="text-[8px] font-black text-white uppercase tracking-[0.4em]">PROTOCOLO DE SEGURIDAD ACTIVO</span>
        </div>
      </div>
    </div>
  )
}