import { PointerSensor, TouchSensor, useSensor, useSensors } from '@dnd-kit/core';

/** Mouse/pen drags activate after 8px of movement so plain clicks stay clickable. */
export const POINTER_ACTIVATION_CONSTRAINT = { distance: 8 } as const;

/** Touch drags activate after a 250ms hold with 5px of movement tolerance, so taps and scrolling keep working. */
export const TOUCH_ACTIVATION_CONSTRAINT = { delay: 250, tolerance: 5 } as const;

/**
 * Drag sensors shared by the app's DndContext. Kept here (instead of inline in
 * App.tsx) so the activation constraints are unit-testable.
 */
export function useDragSensors() {
  return useSensors(
    useSensor(PointerSensor, { activationConstraint: POINTER_ACTIVATION_CONSTRAINT }),
    useSensor(TouchSensor, { activationConstraint: TOUCH_ACTIVATION_CONSTRAINT }),
  );
}
