import shaders from './shaders.wgsl'
import { AirWake } from './wake'

// This TypeScript DOM lib types the WebGPU flag fields, but not the GPUBufferUsage
// and GPUShaderStage namespaces those fields are filled from.
const GPUBufferUsage = {
  COPY_DST: 0x0008,
  VERTEX: 0x0020,
  UNIFORM: 0x0040,
  STORAGE: 0x0080,
} as const

const GPUShaderStage = {
  VERTEX: 0x1,
  FRAGMENT: 0x2,
  COMPUTE: 0x4,
} as const

const PARTICLE_COUNT = 64000
const GROUND_COLUMNS = 240
const GROUND_SUBDIV = 4
const GROUND_SAMPLES = (GROUND_COLUMNS - 1) * GROUND_SUBDIV + 1

const SIZEOF_F32 = Float32Array.BYTES_PER_ELEMENT
const SIZEOF_I32 = Uint32Array.BYTES_PER_ELEMENT
// position, size, and velocity are vec2f (8). distance, opacity, and spawned
// add 12, then wind is a vec2f aligned to 8, so the struct occupies 48 bytes.
const PARTICLE_STRIDE = 48
// viewportSize is a vec2f. color is a vec3f, which aligns to 16, so it lives at byte 16.
const UNIFORM_SIZE = 32
const COLOR_OFFSET = 16
const FALL_SCALE = 0.75
const SPAWN_DENSITY = 0.9

export class Renderer {
  private context: GPUCanvasContext
  private device: GPUDevice

  private renderPipeline: GPURenderPipeline
  private renderBindGroup: GPUBindGroup

  private computePipeline: GPUComputePipeline
  private computeBindGroup: GPUBindGroup

  private uniformBuffer: GPUBuffer
  private simulationContextBuffer: GPUBuffer
  private simulationContextLocalBuffer: ArrayBuffer

  private wakeUniformBuffer: GPUBuffer
  private wakeVortexBuffer: GPUBuffer
  private wake = new AirWake()

  private groundContext: GPUCanvasContext | null = null
  private groundBuffer: GPUBuffer
  private groundProfileBuffer: GPUBuffer
  private groundUniformBuffer: GPUBuffer
  private groundPxPerCss = 1
  private relaxPipeline: GPUComputePipeline
  private relaxBindGroup: GPUBindGroup
  private groundPipeline: GPURenderPipeline
  private groundBindGroup: GPUBindGroup

  private started = false
  private paused = false
  private lastFrameTime = 0
  private time = 0

  constructor(context: GPUCanvasContext, device: GPUDevice) {
    this.context = context
    this.device = device

    const presentationFormat = navigator.gpu.getPreferredCanvasFormat()
    this.context.configure({
      device,
      format: presentationFormat,
      alphaMode: 'premultiplied',
    })

    const module = device.createShaderModule({
      code: shaders,
    })

    const renderBindGroupLayout = device.createBindGroupLayout({
      entries: [
        {
          binding: 0,
          visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT,
          buffer: {
            type: 'uniform',
          },
        },
        {
          binding: 1,
          visibility: GPUShaderStage.VERTEX,
          buffer: {
            type: 'read-only-storage',
          },
        },
      ],
    })
    const renderPipeline = device.createRenderPipeline({
      layout: device.createPipelineLayout({
        bindGroupLayouts: [renderBindGroupLayout],
      }),
      vertex: {
        module,
        entryPoint: 'particleVertex',
      },
      fragment: {
        module,
        entryPoint: 'particleFragment',
        targets: [
          {
            format: presentationFormat,
            blend: {
              color: {
                operation: 'add',
                srcFactor: 'one',
                dstFactor: 'one-minus-src-alpha',
              },
              alpha: {
                operation: 'add',
                srcFactor: 'one',
                dstFactor: 'one-minus-src-alpha',
              },
            },
          },
        ],
      },
      primitive: {
        topology: 'triangle-strip',
      },
    })
    this.renderPipeline = renderPipeline

    const computeBindGroupLayout = device.createBindGroupLayout({
      entries: [
        {
          binding: 0,
          visibility: GPUShaderStage.COMPUTE,
          buffer: {
            type: 'uniform',
          },
        },
        {
          binding: 1,
          visibility: GPUShaderStage.COMPUTE,
          buffer: {
            type: 'storage',
          },
        },
        {
          binding: 2,
          visibility: GPUShaderStage.COMPUTE,
          buffer: {
            type: 'storage',
          },
        },
        {
          binding: 3,
          visibility: GPUShaderStage.COMPUTE,
          buffer: {
            type: 'uniform',
          },
        },
        {
          binding: 4,
          visibility: GPUShaderStage.COMPUTE,
          buffer: {
            type: 'read-only-storage',
          },
        },
        {
          binding: 5,
          visibility: GPUShaderStage.COMPUTE,
          buffer: {
            type: 'storage',
          },
        },
      ],
    })
    const computePipeline = device.createComputePipeline({
      layout: device.createPipelineLayout({
        bindGroupLayouts: [computeBindGroupLayout],
      }),
      compute: {
        module,
        entryPoint: 'updateParticles',
      },
    })
    this.computePipeline = computePipeline

    const uniformBuffer = device.createBuffer({
      size: UNIFORM_SIZE,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    })
    this.uniformBuffer = uniformBuffer
    device.queue.writeBuffer(uniformBuffer, COLOR_OFFSET, new Float32Array([1, 1, 1]))

    const particleObjectBuffer = device.createBuffer({
      size: PARTICLE_COUNT * PARTICLE_STRIDE,
      usage: GPUBufferUsage.VERTEX | GPUBufferUsage.STORAGE,
    })

    const simulationContextBuffer = device.createBuffer({
      size: 4 * SIZEOF_F32 + SIZEOF_I32,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
    })
    this.simulationContextBuffer = simulationContextBuffer
    this.simulationContextLocalBuffer = new ArrayBuffer(simulationContextBuffer.size)

    const wakeUniformBuffer = device.createBuffer({
      size: this.wake.discBuffer.byteLength,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    })
    const wakeVortexBuffer = device.createBuffer({
      size: this.wake.vortexBuffer.byteLength,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
    })
    this.wakeUniformBuffer = wakeUniformBuffer
    this.wakeVortexBuffer = wakeVortexBuffer

    const groundBuffer = device.createBuffer({
      size: (GROUND_COLUMNS + 1) * SIZEOF_I32,
      usage: GPUBufferUsage.STORAGE,
    })
    const groundProfileBuffer = device.createBuffer({
      size: GROUND_COLUMNS * SIZEOF_I32,
      usage: GPUBufferUsage.STORAGE,
    })
    const groundUniformBuffer = device.createBuffer({
      size: UNIFORM_SIZE,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    })
    this.groundBuffer = groundBuffer
    this.groundProfileBuffer = groundProfileBuffer
    this.groundUniformBuffer = groundUniformBuffer
    device.queue.writeBuffer(groundUniformBuffer, COLOR_OFFSET, new Float32Array([1, 1, 1]))

    const relaxBindGroupLayout = device.createBindGroupLayout({
      entries: [
        {
          binding: 5,
          visibility: GPUShaderStage.COMPUTE,
          buffer: { type: 'storage' },
        },
        {
          binding: 6,
          visibility: GPUShaderStage.COMPUTE,
          buffer: { type: 'storage' },
        },
      ],
    })
    this.relaxPipeline = device.createComputePipeline({
      layout: device.createPipelineLayout({
        bindGroupLayouts: [relaxBindGroupLayout],
      }),
      compute: { module, entryPoint: 'relaxGround' },
    })
    this.relaxBindGroup = device.createBindGroup({
      layout: relaxBindGroupLayout,
      entries: [
        { binding: 5, resource: { buffer: groundBuffer } },
        { binding: 6, resource: { buffer: groundProfileBuffer } },
      ],
    })

    const groundBindGroupLayout = device.createBindGroupLayout({
      entries: [
        {
          binding: 7,
          visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT,
          buffer: { type: 'uniform' },
        },
        {
          binding: 8,
          visibility: GPUShaderStage.VERTEX,
          buffer: { type: 'read-only-storage' },
        },
      ],
    })
    this.groundPipeline = device.createRenderPipeline({
      layout: device.createPipelineLayout({
        bindGroupLayouts: [groundBindGroupLayout],
      }),
      vertex: { module, entryPoint: 'groundVertex' },
      fragment: {
        module,
        entryPoint: 'groundFragment',
        targets: [
          {
            format: presentationFormat,
            blend: {
              color: { operation: 'add', srcFactor: 'one', dstFactor: 'one-minus-src-alpha' },
              alpha: { operation: 'add', srcFactor: 'one', dstFactor: 'one-minus-src-alpha' },
            },
          },
        ],
      },
      primitive: { topology: 'triangle-strip' },
    })
    this.groundBindGroup = device.createBindGroup({
      layout: groundBindGroupLayout,
      entries: [
        { binding: 7, resource: { buffer: groundUniformBuffer } },
        { binding: 8, resource: { buffer: groundProfileBuffer } },
      ],
    })

    const renderBindGroup = device.createBindGroup({
      layout: renderBindGroupLayout,
      entries: [
        {
          binding: 0,
          resource: {
            buffer: uniformBuffer,
          },
        },
        {
          binding: 1,
          resource: {
            buffer: particleObjectBuffer,
          },
        },
      ],
    })
    this.renderBindGroup = renderBindGroup

    const computeBindGroup = device.createBindGroup({
      layout: computeBindGroupLayout,
      entries: [
        {
          binding: 0,
          resource: {
            buffer: uniformBuffer,
          },
        },
        {
          binding: 1,
          resource: {
            buffer: particleObjectBuffer,
          },
        },
        {
          binding: 2,
          resource: {
            buffer: simulationContextBuffer,
          },
        },
        {
          binding: 3,
          resource: {
            buffer: wakeUniformBuffer,
          },
        },
        {
          binding: 4,
          resource: {
            buffer: wakeVortexBuffer,
          },
        },
        {
          binding: 5,
          resource: {
            buffer: groundBuffer,
          },
        },
      ],
    })
    this.computeBindGroup = computeBindGroup

    this.device.lost.then(info => {
      if (info.reason !== 'destroyed') this.stop()
    })
  }

  start() {
    if (this.started) return

    this.resize()
    this.started = true
    this.lastFrameTime = performance.now()
    this.time = 0
    this.scheduleFrame()
  }

  stop() {
    this.started = false
  }

  setPaused(paused: boolean) {
    if (this.paused === paused) return
    this.paused = paused
    // Drop the time spent paused, or the next step would dump a burst of snow.
    this.lastFrameTime = performance.now()
    if (!paused && this.started) this.scheduleFrame()
  }

  resize(scale?: number) {
    if (scale !== undefined) this.wake.setScale(scale)

    const texture = this.context.getCurrentTexture()
    this.device.queue.writeBuffer(
      this.uniformBuffer,
      0,
      new Float32Array([texture.width, texture.height]),
    )
  }

  setPointer(x: number, y: number, active: boolean) {
    this.wake.setPointer(x, y, active)
  }

  setColor(rgb: [number, number, number]) {
    const color = new Float32Array(rgb)
    this.device.queue.writeBuffer(this.uniformBuffer, COLOR_OFFSET, color)
    this.device.queue.writeBuffer(this.groundUniformBuffer, COLOR_OFFSET, color)
  }

  setGround(context: GPUCanvasContext) {
    this.groundContext = context
    context.configure({
      device: this.device,
      format: navigator.gpu.getPreferredCanvasFormat(),
      alphaMode: 'premultiplied',
    })
    this.resizeGround()
  }

  resizeGround(pxPerCss?: number) {
    if (pxPerCss !== undefined && pxPerCss > 0) this.groundPxPerCss = pxPerCss
    const context = this.groundContext
    if (!context) return
    const texture = context.getCurrentTexture()
    if (texture.width === 0 || texture.height === 0) return
    this.device.queue.writeBuffer(
      this.groundUniformBuffer,
      0,
      new Float32Array([texture.width, texture.height, this.groundPxPerCss, 0]),
    )
  }

  private updateSimulationContext() {
    const now = performance.now()
    const timeDelta = now - this.lastFrameTime
    this.lastFrameTime = now
    this.time += timeDelta

    const bufferView = new DataView(this.simulationContextLocalBuffer)
    bufferView.setFloat32(0, this.time, true)
    bufferView.setFloat32(4, timeDelta, true)
    bufferView.setFloat32(8, Math.random(), true)
    bufferView.setInt32(12, Math.random() * timeDelta * FALL_SCALE * SPAWN_DENSITY, true)
    bufferView.setFloat32(16, FALL_SCALE, true)
    return timeDelta / 1000
  }

  private scheduleFrame() {
    requestAnimationFrame(() => {
      if (!this.started || this.paused) return

      this.renderFrame()
      this.scheduleFrame()
    })
  }

  private renderFrame() {
    if (this.paused) return
    const device = this.device
    const commandQueue = device.queue
    const commandEncoder = device.createCommandEncoder()

    const dt = this.updateSimulationContext()
    this.wake.step(dt, performance.now())
    commandQueue.writeBuffer(this.wakeUniformBuffer, 0, this.wake.discBuffer)
    commandQueue.writeBuffer(this.wakeVortexBuffer, 0, this.wake.vortexBuffer)
    commandQueue.writeBuffer(this.simulationContextBuffer, 0, this.simulationContextLocalBuffer)

    const computePassEncoder = commandEncoder.beginComputePass()
    computePassEncoder.setPipeline(this.computePipeline)
    computePassEncoder.setBindGroup(0, this.computeBindGroup)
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
    renderPassEncoder.setPipeline(this.renderPipeline)
    renderPassEncoder.setBindGroup(0, this.renderBindGroup)
    renderPassEncoder.draw(4, PARTICLE_COUNT, 0, 0)
    renderPassEncoder.end()

    const ground = this.groundContext
    if (ground) {
      const groundTexture = ground.getCurrentTexture()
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
        groundPass.setPipeline(this.groundPipeline)
        groundPass.setBindGroup(0, this.groundBindGroup)
        groundPass.draw(GROUND_SAMPLES * 2)
        groundPass.end()
      }
    }

    commandQueue.submit([commandEncoder.finish()])
  }
}
