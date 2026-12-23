"use client"

import { useEffect, useMemo, useState } from "react"
import { Bell, BellRing, BellOff, Settings, LogOut, AlertTriangle, ExternalLink, Download } from "lucide-react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { useHeaderNotifications } from "@/hooks/use-header-notifications"
import { usePushNotifications } from "@/hooks/use-push-notifications"
import { useSupabase, useUser } from "@/supabase"
import { useToast } from "@/hooks/use-toast"
import { mapPasswordProviderError, validateStrongPassword } from "@/lib/password-policy"
import { getOfflineOwnerContext } from "@/lib/offline-owner"
import { fetchInternalApi } from "@/lib/internal-api"
import { isRestrictedMode, isClientPortalMode } from "@/lib/access-control"
import { prepare } from "../../../public/field-key-v1.js"
import { getDefaultDashboardRoute } from "@/lib/default-dashboard-route"

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>
  userChoice: Promise<{ outcome: "accepted" | "dismissed"; platform: string }>
}

const INTERNAL_NOTES_SLA_HOURS = Math.max(1, Number(process.env.NEXT_PUBLIC_INTERNAL_NOTES_SLA_HOURS ?? 24))

function toDate(value: unknown) {
  if (value && typeof value === "object") {
    const candidate = value as { toDate?: () => Date }
    if (typeof candidate.toDate === "function") {
      const d = candidate.toDate()
      if (!Number.isNaN(d.getTime())) return d
    }
  }
  if (typeof value === "string" || typeof value === "number") {
    const d = new Date(value)
    if (!Number.isNaN(d.getTime())) return d
  }
  return null
}

function isInternalNoteOverdue(createdAtValue: unknown, statusValue: unknown) {
  const status = String(statusValue ?? "abierta")
  if (status === "resuelta") return false
  const createdAt = toDate(createdAtValue)
  if (!createdAt) return false
  const elapsedMs = Date.now() - createdAt.getTime()
  return elapsedMs >= INTERNAL_NOTES_SLA_HOURS * 60 * 60 * 1000
}

export function HeaderActions() {
  const router = useRouter()
  const { supabase, user } = useSupabase()
  const { toast } = useToast()
  const { user: appUser } = useUser()
  const [deviceOpen, setDeviceOpen] = useState(false)
  const [preparing, setPreparing] = useState(false)
  const [availability, setAvailability] = useState("")
  const canPrepare = !!user?.email && user.roleLevel >= 2 &&
    !isRestrictedMode(user.customPermissions) && !isClientPortalMode(user.customPermissions)
  const [passwordDialogOpen, setPasswordDialogOpen] = useState(false)
  const [newPassword, setNewPassword] = useState("")
  const [confirmPassword, setConfirmPassword] = useState("")
  const [isUpdatingPassword, setIsUpdatingPassword] = useState(false)
  const [installPrompt, setInstallPrompt] = useState<BeforeInstallPromptEvent | null>(null)
  const [canInstall, setCanInstall] = useState(false)
  const [installFallback, setInstallFallback] = useState<"ios" | "unsupported" | null>(null)
  const {
    alerts: recentAlerts,
    unresolvedInternalNotesCount,
    overdueInternalNotesCount,
    unresolvedInternalNotes,
    recentFraudAlerts,
    assignedFindings,
    assignedFindingsCount,
  } = useHeaderNotifications()
  const { status: pushStatus, busy: pushBusy, enable: enablePush, disable: disablePush } = usePushNotifications()
  const recentUnresolvedInternalNotes = useMemo(() => {
    return unresolvedInternalNotes.map((note) => ({
      ...note,
      overdue: isInternalNoteOverdue(note.createdAt, note.status),
    }))
  }, [unresolvedInternalNotes])
  const totalNotificationCount = recentAlerts.length + recentFraudAlerts.length + unresolvedInternalNotesCount + assignedFindingsCount
  const dashboardHomeHref = getDefaultDashboardRoute(appUser ?? user)
  const dashboardHomeLabel = (appUser?.roleLevel ?? user?.roleLevel ?? 1) <= 1 ? "Ver puesto activo" : "Ver en dashboard"

  useEffect(() => {
    const isStandalone = window.matchMedia("(display-mode: standalone)").matches || (window.navigator as Navigator & { standalone?: boolean }).standalone === true
    if (isStandalone) {
      setCanInstall(false)
      return
    }

    const ua = window.navigator.userAgent.toLowerCase()
    const isIOS = /iphone|ipad|ipod/.test(ua)
    const isSafari = /safari/.test(ua) && !/crios|fxios|edgios|opr\//.test(ua)
    if (isIOS && isSafari) {
      setInstallFallback("ios")
      setCanInstall(true)
    } else {
      setInstallFallback("unsupported")
      setCanInstall(true)
    }

    const handleBeforeInstallPrompt = (event: Event) => {
      event.preventDefault()
      setInstallPrompt(event as BeforeInstallPromptEvent)
      setInstallFallback(null)
      setCanInstall(true)
    }

    window.addEventListener("beforeinstallprompt", handleBeforeInstallPrompt)
    return () => window.removeEventListener("beforeinstallprompt", handleBeforeInstallPrompt)
  }, [])

  const handleSignOut = async () => {
    router.replace("/logout")
  }

  const handleChangePassword = async () => {
    const validation = validateStrongPassword(newPassword)
    if (!validation.ok) {
      toast({ title: "Clave invalida", description: validation.message, variant: "destructive" })
      return
    }

    if (newPassword !== confirmPassword) {
      toast({ title: "No coincide", description: "La confirmacion de clave no coincide.", variant: "destructive" })
      return
    }

    setIsUpdatingPassword(true)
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
        body: JSON.stringify({ password: newPassword }),
      })

      const result = await response.json().catch(() => null)
      if (!response.ok) throw new Error(String(result?.error ?? "No se pudo actualizar la clave."))

      try { localStorage.removeItem("ho_field_v1") } catch { /* Storage unavailable */ }
      toast({ title: "Clave actualizada", description: canPrepare
        ? "Para usar la nueva clave sin señal, volvé a configurar el dispositivo."
        : "Su clave fue cambiada correctamente." })
      setPasswordDialogOpen(false)
      setNewPassword("")
      setConfirmPassword("")
    } catch (err: any) {
      toast({ title: "Error", description: mapPasswordProviderError(err?.message), variant: "destructive" })
    } finally {
      setIsUpdatingPassword(false)
    }
  }

  const handleInstallApp = async () => {
    if (!installPrompt) {
      if (installFallback === "ios") {
        toast({
          title: "Instalacion manual en iPhone/iPad",
          description: "Abra en Safari, toque Compartir y elija 'Agregar a pantalla de inicio'."
        })
        return
      }

      toast({
        title: "Instalacion manual",
        description: "Abra en Chrome o Edge y use el menu del navegador para 'Instalar app'."
      })
      return
    }

    await installPrompt.prompt()
    const choice = await installPrompt.userChoice
    if (choice.outcome === "accepted") {
      toast({ title: "Instalacion iniciada", description: "La app se agregara a su dispositivo." })
      setCanInstall(false)
      setInstallPrompt(null)
      return
    }

    toast({ title: "Instalacion cancelada", description: "Puede intentarlo nuevamente desde Configuracion." })
  }

  return (
    <div className="flex items-center gap-2 md:gap-4">
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            className="relative group p-1.5 md:p-2 hover:bg-white/5 rounded-full transition-colors"
            aria-label="Notificaciones"
          >
            <Bell className="w-4 h-4 md:w-5 md:h-5 text-muted-foreground group-hover:text-primary transition-all" />
            {totalNotificationCount > 0 && (
              <span className="absolute top-1 right-1 md:top-2 md:right-2 min-w-[8px] h-2 px-1 flex items-center justify-center bg-primary rounded-full border-2 border-[#030303] text-[9px] font-bold text-black">
                {totalNotificationCount > 9 ? "9+" : totalNotificationCount}
              </span>
            )}
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-72 md:w-80 bg-[#0c0c0c] border-white/10 text-white">
          <DropdownMenuLabel className="text-xs font-black uppercase tracking-wider text-white/80">
            Notificaciones
          </DropdownMenuLabel>
          {overdueInternalNotesCount > 0 ? (
            <div className="px-2 pb-1 text-[10px] font-black uppercase tracking-wider text-red-300">
              {overdueInternalNotesCount} vencida(s) en novedades internas ({INTERNAL_NOTES_SLA_HOURS}h)
            </div>
          ) : null}
          <DropdownMenuSeparator className="bg-white/10" />
          {recentAlerts.length === 0 && recentFraudAlerts.length === 0 && recentUnresolvedInternalNotes.length === 0 && assignedFindings.length === 0 ? (
            <div className="py-6 px-3 text-center text-[11px] text-muted-foreground uppercase tracking-wider">
              Sin notificaciones recientes
            </div>
          ) : (
            <div className="max-h-[280px] overflow-y-auto">
              {recentAlerts.map((a) => (
                <DropdownMenuItem
                  key={a.id}
                  className="flex flex-col items-start gap-0.5 py-3 px-3 cursor-default focus:bg-white/10 focus:text-white"
                >
                  <div className="flex items-center gap-2 w-full">
                    <AlertTriangle className="w-3.5 h-3.5 text-red-400 shrink-0" />
                    <span className="text-[10px] font-black uppercase text-red-400">Alerta</span>
                    <span className="text-[10px] text-white/50 truncate ml-auto">
                      {toDate(a.createdAt)?.toLocaleString?.() ?? "—"}
                    </span>
                  </div>
                  <span className="text-[11px] text-white/70 truncate w-full">{a.userEmail ?? "Sin usuario"}</span>
                </DropdownMenuItem>
              ))}
              {(appUser?.roleLevel ?? 1) >= 2 && recentFraudAlerts.map((a) => (
                <DropdownMenuItem
                  key={`fraud-${a.id}`}
                  className="flex flex-col items-start gap-0.5 py-3 px-3 cursor-default focus:bg-white/10 focus:text-white"
                >
                  <div className="flex items-center gap-2 w-full">
                    <AlertTriangle className="w-3.5 h-3.5 text-amber-300 shrink-0" />
                    <span className="text-[10px] font-black uppercase text-amber-300">Fraude ronda</span>
                    <span className="text-[10px] text-white/50 truncate ml-auto">
                      {toDate(a.at)?.toLocaleString?.() ?? "—"}
                    </span>
                  </div>
                  <span className="text-[11px] text-white/80 truncate w-full">{a.roundName} / {a.officerName}</span>
                  <span className="text-[10px] text-amber-100 truncate w-full">{a.messages[0]}</span>
                </DropdownMenuItem>
              ))}
              {recentUnresolvedInternalNotes.map((note) => (
                <DropdownMenuItem
                  key={`internal-${note.id}`}
                  className="flex flex-col items-start gap-0.5 py-3 px-3 cursor-default focus:bg-white/10 focus:text-white"
                >
                  <div className="flex items-center gap-2 w-full">
                    <AlertTriangle className={`w-3.5 h-3.5 shrink-0 ${note.overdue ? "text-red-300" : "text-blue-300"}`} />
                    <span className={`text-[10px] font-black uppercase ${note.overdue ? "text-red-300" : "text-blue-300"}`}>
                      {note.overdue ? "Novedad vencida" : "Novedad interna"}
                    </span>
                    <span className="text-[10px] text-white/50 truncate ml-auto">
                      {toDate(note.createdAt)?.toLocaleString?.() ?? "—"}
                    </span>
                  </div>
                  <span className="text-[11px] text-white/80 truncate w-full">{note.postName ?? "Puesto"}</span>
                  <span className={`text-[10px] truncate w-full ${note.overdue ? "text-red-200" : "text-blue-100"}`}>
                    Prioridad: {note.priority ?? "media"}
                  </span>
                </DropdownMenuItem>
              ))}
              {assignedFindings.map((finding) => {
                const dueAt = toDate(finding.dueAt)
                const overdue = Boolean(dueAt && dueAt.getTime() < Date.now())
                return (
                  <DropdownMenuItem key={`finding-${finding.id}`} asChild>
                    <Link
                      href="/supervision-findings"
                      className="flex flex-col items-start gap-0.5 py-3 px-3 focus:bg-white/10 focus:text-white"
                    >
                      <div className="flex items-center gap-2 w-full">
                        <AlertTriangle className={`w-3.5 h-3.5 shrink-0 ${overdue ? "text-red-300" : "text-amber-300"}`} />
                        <span className={`text-[10px] font-black uppercase ${overdue ? "text-red-300" : "text-amber-300"}`}>
                          {overdue ? "Hallazgo vencido" : `Hallazgo ${finding.severity.toLowerCase()}`}
                        </span>
                        <span className="text-[10px] text-white/50 truncate ml-auto">
                          {dueAt?.toLocaleDateString() ?? "Sin fecha"}
                        </span>
                      </div>
                      <span className="text-[11px] text-white/80 truncate w-full">{finding.category}</span>
                      <span className="text-[10px] text-white/55 truncate w-full">
                        {[finding.operationName, finding.reviewPost].filter(Boolean).join(" / ") || "Supervisión"}
                      </span>
                    </Link>
                  </DropdownMenuItem>
                )
              })}
            </div>
          )}
          <DropdownMenuSeparator className="bg-white/10" />
          <DropdownMenuItem asChild>
            <Link
              href={dashboardHomeHref}
              className="flex items-center gap-2 cursor-pointer focus:bg-white/10 focus:text-white"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              <span className="text-[11px] font-bold uppercase">{dashboardHomeLabel}</span>
            </Link>
          </DropdownMenuItem>
          {(appUser?.roleLevel ?? 1) >= 2 && (
            <DropdownMenuItem asChild>
              <Link
                href="/rounds"
                className="flex items-center gap-2 cursor-pointer focus:bg-white/10 focus:text-white"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                <span className="text-[11px] font-bold uppercase">Ver alertas de rondas</span>
              </Link>
            </DropdownMenuItem>
          )}
          <DropdownMenuItem asChild>
            <Link
              href="/internal-notes"
              className="flex items-center gap-2 cursor-pointer focus:bg-white/10 focus:text-white"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              <span className="text-[11px] font-bold uppercase">Ver novedades internas</span>
            </Link>
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      <div className="h-6 w-px bg-white/10 hidden md:block" />

      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            className="flex items-center gap-2 md:gap-3 group cursor-pointer rounded-full focus:outline-none focus:ring-2 focus:ring-primary/50"
            aria-label="Configuración"
          >
            <div className="h-8 w-8 md:h-10 md:w-10 rounded-full bg-white/5 flex items-center justify-center border border-white/10 group-hover:border-primary/50 transition-all overflow-hidden">
              <Settings className="w-3.5 h-3.5 md:w-4 md:h-4 text-muted-foreground group-hover:text-primary group-hover:rotate-90 transition-all duration-500" />
            </div>
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-56 bg-[#0c0c0c] border-white/10 text-white">
          <DropdownMenuLabel className="text-xs font-black uppercase tracking-wider text-white/80">
            Cuenta
          </DropdownMenuLabel>
          <DropdownMenuSeparator className="bg-white/10" />
          {canInstall && (
            <DropdownMenuItem
              onSelect={(event) => {
                event.preventDefault()
                void handleInstallApp()
              }}
              className="flex items-center gap-2 cursor-pointer focus:bg-white/10 focus:text-white text-[11px] font-bold uppercase"
            >
              <Download className="w-4 h-4" />
              Instalar app
            </DropdownMenuItem>
          )}
          {(pushStatus === "enabled" || pushStatus === "disabled") && (
            <DropdownMenuItem
              onSelect={(event) => {
                event.preventDefault()
                if (pushBusy) return
                void (pushStatus === "enabled" ? disablePush() : enablePush())
              }}
              className="flex items-center gap-2 cursor-pointer focus:bg-white/10 focus:text-white text-[11px] font-bold uppercase"
            >
              {pushStatus === "enabled" ? <BellOff className="w-4 h-4" /> : <BellRing className="w-4 h-4" />}
              {pushBusy
                ? "Procesando..."
                : pushStatus === "enabled"
                  ? "Desactivar notificaciones"
                  : "Activar notificaciones"}
            </DropdownMenuItem>
          )}
          {pushStatus === "denied" && (
            <DropdownMenuItem
              disabled
              className="flex items-center gap-2 text-[11px] font-bold uppercase opacity-60"
            >
              <BellOff className="w-4 h-4" />
              Notificaciones bloqueadas
            </DropdownMenuItem>
          )}
          {canPrepare && (
            <DropdownMenuItem
              onSelect={() => { setAvailability(""); setDeviceOpen(true) }}
              className="flex items-center gap-2 cursor-pointer focus:bg-white/10 focus:text-white text-[11px] font-bold uppercase"
            >
              <Settings className="w-4 h-4" />
              Configurar dispositivo
            </DropdownMenuItem>
          )}
          <DropdownMenuItem
            onSelect={(event) => {
              event.preventDefault()
              setPasswordDialogOpen(true)
            }}
            className="flex items-center gap-2 cursor-pointer focus:bg-white/10 focus:text-white text-[11px] font-bold uppercase"
          >
            <Settings className="w-4 h-4" />
            Cambiar clave
          </DropdownMenuItem>
          <DropdownMenuItem
            onClick={handleSignOut}
            className="flex items-center gap-2 cursor-pointer focus:bg-red-500/20 focus:text-red-400 text-[11px] font-bold uppercase"
          >
            <LogOut className="w-4 h-4" />
            Cerrar sesión
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      {canPrepare && <Dialog open={deviceOpen} onOpenChange={setDeviceOpen}>
        <DialogContent className="bg-[#0c0c0c] border-white/10 text-white sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Configurar dispositivo</DialogTitle>
            <DialogDescription className="text-white/70">
              Con internet, activá la supervisión sin señal por 24 horas en tu teléfono personal.
              Usá la misma clave con la que entrás a la app. Si cambiás la clave, renová el acceso.
            </DialogDescription>
          </DialogHeader>
          <form className="grid gap-3" onSubmit={async event => {
            event.preventDefault()
            if (preparing) return
            const form = event.currentTarget
            const secret = String(new FormData(form).get("password") ?? "")
            form.reset()
            const owner = getOfflineOwnerContext()
            setPreparing(true)
            setAvailability("Preparando el acceso…")
            try {
              const cache = await caches.open("ho-seguridad-static-v13")
              for (const asset of ["/field-v1.html", "/field-v1.js", "/field-key-v1.js"]) {
                if (!(await cache.match(asset)) || !navigator.serviceWorker.controller) throw Error("Actualizá la página con internet y volvé a intentar.")
              }
              const response = await fetchInternalApi(supabase, "/api/supervision/context?includeReports=0&includeOperationCatalog=1&includeWeaponsCatalog=0&includeOfficerDirectory=1",
                { cache: "no-store", supervisionOwner: owner })
              if (!response.ok || !canPrepare || user?.uid !== owner.userId) throw Error("Verificá tu sesión y conexión.")
              const { operationCatalog, officerDirectory } = await response.json()
              if (!operationCatalog?.length || !Array.isArray(officerDirectory)) throw Error("Catálogo no disponible.")
              const verification = await fetch("/api/auth/login", {
                method: "POST",
                credentials: "omit",
                cache: "no-store",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ email: user?.email, password: secret, verifyOnly: true }),
              })
              if (verification.status === 429) throw Error("Demasiados intentos. Esperá unos minutos.")
              if (!verification.ok) throw Error(verification.status >= 500
                ? "No se pudo validar la clave. Intentá de nuevo."
                : "Verificá tu clave de ingreso.")
              if ((await verification.json()).verifiedUserId !== owner.userId) throw Error("Verificá tu sesión.")
              const until = await prepare(owner, secret, { operationCatalog, officerDirectory })
              form.reset()
              setAvailability("Listo para abrir sin señal hasta " + new Date(until).toLocaleString("es-CR"))
            } catch (error) {
              setAvailability(error instanceof Error && !(error instanceof TypeError)
                ? error.message : "Revisá tu conexión e intentá de nuevo.")
            } finally {
              setPreparing(false)
            }
          }}>
            <input hidden readOnly autoComplete="username" value={user?.email ?? ""} />
            <Label htmlFor="device-password">Clave de ingreso</Label>
            <Input id="device-password" name="password" type="password" autoComplete="current-password" required disabled={preparing} />
            <Button type="submit" disabled={preparing}>Activar acceso sin señal</Button>
            <p className="text-sm text-amber-300" role="status">{availability}</p>
          </form>
        </DialogContent>
      </Dialog>}

      <Dialog open={passwordDialogOpen} onOpenChange={setPasswordDialogOpen}>
        <DialogContent className="bg-[#0c0c0c] border-white/10 text-white sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="text-sm font-black uppercase tracking-wider">Cambiar clave</DialogTitle>
            <DialogDescription className="text-[11px] text-white/60">
              Defina su nueva clave de acceso.
            </DialogDescription>
          </DialogHeader>

          <div className="grid gap-3 py-2">
            <div className="grid gap-1.5">
              <Label htmlFor="new-password" className="text-[10px] uppercase font-black text-primary">Nueva clave</Label>
              <Input
                id="new-password"
                type="password"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                className="bg-black/40 border-white/10"
                placeholder="Minimo 8 caracteres"
              />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="confirm-password" className="text-[10px] uppercase font-black text-primary">Confirmar clave</Label>
              <Input
                id="confirm-password"
                type="password"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                className="bg-black/40 border-white/10"
                placeholder="Repita la nueva clave"
              />
            </div>
          </div>

          <DialogFooter>
            <Button
              type="button"
              onClick={handleChangePassword}
              disabled={isUpdatingPassword}
              className="w-full bg-primary text-black font-black uppercase"
            >
              {isUpdatingPassword ? "Actualizando..." : "Actualizar clave"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
