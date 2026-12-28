import { tr as ui } from './uiLanguage.ts'
import type { ParsedCubeLut } from './cubeLut.ts'
import { runCpuEffectChain, wheelToRgbOffset, type LutRegistry } from './imageCpuPipeline.ts'
import {
  HSL_BANDS,
  normalizeCurve7,
  type AnyEffectNode,
  type BlurParams,
  type ColorBasicParams,
  type ColorWheelsParams,
  type DetailParams,
  type FilmParams,
  type GradientParams,
  type GrainParams,
  type HslParams,
  type LensParams,
  type OpticsParams,
  type ToneCurveParams
} from './imageEffects.ts'
import { tables } from './imageGrade.ts'

/**
 * Native WebGL2 (GLSL ES 3.00) Multi-Pass Ping-Pong FBO GPU Image Engine.
 * - Reusable across both Image Editor and future Video Editor (upload any TexImageSource frame).
 * - True hardware TEXTURE_3D trilinear lookup for Adobe .cube 3D LUTs + TEXTURE_2D for 1D LUTs & curves.
 * - Exact parameter parity with imageCpuPipeline.ts; automatic seamless fallback to CPU when:
 *   (a) WebGL2 is unavailable / disabled, (b) context is lost, (c) image exceeds MAX_TEXTURE_SIZE, or (d) forceCpu is requested.
 * - Explicit GPU resource ownership & clean disposal (textures, FBOs, programs, VAOs, lose_context).
 */

export type RenderBackend = 'webgl2' | 'cpu'

export interface GpuEngineDiagnostics {
  backend: RenderBackend
  maxTextureSize: number
  contextLost: boolean
  lastRenderMs: number
  fallbackReason?: string
}

const VERT_SRC = `#version 300 es
precision highp float;
const vec2 POS[4] = vec2[4](
  vec2(-1.0, -1.0),
  vec2( 1.0, -1.0),
  vec2(-1.0,  1.0),
  vec2( 1.0,  1.0)
);
out vec2 vUv;
void main() {
  vec2 p = POS[gl_VertexID];
  vUv = p * 0.5 + 0.5;
  gl_Position = vec4(p, 0.0, 1.0);
}
`

const COMMON_GLSL = `
float luma709(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }

vec3 rgb2hsl(vec3 c) {
  float mx = max(max(c.r, c.g), c.b);
  float mn = min(min(c.r, c.g), c.b);
  float l = 0.5 * (mx + mn);
  float d = mx - mn;
  if (d < 1e-5) return vec3(0.0, 0.0, l);
  float s = l > 0.5 ? d / max(1e-5, 2.0 - mx - mn) : d / max(1e-5, mx + mn);
  float h = 0.0;
  if (mx == c.r) h = (c.g - c.b) / d + (c.g < c.b ? 6.0 : 0.0);
  else if (mx == c.g) h = (c.b - c.r) / d + 2.0;
  else h = (c.r - c.g) / d + 4.0;
  return vec3(h / 6.0, s, l);
}

float hue2rgb(float p, float q, float t) {
  float tt = fract(t);
  if (tt < 1.0 / 6.0) return p + (q - p) * 6.0 * tt;
  if (tt < 0.5) return q;
  if (tt < 2.0 / 3.0) return p + (q - p) * (2.0 / 3.0 - tt) * 6.0;
  return p;
}

vec3 hsl2rgb(vec3 hsl) {
  if (hsl.y <= 1e-5) return vec3(hsl.z);
  float q = hsl.z < 0.5 ? hsl.z * (1.0 + hsl.y) : hsl.z + hsl.y - hsl.z * hsl.y;
  float p = 2.0 * hsl.z - q;
  return vec3(
    hue2rgb(p, q, hsl.x + 1.0 / 3.0),
    hue2rgb(p, q, hsl.x),
    hue2rgb(p, q, hsl.x - 1.0 / 3.0)
  );
}
`

const FRAG_PASSTHROUGH = `#version 300 es
precision highp float;
uniform sampler2D uTex;
uniform float uFlipY;
in vec2 vUv;
out vec4 fragColor;
void main() {
  vec2 uv = vec2(vUv.x, uFlipY > 0.5 ? 1.0 - vUv.y : vUv.y);
  fragColor = texture(uTex, uv);
}
`

const FRAG_COLOR_BASIC = `#version 300 es
precision highp float;
uniform sampler2D uTex;
uniform float uStrength;
uniform float uExposure, uBrightness, uContrast, uHighlights, uShadows, uWhites, uBlacks;
uniform float uTemp, uTint, uVibrance, uSaturation, uHue;
in vec2 vUv;
out vec4 fragColor;
${COMMON_GLSL}
void main() {
  vec4 src = texture(uTex, vUv);
  if (src.a <= 0.001) { fragColor = src; return; }
  vec3 c = src.rgb * pow(2.0, uExposure) + vec3(uBrightness / 200.0);
  float temp = uTemp / 100.0;
  float tint = uTint / 100.0;
  c *= vec3(1.0 + temp * 0.24 + tint * 0.08, 1.0 - tint * 0.14, 1.0 - temp * 0.24 + tint * 0.08);
  float luma = clamp(luma709(c), 0.0, 1.0);
  float shMask = (1.0 - smoothstep(0.0, 0.55, luma)) * (1.0 - luma);
  float hlMask = smoothstep(0.45, 1.0, luma) * luma;
  float blMask = 1.0 - smoothstep(0.0, 0.28, luma);
  float whMask = smoothstep(0.72, 1.0, luma);
  float toneDelta = (uShadows / 100.0) * shMask * 0.45 + (uHighlights / 100.0) * hlMask * 0.42
                  + (uBlacks / 100.0) * blMask * 0.22 + (uWhites / 100.0) * whMask * 0.22;
  c += vec3(toneDelta);
  c = clamp((c - 0.5) * (1.0 + uContrast / 100.0) + 0.5, 0.0, 1.0);
  if (abs(uHue) > 0.01) {
    vec3 hsl = rgb2hsl(c);
    hsl.x = fract(hsl.x + uHue / 360.0);
    c = hsl2rgb(hsl);
  }
  float curSat = max(max(c.r, c.g), c.b) - min(min(c.r, c.g), c.b);
  float l2 = luma709(c);
  float effSat = max(0.0, (1.0 + uSaturation / 100.0) + (uVibrance / 100.0) * (1.0 - curSat) * 0.85);
  c = clamp(vec3(l2) + (c - vec3(l2)) * effSat, 0.0, 1.0);
  fragColor = vec4(mix(src.rgb, c, uStrength), src.a);
}
`

const FRAG_COLOR_WHEELS = `#version 300 es
precision highp float;
uniform sampler2D uTex;
uniform float uStrength;
uniform vec3 uLiftRgb, uMidRgb, uGainRgb;
uniform vec3 uLuma; // (liftL, midL, gainL)
in vec2 vUv;
out vec4 fragColor;
${COMMON_GLSL}
void main() {
  vec4 src = texture(uTex, vUv);
  if (src.a <= 0.001) { fragColor = src; return; }
  float luma = luma709(src.rgb);
  float wSh = 1.0 - smoothstep(0.0, 0.62, luma);
  float wHl = smoothstep(0.38, 1.0, luma);
  float wMid = max(0.0, 1.0 - abs(luma - 0.5) * 2.0);
  vec3 c = src.rgb * (vec3(1.0) + vec3(uLuma.z) * wHl + uGainRgb * 0.55 * wHl)
         + (vec3(uLuma.x) + uLiftRgb * 0.32) * wSh
         + (vec3(uLuma.y) + uMidRgb * 0.34) * wMid;
  fragColor = vec4(mix(src.rgb, clamp(c, 0.0, 1.0), uStrength), src.a);
}
`

const FRAG_HSL = `#version 300 es
precision highp float;
uniform sampler2D uTex;
uniform float uStrength;
uniform float uCenters[8];
uniform vec3 uBands[8]; // (hue, sat, luma)
uniform float uLumaSat[7];
uniform float uSatSat[7];
uniform int uHasLumaSat;
uniform int uHasSatSat;
in vec2 vUv;
out vec4 fragColor;
${COMMON_GLSL}
float sampleCurve7(float arr[7], float t) {
  float pos = clamp(t, 0.0, 1.0) * 6.0;
  int idx = min(5, int(floor(pos)));
  float frac = pos - float(idx);
  return mix(arr[idx], arr[idx + 1], frac);
}
void main() {
  vec4 src = texture(uTex, vUv);
  if (src.a <= 0.001) { fragColor = src; return; }
  vec3 hsl = rgb2hsl(src.rgb);
  if (hsl.y < 0.015) { fragColor = src; return; }
  vec3 acc = vec3(0.0);
  for (int k = 0; k < 8; k++) {
    float d = abs(hsl.x - uCenters[k]);
    if (d > 0.5) d = 1.0 - d;
    if (d < 0.14) {
      float w = 0.5 * (1.0 + cos((d / 0.14) * 3.14159265));
      acc += uBands[k] * w;
    }
  }
  float sw = smoothstep(0.02, 0.16, hsl.y);
  hsl.x = fract(hsl.x + (acc.x / 100.0) * (32.0 / 360.0) * sw);
  float satMul = 1.0 + (acc.y / 100.0) * sw;
  if (uHasLumaSat != 0) {
    satMul *= max(0.0, 1.0 + (sampleCurve7(uLumaSat, hsl.z) / 100.0) * sw);
  }
  if (uHasSatSat != 0) {
    satMul *= max(0.0, 1.0 + (sampleCurve7(uSatSat, hsl.y) / 100.0) * sw);
  }
  hsl.y = clamp(hsl.y * satMul, 0.0, 1.0);
  hsl.z = clamp(hsl.z + (acc.z / 220.0) * sw * (1.0 - abs(hsl.z - 0.5) * 1.4), 0.0, 1.0);
  vec3 c = hsl2rgb(hsl);
  fragColor = vec4(mix(src.rgb, c, uStrength), src.a);
}
`

const FRAG_LUT_1D = `#version 300 es
precision highp float;
uniform sampler2D uTex;
uniform sampler2D uLut1d;
uniform float uStrength;
uniform vec3 uDomMin;
uniform vec3 uDomMax;
in vec2 vUv;
out vec4 fragColor;
void main() {
  vec4 src = texture(uTex, vUv);
  if (src.a <= 0.001) { fragColor = src; return; }
  vec3 n = clamp((src.rgb - uDomMin) / max(vec3(1e-5), uDomMax - uDomMin), 0.0, 1.0);
  vec3 mapped = vec3(
    texture(uLut1d, vec2(n.r, 0.5)).r,
    texture(uLut1d, vec2(n.g, 0.5)).g,
    texture(uLut1d, vec2(n.b, 0.5)).b
  );
  fragColor = vec4(mix(src.rgb, mapped, uStrength), src.a);
}
`

const FRAG_LUT_3D = `#version 300 es
precision highp float;
uniform sampler2D uTex;
uniform highp sampler3D uLut3d;
uniform float uStrength;
uniform float uLutSize;
uniform vec3 uDomMin;
uniform vec3 uDomMax;
in vec2 vUv;
out vec4 fragColor;
void main() {
  vec4 src = texture(uTex, vUv);
  if (src.a <= 0.001) { fragColor = src; return; }
  vec3 n = clamp((src.rgb - uDomMin) / max(vec3(1e-5), uDomMax - uDomMin), 0.0, 1.0);
  // Half-texel inset matches Adobe .cube exact corner mapping on hardware TEXTURE_3D
  vec3 uvw = (n * (uLutSize - 1.0) + 0.5) / uLutSize;
  vec3 mapped = texture(uLut3d, uvw).rgb;
  fragColor = vec4(mix(src.rgb, mapped, uStrength), src.a);
}
`

const FRAG_BLUR_SEP = `#version 300 es
precision highp float;
uniform sampler2D uTex;
uniform vec2 uDir; // (1/w, 0) or (0, 1/h)
uniform float uRadius;
in vec2 vUv;
out vec4 fragColor;
void main() {
  float r = max(0.5, uRadius);
  int taps = clamp(int(ceil(r)), 1, 24);
  float sigma = max(0.8, r * 0.48);
  vec4 acc = texture(uTex, vUv);
  float wSum = 1.0;
  for (int i = 1; i <= 24; i++) {
    if (i > taps) break;
    float fi = float(i);
    float w = exp(-(fi * fi) / (2.0 * sigma * sigma));
    vec2 off = uDir * fi * (r / float(taps));
    acc += texture(uTex, clamp(vUv + off, vec2(0.0), vec2(1.0))) * w;
    acc += texture(uTex, clamp(vUv - off, vec2(0.0), vec2(1.0))) * w;
    wSum += 2.0 * w;
  }
  fragColor = acc / wSum;
}
`

const FRAG_BLUR_MIX = `#version 300 es
precision highp float;
uniform sampler2D uOrig;
uniform sampler2D uBlur;
uniform float uStrength;
uniform int uMode; // 0=gaussian, 1=tiltShift, 2=radial
uniform vec4 uLine; // (x1, y1, x2, y2)
uniform float uFeather;
uniform float uAspect;
uniform float uInvert;
in vec2 vUv;
out vec4 fragColor;
void main() {
  vec4 orig = texture(uOrig, vUv);
  if (orig.a <= 0.001) { fragColor = orig; return; }
  vec4 bl = texture(uBlur, vUv);
  float mask = 1.0;
  if (uMode == 1 || uMode == 2) {
    // Flip Y to match top-down normalized coordinates (y=0 top)
    vec2 p = vec2(vUv.x, 1.0 - vUv.y);
    vec2 m = 0.5 * (uLine.xy + uLine.zw);
    vec2 v = uLine.zw - uLine.xy;
    float seg = max(0.02, length(v));
    vec2 u = v / seg;
    float dist = uMode == 1 ? abs(dot(p - m, u)) : length(vec2((p.x - m.x) * uAspect, p.y - m.y));
    float halfBand = seg * 0.5;
    mask = smoothstep(halfBand * 0.45, halfBand * 0.45 + max(0.04, uFeather), dist);
    if (uInvert > 0.5) mask = 1.0 - mask;
  }
  fragColor = vec4(mix(orig.rgb, bl.rgb, mask * uStrength), orig.a);
}
`

const FRAG_BLUR_DIR = `#version 300 es
precision highp float;
uniform sampler2D uTex;
uniform vec2 uTexel;
uniform float uRadius;
uniform float uAngleRad;
uniform float uStrength;
in vec2 vUv;
out vec4 fragColor;
void main() {
  vec4 orig = texture(uTex, vUv);
  if (orig.a <= 0.001) { fragColor = orig; return; }
  vec2 dir = vec2(cos(uAngleRad), -sin(uAngleRad)) * uTexel * uRadius;
  vec3 acc = vec3(0.0);
  float wSum = 0.0;
  for (int i = -8; i <= 8; i++) {
    float t = float(i) / 8.0;
    vec4 s = texture(uTex, clamp(vUv + dir * t, vec2(0.0), vec2(1.0)));
    acc += s.rgb * s.a;
    wSum += s.a;
  }
  vec3 res = wSum > 1e-4 ? acc / wSum : orig.rgb;
  fragColor = vec4(mix(orig.rgb, res, uStrength), orig.a);
}
`

const FRAG_DETAIL = `#version 300 es
precision highp float;
uniform sampler2D uOrig;
uniform sampler2D uFine;
uniform sampler2D uCoarse;
uniform float uStrength;
uniform float uClarity, uTexture, uSharpen, uThreshold;
in vec2 vUv;
out vec4 fragColor;
${COMMON_GLSL}
void main() {
  vec4 orig = texture(uOrig, vUv);
  if (orig.a <= 0.001) { fragColor = orig; return; }
  vec3 fine = texture(uFine, vUv).rgb;
  vec3 coarse = texture(uCoarse, vUv).rgb;
  float luma = luma709(orig.rgb);
  float midMask = 4.0 * luma * (1.0 - luma);
  vec3 c = orig.rgb;
  c += (orig.rgb - coarse) * (uClarity / 100.0) * 0.65 * midMask;
  vec3 hi = orig.rgb - fine;
  c += hi * (uTexture / 100.0) * 0.55;
  if (uSharpen > 0.5 && abs(luma709(hi)) > uThreshold / 255.0) {
    c += hi * (uSharpen / 100.0) * 1.15;
  }
  fragColor = vec4(mix(orig.rgb, clamp(c, 0.0, 1.0), uStrength), orig.a);
}
`

const FRAG_LENS = `#version 300 es
precision highp float;
uniform sampler2D uTex;
uniform float uStrength;
uniform float uVigAmount, uVigMid, uVigRound, uVigFeather;
uniform float uDistort, uAutoScale, uAspect;
in vec2 vUv;
out vec4 fragColor;
void main() {
  vec2 uv = vUv;
  if (abs(uDistort) > 0.25) {
    float k = (uDistort / 100.0) * 0.42 * uStrength;
    float sc = uAutoScale > 0.5 ? (k > 0.0 ? 1.0 / (1.0 + k * 0.88) : 1.0 / (1.0 + k * 0.45)) : 1.0;
    vec2 d = (vUv - 0.5) * vec2(uAspect, 1.0) * sc;
    float norm = length(vec2(0.5 * uAspect, 0.5));
    vec2 dn = d / norm;
    float r2 = dot(dn, dn);
    vec2 warped = dn * (1.0 + k * r2) * norm;
    uv = vec2(warped.x / uAspect, warped.y) + 0.5;
    if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) {
      fragColor = vec4(0.0);
      return;
    }
  }
  vec4 src = texture(uTex, uv);
  if (src.a <= 0.001) { fragColor = src; return; }
  vec3 c = src.rgb;
  if (abs(uVigAmount) > 0.25) {
    float amt = (uVigAmount / 100.0) * uStrength;
    float mid = 0.2 + (uVigMid / 100.0) * 0.75;
    float feather = max(0.08, (uVigFeather / 100.0) * 0.78);
    float rnd = max(0.0, uVigRound / 100.0);
    float rx = mix(1.0, uAspect > 1.0 ? uAspect : 1.0, rnd);
    float ry = mix(1.0, uAspect < 1.0 ? 1.0 / uAspect : 1.0, rnd);
    vec2 p = vUv * 2.0 - 1.0;
    float dist = length(vec2(p.x * rx, p.y * ry)) * 0.72;
    float vig = smoothstep(mid - feather * 0.5, mid + feather * 0.85, dist);
    float mul = amt < 0.0 ? max(0.0, 1.0 + amt * vig) : 1.0 + amt * vig * 0.65;
    c = clamp(c * mul, 0.0, 1.0);
  }
  fragColor = vec4(c, src.a);
}
`

const FRAG_HIGHLIGHT_EXTRACT = `#version 300 es
precision highp float;
uniform sampler2D uTex;
uniform float uThreshold;
uniform vec3 uTint;
in vec2 vUv;
out vec4 fragColor;
${COMMON_GLSL}
void main() {
  vec4 src = texture(uTex, vUv);
  if (src.a <= 0.001) { fragColor = vec4(0.0); return; }
  float luma = luma709(src.rgb);
  float w = smoothstep(uThreshold - 0.12, min(1.0, uThreshold + 0.18), luma);
  fragColor = vec4(src.rgb * w * uTint, 1.0);
}
`

const FRAG_OPTICS_MIX = `#version 300 es
precision highp float;
uniform sampler2D uOrig;
uniform sampler2D uDiff;
uniform sampler2D uGlow;
uniform float uStrength;
uniform float uDiffAmt, uGlowAmt, uWarmth;
in vec2 vUv;
out vec4 fragColor;
void main() {
  vec4 orig = texture(uOrig, vUv);
  if (orig.a <= 0.001) { fragColor = orig; return; }
  vec3 c = orig.rgb;
  if (uDiffAmt > 0.5) {
    vec3 d = texture(uDiff, vUv).rgb;
    vec3 screened = 1.0 - (1.0 - c) * (1.0 - d * 0.82);
    c = mix(c, screened, (uDiffAmt / 100.0) * 0.55 * uStrength);
  }
  if (uGlowAmt > 0.5) {
    vec3 g = texture(uGlow, vUv).rgb;
    float w = uWarmth / 100.0;
    vec3 tint = vec3(1.0 + w * 0.35, 1.0 + w * 0.06, 1.0 - w * 0.35);
    vec3 addG = clamp(g * (uGlowAmt / 100.0) * 0.95 * uStrength * tint, 0.0, 1.0);
    c = 1.0 - (1.0 - c) * (1.0 - addG);
  }
  fragColor = vec4(clamp(c, 0.0, 1.0), orig.a);
}
`

const FRAG_GRADIENT = `#version 300 es
precision highp float;
uniform sampler2D uTex;
uniform float uStrength;
uniform vec4 uLine;
uniform float uFalloff, uExposure, uColorAmt;
uniform vec3 uColorRgb;
uniform int uBlendMode; // 0=normal, 1=softLight, 2=screen, 3=multiply
in vec2 vUv;
out vec4 fragColor;
void main() {
  vec4 src = texture(uTex, vUv);
  if (src.a <= 0.001) { fragColor = src; return; }
  vec2 p = vec2(vUv.x, 1.0 - vUv.y);
  vec2 v = uLine.zw - uLine.xy;
  float len2 = max(1e-4, dot(v, v));
  float proj = dot(p - uLine.xy, v) / len2;
  float rawT = clamp(1.0 - proj, 0.0, 1.0);
  float mask = pow(rawT, 1.0 / (max(0.15, uFalloff) * 1.5));
  if (mask <= 1e-4) { fragColor = src; return; }
  vec3 c = clamp(mix(src.rgb, src.rgb * pow(2.0, uExposure), mask * uStrength), 0.0, 1.0);
  float cm = mask * (uColorAmt / 100.0) * uStrength;
  if (cm > 1e-4) {
    vec3 b = uColorRgb;
    if (uBlendMode == 1) {
      vec3 lo = 2.0 * c * uColorRgb + c * c * (1.0 - 2.0 * uColorRgb);
      vec3 hi = 2.0 * c * (1.0 - uColorRgb) + sqrt(max(c, vec3(0.0))) * (2.0 * uColorRgb - 1.0);
      b = mix(lo, hi, step(vec3(0.5), c));
    } else if (uBlendMode == 2) {
      b = 1.0 - (1.0 - c) * (1.0 - uColorRgb);
    } else if (uBlendMode == 3) {
      b = c * uColorRgb;
    }
    c = clamp(mix(c, b, cm), 0.0, 1.0);
  }
  fragColor = vec4(c, src.a);
}
`

const FRAG_FILM = `#version 300 es
precision highp float;
uniform sampler2D uTex;
uniform sampler2D uHalation;
uniform float uStrength;
uniform int uProfile; // 0..5
uniform float uExposure, uTemp, uTint, uContrast, uSaturation, uVintage, uHalAmt;
in vec2 vUv;
out vec4 fragColor;
${COMMON_GLSL}
vec3 filmCurve(vec3 x, float contrast, float vintage) {
  vec3 c = clamp((x - 0.5) * contrast + 0.5, 0.0, 1.0);
  vec3 s = c * c * (3.0 - 2.0 * c);
  return mix(c, s, 0.26 + vintage * 0.24);
}
void main() {
  vec4 src = texture(uTex, vUv);
  if (src.a <= 0.001) { fragColor = src; return; }
  float temp = uTemp / 100.0;
  float tint = uTint / 100.0;
  float contrast = 1.0 + uContrast / 115.0;
  float sat = 1.0 + uSaturation / 100.0;
  float v = uVintage / 100.0;
  vec3 c = src.rgb * pow(2.0, uExposure) * vec3(1.0 + temp * 0.22 + tint * 0.07, 1.0 - tint * 0.12, 1.0 - temp * 0.22 + tint * 0.07);
  c = filmCurve(c, contrast, v);
  float luma = luma709(c);
  if (uProfile == 0) {
    c = clamp(vec3(c.r * 1.04 + 0.018 * luma, c.g + 0.008 * (1.0 - luma), c.b * 0.94 + 0.036 * (1.0 - luma)), 0.0, 1.0);
  } else if (uProfile == 1) {
    c = clamp(vec3(c.r * 0.94 + 0.015 * luma, c.g * 1.02 + 0.022 * (1.0 - luma), c.b * 1.06 + 0.032 * (1.0 - luma)), 0.0, 1.0);
  } else if (uProfile == 2) {
    c = clamp(vec3(c.r * 1.02 + 0.008, c.g * 1.01 + 0.004, c.b * 0.98 + 0.006 * (1.0 - luma)), 0.0, 1.0);
  } else if (uProfile == 3) {
    float lift = 0.065 + v * 0.055;
    c = clamp(vec3(lift + c.r * (0.91 - lift) + 0.014, lift + c.g * (0.90 - lift) + 0.008, lift + c.b * (0.89 - lift) + 0.018), 0.0, 1.0);
  } else if (uProfile == 4) {
    float mono = clamp(0.32 * c.r + 0.58 * c.g + 0.10 * c.b, 0.0, 1.0);
    c = vec3(clamp((mono - 0.5) * 1.24 + 0.5, 0.0, 1.0));
  } else {
    c = clamp(vec3(c.r * 1.03 + 0.012, c.g * 0.995 + 0.008, c.b * 0.97 + 0.015 * (1.0 - luma)), 0.0, 1.0);
  }
  if (v > 0.01 && uProfile != 3) {
    float toe = v * 0.055;
    c = mix(c, vec3(toe, toe, toe * 1.15) + c * (1.0 - toe * 1.4), 0.85);
  }
  if (uProfile != 4) {
    float l2 = luma709(c);
    c = clamp(vec3(l2) + (c - vec3(l2)) * sat, 0.0, 1.0);
  }
  if (uHalAmt > 0.001 && uProfile != 4) {
    c = clamp(c + texture(uHalation, vUv).rgb * uHalAmt, 0.0, 1.0);
  }
  fragColor = vec4(mix(src.rgb, c, uStrength), src.a);
}
`

const FRAG_GRAIN = `#version 300 es
precision highp float;
uniform sampler2D uTex;
uniform sampler2D uBlur1;
uniform float uStrength;
uniform vec2 uSize;
uniform float uSeed, uAmount, uGrainSize, uRoughness, uMono, uSharpen;
uniform vec3 uRgbAmt, uRgbSize, uTonality; // (shadows, midtones, highlights)
in vec2 vUv;
out vec4 fragColor;
${COMMON_GLSL}
float hash21(vec2 p, float seed) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031 + seed * 0.000137);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z) * 2.0 - 1.0;
}
float sampleGrain(vec2 px, float scale, float rough, float seed) {
  vec2 g = px / max(0.4, scale);
  vec2 i = floor(g);
  vec2 f = fract(g);
  vec2 u = f * f * (3.0 - 2.0 * f);
  float n00 = hash21(i, seed);
  float n10 = hash21(i + vec2(1.0, 0.0), seed);
  float n01 = hash21(i + vec2(0.0, 1.0), seed);
  float n11 = hash21(i + vec2(1.0, 1.0), seed);
  float smoothN = mix(mix(n00, n10, u.x), mix(n01, n11, u.x), u.y);
  float fineN = hash21(floor(g * 1.9), seed + 97.0);
  return mix(smoothN, fineN, clamp(rough / 100.0, 0.0, 1.0) * 0.55);
}
void main() {
  vec4 src = texture(uTex, vUv);
  if (src.a <= 0.001) { fragColor = src; return; }
  vec3 c = src.rgb;
  if (uSharpen > 0.5) {
    vec3 b1 = texture(uBlur1, vUv).rgb;
    c = clamp(c + (c - b1) * (uSharpen / 100.0) * 0.65 * uStrength, 0.0, 1.0);
  }
  if (uAmount > 0.1) {
    float master = (uAmount / 100.0) * 0.24 * uStrength;
    float luma = luma709(c);
    float shMask = 1.0 - smoothstep(0.0, 0.45, luma);
    float hlMask = smoothstep(0.55, 1.0, luma);
    float midMask = max(0.0, 1.0 - shMask - hlMask);
    float lw = shMask * uTonality.x + midMask * uTonality.y + hlMask * uTonality.z;
    vec2 px = vUv * uSize;
    float baseScale = max(0.5, uGrainSize) * max(0.75, max(uSize.x, uSize.y) / 1100.0);
    if (uMono > 0.5) {
      float n = sampleGrain(px, baseScale, uRoughness, uSeed) * master * lw;
      c = clamp(c + vec3(n), 0.0, 1.0);
    } else {
      vec3 sc = baseScale * uRgbSize;
      vec3 amp = master * uRgbAmt * lw;
      vec3 n = vec3(
        sampleGrain(px, sc.r, uRoughness, uSeed + 11.0),
        sampleGrain(px, sc.g, uRoughness, uSeed + 37.0),
        sampleGrain(px, sc.b, uRoughness, uSeed + 71.0)
      );
      c = clamp(c + n * amp, 0.0, 1.0);
    }
  }
  fragColor = vec4(c, src.a);
}
`

const FILM_PROFILE_INDEX: Record<FilmParams['profile'], number> = {
  irWarmNegative: 0,
  irCoolTungsten: 1,
  irDaylightPrint: 2,
  irFadedMatte: 3,
  irHighContrastBw: 4,
  irSoftPortrait: 5
}

const GRAD_BLEND_INDEX: Record<GradientParams['blendMode'], number> = {
  normal: 0,
  softLight: 1,
  screen: 2,
  multiply: 3
}

interface FboSlot {
  fbo: WebGLFramebuffer
  tex: WebGLTexture
}

interface CachedLutTex {
  kind: '1d' | '3d'
  size: number
  tex: WebGLTexture
}

export class ImageGpuEngine {
  private glCanvas: HTMLCanvasElement | null = null
  private gl: WebGL2RenderingContext | null = null
  private vao: WebGLVertexArrayObject | null = null
  private programs = new Map<string, WebGLProgram>()
  private fbos: FboSlot[] = []
  private fboW = 0
  private fboH = 0
  private srcTex: WebGLTexture | null = null
  private curveTex: WebGLTexture | null = null
  private lutCache = new Map<string, CachedLutTex>()
  private contextLost = false
  private maxTextureSize = 0
  private fallbackReason?: string
  private lastBackend: RenderBackend = 'cpu'
  private lastRenderMs = 0

  private onLost = (e: Event) => {
    e.preventDefault()
    this.contextLost = true
    this.fallbackReason = ui("WebGL2 上下文丢失，已自动切至 CPU 渲染")
  }
  private onRestored = () => {
    this.contextLost = false
    this.fallbackReason = undefined
    this.releaseGpuObjects()
    this.initGlResources()
  }

  constructor() {
    this.initContext()
  }

  private initContext() {
    if (typeof document === 'undefined') {
      this.fallbackReason = ui("无浏览器 DOM 环境")
      return
    }
    try {
      const canvas = document.createElement('canvas')
      const gl = canvas.getContext('webgl2', {
        alpha: true,
        premultipliedAlpha: false,
        antialias: false,
        preserveDrawingBuffer: true,
        powerPreference: 'high-performance'
      })
      if (!gl) {
        this.fallbackReason = ui("WebGL2 不可用，已启用 CPU 同算子回退")
        return
      }
      this.glCanvas = canvas
      this.gl = gl
      this.maxTextureSize = gl.getParameter(gl.MAX_TEXTURE_SIZE) || 4096
      canvas.addEventListener('webglcontextlost', this.onLost)
      canvas.addEventListener('webglcontextrestored', this.onRestored)
      this.initGlResources()
    } catch (err) {
      this.fallbackReason = ui("WebGL2 初始化回退：{}", (err as Error).message)
      this.gl = null
    }
  }

  private compileProgram(key: string, fragSrc: string): WebGLProgram | null {
    const gl = this.gl
    if (!gl) return null
    const existing = this.programs.get(key)
    if (existing) return existing
    const vs = gl.createShader(gl.VERTEX_SHADER)
    const fs = gl.createShader(gl.FRAGMENT_SHADER)
    if (!vs || !fs) return null
    gl.shaderSource(vs, VERT_SRC)
    gl.compileShader(vs)
    if (!gl.getShaderParameter(vs, gl.COMPILE_STATUS)) {
      gl.deleteShader(vs); gl.deleteShader(fs)
      throw new Error(`VS compile error (${key}): ${gl.getShaderInfoLog(vs)}`)
    }
    gl.shaderSource(fs, fragSrc)
    gl.compileShader(fs)
    if (!gl.getShaderParameter(fs, gl.COMPILE_STATUS)) {
      const log = gl.getShaderInfoLog(fs)
      gl.deleteShader(vs); gl.deleteShader(fs)
      throw new Error(`FS compile error (${key}): ${log}`)
    }
    const prog = gl.createProgram()
    if (!prog) return null
    gl.attachShader(prog, vs)
    gl.attachShader(prog, fs)
    gl.linkProgram(prog)
    gl.deleteShader(vs)
    gl.deleteShader(fs)
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      const log = gl.getProgramInfoLog(prog)
      gl.deleteProgram(prog)
      throw new Error(`Program link error (${key}): ${log}`)
    }
    this.programs.set(key, prog)
    return prog
  }

  private initGlResources() {
    const gl = this.gl
    if (!gl || gl.isContextLost()) return
    this.vao = gl.createVertexArray()
    this.srcTex = this.createTex2D()
    this.curveTex = this.createTex2D()
    // Pre-compile lightweight passthrough so readiness is verified upfront
    this.compileProgram('pass', FRAG_PASSTHROUGH)
    this.lastBackend = 'webgl2'
  }

  private createTex2D(): WebGLTexture {
    const gl = this.gl!
    const tex = gl.createTexture()!
    gl.bindTexture(gl.TEXTURE_2D, tex)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
    return tex
  }

  private ensureFbos(width: number, height: number, count = 5) {
    const gl = this.gl!
    if (this.fboW === width && this.fboH === height && this.fbos.length >= count) return
    if (this.fboW !== width || this.fboH !== height) {
      for (const slot of this.fbos) {
        gl.deleteFramebuffer(slot.fbo)
        gl.deleteTexture(slot.tex)
      }
      this.fbos = []
      this.fboW = width
      this.fboH = height
    }
    for (let i = this.fbos.length; i < count; i++) {
      const tex = this.createTex2D()
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null)
      const fbo = gl.createFramebuffer()!
      gl.bindFramebuffer(gl.FRAMEBUFFER, fbo)
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0)
      this.fbos.push({ fbo, tex })
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null)
  }

  private getOrUploadLut(lutId: string, lut: ParsedCubeLut): CachedLutTex | null {
    const gl = this.gl
    if (!gl) return null
    const cached = this.lutCache.get(lutId)
    if (cached && cached.kind === lut.kind && cached.size === lut.size) return cached
    if (cached) {
      gl.deleteTexture(cached.tex)
      this.lutCache.delete(lutId)
    }
    const tex = gl.createTexture()!
    if (lut.kind === '3d') {
      gl.bindTexture(gl.TEXTURE_3D, tex)
      gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
      gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
      gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
      gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
      gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_R, gl.CLAMP_TO_EDGE)
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 0)
      gl.texImage3D(
        gl.TEXTURE_3D, 0, gl.RGBA8,
        lut.size, lut.size, lut.size, 0,
        gl.RGBA, gl.UNSIGNED_BYTE, lut.rgba8
      )
    } else {
      gl.bindTexture(gl.TEXTURE_2D, tex)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 0)
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, lut.size, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, lut.rgba8)
    }
    // Bound cache to 16 LUTs so GPU memory stays strictly capped
    if (this.lutCache.size >= 16) {
      const oldestKey = this.lutCache.keys().next().value
      if (oldestKey) {
        const old = this.lutCache.get(oldestKey)
        if (old) gl.deleteTexture(old.tex)
        this.lutCache.delete(oldestKey)
      }
    }
    const entry: CachedLutTex = { kind: lut.kind, size: lut.size, tex }
    this.lutCache.set(lutId, entry)
    return entry
  }

  private drawQuad(targetFbo: WebGLFramebuffer | null, w: number, h: number) {
    const gl = this.gl!
    gl.bindFramebuffer(gl.FRAMEBUFFER, targetFbo)
    gl.viewport(0, 0, w, h)
    gl.bindVertexArray(this.vao)
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4)
  }

  private runSeparableBlur(inputTex: WebGLTexture, tmpSlot: FboSlot, outSlot: FboSlot, w: number, h: number, radius: number) {
    const gl = this.gl!
    const prog = this.compileProgram('blurSep', FRAG_BLUR_SEP)!
    gl.useProgram(prog)
    gl.uniform1f(gl.getUniformLocation(prog, 'uRadius'), Math.max(0.5, radius))

    gl.activeTexture(gl.TEXTURE0)
    gl.bindTexture(gl.TEXTURE_2D, inputTex)
    gl.uniform1i(gl.getUniformLocation(prog, 'uTex'), 0)
    gl.uniform2f(gl.getUniformLocation(prog, 'uDir'), 1 / w, 0)
    this.drawQuad(tmpSlot.fbo, w, h)

    gl.bindTexture(gl.TEXTURE_2D, tmpSlot.tex)
    gl.uniform2f(gl.getUniformLocation(prog, 'uDir'), 0, 1 / h)
    this.drawQuad(outSlot.fbo, w, h)
  }

  public getDiagnostics(): GpuEngineDiagnostics {
    return {
      backend: this.lastBackend,
      maxTextureSize: this.maxTextureSize,
      contextLost: this.contextLost,
      lastRenderMs: this.lastRenderMs,
      fallbackReason: this.fallbackReason
    }
  }

  /**
   * Render ordered effect chain from baseCanvas onto targetCanvas (same dimensions).
   * Guarantees identical visual pipeline for live preview, preset thumbnails, and full-res PNG export.
   */
  public render(
    baseCanvas: HTMLCanvasElement,
    targetCanvas: HTMLCanvasElement,
    effects: readonly AnyEffectNode[],
    lutRegistry?: LutRegistry,
    options?: { forceCpu?: boolean }
  ): RenderBackend {
    const t0 = performance.now()
    const w = baseCanvas.width
    const h = baseCanvas.height
    const active = effects.filter(e => e.enabled && e.strength > 0)

    if (targetCanvas.width !== w || targetCanvas.height !== h) {
      targetCanvas.width = w
      targetCanvas.height = h
    }

    if (!active.length) {
      if (targetCanvas !== baseCanvas) {
        const ctx = targetCanvas.getContext('2d')!
        ctx.clearRect(0, 0, w, h)
        ctx.drawImage(baseCanvas, 0, 0)
      }
      this.lastBackend = this.gl && !this.contextLost && !options?.forceCpu ? 'webgl2' : 'cpu'
      this.lastRenderMs = performance.now() - t0
      return this.lastBackend
    }

    const canUseGpu =
      !options?.forceCpu &&
      !!this.gl &&
      !!this.glCanvas &&
      !this.contextLost &&
      !this.gl.isContextLost() &&
      w <= this.maxTextureSize &&
      h <= this.maxTextureSize

    if (canUseGpu) {
      try {
        this.renderWebGL2(baseCanvas, targetCanvas, active, lutRegistry)
        this.lastBackend = 'webgl2'
        this.lastRenderMs = performance.now() - t0
        return 'webgl2'
      } catch (err) {
        this.fallbackReason = ui("WebGL2 执行异常已回退 CPU：{}", (err as Error).message)
      }
    }

    // Exact CPU fallback (never drops effects silently!)
    const baseCtx = baseCanvas.getContext('2d')!
    const img = baseCtx.getImageData(0, 0, w, h)
    const processed = runCpuEffectChain(img.data, w, h, active, lutRegistry)
    const targetCtx = targetCanvas.getContext('2d')!
    const outImg = new ImageData(new Uint8ClampedArray(processed.buffer as ArrayBuffer), w, h)
    targetCtx.putImageData(outImg, 0, 0)
    this.lastBackend = 'cpu'
    this.lastRenderMs = performance.now() - t0
    return 'cpu'
  }

  private renderWebGL2(
    baseCanvas: HTMLCanvasElement,
    targetCanvas: HTMLCanvasElement,
    active: readonly AnyEffectNode[],
    lutRegistry?: LutRegistry
  ) {
    const gl = this.gl!
    const glCanvas = this.glCanvas!
    const w = baseCanvas.width
    const h = baseCanvas.height

    if (glCanvas.width !== w || glCanvas.height !== h) {
      glCanvas.width = w
      glCanvas.height = h
    }
    this.ensureFbos(w, h, 5)

    // Upload source canvas to srcTex (flip Y on upload so texture space is upright)
    gl.activeTexture(gl.TEXTURE0)
    gl.bindTexture(gl.TEXTURE_2D, this.srcTex!)
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 1)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, baseCanvas)
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 0)

    // Ping-pong uses fbos[0] and fbos[1]; scratch passes use fbos[2] and fbos[3]
    let readTex: WebGLTexture = this.srcTex!
    let writeIdx = 0
    const nextWrite = () => {
      const slot = this.fbos[writeIdx]
      writeIdx = 1 - writeIdx
      return slot
    }
    const scratchA = this.fbos[2]
    const scratchB = this.fbos[3]
    const scaleFactor = Math.max(0.6, Math.max(w, h) / 1000)

    for (const node of active) {
      const s = Math.max(0, Math.min(1, node.strength / 100))
      if (node.type === 'colorBasic') {
        const p = node.params as ColorBasicParams
        const prog = this.compileProgram('colorBasic', FRAG_COLOR_BASIC)!
        gl.useProgram(prog)
        gl.activeTexture(gl.TEXTURE0)
        gl.bindTexture(gl.TEXTURE_2D, readTex)
        gl.uniform1i(gl.getUniformLocation(prog, 'uTex'), 0)
        gl.uniform1f(gl.getUniformLocation(prog, 'uStrength'), s)
        gl.uniform1f(gl.getUniformLocation(prog, 'uExposure'), p.exposure)
        gl.uniform1f(gl.getUniformLocation(prog, 'uBrightness'), p.brightness)
        gl.uniform1f(gl.getUniformLocation(prog, 'uContrast'), p.contrast)
        gl.uniform1f(gl.getUniformLocation(prog, 'uHighlights'), p.highlights)
        gl.uniform1f(gl.getUniformLocation(prog, 'uShadows'), p.shadows)
        gl.uniform1f(gl.getUniformLocation(prog, 'uWhites'), p.whites)
        gl.uniform1f(gl.getUniformLocation(prog, 'uBlacks'), p.blacks)
        gl.uniform1f(gl.getUniformLocation(prog, 'uTemp'), p.temperature)
        gl.uniform1f(gl.getUniformLocation(prog, 'uTint'), p.tint)
        gl.uniform1f(gl.getUniformLocation(prog, 'uVibrance'), p.vibrance)
        gl.uniform1f(gl.getUniformLocation(prog, 'uSaturation'), p.saturation)
        gl.uniform1f(gl.getUniformLocation(prog, 'uHue'), p.hue)
        const dst = nextWrite()
        this.drawQuad(dst.fbo, w, h)
        readTex = dst.tex
      } else if (node.type === 'colorWheels') {
        const p = node.params as ColorWheelsParams
        const prog = this.compileProgram('colorWheels', FRAG_COLOR_WHEELS)!
        gl.useProgram(prog)
        gl.activeTexture(gl.TEXTURE0)
        gl.bindTexture(gl.TEXTURE_2D, readTex)
        gl.uniform1i(gl.getUniformLocation(prog, 'uTex'), 0)
        gl.uniform1f(gl.getUniformLocation(prog, 'uStrength'), s)
        const [lr, lg, lb] = wheelToRgbOffset(p.shadows.x, p.shadows.y)
        const [mr, mg, mb] = wheelToRgbOffset(p.midtones.x, p.midtones.y)
        const [hr, hg, hb] = wheelToRgbOffset(p.highlights.x, p.highlights.y)
        gl.uniform3f(gl.getUniformLocation(prog, 'uLiftRgb'), lr, lg, lb)
        gl.uniform3f(gl.getUniformLocation(prog, 'uMidRgb'), mr, mg, mb)
        gl.uniform3f(gl.getUniformLocation(prog, 'uGainRgb'), hr, hg, hb)
        gl.uniform3f(gl.getUniformLocation(prog, 'uLuma'), p.shadows.luma / 220, p.midtones.luma / 220, p.highlights.luma / 160)
        const dst = nextWrite()
        this.drawQuad(dst.fbo, w, h)
        readTex = dst.tex
      } else if (node.type === 'hsl') {
        const p = node.params as HslParams
        const prog = this.compileProgram('hsl', FRAG_HSL)!
        gl.useProgram(prog)
        gl.activeTexture(gl.TEXTURE0)
        gl.bindTexture(gl.TEXTURE_2D, readTex)
        gl.uniform1i(gl.getUniformLocation(prog, 'uTex'), 0)
        gl.uniform1f(gl.getUniformLocation(prog, 'uStrength'), s)
        const centers = new Float32Array(HSL_BANDS.map(b => b.centerDeg / 360))
        const bands = new Float32Array(24)
        HSL_BANDS.forEach((b, idx) => {
          bands[idx * 3] = p[b.key].hue
          bands[idx * 3 + 1] = p[b.key].saturation
          bands[idx * 3 + 2] = p[b.key].luminance
        })
        const lumaSat = normalizeCurve7(p.lumaSat)
        const satSat = normalizeCurve7(p.satSat)
        gl.uniform1fv(gl.getUniformLocation(prog, 'uCenters'), centers)
        gl.uniform3fv(gl.getUniformLocation(prog, 'uBands'), bands)
        gl.uniform1fv(gl.getUniformLocation(prog, 'uLumaSat'), new Float32Array(lumaSat))
        gl.uniform1fv(gl.getUniformLocation(prog, 'uSatSat'), new Float32Array(satSat))
        gl.uniform1i(gl.getUniformLocation(prog, 'uHasLumaSat'), lumaSat.some(v => v !== 0) ? 1 : 0)
        gl.uniform1i(gl.getUniformLocation(prog, 'uHasSatSat'), satSat.some(v => v !== 0) ? 1 : 0)
        const dst = nextWrite()
        this.drawQuad(dst.fbo, w, h)
        readTex = dst.tex
      } else if (node.type === 'toneCurve') {
        const p = node.params as ToneCurveParams
        const lut = tables(p.grade)
        if (!lut) continue
        const rgba = new Uint8Array(256 * 4)
        for (let i = 0; i < 256; i++) {
          rgba[i * 4] = lut[0][i]
          rgba[i * 4 + 1] = lut[1][i]
          rgba[i * 4 + 2] = lut[2][i]
          rgba[i * 4 + 3] = 255
        }
        gl.activeTexture(gl.TEXTURE1)
        gl.bindTexture(gl.TEXTURE_2D, this.curveTex!)
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 256, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, rgba)

        const prog = this.compileProgram('lut1d', FRAG_LUT_1D)!
        gl.useProgram(prog)
        gl.activeTexture(gl.TEXTURE0)
        gl.bindTexture(gl.TEXTURE_2D, readTex)
        gl.uniform1i(gl.getUniformLocation(prog, 'uTex'), 0)
        gl.uniform1i(gl.getUniformLocation(prog, 'uLut1d'), 1)
        gl.uniform1f(gl.getUniformLocation(prog, 'uStrength'), s)
        gl.uniform3f(gl.getUniformLocation(prog, 'uDomMin'), 0, 0, 0)
        gl.uniform3f(gl.getUniformLocation(prog, 'uDomMax'), 1, 1, 1)
        const dst = nextWrite()
        this.drawQuad(dst.fbo, w, h)
        readTex = dst.tex
      } else if (node.type === 'lut') {
        const lut = node.params.lutId && lutRegistry ? lutRegistry.get(node.params.lutId) : undefined
        if (!lut) continue
        const uploaded = this.getOrUploadLut(node.params.lutId, lut)
        if (!uploaded) continue
        if (uploaded.kind === '3d') {
          const prog = this.compileProgram('lut3d', FRAG_LUT_3D)!
          gl.useProgram(prog)
          gl.activeTexture(gl.TEXTURE0)
          gl.bindTexture(gl.TEXTURE_2D, readTex)
          gl.activeTexture(gl.TEXTURE1)
          gl.bindTexture(gl.TEXTURE_3D, uploaded.tex)
          gl.uniform1i(gl.getUniformLocation(prog, 'uTex'), 0)
          gl.uniform1i(gl.getUniformLocation(prog, 'uLut3d'), 1)
          gl.uniform1f(gl.getUniformLocation(prog, 'uStrength'), s)
          gl.uniform1f(gl.getUniformLocation(prog, 'uLutSize'), uploaded.size)
          gl.uniform3f(gl.getUniformLocation(prog, 'uDomMin'), ...lut.domainMin)
          gl.uniform3f(gl.getUniformLocation(prog, 'uDomMax'), ...lut.domainMax)
          const dst = nextWrite()
          this.drawQuad(dst.fbo, w, h)
          readTex = dst.tex
        } else {
          const prog = this.compileProgram('lut1d', FRAG_LUT_1D)!
          gl.useProgram(prog)
          gl.activeTexture(gl.TEXTURE0)
          gl.bindTexture(gl.TEXTURE_2D, readTex)
          gl.activeTexture(gl.TEXTURE1)
          gl.bindTexture(gl.TEXTURE_2D, uploaded.tex)
          gl.uniform1i(gl.getUniformLocation(prog, 'uTex'), 0)
          gl.uniform1i(gl.getUniformLocation(prog, 'uLut1d'), 1)
          gl.uniform1f(gl.getUniformLocation(prog, 'uStrength'), s)
          gl.uniform3f(gl.getUniformLocation(prog, 'uDomMin'), ...lut.domainMin)
          gl.uniform3f(gl.getUniformLocation(prog, 'uDomMax'), ...lut.domainMax)
          const dst = nextWrite()
          this.drawQuad(dst.fbo, w, h)
          readTex = dst.tex
        }
      } else if (node.type === 'detail') {
        const p = node.params as DetailParams
        if (Math.abs(p.clarity) < 0.5 && Math.abs(p.texture) < 0.5 && p.sharpenAmount < 0.5) continue
        // Fine blur -> scratchB, Coarse blur -> reuse scratchA via two-step
        const fineSlot = scratchB
        this.runSeparableBlur(readTex, scratchA, fineSlot, w, h, Math.max(1, p.sharpenRadius))
        // For clarity coarse blur, write into dst temporarily or reuse extra fbo
        this.ensureFbos(w, h, 5)
        const coarseSlot = this.fbos[4]
        this.runSeparableBlur(readTex, scratchA, coarseSlot, w, h, Math.max(4, Math.min(24, Math.min(w, h) * 0.015)))

        const prog = this.compileProgram('detail', FRAG_DETAIL)!
        gl.useProgram(prog)
        gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, readTex)
        gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, fineSlot.tex)
        gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, coarseSlot.tex)
        gl.uniform1i(gl.getUniformLocation(prog, 'uOrig'), 0)
        gl.uniform1i(gl.getUniformLocation(prog, 'uFine'), 1)
        gl.uniform1i(gl.getUniformLocation(prog, 'uCoarse'), 2)
        gl.uniform1f(gl.getUniformLocation(prog, 'uStrength'), s)
        gl.uniform1f(gl.getUniformLocation(prog, 'uClarity'), p.clarity)
        gl.uniform1f(gl.getUniformLocation(prog, 'uTexture'), p.texture)
        gl.uniform1f(gl.getUniformLocation(prog, 'uSharpen'), p.sharpenAmount)
        gl.uniform1f(gl.getUniformLocation(prog, 'uThreshold'), p.sharpenThreshold)
        const dst = nextWrite()
        this.drawQuad(dst.fbo, w, h)
        readTex = dst.tex
      } else if (node.type === 'blur') {
        const p = node.params as BlurParams
        if (p.radius <= 0.1) continue
        const pxR = Math.max(1, Math.min(48, p.radius * scaleFactor))
        if (p.mode === 'directional') {
          const prog = this.compileProgram('blurDir', FRAG_BLUR_DIR)!
          gl.useProgram(prog)
          gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, readTex)
          gl.uniform1i(gl.getUniformLocation(prog, 'uTex'), 0)
          gl.uniform2f(gl.getUniformLocation(prog, 'uTexel'), 1 / w, 1 / h)
          gl.uniform1f(gl.getUniformLocation(prog, 'uRadius'), pxR)
          gl.uniform1f(gl.getUniformLocation(prog, 'uAngleRad'), (p.angle * Math.PI) / 180)
          gl.uniform1f(gl.getUniformLocation(prog, 'uStrength'), s)
          const dst = nextWrite()
          this.drawQuad(dst.fbo, w, h)
          readTex = dst.tex
        } else {
          // 2-iteration separable blur for creamy bokeh feel
          this.runSeparableBlur(readTex, scratchA, scratchB, w, h, pxR)
          if (pxR > 12) {
            this.runSeparableBlur(scratchB.tex, scratchA, scratchB, w, h, pxR * 0.72)
          }
          const prog = this.compileProgram('blurMix', FRAG_BLUR_MIX)!
          gl.useProgram(prog)
          gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, readTex)
          gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, scratchB.tex)
          gl.uniform1i(gl.getUniformLocation(prog, 'uOrig'), 0)
          gl.uniform1i(gl.getUniformLocation(prog, 'uBlur'), 1)
          gl.uniform1f(gl.getUniformLocation(prog, 'uStrength'), s)
          gl.uniform1i(gl.getUniformLocation(prog, 'uMode'), p.mode === 'gaussian' ? 0 : p.mode === 'tiltShift' ? 1 : 2)
          gl.uniform4f(gl.getUniformLocation(prog, 'uLine'), p.x1, p.y1, p.x2, p.y2)
          gl.uniform1f(gl.getUniformLocation(prog, 'uFeather'), p.feather)
          gl.uniform1f(gl.getUniformLocation(prog, 'uAspect'), w / Math.max(1, h))
          gl.uniform1f(gl.getUniformLocation(prog, 'uInvert'), p.invert ? 1 : 0)
          const dst = nextWrite()
          this.drawQuad(dst.fbo, w, h)
          readTex = dst.tex
        }
      } else if (node.type === 'lens') {
        const p = node.params as LensParams
        const prog = this.compileProgram('lens', FRAG_LENS)!
        gl.useProgram(prog)
        gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, readTex)
        gl.uniform1i(gl.getUniformLocation(prog, 'uTex'), 0)
        gl.uniform1f(gl.getUniformLocation(prog, 'uStrength'), s)
        gl.uniform1f(gl.getUniformLocation(prog, 'uVigAmount'), p.vignetteAmount)
        gl.uniform1f(gl.getUniformLocation(prog, 'uVigMid'), p.vignetteMidpoint)
        gl.uniform1f(gl.getUniformLocation(prog, 'uVigRound'), p.vignetteRoundness)
        gl.uniform1f(gl.getUniformLocation(prog, 'uVigFeather'), p.vignetteFeather)
        gl.uniform1f(gl.getUniformLocation(prog, 'uDistort'), p.distortion)
        gl.uniform1f(gl.getUniformLocation(prog, 'uAutoScale'), p.autoScale ? 1 : 0)
        gl.uniform1f(gl.getUniformLocation(prog, 'uAspect'), w / Math.max(1, h))
        const dst = nextWrite()
        this.drawQuad(dst.fbo, w, h)
        readTex = dst.tex
      } else if (node.type === 'optics') {
        const p = node.params as OpticsParams
        if (p.diffusionAmount < 0.5 && p.glowAmount < 0.5) continue
        this.ensureFbos(w, h, 5)
        const diffSlot = this.fbos[4]
        if (p.diffusionAmount >= 0.5) {
          this.runSeparableBlur(readTex, scratchA, diffSlot, w, h, Math.max(2, p.diffusionRadius * scaleFactor))
        }
        if (p.glowAmount >= 0.5) {
          const extProg = this.compileProgram('hiExtract', FRAG_HIGHLIGHT_EXTRACT)!
          gl.useProgram(extProg)
          gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, readTex)
          gl.uniform1i(gl.getUniformLocation(extProg, 'uTex'), 0)
          gl.uniform1f(gl.getUniformLocation(extProg, 'uThreshold'), p.glowThreshold / 100)
          gl.uniform3f(gl.getUniformLocation(extProg, 'uTint'), 1, 1, 1)
          this.drawQuad(scratchB.fbo, w, h)
          this.runSeparableBlur(scratchB.tex, scratchA, scratchB, w, h, Math.max(2, p.glowRadius * scaleFactor))
        }
        const mixProg = this.compileProgram('opticsMix', FRAG_OPTICS_MIX)!
        gl.useProgram(mixProg)
        gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, readTex)
        gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, diffSlot.tex)
        gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, scratchB.tex)
        gl.uniform1i(gl.getUniformLocation(mixProg, 'uOrig'), 0)
        gl.uniform1i(gl.getUniformLocation(mixProg, 'uDiff'), 1)
        gl.uniform1i(gl.getUniformLocation(mixProg, 'uGlow'), 2)
        gl.uniform1f(gl.getUniformLocation(mixProg, 'uStrength'), s)
        gl.uniform1f(gl.getUniformLocation(mixProg, 'uDiffAmt'), p.diffusionAmount)
        gl.uniform1f(gl.getUniformLocation(mixProg, 'uGlowAmt'), p.glowAmount)
        gl.uniform1f(gl.getUniformLocation(mixProg, 'uWarmth'), p.glowWarmth)
        const dst = nextWrite()
        this.drawQuad(dst.fbo, w, h)
        readTex = dst.tex
      } else if (node.type === 'gradient') {
        const p = node.params as GradientParams
        const prog = this.compileProgram('gradient', FRAG_GRADIENT)!
        gl.useProgram(prog)
        gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, readTex)
        gl.uniform1i(gl.getUniformLocation(prog, 'uTex'), 0)
        gl.uniform1f(gl.getUniformLocation(prog, 'uStrength'), s)
        gl.uniform4f(gl.getUniformLocation(prog, 'uLine'), p.x1, p.y1, p.x2, p.y2)
        gl.uniform1f(gl.getUniformLocation(prog, 'uFalloff'), p.falloff)
        gl.uniform1f(gl.getUniformLocation(prog, 'uExposure'), p.exposure)
        gl.uniform1f(gl.getUniformLocation(prog, 'uColorAmt'), p.colorAmount)
        const [tr, tg, tb] = wheelToRgbOffset(p.colorX, p.colorY)
        gl.uniform3f(
          gl.getUniformLocation(prog, 'uColorRgb'),
          Math.max(0, Math.min(1, 0.5 + tr * 1.15)),
          Math.max(0, Math.min(1, 0.5 + tg * 1.15)),
          Math.max(0, Math.min(1, 0.5 + tb * 1.15))
        )
        gl.uniform1i(gl.getUniformLocation(prog, 'uBlendMode'), GRAD_BLEND_INDEX[p.blendMode])
        const dst = nextWrite()
        this.drawQuad(dst.fbo, w, h)
        readTex = dst.tex
      } else if (node.type === 'film') {
        const p = node.params as FilmParams
        const hasHal = p.halationAmount > 0.5 && p.profile !== 'irHighContrastBw'
        if (hasHal) {
          const extProg = this.compileProgram('hiExtract', FRAG_HIGHLIGHT_EXTRACT)!
          gl.useProgram(extProg)
          gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, readTex)
          gl.uniform1i(gl.getUniformLocation(extProg, 'uTex'), 0)
          gl.uniform1f(gl.getUniformLocation(extProg, 'uThreshold'), p.halationThreshold / 100)
          gl.uniform3f(gl.getUniformLocation(extProg, 'uTint'), 1.0, 0.36, 0.10)
          this.drawQuad(scratchB.fbo, w, h)
          this.runSeparableBlur(scratchB.tex, scratchA, scratchB, w, h, Math.max(2, p.halationRadius * scaleFactor))
        }
        const prog = this.compileProgram('film', FRAG_FILM)!
        gl.useProgram(prog)
        gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, readTex)
        gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, scratchB.tex)
        gl.uniform1i(gl.getUniformLocation(prog, 'uTex'), 0)
        gl.uniform1i(gl.getUniformLocation(prog, 'uHalation'), 1)
        gl.uniform1f(gl.getUniformLocation(prog, 'uStrength'), s)
        gl.uniform1i(gl.getUniformLocation(prog, 'uProfile'), FILM_PROFILE_INDEX[p.profile])
        gl.uniform1f(gl.getUniformLocation(prog, 'uExposure'), p.exposure)
        gl.uniform1f(gl.getUniformLocation(prog, 'uTemp'), p.temperature)
        gl.uniform1f(gl.getUniformLocation(prog, 'uTint'), p.tint)
        gl.uniform1f(gl.getUniformLocation(prog, 'uContrast'), p.contrast)
        gl.uniform1f(gl.getUniformLocation(prog, 'uSaturation'), p.saturation)
        gl.uniform1f(gl.getUniformLocation(prog, 'uVintage'), p.vintage)
        gl.uniform1f(gl.getUniformLocation(prog, 'uHalAmt'), hasHal ? (p.halationAmount / 100) * 0.72 : 0)
        const dst = nextWrite()
        this.drawQuad(dst.fbo, w, h)
        readTex = dst.tex
      } else if (node.type === 'grain') {
        const p = node.params as GrainParams
        if (p.amount <= 0.1 && p.sharpen <= 0.1) continue
        if (p.sharpen > 0.5) {
          this.runSeparableBlur(readTex, scratchA, scratchB, w, h, 1.0)
        }
        const prog = this.compileProgram('grain', FRAG_GRAIN)!
        gl.useProgram(prog)
        gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, readTex)
        gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, scratchB.tex)
        gl.uniform1i(gl.getUniformLocation(prog, 'uTex'), 0)
        gl.uniform1i(gl.getUniformLocation(prog, 'uBlur1'), 1)
        gl.uniform1f(gl.getUniformLocation(prog, 'uStrength'), s)
        gl.uniform2f(gl.getUniformLocation(prog, 'uSize'), w, h)
        gl.uniform1f(gl.getUniformLocation(prog, 'uSeed'), p.seed)
        gl.uniform1f(gl.getUniformLocation(prog, 'uAmount'), p.amount)
        gl.uniform1f(gl.getUniformLocation(prog, 'uGrainSize'), p.size)
        gl.uniform1f(gl.getUniformLocation(prog, 'uRoughness'), p.roughness)
        gl.uniform1f(gl.getUniformLocation(prog, 'uMono'), p.monochrome ? 1 : 0)
        gl.uniform1f(gl.getUniformLocation(prog, 'uSharpen'), p.sharpen)
        gl.uniform3f(gl.getUniformLocation(prog, 'uRgbAmt'), p.redAmount / 100, p.greenAmount / 100, p.blueAmount / 100)
        gl.uniform3f(gl.getUniformLocation(prog, 'uRgbSize'), p.redSize / 100, p.greenSize / 100, p.blueSize / 100)
        gl.uniform3f(gl.getUniformLocation(prog, 'uTonality'), p.shadowsWeight / 100, p.midtonesWeight / 100, p.highlightsWeight / 100)
        const dst = nextWrite()
        this.drawQuad(dst.fbo, w, h)
        readTex = dst.tex
      }
    }

    // Final blit from readTex to default framebuffer (upright for 2D drawImage copy)
    const passProg = this.compileProgram('pass', FRAG_PASSTHROUGH)!
    gl.useProgram(passProg)
    gl.activeTexture(gl.TEXTURE0)
    gl.bindTexture(gl.TEXTURE_2D, readTex)
    gl.uniform1i(gl.getUniformLocation(passProg, 'uTex'), 0)
    gl.uniform1f(gl.getUniformLocation(passProg, 'uFlipY'), 0.0)
    this.drawQuad(null, w, h)
    gl.finish()

    // Present cleanly to target 2D canvas (avoids willReadFrequently & preserves exact alpha)
    const ctx = targetCanvas.getContext('2d')!
    ctx.clearRect(0, 0, w, h)
    ctx.drawImage(glCanvas, 0, 0, w, h)
  }

  private releaseGpuObjects() {
    const gl = this.gl
    if (!gl) return
    for (const prog of this.programs.values()) gl.deleteProgram(prog)
    this.programs.clear()
    for (const slot of this.fbos) {
      gl.deleteFramebuffer(slot.fbo)
      gl.deleteTexture(slot.tex)
    }
    this.fbos = []
    this.fboW = 0
    this.fboH = 0
    if (this.srcTex) { gl.deleteTexture(this.srcTex); this.srcTex = null }
    if (this.curveTex) { gl.deleteTexture(this.curveTex); this.curveTex = null }
    for (const lut of this.lutCache.values()) gl.deleteTexture(lut.tex)
    this.lutCache.clear()
    if (this.vao) { gl.deleteVertexArray(this.vao); this.vao = null }
  }

  public dispose() {
    this.releaseGpuObjects()
    if (this.glCanvas) {
      this.glCanvas.removeEventListener('webglcontextlost', this.onLost)
      this.glCanvas.removeEventListener('webglcontextrestored', this.onRestored)
      if (this.gl && !this.gl.isContextLost()) {
        this.gl.getExtension('WEBGL_lose_context')?.loseContext()
      }
      this.glCanvas.width = 0
      this.glCanvas.height = 0
      this.glCanvas = null
    }
    this.gl = null
  }
}
