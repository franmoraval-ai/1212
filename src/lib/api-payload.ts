export function validateAllowedPayloadFields(
  body: Record<string, unknown>,
  allowedFields: ReadonlySet<string>
) {
  const unknownField = Object.keys(body).find((field) => !allowedFields.has(field))
  return unknownField ? `Campo no permitido: ${unknownField}.` : null
}

