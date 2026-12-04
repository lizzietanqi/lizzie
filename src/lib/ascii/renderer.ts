// Draws a grid of coloured characters. With WebGL2 every character is drawn by the
// GPU in a single pass (a texture of cell colours + glyph numbers, and a glyph
// atlas), so the cost no longer grows with the number of cells. Without WebGL2 it
// falls back to canvas fillText, which is much slower, so the scene uses bigger
// cells there.

export const GLYPHS = " .,:;-=+*#%@~|/\\^vwXo'`_\"()<>&$!?ixl[]{}";
export const GI: Record<string, number> = Object.fromEntries([...GLYPHS].map((c, i) => [c, i]));

export type Renderer = {
  kind: "gl" | "2d";
  /** cw, ch: cell size in device pixels. */
  setup(cols: number, rows: number, cw: number, ch: number): void;
  /** cells: cols*rows*4 bytes: r, g, b, glyph index. */
  /** wash: how bright the backdrop behind the characters is (0..1 of the cell colour).
   *  crisp: 0 = the backdrop is a soft blur that bleeds between cells (a glow, nice at
   *  night), 1 = each cell's own colour, square and sharp (clean by day). */
  draw(cells: Uint8Array, wash?: number, crisp?: number): void;
  dispose(): void;
};

function buildAtlas(cw: number, ch: number) {
  const c = document.createElement("canvas");
  c.width = cw * GLYPHS.length; c.height = ch;
  const x = c.getContext("2d")!;
  x.fillStyle = "#fff";
  x.textBaseline = "middle";
  x.textAlign = "center";
  x.font = `bold ${Math.round(ch * 0.95)}px ui-monospace, Menlo, Consolas, monospace`;
  [...GLYPHS].forEach((g, i) => x.fillText(g, i * cw + cw / 2, ch / 2 + ch * 0.04));
  return c;
}

const VS = `#version 300 es
void main() {
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`;

const FS = `#version 300 es
precision highp float;
uniform sampler2D uCells;   // nearest: exact colour + glyph of each cell
uniform sampler2D uWash;    // same texture, linear: a soft colour wash behind the glyphs
uniform sampler2D uAtlas;
uniform vec2 uCell;
uniform vec2 uGrid;
uniform float uRows;
uniform float uGlyphs;
uniform float uWashK;
uniform float uCrisp;
out vec4 o;
void main() {
  vec2 px = vec2(gl_FragCoord.x, uRows * uCell.y - gl_FragCoord.y);
  vec2 cell = floor(px / uCell);
  vec2 local = (px - cell * uCell) / uCell;
  vec4 c = texelFetch(uCells, ivec2(cell), 0);
  vec3 wash = mix(texture(uWash, (px / uCell) / uGrid).rgb, c.rgb, uCrisp) * uWashK;
  float gi = floor(c.a * 255.0 + 0.5);
  float a = texture(uAtlas, vec2((gi + local.x) / uGlyphs, local.y)).a;
  vec3 col = min(vec3(1.0), pow(c.rgb, vec3(0.7)) * 1.137);
  o = vec4(mix(wash, col, a), 1.0);
}`;

function makeGL(canvas: HTMLCanvasElement): Renderer | null {
  const gl = canvas.getContext("webgl2", { antialias: false, alpha: false, premultipliedAlpha: false, powerPreference: "low-power" });
  if (!gl) return null;
  const sh = (type: number, src: string) => {
    const s = gl.createShader(type)!; gl.shaderSource(s, src); gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) || "shader");
    return s;
  };
  let prog: WebGLProgram;
  try {
    prog = gl.createProgram()!;
    gl.attachShader(prog, sh(gl.VERTEX_SHADER, VS)); gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, FS));
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return null;
  } catch { return null; }
  gl.useProgram(prog);
  const U = (n: string) => gl.getUniformLocation(prog, n);
  const cellTex = gl.createTexture()!, atlasTex = gl.createTexture()!;
  const near = gl.createSampler()!, lin = gl.createSampler()!;
  for (const [s, f] of [[near, gl.NEAREST], [lin, gl.LINEAR]] as const) {
    gl.samplerParameteri(s, gl.TEXTURE_MIN_FILTER, f); gl.samplerParameteri(s, gl.TEXTURE_MAG_FILTER, f);
    gl.samplerParameteri(s, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.samplerParameteri(s, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  }
  gl.uniform1i(U("uCells"), 0); gl.uniform1i(U("uWash"), 1); gl.uniform1i(U("uAtlas"), 2);
  let cols = 0, rows = 0;
  return {
    kind: "gl",
    setup(c, r, cw, ch) {
      cols = c; rows = r;
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, cellTex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, cols, rows, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      gl.bindSampler(0, near);
      gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, cellTex); gl.bindSampler(1, lin);
      gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, atlasTex); gl.bindSampler(2, lin);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, buildAtlas(cw, ch));
      gl.uniform2f(U("uCell"), cw, ch); gl.uniform2f(U("uGrid"), cols, rows);
      gl.uniform1f(U("uRows"), canvas.height / ch); gl.uniform1f(U("uGlyphs"), GLYPHS.length);
    },
    draw(cells, wash = 0.42, crisp = 0) {
      gl.uniform1f(U("uWashK"), wash); gl.uniform1f(U("uCrisp"), crisp);
      gl.activeTexture(gl.TEXTURE0);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, cols, rows, gl.RGBA, gl.UNSIGNED_BYTE, cells);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    },
    dispose() { gl.getExtension("WEBGL_lose_context")?.loseContext(); },
  };
}

function make2D(canvas: HTMLCanvasElement): Renderer {
  const ctx = canvas.getContext("2d")!;
  const wash = document.createElement("canvas"), wx = wash.getContext("2d")!;
  let cols = 0, rows = 0, cw = 8, ch = 12, img: ImageData;
  return {
    kind: "2d",
    setup(c, r, w, h) {
      cols = c; rows = r; cw = w; ch = h;
      wash.width = cols; wash.height = rows; img = wx.createImageData(cols, rows);
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.font = `bold ${Math.round(ch * 0.95)}px ui-monospace, Menlo, Consolas, monospace`;
      ctx.textBaseline = "top";
    },
    draw(cells, washK = 0.42, crisp = 0) {
      const d = img.data;
      for (let i = 0; i < cols * rows; i++) {
        const o = i * 4;
        d[o] = cells[o] * washK; d[o + 1] = cells[o + 1] * washK; d[o + 2] = cells[o + 2] * washK; d[o + 3] = 255;
      }
      wx.putImageData(img, 0, 0);
      ctx.imageSmoothingEnabled = crisp < 0.5;
      ctx.drawImage(wash, 0, 0, canvas.width, canvas.height);
      const f = (v: number) => Math.min(255, 290 * Math.pow(v / 255, 0.7)) | 0;
      for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) {
        const o = (y * cols + x) * 4;
        const g = GLYPHS[cells[o + 3]];
        if (g === " ") continue;
        ctx.fillStyle = `rgb(${f(cells[o])},${f(cells[o + 1])},${f(cells[o + 2])})`;
        ctx.fillText(g, x * cw, y * ch);
      }
    },
    dispose() {},
  };
}

export function createRenderer(canvas: HTMLCanvasElement): Renderer {
  return makeGL(canvas) ?? make2D(canvas);
}
