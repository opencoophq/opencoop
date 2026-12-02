// documents.service pulls in @react-pdf/renderer (ESM-only) through CoopsService.
jest.mock('../documents/documents.service', () => ({
  DocumentsService: class DocumentsServiceMock {},
}));
jest.mock('@sentry/nestjs', () => ({ captureException: jest.fn() }));

import { ArgumentMetadata, BadRequestException, ValidationPipe } from '@nestjs/common';
import { CreateCoopDto } from '../coops/dto/create-coop.dto';
import { UpdateCoopDto } from '../coops/dto/update-coop.dto';
import { CoopsService } from '../coops/coops.service';
import { SystemUpdateCoopDto } from './dto/system-update-coop.dto';

// The same options as the global pipe in main.ts.
const pipe = new ValidationPipe({
  whitelist: true,
  forbidNonWhitelisted: true,
  transform: true,
  transformOptions: { enableImplicitConversion: true },
});

const body = (metatype: ArgumentMetadata['metatype']): ArgumentMetadata => ({
  type: 'body',
  metatype,
});

describe('Coop country: who may set it', () => {
  describe('system admin (POST /system/coops, CreateCoopDto)', () => {
    it('normalises the code to upper case', async () => {
      const dto = await pipe.transform(
        { slug: 'zukunftdorf', name: 'Zukunftdorf', country: 'de' },
        body(CreateCoopDto),
      );
      expect(dto.country).toBe('DE');
    });

    it('leaves country unset when omitted, so the column default BE applies', async () => {
      const dto = await pipe.transform(
        { slug: 'zonnecoop', name: 'Zonnecoop' },
        body(CreateCoopDto),
      );
      expect(dto.country).toBeUndefined();
    });

    it('refuses a value that is not an assigned ISO alpha-2 code', async () => {
      await expect(
        pipe.transform(
          { slug: 'zonnecoop', name: 'Zonnecoop', country: 'Belgium' },
          body(CreateCoopDto),
        ),
      ).rejects.toBeInstanceOf(BadRequestException);
    });
  });

  describe('system admin (PUT /system/coops/:id, SystemUpdateCoopDto)', () => {
    it('accepts and normalises country', async () => {
      const dto = await pipe.transform({ country: ' nl ' }, body(SystemUpdateCoopDto));
      expect(dto.country).toBe('NL');
    });

    it('accepts the body the system coops dialog sends on edit', async () => {
      const dto = await pipe.transform(
        { name: 'Zonnecoop', country: 'LU', emailEnabled: true, pontoEnabled: false },
        body(SystemUpdateCoopDto),
      );
      expect(dto).toMatchObject({ name: 'Zonnecoop', country: 'LU' });
    });

    it('refuses a slug: a slug never changes through this route', async () => {
      await expect(
        pipe.transform({ slug: 'other', country: 'BE' }, body(SystemUpdateCoopDto)),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('refuses an invalid code', async () => {
      await expect(
        pipe.transform({ country: 'XX' }, body(SystemUpdateCoopDto)),
      ).rejects.toBeInstanceOf(BadRequestException);
    });
  });

  describe('country: null (the column is NOT NULL)', () => {
    it.each([
      ['CreateCoopDto', CreateCoopDto, { slug: 'zonnecoop', name: 'Zonnecoop', country: null }],
      ['SystemUpdateCoopDto', SystemUpdateCoopDto, { country: null }],
    ])('is refused with a 400 by %s', async (_name, metatype, value) => {
      await expect(pipe.transform(value, body(metatype))).rejects.toBeInstanceOf(
        BadRequestException,
      );
    });
  });

  describe('coop admin (PUT /admin/coops/:coopId/settings, UpdateCoopDto)', () => {
    it('refuses country with a 400 (forbidNonWhitelisted)', async () => {
      await expect(
        pipe.transform({ name: 'Zonnecoop', country: 'NL' }, body(UpdateCoopDto)),
      ).rejects.toBeInstanceOf(BadRequestException);
    });
  });

  describe('CoopsService.update', () => {
    it('writes the country and audits the change', async () => {
      const prisma = {
        coop: {
          findUnique: jest.fn().mockResolvedValue({ id: 'c1', country: 'BE' }),
          update: jest.fn(async ({ data }: { data: object }) => ({ id: 'c1', ...data })),
        },
      };
      const auditService = {
        diff: jest.fn().mockReturnValue([{ field: 'country', oldValue: 'BE', newValue: 'NL' }]),
        log: jest.fn().mockResolvedValue(undefined),
      };
      const service = new CoopsService(
        prisma as never,
        {} as never,
        {} as never,
        auditService as never,
        {} as never,
        {} as never,
        { assertFeature: jest.fn() } as never,
      );

      const dto = await pipe.transform({ country: 'nl' }, body(SystemUpdateCoopDto));
      await service.update('c1', dto, 'sysadmin-1');

      expect(prisma.coop.update).toHaveBeenCalledWith({
        where: { id: 'c1' },
        data: { country: 'NL' },
        select: { id: true },
      });
      expect(auditService.diff).toHaveBeenCalledWith(
        { id: 'c1', country: 'BE' },
        { country: 'NL' },
      );
      expect(auditService.log).toHaveBeenCalledWith(
        expect.objectContaining({
          entity: 'Coop',
          action: 'UPDATE',
          actorId: 'sysadmin-1',
          changes: [{ field: 'country', oldValue: 'BE', newValue: 'NL' }],
        }),
      );
    });
  });
});
