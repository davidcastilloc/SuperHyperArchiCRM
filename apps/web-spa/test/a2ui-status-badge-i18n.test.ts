import { describe, expect, it } from 'vitest';
import { localizeBadgeValue } from '../src/a2ui-lab/badge-i18n';
import { localizeVocabulary } from '../src/lib/humanLabels';
import { VERTICAL_POV_META } from '../src/a2ui-lab/vertical-pov-themes';

describe('P2-7 + P3-3 status badge localization & ES/EN vocabulary coherence', () => {
  it('normalizes fulfilled, CANCELLED, CONFIRMED, and COMPLETED badges cleanly in ES and EN', () => {
    expect(localizeBadgeValue('fulfilled', 'es')).toBe('Completado');
    expect(localizeBadgeValue('fulfilled', 'en')).toBe('Fulfilled');
    expect(localizeBadgeValue('CANCELLED', 'es')).toBe('Cancelado');
    expect(localizeBadgeValue('CANCELLED', 'en')).toBe('Cancelled');
    expect(localizeBadgeValue('CONFIRMED', 'es')).toBe('Confirmado');
    expect(localizeBadgeValue('CONFIRMED', 'en')).toBe('Confirmed');
    expect(localizeBadgeValue('COMPLETED', 'es')).toBe('Completado');
    expect(localizeBadgeValue('COMPLETED', 'en')).toBe('Completed');
  });

  it('displays customer role as Paciente/Patient when in clinic-practice POV', () => {
    expect(localizeBadgeValue('customer', 'es', 'clinic-practice')).toBe('Paciente');
    expect(localizeBadgeValue('customer', 'en', 'clinic-practice')).toBe('Patient');
    expect(localizeBadgeValue('customer', 'es', 'retail-pos')).toBe('Cliente');
  });

  it('translates Spanish POV vocabularies cleanly into English without Spanglish leaks', () => {
    const enOmni = localizeVocabulary(
      { partySingular: 'Cuenta', partyPlural: 'Cuentas', orderSingular: 'Orden', branchSingular: 'Sucursal', spaceSingular: 'Espacio', caseSingular: 'Caso' },
      'en',
    );
    expect(enOmni.orderSingular).toBe('Order');

    const enHospitality = localizeVocabulary(
      { partySingular: 'Huésped', partyPlural: 'Huéspedes', orderSingular: 'Reserva & Folio', branchSingular: 'Propiedad', spaceSingular: 'Habitación', caseSingular: 'Housekeeping' },
      'en',
    );
    expect(enHospitality.partyPlural).toBe('Guests');
    expect(enHospitality.orderSingular).toBe('Booking & Folio');

    const enLegal = localizeVocabulary(
      { partySingular: 'Representado', partyPlural: 'Representados', orderSingular: 'Minuta Honorarios', branchSingular: 'Firma', spaceSingular: 'Despacho', caseSingular: 'Expediente' },
      'en',
    );
    expect(enLegal.partyPlural).toBe('Clients');
    expect(enLegal.orderSingular).toBe('Fee Statement');
    expect(VERTICAL_POV_META['legal-psa'].vocabulary.partySingular).toBe('Cliente Legal');
  });
});
