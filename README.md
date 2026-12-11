# CellForensics

Application web de forensique réseau cellulaire (3GPP). Elle fonctionne **entièrement dans le navigateur** : pas de serveur, pas de dépendance, et une politique CSP qui bloque tout appel réseau.

## Fonctions

| Module | Contenu |
|---|---|
| Géolocalisation | Grille de vraisemblance Timing Advance (GSM/LTE/NR) + azimut + RSRP différentiel, zones 50/90/95 %, export GeoJSON |
| SMS PDU | SMS-DELIVER / SMS-SUBMIT : GSM 7 bits, UCS-2, 8 bits, UDH (concaténation), SCTS vers UTC, SMS « Type 0 » |
| Identifiants | IMEI / IMEISV (Luhn), IMSI, ECI 4G, NCI 5G |
| Protobuf | Décodage sans fichier `.proto` |
| SHA-256 | Empreinte des pièces avant traitement |

## Utilisation

Ouvrez `index.html` dans un navigateur récent. Cliquez sur « Exemple fictif » pour un cas de démonstration.

Tests (Node 18 ou plus) : `npm test`

## Modèle de géolocalisation

- **TA** : couronne `(TA ± 0,5) × pas`, avec un pas d’environ 553,5 m (GSM), 78,1 m (LTE) et 78,1 / 2^µ m (NR). La pénalité est plus faible à l’intérieur de l’anneau, car les trajets multiples allongent la distance mesurée.
- **Azimut** : appliqué à la cellule avec TA, nul dans l’ouverture puis gaussien au-delà.
- **RSRP** : modèle log-distance et diagramme d’antenne horizontal (3GPP TR 36.814). Le décalage de puissance commun est estimé en chaque point, ce qui suppose des antennes de puissance et de fréquence comparables.
- **Zones** : régions de plus haute densité de la grille, avec a priori uniforme sur la surface calculée.

## Limites

- Les pourcentages sont relatifs au modèle et à ses hypothèses. Ils **ne sont pas calibrés** sur des mesures de terrain et ne constituent pas une preuve de présence.
- Le relief, le bâti et le downtilt ne sont pas pris en compte.
- Projection plane locale. L’export est en WGS84 (RFC 7946) : reprojetez en Lambert-93 ou en LV95 dans QGIS.
- Sur de très grandes distances, la maille peut dépasser la largeur de l’anneau TA, qui est alors élargi.
- Les décodeurs couvrent les cas courants, pas l’intégralité des spécifications. Recoupez avec un second outil.

## Usage légal

Destiné à la formation, à la recherche et aux analyses sur des données obtenues légalement (réquisition, consentement, vos propres appareils). Le respect de la LPD, du RGPD et du droit applicable vous incombe.

## Licence

MIT
