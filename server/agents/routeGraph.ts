import type { RoadSegment } from '../models/domain.js';

export interface GraphEdge {
  to: string;
  road: RoadSegment;
}

export interface SafePathResult {
  regions: string[];
  roadNames: string[];
  totalDistanceKm: number;
  estimatedMinutes: number;
  routeCost: number;
  containsHazardousRoad: boolean;
}

const HAZARDOUS_TIME_MULTIPLIER = 1.6;
const HAZARDOUS_FIXED_PENALTY = 12;

export function buildSafeRoadGraph(roads: RoadSegment[]): Map<string, GraphEdge[]> {
  const graph = new Map<string, GraphEdge[]>();

  for (const road of roads) {
    if (road.status === 'blocked') {
      continue;
    }

    const fromEdges = graph.get(road.fromRegion) ?? [];
    fromEdges.push({ to: road.toRegion, road });
    graph.set(road.fromRegion, fromEdges);

    const toEdges = graph.get(road.toRegion) ?? [];
    toEdges.push({ to: road.fromRegion, road });
    graph.set(road.toRegion, toEdges);
  }

  return graph;
}

export function getEdgeCost(road: RoadSegment): number {
  if (road.status === 'hazardous') {
    return road.estimatedMinutes * HAZARDOUS_TIME_MULTIPLIER + HAZARDOUS_FIXED_PENALTY;
  }
  return road.estimatedMinutes;
}

/**
 * Finds the lowest-cost safe path (excluding blocked roads, penalizing hazardous roads)
 * using Dijkstra's algorithm.
 */
export function findShortestSafePath(
  graph: Map<string, GraphEdge[]>,
  startRegion: string,
  targetRegion: string,
): SafePathResult | null {
  if (startRegion === targetRegion) {
    return {
      regions: [startRegion],
      roadNames: [],
      totalDistanceKm: 0,
      estimatedMinutes: 0,
      routeCost: 0,
      containsHazardousRoad: false,
    };
  }

  const costs = new Map<string, number>([[startRegion, 0]]);
  const previous = new Map<string, { from: string; road: RoadSegment }>();
  const unvisited = new Set<string>(graph.keys());
  unvisited.add(startRegion);

  while (unvisited.size > 0) {
    let current: string | null = null;
    let bestCost = Infinity;

    for (const node of unvisited) {
      const cost = costs.get(node) ?? Infinity;
      if (cost < bestCost) {
        bestCost = cost;
        current = node;
      }
    }

    if (current === null || bestCost === Infinity || current === targetRegion) {
      break;
    }

    unvisited.delete(current);

    const neighbors = graph.get(current) ?? [];
    for (const edge of neighbors) {
      if (!unvisited.has(edge.to)) continue;
      const candidateCost = bestCost + getEdgeCost(edge.road);
      if (candidateCost < (costs.get(edge.to) ?? Infinity)) {
        costs.set(edge.to, candidateCost);
        previous.set(edge.to, { from: current, road: edge.road });
      }
    }
  }

  if (!previous.has(targetRegion)) {
    return null;
  }

  const regions: string[] = [targetRegion];
  const roadNames: string[] = [];
  let totalDistanceKm = 0;
  let estimatedMinutes = 0;
  let containsHazardousRoad = false;
  let cursor = targetRegion;

  while (cursor !== startRegion) {
    const step = previous.get(cursor);
    if (!step) break;
    regions.unshift(step.from);
    roadNames.unshift(step.road.name);
    totalDistanceKm += step.road.distanceKm;
    estimatedMinutes += step.road.estimatedMinutes;
    if (step.road.status === 'hazardous') {
      containsHazardousRoad = true;
    }
    cursor = step.from;
  }

  return {
    regions,
    roadNames,
    totalDistanceKm: Math.round(totalDistanceKm * 10) / 10,
    estimatedMinutes: Math.round(estimatedMinutes),
    routeCost: Math.round((costs.get(targetRegion) ?? 0) * 10) / 10,
    containsHazardousRoad,
  };
}
