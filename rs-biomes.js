(() => {
'use strict';

const RS = window.RS;
const { ctx, DEFAULT_VEHICLE_CUST } = RS;
const { colorWithAlpha, hexToRgb, rgbToRgba, hexToHsl, hslToRgb, projectX, projectY, getPerspectiveFocal } = RS.util;

let cachedBiomeGrads = { key: '', sky: null, ground: null, extra: null };

// =========================================================================
// 1. CACHED RADIAL GLOW SPRITES, FRACTAL NEBULAE, SATURN KEPLERIAN RINGS & DISK MAPS
// =========================================================================
const glowSpriteCache = new Map();
function getGlowSprite(key, c0, c1, c2 = 'rgba(0,0,0,0)') {
    let spr = glowSpriteCache.get(key);
    if (spr) return spr;
    if (glowSpriteCache.size >= 72) {
        glowSpriteCache.delete(glowSpriteCache.keys().next().value);
    }
    spr = document.createElement('canvas');
    spr.width = 64; spr.height = 64;
    const sc = spr.getContext('2d');
    const g = sc.createRadialGradient(32, 32, 0, 32, 32, 32);
    g.addColorStop(0, c0);
    g.addColorStop(0.45, c1);
    g.addColorStop(1, c2);
    sc.fillStyle = g;
    sc.fillRect(0, 0, 64, 64);
    glowSpriteCache.set(key, spr);
    return spr;
}

function stampGlow(x, y, rx, ry, key, c0, c1, targetCtx = ctx) {
    if (!(rx > 0) || !(ry > 0)) return;
    const spr = getGlowSprite(key, c0, c1);
    targetCtx.drawImage(spr, x - rx, y - ry, rx * 2, ry * 2);
}

function hash2Noise(ix, iy, seed) {
    const s = Math.sin(ix * 127.1 + iy * 311.7 + seed * 74.7) * 43758.5453;
    return s - Math.floor(s);
}
function valueNoise2D(x, y, seed) {
    const ix = Math.floor(x), iy = Math.floor(y);
    const fx = x - ix, fy = y - iy;
    const ux = fx * fx * (3 - 2 * fx), uy = fy * fy * (3 - 2 * fy);
    const a = hash2Noise(ix, iy, seed), b = hash2Noise(ix + 1, iy, seed);
    const c = hash2Noise(ix, iy + 1, seed), d = hash2Noise(ix + 1, iy + 1, seed);
    return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}
function fbm2D(x, y, seed, octaves = 4) {
    let v = 0, amp = 0.52, freq = 1.0;
    for (let o = 0; o < octaves; o++) {
        v += valueNoise2D(x * freq, y * freq, seed + o * 11.3) * amp;
        freq *= 2.04; amp *= 0.5;
    }
    return v;
}

let fractalCloudBases = null;
const tintedCloudCache = new Map();

function getFractalCloudBases() {
    if (fractalCloudBases) return fractalCloudBases;
    const sz = 128, half = sz * 0.5;
    fractalCloudBases = [];
    for (let idx = 0; idx < 3; idx++) {
        const c = document.createElement('canvas');
        c.width = sz; c.height = sz;
        const sc = c.getContext('2d');
        const img = sc.createImageData(sz, sz);
        const data = img.data;
        const seed = 13.7 + idx * 41.9;

        for (let py = 0; py < sz; py++) {
            const ny = (py - half) / half;
            for (let px = 0; px < sz; px++) {
                const nx = (px - half) / half;
                const r = Math.hypot(nx, ny);
                if (r >= 0.99) continue;

                const bx = nx * 2.4 + 4.1, by = ny * 2.4 + 2.7;
                const wx = fbm2D(bx, by, seed, 4);
                const wy = fbm2D(bx + 3.2, by + 1.9, seed + 5.1, 4);
                const n = fbm2D(bx + wx * 1.45, by + wy * 1.45, seed + 9.7, 4);

                const env = Math.pow(Math.max(0, 1 - r * r), 1.65);
                const ridge = Math.pow(Math.max(0, (n - 0.24) / 0.72), 1.45);
                const alpha = Math.min(1, ridge * env * 1.55);

                if (alpha > 0.004) {
                    const o = (py * sz + px) * 4;
                    data[o] = 255; data[o + 1] = 255; data[o + 2] = 255;
                    data[o + 3] = Math.round(alpha * 255);
                }
            }
        }
        sc.putImageData(img, 0, 0);
        fractalCloudBases.push(c);
    }
    return fractalCloudBases;
}

function getTintedCloudSprite(key, baseIdx, fillStyle) {
    let spr = tintedCloudCache.get(key);
    if (spr) return spr;
    if (tintedCloudCache.size >= 40) {
        tintedCloudCache.delete(tintedCloudCache.keys().next().value);
    }
    const bases = getFractalCloudBases();
    const base = bases[baseIdx % bases.length];
    spr = document.createElement('canvas');
    spr.width = base.width; spr.height = base.height;
    const sc = spr.getContext('2d');
    sc.drawImage(base, 0, 0);
    sc.globalCompositeOperation = 'source-in';
    sc.fillStyle = fillStyle;
    sc.fillRect(0, 0, spr.width, spr.height);
    sc.globalCompositeOperation = 'source-over';
    tintedCloudCache.set(key, spr);
    return spr;
}

let petalSprites = null;
function getPetalSprites() {
    if (petalSprites) return petalSprites;
    const make = drawFn => {
        const c = document.createElement('canvas'); c.width = 24; c.height = 24;
        const g = c.getContext('2d'); g.translate(12, 12); drawFn(g); return c;
    };
    const blossom = make(g => {
        g.fillStyle = 'rgba(251,207,232,0.90)';
        for (let p = 0; p < 5; p++) {
            g.save(); g.rotate((p * Math.PI * 2) / 5);
            g.beginPath(); g.ellipse(0, -4.4, 2.5, 4.2, 0, 0, Math.PI * 2); g.fill();
            g.restore();
        }
        g.fillStyle = '#f472b6'; g.beginPath(); g.arc(0, 0, 1.8, 0, Math.PI * 2); g.fill();
    });
    const makePetal = col => make(g => {
        g.fillStyle = col;
        g.beginPath();
        g.moveTo(0, 5.8); g.quadraticCurveTo(5.0, 1.4, 3.2, -4.8);
        g.lineTo(1.0, -3.2); g.lineTo(0, -5.0); g.lineTo(-1.0, -3.2);
        g.lineTo(-3.2, -4.8); g.quadraticCurveTo(-5.0, 1.4, 0, 5.8);
        g.closePath(); g.fill();
    });
    petalSprites = { blossom, p1: makePetal('rgba(244,114,182,0.88)'), p2: makePetal('rgba(252,231,243,0.90)') };
    return petalSprites;
}

// =========================================================================
// 1A. PRE-BAKED REAL SPACE KEPLERIAN SATURN RING SYSTEM (C, B, CASSINI, A, ENCKE, F)
// =========================================================================
const SATURN_RING_RX_MUL = 2.48;
const SATURN_RING_RY_MUL = 0.56;

let saturnRingMaps = null;
function getSaturnRingMaps() {
    if (saturnRingMaps) return saturnRingMaps;
    const sz = 320, half = sz * 0.5;
    const mk = () => { const c = document.createElement('canvas'); c.width = sz; c.height = sz; return c; };
    const cIn = mk(), cMid = mk(), cOut = mk();
    const gIn = cIn.getContext('2d'), gMid = cMid.getContext('2d'), gOut = cOut.getContext('2d');
    const iIn = gIn.createImageData(sz, sz), iMid = gMid.createImageData(sz, sz), iOut = gOut.createImageData(sz, sz);
    const dIn = iIn.data, dMid = iMid.data, dOut = iOut.data;

    const putPx = (arr, off, r, g, b, a) => {
        if (a <= 0.004) return;
        arr[off]     = Math.max(0, Math.min(255, Math.round(r)));
        arr[off + 1] = Math.max(0, Math.min(255, Math.round(g)));
        arr[off + 2] = Math.max(0, Math.min(255, Math.round(b)));
        arr[off + 3] = Math.max(0, Math.min(255, Math.round(a * 255)));
    };

    for (let py = 0; py < sz; py++) {
        const ny = (py + 0.5 - half) / half;
        for (let px = 0; px < sz; px++) {
            const nx = (px + 0.5 - half) / half;
            const r = Math.hypot(nx, ny);
            if (r < 0.44 || r > 0.992) continue;

            const off = (py * sz + px) * 4;
            const th = Math.atan2(ny, nx);
            const c1 = Math.cos(th), s1 = Math.sin(th);
            const c2 = Math.cos(th * 3), s2 = Math.sin(th * 3);
            const c3 = Math.cos(th * 7), s3 = Math.sin(th * 7);

            // Azimuthal ice-crystal clumps & spokes so spinning motion is crystal-clear in space!
            const azLow = fbm2D(c1 * 1.9 + 3.4 + r * 2.2, s1 * 1.9 + 5.1 - r * 2.2, 17.3, 3);
            const azMid = fbm2D(c2 * 1.6 + 8.2 + r * 5.0, s2 * 1.6 + 2.7 + r * 5.0, 41.9, 2);
            const azFine = fbm2D(c3 * 1.2 + 1.3 - r * 8.0, s3 * 1.2 + 6.4 + r * 8.0, 73.1, 2);
            const clump = 0.48 + 0.52 * (azLow * 0.48 + azMid * 0.34 + azFine * 0.18);
            const spoke = 0.86 + 0.14 * Math.sin(th * 5 + r * 14.0) * Math.cos(th * 2 - r * 6.0);
            const ringlets = 0.68 + 0.22 * Math.sin(r * 190.0) + 0.10 * Math.cos(r * 340.0 + th * 2.0);

            // INNER LAYER: C Ring (0.46..0.56) + Inner B Ring (0.56..0.67) — fastest Keplerian spin
            if (r >= 0.455 && r <= 0.675) {
                let env = 0;
                let colR = 175, colG = 186, colB = 235;
                if (r < 0.565) {
                    const t = (r - 0.455) / 0.11;
                    env = Math.sin(t * Math.PI) * 0.36;
                    colR = 148; colG = 160; colB = 216;
                } else {
                    const t = (r - 0.565) / 0.11;
                    const fadeIn = Math.min(1, t / 0.16);
                    const fadeOut = r > 0.645 ? Math.max(0, (0.675 - r) / 0.03) : 1;
                    env = fadeIn * fadeOut * (0.62 + 0.28 * Math.sin(t * Math.PI));
                    colR = 224 + 24 * t; colG = 216 + 18 * t; colB = 238;
                }
                const a = Math.min(1, env * ringlets * clump * spoke * 1.15);
                putPx(dIn, off, colR, colG, colB, a);
            }

            // MID LAYER: Bright Outer B Ring (0.65..0.775) -> CASSINI DIVISION GAP (0.775..0.822) -> Inner A Ring (0.822..0.88)
            if (r >= 0.645 && r <= 0.885) {
                let env = 0, colR = 242, colG = 232, colB = 218;
                if (r < 0.775) {
                    const fadeIn = r < 0.675 ? (r - 0.645) / 0.03 : 1;
                    const fadeOut = r > 0.758 ? Math.max(0, (0.775 - r) / 0.017) : 1;
                    env = fadeIn * fadeOut * 0.94;
                    colR = 248; colG = 236; colB = 214;
                } else if (r >= 0.775 && r <= 0.820) {
                    // Real Cassini Division (almost empty dark space gap with faint translucent dust)
                    env = 0.045;
                    colR = 110; colG = 122; colB = 185;
                } else {
                    const fadeIn = r < 0.835 ? (r - 0.820) / 0.015 : 1;
                    const fadeOut = r > 0.862 ? Math.max(0, (0.885 - r) / 0.023) : 1;
                    env = fadeIn * fadeOut * 0.76;
                    colR = 204; colG = 214; colB = 250;
                }
                const a = Math.min(1, env * (0.62 + 0.38 * ringlets) * (0.45 + 0.55 * clump) * spoke * 1.18);
                putPx(dMid, off, colR, colG, colB, a);
            }

            // OUTER LAYER: Outer A Ring (0.86..0.935) -> Encke Gap (0.935..0.948) -> F Ring filament (0.964..0.986)
            if (r >= 0.858 && r <= 0.988) {
                let env = 0, colR = 188, colG = 204, colB = 248;
                if (r < 0.935) {
                    const fadeIn = r < 0.875 ? (r - 0.858) / 0.017 : 1;
                    const fadeOut = r > 0.922 ? Math.max(0, (0.935 - r) / 0.013) : 1;
                    env = fadeIn * fadeOut * 0.68;
                } else if (r < 0.958) {
                    env = 0.03; // Encke gap
                } else {
                    const t = (r - 0.958) / 0.030;
                    env = Math.sin(t * Math.PI) * 0.44;
                    colR = 224; colG = 236; colB = 255;
                }
                const a = Math.min(1, env * ringlets * (0.42 + 0.58 * clump) * 1.15);
                putPx(dOut, off, colR, colG, colB, a);
            }
        }
    }

    gIn.putImageData(iIn, 0, 0);
    gMid.putImageData(iMid, 0, 0);
    gOut.putImageData(iOut, 0, 0);
    saturnRingMaps = { inner: cIn, mid: cMid, outer: cOut };
    return saturnRingMaps;
}

let saturnRingCache = {
    back: null, bCtx: null,
    front: null, fCtx: null,
    comp: null, cCtx: null,
    lastTs: -9999,
    lastSig: ''
};

function getSaturnRingCanvases(now, animOn, bloomOn) {
    if (!saturnRingCache.comp) {
        const mk = () => { const c = document.createElement('canvas'); c.width = 320; c.height = 320; return c; };
        saturnRingCache.comp  = mk(); saturnRingCache.cCtx = saturnRingCache.comp.getContext('2d');
        saturnRingCache.back  = mk(); saturnRingCache.bCtx = saturnRingCache.back.getContext('2d');
        saturnRingCache.front = mk(); saturnRingCache.fCtx = saturnRingCache.front.getContext('2d');
    }
    const sig = `${animOn ? 1 : 0}_${bloomOn ? 1 : 0}`;
    const refreshMs = RS.state.ui.isMobileHardware ? 40 : 30;
    if (now - saturnRingCache.lastTs < refreshMs && saturnRingCache.lastSig === sig) {
        return { back: saturnRingCache.back, front: saturnRingCache.front };
    }
    saturnRingCache.lastTs = now;
    saturnRingCache.lastSig = sig;

    const maps = getSaturnRingMaps();
    const cCtx = saturnRingCache.cCtx, bCtx = saturnRingCache.bCtx, fCtx = saturnRingCache.fCtx;
    const sz = 320, mid = 160;

    // Differential real Keplerian orbital angular velocities (inner spins noticeably faster than outer!)
    const angIn  = animOn ? (now * 0.00078) : 0.4;
    const angMid = animOn ? (now * 0.00050) : 1.1;
    const angOut = animOn ? (now * 0.00031) : 2.0;

    cCtx.globalCompositeOperation = 'source-over';
    cCtx.globalAlpha = 1;
    cCtx.clearRect(0, 0, sz, sz);

    const drawLayer = (img, ang, alpha) => {
        cCtx.save();
        cCtx.globalAlpha = alpha;
        cCtx.translate(mid, mid);
        cCtx.rotate(ang);
        cCtx.drawImage(img, -mid, -mid);
        cCtx.restore();
    };

    drawLayer(maps.inner, angIn,  bloomOn ? 0.96 : 0.86);
    drawLayer(maps.mid,   angMid, bloomOn ? 0.98 : 0.90);
    drawLayer(maps.outer, angOut, bloomOn ? 0.92 : 0.82);

    // Subtle sunlit directional shading across the full ring disk (upper-left sun)
    cCtx.globalCompositeOperation = 'source-atop';
    const sunShade = cCtx.createLinearGradient(0, 0, sz, sz);
    sunShade.addColorStop(0.00, 'rgba(255,250,235,0.22)');
    sunShade.addColorStop(0.55, 'rgba(180,196,255,0.04)');
    sunShade.addColorStop(1.00, 'rgba(12,16,42,0.34)');
    cCtx.fillStyle = sunShade;
    cCtx.fillRect(0, 0, sz, sz);
    cCtx.globalCompositeOperation = 'source-over';

    // BACK HALF (top semicircle y <= mid) + Authentic curved planetary umbra shadow cast onto back-right rings!
    bCtx.globalCompositeOperation = 'source-over';
    bCtx.globalAlpha = 1;
    bCtx.clearRect(0, 0, sz, sz);
    bCtx.save();
    bCtx.beginPath(); bCtx.rect(0, 0, sz, mid + 2); bCtx.clip();
    bCtx.drawImage(saturnRingCache.comp, 0, 0);

    // Cast Saturn's deep planetary shadow across back-right rings (from sunlit upper-left source)
    bCtx.globalCompositeOperation = 'source-atop';
    const shGrad = bCtx.createLinearGradient(mid + 12, mid - 12, mid + 115, mid - 88);
    shGrad.addColorStop(0.00, 'rgba(2,3,10,0.92)');
    shGrad.addColorStop(0.62, 'rgba(2,3,10,0.88)');
    shGrad.addColorStop(1.00, 'rgba(2,3,10,0.0)');
    bCtx.fillStyle = shGrad;
    bCtx.beginPath();
    bCtx.moveTo(mid + 6, mid + 2);
    bCtx.lineTo(mid + 68, mid + 2);
    bCtx.lineTo(mid + 128, 0);
    bCtx.lineTo(mid + 14, 0);
    bCtx.closePath();
    bCtx.fill();
    bCtx.restore();

    // FRONT HALF (bottom semicircle y >= mid) — brightly illuminated in front of planet
    fCtx.globalCompositeOperation = 'source-over';
    fCtx.globalAlpha = 1;
    fCtx.clearRect(0, 0, sz, sz);
    fCtx.save();
    fCtx.beginPath(); fCtx.rect(0, mid - 1, sz, mid + 2); fCtx.clip();
    fCtx.drawImage(saturnRingCache.comp, 0, 0);
    fCtx.restore();

    return { back: saturnRingCache.back, front: saturnRingCache.front };
}

// =========================================================================
// 1B. INTERSTELLAR CURVED SADDLE FUNNEL + GASEOUS ARCH FLOW + 3-LAYER KEPLERIAN DISK
// =========================================================================
function sminPoly(a, b, k) {
    const h = Math.max(k - Math.abs(a - b), 0.0) / k;
    return Math.min(a, b) - h * h * k * 0.25;
}

let lensedFunnelMap = null;
function getLensedFunnelMap() {
    if (lensedFunnelMap) return lensedFunnelMap;
    const w = 256, h = 192, cx = w * 0.5, cy = h * 0.52;
    const c = document.createElement('canvas'); c.width = w; c.height = h;
    const sc = c.getContext('2d');
    const img = sc.createImageData(w, h), d = img.data;
    const bhUnit = 42;

    for (let py = 0; py < h; py++) {
        const y = (py + 0.5 - cy) / bhUnit;
        const ty = Math.max(0, Math.min(1, (0.45 - y) / 0.90));
        const upW = ty * ty * (3 - 2 * ty);
        const archSpread = 0.46 + 0.25 * upW;
        const kMerge     = 0.50 + 0.18 * upW;
        const fallExp    = 2.18 - 0.26 * upW;
        const asymBright = 0.78 + 0.22 * upW;
        const yShift     = y - (0.04 - 0.06 * upW);

        for (let px = 0; px < w; px++) {
            const x = (px + 0.5 - cx) / bhUnit;
            const r = Math.hypot(x, y);
            if (r < 0.94 || Math.abs(x) > 3.00 || Math.abs(y) > 2.20) continue;

            const tBh = Math.max(0, Math.min(1, (r - 0.95) / 0.06));
            const bhMask = tBh * tBh * (3 - 2 * tBh);

            const dHalo = Math.max(0, (r - 0.98) / archSpread);
            const wingFade = Math.max(0, 1 - Math.abs(x) / 3.00);
            const wingThick = 0.14 + 0.22 * Math.pow(wingFade, 1.45);
            const dPlane = Math.abs(yShift) / wingThick + Math.max(0, (Math.abs(x) - 2.35) * 1.4);

            const dCurve = sminPoly(dHalo, dPlane, kMerge);
            if (dCurve >= 1.24) continue;

            const baseFalloff = Math.pow(Math.max(0, 1 - dCurve / 1.22), fallExp);
            const nearRimLift = 1.0 + 0.30 * Math.exp(-Math.pow((r - 1.01) / 0.28, 2));
            const bandA = 0.72 + 0.28 * Math.sin(dCurve * 22.0 + 0.5);
            const bandB = 0.84 + 0.16 * Math.cos(dCurve * 44.0 - 0.9);
            const subtleNoise = 0.88 + 0.12 * fbm2D(x * 2.4 + 4.3, y * 2.4 + 2.8, 23.7, 2);

            const edgeX = Math.max(0, Math.min(1, (3.00 - Math.abs(x)) / 0.45));
            const edgeY = Math.max(0, Math.min(1, (2.20 - Math.abs(y)) / 0.45));
            const doppler = x < 0 ? (1.0 + Math.min(0.10, -x * 0.05)) : Math.max(0.90, 1.0 - x * 0.045);

            const alpha = Math.min(1, baseFalloff * nearRimLift * bandA * bandB * subtleNoise * bhMask * edgeX * edgeY * asymBright * doppler * 1.04);
            if (alpha > 0.004) {
                const o = (py * w + px) * 4;
                d[o] = 255; d[o + 1] = 255; d[o + 2] = 255;
                d[o + 3] = Math.round(alpha * 255);
            }
        }
    }
    sc.putImageData(img, 0, 0);
    lensedFunnelMap = c;
    return lensedFunnelMap;
}

let funnelFlowTex = null;
function getFunnelFlowTex() {
    if (funnelFlowTex) return funnelFlowTex;
    const w = 128, h = 128;
    const c = document.createElement('canvas'); c.width = w; c.height = h;
    const sc = c.getContext('2d');
    const img = sc.createImageData(w, h), d = img.data;
    for (let py = 0; py < h; py++) {
        const vy = (py / h) * 6.0;
        for (let px = 0; px < w; px++) {
            const ang = (px / w) * Math.PI * 2;
            const n1 = fbm2D(Math.cos(ang) * 1.45 + 3.2, Math.sin(ang) * 1.45 + vy, 51.3, 3);
            const n2 = fbm2D(Math.cos(ang * 2) * 1.10 + 7.4, Math.sin(ang * 2) * 1.10 + vy * 1.5, 89.7, 2);
            const raw = n1 * 0.65 + n2 * 0.35;
            const alpha = Math.pow(Math.max(0, Math.min(1, (raw - 0.28) / 0.58)), 1.55);
            if (alpha > 0.004) {
                const o = (py * w + px) * 4;
                d[o] = 255; d[o + 1] = 255; d[o + 2] = 255;
                d[o + 3] = Math.round(alpha * 255);
            }
        }
    }
    sc.putImageData(img, 0, 0);
    funnelFlowTex = c;
    return funnelFlowTex;
}

const BH_DISK_RX_MUL = 4.24;
const BH_DISK_RY_MUL = 0.62;

let accretionDiskMaps = null;
function getAccretionDiskMaps() {
    if (accretionDiskMaps) return accretionDiskMaps;
    const sz = 256, half = sz * 0.5;
    const mk = () => { const c = document.createElement('canvas'); c.width = sz; c.height = sz; return c; };
    const outerCan = mk(), midCan = mk(), innerCan = mk(), frontMaskCan = mk();
    const oCtx = outerCan.getContext('2d'), mCtx = midCan.getContext('2d'), iCtx = innerCan.getContext('2d'), fCtx = frontMaskCan.getContext('2d');
    const oImg = oCtx.createImageData(sz, sz), mImg = mCtx.createImageData(sz, sz), iImg = iCtx.createImageData(sz, sz), fImg = fCtx.createImageData(sz, sz);
    const od = oImg.data, md = mImg.data, id = iImg.data, fd = fImg.data;

    const bandEnv = (r, r0, r1, r2, r3) => {
        if (r <= r0 || r >= r3) return 0;
        let a = 1;
        if (r < r1) { const t = (r - r0) / (r1 - r0); a *= t * t * (3 - 2 * t); }
        if (r > r2) { const t = (r3 - r) / (r3 - r2); a *= t * t * (3 - 2 * t); }
        return a;
    };

    const evalShearedPlasma = (r, c1, s1, c2, s2, c3, s3, seed, radialFreq, clumpSharpness) => {
        const lane1 = 0.5 + 0.5 * Math.sin(r * radialFreq + seed);
        const lane2 = 0.5 + 0.5 * Math.cos(r * radialFreq * 1.93 - seed * 0.7);
        const lanes = Math.pow(0.14 + 0.86 * (lane1 * 0.65 + lane2 * 0.35), 1.35);

        const nLow  = fbm2D(c1 * 1.65 + 4.1 + r * 2.2, s1 * 1.65 + 3.7 + r * 2.2, seed + 5.1, 3);
        const nMid  = fbm2D(c2 * 1.90 + 8.3 - r * 3.1, s2 * 1.90 + 2.4 + r * 3.1, seed + 19.7, 3);
        const nFine = fbm2D(c3 * 2.10 + 1.9 + r * 4.8, s3 * 2.10 + 6.5 - r * 4.8, seed + 41.3, 2);

        const rawClump = nLow * 0.44 + nMid * 0.36 + nFine * 0.20;
        const clump = Math.pow(Math.max(0, Math.min(1, (rawClump - 0.16) / 0.72)), clumpSharpness);
        return Math.min(1, (0.08 + 0.92 * clump) * lanes * 1.34);
    };

    for (let py = 0; py < sz; py++) {
        const ny = (py + 0.5 - half) / half;
        for (let px = 0; px < sz; px++) {
            const nx = (px + 0.5 - half) / half;
            const r = Math.hypot(nx, ny);
            const off = (py * sz + px) * 4;

            if (ny > 0.0) {
                const sx = nx * BH_DISK_RX_MUL;
                const sy = ny * BH_DISK_RY_MUL;
                const dBh = Math.hypot(sx, sy);
                if (dBh < 1.16) {
                    const ty = Math.min(1, ny / 0.075);
                    const yMask = ty * ty * (3 - 2 * ty);
                    const tr = dBh <= 1.02 ? 1.0 : Math.max(0, (1.16 - dBh) / 0.14);
                    const rMask = tr * tr * (3 - 2 * tr);
                    const fm = yMask * rMask;
                    if (fm > 0.003) {
                        fd[off] = 255; fd[off + 1] = 255; fd[off + 2] = 255;
                        fd[off + 3] = Math.round(fm * 255);
                    }
                }
            }

            if (r <= 0.210 || r >= 0.985) continue;

            const th = Math.atan2(ny, nx);
            const c1 = Math.cos(th), s1 = Math.sin(th);
            const c2 = Math.cos(th * 2.0), s2 = Math.sin(th * 2.0);
            const c3 = Math.cos(th * 3.0), s3 = Math.sin(th * 3.0);

            const envOut = bandEnv(r, 0.44, 0.58, 0.72, 0.985);
            if (envOut > 0.002) {
                const val = evalShearedPlasma(r, c1, s1, c2, s2, c3, s3, 11.3, 44.0, 1.55);
                const aOut = Math.min(1, val * Math.pow(envOut, 1.15) * 1.10);
                if (aOut > 0.004) {
                    od[off] = 255; od[off + 1] = 255; od[off + 2] = 255;
                    od[off + 3] = Math.round(aOut * 255);
                }
            }

            const envMid = bandEnv(r, 0.28, 0.38, 0.56, 0.78);
            if (envMid > 0.002) {
                const val = evalShearedPlasma(r, c1, s1, c2, s2, c3, s3, 37.9, 64.0, 1.75);
                const aMid = Math.min(1, val * envMid * 1.26);
                if (aMid > 0.004) {
                    md[off] = 255; md[off + 1] = 255; md[off + 2] = 255;
                    md[off + 3] = Math.round(aMid * 255);
                }
            }

            const envIn = bandEnv(r, 0.212, 0.246, 0.36, 0.52);
            if (envIn > 0.002) {
                const val = evalShearedPlasma(r, c1, s1, c2, s2, c3, s3, 73.1, 88.0, 1.65);
                const innerBoost = r < 0.285 ? (0.44 * (1 - (r - 0.212) / 0.073)) : 0;
                const aIn = Math.min(1, (val * 1.18 + innerBoost) * envIn * 1.24);
                if (aIn > 0.004) {
                    id[off] = 255; id[off + 1] = 255; id[off + 2] = 255;
                    id[off + 3] = Math.round(aIn * 255);
                }
            }
        }
    }
    oCtx.putImageData(oImg, 0, 0);
    mCtx.putImageData(mImg, 0, 0);
    iCtx.putImageData(iImg, 0, 0);
    fCtx.putImageData(fImg, 0, 0);
    accretionDiskMaps = { outer: outerCan, mid: midCan, inner: innerCan, frontMask: frontMaskCan };
    return accretionDiskMaps;
}

// =========================================================================
// 2. SILKY LINEAR-LIGHT RGB COLOR ENGINE FOR ALL SKINS & CUSTOM COMBOS
// =========================================================================
function lerpRgbLight(c1, c2, t) {
    const k = Math.max(0, Math.min(1, Number(t) || 0)), inv = 1 - k;
    return {
        r: Math.sqrt(c1.r * c1.r * inv + c2.r * c2.r * k),
        g: Math.sqrt(c1.g * c1.g * inv + c2.g * c2.g * k),
        b: Math.sqrt(c1.b * c1.b * inv + c2.b * c2.b * k)
    };
}

function boostCosmicRgb(rgb, minLum = 0.42, maxLum = 0.80) {
    const r = rgb.r / 255, g = rgb.g / 255, b = rgb.b / 255;
    const max = Math.max(r, g, b), min = Math.min(r, g, b);
    const l = (max + min) * 0.5;
    if (max - min < 0.06) {
        const targetL = Math.max(minLum, Math.min(maxLum, l < 0.2 ? 0.58 : l));
        const v = targetL * 255;
        return { r: v * 0.94, g: v * 0.97, b: Math.min(255, v * 1.04) };
    }
    const targetL = Math.max(minLum, Math.min(maxLum, l));
    const scale = targetL / Math.max(0.08, l);
    return {
        r: Math.min(255, Math.max(0, rgb.r * scale)),
        g: Math.min(255, Math.max(0, rgb.g * scale)),
        b: Math.min(255, Math.max(0, rgb.b * scale))
    };
}

function sampleCyclicRgb(stops, phase) {
    const n = stops.length;
    const p = ((phase % n) + n) % n;
    const i0 = Math.floor(p), i1 = (i0 + 1) % n;
    const frac = p - i0;
    const smooth = 0.5 - 0.5 * Math.cos(frac * Math.PI);
    return lerpRgbLight(stops[i0], stops[i1], smooth);
}

function getLiveCosmicPalette(now) {
    const cust = (RS.state.activeAccount && RS.state.activeAccount.custom) ? RS.state.activeAccount.custom : DEFAULT_VEHICLE_CUST;
    const skin = cust.nitroSkin || 'standard';
    const white = { r: 255, g: 255, b: 255 };

    let rgbPri, rgbSec, rgbTert, keySig;

    if (skin === 'void_chroma') {
        const h1 = (now * 0.14) % 360;
        const h2 = (h1 + 118) % 360;
        const h3 = (h1 + 235) % 360;
        rgbPri = hslToRgb(h1, 100, 60);
        rgbSec = hslToRgb(h2, 100, 62);
        rgbTert = hslToRgb(h3, 96, 52);
        keySig = `v_${(h1 * 2) | 0}`;
    } else if (skin === 'aether_helix') {
        const w = Math.sin(now * 0.0028);
        const h1 = 186 + w * 32, h2 = 256 - w * 30, h3 = 218 + w * 24;
        rgbPri = hslToRgb(h1, 98, 62);
        rgbSec = hslToRgb(h2, 95, 66);
        rgbTert = hslToRgb(h3, 92, 52);
        keySig = `a_${(h1 * 2) | 0}`;
    } else if (skin === 'solar_crown') {
        const w = Math.sin(now * 0.0030);
        const h1 = 38 + w * 16, h2 = 10 + (1 - w) * 14, h3 = 22 + w * 14;
        rgbPri = hslToRgb(h1, 100, 58);
        rgbSec = hslToRgb(h2, 100, 56);
        rgbTert = hslToRgb(h3, 94, 46);
        keySig = `s_${(h1 * 2) | 0}`;
    } else if (skin === 'chrono_arc') {
        const w = Math.sin(now * 0.0032);
        const h1 = 152 + w * 22, h2 = 176 - w * 24, h3 = 134 + w * 18;
        rgbPri = hslToRgb(h1, 96, 54);
        rgbSec = hslToRgb(h2, 100, 62);
        rgbTert = hslToRgb(h3, 92, 46);
        keySig = `c_${(h1 * 2) | 0}`;
    } else {
        const cTrim  = boostCosmicRgb(hexToRgb(cust.bodySecondary || '#38bdf8'), 0.48, 0.72);
        const cBoost = boostCosmicRgb(hexToRgb(cust.boostColor || '#fbbf24'), 0.48, 0.74);
        const cEmp   = boostCosmicRgb(hexToRgb(cust.empColor || '#38bdf8'), 0.46, 0.72);
        const cCan   = boostCosmicRgb(hexToRgb(cust.canopyColor || '#7dd3fc'), 0.50, 0.78);
        const cBody  = boostCosmicRgb(hexToRgb(cust.bodyPrimary || '#475569'), 0.34, 0.62);

        const dist = (a, b) => Math.hypot(a.r - b.r, a.g - b.g, a.b - b.b);
        const maxSpread = Math.max(dist(cTrim, cBoost), dist(cTrim, cEmp), dist(cTrim, cCan));
        let stops;
        if (maxSpread < 45) {
            const baseHsl = hexToHsl(cust.bodySecondary || '#38bdf8');
            if (baseHsl.s < 12) {
                stops = [
                    { r: 235, g: 242, b: 255 },
                    { r: 255, g: 224, b: 175 },
                    { r: 196, g: 214, b: 245 },
                    { r: 220, g: 205, b: 240 }
                ];
            } else {
                stops = [
                    cTrim,
                    hslToRgb((baseHsl.h + 26) % 360, Math.min(100, baseHsl.s + 10), 64),
                    cCan,
                    hslToRgb((baseHsl.h + 334) % 360, Math.min(100, baseHsl.s + 6), 54)
                ];
            }
        } else {
            stops = [cTrim, cBoost, cEmp, cCan, cBody];
        }

        const phase = now * 0.00038;
        rgbPri = sampleCyclicRgb(stops, phase);
        rgbSec = sampleCyclicRgb(stops, phase + stops.length * 0.33);
        rgbTert = lerpRgbLight(sampleCyclicRgb(stops, phase + stops.length * 0.66), { r: 24, g: 12, b: 44 }, 0.22);
        keySig = `u_${Math.round(rgbPri.r) >> 1}_${Math.round(rgbPri.g) >> 1}_${Math.round(rgbPri.b) >> 1}`;
    }

    const rgbCore = lerpRgbLight(rgbPri, white, 0.68);
    const to2 = v => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0');
    const priHex = `#${to2(rgbPri.r)}${to2(rgbPri.g)}${to2(rgbPri.b)}`;
    return {
        rgbPri, rgbSec, rgbTert, rgbCore, keySig,
        h1: hexToHsl(priHex).h,
        core: rgbToRgba(rgbCore, 1),
        primary: rgbToRgba(rgbPri, 1),
        secondary: rgbToRgba(rgbSec, 1),
        tertiary: rgbToRgba(rgbTert, 1),
        aCore: a => rgbToRgba(rgbCore, a),
        aPri:  a => rgbToRgba(rgbPri, a),
        aSec:  a => rgbToRgba(rgbSec, a),
        aTert: a => rgbToRgba(rgbTert, a)
    };
}

let cosmicNebulaCache = { can: null, ctx: null, tintCan: null, tintCtx: null, lastTs: -9999, lastSig: '' };
function getCosmicNebulaSkyLayer(now, pal, animOn) {
    if (!cosmicNebulaCache.can) {
        const c = document.createElement('canvas'); c.width = 420; c.height = 180;
        const t = document.createElement('canvas'); t.width = 128; t.height = 128;
        cosmicNebulaCache.can = c; cosmicNebulaCache.ctx = c.getContext('2d');
        cosmicNebulaCache.tintCan = t; cosmicNebulaCache.tintCtx = t.getContext('2d');
    }
    const nebCadence = RS.state.ui.isMobileHardware ? 95 : 80;
    if (now - cosmicNebulaCache.lastTs < nebCadence && cosmicNebulaCache.lastSig === pal.keySig) return cosmicNebulaCache.can;
    cosmicNebulaCache.lastTs = now;
    cosmicNebulaCache.lastSig = pal.keySig;

    const bases = getFractalCloudBases();
    const nCtx = cosmicNebulaCache.ctx, tCtx = cosmicNebulaCache.tintCtx;
    const nW = 420, nH = 180, tNow = animOn ? now : 12000;
    const cols = [pal.primary, pal.secondary, pal.tertiary];

    nCtx.globalCompositeOperation = 'source-over';
    nCtx.globalAlpha = 1;
    nCtx.clearRect(0, 0, nW, nH);

    for (let tone = 0; tone < 3; tone++) {
        tCtx.globalCompositeOperation = 'source-over';
        tCtx.clearRect(0, 0, 128, 128);
        tCtx.drawImage(bases[tone], 0, 0);
        tCtx.globalCompositeOperation = 'source-in';
        tCtx.fillStyle = cols[tone];
        tCtx.fillRect(0, 0, 128, 128);

        nCtx.globalCompositeOperation = tone === 0 ? 'source-over' : 'lighter';
        for (let k = 0; k < COSMIC_FIELD_DATA.nebulaClouds.length; k++) {
            const cl = COSMIC_FIELD_DATA.nebulaClouds[k];
            if (cl.tone !== tone) continue;
            const drift = ((cl.x0 + tNow * cl.driftSpd) % 1.45 + 1.45) % 1.45 - 0.225;
            const px = drift * nW;
            const py = cl.y0 * nH + Math.sin(tNow * cl.pulseSpd + cl.phase) * 7;
            const breath = 0.88 + 0.16 * Math.sin(tNow * cl.pulseSpd + cl.phase);
            const rw = cl.rx * nW * breath, rh = cl.ry * nH * breath;

            nCtx.save();
            nCtx.globalAlpha = cl.alpha * breath;
            nCtx.translate(px, py);
            nCtx.rotate(cl.rot + Math.sin(tNow * 0.00025 + k) * 0.10);
            nCtx.drawImage(cosmicNebulaCache.tintCan, -rw, -rh, rw * 2, rh * 2);
            nCtx.restore();
        }
    }

    nCtx.globalCompositeOperation = 'source-over';
    nCtx.globalAlpha = 1;
    return cosmicNebulaCache.can;
}

let cosmicFunnelCache = { can: null, ctx: null, lastTs: -9999, lastSig: '' };
function getCosmicLensedFunnelCanvas(now, pal, animOn, bloomOn) {
    if (!cosmicFunnelCache.can) {
        const c = document.createElement('canvas'); c.width = 256; c.height = 192;
        cosmicFunnelCache.can = c; cosmicFunnelCache.ctx = c.getContext('2d');
    }
    const sig = `${pal.keySig}_${bloomOn ? 1 : 0}_${animOn ? 1 : 0}`;
    const refreshMs = RS.state.ui.isMobileHardware ? 55 : 45;
    if (now - cosmicFunnelCache.lastTs < refreshMs && cosmicFunnelCache.lastSig === sig) return cosmicFunnelCache.can;
    cosmicFunnelCache.lastTs = now;
    cosmicFunnelCache.lastSig = sig;

    const map = getLensedFunnelMap();
    const flow = getFunnelFlowTex();
    const fCtx = cosmicFunnelCache.ctx, w = 256, h = 192, cx = w * 0.5, cy = h * 0.52;

    fCtx.globalCompositeOperation = 'source-over';
    fCtx.globalAlpha = 1;
    fCtx.clearRect(0, 0, w, h);
    fCtx.drawImage(map, 0, 0);

    fCtx.globalCompositeOperation = 'source-in';
    const g = fCtx.createRadialGradient(cx, cy, 38, cx, cy, 126);
    g.addColorStop(0.00, '#ffffff');
    g.addColorStop(0.18, pal.core);
    g.addColorStop(0.45, pal.primary);
    g.addColorStop(0.75, pal.secondary);
    g.addColorStop(0.95, pal.tertiary);
    g.addColorStop(1.00, 'rgba(0,0,0,0)');
    fCtx.fillStyle = g;
    fCtx.fillRect(0, 0, w, h);

    if (animOn) {
        const shiftX = (now * 0.036) % 128;
        fCtx.globalCompositeOperation = 'source-atop';
        fCtx.globalAlpha = bloomOn ? 0.34 : 0.22;
        fCtx.drawImage(flow, -shiftX, 0, 128, h);
        fCtx.drawImage(flow, 128 - shiftX, 0, 128, h);
        fCtx.drawImage(flow, 256 - shiftX, 0, 128, h);
    }

    fCtx.globalCompositeOperation = 'source-over';
    fCtx.globalAlpha = 1;
    return cosmicFunnelCache.can;
}

let cosmicDiskCache = { full: null, fCtx: null, front: null, frCtx: null, scratch: null, sCtx: null, lastTs: -9999, lastKey: '' };
function getCosmicAccretionDiskCanvases(now, pal, animOn, bloomOn) {
    if (!cosmicDiskCache.full) {
        const mk = () => { const c = document.createElement('canvas'); c.width = 256; c.height = 256; return c; };
        cosmicDiskCache.full = mk(); cosmicDiskCache.fCtx = cosmicDiskCache.full.getContext('2d');
        cosmicDiskCache.front = mk(); cosmicDiskCache.frCtx = cosmicDiskCache.front.getContext('2d');
        cosmicDiskCache.scratch = mk(); cosmicDiskCache.sCtx = cosmicDiskCache.scratch.getContext('2d');
    }

    const palKey = `${pal.keySig}_${bloomOn ? 1 : 0}_${animOn ? 1 : 0}`;
    const refreshMs = RS.state.ui.isMobileHardware ? 44 : 33;
    if (now - cosmicDiskCache.lastTs < refreshMs && cosmicDiskCache.lastKey === palKey) {
        return { full: cosmicDiskCache.full, front: cosmicDiskCache.front };
    }
    cosmicDiskCache.lastTs = now;
    cosmicDiskCache.lastKey = palKey;

    const maps = getAccretionDiskMaps();
    const dCtx = cosmicDiskCache.fCtx, sCtx = cosmicDiskCache.sCtx, frCtx = cosmicDiskCache.frCtx;
    const sz = 256, mid = 128;

    const angOuter = animOn ? (-now * 0.00072) : -0.35;
    const angMid   = animOn ? (-now * 0.00160) : -0.95;
    const angInner = animOn ? (-now * 0.00320) : -1.70;

    dCtx.globalCompositeOperation = 'source-over';
    dCtx.globalAlpha = 1;
    dCtx.clearRect(0, 0, sz, sz);
    const darkBase = dCtx.createRadialGradient(mid, mid, mid * 0.215, mid, mid, mid * 0.96);
    darkBase.addColorStop(0.00, 'rgba(0,0,0,0)');
    darkBase.addColorStop(0.04, pal.aPri(0.56));
    darkBase.addColorStop(0.24, pal.aSec(0.32));
    darkBase.addColorStop(0.62, pal.aTert(0.16));
    darkBase.addColorStop(1.00, 'rgba(0,0,0,0)');
    dCtx.fillStyle = darkBase;
    dCtx.beginPath(); dCtx.arc(mid, mid, mid * 0.97, 0, Math.PI * 2); dCtx.fill();

    const stampRing = (ringMap, angle, stops, alpha, blendMode) => {
        sCtx.globalCompositeOperation = 'source-over';
        sCtx.globalAlpha = 1;
        sCtx.clearRect(0, 0, sz, sz);
        sCtx.save();
        sCtx.translate(mid, mid);
        sCtx.rotate(angle);
        sCtx.drawImage(ringMap, -mid, -mid);
        sCtx.restore();

        sCtx.globalCompositeOperation = 'source-in';
        const g = sCtx.createRadialGradient(mid, mid, mid * 0.21, mid, mid, mid * 0.98);
        for (let k = 0; k < stops.length; k++) g.addColorStop(stops[k][0], stops[k][1]);
        sCtx.fillStyle = g;
        sCtx.fillRect(0, 0, sz, sz);

        dCtx.globalCompositeOperation = blendMode;
        dCtx.globalAlpha = alpha;
        dCtx.drawImage(cosmicDiskCache.scratch, 0, 0);
    };

    stampRing(maps.outer, angOuter, [
        [0.00, pal.primary], [0.52, pal.secondary], [0.84, pal.tertiary], [1.00, 'rgba(0,0,0,0)']
    ], bloomOn ? 0.94 : 0.82, 'source-over');

    stampRing(maps.mid, angMid, [
        [0.00, pal.core], [0.28, pal.core], [0.56, pal.primary], [0.84, pal.secondary], [1.00, 'rgba(0,0,0,0)']
    ], bloomOn ? 0.84 : 0.70, 'lighter');

    stampRing(maps.inner, angInner, [
        [0.00, '#ffffff'], [0.24, pal.core], [0.52, pal.primary], [0.78, pal.secondary], [1.00, 'rgba(0,0,0,0)']
    ], bloomOn ? 0.86 : 0.74, 'lighter');

    dCtx.globalCompositeOperation = 'lighter';
    dCtx.globalAlpha = bloomOn ? 0.14 : 0.08;
    const dopplerL = dCtx.createRadialGradient(mid - 38, mid + 4, 6, mid - 38, mid + 4, 72);
    dopplerL.addColorStop(0.00, pal.aCore(0.75));
    dopplerL.addColorStop(0.55, pal.aPri(0.28));
    dopplerL.addColorStop(1.00, 'rgba(0,0,0,0)');
    dCtx.fillStyle = dopplerL;
    dCtx.beginPath(); dCtx.arc(mid - 38, mid + 4, 72, 0, Math.PI * 2); dCtx.fill();

    dCtx.globalCompositeOperation = 'destination-in';
    dCtx.globalAlpha = 1;
    const dopplerDim = dCtx.createLinearGradient(0, mid, sz, mid);
    dopplerDim.addColorStop(0.00, 'rgba(255,255,255,1)');
    dopplerDim.addColorStop(0.55, 'rgba(255,255,255,0.96)');
    dopplerDim.addColorStop(1.00, 'rgba(255,255,255,0.88)');
    dCtx.fillStyle = dopplerDim;
    dCtx.fillRect(0, 0, sz, sz);

    const softMask = dCtx.createRadialGradient(mid, mid, mid * 0.212, mid, mid, mid * 0.985);
    softMask.addColorStop(0.00, 'rgba(255,255,255,0)');
    softMask.addColorStop(0.04, 'rgba(255,255,255,1)');
    softMask.addColorStop(0.76, 'rgba(255,255,255,1)');
    softMask.addColorStop(1.00, 'rgba(255,255,255,0)');
    dCtx.fillStyle = softMask;
    dCtx.fillRect(0, 0, sz, sz);
    dCtx.globalCompositeOperation = 'source-over';

    frCtx.globalCompositeOperation = 'source-over';
    frCtx.globalAlpha = 1;
    frCtx.clearRect(0, 0, sz, sz);
    frCtx.drawImage(cosmicDiskCache.full, 0, 0);
    frCtx.globalCompositeOperation = 'destination-in';
    frCtx.drawImage(maps.frontMask, 0, 0);
    frCtx.globalCompositeOperation = 'source-over';

    return { full: cosmicDiskCache.full, front: cosmicDiskCache.front };
}

// =========================================================================
// 3. DETERMINISTIC ASTROPHYSICAL DATA (COSMIC + SATURN ICE BOULDERS)
// =========================================================================
const COSMIC_FIELD_DATA = (() => {
    const hash = n => { const v = Math.sin(n * 127.1 + 311.7) * 43758.5453; return v - Math.floor(v); };
    const bgStars = [], nebulaClouds = [], diskEmbers = [], tidalWisps = [], rocks = [], saturnGlints = [];

    for (let i = 0; i < 104; i++) {
        bgStars.push({
            x: 0.012 + hash(i * 3.1 + 1.1) * 0.976,
            y: 0.025 + hash(i * 7.7 + 2.3) * 0.92,
            r: 0.45 + Math.pow(hash(i * 11.3 + 4.7), 2.3) * 1.45,
            spectral: i % 5,
            alpha: 0.44 + hash(i * 17.9 + 8.1) * 0.52,
            phase: hash(i * 21.1 + 3.3) * Math.PI * 2
        });
    }

    for (let i = 0; i < 12; i++) {
        nebulaClouds.push({
            x0: hash(i * 19.3 + 3.7),
            y0: 0.14 + hash(i * 29.1 + 6.1) * 0.70,
            rx: 0.22 + hash(i * 37.7 + 9.3) * 0.16,
            ry: 0.24 + hash(i * 43.1 + 2.9) * 0.18,
            rot: (hash(i * 53.3 + 7.1) - 0.5) * 1.2,
            driftSpd: (i % 2 === 0 ? 1 : -1) * (0.000014 + hash(i * 61.7) * 0.000015),
            pulseSpd: 0.00065 + hash(i * 71.3) * 0.00055,
            phase: hash(i * 81.1) * Math.PI * 2,
            alpha: 0.20 + hash(i * 91.3) * 0.15,
            tone: i % 3
        });
    }

    for (let i = 0; i < 56; i++) {
        const rNorm = 0.06 + Math.pow(hash(i * 13.7 + 2.9), 1.35) * 0.92;
        const rMul = 1.07 + rNorm * 2.95;
        const omega = 0.0038 / Math.pow(rMul, 1.42);
        diskEmbers.push({
            rMul, omega,
            ang0: hash(i * 29.3 + 7.1) * Math.PI * 2,
            yOff: (hash(i * 43.7 + 1.9) - 0.5) * 0.11 * (0.4 + rNorm),
            sz: 0.55 + Math.pow(hash(i * 61.1 + 4.3), 1.8) * 1.10,
            bright: 0.45 + hash(i * 79.3 + 8.7) * 0.55,
            tone: i % 3
        });
    }

    for (let i = 0; i < 18; i++) {
        tidalWisps.push({
            phase: hash(i * 23.7 + 5.3),
            spd: 0.42 + hash(i * 31.1 + 9.7) * 0.42,
            angle0: (i / 18) * Math.PI * 2 + hash(i * 41.9 + 1.3) * 0.35,
            swirl: 3.4 + hash(i * 59.3 + 7.9) * 1.8,
            flatStart: 0.15 + hash(i * 67.7 + 3.1) * 0.09,
            width: 0.70 + hash(i * 73.1 + 6.7) * 0.90,
            tone: i % 3
        });
    }

    for (let i = 0; i < 9; i++) {
        const verts = [];
        const vCnt = 7 + (i % 3);
        for (let v = 0; v < vCnt; v++) {
            const va = (v / vCnt) * Math.PI * 2;
            const vr = 0.62 + hash(i * 19.1 + v * 7.3) * 0.44;
            verts.push([Math.cos(va) * vr, Math.sin(va) * vr]);
        }
        rocks.push({
            phase: (i / 9) + hash(i * 83.3 + 2.1) * 0.07,
            spd: 0.20 + hash(i * 97.1 + 4.9) * 0.16,
            angle0: (i / 9) * Math.PI * 2 + hash(i * 103.7) * 0.4,
            swirl: 3.9 + hash(i * 113.1) * 1.4,
            flatStart: 0.16 + hash(i * 127.9) * 0.10,
            sz: 2.8 + hash(i * 139.3) * 2.8,
            rotSpd: (i % 2 === 0 ? 1 : -1) * (0.0012 + hash(i * 149.9) * 0.0015),
            verts
        });
    }

    // 48 Keplerian orbiting ice crystal glints inside Saturn's B & A rings
    for (let i = 0; i < 48; i++) {
        let rNorm = 0.56 + hash(i * 17.3 + 4.1) * 0.40;
        if (rNorm > 0.77 && rNorm < 0.825) rNorm += 0.055; // keep Cassini division clear
        const omega = 0.00028 / Math.pow(rNorm, 1.5);
        saturnGlints.push({
            rNorm, omega,
            ang0: hash(i * 31.7 + 9.2) * Math.PI * 2,
            sz: 0.65 + hash(i * 47.1 + 2.3) * 1.15,
            phase: hash(i * 67.3 + 1.1) * Math.PI * 2,
            warm: i % 3 === 0
        });
    }

    return { bgStars, nebulaClouds, diskEmbers, tidalWisps, rocks, saturnGlints };
})();

// =========================================================================
// 4. TRUE INTERSTELLAR GARGANTUA BLACK HOLE
// =========================================================================
function renderCosmicSingularityScene(W, H, horizonY, now, pal) {
    const gfx = RS.state.globalSettings.graphics;
    const isMob = RS.state.ui.isMobileHardware;
    const pScale = Math.max(0, Math.min(1.5, Number.isFinite(gfx.particles) ? gfx.particles : 0.65));
    const animOn = Boolean(gfx.transitions);
    const bloomOn = Boolean(gfx.bloom);

    const bhR = Math.max(18, Math.min(W * 0.088, horizonY * 0.272));
    const cx = W * 0.5;
    const cy = horizonY - bhR * 1.58;
    const tilt = -0.14;
    const cosT = Math.cos(tilt), sinT = Math.sin(tilt);

    const { core: cCore, primary: cPri, secondary: cSec, aPri, aSec, aTert, aCore } = pal;

    const nebLayer = getCosmicNebulaSkyLayer(now, pal, animOn);
    ctx.drawImage(nebLayer, 0, 0, W, horizonY);

    const bgLimit = Math.min(COSMIC_FIELD_DATA.bgStars.length, Math.round((isMob ? 52 : 96) * Math.max(0.15, Math.min(1.15, pScale))));
    const starSpectralCols = ['#ffffff', '#cfe8ff', '#ffe9c4', '#e8f1ff', cCore];
    const starDriftT = animOn ? now : 0;
    const lensCutR = bhR * 2.90;
    ctx.save();
    for (let sp = 0; sp < 5; sp++) {
        ctx.fillStyle = starSpectralCols[sp];
        ctx.globalAlpha = sp === 0 ? 0.90 : 0.76;
        ctx.beginPath();
        for (let i = sp; i < bgLimit; i += 5) {
            const st = COSMIC_FIELD_DATA.bgStars[i];
            let sx = ((st.x + starDriftT * 0.0000022 * (i % 2 === 0 ? 1 : -1)) % 1 + 1) % 1 * W;
            let sy = st.y * horizonY;
            const dx = sx - cx, dy = sy - cy;
            const dist = Math.hypot(dx, dy);
            if (dist < bhR * 1.06) continue;
            if (dist < lensCutR) {
                const defl = (bhR * bhR * 0.34) / Math.max(bhR * 0.7, dist);
                sx += (dx / dist) * defl;
                sy += (dy / dist) * defl;
            }
            ctx.moveTo(sx + st.r, sy);
            ctx.arc(sx, sy, st.r, 0, Math.PI * 2);
        }
        ctx.fill();
    }
    if (bloomOn && bgLimit > 0) {
        ctx.lineWidth = 0.75;
        for (let i = 0; i < bgLimit; i += 13) {
            const st = COSMIC_FIELD_DATA.bgStars[i];
            const sx = ((st.x + starDriftT * 0.0000022 * (i % 2 === 0 ? 1 : -1)) % 1 + 1) % 1 * W;
            const sy = st.y * horizonY;
            if (Math.hypot(sx - cx, sy - cy) < bhR * 1.45) continue;
            const twinkle = animOn ? (0.74 + 0.26 * Math.sin(now * 0.0022 + st.phase)) : 0.85;
            const gL = st.r * (2.4 + 0.9 * twinkle);
            ctx.globalAlpha = st.alpha * twinkle * 0.78;
            ctx.strokeStyle = starSpectralCols[st.spectral];
            ctx.beginPath();
            ctx.moveTo(sx - gL, sy); ctx.lineTo(sx + gL, sy);
            ctx.moveTo(sx, sy - gL); ctx.lineTo(sx, sy + gL);
            ctx.stroke();
        }
    }
    ctx.restore();

    ctx.save();
    const ambR = bhR * (bloomOn ? 5.2 : 3.9);
    const ambG = ctx.createRadialGradient(cx - bhR * 0.30, cy, bhR * 0.65, cx, cy, ambR);
    ambG.addColorStop(0.0, aPri(bloomOn ? 0.28 : 0.16));
    ambG.addColorStop(0.36, aSec(bloomOn ? 0.12 : 0.06));
    ambG.addColorStop(0.75, aTert(0.03));
    ambG.addColorStop(1.0, 'transparent');
    ctx.fillStyle = ambG;
    ctx.beginPath(); ctx.arc(cx, cy, ambR, 0, Math.PI * 2); ctx.fill();

    ctx.save();
    const horRx = Math.max(40, W * 0.48);
    ctx.translate(cx, horizonY);
    ctx.scale(1, 0.25);
    const horG = ctx.createRadialGradient(0, 0, bhR * 0.15, 0, 0, horRx);
    horG.addColorStop(0.0, aPri(bloomOn ? 0.24 : 0.14));
    horG.addColorStop(0.48, aSec(0.08));
    horG.addColorStop(1.0, 'transparent');
    ctx.fillStyle = horG;
    ctx.beginPath(); ctx.arc(0, 0, horRx, Math.PI, Math.PI * 2); ctx.fill();
    ctx.restore();
    ctx.restore();

    const diskRx = bhR * BH_DISK_RX_MUL;
    const diskRy = bhR * BH_DISK_RY_MUL;
    const flatRatio = BH_DISK_RY_MUL / BH_DISK_RX_MUL;
    const flowSpd = animOn ? 0.000105 : 0.000012;
    const maxCaptureR = bhR * 4.45;
    const minCaptureR = bhR * 1.25;

    const renderRealisticParticles = (frontPass) => {
        if (pScale <= 0.02) return;
        ctx.save();
        ctx.lineCap = 'round';

        ctx.globalCompositeOperation = 'lighter';
        const wispCnt = Math.min(COSMIC_FIELD_DATA.tidalWisps.length, Math.round((isMob ? 8 : 14) * Math.min(1.2, pScale)));
        for (let i = 0; i < wispCnt; i++) {
            const ls = COSMIC_FIELD_DATA.tidalWisps[i];
            const prog = (now * flowSpd * ls.spd + ls.phase) % 1;
            const evalPt = p => {
                const rad = minCaptureR + Math.pow(1 - p, 1.65) * (maxCaptureR - minCaptureR);
                const ang = ls.angle0 - Math.pow(p, 1.80) * ls.swirl - now * flowSpd * 1.25;
                const flatNow = ls.flatStart * (1 - p * 0.65) + flatRatio * (p * 0.65);
                const lx = Math.cos(ang) * rad, ly = Math.sin(ang) * rad * flatNow;
                return { x: cx + (lx * cosT - ly * sinT), y: cy + (lx * sinT + ly * cosT), sinA: Math.sin(ang) };
            };
            const pHead = evalPt(prog);
            if ((pHead.sinA >= 0) !== frontPass) continue;

            const fadeIn = prog < 0.22 ? (prog / 0.22) : 1.0;
            const fadeOut = prog > 0.72 ? Math.max(0, (1 - prog) / 0.28) : 1.0;
            const alpha = fadeIn * fadeIn * fadeOut * fadeOut * (0.18 + 0.34 * prog);
            if (alpha <= 0.02) continue;

            const span = 0.030 + Math.pow(prog, 1.7) * 0.055;
            const p0 = evalPt(Math.max(0, prog - span));
            const p1 = evalPt(Math.max(0, prog - span * 0.55));
            const p2 = evalPt(Math.max(0, prog - span * 0.22));
            const col = prog > 0.58 ? cCore : (ls.tone === 0 ? cCore : (ls.tone === 1 ? cPri : cSec));

            ctx.strokeStyle = col;
            ctx.globalAlpha = alpha * 0.20;
            ctx.lineWidth = Math.max(0.7, ls.width * 0.85);
            ctx.beginPath(); ctx.moveTo(p0.x, p0.y); ctx.quadraticCurveTo(p1.x, p1.y, p2.x, p2.y); ctx.stroke();

            ctx.strokeStyle = prog > 0.50 ? '#ffffff' : col;
            ctx.globalAlpha = alpha * 0.45;
            ctx.lineWidth = Math.max(0.70, ls.width * 0.85);
            ctx.beginPath(); ctx.moveTo(p1.x, p1.y); ctx.quadraticCurveTo(p2.x, p2.y, pHead.x, pHead.y); ctx.stroke();
        }

        const emberCnt = Math.min(COSMIC_FIELD_DATA.diskEmbers.length, Math.round((isMob ? 28 : 52) * Math.min(1.2, pScale)));
        const tEmber = animOn ? now : 8000;
        for (let i = 0; i < emberCnt; i++) {
            const em = COSMIC_FIELD_DATA.diskEmbers[i];
            const ang = em.ang0 - tEmber * em.omega;
            const sinA = Math.sin(ang), cosA = Math.cos(ang);
            if ((sinA >= 0) !== frontPass) continue;

            const rad = em.rMul * bhR;
            const lx = cosA * rad;
            const ly = sinA * rad * flatRatio + em.yOff * bhR;
            const dAng = Math.min(0.24, em.omega * 54.0);
            const lx0 = Math.cos(ang + dAng) * rad;
            const ly0 = Math.sin(ang + dAng) * rad * flatRatio + em.yOff * bhR;

            const x1 = cx + (lx * cosT - ly * sinT), y1 = cy + (lx * sinT + ly * cosT);
            const x0 = cx + (lx0 * cosT - ly0 * sinT), y0 = cy + (lx0 * sinT + ly0 * cosT);

            const doppler = cosA < 0 ? (1.0 + (-cosA) * 0.45) : Math.max(0.52, 1.0 - cosA * 0.38);
            const alpha = Math.min(1, em.bright * doppler * (frontPass ? 0.86 : 0.50));
            if (alpha <= 0.05) continue;

            const hotCol = (cosA < -0.35 || em.rMul < 1.55) ? '#ffffff' : (em.tone === 0 ? cCore : (em.tone === 1 ? cPri : cSec));

            ctx.strokeStyle = hotCol;
            ctx.globalAlpha = alpha * 0.58;
            ctx.lineWidth = Math.max(0.65, em.sz * 0.82);
            ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1); ctx.stroke();

            ctx.fillStyle = '#ffffff';
            ctx.globalAlpha = alpha * 0.85;
            ctx.beginPath(); ctx.arc(x1, y1, Math.max(0.45, em.sz * 0.52), 0, Math.PI * 2); ctx.fill();
        }

        ctx.globalCompositeOperation = 'source-over';
        const rockCnt = Math.min(COSMIC_FIELD_DATA.rocks.length, Math.round((isMob ? 4 : 8) * Math.min(1.15, pScale)));
        for (let i = 0; i < rockCnt; i++) {
            const rk = COSMIC_FIELD_DATA.rocks[i];
            const prog = (now * flowSpd * rk.spd + rk.phase) % 1;
            const evalRock = p => {
                const rad = bhR * 1.58 + Math.pow(1 - p, 1.48) * (bhR * 4.35 - bhR * 1.58);
                const ang = rk.angle0 - Math.pow(p, 1.65) * rk.swirl - now * flowSpd * 0.95;
                const flatNow = rk.flatStart * (1 - p * 0.65) + flatRatio * (p * 0.65);
                const lx = Math.cos(ang) * rad, ly = Math.sin(ang) * rad * flatNow;
                return { x: cx + (lx * cosT - ly * sinT), y: cy + (lx * sinT + ly * cosT), sinA: Math.sin(ang) };
            };
            const cur = evalRock(prog);
            if ((cur.sinA >= 0) !== frontPass) continue;

            const fadeIn = prog < 0.18 ? (prog / 0.18) : 1.0;
            const fadeOut = prog > 0.68 ? Math.max(0, (1 - prog) / 0.32) : 1.0;
            const alpha = fadeIn * fadeIn * fadeOut * fadeOut;
            if (alpha <= 0.03) continue;

            const span = 0.018 + prog * 0.030;
            const p0 = evalRock(Math.max(0, prog - span));
            const p1 = evalRock(Math.max(0, prog - span * 0.45));
            const heatCol = prog > 0.55 ? cCore : (i % 2 === 0 ? cPri : cSec);

            ctx.save();
            ctx.globalCompositeOperation = 'lighter';
            ctx.strokeStyle = heatCol;
            ctx.globalAlpha = alpha * (0.12 + prog * 0.22);
            ctx.lineWidth = Math.max(0.65, rk.sz * (0.24 - prog * 0.08));
            ctx.beginPath(); ctx.moveTo(p0.x, p0.y); ctx.quadraticCurveTo(p1.x, p1.y, cur.x, cur.y); ctx.stroke();
            ctx.restore();

            const sz = Math.max(1.3, rk.sz * (1 - prog * 0.38));
            const rotNow = animOn ? (now * rk.rotSpd + i * 1.7) : i;
            const toCenterAng = Math.atan2(cy - cur.y, cx - cur.x);
            const litX = Math.cos(toCenterAng - rotNow) * sz * 0.85;
            const litY = Math.sin(toCenterAng - rotNow) * sz * 0.85;

            ctx.save();
            ctx.globalAlpha = alpha * 0.96;
            ctx.translate(cur.x, cur.y);
            ctx.rotate(rotNow);

            const rockGrad = ctx.createLinearGradient(litX, litY, -litX, -litY);
            rockGrad.addColorStop(0.00, prog > 0.55 ? '#ffffff' : cCore);
            rockGrad.addColorStop(0.24, colorWithAlpha(heatCol, 0.72));
            rockGrad.addColorStop(0.54, '#1b1624');
            rockGrad.addColorStop(1.00, '#07050c');

            ctx.fillStyle = rockGrad;
            ctx.beginPath();
            rk.verts.forEach(([vx, vy], vi) => { if (vi === 0) ctx.moveTo(vx * sz, vy * sz); else ctx.lineTo(vx * sz, vy * sz); });
            ctx.closePath();
            ctx.fill();

            ctx.strokeStyle = colorWithAlpha(heatCol, 0.35 + prog * 0.40);
            ctx.lineWidth = 0.75;
            ctx.stroke();
            ctx.restore();
        }
        ctx.restore();
    };

    renderRealisticParticles(false);

    const { full: diskFullCan, front: diskFrontCan } = getCosmicAccretionDiskCanvases(now, pal, animOn, bloomOn);
    const funnelCan = getCosmicLensedFunnelCanvas(now, pal, animOn, bloomOn);

    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(tilt);

    if (gfx.pillars) {
        const drawFeatheredJet = (dir, len) => {
            const yStart = dir * bhR * 0.92;
            const yEnd = dir * (bhR * 0.92 + len);
            const yMid = dir * (bhR * 0.92 + len * 0.44);

            ctx.save();
            ctx.globalCompositeOperation = 'lighter';
            const layers = [
                { wBase: bhR * 0.11, wTip: bhR * 0.44, a0: 0.11, col: aSec },
                { wBase: bhR * 0.055, wTip: bhR * 0.20, a0: 0.17, col: aPri },
                { wBase: bhR * 0.02, wTip: bhR * 0.065, a0: 0.28, col: aCore }
            ];
            for (let l = 0; l < layers.length; l++) {
                const ly = layers[l];
                const jg = ctx.createLinearGradient(0, yStart, 0, yEnd);
                jg.addColorStop(0.00, 'rgba(0,0,0,0)');
                jg.addColorStop(0.16, ly.col(ly.a0));
                jg.addColorStop(0.55, ly.col(ly.a0 * 0.38));
                jg.addColorStop(1.00, 'rgba(0,0,0,0)');
                ctx.fillStyle = jg;
                ctx.beginPath();
                ctx.moveTo(-ly.wBase, yStart);
                ctx.quadraticCurveTo(-ly.wTip * 0.42, yMid, -ly.wTip, yEnd);
                ctx.lineTo(ly.wTip, yEnd);
                ctx.quadraticCurveTo(ly.wTip * 0.42, yMid, ly.wBase, yStart);
                ctx.closePath();
                ctx.fill();
            }

            if (animOn) {
                ctx.lineCap = 'round';
                for (let strand = 0; strand < 2; strand++) {
                    const phaseOff = strand * Math.PI;
                    const sg = ctx.createLinearGradient(0, yStart, 0, yEnd);
                    sg.addColorStop(0.00, 'rgba(0,0,0,0)');
                    sg.addColorStop(0.20, strand === 0 ? aCore(0.24) : aPri(0.18));
                    sg.addColorStop(0.75, strand === 0 ? aPri(0.08) : aSec(0.06));
                    sg.addColorStop(1.00, 'rgba(0,0,0,0)');
                    ctx.strokeStyle = sg;
                    ctx.lineWidth = Math.max(0.85, bhR * 0.013);
                    ctx.beginPath();
                    for (let s = 0; s <= 12; s++) {
                        const t = s / 12;
                        const y = yStart + dir * (t * len * 0.92);
                        const amp = bhR * (0.014 + Math.pow(t, 1.35) * 0.11);
                        const x = Math.sin(t * 9.0 - now * 0.0044 + phaseOff) * amp;
                        if (s === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
                    }
                    ctx.stroke();
                }
            }
            ctx.restore();
        };
        drawFeatheredJet(-1, bhR * 2.35);
        drawFeatheredJet(1, bhR * 1.45);
    }

    ctx.drawImage(diskFullCan, -diskRx, -diskRy, diskRx * 2, diskRy * 2);

    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    const fScale = bhR / 42;
    ctx.globalAlpha = bloomOn ? 1.00 : 0.80;
    ctx.drawImage(funnelCan, -128 * fScale, -192 * 0.52 * fScale, 256 * fScale, 192 * fScale);
    ctx.restore();

    const abyssG = ctx.createRadialGradient(0, 0, bhR * 0.85, 0, 0, bhR * 1.006);
    abyssG.addColorStop(0.00, '#000000');
    abyssG.addColorStop(0.96, '#000000');
    abyssG.addColorStop(0.992, '#000002');
    abyssG.addColorStop(1.00, 'rgba(0,0,2,0)');
    ctx.fillStyle = abyssG;
    ctx.beginPath();
    ctx.arc(0, 0, bhR * 1.006, 0, Math.PI * 2);
    ctx.fill();

    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    const phHalo = ctx.createRadialGradient(0, 0, bhR * 0.992, 0, 0, bhR * 1.22);
    phHalo.addColorStop(0.00, 'rgba(0,0,0,0)');
    phHalo.addColorStop(0.14, aCore(bloomOn ? 0.72 : 0.48));
    phHalo.addColorStop(0.46, aPri(bloomOn ? 0.36 : 0.22));
    phHalo.addColorStop(0.76, aSec(bloomOn ? 0.12 : 0.06));
    phHalo.addColorStop(1.00, 'rgba(0,0,0,0)');
    ctx.fillStyle = phHalo;
    ctx.beginPath(); ctx.arc(0, 0, bhR * 1.22, 0, Math.PI * 2); ctx.fill();

    const phRingG = ctx.createLinearGradient(-bhR, 0, bhR, 0);
    phRingG.addColorStop(0.00, '#ffffff');
    phRingG.addColorStop(0.35, cCore);
    phRingG.addColorStop(0.75, cCore);
    phRingG.addColorStop(1.00, aPri(0.92));
    ctx.strokeStyle = phRingG;
    ctx.lineWidth = Math.max(1.5, bhR * 0.024);
    ctx.beginPath();
    ctx.arc(0, 0, bhR * 1.004, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();

    ctx.drawImage(diskFrontCan, -diskRx, -diskRy, diskRx * 2, diskRy * 2);
    ctx.restore();

    renderRealisticParticles(true);
}

// =========================================================================
// 5. PRE-CACHED BIOME GRADIENTS
// =========================================================================
function invalidateBiomeCache(hardReset = false) {
    cachedBiomeGrads.key = '';
    cachedBiomeGrads.sky = null;
    cachedBiomeGrads.ground = null;
    cachedBiomeGrads.extra = null;
    cosmicNebulaCache.lastTs = -9999;
    cosmicDiskCache.lastTs = -9999;
    cosmicFunnelCache.lastTs = -9999;
    saturnRingCache.lastTs = -9999;
    if (RS.markSceneDirty) RS.markSceneDirty();
    if (hardReset) {
        glowSpriteCache.clear();
        tintedCloudCache.clear();
        fractalCloudBases = null;
        accretionDiskMaps = null;
        saturnRingMaps = null;
        lensedFunnelMap = null;
        funnelFlowTex = null;
        petalSprites = null;
        cosmicNebulaCache = { can: null, ctx: null, tintCan: null, tintCtx: null, lastTs: -9999, lastSig: '' };
        cosmicDiskCache = { full: null, fCtx: null, front: null, frCtx: null, scratch: null, sCtx: null, lastTs: -9999, lastKey: '' };
        cosmicFunnelCache = { can: null, ctx: null, lastTs: -9999, lastSig: '' };
        saturnRingCache = { back: null, bCtx: null, front: null, fCtx: null, comp: null, cCtx: null, lastTs: -9999, lastSig: '' };
    }
}

function ensureCachedBiomeGradients(W, H, horizonY, theme) {
    const key = `${W}_${H}_${RS.state.biomeIdx}`;
    if (cachedBiomeGrads.key === key) return cachedBiomeGrads;
    cachedBiomeGrads.key = key;

    const skyGrad = ctx.createLinearGradient(0, 0, 0, H);
    skyGrad.addColorStop(0, theme.skyTop);
    skyGrad.addColorStop(0.415, theme.skyBot);
    skyGrad.addColorStop(0.422, theme.roadDark);
    skyGrad.addColorStop(1, theme.roadDark);
    cachedBiomeGrads.sky = skyGrad;

    const groundGrad = ctx.createLinearGradient(0, horizonY, 0, H);
    groundGrad.addColorStop(0.00, theme.skyBot);
    groundGrad.addColorStop(0.15, theme.roadDark);
    groundGrad.addColorStop(1.00, '#04060c');
    cachedBiomeGrads.ground = groundGrad;

    const cx = W * 0.5, u = Math.min(W, H), hType = theme.horizonType;
    const extra = {};

    if (hType === 'cyber') {
        const sunR = u * 0.132, cy = horizonY - sunR * 0.35;
        const g = ctx.createLinearGradient(cx, cy - sunR, cx, horizonY);
        g.addColorStop(0, '#e0f2fe'); g.addColorStop(0.25, '#00f5d4'); g.addColorStop(0.60, '#38bdf8'); g.addColorStop(1, '#ff007f');
        extra.sunBody = g;
        extra.beamL = ctx.createLinearGradient(0, horizonY, 0, 0);
        extra.beamL.addColorStop(0, 'rgba(0,245,212,0.18)'); extra.beamL.addColorStop(1, 'transparent');
        extra.beamR = ctx.createLinearGradient(0, horizonY, 0, 0);
        extra.beamR.addColorStop(0, 'rgba(244,114,182,0.18)'); extra.beamR.addColorStop(1, 'transparent');
    } else if (hType === 'monsoon') {
        extra.monBeam = ctx.createLinearGradient(0, horizonY * 0.55, 0, 0);
        extra.monBeam.addColorStop(0, 'rgba(52,211,153,0.16)'); extra.monBeam.addColorStop(1, 'transparent');
    } else if (hType === 'solar') {
        const r = u * 0.106, cy = horizonY - r * 1.54;
        const g = ctx.createRadialGradient(cx - r * 0.18, cy - r * 0.18, r * 0.06, cx, cy, r);
        g.addColorStop(0, '#ffffff'); g.addColorStop(0.42, '#fef08a'); g.addColorStop(0.76, '#fb923c'); g.addColorStop(1, '#ea580c');
        extra.solarDisc = g;
        const pg = ctx.createRadialGradient(0, 0, r * 0.88, 0, 0, r * 2.15);
        pg.addColorStop(0.0, 'rgba(254,240,138,0.58)');
        pg.addColorStop(0.45, 'rgba(251,146,60,0.28)');
        pg.addColorStop(1.0, 'transparent');
        extra.solarPlume = pg;
        extra.pylonBeam = ctx.createLinearGradient(0, horizonY * 0.70, 0, 0);
        extra.pylonBeam.addColorStop(0, 'rgba(251,191,36,0.22)'); extra.pylonBeam.addColorStop(1, 'transparent');
    } else if (hType === 'cryo') {
        const bands = [
            { baseY: horizonY * 0.25, h: horizonY * 0.24, cBot: 'rgba(0,245,212,0.34)',   cMid: 'rgba(56,189,248,0.16)' },
            { baseY: horizonY * 0.36, h: horizonY * 0.22, cBot: 'rgba(56,189,248,0.30)',  cMid: 'rgba(167,139,250,0.16)' },
            { baseY: horizonY * 0.45, h: horizonY * 0.18, cBot: 'rgba(125,211,252,0.24)', cMid: 'rgba(52,211,153,0.12)' }
        ];
        extra.auroraGrads = bands.map(ab => {
            const ag = ctx.createLinearGradient(0, ab.baseY + 20, 0, Math.max(0, ab.baseY - ab.h));
            ag.addColorStop(0.0, 'transparent'); ag.addColorStop(0.14, ab.cBot); ag.addColorStop(0.55, ab.cMid); ag.addColorStop(1.0, 'transparent');
            return ag;
        });
        extra.cryoBeam = ctx.createLinearGradient(cx, horizonY, cx, 0);
        extra.cryoBeam.addColorStop(0.0, 'rgba(56,189,248,0.28)'); extra.cryoBeam.addColorStop(0.45, 'rgba(186,230,253,0.18)'); extra.cryoBeam.addColorStop(1.0, 'transparent');
    } else if (hType === 'bio') {
        const treeH = H * 0.255, crownY = horizonY - treeH * 0.64;
        extra.tendrilGrad = ctx.createLinearGradient(0, crownY - 24, 0, horizonY - 8);
        extra.tendrilGrad.addColorStop(0.0, 'rgba(74,222,128,0.58)');
        extra.tendrilGrad.addColorStop(0.68, 'rgba(0,245,212,0.75)');
        extra.tendrilGrad.addColorStop(1.0, 'rgba(167,243,208,0.14)');
    } else if (hType === 'eclipse') {
        const r = u * 0.104, ecy = horizonY - r * 1.56;
        const sg = ctx.createRadialGradient(0, 0, r * 0.90, 0, 0, r * 2.55);
        sg.addColorStop(0.0, 'rgba(253,164,175,0.48)');
        sg.addColorStop(0.45, 'rgba(244,63,94,0.20)');
        sg.addColorStop(1.0, 'transparent');
        extra.eclStreamer = sg;
        const rimG = ctx.createRadialGradient(cx, ecy, r * 0.92, cx, ecy, r * 1.24);
        rimG.addColorStop(0.0, '#040002'); rimG.addColorStop(0.32, '#ffe4e6'); rimG.addColorStop(0.55, 'rgba(244,63,94,0.75)'); rimG.addColorStop(1.0, 'transparent');
        extra.eclRim = rimG;
    } else if (hType === 'dune') {
        const r1 = u * 0.086, cx1 = cx + W * 0.13, cy1 = horizonY - H * 0.205;
        const g1 = ctx.createRadialGradient(cx1 - r1 * 0.16, cy1 - r1 * 0.18, r1 * 0.08, cx1, cy1, r1);
        g1.addColorStop(0, '#fffbeb'); g1.addColorStop(0.45, '#fde047'); g1.addColorStop(0.80, '#f97316'); g1.addColorStop(1, '#c2410c');
        extra.duneSun1 = g1;
        extra.duneSunMist = ctx.createLinearGradient(cx1, cy1, cx1, cy1 + r1);
        extra.duneSunMist.addColorStop(0.0, 'transparent'); extra.duneSunMist.addColorStop(0.65, 'rgba(217,119,6,0.18)'); extra.duneSunMist.addColorStop(1.0, 'rgba(92,38,10,0.55)');
        extra.duneBeacon = ctx.createLinearGradient(0, horizonY * 0.65, 0, 0);
        extra.duneBeacon.addColorStop(0.0, 'rgba(254,240,138,0.24)'); extra.duneBeacon.addColorStop(0.45, 'rgba(245,158,11,0.07)'); extra.duneBeacon.addColorStop(1.0, 'transparent');
        extra.pyrShadow = ctx.createLinearGradient(0, horizonY, 0, horizonY - H * 0.16);
        extra.pyrShadow.addColorStop(0.0, '#120601'); extra.pyrShadow.addColorStop(1.0, '#271004');
        extra.pyrLit = ctx.createLinearGradient(0, horizonY - H * 0.16, 0, horizonY);
        extra.pyrLit.addColorStop(0.0, '#6e320b'); extra.pyrLit.addColorStop(0.55, '#3b1905'); extra.pyrLit.addColorStop(1.0, '#1d0a02');
        extra.capGold = ctx.createLinearGradient(0, horizonY - H * 0.18, 0, horizonY - H * 0.08);
        extra.capGold.addColorStop(0.0, '#fffbeb'); extra.capGold.addColorStop(0.55, '#fde047'); extra.capGold.addColorStop(1.0, '#d97706');
    } else if (hType === 'sakura') {
        const mr = u * 0.085, mcy = horizonY - H * 0.228;
        const g = ctx.createRadialGradient(cx - mr * 0.22, mcy - mr * 0.22, mr * 0.08, cx, mcy, mr);
        g.addColorStop(0, '#ffffff'); g.addColorStop(0.62, '#fce7f3'); g.addColorStop(1, '#f472b6');
        extra.moonDisc = g;
        const fh = H * 0.162, snowY = horizonY - fh;
        const sg = ctx.createLinearGradient(cx, snowY, cx, snowY + fh * 0.44);
        sg.addColorStop(0.0, '#ffffff'); sg.addColorStop(0.65, '#fdf2f8'); sg.addColorStop(1.0, '#fbcfe8');
        extra.fujiSnow = sg;
    } else if (hType === 'saturn') {
        const r = u * 0.104;
        // Centered at origin (used inside translated oblate planet space)
        const g = ctx.createRadialGradient(-r * 0.34, -r * 0.32, r * 0.06, 0, 0, r * 1.08);
        g.addColorStop(0.00, '#fef9e7');
        g.addColorStop(0.24, '#e5d4b3');
        g.addColorStop(0.52, '#9fa8da');
        g.addColorStop(0.80, '#3730a3');
        g.addColorStop(1.00, '#09071a');
        extra.saturnGlobe = g;

        const sh = ctx.createRadialGradient(-r * 0.42, -r * 0.36, r * 0.30, r * 0.28, r * 0.28, r * 1.24);
        sh.addColorStop(0.00, 'rgba(2,3,10,0)');
        sh.addColorStop(0.54, 'rgba(2,3,10,0.16)');
        sh.addColorStop(0.82, 'rgba(2,3,10,0.68)');
        sh.addColorStop(1.00, 'rgba(2,3,10,0.92)');
        extra.saturnShadow = sh;
    }

    cachedBiomeGrads.extra = extra;
    return cachedBiomeGrads;
}

// =========================================================================
// 6. ALL 14 DIMENSIONS (WITH REAL SPINNING SPACE SATURN RINGS!)
// =========================================================================
function renderUniqueDimensionHorizon(W, H, horizonY, theme, now, dynamicWorldColor, cosmicHue, cosmicPalette = null) {
    const cx = W * 0.5, u = Math.min(W, H);
    const gs = RS.state.gameState, gfx = RS.state.globalSettings.graphics;
    const showP = gfx.pillars;
    const animOn = Boolean(gfx.transitions);
    const bloomOn = Boolean(gfx.bloom);
    const isEp250Active = Boolean(gs.running && gs.epoch === 250);
    const hType = isEp250Active ? 'cosmic250' : (theme.horizonType || 'cyber');
    const extra = cachedBiomeGrads.extra || {};

    ctx.save();
    try {
        ctx.beginPath();
        ctx.rect(0, 0, W, horizonY);
        ctx.clip();

        if (hType === 'cosmic250') {
            const pal = cosmicPalette || getLiveCosmicPalette(now);
            renderCosmicSingularityScene(W, H, horizonY, now, pal);
            return;
        }

        if (hType === 'cyber') {
            const sunR = u * 0.132, cy = horizonY - sunR * 0.35;
            const cybL = getTintedCloudSprite('cyb_nebL', 0, '#00f5d4');
            const cybR = getTintedCloudSprite('cyb_nebR', 1, '#ff007f');
            ctx.save();
            ctx.globalAlpha = 0.22;
            ctx.drawImage(cybL, cx - W * 0.52 + Math.sin(now * 0.0004) * 20, horizonY * 0.08, W * 0.55, horizonY * 0.72);
            ctx.drawImage(cybR, cx - W * 0.03 - Math.sin(now * 0.0004) * 20, horizonY * 0.06, W * 0.55, horizonY * 0.72);
            ctx.restore();
            stampGlow(cx, cy, sunR * 2.5, sunR * 2.2, 'cyb_sun', 'rgba(56,189,248,0.34)', 'rgba(236,72,153,0.12)');

            if (showP) {
                [-1, 1].forEach((s, i) => {
                    const bx = cx + s * W * 0.24, ang = Math.sin(now * 0.0012 + i * 1.7) * 0.34;
                    const tx = bx + Math.sin(ang) * horizonY * 1.1;
                    ctx.fillStyle = i === 0 ? (extra.beamL || 'rgba(0,245,212,0.12)') : (extra.beamR || 'rgba(244,114,182,0.12)');
                    ctx.beginPath(); ctx.moveTo(bx - 5, horizonY); ctx.lineTo(tx - 34, 0); ctx.lineTo(tx + 34, 0); ctx.lineTo(bx + 5, horizonY); ctx.closePath(); ctx.fill();
                });
            }

            ctx.save();
            ctx.beginPath(); ctx.arc(cx, cy, sunR, 0, Math.PI * 2); ctx.clip();
            ctx.fillStyle = extra.sunBody || '#38bdf8';
            ctx.fillRect(cx - sunR, cy - sunR, sunR * 2, sunR * 2);
            const scanOff = (now * 0.014) % (sunR * 0.14);
            ctx.fillStyle = theme.skyBot;
            for (let s = 0; s < 6; s++) {
                const sy = horizonY - s * (sunR * 0.14) - scanOff;
                if (sy > cy - sunR * 0.15) ctx.fillRect(cx - sunR, sy, sunR * 2, 1.8 + (5 - s) * 0.55);
            }
            ctx.restore();

            const farCnt = 18, farW = W / farCnt;
            ctx.fillStyle = '#070f24';
            ctx.beginPath();
            for (let b = 0; b < farCnt; b++) {
                const bx = b * farW, distC = Math.abs((bx + farW * 0.5) - cx) / (W * 0.5);
                const bh = (22 + ((b * 53) % 44)) * (0.55 + distC * 0.72);
                ctx.rect(bx, horizonY - bh, farW + 1, bh);
            }
            ctx.fill();

            for (let pass = 0; pass < 3; pass++) {
                ctx.fillStyle = pass === 0 ? 'rgba(0,245,212,0.85)' : (pass === 1 ? 'rgba(255,0,127,0.85)' : '#ffffff');
                ctx.beginPath();
                for (let f = 0; f < 6; f++) {
                    const dir = f % 2 === 0 ? 1 : -1;
                    if (pass === 0 && dir < 0) continue;
                    if (pass === 1 && dir > 0) continue;
                    const fx = ((now * (0.068 + f * 0.016) * dir + f * 240) % W + W) % W;
                    const fy = horizonY - 46 - f * 14 + Math.sin(now * 0.003 + f) * 3.5;
                    if (pass < 2) ctx.rect(fx, fy, 16, 1.8);
                    else ctx.rect(dir > 0 ? fx + 13.5 : fx, fy, 2.8, 1.8);
                }
                ctx.fill();
            }

            const bCount = 24, bw = W / bCount;
            const bHeights = new Float32Array(bCount);
            ctx.fillStyle = '#040711';
            ctx.beginPath();
            for (let b = 0; b < bCount; b++) {
                const bx = b * bw, distC = Math.abs((bx + bw * 0.5) - cx) / (W * 0.5);
                const bh = (16 + ((b * 41) % 42)) * (0.42 + distC * 0.78);
                bHeights[b] = bh;
                ctx.rect(bx, horizonY - bh, bw + 1, bh);
            }
            ctx.fill();

            ctx.lineWidth = 1;
            ctx.strokeStyle = 'rgba(56,189,248,0.36)';
            ctx.beginPath();
            for (let b = 0; b < bCount; b++) {
                if (b % 3 === 0) continue;
                const bx = b * bw, bh = bHeights[b];
                ctx.rect(bx, horizonY - bh, bw, bh);
                if (bh > 32) { ctx.moveTo(bx + bw * 0.5, horizonY - bh); ctx.lineTo(bx + bw * 0.5, horizonY - bh - 11); }
            }
            ctx.stroke();

            ctx.strokeStyle = 'rgba(244,114,182,0.34)';
            ctx.beginPath();
            for (let b = 0; b < bCount; b += 3) {
                const bx = b * bw, bh = bHeights[b];
                ctx.rect(bx, horizonY - bh, bw, bh);
                if (bh > 32) { ctx.moveTo(bx + bw * 0.5, horizonY - bh); ctx.lineTo(bx + bw * 0.5, horizonY - bh - 11); }
            }
            ctx.stroke();

            const holoA = 0.48 + 0.24 * Math.sin(now * 0.004);
            ctx.fillStyle = `rgba(56,189,248,${holoA})`;
            ctx.beginPath();
            for (let b = 1; b < bCount; b += 2) ctx.rect(b * bw + 3, horizonY - bHeights[b] + 4, Math.max(2, bw - 6), 2.2);
            ctx.fill();

            ctx.fillStyle = `rgba(244,114,182,${holoA})`;
            ctx.beginPath();
            for (let b = 0; b < bCount; b += 2) ctx.rect(b * bw + 3, horizonY - bHeights[b] + 4, Math.max(2, bw - 6), 2.2);
            ctx.fill();

            ctx.fillStyle = '#00f5d4';
            ctx.beginPath();
            for (let b = 1; b < bCount; b += 2) {
                const bh = bHeights[b], pulseY = horizonY - ((now * 0.034 + b * 19) % Math.max(8, bh - 6));
                ctx.rect(b * bw + bw * 0.5 - 1.2, pulseY, 2.4, 3.8);
            }
            ctx.fill();

            ctx.fillStyle = '#f472b6';
            ctx.beginPath();
            for (let b = 0; b < bCount; b += 2) {
                const bh = bHeights[b], pulseY = horizonY - ((now * 0.034 + b * 19) % Math.max(8, bh - 6));
                ctx.rect(b * bw + bw * 0.5 - 1.2, pulseY, 2.4, 3.8);
            }
            ctx.fill();

            ctx.fillStyle = '#ff1e42';
            ctx.beginPath();
            for (let b = 0; b < bCount; b++) {
                const bh = bHeights[b];
                if (bh > 32 && Math.sin(now * 0.0055 + b) > 0.2) {
                    const ax = b * bw + bw * 0.5, ay = horizonY - bh - 12;
                    ctx.moveTo(ax + 1.7, ay); ctx.arc(ax, ay, 1.7, 0, Math.PI * 2);
                }
            }
            ctx.fill();
        }
        else if (hType === 'monsoon') {
            const flashPhase = Math.floor(now * 0.0085) % 13;
            const isLightning = flashPhase === 0;
            const lx = cx + Math.sin(Math.floor(now * 0.0012) * 3.7) * W * 0.24;

            const cloudSpr = getTintedCloudSprite(isLightning ? 'mon_cl_lit' : 'mon_cl_drk', 0, isLightning ? '#34d399' : '#0f363e');
            ctx.save();
            ctx.globalAlpha = isLightning ? 0.52 : 0.62;
            for (let c = 0; c < 6; c++) {
                const clx = ((c * W * 0.22 + now * (0.016 + (c % 2) * 0.006)) % (W + 320)) - 160;
                const cly = horizonY * (0.04 + (c % 3) * 0.10);
                ctx.drawImage(cloudSpr, clx - W * 0.18, cly, W * 0.36, horizonY * 0.44);
            }
            ctx.restore();
            stampGlow(cx, horizonY, W * 0.48, H * 0.15, 'mon_haze', 'rgba(16,185,129,0.24)', 'rgba(14,116,144,0.07)');

            if (isLightning) {
                stampGlow(lx, horizonY * 0.28, u * 0.30, u * 0.24, 'mon_bolt_gl', 'rgba(167,243,208,0.40)', 'rgba(16,185,129,0.12)');
                ctx.strokeStyle = '#ecfdf5'; ctx.lineWidth = 2.3;
                ctx.beginPath(); ctx.moveTo(lx, 0); ctx.lineTo(lx - 16, horizonY * 0.34); ctx.lineTo(lx + 12, horizonY * 0.52); ctx.lineTo(lx - 18, horizonY); ctx.stroke();
                ctx.strokeStyle = 'rgba(52,211,153,0.70)'; ctx.lineWidth = 1.3;
                ctx.beginPath(); ctx.moveTo(lx - 16, horizonY * 0.34); ctx.lineTo(lx - 54, horizonY * 0.68); ctx.moveTo(lx + 12, horizonY * 0.52); ctx.lineTo(lx + 44, horizonY * 0.84); ctx.stroke();
            }

            const spanW = W * 0.26, towerH = H * 0.20, deckY = horizonY - H * 0.048;
            const waveX = cx - spanW + ((now * 0.18) % (spanW * 2));
            ctx.strokeStyle = 'rgba(16,185,129,0.34)'; ctx.lineWidth = 1.1;
            ctx.beginPath();
            for (let x = cx - spanW; x <= cx + spanW; x += 16) {
                if (Math.abs(x - waveX) < 42) continue;
                const norm = (x - cx) / spanW;
                const cableY = (horizonY - towerH) + (1 - norm * norm) * (deckY - (horizonY - towerH) - 6);
                ctx.moveTo(x, cableY); ctx.lineTo(x, deckY);
            }
            ctx.stroke();

            ctx.strokeStyle = 'rgba(110,231,183,0.78)'; ctx.lineWidth = 1.65;
            ctx.beginPath();
            for (let x = cx - spanW; x <= cx + spanW; x += 16) {
                if (Math.abs(x - waveX) >= 42) continue;
                const norm = (x - cx) / spanW;
                const cableY = (horizonY - towerH) + (1 - norm * norm) * (deckY - (horizonY - towerH) - 6);
                ctx.moveTo(x, cableY); ctx.lineTo(x, deckY);
            }
            ctx.stroke();

            ctx.strokeStyle = '#10b981'; ctx.lineWidth = 2.2;
            ctx.beginPath();
            ctx.moveTo(cx - spanW, horizonY - towerH); ctx.quadraticCurveTo(cx, deckY - 6, cx + spanW, horizonY - towerH);
            ctx.moveTo(0, deckY); ctx.lineTo(cx - spanW, horizonY - towerH);
            ctx.moveTo(cx + spanW, horizonY - towerH); ctx.lineTo(W, deckY);
            ctx.stroke();
            ctx.fillStyle = '#041214'; ctx.fillRect(0, deckY, W, 4.5);

            for (let p = 0; p < 2; p++) {
                ctx.fillStyle = p === 0 ? '#fef08a' : '#ff1e42';
                ctx.beginPath();
                for (let tr = p; tr < 12; tr += 2) {
                    const tx = ((now * (p === 0 ? 0.088 : -0.078) + tr * 125) % W + W) % W;
                    ctx.rect(tx, deckY - 2, 7.5, 1.8);
                }
                ctx.fill();
            }

            [-1, 1].forEach((s, idx) => {
                const tx = cx + s * spanW;
                if (showP) {
                    const beamA = Math.sin(now * 0.0014 + idx * 2.2) * 0.38;
                    const bx = tx + Math.sin(beamA) * horizonY;
                    ctx.fillStyle = extra.monBeam || 'rgba(52,211,153,0.14)';
                    ctx.beginPath(); ctx.moveTo(tx - 4, horizonY - towerH); ctx.lineTo(bx - 26, 0); ctx.lineTo(bx + 26, 0); ctx.lineTo(tx + 4, horizonY - towerH); ctx.closePath(); ctx.fill();
                }
                ctx.fillStyle = '#05191d'; ctx.strokeStyle = '#10b981'; ctx.lineWidth = 1.7;
                ctx.beginPath(); ctx.moveTo(tx - 12, horizonY); ctx.lineTo(tx - 6, horizonY - towerH); ctx.lineTo(tx + 6, horizonY - towerH); ctx.lineTo(tx + 12, horizonY); ctx.closePath(); ctx.fill(); ctx.stroke();
                ctx.fillStyle = 'rgba(16,185,129,0.5)'; ctx.fillRect(tx - 7, horizonY - towerH * 0.65, 14, 2.5); ctx.fillRect(tx - 9, horizonY - towerH * 0.35, 18, 2.5);
                const beaconR = 2.4 + Math.sin(now * 0.008 + idx * Math.PI) * 1.1;
                stampGlow(tx, horizonY - towerH - 3, 12, 12, 'mon_bcn', 'rgba(52,211,153,0.65)', 'rgba(16,185,129,0.18)');
                ctx.fillStyle = '#a7f3d0'; ctx.beginPath(); ctx.arc(tx, horizonY - towerH - 3, beaconR, 0, Math.PI * 2); ctx.fill();
            });
        }
        else if (hType === 'solar') {
            const r = u * 0.106, cy = horizonY - r * 1.54;
            const dysonTilt = -0.20 + Math.sin(now * 0.0007) * 0.03;

            stampGlow(cx, horizonY, W * 0.64, H * 0.20, 'sol_hor', 'rgba(249,115,22,0.34)', 'rgba(190,18,60,0.09)');
            stampGlow(cx, cy, r * 3.6, r * 3.2, 'sol_cor', 'rgba(251,146,60,0.50)', 'rgba(234,88,12,0.14)');
            stampGlow(cx, cy, r * 1.8, r * 1.8, 'sol_in', 'rgba(254,240,138,0.60)', 'rgba(245,158,11,0.18)');

            ctx.save();
            ctx.translate(cx, cy);
            ctx.fillStyle = extra.solarPlume || 'rgba(251,146,60,0.38)';
            ctx.beginPath();
            for (let p = 0; p < 10; p++) {
                const baseA = (p / 10) * Math.PI * 2 + now * 0.00032 * (p % 2 === 0 ? 1 : -0.65);
                const curl = Math.sin(now * 0.0022 + p * 1.8) * 0.20;
                const len = r * (1.54 + (p % 3) * 0.24 + Math.sin(now * 0.0028 + p) * 0.13);
                const spread = 0.24 + (p % 2) * 0.06;
                const x1 = Math.cos(baseA - spread) * r * 0.92, y1 = Math.sin(baseA - spread) * r * 0.92;
                const x2 = Math.cos(baseA + spread) * r * 0.92, y2 = Math.sin(baseA + spread) * r * 0.92;
                const xm1 = Math.cos(baseA - spread * 0.35 + curl * 0.5) * (r * 1.28), ym1 = Math.sin(baseA - spread * 0.35 + curl * 0.5) * (r * 1.28);
                const xm2 = Math.cos(baseA + spread * 0.35 + curl * 0.5) * (r * 1.28), ym2 = Math.sin(baseA + spread * 0.35 + curl * 0.5) * (r * 1.28);
                const xt = Math.cos(baseA + curl) * len, yt = Math.sin(baseA + curl) * len;
                ctx.moveTo(x1, y1); ctx.quadraticCurveTo(xm1, ym1, xt, yt); ctx.quadraticCurveTo(xm2, ym2, x2, y2); ctx.closePath();
            }
            ctx.fill();

            const beadPts = [];
            ctx.lineWidth = 2.2;
            for (let pass = 0; pass < 2; pass++) {
                ctx.strokeStyle = pass === 0 ? 'rgba(251,146,60,0.82)' : 'rgba(254,240,138,0.72)';
                ctx.beginPath();
                for (let i = pass; i < 5; i += 2) {
                    const baseA = (i / 5) * Math.PI * 2 + now * 0.00055;
                    const spanA = 0.42 + (i % 2) * 0.12;
                    const archH = r * (1.30 + Math.sin(now * 0.0034 + i * 2.1) * 0.11);
                    const a1 = baseA - spanA * 0.5, a2 = baseA + spanA * 0.5;
                    const p1x = Math.cos(a1) * r * 0.96, p1y = Math.sin(a1) * r * 0.96;
                    const cpx = Math.cos(baseA) * archH, cpy = Math.sin(baseA) * archH;
                    const p2x = Math.cos(a2) * r * 0.96, p2y = Math.sin(a2) * r * 0.96;
                    ctx.moveTo(p1x, p1y); ctx.quadraticCurveTo(cpx, cpy, p2x, p2y);
                    const pt = (now * 0.0012 + i * 0.2) % 1, inv = 1 - pt;
                    beadPts.push([inv * inv * p1x + 2 * inv * pt * cpx + pt * pt * p2x, inv * inv * p1y + 2 * inv * pt * cpy + pt * pt * p2y]);
                }
                ctx.stroke();
            }
            ctx.fillStyle = '#ffffff';
            ctx.beginPath();
            beadPts.forEach(([kx, ky]) => { ctx.moveTo(kx + 2.4, ky); ctx.arc(kx, ky, 2.4, 0, Math.PI * 2); });
            ctx.fill();

            ctx.save();
            ctx.rotate(dysonTilt);
            const dRx = r * 1.72, dRy = r * 0.36;
            ctx.strokeStyle = 'rgba(251,191,36,0.55)'; ctx.lineWidth = 3.2;
            ctx.beginPath(); ctx.ellipse(0, 0, dRx, dRy, 0, Math.PI, Math.PI * 2); ctx.stroke();
            ctx.strokeStyle = 'rgba(254,240,138,0.72)'; ctx.lineWidth = 1.2;
            ctx.beginPath(); ctx.ellipse(0, 0, dRx * 1.07, dRy * 1.07, 0, Math.PI, Math.PI * 2); ctx.stroke();
            ctx.fillStyle = '#fde68a';
            ctx.beginPath();
            for (let n = 0; n < 8; n++) {
                const na = (n / 8) * Math.PI * 2 + now * 0.0011;
                if (Math.sin(na) >= 0) continue;
                ctx.rect(Math.cos(na) * dRx - 2.5, Math.sin(na) * dRy - 2, 5, 4);
            }
            ctx.fill();
            ctx.restore();
            ctx.restore();

            ctx.save();
            ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.clip();
            ctx.fillStyle = extra.solarDisc || '#fff7ed';
            ctx.fillRect(cx - r, cy - r, r * 2, r * 2);
            ctx.strokeStyle = 'rgba(255,255,255,0.28)'; ctx.lineWidth = 2.2; ctx.lineCap = 'round';
            for (let sw = 0; sw < 3; sw++) {
                const sx = cx + Math.sin(now * 0.0014 + sw * 2.1) * r * 0.42, sy = cy + (sw - 1) * r * 0.34;
                ctx.beginPath();
                ctx.ellipse(sx, sy, r * 0.44, r * 0.14, 0.22, 0.15, Math.PI - 0.15);
                ctx.stroke();
            }
            ctx.restore();

            ctx.save();
            ctx.translate(cx, cy);
            ctx.rotate(dysonTilt);
            const dRxF = r * 1.72, dRyF = r * 0.36;
            ctx.strokeStyle = '#24090e'; ctx.lineWidth = 5.4;
            ctx.beginPath(); ctx.ellipse(0, 0, dRxF, dRyF, 0, 0, Math.PI); ctx.stroke();
            ctx.strokeStyle = '#fbbf24'; ctx.lineWidth = 2.4;
            ctx.beginPath(); ctx.ellipse(0, 0, dRxF, dRyF, 0, 0, Math.PI); ctx.stroke();
            ctx.strokeStyle = '#fef08a'; ctx.lineWidth = 1.1;
            ctx.beginPath(); ctx.ellipse(0, 0, dRxF * 1.07, dRyF * 1.07, 0, 0, Math.PI); ctx.stroke();

            ctx.fillStyle = '#1d070c'; ctx.strokeStyle = '#fef08a'; ctx.lineWidth = 1.2;
            ctx.beginPath();
            const fNodes = [];
            for (let n = 0; n < 8; n++) {
                const na = (n / 8) * Math.PI * 2 + now * 0.0011;
                if (Math.sin(na) < 0) continue;
                const nx = Math.cos(na) * dRxF, ny = Math.sin(na) * dRyF;
                ctx.rect(nx - 4.5, ny - 3, 9, 6); fNodes.push([nx, ny]);
            }
            ctx.fill(); ctx.stroke();
            ctx.fillStyle = '#ffffff';
            ctx.beginPath();
            fNodes.forEach(([nx, ny]) => ctx.rect(nx - 1.5, ny - 1, 3, 2));
            ctx.fill();
            ctx.restore();

            ctx.fillStyle = '#1c060d';
            ctx.beginPath(); ctx.moveTo(0, horizonY);
            ctx.lineTo(W * 0.10, horizonY - H * 0.068); ctx.lineTo(W * 0.21, horizonY - H * 0.044);
            ctx.lineTo(W * 0.34, horizonY - H * 0.018); ctx.lineTo(W * 0.66, horizonY - H * 0.018);
            ctx.lineTo(W * 0.79, horizonY - H * 0.046); ctx.lineTo(W * 0.90, horizonY - H * 0.072);
            ctx.lineTo(W, horizonY); ctx.closePath(); ctx.fill();

            [-1, 1].forEach((s, idx) => {
                const bob = Math.sin(now * 0.0028 + s * 1.4) * 5.2;
                const px = cx + s * (W * 0.28), py = horizonY - H * 0.135 + bob;
                const ex = cx + s * r * 1.02;

                if (showP) {
                    ctx.fillStyle = extra.pylonBeam || 'rgba(251,191,36,0.16)';
                    ctx.fillRect(px - 3.5, 0, 7, py);
                }

                const cpx = (px + cx) * 0.5, cpy = cy - 26 + bob;
                for (let st = 0; st < 2; st++) {
                    const waveY = Math.sin(now * 0.0045 + st * Math.PI + idx) * 9;
                    ctx.strokeStyle = st === 0 ? 'rgba(254,240,138,0.65)' : 'rgba(249,115,22,0.52)';
                    ctx.lineWidth = st === 0 ? 2.0 : 1.35;
                    ctx.beginPath(); ctx.moveTo(px, py); ctx.quadraticCurveTo(cpx, cpy + waveY, ex, cy); ctx.stroke();
                }
                for (let p = 0; p < 3; p++) {
                    const t = (now * 0.00095 + p * 0.333) % 1, inv = 1 - t;
                    const kx = inv * inv * ex + 2 * inv * t * cpx + t * t * px;
                    const ky = inv * inv * cy + 2 * inv * t * cpy + t * t * py;
                    stampGlow(kx, ky, 8, 8, 'sol_pkt', 'rgba(255,255,255,0.9)', 'rgba(251,146,60,0.3)');
                    ctx.fillStyle = '#ffffff'; ctx.beginPath(); ctx.arc(kx, ky, 2.3, 0, Math.PI * 2); ctx.fill();
                }

                ctx.fillStyle = '#17050a'; ctx.strokeStyle = '#f59e0b'; ctx.lineWidth = 1.5;
                ctx.beginPath();
                ctx.moveTo(px - 22, horizonY); ctx.lineTo(px - 14, py + 24); ctx.lineTo(px - 6, py + 32);
                ctx.lineTo(px + 6, py + 32); ctx.lineTo(px + 14, py + 24); ctx.lineTo(px + 22, horizonY);
                ctx.closePath(); ctx.fill(); ctx.stroke();

                stampGlow(px, py, 24, 24, 'sol_core', 'rgba(254,240,138,0.68)', 'rgba(249,115,22,0.18)');
                ctx.fillStyle = '#26080f'; ctx.strokeStyle = '#fde047'; ctx.lineWidth = 1.8;
                ctx.beginPath(); ctx.moveTo(px, py - 24); ctx.lineTo(px + 16, py); ctx.lineTo(px, py + 24); ctx.lineTo(px - 16, py); ctx.closePath(); ctx.fill(); ctx.stroke();
                ctx.fillStyle = 'rgba(251,191,36,0.34)';
                ctx.beginPath(); ctx.moveTo(px, py - 24); ctx.lineTo(px + 16, py); ctx.lineTo(px, py + 24); ctx.closePath(); ctx.fill();
                ctx.fillStyle = '#ffffff'; ctx.beginPath(); ctx.arc(px, py, 3.8, 0, Math.PI * 2); ctx.fill();
            });
        }
        else if (hType === 'cryo') {
            stampGlow(cx, horizonY, W * 0.58, H * 0.17, 'cryo_hor', 'rgba(56,189,248,0.28)', 'rgba(14,165,233,0.07)');

            if (showP && extra.auroraGrads) {
                const auroraMeta = [
                    { baseY: horizonY * 0.25, cBot: 'rgba(0,245,212,0.34)',   spd: 0.0011,  freq: 0.0042, amp: 20 },
                    { baseY: horizonY * 0.36, cBot: 'rgba(56,189,248,0.30)',  spd: -0.0009, freq: 0.0056, amp: 17 },
                    { baseY: horizonY * 0.45, cBot: 'rgba(125,211,252,0.24)', spd: 0.0014,  freq: 0.0036, amp: 14 }
                ];
                const stepX = Math.max(24, Math.round(W / 28));
                for (let b = 0; b < auroraMeta.length; b++) {
                    const ab = auroraMeta[b], pts = [];
                    for (let x = 0; x <= W + stepX; x += stepX) {
                        const y = ab.baseY + Math.sin(x * ab.freq + now * ab.spd + b * 2.1) * ab.amp + Math.cos(x * ab.freq * 1.9 - now * ab.spd * 1.3) * (ab.amp * 0.35);
                        pts.push(x, y);
                    }
                    ctx.fillStyle = extra.auroraGrads[b];
                    ctx.beginPath();
                    ctx.moveTo(0, 0);
                    for (let p = 0; p < pts.length; p += 2) ctx.lineTo(pts[p], pts[p + 1]);
                    ctx.lineTo(W + stepX, 0); ctx.closePath(); ctx.fill();

                    ctx.strokeStyle = ab.cBot; ctx.lineWidth = 1.6;
                    ctx.beginPath();
                    for (let p = 0; p < pts.length; p += 2) { if (p === 0) ctx.moveTo(pts[p], pts[p + 1]); else ctx.lineTo(pts[p], pts[p + 1]); }
                    ctx.stroke();
                }
            }

            ctx.fillStyle = 'rgba(10,44,82,0.72)';
            ctx.beginPath();
            ctx.moveTo(0, horizonY);
            [[0.06, 0.12], [0.14, 0.19], [0.22, 0.10], [0.31, 0.17], [0.40, 0.08], [0.50, 0.13], [0.60, 0.08], [0.69, 0.18], [0.78, 0.11], [0.87, 0.20], [0.95, 0.11]]
                .forEach(([fx, fh]) => ctx.lineTo(W * fx, horizonY - H * fh));
            ctx.lineTo(W, horizonY); ctx.closePath(); ctx.fill();

            const monY = horizonY - H * 0.215 + Math.sin(now * 0.0022) * 5.5;
            const monH = u * 0.118, monW = u * 0.044;

            if (showP) {
                ctx.fillStyle = extra.cryoBeam || 'rgba(125,211,252,0.22)';
                ctx.beginPath();
                ctx.moveTo(cx - monW * 0.65, horizonY); ctx.lineTo(cx - monW * 0.22, 0);
                ctx.lineTo(cx + monW * 0.22, 0); ctx.lineTo(cx + monW * 0.65, horizonY);
                ctx.closePath(); ctx.fill();
            }

            stampGlow(cx, monY, monH * 1.9, monH * 1.5, 'cryo_c', 'rgba(186,230,253,0.44)', 'rgba(56,189,248,0.12)');

            const drawCryoRings = (frontPass) => {
                ctx.save();
                ctx.translate(cx, monY);
                const rings = [
                    { rx: monH * 1.32, ry: monH * 0.34, rot: -0.22, spd: 0.0018,  col: 'rgba(125,211,252,0.75)', cnt: 6 },
                    { rx: monH * 1.05, ry: monH * 0.28, rot:  0.24, spd: -0.0023, col: 'rgba(167,243,208,0.68)', cnt: 5 }
                ];
                rings.forEach(rg => {
                    ctx.save();
                    ctx.rotate(rg.rot);
                    ctx.strokeStyle = rg.col; ctx.lineWidth = 1.45;
                    ctx.beginPath();
                    if (frontPass) ctx.ellipse(0, 0, rg.rx, rg.ry, 0, 0, Math.PI);
                    else ctx.ellipse(0, 0, rg.rx, rg.ry, 0, Math.PI, Math.PI * 2);
                    ctx.stroke();

                    const sz = frontPass ? 5.2 : 3.6;
                    ctx.strokeStyle = '#e0f2fe'; ctx.lineWidth = 0.9;
                    for (let pass = 0; pass < 2; pass++) {
                        ctx.fillStyle = pass === 0 ? '#ffffff' : '#7dd3fc';
                        ctx.beginPath();
                        for (let s = pass; s < rg.cnt; s += 2) {
                            const sa = (s / rg.cnt) * Math.PI * 2 + now * rg.spd;
                            if ((Math.sin(sa) >= 0) !== frontPass) continue;
                            const sx = Math.cos(sa) * rg.rx, sy = Math.sin(sa) * rg.ry;
                            ctx.moveTo(sx, sy - sz * 1.3); ctx.lineTo(sx + sz * 0.72, sy);
                            ctx.lineTo(sx, sy + sz * 1.3); ctx.lineTo(sx - sz * 0.72, sy); ctx.closePath();
                        }
                        ctx.fill(); ctx.stroke();
                    }
                    ctx.restore();
                });
                ctx.restore();
            };

            drawCryoRings(false);

            ctx.save();
            ctx.translate(cx, monY);
            ctx.fillStyle = '#082f54'; ctx.strokeStyle = '#bae6fd'; ctx.lineWidth = 1.8;
            ctx.beginPath();
            ctx.moveTo(0, -monH); ctx.lineTo(monW, -monH * 0.20); ctx.lineTo(monW * 0.72, monH * 0.52);
            ctx.lineTo(0, monH); ctx.lineTo(-monW * 0.72, monH * 0.52); ctx.lineTo(-monW, -monH * 0.20);
            ctx.closePath(); ctx.fill(); ctx.stroke();

            ctx.fillStyle = 'rgba(186,230,253,0.44)';
            ctx.beginPath();
            ctx.moveTo(0, -monH); ctx.lineTo(monW, -monH * 0.20); ctx.lineTo(monW * 0.72, monH * 0.52);
            ctx.lineTo(0, monH); ctx.lineTo(monW * 0.16, 0); ctx.closePath(); ctx.fill();

            const corePulse = 0.85 + 0.15 * Math.sin(now * 0.005);
            ctx.strokeStyle = '#e0f2fe'; ctx.lineWidth = 1.25;
            ctx.beginPath(); ctx.moveTo(0, -monH); ctx.lineTo(0, monH); ctx.stroke();
            ctx.fillStyle = '#ffffff';
            ctx.beginPath();
            ctx.moveTo(0, -monH * 0.34 * corePulse); ctx.lineTo(monW * 0.34 * corePulse, 0);
            ctx.lineTo(0, monH * 0.34 * corePulse); ctx.lineTo(-monW * 0.34 * corePulse, 0);
            ctx.closePath(); ctx.fill();
            ctx.restore();

            drawCryoRings(true);

            [
                { ox: -0.39, h: 0.155, w: 0.032, tilt: -0.14 },
                { ox: -0.27, h: 0.125, w: 0.026, tilt:  0.10 },
                { ox: -0.17, h: 0.095, w: 0.022, tilt: -0.08 },
                { ox:  0.17, h: 0.095, w: 0.022, tilt:  0.08 },
                { ox:  0.27, h: 0.130, w: 0.026, tilt: -0.10 },
                { ox:  0.39, h: 0.160, w: 0.032, tilt:  0.14 }
            ].forEach((cc, idx) => {
                const bx = cx + cc.ox * W, ch = H * cc.h, cw = W * cc.w;
                ctx.save();
                ctx.translate(bx, horizonY); ctx.rotate(cc.tilt);
                ctx.fillStyle = '#041a34'; ctx.strokeStyle = '#7dd3fc'; ctx.lineWidth = 1.4;
                ctx.beginPath(); ctx.moveTo(-cw, 0); ctx.lineTo(-cw * 0.72, -ch * 0.72); ctx.lineTo(0, -ch); ctx.lineTo(cw * 0.72, -ch * 0.72); ctx.lineTo(cw, 0); ctx.closePath(); ctx.fill(); ctx.stroke();
                ctx.fillStyle = 'rgba(186,230,253,0.32)';
                ctx.beginPath(); ctx.moveTo(0, -ch); ctx.lineTo(cw * 0.72, -ch * 0.72); ctx.lineTo(cw, 0); ctx.lineTo(cw * 0.08, 0); ctx.closePath(); ctx.fill();
                const sideDir = idx < 3 ? 1 : -1;
                ctx.fillStyle = '#072a4f'; ctx.strokeStyle = '#38bdf8'; ctx.lineWidth = 1.1;
                ctx.beginPath(); ctx.moveTo(sideDir * cw * 0.55, 0); ctx.lineTo(sideDir * cw * 1.45, -ch * 0.56); ctx.lineTo(sideDir * cw * 1.55, 0); ctx.closePath(); ctx.fill(); ctx.stroke();
                ctx.restore();
            });

            const mistSpr = getTintedCloudSprite('cryo_mst', 2, '#bae6fd');
            ctx.save(); ctx.globalAlpha = 0.20;
            for (let m = 0; m < 4; m++) {
                const mx = ((now * (0.025 + m * 0.008) + m * W * 0.31) % (W + 320)) - 160;
                ctx.drawImage(mistSpr, mx - W * 0.18, horizonY - 46 - (m % 2) * 14, W * 0.36, 62);
            }
            ctx.restore();
        }
        else if (hType === 'bio') {
            const treeH = H * 0.255, treeTopY = horizonY - treeH;
            const sway = Math.sin(now * 0.0017) * 5.2;

            stampGlow(cx, horizonY, W * 0.56, H * 0.17, 'bio_hor', 'rgba(16,185,129,0.26)', 'rgba(0,245,212,0.06)');
            stampGlow(cx + sway * 0.6, treeTopY + treeH * 0.28, u * 0.30, u * 0.17, 'bio_can', 'rgba(0,245,212,0.26)', 'rgba(34,197,94,0.08)');

            ctx.fillStyle = '#03170d';
            ctx.beginPath();
            ctx.moveTo(0, horizonY);
            ctx.quadraticCurveTo(W * 0.14, horizonY - H * 0.056, W * 0.28, horizonY - H * 0.024);
            ctx.quadraticCurveTo(W * 0.50, horizonY - H * 0.072, W * 0.72, horizonY - H * 0.026);
            ctx.quadraticCurveTo(W * 0.88, horizonY - H * 0.058, W, horizonY - H * 0.018);
            ctx.lineTo(W, horizonY); ctx.closePath(); ctx.fill();

            for (let pass = 0; pass < 2; pass++) {
                ctx.fillStyle = pass === 0 ? 'rgba(74,222,128,0.72)' : 'rgba(0,245,212,0.72)';
                ctx.beginPath();
                for (let sp = pass; sp < 18; sp += 2) {
                    const p = (now * (0.00024 + (sp % 3) * 0.00007) + sp * 0.055) % 1;
                    const sx = cx + ((sp * 137) % Math.max(100, W * 0.82)) - W * 0.41 + Math.sin(now * 0.0026 + sp) * 16;
                    const sy = horizonY - p * (horizonY * 0.88);
                    const rad = (1 - p * 0.35) * 2.1;
                    ctx.moveTo(sx + rad, sy); ctx.arc(sx, sy, rad, 0, Math.PI * 2);
                }
                ctx.fill();
            }

            const trunkW = u * 0.028, crownY = treeTopY + treeH * 0.36;
            ctx.fillStyle = '#031e11'; ctx.strokeStyle = '#22c55e'; ctx.lineWidth = 1.5;
            ctx.beginPath();
            ctx.moveTo(cx - trunkW * 2.35, horizonY);
            ctx.quadraticCurveTo(cx - trunkW * 0.85, horizonY - treeH * 0.16, cx - trunkW * 0.62 + sway * 0.25, crownY + 12);
            ctx.quadraticCurveTo(cx - trunkW * 2.2 + sway * 0.55, crownY - 6, cx - u * 0.105 + sway * 0.75, crownY - 12);
            ctx.lineTo(cx - u * 0.065 + sway * 0.65, crownY - 22);
            ctx.quadraticCurveTo(cx + sway * 0.45, crownY - 10, cx + u * 0.065 + sway * 0.65, crownY - 22);
            ctx.lineTo(cx + u * 0.105 + sway * 0.75, crownY - 12);
            ctx.quadraticCurveTo(cx + trunkW * 2.2 + sway * 0.55, crownY - 6, cx + trunkW * 0.62 + sway * 0.25, crownY + 12);
            ctx.quadraticCurveTo(cx + trunkW * 0.85, horizonY - treeH * 0.16, cx + trunkW * 2.35, horizonY);
            ctx.closePath(); ctx.fill(); ctx.stroke();

            for (let v = -1; v <= 1; v++) {
                const vx0 = cx + v * trunkW * 0.72, vx1 = cx + v * trunkW * 0.32 + sway * 0.32;
                ctx.strokeStyle = v === 0 ? 'rgba(0,245,212,0.75)' : 'rgba(74,222,128,0.52)';
                ctx.lineWidth = v === 0 ? 1.6 : 1.15;
                ctx.beginPath(); ctx.moveTo(vx0, horizonY - 2); ctx.quadraticCurveTo(cx + v * trunkW * 0.2, horizonY - treeH * 0.34, vx1, crownY); ctx.stroke();
                const pulseT = (now * 0.00052 + (v + 1) * 0.33) % 1;
                ctx.fillStyle = '#a7f3d0';
                ctx.beginPath(); ctx.arc(vx0 + (vx1 - vx0) * pulseT, (horizonY - 2) + (crownY - (horizonY - 2)) * pulseT, 2.0, 0, Math.PI * 2); ctx.fill();
            }

            const tendrilCnt = 16, canopySpan = u * 0.22;
            const tips = [];
            ctx.strokeStyle = extra.tendrilGrad || 'rgba(0,245,212,0.68)';
            ctx.lineWidth = 1.25;
            ctx.beginPath();
            for (let t = 0; t < tendrilCnt; t++) {
                const frac = (t / (tendrilCnt - 1)) * 2 - 1;
                const archLift = (1 - frac * frac) * (treeH * 0.24);
                const tx = cx + frac * canopySpan + sway * (0.75 + Math.abs(frac) * 0.2);
                const ty = crownY + 8 - archLift;
                const tLen = treeH * (0.28 + (1 - Math.abs(frac)) * 0.24) + Math.sin(now * 0.0028 + t * 1.4) * 5;
                const tipSway = Math.sin(now * 0.0026 + t * 0.85) * 7.5;
                ctx.moveTo(tx, ty); ctx.quadraticCurveTo(tx + tipSway * 0.45, ty + tLen * 0.55, tx + tipSway, ty + tLen);
                tips.push([tx + tipSway, ty + tLen]);
            }
            ctx.stroke();

            ctx.fillStyle = '#5eead4';
            ctx.beginPath();
            tips.forEach(([px, py]) => { ctx.moveTo(px + 1.5, py); ctx.arc(px, py, 1.5, 0, Math.PI * 2); });
            ctx.fill();

            [
                { ox: -0.145, oy: 0.01,   rx: 0.115, ry: 0.048, fill: '#042716', rim: '#22c55e' },
                { ox:  0.145, oy: 0.01,   rx: 0.115, ry: 0.048, fill: '#042716', rim: '#22c55e' },
                { ox: -0.078, oy: -0.048, rx: 0.128, ry: 0.056, fill: '#05351e', rim: '#4ade80' },
                { ox:  0.078, oy: -0.048, rx: 0.128, ry: 0.056, fill: '#05351e', rim: '#4ade80' },
                { ox:  0.000, oy: -0.088, rx: 0.148, ry: 0.064, fill: '#064527', rim: '#5eead4' }
            ].forEach((cl, c) => {
                const clx = cx + cl.ox * u + sway * (0.85 + c * 0.05), cly = crownY + cl.oy * u, rx = cl.rx * u, ry = cl.ry * u;
                ctx.fillStyle = cl.fill; ctx.strokeStyle = cl.rim; ctx.lineWidth = 1.65;
                ctx.beginPath();
                ctx.moveTo(clx - rx, cly + ry * 0.25);
                ctx.quadraticCurveTo(clx - rx * 0.55, cly - ry * 1.15, clx, cly - ry * 1.25);
                ctx.quadraticCurveTo(clx + rx * 0.55, cly - ry * 1.15, clx + rx, cly + ry * 0.25);
                ctx.quadraticCurveTo(clx, cly - ry * 0.12, clx - rx, cly + ry * 0.25);
                ctx.closePath(); ctx.fill(); ctx.stroke();
            });

            [-0.38, -0.24, 0.24, 0.38].forEach((ox, i) => {
                const mSway = Math.sin(now * 0.0022 + i * 1.3) * 4.8;
                const baseX = cx + ox * W, mx = baseX + mSway;
                const stemH = H * (i % 2 === 0 ? 0.095 : 0.138), capW = u * (i % 2 === 0 ? 0.048 : 0.064), capH = capW * 0.52, topY = horizonY - stemH;

                stampGlow(mx, topY + 2, capW * 1.5, capH * 1.6, 'bio_mush', 'rgba(0,245,212,0.22)', 'rgba(34,197,94,0.06)');
                ctx.fillStyle = '#041f12'; ctx.strokeStyle = '#22c55e'; ctx.lineWidth = 1.4;
                ctx.beginPath();
                ctx.moveTo(baseX - 6.5, horizonY); ctx.quadraticCurveTo(mx - 2.5, horizonY - stemH * 0.5, mx - 3.6, topY + 2);
                ctx.lineTo(mx + 3.6, topY + 2); ctx.quadraticCurveTo(mx + 2.5, horizonY - stemH * 0.5, baseX + 6.5, horizonY);
                ctx.closePath(); ctx.fill(); ctx.stroke();

                const glowPulse = 0.5 + 0.5 * Math.sin(now * 0.0038 + i * 1.7);
                ctx.fillStyle = '#053920'; ctx.strokeStyle = glowPulse > 0.5 ? '#5eead4' : '#4ade80'; ctx.lineWidth = 1.85;
                ctx.beginPath();
                ctx.moveTo(mx - capW, topY + 4); ctx.quadraticCurveTo(mx - capW * 0.72, topY - capH * 1.15, mx, topY - capH * 1.22);
                ctx.quadraticCurveTo(mx + capW * 0.72, topY - capH * 1.15, mx + capW, topY + 4);
                ctx.quadraticCurveTo(mx, topY - 4, mx - capW, topY + 4);
                ctx.closePath(); ctx.fill(); ctx.stroke();

                ctx.fillStyle = 'rgba(167,243,208,0.72)';
                ctx.beginPath(); ctx.ellipse(mx - capW * 0.34, topY - capH * 0.44, capW * 0.11, capH * 0.11, -0.3, 0, Math.PI * 2); ctx.fill();
                ctx.beginPath(); ctx.ellipse(mx + capW * 0.28, topY - capH * 0.54, capW * 0.09, capH * 0.09,  0.3, 0, Math.PI * 2); ctx.fill();
                ctx.beginPath(); ctx.ellipse(mx,               topY - capH * 0.76, capW * 0.08, capH * 0.07,  0.0, 0, Math.PI * 2); ctx.fill();

                ctx.strokeStyle = 'rgba(0,245,212,0.58)'; ctx.lineWidth = 1.05;
                ctx.beginPath();
                for (let g = -2; g <= 2; g++) {
                    const fx = mx + g * (capW * 0.32), fLen = 11 + Math.sin(now * 0.0042 + i + g) * 4.5;
                    ctx.moveTo(fx, topY + 2); ctx.lineTo(fx + mSway * 0.45, topY + 2 + fLen);
                }
                ctx.stroke();
            });
        }
        else if (hType === 'eclipse') {
            const r = u * 0.104, ecy = horizonY - r * 1.56;

            stampGlow(cx, horizonY, W * 0.56, H * 0.16, 'ecl_hor', 'rgba(225,29,72,0.30)', 'rgba(136,19,55,0.08)');
            stampGlow(cx, ecy, r * 3.4, r * 3.0, 'ecl_cor', 'rgba(244,63,94,0.48)', 'rgba(190,18,60,0.12)');

            ctx.save();
            ctx.translate(cx, ecy);
            ctx.fillStyle = extra.eclStreamer || 'rgba(244,63,94,0.35)';
            ctx.beginPath();
            for (let s = 0; s < 10; s++) {
                const baseA = (s / 10) * Math.PI * 2 + now * 0.00028 * (s % 2 === 0 ? 1 : -0.7);
                const swayA = Math.sin(now * 0.0018 + s * 1.9) * 0.12;
                const len = r * (1.85 + (s % 3) * 0.42 + Math.sin(now * 0.0026 + s) * 0.18);
                const halfSpread = 0.20 + (s % 2) * 0.08;
                const x1 = Math.cos(baseA - halfSpread) * r * 0.94, y1 = Math.sin(baseA - halfSpread) * r * 0.94;
                const x2 = Math.cos(baseA + halfSpread) * r * 0.94, y2 = Math.sin(baseA + halfSpread) * r * 0.94;
                const xt = Math.cos(baseA + swayA) * len, yt = Math.sin(baseA + swayA) * len;
                const xm = Math.cos(baseA + swayA * 0.45) * (r * 1.32), ym = Math.sin(baseA + swayA * 0.45) * (r * 1.32);
                ctx.moveTo(x1, y1); ctx.quadraticCurveTo(xm, ym, xt, yt); ctx.quadraticCurveTo(xm, ym, x2, y2); ctx.closePath();
            }
            ctx.fill();

            ctx.strokeStyle = 'rgba(251,113,133,0.78)'; ctx.lineWidth = 2.0;
            ctx.beginPath();
            for (let p = 0; p < 5; p++) {
                const pa = (p / 5) * Math.PI * 2 - now * 0.0005 + 0.4;
                const archR = r * (1.18 + Math.sin(now * 0.0038 + p * 2.2) * 0.07);
                ctx.moveTo(Math.cos(pa - 0.18) * r * 0.98, Math.sin(pa - 0.18) * r * 0.98);
                ctx.quadraticCurveTo(Math.cos(pa) * archR, Math.sin(pa) * archR, Math.cos(pa + 0.18) * r * 0.98, Math.sin(pa + 0.18) * r * 0.98);
            }
            ctx.stroke();
            ctx.restore();

            ctx.fillStyle = extra.eclRim || 'rgba(244,63,94,0.65)';
            ctx.beginPath(); ctx.arc(cx, ecy, r * 1.24, 0, Math.PI * 2); ctx.fill();

            ctx.fillStyle = '#040002'; ctx.strokeStyle = '#fb7185'; ctx.lineWidth = 2.2;
            ctx.beginPath(); ctx.arc(cx, ecy, r, 0, Math.PI * 2); ctx.fill(); ctx.stroke();

            const dAng = -0.78 + Math.sin(now * 0.0011) * 0.34;
            const dx = cx + Math.cos(dAng) * r, dy = ecy + Math.sin(dAng) * r;
            const flarePulse = 0.88 + 0.12 * Math.sin(now * 0.007);

            stampGlow(dx, dy, r * 2.3 * flarePulse, 2.2, 'ecl_anam', 'rgba(255,255,255,0.92)', 'rgba(244,63,94,0.38)');
            stampGlow(dx, dy, 28 * flarePulse, 28 * flarePulse, 'ecl_dia', 'rgba(255,255,255,0.96)', 'rgba(251,113,133,0.40)');
            ctx.strokeStyle = '#fff1f2'; ctx.lineWidth = 1.4;
            ctx.beginPath();
            ctx.moveTo(dx - 20 * flarePulse, dy); ctx.lineTo(dx + 20 * flarePulse, dy);
            ctx.moveTo(dx, dy - 20 * flarePulse); ctx.lineTo(dx, dy + 20 * flarePulse);
            ctx.stroke();

            ctx.fillStyle = 'rgba(255,241,242,0.85)';
            ctx.beginPath();
            [-0.14, 0.14, -0.26].forEach(off => {
                const ba = dAng + off, bx = cx + Math.cos(ba) * r, by = ecy + Math.sin(ba) * r;
                ctx.moveTo(bx + 2.2, by); ctx.arc(bx, by, 2.2, 0, Math.PI * 2);
            });
            ctx.fill();

            ctx.fillStyle = '#140308';
            ctx.beginPath(); ctx.moveTo(0, horizonY);
            ctx.lineTo(W * 0.14, horizonY - H * 0.075); ctx.lineTo(W * 0.28, horizonY - H * 0.032);
            ctx.lineTo(W * 0.42, horizonY - H * 0.052); ctx.lineTo(W * 0.58, horizonY - H * 0.048);
            ctx.lineTo(W * 0.74, horizonY - H * 0.034); ctx.lineTo(W * 0.88, horizonY - H * 0.080);
            ctx.lineTo(W, horizonY); ctx.closePath(); ctx.fill();

            ctx.fillStyle = '#0d0205'; ctx.strokeStyle = 'rgba(244,63,94,0.62)'; ctx.lineWidth = 1.25;
            ctx.beginPath();
            for (let s = -5; s <= 5; s++) {
                if (s === 0) continue;
                const sx = cx + s * (W * 0.080), sh = H * (Math.abs(s) % 2 === 1 ? 0.148 : 0.098);
                ctx.moveTo(sx - 11, horizonY); ctx.lineTo(sx - 5.5, horizonY - sh * 0.56); ctx.lineTo(sx, horizonY - sh); ctx.lineTo(sx + 5.5, horizonY - sh * 0.56); ctx.lineTo(sx + 11, horizonY); ctx.closePath();
            }
            ctx.fill(); ctx.stroke();

            ctx.fillStyle = 'rgba(251,113,133,0.22)';
            ctx.beginPath();
            for (let s = -5; s <= 5; s++) {
                if (s === 0) continue;
                const sx = cx + s * (W * 0.080), sh = H * (Math.abs(s) % 2 === 1 ? 0.148 : 0.098);
                ctx.moveTo(sx, horizonY - sh); ctx.lineTo(sx + 5.5, horizonY - sh * 0.56); ctx.lineTo(sx + 11, horizonY); ctx.lineTo(sx, horizonY); ctx.closePath();
            }
            ctx.fill();

            ctx.fillStyle = 'rgba(253,164,175,0.68)';
            ctx.beginPath();
            for (let s = -5; s <= 5; s++) {
                if (s === 0) continue;
                const sx = cx + s * (W * 0.080), sh = H * (Math.abs(s) % 2 === 1 ? 0.148 : 0.098);
                for (let e = 0; e < 2; e++) {
                    const ep = (now * (0.00055 + e * 0.00022) + Math.abs(s) * 0.17 + e * 0.5) % 1;
                    const ex = sx + Math.sin(now * 0.004 + s + e * 3) * 6, ey = (horizonY - sh) - ep * 38, er = 1.8 * (1 - ep * 0.4);
                    ctx.moveTo(ex + er, ey); ctx.arc(ex, ey, er, 0, Math.PI * 2);
                }
            }
            ctx.fill();
        }
        else if (hType === 'tachyon') {
            const coreY = horizonY - H * 0.18, coreR = u * 0.054;
            const tSpr = getTintedCloudSprite('tach_cld_tex', 1, '#9333ea');
            ctx.save(); ctx.globalAlpha = 0.28;
            for (let c = 0; c < 4; c++) {
                const clx = ((now * (0.020 + c * 0.005) + c * W * 0.34) % (W + 340)) - 170;
                ctx.drawImage(tSpr, clx - W * 0.20, horizonY * (0.06 + (c % 3) * 0.12), W * 0.40, horizonY * 0.46);
            }
            ctx.restore();

            stampGlow(cx, coreY, coreR * 4.0, coreR * 3.4, 'tach_c', 'rgba(192,132,252,0.40)', 'rgba(234,179,8,0.14)');
            stampGlow(cx, horizonY, W * 0.48, H * 0.14, 'tach_h', 'rgba(139,92,246,0.24)', 'rgba(76,29,149,0.06)');

            for (let w = 0; w < 2; w++) {
                const p = (now * 0.0010 + w * 0.5) % 1;
                ctx.strokeStyle = `rgba(250,204,21,${(1 - p) * 0.45})`; ctx.lineWidth = 1.8 * (1 - p * 0.5);
                ctx.beginPath(); ctx.arc(cx, coreY, coreR * (1.15 + p * 2.1), 0, Math.PI * 2); ctx.stroke();
            }

            ctx.save(); ctx.translate(cx, coreY);
            for (let r = 0; r < 2; r++) {
                ctx.save(); ctx.rotate(now * (r === 0 ? 0.0022 : -0.0028));
                const rad = coreR * (1.34 + r * 0.28);
                ctx.strokeStyle = r === 0 ? 'rgba(253,224,71,0.82)' : 'rgba(216,180,254,0.72)';
                ctx.lineWidth = r === 0 ? 2.6 : 2.0;
                ctx.beginPath();
                for (let seg = 0; seg < 4; seg++) {
                    const a0 = seg * Math.PI * 0.5 + 0.18;
                    ctx.moveTo(Math.cos(a0) * rad, Math.sin(a0) * rad);
                    ctx.arc(0, 0, rad, a0, a0 + Math.PI * 0.32);
                }
                ctx.stroke();
                ctx.restore();
            }
            stampGlow(0, 0, coreR * 1.4, coreR * 1.4, 'tach_in', 'rgba(254,240,138,0.95)', 'rgba(168,85,247,0.45)');
            ctx.fillStyle = '#ffffff'; ctx.beginPath(); ctx.arc(0, 0, coreR * 0.48, 0, Math.PI * 2); ctx.fill();
            ctx.restore();

            [-1, 1].forEach(s => {
                const tx = cx + s * (W * 0.25), th = H * 0.175, sy = horizonY - th;
                ctx.fillStyle = '#120726'; ctx.strokeStyle = '#c084fc'; ctx.lineWidth = 1.6;
                ctx.beginPath(); ctx.moveTo(tx - 14, horizonY); ctx.lineTo(tx - 6, sy); ctx.lineTo(tx + 6, sy); ctx.lineTo(tx + 14, horizonY); ctx.closePath(); ctx.fill(); ctx.stroke();
                ctx.beginPath();
                for (let r = 1; r <= 3; r++) ctx.rect(tx - 11, horizonY - th * (0.28 * r), 22, 3.8);
                ctx.stroke();
                stampGlow(tx, sy, 16, 16, 'tach_tip', 'rgba(253,224,71,0.75)', 'rgba(192,132,252,0.22)');
            });

            for (let bolt = 0; bolt < 2; bolt++) {
                ctx.strokeStyle = bolt === 0 ? '#fef08a' : 'rgba(216,180,254,0.78)';
                ctx.lineWidth = bolt === 0 ? 2.1 : 1.3;
                ctx.beginPath();
                for (let s = -1; s <= 1; s += 2) {
                    const tx = cx + s * (W * 0.25), sy = horizonY - H * 0.175, ex = cx + s * coreR * 1.1;
                    ctx.moveTo(tx, sy);
                    for (let seg = 1; seg <= 6; seg++) {
                        const t = seg / 7;
                        const arch = -Math.sin(t * Math.PI) * (18 + bolt * 10);
                        const jit = Math.sin(now * (0.038 + bolt * 0.015) + seg * 4.3 + s * 2) * (11 + bolt * 6);
                        ctx.lineTo(tx + (ex - tx) * t, sy + (coreY - sy) * t + arch + jit);
                    }
                    ctx.lineTo(ex, coreY);
                }
                ctx.stroke();
            }
        }
        else if (hType === 'dune') {
            stampGlow(cx, horizonY, W * 0.72, H * 0.24, 'dune_h', 'rgba(245,158,11,0.38)', 'rgba(180,83,9,0.08)');

            const sandSpr = getTintedCloudSprite('dune_sand_tex', 2, '#f59e0b');
            ctx.save(); ctx.globalAlpha = 0.24;
            for (let cl = 0; cl < 5; cl++) {
                const clx = ((now * (0.026 + cl * 0.006) + cl * W * 0.28) % (W + 400)) - 200;
                const cly = horizonY * (0.06 + (cl % 3) * 0.16) + Math.sin(now * 0.001 + cl) * 6;
                ctx.drawImage(sandSpr, clx - W * 0.22, cly, W * 0.44, horizonY * 0.34);
            }
            ctx.restore();

            const orbitA = now * 0.0009;
            const sx1 = cx + W * 0.13, sy1 = horizonY - H * 0.205, r1 = u * 0.086;
            const sx2 = cx - W * 0.13 + Math.cos(orbitA) * 18, sy2 = horizonY - H * 0.265 + Math.sin(orbitA) * 8, r2 = u * 0.040;
            const sunBreath = 1 + 0.06 * Math.sin(now * 0.0022);

            stampGlow(sx1, sy1, r1 * 3.4 * sunBreath, r1 * 3.0 * sunBreath, 'dune_s1', 'rgba(251,146,60,0.52)', 'rgba(245,158,11,0.12)');
            stampGlow(sx2, sy2, r2 * 3.2, r2 * 3.2, 'dune_s2', 'rgba(254,240,138,0.58)', 'rgba(251,191,36,0.14)');

            ctx.fillStyle = extra.duneSun1 || '#f97316';
            ctx.beginPath(); ctx.arc(sx1, sy1, r1, 0, Math.PI * 2); ctx.fill();
            if (extra.duneSunMist) {
                ctx.fillStyle = extra.duneSunMist;
                ctx.beginPath(); ctx.arc(sx1, sy1, r1, 0, Math.PI * 2); ctx.fill();
            }
            ctx.fillStyle = '#fef9c3';
            ctx.beginPath(); ctx.arc(sx2, sy2, r2, 0, Math.PI * 2); ctx.fill();

            ctx.fillStyle = '#381605';
            ctx.beginPath(); ctx.moveTo(0, horizonY);
            ctx.quadraticCurveTo(W * 0.16, horizonY - H * 0.088, W * 0.36, horizonY - H * 0.040);
            ctx.quadraticCurveTo(W * 0.58, horizonY - H * 0.094, W * 0.80, horizonY - H * 0.044);
            ctx.quadraticCurveTo(W * 0.92, horizonY - H * 0.072, W, horizonY - H * 0.032);
            ctx.lineTo(W, horizonY); ctx.closePath(); ctx.fill();

            ctx.fillStyle = '#240d03';
            ctx.beginPath(); ctx.moveTo(0, horizonY - H * 0.015);
            ctx.quadraticCurveTo(W * 0.24, horizonY - H * 0.068, W * 0.48, horizonY - H * 0.024);
            ctx.quadraticCurveTo(W * 0.74, horizonY - H * 0.072, W, horizonY - H * 0.022);
            ctx.lineTo(W, horizonY); ctx.lineTo(0, horizonY); ctx.closePath(); ctx.fill();

            const pyramids = [
                { ox: -0.27, pwR: 0.115, phR: 0.115, isMain: false },
                { ox:  0.27, pwR: 0.115, phR: 0.115, isMain: false },
                { ox:  0.00, pwR: 0.175, phR: 0.172, isMain: true  }
            ];
            pyramids.forEach((py, idx) => {
                const px = cx + py.ox * W, pw = W * py.pwR, ph = H * py.phR;
                const hover = Math.sin(now * 0.0030 + idx * 1.5) * (py.isMain ? 6.0 : 4.2);
                const peakY = horizonY - ph, capCutY = horizonY - ph * 0.80, topHalfW = pw * 0.20;

                if (showP) {
                    const bPulse = 0.76 + 0.24 * Math.sin(now * 0.0032 + idx);
                    const bw = py.isMain ? 16 : 10;
                    ctx.save(); ctx.globalAlpha = (py.isMain ? 1.0 : 0.65) * bPulse;
                    ctx.fillStyle = extra.duneBeacon || 'rgba(254,240,138,0.18)';
                    ctx.beginPath();
                    ctx.moveTo(px - bw * 0.45, capCutY); ctx.quadraticCurveTo(px - bw, capCutY * 0.5, px - bw * 1.9, 0);
                    ctx.lineTo(px + bw * 1.9, 0); ctx.quadraticCurveTo(px + bw, capCutY * 0.5, px + bw * 0.45, capCutY);
                    ctx.closePath(); ctx.fill();
                    ctx.restore();
                }

                ctx.fillStyle = extra.pyrShadow || '#180902';
                ctx.beginPath();
                ctx.moveTo(px - pw, horizonY); ctx.lineTo(px - topHalfW, capCutY);
                ctx.lineTo(px + topHalfW * 0.12, capCutY); ctx.lineTo(px + pw * 0.06, horizonY);
                ctx.closePath(); ctx.fill();

                ctx.fillStyle = extra.pyrLit || '#482006';
                ctx.beginPath();
                ctx.moveTo(px + pw * 0.06, horizonY); ctx.lineTo(px + topHalfW * 0.12, capCutY);
                ctx.lineTo(px + topHalfW * 0.86, capCutY); ctx.lineTo(px + pw * 0.86, horizonY);
                ctx.closePath(); ctx.fill();

                ctx.strokeStyle = 'rgba(253,224,71,0.36)'; ctx.lineWidth = 1.25;
                ctx.beginPath(); ctx.moveTo(px + topHalfW * 0.86, capCutY); ctx.lineTo(px + pw * 0.86, horizonY); ctx.stroke();

                const pProg = (now * 0.00065 + idx * 0.33) % 1;
                const rX = (px + pw * 0.06) + (px + topHalfW * 0.12 - (px + pw * 0.06)) * pProg;
                const rY = horizonY + (capCutY - horizonY) * pProg;
                stampGlow(rX, rY, py.isMain ? 12 : 8, py.isMain ? 12 : 8, 'dune_p', 'rgba(254,240,138,0.85)', 'rgba(245,158,11,0.22)');

                const tiers = py.isMain ? 4 : 3;
                ctx.strokeStyle = 'rgba(253,224,71,0.24)'; ctx.lineWidth = 1.4;
                ctx.beginPath();
                for (let t = 1; t <= tiers; t++) {
                    const frac = t / (tiers + 1), ty = horizonY - ph * 0.76 * frac, halfSpan = pw * (1 - frac * 0.78);
                    ctx.moveTo(px - halfSpan * 0.72, ty); ctx.lineTo(px + halfSpan * 0.64, ty);
                }
                ctx.stroke();

                stampGlow(px, capCutY - 3 - hover * 0.45, py.isMain ? 26 : 16, py.isMain ? 14 : 9, 'dune_cap', 'rgba(254,240,138,0.92)', 'rgba(249,115,22,0.24)');

                if (py.isMain) {
                    ctx.fillStyle = '#fef08a';
                    ctx.beginPath();
                    for (let g = 0; g < 4; g++) {
                        const ga = now * 0.0020 + g * (Math.PI * 0.5);
                        const gx = px + Math.cos(ga) * (topHalfW * 1.65), gy = (capCutY - 12 - hover) + Math.sin(ga) * 6.5;
                        ctx.moveTo(gx, gy - 3.2); ctx.lineTo(gx + 2.4, gy); ctx.lineTo(gx, gy + 3.2); ctx.lineTo(gx - 2.4, gy); ctx.closePath();
                    }
                    ctx.fill();
                }

                ctx.fillStyle = extra.capGold || '#fde047';
                ctx.beginPath();
                ctx.moveTo(px - topHalfW * 0.90, capCutY - 6 - hover);
                ctx.lineTo(px, peakY - 6 - hover);
                ctx.lineTo(px + topHalfW * 0.78, capCutY - 6 - hover);
                ctx.closePath(); ctx.fill();
            });

            ctx.fillStyle = '#140601';
            ctx.beginPath(); ctx.moveTo(0, horizonY);
            ctx.quadraticCurveTo(W * 0.18, horizonY - H * 0.030, W * 0.38, horizonY - H * 0.006);
            ctx.lineTo(W * 0.62, horizonY - H * 0.006);
            ctx.quadraticCurveTo(W * 0.82, horizonY - H * 0.032, W, horizonY - H * 0.004);
            ctx.lineTo(W, horizonY); ctx.closePath(); ctx.fill();

            // Zero-allocation multi-segment glowing trails (no per-frame gradient allocations!)
            ctx.lineCap = 'round';
            for (let d = 0; d < 4; d++) {
                const dir = d % 2 === 0 ? 1 : -1;
                const dx = ((now * (0.062 + d * 0.014) * dir + d * 290) % (W + 180) + (W + 180)) % (W + 180) - 90;
                const dy = horizonY - H * (0.058 + d * 0.034) + Math.sin(now * 0.0030 + d * 1.9) * 5.5;
                const sz = 0.95 + (d % 2) * 0.25;

                ctx.strokeStyle = 'rgba(251,146,60,0.22)'; ctx.lineWidth = 2.0 * sz;
                ctx.beginPath(); ctx.moveTo(dx - 18 * sz * dir, dy); ctx.lineTo(dx - 44 * sz * dir, dy); ctx.stroke();
                ctx.strokeStyle = 'rgba(254,240,138,0.62)'; ctx.lineWidth = 1.9 * sz;
                ctx.beginPath(); ctx.moveTo(dx - 3 * sz * dir, dy); ctx.lineTo(dx - 20 * sz * dir, dy); ctx.stroke();

                ctx.fillStyle = '#1c0903'; ctx.strokeStyle = '#fbbf24'; ctx.lineWidth = 1.0;
                ctx.beginPath();
                ctx.moveTo(dx + 8 * sz * dir, dy + 0.5 * sz);
                ctx.lineTo(dx + 1 * sz * dir, dy - 2.6 * sz);
                ctx.lineTo(dx - 7 * sz * dir, dy - 1.2 * sz);
                ctx.lineTo(dx - 5 * sz * dir, dy + 1.4 * sz);
                ctx.closePath();
                ctx.fill(); ctx.stroke();
            }

            ctx.strokeStyle = 'rgba(253,224,71,0.16)'; ctx.lineWidth = 2.4;
            ctx.beginPath();
            for (let w = 0; w < 5; w++) {
                const wx = ((now * (0.115 + w * 0.024) + w * W * 0.27) % (W + 320)) - 160;
                const wy = horizonY - H * (0.018 + w * 0.026);
                ctx.moveTo(wx - 95, wy);
                ctx.quadraticCurveTo(wx, wy - 9 + Math.sin(now * 0.0045 + w) * 5, wx + 95, wy + 2);
            }
            ctx.stroke();

            ctx.fillStyle = 'rgba(254,240,138,0.62)';
            ctx.beginPath();
            for (let m = 0; m < 14; m++) {
                const mp = (now * (0.00032 + (m % 3) * 0.00010) + m * 0.071) % 1;
                const mx = ((m * 113 + now * 0.045) % W + W) % W, my = horizonY - mp * (horizonY * 0.65);
                ctx.moveTo(mx + 1.5, my); ctx.arc(mx, my, 1.5, 0, Math.PI * 2);
            }
            ctx.fill();
        }
        else if (hType === 'sakura') {
            const mr = u * 0.085, mcy = horizonY - H * 0.228;
            stampGlow(cx, horizonY, W * 0.58, H * 0.18, 'sak_hor', 'rgba(236,72,153,0.28)', 'rgba(134,25,143,0.08)');
            stampGlow(cx, mcy, mr * 3.0, mr * 2.9, 'sak_mn', 'rgba(251,207,232,0.44)', 'rgba(244,114,182,0.12)');

            ctx.fillStyle = extra.moonDisc || '#fdf2f8';
            ctx.beginPath(); ctx.arc(cx, mcy, mr, 0, Math.PI * 2); ctx.fill();

            ctx.fillStyle = 'rgba(219,39,119,0.11)';
            ctx.beginPath(); ctx.arc(cx - mr * 0.28, mcy - mr * 0.16, mr * 0.21, 0, Math.PI * 2); ctx.fill();
            ctx.beginPath(); ctx.arc(cx + mr * 0.28, mcy + mr * 0.18, mr * 0.26, 0, Math.PI * 2); ctx.fill();
            ctx.beginPath(); ctx.arc(cx + mr * 0.12, mcy - mr * 0.34, mr * 0.13, 0, Math.PI * 2); ctx.fill();

            const sakCld = getTintedCloudSprite('sak_cld', 0, '#4a1259');
            ctx.save(); ctx.globalAlpha = 0.52;
            for (let c = 0; c < 3; c++) {
                const clx = cx + Math.sin(now * (0.00035 + c * 0.00008) + c * 2.0) * (mr * 1.75);
                const cly = mcy + (c - 1) * (mr * 0.40);
                ctx.drawImage(sakCld, clx - mr * 1.4, cly - mr * 0.34, mr * 2.8, mr * 0.68);
            }
            ctx.restore();

            const tokyoTowers = [-0.44, -0.37, -0.31, -0.22, 0.22, 0.31, 0.38, 0.44];
            const tw = Math.max(12, W * 0.022);
            ctx.fillStyle = '#0e0518'; ctx.strokeStyle = 'rgba(244,114,182,0.34)'; ctx.lineWidth = 1;
            ctx.beginPath();
            tokyoTowers.forEach((ox, idx) => { const tx = cx + ox * W, th = H * (0.065 + ((idx * 37) % 5) * 0.018); ctx.rect(tx - tw * 0.5, horizonY - th, tw, th); });
            ctx.fill(); ctx.stroke();

            const signA = 0.55 + 0.38 * Math.sin(now * 0.0045);
            for (let pass = 0; pass < 2; pass++) {
                ctx.fillStyle = pass === 0 ? `rgba(244,114,182,${signA})` : `rgba(56,189,248,${signA})`;
                ctx.beginPath();
                tokyoTowers.forEach((ox, idx) => {
                    if (idx % 2 !== pass) return;
                    const tx = cx + ox * W, th = H * (0.065 + ((idx * 37) % 5) * 0.018);
                    ctx.rect(tx - 1.8, horizonY - th + 6, 3.6, th * 0.45);
                });
                ctx.fill();
            }

            const fw = W * 0.25, fh = H * 0.162, snowY = horizonY - fh;
            const traceFuji = () => {
                ctx.beginPath();
                ctx.moveTo(cx - fw, horizonY);
                ctx.quadraticCurveTo(cx - fw * 0.35, horizonY - fh * 0.35, cx - fw * 0.13, snowY);
                ctx.lineTo(cx + fw * 0.13, snowY);
                ctx.quadraticCurveTo(cx + fw * 0.35, horizonY - fh * 0.35, cx + fw, horizonY);
                ctx.closePath();
            };
            traceFuji();
            ctx.fillStyle = '#12061c';
            ctx.fill();

            ctx.save();
            traceFuji();
            ctx.clip();
            ctx.fillStyle = extra.fujiSnow || '#fdf2f8';
            ctx.beginPath();
            ctx.moveTo(cx - fw * 0.45, snowY - 4);
            ctx.lineTo(cx + fw * 0.45, snowY - 4);
            ctx.lineTo(cx + fw * 0.40, snowY + fh * 0.40);
            ctx.lineTo(cx + fw * 0.21, snowY + fh * 0.36);
            ctx.lineTo(cx + fw * 0.14, snowY + fh * 0.23);
            ctx.lineTo(cx + fw * 0.07, snowY + fh * 0.37);
            ctx.lineTo(cx,             snowY + fh * 0.25);
            ctx.lineTo(cx - fw * 0.07, snowY + fh * 0.38);
            ctx.lineTo(cx - fw * 0.14, snowY + fh * 0.24);
            ctx.lineTo(cx - fw * 0.21, snowY + fh * 0.35);
            ctx.lineTo(cx - fw * 0.40, snowY + fh * 0.40);
            ctx.closePath();
            ctx.fill();
            ctx.restore();

            traceFuji();
            ctx.strokeStyle = '#f472b6'; ctx.lineWidth = 1.5;
            ctx.stroke();

            const viaY = horizonY - 8;
            ctx.fillStyle = '#190826'; ctx.fillRect(0, viaY + 3, W, 3.5);
            ctx.fillStyle = 'rgba(244,114,182,0.32)'; ctx.fillRect(0, viaY + 2.5, W, 1.2);
            ctx.fillStyle = '#12061c';
            ctx.beginPath();
            for (let p = 0; p < W; p += 46) ctx.rect(p, viaY + 6, 3.5, 5);
            ctx.fill();

            const t1X = ((now * 0.165) % (W + 320)) - 160;
            ctx.fillStyle = 'rgba(244,114,182,0.42)'; ctx.fillRect(t1X - 115, viaY - 0.5, 115, 2.8);
            ctx.fillStyle = '#ffffff'; ctx.fillRect(t1X - 18, viaY - 0.5, 34, 2.8);
            ctx.fillStyle = '#fef08a';
            ctx.beginPath();
            for (let w = 0; w < 6; w++) ctx.rect(t1X - 14 - w * 11, viaY + 0.3, 6, 1.4);
            ctx.fill();

            const t2X = W + 160 - ((now * 0.135 + 420) % (W + 320));
            ctx.fillStyle = 'rgba(56,189,248,0.42)'; ctx.fillRect(t2X, viaY + 1.5, 105, 2.4);
            ctx.fillStyle = '#ffffff'; ctx.fillRect(t2X - 18, viaY + 1.5, 30, 2.4);

            for (let l = 0; l < 10; l++) {
                const p = (now * (0.00013 + (l % 3) * 0.00004) + l * 0.10) % 1;
                const lx = cx + Math.sin(now * 0.0011 + l * 1.9) * (W * 0.38), ly = horizonY - 14 - p * (H * 0.31);
                const flicker = 0.82 + 0.18 * Math.sin(now * 0.015 + l * 3);
                stampGlow(lx, ly, 12 * flicker, 12 * flicker, 'sak_lnt', 'rgba(253,224,71,0.82)', 'rgba(244,114,182,0.22)');
                ctx.fillStyle = '#fef08a'; ctx.beginPath(); ctx.roundRect(lx - 2.3, ly - 3.4, 4.6, 6.8, 1.6); ctx.fill();
            }

            const px = cx - W * 0.275;
            ctx.strokeStyle = '#f472b6'; ctx.lineWidth = 1.4;
            ctx.beginPath(); ctx.moveTo(px, horizonY - 62); ctx.lineTo(px, horizonY - 76); ctx.stroke();
            for (let t = 0; t < 5; t++) {
                const twP = 32 - t * 4.2, ty = horizonY - 12 - t * 11;
                ctx.fillStyle = '#190826'; ctx.strokeStyle = '#ec4899'; ctx.lineWidth = 1.25;
                ctx.fillRect(px - twP * 0.48, ty, twP * 0.96, 8);
                ctx.beginPath(); ctx.moveTo(px - twP * 0.85, ty - 2); ctx.quadraticCurveTo(px - twP * 0.45, ty + 2.5, px, ty); ctx.quadraticCurveTo(px + twP * 0.45, ty + 2.5, px + twP * 0.85, ty - 2); ctx.stroke();
                const winA = 0.58 + 0.42 * Math.sin(now * 0.0055 + t * 1.8);
                ctx.fillStyle = `rgba(254,240,138,${winA})`; ctx.fillRect(px - 3, ty + 2.2, 6, 3.6);
            }

            const tx = cx + W * 0.275;
            stampGlow(tx, horizonY - 18, 22, 22, 'sak_tor', 'rgba(244,114,182,0.46)', 'rgba(192,132,252,0.14)');
            ctx.fillStyle = '#ec4899';
            ctx.fillRect(tx - 15, horizonY - 35, 4.2, 35); ctx.fillRect(tx + 10.8, horizonY - 35, 4.2, 35);
            ctx.fillRect(tx - 18, horizonY - 24, 36, 3.2);
            ctx.beginPath(); ctx.moveTo(tx - 25, horizonY - 38); ctx.quadraticCurveTo(tx, horizonY - 32, tx + 25, horizonY - 38); ctx.lineTo(tx + 23, horizonY - 33); ctx.quadraticCurveTo(tx, horizonY - 28, tx - 23, horizonY - 33); ctx.closePath(); ctx.fill();
            const lantSway = Math.sin(now * 0.0032) * 2.5;
            ctx.strokeStyle = '#f9a8d4'; ctx.lineWidth = 1;
            ctx.beginPath(); ctx.moveTo(tx, horizonY - 24); ctx.lineTo(tx + lantSway, horizonY - 16); ctx.stroke();
            stampGlow(tx + lantSway, horizonY - 14, 9, 9, 'sak_tl', 'rgba(254,240,138,0.82)', 'rgba(244,114,182,0.22)');
            ctx.fillStyle = '#fef08a'; ctx.beginPath(); ctx.roundRect(tx + lantSway - 2.4, horizonY - 17, 4.8, 6.2, 1.8); ctx.fill();

            const blmSpr1 = getTintedCloudSprite('sak_tr1', 0, '#f472b6');
            const blmSpr2 = getTintedCloudSprite('sak_tr2', 1, '#fce7f3');
            [-1, 1].forEach(side => {
                const sway = Math.sin(now * 0.0022 + side) * 6.5, bx = side < 0 ? W * 0.032 : W * 0.968;
                ctx.strokeStyle = '#260b35'; ctx.lineWidth = 3.4; ctx.lineCap = 'round';
                ctx.beginPath();
                ctx.moveTo(bx, horizonY); ctx.quadraticCurveTo(bx - side * 12, horizonY - 38, bx - side * (46 + sway), horizonY - 70 + sway * 0.35);
                ctx.moveTo(bx - side * 16, horizonY - 42); ctx.quadraticCurveTo(bx - side * 36, horizonY - 46, bx - side * (62 + sway * 1.05), horizonY - 40 + sway * 0.25);
                ctx.moveTo(bx - side * 10, horizonY - 52); ctx.quadraticCurveTo(bx - side * 22, horizonY - 68, bx - side * (32 + sway * 0.8), horizonY - 78 + sway * 0.3);
                ctx.stroke();
                [[18, 48, 26], [34, 64, 30], [52, 70, 26], [42, 46, 24], [62, 42, 22], [28, 76, 22]].forEach(([oxB, oyB, radB], b) => {
                    const cxB = bx - side * (oxB + sway * (0.35 + b * 0.12)), cyB = horizonY - oyB + Math.cos(now * 0.0028 + b + side) * 2.5;
                    ctx.save();
                    ctx.globalAlpha = b % 2 === 0 ? 0.88 : 0.78;
                    ctx.drawImage(b % 2 === 0 ? blmSpr1 : blmSpr2, cxB - radB, cyB - radB * 0.72, radB * 2, radB * 1.44);
                    ctx.restore();
                });
            });
        }
        else if (hType === 'matrix') {
            const mr = u * 0.095, cy = horizonY - mr * 1.50;
            stampGlow(cx, horizonY, W * 0.48, H * 0.14, 'mat_h', 'rgba(34,197,94,0.22)', 'rgba(16,185,129,0.06)');
            stampGlow(cx, cy, mr * 2.6, mr * 2.6, 'mat_c', 'rgba(74,222,128,0.32)', 'rgba(34,197,94,0.08)');

            if (showP) {
                ctx.fillStyle = 'rgba(34,197,94,0.26)';
                ctx.beginPath();
                for (let c = 0; c < 28; c++) {
                    const mx = (c / 28) * W + 6, my = (now * (0.065 + (c % 4) * 0.022) + c * 59) % (horizonY - 8);
                    ctx.rect(mx, my - 22, 2.2, 22);
                }
                ctx.fill();

                ctx.fillStyle = '#bbf7d0';
                ctx.beginPath();
                for (let c = 0; c < 28; c++) {
                    const mx = (c / 28) * W + 6, my = (now * (0.065 + (c % 4) * 0.022) + c * 59) % (horizonY - 8);
                    ctx.rect(mx, my, 2.2, 3.5);
                }
                ctx.fill();
            }

            const racks = [-0.36, -0.25, 0.25, 0.36];
            ctx.fillStyle = '#021206'; ctx.strokeStyle = 'rgba(34,197,94,0.48)'; ctx.lineWidth = 1.2;
            ctx.beginPath();
            racks.forEach((ox, idx) => { const bx = cx + ox * W, bh = H * (idx % 2 === 0 ? 0.11 : 0.155); ctx.rect(bx - 12, horizonY - bh, 24, bh); });
            ctx.fill(); ctx.stroke();

            ctx.strokeStyle = 'rgba(74,222,128,0.18)'; ctx.lineWidth = 1.0;
            ctx.beginPath();
            racks.forEach((ox, idx) => { const bx = cx + ox * W, bh = H * (idx % 2 === 0 ? 0.11 : 0.155); ctx.moveTo(bx, horizonY - bh); ctx.lineTo(cx, cy); });
            ctx.stroke();

            const ledTick = Math.floor(now * 0.008);
            ctx.fillStyle = '#4ade80';
            ctx.beginPath();
            racks.forEach((ox, idx) => {
                const bx = cx + ox * W, bh = H * (idx % 2 === 0 ? 0.11 : 0.155);
                for (let row = 0; row < 4; row++) { if (((ledTick + idx + row) % 3) !== 0) ctx.rect(bx - 7, horizonY - bh + 7 + row * 8, 14, 2.2); }
            });
            ctx.fill();

            ctx.fillStyle = '#bbf7d0';
            ctx.beginPath();
            racks.forEach((ox, idx) => {
                const bx = cx + ox * W, bh = H * (idx % 2 === 0 ? 0.11 : 0.155), pt = (now * 0.0008 + idx * 0.25) % 1;
                const px = bx + (cx - bx) * pt, py = (horizonY - bh) + (cy - (horizonY - bh)) * pt;
                ctx.moveTo(px + 2, py); ctx.arc(px, py, 2.0, 0, Math.PI * 2);
            });
            ctx.fill();

            ctx.save(); ctx.translate(cx, cy);
            const pulseProg = (now * 0.0009) % 1;
            ctx.strokeStyle = `rgba(74,222,128,${(1 - pulseProg) * 0.45})`; ctx.lineWidth = 1.5;
            ctx.beginPath(); ctx.arc(0, 0, mr * (1.1 + pulseProg * 0.95), 0, Math.PI * 2); ctx.stroke();

            const a1 = now * 0.0013, a2 = -now * 0.0019, rOut = mr * 0.92, rIn = mr * 0.50;
            const outPts = [], inPts = [];
            for (let i = 0; i < 4; i++) {
                outPts.push([Math.cos(a1 + i * Math.PI * 0.5) * rOut, Math.sin(a1 + i * Math.PI * 0.5) * rOut]);
                inPts.push([Math.cos(a2 + i * Math.PI * 0.5) * rIn, Math.sin(a2 + i * Math.PI * 0.5) * rIn]);
            }
            ctx.strokeStyle = '#22c55e'; ctx.lineWidth = 1.8;
            ctx.beginPath(); outPts.forEach(([x, y], i) => { if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y); }); ctx.closePath(); ctx.stroke();
            ctx.strokeStyle = '#86efac'; ctx.lineWidth = 1.5;
            ctx.beginPath(); inPts.forEach(([x, y], i) => { if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y); }); ctx.closePath(); ctx.stroke();
            ctx.strokeStyle = 'rgba(74,222,128,0.55)'; ctx.lineWidth = 1.2;
            ctx.beginPath(); for (let i = 0; i < 4; i++) { ctx.moveTo(outPts[i][0], outPts[i][1]); ctx.lineTo(inPts[i][0], inPts[i][1]); } ctx.stroke();
            ctx.fillStyle = '#bbf7d0';
            ctx.beginPath(); outPts.forEach(([x, y]) => { ctx.moveTo(x + 2.5, y); ctx.arc(x, y, 2.5, 0, Math.PI * 2); }); ctx.fill();
            stampGlow(0, 0, mr * 0.45, mr * 0.45, 'mat_core', 'rgba(187,247,208,0.85)', 'rgba(34,197,94,0.22)');
            ctx.restore();
        }
        else if (hType === 'saturn') {
            // REAL SPACE SPINNING KEPLERIAN SATURN SYSTEM
            const r = u * 0.104, cy = horizonY - r * 1.54;
            const tilt = -0.21 + Math.sin(now * 0.00055) * 0.025;
            const cosT = Math.cos(tilt), sinT = Math.sin(tilt);
            const ringRx = r * SATURN_RING_RX_MUL;
            const ringRy = r * SATURN_RING_RY_MUL;

            const mwSpr = getTintedCloudSprite('sat_mw_tex', 0, '#6366f1');
            const mwSpr2 = getTintedCloudSprite('sat_mw_tex2', 2, '#93c5fd');
            ctx.save();
            ctx.translate(cx, horizonY * 0.44);
            ctx.rotate(-0.22);
            ctx.globalAlpha = 0.24;
            ctx.drawImage(mwSpr, -W * 0.46 + Math.sin(now * 0.00025) * 14, -horizonY * 0.24, W * 0.92, horizonY * 0.48);
            ctx.globalAlpha = 0.12;
            ctx.drawImage(mwSpr2, -W * 0.36 - Math.sin(now * 0.0002) * 12, -horizonY * 0.18, W * 0.72, horizonY * 0.36);
            ctx.restore();

            // Subtle occasional deep-space shooting star
            if (animOn) {
                const mCycle = (now * 0.00024) % 1;
                if (mCycle < 0.22) {
                    const mp = mCycle / 0.22;
                    const mx = W * (0.14 + mp * 0.28), my = horizonY * (0.10 + mp * 0.22);
                    ctx.save();
                    ctx.globalAlpha = Math.sin(mp * Math.PI) * 0.85;
                    ctx.strokeStyle = '#e0e7ff'; ctx.lineWidth = 1.5; ctx.lineCap = 'round';
                    ctx.beginPath(); ctx.moveTo(mx, my); ctx.lineTo(mx - 42, my - 18); ctx.stroke();
                    ctx.fillStyle = '#ffffff'; ctx.beginPath(); ctx.arc(mx, my, 1.8, 0, Math.PI * 2); ctx.fill();
                    ctx.restore();
                }
            }

            stampGlow(cx, cy, r * 2.6, r * 2.1, 'sat_halo', 'rgba(129,140,248,0.22)', 'rgba(79,70,229,0.05)');

            const moons = [
                { orbitRx: r * 2.95, orbitRy: r * 0.64, spd: 0.00072, phase: 0.4, sz: 5.5, col: '#fde68a', rim: '#f59e0b', glow: 'rgba(253,224,71,0.42)' },
                { orbitRx: r * 2.18, orbitRy: r * 0.47, spd: 0.00125, phase: 2.5, sz: 3.4, col: '#f0f9ff', rim: '#7dd3fc', glow: 'rgba(186,230,253,0.48)' },
                { orbitRx: r * 3.40, orbitRy: r * 0.74, spd: 0.00050, phase: 4.2, sz: 4.8, col: '#c7d2fe', rim: '#818cf8', glow: 'rgba(199,210,254,0.38)' }
            ];

            // 1. Back-pass moons (behind Saturn & rings)
            moons.forEach(m => {
                const a = now * m.spd + m.phase;
                if (Math.sin(a) >= 0) return;
                const lx = Math.cos(a) * m.orbitRx, ly = Math.sin(a) * m.orbitRy;
                const mx = cx + (lx * cosT - ly * sinT), my = cy + (lx * sinT + ly * cosT);
                stampGlow(mx, my, m.sz * 2.2, m.sz * 2.2, 'sat_mgl', m.glow, 'rgba(99,102,241,0.08)');
                ctx.fillStyle = m.col; ctx.beginPath(); ctx.arc(mx, my, m.sz * 0.85, 0, Math.PI * 2); ctx.fill();
            });

            const { back: ringBackCan, front: ringFrontCan } = getSaturnRingCanvases(now, animOn, bloomOn);

            // 2. Back half of real spinning Keplerian rings (WITH Saturn's curved shadow across back-right!)
            ctx.save();
            ctx.translate(cx, cy);
            ctx.rotate(tilt);
            ctx.drawImage(ringBackCan, -ringRx, -ringRy, ringRx * 2, ringRy * 2);

            // Back-arc orbiting sunlit ice boulders
            const tGlint = animOn ? now : 4000;
            ctx.fillStyle = '#e0e7ff';
            ctx.beginPath();
            for (let i = 0; i < COSMIC_FIELD_DATA.saturnGlints.length; i++) {
                const g = COSMIC_FIELD_DATA.saturnGlints[i];
                const a = g.ang0 + tGlint * g.omega;
                if (Math.sin(a) >= 0) continue;
                const gx = Math.cos(a) * ringRx * g.rNorm;
                const gy = Math.sin(a) * ringRy * g.rNorm;
                if (gx > r * 0.35 && gx < r * 1.65) continue; // in planet's umbra shadow!
                ctx.moveTo(gx + g.sz * 0.8, gy); ctx.arc(gx, gy, g.sz * 0.8, 0, Math.PI * 2);
            }
            ctx.fill();
            ctx.restore();

            // 3. Oblate Saturn Globe with drifting zonal cloud belts, rotating oval storm & ring shadow!
            ctx.save();
            ctx.translate(cx, cy);
            ctx.rotate(tilt * 0.65);
            ctx.scale(1, 0.91); // Authentic oblateness of Saturn
            ctx.beginPath(); ctx.arc(0, 0, r, 0, Math.PI * 2); ctx.clip();

            ctx.fillStyle = extra.saturnGlobe || '#312e81';
            ctx.fillRect(-r, -r, r * 2, r * 2);

            const bandShift = animOn ? ((now * 0.014) % (r * 2.2)) : 0;
            const beltMeta = [
                { y: -0.72, h: 0.14, col: 'rgba(129,140,248,0.22)' },
                { y: -0.50, h: 0.16, col: 'rgba(254,243,199,0.20)' },
                { y: -0.26, h: 0.18, col: 'rgba(253,230,138,0.24)' },
                { y: -0.02, h: 0.16, col: 'rgba(224,231,255,0.26)' },
                { y:  0.22, h: 0.16, col: 'rgba(165,180,252,0.20)' },
                { y:  0.46, h: 0.16, col: 'rgba(99,102,241,0.22)' },
                { y:  0.68, h: 0.18, col: 'rgba(49,46,129,0.34)' }
            ];
            for (let b = 0; b < beltMeta.length; b++) {
                const bm = beltMeta[b];
                ctx.fillStyle = bm.col;
                ctx.fillRect(-r * 1.15, bm.y * r, r * 2.3, bm.h * r);
                // Drifting atmospheric cloud swirls inside each belt
                const wX = ((bandShift * (0.7 + (b % 3) * 0.25) + b * r * 0.72) % (r * 2.4)) - r * 1.2;
                ctx.fillStyle = b % 2 === 0 ? 'rgba(255,255,255,0.14)' : 'rgba(254,240,138,0.12)';
                ctx.beginPath(); ctx.ellipse(wX, (bm.y + bm.h * 0.5) * r, r * 0.28, r * 0.042, 0, 0, Math.PI * 2); ctx.fill();
            }

            // Rotating pale polar storm oval
            const stormX = ((now * 0.022) % (r * 2.2)) - r * 1.1;
            ctx.fillStyle = 'rgba(255,251,235,0.44)';
            ctx.beginPath(); ctx.ellipse(stormX, -r * 0.16, r * 0.15, r * 0.06, 0, 0, Math.PI * 2); ctx.fill();

            // Subtle shadow cast by the front rings onto Saturn's southern hemisphere
            ctx.strokeStyle = 'rgba(2,4,14,0.34)';
            ctx.lineWidth = Math.max(2.5, r * 0.08);
            ctx.beginPath(); ctx.ellipse(0, r * 0.12, r * 1.15, r * 0.24, 0, 0.1, Math.PI - 0.1); ctx.stroke();

            // Deep spherical day/night terminator shadow
            if (extra.saturnShadow) { ctx.fillStyle = extra.saturnShadow; ctx.fillRect(-r, -r, r * 2, r * 2); }
            ctx.restore();

            // Sunlit Rayleigh scattering limb crescent
            ctx.save();
            ctx.translate(cx, cy);
            ctx.rotate(tilt * 0.65);
            ctx.scale(1, 0.91);
            ctx.strokeStyle = 'rgba(254,243,199,0.62)';
            ctx.lineWidth = 1.65;
            ctx.beginPath(); ctx.arc(0, 0, r, Math.PI * 0.76, Math.PI * 1.78); ctx.stroke();
            ctx.restore();

            // 4. Front half of real spinning Keplerian rings + sparkling sunlight ice-boulder glints
            ctx.save();
            ctx.translate(cx, cy);
            ctx.rotate(tilt);
            ctx.drawImage(ringFrontCan, -ringRx, -ringRy, ringRx * 2, ringRy * 2);

            for (let pass = 0; pass < 2; pass++) {
                ctx.fillStyle = pass === 0 ? '#ffffff' : '#fef3c7';
                ctx.beginPath();
                for (let i = 0; i < COSMIC_FIELD_DATA.saturnGlints.length; i++) {
                    const g = COSMIC_FIELD_DATA.saturnGlints[i];
                    if ((g.warm ? 1 : 0) !== pass) continue;
                    const a = g.ang0 + tGlint * g.omega;
                    if (Math.sin(a) < 0) continue;
                    const tw = 0.55 + 0.45 * Math.sin(tGlint * 0.005 + g.phase);
                    if (tw < 0.48) continue;
                    const gx = Math.cos(a) * ringRx * g.rNorm;
                    const gy = Math.sin(a) * ringRy * g.rNorm;
                    const rad = g.sz * (0.75 + tw * 0.45);
                    ctx.moveTo(gx + rad, gy); ctx.arc(gx, gy, rad, 0, Math.PI * 2);
                }
                ctx.fill();
            }
            ctx.restore();

            // 5. Front-pass orbiting moons
            moons.forEach(m => {
                const a = now * m.spd + m.phase;
                if (Math.sin(a) < 0) return;
                const lx = Math.cos(a) * m.orbitRx, ly = Math.sin(a) * m.orbitRy;
                const mx = cx + (lx * cosT - ly * sinT), my = cy + (lx * sinT + ly * cosT);
                stampGlow(mx, my, m.sz * 2.5, m.sz * 2.5, 'sat_mgl_f', m.glow, 'rgba(99,102,241,0.10)');
                ctx.fillStyle = m.col; ctx.strokeStyle = m.rim; ctx.lineWidth = 1.15;
                ctx.beginPath(); ctx.arc(mx, my, m.sz, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
            });
        }
        else if (hType === 'magma') {
            const vh = H * 0.185, vw = W * 0.27;
            stampGlow(cx, horizonY - vh * 0.92, vw * 1.25, vh * 1.38, 'mag_plume', 'rgba(239,68,68,0.42)', 'rgba(249,115,22,0.12)');
            stampGlow(cx, horizonY, W * 0.56, H * 0.14, 'mag_hor', 'rgba(234,88,12,0.28)', 'rgba(127,29,29,0.06)');

            const ashSpr = getTintedCloudSprite('mag_ash_tex', 1, '#7f1d1d');
            ctx.save();
            for (let a = 0; a < 6; a++) {
                const p = (now * 0.00036 + a * 0.166) % 1;
                const ax = cx + Math.sin(a * 2.3 + p * 4.2) * (18 + p * 48), ay = (horizonY - vh * 0.94) - p * H * 0.25;
                const sz = 44 + p * 82;
                ctx.globalAlpha = Math.sin(p * Math.PI) * 0.55;
                ctx.drawImage(ashSpr, ax - sz, ay - sz * 0.7, sz * 2, sz * 1.4);
            }
            ctx.restore();

            for (let pass = 0; pass < 2; pass++) {
                ctx.fillStyle = pass === 0 ? '#fef08a' : '#ef4444';
                ctx.beginPath();
                for (let b = 0; b < 10; b++) {
                    const p = (now * 0.00085 + b * 0.10) % 1;
                    if ((p < 0.42) !== (pass === 0)) continue;
                    const dir = (b % 2 === 0 ? 1 : -1) * (0.28 + (b % 4) * 0.20);
                    const bx = cx + dir * p * (W * 0.16), by = (horizonY - vh * 0.90) - (Math.sin(p * Math.PI) * H * 0.145) + p * p * H * 0.08, br = (1 - p * 0.4) * 2.9;
                    ctx.moveTo(bx + br, by); ctx.arc(bx, by, br, 0, Math.PI * 2);
                }
                ctx.fill();
            }

            ctx.fillStyle = '#1f0702';
            ctx.beginPath();
            ctx.moveTo(0, horizonY);
            ctx.lineTo(W * 0.10, horizonY - H * 0.085); ctx.lineTo(W * 0.20, horizonY - H * 0.055);
            ctx.lineTo(W * 0.30, horizonY - H * 0.095); ctx.lineTo(W * 0.70, horizonY - H * 0.095);
            ctx.lineTo(W * 0.80, horizonY - H * 0.058); ctx.lineTo(W * 0.90, horizonY - H * 0.088);
            ctx.lineTo(W, horizonY); ctx.closePath(); ctx.fill();

            const ventY = horizonY - vh * 0.87;
            stampGlow(cx, ventY, vw * 0.32, vh * 0.24, 'mag_vent', 'rgba(254,240,138,0.85)', 'rgba(239,68,68,0.34)');

            ctx.fillStyle = '#140401'; ctx.strokeStyle = '#fb923c'; ctx.lineWidth = 1.5;
            ctx.beginPath();
            ctx.moveTo(0, horizonY);
            ctx.lineTo(cx - vw * 1.18, horizonY - vh * 0.26);
            ctx.lineTo(cx - vw * 0.80, horizonY - vh * 0.50);
            ctx.lineTo(cx - vw * 0.46, horizonY - vh * 0.76);
            ctx.lineTo(cx - vw * 0.23, horizonY - vh);
            ctx.lineTo(cx - vw * 0.11, horizonY - vh * 0.86);
            ctx.lineTo(cx,             horizonY - vh * 0.83);
            ctx.lineTo(cx + vw * 0.11, horizonY - vh * 0.86);
            ctx.lineTo(cx + vw * 0.23, horizonY - vh);
            ctx.lineTo(cx + vw * 0.48, horizonY - vh * 0.74);
            ctx.lineTo(cx + vw * 0.84, horizonY - vh * 0.48);
            ctx.lineTo(cx + vw * 1.20, horizonY - vh * 0.24);
            ctx.lineTo(W, horizonY);
            ctx.closePath();
            ctx.fill(); ctx.stroke();

            const lavaRivers = [
                { p0: [cx - vw * 0.07, horizonY - vh * 0.84], c1: [cx - vw * 0.26, horizonY - vh * 0.58], c2: [cx - vw * 0.08, horizonY - vh * 0.28], p3: [cx - vw * 0.34, horizonY] },
                { p0: [cx + vw * 0.07, horizonY - vh * 0.84], c1: [cx + vw * 0.10, horizonY - vh * 0.54], c2: [cx + vw * 0.32, horizonY - vh * 0.30], p3: [cx + vw * 0.24, horizonY] }
            ];
            ctx.lineCap = 'round';
            ctx.strokeStyle = 'rgba(239,68,68,0.48)'; ctx.lineWidth = 6.0;
            ctx.beginPath();
            lavaRivers.forEach(rv => { ctx.moveTo(rv.p0[0], rv.p0[1]); ctx.bezierCurveTo(rv.c1[0], rv.c1[1], rv.c2[0], rv.c2[1], rv.p3[0], rv.p3[1]); });
            ctx.stroke();
            ctx.strokeStyle = '#facc15'; ctx.lineWidth = 2.2;
            ctx.beginPath();
            lavaRivers.forEach(rv => { ctx.moveTo(rv.p0[0], rv.p0[1]); ctx.bezierCurveTo(rv.c1[0], rv.c1[1], rv.c2[0], rv.c2[1], rv.p3[0], rv.p3[1]); });
            ctx.stroke();
            const evalCubic = (rv, t) => {
                const inv = 1 - t, i2 = inv * inv, t2 = t * t;
                return [
                    i2 * inv * rv.p0[0] + 3 * i2 * t * rv.c1[0] + 3 * inv * t2 * rv.c2[0] + t2 * t * rv.p3[0],
                    i2 * inv * rv.p0[1] + 3 * i2 * t * rv.c1[1] + 3 * inv * t2 * rv.c2[1] + t2 * t * rv.p3[1]
                ];
            };
            ctx.fillStyle = '#fffbeb';
            ctx.beginPath();
            lavaRivers.forEach((rv, rIdx) => {
                for (let f = 0; f < 3; f++) {
                    const t = (now * 0.00055 + f * 0.333 + rIdx * 0.16) % 1;
                    const [sx, sy] = evalCubic(rv, t);
                    ctx.moveTo(sx + 2.0, sy); ctx.arc(sx, sy, 2.0, 0, Math.PI * 2);
                }
            });
            ctx.fill();
        }
        else if (hType === 'astral') {
            const cy = horizonY - H * 0.205, r = u * 0.082;

            const astSpr = getTintedCloudSprite('ast_mist_tex', 2, '#cbd5e1');
            ctx.save(); ctx.globalAlpha = 0.16;
            ctx.drawImage(astSpr, cx - W * 0.36 + Math.sin(now * 0.0003) * 20, cy - r * 2.2, W * 0.72, r * 4.4);
            ctx.restore();
            stampGlow(cx, cy, r * 2.9, r * 2.6, 'ast_mist', 'rgba(203,213,225,0.18)', 'rgba(148,163,184,0.05)');
            stampGlow(cx, horizonY, W * 0.46, H * 0.10, 'ast_hor', 'rgba(226,232,240,0.11)', 'rgba(148,163,184,0.03)');

            const obs = [];
            for (let m = -3; m <= 3; m++) {
                if (m === 0) continue;
                const mx = cx + m * (W * 0.115), mh = 35 - Math.abs(m) * 4, fy = horizonY - 16 - Math.sin(now * 0.0024 + m) * 6;
                obs.push({ m, mx, mh, fy, topY: fy - mh - 8 });
            }

            ctx.strokeStyle = 'rgba(226,232,240,0.18)'; ctx.lineWidth = 1.0;
            ctx.beginPath();
            obs.forEach(o => { if (Math.abs(o.m) <= 2) { ctx.moveTo(o.mx, o.topY); ctx.lineTo(cx, cy); } });
            ctx.stroke();

            ctx.fillStyle = '#090d16'; ctx.strokeStyle = 'rgba(226,232,240,0.75)'; ctx.lineWidth = 1.3;
            ctx.beginPath();
            obs.forEach(o => {
                ctx.moveTo(o.mx - 7.5, o.fy); ctx.lineTo(o.mx - 7.5, o.fy - o.mh); ctx.lineTo(o.mx, o.topY);
                ctx.lineTo(o.mx + 7.5, o.fy - o.mh); ctx.lineTo(o.mx + 7.5, o.fy); ctx.closePath();
            });
            ctx.fill(); ctx.stroke();

            ctx.fillStyle = 'rgba(203,213,225,0.35)';
            ctx.beginPath();
            obs.forEach(o => ctx.rect(o.mx - 1.3, o.fy - o.mh + 4, 2.6, o.mh - 10));
            ctx.fill();

            ctx.fillStyle = '#ffffff';
            ctx.beginPath();
            obs.forEach(o => {
                const runeY = o.fy - 6 - ((now * 0.025 + Math.abs(o.m) * 11) % Math.max(8, o.mh - 12));
                ctx.rect(o.mx - 1.6, runeY, 3.2, 4.5);
                if (Math.abs(o.m) <= 2) {
                    const pt = (now * 0.0007 + Math.abs(o.m) * 0.35) % 1;
                    const px = o.mx + (cx - o.mx) * pt, py = o.topY + (cy - o.topY) * pt;
                    ctx.moveTo(px + 1.8, py); ctx.arc(px, py, 1.8, 0, Math.PI * 2);
                }
            });
            ctx.fill();

            ctx.save(); ctx.translate(cx, cy);
            ctx.strokeStyle = 'rgba(226,232,240,0.40)'; ctx.lineWidth = 1.2;
            ctx.beginPath(); ctx.arc(0, 0, r * 1.25, 0, Math.PI * 2);
            for (let t = 0; t < 12; t++) {
                const ta = (t / 12) * Math.PI * 2 + now * 0.00045;
                ctx.moveTo(Math.cos(ta) * r * 1.18, Math.sin(ta) * r * 1.18); ctx.lineTo(Math.cos(ta) * r * 1.31, Math.sin(ta) * r * 1.31);
            }
            ctx.stroke();

            ctx.save(); ctx.rotate(now * 0.0011);
            ctx.strokeStyle = '#f8fafc'; ctx.lineWidth = 1.7;
            ctx.beginPath(); ctx.arc(0, 0, r, 0, Math.PI * 2); ctx.stroke();
            ctx.strokeStyle = 'rgba(226,232,240,0.72)'; ctx.lineWidth = 1.2;
            ctx.strokeRect(-r * 0.69, -r * 0.69, r * 1.38, r * 1.38);
            ctx.rotate(Math.PI * 0.25);
            ctx.strokeStyle = 'rgba(203,213,225,0.52)';
            ctx.strokeRect(-r * 0.69, -r * 0.69, r * 1.38, r * 1.38);
            ctx.restore();

            for (let g = 0; g < 2; g++) {
                ctx.save();
                ctx.rotate((g === 0 ? -1 : 1) * now * 0.0014 + g * 1.05);
                ctx.strokeStyle = g === 0 ? 'rgba(241,245,249,0.58)' : 'rgba(203,213,225,0.38)';
                ctx.lineWidth = g === 0 ? 1.4 : 1.1;
                ctx.beginPath(); ctx.ellipse(0, 0, r * 1.36, r * (0.36 + g * 0.10), 0, 0, Math.PI * 2); ctx.stroke();
                const satA = now * (0.0030 - g * 0.0007) + g * Math.PI;
                const sx = Math.cos(satA) * r * 1.36, sy = Math.sin(satA) * r * (0.36 + g * 0.10);
                stampGlow(sx, sy, 9, 9, 'ast_sat', 'rgba(255,255,255,0.85)', 'rgba(203,213,225,0.20)');
                ctx.fillStyle = '#ffffff'; ctx.beginPath(); ctx.arc(sx, sy, 2.5, 0, Math.PI * 2); ctx.fill();
                ctx.restore();
            }

            const starPulse = 1 + Math.sin(now * 0.004) * 0.18;
            stampGlow(0, 0, r * 0.52 * starPulse, r * 0.52 * starPulse, 'ast_core', 'rgba(255,255,255,0.92)', 'rgba(203,213,225,0.24)');
            ctx.strokeStyle = 'rgba(255,255,255,0.85)'; ctx.lineWidth = 1.3;
            const spL = r * 0.28 * starPulse;
            ctx.beginPath(); ctx.moveTo(-spL, 0); ctx.lineTo(spL, 0); ctx.moveTo(0, -spL); ctx.lineTo(0, spL); ctx.stroke();
            ctx.fillStyle = '#ffffff'; ctx.beginPath(); ctx.arc(0, 0, 3.8, 0, Math.PI * 2); ctx.fill();
            ctx.restore();
        }
    } finally {
        ctx.restore();
    }
}

// =========================================================================
// 7. DYNAMIC 3D PERSPECTIVE ROADSIDE SCENERY (ALL 14 BIOMES — ZERO STATIC FEEL!)
// =========================================================================
function renderRoadsideBiomeScenery(W, H, horizonY, theme, activeDist, roadCurve, now, dynamicWorldColor, isCosmic250, cosmicPal) {
    const gfx = RS.state.globalSettings.graphics;
    if (!gfx.pillars) return;

    const slices = Math.max(16, Math.min(48, Number(gfx.roadSlices) || 26));
    const maxDrawZ = 34 + ((slices - 16) / 32) * 20;
    const spacing = 13.5;
    const baseIdx = Math.floor(activeDist / spacing);
    const hType = isCosmic250 ? 'cosmic250' : (theme.horizonType || 'cyber');
    const focal = getPerspectiveFocal(W, H);
    const bloomOn = Boolean(gfx.bloom);
    const animOn = Boolean(gfx.transitions);

    ctx.save();
    // Iterate farthest -> nearest for true 3D painter's occlusion
    for (let slot = 4; slot >= 0; slot--) {
        const worldIdx = baseIdx + slot + 1;
        const z = worldIdx * spacing - activeDist;
        if (z < 1.35 || z > maxDrawZ) continue;

        const fadeIn = z > (maxDrawZ - 12) ? Math.max(0, (maxDrawZ - z) / 12) : 1.0;
        if (fadeIn <= 0.03) continue;

        const yBase = projectY(z, 0, H);
        if (yBase <= horizonY + 1 || yBase > H + 80) continue;

        // Perspective unit scale (consistent with road/vehicle depth!)
        const sc = Math.min(2.6, (focal / z) * 0.044);
        if (sc < 0.07) continue;

        const seed = (worldIdx * 37) % 11;
        const bob = animOn ? Math.sin(now * 0.003 + worldIdx * 1.4) * 3.5 : 0;
        const pulse = 0.65 + 0.35 * Math.sin(now * 0.005 + worldIdx * 1.1);

        for (let side = -1; side <= 1; side += 2) {
            const lanePos = side * (3.65 + ((worldIdx + (side > 0 ? 3 : 0)) % 3) * 0.55);
            const px = projectX(lanePos, z, W, H, roadCurve);
            if (px < -140 || px > W + 140) continue;

            ctx.save();
            ctx.globalAlpha = fadeIn;
            ctx.translate(px, yBase);
            ctx.scale(sc, sc);

            // Grounded contact shadow on shoulder
            ctx.fillStyle = 'rgba(0,0,0,0.42)';
            ctx.beginPath(); ctx.ellipse(0, 1.5, 16, 4.5, 0, 0, Math.PI * 2); ctx.fill();

            if (hType === 'cyber') {
                // Cantilevered Cyber Street Light + Holographic Side Pylon
                const h = 68 + (seed % 3) * 12;
                ctx.fillStyle = '#070e1d'; ctx.strokeStyle = '#1e3a5f'; ctx.lineWidth = 1.6;
                ctx.fillRect(-3.8, -h, 7.6, h); ctx.strokeRect(-3.8, -h, 7.6, h);
                const armX = -side * 24;
                ctx.strokeStyle = '#38bdf8'; ctx.lineWidth = 2.6;
                ctx.beginPath(); ctx.moveTo(0, -h + 4); ctx.lineTo(armX, -h - 4); ctx.stroke();
                const lCol = (worldIdx + (side > 0 ? 1 : 0)) % 2 === 0 ? '#00f5d4' : '#f472b6';
                ctx.fillStyle = lCol;
                ctx.fillRect(-1.8, -h * 0.72, 3.6, h * 0.45);
                if (bloomOn && z < 32) stampGlow(armX, -h - 4, 18, 12, lCol === '#00f5d4' ? 'cyb_pl_c' : 'cyb_pl_p', colorWithAlpha(lCol, 0.55), 'rgba(0,0,0,0)');
                ctx.fillStyle = '#ffffff'; ctx.beginPath(); ctx.arc(armX, -h - 4, 3.2, 0, Math.PI * 2); ctx.fill();
            } else if (hType === 'monsoon') {
                const h = 66;
                ctx.fillStyle = '#051519'; ctx.strokeStyle = '#10b981'; ctx.lineWidth = 1.4;
                ctx.fillRect(-3.2, -h, 6.4, h); ctx.strokeRect(-3.2, -h, 6.4, h);
                const armX = -side * 20;
                ctx.strokeStyle = '#34d399'; ctx.lineWidth = 2.2;
                ctx.beginPath(); ctx.moveTo(0, -h + 2); ctx.lineTo(armX, -h - 2); ctx.stroke();
                ctx.fillStyle = 'rgba(16,185,129,0.14)';
                ctx.beginPath(); ctx.moveTo(armX - 3, -h); ctx.lineTo(armX - 18, 0); ctx.lineTo(armX + 18, 0); ctx.lineTo(armX + 3, -h); ctx.closePath(); ctx.fill();
                ctx.fillStyle = '#a7f3d0'; ctx.fillRect(armX - 4, -h - 3.5, 8, 3.2);
            } else if (hType === 'solar') {
                // Solar Heliostat Conduit Tower
                const h = 62 + (seed % 2) * 14;
                ctx.fillStyle = '#1d070e'; ctx.strokeStyle = '#f59e0b'; ctx.lineWidth = 1.5;
                ctx.beginPath(); ctx.moveTo(-10, 0); ctx.lineTo(-5, -h); ctx.lineTo(5, -h); ctx.lineTo(10, 0); ctx.closePath(); ctx.fill(); ctx.stroke();
                ctx.fillStyle = '#fb923c'; ctx.fillRect(-2, -h + 8, 4, h - 16);
                ctx.fillStyle = '#fef08a'; ctx.beginPath(); ctx.moveTo(0, -h - 14); ctx.lineTo(9, -h); ctx.lineTo(0, -h + 8); ctx.lineTo(-9, -h); ctx.closePath(); ctx.fill();
                if (bloomOn && z < 32) stampGlow(0, -h - 4, 20, 20, 'sol_rd_gl', 'rgba(254,240,138,0.52)', 'rgba(249,115,22,0.12)');
            } else if (hType === 'cryo') {
                // Faceted Glacial Crystal Cluster
                const h = 56 + (seed % 3) * 12;
                ctx.fillStyle = '#062647'; ctx.strokeStyle = '#7dd3fc'; ctx.lineWidth = 1.5;
                ctx.beginPath(); ctx.moveTo(-14, 0); ctx.lineTo(-9, -h * 0.72); ctx.lineTo(0, -h); ctx.lineTo(10, -h * 0.68); ctx.lineTo(14, 0); ctx.closePath(); ctx.fill(); ctx.stroke();
                ctx.fillStyle = 'rgba(186,230,253,0.34)';
                ctx.beginPath(); ctx.moveTo(0, -h); ctx.lineTo(10, -h * 0.68); ctx.lineTo(14, 0); ctx.lineTo(1, 0); ctx.closePath(); ctx.fill();
                ctx.fillStyle = '#0a3a66'; ctx.strokeStyle = '#38bdf8'; ctx.lineWidth = 1.2;
                ctx.beginPath(); ctx.moveTo(side * 6, 0); ctx.lineTo(side * 18, -h * 0.52); ctx.lineTo(side * 22, 0); ctx.closePath(); ctx.fill(); ctx.stroke();
            } else if (hType === 'bio') {
                // Giant Bioluminescent Mushroom Stalks
                const h = 50 + (seed % 3) * 10;
                ctx.fillStyle = '#031d10'; ctx.strokeStyle = '#22c55e'; ctx.lineWidth = 1.4;
                ctx.beginPath(); ctx.moveTo(-5, 0); ctx.quadraticCurveTo(side * 4, -h * 0.5, 0, -h); ctx.lineTo(4, -h); ctx.quadraticCurveTo(side * 8, -h * 0.5, 5, 0); ctx.closePath(); ctx.fill(); ctx.stroke();
                ctx.fillStyle = '#053b22'; ctx.strokeStyle = '#5eead4'; ctx.lineWidth = 1.7;
                ctx.beginPath(); ctx.moveTo(-22, -h + 4); ctx.quadraticCurveTo(0, -h - 22, 22, -h + 4); ctx.quadraticCurveTo(0, -h - 2, -22, -h + 4); ctx.closePath(); ctx.fill(); ctx.stroke();
                if (bloomOn && z < 32) stampGlow(0, -h - 4, 22, 14, 'bio_rd_gl', 'rgba(0,245,212,0.40)', 'rgba(34,197,94,0.08)');
            } else if (hType === 'eclipse') {
                const h = 64 + (seed % 3) * 10;
                ctx.fillStyle = '#120308'; ctx.strokeStyle = '#f43f5e'; ctx.lineWidth = 1.5;
                ctx.beginPath(); ctx.moveTo(-11, 0); ctx.lineTo(-7, -h * 0.7); ctx.lineTo(0, -h); ctx.lineTo(7, -h * 0.7); ctx.lineTo(11, 0); ctx.closePath(); ctx.fill(); ctx.stroke();
                ctx.strokeStyle = `rgba(253,164,175,${pulse})`; ctx.lineWidth = 1.6;
                ctx.beginPath(); ctx.moveTo(0, -h + 8); ctx.lineTo(-3, -h * 0.55); ctx.lineTo(3, -h * 0.25); ctx.lineTo(0, -6); ctx.stroke();
            } else if (hType === 'tachyon') {
                const h = 64;
                ctx.fillStyle = '#14082b'; ctx.strokeStyle = '#c084fc'; ctx.lineWidth = 1.5;
                ctx.beginPath(); ctx.moveTo(-10, 0); ctx.lineTo(-4, -h); ctx.lineTo(4, -h); ctx.lineTo(10, 0); ctx.closePath(); ctx.fill(); ctx.stroke();
                ctx.strokeStyle = '#fde047'; ctx.lineWidth = 1.6;
                ctx.strokeRect(-9, -h * 0.70, 18, 4); ctx.strokeRect(-11, -h * 0.42, 22, 4);
                if (bloomOn && z < 32) stampGlow(0, -h - 5, 16, 16, 'tach_rd_gl', 'rgba(253,224,71,0.70)', 'rgba(192,132,252,0.16)');
                ctx.fillStyle = '#fef08a'; ctx.beginPath(); ctx.arc(0, -h - 5, 4.2, 0, Math.PI * 2); ctx.fill();
            } else if (hType === 'dune') {
                const h = 60 + (seed % 2) * 12;
                ctx.fillStyle = '#261004'; ctx.strokeStyle = '#fbbf24'; ctx.lineWidth = 1.4;
                ctx.beginPath(); ctx.moveTo(-11, 0); ctx.lineTo(-6, -h); ctx.lineTo(0, -h - 10); ctx.lineTo(6, -h); ctx.lineTo(11, 0); ctx.closePath(); ctx.fill(); ctx.stroke();
                ctx.fillStyle = '#5c260a'; ctx.beginPath(); ctx.moveTo(0, -h - 10); ctx.lineTo(6, -h); ctx.lineTo(11, 0); ctx.lineTo(0, 0); ctx.closePath(); ctx.fill();
                ctx.strokeStyle = '#fde047'; ctx.lineWidth = 1.5;
                ctx.beginPath(); ctx.ellipse(0, -h - 16 + bob * 0.6, 10, 3.2, 0, 0, Math.PI * 2); ctx.stroke();
            } else if (hType === 'sakura') {
                // Roadside Sakura Tree + Glowing Torii Lantern
                if (worldIdx % 2 === 0) {
                    const h = 58;
                    ctx.strokeStyle = '#2d0c3d'; ctx.lineWidth = 4.6; ctx.lineCap = 'round';
                    ctx.beginPath(); ctx.moveTo(0, 0); ctx.quadraticCurveTo(-side * 5, -h * 0.55, -side * 12, -h); ctx.stroke();
                    ctx.fillStyle = '#f472b6'; ctx.beginPath(); ctx.ellipse(-side * 12, -h - 4, 22, 13, 0, 0, Math.PI * 2); ctx.fill();
                    ctx.fillStyle = '#fbcfe8'; ctx.beginPath(); ctx.ellipse(-side * 16, -h - 9, 15, 9, 0, 0, Math.PI * 2); ctx.fill();
                } else {
                    const h = 44;
                    ctx.fillStyle = '#220933'; ctx.strokeStyle = '#ec4899'; ctx.lineWidth = 1.5;
                    ctx.fillRect(-4, -h, 8, h); ctx.strokeRect(-4, -h, 8, h);
                    ctx.fillStyle = '#fef08a'; ctx.fillRect(-5.5, -h - 10, 11, 10);
                    ctx.fillStyle = '#ec4899'; ctx.beginPath(); ctx.moveTo(-11, -h - 10); ctx.lineTo(0, -h - 17); ctx.lineTo(11, -h - 10); ctx.closePath(); ctx.fill();
                    if (bloomOn && z < 32) stampGlow(0, -h - 5, 16, 14, 'sak_rd_gl', 'rgba(254,240,138,0.55)', 'rgba(244,114,182,0.14)');
                }
            } else if (hType === 'matrix') {
                const h = 68 + (seed % 3) * 14;
                ctx.fillStyle = '#021206'; ctx.strokeStyle = '#22c55e'; ctx.lineWidth = 1.4;
                ctx.fillRect(-9, -h, 18, h); ctx.strokeRect(-9, -h, 18, h);
                ctx.fillStyle = '#4ade80';
                const scanY = -8 - ((now * 0.045 + worldIdx * 17) % (h - 16));
                ctx.fillRect(-5, scanY, 10, 3.5);
                ctx.fillStyle = 'rgba(34,197,94,0.45)';
                ctx.fillRect(-5, -h + 8, 10, 2.5); ctx.fillRect(-5, -h + 16, 10, 2.5); ctx.fillRect(-5, -h + 24, 10, 2.5);
            } else if (hType === 'saturn') {
                // Orbital Docking Beacon + Drifting Mini-Asteroid
                const h = 58;
                ctx.fillStyle = '#0d1329'; ctx.strokeStyle = '#818cf8'; ctx.lineWidth = 1.5;
                ctx.beginPath(); ctx.moveTo(-7, 0); ctx.lineTo(-3.5, -h); ctx.lineTo(3.5, -h); ctx.lineTo(7, 0); ctx.closePath(); ctx.fill(); ctx.stroke();
                ctx.strokeStyle = '#c7d2fe'; ctx.lineWidth = 1.2;
                ctx.beginPath(); ctx.ellipse(0, -h + 8, 12, 3.4, 0, 0, Math.PI * 2); ctx.stroke();
                ctx.fillStyle = pulse > 0.72 ? '#fde68a' : '#818cf8';
                ctx.beginPath(); ctx.arc(0, -h - 4, 3.4, 0, Math.PI * 2); ctx.fill();
                // Floating orbital ice chunk beside beacon
                const rockY = -h * 0.6 + bob * 1.4, rockX = side * 18;
                ctx.fillStyle = '#1e2648'; ctx.strokeStyle = '#a5b4fc'; ctx.lineWidth = 1.1;
                ctx.beginPath(); ctx.moveTo(rockX - 7, rockY); ctx.lineTo(rockX - 2, rockY - 6); ctx.lineTo(rockX + 6, rockY - 3); ctx.lineTo(rockX + 4, rockY + 5); ctx.lineTo(rockX - 4, rockY + 4); ctx.closePath(); ctx.fill(); ctx.stroke();
            } else if (hType === 'magma') {
                const h = 62 + (seed % 3) * 10;
                ctx.fillStyle = '#170502'; ctx.strokeStyle = '#fb923c'; ctx.lineWidth = 1.4;
                ctx.beginPath(); ctx.moveTo(-14, 0); ctx.lineTo(-8, -h * 0.62); ctx.lineTo(0, -h); ctx.lineTo(9, -h * 0.56); ctx.lineTo(14, 0); ctx.closePath(); ctx.fill(); ctx.stroke();
                ctx.strokeStyle = '#facc15'; ctx.lineWidth = 1.8;
                ctx.beginPath(); ctx.moveTo(-2, -h + 6); ctx.lineTo(3, -h * 0.52); ctx.lineTo(-3, -h * 0.24); ctx.lineTo(2, -4); ctx.stroke();
            } else if (hType === 'astral') {
                const h = 58, floatY = -14 + bob;
                ctx.fillStyle = '#0c111d'; ctx.strokeStyle = '#e2e8f0'; ctx.lineWidth = 1.5;
                ctx.beginPath(); ctx.moveTo(0, floatY - h); ctx.lineTo(10, floatY - h * 0.45); ctx.lineTo(0, floatY); ctx.lineTo(-10, floatY - h * 0.45); ctx.closePath(); ctx.fill(); ctx.stroke();
                ctx.fillStyle = '#ffffff'; ctx.fillRect(-1.5, floatY - h + 10, 3, h - 20);
            } else {
                // Cosmic Singularity 250 — Prismatic Rift Crystals synced to live cosmicPal
                const pri = cosmicPal ? cosmicPal.primary : dynamicWorldColor;
                const sec = cosmicPal ? cosmicPal.secondary : '#ff007f';
                const h = 62, floatY = -10 + bob;
                ctx.fillStyle = '#0b031d'; ctx.strokeStyle = pri; ctx.lineWidth = 1.7;
                ctx.beginPath(); ctx.moveTo(0, floatY - h); ctx.lineTo(11, floatY - h * 0.48); ctx.lineTo(0, floatY); ctx.lineTo(-11, floatY - h * 0.48); ctx.closePath(); ctx.fill(); ctx.stroke();
                ctx.strokeStyle = sec; ctx.lineWidth = 1.5;
                ctx.beginPath(); ctx.ellipse(0, floatY - h * 0.48, 17, 4.5, 0.25 * side, 0, Math.PI * 2); ctx.stroke();
            }

            ctx.restore();
        }
    }
    ctx.restore();
}

// =========================================================================
// 8. BATCHED & PRE-BAKED SPRITE WEATHER PASS
// =========================================================================
function renderBiomeWeather(W, H, theme, now, dynamicWorldColor) {
    const gfx = RS.state.globalSettings.graphics, isMob = RS.state.ui.isMobileHardware;
    if (theme.weather === 'none' || theme.weather === 'cosmic' || gfx.particles <= 0.02) return;
    const pCnt = Math.floor((isMob ? 20 : 36) * gfx.particles);

    if (theme.weather === 'petals') {
        const sprs = getPetalSprites();
        for (let r = 0; r < pCnt; r++) {
            const spdX = 0.045 + (r % 4) * 0.015, spdY = 0.055 + (r % 3) * 0.018;
            const baseX = ((r * 131 + now * spdX) % (W + 40)) - 20;
            const baseY = ((r * 83 + now * spdY) % (H + 40)) - 20;
            const swayX = baseX + Math.sin(now * 0.0028 + r * 1.7) * 22;
            const swayY = baseY + Math.cos(now * 0.0022 + r * 2.3) * 8;
            const rot = now * (0.0025 + (r % 3) * 0.001) + r;
            const flip = 0.35 + 0.65 * Math.abs(Math.cos(now * 0.0034 + r));
            const spr = (r % 4 === 0) ? sprs.blossom : ((r % 2 === 0) ? sprs.p1 : sprs.p2);

            ctx.save();
            ctx.translate(swayX, swayY);
            ctx.rotate(rot);
            ctx.scale(1, flip);
            ctx.drawImage(spr, -10, -10, 20, 20);
            ctx.restore();
        }
        return;
    }

    if (theme.weather === 'rain') {
        ctx.strokeStyle = 'rgba(125,211,252,0.36)'; ctx.lineWidth = 1.3;
        ctx.beginPath();
        for (let r = 0; r < pCnt; r++) {
            const rxp = (r * 97 + now * 0.40) % W, ryp = (r * 61 + now * 1.02) % H;
            ctx.moveTo(rxp, ryp); ctx.lineTo(rxp - 6, ryp + 16);
        }
        ctx.stroke();
    } else if (theme.weather === 'matrix') {
        ctx.fillStyle = 'rgba(34,197,94,0.42)';
        ctx.beginPath();
        for (let r = 0; r < pCnt; r++) ctx.rect((r * 97 + now * 0.05) % W, (r * 61 + now * 1.02) % H, 2.2, 11);
        ctx.fill();
        ctx.fillStyle = '#bbf7d0';
        ctx.beginPath();
        for (let r = 0; r < pCnt; r++) ctx.rect((r * 97 + now * 0.05) % W, ((r * 61 + now * 1.02) % H) + 10, 2.2, 2.5);
        ctx.fill();
    } else if (theme.weather === 'spores') {
        ctx.fillStyle = colorWithAlpha(dynamicWorldColor, 0.65);
        ctx.beginPath();
        for (let r = 0; r < pCnt; r++) {
            const sx = ((r * 97 + now * 0.40) % W) + Math.sin(now * 0.0025 + r) * 16;
            const sy = H - ((r * 61 + now * 0.14) % H), rad = 1.8 + (r % 2) * 0.8;
            ctx.moveTo(sx + rad, sy); ctx.arc(sx, sy, rad, 0, Math.PI * 2);
        }
        ctx.fill();
    } else if (theme.weather === 'embers') {
        for (let pass = 0; pass < 2; pass++) {
            ctx.fillStyle = pass === 0 ? 'rgba(254,240,138,0.85)' : 'rgba(251,146,60,0.82)';
            ctx.beginPath();
            for (let r = pass; r < pCnt; r += 2) {
                const sx = ((r * 97 + now * 0.40) % W) + Math.sin(now * 0.004 + r * 1.7) * 14;
                const sy = H - ((r * 61 + now * 0.24) % H), rad = 1.6 + (r % 2) * 0.7;
                ctx.moveTo(sx + rad, sy); ctx.arc(sx, sy, rad, 0, Math.PI * 2);
            }
            ctx.fill();
        }
    } else {
        ctx.fillStyle = 'rgba(241,245,249,0.80)';
        ctx.beginPath();
        for (let r = 0; r < pCnt; r++) {
            const sx = ((r * 97 + now * 0.40) % W) + Math.sin(now * 0.002 + r) * 12;
            const sy = (r * 61 + now * 0.14) % H, rad = 1.7 + (r % 2) * 0.7;
            ctx.moveTo(sx + rad, sy); ctx.arc(sx, sy, rad, 0, Math.PI * 2);
        }
        ctx.fill();
    }
}

RS.biomes = {
    invalidateBiomeCache,
    ensureCachedBiomeGradients,
    getGlowSprite,
    stampGlow,
    getLiveCosmicPalette,
    renderUniqueDimensionHorizon,
    renderRoadsideBiomeScenery,
    renderBiomeWeather
};
})();
