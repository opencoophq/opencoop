import { Test } from '@nestjs/testing';
import { ForbiddenException } from '@nestjs/common';
import { MeetingsService } from './meetings.service';
import { PrismaService } from '../../prisma/prisma.service';
import { validate } from 'class-validator';
import { plainToInstance } from 'class-transformer';
import { UpdateMeetingDto } from './dto/update-meeting.dto';

type MeetingMock = {
  findFirst: jest.Mock;
  create: jest.Mock;
  update: jest.Mock;
  delete: jest.Mock;
  findMany: jest.Mock;
};

describe('MeetingsService', () => {
  let service: MeetingsService;
  let prisma: { meeting: MeetingMock };

  beforeEach(async () => {
    prisma = {
      meeting: {
        findFirst: jest.fn(),
        create: jest.fn(),
        update: jest.fn(),
        delete: jest.fn(),
        findMany: jest.fn(),
      },
    };
    const moduleRef = await Test.createTestingModule({
      providers: [MeetingsService, { provide: PrismaService, useValue: prisma }],
    }).compile();
    service = moduleRef.get(MeetingsService);
  });

  it('refuses to delete non-DRAFT meetings', async () => {
    prisma.meeting.findFirst.mockResolvedValue({
      id: 'm1',
      coopId: 'c1',
      status: 'CONVOKED',
    });
    await expect(service.delete('c1', 'm1')).rejects.toThrow(ForbiddenException);
    expect(prisma.meeting.delete).not.toHaveBeenCalled();
  });

  it('deletes DRAFT meetings', async () => {
    prisma.meeting.findFirst.mockResolvedValue({
      id: 'm1',
      coopId: 'c1',
      status: 'DRAFT',
    });
    prisma.meeting.delete.mockResolvedValue({});
    await service.delete('c1', 'm1');
    expect(prisma.meeting.delete).toHaveBeenCalledWith({ where: { id: 'm1' } });
  });

  describe('recordDate (peildatum)', () => {
    const row = (recordDate: Date | null) => ({
      id: 'm1',
      coopId: 'c1',
      status: 'DRAFT',
      recordDate,
    });

    it('stores YYYY-MM-DD as a DATE and returns it as YYYY-MM-DD', async () => {
      prisma.meeting.create.mockImplementation(async ({ data }) => ({ id: 'm1', ...data }));

      const result = await service.create('c1', {
        type: 'ANNUAL',
        title: 'AV',
        scheduledAt: '2026-05-09T08:00:00.000Z',
        format: 'PHYSICAL',
        recordDate: '2026-05-01',
      } as never);

      expect(prisma.meeting.create.mock.calls[0][0].data.recordDate).toEqual(
        new Date('2026-05-01T00:00:00.000Z'),
      );
      expect(result.recordDate).toBe('2026-05-01');
    });

    it('defaults to null on create', async () => {
      prisma.meeting.create.mockImplementation(async ({ data }) => ({ id: 'm1', ...data }));
      await service.create('c1', {
        type: 'ANNUAL',
        title: 'AV',
        scheduledAt: '2026-05-09T08:00:00.000Z',
        format: 'PHYSICAL',
      } as never);
      expect(prisma.meeting.create.mock.calls[0][0].data.recordDate).toBeNull();
    });

    it('clears it with null and leaves it alone when absent on update', async () => {
      prisma.meeting.findFirst.mockResolvedValue(row(new Date('2026-05-01T00:00:00.000Z')));
      prisma.meeting.update.mockImplementation(async ({ data }) => ({
        ...row(null),
        ...data,
      }));

      const cleared = await service.update('c1', 'm1', { recordDate: null });
      expect(prisma.meeting.update.mock.calls[0][0].data.recordDate).toBeNull();
      expect(cleared.recordDate).toBeNull();

      await service.update('c1', 'm1', { title: 'Nieuw' });
      expect(prisma.meeting.update.mock.calls[1][0].data.recordDate).toBeUndefined();
    });

    it('returns it as YYYY-MM-DD from get', async () => {
      prisma.meeting.findFirst.mockResolvedValue(row(new Date('2026-04-30T00:00:00.000Z')));
      expect((await service.get('c1', 'm1')).recordDate).toBe('2026-04-30');
    });
  });

  describe('CreateMeetingDto.recordDate', () => {
    const errorsFor = async (recordDate: unknown) =>
      (await validate(plainToInstance(UpdateMeetingDto, { recordDate }))).map((e) => e.property);

    it('accepts a calendar day, null, or nothing', async () => {
      expect(await errorsFor('2026-05-01')).toEqual([]);
      expect(await errorsFor(null)).toEqual([]);
      expect(await errorsFor(undefined)).toEqual([]);
    });

    it('rejects other forms and impossible days', async () => {
      for (const bad of ['2026-02-30', '2026-5-1', '2026-05-01T00:00:00Z', 20260501, 'x']) {
        expect(await errorsFor(bad)).toEqual(['recordDate']);
      }
    });
  });
});
