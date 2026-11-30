import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const OUT_DIR = path.join(ROOT, 'public', 'assets', 'models');

function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
}

function quatFromEulerXYZ(rx, ry, rz) {
  const cx = Math.cos(rx * 0.5);
  const sx = Math.sin(rx * 0.5);
  const cy = Math.cos(ry * 0.5);
  const sy = Math.sin(ry * 0.5);
  const cz = Math.cos(rz * 0.5);
  const sz = Math.sin(rz * 0.5);
  return [
    sx * cy * cz + cx * sy * sz,
    cx * sy * cz - sx * cy * sz,
    cx * cy * sz + sx * sy * cz,
    cx * cy * cz - sx * sy * sz,
  ];
}

function computeSmoothNormals(positions, indices) {
  const normals = new Float32Array(positions.length);
  for (let i = 0; i < indices.length; i += 3) {
    const ia = indices[i] * 3;
    const ib = indices[i + 1] * 3;
    const ic = indices[i + 2] * 3;
    const ax = positions[ia], ay = positions[ia + 1], az = positions[ia + 2];
    const bx = positions[ib], by = positions[ib + 1], bz = positions[ib + 2];
    const cx = positions[ic], cy = positions[ic + 1], cz = positions[ic + 2];
    const abx = bx - ax, aby = by - ay, abz = bz - az;
    const acx = cx - ax, acy = cy - ay, acz = cz - az;
    const nx = aby * acz - abz * acy;
    const ny = abz * acx - abx * acz;
    const nz = abx * acy - aby * acx;
    normals[ia] += nx; normals[ia + 1] += ny; normals[ia + 2] += nz;
    normals[ib] += nx; normals[ib + 1] += ny; normals[ib + 2] += nz;
    normals[ic] += nx; normals[ic + 1] += ny; normals[ic + 2] += nz;
  }
  for (let i = 0; i < normals.length; i += 3) {
    const len = Math.hypot(normals[i], normals[i + 1], normals[i + 2]) || 1;
    normals[i] /= len;
    normals[i + 1] /= len;
    normals[i + 2] /= len;
  }
  return Array.from(normals);
}

function transformGeom(geom, { tx = 0, ty = 0, tz = 0, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1 } = {}) {
  const outPos = [];
  const outNorm = [];
  const cx = Math.cos(rx), srx = Math.sin(rx);
  const cy = Math.cos(ry), sry = Math.sin(ry);
  const cz = Math.cos(rz), srz = Math.sin(rz);

  const rotVec = (x, y, z) => {
    let x1 = x, y1 = y, z1 = z;
    if (rx !== 0) {
      const ny = y1 * cx - z1 * srx;
      const nz = y1 * srx + z1 * cx;
      y1 = ny; z1 = nz;
    }
    if (ry !== 0) {
      const nx = x1 * cy + z1 * sry;
      const nz = -x1 * sry + z1 * cy;
      x1 = nx; z1 = nz;
    }
    if (rz !== 0) {
      const nx = x1 * cz - y1 * srz;
      const ny = x1 * srz + y1 * cz;
      x1 = nx; y1 = ny;
    }
    return [x1, y1, z1];
  };

  for (let i = 0; i < geom.positions.length; i += 3) {
    const [vx, vy, vz] = rotVec(geom.positions[i] * sx, geom.positions[i + 1] * sy, geom.positions[i + 2] * sz);
    outPos.push(vx + tx, vy + ty, vz + tz);
    const [nx, ny, nz] = rotVec(geom.normals[i], geom.normals[i + 1], geom.normals[i + 2]);
    const nLen = Math.hypot(nx, ny, nz) || 1;
    outNorm.push(nx / nLen, ny / nLen, nz / nLen);
  }
  return {
    positions: outPos,
    normals: outNorm,
    uvs: [...geom.uvs],
    indices: [...geom.indices],
  };
}

function boxMeshData(w, h, d, cx = 0, cy = 0, cz = 0) {
  const hw = w * 0.5;
  const hh = h * 0.5;
  const hd = d * 0.5;
  const faces = [
    { n: [0, 0, 1], corners: [[-hw, -hh, hd], [hw, -hh, hd], [hw, hh, hd], [-hw, hh, hd]] },
    { n: [0, 0, -1], corners: [[hw, -hh, -hd], [-hw, -hh, -hd], [-hw, hh, -hd], [hw, hh, -hd]] },
    { n: [1, 0, 0], corners: [[hw, -hh, hd], [hw, -hh, -hd], [hw, hh, -hd], [hw, hh, hd]] },
    { n: [-1, 0, 0], corners: [[-hw, -hh, -hd], [-hw, -hh, hd], [-hw, hh, hd], [-hw, hh, -hd]] },
    { n: [0, 1, 0], corners: [[-hw, hh, hd], [hw, hh, hd], [hw, hh, -hd], [-hw, hh, -hd]] },
    { n: [0, -1, 0], corners: [[-hw, -hh, -hd], [hw, -hh, -hd], [hw, -hh, hd], [-hw, -hh, hd]] },
  ];
  const positions = [];
  const normals = [];
  const uvs = [];
  const indices = [];
  let v = 0;
  for (const f of faces) {
    for (let i = 0; i < 4; i++) {
      const p = f.corners[i];
      positions.push(p[0] + cx, p[1] + cy, p[2] + cz);
      normals.push(f.n[0], f.n[1], f.n[2]);
    }
    uvs.push(0, 0, 1, 0, 1, 1, 0, 1);
    indices.push(v, v + 1, v + 2, v, v + 2, v + 3);
    v += 4;
  }
  return { positions, normals, uvs, indices };
}

function gablePrismMeshData(w, h, d, cx = 0, cy = 0, cz = 0) {
  // Triangular pitched gable roof resting at y = cy (base) up to y = cy + h (ridge along X or Z)
  const hw = w * 0.5;
  const hd = d * 0.5;
  const positions = [];
  const normals = [];
  const uvs = [];
  const indices = [];

  const pushTri = (a, b, c) => {
    const abx = b[0] - a[0], aby = b[1] - a[1], abz = b[2] - a[2];
    const acx = c[0] - a[0], acy = c[1] - a[1], acz = c[2] - a[2];
    const nx = aby * acz - abz * acy;
    const ny = abz * acx - abx * acz;
    const nz = abx * acy - aby * acx;
    const len = Math.hypot(nx, ny, nz) || 1;
    const base = positions.length / 3;
    for (const pt of [a, b, c]) {
      positions.push(pt[0] + cx, pt[1] + cy, pt[2] + cz);
      normals.push(nx / len, ny / len, nz / len);
    }
    uvs.push(0, 0, 1, 0, 0.5, 1);
    indices.push(base, base + 1, base + 2);
  };
  const pushQuad = (a, b, c, dPt) => {
    pushTri(a, b, c);
    pushTri(a, c, dPt);
  };

  // Ridge runs along X axis (front/back sloped roof faces toward +Z and -Z)
  const fl = [-hw, 0, hd];
  const fr = [hw, 0, hd];
  const bl = [-hw, 0, -hd];
  const br = [hw, 0, -hd];
  const rl = [-hw, h, 0];
  const rr = [hw, h, 0];

  pushQuad(fl, fr, rr, rl); // Front roof slope
  pushQuad(br, bl, rl, rr); // Back roof slope
  pushTri(bl, fl, rl);      // Left gable triangle
  pushTri(fr, br, rr);      // Right gable triangle
  pushQuad(bl, br, fr, fl); // Bottom soffit

  return { positions, normals, uvs, indices };
}

function cylinderMeshData(rTop, rBottom, h, segs = 12, cx = 0, cy = 0, cz = 0, rotX = 0, rotZ = 0) {
  const positions = [];
  const normals = [];
  const uvs = [];
  const indices = [];
  const hh = h * 0.5;

  const rotPt = (x, y, z) => {
    let x1 = x, y1 = y, z1 = z;
    if (rotX !== 0) {
      const c = Math.cos(rotX), s = Math.sin(rotX);
      const ny = y1 * c - z1 * s;
      const nz = y1 * s + z1 * c;
      y1 = ny; z1 = nz;
    }
    if (rotZ !== 0) {
      const c = Math.cos(rotZ), s = Math.sin(rotZ);
      const nx = x1 * c - y1 * s;
      const ny = x1 * s + y1 * c;
      x1 = nx; y1 = ny;
    }
    return [x1, y1, z1];
  };

  for (let i = 0; i <= segs; i++) {
    const u = i / segs;
    const ang = u * Math.PI * 2;
    const ca = Math.cos(ang);
    const sa = Math.sin(ang);
    const [bx, by, bz] = rotPt(ca * rBottom, -hh, sa * rBottom);
    const [tx, ty, tz] = rotPt(ca * rTop, hh, sa * rTop);
    const [nx, ny, nz] = rotPt(ca, 0, sa);
    positions.push(bx + cx, by + cy, bz + cz);
    normals.push(nx, ny, nz);
    uvs.push(u, 0);
    positions.push(tx + cx, ty + cy, tz + cz);
    normals.push(nx, ny, nz);
    uvs.push(u, 1);
  }
  for (let i = 0; i < segs; i++) {
    const a = i * 2;
    const b = a + 1;
    const c = a + 2;
    const d = a + 3;
    indices.push(a, c, b, b, c, d);
  }

  const topCenterIdx = positions.length / 3;
  const [tcx, tcy, tcz] = rotPt(0, hh, 0);
  const [tnx, tny, tnz] = rotPt(0, 1, 0);
  positions.push(tcx + cx, tcy + cy, tcz + cz);
  normals.push(tnx, tny, tnz);
  uvs.push(0.5, 0.5);
  for (let i = 0; i <= segs; i++) {
    const ang = (i / segs) * Math.PI * 2;
    const [tx, ty, tz] = rotPt(Math.cos(ang) * rTop, hh, Math.sin(ang) * rTop);
    positions.push(tx + cx, ty + cy, tz + cz);
    normals.push(tnx, tny, tnz);
    uvs.push(0.5 + 0.5 * Math.cos(ang), 0.5 + 0.5 * Math.sin(ang));
  }
  for (let i = 0; i < segs; i++) {
    indices.push(topCenterIdx, topCenterIdx + 1 + i + 1, topCenterIdx + 1 + i);
  }

  const botCenterIdx = positions.length / 3;
  const [bcx, bcy, bcz] = rotPt(0, -hh, 0);
  const [bnx, bny, bnz] = rotPt(0, -1, 0);
  positions.push(bcx + cx, bcy + cy, bcz + cz);
  normals.push(bnx, bny, bnz);
  uvs.push(0.5, 0.5);
  for (let i = 0; i <= segs; i++) {
    const ang = (i / segs) * Math.PI * 2;
    const [bx, by, bz] = rotPt(Math.cos(ang) * rBottom, -hh, Math.sin(ang) * rBottom);
    positions.push(bx + cx, by + cy, bz + cz);
    normals.push(bnx, bny, bnz);
    uvs.push(0.5 + 0.5 * Math.cos(ang), 0.5 + 0.5 * Math.sin(ang));
  }
  for (let i = 0; i < segs; i++) {
    indices.push(botCenterIdx, botCenterIdx + 1 + i, botCenterIdx + 1 + i + 1);
  }

  return { positions, normals, uvs, indices };
}

function loftTubeMeshData(rings, segs = 12, capBottom = true, capTop = true) {
  const positions = [];
  const uvs = [];
  const indices = [];
  const rCount = rings.length;

  for (let r = 0; r < rCount; r++) {
    const ring = rings[r];
    const cx = ring.cx ?? 0;
    const cz = ring.cz ?? 0;
    const v = r / Math.max(1, rCount - 1);
    for (let s = 0; s <= segs; s++) {
      const u = s / segs;
      const ang = u * Math.PI * 2;
      const x = cx + Math.cos(ang) * ring.rx;
      const z = cz + Math.sin(ang) * (ring.rz ?? ring.rx);
      positions.push(x, ring.y, z);
      uvs.push(u, v);
    }
  }

  const stride = segs + 1;
  for (let r = 0; r < rCount - 1; r++) {
    for (let s = 0; s < segs; s++) {
      const a = r * stride + s;
      const b = a + stride;
      const c = a + 1;
      const d = b + 1;
      indices.push(a, c, b, b, c, d);
    }
  }

  if (capBottom && rCount > 0) {
    const first = rings[0];
    const centerIdx = positions.length / 3;
    positions.push(first.cx ?? 0, first.y, first.cz ?? 0);
    uvs.push(0.5, 0.5);
    for (let s = 0; s < segs; s++) {
      indices.push(centerIdx, s, s + 1);
    }
  }

  if (capTop && rCount > 0) {
    const last = rings[rCount - 1];
    const base = (rCount - 1) * stride;
    const centerIdx = positions.length / 3;
    positions.push(last.cx ?? 0, last.y, last.cz ?? 0);
    uvs.push(0.5, 0.5);
    for (let s = 0; s < segs; s++) {
      indices.push(centerIdx, base + s + 1, base + s);
    }
  }

  const normals = computeSmoothNormals(positions, indices);
  return { positions, normals, uvs, indices };
}

function sculptedEllipsoidMeshData(rx, ry, rz, latSegs = 10, lonSegs = 14, cx = 0, cy = 0, cz = 0, deformFn = null) {
  const positions = [];
  const uvs = [];
  const indices = [];
  for (let y = 0; y <= latSegs; y++) {
    const v = y / latSegs;
    const phi = v * Math.PI;
    for (let x = 0; x <= lonSegs; x++) {
      const u = x / lonSegs;
      const theta = u * Math.PI * 2;
      const nx = -Math.cos(theta) * Math.sin(phi);
      const ny = Math.cos(phi);
      const nz = Math.sin(theta) * Math.sin(phi);
      let px = rx * nx;
      let py = ry * ny;
      let pz = rz * nz;
      if (deformFn) {
        const mod = deformFn(nx, ny, nz, theta, phi);
        px *= mod.sx ?? 1;
        py *= mod.sy ?? 1;
        pz *= mod.sz ?? 1;
        px += mod.dx ?? 0;
        py += mod.dy ?? 0;
        pz += mod.dz ?? 0;
      }
      positions.push(cx + px, cy + py, cz + pz);
      uvs.push(u, v);
    }
  }
  for (let y = 0; y < latSegs; y++) {
    for (let x = 0; x < lonSegs; x++) {
      const a = y * (lonSegs + 1) + x;
      const b = a + lonSegs + 1;
      indices.push(a, b, a + 1, b, b + 1, a + 1);
    }
  }
  const normals = computeSmoothNormals(positions, indices);
  return { positions, normals, uvs, indices };
}

function curvedFrondMeshData(length, width, droop, angleY, cx, cy, cz) {
  const segs = 7;
  const positions = [];
  const uvs = [];
  const indices = [];
  const ca = Math.cos(angleY);
  const sa = Math.sin(angleY);

  for (let i = 0; i <= segs; i++) {
    const t = i / segs;
    const dist = t * length;
    const archY = Math.sin(t * Math.PI * 0.68) * 0.085 - Math.pow(t, 2.1) * droop;
    const halfW = width * 0.5 * Math.sin(Math.min(1, t * 1.15) * Math.PI * 0.85 + 0.15) * (1 - t * 0.55);
    const vDrop = -Math.pow(t, 1.5) * 0.025;

    const pts = [
      [-halfW, archY + vDrop, dist],
      [0, archY + 0.015, dist],
      [halfW, archY + vDrop, dist],
    ];
    for (let k = 0; k < 3; k++) {
      const lx = pts[k][0];
      const ly = pts[k][1];
      const lz = pts[k][2];
      const wx = cx + lx * ca + lz * sa;
      const wz = cz - lx * sa + lz * ca;
      positions.push(wx, cy + ly, wz);
      uvs.push(k * 0.5, t);
    }
  }

  for (let i = 0; i < segs; i++) {
    const a = i * 3;
    const b = (i + 1) * 3;
    indices.push(a, b, a + 1, a + 1, b, b + 1);
    indices.push(a + 1, b + 1, a + 2, a + 2, b + 1, b + 2);
  }
  // Double-sided bottom faces for canopy visibility from below
  for (let i = 0; i < segs; i++) {
    const a = i * 3;
    const b = (i + 1) * 3;
    indices.push(a, a + 1, b, a + 1, b + 1, b);
    indices.push(a + 1, a + 2, b + 1, a + 2, b + 2, b + 1);
  }

  const normals = computeSmoothNormals(positions, indices);
  return { positions, normals, uvs, indices };
}

function mergeMeshParts(parts) {
  const positions = [];
  const normals = [];
  const uvs = [];
  const indices = [];
  let offset = 0;
  for (const p of parts) {
    for (let i = 0; i < p.positions.length; i++) positions.push(p.positions[i]);
    for (let i = 0; i < p.normals.length; i++) normals.push(p.normals[i]);
    for (let i = 0; i < p.uvs.length; i++) uvs.push(p.uvs[i]);
    for (let i = 0; i < p.indices.length; i++) indices.push(p.indices[i] + offset);
    offset += p.positions.length / 3;
  }
  return { positions, normals, uvs, indices };
}

class GlbBuilder {
  constructor() {
    this.chunks = [];
    this.byteOffset = 0;
    this.bufferViews = [];
    this.accessors = [];
    this.materials = [];
    this.meshes = [];
    this.nodes = [];
    this.skins = [];
    this.animations = [];
    this.rootNodes = [];
  }

  _appendTyped(typedArray, target) {
    const buf = Buffer.from(typedArray.buffer, typedArray.byteOffset, typedArray.byteLength);
    const pad = (4 - (buf.length % 4)) % 4;
    const viewIndex = this.bufferViews.length;
    this.bufferViews.push({
      buffer: 0,
      byteOffset: this.byteOffset,
      byteLength: buf.length,
      ...(target ? { target } : {}),
    });
    this.chunks.push(buf);
    if (pad > 0) this.chunks.push(Buffer.alloc(pad));
    this.byteOffset += buf.length + pad;
    return viewIndex;
  }

  addAccessor(typedArray, componentType, type, count, target, computeMinMax = false) {
    const bufferView = this._appendTyped(typedArray, target);
    const acc = {
      bufferView,
      componentType,
      count,
      type,
    };
    if (computeMinMax) {
      const comps = type === 'SCALAR' ? 1 : type === 'VEC2' ? 2 : type === 'VEC3' ? 3 : type === 'VEC4' ? 4 : 0;
      if (comps > 0) {
        const min = new Array(comps).fill(Infinity);
        const max = new Array(comps).fill(-Infinity);
        for (let i = 0; i < count; i++) {
          for (let c = 0; c < comps; c++) {
            const v = typedArray[i * comps + c];
            if (v < min[c]) min[c] = v;
            if (v > max[c]) max[c] = v;
          }
        }
        acc.min = min;
        acc.max = max;
      }
    }
    const idx = this.accessors.length;
    this.accessors.push(acc);
    return idx;
  }

  addMaterial(name, hex, roughness = 0.72, metalness = 0.05, alpha = 1.0, emissiveHex = 0x000000) {
    const r = ((hex >> 16) & 255) / 255;
    const g = ((hex >> 8) & 255) / 255;
    const b = (hex & 255) / 255;
    const toLin = (c) => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
    const mat = {
      name,
      pbrMetallicRoughness: {
        baseColorFactor: [toLin(r), toLin(g), toLin(b), alpha],
        roughnessFactor: roughness,
        metallicFactor: metalness,
      },
      ...(alpha < 1 ? { alphaMode: 'BLEND' } : {}),
    };
    if (emissiveHex !== 0) {
      const er = ((emissiveHex >> 16) & 255) / 255;
      const eg = ((emissiveHex >> 8) & 255) / 255;
      const eb = (emissiveHex & 255) / 255;
      mat.emissiveFactor = [toLin(er), toLin(eg), toLin(eb)];
    }
    const idx = this.materials.length;
    this.materials.push(mat);
    return idx;
  }

  addPrimitive(meshData, materialIndex, jointsArray = null, weightsArray = null) {
    const posArr = new Float32Array(meshData.positions);
    const normArr = new Float32Array(meshData.normals);
    const uvArr = new Float32Array(meshData.uvs);
    const idxArr = new Uint16Array(meshData.indices);
    const vCount = posArr.length / 3;

    const attributes = {
      POSITION: this.addAccessor(posArr, 5126, 'VEC3', vCount, 34962, true),
      NORMAL: this.addAccessor(normArr, 5126, 'VEC3', vCount, 34962, false),
      TEXCOORD_0: this.addAccessor(uvArr, 5126, 'VEC2', vCount, 34962, false),
    };

    if (jointsArray && weightsArray) {
      attributes.JOINTS_0 = this.addAccessor(new Uint16Array(jointsArray), 5123, 'VEC4', vCount, 34962, false);
      attributes.WEIGHTS_0 = this.addAccessor(new Float32Array(weightsArray), 5126, 'VEC4', vCount, 34962, false);
    }

    const indices = this.addAccessor(idxArr, 5123, 'SCALAR', idxArr.length, 34963, false);
    return { attributes, indices, material: materialIndex };
  }

  toGlbBuffer() {
    const totalBin = this.byteOffset;
    const gltf = {
      asset: { version: '2.0', generator: 'CityTycoon4D-StylizedAssetGen' },
      scene: 0,
      scenes: [{ nodes: this.rootNodes }],
      nodes: this.nodes,
      meshes: this.meshes,
      materials: this.materials,
      accessors: this.accessors,
      bufferViews: this.bufferViews,
      buffers: [{ byteLength: totalBin }],
    };
    if (this.skins.length > 0) gltf.skins = this.skins;
    if (this.animations.length > 0) gltf.animations = this.animations;

    const jsonStr = JSON.stringify(gltf);
    const jsonBufRaw = Buffer.from(jsonStr, 'utf8');
    const jsonPad = (4 - (jsonBufRaw.length % 4)) % 4;
    const jsonChunk = jsonPad > 0 ? Buffer.concat([jsonBufRaw, Buffer.alloc(jsonPad, 0x20)]) : jsonBufRaw;
    const binChunk = Buffer.concat(this.chunks);

    const totalLen = 12 + 8 + jsonChunk.length + 8 + binChunk.length;
    const out = Buffer.alloc(totalLen);
    out.writeUInt32LE(0x46546c67, 0);
    out.writeUInt32LE(2, 4);
    out.writeUInt32LE(totalLen, 8);

    let ptr = 12;
    out.writeUInt32LE(jsonChunk.length, ptr);
    out.writeUInt32LE(0x4e4f534a, ptr + 4);
    jsonChunk.copy(out, ptr + 8);
    ptr += 8 + jsonChunk.length;

    out.writeUInt32LE(binChunk.length, ptr);
    out.writeUInt32LE(0x004e4942, ptr + 4);
    binChunk.copy(out, ptr + 8);
    return out;
  }
}

function buildStaticGlb(partsByMaterial, rootName) {
  const b = new GlbBuilder();
  const primitives = [];
  for (const part of partsByMaterial) {
    const matIdx = b.addMaterial(
      part.matName,
      part.color,
      part.roughness ?? 0.72,
      part.metalness ?? 0.05,
      part.alpha ?? 1,
      part.emissive ?? 0,
    );
    const merged = mergeMeshParts(part.geoms);
    primitives.push(b.addPrimitive(merged, matIdx));
  }
  b.meshes.push({ name: rootName, primitives });
  b.nodes.push({ name: rootName, mesh: 0 });
  b.rootNodes.push(0);
  return b.toGlbBuffer();
}

/**
 * Builds a stylized, proportionally sculpted 14-joint character GLB with elbow & knee articulation,
 * facial features (eyes, nose bridge, brow), sculpted hair silhouette, and layered clothing.
 */
function buildRiggedCitizenGlb(variant) {
  const b = new GlbBuilder();
  const s = variant === 'elder' ? 0.96 : variant === 'youth' ? 0.8 : 1.0;

  // 14-joint skeleton world positions in bind pose:
  // 0: Root       -> Node 1
  // 1: Hips       -> Node 2
  // 2: Spine      -> Node 3
  // 3: Chest      -> Node 4
  // 4: Neck       -> Node 5
  // 5: Head       -> Node 6
  // 6: UpperArmL  -> Node 7
  // 7: ForeArmL   -> Node 8
  // 8: UpperArmR  -> Node 9
  // 9: ForeArmR   -> Node 10
  // 10: ThighL    -> Node 11
  // 11: ShinL     -> Node 12
  // 12: ThighR    -> Node 13
  // 13: ShinR     -> Node 14
  const jWorld = [
    [0, 0, 0],                        // 0 Root
    [0, 0.175 * s, 0],                // 1 Hips
    [0, 0.240 * s, 0],                // 2 Spine
    [0, 0.305 * s, 0],                // 3 Chest
    [0, 0.373 * s, 0],                // 4 Neck
    [0, 0.425 * s, 0],                // 5 Head
    [-0.088 * s, 0.350 * s, 0],       // 6 UpperArmL
    [-0.088 * s, 0.278 * s, 0],       // 7 ForeArmL (Elbow)
    [0.088 * s, 0.350 * s, 0],        // 8 UpperArmR
    [0.088 * s, 0.278 * s, 0],        // 9 ForeArmR (Elbow)
    [-0.036 * s, 0.175 * s, 0],       // 10 ThighL (Hip)
    [-0.036 * s, 0.094 * s, 0],       // 11 ShinL (Knee)
    [0.036 * s, 0.175 * s, 0],        // 12 ThighR (Hip)
    [0.036 * s, 0.094 * s, 0],        // 13 ShinR (Knee)
  ];

  const invBind = new Float32Array(14 * 16);
  for (let j = 0; j < 14; j++) {
    const off = j * 16;
    invBind[off + 0] = 1;
    invBind[off + 5] = 1;
    invBind[off + 10] = 1;
    invBind[off + 15] = 1;
    invBind[off + 12] = -jWorld[j][0];
    invBind[off + 13] = -jWorld[j][1];
    invBind[off + 14] = -jWorld[j][2];
  }
  const ibmAccessor = b.addAccessor(invBind, 5126, 'MAT4', 14, null, false);

  const skinRigid = (geom, jointIdx) => {
    const count = geom.positions.length / 3;
    const joints = [];
    const weights = [];
    for (let i = 0; i < count; i++) {
      joints.push(jointIdx, 0, 0, 0);
      weights.push(1, 0, 0, 0);
    }
    return { geom, joints, weights };
  };

  // Smooth vertical two/three-bone blending helper for organic torsos, elbows & knees
  const skinVerticalBlend = (geom, bands) => {
    const count = geom.positions.length / 3;
    const joints = [];
    const weights = [];
    for (let i = 0; i < count; i++) {
      const py = geom.positions[i * 3 + 1];
      let j0 = bands[0].joint;
      let j1 = bands[0].joint;
      let w0 = 1;
      let w1 = 0;
      for (let k = 0; k < bands.length - 1; k++) {
        const a = bands[k];
        const c = bands[k + 1];
        if (py >= a.y && py <= c.y) {
          const t = (py - a.y) / Math.max(0.0001, c.y - a.y);
          j0 = a.joint;
          j1 = c.joint;
          w0 = 1 - t;
          w1 = t;
          break;
        }
        if (py > c.y && k === bands.length - 2) {
          j0 = c.joint;
          j1 = c.joint;
          w0 = 1;
          w1 = 0;
        }
      }
      joints.push(j0, j1, 0, 0);
      weights.push(w0, w1, 0, 0);
    }
    return { geom, joints, weights };
  };

  const combineSkinned = (skinnedParts) => {
    const merged = mergeMeshParts(skinnedParts.map((sp) => sp.geom));
    const joints = [];
    const weights = [];
    for (const sp of skinnedParts) {
      for (let i = 0; i < sp.joints.length; i++) joints.push(sp.joints[i]);
      for (let i = 0; i < sp.weights.length; i++) weights.push(sp.weights[i]);
    }
    return { merged, joints, weights };
  };

  const matShirt = b.addMaterial('mat_shirt', 0x3b82f6, 0.72, 0.04);
  const matPants = b.addMaterial('mat_pants', 0x1e293b, 0.82, 0.02);
  const matSkin = b.addMaterial('mat_skin', 0xdca57d, 0.64, 0.02);
  const matHair = b.addMaterial('mat_hair', variant === 'elder' ? 0x9ca3af : 0x292524, 0.82, 0.03);
  const matShoes = b.addMaterial('mat_shoes', 0x18181b, 0.7, 0.08);
  const matEyes = b.addMaterial('mat_eyes', 0x1e293b, 0.35, 0.05);

  // Sculpted organic torso & short-sleeve upper arms (smooth waist -> ribcage -> tapered shoulders)
  const torsoGeom = loftTubeMeshData(
    [
      { y: 0.172 * s, rx: 0.064 * s, rz: 0.043 * s },
      { y: 0.215 * s, rx: 0.058 * s, rz: 0.039 * s },
      { y: 0.258 * s, rx: 0.063 * s, rz: 0.042 * s },
      { y: 0.312 * s, rx: 0.072 * s, rz: 0.046 * s },
      { y: 0.356 * s, rx: 0.076 * s, rz: 0.042 * s },
      { y: 0.376 * s, rx: 0.036 * s, rz: 0.032 * s },
    ],
    14,
  );
  // Subtle shirt collar ring
  const collarGeom = loftTubeMeshData(
    [
      { y: 0.362 * s, rx: 0.040 * s, rz: 0.036 * s },
      { y: 0.379 * s, rx: 0.033 * s, rz: 0.031 * s },
    ],
    12,
  );

  const upperSleeveL = loftTubeMeshData(
    [
      { y: 0.285 * s, cx: -0.088 * s, rx: 0.024 * s, rz: 0.024 * s },
      { y: 0.335 * s, cx: -0.087 * s, rx: 0.026 * s, rz: 0.026 * s },
      { y: 0.362 * s, cx: -0.080 * s, rx: 0.027 * s, rz: 0.027 * s },
    ],
    10,
  );
  const upperSleeveR = loftTubeMeshData(
    [
      { y: 0.285 * s, cx: 0.088 * s, rx: 0.024 * s, rz: 0.024 * s },
      { y: 0.335 * s, cx: 0.087 * s, rx: 0.026 * s, rz: 0.026 * s },
      { y: 0.362 * s, cx: 0.080 * s, rx: 0.027 * s, rz: 0.027 * s },
    ],
    10,
  );

  const shirtData = combineSkinned([
    skinVerticalBlend(torsoGeom, [
      { y: 0.172 * s, joint: 1 },
      { y: 0.240 * s, joint: 2 },
      { y: 0.315 * s, joint: 3 },
    ]),
    skinRigid(collarGeom, 3),
    skinVerticalBlend(upperSleeveL, [
      { y: 0.285 * s, joint: 7 },
      { y: 0.305 * s, joint: 6 },
    ]),
    skinVerticalBlend(upperSleeveR, [
      { y: 0.285 * s, joint: 9 },
      { y: 0.305 * s, joint: 8 },
    ]),
  ]);

  // Sculpted pelvis + contoured thigh & shin trousers with knee joint transition at y = 0.094*s
  const pelvisGeom = loftTubeMeshData(
    [
      { y: 0.145 * s, rx: 0.062 * s, rz: 0.043 * s },
      { y: 0.180 * s, rx: 0.066 * s, rz: 0.045 * s },
    ],
    12,
  );
  const makeLegGeom = (xOff) =>
    loftTubeMeshData(
      [
        { y: 0.028 * s, cx: xOff, rx: 0.023 * s, rz: 0.025 * s },
        { y: 0.066 * s, cx: xOff, rx: 0.027 * s, rz: 0.028 * s },
        { y: 0.094 * s, cx: xOff, rx: 0.026 * s, rz: 0.026 * s },
        { y: 0.135 * s, cx: xOff, rx: 0.030 * s, rz: 0.031 * s },
        { y: 0.178 * s, cx: xOff, rx: 0.032 * s, rz: 0.033 * s },
      ],
      10,
    );
  const legL = makeLegGeom(-0.036 * s);
  const legR = makeLegGeom(0.036 * s);

  const pantsData = combineSkinned([
    skinRigid(pelvisGeom, 1),
    skinVerticalBlend(legL, [
      { y: 0.080 * s, joint: 11 },
      { y: 0.108 * s, joint: 10 },
    ]),
    skinVerticalBlend(legR, [
      { y: 0.080 * s, joint: 13 },
      { y: 0.108 * s, joint: 12 },
    ]),
  ]);

  // Sculpted head (cheek/jaw contour) + neck + ears + nose + forearms & articulated hands
  const neckGeom = loftTubeMeshData(
    [
      { y: 0.370 * s, rx: 0.022 * s, rz: 0.022 * s },
      { y: 0.402 * s, rx: 0.020 * s, rz: 0.021 * s },
    ],
    10,
  );
  const headGeom = sculptedEllipsoidMeshData(
    0.049 * s,
    0.058 * s,
    0.052 * s,
    12,
    16,
    0,
    0.432 * s,
    0,
    (nx, ny, nz) => {
      // Taper lower jaw slightly & soften cheek fullness for stylized Sims-like silhouette
      const jawTaper = ny < -0.2 ? 0.84 + Math.max(0, 0.35 + ny) * 0.3 : 1.0;
      const chinFwd = ny < -0.4 && nz > 0.2 ? 0.005 * s : 0;
      return { sx: jawTaper, sz: jawTaper, dz: chinFwd };
    },
  );
  const noseGeom = sculptedEllipsoidMeshData(0.008 * s, 0.011 * s, 0.012 * s, 6, 8, 0, 0.427 * s, 0.050 * s);
  const earLGeom = sculptedEllipsoidMeshData(0.008 * s, 0.013 * s, 0.009 * s, 6, 8, -0.048 * s, 0.431 * s, -0.004 * s);
  const earRGeom = sculptedEllipsoidMeshData(0.008 * s, 0.013 * s, 0.009 * s, 6, 8, 0.048 * s, 0.431 * s, -0.004 * s);

  const makeForeArmGeom = (xOff) =>
    loftTubeMeshData(
      [
        { y: 0.205 * s, cx: xOff, rx: 0.016 * s, rz: 0.017 * s },
        { y: 0.245 * s, cx: xOff, rx: 0.019 * s, rz: 0.020 * s },
        { y: 0.285 * s, cx: xOff, rx: 0.021 * s, rz: 0.021 * s },
      ],
      10,
    );
  const foreArmL = makeForeArmGeom(-0.088 * s);
  const foreArmR = makeForeArmGeom(0.088 * s);
  const handL = sculptedEllipsoidMeshData(0.017 * s, 0.023 * s, 0.020 * s, 7, 10, -0.088 * s, 0.193 * s, 0.004 * s);
  const handR = sculptedEllipsoidMeshData(0.017 * s, 0.023 * s, 0.020 * s, 7, 10, 0.088 * s, 0.193 * s, 0.004 * s);

  const skinData = combineSkinned([
    skinRigid(neckGeom, 4),
    skinRigid(headGeom, 5),
    skinRigid(noseGeom, 5),
    skinRigid(earLGeom, 5),
    skinRigid(earRGeom, 5),
    skinVerticalBlend(foreArmL, [
      { y: 0.265 * s, joint: 7 },
      { y: 0.286 * s, joint: 6 },
    ]),
    skinVerticalBlend(foreArmR, [
      { y: 0.265 * s, joint: 9 },
      { y: 0.286 * s, joint: 8 },
    ]),
    skinRigid(handL, 7),
    skinRigid(handR, 9),
  ]);

  // Sculpted hair style tailored per character variant (fuller stylized strands)
  const hairParts = [
    skinRigid(
      sculptedEllipsoidMeshData(
        0.055 * s,
        0.046 * s,
        0.057 * s,
        10,
        14,
        0,
        0.457 * s,
        -0.010 * s,
        (nx, ny, nz) => ({
          sy: ny < 0 ? 0.64 : 1.05,
          dz: nz < -0.3 ? -0.006 * s : 0,
          sx: 1 + 0.04 * Math.sin(nx * 6),
        }),
      ),
      5,
    ),
  ];
  if (variant === 'adult') {
    hairParts.push(
      skinRigid(sculptedEllipsoidMeshData(0.038 * s, 0.022 * s, 0.032 * s, 7, 10, -0.013 * s, 0.486 * s, 0.016 * s), 5),
      skinRigid(sculptedEllipsoidMeshData(0.048 * s, 0.026 * s, 0.024 * s, 6, 9, 0, 0.440 * s, -0.038 * s), 5),
      skinRigid(sculptedEllipsoidMeshData(0.014 * s, 0.026 * s, 0.022 * s, 5, 7, -0.046 * s, 0.445 * s, 0.008 * s), 5),
      skinRigid(sculptedEllipsoidMeshData(0.014 * s, 0.026 * s, 0.022 * s, 5, 7, 0.046 * s, 0.445 * s, 0.008 * s), 5),
    );
  } else if (variant === 'elder') {
    hairParts.push(
      skinRigid(sculptedEllipsoidMeshData(0.027 * s, 0.025 * s, 0.025 * s, 7, 10, 0, 0.446 * s, -0.056 * s), 5),
      skinRigid(sculptedEllipsoidMeshData(0.016 * s, 0.006 * s, 0.008 * s, 5, 6, 0, 0.415 * s, 0.049 * s), 5),
    );
  } else {
    hairParts.push(
      skinRigid(sculptedEllipsoidMeshData(0.024 * s, 0.024 * s, 0.040 * s, 7, 10, 0, 0.458 * s, -0.062 * s), 5),
      skinRigid(sculptedEllipsoidMeshData(0.044 * s, 0.015 * s, 0.025 * s, 6, 8, 0, 0.475 * s, 0.026 * s), 5),
    );
  }
  const hairData = combineSkinned(hairParts);

  // Stylized eyes & brows on Head joint
  const eyesData = combineSkinned([
    skinRigid(sculptedEllipsoidMeshData(0.0068 * s, 0.0078 * s, 0.005 * s, 5, 7, -0.018 * s, 0.436 * s, 0.046 * s), 5),
    skinRigid(sculptedEllipsoidMeshData(0.0068 * s, 0.0078 * s, 0.005 * s, 5, 7, 0.018 * s, 0.436 * s, 0.046 * s), 5),
    skinRigid(boxMeshData(0.016 * s, 0.004 * s, 0.006 * s, -0.018 * s, 0.449 * s, 0.046 * s), 5),
    skinRigid(boxMeshData(0.016 * s, 0.004 * s, 0.006 * s, 0.018 * s, 0.449 * s, 0.046 * s), 5),
  ]);

  // Sculpted sneaker/shoe silhouette (outsole + rounded toe vamp) bound to ShinL (11) & ShinR (13)
  const makeShoeGeom = (xOff) =>
    mergeMeshParts([
      boxMeshData(0.050 * s, 0.014 * s, 0.078 * s, xOff, 0.007 * s, 0.012 * s),
      sculptedEllipsoidMeshData(0.025 * s, 0.018 * s, 0.039 * s, 6, 8, xOff, 0.020 * s, 0.016 * s),
    ]);
  const shoesData = combineSkinned([
    skinRigid(makeShoeGeom(-0.036 * s), 11),
    skinRigid(makeShoeGeom(0.036 * s), 13),
  ]);

  b.meshes.push({
    name: `CitizenMesh_${variant}`,
    primitives: [
      b.addPrimitive(shirtData.merged, matShirt, shirtData.joints, shirtData.weights),
      b.addPrimitive(pantsData.merged, matPants, pantsData.joints, pantsData.weights),
      b.addPrimitive(skinData.merged, matSkin, skinData.joints, skinData.weights),
      b.addPrimitive(hairData.merged, matHair, hairData.joints, hairData.weights),
      b.addPrimitive(shoesData.merged, matShoes, shoesData.joints, shoesData.weights),
      b.addPrimitive(eyesData.merged, matEyes, eyesData.joints, eyesData.weights),
    ],
  });

  // Node tree:
  // 0: CharacterRoot -> [1, 15]
  // 1: Root (joint 0) -> [2]
  // 2: Hips (joint 1) -> [3, 11, 13]
  // 3: Spine (joint 2) -> [4]
  // 4: Chest (joint 3) -> [5, 7, 9]
  // 5: Neck (joint 4) -> [6]
  // 6: Head (joint 5)
  // 7: UpperArmL (joint 6) -> [8]
  // 8: ForeArmL (joint 7)
  // 9: UpperArmR (joint 8) -> [10]
  // 10: ForeArmR (joint 9)
  // 11: ThighL (joint 10) -> [12]
  // 12: ShinL (joint 11)
  // 13: ThighR (joint 12) -> [14]
  // 14: ShinR (joint 13)
  // 15: CitizenSkinned_${variant}
  b.nodes.push(
    { name: 'CharacterRoot', children: [1, 15] }, // 0
    { name: 'Root', translation: [0, 0, 0], children: [2] }, // 1 (j0)
    { name: 'Hips', translation: [0, 0.175 * s, 0], children: [3, 11, 13] }, // 2 (j1)
    { name: 'Spine', translation: [0, 0.065 * s, 0], children: [4] }, // 3 (j2)
    { name: 'Chest', translation: [0, 0.065 * s, 0], children: [5, 7, 9] }, // 4 (j3)
    { name: 'Neck', translation: [0, 0.068 * s, 0], children: [6] }, // 5 (j4)
    { name: 'Head', translation: [0, 0.052 * s, 0] }, // 6 (j5)
    { name: 'UpperArmL', translation: [-0.088 * s, 0.045 * s, 0], children: [8] }, // 7 (j6)
    { name: 'ForeArmL', translation: [0, -0.072 * s, 0] }, // 8 (j7)
    { name: 'UpperArmR', translation: [0.088 * s, 0.045 * s, 0], children: [10] }, // 9 (j8)
    { name: 'ForeArmR', translation: [0, -0.072 * s, 0] }, // 10 (j9)
    { name: 'ThighL', translation: [-0.036 * s, 0, 0], children: [12] }, // 11 (j10)
    { name: 'ShinL', translation: [0, -0.081 * s, 0] }, // 12 (j11)
    { name: 'ThighR', translation: [0.036 * s, 0, 0], children: [14] }, // 13 (j12)
    { name: 'ShinR', translation: [0, -0.081 * s, 0] }, // 14 (j13)
    { name: `CitizenSkinned_${variant}`, mesh: 0, skin: 0 }, // 15
  );
  b.rootNodes.push(0);

  b.skins.push({
    name: 'CitizenSkeleton',
    skeleton: 1,
    joints: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14],
    inverseBindMatrices: ibmAccessor,
  });

  // 11 Articulated AnimationClips (with real elbow & knee flexion)
  const times5 = new Float32Array([0, 0.25, 0.5, 0.75, 1.0]);
  const timeAcc = b.addAccessor(times5, 5126, 'SCALAR', 5, null, true);

  const makeAnim = (name, cfg) => {
    const samplers = [];
    const channels = [];
    const addQuatTrack = (nodeIdx, eulerSamples) => {
      const flat = new Float32Array(20);
      for (let i = 0; i < 5; i++) {
        const q = quatFromEulerXYZ(...eulerSamples[i]);
        flat.set(q, i * 4);
      }
      const outAcc = b.addAccessor(flat, 5126, 'VEC4', 5, null, false);
      const sIdx = samplers.length;
      samplers.push({ input: timeAcc, output: outAcc, interpolation: 'LINEAR' });
      channels.push({ sampler: sIdx, target: { node: nodeIdx, path: 'rotation' } });
    };
    const addPosTrack = (nodeIdx, posSamples) => {
      const flat = new Float32Array(15);
      for (let i = 0; i < 5; i++) flat.set(posSamples[i], i * 3);
      const outAcc = b.addAccessor(flat, 5126, 'VEC3', 5, null, false);
      const sIdx = samplers.length;
      samplers.push({ input: timeAcc, output: outAcc, interpolation: 'LINEAR' });
      channels.push({ sampler: sIdx, target: { node: nodeIdx, path: 'translation' } });
    };

    const hY = 0.175 * s;
    if (cfg.custom === 'StandUp') {
      addPosTrack(2, [
        [0, hY - 0.048 * s, -0.015 * s],
        [0, hY - 0.028 * s, 0.012 * s],
        [0, hY - 0.008 * s, 0.015 * s],
        [0, hY, 0.006 * s],
        [0, hY, 0],
      ]);
      addQuatTrack(4, [[0.14, 0, 0], [0.26, 0, 0], [0.12, 0, 0], [0.03, 0, 0], [0, 0, 0]]);
      addQuatTrack(11, [[-1.38, 0, 0], [-0.92, 0, 0], [-0.36, 0, 0], [-0.08, 0, 0], [0, 0, 0]]);
      addQuatTrack(12, [[1.36, 0, 0], [1.05, 0, 0], [0.46, 0, 0], [0.12, 0, 0], [0, 0, 0]]);
      addQuatTrack(13, [[-1.38, 0, 0], [-0.92, 0, 0], [-0.36, 0, 0], [-0.08, 0, 0], [0, 0, 0]]);
      addQuatTrack(14, [[1.36, 0, 0], [1.05, 0, 0], [0.46, 0, 0], [0.12, 0, 0], [0, 0, 0]]);
      addQuatTrack(7, [[-0.22, 0, 0], [-0.45, 0, 0], [-0.24, 0, 0], [-0.06, 0, 0], [0, 0, 0]]);
      addQuatTrack(8, [[-0.55, 0, 0], [-0.42, 0, 0], [-0.22, 0, 0], [-0.12, 0, 0], [-0.08, 0, 0]]);
      addQuatTrack(9, [[-0.22, 0, 0], [-0.45, 0, 0], [-0.24, 0, 0], [-0.06, 0, 0], [0, 0, 0]]);
      addQuatTrack(10, [[-0.55, 0, 0], [-0.42, 0, 0], [-0.22, 0, 0], [-0.12, 0, 0], [-0.08, 0, 0]]);
    } else if (cfg.custom === 'Sit') {
      addPosTrack(2, [
        [0, hY - 0.048 * s, -0.014 * s],
        [0, hY - 0.046 * s, -0.014 * s],
        [0, hY - 0.048 * s, -0.014 * s],
        [0, hY - 0.046 * s, -0.014 * s],
        [0, hY - 0.048 * s, -0.014 * s],
      ]);
      addQuatTrack(4, [[-0.04, 0, 0], [-0.02, 0.03, 0], [-0.04, 0, 0], [-0.02, -0.03, 0], [-0.04, 0, 0]]);
      addQuatTrack(6, [[0.04, 0, 0], [0.02, 0.08, 0], [0.04, 0, 0], [0.02, -0.08, 0], [0.04, 0, 0]]);
      // Thighs bent forward (-1.40 rad), shins bent down (+1.38 rad) for natural seated 90-degree knees
      addQuatTrack(11, [[-1.40, 0, 0], [-1.38, 0, 0], [-1.40, 0, 0], [-1.38, 0, 0], [-1.40, 0, 0]]);
      addQuatTrack(12, [[1.38, 0, 0], [1.36, 0, 0], [1.38, 0, 0], [1.36, 0, 0], [1.38, 0, 0]]);
      addQuatTrack(13, [[-1.40, 0, 0], [-1.38, 0, 0], [-1.40, 0, 0], [-1.38, 0, 0], [-1.40, 0, 0]]);
      addQuatTrack(14, [[1.38, 0, 0], [1.36, 0, 0], [1.38, 0, 0], [1.36, 0, 0], [1.38, 0, 0]]);
      // Relaxed arms resting over lap with bent elbows
      addQuatTrack(7, [[-0.24, 0, 0], [-0.21, 0, 0], [-0.24, 0, 0], [-0.22, 0, 0], [-0.24, 0, 0]]);
      addQuatTrack(8, [[-0.58, 0, 0], [-0.52, 0, 0], [-0.58, 0, 0], [-0.54, 0, 0], [-0.58, 0, 0]]);
      addQuatTrack(9, [[-0.24, 0, 0], [-0.22, 0, 0], [-0.24, 0, 0], [-0.21, 0, 0], [-0.24, 0, 0]]);
      addQuatTrack(10, [[-0.58, 0, 0], [-0.54, 0, 0], [-0.58, 0, 0], [-0.52, 0, 0], [-0.58, 0, 0]]);
    } else {
      const {
        legAmp = 0,
        kneeSwing = 0.08,
        armAmp = 0,
        armBias = 0,
        elbowBend = -0.18,
        elbowAmp = 0.14,
        bobAmp = 0.004,
        hipsDrop = 0,
        spineLean = 0,
        spineYaw = 0,
      } = cfg;
      const baseH = hY - hipsDrop * s;
      addPosTrack(2, [
        [0, baseH, 0],
        [0, baseH + bobAmp, 0],
        [0, baseH, 0],
        [0, baseH + bobAmp, 0],
        [0, baseH, 0],
      ]);
      addQuatTrack(4, [
        [spineLean, 0, 0],
        [spineLean, spineYaw, 0],
        [spineLean, 0, 0],
        [spineLean, -spineYaw, 0],
        [spineLean, 0, 0],
      ]);
      addQuatTrack(6, [
        [-spineLean * 0.45, 0, 0],
        [-spineLean * 0.45, -spineYaw * 0.5, 0],
        [-spineLean * 0.45, 0, 0],
        [-spineLean * 0.45, spineYaw * 0.5, 0],
        [-spineLean * 0.45, 0, 0],
      ]);
      // Left leg: forward at t=0.25 (-legAmp), backward at t=0.75 (+legAmp)
      addQuatTrack(11, [
        [0, 0, 0],
        [-legAmp, 0, 0],
        [0, 0, 0],
        [legAmp, 0, 0],
        [0, 0, 0],
      ]);
      // Left knee bends on swing recovery (t=0 -> t=0.25 and back)
      addQuatTrack(12, [
        [kneeSwing * 0.65, 0, 0],
        [kneeSwing * 0.35, 0, 0],
        [kneeSwing * 0.15, 0, 0],
        [kneeSwing, 0, 0],
        [kneeSwing * 0.65, 0, 0],
      ]);
      // Right leg opposite phase
      addQuatTrack(13, [
        [0, 0, 0],
        [legAmp, 0, 0],
        [0, 0, 0],
        [-legAmp, 0, 0],
        [0, 0, 0],
      ]);
      addQuatTrack(14, [
        [kneeSwing * 0.15, 0, 0],
        [kneeSwing, 0, 0],
        [kneeSwing * 0.65, 0, 0],
        [kneeSwing * 0.35, 0, 0],
        [kneeSwing * 0.15, 0, 0],
      ]);
      // Left & Right arms swinging opposite to legs + realistic elbow curl
      addQuatTrack(7, [
        [armBias, 0, 0.04],
        [armBias + armAmp, 0, 0.04],
        [armBias, 0, 0.04],
        [armBias - armAmp, 0, 0.04],
        [armBias, 0, 0.04],
      ]);
      addQuatTrack(8, [
        [elbowBend, 0, 0],
        [elbowBend + elbowAmp * 0.4, 0, 0],
        [elbowBend, 0, 0],
        [elbowBend - elbowAmp, 0, 0],
        [elbowBend, 0, 0],
      ]);
      addQuatTrack(9, [
        [armBias, 0, -0.04],
        [armBias - armAmp, 0, -0.04],
        [armBias, 0, -0.04],
        [armBias + armAmp, 0, -0.04],
        [armBias, 0, -0.04],
      ]);
      addQuatTrack(10, [
        [elbowBend, 0, 0],
        [elbowBend - elbowAmp, 0, 0],
        [elbowBend, 0, 0],
        [elbowBend + elbowAmp * 0.4, 0, 0],
        [elbowBend, 0, 0],
      ]);
    }

    b.animations.push({ name, samplers, channels });
  };

  makeAnim('Idle', { legAmp: 0.01, kneeSwing: 0.05, armAmp: 0.03, elbowBend: -0.14, elbowAmp: 0.03, bobAmp: 0.003 });
  makeAnim('Wait', { legAmp: 0.0, kneeSwing: 0.04, armAmp: 0.04, armBias: -0.12, elbowBend: -0.26, elbowAmp: 0.05, bobAmp: 0.002 });
  makeAnim('Sit', { custom: 'Sit' });
  makeAnim('StandUp', { custom: 'StandUp' });
  makeAnim('WalkSlow', { legAmp: 0.34, kneeSwing: 0.45, armAmp: 0.26, elbowBend: -0.22, elbowAmp: 0.14, bobAmp: 0.009, spineYaw: 0.03 });
  makeAnim('Walk', { legAmp: 0.52, kneeSwing: 0.68, armAmp: 0.42, elbowBend: -0.32, elbowAmp: 0.22, bobAmp: 0.014, spineYaw: 0.06 });
  makeAnim('WalkFast', { legAmp: 0.68, kneeSwing: 0.85, armAmp: 0.56, elbowBend: -0.45, elbowAmp: 0.26, bobAmp: 0.02, spineLean: 0.05, spineYaw: 0.09 });
  makeAnim('Run', { legAmp: 0.86, kneeSwing: 1.15, armAmp: 0.78, armBias: -0.2, elbowBend: -0.92, elbowAmp: 0.3, bobAmp: 0.028, spineLean: 0.14, spineYaw: 0.12 });
  makeAnim('Talk', { legAmp: 0.015, kneeSwing: 0.05, armAmp: 0.22, armBias: -0.34, elbowBend: -0.68, elbowAmp: 0.26, bobAmp: 0.004, spineYaw: 0.07 });
  makeAnim('Shop', { legAmp: 0.02, kneeSwing: 0.06, armAmp: 0.16, armBias: -0.26, elbowBend: -0.52, elbowAmp: 0.18, bobAmp: 0.004 });
  makeAnim('Work', { legAmp: 0.02, kneeSwing: 0.06, armAmp: 0.28, armBias: -0.44, elbowBend: -0.74, elbowAmp: 0.24, bobAmp: 0.005 });

  return b.toGlbBuffer();
}

function buildPerimeterFenceGeoms(span = 1.62, wallH = 0.16, gateHalf = 0.27) {
  const half = span * 0.5;
  const segLen = Math.max(0.16, half - gateHalf);
  const segCenter = gateHalf + segLen * 0.5;
  return {
    walls: [
      boxMeshData(span, wallH, 0.045, 0, wallH * 0.5 + 0.02, -half),
      boxMeshData(0.045, wallH, span, -half, wallH * 0.5 + 0.02, 0),
      boxMeshData(0.045, wallH, span, half, wallH * 0.5 + 0.02, 0),
      boxMeshData(segLen, wallH, 0.045, -segCenter, wallH * 0.5 + 0.02, half),
      boxMeshData(segLen, wallH, 0.045, segCenter, wallH * 0.5 + 0.02, half),
    ],
    pillars: [
      boxMeshData(0.065, wallH * 1.32, 0.065, -gateHalf, wallH * 0.66 + 0.02, half),
      boxMeshData(0.065, wallH * 1.32, 0.065, gateHalf, wallH * 0.66 + 0.02, half),
    ],
    gate: [
      boxMeshData(0.42, wallH * 0.85, 0.022, -gateHalf - 0.22, wallH * 0.44 + 0.02, half + 0.03),
    ],
  };
}

function generateAllAssets() {
  ensureDir(path.join(OUT_DIR, 'characters'));
  ensureDir(path.join(OUT_DIR, 'buildings'));
  ensureDir(path.join(OUT_DIR, 'vehicles'));
  ensureDir(path.join(OUT_DIR, 'vegetation'));
  ensureDir(path.join(OUT_DIR, 'urban'));

  // 1. 14-Joint Stylized Skinned Characters
  for (const variant of ['adult', 'elder', 'youth']) {
    const buf = buildRiggedCitizenGlb(variant);
    fs.writeFileSync(path.join(OUT_DIR, 'characters', `citizen_${variant}_rigged.glb`), buf);
  }

  // 2. Sculpted Multi-Part Automotive Vehicles (Y=0 grounded, +Z forward, matching WORLD_SCALE.vehicleSpecs)
  // Cross-section extruded prism along Z (each slice: { z, halfW, yBottom, yTop })
  const extrudedProfileZ = (slices) => {
    const positions = [];
    const uvs = [];
    const indices = [];
    const ringPts = 4; // [BL, BR, TR, TL]
    for (let i = 0; i < slices.length; i++) {
      const s = slices[i];
      const v = i / Math.max(1, slices.length - 1);
      const pts = [
        [-s.halfW, s.yBottom, s.z],
        [s.halfW, s.yBottom, s.z],
        [s.halfW * (s.topScale ?? 1), s.yTop, s.z],
        [-s.halfW * (s.topScale ?? 1), s.yTop, s.z],
      ];
      for (let k = 0; k < ringPts; k++) {
        positions.push(pts[k][0], pts[k][1], pts[k][2]);
        uvs.push(k / 3, v);
      }
    }
    for (let i = 0; i < slices.length - 1; i++) {
      const a = i * 4;
      const b = (i + 1) * 4;
      // Right, Top, Left, Bottom quads
      indices.push(a + 1, a + 2, b + 2, a + 1, b + 2, b + 1);
      indices.push(a + 2, a + 3, b + 3, a + 2, b + 3, b + 2);
      indices.push(a + 3, a + 0, b + 0, a + 3, b + 0, b + 3);
      indices.push(a + 0, a + 1, b + 1, a + 0, b + 1, b + 0);
    }
    // Front (+Z last slice) and Back (-Z first slice) caps
    const last = (slices.length - 1) * 4;
    indices.push(last + 0, last + 1, last + 2, last + 0, last + 2, last + 3);
    indices.push(0, 2, 1, 0, 3, 2);
    const normals = computeSmoothNormals(positions, indices);
    return { positions, normals, uvs, indices };
  };

  const buildCarGlb = (spec) => {
    const hw = spec.w * 0.5;
    const hl = spec.l * 0.5;
    const y0 = spec.wr * 0.65;
    const beltY = spec.wr + spec.bh;
    const roofY = beltY + spec.ch;
    const isHatch = spec.style === 'hatch';
    const bodyGeoms = [
      extrudedProfileZ([
        { z: -hl, halfW: hw * 0.92, yBottom: y0 + 0.015, yTop: beltY - 0.01, topScale: 0.96 },
        { z: -hl * 0.72, halfW: hw, yBottom: y0, yTop: beltY, topScale: 0.97 },
        { z: hl * 0.28, halfW: hw, yBottom: y0, yTop: beltY, topScale: 0.97 },
        { z: hl * 0.82, halfW: hw * 0.95, yBottom: y0 + 0.01, yTop: beltY * 0.88, topScale: 0.94 },
        { z: hl, halfW: hw * 0.86, yBottom: y0 + 0.02, yTop: beltY * 0.76, topScale: 0.92 },
      ]),
      // Painted roof cap & side mirrors
      boxMeshData(spec.cw * 0.9, 0.016, isHatch ? spec.cl * 0.72 : spec.cl * 0.6, 0, roofY - 0.006, spec.cz - (isHatch ? 0.02 : 0.01)),
      boxMeshData(0.028, 0.020, 0.032, -hw - 0.012, beltY + 0.012, spec.cz + spec.cl * 0.28),
      boxMeshData(0.028, 0.020, 0.032, hw + 0.012, beltY + 0.012, spec.cz + spec.cl * 0.28),
    ];

    const cabSlices = isHatch
      ? [
          { z: spec.cz - spec.cl * 0.54, halfW: spec.cw * 0.5, yBottom: beltY - 0.005, yTop: roofY - 0.01, topScale: 0.86 },
          { z: spec.cz - spec.cl * 0.36, halfW: spec.cw * 0.5, yBottom: beltY - 0.005, yTop: roofY, topScale: 0.86 },
          { z: spec.cz + spec.cl * 0.22, halfW: spec.cw * 0.5, yBottom: beltY - 0.005, yTop: roofY, topScale: 0.86 },
          { z: spec.cz + spec.cl * 0.52, halfW: spec.cw * 0.5, yBottom: beltY - 0.005, yTop: beltY + 0.01, topScale: 0.88 },
        ]
      : [
          { z: spec.cz - spec.cl * 0.54, halfW: spec.cw * 0.5, yBottom: beltY - 0.005, yTop: beltY + 0.01, topScale: 0.86 },
          { z: spec.cz - spec.cl * 0.28, halfW: spec.cw * 0.5, yBottom: beltY - 0.005, yTop: roofY, topScale: 0.86 },
          { z: spec.cz + spec.cl * 0.22, halfW: spec.cw * 0.5, yBottom: beltY - 0.005, yTop: roofY, topScale: 0.86 },
          { z: spec.cz + spec.cl * 0.54, halfW: spec.cw * 0.5, yBottom: beltY - 0.005, yTop: beltY + 0.01, topScale: 0.88 },
        ];

    return buildStaticGlb(
      [
        { matName: 'mat_body', color: spec.bodyColor, roughness: 0.26, metalness: 0.45, geoms: bodyGeoms },
        { matName: 'mat_cabin', color: 0x1e293b, roughness: 0.12, metalness: 0.38, geoms: [extrudedProfileZ(cabSlices)] },
        {
          matName: 'mat_trim',
          color: 0x27272a,
          roughness: 0.65,
          metalness: 0.2,
          geoms: [
            boxMeshData(spec.w * 0.94, 0.032, 0.03, 0, y0 + 0.022, hl - 0.005), // Front bumper
            boxMeshData(spec.w * 0.94, 0.032, 0.03, 0, y0 + 0.022, -hl + 0.005), // Rear bumper
            boxMeshData(spec.w * 0.48, 0.028, 0.02, 0, y0 + 0.055, hl + 0.002), // Grille
          ],
        },
        {
          matName: 'mat_tires',
          color: 0x18181b,
          roughness: 0.88,
          metalness: 0.06,
          geoms: [
            cylinderMeshData(spec.wr, spec.wr, spec.ww, 12, -spec.w * 0.46, spec.wr, spec.ax, 0, Math.PI / 2),
            cylinderMeshData(spec.wr, spec.wr, spec.ww, 12, spec.w * 0.46, spec.wr, spec.ax, 0, Math.PI / 2),
            cylinderMeshData(spec.wr, spec.wr, spec.ww, 12, -spec.w * 0.46, spec.wr, -spec.ax, 0, Math.PI / 2),
            cylinderMeshData(spec.wr, spec.wr, spec.ww, 12, spec.w * 0.46, spec.wr, -spec.ax, 0, Math.PI / 2),
          ],
        },
        {
          matName: 'mat_rims',
          color: 0xcbd5e1,
          roughness: 0.28,
          metalness: 0.78,
          geoms: [
            cylinderMeshData(spec.wr * 0.56, spec.wr * 0.56, spec.ww + 0.004, 10, -spec.w * 0.46, spec.wr, spec.ax, 0, Math.PI / 2),
            cylinderMeshData(spec.wr * 0.56, spec.wr * 0.56, spec.ww + 0.004, 10, spec.w * 0.46, spec.wr, spec.ax, 0, Math.PI / 2),
            cylinderMeshData(spec.wr * 0.56, spec.wr * 0.56, spec.ww + 0.004, 10, -spec.w * 0.46, spec.wr, -spec.ax, 0, Math.PI / 2),
            cylinderMeshData(spec.wr * 0.56, spec.wr * 0.56, spec.ww + 0.004, 10, spec.w * 0.46, spec.wr, -spec.ax, 0, Math.PI / 2),
          ],
        },
        {
          matName: 'mat_headlights',
          color: 0xfef9c3,
          emissive: 0xfffbeb,
          roughness: 0.2,
          geoms: [
            boxMeshData(0.052, 0.028, 0.016, -spec.w * 0.34, spec.wr + spec.bh * 0.44, hl + 0.004),
            boxMeshData(0.052, 0.028, 0.016, spec.w * 0.34, spec.wr + spec.bh * 0.44, hl + 0.004),
          ],
        },
        {
          matName: 'mat_taillights',
          color: 0xdc2626,
          emissive: 0xef4444,
          roughness: 0.25,
          geoms: [
            boxMeshData(0.056, 0.030, 0.016, -spec.w * 0.34, spec.wr + spec.bh * 0.48, -hl - 0.004),
            boxMeshData(0.056, 0.030, 0.016, spec.w * 0.34, spec.wr + spec.bh * 0.48, -hl - 0.004),
          ],
        },
      ],
      spec.name,
    );
  };

  const buildBusGlb = () => {
    const w = 0.403, l = 1.56, wr = 0.072, ww = 0.048, ax = 0.47;
    const hw = w * 0.5, hl = l * 0.5;
    return buildStaticGlb(
      [
        {
          matName: 'mat_body',
          color: 0x2563eb,
          roughness: 0.3,
          metalness: 0.38,
          geoms: [
            extrudedProfileZ([
              { z: -hl, halfW: hw * 0.96, yBottom: 0.06, yTop: 0.48, topScale: 0.96 },
              { z: hl * 0.92, halfW: hw, yBottom: 0.06, yTop: 0.49, topScale: 0.96 },
              { z: hl, halfW: hw * 0.94, yBottom: 0.07, yTop: 0.45, topScale: 0.94 },
            ]),
            boxMeshData(w * 0.55, 0.035, 0.45, 0, 0.505, -0.1), // Roof AC pod
            boxMeshData(0.025, 0.045, 0.03, -hw - 0.014, 0.34, hl - 0.04),
            boxMeshData(0.025, 0.045, 0.03, hw + 0.014, 0.34, hl - 0.04),
          ],
        },
        {
          matName: 'mat_cabin',
          color: 0x1e293b,
          roughness: 0.14,
          metalness: 0.35,
          geoms: [
            boxMeshData(w * 1.01, 0.14, l * 0.88, 0, 0.35, 0.02), // Continuous panoramic window strip
            boxMeshData(w * 0.9, 0.18, 0.03, 0, 0.33, hl - 0.01), // Front windshield
          ],
        },
        {
          matName: 'mat_trim',
          color: 0x1e293b,
          roughness: 0.7,
          geoms: [
            boxMeshData(w * 0.98, 0.04, 0.04, 0, 0.08, hl + 0.004),
            boxMeshData(w * 0.98, 0.04, 0.04, 0, 0.08, -hl - 0.004),
          ],
        },
        {
          matName: 'mat_tires',
          color: 0x18181b,
          roughness: 0.88,
          geoms: [
            cylinderMeshData(wr, wr, ww, 12, -w * 0.46, wr, ax, 0, Math.PI / 2),
            cylinderMeshData(wr, wr, ww, 12, w * 0.46, wr, ax, 0, Math.PI / 2),
            cylinderMeshData(wr, wr, ww, 12, -w * 0.46, wr, -ax, 0, Math.PI / 2),
            cylinderMeshData(wr, wr, ww, 12, w * 0.46, wr, -ax, 0, Math.PI / 2),
          ],
        },
        {
          matName: 'mat_rims',
          color: 0xcbd5e1,
          roughness: 0.3,
          metalness: 0.75,
          geoms: [
            cylinderMeshData(wr * 0.54, wr * 0.54, ww + 0.004, 10, -w * 0.46, wr, ax, 0, Math.PI / 2),
            cylinderMeshData(wr * 0.54, wr * 0.54, ww + 0.004, 10, w * 0.46, wr, ax, 0, Math.PI / 2),
            cylinderMeshData(wr * 0.54, wr * 0.54, ww + 0.004, 10, -w * 0.46, wr, -ax, 0, Math.PI / 2),
            cylinderMeshData(wr * 0.54, wr * 0.54, ww + 0.004, 10, w * 0.46, wr, -ax, 0, Math.PI / 2),
          ],
        },
        {
          matName: 'mat_headlights',
          color: 0xfef9c3,
          emissive: 0xfffbeb,
          geoms: [
            boxMeshData(0.06, 0.032, 0.015, -w * 0.34, 0.14, hl + 0.008),
            boxMeshData(0.06, 0.032, 0.015, w * 0.34, 0.14, hl + 0.008),
          ],
        },
        {
          matName: 'mat_taillights',
          color: 0xdc2626,
          emissive: 0xef4444,
          geoms: [
            boxMeshData(0.06, 0.034, 0.015, -w * 0.36, 0.16, -hl - 0.006),
            boxMeshData(0.06, 0.034, 0.015, w * 0.36, 0.16, -hl - 0.006),
          ],
        },
      ],
      'CityBus',
    );
  };

  const buildTruckGlb = () => {
    const w = 0.392, l = 1.3, wr = 0.072, ww = 0.048, ax = 0.38;
    const hw = w * 0.5, hl = l * 0.5;
    return buildStaticGlb(
      [
        {
          matName: 'mat_body',
          color: 0xd97706,
          roughness: 0.32,
          metalness: 0.42,
          geoms: [
            // Front sculpted cab
            extrudedProfileZ([
              { z: 0.24, halfW: hw * 0.94, yBottom: 0.08, yTop: 0.43, topScale: 0.94 },
              { z: hl * 0.88, halfW: hw * 0.94, yBottom: 0.08, yTop: 0.42, topScale: 0.92 },
              { z: hl, halfW: hw * 0.88, yBottom: 0.09, yTop: 0.27, topScale: 0.9 },
            ]),
            boxMeshData(0.024, 0.05, 0.025, -hw - 0.012, 0.30, hl - 0.12),
            boxMeshData(0.024, 0.05, 0.025, hw + 0.012, 0.30, hl - 0.12),
          ],
        },
        {
          matName: 'mat_cargo',
          color: 0xf1f5f9,
          roughness: 0.55,
          metalness: 0.18,
          geoms: [boxMeshData(w * 0.98, 0.33, 0.86, 0, 0.285, -0.21)],
        },
        {
          matName: 'mat_cabin',
          color: 0x1e293b,
          roughness: 0.14,
          metalness: 0.35,
          geoms: [
            boxMeshData(w * 0.86, 0.11, 0.16, 0, 0.34, hl - 0.12),
          ],
        },
        {
          matName: 'mat_trim',
          color: 0x27272a,
          roughness: 0.72,
          geoms: [
            boxMeshData(w * 0.92, 0.04, l * 0.96, 0, 0.085, 0),
          ],
        },
        {
          matName: 'mat_tires',
          color: 0x18181b,
          roughness: 0.88,
          geoms: [
            cylinderMeshData(wr, wr, ww, 12, -w * 0.46, wr, ax, 0, Math.PI / 2),
            cylinderMeshData(wr, wr, ww, 12, w * 0.46, wr, ax, 0, Math.PI / 2),
            cylinderMeshData(wr, wr, ww, 12, -w * 0.46, wr, -ax, 0, Math.PI / 2),
            cylinderMeshData(wr, wr, ww, 12, w * 0.46, wr, -ax, 0, Math.PI / 2),
          ],
        },
        {
          matName: 'mat_rims',
          color: 0xcbd5e1,
          roughness: 0.3,
          metalness: 0.75,
          geoms: [
            cylinderMeshData(wr * 0.54, wr * 0.54, ww + 0.004, 10, -w * 0.46, wr, ax, 0, Math.PI / 2),
            cylinderMeshData(wr * 0.54, wr * 0.54, ww + 0.004, 10, w * 0.46, wr, ax, 0, Math.PI / 2),
            cylinderMeshData(wr * 0.54, wr * 0.54, ww + 0.004, 10, -w * 0.46, wr, -ax, 0, Math.PI / 2),
            cylinderMeshData(wr * 0.54, wr * 0.54, ww + 0.004, 10, w * 0.46, wr, -ax, 0, Math.PI / 2),
          ],
        },
        {
          matName: 'mat_headlights',
          color: 0xfef9c3,
          emissive: 0xfffbeb,
          geoms: [
            boxMeshData(0.055, 0.03, 0.015, -w * 0.34, 0.14, hl + 0.006),
            boxMeshData(0.055, 0.03, 0.015, w * 0.34, 0.14, hl + 0.006),
          ],
        },
        {
          matName: 'mat_taillights',
          color: 0xdc2626,
          emissive: 0xef4444,
          geoms: [
            boxMeshData(0.055, 0.032, 0.015, -w * 0.36, 0.14, -hl - 0.005),
            boxMeshData(0.055, 0.032, 0.015, w * 0.36, 0.14, -hl - 0.005),
          ],
        },
      ],
      'CargoTruck',
    );
  };

  fs.writeFileSync(
    path.join(OUT_DIR, 'vehicles', 'hatchback.glb'),
    buildCarGlb({ name: 'Hatchback', style: 'hatch', w: 0.292, bh: 0.108, l: 0.65, cw: 0.246, ch: 0.088, cl: 0.37, cz: -0.05, wr: 0.054, ww: 0.038, ax: 0.195, bodyColor: 0xe2e8f0 }),
  );
  fs.writeFileSync(
    path.join(OUT_DIR, 'vehicles', 'sedan.glb'),
    buildCarGlb({ name: 'Sedan', style: 'sedan', w: 0.303, bh: 0.104, l: 0.75, cw: 0.252, ch: 0.086, cl: 0.36, cz: -0.02, wr: 0.056, ww: 0.038, ax: 0.23, bodyColor: 0x94a3b8 }),
  );
  fs.writeFileSync(
    path.join(OUT_DIR, 'vehicles', 'city_bus.glb'),
    buildBusGlb(),
  );
  fs.writeFileSync(
    path.join(OUT_DIR, 'vehicles', 'cargo_truck.glb'),
    buildTruckGlb(),
  );

  // 3. Sculpted Organic Vegetation (non-spherical multi-fork Ipê & arched-frond Palm)
  const ipeDeform = (seed) => (nx, ny, nz, theta) => {
    const wave = 1 + 0.14 * Math.sin(theta * 3 + seed) + 0.1 * Math.cos(ny * 5 + seed * 1.7);
    const flatBase = ny < -0.25 ? 0.76 : 1.0;
    return { sx: wave, sy: flatBase, sz: wave * (0.94 + 0.08 * Math.sin(nz * 4)) };
  };
  fs.writeFileSync(
    path.join(OUT_DIR, 'vegetation', 'ipe_tree.glb'),
    buildStaticGlb(
      [
        {
          matName: 'mat_bark',
          color: 0x5c3f28,
          roughness: 0.92,
          geoms: [
            loftTubeMeshData([
              { y: 0.0, rx: 0.092, rz: 0.086 },
              { y: 0.12, rx: 0.066, rz: 0.062 },
              { y: 0.32, cx: 0.015, rx: 0.052, rz: 0.05 },
              { y: 0.54, cx: 0.025, cz: 0.01, rx: 0.036, rz: 0.036 },
            ], 10),
            transformGeom(cylinderMeshData(0.02, 0.035, 0.28, 8), { tx: 0.085, ty: 0.56, tz: 0.03, rz: -0.58, rx: 0.2 }),
            transformGeom(cylinderMeshData(0.018, 0.032, 0.26, 8), { tx: -0.078, ty: 0.54, tz: -0.04, rz: 0.52, rx: -0.25 }),
            transformGeom(cylinderMeshData(0.016, 0.028, 0.22, 8), { tx: -0.02, ty: 0.58, tz: 0.075, rx: 0.55 }),
          ],
        },
        {
          matName: 'mat_canopy',
          color: 0x4a7f3c,
          roughness: 0.84,
          geoms: [
            sculptedEllipsoidMeshData(0.30, 0.21, 0.28, 8, 12, 0.02, 0.72, 0.01, ipeDeform(1.1)),
            sculptedEllipsoidMeshData(0.24, 0.17, 0.22, 7, 10, 0.18, 0.67, 0.08, ipeDeform(2.4)),
            sculptedEllipsoidMeshData(0.23, 0.17, 0.22, 7, 10, -0.17, 0.65, -0.09, ipeDeform(3.7)),
            sculptedEllipsoidMeshData(0.20, 0.16, 0.20, 7, 10, -0.04, 0.70, 0.16, ipeDeform(4.9)),
            sculptedEllipsoidMeshData(0.22, 0.16, 0.21, 7, 10, 0.04, 0.84, -0.03, ipeDeform(6.2)),
          ],
        },
      ],
      'IpeTree',
    ),
  );

  const palmFronds = [];
  for (let i = 0; i < 9; i++) {
    const ang = (i / 9) * Math.PI * 2 + (i % 2) * 0.14;
    const len = 0.44 + (i % 3) * 0.04;
    palmFronds.push(curvedFrondMeshData(len, 0.115, 0.18 + (i % 2) * 0.05, ang, 0.04, 1.07, 0));
  }
  fs.writeFileSync(
    path.join(OUT_DIR, 'vegetation', 'palm_tree.glb'),
    buildStaticGlb(
      [
        {
          matName: 'mat_palm_trunk',
          color: 0x7a5c3e,
          roughness: 0.9,
          geoms: [
            loftTubeMeshData([
              { y: 0.0, cx: 0, rx: 0.072, rz: 0.072 },
              { y: 0.18, cx: -0.012, rx: 0.058, rz: 0.058 },
              { y: 0.38, cx: -0.015, rx: 0.052, rz: 0.052 },
              { y: 0.58, cx: -0.005, rx: 0.046, rz: 0.046 },
              { y: 0.78, cx: 0.014, rx: 0.041, rz: 0.041 },
              { y: 0.96, cx: 0.032, rx: 0.036, rz: 0.036 },
              { y: 1.09, cx: 0.040, rx: 0.044, rz: 0.044 },
            ], 10),
          ],
        },
        {
          matName: 'mat_palm_frond',
          color: 0x4b7f36,
          roughness: 0.76,
          geoms: palmFronds,
        },
      ],
      'PalmTree',
    ),
  );

  // 4. Sculpted Urban Props (Y=0 grounded)
  // Bench backrest sits on +Z (+0.038) so seated citizen facing -Z sits cleanly on the slats
  fs.writeFileSync(
    path.join(OUT_DIR, 'urban', 'park_bench.glb'),
    buildStaticGlb(
      [
        {
          matName: 'mat_bench_wood',
          color: 0x9c6b3f,
          roughness: 0.74,
          geoms: [
            // 3 seat slats
            boxMeshData(0.24, 0.012, 0.022, 0, 0.072, -0.026),
            boxMeshData(0.24, 0.012, 0.022, 0, 0.074, 0.0),
            boxMeshData(0.24, 0.012, 0.022, 0, 0.076, 0.024),
            // 2 tilted backrest slats along +Z side
            transformGeom(boxMeshData(0.24, 0.020, 0.012), { tx: 0, ty: 0.112, tz: 0.036, rx: -0.14 }),
            transformGeom(boxMeshData(0.24, 0.022, 0.012), { tx: 0, ty: 0.138, tz: 0.040, rx: -0.14 }),
          ],
        },
        {
          matName: 'mat_bench_iron',
          color: 0x1e293b,
          roughness: 0.45,
          metalness: 0.72,
          geoms: [
            // Side leg frames + contoured backrest uprights + armrests
            boxMeshData(0.016, 0.072, 0.072, -0.102, 0.036, -0.002),
            boxMeshData(0.016, 0.072, 0.072, 0.102, 0.036, -0.002),
            transformGeom(boxMeshData(0.014, 0.078, 0.016), { tx: -0.102, ty: 0.108, tz: 0.036, rx: -0.14 }),
            transformGeom(boxMeshData(0.014, 0.078, 0.016), { tx: 0.102, ty: 0.108, tz: 0.036, rx: -0.14 }),
            boxMeshData(0.018, 0.012, 0.076, -0.108, 0.098, 0.002),
            boxMeshData(0.018, 0.012, 0.076, 0.108, 0.098, 0.002),
          ],
        },
      ],
      'ParkBench',
    ),
  );
  fs.writeFileSync(
    path.join(OUT_DIR, 'urban', 'street_lamp.glb'),
    buildStaticGlb(
      [
        {
          matName: 'mat_pole',
          color: 0x263241,
          roughness: 0.42,
          metalness: 0.72,
          geoms: [
            // Fluted plinth collar + tapered pole + angled gooseneck bracket extending along +X
            loftTubeMeshData([
              { y: 0.0, rx: 0.046, rz: 0.046 },
              { y: 0.08, rx: 0.036, rz: 0.036 },
              { y: 0.12, rx: 0.025, rz: 0.025 },
              { y: 0.73, rx: 0.016, rz: 0.016 },
            ], 10),
            transformGeom(cylinderMeshData(0.012, 0.015, 0.16, 8), { tx: 0.068, ty: 0.745, tz: 0, rz: -1.32 }),
            boxMeshData(0.085, 0.020, 0.056, 0.145, 0.752, 0),
          ],
        },
        {
          matName: 'mat_bulb',
          color: 0xfef3c7,
          emissive: 0xfde68a,
          roughness: 0.2,
          geoms: [
            boxMeshData(0.068, 0.018, 0.042, 0.145, 0.736, 0),
          ],
        },
      ],
      'StreetLamp',
    ),
  );

  // 5. Buildings (Y=0 grounded, +Z entrance side)
  // Three upgraded Warm Brazilian Contemporary reference residences matching worldRegistry.ts colliders 1:1
  const popFence = buildPerimeterFenceGeoms(1.62, 0.16, 0.27);
  const medFence = buildPerimeterFenceGeoms(1.74, 0.18, 0.27);
  const condoFence = buildPerimeterFenceGeoms(1.80, 0.20, 0.27);

  const buildingConfigs = [
    {
      file: 'casa_popular.glb',
      name: 'CasaPopular',
      parts: [
        {
          matName: 'mat_yard',
          color: 0x7ea36b,
          roughness: 0.92,
          geoms: [
            boxMeshData(1.68, 0.03, 1.68, 0, 0.015, 0),
          ],
        },
        {
          matName: 'mat_plinth',
          color: 0xc27f5c,
          roughness: 0.86,
          geoms: [
            boxMeshData(0.42, 0.036, 0.92, 0, 0.034, 0.40), // Front garden walk to gate
            boxMeshData(1.10, 0.08, 0.96, 0, 0.065, -0.08),  // Masonry plinth
            boxMeshData(0.24, 0.04, 0.07, -0.32, 0.17, 0.425), // Planter box left
            boxMeshData(0.24, 0.04, 0.07, 0.32, 0.17, 0.425),  // Planter box right
          ],
        },
        {
          matName: 'mat_wall',
          color: 0xf5ebd8,
          roughness: 0.82,
          geoms: [
            boxMeshData(1.06, 0.48, 0.92, 0, 0.34, -0.08),
            boxMeshData(0.92, 0.05, 0.22, 0, 0.065, 0.44), // Front veranda step
            ...popFence.walls,
            ...popFence.pillars,
          ],
        },
        {
          matName: 'mat_roof',
          color: 0xc05b3a,
          roughness: 0.74,
          geoms: [
            gablePrismMeshData(1.22, 0.36, 1.08, 0, 0.58, -0.08),
            transformGeom(boxMeshData(0.96, 0.04, 0.28), { tx: 0, ty: 0.44, tz: 0.46, rx: 0.14 }), // Veranda clay canopy
          ],
        },
        {
          matName: 'mat_wood',
          color: 0x6f4324,
          roughness: 0.66,
          geoms: [
            boxMeshData(0.18, 0.35, 0.032, 0, 0.255, 0.39), // Front wooden door at x=0
            cylinderMeshData(0.024, 0.028, 0.34, 8, -0.36, 0.26, 0.52), // Porch post L
            cylinderMeshData(0.024, 0.028, 0.34, 8, 0.36, 0.26, 0.52),  // Porch post R
            // Window shutters
            boxMeshData(0.05, 0.19, 0.025, -0.45, 0.33, 0.392),
            boxMeshData(0.05, 0.19, 0.025, -0.19, 0.33, 0.392),
            boxMeshData(0.05, 0.19, 0.025, 0.19, 0.33, 0.392),
            boxMeshData(0.05, 0.19, 0.025, 0.45, 0.33, 0.392),
            ...popFence.gate,
          ],
        },
        {
          matName: 'mat_window',
          color: 0x93c5fd,
          roughness: 0.15,
          metalness: 0.22,
          geoms: [
            boxMeshData(0.20, 0.18, 0.028, -0.32, 0.33, 0.388),
            boxMeshData(0.20, 0.18, 0.028, 0.32, 0.33, 0.388),
            boxMeshData(0.22, 0.16, 0.028, -0.535, 0.34, -0.08),
            boxMeshData(0.22, 0.16, 0.028, 0.535, 0.34, -0.08),
          ],
        },
        {
          matName: 'mat_garden',
          color: 0x4b7f36,
          roughness: 0.88,
          geoms: [
            sculptedEllipsoidMeshData(0.14, 0.10, 0.14, 6, 8, -0.58, 0.10, 0.58),
            sculptedEllipsoidMeshData(0.16, 0.12, 0.15, 6, 8, 0.58, 0.11, -0.48),
          ],
        },
      ],
    },
    {
      file: 'casa_media.glb',
      name: 'CasaMedia',
      parts: [
        {
          matName: 'mat_yard',
          color: 0x789c62,
          roughness: 0.9,
          geoms: [
            boxMeshData(1.76, 0.03, 1.76, 0, 0.015, 0),
          ],
        },
        {
          matName: 'mat_driveway',
          color: 0xcbd5e1,
          roughness: 0.84,
          geoms: [
            boxMeshData(0.46, 0.04, 1.18, 0.46, 0.035, 0.24), // Carport apron
            boxMeshData(0.40, 0.04, 0.62, 0.0, 0.035, 0.54),  // Entry walk to x=0 gate
            boxMeshData(1.12, 0.10, 1.08, -0.14, 0.08, -0.04),
            ...medFence.pillars,
          ],
        },
        {
          matName: 'mat_wall',
          color: 0xf7efe3,
          roughness: 0.8,
          geoms: [
            boxMeshData(1.06, 0.72, 1.04, -0.14, 0.48, -0.04), // Main two-story volume
            boxMeshData(0.44, 0.42, 0.84, 0.46, 0.25, 0.06),   // Garage/carport wing
            boxMeshData(0.84, 0.05, 0.22, -0.14, 0.49, 0.54),  // Upper balcony deck
            ...medFence.walls,
          ],
        },
        {
          matName: 'mat_roof',
          color: 0xb95838,
          roughness: 0.74,
          geoms: [
            gablePrismMeshData(1.20, 0.40, 1.18, -0.14, 0.84, -0.04),
            boxMeshData(0.50, 0.05, 0.90, 0.46, 0.48, 0.06), // Carport cornice
          ],
        },
        {
          matName: 'mat_wood',
          color: 0x7c4926,
          roughness: 0.65,
          geoms: [
            boxMeshData(0.20, 0.36, 0.034, 0, 0.27, 0.485), // Front wooden door centered at x=0
            // Pergola timber beams over carport terrace
            boxMeshData(0.46, 0.035, 0.045, 0.46, 0.525, -0.22),
            boxMeshData(0.46, 0.035, 0.045, 0.46, 0.525, 0.0),
            boxMeshData(0.46, 0.035, 0.045, 0.46, 0.525, 0.22),
            boxMeshData(0.46, 0.035, 0.045, 0.46, 0.525, 0.42),
            // Front porch timber pillars
            cylinderMeshData(0.025, 0.028, 0.40, 8, -0.44, 0.28, 0.54),
            cylinderMeshData(0.025, 0.028, 0.40, 8, 0.16, 0.28, 0.54),
            // Garage metallic/wood slats
            boxMeshData(0.36, 0.32, 0.035, 0.46, 0.22, 0.485),
            ...medFence.gate,
          ],
        },
        {
          matName: 'mat_window',
          color: 0x93c5fd,
          roughness: 0.14,
          metalness: 0.25,
          geoms: [
            boxMeshData(0.68, 0.24, 0.03, -0.14, 0.67, 0.482),  // Upper balcony window
            boxMeshData(0.76, 0.12, 0.024, -0.14, 0.57, 0.64),  // Glass balcony balustrade
            boxMeshData(0.26, 0.20, 0.03, -0.36, 0.29, 0.482),  // Lower front window
          ],
        },
        {
          matName: 'mat_garden',
          color: 0x457933,
          roughness: 0.88,
          geoms: [
            sculptedEllipsoidMeshData(0.18, 0.12, 0.16, 6, 8, -0.58, 0.11, 0.58),
            sculptedEllipsoidMeshData(0.20, 0.16, 0.18, 6, 8, -0.62, 0.14, -0.56),
          ],
        },
      ],
    },
    {
      file: 'condominio.glb',
      name: 'Condominio',
      parts: [
        {
          matName: 'mat_plinth',
          color: 0xd6d3cd,
          roughness: 0.86,
          geoms: [
            boxMeshData(1.82, 0.04, 1.82, 0, 0.02, 0),
            boxMeshData(0.46, 0.04, 0.08, 0, 0.41, 0.62), // Elevated portico canopy overhead (leaves ground walkway clear)
            ...condoFence.pillars,
          ],
        },
        {
          matName: 'mat_tower',
          color: 0xf1e8da,
          roughness: 0.78,
          geoms: [
            boxMeshData(0.58, 1.38, 1.12, -0.44, 0.73, -0.12), // West residential block
            boxMeshData(0.58, 1.38, 1.12, 0.44, 0.73, -0.12),  // East residential block
            boxMeshData(0.36, 1.16, 0.86, 0, 0.62, -0.22),     // Recessed central atrium
            // Protruding floor slab balconies
            boxMeshData(0.46, 0.045, 0.12, -0.44, 0.58, 0.49),
            boxMeshData(0.46, 0.045, 0.12, -0.44, 0.98, 0.49),
            boxMeshData(0.46, 0.045, 0.12, 0.44, 0.58, 0.49),
            boxMeshData(0.46, 0.045, 0.12, 0.44, 0.98, 0.49),
            ...condoFence.walls,
          ],
        },
        {
          matName: 'mat_roof',
          color: 0xb85838,
          roughness: 0.74,
          geoms: [
            gablePrismMeshData(0.66, 0.24, 1.20, -0.44, 1.42, -0.12),
            gablePrismMeshData(0.66, 0.24, 1.20, 0.44, 1.42, -0.12),
            boxMeshData(0.44, 0.06, 0.94, 0, 1.22, -0.22),
          ],
        },
        {
          matName: 'mat_wood',
          color: 0x7c4926,
          roughness: 0.65,
          geoms: [
            // Portico side columns (outside central |x| <= 0.22 walkway)
            cylinderMeshData(0.025, 0.028, 0.36, 8, -0.20, 0.21, 0.62),
            cylinderMeshData(0.025, 0.028, 0.36, 8, 0.20, 0.21, 0.62),
            // Vertical timber brise-soleil screens
            boxMeshData(0.03, 0.78, 0.04, -0.68, 0.82, 0.45),
            boxMeshData(0.03, 0.78, 0.04, 0.68, 0.82, 0.45),
            boxMeshData(0.24, 0.34, 0.035, 0, 0.21, 0.22), // Atrium central wooden entrance doors
            ...condoFence.gate,
          ],
        },
        {
          matName: 'mat_glass',
          color: 0x7dd3fc,
          roughness: 0.14,
          metalness: 0.26,
          geoms: [
            boxMeshData(0.44, 0.76, 0.03, -0.44, 0.82, 0.445),
            boxMeshData(0.44, 0.76, 0.03, 0.44, 0.82, 0.445),
            boxMeshData(0.24, 0.72, 0.03, 0, 0.76, 0.22),
            // Balcony glass railings
            boxMeshData(0.44, 0.10, 0.02, -0.44, 0.65, 0.54),
            boxMeshData(0.44, 0.10, 0.02, -0.44, 1.05, 0.54),
            boxMeshData(0.44, 0.10, 0.02, 0.44, 0.65, 0.54),
            boxMeshData(0.44, 0.10, 0.02, 0.44, 1.05, 0.54),
          ],
        },
        {
          matName: 'mat_garden',
          color: 0x4b7f36,
          roughness: 0.88,
          geoms: [
            boxMeshData(0.26, 0.07, 0.22, -0.52, 0.075, 0.58),
            boxMeshData(0.26, 0.07, 0.22, 0.52, 0.075, 0.58),
            sculptedEllipsoidMeshData(0.14, 0.12, 0.14, 6, 8, -0.52, 0.15, 0.58),
            sculptedEllipsoidMeshData(0.14, 0.12, 0.14, 6, 8, 0.52, 0.15, 0.58),
          ],
        },
      ],
    },
    {
      file: 'padaria.glb',
      name: 'Padaria',
      parts: [
        { matName: 'mat_pave', color: 0xdad5c8, roughness: 0.88, geoms: [boxMeshData(1.78, 0.025, 1.78, 0, 0.012, 0)] },
        {
          matName: 'mat_wall',
          color: 0xfef3c7,
          roughness: 0.82,
          geoms: [
            boxMeshData(1.32, 0.72, 1.08, 0, 0.38, -0.08),
            boxMeshData(1.38, 0.07, 1.14, 0, 0.77, -0.08), // Cornice parapet
          ],
        },
        {
          matName: 'mat_awning',
          color: 0xc2410c,
          roughness: 0.7,
          geoms: [
            transformGeom(boxMeshData(1.26, 0.06, 0.36), { tx: 0, ty: 0.46, tz: 0.56, rx: 0.18 }),
            cylinderMeshData(0.22, 0.24, 0.04, 12, -0.44, 0.34, 0.68), // Cafe umbrella canopy matching cafe_${b.id}
          ],
        },
        {
          matName: 'mat_wood',
          color: 0x78350f,
          roughness: 0.62,
          geoms: [
            boxMeshData(0.24, 0.38, 0.032, 0.08, 0.21, 0.47), // Front door
            cylinderMeshData(0.08, 0.08, 0.015, 10, -0.44, 0.14, 0.68), // Cafe bistro table top
            cylinderMeshData(0.012, 0.014, 0.33, 8, -0.44, 0.18, 0.68), // Umbrella pole
            boxMeshData(0.055, 0.045, 0.055, -0.56, 0.06, 0.68), // Bistro chair L
            boxMeshData(0.055, 0.045, 0.055, -0.32, 0.06, 0.68), // Bistro chair R
            boxMeshData(0.68, 0.10, 0.04, 0, 0.64, 0.475), // Bakery signboard
          ],
        },
        {
          matName: 'mat_glass',
          color: 0xbae6fd,
          roughness: 0.14,
          metalness: 0.22,
          geoms: [
            boxMeshData(0.46, 0.24, 0.03, -0.34, 0.26, 0.47), // Pastry vitrine
            boxMeshData(0.26, 0.22, 0.03, 0.44, 0.27, 0.47),
          ],
        },
        {
          matName: 'mat_garden',
          color: 0x4b7f36,
          roughness: 0.88,
          geoms: [
            sculptedEllipsoidMeshData(0.11, 0.09, 0.11, 5, 7, 0.56, 0.10, 0.62),
          ],
        },
      ],
    },
    {
      file: 'mercado.glb',
      name: 'Mercado',
      parts: [
        { matName: 'mat_pave', color: 0xcbd5e1, roughness: 0.88, geoms: [boxMeshData(1.82, 0.025, 1.82, 0, 0.012, 0)] },
        { matName: 'mat_wall', color: 0xf1f5f9, roughness: 0.78, geoms: [boxMeshData(1.52, 0.84, 1.28, 0, 0.44, -0.08)] },
        {
          matName: 'mat_accent',
          color: 0x15803d,
          roughness: 0.55,
          geoms: [
            boxMeshData(1.56, 0.18, 1.32, 0, 0.90, -0.08),
            boxMeshData(1.48, 0.05, 0.26, 0, 0.48, 0.62), // Entrance canopy
            boxMeshData(0.16, 0.08, 0.12, -0.60, 0.08, 0.66), // Produce crate L
            boxMeshData(0.16, 0.08, 0.12, 0.60, 0.08, 0.66), // Produce crate R
          ],
        },
        { matName: 'mat_door', color: 0x0f172a, roughness: 0.25, geoms: [boxMeshData(0.36, 0.40, 0.04, 0, 0.22, 0.57)] },
        {
          matName: 'mat_glass',
          color: 0x7dd3fc,
          roughness: 0.14,
          metalness: 0.22,
          geoms: [
            boxMeshData(0.40, 0.28, 0.03, -0.48, 0.28, 0.57),
            boxMeshData(0.40, 0.28, 0.03, 0.48, 0.28, 0.57),
          ],
        },
      ],
    },
    {
      file: 'escola.glb',
      name: 'Escola',
      parts: [
        { matName: 'mat_court', color: 0xd6d3c9, roughness: 0.88, geoms: [boxMeshData(1.84, 0.025, 1.84, 0, 0.012, 0)] },
        {
          matName: 'mat_wall',
          color: 0xfef9e7,
          roughness: 0.8,
          geoms: [
            boxMeshData(1.6, 0.96, 1.38, 0, 0.5, -0.06),
            boxMeshData(0.54, 0.05, 0.26, 0, 0.48, 0.68), // Entrance portico slab
          ],
        },
        {
          matName: 'mat_roof',
          color: 0x1d4ed8,
          roughness: 0.6,
          geoms: [
            gablePrismMeshData(1.66, 0.28, 1.44, 0, 0.98, -0.06),
            boxMeshData(0.28, 0.26, 0.24, 0, 1.24, 0.36), // Clock tower cupola
          ],
        },
        {
          matName: 'mat_door',
          color: 0x7c2d12,
          roughness: 0.65,
          geoms: [
            boxMeshData(0.34, 0.42, 0.04, 0, 0.23, 0.64),
            cylinderMeshData(0.022, 0.026, 0.44, 8, -0.22, 0.24, 0.74),
            cylinderMeshData(0.022, 0.026, 0.44, 8, 0.22, 0.24, 0.74),
          ],
        },
        {
          matName: 'mat_glass',
          color: 0x93c5fd,
          roughness: 0.15,
          geoms: [
            boxMeshData(0.46, 0.24, 0.03, -0.48, 0.62, 0.64),
            boxMeshData(0.46, 0.24, 0.03, 0.48, 0.62, 0.64),
            boxMeshData(0.46, 0.20, 0.03, -0.48, 0.28, 0.64),
            boxMeshData(0.46, 0.20, 0.03, 0.48, 0.28, 0.64),
          ],
        },
        {
          matName: 'mat_garden',
          color: 0x4b7f36,
          roughness: 0.88,
          geoms: [
            sculptedEllipsoidMeshData(0.14, 0.10, 0.12, 5, 7, -0.66, 0.11, 0.72),
            sculptedEllipsoidMeshData(0.14, 0.10, 0.12, 5, 7, 0.66, 0.11, 0.72),
          ],
        },
      ],
    },
    {
      file: 'prefeitura.glb',
      name: 'Prefeitura',
      parts: [
        {
          matName: 'mat_steps',
          color: 0xe2e8f0,
          roughness: 0.8,
          geoms: [
            boxMeshData(1.82, 0.05, 1.72, 0, 0.025, 0),
            boxMeshData(0.96, 0.04, 0.36, 0, 0.07, 0.56), // Grand front stair landing
          ],
        },
        {
          matName: 'mat_wall',
          color: 0xf8fafc,
          roughness: 0.72,
          geoms: [
            boxMeshData(1.52, 1.08, 1.14, 0, 0.59, -0.08),
            gablePrismMeshData(1.14, 0.22, 0.36, 0, 0.98, 0.46), // Classical pediment
          ],
        },
        {
          matName: 'mat_columns',
          color: 0xcbd5e1,
          roughness: 0.6,
          geoms: [
            cylinderMeshData(0.048, 0.056, 0.88, 10, -0.46, 0.52, 0.54),
            cylinderMeshData(0.048, 0.056, 0.88, 10, -0.18, 0.52, 0.54),
            cylinderMeshData(0.048, 0.056, 0.88, 10, 0.18, 0.52, 0.54),
            cylinderMeshData(0.048, 0.056, 0.88, 10, 0.46, 0.52, 0.54),
          ],
        },
        {
          matName: 'mat_dome',
          color: 0x496b57,
          roughness: 0.45,
          metalness: 0.35,
          geoms: [
            boxMeshData(1.58, 0.12, 1.24, 0, 1.18, -0.04),
            cylinderMeshData(0.32, 0.35, 0.14, 14, 0, 1.28, -0.08),
            sculptedEllipsoidMeshData(0.32, 0.3, 0.32, 8, 12, 0, 1.38, -0.08),
            cylinderMeshData(0.04, 0.06, 0.14, 8, 0, 1.68, -0.08),
          ],
        },
        { matName: 'mat_door', color: 0x334155, roughness: 0.45, geoms: [boxMeshData(0.32, 0.44, 0.04, 0, 0.30, 0.5)] },
        {
          matName: 'mat_glass',
          color: 0x7dd3fc,
          roughness: 0.16,
          geoms: [
            boxMeshData(0.24, 0.28, 0.03, -0.58, 0.68, 0.5),
            boxMeshData(0.24, 0.28, 0.03, 0.58, 0.68, 0.5),
          ],
        },
      ],
    },
    {
      file: 'praca.glb',
      name: 'Praca',
      parts: [
        { matName: 'mat_grass', color: 0x6f9e52, roughness: 0.92, geoms: [boxMeshData(1.88, 0.02, 1.88, 0, 0.01, 0)] },
        {
          matName: 'mat_stone',
          color: 0xd6d3c9,
          roughness: 0.84,
          geoms: [
            cylinderMeshData(0.46, 0.48, 0.03, 16, 0, 0.025, 0),
            boxMeshData(0.36, 0.026, 1.86, 0, 0.022, 0),
            boxMeshData(1.86, 0.026, 0.36, 0, 0.022, 0),
            // Low ornamental corner planter curbs
            boxMeshData(0.28, 0.055, 0.28, -0.60, 0.04, -0.60),
            boxMeshData(0.28, 0.055, 0.28, 0.60, 0.04, -0.60),
            boxMeshData(0.28, 0.055, 0.28, -0.60, 0.04, 0.60),
            boxMeshData(0.28, 0.055, 0.28, 0.60, 0.04, 0.60),
          ],
        },
        { matName: 'mat_fountain', color: 0xe2e8f0, roughness: 0.6, geoms: [cylinderMeshData(0.18, 0.2, 0.14, 14, 0, 0.09, 0), cylinderMeshData(0.04, 0.05, 0.28, 10, 0, 0.22, 0)] },
        { matName: 'mat_water', color: 0x38bdf8, roughness: 0.12, metalness: 0.15, geoms: [cylinderMeshData(0.15, 0.15, 0.04, 14, 0, 0.15, 0)] },
        { matName: 'mat_benches', color: 0x9a6b42, roughness: 0.78, geoms: [boxMeshData(0.24, 0.02, 0.075, 0, 0.074, 0.5), boxMeshData(0.24, 0.05, 0.016, 0, 0.115, 0.535), boxMeshData(0.24, 0.02, 0.075, 0, 0.074, -0.5), boxMeshData(0.24, 0.05, 0.016, 0, 0.115, -0.535), boxMeshData(0.075, 0.02, 0.24, 0.5, 0.074, 0), boxMeshData(0.016, 0.05, 0.24, 0.535, 0.115, 0), boxMeshData(0.075, 0.02, 0.24, -0.5, 0.074, 0), boxMeshData(0.016, 0.05, 0.24, -0.535, 0.115, 0)] },
        {
          matName: 'mat_trunks',
          color: 0x5c3f28,
          roughness: 0.92,
          geoms: [
            cylinderMeshData(0.036, 0.058, 0.42, 8, -0.6, 0.22, -0.6),
            cylinderMeshData(0.036, 0.058, 0.42, 8, 0.6, 0.22, -0.6),
            cylinderMeshData(0.036, 0.058, 0.42, 8, -0.6, 0.22, 0.6),
            cylinderMeshData(0.036, 0.058, 0.42, 8, 0.6, 0.22, 0.6),
          ],
        },
        {
          matName: 'mat_foliage',
          color: 0x4a7f3c,
          roughness: 0.85,
          geoms: [
            sculptedEllipsoidMeshData(0.24, 0.18, 0.23, 7, 10, -0.6, 0.52, -0.6, ipeDeform(1.2)),
            sculptedEllipsoidMeshData(0.18, 0.14, 0.18, 6, 8, -0.52, 0.58, -0.54, ipeDeform(2.3)),
            sculptedEllipsoidMeshData(0.24, 0.18, 0.23, 7, 10, 0.6, 0.52, -0.6, ipeDeform(3.4)),
            sculptedEllipsoidMeshData(0.18, 0.14, 0.18, 6, 8, 0.53, 0.58, -0.53, ipeDeform(4.5)),
            sculptedEllipsoidMeshData(0.24, 0.18, 0.23, 7, 10, -0.6, 0.52, 0.6, ipeDeform(5.6)),
            sculptedEllipsoidMeshData(0.18, 0.14, 0.18, 6, 8, -0.53, 0.58, 0.53, ipeDeform(6.7)),
            sculptedEllipsoidMeshData(0.24, 0.18, 0.23, 7, 10, 0.6, 0.52, 0.6, ipeDeform(7.8)),
            sculptedEllipsoidMeshData(0.18, 0.14, 0.18, 6, 8, 0.52, 0.58, 0.52, ipeDeform(8.9)),
          ],
        },
      ],
    },
  ];

  for (const cfg of buildingConfigs) {
    const buf = buildStaticGlb(cfg.parts, cfg.name);
    fs.writeFileSync(path.join(OUT_DIR, 'buildings', cfg.file), buf);
  }

  console.log('Generated stylized sculpted local GLB assets under public/assets/models/');
}

generateAllAssets();
