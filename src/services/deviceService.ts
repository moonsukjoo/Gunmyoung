import { Capacitor } from '@capacitor/core';
import { Device } from '@capacitor/device';

export interface DeviceIdentity {
  deviceId: string;
  deviceName: string;
  platform: 'android' | 'ios' | 'web';
}

const STORAGE_DEVICE_ID_KEY = 'gm_registered_device_id_v1';
const COOKIE_DEVICE_ID_KEY = 'gm_device_id';

function readCookie(name: string): string | null {
  try {
    if (typeof document === 'undefined') return null;
    const match = document.cookie.match(new RegExp(`(?:^|; )${name}=([^;]*)`));
    return match ? decodeURIComponent(match[1]) : null;
  } catch {
    return null;
  }
}

function writeCookie(name: string, value: string): void {
  try {
    if (typeof document === 'undefined') return;
    document.cookie = `${name}=${encodeURIComponent(value)}; max-age=315360000; path=/; SameSite=Lax`;
  } catch {
    // ignore cookie errors
  }
}

function generateFallbackUuid(): string {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return crypto.randomUUID();
    }
  } catch {
    // ignore
  }
  return `dev_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 12)}`;
}

function getOrCreateWebPersistentId(): string {
  let id: string | null = null;
  try {
    id = localStorage.getItem(STORAGE_DEVICE_ID_KEY);
  } catch {
    id = null;
  }

  if (!id) {
    id = readCookie(COOKIE_DEVICE_ID_KEY);
  }

  if (!id || id.trim().length < 8) {
    id = `web_${generateFallbackUuid()}`;
  }

  try {
    localStorage.setItem(STORAGE_DEVICE_ID_KEY, id);
  } catch {
    // ignore
  }
  writeCookie(COOKIE_DEVICE_ID_KEY, id);
  return id;
}

function detectWebDeviceLabel(): { deviceName: string; platform: 'android' | 'ios' | 'web' } {
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
  const isIPad =
    /iPad/i.test(ua) ||
    (typeof navigator !== 'undefined' && navigator.platform === 'MacIntel' && (navigator.maxTouchPoints || 0) > 1);
  const isIPhone = /iPhone/i.test(ua);
  const isAndroid = /Android/i.test(ua);

  const browser = /Edg\//i.test(ua)
    ? 'Edge'
    : /SamsungBrowser/i.test(ua)
      ? '삼성 인터넷'
      : /KAKAOTALK/i.test(ua)
        ? '카카오톡 브라우저'
        : /NAVER/i.test(ua)
          ? '네이버 앱'
          : /CriOS|Chrome/i.test(ua)
            ? 'Chrome'
            : /Safari/i.test(ua)
              ? 'Safari'
              : '웹 브라우저';

  if (isIPhone) {
    return { deviceName: `iPhone (${browser})`, platform: 'ios' };
  }
  if (isIPad) {
    return { deviceName: `iPad (${browser})`, platform: 'ios' };
  }
  if (isAndroid) {
    const modelMatch = ua.match(/Android [^;]+;\s*([^;\)]+)/i);
    const rawModel = modelMatch?.[1]?.replace(/\s*Build\/.*$/i, '').trim();
    const modelLabel = rawModel && !/^wv$/i.test(rawModel) ? rawModel : 'Android 모바일';
    return { deviceName: `${modelLabel} (${browser})`, platform: 'android' };
  }
  if (/Windows/i.test(ua)) {
    return { deviceName: `Windows PC (${browser})`, platform: 'web' };
  }
  if (/Macintosh|Mac OS/i.test(ua)) {
    return { deviceName: `Mac (${browser})`, platform: 'web' };
  }
  return { deviceName: `웹 기기 (${browser})`, platform: 'web' };
}

let cachedIdentityPromise: Promise<DeviceIdentity> | null = null;

export async function getOrCreateDeviceIdentity(): Promise<DeviceIdentity> {
  if (cachedIdentityPromise) {
    return cachedIdentityPromise;
  }

  cachedIdentityPromise = (async () => {
    try {
      if (Capacitor.isNativePlatform()) {
        const [{ identifier }, info] = await Promise.all([
          Device.getId().catch(() => ({ identifier: '' })),
          Device.getInfo().catch(() => null),
        ]);

        const nativePlatform =
          info?.platform === 'ios' ? 'ios' : info?.platform === 'android' ? 'android' : 'web';
        const deviceId =
          identifier && identifier.trim().length >= 4
            ? `native_${nativePlatform}_${identifier.trim()}`
            : getOrCreateWebPersistentId();

        try {
          localStorage.setItem(STORAGE_DEVICE_ID_KEY, deviceId);
        } catch {
          // ignore
        }

        const modelParts = [info?.manufacturer, info?.model].filter(Boolean).join(' ').trim();
        const osLabel = info?.osVersion ? `${info.platform} ${info.osVersion}` : info?.platform || '모바일 앱';
        const deviceName = modelParts ? `${modelParts} (${osLabel})` : `전용 앱 기기 (${osLabel})`;

        return {
          deviceId,
          deviceName,
          platform: nativePlatform,
        };
      }
    } catch (e) {
      console.warn('Native device identity lookup failed, falling back to persistent web ID:', e);
    }

    const webId = getOrCreateWebPersistentId();
    const { deviceName, platform } = detectWebDeviceLabel();
    return {
      deviceId: webId,
      deviceName,
      platform,
    };
  })();

  return cachedIdentityPromise;
}

export function formatShortDeviceId(deviceId?: string | null): string {
  if (!deviceId) return '-';
  const clean = deviceId.trim();
  if (clean.length <= 10) return clean.toUpperCase();
  return clean.slice(-8).toUpperCase();
}
