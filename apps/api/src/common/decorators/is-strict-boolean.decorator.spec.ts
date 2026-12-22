import 'reflect-metadata';
import { ValidationPipe } from '@nestjs/common';
import { IsStrictBoolean } from './is-strict-boolean.decorator';
import { SetCoopAliasDto } from '../../modules/custom-domains/dto/set-coop-alias.dto';
import { UpdateCoopDto } from '../../modules/coops/dto/update-coop.dto';
import { SystemUpdateCoopDto } from '../../modules/system/dto/system-update-coop.dto';

// The options of the global pipe in main.ts.
const pipe = new ValidationPipe({
  whitelist: true,
  forbidNonWhitelisted: true,
  transform: true,
  transformOptions: { enableImplicitConversion: true },
});

async function parse(metatype: new () => object, body: Record<string, unknown>) {
  return pipe.transform(body, { type: 'body', metatype });
}

async function status(metatype: new () => object, body: Record<string, unknown>) {
  try {
    await parse(metatype, body);
    return 200;
  } catch (error) {
    return (error as { getStatus(): number }).getStatus();
  }
}

class RequiredFlag {
  @IsStrictBoolean()
  flag!: boolean;
}

describe('IsStrictBoolean', () => {
  it.each([
    [true, true],
    ['true', true],
    [false, false],
    ['false', false],
  ])('maps %p to %p', async (input, expected) => {
    await expect(parse(RequiredFlag, { flag: input })).resolves.toEqual({ flag: expected });
  });

  it.each(['yes', 'no', '1', '0', 1, 0, '', 'FALSE', null, undefined, {}, []])(
    'refuses %p with 400',
    async (input) => {
      expect(await status(RequiredFlag, { flag: input })).toBe(400);
    },
  );
});

// The boolean fields added by the custom-domain work (#339-#360).
describe.each([
  ['SetCoopAliasDto.enabled', SetCoopAliasDto, 'enabled', false],
  ['UpdateCoopDto.hideBranding', UpdateCoopDto, 'hideBranding', true],
  ['SystemUpdateCoopDto.hideBranding', SystemUpdateCoopDto, 'hideBranding', true],
] as const)('%s', (_name, dto, field, optional) => {
  it('keeps the string "false" false', async () => {
    await expect(parse(dto, { [field]: 'false' })).resolves.toMatchObject({ [field]: false });
  });

  it('keeps boolean false false', async () => {
    await expect(parse(dto, { [field]: false })).resolves.toMatchObject({ [field]: false });
  });

  it('accepts true and "true"', async () => {
    await expect(parse(dto, { [field]: true })).resolves.toMatchObject({ [field]: true });
    await expect(parse(dto, { [field]: 'true' })).resolves.toMatchObject({ [field]: true });
  });

  it.each(['yes', 'on', 1, 0, null])('refuses %p with 400', async (input) => {
    expect(await status(dto, { [field]: input })).toBe(400);
  });

  it(optional ? 'may be absent' : 'is required', async () => {
    expect(await status(dto, {})).toBe(optional ? 200 : 400);
  });
});
