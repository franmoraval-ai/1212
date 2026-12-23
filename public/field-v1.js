import { unlock, checkAccess } from "/field-key-v1.js"

const el = id => document.getElementById(id)
const say = text => { el("message").textContent = text }
const value = id => el(id).value.trim()
const standards = { uniform: "Uniforme", equipment: "Equipo", punctuality: "Puntualidad", service: "Actitud y servicio" }
let catalog, gps, timer
let pictures = []
let revision = 0

function lock() {
  revision++
  catalog = gps = null
  pictures = []
  clearTimeout(timer)
  el("review").reset()
  el("gate").reset()
  for (const id of ["post","officer","preview","checks"]) el(id).replaceChildren()
  el("gps").textContent = "Capturar GPS"
  el("review").hidden = true
  el("gate").hidden = false
  say("Acceso bloqueado.")
}
window.addEventListener("storage", event => {
  if (!event.key || ["ho_offline_owner_context_v1","ho_field_v1"].includes(event.key)) lock()
})
window.addEventListener("pagehide", lock)
document.addEventListener("visibilitychange", () => {
  if (!document.hidden && catalog) {
    try { checkAccess(catalog) } catch { lock() }
  }
})
el("lock").onclick = () => { if (confirm("Se perderán los cambios sin guardar. ¿Salir?")) lock() }
el("online").onclick = event => {
  if (catalog && !confirm("Guardá primero la revisión. ¿Salir de esta pantalla?")) event.preventDefault()
}

function fillOfficers() {
  const post = catalog.operationCatalog[value("post")]
  el("officer").replaceChildren(new Option("Seleccionar oficial", ""))
  catalog.officerDirectory.forEach((person, index) => {
    if (post && (person.source !== "PREREGISTRO" || person.operationCatalogIds?.includes(post.id))) {
      el("officer").add(new Option([person.name, person.personnelCode].filter(Boolean).join(" · "), String(index)))
    }
  })
}
el("post").onchange = fillOfficers
el("kind").onchange = () => {
  const property = value("kind") === "Propiedad"
  el("person").hidden = property
  el("property").hidden = !property
  for (const field of el("person").querySelectorAll("input, select")) field.disabled = property
}

function start() {
  revision++
  el("review").reset()
  pictures = []
  gps = null
  el("preview").replaceChildren()
  el("gps").textContent = "Capturar GPS"
  el("post").replaceChildren(new Option("Seleccionar puesto",""))
  catalog.operationCatalog.forEach((p,i) => {
    if (p.isActive !== false) el("post").add(new Option(p.operationName + " · " + p.clientName, String(i)))
  })
  el("checks").replaceChildren()
  for (const [id,title] of Object.entries(standards)) {
    const label = document.createElement("label")
    label.textContent = title
    const select = document.createElement("select")
    select.id = id
    select.add(new Option("Conforme","CONFORME"))
    select.add(new Option("No conforme","NO_CONFORME"))
    select.add(new Option("No aplica","NO_APLICA"))
    const reason = document.createElement("input")
    reason.placeholder = "Describí el hallazgo"
    reason.id = id + "-reason"
    reason.maxLength = 4000
    reason.hidden = true
    const severity = document.createElement("select")
    severity.id = id + "-severity"
    severity.hidden = true
    for (const level of ["MEDIA","BAJA","ALTA","CRITICA"]) severity.add(new Option("Severidad · " + level, level))
    const corrected = document.createElement("select")
    corrected.id = id + "-corrected"
    corrected.hidden = true
    corrected.add(new Option("Pendiente de corrección", "pending"))
    corrected.add(new Option("Corregido en sitio", "done"))
    select.onchange = () => {
      reason.hidden = select.value !== "NO_CONFORME"
      severity.hidden = corrected.hidden = reason.hidden
      reason.required = !reason.hidden
    }
    label.append(select,reason,severity,corrected)
    el("checks").append(label)
  }
  fillOfficers()
  el("kind").onchange()
  el("gate").hidden = true
  el("review").hidden = false
}
el("gate").onsubmit = async event => {
  event.preventDefault()
  const current = revision
  try {
    const result = await unlock(el("secret").value)
    if (current !== revision) return
    catalog = result
    timer = setTimeout(lock, result.expires - Date.now())
    start()
    say("Los cambios se conservan al pulsar Guardar. Volvé con internet para sincronizar.")
  } catch (error) {
    say(error.name === "OperationError" ? "Clave incorrecta o catálogo dañado." : error.message)
  } finally { el("secret").value = "" }
}
el("gps").onclick = () => {
  const current = revision
  say("Obteniendo ubicación…")
  gps = null
  navigator.geolocation.getCurrentPosition(position => {
    if (current !== revision) return
    const {latitude:lat,longitude:lng,accuracy} = position.coords
    gps = {lat,lng,accuracy,capturedAt:new Date(position.timestamp).toISOString()}
    el("gps").textContent = "Actualizar GPS · ±" + Math.round(accuracy) + " m"
    say("GPS registrado.")
  }, () => { if (current === revision) say("No se obtuvo ubicación. Revisá los permisos e intentá de nuevo.") },
  {enableHighAccuracy:true,timeout:25000,maximumAge:0})
}

function previews() {
  el("preview").replaceChildren()
  pictures.forEach((photo,i) => {
    const image = document.createElement("img")
    image.src = photo
    const remove = document.createElement("button")
    remove.type = "button"
    remove.textContent = "Quitar foto " + (i+1)
    remove.onclick = () => { pictures.splice(i,1); previews() }
    el("preview").append(image,remove)
  })
}
el("photos").onchange = async event => {
  const current = revision
  const files = Array.from(event.target.files)
  event.target.value = ""
  if (files.length + pictures.length > 8) return say("Máximo ocho fotos.")
  el("save").disabled = el("photos").disabled = true
  try {
    for (const file of files) {
      const image = await createImageBitmap(file)
      try {
        if (current !== revision) return
        const canvas = document.createElement("canvas")
        const scale = Math.min(1, 1400 / Math.max(image.width,image.height))
        canvas.width = Math.round(image.width * scale)
        canvas.height = Math.round(image.height * scale)
        const ctx = canvas.getContext("2d")
        ctx.drawImage(image,0,0,canvas.width,canvas.height)
        const size = Math.max(12, Math.round(canvas.width / 50))
        ctx.font = size + "px sans-serif"
        ctx.fillStyle = "rgba(0,0,0,.65)"
        ctx.fillRect(0,canvas.height - size * 3,canvas.width,size * 3)
        ctx.fillStyle = "white"
        ctx.fillText("HO Seguridad · " + new Date().toLocaleString(), 6, canvas.height - size * 1.8, canvas.width - 12)
        ctx.fillText(gps ? gps.lat.toFixed(6) + ", " + gps.lng.toFixed(6) : "Sin GPS al adjuntar", 6, canvas.height - size * .5, canvas.width - 12)
        pictures.push(canvas.toDataURL("image/jpeg",0.72))
        previews()
      } finally { image.close() }
    }
  } catch { say("Error al procesar la foto. Revisá las imágenes.") }
  finally { el("save").disabled = el("photos").disabled = false }
}

async function enqueue(owner, data) {
  const db = await new Promise((resolve,reject) => {
    const req = indexedDB.open("ho-supervision-v1",1)
    req.onupgradeneeded = () => req.result.createObjectStore("entries",{keyPath:["owner","id"]}).createIndex("owner","owner")
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
  try {
    checkAccess(owner)
    if (catalog !== owner) throw Error("Sesión modificada")
    await new Promise((resolve,reject) => {
      const tx = db.transaction("entries","readwrite")
      tx.oncomplete = () => resolve()
      tx.onabort = () => reject(tx.error)
      tx.objectStore("entries").add({owner:owner.userId,id:data.id,saved:Date.now(),data})
    })
  } finally { db.close() }
}

el("review").onsubmit = async event => {
  event.preventDefault()
  if (!catalog || el("save").disabled) return
  if (!gps) return say("Capturá el GPS antes de guardar.")
  const post = catalog.operationCatalog[value("post")]
  const property = value("kind") === "Propiedad"
  const officer = property ? null : catalog.officerDirectory[value("officer")]
  if (!property && (!officer?.id || !officer.idNumber)) return say("Seleccioná un oficial con cédula registrada.")
  const checklist = {}, reasons = {}, findings = []
  if (!property) for (const [id,title] of Object.entries(standards)) {
    checklist[id] = value(id)
    if (value(id) === "NO_CONFORME") {
      const description = value(id + "-reason")
      if (!description || !pictures.length) return say("Cada hallazgo requiere descripción y debés adjuntar una foto.")
      reasons[id] = description
      findings.push({checklist_key:id,category:title,description,severity:value(id+"-severity"),corrected_onsite:value(id+"-corrected")==="done",follow_up_required:value(id+"-corrected")!=="done"})
    }
  }
  const created_at = new Date().toISOString()
  const data = {
    id:crypto.randomUUID(), created_at, operation_name:post.operationName, review_post:post.clientName,
    type:value("kind"), officer_registry_id:officer?.id, officer_name:officer?.name, id_number:officer?.idNumber,
    lugar:value("place"), gps, photos:pictures, observations:value("notes") || Object.values(reasons).join(" | "),
    status:property ? "REVISIÓN PROPIEDAD" : findings.length ? "CON NOVEDAD" : "CUMPLIM",
    evidence_bundle:{gps,capturedAt:created_at,checkpointId:post.clientName,photos:pictures.map((_,index)=>({index}))},
    ...property ? {property_details:{luz:value("luz"),perimetro:value("perimetro"),sacate:value("sacate"),danosPropiedad:value("damage")}} : {weapon_model:value("model"),weapon_serial:value("serial"),checklist,checklist_reasons:reasons,checklist_version:2,findings}
  }
  if (new Blob([JSON.stringify(data)]).size > 4000000) return say("Supera 4 MB. Reducí las fotos antes de guardar.")
  el("save").disabled = true
  const current = revision
  try {
    await enqueue(catalog,data)
    if (current !== revision) return
    start()
    say("Guardada en el teléfono · " + data.id.slice(0,8) + ". Volvé con internet y tu misma cuenta para sincronizar.")
  } catch { say("No se guardó. Revisá el espacio, la sesión y la vigencia del acceso.") }
  finally { el("save").disabled = false }
}
