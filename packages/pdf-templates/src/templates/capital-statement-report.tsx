import React from 'react';
import { Document, Page, Text, View, StyleSheet } from '@react-pdf/renderer';
import { StackedAreaChart } from '../charts/stacked-area-chart';
import type { StackedAreaDataPoint } from '../charts/stacked-area-chart';

const styles = StyleSheet.create({
  page: {
    padding: 40,
    fontFamily: 'Helvetica',
    fontSize: 11,
  },
  header: {
    textAlign: 'center',
    marginBottom: 24,
  },
  title: {
    fontSize: 22,
    fontFamily: 'Helvetica-Bold',
    marginBottom: 8,
  },
  subtitle: {
    fontSize: 13,
    color: '#666666',
    marginBottom: 4,
  },
  dateRange: {
    fontSize: 10,
    color: '#888888',
  },
  section: {
    marginBottom: 20,
  },
  sectionTitle: {
    fontSize: 13,
    fontFamily: 'Helvetica-Bold',
    marginBottom: 8,
    borderBottom: '1 solid #1e40af',
    paddingBottom: 4,
    color: '#1e40af',
  },
  balanceBox: {
    backgroundColor: '#f0f4ff',
    padding: 12,
    marginBottom: 16,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  balanceLabel: {
    fontSize: 12,
    color: '#1e40af',
    fontFamily: 'Helvetica-Bold',
  },
  balanceValue: {
    fontSize: 16,
    fontFamily: 'Helvetica-Bold',
    color: '#1e40af',
  },
  closingBalanceBox: {
    backgroundColor: '#1e40af',
    padding: 12,
    marginTop: 8,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  closingBalanceLabel: {
    fontSize: 12,
    color: '#ffffff',
    fontFamily: 'Helvetica-Bold',
  },
  closingBalanceValue: {
    fontSize: 16,
    fontFamily: 'Helvetica-Bold',
    color: '#ffffff',
  },
  table: {
    marginTop: 4,
  },
  tableHeader: {
    flexDirection: 'row',
    backgroundColor: '#f0f4ff',
    paddingVertical: 5,
    paddingHorizontal: 4,
    fontFamily: 'Helvetica-Bold',
    fontSize: 9,
    borderBottom: '1 solid #c7d2fe',
  },
  tableRow: {
    flexDirection: 'row',
    paddingVertical: 4,
    paddingHorizontal: 4,
    borderBottom: '0.5 solid #eeeeee',
    fontSize: 9,
  },
  tableRowAlt: {
    flexDirection: 'row',
    paddingVertical: 4,
    paddingHorizontal: 4,
    borderBottom: '0.5 solid #eeeeee',
    fontSize: 9,
    backgroundColor: '#fafafa',
  },
  colDate: { width: '12%' },
  colType: { width: '14%' },
  colShareholder: { width: '26%' },
  colShareClass: { width: '18%' },
  colQty: { width: '10%', textAlign: 'right' },
  colAmount: { width: '20%', textAlign: 'right' },
  note: { fontSize: 9, color: '#555555', marginBottom: 6 },
  statusOk: {
    fontSize: 10,
    fontFamily: 'Helvetica-Bold',
    color: '#166534',
    backgroundColor: '#dcfce7',
    padding: 6,
    marginBottom: 8,
  },
  statusBad: {
    fontSize: 10,
    fontFamily: 'Helvetica-Bold',
    color: '#991b1b',
    backgroundColor: '#fee2e2',
    padding: 6,
    marginBottom: 8,
  },
  noticeBox: {
    backgroundColor: '#fef3c7',
    border: '1 solid #b45309',
    padding: 8,
    marginBottom: 16,
  },
  noticeText: {
    fontSize: 10,
    fontFamily: 'Helvetica-Bold',
    color: '#78350f',
  },
  classTitle: { fontSize: 10, fontFamily: 'Helvetica-Bold', marginTop: 6, marginBottom: 2 },
  recColLabel: { width: '22%' },
  recColNum: { width: '13%', textAlign: 'right' },
  footer: {
    position: 'absolute',
    bottom: 40,
    left: 40,
    right: 40,
    flexDirection: 'row',
    justifyContent: 'space-between',
    fontSize: 9,
    color: '#999999',
    borderTop: '1 solid #eeeeee',
    paddingTop: 10,
  },
});

export interface CapitalStatementRegisterMeasures {
  shares: number;
  subscribed: number;
  paidIn: number;
}

export interface CapitalStatementRegisterClass {
  shareClassCode: string;
  shareClassName: string;
  opening: CapitalStatementRegisterMeasures;
  mutations: CapitalStatementRegisterMeasures;
  closing: CapitalStatementRegisterMeasures;
  difference: CapitalStatementRegisterMeasures;
  reconciled: boolean;
}

/** Register-based reconciliation, present when the coop's capital export is on. */
export interface CapitalStatementRegisterSection {
  lastSequenceNumber: number;
  reconciled: boolean;
  classes: CapitalStatementRegisterClass[];
}

type Lang = 'nl' | 'en' | 'fr' | 'de';

/**
 * Notice for a coop whose capital export is on but whose register is not initialised: the
 * figures come from the payments. The API's capital-statement CSV uses the same text.
 */
export const REGISTER_NOT_INITIALISED_TEXT = {
  nl: 'Aandelenregister niet geïnitialiseerd: deze cijfers komen uit de betalingen, niet uit het aandelenregister.',
  fr: 'Registre des parts non initialisé : ces chiffres proviennent des paiements, pas du registre des parts.',
  de: 'Anteilsregister nicht initialisiert: Diese Zahlen stammen aus den Zahlungen, nicht aus dem Anteilsregister.',
  en: 'Share register not initialised: these figures come from the payments, not from the share register.',
} as const;

const REGISTER_TEXT: Record<
  Lang,
  {
    title: string;
    period: string;
    openingBalance: string;
    closingBalance: string;
    capitalGrowth: string;
    movements: string;
    colDate: string;
    colType: string;
    colShareholder: string;
    colShareClass: string;
    colQty: string;
    colAmount: string;
    generated: string;
    page: string;
    dateRule: string;
    reconciliation: string;
    reconciled: string;
    difference: string;
    cutoff: string;
    rowOpening: string;
    rowMutations: string;
    rowClosing: string;
    rowDifference: string;
    shares: string;
    subscribed: string;
    paidIn: string;
    total: string;
    openingSubscribed: string;
    closingSubscribed: string;
    openingPaidIn: string;
    closingPaidIn: string;
    types: Record<string, string>;
  }
> = {
  nl: {
    title: 'Kapitaaloverzicht',
    period: 'Periode',
    openingBalance: 'Beginsaldo',
    closingBalance: 'Eindsaldo',
    capitalGrowth: 'Kapitaalevolutie per project',
    movements: 'Kapitaalbewegingen',
    colDate: 'Datum',
    colType: 'Type',
    colShareholder: 'Aandeelhouder',
    colShareClass: 'Aandelenklasse',
    colQty: 'Aantal',
    colAmount: 'Gestort bedrag',
    generated: 'Gegenereerd op',
    page: 'Pagina',
    dateRule:
      'Datumregel: onderschreven kapitaal telt op de registratiedatum, gestort kapitaal op de bankdatum van de betaling, overdrachten en terugnames op hun datum in het register.',
    reconciliation: 'Afstemming met het aandelenregister',
    reconciled: 'Afgestemd: begin + mutaties = eind, en het eind klopt met de stand per klasse.',
    difference:
      'Verschil: het eindsaldo wijkt af van begin + mutaties. Controleer de rijen met een verschil.',
    cutoff: 'Register tot inschrijving nr.',
    rowOpening: 'Begin',
    rowMutations: 'Mutaties',
    rowClosing: 'Eind',
    rowDifference: 'Verschil',
    shares: 'Aandelen',
    subscribed: 'Onderschreven',
    paidIn: 'Gestort',
    total: 'Totaal',
    openingSubscribed: 'Beginsaldo onderschreven kapitaal',
    closingSubscribed: 'Eindsaldo onderschreven kapitaal',
    openingPaidIn: 'Beginsaldo gestort kapitaal',
    closingPaidIn: 'Eindsaldo gestort kapitaal',
    types: {
      ISSUE: 'Uitgifte',
      PAYMENT: 'Storting',
      TRANSFER: 'Overdracht',
      WITHDRAWAL: 'Uittreding',
      EXCLUSION: 'Uitsluiting',
      REPAYMENT: 'Terugbetaling',
      CORRECTION: 'Correctie',
    },
  },
  en: {
    title: 'Capital Statement',
    period: 'Period',
    openingBalance: 'Opening Balance',
    closingBalance: 'Closing Balance',
    capitalGrowth: 'Capital Growth by Project',
    movements: 'Capital Movements',
    colDate: 'Date',
    colType: 'Type',
    colShareholder: 'Shareholder',
    colShareClass: 'Share Class',
    colQty: 'Qty',
    colAmount: 'Paid-in amount',
    generated: 'Generated on',
    page: 'Page',
    dateRule:
      'Date rule: subscribed capital counts on the registration date, paid-in capital on the bank date of the payment, transfers and withdrawals on their date in the register.',
    reconciliation: 'Reconciliation with the share register',
    reconciled:
      'Reconciled: opening + mutations = closing, and the closing matches the holdings per class.',
    difference:
      'Difference: the closing differs from opening + mutations. Check the rows with a difference.',
    cutoff: 'Register up to entry no.',
    rowOpening: 'Opening',
    rowMutations: 'Mutations',
    rowClosing: 'Closing',
    rowDifference: 'Difference',
    shares: 'Shares',
    subscribed: 'Subscribed',
    paidIn: 'Paid-in',
    total: 'Total',
    openingSubscribed: 'Opening subscribed capital',
    closingSubscribed: 'Closing subscribed capital',
    openingPaidIn: 'Opening paid-in capital',
    closingPaidIn: 'Closing paid-in capital',
    types: {
      ISSUE: 'Issue',
      PAYMENT: 'Payment',
      TRANSFER: 'Transfer',
      WITHDRAWAL: 'Withdrawal',
      EXCLUSION: 'Exclusion',
      REPAYMENT: 'Repayment',
      CORRECTION: 'Correction',
    },
  },
  fr: {
    title: 'État du capital',
    period: 'Période',
    openingBalance: "Solde d'ouverture",
    closingBalance: 'Solde de clôture',
    capitalGrowth: 'Evolution du capital par projet',
    movements: 'Mouvements du capital',
    colDate: 'Date',
    colType: 'Type',
    colShareholder: 'Associé',
    colShareClass: 'Classe de parts',
    colQty: 'Nombre',
    colAmount: 'Montant libéré',
    generated: 'Généré le',
    page: 'Page',
    dateRule:
      "Règle de date : le capital souscrit compte à la date d'enregistrement, le capital libéré à la date bancaire du paiement, les cessions et retraits à leur date dans le registre.",
    reconciliation: 'Rapprochement avec le registre des parts',
    reconciled:
      'Rapproché : ouverture + mouvements = clôture, et la clôture correspond aux avoirs par classe.',
    difference:
      'Écart : la clôture diffère de ouverture + mouvements. Vérifiez les lignes avec un écart.',
    cutoff: "Registre jusqu'à l'inscription n°",
    rowOpening: 'Ouverture',
    rowMutations: 'Mouvements',
    rowClosing: 'Clôture',
    rowDifference: 'Écart',
    shares: 'Parts',
    subscribed: 'Souscrit',
    paidIn: 'Libéré',
    total: 'Total',
    openingSubscribed: "Capital souscrit d'ouverture",
    closingSubscribed: 'Capital souscrit de clôture',
    openingPaidIn: "Capital libéré d'ouverture",
    closingPaidIn: 'Capital libéré de clôture',
    types: {
      ISSUE: 'Émission',
      PAYMENT: 'Libération',
      TRANSFER: 'Cession',
      WITHDRAWAL: 'Retrait',
      EXCLUSION: 'Exclusion',
      REPAYMENT: 'Remboursement',
      CORRECTION: 'Correction',
    },
  },
  de: {
    title: 'Kapitalübersicht',
    period: 'Zeitraum',
    openingBalance: 'Anfangssaldo',
    closingBalance: 'Endsaldo',
    capitalGrowth: 'Kapitalentwicklung pro Projekt',
    movements: 'Kapitalbewegungen',
    colDate: 'Datum',
    colType: 'Typ',
    colShareholder: 'Mitglied',
    colShareClass: 'Anteilsklasse',
    colQty: 'Anzahl',
    colAmount: 'Eingezahlter Betrag',
    generated: 'Erstellt am',
    page: 'Seite',
    dateRule:
      'Datumsregel: gezeichnetes Kapital zählt am Registrierungsdatum, eingezahltes Kapital am Bankdatum der Zahlung, Übertragungen und Austritte an ihrem Datum im Register.',
    reconciliation: 'Abstimmung mit dem Anteilsregister',
    reconciled:
      'Abgestimmt: Anfang + Bewegungen = Ende, und das Ende entspricht den Beständen je Klasse.',
    difference:
      'Differenz: das Ende weicht von Anfang + Bewegungen ab. Prüfen Sie die Zeilen mit einer Differenz.',
    cutoff: 'Register bis Eintrag Nr.',
    rowOpening: 'Anfang',
    rowMutations: 'Bewegungen',
    rowClosing: 'Ende',
    rowDifference: 'Differenz',
    shares: 'Anteile',
    subscribed: 'Gezeichnet',
    paidIn: 'Eingezahlt',
    total: 'Gesamt',
    openingSubscribed: 'Anfangssaldo gezeichnetes Kapital',
    closingSubscribed: 'Endsaldo gezeichnetes Kapital',
    openingPaidIn: 'Anfangssaldo eingezahltes Kapital',
    closingPaidIn: 'Endsaldo eingezahltes Kapital',
    types: {
      ISSUE: 'Ausgabe',
      PAYMENT: 'Einzahlung',
      TRANSFER: 'Übertragung',
      WITHDRAWAL: 'Austritt',
      EXCLUSION: 'Ausschluss',
      REPAYMENT: 'Rückzahlung',
      CORRECTION: 'Korrektur',
    },
  },
};

export interface CapitalStatementReportProps {
  coopName: string;
  fromDate: string;
  toDate: string;
  openingBalance: number;
  closingBalance: number;
  movements: {
    date: string;
    type: string;
    shareholderName: string;
    shareClass: string;
    quantity: number;
    amount: number;
  }[];
  capitalTimeline?: {
    date: string;
    projects: { projectId: string | null; projectName: string; capital: number }[];
    total: number;
  }[];
  locale?: string;
  /** Present when the capital export is on: register-based types and reconciliation. */
  register?: CapitalStatementRegisterSection;
  /** Capital export on, register not initialised: the figures are legacy ones; show a notice. */
  registerNotInitialised?: boolean;
}

export const CapitalStatementReport: React.FC<CapitalStatementReportProps> = ({
  coopName,
  fromDate,
  toDate,
  openingBalance,
  closingBalance,
  movements,
  capitalTimeline,
  locale = 'nl',
  register,
  registerNotInitialised,
}) => {
  const lang: Lang = locale === 'nl' || locale === 'fr' || locale === 'de' ? locale : 'en';
  const rt = REGISTER_TEXT[lang];
  const legacyT =
    locale === 'nl'
      ? {
          title: 'Kapitaaloverzicht',
          period: 'Periode',
          openingBalance: 'Beginsaldo',
          closingBalance: 'Eindsaldo',
          capitalGrowth: 'Kapitaalevolutie per project',
          movements: 'Kapitaalbewegingen',
          colDate: 'Datum',
          colType: 'Type',
          colShareholder: 'Aandeelhouder',
          colShareClass: 'Aandelenklasse',
          colQty: 'Aantal',
          colAmount: 'Bedrag',
          generated: 'Gegenereerd op',
          page: 'Pagina',
        }
      : {
          title: 'Capital Statement',
          period: 'Period',
          openingBalance: 'Opening Balance',
          closingBalance: 'Closing Balance',
          capitalGrowth: 'Capital Growth by Project',
          movements: 'Capital Movements',
          colDate: 'Date',
          colType: 'Type',
          colShareholder: 'Shareholder',
          colShareClass: 'Share Class',
          colQty: 'Qty',
          colAmount: 'Amount',
          generated: 'Generated on',
          page: 'Page',
        };
  const t = register ? rt : legacyT;

  const registerLocales = { nl: 'nl-BE', en: 'en-US', fr: 'fr-BE', de: 'de-DE' } as const;
  const fmtLocale = register ? registerLocales[lang] : locale === 'nl' ? 'nl-BE' : 'en-US';
  const fmt = (n: number) =>
    new Intl.NumberFormat(fmtLocale, { style: 'currency', currency: 'EUR' }).format(n);
  const fmtNum = (n: number) => new Intl.NumberFormat(fmtLocale).format(n);

  const typeLabel = (type: string) => (register ? (rt.types[type] ?? type) : type);
  const classRows = register
    ? ([
        [rt.rowOpening, 'opening'],
        [rt.rowMutations, 'mutations'],
        [rt.rowClosing, 'closing'],
        [rt.rowDifference, 'difference'],
      ] as const)
    : [];
  const sum = (
    key: 'opening' | 'mutations' | 'closing' | 'difference',
  ): CapitalStatementRegisterMeasures =>
    (register?.classes ?? []).reduce(
      (acc, c) => ({
        shares: acc.shares + c[key].shares,
        subscribed: Math.round((acc.subscribed + c[key].subscribed) * 100) / 100,
        paidIn: Math.round((acc.paidIn + c[key].paidIn) * 100) / 100,
      }),
      { shares: 0, subscribed: 0, paidIn: 0 },
    );
  const renderMeasureRow = (
    label: string,
    m: CapitalStatementRegisterMeasures,
    key: string,
    bold = false,
  ) => (
    <View key={key} wrap={false} style={styles.tableRow}>
      <Text style={[styles.recColLabel, bold ? { fontFamily: 'Helvetica-Bold' } : {}]}>
        {label}
      </Text>
      <Text style={styles.recColNum}>{fmtNum(m.shares)}</Text>
      <Text style={styles.recColNum}>{fmt(m.subscribed)}</Text>
      <Text style={styles.recColNum}>{fmt(m.paidIn)}</Text>
    </View>
  );
  const reconTableHeader = (
    <View style={styles.tableHeader}>
      <Text style={styles.recColLabel}> </Text>
      <Text style={styles.recColNum}>{rt.shares}</Text>
      <Text style={styles.recColNum}>{rt.subscribed}</Text>
      <Text style={styles.recColNum}>{rt.paidIn}</Text>
    </View>
  );

  const generatedDate = new Date().toLocaleDateString(fmtLocale);

  return (
    <Document>
      <Page size="A4" style={styles.page}>
        <View style={styles.header}>
          <Text style={styles.title}>{coopName}</Text>
          <Text style={styles.subtitle}>{t.title}</Text>
          <Text style={styles.dateRange}>
            {t.period}: {fromDate} - {toDate}
          </Text>
        </View>

        {registerNotInitialised && (
          <View wrap={false} style={styles.noticeBox}>
            <Text style={styles.noticeText}>{REGISTER_NOT_INITIALISED_TEXT[lang]}</Text>
          </View>
        )}

        <View style={styles.section}>
          <View style={styles.balanceBox}>
            <Text style={styles.balanceLabel}>{t.openingBalance}</Text>
            <Text style={styles.balanceValue}>{fmt(openingBalance)}</Text>
          </View>
          {register && (
            <View style={styles.balanceBox}>
              <Text style={styles.balanceLabel}>{rt.openingSubscribed}</Text>
              <Text style={styles.balanceValue}>{fmt(sum('opening').subscribed)}</Text>
            </View>
          )}
        </View>

        {capitalTimeline && capitalTimeline.length > 0 && (
          <View style={styles.section}>
            <Text style={styles.sectionTitle}>{t.capitalGrowth}</Text>
            <StackedAreaChart
              data={capitalTimeline.map((b) => ({
                date: b.date,
                values: b.projects.map((p) => ({
                  key: p.projectId ?? 'unassigned',
                  label: p.projectName,
                  value: p.capital,
                })),
                total: b.total,
              }))}
              formatValue={fmt}
            />
          </View>
        )}

        <View style={styles.section}>
          <Text style={styles.sectionTitle}>{t.movements}</Text>
          {register && <Text style={styles.note}>{rt.dateRule}</Text>}
          <View style={styles.table}>
            <View style={styles.tableHeader} fixed>
              <Text style={styles.colDate}>{t.colDate}</Text>
              <Text style={styles.colType}>{t.colType}</Text>
              <Text style={styles.colShareholder}>{t.colShareholder}</Text>
              <Text style={styles.colShareClass}>{t.colShareClass}</Text>
              <Text style={styles.colQty}>{t.colQty}</Text>
              <Text style={styles.colAmount}>{t.colAmount}</Text>
            </View>
            {movements.map((mv, index) => (
              <View
                key={index}
                wrap={false}
                style={index % 2 === 0 ? styles.tableRow : styles.tableRowAlt}
              >
                <Text style={styles.colDate}>{mv.date}</Text>
                <Text style={styles.colType}>{typeLabel(mv.type)}</Text>
                <Text style={styles.colShareholder}>{mv.shareholderName}</Text>
                <Text style={styles.colShareClass}>{mv.shareClass}</Text>
                <Text style={styles.colQty}>{fmtNum(mv.quantity)}</Text>
                <Text style={styles.colAmount}>{fmt(mv.amount)}</Text>
              </View>
            ))}
          </View>
        </View>

        <View wrap={false} style={styles.section}>
          <View style={styles.closingBalanceBox}>
            <Text style={styles.closingBalanceLabel}>{t.closingBalance}</Text>
            <Text style={styles.closingBalanceValue}>{fmt(closingBalance)}</Text>
          </View>
          {register && (
            <View style={styles.closingBalanceBox}>
              <Text style={styles.closingBalanceLabel}>{rt.closingSubscribed}</Text>
              <Text style={styles.closingBalanceValue}>{fmt(sum('closing').subscribed)}</Text>
            </View>
          )}
        </View>

        {register && (
          <View style={styles.section}>
            <Text style={styles.sectionTitle}>{rt.reconciliation}</Text>
            <Text style={register.reconciled ? styles.statusOk : styles.statusBad}>
              {register.reconciled ? rt.reconciled : rt.difference}
            </Text>
            <Text style={styles.note}>
              {rt.cutoff} {register.lastSequenceNumber}
            </Text>
            {register.classes.map((c) => (
              <View key={c.shareClassCode} wrap={false}>
                <Text style={styles.classTitle}>
                  {c.shareClassName} ({c.shareClassCode})
                  {c.reconciled ? '' : ` - ${rt.rowDifference}`}
                </Text>
                {reconTableHeader}
                {classRows.map(([label, key]) =>
                  renderMeasureRow(label, c[key], `${c.shareClassCode}-${key}`),
                )}
              </View>
            ))}
            <View wrap={false}>
              <Text style={styles.classTitle}>{rt.total}</Text>
              {reconTableHeader}
              {classRows.map(([label, key]) =>
                renderMeasureRow(label, sum(key), `total-${key}`, true),
              )}
            </View>
          </View>
        )}

        <View style={styles.footer} fixed>
          <Text>
            {coopName} - {t.title} - {t.generated} {generatedDate}
          </Text>
          <Text
            render={({ pageNumber, totalPages }) => `${t.page} ${pageNumber} / ${totalPages}`}
          />
        </View>
      </Page>
    </Document>
  );
};
