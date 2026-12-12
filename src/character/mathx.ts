/**
 * Stage 4 — small allocation-light math on plain arrays (pure; unit-tested in node).
 * Vectors [x,y,z], quaternions [x,y,z,w], matrices 16 numbers column-major (glTF / WebGL layout —
 * identical in memory to Babylon's Matrix.m, so matrices can be exchanged without conversion).
 */
export type V3 = [number, number, number];
export type Q = [number, number, number, number];
export type M4 = number[] | Float32Array | Float64Array;

export const v3 = (x = 0, y = 0, z = 0): V3 => [x, y, z];
export const add = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const scale = (a: V3, s: number): V3 => [a[0] * s, a[1] * s, a[2] * s];
export const dot = (a: V3, b: V3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const len = (a: V3): number => Math.hypot(a[0], a[1], a[2]);
export const dist = (a: V3, b: V3): number => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
export const lerp3 = (a: V3, b: V3, t: number): V3 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
export const clamp = (x: number, lo: number, hi: number): number => (x < lo ? lo : x > hi ? hi : x);
export const smoothstep = (a: number, b: number, x: number): number => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
export function norm(a: V3, fallback: V3 = [0, 1, 0]): V3 {
  const l = len(a);
  return l > 1e-12 ? [a[0] / l, a[1] / l, a[2] / l] : [fallback[0], fallback[1], fallback[2]];
}
/** exponential smoothing factor that is frame-rate independent */
export const damp = (rate: number, dt: number): number => 1 - Math.exp(-rate * dt);
export function wrapAngle(a: number): number {
  a = (a + Math.PI) % (Math.PI * 2);
  return (a < 0 ? a + Math.PI * 2 : a) - Math.PI;
}

// ---------------------------------------------------------------- quaternions
export const qIdent = (): Q => [0, 0, 0, 1];
export function qMul(a: Q, b: Q): Q {
  return [a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1], a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0], a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3], a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2]];
}
export const qConj = (a: Q): Q => [-a[0], -a[1], -a[2], a[3]];
export function qNorm(a: Q): Q {
  const l = Math.hypot(a[0], a[1], a[2], a[3]);
  return l > 1e-12 ? [a[0] / l, a[1] / l, a[2] / l, a[3] / l] : [0, 0, 0, 1];
}
export function qAxis(axis: V3, rad: number): Q {
  const a = norm(axis), s = Math.sin(rad / 2);
  return [a[0] * s, a[1] * s, a[2] * s, Math.cos(rad / 2)];
}
export function qRot(q: Q, v: V3): V3 {
  const x = q[0], y = q[1], z = q[2], w = q[3];
  const tx = 2 * (y * v[2] - z * v[1]), ty = 2 * (z * v[0] - x * v[2]), tz = 2 * (x * v[1] - y * v[0]);
  return [v[0] + w * tx + (y * tz - z * ty), v[1] + w * ty + (z * tx - x * tz), v[2] + w * tz + (x * ty - y * tx)];
}
/** normalised lerp along the shortest arc */
export function qNlerp(a: Q, b: Q, t: number): Q {
  const s = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3] < 0 ? -1 : 1;
  return qNorm([a[0] + (b[0] * s - a[0]) * t, a[1] + (b[1] * s - a[1]) * t, a[2] + (b[2] * s - a[2]) * t, a[3] + (b[3] * s - a[3]) * t]);
}
/** shortest rotation taking unit vector a to unit vector b */
export function qFromTo(a: V3, b: V3): Q {
  const d = dot(a, b);
  if (d > 0.999999) return [0, 0, 0, 1];
  if (d < -0.999999) {
    const ax = Math.abs(a[0]) < 0.9 ? cross(a, [1, 0, 0]) : cross(a, [0, 1, 0]);
    return qAxis(ax, Math.PI);
  }
  const c = cross(a, b);
  return qNorm([c[0], c[1], c[2], 1 + d]);
}
/** rotation taking the frame (d0, n0) to (d1, n1): directions first, then the roll about d1 that aligns the normals */
export function qFrame(d0: V3, n0: V3, d1: V3, n1: V3): Q {
  const q1 = qFromTo(norm(d0), norm(d1));
  const a = qRot(q1, n0), dd = norm(d1);
  const ap = norm(sub(a, scale(dd, dot(a, dd))), [1, 0, 0]);
  const bp = norm(sub(n1, scale(dd, dot(n1, dd))), ap);
  const ang = Math.atan2(dot(cross(ap, bp), dd), dot(ap, bp));
  return qMul(qAxis(dd, ang), q1);
}
export function qFromBasis(x: V3, y: V3, z: V3): Q {
  const m00 = x[0], m10 = x[1], m20 = x[2], m01 = y[0], m11 = y[1], m21 = y[2], m02 = z[0], m12 = z[1], m22 = z[2];
  const t = m00 + m11 + m22;
  if (t > 0) {
    const s = Math.sqrt(t + 1) * 2;
    return [(m21 - m12) / s, (m02 - m20) / s, (m10 - m01) / s, 0.25 * s];
  }
  if (m00 > m11 && m00 > m22) {
    const s = Math.sqrt(1 + m00 - m11 - m22) * 2;
    return [0.25 * s, (m01 + m10) / s, (m02 + m20) / s, (m21 - m12) / s];
  }
  if (m11 > m22) {
    const s = Math.sqrt(1 + m11 - m00 - m22) * 2;
    return [(m01 + m10) / s, 0.25 * s, (m12 + m21) / s, (m02 - m20) / s];
  }
  const s = Math.sqrt(1 + m22 - m00 - m11) * 2;
  return [(m02 + m20) / s, (m12 + m21) / s, 0.25 * s, (m10 - m01) / s];
}
export const qYaw = (rad: number): Q => [0, Math.sin(rad / 2), 0, Math.cos(rad / 2)];
export const qAngle = (a: Q, b: Q): number => 2 * Math.acos(Math.min(1, Math.abs(a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3])));

// ---------------------------------------------------------------- matrices (column-major)
export function mCompose(t: V3, q: Q, s: V3 = [1, 1, 1], out: M4 = new Array<number>(16)): M4 {
  const x = q[0], y = q[1], z = q[2], w = q[3];
  out[0] = (1 - 2 * (y * y + z * z)) * s[0];
  out[1] = 2 * (x * y + z * w) * s[0];
  out[2] = 2 * (x * z - y * w) * s[0];
  out[3] = 0;
  out[4] = 2 * (x * y - z * w) * s[1];
  out[5] = (1 - 2 * (x * x + z * z)) * s[1];
  out[6] = 2 * (y * z + x * w) * s[1];
  out[7] = 0;
  out[8] = 2 * (x * z + y * w) * s[2];
  out[9] = 2 * (y * z - x * w) * s[2];
  out[10] = (1 - 2 * (x * x + y * y)) * s[2];
  out[11] = 0;
  out[12] = t[0];
  out[13] = t[1];
  out[14] = t[2];
  out[15] = 1;
  return out;
}
export function mMul(a: M4, b: M4, out: M4 = new Array<number>(16)): M4 {
  const r = new Array<number>(16);
  for (let c = 0; c < 4; c++)
    for (let i = 0; i < 4; i++) r[c * 4 + i] = a[i]! * b[c * 4]! + a[4 + i]! * b[c * 4 + 1]! + a[8 + i]! * b[c * 4 + 2]! + a[12 + i]! * b[c * 4 + 3]!;
  for (let i = 0; i < 16; i++) out[i] = r[i]!;
  return out;
}
export const mPoint = (m: M4, p: V3): V3 => [m[0]! * p[0] + m[4]! * p[1] + m[8]! * p[2] + m[12]!, m[1]! * p[0] + m[5]! * p[1] + m[9]! * p[2] + m[13]!, m[2]! * p[0] + m[6]! * p[1] + m[10]! * p[2] + m[14]!];
export const mDir = (m: M4, p: V3): V3 => [m[0]! * p[0] + m[4]! * p[1] + m[8]! * p[2], m[1]! * p[0] + m[5]! * p[1] + m[9]! * p[2], m[2]! * p[0] + m[6]! * p[1] + m[10]! * p[2]];
export const mPos = (m: M4): V3 => [m[12]!, m[13]!, m[14]!];
/** general 4×4 affine inverse (rotation / scale / mirror + translation) */
export function mInvAffine(m: M4, out: M4 = new Array<number>(16)): M4 {
  const a = m[0]!, b = m[1]!, c = m[2]!, d = m[4]!, e = m[5]!, f = m[6]!, g = m[8]!, h = m[9]!, i = m[10]!;
  const A = e * i - f * h, B = -(d * i - f * g), C = d * h - e * g;
  const det = a * A + b * B + c * C;
  const id = 1 / det;
  const r0 = A * id, r1 = -(b * i - c * h) * id, r2 = (b * f - c * e) * id;
  const r4 = B * id, r5 = (a * i - c * g) * id, r6 = -(a * f - c * d) * id;
  const r8 = C * id, r9 = -(a * h - b * g) * id, r10 = (a * e - b * d) * id;
  const tx = m[12]!, ty = m[13]!, tz = m[14]!;
  out[0] = r0; out[1] = r1; out[2] = r2; out[3] = 0;
  out[4] = r4; out[5] = r5; out[6] = r6; out[7] = 0;
  out[8] = r8; out[9] = r9; out[10] = r10; out[11] = 0;
  out[12] = -(r0 * tx + r4 * ty + r8 * tz);
  out[13] = -(r1 * tx + r5 * ty + r9 * tz);
  out[14] = -(r2 * tx + r6 * ty + r10 * tz);
  out[15] = 1;
  return out;
}
/** rotation part of a (rigid, possibly uniformly scaled) matrix as a quaternion */
export function mRot(m: M4): Q {
  const x = norm([m[0]!, m[1]!, m[2]!]), y = norm([m[4]!, m[5]!, m[6]!]), z = norm([m[8]!, m[9]!, m[10]!]);
  return qNorm(qFromBasis(x, y, z));
}
export const finite3 = (a: V3): boolean => Number.isFinite(a[0]) && Number.isFinite(a[1]) && Number.isFinite(a[2]);
