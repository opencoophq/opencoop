import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { CreateCoopDto } from '../../modules/coops/dto/create-coop.dto';
import { OnboardingDto } from '../../modules/auth/dto/onboarding.dto';

describe('IsNotReservedCoopSlug', () => {
  it('rejects a reserved slug when a system admin creates a coop', async () => {
    const dto = plainToInstance(CreateCoopDto, { slug: 'blog', name: 'Blog Coop' });
    const errors = await validate(dto);
    expect(errors.find((e) => e.property === 'slug')?.constraints).toHaveProperty(
      'isNotReservedCoopSlug',
    );
  });

  it('rejects a reserved slug at onboarding', async () => {
    const dto = plainToInstance(OnboardingDto, { coopSlug: 'nieuwsbrief' });
    const errors = await validate(dto);
    expect(errors.find((e) => e.property === 'coopSlug')?.constraints).toHaveProperty(
      'isNotReservedCoopSlug',
    );
  });

  it('accepts an ordinary slug', async () => {
    const dto = plainToInstance(CreateCoopDto, { slug: 'zonnecoop', name: 'Zonnecoop' });
    const errors = await validate(dto);
    expect(errors.filter((e) => e.property === 'slug')).toEqual([]);
  });

  it.each(['acc', 'acc-foo', 'api-x', 'mcp-acc', 'proxy-fallback', 'www', 'docs', 'nieuws'])(
    'rejects the platform host name %s at onboarding and system create',
    async (slug) => {
      const onboarding = await validate(plainToInstance(OnboardingDto, { coopSlug: slug }));
      expect(onboarding.find((e) => e.property === 'coopSlug')?.constraints).toHaveProperty(
        'isNotReservedCoopSlug',
      );
      const create = await validate(plainToInstance(CreateCoopDto, { slug, name: 'X Coop' }));
      expect(create.find((e) => e.property === 'slug')?.constraints).toHaveProperty(
        'isNotReservedCoopSlug',
      );
    },
  );

  it('accepts a slug that only starts with the letters of a prefix', async () => {
    const dto = plainToInstance(CreateCoopDto, { slug: 'accountants', name: 'Accountants' });
    const errors = await validate(dto);
    expect(errors.filter((e) => e.property === 'slug')).toEqual([]);
  });

  it.each(['-x-coop', 'a--b', 'coop-'])(
    'rejects the malformed slug %s at system create',
    async (slug) => {
      const errors = await validate(plainToInstance(CreateCoopDto, { slug, name: 'X Coop' }));
      expect(errors.find((e) => e.property === 'slug')?.constraints).toHaveProperty('matches');
    },
  );
});
