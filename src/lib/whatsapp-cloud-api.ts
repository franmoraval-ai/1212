const GRAPH_API_VERSION = "v22.0"

function getConfig() {
  const token = String(process.env.WHATSAPP_CLOUD_API_TOKEN ?? "").trim()
  const phoneNumberId = String(process.env.WHATSAPP_CLOUD_API_PHONE_NUMBER_ID ?? "").trim()
  const templateName = String(process.env.WHATSAPP_CLOUD_API_TEMPLATE_NAME ?? "alerta_operativa").trim()
  const actionTemplateName = String(process.env.WHATSAPP_CLOUD_API_ACTION_TEMPLATE_NAME ?? "").trim()
  const documentTemplateName = String(process.env.WHATSAPP_CLOUD_API_DOCUMENT_TEMPLATE_NAME ?? "").trim()
  const templateLang = String(process.env.WHATSAPP_CLOUD_API_TEMPLATE_LANG ?? "es_ES").trim()
  return { token, phoneNumberId, templateName, actionTemplateName, documentTemplateName, templateLang }
}

export function isWhatsappCloudApiConfigured() {
  const { token, phoneNumberId } = getConfig()
  return Boolean(token && phoneNumberId)
}

type SendResult = { ok: true; messageId: string | null; messageStatus: string | null } | { ok: false; error: string }

export type WhatsappActionTarget = {
  entityType: "internal_note" | "incident" | "supervision" | "supervision_finding"
  entityId: string
}

// Sends a proactive alert via the official WhatsApp Business Cloud API using the approved
// "alerta_operativa" template (required outside the 24h customer-service window: free text is not allowed).
export async function sendWhatsappTemplateAlert(
  toPhone: string,
  message: string,
  actionTarget?: WhatsappActionTarget
): Promise<SendResult> {
  const { token, phoneNumberId, templateName, actionTemplateName, templateLang } = getConfig()
  if (!token || !phoneNumberId) {
    return { ok: false, error: "WhatsApp Cloud API no está configurado (falta token o phone number id)." }
  }

  const digitsOnly = String(toPhone ?? "").replace(/[^0-9]/g, "")
  if (!digitsOnly) {
    return { ok: false, error: "Número de destino inválido." }
  }

  try {
    const useActionTemplate = Boolean(actionTarget?.entityId && actionTemplateName)
    const actionPayloadSuffix = actionTarget
      ? `${actionTarget.entityType}:${actionTarget.entityId}`
      : ""
    const response = await fetch(`https://graph.facebook.com/${GRAPH_API_VERSION}/${phoneNumberId}/messages`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        messaging_product: "whatsapp",
        to: digitsOnly,
        type: "template",
        template: {
          name: useActionTemplate ? actionTemplateName : templateName,
          language: { code: templateLang },
          components: [
            {
              type: "body",
              parameters: [{ type: "text", parameter_name: "mensaje", text: message.slice(0, 1000) }],
            },
            ...(useActionTemplate ? [
              {
                type: "button",
                sub_type: "quick_reply",
                index: "0",
                parameters: [{ type: "payload", payload: `ack:${actionPayloadSuffix}` }],
              },
              {
                type: "button",
                sub_type: "quick_reply",
                index: "1",
                parameters: [{ type: "payload", payload: `assume:${actionPayloadSuffix}` }],
              },
            ] : []),
          ],
        },
      }),
    })

    if (!response.ok) {
      const errorBody = await response.json().catch(() => ({}))
      const errorMessage = String(errorBody?.error?.message ?? `HTTP ${response.status}`)
      return { ok: false, error: errorMessage }
    }

    const responseBody = await response.json().catch(() => ({})) as {
      messages?: Array<{ id?: unknown; message_status?: unknown }>
    }
    const responseMessage = responseBody.messages?.[0]
    return {
      ok: true,
      messageId: responseMessage?.id ? String(responseMessage.id) : null,
      messageStatus: responseMessage?.message_status ? String(responseMessage.message_status) : null,
    }
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : "Error desconocido enviando WhatsApp." }
  }
}

export async function sendWhatsappDocumentTemplate(input: {
  toPhone: string
  message: string
  document: Blob
  filename: string
  actionTarget: WhatsappActionTarget
}): Promise<SendResult> {
  const { token, phoneNumberId, documentTemplateName, templateLang } = getConfig()
  if (!token || !phoneNumberId || !documentTemplateName) {
    return { ok: false, error: "Plantilla documental de WhatsApp no configurada." }
  }

  const digitsOnly = String(input.toPhone ?? "").replace(/[^0-9]/g, "")
  if (!digitsOnly) {
    return { ok: false, error: "Número de destino inválido." }
  }

  try {
    const mediaForm = new FormData()
    mediaForm.set("messaging_product", "whatsapp")
    mediaForm.set("type", "application/pdf")
    mediaForm.set("file", input.document, input.filename)

    const mediaResponse = await fetch(`https://graph.facebook.com/${GRAPH_API_VERSION}/${phoneNumberId}/media`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
      body: mediaForm,
    })
    const mediaBody = await mediaResponse.json().catch(() => ({}))
    const mediaId = String(mediaBody?.id ?? "").trim()
    if (!mediaResponse.ok || !mediaId) {
      return { ok: false, error: String(mediaBody?.error?.message ?? `HTTP ${mediaResponse.status} subiendo PDF`) }
    }

    const actionPayloadSuffix = `${input.actionTarget.entityType}:${input.actionTarget.entityId}`
    const response = await fetch(`https://graph.facebook.com/${GRAPH_API_VERSION}/${phoneNumberId}/messages`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        messaging_product: "whatsapp",
        to: digitsOnly,
        type: "template",
        template: {
          name: documentTemplateName,
          language: { code: templateLang },
          components: [
            {
              type: "header",
              parameters: [{ type: "document", document: { id: mediaId, filename: input.filename } }],
            },
            {
              type: "body",
              parameters: [{ type: "text", parameter_name: "mensaje", text: input.message.slice(0, 1000) }],
            },
            {
              type: "button",
              sub_type: "quick_reply",
              index: "0",
              parameters: [{ type: "payload", payload: `ack:${actionPayloadSuffix}` }],
            },
            {
              type: "button",
              sub_type: "quick_reply",
              index: "1",
              parameters: [{ type: "payload", payload: `assume:${actionPayloadSuffix}` }],
            },
          ],
        },
      }),
    })

    if (!response.ok) {
      const errorBody = await response.json().catch(() => ({}))
      return { ok: false, error: String(errorBody?.error?.message ?? `HTTP ${response.status}`) }
    }

    const responseBody = await response.json().catch(() => ({})) as {
      messages?: Array<{ id?: unknown; message_status?: unknown }>
    }
    const responseMessage = responseBody.messages?.[0]
    return {
      ok: true,
      messageId: responseMessage?.id ? String(responseMessage.id) : null,
      messageStatus: responseMessage?.message_status ? String(responseMessage.message_status) : null,
    }
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : "Error desconocido enviando PDF por WhatsApp." }
  }
}
