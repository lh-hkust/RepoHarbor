import { describe, it, expect } from 'vitest';
import { renderHook } from '@testing-library/react';
import { PointerSensor, TouchSensor } from '@dnd-kit/core';
import {
  useDragSensors,
  POINTER_ACTIVATION_CONSTRAINT,
  TOUCH_ACTIVATION_CONSTRAINT,
} from '../hooks/useDragSensors';

// useSensors() types its return as SensorDescriptor<SensorOptions>[] where
// SensorOptions is the empty base type, so narrow it for assertions.
type SensorDescriptorLike = {
  sensor: unknown;
  options?: { activationConstraint?: { distance?: number; delay?: number; tolerance?: number } };
};

function useDragSensorDescriptors(): SensorDescriptorLike[] {
  const { result } = renderHook(() => useDragSensors());
  return result.current as unknown as SensorDescriptorLike[];
}

describe('useDragSensors (T15.4)', () => {
  it('registers both a pointer sensor and a touch sensor', () => {
    const sensors = useDragSensorDescriptors();
    expect(sensors).toHaveLength(2);
    expect(sensors.some((s) => s.sensor === PointerSensor)).toBe(true);
    expect(sensors.some((s) => s.sensor === TouchSensor)).toBe(true);
  });

  it('keeps the pointer sensor at an 8px distance activation constraint', () => {
    const pointer = useDragSensorDescriptors().find((s) => s.sensor === PointerSensor);
    expect(pointer?.options?.activationConstraint).toEqual({ distance: 8 });
    expect(POINTER_ACTIVATION_CONSTRAINT).toEqual({ distance: 8 });
  });

  it('activates touch drags via a 250ms long-press with 5px tolerance', () => {
    const touch = useDragSensorDescriptors().find((s) => s.sensor === TouchSensor);
    expect(touch?.options?.activationConstraint).toEqual({ delay: 250, tolerance: 5 });
    expect(TOUCH_ACTIVATION_CONSTRAINT).toEqual({ delay: 250, tolerance: 5 });
  });
});
