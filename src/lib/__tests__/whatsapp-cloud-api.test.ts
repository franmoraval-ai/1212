import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { sendWhatsappDocumentTemplate, sendWhatsappTemplateAlert } from "@/lib/whatsapp-cloud-api"

describe("WhatsApp Cloud API", () => {
  const originalFetch = globalThis.fetch

  beforeEach(() => {
    process.env.WHATSAPP_CLOUD_API_TOKEN = "test-token"
    process.env.WHATSAPP_CLOUD_API_PHONE_NUMBER_ID = "phone-id"
    process.env.WHATSAPP_CLOUD_API_DOCUMENT_TEMPLATE_NAME = "gestion_boleta_operativa"
    process.env.WHATSAPP_CLOUD_API_TEMPLATE_LANG = "es_ES"
  })

  afterEach(() => {
    globalThis.fetch = originalFetch
    delete process.env.WHATSAPP_CLOUD_API_TOKEN
    delete process.env.WHATSAPP_CLOUD_API_PHONE_NUMBER_ID
    delete process.env.WHATSAPP_CLOUD_API_DOCUMENT_TEMPLATE_NAME
    delete process.env.WHATSAPP_CLOUD_API_TEMPLATE_LANG
    vi.restoreAllMocks()
  })

  it("uploads the PDF and sends the approved template with action payloads", async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = []
    globalThis.fetch = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url
      calls.push({ url, init })
      if (url.endsWith("/media")) {
        return new Response(JSON.stringify({ id: "media-123" }), { status: 200 })
      }
      return new Response(JSON.stringify({ messages: [{ id: "wamid.test", message_status: "accepted" }] }), { status: 200 })
    })

    const result = await sendWhatsappDocumentTemplate({
      toPhone: "+506 8974-5836",
      message: "Boleta de prueba",
      document: new Blob(["%PDF-1.4 test"], { type: "application/pdf" }),
      filename: "boleta.pdf",
      actionTarget: { entityType: "supervision", entityId: "supervision-id" },
    })

    expect(result).toEqual({ ok: true, messageId: "wamid.test", messageStatus: "accepted" })
    expect(calls).toHaveLength(2)
    expect(calls[0].url).toBe("https://graph.facebook.com/v22.0/phone-id/media")
    expect(calls[0].init?.body).toBeInstanceOf(FormData)

    const messagePayload = JSON.parse(String(calls[1].init?.body))
    expect(messagePayload).toMatchObject({
      to: "50689745836",
      template: {
        name: "gestion_boleta_operativa",
        language: { code: "es_ES" },
        components: [
          { type: "header", parameters: [{ type: "document", document: { id: "media-123", filename: "boleta.pdf" } }] },
          { type: "body", parameters: [{ type: "text", parameter_name: "mensaje", text: "Boleta de prueba" }] },
          { type: "button", index: "0", parameters: [{ type: "payload", payload: "ack:supervision:supervision-id" }] },
          { type: "button", index: "1", parameters: [{ type: "payload", payload: "assume:supervision:supervision-id" }] },
        ],
      },
    })
  })

  it("does not upload a document when the approved template is not configured", async () => {
    delete process.env.WHATSAPP_CLOUD_API_DOCUMENT_TEMPLATE_NAME
    globalThis.fetch = vi.fn()

    const result = await sendWhatsappDocumentTemplate({
      toPhone: "+506 8974-5836",
      message: "Boleta de prueba",
      document: new Blob(["%PDF-1.4 test"], { type: "application/pdf" }),
      filename: "boleta.pdf",
      actionTarget: { entityType: "supervision", entityId: "supervision-id" },
    })

    expect(result).toEqual({ ok: false, error: "Plantilla documental de WhatsApp no configurada." })
    expect(globalThis.fetch).not.toHaveBeenCalled()
  })

  it("returns the wamid assigned by Meta", async () => {
    globalThis.fetch = vi.fn().mockResolvedValue(new Response(
      JSON.stringify({ messages: [{ id: "wamid.message-123" }] }),
      { status: 200, headers: { "Content-Type": "application/json" } }
    ))

    await expect(sendWhatsappTemplateAlert("+506 8000-0000", "Alerta operativa"))
      .resolves.toEqual({ ok: true, messageId: "wamid.message-123", messageStatus: null })
  })

  it("keeps an accepted send successful when Meta omits the id", async () => {
    globalThis.fetch = vi.fn().mockResolvedValue(new Response(
      JSON.stringify({ messages: [] }),
      { status: 200, headers: { "Content-Type": "application/json" } }
    ))

    await expect(sendWhatsappTemplateAlert("50680000000", "Alerta operativa"))
      .resolves.toEqual({ ok: true, messageId: null, messageStatus: null })
  })
})
