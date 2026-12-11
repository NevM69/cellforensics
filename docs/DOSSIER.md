# Dossier technique : forensique réseau 3GPP et mobile Android

Synthèse d'un dossier de travail préparé avec un assistant IA, réécrite et mise en regard des outils de ce dépôt. À recouper avec les spécifications avant tout usage probatoire.

## 1. Sources de preuves

```mermaid
flowchart LR
  UE["Terminal (UE / baseband)"] -- "RRC (radio)" --> RAN["Antenne eNodeB / gNodeB"]
  UE -. "NAS (transparent pour l'antenne)" .-> CORE["Cœur MME / AMF"]
  RAN -- "S1AP / NGAP" --> CORE
  RAN -- "GTP-U (données)" --> UPF["SGW / UPF"]
  CORE --> CDR["CDR opérateur"]
```

| Source | Contenu | Accès |
|---|---|---|
| Modem du terminal | RRC, NAS, mesures | Port diagnostic (root), SCAT ou QCSuper, export GSMTAP |
| Interface radio | Diffusions SIB, paging | Réception SDR, soumise à la loi |
| Cœur de réseau | S1AP, NGAP, GTP | Réquisition ou laboratoire privé |
| Opérateur | CDR : cellules, durées, parfois TA | Réquisition |

## 2. Protocoles et spécifications

| Couche | Spécification | Encodage |
|---|---|---|
| RRC 4G / 5G | TS 36.331 / TS 38.331 | ASN.1 UPER |
| NAS 4G / 5G | TS 24.301 / TS 24.501 | TLV et champs de bits |
| S1AP / NGAP | TS 36.413 / TS 38.413 | ASN.1 APER |
| SMS PDU | TS 23.040 et 23.038 | GSM 7 bits, UCS-2 |
| MAP / Diameter S6a | TS 29.002 / TS 29.272 | ASN.1 BER / AVP |

Outils de référence : Wireshark et `tshark`, Pycrate, asn1tools.

## 3. Géolocalisation

- **Timing Advance** : une couronne de distance. Pas d'environ 553,5 m (GSM), 78,1 m (LTE) et 78,1 / 2^µ m (NR). Les trajets multiples allongent la distance mesurée.
- **Azimut** : un secteur autour de l'orientation de l'antenne, avec lobes secondaires.
- **RSRP** : modèle log-distance `PL(d) = PL(d0) + 10·n·log10(d/d0) + Xσ`. Le masquage (σ de 6 à 10 dB) interdit d'en tirer un cercle de distance.
- **Fusion** : grille de log-vraisemblance puis région de plus haute densité.

Outils : application web, ou `python3 python/vraisemblance.py docs/exemple_sites.csv` (Lambert-93, France métropolitaine). Référence de méthode : SWGDE 17-F-001, recommandations sur l'analyse historique de sites cellulaires.

## 4. Indices de fausse antenne

Aucun n'est une preuve à lui seul : rejet NAS suivi d'un repli en 2G, chiffrement nul (A5/0, EEA0, NEA0), demandes d'IMSI répétées malgré un identifiant temporaire valide, LAC/TAC incohérent, liste de voisines vide, signal anormalement fort. Le chiffrement nul ou un repli peuvent aussi avoir des causes légitimes.

## 5. Relevés de terrain sur Android

| Application | Usage | Root |
|---|---|---|
| G-NetTrack | Cellules serveuse et voisines, RSRP, TA, export texte et KML | Non |
| NetMonster | Bandes, agrégation, TA | Non |
| CellMapper | Relevé en déplacement (désactiver l'envoi automatique) | Non |
| Tower Collector | Collecte légère, CSV et GPX | Non |
| Network Signal Guru | Trames RRC / NAS, puces Qualcomm | Oui |

Le TA est souvent absent sans session active ou selon le modem. Ces relevés décrivent ce que le téléphone mesure, **pas la position des antennes** : celle-ci vient d'une base (ANFR, OFCOM, opérateur). Les fonctions des applications évoluent : vérifiez la version utilisée.

## 6. Forensique mobile Android

| Méthode | Prérequis | Portée |
|---|---|---|
| Logique (ADB) | Écran déverrouillé, débogage USB autorisé | Informations système, stockage partagé |
| Système de fichiers | Root | Bases privées des applications |

- Acquisition : `android/acquire.py`. `packages.xml` demande le root et peut être au format binaire ABX (Android 12 et plus).
- Les techniques de rétrogradation d'application modifient l'appareil : elles sont hors du périmètre de ce dépôt.
- SQLite WAL et Protobuf : `android/sqlite_wal.py`. Ne jamais ouvrir l'original avec SQLite.
- ALEAPP et KML : `android/aleapp/`. ALEAPP fournit déjà des modules Life360 ; le module d'ici est un modèle sur une application fictive.

## 7. Rigueur probatoire

1. Calculer le SHA-256 avant tout traitement et travailler sur une copie.
2. Tout normaliser en UTC (CDR en heure locale, SCTS avec son propre décalage).
3. Journaliser les commandes, versions d'outils et hypothèses.
4. Valider chaque outil sur des données connues et recouper avec un second outil.
