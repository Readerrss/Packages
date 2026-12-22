(() => {
'use strict';

if (typeof CanvasRenderingContext2D !== 'undefined' && !CanvasRenderingContext2D.prototype.roundRect) {
    CanvasRenderingContext2D.prototype.roundRect = function(x, y, w, h, r) {
        const rad = Math.min(Array.isArray(r) ? r[0] : (r || 0), Math.abs(w) * 0.5, Math.abs(h) * 0.5);
        this.moveTo(x + rad, y);
        this.arcTo(x + w, y, x + w, y + h, rad);
        this.arcTo(x + w, y + h, x, y + h, rad);
        this.arcTo(x, y + h, x, y, rad);
        this.arcTo(x, y, x + w, y, rad);
        this.closePath();
        return this;
    };
}

const RS = (window.RS = window.RS || {});

function normalizeHexColor(val, fallback = '#38bdf8') {
    let s = String(val || '').trim();
    if (!s.startsWith('#')) s = '#' + s;
    if (/^#[0-9a-fA-F]{3}$/.test(s)) s = '#' + s[1] + s[1] + s[2] + s[2] + s[3] + s[3];
    return /^#[0-9a-fA-F]{6}$/.test(s) ? s.toLowerCase() : fallback;
}

function hexToRgb(hex) {
    const clean = normalizeHexColor(hex, '#38bdf8').slice(1);
    return {
        r: parseInt(clean.slice(0, 2), 16) || 0,
        g: parseInt(clean.slice(2, 4), 16) || 0,
        b: parseInt(clean.slice(4, 6), 16) || 0
    };
}

function rgbToRgba(c, alpha = 1) {
    const a = Math.max(0, Math.min(1, Number(alpha) || 0));
    const r = Math.max(0, Math.min(255, Math.round(c.r)));
    const g = Math.max(0, Math.min(255, Math.round(c.g)));
    const b = Math.max(0, Math.min(255, Math.round(c.b)));
    return `rgba(${r},${g},${b},${a.toFixed(3)})`;
}

function lerpRgb(c1, c2, t) {
    const k = Math.max(0, Math.min(1, Number(t) || 0));
    return {
        r: c1.r + (c2.r - c1.r) * k,
        g: c1.g + (c2.g - c1.g) * k,
        b: c1.b + (c2.b - c1.b) * k
    };
}

function hexToHsl(hex) {
    const clean = normalizeHexColor(hex, '#38bdf8').slice(1);
    const r = parseInt(clean.slice(0, 2), 16) / 255;
    const g = parseInt(clean.slice(2, 4), 16) / 255;
    const b = parseInt(clean.slice(4, 6), 16) / 255;
    const max = Math.max(r, g, b), min = Math.min(r, g, b);
    let h = 0, s = 0;
    const l = (max + min) * 0.5;
    if (max !== min) {
        const d = max - min;
        s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
        if (max === r) h = (g - b) / d + (g < b ? 6 : 0);
        else if (max === g) h = (b - r) / d + 2;
        else h = (r - g) / d + 4;
        h /= 6;
    }
    return { h: Math.round(h * 360) % 360, s: Math.round(s * 100), l: Math.round(l * 100) };
}

function hslToRgb(h, s, l) {
    const H = ((Number(h) % 360) + 360) % 360;
    const S = Math.max(0, Math.min(100, Number(s))) / 100;
    const L = Math.max(0, Math.min(100, Number(l))) / 100;
    const c = (1 - Math.abs(2 * L - 1)) * S;
    const x = c * (1 - Math.abs(((H / 60) % 2) - 1));
    const m = L - c * 0.5;
    let r = 0, g = 0, b = 0;
    if (H < 60) { r = c; g = x; }
    else if (H < 120) { r = x; g = c; }
    else if (H < 180) { g = c; b = x; }
    else if (H < 240) { g = x; b = c; }
    else if (H < 300) { r = x; b = c; }
    else { r = c; b = x; }
    return { r: (r + m) * 255, g: (g + m) * 255, b: (b + m) * 255 };
}

function hslToHex(h, s, l) {
    const rgb = hslToRgb(h, s, l);
    const to2 = v => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, '0');
    return `#${to2(rgb.r)}${to2(rgb.g)}${to2(rgb.b)}`;
}

const alphaColCache = new Map();
function colorWithAlpha(col, alpha) {
    const aQ = Math.round(Math.max(0, Math.min(1, Number(alpha) || 0)) * 100) / 100;
    const key = `${col}|${aQ}`;
    const hit = alphaColCache.get(key);
    if (hit) return hit;
    const s = String(col || '#38bdf8').trim();
    let res;
    if (s.startsWith('#')) {
        const rgb = hexToRgb(s);
        res = `rgba(${rgb.r},${rgb.g},${rgb.b},${aQ})`;
    } else if (s.startsWith('hsl(')) res = s.replace(/^hsl\(/, 'hsla(').replace(/\)$/, `,${aQ})`);
    else if (s.startsWith('hsla(')) res = s.replace(/,[^,]+\)$/, `,${aQ})`);
    else if (s.startsWith('rgb(')) res = s.replace(/^rgb\(/, 'rgba(').replace(/\)$/, `,${aQ})`);
    else if (s.startsWith('rgba(')) res = s.replace(/,[^,]+\)$/, `,${aQ})`);
    else res = `rgba(56,189,248,${aQ})`;
    if (alphaColCache.size >= 320) alphaColCache.delete(alphaColCache.keys().next().value);
    alphaColCache.set(key, res);
    return res;
}

const C = {
    FIREBASE_DB_URL: 'https://galaxy-racer-1a578-default-rtdb.asia-southeast1.firebasedatabase.app',
    FB_BASE_URL: 'https://galaxy-racer-1a578-default-rtdb.asia-southeast1.firebasedatabase.app/roadsense_v4',
    LS_ACTIVE_UID: 'rs_v6_active_uid',
    LS_LAST_OUT_UID: 'rs_v6_last_out_uid',
    LS_DEVICE_CFG: 'rs_v6_device_cfg',
    LS_ACC_CFG_PREFIX: 'rs_v6_cfg_',
    LS_ACC_FX_PREFIX: 'rs_v6_fx_',
    SONGS_IDB_NAME: 'RoadSenseAudioTracks_v6',
    CANONICAL_DEV_UID: '84729160538274195',
    CANONICAL_DEV_PUB_ID: 'p_9c4e71b82f05a3',
    DEFAULT_DEV_NAME: 'Unknown',
    DEFAULT_DEV_TAG: '0000',
    CANONICAL_SEASON_ORIGIN: 1795896000000,
    CLIENT_ID: 'c_' + Math.random().toString(36).slice(2, 10) + '_' + Date.now().toString(36),
    SEASON_ACTIVE_MS: 3 * 24 * 60 * 60 * 1000,
    SEASON_GAP_MS: 1 * 24 * 60 * 60 * 1000,
    SEASON_CYCLE_MS: 4 * 24 * 60 * 60 * 1000,
    LANES: [-2, -1, 0, 1, 2],
    LANE_WIDTH_M: 3.5,
    EGO_Z_REAR: 1.24,
    EGO_Z_CENTER: 1.48,
    EGO_Z_FRONT: 1.78,
    EGO_HALF_LANE_W: 0.33,
    EPOCH_250_INDEX: 13,
    EPOCH_250_LENGTH_M: 800
};

const SEASON_FX_SKINS = [
    { id: 'standard',     name: '🎨 Standard Overdrive', desc: 'Full 6-channel custom paint & Warp FX color + Hyper-Warp Tunnel Entry/Death FX.', tier: 'permanent', allInOne: false, cardClass: '', fxAnimId: 'hyper_warp' },
    { id: 'plasma_pulse', name: '⚡ Plasma Pulse',        desc: 'Free All-In-One: Electric cyan-cobalt chroma, ion-arc boost, lightning web EMP & Thunder Rift Entry/Death.', tier: 'free_aio', allInOne: true, cardClass: 'skin-card-plasma', fxAnimId: 'lightning_rift' },
    { id: 'crimson_nova', name: '🔥 Crimson Nova',        desc: 'Free All-In-One: Molten crimson-amber chroma, meteor-jet boost, magma EMP & Orbital Meteor Entry/Death.', tier: 'free_aio', allInOne: true, cardClass: 'skin-card-crimson', fxAnimId: 'orbital_drop' },
    { id: 'cyber_matrix', name: '💠 Cyber Matrix',        desc: 'Free All-In-One: Matrix emerald-lime chroma, voxel-scan boost, hex-grid EMP & Cyber-Matrix Entry/Death.', tier: 'free_aio', allInOne: true, cardClass: 'skin-card-matrix', fxAnimId: 'cyber_holo' },
    { id: 'nebula_drift', name: '🔮 Nebula Drift',        desc: 'Free All-In-One: Ultraviolet-magenta chroma, spiral-vortex boost, gravity EMP & Galaxy Portal Entry/Death.', tier: 'free_aio', allInOne: true, cardClass: 'skin-card-nebula', fxAnimId: 'nebula_portal' },
    { id: 'void_chroma',  name: '🌌 Void Prismatic FX',   desc: 'Season #1 All-In-One: Full-spectrum rainbow chroma, singularity boost, lens EMP & Mini Black Hole Entry/Death.', tier: 'rank1', allInOne: true, cardClass: 'skin-card-void', fxAnimId: 'void_singularity' },
    { id: 'aether_helix', name: '❄️ Aether Ribbon',       desc: 'Top 5 All-In-One: Cryo-aurora chroma, double-helix plasma boost, frost-prism EMP & Aurora Curtain Entry/Death.', tier: 'top5', allInOne: true, cardClass: 'skin-card-aether', fxAnimId: 'aether_aurora' },
    { id: 'solar_crown',  name: '☀️ Solar Crown',         desc: 'Top 5 All-In-One: Molten gold-orange chroma, shock-diamond boost, flare EMP & Solar Supernova Entry/Death.', tier: 'top5', allInOne: true, cardClass: 'skin-card-solar', fxAnimId: 'solar_supernova' },
    { id: 'chrono_arc',   name: '⏳ Chrono Arc',          desc: 'Top 5 All-In-One: Quantum emerald chroma, warp-ring boost, clockwork EMP & Holographic Clock-Dial Entry/Death.', tier: 'top5', allInOne: true, cardClass: 'skin-card-chrono', fxAnimId: 'chrono_quantum' }
];
const SEASONAL_TOP5_SKIN_CYCLE = ['aether_helix', 'solar_crown', 'chrono_arc'];

const VEHICLE_FX_ANIMS = [
    { id: 'hyper_warp',       short: '🌌 Hyper-Warp',    name: '🌌 Hyper-Warp Tunnel',     tier: 'permanent', skinId: null },
    { id: 'lightning_rift',   short: '⚡ Thunder Rift',  name: '⚡ Thunder Rift Strike',   tier: 'permanent', skinId: null },
    { id: 'orbital_drop',     short: '☄️ Orbital Drop',  name: '☄️ Orbital Meteor Drop',   tier: 'permanent', skinId: null },
    { id: 'cyber_holo',       short: '💠 Cyber Scan',    name: '💠 Cyber-Matrix Scan',     tier: 'permanent', skinId: null },
    { id: 'nebula_portal',    short: '🔮 Galaxy Portal', name: '🔮 Nebula Galaxy Portal',  tier: 'permanent', skinId: null },
    { id: 'void_singularity', short: '🌌 Void Hole',     name: '🌌 Void Singularity',      tier: 'rank1',     skinId: 'void_chroma' },
    { id: 'aether_aurora',    short: '❄️ Aurora Veil',   name: '❄️ Aether Aurora Veil',    tier: 'top5',      skinId: 'aether_helix' },
    { id: 'solar_supernova',  short: '☀️ Supernova',     name: '☀️ Solar Crown Supernova', tier: 'top5',      skinId: 'solar_crown' },
    { id: 'chrono_quantum',   short: '⏳ Clockwork',     name: '⏳ Chrono Clockwork Rift', tier: 'top5',      skinId: 'chrono_arc' }
];

const SKIN_TO_FX_ANIM = {
    standard:     'hyper_warp',
    plasma_pulse: 'lightning_rift',
    crimson_nova: 'orbital_drop',
    cyber_matrix: 'cyber_holo',
    nebula_drift: 'nebula_portal',
    void_chroma:  'void_singularity',
    aether_helix: 'aether_aurora',
    solar_crown:  'solar_supernova',
    chrono_arc:   'chrono_quantum'
};
const FX_ANIM_TO_SEASON_SKIN = {
    void_singularity: 'void_chroma',
    aether_aurora:    'aether_helix',
    solar_supernova:  'solar_crown',
    chrono_quantum:   'chrono_arc'
};

const BIOME_THEMES = [
    { label: '🌌 Cyber Void',         unlockEpoch: 1,   horizonType: 'cyber',     skyTop: '#03050c', skyBot: '#0e1b3c', roadDark: '#090d16', roadLight: '#101626', curb: '#38bdf8', sun: '#38bdf8', weather: 'none' },
    { label: '🌧️ Monsoon Glare',      unlockEpoch: 15,  horizonType: 'monsoon',   skyTop: '#03080e', skyBot: '#0f2930', roadDark: '#070c12', roadLight: '#0d1721', curb: '#10b981', sun: '#10b981', weather: 'rain' },
    { label: '🔥 Solar Overdrive',    unlockEpoch: 30,  horizonType: 'solar',     skyTop: '#11040c', skyBot: '#38101c', roadDark: '#120810', roadLight: '#1d0d1a', curb: '#f59e0b', sun: '#f97316', weather: 'embers' },
    { label: '❄️ Cryo-Singularity',   unlockEpoch: 50,  horizonType: 'cryo',      skyTop: '#020916', skyBot: '#0a2e52', roadDark: '#081322', roadLight: '#0f2036', curb: '#7dd3fc', sun: '#bae6fd', weather: 'snow' },
    { label: '☣️ Bio-Luminescent',    unlockEpoch: 70,  horizonType: 'bio',       skyTop: '#020d08', skyBot: '#082a1c', roadDark: '#06120d', roadLight: '#0b1e16', curb: '#4ade80', sun: '#22c55e', weather: 'spores' },
    { label: '🩸 Crimson Eclipse',    unlockEpoch: 90,  horizonType: 'eclipse',   skyTop: '#080205', skyBot: '#290612', roadDark: '#100408', roadLight: '#1b080e', curb: '#f43f5e', sun: '#e11d48', weather: 'embers' },
    { label: '⚡ Tachyon Storm',      unlockEpoch: 110, horizonType: 'tachyon',   skyTop: '#070316', skyBot: '#220e4d', roadDark: '#0c071a', roadLight: '#150d2a', curb: '#c084fc', sun: '#eab308', weather: 'rain' },
    { label: '🏜️ Dune Mirage 2077',   unlockEpoch: 130, horizonType: 'dune',      skyTop: '#180a03', skyBot: '#462009', roadDark: '#160e07', roadLight: '#23170c', curb: '#fbbf24', sun: '#f59e0b', weather: 'spores' },
    { label: '🌸 Neo-Tokyo Sakura',   unlockEpoch: 150, horizonType: 'sakura',    skyTop: '#0a0416', skyBot: '#290d38', roadDark: '#10081a', roadLight: '#190d27', curb: '#f472b6', sun: '#ec4899', weather: 'petals' },
    { label: '🟢 Matrix Kernel',      unlockEpoch: 170, horizonType: 'matrix',    skyTop: '#000802', skyBot: '#04220c', roadDark: '#020c05', roadLight: '#05170a', curb: '#22c55e', sun: '#4ade80', weather: 'matrix' },
    { label: '🪐 Saturn Orbit',       unlockEpoch: 190, horizonType: 'saturn',    skyTop: '#020309', skyBot: '#0b1128', roadDark: '#070a14', roadLight: '#0e1424', curb: '#818cf8', sun: '#6366f1', weather: 'none' },
    { label: '🌋 Magma Caldera',      unlockEpoch: 210, horizonType: 'magma',     skyTop: '#120301', skyBot: '#380d04', roadDark: '#140604', roadLight: '#210b06', curb: '#fb923c', sun: '#ef4444', weather: 'embers' },
    { label: '⚪ Astral Monolith',    unlockEpoch: 230, horizonType: 'astral',    skyTop: '#060810', skyBot: '#151c2c', roadDark: '#0b0e16', roadLight: '#131824', curb: '#cbd5e1', sun: '#94a3b8', weather: 'snow' },
    { label: '✨ Cosmic Singularity', unlockEpoch: 251, horizonType: 'cosmic250', isEpoch250Special: true, skyTop: '#02000a', skyBot: '#13042b', roadDark: '#060212', roadLight: '#110529', curb: '#00f5d4', sun: '#ff007f', weather: 'cosmic' }
];

const DEFAULT_VEHICLE_CUST = {
    bodyPrimary: '#475569', bodySecondary: '#38bdf8', canopyColor: '#7dd3fc',
    empColor: '#38bdf8', boostColor: '#fbbf24', nitroSkin: 'standard',
    fxAnim: 'hyper_warp', fxColor: '#00f5d4'
};
const DEV_DEFAULT_CUST = {
    bodyPrimary: '#1a2236', bodySecondary: '#00f5d4', canopyColor: '#c77dff',
    empColor: '#00f5d4', boostColor: '#ff007f', nitroSkin: 'void_chroma',
    fxAnim: 'void_singularity', fxColor: '#00f5d4'
};
const GARAGE_PRESETS = {
    steel:    { bodyPrimary: '#1e293b', bodySecondary: '#38bdf8', canopyColor: '#7dd3fc', empColor: '#38bdf8', boostColor: '#fbbf24', fxColor: '#38bdf8' },
    cobalt:   { bodyPrimary: '#0f2544', bodySecondary: '#38bdf8', canopyColor: '#bae6fd', empColor: '#00f5d4', boostColor: '#38bdf8', fxColor: '#00f5d4' },
    crimson:  { bodyPrimary: '#360f18', bodySecondary: '#f43f5e', canopyColor: '#fda4af', empColor: '#ef4444', boostColor: '#fb923c', fxColor: '#f43f5e' },
    emerald:  { bodyPrimary: '#0b3024', bodySecondary: '#10b981', canopyColor: '#a7f3d0', empColor: '#10b981', boostColor: '#34d399', fxColor: '#10b981' },
    solar:    { bodyPrimary: '#33220a', bodySecondary: '#f59e0b', canopyColor: '#fde68a', empColor: '#f59e0b', boostColor: '#f97316', fxColor: '#fbbf24' },
    amethyst: { bodyPrimary: '#271242', bodySecondary: '#c084fc', canopyColor: '#e9d5ff', empColor: '#a855f7', boostColor: '#c084fc', fxColor: '#c084fc' }
};
const COLOR_CHANNEL_META = {
    bodyPrimary:   { label: '🎨 BODY PAINT',          swatches: ['#000000', '#0f172a', '#1e293b', '#0f2544', '#360f18', '#0b3024', '#33220a', '#271242', '#334155', '#4c1d95', '#7f1d1d', '#ffffff'] },
    bodySecondary: { label: '✨ TRIM & AERO',          swatches: ['#38bdf8', '#00f5d4', '#10b981', '#f59e0b', '#f43f5e', '#c084fc', '#e2e8f0', '#fb923c', '#22d3ee', '#a3e635', '#ec4899', '#facc15'] },
    canopyColor:   { label: '🪟 CANOPY GLASS',         swatches: ['#7dd3fc', '#bae6fd', '#c77dff', '#a7f3d0', '#fde68a', '#fda4af', '#e9d5ff', '#000000', '#67e8f9', '#fb7185', '#fef08a', '#ffffff'] },
    empColor:      { label: '⚡ EMP & LANE RAIL',      swatches: ['#38bdf8', '#00f5d4', '#10b981', '#c084fc', '#f59e0b', '#f43f5e', '#ffffff', '#60a5fa', '#2dd4bf', '#a855f7', '#facc15', '#fb7185'] },
    boostColor:    { label: '🔥 NITRO & UNDER-RING',   swatches: ['#fbbf24', '#f97316', '#38bdf8', '#00f5d4', '#10b981', '#f43f5e', '#c084fc', '#ffffff', '#ef4444', '#eab308', '#ec4899', '#22c55e'] },
    fxColor:       { label: '🌀 STANDARD WARP FX COLOR', swatches: ['#00f5d4', '#38bdf8', '#f43f5e', '#fbbf24', '#c084fc', '#10b981', '#ff007f', '#f97316', '#22d3ee', '#a3e635', '#818cf8', '#ffffff'] }
};

const DIFFICULTY_PRESETS = {
    easy:   { label: 'Easy',     speedMul: 0.72, spawnMeters: 32.0, hitboxScale: 0.78, scoreMul: 1.0, nitroRegen: 6.8, empRegen: 4.8, pickupSpacing: 21.0, pickupScale: 1.00 },
    normal: { label: 'Normal',   speedMul: 0.84, spawnMeters: 26.5, hitboxScale: 0.84, scoreMul: 1.2, nitroRegen: 4.2, empRegen: 3.0, pickupSpacing: 25.0, pickupScale: 0.86 },
    hard:   { label: 'Hard',     speedMul: 0.95, spawnMeters: 22.5, hitboxScale: 0.89, scoreMul: 1.5, nitroRegen: 2.3, empRegen: 1.6, pickupSpacing: 29.0, pickupScale: 0.74 },
    void:   { label: 'Void Max', speedMul: 1.06, spawnMeters: 19.0, hitboxScale: 0.93, scoreMul: 2.0, nitroRegen: 1.1, empRegen: 0.7, pickupSpacing: 34.0, pickupScale: 0.62 }
};

const GRAPHICS_PRESETS = {
    low:    { title: 'Low',    resScale: 0.75, roadSlices: 18, particles: 0.25, bloom: false, shake: false, transitions: true, scanlines: false, pillars: false, reflections: false, speedLines: false, hudBoxes: true, legacyModels: false },
    medium: { title: 'Medium', resScale: 1.00, roadSlices: 26, particles: 0.65, bloom: true,  shake: true,  transitions: true, scanlines: false, pillars: true,  reflections: false, speedLines: false, hudBoxes: true, legacyModels: false },
    high:   { title: 'High',   resScale: 1.00, roadSlices: 36, particles: 1.00, bloom: true,  shake: true,  transitions: true, scanlines: false, pillars: true,  reflections: true,  speedLines: true,  hudBoxes: true, legacyModels: false },
    ultra:  { title: 'Ultra',  resScale: 1.00, roadSlices: 48, particles: 1.50, bloom: true,  shake: true,  transitions: true, scanlines: false, pillars: true,  reflections: true,  speedLines: true,  hudBoxes: true, legacyModels: false }
};

const GFX_TOGGLE_META = [
    { k: 'bloom', lbl: '💡 Glow' }, { k: 'shake', lbl: '📳 Shake' }, { k: 'transitions', lbl: '🌀 FX Anim' },
    { k: 'scanlines', lbl: '📺 Scanline' }, { k: 'pillars', lbl: '🏛️ Scenery' }, { k: 'reflections', lbl: '✨ Road Sheen' },
    { k: 'speedLines', lbl: '💨 Warp Lines' }, { k: 'hudBoxes', lbl: '📦 YOLO Boxes' }, { k: 'legacyModels', lbl: '👾 Legacy' }
];

const OPTIC_FILTER_META = [
    { k: 'filter-standard',  lbl: 'Standard',     atmo: '' },
    { k: 'filter-bw',        lbl: 'B&W Noir',     atmo: '' },
    { k: 'filter-negative',  lbl: 'Negative',     atmo: '' },
    { k: 'filter-warm',      lbl: 'Warm',         atmo: 'atmo-warm' },
    { k: 'filter-vintage',   lbl: 'Vintage',      atmo: 'atmo-vintage' },
    { k: 'filter-cinematic', lbl: 'Cinematic',    atmo: 'atmo-cinematic' },
    { k: 'filter-nightvis',  lbl: 'Night Vision', atmo: 'atmo-nightvis' },
    { k: 'filter-blueprint', lbl: 'Blueprint',    atmo: 'atmo-blueprint' }
];
const VALID_FILTERS = new Set(OPTIC_FILTER_META.map(f => f.k));

const IDD_HAZARD_CLASSES = [
    { id: 0, name: 'auto_rickshaw', speedMul: 0.55, color: '#f59e0b', roof: '#1e293b', points: 120 },
    { id: 1, name: 'bus_truck',     speedMul: 0.45, color: '#ef4444', roof: '#450a0a', points: 180 },
    { id: 2, name: 'car',           speedMul: 0.65, color: '#38bdf8', roof: '#0c4a6e', points: 140 },
    { id: 3, name: 'two_wheeler',   speedMul: 0.75, color: '#a855f7', roof: '#3b0764', points: 160 },
    { id: 4, name: 'pedestrian',    speedMul: 0.12, color: '#fb7185', roof: '#881337', points: 200 },
    { id: 5, name: 'stray_animal',  speedMul: 0.08, color: '#fbbf24', roof: '#78350f', points: 190 },
    { id: 6, name: 'pothole',       speedMul: 0.00, color: '#64748b', roof: '#0f172a', points: 100, flat: true },
    { id: 7, name: 'speed_bump',    speedMul: 0.00, color: '#eab308', roof: '#422006', points: 90,  flat: true }
];

const REAL_LIFE_HAZARD_DIMS = {
    0: { w: 20, h: 22 }, 1: { w: 28, h: 29 }, 2: { w: 24, h: 21 }, 3: { w: 13, h: 21 },
    4: { w: 13, h: 22 }, 5: { w: 18, h: 17 }, 6: { w: 22, h: 10 }, 7: { w: 26, h: 9 }
};
const CLASS_SCALE_STOPPERS = {
    0: { laneFrac: 0.38, zStop: 2.25, unitW: 20 }, 1: { laneFrac: 0.48, zStop: 2.35, unitW: 28 },
    2: { laneFrac: 0.44, zStop: 2.20, unitW: 24 }, 3: { laneFrac: 0.26, zStop: 2.30, unitW: 13 },
    4: { laneFrac: 0.24, zStop: 2.35, unitW: 13 }, 5: { laneFrac: 0.27, zStop: 2.40, unitW: 18 },
    6: { laneFrac: 0.46, zStop: 2.20, unitW: 22 }, 7: { laneFrac: 0.56, zStop: 2.15, unitW: 26 },
    pickup: { laneFrac: 0.22, zStop: 2.30, unitW: 12 },
    // Bold stately scale for roadside pedestals — grows smoothly right past your car!
    prop:   { laneFrac: 0.72, zStop: 2.25, unitW: 24 }
};

function toArraySafe(val) {
    if (Array.isArray(val)) return val.filter(Boolean);
    if (val && typeof val === 'object') return Object.values(val).filter(Boolean);
    return [];
}
function lsGet(k, fb = '') { try { const v = localStorage.getItem(k); return v === null ? fb : v; } catch (e) { return fb; } }
function lsSet(k, v) { try { localStorage.setItem(k, v); } catch (e) {} }
function lsRemove(k) { try { localStorage.removeItem(k); } catch (e) {} }
function lsGetJson(k, fb) { try { const r = localStorage.getItem(k); return r ? (JSON.parse(r) ?? fb) : fb; } catch (e) { return fb; } }

(function purgeLegacyLocalCachesOnce() {
    try {
        Object.keys(localStorage).forEach(k => {
            if (k.startsWith('roadsense_v3_') || k.startsWith('roadsense_v4_') || k.startsWith('rs_v5_')) {
                try { localStorage.removeItem(k); } catch (e) {}
            }
        });
        if ('indexedDB' in window && indexedDB.deleteDatabase) {
            indexedDB.deleteDatabase('RoadSenseCustomSongsDB_v3');
            indexedDB.deleteDatabase('RoadSenseLocalDB_v4');
            indexedDB.deleteDatabase('RoadSenseAudioTracks_v5');
        }
    } catch (e) {}
})();

let songsIdbPromise = null;
function openSongsIDB() {
    if (!('indexedDB' in window)) return Promise.reject(new Error('IndexedDB unavailable'));
    if (songsIdbPromise) return songsIdbPromise;
    songsIdbPromise = new Promise((res, rej) => {
        const req = indexedDB.open(C.SONGS_IDB_NAME, 1);
        req.onupgradeneeded = e => {
            const db = e.target.result;
            if (!db.objectStoreNames.contains('songs')) db.createObjectStore('songs', { keyPath: 'uid' });
        };
        req.onsuccess = () => res(req.result);
        req.onerror = () => { songsIdbPromise = null; rej(req.error); };
    });
    return songsIdbPromise;
}

function getSeasonFeaturedSkin(sNum) {
    const id = SEASONAL_TOP5_SKIN_CYCLE[(Math.max(1, sNum) - 1) % SEASONAL_TOP5_SKIN_CYCLE.length];
    return SEASON_FX_SKINS.find(s => s.id === id) || SEASON_FX_SKINS[6];
}

function getSkinChromaPalette(skinId, cust, now) {
    if (skinId === 'void_chroma') {
        const h1 = (now * 0.14) % 360, h2 = (h1 + 118) % 360, h3 = (h1 + 235) % 360;
        return {
            isAllInOne: true,
            primaryGlow: `hsl(${h1.toFixed(1)},100%,60%)`, secondaryGlow: `hsl(${h2.toFixed(1)},100%,64%)`, tertiaryGlow: `hsl(${h3.toFixed(1)},100%,68%)`,
            bodyTint: `hsla(${h1.toFixed(1)},95%,54%,0.48)`, bodyMidTint: `hsla(${h3.toFixed(1)},95%,50%,0.38)`,
            canopyTop: `hsl(${h2.toFixed(1)},96%,72%)`, canopyMid: `hsla(${h3.toFixed(1)},85%,24%,0.92)`,
            tailColor: `hsl(${h3.toFixed(1)},100%,62%)`, railColor: `hsl(${h3.toFixed(1)},100%,62%)`, railFill: `hsla(${h3.toFixed(1)},95%,58%,0.15)`,
            empPrimary: `hsl(${h1.toFixed(1)},100%,60%)`, empSecondary: `hsl(${h2.toFixed(1)},100%,66%)`, empFlash: `hsla(${h2.toFixed(1)},95%,58%,0.28)`,
            underglow: `hsla(${h1.toFixed(1)},100%,58%,0.44)`, radarDot: `hsl(${h1.toFixed(1)},100%,64%)`
        };
    }
    if (skinId === 'plasma_pulse') {
        const w = Math.sin(now * 0.0036), h1 = 198 + w * 22, h2 = 224 - w * 20;
        return {
            isAllInOne: true,
            primaryGlow: `hsl(${h1.toFixed(1)},100%,62%)`, secondaryGlow: `hsl(${h2.toFixed(1)},100%,68%)`, tertiaryGlow: '#e0f2fe',
            bodyTint: `hsla(${h1.toFixed(1)},92%,46%,0.40)`, bodyMidTint: `hsla(${h2.toFixed(1)},86%,38%,0.32)`,
            canopyTop: `hsl(${h1.toFixed(1)},100%,78%)`, canopyMid: `hsla(${h2.toFixed(1)},80%,18%,0.92)`,
            tailColor: '#38bdf8', railColor: `hsl(${h1.toFixed(1)},100%,62%)`, railFill: `hsla(${h1.toFixed(1)},95%,56%,0.13)`,
            empPrimary: `hsl(${h1.toFixed(1)},100%,64%)`, empSecondary: '#ffffff', empFlash: `hsla(${h1.toFixed(1)},95%,60%,0.24)`,
            underglow: `hsla(${h1.toFixed(1)},100%,58%,0.40)`, radarDot: '#38bdf8'
        };
    }
    if (skinId === 'crimson_nova') {
        const w = Math.sin(now * 0.0035), h1 = 352 + w * 16, h2 = 24 + (1 - w) * 14;
        return {
            isAllInOne: true,
            primaryGlow: `hsl(${(h1 % 360).toFixed(1)},100%,58%)`, secondaryGlow: `hsl(${h2.toFixed(1)},100%,58%)`, tertiaryGlow: '#fef08a',
            bodyTint: `hsla(${(h1 % 360).toFixed(1)},94%,44%,0.42)`, bodyMidTint: `hsla(${h2.toFixed(1)},92%,36%,0.32)`,
            canopyTop: `hsl(${h2.toFixed(1)},100%,74%)`, canopyMid: `hsla(${(h1 % 360).toFixed(1)},82%,16%,0.92)`,
            tailColor: '#ff1e42', railColor: `hsl(${(h1 % 360).toFixed(1)},98%,58%)`, railFill: `hsla(${(h1 % 360).toFixed(1)},94%,52%,0.13)`,
            empPrimary: `hsl(${(h1 % 360).toFixed(1)},100%,58%)`, empSecondary: `hsl(${h2.toFixed(1)},100%,62%)`, empFlash: `hsla(${(h1 % 360).toFixed(1)},96%,52%,0.25)`,
            underglow: `hsla(${(h1 % 360).toFixed(1)},100%,52%,0.40)`, radarDot: '#f43f5e'
        };
    }
    if (skinId === 'cyber_matrix') {
        const w = Math.sin(now * 0.0038), h1 = 138 + w * 18, h2 = 160 - w * 18;
        return {
            isAllInOne: true,
            primaryGlow: `hsl(${h1.toFixed(1)},96%,54%)`, secondaryGlow: `hsl(${h2.toFixed(1)},100%,62%)`, tertiaryGlow: '#dcfce7',
            bodyTint: `hsla(${h1.toFixed(1)},90%,38%,0.42)`, bodyMidTint: `hsla(${h2.toFixed(1)},86%,28%,0.32)`,
            canopyTop: `hsl(${h2.toFixed(1)},100%,74%)`, canopyMid: `hsla(${h1.toFixed(1)},82%,14%,0.92)`,
            tailColor: '#4ade80', railColor: `hsl(${h1.toFixed(1)},96%,54%)`, railFill: `hsla(${h1.toFixed(1)},92%,48%,0.13)`,
            empPrimary: `hsl(${h1.toFixed(1)},100%,55%)`, empSecondary: '#bbf7d0', empFlash: `hsla(${h1.toFixed(1)},95%,50%,0.24)`,
            underglow: `hsla(${h1.toFixed(1)},96%,50%,0.40)`, radarDot: '#22c55e'
        };
    }
    if (skinId === 'nebula_drift') {
        const w = Math.sin(now * 0.0032), h1 = 278 + w * 26, h2 = 324 - w * 24;
        return {
            isAllInOne: true,
            primaryGlow: `hsl(${h1.toFixed(1)},96%,64%)`, secondaryGlow: `hsl(${h2.toFixed(1)},100%,64%)`, tertiaryGlow: '#f5d0fe',
            bodyTint: `hsla(${h1.toFixed(1)},88%,46%,0.42)`, bodyMidTint: `hsla(${h2.toFixed(1)},86%,40%,0.32)`,
            canopyTop: `hsl(${h2.toFixed(1)},100%,78%)`, canopyMid: `hsla(${h1.toFixed(1)},78%,18%,0.92)`,
            tailColor: `hsl(${h2.toFixed(1)},100%,64%)`, railColor: `hsl(${h1.toFixed(1)},96%,64%)`, railFill: `hsla(${h1.toFixed(1)},92%,58%,0.14)`,
            empPrimary: `hsl(${h1.toFixed(1)},100%,64%)`, empSecondary: `hsl(${h2.toFixed(1)},100%,68%)`, empFlash: `hsla(${h2.toFixed(1)},95%,58%,0.25)`,
            underglow: `hsla(${h1.toFixed(1)},96%,58%,0.40)`, radarDot: '#c084fc'
        };
    }
    if (skinId === 'aether_helix') {
        const w = Math.sin(now * 0.0032), h1 = 186 + w * 34, h2 = 258 - w * 32;
        return {
            isAllInOne: true,
            primaryGlow: `hsl(${h1.toFixed(1)},98%,62%)`, secondaryGlow: `hsl(${h2.toFixed(1)},96%,70%)`, tertiaryGlow: '#e0f2fe',
            bodyTint: `hsla(${h1.toFixed(1)},90%,48%,0.40)`, bodyMidTint: `hsla(${h2.toFixed(1)},86%,44%,0.32)`,
            canopyTop: `hsl(${h1.toFixed(1)},100%,78%)`, canopyMid: `hsla(${h2.toFixed(1)},75%,22%,0.92)`,
            tailColor: `hsl(${h2.toFixed(1)},100%,68%)`, railColor: `hsl(${h1.toFixed(1)},98%,62%)`, railFill: `hsla(${h1.toFixed(1)},92%,56%,0.13)`,
            empPrimary: `hsl(${h1.toFixed(1)},100%,62%)`, empSecondary: `hsl(${h2.toFixed(1)},98%,72%)`, empFlash: `hsla(${h1.toFixed(1)},95%,60%,0.26)`,
            underglow: `hsla(${h1.toFixed(1)},95%,58%,0.40)`, radarDot: `hsl(${h1.toFixed(1)},100%,66%)`
        };
    }
    if (skinId === 'solar_crown') {
        const w = Math.sin(now * 0.0036), h1 = 38 + w * 18, h2 = 6 + (1 - w) * 14;
        return {
            isAllInOne: true,
            primaryGlow: `hsl(${h1.toFixed(1)},100%,58%)`, secondaryGlow: `hsl(${h2.toFixed(1)},100%,58%)`, tertiaryGlow: '#fef9c3',
            bodyTint: `hsla(${h1.toFixed(1)},96%,48%,0.42)`, bodyMidTint: `hsla(${h2.toFixed(1)},92%,40%,0.32)`,
            canopyTop: `hsl(${h1.toFixed(1)},100%,76%)`, canopyMid: `hsla(${h2.toFixed(1)},82%,20%,0.92)`,
            tailColor: `hsl(${h2.toFixed(1)},100%,56%)`, railColor: `hsl(${h1.toFixed(1)},100%,58%)`, railFill: `hsla(${h1.toFixed(1)},96%,54%,0.13)`,
            empPrimary: `hsl(${h1.toFixed(1)},100%,58%)`, empSecondary: `hsl(${h2.toFixed(1)},100%,60%)`, empFlash: `hsla(${h1.toFixed(1)},100%,56%,0.25)`,
            underglow: `hsla(${h1.toFixed(1)},100%,54%,0.40)`, radarDot: `hsl(${h1.toFixed(1)},100%,62%)`
        };
    }
    if (skinId === 'chrono_arc') {
        const w = Math.sin(now * 0.0038), h1 = 152 + w * 24, h2 = 172 - w * 26;
        return {
            isAllInOne: true,
            primaryGlow: `hsl(${h1.toFixed(1)},96%,54%)`, secondaryGlow: `hsl(${h2.toFixed(1)},100%,64%)`, tertiaryGlow: '#fef08a',
            bodyTint: `hsla(${h1.toFixed(1)},92%,42%,0.40)`, bodyMidTint: `hsla(${h2.toFixed(1)},88%,38%,0.30)`,
            canopyTop: `hsl(${h2.toFixed(1)},100%,74%)`, canopyMid: `hsla(${h1.toFixed(1)},78%,16%,0.92)`,
            tailColor: `hsl(${h1.toFixed(1)},100%,56%)`, railColor: `hsl(${h1.toFixed(1)},96%,54%)`, railFill: `hsla(${h1.toFixed(1)},94%,50%,0.13)`,
            empPrimary: `hsl(${h1.toFixed(1)},98%,55%)`, empSecondary: '#fde047', empFlash: `hsla(${h1.toFixed(1)},95%,52%,0.25)`,
            underglow: `hsla(${h1.toFixed(1)},95%,52%,0.40)`, radarDot: `hsl(${h1.toFixed(1)},100%,60%)`
        };
    }
    const sec = (cust && cust.bodySecondary) || '#38bdf8';
    const emp = (cust && cust.empColor) || '#38bdf8';
    const can = (cust && cust.canopyColor) || '#7dd3fc';
    return {
        isAllInOne: false,
        primaryGlow: sec, secondaryGlow: emp, tertiaryGlow: '#e0f2fe',
        bodyTint: colorWithAlpha(sec, 0.28), bodyMidTint: '#090d16',
        canopyTop: can, canopyMid: '#0f172a',
        tailColor: '#f43f5e', railColor: emp, railFill: colorWithAlpha(emp, 0.12),
        empPrimary: emp, empSecondary: '#e0f2fe', empFlash: emp,
        underglow: colorWithAlpha(sec, 0.34), radarDot: sec
    };
}

function getFxAnimPalette(animId, cust, now) {
    const skin = (cust && cust.nitroSkin) || 'standard';
    const skinChroma = getSkinChromaPalette(skin, cust, now);
    if (skinChroma.isAllInOne) {
        return {
            isChroma: true,
            primary: skinChroma.primaryGlow,
            secondary: skinChroma.secondaryGlow,
            tertiary: skinChroma.tertiaryGlow,
            core: '#ffffff'
        };
    }
    const baseHex = normalizeHexColor(cust && cust.fxColor, DEFAULT_VEHICLE_CUST.fxColor);
    const hsl = hexToHsl(baseHex);
    const brightSat = hsl.s < 12 ? 12 : Math.max(68, hsl.s);
    const pri = hsl.l < 22 ? hslToHex(hsl.h, brightSat, 52) : baseHex;
    const sec = hslToHex((hsl.h + 42) % 360, Math.min(100, brightSat + 8), Math.max(54, Math.min(72, hsl.l + 10)));
    const tert = hslToHex((hsl.h + 320) % 360, Math.min(100, brightSat), Math.max(60, Math.min(82, hsl.l + 18)));
    return { isChroma: false, primary: pri, secondary: sec, tertiary: tert, core: '#ffffff' };
}

function getDefaultGlobalSettings() {
    return {
        difficulty: 'easy', autoCycleBiomes: true, selectedBiomeIdx: 0, updatedAt: 0,
        audio: { master: 0.95, music: 0.90, menuMusic: 0.85, engine: 0.80, sfx: 0.92, uiClick: 0.85, ostMode: 'synth' },
        controls: {
            mobileMode: 'buttons', doubleTapNitro: true, invertGyro: false, gyroSensitivity: 0.65,
            binds: { left: ['a', 'arrowleft'], right: ['d', 'arrowright'], nitro: ['shift', 'w', 'arrowup'], brake: ['s', 'arrowdown'], emp: [' ', 'e'], hideui: ['h'] }
        },
        graphics: {
            preset: 'medium', filter: 'filter-standard', resScale: 1.00, roadSlices: 26, particles: 0.65,
            bloom: true, shake: true, transitions: true, scanlines: false, pillars: true, reflections: false, speedLines: false, hudBoxes: true, legacyModels: false
        }
    };
}

function sanitizeGlobalSettings(raw, isDev = false) {
    const def = getDefaultGlobalSettings();
    const r = (raw && typeof raw === 'object') ? raw : {};
    const ra = (r.audio && typeof r.audio === 'object') ? r.audio : {};
    const rc = (r.controls && typeof r.controls === 'object') ? r.controls : {};
    const rb = (rc.binds && typeof rc.binds === 'object') ? rc.binds : {};
    const rg = (r.graphics && typeof r.graphics === 'object') ? r.graphics : {};

    const clampNum = (v, min, max, fb, decimals = 3) => {
        const n = Number(v);
        if (!Number.isFinite(n)) return fb;
        const c = Math.max(min, Math.min(max, n));
        const p = Math.pow(10, decimals);
        return Math.round(c * p) / p;
    };
    const sanitizeBind = (arr, fb) => {
        const list = toArraySafe(arr)
            .map(x => String(x || '').toLowerCase())
            .filter(s => s.length >= 1 && s.length <= 16)
            .slice(0, 4);
        return list.length ? [...new Set(list)] : [...fb];
    };

    const rawOst = String(ra.ostMode || 'synth');
    const ostMode = (rawOst === 'custom' || (rawOst === 'mitadru' && isDev)) ? rawOst : 'synth';
    const rawMob = String(rc.mobileMode || 'buttons');
    const mobileMode = (rawMob === 'drag' || rawMob === 'tilt') ? rawMob : 'buttons';
    const rawPreset = String(rg.preset || 'medium');
    const preset = (rawPreset === 'low' || rawPreset === 'medium' || rawPreset === 'high' || rawPreset === 'ultra' || rawPreset === 'custom') ? rawPreset : 'medium';

    return {
        difficulty: DIFFICULTY_PRESETS[r.difficulty] ? r.difficulty : def.difficulty,
        autoCycleBiomes: r.autoCycleBiomes !== undefined ? Boolean(r.autoCycleBiomes) : def.autoCycleBiomes,
        selectedBiomeIdx: clampNum(r.selectedBiomeIdx, 0, 13, def.selectedBiomeIdx, 0),
        updatedAt: Math.max(0, Math.round(Number(r.updatedAt) || 0)),
        audio: {
            master: clampNum(ra.master, 0, 1, def.audio.master, 3),
            music: clampNum(ra.music, 0, 1, def.audio.music, 3),
            menuMusic: clampNum(ra.menuMusic, 0, 1, def.audio.menuMusic, 3),
            engine: clampNum(ra.engine, 0, 1, def.audio.engine, 3),
            sfx: clampNum(ra.sfx, 0, 1, def.audio.sfx, 3),
            uiClick: clampNum(ra.uiClick, 0, 1, def.audio.uiClick, 3),
            ostMode
        },
        controls: {
            mobileMode,
            doubleTapNitro: rc.doubleTapNitro !== undefined ? Boolean(rc.doubleTapNitro) : def.controls.doubleTapNitro,
            invertGyro: rc.invertGyro !== undefined ? Boolean(rc.invertGyro) : def.controls.invertGyro,
            gyroSensitivity: clampNum(rc.gyroSensitivity, 0.2, 1.0, def.controls.gyroSensitivity, 3),
            binds: {
                left: sanitizeBind(rb.left, def.controls.binds.left),
                right: sanitizeBind(rb.right, def.controls.binds.right),
                nitro: sanitizeBind(rb.nitro, def.controls.binds.nitro),
                brake: sanitizeBind(rb.brake, def.controls.binds.brake),
                emp: sanitizeBind(rb.emp, def.controls.binds.emp),
                hideui: sanitizeBind(rb.hideui, def.controls.binds.hideui)
            }
        },
        graphics: {
            preset,
            filter: VALID_FILTERS.has(rg.filter) ? rg.filter : def.graphics.filter,
            resScale: clampNum(rg.resScale, 0.6, 1.0, def.graphics.resScale, 2),
            roadSlices: clampNum(rg.roadSlices, 16, 48, def.graphics.roadSlices, 0),
            particles: clampNum(rg.particles, 0, 1.5, def.graphics.particles, 2),
            bloom: rg.bloom !== undefined ? Boolean(rg.bloom) : def.graphics.bloom,
            shake: rg.shake !== undefined ? Boolean(rg.shake) : def.graphics.shake,
            transitions: rg.transitions !== undefined ? Boolean(rg.transitions) : def.graphics.transitions,
            scanlines: rg.scanlines !== undefined ? Boolean(rg.scanlines) : def.graphics.scanlines,
            pillars: rg.pillars !== undefined ? Boolean(rg.pillars) : def.graphics.pillars,
            reflections: rg.reflections !== undefined ? Boolean(rg.reflections) : def.graphics.reflections,
            speedLines: rg.speedLines !== undefined ? Boolean(rg.speedLines) : def.graphics.speedLines,
            hudBoxes: rg.hudBoxes !== undefined ? Boolean(rg.hudBoxes) : def.graphics.hudBoxes,
            legacyModels: rg.legacyModels !== undefined ? Boolean(rg.legacyModels) : def.graphics.legacyModels
        }
    };
}

function loadAccountSettingsLocal(uid, isDev = false) {
    if (!uid || !/^\d{17}$/.test(uid)) return null;
    const raw = lsGetJson(C.LS_ACC_CFG_PREFIX + uid, null);
    return raw ? sanitizeGlobalSettings(raw, isDev) : null;
}
function saveAccountSettingsLocal(uid, settingsObj, isDev = false) {
    if (!uid || !/^\d{17}$/.test(uid)) return;
    lsSet(C.LS_ACC_CFG_PREFIX + uid, JSON.stringify(sanitizeGlobalSettings(settingsObj, isDev)));
}
function removeAccountSettingsLocal(uid) {
    if (!uid || !/^\d{17}$/.test(uid)) return;
    lsRemove(C.LS_ACC_CFG_PREFIX + uid);
}

function loadAccountFxLocal(uid) {
    if (!uid || !/^\d{17}$/.test(uid)) return null;
    const raw = lsGetJson(C.LS_ACC_FX_PREFIX + uid, null);
    if (!raw || typeof raw !== 'object') return null;
    return {
        fxAnim: VEHICLE_FX_ANIMS.some(a => a.id === raw.fxAnim) ? raw.fxAnim : DEFAULT_VEHICLE_CUST.fxAnim,
        fxColor: normalizeHexColor(raw.fxColor, DEFAULT_VEHICLE_CUST.fxColor)
    };
}
function saveAccountFxLocal(uid, fxAnim, fxColor) {
    if (!uid || !/^\d{17}$/.test(uid)) return;
    lsSet(C.LS_ACC_FX_PREFIX + uid, JSON.stringify({
        fxAnim: VEHICLE_FX_ANIMS.some(a => a.id === fxAnim) ? fxAnim : DEFAULT_VEHICLE_CUST.fxAnim,
        fxColor: normalizeHexColor(fxColor, DEFAULT_VEHICLE_CUST.fxColor)
    }));
}
function removeAccountFxLocal(uid) {
    if (!uid || !/^\d{17}$/.test(uid)) return;
    lsRemove(C.LS_ACC_FX_PREFIX + uid);
}

const initialSavedUid = lsGet(C.LS_ACTIVE_UID, '');
const initialGlobalSettings = (() => {
    if (/^\d{17}$/.test(initialSavedUid)) {
        const perAcc = loadAccountSettingsLocal(initialSavedUid, initialSavedUid === C.CANONICAL_DEV_UID);
        if (perAcc) return perAcc;
    }
    return sanitizeGlobalSettings(lsGetJson(C.LS_DEVICE_CFG, null), false);
})();

function saveGlobalSettings(syncCloud = true) {
    const acc = RS.state.activeAccount;
    const isDev = Boolean(acc && acc.isDev);
    const clean = sanitizeGlobalSettings({ ...RS.state.globalSettings, updatedAt: Date.now() }, isDev);
    RS.state.globalSettings = clean;
    lsSet(C.LS_DEVICE_CFG, JSON.stringify(sanitizeGlobalSettings(clean, false)));
    if (acc && acc.uid) {
        acc.settings = clean;
        saveAccountSettingsLocal(acc.uid, clean, isDev);
        if (syncCloud && RS.cloud && RS.cloud.scheduleAccountSettingsSync) {
            RS.cloud.scheduleAccountSettingsSync();
        }
    }
}

const canvas = document.getElementById('gameCanvas');
const ctx = canvas.getContext('2d', { alpha: false, desynchronized: false });
const radarCanvas = document.getElementById('miniRadarCanvas');
const rCtx = radarCanvas.getContext('2d');
const garageCanvas = document.getElementById('garagePreviewCanvas');
const gCtx = garageCanvas ? garageCanvas.getContext('2d') : null;

const STAR_COLORS = ['#ffffff', '#7dd3fc', '#f472b6', '#c084fc', '#fde68a', '#00f5d4'];
const initialStars = [];
for (let i = 0; i < 90; i++) {
    initialStars.push({ x: Math.random(), y: Math.random() * 0.405, s: Math.random() * 1.7 + 0.55, sp: Math.random() * 0.24 + 0.05, col: STAR_COLORS[i % STAR_COLORS.length] });
}

const domCache = {};
function setTextCached(id, val) {
    const s = String(val);
    if (domCache[id] === s) return;
    domCache[id] = s;
    const el = document.getElementById(id);
    if (el) el.innerText = s;
}
function setWidthCached(id, wStr) {
    const k = id + '_w';
    if (domCache[k] === wStr) return;
    domCache[k] = wStr;
    const el = document.getElementById(id);
    if (el) el.style.width = wStr;
}
function escapeHtml(s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
function formatUidSpaced(uid) {
    const s = String(uid || '').replace(/\D/g, '');
    return s.length !== 17 ? s : `${s.slice(0, 4)} ${s.slice(4, 8)} ${s.slice(8, 12)} ${s.slice(12)}`;
}
function formatRelativeTime(ts) {
    const t = Number(ts) || 0;
    if (!t) return 'Live';
    const diff = Math.max(0, Date.now() - t);
    if (diff < 45000) return 'Just now';
    const mins = Math.floor(diff / 60000);
    if (mins < 60) return `${mins}m ago`;
    const hrs = Math.floor(mins / 60);
    if (hrs < 24) return `${hrs}h ago`;
    const days = Math.floor(hrs / 24);
    if (days < 14) return `${days}d ago`;
    return new Date(t).toLocaleDateString();
}
function formatCountdown(ms) {
    const sec = Math.max(0, Math.floor(ms / 1000));
    const d = Math.floor(sec / 86400), h = Math.floor((sec % 86400) / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
    if (d > 0) return `${d}d ${String(h).padStart(2, '0')}h`;
    if (h > 0) return `${h}h ${String(m).padStart(2, '0')}m`;
    return `${m}m ${String(s).padStart(2, '0')}s`;
}
function showToast(msg, tone = 'info') {
    const box = document.getElementById('toastContainer');
    if (!box) return;
    const el = document.createElement('div');
    el.className = `toast-pill mono ${tone === 'ok' ? 'toast-ok' : (tone === 'err' ? 'toast-err' : '')}`;
    el.innerText = msg;
    box.appendChild(el);
    while (box.children.length > 3) box.removeChild(box.firstChild);
    setTimeout(() => { el.style.opacity = '0'; el.style.transition = 'opacity 0.25s ease'; setTimeout(() => el.remove(), 260); }, 2800);
}

function copyTextReliable(text) {
    const str = String(text || '');
    if (!str) return Promise.resolve(false);
    const execFallback = () => {
        try {
            const ta = document.createElement('textarea');
            ta.value = str; ta.setAttribute('readonly', '');
            ta.style.position = 'fixed'; ta.style.top = '0'; ta.style.left = '0';
            ta.style.opacity = '0'; ta.style.pointerEvents = 'none';
            document.body.appendChild(ta);
            ta.focus(); ta.select(); ta.setSelectionRange(0, str.length);
            const ok = document.execCommand('copy');
            document.body.removeChild(ta);
            return Boolean(ok);
        } catch (e) { return false; }
    };
    if (window.isSecureContext && navigator.clipboard && navigator.clipboard.writeText) {
        return navigator.clipboard.writeText(str).then(() => true).catch(() => execFallback());
    }
    return Promise.resolve(execFallback());
}

let confirmModalResolver = null;
function askConfirm({ title, body, okLabel = 'Confirm', danger = true }) {
    return new Promise(resolve => {
        confirmModalResolver = resolve;
        document.getElementById('confirmModalTitle').innerText = title || 'Confirm';
        document.getElementById('confirmModalBody').innerText = body || '';
        const okBtn = document.getElementById('confirmModalOkBtn');
        okBtn.innerText = okLabel;
        okBtn.className = danger ? 'btn btn-sm btn-danger' : 'btn btn-sm btn-sky active';
        document.getElementById('confirmModal').style.display = 'flex';
        if (RS.syncCursorVisibility) RS.syncCursorVisibility();
    });
}
function resolveConfirmModal(accepted) {
    document.getElementById('confirmModal').style.display = 'none';
    const r = confirmModalResolver;
    confirmModalResolver = null;
    if (RS.syncCursorVisibility) RS.syncCursorVisibility();
    if (r) r(Boolean(accepted));
}

function isStandalonePwa() {
    try {
        return Boolean(
            (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) ||
            (window.matchMedia && window.matchMedia('(display-mode: fullscreen)').matches) ||
            window.navigator.standalone === true
        );
    } catch (e) { return false; }
}

function detectDeviceHardware() {
    const uaMob = /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(navigator.userAgent);
    const coarse = window.matchMedia && window.matchMedia('(pointer: coarse)').matches;
    RS.state.ui.isMobileHardware = Boolean(uaMob || coarse);
    RS.state.ui.isStandalonePwa = isStandalonePwa();
    document.body.classList.toggle('is-mobile', RS.state.ui.isMobileHardware);
    document.body.classList.toggle('is-pc', !RS.state.ui.isMobileHardware);
    const ch = document.getElementById('ctrlPlatformHeaderLabel');
    if (ch) ch.innerText = RS.state.ui.isMobileHardware ? '📲 MOBILE CONTROLS' : '⌨️ KEYBOARD CONTROLS';
}

function getDistanceForEpoch(ep) {
    const e = Math.max(1, Math.floor(ep));
    return e <= 250 ? (e - 1) * 70 : 249 * 70 + C.EPOCH_250_LENGTH_M + (e - 251) * 70;
}
function getEpochFromDistance(distM) {
    const s = 249 * 70, e = s + C.EPOCH_250_LENGTH_M;
    if (distM < s) return 1 + Math.floor(distM / 70);
    if (distM < e) return 250;
    return 251 + Math.floor((distM - e) / 70);
}
function getEpochProgressRatio(distM) {
    const s = 249 * 70, e = s + C.EPOCH_250_LENGTH_M;
    if (distM < s) return (distM % 70) / 70;
    if (distM < e) return (distM - s) / C.EPOCH_250_LENGTH_M;
    return ((distM - e) % 70) / 70;
}

let cachedFocalW = 0, cachedFocalH = 0, cachedFocalVal = 576;
function getPerspectiveFocal(W, H) {
    if (W === cachedFocalW && H === cachedFocalH) return cachedFocalVal;
    cachedFocalW = W; cachedFocalH = H;
    const aspect = Math.max(0.75, Math.min(2.6, W / Math.max(1, H)));
    const factor = Math.max(0.64, Math.min(0.89, 0.80 * Math.pow(aspect / (16 / 9), 0.36)));
    cachedFocalVal = H * factor;
    return cachedFocalVal;
}
function projectX(laneOffset, zSafe, W, H, roadCurve = 0) {
    const scale = getPerspectiveFocal(W, H) / zSafe, zNorm = zSafe * 0.0181818;
    return W * 0.5 + ((laneOffset - RS.state.gameState.egoLaneX * 0.82) * C.LANE_WIDTH_M) * scale * 0.24 + roadCurve * (zNorm * zNorm) * (W * 0.22);
}
function projectY(zSafe, yMeters, H) {
    const W = (RS.state && RS.state.gameState && RS.state.gameState.viewW) || Math.round(H * (16 / 9));
    return (H * 0.42) + (1.72 - yMeters) * (getPerspectiveFocal(W, H) / zSafe) * 0.36;
}
function getRigidPerspectiveScale(zSafe, W, H, key) {
    const st = CLASS_SCALE_STOPPERS[key] || CLASS_SCALE_STOPPERS.pickup;
    const zC = Math.max(1.25, Math.min(60.0, zSafe));
    const sAt = (C.LANE_WIDTH_M * (getPerspectiveFocal(W, H) / st.zStop) * 0.24 * st.laneFrac) / st.unitW;
    return zC >= st.zStop ? sAt * Math.pow(st.zStop / zC, 0.85) : sAt * Math.pow(st.zStop / zC, 0.22);
}

RS.C = C;
RS.SEASON_FX_SKINS = SEASON_FX_SKINS;
RS.VEHICLE_FX_ANIMS = VEHICLE_FX_ANIMS;
RS.SKIN_TO_FX_ANIM = SKIN_TO_FX_ANIM;
RS.FX_ANIM_TO_SKIN = FX_ANIM_TO_SEASON_SKIN;
RS.BIOME_THEMES = BIOME_THEMES;
RS.DEFAULT_VEHICLE_CUST = DEFAULT_VEHICLE_CUST;
RS.DEV_DEFAULT_CUST = DEV_DEFAULT_CUST;
RS.GARAGE_PRESETS = GARAGE_PRESETS;
RS.COLOR_CHANNEL_META = COLOR_CHANNEL_META;
RS.DIFFICULTY_PRESETS = DIFFICULTY_PRESETS;
RS.GRAPHICS_PRESETS = GRAPHICS_PRESETS;
RS.GFX_TOGGLE_META = GFX_TOGGLE_META;
RS.OPTIC_FILTER_META = OPTIC_FILTER_META;
RS.VALID_FILTERS = VALID_FILTERS;
RS.IDD_HAZARD_CLASSES = IDD_HAZARD_CLASSES;
RS.REAL_LIFE_HAZARD_DIMS = REAL_LIFE_HAZARD_DIMS;
RS.CLASS_SCALE_STOPPERS = CLASS_SCALE_STOPPERS;

RS.canvas = canvas;
RS.ctx = ctx;
RS.radarCanvas = radarCanvas;
RS.rCtx = rCtx;
RS.garageCanvas = garageCanvas;
RS.gCtx = gCtx;
RS.domCache = domCache;

RS.state = {
    activeAccount: null,
    biomeIdx: 0,
    globalSettings: initialGlobalSettings,
    gameState: {
        running: false, paused: false, dying: false, score: 0, epoch: 1, combo: 1.0, nearMisses: 0,
        armor: 100, nitroFuel: 100, empCharge: 100, distanceM: 0, speedMps: 25,
        targetLane: 0, egoLaneX: 0, egoRoll: 0, boosting: false, braking: false,
        slowMoTimer: 0, invulnTimer: 0, hitFlashTimer: 0, launchGraceTimer: 0,
        entryTimer: 0, entryDuration: 1.85, deathTimer: 0, deathDuration: 1.95, deathLaneX: 0,
        pbStartBest: 0, pbBeatNotified: false,
        empTimer: 0, empDuration: 1.15, empFlashAlpha: 0, screenShake: 0,
        ep250WarnTriggered: false, ep250WarnTimer: 0,
        viewW: 1280, viewH: 720, cssW: 1280, cssH: 720, scaleX: 1, scaleY: 1,
        hazards: [], pickups: [], FloatingTexts: [], empFX: [], stars: initialStars,
        leadHazard: null, maxRiskPct: 0
    },
    cloud: {
        rosterCache: {}, lbSeasonCache: {}, revokedCache: {}, resetsCache: {},
        globalResetVer: 1,
        seasonCrown: { seasonNum: 1, champPubId: '', champName: '', champScore: 0, champEpoch: 1, prevChampPubId: '', prevChampName: '', crownedAt: 0, resetVer: 1 },
        seasonStateCache: { originTs: C.CANONICAL_SEASON_ORIGIN, devOffsetMs: 0, anchorSeason: 1, anchorPhase: 'ACTIVE', phaseChangedAt: C.CANONICAL_SEASON_ORIGIN, seasonVer: 1, seasonResetVer: 1 },
        seasonStatusCache: null,
        devNonce: 1,
        lastLoggedOutUid: lsGet(C.LS_LAST_OUT_UID, '') || '',
        lastLoggedOutPreview: null,
        isSyncingFirebase: false,
        lastSeenPulsePid: '',
        seenPulseIds: new Set(),
        knownNotifiedUnreadSigs: new Set(),
        hasInitializedInboxAlerts: false
    },
    ui: {
        isMobileHardware: false, isStandalonePwa: false, isRotatedPortrait: false, isHudHidden: false,
        isBootSplashDismissed: false, hasTrustedGesture: false, isPortalExiting: false,
        mainMenuSplashGuardUntil: 0, currentSettingsTab: 'game',
        lbDevManageMode: false, devGodModeActive: false, awaitingRebindAction: null,
        garageNitroPreviewOn: true, garageEmpTimer: 0, garageEmpDuration: 1.15, garageEmpFlashAlpha: 0, garageShake: 0,
        garageFxMode: '', garageFxTimer: 0, garageFxDuration: 1.85,
        activeGarageChannel: 'bodyPrimary',
        activeChannelHsl: hexToHsl(DEFAULT_VEHICLE_CUST.bodyPrimary),
        inboxTab: 'new', showNewUidBanner: false, menuCruiseDist: 0,
        colorSyncDebounceTimer: null, settingsSyncDebounceTimer: null,
        renderFrozenNow: 0, sceneDirty: true
    },
    revealState: { menuTag: false, menuUid: false, prevTag: false, prevUid: false, profTag: false, profUid: false }
};

RS.markSceneDirty = () => { RS.state.ui.sceneDirty = true; };

RS.util = {
    normalizeHexColor, hexToRgb, rgbToRgba, lerpRgb, hexToHsl, hslToRgb, hslToHex, colorWithAlpha,
    toArraySafe, lsGet, lsSet, lsRemove, lsGetJson, openSongsIDB,
    getSeasonFeaturedSkin, getSkinChromaPalette, getFxAnimPalette,
    getDefaultGlobalSettings, sanitizeGlobalSettings,
    loadAccountSettingsLocal, saveAccountSettingsLocal, removeAccountSettingsLocal,
    loadAccountFxLocal, saveAccountFxLocal, removeAccountFxLocal, saveGlobalSettings,
    setTextCached, setWidthCached, escapeHtml, formatUidSpaced, formatRelativeTime, formatCountdown,
    showToast, copyTextReliable, askConfirm, resolveConfirmModal,
    isStandalonePwa, detectDeviceHardware,
    getDistanceForEpoch, getEpochFromDistance, getEpochProgressRatio,
    getPerspectiveFocal, projectX, projectY, getRigidPerspectiveScale
};
})();
