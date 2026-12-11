import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  COINBASE_BTC_RATES_URL,
  KRAKEN_BTC_TICKERS_URL,
  convertFiatToSats,
  convertSats,
  createExchangeRateClient,
  formatSatsAmount,
  formatZapAmount,
} from '../dist/exchangeRates.js';

const FIAT_RATES = {
  USD: 100_000,
  EUR: 92_000,
  GBP: 78_000,
  CAD: 138_000,
  AUD: 151_000,
  JPY: 15_500_000,
  CHF: 88_000,
};

test('exchangeRates client reaches consensus, respects custom cacheKey, and formats amounts', async () => {
  const values = new Map();
  const storage = {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => { values.set(key, value); },
  };
  const fetcher = async (input) => {
    const url = input.toString();
    if (url === COINBASE_BTC_RATES_URL) {
      return Response.json({
        data: {
          currency: 'BTC',
          rates: Object.fromEntries(Object.entries(FIAT_RATES).map(([k, v]) => [k, String(v)])),
        },
      });
    }
    if (url === KRAKEN_BTC_TICKERS_URL) {
      return Response.json({
        error: [],
        result: Object.fromEntries(Object.entries(FIAT_RATES).map(([k, v]) => [`XXBTZ${k}`, { c: [String(v * 1.02), '1'] }])),
      });
    }
    throw new Error(`Unexpected URL: ${url}`);
  };
  const client = createExchangeRateClient({
    fetch: fetcher,
    storage,
    cacheKey: 'test:rates:v1',
    now: () => 50_000,
  });
  const result = await client.getRates();
  assert.ok(result);
  assert.equal(result.source, 'coinbase+kraken');
  assert.equal(result.rates.USD, 101_000);
  assert.ok(values.has('test:rates:v1'));
  assert.equal(convertSats(100_000, 'BTC', result.rates), 0.001);
  assert.equal(convertFiatToSats(1.01, 'USD', result.rates), 1_000);
  assert.equal(formatSatsAmount(999, 'SAT', null, { locale: 'en-US' }), '999 SAT');
  assert.equal(formatZapAmount(21, 'SAT', null, { locale: 'en-US', stripSatSuffix: true }), '21');
  assert.equal(formatZapAmount(1, 'USD', result, { locale: 'en-US' }), '1 SAT');
});
