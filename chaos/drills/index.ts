import type { AnyDrill } from '../src/drill.ts';
import { d01 } from './d01-worker-kill-claimed.ts';
import { d02 } from './d02-worker-kill-running.ts';
import { d03 } from './d03-duplicate-delivery.ts';
import { d04 } from './d04-complete-before-ack-crash.ts';
import { d05 } from './d05-broker-restart.ts';

/** The drill catalogue (PRD-10 FR-2), in order. D6–D10 arrive in T3. */
export const DRILLS: AnyDrill[] = [d01, d02, d03, d04, d05];
