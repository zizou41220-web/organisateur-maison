(() => {
  const OM = (window.OM = window.OM || {});
  const { normalizeBarcode } = OM.utils;

  let qrInstance = null;
  let runningElementId = null;
  let lastCode = '';
  let lastScanAt = 0;
  let scanPaused = false;
  let scanSessionToken = 0;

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
    if (typeof window.Html5Qrcode !== 'function') {
      return {
        ok: false,
        reason:
          "Le module caméra n'a pas pu être chargé (hors-ligne avant le premier chargement ?). Utilise la saisie manuelle ci-dessous.",
      };
    }
    return { ok: true };
  }

  async function pickPreferredCamera(Html5Qrcode) {
    try {
      const cameras = await Html5Qrcode.getCameras();
      if (!Array.isArray(cameras) || cameras.length === 0) {
        return { facingMode: 'environment' };
      }

      // Exclude Windows Hello IR / depth sensors that strobe or fail on RGB decode
      const rgbCameras = cameras.filter((cam) => !/\b(ir|infrared|depth)\b/i.test(cam.label || ''));
      const pool = rgbCameras.length > 0 ? rgbCameras : cameras;

      const rearCam = pool.find((cam) => /back|rear|environment|arrière|arriere/i.test(cam.label || ''));
      if (rearCam && rearCam.id) {
        return rearCam.id;
      }

      if (pool[0] && pool[0].id) {
        return pool[0].id;
      }
    } catch {
      // Fallback if camera enumeration is restricted prior to permission
    }
    return { facingMode: 'environment' };
  }

  async function startScanner(elementId, onDecode, onError) {
    const myToken = ++scanSessionToken;
    await stopScannerInternal();
    if (myToken !== scanSessionToken) return false;

    const check = checkCameraAvailability();
    if (!check.ok) {
      if (onError) onError(check.reason);
      return false;
    }

    try {
      const Html5Qrcode = window.Html5Qrcode;
      const Formats = window.Html5QrcodeSupportedFormats;
      const formatsToSupport = Formats
        ? [
            Formats.EAN_13,
            Formats.EAN_8,
            Formats.UPC_A,
            Formats.UPC_E,
            Formats.CODE_128,
            Formats.CODE_39,
            Formats.QR_CODE,
          ]
        : undefined;

      const cameraOrConfig = await pickPreferredCamera(Html5Qrcode);
      if (myToken !== scanSessionToken) return false;

      const instance = formatsToSupport
        ? new Html5Qrcode(elementId, { formatsToSupport, verbose: false })
        : new Html5Qrcode(elementId, { verbose: false });

      qrInstance = instance;
      runningElementId = elementId;
      lastCode = '';
      lastScanAt = 0;
      scanPaused = false;

      await instance.start(
        cameraOrConfig,
        {
          fps: 8,
          disableFlip: false,
        },
        (decodedText) => {
          if (scanPaused) return;
          const code = normalizeBarcode(decodedText);
          if (!code) return;
          const now = Date.now();
          if (code === lastCode && now - lastScanAt < 2500) {
            return;
          }
          lastCode = code;
          lastScanAt = now;
          if (onDecode) onDecode(code);
        },
        () => {
          // Ignore continuous frame decoding misses
        }
      );

      if (myToken !== scanSessionToken) {
        await stopScannerInternal();
        return false;
      }

      return true;
    } catch (err) {
      const msg = String(err && err.message ? err.message : err || '');
      let friendly =
        "Impossible d'ouvrir la caméra. Vérifie l'autorisation caméra du navigateur ou saisis le code manuellement.";
      if (/NotAllowedError|Permission/i.test(msg)) {
        friendly = "Accès caméra refusé. Autorise la caméra dans les réglages de ton navigateur puis réessaie.";
      } else if (/NotFoundError|Requested device not found/i.test(msg)) {
        friendly = "Aucune caméra détectée sur cet appareil. Utilise la saisie manuelle du code-barres ci-dessous.";
      }
      await stopScannerInternal();
      if (onError) onError(friendly);
      return false;
    }
  }

  async function stopScannerInternal() {
    scanPaused = false;
    if (!qrInstance) return;
    const instance = qrInstance;
    qrInstance = null;
    runningElementId = null;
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

  async function stopScanner() {
    scanSessionToken += 1;
    await stopScannerInternal();
  }

  function pauseScanning() {
    scanPaused = true;
  }

  function resumeScanning() {
    scanPaused = false;
  }

  function resetScanCooldown() {
    lastCode = '';
    lastScanAt = 0;
  }

  function refreshScanCooldown(code) {
    lastCode = normalizeBarcode(code) || '';
    lastScanAt = Date.now();
  }

  function isScannerRunning() {
    return Boolean(qrInstance && runningElementId);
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
  };
})();
