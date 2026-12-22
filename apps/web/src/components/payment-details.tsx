'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { Check, Copy, Mail } from 'lucide-react';
import { formatCurrency, formatIban } from '@opencoop/shared';
import { Button } from '@/components/ui/button';
import { EpcQrCode } from '@/components/epc-qr-code';
import { brandText } from '@/lib/coop-color';

type CopyState = 'idle' | 'copied' | 'failed';

export function CopyRow({
  label,
  value,
  copyValue,
  copiedLabel,
  tapLabel,
  failedLabel,
  emphasised,
  accentColor,
}: {
  label: string;
  value: string;
  copyValue?: string;
  copiedLabel: string;
  tapLabel: string;
  failedLabel: string;
  emphasised?: boolean;
  accentColor?: string;
}) {
  const [state, setState] = useState<CopyState>('idle');
  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(copyValue ?? value);
      setState('copied');
      setTimeout(() => setState('idle'), 2000);
    } catch (err) {
      // Clipboard API unavailable (old browsers, insecure context, iframe
      // sandbox, or permissions-policy). We surface a visible fallback so
      // users don't tap repeatedly, and log so we notice unexpected cases.
      console.warn('Clipboard write failed', err);
      setState('failed');
      setTimeout(() => setState('idle'), 4000);
    }
  };
  const feedback = state === 'copied' ? copiedLabel : state === 'failed' ? failedLabel : tapLabel;
  const icon = state === 'copied' ? <Check size={14} /> : <Copy size={14} />;
  return (
    <button
      type="button"
      onClick={handleCopy}
      className="w-full flex items-center justify-between gap-3 px-3 py-2.5 text-left hover:bg-muted/60 transition-colors"
      aria-label={`${label}: ${value}. ${tapLabel}`}
    >
      <div className="flex flex-col min-w-0">
        <span className="text-xs text-muted-foreground">{label}</span>
        <span
          className={`font-mono ${emphasised ? 'text-base font-bold' : 'text-sm'} truncate`}
          style={emphasised && accentColor ? brandText(accentColor) : undefined}
        >
          {value}
        </span>
      </div>
      <span className="flex items-center gap-1.5 text-xs text-muted-foreground flex-shrink-0">
        {icon} {feedback}
      </span>
      <span className="sr-only" aria-live="polite">
        {state === 'copied' ? copiedLabel : state === 'failed' ? failedLabel : ''}
      </span>
    </button>
  );
}

export function CopyAllButton({
  text,
  label,
  copiedLabel,
  failedLabel,
}: {
  text: string;
  label: string;
  copiedLabel: string;
  failedLabel: string;
}) {
  const [state, setState] = useState<CopyState>('idle');
  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setState('copied');
      setTimeout(() => setState('idle'), 2000);
    } catch (err) {
      // See CopyRow for the full rationale; per-field rows also remain
      // as a manual-selection fallback on top of this button.
      console.warn('Clipboard write failed', err);
      setState('failed');
      setTimeout(() => setState('idle'), 4000);
    }
  };
  const feedback = state === 'copied' ? copiedLabel : state === 'failed' ? failedLabel : label;
  const icon =
    state === 'copied' ? <Check size={16} className="mr-2" /> : <Copy size={16} className="mr-2" />;
  return (
    <>
      <Button type="button" variant="outline" className="w-full" onClick={handleCopy}>
        {icon} {feedback}
      </Button>
      <span className="sr-only" aria-live="polite">
        {state === 'copied' ? copiedLabel : state === 'failed' ? failedLabel : ''}
      </span>
    </>
  );
}

export interface PaymentDetailsProps {
  beneficiaryName: string;
  /** Label of the beneficiary row. Defaults to `payments.beneficiary`. */
  beneficiaryLabel?: string;
  /** Empty or missing: no QR, no scan caption, no email hint, no IBAN row. */
  iban?: string | null;
  bic?: string;
  amount: number;
  ogmCode?: string;
  /** Free-text payment description embedded in the EPC QR, e.g. "Share purchase (3)". */
  unstructured: string;
  /** Formatting locale for the amount. Omit to use the shared default. */
  locale?: string;
  accentColor?: string;
  /** Caption under the QR (desktop only, since the QR is hidden on phones). */
  qrCaption?: string;
  qrSize?: number;
  /**
   * Show the phone-only hint that the QR is in the confirmation email. Pass true only
   * when this purchase's confirmation email was sent (it then carries the QR).
   */
  showEmailQrHint?: boolean;
}

/**
 * Payment instructions: EPC QR on top (hidden on phones, where you cannot scan your own
 * screen), then beneficiary / IBAN / amount / OGM as tap-to-copy rows, then copy-all.
 * Phones are detected with the `phone` Tailwind variant (CSS media query only, see
 * PHONE_MEDIA_QUERY in tailwind.config.ts).
 *
 * Usage:
 *   <PaymentDetails beneficiaryName="Coop" iban="BE68539007547034" amount={25}
 *     ogmCode="+++090/9337/55493+++" unstructured="Share purchase" />
 */
export function PaymentDetails({
  beneficiaryName,
  beneficiaryLabel,
  iban,
  bic,
  amount,
  ogmCode,
  unstructured,
  locale,
  accentColor,
  qrCaption,
  qrSize = 180,
  showEmailQrHint = false,
}: PaymentDetailsProps) {
  const t = useTranslations();
  const compactIban = (iban ?? '').replace(/\s+/g, '').toUpperCase();
  const hasIban = compactIban.length > 0;
  // Same conditions as EpcQrCode (and the email QR): without them there is no QR to show.
  const hasQr = hasIban && !!beneficiaryName && amount > 0;
  const beneficiaryText = beneficiaryLabel ?? t('payments.beneficiary');
  const amountDisplay = formatCurrency(amount, locale);
  const copiedLabel = t('registration.copied');
  const tapLabel = t('registration.tapToCopy');
  const failedLabel = t('registration.copyFailed');
  const copyAllText = [
    `${beneficiaryText}: ${beneficiaryName}`,
    hasIban ? `${t('payments.iban')}: ${compactIban}` : null,
    `${t('common.amount')}: ${amountDisplay}`,
    ogmCode ? `${t('payments.ogmCode')}: ${ogmCode}` : null,
  ]
    .filter(Boolean)
    .join('\n');

  return (
    <div className="space-y-4">
      {hasQr && (
        <div className="phone:hidden flex flex-col items-center" data-testid="payment-qr">
          <EpcQrCode
            bic={bic}
            beneficiaryName={beneficiaryName}
            iban={compactIban}
            amount={amount}
            reference={ogmCode}
            unstructured={unstructured}
            label={unstructured}
            size={qrSize}
          />
          {qrCaption && (
            <p
              className="text-xs text-muted-foreground mt-2 text-center"
              style={{ maxWidth: qrSize }}
            >
              {qrCaption}
            </p>
          )}
        </div>
      )}

      {hasQr && showEmailQrHint && (
        <p
          className="hidden phone:flex items-start gap-2 text-sm text-muted-foreground"
          data-testid="qr-email-hint"
        >
          <Mail className="flex-shrink-0 mt-0.5" size={16} aria-hidden="true" />
          {t('payments.qrInEmailHint')}
        </p>
      )}

      <div className="space-y-3">
        <h4 className="font-medium">{t('registration.paymentDetails')}</h4>
        <div className="rounded-lg border bg-background divide-y">
          <CopyRow
            label={beneficiaryText}
            value={beneficiaryName}
            copiedLabel={copiedLabel}
            tapLabel={tapLabel}
            failedLabel={failedLabel}
          />
          {hasIban && (
            <CopyRow
              label={t('payments.iban')}
              value={formatIban(compactIban)}
              copyValue={compactIban}
              copiedLabel={copiedLabel}
              tapLabel={tapLabel}
              failedLabel={failedLabel}
            />
          )}
          <CopyRow
            label={t('common.amount')}
            value={amountDisplay}
            copyValue={amount.toFixed(2)}
            copiedLabel={copiedLabel}
            tapLabel={tapLabel}
            failedLabel={failedLabel}
          />
          {ogmCode && (
            <CopyRow
              label={t('payments.ogmCode')}
              value={ogmCode}
              accentColor={accentColor}
              emphasised
              copiedLabel={copiedLabel}
              tapLabel={tapLabel}
              failedLabel={failedLabel}
            />
          )}
        </div>
        <CopyAllButton
          text={copyAllText}
          label={t('registration.copyAll')}
          copiedLabel={t('registration.copyAllCopied')}
          failedLabel={failedLabel}
        />
      </div>
    </div>
  );
}
