// Thin zero-dependency browser I/O shim for BloodChef Web (`surface.wasm`).
// Imports named helpers from verbatim `js/host.js` before `#surface` exists so auto-start stays idle.
import { ensureHostStyle, ensureOverlayCanvases, ensureLiveRegions, createAnnouncer, semantics, clampTimeoutMs } from './js/host.js'
import { openWindow } from './js/window.js'
import { load, renderer } from './js/render.js'
import { EV } from './js/abi.js'

const MAX_I32 = 0x7fffffff, TEXT_FIELD_ROLE = 8
const encoder = new TextEncoder()
const utf8Lossy = new TextDecoder('utf-8', { ignoreBOM: true })
const utf8Strict = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })
const posFinite = v => Number.isFinite(v) && v > 0 ? v : 0
const clampI32 = v => v > 0x7fffffff ? 0x7fffffff : v < -0x80000000 ? -0x80000000 : (Math.round(v) || 0)
const isTextarea = n => !!n?.classList?.contains('chef-textarea')
const isTextTarget = n => !!n && (n.tagName === 'INPUT' || n.tagName === 'TEXTAREA' || n.tagName === 'SELECT' || !!n.isContentEditable)
const isValidUtf8 = b => { try { utf8Strict.decode(b); return true } catch { return false } }
const el = (tag, props = {}, parent = null) => {
  const n = document.createElement(tag)
  for (const [k, v] of Object.entries(props)) (k === 'className' || k === 'textContent') ? n[k] = v : n.setAttribute(k, v)
  return parent?.appendChild(n), n
}
function findBoxControl(controls, label) {
  let best = null
  for (const c of controls) {
    if ((c.name !== label && !c.name.startsWith(label)) || !(c.rect[2] > 0 && c.rect[3] > 0)) continue
    if (!best) { best = c; continue }
    const ce = c.name === label, be = best.name === label
    if (ce !== be ? ce : (c.role === TEXT_FIELD_ROLE) !== (best.role === TEXT_FIELD_ROLE) ? c.role === TEXT_FIELD_ROLE : c.rect[3] > best.rect[3]) best = c
  }
  return best
}
function createWasmIo(ui) {
  const e = ui.rawExports || {}, h = ui.handle
  const canMem = typeof e.blood_alloc === 'function' && typeof e.blood_free === 'function'
  const withAlloc = (len, fn) => {
    if (!canMem) return null
    if (len > MAX_I32) throw RangeError(`Buffer exceeds 32-bit limit (${len} bytes)`)
    const n = len || 1, ptr = e.blood_alloc(n, 16) >>> 0
    if (!ptr || ptr + n > e.memory.buffer.byteLength) throw Error(`Wasm allocation failed (${n} bytes)`)
    try { return fn(ptr) } finally { e.blood_free(ptr, n) }
  }
  const readBytes = fn => {
    if (!canMem || typeof fn !== 'function') return null
    const need = fn(h, 0, 0) >>> 0
    if (!need) return new Uint8Array(0)
    return withAlloc(need, ptr => {
      const got = fn(h, ptr, need) >>> 0
      return got > 0 && got <= need ? new Uint8Array(e.memory.buffer, ptr, got).slice() : new Uint8Array(0)
    })
  }
  const setInput = bytes => typeof e.chef_set_input === 'function' && !!withAlloc(bytes.length, ptr => {
    if (bytes.length) new Uint8Array(e.memory.buffer, ptr, bytes.length).set(bytes)
    return (e.chef_set_input(h, ptr, bytes.length) >>> 0) !== 0
  })
  return {
    setInput,
    getInput: () => readBytes(e.chef_get_input),
    getOutput: () => readBytes(e.chef_get_output),
    inputRev: () => typeof e.chef_input_rev === 'function' ? e.chef_input_rev(h) : null,
    outputRev: () => typeof e.chef_output_rev === 'function' ? e.chef_output_rev(h) : null,
    isDark: () => typeof e.chef_is_dark === 'function' ? (e.chef_is_dark(h) >>> 0) !== 0 : true,
    takeAction: () => typeof e.chef_take_io_action === 'function' ? (e.chef_take_io_action(h) >>> 0) : 0,
  }
}
function showError(err) {
  const root = document.getElementById('chef-root') || document.body
  const box = document.getElementById('chef-error') || el('div', { id: 'chef-error', className: 'chef-error', role: 'alert' }, root)
  box.textContent = `BloodChef Web unavailable: ${err?.message ?? String(err)}`
}
function placeTextarea(ta, ctrl, modal, dark) {
  if (!ctrl) { ta.hidden = true; return }
  const [x, y, w, h] = ctrl.rect
  if (modal && document.activeElement === ta) ta.blur()
  ta.hidden = false
  Object.assign(ta.style, { transform: `translate3d(${x}px,${y}px,0)`, width: `${w}px`, height: `${h}px`, pointerEvents: modal ? 'none' : 'auto' })
  ta.tabIndex = modal ? -1 : 0
  ta.classList.toggle('chef-light', !dark)
}
async function start() {
  const root = document.getElementById('chef-root')
  if (!root) throw Error('Missing #chef-root mount element')
  const surface = el('div', { id: 'surface', tabindex: '-1' }, root)
  const back = el('canvas', { id: 'back', 'aria-hidden': 'true' }, surface)
  const labelsEl = el('canvas', { id: 'labels', 'aria-hidden': 'true' }, surface)
  const access = el('div', { id: 'access', className: 'notranslate', translate: 'no' }, surface)
  const taBase = { className: 'chef-textarea', spellcheck: 'false', autocomplete: 'off', autocapitalize: 'off', hidden: '' }
  const editors = el('div', { id: 'chef-editors' })
  const inputTa = el('textarea', { ...taBase, 'aria-label': 'Input data' }, editors)
  const outputTa = el('textarea', { ...taBase, 'aria-label': 'Output data', readonly: '' }, editors)
  const fileInput = el('input', { type: 'file', hidden: '', 'aria-hidden': 'true' }, root)
  const toastEl = el('div', { className: 'chef-toast', role: 'status', 'aria-live': 'polite' }, root)

  const ink = labelsEl.getContext('2d')
  const { overlayBack, overlayLabels, accessOverlay, createdIds: overlayIds } = ensureOverlayCanvases(surface, access)
  surface.insertBefore(editors, overlayBack) // keep base textareas above #access but beneath #overlay modals/popovers
  accessOverlay.setAttribute('translate', 'no'); accessOverlay.classList.add('notranslate')
  const overlayInk = overlayLabels.getContext('2d')
  let releaseHostStyle = () => {}, liveIds = [], announcer = createAnnouncer(null, null)
  const cleanupOverlays = () => {
    announcer.destroy()
    for (const id of [...overlayIds, ...liveIds]) document.getElementById(id)?.remove()
    releaseHostStyle()
  }
  try {
    releaseHostStyle = ensureHostStyle()
    const live = ensureLiveRegions(surface)
    liveIds = live.createdIds
    announcer = createAnnouncer(live.polite, live.assertive)
  } catch (err) { cleanupOverlays(); throw err }

  let startupLoss = null, ready = false, failRuntime = () => {}
  const [wasmRes, renRes] = await Promise.allSettled([
    load('surface.wasm').then(r => r.arrayBuffer()),
    renderer(back, err => { if (!ready) startupLoss ??= err; else failRuntime(err, true) }, overlayBack),
  ])
  const destroyRenderer = renRes.status === 'fulfilled' ? renRes.value[2] : () => {}
  if (wasmRes.status === 'rejected') { destroyRenderer(); cleanupOverlays(); throw wasmRes.reason }
  if (renRes.status === 'rejected') { cleanupOverlays(); throw renRes.reason }
  if (startupLoss) { destroyRenderer(); cleanupOverlays(); throw startupLoss }
  const [, draw] = renRes.value
  let ui
  try { ui = await openWindow(wasmRes.value, posFinite(surface.clientWidth), posFinite(surface.clientHeight) || 600, matchMedia('(prefers-reduced-motion: reduce)').matches) }
  catch (err) { destroyRenderer(); cleanupOverlays(); throw err }
  if (startupLoss) { destroyRenderer(); cleanupOverlays(); try { ui.close() } catch {}; throw startupLoss }
  ready = true

  const io = createWasmIo(ui), cleanups = []
  let width = 0, height = 0, scale = 1, raf = 0, timer = 0, toastTimer = 0, sendSeq = 0, serial = 0
  let pointer = null, pointerCap = false, detachWinPtr = null, observer = null, sync = null
  let tornDown = false, lastWasPtr = false, lastNow = 0, composing = false
  let lastInRev = null, lastOutRev = null, lastOutBytes = new Uint8Array(0)
  const listen = (t, ev, fn, opts) => { t?.addEventListener(ev, fn, opts); cleanups.push(() => t?.removeEventListener(ev, fn, opts)) }
  const toast = msg => {
    clearTimeout(toastTimer); toastEl.textContent = msg; toastEl.classList.add('visible'); announcer.announce(msg)
    toastTimer = setTimeout(() => { toastTimer = 0; toastEl.classList.remove('visible') }, 1800)
  }
  const clearSchedule = () => { if (raf) { cancelAnimationFrame(raf); raf = 0 } if (timer) { clearTimeout(timer); timer = 0 } }
  const releasePointer = () => {
    if (detachWinPtr) { detachWinPtr(); detachWinPtr = null }
    if (pointer === null) return
    const id = pointer, cap = pointerCap; pointer = null; pointerCap = false
    if (cap) try { if (surface.hasPointerCapture?.(id)) surface.releasePointerCapture(id) } catch {}
  }
  const teardown = () => {
    if (tornDown) return
    tornDown = true; releasePointer(); observer?.disconnect(); clearSchedule(); clearTimeout(toastTimer); sync?.destroy()
    while (cleanups.length) cleanups.pop()()
    destroyRenderer(); cleanupOverlays(); editors.hidden = true; try { ui.close() } catch {}
  }
  failRuntime = (err, force = false) => { if (force || ui.dead || err instanceof WebAssembly.RuntimeError) teardown(); else clearSchedule(); showError(err) }
  const handleAction = async act => {
    try {
      if (act === 1) {
        const bytes = io.getOutput() ?? lastOutBytes; lastOutBytes = bytes
        try { if (!navigator.clipboard?.writeText) throw Error(); await navigator.clipboard.writeText(utf8Lossy.decode(bytes)); toast('Copied!') }
        catch { toast('Copy failed') }
      } else if (act === 2) {
        const bytes = io.getOutput() ?? lastOutBytes; lastOutBytes = bytes
        const bin = !isValidUtf8(bytes), name = bin ? 'bloodchef-output.bin' : 'bloodchef-output.txt'
        const url = URL.createObjectURL(new Blob([bytes], { type: bin ? 'application/octet-stream' : 'text/plain;charset=utf-8' }))
        el('a', { href: url, download: name }).click(); setTimeout(() => URL.revokeObjectURL(url), 1000); toast(`Downloaded ${name}`)
      } else if (act === 3) { fileInput.value = ''; fileInput.click() }
    } catch (err) { failRuntime(err, true) }
  }
  const syncIo = frame => {
    const dark = io.isDark()
    root.classList.toggle('chef-light', !dark); surface.classList.toggle('chef-light', !dark)
    const inCtrl = findBoxControl(frame.controls, 'Input data'), outCtrl = findBoxControl(frame.controls, 'Output data')
    placeTextarea(inputTa, inCtrl, frame.modal, dark); placeTextarea(outputTa, outCtrl, frame.modal, dark)
    const inRev = io.inputRev()
    if (inRev !== null && inRev !== lastInRev && !composing) {
      const b = io.getInput(); if (b) { const t = utf8Lossy.decode(b); if (inputTa.value !== t) inputTa.value = t }
      lastInRev = inRev
    }
    const outRev = io.outputRev()
    if (outRev !== null && outRev !== lastOutRev) {
      const b = io.getOutput(); if (b) { lastOutBytes = b; const t = utf8Lossy.decode(b); if (outputTa.value !== t) outputTa.value = t }
      lastOutRev = outRev
    }
    for (let i = 0, act; i < 4 && (act = io.takeAction()); i++) handleAction(act)
    return [inCtrl, outCtrl]
  }
  function send(type = 0, mods = 0, a = 0, b = 0, now = performance.now()) {
    if (tornDown || ui.dead) return null
    const seq = ++sendSeq; let frame
    try {
      if (type === EV.key) lastWasPtr = false
      lastNow = now; frame = ui.step(now, type, mods, a, b)
      if (frame.quit) { teardown(); toast('Closed'); return null }
      frame.pointerFocus = lastWasPtr
      draw(frame, width, height, scale, { baseInk: ink, overlayInk, showShapes: true, showLabels: true })
      const skip = new Set(syncIo(frame).filter(c => c?.role === TEXT_FIELD_ROLE).map(c => c.id))
      sync(skip.size ? { ...frame, controls: frame.controls.filter(c => !skip.has(c.id)) } : frame, type === EV.down)
      for (const inp of access.querySelectorAll('input')) { if (inp.ariaLabel && !inp.placeholder) inp.placeholder = inp.ariaLabel }
      serial++
    } catch (err) { failRuntime(err, serial === 0); return null }
    if (tornDown || ui.dead || seq !== sendSeq) return frame
    clearSchedule()
    if (frame.wakeup.kind === 'now') raf = requestAnimationFrame(() => { raf = 0; send() })
    else if (frame.wakeup.kind === 'at') timer = setTimeout(() => { timer = 0; send() }, clampTimeoutMs(frame.wakeup.deadline - performance.now()))
    return frame
  }
  function resize() {
    if (tornDown || ui.dead) return
    const w = posFinite(surface.clientWidth), h = posFinite(surface.clientHeight), s = Math.min(posFinite(devicePixelRatio) || 1, 3)
    if (!w || !h || (w === width && h === height && s === scale)) return
    width = w; height = h; scale = s
    for (const c of surface.querySelectorAll('canvas')) { c.width = Math.round(w * s); c.height = Math.round(h * s) }
    send(EV.resize, 0, Math.round(w * 16), Math.round(h * 16))
  }
  const readPoint = e => {
    const r = surface.getBoundingClientRect(), bw = posFinite(r.width), bh = posFinite(r.height)
    const x = bw && Math.round(16 * (e.clientX - r.left) * width / bw), y = bh && Math.round(16 * (e.clientY - r.top) * height / bh)
    return bw && bh && Number.isFinite(x) && Number.isFinite(y) ? [x, y] : null
  }
  const pushInput = () => {
    if (tornDown || ui.dead) return
    try { io.setInput(encoder.encode(inputTa.value)); lastInRev = io.inputRev(); send() } catch (err) { failRuntime(err, ui.dead) }
  }
  for (const ta of [inputTa, outputTa]) for (const name of ['pointerdown', 'pointermove', 'pointerup', 'wheel', 'keydown']) listen(ta, name, e => e.stopPropagation())
  listen(inputTa, 'compositionstart', () => { composing = true })
  listen(inputTa, 'compositionend', () => { composing = false; pushInput() })
  listen(inputTa, 'input', () => { if (!composing) pushInput() })
  listen(fileInput, 'change', async () => {
    const f = fileInput.files?.[0]; if (!f || tornDown || ui.dead) return
    try {
      const b = new Uint8Array(await f.arrayBuffer())
      if (!io.setInput(b)) { toast('Upload rejected'); return }
      lastInRev = io.inputRev(); inputTa.value = utf8Lossy.decode(b); toast(`Loaded ${f.name} (${b.length} bytes)`); send()
    } catch (err) { toast(`Upload failed: ${err?.message ?? err}`) }
  })
  sync = semantics(access, accessOverlay, send, (id, op, a, c, t, basis) => {
    if (tornDown || ui.dead) return false
    try { const ok = ui.edit(performance.now(), id, op, a, c, t, basis); send(); return ok } catch (err) { failRuntime(err); return false }
  }, () => lastWasPtr)
  const onUp = e => { if (pointer === null || pointer !== e.pointerId) return; releasePointer(); const p = readPoint(e); send(p ? EV.up : EV.blur, 0, p?.[0] ?? 0, p?.[1] ?? 0) }
  const onCancel = e => { if (pointer !== null && e.pointerId === pointer) { releasePointer(); send(EV.blur) } }
  listen(surface, 'pointerdown', e => {
    if (tornDown || isTextarea(e.target)) return
    lastWasPtr = true; access.classList.add('pointer-focus'); accessOverlay.classList.add('pointer-focus')
    if (pointer !== null || e.button !== 0 || !e.isPrimary) return
    const p = readPoint(e)
    if (e.target?.tagName === 'INPUT') { if (p) { send(EV.down, 0, p[0], p[1]); send(EV.blur) } return }
    e.preventDefault(); if (!p) return
    let cap = false; try { surface.setPointerCapture?.(e.pointerId); cap = true } catch {}
    pointer = e.pointerId; pointerCap = cap
    if (!cap) {
      window.addEventListener('pointerup', onUp, true); window.addEventListener('pointercancel', onCancel, true)
      detachWinPtr = () => { window.removeEventListener('pointerup', onUp, true); window.removeEventListener('pointercancel', onCancel, true) }
    }
    const f = send(EV.down, 0, p[0], p[1])
    if (f && !tornDown && !access.contains(e.target) && !accessOverlay.contains(e.target) && (!f.focus || (!access.contains(document.activeElement) && !accessOverlay.contains(document.activeElement)))) surface.focus?.({ preventScroll: true })
  })
  listen(surface, 'pointermove', e => { if (!isTextarea(e.target) && e.target?.tagName !== 'INPUT' && e.isPrimary && (pointer === null || e.pointerId === pointer)) { const p = readPoint(e); if (p) send(EV.move, 0, p[0], p[1]) } })
  listen(surface, 'pointerup', onUp); listen(surface, 'lostpointercapture', onCancel); listen(surface, 'pointercancel', onCancel)
  listen(surface, 'pointerleave', () => { if (pointer === null) send(EV.move, 0, -16, -16) })
  listen(surface, 'wheel', e => {
    if (tornDown || ui.dead || isTextarea(e.target) || e.defaultPrevented || e.ctrlKey || e.metaKey) return
    const m = e.deltaMode === 1 ? 24 : e.deltaMode === 2 ? (height || 600) : 1
    const sx = clampI32(-e.deltaX * m * 16), sy = clampI32(-e.deltaY * m * 16)
    if (!sx && !sy) return
    const p = readPoint(e), now = p ? performance.now() : lastNow
    if (p) send(EV.move, 0, p[0], p[1], now); send(EV.scroll, 0, sx, sy, now); e.preventDefault()
  }, { passive: false })
  listen(window, 'keydown', e => {
    if (tornDown || ui.dead || e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || e.isComposing || isTextTarget(e.target)) return
    if (e.key === 'Tab') {
      const was = lastWasPtr; lastWasPtr = false
      access.classList.remove('pointer-focus'); accessOverlay.classList.remove('pointer-focus')
      if (was) send(EV.key, 0, 0)
      return
    }
    if (access.contains(e.target) || accessOverlay.contains(e.target)) return
    const code = e.key === 'Escape' ? 27 : e.key.length === 1 ? e.key.codePointAt(0) : 0
    if (!code) return
    e.preventDefault(); lastWasPtr = false; if (!e.repeat) send(EV.key, e.shiftKey ? 2 : 0, code)
  })
  listen(window, 'blur', () => { releasePointer(); send(EV.blur) })
  listen(window, 'resize', resize)
  listen(window, 'pagehide', e => { if (!e.persisted) teardown() })
  observer = new ResizeObserver(resize); observer.observe(surface); resize()
}
start().catch(showError)
