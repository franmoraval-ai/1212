# HO SEGURIDAD - Mando y Control Web

Sistema de Gestión de Seguridad Táctica de Nivel 4 desarrollado para **HO SEGURIDAD COSTA RICA**.

## Características Principales
- **Dashboard Global**: Monitoreo de rondas, incidentes y auditorías con mapas tácticos de Mapbox.
- **Control de Armamento**: Rastreo geoespacial de inventario y asignación de armas.
- **Supervisión de Campo**: Boletas de fiscalización técnica con evidencia fotográfica múltiple.
- **Auditoría Gerencial**: Módulo estratégico para Gerentes de Cuenta con KPIs de satisfacción.
- **Arquitectura de Seguridad**: Protección de rutas basada en niveles de responsabilidad táctica (1-4).
- **Resumen IA de Boletas**: Generación de resumen operativo y acciones sugeridas desde historial de rondas.

## Variables de entorno (IA)
- `OPENAI_API_KEY`: API key del proveedor IA (requerido para `/api/ai/round-summary`).
- `OPENAI_MODEL`: modelo a usar (opcional, default `gpt-4o-mini`).

## Configuración de Colores
- **Dorado Táctico**: `#C5A059`
- **Azul Táctico**: `#1E3A8A`
- **Fondo Corporativo**: `#0A0A0A`

## Dominio Institucional
`hoseguridacr.com`

## URL de producción
- Dominio principal: https://hoseguridad.com
- Plataforma de despliegue: Vercel

## Despliegue en Vercel

### Opción 1: despliegue desde CLI

1. Instala Vercel CLI:

```bash
npm install -g vercel
```

2. Inicia sesión:

```bash
vercel login
```

3. Vincula el proyecto (solo la primera vez):

```bash
vercel link
```

4. Despliega a producción:

```bash
vercel --prod --yes
```

### Opción 2: despliegue automático por Git

1. Conecta el repositorio en Vercel.
2. Define la rama de producción (normalmente `main`).
3. Cada push a esa rama generará un despliegue automático.

### Variables de entorno (Vercel)

Configúralas en Vercel Project Settings > Environment Variables.

Variables mínimas típicas:
- `NEXT_PUBLIC_SUPABASE_URL`
- `NEXT_PUBLIC_SUPABASE_ANON_KEY`
- `SUPABASE_SERVICE_ROLE_KEY`
- `OPENAI_API_KEY`
- `OPENAI_MODEL` (opcional)
- `NEXT_PUBLIC_MAPBOX_TOKEN` (si usas mapas)

Registro de usuarios:
- El registro público está deshabilitado por defecto. Las cuentas operativas se crean desde `Personal` por un usuario L4 o con el permiso `personnel_create`.
- `PUBLIC_SIGNUP_ENABLED=true` solo habilita el endpoint público de alta para una instancia controlada; no se recomienda en producción comercial.

Monitoreo de errores (Sentry, opcional — inerte si se omite):
- `NEXT_PUBLIC_SENTRY_DSN` (activa la captura de errores cliente/servidor)
- `SENTRY_ORG`, `SENTRY_PROJECT`, `SENTRY_AUTH_TOKEN` (solo build: subir source maps)

Notificaciones push (Web Push, opcional — inerte si se omite):
- `NEXT_PUBLIC_VAPID_PUBLIC_KEY` (llave pública VAPID; sin ella la UI de push no aparece)
- `VAPID_PRIVATE_KEY` (llave privada VAPID; solo servidor, nunca exponer)
- `VAPID_SUBJECT` (opcional, `mailto:` de contacto; por defecto `mailto:soporte@hoseguridad.com`)
- Generar el par con: `npx web-push generate-vapid-keys`

Monitoreo de entregas en HO Data:
- `HO_DATA_API_URL` (produccion: `https://ho-data-api.vercel.app`).
- `HO_DATA_API_KEY` (secreto compartido; solo servidor, nunca exponer).
- Los envios aceptados por Meta registran automaticamente su `wamid`, contenido y contexto operativo en HO Data.

Nota:
- Este proyecto ya no usa Firebase/App Hosting como flujo de despliegue.

## Validación local y de producción

- Suite estándar: `npm run lint`, `npm run test` y `npm run build`.
- Integraciones locales con PostgreSQL/Docker: `npm run test:integration:local`.
  - Requiere Docker Desktop y el contenedor local `1212-idempotency-pg` en `127.0.0.1:55432`.
  - La suite estándar conserva estas pruebas deshabilitadas para no depender de Docker.
- Smoke productivo: `npm run smoke:auth`, `npm run smoke:l1-l4` y `npm run smoke:l2-l3`.
  - Los comandos consumen `.env.local` y crean datos temporales que cada script limpia al finalizar.
- Después de desplegar, use [PRODUCTION_SMOKE_CHECKLIST_L1_L4.md](docs/PRODUCTION_SMOKE_CHECKLIST_L1_L4.md).
- Para incidentes de autenticación, RLS o esquema, use [SUPABASE_INCIDENT_RUNBOOK.md](docs/SUPABASE_INCIDENT_RUNBOOK.md).