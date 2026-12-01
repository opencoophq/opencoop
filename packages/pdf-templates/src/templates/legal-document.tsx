import React from 'react';
import { Document, Page, Text, View, StyleSheet } from '@react-pdf/renderer';

// Structural copy of LegalDocument in @opencoop/shared (legal-document.ts). This package
// does not depend on @opencoop/shared, so the shape is repeated here; TypeScript checks
// the match wherever a parsed document is passed in.
export type LegalPdfBlock =
  | { type: 'heading'; text: string; tight?: boolean }
  | { type: 'paragraph'; text: string; tight?: boolean }
  | { type: 'bullets'; items: string[]; tight?: boolean }
  | { type: 'table'; header: string[]; rows: string[][]; tight?: boolean };

export interface LegalDocumentPdfProps {
  title: string;
  lastUpdated: string;
  blocks: LegalPdfBlock[];
  /** Footer text, left side, e.g. "OpenCoop — Data Processing Agreement — 2026-12-01". */
  footer: string;
}

const BORDER = '#d1d5db';

const styles = StyleSheet.create({
  page: {
    paddingTop: 50,
    paddingHorizontal: 55,
    paddingBottom: 70,
    fontFamily: 'Helvetica',
    fontSize: 10,
    color: '#111827',
  },
  body: { lineHeight: 1.4 },
  title: { fontSize: 20, fontFamily: 'Helvetica-Bold', marginBottom: 4 },
  lastUpdated: { fontSize: 10, color: '#6b7280', marginBottom: 18 },
  heading: { fontSize: 13, fontFamily: 'Helvetica-Bold', marginTop: 16, marginBottom: 2 },
  paragraph: { marginTop: 7 },
  tight: { marginTop: 2 },
  bulletRow: { flexDirection: 'row', marginTop: 2, paddingLeft: 10 },
  bulletMark: { width: 12 },
  bulletText: { flex: 1 },
  table: { marginTop: 8, borderTop: `1 solid ${BORDER}`, borderLeft: `1 solid ${BORDER}` },
  row: { flexDirection: 'row' },
  cell: {
    flex: 1,
    padding: 4,
    fontSize: 9,
    borderRight: `1 solid ${BORDER}`,
    borderBottom: `1 solid ${BORDER}`,
  },
  headCell: { fontFamily: 'Helvetica-Bold', backgroundColor: '#f3f4f6' },
  footer: {
    position: 'absolute',
    bottom: 28,
    left: 55,
    right: 55,
    flexDirection: 'row',
    justifyContent: 'space-between',
    fontSize: 8,
    color: '#6b7280',
  },
});

function renderBlock(block: LegalPdfBlock, i: number) {
  const gap = block.tight ? styles.tight : styles.paragraph;
  switch (block.type) {
    case 'heading':
      return (
        <Text key={i} style={styles.heading} minPresenceAhead={40}>
          {block.text}
        </Text>
      );
    case 'paragraph':
      return (
        <Text key={i} style={gap}>
          {block.text}
        </Text>
      );
    case 'bullets':
      return (
        <View key={i} style={block.tight ? styles.tight : { marginTop: 4 }}>
          {block.items.map((item, j) => (
            <View key={j} style={styles.bulletRow} wrap={false}>
              <Text style={styles.bulletMark}>•</Text>
              <Text style={styles.bulletText}>{item}</Text>
            </View>
          ))}
        </View>
      );
    case 'table':
      return (
        <View key={i} style={styles.table}>
          <View style={styles.row} wrap={false}>
            {block.header.map((cell, c) => (
              <Text key={c} style={[styles.cell, styles.headCell]}>
                {cell}
              </Text>
            ))}
          </View>
          {block.rows.map((row, r) => (
            <View key={r} style={styles.row} wrap={false}>
              {row.map((cell, c) => (
                <Text key={c} style={styles.cell}>
                  {cell}
                </Text>
              ))}
            </View>
          ))}
        </View>
      );
  }
}

export function LegalDocumentPdf({ title, lastUpdated, blocks, footer }: LegalDocumentPdfProps) {
  return (
    <Document title={title}>
      <Page size="A4" style={styles.page}>
        <View style={styles.footer} fixed>
          <Text>{footer}</Text>
          <Text render={({ pageNumber, totalPages }) => `${pageNumber} / ${totalPages}`} />
        </View>
        <Text style={styles.title}>{title}</Text>
        <Text style={styles.lastUpdated}>{lastUpdated}</Text>
        {/* lineHeight lives here: set on <Page> it makes the fixed footer disappear. */}
        <View style={styles.body}>{blocks.map(renderBlock)}</View>
      </Page>
    </Document>
  );
}
