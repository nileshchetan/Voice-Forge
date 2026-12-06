import type { BackendHealth } from '../shared/types';

export const API_BASE_URL_STORAGE_KEY = 'voiceforge_api_base_url';

/**
 * Validates and normalizes an optional API server base URL.
 * Returns '' for same-origin mode, or a normalized http(s) base URL with no trailing slash.
 * Throws an Error for invalid URLs or disallowed schemes (e.g. javascript:, file:).
 */
export function normalizeApiBaseUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error('Enter a valid http:// or https:// server URL (or leave blank for same-origin mode).');
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Only http:// and https:// backend URLs are supported.');
  }

  // Strip trailing slashes so joining with "/api/..." never creates double slashes
  const cleanPath = parsed.pathname.replace(/\/+$/, '');
  return `${parsed.origin}${cleanPath}`;
}

function readEnvApiBaseUrl(): string {
  try {
    const metaEnv = (import.meta as unknown as { env?: Record<string, string | undefined> })?.env;
    const raw = metaEnv?.VITE_API_BASE_URL;
    return raw ? normalizeApiBaseUrl(raw) : '';
  } catch {
    return '';
  }
}

export function getConfiguredApiBaseUrl(): string {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      const stored = window.localStorage.getItem(API_BASE_URL_STORAGE_KEY);
      if (stored && stored.trim()) {
        return normalizeApiBaseUrl(stored);
      }
    }
  } catch {
    // Ignore storage access failures in restricted iframes / private browsing
  }
  return readEnvApiBaseUrl();
}

export function setConfiguredApiBaseUrl(raw: string): string {
  const normalized = normalizeApiBaseUrl(raw);
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      if (normalized) {
        window.localStorage.setItem(API_BASE_URL_STORAGE_KEY, normalized);
      } else {
        window.localStorage.removeItem(API_BASE_URL_STORAGE_KEY);
      }
    }
  } catch {
    // Ignore storage write failures in restricted environments
  }
  return normalized;
}

/**
 * Resolves an API path (e.g. "/api/health" or "/api/generated/file.wav") against
 * the configured remote API base URL when running on a static host (such as GitHub Pages).
 */
export function resolveApiUrl(pathOrUrl: string, baseUrlOverride?: string): string {
  if (!pathOrUrl) return pathOrUrl;
  if (
    pathOrUrl.startsWith('http://') ||
    pathOrUrl.startsWith('https://') ||
    pathOrUrl.startsWith('blob:') ||
    pathOrUrl.startsWith('data:')
  ) {
    return pathOrUrl;
  }

  const base = baseUrlOverride !== undefined ? normalizeApiBaseUrl(baseUrlOverride) : getConfiguredApiBaseUrl();
  if (!base) return pathOrUrl;

  const normalizedPath = pathOrUrl.startsWith('/') ? pathOrUrl : `/${pathOrUrl}`;
  return `${base}${normalizedPath}`;
}

export function createStaticOfflineHealth(reason?: string): BackendHealth {
  return {
    nodeServer: 'offline',
    cloudEngine: 'offline',
    pythonEngine: 'offline',
    pythonEngineConfigured: false,
    activeBackend: 'offline',
    latencyMs: null,
    engineVersion: null,
    lastCheckedAt: new Date().toISOString(),
    error:
      reason ||
      'No VoiceForge Node.js API server detected at this origin (typical on static hosts like GitHub Pages). Configure a hosted VoiceForge server URL in Settings or run npm start locally.',
    supportedExportFormats: ['wav'],
    supportedSampleRates: [44100, 48000],
    supportedBitDepths: [16, 24],
  };
}
