import { useEffect, useMemo, useState } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { getDefaultRegionalCommerceConfig, type TenantMarketProfile } from '@shac/kernel';
import { ShacAppShell, ViewErrorBoundary } from '@shac/ui';
import { Bot, Code2, LogOut, UserRound } from 'lucide-react';
import { localizeVocabulary } from '../lib/humanLabels';
import { HeaderLocaleSwitch, MarketProfileProvider, useLocale, type ActiveMarketProfile } from '../lib/marketProfile';
import { createRpcClient } from '../lib/rpc';
import { buildNavItems, getDefaultCollapsedGroups } from '../nav';
import { applyInstanceThemeToDocument, recordInstanceAction, resetInstanceStudio, useInstanceStudio } from './instance-studio-store';
import { InstanceLiveScreen } from './InstanceLiveScreen';
import { InstanceStudioWorkbench } from './InstanceStudioWorkbench';
import { isDarkColor, themeSpecToCssVars } from './theme-engine';
import { filterNavItemsForProfile, isSupportedA2uiRoute, VERTICAL_POV_META, type VerticalPovId } from './vertical-pov-themes';

interface VerticalSeed {
  branchName: string; actorName: string; activeModules: TenantMarketProfile['activeModules'];
  vocab: [string, string, string, string, string, string];
  parties: Array<[string, string, string, number]>; products: Array<[string, string, number]>;
  orders: Array<[string, string, number, string]>; lots: Array<[string, string, number, string]>; claims: Array<[string, string, string, string]>;
}

const SEEDS: Record<VerticalPovId, VerticalSeed> = {
  'distro-wms': {
    branchName: 'CEDI Valencia Norte', actorName: 'Coord. Despacho CEDI',
    activeModules: ['core', 'iam', 'customers', 'catalog', 'wms', 'regional', 'finance', 'portal', 'services'],
    vocab: ['Cuenta Mayorista', 'Cuentas Mayoristas', 'Orden de Despacho', 'CEDI', 'Andén', 'RMA'],
    parties: [['Mayorista Alimentos Polar', 'customer', 'compras@polar-b2b.ve', 4500000], ['Comercializadora Andina C.A.', 'customer', 'pedidos@andina.ve', 2800000], ['Makro Distribuidora Sur', 'customer', 'abasto@makrosur.ve', 6200000], ['Supermercados Excelsior', 'customer', 'cedi@excelsior.ve', 5100000], ['Droguería Nena Mayorista', 'customer', 'logistica@dronena.ve', 3400000]],
    products: [['PAL-ACE-20L', 'Aceite Vegetal Caja 12x1L', 2850], ['HAR-PAN-20K', 'Fardo Harina Maíz 20x1kg', 1980], ['ATUN-EVE-48', 'Caja Atún Margarita 48x140g', 5420], ['CAFE-MAD-12', 'Café Molido Gourmet 12x500g', 4690], ['ARR-PRI-24', 'Fardo Arroz Extra 24x1kg', 2410]],
    orders: [['PED-8401', 'Mayorista Alimentos Polar', 184500, 'DISPATCHED'], ['PED-8402', 'Comercializadora Andina C.A.', 96200, 'PICKING'], ['PED-8403', 'Makro Distribuidora Sur', 312000, 'CONFIRMED'], ['PED-8404', 'Supermercados Excelsior', 148900, 'INVOICED'], ['PED-8405', 'Droguería Nena Mayorista', 74300, 'PENDING']],
    lots: [['PAL-ACE-20L', 'LOT-26A-FEFO', 480, '2027-03-15'], ['HAR-PAN-20K', 'LOT-26B-FEFO', 910, '2027-01-20'], ['ATUN-EVE-48', 'LOT-26C-FEFO', 320, '2027-06-10'], ['CAFE-MAD-12', 'LOT-26D-FEFO', 145, '2026-12-28'], ['ARR-PRI-24', 'LOT-26E-FEFO', 640, '2027-08-05']],
    claims: [['RMA-301', 'HIGH', 'OPEN', 'Avería 2 cajas en pallet ruta centro'], ['RMA-302', 'MEDIUM', 'IN_PROGRESS', 'Diferencia conteo recepción ASN-19'], ['RMA-303', 'HIGH', 'APPROVED', 'Reposición lote próximo a vencer'], ['RMA-304', 'LOW', 'COMPLETED', 'Ajuste embalaje secundario CEDI']],
  },
  'retail-pos': {
    branchName: 'Tienda Chacao Express', actorName: 'Sup. Caja Turno A',
    activeModules: ['core', 'iam', 'customers', 'catalog', 'pos', 'regional', 'wms', 'services'],
    vocab: ['Cliente', 'Clientes', 'Ticket de Venta', 'Tienda', 'Caja', 'Reclamo'],
    parties: [['María Fernanda Gómez', 'customer', 'mfgomez@correo.com', 15000], ['Carlos Eduardo Pérez', 'customer', 'ceperez@correo.com', 0], ['Ana Sofía Rodríguez', 'vip', 'anarod@correo.com', 30000], ['Luis Alberto Rivas', 'customer', 'lrivas@correo.com', 0], ['Club Fidelidad Mostrador', 'customer', 'club@tienda.local', 5000]],
    products: [['75910012', 'Café Gourmet Tostado 500g', 680], ['75910048', 'Queso Blanco Artesanal Kg', 890], ['75910105', 'Agua Mineral Pack 6x1.5L', 450], ['75910219', 'Chocolate Oscuro 70% Cacao', 320], ['75910334', 'Detergente Líquido Bio 3L', 1150]],
    orders: [['POS-9921', 'María Fernanda Gómez', 4280, 'PAID'], ['POS-9922', 'Consumidor Final', 1570, 'PAID'], ['POS-9923', 'Ana Sofía Rodríguez', 8940, 'PAID'], ['POS-9924', 'Carlos Eduardo Pérez', 2310, 'REFUND_PARTIAL'], ['POS-9925', 'Luis Alberto Rivas', 3690, 'OPEN']],
    lots: [['75910012', 'GOND-A1', 64, '2027-04-10'], ['75910048', 'REFR-B2', 28, '2026-12-24'], ['75910105', 'PAS-C4', 110, '2027-09-01'], ['75910219', 'CAJA-IMP', 85, '2027-05-18']],
    claims: [['NC-104', 'MEDIUM', 'OPEN', 'Cambio lácteo empaque abierto'], ['NC-105', 'HIGH', 'APPROVED', 'Nota crédito cobro duplicado POS-9890'], ['NC-106', 'LOW', 'COMPLETED', 'Ajuste cupón promocional 15%'], ['NC-107', 'MEDIUM', 'IN_PROGRESS', 'Validación garantía electrodoméstico']],
  },
  'tech-service': {
    branchName: 'Lab. Técnico Sabana Grande', actorName: 'Ing. Jefe Laboratorio',
    activeModules: ['core', 'iam', 'customers', 'catalog', 'pos', 'wms', 'services', 'portal'],
    vocab: ['Cliente', 'Clientes', 'Orden de Servicio', 'Sede Técnica', 'Banco de Trabajo', 'Garantía RMA'],
    parties: [['Inversiones TecnoRed C.A.', 'customer', 'soporte@tecnored.ve', 120000], ['Dr. Alejandro Méndez', 'customer', 'amendez@clinica.ve', 40000], ['Estudio Creativo Pixel', 'customer', 'it@pixelstudio.ve', 85000], ['Constructora Bolívar', 'customer', 'sistemas@cbolivar.ve', 150000], ['Sofía Villamizar', 'customer', 'svillamizar@mail.com', 0]],
    products: [['SRV-DIAG-L3', 'Diagnóstico Electrónico Nivel 3', 3500], ['REP-SSD-1TB', 'SSD NVMe 1TB PCIe Gen4', 9800], ['REP-BAT-A24', 'Batería Original MacBook Pro 14"', 14500], ['REP-PSU-750', 'Fuente Certificada 750W 80+ Gold', 11200], ['SRV-REBALL', 'Microsoldadura & Reballing Placa', 12500]],
    orders: [['OT-4501', 'Estudio Creativo Pixel', 27000, 'IN_PROGRESS'], ['OT-4502', 'Inversiones TecnoRed C.A.', 44800, 'READY'], ['OT-4503', 'Sofía Villamizar', 18000, 'PAID'], ['OT-4504', 'Dr. Alejandro Méndez', 13300, 'WAITING_PARTS'], ['OT-4505', 'Constructora Bolívar', 31500, 'OPEN']],
    lots: [['REP-SSD-1TB', 'SER-NVME-91', 14, '2029-12-31'], ['REP-BAT-A24', 'SER-BAT-22', 6, '2028-06-30'], ['REP-PSU-750', 'SER-PSU-08', 9, '2029-12-31'], ['SRV-DIAG-L3', 'KIT-LAB-01', 25, '2030-01-01']],
    claims: [['RMA-710', 'CRITICAL', 'OPEN', 'MacBook Pro A2442 sin video tras sobretensión'], ['RMA-711', 'HIGH', 'IN_PROGRESS', 'Servidor NAS Synology RAID degradado'], ['RMA-712', 'MEDIUM', 'APPROVED', 'Reemplazo batería garantía 90 días'], ['RMA-713', 'MEDIUM', 'OPEN', 'Workstation CAD recalentamiento GPU'], ['RMA-714', 'LOW', 'COMPLETED', 'Mantenimiento preventivo impresora térmica']],
  },
  'hospitality-pms': {
    branchName: 'Hotel Boutique Ávila Mar', actorName: 'Recepción Front-Desk',
    activeModules: ['core', 'iam', 'customers', 'catalog', 'spaces', 'pos', 'services', 'finance', 'portal', 'physical'],
    vocab: ['Huésped', 'Huéspedes', 'Reserva & Folio', 'Propiedad', 'Habitación', 'Housekeeping'],
    parties: [['Valentina Morales · Suite 401', 'guest', 'vmorales@viajes.com', 200000], ['Roberto Chang · Hab. 204', 'guest', 'rchang@corp.hk', 150000], ['Corporación Eventos Latam', 'corporate', 'reservas@eventoslatam.com', 850000], ['Familia Mendoza-Silva · 305', 'guest', 'fmendoza@familia.com', 90000], ['Pierre Laurent · Suite 402', 'vip', 'plaurent@paris.fr', 300000]],
    products: [['HAB-STE-DLX', 'Noche Suite Deluxe Vista Mar', 24000], ['HAB-DBL-EJE', 'Habitación Doble Ejecutiva', 14500], ['KDS-DES-BUF', 'Desayuno Buffet Terraza', 2200], ['KDS-CENA-2P', 'Cena Maridaje Room Service', 7800], ['SPA-CIR-60', 'Circuito Hidroterapia & Spa 60m', 6500]],
    orders: [['FOL-1201', 'Valentina Morales · Suite 401', 79800, 'CHECKED_IN'], ['FOL-1202', 'Roberto Chang · Hab. 204', 31200, 'OPEN'], ['FOL-1203', 'Corporación Eventos Latam', 245000, 'CONFIRMED'], ['FOL-1204', 'Familia Mendoza-Silva · 305', 46500, 'PAID'], ['FOL-1205', 'Pierre Laurent · Suite 402', 98400, 'CHECKED_IN']],
    lots: [['KDS-DES-BUF', 'COC-INS-01', 120, '2026-12-20'], ['SPA-CIR-60', 'AMEN-SPA-2', 45, '2027-05-01'], ['HAB-STE-DLX', 'MINIBAR-S4', 32, '2027-03-10'], ['KDS-CENA-2P', 'CAVA-VIN-9', 18, '2028-11-15']],
    claims: [['HK-201', 'HIGH', 'OPEN', 'A/A Habitación 204 requiere revisión drenaje'], ['HK-202', 'MEDIUM', 'IN_PROGRESS', 'Amenidades VIP y cuna adicional Suite 401'], ['HK-203', 'LOW', 'COMPLETED', 'Reposición minibar y lencería Hab. 305'], ['HK-204', 'HIGH', 'OPEN', 'Limpieza profunda express salida tardía 108']],
  },
  'clinic-practice': {
    branchName: 'Centro Médico Santa Sofía', actorName: 'Dra. Coord. Asistencial',
    activeModules: ['core', 'iam', 'customers', 'catalog', 'spaces', 'cases', 'services', 'finance', 'portal', 'automation'],
    vocab: ['Paciente', 'Pacientes', 'Superbill-Consulta', 'Sede Clínica', 'Consultorio', 'Historia Clínica'],
    parties: [['Carmen Elena Duarte (HC-8821)', 'patient', 'cduarte@paciente.ve', 50000], ['Jorge Luis Mendoza (HC-8822)', 'patient', 'jmendoza@paciente.ve', 0], ['Lucía Hernández (HC-8823)', 'patient', 'lhernandez@paciente.ve', 35000], ['Miguel Ángel Torres (HC-8824)', 'patient', 'mtorres@paciente.ve', 0], ['Seguros Mercantil Salud HCM', 'insurer', 'convenios@mercantilsalud.ve', 2500000]],
    products: [['CONS-ESP-01', 'Consulta Especializada Primera Vez', 6500], ['ECO-DOP-02', 'Ecografía Abdominal Doppler Color', 9500], ['LAB-PERF-20', 'Perfil Bioquímico 20 + Tiroideo', 5800], ['ODON-RES-3M', 'Restauración Resina Fotocurada', 7200], ['TER-FIS-45', 'Sesión Rehabilitación Física 45m', 4500]],
    orders: [['SB-6101', 'Carmen Elena Duarte', 16000, 'BILLED'], ['SB-6102', 'Jorge Luis Mendoza', 6500, 'PAID'], ['SB-6103', 'Seguros Mercantil Salud HCM', 84200, 'PENDING_INSURANCE'], ['SB-6104', 'Lucía Hernández', 13700, 'PAID'], ['SB-6105', 'Miguel Ángel Torres', 10300, 'OPEN']],
    lots: [['LAB-PERF-20', 'REAC-BIO-7', 75, '2027-02-14'], ['ODON-RES-3M', 'LOT-3M-A2', 24, '2027-10-30'], ['CONS-ESP-01', 'KIT-BIO-12', 180, '2027-07-01'], ['ECO-DOP-02', 'GEL-US-04', 40, '2027-09-15']],
    claims: [['AUT-501', 'HIGH', 'OPEN', 'Carta aval HCM procedimiento ambulatorio HC-8821'], ['AUT-502', 'MEDIUM', 'IN_PROGRESS', 'Interconsulta cardiología pre-operatoria'], ['AUT-503', 'LOW', 'COMPLETED', 'Entrega informe imagenología firmada'], ['AUT-504', 'MEDIUM', 'APPROVED', 'Cobertura seguro odontología restauradora']],
  },
  'legal-psa': {
    branchName: 'Mendoza, Salazar & Asoc.', actorName: 'Socio Director Litigios',
    activeModules: ['core', 'iam', 'customers', 'spaces', 'cases', 'finance', 'portal', 'automation'],
    vocab: ['Representado', 'Representados', 'Minuta Honorarios', 'Firma', 'Despacho', 'Expediente'],
    parties: [['Grupo Financiero Orinoco', 'client', 'legal@orinocofin.com', 1200000], ['Naviera del Caribe S.A.', 'client', 'counsel@navcaribe.com', 950000], ['Inmobiliaria Las Mercedes', 'client', 'junta@inmomercedes.ve', 680000], ['Sucesión Herrera-Páez', 'client', 'apoderado@herrera.ve', 320000], ['TechVentures Delaware LLC', 'client', 'gc@techventures.io', 1500000]],
    products: [['HON-SOC-HR', 'Hora Socio Litigio & Arbitraje', 28000], ['HON-ASO-HR', 'Hora Asociado Senior Corporativo', 16500], ['RET-CORP-M', 'Iguala Jurídica Societaria Mensual', 185000], ['DIL-REG-01', 'Protocolización Registro Mercantil', 42000], ['ARB-MEM-02', 'Dictamen & Memorial Cámara Comercio', 240000]],
    orders: [['MIN-3301', 'Grupo Financiero Orinoco', 365000, 'TRUST_APPLIED'], ['MIN-3302', 'Naviera del Caribe S.A.', 240000, 'INVOICED'], ['MIN-3303', 'TechVentures Delaware LLC', 185000, 'PAID'], ['MIN-3304', 'Inmobiliaria Las Mercedes', 98000, 'IN_REVIEW'], ['MIN-3305', 'Sucesión Herrera-Páez', 74500, 'DRAFT']],
    lots: [['RET-CORP-M', 'TRUST-IOLTA-1', 12, '2027-12-31'], ['ARB-MEM-02', 'EXP-ARB-19', 4, '2027-06-30'], ['DIL-REG-01', 'TIM-FISC-8', 50, '2027-03-31'], ['HON-SOC-HR', 'BOLSA-HRS-Q4', 95, '2027-01-31']],
    claims: [['EXP-901', 'CRITICAL', 'OPEN', 'Vence lapso promoción pruebas Trib. 3° Mercantil'], ['EXP-902', 'HIGH', 'IN_PROGRESS', 'Conflict-check adquisición filial Naviera'], ['EXP-903', 'MEDIUM', 'APPROVED', 'Conciliación cuenta fiduciaria Trust IOLTA'], ['EXP-904', 'MEDIUM', 'OPEN', 'Redacción cláusula escrow TechVentures']],
  },
  'property-condo': {
    branchName: 'Res. Parque Cristal · Torre A', actorName: 'Junta & Admin. Predial',
    activeModules: ['core', 'iam', 'customers', 'spaces', 'leases', 'services', 'finance', 'portal', 'physical'],
    vocab: ['Residente-Inquilino', 'Residentes-Inquilinos', 'Estado de Cuenta', 'Complejo', 'Unidad', 'Ticket Mant.'],
    parties: [['Apto A-12B · Familia Briceño', 'owner', 'briceno.12b@condo.ve', 0], ['Apto A-08A · Claudia Rojas', 'tenant', 'crojas.08a@condo.ve', 0], ['Local PB-03 · Café Botánico', 'commercial', 'admin@cafebotanico.ve', 180000], ['Penthouse PH-1 · Inv. Altamira', 'owner', 'ph1@altamira.ve', 0], ['Apto A-04C · Ricardo León', 'owner', 'rleon.04c@condo.ve', 0]],
    products: [['HOA-ORD-T1', 'Alícuota Condominio Ordinaria Mes', 14500], ['HOA-EXT-ASC', 'Cuota Extraordinaria Ascensor', 25000], ['ARR-LOC-PB', 'Canon Arrendamiento Local PB', 180000], ['RES-SAL-EV', 'Reserva Salón Eventos & Terraza', 12000], ['TAG-UHF-S1', 'Tag Vehicular UHF Sótano 1', 3500]],
    orders: [['REC-7701', 'Local PB-03 · Café Botánico', 194500, 'PAID'], ['REC-7702', 'Apto A-08A · Claudia Rojas', 29000, 'OVERDUE'], ['REC-7703', 'Apto A-12B · Familia Briceño', 39500, 'PAID'], ['REC-7704', 'Penthouse PH-1 · Inv. Altamira', 64000, 'PARTIAL'], ['REC-7705', 'Apto A-04C · Ricardo León', 14500, 'ISSUED']],
    lots: [['TAG-UHF-S1', 'LOTE-TAGS-26', 38, '2029-12-31'], ['HOA-EXT-ASC', 'REP-OTIS-02', 4, '2028-06-01'], ['HOA-ORD-T1', 'INS-PISC-09', 16, '2027-04-15'], ['RES-SAL-EV', 'MOB-SALON-1', 10, '2029-01-01']],
    claims: [['MNT-410', 'HIGH', 'OPEN', 'Filtración bajante aguas blancas piso 8 norte'], ['MNT-411', 'CRITICAL', 'IN_PROGRESS', 'Presostato bomba hidroneumática #2 en falla'], ['MNT-412', 'MEDIUM', 'OPEN', 'Antena lectora UHF rampa sótano 1 intermitente'], ['MNT-413', 'LOW', 'COMPLETED', 'Cambio luminarias LED lobby planta baja'], ['MNT-414', 'LOW', 'APPROVED', 'Impermeabilización jardinera terraza social']],
  },
  'industrial-gate': {
    branchName: 'Parque Ind. Guacara · Garita N', actorName: 'Jefe Control Perimetral',
    activeModules: ['core', 'iam', 'customers', 'spaces', 'services', 'physical', 'automation'],
    vocab: ['Residente-Chofer', 'Residentes-Choferes', 'Pase de Acceso', 'Parque', 'Garita-Muelle', 'Incidente'],
    parties: [['Transporte Pesado Los Llanos', 'carrier', 'trafico@losllanos3pl.ve', 0], ['Logística FríoExpress C.A.', 'carrier', 'flota@frioexpress.ve', 0], ['Gandolas del Centro S.A.', 'carrier', 'despacho@gandocentro.ve', 0], ['Contratista Industrial Siemens', 'contractor', 'hse@siemens-ind.ve', 0], ['Operadora Portuaria Cabello', 'carrier', 'muelle@opcabello.ve', 0]],
    products: [['PASE-5EJES', 'Pase Carga Pesada Gandola 5 Ejes', 2500], ['PASE-CONTR', 'Credencial Contratista HSE Planta', 1500], ['PESA-BASC80', 'Pesaje Certificado Báscula 80 Ton', 3200], ['CUST-PATIO', 'Pernocta Vigilada Patio Contenedores', 4800]],
    orders: [['GAR-5501', 'Transporte Pesado Los Llanos · A81AA4K', 5700, 'CHECKED_IN'], ['GAR-5502', 'Logística FríoExpress · A19BC9M', 2500, 'AUTHORIZED'], ['GAR-5503', 'Gandolas del Centro · A44DF2P', 8000, 'INSPECTION'], ['GAR-5504', 'Contratista Industrial Siemens', 1500, 'EXITED'], ['GAR-5505', 'Operadora Portuaria Cabello · A90XZ1R', 5700, 'FLAGGED']],
    lots: [['PASE-5EJES', 'MUELLE-N01', 12, '2027-12-31'], ['PASE-CONTR', 'TARJ-RFID-8', 95, '2028-12-31'], ['PESA-BASC80', 'CERT-SENC-2', 1, '2027-06-30'], ['CUST-PATIO', 'ZONA-CONT-B', 28, '2027-12-31']],
    claims: [['INC-801', 'HIGH', 'OPEN', 'Rayón lateral derecho remolque A44DF2P muelle 4'], ['INC-802', 'CRITICAL', 'IN_PROGRESS', 'Discrepancia precinto contenedor MSKU-908221'], ['INC-803', 'MEDIUM', 'OPEN', 'Certificado carga peligrosa próximo a vencer'], ['INC-804', 'LOW', 'COMPLETED', 'Reinicio controlador cámara LPR carril entrada 2']],
  },
  'omni-enterprise': {
    branchName: 'Holding MultiAndina · Matriz', actorName: 'VP Operaciones & Finanzas',
    activeModules: ['core', 'iam', 'customers', 'catalog', 'pos', 'regional', 'wms', 'spaces', 'leases', 'services', 'cases', 'finance', 'portal', 'automation', 'physical'],
    vocab: ['Cuenta', 'Cuentas', 'Operación', 'Unidad de Negocio', 'Espacio', 'Caso'],
    parties: [['Corporación MultiAndina S.A.', 'enterprise', 'finanzas@multiandina.com', 9500000], ['Red Farmacias SaludTotal', 'customer', 'abasto@saludtotal.ve', 4200000], ['Hotel & Marina Costa Azul', 'subsidiary', 'pms@costaazul.ve', 3100000], ['Distribuidora Nacional FEFO', 'customer', 'cedi@distnacional.ve', 5800000], ['Torre Corporativa Metrópoli', 'property', 'admin@metropoli.ve', 2600000]],
    products: [['OMNI-LIC-HQ', 'Suscripción Corporativa Multi-Unidad', 125000], ['SKU-PAL-090', 'Pallet Insumos Mayoristas B2B', 84500], ['SRV-SLA-247', 'Soporte Misión Crítica 24/7 Anual', 96000], ['HAB-CORP-01', 'Convenio Hospedaje Ejecutivo Noche', 16500], ['ARR-CORP-E8', 'Canon Piso Corporativo Torre Este', 420000]],
    orders: [['OP-1001', 'Corporación MultiAndina S.A.', 545000, 'CONFIRMED'], ['OP-1002', 'Red Farmacias SaludTotal', 218400, 'DISPATCHED'], ['OP-1003', 'Hotel & Marina Costa Azul', 132000, 'PAID'], ['OP-1004', 'Distribuidora Nacional FEFO', 389500, 'INVOICED'], ['OP-1005', 'Torre Corporativa Metrópoli', 420000, 'IN_PROGRESS']],
    lots: [['SKU-PAL-090', 'LOT-HQ-01', 740, '2027-05-20'], ['OMNI-LIC-HQ', 'ENT-KEY-26', 50, '2028-01-01'], ['SRV-SLA-247', 'BOLSA-SLA-9', 120, '2027-12-31'], ['HAB-CORP-01', 'ALLOT-Q4', 85, '2027-03-31'], ['ARR-CORP-E8', 'PISO-E8-A', 12, '2029-12-31']],
    claims: [['CAS-601', 'HIGH', 'OPEN', 'Conciliación intercompañía multi-moneda Q4'], ['CAS-602', 'MEDIUM', 'IN_PROGRESS', 'RMA lote regional CEDI occidente'], ['CAS-603', 'MEDIUM', 'APPROVED', 'Actualización firmware LPR garita sur'], ['CAS-604', 'LOW', 'COMPLETED', 'Auditoría permisos IAM sucursales']],
  },
};

function toVocab([partySingular, partyPlural, orderSingular, branchSingular, spaceSingular, caseSingular]: VerticalSeed['vocab']) {
  return { partySingular, partyPlural, orderSingular, branchSingular, spaceSingular, caseSingular };
}

export function isVerticalQaSearch(search: string): boolean {
  return new URLSearchParams(search).get('qa') === '1';
}

export function parseVerticalQaParams(search: string): { povId: VerticalPovId; route: string; editorOpen: boolean } {
  const params = new URLSearchParams(search);
  const rawPov = params.get('pov') ?? 'distro-wms';
  const povId: VerticalPovId = rawPov in VERTICAL_POV_META ? (rawPov as VerticalPovId) : 'distro-wms';
  const rawRoute = params.get('route') ?? '/';
  return { povId, route: isSupportedA2uiRoute(rawRoute) ? rawRoute : '/', editorOpen: params.get('editor') === '1' };
}

export function createVerticalQaRpc(povId: VerticalPovId) {
  const s = SEEDS[povId];
  const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
  return createRpcClient('https://qa.shac.local', {
    fetchImpl: async (input) => {
      const path = new URL(typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url, 'https://qa.shac.local').pathname;
      if (path.endsWith('/customers/parties')) return json({ items: s.parties.map(([displayName, role, primaryEmail, creditLimitMinor], i) => ({ id: `pty_${i + 1}`, displayName, rolesMask: [role], primaryEmail, creditLimitMinor })) });
      if (path.endsWith('/customers/deals')) return json({ items: s.orders.map(([code, partyName, valueMinor], i) => ({ id: `dl_${i + 1}`, title: `${code} · ${partyName}`, stage: i === 4 ? 'closed_won' : 'negotiation', valueMinor })) });
      if (path.endsWith('/customers/interactions')) return json({ items: s.claims.map(([code, , , notes], i) => ({ id: `int_${i + 1}`, channel: 'note', summary: `${code}: ${notes}` })) });
      if (path.endsWith('/catalog/products')) return json({ items: s.products.map(([sku, name, basePriceMinor], i) => ({ id: `prd_${i + 1}`, sku, name, basePriceMinor, primaryCurrency: 'USD', isActive: true })) });
      if (path.endsWith('/pos/orders')) return json({ items: s.orders.map(([orderNumber, partyName, grandTotalMinor, status], i) => ({ id: `ord_${i + 1}`, orderNumber, partyName, grandTotalMinor, status })) });
      if (path.endsWith('/branch/inventory/balances')) return json({ lots: s.lots.map(([sku, lotCode, availableUnits, expiryDate], i) => ({ id: `lot_${i + 1}`, sku, lotCode, availableUnits, expiryDate })) });
      if (path.endsWith('/wms/locations')) return json({ items: ['A-01-R1', 'A-02-R2', 'B-01-FEFO', 'B-04-PICK', 'C-01-DESP', 'D-02-CUAR'].map((code, i) => ({ id: `loc_${i + 1}`, code })) });
      if (path.endsWith('/services/claims')) {
        const claims = s.claims.map(([claimNumber, priority, status, notes], i) => ({ id: `clm_${i + 1}`, claimNumber, priority, status, notes }));
        return json({ claims, workOrders: claims });
      }
      if (path.endsWith('/finance/overview')) {
        return json({
          arInvoices: s.orders.slice(0, 4).map(([num, party, total], i) => ({ id: `ar_${i + 1}`, invoiceNumber: `FAC-${num}`, partyName: party, amountMinor: total, status: 'OPEN' })),
          apBills: [42000, 68500, 19400, 31200].map((amountMinor, i) => ({ id: `ap_${i + 1}`, billNumber: `PROV-90${i + 1}`, amountMinor })),
          accounts: [{ id: 'acc_1', code: '1101', name: 'Banco Operativo USD' }, { id: 'acc_2', code: '2105', name: 'Trust / Custodia' }],
        });
      }
      if (path.endsWith('/hospitality/overview')) {
        return json({
          units: ['101', '102', '201', '204', '305', '401', '402', '403'].map((num, i) => ({
            id: `rm_${i + 1}`, code: `HAB-${num}`, floorLabel: `Piso ${num[0]}`, status: i % 3 === 0 ? 'OCCUPIED' : i === 4 ? 'DIRTY' : 'CLEAN', rateMinor: i >= 5 ? 24000 : 14500,
          })),
          bookings: s.parties.map(([guestName], i) => ({
            id: `bk_${i + 1}`, confirmationCode: `CNF-${101 + i}`, guestName, unitNumber: `HAB-${['401', '204', '301', '305', '402'][i] ?? '101'}`, status: i < 4 ? 'CHECKED_IN' : 'CONFIRMED',
          })),
        });
      }
      if (path.endsWith('/physical/overview')) {
        return json({
          lockdownState: { isLockdownActive: false },
          devices: [
            ['Barrera Carril N1', 'BARRERA'], ['Cámara LPR N1', 'LPR_CAM'], ['Barrera Salida S1', 'BARRERA'],
            ['Cámara LPR S1', 'LPR_CAM'], ['Báscula 80T LAN', 'BÁSCULA'], ['Torniquete Peatonal', 'TORNIQUETE'],
          ].map(([name, kind], i) => ({ id: `dev_${i + 1}`, name, kind, status: 'ONLINE' })),
          passes: s.orders.map(([passCode, holderName, , status], i) => ({ id: `pas_${i + 1}`, passCode, holderName, status })),
        });
      }
      return json({ ok: true, items: [] });
    },
  });
}

function buildQaProfile(povId: VerticalPovId, vocab: TenantMarketProfile['vocabulary']): ActiveMarketProfile {
  return {
    tenantId: `tenant-qa-${povId}`, editionPreset: povId, activeModules: SEEDS[povId].activeModules, vocabulary: vocab, regionPack: 've',
    currency: { baseCurrency: 'USD', operatingCurrencies: ['USD', 'VES'], rateSource: 'bcv', enforceAccountCurrencyMatch: true },
    commerce: getDefaultRegionalCommerceConfig('ve'),
  };
}

function VerticalQaShellInner({ initialPovId, initialRoute, initialEditor }: { initialPovId: VerticalPovId; initialRoute: string; initialEditor: boolean }) {
  const [locale] = useLocale();
  const studio = useInstanceStudio();
  const [pathname, setPathname] = useState(initialRoute);
  const [editorOpen, setEditorOpen] = useState(initialEditor);
  const [selectedKey, setSelectedKey] = useState('none');
  const povId = studio.activePovOverride ?? initialPovId;
  const seed = SEEDS[povId];
  const povMeta = VERTICAL_POV_META[povId];
  const effectiveThemeSpec = studio.theme ?? povMeta.theme;
  const rpc = useMemo(() => createVerticalQaRpc(povId), [povId]);

  useEffect(() => { setPathname(initialRoute); setEditorOpen(initialEditor); }, [initialEditor, initialRoute]);
  useEffect(() => { resetInstanceStudio(); }, [initialPovId]);
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && (e.code === 'KeyE' || e.key.toLowerCase() === 'e')) {
        e.preventDefault();
        e.stopPropagation();
        setEditorOpen((v) => !v);
      } else if (e.key === 'Escape' && editorOpen) {
        setEditorOpen(false);
      }
    }
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [editorOpen]);
  useEffect(() => {
    let active = true;
    applyInstanceThemeToDocument(effectiveThemeSpec);
    const timer = setTimeout(() => { if (active) applyInstanceThemeToDocument(effectiveThemeSpec); }, 0);
    return () => { active = false; clearTimeout(timer); applyInstanceThemeToDocument(null); };
  }, [effectiveThemeSpec]);

  const mergedQaVoc = { ...localizeVocabulary({ ...toVocab(seed.vocab), ...povMeta.vocabulary }, locale), ...studio.vocabulary };
  const shellProfile = buildQaProfile(povId, mergedQaVoc);
  const rawNavItems = buildNavItems(shellProfile, locale);
  const effectiveNavItems = rawNavItems
    .filter((i) => !studio.navOverrides[i.href]?.hidden)
    .map((i) => (studio.navOverrides[i.href]?.label ? { ...i, label: studio.navOverrides[i.href]!.label! } : i));
  const dark = isDarkColor(effectiveThemeSpec.bg);
  const navigateQa = (href: string) => { if (isSupportedA2uiRoute(href)) setPathname(href); };

  const shellNode = (
    <div style={themeSpecToCssVars(effectiveThemeSpec)} className={dark ? 'dark min-h-screen' : 'min-h-screen'} data-slot="vertical-qa-preview" data-pov={povId} data-route={pathname}>
      <ShacAppShell
        profile={shellProfile} branchName={seed.branchName} activeBranchId="org-qa-1" branches={[{ id: 'org-qa-1', name: seed.branchName, orgPath: '/qa' }]}
        navItems={effectiveNavItems} defaultCollapsedGroups={getDefaultCollapsedGroups(povId)} activeHref={pathname} onNavigate={navigateQa}
        syncState={{ status: 'online', pendingMutations: 0 }} density={effectiveThemeSpec.density === 'touch' ? 'touch' : 'compact'} locale={locale} theme={dark ? 'dark' : 'light'}
        headerActions={
          <div className="flex shrink-0 items-center gap-1 sm:gap-1.5">
            <HeaderLocaleSwitch />
            {!editorOpen ? (
              <button type="button" aria-label="Modo Editor" onClick={() => setEditorOpen(true)} className="hidden sm:inline-flex h-8 shrink-0 items-center gap-1 rounded-md border border-border bg-background px-2 text-xs font-medium text-muted-foreground shadow-xs hover:bg-muted hover:text-foreground"><Code2 className="size-3.5" /><span className="hidden xl:inline">Editor</span></button>
            ) : null}
            <button type="button" aria-label="Abrir AI Chat" className={editorOpen ? 'hidden sm:inline-flex size-8 shrink-0 items-center justify-center rounded-md border border-border bg-background text-muted-foreground shadow-xs' : 'hidden sm:inline-flex h-8 shrink-0 items-center gap-1 rounded-md border border-border bg-background px-2 text-xs font-medium text-muted-foreground shadow-xs'}><Bot className="size-3.5" />{!editorOpen ? <span className="hidden xl:inline">Chat IA</span> : null}</button>
            {!editorOpen ? (
              <span className="hidden items-center gap-1.5 rounded-md px-2 py-1 text-xs font-medium text-muted-foreground 2xl:inline-flex"><UserRound className="size-3.5" /><span className="max-w-28 truncate">{seed.actorName}</span></span>
            ) : null}
            <button type="button" aria-label="Salir" className={editorOpen ? 'inline-flex size-8 shrink-0 items-center justify-center rounded-md border border-border bg-background text-muted-foreground shadow-xs' : 'inline-flex h-8 shrink-0 items-center gap-1.5 rounded-md border border-border bg-background px-2 sm:px-2.5 text-xs font-medium text-muted-foreground shadow-xs'}><LogOut className="size-3.5" />{!editorOpen ? <span className="hidden md:inline">Salir</span> : null}</button>
          </div>
        }
      >
        <ViewErrorBoundary viewId={pathname} key={`${povId}-${pathname}`} locale={locale} onGoHome={() => setPathname('/')}>
          <InstanceLiveScreen pathname={pathname} povId={povId} spec={studio.routeSurfaces[pathname] ?? null} theme={effectiveThemeSpec} rpc={rpc} editorOpen={editorOpen} liveMutationsEnabled={false} selectedKey={selectedKey} onSelectKey={setSelectedKey} onNavigate={navigateQa} onActionRecorded={recordInstanceAction} />
        </ViewErrorBoundary>
      </ShacAppShell>
    </div>
  );

  if (!editorOpen) return shellNode;
  const scopedNavItems = filterNavItemsForProfile(rawNavItems, shellProfile.activeModules, povId);
  return (
    <InstanceStudioWorkbench pathname={pathname} povId={povId} baseEditionPreset={initialPovId} activeProfile={shellProfile} activeBranchName={seed.branchName} navItems={scopedNavItems.map((i) => ({ id: i.id, href: i.href, label: i.label, group: i.group }))} effectiveTheme={effectiveThemeSpec} selectedKey={selectedKey} onSelectKey={setSelectedKey} onClose={() => setEditorOpen(false)}>
      {shellNode}
    </InstanceStudioWorkbench>
  );
}

/** Local unauthenticated visual QA harness for all 9 A2UI verticals at /surface-lab?qa=1. */
export function VerticalQaPreview({ search }: { search?: string }) {
  const rawSearch = search ?? (typeof window !== 'undefined' ? window.location.search : '?qa=1');
  const { povId, route, editorOpen } = parseVerticalQaParams(rawSearch);
  const qc = useMemo(() => new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 60_000 } } }), [povId]);
  const baseProfile = useMemo(() => buildQaProfile(povId, { ...toVocab(SEEDS[povId].vocab), ...VERTICAL_POV_META[povId].vocabulary }), [povId]);
  return (
    <QueryClientProvider client={qc}>
      <MarketProfileProvider profile={baseProfile}>
        <VerticalQaShellInner initialPovId={povId} initialRoute={route} initialEditor={editorOpen} />
      </MarketProfileProvider>
    </QueryClientProvider>
  );
}
