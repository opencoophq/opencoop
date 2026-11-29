import { NotFoundException } from '@nestjs/common';
import { MinutesService } from './minutes.service';

describe('MinutesService without minutes', () => {
  let prisma: any;
  let service: MinutesService;

  beforeEach(() => {
    prisma = {
      meeting: { findUnique: jest.fn().mockResolvedValue({ coopId: 'c1' }) },
      meetingMinutes: { findUnique: jest.fn().mockResolvedValue(null), update: jest.fn() },
    };
    service = new MinutesService(prisma);
  });

  it.each([
    ['update', () => service.update('c1', 'm1', 'text')],
    ['finalize', () => service.finalize('c1', 'm1', '')],
    ['uploadSigned', () => service.uploadSigned('c1', 'm1', '/u.pdf', 'Jan')],
  ])('%s throws NotFound when no minutes exist yet', async (_name, call) => {
    await expect(call()).rejects.toThrow(NotFoundException);
    expect(prisma.meetingMinutes.update).not.toHaveBeenCalled();
  });

  it('update still writes when minutes exist', async () => {
    prisma.meetingMinutes.findUnique.mockResolvedValue({ meetingId: 'm1' });
    prisma.meetingMinutes.update.mockResolvedValue({});
    await service.update('c1', 'm1', 'text');
    expect(prisma.meetingMinutes.update).toHaveBeenCalledWith({
      where: { meetingId: 'm1' },
      data: { content: 'text' },
    });
  });
});

describe('MinutesService.generateDraft — Uitslag line', () => {
  const draftFor = async (resolution: Record<string, unknown>) => {
    const prisma = {
      meeting: {
        findUnique: jest.fn().mockResolvedValue({ coopId: 'c1' }),
        findUniqueOrThrow: jest.fn().mockResolvedValue({
          title: 'AV 2026',
          scheduledAt: new Date('2026-05-09T08:00:00Z'),
          location: null,
          attendances: [],
          proxies: [],
          agendaItems: [
            {
              order: 1,
              title: 'Jaarrekening',
              description: null,
              resolution: {
                proposedText: 'Goedkeuring',
                passed: true,
                votesFor: 40,
                votesAgainst: 30,
                votesAbstain: 5,
                cappedVotesFor: null,
                cappedVotesAgainst: null,
                cappedVotesAbstain: null,
                ...resolution,
              },
            },
          ],
        }),
      },
      meetingMinutes: { upsert: jest.fn(async ({ create }) => create) },
    };
    const service = new MinutesService(prisma as never);
    const minutes = await service.generateDraft('c1', 'm1');
    return minutes.content.split('\n').find((l: string) => l.startsWith('**Uitslag:**'));
  };

  it('prints the plain totals when the voting rules were off', async () => {
    expect(await draftFor({})).toBe('**Uitslag:** 40 voor, 30 tegen, 5 onthoudingen — AANGENOMEN');
  });

  it('prints the capped totals with at most 2 decimals and a decimal comma', async () => {
    // Prisma returns Decimal; its string form is what the service reads.
    const dec = (v: string) => ({ toString: () => v });
    expect(
      await draftFor({
        cappedVotesFor: dec('7.500000'),
        cappedVotesAgainst: dec('1234.000000'),
        cappedVotesAbstain: dec('0.333333'),
      }),
    ).toBe('**Uitslag:** 7,5 voor, 1234 tegen, 0,33 onthoudingen — AANGENOMEN');
  });
});
