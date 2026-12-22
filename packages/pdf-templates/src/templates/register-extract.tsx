import React from 'react';
import { Document, Page, Text, View, StyleSheet } from '@react-pdf/renderer';

/**
 * Extract from the formal share register (WVV art. 6:24 / 6:25).
 *
 * The props carry the canonical extract content exactly as the API hashed it, so
 * what is printed is what the fingerprint covers. Day fields are YYYY-MM-DD
 * strings (Europe/Brussels calendar days); money is in euros.
 */

export type RegisterExtractLocale = 'nl' | 'fr' | 'de' | 'en';
export const REGISTER_EXTRACT_LOCALES: readonly RegisterExtractLocale[] = ['nl', 'fr', 'de', 'en'];

export type RegisterExtractEntryType =
  | 'ISSUE'
  | 'PAYMENT'
  | 'TRANSFER'
  | 'WITHDRAWAL'
  | 'EXCLUSION'
  | 'REPAYMENT'
  | 'CORRECTION';

export type RegisterExtractTransferReason = 'INHERITANCE' | 'SALE' | 'GIFT' | 'OTHER';
export type RegisterExtractShareholderType = 'INDIVIDUAL' | 'COMPANY' | 'MINOR';

export interface RegisterExtractClass {
  code: string;
  name: string;
  pricePerShare: number;
  hasVotingRights: boolean;
  /** Class-specific dividend rate (0.035 = 3.5%); null: as decided by the general meeting. */
  dividendRate: number | null;
  totalShares: number;
  subscribedAmount: number;
  paidInAmount: number;
}

export interface RegisterExtractIdentity {
  name: string;
  /** Natural person (incl. minor): place of residence. */
  residence: string | null;
  /** Legal person: company number (KBO/BCE). */
  companyNumber: string | null;
  /** Legal person: registered office. */
  registeredOffice: string | null;
}

export interface RegisterExtractHolding {
  classCode: string;
  shares: number;
  subscribedAmount: number;
  paidInAmount: number;
  unpaidAmount: number;
}

export interface RegisterExtractLine {
  sequenceNumber: number;
  date: string;
  entryType: RegisterExtractEntryType;
  /** For a CORRECTION: the type of the entry it reverses. */
  correctedEntryType: RegisterExtractEntryType | null;
  /** TRANSFER (or its correction): IN for the transferee, OUT for the transferor. */
  direction: 'IN' | 'OUT' | null;
  classCode: string;
  quantity: number;
  amount: number;
  paidInAmount: number;
  pricePerShare: number | null;
  counterparty: { memberNumber: number | null; name: string } | null;
  transferReason: RegisterExtractTransferReason | null;
  correctsSequenceNumber: number | null;
  reversedBySequenceNumber: number | null;
}

export interface RegisterExtractMember {
  memberNumber: number | null;
  shareholderType: RegisterExtractShareholderType;
  identity: RegisterExtractIdentity;
  isMember: boolean;
  memberSince: string | null;
  deceasedAt: string | null;
  holdings: RegisterExtractHolding[];
  totalShares: number;
  subscribedAmount: number;
  paidInAmount: number;
  history: RegisterExtractLine[];
}

export interface RegisterExtractContent {
  version: 1;
  scope: 'FULL' | 'MEMBER';
  language: RegisterExtractLocale;
  asOf: string;
  lastSequenceNumber: number;
  coop: {
    name: string;
    legalForm: string | null;
    companyNumber: string | null;
    registeredOffice: string | null;
  };
  classes: RegisterExtractClass[];
  members: RegisterExtractMember[];
}

export interface RegisterExtractProps {
  content: RegisterExtractContent;
  /** sha256 hex of the canonical JSON of `content`. */
  contentHash: string;
  /** Moment the PDF was generated (ISO). Printed only; not part of the fingerprint. */
  generatedAt: string;
}

export interface RegisterExtractStrings {
  title: string;
  scopeFull: string;
  scopeMember: (memberNumber: string) => string;
  asOf: string;
  companyNumber: string;
  registeredOffice: string;
  classesTitle: string;
  colCode: string;
  colClassName: string;
  colNominal: string;
  colVoting: string;
  colProfit: string;
  colIssued: string;
  colSubscribed: string;
  colPaidIn: string;
  colUnpaid: string;
  colClass: string;
  colShares: string;
  colNumber: string;
  colDate: string;
  colAct: string;
  colQuantity: string;
  colAmount: string;
  colDetails: string;
  yes: string;
  no: string;
  profitPerStatutes: string;
  membersTitle: string;
  noMembers: string;
  memberNo: string;
  residence: string;
  memberSince: string;
  formerMember: string;
  deceasedOn: string;
  holdingsTitle: string;
  historyTitle: string;
  noHistory: string;
  total: string;
  shareholderTypes: Record<RegisterExtractShareholderType, string>;
  entryTypes: Record<RegisterExtractEntryType, string>;
  transferReasons: Record<RegisterExtractTransferReason, string>;
  transferredTo: string;
  receivedFrom: string;
  corrects: (n: number) => string;
  correctedBy: (n: number) => string;
  pricePerShare: string;
  paidInMoved: string;
  legalTitle: string;
  legalBinding: string;
  legalNoCertification: string;
  signDirectorName: string;
  signDate: string;
  signSignature: string;
  fingerprint: string;
  lastSequence: string;
  generatedOn: string;
  page: string;
}

// LEGAL: wording to be confirmed by the board (open question)
// The art. 6:25 labels, the binding/certification statement and the signature
// block below are draft wording. See docs/register/formal-register.md, open question 2.
export const REGISTER_EXTRACT_STRINGS: Record<RegisterExtractLocale, RegisterExtractStrings> = {
  nl: {
    title: 'Uittreksel uit het aandelenregister',
    scopeFull: 'Volledig register',
    scopeMember: (n) => `Uittreksel voor vennoot nr. ${n}`,
    asOf: 'Toestand op',
    companyNumber: 'Ondernemingsnummer',
    registeredOffice: 'Zetel',
    classesTitle: 'Soorten aandelen',
    colCode: 'Code',
    colClassName: 'Soort',
    colNominal: 'Nominale waarde',
    colVoting: 'Stemrecht',
    colProfit: 'Winstrecht',
    colIssued: 'Uitgegeven aandelen',
    colSubscribed: 'Geplaatst',
    colPaidIn: 'Gestort',
    colUnpaid: 'Nog te storten',
    colClass: 'Soort',
    colShares: 'Aandelen',
    colNumber: 'Nr.',
    colDate: 'Datum',
    colAct: 'Handeling',
    colQuantity: 'Aantal',
    colAmount: 'Bedrag',
    colDetails: 'Details',
    yes: 'Ja',
    no: 'Nee',
    profitPerStatutes: 'Volgens statuten',
    membersTitle: 'Vennoten',
    noMembers: 'Geen vennoten op deze datum.',
    memberNo: 'Vennoot nr.',
    residence: 'Woonplaats',
    memberSince: 'Vennoot sinds',
    formerMember: 'Geen vennoot meer op deze datum',
    deceasedOn: 'Overleden op',
    holdingsTitle: 'Aandelenbezit',
    historyTitle: 'Inschrijvingen in het register',
    noHistory: 'Geen inschrijvingen.',
    total: 'Totaal',
    shareholderTypes: {
      INDIVIDUAL: 'Natuurlijke persoon',
      COMPANY: 'Rechtspersoon',
      MINOR: 'Minderjarige',
    },
    entryTypes: {
      ISSUE: 'Inschrijving',
      PAYMENT: 'Storting',
      TRANSFER: 'Overdracht',
      WITHDRAWAL: 'Uittreding',
      EXCLUSION: 'Uitsluiting',
      REPAYMENT: 'Terugbetaling',
      CORRECTION: 'Correctie',
    },
    transferReasons: {
      INHERITANCE: 'erfopvolging',
      SALE: 'verkoop',
      GIFT: 'schenking',
      OTHER: 'andere',
    },
    transferredTo: 'Overgedragen aan',
    receivedFrom: 'Verkregen van',
    corrects: (n) => `Corrigeert nr. ${n}`,
    correctedBy: (n) => `Gecorrigeerd door nr. ${n}`,
    pricePerShare: 'per aandeel',
    paidInMoved: 'gestort',
    legalTitle: 'Ondertekening',
    legalBinding: 'Dit uittreksel bindt de coöperatie pas na ondertekening door een bestuurder.',
    legalNoCertification: 'OpenCoop certificeert dit uittreksel niet.',
    signDirectorName: 'Naam bestuurder',
    signDate: 'Datum',
    signSignature: 'Handtekening',
    fingerprint: 'Vingerafdruk',
    lastSequence: 'Laatste volgnummer in dit uittreksel',
    generatedOn: 'Aangemaakt op',
    page: 'Pagina',
  },
  fr: {
    title: 'Extrait du registre des parts',
    scopeFull: 'Registre complet',
    scopeMember: (n) => `Extrait pour l'associé n° ${n}`,
    asOf: 'Situation au',
    companyNumber: "Numéro d'entreprise",
    registeredOffice: 'Siège',
    classesTitle: 'Catégories de parts',
    colCode: 'Code',
    colClassName: 'Catégorie',
    colNominal: 'Valeur nominale',
    colVoting: 'Droit de vote',
    colProfit: 'Droit aux bénéfices',
    colIssued: 'Parts émises',
    colSubscribed: 'Souscrit',
    colPaidIn: 'Libéré',
    colUnpaid: 'Reste à libérer',
    colClass: 'Catégorie',
    colShares: 'Parts',
    colNumber: 'N°',
    colDate: 'Date',
    colAct: 'Opération',
    colQuantity: 'Nombre',
    colAmount: 'Montant',
    colDetails: 'Détails',
    yes: 'Oui',
    no: 'Non',
    profitPerStatutes: 'Selon les statuts',
    membersTitle: 'Associés',
    noMembers: 'Aucun associé à cette date.',
    memberNo: 'Associé n°',
    residence: 'Domicile',
    memberSince: 'Associé depuis le',
    formerMember: "N'est plus associé à cette date",
    deceasedOn: 'Décédé le',
    holdingsTitle: 'Parts détenues',
    historyTitle: 'Inscriptions au registre',
    noHistory: 'Aucune inscription.',
    total: 'Total',
    shareholderTypes: {
      INDIVIDUAL: 'Personne physique',
      COMPANY: 'Personne morale',
      MINOR: 'Mineur',
    },
    entryTypes: {
      ISSUE: 'Souscription',
      PAYMENT: 'Libération',
      TRANSFER: 'Cession',
      WITHDRAWAL: 'Démission',
      EXCLUSION: 'Exclusion',
      REPAYMENT: 'Remboursement',
      CORRECTION: 'Correction',
    },
    transferReasons: {
      INHERITANCE: 'succession',
      SALE: 'vente',
      GIFT: 'donation',
      OTHER: 'autre',
    },
    transferredTo: 'Cédé à',
    receivedFrom: 'Reçu de',
    corrects: (n) => `Corrige le n° ${n}`,
    correctedBy: (n) => `Corrigé par le n° ${n}`,
    pricePerShare: 'par part',
    paidInMoved: 'libéré',
    legalTitle: 'Signature',
    legalBinding:
      "Cet extrait n'engage la coopérative qu'après sa signature par un administrateur.",
    legalNoCertification: 'OpenCoop ne certifie pas cet extrait.',
    signDirectorName: "Nom de l'administrateur",
    signDate: 'Date',
    signSignature: 'Signature',
    fingerprint: 'Empreinte',
    lastSequence: 'Dernier numéro d’ordre repris dans cet extrait',
    generatedOn: 'Généré le',
    page: 'Page',
  },
  de: {
    title: 'Auszug aus dem Anteilsregister',
    scopeFull: 'Vollständiges Register',
    scopeMember: (n) => `Auszug für Gesellschafter Nr. ${n}`,
    asOf: 'Stand am',
    companyNumber: 'Unternehmensnummer',
    registeredOffice: 'Sitz',
    classesTitle: 'Anteilsgattungen',
    colCode: 'Code',
    colClassName: 'Gattung',
    colNominal: 'Nennwert',
    colVoting: 'Stimmrecht',
    colProfit: 'Gewinnrecht',
    colIssued: 'Ausgegebene Anteile',
    colSubscribed: 'Gezeichnet',
    colPaidIn: 'Eingezahlt',
    colUnpaid: 'Noch einzuzahlen',
    colClass: 'Gattung',
    colShares: 'Anteile',
    colNumber: 'Nr.',
    colDate: 'Datum',
    colAct: 'Vorgang',
    colQuantity: 'Anzahl',
    colAmount: 'Betrag',
    colDetails: 'Einzelheiten',
    yes: 'Ja',
    no: 'Nein',
    profitPerStatutes: 'Laut Satzung',
    membersTitle: 'Gesellschafter',
    noMembers: 'Keine Gesellschafter an diesem Datum.',
    memberNo: 'Gesellschafter Nr.',
    residence: 'Wohnort',
    memberSince: 'Gesellschafter seit',
    formerMember: 'An diesem Datum kein Gesellschafter mehr',
    deceasedOn: 'Verstorben am',
    holdingsTitle: 'Anteilsbesitz',
    historyTitle: 'Eintragungen im Register',
    noHistory: 'Keine Eintragungen.',
    total: 'Gesamt',
    shareholderTypes: {
      INDIVIDUAL: 'Natürliche Person',
      COMPANY: 'Juristische Person',
      MINOR: 'Minderjährige Person',
    },
    entryTypes: {
      ISSUE: 'Zeichnung',
      PAYMENT: 'Einzahlung',
      TRANSFER: 'Übertragung',
      WITHDRAWAL: 'Austritt',
      EXCLUSION: 'Ausschluss',
      REPAYMENT: 'Rückzahlung',
      CORRECTION: 'Berichtigung',
    },
    transferReasons: {
      INHERITANCE: 'Erbfolge',
      SALE: 'Verkauf',
      GIFT: 'Schenkung',
      OTHER: 'sonstige',
    },
    transferredTo: 'Übertragen an',
    receivedFrom: 'Erhalten von',
    corrects: (n) => `Berichtigt Nr. ${n}`,
    correctedBy: (n) => `Berichtigt durch Nr. ${n}`,
    pricePerShare: 'je Anteil',
    paidInMoved: 'eingezahlt',
    legalTitle: 'Unterzeichnung',
    legalBinding:
      'Dieser Auszug bindet die Genossenschaft erst nach Unterzeichnung durch einen Verwalter.',
    legalNoCertification: 'OpenCoop beglaubigt diesen Auszug nicht.',
    signDirectorName: 'Name des Verwalters',
    signDate: 'Datum',
    signSignature: 'Unterschrift',
    fingerprint: 'Fingerabdruck',
    lastSequence: 'Letzte laufende Nummer in diesem Auszug',
    generatedOn: 'Erstellt am',
    page: 'Seite',
  },
  en: {
    title: 'Extract from the share register',
    scopeFull: 'Full register',
    scopeMember: (n) => `Extract for member no. ${n}`,
    asOf: 'Position as of',
    companyNumber: 'Company number',
    registeredOffice: 'Registered office',
    classesTitle: 'Share classes',
    colCode: 'Code',
    colClassName: 'Class',
    colNominal: 'Nominal value',
    colVoting: 'Voting rights',
    colProfit: 'Profit rights',
    colIssued: 'Shares issued',
    colSubscribed: 'Subscribed',
    colPaidIn: 'Paid in',
    colUnpaid: 'Still to pay',
    colClass: 'Class',
    colShares: 'Shares',
    colNumber: 'No.',
    colDate: 'Date',
    colAct: 'Act',
    colQuantity: 'Quantity',
    colAmount: 'Amount',
    colDetails: 'Details',
    yes: 'Yes',
    no: 'No',
    profitPerStatutes: 'As per the articles',
    membersTitle: 'Members',
    noMembers: 'No members on this date.',
    memberNo: 'Member no.',
    residence: 'Place of residence',
    memberSince: 'Member since',
    formerMember: 'No longer a member on this date',
    deceasedOn: 'Deceased on',
    holdingsTitle: 'Shareholding',
    historyTitle: 'Register entries',
    noHistory: 'No entries.',
    total: 'Total',
    shareholderTypes: {
      INDIVIDUAL: 'Natural person',
      COMPANY: 'Legal person',
      MINOR: 'Minor',
    },
    entryTypes: {
      ISSUE: 'Subscription',
      PAYMENT: 'Payment',
      TRANSFER: 'Transfer',
      WITHDRAWAL: 'Withdrawal',
      EXCLUSION: 'Exclusion',
      REPAYMENT: 'Repayment',
      CORRECTION: 'Correction',
    },
    transferReasons: {
      INHERITANCE: 'inheritance',
      SALE: 'sale',
      GIFT: 'gift',
      OTHER: 'other',
    },
    transferredTo: 'Transferred to',
    receivedFrom: 'Received from',
    corrects: (n) => `Corrects no. ${n}`,
    correctedBy: (n) => `Corrected by no. ${n}`,
    pricePerShare: 'per share',
    paidInMoved: 'paid in',
    legalTitle: 'Signature',
    legalBinding: 'This extract binds the cooperative only once signed by a director.',
    legalNoCertification: 'OpenCoop does not certify this extract.',
    signDirectorName: 'Name of director',
    signDate: 'Date',
    signSignature: 'Signature',
    fingerprint: 'Fingerprint',
    lastSequence: 'Last sequence number in this extract',
    generatedOn: 'Generated on',
    page: 'Page',
  },
};

const INTL_LOCALE: Record<RegisterExtractLocale, string> = {
  nl: 'nl-BE',
  fr: 'fr-BE',
  de: 'de-BE',
  en: 'en-GB',
};

const BLUE = '#1e40af';
const BORDER = '#d1d5db';

const styles = StyleSheet.create({
  page: { padding: 40, paddingBottom: 60, fontFamily: 'Helvetica', fontSize: 9 },
  coopName: { fontSize: 16, fontFamily: 'Helvetica-Bold', marginBottom: 2 },
  coopLine: { fontSize: 9, color: '#4b5563', marginBottom: 1 },
  title: { fontSize: 15, fontFamily: 'Helvetica-Bold', color: BLUE, marginTop: 14 },
  subtitle: { fontSize: 10, color: '#374151', marginTop: 3 },
  divider: { borderBottom: `2 solid ${BLUE}`, marginTop: 8, marginBottom: 14 },
  sectionTitle: {
    fontSize: 12,
    fontFamily: 'Helvetica-Bold',
    color: BLUE,
    marginTop: 10,
    marginBottom: 6,
    borderBottom: `1 solid ${BLUE}`,
    paddingBottom: 3,
  },
  subTitle: { fontSize: 9, fontFamily: 'Helvetica-Bold', marginTop: 6, marginBottom: 3 },
  tableHeader: {
    flexDirection: 'row',
    backgroundColor: '#f0f4ff',
    paddingVertical: 3,
    paddingHorizontal: 3,
    fontFamily: 'Helvetica-Bold',
    fontSize: 8,
    borderBottom: '1 solid #c7d2fe',
  },
  tableRow: {
    flexDirection: 'row',
    paddingVertical: 3,
    paddingHorizontal: 3,
    borderBottom: '0.5 solid #eeeeee',
    fontSize: 8,
  },
  totalRow: {
    flexDirection: 'row',
    paddingVertical: 3,
    paddingHorizontal: 3,
    borderTop: '1 solid #333333',
    fontFamily: 'Helvetica-Bold',
    fontSize: 8,
  },
  right: { textAlign: 'right' },
  member: { marginBottom: 12, paddingBottom: 6, borderBottom: `0.5 solid ${BORDER}` },
  memberHead: { fontSize: 10, fontFamily: 'Helvetica-Bold' },
  memberLine: { fontSize: 8.5, color: '#374151', marginTop: 1 },
  muted: { fontSize: 8.5, color: '#6b7280' },
  reversed: { color: '#9ca3af' },
  legal: { marginTop: 16, padding: 10, border: `1 solid ${BORDER}` },
  legalText: { fontSize: 9, marginBottom: 3 },
  signRow: { flexDirection: 'row', marginTop: 16, justifyContent: 'space-between' },
  signCell: { width: '31%' },
  signLine: { borderTop: '1 solid #374151', marginTop: 26, paddingTop: 3, fontSize: 8 },
  fingerprint: { marginTop: 10, fontSize: 7.5, fontFamily: 'Courier' },
  footer: {
    position: 'absolute',
    bottom: 24,
    left: 40,
    right: 40,
    flexDirection: 'row',
    justifyContent: 'space-between',
    fontSize: 7.5,
    color: '#9ca3af',
    borderTop: '1 solid #eeeeee',
    paddingTop: 6,
  },
});

// Column widths (percent) for the three tables.
const CLASS_COLS = ['8%', '22%', '12%', '10%', '14%', '12%', '11%', '11%'];
const HOLDING_COLS = ['20%', '14%', '22%', '22%', '22%'];
const HISTORY_COLS = ['7%', '11%', '14%', '7%', '8%', '13%', '40%'];

/** Built-in PDF fonts lack U+202F (narrow no-break space) that fr-BE formatting uses. */
const pdfSafe = (s: string) => s.replace(/[  ]/g, ' ');

export const RegisterExtract: React.FC<RegisterExtractProps> = ({
  content,
  contentHash,
  generatedAt,
}) => {
  const locale: RegisterExtractLocale = REGISTER_EXTRACT_STRINGS[content.language]
    ? content.language
    : 'nl';
  const t = REGISTER_EXTRACT_STRINGS[locale];
  const intl = INTL_LOCALE[locale];

  // ISO code, not the euro sign: the built-in Helvetica draws "€" wider than its
  // advance, so it overlaps the next character.
  const money = (n: number) =>
    pdfSafe(
      new Intl.NumberFormat(intl, {
        style: 'currency',
        currency: 'EUR',
        currencyDisplay: 'code',
      }).format(n),
    );
  const num = (n: number) => pdfSafe(new Intl.NumberFormat(intl).format(n));
  const pct = (n: number) =>
    pdfSafe(new Intl.NumberFormat(intl, { style: 'percent', maximumFractionDigits: 2 }).format(n));
  const day = (d: string | null) => {
    if (!d) return '';
    const date = new Date(`${d}T00:00:00Z`);
    if (Number.isNaN(date.getTime())) return d;
    return new Intl.DateTimeFormat(intl, {
      timeZone: 'UTC',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(date);
  };
  const generated = (() => {
    const date = new Date(generatedAt);
    if (Number.isNaN(date.getTime())) return '';
    return new Intl.DateTimeFormat(intl, {
      timeZone: 'Europe/Brussels',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    }).format(date);
  })();

  const classLabel = (code: string) => {
    const c = content.classes.find((x) => x.code === code);
    return c ? `${c.code} - ${c.name}` : code;
  };
  const memberRef = (n: number | null) => (n === null ? '' : `${t.colNumber} ${n} `);

  const lineDetails = (line: RegisterExtractLine): string => {
    const parts: string[] = [];
    if (line.counterparty) {
      const who = `${memberRef(line.counterparty.memberNumber)}${line.counterparty.name}`;
      parts.push(`${line.direction === 'IN' ? t.receivedFrom : t.transferredTo} ${who}`);
    }
    if (line.transferReason) parts.push(`(${t.transferReasons[line.transferReason]})`);
    if (line.pricePerShare !== null && line.quantity > 0) {
      parts.push(`${money(line.pricePerShare)} ${t.pricePerShare}`);
    }
    const movesPaidIn =
      line.entryType === 'TRANSFER' ||
      line.entryType === 'WITHDRAWAL' ||
      line.entryType === 'EXCLUSION' ||
      (line.entryType === 'CORRECTION' &&
        (line.correctedEntryType === 'TRANSFER' ||
          line.correctedEntryType === 'WITHDRAWAL' ||
          line.correctedEntryType === 'EXCLUSION'));
    if (movesPaidIn) parts.push(`${money(line.paidInAmount)} ${t.paidInMoved}`);
    if (line.correctsSequenceNumber !== null) parts.push(t.corrects(line.correctsSequenceNumber));
    if (line.reversedBySequenceNumber !== null) {
      parts.push(t.correctedBy(line.reversedBySequenceNumber));
    }
    return parts.join(' · ');
  };

  const actLabel = (line: RegisterExtractLine) =>
    line.entryType === 'CORRECTION' && line.correctedEntryType
      ? `${t.entryTypes.CORRECTION}: ${t.entryTypes[line.correctedEntryType]}`
      : t.entryTypes[line.entryType];

  const scopeLine =
    content.scope === 'FULL'
      ? t.scopeFull
      : t.scopeMember(
          content.members[0]?.memberNumber != null ? String(content.members[0].memberNumber) : '-',
        );

  const classTotals = content.classes.reduce(
    (acc, c) => ({
      shares: acc.shares + c.totalShares,
      subscribed: acc.subscribed + c.subscribedAmount,
      paidIn: acc.paidIn + c.paidInAmount,
    }),
    { shares: 0, subscribed: 0, paidIn: 0 },
  );

  return (
    <Document title={`${t.title} - ${content.coop.name}`} language={locale}>
      <Page size="A4" style={styles.page}>
        <Text style={styles.coopName}>{content.coop.name}</Text>
        {content.coop.legalForm ? (
          <Text style={styles.coopLine}>{content.coop.legalForm}</Text>
        ) : null}
        {content.coop.companyNumber ? (
          <Text style={styles.coopLine}>
            {t.companyNumber}: {content.coop.companyNumber}
          </Text>
        ) : null}
        {content.coop.registeredOffice ? (
          <Text style={styles.coopLine}>
            {t.registeredOffice}: {content.coop.registeredOffice}
          </Text>
        ) : null}

        <Text style={styles.title}>{t.title}</Text>
        <Text style={styles.subtitle}>
          {scopeLine} · {t.asOf} {day(content.asOf)}
        </Text>
        {generated ? (
          <Text style={styles.muted}>
            {t.generatedOn} {generated}
          </Text>
        ) : null}
        <View style={styles.divider} />

        <Text style={styles.sectionTitle}>{t.classesTitle}</Text>
        <View style={styles.tableHeader} wrap={false}>
          <Text style={{ width: CLASS_COLS[0] }}>{t.colCode}</Text>
          <Text style={{ width: CLASS_COLS[1] }}>{t.colClassName}</Text>
          <Text style={[{ width: CLASS_COLS[2] }, styles.right]}>{t.colNominal}</Text>
          <Text style={[{ width: CLASS_COLS[3] }, styles.right]}>{t.colVoting}</Text>
          <Text style={[{ width: CLASS_COLS[4] }, styles.right]}>{t.colProfit}</Text>
          <Text style={[{ width: CLASS_COLS[5] }, styles.right]}>{t.colIssued}</Text>
          <Text style={[{ width: CLASS_COLS[6] }, styles.right]}>{t.colSubscribed}</Text>
          <Text style={[{ width: CLASS_COLS[7] }, styles.right]}>{t.colPaidIn}</Text>
        </View>
        {content.classes.map((c) => (
          <View key={c.code} style={styles.tableRow} wrap={false}>
            <Text style={{ width: CLASS_COLS[0] }}>{c.code}</Text>
            <Text style={{ width: CLASS_COLS[1] }}>{c.name}</Text>
            <Text style={[{ width: CLASS_COLS[2] }, styles.right]}>{money(c.pricePerShare)}</Text>
            <Text style={[{ width: CLASS_COLS[3] }, styles.right]}>
              {c.hasVotingRights ? t.yes : t.no}
            </Text>
            <Text style={[{ width: CLASS_COLS[4] }, styles.right]}>
              {c.dividendRate === null ? t.profitPerStatutes : pct(c.dividendRate)}
            </Text>
            <Text style={[{ width: CLASS_COLS[5] }, styles.right]}>{num(c.totalShares)}</Text>
            <Text style={[{ width: CLASS_COLS[6] }, styles.right]}>
              {money(c.subscribedAmount)}
            </Text>
            <Text style={[{ width: CLASS_COLS[7] }, styles.right]}>{money(c.paidInAmount)}</Text>
          </View>
        ))}
        <View style={styles.totalRow} wrap={false}>
          <Text style={{ width: '64%' }}>{t.total}</Text>
          <Text style={[{ width: CLASS_COLS[5] }, styles.right]}>{num(classTotals.shares)}</Text>
          <Text style={[{ width: CLASS_COLS[6] }, styles.right]}>
            {money(classTotals.subscribed)}
          </Text>
          <Text style={[{ width: CLASS_COLS[7] }, styles.right]}>{money(classTotals.paidIn)}</Text>
        </View>

        <Text style={styles.sectionTitle}>{t.membersTitle}</Text>
        {content.members.length === 0 ? <Text style={styles.muted}>{t.noMembers}</Text> : null}
        {content.members.map((m, index) => {
          const isLegal = m.shareholderType === 'COMPANY';
          const place = isLegal ? m.identity.registeredOffice : m.identity.residence;
          return (
            <View key={index} style={styles.member}>
              <View wrap={false}>
                <Text style={styles.memberHead}>
                  {m.memberNumber !== null ? `${t.memberNo} ${m.memberNumber} - ` : ''}
                  {m.identity.name}
                </Text>
                <Text style={styles.memberLine}>
                  {t.shareholderTypes[m.shareholderType]}
                  {isLegal && m.identity.companyNumber
                    ? ` · ${t.companyNumber}: ${m.identity.companyNumber}`
                    : ''}
                  {place ? ` · ${isLegal ? t.registeredOffice : t.residence}: ${place}` : ''}
                </Text>
                <Text style={styles.memberLine}>
                  {m.isMember ? `${t.memberSince} ${day(m.memberSince)}` : t.formerMember}
                  {m.deceasedAt ? ` · ${t.deceasedOn} ${day(m.deceasedAt)}` : ''}
                </Text>
              </View>

              {m.holdings.length > 0 ? (
                <View>
                  <Text style={styles.subTitle}>{t.holdingsTitle}</Text>
                  <View style={styles.tableHeader} wrap={false}>
                    <Text style={{ width: HOLDING_COLS[0] }}>{t.colClass}</Text>
                    <Text style={[{ width: HOLDING_COLS[1] }, styles.right]}>{t.colShares}</Text>
                    <Text style={[{ width: HOLDING_COLS[2] }, styles.right]}>
                      {t.colSubscribed}
                    </Text>
                    <Text style={[{ width: HOLDING_COLS[3] }, styles.right]}>{t.colPaidIn}</Text>
                    <Text style={[{ width: HOLDING_COLS[4] }, styles.right]}>{t.colUnpaid}</Text>
                  </View>
                  {m.holdings.map((h) => (
                    <View key={h.classCode} style={styles.tableRow} wrap={false}>
                      <Text style={{ width: HOLDING_COLS[0] }}>{classLabel(h.classCode)}</Text>
                      <Text style={[{ width: HOLDING_COLS[1] }, styles.right]}>
                        {num(h.shares)}
                      </Text>
                      <Text style={[{ width: HOLDING_COLS[2] }, styles.right]}>
                        {money(h.subscribedAmount)}
                      </Text>
                      <Text style={[{ width: HOLDING_COLS[3] }, styles.right]}>
                        {money(h.paidInAmount)}
                      </Text>
                      <Text style={[{ width: HOLDING_COLS[4] }, styles.right]}>
                        {money(h.unpaidAmount)}
                      </Text>
                    </View>
                  ))}
                </View>
              ) : null}

              <Text style={styles.subTitle}>{t.historyTitle}</Text>
              {m.history.length === 0 ? <Text style={styles.muted}>{t.noHistory}</Text> : null}
              {m.history.length > 0 ? (
                <View style={styles.tableHeader} wrap={false}>
                  <Text style={{ width: HISTORY_COLS[0] }}>{t.colNumber}</Text>
                  <Text style={{ width: HISTORY_COLS[1] }}>{t.colDate}</Text>
                  <Text style={{ width: HISTORY_COLS[2] }}>{t.colAct}</Text>
                  <Text style={{ width: HISTORY_COLS[3] }}>{t.colClass}</Text>
                  <Text style={[{ width: HISTORY_COLS[4] }, styles.right]}>{t.colQuantity}</Text>
                  <Text style={[{ width: HISTORY_COLS[5] }, styles.right]}>{t.colAmount}</Text>
                  <Text style={{ width: HISTORY_COLS[6], paddingLeft: 6 }}>{t.colDetails}</Text>
                </View>
              ) : null}
              {m.history.map((line) => (
                <View
                  key={line.sequenceNumber}
                  style={[
                    styles.tableRow,
                    line.reversedBySequenceNumber !== null ? styles.reversed : {},
                  ]}
                  wrap={false}
                >
                  <Text style={{ width: HISTORY_COLS[0] }}>{line.sequenceNumber}</Text>
                  <Text style={{ width: HISTORY_COLS[1] }}>{day(line.date)}</Text>
                  <Text style={{ width: HISTORY_COLS[2] }}>{actLabel(line)}</Text>
                  <Text style={{ width: HISTORY_COLS[3] }}>{line.classCode}</Text>
                  <Text style={[{ width: HISTORY_COLS[4] }, styles.right]}>
                    {line.quantity > 0 ? num(line.quantity) : ''}
                  </Text>
                  <Text style={[{ width: HISTORY_COLS[5] }, styles.right]}>
                    {money(line.amount)}
                  </Text>
                  <Text style={{ width: HISTORY_COLS[6], paddingLeft: 6 }}>
                    {lineDetails(line)}
                  </Text>
                </View>
              ))}
            </View>
          );
        })}

        {/* LEGAL: wording to be confirmed by the board (open question) */}
        <View style={styles.legal} wrap={false}>
          <Text style={styles.subTitle}>{t.legalTitle}</Text>
          <Text style={styles.legalText}>{t.legalBinding}</Text>
          <Text style={styles.legalText}>{t.legalNoCertification}</Text>
          <View style={styles.signRow}>
            <View style={styles.signCell}>
              <Text style={styles.signLine}>{t.signDirectorName}</Text>
            </View>
            <View style={styles.signCell}>
              <Text style={styles.signLine}>{t.signDate}</Text>
            </View>
            <View style={styles.signCell}>
              <Text style={styles.signLine}>{t.signSignature}</Text>
            </View>
          </View>
          <Text style={styles.fingerprint}>
            {t.fingerprint} SHA-256: {contentHash}
          </Text>
          <Text style={styles.fingerprint}>
            {t.lastSequence}: {content.lastSequenceNumber}
          </Text>
        </View>

        <View style={styles.footer} fixed>
          <Text>
            {content.coop.name} - {t.asOf} {day(content.asOf)} - SHA-256 {contentHash.slice(0, 16)}
          </Text>
          <Text
            render={({ pageNumber, totalPages }) => `${t.page} ${pageNumber} / ${totalPages}`}
          />
        </View>
      </Page>
    </Document>
  );
};
