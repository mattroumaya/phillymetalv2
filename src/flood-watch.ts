// Flood watch: diagnostics + loop-stopping modal for specific visitor IPs.
// Runs only for the IPs listed below (or with ?floodwatch=test for testing).
// Normal visitors only trigger one cached lookup of their own IP.

export const FLOOD_WATCH_IPS: string[] = ['73.30.62.250'];
// Optional: shown in the modal/alert as "Contact: ..." when filled in.
export const FLOOD_WATCH_CONTACT = '';

const FORM_NAME = 'flood-watch';
const IP_ENDPOINT = 'https://api.ipify.org?format=json';
const IP_TIMEOUT_MS = 3000;
const KEY_IP = 'floodWatch.ip';
const KEY_LOADS = 'floodWatch.loads';
const KEY_SUBMITTED = 'floodWatch.submitted';

type AnyRecord = Record<string, unknown>;

function safe<T>(fn: () => T): T | string | undefined {
  try {
    const v = fn();
    return v === undefined ? undefined : v;
  } catch (e) {
    return 'error: ' + String((e as Error)?.message ?? e);
  }
}

async function safeAsync<T>(fn: () => Promise<T>): Promise<T | string | undefined> {
  try {
    return await fn();
  } catch (e) {
    return 'error: ' + String((e as Error)?.message ?? e);
  }
}

function ssGet(key: string): string | null {
  try {
    return sessionStorage.getItem(key);
  } catch {
    return null;
  }
}

function ssSet(key: string, value: string): void {
  try {
    sessionStorage.setItem(key, value);
  } catch {
    /* ignore */
  }
}

function isTestMode(): boolean {
  try {
    return new URLSearchParams(window.location.search).get('floodwatch') === 'test';
  } catch {
    return false;
  }
}

async function getVisitorIp(): Promise<string | null> {
  const cached = ssGet(KEY_IP);
  if (cached) return cached;
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = setTimeout(() => controller?.abort(), IP_TIMEOUT_MS);
  try {
    const res = await fetch(IP_ENDPOINT, {
      signal: controller?.signal,
      cache: 'no-store',
      credentials: 'omit',
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { ip?: string };
    const ip = typeof data?.ip === 'string' ? data.ip.trim() : '';
    if (!ip) return null;
    ssSet(KEY_IP, ip);
    return ip;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function bumpLoadCount(): number {
  const prev = parseInt(ssGet(KEY_LOADS) || '0', 10);
  const next = (Number.isFinite(prev) ? prev : 0) + 1;
  ssSet(KEY_LOADS, String(next));
  return next;
}

function isPowerOfTen(n: number): boolean {
  if (n < 1) return false;
  while (n > 1) {
    if (n % 10 !== 0) return false;
    n = n / 10;
  }
  return true;
}

function shouldSubmit(loadCount: number, test: boolean): boolean {
  if (test) return true; // every load in test mode, so testing is easy
  if (loadCount !== 1 && !isPowerOfTen(loadCount)) return false;
  // Guard against double submission of the same milestone within the tab.
  const done = (ssGet(KEY_SUBMITTED) || '').split(',').filter(Boolean);
  if (done.includes(String(loadCount))) return false;
  done.push(String(loadCount));
  ssSet(KEY_SUBMITTED, done.join(','));
  return true;
}

function hashString(s: string): string {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
  return (h >>> 0).toString(16);
}

function canvasHash(): string | undefined {
  const canvas = document.createElement('canvas');
  canvas.width = 240;
  canvas.height = 60;
  const ctx = canvas.getContext('2d');
  if (!ctx) return undefined;
  ctx.textBaseline = 'top';
  ctx.font = "16px 'Arial'";
  ctx.fillStyle = '#f60';
  ctx.fillRect(100, 1, 62, 20);
  ctx.fillStyle = '#069';
  ctx.fillText('phillymetal flood-watch \u{1F3B8}', 2, 15);
  ctx.fillStyle = 'rgba(102, 204, 0, 0.7)';
  ctx.fillText('phillymetal flood-watch \u{1F3B8}', 4, 17);
  ctx.beginPath();
  ctx.arc(50, 40, 15, 0, Math.PI * 2, true);
  ctx.fill();
  return hashString(canvas.toDataURL());
}

function webglInfo(): AnyRecord | undefined {
  const canvas = document.createElement('canvas');
  const gl = (canvas.getContext('webgl') ||
    canvas.getContext('experimental-webgl')) as WebGLRenderingContext | null;
  if (!gl) return { supported: false };
  const out: AnyRecord = { supported: true };
  out.vendor = safe(() => gl.getParameter(gl.VENDOR));
  out.renderer = safe(() => gl.getParameter(gl.RENDERER));
  out.version = safe(() => gl.getParameter(gl.VERSION));
  const dbg = safe(() => gl.getExtension('WEBGL_debug_renderer_info')) as
    | { UNMASKED_VENDOR_WEBGL: number; UNMASKED_RENDERER_WEBGL: number }
    | null
    | undefined;
  if (dbg && typeof dbg === 'object') {
    out.unmaskedVendor = safe(() => gl.getParameter(dbg.UNMASKED_VENDOR_WEBGL));
    out.unmaskedRenderer = safe(() => gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL));
  }
  return out;
}

async function collect(ip: string | null, loadCount: number, test: boolean): Promise<AnyRecord> {
  const nav = navigator as Navigator & AnyRecord;
  const now = new Date();
  const data: AnyRecord = {};

  data.test = test;
  data.ip = ip ?? 'unknown';
  data.timestamp = safe(() => now.toISOString());
  data.localTime = safe(() => now.toString());
  data.loadCount = loadCount;
  data.navigationType = safe(
    () => (performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined)?.type
  );
  data.url = safe(() => location.href);
  data.referrer = safe(() => document.referrer);
  data.historyLength = safe(() => history.length);
  data.visibilityState = safe(() => document.visibilityState);
  data.hasFocus = safe(() => document.hasFocus());

  data.userAgent = safe(() => navigator.userAgent);
  data.platform = safe(() => navigator.platform);
  data.vendor = safe(() => navigator.vendor);
  data.languages = safe(() => Array.from(navigator.languages || []));
  data.language = safe(() => navigator.language);

  const uaData = nav.userAgentData as
    | {
        brands?: unknown;
        mobile?: boolean;
        platform?: string;
        getHighEntropyValues?: (hints: string[]) => Promise<AnyRecord>;
      }
    | undefined;
  if (uaData) {
    data.userAgentData = {
      brands: safe(() => uaData.brands),
      mobile: safe(() => uaData.mobile),
      platform: safe(() => uaData.platform),
    };
    if (typeof uaData.getHighEntropyValues === 'function') {
      data.userAgentHighEntropy = await safeAsync(() =>
        uaData.getHighEntropyValues!([
          'platform',
          'platformVersion',
          'model',
          'architecture',
          'bitness',
          'fullVersionList',
          'uaFullVersion',
          'wow64',
        ])
      );
    }
  }

  data.timezone = safe(() => Intl.DateTimeFormat().resolvedOptions().timeZone);
  data.timezoneOffsetMinutes = safe(() => now.getTimezoneOffset());
  data.locale = safe(() => Intl.DateTimeFormat().resolvedOptions().locale);

  data.screen = safe(() => ({
    width: screen.width,
    height: screen.height,
    availWidth: screen.availWidth,
    availHeight: screen.availHeight,
    colorDepth: screen.colorDepth,
    pixelDepth: screen.pixelDepth,
    orientation: screen.orientation?.type,
  }));
  data.devicePixelRatio = safe(() => window.devicePixelRatio);
  data.viewport = safe(() => ({
    innerWidth: window.innerWidth,
    innerHeight: window.innerHeight,
    outerWidth: window.outerWidth,
    outerHeight: window.outerHeight,
  }));

  data.hardwareConcurrency = safe(() => navigator.hardwareConcurrency);
  data.deviceMemory = safe(() => nav.deviceMemory);
  data.maxTouchPoints = safe(() => navigator.maxTouchPoints);
  data.webdriver = safe(() => navigator.webdriver);
  data.cookieEnabled = safe(() => navigator.cookieEnabled);
  data.doNotTrack = safe(() => navigator.doNotTrack ?? nav.msDoNotTrack ?? (window as unknown as AnyRecord).doNotTrack);
  data.globalPrivacyControl = safe(() => nav.globalPrivacyControl);
  data.pdfViewerEnabled = safe(() => nav.pdfViewerEnabled);
  data.plugins = safe(() =>
    Array.from(navigator.plugins || []).map((p) => ({ name: p.name, filename: p.filename, description: p.description }))
  );

  const conn = nav.connection as AnyRecord | undefined;
  if (conn) {
    data.connection = {
      effectiveType: safe(() => conn.effectiveType),
      downlink: safe(() => conn.downlink),
      rtt: safe(() => conn.rtt),
      saveData: safe(() => conn.saveData),
      type: safe(() => conn.type),
    };
  }

  data.webgl = safe(() => webglInfo());
  data.canvasHash = safe(() => canvasHash());

  if (navigator.storage && typeof navigator.storage.estimate === 'function') {
    data.storageEstimate = await safeAsync(() => navigator.storage.estimate());
  }
  data.serviceWorkerSupported = safe(() => 'serviceWorker' in navigator);
  data.serviceWorkerControlled = safe(() => !!navigator.serviceWorker?.controller);
  data.serviceWorkerScript = safe(() => navigator.serviceWorker?.controller?.scriptURL ?? null);
  if ('serviceWorker' in navigator) {
    data.serviceWorkerRegistrations = await safeAsync(async () =>
      (await navigator.serviceWorker.getRegistrations()).map((r) => ({
        scope: r.scope,
        active: r.active?.scriptURL ?? null,
      }))
    );
  }
  data.localStorageAvailable = safe(() => {
    localStorage.getItem('floodWatch.probe');
    return true;
  });
  data.prefersReducedMotion = safe(() => window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  data.prefersColorScheme = safe(() => (window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'));

  return data;
}

async function submit(data: AnyRecord): Promise<void> {
  try {
    const body = new URLSearchParams();
    body.set('form-name', FORM_NAME);
    body.set('ip', String(data.ip ?? ''));
    body.set('userAgent', String(data.userAgent ?? ''));
    body.set('loadCount', String(data.loadCount ?? ''));
    body.set('payload', JSON.stringify(data, null, 2));
    await fetch('/', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
      keepalive: true,
    });
  } catch {
    /* ignore */
  }
}

function buildMessage(loadCount: number): string {
  const times = loadCount === 1 ? '1 time' : loadCount + ' times';
  let msg =
    'This browser tab has loaded this page ' +
    times +
    " in this session. It looks like it's stuck in a refresh loop " +
    '(an auto-refresh extension, a script, or a stuck tab). ' +
    'Please close this tab or turn off auto-refresh.';
  if (FLOOD_WATCH_CONTACT) msg += '\n\nContact: ' + FLOOD_WATCH_CONTACT;
  return msg;
}

function showModal(loadCount: number): void {
  try {
    if (document.getElementById('flood-watch-overlay')) return;
    const overlay = document.createElement('div');
    overlay.id = 'flood-watch-overlay';
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');
    overlay.style.cssText = [
      'position:fixed',
      'inset:0',
      'z-index:2147483647',
      'background:rgba(0,0,0,0.85)',
      'display:flex',
      'align-items:center',
      'justify-content:center',
      'padding:16px',
      'box-sizing:border-box',
      'font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif',
    ].join(';');

    const box = document.createElement('div');
    box.style.cssText = [
      'background:#fff',
      'color:#111',
      'max-width:520px',
      'width:100%',
      'border-radius:10px',
      'padding:24px',
      'box-shadow:0 10px 40px rgba(0,0,0,0.5)',
      'box-sizing:border-box',
      'text-align:left',
      'line-height:1.5',
      'font-size:16px',
    ].join(';');

    const title = document.createElement('h2');
    title.textContent = 'This page keeps reloading';
    title.style.cssText = 'margin:0 0 12px;font-size:22px;color:#111';

    const text = document.createElement('p');
    text.textContent = buildMessage(loadCount);
    text.style.cssText = 'margin:0 0 20px;white-space:pre-line;color:#111';

    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = 'Close';
    button.style.cssText =
      'background:#111;color:#fff;border:0;border-radius:6px;padding:10px 20px;font-size:16px;cursor:pointer';
    button.addEventListener('click', () => overlay.remove());

    box.appendChild(title);
    box.appendChild(text);
    box.appendChild(button);
    overlay.appendChild(box);
    (document.body || document.documentElement).appendChild(overlay);
  } catch {
    /* ignore */
  }
}

function showAlert(loadCount: number): void {
  try {
    const times = loadCount === 1 ? '1 time' : loadCount + ' times';
    let msg =
      'This tab has loaded phillymetal.net ' +
      times +
      ' and may be stuck in a refresh loop. Please close this tab or turn off auto-refresh.';
    if (FLOOD_WATCH_CONTACT) msg += ' Contact: ' + FLOOD_WATCH_CONTACT;
    window.alert(msg);
  } catch {
    /* ignore */
  }
}

async function run(): Promise<void> {
  try {
    const test = isTestMode();
    const ip = await getVisitorIp();
    if (!test && (!ip || !FLOOD_WATCH_IPS.includes(ip))) return;

    const loadCount = bumpLoadCount();

    // Modal first, then the blocking alert, so the modal is visible behind it.
    showModal(loadCount);
    showAlert(loadCount);

    if (shouldSubmit(loadCount, test)) {
      const data = await collect(ip, loadCount, test);
      await submit(data);
    }
  } catch {
    /* never break the site */
  }
}

function start(): void {
  // Defer until the page has loaded so normal visitors aren't slowed down.
  const kick = () => {
    const ric = (window as unknown as { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => void })
      .requestIdleCallback;
    if (typeof ric === 'function') ric(() => void run(), { timeout: 2000 });
    else setTimeout(() => void run(), 0);
  };
  if (document.readyState === 'complete') kick();
  else window.addEventListener('load', kick, { once: true });
}

start();
