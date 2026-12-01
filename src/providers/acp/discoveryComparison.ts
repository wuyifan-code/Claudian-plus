export interface AcpDiscoveredModelDescriptor {
  rawId: string;
  label: string;
  description?: string;
}

/** Shallow-clones a discovered ACP model list so callers cannot mutate cached state. */
export function cloneAcpDiscoveredModels<T extends AcpDiscoveredModelDescriptor>(
  models: readonly T[],
): T[] {
  return models.map((model) => ({ ...model }));
}

/** Structural equality for discovered ACP model lists (order-sensitive). */
export function sameAcpDiscoveredModels(
  left: readonly AcpDiscoveredModelDescriptor[],
  right: readonly AcpDiscoveredModelDescriptor[],
): boolean {
  if (left.length !== right.length) {
    return false;
  }

  return left.every((model, index) => (
    model.rawId === right[index]?.rawId
    && model.label === right[index]?.label
    && (model.description ?? '') === (right[index]?.description ?? '')
  ));
}
