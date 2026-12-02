import { validate } from 'class-validator';
import { plainToInstance } from 'class-transformer';
import { UpdateCoopDto } from '../coops/dto/update-coop.dto';
import { UpdateCoopSettingsDto } from '../coops/dto/mcp-update-coop-settings.dto';
import { canSetHideBranding } from '../coops/hide-branding';
import { coopAliasState, effectiveAliasEnabled } from './coop-alias';
import { isProEntitled } from './pro-entitlement';

describe('isProEntitled', () => {
  it('is true only for PROFESSIONAL', () => {
    expect(isProEntitled({ plan: 'PROFESSIONAL' })).toBe(true);
    expect(isProEntitled({ plan: 'ESSENTIALS' })).toBe(false);
    expect(isProEntitled({ plan: 'FREE' })).toBe(false);
    expect(isProEntitled({ plan: null })).toBe(false);
    expect(isProEntitled({})).toBe(false);
    expect(isProEntitled(null)).toBe(false);
    expect(isProEntitled(undefined)).toBe(false);
  });

  it('is the same check hide-branding uses', () => {
    for (const plan of ['PROFESSIONAL', 'ESSENTIALS', 'FREE', null, undefined, 'professional']) {
      expect(canSetHideBranding(plan)).toBe(isProEntitled({ plan }));
    }
  });
});

describe('effectiveAliasEnabled', () => {
  it('is true for a Pro coop that switched it on', () => {
    expect(effectiveAliasEnabled({ plan: 'PROFESSIONAL', aliasEnabled: true })).toBe(true);
  });

  it('is false after a downgrade, although the stored flag stays true', () => {
    expect(effectiveAliasEnabled({ plan: 'ESSENTIALS', aliasEnabled: true })).toBe(false);
    expect(effectiveAliasEnabled({ plan: 'FREE', aliasEnabled: true })).toBe(false);
  });

  it('is false when off, unknown or missing', () => {
    expect(effectiveAliasEnabled({ plan: 'PROFESSIONAL', aliasEnabled: false })).toBe(false);
    expect(effectiveAliasEnabled({ plan: 'PROFESSIONAL', aliasEnabled: null })).toBe(false);
    expect(effectiveAliasEnabled({ plan: 'PROFESSIONAL' })).toBe(false);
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
        plan: 'PROFESSIONAL',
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
    const state = coopAliasState({ slug: 'zukunftdorf', country: 'DE', plan: 'FREE' });
    expect(state.aliasHost).toBe('zukunftdorf.opencoop.eu');
    expect(state.cnameTarget).toBe('zukunftdorf.opencoop.eu');
    expect(state).toEqual(expect.objectContaining({ enabled: false, eligible: false }));
  });

  it('falls back to opencoop.be when the country is missing', () => {
    expect(coopAliasState({ slug: 'x', country: null }).aliasHost).toBe('x.opencoop.be');
  });

  it('reports a downgraded coop as requested but not enabled or eligible', () => {
    expect(
      coopAliasState({ slug: 'x', country: 'BE', plan: 'ESSENTIALS', aliasEnabled: true }),
    ).toEqual(expect.objectContaining({ enabled: false, requested: true, eligible: false }));
  });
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
