/* Données FICTIVES : sortie de android/sqlite_wal.py sur la base de android/make_demo.py */
window.DEMO_ANDROID = {
 "base": {
  "nom": "locations.db",
  "sha256": "4eac76beb964f85a4df9779bba7861536495a1ed3370f13430f58d56190f9a99"
 },
 "wal": {
  "nom": "locations.db-wal",
  "sha256": "734c53d5f4ed56c156ca0ba01baaf768a983fa8f4a1b6014e8f65ada47dcce88",
  "trames": 4
 },
 "enregistrements": [
  {
   "table": "positions",
   "rowid": 1,
   "statut": "présent",
   "source": "base",
   "valeurs": {
    "id": 1,
    "ts_ms": 1790000000000,
    "latitude": 46.2,
    "longitude": 6.14,
    "accuracy": 8,
    "note": "point fictif 1",
    "meta": {
     "hex": "0a036770731007",
     "protobuf": [
      {
       "champ": 1,
       "valeur": "gps"
      },
      {
       "champ": 2,
       "valeur": 7
      }
     ]
    }
   }
  },
  {
   "table": "positions",
   "rowid": 2,
   "statut": "présent",
   "source": "WAL trame 2 (validée)",
   "valeurs": {
    "id": 2,
    "ts_ms": 1790000600000,
    "latitude": 46.2012,
    "longitude": 6.141699999999999,
    "accuracy": 9,
    "note": "note modifiée",
    "meta": {
     "hex": "0a036770731008",
     "protobuf": [
      {
       "champ": 1,
       "valeur": "gps"
      },
      {
       "champ": 2,
       "valeur": 8
      }
     ]
    }
   }
  },
  {
   "table": "positions",
   "rowid": 2,
   "statut": "version antérieure",
   "source": "base",
   "valeurs": {
    "id": 2,
    "ts_ms": 1790000600000,
    "latitude": 46.2012,
    "longitude": 6.141699999999999,
    "accuracy": 9,
    "note": "point fictif 2",
    "meta": {
     "hex": "0a036770731008",
     "protobuf": [
      {
       "champ": 1,
       "valeur": "gps"
      },
      {
       "champ": 2,
       "valeur": 8
      }
     ]
    }
   }
  },
  {
   "table": "positions",
   "rowid": 3,
   "statut": "supprimé",
   "source": "base",
   "valeurs": {
    "id": 3,
    "ts_ms": 1790001200000,
    "latitude": 46.202400000000004,
    "longitude": 6.1434,
    "accuracy": 10,
    "note": "point fictif 3",
    "meta": {
     "hex": "0a036770731009",
     "protobuf": [
      {
       "champ": 1,
       "valeur": "gps"
      },
      {
       "champ": 2,
       "valeur": 9
      }
     ]
    }
   }
  },
  {
   "table": "positions",
   "rowid": 4,
   "statut": "supprimé",
   "source": "base",
   "valeurs": {
    "id": 4,
    "ts_ms": 1790001800000,
    "latitude": 46.2036,
    "longitude": 6.145099999999999,
    "accuracy": 11,
    "note": "point fictif 4",
    "meta": {
     "hex": "0a03677073100a",
     "protobuf": [
      {
       "champ": 1,
       "valeur": "gps"
      },
      {
       "champ": 2,
       "valeur": 10
      }
     ]
    }
   }
  },
  {
   "table": "positions",
   "rowid": 5,
   "statut": "présent",
   "source": "base",
   "valeurs": {
    "id": 5,
    "ts_ms": 1790002400000,
    "latitude": 46.204800000000006,
    "longitude": 6.1468,
    "accuracy": 12,
    "note": "point fictif 5",
    "meta": {
     "hex": "0a03677073100b",
     "protobuf": [
      {
       "champ": 1,
       "valeur": "gps"
      },
      {
       "champ": 2,
       "valeur": 11
      }
     ]
    }
   }
  },
  {
   "table": "positions",
   "rowid": 6,
   "statut": "présent",
   "source": "base",
   "valeurs": {
    "id": 6,
    "ts_ms": 1790003000000,
    "latitude": 46.206,
    "longitude": 6.148499999999999,
    "accuracy": 13,
    "note": "point fictif 6",
    "meta": {
     "hex": "0a03677073100c",
     "protobuf": [
      {
       "champ": 1,
       "valeur": "gps"
      },
      {
       "champ": 2,
       "valeur": 12
      }
     ]
    }
   }
  },
  {
   "table": "positions",
   "rowid": 7,
   "statut": "supprimé",
   "source": "WAL trame 3 (validée)",
   "valeurs": {
    "id": 7,
    "ts_ms": 1790003600000,
    "latitude": 46.209,
    "longitude": 6.153,
    "accuracy": 5,
    "note": "ajouté puis effacé",
    "meta": {
     "hex": "0a076e6574776f726b1000",
     "protobuf": [
      {
       "champ": 1,
       "valeur": "network"
      },
      {
       "champ": 2,
       "valeur": 0
      }
     ]
    }
   }
  }
 ]
};
