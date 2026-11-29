import { useState } from 'react';
import {
  defaultIfoodDivisorBps,
  formatIfoodDivisor,
  maxIfoodDivisorBps,
  parseIfoodDivisor,
} from '../../../shared/ifood-price';
import { Button } from '../../components/Button';
import { Failure, useRemote } from '../operations/common';
import { useP1Save } from './useP1Save';

type IfoodConfig = { divisor_bps: number; supported: boolean; version: number };

export function IfoodSettings() {
  const view = useRemote<IfoodConfig>('p1/ifood-settings');
  const save = useP1Save(view.refresh);
  return (
    <section className="panel" aria-labelledby="company-ifood-title">
      <h2 id="company-ifood-title">Preço no iFood</h2>
      <Failure message={save.error || view.error} />
      {save.error && (
        <Button
          variant="ghost"
          onClick={() => {
            save.setError('');
            void view.refresh();
          }}
        >
          Recarregar configuração
        </Button>
      )}
      {save.notice && <p role="status">Configuração do iFood salva.</p>}
      {view.data ? (
        <IfoodForm
          key={view.data.version}
          config={view.data}
          busy={save.busy}
          onSave={(divisor_bps) =>
            void save.save(
              'p1/ifood-settings',
              { version: view.data!.version, divisor_bps },
              'PUT',
            )
          }
        />
      ) : (
        !view.error && <p role="status">Carregando configuração…</p>
      )}
    </section>
  );
}

function IfoodForm({
  config,
  busy,
  onSave,
}: {
  config: IfoodConfig;
  busy: boolean;
  onSave: (divisor: number) => void;
}) {
  const [input, setInput] = useState(() =>
    formatIfoodDivisor(config.divisor_bps),
  );
  const divisor = parseIfoodDivisor(input);
  const reserved =
    divisor === null ? null : (maxIfoodDivisorBps - divisor) / 100;
  return (
    <form
      className="data-form company-ifood-form"
      onSubmit={(event) => {
        event.preventDefault();
        if (
          config.supported &&
          !busy &&
          divisor !== null &&
          divisor !== config.divisor_bps
        )
          onSave(divisor);
      }}
    >
      <label>
        Dividir o preço de venda direta por
        <input
          value={input}
          onChange={(event) => setInput(event.target.value)}
          inputMode="decimal"
          disabled={busy || !config.supported}
          aria-invalid={divisor === null}
          aria-describedby="ifood-divisor-description"
        />
      </label>
      <p
        className="recipe-unmeasured-notice"
        id="ifood-divisor-description"
        aria-live="polite"
      >
        {reserved === null
          ? 'Informe um divisor de 0,01 a 1,00.'
          : `Equivale a reservar ${reserved.toLocaleString('pt-BR')}% do preço do iFood para a comissão e as taxas. Vale para as fichas e para o custo por peso.`}
      </p>
      <p>
        Padrão {formatIfoodDivisor(defaultIfoodDivisorBps)}. Mudar aqui
        recalcula as sugestões. Os preços cadastrados continuam iguais.
      </p>
      {config.supported ? (
        <Button
          variant="primary"
          type="submit"
          disabled={busy || divisor === null || divisor === config.divisor_bps}
        >
          Salvar preço no iFood
        </Button>
      ) : (
        <p>Para salvar, é necessário aplicar a migração 0023.</p>
      )}
    </form>
  );
}
