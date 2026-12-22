(() => {
'use strict';

const RS = window.RS;
const { C, BIOME_THEMES, DEFAULT_VEHICLE_CUST, REAL_LIFE_HAZARD_DIMS, ctx, rCtx, radarCanvas, garageCanvas, gCtx } = RS;
const { colorWithAlpha, getSkinChromaPalette, getFxAnimPalette, getEpochProgressRatio, getPerspectiveFocal, projectX, projectY, getRigidPerspectiveScale, setTextCached, setWidthCached } = RS.util;

let lastGarageResSyncTs = 0;

function strokeNeon(tCtx, color, coreWidth, bloomOn) {
    if (bloomOn) {
        tCtx.save();
        tCtx.strokeStyle = colorWithAlpha(color, 0.16);
        tCtx.lineWidth = coreWidth + 6.5;
        tCtx.stroke();
        tCtx.strokeStyle = colorWithAlpha(color, 0.34);
        tCtx.lineWidth = coreWidth + 2.8;
        tCtx.stroke();
        tCtx.restore();
    }
    tCtx.strokeStyle = color;
    tCtx.lineWidth = coreWidth;
    tCtx.stroke();
}

// =========================================================================
// PRE-BAKED ZERO-ALLOCATION ENTRY & DEATH ANIMATION PARTICLE TABLES
// =========================================================================
const FX_ANIM_DATA = (() => {
    const hash = n => { const v = Math.sin(n * 127.1 + 311.7) * 43758.5453; return v - Math.floor(v); };
    const shards = [], voxels = [], bolts = [];
    for (let i = 0; i < 28; i++) {
        const ang = (i / 28) * Math.PI * 2 + (hash(i * 7.3) - 0.5) * 0.22;
        shards.push({
            ang,
            cos: Math.cos(ang),
            sin: Math.sin(ang),
            spd: 0.55 + hash(i * 13.7 + 1.1) * 0.85,
            sz: 2.2 + hash(i * 19.3 + 2.7) * 4.2,
            rotSpd: (i % 2 === 0 ? 1 : -1) * (2.5 + hash(i * 23.1) * 5.0),
            tone: i % 3
        });
    }
    for (let i = 0; i < 22; i++) {
        voxels.push({
            ox: (hash(i * 11.7 + 3.1) - 0.5) * 1.9,
            oy: -hash(i * 17.3 + 5.3) * 1.15,
            vy: 0.6 + hash(i * 29.1) * 1.2,
            vx: (hash(i * 37.7) - 0.5) * 1.2,
            sz: 3.2 + hash(i * 41.3) * 4.2,
            phase: hash(i * 53.1)
        });
    }
    for (let i = 0; i < 7; i++) {
        const pts = [];
        for (let s = 0; s <= 6; s++) {
            pts.push((hash(i * 19.7 + s * 7.1) - 0.5) * 2.0);
        }
        bolts.push({ ang: (i / 7) * Math.PI * 2, pts });
    }
    return { shards, voxels, bolts };
})();

function easeOutCubic(t) { const u = 1 - Math.max(0, Math.min(1, t)); return 1 - u * u * u; }
function easeInQuad(t) { const u = Math.max(0, Math.min(1, t)); return u * u; }

function getVehicleTransformForFx(mode, p, animId, carH) {
    // Returns { visible, alpha, offsetY, scaleX, scaleY, clipTopFrac, jitterX, jitterY, echoSpread }
    const out = { visible: true, alpha: 1, offsetY: 0, scaleX: 1, scaleY: 1, clipTopFrac: 0, jitterX: 0, jitterY: 0, echoSpread: 0 };
    if (!mode || p < 0 || p > 1) return out;

    if (mode === 'entry') {
        if (animId === 'orbital_drop') {
            if (p < 0.16) { out.visible = false; return out; }
            const t = Math.min(1, (p - 0.16) / 0.34);
            const drop = 1 - easeOutCubic(t);
            const bounce = p > 0.50 && p < 0.66 ? Math.sin(((p - 0.50) / 0.16) * Math.PI) * 0.10 : 0;
            out.offsetY = -drop * carH * 5.2;
            out.scaleX = 0.72 + t * 0.28 + bounce;
            out.scaleY = 1.45 - t * 0.45 - bounce * 0.8;
            out.alpha = Math.min(1, t * 2.4);
        } else if (animId === 'cyber_holo') {
            if (p < 0.14) { out.visible = false; return out; }
            const t = Math.min(1, (p - 0.14) / 0.50);
            out.clipTopFrac = Math.max(0, 1 - t); // sweeps bottom-up from 1 -> 0
            out.alpha = 0.45 + 0.55 * t;
            out.jitterX = t < 0.9 ? Math.sin(p * 110) * (1 - t) * 4.5 : 0;
        } else if (animId === 'lightning_rift') {
            if (p < 0.22) { out.visible = false; return out; }
            const t = Math.min(1, (p - 0.22) / 0.30);
            const e = easeOutCubic(t);
            out.scaleX = 0.55 + e * 0.45;
            out.scaleY = 0.55 + e * 0.45;
            out.offsetY = -(1 - e) * carH * 1.4;
            out.alpha = Math.min(1, t * 2.2);
            out.jitterX = t < 0.85 ? Math.sin(p * 150) * (1 - t) * 5.0 : 0;
        } else if (animId === 'void_singularity') {
            if (p < 0.24) { out.visible = false; return out; }
            const t = Math.min(1, (p - 0.24) / 0.36);
            const e = easeOutCubic(t);
            out.scaleX = 0.14 + e * 0.86;
            out.scaleY = 0.14 + e * 0.86;
            out.offsetY = -(1 - e) * carH * 1.15;
            out.alpha = Math.min(1, t * 1.9);
        } else if (animId === 'aether_aurora') {
            if (p < 0.18) { out.visible = false; return out; }
            const t = Math.min(1, (p - 0.18) / 0.42);
            const e = easeOutCubic(t);
            out.offsetY = -(1 - e) * carH * 1.9;
            out.scaleX = 0.65 + e * 0.35;
            out.scaleY = 1.25 - e * 0.25;
            out.alpha = e;
        } else if (animId === 'solar_supernova') {
            if (p < 0.22) { out.visible = false; return out; }
            const t = Math.min(1, (p - 0.22) / 0.34);
            const e = easeOutCubic(t);
            out.scaleX = 0.35 + e * 0.65;
            out.scaleY = 0.35 + e * 0.65;
            out.offsetY = -(1 - e) * carH * 1.0;
            out.alpha = Math.min(1, t * 2.4);
        } else if (animId === 'chrono_quantum') {
            if (p < 0.16) { out.visible = false; return out; }
            const t = Math.min(1, (p - 0.16) / 0.44);
            const e = easeOutCubic(t);
            out.echoSpread = (1 - e);
            out.alpha = 0.35 + e * 0.65;
            out.scaleX = 0.84 + e * 0.16;
            out.scaleY = 0.84 + e * 0.16;
        } else {
            // hyper_warp default
            if (p < 0.18) { out.visible = false; return out; }
            const t = Math.min(1, (p - 0.18) / 0.36);
            const e = easeOutCubic(t);
            out.offsetY = -(1 - e) * carH * 3.1;
            out.scaleX = 0.28 + e * 0.72;
            out.scaleY = 1.65 - e * 0.65;
            out.alpha = Math.min(1, t * 2.2);
        }
    } else if (mode === 'death') {
        if (animId === 'void_singularity') {
            if (p > 0.48) { out.visible = false; return out; }
            const t = p / 0.48;
            const shrink = 1 - easeInQuad(t);
            out.scaleX = Math.max(0.08, shrink);
            out.scaleY = Math.max(0.08, shrink);
            out.offsetY = -t * carH * 0.65;
            out.alpha = Math.max(0, 1 - t * 0.9);
            out.jitterX = Math.sin(p * 170) * t * 6;
        } else if (animId === 'cyber_holo') {
            if (p > 0.56) { out.visible = false; return out; }
            const t = p / 0.56;
            out.clipTopFrac = t;
            out.alpha = Math.max(0, 1 - t);
            out.jitterX = Math.sin(p * 190) * (4 + t * 10);
        } else if (animId === 'chrono_quantum') {
            if (p > 0.52) { out.visible = false; return out; }
            const t = p / 0.52;
            out.echoSpread = t * 1.45;
            out.alpha = Math.max(0, 1 - t);
            out.scaleX = 1 + t * 0.15;
            out.scaleY = 1 - t * 0.15;
        } else {
            // Overloads violently then vaporizes cleanly at detonation peak
            if (p > 0.42) { out.visible = false; return out; }
            const t = p / 0.42;
            out.jitterX = Math.sin(p * 185) * (3.5 + t * 8.5);
            out.jitterY = Math.cos(p * 145) * (2.0 + t * 4.5);
            out.scaleX = 1 + t * 0.14;
            out.scaleY = 1 + t * 0.10;
            out.alpha = t > 0.7 ? Math.max(0, 1 - (t - 0.7) / 0.3) : 1;
        }
    }
    return out;
}

function renderVehicleEntryDeathFX(tCtx, mode, p, animId, cust, cx, rearY, halfW, carH, now, allowBloom, pass) {
    // pass === 'back' draws behind car, pass === 'front' draws in front of car
    if (!mode || p <= 0 || p >= 1) return;
    const pal = getFxAnimPalette(animId, cust, now);
    const cy = rearY - carH * 0.44;
    const u = Math.max(0.45, halfW / 54);
    const isEntry = mode === 'entry';
    const isMob = RS.state.ui.isMobileHardware;
    const shardLim = isMob ? 16 : FX_ANIM_DATA.shards.length;

    tCtx.save();
    tCtx.translate(cx, cy);
    tCtx.scale(u, u);

    const drawShockRing = (prog, maxRx, maxRy, col, lw = 3.2, yOff = 24) => {
        if (prog <= 0 || prog >= 1) return;
        const e = easeOutCubic(prog);
        tCtx.save();
        tCtx.globalAlpha = Math.max(0, (1 - prog) * 0.92);
        tCtx.beginPath();
        tCtx.ellipse(0, yOff, 14 + e * maxRx, 5 + e * maxRy, 0, 0, Math.PI * 2);
        strokeNeon(tCtx, col, lw * (1 - prog * 0.55), allowBloom);
        tCtx.restore();
    };

    const drawBurstShards = (prog, maxDist, colA, colB, diamond = false) => {
        if (prog <= 0 || prog >= 1) return;
        const e = easeOutCubic(prog);
        tCtx.save();
        for (let i = 0; i < shardLim; i++) {
            const sh = FX_ANIM_DATA.shards[i];
            const dist = e * maxDist * sh.spd;
            const sx = sh.cos * dist * 1.25;
            const sy = sh.sin * dist * 0.62 - Math.sin(prog * Math.PI) * 22 * sh.spd;
            const sz = sh.sz * (1 - prog * 0.62);
            tCtx.globalAlpha = Math.max(0, (1 - prog) * 0.95);
            tCtx.fillStyle = sh.tone === 0 ? '#ffffff' : (sh.tone === 1 ? colA : colB);
            tCtx.save();
            tCtx.translate(sx, sy);
            tCtx.rotate(sh.ang + prog * sh.rotSpd);
            if (diamond) {
                tCtx.beginPath(); tCtx.moveTo(0, -sz * 1.4); tCtx.lineTo(sz * 0.8, 0); tCtx.lineTo(0, sz * 1.4); tCtx.lineTo(-sz * 0.8, 0); tCtx.closePath(); tCtx.fill();
            } else {
                tCtx.fillRect(-sz, -sz * 0.5, sz * 2, sz);
            }
            tCtx.restore();
        }
        tCtx.restore();
    };

    if (animId === 'void_singularity') {
        // SEASON #1 SIGNATURE: MINI PRISMATIC BLACK HOLE PORTAL / COLLAPSE
        const holeProg = isEntry ? (p < 0.58 ? Math.sin((p / 0.58) * Math.PI) : Math.max(0, 1 - (p - 0.58) / 0.25) * 0.3)
                                 : (p < 0.55 ? easeOutCubic(p / 0.55) : Math.max(0, 1 - (p - 0.55) / 0.35));
        const bhR = (10 + holeProg * 36);
        if (pass === 'back') {
            if (holeProg > 0.04) {
                tCtx.save();
                tCtx.globalCompositeOperation = 'lighter';
                RS.biomes.stampGlow(0, -6, bhR * 3.6, bhR * 2.1, 'fx_vs_amb', colorWithAlpha(pal.primary, 0.55 * holeProg), colorWithAlpha(pal.secondary, 0.18 * holeProg), tCtx);
                // Twin relativistic vertical jets
                tCtx.fillStyle = colorWithAlpha(pal.tertiary, 0.26 * holeProg);
                tCtx.beginPath(); tCtx.moveTo(-6, -6); tCtx.lineTo(-22 * holeProg, -165); tCtx.lineTo(22 * holeProg, -165); tCtx.lineTo(6, -6); tCtx.closePath(); tCtx.fill();
                // Spinning chromatic accretion rings
                for (let k = 0; k < 3; k++) {
                    const a0 = now * (0.012 + k * 0.005) * (k % 2 === 0 ? 1 : -1);
                    tCtx.strokeStyle = k === 0 ? pal.primary : (k === 1 ? pal.secondary : pal.tertiary);
                    tCtx.globalAlpha = 0.85 * holeProg;
                    tCtx.lineWidth = 3.6 - k * 0.8;
                    tCtx.beginPath(); tCtx.ellipse(0, -6, bhR * (2.6 - k * 0.45), bhR * (0.62 - k * 0.1), 0, a0, a0 + Math.PI * 1.45); tCtx.stroke();
                }
                tCtx.restore();
                // Event Horizon abyss
                tCtx.fillStyle = '#010006';
                tCtx.beginPath(); tCtx.arc(0, -6, bhR * 0.85, 0, Math.PI * 2); tCtx.fill();
                tCtx.beginPath(); tCtx.arc(0, -6, bhR * 0.88, 0, Math.PI * 2);
                strokeNeon(tCtx, '#ffffff', 1.8, allowBloom);
            }
        } else {
            const burstP = isEntry ? (p - 0.44) / 0.56 : (p - 0.40) / 0.60;
            drawShockRing(burstP, 175, 58, pal.primary, 4.4);
            drawShockRing(burstP - 0.09, 145, 48, pal.secondary, 2.8);
            drawBurstShards(burstP, 155, pal.primary, pal.secondary, true);
            if (burstP > 0 && burstP < 0.28) {
                const fl = Math.sin((burstP / 0.28) * Math.PI);
                RS.biomes.stampGlow(0, 0, 125 * fl, 65 * fl, 'fx_vs_fl', 'rgba(255,255,255,0.92)', colorWithAlpha(pal.primary, 0.35), tCtx);
            }
        }
    } else if (animId === 'aether_aurora') {
        // TOP 5 SIGNATURE: DOUBLE-HELIX CRYO AURORA VORTEX & SHATTER NOVA
        if (pass === 'back') {
            const curtainA = isEntry ? Math.sin(Math.min(1, p / 0.72) * Math.PI) : Math.sin(Math.min(1, p / 0.65) * Math.PI);
            if (curtainA > 0.02) {
                tCtx.save();
                tCtx.globalCompositeOperation = 'lighter';
                RS.biomes.stampGlow(0, -25, 110, 110, 'fx_ae_gl', colorWithAlpha(pal.primary, 0.42 * curtainA), colorWithAlpha(pal.secondary, 0.16 * curtainA), tCtx);
                for (let s = 0; s < 2; s++) {
                    tCtx.strokeStyle = s === 0 ? pal.primary : pal.secondary;
                    tCtx.globalAlpha = 0.85 * curtainA;
                    tCtx.lineWidth = 3.2;
                    tCtx.beginPath();
                    for (let k = 0; k <= 16; k++) {
                        const frac = k / 16;
                        const ry = 28 - frac * 170;
                        const rad = (24 + frac * 52) * (isEntry ? (1.1 - p * 0.45) : (0.5 + p * 0.9));
                        const rx = Math.sin(frac * 8.5 - now * 0.015 + s * Math.PI) * rad;
                        if (k === 0) tCtx.moveTo(rx, ry); else tCtx.lineTo(rx, ry);
                    }
                    tCtx.stroke();
                }
                tCtx.restore();
            }
        } else {
            const burstP = isEntry ? (p - 0.38) / 0.62 : (p - 0.34) / 0.66;
            drawShockRing(burstP, 165, 52, pal.primary, 3.8);
            drawShockRing(burstP - 0.10, 130, 40, pal.secondary, 2.4);
            drawBurstShards(burstP, 150, pal.primary, pal.secondary, true);
        }
    } else if (animId === 'solar_supernova') {
        // TOP 5 SIGNATURE: BLAZING SOLAR CORONA EMERGENCE & STELLAR SUPERNOVA
        const flarePeak = isEntry ? Math.sin(Math.min(1, p / 0.65) * Math.PI) : Math.sin(Math.min(1, Math.max(0, (p - 0.15) / 0.60)) * Math.PI);
        if (pass === 'back') {
            if (flarePeak > 0.02) {
                tCtx.save();
                tCtx.globalCompositeOperation = 'lighter';
                RS.biomes.stampGlow(0, -10, 130 * (0.5 + flarePeak * 0.8), 95 * (0.5 + flarePeak * 0.8), 'fx_sol_c', colorWithAlpha(pal.primary, 0.58 * flarePeak), colorWithAlpha(pal.secondary, 0.22 * flarePeak), tCtx);
                tCtx.strokeStyle = pal.primary; tCtx.globalAlpha = 0.82 * flarePeak; tCtx.lineWidth = 2.8;
                tCtx.beginPath();
                for (let l = 0; l < 6; l++) {
                    const a = (l / 6) * Math.PI * 2 + now * 0.004;
                    const rLoop = 55 + flarePeak * 48;
                    tCtx.moveTo(Math.cos(a - 0.25) * 22, Math.sin(a - 0.25) * 14);
                    tCtx.quadraticCurveTo(Math.cos(a) * rLoop, Math.sin(a) * rLoop * 0.65 - 12, Math.cos(a + 0.25) * 22, Math.sin(a + 0.25) * 14);
                }
                tCtx.stroke();
                tCtx.restore();
            }
        } else {
            const burstP = isEntry ? (p - 0.36) / 0.64 : (p - 0.36) / 0.64;
            drawShockRing(burstP, 175, 56, pal.primary, 4.4);
            drawShockRing(burstP - 0.08, 135, 42, '#fef08a', 2.6);
            drawBurstShards(burstP, 160, pal.primary, pal.secondary, true);
            if (burstP > 0 && burstP < 0.26) {
                const f = Math.sin((burstP / 0.26) * Math.PI);
                RS.biomes.stampGlow(0, 0, 150 * f, 44 * f, 'fx_sol_fl', 'rgba(255,255,255,0.95)', colorWithAlpha(pal.primary, 0.42), tCtx);
            }
        }
    } else if (animId === 'chrono_quantum') {
        // TOP 5 SIGNATURE: CONCENTRIC QUANTUM CLOCKWORK RINGS & TEMPORAL SHOCK
        if (pass === 'back') {
            const a = Math.sin(p * Math.PI);
            tCtx.save();
            tCtx.globalAlpha = a * 0.90;
            for (let r = 0; r < 3; r++) {
                const rad = (58 + r * 26) * (isEntry ? (1.25 - p * 0.35) : (0.75 + p * 0.75));
                const rot = now * (r % 2 === 0 ? 0.006 : -0.008) + r;
                tCtx.strokeStyle = r === 0 ? '#ffffff' : (r === 1 ? pal.primary : pal.secondary);
                tCtx.lineWidth = 2.4 - r * 0.4;
                tCtx.beginPath(); tCtx.ellipse(0, 22, rad, rad * 0.30, 0, rot, rot + Math.PI * 1.55); tCtx.stroke();
                for (let t = 0; t < 4; t++) {
                    const ta = rot + (t / 4) * Math.PI * 2;
                    tCtx.fillStyle = '#ffffff';
                    tCtx.beginPath(); tCtx.arc(Math.cos(ta) * rad, 22 + Math.sin(ta) * rad * 0.30, 2.4, 0, Math.PI * 2); tCtx.fill();
                }
            }
            tCtx.restore();
        } else {
            const burstP = isEntry ? (p - 0.48) / 0.52 : (p - 0.36) / 0.64;
            drawShockRing(burstP, 160, 50, pal.primary, 3.8);
            drawShockRing(burstP - 0.11, 125, 38, pal.secondary, 2.4);
            drawBurstShards(burstP, 140, pal.primary, pal.secondary, false);
        }
    } else if (animId === 'orbital_drop') {
        // ORBITAL METEOR DROP / THERMAL CORE MELTDOWN
        if (pass === 'back') {
            const beamA = isEntry ? (p < 0.54 ? Math.sin((p / 0.54) * Math.PI) : 0) : (p > 0.25 && p < 0.82 ? Math.sin(((p - 0.25) / 0.57) * Math.PI) : 0);
            if (beamA > 0.02) {
                tCtx.save();
                tCtx.globalCompositeOperation = 'lighter';
                const bw = (22 + beamA * 34);
                tCtx.fillStyle = colorWithAlpha(pal.primary, 0.36 * beamA);
                tCtx.fillRect(-bw, -260, bw * 2, 286);
                tCtx.fillStyle = colorWithAlpha('#ffffff', 0.65 * beamA);
                tCtx.fillRect(-bw * 0.34, -260, bw * 0.68, 286);
                RS.biomes.stampGlow(0, 22, 95 * beamA, 32 * beamA, 'fx_orb_b', 'rgba(255,255,255,0.88)', colorWithAlpha(pal.primary, 0.35), tCtx);
                tCtx.restore();
            }
        } else {
            const burstP = isEntry ? (p - 0.45) / 0.55 : (p - 0.36) / 0.64;
            drawShockRing(burstP, 175, 58, pal.primary, 4.5);
            drawShockRing(burstP - 0.09, 130, 42, pal.secondary, 2.8);
            drawBurstShards(burstP, 155, pal.primary, pal.secondary, false);
        }
    } else if (animId === 'cyber_holo') {
        // CYBER-MATRIX LASER VOXEL MATERIALIZE / DIGITAL GLITCH DISINTEGRATION
        if (pass === 'back') {
            const gridA = Math.sin(p * Math.PI);
            tCtx.save();
            tCtx.globalAlpha = gridA * 0.82;
            tCtx.strokeStyle = pal.primary; tCtx.lineWidth = 1.6;
            tCtx.strokeRect(-68, 12, 136, 22);
            tCtx.beginPath();
            for (let gx = -52; gx <= 52; gx += 26) { tCtx.moveTo(gx, 12); tCtx.lineTo(gx, 34); }
            tCtx.stroke();
            tCtx.restore();
        } else {
            const scanP = isEntry ? Math.min(1, Math.max(0, (p - 0.14) / 0.50)) : Math.min(1, p / 0.56);
            if ((isEntry && p > 0.12 && p < 0.70) || (!isEntry && p < 0.62)) {
                const scanY = isEntry ? (28 - scanP * 80) : (28 - (1 - scanP) * 80);
                tCtx.save();
                tCtx.globalAlpha = 0.92;
                tCtx.beginPath(); tCtx.moveTo(-74, scanY); tCtx.lineTo(74, scanY);
                strokeNeon(tCtx, pal.primary, 2.8, allowBloom);
                tCtx.strokeStyle = '#ffffff'; tCtx.lineWidth = 1.4;
                tCtx.beginPath(); tCtx.moveTo(-64, scanY); tCtx.lineTo(64, scanY); tCtx.stroke();
                tCtx.restore();
            }
            // Cascading holographic voxels
            const vP = isEntry ? p : Math.max(0, (p - 0.12) / 0.88);
            tCtx.save();
            for (let i = 0; i < FX_ANIM_DATA.voxels.length; i++) {
                const vx = FX_ANIM_DATA.voxels[i];
                const prog = isEntry ? Math.max(0, Math.min(1, (vP - vx.phase * 0.35) / 0.45)) : Math.max(0, Math.min(1, vP));
                const alpha = isEntry ? Math.sin(prog * Math.PI) : Math.max(0, 1 - prog);
                if (alpha <= 0.04) continue;
                const px = vx.ox * 52 + (isEntry ? (1 - prog) * vx.vx * 36 : prog * vx.vx * 85);
                const py = vx.oy * 50 + (isEntry ? -(1 - prog) * 65 * vx.vy : -prog * 110 * vx.vy);
                tCtx.globalAlpha = alpha * 0.92;
                tCtx.fillStyle = i % 3 === 0 ? '#ffffff' : (i % 2 === 0 ? pal.primary : pal.secondary);
                tCtx.fillRect(px - vx.sz * 0.5, py - vx.sz * 0.5, vx.sz, vx.sz);
            }
            tCtx.restore();
            const burstP = isEntry ? (p - 0.56) / 0.44 : (p - 0.38) / 0.62;
            drawShockRing(burstP, 145, 44, pal.primary, 3.0);
        }
    } else if (animId === 'lightning_rift') {
        // THUNDER RIFT STRIKE / HIGH-VOLTAGE ARC-FLASH DETONATION
        if (pass === 'back') {
            const boltWindow = isEntry ? (p > 0.08 && p < 0.56) : (p > 0.14 && p < 0.62);
            if (boltWindow) {
                const bA = Math.sin(((p - (isEntry ? 0.08 : 0.14)) / 0.48) * Math.PI);
                tCtx.save();
                tCtx.globalCompositeOperation = 'lighter';
                RS.biomes.stampGlow(0, -10, 115 * bA, 80 * bA, 'fx_ltn_g', 'rgba(255,255,255,0.85)', colorWithAlpha(pal.primary, 0.38), tCtx);
                // Main sky bolt
                for (let b = 0; b < 3; b++) {
                    tCtx.strokeStyle = b === 0 ? '#ffffff' : (b === 1 ? pal.primary : pal.secondary);
                    tCtx.lineWidth = b === 0 ? 3.2 : 1.9;
                    tCtx.globalAlpha = bA * (b === 0 ? 1.0 : 0.8);
                    tCtx.beginPath();
                    tCtx.moveTo((b - 1) * 18, -255);
                    for (let s = 1; s <= 6; s++) {
                        const frac = s / 6;
                        const j = Math.sin(now * 0.08 + s * 5.1 + b * 3.3) * (16 - frac * 8);
                        tCtx.lineTo((b - 1) * 18 * (1 - frac) + j, -255 + frac * 270);
                    }
                    tCtx.stroke();
                }
                tCtx.restore();
            }
        } else {
            const burstP = isEntry ? (p - 0.30) / 0.70 : (p - 0.34) / 0.66;
            drawShockRing(burstP, 170, 52, pal.primary, 4.0);
            drawShockRing(burstP - 0.08, 130, 40, '#ffffff', 2.2);
            if (burstP > 0 && burstP < 0.55) {
                const arcA = 1 - burstP / 0.55;
                tCtx.save(); tCtx.globalAlpha = arcA;
                tCtx.strokeStyle = pal.secondary; tCtx.lineWidth = 1.8;
                tCtx.beginPath();
                for (let i = 0; i < FX_ANIM_DATA.bolts.length; i++) {
                    const bt = FX_ANIM_DATA.bolts[i];
                    const len = 35 + burstP * 145;
                    tCtx.moveTo(0, 4);
                    for (let s = 1; s <= 4; s++) {
                        const f = s / 4;
                        const rx = Math.cos(bt.ang) * len * f + bt.pts[s] * 12;
                        const ry = 4 + Math.sin(bt.ang) * len * 0.45 * f + bt.pts[s + 1] * 8;
                        tCtx.lineTo(rx, ry);
                    }
                }
                tCtx.stroke(); tCtx.restore();
            }
            drawBurstShards(burstP, 145, pal.primary, pal.secondary, false);
        }
    } else {
        // HYPER-WARP DROP (DEFAULT) / HYPERNOVA COLLAPSE
        if (pass === 'back') {
            const pWin = isEntry ? Math.sin(Math.min(1, p / 0.72) * Math.PI) : Math.sin(Math.min(1, p / 0.62) * Math.PI);
            if (pWin > 0.02) {
                tCtx.save();
                tCtx.globalCompositeOperation = 'lighter';
                RS.biomes.stampGlow(0, 14, 125 * pWin, 42 * pWin, 'fx_hw_gl', colorWithAlpha(pal.primary, 0.54 * pWin), colorWithAlpha(pal.secondary, 0.20 * pWin), tCtx);
                for (let r = 0; r < 3; r++) {
                    const phase = (p * 2.2 + r * 0.333) % 1;
                    const rad = isEntry ? (110 * (1 - phase) + 12) : (18 + phase * 115);
                    tCtx.strokeStyle = r === 0 ? '#ffffff' : (r === 1 ? pal.primary : pal.secondary);
                    tCtx.globalAlpha = Math.sin(phase * Math.PI) * pWin * 0.85;
                    tCtx.lineWidth = 2.6;
                    tCtx.beginPath(); tCtx.ellipse(0, 22, rad, rad * 0.28, 0, 0, Math.PI * 2); tCtx.stroke();
                }
                if (isEntry && p < 0.55) {
                    // Hyperspace vertical warp streaks
                    tCtx.strokeStyle = pal.primary; tCtx.lineWidth = 2.0; tCtx.globalAlpha = pWin * 0.75;
                    tCtx.beginPath();
                    for (let k = -3; k <= 3; k++) {
                        const sx = k * 17;
                        tCtx.moveTo(sx, -240); tCtx.lineTo(sx * 0.45, 18);
                    }
                    tCtx.stroke();
                }
                tCtx.restore();
            }
        } else {
            const burstP = isEntry ? (p - 0.44) / 0.56 : (p - 0.38) / 0.62;
            drawShockRing(burstP, 175, 56, pal.primary, 4.2);
            drawShockRing(burstP - 0.09, 138, 44, pal.secondary, 2.6);
            drawBurstShards(burstP, 155, pal.primary, pal.secondary, true);
            if (burstP > 0 && burstP < 0.24) {
                const fl = Math.sin((burstP / 0.24) * Math.PI);
                RS.biomes.stampGlow(0, 6, 118 * fl, 52 * fl, 'fx_hw_fl', 'rgba(255,255,255,0.94)', colorWithAlpha(pal.primary, 0.35), tCtx);
            }
        }
    }

    tCtx.restore();
}

// =========================================================================
// PICKUPS & 2.5D VOLUMETRIC HAZARDS
// =========================================================================
function renderHighTexturePickup(pk, W, H, roadCurve, now) {
    const gfx = RS.state.globalSettings.graphics;
    const zSafe = Math.max(0.55, pk.z), px = projectX(pk.lane, zSafe, W, H, roadCurve), roadY = projectY(zSafe, 0, H);
    const s = getRigidPerspectiveScale(zSafe, W, H, 'pickup'), r = 6.0 * s;
    const mainCol = pk.type === 'nitro' ? '#fbbf24' : (pk.type === 'emp' ? '#38bdf8' : '#10b981');
    if (gfx.legacyModels) {
        ctx.save(); ctx.translate(px, roadY - r * 1.4); ctx.rotate(pk.spin);
        ctx.fillStyle = mainCol; ctx.strokeStyle = '#ffffff'; ctx.lineWidth = Math.max(1.1, 1.4 * s);
        ctx.fillRect(-r, -r, r * 2, r * 2); ctx.strokeRect(-r, -r, r * 2, r * 2); ctx.fillStyle = '#ffffff'; ctx.fillRect(-r * 0.35, -r * 0.35, r * 0.7, r * 0.7);
        ctx.restore(); return;
    }
    const py = roadY - r * 1.45 + (gfx.transitions ? Math.sin(now * 0.0065 + pk.spin) * 1.6 * s : 0);
    const coreCol = pk.type === 'nitro' ? '#fef08a' : (pk.type === 'emp' ? '#e0f2fe' : '#a7f3d0');
    const darkCol = pk.type === 'nitro' ? '#78350f' : (pk.type === 'emp' ? '#0c4a6e' : '#064e3b');
    const hiDet = gfx.preset === 'high' || gfx.preset === 'ultra' || gfx.reflections;
    ctx.fillStyle = 'rgba(0,0,0,0.52)'; ctx.beginPath(); ctx.ellipse(px, roadY + 1.2 * s, r * 0.92, r * 0.26, 0, 0, Math.PI * 2); ctx.fill();
    ctx.save(); ctx.translate(px, py);
    if (gfx.bloom) {
        ctx.fillStyle = colorWithAlpha(mainCol, 0.24);
        ctx.beginPath(); ctx.arc(0, 0, r * 1.65, 0, Math.PI * 2); ctx.fill();
    }
    if (hiDet) {
        ctx.save(); ctx.rotate(-pk.spin * 0.65); ctx.strokeStyle = colorWithAlpha(mainCol, 0.53); ctx.lineWidth = Math.max(0.9, 1.05 * s);
        const ro = r * 1.14; ctx.strokeRect(-ro, -ro, ro * 2, ro * 2); ctx.restore();
    }
    ctx.rotate(pk.spin);
    ctx.fillStyle = mainCol; ctx.strokeStyle = '#ffffff'; ctx.lineWidth = Math.max(1.1, 1.4 * s);
    ctx.fillRect(-r, -r, r * 2, r * 2); ctx.strokeRect(-r, -r, r * 2, r * 2);
    ctx.fillStyle = darkCol; ctx.fillRect(-r * 0.66, -r * 0.66, r * 1.32, r * 1.32);
    ctx.strokeStyle = coreCol; ctx.lineWidth = Math.max(0.8, 0.95 * s); ctx.strokeRect(-r * 0.66, -r * 0.66, r * 1.32, r * 1.32);
    ctx.fillStyle = '#ffffff'; ctx.fillRect(-r * 0.35, -r * 0.35, r * 0.70, r * 0.70);
    ctx.restore();
}

function renderLegacyHazardModel(hz, bx, by, s, boxW, boxH, primaryCol) {
    const x1 = bx - boxW * 0.5, y2 = by, y1 = y2 - boxH, cid = hz.cls.id;
    if (cid === 0) {
        ctx.fillStyle = '#05070b'; ctx.fillRect(x1 + 1 * s, y2 - 6 * s, 4 * s, 6 * s); ctx.fillRect(x1 + boxW - 5 * s, y2 - 6 * s, 4 * s, 6 * s);
        ctx.fillStyle = '#111827'; ctx.strokeStyle = primaryCol; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.moveTo(x1 + 2 * s, y2 - 3 * s); ctx.lineTo(x1 + 3 * s, y1 + boxH * 0.36); ctx.quadraticCurveTo(bx, y1 - 3 * s, x1 + boxW - 3 * s, y1 + boxH * 0.36); ctx.lineTo(x1 + boxW - 2 * s, y2 - 3 * s); ctx.closePath(); ctx.fill(); ctx.stroke();
        ctx.fillStyle = primaryCol; ctx.fillRect(x1 + 3 * s, y1 + boxH * 0.48, boxW - 6 * s, boxH * 0.40); ctx.fillStyle = '#ff1e42'; ctx.fillRect(x1 + 4 * s, y2 - 7 * s, 5 * s, 3 * s); ctx.fillRect(x1 + boxW - 9 * s, y2 - 7 * s, 5 * s, 3 * s);
    } else if (cid === 1) {
        ctx.fillStyle = '#05070b'; ctx.fillRect(x1, y2 - 7 * s, 5 * s, 7 * s); ctx.fillRect(x1 + boxW - 5 * s, y2 - 7 * s, 5 * s, 7 * s);
        ctx.fillStyle = hz.cls.roof; ctx.strokeStyle = primaryCol; ctx.lineWidth = 1.6; ctx.beginPath(); ctx.moveTo(x1 + 1 * s, y2 - 2 * s); ctx.lineTo(x1 + 1 * s, y1 + 3 * s); ctx.lineTo(x1 + 4 * s, y1); ctx.lineTo(x1 + boxW - 4 * s, y1); ctx.lineTo(x1 + boxW - 1 * s, y1 + 3 * s); ctx.lineTo(x1 + boxW - 1 * s, y2 - 2 * s); ctx.closePath(); ctx.fill(); ctx.stroke();
        ctx.fillStyle = primaryCol; ctx.fillRect(x1 + 3 * s, y1 + boxH * 0.22, boxW - 6 * s, boxH * 0.62); ctx.fillStyle = '#09101d'; ctx.fillRect(x1 + 4 * s, y1 + boxH * 0.26, boxW - 8 * s, boxH * 0.22); ctx.fillStyle = '#ff1e42'; ctx.fillRect(x1 + 3 * s, y2 - 6 * s, 6 * s, 3 * s); ctx.fillRect(x1 + boxW - 9 * s, y2 - 6 * s, 6 * s, 3 * s);
    } else if (cid === 2) {
        ctx.fillStyle = '#05070b'; ctx.fillRect(x1, y2 - 6 * s, 4.5 * s, 6 * s); ctx.fillRect(x1 + boxW - 4.5 * s, y2 - 6 * s, 4.5 * s, 6 * s);
        ctx.fillStyle = hz.cls.roof; ctx.strokeStyle = primaryCol; ctx.lineWidth = 1.6; ctx.beginPath(); ctx.moveTo(bx, y1); ctx.quadraticCurveTo(x1 + 4 * s, y1 + 2 * s, x1 + 2 * s, y1 + boxH * 0.36); ctx.lineTo(x1, y2 - 2 * s); ctx.lineTo(x1 + boxW, y2 - 2 * s); ctx.lineTo(x1 + boxW - 2 * s, y1 + boxH * 0.36); ctx.quadraticCurveTo(x1 + boxW - 4 * s, y1 + 2 * s, bx, y1); ctx.closePath(); ctx.fill(); ctx.stroke();
        ctx.fillStyle = '#7dd3fc'; ctx.beginPath(); ctx.moveTo(bx, y1 + 5 * s); ctx.lineTo(x1 + 5 * s, y1 + boxH * 0.44); ctx.lineTo(x1 + boxW - 5 * s, y1 + boxH * 0.44); ctx.closePath(); ctx.fill(); ctx.fillStyle = '#ff1e42'; ctx.fillRect(x1 + 3.5 * s, y2 - 7.5 * s, 7 * s, 3 * s); ctx.fillRect(x1 + boxW - 10.5 * s, y2 - 7.5 * s, 7 * s, 3 * s);
    } else if (cid === 3) {
        ctx.fillStyle = '#05070b'; ctx.fillRect(bx - 3 * s, y2 - 9 * s, 6 * s, 9 * s); ctx.fillStyle = hz.cls.roof; ctx.strokeStyle = primaryCol; ctx.lineWidth = 1.6; ctx.beginPath(); ctx.moveTo(bx - 6 * s, y2 - 3 * s); ctx.lineTo(bx - 7 * s, y1 + boxH * 0.44); ctx.lineTo(bx, y1 + 2 * s); ctx.lineTo(bx + 7 * s, y1 + boxH * 0.44); ctx.lineTo(bx + 6 * s, y2 - 3 * s); ctx.closePath(); ctx.fill(); ctx.stroke(); ctx.fillStyle = '#f8fafc'; ctx.beginPath(); ctx.arc(bx, y1 + 6 * s, 4.2 * s, 0, Math.PI * 2); ctx.fill(); ctx.fillStyle = '#ff1e42'; ctx.fillRect(bx - 3 * s, y2 - 8 * s, 6 * s, 3 * s);
    } else if (cid === 4) {
        ctx.fillStyle = '#0f172a'; ctx.strokeStyle = primaryCol; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.arc(bx, y1 + 4.5 * s, 4.2 * s, 0, Math.PI * 2); ctx.fill(); ctx.stroke(); ctx.fillStyle = primaryCol; ctx.fillRect(bx - 5 * s, y1 + 9.5 * s, 10 * s, 9.5 * s); ctx.strokeStyle = '#e2e8f0'; ctx.lineWidth = 1.8; ctx.beginPath(); ctx.moveTo(bx - 2.5 * s, y1 + 19 * s); ctx.lineTo(bx - 3.5 * s, y2); ctx.moveTo(bx + 2.5 * s, y1 + 19 * s); ctx.lineTo(bx + 3.5 * s, y2); ctx.stroke();
    } else if (cid === 5) {
        ctx.fillStyle = hz.cls.roof; ctx.strokeStyle = primaryCol; ctx.lineWidth = 1.5; ctx.fillRect(x1 + 4 * s, y1 + 9 * s, boxW - 8 * s, 9 * s); ctx.strokeRect(x1 + 4 * s, y1 + 9 * s, boxW - 8 * s, 9 * s); ctx.fillStyle = primaryCol; ctx.fillRect(x1 + 4 * s, y1 + 18 * s, 3 * s, 7 * s); ctx.fillRect(x1 + boxW - 7 * s, y1 + 18 * s, 3 * s, 7 * s);
    } else if (cid === 6) {
        ctx.fillStyle = '#05070c'; ctx.strokeStyle = primaryCol; ctx.lineWidth = 1.6; ctx.beginPath(); ctx.ellipse(bx, y2 - 6 * s, boxW * 0.45, 5 * s, 0, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    } else {
        ctx.fillStyle = hz.cls.roof; ctx.strokeStyle = primaryCol; ctx.lineWidth = 1.5; ctx.fillRect(x1, y2 - 11 * s, boxW, 9 * s); ctx.strokeRect(x1, y2 - 11 * s, boxW, 9 * s);
    }
}

function renderHighTextureDistinctHazard(hz, zSafe, W, H, roadCurve, dynamicWorldColor, isCosmic250, cosmicHue, now) {
    const gs = RS.state.gameState, gfx = RS.state.globalSettings.graphics;
    const bx = projectX(hz.lane, zSafe, W, H, roadCurve), by = projectY(zSafe, 0, H);
    const cid = hz.cls.id, s = getRigidPerspectiveScale(zSafe, W, H, cid);
    const dims = gfx.legacyModels ? { w: 25, h: 23 } : (REAL_LIFE_HAZARD_DIMS[cid] || { w: 24, h: 21 });
    const boxW = dims.w * s, boxH = dims.h * s, x1 = bx - boxW * 0.5, y2 = by, y1 = y2 - boxH;
    const tierCol = hz.rFinal >= 0.85 ? '#ef4444' : (hz.rFinal >= 0.65 ? '#f97316' : (hz.rFinal >= 0.35 ? '#f59e0b' : dynamicWorldColor));

    // Perspective viewing angle for true 2.5D side-wall extrusion!
    // lane < egoLaneX -> viewAngle < 0 -> right flank (+x) visible receding toward center (+extX, -extY)
    // lane > egoLaneX -> viewAngle > 0 -> left flank (-x) visible receding toward center (-extX, -extY)
    const viewAngle = Math.max(-1.0, Math.min(1.0, (hz.lane - gs.egoLaneX) * 0.46));

    // Grounded 2.5D shadow stretching slightly along viewing depth
    ctx.fillStyle = 'rgba(0,0,0,0.62)';
    ctx.beginPath();
    ctx.ellipse(bx - viewAngle * 3.5 * s, y2 + 1.8 * s, boxW * (0.50 + Math.abs(viewAngle) * 0.14), 3.2 * s, 0, 0, Math.PI * 2);
    ctx.fill();

    if (gfx.legacyModels) {
        renderLegacyHazardModel(hz, bx, by, s * 0.84, boxW, boxH, isCosmic250 ? `hsl(${(cosmicHue + cid * 45) % 360},90%,58%)` : hz.cls.color);
    } else {
        const highDetail = gfx.preset === 'high' || gfx.preset === 'ultra' || gfx.reflections, ms = s * 0.84, pal = hz.palette || {};
        ctx.save(); ctx.translate(bx, y2); ctx.scale(ms, ms);

        // Helper for mathematically true 2.5D box extrusion (side wall + roof deck painted BEFORE rear face!)
        const draw25DExtrude = (hw, hBot, hTop, depth, sideCol, roofCol, trimCol, drawSideDetail) => {
            const extX = -viewAngle * depth;
            const extY = -depth * 0.44;
            const fHw = hw * 0.88;
            const fTop = hTop * 0.90 + extY;
            const fBot = hBot * 0.90 + extY;

            // 1. 3D Roof Deck (always slightly visible above rear)
            ctx.fillStyle = roofCol; ctx.strokeStyle = trimCol; ctx.lineWidth = 1.1;
            ctx.beginPath();
            ctx.moveTo(-hw, hTop);
            ctx.lineTo(hw, hTop);
            ctx.lineTo(fHw + extX, fTop);
            ctx.lineTo(-fHw + extX, fTop);
            ctx.closePath();
            ctx.fill(); ctx.stroke();

            // 2. Visible Lateral 3D Flank Wall (right wall if hazard on left; left wall if hazard on right)
            if (Math.abs(viewAngle) > 0.10) {
                const sgn = viewAngle < 0 ? 1 : -1;
                const rx = sgn * hw;
                const fx = sgn * fHw + extX;
                // Side front wheel peeking out under the flank
                ctx.fillStyle = '#04060a';
                ctx.beginPath();
                ctx.ellipse(rx + (fx - rx) * 0.72, hBot + (fBot - hBot) * 0.72 + 1.5, 2.4, 3.0, 0, 0, Math.PI * 2);
                ctx.fill();

                ctx.fillStyle = sideCol; ctx.strokeStyle = trimCol; ctx.lineWidth = 1.25;
                ctx.beginPath();
                ctx.moveTo(rx, hBot);
                ctx.lineTo(rx, hTop);
                ctx.lineTo(fx, fTop);
                ctx.lineTo(fx, fBot);
                ctx.closePath();
                ctx.fill(); ctx.stroke();

                if (drawSideDetail) drawSideDetail(rx, fx, hTop, hBot, fTop, fBot);
            }
        };

        if (cid === 0) {
            // 2.5D AUTO-RICKSHAW
            draw25DExtrude(9.6, -2.5, -21.5, 11, pal.bodyBot, pal.roof, pal.trim, (rx, fx, hTop, hBot, fTop, fBot) => {
                // Side yellow/cyan band & passenger side cutout
                const mBot = hBot + (hTop - hBot) * 0.56, fmBot = fBot + (fTop - fBot) * 0.56;
                ctx.fillStyle = pal.bodyTop;
                ctx.beginPath();
                ctx.moveTo(rx, hBot - 1); ctx.lineTo(rx, mBot); ctx.lineTo(fx, fmBot); ctx.lineTo(fx, fBot - 1); ctx.closePath(); ctx.fill();
                ctx.fillStyle = '#090d16';
                ctx.beginPath();
                ctx.moveTo(rx + (fx - rx) * 0.18, mBot - 0.5);
                ctx.lineTo(rx + (fx - rx) * 0.18, hTop + 3.2);
                ctx.lineTo(rx + (fx - rx) * 0.72, fTop + 3.2);
                ctx.lineTo(rx + (fx - rx) * 0.72, fmBot - 0.5);
                ctx.closePath(); ctx.fill();
            });
            ctx.fillStyle = '#05070b'; ctx.fillRect(-10.5, -6, 3.2, 6); ctx.fillRect(7.3, -6, 3.2, 6); ctx.fillRect(-1.8, -5, 3.6, 5.5);
            ctx.fillStyle = pal.bodyBot; ctx.strokeStyle = pal.trim; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.roundRect(-10, -14.5, 20, 12.5, 2); ctx.fill(); ctx.stroke();
            ctx.fillStyle = pal.bodyTop; ctx.fillRect(-9.2, -14, 18.4, 5.5);
            ctx.fillStyle = pal.roof; ctx.strokeStyle = '#fde047'; ctx.lineWidth = 1.4; ctx.beginPath(); ctx.moveTo(-10, -14); ctx.lineTo(-8.8, -21.5); ctx.quadraticCurveTo(0, -26, 8.8, -21.5); ctx.lineTo(10, -14); ctx.closePath(); ctx.fill(); ctx.stroke();
            ctx.fillStyle = pal.glass; ctx.strokeStyle = '#0f172a'; ctx.lineWidth = 1; ctx.beginPath(); ctx.roundRect(-7.6, -20.8, 15.2, 6.2, 1.5); ctx.fill(); ctx.stroke();
            ctx.beginPath(); ctx.moveTo(0, -20.8); ctx.lineTo(0, -14.6); ctx.stroke(); ctx.fillStyle = '#ffffff'; ctx.beginPath(); ctx.arc(0, -8.5, 2.2, 0, Math.PI * 2); ctx.fill();
            ctx.fillStyle = '#ff1e42'; ctx.fillRect(-8.5, -9, 3, 2.2); ctx.fillRect(5.5, -9, 3, 2.2);
        } else if (cid === 1) {
            if (hz.subType === 'bus') {
                // 2.5D CITY BUS WITH EXTRUDED SIDE PASSENGER WINDOWS & ROOF AC
                draw25DExtrude(15.2, -2.5, -32.2, 18, pal.bot, pal.top, pal.trim, (rx, fx, hTop, hBot, fTop, fBot) => {
                    // Glowing row of side windows
                    ctx.fillStyle = '#38bdf8';
                    for (let w = 0; w < 3; w++) {
                        const t0 = 0.12 + w * 0.28, t1 = t0 + 0.21;
                        const x0 = rx + (fx - rx) * t0, x1 = rx + (fx - rx) * t1;
                        const yT0 = hTop + (fTop - hTop) * t0 + 4.5, yT1 = hTop + (fTop - hTop) * t1 + 4.5;
                        const yB0 = hTop + (fTop - hTop) * t0 + 13.5, yB1 = hTop + (fTop - hTop) * t1 + 13.5;
                        ctx.beginPath(); ctx.moveTo(x0, yT0); ctx.lineTo(x1, yT1); ctx.lineTo(x1, yB1); ctx.lineTo(x0, yB0); ctx.closePath(); ctx.fill();
                    }
                    // Side livery stripe
                    ctx.strokeStyle = pal.stripe; ctx.lineWidth = 2.0;
                    ctx.beginPath(); ctx.moveTo(rx, hBot - 9); ctx.lineTo(fx, fBot - 8); ctx.stroke();
                });
                ctx.fillStyle = '#05070b'; ctx.fillRect(-15.5, -7, 4.2, 7); ctx.fillRect(11.3, -7, 4.2, 7);
                ctx.fillStyle = pal.body; ctx.strokeStyle = pal.trim; ctx.lineWidth = 1.7; ctx.beginPath(); ctx.roundRect(-15.5, -32.5, 31, 30.5, 3.5); ctx.fill(); ctx.stroke();
                if (highDetail) { ctx.fillStyle = pal.top; ctx.fillRect(-14.5, -31.5, 29, 6); }
                ctx.fillStyle = '#050811'; ctx.fillRect(-11.5, -30.5, 23, 3.5); ctx.fillStyle = '#fde047'; ctx.fillRect(-8.5, -29.4, 17, 1.4);
                ctx.fillStyle = '#38bdf8'; ctx.beginPath(); ctx.roundRect(-13.5, -26, 27, 10.5, 2); ctx.fill();
                if (highDetail) { ctx.fillStyle = '#e0f2fe'; ctx.fillRect(-12.5, -25.2, 25, 2.2); }
                ctx.fillStyle = pal.stripe; ctx.fillRect(-14.8, -14, 29.6, 2.5); ctx.fillStyle = '#090d16'; ctx.fillRect(-8.5, -10, 17, 5);
                ctx.fillStyle = '#ff1e42'; ctx.fillRect(-13.8, -9, 4.2, 2.8); ctx.fillRect(9.6, -9, 4.2, 2.8); ctx.fillStyle = '#fbbf24'; ctx.fillRect(-13.8, -5.5, 3, 2); ctx.fillRect(10.8, -5.5, 3, 2);
            } else {
                // 2.5D CARGO TRUCK WITH EXTRUDED CONTAINER WALL & SAFETY STRIP
                draw25DExtrude(16.2, -3.5, -34.0, 20, pal.cargo, pal.cab, pal.trim, (rx, fx, hTop, hBot, fTop, fBot) => {
                    // Corrugated cargo ribs
                    ctx.strokeStyle = 'rgba(0,0,0,0.34)'; ctx.lineWidth = 1.0;
                    ctx.beginPath();
                    for (let r = 1; r <= 4; r++) {
                        const t = r / 5;
                        const x = rx + (fx - rx) * t;
                        ctx.moveTo(x, hTop + (fTop - hTop) * t + 1);
                        ctx.lineTo(x, hBot + (fBot - hBot) * t - 2);
                    }
                    ctx.stroke();
                    // Reflective hazard stripe along container base
                    ctx.strokeStyle = pal.trim; ctx.lineWidth = 1.8;
                    ctx.beginPath(); ctx.moveTo(rx, hBot - 5.5); ctx.lineTo(fx, fBot - 5.0); ctx.stroke();
                });
                ctx.fillStyle = '#05070b'; ctx.fillRect(-16, -7.5, 4.5, 7.5); ctx.fillRect(11.5, -7.5, 4.5, 7.5);
                ctx.fillStyle = pal.cargo; ctx.strokeStyle = pal.trim; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.roundRect(-16.5, -34, 33, 19, 2); ctx.fill(); ctx.stroke();
                ctx.fillStyle = '#fde047'; [-10, -5, 0, 5, 10].forEach(lx => ctx.fillRect(lx - 1.1, -33, 2.2, 1.8));
                ctx.fillStyle = pal.cab; ctx.strokeStyle = pal.trim; ctx.lineWidth = 1.6; ctx.beginPath(); ctx.roundRect(-14, -26, 28, 24, 3); ctx.fill(); ctx.stroke();
                ctx.fillStyle = '#7dd3fc'; ctx.fillRect(-12, -23.5, 11, 7); ctx.fillRect(1, -23.5, 11, 7);
                ctx.fillStyle = '#0f172a'; ctx.strokeStyle = '#f8fafc'; ctx.lineWidth = 1.3; ctx.beginPath(); ctx.roundRect(-8, -14.5, 16, 9.5, 1.5); ctx.fill(); ctx.stroke();
                for (let g = -5; g <= 5; g += 2.5) { ctx.beginPath(); ctx.moveTo(g, -14); ctx.lineTo(g, -5.5); ctx.stroke(); }
                ctx.fillStyle = '#ff1e42'; ctx.fillRect(-13, -11.5, 3.8, 3.2); ctx.fillRect(9.2, -11.5, 3.8, 3.2);
            }
        } else if (cid === 2) {
            // 2.5D TRAFFIC SEDAN / SPORTS CAR WITH EXTRUDED SIDE FENDER & SIDE GLASS
            const extX = -viewAngle * 13, extY = -5.6;
            // 3D Roof Deck
            ctx.fillStyle = pal.top; ctx.strokeStyle = pal.trim; ctx.lineWidth = 1.1;
            ctx.beginPath();
            ctx.moveTo(-8, -21.5); ctx.lineTo(8, -21.5);
            ctx.lineTo(6.6 + extX * 0.85, -21.5 + extY); ctx.lineTo(-6.6 + extX * 0.85, -21.5 + extY);
            ctx.closePath(); ctx.fill(); ctx.stroke();

            // 3D Side Fender & Cabin Side Window
            if (Math.abs(viewAngle) > 0.10) {
                const sgn = viewAngle < 0 ? 1 : -1;
                const rx = sgn * 12.6, fx = sgn * 10.6 + extX;
                const rTopX = sgn * 8.0, fTopX = sgn * 6.6 + extX * 0.85;
                // Front wheel peeking under side fender
                ctx.fillStyle = '#05070b';
                ctx.beginPath(); ctx.ellipse(rx + (fx - rx) * 0.72, -2.5 + extY * 0.72, 2.3, 2.9, 0, 0, Math.PI * 2); ctx.fill();
                // Lower side body panel
                ctx.fillStyle = pal.bot; ctx.strokeStyle = pal.trim; ctx.lineWidth = 1.2;
                ctx.beginPath();
                ctx.moveTo(rx, -2.4); ctx.lineTo(rx - sgn * 0.6, -13.2);
                ctx.lineTo(fx - sgn * 0.4, -12.6 + extY); ctx.lineTo(fx, -2.8 + extY);
                ctx.closePath(); ctx.fill(); ctx.stroke();
                // Side cabin glass
                ctx.fillStyle = pal.canopy;
                ctx.beginPath();
                ctx.moveTo(rx - sgn * 0.8, -13.2); ctx.lineTo(rTopX, -21.0);
                ctx.lineTo(fTopX, -21.0 + extY); ctx.lineTo(fx - sgn * 0.6, -12.6 + extY);
                ctx.closePath(); ctx.fill();
            }

            ctx.fillStyle = '#05070b'; ctx.beginPath(); ctx.roundRect(-14, -6.5, 4, 6.5, 1.5); ctx.roundRect(10, -6.5, 4, 6.5, 1.5); ctx.fill();
            ctx.fillStyle = pal.top; ctx.strokeStyle = pal.trim; ctx.lineWidth = 1.7; ctx.beginPath(); ctx.moveTo(-13, -2); ctx.quadraticCurveTo(-14.5, -8.5, -12, -13.5); ctx.lineTo(-8, -21.5); ctx.quadraticCurveTo(0, -23.5, 8, -21.5); ctx.lineTo(12, -13.5); ctx.quadraticCurveTo(14.5, -8.5, 13, -2); ctx.closePath(); ctx.fill(); ctx.stroke();
            ctx.fillStyle = pal.bot; ctx.fillRect(-12.2, -11, 24.4, 8); ctx.fillStyle = pal.canopy; ctx.beginPath(); ctx.moveTo(-6.8, -20); ctx.quadraticCurveTo(0, -21.4, 6.8, -20); ctx.lineTo(9.4, -13.2); ctx.quadraticCurveTo(0, -12, -9.4, -13.2); ctx.closePath(); ctx.fill();
            ctx.fillStyle = '#05070c'; ctx.beginPath(); ctx.roundRect(-11, -7.2, 22, 4.8, 2); ctx.fill(); ctx.fillStyle = '#ff1e42'; ctx.fillRect(-10.2, -6.5, 6.2, 2.5); ctx.fillRect(4, -6.5, 6.2, 2.5); ctx.fillStyle = pal.trim; ctx.fillRect(-2.4, -6, 4.8, 1.6);
        } else if (cid === 3) {
            // 2.5D SUPERBIKE / TWO-WHEELER WITH PERSPECTIVE SIDE FAIRING
            if (Math.abs(viewAngle) > 0.14) {
                const extX = -viewAngle * 7.5;
                ctx.fillStyle = '#05070b';
                ctx.beginPath(); ctx.ellipse(extX * 0.8, -4.5, 2.4, 4.0, 0, 0, Math.PI * 2); ctx.fill();
                ctx.fillStyle = pal.main; ctx.strokeStyle = pal.trim; ctx.lineWidth = 1.1;
                ctx.beginPath(); ctx.moveTo(0, -14); ctx.lineTo(extX, -15.5); ctx.lineTo(extX * 0.85, -7.5); ctx.lineTo(0, -6); ctx.closePath(); ctx.fill(); ctx.stroke();
            }
            ctx.fillStyle = '#05070b'; ctx.strokeStyle = '#475569'; ctx.lineWidth = 1; ctx.beginPath(); ctx.roundRect(-2.8, -10, 5.6, 10, 2); ctx.fill(); ctx.stroke();
            ctx.fillStyle = '#0f172a'; ctx.fillRect(-6.8, -15, 3, 7); ctx.fillRect(3.8, -15, 3, 7); ctx.fillStyle = pal.main; ctx.strokeStyle = pal.trim; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.moveTo(0, -4.5); ctx.lineTo(-6.2, -13.5); ctx.lineTo(-4.4, -20.5); ctx.lineTo(4.4, -20.5); ctx.lineTo(6.2, -13.5); ctx.closePath(); ctx.fill(); ctx.stroke();
            ctx.strokeStyle = '#e2e8f0'; ctx.lineWidth = 1.6; ctx.beginPath(); ctx.moveTo(-8.5, -18.5); ctx.lineTo(8.5, -18.5); ctx.stroke(); ctx.fillStyle = '#0f172a'; ctx.strokeStyle = pal.trim; ctx.lineWidth = 1.3; ctx.beginPath(); ctx.arc(0, -22.5, 4.2, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
            ctx.fillStyle = pal.visor; ctx.fillRect(-2.8, -23.4, 5.6, 2.2); ctx.fillStyle = '#ff1e42'; ctx.fillRect(-4.2, -13.5, 2.6, 2.2); ctx.fillRect(1.6, -13.5, 2.6, 2.2);
        } else if (cid === 4) {
            const runCycle = now * 0.015 + (hz.phase || 0), swing = Math.sin(runCycle), bob = Math.abs(Math.cos(runCycle)) * 1.6; ctx.translate(0, -bob);
            const ll = swing > 0 ? swing * 4.0 : swing * 1.2, rl = swing < 0 ? -swing * 4.0 : -swing * 1.2;
            ctx.lineCap = 'round'; ctx.lineWidth = 2.8; ctx.strokeStyle = '#e2e8f0'; ctx.beginPath(); ctx.moveTo(-2.5, -10); ctx.lineTo(-3.0, -2.2 - ll); ctx.moveTo(2.5, -10); ctx.lineTo(3.0, -2.2 - rl); ctx.stroke();
            ctx.fillStyle = pal.trim; ctx.beginPath(); ctx.arc(-3.0, -1.6 - ll, 1.7, 0, Math.PI * 2); ctx.arc(3.0, -1.6 - rl, 1.7, 0, Math.PI * 2); ctx.fill();
            const laY = -13 + swing * 3.0, raY = -13 - swing * 3.0; ctx.strokeStyle = pal.top; ctx.lineWidth = 2.4; ctx.beginPath(); ctx.moveTo(-4.4, -18.5); ctx.lineTo(-7.0, laY); ctx.moveTo(4.4, -18.5); ctx.lineTo(7.0, raY); ctx.stroke();
            ctx.fillStyle = pal.skin; ctx.beginPath(); ctx.arc(-7.0, laY, 1.3, 0, Math.PI * 2); ctx.arc(7.0, raY, 1.3, 0, Math.PI * 2); ctx.fill();
            ctx.fillStyle = pal.top; ctx.strokeStyle = pal.trim; ctx.lineWidth = 1.3;
            if (hz.subType === 'girl') { ctx.beginPath(); ctx.moveTo(-4.2, -19.5); ctx.lineTo(4.2, -19.5); ctx.lineTo(3.5, -13); ctx.lineTo(-3.5, -13); ctx.closePath(); ctx.fill(); ctx.stroke(); ctx.fillStyle = pal.trim; ctx.beginPath(); ctx.moveTo(-3.8, -13.2); ctx.lineTo(3.8, -13.2); ctx.lineTo(5.8, -8.8); ctx.lineTo(-5.8, -8.8); ctx.closePath(); ctx.fill(); }
            else { ctx.beginPath(); ctx.roundRect(-4.8, -19.5, 9.6, 9.8, 2); ctx.fill(); ctx.stroke(); ctx.fillStyle = pal.trim; ctx.fillRect(-4.2, -16.2, 8.4, 1.8); }
            ctx.fillStyle = pal.skin; ctx.beginPath(); ctx.arc(0, -23.5, 3.8, 0, Math.PI * 2); ctx.fill(); ctx.fillStyle = pal.hair;
            if (hz.subType === 'girl') { ctx.beginPath(); ctx.ellipse(3.5 + swing * 0.9, -23.8, 3.0, 1.6, 0.35, 0, Math.PI * 2); ctx.fill(); ctx.beginPath(); ctx.arc(0, -24.6, 3.9, Math.PI * 0.95, Math.PI * 0.05, false); ctx.fill(); }
            else { ctx.beginPath(); ctx.arc(0, -24.8, 4.0, Math.PI, 0, false); ctx.lineTo(3.2, -27.6); ctx.lineTo(0, -26.5); ctx.lineTo(-3.2, -27.6); ctx.closePath(); ctx.fill(); }
            ctx.fillStyle = '#0f172a'; ctx.fillRect(-1.8, -23.8, 1.1, 1.3); ctx.fillRect(0.7, -23.8, 1.1, 1.3);
        } else if (cid === 5) {
            const runCycle = now * 0.020 + (hz.phase || 0), stride = Math.sin(runCycle), bounce = Math.abs(Math.cos(runCycle)) * 1.4; ctx.translate(0, -bounce);
            const tailSway = Math.sin(runCycle * 1.6) * 4.2; ctx.strokeStyle = pal.coat; ctx.lineCap = 'round'; ctx.lineWidth = hz.subType === 'cat' ? 2.2 : 2.8; ctx.beginPath(); ctx.moveTo(0, -15.5); ctx.quadraticCurveTo(tailSway * 0.6, -20, tailSway, -23.2); ctx.stroke();
            ctx.fillStyle = pal.dark; ctx.strokeStyle = pal.outline; ctx.lineWidth = 1.0; ctx.beginPath(); ctx.ellipse(0, -13.2, 6.8, 4.2, 0, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
            const hl = stride < 0 ? -stride * 3.6 : 0, hr = stride > 0 ? stride * 3.6 : 0; ctx.strokeStyle = pal.dark; ctx.lineWidth = 2.6; ctx.beginPath(); ctx.moveTo(-6.2, -11.5); ctx.lineTo(-6.6, -3.2 - hl); ctx.moveTo(6.2, -11.5); ctx.lineTo(6.6, -3.2 - hr); ctx.stroke();
            ctx.fillStyle = pal.coat; ctx.strokeStyle = pal.outline; ctx.lineWidth = 1.2; ctx.beginPath(); ctx.ellipse(0, -9.8, 5.8, 4.6, 0, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
            ctx.fillStyle = pal.belly; ctx.beginPath(); ctx.ellipse(0, -9.2, 3.4, 3.0, 0, 0, Math.PI * 2); ctx.fill();
            const fl = stride > 0 ? stride * 3.8 : 0, fr = stride < 0 ? -stride * 3.8 : 0; ctx.strokeStyle = pal.coat; ctx.lineWidth = 2.7; ctx.beginPath(); ctx.moveTo(-3.1, -8.0); ctx.lineTo(-3.2, -1.0 - fl); ctx.moveTo(3.1, -8.0); ctx.lineTo(3.2, -1.0 - fr); ctx.stroke();
            if (hz.subType === 'dog') {
                ctx.strokeStyle = pal.collar; ctx.lineWidth = 2.1; ctx.beginPath(); ctx.moveTo(-4.4, -12.6); ctx.quadraticCurveTo(0, -11.0, 4.4, -12.6); ctx.stroke();
                ctx.fillStyle = pal.dark; ctx.beginPath(); ctx.ellipse(-4.8, -16.8 + stride * 0.6, 2.0, 3.6, 0.32, 0, Math.PI * 2); ctx.ellipse(4.8, -16.8 - stride * 0.6, 2.0, 3.6, -0.32, 0, Math.PI * 2); ctx.fill();
                ctx.fillStyle = pal.coat; ctx.strokeStyle = pal.outline; ctx.lineWidth = 1.1; ctx.beginPath(); ctx.arc(0, -16.5, 4.6, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
                ctx.fillStyle = pal.belly; ctx.beginPath(); ctx.ellipse(0, -14.8, 2.6, 2.0, 0, 0, Math.PI * 2); ctx.fill(); ctx.fillStyle = '#090d16'; ctx.beginPath(); ctx.arc(0, -15.4, 1.2, 0, Math.PI * 2); ctx.fill();
                ctx.fillStyle = '#ffffff'; ctx.beginPath(); ctx.arc(-1.8, -17.5, 1.05, 0, Math.PI * 2); ctx.arc(1.8, -17.5, 1.05, 0, Math.PI * 2); ctx.fill(); ctx.fillStyle = '#090d16'; ctx.beginPath(); ctx.arc(-1.8, -17.5, 0.5, 0, Math.PI * 2); ctx.arc(1.8, -17.5, 0.5, 0, Math.PI * 2); ctx.fill();
            } else {
                ctx.fillStyle = pal.coat; ctx.strokeStyle = pal.outline; ctx.lineWidth = 1.1; ctx.beginPath(); ctx.moveTo(-4.4, -17.8); ctx.lineTo(-5.4, -22.6); ctx.lineTo(-1.4, -19.8); ctx.moveTo(4.4, -17.8); ctx.lineTo(5.4, -22.6); ctx.lineTo(1.4, -19.8); ctx.closePath(); ctx.fill(); ctx.stroke();
                ctx.fillStyle = '#f472b6'; ctx.beginPath(); ctx.moveTo(-3.9, -18.2); ctx.lineTo(-4.6, -21.4); ctx.lineTo(-2.0, -19.5); ctx.moveTo(3.9, -18.2); ctx.lineTo(4.6, -21.4); ctx.lineTo(2.0, -19.5); ctx.closePath(); ctx.fill();
                ctx.fillStyle = pal.coat; ctx.beginPath(); ctx.arc(0, -16.4, 4.3, 0, Math.PI * 2); ctx.fill(); ctx.stroke(); ctx.fillStyle = pal.eye; ctx.beginPath(); ctx.ellipse(-1.8, -17.0, 1.15, 0.85, -0.18, 0, Math.PI * 2); ctx.ellipse(1.8, -17.0, 1.15, 0.85, 0.18, 0, Math.PI * 2); ctx.fill(); ctx.fillStyle = '#fb7185'; ctx.beginPath(); ctx.arc(0, -15.2, 0.85, 0, Math.PI * 2); ctx.fill();
            }
        } else if (cid === 6) {
            ctx.fillStyle = '#334155'; ctx.strokeStyle = '#cbd5e1'; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.moveTo(-12.5, -5); ctx.lineTo(-9, -9.8); ctx.lineTo(-2, -11); ctx.lineTo(6.5, -10.2); ctx.lineTo(12.5, -6); ctx.lineTo(10, -1.2); ctx.lineTo(1.5, -0.4); ctx.lineTo(-8.5, -1); ctx.closePath(); ctx.fill(); ctx.stroke();
            ctx.fillStyle = '#020617'; ctx.beginPath(); ctx.ellipse(0, -5.2, 9.2, 3.4, 0, 0, Math.PI * 2); ctx.fill(); ctx.fillStyle = '#38bdf8'; ctx.beginPath(); ctx.ellipse(-1, -4.8, 5.5, 1.5, 0, 0, Math.PI * 2); ctx.fill(); ctx.fillStyle = '#f97316'; ctx.fillRect(-11.5, -11.5, 3.2, 2.2); ctx.fillRect(8.3, -11.5, 3.2, 2.2);
        } else {
            const isY = hz.variantIdx === 0; ctx.fillStyle = isY ? '#090d16' : '#334155'; ctx.strokeStyle = isY ? '#fde047' : '#cbd5e1'; ctx.lineWidth = 1.5;
            ctx.beginPath(); ctx.moveTo(-15.5, -1.2); ctx.quadraticCurveTo(-14, -9.8, -11, -9.8); ctx.lineTo(11, -9.8); ctx.quadraticCurveTo(14, -9.8, 15.5, -1.2); ctx.closePath(); ctx.fill(); ctx.stroke();
            ctx.fillStyle = isY ? '#facc15' : '#ffffff'; for (let c = -2; c <= 2; c++) { const sx = c * 5.2; ctx.beginPath(); ctx.moveTo(sx - 1.8, -1.8); ctx.lineTo(sx - 0.2, -9.0); ctx.lineTo(sx + 2.2, -9.0); ctx.lineTo(sx + 0.6, -1.8); ctx.closePath(); ctx.fill(); }
            ctx.fillStyle = '#ef4444'; ctx.fillRect(-13.5, -4.5, 2.5, 1.8); ctx.fillRect(11, -4.5, 2.5, 1.8);
        }
        ctx.restore();
    }

    if (gfx.hudBoxes) {
        ctx.strokeStyle = tierCol; ctx.lineWidth = hz.rFinal >= 0.65 ? 1.8 : 1.2; ctx.strokeRect(x1 - 2, y1 - 2, boxW + 4, boxH + 4);
        if (hz.z < 34) {
            const label = `${hz.cls.name} ${hz.z.toFixed(1)}m | DGI ${Number(hz.dgi || 0).toFixed(2)}`, ew = label.length * 6.0 + 8;
            ctx.fillStyle = 'rgba(9,11,16,0.88)'; ctx.fillRect(bx - ew * 0.5, y1 - 17, ew, 13);
            ctx.fillStyle = tierCol; ctx.fillText(label, bx - ew * 0.5 + 4, y1 - 7);
        }
    }
}

// =========================================================================
// 2.5D VOLUMETRIC HYPER-ROADSTER CHASSIS (100% PARITY: MAIN GAME & GARAGE)
// =========================================================================
function drawRoadsterVehicle(tCtx, carCenterX, rearY, halfW, carH, hoodLeadX, cust, isBoosting, isBraking, now, allowBloom, rollRad = 0, isGarageMode = false) {
    const gs = RS.state.gameState, gfx = RS.state.globalSettings.graphics;
    const animNow = gfx.transitions ? now : 12000;
    const u = Math.max(0.4, halfW / 54), L_HW = 54, L_CH = 52;
    const lHoodX = Math.max(-6.5, Math.min(6.5, hoodLeadX / u));
    const skin = cust.nitroSkin || 'standard', chroma = getSkinChromaPalette(skin, cust, animNow);
    const borderGlowCol = chroma.primaryGlow, secGlowCol = chroma.secondaryGlow, tertGlowCol = chroma.tertiaryGlow || secGlowCol;
    const primary = cust.bodyPrimary || '#1e293b', boostCol = cust.boostColor || '#fbbf24', voidHue = (animNow * 0.16) % 360;

    const ringPulse = 1.0 + Math.sin(animNow * (isBoosting ? 0.018 : 0.007)) * (isBoosting ? 0.15 : 0.075);
    const ringR = L_HW * (isBoosting ? 1.64 : 1.38) * ringPulse;
    const ringRY = Math.max(7.5, L_HW * (isBoosting ? 0.28 : 0.235)) * ringPulse;
    const ringPrimaryCol = chroma.isAllInOne ? chroma.empPrimary : boostCol;
    const ringSecCol = chroma.isAllInOne ? secGlowCol : borderGlowCol;

    tCtx.save();
    tCtx.translate(carCenterX, rearY);
    tCtx.scale(u, u);

    if (!isGarageMode && gs.running && gs.slowMoTimer > 0 && gfx.transitions) {
        const pProg = 1 - (gs.slowMoTimer / 0.42), pR = L_HW * (1.2 + pProg * 1.45);
        tCtx.save(); tCtx.globalAlpha = Math.max(0, 1 - pProg) * 0.85; tCtx.strokeStyle = '#00f5d4'; tCtx.lineWidth = 3.0 * (1 - pProg * 0.5);
        tCtx.beginPath(); tCtx.ellipse(0, -L_CH * 0.35, pR, pR * 0.38, 0, 0, Math.PI * 2); tCtx.stroke(); tCtx.restore();
    }

    const ugR = Math.max(10, L_HW * (isBoosting ? 1.68 : 1.40));
    const ug = tCtx.createRadialGradient(0, 3, 3, 0, 3, ugR);
    ug.addColorStop(0, chroma.underglow);
    ug.addColorStop(0.65, colorWithAlpha(isBoosting ? ringPrimaryCol : ringSecCol, isBoosting ? 0.28 : 0.15));
    ug.addColorStop(1, 'transparent');
    tCtx.fillStyle = ug;
    tCtx.beginPath(); tCtx.ellipse(0, 3, ugR, Math.max(9, L_HW * (isBoosting ? 0.29 : 0.24)), 0, 0, Math.PI * 2); tCtx.fill();

    if (gfx.reflections) {
        tCtx.save();
        tCtx.globalAlpha = isBraking ? 0.36 : (isBoosting ? 0.42 : 0.22);
        tCtx.fillStyle = isBraking ? '#ff1e42' : (isBoosting ? ringPrimaryCol : chroma.tailColor);
        tCtx.beginPath(); tCtx.ellipse(-L_HW * 0.46, 6, 15, 4.5, 0, 0, Math.PI * 2); tCtx.ellipse(L_HW * 0.46, 6, 15, 4.5, 0, 0, Math.PI * 2); tCtx.fill();
        tCtx.restore();
    }

    tCtx.save();
    tCtx.globalAlpha = isBoosting ? 0.94 : 0.72;
    tCtx.beginPath(); tCtx.ellipse(0, 3, ringR, ringRY, 0, 0, Math.PI * 2);
    strokeNeon(tCtx, ringPrimaryCol, isBoosting ? 2.6 : 1.9, allowBloom);

    if (isBoosting) {
        tCtx.strokeStyle = chroma.isAllInOne ? tertGlowCol : '#ffffff'; tCtx.globalAlpha = 0.62; tCtx.lineWidth = 1.6;
        tCtx.beginPath(); tCtx.ellipse(0, 3, ringR * 1.15, ringRY * 1.15, 0, 0, Math.PI * 2); tCtx.stroke();
    }
    const arcSpeed = isBoosting ? 0.015 : 0.0065, arcStart1 = animNow * arcSpeed, arcStart2 = -animNow * (arcSpeed * 0.85) + Math.PI;
    tCtx.strokeStyle = chroma.isAllInOne ? secGlowCol : '#ffffff'; tCtx.globalAlpha = isBoosting ? 0.88 : 0.64; tCtx.lineWidth = isBoosting ? 2.1 : 1.5;
    tCtx.beginPath(); tCtx.ellipse(0, 3, ringR * 0.85, ringRY * 0.85, 0, arcStart1, arcStart1 + 2.05); tCtx.stroke();
    tCtx.strokeStyle = chroma.isAllInOne ? tertGlowCol : ringSecCol; tCtx.globalAlpha = isBoosting ? 0.82 : 0.55; tCtx.lineWidth = isBoosting ? 1.8 : 1.3;
    tCtx.beginPath(); tCtx.ellipse(0, 3, ringR * 0.68, ringRY * 0.68, 0, arcStart2, arcStart2 + 2.25); tCtx.stroke();
    const nodeCount = isBoosting ? 4 : 2;
    for (let n = 0; n < nodeCount; n++) {
        const na = arcStart1 * 1.15 + (n / nodeCount) * Math.PI * 2;
        tCtx.fillStyle = n % 2 === 0 ? '#ffffff' : ringPrimaryCol; tCtx.globalAlpha = isBoosting ? 0.95 : 0.78;
        tCtx.beginPath(); tCtx.arc(Math.cos(na) * ringR, 3 + Math.sin(na) * ringRY, isBoosting ? 2.6 : 1.9, 0, Math.PI * 2); tCtx.fill();
    }
    tCtx.restore();

    tCtx.fillStyle = 'rgba(0,0,0,0.82)';
    tCtx.beginPath(); tCtx.ellipse(0, 3.5, L_HW * 1.00, 6.5, 0, 0, Math.PI * 2); tCtx.fill();

    const vibActive = isBoosting && gfx.shake && (isGarageMode || !gs.paused);
    const vibX = vibActive ? (Math.sin(now * 0.135) * 2.2 + Math.cos(now * 0.188) * 1.35) : 0;
    const vibY = vibActive ? (Math.sin(now * 0.028) * 2.0 + Math.cos(now * 0.148) * 1.45) : 0;
    const vibRoll = vibActive ? (Math.sin(now * 0.095) * 0.020) : 0;

    tCtx.save();
    tCtx.translate(vibX, vibY);
    tCtx.rotate((rollRad * 0.45) + vibRoll);

    const diffuserBotY = 0, fasciaTopY = -L_CH * 0.34, shoulderY = -L_CH * 0.56, roofTopY = -L_CH;
    const shoulderHalfW = L_HW * 0.96, roofHalfW = L_HW * 0.56, hoodHalfW = L_HW * 0.44;
    const bankShift = Math.max(-1, Math.min(1, rollRad * 6.5));

    const hlX = lHoodX - hoodHalfW + 4.5;
    const hrX = lHoodX + hoodHalfW - 4.5;
    const hlY = roofTopY + 3.2;
    const beamLen = isGarageMode ? (isBoosting ? 46 : 40) : (isBoosting ? 66 : 54);
    const beamFarY = roofTopY - beamLen;
    const beamAimX = lHoodX * 2.2;
    const beamTint = chroma.isAllInOne ? chroma.primaryGlow : (cust.empColor || cust.bodySecondary || '#38bdf8');
    const sheenBoost = gfx.reflections ? 1.22 : 1.0;

    tCtx.save();
    const beamGrad = tCtx.createLinearGradient(lHoodX, hlY, lHoodX + beamAimX, beamFarY);
    beamGrad.addColorStop(0, colorWithAlpha('#ffffff', Math.min(0.62, (isBoosting ? 0.46 : 0.36) * sheenBoost)));
    beamGrad.addColorStop(0.26, colorWithAlpha(beamTint, Math.min(0.42, (isBoosting ? 0.28 : 0.20) * sheenBoost)));
    beamGrad.addColorStop(0.68, colorWithAlpha(beamTint, (isBoosting ? 0.09 : 0.06) * sheenBoost));
    beamGrad.addColorStop(1, 'transparent');
    tCtx.fillStyle = beamGrad;
    tCtx.beginPath();
    tCtx.moveTo(hlX - 3.0, hlY); tCtx.lineTo(hlX - 13 + beamAimX, beamFarY); tCtx.lineTo(hlX + 7 + beamAimX, beamFarY); tCtx.lineTo(hlX + 3.4, hlY); tCtx.closePath();
    tCtx.moveTo(hrX - 3.4, hlY); tCtx.lineTo(hrX - 7 + beamAimX, beamFarY); tCtx.lineTo(hrX + 13 + beamAimX, beamFarY); tCtx.lineTo(hrX + 3.0, hlY); tCtx.closePath();
    tCtx.fill();

    const coreGrad = tCtx.createLinearGradient(lHoodX, hlY, lHoodX + beamAimX * 0.68, roofTopY - beamLen * 0.68);
    coreGrad.addColorStop(0, 'rgba(255,255,255,0.72)');
    coreGrad.addColorStop(0.38, colorWithAlpha(beamTint, 0.25));
    coreGrad.addColorStop(1, 'transparent');
    tCtx.fillStyle = coreGrad;
    tCtx.beginPath();
    tCtx.moveTo(hlX - 1.5, hlY); tCtx.lineTo(hlX - 4.5 + beamAimX * 0.68, roofTopY - beamLen * 0.68); tCtx.lineTo(hlX + 2.8 + beamAimX * 0.68, roofTopY - beamLen * 0.68); tCtx.lineTo(hlX + 1.6, hlY); tCtx.closePath();
    tCtx.moveTo(hrX - 1.6, hlY); tCtx.lineTo(hrX - 2.8 + beamAimX * 0.68, roofTopY - beamLen * 0.68); tCtx.lineTo(hrX + 4.5 + beamAimX * 0.68, roofTopY - beamLen * 0.68); tCtx.lineTo(hrX + 1.5, hlY); tCtx.closePath();
    tCtx.fill();
    tCtx.restore();

    // 2.5D Deep Wide Performance Tires + Glowing Trim Rims
    const tireW = Math.max(10, L_HW * 0.27), tireH = Math.max(14, L_CH * 0.38);
    tCtx.fillStyle = '#030508'; tCtx.strokeStyle = chroma.isAllInOne ? borderGlowCol : colorWithAlpha(borderGlowCol, 0.62); tCtx.lineWidth = 1.4;
    tCtx.beginPath(); tCtx.roundRect(-L_HW - 3, diffuserBotY - tireH + 3.5, tireW, tireH, 3.2); tCtx.roundRect(L_HW - tireW + 3, diffuserBotY - tireH + 3.5, tireW, tireH, 3.2); tCtx.fill(); tCtx.stroke();
    tCtx.strokeStyle = 'rgba(255,255,255,0.14)'; tCtx.lineWidth = 1;
    tCtx.beginPath();
    for (let tr = 0; tr < 3; tr++) {
        const ty = diffuserBotY - tireH + 7 + tr * 3.5;
        tCtx.moveTo(-L_HW - 1.5, ty); tCtx.lineTo(-L_HW + tireW - 5, ty);
        tCtx.moveTo(L_HW - tireW + 5, ty); tCtx.lineTo(L_HW + 1.5, ty);
    }
    tCtx.stroke();

    // 2.5D Dynamic Sculpted Side Aero Flanks (reveal depth as the car banks left/right!)
    if (Math.abs(bankShift) > 0.08) {
        const sgn = bankShift > 0 ? -1 : 1;
        const flankW = Math.abs(bankShift) * 6.5;
        tCtx.fillStyle = '#070b14';
        tCtx.strokeStyle = borderGlowCol;
        tCtx.lineWidth = 1.2;
        tCtx.beginPath();
        tCtx.moveTo(sgn * (L_HW - 1), diffuserBotY - 4);
        tCtx.lineTo(sgn * (L_HW + flankW), fasciaTopY + 1);
        tCtx.lineTo(sgn * (shoulderHalfW + flankW * 0.75), shoulderY - 2);
        tCtx.lineTo(sgn * shoulderHalfW, shoulderY);
        tCtx.closePath();
        tCtx.fill(); tCtx.stroke();
    }

    // 2.5D Sculpted Aero Body with metallic sheen
    const bodyGrad = tCtx.createLinearGradient(-L_HW * 0.5, roofTopY, L_HW * 0.5, diffuserBotY);
    if (chroma.isAllInOne) { bodyGrad.addColorStop(0, '#0a0f1c'); bodyGrad.addColorStop(0.32, chroma.bodyTint); bodyGrad.addColorStop(0.66, chroma.bodyMidTint); bodyGrad.addColorStop(1, '#070a12'); }
    else { bodyGrad.addColorStop(0, primary); bodyGrad.addColorStop(0.45, chroma.bodyTint); bodyGrad.addColorStop(1, '#080c15'); }
    tCtx.fillStyle = bodyGrad;
    tCtx.beginPath();
    tCtx.moveTo(-L_HW + 2, diffuserBotY - 3);
    tCtx.quadraticCurveTo(-L_HW - 4.5, fasciaTopY + 4, -shoulderHalfW, shoulderY);
    tCtx.quadraticCurveTo(lHoodX * 0.5 - roofHalfW * 1.12, roofTopY + L_CH * 0.18, lHoodX - hoodHalfW, roofTopY + 3);
    tCtx.quadraticCurveTo(lHoodX, roofTopY - 3.5, lHoodX + hoodHalfW, roofTopY + 3);
    tCtx.quadraticCurveTo(lHoodX * 0.5 + roofHalfW * 1.12, roofTopY + L_CH * 0.18, shoulderHalfW, shoulderY);
    tCtx.quadraticCurveTo(L_HW + 4.5, fasciaTopY + 4, L_HW - 2, diffuserBotY - 3);
    tCtx.closePath();
    tCtx.fill();
    strokeNeon(tCtx, borderGlowCol, chroma.isAllInOne ? 2.3 : 2.15, allowBloom);

    // 2.5D Sculpted Haunch Highlights & Rear Engine Deck Louvers
    tCtx.fillStyle = 'rgba(255,255,255,0.12)';
    tCtx.beginPath();
    tCtx.moveTo(-shoulderHalfW * 0.88, shoulderY + 1);
    tCtx.quadraticCurveTo(-L_HW * 0.72, fasciaTopY - 3, -L_HW * 0.44, fasciaTopY - 1);
    tCtx.lineTo(-L_HW * 0.36, fasciaTopY - 4);
    tCtx.quadraticCurveTo(-shoulderHalfW * 0.62, shoulderY - 3, -shoulderHalfW * 0.74, shoulderY + 1);
    tCtx.closePath();
    tCtx.moveTo(shoulderHalfW * 0.88, shoulderY + 1);
    tCtx.quadraticCurveTo(L_HW * 0.72, fasciaTopY - 3, L_HW * 0.44, fasciaTopY - 1);
    tCtx.lineTo(L_HW * 0.36, fasciaTopY - 4);
    tCtx.quadraticCurveTo(shoulderHalfW * 0.62, shoulderY - 3, shoulderHalfW * 0.74, shoulderY + 1);
    tCtx.closePath();
    tCtx.fill();

    // Glowing Rear Engine Louvers (2.5D depth deck between canopy and spoiler)
    tCtx.strokeStyle = colorWithAlpha(borderGlowCol, 0.58); tCtx.lineWidth = 1.2;
    tCtx.beginPath();
    for (let lv = 0; lv < 3; lv++) {
        const ly = shoulderY + 3.5 + lv * 3.0;
        const lw = roofHalfW * (0.58 - lv * 0.05);
        tCtx.moveTo(-lw, ly); tCtx.lineTo(lw, ly);
    }
    tCtx.stroke();

    tCtx.save();
    tCtx.fillStyle = '#ffffff'; tCtx.strokeStyle = beamTint; tCtx.lineWidth = 1.1;
    tCtx.beginPath();
    tCtx.moveTo(lHoodX - hoodHalfW + 0.8, roofTopY + 4.2); tCtx.lineTo(lHoodX - hoodHalfW + 8.5, roofTopY + 1.5); tCtx.lineTo(lHoodX - hoodHalfW + 7.2, roofTopY + 4.8); tCtx.closePath();
    tCtx.moveTo(lHoodX + hoodHalfW - 0.8, roofTopY + 4.2); tCtx.lineTo(lHoodX + hoodHalfW - 8.5, roofTopY + 1.5); tCtx.lineTo(lHoodX + hoodHalfW - 7.2, roofTopY + 4.8); tCtx.closePath();
    tCtx.fill(); tCtx.stroke();
    tCtx.restore();

    if (skin === 'void_chroma') {
        tCtx.strokeStyle = secGlowCol; tCtx.lineWidth = 1.4;
        tCtx.beginPath();
        tCtx.moveTo(-shoulderHalfW * 0.88, shoulderY + 1); tCtx.lineTo(lHoodX * 0.5 - roofHalfW * 0.72, roofTopY + 10);
        tCtx.moveTo(shoulderHalfW * 0.88, shoulderY + 1); tCtx.lineTo(lHoodX * 0.5 + roofHalfW * 0.72, roofTopY + 10);
        tCtx.stroke();
    } else if (skin === 'aether_helix') {
        tCtx.strokeStyle = secGlowCol; tCtx.lineWidth = 1.35;
        tCtx.beginPath(); tCtx.moveTo(-shoulderHalfW * 0.88, shoulderY + 1); tCtx.lineTo(lHoodX * 0.5 - roofHalfW * 0.72, roofTopY + 10); tCtx.moveTo(shoulderHalfW * 0.88, shoulderY + 1); tCtx.lineTo(lHoodX * 0.5 + roofHalfW * 0.72, roofTopY + 10); tCtx.stroke();
    } else if (skin === 'solar_crown') {
        tCtx.strokeStyle = '#fef08a'; tCtx.lineWidth = 1.35;
        tCtx.beginPath(); tCtx.moveTo(-L_HW * 0.74, fasciaTopY - 2); tCtx.lineTo(0, shoulderY - 3); tCtx.lineTo(L_HW * 0.74, fasciaTopY - 2); tCtx.stroke();
    } else if (skin === 'chrono_arc') {
        tCtx.strokeStyle = secGlowCol; tCtx.lineWidth = 1.3; const px = Math.sin(animNow * 0.007) * 3;
        tCtx.beginPath(); tCtx.moveTo(-shoulderHalfW * 0.72, shoulderY + 2); tCtx.lineTo(-L_HW * 0.35 + px, fasciaTopY - 1); tCtx.moveTo(shoulderHalfW * 0.72, shoulderY + 2); tCtx.lineTo(L_HW * 0.35 - px, fasciaTopY - 1); tCtx.stroke();
    } else {
        tCtx.save(); tCtx.globalAlpha = 0.24 + Math.abs(Math.sin(animNow * 0.003)) * 0.32; tCtx.strokeStyle = secGlowCol; tCtx.lineWidth = 1.2;
        tCtx.beginPath(); tCtx.moveTo(-shoulderHalfW * 0.78, shoulderY + 2); tCtx.lineTo(lHoodX * 0.35, roofTopY + L_CH * 0.26); tCtx.lineTo(shoulderHalfW * 0.78, shoulderY + 2); tCtx.stroke(); tCtx.restore();
    }

    tCtx.fillStyle = primary; tCtx.strokeStyle = borderGlowCol; tCtx.lineWidth = 1.25;
    const mirrorY = shoulderY - L_CH * 0.16, mCX = lHoodX * 0.45;
    tCtx.beginPath();
    tCtx.moveTo(mCX - roofHalfW * 1.10, mirrorY); tCtx.lineTo(mCX - roofHalfW * 1.28, mirrorY - 2); tCtx.lineTo(mCX - roofHalfW * 1.18, mirrorY + 3); tCtx.closePath();
    tCtx.moveTo(mCX + roofHalfW * 1.10, mirrorY); tCtx.lineTo(mCX + roofHalfW * 1.28, mirrorY - 2); tCtx.lineTo(mCX + roofHalfW * 1.18, mirrorY + 3); tCtx.closePath();
    tCtx.fill(); tCtx.stroke();

    // 2.5D Curved Bubble Canopy Dome + Specular Glass Glint
    const glassGrad = tCtx.createLinearGradient(0, roofTopY + 2, 0, shoulderY + 4);
    glassGrad.addColorStop(0, chroma.canopyTop); glassGrad.addColorStop(0.55, chroma.canopyMid); glassGrad.addColorStop(1, '#060911');
    tCtx.fillStyle = glassGrad; tCtx.strokeStyle = chroma.isAllInOne ? secGlowCol : colorWithAlpha(borderGlowCol, 0.67); tCtx.lineWidth = 1.35;
    tCtx.beginPath();
    tCtx.moveTo(lHoodX - hoodHalfW * 0.82, roofTopY + 4); tCtx.quadraticCurveTo(lHoodX, roofTopY + 1, lHoodX + hoodHalfW * 0.82, roofTopY + 4);
    tCtx.lineTo(roofHalfW * 0.76, shoulderY + 2); tCtx.quadraticCurveTo(0, shoulderY + 5, -roofHalfW * 0.76, shoulderY + 2); tCtx.closePath(); tCtx.fill(); tCtx.stroke();

    tCtx.strokeStyle = 'rgba(255,255,255,0.44)'; tCtx.lineWidth = 1.2;
    tCtx.beginPath(); tCtx.moveTo(lHoodX * 0.55 - roofHalfW * 0.66, roofTopY + L_CH * 0.17); tCtx.quadraticCurveTo(lHoodX * 0.55, roofTopY + L_CH * 0.13, lHoodX * 0.55 + roofHalfW * 0.66, roofTopY + L_CH * 0.17); tCtx.stroke();

    tCtx.strokeStyle = chroma.isAllInOne ? borderGlowCol : colorWithAlpha(borderGlowCol, 0.73); tCtx.lineWidth = 1.3;
    tCtx.beginPath(); tCtx.moveTo(-shoulderHalfW + 2, shoulderY); tCtx.quadraticCurveTo(-L_HW * 0.68, fasciaTopY - 4, -L_HW * 0.42, fasciaTopY); tCtx.moveTo(shoulderHalfW - 2, shoulderY); tCtx.quadraticCurveTo(L_HW * 0.68, fasciaTopY - 4, L_HW * 0.42, fasciaTopY); tCtx.stroke();

    // 2.5D Elevated Dual-Pylon GT Rear Wing with Side Endplates!
    const wingLift = isBraking ? 6.5 : (isBoosting ? 5.0 : 1.5), wingY = fasciaTopY - 3.5 - wingLift, wingW = shoulderHalfW * 0.96;
    // Vertical pylon struts connecting deck to wing
    tCtx.fillStyle = '#090e1a'; tCtx.strokeStyle = colorWithAlpha(borderGlowCol, 0.75); tCtx.lineWidth = 1.1;
    tCtx.fillRect(-wingW * 0.38, wingY + 3, 3.6, fasciaTopY - wingY - 2);
    tCtx.fillRect(wingW * 0.38 - 3.6, wingY + 3, 3.6, fasciaTopY - wingY - 2);
    // Main wing blade
    tCtx.fillStyle = '#070b14'; tCtx.strokeStyle = borderGlowCol; tCtx.lineWidth = 1.65;
    tCtx.beginPath(); tCtx.moveTo(-wingW, wingY + 2); tCtx.quadraticCurveTo(0, wingY - 2.5, wingW, wingY + 2); tCtx.lineTo(wingW - 3, wingY + 5.8); tCtx.quadraticCurveTo(0, wingY + 2.2, -wingW + 3, wingY + 5.8); tCtx.closePath(); tCtx.fill(); tCtx.stroke();
    // 3D Wing Side Endplates
    tCtx.fillStyle = primary; tCtx.strokeStyle = borderGlowCol; tCtx.lineWidth = 1.25;
    tCtx.beginPath();
    tCtx.roundRect(-wingW - 2.5, wingY - 1, 4.2, 8.8, 1.2);
    tCtx.roundRect(wingW - 1.7, wingY - 1, 4.2, 8.8, 1.2);
    tCtx.fill(); tCtx.stroke();

    // Recessed 3D Rear Fascia & Diffuser
    const fasciaW = L_HW * 0.90, fasciaH = Math.max(10, diffuserBotY - fasciaTopY - 3);
    tCtx.fillStyle = '#05070e'; tCtx.strokeStyle = chroma.isAllInOne ? secGlowCol : '#1e293b'; tCtx.lineWidth = 1.25;
    tCtx.beginPath(); tCtx.roundRect(-fasciaW, fasciaTopY, fasciaW * 2, fasciaH, 4); tCtx.fill(); tCtx.stroke();

    const tailCol = isBraking ? '#ff1e42' : chroma.tailColor, bladeW = fasciaW * 0.42, bladeY = fasciaTopY + 2;
    if (allowBloom) {
        tCtx.fillStyle = colorWithAlpha(tailCol, isBraking ? 0.36 : 0.24);
        tCtx.beginPath(); tCtx.roundRect(-fasciaW + 1, bladeY - 2.2, bladeW + 4, 8, 3); tCtx.roundRect(fasciaW - bladeW - 5, bladeY - 2.2, bladeW + 4, 8, 3); tCtx.fill();
    }
    tCtx.fillStyle = tailCol;
    tCtx.beginPath(); tCtx.roundRect(-fasciaW + 3, bladeY, bladeW, 3.5, 2); tCtx.roundRect(fasciaW - bladeW - 3, bladeY, bladeW, 3.5, 2); tCtx.roundRect(-4, bladeY + 0.5, 8, 2.5, 1); tCtx.fill();

    const diffY = diffuserBotY - 8;
    tCtx.strokeStyle = chroma.isAllInOne ? borderGlowCol : colorWithAlpha(borderGlowCol, 0.53); tCtx.lineWidth = 1.25;
    tCtx.beginPath(); [-0.55, -0.25, 0.25, 0.55].forEach(r => { const sx = fasciaW * r; tCtx.moveTo(sx, diffY); tCtx.lineTo(sx, diffuserBotY - 2); }); tCtx.stroke();

    const leftNozX = -fasciaW * 0.36, rightNozX = fasciaW * 0.36;
    tCtx.fillStyle = '#090d16'; tCtx.strokeStyle = isBoosting ? (chroma.isAllInOne ? borderGlowCol : boostCol) : borderGlowCol; tCtx.lineWidth = 1.45;
    tCtx.beginPath(); tCtx.roundRect(leftNozX - 6, diffY + 1, 12, 4.5, 2); tCtx.roundRect(rightNozX - 6, diffY + 1, 12, 4.5, 2); tCtx.roundRect(-8, diffY + 1, 16, 5, 2); tCtx.fill(); tCtx.stroke();

    if (!isBoosting) {
        tCtx.save(); tCtx.globalAlpha = 0.65 + Math.sin(animNow * 0.03) * 0.25; tCtx.fillStyle = ringPrimaryCol;
        tCtx.beginPath(); tCtx.ellipse(leftNozX, diffY + 3.5, 3.5, 1.4, 0, 0, Math.PI * 2); tCtx.ellipse(rightNozX, diffY + 3.5, 3.5, 1.4, 0, 0, Math.PI * 2); tCtx.ellipse(0, diffY + 3.6, 5.0, 1.6, 0, 0, Math.PI * 2); tCtx.fill(); tCtx.restore();
    } else {
        const pulse = Math.sin(animNow * 0.042);
        const flameLen = 20 + pulse * 4.2 + (vibActive ? Math.sin(now * 0.19) * 3.0 : 0);

        if (skin === 'void_chroma') {
            const c1 = `hsl(${voidHue},100%,60%)`, c2 = `hsl(${(voidHue + 95) % 360},100%,64%)`, c3 = `hsl(${(voidHue + 205) % 360},100%,66%)`, c4 = `hsl(${(voidHue + 300) % 360},100%,72%)`;
            for (let r = 0; r < 3; r++) {
                const prog = (animNow * 0.0048 + r * 0.333) % 1, ry = diffuserBotY + 3 + prog * flameLen * 1.65, rx = (9 + prog * 16) * (1 - prog * 0.25);
                tCtx.save(); tCtx.globalAlpha = (1 - prog) * 0.85; tCtx.strokeStyle = `hsl(${(voidHue + r * 110) % 360},100%,66%)`; tCtx.lineWidth = 2.2 - prog * 1.1;
                tCtx.beginPath(); tCtx.ellipse(0, ry, rx, rx * 0.26, 0, 0, Math.PI * 2); tCtx.stroke(); tCtx.restore();
            }
            for (let side = -1; side <= 1; side += 2) {
                const nx = side < 0 ? leftNozX : rightNozX, gOut = tCtx.createLinearGradient(nx, diffuserBotY - 2, nx, diffuserBotY + flameLen * 1.38);
                gOut.addColorStop(0, '#ffffff'); gOut.addColorStop(0.28, side < 0 ? c1 : c3); gOut.addColorStop(0.70, c2); gOut.addColorStop(1, 'transparent');
                tCtx.fillStyle = gOut; const sway = Math.sin(animNow * 0.032 + side) * 3.0;
                tCtx.beginPath(); tCtx.moveTo(nx - 6, diffuserBotY - 2); tCtx.quadraticCurveTo(nx - 2 + sway, diffuserBotY + flameLen * 0.65, nx + sway * 1.4, diffuserBotY + flameLen * 1.35); tCtx.quadraticCurveTo(nx + 4 + sway, diffuserBotY + flameLen * 0.65, nx + 6, diffuserBotY - 2); tCtx.closePath(); tCtx.fill();
            }
            const gMid = tCtx.createLinearGradient(0, diffuserBotY - 2, 0, diffuserBotY + flameLen * 1.85);
            gMid.addColorStop(0, '#ffffff'); gMid.addColorStop(0.20, c4); gMid.addColorStop(0.55, c1); gMid.addColorStop(0.85, c3); gMid.addColorStop(1, 'transparent');
            tCtx.fillStyle = gMid;
            tCtx.beginPath(); tCtx.moveTo(-11, diffuserBotY - 2); tCtx.quadraticCurveTo(-12.5, diffuserBotY + flameLen * 0.55, 0, diffuserBotY + flameLen * 1.85); tCtx.quadraticCurveTo(12.5, diffuserBotY + flameLen * 0.55, 11, diffuserBotY - 2); tCtx.closePath(); tCtx.fill();
            tCtx.fillStyle = '#ffffff'; tCtx.beginPath(); tCtx.moveTo(-5, diffuserBotY - 2); tCtx.lineTo(0, diffuserBotY + flameLen * 1.22); tCtx.lineTo(5, diffuserBotY - 2); tCtx.closePath(); tCtx.fill();
            for (let d = 0; d < 4; d++) {
                const dy = diffuserBotY + 4 + d * (flameLen * 0.34), dw = 7.2 - d * 1.35;
                tCtx.fillStyle = d === 0 ? '#ffffff' : `hsl(${(voidHue + d * 80) % 360},100%,74%)`;
                tCtx.beginPath(); tCtx.moveTo(0, dy - 3.2); tCtx.lineTo(dw, dy); tCtx.lineTo(0, dy + 4.5); tCtx.lineTo(-dw, dy); tCtx.closePath(); tCtx.fill();
            }
            tCtx.save(); tCtx.translate(0, diffuserBotY + 3);
            tCtx.fillStyle = '#03000a'; tCtx.beginPath(); tCtx.ellipse(0, 0, 6.8, 3.0, 0, 0, Math.PI * 2); tCtx.fill();
            for (let arc = 0; arc < 2; arc++) { const a0 = animNow * 0.014 + arc * Math.PI; tCtx.strokeStyle = arc === 0 ? c1 : c2; tCtx.lineWidth = 2.0; tCtx.beginPath(); tCtx.ellipse(0, 0, 10, 4.1, 0, a0, a0 + 2.1); tCtx.stroke(); }
            tCtx.restore();
            tCtx.strokeStyle = '#ffffff'; tCtx.lineWidth = 1.35;
            for (let w = -1; w <= 1; w += 2) {
                tCtx.beginPath(); tCtx.moveTo(w * 9, diffuserBotY); tCtx.lineTo(w * 13 + Math.sin(animNow * 0.055 + w * 3) * 6, diffuserBotY + flameLen * 0.48); tCtx.lineTo(w * 5 + Math.cos(animNow * 0.048 + w * 5) * 7, diffuserBotY + flameLen * 1.08); tCtx.stroke();
            }
            for (let sp = 0; sp < 6; sp++) {
                const p = (animNow * 0.0052 + sp * 0.166) % 1, sx = Math.sin(sp * 2.4 + animNow * 0.01) * (5 + p * 15), sy = diffuserBotY + 3 + p * flameLen * 1.7;
                tCtx.fillStyle = `hsl(${(voidHue + sp * 60) % 360},100%,76%)`; tCtx.fillRect(sx - 1.5, sy - 1.5, 3 * (1 - p * 0.5), 5 * (1 - p * 0.4));
            }
        } else if (skin === 'aether_helix') {
            for (const nx of [leftNozX, rightNozX]) {
                for (let strand = 0; strand < 2; strand++) {
                    tCtx.strokeStyle = strand === 0 ? borderGlowCol : secGlowCol; tCtx.lineWidth = 2.3; tCtx.beginPath();
                    for (let t = 0; t <= 1; t += 0.14) { const y = diffuserBotY - 1 + t * flameLen * 1.42, x = nx + Math.sin(animNow * 0.030 + t * 9.5 + strand * Math.PI) * (5.0 * (1 - t * 0.42)); if (t === 0) tCtx.moveTo(x, y); else tCtx.lineTo(x, y); }
                    tCtx.stroke();
                }
            }
            const gA = tCtx.createLinearGradient(0, diffuserBotY - 2, 0, diffuserBotY + flameLen * 1.55);
            gA.addColorStop(0, '#ffffff'); gA.addColorStop(0.35, borderGlowCol); gA.addColorStop(0.75, secGlowCol); gA.addColorStop(1, 'transparent');
            tCtx.fillStyle = gA; tCtx.beginPath(); tCtx.moveTo(-7.5, diffuserBotY - 2); tCtx.lineTo(0, diffuserBotY + flameLen * 1.58); tCtx.lineTo(7.5, diffuserBotY - 2); tCtx.closePath(); tCtx.fill();
            tCtx.fillStyle = '#ffffff'; tCtx.beginPath(); tCtx.moveTo(-3.4, diffuserBotY - 2); tCtx.lineTo(0, diffuserBotY + flameLen * 1.05); tCtx.lineTo(3.4, diffuserBotY - 2); tCtx.closePath(); tCtx.fill();
            for (let c = 0; c < 5; c++) { const p = (animNow * 0.0046 + c * 0.2) % 1, cxp = Math.cos(c * 2.1 + animNow * 0.012) * (9 + p * 8), cyp = diffuserBotY + 3 + p * flameLen * 1.45, sz = 3.0 * (1 - p * 0.5); tCtx.fillStyle = c % 2 === 0 ? '#e0f2fe' : secGlowCol; tCtx.beginPath(); tCtx.moveTo(cxp, cyp - sz); tCtx.lineTo(cxp + sz, cyp); tCtx.lineTo(cxp, cyp + sz); tCtx.lineTo(cxp - sz, cyp); tCtx.closePath(); tCtx.fill(); }
        } else if (skin === 'solar_crown') {
            for (let side = -1; side <= 1; side += 2) {
                tCtx.strokeStyle = borderGlowCol; tCtx.lineWidth = 2.3; tCtx.beginPath(); tCtx.moveTo(side * 6, diffuserBotY); tCtx.quadraticCurveTo(side * (fasciaW * 0.72), diffuserBotY + flameLen * 0.45, side * (fasciaW * 0.46), diffuserBotY + flameLen * 1.18); tCtx.stroke();
                const nx = side < 0 ? leftNozX : rightNozX, gS = tCtx.createLinearGradient(nx, diffuserBotY - 2, nx, diffuserBotY + flameLen * 1.25);
                gS.addColorStop(0, '#fef9c3'); gS.addColorStop(0.4, borderGlowCol); gS.addColorStop(1, 'transparent');
                tCtx.fillStyle = gS; tCtx.beginPath(); tCtx.moveTo(nx - 5.5, diffuserBotY - 2); tCtx.lineTo(nx, diffuserBotY + flameLen * 1.25); tCtx.lineTo(nx + 5.5, diffuserBotY - 2); tCtx.closePath(); tCtx.fill();
            }
            const gC = tCtx.createLinearGradient(0, diffuserBotY - 2, 0, diffuserBotY + flameLen * 1.62);
            gC.addColorStop(0, '#ffffff'); gC.addColorStop(0.35, borderGlowCol); gC.addColorStop(0.75, secGlowCol); gC.addColorStop(1, 'transparent');
            tCtx.fillStyle = gC; tCtx.beginPath(); tCtx.moveTo(-8.5, diffuserBotY - 2); tCtx.lineTo(0, diffuserBotY + flameLen * 1.62); tCtx.lineTo(8.5, diffuserBotY - 2); tCtx.closePath(); tCtx.fill();
            for (let d = 0; d < 4; d++) { const dy = diffuserBotY + 3 + d * (flameLen * 0.34), dw = 7.2 - d * 1.45; tCtx.fillStyle = d === 0 ? '#ffffff' : (d === 1 ? '#fef08a' : (d === 2 ? borderGlowCol : secGlowCol)); tCtx.beginPath(); tCtx.moveTo(0, dy - 3.3); tCtx.lineTo(dw, dy); tCtx.lineTo(0, dy + 4.3); tCtx.lineTo(-dw, dy); tCtx.closePath(); tCtx.fill(); }
            for (let e = 0; e < 5; e++) { const p = (animNow * 0.005 + e * 0.2) % 1; tCtx.fillStyle = e % 2 === 0 ? '#fef08a' : '#f97316'; tCtx.beginPath(); tCtx.arc(Math.sin(e * 3.1 + animNow * 0.015) * (13 * p + 4), diffuserBotY + 3 + p * flameLen * 1.5, 2.0 * (1 - p * 0.5), 0, Math.PI * 2); tCtx.fill(); }
        } else if (skin === 'chrono_arc') {
            const gCh = tCtx.createLinearGradient(0, diffuserBotY - 2, 0, diffuserBotY + flameLen * 1.55);
            gCh.addColorStop(0, '#ecfdf5'); gCh.addColorStop(0.32, borderGlowCol); gCh.addColorStop(0.72, secGlowCol); gCh.addColorStop(1, 'transparent');
            tCtx.fillStyle = gCh; tCtx.beginPath(); tCtx.moveTo(-7.5, diffuserBotY - 2); tCtx.lineTo(0, diffuserBotY + flameLen * 1.55); tCtx.lineTo(7.5, diffuserBotY - 2); tCtx.closePath(); tCtx.fill();
            for (const nx of [leftNozX, rightNozX]) { tCtx.fillStyle = secGlowCol; tCtx.beginPath(); tCtx.moveTo(nx - 4.2, diffuserBotY - 2); tCtx.lineTo(nx, diffuserBotY + flameLen * 1.05); tCtx.lineTo(nx + 4.2, diffuserBotY - 2); tCtx.closePath(); tCtx.fill(); }
            for (let r = 0; r < 4; r++) {
                const prog = (animNow * 0.0052 + r * 0.25) % 1, ry = diffuserBotY + 3 + prog * flameLen * 1.48, rx = 11 * (1 - prog * 0.38);
                tCtx.save(); tCtx.globalAlpha = 1 - prog * 0.78; tCtx.strokeStyle = r % 2 === 0 ? '#a7f3d0' : borderGlowCol; tCtx.lineWidth = 1.8;
                tCtx.beginPath(); tCtx.ellipse(0, ry, rx, 2.7, 0, 0, Math.PI * 2); tCtx.stroke();
                const tickA = animNow * 0.012 + r * 1.4; tCtx.fillStyle = '#ffffff'; tCtx.beginPath(); tCtx.arc(Math.cos(tickA) * rx, ry + Math.sin(tickA) * 2.7, 1.7, 0, Math.PI * 2); tCtx.fill(); tCtx.restore();
            }
            tCtx.strokeStyle = '#d1fae5'; tCtx.lineWidth = 1.4;
            tCtx.beginPath(); tCtx.moveTo(leftNozX, diffuserBotY + 4); tCtx.lineTo(leftNozX * 0.5, diffuserBotY + 8 + Math.sin(animNow * 0.06) * 4); tCtx.lineTo(0, diffuserBotY + 6); tCtx.lineTo(rightNozX * 0.5, diffuserBotY + 8 + Math.cos(animNow * 0.06) * 4); tCtx.lineTo(rightNozX, diffuserBotY + 4); tCtx.stroke();
        } else {
            for (const nx of [leftNozX, rightNozX]) {
                const gSide = tCtx.createLinearGradient(nx, diffuserBotY - 2, nx, diffuserBotY + flameLen * 1.18);
                gSide.addColorStop(0, '#ffffff'); gSide.addColorStop(0.30, boostCol); gSide.addColorStop(0.78, borderGlowCol); gSide.addColorStop(1, 'transparent');
                tCtx.fillStyle = gSide;
                tCtx.beginPath(); tCtx.moveTo(nx - 5.5, diffuserBotY - 2); tCtx.quadraticCurveTo(nx - 4, diffuserBotY + flameLen * 0.5, nx, diffuserBotY + flameLen * 1.18); tCtx.quadraticCurveTo(nx + 4, diffuserBotY + flameLen * 0.5, nx + 5.5, diffuserBotY - 2); tCtx.closePath(); tCtx.fill();
            }
            const gBase = tCtx.createLinearGradient(0, diffuserBotY - 2, 0, diffuserBotY + flameLen * 1.52);
            gBase.addColorStop(0, '#ffffff'); gBase.addColorStop(0.28, boostCol); gBase.addColorStop(0.72, borderGlowCol); gBase.addColorStop(1, 'transparent');
            tCtx.fillStyle = gBase;
            tCtx.beginPath(); tCtx.moveTo(-8.5, diffuserBotY - 2); tCtx.quadraticCurveTo(-9, diffuserBotY + flameLen * 0.5, 0, diffuserBotY + flameLen * 1.52); tCtx.quadraticCurveTo(9, diffuserBotY + flameLen * 0.5, 8.5, diffuserBotY - 2); tCtx.closePath(); tCtx.fill();
            tCtx.fillStyle = '#f0f9ff';
            tCtx.beginPath(); tCtx.moveTo(-4.2, diffuserBotY - 2); tCtx.lineTo(0, diffuserBotY + flameLen * 1.02); tCtx.lineTo(4.2, diffuserBotY - 2); tCtx.closePath(); tCtx.fill();
            for (let r = 0; r < 3; r++) {
                const prog = (animNow * 0.005 + r * 0.333) % 1, ry = diffuserBotY + 3 + prog * flameLen * 1.38, rx = 9.5 * (1 - prog * 0.38);
                tCtx.save(); tCtx.globalAlpha = (1 - prog) * 0.78; tCtx.strokeStyle = r === 0 ? '#ffffff' : boostCol; tCtx.lineWidth = 1.6;
                tCtx.beginPath(); tCtx.ellipse(0, ry, rx, 2.3, 0, 0, Math.PI * 2); tCtx.stroke(); tCtx.restore();
            }
            for (let sp = 0; sp < 5; sp++) {
                const p = (animNow * 0.0052 + sp * 0.2) % 1, sx = Math.sin(sp * 2.9 + animNow * 0.012) * (6 + p * 12), sy = diffuserBotY + 3 + p * flameLen * 1.48;
                tCtx.fillStyle = sp % 2 === 0 ? '#ffffff' : boostCol; tCtx.fillRect(sx - 1.2, sy - 1.2, 2.4 * (1 - p * 0.4), 4.2 * (1 - p * 0.4));
            }
        }
    }

    tCtx.restore();
    tCtx.restore();
}

function drawRoadsterWithFx(tCtx, carCenterX, rearY, halfW, carH, hoodLeadPx, cust, isBoosting, isBraking, now, allowBloom, rollTotal, isGarageMode, fxMode, fxProg, extraAlpha = 1) {
    const animId = cust.fxAnim || 'hyper_warp';
    if (fxMode) {
        renderVehicleEntryDeathFX(tCtx, fxMode, fxProg, animId, cust, carCenterX, rearY, halfW, carH, now, allowBloom, 'back');
    }

    const xf = getVehicleTransformForFx(fxMode, fxProg, animId, carH);
    if (xf.visible) {
        // Chrono Quantum triple time-echo ghosts!
        if (xf.echoSpread > 0.02) {
            const spreadPx = xf.echoSpread * halfW * 1.65;
            for (const dir of [-1, 1]) {
                tCtx.save();
                tCtx.globalAlpha = Math.max(0.08, (1 - Math.min(1, xf.echoSpread)) * 0.42 * extraAlpha);
                drawRoadsterVehicle(tCtx, carCenterX + dir * spreadPx, rearY - Math.abs(spreadPx) * 0.22, halfW * 0.94, carH * 0.94, hoodLeadPx, cust, isBoosting, isBraking, now, false, rollTotal + dir * 0.08, isGarageMode);
                tCtx.restore();
            }
        }

        tCtx.save();
        tCtx.globalAlpha = Math.max(0, Math.min(1, xf.alpha * extraAlpha));
        if (xf.clipTopFrac > 0.005) {
            const topY = rearY - carH * 1.45;
            const totalH = carH * 2.15;
            const cutY = topY + totalH * xf.clipTopFrac;
            tCtx.beginPath();
            tCtx.rect(carCenterX - halfW * 2.2, cutY, halfW * 4.4, totalH);
            tCtx.clip();
        }
        const drawX = carCenterX + xf.jitterX;
        const drawY = rearY + xf.offsetY + xf.jitterY;
        tCtx.translate(drawX, drawY);
        tCtx.scale(xf.scaleX, xf.scaleY);
        drawRoadsterVehicle(tCtx, 0, 0, halfW, carH, hoodLeadPx, cust, isBoosting, isBraking, now, allowBloom, rollTotal, isGarageMode);
        tCtx.restore();
    }

    if (fxMode) {
        renderVehicleEntryDeathFX(tCtx, fxMode, fxProg, animId, cust, carCenterX, rearY, halfW, carH, now, allowBloom, 'front');
    }
}

// =========================================================================
// MAIN SCENE RENDERER
// =========================================================================
function renderSceneFrame(now, dtRender = 0.01667) {
    const dt = Math.min(0.05, Math.max(0.001, Number(dtRender) || 0.01667));
    const gs = RS.state.gameState, ui = RS.state.ui, gfx = RS.state.globalSettings.graphics;
    const isMob = ui.isMobileHardware;
    const W = gs.viewW, H = gs.viewH;
    const theme = BIOME_THEMES[RS.state.biomeIdx] || BIOME_THEMES[0];
    const isCosmic250 = Boolean(theme.isEpoch250Special || (gs.running && gs.epoch === 250));
    const horizonY = H * 0.42;
    const cust = RS.state.activeAccount ? RS.state.activeAccount.custom : DEFAULT_VEHICLE_CUST;

    const sceneNow = (gs.running && gs.paused) ? (ui.renderFrozenNow || now) : (ui.renderFrozenNow = now);
    const skyAnimNow = gfx.transitions ? sceneNow : 12000;
    const chroma = getSkinChromaPalette(cust.nitroSkin, cust, skyAnimNow);
    const activeDist = gs.running ? gs.distanceM : ui.menuCruiseDist;

    const cosmicPal = isCosmic250 && RS.biomes.getLiveCosmicPalette ? RS.biomes.getLiveCosmicPalette(skyAnimNow) : null;
    const cosmicHue = cosmicPal ? cosmicPal.h1 : ((skyAnimNow * 0.14) % 360);
    const dynamicWorldColor = isCosmic250 ? (cosmicPal ? cosmicPal.primary : chroma.primaryGlow) : theme.curb;

    const grads = RS.biomes.ensureCachedBiomeGradients(W, H, horizonY, theme);

    ctx.save();
    try {
        ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
        if (gs.screenShake > 0.05 && gfx.shake && !gs.paused) {
            ctx.translate((Math.random() - 0.5) * gs.screenShake, (Math.random() - 0.5) * gs.screenShake);
        }

        ctx.fillStyle = grads.sky; ctx.fillRect(0, 0, W, H);

        if (!isCosmic250) {
            const isStormSky = theme.horizonType === 'monsoon';
            const starCount = Math.min(gs.stars.length, Math.floor((isMob ? 36 : 64) * gfx.particles * (isStormSky ? 0.35 : 1.0)));
            for (let pass = 0; pass < 2; pass++) {
                ctx.fillStyle = pass === 0 ? colorWithAlpha(theme.curb, isStormSky ? 0.42 : 0.78) : (isStormSky ? 'rgba(226,232,240,0.38)' : 'rgba(226,232,240,0.85)');
                ctx.beginPath();
                for (let i = 0; i < starCount; i++) {
                    if ((i % 3 === 0) !== (pass === 0)) continue;
                    const st = gs.stars[i], sx = ((st.x * W - activeDist * st.sp) % W + W) % W, sy = st.y * H;
                    const rad = st.s * 0.66;
                    ctx.moveTo(sx + rad, sy); ctx.arc(sx, sy, rad, 0, Math.PI * 2);
                }
                ctx.fill();
            }
        }

        RS.biomes.renderUniqueDimensionHorizon(W, H, horizonY, theme, skyAnimNow, dynamicWorldColor, cosmicHue, cosmicPal);

        ctx.fillStyle = grads.ground || theme.roadDark;
        ctx.fillRect(0, horizonY, W, H - horizonY);

        const slices = Math.max(16, Math.min(48, Number(gfx.roadSlices) || 26));
        const sliceNorm = (slices - 16) / 32;
        const roadCurve = Math.sin(activeDist * 0.012) * 0.65;
        const maxZ = 55.0;
        const curveSteps = Math.max(12, Math.round(slices * (isMob ? 0.62 : 0.82)));
        const landRibSteps = Math.max(8, Math.round(slices * 0.42));
        const rumbleDrawZ = 24 + sliceNorm * 22;
        const dividerDrawZ = 34 + sliceNorm * 18;
        const landGridMaxZ = 38 + sliceNorm * 17;

        const isTechLand = isCosmic250 || theme.horizonType === 'cyber' || theme.horizonType === 'matrix' || theme.horizonType === 'tachyon' || theme.horizonType === 'astral' || theme.horizonType === 'saturn';
        const landAlphaNear = isTechLand ? 0.22 : 0.14;
        const landAlphaFar  = isTechLand ? 0.10 : 0.06;

        ctx.strokeStyle = colorWithAlpha(dynamicWorldColor, landAlphaFar);
        ctx.lineWidth = 1.0;
        ctx.beginPath();
        const landLanes = (isMob && slices < 30) ? [-4.6, -7.8, -12.5, 4.6, 7.8, 12.5] : [-4.2, -6.6, -9.8, -14.2, 4.2, 6.6, 9.8, 14.2];
        for (let r = 0; r < landLanes.length; r++) {
            const laneOff = landLanes[r];
            for (let s = 0; s <= landRibSteps; s++) {
                const t = s / landRibSteps;
                const z = 0.62 + Math.pow(t, 1.85) * (maxZ - 0.62);
                const x = projectX(laneOff, z, W, H, roadCurve), y = s === landRibSteps ? horizonY : projectY(z, 0, H);
                if (s === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
            }
        }
        ctx.stroke();

        const gridStepM = 6.0;
        const gridOff = ((gridStepM - (activeDist % gridStepM)) % gridStepM);
        for (let pass = 0; pass < 2; pass++) {
            ctx.strokeStyle = colorWithAlpha(dynamicWorldColor, pass === 0 ? landAlphaNear : landAlphaFar);
            ctx.lineWidth = pass === 0 ? 1.15 : 0.9;
            ctx.beginPath();
            for (let z = 0.70 + gridOff; z < landGridMaxZ; z += gridStepM) {
                if ((z < 16.0) !== (pass === 0)) continue;
                const y = projectY(z, 0, H);
                const xL = projectX(-2.62, z, W, H, roadCurve);
                const xR = projectX(2.62, z, W, H, roadCurve);
                if (xL > 0) { ctx.moveTo(0, y); ctx.lineTo(xL, y); }
                if (xR < W) { ctx.moveTo(xR, y); ctx.lineTo(W, y); }
            }
            ctx.stroke();
        }

        ctx.fillStyle = theme.roadDark;
        ctx.beginPath();
        for (let s = 0; s <= curveSteps; s++) {
            const z = 0.55 + Math.pow(s / curveSteps, 1.65) * (maxZ - 0.55);
            const x = projectX(-2.60, z, W, H, roadCurve), y = s === curveSteps ? horizonY : projectY(z, 0, H);
            if (s === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
        }
        for (let s = curveSteps; s >= 0; s--) {
            const z = 0.55 + Math.pow(s / curveSteps, 1.65) * (maxZ - 0.55);
            ctx.lineTo(projectX(2.60, z, W, H, roadCurve), s === curveSteps ? horizonY : projectY(z, 0, H));
        }
        ctx.closePath();
        ctx.fill();

        const bandLen = 3.8;
        const cycleLen = bandLen * 2;
        const phaseM = activeDist % cycleLen;
        ctx.fillStyle = theme.roadLight;
        ctx.beginPath();
        for (let bStart = -phaseM; bStart < maxZ; bStart += cycleLen) {
            const zA = Math.max(0.55, bStart);
            const zB = Math.min(maxZ, bStart + bandLen);
            if (zB <= zA + 0.05) continue;
            const sub = zA < 10 ? 2 : 1;
            for (let k = 0; k < sub; k++) {
                const zN = zA + (zB - zA) * (k / sub);
                const zF = zA + (zB - zA) * ((k + 1) / sub);
                const yN = projectY(zN, 0, H), yF = zF >= maxZ - 0.05 ? horizonY : projectY(zF, 0, H);
                ctx.moveTo(projectX(-2.58, zF, W, H, roadCurve), yF);
                ctx.lineTo(projectX(2.58, zF, W, H, roadCurve), yF);
                ctx.lineTo(projectX(2.58, zN, W, H, roadCurve), yN);
                ctx.lineTo(projectX(-2.58, zN, W, H, roadCurve), yN);
                ctx.closePath();
            }
        }
        ctx.fill();

        if (gfx.reflections) {
            ctx.save();
            ctx.beginPath();
            ctx.rect(0, horizonY, W, H - horizonY);
            ctx.clip();
            const reflRx = Math.max(40, W * (isCosmic250 ? 0.44 : 0.36));
            ctx.translate(W * 0.5, horizonY);
            ctx.scale(1, isCosmic250 ? 0.25 : 0.22);
            const rGrad = ctx.createRadialGradient(0, 0, 4, 0, 0, reflRx);
            if (isCosmic250 && cosmicPal) {
                rGrad.addColorStop(0.0, cosmicPal.aPri(0.28));
                rGrad.addColorStop(0.45, cosmicPal.aSec(0.12));
                rGrad.addColorStop(1.0, 'transparent');
            } else {
                rGrad.addColorStop(0.0, colorWithAlpha(theme.sun || dynamicWorldColor, 0.22));
                rGrad.addColorStop(0.48, colorWithAlpha(dynamicWorldColor, 0.09));
                rGrad.addColorStop(1.0, 'transparent');
            }
            ctx.fillStyle = rGrad;
            ctx.beginPath();
            ctx.arc(0, 0, reflRx, 0, Math.PI);
            ctx.fill();
            ctx.restore();
        }

        ctx.strokeStyle = colorWithAlpha(dynamicWorldColor, 0.78);
        ctx.lineWidth = 2.0;
        ctx.beginPath();
        for (let side = -1; side <= 1; side += 2) {
            const edgeLane = side * 2.60;
            for (let s = 0; s <= curveSteps; s++) {
                const z = 0.55 + Math.pow(s / curveSteps, 1.65) * (maxZ - 0.55);
                const x = projectX(edgeLane, z, W, H, roadCurve), y = s === curveSteps ? horizonY : projectY(z, 0, H);
                if (s === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
            }
        }
        ctx.stroke();

        ctx.strokeStyle = '#ffffff';
        ctx.globalAlpha = 0.45;
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        for (let bStart = -phaseM; bStart < rumbleDrawZ; bStart += cycleLen) {
            const zN = Math.max(0.55, bStart), zF = Math.min(rumbleDrawZ, bStart + bandLen * 0.65);
            if (zF <= zN + 0.05) continue;
            const yN = projectY(zN, 0, H), yF = projectY(zF, 0, H);
            ctx.moveTo(projectX(-2.68, zF, W, H, roadCurve), yF); ctx.lineTo(projectX(-2.68, zN, W, H, roadCurve), yN);
            ctx.moveTo(projectX(2.68, zF, W, H, roadCurve), yF);  ctx.lineTo(projectX(2.68, zN, W, H, roadCurve), yN);
        }
        ctx.stroke();
        ctx.globalAlpha = 1;

        ctx.strokeStyle = colorWithAlpha(dynamicWorldColor, 0.62); ctx.lineWidth = 1.6;
        ctx.beginPath(); ctx.moveTo(0, horizonY); ctx.lineTo(W, horizonY); ctx.stroke();
        if (isCosmic250 && cosmicPal) {
            const hlGrad = ctx.createLinearGradient(W * 0.22, horizonY, W * 0.78, horizonY);
            hlGrad.addColorStop(0.0, 'transparent');
            hlGrad.addColorStop(0.5, cosmicPal.aCore(0.75));
            hlGrad.addColorStop(1.0, 'transparent');
            ctx.strokeStyle = hlGrad; ctx.lineWidth = 2.0;
            ctx.beginPath(); ctx.moveTo(W * 0.22, horizonY); ctx.lineTo(W * 0.78, horizonY); ctx.stroke();
        }

        ctx.strokeStyle = colorWithAlpha(dynamicWorldColor, 0.42); ctx.lineWidth = 1.25;
        ctx.beginPath();
        const dashLen = 2.4, dashCycle = 5.4, dashPhase = activeDist % dashCycle;
        for (let l = 0; l < 4; l++) {
            const dl = -1.5 + l;
            for (let dStart = -dashPhase; dStart < dividerDrawZ; dStart += dashCycle) {
                const z1 = Math.max(0.62, dStart), z2 = Math.min(dividerDrawZ, dStart + dashLen);
                if (z2 <= z1 + 0.08) continue;
                ctx.moveTo(projectX(dl, z1, W, H, roadCurve), projectY(z1, 0, H));
                ctx.lineTo(projectX(dl, z2, W, H, roadCurve), projectY(z2, 0, H));
            }
        }
        ctx.stroke();

        // 3D Scrolling Roadside Scenery Props (all 14 biomes — makes the highway environment genuinely alive!)
        if (RS.biomes.renderRoadsideBiomeScenery) {
            RS.biomes.renderRoadsideBiomeScenery(W, H, horizonY, theme, activeDist, roadCurve, skyAnimNow, dynamicWorldColor, isCosmic250, cosmicPal);
        }

        const activeRailCol = isCosmic250 && cosmicPal ? cosmicPal.secondary : chroma.railColor;
        const activeRailFill = isCosmic250 && cosmicPal ? cosmicPal.aSec(0.14) : chroma.railFill;
        const cSteps = Math.max(10, Math.round(slices * (isMob ? 0.56 : 0.72))), cStepM = (34 + sliceNorm * 14) / cSteps;
        ctx.fillStyle = activeRailFill; ctx.beginPath();
        for (let s = 0; s <= cSteps; s++) { const z = 0.58 + s * cStepM, xL = projectX(gs.egoLaneX - 0.46, z, W, H, roadCurve), y = projectY(z, 0, H); if (s === 0) ctx.moveTo(xL, y); else ctx.lineTo(xL, y); }
        for (let s = cSteps; s >= 0; s--) { const z = 0.58 + s * cStepM; ctx.lineTo(projectX(gs.egoLaneX + 0.46, z, W, H, roadCurve), projectY(z, 0, H)); }
        ctx.closePath(); ctx.fill();

        ctx.strokeStyle = activeRailCol; ctx.lineWidth = chroma.isAllInOne ? 2.4 : 2.1; ctx.beginPath();
        for (let s = 0; s <= cSteps; s++) { const z = 0.58 + s * cStepM, xL = projectX(gs.egoLaneX - 0.46, z, W, H, roadCurve), y = projectY(z, 0, H); if (s === 0) ctx.moveTo(xL, y); else ctx.lineTo(xL, y); }
        for (let s = 0; s <= cSteps; s++) { const z = 0.58 + s * cStepM, xR = projectX(gs.egoLaneX + 0.46, z, W, H, roadCurve), y = projectY(z, 0, H); if (s === 0) ctx.moveTo(xR, y); else ctx.lineTo(xR, y); }
        ctx.stroke();

        const isCarBoosting = Boolean(gs.running && !gs.dying && gs.boosting);

        if (gs.running) {
            for (let i = gs.pickups.length - 1; i >= 0; i--) renderHighTexturePickup(gs.pickups[i], W, H, roadCurve, sceneNow);
            gs.hazards.sort((a, b) => b.z - a.z);
            ctx.font = "bold 10px 'JetBrains Mono',monospace";
            for (let i = 0; i < gs.hazards.length; i++) renderHighTextureDistinctHazard(gs.hazards[i], Math.max(0.55, gs.hazards[i].z), W, H, roadCurve, dynamicWorldColor, isCosmic250, cosmicHue, sceneNow);
        }

        for (let i = gs.empFX.length - 1; i >= 0; i--) {
            const fx = gs.empFX[i];
            if (!gs.paused) fx.life -= dt * 1.65;
            if (fx.life <= 0) { gs.empFX.splice(i, 1); continue; }
            const prog = 1 - fx.life, bx = projectX(fx.lane, fx.z, W, H, roadCurve), by = projectY(fx.z, 0, H) - prog * 18;
            const s = getRigidPerspectiveScale(fx.z, W, H, fx.cls.id), dims = gfx.legacyModels ? { w: 25, h: 23 } : (REAL_LIFE_HAZARD_DIMS[fx.cls.id] || { w: 24, h: 21 });
            const boxW = dims.w * s * (1 + prog * 0.35), boxH = dims.h * s * (1 - prog * 0.25);

            ctx.save(); ctx.globalAlpha = Math.max(0, fx.life * 0.32); ctx.fillStyle = fx.empCol;
            const beamW = Math.max(2.5, boxW * 0.32 * fx.life); ctx.fillRect(bx - beamW * 0.5, by - boxH * 2.2, beamW, boxH * 2.2);
            ctx.globalAlpha = Math.max(0, fx.life); ctx.strokeStyle = prog < 0.35 ? '#ffffff' : fx.empCol; ctx.lineWidth = 1.8;
            ctx.beginPath(); ctx.ellipse(bx, by - boxH * 0.35, boxW * (0.55 + prog * 0.95), boxH * (0.32 + prog * 0.55), 0, 0, Math.PI * 2); ctx.stroke();
            const slCnt = isMob ? 4 : 6, slH = boxH / slCnt;
            for (let sl = 0; sl < slCnt; sl++) { const jit = (sl % 2 === 0 ? 1 : -1) * prog * 13 * s; ctx.fillStyle = sl % 2 === 0 ? fx.empCol : (fx.empSec || fx.mainCol || chroma.railColor); ctx.fillRect(bx - boxW * 0.46 + jit, by - boxH + sl * slH, boxW * 0.92, slH * 0.58); }
            for (let k = 0; k < fx.shards.length; k++) { const sh = fx.shards[k], sz = sh.sz * s * fx.life; ctx.fillStyle = sh.col; ctx.fillRect(bx + sh.vx * prog * s - sz * 0.5, (by - boxH * 0.5) + sh.vy * prog * s - sz * 0.5, sz, sz); }
            ctx.restore();
        }

        // Aspect-balanced ego car framing matching PC & Phone identically!
        const zR = 1.34, rx = projectX(gs.egoLaneX, zR, W, H, roadCurve), fx = projectX(gs.egoLaneX, 2.25, W, H, roadCurve);
        const halfW = (getPerspectiveFocal(W, H) / zR) * C.EGO_HALF_LANE_W * C.LANE_WIDTH_M * 0.24 * 0.86;
        const carH = halfW * (52 / 54), u = Math.max(0.4, halfW / 54);
        const sway = gfx.transitions ? (Math.sin(sceneNow * 0.0024) * 7) : 0;
        const carCenterX = rx + sway * 0.45 * u, rearY = projectY(zR, 0, H);
        const hoodLeadPx = (fx - rx) * 0.22 + (gs.egoRoll * 16 + sway * 0.20) * u;
        const rollTotal = gs.egoRoll + sway * 0.008;
        const invulnFlicker = gs.invulnTimer > 0 && !gs.dying && Math.floor(sceneNow / 60) % 2 === 0;

        let activeFxMode = '', activeFxProg = 0;
        if (gs.running && gs.dying && gs.deathDuration > 0) {
            activeFxMode = 'death';
            activeFxProg = Math.max(0, Math.min(1, 1 - gs.deathTimer / gs.deathDuration));
        } else if (gs.running && gs.entryTimer > 0 && gs.entryDuration > 0) {
            activeFxMode = 'entry';
            activeFxProg = Math.max(0, Math.min(1, 1 - gs.entryTimer / gs.entryDuration));
        }

        drawRoadsterWithFx(ctx, carCenterX, rearY, halfW, carH, hoodLeadPx, cust, isCarBoosting, gs.running && !gs.dying && gs.braking, sceneNow, gfx.bloom, rollTotal, false, activeFxMode, activeFxProg, invulnFlicker ? 0.55 : 1);

        if (isCarBoosting && gfx.speedLines) {
            ctx.save(); ctx.strokeStyle = dynamicWorldColor; ctx.globalAlpha = 0.28; ctx.lineWidth = 1.6;
            const lineCnt = isMob ? 8 : 14;
            for (let i = 0; i < lineCnt; i++) {
                const ang = (i / lineCnt) * Math.PI * 2 + (skyAnimNow * 0.0015);
                const rIn = Math.min(W, H) * (0.34 + ((skyAnimNow * 0.003 + i * 0.17) % 0.14)), rOut = Math.max(W, H) * 0.72;
                ctx.beginPath(); ctx.moveTo(W * 0.5 + Math.cos(ang) * rIn, H * 0.45 + Math.sin(ang) * rIn); ctx.lineTo(W * 0.5 + Math.cos(ang) * rOut, H * 0.45 + Math.sin(ang) * rOut); ctx.stroke();
            }
            ctx.restore();
        }

        if (gs.empWaveRadius > 0) {
            const maxEmpR = Math.hypot(W, H) * 0.95, ox = carCenterX, oy = rearY - carH * 0.45, r1 = gs.empWaveRadius, fade = Math.max(0.12, 1 - (r1 / maxEmpR));
            const anim = gfx.transitions ? 1 : 0.25;
            ctx.save(); ctx.globalAlpha = fade;
            if (gs.empFlashAlpha > 0) { ctx.fillStyle = chroma.empFlash; if (!chroma.isAllInOne) ctx.globalAlpha = gs.empFlashAlpha * 0.22; ctx.fillRect(0, 0, W, H); ctx.globalAlpha = fade; }
            ctx.beginPath(); ctx.ellipse(ox, oy, r1, r1 * 0.44, 0, 0, Math.PI * 2); strokeNeon(ctx, chroma.empPrimary, 5.2, gfx.bloom);
            ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 2.6; ctx.beginPath(); ctx.ellipse(ox, oy, r1 * 0.72, r1 * 0.32, 0, 0, Math.PI * 2); ctx.stroke();
            ctx.strokeStyle = chroma.empSecondary; ctx.lineWidth = 3.0; ctx.beginPath(); ctx.arc(ox, oy, r1 * 0.85, 0, Math.PI * 2); ctx.stroke();
            const arcCount = isMob ? 6 : 10; ctx.strokeStyle = '#e0f2fe'; ctx.lineWidth = 1.8; ctx.beginPath();
            for (let a = 0; a < arcCount; a++) {
                const ba = (a / arcCount) * Math.PI * 2 + sceneNow * 0.008 * anim, j1 = Math.sin(sceneNow * 0.03 * anim + a * 4.1) * 0.14, j2 = Math.cos(sceneNow * 0.04 * anim + a * 2.7) * 0.14;
                ctx.moveTo(ox + Math.cos(ba) * r1 * 0.25, oy + Math.sin(ba) * r1 * 0.25 * 0.48); ctx.lineTo(ox + Math.cos(ba + j1) * r1 * 0.62, oy + Math.sin(ba + j1) * r1 * 0.62 * 0.48); ctx.lineTo(ox + Math.cos(ba + j2) * r1 * 0.96, oy + Math.sin(ba + j2) * r1 * 0.96 * 0.48);
            }
            ctx.stroke(); ctx.restore();
        }

        RS.biomes.renderBiomeWeather(W, H, theme, skyAnimNow, dynamicWorldColor);

        for (let i = 0; i < gs.FloatingTexts.length; i++) {
            const ft = gs.FloatingTexts[i]; ctx.save(); ctx.globalAlpha = Math.max(0, ft.life);
            ctx.font = "800 13px 'JetBrains Mono',monospace"; ctx.textAlign = 'center'; ctx.fillStyle = ft.color; ctx.fillText(ft.text, ft.x, ft.y); ctx.restore();
        }
    } finally {
        ctx.restore();
    }

    if (gCtx && document.getElementById('pauseSettingsModal').style.display === 'flex' && ui.currentSettingsTab === 'garage') renderGaragePreview(now, dt, cust);
}

// =========================================================================
// GARAGE PREVIEW RENDERER (FIXED PORTRAIT DIMENSIONS + CRISP 1080P DPI + ENTRY/DEATH LIVE PREVIEW)
// =========================================================================
function syncGarageCanvasResolution() {
    if (!garageCanvas || !gCtx) return;
    lastGarageResSyncTs = performance.now();
    // Use unrotated layout clientWidth/clientHeight so rotated portrait phones never squash the Garage stage!
    const cssW = Math.max(240, Math.round(garageCanvas.clientWidth || 560));
    const cssH = Math.max(96, Math.round(garageCanvas.clientHeight || 168));
    const resScale = Math.max(0.60, Math.min(1.00, RS.state.globalSettings.graphics.resScale || 1.0));
    const dpr = Math.min(window.devicePixelRatio || 1, 2.25);
    const scale = Math.max(0.85, Math.min(2.25, dpr * resScale));
    const targetW = Math.round(cssW * scale), targetH = Math.round(cssH * scale);
    if (garageCanvas.width !== targetW || garageCanvas.height !== targetH) { garageCanvas.width = targetW; garageCanvas.height = targetH; }
    gCtx.setTransform(scale, 0, 0, scale, 0, 0);
    gCtx.imageSmoothingEnabled = true;
    gCtx.imageSmoothingQuality = 'high';
    garageCanvas._cssW = cssW; garageCanvas._cssH = cssH;
    garageCanvas._resScale = resScale;
}

function renderGaragePreview(now, dtRender, cust) {
    if (!garageCanvas || !gCtx) return;
    const gfx = RS.state.globalSettings.graphics, ui = RS.state.ui;
    const isMob = ui.isMobileHardware;
    if (!garageCanvas._cssW || garageCanvas._resScale !== gfx.resScale || (now - lastGarageResSyncTs) > 250) syncGarageCanvasResolution();

    const dt = Math.min(0.05, Math.max(0.001, Number(dtRender) || 0.01667));
    const W = garageCanvas._cssW || 560, H = garageCanvas._cssH || 168;
    const animNow = gfx.transitions ? now : 12000;
    const chroma = getSkinChromaPalette(cust.nitroSkin, cust, animNow);
    const scrollOff = gfx.transitions ? ((now * (ui.garageNitroPreviewOn ? 0.11 : 0.07)) % 20) : 0;

    if (ui.garageShake > 0) ui.garageShake = Math.max(0, ui.garageShake - dt * 36);
    if (ui.garageEmpFlashAlpha > 0) ui.garageEmpFlashAlpha = Math.max(0, ui.garageEmpFlashAlpha - dt * 1.45);

    let gFxMode = '', gFxProg = 0;
    if (ui.garageFxTimer > 0 && ui.garageFxMode) {
        ui.garageFxTimer = Math.max(0, ui.garageFxTimer - dt);
        gFxMode = ui.garageFxMode;
        gFxProg = Math.max(0, Math.min(1, 1 - ui.garageFxTimer / Math.max(0.1, ui.garageFxDuration)));
        if (ui.garageFxTimer <= 0) { ui.garageFxMode = ''; gFxMode = ''; }
    }

    gCtx.save();
    try {
        gCtx.fillStyle = '#050810'; gCtx.fillRect(0, 0, W, H);

        if (ui.garageShake > 0.05 && gfx.shake) {
            gCtx.translate((Math.random() - 0.5) * ui.garageShake, (Math.random() - 0.5) * ui.garageShake);
        }

        gCtx.strokeStyle = chroma.isAllInOne ? chroma.railFill : colorWithAlpha(chroma.railColor, 0.20); gCtx.lineWidth = 1;
        gCtx.beginPath();
        for (let x = 20; x < W; x += 28) { gCtx.moveTo(W * 0.5 + (x - W * 0.5) * 0.30, 22); gCtx.lineTo(x, H); }
        for (let y = 28 + scrollOff; y < H; y += 20) { gCtx.moveTo(0, y); gCtx.lineTo(W, y); }
        gCtx.stroke();

        if (gfx.reflections) {
            gCtx.save();
            const sheenG = gCtx.createRadialGradient(W * 0.5, 22, 6, W * 0.5, 22, W * 0.42);
            sheenG.addColorStop(0, colorWithAlpha(chroma.primaryGlow, 0.24));
            sheenG.addColorStop(0.5, colorWithAlpha(chroma.railColor, 0.09));
            sheenG.addColorStop(1, 'transparent');
            gCtx.fillStyle = sheenG;
            gCtx.fillRect(0, 22, W, H - 22);
            gCtx.restore();
        }

        gCtx.fillStyle = chroma.railFill; gCtx.beginPath(); gCtx.moveTo(W * 0.5 - 38, 22); gCtx.lineTo(W * 0.5 + 38, 22); gCtx.lineTo(W * 0.5 + 112, H); gCtx.lineTo(W * 0.5 - 112, H); gCtx.closePath(); gCtx.fill();
        gCtx.beginPath(); gCtx.moveTo(W * 0.5 - 38, 22); gCtx.lineTo(W * 0.5 - 112, H); gCtx.moveTo(W * 0.5 + 38, 22); gCtx.lineTo(W * 0.5 + 112, H);
        strokeNeon(gCtx, chroma.railColor, 2.0, gfx.bloom);

        const sway = gfx.transitions ? (Math.sin(now * 0.0024) * 7) : 0;
        const carScale = Math.min(1, H / 160), carCenterX = W * 0.5 + sway, rearY = H * 0.68;

        drawRoadsterWithFx(gCtx, carCenterX, rearY, 54 * carScale, 52 * carScale, sway * 0.35 * carScale, cust, ui.garageNitroPreviewOn && gFxMode !== 'death', false, now, gfx.bloom, sway * 0.010, true, gFxMode, gFxProg, 1);

        if (ui.garageNitroPreviewOn && gfx.speedLines && gFxMode !== 'death') {
            gCtx.save();
            gCtx.strokeStyle = chroma.primaryGlow;
            gCtx.globalAlpha = 0.28;
            gCtx.lineWidth = 1.4;
            const lineCnt = isMob ? 8 : 12;
            for (let i = 0; i < lineCnt; i++) {
                const ang = (i / lineCnt) * Math.PI * 2 + (animNow * 0.0015);
                const rIn = Math.min(W, H) * (0.42 + ((animNow * 0.003 + i * 0.17) % 0.16));
                const rOut = Math.max(W, H) * 0.62;
                gCtx.beginPath();
                gCtx.moveTo(W * 0.5 + Math.cos(ang) * rIn, H * 0.48 + Math.sin(ang) * rIn);
                gCtx.lineTo(W * 0.5 + Math.cos(ang) * rOut, H * 0.48 + Math.sin(ang) * rOut);
                gCtx.stroke();
            }
            gCtx.restore();
        }

        if (ui.garageEmpPreviewRadius > 0) {
            ui.garageEmpPreviewRadius += dt * 420;
            const maxR = Math.max(W * 0.58, 280);
            const fade = Math.max(0, 1 - ui.garageEmpPreviewRadius / maxR);
            if (fade <= 0) {
                ui.garageEmpPreviewRadius = 0;
            } else {
                const ox = carCenterX, oy = rearY - 22 * carScale, r1 = ui.garageEmpPreviewRadius;
                const arcAnim = gfx.transitions ? 1 : 0.25;
                gCtx.save(); gCtx.globalAlpha = fade;
                if (ui.garageEmpFlashAlpha > 0) {
                    gCtx.fillStyle = chroma.empFlash;
                    if (!chroma.isAllInOne) gCtx.globalAlpha = ui.garageEmpFlashAlpha * 0.22;
                    gCtx.fillRect(0, 0, W, H);
                    gCtx.globalAlpha = fade;
                }
                gCtx.beginPath(); gCtx.ellipse(ox, oy, r1, r1 * 0.44, 0, 0, Math.PI * 2); strokeNeon(gCtx, chroma.empPrimary, 3.6, gfx.bloom);
                gCtx.strokeStyle = '#ffffff'; gCtx.lineWidth = 2; gCtx.beginPath(); gCtx.ellipse(ox, oy, r1 * 0.72, r1 * 0.32, 0, 0, Math.PI * 2); gCtx.stroke();
                gCtx.strokeStyle = chroma.empSecondary; gCtx.lineWidth = 2.2; gCtx.beginPath(); gCtx.arc(ox, oy, r1 * 0.85, 0, Math.PI * 2); gCtx.stroke();
                const arcCount = isMob ? 6 : 8; gCtx.strokeStyle = '#e0f2fe'; gCtx.lineWidth = 1.4; gCtx.beginPath();
                for (let a = 0; a < arcCount; a++) {
                    const ba = (a / arcCount) * Math.PI * 2 + now * 0.008 * arcAnim;
                    const j1 = Math.sin(now * 0.03 * arcAnim + a * 4.1) * 0.14;
                    const j2 = Math.cos(now * 0.04 * arcAnim + a * 2.7) * 0.14;
                    gCtx.moveTo(ox + Math.cos(ba) * r1 * 0.25, oy + Math.sin(ba) * r1 * 0.25 * 0.48);
                    gCtx.lineTo(ox + Math.cos(ba + j1) * r1 * 0.62, oy + Math.sin(ba + j1) * r1 * 0.62 * 0.48);
                    gCtx.lineTo(ox + Math.cos(ba + j2) * r1 * 0.96, oy + Math.sin(ba + j2) * r1 * 0.96 * 0.48);
                }
                gCtx.stroke();
                gCtx.restore();
            }
        }
    } finally {
        gCtx.restore();
    }
}

function updateHudDOM(force = false) {
    const gs = RS.state.gameState, ui = RS.state.ui;
    if (ui.isHudHidden && !force) return;
    setTextCached('hudScore', String(gs.score).padStart(6, '0'));
    setTextCached('hudEpoch', `EP ${gs.epoch}`);
    setWidthCached('hudEpochProgFill', `${Math.round(getEpochProgressRatio(gs.distanceM) * 100)}%`);
    if (gs.epoch === 250) {
        const remM = Math.max(0, Math.ceil((249 * 70 + C.EPOCH_250_LENGTH_M) - gs.distanceM));
        setTextCached('singularityDistText', `🌌 EPOCH 250 SINGULARITY — ${remM}M REMAINING`);
    }
    setTextCached('hudCombo', `${gs.combo.toFixed(1)}x`);
    setTextCached('hudSpeedKmh', `${Math.round(gs.speedMps * 3.6)} km/h`);
    setWidthCached('hudArmorBar', `${gs.armor}%`); setTextCached('hudArmorPct', `${gs.armor}%`);
    const armBar = document.getElementById('hudArmorBar');
    if (armBar) armBar.style.background = gs.armor <= 25 ? '#ef4444' : (gs.armor <= 55 ? '#f59e0b' : '#34d399');
    const hullChip = document.getElementById('hudHullChip');
    if (hullChip) hullChip.classList.toggle('hull-low-alert', gs.armor <= 25);

    const nP = Math.max(0, Math.min(100, Math.floor(gs.nitroFuel))), eP = Math.max(0, Math.min(100, Math.floor(gs.empCharge)));
    setTextCached('hudNitroPct', `${nP}%`); setWidthCached('hudNitroBar', `${nP}%`);
    setTextCached('hudEmpPct', eP >= 100 ? 'READY' : `${eP}%`); setWidthCached('hudEmpBar', `${eP}%`);
    const nitroBox = document.getElementById('hudNitroMeterBox'); if (nitroBox) nitroBox.classList.toggle('nitro-full-glow', nP >= 100);
    const empBox = document.getElementById('hudEmpMeterBox'); if (empBox) empBox.classList.toggle('emp-ready-pulse', eP >= 100);
    const mobNitro = document.getElementById('mobileNitroPaddle'); if (mobNitro) mobNitro.classList.toggle('nitro-full-glow', nP >= 100);
    const mobEmp = document.getElementById('mobileEmpPaddle'); if (mobEmp) mobEmp.classList.toggle('emp-ready-pulse', eP >= 100);

    const rP = gs.maxRiskPct || 0, lead = gs.leadHazard;
    const tier = rP >= 85 ? 'CRITICAL' : (rP >= 65 ? 'WARNING' : (rP >= 35 ? 'CAUTION' : 'CLEAR'));
    if (RS.domCache.warnTier !== tier) {
        RS.domCache.warnTier = tier;
        const wb = document.getElementById('hudWarningBadge');
        if (wb) { wb.innerText = tier; wb.className = tier === 'CRITICAL' ? 'badge badge-red' : (tier === 'WARNING' || tier === 'CAUTION' ? 'badge badge-amber' : 'badge badge-emerald'); }
    }
    if (lead) { setTextCached('hudLeadName', `${lead.cls.name.toUpperCase()} (${lead.z.toFixed(1)}m)`); setTextCached('hudLeadTtc', `${lead.ttc.toFixed(1)}s`); setTextCached('hudLeadDgi', Number(lead.dgi || 0).toFixed(2)); }
    else { setTextCached('hudLeadName', 'CLEAR'); setTextCached('hudLeadTtc', 'STABLE'); setTextCached('hudLeadDgi', '0.00'); }
}

function renderMiniRadar(now = performance.now()) {
    const gs = RS.state.gameState, w = radarCanvas.width, h = radarCanvas.height, cx = w * 0.5, cy = h - 7;
    rCtx.clearRect(0, 0, w, h); rCtx.strokeStyle = '#1e2638'; rCtx.lineWidth = 1;
    rCtx.beginPath(); rCtx.arc(cx, cy, 20, Math.PI, 0, false); rCtx.arc(cx, cy, 40, Math.PI, 0, false); rCtx.arc(cx, cy, 60, Math.PI, 0, false); rCtx.stroke();
    const cust = RS.state.activeAccount ? RS.state.activeAccount.custom : DEFAULT_VEHICLE_CUST, chroma = getSkinChromaPalette(cust.nitroSkin, cust, now);
    rCtx.fillStyle = chroma.radarDot; rCtx.fillRect(cx - 3, cy - 5, 6, 5);
    const radarAngle = Math.PI + ((now * 0.0024) % Math.PI);
    rCtx.beginPath(); rCtx.moveTo(cx, cy); rCtx.lineTo(cx + Math.cos(radarAngle) * 65, cy + Math.sin(radarAngle) * 65); rCtx.strokeStyle = 'rgba(56,189,248,0.35)'; rCtx.stroke();
    for (let i = 0; i < gs.hazards.length; i++) {
        const hz = gs.hazards[i]; if (hz.z > 55) continue;
        const bx = cx + (hz.lane - gs.egoLaneX) * 9, by = cy - hz.z * 1.18;
        if (by > 2 && by < h) { rCtx.fillStyle = hz.rFinal >= 0.85 ? '#ef4444' : (hz.rFinal >= 0.65 ? '#f97316' : (hz.rFinal >= 0.35 ? '#f59e0b' : '#38bdf8')); rCtx.fillRect(bx - 2, by - 2, 4, 4); }
    }
}

RS.render = {
    renderSceneFrame,
    syncGarageCanvasResolution,
    renderGaragePreview,
    updateHudDOM,
    renderMiniRadar
};
})();
