(() => {
'use strict';

const RS = window.RS;
if (!RS || !RS.audio || !RS.cloud || !RS.biomes || !RS.render) {
    const missing = [!RS && 'rs-core.js', RS && !RS.audio && 'rs-audio.js', RS && !RS.cloud && 'rs-cloud.js', RS && !RS.biomes && 'rs-biomes.js', RS && !RS.render && 'rs-render.js'].filter(Boolean).join(', ');
    const hint = document.querySelector('#bootSplashModal .boot-hint');
    if (hint) { hint.innerText = `MISSING MODULE: ${missing}`; hint.style.color = '#fca5a5'; }
    console.error('RoadSense module load error. Missing:', missing);
    return;
}

const {
    C, SEASON_FX_SKINS, VEHICLE_FX_ANIMS, SKIN_TO_FX_ANIM, FX_ANIM_TO_SKIN,
    BIOME_THEMES, DEFAULT_VEHICLE_CUST, GARAGE_PRESETS, COLOR_CHANNEL_META,
    DIFFICULTY_PRESETS, GRAPHICS_PRESETS, GFX_TOGGLE_META, OPTIC_FILTER_META, VALID_FILTERS,
    IDD_HAZARD_CLASSES, canvas, ctx, garageCanvas
} = RS;
const {
    normalizeHexColor, hexToHsl, hslToHex, lsGet, lsRemove,
    getDefaultGlobalSettings, sanitizeGlobalSettings, removeAccountSettingsLocal, removeAccountFxLocal, saveGlobalSettings,
    setTextCached, showToast, askConfirm, resolveConfirmModal, detectDeviceHardware,
    getDistanceForEpoch, getEpochFromDistance, getPerspectiveFocal, projectX
} = RS.util;

const gs = RS.state.gameState, ui = RS.state.ui, cl = RS.state.cloud;
const pauseModalEl = document.getElementById('pauseSettingsModal');

let spawnAccum = 0, pickupAccum = 0, lastHudTs = 0, lastRadarTs = 0, lastAutoPullTs = 0;
let fairBag = [], variantCounters = { 0: 0, 1: 0, 2: 0, 3: 0, 4: 0, 5: 0, 6: 0, 7: 0 };
let tiltCenterOffset = 0, lastRawTilt = 0, smoothedGyro = 0, needsGyroZero = true, hasGyroVal = false, lastGyroTs = 0;
let lastTapTs = 0, lastTapX = 0, lastTapY = 0, dtBoostTimer = null, activeLaneDragPointerId = null;
let mainLoopRafId = 0, seasonClockIntervalId = null, resizeRafId = 0, lastLoopTs = performance.now();
let screenWakeLock = null;

// =========================================================================
// 0. SCREEN WAKE LOCK, MOBILE ORIENTATION LOCK, DARK STEPPERS & RANGE FILLS
// =========================================================================
async function requestWakeLockSafe() {
    if (ui.isPortalExiting || document.hidden || !('wakeLock' in navigator) || screenWakeLock) return;
    try {
        screenWakeLock = await navigator.wakeLock.request('screen');
        screenWakeLock.addEventListener('release', () => { screenWakeLock = null; });
    } catch (e) { screenWakeLock = null; }
}
function releaseWakeLockSafe() {
    if (!screenWakeLock) return;
    const wl = screenWakeLock; screenWakeLock = null;
    wl.release().catch(() => {});
}

function lockMobileLandscapeSafe() {
    if (!ui.isMobileHardware || ui.isPortalExiting) return;
    try {
        if (screen.orientation && screen.orientation.lock) {
            screen.orientation.lock('landscape').catch(() => {});
        }
    } catch (e) {}
}

function syncRangeTrackFill(el) {
    if (!el || el.type !== 'range') return;
    const min = parseFloat(el.min || '0'), max = parseFloat(el.max || '100'), val = parseFloat(el.value || '0');
    const pct = Math.max(0, Math.min(100, ((val - min) / Math.max(0.0001, max - min)) * 100));
    el.style.setProperty('--range-pct', `${pct.toFixed(1)}%`);
}
function syncAllRangeTrackFills() {
    document.querySelectorAll('input[type="range"]').forEach(syncRangeTrackFill);
}
document.addEventListener('input', e => {
    if (e.target && e.target.type === 'range') syncRangeTrackFill(e.target);
}, { passive: true });

function syncAtmosphereAndFilterOverlays() {
    const g = RS.state.globalSettings.graphics;
    const safeFilter = VALID_FILTERS.has(g.filter) ? g.filter : 'filter-standard';
    canvas.className = safeFilter;
    if (garageCanvas) garageCanvas.className = `garage-canvas ${safeFilter}`;

    const meta = OPTIC_FILTER_META.find(f => f.k === safeFilter);
    const overlays = [document.getElementById('atmosphereOverlay'), document.getElementById('garageAtmoOverlay')].filter(Boolean);
    overlays.forEach(ov => {
        OPTIC_FILTER_META.forEach(f => { if (f.atmo) ov.classList.remove(f.atmo); });
        if (meta && meta.atmo) ov.classList.add(meta.atmo);
        ov.classList.toggle('scanlines-active', Boolean(g.scanlines));
    });
}

let stopActiveStepperHold = () => {};
function initNumberSteppers() {
    document.querySelectorAll('.num-stepper').forEach(stepper => {
        if (stepper.dataset.bound === '1') return;
        stepper.dataset.bound = '1';

        const inp = document.getElementById(stepper.dataset.target) || stepper.querySelector('.num-step-input');
        if (!inp) return;
        const min = parseInt(stepper.dataset.min, 10) || 1;
        const max = parseInt(stepper.dataset.max, 10) || 99999;
        const baseStep = Math.max(1, parseInt(stepper.dataset.step, 10) || 1);
        const onEnterName = stepper.dataset.onenter || '';

        const readVal = () => {
            const p = parseInt(String(inp.value || '').replace(/\D+/g, ''), 10);
            return Number.isFinite(p) ? p : min;
        };
        const writeVal = v => {
            const clamped = Math.max(min, Math.min(max, Math.round(v)));
            inp.value = String(clamped);
            return clamped;
        };

        let holdDelayId = null, holdTickId = null, holdBtn = null, holdTicks = 0;
        const stopHold = () => {
            if (holdDelayId) { clearTimeout(holdDelayId); holdDelayId = null; }
            if (holdTickId) { clearInterval(holdTickId); holdTickId = null; }
            if (holdBtn) { holdBtn.classList.remove('is-holding'); holdBtn = null; }
            holdTicks = 0;
        };

        const stepBy = (dir, mult = 1, playClick = false) => {
            const cur = readVal();
            const next = writeVal(cur + dir * baseStep * mult);
            if (playClick && next !== cur) RS.audio.playSfx('uiClick');
        };

        stepper.querySelectorAll('.num-step-btn').forEach(btn => {
            const dir = parseInt(btn.dataset.dir, 10) < 0 ? -1 : 1;
            btn.addEventListener('pointerdown', e => {
                if (e.button && e.button !== 0) return;
                e.preventDefault();
                e.stopPropagation();
                stopActiveStepperHold();
                stopHold();
                holdBtn = btn;
                btn.classList.add('is-holding');
                if (btn.setPointerCapture) { try { btn.setPointerCapture(e.pointerId); } catch (err) {} }
                stepBy(dir, e.shiftKey ? 10 : 1, true);
                stopActiveStepperHold = stopHold;
                holdDelayId = setTimeout(() => {
                    holdTickId = setInterval(() => {
                        holdTicks++;
                        const accel = holdTicks > 36 ? 100 : (holdTicks > 22 ? 25 : (holdTicks > 12 ? 10 : (holdTicks > 5 ? 5 : 1)));
                        stepBy(dir, accel, false);
                    }, 55);
                }, 320);
            });
            ['pointerup', 'pointercancel', 'lostpointercapture'].forEach(ev => btn.addEventListener(ev, stopHold));
        });

        inp.addEventListener('input', () => {
            const clean = String(inp.value || '').replace(/\D+/g, '').slice(0, 5);
            if (inp.value !== clean) inp.value = clean;
        });
        inp.addEventListener('blur', () => {
            if (!String(inp.value || '').trim()) { inp.value = String(min); return; }
            writeVal(readVal());
        });
        inp.addEventListener('keydown', e => {
            if (e.key === 'ArrowUp') { e.preventDefault(); stepBy(1, e.shiftKey ? 10 : 1, true); }
            else if (e.key === 'ArrowDown') { e.preventDefault(); stepBy(-1, e.shiftKey ? 10 : 1, true); }
            else if (e.key === 'Enter' && onEnterName && typeof window[onEnterName] === 'function') {
                e.preventDefault();
                writeVal(readVal());
                window[onEnterName]();
            }
        });
        stepper.addEventListener('wheel', e => {
            if (document.activeElement !== inp) return;
            e.preventDefault();
            stepBy(e.deltaY < 0 ? 1 : -1, e.shiftKey ? 10 : 1, false);
        }, { passive: false });
    });
}

const activePaddleHoldPointers = { brake: new Set(), nitro: new Set() };
function releaseAllTouchPaddles() {
    activePaddleHoldPointers.brake.clear();
    activePaddleHoldPointers.nitro.clear();
    document.querySelectorAll('.touch-paddle.active-press').forEach(el => el.classList.remove('active-press'));
    setBraking(false);
    setBoosting(false);
}
function bindTouchPaddles() {
    document.querySelectorAll('.touch-paddle[data-paddle]').forEach(btn => {
        if (btn.dataset.bound === '1') return;
        btn.dataset.bound = '1';
        const act = btn.dataset.paddle;
        btn.addEventListener('pointerdown', e => {
            if (e.isTrusted) ui.hasTrustedGesture = true;
            e.preventDefault();
            e.stopPropagation();
            btn.classList.add('active-press');
            if (btn.setPointerCapture) { try { btn.setPointerCapture(e.pointerId); } catch (err) {} }
            if (act === 'left') steerLane(-1);
            else if (act === 'right') steerLane(1);
            else if (act === 'emp') triggerNeuralEmp();
            else if (act === 'brake') { activePaddleHoldPointers.brake.add(e.pointerId); setBraking(true); }
            else if (act === 'nitro') { activePaddleHoldPointers.nitro.add(e.pointerId); setBoosting(true); }
        });
        const release = e => {
            if (act === 'brake') {
                activePaddleHoldPointers.brake.delete(e.pointerId);
                if (!activePaddleHoldPointers.brake.size) { btn.classList.remove('active-press'); setBraking(false); }
            } else if (act === 'nitro') {
                activePaddleHoldPointers.nitro.delete(e.pointerId);
                if (!activePaddleHoldPointers.nitro.size) { btn.classList.remove('active-press'); setBoosting(false); }
            } else {
                btn.classList.remove('active-press');
            }
        };
        ['pointerup', 'pointercancel', 'lostpointercapture'].forEach(ev => btn.addEventListener(ev, release));
    });
}

// =========================================================================
// 1. PRO MODULAR GARAGE COLOR STUDIO + ENTRY & DEATH ANIMATION PREVIEW
// =========================================================================
function toggleGarageNitroPreview() {
    ui.garageNitroPreviewOn = !ui.garageNitroPreviewOn;
    const b = document.getElementById('garageNitroPreviewBtn');
    if (b) { b.innerText = ui.garageNitroPreviewOn ? '🔥 Nitro: ON' : '🔥 Nitro: OFF'; b.className = ui.garageNitroPreviewOn ? 'btn btn-xs btn-amber' : 'btn btn-xs'; }
    RS.audio.playSfx(ui.garageNitroPreviewOn ? 'nitro' : 'uiClick');
}
function triggerGarageEmpPreview() {
    ui.garageEmpPreviewRadius = 10;
    ui.garageEmpFlashAlpha = 0.45;
    if (RS.state.globalSettings.graphics.shake) ui.garageShake = Math.max(ui.garageShake, 11);
    RS.audio.playSfx('emp');
}
function triggerGarageEntryPreview() {
    ui.garageFxMode = 'entry';
    ui.garageFxDuration = 1.35;
    ui.garageFxTimer = 1.35;
    if (RS.state.globalSettings.graphics.shake) ui.garageShake = Math.max(ui.garageShake, 9);
    RS.audio.playSfx('entry');
}
function triggerGarageDeathPreview() {
    ui.garageFxMode = 'death';
    ui.garageFxDuration = 1.45;
    ui.garageFxTimer = 1.45;
    if (RS.state.globalSettings.graphics.shake) ui.garageShake = Math.max(ui.garageShake, 14);
    RS.audio.playSfx('death');
}

function selectGarageColorChannel(channelKey) {
    if (!COLOR_CHANNEL_META[channelKey]) return;
    ui.activeGarageChannel = channelKey;
    const cust = RS.state.activeAccount ? RS.state.activeAccount.custom : DEFAULT_VEHICLE_CUST;
    ui.activeChannelHsl = hexToHsl(cust[channelKey] || DEFAULT_VEHICLE_CUST[channelKey]);
    syncGarageColorStudioUI(true); RS.audio.playSfx('uiClick');
}

function syncGarageColorStudioUI(rebuildSwatches = false) {
    const cust = RS.state.activeAccount ? RS.state.activeAccount.custom : DEFAULT_VEHICLE_CUST;
    const ch = ui.activeGarageChannel, meta = COLOR_CHANNEL_META[ch] || COLOR_CHANNEL_META.bodyPrimary;
    const hex = normalizeHexColor(cust[ch], DEFAULT_VEHICLE_CUST[ch]), { h, s, l } = ui.activeChannelHsl;
    const skMeta = SEASON_FX_SKINS.find(sk => sk.id === (cust.nitroSkin || 'standard'));
    const chromaBan = document.getElementById('garageChromaOverrideBanner');
    if (chromaBan) chromaBan.classList.toggle('hidden', !(skMeta && skMeta.allInOne));

    Object.keys(COLOR_CHANNEL_META).forEach(k => {
        const tab = document.getElementById(`chanTab_${k}`); if (tab) tab.classList.toggle('active', k === ch);
        const dot = document.getElementById(`chanDot_${k}`); if (dot) dot.style.background = normalizeHexColor(cust[k], DEFAULT_VEHICLE_CUST[k]);
    });
    const lbl = document.getElementById('colorActiveLabel'); if (lbl) lbl.innerText = meta.label;
    const prev = document.getElementById('colorActiveSwatch'); if (prev) prev.style.background = hex;
    const hexInp = document.getElementById('colorHexInput'); if (hexInp && document.activeElement !== hexInp) hexInp.value = hex.toUpperCase();

    const tS = document.getElementById('colorTrack_s'), tL = document.getElementById('colorTrack_l');
    if (tS) tS.style.background = `linear-gradient(90deg, hsl(${h},0%,${l}%), hsl(${h},100%,${l}%))`;
    if (tL) tL.style.background = `linear-gradient(90deg, #000000 0%, hsl(${h},${s}%,50%) 50%, #ffffff 100%)`;

    const thH = document.getElementById('colorThumb_h'), thS = document.getElementById('colorThumb_s'), thL = document.getElementById('colorThumb_l');
    if (thH) { thH.style.left = `${(h / 359) * 100}%`; thH.style.background = `hsl(${h},100%,50%)`; }
    if (thS) { thS.style.left = `${s}%`; thS.style.background = hex; }
    if (thL) { thL.style.left = `${l}%`; thL.style.background = hex; }

    setTextCached('colorVal_h', `${h}°`); setTextCached('colorVal_s', `${s}%`); setTextCached('colorVal_l', `${l}%`);

    const swBox = document.getElementById('garageSwatchesGrid');
    if (swBox) {
        if (rebuildSwatches || !swBox.children.length) {
            swBox.innerHTML = meta.swatches.map(swHex => `<button type="button" class="swatch-btn ${swHex.toLowerCase() === hex ? 'active' : ''}" data-hex="${swHex.toLowerCase()}" style="background:${swHex};" onclick="pickGarageSwatch('${swHex}')"></button>`).join('');
        } else {
            Array.from(swBox.children).forEach(btn => btn.classList.toggle('active', btn.dataset.hex === hex));
        }
    }
}

function commitActiveColorChange(syncImmediately = false) {
    if (!RS.state.activeAccount) return;
    RS.markSceneDirty();
    RS.cloud.refreshMenuAccountUI();
    if (ui.colorSyncDebounceTimer) { clearTimeout(ui.colorSyncDebounceTimer); ui.colorSyncDebounceTimer = null; }
    const doSave = () => { if (RS.state.activeAccount) RS.cloud.saveAccountCustomizationAtomic(RS.state.activeAccount); };
    if (syncImmediately) doSave();
    else ui.colorSyncDebounceTimer = setTimeout(() => { ui.colorSyncDebounceTimer = null; doSave(); }, 500);
}

function applyLiveHslToActiveChannel(h, s, l, isFinalRelease = false) {
    if (!RS.state.activeAccount) return;
    ui.activeChannelHsl = { h: Math.max(0, Math.min(359, Math.round(h))), s: Math.max(0, Math.min(100, Math.round(s))), l: Math.max(0, Math.min(100, Math.round(l))) };
    RS.state.activeAccount.custom[ui.activeGarageChannel] = hslToHex(ui.activeChannelHsl.h, ui.activeChannelHsl.s, ui.activeChannelHsl.l);
    syncGarageColorStudioUI(false);
    commitActiveColorChange(isFinalRelease);
    if (isFinalRelease && ui.activeGarageChannel === 'fxColor') triggerGarageEntryPreview();
}

function pickGarageSwatch(hex) {
    if (!RS.state.activeAccount) return;
    const clean = normalizeHexColor(hex, DEFAULT_VEHICLE_CUST[ui.activeGarageChannel]);
    RS.state.activeAccount.custom[ui.activeGarageChannel] = clean;
    ui.activeChannelHsl = hexToHsl(clean);
    syncGarageColorStudioUI(false); commitActiveColorChange(true);
    if (ui.activeGarageChannel === 'fxColor') triggerGarageEntryPreview();
    else RS.audio.playSfx('uiClick');
}

function handleColorHexInput(rawVal) {
    if (!RS.state.activeAccount) return;
    const val = String(rawVal || '').trim();
    if (/^#?([0-9a-fA-F]{6}|[0-9a-fA-F]{3})$/.test(val)) {
        const clean = normalizeHexColor(val);
        RS.state.activeAccount.custom[ui.activeGarageChannel] = clean;
        ui.activeChannelHsl = hexToHsl(clean);
        syncGarageColorStudioUI(false); commitActiveColorChange(false);
    }
}

(function bindProColorStudioTracks() {
    let activeTrack = null;
    const ratioFromEvt = (el, e) => {
        const r = el.getBoundingClientRect();
        return Math.max(0, Math.min(1, ui.isRotatedPortrait ? (e.clientY - r.top) / Math.max(1, r.height) : (e.clientX - r.left) / Math.max(1, r.width)));
    };
    const applyTrack = (el, axis, e, fin) => {
        const ratio = ratioFromEvt(el, e); let { h, s, l } = ui.activeChannelHsl;
        if (axis === 'h') h = Math.round(ratio * 359); else if (axis === 's') s = Math.round(ratio * 100); else l = Math.round(ratio * 100);
        applyLiveHslToActiveChannel(h, s, l, fin);
    };
    ['h', 's', 'l'].forEach(axis => {
        const el = document.getElementById(`colorTrack_${axis}`); if (!el) return;
        el.addEventListener('pointerdown', e => { if (!RS.state.activeAccount) return; e.preventDefault(); e.stopPropagation(); activeTrack = el; if (el.setPointerCapture) { try { el.setPointerCapture(e.pointerId); } catch (err) {} } applyTrack(el, axis, e, false); });
        el.addEventListener('pointermove', e => { if (activeTrack !== el) return; e.preventDefault(); e.stopPropagation(); applyTrack(el, axis, e, false); });
        const endDrag = e => { if (activeTrack !== el) return; e.preventDefault(); e.stopPropagation(); applyTrack(el, axis, e, true); activeTrack = null; };
        el.addEventListener('pointerup', endDrag); el.addEventListener('pointercancel', endDrag);
    });
})();

function buildGarageUI() {
    const acc = RS.state.activeAccount, cust = acc ? acc.custom : DEFAULT_VEHICLE_CUST;
    const nb = document.getElementById('garageNitroPreviewBtn');
    if (nb) { nb.innerText = ui.garageNitroPreviewOn ? '🔥 Nitro: ON' : '🔥 Nitro: OFF'; nb.className = ui.garageNitroPreviewOn ? 'btn btn-xs btn-amber' : 'btn btn-xs'; }
    ui.activeChannelHsl = hexToHsl(cust[ui.activeGarageChannel] || DEFAULT_VEHICLE_CUST[ui.activeGarageChannel]);
    syncGarageColorStudioUI(true);

    const fxGrid = document.getElementById('fxAnimSelectorGrid');
    if (fxGrid) {
        const activeFx = cust.fxAnim || 'hyper_warp';
        fxGrid.innerHTML = VEHICLE_FX_ANIMS.map(fx => {
            const unl = RS.cloud.hasFxAnimUnlocked(acc, fx.id);
            const reqSkin = FX_ANIM_TO_SKIN[fx.id];
            const queued = reqSkin ? RS.cloud.getQueuedClaimedSkin(acc, reqSkin) : null;
            const eq = activeFx === fx.id;
            const statusLbl = RS.cloud.getFxAnimStatusLabel(acc, fx.id);
            const tierBadge = fx.tier === 'rank1' ? '<span class="badge badge-cyan mono" style="font-size:8px;">SEASON #1</span>'
                : (fx.tier === 'top5' ? '<span class="badge badge-amber mono" style="font-size:8px;">TOP 5</span>' : '');
            if (!unl) {
                const icon = queued ? '⏳' : '🔒';
                const statusCol = queued ? '#7dd3fc' : '#fcd34d';
                return `<div class="recessed-well ${fx.cardClass}" style="padding:8px 10px;opacity:${queued ? '0.82' : '0.56'};"><div class="row-between"><span class="mono" style="font-size:10.5px;font-weight:700;color:#cbd5e1;">${icon} ${fx.name}</span>${tierBadge}</div><div style="font-size:9.5px;color:var(--text-muted);margin-top:3px;line-height:1.35;">${fx.desc}</div><div class="mono" style="font-size:8.5px;color:${statusCol};margin-top:4px;">${statusLbl}</div></div>`;
            }
            return `<button type="button" class="recessed-well ${fx.cardClass}" style="padding:8px 10px;text-align:left;cursor:pointer;border-width:${eq ? '1.8px' : '1px'};box-shadow:${eq ? '0 0 0 1px rgba(56,189,248,0.65)' : 'none'};" onclick="selectFxAnim('${fx.id}')"><div class="row-between"><strong style="font-size:11px;color:#fff;">${fx.name}</strong><div class="row" style="gap:4px;">${tierBadge}${eq ? '<span class="badge badge-emerald mono" style="font-size:8px;">ACTIVE</span>' : ''}</div></div><div style="font-size:9.5px;color:#cbd5e1;margin-top:3px;line-height:1.35;">${fx.desc}</div><div class="mono" style="font-size:8.5px;color:#34d399;margin-top:4px;">${statusLbl}</div></button>`;
        }).join('');
    }

    const grid = document.getElementById('nitroSkinSelectorGrid');
    if (grid) {
        grid.innerHTML = SEASON_FX_SKINS.map(sk => {
            const unl = RS.cloud.hasNitroSkinUnlocked(acc, sk.id);
            const queued = RS.cloud.getQueuedClaimedSkin(acc, sk.id);
            const eq = (cust.nitroSkin || 'standard') === sk.id;
            const statusLbl = RS.cloud.getSkinStatusLabel(acc, sk.id);
            const tierBadge = sk.tier === 'rank1' ? '<span class="badge badge-cyan mono" style="font-size:8px;">SEASON #1</span>' : (sk.tier === 'top5' ? '<span class="badge badge-amber mono" style="font-size:8px;">TOP 5</span>' : '');
            if (!unl) {
                const icon = queued ? '⏳' : '🔒';
                const statusCol = queued ? '#7dd3fc' : '#fcd34d';
                return `<div class="recessed-well ${sk.cardClass}" style="padding:8px 10px;opacity:${queued ? '0.82' : '0.56'};"><div class="row-between"><span class="mono" style="font-size:10.5px;font-weight:700;color:#cbd5e1;">${icon} ${sk.name}</span>${tierBadge}</div><div style="font-size:9.5px;color:var(--text-muted);margin-top:3px;line-height:1.35;">${sk.desc}</div><div class="mono" style="font-size:8.5px;color:${statusCol};margin-top:4px;">${statusLbl}</div></div>`;
            }
            return `<button type="button" class="recessed-well ${sk.cardClass}" style="padding:8px 10px;text-align:left;cursor:pointer;border-width:${eq ? '1.8px' : '1px'};box-shadow:${eq ? '0 0 0 1px rgba(56,189,248,0.6)' : 'none'};" onclick="selectNitroSkin('${sk.id}')"><div class="row-between"><strong style="font-size:11px;color:#fff;">${sk.name}</strong><div class="row" style="gap:4px;">${tierBadge}${eq ? '<span class="badge badge-sky mono" style="font-size:8px;">ON</span>' : ''}</div></div><div style="font-size:9.5px;color:#cbd5e1;margin-top:3px;line-height:1.35;">${sk.desc}</div><div class="mono" style="font-size:8.5px;color:#34d399;margin-top:4px;">${statusLbl}</div></button>`;
        }).join('');
    }
    setTextCached('nitroSkinAccessHint', acc && acc.isDev ? 'Dev Sandbox' : 'Season #1 & Top 5 Rewards');
}

function applyGaragePreset(k) {
    if (!RS.state.activeAccount || !GARAGE_PRESETS[k]) return;
    RS.state.activeAccount.custom = { ...RS.state.activeAccount.custom, ...GARAGE_PRESETS[k] };
    ui.activeChannelHsl = hexToHsl(RS.state.activeAccount.custom[ui.activeGarageChannel]);
    syncGarageColorStudioUI(false); commitActiveColorChange(true); RS.audio.playSfx('uiClick');
}

function selectFxAnim(id) {
    const acc = RS.state.activeAccount;
    if (!acc || !VEHICLE_FX_ANIMS.some(a => a.id === id) || !RS.cloud.hasFxAnimUnlocked(acc, id)) return;
    acc.custom.fxAnim = id;
    buildGarageUI();
    commitActiveColorChange(true);
    triggerGarageEntryPreview();
    const meta = VEHICLE_FX_ANIMS.find(a => a.id === id);
    if (meta) showToast(`Entry & Death FX: ${meta.name}`, 'ok');
}

function selectNitroSkin(id) {
    const acc = RS.state.activeAccount; if (!acc || !RS.cloud.hasNitroSkinUnlocked(acc, id)) return;
    acc.custom.nitroSkin = id;
    // All-In-One Seasonal Rewards automatically equip their corresponding signature Entry/Death animation!
    if (SKIN_TO_FX_ANIM[id]) {
        acc.custom.fxAnim = SKIN_TO_FX_ANIM[id];
        triggerGarageEntryPreview();
    }
    buildGarageUI(); RS.cloud.refreshQuickLoadoutStrip(); commitActiveColorChange(true);
    const sk = SEASON_FX_SKINS.find(s => s.id === id);
    if (sk) showToast(SKIN_TO_FX_ANIM[id] ? `Equipped ${sk.name} + Signature Entry/Death FX` : `Equipped ${sk.name}`, 'ok');
    if (!SKIN_TO_FX_ANIM[id]) RS.audio.playSfx('pickup');
}

function resetVehicleCustomization() {
    if (!RS.state.activeAccount) return;
    RS.state.activeAccount.custom = { ...DEFAULT_VEHICLE_CUST };
    ui.activeChannelHsl = hexToHsl(RS.state.activeAccount.custom[ui.activeGarageChannel]);
    buildGarageUI(); commitActiveColorChange(true); showToast('Vehicle colors & FX reset.');
}

// =========================================================================
// 2. GAME PHYSICS, ENTRY & DEATH SEQUENCES, PHANTOM FLASH & SWEPT COLLISION
// =========================================================================
function getNextFairHazardClass() {
    if (!fairBag.length) {
        fairBag = [0, 1, 2, 3, 4, 5, 6, 7];
        for (let i = fairBag.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); const t = fairBag[i]; fairBag[i] = fairBag[j]; fairBag[j] = t; }
    }
    return IDD_HAZARD_CLASSES[fairBag.pop()];
}

function initHazardVariant(hz) {
    const cid = hz.cls.id, vCount = (variantCounters[cid] = (variantCounters[cid] || 0) + 1), rngBit = vCount + (Math.random() < 0.35 ? 1 : 0);
    if (cid === 0) {
        hz.variantIdx = rngBit % 2;
        hz.palette = hz.variantIdx === 0 ? { roof: '#fde047', bodyTop: '#facc15', bodyBot: '#111827', trim: '#f59e0b', glass: '#7dd3fc' } : { roof: '#fde047', bodyTop: '#0ea5e9', bodyBot: '#0c4a6e', trim: '#38bdf8', glass: '#e0f2fe' };
    } else if (cid === 1) {
        hz.subType = (rngBit % 2 === 0) ? 'bus' : 'truck';
        hz.palette = hz.subType === 'bus'
            ? ((vCount >> 1) % 2 === 0 ? { top: '#3b82f6', body: '#1d4ed8', bot: '#0f172a', stripe: '#38bdf8', trim: '#93c5fd' } : { top: '#f43f5e', body: '#dc2626', bot: '#1f080c', stripe: '#facc15', trim: '#fda4af' })
            : [{ cab: '#f97316', cargo: '#c2410c', trim: '#facc15' }, { cab: '#10b981', cargo: '#047857', trim: '#6ee7b7' }, { cab: '#38bdf8', cargo: '#1d4ed8', trim: '#bae6fd' }][(vCount >> 1) % 3];
    } else if (cid === 2) {
        hz.palette = [{ top: '#0ea5e9', bot: '#0c4a6e', trim: '#38bdf8', canopy: '#bae6fd' }, { top: '#ef4444', bot: '#7f1d1d', trim: '#fda4af', canopy: '#fecdd3' }, { top: '#f59e0b', bot: '#78350f', trim: '#fde047', canopy: '#fef08a' }, { top: '#10b981', bot: '#064e3b', trim: '#6ee7b7', canopy: '#a7f3d0' }, { top: '#a855f7', bot: '#4c1d95', trim: '#d8b4fe', canopy: '#f3e8ff' }][vCount % 5];
    } else if (cid === 3) {
        hz.palette = [{ main: '#22c55e', trim: '#86efac', visor: '#00f5d4' }, { main: '#ef4444', trim: '#fca5a5', visor: '#fde047' }, { main: '#3b82f6', trim: '#c084fc', visor: '#38bdf8' }][vCount % 3];
    } else if (cid === 4) {
        hz.subType = (rngBit % 2 === 0) ? 'boy' : 'girl';
        hz.palette = hz.subType === 'boy'
            ? ((vCount >> 1) % 2 === 0 ? { top: '#0ea5e9', trim: '#7dd3fc', hair: '#0f172a', skin: '#fed7aa' } : { top: '#ef4444', trim: '#fca5a5', hair: '#1c1917', skin: '#fdba74' })
            : ((vCount >> 1) % 2 === 0 ? { top: '#ec4899', trim: '#f9a8d4', hair: '#1c1917', skin: '#fed7aa' } : { top: '#a855f7', trim: '#d8b4fe', hair: '#27170e', skin: '#fdba74' });
    } else if (cid === 5) {
        hz.subType = (rngBit % 2 === 0) ? 'dog' : 'cat';
        hz.palette = hz.subType === 'dog'
            ? ((vCount >> 1) % 2 === 0 ? { coat: '#f59e0b', dark: '#b45309', belly: '#fef3c7', collar: '#ef4444', outline: '#fde68a' } : { coat: '#d97706', dark: '#78350f', belly: '#ffedd5', collar: '#00f5d4', outline: '#fed7aa' })
            : ((vCount >> 1) % 2 === 0 ? { coat: '#fb923c', dark: '#c2410c', belly: '#ffedd5', eye: '#4ade80', outline: '#fed7aa' } : { coat: '#cbd5e1', dark: '#475569', belly: '#ffffff', eye: '#facc15', outline: '#f8fafc' });
    } else if (cid === 7) hz.variantIdx = rngBit % 2;
}

function isBiomeUnlockedForAccount(idx) {
    const acc = RS.state.activeAccount; if (acc && acc.isDev) return true;
    const b = BIOME_THEMES[idx]; if (!b) return false;
    const maxEp = Math.max((acc && acc.stats.unlockedEpoch) || 1, gs.epoch || 1);
    if (b.isEpoch250Special) return Boolean((acc && acc.stats.completedEpoch250) || maxEp >= 251);
    return maxEp >= (b.unlockEpoch || 1);
}

function spawnFloat(text, color, oy = -42) {
    if (!RS.state.globalSettings.graphics.transitions) return;
    if (gs.FloatingTexts.length > 4) gs.FloatingTexts.shift();
    gs.FloatingTexts.push({ text, color, x: gs.viewW * 0.5, y: gs.viewH * 0.42 + oy, life: 1.0 });
}

function syncEpoch250Banners() {
    const alertEl = document.getElementById('epoch250Alert'), banEl = document.getElementById('singularityBanner');
    if (!gs.running) { if (alertEl) alertEl.style.display = 'none'; if (banEl) banEl.style.display = 'none'; return; }
    if (gs.ep250WarnTimer > 0) { if (alertEl) alertEl.style.display = 'flex'; if (banEl) banEl.style.display = 'none'; }
    else { if (alertEl) alertEl.style.display = 'none'; if (banEl) banEl.style.display = (gs.epoch === 250) ? 'flex' : 'none'; }
}
function triggerEpoch250Warning() { gs.ep250WarnTriggered = true; gs.ep250WarnTimer = 2.8; syncEpoch250Banners(); RS.audio.playSfx('siren250'); }

function computeAutoBiomeIndexForEpoch(ep) {
    const e = Math.max(1, Math.floor(ep || 1));
    if (e < 130) return Math.floor((e - 1) / 10) % 13;
    if (e < 250) return Math.floor((e - 130) / 8) % 13;
    if (e === 250) return C.EPOCH_250_INDEX;
    return Math.floor((e - 251) / 8) % 14;
}

function syncBiomeForEpoch(isInit = false) {
    const ep = Math.max(1, Math.floor(gs.epoch || 1));
    if (gs.running && ep === 250) {
        RS.state.biomeIdx = C.EPOCH_250_INDEX; RS.biomes.invalidateBiomeCache();
        if (!gs.ep250WarnTriggered) triggerEpoch250Warning(); else syncEpoch250Banners();
    } else {
        syncEpoch250Banners();
        if (gs.running && ep === 251 && !isInit) {
            const acc = RS.state.activeAccount;
            if (acc) {
                acc.stats.completedEpoch250 = true;
                acc.stats.unlockedEpoch = Math.max(acc.stats.unlockedEpoch || 1, 251);
                RS.cloud.fbPlayerAtomicPatch(acc, a => ({ [`accounts/${a.uid}`]: RS.cloud.packAccount(a) }));
            }
            spawnFloat('🏆 EPOCH 250 SURVIVED! COSMIC SINGULARITY UNLOCKED!', '#fbbf24', -58);
        }
        if (RS.state.globalSettings.autoCycleBiomes) {
            const nextIdx = computeAutoBiomeIndexForEpoch(ep);
            if (nextIdx !== RS.state.biomeIdx || isInit) {
                RS.state.biomeIdx = nextIdx; RS.biomes.invalidateBiomeCache();
                if (!isInit && gs.running) {
                    const prefix = (ep >= 130 && ep < 250) ? '🌀 RIFT SHIFT • ' : '🌍 ';
                    spawnFloat(`${prefix}${BIOME_THEMES[RS.state.biomeIdx].label.toUpperCase()}`, '#38bdf8', -48);
                }
            }
        } else {
            RS.state.biomeIdx = isBiomeUnlockedForAccount(RS.state.globalSettings.selectedBiomeIdx) ? RS.state.globalSettings.selectedBiomeIdx : 0;
            RS.biomes.invalidateBiomeCache();
        }
    }
    setTextCached('hudBiomeName', BIOME_THEMES[RS.state.biomeIdx].label);
    RS.cloud.refreshQuickLoadoutStrip();
}

function markDodgeCandidates(prevLane) {
    let closest = null, minZ = Infinity;
    for (let i = 0; i < gs.hazards.length; i++) {
        const h = gs.hazards[i];
        if (!h.nearMissed && !h.dodgeCandidate && Math.abs(h.lane - prevLane) < 0.72 && h.z > C.EGO_Z_REAR && h.z < 11.5) {
            if (h.z < minZ) { minZ = h.z; closest = h; }
        }
    }
    if (closest) closest.dodgeCandidate = true;
}

function awardPhantomFlash(h) {
    if (!h || h.nearMissed) return;
    h.nearMissed = true;
    h.dodgeCandidate = false;
    gs.nearMisses++;
    gs.combo = Math.min(8.0, +(gs.combo + 0.5).toFixed(1));
    const bonus = Math.round(250 * gs.combo);
    gs.score += bonus;
    gs.nitroFuel = Math.min(100, gs.nitroFuel + 18);
    gs.empCharge = Math.min(100, gs.empCharge + 14);
    if (RS.state.globalSettings.graphics.transitions) gs.slowMoTimer = 0.42;
    if (RS.state.globalSettings.graphics.shake) gs.screenShake = Math.max(gs.screenShake, 6);
    RS.audio.playSfx('phantom');
    spawnFloat(`⚡ PHANTOM FLASH +${bonus}`, '#00f5d4', -45);
    RS.render.updateHudDOM(true);
}

function setDiscreteTargetLane(laneInt) {
    if (!gs.running || gs.paused || gs.dying) return;
    const c = Math.max(-2, Math.min(2, Math.round(laneInt))), prev = Math.round(gs.targetLane);
    if (c !== prev) {
        gs.targetLane = c;
        RS.audio.playSfx('steer');
        markDodgeCandidates(prev);
    }
}
function steerLane(dir) { if (gs.running && !gs.paused && !gs.dying) setDiscreteTargetLane(Math.round(gs.targetLane) + dir); }
function clearDoubleTapBoostTimer() { if (dtBoostTimer) { clearTimeout(dtBoostTimer); dtBoostTimer = null; } }
function setBoosting(active, fromDoubleTap = false) {
    if (!fromDoubleTap) clearDoubleTapBoostTimer();
    const next = Boolean(active && !gs.dying && gs.nitroFuel > 2);
    if (next && !gs.boosting && gs.running && !gs.paused) RS.audio.playSfx('nitro');
    gs.boosting = next;
}
function setBraking(active) { gs.braking = Boolean(active && !gs.dying); }

function triggerNeuralEmp() {
    if (!gs.running || gs.paused || gs.dying) return;
    const acc = RS.state.activeAccount, god = Boolean(ui.devGodModeActive && acc && acc.isDev);
    if (!god && gs.empCharge < 100) { spawnFloat('⚡ EMP CHARGING...', '#94a3b8', -20); return; }
    if (!god) gs.empCharge = 0;
    gs.empWaveRadius = 1; gs.empFlashAlpha = 0.45;
    if (RS.state.globalSettings.graphics.shake) gs.screenShake = Math.max(gs.screenShake, 16);
    RS.audio.playSfx('emp');

    const cust = acc ? acc.custom : DEFAULT_VEHICLE_CUST, chroma = RS.util.getSkinChromaPalette(cust.nitroSkin, cust, performance.now());
    const empCol = chroma.empPrimary, empSec = chroma.empSecondary;
    for (let i = 0; i < gs.hazards.length; i++) {
        const h = gs.hazards[i], shards = [], cnt = ui.isMobileHardware ? 10 : 16;
        const mainCol = (h.palette && (h.palette.top || h.palette.main || h.palette.coat || h.palette.bodyTop)) || h.cls.color || '#38bdf8';
        for (let s = 0; s < cnt; s++) {
            const ang = (s / cnt) * Math.PI * 2 + Math.random() * 0.35, spd = 24 + Math.random() * 50;
            shards.push({ vx: Math.cos(ang) * spd, vy: Math.sin(ang) * spd - 22, sz: 2 + Math.random() * 2.4, col: s % 3 === 0 ? '#ffffff' : (s % 2 === 0 ? empCol : (chroma.isAllInOne ? empSec : mainCol)) });
        }
        gs.empFX.push({ lane: h.lane, z: Math.max(0.9, h.z), cls: h.cls, mainCol, empCol, empSec, life: 1.0, shards });
    }
    const cleared = gs.hazards.length, bonus = cleared * Math.round(160 * gs.combo);
    gs.score += bonus; gs.hazards = [];
    spawnFloat(`⚡ EMP VAPORIZED ${cleared} HAZARDS! +${bonus}`, empCol, -60);
    RS.render.updateHudDOM(true);
}

function updateHazardTelemetry() {
    let lead = null, maxRisk = 0;
    for (let i = 0; i < gs.hazards.length; i++) {
        const h = gs.hazards[i];
        const dR = Math.max(0, Math.min(1, 1 - (h.z - 2) / 50)), ov = Math.max(0, 1 - Math.abs(h.lane - gs.egoLaneX) / 1.2);
        const ttc = h.z / Math.max(1, gs.speedMps - h.speedMps), tR = ttc <= 1.8 ? 1.0 : Math.max(0, (6.0 - ttc) / 4.2);
        h.rFinal = Math.min(1, 0.35 * dR + 0.35 * tR + 0.30 * ov); h.ttc = ttc;
        if (h.rFinal > maxRisk) { maxRisk = h.rFinal; lead = h; }
    }
    gs.leadHazard = lead;
    gs.maxRiskPct = Math.round(maxRisk * 100);
}

function updateGamePhysics(dt, now) {
    if (!gs.running) {
        ui.menuCruiseDist += dt * 18;
        const swayTarget = Math.sin(now * 0.00055) * 0.85;
        gs.egoLaneX += (swayTarget - gs.egoLaneX) * (1 - Math.exp(-3.5 * dt));
        gs.egoRoll = Math.cos(now * 0.00055) * 0.06;
        return;
    }
    if (gs.paused) return;

    // Cinematic Death Sequence Playback (uses same FX setting as Entry Animation!)
    if (gs.dying) {
        gs.deathTimer = Math.max(0, gs.deathTimer - dt);
        gs.speedMps = Math.max(2.5, gs.speedMps * Math.exp(-2.8 * dt));
        gs.distanceM += gs.speedMps * dt * 0.45;
        if (gs.screenShake > 0) gs.screenShake = Math.max(0, gs.screenShake - dt * 22);
        if (gs.hitFlashTimer > 0) {
            gs.hitFlashTimer = Math.max(0, gs.hitFlashTimer - dt);
            if (gs.hitFlashTimer <= 0) document.getElementById('atmosphereOverlay').classList.remove('hit-flash');
        }
        for (let i = gs.hazards.length - 1; i >= 0; i--) {
            gs.hazards[i].z -= Math.max(1.5, (gs.speedMps - gs.hazards[i].speedMps) * 0.35) * dt;
            if (gs.hazards[i].z < 0.70) gs.hazards.splice(i, 1);
        }
        for (let i = gs.FloatingTexts.length - 1; i >= 0; i--) {
            const ft = gs.FloatingTexts[i]; ft.y -= dt * 30; ft.life -= dt * 1.1;
            if (ft.life <= 0) gs.FloatingTexts.splice(i, 1);
        }
        if (gs.deathTimer <= 0) finishGameOver();
        return;
    }

    const acc = RS.state.activeAccount, god = Boolean(ui.devGodModeActive && acc && acc.isDev);
    if (god) { gs.armor = 100; gs.nitroFuel = 100; gs.empCharge = 100; }

    if (gs.entryTimer > 0) {
        const prevEntry = gs.entryTimer;
        gs.entryTimer = Math.max(0, gs.entryTimer - dt);
        // Subtle touchdown rumble right when vehicle slams onto highway (~46% through entry)
        const prevP = 1 - prevEntry / Math.max(0.1, gs.entryDuration);
        const curP = 1 - gs.entryTimer / Math.max(0.1, gs.entryDuration);
        if (prevP < 0.48 && curP >= 0.48 && RS.state.globalSettings.graphics.shake) {
            gs.screenShake = Math.max(gs.screenShake, 12);
        }
    }

    if (gs.launchGraceTimer > 0) gs.launchGraceTimer = Math.max(0, gs.launchGraceTimer - dt);
    if (gs.ep250WarnTimer > 0) { gs.ep250WarnTimer = Math.max(0, gs.ep250WarnTimer - dt); if (gs.ep250WarnTimer <= 0) syncEpoch250Banners(); }
    if (gs.invulnTimer > 0) gs.invulnTimer = Math.max(0, gs.invulnTimer - dt);
    if (gs.slowMoTimer > 0) gs.slowMoTimer = Math.max(0, gs.slowMoTimer - dt);
    if (gs.hitFlashTimer > 0) { gs.hitFlashTimer = Math.max(0, gs.hitFlashTimer - dt); if (gs.hitFlashTimer <= 0) document.getElementById('atmosphereOverlay').classList.remove('hit-flash'); }

    const activeDiffKey = (gs.epoch === 250) ? 'void' : RS.state.globalSettings.difficulty;
    const diff = DIFFICULTY_PRESETS[activeDiffKey] || DIFFICULTY_PRESETS.easy;

    const distTo250 = (249 * 70) - gs.distanceM;
    if (!gs.ep250WarnTriggered && distTo250 > 0 && distTo250 <= gs.speedMps * 3.1) triggerEpoch250Warning();

    const prevEp = gs.epoch;
    gs.epoch = getEpochFromDistance(gs.distanceM);
    if (gs.epoch !== prevEp) syncBiomeForEpoch(false);

    const lvlScale = Math.max(0.55, 1.0 - Math.min(0.45, (gs.epoch - 1) * 0.0025));
    if (!god) {
        if (gs.boosting) { gs.nitroFuel = Math.max(0, gs.nitroFuel - dt * 24); if (gs.nitroFuel <= 0) gs.boosting = false; }
        else gs.nitroFuel = Math.min(100, gs.nitroFuel + dt * diff.nitroRegen * lvlScale);
        gs.empCharge = Math.min(100, gs.empCharge + dt * diff.empRegen * lvlScale);
    }

    const endlessBonus = Math.min(15, Math.log2(1 + gs.epoch) * 2.1), baseCruise = (24 + endlessBonus) * diff.speedMul;
    const targetSpd = gs.boosting ? baseCruise * 1.44 : (gs.braking ? baseCruise * 0.52 : baseCruise);
    gs.speedMps += (targetSpd - gs.speedMps) * (1 - Math.exp(-8 * dt));
    gs.distanceM += gs.speedMps * dt;
    gs.score += Math.round(gs.speedMps * dt * gs.combo * diff.scoreMul * 1.35);

    if (!gs.pbBeatNotified && cl.seasonStatusCache.phase === 'ACTIVE' && gs.pbStartBest > 0 && gs.score > gs.pbStartBest) {
        gs.pbBeatNotified = true; RS.audio.playSfx('pickup'); spawnFloat('👑 NEW SEASON BEST!', '#fcd34d', -64);
    }
    RS.audio.updateEnginePitch();

    const laneDiff = gs.targetLane - gs.egoLaneX;
    if (Math.abs(laneDiff) < 0.0008) {
        gs.egoLaneX = gs.targetLane;
        gs.egoRoll *= Math.exp(-15 * dt);
        if (Math.abs(gs.egoRoll) < 0.0005) gs.egoRoll = 0;
    } else {
        gs.egoLaneX += laneDiff * (1 - Math.exp(-16.5 * dt));
        const targetRoll = Math.max(-0.15, Math.min(0.15, laneDiff * 0.16));
        gs.egoRoll += (targetRoll - gs.egoRoll) * (1 - Math.exp(-18 * dt));
    }

    if (gs.screenShake > 0) gs.screenShake = Math.max(0, gs.screenShake - dt * 36);
    if (gs.boosting && RS.state.globalSettings.graphics.shake) gs.screenShake = Math.max(gs.screenShake, 2.6);
    if (gs.empWaveRadius > 0) {
        const maxEmpR = Math.hypot(gs.viewW, gs.viewH) * 0.95;
        gs.empWaveRadius += dt * (maxEmpR * 2.2);
        if (gs.empWaveRadius > maxEmpR) gs.empWaveRadius = 0;
    }
    if (gs.empFlashAlpha > 0) gs.empFlashAlpha = Math.max(0, gs.empFlashAlpha - dt * 1.35);

    if (gs.launchGraceTimer <= 0) {
        spawnAccum += gs.speedMps * dt;
        const spawnInt = Math.max(17.0, diff.spawnMeters - Math.min(8.5, Math.log2(1 + gs.epoch) * 1.25));
        if (spawnAccum >= spawnInt) {
            spawnAccum = 0;
            const occ = new Set();
            for (let i = 0; i < gs.hazards.length; i++) if (gs.hazards[i].z > 46) occ.add(Math.round(gs.hazards[i].lane));
            const free = C.LANES.filter(l => !occ.has(l));
            if (free.length >= 2) {
                const cls = getNextFairHazardClass(), lane = free[Math.floor(Math.random() * free.length)];
                const hz = { cls, lane, z: 60.0, speedMps: cls.speedMul * baseCruise * 0.52, dgi: +(Math.random() * 0.18 + 0.02).toFixed(2), phase: Math.random() * Math.PI * 2, nearMissed: false, dodgeCandidate: false, rFinal: 0, ttc: 9 };
                initHazardVariant(hz); gs.hazards.push(hz);
            }
        }
    }

    pickupAccum += gs.speedMps * dt;
    if (pickupAccum >= (diff.pickupSpacing / lvlScale) && gs.pickups.length < 2) {
        pickupAccum = 0; const r = Math.random();
        gs.pickups.push({ lane: C.LANES[Math.floor(Math.random() * C.LANES.length)], z: 58.0, type: r < 0.3333 ? 'nitro' : (r < 0.6667 ? 'emp' : 'hull'), spin: 0 });
    }

    const hitThresh = 0.50 + (diff.hitboxScale - 0.75) * 0.42;
    const zFrontHit = C.EGO_Z_FRONT + 0.20, zRearHit = C.EGO_Z_REAR - 0.14;
    for (let i = gs.hazards.length - 1; i >= 0; i--) {
        const h = gs.hazards[i];
        const prevZ = h.z;
        h.z -= Math.max(4, gs.speedMps - h.speedMps) * dt;
        const lat = Math.abs(h.lane - gs.egoLaneX);

        if (h.z <= zFrontHit && prevZ >= zRearHit && lat < hitThresh) {
            gs.hazards.splice(i, 1);
            for (let j = 0; j < gs.hazards.length; j++) {
                if (gs.hazards[j].z < 6.0) gs.hazards[j].dodgeCandidate = false;
            }
            if (gs.invulnTimer <= 0) {
                RS.audio.playSfx('hit');
                if (RS.state.globalSettings.graphics.shake) gs.screenShake = Math.max(gs.screenShake, 18);
                if (!god) {
                    gs.combo = 1.0;
                    const dmg = Math.round((h.cls.flat ? 12 : 19) * diff.hitboxScale);
                    gs.armor = Math.max(0, gs.armor - dmg);
                    gs.invulnTimer = 0.36; gs.hitFlashTimer = 0.22;
                    document.getElementById('atmosphereOverlay').classList.add('hit-flash');
                    spawnFloat(`💥 IMPACT: ${h.cls.name.toUpperCase()} (-${dmg}% HULL)`, '#ef4444', -26);
                }
                updateHazardTelemetry(); RS.render.updateHudDOM(true);
                if (gs.armor <= 0 && !god) { startDeathSequence(); return; }
            }
            continue;
        }

        if (h.dodgeCandidate && !h.nearMissed && h.z < zRearHit && lat >= hitThresh) {
            awardPhantomFlash(h);
        }

        if (h.z < 0.70) { gs.score += Math.round(h.cls.points * gs.combo * diff.scoreMul); gs.hazards.splice(i, 1); }
    }

    const fillMul = diff.pickupScale * lvlScale;
    for (let i = gs.pickups.length - 1; i >= 0; i--) {
        const p = gs.pickups[i];
        const prevZ = p.z;
        p.z -= gs.speedMps * dt;
        p.spin += dt * 4.5;
        if (p.z <= C.EGO_Z_FRONT + 0.65 && prevZ >= C.EGO_Z_REAR - 0.35 && Math.abs(p.lane - gs.egoLaneX) < 0.68) {
            RS.audio.playSfx('pickup');
            if (p.type === 'nitro') { const g = Math.max(15, Math.round(42 * fillMul)); gs.nitroFuel = Math.min(100, gs.nitroFuel + g); gs.score += Math.round(280 * gs.combo); spawnFloat(`🟨 NITRO +${g}%`, '#fbbf24', -34); }
            else if (p.type === 'emp') { const g = Math.max(14, Math.round(38 * fillMul)); gs.empCharge = Math.min(100, gs.empCharge + g); gs.score += Math.round(280 * gs.combo); spawnFloat(`🟦 EMP +${g}%`, '#38bdf8', -34); }
            else { const g = Math.max(10, Math.round(26 * fillMul)); gs.armor = Math.min(100, gs.armor + g); gs.score += Math.round(280 * gs.combo); spawnFloat(`🟩 HULL +${g}%`, '#10b981', -34); }
            gs.pickups.splice(i, 1); RS.render.updateHudDOM(true); continue;
        }
        if (p.z < 0.70) gs.pickups.splice(i, 1);
    }

    for (let i = gs.FloatingTexts.length - 1; i >= 0; i--) {
        const ft = gs.FloatingTexts[i]; ft.y -= dt * 42; ft.life -= dt * 1.15;
        if (ft.life <= 0) gs.FloatingTexts.splice(i, 1);
    }

    updateHazardTelemetry();
    if (now - lastHudTs >= 80) { lastHudTs = now; RS.render.updateHudDOM(false); }
    if (!ui.isHudHidden && (now - lastRadarTs) >= 33) { lastRadarTs = now; RS.render.renderMiniRadar(now); }
}

function startDeathSequence() {
    if (gs.dying) return;
    clearDoubleTapBoostTimer();
    releaseAllTouchPaddles();
    activeLaneDragPointerId = null;
    gs.dying = true;
    gs.deathDuration = 1.45;
    gs.deathTimer = 1.45;
    gs.deathLaneX = gs.egoLaneX;
    gs.boosting = false;
    gs.braking = false;
    gs.hitFlashTimer = 0.35;
    document.getElementById('atmosphereOverlay').classList.add('hit-flash');
    if (RS.state.globalSettings.graphics.shake) gs.screenShake = Math.max(gs.screenShake, 22);
    RS.audio.syncExternalTracks();
    RS.audio.updateEnginePitch();
    RS.audio.updateEqVisuals(false);
    RS.audio.playSfx('death');
    spawnFloat('💥 HULL BREACH — CORE CRITICAL', '#ef4444', -56);
    RS.render.updateHudDOM(true);
}

function finishGameOver() {
    clearDoubleTapBoostTimer();
    releaseAllTouchPaddles();
    activeLaneDragPointerId = null;
    gs.dying = false; gs.deathTimer = 0; gs.entryTimer = 0;
    gs.running = false; gs.ep250WarnTimer = 0; gs.hitFlashTimer = 0; gs.boosting = false; gs.braking = false;
    RS.audio.resetMusicTimings();
    document.getElementById('atmosphereOverlay').classList.remove('hit-flash');
    syncEpoch250Banners(); RS.audio.syncExternalTracks(); RS.audio.updateEnginePitch(); RS.audio.updateEqVisuals(false);

    cl.seasonStatusCache = RS.cloud.computeSeasonStatus();
    const acc = RS.state.activeAccount, score = Math.max(0, Math.round(gs.score)), ep = Math.max(1, Math.round(gs.epoch)), st = cl.seasonStatusCache;
    const isActivePhase = st.phase === 'ACTIVE';
    const isNewRecord = Boolean(acc && isActivePhase && score > 0 && score > (gs.pbStartBest || 0));

    if (acc) {
        RS.cloud.recordScoreToFirebase(acc, score, ep, gs.nearMisses);
    }

    const recBadge = document.getElementById('gameOverNewRecordBadge'); if (recBadge) recBadge.classList.toggle('hidden', !isNewRecord);
    const sBest = (acc && isActivePhase && acc.stats.seasonNum === st.seasonNum) ? (acc.stats.seasonBest || score) : 0;
    document.getElementById('finalScoreVal').innerText = score.toLocaleString();
    document.getElementById('finalBestVal').innerText = isActivePhase ? `S${st.seasonNum}: ${sBest.toLocaleString()}` : 'Closed (Gap)';
    document.getElementById('finalEpochVal').innerText = `Ep ${ep} • ${BIOME_THEMES[RS.state.biomeIdx].label}`;
    document.getElementById('finalNearMissVal').innerText = String(gs.nearMisses);
    document.getElementById('gameOverSeasonNote').innerText = isActivePhase
        ? `🏆 Season ${st.seasonNum} Ranked Run`
        : `⏳ Off-Season Gap — Practice Run (Leaderboard Closed until S${st.nextSeasonNum})`;

    RS.cloud.refreshMenuAccountUI(); RS.cloud.refreshInboxBadgeUI(false);
    document.getElementById('gameOverModal').style.display = 'flex';
    syncCursorVisibility();
}

// =========================================================================
// 3. UNIFIED GLOBAL SETTINGS HYDRATION, AUTO PRESET DETECTION & SETTINGS HUB
// =========================================================================
function detectMatchingGraphicsPreset(g) {
    for (const key of ['low', 'medium', 'high', 'ultra']) {
        const p = GRAPHICS_PRESETS[key];
        if (
            Math.abs((Number(g.resScale) || 1) - p.resScale) < 0.005 &&
            (Number(g.roadSlices) || 26) === p.roadSlices &&
            Math.abs((g.particles !== undefined ? Number(g.particles) : 0.65) - p.particles) < 0.005 &&
            Boolean(g.bloom) === p.bloom &&
            Boolean(g.shake) === p.shake &&
            Boolean(g.transitions) === p.transitions &&
            Boolean(g.scanlines) === p.scanlines &&
            Boolean(g.pillars) === p.pillars &&
            Boolean(g.reflections) === p.reflections &&
            Boolean(g.speedLines) === p.speedLines &&
            Boolean(g.hudBoxes) === p.hudBoxes &&
            Boolean(g.legacyModels) === p.legacyModels
        ) return key;
    }
    return 'custom';
}

function applyGlobalSettingsToRuntime(skipResize = false) {
    const acc = RS.state.activeAccount;
    const gSet = sanitizeGlobalSettings(RS.state.globalSettings, Boolean(acc && acc.isDev));
    gSet.graphics.preset = detectMatchingGraphicsPreset(gSet.graphics);
    RS.state.globalSettings = gSet;
    if (acc) acc.settings = gSet;

    setTextCached('diffCurrentLabel', (DIFFICULTY_PRESETS[gSet.difficulty] || DIFFICULTY_PRESETS.easy).label);
    ['easy', 'normal', 'hard', 'void'].forEach(k => {
        const b = document.getElementById(`diffBtn_${k}`);
        if (b) b.className = k === gSet.difficulty ? 'btn btn-sm btn-emerald active' : 'btn btn-sm';
    });
    if (gs.running && gs.epoch === 250) {
        RS.state.biomeIdx = C.EPOCH_250_INDEX;
    } else if (!gSet.autoCycleBiomes && isBiomeUnlockedForAccount(gSet.selectedBiomeIdx)) {
        RS.state.biomeIdx = gSet.selectedBiomeIdx;
    } else if (gs.running) {
        RS.state.biomeIdx = computeAutoBiomeIndexForEpoch(gs.epoch);
    } else {
        RS.state.biomeIdx = 0;
    }
    RS.biomes.invalidateBiomeCache();
    setTextCached('hudBiomeName', (BIOME_THEMES[RS.state.biomeIdx] || BIOME_THEMES[0]).label);
    buildBiomeSelectorGrid();

    buildVolumeSlidersUI();
    RS.audio.setMasterVolumeGain(gSet.audio.master);
    syncOstButtonsUI();
    RS.audio.syncExternalTracks();
    RS.audio.updateEnginePitch();
    RS.audio.updateEqVisuals(gs.running && !gs.paused && !gs.dying);

    const mode = gSet.controls.mobileMode;
    ['buttons', 'drag', 'tilt'].forEach(m => { const b = document.getElementById(`mobCtrl_${m}`); if (b) b.className = m === mode ? 'btn btn-sm btn-sky active' : 'btn btn-sm'; });
    const leftGrp = document.getElementById('mobileLeftTouchGroup');
    if (leftGrp) leftGrp.style.display = mode === 'buttons' ? 'flex' : 'none';
    const gb = document.getElementById('gyroCalibrationBox');
    if (gb) { gb.style.opacity = mode === 'tilt' ? '1' : '0.4'; gb.style.pointerEvents = mode === 'tilt' ? 'auto' : 'none'; }
    const gPct = Math.round(gSet.controls.gyroSensitivity * 100);
    setTextCached('gyroSpeedLabel', `${gPct}%`);
    const gSld = document.getElementById('gyroSpeedSlider'); if (gSld) { gSld.value = gPct; syncRangeTrackFill(gSld); }
    syncMobileControlTogglesUI();
    lockMobileLandscapeSafe();
    buildKeybindGridUI();

    syncAtmosphereAndFilterOverlays();
    buildGraphicsUI();
    if (!skipResize) resizeGameCanvas();
    syncAllRangeTrackFills();
    RS.markSceneDirty();
    RS.cloud.refreshQuickLoadoutStrip();
}

function openSettingsModal(tab = 'game') {
    if (!RS.state.activeAccount) { showToast('Sign in or create an account first.', 'err'); return; }
    if (gs.dying) return;
    RS.audio.ensureAudioEngine();
    activeLaneDragPointerId = null;
    stopActiveStepperHold();
    if (gs.running && !gs.paused) {
        clearDoubleTapBoostTimer();
        releaseAllTouchPaddles();
        gs.paused = true; gs.boosting = false; gs.braking = false;
        RS.audio.resetMusicTimings(); RS.audio.syncExternalTracks(); RS.audio.updateEnginePitch(); RS.audio.updateEqVisuals(false);
    }
    setTextCached('settingsModalTitle', gs.running ? '⏸ PAUSED' : '⚙️ SETTINGS');
    document.getElementById('resumeOrCloseSettingsBtn').innerText = gs.running ? '▶ Resume' : '← Back';
    document.getElementById('inGameRestartBtn').classList.toggle('hidden', !gs.running);
    document.getElementById('inGameMenuBtn').classList.toggle('hidden', !gs.running);
    syncDevUiVisibility(); switchSettingsTab(tab);
    buildBiomeSelectorGrid(); buildGarageUI(); buildGraphicsUI(); syncOstButtonsUI(); syncMobileControlTogglesUI(); refreshKeybindLabels();
    syncAtmosphereAndFilterOverlays();
    syncAllRangeTrackFills();
    RS.cloud.refreshMenuAccountUI(); RS.cloud.refreshSeasonUI(); RS.cloud.renderDevAccountsList();
    pauseModalEl.style.display = 'flex';
    RS.markSceneDirty();
    if (tab === 'garage') setTimeout(RS.render.syncGarageCanvasResolution, 30);
    syncCursorVisibility();
}

function resumeFromSettings() {
    RS.audio.ensureAudioEngine();
    stopActiveStepperHold();
    ui.garageFxMode = ''; ui.garageFxTimer = 0;
    if (ui.awaitingRebindAction) { ui.awaitingRebindAction = null; refreshKeybindLabels(); }
    if (ui.colorSyncDebounceTimer) commitActiveColorChange(true);
    RS.cloud.flushAccountSettingsSync();
    pauseModalEl.style.display = 'none';
    if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
    RS.markSceneDirty();
    if (gs.running) {
        if (ui.isMobileHardware) requestMobileFullscreenSafe();
        if (RS.state.globalSettings.controls.mobileMode === 'tilt') calibrateTiltSensor(true);
        gs.paused = false; lastLoopTs = performance.now(); RS.audio.resetMusicTimings();
        RS.audio.syncExternalTracks(); RS.audio.updateEnginePitch(); RS.audio.updateEqVisuals(true);
    }
    syncCursorVisibility();
}

function switchSettingsTab(tab) {
    if (tab === 'dev' && !(RS.state.activeAccount && RS.state.activeAccount.isDev)) tab = 'game';
    if (ui.awaitingRebindAction) { ui.awaitingRebindAction = null; refreshKeybindLabels(); }
    stopActiveStepperHold();
    ui.currentSettingsTab = tab;
    if (tab !== 'profile') { RS.state.revealState.profTag = false; RS.state.revealState.profUid = false; }
    ['game', 'garage', 'profile', 'sounds', 'controls', 'graphics', 'dev'].forEach(t => {
        const p = document.getElementById(`setTab_${t}`), b = document.getElementById(`setTabBtn_${t}`);
        if (p) p.classList.toggle('hidden', t !== tab);
        if (b) b.classList.toggle('active', t === tab);
    });
    if (tab === 'garage') setTimeout(() => { syncAtmosphereAndFilterOverlays(); RS.render.syncGarageCanvasResolution(); buildGarageUI(); }, 20);
    if (tab === 'profile') RS.cloud.refreshMenuAccountUI();
    if (tab === 'controls') { syncMobileControlTogglesUI(); refreshKeybindLabels(); syncAllRangeTrackFills(); }
    if (tab === 'sounds' || tab === 'graphics') syncAllRangeTrackFills();
    if (tab === 'dev') { RS.cloud.refreshSeasonUI(); RS.cloud.renderDevAccountsList(); }
}

function syncDevUiVisibility() {
    const isDev = Boolean(RS.state.activeAccount && RS.state.activeAccount.isDev);
    document.getElementById('setTabBtn_dev').classList.toggle('hidden', !isDev);
    document.getElementById('hudDevRefillBtn').classList.toggle('hidden', !isDev);
    const gm = document.getElementById('devGodModeBtn');
    if (gm) { gm.innerText = (ui.devGodModeActive && isDev) ? '⚡ God: ON' : '🛡️ God: OFF'; gm.className = (ui.devGodModeActive && isDev) ? 'btn btn-xs btn-god-active' : 'btn btn-xs btn-sky'; }
}

function setDifficulty(key, save = true) {
    const gSet = RS.state.globalSettings;
    gSet.difficulty = DIFFICULTY_PRESETS[key] ? key : 'easy';
    setTextCached('diffCurrentLabel', DIFFICULTY_PRESETS[gSet.difficulty].label);
    ['easy', 'normal', 'hard', 'void'].forEach(k => { const b = document.getElementById(`diffBtn_${k}`); if (b) b.className = k === gSet.difficulty ? 'btn btn-sm btn-emerald active' : 'btn btn-sm'; });
    RS.cloud.refreshQuickLoadoutStrip();
    if (save) saveGlobalSettings();
}

function buildBiomeSelectorGrid() {
    const gSet = RS.state.globalSettings, el = document.getElementById('biomeGridSelector'), ab = document.getElementById('autoBiomeToggleBtn');
    if (ab) { ab.innerText = gSet.autoCycleBiomes ? '🔄 Auto-Cycle: ON' : '🔄 Auto-Cycle: OFF'; ab.className = gSet.autoCycleBiomes ? 'btn btn-xs btn-emerald' : 'btn btn-xs'; }
    if (!el) return;
    el.innerHTML = BIOME_THEMES.map((b, i) => {
        const unl = isBiomeUnlockedForAccount(i);
        if (!unl) return `<button type="button" disabled class="btn btn-xs" style="justify-content:flex-start;opacity:0.45;">🔒 ${b.isEpoch250Special ? 'Ep 250' : 'Ep ' + b.unlockEpoch} • ${b.label}</button>`;
        const active = gSet.autoCycleBiomes ? (i === RS.state.biomeIdx) : (i === gSet.selectedBiomeIdx);
        return `<button type="button" class="btn btn-xs ${active ? 'btn-sky active' : ''}" style="justify-content:flex-start;" onclick="selectManualBiome(${i})">${b.label}</button>`;
    }).join('');
}
function selectManualBiome(i) {
    if (!isBiomeUnlockedForAccount(i)) return;
    RS.state.globalSettings.selectedBiomeIdx = i;
    RS.state.globalSettings.autoCycleBiomes = false;
    const isLocked250 = Boolean(gs.running && gs.epoch === 250 && !(RS.state.activeAccount && RS.state.activeAccount.isDev));
    if (isLocked250) {
        showToast('🌌 Locked to Singularity during Epoch 250 — choice saved for after!', 'info');
    } else {
        RS.state.biomeIdx = i;
        RS.biomes.invalidateBiomeCache();
        setTextCached('hudBiomeName', BIOME_THEMES[i].label);
    }
    buildBiomeSelectorGrid(); RS.cloud.refreshQuickLoadoutStrip(); saveGlobalSettings();
}
function toggleAutoBiomeCycle() {
    RS.state.globalSettings.autoCycleBiomes = !RS.state.globalSettings.autoCycleBiomes;
    if (gs.running) syncBiomeForEpoch(true);
    else {
        RS.state.biomeIdx = (!RS.state.globalSettings.autoCycleBiomes && isBiomeUnlockedForAccount(RS.state.globalSettings.selectedBiomeIdx))
            ? RS.state.globalSettings.selectedBiomeIdx : 0;
        RS.biomes.invalidateBiomeCache();
        setTextCached('hudBiomeName', BIOME_THEMES[RS.state.biomeIdx].label);
    }
    buildBiomeSelectorGrid(); RS.cloud.refreshQuickLoadoutStrip(); saveGlobalSettings();
}
function resetGameSettingsOnly() {
    setDifficulty('easy', false);
    RS.state.globalSettings.autoCycleBiomes = true;
    RS.state.globalSettings.selectedBiomeIdx = 0;
    if (gs.running) syncBiomeForEpoch(true);
    else { RS.state.biomeIdx = 0; RS.biomes.invalidateBiomeCache(); setTextCached('hudBiomeName', BIOME_THEMES[0].label); }
    buildBiomeSelectorGrid(); RS.cloud.refreshQuickLoadoutStrip(); saveGlobalSettings();
}

function buildVolumeSlidersUI() {
    const aud = RS.state.globalSettings.audio;
    const sl = [{ k: 'master', l: '🔊 Master' }, { k: 'music', l: '🎵 Game OST' }, { k: 'menuMusic', l: '🎹 Menu Music' }, { k: 'engine', l: '🏎️ Engine' }, { k: 'sfx', l: '⚡ SFX & EMP' }, { k: 'uiClick', l: '🖱️ UI Clicks' }];
    document.getElementById('volumeSlidersGrid').innerHTML = sl.map(s => { const p = Math.round((aud[s.k] || 0) * 100); RS.domCache[`volLbl_${s.k}`] = `${p}%`; return `<div><div class="row-between" style="font-size:10px;"><span style="color:var(--text-muted);">${s.l}</span><span id="volLbl_${s.k}" style="color:#7dd3fc;">${p}%</span></div><input type="range" id="volSld_${s.k}" min="0" max="100" value="${p}" oninput="updateVolumeSetting('${s.k}',this.value)"></div>`; }).join('');
    syncAllRangeTrackFills();
}
function updateVolumeSetting(ch, val, save = true) {
    const n = Math.max(0, Math.min(100, parseInt(val, 10) || 0)) / 100;
    RS.state.globalSettings.audio[ch] = n; setTextCached(`volLbl_${ch}`, `${Math.round(n * 100)}%`);
    const s = document.getElementById(`volSld_${ch}`); if (s) { if (String(s.value) !== String(Math.round(n * 100))) s.value = Math.round(n * 100); syncRangeTrackFill(s); }
    if (ch === 'master') RS.audio.setMasterVolumeGain(n);
    RS.audio.syncExternalTracks(); RS.audio.updateEnginePitch(); RS.audio.updateEqVisuals(gs.running && !gs.paused && !gs.dying);
    if (save) saveGlobalSettings();
}
function syncOstButtonsUI() {
    const canMix = Boolean(RS.state.activeAccount && RS.state.activeAccount.isDev), cur = RS.state.globalSettings.audio.ostMode;
    document.getElementById('ostBtn_mitadru').classList.toggle('hidden', !canMix);
    document.getElementById('ostButtonsGrid').className = canMix ? 'grid-3' : 'grid-2';
    ['synth', 'mitadru', 'custom'].forEach(m => { const b = document.getElementById(`ostBtn_${m}`); if (!b) return; b.style.borderColor = m === cur ? '#38bdf8' : '#1b202b'; b.style.background = m === cur ? 'rgba(56,189,248,0.16)' : '#0b0d13'; });
    setTextCached('hudOstShortLabel', cur === 'mitadru' ? 'MIXTAPE' : (cur === 'custom' ? 'CUSTOM' : 'SYNTH'));
    setTextCached('ostLockStatus', cur === 'mitadru' ? 'Mixtape' : (cur === 'custom' ? 'Custom' : 'Cyber-Synth'));
}
function selectOstMode(mode, save = true) {
    if (mode === 'mitadru' && !(RS.state.activeAccount && RS.state.activeAccount.isDev)) mode = 'synth';
    if (mode === 'custom' && !RS.audio.hasCustomSongLoaded()) { setTextCached('customSongStatusText', 'Upload a song first.'); return; }
    RS.state.globalSettings.audio.ostMode = mode; syncOstButtonsUI(); RS.audio.syncExternalTracks();
    if (save) saveGlobalSettings();
}
function resetSoundSettingsOnly() {
    const def = getDefaultGlobalSettings().audio;
    Object.keys(def).forEach(k => { if (k !== 'ostMode') updateVolumeSetting(k, Math.round(def[k] * 100), false); });
    selectOstMode('synth', false);
    saveGlobalSettings();
}

function buildGraphicsUI() {
    const g = RS.state.globalSettings.graphics;
    g.preset = detectMatchingGraphicsPreset(g);
    document.getElementById('gfxPresetButtonsGrid').innerHTML = ['low', 'medium', 'high', 'ultra'].map(k => `<button type="button" class="btn btn-sm ${g.preset === k ? 'btn-sky active' : ''}" onclick="applyGraphicsPreset('${k}')">${GRAPHICS_PRESETS[k].title}</button>`).join('');
    document.getElementById('gfxTogglesGrid').innerHTML = GFX_TOGGLE_META.map(t => `<button type="button" class="btn btn-xs ${g[t.k] ? 'btn-emerald' : ''}" onclick="toggleGfxOption('${t.k}')">${t.lbl}: ${g[t.k] ? 'ON' : 'OFF'}</button>`).join('');
    document.getElementById('gfxFilterButtonsGrid').innerHTML = OPTIC_FILTER_META.map(f => `<button type="button" id="fltBtn_${f.k}" class="btn btn-xs ${g.filter === f.k ? 'btn-sky active' : ''}" onclick="setVisualFilter('${f.k}')">${f.lbl}</button>`).join('');
    syncGfxSlidersDOM(); setVisualFilter(g.filter, false);
}
function syncGfxSlidersDOM() {
    const g = RS.state.globalSettings.graphics;
    const clampedRes = Math.max(0.60, Math.min(1.00, g.resScale || 1.0));
    const pxH = Math.round(1080 * clampedRes);
    setTextCached('gfxPresetActiveLabel', (g.preset || 'medium').toUpperCase());
    setTextCached('gfxResLabel', `${Math.round(clampedRes * 100)}% (${pxH}p)`);
    setTextCached('gfxSlicesLabel', `${g.roadSlices} Seg`);
    setTextCached('gfxParticleLabel', `${Math.round(g.particles * 100)}%`);
    const sRes = document.getElementById('gfxResSlider'), sSl = document.getElementById('gfxSlicesSlider'), sPar = document.getElementById('gfxParticleSlider');
    if (sRes) { sRes.value = Math.round(clampedRes * 100); syncRangeTrackFill(sRes); }
    if (sSl)  { sSl.value = g.roadSlices; syncRangeTrackFill(sSl); }
    if (sPar) { sPar.value = Math.round(g.particles * 100); syncRangeTrackFill(sPar); }
}
function applyGraphicsPreset(k, save = true) {
    const p = GRAPHICS_PRESETS[k] || GRAPHICS_PRESETS.medium;
    const { title, ...cleanPreset } = p;
    Object.assign(RS.state.globalSettings.graphics, { preset: k, ...cleanPreset });
    syncAtmosphereAndFilterOverlays();
    RS.biomes.invalidateBiomeCache();
    buildGraphicsUI(); resizeGameCanvas();
    if (save) saveGlobalSettings();
}
function syncDetectedGraphicsPreset() {
    const g = RS.state.globalSettings.graphics;
    const detected = detectMatchingGraphicsPreset(g);
    if (g.preset !== detected) {
        g.preset = detected;
        buildGraphicsUI();
    } else {
        syncGfxSlidersDOM();
    }
    RS.markSceneDirty();
}
function updateGfxResolution(v) { RS.state.globalSettings.graphics.resScale = Math.max(60, Math.min(100, parseInt(v, 10) || 100)) / 100; syncDetectedGraphicsPreset(); resizeGameCanvas(); saveGlobalSettings(); }
function updateGfxDrawSlices(v) { RS.state.globalSettings.graphics.roadSlices = Math.max(16, Math.min(48, parseInt(v, 10) || 26)); syncDetectedGraphicsPreset(); saveGlobalSettings(); }
function updateGfxParticles(v) { const p = parseInt(v, 10); RS.state.globalSettings.graphics.particles = Math.max(0, Math.min(150, Number.isNaN(p) ? 65 : p)) / 100; syncDetectedGraphicsPreset(); saveGlobalSettings(); }
function toggleGfxOption(opt) {
    RS.state.globalSettings.graphics[opt] = !RS.state.globalSettings.graphics[opt];
    RS.state.globalSettings.graphics.preset = detectMatchingGraphicsPreset(RS.state.globalSettings.graphics);
    if (opt === 'scanlines') syncAtmosphereAndFilterOverlays();
    if (opt === 'transitions' || opt === 'bloom') RS.biomes.invalidateBiomeCache();
    RS.markSceneDirty();
    buildGraphicsUI(); saveGlobalSettings();
}
function setVisualFilter(fc, save = true) {
    const safe = VALID_FILTERS.has(fc) ? fc : 'filter-standard';
    RS.state.globalSettings.graphics.filter = safe;
    syncAtmosphereAndFilterOverlays();
    OPTIC_FILTER_META.forEach(f => { const b = document.getElementById(`fltBtn_${f.k}`); if (b) b.className = f.k === safe ? 'btn btn-xs btn-sky active' : 'btn btn-xs'; });
    document.getElementById('deactivateOpticFilterBtn').classList.toggle('hidden', safe === 'filter-standard');
    RS.markSceneDirty();
    if (save) saveGlobalSettings();
}
function resetGraphicsSettingsOnly() {
    RS.state.globalSettings.graphics = getDefaultGlobalSettings().graphics;
    applyGraphicsPreset('medium', false);
    setVisualFilter('filter-standard', false);
    saveGlobalSettings();
}

async function clearLocalDeviceCache() {
    const ok = await askConfirm({ title: 'Clear Local Cache?', body: 'Resets your settings to defaults and clears local custom tracks.\nCloud scores are not affected.', okLabel: 'Clear Cache' });
    if (!ok) return;
    lsRemove(C.LS_DEVICE_CFG); lsRemove(C.LS_LAST_OUT_UID); cl.lastLoggedOutUid = ''; cl.lastLoggedOutPreview = null;
    if (RS.state.activeAccount) {
        removeAccountSettingsLocal(RS.state.activeAccount.uid);
        removeAccountFxLocal(RS.state.activeAccount.uid);
    }
    await RS.audio.clearAllLocalSongsStore(); ui.awaitingRebindAction = null;
    RS.state.globalSettings = getDefaultGlobalSettings();
    applyGlobalSettingsToRuntime();
    saveGlobalSettings(true);
    showToast('Settings & local cache reset.', 'ok'); RS.audio.playSfx('pickup');
}

function buildKeybindGridUI() {
    const it = [{ k: 'left', l: '◀ LEFT' }, { k: 'right', l: '▶ RIGHT' }, { k: 'nitro', l: '🔥 NITRO' }, { k: 'brake', l: '🛑 BRAKE' }, { k: 'emp', l: '⚡ EMP' }, { k: 'hideui', l: '👁️ HUD' }];
    it.forEach(x => { delete RS.domCache[`bindVal_${x.k}`]; });
    document.getElementById('pcKeybindGrid').innerHTML = it.map(x => `<button type="button" class="recessed-well" style="padding:7px 9px;text-align:left;cursor:pointer;" onclick="startKeyRebind('${x.k}')"><div style="font-size:8.5px;color:var(--text-dim);">${x.l}</div><div id="bindVal_${x.k}" style="font-size:11px;font-weight:700;color:#7dd3fc;margin-top:2px;"></div></button>`).join('');
    refreshKeybindLabels();
}
function startKeyRebind(act) {
    if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
    refreshKeybindLabels();
    ui.awaitingRebindAction = act;
    setTextCached(`bindVal_${act}`, 'PRESS KEY...');
}
function refreshKeybindLabels() {
    Object.entries(RS.state.globalSettings.controls.binds).forEach(([a, ks]) => {
        const txt = ks.map(k => k === ' ' ? 'SPACE' : k.toUpperCase()).join(' / ');
        RS.domCache[`bindVal_${a}`] = txt;
        const el = document.getElementById(`bindVal_${a}`); if (el) el.innerText = txt;
    });
    const k0 = (RS.state.globalSettings.controls.binds.hideui && RS.state.globalSettings.controls.binds.hideui[0]) || 'h';
    setTextCached('pcHideUiHintBadge', `[${k0 === ' ' ? 'SPACE' : k0.toUpperCase()}] UI • [ESC] Pause`);
}
function syncMobileControlTogglesUI() {
    const c = RS.state.globalSettings.controls;
    const invBtn = document.getElementById('invertGyroBtn'); if (invBtn) invBtn.innerText = `⇄ Flip: ${c.invertGyro ? 'ON' : 'OFF'}`;
    const dtBtn = document.getElementById('doubleTapNitroBtn'); if (dtBtn) { dtBtn.innerText = c.doubleTapNitro ? 'ON' : 'OFF'; dtBtn.className = c.doubleTapNitro ? 'btn btn-xs btn-emerald' : 'btn btn-xs'; }
}
function setMobileControlMode(mode, save = true) {
    RS.state.globalSettings.controls.mobileMode = mode;
    ['buttons', 'drag', 'tilt'].forEach(m => { const b = document.getElementById(`mobCtrl_${m}`); if (b) b.className = m === mode ? 'btn btn-sm btn-sky active' : 'btn btn-sm'; });
    const leftGrp = document.getElementById('mobileLeftTouchGroup'); if (leftGrp) leftGrp.style.display = mode === 'buttons' ? 'flex' : 'none';
    const gb = document.getElementById('gyroCalibrationBox');
    gb.style.opacity = mode === 'tilt' ? '1' : '0.4'; gb.style.pointerEvents = mode === 'tilt' ? 'auto' : 'none';
    if (mode === 'tilt') { calibrateTiltSensor(true); if (typeof DeviceOrientationEvent !== 'undefined' && typeof DeviceOrientationEvent.requestPermission === 'function') DeviceOrientationEvent.requestPermission().catch(() => {}); }
    if (save) saveGlobalSettings();
}
function toggleInvertGyro() { RS.state.globalSettings.controls.invertGyro = !RS.state.globalSettings.controls.invertGyro; needsGyroZero = true; syncMobileControlTogglesUI(); saveGlobalSettings(); }
function calibrateTiltSensor(silent = true) { if (hasGyroVal) { tiltCenterOffset = lastRawTilt; smoothedGyro = 0; needsGyroZero = false; } else needsGyroZero = true; setTextCached('gyroLiveAngleLabel', '0.0°'); if (!silent) RS.audio.playSfx('pickup'); }
function updateGyroSpeedSetting(val, save = true) {
    const p = Math.max(20, Math.min(100, parseInt(val, 10) || 65));
    RS.state.globalSettings.controls.gyroSensitivity = p / 100;
    setTextCached('gyroSpeedLabel', `${p}%`);
    const s = document.getElementById('gyroSpeedSlider'); if (s) { s.value = p; syncRangeTrackFill(s); }
    if (save) saveGlobalSettings();
}
function toggleDoubleTapNitro() { RS.state.globalSettings.controls.doubleTapNitro = !RS.state.globalSettings.controls.doubleTapNitro; syncMobileControlTogglesUI(); saveGlobalSettings(); }
function resetControlSettingsOnly() {
    ui.awaitingRebindAction = null;
    RS.state.globalSettings.controls = getDefaultGlobalSettings().controls;
    needsGyroZero = true;
    setMobileControlMode('buttons', false);
    updateGyroSpeedSetting(65, false);
    syncMobileControlTogglesUI();
    lockMobileLandscapeSafe();
    resizeGameCanvas();
    refreshKeybindLabels();
    saveGlobalSettings();
}

// =========================================================================
// 4. SESSION, CRISP 1080P LOCKED RESIZE, VIRTUAL VIEWPORT & ZERO-LEAK LIFECYCLE
// =========================================================================
function syncCursorVisibility() {
    const open = ['bootSplashModal', 'sessionClosedModal', 'startModal', 'gameOverModal', 'inboxModal', 'leaderboardModal', 'pauseSettingsModal', 'confirmModal']
        .some(id => { const el = document.getElementById(id); return el && el.style.display === 'flex'; });
    document.body.classList.toggle('gameplay-active', gs.running && !gs.paused && !open);
}
function toggleGameHudVisibility() { ui.isHudHidden = !ui.isHudHidden; document.getElementById('gameViewportWrapper').classList.toggle('hud-hidden', ui.isHudHidden); }

function startMainLoop() {
    if (mainLoopRafId || ui.isPortalExiting || document.hidden) return;
    lastLoopTs = performance.now();
    mainLoopRafId = requestAnimationFrame(mainLoop);
}
function stopMainLoop() {
    if (mainLoopRafId) { cancelAnimationFrame(mainLoopRafId); mainLoopRafId = 0; }
}

function startGameSession(startEp = 1) {
    if (ui.isPortalExiting) return;
    if (!RS.state.activeAccount) { showToast('Sign in or create an account first.', 'err'); RS.audio.playSfx('hit'); return; }
    if (gs.dying) finishGameOver();
    clearDoubleTapBoostTimer();
    releaseAllTouchPaddles();
    stopActiveStepperHold();
    activeLaneDragPointerId = null;
    ui.garageFxMode = ''; ui.garageFxTimer = 0;
    ui.hasTrustedGesture = true; ui.isBootSplashDismissed = true;
    document.getElementById('bootSplashModal').style.display = 'none';
    const sc = document.getElementById('sessionClosedModal'); if (sc) sc.style.display = 'none';
    if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
    RS.audio.ensureAudioEngine(); RS.cloud.reconcileActiveAccountWithPublicState();
    requestWakeLockSafe();
    if (ui.isMobileHardware) requestMobileFullscreenSafe();
    resizeGameCanvas();
    if (RS.state.globalSettings.controls.mobileMode === 'tilt') calibrateTiltSensor(true);

    ['startModal', 'pauseSettingsModal', 'leaderboardModal', 'inboxModal', 'gameOverModal', 'confirmModal'].forEach(id => { document.getElementById(id).style.display = 'none'; });
    document.getElementById('atmosphereOverlay').classList.remove('hit-flash');

    const ep = Math.max(1, Math.floor(startEp || 1));
    const st = cl.seasonStatusCache;
    const prevBest = (RS.state.activeAccount && st.phase === 'ACTIVE' && RS.state.activeAccount.stats.seasonNum === st.seasonNum)
        ? (RS.state.activeAccount.stats.seasonBest || 0) : 0;
    Object.assign(gs, {
        running: true, paused: false, dying: false, score: 0, epoch: ep, combo: 1.0, nearMisses: 0,
        armor: 100, nitroFuel: 100, empCharge: 100, distanceM: getDistanceForEpoch(ep),
        speedMps: 25, targetLane: 0, egoLaneX: 0, egoRoll: 0, boosting: false, braking: false,
        slowMoTimer: 0, invulnTimer: 0, hitFlashTimer: 0,
        entryDuration: 1.35, entryTimer: 1.35, launchGraceTimer: 1.65,
        deathDuration: 1.45, deathTimer: 0, deathLaneX: 0,
        pbStartBest: prevBest, pbBeatNotified: false,
        empWaveRadius: 0, empFlashAlpha: 0, screenShake: RS.state.globalSettings.graphics.shake ? 6 : 0,
        ep250WarnTriggered: ep > 250, ep250WarnTimer: 0, hazards: [], pickups: [], FloatingTexts: [], empFX: [],
        leadHazard: null, maxRiskPct: 0
    });
    spawnAccum = 0; pickupAccum = 0; lastLoopTs = performance.now(); RS.audio.resetMusicTimings();
    RS.markSceneDirty();
    syncBiomeForEpoch(true);
    RS.audio.playSfx('entry');
    if (ep === 249) triggerEpoch250Warning();
    else if (ep !== 250) { syncEpoch250Banners(); spawnFloat(st.phase === 'GAP' ? '⏳ PRACTICE RUN (GAP)' : '⚡ OVERDRIVE ENGAGED', '#00f5d4', -45); }
    RS.audio.syncExternalTracks(); RS.audio.updateEnginePitch(); RS.audio.updateEqVisuals(true);
    RS.render.updateHudDOM(true); RS.render.renderMiniRadar(); startMainLoop(); syncCursorVisibility();
}

function returnToMainMenu() {
    if (gs.dying) finishGameOver();
    clearDoubleTapBoostTimer();
    releaseAllTouchPaddles();
    stopActiveStepperHold();
    activeLaneDragPointerId = null;
    ui.garageFxMode = ''; ui.garageFxTimer = 0;
    Object.assign(gs, {
        running: false, paused: false, dying: false, entryTimer: 0, deathTimer: 0,
        ep250WarnTimer: 0, hitFlashTimer: 0, boosting: false, braking: false,
        slowMoTimer: 0, invulnTimer: 0, empWaveRadius: 0, empFlashAlpha: 0, screenShake: 0,
        hazards: [], pickups: [], FloatingTexts: [], empFX: [],
        leadHazard: null, maxRiskPct: 0
    });
    if (gs.epoch === 250) gs.epoch = 1;
    RS.audio.resetMusicTimings();
    document.getElementById('atmosphereOverlay').classList.remove('hit-flash');
    syncEpoch250Banners(); RS.audio.syncExternalTracks(); RS.audio.updateEnginePitch(); RS.audio.updateEqVisuals(false);
    ['pauseSettingsModal', 'gameOverModal', 'leaderboardModal', 'inboxModal', 'confirmModal'].forEach(id => { document.getElementById(id).style.display = 'none'; });
    document.getElementById('startModal').style.display = 'flex';
    const gSet = RS.state.globalSettings;
    RS.state.biomeIdx = (!gSet.autoCycleBiomes && isBiomeUnlockedForAccount(gSet.selectedBiomeIdx)) ? gSet.selectedBiomeIdx : 0;
    RS.biomes.invalidateBiomeCache();
    setTextCached('hudBiomeName', BIOME_THEMES[RS.state.biomeIdx].label);
    RS.cloud.refreshAllLiveViews(false); syncCursorVisibility();
}

function cleanupAllResources(fullDispose = false) {
    if (gs.dying) finishGameOver();
    clearDoubleTapBoostTimer();
    releaseAllTouchPaddles();
    stopActiveStepperHold();
    releaseWakeLockSafe();
    activeLaneDragPointerId = null;
    if (ui.colorSyncDebounceTimer) commitActiveColorChange(true);
    RS.cloud.flushAccountSettingsSync();
    stopMainLoop();
    if (seasonClockIntervalId) { clearInterval(seasonClockIntervalId); seasonClockIntervalId = null; }
    RS.cloud.disconnectRealtimeStream();
    if (fullDispose) {
        RS.audio.disposeAudioEngine();
        RS.audio.revokeCustomSongUrl();
    } else {
        RS.audio.silenceAllAudio();
    }
}

function ensureSessionSystemsAlive(pullCloud = false) {
    if (ui.isPortalExiting || document.hidden) return;
    if (canvas.width < 120 || canvas.height < 120) RS.biomes.invalidateBiomeCache(true);
    scheduleResizeCanvas();
    requestWakeLockSafe();
    RS.audio.resumeAudioForeground();
    startSeasonClockTicker();
    RS.cloud.connectRealtimeStream();
    RS.markSceneDirty();
    startMainLoop();
    try { RS.render.renderSceneFrame(performance.now(), 0.01667); } catch (e) {}
    if (pullCloud) {
        const now = performance.now();
        if (now - lastAutoPullTs >= 6000) {
            lastAutoPullTs = now;
            RS.cloud.pullPublicState(true);
        }
    }
}

function exitGamePortal() {
    if (gs.dying) finishGameOver();
    ui.isPortalExiting = true; gs.running = false; gs.paused = true; gs.boosting = false; gs.braking = false;
    cleanupAllResources(true);
    if (document.fullscreenElement && document.exitFullscreen) document.exitFullscreen().catch(() => {});
    ['startModal', 'pauseSettingsModal', 'gameOverModal', 'leaderboardModal', 'inboxModal', 'confirmModal', 'bootSplashModal'].forEach(id => {
        const el = document.getElementById(id); if (el) el.style.display = 'none';
    });
    const closedEl = document.getElementById('sessionClosedModal');
    if (closedEl) closedEl.style.display = 'flex';
    syncCursorVisibility();
}

function reopenGamePortal() {
    ui.isPortalExiting = false; ui.hasTrustedGesture = true; ui.isBootSplashDismissed = true;
    const closedEl = document.getElementById('sessionClosedModal'); if (closedEl) closedEl.style.display = 'none';
    RS.biomes.invalidateBiomeCache(true);
    resizeGameCanvas();
    requestWakeLockSafe();
    RS.audio.ensureAudioEngine(); RS.audio.startMusicScheduler();
    RS.audio.loadCustomSongForActiveAccount();
    lastAutoPullTs = performance.now();
    RS.cloud.pullPublicState(true); RS.cloud.connectRealtimeStream();
    startSeasonClockTicker();
    returnToMainMenu();
    startMainLoop();
}

function scheduleResizeCanvas() {
    if (resizeRafId) return;
    resizeRafId = requestAnimationFrame(() => { resizeRafId = 0; resizeGameCanvas(); });
}

function resizeGameCanvas() {
    detectDeviceHardware();
    const wrap = document.getElementById('gameViewportWrapper'), vv = window.visualViewport;
    let winW = Math.round((vv && vv.width) || window.innerWidth || document.documentElement.clientWidth || (window.screen && window.screen.width) || 360);
    let winH = Math.round((vv && vv.height) || window.innerHeight || document.documentElement.clientHeight || (window.screen && window.screen.height) || 640);
    if (winW < 120) winW = Math.max(320, document.documentElement.clientWidth || 360);
    if (winH < 120) winH = Math.max(240, document.documentElement.clientHeight || 640);

    let cssW = winW, cssH = winH;
    const isRotatedPortrait = Boolean(ui.isMobileHardware && winH > winW);
    ui.isRotatedPortrait = isRotatedPortrait;
    wrap.classList.toggle('is-rotated-portrait', isRotatedPortrait);
    if (isRotatedPortrait) {
        cssW = winH; cssH = winW;
        wrap.style.left = `${winW}px`; wrap.style.width = `${winH}px`; wrap.style.height = `${winW}px`;
        wrap.style.transformOrigin = 'top left'; wrap.style.transform = 'rotate(90deg)';
    } else {
        wrap.style.left = '0px'; wrap.style.width = `${winW}px`; wrap.style.height = `${winH}px`;
        wrap.style.transformOrigin = ''; wrap.style.transform = 'none';
    }

    // Logical coordinate space keeps exact UI/physics ratios; backing buffer renders RAZOR-SHARP 1080p locked!
    const VIRT_H = 720;
    const aspect = Math.max(0.55, Math.min(2.65, cssW / Math.max(1, cssH)));
    const virtW = Math.max(396, Math.round(VIRT_H * aspect));

    const resScale = Math.max(0.60, Math.min(1.00, RS.state.globalSettings.graphics.resScale || 1.0));
    let targetH = Math.max(360, Math.min(1080, Math.round(1080 * resScale)));
    let targetW = Math.round(targetH * aspect);
    // Strict 1080p pixel ceiling on ultrawide monitors/phones while keeping exact aspect ratio (sx === sy, zero blur/distortion)
    if (targetW > 2560) {
        targetW = 2560;
        targetH = Math.max(360, Math.round(targetW / aspect));
    }

    const dimsChanged = (canvas.width !== targetW || canvas.height !== targetH || gs.viewW !== virtW || gs.viewH !== VIRT_H);
    if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
    }
    const sx = targetW / virtW, sy = targetH / VIRT_H;
    ctx.setTransform(sx, 0, 0, sy, 0, 0);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    gs.scaleX = sx; gs.scaleY = sy;
    gs.cssW = cssW; gs.cssH = cssH;
    gs.viewW = virtW; gs.viewH = VIRT_H;
    if (dimsChanged) RS.biomes.invalidateBiomeCache();
    RS.markSceneDirty();
    if (pauseModalEl.style.display === 'flex' && ui.currentSettingsTab === 'garage') RS.render.syncGarageCanvasResolution();
}

function requestMobileFullscreenSafe() {
    if (!ui.isMobileHardware || ui.isPortalExiting) return;
    if (ui.isStandalonePwa) {
        lockMobileLandscapeSafe();
        setTimeout(resizeGameCanvas, 120);
        return;
    }
    const el = document.documentElement;
    if (!document.fullscreenElement && el.requestFullscreen) {
        el.requestFullscreen({ navigationUI: 'hide' }).then(() => {
            lockMobileLandscapeSafe();
            setTimeout(resizeGameCanvas, 120);
        }).catch(() => resizeGameCanvas());
    }
}

function enterFromBootSplash() {
    if (ui.isBootSplashDismissed) return;
    ui.isBootSplashDismissed = true; ui.hasTrustedGesture = true;
    ui.mainMenuSplashGuardUntil = performance.now() + 340;
    document.getElementById('bootSplashModal').style.display = 'none';
    document.getElementById('startModal').style.display = 'flex';
    requestWakeLockSafe();
    if (ui.isMobileHardware) requestMobileFullscreenSafe();
    const actx = RS.audio.ensureAudioEngine();
    RS.audio.startMusicScheduler();
    RS.audio.resetMusicTimings();
    if (actx && actx.state === 'running') RS.audio.tickMusicScheduler();
    RS.audio.playSfx('pickup'); syncCursorVisibility();
}

// =========================================================================
// 5. EVENT & INPUT BINDINGS + GPU CONTEXT RECOVERY
// =========================================================================
canvas.addEventListener('contextlost', e => { e.preventDefault(); });
canvas.addEventListener('contextrestored', () => {
    RS.biomes.invalidateBiomeCache(true);
    ensureSessionSystemsAlive(false);
});

['pointerdown', 'click'].forEach(evt => document.getElementById('startModal').addEventListener(evt, e => { if (performance.now() < ui.mainMenuSplashGuardUntil) { e.preventDefault(); e.stopPropagation(); } }, true));
document.getElementById('bootSplashModal').addEventListener('click', () => enterFromBootSplash());
document.getElementById('bootEnterBtn').addEventListener('click', e => { e.stopPropagation(); enterFromBootSplash(); });

function mapPointerToLane(e) {
    const rot = ui.isRotatedPortrait;
    const xCss = rot ? e.clientY : e.clientX;
    const yCss = rot ? (window.innerWidth - e.clientX) : e.clientY;
    const W = gs.viewW, H = gs.viewH;
    const x = (xCss / Math.max(1, gs.cssW || window.innerWidth || W)) * W;
    const y = (yCss / Math.max(1, gs.cssH || window.innerHeight || H)) * H;
    const hY = H * 0.42, rc = Math.sin(gs.distanceM * 0.012) * 0.65;
    let zTap = C.EGO_Z_CENTER;
    if (y > hY + 12) zTap = Math.max(1.1, Math.min(18, getPerspectiveFocal(W, H) / Math.max(1, (y - hY) / (1.72 * 0.36))));
    let best = Math.round(gs.targetLane), minD = Infinity;
    for (const l of C.LANES) { const d = Math.abs(x - projectX(l, zTap, W, H, rc)); if (d < minD) { minD = d; best = l; } }
    return best;
}

canvas.addEventListener('pointerdown', e => {
    if (e.isTrusted) ui.hasTrustedGesture = true;
    if (!gs.running || gs.paused || gs.dying || !ui.isMobileHardware) return;
    const now = performance.now(), dtTap = now - lastTapTs;
    const tapDist = Math.hypot(e.clientX - lastTapX, e.clientY - lastTapY);
    if (RS.state.globalSettings.controls.doubleTapNitro && dtTap > 40 && dtTap < 270 && tapDist < 72) {
        setBoosting(true, true);
        clearDoubleTapBoostTimer();
        dtBoostTimer = setTimeout(() => { dtBoostTimer = null; setBoosting(false, true); }, 1100);
    }
    lastTapTs = now; lastTapX = e.clientX; lastTapY = e.clientY;

    if (RS.state.globalSettings.controls.mobileMode === 'drag') {
        activeLaneDragPointerId = e.pointerId;
        if (canvas.setPointerCapture) { try { canvas.setPointerCapture(e.pointerId); } catch (err) {} }
        setDiscreteTargetLane(mapPointerToLane(e));
    }
});
canvas.addEventListener('pointermove', e => {
    if (!gs.running || gs.paused || gs.dying || !ui.isMobileHardware) return;
    if (RS.state.globalSettings.controls.mobileMode === 'drag' && activeLaneDragPointerId === e.pointerId) {
        setDiscreteTargetLane(mapPointerToLane(e));
    }
});
['pointerup', 'pointercancel', 'lostpointercapture'].forEach(ev => canvas.addEventListener(ev, e => {
    if (activeLaneDragPointerId === e.pointerId) activeLaneDragPointerId = null;
}));

(function bindMobileTouchSlidersAndScroll() {
    let activeSld = null, activeScr = null, activeTabBar = null;
    let lastX = 0, lastY = 0, dragDist = 0, isDrag = false, suppressUntil = 0;
    let velV = 0, velH = 0, lastTs = 0, rafId = 0, lastMomTs = 0;

    const stopMom = () => { if (rafId) { cancelAnimationFrame(rafId); rafId = 0; } velV = 0; velH = 0; };
    const findScr = el => { let c = el; while (c && c !== document.body) { if (c.classList && c.classList.contains('modal-scroll') && c.scrollHeight > c.clientHeight + 1) return c; c = c.parentElement; } return null; };
    const findTabBar = el => { let c = el; while (c && c !== document.body) { if (c.classList && c.classList.contains('tab-bar') && c.scrollWidth > c.clientWidth + 1) return c; c = c.parentElement; } return null; };
    const setSld = (cx, cy, sld) => {
        const r = sld.getBoundingClientRect();
        const ratio = Math.max(0, Math.min(1, ui.isRotatedPortrait ? (cy - r.top) / Math.max(1, r.height) : (cx - r.left) / Math.max(1, r.width)));
        const mn = parseFloat(sld.min) || 0, mx = parseFloat(sld.max) || 100, st = parseFloat(sld.step) || 1;
        const v = Math.max(mn, Math.min(mx, Math.round((mn + ratio * (mx - mn) - mn) / st) * st + mn));
        if (String(sld.value) !== String(v)) { sld.value = v; syncRangeTrackFill(sld); sld.dispatchEvent(new Event('input', { bubbles: true })); }
    };
    ['click', 'pointerup'].forEach(ev => document.addEventListener(ev, e => { if (performance.now() < suppressUntil) { e.preventDefault(); e.stopPropagation(); } }, true));
    document.addEventListener('touchstart', e => {
        if (!ui.isMobileHardware || !e.touches[0]) return;
        suppressUntil = 0;
        if (e.target && e.target.closest && e.target.closest('.color-track, .num-step-btn')) return;
        stopMom(); const t = e.touches[0]; lastX = t.clientX; lastY = t.clientY; dragDist = 0; isDrag = false; lastTs = performance.now();
        const sld = e.target.closest ? e.target.closest('input[type="range"]') : null;
        if (sld) { activeSld = sld; activeScr = null; activeTabBar = null; if (e.cancelable) e.preventDefault(); setSld(t.clientX, t.clientY, sld); return; }
        activeSld = null;
        activeTabBar = ui.isRotatedPortrait ? findTabBar(e.target) : null;
        activeScr = (ui.isRotatedPortrait && !activeTabBar) ? findScr(e.target) : null;
    }, { capture: true, passive: false });
    document.addEventListener('touchmove', e => {
        if (!ui.isMobileHardware || !e.touches[0]) return;
        const t = e.touches[0], now = performance.now(), dt = Math.max(4, now - lastTs); lastTs = now;
        if (activeSld) { if (e.cancelable) e.preventDefault(); setSld(t.clientX, t.clientY, activeSld); return; }
        if (activeTabBar) {
            const dx = t.clientX - lastX, dy = t.clientY - lastY; lastX = t.clientX; lastY = t.clientY; dragDist += Math.hypot(dx, dy);
            if (dragDist > 6) isDrag = true;
            if (isDrag) { if (e.cancelable) e.preventDefault(); activeTabBar.scrollLeft -= dy; velH = velH * 0.45 + (-dy / dt) * 0.55; }
            return;
        }
        if (activeScr) {
            const dx = t.clientX - lastX, dy = t.clientY - lastY; lastX = t.clientX; lastY = t.clientY; dragDist += Math.hypot(dx, dy);
            if (dragDist > 6) isDrag = true;
            if (isDrag) { if (e.cancelable) e.preventDefault(); activeScr.scrollTop += dx; velV = velV * 0.45 + (dx / dt) * 0.55; }
        }
    }, { capture: true, passive: false });
    document.addEventListener('touchend', () => {
        if (isDrag && (activeScr || activeTabBar)) {
            suppressUntil = performance.now() + 140;
            const scr = activeScr, tabBar = activeTabBar;
            let vV = velV * 1000, vH = velH * 1000;
            lastMomTs = performance.now();
            const step = ts => {
                const dtS = Math.min(0.05, Math.max(0.001, (ts - lastMomTs) / 1000)); lastMomTs = ts;
                const decay = Math.pow(0.90, dtS * 60);
                let alive = false;
                if (scr && Math.abs(vV) > 25) { scr.scrollTop += vV * dtS; vV *= decay; alive = true; }
                if (tabBar && Math.abs(vH) > 25) { tabBar.scrollLeft += vH * dtS; vH *= decay; alive = true; }
                rafId = alive ? requestAnimationFrame(step) : 0;
            };
            if (Math.abs(vV) > 70 || Math.abs(vH) > 70) rafId = requestAnimationFrame(step);
        }
        activeSld = null; activeScr = null; activeTabBar = null; isDrag = false;
    }, { capture: true, passive: true });
})();

window.addEventListener('deviceorientation', e => {
    if (e.beta === null && e.gamma === null) return;
    const now = performance.now();
    const gyroDt = lastGyroTs ? Math.min(0.08, Math.max(0.004, (now - lastGyroTs) / 1000)) : 0.0167;
    lastGyroTs = now;
    const ang = (screen.orientation && typeof screen.orientation.angle === 'number') ? screen.orientation.angle : 0;
    let raw = ang === 90 ? (e.beta || 0) : (ang === 270 || ang === -90 ? -(e.beta || 0) : (ui.isRotatedPortrait ? (e.beta || 0) : (e.gamma || 0)));
    if (RS.state.globalSettings.controls.invertGyro) raw = -raw;
    lastRawTilt = raw; hasGyroVal = true;
    if (needsGyroZero) { tiltCenterOffset = raw; smoothedGyro = 0; needsGyroZero = false; }
    const rd = raw - tiltCenterOffset, dz = Math.abs(rd) < 1.1 ? 0 : (rd > 0 ? rd - 1.1 : rd + 1.1);
    smoothedGyro += (dz - smoothedGyro) * (1 - Math.exp(-16 * gyroDt));
    if (RS.state.globalSettings.controls.mobileMode === 'tilt') setTextCached('gyroLiveAngleLabel', `${smoothedGyro > 0.2 ? '+' : ''}${smoothedGyro.toFixed(1)}°`);
    if (!gs.running || gs.paused || gs.dying || RS.state.globalSettings.controls.mobileMode !== 'tilt') return;
    const maxDeg = 18.0 - RS.state.globalSettings.controls.gyroSensitivity * 11.0;
    const targetF = Math.max(-2, Math.min(2, (smoothedGyro / Math.max(4.5, maxDeg)) * 2.25));
    if (Math.abs(targetF - Math.round(gs.targetLane)) >= 0.42) setDiscreteTargetLane(Math.round(targetF));
});

window.addEventListener('keydown', e => {
    if (e.isTrusted) ui.hasTrustedGesture = true;
    if (!ui.isBootSplashDismissed && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); enterFromBootSplash(); return; }
    if (document.activeElement && (document.activeElement.tagName === 'INPUT' || document.activeElement.tagName === 'TEXTAREA')) { if (e.key === 'Escape') document.activeElement.blur(); return; }
    if (!RS.state.activeAccount) return;
    RS.audio.ensureAudioEngine();
    const k = e.key.toLowerCase();
    if (ui.awaitingRebindAction) {
        e.preventDefault();
        if (k !== 'escape' && k.length >= 1 && k.length <= 16) {
            const binds = RS.state.globalSettings.controls.binds;
            const targetAct = ui.awaitingRebindAction;
            Object.keys(binds).forEach(act => {
                if (act === targetAct) return;
                const filtered = binds[act].filter(bk => bk !== k);
                if (filtered.length > 0) binds[act] = filtered;
            });
            binds[targetAct] = [k];
            saveGlobalSettings();
        }
        ui.awaitingRebindAction = null; refreshKeybindLabels(); return;
    }
    if (e.key === 'Escape') {
        e.preventDefault();
        if (document.getElementById('confirmModal').style.display === 'flex') { resolveConfirmModal(false); return; }
        if (document.getElementById('leaderboardModal').style.display === 'flex') { RS.cloud.closeLeaderboardModal(); return; }
        if (document.getElementById('inboxModal').style.display === 'flex') { RS.cloud.closeInboxModal(); return; }
        if (pauseModalEl.style.display === 'flex') { resumeFromSettings(); return; }
        if (gs.running && !gs.dying) openSettingsModal('game');
        return;
    }
    if (!gs.running || gs.paused || gs.dying) return;
    const b = RS.state.globalSettings.controls.binds;
    if (b.hideui.includes(k) && !e.repeat) { e.preventDefault(); toggleGameHudVisibility(); return; }
    if (b.left.includes(k)) { if (!e.repeat) steerLane(-1); return; }
    if (b.right.includes(k)) { if (!e.repeat) steerLane(1); return; }
    if (b.nitro.includes(k)) { setBoosting(true); return; }
    if (b.brake.includes(k)) { setBraking(true); return; }
    if (b.emp.includes(k)) { e.preventDefault(); if (!e.repeat) triggerNeuralEmp(); return; }
    if (k === 'r' && RS.state.activeAccount && RS.state.activeAccount.isDev && !e.repeat) { e.preventDefault(); RS.cloud.devRefillAllSystems(); return; }
});
window.addEventListener('keyup', e => { const k = e.key.toLowerCase(), b = RS.state.globalSettings.controls.binds; if (b.nitro.includes(k)) setBoosting(false); else if (b.brake.includes(k)) setBraking(false); });
document.addEventListener('click', e => {
    if (e.isTrusted) ui.hasTrustedGesture = true;
    const btn = e.target.closest('button');
    if (btn && !btn.disabled && !btn.classList.contains('touch-paddle') && !btn.classList.contains('num-step-btn')) RS.audio.playSfx('uiClick');
}, { passive: true });

window.addEventListener('resize', scheduleResizeCanvas);
if (window.visualViewport) window.visualViewport.addEventListener('resize', scheduleResizeCanvas);
window.addEventListener('orientationchange', () => {
    needsGyroZero = true;
    lockMobileLandscapeSafe();
    setTimeout(scheduleResizeCanvas, 80);
    setTimeout(scheduleResizeCanvas, 260);
});
window.addEventListener('pagehide', e => cleanupAllResources(!e.persisted));
window.addEventListener('beforeunload', () => cleanupAllResources(true));
window.addEventListener('pageshow', () => {
    if (ui.isPortalExiting) { reopenGamePortal(); return; }
    ensureSessionSystemsAlive(true);
});
window.addEventListener('online', async () => {
    lastAutoPullTs = performance.now();
    await RS.cloud.pullPublicState(true);
    if (!RS.state.activeAccount) {
        const savedUid = lsGet(C.LS_ACTIVE_UID, '');
        if (/^\d{17}$/.test(savedUid)) {
            const accRes = await RS.cloud.fbRequest(`/accounts/${savedUid}`, 'GET', null, 4500);
            if (accRes.ok && accRes.data) {
                const norm = RS.cloud.normalizeAccount(accRes.data, savedUid);
                if (norm && (norm.isDev || !cl.revokedCache[norm.pubId])) RS.cloud.activateAccountSession(norm);
            }
        }
    }
    RS.cloud.connectRealtimeStream();
});
window.addEventListener('blur', () => {
    clearDoubleTapBoostTimer();
    releaseAllTouchPaddles();
    stopActiveStepperHold();
    activeLaneDragPointerId = null;
    gs.boosting = false; gs.braking = false;
    if (gs.dying) { finishGameOver(); return; }
    if (gs.running && !gs.paused && !ui.isPortalExiting) openSettingsModal('game');
});
window.addEventListener('focus', () => ensureSessionSystemsAlive(true));
document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
        clearDoubleTapBoostTimer();
        releaseAllTouchPaddles();
        stopActiveStepperHold();
        releaseWakeLockSafe();
        activeLaneDragPointerId = null;
        gs.boosting = false; gs.braking = false;
        if (gs.dying) finishGameOver();
        if (ui.colorSyncDebounceTimer) commitActiveColorChange(true);
        RS.cloud.flushAccountSettingsSync();
        if (gs.running && !gs.paused) openSettingsModal('game');
        stopMainLoop();
        if (seasonClockIntervalId) { clearInterval(seasonClockIntervalId); seasonClockIntervalId = null; }
        RS.cloud.disconnectRealtimeStream();
        RS.audio.silenceAllAudio();
    } else {
        ensureSessionSystemsAlive(true);
    }
});

Object.assign(RS, {
    applyGlobalSettingsToRuntime,
    syncCursorVisibility, syncOstButtonsUI, syncDevUiVisibility,
    selectOstMode, buildBiomeSelectorGrid, buildGarageUI,
    isBiomeUnlockedForAccount, spawnFloat, startGameSession, returnToMainMenu
});

Object.assign(window, {
    switchAuthSubTab: RS.cloud.switchAuthSubTab, createNewPilotAccount: RS.cloud.createNewPilotAccount, signInWithUid: RS.cloud.signInWithUid,
    logoutActiveAccount: RS.cloud.logoutActiveAccount, logoutFromProfile: RS.cloud.logoutFromProfile,
    toggleRevealField: RS.cloud.toggleRevealField, copyCurrentAccountUid: RS.cloud.copyCurrentAccountUid, copyPrevAccountUid: RS.cloud.copyPrevAccountUid,
    copyUidDirect: RS.cloud.copyUidDirect, copyPubIdDirect: RS.cloud.copyPubIdDirect, dismissNewUidBanner: RS.cloud.dismissNewUidBanner,
    deleteActiveAccountSelf: RS.cloud.deleteActiveAccountSelf, deleteAccountByPubId: RS.cloud.deleteAccountByPubId,
    resolveConfirmModal, forceManualCloudSync: RS.cloud.forceManualCloudSync,
    startGameSession, returnToMainMenu, exitGamePortal, reopenGamePortal, toggleGameHudVisibility,
    openInboxModal: RS.cloud.openInboxModal, closeInboxModal: RS.cloud.closeInboxModal, switchInboxTab: RS.cloud.switchInboxTab,
    acknowledgeStaticSlot: RS.cloud.acknowledgeStaticSlot, markAllInboxRead: RS.cloud.markAllInboxRead,
    claimSeasonResultReward: RS.cloud.claimSeasonResultReward, equipRewardFromInbox: RS.cloud.equipRewardFromInbox,
    openLeaderboardModal: RS.cloud.openLeaderboardModal, closeLeaderboardModal: RS.cloud.closeLeaderboardModal,
    toggleLbDevManage: RS.cloud.toggleLbDevManage,
    openSettingsModal, resumeFromSettings, switchSettingsTab,
    setDifficulty, selectManualBiome, toggleAutoBiomeCycle, resetGameSettingsOnly,
    selectGarageColorChannel, syncGarageColorStudioUI, pickGarageSwatch, handleColorHexInput, applyGaragePreset, selectFxAnim, selectNitroSkin, resetVehicleCustomization,
    toggleGarageNitroPreview, triggerGarageEmpPreview, triggerGarageEntryPreview, triggerGarageDeathPreview,
    selectOstMode, updateVolumeSetting,
    handleCustomSongUpload: RS.audio.handleCustomSongUpload, removeCurrentPilotCustomSong: RS.audio.removeCurrentPilotCustomSong, deleteCustomSongByUid: RS.audio.deleteCustomSongByUid,
    resetSoundSettingsOnly,
    setMobileControlMode, toggleInvertGyro, calibrateTiltSensor, updateGyroSpeedSetting, toggleDoubleTapNitro, startKeyRebind, resetControlSettingsOnly,
    applyGraphicsPreset, updateGfxResolution, updateGfxDrawSlices, updateGfxParticles, toggleGfxOption, setVisualFilter, resetGraphicsSettingsOnly, clearLocalDeviceCache,
    toggleDevGodMode: RS.cloud.toggleDevGodMode, devRefillAllSystems: RS.cloud.devRefillAllSystems, devStartAtCustomEpoch: RS.cloud.devStartAtCustomEpoch,
    devShiftSeason: RS.cloud.devShiftSeason, devStepSeasonPhase: RS.cloud.devStepSeasonPhase, devResetSeasons: RS.cloud.devResetSeasons,
    devResetSpecificScore: RS.cloud.devResetSpecificScore, devResetAllScores: RS.cloud.devResetAllScores, devDeleteAllNonDevAccounts: RS.cloud.devDeleteAllNonDevAccounts,
    devFactoryPurgeDatabase: RS.cloud.devFactoryPurgeDatabase, renderDevAccountsList: RS.cloud.renderDevAccountsList,
    steerLane, setBoosting, setBraking, triggerNeuralEmp
});

// =========================================================================
// 6. BOOT & SILKY NATIVE-REFRESH MAIN LOOP
// =========================================================================
function startSeasonClockTicker() {
    if (seasonClockIntervalId) return;
    seasonClockIntervalId = setInterval(() => {
        if (ui.isPortalExiting || document.hidden) return;
        const prevS = cl.seasonStatusCache.seasonNum, prevP = cl.seasonStatusCache.phase;
        cl.seasonStatusCache = RS.cloud.computeSeasonStatus();
        if (cl.seasonStatusCache.seasonNum !== prevS || cl.seasonStatusCache.phase !== prevP) {
            RS.cloud.reconcileActiveAccountWithPublicState();
            RS.cloud.refreshAllLiveViews(true);
            if (RS.state.activeAccount && RS.state.activeAccount.isDev) RS.cloud.devSyncNaturalSeasonRollover();
        } else if (!gs.running) {
            RS.cloud.refreshSeasonUI();
            if (document.getElementById('inboxModal').style.display === 'flex') RS.cloud.renderStaticInboxSlots();
        }
    }, 1000);
}

function mainLoop(now) {
    if (ui.isPortalExiting || document.hidden) { mainLoopRafId = 0; return; }
    mainLoopRafId = requestAnimationFrame(mainLoop);
    try {
        const dt = Math.min(0.05, Math.max(0.001, (now - lastLoopTs) / 1000));
        lastLoopTs = now;

        const isPauseOpen = Boolean(pauseModalEl && pauseModalEl.style.display === 'flex');
        const isGarageOpen = Boolean(isPauseOpen && ui.currentSettingsTab === 'garage');

        if (isGarageOpen) {
            if (ui.sceneDirty) {
                ui.sceneDirty = false;
                if (gs.scaleX && gs.scaleY) ctx.setTransform(gs.scaleX, 0, 0, gs.scaleY, 0, 0);
                RS.render.renderSceneFrame(now, dt);
            } else {
                const cust = RS.state.activeAccount ? RS.state.activeAccount.custom : DEFAULT_VEHICLE_CUST;
                RS.render.renderGaragePreview(now, dt, cust);
            }
            return;
        }

        if (gs.running && gs.paused) {
            if (!ui.sceneDirty) return;
            ui.sceneDirty = false;
            if (gs.scaleX && gs.scaleY) ctx.setTransform(gs.scaleX, 0, 0, gs.scaleY, 0, 0);
            RS.render.renderSceneFrame(now, dt);
            return;
        }

        ui.sceneDirty = false;
        if (gs.scaleX && gs.scaleY) ctx.setTransform(gs.scaleX, 0, 0, gs.scaleY, 0, 0);
        updateGamePhysics(dt, now);
        RS.render.renderSceneFrame(now, dt);
    } catch (err) {
        console.error('Frame error:', err);
        try { if (gs.scaleX && gs.scaleY) ctx.setTransform(gs.scaleX, 0, 0, gs.scaleY, 0, 0); } catch (e) {}
    }
}

async function bootEngine() {
    detectDeviceHardware();
    initNumberSteppers();
    bindTouchPaddles();
    applyGlobalSettingsToRuntime(true);

    resizeGameCanvas();
    requestAnimationFrame(() => resizeGameCanvas());
    setTimeout(resizeGameCanvas, 180);
    setTimeout(resizeGameCanvas, 550);

    RS.cloud.refreshSeasonUI();
    RS.render.renderMiniRadar();
    RS.audio.startMusicScheduler();
    startSeasonClockTicker();
    startMainLoop();

    const savedUid = lsGet(C.LS_ACTIVE_UID, '');
    const reqs = [RS.cloud.fbRequest('/public', 'GET', null, 6000)];
    const hasSavedUid = /^\d{17}$/.test(savedUid);
    if (hasSavedUid) {
        reqs.push(RS.cloud.fbRequest(`/accounts/${savedUid}`, 'GET', null, 5000));
        if (savedUid === C.CANONICAL_DEV_UID) reqs.push(RS.cloud.fbRequest(`/da/${C.CANONICAL_DEV_UID}/n`, 'GET', null, 5000));
    }

    const [pubRes, accRes, daRes] = await Promise.all(reqs);
    if (pubRes && pubRes.ok) { RS.cloud.hydratePublicSnapshot(pubRes.data || {}); RS.cloud.setRealtimeStatusUI('live'); }
    else RS.cloud.setRealtimeStatusUI('offline');

    if (daRes && daRes.ok && typeof daRes.data === 'number') cl.devNonce = Math.max(cl.devNonce, daRes.data);

    let signedInAcc = null;
    if (hasSavedUid && accRes && accRes.ok && accRes.data) {
        const norm = RS.cloud.normalizeAccount(accRes.data, savedUid);
        if (norm && (norm.isDev || !cl.revokedCache[norm.pubId])) signedInAcc = norm;
        else if (norm && cl.revokedCache[norm.pubId]) {
            lsRemove(C.LS_ACTIVE_UID);
            removeAccountSettingsLocal(norm.uid);
            removeAccountFxLocal(norm.uid);
            RS.cloud.fbRootPatch({ [`accounts/${norm.uid}`]: null, [`po/${norm.pubId}`]: null });
        }
    } else if (hasSavedUid && accRes && accRes.ok && !accRes.data) {
        lsRemove(C.LS_ACTIVE_UID);
        removeAccountSettingsLocal(savedUid);
        removeAccountFxLocal(savedUid);
    }

    if (signedInAcc) {
        RS.cloud.activateAccountSession(signedInAcc);
    } else {
        await RS.cloud.loadLastLoggedOutPreview();
        applyGlobalSettingsToRuntime();
        RS.cloud.refreshAllLiveViews(false);
        syncDevUiVisibility();
    }

    RS.cloud.connectRealtimeStream();
}

bootEngine();
})();
