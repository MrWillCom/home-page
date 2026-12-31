import type { SnowfallMode, WorkerMessage } from './messages'
import { Renderer } from './renderer'

type Surface = { canvas: OffscreenCanvas; scale: number }

async function acquireGPUDevice() {
  if (!navigator.gpu) return undefined

  // Compatibility mode's default device allows no storage buffers in the vertex
  // stage. The flakes are drawn from one, so the limit has to be requested.
  const requests: GPURequestAdapterOptions[] = [{ featureLevel: 'compatibility' }, {}]
  for (const request of requests) {
    try {
      const adapter = await navigator.gpu.requestAdapter(request)
      if (!adapter || adapter.limits.maxStorageBuffersInVertexStage < 1) continue
      return await adapter.requestDevice({
        requiredLimits: {
          maxStorageBuffersInVertexStage: 1,
        },
      })
    } catch {
      // Try the core adapter if the compatibility device rejects the limit.
    }
  }
  return undefined
}

let surfaces: { flakes: Surface; ground: Surface } | null = null
let device: GPUDevice | undefined
let renderer: Renderer | null = null
let hasScene = false
let wantsSnow = false
let revision = 0
let pendingSetup = Promise.resolve()

// A GPU failure ends this attempt, not the canvas attachment or a queued mode.
function releaseDevice() {
  renderer?.stop()
  renderer = null
  hasScene = false
  device?.destroy()
  device = undefined
  self.postMessage({ type: 'rendering', running: false })
}

self.addEventListener('error', releaseDevice)

async function checkedSetup<T>(device: GPUDevice, create: () => T) {
  const filters = ['validation', 'out-of-memory', 'internal'] as const
  for (const filter of filters) device.pushErrorScope(filter)
  let result: T | undefined
  try {
    result = create()
  } catch {
    // Synchronous setup failures still need all three scopes popped.
  }
  // Pop before yielding so later messages aren't captured by this setup.
  const errors = await Promise.all(filters.map(() => device.popErrorScope()))
  return errors.some(Boolean) ? undefined : result
}

function setMode(mode: SnowfallMode) {
  const current = ++revision
  wantsSnow = mode !== 'paused'
  renderer?.stop()
  if (mode === 'paused') return

  // Never reuse a pipeline until its validation has finished. A newer mode
  // can still stop rendering immediately and supersede a pending start.
  pendingSetup = pendingSetup
    .then(async () => {
      if (!surfaces || current !== revision) return

      const target = surfaces
      const gpu = device ?? (await acquireGPUDevice())
      if (!gpu) return
      if (!device) {
        if (!wantsSnow || target !== surfaces) return gpu.destroy()
        device = gpu
        const onFailure = () => {
          if (device === gpu) releaseDevice()
        }
        gpu.lost.then(onFailure)
        gpu.addEventListener('uncapturederror', onFailure)
        if (current !== revision) return
      }

      try {
        const owner =
          renderer ??
          (await checkedSetup(gpu, () => {
            const context = target.flakes.canvas.getContext('webgpu') as GPUCanvasContext | null
            const ground = target.ground.canvas.getContext('webgpu') as GPUCanvasContext | null
            if (!context || !ground) return
            renderer = new Renderer(context, ground, gpu)
            renderer.resize(target.flakes.scale)
            renderer.resizeGround(target.ground.scale)
            return renderer
          }))
        if (device !== gpu) return
        if (!owner) return releaseDevice()
        if (current !== revision) return

        const configured = await checkedSetup(gpu, () => owner.configure(mode))
        if (owner !== renderer) return
        if (!configured) {
          if (mode !== 'hdr' || !hasScene) return releaseDevice()
          owner.discardHDR()
          self.postMessage({ type: 'rendering', running: false })
          return
        }
        if (current !== revision) return

        // Both modes write the same uniform buffers, so a failure isn't HDR-specific.
        const colorsWritten = await checkedSetup(gpu, () => {
          owner.writeColors()
          return true
        })
        if (owner !== renderer) return
        if (!colorsWritten) return releaseDevice()
        if (current !== revision) return
        owner.start()
        hasScene = true
        self.postMessage({ type: 'rendering', running: true })
      } finally {
        // A newer mode can reuse validated resources even before the first frame.
        if (!hasScene && !wantsSnow && device === gpu) releaseDevice()
      }
    })
    .catch(releaseDevice)
}

self.addEventListener('message', (event: MessageEvent<WorkerMessage>) => {
  const msg = event.data
  if (msg.type === 'attach') {
    surfaces = {
      flakes: { canvas: msg.canvas, scale: 1 },
      ground: { canvas: msg.ground, scale: 1 },
    }
  } else if (msg.type === 'detach') {
    revision++
    wantsSnow = false
    surfaces = null
    releaseDevice()
  } else if (msg.type === 'mode') {
    setMode(msg.mode)
  } else if (msg.type === 'resize' || msg.type === 'resize-ground') {
    if (!surfaces || !msg.width || !msg.height) return
    const target = msg.type === 'resize' ? surfaces.flakes : surfaces.ground
    target.canvas.width = msg.width
    target.canvas.height = msg.height
    target.scale = msg.scale
    if (msg.type === 'resize') renderer?.resize(msg.scale)
    else renderer?.resizeGround(msg.scale)
  } else if (msg.type === 'pointer') {
    renderer?.setPointer(msg.x, msg.y, msg.active)
  }
})

self.postMessage({ type: 'ready' })
