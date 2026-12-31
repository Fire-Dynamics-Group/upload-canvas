import { describe, it, expect } from 'vitest';
import { computeSensorInputSignature, getSensorStaleStatus } from '../utils/sensorStaleness';

describe('sensorStaleness', () => {
  const baseElements = [
    { id: 1, comments: 'obstruction', points: [{ x: 0, y: 0 }, { x: 100, y: 0 }] },
    { id: 2, comments: 'sensorTree', zoneName: 'Corridor 1', points: [{ x: 50, y: 20 }] },
  ];
  const baseZones = { z1: { type: 'corridor', name: 'Corridor 1', sensors: true } };
  const baseDoors = { d1: 'apartment' };

  it('reports not stale when no sensors exist', () => {
    const status = getSensorStaleStatus({
      elements: [{ id: 1, comments: 'obstruction', points: [{ x: 0, y: 0 }, { x: 100, y: 0 }] }],
      zoneConfig: baseZones,
      doorRoles: baseDoors,
      sensorInputSignature: 'anything',
    });
    expect(status).toEqual({ hasSensors: false, isStale: false, reason: null });
  });

  it('reports missing_zone_labels when any sensorTree lacks zoneName', () => {
    const status = getSensorStaleStatus({
      elements: [{ id: 2, comments: 'sensorTree', points: [{ x: 50, y: 20 }] }],
      zoneConfig: baseZones,
      doorRoles: baseDoors,
      sensorInputSignature: null,
    });
    expect(status).toEqual({ hasSensors: true, isStale: true, reason: 'missing_zone_labels' });
  });

  it('reports not stale when signature matches', () => {
    const sig = computeSensorInputSignature({
      elements: baseElements,
      zoneConfig: baseZones,
      doorRoles: baseDoors,
    });
    const status = getSensorStaleStatus({
      elements: baseElements,
      zoneConfig: baseZones,
      doorRoles: baseDoors,
      sensorInputSignature: sig,
    });
    expect(status).toEqual({ hasSensors: true, isStale: false, reason: null });
  });

  it('reports inputs_changed when zone name, door role, or wall geometry changes', () => {
    const sig = computeSensorInputSignature({
      elements: baseElements,
      zoneConfig: baseZones,
      doorRoles: baseDoors,
    });

    // Zone name swapped/renamed
    expect(
      getSensorStaleStatus({
        elements: baseElements,
        zoneConfig: { z1: { type: 'lobby', name: 'Lobby', sensors: true } },
        doorRoles: baseDoors,
        sensorInputSignature: sig,
      }).reason
    ).toBe('inputs_changed');

    // Door role changed
    expect(
      getSensorStaleStatus({
        elements: baseElements,
        zoneConfig: baseZones,
        doorRoles: { d1: 'stair' },
        sensorInputSignature: sig,
      }).reason
    ).toBe('inputs_changed');

    // Wall moved
    expect(
      getSensorStaleStatus({
        elements: [
          { id: 1, comments: 'obstruction', points: [{ x: 0, y: 0 }, { x: 150, y: 0 }] },
          baseElements[1],
        ],
        zoneConfig: baseZones,
        doorRoles: baseDoors,
        sensorInputSignature: sig,
      }).reason
    ).toBe('inputs_changed');
  });
});
