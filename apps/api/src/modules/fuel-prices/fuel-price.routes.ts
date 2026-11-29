/**
 * Pump prices by country (`infrastructure/fuel-prices.ts`): the countries there are, for the
 * picker in Settings and onboarding, and one country's figures, for Home's hero.
 */

import type { FastifyPluginAsyncTypebox } from '@fastify/type-provider-typebox';
import { Type } from '@sinclair/typebox';
import {
  ErrorResponse,
  PumpCountry,
  PumpCountryParam,
  PumpPrices,
  StandardErrors,
} from '@vehicle-os/contracts';
import { NotFoundError, ServiceUnavailableError } from '../../infrastructure/errors';
import { FUEL_ATTRIBUTION, fuelTable } from '../../infrastructure/fuel-prices';
import type { FastifyBaseLogger } from 'fastify';

async function table(log: FastifyBaseLogger) {
  const value = await fuelTable(log);
  if (!value) throw new ServiceUnavailableError('Fuel prices are unavailable right now');
  return value;
}

export const fuelPriceRoutes: FastifyPluginAsyncTypebox = async (fastify) => {
  fastify.get(
    '/countries',
    {
      schema: {
        tags: ['fuel-prices'],
        summary: 'Countries with published pump prices, and their grades',
        response: { 200: Type.Array(PumpCountry), ...StandardErrors, 503: ErrorResponse },
      },
    },
    async (request) => {
      await fastify.requireAuth(request);
      return [...(await table(request.log)).values()]
        .map((country) => ({
          code: country.code,
          name: country.name,
          grades: country.prices.map((price) => price.grade),
        }))
        .sort((a, b) => a.name.localeCompare(b.name));
    },
  );

  fastify.get(
    '/:country',
    {
      schema: {
        tags: ['fuel-prices'],
        summary: "One country's pump prices",
        description:
          'Weighted averages of official and retailer sources, in the local currency, refreshed ' +
          'weekly. `attribution` must be shown beside the figures (CC BY 4.0).',
        params: PumpCountryParam,
        response: { 200: PumpPrices, ...StandardErrors, 503: ErrorResponse },
      },
    },
    async (request) => {
      await fastify.requireAuth(request);
      const country = (await table(request.log)).get(request.params.country.toUpperCase());
      if (!country) throw new NotFoundError('Fuel prices');
      return {
        country: country.code,
        countryName: country.name,
        fetchedAt: country.fetchedAt,
        prices: [...country.prices],
        attribution: FUEL_ATTRIBUTION,
      };
    },
  );
};
