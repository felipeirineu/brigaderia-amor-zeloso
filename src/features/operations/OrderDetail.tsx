import { PartialBadge, PartialDeliveryButton } from './PartialDelivery';
import { partialAllowed } from '../../../shared/partial-delivery';
import { describePartial } from '../../../shared/partial-delivery';
import { exchangePreview } from '../../../shared/order-exchange';
import {
  ExchangeBadge,
  ExchangeEditor,
  ExchangeSummary,
} from '../../components/OrderExchange';
import { courierChoices, type Courier } from '../../../shared/courier';
import {
  dueDayLabel,
  termsModeLabel,
  type Terms,
} from '../../../shared/finance';
import { WhatsAppLink } from '../../components/TestEnvironment';
import { useConfirm, usePrompt } from '../../components/confirm-context';
import { AvatarChip } from '../../components/AvatarChip';
import { SkeletonList } from '../../components/Skeleton';
import { occasionLabel } from '../../../shared/customer-order';
import { OrderCost } from '../p1/OrderCost';
import { DisclosureSummary } from '../../components/DisclosureSummary';
import { Button } from '../../components/Button';
import { Transport } from '../field/Transport';
import { DeliveryActions } from '../field/DeliveryActions';
import { TravelSheet } from '../field/TravelSheet';
import {
  StaffIdentity,
  CourierAvatars,
  useCourierLabels,
  useField,
} from '../field/FieldContext';
import { MoneyField } from '../../components/NumericInputs';
import { useEffect, useRef, useState } from 'react';
import { useParams } from 'react-router-dom';
import { ArrowLeft, MessageCircle, ChevronRight, Undo2 } from 'lucide-react';
import { api, dateTime, money, parsePrice } from '../api';
import { HelpTip } from '../../components/HelpTip';
import {
  UNDO_SECONDS,
  nextStatuses,
  statusLabels,
  type Status,
  type MessageKind,
} from '../../../shared/order-state';
import {
  useRemote,
  Failure,
  MapLink,
  nextLabel,
  type OperationalOrder,
} from './common';
export function OrderDetail({
  financial = false,
  mobile = false,
  p1 = false,
  onChanged,
  sharedDelivery = false,
  orderExchange = false,
  partialDelivery = false,
}: {
  financial?: boolean;
  mobile?: boolean;
  p1?: boolean;
  onChanged?: () => Promise<void>;
  sharedDelivery?: boolean;
  orderExchange?: boolean;
  partialDelivery?: boolean;
}) {
  const askConfirmation = useConfirm();
  const askPrompt = usePrompt();

  const courierLabels = useCourierLabels(),
    field = useField(),
    [trip, setTrip] = useState(false);
  const { id } = useParams();
  const view = useRemote<OperationalOrder & { terms?: Terms }>(`orders/${id}`);
  const history = useRemote<
    {
      id: string;
      from_status: Status;
      to_status: Status;
      reason: string;
      user_id: string;
      created_at: number;
      undo_of: string | null;
    }[]
  >(`orders/${id}/history`);
  const [error, setError] = useState(''),
    [busy, setBusy] = useState(false),
    [notice, setNotice] = useState(''),
    [undo, setUndo] = useState<string | null>(null),
    [kind, setKind] = useState<MessageKind>('confirmation'),
    [message, setMessage] = useState(''),
    [phone, setPhone] = useState('');
  const key = useRef(crypto.randomUUID());
  const [delivery, setDelivery] = useState<{
    delivery_type: 'delivery' | 'pickup';
    delivery_address: string;
    courier: Courier;
    courier_name: string;
    price: string;
  } | null>(null);
  useEffect(() => {
    if (!undo) return;
    const timer = setTimeout(() => setUndo(null), UNDO_SECONDS * 1000);
    return () => clearTimeout(timer);
  }, [undo]);
  async function act(fn: () => Promise<unknown>) {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await fn();
      key.current = crypto.randomUUID();
      await view.refresh();
      await history.refresh();
      await onChanged?.();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function advance(to: Status, reason = '') {
    if (!view.data) return;
    await act(async () => {
      const result = await api<{ event_id: string; undo_seconds: number }>(
        `orders/${id}/status`,
        'POST',
        { version: view.data!.version, to, reason },
        key.current,
      );
      setNotice(`Status atualizado: ${statusLabels[to]}.`);
      if (result.undo_seconds) setUndo(result.event_id);
      if (to === 'delivered' && field) setTrip(true);
    });
  }
  useEffect(() => {
    if (view.data && window.location.hash === '#whatsapp')
      document.getElementById('whatsapp')?.scrollIntoView();
  }, [view.data]);
  const order = view.data;
  const next = order
    ? nextStatuses(order.status, order.delivery_type).find(
        (s) =>
          s !== 'cancelled' && s !== 'awaiting_confirmation' && s !== 'draft',
      )
    : undefined;
  const final =
    order && ['delivered', 'picked_up', 'cancelled'].includes(order.status);
  return (
    <>
      <Button to="/gestao/pedidos" variant="ghost">
        <ArrowLeft size={20} aria-hidden="true" />
        {onChanged ? 'Voltar para Pedidos' : 'Pedidos'}
      </Button>
      <Failure message={error || view.error || history.error} />
      {order ? (
        <>
          <h1>{order.customer_name}</h1>
          {/* Prévia aprovada em 22/11: data, valor e pagamento no topo; ações
              iguais às do Hoje; deslocamento recolhido. */}
          <p className="order-meta">
            {dateTime(order.due_at)} · {money(order.total_cents)}
            {financial &&
              order.terms &&
              order.terms.mode !== 'unset' &&
              ' · ' +
                termsModeLabel(order.terms) +
                (order.terms.due_day_of_month != null
                  ? ' (vence no ' +
                    dueDayLabel(order.terms.due_day_of_month) +
                    ')'
                  : '')}
          </p>
          <PartialBadge value={order.partial_delivery} />
          {!order.partial_delivery && <ExchangeBadge order={order} />}
          {orderExchange && !final && (
            <ExchangeAdjustment
              key={order.id + ':' + order.version}
              order={order}
              onSaved={async () => {
                await view.refresh();
                await onChanged?.();
              }}
            />
          )}
          <p className={`status-tag status-${order.status}`}>
            {statusLabels[order.status]} <HelpTip topic="status" />
          </p>
          {occasionLabel(order.occasion) && (
            <p>Ocasião: {occasionLabel(order.occasion)}</p>
          )}
          {field && (
            <>
              {order.delivery_type === 'delivery' && (
                <DeliveryActions order={order} />
              )}
              <details className="order-travel">
                <DisclosureSummary>Deslocamento</DisclosureSummary>
                <Transport order={order} compact />
                <Button onClick={() => setTrip(true)}>
                  Registrar valor pago
                </Button>
              </details>
              {trip && (
                <TravelSheet
                  orders={[order]}
                  onClose={() => setTrip(false)}
                  onSaved={() => setNotice('Despesa registrada.')}
                />
              )}
            </>
          )}
          {mobile &&
            ['draft', 'awaiting_confirmation'].includes(view.data!.status) && (
              <Button
                className="button"
                to={`/gestao/pedidos/${id}/editar-simples`}
                variant="ghost"
              >
                Ajustar pedido
              </Button>
            )}
          <p role="status">{notice}</p>
          {financial && (
            <Button
              className="button"
              to={`/gestao/financeiro/${order.customer_id}?order=${order.id}`}
              variant="ghost"
            >
              Conta, condição e recebimentos
            </Button>
          )}
          {undo && (
            <Button
              disabled={busy}
              onClick={() =>
                void act(async () => {
                  await api(
                    `orders/${id}/undo`,
                    'POST',
                    { version: order.version, event_id: undo },
                    key.current,
                  );
                  setUndo(null);
                  setNotice('Entrega desfeita; o histórico foi preservado.');
                })
              }
              loading={busy}
            >
              <Undo2 size={20} aria-hidden="true" /> Desfazer entrega
            </Button>
          )}
          {order.notes && (
            <section className="panel">
              <h2>Observações</h2>
              <p>{order.notes}</p>
            </section>
          )}
          <section className="panel order-detail-items">
            <h2>
              Itens <HelpTip topic="composition" />
            </h2>
            <ul>
              {order.items.map((i, index) => (
                <li key={i.id ?? `${i.variant_id}:${index}`}>
                  {order.partial_delivery && i.id && (
                    <small className="partial-item-count">
                      {describePartial(order.partial_delivery)?.items[i.id]
                        ?.delivered ?? 0}{' '}
                      de {i.quantity}{' '}
                      {i.units_per_box > 1 ? 'embalagens' : 'doces'} entregues
                    </small>
                  )}
                  {i.components?.length ? (
                    <>
                      {i.quantity}{' '}
                      {i.quantity === 1 ? 'Caixa Mista' : 'Caixas Mistas'} ·{' '}
                      {i.components
                        .map(
                          (c) =>
                            `${c.units} ${c.product_name}${c.variant_label ? ' — ' + c.variant_label : ''}`,
                        )
                        .join(' + ')}
                    </>
                  ) : (
                    <>
                      {i.quantity}{' '}
                      {i.quantity === 1 ? 'embalagem' : 'embalagens'} ·{' '}
                      {i.product_name} — {i.variant_label}
                    </>
                  )}{' '}
                  · {i.quantity * i.units_per_box} unidades ·{' '}
                  {money(i.unit_price_cents)} por embalagem
                </li>
              ))}
            </ul>
          </section>
          {p1 && <OrderCost id={order.id} version={order.version} />}
          <section className="panel">
            <h2>
              Entrega / retirada <HelpTip topic="courier" />
            </h2>
            {delivery ? (
              <form
                className="data-form"
                onSubmit={(e) => {
                  e.preventDefault();
                  void act(async () => {
                    await api(`orders/${id}/delivery`, 'PUT', {
                      version: order.version,
                      delivery_type: delivery.delivery_type,
                      delivery_address: delivery.delivery_address,
                      courier: delivery.courier,
                      courier_name: delivery.courier_name,
                      courier_fee_cents: parsePrice(delivery.price),
                    });
                    setDelivery(null);
                    setNotice(
                      'Entrega atualizada. Nenhuma despesa foi criada.',
                    );
                  });
                }}
              >
                <div
                  className="chips"
                  role="group"
                  aria-label="Entrega ou retirada"
                >
                  {(['delivery', 'pickup'] as const).map((v) => (
                    <Button
                      type="button"
                      key={v}
                      aria-pressed={delivery.delivery_type === v}
                      onClick={() =>
                        setDelivery({ ...delivery, delivery_type: v })
                      }
                    >
                      {v === 'delivery' ? 'Entrega' : 'Retirada'}
                    </Button>
                  ))}
                </div>
                <label>
                  Endereço e referência
                  <textarea
                    value={delivery.delivery_address}
                    onChange={(e) =>
                      setDelivery({
                        ...delivery,
                        delivery_address: e.target.value,
                      })
                    }
                  />
                </label>
                <div className="chips" role="group" aria-label="Entregador">
                  {courierChoices(sharedDelivery).map((v) => (
                    <AvatarChip
                      type="button"
                      key={v}
                      aria-pressed={delivery.courier === v}
                      onClick={() => setDelivery({ ...delivery, courier: v })}
                      avatar={
                        v === 'owner' || v === 'partner' || v === 'both' ? (
                          <CourierAvatars courier={v} />
                        ) : v === 'courier' ? (
                          <span className="courier-initials" aria-hidden="true">
                            M
                          </span>
                        ) : undefined
                      }
                    >
                      {courierLabels[v]}
                    </AvatarChip>
                  ))}
                </div>
                {delivery.courier === 'courier' && (
                  <>
                    <label>
                      Nome do motoboy
                      <input
                        required
                        value={delivery.courier_name}
                        onChange={(e) =>
                          setDelivery({
                            ...delivery,
                            courier_name: e.target.value,
                          })
                        }
                      />
                    </label>
                    <MoneyField
                      label="Taxa do motoboy (R$)"
                      required
                      value={delivery.price}
                      onValueChange={(value) =>
                        setDelivery({ ...delivery, price: value })
                      }
                    />
                    <p>
                      Registrar taxa não cria gasto nem muda o total do pedido.
                    </p>
                  </>
                )}
                <div className="actions">
                  <Button disabled={busy} variant="primary" loading={busy}>
                    Salvar entrega
                  </Button>
                  <Button type="button" onClick={() => setDelivery(null)}>
                    Voltar sem salvar
                  </Button>
                </div>
              </form>
            ) : (
              <>
                <p>
                  {order.delivery_type === 'pickup'
                    ? 'Retirada combinada'
                    : order.delivery_address || 'Endereço não informado'}
                </p>
                <p>
                  Entregador:{' '}
                  {order.courier === 'courier'
                    ? order.courier_name || courierLabels.courier
                    : courierLabels[order.courier]}{' '}
                  {order.courier === 'both' && (
                    <CourierAvatars courier="both" />
                  )}{' '}
                  · taxa registrada {money(order.courier_fee_cents)}
                </p>
                <div className="actions">
                  {order.delivery_type === 'delivery' && (
                    <MapLink order={order} />
                  )}
                  <Button
                    disabled={!!final}
                    onClick={() =>
                      setDelivery({
                        delivery_type: order.delivery_type,
                        delivery_address: order.delivery_address,
                        courier: order.courier,
                        courier_name: order.courier_name,
                        price: (order.courier_fee_cents / 100)
                          .toFixed(2)
                          .replace('.', ','),
                      })
                    }
                  >
                    Editar entrega
                  </Button>
                </div>
              </>
            )}
          </section>
          <section className="panel" id="whatsapp">
            <h2>
              WhatsApp assistido <HelpTip topic="whatsapp" />
            </h2>
            <label>
              Mensagem
              <select
                value={kind}
                onChange={(e) => {
                  setKind(e.target.value as MessageKind);
                  setMessage('');
                  setPhone('');
                }}
              >
                <option value="confirmation">Confirmação</option>
                <option value="on_the_way">A caminho</option>
                <option value="arriving">Chegando</option>
                <option value="delivered">Entregue</option>
                <option value="pickup">Pronto para retirada</option>
                <option value="after_sale">Pós-venda</option>
              </select>
            </label>
            <Button
              disabled={busy}
              onClick={() =>
                void act(async () => {
                  const preview = await api<{ message: string; phone: string }>(
                    `orders/${id}/message`,
                    'POST',
                    { kind },
                  );
                  setMessage(preview.message);
                  setPhone(preview.phone);
                })
              }
              loading={busy}
            >
              Preparar mensagem
            </Button>
            {message && (
              <>
                <label>
                  Confira e edite antes de abrir
                  <textarea
                    value={message}
                    onChange={(e) => setMessage(e.target.value)}
                  />
                </label>
                {message.trim() && !/[{}]/.test(message) && (
                  <WhatsAppLink
                    className="button"
                    href={`https://wa.me/${phone.replace(/^\+/, '')}?text=${encodeURIComponent(message)}`}
                  >
                    <MessageCircle size={20} aria-hidden="true" /> Abrir
                    WhatsApp para conferir e enviar
                  </WhatsAppLink>
                )}
                <p>O aplicativo não envia mensagens sozinho.</p>
                <Button
                  disabled={busy}
                  onClick={() =>
                    void act(async () => {
                      await api(
                        `orders/${id}/contact`,
                        'POST',
                        { kind },
                        key.current,
                      );
                      setNotice(
                        'Contato anotado manualmente. Sem comprovação de envio.',
                      );
                    })
                  }
                  loading={busy}
                >
                  Marcar contato realizado
                </Button>
              </>
            )}
          </section>
          <details className="panel">
            <DisclosureSummary>Histórico de status</DisclosureSummary>
            {history.data?.length ? (
              <ol>
                {history.data.map((event) => (
                  <li key={event.id}>
                    {statusLabels[event.from_status]} →{' '}
                    {statusLabels[event.to_status]} ·{' '}
                    {dateTime(new Date(event.created_at * 1000).toISOString())}·
                    <StaffIdentity id={event.user_id} />
                    {event.reason && ` · ${event.reason}`}
                    {event.undo_of && ' · Compensação registrada'}
                  </li>
                ))}
              </ol>
            ) : (
              <p>Nenhuma mudança registrada.</p>
            )}
          </details>
          <div className="sticky-actions">
            {next && (
              <Button
                className="primary-action"
                disabled={busy}
                onClick={() => void advance(next)}
                loading={busy}
              >
                {partialDelivery && next === 'delivered'
                  ? 'Entrega completa'
                  : nextLabel[next] || statusLabels[next]}{' '}
                <ChevronRight size={20} aria-hidden="true" />
              </Button>
            )}
            {partialAllowed(order) &&
              (partialDelivery ? (
                <PartialDeliveryButton
                  order={order.id}
                  disabled={busy}
                  onSaved={(r) => {
                    setUndo(r.event_id);
                    void act(async () =>
                      setNotice('Entrega parcial registrada.'),
                    );
                  }}
                />
              ) : (
                <small>
                  A entrega parcial fica disponível após a migração 0035.
                </small>
              ))}
            {order.status === 'confirmed' && (
              <Button
                disabled={busy}
                onClick={async () => {
                  const reason = await askPrompt(
                    'Motivo para ajustar o pedido confirmado:',
                  );
                  if (
                    reason?.trim() &&
                    (await askConfirmation(
                      'Voltar para aguardando confirmação? Revise os itens em Pedidos e confirme novamente.',
                      'Reabrir pedido',
                    ))
                  )
                    void advance('awaiting_confirmation', reason.trim());
                }}
                loading={busy}
              >
                Reabrir para ajustar quantidades
              </Button>
            )}
            {!final && (
              <Button
                disabled={busy}
                onClick={async () => {
                  const reason = await askPrompt('Motivo do cancelamento:');
                  if (
                    reason?.trim() &&
                    (await askConfirmation(
                      'Cancelar o pedido? O histórico será preservado.',
                      'Cancelar pedido',
                    ))
                  )
                    void advance('cancelled', reason.trim());
                }}
                variant="danger"
                loading={busy}
              >
                Cancelar pedido
              </Button>
            )}
            <Button onClick={() => void view.refresh()}>Atualizar</Button>
          </div>
        </>
      ) : (
        !view.error && (
          <SkeletonList label="Carregando pedido…" count={1} kind="delivery" />
        )
      )}
    </>
  );
}

function ExchangeAdjustment({
  order,
  onSaved,
}: {
  order: OperationalOrder;
  onSaved: () => Promise<void>;
}) {
  const [quantity, setQuantity] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const ordinary = order.items.filter((item) => !item.kit_id);
  if (!ordinary.length) return null;
  if (quantity === null)
    return (
      <Button
        type="button"
        variant="ghost"
        onClick={() => setQuantity(order.exchange_units ?? 0)}
      >
        Editar troca de doces
      </Button>
    );
  const swap = exchangePreview(
    ordinary.map((item, index) => ({
      id: String(index),
      units: item.quantity * item.units_per_box,
      cents: item.quantity * item.unit_price_cents,
    })),
    quantity,
  );
  const gross = order.total_cents + (order.exchange_discount_cents ?? 0);
  const delivered = order.items.reduce(
    (n, item) => n + item.quantity * item.units_per_box,
    0,
  );
  return (
    <>
      <ExchangeEditor
        quantity={swap.collected}
        limit={swap.eligible}
        onChange={setQuantity}
      />
      <ExchangeSummary
        delivered={delivered}
        collected={swap.collected}
        discount={swap.discount}
        total={gross - swap.discount}
      />
      <Failure message={error} />
      <div className="actions">
        <Button
          type="button"
          variant="primary"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            setError('');
            try {
              await api('orders/' + order.id + '/exchange', 'PUT', {
                version: order.version,
                exchange_units: swap.collected,
              });
              setQuantity(null);
              await onSaved();
            } catch (e) {
              setError((e as Error).message);
            } finally {
              setBusy(false);
            }
          }}
        >
          Salvar troca
        </Button>
        <Button
          type="button"
          variant="ghost"
          disabled={busy}
          onClick={() => setQuantity(null)}
        >
          Cancelar troca
        </Button>
      </div>
    </>
  );
}
