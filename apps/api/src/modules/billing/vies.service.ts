import { Injectable, Logger } from '@nestjs/common';

/** Result of a VIES check. UNAVAILABLE means VIES or the member state did not answer. */
export type ViesResult = 'VALID' | 'INVALID' | 'UNAVAILABLE';

const VIES_URL = 'https://ec.europa.eu/taxation_customs/vies/rest-api/check-vat-number';
const VIES_TIMEOUT_MS = 8000;

/**
 * Checks an EU VAT number against VIES, the European Commission's free VAT
 * number service. No account, no key. VIES is often slow or down per member
 * state, so a failure is UNAVAILABLE, never INVALID.
 */
@Injectable()
export class ViesService {
  private readonly logger = new Logger(ViesService.name);

  /** `vatNumber` is normalised, with its 2-letter prefix (EL for Greece). */
  async check(vatNumber: string): Promise<ViesResult> {
    const countryCode = vatNumber.slice(0, 2);
    const number = vatNumber.slice(2);
    try {
      const res = await fetch(VIES_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ countryCode, vatNumber: number }),
        signal: AbortSignal.timeout(VIES_TIMEOUT_MS),
      });
      if (!res.ok) {
        this.logger.warn(`VIES answered HTTP ${res.status} for ${countryCode}`);
        return 'UNAVAILABLE';
      }
      const body = (await res.json()) as {
        valid?: unknown;
        userError?: unknown;
        errorWrappers?: unknown;
      };
      if (Array.isArray(body.errorWrappers) && body.errorWrappers.length > 0) {
        this.logger.warn(`VIES error for ${countryCode}: ${JSON.stringify(body.errorWrappers)}`);
        return 'UNAVAILABLE';
      }
      if (body.valid === true) return 'VALID';
      // userError is VALID / INVALID on a real answer, an error code otherwise
      // (MS_UNAVAILABLE, TIMEOUT, MS_MAX_CONCURRENT_REQ, ...).
      if (body.valid === false && (body.userError === undefined || body.userError === 'INVALID')) {
        return 'INVALID';
      }
      this.logger.warn(`VIES gave no answer for ${countryCode}: ${String(body.userError)}`);
      return 'UNAVAILABLE';
    } catch (err) {
      this.logger.warn(`VIES request failed for ${countryCode}: ${(err as Error).message}`);
      return 'UNAVAILABLE';
    }
  }
}
