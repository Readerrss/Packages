(() => {
'use strict';

const RS = window.RS;
const { openSongsIDB, setTextCached, showToast, saveGlobalSettings } = RS.util;

let audioCtx = null, crashNoiseBuf = null, compressorNode = null, masterGain = null, musicBus = null, sfxBus = null;
let engineOsc1 = null, engineOsc2 = null, engineSub = null, engineTurbo = null, engineFilter = null, engineGain = null, engineTurboGain = null, engineLfo = null, engineLfoGain = null;
let musicSchedId = null, synthStep = 0, menuStep = 0, nextGameNoteT = 0, nextMenuNoteT = 0;
const lastSfxTs = {};

const MENU_ARP  = [293.66, 349.23, 440.00, 587.33, 523.25, 440.00, 349.23, 293.66, 261.63, 349.23, 440.00, 523.25, 440.00, 349.23, 329.63, 293.66];
const MENU_BASS = [73.42, 73.42, 87.31, 87.31, 65.41, 65.41, 110.00, 98.00];
const GAME_BASS = [73.42, 73.42, 146.83, 73.42, 87.31, 87.31, 98.00, 110.00, 73.42, 73.42, 146.83, 73.42, 116.54, 116.54, 110.00, 98.00];
const GAME_ARP  = [293.66, 349.23, 440.00, 587.33, 523.25, 440.00, 349.23, 440.00, 293.66, 349.23, 466.16, 587.33, 659.25, 587.33, 440.00, 349.23];

const mitadruAudio = new Audio();
mitadruAudio.preload = 'none'; mitadruAudio.loop = true;
mitadruAudio.addEventListener('error', () => {
    if (RS.state.globalSettings.audio.ostMode === 'mitadru') {
        RS.state.globalSettings.audio.ostMode = 'synth';
        if (RS.syncOstButtonsUI) RS.syncOstButtonsUI();
        saveGlobalSettings();
        showToast('Mitadru.m4a not found — using Cyber-Synth.');
    }
});

const customAudio = new Audio();
customAudio.loop = true;
let customSongObjUrl = null;

function isAppAudible() { return document.visibilityState !== 'hidden' && !document.hidden && !RS.state.ui.isPortalExiting; }
function safeGain(v) { return Number.isFinite(v) ? Math.max(0.0005, Math.min(1.5, v)) : 0.0005; }
function safeFreq(f) { return Number.isFinite(f) ? Math.max(20, Math.min(18000, f)) : 220; }
function bindAutoDisconnect(sourceNode, ...nodes) {
    sourceNode.onended = () => {
        try { sourceNode.disconnect(); } catch (e) {}
        nodes.forEach(n => { try { if (n) n.disconnect(); } catch (e) {} });
    };
}

function resetMusicTimings() { nextGameNoteT = 0; nextMenuNoteT = 0; }

function setMasterVolumeGain(val) {
    if (masterGain && audioCtx && audioCtx.state !== 'closed') {
        const g = Math.max(0.0001, Number.isFinite(val) ? val : 0.95);
        try {
            if (audioCtx.state === 'running') masterGain.gain.setTargetAtTime(g, audioCtx.currentTime, 0.03);
            else masterGain.gain.setValueAtTime(g, audioCtx.currentTime);
        } catch (e) {}
    }
}

function getCrashNoiseBuf(actx) {
    if (crashNoiseBuf && crashNoiseBuf.sampleRate === actx.sampleRate) return crashNoiseBuf;
    const len = Math.floor(actx.sampleRate * 0.65);
    const buf = actx.createBuffer(1, len, actx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.tanh((Math.random() * 2 - 1) * 2.2) * Math.pow(1 - i / len, 0.55);
    crashNoiseBuf = buf;
    return crashNoiseBuf;
}

function ensureAudioEngine() {
    const ui = RS.state.ui, gs = RS.state.globalSettings;
    if (!ui.hasTrustedGesture || ui.isPortalExiting) return null;
    try {
        if (!audioCtx || audioCtx.state === 'closed') {
            const AC = window.AudioContext || window.webkitAudioContext;
            if (!AC) return null;
            audioCtx = new AC();
            crashNoiseBuf = null;

            audioCtx.onstatechange = () => {
                if (!audioCtx) return;
                if ((audioCtx.state === 'suspended' || audioCtx.state === 'interrupted') && isAppAudible() && RS.state.ui.hasTrustedGesture && RS.state.ui.isBootSplashDismissed) {
                    audioCtx.resume().then(() => {
                        if (!audioCtx || audioCtx.state !== 'running') return;
                        setMasterVolumeGain(RS.state.globalSettings.audio.master);
                        nextGameNoteT = audioCtx.currentTime + 0.02;
                        nextMenuNoteT = audioCtx.currentTime + 0.02;
                        tickMusicScheduler();
                    }).catch(() => {});
                }
            };

            compressorNode = audioCtx.createDynamicsCompressor();
            compressorNode.threshold.setValueAtTime(-12, audioCtx.currentTime);
            compressorNode.knee.setValueAtTime(18, audioCtx.currentTime);
            compressorNode.ratio.setValueAtTime(6, audioCtx.currentTime);
            compressorNode.attack.setValueAtTime(0.003, audioCtx.currentTime);
            compressorNode.release.setValueAtTime(0.15, audioCtx.currentTime);

            masterGain = audioCtx.createGain();
            masterGain.gain.setValueAtTime(Math.max(0.0001, gs.audio.master), audioCtx.currentTime);
            musicBus = audioCtx.createGain(); musicBus.gain.setValueAtTime(0.75, audioCtx.currentTime);
            sfxBus = audioCtx.createGain(); sfxBus.gain.setValueAtTime(0.80, audioCtx.currentTime);
            musicBus.connect(compressorNode); sfxBus.connect(compressorNode);
            compressorNode.connect(masterGain); masterGain.connect(audioCtx.destination);

            engineOsc1 = audioCtx.createOscillator(); engineOsc2 = audioCtx.createOscillator();
            engineSub = audioCtx.createOscillator(); engineTurbo = audioCtx.createOscillator();
            engineLfo = audioCtx.createOscillator(); engineFilter = audioCtx.createBiquadFilter();
            engineGain = audioCtx.createGain(); engineTurboGain = audioCtx.createGain(); engineLfoGain = audioCtx.createGain();

            engineOsc1.type = 'sawtooth'; engineOsc2.type = 'sawtooth'; engineSub.type = 'square';
            engineTurbo.type = 'triangle'; engineLfo.type = 'sine';
            const t0 = audioCtx.currentTime;
            engineOsc1.frequency.setValueAtTime(85, t0); engineOsc2.frequency.setValueAtTime(127.5, t0);
            engineSub.frequency.setValueAtTime(42.5, t0); engineTurbo.frequency.setValueAtTime(420, t0);
            engineLfo.frequency.setValueAtTime(28, t0); engineLfoGain.gain.setValueAtTime(14, t0);

            engineLfo.connect(engineLfoGain); engineLfoGain.connect(engineOsc1.frequency); engineLfoGain.connect(engineOsc2.frequency);
            engineFilter.type = 'lowpass'; engineFilter.frequency.setValueAtTime(720, t0); engineFilter.Q.setValueAtTime(2.8, t0);
            engineGain.gain.setValueAtTime(0.0001, t0); engineTurboGain.gain.setValueAtTime(0.0001, t0);

            engineOsc1.connect(engineFilter); engineOsc2.connect(engineFilter); engineSub.connect(engineFilter);
            engineFilter.connect(engineGain); engineGain.connect(sfxBus);
            engineTurbo.connect(engineTurboGain); engineTurboGain.connect(sfxBus);
            engineOsc1.start(t0); engineOsc2.start(t0); engineSub.start(t0); engineTurbo.start(t0); engineLfo.start(t0);
        } else {
            setMasterVolumeGain(gs.audio.master);
        }
        if (isAppAudible() && (audioCtx.state === 'suspended' || audioCtx.state === 'interrupted')) {
            audioCtx.resume().then(() => {
                if (!audioCtx || audioCtx.state !== 'running') return;
                setMasterVolumeGain(RS.state.globalSettings.audio.master);
                nextGameNoteT = audioCtx.currentTime + 0.02;
                nextMenuNoteT = audioCtx.currentTime + 0.02;
                tickMusicScheduler();
            }).catch(() => {});
        }
        return audioCtx;
    } catch (e) { return null; }
}

function disposeAudioEngine() {
    stopMusicScheduler();
    mitadruAudio.pause();
    customAudio.pause();
    updateEqVisuals(false);
    if (!audioCtx) return;
    const oldCtx = audioCtx;
    oldCtx.onstatechange = null;
    const oscs = [engineOsc1, engineOsc2, engineSub, engineTurbo, engineLfo];
    try {
        if (masterGain && oldCtx.state === 'running') {
            masterGain.gain.cancelScheduledValues(oldCtx.currentTime);
            masterGain.gain.setTargetAtTime(0.0001, oldCtx.currentTime, 0.01);
        }
    } catch (e) {}
    oscs.forEach(o => { try { if (o) { o.stop(); o.disconnect(); } } catch (e) {} });
    [engineFilter, engineGain, engineTurboGain, engineLfoGain, musicBus, sfxBus, compressorNode, masterGain].forEach(n => {
        try { if (n) n.disconnect(); } catch (e) {}
    });
    engineOsc1 = engineOsc2 = engineSub = engineTurbo = engineLfo = null;
    engineFilter = engineGain = engineTurboGain = engineLfoGain = null;
    musicBus = sfxBus = compressorNode = masterGain = crashNoiseBuf = null;
    audioCtx = null;
    resetMusicTimings();
    try { if (oldCtx.state !== 'closed') oldCtx.close().catch(() => {}); } catch (e) {}
}

function updateEnginePitch() {
    const gs = RS.state.gameState, aud = RS.state.globalSettings.audio;
    if (!audioCtx || audioCtx.state !== 'running' || !engineGain) return;
    try {
        const now = audioCtx.currentTime, vol = aud.engine;
        if (!gs.running || gs.paused || gs.dying || !isAppAudible() || aud.master <= 0.01 || vol <= 0.01) {
            engineGain.gain.setTargetAtTime(0.0001, now, 0.04);
            engineTurboGain.gain.setTargetAtTime(0.0001, now, 0.04);
            return;
        }
        const r = Math.max(0.75, Math.min(2.4, (Number(gs.speedMps) || 24) / 24));
        const hz = safeFreq(78 * r + (gs.boosting ? 46 : (gs.braking ? -18 : 0)));
        engineOsc1.frequency.setTargetAtTime(hz, now, 0.04);
        engineOsc2.frequency.setTargetAtTime(safeFreq(hz * 1.498), now, 0.04);
        engineSub.frequency.setTargetAtTime(safeFreq(hz * 0.5), now, 0.04);
        engineLfo.frequency.setTargetAtTime(gs.boosting ? 44 : 26 * r, now, 0.05);
        engineFilter.frequency.setTargetAtTime(gs.boosting ? 2400 : (gs.braking ? 480 : 780 * r), now, 0.05);
        engineFilter.Q.setTargetAtTime(gs.boosting ? 4.2 : 2.6, now, 0.05);
        engineGain.gain.setTargetAtTime(safeGain(vol * (gs.boosting ? 0.38 : (gs.braking ? 0.18 : 0.25))), now, 0.05);
        engineTurbo.frequency.setTargetAtTime(safeFreq(gs.boosting ? (560 + r * 220) : (280 + r * 90)), now, 0.06);
        engineTurboGain.gain.setTargetAtTime(safeGain(vol * (gs.boosting ? 0.20 : 0.02)), now, 0.06);
    } catch (e) {}
}

function scheduleMenuNote(t) {
    const aud = RS.state.globalSettings.audio, v = aud.menuMusic;
    if (!audioCtx || audioCtx.state !== 'running' || aud.master <= 0.01 || v <= 0.01) return;
    try {
        const i = menuStep % 16, n = MENU_ARP[i];
        const o1 = audioCtx.createOscillator(), o2 = audioCtx.createOscillator(), g = audioCtx.createGain();
        o1.type = 'triangle'; o2.type = 'sine'; o1.frequency.setValueAtTime(n, t); o2.frequency.setValueAtTime(n * 0.5, t);
        g.gain.setValueAtTime(0.0005, t); g.gain.linearRampToValueAtTime(safeGain(0.22 * v), t + 0.008); g.gain.exponentialRampToValueAtTime(0.0005, t + 0.195);
        o1.connect(g); o2.connect(g); g.connect(musicBus); bindAutoDisconnect(o2, o1, g);
        o1.start(t); o2.start(t); o1.stop(t + 0.205); o2.stop(t + 0.205);
        if (i % 2 === 0) {
            const b = audioCtx.createOscillator(), f = audioCtx.createBiquadFilter(), bg = audioCtx.createGain();
            b.type = 'sawtooth'; b.frequency.setValueAtTime(MENU_BASS[(i >> 1) % MENU_BASS.length], t); f.type = 'lowpass'; f.frequency.setValueAtTime(380, t);
            bg.gain.setValueAtTime(0.0005, t); bg.gain.linearRampToValueAtTime(safeGain(0.18 * v), t + 0.008); bg.gain.exponentialRampToValueAtTime(0.0005, t + 0.205);
            b.connect(f); f.connect(bg); bg.connect(musicBus); bindAutoDisconnect(b, f, bg);
            b.start(t); b.stop(t + 0.215);
        }
        menuStep++;
    } catch (e) {}
}

function scheduleGameNote(t) {
    const aud = RS.state.globalSettings.audio, v = aud.music;
    if (!audioCtx || audioCtx.state !== 'running' || aud.ostMode !== 'synth' || aud.master <= 0.01 || v <= 0.01) return;
    try {
        const i = synthStep % 16;
        if (i % 4 === 0) {
            const k = audioCtx.createOscillator(), kg = audioCtx.createGain();
            k.type = 'sine'; k.frequency.setValueAtTime(146.83, t); k.frequency.exponentialRampToValueAtTime(36.71, t + 0.13);
            kg.gain.setValueAtTime(0.0005, t); kg.gain.linearRampToValueAtTime(safeGain(0.42 * v), t + 0.005); kg.gain.exponentialRampToValueAtTime(0.0005, t + 0.14);
            k.connect(kg); kg.connect(musicBus); bindAutoDisconnect(k, kg);
            k.start(t); k.stop(t + 0.145);
        } else if (i % 4 === 2) {
            const s = audioCtx.createOscillator(), sg = audioCtx.createGain();
            s.type = 'triangle'; s.frequency.setValueAtTime(220, t); s.frequency.exponentialRampToValueAtTime(73.42, t + 0.085);
            sg.gain.setValueAtTime(0.0005, t); sg.gain.linearRampToValueAtTime(safeGain(0.20 * v), t + 0.005); sg.gain.exponentialRampToValueAtTime(0.0005, t + 0.09);
            s.connect(sg); sg.connect(musicBus); bindAutoDisconnect(s, sg);
            s.start(t); s.stop(t + 0.095);
        }
        const b = audioCtx.createOscillator(), bf = audioCtx.createBiquadFilter(), bg = audioCtx.createGain();
        b.type = 'sawtooth'; b.frequency.setValueAtTime(GAME_BASS[i], t); bf.type = 'lowpass'; bf.frequency.setValueAtTime(680, t);
        bg.gain.setValueAtTime(0.0005, t); bg.gain.linearRampToValueAtTime(safeGain(0.28 * v), t + 0.006); bg.gain.exponentialRampToValueAtTime(0.001, t + 0.11);
        b.connect(bf); bf.connect(bg); bg.connect(musicBus); bindAutoDisconnect(b, bf, bg);
        b.start(t); b.stop(t + 0.115);

        const l1 = audioCtx.createOscillator(), l2 = audioCtx.createOscillator(), lg = audioCtx.createGain();
        l1.type = 'sawtooth'; l2.type = 'triangle'; l1.frequency.setValueAtTime(GAME_ARP[i], t); l2.frequency.setValueAtTime(GAME_ARP[i] * 1.004, t);
        lg.gain.setValueAtTime(0.0005, t); lg.gain.linearRampToValueAtTime(safeGain(0.20 * v), t + 0.006); lg.gain.exponentialRampToValueAtTime(0.001, t + 0.13);
        l1.connect(lg); l2.connect(lg); lg.connect(musicBus); bindAutoDisconnect(l2, l1, lg);
        l1.start(t); l2.start(t); l1.stop(t + 0.135); l2.stop(t + 0.135);
        synthStep++;
    } catch (e) {}
}

function tickMusicScheduler() {
    const ui = RS.state.ui, aud = RS.state.globalSettings.audio, gs = RS.state.gameState;
    if (!isAppAudible() || !ui.hasTrustedGesture || !ui.isBootSplashDismissed || aud.master <= 0.01) return;
    if (!audioCtx || audioCtx.state !== 'running') return;
    const now = audioCtx.currentTime;
    if (gs.dying) { nextGameNoteT = 0; nextMenuNoteT = 0; return; }
    if (!gs.running || gs.paused) {
        if (nextMenuNoteT < now - 0.05 || nextMenuNoteT > now + 1.0) nextMenuNoteT = now + 0.02;
        let g = 0; while (nextMenuNoteT < now + 0.22 && g++ < 4) { scheduleMenuNote(nextMenuNoteT); nextMenuNoteT += 0.135; }
        nextGameNoteT = 0;
    } else if (aud.ostMode === 'synth') {
        if (nextGameNoteT < now - 0.05 || nextGameNoteT > now + 1.0) nextGameNoteT = now + 0.02;
        let g = 0; while (nextGameNoteT < now + 0.22 && g++ < 4) { scheduleGameNote(nextGameNoteT); nextGameNoteT += 0.1171875; }
        nextMenuNoteT = 0;
    }
}

function startMusicScheduler() {
    if (musicSchedId || !isAppAudible()) return;
    musicSchedId = setInterval(tickMusicScheduler, 36);
}
function stopMusicScheduler() {
    if (musicSchedId) { clearInterval(musicSchedId); musicSchedId = null; }
}

function syncExternalTracks() {
    const gs = RS.state.gameState, aud = RS.state.globalSettings.audio;
    const play = gs.running && !gs.paused && !gs.dying && isAppAudible();
    const vol = Math.max(0, Math.min(1, aud.master * aud.music));
    mitadruAudio.volume = vol; customAudio.volume = vol;
    if (!play) { mitadruAudio.pause(); customAudio.pause(); return; }
    if (aud.ostMode === 'mitadru') {
        customAudio.pause();
        if (!mitadruAudio.src || mitadruAudio.src === window.location.href) mitadruAudio.src = 'Mitadru.m4a';
        mitadruAudio.play().catch(() => {});
    } else if (aud.ostMode === 'custom') {
        mitadruAudio.pause();
        if (customAudio.src) customAudio.play().catch(() => {});
    } else { mitadruAudio.pause(); customAudio.pause(); }
}

function playSfx(type) {
    const ui = RS.state.ui, aud = RS.state.globalSettings.audio;
    if (aud.master <= 0.01 || !isAppAudible() || !ui.hasTrustedGesture || !ui.isBootSplashDismissed) return;
    const np = performance.now();
    if (lastSfxTs[type] && np - lastSfxTs[type] < 50) return;
    lastSfxTs[type] = np;
    const actx = ensureAudioEngine();
    if (!actx || actx.state !== 'running') return;
    try {
        const now = actx.currentTime, sv = aud.sfx, cv = aud.uiClick;
        if (type === 'uiClick') {
            if (cv <= 0.01) return;
            const o = actx.createOscillator(), g = actx.createGain();
            o.type = 'sine'; o.frequency.setValueAtTime(587.33, now); o.frequency.exponentialRampToValueAtTime(880, now + 0.045);
            g.gain.setValueAtTime(0.0005, now); g.gain.linearRampToValueAtTime(safeGain(0.11 * cv), now + 0.005); g.gain.exponentialRampToValueAtTime(0.0005, now + 0.05);
            o.connect(g); g.connect(sfxBus); bindAutoDisconnect(o, g); o.start(now); o.stop(now + 0.055);
            return;
        }
        if (sv <= 0.01) return;
        if (type === 'steer') {
            const o = actx.createOscillator(), g = actx.createGain();
            o.type = 'sine'; o.frequency.setValueAtTime(349.23, now); o.frequency.exponentialRampToValueAtTime(587.33, now + 0.05);
            g.gain.setValueAtTime(0.0005, now); g.gain.linearRampToValueAtTime(safeGain(0.11 * sv), now + 0.005); g.gain.exponentialRampToValueAtTime(0.0005, now + 0.055);
            o.connect(g); g.connect(sfxBus); bindAutoDisconnect(o, g); o.start(now); o.stop(now + 0.06);
        } else if (type === 'nitro') {
            const r1 = actx.createOscillator(), r2 = actx.createOscillator(), rf = actx.createBiquadFilter(), rg = actx.createGain();
            r1.type = 'sawtooth'; r2.type = 'square'; r1.frequency.setValueAtTime(95, now); r1.frequency.exponentialRampToValueAtTime(240, now + 0.34);
            r2.frequency.setValueAtTime(48, now); r2.frequency.exponentialRampToValueAtTime(120, now + 0.34);
            rf.type = 'lowpass'; rf.frequency.setValueAtTime(450, now); rf.frequency.exponentialRampToValueAtTime(2600, now + 0.28); rf.Q.setValueAtTime(3.5, now);
            rg.gain.setValueAtTime(0.0005, now); rg.gain.linearRampToValueAtTime(safeGain(0.28 * sv), now + 0.015); rg.gain.exponentialRampToValueAtTime(0.0005, now + 0.38);
            r1.connect(rf); r2.connect(rf); rf.connect(rg); rg.connect(sfxBus); bindAutoDisconnect(r2, r1, rf, rg); r1.start(now); r2.start(now); r1.stop(now + 0.39); r2.stop(now + 0.39);
            const sp = actx.createOscillator(), sg = actx.createGain();
            sp.type = 'triangle'; sp.frequency.setValueAtTime(320, now); sp.frequency.exponentialRampToValueAtTime(980, now + 0.32);
            sg.gain.setValueAtTime(0.0005, now); sg.gain.linearRampToValueAtTime(safeGain(0.16 * sv), now + 0.02); sg.gain.exponentialRampToValueAtTime(0.0005, now + 0.35);
            sp.connect(sg); sg.connect(sfxBus); bindAutoDisconnect(sp, sg); sp.start(now); sp.stop(now + 0.36);
        } else if (type === 'entry') {
            // Sci-fi warp portal tear -> touchdown bass slam -> crystalline harmonic lock-in
            const w1 = actx.createOscillator(), w2 = actx.createOscillator(), wf = actx.createBiquadFilter(), wg = actx.createGain();
            w1.type = 'sawtooth'; w2.type = 'triangle';
            w1.frequency.setValueAtTime(70, now); w1.frequency.exponentialRampToValueAtTime(440, now + 0.44); w1.frequency.exponentialRampToValueAtTime(110, now + 0.85);
            w2.frequency.setValueAtTime(140, now); w2.frequency.exponentialRampToValueAtTime(880, now + 0.44); w2.frequency.exponentialRampToValueAtTime(220, now + 0.85);
            wf.type = 'bandpass'; wf.frequency.setValueAtTime(280, now); wf.frequency.exponentialRampToValueAtTime(3200, now + 0.46); wf.frequency.exponentialRampToValueAtTime(620, now + 0.85); wf.Q.setValueAtTime(2.6, now);
            wg.gain.setValueAtTime(0.0005, now); wg.gain.linearRampToValueAtTime(safeGain(0.28 * sv), now + 0.22); wg.gain.exponentialRampToValueAtTime(0.0005, now + 0.90);
            w1.connect(wf); w2.connect(wf); wf.connect(wg); wg.connect(sfxBus); bindAutoDisconnect(w2, w1, wf, wg);
            w1.start(now); w2.start(now); w1.stop(now + 0.92); w2.stop(now + 0.92);

            const subT = now + 0.44;
            const sub = actx.createOscillator(), subG = actx.createGain();
            sub.type = 'sine'; sub.frequency.setValueAtTime(175, subT); sub.frequency.exponentialRampToValueAtTime(38, subT + 0.36);
            subG.gain.setValueAtTime(0.0005, subT); subG.gain.linearRampToValueAtTime(safeGain(0.46 * sv), subT + 0.015); subG.gain.exponentialRampToValueAtTime(0.0005, subT + 0.42);
            sub.connect(subG); subG.connect(sfxBus); bindAutoDisconnect(sub, subG);
            sub.start(subT); sub.stop(subT + 0.44);

            [587.33, 880, 1174.66, 1760].forEach((f, idx) => {
                const st = now + 0.40 + idx * 0.055;
                const o = actx.createOscillator(), g = actx.createGain();
                o.type = 'sine'; o.frequency.setValueAtTime(f, st);
                g.gain.setValueAtTime(0.0005, st); g.gain.linearRampToValueAtTime(safeGain(0.11 * sv), st + 0.012); g.gain.exponentialRampToValueAtTime(0.0005, st + 0.32);
                o.connect(g); g.connect(sfxBus); bindAutoDisconnect(o, g);
                o.start(st); o.stop(st + 0.34);
            });
        } else if (type === 'death') {
            // Core destabilization whine -> cataclysmic plasma blast -> deep power-down rumble
            const buf = getCrashNoiseBuf(actx);
            const pre = actx.createOscillator(), preG = actx.createGain();
            pre.type = 'sawtooth'; pre.frequency.setValueAtTime(320, now); pre.frequency.exponentialRampToValueAtTime(980, now + 0.28); pre.frequency.exponentialRampToValueAtTime(42, now + 0.98);
            preG.gain.setValueAtTime(0.0005, now); preG.gain.linearRampToValueAtTime(safeGain(0.24 * sv), now + 0.25); preG.gain.exponentialRampToValueAtTime(0.0005, now + 1.02);
            pre.connect(preG); preG.connect(sfxBus); bindAutoDisconnect(pre, preG);
            pre.start(now); pre.stop(now + 1.05);

            const blastT = now + 0.26;
            const n1 = actx.createBufferSource(); n1.buffer = buf;
            const f1 = actx.createBiquadFilter(); f1.type = 'lowpass'; f1.frequency.setValueAtTime(3400, blastT); f1.frequency.exponentialRampToValueAtTime(180, blastT + 0.62); f1.Q.setValueAtTime(1.8, blastT);
            const g1 = actx.createGain(); g1.gain.setValueAtTime(safeGain(0.52 * sv), blastT); g1.gain.exponentialRampToValueAtTime(0.0005, blastT + 0.64);
            n1.connect(f1); f1.connect(g1); g1.connect(sfxBus); bindAutoDisconnect(n1, f1, g1);
            n1.start(blastT); n1.stop(blastT + 0.65);

            const sub = actx.createOscillator(), subG = actx.createGain();
            sub.type = 'sine'; sub.frequency.setValueAtTime(140, blastT); sub.frequency.exponentialRampToValueAtTime(24, blastT + 0.72);
            subG.gain.setValueAtTime(safeGain(0.55 * sv), blastT); subG.gain.exponentialRampToValueAtTime(0.0005, blastT + 0.76);
            sub.connect(subG); subG.connect(sfxBus); bindAutoDisconnect(sub, subG);
            sub.start(blastT); sub.stop(blastT + 0.78);
        } else if (type === 'pickup') {
            [587.33, 880, 1174.66].forEach((f, idx) => { const o = actx.createOscillator(), g = actx.createGain(), st = now + idx * 0.035; o.type = 'sine'; o.frequency.setValueAtTime(f, st); g.gain.setValueAtTime(0.0005, st); g.gain.linearRampToValueAtTime(safeGain(0.15 * sv), st + 0.005); g.gain.exponentialRampToValueAtTime(0.0005, st + 0.14); o.connect(g); g.connect(sfxBus); bindAutoDisconnect(o, g); o.start(st); o.stop(st + 0.145); });
        } else if (type === 'phantom') {
            [587.33, 698.46, 880, 1174.66].forEach((f, idx) => { const o = actx.createOscillator(), g = actx.createGain(), st = now + idx * 0.03; o.type = 'triangle'; o.frequency.setValueAtTime(f, st); g.gain.setValueAtTime(0.0005, st); g.gain.linearRampToValueAtTime(safeGain(0.15 * sv), st + 0.005); g.gain.exponentialRampToValueAtTime(0.0005, st + 0.22); o.connect(g); g.connect(sfxBus); bindAutoDisconnect(o, g); o.start(st); o.stop(st + 0.225); });
        } else if (type === 'emp') {
            const o1 = actx.createOscillator(), o2 = actx.createOscillator(), g = actx.createGain();
            o1.type = 'sawtooth'; o2.type = 'triangle'; o1.frequency.setValueAtTime(880, now); o1.frequency.exponentialRampToValueAtTime(73.42, now + 0.52);
            o2.frequency.setValueAtTime(1174.66, now); o2.frequency.exponentialRampToValueAtTime(146.83, now + 0.52);
            g.gain.setValueAtTime(0.0005, now); g.gain.linearRampToValueAtTime(safeGain(0.20 * sv), now + 0.008); g.gain.exponentialRampToValueAtTime(0.0005, now + 0.55);
            o1.connect(g); o2.connect(g); g.connect(sfxBus); bindAutoDisconnect(o2, o1, g); o1.start(now); o2.start(now); o1.stop(now + 0.56); o2.stop(now + 0.56);
        } else if (type === 'siren250') {
            for (let c = 0; c < 6; c++) { const st = now + c * 0.5, o = actx.createOscillator(), g = actx.createGain(); o.type = 'triangle'; o.frequency.setValueAtTime(440, st); o.frequency.linearRampToValueAtTime(880, st + 0.25); o.frequency.linearRampToValueAtTime(440, st + 0.48); g.gain.setValueAtTime(0.0005, st); g.gain.linearRampToValueAtTime(safeGain(0.20 * sv), st + 0.01); g.gain.exponentialRampToValueAtTime(0.0005, st + 0.49); o.connect(g); g.connect(sfxBus); bindAutoDisconnect(o, g); o.start(st); o.stop(st + 0.495); }
        } else if (type === 'hit') {
            const buf = getCrashNoiseBuf(actx);
            const n1 = actx.createBufferSource(); n1.buffer = buf;
            const f1 = actx.createBiquadFilter(); f1.type = 'bandpass'; f1.frequency.setValueAtTime(1850, now); f1.frequency.exponentialRampToValueAtTime(320, now + 0.32); f1.Q.setValueAtTime(1.4, now);
            const g1 = actx.createGain(); g1.gain.setValueAtTime(safeGain(0.46 * sv), now); g1.gain.exponentialRampToValueAtTime(0.0005, now + 0.34);
            n1.connect(f1); f1.connect(g1); g1.connect(sfxBus); bindAutoDisconnect(n1, f1, g1); n1.start(now); n1.stop(now + 0.35);

            const n2 = actx.createBufferSource(); n2.buffer = buf;
            const f2 = actx.createBiquadFilter(); f2.type = 'highpass'; f2.frequency.setValueAtTime(3200, now);
            const g2 = actx.createGain(); g2.gain.setValueAtTime(safeGain(0.26 * sv), now); g2.gain.exponentialRampToValueAtTime(0.0005, now + 0.11);
            n2.connect(f2); f2.connect(g2); g2.connect(sfxBus); bindAutoDisconnect(n2, f2, g2); n2.start(now); n2.stop(now + 0.12);

            const p = actx.createOscillator(), pg = actx.createGain();
            p.type = 'sine'; p.frequency.setValueAtTime(165, now); p.frequency.exponentialRampToValueAtTime(28, now + 0.26);
            pg.gain.setValueAtTime(safeGain(0.50 * sv), now); pg.gain.exponentialRampToValueAtTime(0.0005, now + 0.28);
            p.connect(pg); pg.connect(sfxBus); bindAutoDisconnect(p, pg); p.start(now); p.stop(now + 0.29);
        }
    } catch (e) {}
}

function silenceAllAudio() {
    stopMusicScheduler();
    mitadruAudio.pause(); customAudio.pause();
    if (audioCtx && audioCtx.state === 'running') audioCtx.suspend().catch(() => {});
    updateEqVisuals(false);
}
function resumeAudioForeground() {
    const ui = RS.state.ui, gs = RS.state.gameState;
    if (!isAppAudible() || !ui.isBootSplashDismissed) return;
    if (ui.hasTrustedGesture) ensureAudioEngine();
    startMusicScheduler();
    syncExternalTracks(); updateEnginePitch(); updateEqVisuals(gs.running && !gs.paused && !gs.dying);
}
function updateEqVisuals(playing) {
    const aud = RS.state.globalSettings.audio;
    const on = playing && aud.master > 0.01 && aud.music > 0.01;
    document.querySelectorAll('.eq-bar').forEach(b => b.classList.toggle('eq-paused', !on));
}
function unlockAudioFromUserGesture(e) {
    const ui = RS.state.ui;
    if (e && e.isTrusted) {
        ui.hasTrustedGesture = true;
        if (ui.isBootSplashDismissed && !ui.isPortalExiting) {
            const actx = ensureAudioEngine();
            startMusicScheduler();
            if (actx && actx.state === 'running') tickMusicScheduler();
        }
    }
}
['click', 'touchend', 'keydown'].forEach(evt => window.addEventListener(evt, unlockAudioFromUserGesture, { capture: true, passive: true }));

function hasCustomSongLoaded() { return Boolean(customSongObjUrl); }
function revokeCustomSongUrl() { if (customSongObjUrl) { URL.revokeObjectURL(customSongObjUrl); customSongObjUrl = null; } }

async function handleCustomSongUpload(files) {
    const acc = RS.state.activeAccount;
    if (!acc || !files || !files[0]) return;
    const f = files[0], inp = document.getElementById('customSongFileInput');
    if (inp) inp.value = '';
    if (f.size > 20 * 1024 * 1024) { setTextCached('customSongStatusText', '✕ Exceeds 20 MB'); showToast('Track exceeds 20 MB limit.', 'err'); playSfx('hit'); return; }
    try {
        const arrayBuf = await f.arrayBuffer();
        const db = await openSongsIDB();
        await new Promise((res, rej) => {
            const tx = db.transaction('songs', 'readwrite');
            tx.objectStore('songs').put({
                uid: acc.uid, pilotName: acc.name,
                fileName: f.name, sizeBytes: f.size, mimeType: f.type || 'audio/mpeg', buffer: arrayBuf, ts: Date.now()
            });
            tx.oncomplete = () => res(); tx.onerror = () => rej(tx.error);
        });
        await loadCustomSongForActiveAccount();
        if (RS.selectOstMode) RS.selectOstMode('custom');
        showToast(`Loaded: ${f.name}`, 'ok'); playSfx('pickup');
    } catch (e) { setTextCached('customSongStatusText', '✕ Upload failed'); showToast('Track upload failed.', 'err'); }
}

async function loadCustomSongForActiveAccount() {
    const acc = RS.state.activeAccount;
    const stEl = document.getElementById('customSongStatusText'), subEl = document.getElementById('customOstBtnSub'), rmBtn = document.getElementById('removeMyCustomSongBtn');
    revokeCustomSongUrl();
    if (!acc) {
        customAudio.pause(); customAudio.removeAttribute('src');
        if (stEl) stEl.innerText = 'Custom Track (≤ 20 MB)'; if (subEl) subEl.innerText = 'None'; if (rmBtn) rmBtn.classList.add('hidden');
        return;
    }
    try {
        const db = await openSongsIDB();
        const rec = await new Promise(res => { const req = db.transaction('songs', 'readonly').objectStore('songs').get(acc.uid); req.onsuccess = () => res(req.result || null); req.onerror = () => res(null); });
        if (!RS.state.activeAccount || RS.state.activeAccount.uid !== acc.uid) return;
        if (rec && rec.buffer) {
            customSongObjUrl = URL.createObjectURL(new Blob([rec.buffer], { type: rec.mimeType || 'audio/mpeg' }));
            customAudio.src = customSongObjUrl; customAudio.loop = true;
            if (stEl) stEl.innerText = `✓ ${rec.fileName} (${(rec.sizeBytes / 1048576).toFixed(1)} MB)`;
            if (subEl) subEl.innerText = rec.fileName; if (rmBtn) rmBtn.classList.remove('hidden');
            if (RS.syncOstButtonsUI) RS.syncOstButtonsUI();
            syncExternalTracks();
        } else {
            customAudio.pause(); customAudio.removeAttribute('src');
            if (stEl) stEl.innerText = 'Custom Track (≤ 20 MB)'; if (subEl) subEl.innerText = 'None'; if (rmBtn) rmBtn.classList.add('hidden');
            if (RS.state.globalSettings.audio.ostMode === 'custom') {
                RS.state.globalSettings.audio.ostMode = 'synth';
                if (RS.syncOstButtonsUI) RS.syncOstButtonsUI();
                syncExternalTracks();
            }
        }
    } catch (e) {}
}

async function clearAllLocalSongsStore() {
    revokeCustomSongUrl();
    customAudio.pause(); customAudio.removeAttribute('src');
    try {
        const db = await openSongsIDB();
        await new Promise(res => { const tx = db.transaction('songs', 'readwrite'); tx.objectStore('songs').clear(); tx.oncomplete = () => res(); tx.onerror = () => res(); });
    } catch (e) {}
    const stEl = document.getElementById('customSongStatusText'), subEl = document.getElementById('customOstBtnSub'), rmBtn = document.getElementById('removeMyCustomSongBtn');
    if (stEl) stEl.innerText = 'Custom Track (≤ 20 MB)'; if (subEl) subEl.innerText = 'None'; if (rmBtn) rmBtn.classList.add('hidden');
    if (RS.state.globalSettings.audio.ostMode === 'custom' && RS.selectOstMode) RS.selectOstMode('synth');
}

async function removeCurrentPilotCustomSong() { if (RS.state.activeAccount) { await deleteCustomSongByUid(RS.state.activeAccount.uid); showToast('Custom track removed.'); playSfx('uiClick'); } }
async function deleteCustomSongByUid(uid) {
    if (!uid) return;
    try {
        const db = await openSongsIDB();
        await new Promise(res => { const tx = db.transaction('songs', 'readwrite'); tx.objectStore('songs').delete(uid); tx.oncomplete = () => res(); tx.onerror = () => res(); });
    } catch (e) {}
    if (RS.state.activeAccount && RS.state.activeAccount.uid === uid) await loadCustomSongForActiveAccount();
}

RS.audio = {
    ensureAudioEngine, disposeAudioEngine, setMasterVolumeGain, resetMusicTimings,
    updateEnginePitch, tickMusicScheduler, startMusicScheduler, stopMusicScheduler,
    syncExternalTracks, playSfx, silenceAllAudio, resumeAudioForeground, updateEqVisuals,
    hasCustomSongLoaded, revokeCustomSongUrl,
    handleCustomSongUpload, loadCustomSongForActiveAccount, clearAllLocalSongsStore,
    removeCurrentPilotCustomSong, deleteCustomSongByUid
};
})();
