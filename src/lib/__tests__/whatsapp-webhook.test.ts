import { createHmac } from "node:crypto"
import { describe, expect, it } from "vitest"
import { extractWhatsappButtonActions, extractWhatsappDeliveryStatuses, getWhatsappActionContext, selectWhatsappActionUser, verifyWhatsappWebhookSignature } from "@/lib/whatsapp-webhook"

describe("WhatsApp webhook helpers", () => {
  it("extracts template quick replies and interactive button replies", () => {
    const actions = extractWhatsappButtonActions({
      entry: [{
        changes: [{
          value: {
            messages: [
              { id: "wamid-1", from: "+506 8974-5836", type: "button", button: { payload: "ack:43a54d7b-a331-4361-af92-f494dd49bcbc" } },
              { id: "wamid-2", from: "50689745836", type: "interactive", interactive: { button_reply: { id: "assume:incident:43a54d7b-a331-4361-af92-f494dd49bcbc" } } },
            ],
          },
        }],
      }],
    })

    expect(actions).toEqual([
      { messageId: "wamid-1", senderPhone: "50689745836", action: "ack", entityType: "internal_note", entityId: "43a54d7b-a331-4361-af92-f494dd49bcbc" },
      { messageId: "wamid-2", senderPhone: "50689745836", action: "assume", entityType: "incident", entityId: "43a54d7b-a331-4361-af92-f494dd49bcbc" },
    ])
  })

  it("verifies Meta SHA-256 signatures", () => {
    const body = JSON.stringify({ object: "whatsapp_business_account" })
    const signature = `sha256=${createHmac("sha256", "app-secret").update(body).digest("hex")}`

    expect(verifyWhatsappWebhookSignature(body, signature, "app-secret")).toBe(true)
    expect(verifyWhatsappWebhookSignature(body, signature, "wrong-secret")).toBe(false)
  })

  it("extracts delivery and failure status callbacks", () => {
    const statuses = extractWhatsappDeliveryStatuses({
      entry: [{
        changes: [{
          value: {
            statuses: [
              { id: "wamid-1", status: "delivered", timestamp: "1789772400" },
              {
                id: "wamid-2",
                status: "failed",
                timestamp: "1789772460",
                errors: [{ code: 131026, error_data: { details: "Message undeliverable" } }],
              },
              { id: "wamid-ignored", status: "deleted", timestamp: "1789772460" },
            ],
          },
        }],
      }],
    })

    expect(statuses).toEqual([
      { messageId: "wamid-1", status: "delivered", occurredAt: "2026-09-18T23:00:00.000Z", error: null },
      { messageId: "wamid-2", status: "failed", occurredAt: "2026-09-18T23:01:00.000Z", error: "Message undeliverable" },
    ])
  })

  it("maps each action entity to its outbound delivery context", () => {
    expect(getWhatsappActionContext({ entityType: "internal_note", entityId: "note-id" })).toBe("internal-note:new:note-id")
    expect(getWhatsappActionContext({ entityType: "incident", entityId: "incident-id" })).toBe("incident:new:incident-id")
    expect(getWhatsappActionContext({ entityType: "supervision", entityId: "supervision-id" })).toBe("supervision:new:supervision-id")
    expect(getWhatsappActionContext({ entityType: "supervision_finding", entityId: "finding-id" })).toBe("supervision-finding:finding-id")
  })

  it("resolves a shared phone when exactly one matching user received the alert", () => {
    const users = [{ id: "director" }, { id: "manager" }]

    expect(selectWhatsappActionUser(users, ["director"])).toEqual({ id: "director" })
    expect(selectWhatsappActionUser(users, ["director", "manager"])).toBeNull()
    expect(selectWhatsappActionUser(users, [])).toBeNull()
  })
})