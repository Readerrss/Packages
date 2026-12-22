(() => {
'use strict';

const RS = window.RS;
const { C, SEASON_FX_SKINS, VEHICLE_FX_ANIMS, SKIN_TO_FX_ANIM, FX_ANIM_TO_SKIN, BIOME_THEMES, DEFAULT_VEHICLE_CUST, DEV_DEFAULT_CUST, DIFFICULTY_PRESETS } = RS;
const {
    normalizeHexColor, toArraySafe, lsSet, lsRemove, lsGetJson, getSeasonFeaturedSkin,
    getDefaultGlobalSettings, sanitizeGlobalSettings,
    loadAccountSettingsLocal, saveAccountSettingsLocal, removeAccountSettingsLocal,
    loadAccountFxLocal, saveAccountFxLocal, removeAccountFxLocal,
    setTextCached, escapeHtml, formatUidSpaced, formatRelativeTime, formatCountdown,
    showToast, copyTextReliable, askConfirm
} = RS.util;

const cl = RS.state.cloud;
let rtEventSource = null, rtReconnectTimer = null, rtPollTimer = null, rtReconnectDelayMs = 5000;
let isAuthBusy = false, lastPrivateSyncSig = '', cloudSettingsSupported = true, cloudFxAnimSupported = true;
let writeQueue = Promise.resolve();

function enqueueWrite(taskFn) {
    const next = writeQueue.then(taskFn, taskFn);
    writeQueue = next.catch(() => {});
    return next;
}

function setRealtimeStatusUI(state) {
    const text = state === 'live' ? '🔒 LIVE' : (state === 'syncing' ? '🟡 SYNC' : '🔴 OFFLINE');
    const cls = state === 'live' ? 'badge badge-emerald mono' : (state === 'syncing' ? 'badge badge-amber mono' : 'badge badge-red mono');
    ['rtSyncStatusBadge', 'devRtBadge'].forEach(id => {
        const el = document.getElementById(id);
        if (el) { el.innerText = text; el.className = cls; }
    });
}

async function fbRequest(path, method = 'GET', bodyObj = null, timeoutMs = 5500) {
    const ctrl = new AbortController();
    const tid = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
        const opts = { method, signal: ctrl.signal, cache: 'no-store' };
        if (bodyObj !== null) {
            opts.headers = { 'Content-Type': 'application/json' };
            opts.body = JSON.stringify(bodyObj);
        }
        const res = await fetch(`${C.FB_BASE_URL}${path}.json`, opts);
        if (!res.ok) return { ok: false, status: res.status, data: null };
        const data = await res.json();
        return { ok: true, status: res.status, data };
    } catch (e) {
        return { ok: false, status: 0, data: null };
    } finally {
        clearTimeout(tid);
    }
}

function makePulsePayload(op, pubId, sNum = 1) {
    const pid = (C.CLIENT_ID + '_' + Date.now().toString(36) + '_' + Math.floor(Math.random() * 1e5).toString(36)).slice(0, 60);
    cl.lastSeenPulsePid = pid;
    cl.seenPulseIds.add(pid);
    if (cl.seenPulseIds.size > 1500) cl.seenPulseIds.clear();
    return { pid, op: String(op).slice(0, 24), pubId: String(pubId || '').slice(0, 32), sNum: Math.max(1, Number(sNum) || 1), ts: Date.now() };
}

async function fbRootPatch(patchMap, timeoutMs = 6500) {
    const keys = Object.keys(patchMap), cleaned = {};
    for (let i = 0; i < keys.length; i++) {
        const k = keys[i].replace(/^\/+|\/+$/g, '');
        let hasParentNull = false;
        for (let j = 0; j < keys.length; j++) {
            if (i === j) continue;
            const other = keys[j].replace(/^\/+|\/+$/g, '');
            if (patchMap[keys[j]] === null && k.startsWith(other + '/')) { hasParentNull = true; break; }
        }
        if (!hasParentNull && k) cleaned[k] = patchMap[keys[i]];
    }
    const res = await fbRequest('', 'PATCH', cleaned, timeoutMs);
    if (res.ok) setRealtimeStatusUI('live');
    else if (res.status === 0) setRealtimeStatusUI('offline');
    return res;
}

function fbPlayerAtomicPatch(acc, buildPatchFn) {
    if (!acc || !acc.uid) return Promise.resolve({ ok: false, status: 0 });
    return enqueueWrite(async () => {
        if (!acc || !acc.uid) return { ok: false, status: 0 };
        acc.opNonce = Math.max(1, (Number(acc.opNonce) || 0) + 1);
        let patch = buildPatchFn(acc);
        let res = await fbRootPatch(patch);
        if (!res.ok && (res.status === 401 || res.status === 403)) {
            const [nonceRes, revRes] = await Promise.all([
                fbRequest(`/accounts/${acc.uid}/opNonce`, 'GET', null, 3500),
                fbRequest(`/public/revoked/${acc.pubId}`, 'GET', null, 3500)
            ]);
            if (revRes.ok && revRes.data) {
                cl.revokedCache[acc.pubId] = revRes.data;
                handleActiveAccountRevoked();
                return { ok: false, status: 403, revoked: true };
            }
            if (nonceRes.ok && typeof nonceRes.data === 'number') {
                acc.opNonce = Math.max(acc.opNonce, nonceRes.data) + 1;
                patch = buildPatchFn(acc);
                res = await fbRootPatch(patch);
            }
            // Graceful fallback if Firebase rules haven't added fxAnim/fxColor yet
            if (!res.ok && (res.status === 401 || res.status === 403) && cloudFxAnimSupported) {
                const prevFx = cloudFxAnimSupported;
                cloudFxAnimSupported = false;
                acc.opNonce = Math.max(1, (Number(acc.opNonce) || 0) + 1);
                patch = buildPatchFn(acc);
                res = await fbRootPatch(patch);
                if (!res.ok) cloudFxAnimSupported = prevFx;
            }
            if (!res.ok && (res.status === 401 || res.status === 403) && cloudSettingsSupported) {
                const prevFlag = cloudSettingsSupported;
                cloudSettingsSupported = false;
                acc.opNonce = Math.max(1, (Number(acc.opNonce) || 0) + 1);
                patch = buildPatchFn(acc);
                res = await fbRootPatch(patch);
                if (!res.ok) cloudSettingsSupported = prevFlag;
            }
        }
        return res;
    });
}

function fbDevAtomicPatch(buildPatchFn) {
    return enqueueWrite(async () => {
        const acc = RS.state.activeAccount;
        if (!acc || !acc.isDev) return { ok: false, status: 403 };
        const nRes = await fbRequest(`/da/${C.CANONICAL_DEV_UID}/n`, 'GET', null, 3500);
        if (nRes.ok && typeof nRes.data === 'number') cl.devNonce = Math.max(cl.devNonce, nRes.data);
        cl.devNonce = Math.max(1, cl.devNonce + 1);
        let patch = buildPatchFn(cl.devNonce);
        patch[`da/${C.CANONICAL_DEV_UID}/n`] = cl.devNonce;
        let res = await fbRootPatch(patch, 7500);
        if (!res.ok && (res.status === 401 || res.status === 403)) {
            const [nRes2, accNonceRes] = await Promise.all([
                fbRequest(`/da/${C.CANONICAL_DEV_UID}/n`, 'GET', null, 3500),
                fbRequest(`/accounts/${C.CANONICAL_DEV_UID}/opNonce`, 'GET', null, 3500)
            ]);
            if (nRes2.ok && typeof nRes2.data === 'number') cl.devNonce = Math.max(cl.devNonce, nRes2.data) + 1;
            else cl.devNonce += 1;
            if (accNonceRes.ok && typeof accNonceRes.data === 'number') acc.opNonce = Math.max(acc.opNonce || 1, accNonceRes.data);
            patch = buildPatchFn(cl.devNonce);
            patch[`da/${C.CANONICAL_DEV_UID}/n`] = cl.devNonce;
            res = await fbRootPatch(patch, 7500);
            if (!res.ok && (res.status === 401 || res.status === 403) && cloudFxAnimSupported) {
                const prevFx = cloudFxAnimSupported;
                cloudFxAnimSupported = false;
                cl.devNonce += 1;
                patch = buildPatchFn(cl.devNonce);
                patch[`da/${C.CANONICAL_DEV_UID}/n`] = cl.devNonce;
                res = await fbRootPatch(patch, 7500);
                if (!res.ok) cloudFxAnimSupported = prevFx;
            }
            if (!res.ok && (res.status === 401 || res.status === 403) && cloudSettingsSupported) {
                const prevFlag = cloudSettingsSupported;
                cloudSettingsSupported = false;
                cl.devNonce += 1;
                patch = buildPatchFn(cl.devNonce);
                patch[`da/${C.CANONICAL_DEV_UID}/n`] = cl.devNonce;
                res = await fbRootPatch(patch, 7500);
                if (!res.ok) cloudSettingsSupported = prevFlag;
            }
        }
        return res;
    });
}

function generateUniquePubId() {
    for (let attempt = 0; attempt < 200; attempt++) {
        let hex = '';
        if (window.crypto && window.crypto.getRandomValues) {
            const b = new Uint8Array(7); window.crypto.getRandomValues(b);
            for (let i = 0; i < 7; i++) hex += b[i].toString(16).padStart(2, '0');
        } else {
            for (let i = 0; i < 14; i++) hex += Math.floor(Math.random() * 16).toString(16);
        }
        const id = 'p_' + hex;
        if (id !== C.CANONICAL_DEV_PUB_ID && !cl.rosterCache[id] && !cl.revokedCache[id]) return id;
    }
    return 'p_' + Date.now().toString(16).padStart(14, '0').slice(-14);
}

function generateUnique17DigitUid() {
    let uid = String(1 + Math.floor(Math.random() * 9));
    if (window.crypto && window.crypto.getRandomValues) {
        const b = new Uint8Array(16); window.crypto.getRandomValues(b);
        for (let i = 0; i < 16; i++) uid += String(b[i] % 10);
    } else {
        for (let i = 0; i < 16; i++) uid += String(Math.floor(Math.random() * 10));
    }
    return uid === C.CANONICAL_DEV_UID ? generateUnique17DigitUid() : uid;
}

function computeSeasonStatus() {
    const ss = cl.seasonStateCache;
    const origin = Number(ss.originTs) || C.CANONICAL_SEASON_ORIGIN;
    const offset = Number(ss.devOffsetMs) || 0;
    const nowMs = Date.now() + offset;
    const minAnchorElapsed = ((Math.max(1, Number(ss.anchorSeason) || 1) - 1) * C.SEASON_CYCLE_MS) + (ss.anchorPhase === 'GAP' ? C.SEASON_ACTIVE_MS : 0);
    const elapsed = Math.max(minAnchorElapsed, Math.max(0, nowMs - origin));
    const seasonNum = Math.floor(elapsed / C.SEASON_CYCLE_MS) + 1;
    const within = elapsed % C.SEASON_CYCLE_MS;
    const isGap = within >= C.SEASON_ACTIVE_MS;
    const remainingMs = isGap ? (C.SEASON_CYCLE_MS - within) : (C.SEASON_ACTIVE_MS - within);

    const phaseStartElapsed = (seasonNum - 1) * C.SEASON_CYCLE_MS + (isGap ? C.SEASON_ACTIVE_MS : 0);
    const naturalPhaseStartTs = origin + phaseStartElapsed - offset;
    const onAnchor = (seasonNum === Number(ss.anchorSeason) && (isGap ? 'GAP' : 'ACTIVE') === ss.anchorPhase);
    const phaseStartTs = onAnchor ? (Number(ss.phaseChangedAt) || naturalPhaseStartTs) : naturalPhaseStartTs;

    const endedSeason = isGap ? seasonNum : Math.max(0, seasonNum - 1);
    const endedSeasonEndElapsed = endedSeason > 0 ? ((endedSeason - 1) * C.SEASON_CYCLE_MS + C.SEASON_ACTIVE_MS) : 0;
    const endedSeasonEndTs = endedSeason > 0 ? (isGap && onAnchor ? phaseStartTs : Math.min(Date.now(), Math.max(0, origin + endedSeasonEndElapsed - offset))) : 0;

    return {
        seasonNum, phase: isGap ? 'GAP' : 'ACTIVE', remainingMs,
        featuredSkin: getSeasonFeaturedSkin(seasonNum), nextSeasonNum: seasonNum + 1,
        endedSeason, phaseStartTs, endedSeasonEndTs
    };
}
cl.seasonStatusCache = computeSeasonStatus();

function normalizeAccount(acc, uidKey) {
    if (!acc || typeof acc !== 'object') return null;
    const uid = /^\d{17}$/.test(String(acc.uid || uidKey)) ? String(acc.uid || uidKey) : null;
    if (!uid) return null;
    const isDev = uid === C.CANONICAL_DEV_UID;
    const pubId = isDev ? C.CANONICAL_DEV_PUB_ID : (/^p_[0-9a-f]{14}$/.test(String(acc.pubId || '')) ? String(acc.pubId) : generateUniquePubId());
    const st = (acc.stats && typeof acc.stats === 'object') ? acc.stats : {};
    const cust = (acc.custom && typeof acc.custom === 'object') ? acc.custom : {};
    const seen = (acc.seen && typeof acc.seen === 'object') ? acc.seen : {};
    const curS = Math.max(1, Number((cl.seasonStatusCache && cl.seasonStatusCache.seasonNum) || 1));
    const hasCloudSettings = Boolean(acc.settings && typeof acc.settings === 'object');

    const statSeasonNum = Math.max(1, Number(st.seasonNum) || curS);
    const legacySeasonScore = (st.seasonScores && typeof st.seasonScores === 'object') ? (Number(st.seasonScores[statSeasonNum]) || 0) : 0;
    const seasonBest = st.seasonBest !== undefined ? Math.max(0, Number(st.seasonBest) || 0) : Math.max(0, legacySeasonScore);
    const seasonEpoch = st.seasonEpoch !== undefined ? Math.max(1, Number(st.seasonEpoch) || 1) : 1;
    const seasonFlashes = st.seasonFlashes !== undefined ? Math.max(0, Number(st.seasonFlashes) || 0) : 0;
    const seasonRuns = st.seasonRuns !== undefined ? Math.max(0, Number(st.seasonRuns) || 0) : 0;
    const unlockedEpoch = Math.max(1, Number(st.unlockedEpoch) || Number(st.bestEpoch) || seasonEpoch || 1);

    const nitroSkin = SEASON_FX_SKINS.some(s => s.id === cust.nitroSkin) ? cust.nitroSkin : 'standard';
    const localFx = loadAccountFxLocal(uid);
    const defaultFxForSkin = SKIN_TO_FX_ANIM[nitroSkin] || (isDev ? DEV_DEFAULT_CUST.fxAnim : DEFAULT_VEHICLE_CUST.fxAnim);
    const resolvedFxAnim = VEHICLE_FX_ANIMS.some(a => a.id === cust.fxAnim)
        ? cust.fxAnim
        : ((localFx && VEHICLE_FX_ANIMS.some(a => a.id === localFx.fxAnim)) ? localFx.fxAnim : defaultFxForSkin);
    const resolvedFxColor = cust.fxColor
        ? normalizeHexColor(cust.fxColor, DEFAULT_VEHICLE_CUST.fxColor)
        : ((localFx && localFx.fxColor) ? localFx.fxColor : normalizeHexColor(cust.bodySecondary, DEFAULT_VEHICLE_CUST.fxColor));

    return {
        uid, pubId,
        name: isDev ? C.DEFAULT_DEV_NAME : (String(acc.name || 'Pilot').trim().slice(0, 28) || 'Pilot'),
        tag: isDev ? C.DEFAULT_DEV_TAG : (String(acc.tag || '0000').trim().slice(0, 10) || '0000'),
        isDev,
        createdAt: isDev ? (Number(acc.createdAt) || C.CANONICAL_SEASON_ORIGIN) : (Number(acc.createdAt) || Date.now()),
        joinedSeason: isDev ? 1 : Math.max(1, Number(acc.joinedSeason) || 1),
        joinedPhase: isDev ? 'ACTIVE' : (acc.joinedPhase === 'GAP' ? 'GAP' : 'ACTIVE'),
        opNonce: Math.max(1, Number(acc.opNonce) || 1),
        resetAckVer: Math.max(0, Number(acc.resetAckVer) || 0),
        globalResetAckVer: Math.max(0, Number(acc.globalResetAckVer) || 0),
        seasonResetAckVer: Math.max(0, Number(acc.seasonResetAckVer) || 0),
        stats: {
            seasonNum: statSeasonNum,
            seasonBest,
            seasonEpoch,
            seasonFlashes,
            seasonRuns,
            unlockedEpoch: isDev ? Math.max(251, unlockedEpoch) : unlockedEpoch,
            completedEpoch250: isDev ? true : Boolean(st.completedEpoch250)
        },
        custom: {
            bodyPrimary: normalizeHexColor(cust.bodyPrimary, DEFAULT_VEHICLE_CUST.bodyPrimary),
            bodySecondary: normalizeHexColor(cust.bodySecondary, DEFAULT_VEHICLE_CUST.bodySecondary),
            canopyColor: normalizeHexColor(cust.canopyColor, DEFAULT_VEHICLE_CUST.canopyColor),
            empColor: normalizeHexColor(cust.empColor, DEFAULT_VEHICLE_CUST.empColor),
            boostColor: normalizeHexColor(cust.boostColor, DEFAULT_VEHICLE_CUST.boostColor),
            nitroSkin,
            fxAnim: resolvedFxAnim,
            fxColor: resolvedFxColor
        },
        settings: hasCloudSettings ? sanitizeGlobalSettings(acc.settings, isDev) : null,
        seasonalSkins: toArraySafe(acc.seasonalSkins),
        seen: {
            live: String(seen.live || ''),
            res: String(seen.res || ''),
            gap: String(seen.gap || ''),
            crown: String(seen.crown || ''),
            exp: String(seen.exp || '')
        }
    };
}

function makeFreshAccount({ uid, pubId, name, tag, isDev = false, joinedSeason = 1, joinedPhase = 'ACTIVE' }) {
    const devFlag = uid === C.CANONICAL_DEV_UID || Boolean(isDev);
    const sNum = Math.max(1, Number(joinedSeason) || 1);
    // Inherit current global device settings so audio/graphics/controls never reset unexpectedly!
    const currentGlobal = RS.state.globalSettings || getDefaultGlobalSettings();
    const freshSettings = sanitizeGlobalSettings({ ...currentGlobal, updatedAt: Date.now() }, devFlag);
    return {
        uid,
        pubId: devFlag ? C.CANONICAL_DEV_PUB_ID : pubId,
        name: devFlag ? C.DEFAULT_DEV_NAME : name.trim().slice(0, 28),
        tag: devFlag ? C.DEFAULT_DEV_TAG : tag.trim().slice(0, 10),
        isDev: devFlag,
        createdAt: devFlag ? C.CANONICAL_SEASON_ORIGIN : Date.now(),
        joinedSeason: devFlag ? 1 : sNum,
        joinedPhase: devFlag ? 'ACTIVE' : (joinedPhase === 'GAP' ? 'GAP' : 'ACTIVE'),
        opNonce: 1, resetAckVer: 0, globalResetAckVer: cl.globalResetVer,
        seasonResetAckVer: Number(cl.seasonStateCache.seasonResetVer) || 1,
        stats: {
            seasonNum: sNum, seasonBest: 0, seasonEpoch: 1, seasonFlashes: 0, seasonRuns: 0,
            unlockedEpoch: devFlag ? 251 : 1, completedEpoch250: devFlag
        },
        custom: devFlag ? { ...DEV_DEFAULT_CUST } : { ...DEFAULT_VEHICLE_CUST },
        settings: freshSettings,
        seasonalSkins: [],
        seen: { live: '', res: '', gap: '', crown: '', exp: '' }
    };
}

function packAccount(acc, includeSettings = cloudSettingsSupported, includeFxAnim = cloudFxAnimSupported) {
    const isDev = acc.uid === C.CANONICAL_DEV_UID;
    const sNum = Math.max(1, Number(cl.seasonStatusCache.seasonNum) || 1);
    const customObj = {
        bodyPrimary: normalizeHexColor(acc.custom.bodyPrimary, DEFAULT_VEHICLE_CUST.bodyPrimary),
        bodySecondary: normalizeHexColor(acc.custom.bodySecondary, DEFAULT_VEHICLE_CUST.bodySecondary),
        canopyColor: normalizeHexColor(acc.custom.canopyColor, DEFAULT_VEHICLE_CUST.canopyColor),
        empColor: normalizeHexColor(acc.custom.empColor, DEFAULT_VEHICLE_CUST.empColor),
        boostColor: normalizeHexColor(acc.custom.boostColor, DEFAULT_VEHICLE_CUST.boostColor),
        nitroSkin: SEASON_FX_SKINS.some(s => s.id === acc.custom.nitroSkin) ? acc.custom.nitroSkin : 'standard'
    };
    const fxAnimSafe = VEHICLE_FX_ANIMS.some(a => a.id === acc.custom.fxAnim) ? acc.custom.fxAnim : DEFAULT_VEHICLE_CUST.fxAnim;
    const fxColorSafe = normalizeHexColor(acc.custom.fxColor, DEFAULT_VEHICLE_CUST.fxColor);
    saveAccountFxLocal(acc.uid, fxAnimSafe, fxColorSafe);
    if (includeFxAnim) {
        customObj.fxAnim = fxAnimSafe;
        customObj.fxColor = fxColorSafe;
    }

    const out = {
        uid: acc.uid,
        pubId: isDev ? C.CANONICAL_DEV_PUB_ID : acc.pubId,
        name: isDev ? C.DEFAULT_DEV_NAME : acc.name,
        tag: isDev ? C.DEFAULT_DEV_TAG : acc.tag,
        isDev,
        createdAt: Number(acc.createdAt) || Date.now(),
        joinedSeason: Math.max(1, Number(acc.joinedSeason) || 1),
        joinedPhase: acc.joinedPhase === 'GAP' ? 'GAP' : 'ACTIVE',
        opNonce: Math.max(1, Number(acc.opNonce) || 1),
        resetAckVer: Math.max(0, Number(acc.resetAckVer) || 0),
        globalResetAckVer: Math.max(0, Number(acc.globalResetAckVer) || 0),
        seasonResetAckVer: Math.max(0, Number(acc.seasonResetAckVer) || 0),
        stats: {
            seasonNum: Math.max(1, Math.min(99999, Math.round(Number(acc.stats.seasonNum) || sNum))),
            seasonBest: Math.max(0, Math.min(1000000000, Math.round(Number(acc.stats.seasonBest) || 0))),
            seasonEpoch: Math.max(1, Math.min(999999, Math.round(Number(acc.stats.seasonEpoch) || 1))),
            seasonFlashes: Math.max(0, Math.min(1000000000, Math.round(Number(acc.stats.seasonFlashes) || 0))),
            seasonRuns: Math.max(0, Math.min(100000000, Math.round(Number(acc.stats.seasonRuns) || 0))),
            unlockedEpoch: Math.max(1, Math.min(999999, Math.round(Number(acc.stats.unlockedEpoch) || 1))),
            completedEpoch250: Boolean(acc.stats.completedEpoch250)
        },
        custom: customObj,
        seen: {
            live: String((acc.seen && acc.seen.live) || '').slice(0, 96),
            res: String((acc.seen && acc.seen.res) || '').slice(0, 96),
            gap: String((acc.seen && acc.seen.gap) || '').slice(0, 96),
            crown: String((acc.seen && acc.seen.crown) || '').slice(0, 96),
            exp: String((acc.seen && acc.seen.exp) || '').slice(0, 96)
        }
    };
    if (includeSettings && acc.settings && typeof acc.settings === 'object') {
        out.settings = sanitizeGlobalSettings(acc.settings, isDev);
    }
    const skins = toArraySafe(acc.seasonalSkins)
        .filter(sk => sk && typeof sk === 'object' && sk.skinId)
        .slice(-8)
        .map(sk => ({
            skinId: String(sk.skinId).slice(0, 32),
            wonSeason: Math.max(1, Math.min(99999, Math.round(Number(sk.wonSeason) || 1))),
            validForSeason: Math.max(1, Math.min(99999, Math.round(Number(sk.validForSeason) || 2))),
            claimed: Boolean(sk.claimed),
            expired: Boolean(sk.expired),
            rank: Math.max(1, Math.min(5, Math.round(Number(sk.rank) || 1)))
        }));
    if (skins.length) out.seasonalSkins = skins;
    return out;
}

function packRosterRaw(r, overrides = {}) {
    const m = { ...r, ...overrides };
    const isDev = m.pubId === C.CANONICAL_DEV_PUB_ID;
    return {
        pubId: String(m.pubId || ''),
        name: isDev ? C.DEFAULT_DEV_NAME : String(m.name || 'Pilot').slice(0, 28),
        isDev,
        accent: normalizeHexColor(m.accent, '#38bdf8'),
        createdAt: Number(m.createdAt) || Date.now(),
        seasonNum: Math.max(1, Math.round(Number(m.seasonNum) || 1)),
        seasonBest: Math.max(0, Math.round(Number(m.seasonBest) || 0)),
        seasonEpoch: Math.max(1, Math.round(Number(m.seasonEpoch) || Number(m.bestEpoch) || 1)),
        seasonRuns: Math.max(0, Math.round(Number(m.seasonRuns) || 0))
    };
}

function buildRosterEntry(acc, seasonNumOverride = null) {
    const st = cl.seasonStatusCache;
    const sNum = Math.max(1, Number(seasonNumOverride || st.seasonNum) || 1);
    const activeMatch = Boolean(st.phase === 'ACTIVE' && acc.stats && acc.stats.seasonNum === sNum);
    return {
        pubId: acc.isDev ? C.CANONICAL_DEV_PUB_ID : acc.pubId,
        name: acc.isDev ? C.DEFAULT_DEV_NAME : acc.name,
        isDev: acc.uid === C.CANONICAL_DEV_UID,
        accent: normalizeHexColor(acc.custom && acc.custom.bodySecondary, '#38bdf8'),
        createdAt: Number(acc.createdAt) || Date.now(),
        seasonNum: sNum,
        seasonBest: activeMatch ? Math.max(0, Math.round(Number(acc.stats.seasonBest) || 0)) : 0,
        seasonEpoch: activeMatch ? Math.max(1, Math.round(Number(acc.stats.seasonEpoch) || 1)) : 1,
        seasonRuns: activeMatch ? Math.max(0, Math.round(Number(acc.stats.seasonRuns) || 0)) : 0
    };
}

function buildLeaderboardEntry(acc, scoreVal, epochVal, ts = Date.now()) {
    return {
        pubId: acc.isDev ? C.CANONICAL_DEV_PUB_ID : acc.pubId,
        name: acc.isDev ? C.DEFAULT_DEV_NAME : acc.name,
        isDev: acc.uid === C.CANONICAL_DEV_UID,
        score: Math.max(0, Math.min(1000000000, Math.round(Number(scoreVal) || 0))),
        epoch: Math.max(1, Math.min(999999, Math.round(Number(epochVal) || 1))),
        accent: normalizeHexColor(acc.custom && acc.custom.bodySecondary, '#38bdf8'),
        skinId: SEASON_FX_SKINS.some(s => s.id === (acc.custom && acc.custom.nitroSkin)) ? acc.custom.nitroSkin : 'standard',
        isPrism: Boolean(acc.custom && acc.custom.nitroSkin === 'void_chroma'),
        ts: Number(ts) || Date.now()
    };
}

// =========================================================================
// PER-ACCOUNT + GLOBAL SETTINGS SYNC
// =========================================================================
function resolveEffectiveAccountSettings(acc) {
    if (!acc) return sanitizeGlobalSettings(lsGetJson(C.LS_DEVICE_CFG, null), false);
    const localCfg = loadAccountSettingsLocal(acc.uid, acc.isDev);
    const cloudCfg = acc.settings ? sanitizeGlobalSettings(acc.settings, acc.isDev) : null;
    const deviceCfg = sanitizeGlobalSettings(lsGetJson(C.LS_DEVICE_CFG, null), acc.isDev);
    if (cloudCfg && localCfg) return (localCfg.updatedAt || 0) > (cloudCfg.updatedAt || 0) ? localCfg : cloudCfg;
    if (cloudCfg) return cloudCfg;
    if (localCfg) return localCfg;
    return deviceCfg;
}

function scheduleAccountSettingsSync() {
    const ui = RS.state.ui;
    if (!RS.state.activeAccount) return;
    if (ui.settingsSyncDebounceTimer) clearTimeout(ui.settingsSyncDebounceTimer);
    ui.settingsSyncDebounceTimer = setTimeout(() => {
        ui.settingsSyncDebounceTimer = null;
        const acc = RS.state.activeAccount;
        if (!acc || RS.state.ui.isPortalExiting) return;
        fbPlayerAtomicPatch(acc, a => ({ [`accounts/${a.uid}`]: packAccount(a) }));
    }, 650);
}

function flushAccountSettingsSync(targetAcc = RS.state.activeAccount) {
    const ui = RS.state.ui;
    if (!ui.settingsSyncDebounceTimer) return;
    clearTimeout(ui.settingsSyncDebounceTimer);
    ui.settingsSyncDebounceTimer = null;
    if (!targetAcc) return;
    fbPlayerAtomicPatch(targetAcc, a => ({ [`accounts/${a.uid}`]: packAccount(a) }));
}

// =========================================================================
// SEASONAL LEADERBOARD & STRICT REWARD ACCESS (SKINS + CORRESPONDING FX ANIMS)
// =========================================================================
function getSeasonLbFor(sNum) {
    const arr = Array.isArray(cl.lbSeasonCache[sNum]) ? cl.lbSeasonCache[sNum] : [];
    return arr.filter(e => e && e.pubId && Number(e.score) > 0 && cl.rosterCache[e.pubId] && !cl.revokedCache[e.pubId]).sort((a, b) => b.score - a.score);
}

function getCurrentSeasonTop1Entry() {
    const st = cl.seasonStatusCache;
    return getSeasonLbFor(st.seasonNum)[0] || null;
}

function hasNitroSkinUnlocked(acc, skinId) {
    if (skinId === 'standard') return true;
    if (!acc) return false;
    if (acc.isDev) return true;
    const st = cl.seasonStatusCache;
    if (st.phase !== 'ACTIVE') return false;
    return (acc.seasonalSkins || []).some(sk =>
        sk && sk.skinId === skinId && sk.claimed && !sk.expired && sk.validForSeason === st.seasonNum
    );
}

function hasFxAnimUnlocked(acc, animId) {
    const reqSkin = FX_ANIM_TO_SKIN[animId];
    if (!reqSkin) return true; // Permanent customizable entry/death animation
    return hasNitroSkinUnlocked(acc, reqSkin);
}

function getQueuedClaimedSkin(acc, skinId) {
    if (!acc || skinId === 'standard') return null;
    const st = cl.seasonStatusCache;
    if (st.phase !== 'GAP') return null;
    return (acc.seasonalSkins || []).find(sk =>
        sk && sk.skinId === skinId && sk.claimed && !sk.expired && sk.validForSeason === st.nextSeasonNum
    ) || null;
}

function getSkinStatusLabel(acc, skinId) {
    if (skinId === 'standard') return 'Permanent';
    if (acc && acc.isDev) return 'Dev Sandbox';
    if (!acc) return skinId === 'void_chroma' ? 'Season #1 Champion Reward' : 'Season Top 5 Reward';
    const st = cl.seasonStatusCache;
    if (st.phase === 'ACTIVE') {
        const activeSk = (acc.seasonalSkins || []).find(x => x && x.skinId === skinId && x.claimed && !x.expired && x.validForSeason === st.seasonNum);
        if (activeSk) return `Active • Expires End of S${activeSk.validForSeason} (${formatCountdown(st.remainingMs)})`;
    } else if (st.phase === 'GAP') {
        const queuedSk = getQueuedClaimedSkin(acc, skinId);
        if (queuedSk) return `⏳ Claimed • Unlocks in S${queuedSk.validForSeason} (${formatCountdown(st.remainingMs)})`;
    }
    return skinId === 'void_chroma' ? 'Finish #1 in Season • Claim in Gap' : 'Finish Top 5 in Season • Claim in Gap';
}

function getFxAnimStatusLabel(acc, animId) {
    const reqSkin = FX_ANIM_TO_SKIN[animId];
    if (!reqSkin) return 'Permanent • Custom Warp FX Color';
    return getSkinStatusLabel(acc, reqSkin);
}

function hardResetSeasonalPersonalStats(acc, targetSeasonNum) {
    acc.stats.seasonNum = targetSeasonNum;
    acc.stats.seasonBest = 0;
    acc.stats.seasonEpoch = 1;
    acc.stats.seasonFlashes = 0;
    acc.stats.seasonRuns = 0;
}

function reconcileActiveAccountWithPublicState() {
    cl.seasonStatusCache = computeSeasonStatus();
    const acc = RS.state.activeAccount;
    if (!acc) return false;

    const st = cl.seasonStatusCache;
    let dirtyPrivate = false;
    let dirtyRoster = false;

    if (!acc.isDev && cl.revokedCache[acc.pubId]) {
        handleActiveAccountRevoked();
        return false;
    }

    if (cl.globalResetVer > (acc.globalResetAckVer || 0)) {
        hardResetSeasonalPersonalStats(acc, st.seasonNum);
        if (acc.seen) acc.seen.crown = '';
        acc.globalResetAckVer = cl.globalResetVer;
        dirtyPrivate = true;
    }

    const myReset = cl.resetsCache[acc.pubId];
    if (myReset && Number(myReset.ver) > (acc.resetAckVer || 0)) {
        hardResetSeasonalPersonalStats(acc, st.seasonNum);
        if (acc.seen) acc.seen.crown = '';
        acc.resetAckVer = Number(myReset.ver);
        dirtyPrivate = true;
    }

    const sResetVer = Number(cl.seasonStateCache.seasonResetVer) || 1;
    if (sResetVer > (acc.seasonResetAckVer || 0)) {
        acc.joinedSeason = 1; acc.joinedPhase = 'ACTIVE';
        hardResetSeasonalPersonalStats(acc, 1);
        acc.seasonalSkins = [];
        if (!acc.isDev && acc.custom.nitroSkin !== 'standard') acc.custom.nitroSkin = 'standard';
        if (!acc.isDev && !hasFxAnimUnlocked(acc, acc.custom.fxAnim)) acc.custom.fxAnim = 'hyper_warp';
        if (acc.seen) { acc.seen.live = ''; acc.seen.res = ''; acc.seen.gap = ''; acc.seen.crown = ''; acc.seen.exp = ''; }
        acc.seasonResetAckVer = sResetVer;
        dirtyPrivate = true;
    }

    const targetPersonalSeason = st.phase === 'GAP' ? st.nextSeasonNum : st.seasonNum;
    if (acc.stats.seasonNum !== targetPersonalSeason) {
        hardResetSeasonalPersonalStats(acc, targetPersonalSeason);
        dirtyPrivate = true;
        dirtyRoster = true;
    }
    if (st.phase === 'GAP' && (acc.stats.seasonBest > 0 || acc.stats.seasonRuns > 0 || acc.stats.seasonFlashes > 0 || acc.stats.seasonEpoch > 1)) {
        hardResetSeasonalPersonalStats(acc, targetPersonalSeason);
        dirtyPrivate = true;
        dirtyRoster = true;
    }
    if (st.phase === 'ACTIVE') {
        const myCurLb = getSeasonLbFor(st.seasonNum).find(e => e.pubId === acc.pubId);
        if (myCurLb && Number(myCurLb.score) > (acc.stats.seasonBest || 0)) {
            acc.stats.seasonNum = st.seasonNum;
            acc.stats.seasonBest = Number(myCurLb.score);
            acc.stats.seasonEpoch = Math.max(acc.stats.seasonEpoch || 1, Number(myCurLb.epoch) || 1);
            dirtyPrivate = true;
        }
    }

    const targetFinalized = st.endedSeason;
    if (!Array.isArray(acc.seasonalSkins)) acc.seasonalSkins = [];
    const prevSkinsJson = JSON.stringify(acc.seasonalSkins), prevSkinEquip = acc.custom.nitroSkin, prevFxEquip = acc.custom.fxAnim;

    acc.seasonalSkins = acc.seasonalSkins.filter(sk => sk && (Number(sk.wonSeason) || 0) <= targetFinalized && (Number(sk.validForSeason) || 0) >= Math.max(1, targetFinalized));

    for (let s = Math.max(1, targetFinalized - 1); s <= targetFinalized; s++) {
        const feat = getSeasonFeaturedSkin(s), nextSeason = s + 1, top5 = getSeasonLbFor(s).slice(0, 5);
        acc.seasonalSkins.forEach(sk => {
            if (!sk) return;
            if (sk.validForSeason <= targetFinalized) sk.expired = true;
            else sk.expired = false;
        });

        const rIdx = top5.findIndex(e => e.pubId === acc.pubId);
        if (rIdx >= 0) {
            const rank = rIdx + 1;
            const ensureReward = skinId => {
                const existing = acc.seasonalSkins.find(sk => sk.skinId === skinId && sk.validForSeason === nextSeason);
                if (!existing) {
                    acc.seasonalSkins.push({
                        skinId, wonSeason: s, validForSeason: nextSeason,
                        claimed: false, expired: nextSeason <= targetFinalized, rank
                    });
                } else {
                    existing.rank = rank;
                    existing.expired = nextSeason <= targetFinalized;
                }
            };
            ensureReward(feat.id);
            if (rank === 1) ensureReward('void_chroma');
        }
    }

    if (!acc.isDev && acc.custom.nitroSkin !== 'standard' && !hasNitroSkinUnlocked(acc, acc.custom.nitroSkin)) {
        acc.custom.nitroSkin = 'standard';
    }
    if (!acc.isDev && !hasFxAnimUnlocked(acc, acc.custom.fxAnim)) {
        acc.custom.fxAnim = 'hyper_warp';
    }

    if (JSON.stringify(acc.seasonalSkins) !== prevSkinsJson || acc.custom.nitroSkin !== prevSkinEquip || acc.custom.fxAnim !== prevFxEquip) dirtyPrivate = true;
    if (dirtyPrivate) {
        const skinSig = acc.seasonalSkins.map(s => `${s.skinId}:${s.validForSeason}:${s.claimed ? 1 : 0}:${s.expired ? 1 : 0}`).join(',');
        const sig = `${acc.uid}_${acc.stats.seasonNum}_${acc.stats.seasonBest}_${acc.globalResetAckVer}_${acc.resetAckVer}_${acc.seasonResetAckVer}_${acc.custom.nitroSkin}_${acc.custom.fxAnim}_${skinSig}`;
        if (sig !== lastPrivateSyncSig) {
            lastPrivateSyncSig = sig;
            fbPlayerAtomicPatch(acc, a => {
                const patch = { [`accounts/${a.uid}`]: packAccount(a) };
                if (dirtyRoster) {
                    const rEntry = buildRosterEntry(a, st.seasonNum);
                    cl.rosterCache[a.pubId] = rEntry;
                    patch[`public/roster/${a.pubId}`] = rEntry;
                }
                return patch;
            });
        }
    }
    return dirtyPrivate;
}

async function handleActiveAccountRevoked(customMsg = 'This account was removed.') {
    const doomed = RS.state.activeAccount;
    if (!doomed) return;
    if (RS.state.ui.settingsSyncDebounceTimer) { clearTimeout(RS.state.ui.settingsSyncDebounceTimer); RS.state.ui.settingsSyncDebounceTimer = null; }
    if (RS.state.ui.colorSyncDebounceTimer) { clearTimeout(RS.state.ui.colorSyncDebounceTimer); RS.state.ui.colorSyncDebounceTimer = null; }
    removeAccountSettingsLocal(doomed.uid);
    removeAccountFxLocal(doomed.uid);
    RS.state.activeAccount = null;
    RS.state.ui.devGodModeActive = false; RS.state.ui.lbDevManageMode = false; RS.state.ui.showNewUidBanner = false;
    lsRemove(C.LS_ACTIVE_UID);
    if (cl.lastLoggedOutUid === doomed.uid) { cl.lastLoggedOutUid = ''; cl.lastLoggedOutPreview = null; lsRemove(C.LS_LAST_OUT_UID); }
    RS.state.globalSettings = sanitizeGlobalSettings(lsGetJson(C.LS_DEVICE_CFG, null), false);
    if (RS.applyGlobalSettingsToRuntime) RS.applyGlobalSettingsToRuntime();
    resetAllRevealStates();
    document.getElementById('pauseSettingsModal').style.display = 'none';
    document.getElementById('inboxModal').style.display = 'none';
    document.getElementById('leaderboardModal').style.display = 'none';
    if (RS.returnToMainMenu) RS.returnToMainMenu();
    showAuthFeedback(customMsg, false);
    showToast(customMsg, 'err');
    fbRootPatch({ [`accounts/${doomed.uid}`]: null, [`po/${doomed.pubId}`]: null });
}

function hydratePublicSnapshot(pubSnap) {
    const pub = (pubSnap && typeof pubSnap === 'object') ? pubSnap : {};
    if (pub.pulse && pub.pulse.pid) { cl.lastSeenPulsePid = pub.pulse.pid; cl.seenPulseIds.add(pub.pulse.pid); }
    cl.revokedCache = (pub.revoked && typeof pub.revoked === 'object') ? { ...pub.revoked } : {};
    cl.resetsCache = (pub.resets && typeof pub.resets === 'object') ? { ...pub.resets } : {};

    const meta = (pub.meta && typeof pub.meta === 'object') ? pub.meta : {};
    cl.globalResetVer = Math.max(0, Number(meta.globalResetVer) || 1);
    if (meta.seasonState && typeof meta.seasonState === 'object') {
        const rs = meta.seasonState;
        cl.seasonStateCache = {
            originTs: Number(rs.originTs) || C.CANONICAL_SEASON_ORIGIN,
            devOffsetMs: Number(rs.devOffsetMs) || 0,
            anchorSeason: Math.max(1, Number(rs.anchorSeason) || 1),
            anchorPhase: rs.anchorPhase === 'GAP' ? 'GAP' : 'ACTIVE',
            phaseChangedAt: Number(rs.phaseChangedAt) || Number(rs.originTs) || C.CANONICAL_SEASON_ORIGIN,
            seasonVer: Math.max(1, Number(rs.seasonVer) || 1),
            seasonResetVer: Math.max(1, Number(rs.seasonResetVer) || 1)
        };
    }
    if (meta.seasonCrown && typeof meta.seasonCrown === 'object') {
        const sc = meta.seasonCrown;
        cl.seasonCrown = {
            seasonNum: Math.max(1, Number(sc.seasonNum) || 1),
            champPubId: String(sc.champPubId || ''),
            champName: String(sc.champName || ''),
            champScore: Math.max(0, Number(sc.champScore) || 0),
            champEpoch: Math.max(1, Number(sc.champEpoch) || 1),
            prevChampPubId: String(sc.prevChampPubId || ''),
            prevChampName: String(sc.prevChampName || ''),
            crownedAt: Number(sc.crownedAt) || 0,
            resetVer: Math.max(1, Number(sc.resetVer) || 1)
        };
    } else {
        cl.seasonCrown = { seasonNum: 1, champPubId: '', champName: '', champScore: 0, champEpoch: 1, prevChampPubId: '', prevChampName: '', crownedAt: 0, resetVer: 1 };
    }

    const nextRoster = {};
    if (pub.roster && typeof pub.roster === 'object') {
        Object.values(pub.roster).forEach(val => {
            if (val && typeof val === 'object' && val.pubId && !cl.revokedCache[val.pubId]) nextRoster[val.pubId] = val;
        });
    }
    cl.rosterCache = nextRoster;

    const lbs = (pub.leaderboards && typeof pub.leaderboards === 'object') ? pub.leaderboards : {};
    const seaMap = {};
    if (lbs.season && typeof lbs.season === 'object') {
        Object.entries(lbs.season).forEach(([sKey, sObj]) => {
            const sNum = Number(sKey);
            if (sNum > 0 && sObj && typeof sObj === 'object') {
                const arr = Object.values(sObj).filter(e => e && e.pubId && Number(e.score) > 0 && cl.rosterCache[e.pubId] && !cl.revokedCache[e.pubId]);
                arr.sort((a, b) => b.score - a.score);
                if (arr.length) seaMap[sNum] = arr.slice(0, 100);
            }
        });
    }
    cl.lbSeasonCache = seaMap;
    reconcileActiveAccountWithPublicState();
}

function mergePulledAccountIntoSession(norm) {
    if (!norm) return;
    const prevSettingsTs = (RS.state.globalSettings && Number(RS.state.globalSettings.updatedAt)) || 0;
    const cloudSettingsTs = (norm.settings && Number(norm.settings.updatedAt)) || 0;
    RS.state.activeAccount = norm;
    if (cloudSettingsTs > prevSettingsTs) {
        const clean = sanitizeGlobalSettings(norm.settings, norm.isDev);
        RS.state.globalSettings = clean;
        RS.state.activeAccount.settings = clean;
        saveAccountSettingsLocal(norm.uid, clean, norm.isDev);
        lsSet(C.LS_DEVICE_CFG, JSON.stringify(sanitizeGlobalSettings(clean, false)));
        if (RS.applyGlobalSettingsToRuntime) RS.applyGlobalSettingsToRuntime();
    } else {
        RS.state.activeAccount.settings = sanitizeGlobalSettings(RS.state.globalSettings, norm.isDev);
    }
}

async function pullPublicState(refreshPrivateToo = false) {
    if (cl.isSyncingFirebase || RS.state.ui.isPortalExiting) return false;
    cl.isSyncingFirebase = true;
    try {
        const acc = RS.state.activeAccount;
        const reqs = [fbRequest('/public', 'GET', null, 6000)];
        if (refreshPrivateToo && acc) {
            reqs.push(fbRequest(`/accounts/${acc.uid}`, 'GET', null, 4500));
            if (acc.isDev) reqs.push(fbRequest(`/da/${C.CANONICAL_DEV_UID}/n`, 'GET', null, 4500));
        }
        const results = await Promise.all(reqs);
        const pubRes = results[0];
        if (!pubRes.ok) { setRealtimeStatusUI('offline'); return false; }

        if (refreshPrivateToo && acc && results[1] && results[1].ok) {
            if (results[1].data) {
                const norm = normalizeAccount(results[1].data, acc.uid);
                if (norm) mergePulledAccountIntoSession(norm);
            } else if (!acc.isDev) {
                removeAccountSettingsLocal(acc.uid);
                removeAccountFxLocal(acc.uid);
                RS.state.activeAccount = null; lsRemove(C.LS_ACTIVE_UID);
                cl.lastLoggedOutUid = ''; cl.lastLoggedOutPreview = null; lsRemove(C.LS_LAST_OUT_UID);
                RS.state.globalSettings = sanitizeGlobalSettings(lsGetJson(C.LS_DEVICE_CFG, null), false);
                if (RS.applyGlobalSettingsToRuntime) RS.applyGlobalSettingsToRuntime();
                resetAllRevealStates();
                document.getElementById('pauseSettingsModal').style.display = 'none';
                if (RS.returnToMainMenu) RS.returnToMainMenu();
                showAuthFeedback('Database was reset — please create a new pilot.', false);
            }
        }
        if (refreshPrivateToo && acc && acc.isDev && results[2] && results[2].ok && typeof results[2].data === 'number') {
            cl.devNonce = Math.max(cl.devNonce, results[2].data);
        }

        hydratePublicSnapshot(pubRes.data || {});
        setRealtimeStatusUI('live');
        refreshAllLiveViews(true);
        return true;
    } finally {
        cl.isSyncingFirebase = false;
    }
}

async function handleFirebasePulse(pulse) {
    if (!pulse || !pulse.pid || pulse.pid === cl.lastSeenPulsePid || cl.seenPulseIds.has(pulse.pid)) return;
    cl.lastSeenPulsePid = pulse.pid;
    cl.seenPulseIds.add(pulse.pid);

    const op = pulse.op, pId = pulse.pubId, acc = RS.state.activeAccount;
    if (op === 'acc' && pId) {
        const curS = cl.seasonStatusCache.seasonNum;
        const onSea = (cl.lbSeasonCache[curS] || []).some(e => e.pubId === pId);
        const reqs = [fbRequest(`/public/roster/${pId}`, 'GET', null, 3500)];
        if (onSea) reqs.push(fbRequest(`/public/leaderboards/season/${curS}/${pId}`, 'GET', null, 3500));
        const resArr = await Promise.all(reqs);
        if (resArr[0].ok && resArr[0].data) cl.rosterCache[pId] = resArr[0].data;
        if (onSea && resArr[1] && resArr[1].ok && resArr[1].data) {
            const arr = cl.lbSeasonCache[curS] || [];
            const i = arr.findIndex(e => e.pubId === pId);
            if (i >= 0) arr[i] = resArr[1].data;
        }
        if (acc && acc.pubId === pId) {
            const accRes = await fbRequest(`/accounts/${acc.uid}`, 'GET', null, 3500);
            if (accRes.ok && accRes.data) {
                const norm = normalizeAccount(accRes.data, acc.uid);
                if (norm) mergePulledAccountIntoSession(norm);
            }
        }
        reconcileActiveAccountWithPublicState();
        refreshAllLiveViews(true);
    } else if (op === 'del_acc' && pId) {
        const existed = cl.rosterCache[pId];
        delete cl.rosterCache[pId];
        Object.keys(cl.lbSeasonCache).forEach(k => { cl.lbSeasonCache[k] = (cl.lbSeasonCache[k] || []).filter(e => e.pubId !== pId); });
        const [revRes, crRes] = await Promise.all([
            fbRequest(`/public/revoked/${pId}`, 'GET', null, 3500),
            fbRequest('/public/meta/seasonCrown', 'GET', null, 3500)
        ]);
        if (revRes.ok && revRes.data) cl.revokedCache[pId] = revRes.data;
        if (crRes.ok && crRes.data) cl.seasonCrown = { ...cl.seasonCrown, ...crRes.data };
        if (acc && acc.pubId === pId && !acc.isDev) { handleActiveAccountRevoked(); return; }
        else if (existed && acc && acc.isDev) showToast(`⚡ Removed "${existed.name}"`);
        reconcileActiveAccountWithPublicState();
        refreshAllLiveViews(true);
    } else if (op === 'score' && pId) {
        const sNum = Math.max(1, Number(pulse.sNum) || cl.seasonStatusCache.seasonNum);
        const [rosRes, seaRes, crRes] = await Promise.all([
            fbRequest(`/public/roster/${pId}`, 'GET', null, 3500),
            fbRequest(`/public/leaderboards/season/${sNum}/${pId}`, 'GET', null, 3500),
            fbRequest('/public/meta/seasonCrown', 'GET', null, 3500)
        ]);
        if (rosRes.ok && rosRes.data) cl.rosterCache[pId] = rosRes.data;
        if (seaRes.ok && seaRes.data && Number(seaRes.data.score) > 0) {
            const arr = cl.lbSeasonCache[sNum] || [];
            const idx = arr.findIndex(e => e.pubId === pId);
            if (idx >= 0) arr[idx] = seaRes.data; else arr.push(seaRes.data);
            arr.sort((a, b) => b.score - a.score);
            cl.lbSeasonCache[sNum] = arr.slice(0, 100);
        }
        if (crRes.ok && crRes.data) cl.seasonCrown = { ...cl.seasonCrown, ...crRes.data };
        reconcileActiveAccountWithPublicState();
        refreshAllLiveViews(true);
    } else {
        await pullPublicState(true);
        if (op === 'season') showToast(`🏆 Season ${cl.seasonStatusCache.seasonNum} (${cl.seasonStatusCache.phase})`, 'ok');
        else if (op === 'season_reset') showToast('↺ Seasons reset to Season 1', 'ok');
        else if (op === 'factory_purge') showToast('☢️ Database purged to Season 1', 'info');
    }
}

function disconnectRealtimeStream() {
    if (rtPollTimer) { clearInterval(rtPollTimer); rtPollTimer = null; }
    if (rtReconnectTimer) { clearTimeout(rtReconnectTimer); rtReconnectTimer = null; }
    if (rtEventSource) { try { rtEventSource.close(); } catch (e) {} rtEventSource = null; }
}

function connectRealtimeStream() {
    if (RS.state.ui.isPortalExiting || document.hidden) return;
    if (!rtPollTimer) {
        rtPollTimer = setInterval(async () => {
            if (RS.state.ui.isPortalExiting || document.hidden || navigator.onLine === false) return;
            if (rtEventSource && rtEventSource.readyState === 1) return;
            const res = await fbRequest('/public/pulse', 'GET', null, 3500);
            if (res.ok && res.data && res.data.pid && res.data.pid !== cl.lastSeenPulsePid) await handleFirebasePulse(res.data);
        }, 12000);
    }
    if (typeof EventSource === 'undefined' || navigator.onLine === false) return;
    if (rtEventSource && rtEventSource.readyState !== 2) return;
    if (rtReconnectTimer) { clearTimeout(rtReconnectTimer); rtReconnectTimer = null; }
    try {
        rtEventSource = new EventSource(`${C.FB_BASE_URL}/public/pulse.json`);
        rtEventSource.onopen = () => {
            rtReconnectDelayMs = 5000;
            setRealtimeStatusUI('live');
        };
        rtEventSource.addEventListener('put', ev => {
            try {
                const payload = JSON.parse(ev.data);
                if (payload && payload.data && payload.data.pid) handleFirebasePulse(payload.data);
            } catch (e) {}
        });
        rtEventSource.onerror = () => {
            try { rtEventSource.close(); } catch (e) {}
            rtEventSource = null;
            if (RS.state.ui.isPortalExiting || document.hidden || navigator.onLine === false) {
                if (navigator.onLine === false) setRealtimeStatusUI('offline');
                return;
            }
            if (rtReconnectTimer) clearTimeout(rtReconnectTimer);
            const waitMs = rtReconnectDelayMs;
            rtReconnectDelayMs = Math.min(30000, Math.round(rtReconnectDelayMs * 1.6));
            rtReconnectTimer = setTimeout(connectRealtimeStream, waitMs);
        };
    } catch (e) {}
}

function forceManualCloudSync() {
    pullPublicState(true).then(ok => showToast(ok ? 'Synced live with Firebase.' : 'Firebase unreachable.', ok ? 'ok' : 'err'));
    RS.audio.playSfx('uiClick');
}

function refreshAllLiveViews(checkIncomingMailToast = false) {
    reconcileActiveAccountWithPublicState();
    refreshSeasonUI();
    updateTopLeaderBanner();
    refreshMenuAccountUI();
    refreshInboxBadgeUI(checkIncomingMailToast);
    if (RS.markSceneDirty) RS.markSceneDirty();
    if (RS.buildBiomeSelectorGrid) RS.buildBiomeSelectorGrid();
    if (document.getElementById('leaderboardModal').style.display === 'flex') renderLeaderboardList();
    if (document.getElementById('inboxModal').style.display === 'flex') renderStaticInboxSlots();
    if (document.getElementById('pauseSettingsModal').style.display === 'flex') {
        if (RS.state.ui.currentSettingsTab === 'dev') renderDevAccountsList();
        if (RS.state.ui.currentSettingsTab === 'garage' && RS.buildGarageUI) RS.buildGarageUI();
    }
}

// =========================================================================
// STREAMLINED DYNAMIC 5-SLOT SEASONAL INBOX
// =========================================================================
function compareInboxEntries(a, b) {
    const urgDiff = (b.urgent || 0) - (a.urgent || 0);
    if (urgDiff !== 0) return urgDiff;
    const tsDiff = (b.eventTs || 0) - (a.eventTs || 0);
    if (tsDiff !== 0) return tsDiff;
    return (b.tieOrder || 0) - (a.tieOrder || 0);
}

function evaluateStaticInboxSlots(acc) {
    cl.seasonStatusCache = computeSeasonStatus();
    const st = cl.seasonStatusCache, resetVer = Number(cl.seasonStateCache.seasonResetVer) || 1;
    const phaseVer = Math.floor((st.phaseStartTs || 0) / 1000), endedSeason = st.endedSeason;
    const seen = (acc && acc.seen) ? acc.seen : {};
    const joinedS = (acc && Number(acc.joinedSeason)) || 1, joinedP = (acc && acc.joinedPhase) || 'ACTIVE';
    const inboxTab = RS.state.ui.inboxTab;

    let seasonResults = { exists: false, unread: false, visible: false, sig: '', claimable: false, urgent: 0, tieOrder: 20, eventTs: 0, label: '' };
    if (acc && endedSeason >= 1) {
        const sLb = getSeasonLbFor(endedSeason);
        const userRankIdx = sLb.findIndex(e => e.pubId === acc.pubId);
        const myRank = userRankIdx >= 0 ? userRankIdx + 1 : 0;
        const myScore = userRankIdx >= 0 ? Number(sLb[userRankIdx].score) : 0;
        const existedDuringEnded = Boolean(acc.isDev || joinedS < endedSeason || (joinedS === endedSeason && joinedP === 'ACTIVE') || myRank > 0);
        if (existedDuringEnded && (sLb.length > 0 || st.phase === 'GAP')) {
            const feat = getSeasonFeaturedSkin(endedSeason), nextSeason = endedSeason + 1;
            const top5 = sLb.slice(0, 5), top1 = top5[0] || null;
            const rewardExpired = (st.phase === 'ACTIVE' && nextSeason < st.seasonNum) || (st.phase === 'GAP' && nextSeason <= st.seasonNum);
            const isTop1 = myRank === 1;
            const isTop5 = myRank >= 1 && myRank <= 5;
            const requiredSkinIds = isTop1 ? ['void_chroma', feat.id] : (isTop5 ? [feat.id] : []);
            const isClaimed = requiredSkinIds.length > 0 && requiredSkinIds.every(sid =>
                (acc.seasonalSkins || []).some(sk => sk && sk.skinId === sid && sk.validForSeason === nextSeason && sk.claimed)
            );
            const claimable = Boolean(!rewardExpired && isTop5 && !isClaimed);
            const sig = `res_S${endedSeason}_r${resetVer}_${top1 ? top1.pubId + '_' + top1.score : 'empty'}`;
            const isRead = claimable ? false : (seen.res === sig);
            const unread = claimable || !isRead;

            let userFinishText = 'Unranked (0 pts)';
            if (myRank === 1) userFinishText = `👑 #1 Champion (${myScore.toLocaleString()} pts)`;
            else if (myRank >= 2 && myRank <= 5) userFinishText = `🏆 #${myRank} Top 5 (${myScore.toLocaleString()} pts)`;
            else if (myRank > 5) userFinishText = `#${myRank} (${myScore.toLocaleString()} pts)`;

            seasonResults = {
                exists: true, sig, endedSeason, nextSeason, feat, top1, top5, myRank, myScore,
                isTop1, isTop5, rewardExpired, isClaimed, claimable, unread,
                urgent: claimable ? 1 : 0, tieOrder: 20,
                visible: inboxTab === 'all' ? true : unread,
                eventTs: st.endedSeasonEndTs || st.phaseStartTs || 0,
                userFinishText,
                label: isTop1 ? `👑 Season ${endedSeason} Champion! Claim Void Prismatic FX` : (isTop5 ? `🏆 Season ${endedSeason} Top 5! Claim ${feat.name}` : `Season ${endedSeason} Final Results`)
            };
        }
    }

    let seasonGap = { exists: false, unread: false, visible: false, sig: '', urgent: 0, tieOrder: 30, eventTs: 0, label: '' };
    if (acc && st.phase === 'GAP') {
        const sig = `gap_S${st.seasonNum}_r${resetVer}_p${phaseVer}`, unread = seen.gap !== sig;
        const queuedNames = (acc.seasonalSkins || [])
            .filter(sk => sk && sk.claimed && !sk.expired && sk.validForSeason === st.nextSeasonNum)
            .map(sk => { const m = SEASON_FX_SKINS.find(x => x.id === sk.skinId); return m ? m.name : sk.skinId; });
        seasonGap = {
            exists: true, sig, endedSeason: st.seasonNum, nextSeasonNum: st.nextSeasonNum,
            nextFeat: getSeasonFeaturedSkin(st.nextSeasonNum), remainingMs: st.remainingMs,
            queuedNames, unread, urgent: 0, tieOrder: 30,
            visible: inboxTab === 'all' ? true : unread, eventTs: st.phaseStartTs || 0,
            label: `Off-Season Gap • Season ${st.nextSeasonNum} Inbound`
        };
    }

    let seasonLive = { exists: false, unread: false, visible: false, sig: '', urgent: 0, tieOrder: 35, eventTs: 0, label: '' };
    if (acc && st.phase === 'ACTIVE') {
        const sig = `live_S${st.seasonNum}_r${resetVer}_p${phaseVer}`, unread = seen.live !== sig;
        const curLb = getSeasonLbFor(st.seasonNum);
        const rIdx = curLb.findIndex(e => e.pubId === acc.pubId);
        const myCurScore = rIdx >= 0 ? Number(curLb[rIdx].score) : (acc.stats.seasonNum === st.seasonNum ? (acc.stats.seasonBest || 0) : 0);
        const myRankStr = rIdx >= 0 ? `Rank #${rIdx + 1} (${myCurScore.toLocaleString()} pts)` : 'Unranked — play a run to join!';
        const activePerks = (acc.seasonalSkins || [])
            .filter(sk => sk && sk.claimed && !sk.expired && sk.validForSeason === st.seasonNum)
            .map(sk => { const m = SEASON_FX_SKINS.find(x => x.id === sk.skinId); return m ? m.name : sk.skinId; });
        seasonLive = {
            exists: true, sig, seasonNum: st.seasonNum, nextSeasonNum: st.nextSeasonNum,
            feat: st.featuredSkin, remainingMs: st.remainingMs,
            pilotSummary: `${acc.name} (#${acc.tag}) • ${myRankStr}`,
            activePerks, unread, urgent: 0, tieOrder: 35,
            visible: inboxTab === 'all' ? true : unread, eventTs: st.phaseStartTs || 0,
            label: `🔥 Season ${st.seasonNum} LIVE!`
        };
    }

    let seasonCrownSlot = { exists: false, unread: false, visible: false, sig: '', urgent: 0, tieOrder: 40, eventTs: 0, label: '' };
    if (acc && st.phase === 'ACTIVE') {
        const curTop1 = getCurrentSeasonTop1Entry();
        if (curTop1 && Number(curTop1.score) > 0) {
            const isSelf = acc.pubId === curTop1.pubId;
            const sc = cl.seasonCrown;
            const sameSeasonCrown = sc && sc.seasonNum === st.seasonNum && sc.champPubId === curTop1.pubId;
            const wasOvertaken = Boolean(!isSelf && sameSeasonCrown && sc.prevChampPubId === acc.pubId);
            if (isSelf || wasOvertaken) {
                const rawCrownedTs = (sameSeasonCrown && sc.crownedAt) ? sc.crownedAt : (curTop1.ts || st.phaseStartTs || 0);
                const crownedTs = Math.max(st.phaseStartTs || 0, rawCrownedTs);
                const mode = isSelf ? 'self' : 'overtaken';
                const sig = `cr_S${st.seasonNum}_r${resetVer}_${mode}_${curTop1.pubId}_${Math.floor(rawCrownedTs / 1000)}`;
                const unread = seen.crown !== sig;
                const myCurScore = acc.stats.seasonNum === st.seasonNum ? (acc.stats.seasonBest || 0) : 0;
                seasonCrownSlot = {
                    exists: true, sig, seasonNum: st.seasonNum, nextSeasonNum: st.nextSeasonNum,
                    champ: curTop1, isSelf, wasOvertaken, myCurScore,
                    unread, urgent: 0, tieOrder: 40,
                    visible: inboxTab === 'all' ? true : unread, eventTs: crownedTs,
                    label: isSelf ? `👑 You hold #1 in Season ${st.seasonNum}!` : `⚠️ ${curTop1.name} took your #1 spot in S${st.seasonNum}!`
                };
            }
        }
    }

    let skinExpired = { exists: false, unread: false, visible: false, sig: '', urgent: 0, tieOrder: 10, eventTs: 0, label: '' };
    if (acc && !acc.isDev && endedSeason >= 1 && Array.isArray(acc.seasonalSkins)) {
        const expSkins = acc.seasonalSkins.filter(sk => sk && sk.claimed && sk.expired && sk.validForSeason === endedSeason);
        if (expSkins.length > 0) {
            const names = [...new Set(expSkins.map(sk => { const m = SEASON_FX_SKINS.find(s => s.id === sk.skinId); return m ? m.name : sk.skinId; }))];
            const sig = `exp_S${endedSeason}_r${resetVer}_${expSkins.map(x => x.skinId).sort().join('_')}`;
            const unread = seen.exp !== sig;
            skinExpired = {
                exists: true, sig, namesText: names.join(' & '), validForSeason: endedSeason,
                nextSeasonNum: st.phase === 'ACTIVE' ? st.seasonNum : st.nextSeasonNum,
                unread, urgent: 0, tieOrder: 10,
                visible: inboxTab === 'all' ? true : unread, eventTs: st.endedSeasonEndTs || st.phaseStartTs || 0,
                label: `⌛ ${names.join(' & ')} Expired`
            };
        }
    }

    const unreadCount = (seasonResults.unread ? 1 : 0) + (seasonGap.unread ? 1 : 0) + (seasonLive.unread ? 1 : 0) + (seasonCrownSlot.unread ? 1 : 0) + (skinExpired.unread ? 1 : 0);
    return { seasonResults, seasonGap, seasonLive, seasonCrownSlot, skinExpired, unreadCount };
}

function refreshInboxBadgeUI(notifyLiveIncoming = false) {
    const acc = RS.state.activeAccount;
    if (!acc) {
        const b = document.getElementById('menuInboxBadge');
        if (b) { b.innerText = '0'; b.classList.add('hidden'); }
        setTextCached('inboxUnreadCountBadge', '0 New');
        cl.knownNotifiedUnreadSigs.clear(); cl.hasInitializedInboxAlerts = false;
        return;
    }
    const slots = evaluateStaticInboxSlots(acc);
    const b = document.getElementById('menuInboxBadge');
    if (b) { b.innerText = String(slots.unreadCount); b.classList.toggle('hidden', slots.unreadCount === 0); }
    setTextCached('inboxUnreadCountBadge', `${slots.unreadCount} New`);

    const currentUnread = [slots.seasonResults, slots.seasonGap, slots.seasonLive, slots.seasonCrownSlot, slots.skinExpired]
        .filter(s => s.exists && s.unread)
        .sort(compareInboxEntries);
    if (notifyLiveIncoming && cl.hasInitializedInboxAlerts && !RS.state.gameState.running) {
        const freshlyArrived = currentUnread.filter(s => s.sig && !cl.knownNotifiedUnreadSigs.has(s.sig));
        if (freshlyArrived.length) { showToast(`📬 ${freshlyArrived[0].label}`, 'ok'); RS.audio.playSfx('pickup'); }
    }
    cl.knownNotifiedUnreadSigs = new Set(currentUnread.map(s => s.sig).filter(Boolean));
    cl.hasInitializedInboxAlerts = true;
}

function switchInboxTab(tab) {
    RS.state.ui.inboxTab = tab === 'all' ? 'all' : 'new';
    document.getElementById('inboxTabNew').classList.toggle('active', RS.state.ui.inboxTab === 'new');
    document.getElementById('inboxTabAll').classList.toggle('active', RS.state.ui.inboxTab === 'all');
    renderStaticInboxSlots(); RS.audio.playSfx('uiClick');
}

function renderStaticInboxSlots() {
    const acc = RS.state.activeAccount;
    if (!acc) return;
    const slots = evaluateStaticInboxSlots(acc), tab = RS.state.ui.inboxTab, st = cl.seasonStatusCache;
    refreshInboxBadgeUI(false);

    document.getElementById('inboxTabNew').classList.toggle('active', tab === 'new');
    document.getElementById('inboxTabAll').classList.toggle('active', tab === 'all');
    document.getElementById('inboxTabNew').innerText = slots.unreadCount > 0 ? `📥 New (${slots.unreadCount})` : '📥 New';

    const markAllBtn = document.getElementById('inboxMarkAllBtn');
    if (markAllBtn) markAllBtn.disabled = !(slots.seasonGap.unread || slots.seasonLive.unread || slots.seasonCrownSlot.unread || slots.skinExpired.unread || (slots.seasonResults.unread && !slots.seasonResults.claimable));

    [
        { id: 'mailSlot_seasonResults', s: slots.seasonResults },
        { id: 'mailSlot_seasonCrown',   s: slots.seasonCrownSlot },
        { id: 'mailSlot_seasonGap',     s: slots.seasonGap },
        { id: 'mailSlot_seasonLive',    s: slots.seasonLive },
        { id: 'mailSlot_skinExpired',   s: slots.skinExpired }
    ].sort((a, b) => compareInboxEntries(a.s, b.s))
     .forEach((item, idx) => { const el = document.getElementById(item.id); if (el) el.style.order = String(idx + 1); });

    const resEl = document.getElementById('mailSlot_seasonResults');
    if (resEl) {
        const r = slots.seasonResults;
        resEl.classList.toggle('hidden', !r.visible);
        if (r.exists) {
            resEl.classList.toggle('unread', r.unread); resEl.classList.toggle('is-seen', !r.unread);
            document.getElementById('slotResTime').innerText = formatRelativeTime(r.eventTs);
            document.getElementById('slotResTitle').innerText = r.top1 ? `Season ${r.endedSeason} Final — 👑 ${r.top1.name}` : `Season ${r.endedSeason} Final Results`;
            document.getElementById('slotResChamp').innerText = r.top1 ? `👑 ${r.top1.name} — ${Number(r.top1.score).toLocaleString()} pts (Ep ${r.top1.epoch || 1})` : 'No ranked runs';
            document.getElementById('slotResTop5').innerText = r.top5.length ? r.top5.map((e, i) => `#${i + 1} ${e.name} (${Number(e.score).toLocaleString()})`).join(' • ') : 'No ranked runs recorded';
            document.getElementById('slotResYourRank').innerText = r.userFinishText;
            document.getElementById('slotResNext').innerText = st.phase === 'GAP' ? `Season ${r.nextSeason} starts in ${formatCountdown(st.remainingMs)}` : `Season ${st.seasonNum} LIVE (${formatCountdown(st.remainingMs)} left)`;

            const stBadge = document.getElementById('slotResStateBadge');
            if (r.claimable) { stBadge.className = 'badge badge-amber mono'; stBadge.innerText = '🎁 CLAIM'; }
            else if (r.unread) { stBadge.className = 'badge badge-sky mono'; stBadge.innerText = 'NEW'; }
            else { stBadge.className = 'badge mono'; stBadge.innerText = r.isClaimed ? '✓ CLAIMED' : '✓ READ'; }

            const rwBar = document.getElementById('slotResRewardBar'), rwLbl = document.getElementById('slotResRewardLabel'), rwAct = document.getElementById('slotResRewardAction');
            const rewardSummary = r.isTop1
                ? `👑 #1 All-In-One: Void Prismatic FX + Singularity Entry/Death + ${r.feat.name} (S${r.nextSeason})`
                : `🎁 Top 5 All-In-One: ${r.feat.name} + Signature Entry/Death FX (S${r.nextSeason})`;
            rwLbl.innerText = rewardSummary;

            if (r.rewardExpired) {
                rwBar.style.borderColor = '#1c2230'; rwLbl.style.color = 'var(--text-dim)';
                rwAct.innerHTML = '<span class="badge mono">EXPIRED</span>';
            } else if (r.isTop5) {
                if (!r.isClaimed) {
                    rwBar.style.borderColor = 'rgba(245,158,11,0.55)'; rwLbl.style.color = '#fcd34d';
                    rwAct.innerHTML = `<button type="button" class="btn btn-xs btn-amber" onclick="event.stopPropagation();claimSeasonResultReward()">✨ Claim</button>`;
                } else if (st.phase === 'GAP') {
                    rwBar.style.borderColor = 'rgba(56,189,248,0.45)'; rwLbl.style.color = '#7dd3fc';
                    rwAct.innerHTML = `<span class="badge badge-sky mono">⏳ Unlocks in S${r.nextSeason}</span>`;
                } else {
                    rwBar.style.borderColor = 'rgba(16,185,129,0.42)'; rwLbl.style.color = '#34d399';
                    const targetSkin = r.isTop1 ? 'void_chroma' : r.feat.id;
                    const alreadyEq = acc.custom && acc.custom.nitroSkin === targetSkin;
                    rwAct.innerHTML = alreadyEq
                        ? '<span class="badge badge-emerald mono">✓ EQUIPPED</span>'
                        : `<button type="button" class="btn btn-xs btn-emerald" onclick="event.stopPropagation();equipRewardFromInbox('${targetSkin}')">✨ Equip</button>`;
                }
            } else {
                rwBar.style.borderColor = '#1c2230'; rwLbl.style.color = 'var(--text-dim)';
                rwAct.innerHTML = r.top1 ? '<span class="badge mono">🔒 TOP 5 ONLY</span>' : '<span class="badge mono">NO WINNERS</span>';
            }
        }
    }

    const gapEl = document.getElementById('mailSlot_seasonGap');
    if (gapEl) {
        const g = slots.seasonGap;
        gapEl.classList.toggle('hidden', !g.visible);
        if (g.exists) {
            gapEl.classList.toggle('unread', g.unread); gapEl.classList.toggle('is-seen', !g.unread);
            document.getElementById('slotGapTime').innerText = formatRelativeTime(g.eventTs);
            document.getElementById('slotGapTitle').innerText = `Off-Season Gap — Season ${g.nextSeasonNum} Inbound`;
            document.getElementById('slotGapTimer').innerText = `Starts in ${formatCountdown(g.remainingMs)} (all scores hard-reset to 0)`;
            document.getElementById('slotGapNextReward').innerText = `👑 #1: Void Prismatic All-In-One • 🏆 Top 5: ${g.nextFeat.name} All-In-One`;
            const qRow = document.getElementById('slotGapQueuedRow'), qVal = document.getElementById('slotGapQueuedVal');
            if (g.queuedNames.length) {
                qRow.classList.remove('hidden');
                qVal.innerText = `${g.queuedNames.join(' + ')} + Entry/Death FX (unlocks in S${g.nextSeasonNum})`;
            } else qRow.classList.add('hidden');
            const b = document.getElementById('slotGapStateBadge');
            b.className = g.unread ? 'badge badge-sky mono' : 'badge mono'; b.innerText = g.unread ? 'NEW' : '✓ READ';
        }
    }

    const liveEl = document.getElementById('mailSlot_seasonLive');
    if (liveEl) {
        const l = slots.seasonLive;
        liveEl.classList.toggle('hidden', !l.visible);
        if (l.exists) {
            liveEl.classList.toggle('unread', l.unread); liveEl.classList.toggle('is-seen', !l.unread);
            document.getElementById('slotLiveTime').innerText = formatRelativeTime(l.eventTs);
            document.getElementById('slotLiveTitle').innerText = `Season ${l.seasonNum} — LIVE`;
            document.getElementById('slotLivePilot').innerText = l.pilotSummary;
            document.getElementById('slotLiveStatus').innerText = `${formatCountdown(l.remainingMs)} left • Hard reset after 3 days`;
            document.getElementById('slotLiveTop1Reward').innerText = `🌌 Void Prismatic All-In-One + Entry/Death FX + ${l.feat.name} (S${l.nextSeasonNum})`;
            document.getElementById('slotLiveReward').innerText = `✨ ${l.feat.name} All-In-One + Entry/Death FX (S${l.nextSeasonNum})`;
            const aRow = document.getElementById('slotLiveActiveRow'), aVal = document.getElementById('slotLiveActiveVal');
            if (l.activePerks.length) {
                aRow.classList.remove('hidden');
                aVal.innerText = `${l.activePerks.join(' + ')} (active all of S${l.seasonNum})`;
            } else aRow.classList.add('hidden');
            const b = document.getElementById('slotLiveStateBadge');
            b.className = l.unread ? 'badge badge-sky mono' : 'badge mono'; b.innerText = l.unread ? 'NEW' : '✓ READ';
        }
    }

    const crEl = document.getElementById('mailSlot_seasonCrown');
    if (crEl) {
        const c = slots.seasonCrownSlot;
        crEl.classList.toggle('hidden', !c.visible);
        if (c.exists) {
            crEl.classList.toggle('unread', c.unread); crEl.classList.toggle('is-seen', !c.unread);
            crEl.classList.toggle('alert-overtaken', c.wasOvertaken);
            document.getElementById('slotCrownTime').innerText = formatRelativeTime(c.eventTs);
            const kindBadge = document.getElementById('slotCrownKindBadge');
            if (c.isSelf) {
                kindBadge.className = 'badge badge-cyan mono'; kindBadge.innerText = `👑 S${c.seasonNum} #1`;
                document.getElementById('slotCrownTitle').innerText = `You Lead Season ${c.seasonNum}!`;
                document.getElementById('slotCrownChamp').innerText = `👑 ${c.champ.name} — ${Number(c.champ.score).toLocaleString()} pts (Ep ${c.champ.epoch || 1})`;
                document.getElementById('slotCrownDetail').innerText = `Hold #1 until Season ${c.seasonNum} ends to claim 🌌 Void Prismatic All-In-One + Singularity Entry/Death FX for S${c.nextSeasonNum}!`;
            } else {
                kindBadge.className = 'badge badge-red mono'; kindBadge.innerText = '⚠️ OVERTAKEN';
                document.getElementById('slotCrownTitle').innerText = `${c.champ.name} Took Your #1 Spot!`;
                document.getElementById('slotCrownChamp').innerText = `👑 ${c.champ.name} — ${Number(c.champ.score).toLocaleString()} pts (Your best: ${c.myCurScore.toLocaleString()} pts)`;
                document.getElementById('slotCrownDetail').innerText = `Beat ${Number(c.champ.score).toLocaleString()} pts before Season ${c.seasonNum} ends to reclaim #1 & win 🌌 Void Prismatic FX!`;
            }
            const b = document.getElementById('slotCrownStateBadge');
            b.className = c.unread ? 'badge badge-sky mono' : 'badge mono'; b.innerText = c.unread ? 'NEW' : '✓ READ';
        }
    }

    const expEl = document.getElementById('mailSlot_skinExpired');
    if (expEl) {
        const e = slots.skinExpired;
        expEl.classList.toggle('hidden', !e.visible);
        if (e.exists) {
            expEl.classList.toggle('unread', e.unread); expEl.classList.toggle('is-seen', !e.unread);
            document.getElementById('slotExpTime').innerText = formatRelativeTime(e.eventTs);
            document.getElementById('slotExpTitle').innerText = `Season ${e.validForSeason} Skins Expired`;
            document.getElementById('slotExpDesc').innerText = `${e.namesText} (and signature Entry/Death FX) ended with Season ${e.validForSeason} and were unequipped.`;
            document.getElementById('slotExpTip').innerText = `Finish #1 or Top 5 in Season ${e.nextSeasonNum} to earn next season's Chroma & FX!`;
            const b = document.getElementById('slotExpStateBadge');
            b.className = e.unread ? 'badge badge-sky mono' : 'badge mono'; b.innerText = e.unread ? 'NEW' : '✓ READ';
        }
    }

    const anyVisible = slots.seasonResults.visible || slots.seasonGap.visible || slots.seasonLive.visible || slots.seasonCrownSlot.visible || slots.skinExpired.visible;
    const emptyEl = document.getElementById('inboxEmptyState');
    if (emptyEl) { emptyEl.classList.toggle('hidden', anyVisible); emptyEl.innerText = tab === 'new' ? '✨ All caught up.' : '✨ No messages yet.'; }
}

function acknowledgeStaticSlot(slotKey) {
    const acc = RS.state.activeAccount; if (!acc) return;
    const slots = evaluateStaticInboxSlots(acc);
    if (!acc.seen) acc.seen = { live: '', res: '', gap: '', crown: '', exp: '' };
    if (slotKey === 'seasonResults') {
        if (!slots.seasonResults.exists) return;
        if (slots.seasonResults.claimable) { showToast('Tap ✨ Claim to collect your seasonal reward!', 'info'); return; }
        if (acc.seen.res === slots.seasonResults.sig) return;
        acc.seen.res = slots.seasonResults.sig;
    } else if (slotKey === 'seasonGap') {
        if (!slots.seasonGap.exists || acc.seen.gap === slots.seasonGap.sig) return;
        acc.seen.gap = slots.seasonGap.sig;
    } else if (slotKey === 'seasonLive') {
        if (!slots.seasonLive.exists || acc.seen.live === slots.seasonLive.sig) return;
        acc.seen.live = slots.seasonLive.sig;
    } else if (slotKey === 'seasonCrown') {
        if (!slots.seasonCrownSlot.exists || !slots.seasonCrownSlot.unread || acc.seen.crown === slots.seasonCrownSlot.sig) return;
        acc.seen.crown = slots.seasonCrownSlot.sig;
    } else if (slotKey === 'skinExpired') {
        if (!slots.skinExpired.exists || acc.seen.exp === slots.skinExpired.sig) return;
        acc.seen.exp = slots.skinExpired.sig;
    } else return;
    renderStaticInboxSlots();
    fbPlayerAtomicPatch(acc, a => ({ [`accounts/${a.uid}`]: packAccount(a) }));
    RS.audio.playSfx('uiClick');
}

function markAllInboxRead() {
    const acc = RS.state.activeAccount; if (!acc) return;
    const slots = evaluateStaticInboxSlots(acc);
    if (!acc.seen) acc.seen = { live: '', res: '', gap: '', crown: '', exp: '' };
    let changed = false;
    if (slots.seasonGap.exists && acc.seen.gap !== slots.seasonGap.sig) { acc.seen.gap = slots.seasonGap.sig; changed = true; }
    if (slots.seasonLive.exists && acc.seen.live !== slots.seasonLive.sig) { acc.seen.live = slots.seasonLive.sig; changed = true; }
    if (slots.seasonCrownSlot.exists && slots.seasonCrownSlot.unread && acc.seen.crown !== slots.seasonCrownSlot.sig) { acc.seen.crown = slots.seasonCrownSlot.sig; changed = true; }
    if (slots.skinExpired.exists && acc.seen.exp !== slots.skinExpired.sig) { acc.seen.exp = slots.skinExpired.sig; changed = true; }
    if (slots.seasonResults.exists && !slots.seasonResults.claimable && acc.seen.res !== slots.seasonResults.sig) { acc.seen.res = slots.seasonResults.sig; changed = true; }
    if (!changed) { if (slots.seasonResults.claimable) showToast('Claim your seasonal reward first!', 'info'); return; }
    renderStaticInboxSlots();
    fbPlayerAtomicPatch(acc, a => ({ [`accounts/${a.uid}`]: packAccount(a) }));
    RS.audio.playSfx('uiClick');
}

async function claimSeasonResultReward() {
    const acc = RS.state.activeAccount; if (!acc) return;
    const st = cl.seasonStatusCache;
    const r = evaluateStaticInboxSlots(acc).seasonResults;
    if (!r.exists || !r.claimable || !r.isTop5) return;

    if (!Array.isArray(acc.seasonalSkins)) acc.seasonalSkins = [];
    const grantIds = r.isTop1 ? ['void_chroma', r.feat.id] : [r.feat.id];
    grantIds.forEach(sid => {
        const sk = acc.seasonalSkins.find(s => s && s.skinId === sid && s.validForSeason === r.nextSeason);
        if (sk) { sk.claimed = true; sk.expired = false; sk.rank = r.myRank; }
        else acc.seasonalSkins.push({ skinId: sid, wonSeason: r.endedSeason, validForSeason: r.nextSeason, claimed: true, expired: false, rank: r.myRank });
    });

    if (!acc.seen) acc.seen = { live: '', res: '', gap: '', crown: '', exp: '' };
    acc.seen.res = r.sig;

    const prizeLabel = r.isTop1 ? `Void Prismatic FX + ${r.feat.name}` : r.feat.name;
    if (st.phase === 'ACTIVE' && st.seasonNum === r.nextSeason) {
        const equipSkin = r.isTop1 ? 'void_chroma' : r.feat.id;
        acc.custom.nitroSkin = equipSkin;
        if (SKIN_TO_FX_ANIM[equipSkin]) acc.custom.fxAnim = SKIN_TO_FX_ANIM[equipSkin];
        showToast(`Claimed & equipped ${prizeLabel} + Entry/Death FX for S${r.nextSeason}!`, 'ok');
    } else {
        showToast(`Claimed ${prizeLabel} + Entry/Death FX! Unlocks in S${r.nextSeason}.`, 'ok');
    }

    RS.audio.playSfx('pickup');
    renderStaticInboxSlots();
    if (RS.buildGarageUI) RS.buildGarageUI();
    refreshMenuAccountUI();
    await saveAccountCustomizationAtomic(acc);
}

async function equipRewardFromInbox(skinId) {
    const acc = RS.state.activeAccount;
    if (!acc || !hasNitroSkinUnlocked(acc, skinId)) return;
    acc.custom.nitroSkin = skinId;
    if (SKIN_TO_FX_ANIM[skinId]) acc.custom.fxAnim = SKIN_TO_FX_ANIM[skinId];
    const meta = SEASON_FX_SKINS.find(s => s.id === skinId);
    RS.audio.playSfx('pickup'); renderStaticInboxSlots();
    if (RS.buildGarageUI) RS.buildGarageUI();
    refreshMenuAccountUI(); showToast(`Equipped ${meta ? meta.name : skinId} + Signature FX!`, 'ok');
    await saveAccountCustomizationAtomic(acc);
}

function openInboxModal() {
    if (!RS.state.activeAccount) { showToast('Sign in or create an account first.', 'err'); return; }
    reconcileActiveAccountWithPublicState();
    RS.state.ui.inboxTab = 'new'; renderStaticInboxSlots();
    document.getElementById('inboxModal').style.display = 'flex';
    if (RS.syncCursorVisibility) RS.syncCursorVisibility();
}
function closeInboxModal() {
    RS.state.ui.inboxTab = 'new'; document.getElementById('inboxModal').style.display = 'none';
    refreshInboxBadgeUI(false); if (RS.syncCursorVisibility) RS.syncCursorVisibility();
}

// =========================================================================
// ATOMIC SCORE & CUSTOMIZATION PERSISTENCE
// =========================================================================
async function saveAccountCustomizationAtomic(acc) {
    if (!acc) return false;
    const res = await fbPlayerAtomicPatch(acc, a => {
        const st = cl.seasonStatusCache, curS = st.seasonNum;
        const rosterEntry = buildRosterEntry(a, curS);
        cl.rosterCache[a.pubId] = rosterEntry;

        let updatedSea = null;
        if (st.phase === 'ACTIVE') {
            const seaArr = cl.lbSeasonCache[curS] || [];
            const si = seaArr.findIndex(e => e.pubId === a.pubId);
            if (si >= 0) {
                updatedSea = buildLeaderboardEntry(a, seaArr[si].score, Math.max(rosterEntry.seasonEpoch, Number(seaArr[si].epoch) || 1), seaArr[si].ts);
                seaArr[si] = updatedSea;
            }
        }

        const patch = {
            [`accounts/${a.uid}`]: packAccount(a),
            [`public/roster/${a.pubId}`]: rosterEntry,
            'public/pulse': makePulsePayload('acc', a.pubId, curS)
        };
        if (updatedSea) patch[`public/leaderboards/season/${curS}/${a.pubId}`] = updatedSea;
        return patch;
    });
    return res.ok;
}

async function recordScoreToFirebase(acc, scoreVal, epochVal, flashesVal = 0) {
    if (!acc) return { ranked: false, newBest: false };
    cl.seasonStatusCache = computeSeasonStatus();
    const st = cl.seasonStatusCache, nowTs = Date.now(), curS = st.seasonNum;

    const epClean = Math.max(1, Math.round(epochVal || 1));
    let unlockChanged = false;
    if (epClean > (acc.stats.unlockedEpoch || 1)) { acc.stats.unlockedEpoch = epClean; unlockChanged = true; }
    if (epClean > 250 && !acc.stats.completedEpoch250) { acc.stats.completedEpoch250 = true; unlockChanged = true; }

    if (st.phase !== 'ACTIVE' || scoreVal <= 0) {
        if (unlockChanged) {
            fbPlayerAtomicPatch(acc, a => ({ [`accounts/${a.uid}`]: packAccount(a) }));
        }
        return { ranked: false, newBest: false };
    }

    if (acc.stats.seasonNum !== curS) hardResetSeasonalPersonalStats(acc, curS);

    const arr = cl.lbSeasonCache[curS] || [];
    const prevSea = arr.find(e => e.pubId === acc.pubId);
    const prevBest = Math.max(acc.stats.seasonBest || 0, (prevSea && Number(prevSea.score)) || 0);
    const scoreClean = Math.round(scoreVal);
    const isNewBest = scoreClean > prevBest;
    const sBest = Math.max(prevBest, scoreClean);
    const sEp = Math.max(acc.stats.seasonEpoch || 1, (prevSea && Number(prevSea.epoch)) || 1, epClean);

    acc.stats.seasonNum = curS;
    acc.stats.seasonBest = sBest;
    acc.stats.seasonEpoch = sEp;
    acc.stats.seasonFlashes = (acc.stats.seasonFlashes || 0) + Math.max(0, Math.round(flashesVal || 0));
    acc.stats.seasonRuns = (acc.stats.seasonRuns || 0) + 1;

    const rosterEntry = buildRosterEntry(acc, curS);
    cl.rosterCache[acc.pubId] = rosterEntry;

    const seasonEntry = buildLeaderboardEntry(acc, sBest, sEp, nowTs);
    const si = arr.findIndex(e => e.pubId === acc.pubId);
    if (si >= 0) arr[si] = seasonEntry; else arr.push(seasonEntry);
    arr.sort((a, b) => b.score - a.score);
    cl.lbSeasonCache[curS] = arr.slice(0, 100);

    const buildSeasonCrownCandidate = () => {
        const sc = cl.seasonCrown;
        const isSameSeason = sc && Number(sc.seasonNum) === curS;
        const curChampActive = Boolean(isSameSeason && sc.champPubId && cl.rosterCache[sc.champPubId] && !cl.revokedCache[sc.champPubId]);
        const curChampScore = curChampActive ? (Number(sc.champScore) || 0) : 0;

        const isFirstOfFreshSeason = !isSameSeason || !curChampActive;
        const isOvertaking = curChampActive && sc.champPubId !== acc.pubId && sBest > curChampScore;
        const isExtending = curChampActive && sc.champPubId === acc.pubId && sBest >= curChampScore;
        if (!isFirstOfFreshSeason && !isOvertaking && !isExtending) return null;

        return {
            seasonNum: curS,
            champPubId: acc.pubId,
            champName: acc.name,
            champScore: sBest,
            champEpoch: sEp,
            prevChampPubId: isOvertaking ? sc.champPubId : (isExtending ? (sc.prevChampPubId || '') : ''),
            prevChampName: isOvertaking ? (sc.champName || '') : (isExtending ? (sc.prevChampName || '') : ''),
            crownedAt: (isFirstOfFreshSeason || isOvertaking || !sc.crownedAt) ? nowTs : sc.crownedAt,
            resetVer: Math.max(1, Number(sc && sc.resetVer) || 1)
        };
    };

    let nextCrown = buildSeasonCrownCandidate();
    if (nextCrown) cl.seasonCrown = nextCrown;
    reconcileActiveAccountWithPublicState(); updateTopLeaderBanner(); refreshInboxBadgeUI(false);

    let res = await fbPlayerAtomicPatch(acc, a => {
        const patch = {
            [`accounts/${a.uid}`]: packAccount(a),
            [`public/roster/${a.pubId}`]: rosterEntry,
            [`public/leaderboards/season/${curS}/${a.pubId}`]: seasonEntry,
            'public/pulse': makePulsePayload('score', a.pubId, curS)
        };
        if (nextCrown) patch['public/meta/seasonCrown'] = nextCrown;
        return patch;
    });

    if (!res.ok && !res.revoked && nextCrown) {
        const crRes = await fbRequest('/public/meta/seasonCrown', 'GET', null, 3500);
        if (crRes.ok && crRes.data) cl.seasonCrown = { ...cl.seasonCrown, ...crRes.data };
        nextCrown = buildSeasonCrownCandidate();
        await fbPlayerAtomicPatch(acc, a => {
            const patch = {
                [`accounts/${a.uid}`]: packAccount(a),
                [`public/roster/${a.pubId}`]: rosterEntry,
                [`public/leaderboards/season/${curS}/${a.pubId}`]: seasonEntry,
                'public/pulse': makePulsePayload('score', a.pubId, curS)
            };
            if (nextCrown) patch['public/meta/seasonCrown'] = nextCrown;
            return patch;
        });
    }
    refreshAllLiveViews(false);
    return { ranked: true, newBest: isNewBest };
}

// =========================================================================
// AUTH, MENU ACCOUNT UI & SINGLE SEASONAL LEADERBOARD
// =========================================================================
function copyUidDirect(uid, btnId) {
    if (!uid) { showToast('No UID to copy.', 'err'); return; }
    const btn = btnId ? document.getElementById(btnId) : null, orig = btn ? btn.innerText : '';
    copyTextReliable(uid).then(ok => {
        if (ok) {
            if (btn) { btn.innerText = '✓ Copied'; setTimeout(() => { if (document.getElementById(btnId)) btn.innerText = orig; }, 1400); }
            showToast(`Copied UID: ${uid}`, 'ok'); RS.audio.playSfx('pickup');
        } else { showToast('Copy blocked by browser.', 'err'); RS.audio.playSfx('hit'); }
    });
}
function copyPubIdDirect(pubId) { if (pubId) copyTextReliable(pubId).then(ok => { if (ok) { showToast(`Copied ID: ${pubId}`, 'ok'); RS.audio.playSfx('pickup'); } }); }
function copyCurrentAccountUid(btnId) { copyUidDirect(RS.state.activeAccount ? RS.state.activeAccount.uid : '', btnId); }
function copyPrevAccountUid(btnId) { copyUidDirect(cl.lastLoggedOutUid || '', btnId); }
function dismissNewUidBanner() { RS.state.ui.showNewUidBanner = false; const b = document.getElementById('menuNewUidBanner'); if (b) b.classList.add('hidden'); RS.audio.playSfx('uiClick'); }

function resetAllRevealStates() { Object.keys(RS.state.revealState).forEach(k => { RS.state.revealState[k] = false; }); }
function toggleRevealField(key) { if (!(key in RS.state.revealState)) return; RS.state.revealState[key] = !RS.state.revealState[key]; refreshMenuAccountUI(); RS.audio.playSfx('uiClick'); }
function renderRevealButton(btnId, isRevealed, maskedText, plainText) {
    const el = document.getElementById(btnId); if (!el) return;
    el.classList.toggle('revealed', isRevealed);
    el.innerText = isRevealed ? `${plainText} 🙈` : `${maskedText} 👁`;
}
function showAuthFeedback(msg, ok = true) { const el = document.getElementById('authFeedback'); if (!el) return; el.className = ok ? 'mono badge-emerald auth-feedback' : 'mono badge-red auth-feedback'; el.style.display = 'block'; el.innerText = msg; }
function switchAuthSubTab(mode) {
    document.getElementById('authCreatePane').classList.toggle('hidden', mode !== 'create');
    document.getElementById('authLoginPane').classList.toggle('hidden', mode !== 'login');
    document.getElementById('authTabCreate').className = mode === 'create' ? 'btn btn-xs btn-sky active' : 'btn btn-xs';
    document.getElementById('authTabLogin').className = mode === 'login' ? 'btn btn-xs btn-sky active' : 'btn btn-xs';
}

async function createNewPilotAccount() {
    if (isAuthBusy) return;
    const nameEl = document.getElementById('regNameInput'), tagEl = document.getElementById('regTagInput');
    const name = (nameEl.value || '').trim(), tag = (tagEl.value || '').trim();
    if (!name || name.length < 2) { showAuthFeedback('Enter a name (min 2 chars).', false); RS.audio.playSfx('hit'); return; }
    if (!tag) { showAuthFeedback('Enter an ID / Tag.', false); RS.audio.playSfx('hit'); return; }
    isAuthBusy = true; showAuthFeedback('Creating pilot...', true);
    try {
        await pullPublicState(false);
        cl.seasonStatusCache = computeSeasonStatus();
        let uid = generateUnique17DigitUid();
        const chk = await fbRequest(`/accounts/${uid}`, 'GET', null, 3500);
        if (chk.ok && chk.data) uid = generateUnique17DigitUid();
        const pubId = generateUniquePubId();
        const acc = makeFreshAccount({ uid, pubId, name, tag, isDev: false, joinedSeason: cl.seasonStatusCache.seasonNum, joinedPhase: cl.seasonStatusCache.phase });
        const rosterEntry = buildRosterEntry(acc, cl.seasonStatusCache.seasonNum);
        let res = await fbRootPatch({
            [`accounts/${uid}`]: packAccount(acc, cloudSettingsSupported, cloudFxAnimSupported), [`po/${pubId}`]: uid,
            [`public/roster/${pubId}`]: rosterEntry, 'public/pulse': makePulsePayload('acc', pubId, cl.seasonStatusCache.seasonNum)
        });
        if (!res.ok && (res.status === 401 || res.status === 403) && cloudFxAnimSupported) {
            const prevFx = cloudFxAnimSupported;
            cloudFxAnimSupported = false;
            res = await fbRootPatch({
                [`accounts/${uid}`]: packAccount(acc, cloudSettingsSupported, false), [`po/${pubId}`]: uid,
                [`public/roster/${pubId}`]: rosterEntry, 'public/pulse': makePulsePayload('acc', pubId, cl.seasonStatusCache.seasonNum)
            });
            if (!res.ok) cloudFxAnimSupported = prevFx;
        }
        if (!res.ok && (res.status === 401 || res.status === 403) && cloudSettingsSupported) {
            const prevFlag = cloudSettingsSupported;
            cloudSettingsSupported = false;
            res = await fbRootPatch({
                [`accounts/${uid}`]: packAccount(acc, false, cloudFxAnimSupported), [`po/${pubId}`]: uid,
                [`public/roster/${pubId}`]: rosterEntry, 'public/pulse': makePulsePayload('acc', pubId, cl.seasonStatusCache.seasonNum)
            });
            if (!res.ok) cloudSettingsSupported = prevFlag;
        }
        if (!res.ok) { showAuthFeedback('Could not create pilot. Check connection or publish updated DB rules.', false); RS.audio.playSfx('hit'); return; }
        cl.rosterCache[pubId] = rosterEntry;
        nameEl.value = ''; tagEl.value = ''; RS.state.ui.showNewUidBanner = true;
        activateAccountSession(acc); showToast(`Pilot created: ${acc.name}`, 'ok'); RS.audio.playSfx('pickup');
    } finally { isAuthBusy = false; }
}

async function signInWithUid() {
    if (isAuthBusy) return;
    const inp = document.getElementById('loginUidInput'), uid = (inp.value || '').replace(/\D+/g, '');
    if (!/^\d{17}$/.test(uid)) { showAuthFeedback('Enter a valid 17-digit UID.', false); RS.audio.playSfx('hit'); return; }
    isAuthBusy = true; showAuthFeedback('Signing in...', true);
    try {
        const reqs = [fbRequest('/public', 'GET', null, 5500), fbRequest(`/accounts/${uid}`, 'GET', null, 4500)];
        if (uid === C.CANONICAL_DEV_UID) reqs.push(fbRequest(`/da/${C.CANONICAL_DEV_UID}/n`, 'GET', null, 4500));
        const [pubRes, accRes, daRes] = await Promise.all(reqs);
        if (!pubRes.ok || !accRes.ok) { showAuthFeedback('Firebase unreachable.', false); RS.audio.playSfx('hit'); return; }
        hydratePublicSnapshot(pubRes.data || {});
        if (daRes && daRes.ok && typeof daRes.data === 'number') cl.devNonce = Math.max(cl.devNonce, daRes.data);
        const norm = accRes.data ? normalizeAccount(accRes.data, uid) : null;
        if (!norm) { showAuthFeedback('UID not found.', false); RS.audio.playSfx('hit'); return; }
        if (!norm.isDev && cl.revokedCache[norm.pubId]) {
            fbRootPatch({ [`accounts/${norm.uid}`]: null, [`po/${norm.pubId}`]: null });
            if (cl.lastLoggedOutUid === norm.uid) { cl.lastLoggedOutUid = ''; cl.lastLoggedOutPreview = null; lsRemove(C.LS_LAST_OUT_UID); }
            showAuthFeedback('This account was deleted.', false); RS.audio.playSfx('hit'); return;
        }
        if (!cl.rosterCache[norm.pubId]) {
            const rEntry = buildRosterEntry(norm, cl.seasonStatusCache.seasonNum);
            cl.rosterCache[norm.pubId] = rEntry;
            fbPlayerAtomicPatch(norm, a => ({ [`accounts/${a.uid}`]: packAccount(a), [`public/roster/${a.pubId}`]: rEntry }));
        }
        inp.value = ''; RS.state.ui.showNewUidBanner = false;
        activateAccountSession(norm); showToast(`Signed in: ${norm.name}`, 'ok'); RS.audio.playSfx('pickup');
    } finally { isAuthBusy = false; }
}

function activateAccountSession(acc) {
    if (!acc) return;
    if (RS.state.ui.settingsSyncDebounceTimer) { clearTimeout(RS.state.ui.settingsSyncDebounceTimer); RS.state.ui.settingsSyncDebounceTimer = null; }
    if (RS.state.ui.colorSyncDebounceTimer) { clearTimeout(RS.state.ui.colorSyncDebounceTimer); RS.state.ui.colorSyncDebounceTimer = null; }

    RS.state.activeAccount = acc; lsSet(C.LS_ACTIVE_UID, acc.uid); resetAllRevealStates();
    cl.knownNotifiedUnreadSigs.clear(); cl.hasInitializedInboxAlerts = false; lastPrivateSyncSig = '';
    if (!acc.isDev) { RS.state.ui.devGodModeActive = false; RS.state.ui.lbDevManageMode = false; }
    reconcileActiveAccountWithPublicState();

    const cloudTs = (acc.settings && Number(acc.settings.updatedAt)) || 0;
    const effectiveSettings = resolveEffectiveAccountSettings(acc);
    acc.settings = effectiveSettings;
    RS.state.globalSettings = effectiveSettings;
    saveAccountSettingsLocal(acc.uid, effectiveSettings, acc.isDev);
    lsSet(C.LS_DEVICE_CFG, JSON.stringify(sanitizeGlobalSettings(effectiveSettings, false)));
    if ((effectiveSettings.updatedAt || 0) > cloudTs) scheduleAccountSettingsSync();

    document.getElementById('authFeedback').style.display = 'none';
    if (RS.applyGlobalSettingsToRuntime) RS.applyGlobalSettingsToRuntime();
    refreshAllLiveViews(false);
    RS.audio.loadCustomSongForActiveAccount();
    if (RS.syncDevUiVisibility) RS.syncDevUiVisibility();
}

function logoutActiveAccount() {
    const acc = RS.state.activeAccount; if (!acc) return;
    flushAccountSettingsSync(acc);
    if (RS.state.ui.colorSyncDebounceTimer) {
        clearTimeout(RS.state.ui.colorSyncDebounceTimer);
        RS.state.ui.colorSyncDebounceTimer = null;
        saveAccountCustomizationAtomic(acc);
    }

    cl.lastLoggedOutUid = acc.uid;
    cl.lastLoggedOutPreview = { uid: acc.uid, pubId: acc.pubId, name: acc.name, tag: acc.tag, accent: acc.custom.bodySecondary };
    lsSet(C.LS_LAST_OUT_UID, cl.lastLoggedOutUid);
    RS.state.activeAccount = null; RS.state.ui.devGodModeActive = false; RS.state.ui.lbDevManageMode = false; RS.state.ui.showNewUidBanner = false;
    lsRemove(C.LS_ACTIVE_UID); resetAllRevealStates();

    RS.state.globalSettings = sanitizeGlobalSettings(lsGetJson(C.LS_DEVICE_CFG, null), false);
    if (RS.applyGlobalSettingsToRuntime) RS.applyGlobalSettingsToRuntime();

    RS.audio.loadCustomSongForActiveAccount();
    if (RS.syncDevUiVisibility) RS.syncDevUiVisibility();
    switchAuthSubTab('login'); refreshMenuAccountUI(); refreshInboxBadgeUI(false);
    showToast('Logged out.'); RS.audio.playSfx('uiClick');
}
function logoutFromProfile() { document.getElementById('pauseSettingsModal').style.display = 'none'; if (RS.returnToMainMenu) RS.returnToMainMenu(); logoutActiveAccount(); }

async function loadLastLoggedOutPreview() {
    if (!cl.lastLoggedOutUid || !/^\d{17}$/.test(cl.lastLoggedOutUid)) { cl.lastLoggedOutPreview = null; return; }
    const res = await fbRequest(`/accounts/${cl.lastLoggedOutUid}`, 'GET', null, 3500);
    if (res.ok && res.data) {
        const norm = normalizeAccount(res.data, cl.lastLoggedOutUid);
        if (norm && (norm.isDev || !cl.revokedCache[norm.pubId])) {
            cl.lastLoggedOutPreview = { uid: norm.uid, pubId: norm.pubId, name: norm.name, tag: norm.tag, accent: norm.custom.bodySecondary };
            return;
        }
    }
    cl.lastLoggedOutPreview = null; cl.lastLoggedOutUid = ''; lsRemove(C.LS_LAST_OUT_UID);
}

function syncMenuButtonsLockState(isLoggedIn) {
    ['engageLaunchBtn', 'menuMailBtn', 'menuRanksBtn', 'menuGarageBtn', 'menuSettingsBtn'].forEach(id => {
        const b = document.getElementById(id); if (b) b.disabled = !isLoggedIn;
    });
    const ex = document.getElementById('menuExitBtn'); if (ex) ex.disabled = false;
    const hint = document.getElementById('menuLockedHint'); if (hint) hint.classList.toggle('hidden', isLoggedIn);
}

function refreshQuickLoadoutStrip() {
    const gSet = RS.state.globalSettings;
    const diffObj = DIFFICULTY_PRESETS[gSet.difficulty] || DIFFICULTY_PRESETS.easy;
    setTextCached('menuQuickDiff', diffObj.label);
    const bObj = BIOME_THEMES[RS.state.biomeIdx] || BIOME_THEMES[0];
    const cleanBiome = bObj.label.replace(/^[^\w]+/, '').trim();
    setTextCached('menuQuickBiome', gSet.autoCycleBiomes ? `Auto (${cleanBiome})` : cleanBiome);
    const acc = RS.state.activeAccount;
    const skinId = (acc && acc.custom && acc.custom.nitroSkin) || 'standard';
    const skObj = SEASON_FX_SKINS.find(s => s.id === skinId) || SEASON_FX_SKINS[0];
    setTextCached('menuQuickSkin', skObj.name);
}

function refreshMenuAccountUI() {
    const acc = RS.state.activeAccount, rev = RS.state.revealState, launchBtn = document.getElementById('engageLaunchBtn'), st = cl.seasonStatusCache;
    const activeCard = document.getElementById('menuAccountActiveCard'), prevCard = document.getElementById('menuPrevAccountCard'), authCard = document.getElementById('menuAuthCard');
    syncMenuButtonsLockState(Boolean(acc)); refreshQuickLoadoutStrip();

    if (!acc) {
        activeCard.classList.add('hidden'); authCard.classList.remove('hidden');
        const prevAcc = cl.lastLoggedOutPreview && !cl.revokedCache[cl.lastLoggedOutPreview.pubId] ? cl.lastLoggedOutPreview : null;
        if (prevAcc) {
            prevCard.classList.remove('hidden');
            document.getElementById('prevPilotColorDot').style.background = prevAcc.accent || '#38bdf8';
            document.getElementById('prevPilotName').innerText = prevAcc.name;
            renderRevealButton('prevPilotTagRevealBtn', rev.prevTag, '#••••', `#${prevAcc.tag}`);
            renderRevealButton('prevPilotUidRevealBtn', rev.prevUid, 'UID: •••• •••• •••• •••••', `UID: ${formatUidSpaced(prevAcc.uid)}`);
            document.getElementById('prevCopyUidBtn').classList.toggle('hidden', !rev.prevUid);
        } else prevCard.classList.add('hidden');
        if (launchBtn) launchBtn.innerText = '🔒 SIGN IN TO PLAY';
        setTextCached('menuStatSeasonBest', '0'); setTextCached('menuStatSeasonRank', 'Unranked'); setTextCached('menuStatBestEpoch', 'Ep 1'); setTextCached('menuStatFlashes', '0');
        return;
    }

    activeCard.classList.remove('hidden'); prevCard.classList.add('hidden'); authCard.classList.add('hidden');
    const uidBan = document.getElementById('menuNewUidBanner'); if (uidBan) uidBan.classList.toggle('hidden', !RS.state.ui.showNewUidBanner);
    if (launchBtn) launchBtn.innerText = st.phase === 'GAP' ? '▶ PRACTICE (GAP)' : '▶ PLAY';
    document.getElementById('menuPilotName').innerText = acc.name;
    document.getElementById('menuPilotColorDot').style.background = acc.custom.bodySecondary;
    renderRevealButton('menuPilotTagRevealBtn', rev.menuTag, '#••••', `#${acc.tag}`);
    renderRevealButton('menuPilotUidRevealBtn', rev.menuUid, 'UID: •••• •••• •••• •••••', `UID: ${formatUidSpaced(acc.uid)}`);
    document.getElementById('menuCopyUidBtn').classList.toggle('hidden', !rev.menuUid);

    const rBadge = document.getElementById('menuPilotRoleBadge');
    rBadge.className = acc.isDev ? 'badge badge-cyan mono' : 'badge hidden'; rBadge.innerText = acc.isDev ? 'DEV' : '';

    const activeStats = Boolean(st.phase === 'ACTIVE' && acc.stats.seasonNum === st.seasonNum);
    const curLb = getSeasonLbFor(st.seasonNum);
    const rankIdx = st.phase === 'ACTIVE' ? curLb.findIndex(e => e.pubId === acc.pubId) : -1;
    const sBest = activeStats ? (acc.stats.seasonBest || 0) : 0;
    const sEp = activeStats ? (acc.stats.seasonEpoch || 1) : 1;
    const sFlashes = activeStats ? (acc.stats.seasonFlashes || 0) : 0;
    const sRuns = activeStats ? (acc.stats.seasonRuns || 0) : 0;

    setTextCached('menuStatSeasonBest', sBest.toLocaleString());
    setTextCached('menuStatSeasonRank', st.phase === 'GAP' ? 'Closed' : (rankIdx >= 0 ? `#${rankIdx + 1}` : 'Unranked'));
    setTextCached('menuStatBestEpoch', `Ep ${sEp}`);
    setTextCached('menuStatFlashes', sFlashes.toLocaleString());
    setTextCached('hudPilotCallsign', acc.name.toUpperCase());
    document.getElementById('hudPilotDot').style.background = acc.custom.bodySecondary;

    const profDot = document.getElementById('profColorDot'); if (profDot) profDot.style.background = acc.custom.bodySecondary;
    setTextCached('profNameDisplay', acc.name);
    renderRevealButton('profTagRevealBtn', rev.profTag, 'ID: #••••', `ID: #${acc.tag}`);
    renderRevealButton('profUidRevealBtn', rev.profUid, '•••• •••• •••• •••••', formatUidSpaced(acc.uid));
    document.getElementById('copyUidBtn').classList.toggle('hidden', !rev.profUid);

    const pr = document.getElementById('profRoleDisplay');
    pr.innerText = acc.isDev ? 'DEV' : 'PILOT'; pr.className = acc.isDev ? 'badge badge-cyan mono' : 'badge mono';
    setTextCached('profPubIdDisplay', acc.pubId);
    setTextCached('profCreatedDisplay', new Date(acc.createdAt || Date.now()).toLocaleDateString());
    setTextCached('profRunsDisplay', String(sRuns));
    const owned = SEASON_FX_SKINS.filter(sk => sk.id !== 'standard' && hasNitroSkinUnlocked(acc, sk.id));
    setTextCached('profRewardsDisplay', acc.isDev ? 'Dev Sandbox' : (owned.length ? owned.map(s => s.name).join(', ') : (st.phase === 'GAP' ? 'Locked (Gap)' : 'None')));
    document.getElementById('profDeleteSection').classList.toggle('hidden', Boolean(acc.isDev));
}

async function deleteActiveAccountSelf() {
    const acc = RS.state.activeAccount; if (!acc || acc.isDev) return;
    if (RS.state.ui.colorSyncDebounceTimer) { clearTimeout(RS.state.ui.colorSyncDebounceTimer); RS.state.ui.colorSyncDebounceTimer = null; }
    if (RS.state.ui.settingsSyncDebounceTimer) { clearTimeout(RS.state.ui.settingsSyncDebounceTimer); RS.state.ui.settingsSyncDebounceTimer = null; }
    const ok = await askConfirm({ title: 'Delete Account?', body: `Permanently delete "${acc.name}" and all scores?`, okLabel: 'Delete' });
    if (!ok) return;

    const res = await enqueueWrite(async () => {
        const curS = Math.max(1, Number(cl.seasonStatusCache.seasonNum) || 1);
        const delPatch = {
            [`accounts/${acc.uid}`]: null,
            [`po/${acc.pubId}`]: null,
            [`public/roster/${acc.pubId}`]: null,
            'public/pulse': makePulsePayload('del_acc', acc.pubId, curS)
        };
        new Set([curS, Math.max(1, curS - 1), ...Object.keys(cl.lbSeasonCache).map(Number)]).forEach(sKey => {
            if (sKey > 0) delPatch[`public/leaderboards/season/${sKey}/${acc.pubId}`] = null;
        });
        let r = await fbRootPatch(delPatch);
        if (!r.ok) {
            const r1 = await fbRequest(`/accounts/${acc.uid}`, 'DELETE');
            const subPatch = { ...delPatch }; delete subPatch[`accounts/${acc.uid}`];
            await fbRootPatch(subPatch);
            r = r1;
        }
        return r;
    });
    if (!res.ok) { showToast('Delete failed — check connection.', 'err'); RS.audio.playSfx('hit'); return; }

    delete cl.rosterCache[acc.pubId];
    Object.keys(cl.lbSeasonCache).forEach(k => { cl.lbSeasonCache[k] = (cl.lbSeasonCache[k] || []).filter(e => e.pubId !== acc.pubId); });
    RS.audio.deleteCustomSongByUid(acc.uid);
    removeAccountSettingsLocal(acc.uid);
    removeAccountFxLocal(acc.uid);
    if (cl.lastLoggedOutUid === acc.uid) { cl.lastLoggedOutUid = ''; cl.lastLoggedOutPreview = null; lsRemove(C.LS_LAST_OUT_UID); }
    RS.state.activeAccount = null; RS.state.ui.showNewUidBanner = false; lsRemove(C.LS_ACTIVE_UID); resetAllRevealStates();
    RS.state.globalSettings = sanitizeGlobalSettings(lsGetJson(C.LS_DEVICE_CFG, null), false);
    if (RS.applyGlobalSettingsToRuntime) RS.applyGlobalSettingsToRuntime();
    document.getElementById('pauseSettingsModal').style.display = 'none';
    if (RS.returnToMainMenu) RS.returnToMainMenu();
    showToast(`Deleted "${acc.name}".`, 'ok'); RS.audio.playSfx('pickup');
}

function refreshSeasonUI() {
    cl.seasonStatusCache = computeSeasonStatus();
    const st = cl.seasonStatusCache, cd = formatCountdown(st.remainingMs);
    const pill = document.getElementById('menuSeasonPill'), stTxt = document.getElementById('menuSeasonStatusText'), lbSub = document.getElementById('lbSeasonHeaderSub'), devSsn = document.getElementById('devSeasonStateLabel');
    const lbBan = document.getElementById('lbStatusBanner');
    if (st.phase === 'ACTIVE') {
        if (pill) { pill.className = 'badge badge-amber mono'; pill.innerText = `🏆 S${st.seasonNum} • ${cd}`; }
        if (stTxt) stTxt.innerText = `🏆 SEASON ${st.seasonNum} • ${cd} LEFT`;
        if (lbSub) lbSub.innerText = `Season ${st.seasonNum} LIVE • ${cd} left`;
        if (devSsn) { devSsn.className = 'badge badge-amber mono'; devSsn.innerText = `S${st.seasonNum} • ACTIVE (${cd})`; }
        if (lbBan) {
            lbBan.className = 'lb-status-banner mono';
            lbBan.innerText = `🔥 SEASON ${st.seasonNum} OPEN • 👑 #1 wins Void Prismatic All-In-One + FX • 🏆 Top 5 win ${st.featuredSkin.name} All-In-One + FX`;
        }
    } else {
        if (pill) { pill.className = 'badge badge-sky mono'; pill.innerText = `⏳ GAP • S${st.nextSeasonNum} in ${cd}`; }
        if (stTxt) stTxt.innerText = `⏳ OFF-SEASON (S${st.nextSeasonNum} in ${cd})`;
        if (lbSub) lbSub.innerText = `Season ${st.seasonNum} Final Results • S${st.nextSeasonNum} in ${cd}`;
        if (devSsn) { devSsn.className = 'badge badge-sky mono'; devSsn.innerText = `S${st.seasonNum} • GAP (${cd})`; }
        if (lbBan) {
            lbBan.className = 'lb-status-banner is-closed mono';
            lbBan.innerText = `🔒 LEADERBOARD CLOSED (OFF-SEASON GAP) • Showing Final Season ${st.seasonNum} Standings • S${st.nextSeasonNum} opens in ${cd}`;
        }
    }
    updateTopLeaderBanner();
}

function updateTopLeaderBanner() {
    const st = cl.seasonStatusCache;
    const top = getCurrentSeasonTop1Entry();
    setTextCached('menuTopLeaderPrefix', st.phase === 'GAP' ? `👑 S${st.seasonNum} Champ:` : `👑 S${st.seasonNum} #1:`);
    if (top && top.score > 0) {
        setTextCached('menuTopLeaderName', top.name); setTextCached('menuTopLeaderScore', `(${Number(top.score).toLocaleString()})`);
        setTextCached('hudLeaderMini', `${top.name.split(' ')[0]} (${Number(top.score).toLocaleString()})`);
    } else {
        setTextCached('menuTopLeaderName', 'Unclaimed'); setTextCached('menuTopLeaderScore', '');
        setTextCached('hudLeaderMini', 'Unclaimed');
    }
}

function openLeaderboardModal() {
    if (!RS.state.activeAccount) { showToast('Sign in or create an account first.', 'err'); return; }
    refreshSeasonUI();
    document.getElementById('lbDevManageBtn').classList.toggle('hidden', !RS.state.activeAccount.isDev);
    renderLeaderboardList();
    document.getElementById('leaderboardModal').style.display = 'flex';
    if (RS.syncCursorVisibility) RS.syncCursorVisibility();
}
function closeLeaderboardModal() { document.getElementById('leaderboardModal').style.display = 'none'; if (RS.syncCursorVisibility) RS.syncCursorVisibility(); }
function toggleLbDevManage() {
    if (!RS.state.activeAccount || !RS.state.activeAccount.isDev) return;
    RS.state.ui.lbDevManageMode = !RS.state.ui.lbDevManageMode;
    document.getElementById('lbDevManageBtn').innerText = RS.state.ui.lbDevManageMode ? '✓ Done' : '🛠️ Manage';
    renderLeaderboardList();
}
function renderLeaderboardList() {
    const el = document.getElementById('leaderboardListContainer'); if (!el) return;
    const acc = RS.state.activeAccount, manage = Boolean(acc && acc.isDev && RS.state.ui.lbDevManageMode);
    const st = cl.seasonStatusCache;
    const list = getSeasonLbFor(st.seasonNum);
    if (!list.length) {
        el.innerHTML = st.phase === 'GAP'
            ? `<div class="recessed-well" style="padding:24px;text-align:center;color:var(--text-muted);">🔒 Leaderboard closed during Off-Season Gap.<br><span style="font-size:10.5px;color:var(--text-dim);">No ranked runs were recorded in Season ${st.seasonNum}.</span></div>`
            : `<div class="recessed-well" style="padding:24px;text-align:center;color:var(--text-muted);">🏁 No Season ${st.seasonNum} runs yet. Be the first to claim #1!</div>`;
        return;
    }
    const medals = ['🥇 #1', '🥈 #2', '🥉 #3'];
    el.innerHTML = list.map((e, i) => {
        const isSelf = acc && acc.pubId === e.pubId;
        const cls = ['lb-card', (i === 0 || e.isPrism) ? 'lb-card-prism' : (i < 5 ? 'lb-card-top5' : ''), isSelf ? 'lb-card-self' : ''].join(' ');
        const rewardTag = i === 0 ? '<span class="badge badge-cyan mono" style="font-size:8px;">🌌 VOID #1</span>' : (i < 5 ? '<span class="badge badge-amber mono" style="font-size:8px;">TOP 5</span>' : '');
        const devActions = manage ? `<div class="row-wrap" style="gap:4px;"><button type="button" class="btn btn-xs btn-amber" onclick="devResetSpecificScore('${escapeHtml(e.pubId)}')">Reset</button>${e.pubId === C.CANONICAL_DEV_PUB_ID ? '' : `<button type="button" class="btn btn-xs btn-danger" onclick="deleteAccountByPubId('${escapeHtml(e.pubId)}')">Del</button>`}</div>` : '';
        const pubSub = manage ? ` &bull; ${escapeHtml(e.pubId)}` : '';
        return `<div class="${cls}"><div class="row" style="min-width:0;flex:1 1 180px;"><span class="badge mono" style="color:#fff;min-width:44px;justify-content:center;">${medals[i] || '#' + (i + 1)}</span><div style="min-width:0;flex:1;"><div class="row-wrap" style="gap:5px;"><span style="width:8px;height:8px;border-radius:50%;background:${escapeHtml(e.accent || '#38bdf8')};"></span><strong class="truncate" style="font-size:12px;color:#fff;">${escapeHtml(e.name)}</strong>${e.isDev ? '<span class="badge badge-cyan mono">DEV</span>' : ''}${isSelf ? '<span class="badge badge-emerald mono">YOU</span>' : ''}${rewardTag}</div><div class="mono truncate" style="font-size:9px;color:var(--text-dim);">Ep ${e.epoch || 1}${pubSub}</div></div></div><div class="row-wrap" style="flex-shrink:0;"><span class="mono" style="font-size:14px;font-weight:800;color:#34d399;">${Number(e.score).toLocaleString()}</span>${devActions}</div></div>`;
    }).join('');
}

// =========================================================================
// DEV CONSOLE
// =========================================================================
function showDevFeedback(msg) { const el = document.getElementById('devConsoleFeedback'); if (el) { el.innerText = msg; el.classList.remove('hidden'); } }
function toggleDevGodMode() {
    const acc = RS.state.activeAccount; if (!acc || !acc.isDev) return;
    RS.state.ui.devGodModeActive = !RS.state.ui.devGodModeActive;
    if (RS.state.ui.devGodModeActive) { const g = RS.state.gameState; g.armor = 100; g.nitroFuel = 100; g.empCharge = 100; if (RS.render) RS.render.updateHudDOM(true); }
    if (RS.syncDevUiVisibility) RS.syncDevUiVisibility();
    RS.audio.playSfx('pickup'); showDevFeedback(RS.state.ui.devGodModeActive ? '⚡ God Mode ON' : 'God Mode OFF');
}
function devRefillAllSystems() {
    const acc = RS.state.activeAccount; if (!acc || !acc.isDev) return;
    const g = RS.state.gameState; g.armor = 100; g.nitroFuel = 100; g.empCharge = 100;
    if (RS.render) RS.render.updateHudDOM(true);
    if (RS.spawnFloat) RS.spawnFloat('⚡ MAX ALL SYSTEMS', '#00f5d4', -45);
    RS.audio.playSfx('pickup');
}
function devStartAtCustomEpoch() {
    const acc = RS.state.activeAccount; if (!acc || !acc.isDev) return;
    const inp = document.getElementById('devEpochInput');
    const parsed = parseInt(String((inp && inp.value) || '').replace(/\D+/g, ''), 10);
    const ep = Math.max(1, Math.min(99999, Number.isFinite(parsed) ? parsed : 250));
    if (inp) inp.value = String(ep);
    if (RS.startGameSession) RS.startGameSession(ep);
}

function computeRebuiltSeasonCrown(seasonNum, bumpResetVer = false) {
    const sNum = Math.max(1, Number(seasonNum) || 1);
    const top = getSeasonLbFor(sNum)[0] || null;
    const sc = cl.seasonCrown;
    const nextResetVer = Math.max(1, Number(sc && sc.resetVer) || 1) + (bumpResetVer ? 1 : 0);
    if (!top) {
        return { seasonNum: sNum, champPubId: '', champName: '', champScore: 0, champEpoch: 1, prevChampPubId: '', prevChampName: '', crownedAt: 0, resetVer: nextResetVer };
    }
    const sameSeason = sc && Number(sc.seasonNum) === sNum;
    return {
        seasonNum: sNum,
        champPubId: top.pubId,
        champName: top.name,
        champScore: top.score,
        champEpoch: top.epoch || 1,
        prevChampPubId: (sameSeason && sc.champPubId && sc.champPubId !== top.pubId && cl.rosterCache[sc.champPubId] && !cl.revokedCache[sc.champPubId]) ? sc.champPubId : '',
        prevChampName: (sameSeason && sc.champPubId && sc.champPubId !== top.pubId && cl.rosterCache[sc.champPubId]) ? (sc.champName || '') : '',
        crownedAt: (sameSeason && sc.champPubId === top.pubId && sc.crownedAt) ? sc.crownedAt : (top.ts || Date.now()),
        resetVer: nextResetVer
    };
}

function setSeasonClockTo(targetSeasonNum, targetPhase) {
    const sNum = Math.max(1, Math.floor(targetSeasonNum)), phase = targetPhase === 'GAP' ? 'GAP' : 'ACTIVE', now = Date.now();
    const targetElapsed = (sNum - 1) * C.SEASON_CYCLE_MS + (phase === 'GAP' ? C.SEASON_ACTIVE_MS : 0) + 1500;
    const origin = Number(cl.seasonStateCache.originTs) || C.CANONICAL_SEASON_ORIGIN;
    cl.seasonStateCache.devOffsetMs = (origin + targetElapsed) - now;
    cl.seasonStateCache.anchorSeason = sNum; cl.seasonStateCache.anchorPhase = phase;
    cl.seasonStateCache.phaseChangedAt = now;
    cl.seasonStateCache.seasonVer = Math.max(1, Number(cl.seasonStateCache.seasonVer) || 1) + 1;
}

async function devCommitSeasonClockChange(targetSeasonNum, targetPhase, labelMsg) {
    const acc = RS.state.activeAccount;
    setSeasonClockTo(targetSeasonNum, targetPhase);
    const minKeep = Math.max(1, targetSeasonNum - 1);
    const oldSeasonKeys = Object.keys(cl.lbSeasonCache).map(Number).filter(s => s > 0 && s < minKeep);
    const nextSeaLb = targetPhase === 'ACTIVE' ? getSeasonLbFor(targetSeasonNum) : [];
    const nextCrown = targetPhase === 'ACTIVE'
        ? computeRebuiltSeasonCrown(targetSeasonNum, false)
        : { seasonNum: targetSeasonNum, champPubId: '', champName: '', champScore: 0, champEpoch: 1, prevChampPubId: '', prevChampName: '', crownedAt: 0, resetVer: Math.max(1, Number(cl.seasonCrown.resetVer) || 1) };

    const res = await fbDevAtomicPatch(() => {
        const patch = {
            'public/meta/seasonState': { ...cl.seasonStateCache },
            'public/meta/seasonCrown': nextCrown,
            'public/pulse': makePulsePayload('season', acc.pubId, targetSeasonNum)
        };
        oldSeasonKeys.forEach(sk => { patch[`public/leaderboards/season/${sk}`] = null; });
        Object.values(cl.rosterCache).forEach(r => {
            if (!r || !r.pubId || cl.revokedCache[r.pubId]) return;
            const sEntry = nextSeaLb.find(e => e.pubId === r.pubId);
            patch[`public/roster/${r.pubId}`] = packRosterRaw(r, {
                seasonNum: targetSeasonNum,
                seasonBest: sEntry ? sEntry.score : 0,
                seasonEpoch: sEntry ? (sEntry.epoch || 1) : 1,
                seasonRuns: sEntry ? Math.max(1, Number(r.seasonRuns) || 1) : 0
            });
        });
        return patch;
    });
    if (!res.ok) { showToast('Season update failed.', 'err'); RS.audio.playSfx('hit'); await pullPublicState(false); return; }
    oldSeasonKeys.forEach(sk => delete cl.lbSeasonCache[sk]);
    cl.seasonCrown = nextCrown;
    Object.values(cl.rosterCache).forEach(r => {
        if (r && r.pubId) {
            const sEntry = nextSeaLb.find(e => e.pubId === r.pubId);
            r.seasonNum = targetSeasonNum;
            r.seasonBest = sEntry ? sEntry.score : 0;
            r.seasonEpoch = sEntry ? (sEntry.epoch || 1) : 1;
            r.seasonRuns = sEntry ? Math.max(1, Number(r.seasonRuns) || 1) : 0;
        }
    });
    reconcileActiveAccountWithPublicState(); refreshAllLiveViews(false);
    showDevFeedback(labelMsg); showToast(`🏆 Season ${cl.seasonStatusCache.seasonNum} (${cl.seasonStatusCache.phase})`, 'ok'); RS.audio.playSfx('pickup');
}

async function devStepSeasonPhase(dir) {
    if (!RS.state.activeAccount || !RS.state.activeAccount.isDev) return;
    await pullPublicState(true); cl.seasonStatusCache = computeSeasonStatus();
    const curS = cl.seasonStatusCache.seasonNum, curP = cl.seasonStatusCache.phase;
    let nextS = curS, nextP = curP;
    if (dir >= 0) { if (curP === 'ACTIVE') nextP = 'GAP'; else { nextS = curS + 1; nextP = 'ACTIVE'; } }
    else { if (curS <= 1 && curP === 'ACTIVE') { showToast('Already at Season 1.', 'info'); return; } if (curP === 'GAP') nextP = 'ACTIVE'; else { nextS = Math.max(1, curS - 1); nextP = 'GAP'; } }
    await devCommitSeasonClockChange(nextS, nextP, `${dir >= 0 ? '⏩' : '⏪'} Season ${nextS} (${nextP}) live.`);
}

async function devShiftSeason(delta) {
    if (!RS.state.activeAccount || !RS.state.activeAccount.isDev) return;
    await pullPublicState(true); cl.seasonStatusCache = computeSeasonStatus();
    const curS = cl.seasonStatusCache.seasonNum, curP = cl.seasonStatusCache.phase;
    const targetS = Math.max(1, curS + delta);
    if (delta < 0 && curS <= 1 && curP === 'ACTIVE') { showToast('Already at Season 1.', 'info'); return; }
    await devCommitSeasonClockChange(targetS, 'ACTIVE', `${delta >= 0 ? '⏩' : '⏪'} Season ${targetS} (ACTIVE) live.`);
}

async function devSyncNaturalSeasonRollover() {
    if (!RS.state.activeAccount || !RS.state.activeAccount.isDev) return;
    const st = computeSeasonStatus();
    if (st.seasonNum === Number(cl.seasonStateCache.anchorSeason) && st.phase === cl.seasonStateCache.anchorPhase) return;
    cl.seasonStateCache.anchorSeason = st.seasonNum; cl.seasonStateCache.anchorPhase = st.phase; cl.seasonStateCache.phaseChangedAt = st.phaseStartTs;
    const minKeep = Math.max(1, st.seasonNum - 1);
    const oldKeys = Object.keys(cl.lbSeasonCache).map(Number).filter(s => s > 0 && s < minKeep);
    const curSeaLb = st.phase === 'ACTIVE' ? getSeasonLbFor(st.seasonNum) : [];
    const nextCrown = st.phase === 'ACTIVE'
        ? computeRebuiltSeasonCrown(st.seasonNum, false)
        : { seasonNum: st.seasonNum, champPubId: '', champName: '', champScore: 0, champEpoch: 1, prevChampPubId: '', prevChampName: '', crownedAt: 0, resetVer: Math.max(1, Number(cl.seasonCrown.resetVer) || 1) };

    await fbDevAtomicPatch(() => {
        const patch = { 'public/meta/seasonState': { ...cl.seasonStateCache }, 'public/meta/seasonCrown': nextCrown };
        oldKeys.forEach(sk => { patch[`public/leaderboards/season/${sk}`] = null; });
        Object.values(cl.rosterCache).forEach(r => {
            if (r && r.pubId && !cl.revokedCache[r.pubId]) {
                const sEntry = curSeaLb.find(e => e.pubId === r.pubId);
                patch[`public/roster/${r.pubId}`] = packRosterRaw(r, { seasonNum: st.seasonNum, seasonBest: sEntry ? sEntry.score : 0, seasonEpoch: sEntry ? (sEntry.epoch || 1) : 1, seasonRuns: sEntry ? Math.max(1, Number(r.seasonRuns) || 1) : 0 });
            }
        });
        return patch;
    });
    oldKeys.forEach(sk => delete cl.lbSeasonCache[sk]);
    cl.seasonCrown = nextCrown;
}

async function devResetSeasons() {
    const acc = RS.state.activeAccount; if (!acc || !acc.isDev) return;
    const ok = await askConfirm({ title: 'Reset Seasons to S1?', body: 'Resets timer to Season 1 (Active), wipes all seasonal leaderboards & resets every player\'s seasonal score to 0.', okLabel: 'Reset S1' });
    if (!ok) return;
    const now = Date.now();
    const nextSeasonState = { originTs: now, devOffsetMs: 0, anchorSeason: 1, anchorPhase: 'ACTIVE', phaseChangedAt: now, seasonVer: Math.max(1, Number(cl.seasonStateCache.seasonVer) || 1) + 1, seasonResetVer: Math.max(1, Number(cl.seasonStateCache.seasonResetVer) || 1) + 1 };
    const cleanCrown = { seasonNum: 1, champPubId: '', champName: '', champScore: 0, champEpoch: 1, prevChampPubId: '', prevChampName: '', crownedAt: 0, resetVer: Math.max(1, Number(cl.seasonCrown.resetVer) || 1) + 1 };
    const res = await fbDevAtomicPatch(() => {
        acc.opNonce = Math.max(1, (Number(acc.opNonce) || 1) + 1); acc.joinedSeason = 1; acc.joinedPhase = 'ACTIVE';
        hardResetSeasonalPersonalStats(acc, 1);
        acc.seasonalSkins = []; acc.seasonResetAckVer = nextSeasonState.seasonResetVer;
        if (acc.seen) { acc.seen.live = ''; acc.seen.res = ''; acc.seen.gap = ''; acc.seen.crown = ''; acc.seen.exp = ''; }
        const patch = {
            'public/leaderboards': null,
            'public/meta/seasonState': nextSeasonState,
            'public/meta/seasonCrown': cleanCrown,
            'public/meta/hof': null,
            [`accounts/${acc.uid}`]: packAccount(acc),
            'public/pulse': makePulsePayload('season_reset', acc.pubId, 1)
        };
        Object.values(cl.rosterCache).forEach(r => { if (r && r.pubId && !cl.revokedCache[r.pubId]) patch[`public/roster/${r.pubId}`] = packRosterRaw(r, { seasonNum: 1, seasonBest: 0, seasonEpoch: 1, seasonRuns: 0 }); });
        return patch;
    });
    if (!res.ok) { showToast('Season reset failed.', 'err'); RS.audio.playSfx('hit'); return; }
    cl.seasonStateCache = nextSeasonState; cl.seasonCrown = cleanCrown; cl.lbSeasonCache = {};
    Object.values(cl.rosterCache).forEach(r => { if (r) { r.seasonNum = 1; r.seasonBest = 0; r.seasonEpoch = 1; r.seasonRuns = 0; } });
    refreshAllLiveViews(false); showDevFeedback('↺ Seasons reset to fresh S1 (Active).'); showToast('Seasons reset to S1.', 'ok'); RS.audio.playSfx('pickup');
}

async function devResetSpecificScore(pubId) {
    const acc = RS.state.activeAccount; if (!acc || !acc.isDev || !pubId) return;
    const target = cl.rosterCache[pubId];
    const ok = await askConfirm({ title: 'Reset Score?', body: `Reset seasonal scores for "${target ? target.name : pubId}"?`, okLabel: 'Reset' });
    if (!ok) return;
    const now = Date.now(), curS = cl.seasonStatusCache.seasonNum;
    const prevVer = (cl.resetsCache[pubId] && Number(cl.resetsCache[pubId].ver)) || 0, nextResetObj = { ver: prevVer + 1, ts: now };
    Object.keys(cl.lbSeasonCache).forEach(k => { cl.lbSeasonCache[k] = (cl.lbSeasonCache[k] || []).filter(e => e.pubId !== pubId); });
    const nextCrown = computeRebuiltSeasonCrown(curS, false);
    const res = await fbDevAtomicPatch(() => {
        const patch = {
            [`public/resets/${pubId}`]: nextResetObj,
            'public/meta/seasonCrown': nextCrown,
            'public/pulse': makePulsePayload('reset_score', pubId, curS)
        };
        new Set([curS, Math.max(1, curS - 1), ...Object.keys(cl.lbSeasonCache).map(Number)]).forEach(sKey => {
            if (sKey > 0) patch[`public/leaderboards/season/${sKey}/${pubId}`] = null;
        });
        if (target) patch[`public/roster/${pubId}`] = packRosterRaw(target, { seasonNum: curS, seasonBest: 0, seasonEpoch: 1, seasonRuns: 0 });
        if (pubId === acc.pubId) {
            acc.opNonce = Math.max(1, (Number(acc.opNonce) || 1) + 1);
            hardResetSeasonalPersonalStats(acc, curS);
            acc.resetAckVer = nextResetObj.ver; if (acc.seen) acc.seen.crown = '';
            patch[`accounts/${acc.uid}`] = packAccount(acc);
        }
        return patch;
    });
    if (!res.ok) { showToast('Reset failed.', 'err'); RS.audio.playSfx('hit'); await pullPublicState(false); return; }
    cl.resetsCache[pubId] = nextResetObj; cl.seasonCrown = nextCrown;
    if (target) { target.seasonBest = 0; target.seasonEpoch = 1; target.seasonRuns = 0; }
    refreshAllLiveViews(false); showDevFeedback(`✓ Score reset for ${target ? target.name : pubId}.`); showToast('Score reset.', 'ok'); RS.audio.playSfx('pickup');
}

async function devResetAllScores() {
    const acc = RS.state.activeAccount; if (!acc || !acc.isDev) return;
    const ok = await askConfirm({ title: 'Reset ALL Scores?', body: 'Wipe all seasonal leaderboard scores & crowns?', okLabel: 'Reset All' });
    if (!ok) return;
    const curS = cl.seasonStatusCache.seasonNum;
    const nextGlobalVer = Math.max(1, cl.globalResetVer) + 1;
    const cleanCrown = { seasonNum: curS, champPubId: '', champName: '', champScore: 0, champEpoch: 1, prevChampPubId: '', prevChampName: '', crownedAt: 0, resetVer: Math.max(1, Number(cl.seasonCrown.resetVer) || 1) + 1 };
    const res = await fbDevAtomicPatch(() => {
        acc.opNonce = Math.max(1, (Number(acc.opNonce) || 1) + 1);
        hardResetSeasonalPersonalStats(acc, curS);
        acc.globalResetAckVer = nextGlobalVer; if (acc.seen) acc.seen.crown = '';
        const patch = {
            'public/leaderboards': null, 'public/resets': null,
            'public/meta/seasonCrown': cleanCrown, 'public/meta/hof': null,
            'public/meta/globalResetVer': nextGlobalVer,
            [`accounts/${acc.uid}`]: packAccount(acc),
            'public/pulse': makePulsePayload('reset_all', acc.pubId, curS)
        };
        Object.values(cl.rosterCache).forEach(r => { if (r && r.pubId && !cl.revokedCache[r.pubId]) patch[`public/roster/${r.pubId}`] = packRosterRaw(r, { seasonNum: curS, seasonBest: 0, seasonEpoch: 1, seasonRuns: 0 }); });
        return patch;
    });
    if (!res.ok) { showToast('Reset failed.', 'err'); RS.audio.playSfx('hit'); return; }
    cl.globalResetVer = nextGlobalVer; cl.lbSeasonCache = {}; cl.resetsCache = {}; cl.seasonCrown = cleanCrown;
    Object.values(cl.rosterCache).forEach(r => { if (r) { r.seasonBest = 0; r.seasonEpoch = 1; r.seasonRuns = 0; } });
    refreshAllLiveViews(false); showDevFeedback('✓ All scores wiped.'); showToast('All scores wiped.', 'ok'); RS.audio.playSfx('pickup');
}

async function deleteAccountByPubId(pubId) {
    const acc = RS.state.activeAccount; if (!acc || !acc.isDev || !pubId || pubId === C.CANONICAL_DEV_PUB_ID) return;
    const target = cl.rosterCache[pubId]; if (!target || target.isDev) return;
    const ok = await askConfirm({ title: 'Delete Pilot?', body: `Remove "${target.name}" (${pubId}) and wipe their scores?`, okLabel: 'Delete' });
    if (!ok) return;
    const now = Date.now(), curS = cl.seasonStatusCache.seasonNum;
    delete cl.rosterCache[pubId]; cl.revokedCache[pubId] = { ts: now }; delete cl.resetsCache[pubId];
    Object.keys(cl.lbSeasonCache).forEach(k => { cl.lbSeasonCache[k] = (cl.lbSeasonCache[k] || []).filter(e => e.pubId !== pubId); });
    const nextCrown = computeRebuiltSeasonCrown(curS, false);
    const res = await fbDevAtomicPatch(() => {
        const patch = {
            [`public/revoked/${pubId}`]: { ts: now }, [`public/resets/${pubId}`]: null, [`public/roster/${pubId}`]: null,
            'public/meta/seasonCrown': nextCrown, 'public/pulse': makePulsePayload('del_acc', pubId, curS)
        };
        new Set([curS, Math.max(1, curS - 1), ...Object.keys(cl.lbSeasonCache).map(Number)]).forEach(sKey => {
            if (sKey > 0) patch[`public/leaderboards/season/${sKey}/${pubId}`] = null;
        });
        return patch;
    });
    if (!res.ok) { showToast('Delete failed.', 'err'); RS.audio.playSfx('hit'); await pullPublicState(false); return; }
    cl.seasonCrown = nextCrown; refreshAllLiveViews(false);
    showDevFeedback(`✓ Removed "${target.name}".`); showToast(`Removed "${target.name}".`, 'ok'); RS.audio.playSfx('pickup');
}

async function devDeleteAllNonDevAccounts() {
    const acc = RS.state.activeAccount; if (!acc || !acc.isDev) return;
    const victims = Object.values(cl.rosterCache).filter(r => r && !r.isDev && r.pubId !== C.CANONICAL_DEV_PUB_ID);
    if (!victims.length) { showDevFeedback('No player accounts.'); showToast('No player accounts exist.'); return; }
    const ok = await askConfirm({ title: 'Delete ALL Players?', body: `Remove all ${victims.length} player account(s) & scores?\nDev account is protected.`, okLabel: `Delete ${victims.length}` });
    if (!ok) return;
    const now = Date.now(), curS = cl.seasonStatusCache.seasonNum, victimSet = new Set(victims.map(v => v.pubId));
    victims.forEach(v => { delete cl.rosterCache[v.pubId]; cl.revokedCache[v.pubId] = { ts: now }; delete cl.resetsCache[v.pubId]; });
    Object.keys(cl.lbSeasonCache).forEach(k => { cl.lbSeasonCache[k] = (cl.lbSeasonCache[k] || []).filter(e => !victimSet.has(e.pubId)); });
    const nextCrown = computeRebuiltSeasonCrown(curS, true);
    const res = await fbDevAtomicPatch(() => {
        const patch = { 'public/meta/seasonCrown': nextCrown, 'public/pulse': makePulsePayload('reset_all', acc.pubId, curS) };
        victims.forEach(v => {
            patch[`public/revoked/${v.pubId}`] = { ts: now }; patch[`public/resets/${v.pubId}`] = null;
            patch[`public/roster/${v.pubId}`] = null;
            new Set([curS, Math.max(1, curS - 1), ...Object.keys(cl.lbSeasonCache).map(Number)]).forEach(sKey => {
                if (sKey > 0) patch[`public/leaderboards/season/${sKey}/${v.pubId}`] = null;
            });
        });
        return patch;
    });
    if (!res.ok) { showToast('Bulk delete failed.', 'err'); RS.audio.playSfx('hit'); await pullPublicState(false); return; }
    cl.seasonCrown = nextCrown; refreshAllLiveViews(false);
    showDevFeedback(`✓ Deleted ${victims.length} players.`); showToast(`Deleted ${victims.length} players.`, 'ok'); RS.audio.playSfx('pickup');
}

async function devFactoryPurgeDatabase() {
    const acc = RS.state.activeAccount; if (!acc || !acc.isDev) return;
    const ok = await askConfirm({ title: '☢️ FACTORY PURGE ENTIRE DB?', body: 'Deletes EVERY player account, login mapping, leaderboard, crown record, legacy node, and tombstone from Firebase, and resets Season 1 to a spotless slate.\n\nOnly your Dev account survives (scores reset to 0).', okLabel: '☢️ PURGE ALL' });
    if (!ok) return;
    const now = Date.now();
    const nextGlobalVer = Math.max(1, cl.globalResetVer) + 1;
    const nextSeasonResetVer = Math.max(1, Number(cl.seasonStateCache.seasonResetVer) || 1) + 1;
    const nextCrownResetVer = Math.max(1, Number(cl.seasonCrown.resetVer) || 1) + 1;
    const cleanSeasonState = { originTs: now, devOffsetMs: 0, anchorSeason: 1, anchorPhase: 'ACTIVE', phaseChangedAt: now, seasonVer: 1, seasonResetVer: nextSeasonResetVer };
    const cleanCrown = { seasonNum: 1, champPubId: '', champName: '', champScore: 0, champEpoch: 1, prevChampPubId: '', prevChampName: '', crownedAt: 0, resetVer: nextCrownResetVer };
    const cleanSettings = sanitizeGlobalSettings({ ...getDefaultGlobalSettings(), updatedAt: now }, true);
    const buildCleanDevAccount = () => {
        acc.opNonce = Math.max(1, (Number(acc.opNonce) || 1) + 1); acc.joinedSeason = 1; acc.joinedPhase = 'ACTIVE';
        acc.resetAckVer = 0; acc.globalResetAckVer = nextGlobalVer; acc.seasonResetAckVer = nextSeasonResetVer;
        acc.stats = { seasonNum: 1, seasonBest: 0, seasonEpoch: 1, seasonFlashes: 0, seasonRuns: 0, unlockedEpoch: 251, completedEpoch250: true };
        acc.custom = { ...DEV_DEFAULT_CUST }; acc.settings = cleanSettings; acc.seasonalSkins = []; acc.seen = { live: '', res: '', gap: '', crown: '', exp: '' };
        return packAccount(acc);
    };
    const cleanDevRoster = () => ({ pubId: C.CANONICAL_DEV_PUB_ID, name: C.DEFAULT_DEV_NAME, isDev: true, accent: DEV_DEFAULT_CUST.bodySecondary, createdAt: Number(acc.createdAt) || C.CANONICAL_SEASON_ORIGIN, seasonNum: 1, seasonBest: 0, seasonEpoch: 1, seasonRuns: 0 });

    const res = await fbDevAtomicPatch(() => ({
        'accounts': { [C.CANONICAL_DEV_UID]: buildCleanDevAccount() },
        'po': { [C.CANONICAL_DEV_PUB_ID]: C.CANONICAL_DEV_UID },
        'public/roster': { [C.CANONICAL_DEV_PUB_ID]: cleanDevRoster() },
        'public/leaderboards': null, 'public/revoked': null, 'public/resets': null,
        'public/meta/seasonState': cleanSeasonState, 'public/meta/seasonCrown': cleanCrown, 'public/meta/hof': null,
        'public/meta/globalResetVer': nextGlobalVer, 'public/pulse': makePulsePayload('factory_purge', C.CANONICAL_DEV_PUB_ID, 1)
    }));
    if (!res.ok) { showDevFeedback('⚠️ Publish latest database.rules.json to enable full DB purge!'); showToast('Publish latest Firebase rules first!', 'err'); RS.audio.playSfx('hit'); return; }
    cl.rosterCache = { [C.CANONICAL_DEV_PUB_ID]: cleanDevRoster() };
    cl.lbSeasonCache = {}; cl.revokedCache = {}; cl.resetsCache = {};
    cl.seasonStateCache = cleanSeasonState; cl.seasonCrown = cleanCrown; cl.globalResetVer = nextGlobalVer;
    cl.lastLoggedOutUid = ''; cl.lastLoggedOutPreview = null; lsRemove(C.LS_LAST_OUT_UID);
    cl.knownNotifiedUnreadSigs.clear(); cl.hasInitializedInboxAlerts = false;
    RS.state.globalSettings = cleanSettings;
    saveAccountSettingsLocal(acc.uid, cleanSettings, true);
    lsSet(C.LS_DEVICE_CFG, JSON.stringify(sanitizeGlobalSettings(cleanSettings, false)));
    if (RS.applyGlobalSettingsToRuntime) RS.applyGlobalSettingsToRuntime();
    refreshAllLiveViews(false); if (RS.buildGarageUI) RS.buildGarageUI();
    showDevFeedback('☢️ Full Firebase DB purged cleanly to fresh Season 1.'); showToast('☢️ Database purged cleanly!', 'ok'); RS.audio.playSfx('pickup');
}

function renderDevAccountsList() {
    const el = document.getElementById('devAccountsList'), acc = RS.state.activeAccount;
    if (!el || !acc || !acc.isDev) return;
    const q = ((document.getElementById('devAccSearchInput') || {}).value || '').trim().toLowerCase();
    const st = cl.seasonStatusCache, curSeaLb = getSeasonLbFor(st.seasonNum);
    const all = Object.values(cl.rosterCache).filter(r => r && r.pubId && !cl.revokedCache[r.pubId]);
    const getLiveScore = r => {
        const lbEntry = curSeaLb.find(e => e.pubId === r.pubId);
        return lbEntry ? lbEntry.score : ((st.phase === 'ACTIVE' && r.seasonNum === st.seasonNum) ? (r.seasonBest || 0) : 0);
    };
    all.sort((a, b) => (b.isDev ? 1 : 0) - (a.isDev ? 1 : 0) || getLiveScore(b) - getLiveScore(a));
    setTextCached('devAccCountBadge', String(all.length));
    const filtered = q ? all.filter(a => (a.name || '').toLowerCase().includes(q) || (a.pubId || '').toLowerCase().includes(q)) : all;
    if (!filtered.length) { el.innerHTML = '<div style="padding:8px;text-align:center;color:var(--text-dim);font-size:10px;">No matching pilots.</div>'; return; }
    el.innerHTML = filtered.map(a => {
        const lbEntry = curSeaLb.find(e => e.pubId === a.pubId);
        const sScore = lbEntry ? lbEntry.score : ((st.phase === 'ACTIVE' && a.seasonNum === st.seasonNum) ? (a.seasonBest || 0) : 0);
        const sEp = lbEntry ? (lbEntry.epoch || 1) : ((st.phase === 'ACTIVE' && a.seasonNum === st.seasonNum) ? (a.seasonEpoch || 1) : 1);
        const sRuns = (st.phase === 'ACTIVE' && a.seasonNum === st.seasonNum) ? (a.seasonRuns || 0) : 0;
        return `<div class="recessed-well" style="padding:6px 8px;display:flex;align-items:center;justify-content:space-between;gap:6px;flex-wrap:wrap;"><div style="min-width:0;flex:1;"><div class="row-wrap" style="gap:5px;"><span style="width:7px;height:7px;border-radius:50%;background:${escapeHtml(a.accent || '#38bdf8')};"></span><strong style="font-size:11px;color:#fff;">${escapeHtml(a.name)}</strong>${a.isDev ? '<span class="badge badge-cyan mono" style="font-size:8px;">DEV</span>' : ''}<span class="badge mono" style="font-size:8.5px;">${escapeHtml(a.pubId)}</span><button type="button" class="btn btn-xs" style="padding:1px 5px;font-size:9px;" onclick="copyPubIdDirect('${escapeHtml(a.pubId)}')">📋</button></div><div class="mono" style="font-size:9px;color:var(--text-dim);margin-top:2px;">S${st.seasonNum}: <span style="color:#fcd34d;">${sScore.toLocaleString()}</span> &bull; Ep ${sEp} &bull; Runs: ${sRuns}</div></div><div class="row" style="gap:4px;flex-shrink:0;"><button type="button" class="btn btn-xs btn-amber" onclick="devResetSpecificScore('${escapeHtml(a.pubId)}')">Reset</button>${a.isDev ? '' : `<button type="button" class="btn btn-xs btn-danger" onclick="deleteAccountByPubId('${escapeHtml(a.pubId)}')">Del</button>`}</div></div>`;
    }).join('');
}

RS.cloud = {
    setRealtimeStatusUI, fbRequest, fbRootPatch, fbPlayerAtomicPatch, fbDevAtomicPatch,
    normalizeAccount, packAccount, computeSeasonStatus,
    hasNitroSkinUnlocked, hasFxAnimUnlocked, getQueuedClaimedSkin, getSkinStatusLabel, getFxAnimStatusLabel,
    scheduleAccountSettingsSync, flushAccountSettingsSync,
    reconcileActiveAccountWithPublicState, hydratePublicSnapshot, pullPublicState,
    connectRealtimeStream, disconnectRealtimeStream, forceManualCloudSync, refreshAllLiveViews,
    refreshInboxBadgeUI, switchInboxTab, renderStaticInboxSlots, acknowledgeStaticSlot, markAllInboxRead,
    claimSeasonResultReward, equipRewardFromInbox, openInboxModal, closeInboxModal,
    saveAccountCustomizationAtomic, recordScoreToFirebase,
    copyUidDirect, copyPubIdDirect, copyCurrentAccountUid, copyPrevAccountUid, dismissNewUidBanner,
    resetAllRevealStates, toggleRevealField, showAuthFeedback, switchAuthSubTab,
    createNewPilotAccount, signInWithUid, activateAccountSession, logoutActiveAccount, logoutFromProfile,
    loadLastLoggedOutPreview, refreshQuickLoadoutStrip, refreshMenuAccountUI, deleteActiveAccountSelf,
    refreshSeasonUI, updateTopLeaderBanner,
    openLeaderboardModal, closeLeaderboardModal, toggleLbDevManage, renderLeaderboardList,
    showDevFeedback, toggleDevGodMode, devRefillAllSystems, devStartAtCustomEpoch,
    devStepSeasonPhase, devShiftSeason, devSyncNaturalSeasonRollover, devResetSeasons, devResetSpecificScore,
    devResetAllScores, deleteAccountByPubId, devDeleteAllNonDevAccounts, devFactoryPurgeDatabase, renderDevAccountsList
};
})();
