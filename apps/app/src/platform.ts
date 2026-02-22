// Platform detection for Tauri app

export type Platform = 'android' | 'ios' | 'linux' | 'macos' | 'windows';

let cachedPlatform: Platform | null = null;

export function getPlatform(): Platform {
  if (cachedPlatform) return cachedPlatform;

  const ua = navigator.userAgent.toLowerCase();
  if (ua.includes('android')) cachedPlatform = 'android';
  else if (ua.includes('iphone') || ua.includes('ipad')) cachedPlatform = 'ios';
  else if (ua.includes('windows')) cachedPlatform = 'windows';
  else if (ua.includes('mac')) cachedPlatform = 'macos';
  else cachedPlatform = 'linux';

  return cachedPlatform;
}

export function isMobile(): boolean {
  const p = getPlatform();
  return p === 'android' || p === 'ios';
}

export function isDesktop(): boolean {
  return !isMobile();
}
