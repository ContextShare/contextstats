import type { BranchTask, BranchReference, BranchLayout } from './branches.mjs';
export * from './timeline.mjs';
export * from './activity.mjs';
export * from './branches.mjs';

export function layoutForest(tasks: readonly BranchTask[], references?: readonly BranchReference[]): BranchLayout;
