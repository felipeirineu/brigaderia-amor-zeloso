export const defaultIfoodDivisorBps = 7200;
export const minIfoodDivisorBps = 100;
export const maxIfoodDivisorBps = 10000;

export function isIfoodDivisorBps(value: unknown): value is number {
  return (
    typeof value === 'number' &&
    Number.isInteger(value) &&
    value >= minIfoodDivisorBps &&
    value <= maxIfoodDivisorBps
  );
}

export function formatIfoodDivisor(divisorBps: number) {
  return (divisorBps / maxIfoodDivisorBps).toLocaleString('pt-BR', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 4,
  });
}

export function parseIfoodDivisor(text: string) {
  const value = text.trim();
  if (!/^[01](?:[,.]\d{1,4})?$/.test(value)) return null;
  const [whole, fraction = ''] = value.split(/[,.]/);
  const bps =
    Number(whole) * maxIfoodDivisorBps + Number(fraction.padEnd(4, '0'));
  return isIfoodDivisorBps(bps) ? bps : null;
}

/** Calcula sobre o preço direto em centavos, com arredondamento para cima. */
export function ifoodPriceCents(directCents: number, divisorBps: number) {
  if (
    !Number.isSafeInteger(directCents) ||
    directCents < 0 ||
    !isIfoodDivisorBps(divisorBps)
  )
    throw Error('Preço ou divisor do iFood inválido.');
  const divisor = BigInt(divisorBps);
  const price =
    (BigInt(directCents) * BigInt(maxIfoodDivisorBps) + divisor - 1n) / divisor;
  if (price > BigInt(Number.MAX_SAFE_INTEGER))
    throw Error('Estimativa excede o limite.');
  return Number(price);
}
