import {
  Controller,
  Post,
  Req,
  Headers,
  BadRequestException,
  ConflictException,
  Inject,
  Optional,
  ServiceUnavailableException,
  RawBodyRequest,
} from '@nestjs/common';
import { ApiTags, ApiOperation } from '@nestjs/swagger';
import { Public } from '../../common/decorators/public.decorator';
import { BillingService } from './billing.service';
import { STRIPE_CLIENT } from './stripe.provider';
import { STRIPE_EVENT_DEDUP, StripeEventDedup } from './stripe-event-dedup';
import Stripe from 'stripe';
import { Request } from 'express';

@ApiTags('billing')
@Controller('billing')
export class BillingWebhookController {
  constructor(
    private billingService: BillingService,
    @Inject(STRIPE_CLIENT) @Optional() private stripe: Stripe | null,
    // Absent in unit tests that build the controller by hand: then every event runs.
    @Inject(STRIPE_EVENT_DEDUP) @Optional() private readonly dedup?: StripeEventDedup | null,
  ) {}

  @Post('webhook')
  @Public()
  @ApiOperation({ summary: 'Handle Stripe webhook events' })
  async handleWebhook(
    @Req() req: RawBodyRequest<Request>,
    @Headers('stripe-signature') signature: string,
  ) {
    if (!this.stripe) {
      throw new ServiceUnavailableException('Stripe is not configured');
    }

    const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET;
    if (!webhookSecret) {
      throw new BadRequestException('Webhook secret not configured');
    }

    const rawBody = req.rawBody;
    if (!rawBody) {
      throw new BadRequestException('Missing raw body');
    }

    let event: Stripe.Event;
    try {
      event = this.stripe.webhooks.constructEvent(rawBody, signature, webhookSecret);
    } catch (err) {
      throw new BadRequestException('Webhook signature verification failed');
    }

    // Stripe delivers an event at least once. Run each event id once. A run in
    // progress answers 409, so Stripe retries later instead of dropping the event;
    // a failed run releases its claim so Stripe's retry runs it again.
    const claim = this.dedup ? await this.dedup.claim(event.id) : 'claimed';
    if (claim === 'done') return { received: true };
    if (claim === 'in_flight') throw new ConflictException('Event is being processed');
    try {
      await this.dispatch(event);
    } catch (error) {
      await this.dedup?.release(event.id);
      throw error;
    }
    await this.dedup?.complete(event.id);

    return { received: true };
  }

  private async dispatch(event: Stripe.Event): Promise<void> {
    switch (event.type) {
      case 'checkout.session.completed':
        await this.billingService.handleCheckoutCompleted(event.data.object, 'completed');
        break;
      case 'checkout.session.async_payment_succeeded':
        await this.billingService.handleCheckoutCompleted(event.data.object, 'async_succeeded');
        break;
      case 'checkout.session.async_payment_failed':
        await this.billingService.handleCheckoutCompleted(event.data.object, 'async_failed');
        break;
      case 'invoice.paid':
        await this.billingService.handleInvoicePaid(event.data.object);
        break;
      case 'invoice.payment_failed':
        await this.billingService.handleInvoicePaymentFailed(event.data.object);
        break;
      case 'invoice.payment_action_required':
        await this.billingService.handleInvoicePaymentActionRequired(event.data.object);
        break;
      case 'customer.subscription.updated':
        await this.billingService.handleSubscriptionUpdated(event.data.object);
        break;
      case 'customer.subscription.deleted':
        await this.billingService.handleSubscriptionDeleted(event.data.object);
        break;
    }
  }
}
