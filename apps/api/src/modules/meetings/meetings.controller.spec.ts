import { ForbiddenException, NotFoundException } from '@nestjs/common';
import * as fs from 'fs';
import { MeetingsController } from './meetings.controller';

jest.mock('fs', () => ({
  existsSync: jest.fn(),
  mkdirSync: jest.fn(),
  writeFileSync: jest.fn(),
}));

jest.mock('./pdf.service', () => ({
  MeetingPdfService: class MeetingPdfService {},
}));

describe('MeetingsController.uploadSignedMinutes', () => {
  const pdf = { buffer: Buffer.from('x'), mimetype: 'application/pdf' } as Express.Multer.File;
  let minutes: { get: jest.Mock; uploadSigned: jest.Mock };
  let controller: MeetingsController;

  beforeEach(() => {
    jest.resetAllMocks();
    minutes = { get: jest.fn(), uploadSigned: jest.fn().mockResolvedValue({ ok: true }) };
    const stub = {} as never;
    controller = new MeetingsController(
      stub,
      stub,
      stub,
      stub,
      stub,
      stub,
      stub,
      minutes as never,
      stub,
      stub,
      stub,
      stub,
    );
  });

  it('rejects an unknown or traversal id and writes nothing', async () => {
    minutes.get.mockRejectedValue(new NotFoundException('Meeting not found'));
    await expect(
      controller.uploadSignedMinutes('coop-1', '../../../tmp/evil', pdf, 'Jan'),
    ).rejects.toThrow(NotFoundException);
    expect(fs.mkdirSync).not.toHaveBeenCalled();
    expect(fs.writeFileSync).not.toHaveBeenCalled();
    expect(minutes.uploadSigned).not.toHaveBeenCalled();
  });

  it('rejects a meeting from another coop and writes nothing', async () => {
    minutes.get.mockRejectedValue(new ForbiddenException());
    await expect(controller.uploadSignedMinutes('coop-1', 'm-other', pdf, 'Jan')).rejects.toThrow(
      ForbiddenException,
    );
    expect(fs.writeFileSync).not.toHaveBeenCalled();
  });

  it('rejects a meeting without minutes and writes nothing', async () => {
    minutes.get.mockResolvedValue(null);
    await expect(controller.uploadSignedMinutes('coop-1', 'm-1', pdf, 'Jan')).rejects.toThrow(
      NotFoundException,
    );
    expect(fs.writeFileSync).not.toHaveBeenCalled();
    expect(minutes.uploadSigned).not.toHaveBeenCalled();
  });

  it('writes the file under the verified meeting id', async () => {
    minutes.get.mockResolvedValue({});
    (fs.existsSync as jest.Mock).mockReturnValue(false);
    await controller.uploadSignedMinutes('coop-1', 'm-1', pdf, 'Jan');
    expect(minutes.get).toHaveBeenCalledWith('coop-1', 'm-1');
    expect(fs.writeFileSync).toHaveBeenCalledTimes(1);
    const written = (fs.writeFileSync as jest.Mock).mock.calls[0][0] as string;
    expect(written).toContain('minutes/m-1/');
    expect(minutes.uploadSigned).toHaveBeenCalled();
  });
});

describe('MeetingsController.ballotState', () => {
  it('passes the signed-in user id, so own votes are those of that user only', async () => {
    const state = { resolutionId: 'res-1', votedShareholderIds: ['sh-1'], ownVotes: [] };
    const votes = { ballotState: jest.fn().mockResolvedValue(state) };
    const stub = {} as never;
    const controller = new MeetingsController(
      stub,
      stub,
      stub,
      votes as never,
      stub,
      stub,
      stub,
      stub,
      stub,
      stub,
      stub,
      stub,
    );

    const result = await controller.ballotState('coop-1', 'meeting-1', 'res-1', {
      id: 'user-1',
      email: 'admin@example.test',
      role: 'COOP_ADMIN',
    });

    expect(result).toBe(state);
    expect(votes.ballotState).toHaveBeenCalledWith('coop-1', 'meeting-1', 'res-1', 'user-1');
  });
});

describe('MeetingsController vote weights and per-vote list', () => {
  const build = () => {
    const votingRules = {
      preview: jest.fn().mockResolvedValue({ active: true, rules: null, rows: [] }),
      resolutionVotes: jest
        .fn()
        .mockResolvedValue({ resolutionId: 'res-1', rules: null, votes: [] }),
    };
    const stub = {} as never;
    const controller = new MeetingsController(
      stub,
      stub,
      stub,
      stub,
      stub,
      stub,
      stub,
      stub,
      stub,
      stub,
      stub,
      votingRules as never,
    );
    return { controller, votingRules };
  };
  const admin = (canViewPII?: boolean) => ({
    id: 'user-1',
    email: 'admin@example.test',
    role: 'COOP_ADMIN',
    coopPermissions: canViewPII === undefined ? undefined : { 'coop-1': { canViewPII } as never },
  });

  it('masks names for an admin without canViewPII', async () => {
    const { controller, votingRules } = build();
    await controller.votingWeights('coop-1', 'meeting-1', admin(false));
    await controller.resolutionVotes('coop-1', 'meeting-1', 'res-1', admin(false));
    expect(votingRules.preview).toHaveBeenCalledWith('coop-1', 'meeting-1', false);
    expect(votingRules.resolutionVotes).toHaveBeenCalledWith('coop-1', 'meeting-1', 'res-1', false);
  });

  it('shows names with canViewPII, and to a system admin', async () => {
    const { controller, votingRules } = build();
    await controller.votingWeights('coop-1', 'meeting-1', admin(true));
    await controller.resolutionVotes('coop-1', 'meeting-1', 'res-1', {
      ...admin(false),
      role: 'SYSTEM_ADMIN',
    });
    expect(votingRules.preview).toHaveBeenCalledWith('coop-1', 'meeting-1', true);
    expect(votingRules.resolutionVotes).toHaveBeenCalledWith('coop-1', 'meeting-1', 'res-1', true);
  });
});
