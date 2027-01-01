/**
 * ============================================================================
 * FIT-IMPORTER.JS — Import .FIT / .FIT.GZ en Web Worker + Normalisation 1 Hz
 * ============================================================================
 * - Décodage binaire FIT pur JS (zéro dépendance externe) dans un Blob Worker
 * - Support natif .fit et .fit.gz (détection par magic bytes gzip 0x1F 0x8B)
 * - Normalisation 1 Hz stricte (Smart Recording <= 3s, conservation pauses)
 * - Déduplication via l'index unique `fingerprint` d'IndexedDB
 * - Calcul W'bal, charge 3-zones, découplage et MMP Frais (<10) vs Fatigué (>=15 kJ/kg)
 * ============================================================================
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.FitImporterModule = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  /* ==========================================================================
     CODE EXÉCUTÉ DANS LE WEB WORKER (auto-contenu, zéro fermeture externe)
     ========================================================================== */
  function fitWorkerMain() {
    const FIT_EPOCH_MS = Date.UTC(1989, 11, 31, 0, 0, 0);

    const SPORT_LABELS = {
      0: 'Générique',
      1: 'Course',
      2: 'Cyclisme',
      5: 'Natation',
      11: 'Marche',
      17: 'Rando'
    };

    const SUB_SPORT_LABELS = {
      6: 'Home Trainer',
      7: 'Route',
      8: 'VTT',
      46: 'Gravel',
      58: 'Virtuel'
    };

    async function maybeGunzip(arrayBuffer) {
      const u8 = new Uint8Array(arrayBuffer);
      if (u8.byteLength >= 2 && u8[0] === 0x1f && u8[1] === 0x8b) {
        if (typeof DecompressionStream === 'undefined') {
          throw new Error('Fichier .fit.gz non supporté par ce navigateur (DecompressionStream absent).');
        }
        const ds = new DecompressionStream('gzip');
        const stream = new Blob([u8]).stream().pipeThrough(ds);
        return await new Response(stream).arrayBuffer();
      }
      return arrayBuffer;
    }

    function readFieldUint(dv, pos, size, baseType, le) {
      const bt = baseType & 0x1f;
      if (size === 1 || bt === 0 || bt === 2 || bt === 10) {
        const v = dv.getUint8(pos);
        return (bt === 10 ? v === 0 : v === 0xff) ? null : v;
      }
      if (size === 2 || bt === 4 || bt === 11) {
        const v = dv.getUint16(pos, le);
        return (bt === 11 ? v === 0 : v === 0xffff) ? null : v;
      }
      if (size === 4 || bt === 6 || bt === 12) {
        const v = dv.getUint32(pos, le);
        return (bt === 12 ? v === 0 : v === 0xffffffff) ? null : v;
      }
      return null;
    }

    function decodeFitBinary(buffer) {
      const dv = new DataView(buffer);
      const len = dv.byteLength;
      if (len < 14) throw new Error('Fichier trop court pour être un .FIT valide.');

      const records = [];
      const rrRaw = [];
      let sportCode = 2;
      let subSportCode = null;
      let fileOffset = 0;

      while (fileOffset + 12 <= len) {
        const headerSize = dv.getUint8(fileOffset);
        if (headerSize < 12 || fileOffset + headerSize > len) break;

        // Vérification signature ASCII ".FIT"
        const sigOk =
          dv.getUint8(fileOffset + 8) === 0x2e &&
          dv.getUint8(fileOffset + 9) === 0x46 &&
          dv.getUint8(fileOffset + 10) === 0x49 &&
          dv.getUint8(fileOffset + 11) === 0x54;
        if (!sigOk) {
          if (fileOffset === 0) throw new Error('Signature .FIT absente.');
          break;
        }

        const dataSize = dv.getUint32(fileOffset + 4, true);
        let pos = fileOffset + headerSize;
        const dataEnd = Math.min(len, pos + dataSize);

        const defs = new Array(16);
        let lastTimestamp = null;

        while (pos < dataEnd) {
          const rh = dv.getUint8(pos++);

          // 1. En-tête d'horodatage compressé (bit 7 = 1)
          const isCompressed = (rh & 0x80) !== 0;
          if (!isCompressed && (rh & 0x40) !== 0) {
            // Message de définition
            const hasDev = (rh & 0x20) !== 0;
            const localNum = rh & 0x0f;
            pos += 1; // reserved
            const arch = dv.getUint8(pos++);
            const le = arch === 0;
            const globalMsgNum = dv.getUint16(pos, le);
            pos += 2;
            const numFields = dv.getUint8(pos++);

            const fields = [];
            let totalFieldSize = 0;
            for (let i = 0; i < numFields; i++) {
              const num = dv.getUint8(pos++);
              const size = dv.getUint8(pos++);
              const baseType = dv.getUint8(pos++);
              fields.push({ num, size, baseType });
              totalFieldSize += size;
            }

            let devSize = 0;
            if (hasDev) {
              const numDev = dv.getUint8(pos++);
              for (let i = 0; i < numDev; i++) {
                devSize += dv.getUint8(pos + 1);
                pos += 3;
              }
            }

            defs[localNum] = { le, globalMsgNum, fields, totalFieldSize, devSize };
            continue;
          }

          // 2. Message de données
          let localNum;
          let compressedTs = null;
          if (isCompressed) {
            localNum = (rh >> 5) & 0x03;
            const tOff = rh & 0x1f;
            if (lastTimestamp !== null) {
              if (tOff >= (lastTimestamp & 0x1f)) {
                lastTimestamp = (lastTimestamp & ~0x1f) + tOff;
              } else {
                lastTimestamp = (lastTimestamp & ~0x1f) + tOff + 0x20;
              }
              compressedTs = lastTimestamp;
            }
          } else {
            localNum = rh & 0x0f;
          }

          const def = defs[localNum];
          if (!def) break;
          if (pos + def.totalFieldSize + def.devSize > dataEnd) break;

          const gNum = def.globalMsgNum;

          // Saut rapide pour tous les messages non utiles (laps, device_info, events...)
          if (gNum !== 20 && gNum !== 78 && gNum !== 18) {
            pos += def.totalFieldSize + def.devSize;
            continue;
          }

          if (gNum === 20) {
            // Message RECORD
            let ts = compressedTs;
            let power = null;
            let hr = null;
            let cad = null;
            let spdMmS = null;
            let enhSpdMmS = null;

            for (let i = 0; i < def.fields.length; i++) {
              const f = def.fields[i];
              if (f.num === 253) {
                const v = readFieldUint(dv, pos, f.size, f.baseType, def.le);
                if (v !== null) { ts = v; lastTimestamp = v; }
              } else if (f.num === 7) {
                power = readFieldUint(dv, pos, f.size, f.baseType, def.le);
              } else if (f.num === 3) {
                hr = readFieldUint(dv, pos, f.size, f.baseType, def.le);
              } else if (f.num === 4) {
                cad = readFieldUint(dv, pos, f.size, f.baseType, def.le);
              } else if (f.num === 6) {
                spdMmS = readFieldUint(dv, pos, f.size, f.baseType, def.le);
              } else if (f.num === 73) {
                enhSpdMmS = readFieldUint(dv, pos, f.size, f.baseType, def.le);
              }
              pos += f.size;
            }
            pos += def.devSize;

            if (ts !== null && ts > 0) {
              records.push({
                ts,
                power,
                hr,
                cad,
                spdMmS: enhSpdMmS !== null ? enhSpdMmS : spdMmS
              });
            }
          } else if (gNum === 78) {
            // Message HRV (field 0 : tableau uint16, échelle 1000 => raw = ms)
            for (let i = 0; i < def.fields.length; i++) {
              const f = def.fields[i];
              if (f.num === 0) {
                const count = Math.floor(f.size / 2);
                for (let k = 0; k < count; k++) {
                  const raw = dv.getUint16(pos + k * 2, def.le);
                  if (raw !== 0xffff && raw >= 300 && raw <= 2000) {
                    rrRaw.push(raw);
                  }
                }
              }
              pos += f.size;
            }
            pos += def.devSize;
          } else if (gNum === 18) {
            // Message SESSION (identification sport / sous-sport)
            for (let i = 0; i < def.fields.length; i++) {
              const f = def.fields[i];
              if (f.num === 5) {
                const v = readFieldUint(dv, pos, f.size, f.baseType, def.le);
                if (v !== null) sportCode = v;
              } else if (f.num === 6) {
                const v = readFieldUint(dv, pos, f.size, f.baseType, def.le);
                if (v !== null) subSportCode = v;
              }
              pos += f.size;
            }
            pos += def.devSize;
          }
        }

        // Avance vers un éventuel bloc FIT chaîné (+2 octets CRC)
        fileOffset = dataEnd + 2;
      }

      return { records, rrRaw, sportCode, subSportCode };
    }

    function normalize1Hz(records, rrRaw, sportCode, subSportCode) {
      if (records.length < 30) {
        throw new Error(`Séance trop courte (${records.length} points).`);
      }

      records.sort((a, b) => a.ts - b.ts);
      const startTs = records[0].ts;
      const endTs = records[records.length - 1].ts;
      const totalSec = endTs - startTs + 1;

      if (totalSec < 30 || totalSec > 86400) {
        throw new Error(`Durée incohérente (${totalSec} s).`);
      }

      const watts = new Uint16Array(totalSec);
      const hr = new Uint8Array(totalSec);
      const cadence = new Uint8Array(totalSec);
      const speedCmS = new Uint16Array(totalSec);

      let prevIdx = -1;
      let prevW = 0, prevHr = 0, prevCad = 0, prevSpd = 0;
      let powerSamples = 0;
      let hrSamples = 0;

      for (let i = 0; i < records.length; i++) {
        const r = records[i];
        const idx = r.ts - startTs;
        if (idx < 0 || idx >= totalSec) continue;

        let cleanW = 0;
        if (r.power !== null) {
          cleanW = r.power <= 2500 ? r.power : prevW;
          if (cleanW > 0) powerSamples++;
        }

        let cleanHr = 0;
        if (r.hr !== null && r.hr > 30 && r.hr < 235) {
          cleanHr = r.hr;
          hrSamples++;
        } else if (prevIdx >= 0 && idx - prevIdx <= 3) {
          cleanHr = prevHr;
        }

        const cleanCad = (r.cad !== null && r.cad <= 220) ? r.cad : 0;
        // FIT speed en mm/s -> cm/s = raw / 10
        const cleanSpd = r.spdMmS !== null ? Math.min(65535, Math.round(r.spdMmS / 10)) : 0;

        // Comble les micro-trous Smart Recording (<= 3 s) sans effacer les vraies pauses
        if (prevIdx >= 0 && idx - prevIdx > 1 && idx - prevIdx <= 3) {
          const gap = idx - prevIdx;
          for (let k = 1; k < gap; k++) {
            const frac = k / gap;
            watts[prevIdx + k] = prevW;
            hr[prevIdx + k] = (prevHr > 30 && cleanHr > 30)
              ? Math.round(prevHr + (cleanHr - prevHr) * frac)
              : prevHr;
            cadence[prevIdx + k] = prevCad;
            speedCmS[prevIdx + k] = prevSpd;
          }
        }

        watts[idx] = cleanW;
        hr[idx] = cleanHr;
        cadence[idx] = cleanCad;
        speedCmS[idx] = cleanSpd;

        prevIdx = idx;
        prevW = cleanW;
        prevHr = cleanHr;
        prevCad = cleanCad;
        prevSpd = cleanSpd;
      }

      let totalJoules = 0;
      for (let i = 0; i < totalSec; i++) totalJoules += watts[i];
      const totalKj = Math.round(totalJoules / 1000);
      const hasPower = powerSamples >= 15 && totalKj >= 5;
      const hasHr = hrSamples >= 15;

      const startIso = new Date(FIT_EPOCH_MS + startTs * 1000).toISOString();
      const fingerprint = `${startIso.slice(0, 16)}_${totalSec}_${totalKj}`;
      const sportLabel = SUB_SPORT_LABELS[subSportCode]
        ? `FIT · ${SUB_SPORT_LABELS[subSportCode]}`
        : `FIT · ${SPORT_LABELS[sportCode] || 'Cyclisme'}`;

      const rrMs = new Uint16Array(rrRaw);

      return {
        startIso,
        totalSec,
        totalKj,
        fingerprint,
        hasPower,
        hasHr,
        sportLabel,
        watts,
        hr,
        cadence,
        speedCmS,
        rrMs
      };
    }

    self.onmessage = async (e) => {
      const { jobId, fileName, buffer } = e.data;
      try {
        const rawBuf = await maybeGunzip(buffer);
        const decoded = decodeFitBinary(rawBuf);
        const norm = normalize1Hz(
          decoded.records,
          decoded.rrRaw,
          decoded.sportCode,
          decoded.subSportCode
        );

        // Retour zéro-copie via Transferables
        self.postMessage(
          { jobId, ok: true, fileName, result: norm },
          [
            norm.watts.buffer,
            norm.hr.buffer,
            norm.cadence.buffer,
            norm.speedCmS.buffer,
            norm.rrMs.buffer
          ]
        );
      } catch (err) {
        self.postMessage({
          jobId,
          ok: false,
          fileName,
          error: err.message || 'Erreur de décodage .FIT'
        });
      }
    };
  }

  /* ==========================================================================
     CLASSE PRINCIPALE : FitImporter (pont Worker <-> CyclingEngine <-> IndexedDB)
     ========================================================================== */
  class FitImporter {
    constructor(storageHub, cyclingEngine) {
      this.hub = storageHub;
      this.ce = cyclingEngine;
      this.worker = null;
      this.nextJobId = 1;
      this.pendingJobs = new Map();
    }

    _ensureWorker() {
      if (this.worker) return;
      const blob = new Blob([`(${fitWorkerMain.toString()})()`], { type: 'application/javascript' });
      const url = URL.createObjectURL(blob);
      this.worker = new Worker(url);
      URL.revokeObjectURL(url);

      this.worker.onmessage = (e) => {
        const { jobId, ok, result, error } = e.data;
        const job = this.pendingJobs.get(jobId);
        if (!job) return;
        this.pendingJobs.delete(jobId);
        if (ok) job.resolve(result);
        else job.reject(new Error(error));
      };

      this.worker.onerror = (err) => {
        for (const [, job] of this.pendingJobs) {
          job.reject(new Error(err.message || 'Crash Web Worker .FIT'));
        }
        this.pendingJobs.clear();
      };
    }

    async _decodeInWorker(file) {
      this._ensureWorker();
      const buffer = await file.arrayBuffer();
      const jobId = this.nextJobId++;
      return new Promise((resolve, reject) => {
        this.pendingJobs.set(jobId, { resolve, reject });
        this.worker.postMessage({ jobId, fileName: file.name, buffer }, [buffer]);
      });
    }

    async _hasFingerprint(fingerprint) {
      if (typeof this.hub.hasFingerprint === 'function') {
        return this.hub.hasFingerprint(fingerprint);
      }
      return new Promise((resolve, reject) => {
        const tx = this.hub.db.transaction('sessions_meta', 'readonly');
        const req = tx.objectStore('sessions_meta').index('fingerprint').getKey(fingerprint);
        req.onsuccess = () => resolve(Boolean(req.result));
        req.onerror = () => reject(req.error);
      });
    }

    /**
     * Importe un lot de fichiers .FIT / .FIT.GZ séquentiellement (mémoire bornée)
     * @param {FileList|Array<File>} fileList
     * @param {Object} profile - Profil athlète courant (CP, W', LT1, massKg...)
     * @param {Function} onProgress - Callback ({ done, total, currentFile, stats })
     */
    async importBatch(fileList, profile, onProgress = () => {}) {
      const files = Array.from(fileList || []).filter(f => /\.(fit|fit\.gz)$/i.test(f.name));
      const stats = {
        total: files.length,
        imported: 0,
        duplicates: 0,
        hrOnly: 0,
        errors: []
      };

      if (files.length === 0) {
        stats.errors.push('Aucun fichier .fit ou .fit.gz détecté.');
        return stats;
      }

      for (let i = 0; i < files.length; i++) {
        const file = files[i];
        onProgress({ done: i, total: files.length, currentFile: file.name, stats });

        try {
          const decoded = await this._decodeInWorker(file);

          // 1. Déduplication avant tout calcul analytique
          if (await this._hasFingerprint(decoded.fingerprint)) {
            stats.duplicates++;
            continue;
          }

          if (!decoded.hasPower && !decoded.hasHr) {
            stats.errors.push(`${file.name} : ni puissance ni fréquence cardiaque.`);
            continue;
          }

          // 2. Calculs physiologiques (Modules 1 à 3 de CyclingEngine)
          const wbal = decoded.hasPower
            ? this.ce.WbalTracker.computeStream(decoded.watts, profile, 'differential')
            : new Float32Array(0);

          const streams = {
            watts: decoded.watts,
            hr: decoded.hr,
            cadence: decoded.cadence,
            speedCmS: decoded.speedCmS,
            wbal,
            rrMs: decoded.rrMs
          };

          const load = this.ce.LoadModel.computeSessionLoad(streams, profile, null);
          const dec = decoded.hasPower
            ? this.ce.DurabilityModel.computeDecoupling(streams, profile)
            : { eligible: false, decouplingPct: null };

          const mmp = decoded.hasPower
            ? this.ce.DurabilityModel.computeFreshVsFatiguedMmp(
                decoded.watts,
                profile.massKg,
                [5, 15, 60, 180, 300, 720, 1200],
                15
              )
            : { fresh: {}, fatigued: {} };

          // Ajustement sRPE estimé si sortie sans capteur de puissance (ex. VTT cardio seul)
          let sRpe = load.sRpe;
          if (!decoded.hasPower) {
            stats.hrOnly++;
            sRpe = load.luTrimp > 0 ? Math.round(load.luTrimp * 3.2) : Math.round(load.bTrimp * 4.0);
          }

          // Efficiency Factor global
          let ef = null;
          if (decoded.hasPower && decoded.hasHr) {
            const validHr = [];
            for (let k = 0; k < decoded.hr.length; k++) {
              if (decoded.hr[k] > 40) validHr.push(decoded.hr[k]);
            }
            const meanHr = this.ce.MathUtils.mean(validHr);
            const meanW = this.ce.MathUtils.mean(decoded.watts);
            if (meanHr > 0) ef = Math.round((meanW / meanHr) * 1000) / 1000;
          }

          const startMs = new Date(decoded.startIso).getTime();
          const sessionId = `fit_${startMs}_${decoded.totalKj}`;

          const meta = {
            sessionId,
            fingerprint: decoded.fingerprint,
            source: 'FIT',
            archetype: decoded.hasPower ? decoded.sportLabel : `${decoded.sportLabel} (FC seule)`,
            dateIso: decoded.startIso,
            dateDay: decoded.startIso.slice(0, 10),
            durationSec: load.durationSec,
            totalKj: load.totalKj,
            relKj: load.relKj,
            zonesMin: decoded.hasPower ? load.zonesMin : { z1: 0, z2: 0, z3: 0 },
            eLoad3: decoded.hasPower ? load.eLoad3 : 0,
            bTrimp: load.bTrimp,
            luTrimp: load.luTrimp,
            sRpe,
            sRpeEstimated: true,
            ef,
            decouplingPct: dec.decouplingPct,
            hasLsct: false
          };

          const mmpEntry = {
            sessionId,
            dateIso: decoded.startIso,
            fresh: mmp.fresh,
            fatigued: mmp.fatigued
          };

          // 3. Sauvegarde atomique IndexedDB
          await this.hub.saveSessionAtomic(meta, streams, mmpEntry);
          stats.imported++;
        } catch (err) {
          stats.errors.push(`${file.name} : ${err.message}`);
        }
      }

      onProgress({ done: files.length, total: files.length, currentFile: '', stats });
      return stats;
    }

    terminate() {
      if (this.worker) {
        this.worker.terminate();
        this.worker = null;
      }
    }
  }

  return { FitImporter };
});
