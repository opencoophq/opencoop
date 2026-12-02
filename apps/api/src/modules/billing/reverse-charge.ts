/**
 * Invoice wording for EU B2B reverse charge (art. 196 and art. 226(11a) of
 * Directive 2006/112/EC). Stripe prints the customer's invoice custom field
 * and footer on every invoice of that customer, so a reverse-charge customer
 * gets this text on each subscription invoice. The 0% tax rate's display name
 * ("Reverse charge / BTW verlegd") shows on the tax line as well.
 *
 * Legal phrases in EN / NL / FR / DE. Stripe limits a custom field value to
 * 140 characters and a name to 40.
 */
export const REVERSE_CHARGE_CUSTOM_FIELD = {
  name: 'VAT / BTW',
  value:
    'Reverse charge / BTW verlegd / Autoliquidation / Steuerschuldnerschaft des Leistungsempfängers',
} as const;

export const REVERSE_CHARGE_FOOTER = [
  'Reverse charge: VAT to be accounted for by the customer (Article 196, Directive 2006/112/EC).',
  'BTW verlegd: btw te voldoen door de medecontractant (artikel 196, Richtlijn 2006/112/EG).',
  'Autoliquidation : TVA due par le preneur (article 196, directive 2006/112/CE).',
  'Steuerschuldnerschaft des Leistungsempfängers (Artikel 196, Richtlinie 2006/112/EG).',
].join('\n');
