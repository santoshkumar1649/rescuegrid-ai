import { z } from 'zod';

export const CoordinatesSchema = z.object({
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
});

export const EmergencySeveritySchema = z.enum(['low', 'moderate', 'high', 'critical']);
export const WeatherConditionSchema = z.enum([
  'clear',
  'rain',
  'heavy_rain',
  'storm',
  'flood_warning',
]);

export const EmergencyEventSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  region: z.string().min(1),
  severity: EmergencySeveritySchema,
  affectedPopulation: z.number().int().nonnegative(),
  weather: WeatherConditionSchema,
  coordinates: CoordinatesSchema,
  status: z.enum(['active', 'contained', 'resolved']),
  reportedAt: z.string().datetime(),
  description: z.string().min(1),
});

export const SupplyCategorySchema = z.enum([
  'food',
  'water',
  'medical',
  'shelter',
  'equipment',
]);

export const SupplyItemSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  category: SupplyCategorySchema,
  quantity: z.number().int().nonnegative(),
  unit: z.string().min(1),
  weightPerUnitKg: z.number().positive(),
});

export const SupplierSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  region: z.string().min(1),
  coordinates: CoordinatesSchema,
  status: z.enum(['operational', 'limited', 'offline']),
  inventory: z.array(SupplyItemSchema),
});

export const VehicleTypeSchema = z.enum(['truck', 'van', 'boat', 'helicopter']);
export const VehicleStatusSchema = z.enum(['available', 'reserved', 'in_transit', 'maintenance']);

export const VehicleSchema = z.object({
  id: z.string().min(1),
  callSign: z.string().min(1),
  type: VehicleTypeSchema,
  capacityKg: z.number().positive(),
  status: VehicleStatusSchema,
  currentLocation: z.object({
    name: z.string().min(1),
    lat: z.number().min(-90).max(90),
    lng: z.number().min(-180).max(180),
  }),
});

export const RoadStatusSchema = z.enum(['open', 'hazardous', 'blocked']);

export const RoadSegmentSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  fromRegion: z.string().min(1),
  toRegion: z.string().min(1),
  status: RoadStatusSchema,
  distanceKm: z.number().positive(),
  estimatedMinutes: z.number().positive(),
});

export const OrderItemRequestSchema = z.object({
  itemId: z.string().min(1),
  itemName: z.string().min(1),
  category: SupplyCategorySchema,
  quantity: z.number().int().positive(),
  unit: z.string().min(1),
});

export const OrderStatusSchema = z.enum(['pending', 'approved', 'in_transit', 'delivered']);

export const ReliefOrderSchema = z.object({
  id: z.string().min(1),
  emergencyId: z.string().min(1),
  region: z.string().min(1),
  priorityScore: z.number().min(0).max(100),
  requestedItems: z.array(OrderItemRequestSchema).min(1),
  assignedVehicleId: z.string().nullable(),
  supplierId: z.string().nullable(),
  status: OrderStatusSchema,
  createdAt: z.string().datetime(),
});

export const DashboardSummarySchema = z.object({
  activeEmergencies: z.number().int().nonnegative(),
  affectedRegions: z.number().int().nonnegative(),
  criticalEmergencies: z.number().int().nonnegative(),
  totalInventoryUnits: z.number().int().nonnegative(),
  availableVehicles: z.number().int().nonnegative(),
  reservedVehicles: z.number().int().nonnegative(),
  totalVehicles: z.number().int().nonnegative(),
  inTransitVehicles: z.number().int().nonnegative(),
  maintenanceVehicles: z.number().int().nonnegative(),
  pendingOrders: z.number().int().nonnegative(),
  approvedOrders: z.number().int().nonnegative(),
  deliveriesInProgress: z.number().int().nonnegative(),
  completedDeliveries: z.number().int().nonnegative(),
  blockedRoads: z.number().int().nonnegative(),
});

export const DashboardSnapshotSchema = z.object({
  mode: z.literal('simulation'),
  scenarioName: z.string().min(1),
  lastUpdated: z.string().datetime(),
  summary: DashboardSummarySchema,
  emergencies: z.array(EmergencyEventSchema),
  suppliers: z.array(SupplierSchema),
  vehicles: z.array(VehicleSchema),
  orders: z.array(ReliefOrderSchema),
  roads: z.array(RoadSegmentSchema),
});

export type Coordinates = z.infer<typeof CoordinatesSchema>;
export type EmergencyEvent = z.infer<typeof EmergencyEventSchema>;
export type Supplier = z.infer<typeof SupplierSchema>;
export type Vehicle = z.infer<typeof VehicleSchema>;
export type RoadStatus = z.infer<typeof RoadStatusSchema>;
export type RoadSegment = z.infer<typeof RoadSegmentSchema>;
export type ReliefOrder = z.infer<typeof ReliefOrderSchema>;
export type DashboardSummary = z.infer<typeof DashboardSummarySchema>;
export type DashboardSnapshot = z.infer<typeof DashboardSnapshotSchema>;
