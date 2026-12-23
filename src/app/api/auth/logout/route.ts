import { NextResponse } from "next/server"
import { cookies } from "next/headers"

function isAuthCookie(name: string) {
  return name.startsWith("sb-") || name.includes("supabase") || name.includes("auth-token")
}

export async function POST(request: Request) {
  const authorization = String(request.headers.get("authorization") ?? "").trim()
  const token = authorization.toLowerCase().startsWith("bearer ")
    ? authorization.slice(7).trim()
    : ""
  const supabaseUrl = String(process.env.NEXT_PUBLIC_SUPABASE_URL ?? "").trim()
  const anonKey = String(process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? "").trim()

  let revoked = false
  if (token && supabaseUrl && anonKey) {
    try {
      const response = await fetch(`${supabaseUrl.replace(/\/$/, "")}/auth/v1/logout?scope=global`, {
        method: "POST",
        headers: {
          apikey: anonKey,
          Authorization: `Bearer ${token}`,
        },
        cache: "no-store",
      })
      revoked = response.ok || response.status === 401
      if (!revoked) {
        return NextResponse.json(
          { error: "No se pudo revocar la sesión remota." },
          { status: 502, headers: { "Cache-Control": "no-store" } }
        )
      }
    } catch {
      return NextResponse.json(
        { error: "No se pudo revocar la sesión remota." },
        { status: 503, headers: { "Cache-Control": "no-store" } }
      )
    }
  }

  const cookieStore = await cookies()
  const response = NextResponse.json(
    { ok: true, revoked },
    {
      headers: {
        "Cache-Control": "no-store",
      },
    }
  )

  cookieStore.getAll().forEach(({ name }) => {
    if (!isAuthCookie(name)) return
    response.cookies.set(name, "", { maxAge: 0, path: "/" })
  })

  return response
}