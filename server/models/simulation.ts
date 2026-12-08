import { z } from 'zod';
import { EmergencySeveritySchema, WeatherConditionSchema } from './domain.js';

export const BlockRoadBodySchema = z.object({
  roadId: z.string().trim().min(1, 'Road selection is required'),
});

export const DisableVehicleBodySchema = z.object({
  vehicleId: z.string().trim().min(1, 'Vehicle selection is required'),
});

export const DepleteStockBodySchema = z.object({
  supplierId: z.string().trim().min(1, 'Supplier selection is required'),
  itemId: z.string().trim().min(1, 'Supply item selection is required'),
  quantity: z.coerce
    .number()
    .int('Quantity must be a whole number')
    .positive('Depletion quantity must be greater than 0'),
});

export const EscalateEmergencyBodySchema = z.object({
  emergencyId: z.string().trim().min(1, 'Emergency selection is required'),
});

export const AddEmergencyBodySchema = z.object({
  title: z.string().trim().min(3, 'Title must be at least 3 characters').max(120),
  region: z.string().trim().min(2, 'Region is required').max(80),
  severity: EmergencySeveritySchema,
  affectedPopulation: z.coerce
    .number()
    .int('Population must be a whole number')
    .positive('Affected population must be greater than 0')
    .max(10_000_000),
  weather: WeatherConditionSchema.default('heavy_rain'),
  description: z.string().trim().min(5).max(400).optional(),
  requiredSupply: z.object({
    itemId: z.string().trim().min(1, 'Required supply item is required'),
    quantity: z.coerce
      .number()
      .int('Supply quantity must be a whole number')
      .positive('Supply quantity must be greater than 0')
      .max(100_000),
  }),
});

export type AddEmergencyInput = z.infer<typeof AddEmergencyBodySchema>;
