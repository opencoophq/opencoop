import { Test } from '@nestjs/testing';
import { CustomDomainScheduler } from './custom-domain.scheduler';
import { CustomDomainService } from './custom-domain.service';

describe('CustomDomainScheduler', () => {
  it('rechecks pending claims on the 30-minute tick and every claim nightly', async () => {
    const customDomains = {
      recheckPending: jest.fn().mockResolvedValue(undefined),
      recheckAll: jest.fn().mockResolvedValue(undefined),
    };
    const module = await Test.createTestingModule({
      providers: [CustomDomainScheduler, { provide: CustomDomainService, useValue: customDomains }],
    }).compile();
    const scheduler = module.get(CustomDomainScheduler);

    await scheduler.pendingTick();
    expect(customDomains.recheckPending).toHaveBeenCalledTimes(1);
    expect(customDomains.recheckAll).not.toHaveBeenCalled();

    await scheduler.nightlyTick();
    expect(customDomains.recheckAll).toHaveBeenCalledTimes(1);
  });
});
