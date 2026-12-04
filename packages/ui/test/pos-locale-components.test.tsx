import '@testing-library/jest-dom/vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { PosVirtualKeypad, ThermalReceiptModal } from '../src/index.js';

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
});
