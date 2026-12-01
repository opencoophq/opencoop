# Data Processing Agreement
Last updated: 1 December 2026

DATA PROCESSING AGREEMENT

Pursuant to Article 28 of the General Data Protection Regulation (EU) 2016/679 ("GDPR")

Between:
- The Cooperative using the OpenCoop platform (hereinafter "Controller" or "Data Controller")
- Armlab BV, trading as OpenCoop, a software service provider based in Belgium, registered office: Sint-Hubertusstraat 67, 3730 Bilzen-Hoeselt, enterprise number 0899.277.201, VAT BE0899.277.201 (hereinafter "Processor" or "Data Processor")

Hereinafter jointly referred to as the "Parties".

1. Subject Matter and Duration

1.1 This Data Processing Agreement ("DPA") governs the processing of personal data by the Processor on behalf of the Controller in connection with the use of the OpenCoop platform ("Platform").

1.2 This DPA shall remain in effect for the duration of the Controller's use of the Platform, as defined in the Terms & Conditions.

1.3 The Processor shall process personal data only for the purpose of providing the Platform services and in accordance with the Controller's documented instructions.

1.4 This DPA is an annex to the Terms & Conditions. It is accepted electronically at sign-up via a checkbox, by a person who declares that they have authority to bind the Cooperative. The application logs the user, the timestamp and the version. This DPA is available as a downloadable PDF. On request, the Processor will provide a signed copy.

2. Nature and Purpose of Processing

2.1 The Processor provides a SaaS platform for cooperative shareholder management. Processing activities include:
- Storage and management of shareholder records
- Processing of share transactions (purchases, sales, transfers)
- Calculation and administration of dividends
- Generation of legal documents (share certificates, tax statements, annual overviews)
- Communication with shareholders on behalf of the Cooperative
- Payment matching via Belgian structured communication codes (OGM)

3. Types of Personal Data

3.1 The following categories of personal data are processed:
- Identity data: full name, date of birth, national ID number (rijksregisternummer)
- Contact data: email address, phone number, postal address
- Financial data: IBAN, BIC, share transaction history, dividend payment records
- Company data (for corporate shareholders): company name, registration number (KBO/BCE), VAT number, legal form
- Account data: login credentials (password stored as hash only), preferred language, role assignments

3.2 The national register number (rijksregisternummer) is completed by the Controller only where a legal basis or authorisation exists, including under the Law of 8 August 1983 organising a National Register of Natural Persons. The Controller is responsible for that completion and for its lawfulness.

4. Categories of Data Subjects

4.1 The data subjects are:
- Shareholders (individuals, companies, and minors represented by legal guardians) of the Cooperative
- Cooperative administrators and staff who use the Platform

5. Processor Obligations

5.1 Confidentiality: The Processor shall ensure that all persons authorised to process personal data have committed themselves to confidentiality or are under an appropriate statutory obligation of confidentiality.

5.2 Security measures: The Processor shall implement appropriate technical and organisational measures to ensure a level of security appropriate to the risk, including:
- Encryption of data in transit (TLS) and at rest
- Access controls and role-based authorisation
- Regular security audits and vulnerability assessments
- Secure development practices
- Automated backups with encryption
- National ID numbers are encrypted at the application level before storage

5.3 Sub-processor management: The Processor shall not engage another processor without prior general written authorisation of the Controller. The Controller hereby provides general authorisation for the sub-processors listed in Section 7 of this DPA. The Processor shall inform the Controller of any intended changes concerning the addition or replacement of sub-processors, giving the Controller the opportunity to object to such changes.

5.4 Assistance: The Processor shall assist the Controller in ensuring compliance with the obligations pursuant to Articles 32 to 36 of the GDPR, taking into account the nature of processing and the information available to the Processor.

5.5 Data subject requests: The Processor shall assist the Controller by appropriate technical and organisational measures, insofar as this is possible, for the fulfilment of the Controller's obligation to respond to requests for exercising the data subject's rights laid down in Chapter III of the GDPR.

6. Controller Obligations

6.1 The Controller shall:
- Ensure that it has a lawful basis for the processing of personal data through the Platform
- Provide documented instructions to the Processor regarding the processing of personal data
- Ensure that data subjects are informed about the processing of their personal data in accordance with Articles 13 and 14 of the GDPR
- Be responsible for the accuracy and lawfulness of the personal data provided to the Processor
- Complete the national register number (rijksregisternummer) only where a legal basis or authorisation exists, including under the Law of 8 August 1983 organising a National Register of Natural Persons, and be responsible for that

7. Sub-processors

7.1 The Processor currently uses the following sub-processors:

| Sub-processor | Purpose | Location |
|---|---|---|
| Hetzner Online GmbH | Hosting of the application, database, uploads, self-hosted analytics and error tracking, and local encrypted backups | Falkenstein, Germany |
| Cloudflare, Inc. | DNS, CDN/reverse proxy and TLS termination | Global edge, including outside the EU |
| Cloudflare, Inc. (R2) | Off-site backup, encrypted before upload, 30-day retention | EU jurisdiction |
| OVH SAS (OVHcloud) | Encrypted backup archives | France |
| Sendinblue SAS (Brevo) | Transactional email | France (their DPA allows processing outside the EEA by their own sub-processors) |
| Stripe Payments Europe, Limited (Ireland) | Billing at cooperative level | Ireland. Stripe may use a U.S. group company, under the EU-U.S. Data Privacy Framework or the standard contractual clauses. |
| Google Ireland Ltd / Google LLC | Sign in with Google | Ireland / United States |
| Apple Distribution International Ltd / Apple Inc. | Sign in with Apple | Ireland / United States |
| Microsoft Ireland Operations Ltd | Incoming email for the opencoop.be domain (Microsoft 365) | EU (tenant region) |
| GitHub, Inc. | In-app feedback stored in a private repository | United States |

7.2 The application, the database and the backups are hosted in the European Union. Cloudflare handles traffic on its global network, including outside the EU. Transfers to U.S. providers rely on the EU-U.S. Data Privacy Framework or the standard contractual clauses, or both.

7.3 The Processor shall impose the same data protection obligations as set out in this DPA on any sub-processor by way of a contract, ensuring that the processing of personal data meets the requirements of the GDPR.

8. Data Retention and Deletion

8.1 The Processor shall process personal data for the duration of the agreement. Upon termination of the Platform services:
- The Controller has 30 days to request an export of all its data
- The Processor shall delete the personal data processed on behalf of the Controller within 60 days after termination, including through backup rotation, unless EU or Belgian law requires further storage
- Transaction data may be retained for up to 7 years to comply with Belgian accounting regulations

8.2 The Processor shall provide written confirmation of data deletion upon request by the Controller.

9. Data Breach Notification

9.1 The Processor shall notify the Controller without undue delay, and in any event within 72 hours, after becoming aware of a personal data breach.

9.2 The notification shall include:
- A description of the nature of the breach, including the categories and approximate number of data subjects and records concerned
- The name and contact details of the Processor's point of contact
- A description of the likely consequences of the breach
- A description of the measures taken or proposed to address the breach

9.3 The Processor shall cooperate with the Controller and take such reasonable commercial steps as are directed by the Controller to assist in the investigation, mitigation, and remediation of each such personal data breach.

10. Audit Rights

10.1 The Processor shall make available to the Controller all information necessary to demonstrate compliance with the obligations laid down in Article 28 of the GDPR.

10.2 The Processor shall allow for and contribute to audits, including inspections, conducted by the Controller or another auditor mandated by the Controller. Such audits shall be carried out with reasonable prior notice and during normal business hours.

10.3 The Controller shall bear the costs of any audit or inspection it initiates, unless the audit reveals a material breach of this DPA by the Processor.

11. International Transfers

11.1 The application, the database and the backups are hosted in the European Union. Cloudflare handles traffic on its global network, including outside the EU. Transfers to U.S. providers rely on the EU-U.S. Data Privacy Framework or the standard contractual clauses, or both. The data processing agreement of Sendinblue SAS (Brevo) allows their own sub-processors to process data outside the EEA.

11.2 Transfers of personal data to a country outside the EU/EEA other than those that follow from the sub-processors listed in article 7 shall not take place without the prior written consent of the Controller and without appropriate safeguards in accordance with Chapter V of the GDPR.

12. Termination and Data Return/Deletion

12.1 Upon termination of the agreement between the Parties, the following applies, in accordance with the Terms & Conditions:
- The Controller has 30 days to request an export of all personal data, in a structured, commonly used, and machine-readable format
- The Processor shall delete the personal data within 60 days after termination, including through backup rotation, and shall confirm that deletion in writing upon request

12.2 This obligation does not apply to the extent that the Processor is required by EU or Belgian law to retain some or all of the personal data.

12.3 The provisions of this DPA that by their nature should survive termination shall remain in effect after the termination of the agreement.

13. Governing Law

13.1 This DPA shall be governed by and construed in accordance with the laws of Belgium.

13.2 Any disputes arising out of or in connection with this DPA shall be submitted to the exclusive jurisdiction of the courts of the judicial district of Limburg, division Tongeren.

14. Changes to this DPA

14.1 The Processor may change this DPA and will announce changes at least 30 days in advance, by email or through the Platform. If a change is detrimental to the Controller, the Controller may terminate the agreement as set out in the Terms & Conditions.

15. Contact

For questions regarding this Data Processing Agreement:
- Email: support@opencoop.be
- Processor: Armlab BV, trading as OpenCoop
- Address: Sint-Hubertusstraat 67, 3730 Bilzen-Hoeselt, Belgium
- Enterprise number: 0899.277.201
- VAT: BE0899.277.201
- Supervisory authority: Belgian Data Protection Authority (Gegevensbeschermingsautoriteit), Drukpersstraat 35, 1000 Brussels, contact@apd-gba.be
