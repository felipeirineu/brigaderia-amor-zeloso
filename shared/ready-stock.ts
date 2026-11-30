import { isIfoodDivisorBps } from './ifood-price';

export interface ReadyItem {
  kind: 'unit' | 'box' | 'kit';
  name: string;
  label: string;
  variant_id: string | null;
  kit_id: string | null;
  weight_grams: number;
  units_per_item: number;
  box_units: number;
  list_price_cents: number;
  packaging_supply_id: string | null;
  mixed?: boolean;
  flavors: {
    product_id: string | null;
    variant_id?: string;
    name: string;
    units: number;
  }[];
}
export interface ReadyBalance {
  id: string;
  item: ReadyItem;
  expires_on: string | null;
  made_on?: string | null;
  quantity: number;
  version: number;
}
export interface ReadyReport {
  orders: number;
  units: number;
  gross_cents: number;
  commission_cents: number;
  profit_cents: number | null;
  loss_units: number;
}
export function readyBalance(quantity: number, delta: number) {
  const next = quantity + delta;
  if (!Number.isSafeInteger(next) || next < 0 || next > 1000000)
    throw Error('Saldo insuficiente ou acima do limite.');
  return next;
}
export function repackQuantity(
  fromUnits: number,
  toUnits: number,
  quantity: number,
) {
  const units = fromUnits * quantity;
  if (
    !Number.isSafeInteger(units) ||
    units <= 0 ||
    toUnits <= 0 ||
    units % toUnits
  )
    throw Error('Informe uma quantidade que complete a embalagem de destino.');
  return units / toUnits;
}
export function readyProfit(
  gross: number,
  divisorBps: number,
  cost: number | null,
) {
  if (
    !Number.isSafeInteger(gross) ||
    gross < 0 ||
    !isIfoodDivisorBps(divisorBps)
  )
    throw Error('Valor ou divisor inválido.');
  const commission = Number(
    (BigInt(gross) * BigInt(10000 - divisorBps) + 5000n) / 10000n,
  );
  return {
    commission_cents: commission,
    profit_cents: cost === null ? null : gross - commission - cost,
  };
}
export function readyItemLabel(item: ReadyItem) {
  if (item.kind === 'unit') return `Individual · ${item.weight_grams} g`;
  if (item.kind === 'box') return `Caixa de ${item.box_units} · ${item.label}`;
  return `${item.units_per_item} doces · ${item.flavors.map((f) => `${f.units} ${f.name}`).join(' + ')}`;
}
