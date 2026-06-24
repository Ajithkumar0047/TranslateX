/* ============================================
   TranslateX — Application Logic
   ============================================ */

(() => {
  'use strict';

  // ---- API config ----
  // Switched from LibreTranslate to MyMemory: confirmed CORS-enabled for direct
  // browser calls, no signup/key required. Free tier = 5000 chars/day per IP
  // (50,000/day if you add your email via MYMEMORY_EMAIL below).
  // Docs: https://mymemory.translated.net/doc/spec.php
  const MYMEMORY_BASE = 'https://api.mymemory.translated.net/get';
  const MYMEMORY_EMAIL = ''; // optional: add your email here for a 10x daily quota boost
  const MYMEMORY_MAX_BYTES = 500; // hard server-side limit on the `q` parameter

  // NOTE: MyMemory does not support a generic "auto-detect source language"
  // token (confirmed: passing one returns an explicit 403 "invalid source
  // language" error from their server). Auto-detect is therefore removed
  // from the language list below — source language must be picked explicitly.

  const SUPPORTED_LANGUAGES = [
    { code: 'en', name: 'English' },
    { code: 'es', name: 'Spanish' },
    { code: 'fr', name: 'French' },
    { code: 'de', name: 'German' },
    { code: 'it', name: 'Italian' },
    { code: 'pt', name: 'Portuguese' },
    { code: 'ru', name: 'Russian' },
    { code: 'zh', name: 'Chinese' },
    { code: 'ja', name: 'Japanese' },
    { code: 'ko', name: 'Korean' },
    { code: 'ar', name: 'Arabic' },
    { code: 'hi', name: 'Hindi' },
    { code: 'ta', name: 'Tamil' },
    { code: 'te', name: 'Telugu' },
    { code: 'bn', name: 'Bengali' },
    { code: 'nl', name: 'Dutch' },
    { code: 'pl', name: 'Polish' },
    { code: 'tr', name: 'Turkish' },
    { code: 'vi', name: 'Vietnamese' },
    { code: 'th', name: 'Thai' },
    { code: 'id', name: 'Indonesian' },
    { code: 'el', name: 'Greek' },
    { code: 'he', name: 'Hebrew' },
    { code: 'sv', name: 'Swedish' },
    { code: 'fi', name: 'Finnish' },
    { code: 'no', name: 'Norwegian' },
    { code: 'da', name: 'Danish' },
    { code: 'cs', name: 'Czech' },
    { code: 'uk', name: 'Ukrainian' },
    { code: 'ro', name: 'Romanian' },
    { code: 'hu', name: 'Hungarian' }
  ];

  // BCP-47-ish map for SpeechSynthesis voice matching (best-effort)
  const SPEECH_LOCALE = {
    en: 'en-US', es: 'es-ES', fr: 'fr-FR', de: 'de-DE', it: 'it-IT',
    pt: 'pt-PT', ru: 'ru-RU', zh: 'zh-CN', ja: 'ja-JP', ko: 'ko-KR',
    ar: 'ar-SA', hi: 'hi-IN', ta: 'ta-IN', te: 'te-IN', bn: 'bn-IN',
    nl: 'nl-NL', pl: 'pl-PL', tr: 'tr-TR', vi: 'vi-VN', th: 'th-TH',
    id: 'id-ID', el: 'el-GR', he: 'he-IL', sv: 'sv-SE', fi: 'fi-FI',
    no: 'no-NO', da: 'da-DK', cs: 'cs-CZ', uk: 'uk-UA', ro: 'ro-RO', hu: 'hu-HU'
  };

  // ---- DOM refs ----
  const sourceLangSel = document.getElementById('sourceLang');
  const targetLangSel = document.getElementById('targetLang');
  const swapBtn = document.getElementById('swapBtn');
  const sourceText = document.getElementById('sourceText');
  const outputText = document.getElementById('outputText');
  const charCount = document.getElementById('charCount');
  const translateBtn = document.getElementById('translateBtn');
  const copyBtn = document.getElementById('copyOutput');
  const copyTooltip = document.getElementById('copyTooltip');
  const speakSourceBtn = document.getElementById('speakSource');
  const speakOutputBtn = document.getElementById('speakOutput');
  const clearSourceBtn = document.getElementById('clearSource');
  const apiStatus = document.getElementById('apiStatus');
  const detectedTag = document.getElementById('detectedTag');

  let lastDetectedSourceLang = null;

  // ---- Populate language dropdowns ----
  function populateLanguages() {
    SUPPORTED_LANGUAGES.forEach(lang => {
      const opt1 = document.createElement('option');
      opt1.value = lang.code;
      opt1.textContent = lang.name;
      sourceLangSel.appendChild(opt1);

      const opt2 = document.createElement('option');
      opt2.value = lang.code;
      opt2.textContent = lang.name;
      targetLangSel.appendChild(opt2);
    });
    sourceLangSel.value = 'en';
    targetLangSel.value = 'es';
  }
  populateLanguages();

  // ---- Status helper ----
  function setStatus(msg, type) {
    apiStatus.textContent = msg;
    apiStatus.className = 'api-status' + (type ? ' ' + type : '');
  }

  // ---- Character counter (shows real UTF-8 bytes, since MyMemory limits by bytes not characters) ----
  sourceText.addEventListener('input', () => {
    charCount.textContent = `${utf8ByteLength(sourceText.value)} / 500 bytes`;
  });

  // ---- Swap languages ----
  swapBtn.addEventListener('click', () => {
    const srcVal = sourceLangSel.value;
    const tgtVal = targetLangSel.value;
    sourceLangSel.value = tgtVal;
    targetLangSel.value = srcVal;

    const outTextVal = outputText.textContent;
    sourceText.value = outTextVal;
    outputText.textContent = '';
    charCount.textContent = `${utf8ByteLength(sourceText.value)} / 500 bytes`;
  });

  // ---- Clear ----
  clearSourceBtn.addEventListener('click', () => {
    sourceText.value = '';
    outputText.textContent = '';
    charCount.textContent = '0 / 500 bytes';
    detectedTag.hidden = true;
    sourceText.focus();
  });

  // ---- UTF-8 byte length helper (MyMemory limits `q` to 500 BYTES, not characters) ----
  function utf8ByteLength(str) {
    return new TextEncoder().encode(str).length;
  }

  // ---- Core translate call (MyMemory) ----
  async function translate(text, source, target) {
    const byteLen = utf8ByteLength(text);
    if (byteLen > MYMEMORY_MAX_BYTES) {
      throw new Error(
        `Text is ${byteLen} bytes — MyMemory's free API allows a max of ${MYMEMORY_MAX_BYTES} bytes per request. Try a shorter passage.`
      );
    }

    const params = new URLSearchParams({
      q: text,
      langpair: `${source}|${target}`
    });
    if (MYMEMORY_EMAIL) params.set('de', MYMEMORY_EMAIL);

    const res = await fetch(`${MYMEMORY_BASE}?${params.toString()}`);

    if (!res.ok) {
      throw new Error(`HTTP ${res.status} from translation server.`);
    }

    const data = await res.json();

    // MyMemory returns HTTP 200 at the transport level even for its own
    // internal errors — the real status lives in responseStatus/responseData.
    const apiStatus = Number(data.responseStatus);
    if (apiStatus !== 200) {
      const detail = data.responseDetails || data.responseData?.translatedText || 'Unknown error';
      throw new Error(`${detail}`);
    }

    return { translatedText: data.responseData.translatedText };
  }

  // ---- Translate button handler ----
  async function handleTranslate() {
    const text = sourceText.value.trim();
    if (!text) {
      setStatus('Type something to translate first.', 'info');
      sourceText.focus();
      return;
    }

    const source = sourceLangSel.value;
    const target = targetLangSel.value;

    if (source === target) {
      setStatus('Source and target languages are the same.', 'info');
      return;
    }

    translateBtn.classList.add('loading');
    setStatus('Translating…', 'info');
    detectedTag.hidden = true;

    try {
      const data = await translate(text, source, target);

      if (typeof data.translatedText !== 'string') {
        throw new Error('Unexpected response shape from translation server.');
      }

      outputText.textContent = data.translatedText;
      lastDetectedSourceLang = source;
      detectedTag.hidden = true; // MyMemory has no detected-language field

      setStatus('', '');
    } catch (err) {
      console.error('Translation failed:', err);
      outputText.textContent = '';
      setStatus(
        `Translation failed: ${err.message || 'Unknown error'}. The free server may be busy — try again in a few seconds.`,
        'error'
      );
    } finally {
      translateBtn.classList.remove('loading');
    }
  }

  translateBtn.addEventListener('click', handleTranslate);

  // Ctrl/Cmd + Enter to translate from the textarea
  sourceText.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
      e.preventDefault();
      handleTranslate();
    }
  });

  // ---- Copy button ----
  copyBtn.addEventListener('click', async () => {
    const text = outputText.textContent;
    if (!text) return;

    try {
      await navigator.clipboard.writeText(text);
    } catch (_) {
      // Fallback for browsers without Clipboard API permission
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      try { document.execCommand('copy'); } catch (_e) { /* give up silently */ }
      document.body.removeChild(ta);
    }

    copyTooltip.classList.add('show');
    setTimeout(() => copyTooltip.classList.remove('show'), 1400);
  });

  // ---- Text-to-speech ----
  const speechSupported = 'speechSynthesis' in window;

  function speak(text, langCode) {
    if (!speechSupported || !text) return;
    window.speechSynthesis.cancel(); // stop any in-flight utterance
    const utter = new SpeechSynthesisUtterance(text);
    utter.lang = SPEECH_LOCALE[langCode] || langCode || 'en-US';
    window.speechSynthesis.speak(utter);
  }

  if (!speechSupported) {
    speakSourceBtn.disabled = true;
    speakOutputBtn.disabled = true;
    speakSourceBtn.title = 'Text-to-speech is not supported in this browser';
    speakOutputBtn.title = 'Text-to-speech is not supported in this browser';
  }

  speakSourceBtn.addEventListener('click', () => {
    speak(sourceText.value.trim(), sourceLangSel.value);
  });

  speakOutputBtn.addEventListener('click', () => {
    speak(outputText.textContent.trim(), targetLangSel.value);
  });

  // ---- Hero morph headline ----
  const morphWord = document.getElementById('morphWord');
  const morphPhrases = [
    'Hear it everywhere',
    'Escúchalo en todas partes',
    'Entendez-le partout',
    'Hör es überall',
    'どこでも聞こう',
    'इसे हर जगह सुनें'
  ];
  let morphIndex = 0;

  function cycleMorph() {
    morphWord.style.opacity = '0';
    morphWord.style.transform = 'translateY(8px)';
    setTimeout(() => {
      morphIndex = (morphIndex + 1) % morphPhrases.length;
      morphWord.textContent = morphPhrases[morphIndex];
      morphWord.style.opacity = '1';
      morphWord.style.transform = 'translateY(0)';
    }, 350);
  }
  morphWord.style.transition = 'opacity 0.35s ease, transform 0.35s ease';
  if (!window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    setInterval(cycleMorph, 2600);
  }

  // ---- Scroll reveal ----
  const revealEls = document.querySelectorAll('.reveal');
  if ('IntersectionObserver' in window) {
    const observer = new IntersectionObserver((entries) => {
      entries.forEach(entry => {
        if (entry.isIntersecting) {
          entry.target.classList.add('is-visible');
          observer.unobserve(entry.target);
        }
      });
    }, { threshold: 0.15, rootMargin: '0px 0px -40px 0px' });
    revealEls.forEach(el => observer.observe(el));
  } else {
    revealEls.forEach(el => el.classList.add('is-visible'));
  }

  // ---- Magnetic button effect (desktop only, subtle) ----
  const magneticEls = document.querySelectorAll('.magnetic');
  const isTouchDevice = window.matchMedia('(hover: none)').matches;
  if (!isTouchDevice) {
    magneticEls.forEach(el => {
      el.addEventListener('mousemove', (e) => {
        const rect = el.getBoundingClientRect();
        const x = e.clientX - rect.left - rect.width / 2;
        const y = e.clientY - rect.top - rect.height / 2;
        el.style.transform = `translate(${x * 0.12}px, ${y * 0.25}px)`;
      });
      el.addEventListener('mouseleave', () => {
        el.style.transform = '';
      });
    });
  }

  // ---- Nav background on scroll ----
  const nav = document.getElementById('nav');
  window.addEventListener('scroll', () => {
    nav.style.background = window.scrollY > 40
      ? 'rgba(11, 11, 30, 0.85)'
      : 'rgba(11, 11, 30, 0.6)';
  }, { passive: true });

})();
