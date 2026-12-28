(() => {
  const OM = (window.OM = window.OM || {});

  const WASM_PONYFILL_URL = 'https://cdn.jsdelivr.net/npm/barcode-detector@3.1.0/dist/es/ponyfill.min.js';
  const WASM_INIT_TIMEOUT_MS = 15000;
  const DEFAULT_FORMATS = ['ean_13', 'ean_8', 'upc_a', 'upc_e'];
  const EXTRA_FORMATS = ['code_128', 'code_39', 'qr_code'];
  const MIN_DECODE_INTERVAL_MS = 67; // ~15 fps
  const CROP_WIDTH_RATIO = 0.86;
  const CROP_HEIGHT_RATIO = 0.4;
  const MAX_CROP_WIDTH_PX = 1280;
  const COOLDOWN_MS = 2500;
  const REQUIRED_ABSENT_FRAMES = 3;
  const EAN8_CONSENSUS_WINDOW_MS = 900;
  const HINT_DELAY_MS = 4500;
  const HINT_MESSAGE = 'Éloigne légèrement ou incline pour éviter les reflets';

  const NON_RGB_REGEX = /\b(ir|infrared|depth|virtual)\b/i;
  const FRONT_LENS_REGEX = /\b(front|user|selfie|avant|facetime|true\s*depth)\b/i;
  const REAR_LENS_REGEX = /\b(back|rear|environment|arri[eè]re|traseira|trasera|main)\b/i;
  const SECONDARY_REAR_REGEX = /(ultra|wide|0\.5|macro|\btele(photo)?\b|\bvirtual\b)/i;

  let qrInstance = null;
  let videoEl = null;
  let activeStream = null;
  let activeTrack = null;
  let activeDetector = null;
  let activeEngine = null; // 'native' | 'wasm' | 'html5-qrcode' | null
  let activeContainer = null;
  let runningElementId = null;

  let cropCanvas = null;
  let cropCtx = null;
  let rafId = null;
  let lastDecodeAttemptAt = 0;
  let isDetectingFrame = false;

  let scanPaused = false;
  let scanSessionToken = 0;

  let lastCode = '';
  let lastScanAt = 0;
  let framesWithoutLastCode = REQUIRED_ABSENT_FRAMES;
  let ean8Candidate = null; // { code, firstAt, count }

  let hintTimer = null;
  let hintEmitted = false;

  let currentOnDecode = null;
  let currentOnError = null;
  let currentOptions = {};

  let availableRearCameras = [];
  let currentCapabilities = createEmptyCapabilities();

  let wasmModulePromise = null;

  function createEmptyCapabilities() {
    return {
      engine: null,
      torchSupported: false,
      torchOn: false,
      zoomSupported: false,
      zoomMin: 1,
      zoomMax: 1,
      zoomCurrent: 1,
      canSwitchCamera: false,
      activeCameraId: '',
      activeCameraLabel: '',
    };
  }

  function normalizeCode(rawCode) {
    if (OM.utils && typeof OM.utils.normalizeBarcode === 'function') {
      return OM.utils.normalizeBarcode(rawCode);
    }
    if (rawCode === null || rawCode === undefined) return null;
    const cleaned = String(rawCode).replace(/\s+/g, '').trim();
    return cleaned.length > 0 ? cleaned : null;
  }

  function getRequestedFormats(allowExtraFormats) {
    return allowExtraFormats ? DEFAULT_FORMATS.concat(EXTRA_FORMATS) : DEFAULT_FORMATS.slice();
  }

  function withTimeout(promise, timeoutMs, label) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        reject(new Error(label || 'timeout'));
      }, timeoutMs);
      promise.then(
        (value) => {
          clearTimeout(timer);
          resolve(value);
        },
        (err) => {
          clearTimeout(timer);
          reject(err);
        }
      );
    });
  }

  function emitCapabilities() {
    const fn = currentOptions && currentOptions.onCapabilitiesChange;
    if (typeof fn === 'function') {
      try {
        fn(getCapabilities());
      } catch {
        // Ignore UI callback errors
      }
    }
  }

  function getCapabilities() {
    return Object.assign({}, currentCapabilities);
  }

  function clearHintTimer() {
    if (hintTimer !== null) {
      clearTimeout(hintTimer);
      hintTimer = null;
    }
  }

  function startHintTimer() {
    clearHintTimer();
    const onHint = currentOptions && currentOptions.onHint;
    if (typeof onHint !== 'function' || hintEmitted || scanPaused || !isScannerRunning()) {
      return;
    }
    hintTimer = setTimeout(() => {
      hintTimer = null;
      if (scanPaused || hintEmitted || !isScannerRunning()) return;
      hintEmitted = true;
      try {
        onHint(HINT_MESSAGE);
      } catch {
        // Ignore UI callback errors
      }
    }, HINT_DELAY_MS);
  }

  function resetCycleHint() {
    hintEmitted = false;
    startHintTimer();
  }

  function checkCameraAvailability() {
    if (!window.isSecureContext) {
      return {
        ok: false,
        reason:
          "La caméra sur smartphone nécessite une adresse HTTPS (ou localhost sur PC). Tu peux saisir le code-barres à la main ci-dessous ou héberger l'appli gratuitement en HTTPS.",
      };
    }
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      return {
        ok: false,
        reason: "Ce navigateur ne permet pas d'accéder à la caméra. Utilise la saisie manuelle du code-barres.",
      };
    }
    return { ok: true };
  }

  async function getNativeBarcodeDetectorClass() {
    if (
      typeof window.BarcodeDetector !== 'function' ||
      typeof window.BarcodeDetector.getSupportedFormats !== 'function'
    ) {
      return null;
    }
    try {
      const supported = await window.BarcodeDetector.getSupportedFormats();
      if (Array.isArray(supported) && supported.includes('ean_13')) {
        return { DetectorClass: window.BarcodeDetector, supportedFormats: supported };
      }
    } catch {
      // Native API unavailable or broken on this browser
    }
    return null;
  }

  async function loadWasmBarcodeDetectorClass() {
    if (!wasmModulePromise) {
      wasmModulePromise = (async () => {
        const mod = await withTimeout(import(WASM_PONYFILL_URL), WASM_INIT_TIMEOUT_MS, 'wasm-import-timeout');
        const DetectorClass = mod && (mod.BarcodeDetector || (mod.default && mod.default.BarcodeDetector));
        if (typeof DetectorClass !== 'function') {
          throw new Error('barcode-detector-ponyfill-missing');
        }

        const wasmVersion =
          typeof mod.ZXING_WASM_VERSION === 'string' && mod.ZXING_WASM_VERSION ? mod.ZXING_WASM_VERSION : '';

        if (typeof mod.prepareZXingModule === 'function') {
          const prepareResult = mod.prepareZXingModule({
            overrides: {
              locateFile: (path, prefix) => {
                if (typeof path === 'string' && path.endsWith('.wasm') && wasmVersion) {
                  return `https://cdn.jsdelivr.net/npm/zxing-wasm@${wasmVersion}/dist/reader/${path}`;
                }
                return (prefix || '') + path;
              },
            },
            fireImmediately: true,
          });
          if (prepareResult && typeof prepareResult.then === 'function') {
            await withTimeout(prepareResult, WASM_INIT_TIMEOUT_MS, 'wasm-init-timeout');
          }
        }

        let supportedFormats = DEFAULT_FORMATS.concat(EXTRA_FORMATS);
        if (typeof DetectorClass.getSupportedFormats === 'function') {
          try {
            const fmts = await DetectorClass.getSupportedFormats();
            if (Array.isArray(fmts) && fmts.length > 0) {
              supportedFormats = fmts;
            }
          } catch {
            // Keep default list
          }
        }

        return { DetectorClass, supportedFormats };
      })().catch((err) => {
        // Allow retry on subsequent scan sessions (e.g. once back online)
        wasmModulePromise = null;
        throw err;
      });
    }
    return wasmModulePromise;
  }

  function buildDetectorInstance(entry, allowExtraFormats) {
    const requested = getRequestedFormats(allowExtraFormats);
    const supportedSet = new Set(entry.supportedFormats || []);
    const filtered = supportedSet.size > 0 ? requested.filter((f) => supportedSet.has(f)) : requested;
    const formats = filtered.length > 0 ? filtered : requested;
    return new entry.DetectorClass({ formats });
  }

  async function resolveBestDetector(allowExtraFormats) {
    const nativeEntry = await getNativeBarcodeDetectorClass();
    if (nativeEntry) {
      try {
        return {
          engine: 'native',
          detector: buildDetectorInstance(nativeEntry, allowExtraFormats),
        };
      } catch {
        // Fall through to WASM
      }
    }

    try {
      const wasmEntry = await loadWasmBarcodeDetectorClass();
      if (wasmEntry) {
        return {
          engine: 'wasm',
          detector: buildDetectorInstance(wasmEntry, allowExtraFormats),
        };
      }
    } catch {
      // Fall through to Html5Qrcode
    }

    return null;
  }

  async function openCameraStream(preferredCameraId) {
    const constraints = preferredCameraId
      ? {
          video: {
            deviceId: { exact: preferredCameraId },
            width: { ideal: 1920 },
            height: { ideal: 1080 },
            frameRate: { ideal: 30 },
          },
          audio: false,
        }
      : {
          video: {
            facingMode: { ideal: 'environment' },
            width: { ideal: 1920 },
            height: { ideal: 1080 },
            frameRate: { ideal: 30 },
          },
          audio: false,
        };

    try {
      return await navigator.mediaDevices.getUserMedia(constraints);
    } catch (err) {
      const name = (err && err.name) || '';
      const msg = String((err && err.message) || err || '');
      const isOverconstrained =
        name === 'OverconstrainedError' ||
        /Overconstrained/i.test(msg) ||
        (Boolean(preferredCameraId) && (name === 'NotFoundError' || /Requested device not found/i.test(msg)));
      if (!isOverconstrained) throw err;
      return navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'environment' },
        audio: false,
      });
    }
  }

  async function refreshRearCameraList() {
    if (!navigator.mediaDevices || typeof navigator.mediaDevices.enumerateDevices !== 'function') {
      availableRearCameras = [];
      return availableRearCameras;
    }
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      const videoInputs = (Array.isArray(devices) ? devices : []).filter((d) => d && d.kind === 'videoinput');
      const rgb = videoInputs.filter((d) => !NON_RGB_REGEX.test(d.label || ''));
      const pool = rgb.length > 0 ? rgb : videoInputs;

      const rearTagged = pool.filter((d) => {
        const label = d.label || '';
        return REAR_LENS_REGEX.test(label) && !FRONT_LENS_REGEX.test(label);
      });

      let candidates = rearTagged;
      if (candidates.length === 0) {
        const nonFront = pool.filter((d) => !FRONT_LENS_REGEX.test(d.label || ''));
        candidates = nonFront.length > 0 ? nonFront : pool;
      }

      // Sort main rear sensors before ultra/wide/0.5/macro/tele/virtual lenses
      candidates = candidates.slice().sort((a, b) => {
        const aSec = SECONDARY_REAR_REGEX.test(a.label || '') ? 1 : 0;
        const bSec = SECONDARY_REAR_REGEX.test(b.label || '') ? 1 : 0;
        return aSec - bSec;
      });

      availableRearCameras = candidates.filter((d) => Boolean(d.deviceId));
    } catch {
      availableRearCameras = [];
    }
    return availableRearCameras;
  }

  function findMainCameraOverride(track) {
    if (!track || availableRearCameras.length < 2) return null;
    let settings = {};
    try {
      settings = typeof track.getSettings === 'function' ? track.getSettings() || {} : {};
    } catch {
      settings = {};
    }
    const activeId = settings.deviceId || '';
    const activeDev = availableRearCameras.find((d) => d.deviceId === activeId);
    const activeLabel = (activeDev && activeDev.label) || track.label || '';
    if (!SECONDARY_REAR_REGEX.test(activeLabel)) {
      return null;
    }
    const mainCam = availableRearCameras.find((d) => !SECONDARY_REAR_REGEX.test(d.label || ''));
    if (mainCam && mainCam.deviceId && mainCam.deviceId !== activeId) {
      return mainCam.deviceId;
    }
    return null;
  }

  async function inspectAndConfigureTrack(track, engine) {
    activeTrack = track || null;
    let caps = {};
    let settings = {};

    if (track) {
      try {
        caps = typeof track.getCapabilities === 'function' ? track.getCapabilities() || {} : {};
      } catch {
        caps = {};
      }
      try {
        settings = typeof track.getSettings === 'function' ? track.getSettings() || {} : {};
      } catch {
        settings = {};
      }

      if (Array.isArray(caps.focusMode) && caps.focusMode.includes('continuous')) {
        try {
          await track.applyConstraints({ advanced: [{ focusMode: 'continuous' }] });
        } catch {
          // Some Android drivers expose focusMode but reject continuous constraint
        }
      }
    }

    const torchSupported = Boolean(caps.torch);
    const zoomSupported = Boolean(
      caps.zoom && typeof caps.zoom.min === 'number' && typeof caps.zoom.max === 'number' && caps.zoom.max > caps.zoom.min
    );
    const zoomMin = zoomSupported ? Number(caps.zoom.min) : 1;
    const zoomMax = zoomSupported ? Number(caps.zoom.max) : 1;
    const rawZoom = zoomSupported && typeof settings.zoom === 'number' ? settings.zoom : zoomMin;
    const zoomCurrent = zoomSupported ? Math.min(zoomMax, Math.max(zoomMin, rawZoom)) : 1;

    const activeCameraId = settings.deviceId || (availableRearCameras[0] && availableRearCameras[0].deviceId) || '';
    const matchedDevice = availableRearCameras.find((d) => d.deviceId === activeCameraId);
    const activeCameraLabel = (matchedDevice && matchedDevice.label) || (track && track.label) || '';

    currentCapabilities = {
      engine: engine || activeEngine,
      torchSupported,
      torchOn: Boolean(torchSupported && settings.torch),
      zoomSupported,
      zoomMin,
      zoomMax,
      zoomCurrent,
      canSwitchCamera: availableRearCameras.length > 1,
      activeCameraId,
      activeCameraLabel,
    };
    emitCapabilities();
  }

  function ensureCropCanvas(targetWidth, targetHeight) {
    if (!cropCanvas) {
      cropCanvas = document.createElement('canvas');
      cropCtx = cropCanvas.getContext('2d', { alpha: false });
    }
    if (cropCanvas.width !== targetWidth) cropCanvas.width = targetWidth;
    if (cropCanvas.height !== targetHeight) cropCanvas.height = targetHeight;
    return cropCanvas;
  }

  function isGs1ChecksumValid(code, detectedFormat) {
    if (detectedFormat === 'upc_e') return true;
    const validator = OM.utils && OM.utils.validateGs1Checksum;
    if (typeof validator !== 'function') return true;
    try {
      const result = validator(code);
      if (result && typeof result.valid === 'boolean') {
        return result.valid;
      }
    } catch {
      // Do not block scan on unexpected validator error
    }
    return true;
  }

  function isEan8Candidate(code, detectedFormat) {
    if (!/^\d{8}$/.test(code)) return false;
    if (detectedFormat === 'upc_e') return false;
    return true;
  }

  function processDecodedFrame(detections) {
    const now = Date.now();
    const validCandidates = [];

    if (Array.isArray(detections) && detections.length > 0) {
      for (const item of detections) {
        const raw = typeof item === 'string' ? item : item && item.rawValue;
        const fmt = typeof item === 'object' && item && item.format ? String(item.format).toLowerCase() : '';
        const code = normalizeCode(raw);
        if (!code) continue;
        if (!isGs1ChecksumValid(code, fmt)) continue;
        validCandidates.push({ code, format: fmt });
      }
    }

    if (lastCode) {
      const stillVisible = validCandidates.some((c) => c.code === lastCode);
      if (stillVisible) {
        framesWithoutLastCode = 0;
      } else {
        framesWithoutLastCode += 1;
      }
    }

    if (validCandidates.length === 0) {
      if (ean8Candidate && now - ean8Candidate.firstAt > EAN8_CONSENSUS_WINDOW_MS) {
        ean8Candidate = null;
      }
      return;
    }

    for (const candidate of validCandidates) {
      const { code, format } = candidate;

      // Smart anti-double-scan: 2500ms cooldown AND at least 3 absent frames
      if (code === lastCode && (now - lastScanAt < COOLDOWN_MS || framesWithoutLastCode < REQUIRED_ABSENT_FRAMES)) {
        continue;
      }

      // EAN-8 anti-false-positive consensus: require 2 identical reads within 900ms
      if (isEan8Candidate(code, format)) {
        if (ean8Candidate && ean8Candidate.code === code && now - ean8Candidate.firstAt <= EAN8_CONSENSUS_WINDOW_MS) {
          ean8Candidate.count += 1;
          if (ean8Candidate.count < 2) continue;
          ean8Candidate = null;
        } else {
          ean8Candidate = { code, firstAt: now, count: 1 };
          continue;
        }
      } else {
        ean8Candidate = null;
      }

      lastCode = code;
      lastScanAt = now;
      framesWithoutLastCode = 0;
      resetCycleHint();

      if (typeof currentOnDecode === 'function') {
        currentOnDecode(code);
      }
      break;
    }
  }

  function scheduleNextDecodeFrame() {
    if (rafId !== null || scanPaused || !activeDetector || !videoEl || activeEngine === 'html5-qrcode') {
      return;
    }
    rafId = requestAnimationFrame(decodeLoopTick);
  }

  function stopDecodeLoop() {
    if (rafId !== null) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
    isDetectingFrame = false;
  }

  async function decodeLoopTick(timestamp) {
    rafId = null;
    if (scanPaused || !activeDetector || !videoEl || !activeStream) {
      return;
    }

    const myToken = scanSessionToken;
    const now = typeof timestamp === 'number' ? timestamp : performance.now();

    if (!isDetectingFrame && now - lastDecodeAttemptAt >= MIN_DECODE_INTERVAL_MS) {
      if (videoEl.readyState >= 2 && videoEl.videoWidth > 0 && videoEl.videoHeight > 0) {
        lastDecodeAttemptAt = now;
        isDetectingFrame = true;
        try {
          const vw = videoEl.videoWidth;
          const vh = videoEl.videoHeight;
          const cropW = Math.max(1, Math.round(vw * CROP_WIDTH_RATIO));
          const cropH = Math.max(1, Math.round(vh * CROP_HEIGHT_RATIO));
          const cropX = Math.max(0, Math.round((vw - cropW) / 2));
          const cropY = Math.max(0, Math.round((vh - cropH) / 2));
          const scale = cropW > MAX_CROP_WIDTH_PX ? MAX_CROP_WIDTH_PX / cropW : 1;
          const targetW = Math.max(1, Math.round(cropW * scale));
          const targetH = Math.max(1, Math.round(cropH * scale));

          const canvas = ensureCropCanvas(targetW, targetH);
          cropCtx.drawImage(videoEl, cropX, cropY, cropW, cropH, 0, 0, targetW, targetH);

          const results = await activeDetector.detect(canvas);
          if (myToken === scanSessionToken && !scanPaused) {
            processDecodedFrame(results);
          }
        } catch {
          // Ignore single-frame decoding errors
        } finally {
          isDetectingFrame = false;
        }
      }
    }

    if (myToken === scanSessionToken && !scanPaused && activeDetector && videoEl && activeStream) {
      scheduleNextDecodeFrame();
    }
  }

  async function startNativeOrWasmScanner(elementId, detectorBundle, options, myToken) {
    const container = document.getElementById(elementId);
    if (!container) {
      throw new Error('scanner-container-missing');
    }

    let preferredCameraId = options && options.preferredCameraId ? String(options.preferredCameraId) : '';
    let stream = await openCameraStream(preferredCameraId);
    try {
      if (myToken !== scanSessionToken) {
        stopMediaStream(stream);
        return false;
      }

      await refreshRearCameraList();
      if (myToken !== scanSessionToken) {
        stopMediaStream(stream);
        return false;
      }

      // If no camera was explicitly preferred and browser picked ultra/wide/0.5/macro/tele/virtual,
      // attempt one clean switch to the main rear sensor.
      if (!preferredCameraId) {
        const initialTrack = stream.getVideoTracks()[0];
        const mainOverrideId = findMainCameraOverride(initialTrack);
        if (mainOverrideId) {
          try {
            const betterStream = await openCameraStream(mainOverrideId);
            if (myToken !== scanSessionToken) {
              stopMediaStream(betterStream);
              stopMediaStream(stream);
              return false;
            }
            stopMediaStream(stream);
            stream = betterStream;
          } catch {
            // Keep the already-working initial stream
          }
        }
      }

      container.innerHTML = '';
      const video = document.createElement('video');
      video.className = 'scanner-native-video';
      video.playsInline = true;
      video.autoplay = true;
      video.muted = true;
      video.setAttribute('playsinline', '');
      video.setAttribute('autoplay', '');
      video.setAttribute('muted', '');
      video.srcObject = stream;
      container.appendChild(video);

      try {
        await video.play();
      } catch {
        // Some WebViews resolve play slightly later after metadata loads
      }

      if (myToken !== scanSessionToken) {
        stopMediaStream(stream);
        video.srcObject = null;
        if (video.parentNode) video.parentNode.removeChild(video);
        return false;
      }

      activeContainer = container;
      videoEl = video;
      activeStream = stream;
      activeDetector = detectorBundle.detector;
      activeEngine = detectorBundle.engine;
      runningElementId = elementId;

      const track = stream.getVideoTracks()[0] || null;
      await inspectAndConfigureTrack(track, detectorBundle.engine);
      if (myToken !== scanSessionToken) {
        await stopScannerInternal();
        return false;
      }

      hintEmitted = false;
      startHintTimer();
      lastDecodeAttemptAt = 0;
      scheduleNextDecodeFrame();
      return true;
    } catch (err) {
      if (activeStream !== stream) {
        stopMediaStream(stream);
      }
      throw err;
    }
  }

  function mapHtml5Formats(allowExtraFormats) {
    const Formats = window.Html5QrcodeSupportedFormats;
    if (!Formats) return undefined;
    const base = [Formats.EAN_13, Formats.EAN_8, Formats.UPC_A, Formats.UPC_E];
    if (allowExtraFormats) {
      base.push(Formats.CODE_128, Formats.CODE_39, Formats.QR_CODE);
    }
    return base.filter((v) => v !== undefined);
  }

  async function startHtml5QrcodeFallback(elementId, options, myToken) {
    const Html5Qrcode = window.Html5Qrcode;
    if (typeof Html5Qrcode !== 'function') {
      throw new Error("Le module caméra n'a pas pu être chargé (hors-ligne avant le premier chargement ?). Utilise la saisie manuelle ci-dessous.");
    }

    const allowExtra = Boolean(options && options.allowExtraFormats);
    const preferredCameraId = options && options.preferredCameraId ? String(options.preferredCameraId) : '';
    const formatsToSupport = mapHtml5Formats(allowExtra);

    const ctorOptions = {
      verbose: false,
      experimentalFeatures: { useBarCodeDetectorIfSupported: false },
    };
    if (formatsToSupport && formatsToSupport.length > 0) {
      ctorOptions.formatsToSupport = formatsToSupport;
    }

    const instance = new Html5Qrcode(elementId, ctorOptions);
    qrInstance = instance;
    runningElementId = elementId;
    activeEngine = 'html5-qrcode';

    const qrboxFn = (viewfinderWidth, viewfinderHeight) => ({
      width: Math.max(160, Math.round(viewfinderWidth * 0.82)),
      height: Math.max(80, Math.round(viewfinderHeight * 0.38)),
    });

    const primaryCamera = preferredCameraId ? preferredCameraId : { facingMode: 'environment' };
    const primaryVideoConstraints = preferredCameraId
      ? {
          deviceId: { exact: preferredCameraId },
          width: { ideal: 1920 },
          height: { ideal: 1080 },
        }
      : {
          facingMode: { ideal: 'environment' },
          width: { ideal: 1920 },
          height: { ideal: 1080 },
        };

    const onSuccess = (decodedText, decodedResult) => {
      if (scanPaused) return;
      const fmt =
        decodedResult &&
        decodedResult.result &&
        decodedResult.result.format &&
        decodedResult.result.format.formatName
          ? String(decodedResult.result.format.formatName).toLowerCase()
          : '';
      processDecodedFrame([{ rawValue: decodedText, format: fmt }]);
    };

    const onMiss = () => {
      if (scanPaused) return;
      if (lastCode) {
        framesWithoutLastCode += 1;
      }
      if (ean8Candidate && Date.now() - ean8Candidate.firstAt > EAN8_CONSENSUS_WINDOW_MS) {
        ean8Candidate = null;
      }
    };

    try {
      await instance.start(
        primaryCamera,
        {
          fps: 15,
          disableFlip: true,
          qrbox: qrboxFn,
          videoConstraints: primaryVideoConstraints,
        },
        onSuccess,
        onMiss
      );
    } catch (err) {
      const name = (err && err.name) || '';
      const msg = String((err && err.message) || err || '');
      const isOverconstrained =
        name === 'OverconstrainedError' ||
        /Overconstrained/i.test(msg) ||
        (Boolean(preferredCameraId) && (name === 'NotFoundError' || /Requested device not found/i.test(msg)));
      if (!isOverconstrained) throw err;

      await instance.start(
        { facingMode: 'environment' },
        {
          fps: 15,
          disableFlip: true,
          qrbox: qrboxFn,
          videoConstraints: { facingMode: 'environment' },
        },
        onSuccess,
        onMiss
      );
    }

    if (myToken !== scanSessionToken) {
      await stopScannerInternal();
      return false;
    }

    await refreshRearCameraList();
    if (myToken !== scanSessionToken) {
      await stopScannerInternal();
      return false;
    }

    const container = document.getElementById(elementId);
    const qrVideo = container ? container.querySelector('video') : null;
    const qrStream = qrVideo && qrVideo.srcObject ? qrVideo.srcObject : null;
    const qrTrack = qrStream && typeof qrStream.getVideoTracks === 'function' ? qrStream.getVideoTracks()[0] : null;
    await inspectAndConfigureTrack(qrTrack || null, 'html5-qrcode');

    hintEmitted = false;
    startHintTimer();
    return true;
  }

  function stopMediaStream(stream) {
    if (!stream || typeof stream.getTracks !== 'function') return;
    try {
      for (const track of stream.getTracks()) {
        try {
          track.stop();
        } catch {
          // Ignore individual track stop error
        }
      }
    } catch {
      // Ignore stream cleanup error
    }
  }

  function mapFriendlyCameraError(err) {
    const name = (err && err.name) || '';
    const msg = String((err && err.message) || err || '');
    if (/NotAllowedError|Permission/i.test(name) || /NotAllowedError|Permission/i.test(msg)) {
      return "Accès caméra refusé. Autorise la caméra dans les réglages de ton navigateur puis réessaie.";
    }
    if (/NotFoundError|Requested device not found/i.test(name) || /NotFoundError|Requested device not found/i.test(msg)) {
      return "Aucune caméra détectée sur cet appareil. Utilise la saisie manuelle ou l'import photo.";
    }
    if (/NotReadableError|TrackStartError/i.test(name) || /NotReadableError|TrackStartError/i.test(msg)) {
      return "La caméra est déjà utilisée par une autre application. Ferme-la puis réessaie.";
    }
    if (/module caméra/i.test(msg)) {
      return msg;
    }
    return "Impossible d'ouvrir la caméra. Vérifie l'autorisation caméra du navigateur ou saisis le code manuellement.";
  }

  async function startScanner(elementId, onDecode, onError, options = {}) {
    const myToken = ++scanSessionToken;
    await stopScannerInternal();
    if (myToken !== scanSessionToken) return false;

    const check = checkCameraAvailability();
    if (!check.ok) {
      if (typeof onError === 'function') onError(check.reason);
      return false;
    }

    currentOnDecode = typeof onDecode === 'function' ? onDecode : null;
    currentOnError = typeof onError === 'function' ? onError : null;
    currentOptions = options && typeof options === 'object' ? Object.assign({}, options) : {};

    lastCode = '';
    lastScanAt = 0;
    framesWithoutLastCode = REQUIRED_ABSENT_FRAMES;
    ean8Candidate = null;
    scanPaused = false;
    hintEmitted = false;

    try {
      const detectorBundle = await resolveBestDetector(Boolean(currentOptions.allowExtraFormats));
      if (myToken !== scanSessionToken) return false;

      if (detectorBundle) {
        try {
          const started = await startNativeOrWasmScanner(elementId, detectorBundle, currentOptions, myToken);
          return started;
        } catch (nativeErr) {
          // If user denied/missing camera hardware, do not mask with fallback error
          const errName = (nativeErr && nativeErr.name) || '';
          if (/NotAllowedError|NotFoundError|NotReadableError|TrackStartError/i.test(errName)) {
            throw nativeErr;
          }
          await stopScannerInternal();
          if (myToken !== scanSessionToken) return false;
          // Fall through to Level 3 Html5Qrcode
        }
      }

      return await startHtml5QrcodeFallback(elementId, currentOptions, myToken);
    } catch (err) {
      if (myToken !== scanSessionToken) return false;
      const friendly = mapFriendlyCameraError(err);
      await stopScannerInternal();
      if (typeof onError === 'function') onError(friendly);
      return false;
    }
  }

  async function stopScannerInternal() {
    clearHintTimer();
    stopDecodeLoop();
    scanPaused = false;

    const prevEngine = activeEngine;
    const stream = activeStream;
    const video = videoEl;
    const container = activeContainer;
    const instance = qrInstance;

    activeStream = null;
    activeTrack = null;
    activeDetector = null;
    activeEngine = null;
    videoEl = null;
    activeContainer = null;
    qrInstance = null;
    runningElementId = null;
    ean8Candidate = null;
    hintEmitted = false;

    if (stream) {
      stopMediaStream(stream);
    }

    if (video) {
      try {
        video.pause();
      } catch {
        // Ignore pause errors
      }
      try {
        video.srcObject = null;
      } catch {
        // Ignore detach errors
      }
      if (video.parentNode) {
        try {
          video.parentNode.removeChild(video);
        } catch {
          // Ignore DOM removal errors
        }
      }
    } else if (container) {
      container.innerHTML = '';
    }

    if (instance) {
      try {
        if (instance.isScanning) {
          await instance.stop();
        }
      } catch {
        // Ignore stop errors if already stopped
      }
      try {
        instance.clear();
      } catch {
        // Ignore DOM cleanup errors
      }
    }

    currentCapabilities = createEmptyCapabilities();
    if (prevEngine) {
      emitCapabilities();
    }
  }

  async function stopScanner() {
    scanSessionToken += 1;
    await stopScannerInternal();
  }

  function pauseScanning() {
    scanPaused = true;
    stopDecodeLoop();
    clearHintTimer();
  }

  function resumeScanning() {
    if (!isScannerRunning()) {
      scanPaused = false;
      return;
    }
    scanPaused = false;
    hintEmitted = false;
    startHintTimer();
    if (activeEngine === 'native' || activeEngine === 'wasm') {
      scheduleNextDecodeFrame();
    }
  }

  function resetScanCooldown() {
    lastCode = '';
    lastScanAt = 0;
    framesWithoutLastCode = REQUIRED_ABSENT_FRAMES;
    ean8Candidate = null;
  }

  function refreshScanCooldown(code) {
    lastCode = normalizeCode(code) || '';
    lastScanAt = Date.now();
    framesWithoutLastCode = 0;
    ean8Candidate = null;
  }

  function isScannerRunning() {
    return Boolean(runningElementId && (activeStream || qrInstance));
  }

  async function toggleTorch() {
    if (!activeTrack || !currentCapabilities.torchSupported) {
      return false;
    }
    const nextTorch = !currentCapabilities.torchOn;
    try {
      await activeTrack.applyConstraints({ advanced: [{ torch: nextTorch }] });
      currentCapabilities.torchOn = nextTorch;
      emitCapabilities();
      return nextTorch;
    } catch {
      return currentCapabilities.torchOn;
    }
  }

  async function setZoom(value) {
    if (!activeTrack || !currentCapabilities.zoomSupported) {
      return currentCapabilities.zoomCurrent;
    }
    const num = Number(value);
    if (!Number.isFinite(num)) return currentCapabilities.zoomCurrent;
    const clamped = Math.min(currentCapabilities.zoomMax, Math.max(currentCapabilities.zoomMin, num));
    try {
      await activeTrack.applyConstraints({ advanced: [{ zoom: clamped }] });
      currentCapabilities.zoomCurrent = clamped;
      emitCapabilities();
      return clamped;
    } catch {
      return currentCapabilities.zoomCurrent;
    }
  }

  async function switchCamera() {
    if (!runningElementId || availableRearCameras.length < 2) {
      return null;
    }
    const currentId = currentCapabilities.activeCameraId;
    const idx = availableRearCameras.findIndex((cam) => cam.deviceId === currentId);
    const nextCam = availableRearCameras[(idx + 1) % availableRearCameras.length];
    if (!nextCam || !nextCam.deviceId) {
      return null;
    }
    const nextId = nextCam.deviceId;
    const nextOptions = Object.assign({}, currentOptions, { preferredCameraId: nextId });
    const started = await startScanner(runningElementId, currentOnDecode, currentOnError, nextOptions);
    return started ? nextId : null;
  }

  function loadImageFromFile(file) {
    return new Promise((resolve, reject) => {
      const objectUrl = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => {
        URL.revokeObjectURL(objectUrl);
        resolve(img);
      };
      img.onerror = () => {
        URL.revokeObjectURL(objectUrl);
        reject(new Error('image-load-failed'));
      };
      img.src = objectUrl;
    });
  }

  function pickBestPhotoDetection(detections) {
    if (!Array.isArray(detections) || detections.length === 0) return null;
    let fallbackValid = null;
    for (const item of detections) {
      const raw = typeof item === 'string' ? item : item && item.rawValue;
      const fmt = typeof item === 'object' && item && item.format ? String(item.format).toLowerCase() : '';
      const code = normalizeCode(raw);
      if (!code) continue;
      if (!isGs1ChecksumValid(code, fmt)) continue;
      if (/^(ean_13|ean_8|upc_a|upc_e)$/.test(fmt)) {
        return { code, format: fmt };
      }
      if (!fallbackValid) {
        fallbackValid = { code, format: fmt };
      }
    }
    return fallbackValid;
  }

  async function scanImageFile(file, options = {}) {
    if (!file) {
      return { ok: false, reason: 'Aucune image sélectionnée.' };
    }

    const allowExtra =
      options && typeof options.allowExtraFormats === 'boolean'
        ? options.allowExtraFormats
        : Boolean(currentOptions && currentOptions.allowExtraFormats);

    // Try Level 1 (native) or Level 2 (WASM) detector via ImageBitmap / <img>
    let detector = activeDetector;
    let engine = activeEngine === 'native' || activeEngine === 'wasm' ? activeEngine : null;
    if (!detector) {
      const bundle = await resolveBestDetector(allowExtra);
      if (bundle) {
        detector = bundle.detector;
        engine = bundle.engine;
      }
    }

    if (detector) {
      let bitmap = null;
      try {
        let source = null;
        if (typeof createImageBitmap === 'function') {
          try {
            bitmap = await createImageBitmap(file);
            source = bitmap;
          } catch {
            bitmap = null;
          }
        }
        if (!source) {
          source = await loadImageFromFile(file);
        }

        const detections = await detector.detect(source);
        const best = pickBestPhotoDetection(detections);
        if (best) {
          return { ok: true, code: best.code, format: best.format, engine };
        }
      } catch {
        // Fall through to Html5Qrcode.scanFile fallback
      } finally {
        if (bitmap && typeof bitmap.close === 'function') {
          try {
            bitmap.close();
          } catch {
            // Ignore close errors
          }
        }
      }
    }

    // Fallback: Html5Qrcode.scanFile
    if (typeof window.Html5Qrcode === 'function') {
      const tempId = `om-photo-scan-${Date.now()}`;
      const tempEl = document.createElement('div');
      tempEl.id = tempId;
      tempEl.style.display = 'none';
      document.body.appendChild(tempEl);

      let tempScanner = null;
      try {
        const formatsToSupport = mapHtml5Formats(allowExtra);
        const ctorOptions = {
          verbose: false,
          experimentalFeatures: { useBarCodeDetectorIfSupported: false },
        };
        if (formatsToSupport && formatsToSupport.length > 0) {
          ctorOptions.formatsToSupport = formatsToSupport;
        }
        tempScanner = new window.Html5Qrcode(tempId, ctorOptions);
        const decodedText = await tempScanner.scanFile(file, false);
        const code = normalizeCode(decodedText);
        if (code && isGs1ChecksumValid(code, '')) {
          return { ok: true, code, format: '', engine: 'html5-qrcode' };
        }
      } catch {
        // No barcode found in photo
      } finally {
        if (tempScanner) {
          try {
            tempScanner.clear();
          } catch {
            // Ignore cleanup errors
          }
        }
        if (tempEl.parentNode) {
          tempEl.parentNode.removeChild(tempEl);
        }
      }
    }

    return {
      ok: false,
      reason:
        "Aucun code-barres lisible détecté sur la photo. Essaie de te rapprocher, d'éviter les reflets et de bien centrer le code.",
    };
  }

  OM.scanner = {
    checkCameraAvailability,
    startScanner,
    stopScanner,
    pauseScanning,
    resumeScanning,
    resetScanCooldown,
    refreshScanCooldown,
    isScannerRunning,
    toggleTorch,
    setZoom,
    switchCamera,
    getCapabilities,
    scanImageFile,
  };
})();
