/* Quién registró un movimiento. Sin `source`, el usuario en la app. */

import type { Transaction } from './types';

/** Lo registró Claude por el MCP (`mcp/`). */
export const isFromClaude = (t: Transaction): boolean => t.source?.via === 'claude';
