struct Uniforms {
  viewportSize : vec2f,
  pxPerCss : f32,
  color : vec3f,
}

struct Particle {
  position : vec2f,
  size : vec2f,
  velocity : vec2f,
  distance : f32,
  opacity : f32,
  // Keep wind in CSS pixels/second, separate from the normal fall.
  wind : vec3f,
  spawned : i32,
  response : vec3f,
  depth : f32,
  variation : f32,
  reduction : f32,
  reserve : f32,
  earned : f32,
}

struct SimulationContext {
  time : f32,
  timeDelta : f32,
  randSeed : f32,
  particlesToSpawn : atomic<i32>,
  fallScale : f32,
  steps : u32,
}

@binding(0) @group(0) var<uniform> uniforms : Uniforms;
@binding(1) @group(0) var<storage, read> particles : array<Particle>;

struct QuadVertexInput {
  @builtin(instance_index) particleIndex : u32,
  @builtin(vertex_index) vertexIndex : u32,
}

struct QuadVertexOutput {
  @builtin(position) position : vec4f,
  @location(0) uv : vec2f,
  @location(1) distance : f32,
  @location(2) opacity : f32,
  @location(3) blur : vec2f,
}

const EXPOSURE_SECONDS = 0.024;
const MAX_BLUR = 1.8;
const SHUTTER_SAMPLES = 7;

@vertex
fn particleVertex(in : QuadVertexInput) -> QuadVertexOutput {
  const vertices = array<vec2f, 4>(
    vec2(-0.5, -0.5),
    vec2(0.5, -0.5),
    vec2(-0.5, 0.5),
    vec2(0.5, 0.5)
  );

  let particle = &particles[in.particleIndex];
  var out : QuadVertexOutput;
  if (particle.spawned == 0) {
    out.position = vec4f(2.0, 2.0, 0.0, 1.0);
    return out;
  }

  // Fall is in pixels per 10 ms, cursor wind in pixels per second.
  let drift = particle.wind.xy - vec2f(0.0, particle.reduction);
  let velocity = particle.velocity * 100.0 + drift * uniforms.pxPerCss;
  let travel = velocity * EXPOSURE_SECONDS / particle.size;
  // Half the exposure path in radius units, softly limited in strong gusts.
  out.blur = travel * inverseSqrt(1.0 + dot(travel, travel) / (MAX_BLUR * MAX_BLUR));

  // Expand the quad without stretching the flake itself.
  let outermostSample = 1.0 - 1.0 / SHUTTER_SAMPLES;
  let offset = vertices[in.vertexIndex] * (1.0 + abs(out.blur) * outermostSample);
  let pos = (particle.position + particle.size * offset) / uniforms.viewportSize * 2.0 - 1.0;
  out.position = vec4f(pos.x, -pos.y, 0.0, 1.0);
  out.uv = offset * 2.0;
  out.distance = particle.distance;
  out.opacity = particle.opacity;
  return out;
}

@fragment
fn particleFragment(in : QuadVertexOutput) -> @location(0) vec4f {
  if (in.position.x > uniforms.viewportSize.x ||
      in.position.y > uniforms.viewportSize.y) {
    discard;
  }

  // Average shutter samples so faster flakes don't gain brightness.
  var coverage = 0.0;
  for (var i = 0; i < SHUTTER_SAMPLES; i++) {
    let t = (f32(i) + 0.5) * (2.0 / SHUTTER_SAMPLES) - 1.0;
    let uv = in.uv + in.blur * t;
    coverage += 1.0 - pow(min(length(uv), 1.0), in.distance);
  }
  let alpha = coverage * in.opacity / SHUTTER_SAMPLES;
  // Premultiplied, so the rgb channels carry the theme tint.
  return vec4f(uniforms.color * alpha, alpha);
}

struct Pcg32RandomState {
  state : u32,
}

var<private> randState : Pcg32RandomState;

fn initRand(invocationId : u32, seed : f32) {
  randState.state = invocationId * 1664525u + u32(seed * 1664525.0);
}

fn rand() -> f32 {
  let state = randState.state * 747796405u + 2891336453u;
  let word = ((state >> ((state >> 28u) + 4u)) ^ state) * 277803737u;
  randState.state = (word >> 22u) ^ word;
  return f32(randState.state) / 4294967296.0;
}

struct Gust {
  center : vec3f,
  velocity : vec2f,
}

// AirWake packs one of these for each simulation step, in CSS pixels.
struct Wake {
  discCenter : vec2f,
  discVelocity : vec2f,
  radius : f32,
  vortexCount : f32,
  gustCount : f32,
  pad : f32,
  vortices : array<vec4f, 40>,
  gusts : array<Gust, 256>,
}

@binding(1) @group(0) var<storage, read_write> writableParticles : array<Particle>;
@binding(2) @group(0) var<storage, read_write> simulationCtx : SimulationContext;
@binding(3) @group(0) var<storage, read> wakes : array<Wake>;

const GUST_RADIUS = 116.0;
const DEPTH_SCALE = 1.5 * GUST_RADIUS;

// Fade only the far field, measured on screen before the depth offset.
fn wakeFalloff(pos : vec2f, center : vec2f) -> f32 {
  return 1.0 - smoothstep(200.0, 680.0, distance(pos, center));
}

fn airAt(pos : vec2f, depth : f32, stepIndex : u32) -> vec3f {
  let wake = &wakes[stepIndex];
  let tilt = 131.0 * depth;
  let samplePos = pos + vec2f(tilt, -0.65 * tilt + 134.0 * sin(4.0 * depth));
  let offset = samplePos - wake.discCenter;
  let speed = length(wake.discVelocity);
  var air = vec2f(0.0);
  if (wake.radius > 0.25 && speed > 0.5) {
    let radius2 = wake.radius * wake.radius;
    let r2 = max(dot(offset, offset), radius2);
    air = (2.0 * offset * dot(offset, wake.discVelocity) -
      dot(offset, offset) * wake.discVelocity) * (radius2 / max(r2 * r2, 0.0625));
    air *= wakeFalloff(pos, wake.discCenter);
  }
  for (var i = 0u; i < u32(wake.vortexCount); i++) {
    let vortex = wake.vortices[i];
    let d = samplePos - vortex.xy;
    let r2 = dot(d, d) + 0.25;
    let swirl = vortex.z * (1.0 - exp(-r2 / (vortex.w * vortex.w))) / (6.28318530718 * r2);
    air += wakeFalloff(pos, vortex.xy) * swirl * vec2f(-d.y, d.x);
  }
  // Only the near field is masked behind the pointer. Detached gusts
  // and the flake's existing momentum keep their own direction.
  if (speed > 0.5) {
    let dir = wake.discVelocity / speed;
    let drop = 1.0 - smoothstep(0.0, 8.0, dot(offset, dir));
    air -= dir * dot(air, dir) * drop;
  }
  var result = vec3f(air * (2.7 * exp(-1.5 * depth * depth)), 0.0);
  let location = vec3f(pos, depth * DEPTH_SCALE);
  for (var i = 0u; i < u32(wake.gustCount); i++) {
    let gust = wake.gusts[i];
    let d = (location - gust.center) / GUST_RADIUS;
    let r2 = dot(d, d);
    if (r2 > 5.0) { continue; }
    let flow = vec3f(gust.velocity, 0.0);
    result += exp(-r2) * ((1.0 - r2) * flow + d * dot(d, flow));
  }
  return result;
}

// Only actual upward travel earns a slower descent. Both the available
// distance and the amount earned over this flake's lifetime are bounded.
fn settle(p : ptr<function, Particle>, dt : f32, weight : f32) {
  let falling = p.velocity.y * 100.0 / uniforms.pxPerCss + p.wind.y;
  let rise = max(0.0, p.reduction - falling) * dt;
  let earned = min(156.0 - p.earned, 2.25 * rise);
  p.earned += earned;
  p.reserve += earned;
  let excess = max(0.0, falling - (44.0 + 46.0 * p.variation));
  let demand = p.reserve * (1.0 - exp(-dt / (0.38 * weight))) / dt;
  p.reduction = min(p.reserve / dt,
    excess * demand * inverseSqrt(excess * excess + demand * demand + 1.0));
  p.reserve = max(0.0, p.reserve - p.reduction * dt);
}

fn advect(p : ptr<function, Particle>, dt : f32, stepIndex : u32) {
  let weight = 0.65 + 0.7 * p.variation;
  let air = airAt(p.position / uniforms.pxPerCss, p.depth, stepIndex);
  settle(p, dt, weight);

  let delta = air - p.response;
  let slip = length(delta);
  let drag = 0.082 * slip;
  let rate = (7.0 + drag / (1.0 + drag / 24.0)) / weight;
  let take = 1.0 - exp(-dt * rate);
  let acceleration = take * slip / (dt * 19000.0);
  p.response += delta * (take * inverseSqrt(1.0 + acceleration * acceleration));

  let previous = p.wind;
  p.wind += (p.response - previous) * (1.0 - exp(-dt / 0.024));
  p.depth += p.wind.z * dt / DEPTH_SCALE;
  let drift = (previous.xy + p.wind.xy) * 0.5 - vec2f(0.0, p.reduction);
  p.position += drift * (dt * uniforms.pxPerCss);
}

@compute @workgroup_size(64)
fn updateParticles(@builtin(global_invocation_id) globalInvocationId : vec3u) {
  initRand(globalInvocationId.x, simulationCtx.randSeed);

  let timeDelta = simulationCtx.timeDelta / (10.0 * f32(simulationCtx.steps));
  let wind = sin(simulationCtx.time / 5000.0) * 0.0002;
  let fallScale = simulationCtx.fallScale;

  var particle = writableParticles[globalInvocationId.x];
  // A flake that leaves the bottom has landed. Record it once, then recycle.
  if (particle.spawned != 0 && particle.position.y > uniforms.viewportSize.y) {
    deposit(particle.position.x, particle.size.y);
    particle.spawned = 0;
  }
  if (particle.spawned == 0 || particle.position.y > uniforms.viewportSize.y) {
    if (atomicSub(&simulationCtx.particlesToSpawn, 1) > 0) {
      particle.position.x = rand() * uniforms.viewportSize.x;
      particle.position.y = -100.0;

      let nearCamera = rand() > 0.95;
      let baseDistance = select(6.0, 1.0, nearCamera);
      let distanceVariation = select(3.0, 1.0, nearCamera);
      let distance = baseDistance + rand() * distanceVariation;
      particle.distance = distance;

      let largeFlake = rand() > 0.92;

      let baseSize = select(5.0, 10.0, largeFlake);
      let sizeVariation = select(3.5, 5.0, largeFlake);
      let distanceFactor = (distance / 9.0) * 0.1 + 1.0;
      particle.size = vec2f(baseSize + rand() * sizeVariation) * distanceFactor;

      let vyVariation = select(2.0, particle.size.y, largeFlake);
      particle.velocity = vec2f(-1.5 + rand() * 3.0, rand() * vyVariation * fallScale);

      particle.opacity = 1.0 - distance / 9.0;
      particle.spawned = 1;
      let id = globalInvocationId.x;
      particle.variation = f32(id * 2654435761u) / 4294967296.0;
      particle.depth = f32((id ^ 932567u) * 2654435761u) / 2147483648.0 - 1.0;
      particle.wind = vec3f(0.0);
      particle.response = vec3f(0.0);
      particle.reduction = 0.0;
      particle.reserve = 0.0;
      particle.earned = 0.0;
    }
  }
  if (particle.spawned != 0 && timeDelta > 0.0) {
    for (var i = 0u; i < simulationCtx.steps; i++) {
      particle.velocity.x += wind * timeDelta;
      particle.velocity.y += 0.03 * fallScale * timeDelta;
      advect(&particle, timeDelta * 0.01, i);
      particle.position += particle.velocity * timeDelta;
      if (particle.position.y > uniforms.viewportSize.y) {
        deposit(particle.position.x, particle.size.y);
        particle.spawned = 0;
        break;
      }
    }
  }
  writableParticles[globalInvocationId.x] = particle;
}

// One height per column across the full page width, plus the total at [240].
// Fixed point is 1/32 of a CSS pixel. The cap is the mean depth, not each column:
// a per-column ceiling fills flat, then the slump irons the drift smooth.
const GROUND_COLUMNS : u32 = 240u;
// Mean depth cap, in CSS pixels. Kept inside the footer's existing bottom pad.
const GROUND_CAP : u32 = 100u * 240u * 32u;

@binding(5) @group(0) var<storage, read_write> ground : array<atomic<u32>, 241>;
@binding(6) @group(0) var<storage, read_write> groundProfile : array<u32, 240>;
// Same buffer as groundProfile. The vertex stage can only read storage.
@binding(8) @group(0) var<storage, read> groundHeights : array<u32, 240>;

fn deposit(x : f32, flake : f32) {
  // Flakes that blew off the sides are gone. Clamping them onto the rim builds spikes.
  if (x < 0.0 || x > uniforms.viewportSize.x) { return; }
  if (atomicLoad(&ground[GROUND_COLUMNS]) >= GROUND_CAP) { return; }
  let col = i32(clamp(x / uniforms.viewportSize.x, 0.0, 0.999) * f32(GROUND_COLUMNS));
  let center = 0.035 * flake;
  // A landing at the rim used to drop the half of the kernel that falls off the page,
  // so the sides stayed shorter and the slump turned that into an arc.
  var inRange = 0.0;
  for (var k = -4; k <= 4; k++) {
    let j = col + k;
    if (j < 0 || j >= i32(GROUND_COLUMNS)) { continue; }
    inRange += exp(-f32(k * k) / 5.0);
  }
  if (inRange <= 0.0) { return; }
  let gain = 3.948 / inRange;
  var added = 0u;
  for (var k = -4; k <= 4; k++) {
    let j = col + k;
    if (j < 0 || j >= i32(GROUND_COLUMNS)) { continue; }
    let w = exp(-f32(k * k) / 5.0);
    let q = u32(center * w * gain * 32.0);
    if (q == 0u) { continue; }
    atomicAdd(&ground[u32(j)], q);
    added += q;
  }
  atomicAdd(&ground[GROUND_COLUMNS], added);
}

// Columns creep toward their neighbors, and the whole bank scales back to the cap.
@compute @workgroup_size(1)
fn relaxGround() {
  var sum = 0.0;
  for (var i = 0u; i < GROUND_COLUMNS; i++) {
    sum += f32(atomicLoad(&ground[i]));
  }
  let scale = min(1.0, f32(GROUND_CAP) / max(sum, 1.0));
  var kept = 0u;
  for (var i = 0u; i < GROUND_COLUMNS; i++) {
    let h = f32(atomicLoad(&ground[i]));
    // Hold the end columns level. Dropping the outside neighbor to zero pulls the bank into an arc.
    let li = select(i - 1u, 0u, i == 0u);
    let ri = select(i + 1u, GROUND_COLUMNS - 1u, i + 1u == GROUND_COLUMNS);
    let l = f32(atomicLoad(&ground[li]));
    let r = f32(atomicLoad(&ground[ri]));
    let next = u32(mix(h, (l + r) * 0.5, 0.02) * scale);
    atomicStore(&ground[i], next);
    groundProfile[i] = next;
    kept += next;
  }
  atomicStore(&ground[GROUND_COLUMNS], kept);
}

struct GroundUniforms {
  size : vec2f,
  pxPerCss : f32,
  pad : f32,
  color : vec3f,
}

@binding(7) @group(0) var<uniform> groundUniforms : GroundUniforms;

struct GroundVertexOutput {
  @builtin(position) position : vec4f,
  @location(0) facing : f32,
  // Packed snow ends at packedY. From there to topY the crest is loose flakes.
  @location(1) packedY : f32,
  @location(2) topY : f32,
}

fn flakeHash(p : vec2f) -> f32 {
  return fract(sin(dot(p, vec2f(127.1, 311.7))) * 43758.5453);
}

const GROUND_SUBDIV : u32 = 4u;

fn columnHeight(col : i32) -> f32 {
  let c = clamp(col, 0, i32(GROUND_COLUMNS) - 1);
  return f32(groundHeights[u32(c)]);
}

fn catmull(p0 : f32, p1 : f32, p2 : f32, p3 : f32, t : f32) -> f32 {
  let t2 = t * t;
  let t3 = t2 * t;
  return 0.5 * (
    (2.0 * p1) +
    (-p0 + p2) * t +
    (2.0 * p0 - 5.0 * p1 + 4.0 * p2 - p3) * t2 +
    (-p0 + 3.0 * p1 - 3.0 * p2 + p3) * t3
  );
}

fn catmullSlope(p0 : f32, p1 : f32, p2 : f32, p3 : f32, t : f32) -> f32 {
  let t2 = t * t;
  return 0.5 * (
    (-p0 + p2) +
    (4.0 * p0 - 10.0 * p1 + 8.0 * p2 - 2.0 * p3) * t +
    (-3.0 * p0 + 9.0 * p1 - 9.0 * p2 + 3.0 * p3) * t2
  );
}

@vertex
fn groundVertex(@builtin(vertex_index) vertexIndex : u32) -> GroundVertexOutput {
  let sampleCount = (GROUND_COLUMNS - 1u) * GROUND_SUBDIV + 1u;
  let sample = vertexIndex / 2u;
  let crest = (vertexIndex & 1u) == 1u;
  let span = sample / GROUND_SUBDIV;
  let t = f32(sample % GROUND_SUBDIV) / f32(GROUND_SUBDIV);
  let i = i32(span);
  let p0 = columnHeight(i - 1);
  let p1 = columnHeight(i);
  let p2 = columnHeight(i + 1);
  let p3 = columnHeight(i + 2);
  let height = max(catmull(p0, p1, p2, p3, t), 0.0) / 32.0 * groundUniforms.pxPerCss;
  let columnWidth = groundUniforms.size.x / f32(GROUND_COLUMNS - 1u);
  let slope = catmullSlope(p0, p1, p2, p3, t) / 32.0 * groundUniforms.pxPerCss / columnWidth;
  let x = f32(sample) / f32(sampleCount - 1u) * groundUniforms.size.x;
  let y = select(groundUniforms.size.y, groundUniforms.size.y - height, crest);
  var out : GroundVertexOutput;
  out.position = vec4f(x / groundUniforms.size.x * 2.0 - 1.0, 1.0 - y / groundUniforms.size.y * 2.0, 0.0, 1.0);
  out.facing = inverseSqrt(slope * slope + 1.0);
  out.topY = groundUniforms.size.y - height;
  out.packedY = out.topY + min(14.0 * groundUniforms.pxPerCss, height);
  return out;
}

@fragment
fn groundFragment(in : GroundVertexOutput) -> @location(0) vec4f {
  let grain = flakeHash(floor(in.position.xy));
  let rgb = groundUniforms.color * (0.9 + 0.1 * in.facing) * (0.93 + 0.07 * grain);
  if (in.position.y < in.packedY) {
    let crust = max(in.packedY - in.topY, 1.0);
    let above = in.packedY - in.position.y;
    // Coverage thins toward the top because fewer flakes sit there. Each pixel is on or off.
    let density = 1.0 - above / crust;
    if (flakeHash(floor(in.position.xy)) > density) { discard; }
  }
  let fromCrest = in.position.y - in.topY;
  let crestLit = fromCrest < 6.0 * groundUniforms.pxPerCss;
  let glint = flakeHash(floor(in.position.xy) + vec2f(19.4, 73.1)) > 0.990;
  if (glint) {
    return vec4f(groundUniforms.color * (0.94 + 0.06 * in.facing), 1.0);
  }
  let shade = select(0.94, 1.0, crestLit);
  return vec4f(rgb * shade, 1.0);
}
