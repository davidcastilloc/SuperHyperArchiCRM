import { isValidElement } from 'react';
import type { EditionPresetId } from '@shac/kernel';
import { EDITION_PRESETS } from '../../../editions/presets/src/presets-catalog';
import { describe, expect, it } from 'vitest';
import { AiAgentSettingsView, PublicAiChatView } from '../src/lazyViews';
import { isPublicPortalPathname, routeSpecs } from '../src/main';
import { buildNavItems, DEFAULT_PROFILE } from '../src/nav';

const SPECIALIZED_PRESETS: EditionPresetId[] = [
  'retail-pos',
  'distro-wms',
  'tech-service',
  'hospitality-pms',
  'property-condo',
  'clinic-practice',
  'legal-psa',
  'industrial-gate',
];

function visibleForPreset(presetId: EditionPresetId) {
  const def = EDITION_PRESETS[presetId];
  return buildNavItems({
    editionPreset: def.id,
    activeModules: [...def.activeModules],
    vocabulary: def.vocabulary,
  }).filter(
    (item) =>
      (!item.moduleId || def.activeModules.includes(item.moduleId as never)) &&
      (!item.allowedPresets || item.allowedPresets.includes(def.id)),
  );
}

describe('T-AI-12b: SPA Routing (/chat, /ai-agents) & Nav Wiring', () => {
  it('registers /ai-agents under PLATAFORMA / PLATFORM restricted to omni-enterprise', () => {
    const esNav = buildNavItems(DEFAULT_PROFILE, 'es');
    const enNav = buildNavItems(DEFAULT_PROFILE, 'en');

    const esItem = esNav.find((item) => item.href === '/ai-agents');
    const enItem = enNav.find((item) => item.href === '/ai-agents');

    expect(esItem).toBeDefined();
    expect(esItem?.id).toBe('ai-agents');
    expect(esItem?.group).toBe('PLATAFORMA');
    expect(esItem?.moduleId).toBe('core');
    expect(esItem?.allowedPresets).toEqual(['omni-enterprise']);
    expect(esItem?.label).toBe('Agentes IA & White-Label');

    expect(enItem).toBeDefined();
    expect(enItem?.group).toBe('PLATFORM');
    expect(enItem?.label).toBe('AI Agents & White-Label');
    expect(enItem?.allowedPresets).toEqual(['omni-enterprise']);
  });

  it('keeps all 8 specialized presets within 6–13 visible nav items and hides /ai-agents', () => {
    for (const presetId of SPECIALIZED_PRESETS) {
      const visible = visibleForPreset(presetId);
      expect(visible.length, `${presetId} count=${visible.length}`).toBeGreaterThanOrEqual(6);
      expect(visible.length, `${presetId} count=${visible.length}`).toBeLessThanOrEqual(13);
      expect(visible.some((item) => item.href === '/ai-agents')).toBe(false);
    }
    const omni = visibleForPreset('omni-enterprise');
    expect(omni.some((item) => item.href === '/ai-agents')).toBe(true);
  });

  it('treats /chat, /chat/*, /f/*, and /quote/* as public portal routes and excludes /ai-agents', () => {
    expect(isPublicPortalPathname('/chat')).toBe(true);
    expect(isPublicPortalPathname('/chat/')).toBe(true);
    expect(isPublicPortalPathname('/chat/embed')).toBe(true);
    expect(isPublicPortalPathname('/f/intake-1')).toBe(true);
    expect(isPublicPortalPathname('/quote/Q-2026-01')).toBe(true);

    expect(isPublicPortalPathname('/ai-agents')).toBe(false);
    expect(isPublicPortalPathname('/chatroom')).toBe(false);
    expect(isPublicPortalPathname('/portal')).toBe(false);
    expect(isPublicPortalPathname('/auth')).toBe(false);
    expect(isPublicPortalPathname('/')).toBe(false);
  });

  it('exports lazy PublicAiChatView and AiAgentSettingsView and wires /chat and /ai-agents in routeSpecs', () => {
    const reactLazySymbol = Symbol.for('react.lazy');
    expect(PublicAiChatView).toBeDefined();
    expect((PublicAiChatView as unknown as { $$typeof?: symbol }).$$typeof).toBe(reactLazySymbol);
    expect(AiAgentSettingsView).toBeDefined();
    expect((AiAgentSettingsView as unknown as { $$typeof?: symbol }).$$typeof).toBe(reactLazySymbol);

    const chatRoute = routeSpecs.find(([path]) => path === '/chat');
    const aiAgentsRoute = routeSpecs.find(([path]) => path === '/ai-agents');
    expect(chatRoute).toBeDefined();
    expect(aiAgentsRoute).toBeDefined();

    const chatEl = chatRoute![1]();
    expect(isValidElement(chatEl)).toBe(true);
    expect(chatEl.type).toBe(PublicAiChatView);

    const aiAgentsEl = aiAgentsRoute![1]();
    expect(isValidElement(aiAgentsEl)).toBe(true);
    expect((aiAgentsEl.props as { Component?: unknown }).Component).toBe(AiAgentSettingsView);
  });
});
