export type ZoneStatus = 'ok' | 'observacion' | 'critico';
export type SvgZoneAssetId = 'optical-frame-v1' | 'vehicle-top-4zones-v1';

export interface SvgZoneInfo {
  id: string;
  label: string;
}

export const SVG_ASSET_ZONES: Record<SvgZoneAssetId, SvgZoneInfo[]> = {
  'optical-frame-v1': [
    { id: 'left_temple', label: 'Varilla Izq.' },
    { id: 'od_lens', label: 'Lente OD' },
    { id: 'bridge', label: 'Puente' },
    { id: 'os_lens', label: 'Lente OS' },
    { id: 'right_temple', label: 'Varilla Der.' },
  ],
  'vehicle-top-4zones-v1': [
    { id: 'front_bumper', label: 'Frontal' },
    { id: 'left_side', label: 'Lat. Izq.' },
    { id: 'roof', label: 'Techo' },
    { id: 'right_side', label: 'Lat. Der.' },
    { id: 'rear_bumper', label: 'Trasero' },
  ],
};

const ZONE_TONE: Record<ZoneStatus, { fill: string; stroke: string }> = {
  ok: { fill: 'rgba(16,185,129,0.12)', stroke: '#10B981' },
  observacion: { fill: 'rgba(245,158,11,0.22)', stroke: '#D97706' },
  critico: { fill: 'rgba(239,68,68,0.28)', stroke: '#DC2626' },
};

function toneOf(states: Record<string, ZoneStatus>, id: string) {
  return ZONE_TONE[states[id] ?? 'ok'];
}

export function TechnicalSvgSchematic({
  assetId,
  label,
  states,
  onToggle,
}: {
  assetId: SvgZoneAssetId;
  label: string;
  states: Record<string, ZoneStatus>;
  onToggle: (zoneId: string) => void;
}) {
  if (assetId === 'vehicle-top-4zones-v1') {
    const f = toneOf(states, 'front_bumper');
    const l = toneOf(states, 'left_side');
    const rf = toneOf(states, 'roof');
    const r = toneOf(states, 'right_side');
    const b = toneOf(states, 'rear_bumper');
    return (
      <svg viewBox="0 0 420 170" className="mx-auto h-40 w-full max-w-md select-none" role="img" aria-label={label}>
        <g stroke="var(--shac-a2ui-border)" strokeWidth="1" fill="none" opacity="0.6">
          <line x1="20" y1="85" x2="400" y2="85" strokeDasharray="3 3" />
          <path d="M52,32 Q28,36 24,85 Q28,134 52,138 L368,138 Q392,134 396,85 Q392,36 368,32 Z" />
          <rect x="64" y="24" width="38" height="8" rx="3" fill="var(--shac-a2ui-border)" />
          <rect x="310" y="24" width="38" height="8" rx="3" fill="var(--shac-a2ui-border)" />
          <rect x="64" y="138" width="38" height="8" rx="3" fill="var(--shac-a2ui-border)" />
          <rect x="310" y="138" width="38" height="8" rx="3" fill="var(--shac-a2ui-border)" />
        </g>
        <g onClick={() => onToggle('front_bumper')} className="cursor-pointer">
          <path d="M44,44 Q28,50 28,85 Q28,120 44,126 L112,126 L112,44 Z" fill={f.fill} stroke={f.stroke} strokeWidth="1.5" />
          <path d="M56,56 L96,60 M56,114 L96,110" stroke={f.stroke} strokeWidth="1" opacity="0.55" />
          <text x="68" y="88" textAnchor="middle" fontSize="9.5" fontWeight="600" fill="currentColor">FRONTAL</text>
        </g>
        <g onClick={() => onToggle('left_side')} className="cursor-pointer">
          <rect x="118" y="34" width="184" height="22" rx="6" fill={l.fill} stroke={l.stroke} strokeWidth="1.5" />
          <path d="M138,34 L132,26 L146,28 L146,34" fill={l.fill} stroke={l.stroke} strokeWidth="1" />
          <text x="210" y="48" textAnchor="middle" fontSize="9" fontWeight="600" fill="currentColor">LATERAL IZQ.</text>
        </g>
        <g onClick={() => onToggle('roof')} className="cursor-pointer">
          <path d="M122,60 L294,60 Q306,85 294,110 L122,110 Q138,85 122,60 Z" fill={rf.fill} stroke={rf.stroke} strokeWidth="1.5" />
          <rect x="164" y="66" width="88" height="38" rx="6" fill="none" stroke={rf.stroke} strokeWidth="1" opacity="0.65" />
          <text x="208" y="88" textAnchor="middle" fontSize="9.5" fontWeight="600" fill="currentColor">TECHO</text>
        </g>
        <g onClick={() => onToggle('right_side')} className="cursor-pointer">
          <rect x="118" y="114" width="184" height="22" rx="6" fill={r.fill} stroke={r.stroke} strokeWidth="1.5" />
          <path d="M138,136 L132,144 L146,142 L146,136" fill={r.fill} stroke={r.stroke} strokeWidth="1" />
          <text x="210" y="128" textAnchor="middle" fontSize="9" fontWeight="600" fill="currentColor">LATERAL DER.</text>
        </g>
        <g onClick={() => onToggle('rear_bumper')} className="cursor-pointer">
          <path d="M308,44 L374,44 Q392,50 392,85 Q392,120 374,126 L308,126 Z" fill={b.fill} stroke={b.stroke} strokeWidth="1.5" />
          <text x="350" y="88" textAnchor="middle" fontSize="9.5" fontWeight="600" fill="currentColor">TRASERO</text>
        </g>
      </svg>
    );
  }

  const lt = toneOf(states, 'left_temple');
  const od = toneOf(states, 'od_lens');
  const br = toneOf(states, 'bridge');
  const os = toneOf(states, 'os_lens');
  const rt = toneOf(states, 'right_temple');
  return (
    <svg viewBox="0 0 420 155" className="mx-auto h-36 w-full max-w-md select-none" role="img" aria-label={label}>
      <g stroke="var(--shac-a2ui-border)" strokeWidth="1" strokeDasharray="3 3" opacity="0.65">
        <line x1="128" y1="22" x2="128" y2="132" />
        <line x1="72" y1="74" x2="184" y2="74" />
        <line x1="292" y1="22" x2="292" y2="132" />
        <line x1="236" y1="74" x2="348" y2="74" />
      </g>
      <g onClick={() => onToggle('left_temple')} className="cursor-pointer">
        <path d="M14,50 Q38,44 68,52 L68,62 Q38,56 14,60 Z" fill={lt.fill} stroke={lt.stroke} strokeWidth="1.5" />
        <circle cx="66" cy="57" r="2.5" fill={lt.stroke} />
        <text x="38" y="40" textAnchor="middle" fontSize="8.5" fontWeight="600" fill="currentColor">VAR. IZQ</text>
      </g>
      <g onClick={() => onToggle('od_lens')} className="cursor-pointer">
        <path d="M72,44 Q128,32 184,46 Q188,88 168,112 Q128,124 88,110 Q68,86 72,44 Z" fill={od.fill} stroke={od.stroke} strokeWidth="1.75" />
        <text x="128" y="78" textAnchor="middle" fontSize="10" fontWeight="700" fill="currentColor">OD</text>
      </g>
      <g onClick={() => onToggle('bridge')} className="cursor-pointer">
        <path d="M188,50 Q210,40 232,50 L230,66 Q210,58 190,66 Z" fill={br.fill} stroke={br.stroke} strokeWidth="1.5" />
        <text x="210" y="37" textAnchor="middle" fontSize="8.5" fontWeight="600" fill="currentColor">PUENTE</text>
      </g>
      <g onClick={() => onToggle('os_lens')} className="cursor-pointer">
        <path d="M236,46 Q292,32 348,44 Q352,86 332,110 Q292,124 252,112 Q232,88 236,46 Z" fill={os.fill} stroke={os.stroke} strokeWidth="1.75" />
        <text x="292" y="78" textAnchor="middle" fontSize="10" fontWeight="700" fill="currentColor">OS</text>
      </g>
      <g onClick={() => onToggle('right_temple')} className="cursor-pointer">
        <path d="M352,52 Q382,44 406,50 L406,60 Q382,56 352,62 Z" fill={rt.fill} stroke={rt.stroke} strokeWidth="1.5" />
        <circle cx="354" cy="57" r="2.5" fill={rt.stroke} />
        <text x="382" y="40" textAnchor="middle" fontSize="8.5" fontWeight="600" fill="currentColor">VAR. DER</text>
      </g>
    </svg>
  );
}
