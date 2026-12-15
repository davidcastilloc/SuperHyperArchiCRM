import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { HospitalityTapeChart, isNightOccupied } from '../src/views/HospitalityTapeChart';

function readCell(html: string, dateIso: string): string {
  const re = new RegExp(`<td[^>]*data-date="${dateIso}"[^>]*>.*?<\\/td>`, 'i');
  return html.match(re)?.[0] ?? '';
}

describe('Hospitality Tape Chart Multi-Night Occupancy', () => {
  const dec14Sec = Math.floor(Date.parse('2026-12-14T00:00:00Z') / 1000);
  const dec16Sec = Math.floor(Date.parse('2026-12-16T00:00:00Z') / 1000);

  it('marks 2026-12-14 and 2026-12-15 as occupied and leaves 2026-12-16 (checkout day) Libre', () => {
    const html = renderToStaticMarkup(
      createElement(HospitalityTapeChart, {
        startDateIso: '2026-12-14',
        units: [{ id: 'u_qa', unit_number: 'QA-101', current_status: 'OCCUPIED' }],
        bookings: [
          {
            id: 'bkg_1',
            confirmation_code: 'CNF-B9F7E2FF',
            unit_id: 'u_qa',
            guestName: 'David Castillo',
            scheduled_start: dec14Sec,
            scheduled_end: dec16Sec,
            status: 'CHECKED_IN',
          },
        ],
        onQuickReserve: () => {},
      }),
    );

    const cell14 = readCell(html, '2026-12-14');
    const cell15 = readCell(html, '2026-12-15');
    const cell16 = readCell(html, '2026-12-16');

    expect(cell14).toContain('data-occupied="true"');
    expect(cell14).toContain('David');
    expect(cell14).not.toContain('Libre');

    expect(cell15).toContain('data-occupied="true"');
    expect(cell15).toContain('David');
    expect(cell15).not.toContain('Libre');

    expect(cell16).toContain('data-occupied="false"');
    expect(cell16).toContain('Libre');
  });

  it('ignores uppercase CANCELLED and CHECKED_OUT bookings and handles year-end rollover without timezone drift', () => {
    expect(
      isNightOccupied(
        { scheduled_start: dec14Sec, scheduled_end: dec16Sec, status: 'CANCELLED' },
        '2026-12-14',
      ),
    ).toBe(false);
    expect(
      isNightOccupied(
        { scheduled_start: dec14Sec, scheduled_end: dec16Sec, status: 'CHECKED_OUT' },
        '2026-12-15',
      ),
    ).toBe(false);

    const dec30Sec = Math.floor(Date.parse('2026-12-30T00:00:00Z') / 1000);
    const jan02Sec = Math.floor(Date.parse('2027-01-02T00:00:00Z') / 1000);

    const rolloverHtml = renderToStaticMarkup(
      createElement(HospitalityTapeChart, {
        startDateIso: '2026-12-29',
        units: [{ id: 'u_ye', unit_number: '201', current_status: 'OCCUPIED' }],
        bookings: [
          {
            id: 'bkg_ye',
            confirmation_code: 'CNF-YEAREND',
            unit_id: 'u_ye',
            guestName: 'Elena Gomez',
            scheduled_start: dec30Sec,
            scheduled_end: jan02Sec,
            status: 'CONFIRMED',
          },
        ],
        onQuickReserve: () => {},
      }),
    );

    expect(readCell(rolloverHtml, '2026-12-29')).toContain('Libre');
    expect(readCell(rolloverHtml, '2026-12-30')).toContain('data-occupied="true"');
    expect(readCell(rolloverHtml, '2026-12-31')).toContain('data-occupied="true"');
    expect(readCell(rolloverHtml, '2027-01-01')).toContain('data-occupied="true"');
    expect(readCell(rolloverHtml, '2027-01-02')).toContain('Libre');
  });
});
