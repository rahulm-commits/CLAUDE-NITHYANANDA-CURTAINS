export const PHONE_ERROR_MESSAGE = 'Enter a 10-digit phone number';

export type PhoneValidationResult =
  | { ok: true; value: string | null; digits: string | null }
  | { ok: false; error: string };

/**
 * Cleans pasted or typed phone text for display inside the input.
 * Keeps only digits (and removes common prefixes like +91, 91, or leading 0
 * once the pasted text has more than 10 digits) so letters and symbols cannot be entered.
 */
export function sanitizePhoneInput(raw: string): string {
  const digitsOnly = String(raw || '').replace(/\D+/g, '');
  if (!digitsOnly) return '';
  if (digitsOnly.length === 12 && digitsOnly.startsWith('91')) {
    return digitsOnly.slice(2);
  }
  if (digitsOnly.length === 11 && digitsOnly.startsWith('0')) {
    return digitsOnly.slice(1);
  }
  if (digitsOnly.length > 12 && digitsOnly.startsWith('91')) {
    return digitsOnly.slice(2, 12);
  }
  return digitsOnly.slice(0, 10);
}

/**
 * Shared client + server validation function for every customer phone & alternate phone.
 * Accepts:
 *  - 10 digits: 9876543210
 *  - +91 with 10 digits: +91 98765 43210
 *  - 91 prefix with 10 digits: 91-9876543210
 *  - 0 prefix with 10 digits: 09876543210
 * Stores one standard format: "+91" followed by 10 digits (e.g. "+919876543210").
 */
export function validateAndNormalizePhone(
  raw: string | null | undefined,
  options?: { required?: boolean }
): PhoneValidationResult {
  const required = Boolean(options?.required);
  const str = typeof raw === 'string' ? raw.trim() : '';

  if (!str) {
    if (required) {
      return { ok: false, error: PHONE_ERROR_MESSAGE };
    }
    return { ok: true, value: null, digits: null };
  }

  // Strip spaces, dashes, parentheses, dots
  const stripped = str.replace(/[\s\-().]/g, '');

  // Reject any characters other than digits or a single leading '+'
  if (!/^\+?\d+$/.test(stripped)) {
    return { ok: false, error: PHONE_ERROR_MESSAGE };
  }

  let national = '';
  if (stripped.startsWith('+')) {
    if (!stripped.startsWith('+91') || stripped.length !== 13) {
      return { ok: false, error: PHONE_ERROR_MESSAGE };
    }
    national = stripped.slice(3);
  } else if (stripped.length === 10) {
    national = stripped;
  } else if (stripped.length === 12 && stripped.startsWith('91')) {
    national = stripped.slice(2);
  } else if (stripped.length === 11 && stripped.startsWith('0')) {
    national = stripped.slice(1);
  } else {
    return { ok: false, error: PHONE_ERROR_MESSAGE };
  }

  if (!/^\d{10}$/.test(national)) {
    return { ok: false, error: PHONE_ERROR_MESSAGE };
  }

  return {
    ok: true,
    value: `+91${national}`,
    digits: national,
  };
}

export function isValidStoredPhone(raw: string | null | undefined): boolean {
  if (!raw || !raw.trim()) return false;
  return validateAndNormalizePhone(raw, { required: true }).ok;
}

/**
 * Formats a stored or raw phone number for display as "+91 98765 43210".
 * Legacy invalid records are returned untouched so staff can inspect and correct them.
 */
export function formatPhoneDisplay(raw: string | null | undefined): string {
  if (!raw) return '';
  const result = validateAndNormalizePhone(raw, { required: true });
  if (!result.ok || !result.digits) return raw;
  return `+91 ${result.digits.slice(0, 5)} ${result.digits.slice(5)}`;
}

export function getPhoneHref(raw: string | null | undefined): string | null {
  const result = validateAndNormalizePhone(raw, { required: true });
  if (!result.ok || !result.value) return null;
  return `tel:${result.value}`;
}

export function getWhatsAppHref(raw: string | null | undefined): string | null {
  const result = validateAndNormalizePhone(raw, { required: true });
  if (!result.ok || !result.digits) return null;
  return `https://wa.me/91${result.digits}`;
}

export function extractPhoneSearchDigits(raw: string): string {
  return String(raw || '').replace(/\D+/g, '');
}

export function normalizeNameForMatch(name: string): string {
  return String(name || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
}

export function isValidPhoneInputQuery(raw: string): boolean {
  const digits = raw.replace(/\D+/g, '');
  return digits.length >= 6 && /^[\d\s+\-().]+$/.test(raw.trim());
}
