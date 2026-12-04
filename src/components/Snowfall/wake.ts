// Shader loops this many vortices. Keep array<vec4f, 40> in shaders.wgsl in sync.
const MAX_VORTICES = 40
const DISC_RADIUS_CSS = 96
const DISC_RISE = 7
const SHED_SPEED_CSS = 120
const SHED_INTERVAL_MS = 70
const VORTEX_CORE_CSS = 45
const VORTEX_TAU = 0.85
const VORTEX_SPREAD = 2.4
const MAX_CURSOR_SPEED_CSS = 1600
// Hold the last real pointer speed across a missed frame, then kill it.
const POINTER_HOLD_MS = 40
const VELOCITY_DECAY = 70

type Vortex = { x: number; y: number; gamma: number; age: number }

export class AirWake {
  private scale = 1
  private vortices: Vortex[] = []
  private disc = {
    x: 0,
    y: 0,
    targetX: 0,
    targetY: 0,
    vx: 0,
    vy: 0,
    amount: 0,
    on: false,
    lastShed: 0,
    side: 1,
    movedAt: 0,
  }

  readonly discBuffer = new Float32Array(8)
  readonly vortexBuffer = new Float32Array(MAX_VORTICES * 4)

  setScale(scale: number) {
    if (scale > 0) this.scale = scale
  }

  setPointer(x: number, y: number, active: boolean) {
    if (active && !this.disc.on) {
      this.disc.x = x
      this.disc.y = y
      this.disc.vx = 0
      this.disc.vy = 0
    }
    this.disc.targetX = x
    this.disc.targetY = y
    this.disc.on = active
    if (active) this.disc.movedAt = performance.now()
  }

  step(dt: number, now: number) {
    const stepDt = Math.min(Math.max(dt, 0), 0.05)
    if (stepDt > 0) {
      this.stepDisc(stepDt, now)
      let write = 0
      for (let i = 0; i < this.vortices.length; i++) {
        const vortex = this.vortices[i]
        vortex.age += stepDt
        if (vortex.age <= VORTEX_TAU * 3.5) this.vortices[write++] = vortex
      }
      this.vortices.length = write
    }

    const disc = this.disc
    this.discBuffer[0] = disc.x
    this.discBuffer[1] = disc.y
    this.discBuffer[2] = disc.vx
    this.discBuffer[3] = disc.vy
    this.discBuffer[4] = DISC_RADIUS_CSS * this.scale
    this.discBuffer[5] = disc.amount

    this.vortexBuffer.fill(0)
    const core = VORTEX_CORE_CSS * this.scale
    for (let i = 0; i < this.vortices.length; i++) {
      const vortex = this.vortices[i]
      const offset = i * 4
      this.vortexBuffer[offset] = vortex.x
      this.vortexBuffer[offset + 1] = vortex.y
      this.vortexBuffer[offset + 2] = vortex.gamma * Math.exp(-vortex.age / VORTEX_TAU)
      this.vortexBuffer[offset + 3] = core * Math.sqrt(1 + vortex.age / VORTEX_SPREAD)
    }
  }

  private stepDisc(dt: number, now: number) {
    const disc = this.disc
    const goal = disc.on ? 1 : 0
    disc.amount += (goal - disc.amount) * (1 - Math.exp(-DISC_RISE * dt))
    if (disc.amount < 0.002 && !disc.on) disc.amount = 0

    // Blow speed is the pointer's own speed. The old velocity was the disc
    // still catching up after the hand had stopped, so the gust peaked on the brake.
    if (disc.on) {
      const instVx = (disc.targetX - disc.x) / dt
      const instVy = (disc.targetY - disc.y) / dt
      disc.x = disc.targetX
      disc.y = disc.targetY
      const fresh = now - disc.movedAt < POINTER_HOLD_MS
      if (fresh && Math.hypot(instVx, instVy) > 1) {
        const smooth = 1 - Math.exp(-32 * dt)
        disc.vx += (instVx - disc.vx) * smooth
        disc.vy += (instVy - disc.vy) * smooth
      } else if (!fresh) {
        const decay = Math.exp(-VELOCITY_DECAY * dt)
        disc.vx *= decay
        disc.vy *= decay
      }
    } else {
      const decay = Math.exp(-VELOCITY_DECAY * dt)
      disc.vx *= decay
      disc.vy *= decay
    }

    const scale = this.scale
    const speed = Math.hypot(disc.vx, disc.vy)
    if (
      speed < SHED_SPEED_CSS * scale ||
      disc.amount < 0.5 ||
      now - disc.lastShed < SHED_INTERVAL_MS
    ) {
      return
    }

    disc.lastShed = now
    disc.side = -disc.side
    const alongX = disc.vx / speed
    const alongY = disc.vy / speed
    const radius = DISC_RADIUS_CSS * scale * disc.amount
    const gain = 0.62 * Math.PI * 2 * VORTEX_CORE_CSS * scale * 0.5
    this.vortices.push({
      x: disc.x - alongX * radius * 0.9 - alongY * disc.side * radius * 0.55,
      y: disc.y - alongY * radius * 0.9 + alongX * disc.side * radius * 0.55,
      gamma: disc.side * gain * Math.min(speed, MAX_CURSOR_SPEED_CSS * scale),
      age: 0,
    })
    if (this.vortices.length > MAX_VORTICES) this.vortices.shift()
  }
}
