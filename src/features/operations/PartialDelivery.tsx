import { useEffect, useRef, useState } from 'react';
import {
  calculatePartial,
  describePartial,
  partialAllowed,
  type PartialLine,
  type PartialDeliverySummary,
  type ShippedLine,
} from '../../../shared/partial-delivery';
import { Button } from '../../components/Button';
import { ChoiceChips } from '../../components/ChoiceChips';
import { api, money } from '../api';
import { Failure, useRemote, type OperationalOrder } from './common';

export function PartialBadge({
  value,
}: {
  value?: string | PartialDeliverySummary | null;
}) {
  const d = describePartial(value);
  return d ? (
    <p className="partial-badge">
      <span className="status-tag">Parcial</span> {d.ordered} pedidos ·{' '}
      {d.delivered} entregues · cobrados {d.charged}
    </p>
  ) : null;
}
type Saved = (result: {
  id: string;
  version: number;
  event_id: string;
  undo_seconds: number;
}) => void;
export function PartialDeliveryButton({
  order,
  disabled,
  onSaved,
}: {
  order: string;
  disabled?: boolean;
  onSaved: Saved;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button
        variant="tonal"
        className="partial-open"
        disabled={disabled}
        onClick={() => setOpen(true)}
      >
        Entrega parcial
      </Button>
      {open && (
        <PartialSheet
          order={order}
          onClose={() => setOpen(false)}
          onSaved={(r) => {
            setOpen(false);
            onSaved(r);
          }}
        />
      )}
    </>
  );
}
function PartialSheet({
  order,
  onClose,
  onSaved,
}: {
  order: string;
  onClose: () => void;
  onSaved: Saved;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const view = useRemote<OperationalOrder>('orders/' + order);
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    const sheet = dialog.current,
      previous = document.activeElement as HTMLElement | null;
    sheet?.showModal();
    return () => {
      sheet?.close();
      previous?.focus();
    };
  }, []);
  return (
    <dialog
      ref={dialog}
      className="help-sheet"
      aria-label="Quanto o cliente ficou"
      onCancel={(event) => {
        event.preventDefault();
        if (!saving) onClose();
      }}
    >
      <div className="sheet-body">
        <h2>Quanto o cliente ficou</h2>
        <Failure message={view.error} />
        {view.data ? (
          partialAllowed(view.data) ? (
            <PartialForm
              key={view.data.version}
              order={view.data}
              saving={saving}
              setSaving={setSaving}
              onClose={onClose}
              onSaved={onSaved}
            />
          ) : (
            <>
              <p>Atualize o pedido antes de registrar a entrega parcial.</p>
              <Button onClick={onClose}>Fechar</Button>
            </>
          )
        ) : (
          <>
            <p>
              {view.error
                ? 'Confira o pedido antes de continuar.'
                : 'Carregando pedido…'}
            </p>
            <Button onClick={onClose}>Fechar</Button>
          </>
        )}
      </div>
    </dialog>
  );
}
const destinations = [
  ['stock', 'Estoque'],
  ['loss', 'Perda'],
  ['sampling', 'Degustação'],
] as const;
type Destination = (typeof destinations)[number][0];
function PartialForm({
  order,
  saving,
  setSaving,
  onClose,
  onSaved,
}: {
  order: OperationalOrder;
  saving: boolean;
  setSaving: (value: boolean) => void;
  onClose: () => void;
  onSaved: Saved;
}) {
  const items = order.items.filter((i): i is typeof i & ShippedLine => !!i.id);
  const [lines, setLines] = useState<PartialLine[]>(() =>
    items.map((i) => ({
      id: i.id,
      delivered: i.quantity,
      stock: 0,
      loss: 0,
      sampling: 0,
    })),
  );
  const [splits, setSplits] = useState<string[]>([]);
  const [error, setError] = useState('');
  const pending = useRef(false);
  const request = useRef({ signature: '', key: crypto.randomUUID() });
  const shipped = items.reduce((n, i) => n + i.quantity * i.units_per_box, 0);
  const delivered = items.reduce(
    (n, i, index) => n + i.units_per_box * lines[index].delivered,
    0,
  );
  const returned = shipped - delivered;
  let summary: ReturnType<typeof calculatePartial> | null = null;
  try {
    summary = calculatePartial(items, lines, order.exchange_units ?? 0);
  } catch {
    /* linha de conferência antes de salvar */
  }
  function update(index: number, patch: Partial<PartialLine>) {
    setLines(lines.map((r, i) => (i === index ? { ...r, ...patch } : r)));
  }
  const name = (item: (typeof items)[number]) => item.product_name ?? 'Item';
  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (pending.current || !summary || !returned || !delivered) return;
    pending.current = true;
    setSaving(true);
    setError('');
    const body = {
      version: order.version,
      to: order.delivery_type === 'pickup' ? 'picked_up' : 'delivered',
      partial: lines,
    };
    if (request.current.signature !== JSON.stringify(body))
      request.current = {
        signature: JSON.stringify(body),
        key: crypto.randomUUID(),
      };
    try {
      const result = await api<{ event_id: string; undo_seconds: number }>(
        `orders/${order.id}/status`,
        'POST',
        body,
        request.current.key,
      );
      onSaved({ ...result, id: order.id, version: order.version + 1 });
    } catch (e) {
      setError((e as Error).message);
    } finally {
      pending.current = false;
      setSaving(false);
    }
  }
  return (
    <form className="data-form" onSubmit={(e) => void submit(e)}>
      <Failure message={error} />
      <ul className="ready-list">
        {items.map((item, index) => (
          <li key={item.id}>
            <div>
              {name(item)}
              <small>
                Pedido: {item.quantity}
                {item.units_per_box > 1 ? ` × ${item.units_per_box} doces` : ''}
                {item.variant_label ? ` · ${item.variant_label}` : ''}
              </small>
            </div>
            <div className="ready-stepper">
              <Button
                size="compact"
                type="button"
                aria-label={'Diminuir ' + name(item)}
                disabled={saving || lines[index].delivered === 0}
                onClick={() =>
                  update(index, {
                    delivered: lines[index].delivered - 1,
                    stock: item.quantity - lines[index].delivered + 1,
                    loss: 0,
                    sampling: 0,
                  })
                }
              >
                −
              </Button>
              <span>{lines[index].delivered}</span>
              <Button
                size="compact"
                type="button"
                aria-label={'Aumentar ' + name(item)}
                disabled={saving || lines[index].delivered === item.quantity}
                onClick={() =>
                  update(index, {
                    delivered: lines[index].delivered + 1,
                    stock: item.quantity - lines[index].delivered - 1,
                    loss: 0,
                    sampling: 0,
                  })
                }
              >
                +
              </Button>
            </div>
          </li>
        ))}
      </ul>
      {!!returned && (
        <section className="partial-returns">
          <h3>Os {returned} que voltaram</h3>
          {items.map((item, i) => {
            const line = lines[i],
              quantity = item.quantity - line.delivered;
            if (!quantity) return null;
            const split = splits.includes(item.id);
            const select = (dest: Destination) =>
              update(i, { stock: 0, loss: 0, sampling: 0, [dest]: quantity });
            return (
              <fieldset key={item.id}>
                <legend>
                  {name(item)} · {quantity}
                  {item.units_per_box > 1
                    ? quantity === 1
                      ? ' embalagem'
                      : ' embalagens'
                    : ' un.'}
                </legend>
                {split ? (
                  <div className="partial-splits">
                    {destinations.map(([key, label]) => (
                      <label key={key}>
                        {label}
                        <input
                          type="number"
                          inputMode="numeric"
                          min={0}
                          max={quantity}
                          required
                          value={line[key]}
                          disabled={saving}
                          onChange={(e) =>
                            update(i, { [key]: e.target.valueAsNumber || 0 })
                          }
                        />
                      </label>
                    ))}
                    <small>
                      {line.stock + line.loss + line.sampling} de {quantity} com
                      destino
                    </small>
                  </div>
                ) : (
                  <ChoiceChips
                    label="Destino"
                    value={
                      destinations.find(
                        ([key]) => line[key] === quantity,
                      )?.[0] ?? ''
                    }
                    options={destinations}
                    onChange={(value) => select(value as Destination)}
                  />
                )}
                {quantity > 1 && !split && (
                  <Button
                    variant="ghost"
                    type="button"
                    size="compact"
                    onClick={() => setSplits([...splits, item.id])}
                  >
                    Dividir destinos
                  </Button>
                )}
              </fieldset>
            );
          })}
          <p>O estoque recebe os doces na embalagem em que saíram.</p>
        </section>
      )}
      {!delivered && (
        <p role="alert">Se o cliente não ficou com nada, cancele o pedido.</p>
      )}
      {!!delivered && !!returned && !summary && (
        <p role="alert">Divida todas as sobras entre os destinos.</p>
      )}
      <dl className="ready-figures recipe-unmeasured-notice">
        <div>
          <dt>Pedido</dt>
          <dd>
            {shipped} doces · {money(order.total_cents)}
          </dd>
        </div>
        <div>
          <dt>Não ficaram</dt>
          <dd>
            − {returned}
            {summary && ` · ${money(summary.total - order.total_cents)}`}
          </dd>
        </div>
        {summary && summary.exchangeUnits > 0 && (
          <div>
            <dt>Troca de doces</dt>
            <dd>{summary.exchangeUnits} repostos</dd>
          </div>
        )}
        <div>
          <dt>Cobrar</dt>
          <dd>
            {summary
              ? `${summary.charged} doces · ${money(summary.total)}`
              : '—'}
          </dd>
        </div>
      </dl>
      <Button
        type="submit"
        variant="primary"
        loading={saving}
        disabled={saving || !returned || !delivered || !summary}
      >
        Confirmar entrega parcial
      </Button>
      <Button type="button" variant="ghost" disabled={saving} onClick={onClose}>
        Cancelar
      </Button>
    </form>
  );
}
