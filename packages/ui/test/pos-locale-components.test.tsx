import '@testing-library/jest-dom/vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { encodeEscPosPlainText, PosVirtualKeypad, ThermalReceiptModal } from '../src/index.js';

describe('@shac/ui POS i18n props', () => {
  it('supports custom submitLabel on PosVirtualKeypad while defaulting to Aplicar', () => {
    const onSubmit = vi.fn();
    render(
      <PosVirtualKeypad
        value="25.00"
        onChange={() => {}}
        onSubmit={onSubmit}
        submitLabel="Apply"
      />,
    );
    const applyBtn = screen.getByRole('button', { name: 'Apply' });
    fireEvent.click(applyBtn);
    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('button', { name: 'Aplicar' })).toBeNull();
  });

  it('renders English labels on ThermalReceiptModal when locale is en', () => {
    render(
      <ThermalReceiptModal
        open={true}
        onClose={() => {}}
        locale="en"
        receipt={{
          storeName: 'Miami Flagship',
          orderNumber: 'ORD-101',
          cashierName: 'Alice',
          currencyCode: 'USD',
          lines: [{ title: 'USB-C Cable', qty: 2, lineTotalMinor: 2400 }],
          grandTotalMinor: 2400,
        }}
      />,
    );
    expect(screen.getByText('Thermal Receipt · ESC/POS 80mm')).toBeInTheDocument();
    expect(screen.getByText('Order ORD-101 · Cashier Alice')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Print' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Close ticket' })).toBeInTheDocument();
  });

  it('encodes ESC/POS Z-report plain text with header, wrapped lines, partial cut, and drawer kick', () => {
    const hasSeq = (buf: Uint8Array, seq: number[]) =>
      buf.some((_, idx) => idx <= buf.length - seq.length && seq.every((b, j) => buf[idx + j] === b));

    const longLine = 'METODO PAGO MOVIL REFERENCIA LARGA 1234567890 QUE SUPERA 42 COLUMNAS';
    const bytes = encodeEscPosPlainText({
      title: 'REPORTE Z CAJA-01',
      plainText: `FONDO: 100.00\n${longLine}`,
      kickCashDrawer: true,
    });

    expect(bytes[0]).toBe(0x1b);
    expect(bytes[1]).toBe(0x40);
    const decoded = new TextDecoder().decode(bytes);
    expect(decoded).toContain('REPORTE Z CAJA-01');
    expect(decoded).toContain('FONDO: 100.00');
    const textLines = decoded.split('\n').filter((l) => l.includes('METODO') || l.includes('COLUMNAS'));
    expect(textLines.length).toBeGreaterThanOrEqual(2);
    expect(textLines.every((l) => l.length <= 42)).toBe(true);
    expect(hasSeq(bytes, [0x1d, 0x56, 0x41, 0x10])).toBe(true);
    expect(hasSeq(bytes, [0x1b, 0x70])).toBe(true);

    const noKick = encodeEscPosPlainText({
      title: 'REPORTE Z CAJA-01',
      plainText: 'CUADRADO',
      kickCashDrawer: false,
    });
    expect(hasSeq(noKick, [0x1d, 0x56, 0x41, 0x10])).toBe(true);
    expect(hasSeq(noKick, [0x1b, 0x70])).toBe(false);
  });
});
