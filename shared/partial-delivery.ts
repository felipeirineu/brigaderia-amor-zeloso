import { calculateExchange } from './order-exchange';

export type PartialLine = {
  id: string;
  delivered: number;
  stock: number;
  loss: number;
  sampling: number;
};
export type ShippedLine = {
  id: string;
  quantity: number;
  units_per_box: number;
  unit_price_cents: number;
  kit_id?: string | null;
};
export interface PartialDeliverySummary {
  id: string;
  ordered: number;
  delivered: number;
  charged: number;
  items: Record<string, PartialLine>;
  prior: {
    total_cents: number;
    exchange_units: number;
    exchange_discount_cents: number;
  };
}
export function describePartial(
  value: PartialDeliverySummary | string | null | undefined,
) {
  if (!value) return null;
  return typeof value === 'string'
    ? (JSON.parse(value) as PartialDeliverySummary)
    : value;
}
export function calculatePartial(
  items: ShippedLine[],
  input: PartialLine[],
  collected: number,
) {
  const byId = new Map(input.map((r) => [r.id, r]));
  if (
    !items.length ||
    byId.size !== input.length ||
    items.length !== input.length
  )
    throw Error('Confira todos os itens do pedido.');
  let ordered = 0,
    delivered = 0,
    gross = 0,
    originalGross = 0;
  const eligible = [];
  for (const item of items) {
    const line = byId.get(item.id);
    if (
      !line ||
      ![line.delivered, line.stock, line.loss, line.sampling].every(
        (n) => Number.isInteger(n) && n >= 0,
      ) ||
      line.delivered + line.stock + line.loss + line.sampling !== item.quantity
    )
      throw Error('Divida todas as sobras entre estoque, perda e degustação.');
    const units = line.delivered * item.units_per_box;
    ordered += item.quantity * item.units_per_box;
    delivered += units;
    gross += line.delivered * item.unit_price_cents;
    originalGross += item.quantity * item.unit_price_cents;
    if (!item.kit_id && units)
      eligible.push({
        id: item.id,
        units,
        cents: line.delivered * item.unit_price_cents,
      });
  }
  const exchangeUnits = Math.min(
    collected,
    eligible.reduce((sum, i) => sum + i.units, 0),
  );
  const discount = calculateExchange(eligible, exchangeUnits).discount;
  return {
    ordered,
    delivered,
    charged: delivered - exchangeUnits,
    gross,
    originalGross,
    discount,
    exchangeUnits,
    total: gross - discount,
  };
}

export const partialAllowed = (order: {
  status: string;
  delivery_type: string;
}) =>
  (order.status === 'out_for_delivery' && order.delivery_type === 'delivery') ||
  (order.status === 'ready' && order.delivery_type === 'pickup');
