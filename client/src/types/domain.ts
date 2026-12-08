export type EmergencySeverity = 'low' | 'moderate' | 'high' | 'critical';
export type WeatherCondition = 'clear' | 'rain' | 'heavy_rain' | 'storm' | 'flood_warning';
export type SupplyCategory = 'food' | 'water' | 'medical' | 'shelter' | 'equipment';
export type VehicleType = 'truck' | 'van' | 'boat' | 'helicopter';
export type VehicleStatus = 'available' | 'reserved' | 'in_transit' | 'maintenance';
export type RoadStatus = 'open' | 'hazardous' | 'blocked';
export type OrderStatus = 'pending' | 'approved' | 'in_transit' | 'delivered';

export interface Coordinates {
  lat: number;
  lng: number;
}

export interface EmergencyEvent {
  id: string;
  title: string;
  region: string;
  severity: EmergencySeverity;
  affectedPopulation: number;
  weather: WeatherCondition;
  coordinates: Coordinates;
  status: 'active' | 'contained' | 'resolved';
  reportedAt: string;
  description: string;
}

export interface SupplyItem {
  id: string;
  name: string;
  category: SupplyCategory;
  quantity: number;
  unit: string;
  weightPerUnitKg: number;
}

export interface Supplier {
  id: string;
  name: string;
  region: string;
  coordinates: Coordinates;
  status: 'operational' | 'limited' | 'offline';
  inventory: SupplyItem[];
}

export interface Vehicle {
  id: string;
  callSign: string;
  type: VehicleType;
  capacityKg: number;
  status: VehicleStatus;
  currentLocation: {
    name: string;
    lat: number;
    lng: number;
  };
}

export interface RoadSegment {
  id: string;
  name: string;
  fromRegion: string;
  toRegion: string;
  status: RoadStatus;
  distanceKm: number;
  estimatedMinutes: number;
}

export interface OrderItemRequest {
  itemId: string;
  itemName: string;
  category: SupplyCategory;
  quantity: number;
  unit: string;
}

export interface ReliefOrder {
  id: string;
  emergencyId: string;
  region: string;
  priorityScore: number;
  requestedItems: OrderItemRequest[];
  assignedVehicleId: string | null;
  supplierId: string | null;
  status: OrderStatus;
  createdAt: string;
}

export interface DashboardSummary {
  activeEmergencies: number;
  affectedRegions: number;
  criticalEmergencies: number;
  totalInventoryUnits: number;
  availableVehicles: number;
  reservedVehicles: number;
  totalVehicles: number;
  inTransitVehicles: number;
  maintenanceVehicles: number;
  pendingOrders: number;
  approvedOrders: number;
  deliveriesInProgress: number;
  completedDeliveries: number;
  blockedRoads: number;
}

export interface DashboardSnapshot {
  mode: 'simulation';
  scenarioName: string;
  lastUpdated: string;
  summary: DashboardSummary;
  emergencies: EmergencyEvent[];
  suppliers: Supplier[];
  vehicles: Vehicle[];
  orders: ReliefOrder[];
  roads: RoadSegment[];
}
