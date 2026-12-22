import type {
  RegisterExtractContent,
  RegisterExtractIdentity,
  RegisterExtractLine,
  RegisterExtractLocale,
} from '@opencoop/pdf-templates';
import { PartyEntry, entryParties } from './register-extract';

/**
 * Pure pseudonymisation of a stored extract's content for one erased member
 * (docs/register/extract-retention.md).
 *
 * Personal data in the content: a member's `identity` (name, residence, company
 * number, registered office) and the `counterparty.name` of a transfer line. Those
 * values of the erased member are replaced; everything else (member numbers,
 * amounts, dates, quantities, classes, sequence numbers, other members) stays.
 *
 * The content holds no shareholder ids, and member numbers are not unique. Which
 * member block and which counterparty is the erased member is therefore derived
 * from the register: every history line carries a sequence number, and the entry
 * with that number names its parties.
 */

/** Fixed per language. The member number stays next to it in the content. */
export const PSEUDONYM_LABELS: Record<RegisterExtractLocale, string> = {
  nl: '[gepseudonimiseerd]',
  fr: '[pseudonymisé]',
  de: '[pseudonymisiert]',
  en: '[pseudonymised]',
};

export interface LineParties {
  from: string | undefined;
  to: string | null;
}

/** Parties per register sequence number, resolved as the extract builder does. */
export function partiesBySequence(
  entries: (PartyEntry & { sequenceNumber: number })[],
): Map<number, LineParties> {
  const byId = new Map(entries.map((e) => [e.id, e]));
  return new Map(
    entries.map((e) => {
      const { from, to } = entryParties(e, byId);
      return [e.sequenceNumber, { from, to }];
    }),
  );
}

export interface PseudonymiseInput {
  targetShareholderId: string;
  /** The extract row's shareholderId: the member of a MEMBER extract, null for FULL. */
  extractShareholderId: string | null;
  parties: ReadonlyMap<number, LineParties>;
}

export interface PseudonymiseResult {
  content: RegisterExtractContent;
  /** Member blocks of the target that were pseudonymised (0 or 1). */
  memberBlocks: number;
  /** Transfer lines of other members whose counterparty name was the target's. */
  counterparties: number;
}

/**
 * Returns a copy of `content` with the target's personal data replaced. Content
 * without the target comes back equal to the input. Running it again on its own
 * output changes nothing. Throws when a line's sequence number is not in `parties`:
 * a guess could leave personal data behind.
 */
export function pseudonymiseExtractContent(
  input: RegisterExtractContent,
  { targetShareholderId, extractShareholderId, parties }: PseudonymiseInput,
): PseudonymiseResult {
  if (input?.version !== 1 || !Array.isArray(input.members)) {
    throw new Error(`Unsupported register extract content version ${String(input?.version)}`);
  }
  const content: RegisterExtractContent = structuredClone(input);
  const label = PSEUDONYM_LABELS[content.language] ?? PSEUDONYM_LABELS.en;
  const pseudonym: RegisterExtractIdentity = {
    name: label,
    residence: null,
    companyNumber: null,
    registeredOffice: null,
  };

  const partiesOf = (line: RegisterExtractLine): LineParties => {
    const p = parties.get(line.sequenceNumber);
    if (!p) throw new Error(`No register entry with sequence number ${line.sequenceNumber}`);
    return p;
  };
  const holderOf = (line: RegisterExtractLine) => {
    const p = partiesOf(line);
    return line.direction === 'IN' ? p.to : p.from;
  };
  const counterpartyOf = (line: RegisterExtractLine) => {
    const p = partiesOf(line);
    return line.direction === 'OUT' ? p.to : p.from;
  };

  let memberBlocks = 0;
  let counterparties = 0;
  for (const member of content.members) {
    // A FULL block is attributed through its history lines. Without lines the block could
    // belong to the target, so refuse rather than leave personal data behind.
    if (content.scope === 'FULL' && member.history.length === 0) {
      throw new Error(
        `Cannot attribute a member block without history (member number ${member.memberNumber ?? 'none'})`,
      );
    }
    const isTarget =
      content.scope === 'MEMBER'
        ? extractShareholderId === targetShareholderId
        : member.history.some((line) => holderOf(line) === targetShareholderId);
    if (isTarget) {
      member.identity = { ...pseudonym };
      memberBlocks += 1;
      continue;
    }
    for (const line of member.history) {
      if (line.counterparty && counterpartyOf(line) === targetShareholderId) {
        line.counterparty = { memberNumber: line.counterparty.memberNumber, name: label };
        counterparties += 1;
      }
    }
  }
  return { content, memberBlocks, counterparties };
}
