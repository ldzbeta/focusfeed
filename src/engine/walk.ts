/**
 * Pure JSON traversal and splicing helpers (Phase 3).
 *
 * - Iterative walk with cycle guard (`WeakSet`), depth limit, and node limit.
 * - Tracks the nearest ancestor array element for each object so detected
 *   media items can be detached safely (Relay `edges[i].node.media` removes
 *   the whole edge, not just the nested `media` object).
 * - Copy-on-write: the input graph is never mutated. When nothing is removed,
 *   the original reference is returned unchanged.
 * - No browser globals; runs in Vitest, MAIN world, or anywhere.
 */

export interface ItemRef {
  /** Array that directly or indirectly owns the media item. */
  parent: unknown[];
  /** Index of the element to remove from `parent` (e.g. the Relay edge). */
  index: number;
}

export interface WalkOptions {
  maxDepth?: number;
  maxNodes?: number;
}

export interface WalkStats {
  nodesVisited: number;
  truncated: boolean;
}

export type WalkVisitor = (
  record: Record<string, unknown>,
  ref: ItemRef | null,
  depth: number,
) => boolean | void;

const DEFAULT_MAX_DEPTH = 64;
const DEFAULT_MAX_NODES = 50_000;

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Walks every object/array under `root` without recursion.
 * `visit` receives each plain object record with the nearest ancestor array
 * ref. Return `true` from `visit` to skip that record's children (for example
 * after detecting a media item, so carousel slides are not counted twice).
 */
export function walkJson(root: unknown, visit: WalkVisitor, options: WalkOptions = {}): WalkStats {
  const maxDepth = options.maxDepth ?? DEFAULT_MAX_DEPTH;
  const maxNodes = options.maxNodes ?? DEFAULT_MAX_NODES;
  const stats: WalkStats = { nodesVisited: 0, truncated: false };
  const visited = new WeakSet<object>();

  const stack: { value: unknown; depth: number; ref: ItemRef | null }[] = [
    { value: root, depth: 0, ref: null },
  ];

  while (stack.length > 0) {
    if (stats.nodesVisited >= maxNodes) {
      stats.truncated = true;
      break;
    }
    const frame = stack.pop();
    if (!frame) break;
    const { value, depth, ref } = frame;

    if (value === null || typeof value !== 'object') continue;
    if (depth > maxDepth) {
      stats.truncated = true;
      continue;
    }
    if (visited.has(value)) continue;
    visited.add(value);
    stats.nodesVisited += 1;

    if (Array.isArray(value)) {
      for (let i = value.length - 1; i >= 0; i -= 1) {
        stack.push({ value: value[i], depth: depth + 1, ref: { parent: value, index: i } });
      }
      continue;
    }

    const record = value as Record<string, unknown>;
    const skipChildren = visit(record, ref, depth) === true;
    if (skipChildren) continue;

    const children = Object.values(record);
    for (let i = children.length - 1; i >= 0; i -= 1) {
      const child = children[i];
      if (child !== null && typeof child === 'object') {
        stack.push({ value: child, depth: depth + 1, ref });
      }
    }
  }

  return stats;
}

type CopyTarget = unknown[] | Record<string, unknown>;

/**
 * Iteratively deep-copies a JSON-like object graph, preserving shared
 * references and cycles. Returns the copied root and a map from every
 * original object to its copy.
 */
export function cloneJsonGraph(root: unknown): {
  json: unknown;
  copies: WeakMap<object, unknown>;
} {
  const copies = new WeakMap<object, unknown>();
  if (root === null || typeof root !== 'object') return { json: root, copies };

  const makeShell = (source: object): CopyTarget =>
    Array.isArray(source) ? [] : ({} as Record<string, unknown>);

  const rootShell = makeShell(root);
  copies.set(root, rootShell);
  const stack: { source: object; target: CopyTarget }[] = [{ source: root, target: rootShell }];

  while (stack.length > 0) {
    const frame = stack.pop();
    if (!frame) break;
    const { source, target } = frame;

    if (Array.isArray(source)) {
      const out = target as unknown[];
      for (const child of source) {
        if (child !== null && typeof child === 'object') {
          let childTarget = copies.get(child);
          if (childTarget === undefined) {
            childTarget = makeShell(child);
            copies.set(child, childTarget);
            stack.push({ source: child, target: childTarget as CopyTarget });
          }
          out.push(childTarget);
        } else {
          out.push(child);
        }
      }
      continue;
    }

    const out = target as Record<string, unknown>;
    for (const [key, child] of Object.entries(source as Record<string, unknown>)) {
      if (child !== null && typeof child === 'object') {
        let childTarget = copies.get(child);
        if (childTarget === undefined) {
          childTarget = makeShell(child);
          copies.set(child, childTarget);
          stack.push({ source: child, target: childTarget as CopyTarget });
        }
        out[key] = childTarget;
      } else {
        out[key] = child;
      }
    }
  }

  return { json: rootShell, copies };
}

export interface RemoveResult {
  json: unknown;
  /** Number of list elements removed. */
  removed: number;
  /** Number of non-empty lists that became empty after removal. */
  emptiedLists: number;
}

/**
 * Removes the referenced array elements from a deep copy of `root`.
 * Sibling keys (pagination metadata etc.) stay intact. When `refs` is empty
 * the original `root` reference is returned unchanged.
 */
export function removeArrayItems(root: unknown, refs: ItemRef[]): RemoveResult {
  if (refs.length === 0) return { json: root, removed: 0, emptiedLists: 0 };

  const { json, copies } = cloneJsonGraph(root);
  const byParent = new Map<unknown[], Set<number>>();
  for (const ref of refs) {
    let indices = byParent.get(ref.parent);
    if (!indices) {
      indices = new Set<number>();
      byParent.set(ref.parent, indices);
    }
    indices.add(ref.index);
  }

  let removed = 0;
  let emptiedLists = 0;

  for (const [parent, indices] of byParent) {
    const cloned = copies.get(parent);
    if (!Array.isArray(cloned)) continue;

    const originalLength = parent.length;
    const descending = [...indices]
      .filter((index) => Number.isInteger(index) && index >= 0 && index < cloned.length)
      .sort((a, b) => b - a);
    for (const index of descending) {
      cloned.splice(index, 1);
      removed += 1;
    }
    if (originalLength > 0 && cloned.length === 0) emptiedLists += 1;
  }

  return { json, removed, emptiedLists };
}
