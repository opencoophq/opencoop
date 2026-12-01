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
});
