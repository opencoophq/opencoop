import { validate } from 'class-validator';
import { plainToInstance } from 'class-transformer';
import { UpdateCoopDto } from './update-coop.dto';

describe('UpdateCoopDto charge-card fields', () => {
  async function errorsFor(payload: Record<string, unknown>) {
    return validate(plainToInstance(UpdateCoopDto, payload));
  }

  it('accepts the Bronsgroen values', async () => {
    expect(
      await errorsFor({
        chargeCardsEnabled: true,
        chargeCardFee: 6,
        chargeCardReplacementFee: 12,
        chargeCardVatRate: 21,
      }),
    ).toHaveLength(0);
  });

  it('rejects a zero fee', async () => {
    const errors = await errorsFor({ chargeCardFee: 0 });
    expect(errors.some((e) => e.property === 'chargeCardFee')).toBe(true);
  });

  it('rejects a fee with more than two decimals', async () => {
    const errors = await errorsFor({ chargeCardReplacementFee: 12.005 });
    expect(errors.some((e) => e.property === 'chargeCardReplacementFee')).toBe(true);
  });

  it('accepts numeric Brevo list ids and null, and rejects anything else', async () => {
    expect(
      await errorsFor({
        brevoMembersListId: '3',
        brevoResignedListId: '9',
        brevoProspectsListId: '42',
      }),
    ).toHaveLength(0);
    expect(
      await errorsFor({
        brevoMembersListId: null,
        brevoResignedListId: null,
        brevoProspectsListId: null,
      }),
    ).toHaveLength(0);
    const errors = await errorsFor({
      brevoMembersListId: '3a',
      brevoResignedListId: 'list-9',
      brevoProspectsListId: 42,
    });
    expect(errors.find((e) => e.property === 'brevoMembersListId')?.constraints?.matches).toBe(
      'Brevo list id must contain only digits',
    );
    expect(errors.find((e) => e.property === 'brevoResignedListId')?.constraints?.matches).toBe(
      'Brevo list id must contain only digits',
    );
    expect(errors.some((e) => e.property === 'brevoProspectsListId')).toBe(true);
  });

  it('rejects a VAT rate above 100', async () => {
    const errors = await errorsFor({ chargeCardVatRate: 121 });
    expect(errors.some((e) => e.property === 'chargeCardVatRate')).toBe(true);
  });
});

describe('UpdateCoopDto smtpPort', () => {
  async function portErrors(smtpPort: unknown) {
    const errors = await validate(plainToInstance(UpdateCoopDto, { smtpPort }));
    return errors.filter((e) => e.property === 'smtpPort');
  }

  it('accepts a whole number and an omitted port', async () => {
    expect(await portErrors(587)).toHaveLength(0);
    expect(await portErrors(undefined)).toHaveLength(0);
  });

  it('rejects a fractional or non-numeric port', async () => {
    expect(await portErrors(587.5)).toHaveLength(1);
    expect(await portErrors('abc')).toHaveLength(1);
  });
});

describe('UpdateCoopDto statutory voting rule fields', () => {
  async function errorsOn(payload: Record<string, unknown>) {
    const errors = await validate(plainToInstance(UpdateCoopDto, payload));
    return errors.map((e) => e.property);
  }

  it('accepts a cap of more than 0 and at most 100 with 2 decimals', async () => {
    for (const votingCapPercent of [0.01, 10, 33.33, 100]) {
      expect(await errorsOn({ votingCapPercent })).toEqual([]);
    }
  });

  it('rejects 0, negatives, more than 100, 3 decimals, NaN and strings', async () => {
    for (const votingCapPercent of [0, -5, 100.01, 10.005, NaN, '10']) {
      expect(await errorsOn({ votingCapPercent })).toEqual(['votingCapPercent']);
    }
  });

  it('accepts the two bases and rejects anything else', async () => {
    expect(await errorsOn({ votingCapBasis: 'PRESENT_OR_REPRESENTED' })).toEqual([]);
    expect(await errorsOn({ votingCapBasis: 'ALL_VOTES' })).toEqual([]);
    expect(await errorsOn({ votingCapBasis: 'PRESENT' })).toEqual(['votingCapBasis']);
  });

  it('requires booleans for the switches', async () => {
    expect(
      await errorsOn({
        votingCapEnabled: true,
        votingCapIncludesProxies: false,
        suspendVotesOnUnpaidCall: true,
      }),
    ).toEqual([]);
    expect(
      (await errorsOn({ votingCapEnabled: 'yes', suspendVotesOnUnpaidCall: 1 })).sort(),
    ).toEqual(['suspendVotesOnUnpaidCall', 'votingCapEnabled']);
  });
});
