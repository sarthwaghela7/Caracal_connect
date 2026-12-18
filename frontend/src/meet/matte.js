/**
 * Turns the segmentation model's coarse 256x256 mask into a clean cut-out of the person at full video size.
 * For every pixel near the edge it looks at the surrounding mask samples and trusts those whose colour matches
 * the pixel, so the cut follows the real outline of hair and shoulders. It also replaces the room's colour that is
 * mixed into edge pixels with nearby person colour, which is what otherwise shows as a light or dark outline.
 */
const VERT = `#version 300 es
out vec2 uv;
void main() { vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2); uv = vec2(p.x, 1. - p.y); gl_Position = vec4(p * 2. - 1., 0, 1); }`

const FRAG = `#version 300 es
precision highp float;
uniform sampler2D frame, mask;
in vec2 uv; out vec4 color;
void main() {
  // explicit mip levels: automatic ones are undefined after the early returns and show up as stray lines
  vec3 here = textureLod(frame, uv, 0.).rgb;
  float wide = textureLod(mask, uv, 3.).a;                       // average over about 8 mask cells
  if (wide < .004) { color = vec4(0); return; }                  // clearly room
  if (wide > .996) { color = vec4(here, 1); return; }            // clearly person
  vec2 cell = 1. / vec2(textureSize(mask, 0));
  float sum = 0., m = 0., fsum = 1e-4; vec3 person = vec3(0);
  for (int y = -3; y <= 3; y++) for (int x = -3; x <= 3; x++) {
    vec2 d = vec2(x, y), at = uv + d * cell;
    vec3 c = textureLod(frame, at, 1.).rgb, e = c - here;
    float a = textureLod(mask, at, 0.).a, near = exp(-dot(d, d) / 7.);
    float w = near * (exp(-dot(e, e) * 70.) + .015);
    sum += w; m += w * a;
    float f = near * smoothstep(.85, 1., a);
    fsum += f; person += f * c;
  }
  float a = smoothstep(.36, .78, m / sum);
  vec3 c = mix(here, person / fsum, (1. - a) * min(1., fsum * 2.));
  color = vec4(c * a, a);
}`

export class Matte {
  /** Throws when WebGL 2 isn't available. */
  constructor(maskSize) {
    this.canvas = document.createElement('canvas')
    const gl = this.gl = this.canvas.getContext('webgl2', { premultipliedAlpha: true, antialias: false, depth: false })
    if (!gl) throw new Error('WebGL 2 is not available')
    const prog = gl.createProgram()
    for (const [type, src] of [[gl.VERTEX_SHADER, VERT], [gl.FRAGMENT_SHADER, FRAG]]) {
      const sh = gl.createShader(type); gl.shaderSource(sh, src); gl.compileShader(sh); gl.attachShader(prog, sh)
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(sh) || 'shader failed')
    }
    gl.linkProgram(prog); gl.useProgram(prog)
    this.textures = ['frame', 'mask'].map((name, unit) => {
      const t = gl.createTexture()
      gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, t)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
      gl.uniform1i(gl.getUniformLocation(prog, name), unit)
      return t
    })
    this.size = maskSize
  }

  get lost() { return this.gl.isContextLost() }

  /** frame: canvas with the picture; mask: RGBA bytes whose alpha says how likely each cell is the person. */
  cut(frame, mask) {
    const { gl, canvas, size } = this
    if (canvas.width !== frame.width || canvas.height !== frame.height) { canvas.width = frame.width; canvas.height = frame.height }
    gl.viewport(0, 0, canvas.width, canvas.height)
    gl.activeTexture(gl.TEXTURE0)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, frame)
    gl.generateMipmap(gl.TEXTURE_2D)
    gl.activeTexture(gl.TEXTURE1)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, size, size, 0, gl.RGBA, gl.UNSIGNED_BYTE, mask)
    gl.generateMipmap(gl.TEXTURE_2D)
    gl.drawArrays(gl.TRIANGLES, 0, 3)
    return canvas
  }

  close() { this.gl.getExtension('WEBGL_lose_context')?.loseContext() }
}
