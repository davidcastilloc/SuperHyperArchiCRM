import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { TenantMarketProfile } from '@shac/kernel';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ShacAppShell } from '../src/components/ShacAppShell.js';
import { ShacSidebar, type ShacNavItem } from '../src/components/ShacSidebar.js';

afterEach(() => {
  cleanup();
});

const PROFILE: Pick<TenantMarketProfile, 'tenantId' | 'editionPreset' | 'activeModules' | 'vocabulary'> = {
  tenantId: 'ten-ui',
  editionPreset: 'omni-enterprise',
  activeModules: ['core', 'iam', 'customers', 'catalog', 'pos', 'wms', 'finance'],
  vocabulary: {
    partySingular: 'Cliente',
    partyPlural: 'Clientes',
    orderSingular: 'Orden',
    branchSingular: 'Sucursal',
    spaceSingular: 'Espacio',
    caseSingular: 'Caso',
  },
};

const NAV_ITEMS: ShacNavItem[] = [
  { id: 'home', label: 'Dashboard', href: '/', group: 'GENERAL' },
  { id: 'pos', label: 'POS Tactil', href: '/pos', group: 'OPERACION', moduleId: 'pos' },
  { id: 'finance', label: 'Finanzas', href: '/finance', group: 'FINANZAS', moduleId: 'finance' },
];

describe('P2-5 Topbar overflow classes & P2-6 Sidebar tooltip dismissal', () => {
  it('never leaves persistent native title tooltips when expanded and dismisses collapsed tooltips on click or route change', () => {
    const onNavigate = vi.fn();
    const expanded = render(
      <ShacSidebar
        profile={PROFILE}
        groupedNav={[['GENERAL', [NAV_ITEMS[0]!]], ['FINANZAS', [NAV_ITEMS[2]!]]]}
        visibleCount={2}
        loading={false}
        navSearch=""
        onNavSearchChange={() => {}}
        collapsedGroups={{}}
        onToggleGroup={() => {}}
        activeHref="/"
        onNavigate={onNavigate}
        density="compact"
        collapsed={false}
      />,
    );

    const financeBtnExpanded = expanded.container.querySelector('button[data-slot="app-shell-nav-item"]:last-of-type')!;
    expect(financeBtnExpanded).not.toHaveAttribute('title');
    fireEvent.mouseEnter(financeBtnExpanded);
    expect(expanded.container.querySelector('[data-slot="sidebar-nav-tooltip"]')).toBeNull();
    expanded.unmount();

    const collapsedView = render(
      <ShacSidebar
        profile={PROFILE}
        groupedNav={[['GENERAL', [NAV_ITEMS[0]!]], ['FINANZAS', [NAV_ITEMS[2]!]]]}
        visibleCount={2}
        loading={false}
        navSearch=""
        onNavSearchChange={() => {}}
        collapsedGroups={{}}
        onToggleGroup={() => {}}
        activeHref="/"
        onNavigate={onNavigate}
        density="touch"
        collapsed
      />,
    );

    const navBtns = collapsedView.container.querySelectorAll('button[data-slot="app-shell-nav-item"]');
    const finBtn = navBtns[1]!;
    fireEvent.mouseEnter(finBtn);
    expect(screen.getByRole('tooltip')).toHaveTextContent('Finanzas');

    fireEvent.click(finBtn);
    expect(onNavigate).toHaveBeenCalledWith('/finance');
    expect(collapsedView.container.querySelector('[data-slot="sidebar-nav-tooltip"]')).toBeNull();

    fireEvent.mouseEnter(finBtn);
    expect(collapsedView.container.querySelector('[data-slot="sidebar-nav-tooltip"]')).not.toBeNull();

    collapsedView.rerender(
      <ShacSidebar
        profile={PROFILE}
        groupedNav={[['GENERAL', [NAV_ITEMS[0]!]], ['FINANZAS', [NAV_ITEMS[2]!]]]}
        visibleCount={2}
        loading={false}
        navSearch=""
        onNavSearchChange={() => {}}
        collapsedGroups={{}}
        onToggleGroup={() => {}}
        activeHref="/finance"
        onNavigate={onNavigate}
        density="touch"
        collapsed
      />,
    );
    expect(collapsedView.container.querySelector('[data-slot="sidebar-nav-tooltip"]')).toBeNull();
  });

  it('uses min-w-0 flex-1 on left header and 2xl breakpoints on secondary header labels to prevent 1280px clipping', () => {
    const { container } = render(
      <ShacAppShell
        profile={PROFILE}
        branchName="Casa Matriz"
        navItems={NAV_ITEMS}
        activeHref="/finance"
        syncState={{ status: 'online', pendingMutations: 0 }}
        onToggleTheme={() => {}}
      >
        <div>Body</div>
      </ShacAppShell>,
    );

    const header = container.querySelector('header[data-slot="app-shell-header"]')!;
    expect(header.firstElementChild?.className).toContain('min-w-0');
    expect(header.firstElementChild?.className).toContain('flex-1');
    const searchBtn = container.querySelector('[data-slot="header-search-btn"]')!;
    expect(searchBtn.innerHTML).toContain('hidden 2xl:inline');
  });
});
