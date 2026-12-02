/**
 * OpenCoop's own proof that a coop controls its custom host (CD-9, #327).
 *
 * Cloudflare validates the hostname and the certificate. It does not say which
 * coop owns the host. So each claim gets a random token, and the coop publishes
 * it as a TXT record at `_opencoop-challenge.<host>`. The token lives only on
 * that coop's row and is dropped on release, so a later claimant needs its own.
 */

import { Resolver } from 'node:dns/promises';
import { Injectable } from '@nestjs/common';
import {
  lookupTxtValue,
  proofHost,
  type ProofResult,
  type TxtResolver,
} from '../email/sender-domain-proof';

const CUSTOM_DOMAIN_PROOF_PREFIX = 'opencoop-domain-verification=';

export interface CustomDomainProofTxt {
  name: string;
  value: string;
}

/** The TXT record the coop adds: same host label as the sender domain proof. */
export function customDomainProofTxt(host: string, token: string): CustomDomainProofTxt {
  return { name: proofHost(host), value: `${CUSTOM_DOMAIN_PROOF_PREFIX}${token}` };
}

/** ok: token found. absent: DNS answered without it. error: no DNS answer. */
export async function lookupCustomDomainProof(
  host: string,
  token: string | null | undefined,
  resolveTxt: TxtResolver,
): Promise<ProofResult> {
  if (!token) return 'absent';
  const txt = customDomainProofTxt(host, token);
  return lookupTxtValue(txt.name, txt.value, resolveTxt);
}

@Injectable()
export class CustomDomainProofChecker {
  private readonly resolver = new Resolver({ timeout: 4000, tries: 2 });

  check(host: string, token: string | null | undefined): Promise<ProofResult> {
    return lookupCustomDomainProof(host, token, (name) => this.resolver.resolveTxt(name));
  }
}
