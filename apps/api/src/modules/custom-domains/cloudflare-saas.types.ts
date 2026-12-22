/**
 * Narrowed public shapes of the Cloudflare custom hostnames API. Status fields
 * stay `string` because Cloudflare adds values over time.
 */
export const CUSTOM_HOSTNAME_ACTIVE = 'active';

export interface ValidationRecord {
  status?: string;
  txtName?: string;
  txtValue?: string;
  httpUrl?: string;
  httpBody?: string;
  cname?: string;
  cnameTarget?: string;
}

export interface CustomHostnameSsl {
  id: string | null;
  status: string | null;
  method: string | null;
  type: string | null;
  validationRecords: ValidationRecord[];
  validationErrors: string[];
}

export interface CustomHostname {
  id: string;
  hostname: string;
  status: string;
  ssl: CustomHostnameSsl | null;
  verificationErrors: string[];
  ownershipVerification: { type: string; name: string; value: string } | null;
  ownershipVerificationHttp: { httpUrl: string; httpBody: string } | null;
  /** null: Cloudflare routes the host to the zone's fallback origin (prod). */
  customOriginServer: string | null;
  createdAt: string | null;
}

export interface CustomHostnameList {
  items: CustomHostname[];
  page: number;
  perPage: number;
  totalCount: number;
  totalPages: number;
}

export type MinTlsVersion = '1.0' | '1.1' | '1.2' | '1.3';

export interface CreateCustomHostnameOptions {
  /** Defaults to '1.2'. */
  minTlsVersion?: MinTlsVersion;
  customMetadata?: Record<string, string>;
}

/**
 * Cloudflare rejects `id` combined with any other filter (HTTP 400, code 1438),
 * so the two shapes are exclusive.
 */
export type ListCustomHostnamesFilter =
  | {
      hostname?: string;
      id?: never;
      page?: number;
      /** Capped at 50. */
      perPage?: number;
    }
  | { id: string; hostname?: never; page?: never; perPage?: never };

export interface DeleteCustomHostnameResult {
  id: string;
  /** True when Cloudflare answered 404: the hostname was already gone. */
  alreadyGone: boolean;
}
