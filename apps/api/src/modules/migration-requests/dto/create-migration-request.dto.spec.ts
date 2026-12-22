import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { CreateMigrationRequestDto } from './create-migration-request.dto';

const OPTIONS = { whitelist: true, forbidNonWhitelisted: true };

async function errorsFor(body: Record<string, unknown>) {
  const errors = await validate(plainToInstance(CreateMigrationRequestDto, body), OPTIONS);
  return errors.map((e) => e.property);
}

const BASE = { name: 'Ada', email: 'ada@example.com', coopName: 'Zonnecoop' };

describe('CreateMigrationRequestDto', () => {
  it('migration form: requires a message', async () => {
    expect(await errorsFor(BASE)).toEqual(['message']);
    expect(await errorsFor({ ...BASE, message: 'We use Excel.' })).toEqual([]);
  });

  it('contact page: a topic makes the message optional', async () => {
    expect(await errorsFor({ ...BASE, topic: 'demo' })).toEqual([]);
    expect(await errorsFor({ ...BASE, topic: 'other', message: 'Hello' })).toEqual([]);
  });

  it('contact page: an empty message string is still rejected', async () => {
    expect(await errorsFor({ ...BASE, topic: 'migration', message: '' })).toEqual(['message']);
  });

  it('rejects an unknown topic', async () => {
    expect(await errorsFor({ ...BASE, topic: 'pricing' })).toEqual(['topic']);
  });

  it('still requires name, email and cooperative', async () => {
    expect(await errorsFor({ topic: 'demo' })).toEqual(['name', 'email', 'coopName']);
  });
});
