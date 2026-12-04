import type { WorkerMessage } from './messages'
import { Renderer } from './renderer'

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

type AttachedCanvas = {
  renderer: Renderer
  canvas: OffscreenCanvas
}

acquireGPUDevice().then(maybeDevice => {
  if (!maybeDevice) {
    self.postMessage({ type: 'unavailable' })
    return
  }

  const device = maybeDevice
  let attachedCanvas: AttachedCanvas | null = null
  let groundCanvas: OffscreenCanvas | null = null

  function attachCanvas(canvas: OffscreenCanvas) {
    if (attachedCanvas) return

    try {
      const context = canvas.getContext('webgpu') as GPUCanvasContext | null
      if (!context) {
        self.postMessage({ type: 'unavailable' })
        return
      }

      const renderer = new Renderer(context, device)
      attachedCanvas = { renderer, canvas }
      if (groundCanvas) bindGround(groundCanvas)
      renderer.start()
    } catch {
      self.postMessage({ type: 'unavailable' })
    }
  }

  function bindGround(canvas: OffscreenCanvas) {
    const context = canvas.getContext('webgpu') as GPUCanvasContext | null
    if (!context) return
    attachedCanvas?.renderer.setGround(context)
  }

  function detachCanvas() {
    if (!attachedCanvas) return
    attachedCanvas.renderer.stop()
    attachedCanvas = null
  }

  function resizeGround(width: number, height: number, scale: number) {
    if (!groundCanvas || width === 0 || height === 0) return
    groundCanvas.width = width
    groundCanvas.height = height
    attachedCanvas?.renderer.resizeGround(scale)
  }

  function resizeCanvas(width: number, height: number, scale: number) {
    if (!attachedCanvas || width === 0 || height === 0) return
    attachedCanvas.canvas.width = width
    attachedCanvas.canvas.height = height
    attachedCanvas.renderer.resize(scale)
  }

  self.addEventListener('message', (event: MessageEvent<WorkerMessage>) => {
    const msg = event.data
    if (msg.type === 'attach') {
      attachCanvas(msg.canvas)
    } else if (msg.type === 'attach-ground') {
      groundCanvas = msg.canvas
      if (attachedCanvas) bindGround(msg.canvas)
    } else if (msg.type === 'resize-ground') {
      resizeGround(msg.width, msg.height, msg.scale)
    } else if (msg.type === 'detach') {
      detachCanvas()
    } else if (msg.type === 'resize') {
      resizeCanvas(msg.width, msg.height, msg.scale)
    } else if (msg.type === 'pointer') {
      attachedCanvas?.renderer.setPointer(msg.x, msg.y, msg.active)
    } else if (msg.type === 'color') {
      attachedCanvas?.renderer.setColor(msg.rgb)
    } else if (msg.type === 'paused') {
      attachedCanvas?.renderer.setPaused(msg.paused)
    }
  })

  self.postMessage({ type: 'ready' })
})
