import type { SnowfallMode } from './messages'
import shaders from './shaders.wgsl'
import { AirWake } from './wake'

// The project's TypeScript DOM lib types the flags but not the GPUBufferUsage namespace.
const GPUBufferUsage = {
  COPY_DST: 0x0008,
  VERTEX: 0x0020,
  UNIFORM: 0x0040,
  STORAGE: 0x0080,
} as const

const PARTICLE_COUNT = 64000
const GROUND_COLUMNS = 240
const GROUND_SUBDIV = 4
const GROUND_SAMPLES = (GROUND_COLUMNS - 1) * GROUND_SUBDIV + 1

const SIZEOF_F32 = Float32Array.BYTES_PER_ELEMENT
const SIZEOF_I32 = Uint32Array.BYTES_PER_ELEMENT
// Five 16-byte blocks, including the two vec3f wind states in Particle.
const PARTICLE_STRIDE = 80
// Only HDR particles carry a Facet (three 16-byte-aligned vec3f fields).
const FACET_STRIDE = 48
// viewportSize is a vec2f. color is a vec3f, which aligns to 16, so it lives at byte 16.
const UNIFORM_SIZE = 32
const COLOR_OFFSET = 16
// Extended sRGB values. Keep the opaque snow bank dimmer than translucent flakes.
const HDR_FLAKE_WHITE = 1.65
const HDR_GROUND_WHITE = 1.14
const FALL_SCALE = 0.75
const SPAWN_DENSITY = 0.9

type ActiveMode = Exclude<SnowfallMode, 'paused'>

type Pipelines = {
  compute: GPUComputePipeline
  render: GPURenderPipeline
  renderGroup: GPUBindGroup
  ground: GPURenderPipeline
  groundGroup: GPUBindGroup
}

type ActivePasses = Pipelines & {
  computeGroup: GPUBindGroup
}

export class Renderer {
  private device: GPUDevice
  private context: GPUCanvasContext
  private groundContext: GPUCanvasContext
  private module: GPUShaderModule
  private pipelines = new Map<ActiveMode, Pipelines>()
  private active: ActivePasses | null = null
  private facets?: GPUBuffer

  private particleBuffer: GPUBuffer
  private uniformBuffer: GPUBuffer
  private simulationContextBuffer: GPUBuffer
  private simulationContextLocalBuffer: ArrayBuffer

  private scale = 1
  private wakeBuffer: GPUBuffer
  private wake = new AirWake()

  private groundBuffer: GPUBuffer
  private groundProfileBuffer: GPUBuffer
  private groundUniformBuffer: GPUBuffer
  private relaxPipeline: GPUComputePipeline
  private relaxBindGroup: GPUBindGroup

  private frame: number | null = null
  private lastFrameTime = 0
  private time = 0

  constructor(context: GPUCanvasContext, groundContext: GPUCanvasContext, device: GPUDevice) {
    this.context = context
    this.groundContext = groundContext
    this.device = device
    this.module = device.createShaderModule({ code: shaders })

    this.uniformBuffer = device.createBuffer({
      size: UNIFORM_SIZE,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    })
    this.particleBuffer = device.createBuffer({
      size: PARTICLE_COUNT * PARTICLE_STRIDE,
      usage: GPUBufferUsage.STORAGE,
    })
    this.simulationContextBuffer = device.createBuffer({
      size: 4 * SIZEOF_F32 + 2 * SIZEOF_I32,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
    })
    this.simulationContextLocalBuffer = new ArrayBuffer(this.simulationContextBuffer.size)
    this.wakeBuffer = device.createBuffer({
      size: this.wake.buffer.byteLength,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
    })
    this.groundBuffer = device.createBuffer({
      size: (GROUND_COLUMNS + 1) * SIZEOF_I32,
      usage: GPUBufferUsage.STORAGE,
    })
    this.groundProfileBuffer = device.createBuffer({
      size: GROUND_COLUMNS * SIZEOF_I32,
      usage: GPUBufferUsage.STORAGE,
    })
    this.groundUniformBuffer = device.createBuffer({
      size: UNIFORM_SIZE,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    })

    this.relaxPipeline = device.createComputePipeline({
      layout: 'auto',
      compute: { module: this.module, entryPoint: 'relaxGround' },
    })
    this.relaxBindGroup = device.createBindGroup({
      layout: this.relaxPipeline.getBindGroupLayout(0),
      entries: [
        { binding: 5, resource: { buffer: this.groundBuffer } },
        { binding: 6, resource: { buffer: this.groundProfileBuffer } },
      ],
    })
  }

  private createPipelines(hdr: boolean, format: GPUTextureFormat): Pipelines {
    const { device, module } = this
    const blend: GPUBlendComponent = { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' }
    const targets = [{ format, blend: { color: blend, alpha: blend } }]
    const facets: GPUVertexBufferLayout = {
      arrayStride: FACET_STRIDE,
      stepMode: 'instance',
      attributes: [
        { shaderLocation: 0, offset: 0, format: 'float32x3' },
        { shaderLocation: 1, offset: 16, format: 'float32x3' },
      ],
    }
    const render = device.createRenderPipeline({
      layout: 'auto',
      vertex: {
        module,
        entryPoint: hdr ? 'glintVertex' : 'particleVertex',
        buffers: hdr ? [facets] : [],
      },
      fragment: { module, entryPoint: hdr ? 'glintFragment' : 'particleFragment', targets },
      primitive: { topology: 'triangle-strip' },
    })
    const renderGroup = device.createBindGroup({
      layout: render.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: this.uniformBuffer } },
        { binding: 1, resource: { buffer: this.particleBuffer } },
      ],
    })
    const compute = device.createComputePipeline({
      layout: 'auto',
      compute: {
        module,
        entryPoint: hdr ? 'updateGlints' : 'updateParticles',
        constants: { REFLECTIONS: hdr ? 1 : 0 },
      },
    })
    const ground = device.createRenderPipeline({
      layout: 'auto',
      vertex: { module, entryPoint: 'groundVertex' },
      fragment: { module, entryPoint: 'groundFragment', targets },
      primitive: { topology: 'triangle-strip' },
    })
    const groundGroup = device.createBindGroup({
      layout: ground.getBindGroupLayout(0),
      entries: [
        { binding: 7, resource: { buffer: this.groundUniformBuffer } },
        { binding: 8, resource: { buffer: this.groundProfileBuffer } },
      ],
    })
    return { compute, render, renderGroup, ground, groundGroup }
  }

  configure(mode: ActiveMode) {
    const { device } = this
    const hdr = mode === 'hdr'
    const format = hdr ? 'rgba16float' : navigator.gpu.getPreferredCanvasFormat()
    const config: GPUCanvasConfiguration = {
      device,
      format,
      alphaMode: 'premultiplied',
      toneMapping: { mode: hdr ? 'extended' : 'standard' },
    }
    this.context.configure(config)
    // Missing tone mapping disables only light snow, not the retained dark scene.
    if (hdr && this.context.getConfiguration?.()?.toneMapping?.mode !== 'extended') {
      return false
    }
    this.groundContext.configure(config)

    let pipelines = this.pipelines.get(mode)
    if (!pipelines) {
      pipelines = this.createPipelines(hdr, format)
      this.pipelines.set(mode, pipelines)
    }

    // Do not cache this group: its HDR variant holds the transient rotation buffer.
    const entries: GPUBindGroupEntry[] = [
      { binding: 0, resource: { buffer: this.uniformBuffer } },
      { binding: 1, resource: { buffer: this.particleBuffer } },
      { binding: 2, resource: { buffer: this.simulationContextBuffer } },
      { binding: 3, resource: { buffer: this.wakeBuffer } },
      { binding: 5, resource: { buffer: this.groundBuffer } },
    ]
    if (hdr) {
      this.facets = device.createBuffer({
        size: PARTICLE_COUNT * FACET_STRIDE,
        usage: GPUBufferUsage.STORAGE | GPUBufferUsage.VERTEX,
      })
      entries.push({ binding: 4, resource: { buffer: this.facets } })
    }
    const computeGroup = device.createBindGroup({
      layout: pipelines.compute.getBindGroupLayout(0),
      entries,
    })
    this.active = { ...pipelines, computeGroup }
    return true
  }

  discardHDR() {
    this.stop()
    this.pipelines.delete('hdr')
  }

  writeColors() {
    const hdr = !!this.facets
    this.device.queue.writeBuffer(
      this.uniformBuffer,
      COLOR_OFFSET,
      new Float32Array(3).fill(hdr ? HDR_FLAKE_WHITE : 1),
    )
    this.device.queue.writeBuffer(
      this.groundUniformBuffer,
      COLOR_OFFSET,
      new Float32Array(3).fill(hdr ? HDR_GROUND_WHITE : 1),
    )
  }

  start() {
    if (!this.active || this.frame !== null) return
    // Preserve simulation time but never integrate the pause as a single frame.
    this.lastFrameTime = performance.now()
    this.scheduleFrame()
  }

  stop() {
    if (this.frame !== null) cancelAnimationFrame(this.frame)
    this.frame = null
    // Configuration can fail after allocation but before the bind group exists.
    this.facets?.destroy()
    this.facets = undefined
    this.active = null
    this.context.unconfigure()
    this.groundContext.unconfigure()
  }

  resize(scale: number) {
    this.scale = scale
    const { width, height } = this.context.canvas
    this.device.queue.writeBuffer(this.uniformBuffer, 0, new Float32Array([width, height, scale]))
  }

  setPointer(x: number, y: number, active: boolean) {
    this.wake.setPointer(x / this.scale, y / this.scale, active)
  }

  resizeGround(scale: number) {
    const { width, height } = this.groundContext.canvas
    this.device.queue.writeBuffer(
      this.groundUniformBuffer,
      0,
      new Float32Array([width, height, scale, 0]),
    )
  }

  private updateSimulationContext() {
    const now = performance.now()
    const { steps, duration } = this.wake.step((now - this.lastFrameTime) / 1000, now)
    const timeDelta = duration * 1000
    this.lastFrameTime = now
    this.time += timeDelta

    const bufferView = new DataView(this.simulationContextLocalBuffer)
    bufferView.setFloat32(0, this.time, true)
    bufferView.setFloat32(4, timeDelta, true)
    bufferView.setFloat32(8, Math.random(), true)
    bufferView.setInt32(12, Math.random() * timeDelta * FALL_SCALE * SPAWN_DENSITY, true)
    bufferView.setFloat32(16, FALL_SCALE, true)
    bufferView.setUint32(20, steps, true)
    return steps
  }

  private scheduleFrame() {
    this.frame = requestAnimationFrame(() => {
      if (!this.active) return
      this.renderFrame(this.active)
      this.scheduleFrame()
    })
  }

  private renderFrame(active: ActivePasses) {
    const device = this.device
    const commandQueue = device.queue
    const commandEncoder = device.createCommandEncoder()

    const steps = this.updateSimulationContext()
    commandQueue.writeBuffer(
      this.wakeBuffer,
      0,
      this.wake.buffer,
      0,
      this.wake.snapshotSize * steps,
    )
    commandQueue.writeBuffer(this.simulationContextBuffer, 0, this.simulationContextLocalBuffer)

    const computePassEncoder = commandEncoder.beginComputePass()
    computePassEncoder.setPipeline(active.compute)
    computePassEncoder.setBindGroup(0, active.computeGroup)
    computePassEncoder.dispatchWorkgroups(PARTICLE_COUNT / 64)
    computePassEncoder.end()

    const relaxPass = commandEncoder.beginComputePass()
    relaxPass.setPipeline(this.relaxPipeline)
    relaxPass.setBindGroup(0, this.relaxBindGroup)
    relaxPass.dispatchWorkgroups(1)
    relaxPass.end()

    const renderPassDescriptor: GPURenderPassDescriptor = {
      colorAttachments: [
        {
          view: this.context.getCurrentTexture().createView(),
          clearValue: [0, 0, 0, 0],
          loadOp: 'clear',
          storeOp: 'store',
        },
      ],
    }
    const renderPassEncoder = commandEncoder.beginRenderPass(renderPassDescriptor)
    renderPassEncoder.setPipeline(active.render)
    renderPassEncoder.setBindGroup(0, active.renderGroup)
    if (this.facets) renderPassEncoder.setVertexBuffer(0, this.facets)
    renderPassEncoder.draw(4, PARTICLE_COUNT, 0, 0)
    renderPassEncoder.end()

    const groundTexture = this.groundContext.getCurrentTexture()
    if (groundTexture.width > 0 && groundTexture.height > 0) {
      const groundPass = commandEncoder.beginRenderPass({
        colorAttachments: [
          {
            view: groundTexture.createView(),
            clearValue: [0, 0, 0, 0],
            loadOp: 'clear',
            storeOp: 'store',
          },
        ],
      })
      groundPass.setPipeline(active.ground)
      groundPass.setBindGroup(0, active.groundGroup)
      groundPass.draw(GROUND_SAMPLES * 2)
      groundPass.end()
    }

    commandQueue.submit([commandEncoder.finish()])
  }
}
