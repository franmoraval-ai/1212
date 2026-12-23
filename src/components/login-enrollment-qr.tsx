"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import { Camera, QrCode, ScanLine } from "lucide-react"
import { useRouter } from "next/navigation"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { useQrScanner } from "@/hooks/use-qr-scanner"
import { parseStationEnrollmentQr } from "@/lib/station-enrollment-qr"

export function LoginEnrollmentQr() {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [manualValue, setManualValue] = useState("")
  const [validationError, setValidationError] = useState<string | null>(null)
  const lastInvalidValueRef = useRef("")

  const openEnrollment = useCallback((rawValue: string) => {
    const destination = parseStationEnrollmentQr(rawValue, window.location.origin)
    if (!destination) {
      if (lastInvalidValueRef.current !== rawValue) {
        lastInvalidValueRef.current = rawValue
        setValidationError("El QR no es una invitación válida para vincular este celular.")
      }
      return false
    }

    setValidationError(null)
    setOpen(false)
    router.push(destination)
    return true
  }, [router])

  const { videoRef, isScanning, scanError, qrSupported, startScanner, stopScanner } = useQrScanner({
    onDetected: (value) => {
      if (openEnrollment(value)) stopScanner()
    },
    autoStopOnDetected: false,
    errorNoCamera: "Este navegador no permite acceso a la cámara.",
    errorCameraStart: "No se pudo abrir la cámara. Revise los permisos del navegador.",
  })

  useEffect(() => {
    if (!open) {
      stopScanner()
      return
    }

    setValidationError(null)
    lastInvalidValueRef.current = ""
    void startScanner()
    return () => stopScanner()
  }, [open, startScanner, stopScanner])

  const handleOpenChange = (nextOpen: boolean) => {
    setOpen(nextOpen)
    if (!nextOpen) {
      setManualValue("")
      setValidationError(null)
    }
  }

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogTrigger asChild>
        <Button type="button" variant="outline" className="h-11 w-full border-white/10 bg-white/[0.025] text-white hover:bg-white/10">
          <QrCode className="size-4 text-primary" />
          Vincular celular con QR
        </Button>
      </DialogTrigger>
      <DialogContent className="w-[95vw] max-w-md border-white/10 bg-[#0c0c0c] text-white">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-sm font-black uppercase tracking-wider">
            <ScanLine className="size-4 text-primary" />
            Escanear invitación L1
          </DialogTitle>
          <DialogDescription className="text-xs leading-5 text-white/50">
            Escanee el QR generado por L4 para el puesto. Después deberá ingresar la cuenta y clave autorizadas.
          </DialogDescription>
        </DialogHeader>

        <div className="relative flex h-60 items-center justify-center overflow-hidden rounded-lg border border-white/10 bg-black">
          <video ref={videoRef} muted playsInline className="h-full w-full object-cover" />
          {!isScanning ? (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-black/45 text-white/55">
              <Camera className="size-7" />
              <span className="text-[10px] font-black uppercase tracking-wider">Iniciando cámara</span>
            </div>
          ) : (
            <div className="absolute bottom-3 left-3 flex items-center gap-1.5 rounded-full bg-black/75 px-3 py-1.5 text-[9px] font-black uppercase text-primary">
              <ScanLine className="size-3.5" />
              Escaneando
            </div>
          )}
        </div>

        {scanError ? <p className="text-xs text-red-300">{scanError}</p> : null}
        {validationError ? <p className="text-xs text-amber-200">{validationError}</p> : null}
        {!qrSupported ? <p className="text-xs text-amber-200">Este navegador no soporta cámara. Puede pegar el enlace debajo.</p> : null}

        <div className="space-y-2 border-t border-white/10 pt-4">
          <Label htmlFor="enrollment-link" className="text-[10px] font-black uppercase tracking-wider text-white/60">
            Pegar enlace de invitación
          </Label>
          <div className="flex gap-2">
            <Input
              id="enrollment-link"
              value={manualValue}
              onChange={(event) => setManualValue(event.target.value)}
              placeholder="https://hoseguridad.com/station-enroll?token=..."
              className="h-10 border-white/10 bg-black/35"
            />
            <Button
              type="button"
              className="h-10 shrink-0 bg-primary font-black uppercase text-black"
              onClick={() => openEnrollment(manualValue)}
              disabled={!manualValue.trim()}
            >
              Abrir
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}
