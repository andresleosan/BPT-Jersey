/**
 * One jiu-jitsu belt, drawn live: a strip of stitched cotton that follows a path in space.
 *
 * WebGL2 with no library. The page places the path with a handful of knots in CSS pixels (x right,
 * y down, z towards the reader); the scene turns it into a ribbon with thickness, stitching, a rank
 * bar and a soft shadow, and can pass it behind and in front of a photo. It only draws while
 * something moves: scrolling or the pointer gives it energy, the energy dies away, the loop stops.
 */
import { CLOTH_H, CLOTH_LENGTH, CLOTH_W, cloth as weave } from "./belt-cloth";

/** x, y, z of the centre line, then the direction the width of the belt points in. */
export type Knot = readonly [number, number, number, number, number, number];
export type Box = Readonly<{ x: number; y: number; w: number; h: number }>;
export type Layout = Readonly<{ w: number; h: number; subject: Box | null }>;

export type BeltPaint = Readonly<{ cloth: string; bar: string; stripes: number }>;

export type BeltOptions = Readonly<{
  /** Path of the belt for the current size of the stage. */
  knots: (layout: Layout) => readonly Knot[];
  /** Width of the cotton, in CSS pixels. */
  width: (layout: Layout) => number;
  paint: BeltPaint;
  /** The element the belt wraps: its picture (with transparency) or its rounded box hides the back run. */
  subject?: HTMLElement | null;
  cutout?: HTMLImageElement | null;
  radius?: number;
  /** Share of the path the belt covers at rest, and how much more it covers as the stage scrolls by. */
  rest?: number;
  pull?: number;
  still?: boolean;
}>;

const SEGMENTS = 360;
const FLOATS = 15;
const RING = 8;

const vertexSource = `#version 300 es
layout(location=0) in vec3 aPos;
layout(location=1) in vec3 aNormal;
layout(location=2) in vec3 aUv;
layout(location=3) in vec3 aAlong;
layout(location=4) in vec3 aAcross;
uniform vec2 uSize;
uniform vec2 uShift;
uniform float uFlat;
out vec3 vNormal; out vec3 vUv; out vec3 vAlong; out vec3 vAcross; out float vZ;
void main() {
  vNormal = aNormal; vUv = aUv; vAlong = aAlong; vAcross = aAcross; vZ = aPos.z;
  vec3 p = aPos;
  p.xy += uShift * (0.55 + max(p.z, 0.0) / 420.0);
  float w = 1.0 - p.z / 2200.0;
  vec2 c = (p.xy - uSize * 0.5) * 2.0 / uSize;
  gl_Position = vec4(c.x, -c.y, mix(-p.z / 3000.0, 0.95, uFlat) * w, w);
}`;

const fragmentSource = `#version 300 es
precision highp float;
in vec3 vNormal; in vec3 vUv; in vec3 vAlong; in vec3 vAcross; in float vZ;
uniform vec2 uSize; uniform float uRatio; uniform float uShadow;
uniform vec3 uFrom; uniform vec3 uTo; uniform float uFront;
uniform vec3 uBarFrom; uniform vec3 uBarTo; uniform float uStripesFrom; uniform float uStripesTo;
uniform sampler2D uCloth;
uniform sampler2D uCutout; uniform vec4 uBox; uniform float uMode; uniform float uRadius;
out vec4 color;

float covered(vec2 px, float soft) {
  if (uMode < 0.5) return 0.0;
  vec2 q = (px - uBox.xy) / uBox.zw;
  if (uMode < 1.5) {
    if (q.x < 0.0 || q.y < 0.0 || q.x > 1.0 || q.y > 1.0) return 0.0;
    return soft > 0.0 ? textureLod(uCutout, q, soft).a : texture(uCutout, q).a;
  }
  vec2 half_ = uBox.zw * 0.5;
  vec2 d = abs(px - uBox.xy - half_) - half_ + uRadius;
  float dist = length(max(d, 0.0)) + min(max(d.x, d.y), 0.0) - uRadius;
  float feather = 0.6 + soft * 8.0;
  return 1.0 - smoothstep(-feather, feather, dist);
}
void main() {
  vec2 px = vec2(gl_FragCoord.x, uSize.y * uRatio - gl_FragCoord.y) / uRatio;
  float body = covered(px, 0.0);
  float back = 1.0 - smoothstep(-6.0, 6.0, vZ);

  if (uShadow > 0.5) {
    float edge = 1.0 - smoothstep(0.15, 1.0, abs(vUv.x));
    float ends = smoothstep(0.0, 0.9, vUv.y);
    float lift = clamp(vZ / 300.0, -0.6, 1.0);
    float a = edge * ends * mix(0.34, 0.2, lift);
    a *= mix(1.0, 1.0 - body, back);
    a *= mix(1.0, 1.25, body);
    color = vec4(vec3(0.03, 0.02, 0.10) * a, a);
    return;
  }

  float across = vUv.x * 0.5 + 0.5;
  float along = vUv.y;
  vec3 n = normalize(vNormal);

  float turned = 1.0 - smoothstep(-0.35, 0.35, along - uFront);
  vec3 cloth = mix(uFrom, uTo, turned);
  vec3 bar = mix(uBarFrom, uBarTo, turned);
  float stripes = turned > 0.5 ? uStripesTo : uStripesFrom;

  float inBar = smoothstep(0.62, 0.66, along) - smoothstep(3.02, 3.06, along);
  float tape = 0.0;
  for (float i = 0.0; i < 6.0; i++) {
    if (i >= stripes) break;
    float at = 0.92 + i * 0.34;
    tape += smoothstep(at, at + 0.03, along) - smoothstep(at + 0.16, at + 0.19, along);
  }
  vec3 albedo = mix(cloth, bar, inBar);
  albedo = mix(albedo, vec3(0.86, 0.85, 0.83), tape * inBar);

  // The cloth: one woven, stitched tile for every rank. The bar and its tape are smoother sleeves.
  float face = vUv.z < 0.5 ? 1.0 : 0.0;
  float relief = face * mix(mix(1.0, 0.55, inBar), 0.22, tape * inBar);
  vec4 weave = texture(uCloth, vec2(along / ${CLOTH_LENGTH}.0, across));
  vec2 slope = (weave.rg * 255.0 - 128.0) / 127.0;
  vec3 up = normalize(n * sqrt(max(1.0 - dot(slope, slope), 0.04))
    + (normalize(vAlong) * slope.x + normalize(vAcross) * slope.y) * relief);
  float pale = smoothstep(0.25, 0.8, dot(albedo, vec3(0.2126, 0.7152, 0.0722)));
  albedo *= mix(1.0, weave.b * 255.0 / 128.0, relief * (1.0 - 0.55 * pale));
  // The stitching that closes the end of the belt.
  albedo *= 1.0 - 0.3 * face * (1.0 - smoothstep(0.008, 0.022, abs(along - 0.1)));
  albedo *= face > 0.5 ? 1.0 - 0.16 * smoothstep(0.93, 1.0, abs(vUv.x)) : 0.55;

  vec3 light = normalize(vec3(-0.42, -0.62, 0.78));
  float diffuse = clamp(dot(up, light) * 0.95 + 0.07, 0.0, 1.0);
  vec3 sky = mix(vec3(0.16, 0.13, 0.36), vec3(0.42, 0.40, 0.56), n.z * 0.5 + 0.5);
  float sheen = pow(clamp(1.0 - abs(n.z), 0.0, 1.0), 2.5) * 0.10;
  // Loose fibres catch the light: it is what makes the weave show on a black belt.
  float fuzz = weave.a * relief * diffuse * 0.034;
  // Pale cotton is held just under white, or the weave burns out.
  vec3 lit = albedo * (sky + diffuse * vec3(0.92, 0.90, 0.88)) * (1.0 - 0.24 * pale)
    + sheen * vec3(0.5, 0.46, 0.9) + fuzz;

  // The run behind the subject sits in its shade.
  lit *= 1.0 - back * 0.5 * covered(px + vec2(-14.0, -20.0), 5.0);
  lit *= 1.0 - 0.22 * smoothstep(0.0, 320.0, -vZ);

  vec3 srgb = pow(clamp(lit, 0.0, 1.0), vec3(1.0 / 2.2));
  float alpha = mix(1.0, 1.0 - body, back);
  color = vec4(srgb * alpha, alpha);
  // On the soft rim of a cut-out the canvas lies over the photo, and letting the photo through would
  // let the page through with it. So the rim is composed here: the subject over the cotton.
  if (uMode > 0.5 && uMode < 1.5 && back > 0.99 && body > 0.0 && body < 0.98) {
    vec4 rim = texture(uCutout, (px - uBox.xy) / uBox.zw);
    color = vec4(rim.rgb + srgb * (1.0 - rim.a), 1.0);
  }
}`;

function linear(hex: string): [number, number, number] {
  const value = Number.parseInt(hex.slice(1), 16);
  return [value >> 16, (value >> 8) & 255, value & 255].map((part) => (part / 255) ** 2.2) as [
    number,
    number,
    number,
  ];
}

const easeOut = (t: number) => 1 - (1 - t) ** 4;
const clamp01 = (t: number) => Math.min(1, Math.max(0, t));

function compile(gl: WebGL2RenderingContext): WebGLProgram | null {
  const program = gl.createProgram();
  for (const [type, source] of [
    [gl.VERTEX_SHADER, vertexSource],
    [gl.FRAGMENT_SHADER, fragmentSource],
  ] as const) {
    const shader = gl.createShader(type);
    if (!shader) return null;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
  }
  gl.linkProgram(program);
  return gl.getProgramParameter(program, gl.LINK_STATUS) ? program : null;
}

export class BeltScene {
  private readonly gl: WebGL2RenderingContext;
  private readonly program: WebGLProgram;
  private readonly uniforms = new Map<string, WebGLUniformLocation | null>();
  private readonly vertices = new Float32Array(SEGMENTS * RING * FLOATS);
  private readonly count: number;
  private readonly cleanups: (() => void)[] = [];
  private layout: Layout = { w: 1, h: 1, subject: null };
  private knots: readonly Knot[] = [];
  private beltWidth = 80;
  private ratio = 1;
  private frame = 0;
  private last = 0;
  private clock = 0;
  private born = 0;
  private energy = 1;
  private poke = { at: 0, force: 0 };
  private travel = 0;
  private aim = 0;
  private visible = false;
  private from: BeltPaint;
  private to: BeltPaint;
  private turnedAt = -1;
  /** Frames in a row that came late, and how much the picture has been reduced to catch up. */
  private late = 0;
  private quality = 1;
  private asleep = false;

  /** Null when the browser has no WebGL2: the page is complete without the belt. */
  static create(canvas: HTMLCanvasElement, options: BeltOptions): BeltScene | null {
    const gl = canvas.getContext("webgl2", {
      alpha: true,
      antialias: true,
      premultipliedAlpha: true,
      powerPreference: "low-power",
    });
    const program = gl && compile(gl);
    return gl && program ? new BeltScene(canvas, options, gl, program) : null;
  }

  private constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly options: BeltOptions,
    gl: WebGL2RenderingContext,
    program: WebGLProgram,
  ) {
    this.gl = gl;
    this.program = program;
    this.from = this.to = options.paint;
    gl.useProgram(program);

    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, this.vertices.byteLength, gl.DYNAMIC_DRAW);
    [
      [0, 3, 0],
      [1, 3, 3],
      [2, 3, 6],
      [3, 3, 9],
      [4, 3, 12],
    ].forEach(([slot = 0, size = 0, offset = 0]) => {
      gl.enableVertexAttribArray(slot);
      gl.vertexAttribPointer(slot, size, gl.FLOAT, false, FLOATS * 4, offset * 4);
    });
    const index: number[] = [];
    // The face towards the reader comes first in the buffer: the shadow pass draws only that one.
    for (let face = 0; face < 4; face++) {
      for (let i = 0; i < SEGMENTS - 1; i++) {
        const a = i * RING + face * 2;
        const b = a + RING;
        index.push(a, a + 1, b, a + 1, b + 1, b);
      }
    }
    for (const ring of [0, (SEGMENTS - 1) * RING]) {
      index.push(ring, ring + 1, ring + 2, ring + 1, ring + 3, ring + 2);
    }
    this.count = index.length;
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(index), gl.STATIC_DRAW);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    this.loadCloth();
    if (options.cutout) this.loadCutout(options.cutout);

    const resize = new ResizeObserver(() => this.measure());
    resize.observe(canvas);
    if (options.subject) resize.observe(options.subject);
    const seen = new IntersectionObserver(([entry]) => {
      this.visible = Boolean(entry?.isIntersecting);
      if (this.visible) this.wake();
    });
    seen.observe(canvas);
    const onLost = (event: Event) => {
      event.preventDefault();
      canvas.style.visibility = "hidden";
      this.visible = false;
    };
    canvas.addEventListener("webglcontextlost", onLost);
    this.cleanups.push(
      () => resize.disconnect(),
      () => seen.disconnect(),
      () => canvas.removeEventListener("webglcontextlost", onLost),
    );
    this.measure();
    // The photo is still walking in when the scene starts, and a transform tells no observer.
    void Promise.allSettled(options.subject?.getAnimations().map((a) => a.finished) ?? []).then(
      () => this.measure(),
    );
  }

  dispose() {
    cancelAnimationFrame(this.frame);
    this.cleanups.forEach((cleanup) => cleanup());
  }

  /** 0 when the stage is at rest, 1 when it has scrolled a full window: pulls the belt along. */
  scrollTo(progress: number) {
    if (this.asleep) return;
    this.aim = progress;
    this.stir(Math.min(0.5, Math.abs(this.aim - this.travel) * 2.4));
  }

  /** A nudge from the pointer, in stage pixels. */
  touch(x: number, y: number, speed: number) {
    if (this.asleep) return;
    let nearest = Infinity;
    for (let i = 0; i < SEGMENTS; i += 6) {
      const at = i * RING * FLOATS;
      const away = Math.hypot((this.vertices[at] ?? 0) - x, (this.vertices[at + 1] ?? 0) - y);
      if (away < nearest) {
        nearest = away;
        if (away < this.beltWidth * 1.6) this.poke.at = i / SEGMENTS;
      }
    }
    if (nearest > this.beltWidth * 1.6) return;
    this.poke.force = Math.min(1, this.poke.force + speed * 0.012);
    this.wake();
  }

  /** A new rank travels up the belt from its end. */
  turn(paint: BeltPaint) {
    if (paint.cloth === this.to.cloth && paint.stripes === this.to.stripes) return;
    this.from = this.to;
    this.to = paint;
    this.turnedAt = this.options.still || this.asleep ? -1 : this.clock;
    this.stir(0.8);
    this.wake();
  }

  private stir(amount: number) {
    this.energy = Math.min(1, Math.max(this.energy, amount));
    this.wake();
  }

  private wake() {
    if (this.frame || !this.visible) return;
    if (this.asleep) {
      this.draw();
      return;
    }
    this.last = performance.now();
    this.frame = requestAnimationFrame(this.tick);
  }

  /** A slow machine gets a smaller picture, and in the end a still one: the page comes first. */
  private pace(milliseconds: number): boolean {
    this.late = milliseconds > 42 ? this.late + 1 : 0;
    if (this.late < 6) return true;
    this.late = 0;
    if (this.quality > 0.5) {
      this.quality -= 0.25;
      this.measure();
      return true;
    }
    this.asleep = true;
    this.from = this.to;
    this.turnedAt = -1;
    return false;
  }

  private readonly tick = (now: number) => {
    if (!this.pace(now - this.last)) {
      this.frame = 0;
      this.draw();
      return;
    }
    const step = Math.min(0.05, (now - this.last) / 1000);
    this.last = now;
    this.clock += step;
    this.travel += (this.aim - this.travel) * (1 - Math.exp(-step * 7));
    this.energy *= Math.exp(-step * 0.75);
    this.poke.force *= Math.exp(-step * 1.9);
    this.draw();
    const busy =
      !this.options.still &&
      (this.energy > 0.012 ||
        this.poke.force > 0.012 ||
        Math.abs(this.aim - this.travel) > 0.0005 ||
        this.clock - this.born < 2.6 ||
        (this.turnedAt >= 0 && this.clock - this.turnedAt < 2));
    this.frame = busy && this.visible ? requestAnimationFrame(this.tick) : 0;
  };

  /** Reads where the subject is right now, and lays the path of the belt round it. */
  private place(stage: DOMRect) {
    const { options } = this;
    const box = options.subject?.getBoundingClientRect();
    this.layout = {
      w: stage.width,
      h: stage.height,
      subject: box
        ? { x: box.left - stage.left, y: box.top - stage.top, w: box.width, h: box.height }
        : null,
    };
    this.knots = options.knots(this.layout);
    this.beltWidth = options.width(this.layout);
  }

  private measure() {
    const { canvas, gl } = this;
    const stage = canvas.getBoundingClientRect();
    if (!stage.width || !stage.height) return;
    this.place(stage);
    // Sharp up to 2x, within about four million pixels a frame.
    const budget = Math.sqrt(4e6 / (stage.width * stage.height));
    this.ratio = Math.min(2, budget, window.devicePixelRatio || 1) * this.quality;
    canvas.width = Math.round(stage.width * this.ratio);
    canvas.height = Math.round(stage.height * this.ratio);
    gl.viewport(0, 0, canvas.width, canvas.height);
    if (this.visible && !this.frame) this.draw();
  }

  /** Lives on unit 1; unit 0 stays free for the photo. */
  private loadCloth() {
    const { gl } = this;
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
    gl.texImage2D(
      gl.TEXTURE_2D,
      0,
      gl.RGBA,
      CLOTH_W,
      CLOTH_H,
      0,
      gl.RGBA,
      gl.UNSIGNED_BYTE,
      weave(),
    );
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    const sharp = gl.getExtension("EXT_texture_filter_anisotropic");
    if (sharp) gl.texParameterf(gl.TEXTURE_2D, sharp.TEXTURE_MAX_ANISOTROPY_EXT, 8);
    gl.uniform1i(this.uniform("uCloth"), 1);
    gl.activeTexture(gl.TEXTURE0);
  }

  private loadCutout(image: HTMLImageElement) {
    const { gl } = this;
    const texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
    const upload = () => {
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
      gl.generateMipmap(gl.TEXTURE_2D);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      if (this.visible && !this.frame) this.draw();
    };
    image.decode().then(upload, () => undefined);
  }

  /** Centre line and width direction at t (0 to 1) along a uniform cubic B-spline. */
  private at(t: number, out: Float64Array) {
    const { knots } = this;
    const spans = knots.length - 3;
    const x = clamp01(t) * spans;
    const i = Math.min(spans - 1, Math.floor(x));
    const f = x - i;
    const b0 = (1 - f) ** 3 / 6;
    const b1 = (3 * f ** 3 - 6 * f ** 2 + 4) / 6;
    const b2 = (-3 * f ** 3 + 3 * f ** 2 + 3 * f + 1) / 6;
    const b3 = f ** 3 / 6;
    for (let c = 0; c < 6; c++) {
      out[c] =
        b0 * (knots[i]?.[c] ?? 0) +
        b1 * (knots[i + 1]?.[c] ?? 0) +
        b2 * (knots[i + 2]?.[c] ?? 0) +
        b3 * (knots[i + 3]?.[c] ?? 0);
    }
  }

  private build() {
    const { options, vertices, beltWidth } = this;
    const still = options.still || this.asleep;
    const rest = options.rest ?? 1;
    const arrive = still ? 1 : easeOut(clamp01((this.clock - this.born) / 2.2));
    const head = clamp01(rest * arrive + (still ? 0 : this.travel * (options.pull ?? 0)));
    const settle = still ? 0 : (1 - arrive) * 0.9 + this.energy * 0.5;
    const time = this.clock;
    const half = beltWidth / 2;
    const thick = beltWidth * 0.045;
    const a = new Float64Array(6);
    const b = new Float64Array(6);

    // Material length is measured from the free end, so the rank bar always rides on it.
    const lengths = new Float64Array(SEGMENTS);
    let px = 0;
    let py = 0;
    let pz = 0;
    for (let i = 0; i < SEGMENTS; i++) {
      this.at((i / (SEGMENTS - 1)) * head, a);
      if (i) lengths[i] = (lengths[i - 1] ?? 0) + Math.hypot(a[0]! - px, a[1]! - py, a[2]! - pz);
      px = a[0]!;
      py = a[1]!;
      pz = a[2]!;
    }
    const total = lengths[SEGMENTS - 1] ?? 0;
    const front = this.front(total / beltWidth);

    let o = 0;
    for (let i = 0; i < SEGMENTS; i++) {
      const t = (i / (SEGMENTS - 1)) * head;
      this.at(t - 0.002, b);
      const bx = b[0]!;
      const by = b[1]!;
      const bz = b[2]!;
      this.at(t + 0.002, a);
      let tx = a[0]! - bx;
      let ty = a[1]! - by;
      let tz = a[2]! - bz;
      const tl = Math.hypot(tx, ty, tz) || 1;
      tx /= tl;
      ty /= tl;
      tz /= tl;
      this.at(t, a);
      let wx = a[3]!;
      let wy = a[4]!;
      let wz = a[5]!;
      const along = (lengths[i] ?? 0) / beltWidth;
      const fromEnd = total / beltWidth - along;

      // Slack cloth: two standing folds that never leave, plus waves that die with the energy.
      const loose = 1 + 1.6 * Math.exp(-fromEnd * 0.6);
      const poke = this.poke.force * Math.exp(-(((i / SEGMENTS - this.poke.at) * 9) ** 2));
      const pulse = front.live * Math.exp(-(((fromEnd - front.at) / 1.6) ** 2));
      const wave =
        Math.sin(along * 0.9 + 0.7) * 0.05 +
        Math.sin(along * 1.25 - time * 4.2) * 0.2 * settle * loose +
        Math.sin(along * 0.55 - time * 2.6) * 0.26 * settle * loose +
        Math.sin(along * 1.6 - time * 7) * 0.24 * poke +
        pulse * 0.5;
      const roll =
        Math.sin(along * 0.62 + 1.4) * 0.1 +
        Math.sin(along * 0.8 - time * 3.1) * 0.34 * settle * loose +
        Math.sin(along * 1.4 - time * 6) * 0.4 * poke +
        pulse * 0.9;

      // Orthonormal frame: T along, B across (from the knots), N out of the cloth.
      const dot = wx * tx + wy * ty + wz * tz;
      wx -= dot * tx;
      wy -= dot * ty;
      wz -= dot * tz;
      const wl = Math.hypot(wx, wy, wz) || 1;
      wx /= wl;
      wy /= wl;
      wz /= wl;
      let nx = ty * wz - tz * wy;
      let ny = tz * wx - tx * wz;
      let nz = tx * wy - ty * wx;
      const cos = Math.cos(roll);
      const sin = Math.sin(roll);
      const rx = wx * cos + nx * sin;
      const ry = wy * cos + ny * sin;
      const rz = wz * cos + nz * sin;
      nx = nx * cos - wx * sin;
      ny = ny * cos - wy * sin;
      nz = nz * cos - wz * sin;

      const lift = wave * beltWidth;
      const cx = a[0]! + nx * lift;
      const cy = a[1]! + ny * lift;
      const cz = a[2]! + nz * lift;
      const put = (u: number, d: number, fx: number, fy: number, fz: number, face: number) => {
        vertices[o++] = cx + rx * half * u + nx * thick * d;
        vertices[o++] = cy + ry * half * u + ny * thick * d;
        vertices[o++] = cz + rz * half * u + nz * thick * d;
        vertices[o++] = fx;
        vertices[o++] = fy;
        vertices[o++] = fz;
        vertices[o++] = u;
        vertices[o++] = fromEnd;
        vertices[o++] = face;
        // Which way the cloth runs: towards a longer `fromEnd`, and across.
        vertices[o++] = -tx;
        vertices[o++] = -ty;
        vertices[o++] = -tz;
        vertices[o++] = rx;
        vertices[o++] = ry;
        vertices[o++] = rz;
      };
      put(-1, 1, nx, ny, nz, 0);
      put(1, 1, nx, ny, nz, 0);
      put(-1, -1, -nx, -ny, -nz, 0);
      put(1, -1, -nx, -ny, -nz, 0);
      put(-1, 1, -rx, -ry, -rz, 1);
      put(-1, -1, -rx, -ry, -rz, 1);
      put(1, 1, rx, ry, rz, 1);
      put(1, -1, rx, ry, rz, 1);
    }
    return front;
  }

  /** Where the new rank has got to, in belt widths from the free end. */
  private front(length: number): { at: number; live: number } {
    if (this.turnedAt < 0) return { at: length + 10, live: 0 };
    const t = clamp01((this.clock - this.turnedAt) / 1.15);
    if (t >= 1) {
      this.from = this.to;
      this.turnedAt = -1;
      return { at: length + 10, live: 0 };
    }
    const eased = t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2;
    return { at: -2 + eased * (length + 4), live: Math.sin(Math.PI * t) };
  }

  private uniform(name: string) {
    if (!this.uniforms.has(name)) {
      this.uniforms.set(name, this.gl.getUniformLocation(this.program, name));
    }
    return this.uniforms.get(name) ?? null;
  }

  private draw() {
    // The mask has to sit on the photo exactly, also while the photo moves.
    if (this.options.cutout) this.place(this.canvas.getBoundingClientRect());
    const { gl, layout, from, to, options } = this;
    if (this.knots.length < 4 || gl.isContextLost()) return;
    const front = this.build();
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.vertices);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

    const box = layout.subject;
    gl.uniform2f(this.uniform("uSize"), layout.w, layout.h);
    gl.uniform1f(this.uniform("uRatio"), this.ratio);
    gl.uniform3f(this.uniform("uFrom"), ...linear(from.cloth));
    gl.uniform3f(this.uniform("uTo"), ...linear(to.cloth));
    gl.uniform3f(this.uniform("uBarFrom"), ...linear(from.bar));
    gl.uniform3f(this.uniform("uBarTo"), ...linear(to.bar));
    gl.uniform1f(this.uniform("uStripesFrom"), from.stripes);
    gl.uniform1f(this.uniform("uStripesTo"), to.stripes);
    gl.uniform1f(this.uniform("uFront"), front.at);
    gl.uniform1f(this.uniform("uMode"), box ? (options.cutout ? 1 : 2) : 0);
    gl.uniform4f(this.uniform("uBox"), box?.x ?? 0, box?.y ?? 0, box?.w ?? 1, box?.h ?? 1);
    gl.uniform1f(this.uniform("uRadius"), options.radius ?? 0);

    // Shadow first, as a wide soft copy pushed away from the light; then the cotton itself.
    gl.disable(gl.DEPTH_TEST);
    gl.uniform1f(this.uniform("uShadow"), 1);
    gl.uniform1f(this.uniform("uFlat"), 1);
    gl.uniform2f(this.uniform("uShift"), this.beltWidth * 0.2, this.beltWidth * 0.34);
    gl.drawElements(gl.TRIANGLES, (SEGMENTS - 1) * 6, gl.UNSIGNED_SHORT, 0);
    gl.enable(gl.DEPTH_TEST);
    gl.uniform1f(this.uniform("uShadow"), 0);
    gl.uniform1f(this.uniform("uFlat"), 0);
    gl.uniform2f(this.uniform("uShift"), 0, 0);
    gl.drawElements(gl.TRIANGLES, this.count, gl.UNSIGNED_SHORT, 0);
  }
}
