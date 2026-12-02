import { validate } from 'class-validator';
import { plainToInstance } from 'class-transformer';
import { UpdateCoopDto } from '../coops/dto/update-coop.dto';
import { UpdateCoopSettingsDto } from '../coops/dto/mcp-update-coop-settings.dto';
import { coopAliasState, effectiveAliasEnabled } from './coop-alias';
import {
  ENTITLED_STATES,
  ENTITLEMENT,
  NOT_ENTITLED_STATES,
} from '../../test-utils/pro-entitlement';

describe('effectiveAliasEnabled', () => {
  it.each(ENTITLED_STATES)('is true for %s that switched it on', (state) => {
    expect(effectiveAliasEnabled({ ...ENTITLEMENT[state], aliasEnabled: true })).toBe(true);
  });

  it.each(NOT_ENTITLED_STATES)('is false for %s, although the stored flag stays true', (state) => {
    expect(effectiveAliasEnabled({ ...ENTITLEMENT[state], aliasEnabled: true })).toBe(false);
  });

  it('is false when off, unknown or missing', () => {
    expect(effectiveAliasEnabled({ ...ENTITLEMENT.pro, aliasEnabled: false })).toBe(false);
    expect(effectiveAliasEnabled({ ...ENTITLEMENT.pro, aliasEnabled: null })).toBe(false);
    expect(effectiveAliasEnabled({ ...ENTITLEMENT.pro })).toBe(false);
    expect(effectiveAliasEnabled(null)).toBe(false);
    expect(effectiveAliasEnabled(undefined)).toBe(false);
  });
});

describe('coopAliasState', () => {
  it('uses opencoop.be for a Belgian coop', () => {
    expect(
      coopAliasState({
        slug: 'bronsgroen',
        country: 'BE',
        ...ENTITLEMENT.pro,
        aliasEnabled: true,
      }),
    ).toEqual({
      aliasHost: 'bronsgroen.opencoop.be',
      cnameTarget: 'bronsgroen.opencoop.be',
      enabled: true,
      requested: true,
      eligible: true,
    });
  });

  it('uses opencoop.eu for a coop outside Belgium', () => {
    const state = coopAliasState({ slug: 'zukunftdorf', country: 'DE', ...ENTITLEMENT.free });
    expect(state.aliasHost).toBe('zukunftdorf.opencoop.eu');
    expect(state.cnameTarget).toBe('zukunftdorf.opencoop.eu');
    expect(state).toEqual(expect.objectContaining({ enabled: false, eligible: false }));
  });

  it('falls back to opencoop.be when the country is missing', () => {
    expect(coopAliasState({ slug: 'x', country: null, ...ENTITLEMENT.free }).aliasHost).toBe(
      'x.opencoop.be',
    );
  });

  it.each(['essentials', 'proLapsed', 'proTrialExpired'] as const)(
    'reports %s as requested but not enabled or eligible',
    (state) => {
      expect(
        coopAliasState({ slug: 'x', country: 'BE', ...ENTITLEMENT[state], aliasEnabled: true }),
      ).toEqual(expect.objectContaining({ enabled: false, requested: true, eligible: false }));
    },
  );
});

describe('aliasEnabled is not a general settings field', () => {
  const strict = { whitelist: true, forbidNonWhitelisted: true };

  it('is refused by UpdateCoopDto', async () => {
    const errors = await validate(plainToInstance(UpdateCoopDto, { aliasEnabled: true }), strict);
    expect(errors.some((e) => e.property === 'aliasEnabled')).toBe(true);
  });

  it('is refused by the MCP settings DTO', async () => {
    const errors = await validate(
      plainToInstance(UpdateCoopSettingsDto, { aliasEnabled: true }),
      strict,
    );
    expect(errors.some((e) => e.property === 'aliasEnabled')).toBe(true);
  });
});
