# Contrat de Sous-traitance
Dernière mise à jour : 1er décembre 2026

CONTRAT DE SOUS-TRAITANCE

Conformément à l'article 28 du Règlement Général sur la Protection des Données (UE) 2016/679 (« RGPD »)

Entre :
- La Coopérative utilisant la plateforme OpenCoop (ci-après « Responsable du traitement »)
- Armlab BV, agissant sous le nom OpenCoop, prestataire de services logiciels établi en Belgique, siège social : Sint-Hubertusstraat 67, 3730 Bilzen-Hoeselt, numéro d'entreprise 0899.277.201, TVA BE0899.277.201 (ci-après « Sous-traitant »)

Ci-après conjointement dénommés les « Parties ».

1. Objet et durée

1.1 Le présent Contrat de Sous-traitance (« CST ») régit le traitement des données personnelles par le Sous-traitant pour le compte du Responsable du traitement dans le cadre de l'utilisation de la plateforme OpenCoop (« Plateforme »).

1.2 Le présent CST reste en vigueur pendant toute la durée d'utilisation de la Plateforme par le Responsable du traitement, telle que définie dans les Conditions Générales.

1.3 Le Sous-traitant ne traite les données personnelles qu'aux fins de la fourniture des services de la Plateforme et conformément aux instructions documentées du Responsable du traitement.

1.4 Le présent CST est une annexe aux Conditions Générales. Il est accepté électroniquement lors de l'inscription via une case à cocher, par une personne qui déclare avoir le pouvoir d'engager la Coopérative. L'application enregistre l'utilisateur, l'horodatage et la version. Le présent CST est disponible en pdf à télécharger. Sur demande, le Sous-traitant fournit un exemplaire signé.

2. Nature et finalité du traitement

2.1 Le Sous-traitant fournit une plateforme SaaS de gestion coopérative des coopérateurs. Les activités de traitement comprennent :
- Stockage et gestion des registres de coopérateurs
- Traitement des transactions de parts (souscriptions, cessions, transferts)
- Calcul et administration des dividendes
- Génération de documents juridiques (certificats de parts, attestations fiscales, aperçus annuels)
- Communication avec les coopérateurs pour le compte de la Coopérative
- Rapprochement des paiements via les communications structurées belges (OGM)

3. Types de données personnelles

3.1 Les catégories suivantes de données personnelles sont traitées :
- Données d'identité : nom complet, date de naissance, numéro de registre national
- Données de contact : adresse e-mail, numéro de téléphone, adresse postale
- Données financières : IBAN, BIC, historique des transactions, relevés de dividendes
- Données d'entreprise (pour les personnes morales) : nom de la société, numéro d'entreprise (BCE), numéro de TVA, forme juridique
- Données de compte : identifiants de connexion (mot de passe stocké uniquement sous forme de hash), langue préférée, attributions de rôles

3.2 Le numéro de registre national n'est complété par le Responsable du traitement que lorsqu'il existe une base juridique ou une autorisation, notamment en vertu de la loi du 8 août 1983 organisant un Registre national des personnes physiques. Le Responsable du traitement est responsable de cette saisie et de sa licéité.

4. Catégories de personnes concernées

4.1 Les personnes concernées sont :
- Les coopérateurs (personnes physiques, personnes morales et mineurs représentés par leurs représentants légaux) de la Coopérative
- Les administrateurs et le personnel de la Coopérative qui utilisent la Plateforme

5. Obligations du Sous-traitant

5.1 Confidentialité : Le Sous-traitant veille à ce que toutes les personnes autorisées à traiter des données personnelles se soient engagées à respecter la confidentialité ou soient soumises à une obligation légale de confidentialité appropriée.

5.2 Mesures de sécurité : Le Sous-traitant met en œuvre les mesures techniques et organisationnelles appropriées pour assurer un niveau de sécurité adapté au risque, notamment :
- Chiffrement des données en transit (TLS) et au repos
- Contrôles d'accès et autorisation basée sur les rôles
- Audits de sécurité réguliers et évaluations des vulnérabilités
- Pratiques de développement sécurisé
- Sauvegardes automatisées avec chiffrement
- Les numéros de registre national sont chiffrés au niveau applicatif avant stockage

5.3 Gestion des sous-traitants ultérieurs : Le Sous-traitant ne fait appel à aucun autre sous-traitant sans l'autorisation générale écrite préalable du Responsable du traitement. Le Responsable du traitement donne par la présente son autorisation générale pour les sous-traitants ultérieurs énumérés à l'article 7 du présent CST. Le Sous-traitant informe le Responsable du traitement de tout changement prévu concernant l'ajout ou le remplacement de sous-traitants ultérieurs, donnant au Responsable du traitement la possibilité de s'y opposer.

5.4 Assistance : Le Sous-traitant aide le Responsable du traitement à assurer le respect des obligations découlant des articles 32 à 36 du RGPD, compte tenu de la nature du traitement et des informations dont dispose le Sous-traitant.

5.5 Demandes des personnes concernées : Le Sous-traitant aide le Responsable du traitement, par des mesures techniques et organisationnelles appropriées, dans la mesure du possible, à s'acquitter de son obligation de répondre aux demandes d'exercice des droits des personnes concernées énoncés au Chapitre III du RGPD.

6. Obligations du Responsable du traitement

6.1 Le Responsable du traitement :
- Veille à disposer d'une base juridique pour le traitement des données personnelles via la Plateforme
- Fournit des instructions documentées au Sous-traitant concernant le traitement des données personnelles
- Veille à ce que les personnes concernées soient informées du traitement de leurs données personnelles conformément aux articles 13 et 14 du RGPD
- Est responsable de l'exactitude et de la licéité des données personnelles fournies au Sous-traitant
- Ne complète le numéro de registre national que lorsqu'il existe une base juridique ou une autorisation, notamment en vertu de la loi du 8 août 1983 organisant un Registre national des personnes physiques, et en est responsable

7. Sous-traitants ultérieurs

7.1 Le Sous-traitant fait actuellement appel aux sous-traitants ultérieurs suivants :

| Sous-traitant | Finalité | Localisation |
|---|---|---|
| Hetzner Online GmbH | Hébergement de l'application, de la base de données, des fichiers téléversés, de l'analytique et du suivi des erreurs auto-hébergés, et des sauvegardes locales chiffrées | Falkenstein, Allemagne |
| Cloudflare, Inc. | DNS, CDN/reverse proxy et terminaison TLS | Périphérie mondiale, y compris hors de l'UE |
| Cloudflare, Inc. (R2) | Sauvegarde hors site, chiffrée avant envoi, conservation de 30 jours | Juridiction UE |
| OVH SAS (OVHcloud) | Archives de sauvegarde chiffrées | France |
| Sendinblue SAS (Brevo) | E-mail transactionnel | France (leur contrat de sous-traitance autorise un traitement hors EEE par leurs propres sous-traitants) |
| Stripe Payments Europe, Limited (Irlande) | Facturation au niveau de la coopérative | Irlande. Stripe peut faire appel à une société du groupe aux États-Unis, sous le cadre de protection des données UE-États-Unis ou les clauses contractuelles types. |
| Google Ireland Ltd / Google LLC | Connexion avec Google | Irlande / États-Unis |
| Apple Distribution International Ltd / Apple Inc. | Connexion avec Apple | Irlande / États-Unis |
| Microsoft Ireland Operations Ltd | E-mail entrant pour le domaine opencoop.be (Microsoft 365) | UE (région du locataire) |
| GitHub, Inc. | Retours dans l'application, stockés dans un dépôt privé | États-Unis |

7.2 L'application, la base de données et les sauvegardes sont hébergées dans l'Union européenne. Cloudflare traite le trafic sur son réseau mondial, y compris hors de l'UE. Les transferts vers des prestataires américains reposent sur le cadre de protection des données UE-États-Unis (EU-U.S. Data Privacy Framework) ou sur les clauses contractuelles types, ou sur les deux.

7.3 Le Sous-traitant impose les mêmes obligations en matière de protection des données que celles prévues dans le présent CST à tout sous-traitant ultérieur par voie de contrat, garantissant que le traitement des données personnelles répond aux exigences du RGPD.

8. Conservation et suppression des données

8.1 Le Sous-traitant traite les données personnelles pendant la durée du contrat. À la fin des services de la Plateforme :
- Le Responsable du traitement dispose de 30 jours pour demander une exportation de toutes ses données
- Le Sous-traitant supprime les données personnelles traitées pour le compte du Responsable du traitement dans les 60 jours suivant la résiliation, y compris par la rotation des sauvegardes, sauf si le droit européen ou belge exige une conservation plus longue
- Les données de transaction peuvent être conservées jusqu'à 7 ans pour se conformer à la réglementation comptable belge

8.2 Le Sous-traitant fournit une confirmation écrite de la suppression des données sur demande du Responsable du traitement.

9. Notification de violation de données

9.1 Le Sous-traitant notifie le Responsable du traitement sans retard injustifié, et en tout état de cause dans les 72 heures, après avoir pris connaissance d'une violation de données personnelles.

9.2 La notification comprend :
- Une description de la nature de la violation, y compris les catégories et le nombre approximatif de personnes concernées et d'enregistrements de données
- Le nom et les coordonnées du point de contact du Sous-traitant
- Une description des conséquences probables de la violation
- Une description des mesures prises ou proposées pour remédier à la violation

9.3 Le Sous-traitant coopère avec le Responsable du traitement et prend les mesures commerciales raisonnables demandées par le Responsable du traitement pour aider à l'investigation, à l'atténuation et à la remédiation de chaque violation de données personnelles.

10. Droits d'audit

10.1 Le Sous-traitant met à la disposition du Responsable du traitement toutes les informations nécessaires pour démontrer le respect des obligations prévues à l'article 28 du RGPD.

10.2 Le Sous-traitant autorise et contribue aux audits, y compris les inspections, menés par le Responsable du traitement ou un autre auditeur mandaté par le Responsable du traitement. Ces audits sont effectués avec un préavis raisonnable et pendant les heures normales de bureau.

10.3 Le Responsable du traitement supporte les coûts de tout audit ou inspection qu'il initie, sauf si l'audit révèle une violation substantielle du présent CST par le Sous-traitant.

11. Transferts internationaux

11.1 L'application, la base de données et les sauvegardes sont hébergées dans l'Union européenne. Cloudflare traite le trafic sur son réseau mondial, y compris hors de l'UE. Les transferts vers des prestataires américains reposent sur le cadre de protection des données UE-États-Unis (EU-U.S. Data Privacy Framework) ou sur les clauses contractuelles types, ou sur les deux. Le contrat de sous-traitance de Sendinblue SAS (Brevo) autorise leurs propres sous-traitants à traiter des données en dehors de l'EEE.

11.2 Les autres transferts de données personnelles vers un pays en dehors de l'UE/EEE que ceux qui découlent des sous-traitants ultérieurs mentionnés à l'article 7 n'ont pas lieu sans le consentement écrit préalable du Responsable du traitement et sans garanties appropriées conformément au chapitre V du RGPD.

12. Résiliation et restitution/suppression des données

12.1 À la résiliation du contrat entre les Parties, les règles suivantes s'appliquent, conformément aux Conditions Générales :
- Le Responsable du traitement dispose de 30 jours pour demander une exportation de toutes les données personnelles, dans un format structuré, couramment utilisé et lisible par machine
- Le Sous-traitant supprime les données personnelles dans les 60 jours suivant la résiliation, y compris par la rotation des sauvegardes, et confirme cette suppression par écrit sur demande

12.2 Cette obligation ne s'applique pas dans la mesure où le Sous-traitant est tenu par le droit européen ou belge de conserver tout ou partie des données personnelles.

12.3 Les dispositions du présent CST qui, par leur nature, doivent survivre à la résiliation restent en vigueur après la résiliation du contrat.

13. Droit applicable

13.1 Le présent CST est régi par et interprété conformément au droit belge.

13.2 Tout litige découlant de ou lié au présent CST est soumis à la compétence exclusive des tribunaux de l'arrondissement judiciaire du Limbourg, division Tongres.

14. Modifications du présent CST

14.1 Le Sous-traitant peut modifier le présent CST et annonce les modifications au moins 30 jours à l'avance, par e-mail ou via la Plateforme. Si une modification est défavorable au Responsable du traitement, celui-ci peut résilier le contrat comme prévu dans les Conditions Générales.

15. Contact

Pour toute question relative au présent Contrat de Sous-traitance :
- E-mail : support@opencoop.be
- Sous-traitant : Armlab BV, agissant sous le nom OpenCoop
- Adresse : Sint-Hubertusstraat 67, 3730 Bilzen-Hoeselt, Belgique
- Numéro d'entreprise : 0899.277.201
- TVA : BE0899.277.201
- Autorité de contrôle : Autorité de protection des données (APD), Rue de la Presse 35, 1000 Bruxelles, contact@apd-gba.be
