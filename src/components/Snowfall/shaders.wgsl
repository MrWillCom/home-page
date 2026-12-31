struct Uniforms {
  viewportSize : vec2f,
  color : vec3f,
}

struct Particle {
  position : vec2f,
  size : vec2f,
  velocity : vec2f,
  distance : f32,
  opacity : f32,
  spawned : i32,
  // Slip caused by the cursor's wake. Separate from velocity so a gust can die
  // without undoing the fall.
  wind : vec2f,
}

struct SimulationContext {
  time : f32,
  timeDelta : f32,
  randSeed : f32,
  particlesToSpawn : atomic<i32>,
  fallScale : f32,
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
  let velocity = particle.velocity * 100.0 + particle.wind;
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

struct Wake {
  discCenter : vec2f,
  discVelocity : vec2f,
  discRadius : f32,
  discAmount : f32,
  pad : vec2f,
}

@binding(1) @group(0) var<storage, read_write> writableParticles : array<Particle>;
@binding(2) @group(0) var<storage, read_write> simulationCtx : SimulationContext;
@binding(3) @group(0) var<uniform> wake : Wake;
@binding(4) @group(0) var<storage, read> vortices : array<vec4f, 40>;

// Air velocity in buffer pixels per second. The disc term is a doublet in
// still air; each vortex is a Lamb-Oseen swirl, gamma in z and core radius in w.
fn airAt(pos : vec2f) -> vec2f {
  var air = vec2f(0.0);
  let radius = wake.discRadius * wake.discAmount;
  let speed = length(wake.discVelocity);
  if (radius > 0.5 && speed > 1.0) {
    let d = pos - wake.discCenter;
    let r2 = max(dot(d, d), radius * radius);
    let k = (radius * radius) / max(r2 * r2, 1.0);
    let relative = -wake.discVelocity;
    let p = d.x * d.x - d.y * d.y;
    let q = -2.0 * d.x * d.y;
    air.x -= k * (relative.x * p - relative.y * q);
    air.y += k * (relative.x * q + relative.y * p);
  }

  for (var i = 0u; i < 40u; i++) {
    let vortex = vortices[i];
    if (vortex.z == 0.0) { continue; }
    let d = pos - vortex.xy;
    let r2 = dot(d, d) + 1.0;
    let core = max(vortex.w * vortex.w, 1.0);
    let swirl = (vortex.z / (6.28318530718 * r2)) * (1.0 - exp(-r2 / core));
    air.x -= swirl * d.y;
    air.y += swirl * d.x;
  }
  return air;
}

@compute @workgroup_size(64)
fn updateParticles(@builtin(global_invocation_id) globalInvocationId : vec3u) {
  initRand(globalInvocationId.x, simulationCtx.randSeed);

  let timeDelta = simulationCtx.timeDelta / 10.0;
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
      particle.wind = vec2f(0.0);
    }
  }
  particle.velocity.x += wind * timeDelta;
  particle.velocity.y += 0.03 * fallScale * timeDelta;
  if (particle.spawned != 0) {
    let dt = simulationCtx.timeDelta * 0.001;
    var air = airAt(particle.position);
    // Push only flakes in front of the cursor, along the wind. The same push
    // behind the cursor drags them after it, which reads as suck.
    let speed = length(wake.discVelocity);
    if (speed > 1.0) {
      let dir = wake.discVelocity / speed;
      let ahead = dot(particle.position - wake.discCenter, dir);
      let drop = 1.0 - smoothstep(0.0, 16.0, ahead);
      air -= dir * dot(air, dir) * drop;
      particle.wind -= dir * dot(particle.wind, dir) * drop;
    }
    let delta = air - particle.wind;
    // Take the blast during the pass, or a fast cursor is gone before the flake moves.
    // Letting go is the settle after the dryer has moved on.
    let strengthening = dot(delta, delta) > dot(particle.wind, particle.wind);
    let heft = particle.size.y * 0.03;
    let tau = select(0.45 + heft, 0.02, strengthening);
    let take = 1.0 - exp(-dt / tau);
    particle.wind += delta * take;
    particle.position += particle.wind * dt;
  }
  particle.position += particle.velocity * timeDelta;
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
