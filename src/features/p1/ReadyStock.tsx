import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { Kit } from '../../../shared/kits';
import {
  readyItemLabel,
  readyProfit,
  repackQuantity,
  type ReadyBalance,
} from '../../../shared/ready-stock';
import { shiftDay } from '../../../shared/workday';
import { Button } from '../../components/Button';
import { ChoiceChips } from '../../components/ChoiceChips';
import { MoneyInput, QuantityField } from '../../components/NumericInputs';
import { Failure, useRemote } from '../operations/common';
import { civilDate, dateTime, money } from '../api';
import { useP1Save } from './useP1Save';

type Lot = ReadyBalance & {
  cost_cents: number | null;
  suggested_cents: number | null;
};
type Plan = Pick<ReadyBalance, 'id' | 'item' | 'quantity' | 'expires_on'> & {
  destination?: 'stock' | 'sampling';
  due_on: string;
};
type Product = {
  id: string;
  name: string;
  active: number;
  variants: {
    id: string;
    label: string;
    active: number;
    units_per_box: number;
  }[];
};
type Event = {
  id: string;
  kind: string;
  reason: string;
  created_at: string;
  display_name: string;
  destination?: 'stock' | 'sampling';
  gross_cents: number | null;
  external_number?: string;
  reversed: number;
  can_reverse: boolean;
  changes: { name: string; delta: number }[];
};
type View = {
  items: Lot[];
  events: Event[];
  plans: Plan[];
  divisor_bps: number;
  today: string;
  sampling_supported?: boolean;
  truncated: boolean;
  plans_truncated: boolean;
};
type Send = (payload: object) => void;
const eventNames: Record<string, string> = {
  produce: 'Produzi',
  schedule: 'Produção agendada',
  repack: 'Troca de embalagem',
  sale: 'Venda iFood',
  loss: 'Perda',
  adjustment: 'Ajuste',
  reverse: 'Estorno',
};
const choices = {
  produce: '+ Prontos',
  sale: 'Venda iFood',
  repack: 'Trocar embalagem',
  adjust: 'Perda / ajuste',
} as const;
const lotOption = (b: Lot) => ({ id: b.id, version: b.version });
const dueText = (lot: Lot, today: string) => {
  if (!lot.expires_on) return '';
  if (lot.expires_on < today) return 'Vencido';
  if (lot.expires_on === today) return 'Vence hoje';
  if (lot.expires_on === shiftDay(today, 1)) return 'Vence amanhã';
  return 'Validade ' + civilDate(lot.expires_on);
};
const sellable = (lot: Lot, today: string) =>
  !lot.expires_on || lot.expires_on >= today;

export function ReadyStock() {
  const view = useRemote<View>('p1/ready-stock');
  const save = useP1Save(view.refresh);
  const [mode, setMode] = useState<keyof typeof choices | null>(null);
  const [undo, setUndo] = useState<Event | null>(null);
  const [why, setWhy] = useState('');
  const send: Send = (payload) =>
    void save.save('p1/ready-stock', payload, 'POST', () => {
      setMode(null);
      setUndo(null);
      setWhy('');
    });
  const d = view.data;
  return (
    <>
      <h1 className="mobile-context-title">Pronta-entrega</h1>
      <Failure message={view.error || save.error} />
      {save.error && (
        <Button
          variant="ghost"
          onClick={() => {
            save.setError('');
            void view.refresh();
          }}
        >
          Atualizar saldos
        </Button>
      )}
      {save.notice && <p role="status">Movimento salvo.</p>}
      {!d && !view.error && <p role="status">Carregando saldos…</p>}
      {d && (
        <>
          <section className="panel" aria-labelledby="ready-stock-title">
            <h2 id="ready-stock-title">Doces prontos</h2>
            {d.truncated && <p>Mostrando os primeiros 300 saldos.</p>}
            {!d.items.length && <p>Nenhum doce pronto registrado.</p>}
            <ul className="ready-list">
              {d.items.map((lot) => (
                <li key={lot.id}>
                  <div>
                    <span>{lot.item.name}</span>
                    <small
                      className={
                        lot.expires_on && lot.expires_on <= shiftDay(d.today, 1)
                          ? 'ready-expiry'
                          : ''
                      }
                    >
                      {readyItemLabel(lot.item)}
                      {lot.expires_on && ' · ' + dueText(lot, d.today)}
                      {d.sampling_supported && (
                        <span className="ready-made">
                          {lot.made_on
                            ? 'Fabricação ' + civilDate(lot.made_on)
                            : 'Fabricação não informada'}
                        </span>
                      )}
                    </small>
                  </div>
                  <strong>
                    {lot.quantity}
                    {lot.item.kind === 'box' ? ' cx' : ''}
                  </strong>
                </li>
              ))}
            </ul>
            <div className="ready-actions">
              {(Object.keys(choices) as (keyof typeof choices)[]).map((key) => (
                <Button
                  key={key}
                  className={key === 'sale' ? 'ready-ifood-action' : undefined}
                  aria-label={
                    key === 'produce' ? 'Registrar doces prontos' : undefined
                  }
                  variant={
                    key === 'sale'
                      ? 'danger'
                      : key === 'produce'
                        ? 'primary'
                        : 'tonal'
                  }
                  disabled={save.busy || (key !== 'produce' && !d.items.length)}
                  onClick={() => {
                    setUndo(null);
                    setMode(key);
                  }}
                >
                  {choices[key]}
                </Button>
              ))}
            </div>
          </section>
          {mode === 'produce' && (
            <Produce
              error={save.error}
              extended={!!d.sampling_supported}
              today={d.today}
              send={send}
              busy={save.busy}
              close={() => setMode(null)}
            />
          )}
          {mode === 'sale' && (
            <Sale
              data={d}
              send={send}
              busy={save.busy}
              close={() => setMode(null)}
            />
          )}
          {(mode === 'repack' || mode === 'adjust') && (
            <ChangeLot
              key={mode}
              mode={mode}
              data={d}
              send={send}
              busy={save.busy}
              close={() => setMode(null)}
            />
          )}
          <section className="panel" aria-labelledby="ready-plans-title">
            <h2 id="ready-plans-title">Produção agendada</h2>
            {d.plans_truncated && (
              <p>Mostrando os primeiros 200 agendamentos.</p>
            )}
            {!d.plans.length && <p>Nenhuma produção agendada.</p>}
            <ul className="ready-list">
              {d.plans.map((p) => (
                <li key={p.id}>
                  <div>
                    {p.destination === 'sampling' ? 'Degustação · ' : ''}
                    {p.item.name}
                    <small>
                      {civilDate(p.due_on)} · {p.quantity} ×{' '}
                      {readyItemLabel(p.item)}
                    </small>
                  </div>
                  <Button
                    size="compact"
                    disabled={save.busy}
                    onClick={() => send({ action: 'complete', event_id: p.id })}
                  >
                    Concluir produção
                  </Button>
                </li>
              ))}
            </ul>
          </section>
          <section className="panel" aria-labelledby="ready-history-title">
            <h2 id="ready-history-title">Movimentos recentes</h2>
            {!d.events.length && <p>Nenhum movimento registrado.</p>}
            <ul className="ready-list">
              {d.events.map((e) => (
                <li key={e.id}>
                  <div>
                    <strong>
                      {e.destination === 'sampling' ? 'Degustação · ' : ''}
                      {eventNames[e.kind]}
                    </strong>
                    <small>
                      {dateTime(e.created_at)} · {e.display_name} · {e.reason}
                      {e.reversed ? ' · Estornado' : ''}
                    </small>
                    {!!e.external_number && (
                      <small>Pedido iFood nº {e.external_number}</small>
                    )}
                    {e.gross_cents !== null && (
                      <small>{money(e.gross_cents)}</small>
                    )}
                    {e.changes.map((c, i) => (
                      <small key={i}>
                        {c.delta > 0 ? '+' : ''}
                        {c.delta} × {c.name}
                      </small>
                    ))}
                  </div>
                  {e.can_reverse && (
                    <Button
                      size="compact"
                      disabled={save.busy}
                      onClick={() => {
                        setMode(null);
                        setWhy('');
                        setUndo(e);
                      }}
                    >
                      Estornar
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          </section>
          {undo && (
            <form
              className="panel data-form"
              onSubmit={(e) => {
                e.preventDefault();
                send({ action: 'reverse', event_id: undo.id, reason: why });
              }}
            >
              <h2>
                Estornar {eventNames[undo.kind]?.toLocaleLowerCase('pt-BR')}
              </h2>
              <label>
                Motivo do estorno
                <input
                  required
                  minLength={3}
                  maxLength={500}
                  value={why}
                  onChange={(e) => setWhy(e.target.value)}
                />
              </label>
              <FormActions
                label="Confirmar estorno"
                busy={save.busy}
                close={() => setUndo(null)}
              />
            </form>
          )}
        </>
      )}
    </>
  );
}

function FormActions({
  label,
  busy,
  disabled,
  close,
  sale = false,
}: {
  label: string;
  busy: boolean;
  disabled?: boolean;
  close: () => void;
  sale?: boolean;
}) {
  return (
    <div className={sale ? 'ready-sale-actions' : 'ready-actions'}>
      <Button
        type="submit"
        className={sale ? 'ready-ifood-action' : undefined}
        variant={sale ? 'danger' : 'primary'}
        disabled={disabled || busy}
        loading={busy}
      >
        {label}
      </Button>
      <Button type="button" variant="ghost" onClick={close} disabled={busy}>
        Cancelar
      </Button>
    </div>
  );
}

type PanelProps = { busy: boolean; send: Send; close: () => void };
function Produce({
  today,
  busy,
  send,
  close,
  extended,
  error,
}: PanelProps & { today: string; error: string; extended: boolean }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const sheet = dialog.current;
    const previous = document.activeElement as HTMLElement | null;
    sheet?.showModal();
    return () => {
      sheet?.close();
      previous?.focus();
    };
  }, []);
  const products = useRemote<Product[]>('products');
  const kits = useRemote<Kit[]>('p1/kits');
  const [kind, setKind] = useState('unit');
  const [variant, setVariant] = useState('');
  const [kitId, setKit] = useState('');
  const [flavors, setFlavors] = useState<
    { product_id: string; units: string }[]
  >([{ product_id: '', units: '' }]);
  const [quantity, setQuantity] = useState('');
  const [expires, setExpires] = useState('');
  const [due, setDue] = useState('');
  const [made, setMade] = useState('');
  const [destination, setDestination] = useState('stock');
  const kit = kits.data?.find((k) => k.id === kitId);
  const variants =
    products.data?.flatMap((p) =>
      p.active
        ? p.variants
            .filter((v) => v.active)
            .map((v) => ({ ...v, name: p.name }))
        : [],
    ) ?? [];
  const options = variants.filter(
    (v) => kind === 'unit' || v.units_per_box > 1,
  );
  const units = flavors.reduce((n, f) => n + Number(f.units), 0);
  const validComposition =
    kit &&
    units === kit.units_per_kit &&
    flavors.every((f) => f.product_id && Number(f.units) > 0) &&
    new Set(flavors.map((f) => f.product_id)).size === flavors.length;
  function submit(e: FormEvent) {
    e.preventDefault();
    const item =
      kind === 'kit'
        ? {
            kind,
            kit: {
              kit_id: kitId,
              quantity: 1,
              components: flavors.map((f) => ({
                ...f,
                units: Number(f.units),
              })),
            },
          }
        : { kind, variant_id: variant };
    send({
      action: 'produce',
      ...(extended ? { destination, ...(made ? { made_on: made } : {}) } : {}),
      item,
      quantity: Number(quantity),
      expires_on: expires || null,
      due_on: due || null,
    });
  }
  return (
    <dialog
      ref={dialog}
      className="help-sheet"
      aria-labelledby="ready-produce-title"
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) close();
      }}
    >
      <div className="sheet-body">
        <form className="data-form" onSubmit={submit}>
          <h2 id="ready-produce-title">Registrar doces prontos</h2>
          <Failure message={error || products.error || kits.error} />
          {kind !== 'kit' && (
            <label>
              Sabor e variante
              <select
                required
                value={variant}
                onChange={(e) => setVariant(e.target.value)}
              >
                <option value="">Selecione</option>
                {options.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.name} · {v.label}
                  </option>
                ))}
              </select>
            </label>
          )}
          <ChoiceChips
            label="Embalagem"
            value={kind}
            onChange={(k) => {
              setKind(k);
              if (
                k === 'box' &&
                !variants.some((v) => v.id === variant && v.units_per_box > 1)
              )
                setVariant('');
            }}
            options={[
              ['unit', 'Individual'],
              [
                'box',
                variants.find((v) => v.id === variant && v.units_per_box > 1)
                  ? `Caixa de ${variants.find((v) => v.id === variant)?.units_per_box}`
                  : 'Caixa vinculada',
              ],
              ['kit', 'Kit'],
            ]}
          />
          {kind === 'kit' && (
            <>
              <label>
                Kit
                <select
                  required
                  value={kitId}
                  onChange={(e) => {
                    setKit(e.target.value);
                    setFlavors([{ product_id: '', units: '' }]);
                  }}
                >
                  <option value="">Selecione</option>
                  {kits.data
                    ?.filter((k) => k.active)
                    .map((k) => (
                      <option key={k.id} value={k.id}>
                        {k.units_per_kit} doces · {k.weight_grams} g
                      </option>
                    ))}
                </select>
              </label>
              {kit && (
                <fieldset>
                  <legend>
                    Sabores do kit · {units} de {kit.units_per_kit}
                  </legend>
                  {flavors.map((f, i) => (
                    <div className="ready-kit-row" key={i}>
                      <label>
                        Sabor {i + 1}
                        <select
                          required
                          value={f.product_id}
                          onChange={(e) =>
                            setFlavors(
                              flavors.map((x, j) =>
                                j === i
                                  ? { ...x, product_id: e.target.value }
                                  : x,
                              ),
                            )
                          }
                        >
                          <option value="">Selecione</option>
                          {products.data
                            ?.filter(
                              (p) =>
                                p.active &&
                                (p.id === f.product_id ||
                                  !flavors.some((r) => r.product_id === p.id)),
                            )
                            .map((p) => (
                              <option value={p.id} key={p.id}>
                                {p.name}
                              </option>
                            ))}
                        </select>
                      </label>
                      <QuantityField
                        label={`Doces do sabor ${i + 1}`}
                        value={f.units}
                        required
                        min={1}
                        max={kit.units_per_kit}
                        onValueChange={(value) =>
                          setFlavors(
                            flavors.map((r, j) =>
                              j === i ? { ...r, units: value } : r,
                            ),
                          )
                        }
                      />
                      {flavors.length > 1 && (
                        <Button
                          type="button"
                          size="compact"
                          onClick={() =>
                            setFlavors(flavors.filter((_, j) => j !== i))
                          }
                        >
                          Remover sabor {i + 1}
                        </Button>
                      )}
                    </div>
                  ))}
                  <Button
                    type="button"
                    variant="ghost"
                    disabled={flavors.length >= kit.units_per_kit}
                    onClick={() =>
                      setFlavors([...flavors, { product_id: '', units: '' }])
                    }
                  >
                    Adicionar sabor
                  </Button>
                </fieldset>
              )}
            </>
          )}
          {extended && (
            <ChoiceChips
              label="Destino da produção"
              value={destination}
              onChange={setDestination}
              options={[
                ['stock', 'Estoque'],
                ['sampling', 'Degustação'],
              ]}
            />
          )}
          <div className="ready-kit-row">
            <QuantityField
              label="Quantidade"
              steppers={false}
              value={quantity}
              min={1}
              max={100000}
              required
              onValueChange={setQuantity}
            />
            <label>
              Validade (opcional)
              <input
                type="date"
                min={due || today}
                value={expires}
                onChange={(e) => setExpires(e.target.value)}
              />
            </label>
          </div>
          {extended && (
            <label>
              Fabricação (opcional)
              <input
                type="date"
                max={due || today}
                value={made}
                onChange={(e) => setMade(e.target.value)}
              />
            </label>
          )}
          <label>
            Agendar para (opcional)
            <input
              type="date"
              min={today}
              value={due}
              onChange={(e) => setDue(e.target.value)}
            />
          </label>
          <p>
            Os doces para pronta-entrega também entram em “Produzir hoje e
            amanhã” quando agendados.
          </p>
          <FormActions
            label={due ? 'Agendar produção' : 'Registrar produção'}
            busy={busy}
            close={close}
            disabled={
              !quantity || (kind === 'kit' ? !validComposition : !variant)
            }
          />
        </form>
      </div>
    </dialog>
  );
}

function Sale({ data, busy, send, close }: PanelProps & { data: View }) {
  const [qty, setQty] = useState<Record<string, number>>({});
  const [salePrice, setPrice] = useState<number | null | undefined>(undefined);
  const [number, setNumber] = useState('');
  const available = data.items.filter((b) => sellable(b, data.today));
  const selected = available.filter((b) => qty[b.id] > 0);
  const suggested =
    selected.length && selected.every((b) => b.suggested_cents !== null)
      ? selected.reduce((n, b) => n + b.suggested_cents! * qty[b.id], 0)
      : null;
  const value = salePrice === undefined ? suggested : salePrice;
  const cost =
    selected.length && selected.every((b) => b.cost_cents !== null)
      ? selected.reduce((n, b) => n + b.cost_cents! * qty[b.id], 0)
      : null;
  const result =
    value !== null ? readyProfit(value, data.divisor_bps, cost) : null;
  return (
    <form
      className="panel data-form"
      onSubmit={(e) => {
        e.preventDefault();
        if (value && selected.length)
          send({
            action: 'sale',
            lines: selected.map((b) => ({
              ...lotOption(b),
              quantity: qty[b.id],
            })),
            gross_cents: value,
            external_number: number,
          });
      }}
    >
      <h2>Venda iFood</h2>
      <p>Lançamento manual. O app não se conecta ao iFood.</p>
      <fieldset>
        <legend>Do estoque</legend>
        {!available.length && <p>Nenhum saldo válido para vender.</p>}
        <ul className="ready-list">
          {available.map((b) => {
            const label =
              b.item.name +
              ' · ' +
              readyItemLabel(b.item) +
              (b.expires_on ? ' · ' + civilDate(b.expires_on) : '');
            return (
              <li key={b.id}>
                <div>
                  {b.item.name}
                  <small>
                    {readyItemLabel(b.item)}
                    {b.expires_on && ' · ' + civilDate(b.expires_on)}
                  </small>
                </div>
                <div className="ready-stepper">
                  <Button
                    type="button"
                    size="compact"
                    aria-label={'Diminuir ' + label}
                    disabled={!qty[b.id]}
                    onClick={() => setQty({ ...qty, [b.id]: qty[b.id] - 1 })}
                  >
                    −
                  </Button>
                  <span>{qty[b.id] ?? 0}</span>
                  <Button
                    type="button"
                    size="compact"
                    aria-label={'Aumentar ' + label}
                    disabled={
                      (qty[b.id] ?? 0) >= Math.min(100000, b.quantity) ||
                      (selected.length >= 50 && !qty[b.id])
                    }
                    onClick={() =>
                      setQty({ ...qty, [b.id]: (qty[b.id] ?? 0) + 1 })
                    }
                  >
                    +
                  </Button>
                </div>
              </li>
            );
          })}
        </ul>
      </fieldset>
      <label>
        Valor do pedido no iFood (R$)
        <MoneyInput value={value} onValueChange={setPrice} required />
      </label>
      {suggested !== null && (
        <p className="recipe-unmeasured-notice">
          Sugerido pelo divisor: {money(suggested)}. Ajuste se o cardápio do
          iFood tiver outro valor.
        </p>
      )}
      <label>
        Nº do pedido no iFood (opcional)
        <input
          value={number}
          maxLength={80}
          onChange={(e) => setNumber(e.target.value)}
        />
      </label>
      <dl className="ready-figures recipe-unmeasured-notice">
        <div>
          <dt>Valor no iFood</dt>
          <dd>{value === null ? '—' : money(value)}</dd>
        </div>
        <div>
          <dt>
            Comissão e taxas (
            {((10000 - data.divisor_bps) / 100).toLocaleString('pt-BR')}%)
          </dt>
          <dd>{result ? money(-result.commission_cents) : '—'}</dd>
        </div>
        <div>
          <dt>Custo (fichas + embalagens)</dt>
          <dd>{cost === null ? 'Custo pendente' : money(-cost)}</dd>
        </div>
        <div>
          <dt>Lucro estimado</dt>
          <dd>
            {result?.profit_cents == null ? '—' : money(result.profit_cents)}
          </dd>
        </div>
      </dl>
      <FormActions
        label="Registrar venda e baixar estoque"
        sale
        busy={busy}
        close={close}
        disabled={
          !value ||
          value > 1000000000 ||
          !selected.length ||
          selected.some((b) => qty[b.id] > b.quantity)
        }
      />
    </form>
  );
}

function ChangeLot({
  mode,
  data,
  busy,
  send,
  close,
}: PanelProps & { mode: 'repack' | 'adjust'; data: View }) {
  const [id, setId] = useState('');
  const [qty, setQty] = useState('');
  const [type, setType] = useState('loss');
  const [reason, setReason] = useState('');
  const options = data.items.filter(
    (b) =>
      mode === 'adjust' ||
      (sellable(b, data.today) &&
        b.item.kind !== 'kit' &&
        b.item.box_units > 1),
  );
  const current = options.find((b) => b.id === id);
  let repacked: number | null = null;
  if (current && mode === 'repack' && Number(qty) > 0) {
    try {
      repacked = repackQuantity(
        current.item.units_per_item,
        current.item.kind === 'box' ? 1 : current.item.box_units,
        Number(qty),
      );
    } catch {
      /* A mensagem abaixo explica a quantidade incompleta. */
    }
  }
  const valid =
    current &&
    Number(qty) > 0 &&
    (type === 'entry' || Number(qty) <= current.quantity) &&
    (mode === 'repack' ? repacked !== null : reason.trim().length >= 3);
  return (
    <form
      className="panel data-form"
      onSubmit={(e) => {
        e.preventDefault();
        if (!valid) return;
        if (mode === 'repack')
          send({
            action: 'repack',
            lot: lotOption(current),
            quantity: Number(qty),
          });
        else
          send({
            action: type === 'loss' ? 'loss' : 'adjustment',
            lot: lotOption(current),
            delta: Number(qty) * (type === 'entry' ? 1 : -1),
            reason,
          });
      }}
    >
      <h2>{choices[mode]}</h2>
      <label>
        Saldo de origem
        <select required value={id} onChange={(e) => setId(e.target.value)}>
          <option value="">Selecione</option>
          {options.map((b) => (
            <option key={b.id} value={b.id}>
              {b.item.name} · {readyItemLabel(b.item)} · {b.quantity} em estoque
              {b.expires_on && ' · ' + dueText(b, data.today)}
            </option>
          ))}
        </select>
      </label>
      {mode === 'adjust' && (
        <ChoiceChips
          label="Movimento"
          value={type}
          onChange={setType}
          options={[
            ['loss', 'Perda'],
            ['entry', 'Ajuste de entrada'],
            ['out', 'Ajuste de saída'],
          ]}
        />
      )}
      <QuantityField
        label="Quantidade"
        min={1}
        max={100000}
        value={qty}
        required
        onValueChange={setQty}
      />
      {mode === 'repack' ? (
        current &&
        Number(qty) > 0 && (
          <p>
            {repacked === null
              ? 'Informe uma quantidade que complete a embalagem de destino.'
              : `Destino: ${repacked} ${current.item.kind === 'box' ? 'individuais' : 'caixa(s) de ' + current.item.box_units}. A validade será mantida.`}
          </p>
        )
      ) : (
        <label>
          Motivo
          <input
            required
            minLength={3}
            maxLength={500}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
        </label>
      )}
      <FormActions
        label={mode === 'repack' ? 'Confirmar troca' : 'Registrar movimento'}
        busy={busy}
        close={close}
        disabled={!valid}
      />
    </form>
  );
}
