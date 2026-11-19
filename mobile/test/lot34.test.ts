import { describe, expect, it } from 'vitest';
import * as F3 from '@/api/fixtures3';
import { assignTraveler, cashGap, departureTravelers, lastMonths, mapsUrl, marginTone, nextFlightIndex, pilgrimDone, pilgrimDoneCount, roomCapacity, roomsWithSpace, rollCallBody, shiftDay, sortPilgrims, STEP_STATUSES, travelerKey } from '@/lib/ops';
import { exportFileName } from '@/lib/files';
import { normalizeCreditRef } from '@/features/dossiers/ApplyCredit';

describe('U-OMRA-01 · étapes du pèlerin et du groupe', () => {
  it('six étapes avant le départ', () => {
    const youssef = F3.pilgrims.pilgrims[0];
    expect(pilgrimDone(youssef)).toEqual({ passport: true, photo: true, visa: false, vaccine: false, briefing: false, balance: true });
    expect(pilgrimDoneCount(youssef)).toBe(3);
    expect(pilgrimDoneCount(F3.pilgrims.pilgrims[1])).toBe(6);
    expect(pilgrimDoneCount(F3.pilgrims.pilgrims[2])).toBe(0);
  });
  it('le groupe : ceux qui bloquent d’abord', () => {
    expect(sortPilgrims(F3.pilgrims.pilgrims).map((p) => p.name)).toEqual(['Karim Bennis', 'Youssef El Omari', 'Khadija El Omari']);
  });
  it('statuts permis par étape (valeurs de l’API)', () => {
    expect(STEP_STATUSES.visa).toEqual(['todo', 'submitted', 'accepted', 'refused']);
    expect(STEP_STATUSES.briefing).toEqual(['invited', 'attended', 'absent']);
  });
});

describe('U-ROOM-01 · liste des chambres', () => {
  it('capacités et clés « dossier:voyageur »', () => {
    expect([roomCapacity('quad'), roomCapacity('triple'), roomCapacity('double'), roomCapacity('single')]).toEqual([4, 3, 2, 1]);
    expect(travelerKey({ dossierId: 'd', travelerId: '0', name: 'x' })).toBe('d:0');
  });
  it('tous les voyageurs du départ, sans doublon, non affectés compris', () => {
    expect(departureTravelers(F3.rooming).map((x) => x.name)).toEqual(['Youssef El Omari', 'Khadija El Omari', 'Karim Bennis', 'Nadia Benali']);
  });
  it('chambres avec de la place, puis attribution', () => {
    expect(roomsWithSpace(F3.rooming).map((r) => [r.index, r.free])).toEqual([[0, 2], [1, 1]]);
    const next = assignTraveler(F3.rooming, F3.rooming.unassigned[0], 1)!;
    expect(next.unassigned).toEqual([]);
    expect(next.hotels[0].rooms[1].travelers.map((x) => x.name)).toEqual(['Karim Bennis', 'Nadia Benali']);
  });
  it('chambre pleine : refusé', () => {
    const full = assignTraveler(F3.rooming, F3.rooming.unassigned[0], 1)!;
    expect(assignTraveler(full, { dossierId: 'z', travelerId: '9', name: 'Z' }, 1)).toBeNull();
  });
  it('appel : absents triés', () => {
    expect(rollCallBody(new Set(['res-2:1', 'res-1:0']))).toEqual({ absent: ['res-1:0', 'res-2:1'] });
  });
});

describe('U-CASH-01 · caisse (affichage)', () => {
  it('écart compté − attendu, arrondi au centime', () => {
    expect(cashGap(1980, 1950)).toBe(-30);
    expect(cashGap(1980, 1980)).toBe(0);
    expect(cashGap(0.1, 0.3)).toBe(0.2);
    expect(cashGap(1980, null)).toBeNull();
  });
  it('navigation par jour et mois d’export', () => {
    expect(shiftDay('2026-11-01', -1)).toBe('2026-10-31');
    expect(shiftDay('2026-12-31', 1)).toBe('2027-01-01');
    expect(lastMonths(new Date(2026, 0, 15), 3)).toEqual(['2026-01', '2025-12', '2025-11']);
  });
  it('fichiers d’export nommés sans caractères spéciaux', () => {
    expect(exportFileName('rooming', 'Omra Novembre-2026-11-25', 'pdf')).toBe('rooming-Omra-Novembre-2026-11-25.pdf');
    expect(exportFileName('comptabilite', '2026-11', 'xlsx')).toBe('comptabilite-2026-11.xlsx');
  });
  it('numéro d’avoir normalisé', () => {
    expect(normalizeCreditRef(' av-2026-0002 ')).toBe('AV-2026-0002');
    expect(normalizeCreditRef('AV 2026 0002')).toBe('AV-2026-0002');
    expect(normalizeCreditRef('cr1')).toBe('cr1');
  });
});

describe('rentabilité : couleur de la marge', () => {
  it('rouge à perte, ambre sous 10 %, vert au-delà', () => {
    expect(marginTone(-18)).toBe('red');
    expect(marginTone(5)).toBe('amber');
    expect(marginTone(15)).toBe('green');
    expect(marginTone(null)).toBe('amber');
  });
});

describe('voyage : prochain vol et plan de l’hôtel', () => {
  const flights = [{ date: '2026-11-15' }, { date: null }, { date: '2026-11-29' }];
  it('prochain vol : le premier daté aujourd’hui ou plus tard, tant que le groupe n’est pas rentré', () => {
    expect(nextFlightIndex(flights, '2026-11-29', '2026-11-10')).toBe(0);
    expect(nextFlightIndex(flights, '2026-11-29', '2026-11-15')).toBe(0);
    expect(nextFlightIndex(flights, '2026-11-29', '2026-11-17')).toBe(2);
    expect(nextFlightIndex(flights, '2026-11-29', '2026-11-30')).toBe(-1);
    expect(nextFlightIndex([{ date: null }], '2026-11-29', '2026-11-17')).toBe(-1);
  });
  it('plan : Apple Plans sur iOS, geo: sur Android', () => {
    expect(mapsUrl('ios', 'Emaar', 'Ibrahim Al Khalil St')).toBe('https://maps.apple.com/?q=Emaar%2C%20Ibrahim%20Al%20Khalil%20St');
    expect(mapsUrl('android', null, 'Göreme')).toBe('geo:0,0?q=G%C3%B6reme');
  });
});
