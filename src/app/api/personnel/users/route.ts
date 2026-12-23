import { NextResponse } from "next/server"
import { writeAuditEvent } from "@/lib/audit-log"
import { isManagerHierarchySchemaMissing } from "@/lib/manager-hierarchy"
import { getAuthenticatedActor, isDirector } from "@/lib/server-auth"
import { selectUserByNormalizedEmail } from "@/lib/users-email"

const ALLOWED_EMAIL_DOMAINS = ["gmail.com", "hoseguridacr.com", "hoseguridad.com"]

type PersonnelUserMutationBody = {
  id?: unknown
  roleLevel?: unknown
  status?: unknown
  managerUserId?: unknown
  whatsappPhone?: unknown
  email?: unknown
}

type PersonnelUserRow = {
  id?: string | null
  role_level?: number | null
  status?: string | null
  manager_user_id?: string | null
  email?: string | null
}

function normalizeText(value: unknown) {
  return String(value ?? "").trim()
}

function normalizeRoleLevel(value: unknown) {
  const numeric = Number(value)
  if (!Number.isInteger(numeric) || numeric < 1 || numeric > 4) return null
  return numeric
}

function normalizeStatus(value: unknown) {
  const normalized = normalizeText(value).toLowerCase()
  if (["activo", "active"].includes(normalized)) return "Activo"
  if (["inactivo", "inactive"].includes(normalized)) return "Inactivo"
  return null
}

function normalizeEmail(value: unknown) {
  return normalizeText(value).toLowerCase()
}

function getEmailDomain(email: string) {
  return email.split("@")[1] ?? ""
}

function isActiveStatus(value: unknown) {
  const normalized = normalizeText(value).toLowerCase()
  return normalized === "activo" || normalized === "active"
}

async function readUserById(admin: { from: (table: string) => any }, id: string) {
  let { data, error } = await admin
    .from("users")
    .select("id,role_level,status,manager_user_id,email")
    .eq("id", id)
    .maybeSingle()

  if (error && isManagerHierarchySchemaMissing(String(error.message ?? ""))) {
    const fallback = await admin
      .from("users")
      .select("id,role_level,status,email")
      .eq("id", id)
      .maybeSingle()
    data = fallback.data
    error = fallback.error
  }

  return {
    row: (data as PersonnelUserRow | null) ?? null,
    error: error ? String(error.message ?? "No se pudo validar el usuario.") : null,
  }
}

async function resolveAuthUserId(
  admin: { auth: { admin: { getUserById: (id: string) => Promise<any>; listUsers: (params: { page: number; perPage: number }) => Promise<any> } } },
  profileId: string,
  currentEmail: string
) {
  const direct = await admin.auth.admin.getUserById(profileId)
  if (!direct.error && direct.data?.user?.id) return { id: String(direct.data.user.id), error: null }

  const normalizedEmail = normalizeEmail(currentEmail)
  if (!normalizedEmail) return { id: null, error: "La cuenta de acceso no tiene un correo asociado." }

  for (let page = 1; page <= 100; page += 1) {
    const result = await admin.auth.admin.listUsers({ page, perPage: 1000 })
    if (result.error) return { id: null, error: "No se pudo localizar la cuenta de acceso." }

    const users = Array.isArray(result.data?.users) ? result.data.users : []
    const match = users.find((user: { email?: string | null }) => normalizeEmail(user.email) === normalizedEmail)
    if (match?.id) return { id: String(match.id), error: null }
    if (users.length < 1000) break
  }

  return { id: null, error: "No existe una cuenta de acceso asociada al correo actual." }
}

export async function PATCH(request: Request) {
  const { admin, actor, error, status } = await getAuthenticatedActor(request)
  if (!admin || !actor) {
    return NextResponse.json({ error: error ?? "No autenticado." }, { status })
  }

  if (!isDirector(actor)) {
    return NextResponse.json({ error: "Solo nivel 4 puede administrar usuarios." }, { status: 403 })
  }

  try {
    const body = (await request.json()) as PersonnelUserMutationBody
    const id = normalizeText(body.id)
    if (!id) {
      return NextResponse.json({ error: "Falta id." }, { status: 400 })
    }

    const current = await readUserById(admin, id)
    if (current.error) {
      return NextResponse.json({ error: current.error }, { status: 500 })
    }

    if (!current.row?.id) {
      return NextResponse.json({ error: "Usuario no encontrado." }, { status: 404 })
    }

    const updates: Record<string, unknown> = {}
    let nextRoleLevel = Number(current.row.role_level ?? 1)
    let updatedAuthUserId: string | null = null

    if (body.roleLevel !== undefined) {
      const roleLevel = normalizeRoleLevel(body.roleLevel)
      if (roleLevel == null) {
        return NextResponse.json({ error: "roleLevel debe estar entre 1 y 4." }, { status: 400 })
      }
      updates.role_level = roleLevel
      nextRoleLevel = roleLevel
    }

    if (body.status !== undefined) {
      const normalizedStatus = normalizeStatus(body.status)
      if (!normalizedStatus) {
        return NextResponse.json({ error: "status debe ser Activo o Inactivo." }, { status: 400 })
      }
      updates.status = normalizedStatus
    }

    if (body.whatsappPhone !== undefined) {
      const digitsOnly = normalizeText(body.whatsappPhone).replace(/[^0-9]/g, "")
      updates.whatsapp_phone = digitsOnly || null
    }

    if (body.managerUserId !== undefined) {
      const managerUserId = normalizeText(body.managerUserId)

      if (!managerUserId) {
        updates.manager_user_id = null
      } else {
        if (![1, 3].includes(nextRoleLevel)) {
          return NextResponse.json({ error: nextRoleLevel === 2 ? "Los L2 deben configurar su L3 por cuenta." : "Solo usuarios L1 o L3 pueden quedar bajo cargo global de un L3." }, { status: 400 })
        }

        if (managerUserId === id) {
          return NextResponse.json({ error: "Un usuario no puede quedar a cargo de sí mismo." }, { status: 400 })
        }

        const manager = await readUserById(admin, managerUserId)
        if (manager.error) {
          return NextResponse.json({ error: manager.error }, { status: 500 })
        }

        if (!manager.row?.id) {
          return NextResponse.json({ error: "El L3 responsable no fue encontrado." }, { status: 404 })
        }

        if (Number(manager.row.role_level ?? 0) !== 3) {
          return NextResponse.json({ error: "El responsable asignado debe ser un usuario L3." }, { status: 400 })
        }

        if (!isActiveStatus(manager.row.status)) {
          return NextResponse.json({ error: "El responsable L3 debe estar activo." }, { status: 400 })
        }

        updates.manager_user_id = managerUserId
      }
    } else if (String(current.row.manager_user_id ?? "").trim() && ![1, 3].includes(nextRoleLevel)) {
      updates.manager_user_id = null
    }

    if (body.email !== undefined) {
      const nextEmail = normalizeEmail(body.email)
      if (!nextEmail || !nextEmail.includes("@")) {
        return NextResponse.json({ error: "Correo inválido." }, { status: 400 })
      }
      if (!ALLOWED_EMAIL_DOMAINS.includes(getEmailDomain(nextEmail))) {
        return NextResponse.json({ error: "Dominio de correo no permitido." }, { status: 400 })
      }

      const { data: existingProfile } = await selectUserByNormalizedEmail<{ id?: string }>(admin, "id", nextEmail)
      if (existingProfile?.id && String(existingProfile.id) !== id) {
        return NextResponse.json({ error: "Ese correo ya está en uso por otro usuario." }, { status: 409 })
      }

      const authUser = await resolveAuthUserId(admin, id, normalizeEmail(current.row.email))
      if (!authUser.id) {
        return NextResponse.json({ error: authUser.error }, { status: 404 })
      }

      const { error: authUpdateError } = await admin.auth.admin.updateUserById(authUser.id, {
        email: nextEmail,
        email_confirm: true,
      })
      if (authUpdateError) {
        const message = String(authUpdateError.message ?? "")
        return NextResponse.json(
          { error: message.toLowerCase().includes("already") ? "Ese correo ya existe en autenticación." : "No se pudo actualizar el correo de acceso." },
          { status: message.toLowerCase().includes("already") ? 409 : 500 }
        )
      }

      updatedAuthUserId = authUser.id
      updates.email = nextEmail
    }

    if (Object.keys(updates).length === 0) {
      return NextResponse.json({ error: "No hay cambios para aplicar." }, { status: 400 })
    }

    const { error: updateError } = await admin
      .from("users")
      .update(updates)
      .eq("id", id)

    if (updateError) {
      if (updates.email && current.row.email && updatedAuthUserId) {
        // Keep auth + profile email in sync: revert the auth email change since the profile write failed.
        await admin.auth.admin.updateUserById(updatedAuthUserId, { email: current.row.email }).catch(() => undefined)
      }
      if (isManagerHierarchySchemaMissing(String(updateError.message ?? ""))) {
        return NextResponse.json({ error: "Aplique la migración supabase/add_user_manager_hierarchy.sql antes de usar jerarquía L3." }, { status: 503 })
      }
      return NextResponse.json({ error: String(updateError.message ?? "No se pudo actualizar el usuario.") }, { status: 500 })
    }

    if (body.roleLevel !== undefined && Number(current.row.role_level ?? 0) === 3 && nextRoleLevel !== 3) {
      const { error: clearDependantsError } = await admin
        .from("users")
        .update({ manager_user_id: null })
        .eq("manager_user_id", id)

      if (clearDependantsError) {
        if (isManagerHierarchySchemaMissing(String(clearDependantsError.message ?? ""))) {
          return NextResponse.json({ error: "Aplique la migración supabase/add_user_manager_hierarchy.sql antes de usar jerarquía L3." }, { status: 503 })
        }
        return NextResponse.json({ error: String(clearDependantsError.message ?? "No se pudo limpiar la jerarquía del usuario.") }, { status: 500 })
      }
    }

    await writeAuditEvent(admin, actor, {
      action: "personnel.user.updated",
      resourceType: "user",
      resourceId: id,
      metadata: {
        previous: {
          roleLevel: Number(current.row.role_level ?? 1),
          status: current.row.status ?? null,
          managerUserId: current.row.manager_user_id ?? null,
        },
        changes: updates,
      },
    }, request)

    return NextResponse.json({ ok: true })
  } catch {
    return NextResponse.json({ error: "Error inesperado actualizando usuario." }, { status: 500 })
  }
}

export async function DELETE(request: Request) {
  const { admin, actor, error, status } = await getAuthenticatedActor(request)
  if (!admin || !actor) {
    return NextResponse.json({ error: error ?? "No autenticado." }, { status })
  }

  if (!isDirector(actor)) {
    return NextResponse.json({ error: "Solo nivel 4 puede administrar usuarios." }, { status: 403 })
  }

  try {
    const body = (await request.json()) as PersonnelUserMutationBody
    const id = normalizeText(body.id)
    if (!id) {
      return NextResponse.json({ error: "Falta id." }, { status: 400 })
    }

    const current = await readUserById(admin, id)
    if (current.error) {
      return NextResponse.json({ error: current.error }, { status: 500 })
    }

    if (!current.row?.id) {
      return NextResponse.json({ error: "Usuario no encontrado." }, { status: 404 })
    }

    const authUser = await resolveAuthUserId(admin, id, normalizeEmail(current.row.email))
    if (!authUser.id) {
      return NextResponse.json({ error: authUser.error }, { status: 409 })
    }

    const { error: disableError } = await admin
      .from("users")
      .update({ status: "Inactivo" })
      .eq("id", id)
    if (disableError) {
      return NextResponse.json({ error: "No se pudo desactivar el perfil antes de eliminar la cuenta." }, { status: 500 })
    }

    const { error: authDeleteError } = await admin.auth.admin.deleteUser(authUser.id)
    if (authDeleteError) {
      await admin.from("users").update({ status: current.row.status ?? "Activo" }).eq("id", id)
      return NextResponse.json({ error: "No se pudo eliminar la cuenta de acceso. El perfil fue restaurado." }, { status: 500 })
    }

    const { error: deleteError } = await admin
      .from("users")
      .delete()
      .eq("id", id)

    if (deleteError) {
      return NextResponse.json({ error: "La cuenta de acceso fue eliminada, pero el perfil local quedó inactivo y requiere conciliación." }, { status: 503 })
    }

    await writeAuditEvent(admin, actor, {
      action: "personnel.user.deleted",
      resourceType: "user",
      resourceId: id,
      metadata: {
        previous: {
          roleLevel: Number(current.row.role_level ?? 1),
          status: current.row.status ?? null,
          managerUserId: current.row.manager_user_id ?? null,
        },
      },
    }, request)

    return NextResponse.json({ ok: true })
  } catch {
    return NextResponse.json({ error: "Error inesperado eliminando usuario." }, { status: 500 })
  }
}