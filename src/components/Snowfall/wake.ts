// Match Wake in shaders.wgsl. At most six 120 Hz steps in a 50 ms frame.
const MAX_VORTICES = 40
const MAX_GUSTS = 256
const SNAPSHOT_FLOATS = 8 + MAX_VORTICES * 4 + MAX_GUSTS * 8
const GUST_LIFE = 0.137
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

type Gust = {
  x: number
  y: number
  z: number
  dx: number
  dy: number
  speed: number
  strength: number
  age: number
}

export class AirWake {
  readonly snapshotSize = SNAPSHOT_FLOATS
  readonly buffer = new Float32Array(6 * SNAPSHOT_FLOATS)
  private path = 0
  private gusts: Gust[] = []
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

  // The shader consumes one snapshot per substep. Coordinates and speeds here
  // are CSS pixels and CSS pixels/second, independent of the canvas scale.
  step(dt: number, now: number) {
    const duration = Math.min(Math.max(dt, 0), 0.05)
    const steps = Math.max(1, Math.round(duration * 120))
    const h = duration / steps
    const disc = this.disc
    // Simulate only the last 50 ms of a long sweep. Compressing the whole
    // path into that interval would exaggerate the pointer speed.
    if (disc.on && dt > duration) {
      const skipped = 1 - duration / dt
      disc.x += (disc.targetX - disc.x) * skipped
      disc.y += (disc.targetY - disc.y) * skipped
    }
    const startX = disc.x
    const startY = disc.y
    for (let i = 0; i < steps; i++) {
      if (h > 0) {
        const t = (i + 1) / steps
        const x = disc.on ? startX + (disc.targetX - startX) * t : disc.x
        const y = disc.on ? startY + (disc.targetY - startY) * t : disc.y
        this.stepGusts(h, x, y)
        this.stepDisc(h, now - (steps - i - 1) * h * 1000, x, y)
        let write = 0
        for (const vortex of this.vortices) {
          vortex.age += h
          if (vortex.age <= VORTEX_TAU * 3.5) this.vortices[write++] = vortex
        }
        this.vortices.length = write
      }
      this.writeSnapshot(i * SNAPSHOT_FLOATS)
    }
    return { steps, duration }
  }

  private writeSnapshot(offset: number) {
    const { disc, buffer } = this
    buffer[offset++] = disc.x
    buffer[offset++] = disc.y
    buffer[offset++] = disc.vx
    buffer[offset++] = disc.vy
    buffer[offset++] = DISC_RADIUS_CSS * disc.amount * 1.1
    buffer[offset++] = this.vortices.length
    buffer[offset++] = this.gusts.length
    offset++

    const gustOffset = offset + MAX_VORTICES * 4
    for (const vortex of this.vortices) {
      buffer[offset++] = vortex.x
      buffer[offset++] = vortex.y
      buffer[offset++] = vortex.gamma * Math.exp(-vortex.age * (1 / VORTEX_TAU + 3.8))
      buffer[offset++] = VORTEX_CORE_CSS * Math.sqrt(1 + vortex.age / VORTEX_SPREAD)
    }
    offset = gustOffset
    for (const gust of this.gusts) {
      buffer[offset++] = gust.x
      buffer[offset++] = gust.y
      buffer[offset++] = gust.z
      offset++
      buffer[offset++] = gust.dx * gust.strength
      buffer[offset++] = gust.dy * gust.strength
      offset += 2
    }
  }

  private stepGusts(dt: number, x: number, y: number) {
    const drift = Math.exp(-dt / 0.092)
    const decay = Math.exp(-dt / GUST_LIFE)
    let write = 0
    for (const gust of this.gusts) {
      gust.age += dt
      if (gust.age >= 4 * GUST_LIFE) continue
      gust.x += dt * gust.speed * gust.dx
      gust.y += dt * gust.speed * gust.dy
      gust.speed *= drift
      gust.strength *= decay
      this.gusts[write++] = gust
    }
    this.gusts.length = write

    // Emit along the actual sweep, never from the disc's held velocity.
    const length = Math.hypot(x - this.disc.x, y - this.disc.y)
    if (length === 0) return
    const dx = (x - this.disc.x) / length
    const dy = (y - this.disc.y) / length
    const speed = length / dt
    const count = Math.min(MAX_GUSTS, Math.ceil(length / 17))
    const spacing = length / count
    const strength = (7.2 * spacing * -Math.expm1(-((speed / 860) ** 2))) / GUST_LIFE
    if (write + count > MAX_GUSTS) this.gusts.splice(0, write + count - MAX_GUSTS)
    for (let i = 0; i < count; i++) {
      const travel = (i + 0.5) * spacing
      const phase = this.path + travel
      const side = 84 * Math.sin(phase * 0.032 + 0.6)
      const ahead = 94 + travel - length
      this.gusts.push({
        x: x + ahead * dx - side * dy,
        y: y + ahead * dy + side * dx,
        z: 96 * Math.sin(phase * 0.021 - 1),
        dx,
        dy,
        speed: 0.23 * speed,
        strength,
        age: 0,
      })
    }
    this.path += length
  }

  private stepDisc(dt: number, now: number, x: number, y: number) {
    const disc = this.disc
    const goal = disc.on ? 1 : 0
    disc.amount += (goal - disc.amount) * (1 - Math.exp(-DISC_RISE * dt))
    if (disc.amount < 0.002 && !disc.on) disc.amount = 0

    // Blow speed is the pointer's own speed. The old velocity was the disc
    // still catching up after the hand had stopped, so the gust peaked on the brake.
    if (disc.on) {
      const instVx = (x - disc.x) / dt
      const instVy = (y - disc.y) / dt
      disc.x = x
      disc.y = y
      const fresh = now - disc.movedAt < POINTER_HOLD_MS
      if (fresh && Math.hypot(instVx, instVy) > 0.5) {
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

    const speed = Math.hypot(disc.vx, disc.vy)
    if (speed < SHED_SPEED_CSS || disc.amount < 0.5 || now - disc.lastShed < SHED_INTERVAL_MS) {
      return
    }

    disc.lastShed = now
    disc.side = -disc.side
    const alongX = disc.vx / speed
    const alongY = disc.vy / speed
    const radius = DISC_RADIUS_CSS * disc.amount
    const gain = 0.62 * Math.PI * 2 * VORTEX_CORE_CSS * 0.5
    this.vortices.push({
      x: disc.x - alongX * radius * 0.9 - alongY * disc.side * radius * 0.55,
      y: disc.y - alongY * radius * 0.9 + alongX * disc.side * radius * 0.55,
      gamma: disc.side * gain * Math.min(speed, MAX_CURSOR_SPEED_CSS),
      age: 0,
    })
    if (this.vortices.length > MAX_VORTICES) this.vortices.shift()
  }
}
